import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { CardDB, CardDef } from '@mtg/schema';
import { WebSocket, WebSocketServer } from 'ws';
import type { Config } from './config.js';
import { GamePool } from './pool.js';
import { Refusal, Rooms, type Client, type Room } from './rooms.js';
import { Store } from './store.js';

/** The door: HTTP to open a table and sit down at it, a WebSocket to play. */

/** Lets through so many a second, and a few at once. */
class Bucket {
  private left: number;
  private at = Date.now();
  constructor(
    private readonly most: number,
    private readonly perSecond: number,
  ) {
    this.left = most;
  }
  take(n = 1): boolean {
    const now = Date.now();
    this.left = Math.min(this.most, this.left + ((now - this.at) / 1000) * this.perSecond);
    this.at = now;
    if (this.left < n) return false;
    this.left -= n;
    return true;
  }
  get full(): boolean {
    return this.left + ((Date.now() - this.at) / 1000) * this.perSecond >= this.most;
  }
}

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.gz': 'application/gzip', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.ico': 'image/x-icon' };
/** The largest body a request may have (a deck with its printings), and the largest message. */
const MAX_BODY = 256 * 1024;
const MAX_MESSAGE = 64 * 1024;
/** A connection this far behind is closed: it comes back and gets the game as it is. */
const MAX_BEHIND = 16 * 1024 * 1024;
const HEARTBEAT = 25_000;

function loadCards(path: string): { find: (n: string) => CardDef | undefined; dungeons: Record<string, CardDef>; count: number } {
  let raw = readFileSync(path);
  if (raw[0] === 0x1f && raw[1] === 0x8b) raw = gunzipSync(raw);
  const db = JSON.parse(raw.toString('utf8')) as CardDB;
  const by = new Map(db.cards.map((c) => [c.name, c]));
  for (const c of db.cards) for (const f of c.faces) if (!by.has(f.name)) by.set(f.name, c);
  return { find: (n) => by.get(n), dungeons: Object.fromEntries([...db.cards, ...db.tokens].filter((c) => c.faces[0]?.types.includes('Dungeon')).map((c) => [c.name, c])), count: db.cards.length };
}

export interface Running {
  port: number;
  rooms: Rooms;
  stop(): Promise<void>;
}

export async function startServer(config: Config, self: URL, note: (text: string) => void): Promise<Running> {
  const cards = loadCards(config.cards);
  const store = new Store(config.dataDir);
  const pool = new GamePool(self, config.workers, config.actionTime, note);
  const rooms = new Rooms(store, pool, cards.find, cards.dungeons, config, note);
  const started = Date.now();
  const seen = { messages: 0, refused: 0 };
  let ready = true;

  const opening = new Map<string, Bucket>();
  const asking = new Map<string, Bucket>();
  const connections = new Map<string, number>();
  const bucket = (of: Map<string, Bucket>, who: string, most: number, rate: number): Bucket => {
    let b = of.get(who);
    if (!b) of.set(who, (b = new Bucket(most, rate)));
    return b;
  };
  const addressOf = (req: IncomingMessage): string => {
    const forwarded = config.trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim() : '';
    return forwarded || req.socket.remoteAddress || '?';
  };

  // -- HTTP ---------------------------------------------------------------------------------------------------------

  const json = (res: ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const bodyOf = (req: IncomingMessage): Promise<Record<string, unknown>> =>
    new Promise((ok, fail) => {
      const parts: Buffer[] = [];
      let size = 0;
      req.on('data', (d: Buffer) => {
        size += d.length;
        if (size > MAX_BODY) {
          fail(new Refusal('That is too much at once.', 413));
          req.destroy();
        } else parts.push(d);
      });
      req.on('error', () => fail(new Refusal('The request broke off.')));
      req.on('end', () => {
        try {
          const v = parts.length ? (JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown) : {};
          if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error();
          ok(v as Record<string, unknown>);
        } catch {
          fail(new Refusal('That isn’t JSON.'));
        }
      });
    });

  const api = async (req: IncomingMessage, res: ServerResponse, path: string): Promise<void> => {
    const who = addressOf(req);
    if (!bucket(asking, who, 12 * config.requestsPerSecond, config.requestsPerSecond).take()) throw new Refusal('Too many requests. Wait a moment.', 429);
    const m = /^\/api\/rooms(?:\/([^/]+)(?:\/(\w+))?)?$/.exec(path);
    if (!m) throw new Refusal('There is nothing here.', 404);
    const [, code, verb] = m;
    if (req.method === 'GET' && code && !verb) return json(res, 200, rooms.get(code).info());
    if (req.method !== 'POST') throw new Refusal('That can’t be done here.', 405);
    const body = await bodyOf(req);
    if (!code) {
      // (The deck is looked at first: a table nobody can sit at isn't opened.)
      rooms.deckOf(body.deck);
      if (!bucket(opening, who, config.roomsPerHour, config.roomsPerHour / 3600).take()) throw new Refusal('You have opened many tables. Try again later.', 429);
      const room = rooms.create(body.settings);
      return json(res, 201, { code: room.code, ...(await room.sit(body.name, body.deck)), room: room.info() });
    }
    const room = rooms.get(code);
    if (verb === 'join') return json(res, 200, { code: room.code, ...(await room.sit(body.name, body.deck)), room: room.info() });
    if (verb === 'leave') return json(res, 200, (await room.leave(body.token), { ok: true }));
    if (verb === 'start') return json(res, 200, (await room.start(body.token), { ok: true }));
    throw new Refusal('There is nothing here.', 404);
  };

  const stats = (): object => ({ ok: ready, uptime: Math.round((Date.now() - started) / 1000), rooms: rooms.size, roomsInMemory: rooms.inMemory, gamesOpen: pool.open, connections: sockets.clients.size, threads: config.workers, threadsReplaced: pool.replaced, messages: seen.messages, refused: seen.refused, memoryMB: Math.round(process.memoryUsage().rss / 1e6), cards: cards.count });

  const root = config.webDir ? resolve(config.webDir) : null;
  const file = (req: IncomingMessage, res: ServerResponse, path: string): void => {
    if (!root || (req.method !== 'GET' && req.method !== 'HEAD')) throw new Refusal('There is nothing here.', 404);
    let target = normalize(join(root, decodeURIComponent(path)));
    if (target !== root && !target.startsWith(root + sep)) throw new Refusal('There is nothing here.', 404);
    let st = statSync(target, { throwIfNoEntry: false });
    // (The app has one page; /ABC234 is a table's address in it.)
    if (!st?.isFile()) st = statSync((target = join(root, 'index.html')), { throwIfNoEntry: false });
    if (!st) throw new Refusal('There is nothing here.', 404);
    const tag = `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`;
    const headers = { 'content-type': TYPES[extname(target)] ?? 'application/octet-stream', etag: tag, 'cache-control': /\/assets\/[^/]+-[\w-]{8}\./.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache', 'x-content-type-options': 'nosniff' };
    if (req.headers['if-none-match'] === tag) return void res.writeHead(304, headers).end();
    res.writeHead(200, { ...headers, 'content-length': st.size });
    if (req.method === 'HEAD') return void res.end();
    createReadStream(target).on('error', () => res.destroy()).pipe(res);
  };

  const http = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    void (async () => {
      if (path === '/healthz') return json(res, ready ? 200 : 503, stats());
      if (path.startsWith('/api/')) return api(req, res, path);
      return file(req, res, path);
    })().catch((err: Error) => {
      if (res.headersSent) return void res.destroy();
      if (!(err instanceof Refusal)) note(`${req.method} ${path}: ${err.stack ?? err.message}`);
      json(res, err instanceof Refusal ? err.status : 500, { error: err instanceof Refusal ? err.message : 'Something went wrong here. It has been noted.' });
    });
  });
  http.headersTimeout = 10_000;
  http.requestTimeout = 30_000;

  // -- WebSocket ----------------------------------------------------------------------------------------------------

  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE, perMessageDeflate: { threshold: 1024, zlibDeflateOptions: { level: 4 } } });
  http.on('upgrade', (req, socket, head) => {
    const who = addressOf(req);
    const n = connections.get(who) ?? 0;
    if ((req.url ?? '').split('?')[0] !== '/play' || !ready || sockets.clients.size >= config.maxConnections || n >= config.connectionsPerAddress) {
      socket.end(`HTTP/1.1 ${ready ? '429 Too Many Requests' : '503 Service Unavailable'}\r\nconnection: close\r\n\r\n`);
      return;
    }
    socket.on('error', () => socket.destroy());
    sockets.handleUpgrade(req, socket, head, (ws) => {
      connections.set(who, n + 1);
      ws.on('close', () => {
        const left = (connections.get(who) ?? 1) - 1;
        if (left > 0) connections.set(who, left);
        else connections.delete(who);
      });
      greet(ws);
    });
  });

  const alive = new WeakSet<WebSocket>();
  function greet(ws: WebSocket): void {
    let room: Room | null = null;
    let entering = false;
    const rate = new Bucket(60, 20);
    const client: Client = {
      send: (m) => {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (ws.bufferedAmount > MAX_BEHIND) return ws.terminate();
        ws.send(JSON.stringify(m));
      },
      close: (code, reason) => ws.close(code, reason.slice(0, 120)),
    };
    alive.add(ws);
    ws.on('pong', () => alive.add(ws));
    ws.on('error', () => ws.terminate());
    ws.on('close', () => room?.exit(client));
    // Someone who connects and says nothing isn't kept.
    const silent = setTimeout(() => room || ws.close(4001, 'Nobody said who they are.'), 15_000);
    silent.unref();
    ws.on('message', (data, binary) => {
      seen.messages++;
      if (binary) return ws.close(1003, 'Text only.');
      if (!rate.take()) return ws.close(1008, 'Too many messages at once.');
      let m: Record<string, unknown>;
      try {
        m = JSON.parse(String(data)) as typeof m;
        if (typeof m !== 'object' || m === null) throw new Error();
      } catch {
        return client.send({ t: 'error', error: 'That isn’t JSON.' });
      }
      const refuse = (err: Error): void => {
        seen.refused++;
        if (!(err instanceof Refusal)) note(`${room?.code ?? '-'} ${String(m.t)}: ${err.stack ?? err.message}`);
        client.send({ t: 'error', id: m.id ?? null, status: err instanceof Refusal ? err.status : 500, error: err instanceof Refusal ? err.message : 'Something went wrong here. It has been noted.' });
      };
      if (m.t === 'ping') return client.send({ t: 'pong' });
      if (!room) {
        if (m.t !== 'enter' || entering) return refuse(new Refusal('Say which table first.'));
        entering = true;
        void (async () => {
          const r = rooms.get(m.room);
          await r.enter(client, m.token);
          room = r;
          clearTimeout(silent);
          if (ws.readyState !== WebSocket.OPEN) r.exit(client);
        })()
          .catch(refuse)
          .finally(() => (entering = false));
        return;
      }
      room.hear(client, m).catch(refuse);
    });
  }

  const beat = setInterval(() => {
    for (const ws of sockets.clients) {
      // No answer to the last one: they're gone, whatever the network says.
      if (!alive.has(ws)) ws.terminate();
      else {
        alive.delete(ws);
        ws.ping();
      }
    }
    for (const m of [opening, asking]) for (const [k, b] of m) if (b.full) m.delete(k);
  }, HEARTBEAT);
  const tidy = setInterval(() => void rooms.tidy().catch((err: Error) => note(`tidying: ${err.message}`)), 60_000);

  await new Promise<void>((ok, fail) => {
    http.once('error', fail);
    http.listen(config.port, config.host, ok);
  });
  const port = (http.address() as AddressInfo).port;
  note(`listening on ${config.host}:${port} with ${cards.count} cards, ${config.workers} game threads, ${rooms.size} rooms kept in ${resolve(config.dataDir)}`);

  return {
    port,
    rooms,
    stop: async () => {
      ready = false;
      clearInterval(beat);
      clearInterval(tidy);
      rooms.stop();
      http.close();
      await new Promise((ok) => setTimeout(ok, 100));
      for (const ws of sockets.clients) ws.terminate();
      store.close();
      await pool.close();
    },
  };
}

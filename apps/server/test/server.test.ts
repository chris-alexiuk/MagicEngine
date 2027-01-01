import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { legalActions, stateFromView, type Action, type PlayerView } from '@mtg/engine';
import { decide, patchView, type Question } from '@mtg/host';
import { CARDS, makeCard } from '../../../packages/engine/test/helpers.js';

/** The server as it runs: its own process, reached over the network, and stopped in ways nobody would choose. */

const boss = makeCard({ name: 'Boss', type_line: 'Legendary Creature — Bear', mana_cost: '{G}', power: '4', toughness: '4', oracle_text: 'Trample, haste', color_identity: ['G'], colors: ['G'] });
const deck = { name: 'Bears', commanders: ['Boss'], cards: ['Boss', ...Array.from({ length: 34 }, () => 'Forest'), ...Array.from({ length: 20 }, () => 'Grizzly Bears'), ...Array.from({ length: 10 }, () => 'Llanowar Elves'), ...Array.from({ length: 5 }, () => 'Birds of Paradise')] };

/** A commander for nothing whose ability costs nothing: a loop on the first turn. */
const well = makeCard({ name: 'Well', type_line: 'Legendary Creature — Bear', mana_cost: '{0}', power: '1', toughness: '1', oracle_text: '{0}: You gain 1 life.', color_identity: [], colors: [] });
const wells = { name: 'Wells', commanders: ['Well'], cards: ['Well', ...Array.from({ length: 70 }, () => 'Wastes')] };

const dir = mkdtempSync(join(tmpdir(), 'mtg-server-'));
/** Built before these run (package.json). */
const program = process.env.SERVER ?? join(import.meta.dirname, '../target/debug/server');
const games = join(dir, 'games.mjs');
const cardsFile = join(dir, 'cards.json.gz');
let running: { child: ChildProcess; port: number; out: string[]; ended: Promise<number | null> } | null = null;

beforeAll(async () => {
  writeFileSync(cardsFile, gzipSync(JSON.stringify({ cards: [...Object.values(CARDS), boss, well, ...(CARDS.Wastes ? [] : [makeCard({ name: 'Wastes', type_line: 'Basic Land', oracle_text: '{T}: Add {C}.' })])], tokens: [] })));
  await build({ entryPoints: [join(import.meta.dirname, '../games/main.ts')], bundle: true, platform: 'node', format: 'esm', target: 'node22', outfile: games, logLevel: 'error' });
  copyFileSync(join(import.meta.dirname, '../../../packages/engine/core/magicengine.node'), join(dir, 'magicengine.node'));
}, 60_000);
afterAll(async () => {
  running?.child.kill('SIGKILL');
  await running?.ended;
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

async function start(data: string, env: Record<string, string> = {}): Promise<number> {
  const child = spawn(program, [], { env: { PATH: process.env.PATH ?? '', NODE: process.execPath, GAMES: games, PORT: '0', HOST: '127.0.0.1', DATA_DIR: data, CARDS: cardsFile, WORKERS: '2', ACTION_TIME_MS: '3000', TEST_HOOKS: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const out: string[] = [];
  const ended = new Promise<number | null>((ok) => child.on('exit', ok));
  const port = await new Promise<number>((ok, fail) => {
    const read = (d: Buffer): void => {
      out.push(String(d));
      const m = /listening on 127\.0\.0\.1:(\d+)/.exec(out.join(''));
      if (m) ok(Number(m[1]));
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    void ended.then((c) => fail(new Error(`the server ended (${c}):\n${out.join('')}`)));
  });
  running = { child, port, out, ended };
  return port;
}
async function stop(signal: NodeJS.Signals): Promise<number | null> {
  running!.child.kill(signal);
  const code = await running!.ended;
  running = null;
  return code;
}

async function post(port: number, path: string, body: object): Promise<{ status: number; body: Record<string, never> & { error?: string; code: string; token: string; seat: string } }> {
  const r = await fetch(`http://127.0.0.1:${port}/api/rooms${path}`, { method: 'POST', body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as never };
}

/** A client that keeps its view up to date as the web app does. */
class Seat {
  ws!: WebSocket;
  view: PlayerView | null = null;
  known: PlayerView['cards'] = {};
  standing: { n: number; decider: string | null; over: boolean; result: unknown; turn: number; loop?: { player: string; times?: number; waiting?: string[]; each: object[] } } | null = null;
  messages: Record<string, unknown>[] = [];
  raw = '';
  closed: { code: number; reason: string } | null = null;
  private waiting: { test: () => boolean; ok: () => void }[] = [];

  constructor(
    readonly port: number,
    readonly room: string,
    readonly token?: string,
  ) {}

  connect(): Promise<this> {
    this.closed = null;
    this.ws = new WebSocket(`ws://127.0.0.1:${this.port}/play`);
    this.ws.on('open', () => this.send({ t: 'enter', room: this.room, ...(this.token ? { token: this.token } : {}) }));
    this.ws.on('error', () => undefined);
    this.ws.on('close', (code, reason) => {
      this.closed = { code, reason: String(reason) };
      this.look();
    });
    this.ws.on('message', (d) => {
      const text = String(d);
      this.raw += text;
      const m = JSON.parse(text) as Record<string, unknown> & { t: string };
      this.messages.push(m);
      if (m.t === 'sync') {
        this.view = m.view as PlayerView;
        this.known = { ...this.view.cards };
      }
      if (m.t === 'steps') for (const s of m.steps as { patch: never }[]) this.view = patchView(this.view, s.patch, this.known);
      if (m.standing) this.standing = m.standing as never;
      this.look();
    });
    return this.until(() => this.messages.some((m) => m.t === 'welcome' || m.t === 'error') || this.closed !== null).then(() => this);
  }
  send(m: object): void {
    this.ws.send(JSON.stringify(m));
  }
  private look(): void {
    this.waiting = this.waiting.filter((w) => !(w.test() && (w.ok(), true)));
  }
  until(test: () => boolean, ms = 8000): Promise<void> {
    if (test()) return Promise.resolve();
    return new Promise((ok, fail) => {
      const t = setTimeout(() => fail(new Error(`waited too long; closed: ${JSON.stringify(this.closed)}; heard: ${this.messages.slice(-12).map((m) => m.t).join(' ')}; last: ${JSON.stringify(this.messages.at(-1))?.slice(0, 300)}; the server: ${running?.out.join('').slice(-600)}`)), ms);
      this.waiting.push({ test, ok: () => (clearTimeout(t), ok()) });
    });
  }
  /** Sends an action and waits for what became of it. */
  act(action: Action | object): Promise<string | null> {
    return this.ask({ t: 'act', action });
  }
  /** What it may still send at once: a little less than the server allows (src/socket.rs: 60, and 20 more a second). */
  private allowed = 50;
  private counted = Date.now();
  private async paced(): Promise<void> {
    const count = (): void => {
      const now = Date.now();
      this.allowed = Math.min(50, this.allowed + ((now - this.counted) / 1000) * 18);
      this.counted = now;
    };
    for (count(); this.allowed < 1; count()) await new Promise((done) => setTimeout(done, 60));
    this.allowed -= 1;
  }
  async ask(m: object): Promise<string | null> {
    // (A quick machine plays a long run of one player's decisions faster than anyone may send them.)
    await this.paced();
    const id = Math.random();
    this.send({ ...m, id });
    await this.until(() => this.closed !== null || this.messages.some((m) => m.id === id));
    return (this.messages.find((m) => m.id === id)?.error as string | undefined) ?? (this.closed ? 'closed' : null);
  }
  get mine(): boolean {
    return this.standing?.decider === this.view?.viewer && !this.standing?.over;
  }
  close(): void {
    this.ws.close();
  }
}

let h = 11;
const rnd = (): number => (h = (h * 48271) % 2147483647) / 2147483647;
/** A player who answers questions at random, from nothing but their view. */
function choose(view: PlayerView): Action {
  const g = stateFromView(view);
  const asking = decide(g, view.viewer!, g.pending ? [] : legalActions(g, view.viewer!));
  let next = asking.next();
  while (!next.done) {
    const q: Question = next.value;
    if (q.number) next = asking.next([q.min]);
    else {
      const all = q.options.map((_, i) => i).sort(() => rnd() - 0.5);
      next = asking.next(q.kind === 'mulligan' ? [0] : q.kind === 'declare_attackers' ? q.options.map((_, i) => i) : all.slice(0, q.min + Math.floor(rnd() * (q.max - q.min + 1))));
    }
  }
  return next.value;
}

/** Plays so many decisions, whoever's they are. */
async function play(seats: Seat[], decisions: number): Promise<number> {
  let n = 0;
  for (; n < decisions; n++) {
    // (Word of whose turn it is to decide may have reached the last who did before it reaches the next.)
    if (!seats.some((x) => x.mine)) await Promise.race(seats.map((x) => x.until(() => x.mine || Boolean(x.standing?.over))));
    const s = seats.find((x) => x.mine);
    if (!s) break;
    const error = await s.act(choose(s.view!));
    // Refused (blocks picked at random often are): the plain answer. More tries at random would run into the limit on messages.
    if (error) {
      const again = await s.act(s.view!.pending ? { type: 'choose', answer: { kind: s.view!.pending.kind, objects: [] } } : { type: 'pass' });
      if (s.closed) throw new Error(`${s.view!.viewer} was cut off: ${s.closed.reason} After: ${error} ${again}`);
    }
    const at = Math.max(...seats.map((x) => x.standing!.n));
    await Promise.all(seats.map((x) => x.until(() => x.standing!.n >= at)));
  }
  return n;
}

async function table(port: number, players: number, settings: object = {}, played = deck): Promise<Seat[]> {
  const first = await post(port, '', { name: 'Ann', deck: played, settings });
  expect(first.status).toBe(201);
  const { code, token } = first.body;
  const tokens = [token];
  for (let i = 1; i < players; i++) tokens.push((await post(port, `/${code}/join`, { name: `Player ${i}`, deck: played })).body.token);
  const seats = await Promise.all(tokens.map((t) => new Seat(port, code, t).connect()));
  expect((await post(port, `/${code}/start`, { token })).status).toBe(200);
  await Promise.all(seats.map((s) => s.until(() => s.view !== null)));
  return seats;
}

const fresh = (): string => mkdtempSync(join(dir, 'data-'));
/** What a new connection to the same seat is given: the whole view, made anew. */
async function whole(s: Seat, port = s.port): Promise<PlayerView> {
  const again = await new Seat(port, s.room, s.token).connect();
  await again.until(() => again.view !== null);
  again.close();
  return again.view!;
}
const plain = ({ cards: _c, ...v }: PlayerView): unknown => JSON.parse(JSON.stringify(v));

describe('a game over the network', () => {
  it('is played to its end by four players who each see only their own view', async () => {
    const port = await start(fresh());
    const seats = await table(port, 4);
    expect(seats.map((s) => s.view!.viewer).sort()).toEqual(['p1', 'p2', 'p3', 'p4']);
    for (const s of seats) s.send({ t: 'stops', stops: { mine: ['main1', 'main2'], theirs: [], skipIfNothing: true, hold: false } });
    let n = 0;
    while (!seats.some((s) => s.standing!.over) && n < 3000) n += await play(seats, 200);
    await Promise.all(seats.map((s) => s.until(() => Boolean(s.standing!.over))));
    for (const s of seats) {
      // Kept up to date by patches, it is what it would be sent whole.
      expect(plain(s.view!)).toEqual(plain(await whole(s)));
      for (const p of ['p1', 'p2', 'p3', 'p4']) if (p !== s.view!.viewer) expect(typeof s.view!.zones.hand[p]).toBe('number');
      expect(s.raw).not.toMatch(/"seed":(?!0)/);
    }
    // The seed is on disk and was never sent.
    const file = readdirSync(join(running!.port ? dataOf() : '', 'rooms')).find((f) => f.startsWith(seats[0]!.room) && f.endsWith('.jsonl'))!;
    const seed = /"seed":"([0-9a-f]{32})"/.exec(readFileSync(join(dataOf(), 'rooms', file), 'utf8'))![1]!;
    for (const s of seats) expect(s.raw).not.toContain(seed);
    expect(await stop('SIGTERM')).toBe(0);
  }, 90_000);

  it('goes on after the server was killed, from where everyone had seen it', async () => {
    const data = fresh();
    let port = await start(data);
    let seats = await table(port, 3);
    for (let round = 0; round < 3; round++) {
      await play(seats, 25);
      const before = seats.map((s) => plain(s.view!));
      await stop('SIGKILL');
      // The last line, cut off in the middle of being written.
      const log = join(data, 'rooms', `${seats[0]!.room}.jsonl`);
      if (round === 1) appendFileSync(log, '{"k":"a","a":[{"type":"pa');
      port = await start(data);
      seats = await Promise.all(seats.map((s) => new Seat(port, s.room, s.token).connect()));
      await Promise.all(seats.map((s) => s.until(() => s.view !== null)));
      expect(seats.map((s) => plain(s.view!))).toEqual(before);
    }
    expect(await play(seats, 10)).toBe(10);
    await stop('SIGKILL');
  }, 90_000);

  it('survives an engine that never comes back, and so do the other games in its process', async () => {
    const port = await start(fresh(), { WORKERS: '1' });
    const [one, two] = [await table(port, 2), await table(port, 2)];
    await play(one, 8);
    await play(two, 8);
    const views = [...one, ...two].map((s) => plain(s.view!));
    one[0]!.send({ t: 'hang', id: 'h' });
    await one[0]!.until(() => one[0]!.messages.some((m) => m.id === 'h'), 12_000);
    expect(await play(two, 6)).toBe(6);
    expect(await play(one, 6)).toBe(6);
    void views;
    const health = (await (await fetch(`http://127.0.0.1:${port}/healthz`)).json()) as { processesReplaced: number; ok: boolean };
    expect(health).toMatchObject({ ok: true, processesReplaced: 1 });
    await stop('SIGKILL');
  }, 90_000);

  it('has a loop gone round as often as its player says, once the others let it happen', async () => {
    const data = fresh();
    const port = await start(data);
    const seats = await table(port, 3, {}, wells);
    /** Whose decision it is, once everybody has heard how things stand. */
    const decide = async (): Promise<Seat> => {
      await Promise.race(seats.map((x) => x.until(() => x.mine)));
      const at = Math.max(...seats.map((x) => x.standing!.n));
      await Promise.all(seats.map((x) => x.until(() => x.standing!.n >= at)));
      return seats.find((x) => x.mine) ?? decide();
    };
    for (let i = 0; i < 40; i++) {
      const s = await decide();
      if (!s.view!.pending && s.view!.step === 'main1') break;
      expect(await s.act(s.view!.pending ? choose(s.view!) : { type: 'pass' })).toBeNull();
    }
    const me = await decide();
    const [one, two] = seats.filter((x) => x !== me) as [Seat, Seat];
    const p = me.view!.viewer!;
    const does = async (type: string): Promise<void> => {
      const a = legalActions(stateFromView(me.view!), p).find((x) => x.type === type && !('manual' in x))!;
      expect(await me.act(a)).toBeNull();
      for (let i = 0; i < 10; i++) {
        const s = await decide();
        if (s === me && !me.view!.stack.length) return;
        expect(await s.act({ type: 'pass' })).toBeNull();
      }
      throw new Error(`${type} never resolved`);
    };
    await does('cast');
    expect(me.standing!.loop).toBeUndefined();
    expect(await me.ask({ t: 'loop' })).toContain('Nothing you’ve just done');
    await does('activate');
    const life = me.view!.players[p]!.life;
    await one.until(() => one.standing!.loop !== undefined);
    expect(await one.ask({ t: 'loop', times: 5 })).toBe('It isn’t your decision.');
    expect(await me.ask({ t: 'loop', times: 500 })).toBeNull();
    for (const s of [one, two]) await s.until(() => s.standing!.loop?.times === 500);
    expect(two.standing!.loop).toMatchObject({ player: p, each: [{ kind: 'life', n: 1 }] });
    expect([...two.standing!.loop!.waiting!].sort()).toEqual([one, two].map((s) => s.view!.viewer!).sort());
    expect(await one.ask({ t: 'loop', let: true })).toBeNull();
    expect(await two.ask({ t: 'loop', let: true })).toBeNull();
    for (const s of seats) await s.until(() => s.view!.players[p]!.life === life + 500);
    for (const s of seats) expect(plain(s.view!)).toEqual(plain(await whole(s)));
    // Stopped by one of them: it is theirs to act.
    expect(await me.ask({ t: 'loop', times: 500 })).toBeNull();
    expect(await two.ask({ t: 'loop', let: false })).toBeNull();
    await two.until(() => two.mine);
    expect(two.view!.players[p]!.life).toBe(life + 500);
    expect(await two.act({ type: 'pass' })).toBeNull();
    await me.until(() => me.view!.players[p]!.life === life + 501);
    await Promise.all(seats.map((x) => x.until(() => x.standing!.n === me.standing!.n)));
    const before = seats.map((s) => plain(s.view!));
    // Everything of it is on disk.
    await stop('SIGKILL');
    const again = await start(data);
    for (const [i, s] of seats.entries()) expect(plain(await whole(s, again))).toEqual(before[i]);
    await stop('SIGKILL');
  }, 60_000);

  it('tells everyone when it stops, and keeps their game', async () => {
    const data = fresh();
    const port = await start(data);
    const seats = await table(port, 2);
    await play(seats, 5);
    const before = plain(seats[0]!.view!);
    const code = stop('SIGTERM');
    await seats[0]!.until(() => seats[0]!.closed !== null);
    expect(seats[0]!.closed!.code).toBe(1012);
    expect(await code).toBe(0);
    const again = await start(data);
    expect(plain(await whole(seats[0]!, again))).toEqual(before);
    await stop('SIGKILL');
  }, 60_000);
});
const dataOf = (): string => /kept in (\S+)/.exec(running!.out.join(''))![1]!;

describe('what it doesn’t let happen', () => {
  it('nonsense, other people’s seats, other people’s turns', async () => {
    const port = await start(fresh(), { ROOMS_PER_HOUR: '3' });
    expect(await post(port, '', { name: 'Ann', deck: { cards: ['Nothing Like It'] } })).toMatchObject({ status: 400 });
    expect(await post(port, '', { name: 'Ann', deck: { ...deck, cards: [...deck.cards, 'No Such Card'] } })).toMatchObject({ status: 400, body: { error: 'The server doesn’t know No Such Card.' } });
    expect((await fetch(`http://127.0.0.1:${port}/api/rooms`, { method: 'POST', body: '{' })).status).toBe(400);
    expect((await fetch(`http://127.0.0.1:${port}/api/rooms/../../etc/passwd`)).status).toBe(404);
    expect((await fetch(`http://127.0.0.1:${port}/../package.json`)).status).toBe(404);
    const seats = await table(port, 2);
    const [a, b] = seats as [Seat, Seat];
    // A seat is its token.
    const thief = await new Seat(port, a.room, 'not-the-token').connect();
    expect(thief.messages[0]).toMatchObject({ t: 'error', status: 403 });
    const onlooker = await new Seat(port, a.room).connect();
    expect(onlooker.messages[0]).toMatchObject({ t: 'error', status: 403 });
    expect((await post(port, `/${a.room}/join`, { name: 'Late', deck })).status).toBe(409);
    // Only whoever's decision it is; and saying they are somebody else doesn't make them that.
    const [who, other] = a.mine ? [a, b] : [b, a];
    expect(await other.act({ type: 'choose', player: who.view!.viewer, answer: { kind: 'mulligan', keep: true } })).toMatch(/another player/);
    for (const junk of [null, 'x', { type: 7 }, { type: 'cast', object: '__proto__' }, { type: 'choose', answer: { kind: 'mulligan', keep: 'x'.repeat(100) }, constructor: 1 }, { type: 'manual', op: { kind: 'move', object: 'o1', to: 'nowhere' } }]) await other.act(junk as never);
    for (const m of ['{', '[]', '"x"', '{"t":"nope"}', '{"t":"stops","stops":{"mine":"all"}}']) other.ws.send(m);
    expect(await who.act({ type: 'choose', answer: { kind: 'mulligan', keep: true } })).toBe(null);
    expect(plain(who.view!)).toEqual(plain(await whole(who)));
    // What is said before the table has answered is heard once it has.
    const hasty = new Seat(port, a.room, a.token);
    const welcome = hasty.connect();
    hasty.ws.once('open', () => hasty.send({ t: 'nope', id: 'early' }));
    await welcome;
    await hasty.until(() => hasty.messages.some((m) => m.id === 'early'));
    expect(hasty.messages.find((m) => m.id === 'early')).toMatchObject({ error: 'There is no such message.' });
    hasty.close();
    // Too much at once.
    const flood = await new Seat(port, a.room, a.token).connect();
    for (let i = 0; i < 200; i++) flood.ws.send('{"t":"ping"}');
    await flood.until(() => flood.closed !== null);
    expect(flood.closed!.code).toBe(1008);
    const big = await new Seat(port, a.room, a.token).connect();
    big.ws.send(`{"t":"act","x":"${'y'.repeat(70_000)}"}`);
    await big.until(() => big.closed !== null);
    // (1006: the line was cut while the rest was still on its way, before the reason got through.)
    expect([1009, 1006]).toContain(big.closed!.code);
    expect((await (await fetch(`http://127.0.0.1:${port}/healthz`)).json()) as object).toMatchObject({ ok: true, processesReplaced: 0 });
    // One more table, and then not for a while.
    expect((await post(port, '', { name: 'Ann', deck })).status).toBe(201);
    expect((await post(port, '', { name: 'Ann', deck })).status).toBe(201);
    expect((await post(port, '', { name: 'Ann', deck })).status).toBe(429);
    await stop('SIGKILL');
  }, 60_000);
});

describe('players who aren’t there', () => {
  it('have decisions made for them when their time is up, and can be played on without', async () => {
    const port = await start(fresh());
    const [a, b] = (await table(port, 2, { clock: 5, watch: true })) as [Seat, Seat];
    const waiting = a.mine ? a : b;
    const n = waiting.standing!.n;
    // Five seconds are the fewest there are: nobody does anything, and the hand is kept for them.
    await waiting.until(() => waiting.standing!.n > n, 9000);
    await play([a, b], 6);
    // Somebody watches: what everyone sees, and nothing more.
    const c = await new Seat(port, a.room).connect();
    await c.until(() => c.view !== null);
    expect([typeof c.view!.zones.hand.p1, typeof c.view!.zones.hand.p2]).toEqual(['number', 'number']);
    b.close();
    await new Promise((ok) => setTimeout(ok, 150));
    a.send({ t: 'absent', seat: b.view!.viewer });
    await a.until(() => a.messages.some((m) => m.t === 'room' && (m.room as { seats: { absent: boolean }[] }).seats.some((s) => s.absent)));
    expect(a.mine).toBe(true);
    await play([a], 4);
    // They come back, and decide for themselves again.
    const back = await new Seat(port, b.room, b.token).connect();
    await a.until(() => !(a.messages.filter((m) => m.t === 'room').at(-1)!.room as { seats: { absent: boolean }[] }).seats.some((s) => s.absent));
    await back.until(() => back.view !== null);
    expect(await play([a, back], 4)).toBe(4);
    await stop('SIGKILL');
  }, 60_000);
});

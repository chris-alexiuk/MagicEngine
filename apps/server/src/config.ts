/** How the server runs, from the environment. */
export interface Config {
  port: number;
  host: string;
  /** Where games are kept. */
  dataDir: string;
  /** The compiled card database. */
  cards: string;
  /** A built web app to serve as well, if there is one. */
  webDir: string | null;
  /** Threads that games run in. */
  workers: number;
  /** Milliseconds a game may take over one action before its thread is given up on. */
  actionTime: number;
  /** Rooms there may be in all, and open for one address in an hour. */
  maxRooms: number;
  roomsPerHour: number;
  /** Requests a second from one address (opening, joining, starting: playing goes over a connection). */
  requestsPerSecond: number;
  /** Connections in all, and from one address. */
  maxConnections: number;
  connectionsPerAddress: number;
  /** Hours after which a room nobody has touched is forgotten. */
  keepHours: number;
  /** Behind a proxy that says who is calling (X-Forwarded-For). */
  trustProxy: boolean;
}

export function configFrom(env: Record<string, string | undefined>, cores: number): Config {
  const num = (name: string, d: number): number => {
    const v = env[name];
    if (v === undefined || v === '') return d;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new Error(`${name} has to be a number, not “${v}”.`);
    return n;
  };
  return {
    port: num('PORT', 8787),
    host: env.HOST ?? '0.0.0.0',
    dataDir: env.DATA_DIR ?? './data',
    cards: env.CARDS ?? '../web/public/cards.json.gz',
    webDir: env.WEB_DIR || null,
    workers: Math.max(1, num('WORKERS', Math.max(1, cores - 1))),
    actionTime: num('ACTION_TIME_MS', 15_000),
    maxRooms: num('MAX_ROOMS', 2000),
    roomsPerHour: num('ROOMS_PER_HOUR', 30),
    requestsPerSecond: num('REQUESTS_PER_SECOND', 5),
    maxConnections: num('MAX_CONNECTIONS', 5000),
    connectionsPerAddress: num('CONNECTIONS_PER_ADDRESS', 40),
    keepHours: num('KEEP_HOURS', 24 * 14),
    trustProxy: env.TRUST_PROXY === '1',
  };
}

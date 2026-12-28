import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { BUILT_IN, Player, type BuiltIn } from '@mtg/engine';
import { cardText, describeGame, visibleCards, type Reply } from '@mtg/host';
import type { Asked, Policy, SeatResult } from './pod.js';

/**
 * Players outside this program: a process that reads and writes lines of JSON, or a server that takes the same as POST
 * requests. In any language, and as slow as a language model is. packages/sim/PROTOCOL.md is what they are written to.
 */

/** One question, as it goes over the wire. */
export interface AskMessage {
  type: 'ask';
  id: number;
  game: string;
  seat: string;
  question: Asked['question'];
  /** The table in words, as this seat sees it. */
  table: string;
  /** What happened since it was last asked. */
  news: string[];
  /** What the cards say that this seat hasn't been told yet in this game. */
  cards: Record<string, string>;
  problem?: string;
}

/** What makes an Asked into a message: which cards a seat has been told about is kept for each game. */
export class Teller {
  private told = new Map<string, Set<string>>();
  private n = 0;
  ask(a: Asked): AskMessage {
    const key = `${a.game}/${a.seat}`;
    let told = this.told.get(key);
    if (!told) this.told.set(key, (told = new Set()));
    const cards: Record<string, string> = {};
    for (const k of visibleCards(a.state)) {
      if (told.has(k)) continue;
      told.add(k);
      const text = cardText(a.state, k);
      if (text) cards[a.state.cards[k]!.name] = text;
    }
    return { type: 'ask', id: ++this.n, game: a.game, seat: a.seat, question: a.question, table: describeGame(a.state, a.seat), news: a.news, cards, ...(a.problem ? { problem: a.problem } : {}) };
  }
  forget(game: string, seat: string): void {
    this.told.delete(`${game}/${seat}`);
  }
}

const picksOf = (x: unknown): Reply => {
  const picks = (x as { picks?: unknown } | null)?.picks;
  return (Array.isArray(picks) ? picks : typeof picks === 'number' ? [picks] : [NaN]) as Reply;
};

/** An agent in a process of its own: a line of JSON for each message, a line back for each question. One process plays many games at once. */
export function processAgent(name: string, command: string): Policy & { close(): void } {
  let child: ChildProcess | null = null;
  const teller = new Teller();
  const waiting = new Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void }>();
  const start = (): ChildProcess => {
    if (child) return child;
    child = spawn(command, { shell: true, stdio: ['pipe', 'pipe', 'inherit'] });
    createInterface({ input: child.stdout! }).on('line', (line) => {
      let m: { id?: number };
      try {
        m = JSON.parse(line) as typeof m;
      } catch {
        return; // (Something it printed; not an answer.)
      }
      const w = m.id !== undefined ? waiting.get(m.id) : undefined;
      if (!w) return;
      waiting.delete(m.id!);
      w.resolve(picksOf(m));
    });
    child.stdin!.on('error', () => undefined);
    child.on('exit', (code) => {
      for (const w of waiting.values()) w.reject(new Error(`the agent ${name} ended (code ${code})`));
      waiting.clear();
      child = null;
    });
    child.stdin!.write(`${JSON.stringify({ type: 'hello', protocol: 1 })}\n`);
    return child;
  };
  const say = (m: object): void => void start().stdin!.write(`${JSON.stringify(m)}\n`);
  return {
    name,
    begin: (game, seat, setup) => say({ type: 'begin', game, seat, ...setup }),
    answer: (a) =>
      new Promise<Reply>((resolve, reject) => {
        const m = teller.ask(a);
        waiting.set(m.id, { resolve, reject });
        say(m);
      }),
    end: (game, seat, result) => {
      teller.forget(game, seat);
      say({ type: 'end', game, seat, result });
    },
    close: () => {
      child?.stdin?.end();
      const c = child;
      setTimeout(() => c?.kill(), 2000).unref();
    },
  };
}

/** An agent behind a URL: each message is a POST with JSON, and the answer to a question is its response. */
export function httpAgent(name: string, url: string): Policy {
  const teller = new Teller();
  const post = async (m: object): Promise<unknown> => {
    let last: unknown;
    for (let i = 0; i < 4; i++) {
      try {
        const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(m) });
        if (r.ok) return (await r.json().catch(() => null)) as unknown;
        last = new Error(`${url}: HTTP ${r.status}`);
        if (r.status < 500 && r.status !== 429) break;
      } catch (err) {
        last = err;
      }
      await new Promise((ok) => setTimeout(ok, 500 * 2 ** i));
    }
    throw last;
  };
  return {
    name,
    begin: async (game, seat, setup) => void (await post({ type: 'begin', game, seat, ...setup })),
    answer: async (a) => picksOf(await post(teller.ask(a))),
    end: async (game, seat, result: SeatResult) => {
      teller.forget(game, seat);
      await post({ type: 'end', game, seat, result }).catch(() => null);
    },
  };
}

/** "random", "develop", "computer", "idle", "http://…", or a command to run. */
export function agentFrom(spec: AgentSpec, seed: string): Policy & { close?(): void } {
  if (isBuiltIn(spec.play)) return builtIn(spec.play, seed, spec.name);
  if (/^https?:\/\//.test(spec.play)) return httpAgent(spec.name, spec.play);
  return processAgent(spec.name, spec.play);
}

export interface AgentSpec {
  name: string;
  /** What plays: see agentFrom. */
  play: string;
}

export const isBuiltIn = (play: string): play is BuiltIn => (BUILT_IN as readonly string[]).includes(play);
/** One of the engine's own players. Asked about anything but its move (a loop, whether to stop it), it lets things be. */
export function builtIn(play: BuiltIn, seed: string | number = 1, name: string = play): Policy {
  return { name, player: new Player(play, String(seed)), answer: ({ question: q }) => (q.number ? [q.min] : Array.from({ length: q.min }, (_, i) => (q.repeat ? 0 : i))) };
}

/** "name=how it is played"; a built-in player or a URL may stand alone. */
export function parseAgent(text: string): AgentSpec {
  const m = /^([\w .-]+)=(.+)$/s.exec(text);
  return m && !/^https?:/.test(text) ? { name: m[1]!, play: m[2]! } : { name: text, play: text };
}

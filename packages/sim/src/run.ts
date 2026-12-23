import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Action } from '@mtg/engine';
import type { CardDef } from '@mtg/schema';
import { agentFrom, BUILT_IN, type AgentSpec } from './agents.js';
import type { PodRecord, PodSpec } from './bench.js';
import type { Cards } from './cards.js';
import { seatWith, type DeckPool } from './decks.js';
import { playPod, type Policy } from './pod.js';

/** Many games at once: in this process side by side (agents that wait for an answer elsewhere), and in several processes. */

export interface PlayOptions {
  agents: AgentSpec[];
  maxTurns: number;
  /** Milliseconds for one answer (0: no limit). */
  answerTime: number;
  askAlways?: boolean;
  /** Keep every game's actions with its result, so that it can be watched again. */
  logs?: boolean;
}

export type Finished = PodRecord & { log?: Action[] };

const seatIds = ['p1', 'p2', 'p3', 'p4'];

/** One game of a schedule. */
export async function playSpec(spec: PodSpec, pool: DeckPool, cards: Cards, policies: ReadonlyMap<string, Policy>, opts: PlayOptions): Promise<Finished> {
  const defs: Record<string, CardDef> = { ...cards.dungeons };
  const seats = spec.seats.map((s, i) => {
    const deck = pool.decks.find((d) => d.id === s.deck);
    if (!deck) throw new Error(`There is no deck ${s.deck}.`);
    // (A table where two seats have the same name can't be talked about: seats are named by where they sit.)
    return seatWith(seatIds[i]!, `Player ${i + 1}`, deck, cards, defs);
  });
  const { record, match } = await playPod(
    spec.game,
    { seats, seed: spec.seed, firstPlayer: seatIds[0]! },
    { cards: defs, maxTurns: opts.maxTurns, answerTime: opts.answerTime, ...(opts.askAlways ? { askAlways: true } : {}), policies: Object.fromEntries(spec.seats.map((s, i) => [seatIds[i]!, policies.get(s.agent)!])) },
  );
  return { ...record, spec, ...(opts.logs ? { log: match.log } : {}) };
}

/** Plays them all here, `parallel` at a time. */
export async function playHere(specs: readonly PodSpec[], pool: DeckPool, cards: Cards, opts: PlayOptions, parallel: number, done: (r: Finished) => void): Promise<void> {
  const queue = [...specs];
  const work = async (): Promise<void> => {
    for (let spec = queue.shift(); spec; spec = queue.shift()) {
      // (Built-in players get dice of their own for each game, so that a game comes out the same whenever it is played.)
      const mine = new Map<string, Policy>();
      for (const a of opts.agents) mine.set(a.name, shared.get(a.name) ?? agentFrom(a, `${spec.game} ${spec.seed} ${a.name}`));
      done(await playSpec(spec, pool, cards, mine, opts));
    }
  };
  const shared = new Map<string, Policy & { close?(): void }>();
  for (const a of opts.agents) if (!BUILT_IN.includes(a.play)) shared.set(a.name, agentFrom(a, ''));
  try {
    await Promise.all(Array.from({ length: Math.max(1, parallel) }, work));
  } finally {
    for (const p of shared.values()) p.close?.();
  }
}

/**
 * The same in several processes, each given a game as it finishes the last. A process that dies takes one game with it: the
 * game is tried once more elsewhere, and then given up.
 */
export async function playApart(specs: readonly PodSpec[], processes: number, args: string[], done: (r: Finished) => void, lost: (spec: PodSpec, why: string) => void): Promise<void> {
  const queue = specs.map((spec) => ({ spec, tries: 0 }));
  const run = (): Promise<void> =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [...process.execArgv, process.argv[1]!, 'worker', ...args], { stdio: ['pipe', 'pipe', 'inherit'] });
      let current: (typeof queue)[number] | undefined;
      const next = (): void => {
        current = queue.shift();
        if (current) child.stdin.write(`${JSON.stringify(current.spec)}\n`);
        else child.stdin.end();
      };
      createInterface({ input: child.stdout }).on('line', (line) => {
        if (!line.startsWith('{')) return;
        done(JSON.parse(line) as Finished);
        current = undefined;
        next();
      });
      child.stdin.on('error', () => undefined);
      child.on('exit', (code, signal) => {
        if (current) {
          if (current.tries++ < 1) queue.push(current);
          else lost(current.spec, `the process playing it ended (${signal ?? code})`);
          if (queue.length) return void run().then(resolve);
        }
        resolve();
      });
      next();
    });
  await Promise.all(Array.from({ length: Math.min(processes, specs.length) }, run));
}

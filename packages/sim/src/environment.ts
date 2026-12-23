import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import type { Reply } from '@mtg/host';
import { agentFrom, BUILT_IN, Teller, type AgentSpec } from './agents.js';
import type { PodSpec } from './bench.js';
import type { Cards } from './cards.js';
import type { DeckPool } from './decks.js';
import type { Policy } from './pod.js';
import { playSpec } from './run.js';

/**
 * Games for a program that drives them — a training loop, a notebook — over stdin and stdout, a line of JSON at a time. The
 * program starts games and plays the seats it wants to; the rest are played here.
 *
 *   → {"type":"new","game":"g1","seed":"1","seats":[{"deck":"kinnan","agent":"me"},{"deck":"sisay","agent":"develop"},…],"turns":40}
 *   ← {"type":"ask","id":1,"game":"g1","seat":"p1","question":{…},"table":"…","news":[…],"cards":{…}}
 *   → {"type":"answer","id":1,"picks":[0]}
 *   ← {"type":"done","game":"g1",…}
 *   → {"type":"decks"}          ← {"type":"decks","decks":[…]}
 *   → {"type":"stop","game":"g1"}
 *
 * Any number of games can be going at once. An agent that isn't one of the built-in ones is the program itself.
 */
export async function serveEnvironment(pool: DeckPool, cards: Cards, input: Readable, output: Writable): Promise<void> {
  const say = (m: object): void => void output.write(`${JSON.stringify(m)}\n`);
  const waiting = new Map<number, { game: string; resolve: (r: Reply) => void; reject: (e: Error) => void }>();
  const teller = new Teller();
  const outside = (name: string): Policy => ({
    name,
    answer: (a) =>
      new Promise<Reply>((resolve, reject) => {
        const m = teller.ask(a);
        waiting.set(m.id, { game: a.game, resolve, reject });
        say(m);
      }),
    end: (game, seat) => teller.forget(game, seat),
  });
  const running = new Set<Promise<void>>();
  say({ type: 'ready', protocol: 1 });
  for await (const line of createInterface({ input })) {
    if (!line.trim()) continue;
    let m: { type?: string; id?: number; picks?: unknown; game?: string; seed?: string | number; seats?: PodSpec['seats']; turns?: number };
    try {
      m = JSON.parse(line) as typeof m;
    } catch {
      say({ type: 'error', error: 'That line isn’t JSON.' });
      continue;
    }
    if (m.type === 'answer') {
      const w = waiting.get(m.id ?? -1);
      waiting.delete(m.id ?? -1);
      if (w) w.resolve((Array.isArray(m.picks) ? m.picks : typeof m.picks === 'number' ? [m.picks] : [NaN]) as Reply);
      else say({ type: 'error', error: `Nothing is waiting for answer ${m.id}.` });
    } else if (m.type === 'decks') say({ type: 'decks', decks: pool.decks.map(({ id, name, commanders }) => ({ id, name, commanders })) });
    else if (m.type === 'stop') {
      for (const [id, w] of waiting) {
        if (w.game !== m.game) continue;
        waiting.delete(id);
        w.reject(new Error('stopped'));
      }
    } else if (m.type === 'new' && m.game && m.seats?.length === 4) {
      const game = m.game;
      const spec: PodSpec = { game, round: 0, seed: String(m.seed ?? 1), seats: m.seats };
      const names = [...new Set(m.seats.map((s) => s.agent))];
      const policies = new Map(names.map((n) => [n, BUILT_IN.includes(n) ? agentFrom({ name: n, play: n } satisfies AgentSpec, `${game} ${spec.seed} ${n}`) : outside(n)]));
      const run = playSpec(spec, pool, cards, policies, { agents: [], maxTurns: m.turns ?? 40, answerTime: 0 })
        .then((r) => say({ type: 'done', ...r }))
        .catch((err: Error) => say({ type: 'done', game, error: err.message }));
      running.add(run);
      void run.finally(() => running.delete(run));
    } else say({ type: 'error', error: 'A game takes {"type":"new","game":…,"seats":[four of {"deck":…,"agent":…}]}.' });
  }
  await Promise.all(running);
}

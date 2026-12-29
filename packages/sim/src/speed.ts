/**
 * How fast it is: the same games every time, timed. Run before and after a change that could matter:
 *
 *   pnpm speed [cards.json.gz] [--games N]
 *
 * Times are for one core and vary by a tenth from run to run, more between machines: compare two runs on the same one, one
 * after the other. What a game comes to (the number in brackets) is the same on all of them as long as the rules engine and
 * the built-in players do the same: if it isn't, the times aren't of the same games.
 */
import { chars, createGame, legalActions, Player, playGame, viewFor, type BuiltIn, type GameState, type PlayerId, type PlayerView } from '@mtg/engine';
import { advance, COMPUTER_STOPS, decider, DEFAULT_STOPS, diffView, narrate, peekPass, step, Table, type Ctx, type Reply } from '@mtg/host';
import type { CardDef } from '@mtg/schema';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Teller } from './agents.js';
import { loadCards } from './cards.js';
import { seatWith, type DeckPool } from './decks.js';
import { playPod, type Policy } from './pod.js';

const args = process.argv.slice(2).filter((a) => a !== '--');
const at = args.indexOf('--games');
const games = at < 0 ? 8 : Number(args.splice(at, 2)[1]);
const here = (p: string): string => fileURLToPath(new URL(p, import.meta.url));
const cards = loadCards(args[0] ?? here('../../../apps/web/public/cards.json.gz'));
const pool = JSON.parse(readFileSync(here('../decks/cedh-2026.json'), 'utf8')) as DeckPool;
const ids: PlayerId[] = ['p1', 'p2', 'p3', 'p4'];

const defs: Record<string, CardDef> = { ...cards.dungeons };
const tables = Array.from({ length: games }, (_, n) => ids.map((id, i) => seatWith(id, id, pool.decks[(n * 4 + i) % pool.decks.length]!, cards, defs)));
const setup = (n: number) => ({ players: tables[n]!, cards: defs, format: 'commander' as const, seed: `speed ${n}` });

const middle = (l: number[], x: number): string => l.sort((a, b) => a - b)[Math.floor((l.length - 1) * x)]!.toFixed(2);
const say = (what: string, each: string, l: number[], came: number): void =>
  console.log(`${what.padEnd(58)} ${(l.reduce((a, b) => a + b, 0) / l.length).toFixed(2).padStart(8)} ms ${each.padEnd(11)} median ${middle(l, 0.5).padStart(7)}, 95% under ${middle(l, 0.95).padStart(7)}   (${came})`);
const timed = <T>(into: number[], f: () => T): T => {
  const t = performance.now();
  const r = f();
  into.push(performance.now() - t);
  return r;
};

/** Whole games in the engine. */
function bots(what: string, who: (n: number, seat: number) => BuiltIn): void {
  const l: number[] = [];
  let actions = 0;
  for (let n = 0; n < games; n++) actions += timed(l, () => playGame(setup(n), ids.map((id, i) => new Player(who(n, i), `${n} ${id}`)))).actions;
  say(what, 'a game', l, actions);
}

/** One person at a screen, against three of the engine's players: what the web app does between a click and the next. */
function screen(): void {
  const [click, look, theirs]: number[][] = [[], [], []];
  let actions = 0;
  for (let n = 0; n < games; n++) {
    const ctx: Ctx = { stops: { p1: DEFAULT_STOPS, p2: COMPUTER_STOPS, p3: COMPUTER_STOPS, p4: COMPUTER_STOPS }, passUntil: null, dummies: new Set() };
    const players = new Map(ids.map((id) => [id, new Player('computer', `${n} ${id}`)]));
    let g = advance(createGame(setup(n)).state, ctx).state;
    let last: { view: PlayerView; of: GameState } | null = null;
    for (let p = decider(g); p && g.turn <= 24; p = decider(g)) {
      if (p === 'p1')
        timed(look!, () => {
          last = { view: viewFor(g, 'p1', last), of: g };
          if (g.priority === 'p1' && !g.pending) legalActions(g, 'p1');
          if (g.priority === 'p1' && !g.pending && !g.stack.length) peekPass(g, 'p1', ctx);
          for (const id of g.zones.battlefield) chars(g, g.objects[id]!);
        });
      const move = players.get(p)!.move(g);
      const r = move && timed(p === 'p1' ? click! : theirs!, () => {
        const done = step(g, move.action, ctx);
        if (done.ok) for (const s of done.applied.steps) narrate(s.before, s.after, s.events, () => 0);
        return done;
      });
      if (!r?.ok) throw new Error(r ? r.error : 'nothing to do');
      actions += r.applied.steps.length;
      g = r.applied.state;
    }
  }
  say('The app: a click carried out, up to the next decision', 'a click', click!, actions);
  say('The app: what the screen asks of a new state', 'a decision', look!, look!.length);
  say('The app: a computer opponent’s move carried out', 'a move', theirs!, theirs!.length);
}

/** A game on the server, each seat a screen that is sent what it sees. */
function server(): void {
  const l: number[] = [];
  let sent = 0;
  for (let n = 0; n < games; n++) {
    const table = new Table({ seats: tables[n]!, seed: `speed ${n}` }, { cards: defs });
    for (const id of ids) table.setStops(id, COMPUTER_STOPS);
    table.advance(() => undefined);
    const players = new Map(ids.map((id) => [id, new Player('computer', `${n} ${id}`)]));
    const has = new Map(ids.map((id) => [id, { view: null as PlayerView | null, known: new Set<string>() }]));
    for (let p = table.match.decider; p && table.match.state.turn <= 24; p = table.match.decider) {
      const { action } = players.get(p)!.move(table.match.state)!;
      timed(l, () => {
        const r = table.act(p!, action, (s) => {
          for (const [id, h] of has) {
            const seen = table.match.seen(s.action, s.events, id);
            const view = table.match.view(id);
            sent += JSON.stringify({ ...seen, patch: diffView(h.view, view, h.known) }).length;
            h.view = view;
          }
        });
        if (!r.ok) throw new Error(r.error);
      });
    }
  }
  say('The server: an action, and telling four screens of it', 'an action', l, sent);
}

/** Programs that read each question in words, and answer at once. */
async function agents(): Promise<void> {
  const l: number[] = [];
  let questions = 0;
  for (let n = 0; n < games; n++) {
    const teller = new Teller();
    let read = 0;
    const agent: Policy = {
      name: 'reader',
      answer: (a): Reply => {
        read += JSON.stringify(teller.ask(a)).length;
        const q = a.question;
        // (Something else each time, but the same in every run.)
        return q.number ? [q.min] : q.kind === 'act' ? [read % q.options.length] : Array.from({ length: q.min }, (_, i) => (q.repeat ? 0 : i));
      },
    };
    const before = performance.now();
    const { record } = await playPod(`speed ${n}`, { seats: tables[n]!, seed: `speed ${n}` }, { policies: Object.fromEntries(ids.map((id) => [id, agent])), cards: defs, maxTurns: 16 });
    const asked = record.seats.reduce((k, s) => k + s.questions, 0);
    l.push((performance.now() - before) / asked);
    questions += asked;
  }
  say('An outside agent: everything around a question', 'a question', l, questions);
}

bots('Four “computer” players', () => 'computer');
bots('A mix of the built-in players', (n, i) => (['random', 'computer', 'develop'] as const)[(n + i) % 3]!);
screen();
server();
await agents();

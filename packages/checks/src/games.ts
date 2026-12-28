/**
 * Robustness check: random testers play many games with random decks from the card pool, and every action is checked
 * (crates/engine/src/checks/random_games.rs says for what).
 *
 *   games.ts <cards.json.gz> [--games N] [--seed S] [--players 2|3|4] [--format constructed|commander] [--focus REGEX]
 *            [--probe N] [--views N] [--jobs N] [--report-unlisted] [--verbose]
 *   games.ts <cards.json.gz> --seed S … --game N [--at STEP [--dump FILE] | --log FILE]
 *
 * --focus fills about half of each deck with cards whose name or text matches REGEX (to try out a new mechanic).
 * --probe N looks for actions the engine takes and never listed in one state in N (default 40; 0: never), --views N for what a
 *   player is shown and shouldn't be (default 10).
 * --game N plays only that game of the run, as it was: a failure says which game and step it was in. --at STEP stops there and
 *   prints the action; --dump writes the state and the action to a file. --log writes every action of the game.
 * Exit code 1 if anything failed. With --report-unlisted, unlisted actions are printed all the same but don't fail the run.
 */
import { randomGames, type Failure } from '@mtg/engine/checks';
import type { CardDB, CardDef } from '@mtg/schema';
import { first, flag, jobs, num, opt, read, write } from './cli.js';
import { dungeonsOf } from './props.js';

if (!first) throw new Error('usage: games.ts <cards.json.gz> [--games N] [--seed S] [--players N]');
const db = read<CardDB>(first);
const focus = opt('--focus') === undefined ? undefined : new RegExp(opt('--focus')!);
const matches = (c: CardDef): boolean => focus!.test(c.name) || c.faces.some((f) => focus!.test(f.name) || focus!.test(f.oracle));
const wanted = focus ? db.cards.filter(matches).map((c) => c.id) : undefined;
if (wanted) console.log(`focus: ${wanted.length} cards`);

const pool = Object.fromEntries(db.cards.map((c) => [c.id, c]));
const [games, seed, only, at, log] = [num('--games') ?? 40, num('--seed') ?? 1, num('--game'), num('--at'), opt('--log')];
const started = Date.now();
const r = randomGames(pool, {
  games,
  seed,
  ...(num('--players') ? { players: num('--players')! } : {}),
  commander: opt('--format') === 'commander',
  ...(wanted ? { focus: wanted } : {}),
  dungeons: dungeonsOf(db),
  probe: num('--probe') ?? 40,
  views: num('--views') ?? 10,
  jobs: jobs(),
  ...(only === undefined ? {} : { only }),
  ...(at === undefined ? {} : { at }),
  log: log !== undefined,
});
if (log) write(log, r.log ?? []);
if (at !== undefined) {
  console.log(r.scene ? JSON.stringify(r.scene.action) : 'the game doesn’t get there');
  if (r.scene && opt('--dump')) write(opt('--dump')!, r.scene);
}

const n = (what: string): number => r.counts[what] ?? 0;
const seconds = (Date.now() - started) / 1000;
if (flag('--verbose')) for (const [game, turns, actions] of r.each) console.log(`game ${game}: ${turns} turns, ${actions} actions`);
console.log(`${n('games')} games, ${n('turns')} turns, ${n('actions')} actions in ${seconds.toFixed(1)} s (${Math.round(n('actions') / seconds)} a second)`);
console.log(`  slowest action: ${r.slowest.ms.toFixed(0)} ms (game ${r.slowest.game}) ${r.slowest.ms > 500 ? r.slowest.action.slice(0, 200) : ''}`);
console.log(`  triggers ${n('triggers')}, resolved ${n('resolved')}, by hand ${n('by hand')}, fizzled ${n('fizzled')}, tokens ${n('tokens')}, X above 0 ${n('X played')}`);
if (n('commander casts offered')) console.log(`  commander: a cast from the command zone offered ${n('commander casts offered')} times, ${n('command zone choices')} command-zone choices`);
for (const kind of ['crash', 'rejected', 'invariant', 'leak', 'unlisted'] as const) {
  const list = r.failures.filter((f) => f.kind === kind);
  console.log(`  ${kind}: ${list.length}${kind === 'unlisted' ? ` (looked for in ${n('probed')} states)` : kind === 'leak' ? ` (looked for in ${n('looked')} states)` : ''}`);
  const grouped = new Map<string, Failure[]>();
  for (const f of list) grouped.set(f.detail.slice(0, 160), [...(grouped.get(f.detail.slice(0, 160)) ?? []), f]);
  const groups = [...grouped].sort((a, b) => b[1].length - a[1].length);
  for (const [detail, fs] of groups.slice(0, 30)) console.log(`    ×${fs.length} ${detail}\n        e.g. --game ${fs[0]!.game} --at ${fs[0]!.step}: ${fs[0]!.action.slice(0, 300)}`);
}
process.exit(r.failures.some((f) => f.kind !== 'unlisted' || !flag('--report-unlisted')) ? 1 : 0);

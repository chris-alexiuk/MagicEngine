import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseAgent } from './agents.js';
import { schedule, standings, standingsText, type PodSpec } from './bench.js';
import { loadCards } from './cards.js';
import { deckProblems, notAutomatic, type DeckPool, type SimDeck } from './decks.js';
import { serveEnvironment } from './environment.js';
import { findLine } from './lines.js';
import { playApart, playHere, type Finished, type PlayOptions } from './run.js';

const HELP = `sim — games of Commander played by program

  sim decks                         the decks, and whether every card in them plays by itself
  sim bench --agents A,B,… [--rounds N]
                                    agents against each other: four games to a round, from one deal, each of four
                                    players with each of its decks (see bench.ts)
  sim games --agents A,B,C,D --decks a,b,c,d [--games N]
                                    the same table N times, a new shuffle each time
  sim lines --deck a [--hands N] [--time SECONDS] [--turns N]
                                    how fast a deck can win, and how
  sim replay FILE GAME              a game of a results file (made with --logs) in words
  sim env                           games for a program at the other end of stdin and stdout (python/magic_sim)

  --agents   random, develop, idle; NAME=http://… ; NAME=a command to run   (PROTOCOL.md)
  --cards    the card database            (apps/web/public/cards.json.gz; pnpm cards:build)
  --pool     the decks                    (decks/cedh-2026.json)
  --combos   cards that win together, for sim lines   (decks/combos.json)
  --decks    only these of them, by id
  --seed     another set of shuffles      (1)
  --out      a line of JSON for each game, as it ends; games already in the file aren't played again
  --logs     with each game's actions, for sim replay
  --jobs     processes                    (one for each core)
  --parallel games at once in each process, for agents that wait on something else   (1)
  --turns    a game longer than this many turns is a draw   (40)
  --answer-time  seconds an agent has for one answer   (no limit)
  --ask-always   ask an agent even where it can only pass`;

const args = process.argv.slice(2).filter((a) => a !== '--');
const command = args.shift() ?? 'help';
const opt = (name: string, d = ''): string => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1]! : d;
};
const has = (name: string): boolean => args.includes(`--${name}`);
const here = dirname(fileURLToPath(import.meta.url));
/** Next to the source, or — bundled — next to the package. */
const beside = (path: string): string => [join(here, path), join(here, '..', path)].find(existsSync) ?? join(here, '..', path);

const pool = (): DeckPool => JSON.parse(readFileSync(opt('pool', beside('decks/cedh-2026.json')), 'utf8')) as DeckPool;
const cards = () => loadCards(opt('cards', beside('../../apps/web/public/cards.json.gz')));
const chosen = (p: DeckPool): SimDeck[] => {
  const ids = opt('decks', opt('deck')).split(',').filter(Boolean);
  return ids.length ? ids.map((id) => p.decks.find((d) => d.id === id) ?? fail(`There is no deck ${id}. There are: ${p.decks.map((d) => d.id).join(', ')}`)) : p.decks;
};
const fail = (text: string): never => {
  console.error(text);
  process.exit(2);
};
const agents = () => opt('agents', 'develop').split(/,(?=[\w .-]+(?:=|,|$))/).map((s) => parseAgent(s.trim()));
const playing = (): PlayOptions => ({ agents: withFill(agents()), maxTurns: Number(opt('turns', '40')), answerTime: 1000 * Number(opt('answer-time', '0')), ...(has('ask-always') ? { askAlways: true } : {}), ...(has('logs') ? { logs: true } : {}) });
const withFill = (list: ReturnType<typeof agents>) => (list.length < 4 && !list.some((a) => a.name === 'develop') ? [...list, { name: 'develop', play: 'develop' }] : list);

/** Plays a schedule, writing each game down as it ends, and gives all of them back. */
async function play(specs: PodSpec[]): Promise<Finished[]> {
  const out = opt('out');
  const key = (s: PodSpec): string => `${s.game} ${s.seed} ${JSON.stringify(s.seats)}`;
  const before = out && existsSync(out) ? readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Finished) : [];
  const wanted = new Set(specs.map(key));
  const kept = before.filter((r) => wanted.has(key(r.spec)));
  const have = new Set(kept.map((r) => key(r.spec)));
  const todo = specs.filter((s) => !have.has(key(s)));
  if (kept.length) console.error(`${kept.length} of the games are in ${out} already.`);
  const started = Date.now();
  const results = [...kept];
  const done = (r: Finished): void => {
    results.push(r);
    if (out) appendFileSync(out, `${JSON.stringify(r)}\n`);
    const n = results.length - kept.length;
    const each = (Date.now() - started) / n / 1000;
    const winner = r.seats.findIndex((s) => s.won);
    console.error(`${results.length}/${specs.length}  ${r.game}: ${winner < 0 ? `no winner (${r.result.by})` : `${r.spec.seats[winner]!.agent} with ${r.spec.seats[winner]!.deck}`}, turn ${r.turns}, ${(r.ms / 1000).toFixed(1)} s; ${Math.ceil(((todo.length - n) * each) / 60)} min left`);
  };
  const jobs = Math.min(Number(opt('jobs', String(availableParallelism()))), todo.length);
  const parallel = Number(opt('parallel', '1'));
  if (jobs > 1) await playApart(todo, jobs, args.filter((a, i) => !['--jobs', '--out'].includes(a) && !['--jobs', '--out'].includes(args[i - 1] ?? '')), done, (s, why) => console.error(`${s.game} is lost: ${why}`));
  else if (todo.length) await playHere(todo, pool(), cards(), playing(), parallel, done);
  return results;
}

switch (command) {
  case 'decks': {
    const p = pool();
    const db = cards();
    console.log(`${p.about}\n`);
    let bad = 0;
    for (const d of chosen(p)) {
      const problems = deckProblems(d, db);
      const partly = notAutomatic(d, db);
      bad += problems.length;
      console.log(`${d.id.padEnd(22)} ${String(d.wins ?? '').padStart(3)} wins  ${problems.length ? `PROBLEMS: ${problems.join('; ')}` : 'legal'}; ${partly.length ? `${partly.length} not automatic: ${partly.map((c) => c.name).join('; ')}` : 'every card automatic'}`);
    }
    process.exit(bad ? 1 : 0);
  }
  case 'bench': {
    const p = pool();
    const decks = chosen(p);
    const db = cards();
    const partly = decks.filter((d) => notAutomatic(d, db).length);
    if (partly.length) console.error(`Not every card of these decks plays by itself, which costs them wins: ${partly.map((d) => `${d.id} (${notAutomatic(d, db).length})`).join(', ')}.`);
    const specs = schedule({ agents: agents().map((a) => a.name), decks: decks.map((d) => d.id), rounds: Number(opt('rounds', '5')), seed: opt('seed', '1') });
    const text = standingsText(standings(await play(specs)));
    console.log(text);
    if (opt('report')) writeFileSync(opt('report'), `${text}\n`);
    break;
  }
  case 'games': {
    const four = opt('decks').split(',').filter(Boolean);
    const who = agents().map((a) => a.name);
    if (four.length !== 4) fail('Four decks, please: --decks a,b,c,d');
    const seat = four.map((deck, i) => ({ deck, agent: who[i % who.length]! }));
    const specs = Array.from({ length: Number(opt('games', '10')) }, (_, i): PodSpec => ({ game: `g${i + 1}`, round: i, seed: `${opt('seed', '1')}/${i}`, seats: Array.from({ length: 4 }, (_x, k) => seat[(k + i) % 4]!) }));
    console.log(standingsText(standings(await play(specs))));
    break;
  }
  case 'worker': {
    // One game a line, one result a line.
    const p = pool();
    const db = cards();
    const o = playing();
    for await (const line of createInterface({ input: process.stdin })) {
      if (!line.trim()) continue;
      await playHere([JSON.parse(line) as PodSpec], p, db, o, 1, (r) => void process.stdout.write(`${JSON.stringify(r)}\n`));
    }
    break;
  }
  case 'lines': {
    const db = cards();
    const combos = JSON.parse(readFileSync(opt('combos', beside('decks/combos.json')), 'utf8')) as string[][];
    for (const d of chosen(pool())) {
      const found: (number | null)[] = [];
      let weights: Map<string, number> | undefined;
      for (let i = 0; i < Number(opt('hands', '1')); i++) {
        const l = findLine(d, `${opt('seed', '1')}/${i}`, { cards: db, turns: Number(opt('turns', '4')), time: 1000 * Number(opt('time', '60')), combos, ...(weights ? { weights } : {}) });
        weights = l.weights;
        found.push(l.turn);
        console.log(`${d.id}, hand ${i + 1}: ${l.turn === null ? 'no win found' : `wins on turn ${l.turn}`} (${l.games} games of ${l.actions} actions played to find it)`);
        if (l.turn !== null || has('all')) console.log(`${l.text.join('\n')}\n`);
        if (opt('out')) appendFileSync(opt('out'), `${JSON.stringify({ deck: d.id, seed: `${opt('seed', '1')}/${i}`, turn: l.turn, games: l.games, text: l.text })}\n`);
      }
      const by = (t: number): string => `${found.filter((x) => x !== null && x <= t).length}/${found.length} by turn ${t}`;
      console.log(`${d.id}: a win found for ${Array.from({ length: Number(opt('turns', '4')) }, (_, i) => by(i + 1)).join(', ')}\n`);
    }
    break;
  }
  case 'replay': {
    const { describeReplay } = await import('./replay.js');
    const [file, game] = args;
    const r = readFileSync(file ?? fail('Which file?'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Finished).find((x) => x.game === game) ?? fail(`There is no game ${game} in ${file}.`);
    if (!r.log) fail('That file was made without --logs.');
    console.log(describeReplay(r, pool(), cards()).join('\n'));
    break;
  }
  case 'env':
    await serveEnvironment(pool(), cards(), process.stdin, process.stdout);
    break;
  default:
    console.log(HELP);
    process.exit(command === 'help' || command === '--help' ? 0 : 2);
}

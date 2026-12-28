import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCards } from '@mtg/sim';
import { NativeSolver } from './native.js';
import { pack, pieces, prepare, type Field } from './prepare.js';
import { page } from './page.js';
import { sift } from './race.js';
import { plain, Runs } from './run.js';
import { Setup } from './setup.js';
import { JOBS, make, type Job } from './suite.js';
import type { Study } from './study.js';

/**
 *   pnpm lab prepare STUDY --cards cards.json.gz              asks the engine about the study's cards (studies/STUDY.survey.json)
 *   pnpm lab run STUDY --cards … --out DIR [JOB…] [--scale 0.1]   the runs, those that are done left alone (JOBS in suite.ts)
 *   pnpm lab page STUDY --cards … --out DIR --to page.html    what came of it, as one page
 *   pnpm lab swap STUDY --cards … --out DIR "Firestorm > Ad Nauseam; …"   a first look at some swaps, against opponents who go for it too
 *   pnpm lab hand STUDY --cards … "Dark Ritual; Polymorph; …"     what a hand is worth, from seven cards down to one
 */
const args = process.argv.slice(2).filter((a) => a !== '--');
const option = (name: string): string | undefined => { const i = args.indexOf(`--${name}`); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const here = fileURLToPath(new URL('..', import.meta.url));
const from = process.env.INIT_CWD ?? '.';
const pool = option('cards') ?? `${here}../../apps/web/public/cards.json.gz`, out = resolve(from, option('out') ?? `${here}out`), scale = Number(option('scale') ?? 1), to = option('to');
const [command, name, ...rest] = args;
if (!command || !name) { console.error('pnpm lab prepare|run|page|swap|hand STUDY …'); process.exit(2); }

const cards = loadCards(resolve(from, pool));
const find = (n: string) => cards.find(n);
const studies = `${here}studies`, fieldFile = `${here}../sim/decks/cedh-2026.json`;
const began = Date.now();
const say = (text: string): void => console.log(`${((Date.now() - began) / 60000).toFixed(1)}m  ${text}`);

if (command === 'prepare') {
  const study = JSON.parse(readFileSync(`${studies}/${name}.json`, 'utf8')) as Study;
  const field = (JSON.parse(readFileSync(fieldFile, 'utf8')) as { decks: Field[] }).decks;
  const prepared = prepare(study, find, field, say);
  writeFileSync(`${studies}/${name}.survey.json`, `${JSON.stringify(pack(prepared))}\n`);
  // What each card was read as: this is what everything after rests on, so somebody should look it over.
  const { sheets } = pieces(study, find, prepared.found);
  const idle = sheets.filter((s) => s.kind === 'blank' && !s.protect && s.name !== study.star);
  for (const s of sheets) if (!idle.includes(s) && s.name !== study.star) say(`${s.name}: ${s.how}`);
  say(`Nothing to do in the first turns: ${idle.map((s) => s.name).join(', ')}`);
} else {
  const setup = new Setup(studies, name, fieldFile, find);
  if (command === 'run') {
    const runs = new Runs(setup, `${out}/${name}`, say);
    for (const job of (rest.length ? rest : JOBS) as Job[]) await make(runs, job, scale, say);
  } else if (command === 'page') {
    if (!existsSync(`${here}dist/solver.wasm`)) { console.error('the page takes the solver along: pnpm --filter @mtg/lab build:wasm (clang, wasm-ld)'); process.exit(2); }
    const file = resolve(from, to ?? `${out}/${name}.html`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, page(new Runs(setup, `${out}/${name}`), here));
    say(file);
  } else if (command === 'swap') {
    const pc = (x: number): string => (100 * x).toFixed(1), s = await sift(new Runs(setup, `${out}/${name}`, say), rest.join(' '), (x) => Math.max(24, Math.round(x * scale)));
    say(`of ${s.games} games, ${pc(s.now)} of a hundred are won with the list as it is, ${pc(s.then)} with the swap: ${s.gain < 0 ? '' : '+'}${pc(s.gain)}, give or take ${pc(s.error)}`);
  } else if (command === 'hand') {
    const hand = rest.join(' ').split(';').map((c) => c.trim()).filter(Boolean);
    const main = [...hand, ...setup.study.main.filter((c) => !hand.includes(c))];
    const missing = hand.filter((c) => !setup.study.main.includes(c));
    if (missing.length || hand.length > 7) { console.error(missing.length ? `not in the list: ${missing.join(', ')}` : 'seven cards at most'); process.exit(2); }
    const { config } = setup.config(main, plain(setup.study));
    const v = await new NativeSolver(config, 3).value(hand.map((_, i) => i));
    console.log(`with nobody answering ${(100 * v[0]!).toFixed(0)}%, through one answer ${(100 * v[1]!).toFixed(0)}%, through two ${(100 * v[2]!).toFixed(0)}%`);
  } else { console.error(`there is no ${command}`); process.exit(2); }
}

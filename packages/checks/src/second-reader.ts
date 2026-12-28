/**
 * A second opinion on what cards do: the plainest sentences of Magic read once more, and held against what happened when the
 * card was played (crates/engine/src/checks/second_reader.rs says how).
 *
 *   second-reader.ts <cards.json.gz> [--card NAME]... [--text REGEX] [--top N] [--jobs N] [--tour [--stops REGEX]] [--never] [--silent] [--all] [--accept] [--strict]
 *
 * --tour: permanents with abilities that trigger on something else than entering are taken on the tour (tour.rs), and read twice
 * over: what each ability did when it resolved, and how many times it triggered against how many times its condition was met.
 * --stops: only the stops named so. --never lists the abilities no stop set off, --silent those that did and changed nothing.
 *
 * A disagreement isn't proof of a bug: it is a card to read. Those that were read and found to play right are on record
 * (second-reader.known.txt) and left out; --all prints them too, --accept adds what this run found to the record. --strict: exit
 * code 1 if there is one that isn't on record.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { secondReader } from '@mtg/engine/checks';
import { asked } from './cards-asked.js';
import { flag, jobs, opt } from './cli.js';

const { pool, ids, props } = asked('second-reader.ts <cards.json.gz> [--card NAME] [--text REGEX] [--top N] [--tour]');
const r = secondReader(pool, ids, props, { jobs: jobs(), ...(flag('--tour') ? { stops: opt('--stops') ?? '' } : {}) });

if (flag('--never')) for (const l of r.never.sort()) console.log(`never: ${l}`);
if (flag('--silent')) for (const l of r.silent.sort()) console.log(`silent: ${l}`);
const KNOWN = fileURLToPath(new URL('../second-reader.known.txt', import.meta.url));
// A disagreement is known by its card, the play and what is off: the text after it is only there to be read.
const key = (l: string): string => l.replace(/ \| .*$/s, '');
const known = new Set(existsSync(KNOWN) ? readFileSync(KNOWN, 'utf8').split('\n').filter(Boolean) : []);
const fresh = r.lines.filter((l) => !known.has(key(l)));
for (const l of (flag('--all') ? r.lines : fresh).sort()) console.log(l);
if (flag('--accept')) writeFileSync(KNOWN, `${[...new Set([...known, ...r.lines.map(key)])].sort().join('\n')}\n`);
console.log(`${ids.length} cards, ${r.plays} plays with a text of their own; ${r.compared} comparisons; ${r.lines.length} disagree, ${fresh.length} of them not on record; ${r.never.length} abilities never triggered; ${r.silent.length} triggered and changed nothing`);
if (flag('--strict') && fresh.length) process.exit(1);

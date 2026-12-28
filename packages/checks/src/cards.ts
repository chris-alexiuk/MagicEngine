/**
 * Plays the cards of a compiled pool in the sandbox (crates/engine/src/sandbox.rs), corrects the grades by what it finds, and
 * says what changed since the last time. The whole pool takes about half a minute on two cores.
 *
 *   cards.ts <cards.json.gz> [--top N] [--card NAME]... [--grade full|partial|manual] [--jobs N]
 *            [--out checks.json.gz] [--baseline checks.json.gz] [--previous-pool cards.json.gz] [--report changes.md]
 *            [--save regraded.json.gz | --save DIR] [--strict] [--allow-regrades N] [--commit SHA] [--trace] [--verbose]
 *   cards.ts --compare old-checks.json.gz new-checks.json.gz [--report changes.md]
 *
 * --top N            only the N most-played cards (by EDHREC rank)
 * --card NAME        only this card, with what each run did (repeatable); --trace adds every event
 * --grade G          only cards the compiler graded G
 * --jobs N           threads (one for each processor)
 * --out              every card's result and fingerprint: what a later run compares with
 * --baseline         an earlier --out: which cards' results or behaviour changed since
 * --previous-pool    the pool that --baseline was made from: which cards left the pool
 * --report           the comparison, as Markdown
 * --save             the pool with the grades corrected — a card with a certain problem isn't fully automatic. A file, or a
 *                    directory: cards.json.gz with its cards.meta.json, coverage.json and coverage.md
 * --strict           exit 1 if a card left the pool, if a card with no certain problem before has one now, or if more cards
 *                    stopped being fully automatic than --allow-regrades N (default 0)
 * --commit SHA       which commit this run is of (kept in --out; an allowance doesn't carry over to a later run of it)
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { automationOf, buildCoverage, coverageMarkdown } from '@mtg/compiler';
import { checkCards } from '@mtg/engine/checks';
import type { CardDB, CardDBMeta, CardDef } from '@mtg/schema';
import { FORMAT, byRank, compare, markdown, type Checks, type Row } from './changes.js';
import { after, all, first, flag, jobs, num, opt, read, write } from './cli.js';
import { dungeonsOf, props } from './props.js';

const report = opt('--report');

if (flag('--compare')) {
  const [a, b] = after('--compare');
  if (!a || !b) throw new Error('usage: cards.ts --compare old-checks.json.gz new-checks.json.gz [--report FILE]');
  const [before, now] = [read<Checks>(a), read<Checks>(b)];
  const text = markdown(now, before, compare(before, now));
  if (report) writeFileSync(report, text);
  console.log(text);
  process.exit(0);
}

// --- the run -----------------------------------------------------------------------------------------------------------

if (!first) throw new Error('usage: cards.ts <cards.json.gz> [--top N] [--card NAME] [--jobs N] [--out FILE] [--baseline FILE] [--report FILE] [--save FILE|DIR]');
const db = read<CardDB>(first);
// The grade the compiler gave: what a run on a pool already corrected by an earlier run starts from too.
for (const c of db.cards) {
  c.automation = automationOf(c.faces);
  delete c.issues;
}
const names = all('--card');
const [top, grade] = [num('--top'), opt('--grade')];
let cards: CardDef[] = db.cards;
if (names.length) cards = cards.filter((c) => names.includes(c.name) || c.faces.some((f) => names.includes(f.name)));
if (grade) cards = cards.filter((c) => c.automation === grade);
if (top) cards = cards.filter((c) => c.rank !== undefined).sort(byRank).slice(0, top);

const started = Date.now();
// (Only the cards asked for are sent over, and those that say what creature types there are.)
const pool = Object.fromEntries((cards.length > 1000 ? db.cards : cards).map((c) => [c.id, c]));
const reports = checkCards(pool, cards.map((c) => c.id), props(dungeonsOf(db)), { jobs: jobs(), trace: flag('--trace') });
const seconds = (Date.now() - started) / 1000;
const commit = opt('--commit');
const row = (c: CardDef, i: number): Row => ({ id: c.id, name: c.name, grade: c.automation, ...(c.rank !== undefined ? { rank: c.rank } : {}), ...reports[i]! });
const checks: Checks = { builtAt: new Date().toISOString(), format: FORMAT, ...(commit ? { commit } : {}), cards: Object.fromEntries(cards.map((c, i) => [c.id, row(c, i)])) };
if (opt('--out')) write(opt('--out')!, checks);

// --- the pool with its grades corrected ----------------------------------------------------------------------------------

/** What a card's page says is wrong: without which play found it. */
const plain = (issue: string): string => issue.replace(/^(?:from graveyard: )?(?:cast|play land|ability \d+|mana \d+|unlock \d+|foretell|plot|suspend|turn_face_up)[^:]*: /, '');
function corrected(c: CardDef): CardDef {
  const issues = checks.cards[c.id]?.issues ?? [];
  return issues.length ? { ...c, automation: c.automation === 'full' ? 'partial' : c.automation, issues: [...new Set(issues.map(plain))] } : c;
}
function saveIn(dir: string, pool: CardDB): void {
  const coverage = buildCoverage(pool);
  const gz = gzipSync(JSON.stringify(pool), { level: 9 });
  const metaPath = join(dir, 'cards.meta.json');
  const was = existsSync(metaPath) ? read<CardDBMeta>(metaPath) : undefined;
  const meta: CardDBMeta = {
    schema: pool.schema,
    builtAt: pool.builtAt,
    ...(was?.sourceUpdatedAt ? { sourceUpdatedAt: was.sourceUpdatedAt } : {}),
    ...(was?.printingsUpdatedAt ? { printingsUpdatedAt: was.printingsUpdatedAt } : {}),
    ...(was?.compiler ? { compiler: was.compiler } : {}),
    cardCount: pool.cards.length,
    tokenCount: pool.tokens.length,
    bytes: gz.length,
    sha256: createHash('sha256').update(gz).digest('hex'),
    coverage: coverage.totals,
  };
  writeFileSync(join(dir, 'cards.json.gz'), gz);
  writeFileSync(metaPath, JSON.stringify(meta, null, 2));
  writeFileSync(join(dir, 'coverage.json'), JSON.stringify(coverage, null, 2));
  writeFileSync(join(dir, 'coverage.md'), coverageMarkdown(coverage));
}
const save = opt('--save');
if (save) {
  const pool = { ...db, cards: db.cards.map(corrected) };
  if (existsSync(save) && statSync(save).isDirectory()) saveIn(save, pool);
  else write(save, pool);
}

// --- summary -------------------------------------------------------------------------------------------------------------

const rows = Object.values(checks.cards);
console.log(`${rows.length} cards played in ${seconds.toFixed(1)} s (${(rows.reduce((n, r) => n + r.ms, 0) / Math.max(1, rows.length)).toFixed(1)} ms each), ${rows.reduce((n, r) => n + r.runs.length, 0)} runs`);
for (const g of ['full', 'partial', 'manual'] as const) {
  const of = rows.filter((r) => r.grade === g);
  if (of.length) console.log(`  read ${g === 'full' ? 'in full' : g === 'partial' ? 'in part' : 'not at all'}: ${String(of.length).padStart(6)} cards, ${of.filter((r) => r.issues.length).length} with a certain problem, ${of.filter((r) => !r.issues.length && r.warnings.length).length} more to look at`);
}
/** A problem without what is particular to the card, so that the same problem on many cards counts once. */
const kind = (text: string): string =>
  plain(text)
    .replace(/"[^"]*"/g, '"…"')
    .replace(/\b\d+\b/g, 'N')
    .replace(/\((?!…)[^)]*\)/g, '(…)')
    .slice(0, 120);
function listing(title: string, pick: (r: Row) => string[], only: (r: Row) => boolean, max: number): void {
  const groups = new Map<string, Row[]>();
  for (const r of rows.filter(only)) for (const k of new Set(pick(r).map(kind))) groups.set(k, [...(groups.get(k) ?? []), r]);
  if (!groups.size) return;
  console.log(`\n${title}`);
  const sorted = [...groups].sort((a, b) => b[1].length - a[1].length);
  for (const [k, rs] of sorted.slice(0, max)) console.log(`  ${String(rs.length).padStart(5)}  ${k}\n         ${rs.sort(byRank).slice(0, 5).map((r) => r.name).join(', ')}`);
  if (sorted.length > max) console.log(`  … and ${sorted.length - max} more kinds`);
}
const readInFull = (r: Row): boolean => r.grade === 'full';
const verbose = flag('--verbose');
listing('Certain problems, cards read in full:', (r) => r.issues, readInFull, verbose ? 300 : 25);
listing('To look at, cards read in full:', (r) => r.warnings, readInFull, verbose ? 300 : 15);
listing('Certain problems, other cards:', (r) => r.issues, (r) => !readInFull(r), verbose ? 300 : 12);
if (verbose) listing('Notes, cards read in full:', (r) => r.notes.map((n) => n.replace(/\(([^)]*)\)$/, '— $1')), readInFull, 60);

if (names.length) {
  for (const r of rows) {
    console.log(`\n${r.name} [${r.grade}] ${r.fp} (${r.ms} ms)`);
    for (const run of r.runs) {
      console.log(`  ${run.label} — ${run.board}: ${run.outcome}${run.zone ? `, ends in ${run.zone}` : ''}`);
      for (const d of run.did) console.log(`      ${d}`);
      for (const t of run.trace ?? []) console.log(`        · ${t.length > 230 ? `${t.slice(0, 227)}…` : t}`);
    }
    for (const i of r.issues) console.log(`  PROBLEM  ${i}`);
    for (const w of r.warnings) console.log(`  look at  ${w}`);
    for (const n of r.notes) console.log(`  note     ${n}`);
  }
}

// --- against the last run --------------------------------------------------------------------------------------------------

const usable = (path: string | undefined): path is string => Boolean(path && existsSync(path) && statSync(path).size > 0);
const [baseline, previous] = [opt('--baseline'), opt('--previous-pool')];
const before = usable(baseline) ? read<Checks>(baseline) : undefined;
const c = before && compare(before, checks, usable(previous) ? { before: read<CardDB>(previous), now: db } : undefined);
if (report) writeFileSync(report, markdown(checks, before, c));
if (before && c) {
  for (const note of c.notes) console.log(`\n${note}`);
  console.log(`\nSince the last run: ${c.lost.length} left the pool, ${c.regraded.length} no longer fully automatic, ${c.promoted.length} fully automatic now, ${c.broke.length} new problems, ${c.mended.length} problems gone, ${c.moved.length} played differently`);
  if (flag('--strict')) {
    // What a commit says it expects is for the run of that commit, not for a later run of the same code on newer card data.
    const allowed = before.commit !== undefined && before.commit === checks.commit ? 0 : (num('--allow-regrades') ?? 0);
    const why = [
      ...(c.lost.length ? [`${c.lost.length} cards left the pool (${c.lost.slice(0, 8).join('; ')})`] : []),
      ...(c.broke.length ? [`${c.broke.length} cards have a certain problem they didn't have`] : []),
      ...(c.regraded.length > allowed ? [`${c.regraded.length} cards are no longer fully automatic, and ${allowed} were expected (a "Regrades: N" line in the commit message says how many are)`] : []),
    ];
    if (why.length) {
      console.error(`\n::error::${why.join('; ')}`);
      process.exit(1);
    }
  }
}

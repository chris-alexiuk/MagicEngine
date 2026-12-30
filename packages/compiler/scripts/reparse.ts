/**
 * Measures the grammar against a compiled card DB without re-downloading Scryfall data:
 *
 *   tsx scripts/reparse.ts <cards.json.gz> [--out coverage.md] [--grep <regex>] [--limit N] [--save next.json.gz] [--as-is]
 *
 * Prints coverage totals. --grep lists unparsed lines matching a pattern (for grammar work);
 * --save writes the reparsed DB (gzipped if the name ends in .gz) for further analysis.
 * --as-is: the DB was compiled by this checkout's compiler already; it is checked as it is (the contract below), not
 * compiled again.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { byHand, CORE_NODES, faceAbilities, nodeFields, nodeTags, oneCardParameters, undeclaredFields, type CardDB } from '@mtg/schema';
import { buildCoverage, coverageMarkdown, reparseDB } from '../src/index.js';
import { strayFilterWords, unreadFilterWords } from './filter-words.js';

const args = process.argv.slice(2).filter((a) => a !== '--');
const input = args[0];
if (!input) throw new Error('usage: reparse <cards.json.gz> [--out file.md] [--grep regex] [--limit N]');
const opt = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const raw = readFileSync(input);
const db = JSON.parse((input.endsWith('.gz') ? gunzipSync(raw) : raw).toString('utf8')) as CardDB;
const before = buildCoverage(db, 0).totals;
const t0 = Date.now();
const asIs = args.includes('--as-is');
const next = asIs ? db : reparseDB(db);
const report = buildCoverage(next, 200);
const pct = (n: number) => `${((100 * n) / next.cards.length).toFixed(1)}%`;
console.log(asIs ? `${next.cards.length} cards, as compiled` : `reparsed ${next.cards.length} cards in ${Date.now() - t0} ms`);
for (const k of ['full', 'partial', 'manual'] as const) {
  console.log(`  ${k.padEnd(8)} ${String(report.totals[k]).padStart(6)} ${pct(report.totals[k]).padStart(6)}  (was ${before[k]})`);
}
// (A triggered ability the engine only knows the trigger of is an unread line: counted there, not as compiled.)
const byHandTriggers = next.cards.flatMap((c) => c.faces.flatMap((f) => f.abilities.filter((a) => a.kind === 'triggered' && a.manual && a.trigger.type !== 'room'))).length;
const lines = next.cards.flatMap((c) => c.faces.flatMap((f) => [...f.keywords.map(() => 1), ...f.abilities.map(() => 1)])).length - byHandTriggers;
const unparsed = next.cards.flatMap((c) => c.faces.flatMap((f) => f.unparsed)).length;
console.log(`  lines: ${lines} compiled, ${unparsed} unparsed`);
const sentences = next.cards.flatMap((c) => c.faces.flatMap((f) => byHand(f.abilities))).length;
console.log(`  by hand: ${sentences} compiled lines with one sentence left to the player; ${byHandTriggers} unread lines whose trigger the engine knows`);

// The compiler/engine contract: only node tags the engine core handles (schema CORE_NODES).
const strays = new Map<string, number>();
for (const c of [...next.cards, ...next.tokens]) {
  for (const f of c.faces) {
    for (const a of faceAbilities(f)) {
      const tags = nodeTags(a);
      for (const k of ['effects', 'statics', 'triggers', 'costs', 'conditions', 'amounts'] as const) {
        for (const t of tags[k]) if (!(CORE_NODES[k] as readonly string[]).includes(t)) strays.set(`${k}:${t}`, (strays.get(`${k}:${t}`) ?? 0) + 1);
      }
    }
  }
}
if (strays.size) {
  console.error(`node tags outside CORE_NODES: ${[...strays].map(([t, n]) => `${t} ×${n}`).join(', ')}`);
  process.exitCode = 1;
}
// And at the level of parameters: only the ones NODE_FIELDS declares (scripts/node-fields.ts says which cards use a new one).
const undeclared = undeclaredFields([...next.cards, ...next.tokens]);
if (undeclared.length) {
  console.error(`parameters outside NODE_FIELDS (packages/schema/src/node-fields.ts): ${undeclared.join(', ')}`);
  process.exitCode = 1;
}

// And the words of its filters: declared by the schema, and read by the engine.
const words = strayFilterWords(next);
if (words.size) {
  console.error(`filter words the schema's ObjectFilter doesn't declare:\n  ${[...words].map(([w, cards]) => `${w} — ${cards.length} (${[...new Set(cards)].slice(0, 3).join('; ')})`).join('\n  ')}`);
  process.exitCode = 1;
}
const unread = unreadFilterWords();
if (unread.length) {
  console.error(`filter words the engine doesn't read: ${unread.join(', ')}`);
  process.exitCode = 1;
}

// The card language rule: no parameter for a single card (schema ONE_CARD_PARAMETERS — the ones there are, and no more).
const cardNodes = nodeFields;
const pairs = next.cards.reduce((seen, c) => {
  for (const [type, fields] of cardNodes(c)) for (const f of fields) seen.add(`${type}.${f}`);
  return seen;
}, new Set<string>());
const rare = oneCardParameters(next.cards);
console.log(`  parameters: ${rare.names} names in ${pairs.size} places on nodes; ${rare.loners.length} used by one card alone`);
if (rare.stale.length) console.log(`  no longer one card's alone (take them off ONE_CARD_PARAMETERS): ${rare.stale.join(', ')}`);
if (rare.fresh.length) {
  console.error(`parameters only one card uses, not among the ones there were (packages/schema/src/node-fields.ts):\n  ${rare.fresh.map((x) => `${x.name} — ${x.card}`).join('\n  ')}`);
  console.error('Say it with a filter, an amount or a condition, or leave the line unread: a parameter for one card is not added.');
  process.exitCode = 1;
}

const save = opt('--save');
if (save) {
  const json = Buffer.from(JSON.stringify(next));
  writeFileSync(save, save.endsWith('.gz') ? gzipSync(json) : json);
}
const out = opt('--out');
if (out) writeFileSync(out, coverageMarkdown(report));
const grep = opt('--grep');
if (grep) {
  const re = new RegExp(grep);
  const limit = Number(opt('--limit') ?? 40);
  const hits = next.cards.flatMap((c) => c.faces.flatMap((f) => f.unparsed.filter((l) => re.test(l)).map((l) => `${c.name}: ${l}`)));
  console.log(`\n${hits.length} unparsed lines match /${grep}/`);
  for (const h of hits.slice(0, limit)) console.log('  ' + h);
}

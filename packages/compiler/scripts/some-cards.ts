/**
 * A card DB of just the cards some decks play, and the tokens, compiled by this checkout's compiler: for a build of the app
 * that is only opened and tried (tools/dev/open-app.mjs).
 *
 *   tsx scripts/some-cards.ts <cards.json.gz> <out directory> <decks.json>…
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { CardDB, CardDBMeta } from '@mtg/schema';
import { buildCoverage, reparseDB } from '../src/index.js';

const [input, out, ...lists] = process.argv.slice(2).filter((a) => a !== '--');
if (!input || !out || !lists.length) throw new Error('usage: some-cards <cards.json.gz> <out directory> <decks.json>…');
const all = JSON.parse(gunzipSync(readFileSync(input)).toString('utf8')) as CardDB;
const decks = lists.flatMap((f) => (JSON.parse(readFileSync(f, 'utf8')) as { decks: { commanders: string[]; main: Record<string, number> }[] }).decks);
const wanted = new Set(decks.flatMap((d) => [...d.commanders, ...Object.keys(d.main)]));
const cards = all.cards.filter((c) => wanted.has(c.name) || wanted.has(c.faces[0]!.name));
const found = new Set(cards.flatMap((c) => [c.name, c.faces[0]!.name]));
const missing = [...wanted].filter((n) => !found.has(n));
if (missing.length) throw new Error(`not in ${input}: ${missing.join(', ')}`);

const db = reparseDB({ ...all, cards });
const gz = gzipSync(JSON.stringify(db));
const meta: CardDBMeta = {
  schema: db.schema,
  builtAt: db.builtAt,
  cardCount: db.cards.length,
  tokenCount: db.tokens.length,
  bytes: gz.length,
  sha256: createHash('sha256').update(gz).digest('hex'),
  coverage: buildCoverage(db, 0).totals,
};
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'cards.json.gz'), gz);
writeFileSync(join(out, 'cards.meta.json'), JSON.stringify(meta, null, 2));
console.log(`${db.cards.length} cards of ${decks.length} decks, ${db.tokens.length} tokens; wrote ${out}`);

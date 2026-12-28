import type { CardDB, CardDef } from '@mtg/schema';
import { byRank } from './changes.js';
import { all, first, num, opt, read } from './cli.js';
import { dungeonsOf, props } from './props.js';

/** The fully automatic cards a reader was asked about: `--card NAME`…, `--text REGEX` (in their text), `--top N` (the most played). */
export function asked(usage: string) {
  if (!first) throw new Error(`usage: ${usage}`);
  const db = read<CardDB>(first);
  const names = new Set(all('--card'));
  const text = opt('--text') === undefined ? null : new RegExp(opt('--text')!, 'i');
  const right = (c: CardDef): boolean => c.automation === 'full' && (!names.size || names.has(c.name)) && (!text || c.faces.some((f) => text.test(f.oracle)));
  const cards = db.cards.filter(right).sort(byRank).slice(0, num('--top') ?? Infinity);
  return { pool: Object.fromEntries(cards.map((c) => [c.id, c])), ids: cards.map((c) => c.id), props: props(dungeonsOf(db)) };
}

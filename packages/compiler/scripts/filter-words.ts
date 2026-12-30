import { readFileSync, readdirSync } from 'node:fs';
import type { CardDB } from '@mtg/schema';

/**
 * The words of a filter (schema ObjectFilter). A word nobody knows is a filter that asks nothing: the card then acts on
 * everything of its kind and still counts as fully automatic. So the pool is held to the words the schema declares, and
 * the schema to those the engine reads.
 */
const here = (path: string) => new URL(`../../../${path}`, import.meta.url);

export function declaredFilterWords(): Set<string> {
  const src = readFileSync(here('packages/schema/src/index.ts'), 'utf8');
  const from = src.indexOf('export interface ObjectFilter {');
  const body = src.slice(from, src.indexOf('\n}\n', from));
  const words = new Set([...body.matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]!));
  if (from < 0 || words.size < 100) throw new Error('ObjectFilter was not found in the schema');
  return words;
}

/** Declared, and in no line of the engine. */
export function unreadFilterWords(): string[] {
  const dir = here('crates/engine/src/');
  const rust = readdirSync(dir).filter((f) => f.endsWith('.rs')).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
  return [...declaredFilterWords()].filter((w) => !new RegExp(`\\bk::${w}\\b`).test(rust));
}

/** The keys filters stand under, wherever they are in a card. */
const PLACES = new Set(['filter', 'spells', 'lands', 'objects', 'hitFilter', 'tokenFilter', 'nameFilter', 'landFilter', 'toFilter', 'host', 'chooseWhat', 'cantBeBlockedBy', 'blockableOnlyBy', 'canBlockOnly']);

/** Word → the cards that use it, of those the schema doesn't declare. */
export function strayFilterWords(db: Pick<CardDB, 'cards' | 'tokens'>): Map<string, string[]> {
  const words = declaredFilterWords();
  const strays = new Map<string, string[]>();
  const walk = (x: unknown, isFilter: boolean, card: string): void => {
    if (Array.isArray(x)) return x.forEach((y) => walk(y, isFilter, card));
    if (!x || typeof x !== 'object') return;
    const tagged = ['type', 'kind', 'ref', 'id'].some((k) => typeof (x as Record<string, unknown>)[k] === 'string');
    const filter = isFilter && !tagged;
    for (const [key, value] of Object.entries(x)) {
      if (filter && !words.has(key)) (strays.get(key) ?? strays.set(key, []).get(key)!).push(card);
      walk(value, PLACES.has(key) || (filter && (key === 'anyOf' || key === 'except')), card);
    }
  };
  for (const c of [...db.cards, ...db.tokens]) for (const f of c.faces) walk([f.abilities, f.keywords], false, c.name);
  return strays;
}

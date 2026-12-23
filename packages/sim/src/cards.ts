import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { CardDB, CardDef } from '@mtg/schema';

/** The compiled card database (`pnpm cards:build`), looked up by name. */
export interface Cards {
  find(name: string): CardDef | undefined;
  /** Dungeons: outside every game, there to venture into (CR 309.2). */
  dungeons: Record<string, CardDef>;
  version: string;
}

export function loadCards(path: string): Cards {
  let raw = readFileSync(path);
  if (raw[0] === 0x1f && raw[1] === 0x8b) raw = gunzipSync(raw);
  return cardsFrom(JSON.parse(raw.toString('utf8')) as CardDB);
}

export function cardsFrom(db: Pick<CardDB, 'cards' | 'tokens'> & { version?: unknown }): Cards {
  const by = new Map<string, CardDef>();
  for (const c of db.cards) by.set(c.name, c);
  // "Ral, Monsoon Mage" for a card with two faces.
  for (const c of db.cards) for (const f of c.faces) if (!by.has(f.name)) by.set(f.name, c);
  const dungeons = Object.fromEntries([...db.cards, ...db.tokens].filter((c) => c.faces[0]?.types.includes('Dungeon')).map((c) => [c.name, c]));
  return { find: (name) => by.get(name), dungeons, version: String(db.version ?? '') };
}

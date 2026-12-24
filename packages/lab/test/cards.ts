import { readFileSync } from 'node:fs';
import { compileCard, type ScryfallCard } from '@mtg/compiler';
import type { CardDef } from '@mtg/schema';
import { unpack, type Packed, type Study } from '../src/index.js';

/** The study's cards, compiled from their words as they are read today. */
const raw = JSON.parse(readFileSync(new URL('./cards.json', import.meta.url), 'utf8')) as (Partial<ScryfallCard> & { name: string; type_line: string })[];
const byName = new Map<string, CardDef>(raw.map((c) => [c.name, compileCard({ object: 'card', id: c.name, oracle_id: c.name, layout: 'normal', set: 'tst', rarity: 'common', oracle_text: '', mana_cost: '', ...c } as ScryfallCard, c.name)]));
export const find = (n: string): CardDef | undefined => byName.get(n);
export const study = JSON.parse(readFileSync(new URL('../studies/polyrog.json', import.meta.url), 'utf8')) as Study;
export const prepared = unpack(JSON.parse(readFileSync(new URL('../studies/polyrog.survey.json', import.meta.url), 'utf8')) as Packed);

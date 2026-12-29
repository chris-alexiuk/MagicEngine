import { describe, expect, it } from 'vitest';
import type { CardDef } from '@mtg/schema';
import { readyDecks, withWholeNames } from './ready';

describe('the ready-made decks', () => {
  it('name their cards as the app knows them: a card with two faces by both', async () => {
    const cards = [{ name: 'Ral, Monsoon Mage // Ral, Leyline Prodigy', faces: [{ name: 'Ral, Monsoon Mage' }, { name: 'Ral, Leyline Prodigy' }] }, { name: 'Sol Ring', faces: [{ name: 'Sol Ring' }] }] as unknown as CardDef[];
    const decks = await readyDecks();
    const ral = withWholeNames(decks, cards).find((d) => d.commanders[0]!.startsWith('Ral, Monsoon Mage'))!;
    expect(ral.commanders).toEqual(['Ral, Monsoon Mage // Ral, Leyline Prodigy']);
    // Others, and those nobody knows, stay as they are.
    expect(ral.main.find((c) => c.name === 'Sol Ring')).toBeDefined();
    expect(ral.main).toHaveLength(decks.find((d) => d.id === ral.id)!.main.length);
  });
});

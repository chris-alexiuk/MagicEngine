import { inResponse, secondReader } from '@mtg/engine/checks';
import type { CardDef } from '@mtg/schema';
import { describe, expect, it } from 'vitest';
import { makeCard } from '../../engine/test/helpers.js';
import { props } from '../src/props.js';

// The readers that hold what a card says against what it did (crates/engine/src/checks/second_reader.rs, in_response.rs): that they
// see a card that plays wrongly, and leave one alone that doesn't.

const PROPS = props();
type Fields = Parameters<typeof makeCard>[0];
/** A card that plays as one text says, with another printed on it: what a wrong reading of it would look like. */
const misread = (fields: Fields, printed: string): CardDef => {
  const c = makeCard(fields);
  expect(c.automation).toBe('full');
  return { ...c, faces: JSON.parse(JSON.stringify(c.faces).split(JSON.stringify(fields.oracle_text).slice(1, -1)).join(printed)) as CardDef['faces'] };
};
const read = (c: CardDef, stops?: string) => secondReader({ [c.id]: c }, [c.id], PROPS, stops === undefined ? {} : { stops });
const spell = { name: 'Test Study', type_line: 'Sorcery', mana_cost: '{1}{U}', oracle_text: 'Draw two cards.' };
const watcher = { name: 'Test Watcher', type_line: 'Creature — Cat', mana_cost: '{1}{W}', power: '2', toughness: '2', oracle_text: 'Whenever you gain life, draw a card.' };

describe('the second reader', () => {
  it('has nothing to say about a card that does what it says', () => {
    const r = read(makeCard(spell));
    expect(r.compared).toBe(1);
    expect(r.lines).toEqual([]);
  });

  it('sees a card that draws another number of cards than is printed on it', () => {
    expect(read(misread(spell, 'Draw three cards.')).lines).toEqual(['Test Study [cast] draw: says 3, was 2 | Draw three cards.']);
  });

  it('reads what an ability does that triggers, where the tour sets it off', () => {
    const r = read(makeCard(watcher), '');
    expect(r.lines).toEqual([]);
    expect(r.never).toEqual([]);
    expect(r.plays).toBeGreaterThan(3);
    const wrong = read(misread(watcher, 'Whenever you gain life, draw two cards.'), '^I gain life$');
    expect(wrong.lines).toEqual(['Test Watcher [I gain life] draw: says 2, was 1 | draw two cards.']);
  });

  it('counts how often it triggers against how often its condition was met', () => {
    const wrong = misread({ ...watcher, oracle_text: 'Whenever an opponent gains life, draw a card.' }, 'Whenever you gain life, draw a card.');
    expect(read(wrong, '^they gain life$').lines).toEqual(['Test Watcher [they gain life] triggered 1, should 0 | Whenever you gain life, draw a card.']);
    expect(read(wrong, '^I gain life$').lines).toEqual(['Test Watcher [I gain life] triggered 0, should 1 | Whenever you gain life, draw a card.']);
  });

  it('holds what a creature gets against what the lines on the board give it', () => {
    const lord = { name: 'Test Banner', type_line: 'Enchantment', mana_cost: '{2}{W}', oracle_text: 'Creatures you control get +1/+1.' };
    expect(read(makeCard(lord)).lines).toEqual([]);
    expect(read(misread(lord, 'Creatures you control get +2/+1.')).lines[0]).toMatch(/^Test Banner \[static\] p1's Sandbox .* is \d\/\d, should be \d\/\d/);
  });
});

describe('an ability without its source', () => {
  const twice = (fields: Fields, how = {}) => {
    const c = makeCard(fields);
    return inResponse({ [c.id]: c }, [c.id], PROPS, how);
  };

  it('CR 113.7a: does the same, and knows the source as it last was (CR 608.2h)', () => {
    const r = twice({ name: 'Test Archer', type_line: 'Creature — Archer', mana_cost: '{2}{G}', power: '3', toughness: '3', oracle_text: '{1}: Test Archer deals damage equal to its power to target player.' });
    expect(r).toEqual({ abilities: 1, same: 1, lines: [] });
  });

  it('is told of when it comes out differently: here rightly, the source being one of the creatures it counts', () => {
    const r = twice({ name: 'Test Herald', type_line: 'Creature — Human', mana_cost: '{2}{W}', power: '2', toughness: '2', oracle_text: '{1}: You gain 1 life for each creature you control.' });
    expect(r.same).toBe(0);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatch(/^Test Herald \[ability 0\] missing: life .* \| new: life /);
  });
});

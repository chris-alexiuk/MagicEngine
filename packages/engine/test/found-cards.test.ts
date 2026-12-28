import { describe, expect, it } from 'vitest';
import { eventsFor, viewFor, type GameState } from '../src/index.js';
import { act, actWithEvents, give, makeCard, passRound, start, toStep } from './helpers.js';

// CR 701.23e: "If the effect that contains the search instruction doesn't also contain instructions to reveal the found card(s),
// then they're not revealed." So when it does, everyone sees them.
const spell = (name: string, oracle_text: string) => makeCard({ name, type_line: 'Sorcery', oracle_text, mana_cost: '{0}' });
const CARDS = [
  makeCard({ name: 'Plains', type_line: 'Basic Land — Plains', oracle_text: '({T}: Add {W}.)' }),
  spell('Open Tutor', 'Search your library for a creature card, reveal it, put it into your hand, then shuffle.'),
  spell('Secret Tutor', 'Search your library for a card, put that card into your hand, then shuffle.'),
  spell('Top Tutor', 'Search your library for a creature card, reveal it, then shuffle and put that card on top.'),
  spell('Two Kinds', 'Search your library for a Forest card and a Plains card, reveal those cards, put them into your hand, then shuffle.'),
  makeCard({ name: 'Old Pact', type_line: 'Instant', mana_cost: '{0}', oracle_text: "Search your library for a card, put that card into your hand, then shuffle.\nAt the beginning of your next upkeep, pay {2}{G}{G}. If you don't, you lose the game." }),
];

function cast(name: string, want: string[]): { events: string; found: string[]; g: GameState } {
  let g = toStep(start({ extra: CARDS }), 'main1');
  const found = want.map((n) => give(g, 'alice', n, 'library'));
  g = passRound(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', name, 'hand') }));
  expect(g.pending).toMatchObject({ kind: 'search', player: 'alice' });
  const { state, events } = actWithEvents(g, { type: 'choose', player: 'alice', answer: { kind: 'search', objects: found } });
  return { events: JSON.stringify(eventsFor(state, events, 'bob')), found, g: state };
}

describe('cards found in a library', () => {
  it.each([
    ['Open Tutor', ['Grizzly Bears']],
    ['Top Tutor', ['Grizzly Bears']],
    ['Two Kinds', ['Forest', 'Plains']],
  ])('%s shows everyone what was found', (name, want) => {
    const { events, found } = cast(name, want);
    expect(events).toContain(`"type":"revealed","player":"alice","objects":${JSON.stringify(found)}`);
  });

  it('without “reveal it”, nobody else is told', () => {
    const { events, found, g } = cast('Secret Tutor', ['Grizzly Bears']);
    expect(events).not.toContain('revealed');
    expect(events).not.toContain('Grizzly Bears');
    expect(JSON.stringify(viewFor(g, 'bob'))).not.toContain(`"${found[0]}"`);
  });

  it('nor what a delayed ability of the same spell remembers of it', () => {
    const { found, g } = cast('Old Pact', ['Grizzly Bears']);
    expect(g.delayed).toHaveLength(1);
    expect(JSON.stringify(viewFor(g, 'bob'))).not.toContain(`"${found[0]}"`);
    expect(JSON.stringify(viewFor(g, 'alice'))).toContain(`"${found[0]}"`);
  });
});

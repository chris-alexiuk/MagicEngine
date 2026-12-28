import { describe, expect, it } from 'vitest';
import { legalActions, type Action, type GameState } from '../src/index.js';
import { act, give, makeCard, start, toStep } from './helpers.js';

const CARDS = [
  makeCard({ name: 'Scorch', type_line: 'Instant', mana_cost: '{0}', oracle_text: "Scorch deals 1 damage to target player or planeswalker and 1 damage to target creature that player or that planeswalker's controller controls." }),
  makeCard({ name: 'Brawl', type_line: 'Sorcery', mana_cost: '{0}', oracle_text: 'Target creature you control fights another target creature.' }),
  makeCard({ name: 'Tin Brawler', type_line: 'Artifact Creature — Construct', mana_cost: '{3}{R}', oracle_text: 'Improvise', power: '3', toughness: '3', keywords: ['Improvise'] }),
  makeCard({ name: 'Costly Lotus', type_line: 'Artifact', mana_cost: '{0}', oracle_text: '{T}, Sacrifice this artifact: Add three mana of any one color.' }),
  makeCard({ name: 'Old Candle', type_line: 'Artifact', mana_cost: '{1}', oracle_text: '' }),
];
const offered = (g: GameState, object: string) => legalActions(g, 'alice').filter((a): a is Extract<Action, { type: 'cast' }> => a.type === 'cast' && a.object === object);

// What the table offers has to be everything there is: the defaults must find a way whenever one exists.
describe('casts are offered whenever there is a way', () => {
  it('a first target that leaves the second without a choice gives way to another (CR 601.2c)', () => {
    const g = toStep(start({ extra: CARDS }), 'main1');
    const bears = give(g, 'alice', 'Grizzly Bears', 'battlefield');
    const scorch = give(g, 'alice', 'Scorch', 'hand');
    const [a] = offered(g, scorch);
    expect(a?.targets).toEqual([[{ kind: 'player', player: 'alice' }], [{ kind: 'object', object: bears }]]);
    act(g, a!);
  });

  it('but not without any', () => {
    const g = toStep(start({ extra: CARDS }), 'main1');
    expect(offered(g, give(g, 'alice', 'Scorch', 'hand'))).toEqual([]);
    give(g, 'alice', 'Grizzly Bears', 'battlefield');
    expect(offered(g, give(g, 'alice', 'Brawl', 'hand'))).toEqual([]);
  });

  it('improvise taps what makes no mana first (CR 702.126a)', () => {
    const g = toStep(start({ extra: CARDS }), 'main1');
    const lotus = give(g, 'alice', 'Costly Lotus', 'battlefield');
    const candle = give(g, 'alice', 'Old Candle', 'battlefield');
    const [a] = offered(g, give(g, 'alice', 'Tin Brawler', 'hand'));
    expect(a).toBeDefined();
    const after = act(g, a!);
    expect(after.objects[candle]).toMatchObject({ zone: 'battlefield', tapped: true });
    expect(after.objects[lotus]!.zone).toBe('graveyard');
  });
});

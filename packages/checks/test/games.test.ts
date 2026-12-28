import { randomGames, type GamesOptions, type GamesTally } from '@mtg/engine/checks';
import { describe, expect, it } from 'vitest';
import { CARDS, makeCard } from '../../engine/test/helpers.js';
import { sandboxCards } from '../src/props.js';

// Random games with every action checked (crates/engine/src/checks/random_games.rs), with the few hundred cards the tests have.

// (More than a deck has room for, so that there is one left to lead it.)
const LEGENDS = ['W', 'U', 'B', 'R', 'G'].flatMap((c) =>
  Array.from({ length: 12 }, (_, i) => makeCard({ name: `Test Leader ${c}${i}`, type_line: 'Legendary Creature — Human', mana_cost: `{1}{${c}}`, power: '2', toughness: '2', color_identity: [c], legalities: { commander: 'legal' } })),
);
const POOL = Object.fromEntries([...Object.values(sandboxCards()), ...Object.values(CARDS)].map((c) => [c.id, c]));
const play = (o: Partial<GamesOptions>, pool = POOL): GamesTally => randomGames(pool, { games: 12, seed: 5, dungeons: [], jobs: 2, ...o });

describe('random games', () => {
  const run = play({ probe: 10, views: 5 });

  it('are played to the end with nothing wrong', () => {
    expect(run.failures).toEqual([]);
    expect(run.counts.games).toBe(12);
    expect(run.counts.resolved).toBeGreaterThan(50);
    expect(run.counts.probed).toBeGreaterThan(100);
    expect(run.counts.looked).toBeGreaterThan(100);
  });

  it('are the same games however many are played at once, and one of them alone', () => {
    expect(play({ probe: 0, views: 0, jobs: 1 }).each).toEqual(run.each);
    const alone = play({ only: 7, log: true });
    expect(alone.each).toEqual([run.each[7]]);
    expect(alone.log!.length).toBeGreaterThanOrEqual(run.each[7]![2]);
  });

  it('can be stopped at a step, to look at the state there', () => {
    const { log } = play({ only: 7, log: true });
    const { scene } = play({ only: 7, at: 40 });
    expect(scene!.action).toEqual(log![40]);
    expect(scene!.state.turn).toBeGreaterThan(0);
  });

  it('give each player a commander in a game of Commander', () => {
    const r = play({ games: 4, commander: true }, { ...POOL, ...Object.fromEntries(LEGENDS.map((c) => [c.id, c])) });
    expect(r.failures).toEqual([]);
    expect(r.counts['commander casts offered']).toBeGreaterThan(0);
  });
});

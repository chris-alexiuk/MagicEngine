// "Activate only …": limits that name several things at once (CR 602.5b).
import { describe, expect, it } from 'vitest';
import { whyNotActivated, type GameState } from '../src/index.js';
import { game } from './printed.js';
import { give } from './helpers.js';

const at = (g: GameState, step: string, active = 'alice'): GameState => {
  Object.assign(g, { step, active, priority: 'alice' });
  return g;
};
const allowed = (g: GameState, object: string): boolean => whyNotActivated(g, 'alice', object, 0) === null;

describe('activation limits', () => {
  it('Kuldotha Phoenix: only in your upkeep and only with metalcraft', () => {
    const g = game(['Kuldotha Phoenix']);
    const phoenix = give(g, 'alice', 'Kuldotha Phoenix', 'graveyard');
    g.players.alice!.pool.C = 4;
    for (let i = 0; i < 2; i++) give(g, 'alice', 'Sword', 'battlefield');
    expect(allowed(at(g, 'upkeep'), phoenix)).toBe(false);
    give(g, 'alice', 'Sword', 'battlefield');
    expect(allowed(at(g, 'upkeep'), phoenix)).toBe(true);
    expect(allowed(at(g, 'main1'), phoenix)).toBe(false);
    expect(allowed(at(g, 'upkeep', 'bob'), phoenix)).toBe(false);
  });

  it('Angus Mackenzie: only before the combat damage step', () => {
    const g = game(['Angus Mackenzie']);
    const angus = give(g, 'alice', 'Angus Mackenzie', 'battlefield');
    Object.assign(g.objects[angus]!, { controlledSinceTurn: 0, sick: false });
    Object.assign(g.players.alice!.pool, { G: 1, W: 1, U: 1 });
    for (const [step, may] of [['upkeep', true], ['main1', true], ['declare_blockers', true], ['combat_damage', false], ['main2', false], ['end', false]] as const) {
      expect([step, allowed(at(g, step, 'bob'), angus)]).toEqual([step, may]);
    }
  });
});

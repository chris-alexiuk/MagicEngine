import { describe, expect, it } from 'vitest';
import { targetPrompts } from '../src/index.js';
import { give, makeCard, start, toStep } from './helpers.js';

/**
 * CR 115.3: "target creature … another target creature" — the second can't be the first. The engine refuses it; whoever
 * is asked for targets has to be told, or they are offered a choice that can't be made. (The weekly random games kept
 * one: a copied fight spell aimed at the same creature twice.)
 */
describe('CR 115.3: "another target"', () => {
  it('the prompt says it must differ from the ones chosen before it', () => {
    const fight = makeCard({ name: 'Scrap', type_line: 'Sorcery', mana_cost: '{0}', oracle_text: 'Target creature you control fights another target creature.' });
    const g = toStep(start({ extra: [fight] }), 'main1');
    give(g, 'alice', 'Grizzly Bears', 'battlefield');
    const spell = fight.faces[0]!.abilities.find((a) => a.kind === 'spell')!;
    const prompts = targetPrompts(g, 'alice', spell.targets!, null);
    expect(prompts.map((p) => p.another)).toEqual([undefined, true]);
  });
});

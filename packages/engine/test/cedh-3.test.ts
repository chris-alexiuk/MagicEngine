import { describe, expect, it } from 'vitest';
import { apply, chars, decidesFor, eventsFor, legalActions, viewFor, type GameState } from '../src/index.js';
import { act, give, toStep } from './helpers.js';
import { at, cast, CEDH, mana, on, onTop, settle, table, tokensOf, vanilla, zone } from './cedh.js';

const discard = (p: unknown, s: GameState) => ({ kind: 'discard_to_hand_size', objects: s.zones.hand[(p as { player: string }).player]!.slice(0, (p as { count: number }).count) }) as never;
const option = (choice: string) => ({ kind: 'choose_option', choice }) as never;

describe('controlling another player (CR 723)', () => {
  it('Emrakul, the Promised End: their next turn is decided by you, and then they take another', () => {
    let g = table(['Emrakul, the Promised End'], { players: 3 });
    mana(g, 'alice', { C: 13 });
    const [theirs] = onTop(g, 'bob', 'Forest', 'Bear');
    const hidden = g.zones.hand.bob![0]!;
    g = cast(g, 'alice', 'Emrakul, the Promised End');
    g = settle(g, { trigger_targets: { kind: 'trigger_targets', targets: [[at('bob')]] } as never });
    expect(g.controlled).toBeUndefined();
    expect(decidesFor(g, 'bob')).toBe('bob');
    expect(viewFor(g, 'alice').objects[hidden]).toBeUndefined();
    g = settle(g, { discard_to_hand_size: discard, declare_attackers: { kind: 'declare_attackers', attacks: [] } as never }, (s) => s.active === 'bob' && s.step === 'main1');
    expect([g.controlled, decidesFor(g, 'bob'), decidesFor(g, 'carol')]).toEqual([{ player: 'bob', by: 'alice' }, 'alice', 'carol']);
    // CR 723.4: Alice sees what Bob sees; Carol doesn't, and Bob still sees his own cards.
    expect(viewFor(g, 'alice').zones.hand.bob).toEqual(g.zones.hand.bob);
    expect(viewFor(g, 'alice').objects[hidden]!.card).toBe(g.objects[hidden]!.card);
    expect([viewFor(g, 'carol').zones.hand.bob, viewFor(g, 'bob').zones.hand.alice]).toEqual([g.zones.hand.bob!.length, g.zones.hand.alice!.length]);
    const drew = { type: 'drew', player: 'bob', object: theirs! } as never;
    expect(eventsFor(g, [drew], 'alice')).toEqual([drew]);
    expect(eventsFor(g, [drew], 'carol')).toEqual([{ type: 'drew', player: 'bob', object: '' }]);
    // It's still Bob's turn, with his cards.
    expect(legalActions(g, 'bob').some((a) => a.type === 'play_land')).toBe(true);
    expect(legalActions(g, 'alice').some((a) => a.type === 'play_land')).toBe(false);
    const turn = g.turn;
    g = settle(g, { discard_to_hand_size: discard, declare_attackers: { kind: 'declare_attackers', attacks: [] } as never }, (s) => s.turn > turn && s.step === 'main1');
    expect([g.active, g.controlled, decidesFor(g, 'bob')]).toEqual(['bob', undefined, 'bob']);
    g = settle(g, { discard_to_hand_size: discard, declare_attackers: { kind: 'declare_attackers', attacks: [] } as never }, (s) => s.turn > turn + 1 && s.step === 'main1');
    expect(g.active).toBe('carol');
  });

  it('the last to take control of a player has it, and it ends when they leave the game', () => {
    let g = table([], { players: 3 });
    g.controlNext = [{ player: 'bob', by: 'alice' }, { player: 'bob', by: 'carol' }];
    g = settle(g, { discard_to_hand_size: discard, declare_attackers: { kind: 'declare_attackers', attacks: [] } as never }, (s) => s.active === 'bob' && s.step === 'main1');
    expect([decidesFor(g, 'bob'), g.controlNext]).toEqual(['carol', undefined]);
    const r = apply(g, { type: 'concede', player: 'carol' });
    expect(r.ok && decidesFor(r.state, 'bob')).toBe('bob');
  });
});

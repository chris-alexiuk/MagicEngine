import { describe, expect, it } from 'vitest';
import { viewFor, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give } from './helpers.js';
import { card, game } from './saying.js';
import { beast } from './turns.js';
import { field, life, size } from './scenes.js';

/** CR 603.3b: "that player puts all triggered abilities they control … on the stack in any order they choose." */
const TWICE = card('Twice', 'Enchantment', '{0}', 'Whenever you gain life, put a +1/+1 counter on target creature you control.');
const GROWS = card('Grows', 'Enchantment', '{0}', 'Whenever a creature you control enters, creatures you control get +1/+1 until end of turn.');
const COUNTS = card('Counts', 'Enchantment', '{0}', 'Whenever a creature you control enters, you gain life equal to the greatest power among creatures you control.');
const DRAWS = card('Draws', 'Enchantment', '{0}', 'Whenever a creature you control enters, draw a card.');
const BEAR = beast('Bear', 'Bear');

type Ask = { kind: string; player: string; text: string; options: string[] };
const asked = (g: GameState) => g.pending as unknown as Ask;
const table = (players = 2) => {
  const g = game([TWICE, GROWS, COUNTS, DRAWS, BEAR], { players });
  Object.values(g.players).forEach((p) => { p.ordersTriggers = true; });
  return g;
};
const enter = (g: GameState, who = 'alice') => {
  const t = act(g, { type: 'cast', player: who, object: give(g, who, 'Bear', 'hand') } as never);
  return settle(t, {}, (x) => !!x.pending || !x.stack.length);
};
const choose = (g: GameState, says: RegExp) => act(g, { type: 'choose', player: g.pending!.player, answer: { kind: 'choose_option', choice: asked(g).options.find((o) => says.test(o))! } } as never);

describe('CR 603.3b: the order of a player’s own triggers', () => {
  it('is theirs to say: what is named first resolves first', () => {
    const g = table();
    field(g, 'Grows');
    field(g, 'Counts');
    const s = enter(g);
    expect(asked(s)).toMatchObject({ kind: 'choose_option', player: 'alice', text: 'Which of these abilities resolves first?' });
    expect(asked(s).options).toEqual([expect.stringMatching(/^Counts: Whenever/), expect.stringMatching(/^Grows: Whenever/)]);
    const grown = choose(s, /^Grows/);
    expect(grown.stack.map((x) => (x as { sourceName: string }).sourceName)).toEqual(['Counts', 'Grows']);
    expect(life(settle(grown), 'alice')).toEqual([23]);
    expect(life(settle(choose(s, /^Counts/)), 'alice')).toEqual([22]);
    expect(() => act(s, { type: 'choose', player: 'alice', answer: { kind: 'choose_option', choice: 'Nothing' } } as never)).toThrow();
  });

  it('three of them: one after the other, or the rest in any order', () => {
    const g = table();
    ['Grows', 'Counts', 'Draws'].forEach((n) => field(g, n));
    const s = enter(g);
    expect(asked(s).options).toHaveLength(4);
    const t = choose(s, /^Draws/);
    expect([asked(t).text, asked(t).options.length]).toEqual(['Which of these abilities resolves next?', 2]);
    const names = (x: GameState) => x.stack.map((y) => (y as { sourceName: string }).sourceName);
    expect(names(choose(t, /^Grows/))).toEqual(['Counts', 'Grows', 'Draws']);
    expect(names(choose(s, /any order/))).toEqual(['Grows', 'Counts', 'Draws']);
    expect(choose(t, /^Grows/).triggers).toEqual([]);
  });

  it('nothing to ask of one, or of several that are the same', () => {
    const g = table();
    field(g, 'Draws');
    expect(enter(g).pending).toBeNull();
    field(g, 'Draws');
    const s = enter(g);
    expect([s.pending, s.stack.length]).toEqual([null, 0]);
    // Nor of a player who doesn't order theirs: they go as they triggered.
    const h = table();
    h.players.alice!.ordersTriggers = undefined;
    field(h, 'Grows');
    field(h, 'Counts');
    expect(enter(h).pending).toBeNull();
  });

  it('each player theirs, the active player first; the others see no more of it than they may', () => {
    const EACH = card('Each', 'Enchantment', '{0}', 'Whenever a creature enters, you gain 1 life.');
    const ALSO = card('Also', 'Enchantment', '{0}', 'Whenever a creature enters, draw a card.');
    const g = game([EACH, ALSO, BEAR]);
    Object.values(g.players).forEach((p) => { p.ordersTriggers = true; });
    for (const who of ['bob', 'alice']) for (const n of ['Each', 'Also']) field(g, n, who);
    const s = enter(g);
    expect(asked(s).player).toBe('alice');
    const t = choose(s, /^Each/);
    expect(asked(t).player).toBe('bob');
    const u = choose(t, /^Also/);
    expect(u.stack.map((x) => [x.controller, (x as { sourceName: string }).sourceName])).toEqual([['alice', 'Also'], ['alice', 'Each'], ['bob', 'Each'], ['bob', 'Also']]);
    expect(viewFor(s, 'bob').pending).toBeTruthy();
  });

  it('what triggers while they are put on the stack comes after, and targets are chosen as each is put there', () => {
    const g = table();
    ['Twice', 'Counts', 'Grows'].forEach((n) => field(g, n));
    const old = field(g, 'Bear');
    const s = settle(choose(enter(g), /^Grows/), {}, (x) => !!x.pending);
    // Only the one that gaining life set off: its target, no order.
    expect(s.pending).toMatchObject({ kind: 'trigger_targets', sourceName: 'Twice' });
    const t = settle(act(s, { type: 'choose', player: 'alice', answer: { kind: 'trigger_targets', targets: [[{ kind: 'object', object: old }]] } } as never));
    expect([size(t, old), life(t, 'alice')]).toEqual([[4, 4], [23]]);
  });
});

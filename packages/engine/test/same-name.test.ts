import { describe, expect, it } from 'vitest';
import { legalActions, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { on, settle, vanilla } from './cedh.js';
import { cast, free, game, tokens, use, yes, zone } from './printed.js';
import { calm, field, life, mana, play, player, to, until } from './scenes.js';

/** "With the same name as that creature": everything of one name at once (CR 201.2a), and spells barred by name. */
const ZAP = vanilla('Zap', 'Instant', '{0}', 'Zap deals 1 damage to any target.');
const KILL = vanilla('Kill', 'Instant', '{0}', 'Destroy target creature.');
const DOOM = vanilla('Doom', 'Sorcery', '{0}', 'Destroy target permanent.');
const TWIN = vanilla('Twin', 'Sorcery', '{0}', "Create a token that's a copy of target creature.");
/** A token copy of it, which bob makes on his turn; then it is alice's turn. */
const twin = (g: GameState, of: string): [GameState, string] => {
  let s = until(g, 'bob', 'main1');
  s = play(s, 'Twin', { targets: [[on(of)]] }, {}, 'bob');
  const id = tokens(s, 'bob', 'Bear')[0]!;
  return [until(s, 'alice', 'main1'), id];
};
const can = (g: GameState, p: string, object: string) => legalActions(g, p).some((a) => a.type === 'cast' && a.object === object);

describe('the same name', () => {
  it("Reflector Mage: its owner can't cast one of that name until your next turn", () => {
    let g = game([free('Reflector Mage')]);
    const bear = field(g, 'Bear', 'bob');
    g = play(g, 'Reflector Mage', {}, to(on(bear)));
    expect(zone(g, bear)).toBe('hand');
    const ogre = give(g, 'bob', 'Ogre', 'hand');
    g = until(g, 'bob', 'main1');
    mana(g, 'bob');
    expect([can(g, 'bob', bear), can(g, 'bob', ogre)]).toEqual([false, true]);
    g = until(until(g, 'alice', 'main1'), 'bob', 'main1');
    mana(g, 'bob');
    expect(can(g, 'bob', bear)).toBe(true);
  });

  it('Declaration in Stone: all of that name its controller has, and a Clue for each that was not a token', () => {
    let g = game([free('Declaration in Stone'), TWIN], { players: 3 });
    const [a, other, theirs] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob'), field(g, 'Bear', 'carol')];
    let b;
    [g, b] = twin(g, a);
    g = play(g, 'Declaration in Stone', { targets: [[on(a)]] });
    expect([zone(g, a), zone(g, b), zone(g, other), zone(g, theirs)]).toEqual(['exile', undefined, 'battlefield', 'battlefield']);
    expect([tokens(g, 'bob', 'Clue').length, tokens(g, 'alice', 'Clue').length]).toEqual([1, 0]);
  });

  it('Deputy of Detention and Banishment: until it leaves, then all of them are back', () => {
    for (const name of ['Deputy of Detention', 'Banishment']) {
      let g = game([free(name), DOOM], { players: 3 });
      const [a, b, c] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'carol')];
      const id = give(g, 'alice', name, 'hand');
      g = settle(cast(g, 'alice', id), to(on(a)));
      expect([zone(g, a), zone(g, b), zone(g, c)]).toEqual(['exile', 'exile', name === 'Banishment' ? 'exile' : 'battlefield']);
      g = play(g, 'Doom', { targets: [[on(id)]] });
      expect([zone(g, a), zone(g, b), zone(g, c)]).toEqual(['battlefield', 'battlefield', 'battlefield']);
      expect([g.objects[b]!.controller, g.objects[c]!.controller]).toEqual(['bob', 'carol']);
    }
  });

  it('Legions to Ashes: the target, and only tokens besides it', () => {
    let g = game([free('Legions to Ashes'), TWIN]);
    const [a, b] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    let c;
    [g, c] = twin(g, a);
    g = play(g, 'Legions to Ashes', { targets: [[on(a)]] });
    expect([zone(g, a), zone(g, b), zone(g, c)]).toEqual(['exile', 'battlefield', undefined]);
  });

  it('Echoing Return: from your graveyard only', () => {
    let g = game([free('Echoing Return')]);
    const [a, b, c] = [give(g, 'alice', 'Bear', 'graveyard'), give(g, 'alice', 'Bear', 'graveyard'), give(g, 'alice', 'Ogre', 'graveyard')];
    const theirs = give(g, 'bob', 'Bear', 'graveyard');
    g = play(g, 'Echoing Return', { targets: [[on(a)]] });
    expect([zone(g, a), zone(g, b), zone(g, c), zone(g, theirs)]).toEqual(['hand', 'hand', 'graveyard', 'graveyard']);
  });

  it('Dwarven Shrine: twice the cards of that name in all graveyards', () => {
    let g = game(['Dwarven Shrine', ZAP]);
    field(g, 'Dwarven Shrine');
    give(g, 'alice', 'Zap', 'graveyard');
    give(g, 'bob', 'Zap', 'graveyard');
    const before = life(g, 'alice')[0]!;
    g = play(g, 'Zap', { targets: [[player('bob')]] });
    expect(before - life(g, 'alice')[0]!).toBe(4);
  });

  it("Dragonlord Kolaghan and Pyromancer Ascension: a card of that name in the caster's own graveyard", () => {
    let g = game(['Dragonlord Kolaghan', 'Pyromancer Ascension', ZAP]);
    field(g, 'Dragonlord Kolaghan');
    const ascension = field(g, 'Pyromancer Ascension');
    const start = life(g, 'bob')[0]!;
    g = until(g, 'bob', 'main1');
    mana(g, 'bob');
    give(g, 'alice', 'Bear', 'graveyard');
    g = play(g, 'Bear', {}, {}, 'bob');
    expect(life(g, 'bob')[0]).toBe(start);
    give(g, 'bob', 'Bear', 'graveyard');
    g = play(g, 'Bear', {}, {}, 'bob');
    expect(life(g, 'bob')[0]).toBe(start - 10);
    g = until(g, 'alice', 'main1');
    g = play(g, 'Zap', { targets: [[player('bob')]] }, yes);
    expect(g.objects[ascension]!.counters.quest ?? 0).toBe(0);
    g = play(g, 'Zap', { targets: [[player('bob')]] }, yes);
    expect(g.objects[ascension]!.counters.quest).toBe(1);
  });

  it('Verdant Succession: that creature’s controller searches, whoever they are', () => {
    let g = game(['Verdant Succession', KILL]);
    field(g, 'Verdant Succession');
    const bear = field(g, 'Bear', 'bob');
    give(g, 'bob', 'Bear', 'library');
    const search = { ...yes, search: (p: unknown) => ({ kind: 'search', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) } as never;
    g = play(g, 'Kill', { targets: [[on(bear)]] }, search);
    const found = g.zones.battlefield.filter((id) => g.cards[g.objects[id]!.card]!.name === 'Bear');
    expect(found.map((id) => g.objects[id]!.controller)).toEqual(['bob']);
  });

  it('Circu: opponents can’t cast what it exiled, by name; its controller can', () => {
    let g = game(['Circu, Dimir Lobotomist']);
    const id = field(g, 'Circu, Dimir Lobotomist');
    const exiled = give(g, 'bob', 'Ogre', 'exile');
    g.objects[exiled]!.exiledBy = { id, zcc: g.objects[id]!.zcc };
    const [mine, theirs, other] = [give(g, 'alice', 'Ogre', 'hand'), give(g, 'bob', 'Ogre', 'hand'), give(g, 'bob', 'Bear', 'hand')];
    mana(g);
    expect(can(g, 'alice', mine)).toBe(true);
    g = until(g, 'bob', 'main1');
    mana(g, 'bob');
    expect([can(g, 'bob', theirs), can(g, 'bob', other)]).toEqual([false, true]);
  });

  it('Mindreaver: counters a spell of a name it exiled, and no other', () => {
    let g = game(['Mindreaver', ZAP]);
    const id = field(g, 'Mindreaver');
    const exiled = give(g, 'bob', 'Zap', 'exile');
    g.objects[exiled]!.exiledBy = { id, zcc: g.objects[id]!.zcc };
    mana(g);
    g = until(g, 'bob', 'main1');
    mana(g, 'bob');
    mana(g, 'alice');
    const zap = give(g, 'bob', 'Zap', 'hand');
    g = act(g, { type: 'cast', player: 'bob', object: zap, autoTap: true, targets: [[player('alice')]] } as never);
    g = act(g, { type: 'pass', player: 'bob' } as never);
    const before = life(g, 'alice')[0];
    g = settle(use(g, 'alice', id, /Counter target spell/i, { targets: [[on(zap)]] }), calm, (x) => !x.stack.length);
    expect([zone(g, zap), life(g, 'alice')[0]]).toEqual(['graveyard', before]);
  });
});

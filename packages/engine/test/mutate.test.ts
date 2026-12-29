import { describe, expect, it } from 'vitest';
import { chars, legalActions, nameOf, power, toughness, type Action, type GameState } from '../src/index.js';
import { give, illegal } from './helpers.js';
import { on, settle, vanilla } from './cedh.js';
import { cast, game, tokens, zone, type Kinds } from './printed.js';

/** Mutate (CR 702.140) and the permanents it makes (CR 730), on the cards as printed. */
const mana = (g: GameState, n = 9) => Object.assign(g.players.alice!.pool, { W: n, U: n, B: n, R: n, G: n, C: n });
const spell = (g: GameState, name: string, target: string, replies: Kinds = {}) => settle(cast(g, 'alice', give(g, 'alice', name, 'hand'), { targets: [[on(target)]] }), replies);
const side = (top: boolean): Kinds => ({ choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options[top ? 0 : 1]! }) as never });
/** Cast for its mutate cost onto this, and resolved. */
const mutate = (g: GameState, card: string, onto: string, top: boolean, replies: Kinds = {}) => settle(cast(g, 'alice', card, { alt: 'mutate', targets: [[on(onto)]] }), { ...side(top), ...replies });
const name = (g: GameState, id: string) => nameOf(g, g.objects[id]!);
const size = (g: GameState, id: string) => [power(g, g.objects[id]!), toughness(g, g.objects[id]!)];
const has = (g: GameState, id: string, k: string) => chars(g, g.objects[id]!).keywords.some((x) => x.id === k);

const KILL = vanilla('Kill', 'Instant', '{0}', 'Destroy target permanent.');
const BOUNCE = vanilla('Bounce', 'Instant', '{0}', "Return target permanent to its owner's hand.");
const BLINK = vanilla('Blink', 'Instant', '{0}', "Exile target creature, then return it to the battlefield under its owner's control.");
const LIGHT = vanilla('Light', 'Enchantment', '{0}', 'When this enchantment enters, exile target creature until this enchantment leaves the battlefield.');
const FLYER = vanilla('Flyer', 'Creature — Bird', '{1}{W}', 'Flying\nWhenever this creature deals combat damage to a player, draw a card.', { power: '1', toughness: '1' });
const MOURNER = vanilla('Mourner', 'Enchantment', '{0}', 'Whenever a creature you control dies, you gain 1 life.');
const CATS = vanilla('Cats', 'Sorcery', '{0}', 'Create a 1/1 white Cat creature token.');
const CLONE = vanilla('Clone', 'Creature — Shapeshifter', '{0}', 'You may have this creature enter as a copy of any creature on the battlefield.', { power: '0', toughness: '0' });

describe('a mutating creature spell (CR 702.140a–c)', () => {
  it('targets a non-Human creature with the same owner; for its mana cost it is an ordinary creature', () => {
    const g = game(['Gemrazer']);
    mana(g);
    const [bear, human, theirs] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Legend', 'battlefield'), give(g, 'bob', 'Bear', 'battlefield')];
    const razer = give(g, 'alice', 'Gemrazer', 'hand');
    expect(legalActions(g, 'alice').filter((a) => a.type === 'cast' && a.object === razer).map((a) => (a as { alt?: string }).alt)).toEqual(expect.arrayContaining([undefined, 'mutate']));
    for (const bad of [human, theirs]) expect(illegal(g, { type: 'cast', player: 'alice', object: razer, alt: 'mutate', targets: [[on(bad)]] } as Action)).toBeTruthy();
    const plain = settle(cast(g, 'alice', razer));
    expect([zone(plain, razer), size(plain, bear)]).toEqual(['battlefield', [2, 2]]);
  });

  it('on top: the same creature, now Gemrazer, with its counters, tapped as it was — and nothing has entered', () => {
    let g = game(['Gemrazer', FLYER, vanilla('Watcher', 'Enchantment', '{0}', 'Whenever a creature enters, you lose 1 life.')]);
    mana(g);
    give(g, 'alice', 'Watcher', 'battlefield');
    const [bird, sword] = [give(g, 'alice', 'Flyer', 'battlefield'), give(g, 'bob', 'Sword', 'battlefield')];
    g.objects[bird]!.counters = { '+1/+1': 1 };
    g.objects[bird]!.tapped = true;
    const zcc = g.objects[bird]!.zcc;
    const razer = give(g, 'alice', 'Gemrazer', 'hand');
    g = mutate(g, razer, bird, true, { trigger_targets: { kind: 'trigger_targets', targets: [[on(sword)]] } as never });
    expect([name(g, bird), size(g, bird), g.objects[bird]!.zcc, g.objects[bird]!.tapped]).toEqual(['Gemrazer', [5, 5], zcc, true]);
    expect(['flying', 'reach', 'trample'].map((k) => has(g, bird, k))).toEqual([true, true, true]);
    expect(chars(g, g.objects[bird]!).subtypes).not.toContain('Bird');
    expect([zone(g, sword), g.players.alice!.life]).toEqual(['graveyard', 20]);
    expect(g.zones.battlefield).not.toContain(razer);
    expect([...g.zones.hand.alice!, ...g.zones.graveyard.alice!]).not.toContain(razer);
  });

  it('under it: it stays what it was, with the abilities of both', () => {
    let g = game(['Gemrazer', FLYER]);
    mana(g);
    const [bird, sword] = [give(g, 'alice', 'Flyer', 'battlefield'), give(g, 'bob', 'Sword', 'battlefield')];
    g = mutate(g, give(g, 'alice', 'Gemrazer', 'hand'), bird, false, { trigger_targets: { kind: 'trigger_targets', targets: [[on(sword)]] } as never });
    expect([name(g, bird), size(g, bird), has(g, bird, 'trample'), zone(g, sword)]).toEqual(['Flyer', [1, 1], true, 'graveyard']);
  });

  it('its target gone, it enters as a creature (CR 702.140b)', () => {
    let g = game(['Gemrazer', KILL]);
    mana(g);
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const razer = give(g, 'alice', 'Gemrazer', 'hand');
    g = cast(g, 'alice', razer, { alt: 'mutate', targets: [[on(bear)]] });
    g = settle(cast(g, 'alice', give(g, 'alice', 'Kill', 'hand'), { targets: [[on(bear)]] }));
    expect([zone(g, bear), zone(g, razer), size(g, razer)]).toEqual(['graveyard', 'battlefield', [4, 4]]);
  });

  it('counts how often: Huntmaster Liger, then once more; Essence Symbiote sees each', () => {
    let g = game(['Huntmaster Liger', 'Glowstone Recluse', 'Essence Symbiote']);
    mana(g, 20);
    const [bear, cat] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Cat', 'battlefield')];
    give(g, 'alice', 'Essence Symbiote', 'battlefield');
    g = mutate(g, give(g, 'alice', 'Huntmaster Liger', 'hand'), bear, true);
    expect([size(g, cat), g.objects[bear]!.counters['+1/+1'], g.players.alice!.life]).toEqual([[2, 2], 1, 22]);
    g = mutate(g, give(g, 'alice', 'Glowstone Recluse', 'hand'), bear, true);
    // Twice by now: +2/+2 more; two counters of the Recluse's own.
    expect([size(g, cat), g.objects[bear]!.counters['+1/+1'], g.players.alice!.life, name(g, bear)]).toEqual([[4, 4], 4, 24, 'Glowstone Recluse']);
  });
});

describe('a merged permanent leaves (CR 730.3)', () => {
  const merged = (extra: Parameters<typeof game>[0], top = true) => {
    let g = game(['Glowstone Recluse', KILL, BOUNCE, BLINK, LIGHT, MOURNER, ...extra]);
    mana(g);
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const spider = give(g, 'alice', 'Glowstone Recluse', 'hand');
    g = mutate(g, spider, bear, top);
    return { g, bear, spider };
  };

  it('one creature dies; both cards are in the graveyard', () => {
    let { g, bear, spider } = merged([]);
    give(g, 'alice', 'Mourner', 'battlefield');
    g = spell(g, 'Kill', bear);
    expect([zone(g, bear), zone(g, spider), g.players.alice!.life]).toEqual(['graveyard', 'graveyard', 21]);
    expect([name(g, bear), name(g, spider)]).toEqual(['Bear', 'Glowstone Recluse']);
  });

  it('to the hand; blinked, or exiled for a while, both come back as themselves', () => {
    const a = merged([]);
    const home = spell(a.g, 'Bounce', a.bear);
    expect([zone(home, a.bear), zone(home, a.spider)]).toEqual(['hand', 'hand']);
    const back = spell(a.g, 'Blink', a.bear);
    expect([a.bear, a.spider].map((x) => [zone(back, x), size(back, x)])).toEqual([['battlefield', [2, 2]], ['battlefield', [2, 3]]]);
    let g = a.g;
    const light = give(g, 'alice', 'Light', 'hand');
    g = settle(cast(g, 'alice', light), { trigger_targets: { kind: 'trigger_targets', targets: [[on(a.bear)]] } as never });
    expect([zone(g, a.bear), zone(g, a.spider)]).toEqual(['exile', 'exile']);
    g = spell(g, 'Kill', light);
    expect([zone(g, a.bear), zone(g, a.spider)]).toEqual(['battlefield', 'battlefield']);
  });

  it('a token on the bottom is still a card’s creature; on top, it is a token (CR 730.2d)', () => {
    for (const top of [true, false]) {
      let g = game(['Glowstone Recluse', KILL, CATS]);
      mana(g);
      g = settle(cast(g, 'alice', give(g, 'alice', 'Cats', 'hand')));
      const [cat] = tokens(g, 'alice', 'Cat');
      const spider = give(g, 'alice', 'Glowstone Recluse', 'hand');
      g = mutate(g, spider, cat!, top);
      expect(Boolean(g.objects[cat!]!.token)).toBe(!top);
      g = spell(g, 'Kill', cat!);
      expect([zone(g, spider), g.objects[cat!]?.zone ?? 'gone']).toEqual(['graveyard', 'gone']);
    }
  });

  it('a copy of it is what it is, with the abilities of both', () => {
    let { g, bear } = merged([CLONE, 'Sea-Dasher Octopus']);
    mana(g);
    g = mutate(g, give(g, 'alice', 'Sea-Dasher Octopus', 'hand'), bear, false);
    const clone = give(g, 'alice', 'Clone', 'hand');
    g = settle(cast(g, 'alice', clone), { as_enters: { kind: 'as_enters', copy: bear } as never });
    expect([name(g, clone), size(g, clone), has(g, clone, 'reach'), g.objects[clone]!.mutated ?? 0]).toEqual(['Glowstone Recluse', [2, 3], true, 0]);
    expect(chars(g, g.objects[clone]!).name).toBe('Glowstone Recluse');
    const face = g.cards[g.objects[clone]!.copyOf!.card]!.faces[0]!;
    expect(face.abilities.filter((a) => a.kind === 'triggered').map((a) => (a as { trigger: { type: string } }).trigger.type).sort()).toEqual(['deals_combat_damage', 'mutates']);
  });

  it('only the commander among them goes to the command zone (CR 903.9c)', () => {
    let { g, bear, spider } = merged([]);
    const apart = structuredClone(g);
    apart.objects[bear]!.commander = true;
    for (const p of apart.objects[bear]!.merged!.parts) if (p.object === spider) p.commander = true;
    apart.objects[spider]!.commander = true;
    let to = spell(apart, 'Bounce', bear, side(true));
    expect([zone(to, bear), zone(to, spider)]).toEqual(['hand', 'command']);
    to = spell(apart, 'Kill', bear, { commander_zone: { kind: 'commander_zone', move: true } as never });
    expect([zone(to, bear), zone(to, spider)]).toEqual(['graveyard', 'command']);
  });

  it('Brokkos: from the graveyard, for its mutate cost', () => {
    let g = game(['Brokkos, Apex of Forever']);
    mana(g);
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const brokkos = give(g, 'alice', 'Brokkos, Apex of Forever', 'graveyard');
    expect(illegal(g, { type: 'cast', player: 'alice', object: brokkos, autoTap: true } as Action)).toBeTruthy();
    expect(legalActions(g, 'alice').filter((a) => a.type === 'cast' && a.object === brokkos).map((a) => (a as { alt?: string }).alt)).toEqual(['mutate']);
    g = mutate(g, brokkos, bear, true);
    expect([name(g, bear), size(g, bear)]).toEqual(['Brokkos, Apex of Forever', [6, 6]]);
  });
});

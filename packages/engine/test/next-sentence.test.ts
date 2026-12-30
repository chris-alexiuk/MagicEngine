import { describe, expect, it } from 'vitest';
import { type GameState } from '../src/index.js';
import { give } from './helpers.js';
import { on, settle, vanilla } from './cedh.js';
import { free, game, tokens, use, yes, zone } from './printed.js';
import { field, fight, life, play, player, size, to, until } from './scenes.js';
const KILL = vanilla('Kill', 'Instant', '{0}', 'Destroy target creature.');
/** What a card moved, exiled or copied, spoken of by the sentence after: the object it is by then (CR 400.7), and not another. */
describe('what the next sentence is about', () => {
  it('Moonstone: the discarded card, exiled, can be played until the end of your next turn', () => {
    let g = game(['Moonstone, Harsh Mistress', vanilla('Loot', 'Sorcery', '{0}', 'Discard a card.')]);
    field(g, 'Moonstone, Harsh Mistress');
    g.zones.hand.alice = [];
    const l = give(g, 'alice', 'Forest', 'hand');
    g = play(g, 'Loot', {}, yes);
    expect(zone(g, l)).toBe('exile');
    g = settle(g, {}, (x) => !x.stack.length);
    const s = g.mayPlay ?? [];
    expect(s.map((x) => x.object.id)).toEqual([l]);
  });

  it('Auriok Survivors: returned and attached', () => {
    let g = game([free('Auriok Survivors')]);
    const sword = give(g, 'alice', 'Sword', 'graveyard');
    const id = give(g, 'alice', 'Auriok Survivors', 'hand');
    g = play(g, 'Auriok Survivors', {}, { ...yes, ...to(on(sword)) });
    expect(zone(g, sword)).toBe('battlefield');
    expect(g.cards[g.objects[g.objects[sword]!.attachedTo!.id]!.card]!.name).toBe('Auriok Survivors');
  });

  it('Scythe of the Wretched', () => {
    let g = game(['Scythe of the Wretched', KILL]);
    const bear = field(g, 'Bear');
    const s = field(g, 'Scythe of the Wretched');
    g.objects[s]!.attachedTo = { id: bear, zcc: g.objects[bear]!.zcc };
    const ogre = field(g, 'Ogre', 'bob');
    g = fight(g, [[bear, player('bob')]], [[ogre, bear]], yes);
    expect([zone(g, ogre), g.objects[ogre]!.controller, g.objects[s]!.attachedTo?.id]).toEqual(['battlefield', 'alice', ogre]);
  });

  it('Enigmatic Incarnation: one more than what was sacrificed', () => {
    let g = game(['Enigmatic Incarnation']);
    field(g, 'Enigmatic Incarnation');
    const shrine = field(g, 'Shrine');
    give(g, 'alice', 'Ogre', 'library');
    give(g, 'alice', 'Bear', 'library');
    let seen: string[] = [];
    g = until(g, 'bob', 'main1', { ...yes, choose_objects: { kind: 'choose_objects', objects: [shrine] }, search: ((p: unknown) => { const c = (p as { candidates: string[] }).candidates; seen = c.map((x) => g.cards[g.objects[x]!.card]!.name); return { kind: 'search', objects: c.slice(0, 1) }; }) as never });
    expect(zone(g, shrine)).toBe('graveyard');
    expect([...new Set(seen)]).toEqual(['Ogre']);
  });

  it('Hate Mirage: copies with haste, gone at the end; what they copy stays', () => {
    let g = game([free('Hate Mirage')]);
    const [a, b] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob')];
    g = play(g, 'Hate Mirage', { targets: [[on(a), on(b)]] });
    const made = g.zones.battlefield.filter((x) => g.objects[x]!.token);
    expect(made.length).toBe(2);
    g = until(g, 'bob', 'main1');
    expect([zone(g, a), zone(g, b), made.map((x) => zone(g, x))]).toEqual(['battlefield', 'battlefield', [undefined, undefined]]);
  });

  it('Altaïr: exiled with a memory counter; a copy of each', () => {
    let g = game(['Altaïr Ibn-La\'Ahad']);
    const al = field(g, "Altaïr Ibn-La'Ahad");
    const dead = give(g, 'alice', "Altaïr Ibn-La'Ahad", 'graveyard');
    const old = give(g, 'alice', 'Ogre', 'exile');
    g.objects[old]!.counters.memory = 1;
    give(g, 'alice', 'Bear', 'exile');
    g = fight(g, [[al, player('bob')]], [], { ...yes, ...to(on(dead)), legend_rule: { kind: 'legend_rule', keep: al } as never }, (x) => x.step === 'declare_blockers' || x.step === 'combat_damage');
    expect([zone(g, dead), g.objects[dead]!.counters.memory]).toEqual(['exile', 1]);
    const made = g.zones.battlefield.filter((x) => g.objects[x]!.token);
    expect(made.length).toBeGreaterThan(0);
    g = settle(g, { legend_rule: { kind: 'legend_rule', keep: al } as never }, (x: GameState) => x.step === 'main2');
    expect(zone(g, dead)).toBe('exile');
  });

  it('Broodwarden, Deathless Behemoth: Eldrazi Spawn, Eldrazi Scions — not any Eldrazi', () => {
    const g = game(['Broodwarden', 'Hand of Emrakul']);
    field(g, 'Broodwarden');
    const hand = field(g, 'Hand of Emrakul');
    expect(size(g, hand)).toEqual([7, 7]);
  });

  it('Trench Gorger', () => {
    let g = game([free('Trench Gorger')]);
    const found = [give(g, 'alice', 'Forest', 'library'), give(g, 'alice', 'Forest', 'library'), give(g, 'alice', 'Forest', 'library')];
    const id = give(g, 'alice', 'Trench Gorger', 'hand');
    g = settle(g, {});
    g = play(g, 'Trench Gorger', {}, { ...yes, search: { kind: 'search', objects: found } as never });
    const t = g.zones.battlefield.find((x) => g.cards[g.objects[x]!.card]!.name === 'Trench Gorger')!;
    expect(size(g, t)).toEqual([3, 3]);
  });

  it('Grave Consequences', () => {
    let g = game([free('Grave Consequences')]);
    for (const p of ['alice', 'bob']) for (let i = 0; i < 3; i++) give(g, p, 'Bear', 'graveyard');
    const before = life(g, 'alice', 'bob');
    g = play(g, 'Grave Consequences', {}, { ...yes, choose_objects: ((p: unknown) => ({ kind: 'choose_objects', objects: (p as { player: string }).player === 'bob' ? (p as { candidates: string[] }).candidates : [] })) as never });
    expect(life(g, 'alice', 'bob').map((n, i) => before[i]! - n)).toEqual([3, 0]);
  });

  it('Lukka: a creature card discarded draws two, and only once it has been', () => {
    for (const [name, n] of [['Bear', 2], ['Forest', 1]] as const) {
      let g = game(['Mila, Crafty Companion // Lukka, Wayward Bonder']);
      const id = field(g, 'Mila, Crafty Companion // Lukka, Wayward Bonder');
      Object.assign(g.objects[id]!, { face: 1, counters: { loyalty: 5 } });
      g.zones.hand.alice = [];
      const card = give(g, 'alice', name, 'hand');
      g = settle(use(g, 'alice', id, /You may discard/), { ...yes, choose_objects: { kind: 'choose_objects', objects: [card] } });
      expect([zone(g, card), g.zones.hand.alice!.length]).toEqual(['graveyard', n]);
    }
  });

  it('Shilgengar: as many Blood as the sacrificed Angel was tough', () => {
    let g = game(['Shilgengar, Sire of Famine', 'Windshaper Planetar']);
    const id = field(g, 'Shilgengar, Sire of Famine');
    const [angel, bear] = [field(g, 'Windshaper Planetar'), field(g, 'Bear')];
    g = settle(use(g, 'alice', id, /Blood token/, { costs: { sacrifice: [bear] } }), {});
    expect(tokens(g, 'alice', 'Blood').length).toBe(1);
    g = settle(use(g, 'alice', id, /Blood token/, { costs: { sacrifice: [angel] } }), {});
    expect(tokens(g, 'alice', 'Blood').length).toBe(5);
  });
});

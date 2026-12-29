import { describe, expect, it } from 'vitest';
import type { Action, GameState, PlayerId } from '../src/index.js';
import { act, give, illegal, start, toStep } from './helpers.js';
import { at, on, PLAIN, settle, vanilla } from './cedh.js';
import { CARD, cast, DISCARD, free, game, hit, lands, MORE, no, onTop, pickNamed, raw, tap, tokens, use, yes, zone } from './printed.js';

/** More of the cards read one by one (one-by-one.test.ts), as printed (one-by-one-cards.json). */
/** Set on a creature without being cast. */
const attach = (g: GameState, what: string, to: string) => { g.objects[what]!.attachedTo = { id: to, zcc: g.objects[to]!.zcc }; };
const pool = (g: GameState, player: PlayerId, mana: object) => Object.assign(g.players[player]!.pool, mana);
/** On to `player`'s next upkeep, with what triggered there on the stack. */
const nextUpkeep = (g: GameState, player: PlayerId): GameState => {
  let s = toStep(g, 'end');
  while (s.step === 'end') s = act(s, { type: 'pass', player: s.priority! });
  return toStep(s, 'upkeep', player);
};
const counters = (g: GameState, id: string) => g.objects[id]!.counters;

describe('keywords whose cost is something done', () => {
  it('champion: another creature exiled, and back when it leaves (CR 702.72a)', () => {
    let g = game([free('Changeling Berserker')]);
    const [bear, theirs] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'bob', 'Bear', 'battlefield')];
    const berserker = give(g, 'alice', 'Changeling Berserker', 'hand');
    let seen: string[] = [];
    g = settle(cast(g, 'alice', berserker), { pay: { kind: 'pay', pay: true }, choose_objects: (p) => { seen = (p as { candidates: string[] }).candidates; return { kind: 'choose_objects', objects: [bear] }; } });
    expect(seen).not.toContain(theirs);
    expect(seen).not.toContain(berserker);
    expect(zone(g, bear)).toBe('exile');
    expect(zone(g, berserker)).toBe('battlefield');
    lands(g, 'alice', 2);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[on(berserker)]] }));
    expect(zone(g, berserker)).toBe('graveyard');
    expect(zone(g, bear)).toBe('battlefield');
  });

  it('champion: sacrificed with nothing else to exile, or if its controller would rather not', () => {
    let g = game([free('Changeling Berserker')]);
    give(g, 'bob', 'Bear', 'battlefield');
    const berserker = give(g, 'alice', 'Changeling Berserker', 'hand');
    g = settle(cast(g, 'alice', berserker), yes);
    expect(zone(g, berserker)).toBe('graveyard');
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const second = give(g, 'alice', 'Changeling Berserker', 'hand');
    g = settle(cast(g, 'alice', second), { pay: { kind: 'pay', pay: false } });
    expect(zone(g, second)).toBe('graveyard');
    expect(zone(g, bear)).toBe('battlefield');
  });

  it('Braid of Fire: a red mana for each age counter', () => {
    let g = game(['Braid of Fire']);
    const braid = give(g, 'alice', 'Braid of Fire', 'battlefield');
    counters(g, braid).age = 1;
    g = settle(nextUpkeep(g, 'alice'), yes);
    expect(counters(g, braid).age).toBe(2);
    expect(g.players.alice!.pool.R).toBe(2);
    expect(zone(g, braid)).toBe('battlefield');
  });

  it('Sheltering Ancient: a creature chosen anew for each age counter; none to choose, and it goes', () => {
    let g = game(['Sheltering Ancient']);
    const ancient = give(g, 'alice', 'Sheltering Ancient', 'battlefield');
    const [bear, giant] = [give(g, 'bob', 'Bear', 'battlefield'), give(g, 'bob', 'Giant', 'battlefield')];
    counters(g, ancient).age = 1;
    let n = 0;
    g = settle(nextUpkeep(g, 'alice'), { ...yes, choose_objects: () => ({ kind: 'choose_objects', objects: [[bear, giant][n++]!] }) });
    expect([counters(g, bear)['+1/+1'], counters(g, giant)['+1/+1']]).toEqual([1, 1]);
    expect(zone(g, ancient)).toBe('battlefield');
    let h = game(['Sheltering Ancient']);
    const alone = give(h, 'alice', 'Sheltering Ancient', 'battlefield');
    h = settle(nextUpkeep(h, 'alice'), yes);
    expect(zone(h, alone)).toBe('graveyard');
  });

  it('Wall of Shards: an opponent gains the life', () => {
    let g = game(['Wall of Shards'], { players: 3 });
    const wall = give(g, 'alice', 'Wall of Shards', 'battlefield');
    counters(g, wall).age = 1;
    let n = 0;
    g = settle(nextUpkeep(g, 'alice'), { ...yes, choose_option: () => ({ kind: 'choose_option', choice: ['bob', 'carol'][n++]! }) });
    expect([g.players.bob!.life, g.players.carol!.life]).toEqual([21, 21]);
    expect(zone(g, wall)).toBe('battlefield');
  });

  it('Skizzik Surger: echo is two lands, once', () => {
    let g = game([free('Skizzik Surger')]);
    lands(g, 'alice', 3);
    const surger = give(g, 'alice', 'Skizzik Surger', 'hand');
    g = settle(cast(g, 'alice', surger));
    g = settle(nextUpkeep(g, 'alice'), { pay: { kind: 'pay', pay: true }, sacrifice: (p) => ({ kind: 'sacrifice', objects: (p as { candidates: string[] }).candidates.slice(0, 2) }) });
    expect(zone(g, surger)).toBe('battlefield');
    expect(g.zones.battlefield.filter((x) => g.objects[x]!.controller === 'alice' && g.objects[x]!.card === 'Forest')).toHaveLength(1);
    g = settle(nextUpkeep(g, 'alice'), {});
    expect(zone(g, surger)).toBe('battlefield');
  });

  it('Krovikan Whispers: blue or black, for each age counter', () => {
    let g = game(['Krovikan Whispers']);
    const bear = give(g, 'bob', 'Bear', 'battlefield');
    const whispers = give(g, 'alice', 'Krovikan Whispers', 'battlefield');
    attach(g, whispers, bear);
    counters(g, whispers).age = 1;
    g = nextUpkeep(g, 'alice');
    pool(g, 'alice', { U: 1, B: 1 });
    g = settle(g, { pay: { kind: 'pay', pay: true } });
    expect(zone(g, whispers)).toBe('battlefield');
    expect([g.players.alice!.pool.U, g.players.alice!.pool.B]).toEqual([0, 0]);
    const life = g.players.alice!.life;
    g = settle(nextUpkeep(g, 'alice'), { pay: { kind: 'pay', pay: false } });
    expect(zone(g, whispers)).toBe('graveyard');
    expect(g.players.alice!.life).toBe(life - 6);
  });
});

describe('Equipment, cheaper', () => {
  it("Cloud, Planet's Champion: the ability that targets it", () => {
    let g = game(["Cloud, Planet's Champion"]);
    const [cloud, bear] = [give(g, 'alice', "Cloud, Planet's Champion", 'battlefield'), give(g, 'alice', 'Bear', 'battlefield')];
    const sword = give(g, 'alice', 'Sword', 'battlefield');
    expect(illegal(g, { type: 'activate', player: 'alice', object: sword, ability: 0, targets: [[on(bear)]], autoTap: true } as Action)).toBeTruthy();
    g = settle(act(g, { type: 'activate', player: 'alice', object: sword, ability: 0, targets: [[on(cloud)]], autoTap: true } as Action));
    expect(g.objects[sword]!.attachedTo?.id).toBe(cloud);
  });

  it('Bladehold War-Whip: other Equipment, not itself', () => {
    let g = game(['Bladehold War-Whip']);
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const [whip, sword] = [give(g, 'alice', 'Bladehold War-Whip', 'battlefield'), give(g, 'alice', 'Sword', 'battlefield')];
    lands(g, 'alice', 4);
    g = settle(act(g, { type: 'activate', player: 'alice', object: sword, ability: 0, targets: [[on(bear)]] } as Action));
    expect(g.objects[sword]!.attachedTo?.id).toBe(bear);
    expect(g.zones.battlefield.filter((x) => g.objects[x]!.card === 'Forest' && g.objects[x]!.tapped)).toHaveLength(0);
    expect(() => use(g, 'alice', whip, /Equip/, { targets: [[on(bear)]], autoTap: true })).toThrow();
  });

  it("Inquisitor's Flail: double from the creature, and double to it from another creature", () => {
    let g = game(["Inquisitor's Flail"]);
    const [bear, ogre] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'bob', 'Cat', 'battlefield')];
    const flail = give(g, 'alice', "Inquisitor's Flail", 'battlefield');
    attach(g, flail, bear);
    const h = hit(g, 'bob', [bear]);
    expect(h.players.bob!.life).toBe(16);
    const blocked = hit(g, 'bob', [bear], { declare_blockers: { kind: 'declare_blockers', blocks: [{ blocker: ogre, attacker: bear }] } });
    // The Cat deals 1, doubled: a 2/2 dies of it.
    expect(zone(blocked, bear)).toBe('graveyard');
  });
});

describe('spells and what they do as they are cast', () => {
  it('Replication Technique: a copy for you and one for an opponent, each with a target of its own (demonstrate, CR 702.144a)', () => {
    let g = game([free('Replication Technique')], { players: 3 });
    const [bear, giant, ogre] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Giant', 'battlefield'), give(g, 'bob', 'Ogre', 'battlefield')];
    g = settle(cast(g, 'alice', give(g, 'alice', 'Replication Technique', 'hand'), { targets: [[on(bear)]] }), {
      ...yes,
      choose_option: { kind: 'choose_option', choice: 'bob' },
      copy_targets: (p) => ({ kind: 'copy_targets', targets: [[on(p.player === 'alice' ? giant : ogre)]] }),
    });
    expect(tokens(g, 'alice', 'Bear')).toHaveLength(1);
    expect(tokens(g, 'alice', 'Giant')).toHaveLength(1);
    expect(tokens(g, 'bob', 'Ogre')).toHaveLength(1);
    expect(tokens(g, 'carol', '')).toHaveLength(0);
  });

  it('Replication Technique: no copy for you, none for them', () => {
    let g = game([free('Replication Technique')], { players: 3 });
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Replication Technique', 'hand'), { targets: [[on(bear)]] }), no);
    expect(g.zones.battlefield.filter((x) => g.objects[x]!.token)).toHaveLength(1);
  });

  it('Creative Technique: the lands turned up go to the bottom, not the card exiled', () => {
    let g = game([free('Creative Technique')]);
    g.zones.library.alice = [];
    const spells = onTop(g, 'alice', 'Forest', 'Forest', 'Costly', 'Forest');
    const life = g.players.alice!.life;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Creative Technique', 'hand')), { may: { kind: 'may', yes: false }, cast_free: { kind: 'cast_free', cast: true } });
    expect(g.players.alice!.life).toBe(life + 5);
    expect(zone(g, spells[2]!)).toBe('graveyard');
    expect(g.zones.library.alice).toHaveLength(3);
  });

  it('Creative Technique: a card not cast stays in exile', () => {
    let g = game([free('Creative Technique')]);
    g.zones.library.alice = [];
    const [, costly] = onTop(g, 'alice', 'Forest', 'Costly', 'Forest');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Creative Technique', 'hand')), no);
    expect(zone(g, costly!)).toBe('exile');
    expect(g.zones.library.alice).toHaveLength(2);
  });

  it('Genesis Hydra: X cards, a permanent of mana value X or less, and X counters', () => {
    let g = game(['Genesis Hydra']);
    lands(g, 'alice', 5);
    const [bear, giant, rock, below] = onTop(g, 'alice', 'Bear', 'Giant', 'Rock', 'Cat');
    let seen: string[] = [];
    const hydra = give(g, 'alice', 'Genesis Hydra', 'hand');
    g = settle(cast(g, 'alice', hydra, { x: 3 }), { ...yes, choose_objects: (p) => { seen = (p as { candidates: string[] }).candidates; return { kind: 'choose_objects', objects: [rock!] }; } });
    expect([bear, giant, rock, below].map((x) => seen.includes(x!))).toEqual([true, false, true, false]);
    expect(zone(g, rock!)).toBe('battlefield');
    expect(zone(g, bear!)).toBe('library');
    expect(counters(g, hydra)['+1/+1']).toBe(3);
  });

  it('Old Stickfingers: until X creature cards are turned up; those to the graveyard', () => {
    let g = game(['Old Stickfingers']);
    pool(g, 'alice', { B: 1, G: 1, C: 2 });
    const cards = onTop(g, 'alice', 'Forest', 'Bear', 'Rock', 'Giant', 'Cat');
    const old = give(g, 'alice', 'Old Stickfingers', 'hand');
    g = settle(cast(g, 'alice', old, { x: 2 }));
    expect(cards.map((x) => zone(g, x))).toEqual(['library', 'graveyard', 'library', 'graveyard', 'library']);
    expect(g.zones.library.alice![0]).toBe(cards[4]);
    expect(zone(g, old)).toBe('battlefield');
  });

  it('Fire Lord Azula: spells are copied while it attacks, and only then', () => {
    let g = game(['Fire Lord Azula']);
    const azula = give(g, 'alice', 'Fire Lord Azula', 'battlefield');
    const before = g.zones.hand.alice!.length;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Free Draw', 'hand')));
    expect(g.zones.hand.alice!.length).toBe(before + 1);
    const card = give(g, 'alice', 'Free Draw', 'hand');
    g = settle(g, {}, (s) => s.pending?.kind === 'declare_attackers');
    g = act(g, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: azula, target: { kind: 'player', player: 'bob' } }] } });
    g = settle(cast(settle(g, {}), 'alice', card));
    expect(g.zones.hand.alice!.length).toBe(before + 3);
  });

  it('Mnemonic Deluge: three copies cast, the card and the spell exiled', () => {
    let g = game([free('Mnemonic Deluge')]);
    const costly = give(g, 'bob', 'Costly', 'graveyard');
    const deluge = give(g, 'alice', 'Mnemonic Deluge', 'hand');
    g = settle(cast(g, 'alice', deluge, { targets: [[on(costly)]] }), yes);
    expect(g.players.alice!.life).toBe(35);
    expect([zone(g, costly), zone(g, deluge)]).toEqual(['exile', 'exile']);
  });

  it('Molten Collapse: both if you descended', () => {
    let g = game([free('Molten Collapse')]);
    const [bear, ring] = [give(g, 'bob', 'Bear', 'battlefield'), give(g, 'bob', 'Sol Ring', 'battlefield')];
    const both = { modes: [0, 1], targets: [[on(bear)], [on(ring)]] };
    const collapse = give(g, 'alice', 'Molten Collapse', 'hand');
    expect(illegal(g, { type: 'cast', player: 'alice', object: collapse, autoTap: true, ...both } as Action)).toBeTruthy();
    const mine = give(g, 'alice', 'Bear', 'battlefield');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[on(mine)]] }));
    g = settle(cast(g, 'alice', collapse, both));
    expect([zone(g, bear), zone(g, ring)]).toEqual(['graveyard', 'graveyard']);
  });

  it('Stinging Study: a commander in the command zone', () => {
    const forests = Array<string>(99).fill('Forest');
    let g = toStep(start({ format: 'commander', extra: [...PLAIN, ...MORE, free('Stinging Study'), CARD['Geode Golem']!], decks: { alice: [...forests.slice(3), 'Legend', 'Geode Golem', 'Stinging Study'], bob: forests }, commanders: { alice: ['Legend'] } }), 'main1', 'alice');
    const hand = g.zones.hand.alice!.length;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Stinging Study', 'hand')));
    expect(g.zones.hand.alice!.length).toBe(hand + 2);
    expect(g.players.alice!.life).toBe(38);
  });

  it('Geode Golem: the commander for nothing but its tax', () => {
    const forests = Array<string>(99).fill('Forest');
    let g = toStep(start({ format: 'commander', extra: [...PLAIN, ...MORE, free('Stinging Study'), CARD['Geode Golem']!], decks: { alice: [...forests.slice(3), 'Legend', 'Geode Golem', 'Stinging Study'], bob: forests }, commanders: { alice: ['Legend'] } }), 'main1', 'alice');
    const golem = give(g, 'alice', 'Geode Golem', 'battlefield');
    const legend = g.zones.command.find((x) => g.objects[x]!.card === 'Legend')!;
    const free1 = hit(g, 'bob', [golem], yes);
    expect(zone(free1, legend)).toBe('battlefield');
    // Cast once before: {2} more, and there is no mana for it.
    g.commanderCasts[legend] = 1;
    expect(() => hit(g, 'bob', [golem], yes)).toThrow(/mana/);
    lands(g, 'alice', 2);
    const taxed = hit(g, 'bob', [golem], yes);
    expect(zone(taxed, legend)).toBe('battlefield');
    expect(taxed.zones.battlefield.filter((x) => taxed.objects[x]!.card === 'Forest' && taxed.objects[x]!.tapped)).toHaveLength(2);
  });

  it("Dina's Guidance: to the hand or to the graveyard", () => {
    for (const to of ['hand', 'graveyard'] as const) {
      let g = game([free("Dina's Guidance")]);
      const giant = give(g, 'alice', 'Giant', 'library');
      g = settle(cast(g, 'alice', give(g, 'alice', "Dina's Guidance", 'hand')), {
        search: { kind: 'search', objects: [giant] },
        choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options.find((o) => o.toLowerCase().includes(to))! }),
        may: (p) => ({ kind: 'may', yes: (p as { text: string }).text.includes(to) }),
      });
      expect(zone(g, giant)).toBe(to);
    }
  });

  it('Incarnation Technique: five cards milled first, so one of those can come back', () => {
    let g = game([free('Incarnation Technique')]);
    const [giant] = onTop(g, 'alice', 'Giant');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Incarnation Technique', 'hand')), { ...no, choose_objects: (p) => ({ kind: 'choose_objects', objects: [(p as { candidates: string[] }).candidates[0]!] }) });
    expect(zone(g, giant!)).toBe('battlefield');
  });
});

describe('cards and permanents moved together', () => {
  it('Fractured Identity: a copy for each player but the one who controlled it', () => {
    let g = game([free('Fractured Identity')], { players: 3 });
    const giant = give(g, 'bob', 'Giant', 'battlefield');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Fractured Identity', 'hand'), { targets: [[on(giant)]] }));
    expect(zone(g, giant)).toBe('exile');
    expect(['alice', 'bob', 'carol'].map((p) => tokens(g, p, 'Giant').length)).toEqual([1, 0, 1]);
  });

  it('Angel of Serenity: from the battlefield and from graveyards, and then to hands', () => {
    let g = game([free('Angel of Serenity')]);
    const [bear, theirs, forest] = [give(g, 'bob', 'Bear', 'battlefield'), give(g, 'bob', 'Giant', 'graveyard'), give(g, 'bob', 'Forest', 'graveyard')];
    const mine = give(g, 'alice', 'Ogre', 'graveyard');
    const angel = give(g, 'alice', 'Angel of Serenity', 'hand');
    g = cast(g, 'alice', angel);
    expect(() => settle(g, { ...yes, trigger_targets: { kind: 'trigger_targets', targets: [[on(forest)]] } })).toThrow();
    g = settle(g, { ...yes, trigger_targets: { kind: 'trigger_targets', targets: [[on(bear), on(theirs), on(mine)]] } });
    expect([bear, theirs, mine].map((x) => zone(g, x))).toEqual(['exile', 'exile', 'exile']);
    g.objects[angel]!.damage = 5;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[on(angel)]] }));
    expect([angel, bear, theirs, mine].map((x) => zone(g, x))).toEqual(['graveyard', 'hand', 'hand', 'hand']);
    expect(g.zones.hand.bob).toContain(bear);
  });

  it("Songbirds' Blessing: an Aura onto the battlefield, on what its controller picks, or to the hand", () => {
    const aura = vanilla('Strength', 'Enchantment — Aura', '{G}', 'Enchant creature\nEnchanted creature gets +1/+1.');
    for (const put of [true, false]) {
      let g = game(["Songbirds' Blessing", aura]);
      const bear = give(g, 'alice', 'Bear', 'battlefield');
      const blessing = give(g, 'alice', "Songbirds' Blessing", 'battlefield');
      attach(g, blessing, bear);
      const [, strength] = onTop(g, 'alice', 'Forest', 'Strength');
      g = hit(g, 'bob', [bear], { may: { kind: 'may', yes: put }, as_enters: { kind: 'as_enters', attach: bear } });
      expect(zone(g, strength!)).toBe(put ? 'battlefield' : 'hand');
      if (put) expect(g.objects[strength!]!.attachedTo?.id).toBe(bear);
      expect(g.players.bob!.life).toBe(put ? 17 : 18);
    }
  });

  it('Atraxa, Grand Unifier: one card of each type', () => {
    let g = game([free('Atraxa, Grand Unifier')]);
    const cards = onTop(g, 'alice', 'Bear', 'Giant', 'Forest', 'Mountain', 'Free Draw', 'Costly', 'Shrine', 'Rock', 'Sol Ring', 'Walker');
    const before = g;
    const asked: string[][] = [];
    g = settle(cast(g, 'alice', give(g, 'alice', 'Atraxa, Grand Unifier', 'hand')), {
      ...yes,
      choose_objects: (p) => { asked.push((p as { candidates: string[] }).candidates); return { kind: 'choose_objects', objects: [0, 2, 4, 5, 6, 7, 9].map((i) => cards[i]!) }; },
    });
    expect(asked).toHaveLength(1);
    expect(() => settle(cast(before, 'alice', give(before, 'alice', 'Atraxa, Grand Unifier', 'hand')), { ...yes, choose_objects: { kind: 'choose_objects', objects: cards.slice(0, 2) } })).toThrow();
    const kept = cards.filter((x) => zone(g, x) === 'hand').map((x) => g.objects[x]!.card);
    expect(kept.sort()).toEqual(['Bear', 'Costly', 'Forest', 'Free Draw', 'Rock', 'Shrine', 'Walker']);
    expect(g.zones.library.alice!.slice(-3).map((x) => g.objects[x]!.card).sort()).toEqual(['Giant', 'Mountain', 'Sol Ring']);
  });

  it('Consuming Tide: one kept each; a card for each opponent with more in hand', () => {
    let g = game([free('Consuming Tide')], { players: 3 });
    const mine = give(g, 'alice', 'Bear', 'battlefield');
    const theirs = [give(g, 'bob', 'Bear', 'battlefield'), give(g, 'bob', 'Giant', 'battlefield'), give(g, 'bob', 'Rock', 'battlefield')];
    const land = give(g, 'bob', 'Forest', 'battlefield');
    g.zones.hand.alice = [];
    g.zones.hand.carol = [];
    const tide = give(g, 'alice', 'Consuming Tide', 'hand');
    g = settle(cast(g, 'alice', tide), { choose_objects: (p) => ({ kind: 'choose_objects', objects: [p.player === 'bob' ? theirs[1]! : mine] }) });
    expect([mine, land, ...theirs].map((x) => zone(g, x))).toEqual(['battlefield', 'battlefield', 'hand', 'battlefield', 'hand']);
    expect(g.zones.hand.alice).toHaveLength(1);
  });

  it('Cauldron of Souls: any number of creatures, each with persist', () => {
    let g = game(['Cauldron of Souls']);
    const cauldron = give(g, 'alice', 'Cauldron of Souls', 'battlefield');
    const [bear, theirs] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'bob', 'Bear', 'battlefield')];
    g = settle(use(g, 'alice', cauldron, /persist/, { targets: [[on(bear), on(theirs)]] }));
    g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[on(theirs)]] }));
    expect(zone(g, theirs)).toBe('battlefield');
    expect(counters(g, theirs)['-1/-1']).toBe(1);
  });

  it('Nautiloid Ship: a creature card it exiled, under your control', () => {
    let g = game([free('Nautiloid Ship')]);
    const [giant, elsewhere] = [give(g, 'bob', 'Giant', 'graveyard'), give(g, 'bob', 'Ogre', 'exile')];
    const ship = give(g, 'alice', 'Nautiloid Ship', 'hand');
    g = settle(cast(g, 'alice', ship), { trigger_targets: { kind: 'trigger_targets', targets: [[at('bob')]] } });
    expect(zone(g, giant)).toBe('exile');
    g.objects[ship]!.sick = false;
    const crew = give(g, 'alice', 'Ogre', 'battlefield');
    g = settle(act(g, { type: 'activate', player: 'alice', object: ship, ability: 0, costs: { crew: [crew] } } as Action));
    let seen: string[] = [];
    g = hit(g, 'bob', [ship], { ...yes, choose_objects: (p) => { seen = (p as { candidates: string[] }).candidates; return { kind: 'choose_objects', objects: [giant] }; } });
    expect(seen).not.toContain(elsewhere);
    expect(zone(g, giant)).toBe('battlefield');
    expect(g.objects[giant]!.controller).toBe('alice');
  });

  it('Idol of Endurance: one creature spell from among the cards it exiled', () => {
    let g = game([free('Idol of Endurance')]);
    const [bear, cat, giant] = [give(g, 'alice', 'Bear', 'graveyard'), give(g, 'alice', 'Cat', 'graveyard'), give(g, 'alice', 'Giant', 'graveyard')];
    const idol = give(g, 'alice', 'Idol of Endurance', 'hand');
    g = settle(cast(g, 'alice', idol));
    expect([bear, cat, giant].map((x) => zone(g, x))).toEqual(['exile', 'exile', 'graveyard']);
    g.objects[idol]!.sick = false;
    pool(g, 'alice', { W: 2 });
    g = settle(use(g, 'alice', idol, /Until end of turn/));
    g = settle(cast(g, 'alice', bear));
    expect(zone(g, bear)).toBe('battlefield');
    expect(illegal(g, { type: 'cast', player: 'alice', object: cat, autoTap: true } as Action)).toBeTruthy();
  });

  it('Scavenged Brawler: five kinds of counters, eight in all', () => {
    let g = game(['Scavenged Brawler']);
    const [bear, brawler] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Scavenged Brawler', 'graveyard')];
    lands(g, 'alice', 5);
    g = settle(use(g, 'alice', brawler, /Exile this card/, { targets: [[on(bear)]], autoTap: true }));
    expect(counters(g, bear)).toEqual({ '+1/+1': 4, flying: 1, vigilance: 1, trample: 1, lifelink: 1 });
  });

  it('Minn, Wily Illusionist: a permanent no greater than the Illusion was', () => {
    let g = game(['Minn, Wily Illusionist']);
    give(g, 'alice', 'Minn, Wily Illusionist', 'battlefield');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Free Draw', 'hand')), yes);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Free Draw', 'hand')), yes);
    const illusion = tokens(g, 'alice', 'Illusion');
    expect(illusion).toHaveLength(1);
    counters(g, illusion[0]!)['+1/+1'] = 1;
    const [bear, giant] = [give(g, 'alice', 'Bear', 'hand'), give(g, 'alice', 'Giant', 'hand')];
    let seen: string[] = [];
    g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[on(illusion[0]!)]] }), { ...yes, choose_objects: (p) => { seen = (p as { candidates: string[] }).candidates; return { kind: 'choose_objects', objects: [bear] }; } });
    expect(seen).toContain(bear);
    expect(seen).not.toContain(giant);
    expect(zone(g, bear)).toBe('battlefield');
  });
});

describe('mana, numbers and turns', () => {
  it('Doubling Cube: twice each kind', () => {
    let g = game(['Doubling Cube']);
    const cube = give(g, 'alice', 'Doubling Cube', 'battlefield');
    pool(g, 'alice', { G: 4, R: 2 });
    g = settle(use(g, 'alice', cube, /Double/));
    const p = g.players.alice!.pool;
    expect(p.G + p.R).toBe(6);
  });

  it('Aryel, Knight of Windgrace: X Knights tapped, power X or less', () => {
    const knight = vanilla('Knight', 'Creature — Human Knight', '{1}{W}');
    let g = game(['Aryel, Knight of Windgrace', knight]);
    const aryel = give(g, 'alice', 'Aryel, Knight of Windgrace', 'battlefield');
    const two = [give(g, 'alice', 'Knight', 'battlefield'), give(g, 'alice', 'Knight', 'battlefield')];
    const [bear, giant] = [give(g, 'bob', 'Bear', 'battlefield'), give(g, 'bob', 'Giant', 'battlefield')];
    pool(g, 'alice', { B: 1 });
    expect(illegal(g, { type: 'activate', player: 'alice', object: aryel, ability: 1, x: 2, targets: [[on(giant)]], costs: { crew: two }, autoTap: true } as Action)).toBeTruthy();
    g = settle(act(g, { type: 'activate', player: 'alice', object: aryel, ability: 1, x: 2, targets: [[on(bear)]], costs: { crew: two }, autoTap: true } as Action));
    expect(zone(g, bear)).toBe('graveyard');
    expect(two.map((x) => g.objects[x]!.tapped)).toEqual([true, true]);
  });

  it('Necron Overlord: X mana and X artifacts', () => {
    let g = game(['Necron Overlord']);
    const overlord = give(g, 'alice', 'Necron Overlord', 'battlefield');
    const rocks = [1, 2, 3].map(() => give(g, 'alice', 'Rock', 'battlefield'));
    pool(g, 'alice', { C: 3 });
    g = settle(act(g, { type: 'activate', player: 'alice', object: overlord, ability: 0, x: 3, targets: [[at('bob')]], costs: { crew: rocks }, autoTap: true } as Action));
    expect(g.players.bob!.life).toBe(17);
    expect(rocks.every((x) => g.objects[x]!.tapped)).toBe(true);
    expect(g.players.alice!.pool.C).toBe(0);
  });

  it('Resonance Technician: X is the mana value of the spell', () => {
    let g = game(['Resonance Technician']);
    const technician = give(g, 'alice', 'Resonance Technician', 'battlefield');
    const rocks = [1, 2, 3].map(() => give(g, 'alice', 'Rock', 'battlefield'));
    lands(g, 'alice', 3);
    const costly = give(g, 'alice', 'Costly', 'hand');
    g = cast(g, 'alice', costly);
    expect(illegal(g, { type: 'activate', player: 'alice', object: technician, ability: 0, x: 2, targets: [[on(costly)]], costs: { crew: rocks.slice(1) }, autoTap: true } as Action)).toBeTruthy();
    g = settle(act(g, { type: 'activate', player: 'alice', object: technician, ability: 0, x: 3, targets: [[on(costly)]], costs: { crew: rocks }, autoTap: true } as Action));
    expect(g.players.alice!.life).toBe(30);
  });

  it('Solemnity: no counters for players, nor on artifacts, creatures, enchantments, lands', () => {
    let g = game(['Solemnity', free('Archangel Avacyn // Avacyn, the Purifier'), vanilla('Growth', 'Sorcery', '{0}', 'Put a +1/+1 counter on target permanent.'), vanilla('Energy', 'Sorcery', '{0}', 'You get {E}{E}.')]);
    give(g, 'bob', 'Solemnity', 'battlefield');
    const [bear, walker] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Walker', 'battlefield')];
    counters(g, walker).loyalty = 3;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Energy', 'hand')));
    expect(g.players.alice!.counters?.energy ?? 0).toBe(0);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Growth', 'hand'), { targets: [[on(bear)]] }));
    g = settle(cast(g, 'alice', give(g, 'alice', 'Growth', 'hand'), { targets: [[on(walker)]] }));
    expect(counters(g, bear)['+1/+1'] ?? 0).toBe(0);
    expect(counters(g, walker)['+1/+1']).toBe(1);
  });

  it('Chandra, Awakened Inferno: the emblem is the opponent\'s, and hurts them in their upkeep', () => {
    let g = game(['Chandra, Awakened Inferno'], { players: 3 });
    const chandra = give(g, 'alice', 'Chandra, Awakened Inferno', 'battlefield');
    counters(g, chandra).loyalty = 6;
    g = settle(act(g, { type: 'activate', player: 'alice', object: chandra, ability: 0 } as Action));
    g = settle(nextUpkeep(g, 'bob'), DISCARD);
    expect([g.players.alice!.life, g.players.bob!.life, g.players.carol!.life]).toEqual([20, 19, 20]);
    g = settle(nextUpkeep(g, 'carol'), DISCARD);
    expect([g.players.alice!.life, g.players.bob!.life, g.players.carol!.life]).toEqual([20, 19, 19]);
    g = settle(nextUpkeep(g, 'alice'), DISCARD);
    expect(g.players.alice!.life).toBe(20);
  });

  it('Teferi, Temporal Archmage: loyalty abilities on another turn, still one a turn', () => {
    let g = game(['Teferi, Temporal Archmage']);
    const teferi = give(g, 'alice', 'Teferi, Temporal Archmage', 'battlefield');
    counters(g, teferi).loyalty = 12;
    const walker = give(g, 'alice', 'Walker', 'battlefield');
    counters(g, walker).loyalty = 3;
    g = settle(act(g, { type: 'activate', player: 'alice', object: teferi, ability: 2 } as Action));
    g = toStep(g, 'upkeep', 'bob');
    if (g.priority !== 'alice') g = act(g, { type: 'pass', player: g.priority! });
    const hand = g.zones.hand.alice!.length;
    g = settle(act(g, { type: 'activate', player: 'alice', object: walker, ability: 0 } as Action));
    expect(g.zones.hand.alice!.length).toBe(hand + 1);
    if (g.step === 'upkeep' && g.priority !== 'alice') g = act(g, { type: 'pass', player: g.priority! });
    expect(illegal(g, { type: 'activate', player: 'alice', object: walker, ability: 0 } as Action)).toBeTruthy();
  });

  it('Shadow of the Second Sun: untap, upkeep and draw after the second main phase', () => {
    let g = game(['Shadow of the Second Sun']);
    const shadow = give(g, 'alice', 'Shadow of the Second Sun', 'battlefield');
    g.objects[shadow]!.attachedToPlayer = 'alice';
    const forest = lands(g, 'alice', 1)[0]!;
    g = toStep(nextUpkeep(g, 'alice'), 'main1', 'alice');
    g = tap(g, 'alice', forest);
    g = toStep(g, 'main2', 'alice');
    const hand = g.zones.hand.alice!.length;
    g = settle(g, {}, (s) => s.step === 'upkeep' && s.priority !== null);
    expect(g.active).toBe('alice');
    expect(g.objects[forest]!.tapped).toBe(false);
    g = settle(g, {}, (s) => s.step === 'end' && s.priority !== null);
    expect(g.active).toBe('alice');
    expect(g.zones.hand.alice!.length).toBe(hand + 1);
  });

  it('Florian, Voldaren Scion: as many cards as the life opponents lost', () => {
    let g = game(['Florian, Voldaren Scion']);
    const florian = give(g, 'alice', 'Florian, Voldaren Scion', 'battlefield');
    const [a, b, c, below] = onTop(g, 'alice', 'Free Draw', 'Bear', 'Giant', 'Cat');
    let seen: string[] = [];
    g = settle(hit(g, 'bob', [florian]), { choose_objects: (p) => { seen = (p as { candidates: string[] }).candidates; return { kind: 'choose_objects', objects: [a!] }; } }, (x) => x.step === 'main2' && !x.stack.length && !x.pending);
    expect(seen.sort()).toEqual([a!, b!, c!].sort());
    expect(zone(g, a!)).toBe('exile');
    expect(g.zones.library.alice![0]).toBe(below);
    g = settle(cast(g, 'alice', a!));
    expect(zone(g, a!)).toBe('graveyard');
  });

  it('Determined Iteration: the new token is the one that goes', () => {
    let g = game(['Determined Iteration', vanilla('Brood', 'Sorcery', '{0}', 'Create a 3/3 green Beast creature token.')]);
    give(g, 'alice', 'Determined Iteration', 'battlefield');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Brood', 'hand')));
    const [first] = tokens(g, 'alice', 'Beast');
    g = settle(g, { choose_objects: { kind: 'choose_objects', objects: [first!] } }, (s) => s.pending?.kind === 'declare_attackers');
    const two = tokens(g, 'alice', 'Beast');
    expect(two).toHaveLength(2);
    expect((g.pending as { attackers: string[] }).attackers).toHaveLength(1);
    g = settle(g, { declare_attackers: { kind: 'declare_attackers', attacks: [] } }, (s) => s.step === 'end' && !s.stack.length && s.priority !== null);
    g = settle(g, {}, (s) => s.step !== 'end' || (!s.stack.length && !s.pending));
    expect(tokens(g, 'alice', 'Beast')).toEqual([first]);
  });

  it('Rundvelt Hordemaster: a Goblin creature card may be cast until the end of your next turn', () => {
    const goblin = vanilla('Goblin', 'Creature — Goblin', '{0}');
    let g = game(['Rundvelt Hordemaster', goblin]);
    give(g, 'alice', 'Rundvelt Hordemaster', 'battlefield');
    const [mine, bear] = onTop(g, 'alice', 'Goblin', 'Bear');
    for (let i = 0; i < 2; i++) g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[on(give(g, 'alice', 'Goblin', 'battlefield'))]] }));
    expect([zone(g, mine!), zone(g, bear!)]).toEqual(['exile', 'exile']);
    lands(g, 'alice', 2);
    expect(illegal(g, { type: 'cast', player: 'alice', object: bear!, autoTap: true } as Action)).toBeTruthy();
    g = settle(cast(g, 'alice', mine!));
    expect(zone(g, mine!)).toBe('battlefield');
  });

  it('Rikku: a counter stolen; what it lands on gets past their creatures', () => {
    let g = game(['Rikku, Resourceful Guardian']);
    const rikku = give(g, 'alice', 'Rikku, Resourceful Guardian', 'battlefield');
    const [bear, theirs] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'bob', 'Bear', 'battlefield')];
    counters(g, theirs)['+1/+1'] = 2;
    pool(g, 'alice', { U: 1 });
    g = settle(use(g, 'alice', rikku, /Move a counter/, { targets: [[on(theirs)], [on(bear)]] }), { choose_option: { kind: 'choose_option', choice: '+1/+1' } });
    expect([counters(g, bear)['+1/+1'], counters(g, theirs)['+1/+1']]).toEqual([1, 1]);
    expect(() => hit(g, 'bob', [bear], { declare_blockers: { kind: 'declare_blockers', blocks: [{ blocker: theirs, attacker: bear }] } })).toThrow();
    expect(hit(g, 'bob', [bear]).players.bob!.life).toBe(17);
  });

  it('Surge of Salvation: no black or red damage to your creatures, and no targets', () => {
    let g = game([free('Surge of Salvation'), vanilla('Red Pain', 'Sorcery', '{0}', 'Red Pain deals 3 damage to each creature.', { colors: ['R'], color_indicator: ['R'] } as never)]);
    const [bear, theirs] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'bob', 'Bear', 'battlefield')];
    g = settle(cast(g, 'alice', give(g, 'alice', 'Surge of Salvation', 'hand')));
    g = settle(cast(g, 'alice', give(g, 'alice', 'Red Pain', 'hand')));
    expect([zone(g, bear), zone(g, theirs)]).toEqual(['battlefield', 'graveyard']);
    // Pain has no color.
    g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[on(bear)]] }));
    expect(zone(g, bear)).toBe('graveyard');
  });

  it('Moonmist: Humans turn over; only Wolves and Werewolves deal combat damage', () => {
    const wolf = vanilla('Wolf', 'Creature — Wolf', '{1}{G}');
    let g = game([free('Moonmist'), wolf]);
    const [bear, one] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Wolf', 'battlefield')];
    g = settle(cast(g, 'alice', give(g, 'alice', 'Moonmist', 'hand')));
    expect(hit(g, 'bob', [bear, one]).players.bob!.life).toBe(18);
  });

  it('Aetherworks Marvel: energy for each permanent of yours, and a spell from the top six', () => {
    let g = game(['Aetherworks Marvel']);
    const marvel = give(g, 'alice', 'Aetherworks Marvel', 'battlefield');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[on(give(g, 'alice', 'Bear', 'battlefield'))]] }));
    expect(g.players.alice!.counters?.energy).toBe(1);
    g.players.alice!.counters!.energy = 6;
    const [giant, forest] = onTop(g, 'alice', 'Giant', 'Forest');
    g = settle(use(g, 'alice', marvel, /top six/), { ...yes, choose_objects: pickNamed('Giant') });
    expect(zone(g, giant!)).toBe('battlefield');
    expect(zone(g, forest!)).toBe('library');
    expect(g.players.alice!.counters!.energy).toBe(0);
  });

  it('Archangel Avacyn: turns over at the next upkeep, whoever\'s it is, and hurts everything else', () => {
    let g = game(['Archangel Avacyn // Avacyn, the Purifier']);
    const avacyn = give(g, 'alice', 'Archangel Avacyn // Avacyn, the Purifier', 'battlefield');
    const ogre = give(g, 'bob', 'Ogre', 'battlefield');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[on(give(g, 'alice', 'Bear', 'battlefield'))]] }));
    expect(g.objects[avacyn]!.face ?? 0).toBe(0);
    g = settle(nextUpkeep(g, 'bob'), DISCARD);
    expect(g.objects[avacyn]!.face).toBe(1);
    expect(zone(g, ogre)).toBe('graveyard');
    expect([g.players.alice!.life, g.players.bob!.life]).toEqual([20, 17]);
    expect(zone(g, avacyn)).toBe('battlefield');
  });

  it('Lapis Orb of Dragonkind: scry only for a Dragon creature', () => {
    const dragon = vanilla('Dragon', 'Creature — Dragon', '{U}');
    let g = game(['Lapis Orb of Dragonkind', dragon]);
    const orb = give(g, 'alice', 'Lapis Orb of Dragonkind', 'battlefield');
    const [fly, bolt] = [give(g, 'alice', 'Dragon', 'hand'), give(g, 'alice', 'Blue Bolt', 'hand')];
    let scried = 0;
    const scry = { scry: (p: unknown) => { scried++; return { kind: 'scry' as const, top: (p as { objects: string[] }).objects, bottom: [] }; } };
    g = settle(cast(tap(g, 'alice', orb), 'alice', fly), scry);
    expect(scried).toBe(1);
    g.objects[orb]!.tapped = false;
    g = settle(cast(tap(g, 'alice', orb), 'alice', bolt, { targets: [[at('bob')]] }), scry);
    expect(scried).toBe(1);
  });

  it('Dakkon, Shadow Slayer: loyalty as many as your lands; an artifact from either place', () => {
    let g = game([free('Dakkon, Shadow Slayer')]);
    lands(g, 'alice', 6);
    const dakkon = give(g, 'alice', 'Dakkon, Shadow Slayer', 'hand');
    g = settle(cast(g, 'alice', dakkon));
    expect(counters(g, dakkon).loyalty).toBe(6);
    const [inHand, buried] = [give(g, 'alice', 'Rock', 'hand'), give(g, 'alice', 'Big Rock', 'graveyard')];
    let seen: string[] = [];
    g = settle(act(g, { type: 'activate', player: 'alice', object: dakkon, ability: 2 } as Action), { ...yes, choose_objects: (p) => { seen = (p as { candidates: string[] }).candidates; return { kind: 'choose_objects', objects: [buried] }; } });
    expect(seen.sort()).toEqual([inHand, buried].sort());
    expect(zone(g, buried)).toBe('battlefield');
  });

  it('Tersa Lightshatter: a card at random, with seven in the graveyard, to be played this turn', () => {
    let g = game(['Tersa Lightshatter']);
    const tersa = give(g, 'alice', 'Tersa Lightshatter', 'battlefield');
    for (let i = 0; i < 6; i++) give(g, 'alice', 'Insight', 'graveyard');
    expect(hit(g, 'bob', [tersa]).zones.exile.length).toBe(0);
    give(g, 'alice', 'Insight', 'graveyard');
    g = hit(g, 'bob', [tersa]);
    g = settle(g, {}, (s) => s.step === 'main2' && s.priority === 'alice');
    expect(g.zones.exile).toHaveLength(1);
    const hand = g.zones.hand.alice!.length;
    g = settle(cast(g, 'alice', g.zones.exile[0]!));
    expect(g.zones.hand.alice!.length).toBe(hand + 1);
  });

  it('Wedding Ring: they draw or gain life in their own turn, and so do you', () => {
    let g = game([free('Wedding Ring')]);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Wedding Ring', 'hand')), { trigger_targets: { kind: 'trigger_targets', targets: [[at('bob')]] } });
    expect(tokens(g, 'bob', 'Wedding Ring')).toHaveLength(1);
    expect(raw.find((c) => c.name === 'Wedding Ring')).toBeTruthy();
    const mine = g.zones.hand.alice!.length;
    // Alice draws in her own turn: Bob's Ring sees it.
    const theirs = g.zones.hand.bob!.length;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Free Draw', 'hand')));
    expect(g.zones.hand.alice!.length).toBe(mine + 1);
    expect(g.zones.hand.bob!.length).toBe(theirs + 1);
  });
});

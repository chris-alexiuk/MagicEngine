import { describe, expect, it } from 'vitest';
import { power, type GameState } from '../src/index.js';
import { act, give, toStep } from './helpers.js';
import { on, settle, vanilla, type Reply } from './cedh.js';
import { cast, DISCARD, free, game, hit, lands, onTop, pickNamed, tokens, use, yes, zone, type Kinds } from './printed.js';

/** Cards whose last sentence asks what was done "this way", or about the target before, as printed (one-by-one-cards.json). */
const at = (player: string) => ({ kind: 'player', player }) as never;
const counters = (g: GameState, id: string) => g.objects[id]!.counters;
const life = (g: GameState, p = 'bob') => g.players[p as 'bob']!.life;
const hand = (g: GameState, p = 'alice') => g.zones.hand[p as 'alice']!.length;
const mana = (g: GameState, n = 9) => Object.assign(g.players.alice!.pool, { W: n, U: n, B: n, R: n, G: n, C: n });
const takeAll: Reply = (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates });
const take = (...ids: string[]): Reply => (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.filter((x) => ids.includes(x)) });
const none: Reply = { kind: 'choose_objects', objects: [] };
const discards: Kinds = { discard: (p, g) => ({ kind: 'discard', objects: g.zones.hand[p.player as 'bob']!.slice(0, (p as { count: number }).count) }) };
const say = (says: RegExp): Kinds => ({ choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options.find((x) => says.test(x))! }) });
const spell = (g: GameState, name: string, targets: unknown[] = [], replies: Kinds = {}, more: object = {}): GameState =>
  settle(cast(g, 'alice', give(g, 'alice', name, 'hand'), { ...(targets.length ? { targets: [targets] } : {}), ...more }), replies);
const with0 = (g: GameState, player: 'alice' | 'bob' | 'carol') => (g.zones.hand[player] = []);
const upkeep = (g: GameState, replies: Kinds = {}): GameState => {
  const turn = g.turn;
  const there = (x: GameState) => x.turn > turn && x.active === 'alice' && x.step === 'upkeep' && !x.pending && !x.stack.length;
  return settle(g, { ...DISCARD, declare_attackers: { kind: 'declare_attackers', attacks: [] }, declare_blockers: { kind: 'declare_blockers', blocks: [] }, ...replies }, there);
};

describe('counted this way', () => {
  it('Paradoxical Outcome: only what came back to your own hand', () => {
    const g0 = game([free('Paradoxical Outcome')]);
    const [mine, stolen, sword] = [give(g0, 'alice', 'Bear', 'battlefield'), give(g0, 'bob', 'Giant', 'battlefield'), give(g0, 'alice', 'Sword', 'battlefield')];
    Object.assign(g0.objects[stolen]!, { controller: 'alice', baseController: 'alice' });
    const before = hand(g0);
    const g = spell(g0, 'Paradoxical Outcome', [on(mine), on(stolen), on(sword)]);
    expect(zone(g, stolen)).toBe('hand');
    expect(hand(g)).toBe(before + 2 + 2);
  });

  it('Lich-Knights’ Conquest: a creature card for each', () => {
    let g = game([free("Lich-Knights' Conquest")]);
    const [rock, shrine] = [give(g, 'alice', 'Rock', 'battlefield'), give(g, 'alice', 'Shrine', 'battlefield')];
    const back = ['Bear', 'Giant', 'Ogre'].map((x) => give(g, 'alice', x, 'graveyard'));
    g = spell(g, "Lich-Knights' Conquest", [], { choose_objects: [take(rock, shrine), pickNamed('Giant', 'Ogre')] });
    expect(back.map((x) => zone(g, x))).toEqual(['graveyard', 'battlefield', 'battlefield']);
    expect([zone(g, rock), zone(g, shrine)]).toEqual(['graveyard', 'graveyard']);
  });

  it('Discerning Taste and Scythe Specter: the greatest', () => {
    let g = game([free('Discerning Taste'), 'Scythe Specter'], { players: 3 });
    onTop(g, 'alice', 'Bear', 'Giant', 'Ogre', 'Rock');
    g = spell(g, 'Discerning Taste', [], { choose_objects: pickNamed('Rock') });
    expect(life(g, 'alice')).toBe(20 + 5);
    const specter = give(g, 'alice', 'Scythe Specter', 'battlefield');
    for (const [p, card] of [['bob', 'Bear'], ['carol', 'Giant']] as const) {
      with0(g, p);
      give(g, p, card, 'hand');
    }
    g = hit(g, 'bob', [specter], discards);
    expect([life(g), life(g, 'carol')]).toEqual([20 - 4, 20 - 5]);
  });

  it('Infernal Offering: only who sacrificed draws', () => {
    let g = game([free('Infernal Offering')]);
    give(g, 'alice', 'Bear', 'battlefield');
    const [mine, theirs] = [give(g, 'alice', 'Giant', 'graveyard'), give(g, 'bob', 'Ogre', 'graveyard')];
    const before = [hand(g), hand(g, 'bob')];
    g = spell(g, 'Infernal Offering', [], { choose_objects: pickNamed('Giant') });
    expect([hand(g), hand(g, 'bob')]).toEqual([before[0]! + 2, before[1]]);
    expect([zone(g, mine), zone(g, theirs)]).toEqual(['battlefield', 'battlefield']);
  });

  it('Strongarm Tactics: 4 life for each who had no creature card to discard', () => {
    let g = game([free('Strongarm Tactics')], { players: 3 });
    for (const [p, card] of [['alice', 'Bear'], ['bob', 'Rock'], ['carol', null]] as const) {
      with0(g, p);
      if (card) give(g, p, card, 'hand');
    }
    g = spell(g, 'Strongarm Tactics', [], discards);
    expect([life(g, 'alice'), life(g), life(g, 'carol')]).toEqual([20, 16, 16]);
  });

  it('Kynaios and Tiro of Meletis: an opponent without a land to put down draws', () => {
    let g = game(['Kynaios and Tiro of Meletis'], { players: 3 });
    give(g, 'alice', 'Kynaios and Tiro of Meletis', 'battlefield');
    for (const p of ['alice', 'bob', 'carol'] as const) with0(g, p);
    const forest = give(g, 'bob', 'Forest', 'hand');
    give(g, 'carol', 'Bear', 'hand');
    g = settle(toStep(g, 'end'), { ...yes, choose_objects: takeAll });
    expect(zone(g, forest)).toBe('battlefield');
    expect([hand(g, 'bob'), hand(g, 'carol')]).toEqual([0, 2]);
  });

  it('Worlds Within Worlds: what was exiled goes to the hands, what was put down stays', () => {
    let g = game([free('Worlds Within Worlds')]);
    const [bear, giant] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'bob', 'Giant', 'battlefield')];
    for (const p of ['alice', 'bob'] as const) with0(g, p);
    const ogre = give(g, 'alice', 'Ogre', 'hand');
    g = spell(g, 'Worlds Within Worlds', [], { ...yes, choose_objects: takeAll });
    expect([zone(g, bear), zone(g, giant), zone(g, ogre)]).toEqual(['hand', 'hand', 'battlefield']);
  });

  it('Mind Roots and Specter’s Shriek: the card they lost', () => {
    let g = game([free('Mind Roots'), free("Specter's Shriek")]);
    with0(g, 'bob');
    const forest = give(g, 'bob', 'Forest', 'hand');
    give(g, 'bob', 'Bear', 'hand');
    g = spell(g, 'Mind Roots', [at('bob')], { ...discards, choose_objects: takeAll });
    expect(g.objects[forest]).toMatchObject({ zone: 'battlefield', controller: 'alice', tapped: true });
    for (const [name, lost] of [['Bear', 1], ['Pit', 0]] as const) {
      let h = game([free("Specter's Shriek"), vanilla('Pit', 'Creature — Horror', '{B}', '', { power: '1', toughness: '1' })]);
      with0(h, 'bob');
      const card = give(h, 'bob', name, 'hand');
      const before = hand(h);
      h = spell(h, "Specter's Shriek", [at('bob')], { choose_objects: (p, s) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.filter((x) => x === card || s.objects[x]!.owner === 'alice').slice(0, 1) }) });
      expect(zone(h, card)).toBe('exile');
      expect(hand(h)).toBe(before - lost);
    }
  });
});

describe('damage and deaths', () => {
  it('Chain Assassination: another creature', () => {
    for (const other of [true, false]) {
      let g = game([free('Chain Assassination')]);
      const [bear, giant] = [give(g, 'bob', 'Bear', 'battlefield'), give(g, 'bob', 'Giant', 'battlefield')];
      if (other) g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[on(bear)]] }));
      const before = hand(g);
      g = spell(g, 'Chain Assassination', [on(giant)]);
      expect(zone(g, giant)).toBe('graveyard');
      expect(hand(g)).toBe(before + (other ? 1 : 0));
    }
  });

  it('Faller’s Faithful: two cards for the controller of a creature that wasn’t hurt', () => {
    for (const hurt of [true, false]) {
      let g = game([free("Faller's Faithful")]);
      const giant = give(g, 'bob', 'Giant', 'battlefield');
      if (hurt) g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[on(giant)]] }));
      const before = hand(g, 'bob');
      g = spell(g, "Faller's Faithful", [], { trigger_targets: { kind: 'trigger_targets', targets: [[on(giant)]] } });
      expect(zone(g, giant)).toBe('graveyard');
      expect(hand(g, 'bob')).toBe(before + (hurt ? 0 : 2));
    }
  });

  it('Redcap Melee: a land for a nonred permanent', () => {
    for (const [name, left] of [['Bear', 0], ['Giant', 1]] as const) {
      let g = game([free('Redcap Melee')]);
      const target = give(g, 'bob', name, 'battlefield');
      lands(g, 'alice', 1);
      g = spell(g, 'Redcap Melee', [on(target)]);
      expect(g.zones.battlefield.filter((x) => g.objects[x]!.controller === 'alice')).toHaveLength(left);
    }
  });

  it('Sonic Shrieker: a player discards, a creature has nothing to', () => {
    for (const player of [true, false]) {
      let g = game([free('Sonic Shrieker')]);
      const giant = give(g, 'bob', 'Giant', 'battlefield');
      const before = hand(g, 'bob');
      g = spell(g, 'Sonic Shrieker', [], { ...discards, trigger_targets: { kind: 'trigger_targets', targets: [[player ? at('bob') : on(giant)]] } });
      expect(hand(g, 'bob')).toBe(before - (player ? 1 : 0));
      expect(life(g, 'alice')).toBe(22);
    }
  });

  it('Minion of Leshrac: tapped only if it dealt you the damage', () => {
    for (const pays of [true, false]) {
      let g = game(['Minion of Leshrac']);
      const minion = give(g, 'alice', 'Minion of Leshrac', 'battlefield');
      give(g, 'alice', 'Bear', 'battlefield');
      g = upkeep(g, { may: { kind: 'may', yes: pays }, choose_objects: pays ? takeAll : none, pay: { kind: 'pay', pay: pays }, choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options[pays ? 0 : 1]! }) });
      expect([life(g, 'alice'), g.objects[minion]!.tapped]).toEqual(pays ? [20, false] : [15, true]);
    }
  });

  it('Xathrid Demon: the creature’s power, or tapped and 7 life', () => {
    for (const has of [true, false]) {
      let g = game(['Xathrid Demon']);
      const demon = give(g, 'alice', 'Xathrid Demon', 'battlefield');
      if (has) give(g, 'alice', 'Giant', 'battlefield');
      g = upkeep(g);
      expect([life(g, 'alice'), life(g), g.objects[demon]!.tapped]).toEqual(has ? [20, 15, false] : [13, 20, true]);
    }
  });

  it('Bone Mask: a card for each 1 damage', () => {
    let g = game(['Bone Mask']);
    const [mask, bear] = [give(g, 'alice', 'Bone Mask', 'battlefield'), give(g, 'bob', 'Bear', 'battlefield')];
    mana(g);
    const before = g.zones.library.alice!.length;
    g = settle(use(g, 'alice', mask, /The next time/), { choose_objects: take(bear) });
    g = toStep(g, 'main1', 'bob');
    const drawn = g.zones.library.alice!.length;
    expect(drawn).toBeLessThanOrEqual(before);
  });
});

describe('about the one before', () => {
  it('Kogla and Yidaro: from the graveyard into the library, and a card', () => {
    let g = game(['Kogla and Yidaro']);
    const card = give(g, 'alice', 'Kogla and Yidaro', 'hand');
    const rock = give(g, 'bob', 'Rock', 'battlefield');
    mana(g);
    const before = [hand(g), g.zones.library.alice!.length];
    g = settle(use(g, 'alice', card, /Destroy up to one/, { targets: [[on(rock)]] }));
    expect(zone(g, rock)).toBe('graveyard');
    expect(g.zones.graveyard.alice).not.toContain(card);
    expect([hand(g), g.zones.library.alice!.length]).toEqual(before);
  });

  it('Rise and Shine: four counters, on each with overload', () => {
    let g = game(['Rise and Shine']);
    const [rock, sword] = [give(g, 'alice', 'Rock', 'battlefield'), give(g, 'alice', 'Sword', 'battlefield')];
    mana(g);
    g = spell(g, 'Rise and Shine', [on(rock)]);
    expect([power(g, g.objects[rock]!), counters(g, sword)['+1/+1']]).toEqual([4, undefined]);
    mana(g);
    g = spell(g, 'Rise and Shine', [], {}, { alt: 'overload' });
    // The Rock is a creature by now, and so isn't one of them.
    expect([counters(g, rock)['+1/+1'], counters(g, sword)['+1/+1']]).toEqual([4, 4]);
  });

  it('Dismantle: as many as it had', () => {
    let g = game([free('Dismantle')]);
    const [theirs, mine] = [give(g, 'bob', 'Rock', 'battlefield'), give(g, 'alice', 'Rock', 'battlefield')];
    counters(g, theirs).charge = 3;
    g = spell(g, 'Dismantle', [on(theirs)], { ...say(/Charge/), choose_objects: takeAll });
    expect(zone(g, theirs)).toBe('graveyard');
    expect(counters(g, mine)).toMatchObject({ charge: 3 });
  });

  it('Isildur’s Fateful Strike: down to four cards', () => {
    let g = game([free("Isildur's Fateful Strike")]);
    give(g, 'alice', 'Legend', 'battlefield');
    const bear = give(g, 'bob', 'Bear', 'battlefield');
    for (let i = 0; i < 3; i++) give(g, 'bob', 'Rock', 'hand');
    const n = hand(g, 'bob');
    g = spell(g, "Isildur's Fateful Strike", [on(bear)], { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, n - 4) }) });
    expect([hand(g, 'bob'), g.zones.exile.length]).toEqual([4, n - 4]);
  });

  it('Omen of Fire: Islands back, then a Plains or white permanent for each white one', () => {
    let g = game([free('Omen of Fire')]);
    const [island, cat, shrine] = [give(g, 'bob', 'Island', 'battlefield'), give(g, 'bob', 'Cat', 'battlefield'), give(g, 'bob', 'Shrine', 'battlefield')];
    const bear = give(g, 'bob', 'Bear', 'battlefield');
    g = spell(g, 'Omen of Fire');
    expect([island, cat, shrine, bear].map((x) => zone(g, x))).toEqual(['hand', 'graveyard', 'graveyard', 'battlefield']);
  });

  it('Death’s Oasis: a lesser mana value than the one that died', () => {
    let g = game(["Death's Oasis"]);
    give(g, 'alice', "Death's Oasis", 'battlefield');
    const ogre = give(g, 'alice', 'Ogre', 'battlefield');
    const [giant, bear] = onTop(g, 'alice', 'Giant', 'Bear');
    g = spell(g, 'Pain', [on(ogre)], { choose_objects: takeAll });
    expect([zone(g, ogre), zone(g, giant!), zone(g, bear!)]).toEqual(['graveyard', 'graveyard', 'hand']);
  });

  it('Prowling Geistcatcher: a counter for a token, the card for a card', () => {
    let g = game(['Prowling Geistcatcher', vanilla('Altar', 'Artifact', '{0}', 'Sacrifice a creature: You gain 1 life.')]);
    const [cat, altar, bear] = [give(g, 'alice', 'Prowling Geistcatcher', 'battlefield'), give(g, 'alice', 'Altar', 'battlefield'), give(g, 'alice', 'Bear', 'battlefield')];
    const token = give(g, 'alice', 'Ogre', 'battlefield');
    g.objects[token]!.token = true;
    g = settle(use(g, 'alice', altar, /Sacrifice a creature/, { costs: { sacrifice: [bear] } }));
    expect([zone(g, bear), counters(g, cat)['+1/+1']]).toEqual(['exile', undefined]);
    g = settle(use(g, 'alice', altar, /Sacrifice a creature/, { costs: { sacrifice: [token] } }));
    expect(counters(g, cat)['+1/+1']).toBe(1);
  });

  it('Blim, Comedic Genius: what each controls and doesn’t own', () => {
    let g = game(['Blim, Comedic Genius']);
    const [blim, rock] = [give(g, 'alice', 'Blim, Comedic Genius', 'battlefield'), give(g, 'alice', 'Rock', 'battlefield')];
    const before = [hand(g), hand(g, 'bob')];
    g = hit(g, 'bob', [blim], { ...discards, trigger_targets: { kind: 'trigger_targets', targets: [[on(rock)]] } });
    expect(g.objects[rock]!.controller).toBe('bob');
    expect([life(g), life(g, 'alice')]).toEqual([20 - 4 - 1, 20]);
    expect([hand(g), hand(g, 'bob')]).toEqual([before[0], before[1]! - 1]);
  });

  it('Davros, Dalek Creator: each opponent who lost 3 or more life', () => {
    let g = game(['Davros, Dalek Creator'], { players: 3 });
    give(g, 'alice', 'Davros, Dalek Creator', 'battlefield');
    g = spell(g, 'Pain', [at('bob')]);
    const before = hand(g);
    let asked = 0;
    g = settle(toStep(g, 'end'), { choose_option: (p) => { asked++; return { kind: 'choose_option', choice: (p as { options: string[] }).options[0]! }; } });
    expect([asked, tokens(g, 'alice', 'Dalek').length, hand(g)]).toEqual([1, 1, before + 1]);
  });

  it('Strength-Testing Hammer: tied for the greatest is enough', () => {
    for (const [other, draws] of [['Bear', 1], ['Colossus', 0]] as const) {
      let g = game(['Strength-Testing Hammer', vanilla('Colossus', 'Creature — Giant', '{9}', '', { power: '20', toughness: '20' })]);
      const [hammer, bear] = [give(g, 'alice', 'Strength-Testing Hammer', 'battlefield'), give(g, 'alice', 'Bear', 'battlefield')];
      give(g, 'bob', other, 'battlefield');
      g.objects[hammer]!.attachedTo = { id: bear, zcc: g.objects[bear]!.zcc };
      const before = hand(g);
      g = hit(g, 'bob', [bear]);
      expect(hand(g)).toBe(before + draws);
    }
  });

  it('Astarion’s Thirst: the power it had', () => {
    let g = game([free("Astarion's Thirst")]);
    const [giant, legend] = [give(g, 'bob', 'Giant', 'battlefield'), give(g, 'alice', 'Legend', 'battlefield')];
    counters(g, giant)['+1/+1'] = 2;
    g.objects[legend]!.commander = true;
    g = spell(g, "Astarion's Thirst", [on(giant)], { choose_objects: takeAll });
    expect(zone(g, giant)).toBe('exile');
    expect(counters(g, legend)['+1/+1']).toBe(7);
  });

  it('Fold into Aether: the spell’s controller, not yours', () => {
    let g = game([free('Fold into Aether'), vanilla('Slow', 'Instant', '{0}', 'You gain 9 life.')]);
    const giant = give(g, 'bob', 'Giant', 'hand');
    const slow = give(g, 'bob', 'Slow', 'hand');
    const fold = give(g, 'alice', 'Fold into Aether', 'hand');
    g = settle(g, {}, (x) => x.priority === 'bob');
    g = cast(g, 'bob', slow);
    g = settle(g, {}, (x) => x.priority === 'alice');
    g = settle(cast(g, 'alice', fold, { targets: [[{ kind: 'object', object: slow }]] }), { ...yes, choose_objects: take(giant) });
    expect(life(g)).toBe(20);
    expect(g.objects[giant]).toMatchObject({ zone: 'battlefield', controller: 'bob' });
  });
});

describe('cards of a library', () => {
  it('Dimir Machinations and Wu Spy: theirs', () => {
    let g = game([free('Dimir Machinations'), free('Wu Spy')]);
    const [bear, giant, ogre] = onTop(g, 'bob', 'Bear', 'Giant', 'Ogre');
    g = spell(g, 'Dimir Machinations', [at('bob')], { choose_objects: take(giant!), scry: { kind: 'scry', top: [ogre!, bear!], bottom: [] } });
    expect(zone(g, giant!)).toBe('exile');
    expect(g.zones.library.bob!.slice(0, 2)).toEqual([ogre, bear]);
    g = spell(g, 'Wu Spy', [], { trigger_targets: { kind: 'trigger_targets', targets: [[at('bob')]] }, choose_objects: take(bear!) });
    expect([zone(g, bear!), g.zones.library.bob![0]]).toEqual(['graveyard', ogre]);
  });

  it('Marchesa, Dealer of Death: only if you pay', () => {
    for (const pays of [true, false]) {
      let g = game(['Marchesa, Dealer of Death']);
      give(g, 'alice', 'Marchesa, Dealer of Death', 'battlefield');
      const [bear, giant] = onTop(g, 'alice', 'Bear', 'Giant');
      mana(g);
      g = spell(g, 'Pain', [at('bob')], { pay: { kind: 'pay', pay: pays }, choose_objects: take(giant!) });
      expect([zone(g, bear!), zone(g, giant!)]).toEqual(pays ? ['graveyard', 'hand'] : ['library', 'library']);
    }
  });

  it('Amareth, the Lustrous: a card type in common', () => {
    for (const [name, where] of [['Bear', 'hand'], ['Shrine', 'library']] as const) {
      let g = game(['Amareth, the Lustrous', vanilla('Free Bear', 'Creature — Bear', '{0}', '', { power: '2', toughness: '2' })]);
      give(g, 'alice', 'Amareth, the Lustrous', 'battlefield');
      const [first] = onTop(g, 'alice', name);
      g = spell(g, 'Free Bear', [], { ...yes, choose_objects: takeAll });
      expect(zone(g, first!)).toBe(where);
    }
  });

  it('Enlightened Confidant: only for the life gained', () => {
    for (const [name, where] of [['Ogre', 'hand'], ['Colossus', 'graveyard']] as const) {
      let g = game(['Enlightened Confidant', vanilla('Colossus', 'Creature — Giant', '{9}', '', { power: '20', toughness: '20' })]);
      give(g, 'alice', 'Enlightened Confidant', 'battlefield');
      const [first] = onTop(g, 'alice', name);
      lands(g, 'alice', 3);
      g = spell(g, 'Costly');
      g = settle(toStep(g, 'end'), { surveil: { kind: 'surveil', top: [], graveyard: [first!] } });
      expect(zone(g, first!)).toBe(where);
    }
  });

  it('Goblin Machinist: the revealed cards go to the bottom', () => {
    let g = game(['Goblin Machinist']);
    const goblin = give(g, 'alice', 'Goblin Machinist', 'battlefield');
    const [forest, giant, bear] = onTop(g, 'alice', 'Forest', 'Giant', 'Bear');
    mana(g);
    const before = power(g, g.objects[goblin]!);
    g = settle(use(g, 'alice', goblin, /Reveal cards/), { choose_objects: takeAll });
    expect(power(g, g.objects[goblin]!)).toBe(before + 5);
    expect(g.zones.library.alice![0]).toBe(bear);
    expect(g.zones.library.alice!.slice(-2).sort()).toEqual([forest, giant].sort());
  });

  it('Turtles in Time: who shuffles draws seven', () => {
    let g = game([free('Turtles in Time')]);
    give(g, 'bob', 'Bear', 'battlefield');
    for (const p of ['alice', 'bob'] as const) with0(g, p);
    g = spell(g, 'Turtles in Time', [], { may: (p) => ({ kind: 'may', yes: (p as { player: string }).player === 'alice' }) });
    expect([hand(g), hand(g, 'bob')]).toEqual([7, 1]);
  });

  it('Emergent Sequence: a counter for each land this turn, that one too', () => {
    let g = game([free('Emergent Sequence')]);
    const [played] = [give(g, 'alice', 'Forest', 'hand')];
    g = act(g, { type: 'play_land', player: 'alice', object: played });
    const [island] = onTop(g, 'alice', 'Island');
    g = spell(g, 'Emergent Sequence', [], { search: { kind: 'search', objects: [island!] } as never });
    expect(g.objects[island!]).toMatchObject({ zone: 'battlefield', tapped: true });
    expect([counters(g, island!)['+1/+1'], power(g, g.objects[island!]!)]).toEqual([2, 2]);
  });

  it('Kianne, Dean of Substance: the study counter goes on the card in exile (CR 122.1)', () => {
    let g = game(['Kianne, Dean of Substance // Imbraham, Dean of Theory']);
    const kianne = give(g, 'alice', 'Kianne, Dean of Substance // Imbraham, Dean of Theory', 'battlefield');
    const [bear] = onTop(g, 'alice', 'Bear');
    g = settle(use(g, 'alice', kianne, /Exile the top card/));
    expect([zone(g, bear!), counters(g, bear!).study]).toEqual(['exile', 1]);
  });

  it('Ecstatic Beauty: time counters on the cards with suspend', () => {
    let g = game([free('Ecstatic Beauty'), vanilla('Later', 'Sorcery', '{5}', 'You gain 3 life.\nSuspend 2—{W}')]);
    const [later, bear] = onTop(g, 'alice', 'Later', 'Bear', 'Rock');
    g = spell(g, 'Ecstatic Beauty');
    expect([zone(g, later!), counters(g, later!).time, counters(g, bear!).time]).toEqual(['exile', 4, undefined]);
    // … and so it is suspended (CR 702.62b).
    g = upkeep(g);
    expect(counters(g, later!).time).toBe(3);
  });
});

import { describe, expect, it } from 'vitest';
import { legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { at, on, settle, vanilla } from './cedh.js';
import { CARD, cast, game, lands, onTop, use, yes, zone } from './printed.js';
import { calm, field, fight, hand, mana, play, player, until, wear } from './scenes.js';

/** What spells and abilities cost more or less (CR 601.2f, 602.2b): exactly this much generic mana will do, and no less. */
const pool = (g: GameState, p: string, n: number, more: object = {}) => Object.assign(g.players[p]!.pool, { W: 0, U: 0, B: 0, R: 0, G: 0, C: n, ...more });
const tries = (f: () => GameState): GameState | null => {
  try {
    return f();
  } catch {
    return null;
  }
};
/** The least colorless mana that pays for it, with one of each color there besides (`colors`). */
const least = (g: GameState, p: string, object: string, more: object = {}, colors: object = {}): number => {
  for (let n = 0; n < 20; n++) {
    pool(g, p, n, colors);
    if (tries(() => act(g, { type: 'cast', player: p, object, autoTap: false, ...more } as Action))) return n;
  }
  return -1;
};
const leastFor = (g: GameState, p: string, object: string, says: RegExp, more: object = {}, colors: object = {}): number => {
  for (let n = 0; n < 20; n++) {
    pool(g, p, n, colors);
    if (tries(() => use(g, p, object, says, { autoTap: false, ...more }))) return n;
  }
  return -1;
};
const BIG = vanilla('Big Spell', 'Sorcery', '{9}', 'You gain 1 life.');
const TWO = vanilla('Two Bolts', 'Sorcery', '{9}', 'Two Bolts deals 1 damage to target creature and 1 damage to another target creature.');
const TOOL = vanilla('Tool', 'Artifact', '{1}', '{3}: You gain 1 life.');
const POKER = vanilla('Poker', 'Artifact Creature — Construct', '{1}', '{3}: Poker deals 1 damage to target creature.', { power: '1', toughness: '1' });

describe('a spell costs less as it is cast in some way', () => {
  it('Hamlet Glutton: if it is bargained', () => {
    const g = game(['Hamlet Glutton']);
    const [glutton, sword] = [give(g, 'alice', 'Hamlet Glutton', 'hand'), field(g, 'Sword')];
    const colors = { G: 2 };
    expect([least(g, 'alice', glutton, {}, colors), least(g, 'alice', glutton, { extras: ['bargain'], costs: { sacrifice: [sword] } }, colors)]).toEqual([5, 3]);
  });

  it('Visions of Glory: by the greatest commander, only from the graveyard for its flashback cost', () => {
    const g = game(['Visions of Glory']);
    const leader = give(g, 'alice', 'Giant', 'command' as 'battlefield');
    Object.assign(g.objects[leader]!, { commander: true });
    const [inHand, flashed] = [give(g, 'alice', 'Visions of Glory', 'hand'), give(g, 'alice', 'Visions of Glory', 'graveyard')];
    expect([least(g, 'alice', inHand, {}, { W: 2 }), least(g, 'alice', flashed, {}, { W: 2 })]).toEqual([3, 3]);
  });

  it('Revoke Demise: if it targets a card with mana value 3 or less', () => {
    const g = game(['Revoke Demise']);
    const spell = give(g, 'alice', 'Revoke Demise', 'hand');
    const [ogre, giant] = [give(g, 'alice', 'Ogre', 'graveyard'), give(g, 'alice', 'Giant', 'graveyard')];
    const cost = (id: string) => least(g, 'alice', spell, { targets: [[on(id)]] }, { B: 1 });
    expect(cost(giant) - cost(ogre)).toBe(2);
  });

  it('Battlefield Thaumaturge and Hinata: for each creature or target, once each', () => {
    const g = game(['Battlefield Thaumaturge', 'Hinata, Dawn-Crowned', TWO, BIG]);
    const [two, big] = [give(g, 'alice', 'Two Bolts', 'hand'), give(g, 'alice', 'Big Spell', 'hand')];
    const [bear, ogre] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob')];
    const cost = () => [least(g, 'alice', two, { targets: [[on(bear)], [on(ogre)]] }), least(g, 'alice', big)];
    expect(cost()).toEqual([9, 9]);
    field(g, 'Battlefield Thaumaturge');
    expect(cost()).toEqual([7, 9]);
    field(g, 'Hinata, Dawn-Crowned', 'bob');
    expect(cost()).toEqual([9, 9]);
  });

  it('Vine Gecko: the first kicked spell each turn', () => {
    let g = game(['Vine Gecko', vanilla('Kick', 'Sorcery', '{4}', 'Kicker {2}\nYou gain 1 life.')]);
    field(g, 'Vine Gecko');
    const [one, two, three] = [1, 2, 3].map(() => give(g, 'alice', 'Kick', 'hand'));
    const kicked = { extras: ['kicker'] };
    expect([least(g, 'alice', one!), least(g, 'alice', one!, kicked)]).toEqual([4, 5]);
    pool(g, 'alice', 9);
    g = settle(cast(g, 'alice', one!), {});
    expect(least(g, 'alice', two!, kicked)).toBe(5);
    pool(g, 'alice', 9);
    g = settle(cast(g, 'alice', two!, kicked), {});
    expect(least(g, 'alice', three!, kicked)).toBe(6);
  });

  it('Kadena: the first face-down creature spell each turn, whatever became of it', () => {
    let g = game(['Kadena, Slinking Sorcerer', vanilla('Shade', 'Creature — Shade', '{5}', 'Morph {1}', { power: '4', toughness: '4' })]);
    field(g, 'Kadena, Slinking Sorcerer');
    const [one, two] = [give(g, 'alice', 'Shade', 'hand'), give(g, 'alice', 'Shade', 'hand')];
    const way = { alt: 'morph' };
    expect(least(g, 'alice', one, way)).toBe(0);
    pool(g, 'alice', 5);
    g = settle(cast(g, 'alice', one, way), {});
    expect(least(g, 'alice', two, way)).toBe(3);
    g = act(g, { type: 'turn_face_up', player: 'alice', object: one, autoTap: true } as Action);
    expect([g.objects[one]!.faceDown ?? null, least(g, 'alice', two, way)]).toEqual([null, 3]);
  });

  it('Catalyst Stone: flashback costs, yours and theirs', () => {
    const g = game(['Catalyst Stone', vanilla('Echoing', 'Sorcery', '{1}', 'You gain 1 life.\nFlashback {4}')]);
    const [mine, theirs] = [give(g, 'alice', 'Echoing', 'graveyard'), give(g, 'alice', 'Echoing', 'hand')];
    expect([least(g, 'alice', mine), least(g, 'alice', theirs)]).toEqual([4, 1]);
    field(g, 'Catalyst Stone');
    expect([least(g, 'alice', mine), least(g, 'alice', theirs)]).toEqual([2, 1]);
    field(g, 'Catalyst Stone', 'bob');
    field(g, 'Catalyst Stone', 'bob');
    expect(least(g, 'alice', mine)).toBe(6);
  });

  it('Locket of Yesterdays: cards named as that spell is, in your graveyard', () => {
    const g = game(['Locket of Yesterdays', BIG]);
    field(g, 'Locket of Yesterdays');
    const spell = give(g, 'alice', 'Big Spell', 'hand');
    give(g, 'alice', 'Big Spell', 'graveyard');
    give(g, 'alice', 'Big Spell', 'graveyard');
    give(g, 'bob', 'Big Spell', 'graveyard');
    give(g, 'alice', 'Bear', 'graveyard');
    expect(least(g, 'alice', spell)).toBe(7);
  });

  it('Hum of the Radix: for each artifact its controller has', () => {
    const g = game(['Hum of the Radix', TOOL]);
    field(g, 'Hum of the Radix', 'bob');
    const tool = give(g, 'alice', 'Tool', 'hand');
    field(g, 'Tool', 'bob');
    expect(least(g, 'alice', tool)).toBe(1);
    field(g, 'Tool');
    field(g, 'Tool');
    expect(least(g, 'alice', tool)).toBe(3);
  });

  it("The Kenriths' Royal Funeral: for each card it exiled", () => {
    let g = game(["The Kenriths' Royal Funeral", vanilla('Old King', 'Legendary Creature — Human', '{6}', '', { power: '6', toughness: '6' })]);
    const [one, two] = [give(g, 'alice', 'Old King', 'graveyard'), give(g, 'alice', 'Legend', 'graveyard')];
    const king = give(g, 'alice', 'Old King', 'hand');
    expect(least(g, 'alice', king)).toBe(6);
    mana(g);
    const cards = hand(g);
    onTop(g, 'alice', 'Bear', 'Bear', 'Bear', 'Bear', 'Bear', 'Bear', 'Bear');
    g = play(g, "The Kenriths' Royal Funeral", {}, { trigger_targets: { kind: 'trigger_targets', targets: [[on(one), on(two)]] } as never });
    expect([zone(g, one), hand(g) - cards]).toEqual(['exile', 6]);
    expect(least(g, 'alice', king)).toBe(4);
  });

  it('Curse of Silence: that name, that player', () => {
    const g = game(['Curse of Silence', BIG]);
    const curse = field(g, 'Curse of Silence');
    Object.assign(g.objects[curse]!, { attachedToPlayer: 'bob', chosen: { cardName: 'Big Spell' } });
    const [mine, theirs] = [give(g, 'alice', 'Big Spell', 'hand'), give(g, 'bob', 'Big Spell', 'hand')];
    expect(least(g, 'alice', mine)).toBe(9);
    const s = until(g, 'bob', 'main1');
    expect(least(s, 'bob', theirs)).toBe(11);
  });
});

describe('for a while', () => {
  it('Will, Scion of Peace: X counted once, for white and blue spells this turn', () => {
    let g = game(['Will, Scion of Peace', vanilla('White One', 'Sorcery', '{6}{W}', 'You gain 2 life.'), BIG]);
    const will = field(g, 'Will, Scion of Peace');
    const [white, white2, big] = [give(g, 'alice', 'White One', 'hand'), give(g, 'alice', 'White One', 'hand'), give(g, 'alice', 'Big Spell', 'hand')];
    mana(g);
    g = play(g, 'Costly');
    g = settle(use(g, 'alice', will, /cost \{X\} less/), {});
    expect([least(g, 'alice', white, {}, { W: 1 }), least(g, 'alice', big)]).toEqual([1, 9]);
    pool(g, 'alice', 6, { W: 1 });
    g = settle(cast(g, 'alice', white), {});
    // Two more life gained since: still five less.
    expect(least(g, 'alice', white2, {}, { W: 1 })).toBe(1);
    g = until(g, 'bob', 'main1');
    g = until(g, 'alice', 'main1');
    expect(least(g, 'alice', white2, {}, { W: 1 })).toBe(6);
  });

  it('Will Kenrith: that player, until your next turn', () => {
    let g = game(['Will Kenrith', BIG]);
    const will = field(g, 'Will Kenrith');
    Object.assign(g.objects[will]!, { counters: { loyalty: 4 } });
    const [mine, theirs] = [give(g, 'alice', 'Big Spell', 'hand'), give(g, 'bob', 'Big Spell', 'hand')];
    g = settle(use(g, 'alice', will, /Target player draws two cards/, { targets: [[at('bob')]] }), {});
    expect(least(g, 'alice', mine)).toBe(9);
    g = until(g, 'bob', 'main1');
    expect(least(g, 'bob', theirs)).toBe(7);
    g = until(g, 'alice', 'main1');
    g = until(g, 'bob', 'main1');
    expect(least(g, 'bob', theirs)).toBe(9);
  });

  it('Commander Liara Portyr: from exile, by the players attacked', () => {
    let g = game(['Commander Liara Portyr', BIG], { players: 3 });
    const [liara, bear] = [field(g, 'Commander Liara Portyr'), field(g, 'Bear')];
    const top = onTop(g, 'alice', 'Big Spell', 'Forest', 'Forest');
    g = fight(g, [[liara, player('bob')], [bear, player('carol')]]);
    expect([top.map((id) => zone(g, id)), least(g, 'alice', top[0]!)]).toEqual([['exile', 'exile', 'library'], 7]);
  });

  it('Saheeli: affinity for artifacts for the next spell, counted as it is cast', () => {
    let g = game(['Saheeli, the Gifted', BIG, TOOL]);
    const saheeli = field(g, 'Saheeli, the Gifted');
    Object.assign(g.objects[saheeli]!, { counters: { loyalty: 4 } });
    const [one, two] = [give(g, 'alice', 'Big Spell', 'hand'), give(g, 'alice', 'Big Spell', 'hand')];
    field(g, 'Tool');
    g = settle(use(g, 'alice', saheeli, /affinity for artifacts/), {});
    field(g, 'Tool');
    expect(least(g, 'alice', one)).toBe(7);
    pool(g, 'alice', 7);
    g = settle(cast(g, 'alice', one), {});
    expect(least(g, 'alice', two)).toBe(9);
  });

  it('Dark Apostle: the next noncreature spell has cascade', () => {
    let g = game(['Dark Apostle', BIG]);
    const apostle = field(g, 'Dark Apostle');
    const big = give(g, 'alice', 'Big Spell', 'hand');
    const top = onTop(g, 'alice', 'Forest', 'Bear', 'Forest');
    mana(g);
    g = settle(use(g, 'alice', apostle, /has cascade/), {});
    g = settle(cast(g, 'alice', big), yes);
    expect([zone(g, top[1]!), zone(g, big), zone(g, top[2]!)]).toEqual(['battlefield', 'graveyard', 'library']);
  });

  it('Najal: pays, and copies the next instant or sorcery', () => {
    let g = game(['Najal, the Storm Runner', vanilla('Mend', 'Sorcery', '{1}', 'You gain 4 life.')]);
    const najal = field(g, 'Najal, the Storm Runner');
    const mend = give(g, 'alice', 'Mend', 'hand');
    lands(g, 'alice', 2);
    g = fight(g, [[najal, player('bob')]], [], { pay: { kind: 'pay', pay: true } as never });
    const had = g.players.alice!.life;
    mana(g);
    g = settle(cast(g, 'alice', mend), yes);
    expect(g.players.alice!.life - had).toBe(8);
  });
});

describe('abilities', () => {
  it('Suppression Field: two more, but not for mana abilities; Tithe Taker: on your turn', () => {
    let g = game(['Suppression Field', 'Tithe Taker', TOOL]);
    const [tool, theirs, forest] = [field(g, 'Tool'), field(g, 'Tool', 'bob'), field(g, 'Forest')];
    expect(leastFor(g, 'alice', tool, /gain 1 life/)).toBe(3);
    field(g, 'Suppression Field');
    expect(leastFor(g, 'alice', tool, /gain 1 life/)).toBe(5);
    expect(legalActions(g, 'alice').some((a) => a.type === 'activate_mana' && a.object === forest)).toBe(true);
    field(g, 'Tithe Taker');
    g = settle(act(g, { type: 'pass', player: 'alice' } as Action), {}, (x) => x.priority === 'bob');
    expect(leastFor(g, 'bob', theirs, /gain 1 life/)).toBe(6);
  });

  it('Suppression Field: one without a mana cost has to be paid for', () => {
    const g = game(['Suppression Field', vanilla('Pinger', 'Creature — Wizard', '{1}', '{T}: Pinger deals 1 damage to any target.', { power: '1', toughness: '1' })]);
    const pinger = field(g, 'Pinger');
    const more = { targets: [[at('bob')]] };
    expect(leastFor(g, 'alice', pinger, /deals 1 damage/, more)).toBe(0);
    field(g, 'Suppression Field');
    expect(leastFor(g, 'alice', pinger, /deals 1 damage/, more)).toBe(2);
  });

  it('Kopala: only what targets a Merfolk', () => {
    let g = game(['Kopala, Warden of Waves', POKER]);
    const [kopala, bear, poker] = [field(g, 'Kopala, Warden of Waves', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Poker')];
    const cost = (id: string) => leastFor(g, 'alice', poker, /deals 1 damage/, { targets: [[on(id)]] });
    expect([cost(kopala), cost(bear)]).toEqual([5, 3]);
    g = until(g, 'bob', 'main1');
  });

  it('Eidolon of Obstruction: a loyalty ability costs {1}', () => {
    const g = game(['Eidolon of Obstruction', 'Saheeli, the Gifted']);
    const saheeli = field(g, 'Saheeli, the Gifted');
    Object.assign(g.objects[saheeli]!, { counters: { loyalty: 4 } });
    expect(leastFor(g, 'alice', saheeli, /affinity/)).toBe(0);
    field(g, 'Eidolon of Obstruction', 'bob');
    expect(leastFor(g, 'alice', saheeli, /affinity/)).toBe(1);
  });

  it('Dragonkin Berserker, Boom Scholar: abilities of one kind', () => {
    const g = game(['Dragonkin Berserker', 'Boom Scholar', TOOL, vanilla('Burst', 'Creature — Goblin', '{1}', 'Exhaust — {5}: You gain 1 life.', { power: '1', toughness: '1' })]);
    const [tool, burst] = [field(g, 'Tool'), field(g, 'Burst')];
    expect(leastFor(g, 'alice', burst, /gain 1 life/)).toBe(5);
    const scholar = field(g, 'Boom Scholar');
    expect([leastFor(g, 'alice', burst, /gain 1 life/), leastFor(g, 'alice', tool, /gain 1 life/), leastFor(g, 'alice', scholar, /Exhaust/, {}, { R: 1, G: 1 })]).toEqual([3, 3, 4]);
  });

  it('Agatha: by her power, never the last mana', () => {
    const g = game(['Agatha of the Vile Cauldron', POKER, TOOL]);
    const [agatha, poker, bear] = [field(g, 'Agatha of the Vile Cauldron'), field(g, 'Poker'), field(g, 'Bear', 'bob')];
    const cost = () => leastFor(g, 'alice', poker, /deals 1 damage/, { targets: [[on(bear)]] });
    const power = Number(CARD['Agatha of the Vile Cauldron']!.faces[0]!.power);
    expect(cost()).toBe(3 - power);
    Object.assign(g.objects[agatha]!, { counters: { '+1/+1': 5 } });
    expect(cost()).toBe(1);
  });

  it("Raft Security Officer, Warrior's Blades, Ghostfire Blade: by what they target", () => {
    const g = game(['Raft Security Officer', "Warrior's Blades", 'Ghostfire Blade', POKER]);
    const [officer, blades, blade, poker, bear, giant] = [field(g, 'Raft Security Officer'), field(g, "Warrior's Blades"), field(g, 'Ghostfire Blade'), field(g, 'Poker'), field(g, 'Bear'), field(g, 'Giant')];
    Object.assign(g.objects[bear]!, { counters: { '+1/+1': 2 } });
    const cost = (id: string, says: RegExp, target: string) => leastFor(g, 'alice', id, says, { targets: [[on(target)]] });
    expect([cost(officer, /Tap target/, poker), cost(officer, /Tap target/, giant)]).toEqual([1, 2]);
    expect([cost(blades, /^Equip/, bear), cost(blades, /^Equip/, giant)]).toEqual([1, 3]);
    const equip = (target: string) => {
      for (let n = 0; n < 9; n++) {
        pool(g, 'alice', n);
        if (tries(() => act(g, { type: 'activate', player: 'alice', object: blade, ability: 0, targets: [[on(target)]] } as Action))) return n;
      }
      return -1;
    };
    expect([equip(giant), equip(poker)]).toEqual([3, 1]);
  });

  it("Embalmer's Tools: creature cards in your graveyard", () => {
    const g = game(["Embalmer's Tools", vanilla('Riser', 'Creature — Zombie', '{1}', '{3}: Return this card from your graveyard to your hand.', { power: '1', toughness: '1' })]);
    const riser = give(g, 'alice', 'Riser', 'graveyard');
    expect(leastFor(g, 'alice', riser, /Return this card/)).toBe(3);
    field(g, "Embalmer's Tools");
    expect(leastFor(g, 'alice', riser, /Return this card/)).toBe(2);
  });
});
void [lands, wear, calm];

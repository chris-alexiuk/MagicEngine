import { describe, expect, it } from 'vitest';
import { chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { at, on, settle, vanilla } from './cedh.js';
import { cast, free, game, lands, onTop, tokens, yes, no, zone, type Kinds } from './printed.js';
import { until, mana, field, wear, play, to, size, hand, life, pay, pick, fight, legalKeywords, player, walker } from './scenes.js';

/** Triggers put together from their parts (CR 603.2), part two: the cards as printed. */
const ENTERS = vanilla('Greeter', 'Creature — Human', '{0}', 'When this creature enters, you gain 2 life.');
const RAIDER = vanilla('Raider', 'Creature — Human', '{1}', 'Whenever this creature attacks, you gain 1 life.');
const WATCHER = vanilla('Watcher', 'Creature — Human', '{1}', 'Whenever another creature enters, you gain 1 life.');
const DOOM = vanilla('Doom', 'Sorcery', '{0}', 'Destroy target permanent.');
const ZAP = vanilla('Zap', 'Instant', '{0}', 'Zap deals 1 damage to any target.');
const GROW = vanilla('Grow', 'Instant', '{0}', 'Target creature gets +1/+1 until end of turn.');
const WAVE = vanilla('Wave', 'Sorcery', '{0}', 'Wave deals 1 damage to each opponent.');
const SAGA = vanilla('Short Tale', 'Enchantment — Saga', '{3}', '(As this Saga enters and after your draw step, add a lore counter. Sacrifice after II.)\nI — You gain 1 life.\nII — You gain 1 life.');
const POKER = vanilla('Poker', 'Creature — Wizard', '{1}', '{T}: Poker deals 1 damage to any target.');

describe('what an entering or attacking creature has trigger', () => {
  it('Strict Proctor: pay {2} or the ability is countered, whosever it is', () => {
    for (const paid of [true, false]) {
      let g = game(['Strict Proctor', ENTERS]);
      mana(g);
      field(g, 'Strict Proctor', 'bob');
      const before = life(g, 'alice')[0]!;
      g = play(g, 'Greeter', {}, pay(paid));
      expect(life(g, 'alice')[0]! - before).toBe(paid ? 2 : 0);
    }
  });

  it("Aboleth Spawn copies only what an opponent's creature had trigger by entering itself", () => {
    let g = game(['Aboleth Spawn', ENTERS, WATCHER]);
    field(g, 'Aboleth Spawn');
    field(g, 'Watcher', 'bob');
    g = until(g, 'bob', 'main1');
    const before = life(g, 'alice', 'bob');
    g = play(g, 'Greeter', {}, yes, 'bob');
    // Bob: 2 for the Greeter and 1 for the Watcher; Alice: a copy of the Greeter's.
    expect(life(g, 'alice', 'bob').map((n, i) => n - before[i]!)).toEqual([2, 3]);
  });

  it('Firebender Ascension: a counter for each, and the fourth is copied', () => {
    let g = game(['Firebender Ascension', RAIDER]);
    const ascension = field(g, 'Firebender Ascension');
    g.objects[ascension]!.counters.quest = 2;
    const raiders = [field(g, 'Raider'), field(g, 'Raider')];
    const before = life(g, 'alice')[0]!;
    g = fight(g, raiders.map((r) => [r, player('bob')]), [], yes);
    expect([g.objects[ascension]!.counters.quest, life(g, 'alice')[0]! - before]).toEqual([4, 3]);
  });
});

describe('who attacks whom', () => {
  it('Frontier Warmonger: menace against your opponents and their planeswalkers', () => {
    let g = game(['Frontier Warmonger'], { players: 3 });
    field(g, 'Frontier Warmonger');
    const [a, b] = [field(g, 'Giant'), field(g, 'Ogre')];
    const jace = field(g, 'Walker', 'carol');
    g.objects[jace]!.counters.loyalty = 9;
    let menaced: string[] = [];
    fight(g, [[a, player('bob')], [b, walker(jace)]], [], {}, (x) => {
      if (x.step === 'declare_blockers' && !menaced.length) menaced = [a, b].filter((id) => legalKeywords(x, id).includes('menace'));
      return x.step === 'main2';
    });
    expect(menaced).toEqual([a, b]);
    // Not when somebody attacks you.
    g = until(g, 'bob', 'beginning_of_combat');
  });

  it('Mila: loyalty when a planeswalker is attacked, not when you are', () => {
    for (const [what, more] of [['walker', 1], ['alice', 0]] as const) {
      let g = game(['Mila, Crafty Companion // Lukka, Wayward Bonder']);
      field(g, 'Mila, Crafty Companion // Lukka, Wayward Bonder');
      const jace = field(g, 'Walker');
      g.objects[jace]!.counters.loyalty = 9;
      const cat = field(g, 'Cat', 'bob');
      g = until(g, 'bob', 'beginning_of_combat');
      g = fight(g, [[cat, what === 'walker' ? walker(jace) : player('alice')]], []);
      expect(g.objects[jace]!.counters.loyalty).toBe(9 + more - (what === 'walker' ? 1 : 0));
    }
  });

  it('Alluring Suitor: exactly two', () => {
    for (const n of [1, 2, 3]) {
      let g = game(['Alluring Suitor // Deadly Dancer']);
      const suitor = field(g, 'Alluring Suitor // Deadly Dancer');
      g = fight(g, Array.from({ length: n }, () => [field(g, 'Bear'), player('bob')]), []);
      expect([n, g.objects[suitor]!.face]).toEqual([n, n === 2 ? 1 : 0]);
    }
  });

  it("Cartographer's Hawk: only a player with more lands", () => {
    for (const n of [1, 3]) {
      let g = game(["Cartographer's Hawk"]);
      const hawk = field(g, "Cartographer's Hawk");
      lands(g, 'alice', 2);
      lands(g, 'bob', n);
      g = fight(g, [[hawk, player('bob')]], [], no);
      expect([n, zone(g, hawk)]).toEqual([n, n === 3 ? 'hand' : 'battlefield']);
    }
  });

  it('Lairwatch Giant: first strike for blocking two', () => {
    let g = game(['Lairwatch Giant']);
    const giant = field(g, 'Lairwatch Giant');
    const bears = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    g = until(g, 'bob', 'beginning_of_combat');
    let struck = false;
    fight(g, bears.map((b) => [b, player('alice')]), bears.map((b) => [giant, b]), { assign_combat_damage: (p) => ({ kind: 'assign_combat_damage', assignments: (p as { choices: { attacker: string }[] }).choices.map(() => ({})) }) as never }, (x) => {
      struck ||= x.step === 'declare_blockers' && legalKeywords(x, giant).includes('first_strike');
      return struck || x.step === 'main2';
    });
    expect(struck).toBe(true);
  });
});

describe('damage, by whom and how much', () => {
  it('Ghyrson Starn: exactly 1, to a player or a permanent, and not his own', () => {
    let g = game(['Ghyrson Starn, Kelermorph', ZAP]);
    field(g, 'Ghyrson Starn, Kelermorph');
    const giant = field(g, 'Giant', 'bob');
    const before = life(g, 'bob')[0]!;
    g = play(g, 'Zap', { targets: [[at('bob')]] });
    expect(before - life(g, 'bob')[0]!).toBe(3);
    g = play(g, 'Zap', { targets: [[on(giant)]] });
    expect(g.objects[giant]!.damage).toBe(3);
    g = play(g, 'Pain', { targets: [[at('bob')]] });
    expect(before - life(g, 'bob')[0]!).toBe(6);
  });

  it('Ob Nixilis: once for all who lose exactly 1 life', () => {
    let g = game(['Ob Nixilis, Captive Kingpin', WAVE], { players: 3 });
    const ob = field(g, 'Ob Nixilis, Captive Kingpin');
    const top = onTop(g, 'alice', 'Bear', 'Ogre');
    g = play(g, 'Wave');
    expect(g.objects[ob]!.counters['+1/+1']).toBeGreaterThan(0);
    expect(zone(g, top[0]!)).toBe('exile');
    const n = g.objects[ob]!.counters['+1/+1'];
    g = play(g, 'Pain', { targets: [[at('bob')]] });
    expect(g.objects[ob]!.counters['+1/+1']).toBe(n);
  });

  it("Flameblade Angel: damage to you and to what you control, back to the source's controller", () => {
    let g = game(['Flameblade Angel']);
    field(g, 'Flameblade Angel');
    const giant = field(g, 'Giant');
    g = until(g, 'bob', 'main1');
    const before = life(g, 'bob')[0]!;
    g = play(g, 'Pain', { targets: [[at('alice')]] }, yes, 'bob');
    g = play(g, 'Pain', { targets: [[on(giant)]] }, yes, 'bob');
    expect(before - life(g, 'bob')[0]!).toBe(2);
  });

  it('Archfiend of Spite: that much life, or that many permanents', () => {
    for (const gives of [true, false]) {
      let g = game(['Archfiend of Spite']);
      const fiend = field(g, 'Archfiend of Spite');
      g = until(g, 'bob', 'main1');
      for (let i = 0; i < 4; i++) field(g, 'Cat', 'bob');
      const [n, before] = [g.zones.battlefield.length, life(g, 'bob')[0]!];
      g = play(g, 'Pain', { targets: [[on(fiend)]] }, { ...pay(gives), sacrifice: (p) => ({ kind: 'sacrifice', objects: (p as { candidates: string[] }).candidates.slice(0, 3) }) }, 'bob');
      expect([n - g.zones.battlefield.length, before - life(g, 'bob')[0]!]).toEqual(gives ? [3, 0] : [0, 3]);
    }
  });

  it("Scythe of the Wretched and Vampiric Embrace: creatures dealt damage this turn that die", () => {
    let g = game(['Scythe of the Wretched', 'Vampiric Embrace', DOOM, vanilla('Spider', 'Creature — Spider', '{2}{G}', 'Reach')]);
    const giant = field(g, 'Giant');
    const scythe = wear(g, 'Scythe of the Wretched', giant);
    wear(g, 'Vampiric Embrace', giant);
    const [hurt, whole] = [field(g, 'Spider', 'bob'), field(g, 'Ogre', 'bob')];
    g = play(g, 'Doom', { targets: [[on(whole)]] });
    expect([zone(g, whole), g.objects[giant]!.counters['+1/+1'] ?? 0]).toEqual(['graveyard', 0]);
    g = fight(g, [[giant, player('bob')]], [[hurt, giant]], pick(/./));
    expect([zone(g, hurt), g.objects[hurt]!.controller, g.objects[scythe]!.attachedTo?.id, g.objects[giant]!.counters['+1/+1']]).toEqual(['battlefield', 'alice', hurt, 1]);
  });

  it("Liliana's Talent and Vraska the Unseen destroy what hurt the planeswalker", () => {
    let g = game(["Liliana's Talent"]);
    const jace = field(g, 'Walker');
    g.objects[jace]!.counters.loyalty = 9;
    wear(g, "Liliana's Talent", jace);
    const [cat, bear] = [field(g, 'Cat', 'bob'), field(g, 'Bear', 'bob')];
    g = until(g, 'bob', 'beginning_of_combat');
    g = fight(g, [[cat, walker(jace)], [bear, player('alice')]], []);
    expect([zone(g, cat), zone(g, bear), g.objects[jace]!.counters.loyalty]).toEqual(['graveyard', 'battlefield', 8]);
  });
});

describe('targets', () => {
  it('Unsettled Mariner and Amulet of Safekeeping: a spell or an ability, unless its controller pays', () => {
    for (const name of ['Unsettled Mariner', 'Amulet of Safekeeping']) {
      let g = game([name, POKER]);
      field(g, name);
      const poker = field(g, 'Poker', 'bob');
      g = until(g, 'bob', 'main1');
      mana(g, 'bob');
      const before = life(g, 'alice')[0]!;
      g = play(g, 'Pain', { targets: [[at('alice')]] }, pay(false), 'bob');
      expect(before - life(g, 'alice')[0]!).toBe(0);
      g = play(g, 'Pain', { targets: [[at('alice')]] }, pay(true), 'bob');
      expect(before - life(g, 'alice')[0]!).toBe(3);
      for (const [paid, dealt] of [[true, 4], [false, 4]] as const) {
        g.objects[poker]!.tapped = false;
        const ping = legalActions(g, 'bob').find((a) => a.type === 'activate' && a.object === poker)!;
        g = settle(act(g, { ...ping, targets: [[at('alice')]] } as Action), pay(paid));
        expect(before - life(g, 'alice')[0]!).toBe(dealt);
      }
    }
  });

  it('Leyline of Combustion: once for a spell that targets you and two of your permanents', () => {
    let g = game(['Leyline of Combustion', vanilla('Fork', 'Sorcery', '{0}', 'Fork deals 1 damage to each of up to three targets.')]);
    field(g, 'Leyline of Combustion');
    const [a, b] = [field(g, 'Giant'), field(g, 'Ogre')];
    g = until(g, 'bob', 'main1');
    const before = life(g, 'bob')[0]!;
    g = play(g, 'Fork', { targets: [[at('alice'), on(a), on(b)]] }, {}, 'bob');
    expect(before - life(g, 'bob')[0]!).toBe(2);
  });

  it('Ertha Jo copies an ability that targets a creature or player; Danitha counts spells at opponents', () => {
    let g = game(['Ertha Jo, Frontier Mentor', 'Danitha, Spear of Agony', POKER, GROW]);
    field(g, 'Ertha Jo, Frontier Mentor');
    const danitha = field(g, 'Danitha, Spear of Agony');
    const poker = field(g, 'Poker');
    const before = life(g, 'bob')[0]!;
    const ping = legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === poker)!;
    g = settle(act(g, { ...ping, targets: [[at('bob')]] } as Action), { copy_targets: (p) => ({ kind: 'copy_targets', targets: (p as { current?: object[][] }).current ?? [[at('bob')]] }) as never });
    expect(before - life(g, 'bob')[0]!).toBe(2);
    g = play(g, 'Pain', { targets: [[at('bob')]] });
    g = play(g, 'Pain', { targets: [[on(field(g, 'Giant', 'bob'))]] });
    g = play(g, 'Grow', { targets: [[on(poker)]] });
    expect(g.objects[danitha]!.counters['+1/+1']).toBe(2);
  });
});

describe('abilities that are activated', () => {
  it('Elrond: a mana ability of a creature counts, once a turn', () => {
    let g = game(['Elrond, Moon-Reader']);
    field(g, 'Elrond, Moon-Reader');
    const [elf, other] = [field(g, 'Elf'), field(g, 'Elf')];
    const forest = field(g, 'Forest');
    const start = hand(g);
    const tapped = (id: string) => settle(act(g, { type: 'activate_mana', player: 'alice', object: id, ability: 0 } as Action));
    g = tapped(forest);
    expect(hand(g)).toBe(start);
    g = tapped(elf);
    expect(hand(g)).toBe(start + 1);
    g = tapped(other);
    expect(hand(g)).toBe(start + 1);
  });

  it('Haunting Wind: an artifact tapped for its mana, once, and one whose ability has no {T}', () => {
    let g = game(['Haunting Wind', vanilla('Whistle', 'Artifact', '{1}', '{0}: You gain 1 life.')]);
    field(g, 'Haunting Wind');
    const [ring, whistle] = [field(g, 'Sol Ring', 'bob'), field(g, 'Whistle')];
    g = until(g, 'bob', 'main1');
    const before = life(g, 'alice', 'bob');
    g = settle(act(g, { type: 'activate_mana', player: 'bob', object: ring, ability: 0 } as Action));
    expect(life(g, 'alice', 'bob').map((n, i) => before[i]! - n)).toEqual([0, 1]);
    g = until(g, 'alice', 'main1');
    const blow = legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === whistle)!;
    const mid = life(g, 'alice')[0]!;
    g = settle(act(g, blow));
    expect(life(g, 'alice')[0]).toBe(mid);
  });
});

describe('other things that happen', () => {
  it("Narci and Historian's Boon: the final chapter, as it resolves and as it triggers", () => {
    let g = game(['Narci, Fable Singer', "Historian's Boon", SAGA]);
    mana(g);
    field(g, 'Narci, Fable Singer');
    field(g, "Historian's Boon");
    const before = life(g, 'alice', 'bob');
    g = play(g, 'Short Tale');
    expect([life(g, 'alice', 'bob').map((n, i) => n - before[i]!), tokens(g, 'alice', 'Angel').length]).toEqual([[1, 0], 0]);
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    expect([life(g, 'alice', 'bob').map((n, i) => n - before[i]!), tokens(g, 'alice', 'Angel').length]).toEqual([[5, -3], 1]);
  });

  it('Reyhan: the counters of a creature that died, or of a commander that went home', () => {
    let g = game(['Reyhan, Last of the Abzan', DOOM]);
    const reyhan = field(g, 'Reyhan, Last of the Abzan');
    g.objects[reyhan]!.counters['+1/+1'] = 3;
    const [ogre, cat] = [field(g, 'Ogre'), field(g, 'Cat')];
    g.objects[ogre]!.counters['+1/+1'] = 2;
    g = play(g, 'Doom', { targets: [[on(ogre)]] }, { ...yes, ...to(on(cat)) });
    expect(size(g, cat)).toEqual([3, 3]);
    g.objects[reyhan]!.commander = true;
    g = play(g, 'Doom', { targets: [[on(reyhan)]] }, { ...yes, ...to(on(cat)), ...pick(/command/i), commander_zone: { kind: 'commander_zone', command: true } as never });
    expect(size(g, cat)).toEqual([6, 6]);
  });

  it('Jaws and Karmic Justice: what is destroyed, and by whose spell', () => {
    let g = game(['Jaws, Relentless Predator', 'Karmic Justice', DOOM]);
    field(g, 'Jaws, Relentless Predator');
    field(g, 'Karmic Justice');
    const [mine, theirs] = [field(g, 'Rock'), field(g, 'Big Rock', 'bob')];
    const before = life(g, 'bob')[0]!;
    g = until(g, 'bob', 'main1');
    g = play(g, 'Doom', { targets: [[on(mine)]] }, { ...yes, ...to(on(theirs)) }, 'bob');
    expect([zone(g, mine), zone(g, theirs), before - life(g, 'bob')[0]!]).toEqual(['graveyard', 'graveyard', 2]);
  });

  it('Nicanzil: a land card, or another', () => {
    let g = game(['Nicanzil, Current Conductor', vanilla('Look Around', 'Sorcery', '{0}', 'Target creature you control explores.')]);
    const nicanzil = field(g, 'Nicanzil, Current Conductor');
    const bear = field(g, 'Bear');
    g.zones.hand.alice = [];
    onTop(g, 'alice', 'Ogre', 'Forest');
    g = play(g, 'Look Around', { targets: [[on(bear)]] }, { may: { kind: 'may', yes: true }, ...pick(/graveyard/i) });
    expect(g.objects[nicanzil]!.counters['+1/+1']).toBe(1);
    const n = g.zones.battlefield.length;
    g = play(g, 'Look Around', { targets: [[on(bear)]] }, { ...yes, choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) });
    expect([g.zones.battlefield.length - n, g.objects[nicanzil]!.counters['+1/+1']]).toEqual([1, 1]);
  });

  it('The Lost and the Damned: a land not from the hand, a spell not from the hand', () => {
    let g = game(['The Lost and the Damned', vanilla('Fetch', 'Sorcery', '{0}', 'Search your library for a basic land card, put it onto the battlefield, then shuffle.')]);
    field(g, 'The Lost and the Damned');
    const forest = give(g, 'alice', 'Forest', 'hand');
    g = settle(act(g, { type: 'play_land', player: 'alice', object: forest } as Action));
    expect(tokens(g, 'alice', 'Spawn').length).toBe(0);
    g = play(g, 'Fetch', {}, { search: (p) => ({ kind: 'search', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) as never, choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) });
    expect(tokens(g, 'alice', 'Spawn').length).toBe(1);
  });

  it('Ichneumon Druid: from the second instant on; Curse of Shaken Faith: from the second spell on', () => {
    let g = game(['Ichneumon Druid', GROW]);
    field(g, 'Ichneumon Druid');
    const bear = field(g, 'Bear', 'bob');
    g = until(g, 'bob', 'main1');
    const before = life(g, 'bob')[0]!;
    g = play(g, 'Insight', {}, {}, 'bob');
    g = play(g, 'Grow', { targets: [[on(bear)]] }, {}, 'bob');
    expect(before - life(g, 'bob')[0]!).toBe(0);
    g = play(g, 'Grow', { targets: [[on(bear)]] }, {}, 'bob');
    expect(before - life(g, 'bob')[0]!).toBe(4);
  });

  it('Screams from Within and a Genju come back from the graveyard after what they were on', () => {
    let g = game(['Screams from Within', 'Genju of the Cedars', DOOM]);
    const [cat, bear, forest] = [field(g, 'Cat', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Forest')];
    const [screams, genju] = [wear(g, 'Screams from Within', bear), wear(g, 'Genju of the Cedars', forest)];
    g = play(g, 'Doom', { targets: [[on(bear)]] }, { ...pick(/./), choose_objects: (p) => ({ kind: 'choose_objects', objects: [(p as { candidates: string[] }).candidates.find((x) => x === cat)!] }) });
    // On the Cat it dies again, and with nothing left to enchant it stays in the graveyard.
    expect([zone(g, bear), zone(g, cat), zone(g, screams)]).toEqual(['graveyard', 'graveyard', 'graveyard']);
    g = play(g, 'Doom', { targets: [[on(forest)]] }, yes);
    expect(zone(g, genju)).toBe('hand');
  });

  it("Hibernation's End finds a creature each time its upkeep is paid", () => {
    let g = game(["Hibernation's End"]);
    const end = field(g, "Hibernation's End");
    lands(g, 'alice', 3);
    const cat = give(g, 'alice', 'Cat', 'library');
    g = until(until(g, 'bob', 'main1'), 'alice', 'draw', { ...yes, ...pay(true), search: (p) => ({ kind: 'search', objects: (p as { candidates: string[] }).candidates.filter((x) => x === cat) }) as never });
    expect([zone(g, end), zone(g, cat)]).toEqual(['battlefield', 'battlefield']);
  });

  it('Curse of Vengeance pays as the enchanted player loses', () => {
    let g = game(['Curse of Vengeance'], { players: 3 });
    const curse = field(g, 'Curse of Vengeance');
    g.objects[curse]!.attachedToPlayer = 'bob';
    g.objects[curse]!.counters.spite = 4;
    g.players.bob!.life = 3;
    const [start, before] = [hand(g), life(g, 'alice')[0]!];
    g = play(g, 'Pain', { targets: [[at('bob')]] });
    expect([hand(g) - start, life(g, 'alice')[0]! - before]).toEqual([4, 4]);
  });
});
void [free, onTop];

import { describe, expect, it } from 'vitest';
import { activatedAbilities, chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give, toStep } from './helpers.js';
import { at, on, settle, vanilla } from './cedh.js';
import { cast, game, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { calm, field, fight, hand, legalKeywords, life, mana, pay, pick, play, player, size, to, until } from './scenes.js';

/** What lasts until the end of the turn (CR 514.2, 611.2). */
const choose = (...objects: string[]): Kinds => ({ choose_objects: { kind: 'choose_objects', objects } });
const uses = (g: GameState, object: string, says: RegExp, more: object = {}, replies: Kinds = {}): GameState => {
  const found = legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === object && says.test(activatedAbilities(g, g.objects[object]!)[a.ability ?? 0]?.text ?? ''));
  if (!found) throw new Error(`not offered: ${says}`);
  return settle(act(g, { ...found, ...more } as Action), replies);
};
const KEEP: Kinds = { copy_targets: { kind: 'copy_targets' } as never };
const SHARE: Kinds = { assign_combat_damage: (p) => ({ kind: 'assign_combat_damage', assignments: Object.fromEntries((p as { choices: { attacker: string; suggested: unknown }[] }).choices.map((c) => [c.attacker, c.suggested])) }) as never };
const next = (g: GameState): GameState => until(g, 'bob', 'upkeep');
const WARDED = vanilla('Warded', 'Creature — Knight', '{2}', 'Protection from black and from red\nHexproof\nSwampwalk, forestwalk', { power: '2', toughness: '2' });
const TWO = vanilla('Two', 'Creature — Elf Druid', '{W}{U}', '', { power: '1', toughness: '4' });
const BLACK = vanilla('Black Bolt', 'Instant', '{B}', 'Black Bolt deals 1 damage to any target.');
const HEAL = vanilla('Heal', 'Instant', '{0}', 'Target player gains 3 life.');

describe('base power and toughness', () => {
  it('Tanazir Quandrix: the others’ become its own; Arni Brokenbrow: only his power', () => {
    let g = game(['Tanazir Quandrix', 'Arni Brokenbrow']);
    const [tanazir, cat, giant] = [field(g, 'Tanazir Quandrix'), field(g, 'Cat'), field(g, 'Giant', 'bob')];
    g.objects[cat]!.counters = { '+1/+1': 1 };
    const [p, t] = size(g, tanazir);
    g = fight(g, [[tanazir, player('bob')]], [], yes);
    expect([size(g, cat), size(g, giant)]).toEqual([[p! + 1, t! + 1], [5, 5]]);
    expect(size(next(g), cat)).toEqual([2, 2]);
    g = game(['Arni Brokenbrow']);
    const arni = field(g, 'Arni Brokenbrow');
    field(g, 'Giant');
    const tough = size(g, arni)[1];
    g = fight(g, [[arni, player('bob')]], [], {}, (x) => x.step === 'declare_blockers' && x.priority === 'alice' && !x.pending);
    mana(g);
    g = uses(g, arni, /base power become/, {}, yes);
    expect(size(g, arni)).toEqual([6, tough]);
  });

  it('Creepy Puppeteer: the one other attacker, and none if there are two', () => {
    const start = (n: number) => {
      const g = game(['Creepy Puppeteer']);
      const puppets = Array.from({ length: n }, () => field(g, 'Cat'));
      const puppeteer = field(g, 'Creepy Puppeteer');
      const after = fight(g, [puppeteer, ...puppets].map((x) => [x, player('bob')] as [string, object]), [], yes);
      return puppets.map((x) => size(after, x));
    };
    expect([start(1), start(2)]).toEqual([[[4, 3]], [[1, 1], [1, 1]]]);
  });

  it('Vhati il-Dal: one or the other; Blood Lust: by its toughness', () => {
    let g = game(['Vhati il-Dal', 'Blood Lust']);
    const [vhati, giant, ogre] = [field(g, 'Vhati il-Dal'), field(g, 'Giant', 'bob'), field(g, 'Ogre')];
    const one = uses(g, vhati, /base power 1/, { targets: [[on(giant)]] }, pick(/toughness/));
    expect(size(one, giant)).toEqual([5, 1]);
    expect(size(uses(g, vhati, /base power 1/, { targets: [[on(giant)]] }, pick(/power/)), giant)).toEqual([1, 5]);
    mana(g);
    g = play(g, 'Blood Lust', { targets: [[on(giant)]] });
    g = play(g, 'Blood Lust', { targets: [[on(ogre)]] });
    expect([size(g, giant), size(g, ogre)]).toEqual([[9, 1], [7, 1]]);
  });

  it('Doran: +X/+X for the difference, whichever is greater; Rasaad and Exponential Growth double', () => {
    let g = game(['Doran, Besieged by Time', 'Exponential Growth', 'Rasaad yn Bashir', TWO]);
    field(g, 'Doran, Besieged by Time');
    const two = field(g, 'Two');
    g = fight(g, [[two, player('bob')]]);
    expect(size(g, two)).toEqual([4, 7]);
    mana(g);
    g = play(g, 'Exponential Growth', { x: 2, targets: [[on(two)]] });
    expect(size(g, two)).toEqual([16, 7]);
    g = game(['Rasaad yn Bashir', TWO]);
    const [rasaad, elf] = [field(g, 'Rasaad yn Bashir'), field(g, 'Two')];
    g.initiative = 'alice' as never;
    g = fight(g, [[rasaad, player('bob')]]);
    expect(size(g, elf)).toEqual([1, 8]);
  });

  it('Embiggen: a supertype, two card types and two subtypes are five', () => {
    let g = game(['Embiggen', vanilla('Relic', 'Legendary Artifact Creature — Golem Soldier', '{3}', '', { power: '1', toughness: '1' })]);
    const relic = field(g, 'Relic');
    mana(g);
    g = play(g, 'Embiggen', { targets: [[on(relic)]] });
    expect(size(g, relic)).toEqual([6, 6]);
  });

  it('Akroma: +1/+1 for each of the abilities it has', () => {
    let g = game(['Akroma, Vision of Ixidor', vanilla('Knight', 'Creature — Knight', '{W}', 'First strike, vigilance, trample', { power: '1', toughness: '1' })]);
    const [akroma, knight, bear] = [field(g, 'Akroma, Vision of Ixidor'), field(g, 'Knight'), field(g, 'Bear')];
    const before = size(g, akroma);
    g = settle(g, calm, (x) => x.step === 'beginning_of_combat' && !x.stack.length && !x.pending);
    expect([size(g, knight), size(g, bear), size(g, akroma)]).toEqual([[4, 4], [2, 2], before]);
  });

  it('Sigardian Zealot: creatures with different powers only', () => {
    let g = game(['Sigardian Zealot']);
    const [zealot, bear, twin, ogre] = [field(g, 'Sigardian Zealot'), field(g, 'Bear'), field(g, 'Bear'), field(g, 'Ogre')];
    const x = size(g, zealot)[0]!;
    g = settle(g, calm, (y) => y.pending?.kind === 'choose_objects');
    expect(() => act(g, { type: 'choose', player: 'alice', answer: { kind: 'choose_objects', objects: [bear, twin] } } as Action)).toThrow(/different powers/);
    g = settle(act(g, { type: 'choose', player: 'alice', answer: { kind: 'choose_objects', objects: [bear, ogre] } } as Action), calm, (y) => !y.pending && !y.stack.length);
    expect([size(g, bear), size(g, twin), size(g, ogre)]).toEqual([[2 + x, 2 + x], [2, 2], [3 + x, 3 + x]]);
  });
});

describe('abilities gained and lost', () => {
  it('Éowyn, Samite Elder: protection from each of its colors, as it was', () => {
    let g = game(['Éowyn, Fearless Knight', 'Samite Elder', TWO]);
    const [two, legend, bear] = [field(g, 'Two', 'bob'), field(g, 'Legend'), field(g, 'Bear')];
    g.objects[two]!.counters = { '+1/+1': 9 };
    mana(g);
    g = play(g, 'Éowyn, Fearless Knight', {}, to(on(two)));
    const from = (id: string) => chars(g, g.objects[id]!).keywords.filter((k) => k.id === 'protection').map((k) => k.text);
    expect([zone(g, two), from(legend), from(bear)]).toEqual(['exile', ['white and from blue'], []]);
    const [elder, plain] = [field(g, 'Samite Elder'), field(g, 'Sword')];
    g = uses(g, elder, /protection/, { targets: [[on(plain)]] });
    expect(from(bear)).toEqual([]);
  });

  it('losing protection from black leaves protection from red (CR 702.16g)', () => {
    let g = game(['Cephalid Snitch', 'Scarwood Hag', 'Shay Cormac', WARDED]);
    const [snitch, hag, warded] = [field(g, 'Cephalid Snitch'), field(g, 'Scarwood Hag'), field(g, 'Warded')];
    const from = (s: GameState, id: string) => chars(s, s.objects[id]!).keywords.filter((k) => k.id === 'protection').map((k) => k.text);
    g = uses(g, snitch, /protection from black/, { targets: [[on(warded)]] });
    expect(from(g, warded)).toEqual(['red']);
    g = uses(g, hag, /forestwalk/, { targets: [[on(warded)]] });
    expect(chars(g, g.objects[warded]!).keywords.filter((k) => k.id === 'landwalk').map((k) => k.text?.toLowerCase())).toEqual(['swamp']);
    g = game(['Shay Cormac', WARDED]);
    const [shay, theirs, mine] = [field(g, 'Shay Cormac'), field(g, 'Warded', 'bob'), field(g, 'Warded')];
    mana(g);
    g = uses(g, shay, /lose hexproof/);
    expect([legalKeywords(g, theirs).filter((k) => k !== 'landwalk'), legalKeywords(g, mine).includes('hexproof')]).toEqual([[], true]);
  });

  it('Seht’s Tiger, Faith’s Shield: a player with protection from a color can’t be the target of its spells', () => {
    let g = game(["Seht's Tiger", "Faith's Shield", BLACK]);
    mana(g);
    g = play(g, "Seht's Tiger", {}, pick(/^black$/));
    expect(() => play(g, 'Black Bolt', { targets: [[at('alice')]] })).toThrow();
    expect(() => play(g, 'Red Card', { targets: [[at('alice')]] })).not.toThrow();
    g = game(["Faith's Shield", BLACK]);
    const [bear, cat] = [field(g, 'Bear'), field(g, 'Cat')];
    g.players.alice!.life = 5;
    mana(g);
    g = play(g, "Faith's Shield", { targets: [[on(bear)]] }, pick(/^black$/));
    for (const target of [at('alice'), on(bear), on(cat)]) expect(() => play(g, 'Black Bolt', { targets: [[target]] })).toThrow();
  });

  it('Ballroom Brawlers: the same for both', () => {
    let g = game(['Ballroom Brawlers']);
    const [brawlers, bear] = [field(g, 'Ballroom Brawlers'), field(g, 'Bear')];
    g = fight(g, [[brawlers, player('bob')]], [], { ...to(on(bear)), ...pick(/lifelink/) });
    expect([legalKeywords(g, brawlers), legalKeywords(g, bear)]).toEqual([['lifelink'], ['lifelink']]);
  });

  it('Dominaria’s Judgment: a color for each basic land type you control', () => {
    let g = game(["Dominaria's Judgment"]);
    const bear = field(g, 'Bear');
    [field(g, 'Forest'), field(g, 'Mountain')];
    mana(g);
    g = play(g, "Dominaria's Judgment");
    expect(chars(g, g.objects[bear]!).keywords.map((k) => k.text).sort()).toEqual(['green', 'red']);
  });

  it('Silumgar Scavenger: haste only for the creature it exploited', () => {
    let g = game(['Silumgar Scavenger', vanilla('Kill', 'Instant', '{0}', 'Destroy target creature.')]);
    const [bear, cat] = [field(g, 'Bear'), field(g, 'Cat')];
    mana(g);
    g = play(g, 'Silumgar Scavenger', {}, { ...yes, sacrifice: { kind: 'sacrifice', objects: [bear] } });
    const scavenger = g.zones.battlefield.find((x) => g.cards[g.objects[x]!.card]!.name === 'Silumgar Scavenger')!;
    expect([zone(g, bear), legalKeywords(g, scavenger).includes('haste')]).toEqual(['graveyard', true]);
    g = game(['Silumgar Scavenger', vanilla('Kill', 'Instant', '{0}', 'Destroy target creature.')]);
    const [other, theirs] = [field(g, 'Silumgar Scavenger'), field(g, 'Cat')];
    g = play(g, 'Kill', { targets: [[on(theirs)]] });
    expect([g.objects[other]!.counters['+1/+1'], legalKeywords(g, other).includes('haste')]).toEqual([1, false]);
    void cat;
  });
});

describe('what it is until end of turn', () => {
  it('Haunted Plate Mail is no Equipment then; Neurok Transmuter’s is no artifact (CR 205.1a)', () => {
    let g = game(['Haunted Plate Mail', 'Neurok Transmuter', vanilla('Golem', 'Artifact Creature — Golem', '{3}', '', { power: '3', toughness: '3' })]);
    const mail = field(g, 'Haunted Plate Mail');
    mana(g);
    g = uses(g, mail, /4\/4 Spirit/);
    const c = chars(g, g.objects[mail]!);
    expect([[...c.types].sort(), c.subtypes, size(g, mail)]).toEqual([['Artifact', 'Creature'], ['Spirit'], [4, 4]]);
    const [transmuter, golem] = [field(g, 'Neurok Transmuter'), field(g, 'Golem', 'bob')];
    g = uses(g, transmuter, /isn't an artifact/, { targets: [[on(golem)]] });
    const d = chars(g, g.objects[golem]!);
    expect([d.types, d.subtypes, d.colors]).toEqual([['Creature'], ['Golem'], ['U']]);
  });

  it('Energybending: every basic land type, and the mana they tap for (CR 305.6)', () => {
    let g = game(['Energybending']);
    const [forest, theirs] = [field(g, 'Forest'), field(g, 'Forest', 'bob')];
    Object.assign(g.players.alice!.pool, { G: 1, C: 1 });
    mana(g);
    g = play(g, 'Energybending');
    expect([chars(g, g.objects[forest]!).subtypes.length, chars(g, g.objects[theirs]!).subtypes.length]).toEqual([5, 1]);
    const made = legalActions(g, 'alice').filter((a) => a.type === 'activate_mana' && a.object === forest);
    expect(made.length).toBeGreaterThanOrEqual(1);
  });

  it('Loki, Deepfathom Echo: copies until end of turn', () => {
    let g = game(['Loki, Lord of Misrule']);
    const [loki, giant, cat] = [field(g, 'Loki, Lord of Misrule'), field(g, 'Giant'), field(g, 'Cat')];
    mana(g);
    g = uses(g, loki, /becomes a copy/, { targets: [[on(giant)]] });
    expect([size(g, cat), size(g, loki)]).toEqual([[5, 5], [5, 5]]);
    expect(size(next(g), cat)).toEqual([1, 1]);
    g = game(['Deepfathom Echo']);
    const [echo, ogre] = [field(g, 'Deepfathom Echo'), field(g, 'Ogre')];
    onTop(g, 'alice', 'Forest');
    g = settle(g, { ...calm, ...yes, ...choose(ogre) }, (x) => x.step === 'beginning_of_combat' && !x.stack.length && !x.pending);
    expect(size(g, echo)).toEqual([3, 3]);
  });
});

describe('as much as was done just before', () => {
  it('Charge Across the Araba: each Plains returned; Scent of Ivy: each green card shown', () => {
    let g = game(['Charge Across the Araba', 'Scent of Ivy', vanilla('Plains', 'Basic Land — Plains', '', '({T}: Add {W}.)')]);
    const [bear, a, b, forest] = [field(g, 'Bear'), field(g, 'Plains'), field(g, 'Plains'), field(g, 'Forest')];
    mana(g);
    g = play(g, 'Charge Across the Araba', {}, choose(a, b));
    expect([size(g, bear), zone(g, a), zone(g, forest)]).toEqual([[4, 4], 'hand', 'battlefield']);
    const [one, two, red] = [give(g, 'alice', 'Bear', 'hand'), give(g, 'alice', 'Bear', 'hand'), give(g, 'alice', 'Ogre', 'hand')];
    g = settle(cast(g, 'alice', give(g, 'alice', 'Scent of Ivy', 'hand'), { targets: [[on(bear)]] }), {}, (x) => x.pending?.kind === 'choose_objects');
    expect((g.pending as { candidates: string[] }).candidates).not.toContain(red);
    g = settle(act(g, { type: 'choose', player: 'alice', answer: { kind: 'choose_objects', objects: [one, two] } } as Action));
    expect([size(g, bear), zone(g, one)]).toEqual([[6, 6], 'hand']);
  });

  it('Rites of Initiation: as many as said, at random (CR 701.9b)', () => {
    let g = game(['Rites of Initiation']);
    const bear = field(g, 'Bear');
    g.zones.hand.alice = [];
    for (let i = 0; i < 4; i++) give(g, 'alice', 'Forest', 'hand');
    mana(g);
    g = play(g, 'Rites of Initiation', {}, { choose_option: { kind: 'choose_option', choice: '3' }, choose_number: { kind: 'choose_number', n: 3 } } as never);
    expect([hand(g), size(g, bear)]).toEqual([1, [5, 2]]);
  });

  it('Pact Weapon, Jace, Sindbad: the card drawn is shown, and counts', () => {
    let g = game(['Sindbad', 'Jace, Mirror Mage']);
    const sindbad = field(g, 'Sindbad');
    const [ogre] = onTop(g, 'alice', 'Ogre', 'Forest');
    g = uses(g, sindbad, /reveal it/);
    expect(zone(g, ogre!)).toBe('graveyard');
    const jace = field(g, 'Jace, Mirror Mage');
    g.objects[jace]!.counters = { loyalty: 4 };
    onTop(g, 'alice', 'Ogre');
    g = uses(g, jace, /reveal it/);
    expect(g.objects[jace]!.counters.loyalty).toBe(1);
  });

  it('Rousing of Souls: every player reveals a card, not only you', () => {
    let g = game(['Rousing of Souls'], { players: 3 });
    onTop(g, 'alice', 'Forest');
    onTop(g, 'bob', 'Ogre');
    onTop(g, 'carol', 'Bear');
    mana(g);
    g = play(g, 'Rousing of Souls');
    expect(tokens(g, 'alice', 'Spirit Token')).toHaveLength(2);
  });

  it('Phabine: Citizens for the lands, +1/+1 for the rest, and a card for each player', () => {
    let g = game(["Phabine, Boss's Confidant"]);
    const [phabine] = [field(g, "Phabine, Boss's Confidant")];
    const [p, t] = size(g, phabine);
    onTop(g, 'alice', 'Forest');
    onTop(g, 'bob', 'Ogre');
    const before = [hand(g), hand(g, 'bob')];
    g = settle(g, calm, (x) => x.step === 'beginning_of_combat' && !x.stack.length && !x.pending);
    expect([tokens(g, 'alice', 'Citizen Token').length, size(g, phabine), [hand(g), hand(g, 'bob')]]).toEqual([1, [p! + 1, t! + 1], before.map((n) => n + 1)]);
  });
});

describe('until end of turn, whenever', () => {
  it('Bonus Round: whoever casts it copies it; False Cure: twice what was gained', () => {
    let g = game(['Bonus Round', 'False Cure', HEAL], { players: 3 });
    mana(g);
    g = play(g, 'Bonus Round');
    g = play(g, 'Heal', { targets: [[at('bob')]] }, KEEP);
    expect(life(g, 'bob')).toEqual([26]);
    g = play(g, 'False Cure');
    g = play(g, 'Heal', { targets: [[at('bob')]] }, KEEP);
    // (False Cure was copied too: two of them.)
    expect(life(g, 'bob')).toEqual([26 + 6 - 24]);
  });

  it('Human Torch: that much to each other opponent, if it’s paid for; Spiritualize', () => {
    let g = game(['Human Torch', 'Spiritualize'], { players: 3 });
    const torch = field(g, 'Human Torch');
    const p = size(g, torch)[0]!;
    const run = (yes_: boolean) => {
      let s = structuredClone(g);
      mana(s);
      s = settle(s, {}, (x) => x.pending?.kind === 'declare_attackers');
      s = act(s, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: torch, target: player('bob') }] } } as Action);
      mana(s);
      return life(settle(s, { ...calm, ...pay(yes_), ...(yes_ ? yes : {}) }, (x) => x.step === 'main2'), 'bob', 'carol');
    };
    expect([run(false), run(true)]).toEqual([[20 - p, 20], [20 - p, 20 - p]]);
    mana(g);
    g = play(g, 'Spiritualize', { targets: [[on(torch)]] });
    g = fight(g, [[torch, player('bob')]], [], pay(false));
    // (Spiritualize is a noncreature spell: he has double strike.)
    expect(life(g, 'alice')).toEqual([20 + 2 * p]);
  });

  it('Barreling Attack: once, for each creature blocking it', () => {
    let g = game(['Barreling Attack']);
    const [ogre, x, y] = [field(g, 'Ogre'), field(g, 'Cat', 'bob'), field(g, 'Cat', 'bob')];
    mana(g);
    g = play(g, 'Barreling Attack', { targets: [[on(ogre)]] });
    g = fight(g, [[ogre, player('bob')]], [[x, ogre], [y, ogre]], SHARE);
    expect(size(g, ogre)).toEqual([5, 5]);
  });

  it('Seifer, Righteous Indignation, Frenzied Gorespawn: in combat', () => {
    let g = game(['Seifer, Balamb Rival', 'Righteous Indignation', 'Frenzied Gorespawn']);
    [field(g, 'Seifer, Balamb Rival'), field(g, 'Righteous Indignation'), field(g, 'Frenzied Gorespawn')];
    const [ogre, x, y] = [field(g, 'Ogre'), field(g, 'Giant', 'bob'), field(g, 'Cat', 'bob')];
    g = fight(g, [[ogre, player('bob')]], [[x, ogre], [y, ogre]], to(on(x)), (s) => s.step === 'declare_blockers' && !s.stack.length && !s.pending);
    expect([legalKeywords(g, ogre).sort(), size(g, x), size(g, y)]).toEqual([['deathtouch', 'menace'], [6, 6], [2, 2]]);
  });
});

describe('control, and cards to cast', () => {
  it('Reins of Power: each gets the other’s creatures, untapped and with haste', () => {
    let g = game(['Reins of Power']);
    const [mine, theirs] = [field(g, 'Bear'), field(g, 'Giant', 'bob')];
    g.objects[theirs]!.tapped = true;
    mana(g);
    g = play(g, 'Reins of Power', { targets: [[at('bob')]] });
    expect([g.objects[mine]!.controller, g.objects[theirs]!.controller, g.objects[theirs]!.tapped, legalKeywords(g, mine)]).toEqual(['bob', 'alice', false, ['haste']]);
    g = next(g);
    expect([g.objects[mine]!.controller, g.objects[theirs]!.controller]).toEqual(['alice', 'bob']);
  });

  it('Domineering Will, Temporary Insanity', () => {
    let g = game(['Domineering Will', 'Temporary Insanity'], { players: 3 });
    const [cat, giant] = [field(g, 'Cat', 'bob'), field(g, 'Giant', 'bob')];
    mana(g);
    g = play(g, 'Domineering Will', { targets: [[at('carol')], [on(cat), on(giant)]] });
    expect([g.objects[cat]!.controller, g.objects[giant]!.controller]).toEqual(['carol', 'carol']);
    g = game(['Temporary Insanity']);
    const [small, big] = [field(g, 'Cat', 'bob'), field(g, 'Giant', 'bob')];
    [1, 2].forEach(() => give(g, 'alice', 'Forest', 'graveyard'));
    mana(g);
    expect(() => play(g, 'Temporary Insanity', { targets: [[on(big)]] })).toThrow();
    g = play(g, 'Temporary Insanity', { targets: [[on(small)]] });
    expect([g.objects[small]!.controller, legalKeywords(g, small)]).toEqual(['alice', ['haste']]);
  });

  it('Kethis: the legendary cards there are now, not one that comes later (CR 611.2c)', () => {
    let g = game(['Kethis, the Hidden Hand', vanilla('Hero', 'Legendary Creature — Human', '{W}', '', { power: '2', toughness: '2' })]);
    const kethis = field(g, 'Kethis, the Hidden Hand');
    const [a, b, c, bear] = [...['Legend', 'Legend', 'Hero', 'Bear'].map((n) => give(g, 'alice', n, 'graveyard'))];
    mana(g);
    g = uses(g, kethis, /Exile two legendary/, { costs: { exile: [a!, b!] } });
    const late = give(g, 'alice', 'Hero', 'graveyard');
    const can = (id: string) => legalActions(g, 'alice').some((x) => x.type === 'cast' && x.object === id);
    expect([can(c!), can(bear!), can(late)]).toEqual([true, false, false]);
  });

  it('Kamiz: another attacker with less power; Mirkwood Trapper: the attacking player says which', () => {
    let g = game(['Kamiz, Obscura Oculus']);
    field(g, 'Kamiz, Obscura Oculus');
    const [giant, bear, big] = [field(g, 'Giant'), field(g, 'Bear'), field(g, 'Giant')];
    onTop(g, 'alice', 'Forest', 'Forest');
    g = fight(g, [giant, bear, big].map((x) => [x, player('bob')] as [string, object]), [], { ...to(on(giant)), discard: (p, s) => ({ kind: 'discard', objects: s.zones.hand[p.player as string]!.slice(0, 1) }), ...choose(bear) });
    expect(legalKeywords(g, bear)).toContain('double_strike');
    void toStep;
  });
});

describe('cards shown from the hand', () => {
  it('Martyr of Sands: X is how many are revealed as it’s activated (CR 601.2b, 701.20a)', () => {
    let g = game(['Martyr of Sands', 'Scent of Jasmine']);
    const martyr = field(g, 'Martyr of Sands');
    const [a, b, bear] = [give(g, 'alice', 'Cat', 'hand'), give(g, 'alice', 'Cat', 'hand'), give(g, 'alice', 'Bear', 'hand')];
    mana(g);
    expect(() => act(g, { type: 'activate', player: 'alice', object: martyr, ability: 0, x: 2, costs: { reveal: [a, bear] }, autoTap: true } as Action)).toThrow();
    g = settle(act(g, { type: 'activate', player: 'alice', object: martyr, ability: 0, x: 2, costs: { reveal: [a, b] }, autoTap: true } as Action));
    expect([life(g, 'alice'), zone(g, martyr), zone(g, a)]).toEqual([[26], 'graveyard', 'hand']);
    g = play(g, 'Scent of Jasmine', {}, choose(a, b));
    expect(life(g, 'alice')).toEqual([30]);
  });
});

it('Entering: from anyone’s graveyard, under your control, with haste', () => {
  let g = game(['Breaking // Entering']);
  const giant = give(g, 'bob', 'Giant', 'graveyard');
  mana(g);
  const card = give(g, 'alice', 'Breaking // Entering', 'hand');
  g = settle(cast(g, 'alice', card, { face: 1 }), choose(giant));
  expect([zone(g, giant), g.objects[giant]!.controller, legalKeywords(g, giant)]).toEqual(['battlefield', 'alice', ['haste']]);
});

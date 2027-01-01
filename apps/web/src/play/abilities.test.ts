import { legalActions, type Action, type GameState } from '@mtg/engine';
import { describe, expect, it } from 'vitest';
import { abilityCounts, abilityRows } from './abilities';
import { clickOutcome } from './click';
import { actionLabel, manaPreview } from '@mtg/host';
import { asYou, narrate } from '@mtg/host';
import { spendText } from '@mtg/host';
import { card, compiled, scene as sceneOf, soloSetup } from './testkit';

// What the table shows for a permanent's abilities and for mana: every ability of a card with several (usable or
// not), what a mana ability really adds, and the mana in the log.
const cards = compiled([
  // (The sample set's Kinnan has an older wording of its first line.)
  card('Kinnan, Bonder Prodigy', 'Legendary Creature — Human Druid', '{G}{U}', 'Whenever you tap a nonland permanent for mana, add one mana of any type that permanent produced.\n{5}{G}{U}: Look at the top five cards of your library. You may put a non-Human creature card from among them onto the battlefield. Put the rest on the bottom of your library in a random order.', ['2', '2']),
  card('Shang-Chi, Master of Kung Fu', 'Legendary Creature — Human Warrior Hero', '{1}{G}', 'You may activate abilities of creatures you control as though those creatures had haste.\n{T}: Add two mana of any one color. Spend this mana only to activate abilities of creature sources.', ['2', '2']),
  card('Devoted Druid', 'Creature — Elf Druid', '{1}{G}', '{T}: Add {G}.\nPut a -1/-1 counter on this creature: Untap this creature.', ['0', '2']),
  card('Basalt Monolith', 'Artifact', '{3}', "This artifact doesn't untap during your untap step.\n{T}: Add {C}{C}{C}.\n{3}: Untap this artifact."),
  card('Mox Amber', 'Legendary Artifact', '{0}', '{T}: Add one mana of any color among legendary creatures and planeswalkers you control.'),
  { ...card('Yisan, the Wanderer Bard', 'Legendary Creature — Human Rogue', '{2}{G}', '', ['2', '3']), colors: ['G'] },
  card("Ashnod's Altar", 'Artifact', '{3}', 'Sacrifice a creature: Add {C}{C}.'),
  card('Rest in Peace', 'Enchantment', '{1}{W}', 'If a card or token would be put into a graveyard from anywhere, exile it instead.'),
  card('Darksteel Colossus', 'Artifact Creature — Golem', '{11}', "Trample, indestructible\nIf Darksteel Colossus would be put into a graveyard from anywhere, reveal Darksteel Colossus and shuffle it into its owner's library instead.", ['11', '11']),
]);
const setup = soloSetup(['Kinnan, Bonder Prodigy', 'Shang-Chi, Master of Kung Fu', 'Devoted Druid', 'Basalt Monolith', 'Grizzly Bears', 'Llanowar Elves', 'Mox Amber', 'Yisan, the Wanderer Bard', "Ashnod's Altar", 'Rest in Peace', 'Darksteel Colossus']);
const scene = (battlefield: string[], hand: string[] = [], myTurn = 2) => sceneOf(setup, cards, battlefield, hand, myTurn);
const of = (g: GameState, id: string) => legalActions(g, 'p1').filter((a) => 'object' in a && a.object === id);
const rows = (g: GameState, id: string) => abilityRows(g, 'p1', id, of(g, id)).map((r) => `${r.text} => ${r.actions.length ? `${r.actions.length} way${r.actions.length > 1 ? 's' : ''}` : r.why}`);

describe('a permanent’s menu lists every activated ability it has', () => {
  it('both of Devoted Druid’s abilities, usable or not', () => {
    const s = scene(['Kinnan, Bonder Prodigy', 'Devoted Druid', 'Forest']);
    const druid = s.id('Devoted Druid');
    expect(abilityCounts(s.g, 'p1', druid)).toEqual({ abilities: 2, nonMana: 1 });
    expect(rows(s.g, druid)).toEqual(['{T}: Add {G}. => 1 way', 'Put a -1/-1 counter on this creature: Untap this creature. => 1 way']);
    // Tapped for mana: the mana ability stays in the list, with why it can't be used.
    s.run(of(s.g, druid).find((a) => a.type === 'activate_mana')!);
    expect(rows(s.g, druid)).toEqual(['{T}: Add {G}. => Tapped', 'Put a -1/-1 counter on this creature: Untap this creature. => 1 way']);
    // One usable ability left, and the click still opens the menu rather than untapping the Druid at once.
    expect(clickOutcome(of(s.g, druid), [], abilityCounts(s.g, 'p1', druid))).toEqual({ kind: 'menu' });
  });

  it('says why an ability can’t be used: summoning sick, not enough mana, not your move', () => {
    const sick = scene(['Kinnan, Bonder Prodigy', 'Devoted Druid', 'Forest'], [], 1);
    expect(rows(sick.g, sick.id('Devoted Druid'))[0]).toBe('{T}: Add {G}. => Summoning sick');
    const kinnan = sick.id('Kinnan, Bonder Prodigy');
    expect(rows(sick.g, kinnan)).toEqual([expect.stringMatching(/^\{5\}\{G\}\{U\}: Look at the top five cards.* => Not enough mana$/)]);
    // A single ability that can't be used: the click opens the menu to say so. A land that's tapped stays quiet.
    expect(clickOutcome([], [], abilityCounts(sick.g, 'p1', kinnan))).toEqual({ kind: 'menu' });
    const forest = sick.id('Forest');
    sick.run(of(sick.g, forest)[0]!);
    expect(clickOutcome(of(sick.g, forest), [], abilityCounts(sick.g, 'p1', forest))).toEqual({ kind: 'none' });
    // Somebody else's permanent has no menu of abilities.
    expect(abilityRows(sick.g, 'p2', kinnan, [])).toEqual([]);
    expect(abilityCounts(sick.g, 'p2', kinnan)).toEqual({ abilities: 0, nonMana: 0 });
  });

  it('CR 106.5: a mana ability with nothing to add is offered, says so, and is never a single click', () => {
    const idle = (g: GameState) => (a: Action) => a.type === 'activate_mana' && !manaPreview(g, a);
    const none = scene(['Mox Amber', 'Grizzly Bears']);
    const mox = none.id('Mox Amber');
    expect(of(none.g, mox)).toHaveLength(1);
    expect(actionLabel(none.g, of(none.g, mox)[0]!)).toBe('{T}: Add one mana of any color among legendary creatures and planeswalkers you control. (no mana right now)');
    expect(clickOutcome(of(none.g, mox), [], abilityCounts(none.g, 'p1', mox), idle(none.g))).toEqual({ kind: 'menu' });
    // With a legend of one color, it is the one thing to do, and the click does it.
    const one = scene(['Mox Amber']);
    // (Wherever the shuffle left it: the scene only fetches from the library.)
    const yisan = Object.values(one.g.objects).find((x) => x.owner === 'p1' && x.card === 'Yisan, the Wanderer Bard')!;
    if (yisan.zone !== 'battlefield') one.run({ type: 'manual', player: 'p1', op: { kind: 'move', object: yisan.id, to: 'battlefield' } });
    const listed = of(one.g, one.id('Mox Amber'));
    expect(listed.map((a) => actionLabel(one.g, a))).toEqual(['Add {G}']);
    expect(clickOutcome(listed, [], abilityCounts(one.g, 'p1', one.id('Mox Amber')), idle(one.g))).toEqual({ kind: 'act', action: listed[0] });
  });

  it('a permanent with one ability still does it on a click; one with nothing to do does nothing', () => {
    const s = scene(['Llanowar Elves', 'Forest']);
    const elves = s.id('Llanowar Elves');
    const listed = of(s.g, elves);
    expect(clickOutcome(listed, [], abilityCounts(s.g, 'p1', elves))).toEqual({ kind: 'act', action: listed[0] });
    expect(clickOutcome([], [])).toEqual({ kind: 'none' });
  });
});

describe('what a mana ability adds is shown in full', () => {
  it('Shang-Chi with Kinnan: two of the colour, and one more from Kinnan', () => {
    const s = scene(['Kinnan, Bonder Prodigy', 'Shang-Chi, Master of Kung Fu']);
    const shang = s.id('Shang-Chi, Master of Kung Fu');
    const green = of(s.g, shang).find((a) => a.type === 'activate_mana' && a.choice === 'G') as Extract<Action, { type: 'activate_mana' }>;
    expect(actionLabel(s.g, green)).toBe('Add {G}{G}, and {G} from Kinnan');
    expect(manaPreview(s.g, green)).toEqual({ own: ['G', 'G'], spend: { abilities: { types: ['Creature'] } }, extra: [{ from: 'Kinnan', mana: ['G'] }] });
    // The log says both, and what the two can be spent on.
    const before = s.g;
    const r = s.run(green);
    const lines = narrate(before, r.state, r.events, () => 0).map((l) => asYou(l.text));
    expect(lines).toEqual(['You tap Shang-Chi, Master of Kung Fu for {G}{G} (only for creature abilities).', 'Kinnan, Bonder Prodigy adds {G}.']);
  });

  it('without Kinnan it is just the two; a plain land is "Add {G}"', () => {
    const s = scene(['Shang-Chi, Master of Kung Fu', 'Forest']);
    const blue = of(s.g, s.id('Shang-Chi, Master of Kung Fu')).find((a) => a.type === 'activate_mana' && a.choice === 'U')!;
    expect(actionLabel(s.g, blue)).toBe('Add {U}{U}');
    expect(actionLabel(s.g, of(s.g, s.id('Forest'))[0]!)).toBe('Add {G}');
  });

  it('mana tapped for automatically while a spell is cast isn’t narrated, but what Kinnan adds is', () => {
    const s = scene(['Kinnan, Bonder Prodigy', 'Basalt Monolith', 'Forest'], ['Grizzly Bears']);
    const bears = Object.values(s.g.objects).find((o) => o.card === 'Grizzly Bears' && o.zone === 'hand')!.id;
    const cast = legalActions(s.g, 'p1').find((a) => a.type === 'cast' && a.object === bears)!;
    const before = s.g;
    const r = s.run(cast);
    const lines = narrate(before, r.state, r.events, () => 0).map((l) => asYou(l.text));
    expect(lines[0]).toBe('You cast Grizzly Bears.');
    expect(lines).toContain('Kinnan, Bonder Prodigy adds {C}.');
    expect(lines.some((l) => /taps? Basalt Monolith/.test(l))).toBe(false);
  });
});

describe('what restricted mana is for, in a few words', () => {
  it('a mana ability that will stop to ask which replacement effect applies still says what it adds', () => {
    // Sacrificing the Colossus: its own "shuffle it into its owner's library instead", or Rest in Peace — a question
    // for the player when it is done. The button is worked out with nothing asked.
    const s = scene(["Ashnod's Altar", 'Rest in Peace', 'Darksteel Colossus']);
    const altar = of(s.g, s.id("Ashnod's Altar"));
    expect(altar).toHaveLength(1);
    expect(manaPreview(s.g, altar[0] as Extract<Action, { type: 'activate_mana' }>)?.own).toEqual(['C', 'C']);
    expect(actionLabel(s.g, altar[0]!)).toBe('Add {C}{C}');
    const r = s.run(altar[0]!);
    expect(r.state.pending).toMatchObject({ kind: 'choose_option', player: 'p1', text: expect.stringMatching(/^Darksteel Colossus would die/) });
  });

  it('reads like the card', () => {
    expect(spendText({ abilities: { types: ['Creature'] } })).toBe('creature abilities');
    expect(spendText({ spells: { types: ['Creature'] } })).toBe('creature spells');
    expect(spendText({ spells: { types: ['Creature'] }, abilities: { types: ['Creature'] } })).toBe('creature spells and abilities');
    expect(spendText({ spells: { types: ['Instant', 'Sorcery'] } })).toBe('instant or sorcery spells');
    expect(spendText({ spells: { subtypes: ['Dragon'], types: ['Creature'] } })).toBe('Dragon creature spells');
    expect(spendText({ spells: { supertypes: ['Legendary'] } })).toBe('legendary spells');
    expect(spendText({ abilities: {} })).toBe('abilities');
    // A Powerstone.
    expect(spendText({ spells: { types: ['Artifact'] }, abilities: {}, special: ['unlock', 'face_up'], other: true })).toBe('anything but nonartifact spells');
    // Jeweled Lotus, Lord of the Forsaken, Helga, Cultivator Drone, Meeting of the Five.
    expect(spendText({ spells: { commander: true, owner: 'you' } } as never)).toBe('commander spells');
    expect(spendText({ spells: { castFromZone: 'graveyard', owner: 'you' } } as never)).toBe('spells from your graveyard');
    expect(spendText({ spells: { anyOf: [{ manaValue: { op: 'ge', n: 4 }, types: ['Creature'] }, { types: ['Creature'], xInCost: true }] } } as never)).toBe('creature spells with mana value 4 or more or creature spells with {X}');
    expect(spendText({ spells: { colorless: true }, abilities: { colorless: true }, marked: ['C'] } as never)).toBe('colorless spells and abilities or costs with {C}');
    expect(spendText({ spells: { anyOf: [{ exactColors: ['W', 'U', 'B'] }, { exactColors: ['W', 'U', 'R'] }] } } as never)).toBe('spells of exactly three colors');
  });
});

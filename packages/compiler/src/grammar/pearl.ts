import type { EffectNode, Ref } from '@mtg/schema';
import { as } from './brink.js';
import { aimed, like, reflexive, said, stat, when } from './loose.js';
import { all, choose } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, mv, node, rule, SELF, triggered } from './rarer.js';
import { CREATED, move, YOU, type Reader } from './whole.js';

/** The most played cards that were still by hand, seventh round. */

const ref = (x: object): Ref => x as unknown as Ref;
const CHOSEN: Ref = { ref: 'chosen_permanent' };
const ward = (): { [key: string]: unknown } => ({ id: 'ward', cost: '{1}', abilities: [triggered('Ward {1}', { type: 'becomes_target', subject: SELF, by: 'opponent' }, [node('unless_pays', { payer: { ref: 'trigger_player' }, cost: '{1}', effects: [node('counter', { what: IT })] })])] });
/** "Choose a …": kept with the permanent the ability is of. */
const keep = (filter: object): EffectNode => node('choose_object', { filter, scope: 'source' });
const BOTH = ['activated', 'triggered'];
/** "Is the chosen color", of a commander, wherever it is. */
const drawn = (words: string, text: string) => as(`When ~ dies, ${words}`, (a) => a.kind === 'triggered' && { trigger: { type: 'did', what: 'revealed_draw', who: 'you', subject: all({ types: ['Instant', 'Sorcery'] }) } as never }, text);
const mayReveal = () => rule({ type: 'player_rule', who: 'you', rule: 'may_reveal_first_draw' }, 'You may reveal the first card you draw each turn as you draw it.');
/** "For each {U}{U} spent to cast it". */
const pairs = (color: string) => ({ kind: 'mana_spent', of: SELF, colors: [color], half: 'down' });

export const PEARL: Reader[] = [
  // Mystic Reflection.
  [
    /^Choose target nonlegendary creature\. The next time one or more creatures or planeswalkers enter this turn, they enter as copies of the chosen creature\.$/,
    (m, b) => {
      const of = aimed(b, { what: 'object', filter: { zone: 'battlefield', ...CREATURE, notSupertypes: ['Legendary'] }, text: 'target nonlegendary creature' });
      const enters = rule({ type: 'enters_copying', filter: { types: ['Creature', 'Planeswalker'] }, of }, m[0]!);
      return [node('standing_rule', { until: 'eot', abilities: [enters] })];
    },
  ],
  // Infinite Reflection.
  [
    /^Each other nontoken creature you control becomes a copy of that creature\.$/,
    () => {
      const host: Ref = { ref: 'attached' };
      return [node('become_copy', { what: all(like({ ...CREATURE, token: false, controller: 'you', otherThan: host })), of: host })];
    },
  ],
  // God-Eternal Kefnet.
  [/^Copy that card and you may cast the copy\. That copy costs \{2\} less to cast\.$/, () => [node('cast_copy_of', { what: IT, pay: 'costs', pass: { generic: -2 } })]],
  // Koh, the Face Stealer.
  [/^Choose a creature card exiled with ~\.$/, () => [keep({ zone: 'exile', exiledWithSource: true, ...CREATURE })]],
  // Idris, Soul of the TARDIS.
  [
    /^Exile another artifact you control until ~ leaves the battlefield\.$/,
    () => [choose(all({ types: ['Artifact'], controller: 'you', other: true }), { amount: 1, then: [move(CREATED, 'exile', { until: 'source_leaves' })] })],
  ],
  // Grell Philosopher.
  [
    /^Each Horror you control gains all activated abilities of target artifact an opponent controls until end of turn\. You may spend blue mana as though it were mana of any color to activate those abilities\.$/,
    (_, b) => {
      const abilitiesOf = aimed(b, { what: 'object', filter: { zone: 'battlefield', types: ['Artifact'], controller: 'opponent' }, text: 'target artifact an opponent controls' });
      return [node('modify', { what: all({ subtypes: ['Horror'], controller: 'you' }), abilitiesOf, anyColor: 'U', until: 'eot' })];
    },
  ],
  // Lwaxana Troi, Charming Guest.
  [
    /^Choose another target creature you control\. For as long as ~ remains tapped, if a triggered ability of that creature triggers, that ability triggers an additional time\.$/,
    (_, b) => [node('modify', { what: aimed(b, { what: 'object', filter: { zone: 'battlefield', ...CREATURE, controller: 'you', other: true }, text: 'another target creature you control' }), rules: ['triggers_again'], until: 'source_tapped' })],
  ],
  // Bladecoil Serpent.
  [/^For each \{U\}\{U\} spent to cast it, draw a card\.$/, () => [node('draw', { amount: pairs('U'), who: YOU })]],
  [/^For each \{B\}\{B\} spent to cast it, each opponent discards a card\.$/, () => [node('discard', { amount: pairs('B'), who: { ref: 'players', who: 'opponents' } })]],
  [
    /^For each \{R\}\{R\} spent to cast it, it gets \+1\/\+0 and gains trample and haste until end of turn\.$/,
    () => [when(amountIs(pairs('R'), 'ge', 1), [node('modify', { what: SELF, power: pairs('R'), toughness: 0, keywords: [{ id: 'trample' }, { id: 'haste' }], until: 'eot' })])],
  ],
  // Clay Champion.
  [
    /^Choose up to two other target creatures you control\. For each \{W\}\{W\} spent to cast (?:this creature|~), put a \+1\/\+1 counter on each of them\.$/,
    (_, b) => {
      const those = aimed(b, { what: 'object', filter: { zone: 'battlefield', ...CREATURE, controller: 'you', other: true }, count: 2, upTo: true, text: 'up to two other target creatures you control' });
      return [node('add_counters', { what: those, counter: '+1/+1', amount: pairs('W') })];
    },
  ],
  // Comet, Stellar Pup.
  [
    /^~ deals damage equal to the number of loyalty counters on (?:him|~) to a creature or player, then remove two loyalty counters from ~\.$/,
    (_, b) => {
      const amount = { kind: 'counters', of: SELF, counter: 'loyalty' };
      const off = said('Remove two loyalty counters from ~.', b);
      const player = [node('choose_opponent', { anyPlayer: true }), node('deal_damage', { amount, to: { ref: 'chosen_opponent' } })];
      const creature = [choose(all(CREATURE), { amount: 1, then: [node('deal_damage', { amount, to: CREATED })] })];
      return off && [node('choose_one', { labels: ['Player', 'Creature'], options: [player, creature] }), ...off];
    },
  ],
  [
    /^(Put a loyalty counter on ~), and you may activate ~'s loyalty ability two more times this turn\.$/,
    (m, b) => {
      const one = said(m[1]!, b);
      return one && [...one, node('modify', { what: SELF, rules: ['loyalty_again', 'loyalty_again'], until: 'eot' })];
    },
  ],
  [
    /^(Remove a loyalty counter from ~), then return a card with mana value 2 or less from your graveyard to your hand\.$/,
    (m, b) => {
      const one = said(`${m[1]}.`, b);
      const those = all({ zone: 'graveyard', owner: 'you', manaValue: { op: 'le', n: 2 } });
      return one && [...one, choose(those, { amount: 1, then: [move(CREATED, 'hand')] })];
    },
  ],
  // Loathsome Troll.
  [/^Put (?:this card|~) on top of your library\.$/, () => [move(SELF, 'library', { position: 'top' })]],
  [/^Return (?:this card|~) to the battlefield tapped\.$/, () => [move(SELF, 'battlefield', { tapped: true })]],
  // Nihiloor.
  [
    /^For each opponent, tap up to one untapped creature you control\. When you do, gain control of target creature that player controls with power less than or equal to the tapped creature's power for as long as you control ~\.$/,
    (m) => {
      const least = stat(CREATED, 'power');
      const target = { what: 'object', filter: { zone: 'battlefield', ...CREATURE, controlledBy: EACH, power: { op: 'le', n: least } }, text: "target creature that player controls with power less than or equal to the tapped creature's power" };
      const take = reflexive(m[0]!, [node('gain_control', { what: { ref: 'target', index: 0 }, until: 'source_controlled' })], [target as never]);
      const tap = choose(all({ ...CREATURE, controller: 'you', tapped: false }), { amount: 1, optional: true, then: [node('tap', { what: CREATED }), take] });
      return [node('for_each', { players: { ref: 'players', who: 'opponents' }, effects: [tap] })];
    },
  ],
  [
    /^You gain 2 life and that player loses 2 life\.$/,
    () => [node('gain_life', { amount: 2, who: YOU }), node('lose_life', { amount: 2, who: { ref: 'owner_of', of: IT } })],
  ],
];

export const PEARL_LINES: OtherWords[] = [
  // Essence of the Wild.
  [/^Creatures you control enter as a copy of ~\.$/, (m) => [rule({ type: 'enters_copying', filter: { ...CREATURE, controller: 'you' }, of: SELF }, m[0]!)]],
  // Infinite Reflection.
  [/^Nontoken creatures you control enter as a copy of enchanted creature\.$/, (m) => [rule({ type: 'enters_copying', filter: { ...CREATURE, token: false, controller: 'you' }, of: { ref: 'attached' } }, m[0]!)]],
  [
    /^When ~ enters attached to a creature, each other nontoken creature you control becomes a copy of that creature\.$/,
    (m) => [as('When ~ enters, each other nontoken creature you control becomes a copy of that creature.', (a) => a.kind === 'triggered' && { trigger: { ...a.trigger, while: cond('is', { of: { ref: 'attached' }, filter: CREATURE }) } as never }, m[0]!)],
  ],
  // God-Eternal Kefnet; Inquisitor Eisenhorn.
  [
    /^You may reveal the first card you draw each turn as you draw it\. Whenever you reveal an instant or sorcery card this way, (.+)$/,
    (m) => [{ ...mayReveal(), text: m[0]! } as never, drawn(m[1]!, m[0]!)],
  ],
  // The Prismatic Piper; Faceless One; Clara Oswald.
  [
    /^If ~ is your commander, choose a color before the game begins\. ~ is the chosen color\.$/,
    (m) => [rule({ type: 'commander_color' }, m[0]!)],
  ],
  // Scheming Fence.
  [
    /^As ~ enters, you may choose a nonland permanent\.$/,
    (m) => [rule({ type: 'as_enters', choice: 'do', effects: [node('may', { effects: [keep({ zone: 'battlefield', notTypes: ['Land'], other: true })] })] }, m[0]!)],
  ],
  [/^Activated abilities of the chosen permanent can't be activated\.$/, (m) => [rule({ type: 'continuous', affected: CHOSEN, rules: ['cant_activate'] }, m[0]!)]],
  [
    /^~ has all activated abilities of the chosen permanent except for loyalty abilities\. You may spend mana as though it were mana of any color to activate those abilities\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, abilitiesOf: CHOSEN, except: 'loyalty', anyColor: true }, m[0]!)],
  ],
  // Koh, the Face Stealer.
  [/^~ has all activated and triggered abilities of the last chosen card\.$/, (m) => [rule({ type: 'continuous', affected: SELF, abilitiesOf: CHOSEN, only: BOTH }, m[0]!)]],
  // Idris, Soul of the TARDIS.
  [
    /^~ has all activated and triggered abilities of the exiled card and gets \+X\/\+X, where X is the exiled card's mana value\.$/,
    (m) => {
      const it = ref({ ref: 'exiled_with' });
      return [rule({ type: 'continuous', affected: SELF, abilitiesOf: it, only: BOTH }, m[0]!), rule({ type: 'continuous', affected: SELF, power: mv(it), toughness: mv(it) }, m[0]!)];
    },
  ],
  // Sanctuary Blade; Psychic Paper.
  [/^As ~ becomes attached to a creature, choose a color\.$/, (m) => [rule({ type: 'as_attached', effects: [node('choose_value', { choice: 'color' })] }, m[0]!)]],
  [
    /^As ~ becomes attached to a creature, choose a creature card name and a creature type\.$/,
    (m) => [rule({ type: 'as_attached', effects: [node('choose_value', { choice: 'card_name', filter: CREATURE }), node('choose_value', { choice: 'creature_type' })] }, m[0]!)],
  ],
  [
    /^Equipped creature gets \+2\/\+0 and has protection from the last chosen color\.$/,
    (m) => [rule({ type: 'continuous', affected: { ref: 'attached' }, power: 2, toughness: 0, keywords: [{ id: 'protection', text: 'the chosen color' }] }, m[0]!)],
  ],
  [
    /^Equipped creature has ward \{1\}, it can't be blocked, and its name and creature type are the last chosen name and creature type\.$/,
    (m) => [rule({ type: 'continuous', affected: { ref: 'attached' }, keywords: [ward()], rules: ['cant_be_blocked'], setName: 'chosen', creatureTypes: ['chosen'] }, m[0]!)],
  ],
  // Fblthp, Lost on the Range.
  [/^The top card of your library has plot\. The plot cost is equal to its mana cost\.$/, (m) => [rule({ type: 'player_rule', who: 'you', rule: 'top_has_plot' }, m[0]!)]],
  [/^You may plot nonland cards from the top of your library\.$/, (m) => [rule({ type: 'player_rule', who: 'you', rule: 'plot_from_top' }, m[0]!)]],
  // Vizier of Many Faces.
  [
    /^You may have ~ enter as a copy of any creature on the battlefield, except if ~ was embalmed, the token has no mana cost, it's white, and it's a Zombie in addition to its other types\.$/,
    (m) => {
      const embalmed = cond('is', { of: SELF, filter: { embalmed: true } });
      const plain = rule({ type: 'as_enters', choice: 'copy', filter: CREATURE, condition: cond('not', { cond: embalmed }) }, m[0]!);
      return [plain, rule({ type: 'as_enters', choice: 'copy', filter: CREATURE, condition: embalmed, copyExcept: { noManaCost: true, colors: ['W'], addSubtypes: ['Zombie'] } }, m[0]!)];
    },
  ],
  // Market Gnome.
  [
    /^When ~ is exiled from the battlefield while you're activating a craft ability, (.+)$/,
    (m) => [as(`When ~ dies, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: { type: 'did', what: 'exiled_to_craft', subject: SELF } as never }, m[0]!)],
  ],
  // Traveler's Cloak.
  [/^Enchanted creature has landwalk of the chosen type\.$/, (m) => [rule({ type: 'continuous', affected: { ref: 'attached' }, keywords: [{ id: 'landwalk', text: 'the chosen type' }] }, m[0]!)]],
  // Clay Champion.
  [/^~ enters with three \+1\/\+1 counters on it for each \{G\}\{G\} spent to cast it\.$/, (m) => [rule({ type: 'enters_with_counters', counter: '+1/+1', amount: 3, perEach: pairs('G') }, m[0]!)]],
  // Squall, Gunblade Duelist.
  [
    /^Whenever one or more creatures attack one of your opponents, if any of those creatures have power or toughness equal to the chosen number, ~ deals damage equal to its power to defending player\.$/,
    (m) => {
      const such = { ...CREATURE, combat: 'attacking', attackingPlayerRef: { ref: 'trigger_player' }, statIsChosenNumber: 'size' };
      const any = amountIs({ kind: 'count', filter: such }, 'ge', 1);
      return [triggered(m[0]!, { type: 'you_attack', anyone: true, atOpponents: true, perPlayer: true }, [node('deal_damage', { amount: stat(SELF, 'power'), to: { ref: 'trigger_player' } })], { condition: any })];
    },
  ],
  // Nihiloor.
  [
    /^Whenever you attack with a creature an opponent owns, (.+)$/,
    (m) => [as(`When ~ dies, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: { type: 'attacks', subject: all(like({ ...CREATURE, controller: 'you', owner: 'opponent' })) } as never }, m[0]!)],
  ],
];

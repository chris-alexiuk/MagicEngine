import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import { ORIGINALLY_PRINTED } from '../original-names.js';
import { as } from './brink.js';
import { like, PICKED, when } from './loose.js';
import { all, choose, each } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, IT, node, rule, SELF, triggered, whoseIs } from './rarer.js';
import { CREATED, move, MOVED, YOU, type Reader } from './whole.js';

/** The most played cards that were still by hand, thirteenth round. */

const AIMED: Ref = { ref: 'target', index: 0 };
const SECOND: Ref = { ref: 'target', index: 1 };
const HOST: Ref = { ref: 'attached' };
const ref = (x: object): Ref => x as unknown as Ref;
const SPELLS = { types: ['Instant', 'Sorcery'] };
const activated = (text: string, cost: object, effects: EffectNode[], more: object = {}) => ({ kind: 'activated', text, cost, effects, ...more }) as unknown as AbilityNode;
const more = (line: string, change: (a: AbilityNode & Record<string, unknown>) => object | false, text: string) => as(line, change as never, text);
const standing = (text: string, abilities: AbilityNode[], until = 'eot') => node('standing_rule', { until, text, abilities });
/** A trigger that waits: this turn, for the rest of the game, or while its source stays tapped. */
const waits = (until: string, ability: AbilityNode, once = true) => node('turn_trigger', { until, ability, ...(once ? { once: true } : {}) });
const leavesOrUntaps = { type: 'either', of: [{ type: 'leaves', subject: SELF }, { type: 'becomes_tapped', subject: SELF, untapped: true }] };
const creature = (text: string, filter: object = {}) => ({ what: 'object', filter: { zone: 'battlefield', ...CREATURE, ...filter }, text });
/** Nontoken permanents "with a name originally printed in" that expansion (CR 206.3). */
const printedIn = (set: string, filter: object = {}) => ({ ...filter, namedAnyOf: ORIGINALLY_PRINTED[set] });
const RED_SPELL = { ...SPELLS, colors: ['R'] };

export const AMBER: Reader[] = [
  // Reap (CR 601.2c).
  [
    /^Return up to X target cards from your graveyard to your hand, where X is the number of black permanents target opponent controls as you cast (?:this spell|~)\.$/,
    (_, b) => {
      const theirs = { kind: 'count', filter: { colors: ['B'], controlledBy: AIMED } };
      b.targets.push({ what: 'player', player: 'opponent', text: 'target opponent' } as never);
      b.targets.push({ what: 'object', filter: { zone: 'graveyard', owner: 'you' }, upTo: true, countAmount: theirs, text: 'up to X target cards in your graveyard' } as never);
      return [move(SECOND, 'hand')];
    },
  ],
  // Primitive Justice.
  [
    /^Destroy target artifact\. For each additional \{1\}\{R\} you paid, destroy another target artifact\. For each additional \{1\}\{G\} you paid, destroy another target artifact, and you gain 1 life\.$/,
    (_, b) => {
      const artifact = (more_: object = {}, filter: object = {}) => b.targets.push({ what: 'object', filter: { zone: 'battlefield', types: ['Artifact'], ...filter }, text: 'target artifact', ...more_ } as never);
      artifact();
      for (const id of ['red', 'green']) artifact({ countPaid: id, text: `another target artifact for each {1}{${id === 'red' ? 'R' : 'G'}} paid` }, { other: true });
      return [...[0, 1, 2].map((index) => node('destroy', { what: { ref: 'target', index } })), node('gain_life', { amount: { kind: 'paid_times', cost: 'green' }, who: YOU })];
    },
  ],
  // Silhouette.
  [
    /^Choose target creature\. If a spell or ability that targets that creature would cause a source to deal damage to that creature this turn, prevent that damage\.$/,
    (_, b) => {
      b.targets.push(creature('target creature') as never);
      return [node('prevent', { amount: 'all', to: AIMED, targets: true })];
    },
  ],
  // Minamo's Meddling (CR 702.47a).
  [
    /^Counter target spell\. That spell's controller reveals their hand, then discards each card with the same name as a card spliced onto that spell\.$/,
    (_, b) => {
      b.targets.push({ what: 'object', filter: { zone: 'stack' }, text: 'target spell' } as never);
      const they = whoseIs(AIMED);
      return [node('counter', { what: AIMED }), node('look_at_hand', { who: they, reveal: true }), node('discard', { who: they, all: true, amount: 0, filter: { splicedOnto: AIMED } })];
    },
  ],
  // Guardian Angel (CR 116.2c).
  [
    /^Prevent the next X damage that would be dealt to any target this turn\. Until end of turn, you may pay \{1\} any time you could cast an instant\. If you do, prevent the next 1 damage that would be dealt to that permanent or player this turn\.$/,
    (_, b) => {
      b.targets.push({ what: 'any', filter: { types: ['Creature', 'Planeswalker', 'Battle'] }, text: 'any target' } as never);
      const text = '{1}: Prevent the next 1 damage that would be dealt to that permanent or player this turn.';
      const pays = activated(text, { mana: '{1}' }, [node('prevent', { amount: 1, to: AIMED })], { special: true });
      return [node('prevent', { amount: 'X', to: AIMED }), standing(text, [pays])];
    },
  ],
  // Suffocation.
  [
    /^~ deals 4 damage to the controller of the last red instant or sorcery spell that dealt damage to you this turn\.$/,
    () => [node('deal_damage', { amount: 4, to: ref({ ref: 'last_to_hurt', filter: RED_SPELL }) })],
  ],
  // Soul Burn.
  [
    /^~ deals X damage to any target\. You gain life equal to the damage dealt, but not more than the amount of \{B\} spent on X, the player's life total before the damage was dealt, the planeswalker's loyalty before the damage was dealt, or the creature's toughness\.$/,
    (_, b) => {
      b.targets.push({ what: 'any', filter: { types: ['Creature', 'Planeswalker', 'Battle'] }, text: 'any target' } as never);
      const had = [
        { kind: 'life', who: AIMED },
        { kind: 'counters_among', filter: { those: AIMED, types: ['Planeswalker'], notTypes: ['Creature'] }, counter: 'loyalty' },
        { kind: 'count_of', of: AIMED, filter: CREATURE, stat: 'toughness' },
      ];
      const most = [{ kind: 'damage_this_way' }, { kind: 'chosen_number' }, { kind: 'spent_on_x', color: 'B' }];
      return [node('note_number', { amount: { kind: 'sum', parts: had } }), node('deal_damage', { amount: 'X', to: AIMED }), node('gain_life', { amount: { kind: 'least', parts: most }, who: YOU })];
    },
  ],
  // Pyramids.
  [
    /^The next time target land would be destroyed this turn, remove all damage marked on it instead\.$/,
    (_, b) => {
      b.targets.push({ what: 'object', filter: { zone: 'battlefield', types: ['Land'] }, text: 'target land' } as never);
      return [node('spare', { what: AIMED })];
    },
  ],
];

export const AMBER_LINES: OtherWords[] = [
  // City in a Bottle; Golgothian Sylex; Apocalypse Chime (CR 206.3).
  [
    /^Whenever one or more other nontoken permanents with a name originally printed in the (.+) expansion are on the battlefield, their controllers sacrifice them\.$/,
    (m) => {
      const those = printedIn(m[1]!, { token: false, other: true });
      return [triggered(m[0]!, { type: 'state', condition: cond('count', { who: 'all', filter: those, min: 1 }) }, [node('sacrifice', { what: all(like(those)), byController: true })])];
    },
  ],
  [
    /^Players can't cast spells or play lands with a name originally printed in the (.+) expansion\.$/,
    (m) => [rule({ type: 'cast_prohibition', who: 'each', filter: printedIn(m[1]!) }, m[0]!), rule({ type: 'player_rule', who: 'each', rule: 'cant_play_lands', filter: printedIn(m[1]!) }, m[0]!)],
  ],
  [
    /^(\{1\}, \{T\}): Each nontoken permanent with a name originally printed in the (.+) expansion is sacrificed by its controller\.$/,
    (m) => [activated(m[0]!, { mana: '{1}', tap: true }, [node('sacrifice', { what: all(like(printedIn(m[2]!, { token: false }))), byController: true })])],
  ],
  [
    /^(\{2\}, \{T\}, Sacrifice ~): Destroy all nontoken permanents with a name originally printed in the (.+) expansion\. They can't be regenerated\.$/,
    (m) => [more(`${m[1]}: Draw a card.`, () => ({ effects: [node('destroy', { what: all(like(printedIn(m[2]!, { token: false }))), noRegen: true })] }), m[0]!)],
  ],
  // Steamflogger Boss (CR 701.45a: nothing these rules have assembles one).
  [/^If a Rigger you control would assemble a Contraption, it assembles two Contraptions instead\.$/, (m) => [rule({ type: 'assembles_two' }, m[0]!)]],
  // Marooned; Scotty, Miracle Worker.
  [
    /^(Enchanted permanent doesn't untap during its controller's untap step) and can't be beamed up\.$/,
    (m) => [`${m[1]}.`, rule({ type: 'continuous', affected: HOST, rules: ['cant_be_beamed_up'] }, m[0]!)],
  ],
  [
    /^During your main phase, each card in your graveyard has beam me up\. The beam me up cost is equal to that spell's mana cost\. ~ can't be beamed up to cast a spell this way\.$/,
    (m) => {
      const returns = { type: 'return_permanents', amount: 1, beam: true, filter: { ...CREATURE, controller: 'you', otherThan: { ref: 'granter' } } };
      const option = rule({ type: 'cast_option', id: 'beam_me_up', kind: 'alternative', cost: { mana: '{0}', other: [returns] }, zone: 'graveyard', exileOnLeave: true }, m[0]!);
      const beam = { id: 'beam_me_up', cost: '{0}', costIsManaCost: true, granter: true, abilities: [option] };
      const cards = { zone: 'graveyard', owner: 'you', ...SPELLS };
      return [rule({ type: 'continuous', affected: all(like(cards)), keywords: [beam], condition: cond('step', { main: true, yours: true }) }, m[0]!)];
    },
  ],
  // Null Chamber.
  [
    /^As ~ enters, you and an opponent each choose a card name other than a basic land card name\.$/,
    (m) => [{}, { opponent: true }].map((x) => rule({ type: 'as_enters', choice: 'card_name', filter: { notSupertypes: ['Basic'] }, ...x }, m[0]!)),
  ],
  [
    /^Spells with the chosen names can't be cast and lands with the chosen names can't be played\.$/,
    (m) => [rule({ type: 'cast_prohibition', who: 'each', filter: { chosenName: true } }, m[0]!), rule({ type: 'player_rule', who: 'each', rule: 'cant_play_lands', filter: { chosenName: true } }, m[0]!)],
  ],
  // Land Equilibrium.
  [
    /^If an opponent who controls at least as many lands as you do would put a land onto the battlefield, that player instead puts that land onto the battlefield then sacrifices a land of their choice\.$/,
    (m) => [rule({ type: 'enters_then', filter: { types: ['Land'], controller: 'opponent', whoseHasAsMany: { types: ['Land'] } }, effects: [node('sacrifice_choice', { who: YOU, filter: { types: ['Land'] }, amount: 1 })] }, m[0]!)],
  ],
  // Primitive Justice.
  [
    /^As an additional cost to cast ~, you may pay \{1\}\{R\} and\/or \{1\}\{G\} any number of times\.$/,
    (m) => [['red', '{1}{R}'], ['green', '{1}{G}']].map(([id, mana]) => rule({ type: 'cast_option', id, kind: 'additional', cost: { mana }, repeatable: true }, m[0]!)),
  ],
  // Soul Burn.
  [/^Spend only black and\/or red mana on X\.$/, (m) => [rule({ type: 'x_color', color: 'B/R' }, m[0]!)]],
  // Benthic Explorers (CR 106.7).
  [
    /^\{T\}, Untap a tapped land an opponent controls: Add one mana of any type that land could produce\.$/,
    (m) => {
      const untaps = { type: 'tap_creatures', amount: 1, untap: true, theirs: true, filter: { types: ['Land'], controller: 'opponent' } };
      return [activated(m[0]!, { tap: true, other: [untaps] }, [node('add_mana', { anyColor: 1, anyType: true, couldProduce: 'untapped' })], { mana: true })];
    },
  ],
  // Rhystic Cave (a mana ability, CR 605.1a: it doesn't use the stack).
  [
    /^\{T\}: Choose a color\. Add one mana of that color unless any player pays \{1\}\. Activate only as an instant\.$/,
    (m) => {
      const colors = [['White', 'W'], ['Blue', 'U'], ['Black', 'B'], ['Red', 'R'], ['Green', 'G']] as const;
      const makes = (c: string) => [node('unless_pays', { payer: each('each'), anyPlayer: true, cost: '{1}', effects: [node('add_mana', { options: [[c]] })] })];
      return [activated(m[0]!, { tap: true }, [node('choose_one', { labels: colors.map((c) => c[0]), options: colors.map((c) => makes(c[1])) })], { special: true })];
    },
  ],
  // Rain of Gore.
  [
    /^If a spell or ability would cause its controller to gain life, that player loses that much life instead\.$/,
    (m) => [rule({ type: 'player_rule', who: 'each', rule: 'own_gain_becomes_loss' }, m[0]!)],
  ],
  // Drought.
  [
    /^(Spells|Activated abilities) cost an additional QUOTED_\d+ to (?:cast|activate) for each black mana symbol in their (?:mana|activation) costs\.$/,
    (m) => {
      const cost = { type: 'sacrifice', amount: 1, filter: { subtypes: ['Swamp'] } };
      return [rule(m[1] === 'Spells' ? { type: 'spell_extra_cost', color: 'B', cost } : { type: 'ability_extra_cost', color: 'B', filter: {}, cost }, m[0]!)];
    },
  ],
  // Giant Oyster.
  [
    /^\{T\}: For as long as ~ remains tapped, target tapped creature doesn't untap during its controller's untap step, and at the beginning of each of your draw steps, put a -1\/-1 counter on that creature\. When ~ leaves the battlefield or becomes untapped, remove all -1\/-1 counters from the creature\.$/,
    (m) => {
      const shrinks = triggered('At the beginning of each of your draw steps, put a -1/-1 counter on that creature.', { type: 'phase', step: 'draw', whose: 'you' }, [node('add_counters', { what: AIMED, counter: '-1/-1', amount: 1 })]);
      const ends = triggered('When this creature leaves the battlefield or becomes untapped, remove all -1/-1 counters from the creature.', leavesOrUntaps, [node('remove_counters', { what: AIMED, counter: '-1/-1', amount: 'all' })]);
      const effects = [node('lock_untap', { what: AIMED }), waits('source_tapped', shrinks, false), waits('game', ends)];
      return [activated(m[0]!, { tap: true }, effects, { targets: [creature('target tapped creature', { tapped: true })] })];
    },
  ],
  // Runesword.
  [
    /^(\{3\}), \{T\}: Target attacking creature gets \+2\/\+0 until end of turn\. When that creature leaves the battlefield this turn, sacrifice ~\. If the creature deals damage to a creature this turn, the creature dealt damage can't be regenerated this turn\. If a creature dealt damage by the targeted creature would die this turn, exile that creature instead\.$/,
    (m) => {
      const hurt = { ...CREATURE, damagedBy: { those: AIMED } };
      const gone = triggered('When that creature leaves the battlefield this turn, sacrifice this artifact.', { type: 'leaves', subject: AIMED }, [node('sacrifice', { what: SELF })]);
      const rules = [rule({ type: 'continuous', affected: all(like(hurt)), rules: ['cant_be_regenerated'] }, m[0]!), rule({ type: 'exile_instead', dies: true, filter: hurt }, m[0]!)];
      const effects = [node('modify', { what: AIMED, power: 2, toughness: 0, until: 'eot' }), waits('eot', gone), standing(m[0]!, rules)];
      return [activated(m[0]!, { mana: m[1], tap: true }, effects, { targets: [creature('target attacking creature', { combat: 'attacking' })] })];
    },
  ],
  // Tawnos's Coffin.
  [
    /^(\{3\}), \{T\}: Exile target creature and all Auras attached to it\. Note the number and kind of counters that were on that creature\. When ~ leaves the battlefield or becomes untapped, return that exiled card to the battlefield under its owner's control tapped with the noted number and kind of counters on it\. If you do, return the other exiled cards to the battlefield under their owner's control attached to that permanent\.$/,
    (m) => {
      const exiled = (filter: object) => all(like({ zone: 'exile', those: { ref: 'among', of: MOVED, filter } }));
      const back = when(amountIs({ kind: 'count_of', of: MOVED }, 'ge', 1), [move(exiled({ except: { notPicked: true } }), 'battlefield', { attachTo: MOVED })]);
      const ends = triggered(
        'When this artifact leaves the battlefield or becomes untapped, return that exiled card to the battlefield under its owner’s control tapped with the noted number and kind of counters on it. If you do, return the other exiled cards to the battlefield attached to that permanent.',
        leavesOrUntaps,
        [move(exiled({ notPicked: true }), 'battlefield', { tapped: true, counters: 'noted' }), back],
      );
      const auras = all(like({ subtypes: ['Aura'], attachedToRef: AIMED }));
      const effects = [choose(auras, { amount: 999, mark: true }), move(ref({ ref: 'together', of: [AIMED, PICKED] }), 'exile'), waits('game', ends)];
      return [activated(m[0]!, { mana: m[1], tap: true }, effects, { targets: [creature('target creature')] })];
    },
  ],
  // Firestorm Phoenix.
  [
    /^If ~ would die, return it to its owner's hand instead\. Until that player's next turn, that player plays with that card revealed in their hand and can't play it\.$/,
    (m) => {
      const who = ref({ ref: 'owner_of', of: IT });
      const until = { who, filter: { those: IT }, until: 'until_their_next_turn' };
      return [rule({ type: 'exile_instead', dies: true, filter: { isSource: true }, to: 'hand', then: [node('prohibit_casting', until), node('player_effect', { ...until, rule: 'shows_card' })] }, m[0]!)];
    },
  ],
  // Frankenstein's Monster (CR 614.12).
  [
    /^As ~ enters, exile X creature cards from your graveyard\. If you can't, put ~ into its owner's graveyard instead of onto the battlefield\. For each creature card exiled this way, ~ enters with a \+2\/\+0, \+1\/\+1, or \+0\/\+2 counter on it\.$/,
    (m) => {
      const yours = { zone: 'graveyard', owner: 'you', ...CREATURE };
      const kinds = ['+2/+0', '+1/+1', '+0/+2'];
      const one = node('choose_one', { labels: kinds.map((c) => `A ${c} counter`), options: kinds.map((counter) => [node('add_counters', { what: SELF, counter, amount: 1 })]) });
      const exiles = choose(all(like(yours)), { amount: 'X', then: [move(CREATED, 'exile'), node('for_each', { objects: MOVED, effects: [one] })] });
      const enough = amountIs({ kind: 'count', filter: yours }, 'ge', { kind: 'x' } as never);
      return [rule({ type: 'as_enters', choice: 'do', effects: [when(enough, [exiles], [node('doesnt_enter')])] }, m[0]!)];
    },
  ],
  // Sorrow's Path; General Jarkeld.
  [
    /^\{T\}: Choose two target blocking creatures controlled by the same opponent\. If each of those creatures could block all creatures that the other is blocking, remove both of them from combat\. Each one then blocks all creatures the other was blocking\.$/,
    (m) => {
      const targets = [{ ...creature('two target blocking creatures controlled by the same opponent', { combat: 'blocking', controller: 'opponent' }), count: 2, sameController: true }];
      return [activated(m[0]!, { tap: true }, [node('trade_blocks', { what: AIMED })], { targets })];
    },
  ],
  [
    /^\{T\}: Choose two target blocked attacking creatures\. If each of those creatures could be blocked by all creatures that the other is blocked by, each creature that's blocking exactly one of those attacking creatures stops blocking it and is blocking the other attacking creature\. Activate only during the declare blockers step\.$/,
    (m) => {
      const targets = [{ ...creature('two target blocked attacking creatures', { combat: 'blocked' }), count: 2 }];
      return [activated(m[0]!, { tap: true }, [node('trade_blocks', { what: AIMED, attacking: true })], { targets, activateIf: cond('step', { step: 'declare_blockers' }) })];
    },
  ],
  // Suffocation.
  [
    /^Cast ~ only if you were dealt damage this turn by a red instant or sorcery spell\.$/,
    (m) => [rule({ type: 'cast_restriction', condition: amountIs({ kind: 'damage_sources', to: YOU, filter: RED_SPELL }, 'ge', 1) }, m[0]!)],
  ],
  // Spellweaver Volute.
  [
    /^Whenever you cast a sorcery spell, copy the enchanted instant card\. You may cast the copy without paying its mana cost\. If you do, exile the enchanted card and attach ~ to another instant card in a graveyard\.$/,
    (m) => {
      const others = all(like({ zone: 'graveyard', types: ['Instant'], otherThan: HOST }));
      const then = [choose(others, { amount: 1, mark: true }), move(HOST, 'exile'), node('attach', { what: SELF, to: PICKED })];
      return [triggered(m[0]!, { type: 'cast', who: 'you', filter: { types: ['Sorcery'] } }, [node('cast_copy_of', { what: HOST, ofCard: true }), when(cond('cast_this_way'), then)])];
    },
  ],
];

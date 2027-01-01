import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import { Binder, type GrammarEnv } from './binder.js';
import { as } from './brink.js';
import { aimed, like, PICKED, together, when } from './loose.js';
import type { BlockWords } from './modes.js';
import { all, choose, each } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, node, rule, SELF, triggered, whoseIs } from './rarer.js';
import { CREATED, effectsOf, move, MOVED, YOU, type Reader } from './whole.js';

/** Dungeons, challenge decks and playtest cards (CR 309; the Mystery Booster 2 release notes). */

const AIMED: Ref = { ref: 'target', index: 0 };
const HOST: Ref = { ref: 'attached' };
const ref = (x: object): Ref => x as unknown as Ref;
const activated = (text: string, cost: object, effects: EffectNode[], more: object = {}) => ({ kind: 'activated', text, cost, effects, ...more }) as unknown as AbilityNode;
const spell = (text: string, more: object) => ({ kind: 'spell', text, effects: [], ...more }) as unknown as AbilityNode;
const here = (filter: object = {}) => ({ zone: 'battlefield', ...filter });
const creatures = (filter: object = {}): Ref => all(like(here({ ...CREATURE, ...filter })));
const TWO_COUNTERS = { type: 'remove_counters_self', counter: '+1/+1', amount: 2 };
/** "At the beginning of combat this turn, …" */
const thisCombat = (text: string, effects: EffectNode[]) => node('turn_trigger', { until: 'eot', ability: triggered(text, { type: 'phase', step: 'beginning_of_combat', whose: 'each' }, effects), once: true });
/** A copy of the card with one of these names: a spell to cast without paying, or a token. */
const copyOf = (named: string[], more: object = {}) => node('copy_named', { named, random: true, ...more });
const FAMILIAR = like({ ...CREATURE, anyOf: [{ subtypes: ['Bat', 'Bird', 'Cat', 'Dragon', 'Faerie', 'Fox', 'Frog', 'Imp', 'Lizard', 'Spider'] }, { nameHas: 'Familiar' }] });

export const BERYL: Reader[] = [
  // Tomb of Annihilation.
  [
    /^Discard a card and sacrifice a creature, an artifact, and a land\.$/,
    () => [node('discard', { amount: 1, who: YOU }), ...['Creature', 'Artifact', 'Land'].map((t) => node('sacrifice_choice', { who: YOU, filter: { types: [t] }, amount: 1 }))],
  ],
  // Dungeon of the Mad Mage: both while the room's ability resolves (CR 608.2g).
  [
    /^Exile the top two cards of your library\. You may play them\.$/,
    () => [node('exile_top', { amount: 2, who: YOU }), node('cast_among_free', { what: MOVED, pay: 'costs', lands: true })],
  ],
  [
    /^Draw three cards and reveal them\. You may cast one of them without paying its mana cost\.$/,
    () => [node('draw', { amount: 3, who: YOU }), node('reveal_drawn'), node('cast_among_free', { what: CREATED, amount: 1 })],
  ],
  // Dwarven Confluencer.
  [
    /^Destroy target nontoken land\. Its controller creates a Mana Confluence token\.$/,
    (_, b) => {
      const land = aimed(b, { what: 'object', filter: here({ types: ['Land'], token: false }), text: 'target nontoken land' });
      return [node('destroy', { what: land }), copyOf(['Mana Confluence'], { to: 'battlefield', who: whoseIs(land) })];
    },
  ],
  // TL;DR.
  [
    /^Exile target creature if it has any abilities other than keywords\.$/,
    (_, b) => {
      const it = aimed(b, { what: 'object', filter: here(CREATURE), text: 'target creature' });
      return [when(cond('is', { of: it, filter: { otherThanKeywords: true } }), [move(it, 'exile')])];
    },
  ],
  // Noble Ox.
  [
    /^[Aa]ll unblocked creatures attacking you become blocked by ~\.$/,
    () => [node('block_now', { what: SELF, attacker: creatures({ blockedState: 'unblocked', attackingYou: true }) })],
  ],
  // You Compleat Me.
  [
    /^If your life total is greater than 10, it becomes 10\. For the rest of the game, your maximum life total is 10\. (You get an emblem with QUOTED_\d+ and QUOTED_\d+\.)$/,
    (m, b) => {
      const emblem = effectsOf(m[1], b);
      const falls = when(amountIs({ kind: 'life', who: YOU }, 'ge', 11), [node('set_life', { who: YOU, amount: 10 })]);
      return emblem && [falls, node('player_effect', { who: YOU, rule: 'max_life', amount: 10, until: 'game' }), ...emblem];
    },
  ],
  // Xenagos's and the Hydra's cards.
  [
    /^Each player may sacrifice an artifact or enchantment\. ~ deals 3 damage to each player who didn't sacrifice a permanent this way\.$/,
    () => {
      const gives = node('sacrifice_choice', { who: YOU, filter: { types: ['Artifact', 'Enchantment'] }, amount: 1 });
      return [node('opponents_may', { effects: [gives], declined: [node('deal_damage', { amount: 3, to: { ref: 'each_player' } })], everyone: true })];
    },
  ],
  [/^(At the beginning of combat this turn, ~ deals 3 damage to each creature\.)$/, (m) => [thisCombat(m[1]!, [node('deal_damage', { amount: 3, to: creatures() })])]],
  [
    /^(At the beginning of combat this turn, each Reveler deals 1 damage to each player and each creature those players control\.)$/,
    (m) => {
      const revelers = all(like(here({ subtypes: ['Reveler'] })));
      return [thisCombat(m[1]!, [node('each_deals', { from: revelers, amount: 1, to: each('each') }), node('each_deals', { from: revelers, amount: 1, to: creatures() })])];
    },
  ],
  [
    /^(At the beginning of combat this turn, all Revelers gain haste until end of turn and attack this combat if able\.)$/,
    (m) => {
      const what = all(like(here({ subtypes: ['Reveler'] })));
      return [thisCombat(m[1]!, [node('modify', { what, keywords: [{ id: 'haste' }], until: 'eot' }), node('modify', { what, rules: ['attacks_each_combat'], until: 'eoc' })])];
    },
  ],
];

export const BERYL_LINES: OtherWords[] = [
  // Mox Poison.
  [
    /^\{T\}: Add one mana of any color\. You get two poison counters\.$/,
    (m) => [activated(m[0]!, { tap: true }, [node('add_mana', { anyColor: 1 }), node('get_counters', { who: YOU, counter: 'poison', amount: 2 })], { mana: true })],
  ],
  // Under-Construction Skyscraper.
  [
    /^(\{T\}: Add \{W\}, \{B\}, \{G\}, or \{C\}\.) Scry 1\.$/,
    (m) => [as(m[1]!, (a) => ({ effects: [...(a as { effects: EffectNode[] }).effects, node('scry', { amount: 1 })] }), m[0]!)],
  ],
  // Second City.
  [
    /^\{T\}: Add one mana of any color\. Spend this mana only to cast your second spell in a turn\. When that mana is spent, create a Deep Dish Pizza token\.$/,
    (m, _name, env) => {
      const makes = triggered('When that mana is spent, create a Deep Dish Pizza token.', { type: 'mana_spent', filter: {} }, [...(effectsOf('Create a Deep Dish Pizza token.', new Binder(env as GrammarEnv)) ?? [])]);
      return [activated(m[0]!, { tap: true }, [node('add_mana', { anyColor: 1, spend: { spells: { spellsBefore: 1 } }, abilities: [makes] })], { mana: true })];
    },
  ],
  // Spaghetti Junction.
  [
    /^When ~ has eight traffic counters on it, sacrifice it\. If you do, create Atlantakul, a legendary 20\/20 colorless Eldrazi creature token with annihilator 2\.$/,
    () => ['When ~ has eight or more traffic counters on it, sacrifice it. If you do, create a legendary 20/20 colorless Eldrazi creature token named Atlantakul with annihilator 2.'],
  ],
  // Fetching Garden.
  [/^~ enters(?: the battlefield)? tapped if it was played from your hand\.$/, (m) => [rule({ type: 'enters_tapped', from: 'hand' }, m[0]!)]],
  // Halving Season.
  [
    /^If an opponent would create one or more tokens, they create half that many of each of those kinds of tokens instead, rounded down\.$/,
    (m) => [rule({ type: 'replace_quantity', event: 'tokens', who: 'opponents', op: 'half' }, m[0]!)],
  ],
  // Mothers Yamazaki.
  [
    /^As long as you control exactly two permanents named ~, the QUOTED_\d+ doesn't apply to them, and (Samurai) you control get \+2\/\+2 and have vigilance and haste\.$/,
    (m, name) => {
      const own = { name };
      const condition = amountIs({ kind: 'count', filter: { ...own, controller: 'you' } }, 'eq', 2);
      const samurai = { affected: all(like({ subtypes: [m[1]!], controller: 'you' })), power: 2, toughness: 2, keywords: [{ id: 'vigilance' }, { id: 'haste' }] };
      return [rule({ type: 'player_rule', who: 'you', rule: 'no_legend_rule', filter: own, condition }, m[0]!), rule({ type: 'continuous', ...samurai, condition }, m[0]!)];
    },
  ],
  // New Master of Arms.
  [
    /^Prevent all combat damage that would be dealt by blocking creatures that are tapped\.$/,
    (m) => [rule({ type: 'prevent_damage', damage: { combat: true, by: { ...CREATURE, combat: 'blocking', tapped: true } } }, m[0]!)],
  ],
  // Robot Chicken.
  [/^(.+), put (an? \d+\/\d+ .+? creature token) onto the battlefield\.$/, (m) => [`${m[1]}, create ${m[2]}.`]],
  // Subgoyf.
  [
    /^~'s power and toughness are each equal to the number of different subtypes other than creature types among cards in all graveyards and its toughness is equal to that number plus 1\.$/,
    (m) => {
      const n = { kind: 'creature_types_among', other: true, filter: { zone: 'graveyard' } };
      return [rule({ type: 'continuous', affected: SELF, setLayer: '7a', setPower: n, setToughness: { ...n, plus: 1 } }, m[0]!)];
    },
  ],
  // The Heron Moon.
  [
    /^Whenever one or more cards an opponent owns are put into exile, put a release counter on ~\. Then if it has thirteen or more release counters on it, sacrifice it and create a copy of (Emrakul, the Promised End)\. Cast it without paying its mana cost\.$/,
    (m) => {
      const enough = cond('counters', { of: SELF, counter: 'release', min: 13 });
      const effects = [node('add_counters', { what: SELF, counter: 'release', amount: 1 }), when(enough, [node('sacrifice', { what: SELF }), copyOf([m[1]!], { mandatory: true })])];
      return [triggered(m[0]!, { type: 'leave_graveyard', from: 'any', to: 'exile', anyOwner: true, filter: { owner: 'opponent' } }, effects)];
    },
  ],
  // Wowzer, the Aspirational.
  [
    /^Whenever ~ attacks, if you have an \{E\}, control a Blood, a Clue, a Food, a Map, a Powerstone, and a Treasure, are the monarch, and have the city's blessing and the initiative, you win the game\.$/,
    (m) => {
      const has = ['Blood', 'Clue', 'Food', 'Map', 'Powerstone', 'Treasure'].map((t) => cond('count', { who: 'you', filter: { subtypes: [t] }, min: 1 }));
      const energy = amountIs({ kind: 'counters', of: YOU, counter: 'energy' }, 'ge', 1);
      const condition = cond('and', { all: [energy, ...has, cond('monarch'), cond('has_designation', { name: "the city's blessing" }), cond('initiative')] });
      return [as('Whenever ~ attacks, you win the game.', () => ({ condition }), m[0]!)];
    },
  ],
  // Chatzuk, Mighty Guitarist (CR 702.22c).
  [
    /^Whenever two or more creatures you control attack in a band, each creature in that band gets \+1\/\+1 until end of turn for each creature in that band\.$/,
    (m) => {
      const n = { kind: 'event' };
      return [triggered(m[0]!, { type: 'you_attack', perPlayer: 'band', min: 2, filter: CREATURE }, [node('modify', { what: CREATED, power: n, toughness: n, until: 'eot' })])];
    },
  ],
  // Shichifukujin Dragon: a 0/0 that the rules of its day let live until its counters came; now it enters with them (CR 614.1c).
  [/^When ~ comes into play, put (seven \+1\/\+1 counters) on it\.$/, (m) => [`~ enters with ${m[1]} on it.`]],
  [
    /^(\{R\}\{R\}\{R\}), Sacrifice two (\+1\/\+1) counters: Put three \+1\/\+1 counters on ~ at end of turn\. Play this ability as a sorcery\.$/,
    (m) => {
      const later = node('delayed', { step: 'end', until: 'eot', effects: [node('add_counters', { what: SELF, counter: m[2], amount: 3 })] });
      return [activated(m[0]!, { mana: m[1], other: [TWO_COUNTERS] }, [later], { timing: 'sorcery' })];
    },
  ],
  // Terry Pin, Turboturtle.
  [/^You may ignore the words QUOTED_\d+ while activating abilities\.$/, (m) => [rule({ type: 'player_rule', who: 'you', rule: 'ignores_sorcery_words' }, m[0]!)]],
  // Hish of the Snake Cult (CR 205.1a).
  [
    /^Nagas and Serpents you control are Snakes\.$/,
    (m) => [rule({ type: 'continuous', affected: all(like({ subtypes: ['Naga', 'Serpent'], controller: 'you' })), creatureTypes: ['Snake'] }, m[0]!)],
  ],
  [/^(Snakes you control) have daunt, (deathtouch, and poisonous 2)\.$/, (m) => [`${m[1]} have ${m[2]!.replace(',', '')}.`, `${m[1]} can't be blocked by creatures with power 2 or less.`]],
  // Narod, the Beige Flower.
  [
    /^Each creature assigns combat damage equal to its mana value rather than its power\.$/,
    (m) => [rule({ type: 'continuous', affected: all(CREATURE), rules: ['damage_by_mana_value'] }, m[0]!)],
  ],
  // Aswan Jaguar.
  [
    /^When ~ comes into play, choose a random creature type from those in target opponent's deck\.$/,
    (m) => {
      const zones = ['library', 'hand', 'graveyard', 'battlefield', 'exile', 'command'].map((zone) => all(like({ zone, ownedBy: AIMED, token: false })));
      const effects = [node('choose_value', { choice: 'creature_type', random: true, among: together(...zones) })];
      return [triggered(m[0]!, { type: 'enters', subject: SELF }, effects, { targets: [{ what: 'player', player: 'opponent', text: 'target opponent' }] })];
    },
  ],
  [/^(\{G\}\{G\}, \{T\}): Bury target creature of the chosen type\.$/, (m) => [`${m[1]}: Destroy target creature of the chosen type. It can't be regenerated.`]],
  // Sliver of Hope.
  [
    /^Slivers you control have hope\.$/,
    (m) => {
      const has = rule({ type: 'continuous', affected: all(like({ subtypes: ['Sliver'], controller: 'you' })), keywords: [{ id: 'hope' }] }, m[0]!);
      return [has, rule({ type: 'prevent_damage', damage: { objects: { keywords: ['hope'], combat: 'attacking' } } }, m[0]!)];
    },
  ],
  // Flanking Licid.
  [
    /^(\{R\}, \{T\}): ~ loses this ability and becomes a creature enchantment that reads QUOTED_\d+ instead of a creature\. Move ~ onto target creature\. You may pay \{R\} to end this effect\.$/,
    (m) => [`${m[1]}: ~ loses this ability and becomes an Aura enchantment with enchant creature. Attach it to target creature. You may pay {R} to end this effect.`, 'Enchanted creature has flanking.'],
  ],
  // Chea, Friend to Maybe Too Many.
  [/^Familiar spells you cast have flash\.$/, (m) => [rule({ type: 'player_rule', who: 'you', rule: 'flash', filter: FAMILIAR }, m[0]!)]],
  [
    /^\{T\}: Add X \{G\} and each opponent loses X life, where X is the number of familiars you control\.$/,
    (m) => {
      const n = { kind: 'count', filter: { ...FAMILIAR, controller: 'you' } };
      return [activated(m[0]!, { tap: true }, [node('add_mana', { options: [['G']], times: n }), node('lose_life', { amount: n, who: each('opponents') })], { mana: true })];
    },
  ],
  // Meandered Towershell.
  [
    /^Enchanted creature has islandwalk and QUOTED_\d+\.?$/,
    (m) => {
      const both = together(SELF, ref({ ref: 'granter' }));
      const back = (filter: object) => all(like({ zone: 'exile', those: { ref: 'among', of: MOVED, filter } }));
      const effects = [
        move(both, 'exile'),
        node('delayed', {
          step: 'declare_attackers', whose: 'you', until: 'next_turn',
          effects: [
            choose(back({ subtypes: ['Aura'] }), { amount: 1, mark: true }),
            move(back({ notSubtypes: ['Aura'] }), 'battlefield', { under: YOU, tapped: true, attacking: true }),
            move(PICKED, 'battlefield', { attachTo: MOVED }),
          ],
        }),
      ];
      const attacks = triggered('Whenever this creature attacks, exile it and Meandered Towershell. …', { type: 'attacks', subject: SELF }, effects);
      return [rule({ type: 'continuous', affected: HOST, keywords: [{ id: 'landwalk', walk: 'island' }, { id: 'ability', granter: true, abilities: [attacks] }] }, m[0]!)];
    },
  ],
  // Night of the Flying Merfolk.
  [
    /^(III — )Draw a card for each creature you control that dealt combat damage to a player this turn\.$/,
    (m) => {
      const amount = { kind: 'damage_sources', filter: CREATURE, combat: true, to: each('each'), mine: true };
      return [as(`${m[1]}Draw a card.`, () => ({ effects: [node('draw', { amount, who: YOU })] }), m[0]!)];
    },
  ],
  // Avacyn's Collar, the Symbol of Her Church: not an equip ability.
  [/^Shackle (\{\d\})$/, (m) => [`${m[1]}: Attach ~ to target creature you don't control. Activate only as a sorcery.`]],
  // Boltfire.
  [
    /^Flashforward (\{\d\}\{\w\})$/,
    (m) => [rule({ type: 'cast_option', id: 'flashforward', kind: 'alternative', cost: { mana: m[1] }, zone: 'exile', exileOnLeave: 'library_bottom' }, m[0]!)],
  ],
  // Maestros' Totally Safe Hideout.
  [
    /^Land casualty (\d)$/,
    (m) => {
      const gives = node('sacrifice_choice', { who: YOU, filter: { ...CREATURE, power: { op: 'ge', n: Number(m[1]) } }, amount: 1 });
      return [rule({ type: 'as_enters', choice: 'do', effects: [node('may_do', { effects: [gives], then: [node('create_token', { amount: 1, copyOf: SELF, who: YOU })] })] }, m[0]!)];
    },
  ],
  // Friarball (as storm, CR 702.40a).
  [
    /^Coststorm$/,
    (m) => {
      const amount = { kind: 'spells_cast_this_turn', player: YOU, other: true, distinctMv: true };
      return [triggered(m[0]!, { type: 'cast', who: 'you', self: true }, [node('copy_spell', { what: SELF, amount, newTargets: true })], { zone: 'stack' })];
    },
  ],
  // Flavor Disaster.
  [/^When ~ enters(?: the battlefield)? or when it's turned face up, (target creature gets .+)$/, (m) => [`When ~ enters or is turned face up, ${m[1]}`]],
  // Kozilek, Compleated.
  [
    /^When you cast (?:this spell|~), each opponent gets two poison counters, then each opponent with more than two cards in hand discards cards equal to the difference\.$/,
    (m) => {
      const over = { kind: 'cards', zone: 'hand', who: 'each', player: { ref: 'each_player' }, plus: -2 };
      const effects = [node('get_counters', { who: each('opponents'), counter: 'poison', amount: 2 }), node('discard', { who: each('opponents'), amount: over })];
      return [triggered(m[0]!, { type: 'cast', who: 'you', self: true }, effects, { zone: 'stack' })];
    },
  ],
  // (As annihilator, CR 702.86a.)
  [
    /^Annihinfect$/,
    (m) => {
      const they: Ref = { ref: 'trigger_player' };
      return [triggered(m[0]!, { type: 'attacks', subject: SELF }, [node('sacrifice_choice', { who: they, filter: {}, amount: { kind: 'counters', of: they, counter: 'poison' } })])];
    },
  ],
  // Arcanum Things (as aura swap, CR 702.65a).
  [
    /^Equipment swap ((?:\{\w\})+)$/,
    (m) => {
      const swaps = node('exchange_with_card', { what: SELF, of: CREATED });
      return [activated(m[0]!, { mana: m[1] }, [choose(all(like({ zone: 'hand', owner: 'you', subtypes: ['Equipment'] })), { amount: 1, optional: true, then: [swaps] })])];
    },
  ],
  // Toddler's Rage.
  [
    /^Enchanted creature gets \+2\/\+1 and has tantrum\.$/,
    (m) => [rule({ type: 'continuous', affected: HOST, power: 2, toughness: 1, keywords: [{ id: 'tantrum' }] }, m[0]!)],
  ],
  // Dance of Panic.
  [
    /^As long as five or more Revelers are on the battlefield, all Revelers have haste and attack each turn if able\.$/,
    (m) => {
      const condition = cond('count', { who: 'all', filter: { subtypes: ['Reveler'] }, min: 5 });
      return [rule({ type: 'continuous', affected: all(like({ subtypes: ['Reveler'] })), keywords: [{ id: 'haste' }], rules: ['attacks_each_combat'], condition }, m[0]!)];
    },
  ],
  // Noxious Hydra Breath.
  [
    /^Choose one — ~ deals 5 damage to each player; or destroy each tapped non-Head creature\.$/,
    (m) => {
      const options = [[node('deal_damage', { amount: 5, to: each('each') })], [node('destroy', { what: creatures({ tapped: true, notSubtypes: ['Head'] }) })]];
      return [spell(m[0]!, { modes: { min: 1, max: 1, options: options.map((effects) => ({ text: '', effects })) } })];
    },
  ],
];

const names = (rows: string[]) => rows.map((r) => r.replace(/^• /, ''));
export const BERYL_BLOCKS: BlockWords[] = [
  // Jund 'Em Out, Who's That Praetor?: one at random, as it is cast (CR 700.2a).
  [
    /^Choose one at random\. Create (?:a copy of the chosen card\. You may cast the copy without paying its mana cost|(a token that's a copy of the chosen card))\.$/,
    (m, rows) => ({
      text: ['Choose one —', ...rows.map(() => '• Draw a card.')].join('\n'),
      add: (a) => {
        const modes = (a as unknown as { modes: { random?: true; options: { text: string; effects: EffectNode[] }[] } }).modes;
        modes.random = true;
        modes.options.forEach((o, i) => Object.assign(o, { text: names(rows)[i], effects: [copyOf([names(rows)[i]!], m[1] ? { to: 'battlefield', who: YOU } : {})] }));
      },
    }),
  ],
  // Common Black Removal.
  [/^Choose one\. (Destroy target creature), then —$/, (m, rows) => ({ text: ['Choose one —', ...rows.map((r) => r.replace('• ', `• ${m[1]}. `))].join('\n') })],
];

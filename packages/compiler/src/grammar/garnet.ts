import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import { as } from './brink.js';
import { aimed, like, PICKED, said, together, when } from './loose.js';
import { all, choose, each } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, MOVED, node, rule, SELF, triggered } from './rarer.js';
import { CREATED, move, YOU, type Reader } from './whole.js';

/** The most played cards that were still by hand, tenth round. */

const ref = (x: object): Ref => x as unknown as Ref;
const AIMED: Ref = { ref: 'target', index: 0 };
const EXILED: Ref = ref({ ref: 'exiled_with' });
const OPPONENT: Ref = { ref: 'chosen_opponent' };
const YOURS = { ...CREATURE, controller: 'you' };
const SPELLS = { types: ['Instant', 'Sorcery'] };
/** CR 205.3m: "Krakens, Leviathans, Octopuses, Serpents, and Whales are sea monsters." */
const SEA = { subtypes: ['Kraken', 'Leviathan', 'Octopus', 'Serpent', 'Whale'] };
const enterWith = (counter: string) => node('spell_enter_counters', { what: IT, counter, amount: 1 });
const quoted = (words: string, ability: object) => [{ id: 'ability', text: words, abilities: [ability] }];
const more = (words: string, change: (a: AbilityNode & Record<string, unknown>) => object | false, text: string) => as(words, change, text);

/** "… at the beginning of their next draw step unless they pay {2} before that step." (CR 116.2c) */
const unlessPaid = (who: Ref, cost: string, step: string, whose: Ref, effects: EffectNode[]) => node('delayed', { step, whose, who, cost, effects });

export const GARNET: Reader[] = [
  // Abstract Performance.
  [
    /^Exile the top four cards of your library in a face-down pile, then exile the top four cards of your library in a face-up pile\. An opponent chooses one of those piles\. Put that pile into your graveyard\. Look at the cards in the other pile\. You may cast a spell from among them without paying its mana cost\. Put the rest into your hand\.$/,
    () => {
      const other = ref({ ref: 'among', of: PICKED, filter: { zone: 'exile' } });
      return [
        node('choose_opponent'),
        node('exile_piles', { amount: 8, each: 4, who: OPPONENT, to: 'graveyard' }),
        node('cast_among_free', { what: other, amount: 1 }),
        move(other, 'hand'),
      ];
    },
  ],
  // Goblin Game.
  [
    /^Each player hides at least one item, then all players reveal them simultaneously\. Each player loses life equal to the number of items they revealed\. The player who revealed the fewest items then loses half their life, rounded up\. If two or more players are tied for fewest, each loses half their life, rounded up\.$/,
    () => [
      node('secret_numbers', { min: 1 }),
      node('for_each', { players: each('each'), effects: [node('lose_life', { who: EACH, amount: { kind: 'chosen_number', of: EACH } })] }),
      node('for_each', { players: each('each', { chose: 'lowest' }), effects: [node('lose_life', { who: EACH, amount: { kind: 'life', who: EACH, half: 'up' } })] }),
    ],
  ],
  // Research // Development.
  [
    /^(Create a 3\/1 red Elemental creature token) unless any opponent has you draw a card\. Repeat this process two more times\.$/,
    (m, b) => {
      const made = said(`${m[1]}.`, b);
      return made && [node('repeat', { times: 3, effects: [node('opponents_may', { doOnce: true, effects: [node('draw', { amount: 1, who: { ref: 'caster' } })], declined: made })] })];
    },
  ],
  // Bounty of the Hunt; Shambling Swarm.
  [
    /^(Distribute (?:two|three) ([+-]1\/[+-]1) counters among one, two, or three target creatures\.) For each \2 counter you put on a creature this way, remove a \2 counter from that creature at the beginning of the next (cleanup|end) step\.$/i,
    (m, b) => {
      const first = said(m[1]!.replace(/^d/, 'D'), b);
      const off = node('remove_counters', { what: CREATED, counter: m[2], amount: { kind: 'event' } });
      const one: Ref = { ref: 'affected' };
      const later = node('delayed', { step: m[3] === 'end' ? 'end' : 'cleanup', amount: { kind: 'counters_put_this_way', of: one }, effects: [{ ...off, what: one }] });
      return first && [...first, node('for_each', { objects: AIMED, effects: [later] })];
    },
  ],
  // Celestial Reunion.
  [
    /^Search your library for a creature card with mana value X or less, reveal it, put it into your hand, then shuffle\. If ~'s additional cost was paid and the revealed card is the chosen type, put that card onto the battlefield instead of putting it into your hand\.$/,
    () => {
      const such = cond('and', { all: [cond('paid', { cost: 'behold' }), cond('is', { of: CREATED, filter: { chosenType: true } })] });
      const then = [when(such, [move(CREATED, 'battlefield')], [move(CREATED, 'hand')])];
      const filter = { zone: 'library', owner: 'you', ...CREATURE, manaValue: { op: 'le', n: 'X' } };
      return [node('search', { filter, amount: 1, reveal: true, to: 'library', then })];
    },
  ],
  // Heroic Sacrifice.
  [
    /^Choose target creature you control\. Until end of turn, all damage that would be dealt to you and creatures you control is dealt to the chosen creature instead(?: \([^)]*\))?\. When that creature dies this turn, put its counters on up to one target creature you control and draw a card\.$/,
    (_, b) => {
      const it = aimed(b, { what: 'object', filter: { zone: 'battlefield', ...YOURS }, text: 'target creature you control' });
      const spare = [{ what: 'object', filter: { zone: 'battlefield', ...YOURS }, upTo: true, text: 'up to one target creature you control' }];
      const text = 'When that creature dies this turn, put its counters on up to one target creature you control and draw a card.';
      const dies = triggered(text, { type: 'dies', subject: all(like({ those: it })) }, [node('put_lki_counters', { to: AIMED }), node('draw', { amount: 1, who: YOU })], { targets: spare });
      return [node('prevent', { amount: 'all', to: [YOU, all(like({ ...YOURS, otherThan: it }))], redirect: it }), node('turn_trigger', { ability: dies, once: true, until: 'eot' })];
    },
  ],
  // Autumn Willow.
  [
    /^Until end of turn, ~ can be the target of spells and abilities controlled by target player as though it didn't have shroud\.$/,
    (m, b) => {
      const who = aimed(b, { what: 'player', text: 'target player' });
      return [node('standing_rule', { until: 'eot', who, text: m[0]!, abilities: [rule({ type: 'ignore_hexproof', who: 'chosen', filter: like({ those: SELF }) }, m[0]!)] })];
    },
  ],
  // Quenchable Fire.
  [
    /^(~ deals 3 damage to target player or planeswalker\.) It deals an additional 3 damage to that player or planeswalker at the beginning of your next upkeep step unless that player or that planeswalker's controller pays (\{U\}) before that step\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      return first && [...first, unlessPaid(ref({ ref: 'player_or_controller', of: AIMED }), m[2]!, 'upkeep', YOU, [node('deal_damage', { amount: 3, to: AIMED })])];
    },
  ],
  // Martyrdom.
  [
    /^Until end of turn, (target creature you control) gains QUOTED_\d+\.? Only you may activate this ability\.$/,
    (_, b) => {
      const it = aimed(b, { what: 'object', filter: { zone: 'battlefield', ...YOURS }, text: 'target creature you control' });
      const text = '{0}: The next 1 damage that would be dealt to target creature, planeswalker, or player this turn is dealt to this creature instead.';
      const target = { what: 'any', filter: { types: ['Creature', 'Planeswalker'] }, text: 'target creature, planeswalker, or player' };
      const ability = {
        kind: 'activated',
        text,
        cost: { mana: '{0}' },
        targets: [target],
        effects: [node('prevent', { amount: 1, to: AIMED, redirect: SELF })],
        anyPlayer: true,
        activateIf: cond('player_is_you', { who: { ref: 'caster' } }),
      };
      return [node('modify', { what: it, until: 'eot', keywords: quoted(text, ability) })];
    },
  ],
];

export const GARNET_LINES: OtherWords[] = [
  // Locus of Enlightenment.
  [
    /^~ has each activated ability of the exiled cards used to craft it\. You may activate each of those abilities only once each turn\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, abilitiesOf: EXILED, oncePerTurn: true }, m[0]!)],
  ],
  // Mairsil, the Pretender.
  [
    /^When ~ enters, you may exile an artifact or creature card from your hand or graveyard and put a cage counter on it\.$/,
    (m) => {
      const from = all(like({ anyOf: ['hand', 'graveyard'].map((zone) => ({ zone, owner: 'you', types: ['Artifact', 'Creature'] })) }));
      return [triggered(m[0]!, { type: 'enters', subject: SELF }, [choose(from, { amount: 1, optional: true, then: [move(CREATED, 'exile', { counters: { cage: 1 } })] })])];
    },
  ],
  [
    /^~ has all activated abilities of all cards you own in exile with cage counters on them\. You may activate each of those abilities only once each turn\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, abilitiesOf: all(like({ zone: 'exile', owner: 'you', counter: 'cage' })), oncePerTurn: true }, m[0]!)],
  ],
  // Pulmonic Sliver.
  [
    /^If ~ would be put into a graveyard, you may put it on top of its owner's library instead\.$/,
    (m) => [rule({ type: 'exile_instead', dies: true, filter: { isSource: true }, to: 'library', position: 'top', optional: true }, m[0]!)],
  ],
  // Baron Helmut Zemo.
  [
    /^Boast — Exile any number of black cards from your graveyard with fifteen or more black mana symbols among their mana costs: Copy those exiled cards\. You may cast up to three of the copies without paying their mana costs\.$/,
    (m) => {
      const cost = { other: [{ type: 'exile_cards', amount: 'any', from: 'graveyard', filter: { colors: ['B'] }, atLeast: 15 }] };
      return [more('Boast — {1}: Draw a card.', (a) => a.kind === 'activated' && { cost, effects: [node('cast_copy_of', { what: EXILED, amount: 3 })] }, m[0]!)];
    },
  ],
  // Grip of Chaos.
  [
    /^Whenever a spell or ability is put onto the stack, if it has a single target, reselect its target at random\.$/,
    (m) => [triggered(m[0]!, { type: 'did', what: 'aimed', who: 'any' }, [node('retarget', { what: IT, random: true })])],
  ],
  // Uldaros Theorix.
  [
    /^When ~ enters, if you cast (?:him|her|it), exile up to one target nonland card of each card type from your graveyard\. Copy those cards\. You may cast any number of spells with total mana value (\d) or less from among the copies without paying their mana costs\.$/,
    (m) => {
      const kinds = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Planeswalker', 'Sorcery'];
      const targets = kinds.map((t, i) => ({
        what: 'object',
        filter: { zone: 'graveyard', owner: 'you', types: [t], notTypes: ['Land'] },
        upTo: true,
        ...(i ? { distinct: true } : {}),
        text: `up to one target nonland ${t.toLowerCase()} card from your graveyard`,
      }));
      const out = [move(together(...targets.map((_, index): Ref => ({ ref: 'target', index }))), 'exile')];
      return [triggered(m[0]!, { type: 'enters', subject: SELF }, [...out, node('cast_copy_of', { what: MOVED, totalMV: Number(m[1]) })], { targets, condition: cond('cast_by_you') })];
    },
  ],
  // Boreal Outrider.
  [
    /^Whenever you cast a creature spell, if \{S\} of any of that spell's colors was spent to cast it, that creature enters with an additional \+1\/\+1 counter on it\.$/,
    (m) => {
      const snow = cond('is', { of: IT, filter: { zone: 'stack', manaFrom: { snow: true, ownColors: true } } });
      return [triggered(m[0]!, { type: 'cast', who: 'you', filter: CREATURE }, [enterWith('+1/+1')], { condition: snow })];
    },
  ],
  // Apex Observatory.
  [
    /^~ enters tapped\. As it enters, choose a card type shared among two exiled cards used to craft it\.$/,
    (m) => [rule({ type: 'enters_tapped' }, m[0]!), rule({ type: 'as_enters', choice: 'card_type', options: 'shared' }, m[0]!)],
  ],
  [
    /^\{T\}: The next spell you cast this turn of the chosen type can be cast without paying its mana cost\.$/,
    (m) => [{ kind: 'activated', text: m[0]!, cost: { tap: true }, effects: [node('next_spell', { filter: { chosenType: true }, free: true })] } as unknown as AbilityNode],
  ],
  // Massimo, the Magician.
  [
    /^Whenever ~ or another creature you control enters, exile up to one target instant or sorcery card with mana value 1 from your graveyard\. If a card is exiled this way, that creature gains QUOTED_\d+\.?$/,
    (m) => {
      const text = 'Whenever this creature deals combat damage to a player, copy the exiled card. You may cast the copy without paying its mana cost.';
      const copies = triggered(text, { type: 'deals_combat_damage', subject: SELF, to: 'player' }, [node('cast_copy_of', { what: EXILED })]);
      const target = { what: 'object', filter: { zone: 'graveyard', owner: 'you', ...SPELLS, manaValue: { op: 'eq', n: 1 } }, upTo: true, text: 'up to one target instant or sorcery card with mana value 1 from your graveyard' };
      const gone = amountIs({ kind: 'count_of', of: MOVED }, 'ge', 1);
      const given = node('modify', { what: IT, until: 'game', keywords: quoted(text, copies) });
      return [triggered(m[0]!, { type: 'enters', subject: all(like(YOURS)) }, [move(AIMED, 'exile'), when(gone, [given])], { targets: [target] })];
    },
  ],
  // Qarsi Deceiver (CR 708.7, 702.37e).
  [
    /^\{T\}: Add \{C\}\. Spend this mana only to cast a face-down creature spell, pay a mana cost to turn a manifested creature face up, or pay a morph cost\.$/,
    (m) => [as('{T}: Add {C}.', (a) => a.kind === 'activated' && ({ effects: a.effects.map((e) => ({ ...e, spend: { marked: ['face_down'], special: ['morph'] } })) } as never), m[0]!)],
  ],
  // Memory Crystal (CR 702.27a).
  [/^Buyback costs cost \{(\d)\} less\.$/, (m) => [rule({ type: 'cost_modifier', who: 'each', change: 'less', amount: Number(m[1]), keyword: 'buyback' }, m[0]!)]],
  // Xeketh, Revenist Faithful (CR 702.119a).
  [
    /^Each sea monster spell you cast has emerge\. The emerge cost is equal to its mana cost\.$/,
    (m) => [rule({ type: 'spell_keyword', keyword: 'emerge', keywords: [{ id: 'emerge', costIsManaCost: true }], filter: like(SEA) }, m[0]!)],
  ],
  [
    /^Whenever a creature you control enters, if it emerged, (draw two cards, then discard a card)\.$/,
    (m) => [as(`Whenever a creature you control enters, ${m[1]}.`, (a) => a.kind === 'triggered' && ({ condition: cond('is', { of: IT, filter: { paidCost: 'emerge' } }) } as never), m[0]!)],
  ],
  // Foul Emissary.
  [
    /^When you sacrifice ~ while casting a spell with emerge, (.+)$/,
    (m) => [as(`When you sacrifice ~, ${m[1]}`, (a) => a.kind === 'triggered' && ({ trigger: { ...a.trigger, exploit: 'emerge' } } as never), m[0]!)],
  ],
  // The Noble Serpent.
  [
    /^At the beginning of your first upkeep, if ~ is in your command zone, (mill four cards)\.$/,
    (m) => {
      const early = cond('and', { all: [cond('early_turn', { max: 1 }), cond('is', { of: SELF, filter: { zone: 'command' } })] });
      return [as(`At the beginning of your upkeep, ${m[1]}.`, (a) => a.kind === 'triggered' && ({ zone: 'command', condition: early } as never), m[0]!)];
    },
  ],
  [
    /^At the beginning of your end step, return target sea monster creature card from your graveyard to the battlefield\.$/,
    (m) => {
      const target = { what: 'object', filter: { zone: 'graveyard', owner: 'you', ...CREATURE, ...SEA }, text: 'target sea monster creature card from your graveyard' };
      return [triggered(m[0]!, { type: 'phase', step: 'end', whose: 'you' }, [move(AIMED, 'battlefield')], { targets: [target] })];
    },
  ],
  // Sunglasses of Urza (CR 609.4b).
  [
    /^You may spend (white|blue|black|red|green) mana as though it were (white|blue|black|red|green) mana\.$/,
    (m) => {
      const symbol = (w: string) => ({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' })[w]!;
      return [rule({ type: 'player_rule', who: 'you', rule: 'spend_any_color', colors: [symbol(m[1]!)], quality: symbol(m[2]!) }, m[0]!)];
    },
  ],
  // Circling Vultures (CR 116.2h).
  [
    /^You may discard ~ any time you could cast an instant\.$/,
    (m) => [{ kind: 'activated', text: m[0]!, zone: 'hand', special: true, cost: { other: [{ type: 'discard_self' }] }, effects: [] } as unknown as AbilityNode],
  ],
  // Glass Asp, Nafs Asp, Sabertooth Cobra.
  [
    /^Whenever ~ deals (combat )?damage to a player, that player loses (\d) life at the beginning of their next draw step unless they pay (\{\d\}) before that (?:draw )?step\.$/,
    (m) => {
      const them: Ref = { ref: 'trigger_player' };
      const later = [unlessPaid(them, m[3]!, 'draw', them, [node('lose_life', { amount: Number(m[2]), who: them })])];
      return [triggered(m[0]!, { type: m[1] ? 'deals_combat_damage' : 'deals_damage', subject: SELF, to: 'player' }, later)];
    },
  ],
  [
    /^(Whenever ~ deals damage to a player, that player gets a poison counter)\. The player gets another poison counter at the beginning of their next upkeep unless they pay (\{\d\}) before that step\.$/,
    (m) => {
      const them: Ref = { ref: 'trigger_player' };
      const poison = node('get_counters', { who: them, counter: 'poison', amount: 1 });
      return [triggered(m[0]!, { type: 'deals_damage', subject: SELF, to: 'player' }, [poison, unlessPaid(them, m[2]!, 'upkeep', them, [poison])])];
    },
  ],
  // Adarkar Unicorn, Snowfall.
  [
    /^\{T\}: Add \{U\} or \{C\}\{U\}\. Spend this mana only to pay cumulative upkeep costs\.$/,
    (m) => [as('{T}: Add {U} or {C}{U}.', (a) => a.kind === 'activated' && ({ effects: a.effects.map((e) => ({ ...e, spend: { special: ['cumulative'] } })) } as never), m[0]!)],
  ],
  [
    /^Whenever an Island is tapped for mana, its controller may add an additional \{U\}\. If that Island is snow, its controller may add an additional \{U\}\{U\} instead\. Spend this mana only to pay cumulative upkeep costs\.$/,
    (m) => {
      const spend = { special: ['cumulative'] };
      const each_ = (filter: object, mana: string[]) =>
        triggered(m[0]!, { type: 'tapped_for_mana', subject: all(like({ subtypes: ['Island'], ...filter })), its: true }, [node('add_mana', { options: [mana], spend })]);
      return [each_({ notSupertypes: ['Snow'] }, ['U']), each_({ supertypes: ['Snow'] }, ['U', 'U'])];
    },
  ],
  // Ob Nixilis, the Adversary (CR 702.153a).
  [
    /^Casualty X\. The copy isn't legendary and has starting loyalty X\.$/,
    (m) => {
      const power = { kind: 'cost_lki', cost: 'sacrificed', stat: 'power' };
      const copies = node('copy_spell', { what: SELF, newTargets: true, except: { nonlegendary: true, loyalty: power } });
      return [
        rule({ type: 'cast_option', id: 'casualty', kind: 'additional', cost: { other: [{ type: 'sacrifice', filter: { ...CREATURE, power: { op: 'ge', n: 0 } }, amount: 1 }] } }, m[0]!),
        { ...triggered(m[0]!, { type: 'cast', who: 'you', self: true }, [copies], { condition: cond('paid', { cost: 'casualty' }) }), zone: 'stack' } as AbilityNode,
      ];
    },
  ],
  // Celestial Reunion (CR 701.4a).
  [
    /^As an additional cost to cast ~, you may choose a creature type and behold two creatures of that type\.$/,
    (m) => [
      rule({ type: 'cast_option', id: 'behold', kind: 'additional', cost: { other: [{ type: 'behold', amount: 2, filter: CREATURE, sharing: 'creature_type' }] } }, m[0]!),
      rule({ type: 'as_cast', choice: 'creature_type', options: 'revealed' }, m[0]!),
    ],
  ],
  // Tenacious Pup: a one-time boon is a delayed triggered ability with nothing to end it.
  [
    /^When ~ enters, you gain 1 life\. You get a one-time boon with QUOTED_\d+\.?$/,
    (m) => {
      const boon = node('delayed', { until: 'game', on: { who: 'you', filter: CREATURE }, effects: ['+1/+1', 'trample', 'vigilance'].map(enterWith) });
      return [triggered(m[0]!, { type: 'enters', subject: SELF }, [node('gain_life', { amount: 1, who: YOU }), boon])];
    },
  ],
  // Forsaken Crossroads.
  [
    /^When ~ enters, scry 1\. If you weren't the starting player, you may untap ~ instead\.$/,
    (m) => {
      const other = [node('scry', { amount: 1 })];
      const may = node('may_do', { effects: [node('untap', { what: SELF })], then: [], else: other });
      return [triggered(m[0]!, { type: 'enters', subject: SELF }, [when(cond('as_player', { who: YOU, cond: cond('was_starting_player') }), other, [may])])];
    },
  ],
  // Matoc, Lavamancer.
  [
    /^Whenever a source you control deals damage, if at least one permanent or player was dealt exactly (\d) of that damage, (.+)$/,
    (m) => [as(`Whenever a source you control deals damage, ${m[2]}`, (a) => a.kind === 'triggered' && ({ trigger: { ...a.trigger, to: 'any_one', atLeast: Number(m[1]), atMost: Number(m[1]) } } as never), m[0]!)],
  ],
  // Caller of the Hunt.
  [/^As an additional cost to cast ~, choose a creature type\.$/, (m) => [rule({ type: 'as_cast', choice: 'creature_type' }, m[0]!)]],
  // Retriever Phoenix (CR 701.48a).
  [
    /^As long as ~ is in your graveyard, if you would learn, you may instead return ~ to the battlefield\.$/,
    (m) => [rule({ type: 'does_instead', action: 'learn', who: 'you', effects: [move(SELF, 'battlefield')] }, m[0]!)],
  ],
  // Foraging Wickermaw.
  [
    /^(\{\d\}: Add one mana of any color)\. ~ becomes that color until end of turn\. (Activate only once each turn\.)$/,
    (m) => [
      as(`${m[1]}. ${m[2]}`, (a) => a.kind === 'activated' && ({ effects: [...a.effects, node('modify', { what: SELF, colors: ['chosen'], until: 'eot' })] } as never), m[0]!),
    ],
  ],
];

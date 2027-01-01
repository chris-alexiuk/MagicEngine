import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import { as } from './brink.js';
import { aimed, like, when } from './loose.js';
import { all, choose } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, node, rule, SELF, triggered } from './rarer.js';
import { CREATED, move, YOU, type Reader } from './whole.js';

/** Conspiracies, what was noted in a draft, playing for ante, and cards outside the game (CR 315, 400.11, 407, 905). */

const ref = (x: object): Ref => x as unknown as Ref;
const activated = (text: string, cost: object, effects: EffectNode[], more: object = {}) => ({ kind: 'activated', text, cost, effects, ...more }) as unknown as AbilityNode;
const BASIC_LAND = { supertypes: ['Basic'], types: ['Land'] };

// --- drafts (CR 905.2): what a card does in the draft is over before the game begins; what was noted then goes with it ------------

const noted = (named: string, what: string) => ({ draftNoted: { named, what } });
const highest = (named: string) => ({ kind: 'highest_noted', named });
/** Cards exiled before the game "with cards named ~". */
const aside = (name: string, more: object = {}): Ref => all(like({ zone: 'exile', owner: 'you', setAside: name, ...more }));
const WORDS: Record<string, string> = {
  flying: 'flying', 'first strike': 'first_strike', 'double strike': 'double_strike', deathtouch: 'deathtouch', haste: 'haste', hexproof: 'hexproof', indestructible: 'indestructible',
  lifelink: 'lifelink', menace: 'menace', reach: 'reach', vigilance: 'vigilance',
};
/** (A card's own text names it in both ways.) */
const own = (line: RegExp) => new RegExp(line.source.replace(/this (?:card|creature|artifact)/g, '(?:$&|~)'));
const drafted = (line: RegExp, notes?: string, more: object = {}): OtherWords => [own(line), (m) => [rule({ type: 'drafted', ...(notes ? { notes } : {}), ...more }, m[0]!)]];
const DRAFT_LINES: OtherWords[] = [
  drafted(/^Draft this card face up\.$/),
  drafted(/^Reveal this card as you draft it\. Reveal the next card you draft and note its name\.$/, 'name'),
  drafted(/^Reveal this card as you draft it and note how many cards you've drafted this draft round, including this card\.$/, 'number'),
  drafted(/^Reveal this card as you draft it and note the player who passed it to you\.$/, 'player'),
  drafted(/^Reveal this card as you draft it\. The player to your right chooses a color, you choose another color, then the player to your left chooses a third color\.$/, 'color'),
  drafted(/^Reveal this card as you draft it\. The next time a player drafts a card from this booster pack, guess that card's name\. Then that player reveals the drafted card\.$/, 'yes'),
  drafted(/^Reveal this card as you draft it\. You may look at the next card drafted from this booster pack\.$/),
  drafted(/^Reveal this card as you draft it\. After you draft this card, you may add a booster pack to the draft\.$/),
  drafted(/^Instead of drafting a card from a booster pack, you may draft each card in that booster pack, one at a time\. If you do, turn this card face down and you can't draft cards for the rest of this draft round\.$/),
  drafted(/^As you draft a card, you may remove it from the draft face up\.$/, 'keyword'),
  drafted(/^As you draft a card, you may remove it from the draft face down\.$/, 'number'),
  drafted(/^As you draft a card, you may draft an additional card from that booster pack\. If you do, (?:put this card into that booster pack|turn this card face down, then pass the next booster pack without drafting a card from it)\.$/),
  drafted(/^As you draft a (?:creature )?card, you may reveal it, note its name, then turn this card face down\.$/, 'name'),
  drafted(/^As you draft a creature card, you may reveal it, note its creature types, then turn this card face down\.$/, 'creature_type'),
  drafted(/^As long as this card is face up during the draft, you can't look at booster packs and must draft cards at random\. After you draft three cards this way, turn this card face down\.$/),
  drafted(/^Each player passes the last card from each booster pack to a player who drafted a card named .+\.$/),
  drafted(/^During the draft, you may turn this card face down\. If you do, look at [^.]+\.$/),
  drafted(/^Immediately after the draft, you may reveal a card in your card pool\. Each other player may offer you one card in their card pool in exchange\. You may accept any one offer\.$/),
  [
    own(/^Before you shuffle your deck to start the game, you may reveal this card from your deck and exile (an instant or sorcery card|a creature card|three or more creature cards) you drafted that (?:isn't|aren't) in your deck\.$/),
    (m) => [rule({ type: 'drafted', notes: 'exile', amount: m[1]!.startsWith('three') ? 3 : 1, filter: { types: m[1]!.includes('instant') ? ['Instant', 'Sorcery'] : ['Creature'] } }, m[0]!)],
  ],
  // Animus of Predation.
  [
    /^If you removed a creature card with flying from the draft with cards named ~, (?:~|this creature) has flying\. The same is true for (.+), and (\w+)\.$/,
    (m, name) => {
      const words = ['flying', ...m[1]!.split(', '), m[2]!].map((w) => WORDS[w]);
      if (words.includes(undefined)) return null;
      return words.map((id) => rule({ type: 'continuous', affected: SELF, keywords: [{ id }], condition: cond('draft_noted', { named: name, word: id }) }, m[0]!));
    },
  ],
  // Lurking Automaton, Cogwork Grinder.
  [
    /^~ enters with X \+1\/\+1 counters on it, where X is the (?:highest number you noted for|number of cards you removed from the draft with) cards named ~\.$/,
    (m, name) => [rule({ type: 'enters_with_counters', counter: '+1/+1', amount: highest(name) }, m[0]!)],
  ],
  // Cogwork Tracker.
  [
    /^~ attacks a player you noted for cards named ~ each combat if able\.$/,
    (m, name) => [rule({ type: 'continuous', affected: SELF, combat: { attacking: { ref: 'noted_players', named: name } } }, m[0]!)],
  ],
  // Noble Banneret.
  [
    own(/^As long as you control one or more creatures with a name you noted for cards named ~, this creature and those creatures get \+1\/\+1 and have lifelink\.$/),
    (m, name) => {
      const those = { ...CREATURE, controller: 'you', ...noted(name, 'name') };
      return [rule({ type: 'continuous', affected: all(like({ ...those, orSource: true })), power: 1, toughness: 1, keywords: [{ id: 'lifelink' }], condition: cond('count', { who: 'you', filter: those, min: 1 }) }, m[0]!)];
    },
  ],
  // Paliano Vanguard.
  [
    /^Other creatures you control of a type you noted for cards named ~ get \+1\/\+1\.$/,
    (m, name) => [rule({ type: 'continuous', affected: all(like({ ...CREATURE, controller: 'you', other: true, ...noted(name, 'creature_type') })), power: 1, toughness: 1 }, m[0]!)],
  ],
  // Paliano, the High City.
  [
    /^\{T\}: Add one mana of any color chosen as you drafted cards named ~\.$/,
    (m, name) => [activated(m[0]!, { tap: true }, [node('add_mana', { anyColor: 1, named: name })], { mana: true })],
  ],
  // Spire Phantasm.
  [
    /^When ~ enters, if you guessed correctly for a card named ~, (draw a card)\.$/,
    (m, name) => [as(`When ~ enters, ${m[1]}.`, () => ({ condition: cond('draft_noted', { named: name }) }), m[0]!)],
  ],
  // Smuggler Captain.
  [
    /^When ~ enters, you may search your library for a card with a name you noted for cards named ~, reveal it, put it into your hand, then shuffle\.$/,
    (m, name) => [
      triggered(m[0]!, { type: 'enters', subject: SELF }, [
        node('may', { effects: [node('search', { filter: { zone: 'library', owner: 'you', ...noted(name, 'name') }, amount: 1, to: 'hand', reveal: true })] }),
      ]),
    ],
  ],
  // Aether Searcher. (Cast before the library is shuffled.)
  [
    /^When ~ enters, you may search your hand and\/or library for a card with a name noted as you drafted cards named ~\. You may cast it without paying its mana cost\. If you search your library this way, shuffle\.$/,
    (m, name) => {
      const there = all(like({ anyOf: ['library', 'hand'].map((zone) => ({ zone, owner: 'you', ...noted(name, 'name') })) }));
      const casts = choose(there, { amount: 1, optional: true, then: [node('cast_free', { what: CREATED })] });
      return [triggered(m[0]!, { type: 'enters', subject: SELF }, [node('may', { effects: [casts, node('shuffle', { who: YOU })] })])];
    },
  ],
  // Arcane Savant.
  [
    /^When ~ enters, copy a card you exiled with cards named ~\. You may cast the copy without paying its mana cost\.$/,
    (m, name) => [triggered(m[0]!, { type: 'enters', subject: SELF }, [choose(aside(name), { amount: 1, then: [node('cast_copy_of', { what: CREATED })] })])],
  ],
  // Caller of the Untamed: any of those with that mana value (the release notes).
  [
    /^\{X\}, \{T\}: Create a token that's a copy of a card you exiled with cards named ~\. X is the mana value of that card\.$/,
    (m, name) => [
      activated(m[0]!, { tap: true, mana: '{X}' }, [
        choose(aside(name, { manaValue: { op: 'eq', n: 'X' } }), { amount: 1, then: [node('create_token', { amount: 1, copyOf: CREATED, who: YOU })] }),
      ]),
    ],
  ],
  // Volatile Chimera.
  [
    /^\{1\}\{R\}: Choose a card at random you exiled with cards named ~\. ~ becomes a copy of that card, except it has this ability\.$/,
    (m, name) => [
      activated(m[0]!, { mana: '{1}{R}' }, [
        choose(aside(name), { amount: 1, random: true, then: [node('become_copy', { what: SELF, of: CREATED, except: { keepThisAbility: true } })] }),
      ]),
    ],
  ],
];

// --- conspiracies ----------------------------------------------------------------------------------------------------------

/** Marchesa's Surprise Party: a special action in that step (the release notes), and what it brings is a trigger. */
const PARTY = ["You've cast three or more spells this turn.", 'An opponent lost 6 or more life this turn.', 'There are nine or more cards in your graveyard.'];
const MET = [
  cond('this_turn', { event: 'you_cast', min: 3 }),
  amountIs({ kind: 'life_this_turn', who: 'an_opponent', stat: 'lost' }, 'ge', 6),
  cond('graveyard', { op: 'ge', n: 9 }),
];
const CONSPIRACY_LINES: OtherWords[] = [
  [/^Your minimum deck size is reduced by five\.$/, (m) => [rule({ type: 'min_deck_size', amount: -5 }, m[0]!)]],
  [
    /^Draw an additional hand of seven cards as the game begins\. Before taking mulligans, shuffle all but one of your hands into your library\.$/,
    (m) => [rule({ type: 'extra_opening_hand', amount: 7 }, m[0]!)],
  ],
  [/^You are the starting player\. If multiple players would be the starting player, one of those players is chosen at random\.$/, (m) => [rule({ type: 'starting_player' }, m[0]!)]],
  [
    /^Your starting deck can't have basic land cards and your starting hand size is five\.$/,
    (m) => [rule({ type: 'deck_without', filter: BASIC_LAND }, m[0]!), rule({ type: 'starting_hand', amount: 5 }, m[0]!)],
  ],
  [
    /^(Exile a card from your hand): This turn, you may play basic lands from outside the game\.$/,
    (m) => [as(`${m[1]}: Draw a card.`, () => ({ effects: [node('grant_play', { what: all(like({ zone: 'outside', owner: 'you', ...BASIC_LAND })), mode: 'play', until: 'eot' })] }), m[0]!)],
  ],
  [/^Before drawing your opening hand, choose 1, 2, or 3\.$/, (m) => [rule({ type: 'choose_before_game', options: ['1', '2', '3'] }, m[0]!)]],
  [
    /^You may spend mana as though it were mana of any color to cast (creature spells with mana value equal to the chosen number|spells with the chosen name)\.$/,
    (m) => {
      const filter = m[1]!.endsWith('name') ? { chosenName: true } : { ...CREATURE, manaValue: { op: 'eq', n: { kind: 'chosen_number' } } };
      return [rule({ type: 'player_rule', who: 'you', rule: 'spend_any_color', filter }, m[0]!)];
    },
  ],
  // Hold the Perimeter, Sentinel Dispatch.
  [
    /^At the beginning of (your first upkeep|each other player's first upkeep|the first upkeep), (.+)$/,
    (m) => {
      const step = { 'your first upkeep': 'your upkeep', "each other player's first upkeep": "each opponent's upkeep", 'the first upkeep': 'each upkeep' }[m[1]!]!;
      return [as(`At the beginning of ${step}, ${m[2]}`, (a) => ({ trigger: { ...(a.trigger as object), first: true } }), m[0]!)];
    },
  ],
  [/^You can't attack with an odd number of creatures\.$/, (m) => [rule({ type: 'player_rule', who: 'you', rule: 'attack_in_twos' }, m[0]!)]],
  // Secret Summoning.
  [
    /^(Whenever a creature you control with the chosen name enters), you may search your library for any number of cards with that name, reveal them, put them into your hand, then shuffle\.$/,
    (m) => [
      triggered(m[0]!, { type: 'enters', subject: all(like({ ...CREATURE, controller: 'you', chosenName: true })) }, [
        node('may', { effects: [node('search', { filter: { zone: 'library', owner: 'you', chosenName: true }, amount: 999, upTo: true, to: 'hand', reveal: true })] }),
      ]),
    ],
  ],
  // Summoner's Bond.
  [
    /^Whenever you cast a creature spell with one of the chosen names, you may search your library for a creature card with the other chosen name, reveal it, put it into your hand, then shuffle\.$/,
    (m) => {
      const other = { zone: 'library', owner: 'you', ...CREATURE, chosenName: true, differentNameAs: { ref: 'trigger_object' } };
      return [triggered(m[0]!, { type: 'cast', who: 'you', filter: { ...CREATURE, chosenName: true } }, [node('may', { effects: [node('search', { filter: other, amount: 1, to: 'hand', reveal: true })] })])];
    },
  ],
  // Echoing Boon.
  [
    /^Whenever you cast an instant or sorcery spell, if it targets a creature you control with the chosen name, you may copy that spell and may choose new targets for the copy\.$/,
    (m) => {
      const trigger = { type: 'cast', who: 'you', filter: { types: ['Instant', 'Sorcery'] }, targets: { objects: { ...CREATURE, controller: 'you', chosenName: true } } };
      return [triggered(m[0]!, trigger, [node('may', { effects: [node('copy_spell', { what: { ref: 'trigger_object' }, newTargets: true })] })])];
    },
  ],
  // Worldknit.
  [
    /^As long as every card in your card pool started the game in your library or in the command zone, (.+)$/,
    (m) => [as(`${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)}`, (a) => ({ effect: { ...(a.effect as object), condition: cond('whole_pool') } }), m[0]!)],
  ],
  [/^(?:Reward — )?Draw a card\.$/, (m, name) => (name === "Marchesa's Surprise Party" ? [rule({ type: 'choose_before_game', options: PARTY, secret: true }, m[0]!)] : null)],
  [
    /^• (.+)$/,
    (m) => {
      const i = PARTY.indexOf(m[1]!);
      if (i < 0) return null;
      const ready = cond('and', { all: [cond('step', { step: 'end', yours: true }), cond('chosen_word', { word: PARTY[i] }), MET[i]] });
      const reward = node('reflexive', { abilities: [triggered('When you do, draw a card.', { type: 'reflexive' }, [node('draw', { amount: 1, who: YOU })])] });
      return [activated(m[1]!, {}, [node('mission_done'), reward], { special: true, activateIf: ready })];
    },
  ],
];

// --- ante ------------------------------------------------------------------------------------------------------------------

const ante = (more: object = {}) => node('ante', more);
const pays = (who: Ref) => node('lose_life', { amount: 10, paid: true, who });
const TOP = ante();
export const COBALT: Reader[] = [
  [/^[Dd]iscard your hand, ante the top card of your library, then draw seven cards\.$/, () => [node('discard', { all: true, amount: 0, who: YOU }), TOP, node('draw', { amount: 7, who: YOU })]],
  // Darkpact. (CR 701.12: without a library there is nothing to exchange.)
  [
    /^You own target card in the ante\. Exchange that card with the top card of your library\.$/,
    (_, b) => {
      const it = aimed(b, { what: 'object', filter: like({ zone: 'ante' }), text: 'target card in the ante' });
      const some = amountIs({ kind: 'cards', zone: 'library' }, 'ge', 1);
      return [node('own', { what: it, who: YOU }), when(some, [TOP, move(it, 'library', { position: 'top' })])];
    },
  ],
  [/^[Ee]ach player antes the top card of their library\.$/, () => [node('players_do', { players: { ref: 'players', who: 'each' }, effects: [TOP] })]],
  // Jeweled Bird.
  [
    /^Ante (?:~|this artifact)\. If you do, put all other cards you own from the ante into your graveyard, then draw a card\.$/,
    () => [
      node('may_do', {
        mandatory: true,
        effects: [ante({ what: SELF })],
        then: [move(all(like({ zone: 'ante', owner: 'you', other: true })), 'graveyard'), node('draw', { amount: 1, who: YOU })],
      }),
    ],
  ],
  // Rebirth.
  [
    /^[Ee]ach player may ante the top card of their library\. If a player does, that player's life total becomes 20\.$/,
    () => [node('players_do', { players: { ref: 'players', who: 'each' }, effects: [node('may_do', { effects: [TOP], then: [node('set_life', { who: YOU, amount: 20 })] })] })],
  ],
  // Amulet of Quoz.
  [
    /^Target opponent may ante the top card of their library\. If they don't, you flip a coin\. If you win the flip, that player loses the game\. If you lose the flip, you lose the game\.$/,
    (_, b) => {
      const them = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      const loses = (who: Ref) => [node('game_result', { who, result: 'lose' })];
      return [
        node('may_do', {
          who: them,
          effects: [ante({ who: them })],
          then: [],
          else: [node('flip_coin'), when(cond('won_flip'), loses(them)), when(cond('won_flip', { not: true }), loses(YOU))],
        }),
      ];
    },
  ],
  // Bronze Tablet.
  [
    /^Exile (?:~|this artifact) and target nontoken permanent an opponent owns\. That player may pay 10 life\. If they do, put (?:this card|~) into its owner's graveyard\. Otherwise, that player owns (?:this card|~) and you own the other exiled card\.$/,
    (_, b) => {
      const it = aimed(b, { what: 'object', filter: like({ owner: 'opponent', token: false }), text: 'target nontoken permanent an opponent owns' });
      const they = ref({ ref: 'owner_of', of: it });
      return [
        move(ref({ ref: 'together', of: [SELF, it] }), 'exile'),
        node('may_do', { who: they, effects: [pays(they)], then: [move(SELF, 'graveyard')], else: [node('own', { what: SELF, who: they }), node('own', { what: it, who: YOU })] }),
      ];
    },
  ],
  // Tempest Efreet.
  [
    /^Target opponent may pay 10 life\. If that player doesn't, they reveal a card at random from their hand\. Exchange ownership of the revealed card and ~\. Put the revealed card into your hand and ~ from anywhere into that player's graveyard\. This change in ownership is permanent\.$/,
    (_, b) => {
      const them = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      const swap = node('own', { what: ref({ ref: 'chosen_object' }), with: SELF, to: 'hand' });
      return [node('may_do', { who: them, effects: [pays(them)], then: [], else: [node('reveal_random', { who: them }), swap] })];
    },
  ],
  // Timmerian Fiends.
  [
    /^The owner of target artifact may ante the top card of their library\. If that player doesn't, exchange ownership of that artifact and ~\. Put the artifact card into your graveyard and ~ from anywhere into that player's graveyard\. This change in ownership is permanent\.$/,
    (_, b) => {
      const it = aimed(b, { what: 'object', filter: like({ zone: 'battlefield', types: ['Artifact'] }), text: 'target artifact' });
      const they = ref({ ref: 'owner_of', of: it });
      return [node('may_do', { who: they, effects: [ante({ who: they })], then: [], else: [node('own', { what: it, with: SELF, to: 'graveyard' })] })];
    },
  ],
  // Garbage Fire, Custodi Peacekeeper, Regicide.
  [
    /^~ deals damage to target creature equal to the highest number you noted for cards named ~\.$/,
    (_, b) => [node('deal_damage', { amount: highest(b.env.cardName), to: aimed(b, { what: 'object', filter: like({ zone: 'battlefield', ...CREATURE }), text: 'target creature' }) })],
  ],
  [
    /^Tap target creature with power less than or equal to the highest number you noted for cards named ~\.$/,
    (_, b) => [node('tap', { what: aimed(b, { what: 'object', filter: like({ zone: 'battlefield', ...CREATURE, power: { op: 'le', n: highest(b.env.cardName) } }), text: 'target creature' }) })],
  ],
  [
    /^Destroy target creature that's one or more of the colors chosen as you drafted cards named ~\.$/,
    (_, b) => [node('destroy', { what: aimed(b, { what: 'object', filter: like({ zone: 'battlefield', ...CREATURE, ...noted(b.env.cardName, 'color') }), text: 'target creature that’s one of those colors' }) })],
  ],

  // --- outside the game (CR 400.11) ------------------------------------------------------------------------------------------

  // Wish.
  [/^You may play a card you own from outside the game this turn\.$/, () => [node('grant_play', { what: all(like({ zone: 'outside', owner: 'you' })), mode: 'play', until: 'eot', one: true })]],
  // Spawnsire of Ulamog.
  [
    /^Cast any number of Eldrazi spells from among cards you own outside the game without paying their mana costs\.$/,
    () => [node('cast_among_free', { what: all(like({ zone: 'outside', owner: 'you' })), filter: { subtypes: ['Eldrazi'] } })],
  ],
  // Turtles Forever.
  [
    /^Search your library and\/or outside the game for exactly four legendary creature cards you own with different names, then reveal those cards\. An opponent chooses two of them\. Put the chosen cards into your hand and shuffle the rest into your library\.$/,
    () => [
      node('choose_opponent'),
      node('search', {
        filter: { zone: 'library', owner: 'you', supertypes: ['Legendary'], ...CREATURE },
        zones: ['library', 'outside'],
        amount: 4,
        distinct: 'name',
        exactly: true,
        reveal: true,
        to: 'hand',
        divide: { chooser: { ref: 'chosen_opponent' }, count: 2, chosenTo: 'hand', restTo: 'library' },
      }),
    ],
  ],
  // Extrapolate the Impossible.
  [
    /^You may reveal exactly two cards you own with different names from outside the game\. An opponent chooses one of them\. You put that card into your hand\.$/,
    () => [
      node('choose_opponent'),
      node('may', {
        effects: [
          choose(all(like({ zone: 'outside', owner: 'you' })), {
            amount: 2,
            distinct: 'name',
            reveal: true,
            then: [choose(CREATED, { amount: 1, chooser: { ref: 'chosen_opponent' }, then: [move(CREATED, 'hand')] })],
          }),
        ],
      }),
    ],
  ],
];

export const COBALT_LINES: OtherWords[] = [
  ...DRAFT_LINES,
  ...CONSPIRACY_LINES,
  [/^Remove (?:this card|~) from your deck before playing if you're not playing for ante\.$/, (m) => [rule({ type: 'ante_only' }, m[0]!)]],
  // The Holodeck.
  [
    /^Once during each of your turns, you may play a permanent card you own from outside the game or from your graveyard\.$/,
    (m) => [rule({ type: 'play_pass', zones: ['outside', 'graveyard'], lands: true, spells: { types: ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'] }, once: 'yours' }, m[0]!)],
  ],
];

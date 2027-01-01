import type { AbilityNode, AmountExpr, Ref } from '@mtg/schema';
import { as } from './brink.js';
import { aimed, like, PICKED } from './loose.js';
import { all } from './odd.js';
import type { OtherWords } from './other-words.js';
import { cond, CREATURE, node, rule, SELF, triggered } from './rarer.js';
import { move, YOU, type Reader } from './whole.js';

/** The very last of the cards people play. */

const own = (line: RegExp) => new RegExp(line.source.replace(/[Tt]his (?:card|creature|artifact|enchantment|land|spell|Aura|Vehicle)/g, '(?:$&|~)'), line.flags);
const stored = (n?: number): AmountExpr => ({ kind: 'stored_results', ...(n === undefined ? {} : { n }) });
const IT: Ref = { ref: 'trigger_object' };
const AIMED: Ref = { ref: 'target', index: 0 };
const HOST: Ref = { ref: 'attached' };
const here = (filter: object = {}) => like({ zone: 'battlefield', ...filter });
const SNOW_LANDS = { types: ['Land'], supertypes: ['Snow'] };

export const EBONY: Reader[] = [
  // Zevlor, Elturel Exile.
  [
    /^When you next cast an instant or sorcery spell that targets only a single opponent or a single permanent an opponent controls this turn, for each other opponent, choose that player or a permanent they control, copy that spell, and the copy targets the chosen player or permanent\.$/,
    (m) => {
      const aimed = { players: 'opponents', objects: { controller: 'opponent', zone: 'battlefield' }, only: true };
      const then = triggered(m[0]!, { type: 'cast', who: 'you', filter: { types: ['Instant', 'Sorcery'] }, targets: aimed }, [node('copy_for_others', { what: IT })]);
      return [node('turn_trigger', { ability: then, once: true })];
    },
  ],
  // Centaur of Attention (CR 706.8).
  [/^Roll five six-sided dice and store those results on it\.$/, () => [node('roll_die', { sides: 6, count: 5 }), node('store_results', { what: SELF })]],
  [own(/^You may reroll any number of this creature's stored results\.$/), () => [node('reroll_stored', { what: SELF })]],
  // Soul Echo.
  [
    own(/^Sacrifice this enchantment if there are no echo counters on it\. Otherwise, target opponent may choose that for each 1 damage that would be dealt to you until your next upkeep, you remove an echo counter from this enchantment instead\.$/i),
    (_, b) => {
      const text = 'For each 1 damage that would be dealt to you, you remove an echo counter from it instead.';
      const gone = node('remove_counters', { what: all(like({ those: SELF })), counter: 'echo', amount: { kind: 'event' } });
      const echoes = rule({ type: 'prevent_damage', damage: { players: 'you' }, instead: true, then: [gone] }, text);
      const they = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      return [
        node('if', {
          cond: cond('counters', { of: SELF, counter: 'echo', min: 1 }),
          effects: [node('may_do', { who: they, effects: [node('standing_rule', { until: 'your_next_upkeep', abilities: [echoes], text })] })],
          else: [node('sacrifice', { what: SELF })],
        }),
      ];
    },
  ],
  // Backdraft.
  [
    /^Choose a player who cast one or more sorcery spells this turn\. ~ deals damage to that player equal to half the damage dealt by one of those sorcery spells this turn, rounded down\.$/,
    () => [
      node('choose_spell_cast', { filter: { types: ['Sorcery'] } }),
      node('deal_damage', { amount: { kind: 'chosen_number', half: 'down' }, to: { ref: 'chosen_opponent' } }),
    ],
  ],
  // Protective Sphere.
  [
    /^Prevent all damage that would be dealt to you this turn by a source of your choice that shares a color with the mana spent on this activation cost\.$/,
    () => [node('prevent_chosen_source', { filter: { sharesColorWith: { ref: 'ability_mana' } }, amount: 'all', to: YOU })],
  ],
  // Balduvian Fallen.
  [
    /^It gets \+1\/\+0 until end of turn for each \{B\} or \{R\} spent this way\.$/i,
    () => [node('modify', { what: SELF, power: { kind: 'upkeep_mana', colors: ['B', 'R'] }, toughness: 0, until: 'eot' })],
  ],
  // Glyph of Reincarnation.
  [
    /^Destroy all creatures that were blocked by target Wall this turn\. They can't be regenerated\. For each creature that died this way, put a creature card from the graveyard of the player who controlled that creature the last time it became blocked by that Wall onto the battlefield under its owner's control\.$/,
    (_, b) => {
      const wall = aimed(b, { what: 'object', filter: here({ subtypes: ['Wall'] }), text: 'target Wall' });
      return [node('destroy', { what: all(here({ ...CREATURE, blockedWith: { those: wall } })), noRegen: true }), node('reincarnate', { what: wall })];
    },
  ],
  // Piracy.
  [
    /^Until end of turn, you may tap lands you don't control for mana\. Spend this mana only to cast spells\.$/,
    () => [node('player_effect', { who: YOU, rule: 'taps_any_land', until: 'eot' })],
  ],
  // North Star.
  [
    /^For one spell this turn, you may spend mana as though it were mana of any type to pay that spell's mana cost\.$/,
    () => [node('player_effect', { who: YOU, rule: 'any_type_once', until: 'eot' })],
  ],
  // Ertai's Meddling.
  [
    /^Target spell's controller exiles it with X delay counters on it\.$/,
    (_, b) => [node('meddle', { what: aimed(b, { what: 'object', filter: like({ zone: 'stack' }), text: 'target spell' }), amount: 'X' })],
  ],
  [
    /^At the beginning of each of that player's upkeeps, if that card is exiled, remove a delay counter from it\. If the card has no delay counters on it, the player puts it onto the stack as a copy of the original spell\.$/,
    (m) => {
      const each = triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'chosen' }, [node('unmeddle', { what: all(like({ zone: 'exile', those: { ref: 'moved_onto' } })) })]);
      return [node('standing_rule', { until: 'game', who: { ref: 'chosen_opponent' }, abilities: [each], text: m[0]! })];
    },
  ],
  // Myra the Magnificent.
  [
    /^Exile target instant or sorcery card with mana value X from your graveyard and choose an Attraction you control that doesn't have a midway counter on it\. Put a midway counter on it\. For as long as that Attraction is on the battlefield, whenever you visit it, copy the exiled card\. You may cast the copy without paying its mana cost\.$/,
    (_, b) => {
      const card = { types: ['Instant', 'Sorcery'], manaValue: { op: 'eq', n: 'X' }, zone: 'graveyard', owner: 'you' };
      const it = aimed(b, { what: 'object', filter: like(card), text: 'target instant or sorcery card with mana value X from your graveyard' });
      const rides = here({ controller: 'you', subtypes: ['Attraction'], notCounter: 'midway' });
      const again = triggered('Whenever you visit it, copy the exiled card. You may cast the copy without paying its mana cost.', { type: 'did', what: 'visited', who: 'you', subject: all(like({ those: PICKED })) }, [
        node('cast_copy_of', { what: all(like({ zone: 'exile', those: it })) }),
      ]);
      return [
        move(it, 'exile'),
        node('choose_among', { from: all(rides), amount: 1, mark: true }),
        node('add_counters', { what: PICKED, counter: 'midway', amount: 1 }),
        node('turn_trigger', { ability: again, until: 'game' }),
      ];
    },
  ],
];

export const EBONY_LINES: OtherWords[] = [
  [
    own(/^This creature gets \+X\/\+X, where X is the greatest number of stored results on it of the same value\.$/),
    (m) => [rule({ type: 'continuous', affected: SELF, power: stored(), toughness: stored() }, m[0]!)],
  ],
  // Monitor Monitor (CR 706.2b).
  [/^Once each turn, you may pay (\{1\}) to reroll one or more dice you rolled\.$/, (m) => [rule({ type: 'reroll_dice', cost: m[1]! }, m[0]!)]],
  // Vedalken Squirrel-Whacker.
  [
    own(/^As this creature enters, roll a six-sided die twice\. Its base power becomes the first result and its base toughness becomes the second result\.$/),
    (m) => [
      rule({ type: 'as_enters', choice: 'do', effects: [node('roll_die', { sides: 6, count: 2 }), node('store_results', { what: SELF })] }, m[0]!),
      rule({ type: 'continuous', affected: SELF, setPower: stored(0), setToughness: stored(1), setLayer: '7a' }, m[0]!),
    ],
  ],
  [
    own(/^If you would roll one or more six-sided dice, instead roll them and you may exchange one result with this creature's base power or base toughness\.$/),
    (m) => [rule({ type: 'exchange_roll' }, m[0]!)],
  ],
  // Chira, All In.
  [
    /^Whenever you discard one or more cards at random, select one or more targets at random, choose one or more modes at random, flip one or more coins, or roll one or more dice, put a \+1\/\+1 counter on ~ and create a tapped Treasure token\.$/,
    (m) => [as('Whenever you discard a card, put a +1/+1 counter on ~ and create a tapped Treasure token.', () => ({ trigger: { type: 'did', what: 'by_chance', who: 'you' } }), m[0]!)],
  ],
  // Sahir, Visitor in Darkness.
  [
    /^(?:Eminence — )?At the beginning of your upkeep, ~ deals 1 damage to you\. This ability triggers only if ~ is in the command zone or on the battlefield\.$/,
    (m) => [triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'you' }, [node('deal_damage', { amount: 1, to: YOU })], { zone: 'command' })],
  ],
  [
    /^Whenever a source you control deals exactly 1 damage to you and whenever a spell or ability you control causes you to lose exactly 1 life, put a \+1\/\+1 counter on ~\. If this is the second time this ability has resolved this turn, draw a card\.$/,
    (m) => {
      const one = { atLeast: 1, atMost: 1 };
      const either = [
        { type: 'deals_damage', subject: all(like({ controller: 'you' })), to: 'you', ...one },
        { type: 'lose_life', who: 'you', ...one, while: cond('caused', { who: 'you' }) },
      ];
      return [
        triggered(m[0]!, { type: 'either', of: either }, [
          node('add_counters', { what: SELF, counter: '+1/+1', amount: 1 }),
          node('if', { cond: cond('ability_resolutions', { n: 2 }), effects: [node('draw', { amount: 1, who: YOU })] }),
        ]),
      ];
    },
  ],
  // Chorus of the Conclave.
  [
    /^As an additional cost to cast creature spells, you may pay any amount of mana\. If you do, that creature enters with that many additional \+1\/\+1 counters on it\.$/,
    (m) => {
      const paid = { kind: 'paid_times', cost: 'chorus' };
      const pays = rule({ type: 'cast_option', id: 'chorus', kind: 'additional', cost: { mana: '{1}' }, repeatable: true }, m[0]!);
      const enters = rule({ type: 'enters_with_counters', counter: '+1/+1', amount: paid }, m[0]!);
      return [rule({ type: 'spell_keyword', keyword: 'chorus', keywords: [{ id: 'chorus', abilities: [pays, enters] }], filter: CREATURE }, m[0]!)];
    },
  ],
  // Urgent Necropsy.
  [
    own(/^As an additional cost to cast this spell, collect evidence X, where X is the total mana value of the permanents this spell targets\.$/),
    (m) => [rule({ type: 'additional_cost', cost: { type: 'collect_evidence', amount: { kind: 'targets_mana_value' } } }, m[0]!)],
  ],
  // Dracoplasm.
  [
    own(/^As this creature enters, sacrifice any number of creatures\. This creature's power becomes the total power of those creatures and its toughness becomes their total toughness\.$/),
    (m) => {
      const total = (stat: string) => node('store_number', { amount: { kind: 'moved_this_way', how: 'sacrificed', stat } });
      const effects = [node('sacrifice_choice', { who: YOU, filter: CREATURE, amount: 99, anyNumber: true }), total('power'), total('toughness')];
      return [
        rule({ type: 'as_enters', choice: 'do', effects }, m[0]!),
        rule({ type: 'continuous', affected: SELF, setPower: stored(0), setToughness: stored(1), setLayer: '7a' }, m[0]!),
      ];
    },
  ],
  // Snowblind.
  [
    /^Enchanted creature gets -X\/-Y\. If that creature is attacking, X is the number of snow lands defending player controls\. Otherwise, X is the number of snow lands its controller controls\. Y is equal to X or to enchanted creature's toughness minus 1, whichever is smaller\.$/,
    (m) => {
      const attacking = cond('is', { of: HOST, filter: { combat: 'attacking' } });
      const sapped = (whose: object, condition: object) =>
        rule({ type: 'continuous', affected: HOST, power: { kind: 'count', filter: { ...SNOW_LANDS, ...whose }, times: -1 }, toughness: { kind: 'down_to_one' }, condition }, m[0]!);
      return [sapped({ controller: 'defending' }, attacking), sapped({ controlledBy: { ref: 'controller_of', of: HOST } }, cond('not', { cond: attacking }))];
    },
  ],
  // Torrent of Lava (CR 113.6).
  [
    /^As long as ~ is on the stack, each creature has "?(?:QUOTED_\d+|\{T\}: Prevent the next 1 damage that would be dealt to this creature by ~ this turn\.)"?\.?$/,
    (m) => {
      const text = '{T}: Prevent the next 1 damage that would be dealt to this creature by Torrent of Lava this turn.';
      const its = { kind: 'activated', text, cost: { tap: true }, effects: [node('prevent', { amount: 1, to: SELF, by: { ref: 'granter' } })] };
      return [rule({ type: 'continuous', affected: all(here(CREATURE)), fromGraveyard: 'stack', keywords: [{ id: 'ability', text, granter: true, abilities: [its] }] }, m[0]!)];
    },
  ],
  // Lightning Storm (CR 113.6).
  [
    /^Discard a land card: Put two charge counters on ~\. You may choose a new target for it\. Any player may activate this ability but only if ~ is on the stack\.$/,
    (m) => {
      const aims = node('may', { effects: [node('retarget', { what: SELF })] });
      const cost = { other: [{ type: 'discard', amount: 1, filter: { types: ['Land'] } }] };
      const effects = [node('add_counters', { what: SELF, counter: 'charge', amount: 2 }), aims];
      return [{ kind: 'activated', text: m[0]!, cost, effects, zone: 'stack', anyPlayer: true } as unknown as AbilityNode];
    },
  ],
  // Ghostly Flame.
  [/^Black and\/or red permanents and spells are colorless sources of damage\.$/, (m) => [rule({ type: 'colorless_sources', colors: ['B', 'R'] }, m[0]!)]],
  // Cyclopean Tomb.
  [
    own(/^When this artifact is put into a graveyard from the battlefield, at the beginning of each of your upkeeps for the rest of the game, remove all mire counters from a land that a mire counter was put onto with this artifact but that a mire counter has not been removed from with this artifact\.$/),
    (m) => {
      const text = 'At the beginning of each of your upkeeps, remove all mire counters from a land that a mire counter was put onto with it but that a mire counter has not been removed from with it.';
      const each = triggered(text, { type: 'phase', step: 'upkeep', whose: 'you' }, [node('drain_mires', {})]);
      return [triggered(m[0]!, { type: 'dies', subject: SELF }, [node('standing_rule', { until: 'game', abilities: [each], text })])];
    },
  ],
  // Emblazoned Golem.
  [/^Spend only colored mana on X\. No more than one mana of each color may be spent this way\.$/, (m) => [rule({ type: 'x_color', color: 'each' }, m[0]!)]],
  // Yixlid Jailer.
  [
    /^Cards in graveyards lose all abilities\.$/,
    (m) => [rule({ type: 'hush_graveyards' }, m[0]!), rule({ type: 'continuous', affected: all(like({ zone: 'graveyard' })), loseAbilities: true }, m[0]!)],
  ],
  // Takklemaggot.
  [
    own(/^When enchanted creature dies, that creature's controller chooses a creature that this card could enchant\. If the player does, return this card to the battlefield under your control attached to that creature\. If they don't, return this card to the battlefield under your control as a non-Aura enchantment\. It loses "?(?:QUOTED_\d+|enchant creature)"? and gains "?(?:QUOTED_\d+|[^"]+)"?\.?$/),
    (m) => {
      const text = 'At the beginning of that player\'s upkeep, this enchantment deals 1 damage to that player.';
      const its = triggered(text, { type: 'phase', step: 'upkeep', whose: 'chosen' }, [node('deal_damage', { amount: 1, to: { ref: 'chosen_player' } })]);
      const other = node('modify', { what: { ref: 'moved_onto' }, loseTypes: ['Aura'], loseKeywords: ['enchant'], keywords: [{ id: 'ability', text, abilities: [its] }], until: 'game' });
      return [triggered(m[0]!, { type: 'dies', subject: HOST }, [node('return_attached', { what: SELF, who: { ref: 'trigger_player' }, else: [other] })])];
    },
  ],
  // Miss Highwater.
  [
    /^Whenever ~ deals combat damage to a player who doesn't have a contract counter, they may discard their hand\. If they do, they draw seven cards and get a contract counter\. For as long as they have a contract counter, when they lose the game, for each artifact and creature they controlled, create a token that's a copy of it\.$/,
    (m) => {
      const they: Ref = { ref: 'trigger_player' };
      const signed = cond('amount', { amount: { kind: 'counters', of: they, counter: 'contract' }, op: 'ge', n: 1 });
      const text = "When they lose the game, for each artifact and creature they controlled, create a token that's a copy of it.";
      const due = triggered(text, { type: 'did', what: 'lost_game', who: 'chosen' }, [node('create_token', { amount: 1, copyOf: { ref: 'left_with_them' }, copyEach: true, who: YOU })]);
      return [
        triggered(m[0]!, { type: 'deals_combat_damage', subject: SELF, to: 'player', while: cond('not', { cond: signed }) }, [
          node('may_do', {
            who: they,
            effects: [node('discard', { who: they, all: true, amount: 0 })],
            then: [
              node('draw', { amount: 7, who: they }),
              node('get_counters', { who: they, counter: 'contract', amount: 1 }),
              node('standing_rule', { until: 'game', who: they, abilities: [due], text }),
            ],
          }),
        ]),
      ];
    },
  ],
  // Psychic Battle.
  [
    /^Whenever a player chooses one or more targets, each player reveals the top card of their library\. The player who reveals the card with the greatest mana value may change the target or targets\. If two or more cards are tied for greatest, the target or targets remain unchanged\. Changing targets this way doesn't trigger abilities of permanents named ~\.$/,
    (m) => [triggered(m[0]!, { type: 'did', what: 'chose_targets', who: 'any' }, [node('psychic_battle', { effects: [node('may', { effects: [node('retarget', { what: IT, change: true })] })] })])],
  ],
  // Yume, Chronicler of Valor.
  [
    /^The first spell you cast during each of your turns has assist\. When you cast that spell, if another player spent mana to cast it, you and that player each draw a card\.$/,
    (m) => {
      const yours = cond('your_turn', { value: true });
      const both = [node('draw', { amount: 1, who: YOU }), node('draw', { amount: 1, who: { ref: 'assistant' } })];
      return [
        rule({ type: 'spell_keyword', keyword: 'assist', filter: { firstOnOwnTurn: true } }, m[0]!),
        triggered(m[0]!, { type: 'cast', who: 'you', filter: {}, nth: 1, while: yours }, both, { condition: cond('assisted', {}) }),
      ];
    },
  ],
];

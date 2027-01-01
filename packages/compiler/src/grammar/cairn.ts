import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { as } from './brink.js';
import { aimed, like, reflexive, said, stat, when } from './loose.js';
import { all, choose, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, LOOKED, MOVED, node, rule, SELF, triggered } from './rarer.js';
import { CREATED, move, YOU, type Reader } from './whole.js';

/** The most played cards from 200 on: what was chosen, what was left behind, and what comes back as something else. */

const ref = (x: object): Ref => x as unknown as Ref;
const T = (index: number): Ref => ({ ref: 'target', index });
const EXILED_WITH = ref({ ref: 'exiled_with' });
const PICKED = ref({ ref: 'picked' });
const PLAYER: Ref = { ref: 'trigger_player' };
const OPPONENTS: Ref = { ref: 'players', who: 'opponents' };
const EVERYONE: Ref = { ref: 'players', who: 'each' };
const CHOSEN = ref({ ref: 'chosen_opponent' });
const NOW = ref({ ref: 'turn_player' });
const MILLED = ref({ ref: 'milled_this_way' });
const SPELLS = { types: ['Instant', 'Sorcery'] };
const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five'];
const isA = (of: Ref, filter: object) => cond('is', { of, filter });
const modify = (what: Ref, more: object, until = 'eot'): EffectNode => node('modify', { what, until, ...more });
const counters = (what: Ref, counter: string, amount: unknown): EffectNode => node('add_counters', { what, counter, amount });
const many = (of: Ref, filter?: object) => ({ kind: 'count_of', of, ...(filter ? { filter } : {}) });
const mv = (of: Ref) => stat(of, 'mana_value');
const having = (text: string, its: AbilityNode, more: object = {}): object => ({ id: 'ability', text, ...more, abilities: [its] });
const quoteOf = (env: { quotes?: string[] } | null | undefined, n: string): string => env?.quotes?.[Number(n)] ?? '';
const PAID = cond('paid', { cost: 'alt' });
/** "White and blue": the two colors chosen as something entered, in one word. */
const PAIRS = ['white', 'blue', 'black', 'red', 'green'].flatMap((a, i, l) => l.slice(i + 1).map((b) => `${a} and ${b}`));
const COLOR_AT = [0, 1].map((n) => ({ chosenColorAt: n }));

export const CAIRN: Reader[] = [
  // Demonic Covenant.
  [
    /^(Create .+, then mill \w+ cards)\. If two cards that share all their card types were milled this way, sacrifice ~\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      return first && [...first, when(cond('alike', { of: MILLED, by: 'card_types' }), [node('sacrifice', { what: SELF })])];
    },
  ],
  // Talent of the Telepath.
  [
    /^Target opponent reveals the top (\w+) cards of their library\. You may cast an instant or sorcery spell from among them without paying its mana cost\. Then that player puts the rest into their graveyard\. If there are two or more instant and\/or sorcery cards in your graveyard, you may cast up to two instant and\/or sorcery spells from among the revealed cards instead of one\.$/,
    (m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      const cast = (amount: number) => node('cast_among_free', { what: LOOKED, filter: SPELLS, amount });
      return [
        node('look_at_top', { amount: num(m[1]!)!, who, reveal: true }),
        when(cond('graveyard', { op: 'ge', n: 2, filter: SPELLS }), [cast(2)], [cast(1)]),
        move(ref({ ref: 'among', of: LOOKED, filter: { zone: 'library' } }), 'graveyard'),
      ];
    },
  ],
  // Ingenious Mastery.
  [
    /^If the \S+ cost was paid, you draw (\w+) cards, then an opponent creates (\w+) Treasure tokens and they scry (\d+)\. If that cost wasn't paid, you draw X cards\.$/,
    (m, b) => {
      const made = said(`Create ${m[2]} Treasure tokens`, b)?.[0];
      return made
        ? [
            when(
              PAID,
              [node('draw', { amount: num(m[1]!)!, who: YOU }), node('choose_opponent'), { ...made, who: CHOSEN } as EffectNode, node('players_do', { players: CHOSEN, effects: [node('scry', { amount: Number(m[3]) })] })],
              [node('draw', { amount: 'X', who: YOU })],
            ),
          ]
        : null;
    },
  ],
  // Fervent Mastery.
  [
    /^If the \S+ cost was paid, an opponent discards any number of cards, then draws that many cards\.$/,
    () => [when(PAID, [node('choose_opponent'), node('wheel', { who: CHOSEN, mode: 'any' })])],
  ],
  // Delirium.
  [
    /^Tap target creature that player controls\. That creature deals damage equal to its power to the player\. Prevent all combat damage that would be dealt to and dealt by the creature this turn\.$/,
    (_m, b) => {
      const what = aimed(b, { what: 'object', filter: { ...CREATURE, controlledBy: NOW }, text: 'target creature that player controls' });
      return [
        node('tap', { what }),
        node('deal_damage', { amount: stat(what, 'power'), from: what, to: NOW }),
        node('prevent', { amount: 'all', combat: true, to: what }),
        node('prevent', { amount: 'all', combat: true, by: what }),
      ];
    },
  ],
  // Gluttonous Hellkite.
  [
    /^Each player sacrifices X creatures\. (?:~|This creature) enters with two (\S+) counters on it for each creature sacrificed this way\.$/,
    (m) => [
      node('sacrifice_choice', { who: EVERYONE, filter: CREATURE, amount: 'X' }),
      node('spell_enter_counters', { what: IT, counter: m[1]!, amount: { kind: 'moved_this_way', how: 'sacrificed', times: 2 } }),
    ],
  ],
  // Pair o' Dice Lost.
  [
    /^Roll two six-sided dice\. Return any number of cards with total mana value X or less from your graveyard to your hand, where X is the total of those results\. Exile ~\.$/,
    () => [
      node('roll_die', { sides: 6, count: 2 }),
      choose(all(like({ zone: 'graveyard', owner: 'you' })), { amount: 99, optional: true, totalMV: { kind: 'die_result' }, then: [move(CREATED, 'hand')] }),
      move(SELF, 'exile'),
    ],
  ],
  // Hollow Marauder.
  [
    /^Any number of target opponents each discard a card\. For each of those opponents who didn't discard a card with mana value (\d+) or greater, draw a card\.$/,
    (m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', count: 100, upTo: true, text: 'any number of target opponents' });
      const big = many(ref({ ref: 'discarded_this_way' }), { ownedBy: EACH, manaValue: { op: 'ge', n: Number(m[1]) } });
      return [node('discard', { amount: 1, who }), node('for_each', { players: who, effects: [when(amountIs(big, 'le', 0), [node('draw', { amount: 1, who: YOU })])] })];
    },
  ],
  // Jacob Hauken, Inspector.
  [
    /^Draw a card, then exile a card from your hand face down\. You may look at that card for as long as it remains exiled\. (You may pay \S+\. If you do, transform ~)\.$/,
    (m, b) => {
      const pay = said(m[1]!, b);
      return pay && [node('draw', { amount: 1, who: YOU }), choose(all(like({ zone: 'hand', ownedBy: YOU })), { amount: 1, then: [move(CREATED, 'exile', { faceDown: true })] }), ...pay];
    },
  ],
  [
    /^Exile the top card of your library face down\. You may look at that card for as long as it remains exiled\.$/,
    () => [node('exile_top', { amount: 1, who: YOU, faceDown: true, lookAt: true })],
  ],
  // Prismatic Strands.
  [
    /^Prevent all damage that sources of the color of your choice would deal this turn\.$/,
    (m) => [node('choose_value', { choice: 'color' }), node('standing_rule', { until: 'eot', abilities: [rule({ type: 'prevent_damage', damage: { by: { chosenColor: true } } }, m[0]!)] })],
  ],
  // Intet, the Dreamer.
  [
    /^You may pay (\S+)\. If you do, exile the top card of your library face down\. You may look at that card for as long as it remains exiled\. You may play that card without paying its mana cost for as long as ~ remains on the battlefield\.$/,
    (m) => [node('may_pay', { cost: m[1]!, effects: [node('exile_top', { amount: 1, who: YOU, faceDown: true, lookAt: true }), node('grant_play', { what: MOVED, mode: 'play', free: true, until: 'here' })] })],
  ],
  // Gorex, the Tombshell.
  [
    /^Choose a card at random exiled with ~ and put that card into its owner's hand\.$/,
    () => [choose(EXILED_WITH, { amount: 1, random: true, then: [move(CREATED, 'hand')] })],
  ],
  // Black Widow, Super Spy.
  [
    /^That player exiles cards from the top of their library until they exile a nonland card\. You may put a (\S+) counter on ~\. If you don't, you may cast the exiled nonland card until end of turn and mana of any type can be spent to cast that spell\.$/,
    (m) => [
      node('exile_until', { amount: 1, filter: { notTypes: ['Land'] }, who: PLAYER }),
      node('may_do', { effects: [counters(SELF, m[1]!, 1)], else: [node('grant_play', { what: CREATED, mode: 'cast', until: 'eot', anyColor: 'type' })] }),
    ],
  ],
  // The Beamtown Bullies.
  [
    /^Target opponent whose turn it is puts target nonlegendary creature card from your graveyard onto the battlefield under their control\. It gains haste\. Goad it\. At the beginning of the next end step, exile it\.$/,
    (_m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', who: { active: true }, text: 'target opponent whose turn it is' });
      const what = aimed(b, { what: 'object', filter: { zone: 'graveyard', owner: 'you', ...CREATURE, notSupertypes: ['Legendary'] }, text: 'target nonlegendary creature card from your graveyard' });
      return [
        move(what, 'battlefield', { under: who }),
        modify(MOVED, { keywords: [{ id: 'haste' }] }, 'game'),
        node('goad', { what: MOVED }),
        node('delayed', { step: 'end', effects: [move(MOVED, 'exile')] }),
      ];
    },
  ],
  // Lukka, Coppercoat Outcast.
  [
    /^Exile the top (\w+) cards of your library\. Creature cards exiled this way gain QUOTED_(\d+)\.?$/,
    (m, b) => {
      const its = /^You may cast this card from exile as long as you control a (\w+) planeswalker\.$/.exec(quoteOf(b.env as { quotes?: string[] }, m[2]!));
      return its
        ? [
            node('exile_top', { amount: num(m[1]!)!, who: YOU }),
            node('grant_play', {
              what: ref({ ref: 'among', of: MOVED, filter: CREATURE }),
              mode: 'cast',
              until: 'exiled',
              pass: { condition: cond('count', { who: 'you', filter: { subtypes: [its[1]!], types: ['Planeswalker'] }, min: 1 }) },
            }),
          ]
        : null;
    },
  ],
  // Guided Passage.
  [
    /^Reveal the cards in your library\. An opponent chooses from among them a creature card, a land card, and a noncreature, nonland card\. You put the chosen cards into your hand\. Then shuffle\.$/,
    () => [
      node('look_at_top', { amount: { kind: 'cards', zone: 'library', who: 'you' }, who: YOU, reveal: true }),
      node('choose_opponent'),
      ...[CREATURE, { types: ['Land'] }, { notTypes: ['Creature', 'Land'] }].map((filter) => choose(LOOKED, { filter, amount: 1, chooser: CHOSEN, mark: true })),
      move(PICKED, 'hand'),
      node('shuffle', { who: YOU }),
    ],
  ],
  // Cait, Cage Brawler.
  [
    /^You and defending player each draw a card, then discard a card\. Put (\w+) (\S+) counters on ~ if you discarded the card with the greatest mana value among those cards or tied for greatest\.$/,
    (m) => {
      const gone = ref({ ref: 'discarded_this_way' });
      const of = (owner: string) => ({ kind: 'count_of', of: gone, filter: { owner }, stat: 'mana_value' });
      const mostly = cond('and', { all: [amountIs(many(gone, { owner: 'you' }), 'ge', 1), amountIs(of('you'), 'ge', of('opponent') as never)] });
      const both = (type: string) => [YOU, PLAYER].map((who) => node(type, { amount: 1, who }));
      return [...both('draw'), ...both('discard'), when(mostly, [counters(SELF, m[2]!, num(m[1]!)!)])];
    },
  ],
  // Fatal Grudge.
  [
    /^Each opponent chooses a permanent they control that shares a card type with the sacrificed permanent and sacrifices it\.$/,
    () => [
      node('for_each', { players: OPPONENTS, effects: [choose(all(like({ controlledBy: EACH, sharesCardTypeWithSacrificed: true })), { chooser: EACH, amount: 1, mark: true })] }),
      node('sacrifice', { what: PICKED, byController: true }),
    ],
  ],
  // Rod of Absorption.
  [
    /^You may cast any number of spells from among cards exiled with ~ with total mana value X or less without paying their mana costs\.$/,
    () => [node('cast_among_free', { what: EXILED_WITH, amount: 99, totalMV: 'X' })],
  ],
  // Ziatora's Envoy.
  [
    /^Look at the top card of your library\. You may play a land from the top of your library or cast a spell with mana value less than or equal to the damage dealt from the top of your library without paying its mana cost\. If you don't, put that card into your hand\.$/,
    () => [
      node('look_at_top', { amount: 1, who: YOU }),
      node('cast_among_free', { what: LOOKED, amount: 1, lands: true, filter: { anyOf: [{ types: ['Land'] }, { manaValue: { op: 'le', n: { kind: 'event' } } }] } }),
      move(ref({ ref: 'among', of: LOOKED, filter: { zone: 'library' } }), 'hand'),
    ],
  ],
  // Turncoat Kunoichi.
  [
    /^Choose target creature an opponent controls\. Exile that creature until ~ leaves the battlefield\. If ~'s (\w+) cost was paid, instead exile the chosen creature\.$/,
    (m, b) => {
      const what = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'opponent' }, text: 'target creature an opponent controls' });
      return [when(cond('paid', { cost: m[1]! }), [move(what, 'exile')], [move(what, 'exile', { until: 'source_leaves' })])];
    },
  ],
  // Rescue from the Underworld.
  [
    /^Choose target creature card in your graveyard\. Return that card and the sacrificed card to the battlefield under your control at the beginning of your next upkeep\. Exile ~\.$/,
    (_m, b) => {
      const what = aimed(b, { what: 'object', filter: { zone: 'graveyard', owner: 'you', ...CREATURE }, text: 'target creature card in your graveyard' });
      return [
        choose(ref({ ref: 'together', of: [what, { ref: 'sacrificed' }] }), { amount: 999, mark: true }),
        node('delayed', { step: 'upkeep', whose: 'you', effects: [move(CREATED, 'battlefield', { under: YOU })] }),
        move(SELF, 'exile'),
      ];
    },
  ],
  // Resplendent Marshal.
  [
    /^You may exile another creature card from your graveyard\. When you do, put a (\S+) counter on each creature you control other than ~ that shares a creature type with the exiled card\.$/,
    (m) => [
      choose(all(like({ zone: 'graveyard', owner: 'you', other: true, ...CREATURE })), {
        amount: 1,
        optional: true,
        then: [move(CREATED, 'exile'), reflexive(m[0]!, [counters(all(like({ ...CREATURE, controller: 'you', other: true, sharesCreatureTypeWith: MOVED })), m[1]!, 1)])],
      }),
    ],
  ],
  // Dawnbreak Reclaimer.
  [
    /^Choose a creature card in an opponent's graveyard, then that player chooses a creature card in your graveyard\. You may return those cards to the battlefield under their owners' control\.$/,
    () => {
      const yard = (owner: string) => all(like({ zone: 'graveyard', owner, ...CREATURE }));
      return [
        choose(yard('opponent'), { amount: 1, mark: true, then: [choose(yard('you'), { amount: 1, mark: true, chooser: ref({ ref: 'owner_of', of: CREATED }) })] }),
        when(amountIs(many(PICKED), 'ge', 1), [node('may', { effects: [move(PICKED, 'battlefield')] })]),
      ];
    },
  ],
  // Cloudspire Coordinator.
  [
    /^Create X (\d+\/\d+ \w+ \w+ creature tokens), where X is the number of (\w+)s and\/or (\w+)s that entered the battlefield under your control this turn\. The tokens have (QUOTED_\d+)\.?$/,
    (m, b) => {
      const one = said(`Create two ${m[1]} with ${m[4]}`, b)?.[0];
      return one?.type === 'create_token' ? [{ ...one, amount: { kind: 'entered_this_turn', filter: { subtypes: [m[2]!, m[3]!] } } } as unknown as EffectNode] : null;
    },
  ],
  // Arbiter of the Ideal.
  [
    /^Reveal the top card of your library\. If it's an artifact, creature, or land card, you may put it onto the battlefield with a (\w+) counter on it\. That permanent is an enchantment in addition to its other types\.$/,
    (m) => [
      node('reveal_top_card'),
      when(isA(LOOKED, { types: ['Artifact', 'Creature', 'Land'] }), [
        node('may_do', {
          effects: [move(LOOKED, 'battlefield', { counters: { [m[1]!]: 1 } })],
          then: [modify(MOVED, { types: ['Enchantment'], subtypes: [], retainTypes: true }, 'game')],
        }),
      ]),
    ],
  ],
  // Vault 112: Sadistic Simulation.
  [
    /^Pay any amount of \{E\}\. If you paid one or more \{E\} this way, shuffle your library, then exile that many cards from the top\. You may play one of those cards without paying its mana cost\.$/,
    () => [node('may_pay', { cost: '', energyX: true, effects: [node('shuffle', { who: YOU }), node('exile_top', { amount: 'X', who: YOU }), node('cast_among_free', { what: MOVED, amount: 1, lands: true })] })],
  ],
  // Helm of Obedience.
  [
    /^Target opponent mills a card, then repeats this process until a creature card or X cards have been put into their graveyard this way, whichever comes first\. If one or more creature cards were put into that graveyard this way, sacrifice ~ and put one of them onto the battlefield under your control\.$/,
    (_m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      const found = ref({ ref: 'among', of: MILLED, filter: { zone: 'graveyard', ...CREATURE } });
      return [
        node('repeat', { times: 'X', effects: [when(amountIs(many(found), 'le', 0), [node('mill', { amount: 1, who })])] }),
        when(amountIs(many(found), 'ge', 1), [node('sacrifice', { what: SELF }), choose(found, { amount: 1, then: [move(CREATED, 'battlefield', { under: YOU })] })]),
      ];
    },
  ],
];

export const CAIRN_LINES: OtherWords[] = [
  // Tablet of the Guilds; Seal of the Guildpact.
  [/^As ~ enters, choose two colors\.$/, (m) => [rule({ type: 'as_enters', choice: 'word', options: PAIRS }, m[0]!)]],
  [
    /^Whenever you cast a spell, if it's at least one of the chosen colors, you gain 1 life for each of the chosen colors it is\.$/,
    (m) => [
      triggered(m[0]!, { type: 'cast', who: 'you', filter: {} }, [node('gain_life', { amount: { kind: 'sum', parts: COLOR_AT.map((filter) => many(IT, filter)) }, who: YOU })], {
        condition: isA(IT, { anyOf: COLOR_AT }),
      }),
    ],
  ],
  [
    /^Each spell you cast costs \{(\d)\} less to cast for each of the chosen colors it is\.$/,
    (m) => COLOR_AT.map((filter) => rule({ type: 'cost_modifier', who: 'you', filter, change: 'less', amount: Number(m[1]) }, m[0]!)),
  ],
  // Suppressor Skyguard.
  [
    /^Whenever a player attacks you, if that player has another opponent who isn't being attacked, prevent all combat damage that would be dealt to you this combat\.$/,
    (m) => {
      const spared = amountIs({ kind: 'players', who: 'opponents', unattacked: true, apartFrom: PLAYER }, 'ge', 1);
      return [triggered(m[0]!, { type: 'you_attack', anyone: true, atYou: true }, [node('prevent', { amount: 'all', combat: true, to: YOU, until: 'eoc' })], { condition: spared })];
    },
  ],
  // Power Surge.
  [
    /^At the beginning of each player's upkeep, ~ deals X damage to that player, where X is the number of untapped lands they controlled at the beginning of this turn\.$/,
    (m) => [triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'each' }, [node('deal_damage', { amount: { kind: 'untapped_lands_as_turn_began' }, to: PLAYER })])],
  ],
  // Overclocked Electromancer.
  [
    /^Whenever ~ deals combat damage to a creature, if that creature was dealt excess damage this turn, you get X \{E\}, where X is that excess damage\.$/,
    (m) => [
      triggered(m[0]!, { type: 'deals_damage', subject: SELF, to: 'creature', combat: true }, [node('get_counters', { who: YOU, counter: 'energy', amount: { kind: 'excess_this_turn', of: IT } })], {
        condition: cond('damaged', { to: IT, excess: true }),
      }),
    ],
  ],
  // Princess Yue.
  [
    /^When ~ dies, if (?:she|he|it) was a nonland creature, return (?:~|this card) to the battlefield tapped under your control\. (?:She|He|It)'s a land named (\w+)\. (?:She|He|It) gains QUOTED_(\d+)\.?$/,
    (m, _name, env) => {
      const text = quoteOf(env, m[2]!);
      if (text !== '{T}: Add {C}.') return null;
      const its = { kind: 'activated', text, cost: { tap: true }, effects: [node('add_mana', { options: [['C']] })], mana: true } as unknown as AbilityNode;
      return [
        triggered(
          m[0]!,
          { type: 'dies', subject: SELF },
          [move(IT, 'battlefield', { tapped: true, under: YOU }), modify(IT, { types: ['Land'], subtypes: [], setName: m[1]!, keywords: [having(text, its)] }, 'game')],
          { condition: cond('and', { all: [cond('was_type', { cardType: 'Creature' }), cond('not', { cond: cond('was_type', { cardType: 'Land' }) })] }) },
        ),
      ];
    },
  ],
  // Timber Paladin.
  [
    /^As long as ~ is enchanted by (exactly (\w+)|(\w+) or more) Auras?, it has base power and toughness (\d+)\/(\d+)(?: and (\w+)|, (\w+), and (\w+))?\.$/,
    (m) => {
      const n = NUMBERS.indexOf(m[2] ?? m[3]!);
      const keywords = [m[6], m[7], m[8]].filter((k) => k !== undefined).map((id) => ({ id }));
      const auras = { kind: 'count', filter: { subtypes: ['Aura'], attachedTo: 'self' } };
      return n < 1
        ? null
        : [
            rule(
              { type: 'continuous', affected: SELF, setPower: Number(m[4]), setToughness: Number(m[5]), setLayer: '7b', ...(keywords.length ? { keywords } : {}), condition: amountIs(auras, m[2] ? 'eq' : 'ge', n) },
              m[0]!,
            ),
          ];
    },
  ],
  // Ward of Bones.
  [
    /^Each opponent who controls more creatures than you can't cast creature spells\. The same is true for artifacts and enchantments\.$/,
    (m) => ['Creature', 'Artifact', 'Enchantment'].map((t) => rule({ type: 'cast_prohibition', who: 'opponents', filter: { types: [t], whoseHasMore: { types: [t] } } }, m[0]!)),
  ],
  [
    /^Each opponent who controls more lands than you can't play lands\.$/,
    (m) => [rule({ type: 'player_rule', who: 'opponents', rule: 'cant_play_lands', filter: { whoseHasMore: { types: ['Land'] } } }, m[0]!)],
  ],
  // Dream Halls.
  [
    /^Rather than pay the mana cost for a spell, its controller may discard a card that shares a color with that spell\.$/,
    (m) => [rule({ type: 'play_pass', who: 'each', spells: {}, cost: { other: [{ type: 'discard', amount: 1, filter: { sharesColorWithSource: true } }] } }, m[0]!)],
  ],
  // Cemetery Illuminator.
  [
    /^Once each turn, you may cast a spell from the top of your library if it shares a card type with a card exiled with ~\.$/,
    (m) => [rule({ type: 'play_pass', zones: ['library'], spells: { sharesCardTypeWithExiled: true }, once: 'turn' }, m[0]!)],
  ],
  // Rod of Absorption.
  [
    /^Whenever a player casts an instant or sorcery spell, exile it instead of putting it into a graveyard as it resolves\.$/,
    (m) => [triggered(m[0]!, { type: 'cast', who: 'any', filter: SPELLS }, [node('resolves_elsewhere', { what: IT, to: 'exile' })])],
  ],
  // Kellan, Planar Trailblazer.
  [
    /^(\S+: If ~ is a \w+, it becomes a Human Faerie Detective) and gains QUOTED_(\d+)\.?$/,
    (m, _name, env) => {
      const text = quoteOf(env, m[2]!);
      if (!/^Whenever [\w ]+ deals combat damage to a player, exile the top card of your library\. You may play that card this turn\.$/.test(text)) return null;
      const its = triggered(text, { type: 'deals_combat_damage', subject: SELF, to: 'player' }, [node('exile_top', { amount: 1, who: YOU, play: { mode: 'play', until: 'eot' } })]);
      const flying = '"keywords":[{"id":"flying"}]';
      return [
        as(
          `${m[1]} and gains flying.`,
          (a) => {
            const effects = JSON.stringify(a.effects);
            return effects.includes(flying) ? { effects: JSON.parse(effects.replace(flying, `"keywords":${JSON.stringify([having(text, its)])}`)) } : false;
          },
          m[0]!,
        ),
      ];
    },
  ],
  // Endless Whispers.
  [
    /^Each creature has QUOTED_(\d+)\.?$/,
    (m, _name, env) => {
      const text = quoteOf(env, m[1]!);
      if (!/^When this creature dies, choose target opponent\. That player puts this card from its owner's graveyard onto the battlefield under their control at the beginning of the next end step\.$/.test(text)) return null;
      const its = triggered(text, { type: 'dies', subject: SELF }, [node('delayed', { step: 'end', effects: [move(IT, 'battlefield', { under: T(0) })] })], { targets: [{ what: 'player', player: 'opponent', text: 'target opponent' }] as unknown as Binder['targets'] });
      return [rule({ type: 'continuous', affected: all(CREATURE), keywords: [having(text, its)] }, m[0]!)];
    },
  ],
  // Labyrinth Raptor.
  [
    /^Whenever a creature you control with (\w+) becomes blocked, defending player sacrifices a creature of their choice that's blocking it\.$/,
    (m) => [
      triggered(m[0]!, { type: 'becomes_blocked', subject: all(like({ ...CREATURE, controller: 'you', keywords: [m[1]!] })) }, [
        node('sacrifice_choice', { who: PLAYER, amount: 1, filter: { ...CREATURE, combat: 'blocking', combatPartner: { those: IT } } }),
      ]),
    ],
  ],
  // Tesak, Judith's Hellhound.
  [
    /^Other (\w+)s you control have unleash\.$/,
    (m) => {
      const unleash = {
        id: 'unleash',
        abilities: [rule({ type: 'as_enters', choice: 'counter' }, 'Unleash'), rule({ type: 'continuous', affected: SELF, rules: ['cant_block'], condition: cond('counters', { of: SELF, counter: '+1/+1', min: 1 }) }, 'Unleash')],
      };
      return [rule({ type: 'continuous', affected: all(like({ controller: 'you', subtypes: [m[1]!], other: true })), keywords: [unleash] }, m[0]!)];
    },
  ],
  // Vault 21: House Gambit.
  [
    /^III — Reveal up to five nonland cards from your hand\. For each of those cards that has the same mana value as another card revealed this way, create a Treasure token\.$/,
    (m) => [
      as(
        'III — Create a Treasure token.',
        (a) => {
          const made = (a.effects as EffectNode[] | undefined)?.[0];
          return made?.type === 'create_token'
            ? {
                effects: [
                  choose(all(like({ zone: 'hand', owner: 'you', notTypes: ['Land'] })), { amount: 5, optional: true, mark: true, reveal: true }),
                  { ...made, amount: { kind: 'sharing_mana_value', of: PICKED } } as unknown as EffectNode,
                ],
              }
            : false;
        },
        m[0]!,
      ),
    ],
  ],
  // Rubble Rouser.
  [
    /^(\{T\}, Exile a card from your graveyard: Add \{R\})\. When you do, ~ deals (\d+) damage to each opponent\.$/,
    (m) => [
      as(
        `${m[1]}.`,
        (a) => (a.kind === 'activated' && a.mana ? { effects: [...(a.effects as EffectNode[]), reflexive(m[0]!, [node('deal_damage', { amount: Number(m[2]), to: OPPONENTS })])] } : false),
        m[0]!,
      ),
    ],
  ],
  // Paranormal Analyst.
  [
    /^Whenever you manifest dread, put a card you put into your graveyard this way into your hand\.$/,
    (m) => [triggered(m[0]!, { type: 'did', what: 'manifested_dread', who: 'you' }, [move(IT, 'hand')])],
  ],
  // Zur's Weirding.
  [
    /^If a player would draw a card, they reveal it instead\. Then any other player may pay (\d+) life\. If a player does, put that card into its owner's graveyard\. Otherwise, that player draws a card\.$/,
    (m) => {
      const others: Ref = ref({ ref: 'players', who: 'each', except: PLAYER });
      const effects = [
        node('look_at_top', { amount: 1, who: PLAYER, reveal: true }),
        node('unless_pays', { payer: others, anyPlayer: true, cost: '', life: Number(m[1]), effects: [node('draw', { amount: 1, who: PLAYER })], then: [move(LOOKED, 'graveyard')] }),
      ];
      return [rule({ type: 'draw_replacement', who: 'each', effects }, m[0]!)];
    },
  ],
  // Bronzehide Lion; Old-Growth Troll; Harold and Bob, First Numens.
  [
    /^When ~ dies, (if it was a creature, )?return it to the battlefield\. It's an Aura enchantment with enchant (creature|Forest) you control and QUOTED_(\d+)(?:,? and it loses all other abilities\.|\.? ~ loses all other abilities\.|\.)?$/,
    (m, _name, env) => {
      const text = quoteOf(env, m[3]!);
      const its = auras(text);
      if (!its) return null;
      const host = { controller: 'you', ...(m[2] === 'creature' ? CREATURE : { subtypes: ['Forest'] }) };
      return [
        triggered(
          m[0]!,
          { type: 'dies', subject: SELF },
          [
            choose(all(like(host)), {
              amount: 1,
              then: [
                move(IT, 'battlefield', { under: YOU }),
                modify(
                  IT,
                  { types: ['Enchantment'], subtypes: ['Aura'], ...(/loses all other abilities/.test(m[0]!) ? { loseAbilities: true } : {}), keywords: [{ id: 'enchant', filter: host }, having(text, its, its.kind === 'static' ? { holds: true } : {})], becomesAura: true },
                  'game',
                ),
                node('attach', { what: IT, to: CREATED }),
              ],
            }),
          ],
          m[1] ? { condition: cond('was_type', { cardType: 'Creature' }) } : {},
        ),
      ];
    },
  ],
];

/** What each of those Auras has. */
const auras = (text: string): AbilityNode | null => {
  const HOST: Ref = { ref: 'attached' };
  if (/^\{G\}\{W\}: Enchanted creature gains indestructible until end of turn,?\.?$/.test(text))
    return { kind: 'activated', text, cost: { mana: '{G}{W}' }, effects: [modify(HOST, { keywords: [{ id: 'indestructible' }] })] } as unknown as AbilityNode;
  const given = (...abilities: object[]) => rule({ type: 'continuous', affected: HOST, keywords: abilities.map((a) => having((a as { text: string }).text, a as AbilityNode)) }, text);
  if (/^Enchanted Forest has '\{T\}: Add \{G\}\{G\}' and '\{1\}, \{T\}, Sacrifice this land: Create a tapped 4\/4 green Troll Warrior creature token with trample\.'$/.test(text)) {
    const token = { name: 'Troll Warrior Token', manaCost: '', typeLine: 'Token Creature — Troll Warrior', supertypes: [], types: ['Creature'], subtypes: ['Troll', 'Warrior'], oracle: 'Trample', colors: ['G'], keywords: [{ id: 'trample' }], abilities: [], unparsed: [], power: '4', toughness: '4' };
    return given(
      { kind: 'activated', text: '{T}: Add {G}{G}.', cost: { tap: true }, effects: [node('add_mana', { options: [['G', 'G']] })], mana: true },
      {
        kind: 'activated',
        text: '{1}, {T}, Sacrifice this land: Create a tapped 4/4 green Troll Warrior creature token with trample.',
        cost: { tap: true, mana: '{1}', other: [{ type: 'sacrifice_self' }] },
        effects: [node('create_token', { amount: 1, token, who: YOU, tapped: true })],
      },
    );
  }
  if (/^Enchanted Forest has '\{T\}: Add three mana of any one color\. You get two rad counters\.'$/.test(text))
    return given({
      kind: 'activated',
      text: '{T}: Add three mana of any one color. You get two rad counters.',
      cost: { tap: true },
      effects: [node('add_mana', { anyColor: 3, allOne: true }), node('get_counters', { who: YOU, counter: 'rad', amount: 2 })],
      mana: true,
    });
  return null;
};

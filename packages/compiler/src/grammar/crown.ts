import type { EffectNode, Ref } from '@mtg/schema';
import { as } from './brink.js';
import type { Binder } from './binder.js';
import { aimed, like, said, stat, together, when } from './loose.js';
import { all, choose, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, node, rule, SELF, triggered } from './rarer.js';
import { CREATED, move, YOU, type Reader } from './whole.js';

/** Further down the list of the most played cards nothing had read: entries 530 to 640. */

const ref = (x: object): Ref => x as unknown as Ref;
const T = (index: number): Ref => ({ ref: 'target', index });
const EXILED_WITH = ref({ ref: 'exiled_with' });
const PERMANENT_CARD = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'];
const nonDemon = (who: object) => ({ kind: 'count', filter: { notSubtypes: ['Demon'], ...who }, half: 'up' });

export const CROWN: Reader[] = [
  // Midnight Oil.
  [
    /^Draw an additional card and remove (\w+) (\w+) counters from ~\.$/,
    (m) => [node('draw', { amount: 1, who: YOU }), node('remove_counters', { what: SELF, counter: m[2]!, amount: num(m[1]!)! })],
  ],
  // Rakdos the Defiler.
  [/^Sacrifice half the non-Demon permanents you control, rounded up\.$/, () => [node('sacrifice_choice', { who: YOU, filter: { notSubtypes: ['Demon'] }, amount: nonDemon({ controller: 'you' }) })]],
  [
    /^That player sacrifices half the non-Demon permanents they control of their choice, rounded up\.$/,
    () => [node('sacrifice_choice', { who: { ref: 'trigger_player' }, filter: { notSubtypes: ['Demon'] }, amount: nonDemon({ controlledBy: { ref: 'trigger_player' } }) })],
  ],
  // Dimir Strandcatcher.
  [/^Surveil X, where X is the number of opponents being attacked\.$/, () => [node('surveil', { amount: { kind: 'players', who: 'opponents', attackedNow: true, times: 1 } })]],
  // Song of Inspiration.
  [
    /^Choose up to two target permanent cards in your graveyard\. Roll a d20 and add the total mana value of those cards\.$/,
    (_m, b) => {
      const them = aimed(b, { what: 'object', filter: { zone: 'graveyard', owner: 'you', types: PERMANENT_CARD }, count: 2, upTo: true, text: 'up to two target permanent cards in your graveyard' });
      b.it = them;
      return [node('roll_die', { sides: 20, plus: { kind: 'count_of', of: them, stat: 'mana_value' } })];
    },
  ],
  [
    /^Return those cards to your hand\.( You gain life equal to their total mana value\.)?$/,
    (m, b) =>
      b.targets.length === 1 && b.targets[0]!.count === 2
        ? [...(m[1] ? [node('gain_life', { amount: { kind: 'count_of', of: T(0), stat: 'mana_value' }, who: YOU })] : []), move(T(0), 'hand')]
        : null,
  ],
  // Kheru Mind-Eater.
  [
    /^That player exiles a card from their hand face down\.$/,
    () => [choose(all(like({ zone: 'hand', ownedBy: { ref: 'trigger_player' } })), { amount: 1, chooser: { ref: 'trigger_player' } }), move(CREATED, 'exile', { faceDown: true })],
  ],
  // Sasaya, Orochi Ascendant.
  [/^If you have (\w+) or more land cards in your hand, flip ~\.$/, (m) => [when(amountIs({ kind: 'count', filter: { types: ['Land'], zone: 'hand', owner: 'you' } }, 'ge', num(m[1]!)!), [node('flip', { what: SELF })])]],
  // Path of Mettle // Metzali, Tower of Triumph.
  [
    /^Choose a creature at random that attacked this turn\. Destroy that creature\.$/,
    () => [choose(all(like({ ...CREATURE, attackedThisTurn: true })), { amount: 1, random: true }), node('destroy', { what: CREATED })],
  ],
  // Cathedral Membrane.
  [
    /^It deals (\d+) damage to each creature it blocked this combat\.$/,
    (m) => [node('deal_damage', { amount: Number(m[1]), to: all(like({ ...CREATURE, blockedWith: { those: SELF } })), from: SELF })],
  ],
  // Korvold, Gleeful Glutton.
  [
    /^Put X \+1\/\+1 counters on ~ and draw X cards, where X is the number of permanent types among cards in your graveyard\.$/,
    () => {
      const amount = { kind: 'card_types', permanentTypes: true };
      return [node('add_counters', { what: SELF, counter: '+1/+1', amount }), node('draw', { amount, who: YOU })];
    },
  ],
  // Voracious Dragon.
  [
    /^It deals damage to any target equal to twice the number of (\w+)s it devoured\.$/,
    (m, b) => [node('deal_damage', { amount: { kind: 'devoured', subtype: m[1], times: 2 }, to: aimed(b, { what: 'any', filter: { types: ['Creature', 'Planeswalker', 'Battle'] }, text: 'any target' }), from: SELF })],
  ],
  // Silent Gravestone.
  [/^Exile ~ and all cards from all graveyards\. Draw a card\.$/, () => [move(together(SELF, all({ zone: 'graveyard' })), 'exile'), node('draw', { amount: 1, who: YOU })]],
  // Rikala, Homarid King.
  [
    /^Put an? (\w+) counter on ~\. Then if there are (\w+) or more \1 counters on ~, remove them\.$/,
    (m) => [
      node('add_counters', { what: SELF, counter: m[1]!, amount: 1 }),
      when(amountIs({ kind: 'counters', of: SELF, counter: m[1]! }, 'ge', num(m[2]!)!), [node('remove_counters', { what: SELF, counter: m[1]!, amount: 'all' })]),
    ],
  ],
  // Wall of Mourning.
  [
    /^Exile a card from the top of your library face down for each opponent you have\.$/,
    () => [node('exile_top', { amount: { kind: 'players', who: 'opponents', times: 1 }, who: YOU, faceDown: true })],
  ],
  // Sudden Salvation.
  [
    /^(Choose up to three target permanent cards in graveyards that were put there from the battlefield this turn)\. Return them to the battlefield tapped under their owners' control\. You draw a card for each opponent who controls one or more of those permanents\.$/,
    (_m, b) => {
      const them = aimed(b, { what: 'object', filter: { zone: 'graveyard', types: PERMANENT_CARD, putThereThisTurn: 'battlefield' }, count: 3, upTo: true, text: 'up to three target permanent cards in graveyards that were put there from the battlefield this turn' });
      return [move(them, 'battlefield', { tapped: true }), node('draw', { who: YOU, amount: { kind: 'players', who: 'opponents', controlsSome: { those: { ref: 'moved_onto' } }, times: 1 } })];
    },
  ],
  // The Spot, Living Portal.
  [
    /^Exile up to one target nonland permanent and up to one target nonland permanent card from a graveyard\.$/,
    (_m, b) => [
      move(
        together(
          aimed(b, { what: 'object', filter: { notTypes: ['Land'] }, upTo: true, text: 'up to one target nonland permanent' }),
          aimed(b, { what: 'object', filter: { zone: 'graveyard', types: PERMANENT_CARD, notTypes: ['Land'] }, upTo: true, text: 'up to one target nonland permanent card from a graveyard' }),
        ),
        'exile',
      ),
    ],
  ],
  [
    /^Put (?:him|her|it|them) on the bottom of (?:his|her|its|their) owner's library\. If you do, return the exiled cards to their owners' hands\.$/,
    // (What he exiled is found before he is lost to the library.)
    () => [when(cond('is', { of: { ref: 'trigger_object' }, filter: { zone: 'graveyard' } }), [move(EXILED_WITH, 'hand'), move({ ref: 'trigger_object' }, 'library', { position: 'bottom' })])],
  ],
  // Batroc the Leaper.
  [
    /^(?:He|She|It|They) deals? damage equal to (?:his|her|its|their) power to each of up to X targets, where X is the number of times (?:he|she|it|they) (?:was|were) kicked\.$/,
    (_m, b) => [
      node('deal_damage', {
        amount: stat(SELF, 'power'),
        to: aimed(b, { what: 'any', filter: { types: ['Creature', 'Planeswalker', 'Battle'] }, countAmount: { kind: 'kicks' }, upTo: true, text: 'up to X targets' }),
        from: SELF,
      }),
    ],
  ],
  // Light Up the Night.
  [
    /^~ deals X damage to any target\. It deals X plus 1 damage instead if that target is a creature or planeswalker\.$/,
    (_m, b) => {
      const to = aimed(b, { what: 'any', filter: { types: ['Creature', 'Planeswalker', 'Battle'] }, text: 'any target' });
      return [when(cond('is', { of: to, filter: { types: ['Creature', 'Planeswalker'] } }), [node('deal_damage', { amount: { kind: 'x', plus: 1 }, to })], [node('deal_damage', { amount: 'X', to })])];
    },
  ],
  // Jeskai Infiltrator.
  [
    /^Exile it and the top card of your library in a face-down pile, shuffle that pile, then manifest those cards\.$/,
    () => [move(SELF, 'exile', { faceDown: true }), node('exile_top', { who: YOU, amount: 1, faceDown: true }), node('manifest', { what: { ref: 'exiled_this_way' } })],
  ],
  // Arcane Artisan.
  [
    /^Target player draws a card, then exiles a card from their hand\. If a creature card is exiled this way, that player creates a token that's a copy of that card\.$/,
    (_m, b) => {
      const who = aimed(b, { what: 'player', text: 'target player' });
      return [
        node('draw', { amount: 1, who }),
        choose(all(like({ zone: 'hand', ownedBy: who })), { amount: 1, chooser: who }),
        move(CREATED, 'exile'),
        when(cond('is', { of: { ref: 'moved_onto' }, filter: CREATURE }), [node('create_token', { amount: 1, copyOf: { ref: 'moved_onto' }, who })]),
      ];
    },
  ],
  // Fugitive of the Judoon.
  [
    /^You may exile an? (\w+) you control and an artifact you control\. If you do, (search your library for .+)\.$/,
    (m, b) => {
      const then = said(m[2]!, b);
      return (
        then && [
          node('may_do', {
            effects: [
              choose(all(like({ subtypes: [m[1]], controller: 'you' })), { amount: 1, mark: true }),
              choose(all(like({ types: ['Artifact'], controller: 'you', notPicked: true })), { amount: 1 }),
              move(together(ref({ ref: 'picked' }), CREATED), 'exile'),
            ],
            then,
          }),
        ]
      );
    },
  ],
];

/** Lines said in other words, for OTHER_WORDS. */
export const CROWN_LINES: OtherWords[] = [
  // Midnight Oil.
  [
    /^Your maximum hand size is equal to the number of (\w+) counters on ~\.$/,
    (m) => [rule({ type: 'player_rule', who: 'you', rule: 'max_hand_size', amount: { kind: 'counters', of: SELF, counter: m[1]! } }, m[0]!)],
  ],
  // Dimir Strandcatcher.
  [
    /^At the beginning of each end step, if (\w+) or more cards were put into your graveyard from anywhere other than the battlefield this turn, (.+)$/,
    (m) => [
      as(`At the beginning of each end step, ${m[2]}`, (a) => (a.kind === 'triggered' ? { condition: amountIs({ kind: 'happened', what: 'put_into_graveyard', notFrom: 'battlefield', filter: { owner: 'you', token: false } }, 'ge', num(m[1]!)!) } : false), m[0]!),
    ],
  ],
  // Redemptor Dreadnought.
  [
    /^As an additional cost to cast (?:~|this spell), you may exile an? (creature|artifact) card from your graveyard\.$/,
    (m) => [
      rule({ type: 'cast_option', id: 'exiled', kind: 'additional', cost: { other: [{ type: 'exile_cards', amount: 1, filter: { types: [m[1] === 'creature' ? 'Creature' : 'Artifact'] } }] } }, m[0]!),
    ],
  ],
  // Kheru Mind-Eater, Colfenor's Plans.
  [
    /^You may look at (?:the )?cards exiled with ~, and you may play lands and cast spells from among those cards\.$/,
    (m) => [rule({ type: 'look_exiled' }, m[0]!), rule({ type: 'exile_play', lands: true, spells: true }, m[0]!)],
  ],
  // Sasaya, Orochi Ascendant // Sasaya's Essence.
  [
    /^Reveal your hand: (.+)$/,
    (m) => [as(`{0}: ${m[1]}`, (a) => (a.kind === 'activated' ? { cost: { other: [{ type: 'reveal_from_hand', amount: 'all' }] } } : false), m[0]!)],
  ],
  [
    /^Whenever a land you control is tapped for mana, add an additional one mana of any type that land produced for each other land you control with the same name as it\.$/,
    (m) => [
      triggered(m[0]!, { type: 'tapped_for_mana', subject: { ref: 'all', filter: { types: ['Land'], controller: 'you' } } }, [
        node('add_mana', { produced: true, times: { kind: 'count', filter: { types: ['Land'], controller: 'you', sameNameAs: { ref: 'trigger_object' }, otherThan: { ref: 'trigger_object' } } } }),
      ]),
    ],
  ],
  // Path of Mettle.
  [
    /^Whenever you attack with at least two creatures that have first strike, double strike, vigilance, and\/or haste, (.+)$/,
    (m) => [
      as(
        `Whenever you attack with two or more creatures, ${m[1]}`,
        (a) =>
          a.kind === 'triggered'
            ? { trigger: { type: 'you_attack', min: 2, filter: { ...CREATURE, anyOf: ['first_strike', 'double_strike', 'vigilance', 'haste'].map((k) => ({ keywords: [k] })) } } }
            : false,
        m[0]!,
      ),
    ],
  ],
  // Conduit of Storms // Conduit of Emrakul.
  [
    /^Whenever ~ attacks, add ((?:\{[WUBRGC]\})+) at the beginning of your next main phase this turn\.$/,
    (m) => [
      triggered(m[0]!, { type: 'attacks', subject: SELF }, [
        node('delayed', { step: 'main', whose: 'you', until: 'eot', effects: [node('add_mana', { options: [[...m[1]!.matchAll(/\{(\w)\}/g)].map((x) => x[1])] })] }),
      ]),
    ],
  ],
  // Cathedral Membrane.
  [
    /^When ~ dies during combat, (.+)$/,
    (m) => [as(`When ~ dies, ${m[1]}`, (a) => (a.kind === 'triggered' ? { condition: cond('step', { combat: true }) } : false), m[0]!)],
  ],
  // Korvold, Gleeful Glutton.
  [
    /^(?:~|This spell) costs \{1\} less to cast for each card type among permanents you've sacrificed this turn\.$/,
    (m) => [as("This spell costs {1} less to cast for each card you've drawn this turn.", (a) => (a.kind === 'static' && a.effect.amount ? { effect: { ...a.effect, amount: { kind: 'card_types', sacrificedThisTurn: true } } } : false), m[0]!)],
  ],
  // Rikala, Homarid King.
  [
    /^Whenever you tap an? (\w+) for mana, if there are (\w+) or more (\w+) counters on ~, add an additional \{([WUBRG])\}\.$/,
    (m) => [
      triggered(m[0]!, { type: 'tapped_for_mana', subject: { ref: 'all', filter: { subtypes: [m[1]], controller: 'you' } } }, [node('add_mana', { options: [[m[4]]] })], {
        condition: amountIs({ kind: 'counters', of: SELF, counter: m[3]! }, 'ge', num(m[2]!)!),
      }),
    ],
  ],
  // Ashling's Prerogative.
  [
    /^Each creature without mana value of the chosen quality enters tapped\.$/,
    (m) => [rule({ type: 'enter_tapped_others', filter: { ...CREATURE, except: { manaValueParity: 'chosen' } } }, m[0]!)],
  ],
  // Ink-Treader Nephilim.
  [
    /^Whenever a player casts an instant or sorcery spell, if that spell targets only ~, copy the spell for each other creature that spell could target\. Each copy targets a different one of those creatures\.$/,
    (m) => [
      triggered(m[0]!, { type: 'cast', who: 'any', filter: { types: ['Instant', 'Sorcery'] }, targets: { objects: { isSource: true }, only: true } }, [node('copy_spell', { what: { ref: 'trigger_object' }, eachOther: CREATURE })]),
    ],
  ],
  // Dreadlight Monstrosity.
  [
    /^(.+: .+\.) Activate only if you own a card in exile\.$/,
    (m) => [as(m[1]!, (a) => (a.kind === 'activated' ? { activateIf: amountIs({ kind: 'count', filter: { zone: 'exile', owner: 'you' } }, 'ge', 1) } : false), m[0]!)],
  ],
  // Batroc the Leaper.
  [/^~ enters with a \+1\/\+1 counter on (?:him|her|them) for each time (?:he|she|they) (?:was|were) kicked\.$/, (m) => [rule({ type: 'enters_with_counters', counter: '+1/+1', amount: 1, perKick: true }, m[0]!)]],
  // Arcane Artisan.
  [
    /^When ~ leaves the battlefield, exile all tokens created with it at the beginning of the next end step\.$/,
    (m) => [triggered(m[0]!, { type: 'leaves', subject: SELF }, [node('delayed', { step: 'end', effects: [move(all(like({ token: true, createdWithSource: true })), 'exile')] })])],
  ],
];

import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { as } from './brink.js';
import { aimed, like, reflexive, said, stat, together, when } from './loose.js';
import { all, choose, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, LOOKED, MOVED, node, rule, SELF, triggered, whoseIs } from './rarer.js';
import { cap, CREATED, move, YOU, type Reader } from './whole.js';

/** The most played cards from 330 to 545. */

const ref = (x: object): Ref => x as unknown as Ref;
const T = (index: number): Ref => ({ ref: 'target', index });
const EXILED_WITH = ref({ ref: 'exiled_with' });
const EXILED = ref({ ref: 'exiled_this_way' });
const PICKED = ref({ ref: 'picked' });
const PLAYER: Ref = { ref: 'trigger_player' };
const EVERYONE: Ref = { ref: 'players', who: 'each' };
const CHOSEN = ref({ ref: 'chosen_opponent' });
const MILLED = ref({ ref: 'milled_this_way' });
const DISCARDED = ref({ ref: 'discarded_this_way' });
const HOST: Ref = { ref: 'attached' };
const SPELLS = { types: ['Instant', 'Sorcery'] };
const isA = (of: Ref, filter: object) => cond('is', { of, filter });
const modify = (what: Ref, more: object, until = 'eot'): EffectNode => node('modify', { what, until, ...more });
const counters = (what: Ref, counter: string, amount: unknown): EffectNode => node('add_counters', { what, counter, amount });
const many = (of: Ref, filter?: object) => ({ kind: 'count_of', of, ...(filter ? { filter } : {}) });
const among = (of: Ref, filter: object) => ref({ ref: 'among', of, filter });
const having = (text: string, its: AbilityNode, more: object = {}): object => ({ id: 'ability', text, ...more, abilities: [its] });
const quoteOf = (env: { quotes?: string[] } | null | undefined, n: string): string => env?.quotes?.[Number(n)] ?? '';
const OPPONENT = { what: 'player', player: 'opponent', text: 'target opponent' };
/** What the player meant exiled with this. */
const THEIRS = { exiledWithSource: true, exiledByPlayer: 'you' };
/** What that spell could have been aimed at instead (CR 707.10d). */
const COULD = { couldTarget: IT };
/** The one thing the spell cast is aimed at. */
const AIMED = ref({ ref: 'targets_of', of: IT });

export const DOLMEN: Reader[] = [
  // Kang Prime.
  [
    /^Exile cards from the top of your library until you exile a nonland card\. Put (\w+) time counters on that card\. If it doesn't have suspend, it gains suspend\.$/,
    (m) => [node('exile_until', { amount: 1, filter: { notTypes: ['Land'] }, who: YOU }), counters(CREATED, 'time', num(m[1]!)!), node('gain_suspend', { what: CREATED })],
  ],
  // Taster of Wares.
  [
    /^Target opponent reveals X cards from their hand, where X is the number of (\w+)s you control\. You choose one of those cards\. That player exiles it\. If an instant or sorcery card is exiled this way, you may cast it for as long as you control ~, and mana of any type can be spent to cast that spell\.$/,
    (m, b) => {
      const who = aimed(b, OPPONENT);
      return [
        choose(all(like({ zone: 'hand', ownedBy: who })), { amount: { kind: 'count', filter: { controller: 'you', subtypes: [m[1]!] } }, chooser: who, reveal: true }),
        choose(CREATED, { amount: 1, then: [move(CREATED, 'exile'), when(isA(MOVED, SPELLS), [node('grant_play', { what: MOVED, mode: 'cast', until: 'controlled', anyColor: 'type' })])] }),
      ];
    },
  ],
  // Feral Encounter.
  [
    /^Look at the top (\w+) cards of your library\. You may exile a creature card from among them\. Put the rest on the bottom of your library in a random order\. You may cast the exiled card this turn\. At the beginning of the next combat phase this turn, target creature you control deals damage equal to its power to up to one target creature you don't control\.$/,
    (m) => {
      const targets = [
        { what: 'object', filter: { ...CREATURE, controller: 'you' }, text: 'target creature you control' },
        { what: 'object', filter: { ...CREATURE, controller: 'not_you' }, upTo: true, text: "up to one target creature you don't control" },
      ];
      const strike = triggered(m[0]!, { type: 'phase', step: 'beginning_of_combat', whose: 'each' }, [node('deal_damage', { amount: stat(T(0), 'power'), from: T(0), to: T(1) })], { targets });
      return [
        node('look_at_top', { amount: num(m[1]!)!, who: YOU }),
        choose(LOOKED, { filter: CREATURE, amount: 1, optional: true, then: [move(CREATED, 'exile'), node('grant_play', { what: MOVED, mode: 'cast' })] }),
        move(among(LOOKED, { zone: 'library' }), 'library', { position: 'bottom', order: 'random' }),
        node('turn_trigger', { until: 'eot', once: true, ability: strike }),
      ];
    },
  ],
  // Soulgorger Orgg.
  [
    /^You lose all but 1 life\.$/,
    () => {
      const most = { kind: 'life', who: YOU, plus: -1 };
      return [node('note_number', { amount: 0 }), when(cond('life', { op: 'ge', n: 2 }), [node('note_number', { amount: most }), node('lose_life', { amount: most, who: YOU })])];
    },
  ],
  [/^You gain life equal to the life you lost when it entered\.$/, () => [node('gain_life', { amount: { kind: 'chosen_number' }, who: YOU })]],
  // Beluna Grandsquall // Seek Thrills.
  [
    /^(Mill \w+ cards)\. Then put all cards that have an Adventure from among the milled cards into your hand\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      return first && [...first, move(among(MILLED, { zone: 'graveyard', hasAdventure: true }), 'hand')];
    },
  ],
  // Radiate.
  [
    /^Choose target instant or sorcery spell that targets only a single permanent or player\. Copy that spell for each other permanent or player the spell could target\. Each copy targets a different one of those permanents and players\.$/,
    (_m, b) => {
      const what = aimed(b, { what: 'object', filter: { zone: 'stack', ...SPELLS }, singleTarget: 'on_board', text: 'target instant or sorcery spell that targets only a single permanent or player' });
      return [node('copy_spell', { what, eachOther: { orPlayer: true } })];
    },
  ],
  // Liar's Pendulum.
  [
    /^Choose a card name\. Target opponent guesses whether a card with that name is in your hand\. You may reveal your hand\. If you do and your opponent guessed wrong, draw a card\.$/,
    (_m, b) => {
      const chooser = aimed(b, OPPONENT);
      const there = amountIs({ kind: 'count', filter: { zone: 'hand', owner: 'you', chosenName: true } }, 'ge', 1);
      const wrong = (c: object) => [node('may_do', { effects: [node('look_at_hand', { who: YOU, reveal: true })], then: [when(c, [node('draw', { amount: 1, who: YOU })])] })];
      return [
        node('choose_value', { choice: 'card_name' }),
        node('choose_one', { chooser, guess: true, labels: ['It is in their hand', "It isn't in their hand"], options: [wrong(cond('not', { cond: there })), wrong(there)] }),
      ];
    },
  ],
  // Explosion of Riches.
  [
    /^Draw a card, then each other player may draw a card\. Whenever a card is drawn this way, ~ deals (\d+) damage to target opponent chosen at random from among your opponents\.$/,
    (m) => {
      const targets = [{ ...OPPONENT, random: true }] as unknown as Binder['targets'];
      return [
        node('draw', { amount: 1, who: YOU }),
        node('opponents_may', { effects: [node('draw', { amount: 1, who: YOU })] }),
        node('repeat', { times: { kind: 'drawn_this_way' }, effects: [reflexive(m[0]!, [node('deal_damage', { amount: Number(m[1]), to: T(0) })], targets)] }),
      ];
    },
  ],
  // Hired Giant.
  [/^(Each other player may search .+?)\. Then each player who searched their library this way shuffles\.$/, (m, b) => said(m[1]!, b)],
  // Ascent of the Worthy.
  [
    /^Choose a creature you control\. Until your next turn, all damage that would be dealt to creatures you control is dealt to that creature instead\.$/,
    () => [
      choose(all(like({ ...CREATURE, controller: 'you' })), {
        amount: 1,
        then: [node('prevent', { amount: 'all', to: all(like({ ...CREATURE, controller: 'you' })), redirect: CREATED, until: 'your_next_turn' })],
      }),
    ],
  ],
  // Cloak and Dagger, Entwined.
  [
    /^Choose target opponent and up to one target creature they control\. They reveal their hand\. You may exile a nonland card from their hand or the chosen creature until ~ leaves? the battlefield\.$/,
    (_m, b) => {
      const who = aimed(b, OPPONENT);
      const what = aimed(b, { what: 'object', filter: { ...CREATURE, controlledBy: who }, upTo: true, text: 'up to one target creature they control' });
      return [
        node('look_at_hand', { who, reveal: true }),
        choose(together(all(like({ zone: 'hand', ownedBy: who, notTypes: ['Land'] })), what), { amount: 1, optional: true, then: [move(CREATED, 'exile', { until: 'source_leaves' })] }),
      ];
    },
  ],
  // Cmdr. Troi, Outgoing Empath.
  [
    /^Target opponent whose turn it is may cast a spell from their hand without paying its mana cost\. If they do, you copy that spell\. You may choose new targets for the copy\. If they don't, you draw a card\.$/,
    (_m, b) => {
      const players = aimed(b, { ...OPPONENT, who: { active: true }, text: 'target opponent whose turn it is' });
      const cast = ref({ ref: 'cast_this_way' });
      return [
        node('players_do', { players, effects: [node('cast_among_free', { what: all(like({ zone: 'hand', ownedBy: YOU })), amount: 1 })] }),
        when(amountIs(many(cast), 'ge', 1), [node('copy_spell', { what: cast, newTargets: true })], [node('draw', { amount: 1, who: YOU })]),
      ];
    },
  ],
  // Celestial Judgment.
  [
    /^For each different power among creatures on the battlefield, choose a creature with that power\. Destroy each creature not chosen this way\.$/,
    () => [choose(all(CREATURE), { amount: { kind: 'distinct_powers', filter: CREATURE }, distinct: 'power' }), node('destroy', { what: all(like({ ...CREATURE, except: { those: CREATED } })) })],
  ],
  // Jester's Mask.
  [
    /^Target opponent puts the cards from their hand on top of their library\. Search that player's library for that many cards\. That player puts those cards into their hand, then shuffles\.$/,
    (_m, b) => {
      const who = aimed(b, OPPONENT);
      return [
        node('note_number', { amount: { kind: 'cards', zone: 'hand', player: who } }),
        move(all(like({ zone: 'hand', ownedBy: who })), 'library', { position: 'top' }),
        node('search', { filter: { zone: 'library' }, library: who, amount: { kind: 'chosen_number' }, to: 'hand' }),
        node('shuffle', { who }),
      ];
    },
  ],
  // Evolving Door.
  [
    /^Count the colors of the sacrificed creature, then search your library for a creature card that's exactly that many colors plus one\. Exile that card, then shuffle\. You may cast the exiled card\.$/,
    () => [
      node('search', { filter: { zone: 'library', owner: 'you', ...CREATURE, colorCount: { op: 'eq', n: { kind: 'cost_lki', cost: 'sacrificed', stat: 'colors', plus: 1 } } }, amount: 1, to: 'exile' }),
      node('cast_paid', { what: EXILED }),
    ],
  ],
  // Portal Manipulator.
  [
    /^Choose target player and any number of target attacking creatures their opponents control\. Those creatures are now attacking that player\.$/,
    (_m, b) => {
      const who = aimed(b, { what: 'player', text: 'target player' });
      const what = aimed(b, { what: 'object', filter: { ...CREATURE, combat: 'attacking', except: { controlledBy: who } }, count: 100, upTo: true, text: 'any number of target attacking creatures their opponents control' });
      return [node('now_attacking', { what, who })];
    },
  ],
  // Drain Life.
  [
    /^(~ deals X damage to any target)\. You gain life equal to the damage dealt, but not more life than the player's life total before the damage was dealt, the planeswalker's loyalty before the damage was dealt, or the creature's toughness\.$/,
    (m, b) => {
      const at = T(b.targets.length);
      const before = {
        kind: 'sum',
        parts: [{ kind: 'life', who: at }, { kind: 'counters_among', filter: { those: at, types: ['Planeswalker'], notTypes: ['Creature'] }, counter: 'loyalty' }, { ...many(at, CREATURE), stat: 'toughness' }],
      };
      const hurt = said(m[1]!, b);
      return hurt && [node('note_number', { amount: before }), ...hurt, node('gain_life', { amount: { kind: 'least', parts: [{ kind: 'damage_this_way' }, { kind: 'chosen_number' }] }, who: YOU })];
    },
  ],
  // The Pandorica.
  [
    /^Untap another target nonland permanent, then it phases out\. It can't phase in for as long as ~ remains tapped\. When ~ becomes untapped or leaves the battlefield, that permanent phases in\.$/,
    (_m, b) => {
      const what = aimed(b, { what: 'object', filter: { notTypes: ['Land'], other: true }, text: 'another target nonland permanent' });
      return [node('untap', { what }), node('phase_out', { what, until: 'source_untaps' })];
    },
  ],
  // Savage Punch.
  [
    /^(Target creature you control) (fights target creature you don't control)\. (?:Ferocious — )?The creature you control gets \+(\d+)\/\+(\d+) until end of turn before it fights if you control a creature with power (\d+) or greater\.$/,
    (m, b) => {
      const at = b.targets.length;
      const fight = said(`${m[1]} ${m[2]}`, b);
      const strong = amountIs({ kind: 'count', filter: { ...CREATURE, controller: 'you', power: { op: 'ge', n: Number(m[5]) } } }, 'ge', 1);
      return fight && [when(strong, [modify(T(at), { power: Number(m[3]), toughness: Number(m[4]) })]), ...fight];
    },
  ],
  // Lethal Throwdown.
  [
    /^(Destroy target creature or planeswalker)\. If the modified creature was sacrificed, (draw a card)\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      const then = said(m[2]!, b);
      return first && then && [...first, when(amountIs({ kind: 'cost_lki', cost: 'sacrificed', stat: 'modified' }, 'ge', 1), then)];
    },
  ],
  // Total War.
  [
    /^Destroy all untapped non-Wall creatures that player controls that didn't attack, except for creatures the player hasn't controlled continuously since the beginning of the turn\.$/,
    () => [node('destroy', { what: all(like({ ...CREATURE, tapped: false, notSubtypes: ['Wall'], controlledBy: PLAYER, heldSinceTurnBegan: true, except: { attackedThisTurn: true } })) })],
  ],
  // Dragon's Smile.
  [
    /^That player exiles that many cards from the top of their library\. You may play those cards this turn\.$/,
    () => [node('exile_top', { amount: { kind: 'event' }, who: PLAYER, play: { mode: 'play', until: 'eot' } })],
  ],
  // Aeon Engine.
  [/^Reverse the game's turn order\.$/, () => [node('reverse_turn_order')]],
  // Inniaz, the Gale Force.
  [
    /^Each player gains control of a nonland permanent of your choice controlled by the player to their right\.$/,
    () => [
      node('for_each', { players: EVERYONE, effects: [choose(all(like({ controlledBy: EACH, notTypes: ['Land'] })), { amount: 1, mark: true })] }),
      node('for_each', { objects: PICKED, effects: [node('gain_control', { what: ref({ ref: 'affected' }), to: ref({ ref: 'beside', of: whoseIs(ref({ ref: 'affected' })), direction: 'left' }) })] }),
    ],
  ],
  // Aetherborn Marauder.
  [
    /^Move any number of (\S+) counters from other permanents you control onto ~\.$/,
    (m) => [node('for_each', { objects: all(like({ controller: 'you', other: true, counter: m[1]! })), effects: [node('choose_number', { min: 0, max: { kind: 'counters', of: ref({ ref: 'affected' }), counter: m[1]! }, effects: [node('move_counters', { from: ref({ ref: 'affected' }), to: SELF, counter: m[1]!, amount: 'X' })] })] })],
  ],
];

export const DOLMEN_LINES: OtherWords[] = [
  // Monstrous Emergence (CR 701.4a: that is what beholding is).
  [
    /^As an additional cost to cast (?:~|this spell), choose a (\w+) you control or reveal a \1 card from your hand\.$/,
    (m) => [rule({ type: 'additional_cost', cost: { type: 'behold', amount: 1, filter: { types: [cap(m[1]!)] } } }, m[0]!)],
  ],
  [
    /^~ deals damage equal to the power of the creature you chose or the card you revealed to target creature\.$/,
    (m) => [
      {
        kind: 'spell',
        text: m[0]!,
        targets: [{ what: 'object', filter: CREATURE, text: 'target creature' }],
        effects: [node('deal_damage', { amount: { kind: 'cost_lki', cost: 'revealed', stat: 'power' }, to: T(0) })],
      } as unknown as AbilityNode,
    ],
  ],
  // Queen Kayla bin-Kroog.
  [
    /^(\{\d+\}, \{T\}: Discard all the cards in your hand, then draw that many cards\.) You may choose an artifact or creature card with mana value 1 you discarded this way, then do the same for artifact or creature cards with mana values 2 and 3\. Return those cards to the battlefield\. (Activate only as a sorcery\.)$/,
    (m) => [
      as(
        `${m[1]} ${m[2]}`,
        (a) => ({
          effects: [
            ...(a.effects as EffectNode[]),
            ...[1, 2, 3].map((n) => choose(DISCARDED, { filter: { zone: 'graveyard', types: ['Artifact', 'Creature'], manaValue: { op: 'eq', n } }, amount: 1, optional: true, mark: true })),
            move(PICKED, 'battlefield'),
          ],
        }),
        m[0]!,
      ),
    ],
  ],
  // Rory Williams.
  [
    /^When you cast (?:~|this spell) from anywhere other than exile, exile (?:~|it) with (\w+) time counters on it\. It gains suspend\. Then (investigate)\.$/,
    (m) => [
      as(
        `When you cast this spell, ${m[2]}.`,
        (a) =>
          a.kind === 'triggered'
            ? { trigger: { ...a.trigger, notFrom: 'exile' }, effects: [move(IT, 'exile', { counters: { time: num(m[1]!)! }, gainSuspend: true }), ...a.effects] }
            : false,
        m[0]!,
      ),
    ],
  ],
  // Breathstealer's Crypt.
  [
    /^If a player would draw a card, instead they draw a card and reveal it\. If it's a creature card, that player discards it unless they pay (\d+) life\.$/,
    (m) => {
      const discard = node('discard', { amount: 1, who: YOU, filter: { drawnThisWay: true } });
      const effects = [
        node('players_do', {
          players: PLAYER,
          effects: [
            node('draw', { amount: 1, who: YOU }),
            node('reveal_drawn'),
            when(isA(CREATED, CREATURE), [node('unless_pays', { payer: YOU, cost: '', life: Number(m[1]), effects: [discard] })]),
          ],
        }),
      ];
      return [rule({ type: 'draw_replacement', who: 'each', effects }, m[0]!)];
    },
  ],
  // Rosheen, Roaring Prophet.
  [
    /^\{T\}: Reveal any number of cards with \{X\} in their mana cost in your hand\. Add \{C\}\{C\} for each card revealed this way\. Spend this mana only on costs that contain \{X\}\.$/,
    (m) => [
      as(
        '{T}: Reveal any number of artifact cards in your hand. Add {C}{C} for each card revealed this way.',
        (a) => {
          const its = JSON.stringify(a);
          const own = '"filter":{"types":["Artifact"]}';
          if (a.kind !== 'activated' || !its.includes(own)) return false;
          const { cost, effects } = JSON.parse(its.replace(own, '"filter":{"xInCost":true}')) as { cost: object; effects: EffectNode[] };
          return { cost, effects: effects.map((e) => ({ ...e, spend: { marked: ['x'] } })) };
        },
        m[0]!,
      ),
    ],
  ],
  // Exterminator Magmarch.
  [
    /^Whenever you cast an instant or sorcery spell that targets only a single nonland permanent an opponent controls, if another opponent controls one or more nonland permanents that spell could target, choose one of those permanents\. Copy that spell\. The copy targets the chosen permanent\.$/,
    (m) => {
      const others = all(like({ controlledBy: { ref: 'players', who: 'opponents', except: whoseIs(AIMED) }, notTypes: ['Land'], ...COULD }));
      return [
        triggered(
          m[0]!,
          { type: 'cast', who: 'you', filter: SPELLS, targets: { objects: { controller: 'opponent', notTypes: ['Land'] }, only: true }, while: amountIs({ kind: 'event' }, 'eq', 1) },
          [choose(others, { amount: 1, then: [node('copy_spell', { what: IT, aim: CREATED })] })],
          { condition: amountIs(many(others), 'ge', 1) },
        ),
      ];
    },
  ],
  // Beamsplitter Mage.
  [
    /^Whenever you cast an instant or sorcery spell that targets only ~, if you control one or more other creatures that spell could target, choose one of those creatures\. Copy that spell\. The copy targets the chosen creature\.$/,
    (m) => {
      const others = all(like({ ...CREATURE, controller: 'you', other: true, ...COULD }));
      return [
        triggered(m[0]!, { type: 'cast', who: 'you', filter: SPELLS, targets: { objects: { isSource: true }, only: true } }, [choose(others, { amount: 1, then: [node('copy_spell', { what: IT, aim: CREATED })] })], {
          condition: amountIs(many(others), 'ge', 1),
        }),
      ];
    },
  ],
  // Feather, Radiant Arbiter.
  [
    /^Whenever you cast a noncreature spell that targets only ~, you may choose any number of other creatures that spell could target and pay (\{\d+\}) for each of those creatures\. If you do, for each of those creatures, copy that spell\. The copy targets that creature\.$/,
    (m) => [
      triggered(m[0]!, { type: 'cast', who: 'you', filter: { notTypes: ['Creature'] }, targets: { objects: { isSource: true }, only: true } }, [
        choose(all(like({ ...CREATURE, other: true, ...COULD })), { optional: true, mark: true }),
        when(amountIs(many(PICKED), 'ge', 1), [node('may_pay', { cost: m[1]!, times: many(PICKED), effects: [node('copy_spell', { what: IT, aim: PICKED })] })]),
      ]),
    ],
  ],
  // Parallel Thoughts.
  [
    /^When ~ enters, search your library for (\w+) cards, exile them in a face-down pile, and shuffle that pile\. Then shuffle your library\.$/,
    (m) => [triggered(m[0]!, { type: 'enters', subject: SELF }, [node('search', { filter: { zone: 'library', owner: 'you' }, amount: num(m[1]!)!, to: 'exile', faceDown: 'nobody' })])],
  ],
  [
    /^If you would draw a card, you may instead put the top card of the pile you exiled into your hand\.$/,
    (m) => [rule({ type: 'draw_replacement', effects: [choose(among(EXILED_WITH, { zone: 'exile' }), { amount: 1, random: true, then: [move(CREATED, 'hand')] })], optional: true }, m[0]!)],
  ],
  // Shared Fate.
  [
    /^If a player would draw a card, that player exiles the top card of one of their opponents' libraries face down instead\.$/,
    (m) => [
      rule(
        {
          type: 'draw_replacement',
          who: 'each',
          effects: [
            node('players_do', {
              players: PLAYER,
              effects: [node('choose_opponent'), node('exile_top', { amount: 1, who: CHOSEN, faceDown: true, lookAt: true })],
            }),
          ],
        },
        m[0]!,
      ),
    ],
  ],
  [/^Each player may look at cards they exiled with ~, and they may play lands and cast spells from among those cards\.$/, (m) => [rule({ type: 'play_pass', who: 'each', zones: ['exile'], lands: THEIRS, spells: THEIRS }, m[0]!)]],
  // Weftwalking.
  [
    /^The first spell each player casts during each of their turns may be cast without paying its mana cost\.$/,
    (m) => [rule({ type: 'player_rule', who: 'each', rule: 'free_cast', filter: { firstOnOwnTurn: true } }, m[0]!)],
  ],
  // Dragon's Smile.
  [
    /^Once during each of your turns, you may pay \{0\} rather than pay the mana cost for a spell you cast from exile\.$/,
    (m) => [rule({ type: 'player_rule', who: 'you', rule: 'free_cast', filter: {}, oncePerTurn: true, fromZone: 'exile', condition: cond('your_turn', { value: true }) }, m[0]!)],
  ],
  // Monument to Perfection.
  [
    /^(\{3\}, \{T\}: Search your library for a basic), Sphere, or Locus (land card, reveal it, put it into your hand, then shuffle\.)$/,
    (m) => [
      as(
        `${m[1]} ${m[2]}`,
        (a) => {
          const effects = JSON.stringify(a.effects);
          const own = '"supertypes":["Basic"],"types":["Land"]';
          return effects.includes(own) ? { effects: JSON.parse(effects.replace(own, '"types":["Land"],"anyOf":[{"supertypes":["Basic"]},{"subtypes":["Sphere","Locus"]}]')) } : false;
        },
        m[0]!,
      ),
    ],
  ],
  [
    /^\{3\}: ~ becomes a 9\/9 Phyrexian Construct artifact creature, loses all abilities, and gains indestructible and toxic 9\. Activate only if there are nine or more lands with different names among the basic, Sphere, and Locus lands you control\.$/,
    (m) => [
      {
        kind: 'activated',
        text: m[0]!,
        cost: { mana: '{3}' },
        effects: [
          modify(
            SELF,
            { types: ['Artifact', 'Creature'], subtypes: ['Phyrexian', 'Construct'], setPower: 9, setToughness: 9, loseAbilities: true, keywords: [{ id: 'indestructible' }, { id: 'toxic', n: 9 }] },
            'game',
          ),
        ],
        activateIf: amountIs({ kind: 'distinct_names', filter: { controller: 'you', types: ['Land'], anyOf: [{ supertypes: ['Basic'] }, { subtypes: ['Sphere', 'Locus'] }] } }, 'ge', 9),
      } as unknown as AbilityNode,
    ],
  ],
  // Stumpsquall Hydra.
  [
    /^When ~ enters, distribute X (\S+) counters among it and any number of commanders\.$/,
    (m) => [triggered(m[0]!, { type: 'enters', subject: SELF }, [node('add_counters', { choose: { anyOf: [{ isSource: true }, { commander: true }] }, counter: m[1]!, amount: 'X', divided: true })])],
  ],
  // Aurelia's Vindicator.
  [
    /^When ~ is turned face up, exile (up to X other target creatures from the battlefield and\/or creature cards from graveyards)\.$/,
    (m) => {
      const what = { what: 'object', filter: { ...CREATURE, anyOf: [{ zone: 'battlefield', other: true }, { zone: 'graveyard' }] }, upTo: true, countAmount: 'X', text: m[1]! };
      return [triggered(m[0]!, { type: 'turned_face_up', subject: SELF }, [move(T(0), 'exile')], { targets: [what] })];
    },
  ],
  // Skyway Robber.
  [
    /^~ escapes with QUOTED_(\d+)\.?$/,
    (m, _name, env) => {
      const text = quoteOf(env, m[1]!);
      if (!/^Whenever this creature deals combat damage to a player, you may cast an artifact, instant, or sorcery spell from among cards exiled with this creature without paying its mana cost\.$/.test(text)) return null;
      return [
        triggered(text, { type: 'deals_combat_damage', subject: SELF, to: 'player' }, [node('cast_among_free', { what: EXILED_WITH, amount: 1, filter: { types: ['Artifact', 'Instant', 'Sorcery'] } })], {
          condition: cond('paid', { cost: 'escape' }),
        }),
      ];
    },
  ],
  // The Master, Formed Anew.
  [
    /^When you cast (?:~|this spell), you may exile a creature you control and put a (\w+) counter on it\.$/,
    (m) => [
      as(
        'When you cast this spell, draw a card.',
        (a) =>
          a.kind === 'triggered'
            ? { effects: [choose(all(like({ ...CREATURE, controller: 'you' })), { amount: 1, optional: true, then: [move(CREATED, 'exile', { counters: { [m[1]!]: 1 } })] })] }
            : false,
        m[0]!,
      ),
    ],
  ],
  [
    /^You may have ~ enter as a copy of a creature card in exile with a (\w+) counter on it\.$/,
    (m) => [rule({ type: 'as_enters', choice: 'copy', filter: { zone: 'exile', ...CREATURE, counter: m[1]! } }, m[0]!)],
  ],
  // Tsabo's Web.
  [
    /^Each land with an activated ability that isn't a mana ability doesn't untap during its controller's untap step\.$/,
    (m) => [rule({ type: 'continuous', affected: all(like({ types: ['Land'], activatedAbility: 'nonmana' })), rules: ['doesnt_untap'] }, m[0]!)],
  ],
  // Hold for Ransom.
  [
    /^Enchanted creature can't attack or block and has QUOTED_(\d+)\.?$/,
    (m, _name, env) => {
      const text = quoteOf(env, m[1]!);
      const its = /^((?:\{\w+\})+): (?:~|Hold for Ransom)'s controller sacrifices it and draws a card\. Activate only as a sorcery\.$/.exec(text);
      if (!its) return null;
      const GRANTER = ref({ ref: 'granter' });
      const ability = {
        kind: 'activated',
        text,
        cost: { mana: its[1]! },
        effects: [node('players_do', { players: whoseIs(GRANTER), effects: [node('sacrifice', { what: GRANTER }), node('draw', { amount: 1, who: YOU })] })],
        timing: 'sorcery',
      } as unknown as AbilityNode;
      return [rule({ type: 'continuous', affected: HOST, rules: ['cant_attack', 'cant_block'], keywords: [having(text, ability, { granter: true })] }, m[0]!)];
    },
  ],
  // Roots of Life.
  [/^As ~ enters, choose (Island|Plains|Swamp|Forest|Mountain) or (Island|Plains|Swamp|Forest|Mountain)\.$/, (m) => [rule({ type: 'as_enters', choice: 'land_type', options: [m[1]!, m[2]!] }, m[0]!)]],
  // Mudslide.
  [
    /^At the beginning of each player's upkeep, that player may choose any number of tapped creatures without flying they control and pay (\{\d+\}) for each creature chosen this way\. If the player does, untap those creatures\.$/,
    (m) => [
      triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'each' }, [
        node('players_do', {
          players: PLAYER,
          effects: [
            choose(all(like({ ...CREATURE, controller: 'you', tapped: true, notKeywords: ['flying'] })), { optional: true, mark: true }),
            when(amountIs(many(PICKED), 'ge', 1), [node('may_pay', { cost: m[1]!, times: many(PICKED), effects: [node('untap', { what: PICKED })] })]),
          ],
        }),
      ]),
    ],
  ],
  // Fraying Line.
  [
    /^At the beginning of each player's upkeep, that player may pay (\{\d+\})\. If they do, they put a (\w+) counter on a creature they control\. Otherwise, exile ~ and each creature without a \2 counter on it, then remove all \2 counters from all creatures\.$/,
    (m) => {
      const counter = m[2]!;
      return [
        triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'each' }, [
          node('may_pay', {
            payer: PLAYER,
            cost: m[1]!,
            effects: [node('players_do', { players: PLAYER, effects: [choose(all(like({ ...CREATURE, controller: 'you' })), { amount: 1, then: [counters(CREATED, counter, 1)] })] })],
            else: [move(together(SELF, all(like({ ...CREATURE, except: { counter } }))), 'exile'), node('remove_counters', { what: all(CREATURE), counter, amount: 'all' })],
          }),
        ]),
      ];
    },
  ],
  // Captured by the Consulate.
  [
    /^Whenever an opponent casts a spell, if it has a single target, change the target to enchanted creature if able\.$/,
    (m) => [
      triggered(m[0]!, { type: 'cast', who: 'opponent', filter: {}, targets: { any: true }, while: amountIs({ kind: 'event' }, 'eq', 1) }, [node('retarget', { what: IT, change: true, toSelf: 'attached' })]),
    ],
  ],
  // Me, the Immortal; Skullbriar, the Walking Grave.
  [/^Counters remain on ~ as it moves to any zone other than a player's hand or library\.$/, (m) => [rule({ type: 'keeps_counters' }, m[0]!)]],
  // Seeker of Slaanesh.
  [/^Each opponent must attack with at least one creature each combat if able\.$/, (m) => [rule({ type: 'player_rule', who: 'opponents', rule: 'attacks_with_one' }, m[0]!)]],
  // Evelyn, the Covetous.
  [
    /^(Whenever ~ or another \w+ you control enters), exile the top card of each player's library with a (\w+) counter on it\.$/,
    (m) => [
      as(
        `${m[1]}, draw a card.`,
        (a) => (a.kind === 'triggered' ? { effects: [node('exile_top', { amount: 1, who: EVERYONE }), counters(MOVED, m[2]!, 1)] } : false),
        m[0]!,
      ),
    ],
  ],
  [
    /^Once each turn, you may play a card from exile with a (\w+) counter on it if it was exiled by an ability you controlled, and you may spend mana as though it were mana of any color to cast it\.$/,
    (m) => {
      const such = { counter: m[1]!, exiledByPlayer: 'you' };
      return [rule({ type: 'play_pass', zones: ['exile'], lands: such, spells: such, once: 'turn', anyColor: true }, m[0]!)];
    },
  ],
  // Cobra Trap; Summoning Trap.
  [
    /^If a noncreature permanent under your control was destroyed this turn by a spell or ability an opponent controlled, you may (pay \S+) rather than pay (?:~|this spell)'s mana cost\.$/,
    (m) => [trap(m, cond('this_turn', { event: 'opponent_destroyed_yours', filter: { notTypes: ['Creature'] } }))],
  ],
  [
    /^If a creature spell you cast this turn was countered by a spell or ability an opponent controlled, you may (pay \S+) rather than pay (?:~|this spell)'s mana cost\.$/,
    (m) => [trap(m, cond('this_turn', { event: 'opponent_countered_yours', filter: CREATURE }))],
  ],
  // Elvish Refueler.
  [
    /^During your turn, as long as you haven't activated an exhaust ability this turn, you may activate exhaust abilities as though they haven't been activated\.$/,
    (m) => [rule({ type: 'player_rule', who: 'you', rule: 'exhaust_again', condition: cond('and', { all: [cond('your_turn', { value: true }), cond('not', { cond: cond('this_turn', { event: 'you_exhausted' }) })] }) }, m[0]!)],
  ],
  // Spiny Starfish.
  [
    /^At the beginning of each end step, if ~ regenerated this turn, (create a \d+\/\d+ \w+ \w+ creature token) for each time it regenerated this turn\.$/,
    (m) => [
      as(
        `At the beginning of each end step, ${m[1]}.`,
        (a) => {
          const made = (a.effects as EffectNode[] | undefined)?.[0];
          const times = { kind: 'regenerated_this_turn', of: SELF };
          return made?.type === 'create_token' ? { condition: amountIs(times, 'ge', 1), effects: [{ ...made, amount: times } as unknown as EffectNode] } : false;
        },
        m[0]!,
      ),
    ],
  ],
  // Sulu, Heroic Helmsman.
  [/^~ stations Spacecraft and crews Vehicles as though (?:his|her|its) power were tripled\.$/, (m) => [rule({ type: 'continuous', affected: SELF, rules: ['crews_tripled'] }, m[0]!)]],
  // Meandering Towershell.
  [
    /^Whenever ~ attacks, exile it\. Return it to the battlefield under your control tapped and attacking at the beginning of the declare attackers step on your next turn\.$/,
    (m) => [
      triggered(m[0]!, { type: 'attacks', subject: SELF }, [
        move(SELF, 'exile'),
        node('delayed', { step: 'declare_attackers', whose: 'you', until: 'next_turn', effects: [move(MOVED, 'battlefield', { under: YOU, tapped: true, attacking: true })] }),
      ]),
    ],
  ],
  // Noctis, Heir Apparent.
  [
    /^(\{\d+\}): Exile ~\. Return it to the battlefield under its owner's control tapped and attacking at the beginning of that player's next declare attackers step\. It can't be blocked that combat\.$/,
    (m) => [
      {
        kind: 'activated',
        text: m[0]!,
        cost: { mana: m[1]! },
        effects: [
          move(SELF, 'exile'),
          node('delayed', { step: 'declare_attackers', whose: ref({ ref: 'owner_of', of: MOVED }), effects: [move(MOVED, 'battlefield', { tapped: true, attacking: true }), modify(MOVED, { rules: ['cant_be_blocked'] }, 'eoc')] }),
        ],
      } as unknown as AbilityNode,
    ],
  ],
  // Balthier and Fran.
  [
    /^Whenever a Vehicle crewed by ~ this turn attacks, if it's the first combat phase of the turn, you may pay (\S+)\. If you do, after this phase, there is an additional combat phase\.$/,
    (m) => [
      triggered(m[0]!, { type: 'attacks', subject: all(like({ subtypes: ['Vehicle'], crewedBySource: true })) }, [node('may_pay', { cost: m[1]!, effects: [node('extra_combat')] })], {
        condition: cond('first_combat'),
      }),
    ],
  ],
  // Heart of Kiran.
  [
    /^You may remove a loyalty counter from a planeswalker you control rather than pay (?:~|this Vehicle)'s crew cost\.$/,
    (m) => [
      as(
        '{0}: This Vehicle becomes an artifact creature until end of turn.',
        (a) => (a.kind === 'activated' ? { cost: { other: [{ type: 'remove_counters', filter: { controller: 'you', types: ['Planeswalker'] }, counter: 'loyalty', amount: 1 }] } } : false),
        'Crew—Remove a loyalty counter from a planeswalker you control',
      ),
    ],
  ],
];

/** The other price of a Trap, when that has happened. */
const trap = (m: RegExpExecArray, condition: object) =>
  as(
    `You may ${m[1]} rather than pay this spell's mana cost.`,
    (a) => {
      const effect = a.effect as { type: string } | undefined;
      return effect?.type === 'cast_option' ? { effect: { ...effect, condition } } : false;
    },
    m[0]!,
  );

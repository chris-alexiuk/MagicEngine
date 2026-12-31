import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { as } from './brink.js';
import { aimed, like, reflexive, said, stat, together, when } from './loose.js';
import { all, choose, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, LOOKED, MOVED, mv, node, rule, SELF, triggered, whoseIs } from './rarer.js';
import { cap, CREATED, move, YOU, type Reader } from './whole.js';

/** The most played cards from 545 to 760. */

const ref = (x: object): Ref => x as unknown as Ref;
const PICKED = ref({ ref: 'picked' });
const PLAYER: Ref = { ref: 'trigger_player' };
const EVERYONE: Ref = { ref: 'players', who: 'each' };
const OTHERS: Ref = { ref: 'players', who: 'opponents' };
const TURN = ref({ ref: 'turn_player' });
const CHOSEN = ref({ ref: 'chosen_opponent' });
const EXILED = ref({ ref: 'exiled_this_way' });
const HOST: Ref = { ref: 'attached' };
const ONE: Ref = { ref: 'affected' };
const isA = (of: Ref, filter: object) => cond('is', { of, filter });
const modify = (what: Ref, more: object, until = 'eot'): EffectNode => node('modify', { what, until, ...more });
const put = (what: Ref, counter: string, amount: unknown): EffectNode => node('add_counters', { what, counter, amount });
const damage = (to: Ref, amount: unknown): EffectNode => node('deal_damage', { amount, to });
const many = (filter: object) => ({ kind: 'count', filter });
const among = (of: Ref, filter: object) => ref({ ref: 'among', of, filter });
const X = { kind: 'x' };
const EVENT = { kind: 'event' };
const OPPONENT = { what: 'player', player: 'opponent', text: 'target opponent' };
const ANY_PLAYER_OR = { what: 'any', filter: { types: ['Planeswalker'] }, player: 'any' };
const creature = (text: string, more: object = {}) => ({ what: 'object', filter: { ...CREATURE, ...more }, text });
const BIG = ['Artifact', 'Creature', 'Land'];
/** Out of the fight, and what it alone blocked isn't blocked any more. */
const pullOut = (what: Ref) => node('stop_blocking', { what });
const blockOne = (what: Ref, more: object = {}) => choose(all(like({ ...CREATURE, combat: 'attacking' })), { amount: 1, ...more, then: [node('block_now', { what, attacker: CREATED })] });

export const EMBER: Reader[] = [
  // Guild Feud.
  [
    /^Target opponent reveals the top (\w+) cards of their library, may put a creature card from among them onto the battlefield, then puts the rest into their graveyard\. You do the same with the top \1 cards of your library\. If two creatures are put onto the battlefield this way, those creatures fight each other\.$/,
    (m, b) => {
      const dig = (who: Ref) => [
        node('look_at_top', { amount: num(m[1]!), who, reveal: true }),
        choose(LOOKED, { filter: CREATURE, amount: 1, optional: true, chooser: who, then: [move(CREATED, 'battlefield'), choose(MOVED, { amount: 1, mark: true })] }),
        move(LOOKED, 'graveyard'),
      ];
      return [...dig(aimed(b, OPPONENT)), ...dig(YOU), when(amountIs({ kind: 'count_of', of: PICKED }, 'ge', 2), [node('fight_each_other', { what: PICKED })])];
    },
  ],
  // Kaboom!
  [
    /^Choose any number of target players or planeswalkers\. For each of them, reveal cards from the top of your library until you reveal a nonland card, ~ deals damage equal to that card's mana value to that player or planeswalker, then you put the revealed cards on the bottom of your library in any order\.$/,
    (_, b) => {
      const them = aimed(b, { ...ANY_PLAYER_OR, count: 100, upTo: true, text: 'any number of target players or planeswalkers' });
      const one = (to: Ref) => [
        node('exile_until', { who: YOU, filter: { notTypes: ['Land'] }, reveal: true }),
        damage(to, stat(CREATED, 'mana_value')),
        move(LOOKED, 'library', { position: 'bottom', order: 'any' }),
      ];
      return [node('for_each', { players: them, effects: one(EACH) }), node('for_each', { objects: them, effects: one(ONE) })];
    },
  ],
  // Livio, Oathsworn Sentinel.
  [
    /^Choose another target creature\. Its controller may exile it with an? (\w+) counter on it\.$/,
    (m, b) => {
      const it = aimed(b, creature('another target creature', { other: true }));
      return [node('may', { who: whoseIs(it), effects: [move(it, 'exile', { counters: { [m[1]!]: 1 } })] })];
    },
  ],
  [
    /^Return all exiled cards with (\w+) counters on them to the battlefield under their owners' control\.$/,
    (m) => [move(all(like({ zone: 'exile', counter: m[1]! })), 'battlefield')],
  ],
  // Season of the Witch.
  [
    /^Destroy all untapped creatures that didn't attack this turn, except for creatures that couldn't attack\.$/,
    () => [node('destroy', { what: all(like({ ...CREATURE, tapped: false, couldHaveAttacked: true, except: { attackedThisTurn: true } })) })],
  ],
  // Captain Benjamin Sisko.
  [
    /^(Create a 1\/1 red Officer creature token) for each dilemma you've faced this turn\.$/,
    (m, b) => said(m[1]!, b)?.map((e) => ({ ...e, amount: { kind: 'dilemmas_faced' } }) as unknown as EffectNode) ?? null,
  ],
  // The Crowd Goes Wild (CR 701.41).
  [/^Support X\.$/, (_, b) => [put(aimed(b, { ...creature('up to X target creatures'), countX: true, upTo: true }), '+1/+1', 1)]],
  // Elemental Resonance.
  [/^Add mana equal to enchanted permanent's mana cost\.$/, () => [node('add_mana_cost', { what: HOST })]],
  // Liege of the Hollows.
  [
    /^Each player may pay any amount of mana\. Then each player creates a number of (1\/1 green Squirrel) creature tokens equal to the amount of mana they paid this way\.$/,
    (m, b) => {
      const made = said(`Create a ${m[1]} creature token.`, b);
      return made && [node('for_each', { players: EVERYONE, effects: [node('may_pay', { payer: EACH, cost: '{X}', effects: made.map((e) => ({ ...e, amount: 'X', who: EACH }) as EffectNode) })] })];
    },
  ],
  // Aetherplasm.
  [
    /^You may return ~ to its owner's hand\. If you do, you may put a creature card from your hand onto the battlefield blocking that creature\.$/,
    () => [
      node('may_do', {
        effects: [move(SELF, 'hand')],
        then: [choose(all(like({ ...CREATURE, zone: 'hand', owner: 'you' })), { amount: 1, optional: true, then: [move(CREATED, 'battlefield'), node('enters_blocking', { what: MOVED, attacker: IT })] })],
      }),
    ],
  ],
  // Glint Raker.
  [
    /^You may reveal that many cards from the top of your library\. Put an? (artifact) card revealed this way into your hand and the rest into your graveyard\.$/,
    (m) => [
      node('may', {
        effects: [
          node('look_at_top', { amount: EVENT, who: YOU, reveal: true }),
          choose(LOOKED, { filter: { types: [cap(m[1]!)] }, amount: 1, then: [move(CREATED, 'hand')] }),
          move(LOOKED, 'graveyard'),
        ],
      }),
    ],
  ],
  // The Best of Both Worlds.
  [
    /^Exile the Borg assimilated with (?:~|this Saga), then return it to the battlefield under its owner's control\.$/,
    () => [move(all(like({ takenBySource: true })), 'exile'), move(MOVED, 'battlefield')],
  ],
  // Bribe Taker; Dramatist's Puppet, Quarry Hauler.
  [
    /^For each kind of counter on permanents you control, you may put your choice of a \+1\/\+1 counter or a counter of that kind on ~\.$/,
    () => [
      node('for_each_counter_kind', {
        on: all(like({ controller: 'you' })),
        effects: [node('may', { effects: [node('choose_one', { labels: ['A +1/+1 counter', 'Counter: each_kind'], options: [[put(SELF, '+1/+1', 1)], [put(SELF, 'each_kind', 1)]] })] })],
      }),
    ],
  ],
  [
    /^For each kind of counter on target permanent, put another counter of that kind on it or remove one from it\.$/,
    (_, b) => {
      const it = aimed(b, { what: 'object', filter: {}, text: 'target permanent' });
      const options = [[put(it, 'each_kind', 1)], [node('remove_counters', { what: it, counter: 'each_kind', amount: 1 })]];
      return [node('for_each_counter_kind', { on: it, effects: [node('choose_one', { labels: ['Put another: each_kind', 'Remove one: each_kind'], options })] })];
    },
  ],
  // Teferi, Timeless Voyager.
  [
    /^Each creature target opponent controls phases out\. Until the end of your next turn, they can't phase in\.$/,
    (_, b) => [node('phase_out', { what: all(like({ ...CREATURE, controlledBy: aimed(b, OPPONENT) })), until: 'end_of_your_next_turn' })],
  ],
  // Serene Sleuth.
  [
    /^Investigate for each goaded creature you control\. Then each creature you control is no longer goaded\.$/,
    (_, b) => {
      const look = said('Investigate.', b);
      return look && [node('repeat', { times: many({ ...CREATURE, controller: 'you', goaded: true }), effects: look }), node('end_goad', { what: all(like({ ...CREATURE, controller: 'you' })) })];
    },
  ],
  // Channel Harm.
  [
    /^Prevent all damage that would be dealt to you and permanents you control this turn by sources you don't control\. If damage is prevented this way, you may have ~ deal that much damage to target creature\.$/,
    (_, b) => {
      const it = aimed(b, creature('target creature'));
      return [node('prevent', { amount: 'all', to: together(YOU, all(like({ controller: 'you' }))), by: all(like({ controller: 'not_you' })), then: [node('may', { effects: [damage(it, EVENT)] })] })];
    },
  ],
  // Ice Cave.
  [
    /^Any other player may pay that spell's mana cost\. If a player does, counter the spell\.$/,
    () => [node('unless_pays', { payer: ref({ ref: 'players', who: 'each', except: PLAYER }), anyPlayer: true, cost: '', costOf: IT, effects: [], then: [node('counter', { what: IT })] })],
  ],
  // Sands of Time.
  [
    /^That player simultaneously untaps each tapped artifact, creature, and land they control and taps each untapped artifact, creature, and land they control\.$/,
    () => {
      const theirs = (tapped: boolean) => all(like({ types: BIG, controlledBy: PLAYER, tapped }));
      return [choose(theirs(true), { amount: 999, mark: true }), node('tap', { what: theirs(false) }), node('untap', { what: PICKED })];
    },
  ],
  // Disciple of Caelus Nin.
  [
    /^Starting with you, each player chooses up to (\w+) permanents they control\. All permanents other than ~ that weren't chosen this way phase out\.$/,
    (m) => {
      const pick = (who: Ref) => choose(all(like({ controlledBy: who })), { amount: num(m[1]!), optional: true, chooser: who, mark: true });
      return [node('for_each', { players: ref({ ref: 'players', who: 'each', from: 'you' }), effects: [pick(EACH)] }), node('phase_out', { what: all(like({ other: true, notPicked: true })) })];
    },
  ],
  // Price of Betrayal.
  [
    /^Remove up to (\w+) counters from target artifact, creature, planeswalker, or opponent\.$/,
    (m, b) => [
      node('remove_counters', {
        what: aimed(b, { what: 'any', filter: { types: ['Artifact', 'Creature', 'Planeswalker'] }, player: 'opponent', text: 'target artifact, creature, planeswalker, or opponent' }),
        amount: num(m[1]!),
        upTo: true,
      }),
    ],
  ],
  // Chaos Moon.
  [
    /^Count the number of permanents\. If the number is odd, until end of turn, red creatures get \+1\/\+1 and whenever a player taps a Mountain for mana, that player adds an additional \{R\}\. If the number is even, until end of turn, red creatures get -1\/-1 and if a player taps a Mountain for mana, that Mountain produces colorless mana instead of any other type\.$/,
    () => {
      const red = all(like({ ...CREATURE, colors: ['R'] }));
      const MOUNTAIN = { subtypes: ['Mountain'] };
      return [
        when(
          amountIs(many({}), 'odd', 0),
          [
            modify(red, { power: 1, toughness: 1 }),
            node('mana_trigger_this_turn', {
              ability: triggered('Whenever a player taps a Mountain for mana, that player adds an additional {R}.', { type: 'tapped_for_mana', subject: all(like(MOUNTAIN)), its: true }, [node('add_mana', { options: [['R']] })]),
            }),
          ],
          [
            modify(red, { power: -1, toughness: -1 }),
            node('standing_rule', { until: 'eot', abilities: [rule({ type: 'lands_make', filter: MOUNTAIN, mana: 'C' }, 'If a player taps a Mountain for mana, it produces colorless mana instead of any other type.')] }),
          ],
        ),
      ];
    },
  ],
  // Blaze of Glory.
  [
    /^Target creature defending player controls can block any number of creatures this turn\. It blocks each attacking creature this turn if able\.$/,
    (_, b) => {
      const it = aimed(b, creature('target creature defending player controls', { controller: 'defending' }));
      return [modify(it, { combat: { extraBlocks: 99 } }), node('for_each', { objects: all(like({ ...CREATURE, combat: 'attacking' })), effects: [node('must_block', { what: it, attacker: ONE })] })];
    },
  ],
  // Tariff.
  [
    /^Each player sacrifices the creature they control with the greatest mana value unless they pay that creature's mana cost\. If two or more creatures a player controls are tied for greatest, that player chooses one\.$/,
    () => {
      const theirs = like({ ...CREATURE, controlledBy: EACH });
      const biggest = all(like({ ...CREATURE, controlledBy: EACH, manaValue: { op: 'ge', n: { kind: 'greatest', stat: 'mana_value', filter: theirs } } }));
      const pay = node('unless_pays', { payer: EACH, cost: '', costOf: CREATED, effects: [choose(CREATED, { amount: 1, mark: true })] });
      return [node('for_each', { players: EVERYONE, effects: [choose(biggest, { amount: 1, chooser: EACH, then: [pay] })] }), node('sacrifice', { what: PICKED, byController: true })];
    },
  ],
  // False Orders, Balduvian Warlord, Ydwen Efreet.
  [
    /^Remove target creature defending player controls from combat\. Creatures it was blocking that had become blocked by only that creature this combat become unblocked\. You may have it block an attacking creature of your choice\.$/,
    (_, b) => {
      const it = aimed(b, creature('target creature defending player controls', { controller: 'defending' }));
      return [pullOut(it), blockOne(it, { optional: true })];
    },
  ],
  [
    /^Remove target blocking creature from combat\. Creatures it was blocking that hadn't become blocked by another creature this combat become unblocked, then it blocks an attacking creature of your choice\.$/,
    (_, b) => {
      const it = aimed(b, creature('target blocking creature', { combat: 'blocking' }));
      return [pullOut(it), blockOne(it)];
    },
  ],
  [
    /^Flip a coin\. If you lose the flip, remove ~ from combat and it can't block this turn\. Creatures it was blocking that had become blocked by only ~ this combat become unblocked\.$/,
    () => [node('flip_coin'), when(cond('won_flip', { not: true }), [pullOut(SELF), modify(SELF, { rules: ['cant_block'] })])],
  ],
  // Goblin Artisans.
  [
    /^Flip a coin\. If you win the flip, draw a card\. If you lose the flip, counter target (artifact) spell you control that isn't the target of an ability from another creature named .+\.$/,
    (m, b) => {
      const it = aimed(b, { what: 'object', filter: { zone: 'stack', types: [cap(m[1]!)], controller: 'you', except: { targetedByNamesake: true } }, text: `target ${m[1]} spell you control` });
      return [node('flip_coin'), when(cond('won_flip'), [node('draw', { amount: 1, who: YOU })], [node('counter', { what: it })])];
    },
  ],
  // Soltari Guerrillas.
  [
    /^The next time ~ would deal combat damage to an opponent this turn, it deals that damage to target creature instead\.$/,
    (_, b) => [node('prevent', { amount: 'all', once: true, combat: true, by: SELF, to: OTHERS, redirect: aimed(b, creature('target creature')) })],
  ],
  // Gauntlets of Chaos.
  [
    /^Exchange control of target artifact, creature, or land you control and target permanent an opponent controls that shares one of those types with it\. If those permanents are exchanged this way, destroy all Auras attached to them\.$/,
    (_, b) => {
      const mine = aimed(b, { what: 'object', filter: { types: BIG, controller: 'you' }, text: 'target artifact, creature, or land you control' });
      const his = aimed(b, { what: 'object', filter: { types: BIG, controller: 'opponent', sharesCardTypeWith: mine }, text: 'target permanent an opponent controls that shares one of those types with it' });
      const both = together(mine, his);
      return [
        node('exchange_control', { what: [mine, his] }),
        when(cond('and', { all: [isA(mine, { controller: 'not_you' }), isA(his, { controller: 'you' })] }), [node('destroy', { what: ref({ ref: 'attachments_of', of: both, filter: { subtypes: ['Aura'] } }) })]),
      ];
    },
  ],
  // Catch.
  [
    /^Each player sacrifices an artifact, a creature, an enchantment, a land, and a planeswalker of their choice\.$/,
    () => {
      const one = (type: string) => choose(all(like({ types: [type], controlledBy: EACH, notPicked: true })), { amount: 1, chooser: EACH, mark: true });
      return [node('for_each', { players: EVERYONE, effects: ['Artifact', 'Creature', 'Enchantment', 'Land', 'Planeswalker'].map(one) }), node('sacrifice', { what: PICKED, byController: true })];
    },
  ],
  // Remove Enchantments.
  [
    /^Return to your hand all enchantments you both own and control, all Auras you own attached to permanents you control, and all Auras you own attached to attacking creatures your opponents control\. Then destroy all other enchantments you control, all other Auras attached to permanents you control, and all other Auras attached to attacking creatures your opponents control\.$/,
    () => {
      const those = (more: object) =>
        all(
          like({
            ...more,
            anyOf: [
              { types: ['Enchantment'], controller: 'you' },
              { subtypes: ['Aura'], host: { controller: 'you' } },
              { subtypes: ['Aura'], host: { ...CREATURE, controller: 'opponent', combat: 'attacking' } },
            ],
          }),
        );
      return [move(those({ owner: 'you' }), 'hand'), node('destroy', { what: those({}) })];
    },
  ],
  // Mindblaze.
  [
    /^Choose a nonland card name and a number greater than 0\. Target player reveals their library\. If that library contains exactly the chosen number of cards with the chosen name, ~ deals (\d+) damage to that player\. Then that player shuffles\.$/,
    (m, b) => {
      const who = aimed(b, { what: 'player', text: 'target player' });
      const inIt = (filter?: object) => ({ kind: 'cards', zone: 'library', who: 'you', player: who, ...(filter ? { filter } : {}) });
      return [
        node('choose_value', { choice: 'card_name', filter: { notTypes: ['Land'] } }),
        node('choose_number', {
          min: 1,
          max: 99,
          effects: [
            node('look_at_top', { amount: inIt(), who, reveal: true }),
            when(amountIs(inIt({ chosenName: true }), 'eq', 'X'), [damage(who, Number(m[1]))]),
            node('shuffle', { who }),
          ],
        }),
      ];
    },
  ],
  // Scrying Glass.
  [
    /^Choose a number greater than 0 and a color\. Target opponent reveals their hand\. If that opponent reveals exactly the chosen number of cards of the chosen color, you draw a card\.$/,
    (_, b) => {
      const who = aimed(b, OPPONENT);
      const fits = amountIs({ kind: 'cards', zone: 'hand', who: 'you', player: who, filter: { chosenColor: true } }, 'eq', 'X');
      return [node('choose_number', { min: 1, max: 99, effects: [node('choose_value', { choice: 'color' }), node('look_at_hand', { who, reveal: true }), when(fits, [node('draw', { amount: 1, who: YOU })])] })];
    },
  ],
  // Struggle for Sanity.
  [
    /^Target opponent reveals their hand\. That player exiles a card from it, then you exile a card from it\. Repeat this process until all cards in that hand have been exiled\. That player returns the cards they exiled this way to their hand and puts the rest into their graveyard\.$/,
    (_, b) => {
      const who = aimed(b, OPPONENT);
      const hand = all(like({ zone: 'hand', ownedBy: who }));
      return [
        node('look_at_hand', { who, reveal: true }),
        node('repeat', {
          while: amountIs({ kind: 'cards', zone: 'hand', who: 'you', player: who }, 'ge', 1),
          effects: [
            choose(hand, { amount: 1, chooser: who, then: [move(CREATED, 'exile'), choose(MOVED, { amount: 1, mark: true })] }),
            choose(hand, { amount: 1, chooser: YOU, then: [move(CREATED, 'exile')] }),
          ],
        }),
        move(PICKED, 'hand'),
        move(among(EXILED, { zone: 'exile' }), 'graveyard'),
      ];
    },
  ],
  // Agency Coroner.
  [
    /^Draw a card\. If the sacrificed creature was suspected, draw two cards instead\.$/,
    () => [when(cond('lki_was', { what: 'sacrificed', filter: { suspected: true } }), [node('draw', { amount: 2, who: YOU })], [node('draw', { amount: 1, who: YOU })])],
  ],
  // Chaos Lord.
  [
    /^Target opponent gains control of ~ if the number of permanents is even\.$/,
    (_, b) => {
      const to = aimed(b, OPPONENT);
      return [when(amountIs(many({}), 'even', 0), [node('gain_control', { what: SELF, to, until: 'game' })])];
    },
  ],
  // Menacing Ogre.
  [
    /^Each player secretly chooses a number\. Then those numbers are revealed\. Each player with the highest number loses that much life\. If you are one of those players, put (\w+) \+1\/\+1 counters on ~\.$/,
    (m) => {
      const highest = ref({ ref: 'players', who: 'each', chose: 'highest' });
      return [node('secret_numbers'), node('lose_life', { amount: { kind: 'highest_chosen' }, who: highest }), when(cond('player_is_you', { who: highest }), [put(SELF, '+1/+1', num(m[1]!))])];
    },
  ],
  // Time and Tide.
  [/^Simultaneously, all phased-out creatures phase in and all creatures with phasing phase out\.$/, () => [node('swap_phases')]],
  // Jabari's Influence.
  [
    /^Gain control of target nonartifact, nonblack creature that attacked you this turn and put a (-1\/-0) counter on it\.$/,
    (m, b) => {
      const it = aimed(b, creature('target nonartifact, nonblack creature that attacked you this turn', { notTypes: ['Artifact'], notColors: ['B'], attackedYouThisTurn: true }));
      return [node('gain_control', { what: it, until: 'game' }), put(it, m[1]!, 1)];
    },
  ],
  // Glyph of Delusion.
  [
    /^Put X glyph counters on target creature that target Wall blocked this turn, where X is the power of that blocked creature\. The creature gains QUOTED_(\d+) and QUOTED_(\d+)\.?$/,
    (m, b) => {
      const wall = aimed(b, creature('target Wall', { subtypes: ['Wall'] }));
      const it = aimed(b, creature('target creature that target Wall blocked this turn', { blockedWith: { those: wall } }));
      const [first, second] = [m[1]!, m[2]!].map((n) => (b.env as { quotes?: string[] }).quotes?.[Number(n)] ?? '');
      if (!/^This creature doesn't untap during your untap step if it has a glyph counter on it\.?$/.test(first!) || !/^At the beginning of your upkeep, remove a glyph counter from this creature\.?$/.test(second!)) return null;
      const having = (text: string, its: AbilityNode, more: object = {}) => ({ id: 'ability', text, ...more, abilities: [its] });
      const stays = rule({ type: 'continuous', affected: SELF, rules: ['doesnt_untap'], condition: cond('counters', { of: SELF, counter: 'glyph', min: 1 }) }, first!);
      const wears = triggered(second!, { type: 'phase', step: 'upkeep', whose: 'you' }, [node('remove_counters', { what: SELF, counter: 'glyph', amount: 1 })]);
      return [put(it, 'glyph', stat(it, 'power')), modify(it, { keywords: [having(first!, stays, { holds: true }), having(second!, wears)] }, 'game')];
    },
  ],
  // Imperial Mask: nobody has teammates here (CR 810 is another way to play).
  [
    /^Each of your teammates creates a token that's a copy of ~\.$/,
    () => [node('create_token', { amount: 1, copyOf: SELF, who: ref({ ref: 'players', who: 'teammates' }) })],
  ],
  // Arcum's Whistle.
  [
    /^Choose target non-Wall creature the active player has controlled continuously since the beginning of the turn\. That player may pay \{X\}, where X is that creature's mana value\. If they don't pay, the creature attacks this turn if able, and at the beginning of the next end step, destroy it if it didn't attack this turn\.$/,
    (_, b) => {
      const it = aimed(b, creature('target non-Wall creature', { notSubtypes: ['Wall'], controlledBy: TURN, heldSinceTurnBegan: true }));
      const later = when(isA(it, { except: { attackedThisTurn: true } }), [node('destroy', { what: it })]);
      return [node('unless_pays', { payer: TURN, cost: '', costX: mv(it), effects: [modify(it, { rules: ['attacks_each_combat'] }), node('delayed', { step: 'end', effects: [later] })] })];
    },
  ],
  // Infernal Denizen.
  [
    /^Sacrifice (\w+) Swamps\. If you can't, tap ~, and an opponent may gain control of a creature you control of their choice for as long as ~ remains on the battlefield\.$/,
    (m) => {
      const SWAMP = { subtypes: ['Swamp'], controller: 'you' };
      const n = num(m[1]!)!;
      return [
        when(
          amountIs(many(SWAMP), 'ge', n),
          [node('sacrifice_choice', { who: YOU, filter: { subtypes: ['Swamp'] }, amount: n })],
          [
            node('tap', { what: SELF }),
            node('choose_opponent'),
            choose(all(like({ ...CREATURE, controller: 'you' })), { amount: 1, optional: true, chooser: CHOSEN, then: [node('gain_control', { what: CREATED, to: CHOSEN, until: 'source_present' })] }),
          ],
        ),
      ];
    },
  ],
  // Flaming Gambit.
  [
    /^~ deals X damage to target player or planeswalker\. That player or that planeswalker's controller may choose a creature they control and have ~ deal that damage to it instead\.$/,
    (_, b) => {
      const at = aimed(b, { ...ANY_PLAYER_OR, text: 'target player or planeswalker' });
      const who = ref({ ref: 'player_or_controller', of: at });
      return [choose(all(like({ ...CREATURE, controlledBy: who })), { amount: 1, optional: true, chooser: who, then: [damage(CREATED, X)], else: [damage(at, X)] })];
    },
  ],
  // Pure Intentions.
  [
    /^Whenever a spell or ability an opponent controls causes you to discard cards this turn, return those cards from your graveyard to your hand\.$/,
    (m) => [node('turn_trigger', { until: 'eot', ability: triggered(m[0]!, { type: 'discard', who: 'you', by: 'opponent' }, [move(among(IT, { zone: 'graveyard' }), 'hand')]) })],
  ],
  // Acidic Dagger.
  [
    /^Whenever target creature deals combat damage to a non-Wall creature this turn, destroy that non-Wall creature\. When the targeted creature leaves the battlefield this turn, sacrifice ~\.$/,
    (_, b) => {
      const it = aimed(b, creature('target creature'));
      const hits = triggered('Whenever that creature deals combat damage to a non-Wall creature, destroy that non-Wall creature.', { type: 'deals_combat_damage', subject: it, to: 'creature', while: isA(IT, { notSubtypes: ['Wall'] }) }, [
        node('destroy', { what: IT }),
      ]);
      const goes = triggered('When that creature leaves the battlefield, sacrifice this artifact.', { type: 'leaves', subject: it }, [node('sacrifice', { what: SELF })]);
      return [node('turn_trigger', { until: 'eot', ability: hits }), node('turn_trigger', { until: 'eot', once: true, ability: goes })];
    },
  ],
  // Kill-Suit Cultist.
  [
    /^The next time damage would be dealt to target creature this turn, destroy that creature instead\.$/,
    (_, b) => {
      const it = aimed(b, creature('target creature'));
      return [node('prevent', { amount: 'all', to: it, once: true, times: 0, then: [node('destroy', { what: it })] })];
    },
  ],
  // Those Old Scientists.
  [
    /^Choose up to (\w+) target cards in graveyards\. The owners of those cards shuffle them into their libraries\.$/,
    (m, b) => [move(aimed(b, { what: 'object', filter: { zone: 'graveyard' }, count: num(m[1]!), upTo: true, text: `up to ${m[1]} target cards in graveyards` }), 'library', { position: 'shuffle' })],
  ],
  // Telekinesis.
  [
    /^Tap target creature\. Prevent all combat damage that would be dealt by that creature this turn\. It doesn't untap during its controller's next two untap steps\.$/,
    (_, b) => {
      const it = aimed(b, creature('target creature'));
      return [node('tap', { what: it }), node('prevent', { amount: 'all', combat: true, by: it }), node('skip_two_untaps', { what: it })];
    },
  ],
  // Orcish Farmer.
  [
    /^Target land becomes a (\w+) until its controller's next untap step\.$/,
    (m, b) => {
      const it = aimed(b, { what: 'object', filter: { types: ['Land'] }, text: 'target land' });
      return [node('players_do', { players: whoseIs(it), effects: [modify(it, { landTypes: [m[1]!] }, 'your_next_turn')] })];
    },
  ],
  // Sword of the Ages.
  [
    /^~ deals X damage to any target, where X is the total power of the creatures sacrificed this way, then exile ~ and those creature cards\.$/,
    (_, b) => {
      const at = aimed(b, { what: 'any', filter: { types: ['Creature', 'Planeswalker', 'Battle'] }, text: 'any target' });
      return [damage(at, { kind: 'cost_lki', cost: 'sacrificed', stat: 'power' }), move(among(ref({ ref: 'sacrificed' }), { zone: 'graveyard' }), 'exile'), move(among(SELF, { zone: 'graveyard' }), 'exile')];
    },
  ],
];

export const EMBER_LINES: OtherWords[] = [
  // Lullmage's Domination.
  [
    /^(?:~|This spell) costs \{(\d+)\} less to cast if it targets a creature whose controller has (\w+) or more cards in their graveyard\.$/,
    (m) => [rule({ type: 'cost_modifier', self: true, change: 'less', amount: Number(m[1]), targets: { objects: { ...CREATURE, controllerGraveyard: num(m[2]!) } } }, m[0]!)],
  ],
  // Keen-Eared Sentry.
  [/^Each opponent can't venture into the dungeon more than once each turn\.$/, (m) => [rule({ type: 'player_rule', who: 'opponents', rule: 'venture_once' }, m[0]!)]],
  // Halls of Mist.
  [
    /^Creatures that attacked during their controller's last turn can't attack\.$/,
    (m) => [rule({ type: 'continuous', affected: all(like({ ...CREATURE, attackedLastTurn: true })), rules: ['cant_attack'] }, m[0]!)],
  ],
  // The Caretaker.
  [
    /^At the beginning of each end step, if you faced a dilemma this turn, target opponent exiles cards from the top of their library until they exile a nonland card\. You may cast that card without paying its mana cost\.$/,
    (m) => [
      triggered(
        m[0]!,
        { type: 'phase', step: 'end', whose: 'each' },
        [node('exile_until', { amount: 1, who: { ref: 'target', index: 0 }, filter: { notTypes: ['Land'] } }), node('cast_among_free', { what: CREATED, amount: 1 })],
        { condition: amountIs({ kind: 'dilemmas_faced' }, 'ge', 1), targets: [OPPONENT] },
      ),
    ],
  ],
  // Magma Pummeler.
  [
    /^If damage would be dealt to ~ while it has a \+1\/\+1 counter on it, prevent that damage and remove that many \+1\/\+1 counters from it\. When one or more counters are removed from ~ this way, it deals that much damage to any target\.$/,
    (m) => [
      rule(
        {
          type: 'prevent_damage',
          damage: { objects: { isSource: true } },
          condition: cond('counters', { of: SELF, counter: '+1/+1', min: 1 }),
          then: [
            reflexive(
              'When one or more counters are removed this way, it deals that much damage to any target.',
              [damage({ ref: 'target', index: 0 }, 'X')],
              [{ what: 'any', filter: { types: ['Creature', 'Planeswalker', 'Battle'] }, text: 'any target' }] as unknown as Binder['targets'],
              { amount: { kind: 'least', parts: [EVENT, { kind: 'counters', of: SELF, counter: '+1/+1' }] } },
            ),
            node('remove_counters', { what: SELF, counter: '+1/+1', amount: EVENT }),
          ],
        },
        m[0]!,
      ),
    ],
  ],
  // Ravenous Gigantotherium.
  [
    /^When ~ enters, (?:it|~) deals X damage divided as you choose among up to X target creatures, where X is its power\. Each of those creatures deals damage equal to its power to ~\.$/,
    (m) => {
      const [size, them] = [stat(SELF, 'power'), { ref: 'target', index: 0 } as Ref];
      return [
        triggered(m[0]!, { type: 'enters', subject: SELF }, [node('deal_damage', { amount: size, to: them, divided: true }), node('each_deals', { from: them, stat: 'power', to: SELF })], {
          targets: [{ ...creature('up to X target creatures'), upTo: true, countAmount: size }],
        }),
      ];
    },
  ],
  // Magnetic Web.
  [
    /^If a creature with an? (\w+) counter on it attacks, all creatures with \1 counters on them attack if able\.$/,
    (m) => [rule({ type: 'continuous', affected: all(like({ ...CREATURE, counter: m[1]! })), rules: ['attacks_with_its_like'] }, m[0]!)],
  ],
  // Combadge.
  [
    /^Whenever (?:~|this creature) attacks while you control another creature with an? (\w+) attached to it, (?:~|this creature) can't be blocked this turn\.$/,
    (m) => [
      triggered(
        m[0]!,
        { type: 'attacks', subject: SELF, while: amountIs(many({ ...CREATURE, controller: 'you', other: true, withAttached: { subtypes: [m[1]!] } }), 'ge', 1) },
        [modify(SELF, { rules: ['cant_be_blocked'] })],
      ),
    ],
  ],
  // Beckoning Will-o'-Wisp.
  [
    /^Creatures attacking the last chosen player get \+(\d+)\/\+(\d+)\.$/,
    (m) => [rule({ type: 'continuous', affected: all(like({ ...CREATURE, combat: 'attacking', attackingPlayerRef: { ref: 'chosen_player' } })), power: Number(m[1]), toughness: Number(m[2]) }, m[0]!)],
  ],
  // Phyrexian Purge.
  [/^(?:~|This spell) costs (\d+) life more to cast for each target\.$/, (m) => [rule({ type: 'life_per_target', life: Number(m[1]) }, m[0]!)]],
  // Harmonious Emergence, Crackling Emergence.
  [
    /^If enchanted land would be destroyed, instead sacrifice (?:~|this Aura) and that land gains indestructible until end of turn\.$/,
    (m) => [rule({ type: 'host_spared' }, m[0]!)],
  ],
  // Sands of Time.
  [/^Each player skips their untap step\.$/, (m) => [rule({ type: 'player_rule', who: 'each', rule: 'skip_untap' }, m[0]!)]],
  // Disciple of Caelus Nin.
  [/^Permanents can't phase in\.$/, (m) => [rule({ type: 'player_rule', who: 'each', rule: 'no_phasing_in' }, m[0]!)]],
  // Glava, Five-Advents Mage.
  [
    /^Whenever you cast a permanent spell with \{X\} in its mana cost or activate an ability with \{X\} in its activation cost that isn't a mana ability, you may have the value of X become (\d+)\. Do this only once each turn\.$/,
    (m) => {
      const spell = { type: 'cast', who: 'you', filter: { types: ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'], xInCost: true } };
      return [
        triggered(m[0]!, { type: 'either', of: [spell, { type: 'activate', who: 'you', xCost: true }] }, [node('may', { doOnce: true, effects: [node('set_x', { what: IT, n: Number(m[1]) })] })], { doOnce: true }),
      ];
    },
  ],
  // Dragon Hunter.
  [
    /^~ can block (\w+?)s as though it had reach\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, combat: { blocksAsReach: { subtypes: [m[1]!] } } }, m[0]!)],
  ],
  // Guardian Beast.
  [
    /^As long as ~ is untapped, noncreature artifacts you control can't be enchanted, they have indestructible, and other players can't gain control of them\. This effect doesn't remove Auras already attached to those artifacts\.$/,
    (m) => [
      rule(
        {
          type: 'continuous',
          affected: all(like({ types: ['Artifact'], notTypes: ['Creature'], controller: 'you' })),
          keywords: [{ id: 'indestructible' }],
          rules: ['cant_become_enchanted', 'cant_be_gained'],
          condition: cond('self_tapped', { tapped: false }),
        },
        m[0]!,
      ),
    ],
  ],
  // Freyalise's Winds.
  [
    /^If a permanent with an? (\w+) counter on it would untap during its controller's untap step, remove all \1 counters from it instead\.$/,
    (m) => [rule({ type: 'untap_instead', counter: m[1]! }, m[0]!)],
  ],
  // Chaos Lord.
  [
    /^~ can attack as though it had haste unless it entered this turn\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, rules: ['attacks_as_haste'], condition: isA(SELF, { enteredThisTurn: false }) }, m[0]!)],
  ],
  // Wall of Caltrops.
  [
    /^Whenever ~ blocks a creature, if at least one other (\w+) creature is blocking that creature and no non-\1 creatures are blocking that creature, ~ gains banding until end of turn\.$/,
    (m) => {
      const beside = (more: object) => many({ ...CREATURE, combat: 'blocking', combatPartner: { those: IT }, ...more });
      const condition = cond('and', { all: [amountIs(beside({ subtypes: [m[1]!], other: true }), 'ge', 1), amountIs(beside({ notSubtypes: [m[1]!] }), 'eq', 0)] });
      return [triggered(m[0]!, { type: 'blocks', subject: SELF, blocked: {} }, [modify(SELF, { keywords: [{ id: 'banding' }] })], { condition })];
    },
  ],
  // Merseine.
  [
    /^Pay enchanted creature's mana cost: Remove an? (\w+) counter from (?:~|this Aura)\. Only the controller of the enchanted creature may activate this ability\.$/,
    (m) => [
      as(`{0}: Remove a ${m[1]} counter from ~.`, (a) => a.kind === 'activated' && ({ cost: { mana: '{0}', manaOf: HOST }, anyPlayer: 'host_controller' } as unknown as Partial<AbilityNode>), m[0]!),
    ],
  ],
  // Advancing the Spirit.
  [
    /^You may pay \{0\} rather than pay the power-up cost of the first power-up ability you activate during each of your turns\.$/,
    (m) => [rule({ type: 'ability_cost_reduction', keyword: 'power-up', byYou: true, firstEachTurn: true, amount: 'all', condition: cond('your_turn', { value: true }) }, m[0]!)],
  ],
];

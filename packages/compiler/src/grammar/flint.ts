import type { EffectNode, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { aimed, like, said, when } from './loose.js';
import { all, choose, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, MOVED, mv, node, rule, SELF, triggered } from './rarer.js';
import { as } from './brink.js';
import { cap, CREATED, move, YOU, type Reader } from './whole.js';

/** The end of the list of cards by how much they're played, those Commander bans among them. */

const ref = (x: object): Ref => x as unknown as Ref;
const T0: Ref = { ref: 'target', index: 0 };
const PICKED = ref({ ref: 'picked' });
const PLAYER: Ref = { ref: 'trigger_player' };
const EVERYONE: Ref = { ref: 'players', who: 'each' };
const EXILED_WITH = ref({ ref: 'exiled_with' });
const HOST: Ref = { ref: 'attached' };
const modify = (what: Ref, more: object, until = 'eot'): EffectNode => node('modify', { what, until, ...more });
const put = (what: Ref, counter: string, amount: unknown): EffectNode => node('add_counters', { what, counter, amount });
const damage = (to: Ref, amount: unknown, more: object = {}): EffectNode => node('deal_damage', { amount, to, ...more });
const draw = (amount: number, who: Ref = YOU, more: object = {}): EffectNode => node('draw', { amount, who, ...more });
const many = (filter: object) => ({ kind: 'count', filter });
const movedBy = (how: string, more: object = {}) => ({ kind: 'moved_this_way', how, ...more });
const OPPONENT = { what: 'player', player: 'opponent', text: 'target opponent' };
const creature = (text: string, more: object = {}) => ({ what: 'object', filter: { ...CREATURE, ...more }, text });

const BASICS = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];
/** CR 205.3i. */
const LAND_TYPES = [...BASICS, 'Cave', 'Desert', 'Gate', 'Lair', 'Locus', 'Mine', 'Planet', 'Power-Plant', 'Sphere', 'Tower', 'Town', "Urza's"];
/** "Cumulative upkeep {1}." in quotes, as a keyword that is given: "cumulative upkeep {1}". */
const upkeepOf = (quote: string, b: Binder): string | null => {
  const its = /^Cumulative (upkeep \{\w+\})\.?$/.exec((b.env as { quotes?: string[] }).quotes?.[Number(quote)] ?? '')?.[1];
  return its ? `cumulative ${its}` : null;
};

export const FLINT: Reader[] = [
  // Flash.
  [
    /^You may put a creature card from your hand onto the battlefield\. If you do, sacrifice it unless you pay its mana cost reduced by (\{\d+\})\.$/,
    (m) => [
      choose(all(like({ ...CREATURE, zone: 'hand', owner: 'you' })), {
        amount: 1,
        optional: true,
        then: [move(CREATED, 'battlefield'), node('unless_pays', { payer: YOU, cost: `-${m[1]}`, costOf: MOVED, effects: [node('sacrifice', { what: MOVED })] })],
      }),
    ],
  ],
  // Sundering Titan.
  [
    /^Choose a land of each basic land type, then destroy those lands\.$/,
    () => [...['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].map((type) => choose(all(like({ types: ['Land'], subtypes: [type] })), { amount: 1, mark: true })), node('destroy', { what: PICKED })],
  ],
  // Trade Secrets.
  [
    /^Target opponent draws (\w+) cards, then you draw up to (\w+) cards\. That opponent may repeat this process as many times as they choose\.$/,
    (m, b) => {
      const who = aimed(b, OPPONENT);
      const both = [draw(num(m[1]!)!, who), draw(num(m[2]!)!, YOU, { upTo: true })];
      return [...both, node('may_do', { who, repeat: true, effects: both })];
    },
  ],
  // Splintering Wind.
  [
    /^~ deals 1 damage to target creature\. Create a (1\/1 green Splinter creature token)\. It has flying and QUOTED_(\d+)\.? When it leaves the battlefield, it deals 1 damage to you and each creature you control\.$/,
    (m, b) => {
      const its = upkeepOf(m[2]!, b);
      const it = aimed(b, creature('target creature'));
      const made = its && said(`Create a ${m[1]} with flying and ${its}.`, b);
      const from = { from: IT };
      return made ? [damage(it, 1), ...made, node('delayed_leave', { what: CREATED, anyZone: true, effects: [damage(YOU, 1, from), damage(all(like({ ...CREATURE, controller: 'you' })), 1, from)] })] : null;
    },
  ],
  // Personal Incarnation.
  [/^The next (\d+) damage that would be dealt to ~ this turn is dealt to its owner instead\.$/, (m) => [node('prevent', { amount: Number(m[1]), to: SELF, redirect: ref({ ref: 'owner_of', of: SELF }) })]],
  // Infinite Authority.
  [
    /^Destroy the other creature at end of combat\. At the beginning of the next end step, if that creature was destroyed this way, put a \+1\/\+1 counter on the first creature\.$/,
    () => [
      node('delayed', {
        step: 'end_of_combat',
        effects: [node('destroy', { what: IT }), when(amountIs(movedBy('destroyed'), 'ge', 1), [node('delayed', { step: 'end', effects: [put(HOST, '+1/+1', 1)] })])],
      }),
    ],
  ],
  // Stromgald Spy.
  [
    /^You may have defending player play with their hand revealed for as long as ~ remains on the battlefield\. If you do, ~ assigns no combat damage this turn\.$/,
    () => [
      node('may_do', {
        effects: [node('player_effect', { who: ref({ ref: 'attacked_by', of: SELF }), rule: 'hand_revealed', until: 'source_present' })],
        then: [modify(SELF, { rules: ['assigns_no_combat_damage'] })],
      }),
    ],
  ],
  // Search the City.
  [
    /^You may put one of those cards with that name into its owner's hand\. Then if there are no cards exiled with ~, sacrifice it\. If you do, take an extra turn after this one\.$/,
    () => [
      choose(EXILED_WITH, { filter: { sameNameAs: IT }, amount: 1, optional: true, then: [move(CREATED, 'hand')] }),
      when(amountIs({ kind: 'count_of', of: EXILED_WITH }, 'eq', 0), [node('may_do', { mandatory: true, effects: [node('sacrifice', { what: SELF })], then: [node('extra_turn', { who: YOU })] })]),
    ],
  ],
  // Zygon Infiltrator.
  [
    /^Tap another target creature and put a stun counter on it\. ~ becomes a copy of that creature for as long as that creature remains tapped\.$/,
    (_, b) => {
      const it = aimed(b, creature('another target creature', { other: true }));
      return [node('tap', { what: it }), put(it, 'stun', 1), node('become_copy', { what: SELF, of: it, until: 'it_stays_tapped' })];
    },
  ],
  // Desolation.
  [
    /^Each player who tapped a land for mana this turn sacrifices a land of their choice\. ~ deals (\d+) damage to each player who sacrificed a Plains this way\.$/,
    (m) => [
      node('sacrifice_choice', { who: ref({ ref: 'players', who: 'each', tappedLandForMana: true }), filter: { types: ['Land'] }, amount: 1 }),
      node('for_each', { players: EVERYONE, effects: [when(amountIs(movedBy('sacrificed', { subtypes: ['Plains'], controlledBy: EACH }), 'ge', 1), [damage(EACH, Number(m[1]))])] }),
    ],
  ],
  // Travel Through Caradhras.
  [
    /^Starting with you, each player votes for Redhorn Pass or Mines of Moria\. For each Redhorn Pass vote, search your library for a basic land card and put it onto the battlefield tapped\. If you search your library this way, shuffle\. For each Mines of Moria vote, return a card from your graveyard to your hand\.$/,
    () => {
      const [pass, mines] = ['Redhorn Pass', 'Mines of Moria'];
      const votes = (option: string) => ({ kind: 'votes', option });
      return [
        node('vote', { options: [pass, mines] }),
        when(amountIs(votes(pass), 'ge', 1), [node('search', { filter: { zone: 'library', owner: 'you', types: ['Land'], supertypes: ['Basic'] }, amount: votes(pass), to: 'battlefield', tapped: true })]),
        node('return_chosen', { filter: {}, amount: votes(mines), to: 'hand' }),
      ];
    },
  ],
  // Timesifter.
  [
    /^Each player exiles the top card of their library\. The player who exiled the card with the greatest mana value takes an extra turn after this one\. If two or more players' cards are tied for greatest, the tied players repeat this process until the tie is broken\.$/,
    () => [node('timesift')],
  ],
  // Guinan, Ancient Advisor.
  [
    /^(Put a \+1\/\+1 counter on each creature you control that entered this turn)\. If you put (\w+) or more \+1\/\+1 counters on creatures this way, draw a card\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      return first && [...first, when(amountIs({ kind: 'counters_put_this_way' }, 'ge', num(m[2]!)!), [draw(1)])];
    },
  ],
  // Rowdy Crew.
  [
    /^(Draw three cards, then discard two cards at random)\. If two cards that share a card type are discarded this way, put (\w+) \+1\/\+1 counters on ~\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      const pairs = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery'].map((type) => amountIs({ kind: 'discarded_this_way', filter: { types: [type] } }, 'ge', 2));
      return first && [...first, when(cond('or', { any: pairs }), [put(SELF, '+1/+1', num(m[2]!))])];
    },
  ],
  // Noble Benefactor.
  [
    /^Each player may search their library for a card and put that card into their hand\. Then each player who searched their library this way shuffles\.$/,
    () => [node('for_each', { players: EVERYONE, effects: [node('may', { who: EACH, effects: [node('search', { who: EACH, filter: { zone: 'library', owner: 'you' }, amount: 1, to: 'hand' })] })] })],
  ],
  // Zurgo and Ojutai.
  [
    /^(Look at the top three cards of your library\. Put one of them into your hand and the rest on the bottom of your library in any order)\. You may return one of those Dragons to its owner's hand\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      return first && [choose(CREATED, { amount: 99, mark: true }), ...first, choose(PICKED, { amount: 1, optional: true, then: [move(CREATED, 'hand')] })];
    },
  ],
  // Mysterious Limousine.
  [
    /^Exile up to one other target creature until ~ leaves the battlefield\. If a creature is put into exile this way, return each other card exiled with ~ to the battlefield under its owner's control\.$/,
    (_, b) => {
      const it = aimed(b, { ...creature('up to one other target creature', { other: true }), upTo: true });
      return [
        choose(EXILED_WITH, { amount: 999, mark: true }),
        move(it, 'exile', { until: 'source_leaves' }),
        when(amountIs(movedBy('exiled', { types: ['Creature'] }), 'ge', 1), [move(PICKED, 'battlefield')]),
      ];
    },
  ],
  // Sleight of Mind, Magical Hack, Mind Bend, Artificial Evolution.
  [
    /^Change the text of (target (?:permanent|spell or permanent)) by replacing all instances of one (.+?) with another(?: or one (basic land type) with another)?( until end of turn)?\.( The new creature type can't be Wall\.)?( Draw a card\.)?$/,
    (m, b) => {
      const KIND: Record<string, string> = { 'color word': 'color', 'basic land type': 'land_type', 'creature type': 'creature_type' };
      const kinds = [m[2]!, m[3]].flatMap((x) => (x ? [KIND[x]] : []));
      if (kinds.includes(undefined)) return null;
      const filter = m[1] === 'target permanent' ? {} : { anyOf: [{ zone: 'stack' }, { zone: 'battlefield' }] };
      const what = aimed(b, { what: 'object', filter, text: m[1]! });
      return [node('change_words', { what, kinds, ...(m[4] && { until: 'eot' }), ...(m[5] && { except: ['Wall'] }) }), ...(m[6] ? [draw(1)] : [])];
    },
  ],
  // New Blood.
  [
    /^Gain control of target creature\. Change the text of that creature by replacing all instances of one creature type with (\w+)\.$/,
    (m, b) => {
      const it = aimed(b, creature('target creature'));
      return [node('gain_control', { what: it }), node('change_words', { what: it, kinds: ['creature_type'], to: m[1]! })];
    },
  ],
  // Balduvian Shaman.
  [
    /^Change the text of target white enchantment you control that doesn't have cumulative upkeep by replacing all instances of one color word with another\. That enchantment gains QUOTED_(\d+)\.?$/,
    (m, b) => {
      const its = upkeepOf(m[1]!, b);
      const text = "target white enchantment you control that doesn't have cumulative upkeep";
      const it = aimed(b, { what: 'object', filter: { types: ['Enchantment'], colors: ['W'], controller: 'you', notKeywords: ['cumulative_upkeep'] }, text });
      const gain = its && said(`Target enchantment gains ${its}.`, b.clone());
      return gain ? [node('change_words', { what: it, kinds: ['color'] }), ...gain.map((x) => ({ ...x, what: it }))] : null;
    },
  ],
  // Vision Charm.
  [
    /^Choose a land type and a basic land type\. Each land of the first chosen type becomes the second chosen type until end of turn\.$/,
    () => {
      const becomes = (type: string) => [node('choose_value', { choice: 'land_type', scope: 'resolution' }), modify(all(like({ types: ['Land'], subtypes: [type] })), { landTypes: ['chosen'] })];
      return [node('choose_one', { labels: [...LAND_TYPES], options: LAND_TYPES.map(becomes) })];
    },
  ],
  // Exchange of Words.
  [
    /^Choose two target creatures\. For as long as ~ remains on the battlefield, exchange the text boxes of those creatures\.$/,
    (_, b) => [node('exchange_text', { what: aimed(b, { ...creature('two target creatures'), count: 2 }) })],
  ],
  // Wonderscape Sage.
  [
    /^Draw a card\. Then discard a card unless that land had a nonbasic land type\.$/,
    () => {
      const subtypes = LAND_TYPES.filter((x) => !BASICS.includes(x));
      return [draw(1), when(cond('lki_was', { what: 'returned', filter: { subtypes }, not: true }), [node('discard', { amount: 1, who: YOU })])];
    },
  ],
  // Blinding Beam.
  [
    /^Creatures don't untap during target player's next untap step\.$/,
    (_, b) => {
      return [node('skip_next', { what: 'creature_untap', who: aimed(b, { what: 'player', text: 'target player' }) })];
    },
  ],
];

export const FLINT_LINES: OtherWords[] = [
  // Fastbond.
  [/^You may play any number of lands on each of your turns\.$/, (m) => [rule({ type: 'player_rule', who: 'you', rule: 'extra_lands', amount: 999 }, m[0]!)]],
  [
    /^Whenever you play a land, if it wasn't the first land you played this turn, ~ deals (\d+) damage to you\.$/,
    (m) => [triggered(m[0]!, { type: 'land_played', who: 'you' }, [damage(YOU, Number(m[1]))], { condition: cond('this_turn', { event: 'you_played_land', min: 2 }) })],
  ],
  // Limited Resources.
  [
    /^Players can't play lands as long as (\w+) or more lands are on the battlefield\.$/,
    (m) => [rule({ type: 'player_rule', who: 'each', rule: 'cant_play_lands', condition: amountIs(many({ types: ['Land'] }), 'ge', num(m[1]!)!) }, m[0]!)],
  ],
  // Erayo, Soratami Ascendant.
  [
    /^Whenever the (second|third|fourth|fifth) spell of a turn is cast, flip ~\.$/,
    (m) => {
      const n = ['second', 'third', 'fourth', 'fifth'].indexOf(m[1]!) + 2;
      return [triggered(m[0]!, { type: 'cast', who: 'any', filter: {}, while: amountIs({ kind: 'spells_cast_this_turn', anyone: true }, 'eq', n) }, [node('flip', { what: SELF })])];
    },
  ],
  // Invoke Prejudice.
  [
    /^Whenever an opponent casts a creature spell that doesn't share a color with a creature you control, counter that spell unless that player pays \{X\}, where X is its mana value\.$/,
    (m) => [
      triggered(m[0]!, { type: 'cast', who: 'opponent', filter: { ...CREATURE, except: { sharesColorWithAny: { ...CREATURE, controller: 'you' } } } }, [
        node('unless_pays', { payer: PLAYER, cost: '', costX: mv(IT), effects: [node('counter', { what: IT })] }),
      ]),
    ],
  ],
  // Jihad.
  [/^As ~ enters, choose a color and an opponent\.$/, (m) => [rule({ type: 'as_enters', choice: 'color' }, m[0]!), rule({ type: 'as_enters', choice: 'player', opponent: true }, m[0]!)]],
  // Jandor's Ring.
  [
    /^(\{2\}, \{T\}), Discard the last card you drew this turn: Draw a card\.$/,
    (m) => [
      as(`${m[1]}, Discard a card: Draw a card.`, (a) => a.kind === 'activated' && { cost: { ...a.cost, other: [{ type: 'discard', amount: 1, filter: { lastDrawnThisTurn: true } }] } }, m[0]!),
    ],
  ],
  // Taste of Paradise.
  [
    /^You gain (\d+) life plus an additional \1 life for each additional (?:\{\w\})+ you paid\.$/,
    (m) => [
      as(
        `You gain ${m[1]} life.`,
        (a) => a.kind === 'spell' && { effects: [node('gain_life', { who: YOU, amount: { kind: 'paid_times', cost: 'alt', times: Number(m[1]), plus: Number(m[1]) } })] },
        m[0]!,
      ),
    ],
  ],
  // Tizerus Charger.
  [
    /^~ escapes with your choice of an? (\S+) counter or an? (\S+) counter on it\.$/,
    (m) => [rule({ type: 'as_enters', choice: 'counter_kind', options: [m[1]!, m[2]!], condition: cond('paid', { cost: 'escape' }) }, m[0]!)],
  ],
  // Thick-Skinned Goblin.
  [/^You may pay \{0\} rather than pay the echo cost for permanents you control\.$/, (m) => [rule({ type: 'player_rule', who: 'you', rule: 'free_echo' }, m[0]!)]],
  // Dralnu's Pet.
  [
    /^If ~ was kicked, it enters with flying and with X \+1\/\+1 counters on it, where X is the discarded card's mana value\.$/,
    (m) => [
      rule({ type: 'enters_with_counters', counter: '+1/+1', amount: 1, perEach: { kind: 'cost_lki', cost: 'discarded', stat: 'mana_value' }, condition: cond('kicked') }, m[0]!),
      rule({ type: 'continuous', affected: SELF, keywords: [{ id: 'flying' }], condition: cond('kicked') }, m[0]!),
    ],
  ],
  // Brutal Suppression.
  [
    /^Activated abilities of nontoken (\w+)s cost an additional QUOTED_(\d+) to activate\.$/,
    (m, _, env) => {
      const what = /^Sacrifice a (\w+)$/.exec((env as { quotes?: string[] } | null)?.quotes?.[Number(m[2])] ?? '')?.[1];
      if (!what) return null;
      return [
      rule(
        { type: 'ability_extra_cost', filter: { subtypes: [m[1]!], token: false }, cost: { type: 'sacrifice', amount: 1, filter: { types: [cap(what)] } } },
        m[0]!,
      ),
    ];
    },
  ],
  // Pardic Firecat.
  [/^If ~ is in a graveyard, effects from spells named ([A-Z][\w ]+) count it as a card named \1\.$/, (m) => [rule({ type: 'counted_as', name: m[1]! }, m[0]!)]],
  // Ogre Enforcer.
  [
    /^~ can't be destroyed by lethal damage unless lethal damage dealt by a single source is marked on it\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, rules: ['lethal_by_one_source'] }, m[0]!)],
  ],
  // Street Savvy.
  [
    /^Enchanted creature gets ([+-]\d+)\/([+-]\d+) and can block creatures with landwalk abilities as though they didn't have those abilities\.$/,
    (m) => [rule({ type: 'continuous', affected: HOST, power: Number(m[1]), toughness: Number(m[2]), combat: { ignoresLandwalk: true } }, m[0]!)],
  ],
  // Goblin Flotilla.
  [
    /^At the beginning of each combat, unless you pay (\{\w\}), whenever ~ blocks or becomes blocked by a creature this combat, that creature gains first strike until end of turn\.$/,
    (m) => {
      const it = { ...CREATURE };
      const meets = triggered(
        'Whenever this creature blocks or becomes blocked by a creature this combat, that creature gains first strike until end of turn.',
        { type: 'either', of: [{ type: 'blocks', subject: SELF, blocked: it }, { type: 'becomes_blocked', subject: SELF, by: it }] },
        [modify(IT, { keywords: [{ id: 'first_strike' }] })],
      );
      return [triggered(m[0]!, { type: 'phase', step: 'beginning_of_combat', whose: 'each' }, [node('unless_pays', { payer: YOU, cost: m[1]!, effects: [node('turn_trigger', { until: 'eoc', ability: meets })] })])];
    },
  ],
  // Search the City.
  [
    /^Whenever you play a card with the same name as one of the exiled cards, (you may put one of those cards with that name into its owner's hand\. .+)$/,
    (m) => [
      as(
        `Whenever you cast a spell, ${m[1]}`,
        (a) => {
          const same = cond('is', { of: IT, filter: { sameNameAs: EXILED_WITH } });
          return a.kind === 'triggered' && { trigger: { type: 'either', of: [{ type: 'cast', who: 'you', filter: {}, while: same }, { type: 'land_played', who: 'you', while: same }] } };
        },
        m[0]!,
      ),
    ],
  ],
  // Invasion Plans.
  [/^The attacking player chooses how each creature blocks each combat\.$/, (m) => [rule({ type: 'player_rule', who: 'each', rule: 'attacker_chooses_blocks' }, m[0]!)]],
  // Wood Elemental.
  [
    /^As ~ enters, sacrifice any number of untapped (\w+)s\. ~'s power and toughness are each equal to the number of \1s sacrificed as it entered\.$/,
    (m) => [
      rule(
        {
          type: 'as_enters',
          choice: 'do',
          effects: [
            node('sacrifice_choice', { who: YOU, filter: { subtypes: [m[1]!], tapped: false }, amount: 99, anyNumber: true }),
            node('note_number', { amount: movedBy('sacrificed') }),
          ],
        },
        m[0]!,
      ),
      rule({ type: 'continuous', affected: SELF, setPower: { kind: 'chosen_number' }, setToughness: { kind: 'chosen_number' }, setLayer: '7a' }, m[0]!),
    ],
  ],
];

import type { EffectNode, Ref } from '@mtg/schema';
import { as } from './brink.js';
import { aimed, like, said, when } from './loose.js';
import { all, choose, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, MOVED, node, rule, SELF, triggered } from './rarer.js';
import { CREATED, move, YOU, type Reader } from './whole.js';

/** The most played cards that were still by hand, third round. */

const ref = (x: object): Ref => x as unknown as Ref;
const T = (index: number): Ref => ({ ref: 'target', index });
const PLAYER: Ref = { ref: 'trigger_player' };
const players = (who: 'each' | 'opponents', more: object = {}): Ref => ref({ ref: 'players', who, ...more });
const modify = (what: Ref, more: object, until = 'eot'): EffectNode => node('modify', { what, until, ...more });
const put = (what: Ref, amount: unknown, counter = '+1/+1'): EffectNode => node('add_counters', { what, counter, amount });
const damage = (to: Ref, amount: unknown, more: object = {}): EffectNode => node('deal_damage', { amount, to, ...more });
const draw = (amount: unknown, who: Ref = YOU): EffectNode => node('draw', { amount, who });
const OPPONENT = { what: 'player', player: 'opponent', text: 'target opponent' };
const thing = (text: string, filter: object, more: object = {}) => ({ what: 'object', filter: { zone: 'battlefield', ...filter }, text, ...more });
const some = (of: Ref, more: object = {}) => amountIs({ kind: 'count_of', of, ...more }, 'ge', 1);
/** A rule that stands for a while. */
const stands = (abilities: unknown[], more: object = {}): EffectNode => node('standing_rule', { until: 'eot', abilities, ...more });

export const SLATE: Reader[] = [
  // Sen Triplets.
  [
    /^Choose target opponent\. This turn, that player can't cast spells or activate abilities and plays with their hand revealed\. You may play lands and cast spells from that player's hand this turn\.$/,
    (_, b) => {
      const who = aimed(b, OPPONENT);
      const theirs = like({ ownedBy: who });
      const play = rule({ type: 'play_pass', zones: ['hand'], owner: 'any', lands: theirs, spells: theirs }, "You may play lands and cast spells from that player's hand this turn.");
      return [node('prohibit_casting', { who, activate: true, until: 'eot' }), node('player_effect', { who, rule: 'hand_revealed', until: 'eot' }), stands([play])];
    },
  ],
  // Xanathar, Guild Kingpin.
  [
    /^Choose target opponent\. Until end of turn, that player can't cast spells, you may look at the top card of their library any time, you may play the top card of their library, and you may spend mana as though it were mana of any color to cast spells this way\.$/,
    (_, b) => {
      const who = aimed(b, OPPONENT);
      const theirs = like({ ownedBy: who });
      const play = rule({ type: 'play_pass', zones: ['library'], owner: 'any', lands: theirs, spells: theirs, anyColor: true }, 'You may look at the top card of their library any time, and you may play it.');
      return [node('prohibit_casting', { who, until: 'eot' }), stands([play])];
    },
  ],
  // Trench Behemoth.
  [
    /^Target creature an opponent controls attacks during its controller's next combat phase if able\.$/,
    (_, b) => [modify(aimed(b, thing('target creature an opponent controls', { ...CREATURE, controller: 'opponent' })), { rules: ['attacks_each_combat'] }, 'their_next_combat')],
  ],
  // Brazen Cannonade.
  [
    /^Exile the top card of your library\. Until end of combat on your next turn, you may play that card\.$/,
    () => [node('exile_top', { amount: 1, who: YOU, play: { mode: 'play', until: 'your_next_combat' } })],
  ],
  // Niko, Light of Hope.
  [
    /^Exile target nonlegendary creature you control\. Shards you control become copies of it until the next end step\. Return it to the battlefield under its owner's control at the beginning of the next end step\.$/,
    (_, b) => {
      const it = aimed(b, thing('target nonlegendary creature you control', { ...CREATURE, notSupertypes: ['Legendary'], controller: 'you' }));
      return [
        move(it, 'exile'),
        node('become_copy', { what: all({ subtypes: ['Shard'], controller: 'you' }), of: MOVED, ofCard: true, until: 'next_end_step' }),
        node('delayed', { step: 'end', effects: [move(MOVED, 'battlefield')] }),
      ];
    },
  ],
  // The Temporal Anchor.
  [
    /^Exile that many cards from the bottom of your library\.$/,
    () => [move(ref({ ref: 'library_top', amount: { kind: 'event' }, bottom: true }), 'exile')],
  ],
  // Capricopian.
  [
    /^Put a \+1\/\+1 counter on ~, then you may reselect which player ~ is attacking\.$/,
    () => [put(SELF, 1), node('may', { effects: [node('reselect_attack', { what: SELF, players: true })] })],
  ],
  // Master of the Wild Hunt.
  [
    /^Tap all untapped Wolf creatures you control\. Each Wolf tapped this way deals damage equal to its power to target creature\. That creature deals damage equal to its power divided as its controller chooses among any number of those Wolves\.$/,
    (_, b) => {
      const it = aimed(b, thing('target creature', CREATURE));
      const wolves = ref({ ref: 'tapped_this_way' });
      return [
        node('tap', { what: all({ ...CREATURE, subtypes: ['Wolf'], controller: 'you', tapped: false }) }),
        node('each_deals', { from: wolves, stat: 'power', to: it }),
        node('divide_damage', { from: it, amount: { kind: 'stat', stat: 'power', of: it }, among: wolves, chooser: { ref: 'controller_of', of: it } }),
      ];
    },
  ],
  // Chiss-Goria, Forge Tyrant.
  [
    /^Exile the top five cards of your library\. You may cast an artifact spell from among them this turn\. If you do, it has affinity for artifacts\.$/,
    () => {
      const pass = { generic: { kind: 'count', filter: { types: ['Artifact'], controller: 'you' }, times: -1 } };
      return [node('exile_top', { amount: 5, who: YOU }), node('grant_play', { what: MOVED, mode: 'cast', until: 'eot', filter: { types: ['Artifact'] }, one: true, pass })];
    },
  ],
  // Sphinx Ambassador.
  [
    /^Search that player's library for a card, then that player chooses a card name\. If you searched for a creature card that doesn't have that name, you may put it onto the battlefield under your control\. Then that player shuffles\.$/,
    () => {
      const named = amountIs({ kind: 'count_of', of: CREATED, filter: { chosenName: true } } as never, 'eq', 0);
      const it = when(cond('is', { of: CREATED, filter: { types: ['Creature'] } }), [node('may', { effects: [move(CREATED, 'battlefield', { under: 'you' })] })]);
      const then = [node('players_do', { players: PLAYER, effects: [node('choose_value', { choice: 'card_name' })] }), when(named, [it])];
      return [node('search', { filter: { zone: 'library' }, amount: 1, library: PLAYER, reveal: false, then }), node('shuffle', { who: PLAYER })];
    },
  ],
  // Volo, Itinerant Scholar.
  [
    /^Draw a card for each creature type noted for target permanent you control named Volo's Journal\.$/,
    (_, b) => [draw({ kind: 'noted_types', of: aimed(b, thing("target permanent you control named Volo's Journal", { controller: 'you', name: "Volo's Journal" })) })],
  ],
  [/^Note one of its creature types that hasn't been noted for ~\.$/, () => [node('note_type', { of: IT })]],
  // Doomsday Confluence, a creature each.
  [
    /^Each player sacrifices a nonartifact creature of their choice\.$/,
    () => [node('sacrifice_choice', { who: players('each'), filter: { ...CREATURE, notTypes: ['Artifact'] }, amount: 1 })],
  ],
];

export const SLATE_LINES: OtherWords[] = [
  // The Temporal Anchor.
  [
    /^Whenever you choose to put one or more cards on the bottom of your library while scrying, (.+)$/,
    (m) => [as(`Whenever you scry, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: { ...a.trigger, bottom: true } as never }, m[0]!)],
  ],
  // Deification.
  [/^As ~ enters, choose a planeswalker type\.$/, (m) => [rule({ type: 'as_enters', choice: 'creature_type', filter: { types: ['Planeswalker'] } }, m[0]!)]],
  [
    /^As long as you control a creature, if damage dealt to a planeswalker you control of the chosen type would result in all loyalty counters on it being removed, instead all but one of those counters are removed\.$/,
    (m) => [
      rule({ type: 'player_rule', who: 'you', rule: 'loyalty_floor', filter: { types: ['Planeswalker'], chosenType: true }, condition: cond('count', { who: 'you', filter: CREATURE, min: 1 }) }, m[0]!),
    ],
  ],
  // Tyvar the Bellicose.
  [
    /^Each creature you control has QUOTED_\d+\.$/,
    (m, _name, env) => {
      const text = env?.quotes?.[Number(/QUOTED_(\d+)/.exec(m[0]!)![1])] ?? '';
      if (!/^Whenever a mana ability of this creature resolves, put a number of \+1\/\+1 counters on it equal to the amount of mana this creature produced\. This ability triggers only once each turn\.$/.test(text)) return null;
      const more = triggered(text, { type: 'activate', self: true, manaToo: true, produced: true, who: 'any' }, [put(SELF, { kind: 'event' })], { oncePerTurn: true });
      return [rule({ type: 'continuous', affected: all({ ...CREATURE, controller: 'you' }), keywords: [{ id: 'ability', abilities: [more] }] }, m[0]!)];
    },
  ],
  // Heirloom Epic.
  [
    /^(\{\d+\}), (\{T\}: .+\.) For each mana in this ability's activation cost, you may tap an untapped creature you control rather than pay that mana\. Activate only as a sorcery\.$/,
    (m) => [as(`${m[1]}, ${m[2]} Activate only as a sorcery.`, (a) => a.kind === 'activated' && { cost: { ...a.cost, waterbend: Number(m[1]!.slice(1, -1)), creature: true } as never }, m[0]!)],
  ],
  // Capricopian.
  [
    /^(\{\d+\}: .+) Only the player ~ is attacking may activate this ability and only during the declare attackers step\.$/,
    (m) => {
      const now = cond('and', { all: [cond('step', { step: 'declare_attackers' }), cond('player_is_you', { who: { ref: 'attacked_by', of: SELF } })] });
      return [as(m[1]!, (a) => a.kind === 'activated' && { anyPlayer: true, activateIf: now as never }, m[0]!)];
    },
  ],
  // Brazen Cannonade.
  [
    /^At the beginning of each of your postcombat main phases, (if you attacked this turn, .+)$/,
    (m) => [as(`At the beginning of your postcombat main phase, ${m[1]}`, (a) => a.kind === 'triggered' && {}, m[0]!)],
  ],
  // Volo, Itinerant Scholar.
  [
    /^When ~ enters, create Volo's Journal, a legendary colorless Book artifact token with hexproof and QUOTED_\d+\.$/,
    (m) => {
      const text = "Whenever you cast a creature spell, note one of its creature types that hasn't been noted for Volo's Journal.";
      const note = triggered(text, { type: 'cast', who: 'you', filter: { types: ['Creature'] } }, [node('note_type', { of: IT })]);
      const token = { name: "Volo's Journal", supertypes: ['Legendary'], types: ['Artifact'], subtypes: ['Book'], colors: [], keywords: [{ id: 'hexproof' }], abilities: [note], manaCost: '', typeLine: 'Token Legendary Artifact — Book', oracle: `Hexproof\n${text}`, unparsed: [] };
      return [as('When ~ enters, draw a card.', (a) => a.kind === 'triggered' && { effects: [node('create_token', { amount: 1, token, who: YOU })] }, m[0]!)];
    },
  ],
];

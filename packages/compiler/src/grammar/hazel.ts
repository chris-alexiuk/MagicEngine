import type { EffectNode, Ref } from '@mtg/schema';
import { as } from './brink.js';
import { aimed, like, when } from './loose.js';
import type { BlockWords } from './modes.js';
import { all, choose } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, CREATURE, node, rule, SELF, triggered, whoseIs } from './rarer.js';
import { CREATED, move, MOVED, YOU, type Reader } from './whole.js';

/** Playtest cards whose release notes say how they work (Mystery Booster 2), none legal anywhere. */

const ref = (x: object): Ref => x as unknown as Ref;
const ENTERS = { type: 'enters', subject: SELF };
/** A player at random, and what is done with that player as "the chosen player". */
const ANYBODY = node('choose_opponent', { anyPlayer: true, random: true });
const CHOSEN = ref({ ref: 'chosen_opponent' });
/** A token that's a copy of the card of that name (CR 707.2). */
const copyOf = (named: string[]) => node('copy_named', { named, random: true, to: 'battlefield', who: YOU });

/** "Gunk is a colorless sorcery card with no mana cost that has cycling {4}." */
const GUNK = {
  id: 'gunk', name: 'Gunk', layout: 'normal', cmc: 0, colorIdentity: [], automation: 'full',
  faces: [
    {
      name: 'Gunk', manaCost: '', typeLine: 'Sorcery', supertypes: [], types: ['Sorcery'], subtypes: [], oracle: 'Cycling {4} ({4}, Discard this card: Draw a card.)', colors: [], unparsed: [], abilities: [],
      keywords: [{ id: 'cycling', cost: '{4}', abilities: [{ kind: 'activated', text: 'Cycling {4}', cost: { other: [{ type: 'discard_self' }], mana: '{4}' }, effects: [{ type: 'draw', amount: 1, who: { ref: 'you' } }], zone: 'hand' }] }],
    },
  ],
};

export const HAZEL: Reader[] = [
  // Indicate.
  [/^Target permanent\.$/, (_, b) => (aimed(b, { what: 'object', filter: { zone: 'battlefield' }, text: 'target permanent' }), [])],
  // Call from the Grave: a graveyard at random, and then a card there, as it resolves.
  [
    /^Put a random creature from a random graveyard into play under your control\. ~ deals to you an amount of damage equal to that creature's casting cost\.$/,
    () => [
      ANYBODY,
      choose(all(like({ zone: 'graveyard', ownedBy: CHOSEN, ...CREATURE })), {
        amount: 1, random: true,
        then: [move(CREATED, 'battlefield', { under: 'you' }), node('deal_damage', { amount: { kind: 'stat', stat: 'mana_value', of: MOVED }, to: YOU })],
      }),
    ],
  ],
  // Alberix, the Trade Planet.
  [
    /^Discard a card\. If you do, put two of (?:~|Alberix)'s resources into its owner's hand\.$/,
    () => [node('may_do', { effects: [node('discard', { amount: 1, who: YOU })], then: [choose(ref({ ref: 'exiled_with' }), { amount: 2, then: [move(CREATED, 'hand')] })], mandatory: true })],
  ],
  [/^Exile the top card of your library as a resource\.$/, () => [node('exile_top', { amount: 1, who: YOU })]],
  // Fludge, Gunk Guardian.
  [
    /^[Ee]ach opponent shuffles three Gunk cards into their library\.$/,
    () => [node('players_do', { players: { ref: 'players', who: 'opponents' }, effects: [node('conjure', { defs: [JSON.stringify(GUNK)], amount: 3, to: 'library' }), node('shuffle', { who: YOU })] })],
  ],
  // Snap Judgment.
  [/^The player who wins this game also wins the match\.$/, () => [node('game_result', { result: 'match' })]],
  // Two by Four.
  [
    /^Put a base (power|toughness) 4 counter on target creature\.$/,
    (m, b) => [node('add_counters', { what: aimed(b, { what: 'object', filter: { zone: 'battlefield', ...CREATURE }, text: 'target creature' }), counter: `base_${m[1]}_4`, amount: 1 })],
  ],
  // Wormhole Warp: the lands revealed before it change nothing.
  [
    /^Exile target creature an opponent controls\. That player reveals cards from their sideboard at random until they reveal a nonland card\. They may cast that card without paying its mana cost\.$/,
    (_, b) => {
      const it = aimed(b, { what: 'object', filter: { zone: 'battlefield', controller: 'opponent', ...CREATURE }, text: 'target creature an opponent controls' });
      const card = choose(all(like({ zone: 'outside', owner: 'you', notTypes: ['Land'] })), { amount: 1, random: true, reveal: true, then: [node('cast_among_free', { what: CREATED, amount: 1 })] });
      return [move(it, 'exile'), node('players_do', { players: whoseIs(it), effects: [card] })];
    },
  ],
];

/** A line that says it in the usual words. */
const again = (text: string, line: string) => as(text, () => ({}), line);
export const HAZEL_LINES: OtherWords[] = [
  // Bolshack Dragon.
  [/^While attacking, (?:this creature|~) gets \+1 power for each red card in your graveyard\.$/, (m) => [again('As long as ~ is attacking, it gets +1/+0 for each red card in your graveyard.', m[0]!)]],
  // Gleemox, Can't Quite Recall: rules for building decks.
  [/^(?:(?:This card|~) is banned\.|Forbidden)$/, (m) => [rule({ type: 'deck_rule' }, m[0]!)]],
  // Dairy Cow.
  [/^Grazing type$/, (m) => [rule({ type: 'enters_with_counters', counter: 'milk', amount: { kind: 'count', filter: { controller: 'you', subtypes: ['Forest', 'Plant'] }, times: 5 } }, m[0]!)]],
  // Alberix, the Trade Planet.
  [/^Planet$/, (m) => [triggered(m[0]!, ENTERS, [node('exile_top', { amount: 5, who: YOU })])]],
  // Vuzzle Spaceship.
  [
    /^Spaceship (\d+)$/,
    (m) => [
      rule({ type: 'enters_with_counters', counter: '+1/+1', amount: Number(m[1]) }, m[0]!),
      again('If damage would be dealt to this creature, prevent that damage and remove that many +1/+1 counters from it.', m[0]!),
    ],
  ],
  [
    /^(?:Thrusters|Lasers) \[(\d+)\] → (?:(Flying)|(Whenever .+))$/,
    (m) => [again(`As long as ~ has ${m[1]} or more +1/+1 counters on it, it has ${m[2] ? 'flying' : `"${m[3]}"`}.`, m[0]!)],
  ],
];

/** "• Diving Gear — An artifact enters the battlefield under your control." (The boxes are bullets by now.) */
const OBJECTIVE = /^• ([^—]+) — (?:(An? .+ enters the battlefield under your control)|You (cast .+))\.$/;
/** What is checked off is noted on the card, each objective once. */
const checksOff = (objective: string, of: number, prize: EffectNode[]) => [
  node('note_type', { of: objective }),
  when(amountIs({ kind: 'noted_types', of: SELF }, 'ge', of), [node('may_do', { effects: [node('sacrifice', { what: SELF })], then: prize, mandatory: true })]),
];
export const HAZEL_BLOCKS: BlockWords[] = [
  // Map to Lorthos's Temple: each objective is an ability that triggers.
  [
    /^Whenever you complete one of the following objectives, check it off\. If all three are checked off, sacrifice ~\. If you do, create a ([A-Z][^.]+) token\.$/,
    (m, rows) => {
      const list = rows.map((r) => OBJECTIVE.exec(r));
      if (!list.every((x) => x)) return null;
      return list.map((x) => ({
        text: `Whenever ${x![2] ? x![2].replace(/^A/, 'a') : `you ${x![3]}`}, draw a card.`,
        add: (a) => void Object.assign(a, { effects: checksOff(x![1]!, rows.length, [copyOf([m[1]!])]) }),
      }));
    },
  ],
];

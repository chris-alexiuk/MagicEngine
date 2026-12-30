import type { AmountExpr, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { parseCount } from './amounts.js';
import type { Binder } from './binder.js';
import { parsePlayerRef } from './nouns.js';
import { all, choose, filterOf, num } from './odd.js';
import { LOOKED, node } from './rarer.js';
import { CREATED, effectsOf, move, YOU, type Reader } from './whole.js';

/**
 * Cards and permanents separated into two piles (CR 700.3): somebody picks the first pile (`picked`, the rest being `notPicked`), somebody chooses
 * one of the two, and each pile goes its way. A face-down pile is chosen without knowing what is in it.
 */
const PICKED: Ref = { ref: 'picked' } as Ref;
const EXILED: Ref = { ref: 'exiled_this_way' } as Ref;
const THEY: Ref = { ref: 'chosen_opponent' } as Ref;
const OPPONENT_CHOOSES: EffectNode = { type: 'choose_opponent' } as EffectNode;
/** Those not in the first pile. */
const rest = (those: Ref): Ref => (those.ref === 'all' ? all({ ...those.filter, notPicked: true } as ObjectFilter) : ({ ref: 'among', of: those, filter: { notPicked: true } } as unknown as Ref));
const separate = (those: Ref, by: Ref | null, faceDown = false): EffectNode =>
  choose(those, { ...(by ? { chooser: by } : {}), optional: true, mark: true, text: faceDown ? 'Choose the cards for the face-down pile.' : 'Choose the first pile.' });
/** One of them is chosen, and what happens to that one and the other. */
const either = (those: Ref, by: Ref | null, then: (chosen: Ref, other: Ref) => EffectNode[], more: object = {}): EffectNode =>
  node('choose_one', { ...(by ? { chooser: by } : {}), piles: those, ...more, options: [then(PICKED, rest(those)), then(rest(those), PICKED)] });
const HAND_OR_YARD = (chosen: Ref, other: Ref): EffectNode[] => [move(chosen, 'hand'), move(other, 'graveyard')];
const topOf = (n: number | AmountExpr, reveal: boolean): EffectNode => node('look_at_top', { amount: n, who: YOU, ...(reveal ? { reveal: true } : { quiet: true }) });

export const PILES: Reader[] = [
  // Atris, Fortune's Favor, Sauron's Ransom.
  [
    /^(Target opponent|Choose an opponent\. They) looks? at the top (\w+) cards of your library and separates? them into a face-down pile and a face-up pile\. Put one pile into your hand and the other into your graveyard\.( .+)?$/i,
    (m, b) => {
      const n = num(m[2]!);
      const who = /^target/i.test(m[1]!) ? parsePlayerRef('target opponent', b) : THEY;
      const more = effectsOf(m[3], b);
      if (!n || !who || !more) return null;
      return [...(who === THEY ? [OPPONENT_CHOOSES] : []), topOf(n, false), separate(LOOKED, who, true), either(LOOKED, null, HAND_OR_YARD, { faceDown: 'first' }), ...more];
    },
  ],
  // Curator of Destinies, Riddles in the Dark.
  [
    /^Look at the top (\w+) cards of your library and separate them into a face-down pile and a face-up pile\. An opponent chooses one of (?:those|the) piles\. Put that pile into your hand and the other into your graveyard\.$/i,
    (m) => {
      const n = num(m[1]!);
      return n ? [topOf(n, false), separate(LOOKED, null, true), OPPONENT_CHOOSES, either(LOOKED, THEY, HAND_OR_YARD, { faceDown: 'first' })] : null;
    },
  ],
  // Sphinx of Clear Skies.
  [
    /^Reveal the top X cards of your library, where X is ([^.]+)\. An opponent separates those cards into two piles\. Put one pile into your hand and the other into your graveyard\.$/i,
    (m, b) => {
      const n = parseCount(m[1]!, b);
      return n && [topOf(n, true), OPPONENT_CHOOSES, separate(LOOKED, THEY), either(LOOKED, null, HAND_OR_YARD)];
    },
  ],
  // Truth or Tale.
  [
    /^Reveal the top (\w+) cards of your library and separate them into two piles\. An opponent chooses one of those piles\. Put a card from the chosen pile into your hand, then put all other cards revealed this way on the bottom of your library in any order\.$/i,
    (m) => {
      const n = num(m[1]!);
      const left = { ref: 'among', of: LOOKED, filter: { zone: 'library' } } as unknown as Ref;
      const one = (chosen: Ref): EffectNode[] => [choose(chosen, { amount: 1, text: 'Choose a card to put into your hand.', then: [move(CREATED, 'hand')] })];
      return n ? [topOf(n, true), separate(LOOKED, null), OPPONENT_CHOOSES, either(LOOKED, THEY, one), move(left, 'library', { position: 'bottom', order: 'any' })] : null;
    },
  ],
  // Boneyard Parley.
  [
    /^(Exile up to \w+ target .+?)\. An opponent separates those cards into two piles\. Put all cards from the pile of your choice onto the battlefield under your control and the rest into their owners' graveyards\.$/i,
    (m, b) => {
      const gone = effectsOf(`${m[1]}.`, b);
      const back = (chosen: Ref, other: Ref) => [move(chosen, 'battlefield', { under: 'you' }), move(other, 'graveyard')];
      return gone?.length ? [...gone, OPPONENT_CHOOSES, separate(EXILED, THEY), either(EXILED, null, back)] : null;
    },
  ],
  // Split the Spoils.
  [
    /^(Exile up to \w+ target .+? from your graveyard) and separate them into two piles\. An opponent chooses one of those piles\. Put that pile into your hand and the other into your graveyard\.$/i,
    (m, b) => {
      const gone = effectsOf(`${m[1]}.`, b);
      return gone?.length ? [...gone, separate(EXILED, null), OPPONENT_CHOOSES, either(EXILED, THEY, HAND_OR_YARD)] : null;
    },
  ],
  // Death or Glory.
  [
    /^Separate all (.+? cards) in your graveyard into two piles\. Exile the pile of an opponent's choice and return the other to the battlefield\.$/i,
    (m, b) => {
      const filter = filterOf(`${m[1]} in your graveyard`, b);
      const those = filter && all(filter);
      return those && [separate(those, null), OPPONENT_CHOOSES, either(those, THEY, (chosen, other) => [move(chosen, 'exile'), move(other, 'battlefield')])];
    },
  ],
  // Brilliant Ultimatum.
  [
    /^(Exile the top \w+ cards of your library)\. An opponent separates those cards into two piles\. You may play lands and cast spells from one of those piles\. If you cast a spell this way, you cast it without paying its mana cost\.$/i,
    (m, b) => {
      const gone = effectsOf(`${m[1]}.`, b);
      return gone?.length ? [...gone, OPPONENT_CHOOSES, separate(EXILED, THEY), either(EXILED, null, (chosen) => [node('cast_among_free', { what: chosen, lands: true })])] : null;
    },
  ],
  // Hostile Negotiations.
  [
    /^Exile the top (\w+) cards of your library in a face-down pile, then exile the top \1 cards of your library in another face-down pile\. Look at the cards in each pile, then turn a pile of your choice face up\. An opponent chooses one of those piles\. Put that pile into your hand and the other into your graveyard\.( .+)?$/i,
    (m, b) => {
      const n = num(m[1]!);
      const more = effectsOf(m[2], b);
      const pile = node('exile_top', { amount: n!, who: YOU, faceDown: true, lookAt: true });
      const open = (down: string): EffectNode[] => [either(EXILED, THEY, HAND_OR_YARD, { faceDown: down })];
      // (The first three are marked as a pile before the others join them.)
      return n && more ? [pile, choose(EXILED, { amount: n, mark: true }), pile, OPPONENT_CHOOSES, node('choose_one', { piles: EXILED, options: [open('second'), open('first')] }), ...more] : null;
    },
  ],
];

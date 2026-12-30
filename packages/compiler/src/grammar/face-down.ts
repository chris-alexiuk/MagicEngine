import type { AbilityNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { Binder, type GrammarEnv } from './binder.js';
import { parseFilter, parseObjectRef } from './nouns.js';
import { CHOSEN, effectsOf, type Reader } from './whole.js';

/**
 * Face-down permanents (CR 708): turning them face up by an effect, and looking at them. And which player or planeswalker an attacking creature
 * is attacking, chosen again (CR 508.7).
 */
const up = (what: Ref, more: object = {}): EffectNode => ({ type: 'turn_face_up', what, ...more }) as EffectNode;
const look = (what: Ref, more: object = {}): EffectNode => ({ type: 'look_face_down', what, ...more }) as EffectNode;
const reselect = (what: Ref, more: object = {}): EffectNode => ({ type: 'reselect_attack', what, ...more }) as EffectNode;
const may = (yes: unknown, effects: EffectNode[]): EffectNode[] => (yes ? [{ type: 'may', effects } as EffectNode] : effects);
/** "target face-down creature", "that creature", "it". */
const one = (words: string, b: Binder): Ref | null => {
  const r = parseObjectRef(words, b);
  return r && !r.plural ? r.ref : null;
};
/** "a creature you control": one of those that are face down. */
const chosen = (words: string, b: Binder): ObjectFilter | null => {
  const pf = parseFilter(words, b);
  return pf && !pf.plural && !pf.filter.zone ? { ...pf.filter, faceDown: true } : null;
};

export const FACE_DOWN: Reader[] = [
  // Ugin's Mastery, Zimone, Bustle: "You may turn a face-down creature you control face up."
  [
    /^(You may t|T)urn (an? [^.]+?) face up\.$/,
    (m, b) => {
      const filter = chosen(m[2]!, b);
      return filter && may(m[1] !== 'T', [{ type: 'choose_object', filter }, up(CHOSEN)]);
    },
  ],
  // Ixidor, Break Open, Skirk Alarmist; Showstopping Surprise: "Turn it face up if it's face down."
  [
    /^(You may t|T)urn (target [^.]+?|it|that (?:creature|permanent)) face up(?: if it's face down)?\.$/,
    (m, b) => {
      const what = one(m[2]!, b);
      if (what) b.it = { ...what };
      return what && may(m[1] !== 'T', [up(what)]);
    },
  ],
  // Staff Room: "Turn that creature face up or put a +1/+1 counter on it."
  [
    /^Turn (that creature|it) face up or ([^.]+)\.$/,
    (m, b) => {
      const what = one(m[1]!, b);
      const other = what && effectsOf(`${m[2]}.`, b);
      return other?.length ? [{ type: 'choose_one', labels: ['turn it face up', m[2]!], options: [[up(what!)], other] }] : null;
    },
  ],
  // Hauntwoods Shrieker (CR 701.20a: revealed to everyone).
  [
    /^Reveal (target face-down (?:permanent|creature)[^.]*)\. If it's an? (creature|permanent) card, you may turn it face up\.$/,
    (m, b) => {
      const what = one(m[1]!, b);
      return what && [look(what, { reveal: true }), ...may(true, [up(what, m[2] === 'creature' ? { filter: { types: ['Creature'] } } : {})])];
    },
  ],
  // Aven Soulgazer, Smoke Teller.
  [
    /^Look at (target face-down [^.]+)\.$/,
    (m, b) => {
      const what = one(m[1]!, b);
      return what && [look(what)];
    },
  ],
  // Revealing Wind.
  [
    /^(?:You may l|L)ook at (?:each|all|any) (face-down [^.]+?)( that's attacking or blocking)?\.$/,
    (m, b) => {
      const pf = parseFilter(m[1]!, b);
      return pf && !pf.filter.zone ? [look({ ref: 'all', filter: { ...pf.filter, ...(m[2] ? { combat: 'attacking_or_blocking' } : {}) } } as Ref)] : null;
    },
  ],
  // Lumbering Laundry.
  [
    /^Until end of turn, you may look at (face-down [^.]+?) any time\.$/,
    (m, b) => {
      const pf = parseFilter(m[1]!, b);
      return pf?.plural ? [{ type: 'player_effect', who: { ref: 'you' }, rule: 'look_face_down', filter: pf.filter, until: 'eot' } as unknown as EffectNode] : null;
    },
  ],
  // Portal Mage, Misleading Signpost, Windshaper Planetar.
  [
    /^(You may r|R)eselect which player(?: or (?:permanent|planeswalker))? (target attacking creature|that creature|this creature|it|~) is attacking\.$/,
    (m, b) => {
      const what = one(m[2]!, b);
      return what && may(m[1] !== 'R', [reselect(what, / or /.test(m[0]!) ? {} : { playersOnly: true })]);
    },
  ],
  // Tuvok.
  [
    /^Choose (up to \w+ target [^.]+?creatures)\. For each of them, you may reselect which player or permanent that creature is attacking\.$/,
    (m, b) => {
      const all = parseObjectRef(m[1]!, b);
      return all && [{ type: 'for_each', objects: all.ref, effects: may(true, [reselect({ ref: 'affected' })]) } as unknown as EffectNode];
    },
  ],
];

/** Found Footage, Keeper of the Lens; Lens of Clarity, which says two things in one line. */
export function faceDownLine(text: string, env: GrammarEnv): AbilityNode[] | null {
  const m = /^You may look at (the top card of your library and at )?(face-down [^.]+?) any time\.$/.exec(text);
  const pf = m && parseFilter(m[2]!, new Binder(env));
  if (!pf?.plural || pf.filter.zone) return null;
  const rule = (x: object) => ({ kind: 'static', text: '', effect: { type: 'player_rule', who: 'you', ...x } }) as unknown as AbilityNode;
  return [...(m![1] ? [rule({ rule: 'look_at_top' })] : []), rule({ rule: 'look_face_down', filter: pf.filter })];
}

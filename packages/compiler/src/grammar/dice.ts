import type { AbilityNode, AmountExpr, ConditionNode, Ref, TriggerNode } from '@mtg/schema';
import { parseCount } from './amounts.js';
import type { Binder } from './binder.js';
import { parseEffectText } from './effects.js';
import type { Reader } from './whole.js';
import { parseAmount } from './words.js';

/** Dice (CR 706): how many are rolled and what is added, which result is meant, and what a result sets off. */

const RESULT = { kind: 'die_result' } as AmountExpr;
const NUMBER: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5 };

export const DICE: Reader[] = [
  // Arcane Endeavor: "Roll two d8 and choose one result."; Diviner's Portent: "Roll a d20 and add the number of cards in your hand.";
  // Luck Bobblehead: "Roll X six-sided dice, where X is the number of Bobbleheads you control."
  [
    /^Roll (an?|one|two|three|four|five|X) (?:d(\d+)|(six|eight|ten|twelve|twenty)-sided (?:die|dice))(?:, where X is ([^.]+?))?(?:( and choose one result)| and add ([^.]+?))?\.$/,
    (m, b) => {
      const sides = m[2] ? Number(m[2]) : { six: 6, eight: 8, ten: 10, twelve: 12, twenty: 20 }[m[3]!]!;
      const x = m[4] ? parseCount(m[4], b) : null;
      const count = m[1] === 'X' ? (x ?? (b.xAllowed ? 'X' : null)) : NUMBER[m[1]!]!;
      const plus = m[6] ? parseCount(m[6], b) : null;
      if (!count || (m[4] && !x) || (m[6] && !plus) || (m[5] && m[1] !== 'two')) return null;
      return [{ type: 'roll_die', sides, ...(count !== 1 ? { count } : {}), ...(m[5] ? { choose: true } : {}), ...(plus ? { plus } : {}) }];
    },
  ],
  // Wild Endeavor: "Search your library for a number of basic land cards equal to the other result, put them …"
  [
    /^Search your library for a number of ([^,.]+? cards) equal to ([^,.]+), (put them [^.]+)\.$/,
    (m, b) => parseEffectText(`Search your library for up to X ${m[1]}, where X is ${m[2]}, ${m[3]}.`, b),
  ],
];

/** "that result", "the other result", "the total of those results". */
export function dieAmount(t: string): AmountExpr | null {
  if (t === 'that result' || t === 'the total of those results' || t === 'the total of the results') return RESULT;
  if (t === 'the other result') return { kind: 'die_result', other: true } as unknown as AmountExpr;
  return null;
}
/** "for each even result", "for each different result". */
export function eachResult(t: string): AmountExpr | null {
  const m = /^(even|odd|different) result$/.exec(t);
  return m ? ({ kind: 'die_result', each: m[1] } as unknown as AmountExpr) : null;
}

/** "you rolled 6 or higher", "the roll was 4 or higher", "the result is equal to or less than the number of Robots you control". */
export function dieCondition(t: string, b: Binder): ConditionNode | null {
  const times = /^you rolled (\d+) exactly (\w+) times$/.exec(t);
  if (times) {
    const n = parseAmount(times[2]!);
    return typeof n === 'number' ? ({ type: 'amount', amount: { kind: 'die_result', each: Number(times[1]) }, op: 'eq', n } as unknown as ConditionNode) : null;
  }
  // Farideh: "if any of those results was 10 or higher".
  const any = /^any of those results was (\d+) or higher$/.exec(t);
  if (any) return { type: 'amount', amount: { kind: 'die_result', each: 'highest' }, op: 'ge', n: Number(any[1]) } as unknown as ConditionNode;
  const m = /^(?:you rolled|the roll was) (?:a )?(\d+)(?: or (higher|lower))?$/.exec(t);
  if (m) return { type: 'amount', amount: RESULT, op: m[2] ? (m[2] === 'higher' ? 'ge' : 'le') : 'eq', n: Number(m[1]) } as ConditionNode;
  const than = /^the result is (equal to or less than|less than or equal to|greater than or equal to|equal to or greater than|less than|greater than|equal to) (.+)$/.exec(t);
  const n = than && !/^\d+$/.test(than[2]!) ? parseCount(than[2]!, b) : null;
  if (!than || !n) return null;
  const op = /equal to or less|less than or equal/.test(than[1]!) ? 'le' : /or greater|greater than or/.test(than[1]!) ? 'ge' : than[1] === 'less than' ? 'lt' : than[1] === 'greater than' ? 'gt' : 'eq';
  return { type: 'amount', amount: RESULT, op, n } as unknown as ConditionNode;
}

/** "Whenever you roll a 4 or higher", "… a natural 20", "… a die's highest natural result". */
export function dieTrigger(t: string): { trigger: TriggerNode; it: Ref | null; player: Ref } | null {
  const m = /^you roll (?:a|an) (\d+)(?: or (higher|lower|(\d+)))?$/.exec(t);
  const natural = t === "you roll a die's highest natural result" ? 'highest' : Number(/^you roll a natural (\d+)$/.exec(t)?.[1]);
  if (!m && !natural) return null;
  const n = Number(m?.[1]);
  const which = natural ? { natural } : { min: m![2] === 'lower' ? 1 : n, ...(m![2] === 'higher' ? {} : { max: m![3] ? Number(m![3]) : n }) };
  return { trigger: { type: 'die_rolled', who: 'you', ...which } as unknown as TriggerNode, it: null, player: { ref: 'trigger_player' } };
}

/** Barbarian Class: "If you would roll one or more dice, instead roll that many dice plus one and ignore the lowest roll." */
export const diceLine = (): AbilityNode[] => [{ kind: 'static', text: '', effect: { type: 'player_rule', who: 'you', rule: 'extra_die' } } as unknown as AbilityNode];

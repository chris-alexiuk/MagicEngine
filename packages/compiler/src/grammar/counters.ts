import type { AbilityNode, AmountExpr, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { Binder, type GrammarEnv } from './binder.js';
import { parseCount, parseForEach } from './amounts.js';
import { parseFilter } from './nouns.js';
import type { Reader } from './whole.js';
import { cap } from './whole.js';
import { parseEffectText } from './effects.js';
import { parseAmount } from './words.js';

/** Counters (CR 122): how many something gets, enters with or had, and what depends on it. */

export const COUNTERS: Reader[] = [
  // Suspend: "Exile target creature and put two time counters on it. If it doesn't have suspend, it gains suspend."; Doom's Time Platform:
  // "exile target nonland card from your graveyard with two time counters on it. …" (CR 702.62b)
  [
    /^([Ee]xile .+?)(?: with| and put) (an?|two|three|four|five|X) time counters? on (?:it|them)(?:\.|, and| and) (?:[Ii]f (?:it|that (?:card|spell)|the card) doesn't have suspend, )?it gains suspend\.$/,
    (m, b) => {
      const n = parseAmount(m[2]!);
      const effects = n === null || (n === 'X' && !b.xAllowed) ? null : parseEffectText(`${m[1]}.`, b);
      const last = effects?.[effects.length - 1] as (EffectNode & { counters?: Record<string, AmountExpr>; gainSuspend?: true }) | undefined;
      if (last?.type !== 'move' || last.to !== 'exile' || last.counters) return null;
      last.counters = { time: n as AmountExpr };
      last.gainSuspend = true;
      return effects!;
    },
  ],
  // Grave Endeavor: "Return a creature card from your graveyard to the battlefield with a number of +1/+1 counters on it equal to that
  // result."; Vision Quest: "… with X additional +1/+1 counters on it." — read with one, and then that many.
  [
    /^(.+ (?:to|onto) the battlefield(?: tapped)?(?: under [^.]+? control)?) with (?:(X)|a number of) (additional )?(\S+) counters on (it|them)(?: equal to ([^.]+))?\.$/,
    (m, b) => {
      if (Boolean(m[2]) === Boolean(m[6]) || (m[2] && !b.xAllowed)) return null;
      const amount = (m[2] ? 'X' : parseCount(m[6]!, b)) as AmountExpr | null;
      const effects = amount && parseEffectText(cap(`${m[1]} with an additional ${m[4]} counter on ${m[5]}.`), b);
      const last = effects?.[effects.length - 1] as (EffectNode & { counters?: Record<string, AmountExpr> }) | undefined;
      if (!last?.counters || (last.counters[m[4]!] as unknown) !== 1) return null;
      last.counters = { [m[4]!]: amount! };
      return effects!;
    },
  ],
];

/** Mana that was spent to cast the entering permanent: "for each mana from an artifact source spent to cast it". */
const manaFrom = (t: string): AmountExpr | null => {
  const m = /^mana from (?:an? )?(artifact|creature|land|enchantment)?(?: source)?(Treasure)? spent to cast (?:it|them)$/.exec(t);
  return m && (m[1] || m[2]) ? ({ kind: 'mana_from', of: { ref: 'affected' } as Ref, filter: m[2] ? { subtypes: [m[2]] } : { types: [cap(m[1]!)] } } as AmountExpr) : null;
};

/**
 * What else a permanent enters with (CR 614.1c), and how many: Coin of Mastery, "Each creature you control enters with an additional
 * +1/+1 counter on it for each mana from an artifact source spent to cast it."; Thunderous Velocipede, "… if its mana value is 4 or less.
 * Otherwise, it enters with three additional +1/+1 counters on it."; Zefram Cochrane, "Spacecraft you control enter with two additional …"
 */
export function countersLine(line: string, env: GrammarEnv): AbilityNode[] | null {
  const m = /^(?:Each )?(other )?(.+?) enters? with (an|two|three) additional (\S+) counters? on (?:it|them)(?: for each ([^,.]+)| if its mana value is (\d+) or less\. Otherwise, it enters with (two|three|four) additional \4 counters on it)?\.$/i.exec(line);
  if (!m || /[~"]/.test(m[2]!)) return null;
  const b = new Binder(env);
  const words = m[2]!.replace(/^(\w+) and (\w+)(?= )/, '$1 or $2').replace(/^[A-Z](?=[a-z]* )/, (x) => (/^(?:Creatures?|Nontoken|Permanents?|Artifacts?|Lands?) /.test(m[2]!) ? x.toLowerCase() : x));
  // Venser: "that wasn't cast from your hand".
  const notHand = / that wasn't cast from your hand$/.test(words);
  const pf = parseFilter(words.replace(/ that wasn't cast from your hand$/, ''), b);
  const n = parseAmount(m[3] === 'an' ? 'one' : m[3]!);
  if (!pf || pf.filter.zone || typeof n !== 'number' || notHand) return null;
  const already = /^(.+?)s? you already control$/.exec(m[5] ?? '');
  const each = m[5] ? (manaFrom(m[5]) ?? (already ? parseForEach(m[5].replace(' already', ''), b) : parseForEach(m[5], b))) : null;
  if (m[5] && (!each || n !== 1)) return null;
  const make = (filter: ObjectFilter, amount: unknown): AbilityNode =>
    ({ kind: 'static', text: '', effect: { type: 'enter_counters_others', filter: { ...pf.filter, ...filter, ...(m[1] ? { other: true } : {}) }, counter: m[4]!, amount, ...(already ? { notEntering: true } : {}) } }) as unknown as AbilityNode;
  if (!m[6]) return [make({}, each ?? n)];
  const more = parseAmount(m[7]!);
  return [make({ manaValue: { op: 'le', n: Number(m[6]) } }, n), make({ manaValue: { op: 'gt', n: Number(m[6]) } }, more)];
}

/** What a condition counted, in the words of an amount: Reyhan, "if it had one or more +1/+1 counters on it, you may put that many …". */
const COUNTED: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^it had (?:counters|(?:an?|one or more|two or more|three or more) (?:(\S+) )?counters?) on it$/, (m) => `the number of ${m[1] ? `${m[1]} ` : ''}counters it had on it`],
  [/^you gained life this turn$/, () => 'the amount of life you gained this turn'],
  [/^you lost life this turn$/, () => 'the amount of life you lost this turn'],
  [/^one or more (creatures|other creatures|nontoken creatures) died this turn$/, (m) => `the number of ${m[1]} that died this turn`],
];

/** "When …, if [so many], … that many …": the same with X, and what X is. */
export function thatManyLine(line: string): string[] | null {
  const m = /^((?:At|When|Whenever) [^"]+?, if )([^,"]+)(, )([^"]+)$/.exec(line);
  if (!m || !/\bthat (?:many|much|number of)\b/.test(m[4]!)) return null;
  for (const [re, words] of COUNTED) {
    const c = re.exec(m[2]!);
    if (!c) continue;
    const said = m[4]!.replace(/\bhalf that many\b/g, 'half X').replace(/\bthat (?:many|much|number of)\b/g, 'X');
    const end = said.indexOf('.');
    return [`${m[1]}${m[2]}${m[3]}${said.slice(0, end)}, where X is ${words(c)}${said.slice(end)}`];
  }
  return null;
}

import type { EffectNode } from '@mtg/schema';
import type { Binder } from './binder.js';
import { parseCondition } from './conditions.js';
import { effectsOf, noteCards, type Reader } from './whole.js';

/**
 * "…, repeat this process" (CR 608.2c): the instructions up to there, done again from the start where the text says so — after a
 * condition, if a player did something, as a player chooses, once more, or for something else. The engine runs them as one `process_steps`
 * with a `repeat_process` in the place where the words stand; "this way" in them is this time round.
 */

/** What the words are read as, to find their place among the effects: something no card says. */
export const SAID = 'you get {E}{E}{E}{E}{E}{E}{E}{E}{E}';
const isMark = (e: EffectNode): boolean => e.type === 'get_counters' && e.counter === 'energy' && e.amount === 9;

/** The effects with the mark replaced; none unless it stands in one place. */
export function placed(effects: EffectNode[], ...by: EffectNode[]): EffectNode[] | null {
  let found = 0;
  const go = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.flatMap((x) => (x && typeof x === 'object' && isMark(x as EffectNode) ? (found++, by) : [go(x)]));
    if (!v || typeof v !== 'object') return v;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, go(x)]));
  };
  const out = go(effects) as EffectNode[];
  return found === 1 ? out : null;
}
function process(text: string, b: Binder, once: boolean): EffectNode[] | null {
  if (b.begun) return null;
  const effects = effectsOf(text, b);
  const steps = effects && placed(effects, { type: 'repeat_process', ...(once ? { once: true } : {}) });
  return steps && [{ type: 'process_steps', effects: steps }];
}
const KEYWORDS = 'flying|first strike|double strike|deathtouch|hexproof|indestructible|lifelink|menace|reach|trample|vigilance|haste';

export const REPEATS: Reader[] = [
  // Primal Surge: "If it's a permanent card, you may put it onto the battlefield. If you do, …": all of it only if it is.
  [
    /^(.+\.) (If [^,.]+), (you may [^.]+\. If you do, [^.]+\.)$/s,
    (m, b) => {
      const first = effectsOf(m[1], b);
      if (first) noteCards(first, b);
      const cond = first && parseCondition(m[2]!.slice(3), b);
      // (What is repeated is all of it, not this last part.)
      b.begun = true;
      const then = cond && effectsOf(m[3], b);
      return then && then.length === 1 ? [...first!, { type: 'if', cond, effects: then }] : null;
    },
  ],
  // Grindstone: "… If two cards that share a color were milled this way, repeat this process."; Grist: "…, put a loyalty counter on ~ and
  // repeat this process."; Primal Surge: "If you do, repeat this process."; Zimone and Dina: "… once".
  [
    /^(.+?(?:\.|, then) )(?:Then )?([Ii]f [^.]+?)(,| and| and then) repeat this process( once)?\.(?: (.+))?$/s,
    (m, b) => {
      if (/repeat this process/.test(m[1]!)) return null;
      const steps = process(`${m[1]}${m[2]}${m[3] === ',' ? ',' : ' and'} ${SAID}.`, b, Boolean(m[4]));
      const rest = steps && effectsOf(m[5], b);
      return rest && [...steps!, ...rest];
    },
  ],
  // Remorseless Punishment: "Repeat this process once."
  [/^(.+\.) (?:Then r|R)epeat this process once\.$/s, (m, b) => process(`${m[1]} ${SAID[0]!.toUpperCase()}${SAID.slice(1)}.`, b, true)],
  // Forbidden Ritual: "You may repeat this process any number of times."
  [
    /^(.+\.) You may repeat this process any number of times\.$/s,
    (m, b) => {
      const once = b.begun ? null : effectsOf(m[1], b);
      return once && [{ type: 'process_steps', effects: [...once, { type: 'may', effects: [{ type: 'repeat_process' }] }] }];
    },
  ],
  // Invoke Despair: "Then repeat this process for an enchantment and a planeswalker."; Kathril: "Repeat this process for first strike, …".
  [
    /^(.+\.) (?:Then r|R)epeat this process for ([^.]+)\.(?: (.+))?$/s,
    (m, b) => {
      const items = m[2]!.split(/,? and (?=(?:an? )?[a-z ]+$)|, /).map((x) => x.replace(/^an? /, ''));
      const word = new RegExp(`\\b(${items.every((x) => new RegExp(`^(?:${KEYWORDS})$`).test(x)) ? KEYWORDS : 'artifact|creature|enchantment|land|planeswalker'})\\b`, 'g');
      const said = new Set(m[1]!.match(word) ?? []);
      if (b.begun || said.size !== 1 || !items.every((x) => new RegExp(`^(?:${word.source})$`).test(x))) return null;
      const out: EffectNode[] = [];
      let after = b;
      for (const x of [[...said][0]!, ...items]) {
        const text = m[1]!.replace(new RegExp(`\\ban? (?=${[...said][0]}\\b)`, 'g'), /^[aeiou]/.test(x) ? 'an ' : 'a ').replace(word, x);
        const c = b.clone();
        const one = effectsOf(text, c);
        // (The same target each time.)
        if (!one || (out.length && c.targets.length !== after.targets.length)) return null;
        after = c;
        out.push(...one);
      }
      b.targets = after.targets;
      const rest = effectsOf(m[3], b);
      return rest && [...out, ...rest];
    },
  ],
];

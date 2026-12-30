import type { ConditionNode, EffectNode, Ref, TargetSpec } from '@mtg/schema';
import type { Binder } from './binder.js';
import { parseCondition } from './conditions.js';
import { nextLoss } from './instead-of.js';
import { cap, cards, effectsOf, type Reader } from './whole.js';

/**
 * "…. If [condition], [something else] instead." (CR 608.2c): the text as it reads when that isn't so, and as it reads when it is, with the
 * new words in the place of the ones they stand for. Both are read whole; what they have in common is done either way.
 */

/** Between an instruction and the paragraph that changes it ("Threshold — If …, instead …"), where the rest of that paragraph goes with it. */
export const PARAGRAPH = '¶';

export interface TwoWays {
  /** The condition's words, and the text up to the instruction replaced (what they are about). */
  cond: string;
  upTo: string;
  plain: string;
  /** As it reads when the condition holds: the first of these that can be read. */
  changed: string[];
  /** Whether it is in a paragraph of its own: in place of the whole one before. */
  joined: boolean;
  /** … or the replaced instruction's own damage, twice over. */
  twice?: boolean;
}
const sentencesOf = (text: string): string[] => text.trim().split(/(?<=\.) +/);

/** "target nonblack creature", "up to two target creature cards from your graveyard": the first target an instruction names. */
const targetIn = (s: string): string | null =>
  /\b((?:up to \w+ |another |any number of |one or two )?(?:other )?target (?:[a-z][\w-]*,? (?:or |and )?)*?(?:player|opponent|creature|permanent|spell|artifact|enchantment|land|planeswalker|creature or planeswalker|creature or player)s?(?: cards?)?(?: (?:you control|you don't control|an opponent controls|with [^.,]+? or (?:less|greater)|from [a-z' ]+? graveyards?))*)(?=[ ,.']|$)/i.exec(s)?.[1] ??
  /\b(any (?:other )?target|any number of targets)\b/.exec(s)?.[1] ??
  // Sundering Stroke
  (/\bamong one, two, or three targets$/.test(s.replace(/\.$/, '')) ? 'up to three targets' : null) ??
  null;

/** The new words with the thing they go on about ("that creature", "those tokens") named in full, as the instruction they replace named it. */
function inFull(does: string, base: string): string[] {
  const out: string[] = [];
  const tokens = /\b(\w+) of those (?:tokens|creatures)\b/.exec(does);
  const made = tokens && /\bcreate (\w+) ([^.]+?) tokens?((?: with [^.,]+| named [^.,]+)?)(?=$|[.,]| and )/i.exec(base);
  if (made) {
    const now = does.replace(tokens![0], `${tokens![1]} ${made[2]} tokens${made[3]}`);
    return [now, now.replace(/^you /, '')];
  }
  // Gideon's Triumph: "sacrifices two of those creatures of their choice".
  const choice = /\b(two|three) of those (\w+)s of their choice$/.exec(does);
  if (choice && base.includes(` a ${choice[2]} of their choice`)) return [base.replace(` a ${choice[2]} of their choice`, ` ${choice[1]} ${choice[2]}s of their choice`).replace(/\.$/, '')];
  const target = targetIn(base);
  // (One that aims at something itself says all of it.)
  if (target && !targetIn(does)) {
    const back = /\b(?:that (?:creature or planeswalker|permanent or player|creature|permanent|player|spell|artifact|enchantment|land|planeswalker)|(?:each of )?those (?:creatures|permanents and\/or players|permanents|targets)|(?<=\b(?:on|to|destroy|exile|counter|return|tap|untap) )(?:it|them))\b/i;
    if (back.test(does)) out.push(does.replace(back, (w) => (/^each of /i.test(w) ? `each of ${target}` : target)));
    // "it deals 4 damage instead": to what the spell was dealing it to.
    const more = /^(?:it|~) deals ([^.]+?) damage$/.exec(does);
    if (more) out.push(base.replace(/\bdeals [^.]+? damage\b/, `deals ${more[1]} damage`).replace(/\.$/, ''));
    if (out.length || /\b(?:that|those|it|them)\b/.test(does)) return out.map((x) => x.replace(/^it deals /, '~ deals '));
  }
  return [does.replace(/^it deals /, '~ deals '), ...(/^only /.test(does) ? [does.slice(5)] : [])];
}
/** "… up to two creature cards … instead of one": the same instruction, for more. */
function forMore(does: string, before: string): string | null {
  // Follow the Lumarets: "reveal a creature or land card …" / "you may instead reveal two creature and/or land cards …".
  const both = /^you may reveal (two|three) (\w+) and\/or (\w+) cards from among them\b/.exec(does);
  if (both) return before.includes(`reveal a ${both[2]} or ${both[3]} card from among them and put it into`) ? before.replace(`reveal a ${both[2]} or ${both[3]} card from among them and put it into`, `reveal up to ${both[1]} ${both[2]} and/or ${both[3]} cards from among them and put them into`) : null;
  const m = /\b(?:up to )?(two|three) ([^.]*?cards)\b(.*) instead of (one|two)$/.exec(does);
  if (!m) return null;
  const one = m[2]!.replace(/s$/, '');
  const was = m[4] === 'one' ? new RegExp(`\\ban? ${one}\\b`, 'i') : new RegExp(`\\bup to two ${m[2]}\\b`, 'i');
  if (!was.test(before)) return null;
  return before.replace(was, `up to ${m[1]} ${m[2]}`).replace(/\band put it (into|onto)\b/, 'and put them $1');
}
/** "put it onto the battlefield instead of putting it into your hand": the same instruction, to somewhere else. */
function elsewhere(does: string, before: string): string | null {
  const m = /^(you may )?put (?:it|them|that card|those cards) (.+?) instead of putting (it|them) (.+)$/.exec(does);
  if (!m) return null;
  const was = `put ${m[3]} ${m[4]}`;
  if (before.split(was).length !== 2) return null;
  return before.replace(was, m[1] ? `put ${m[3]} ${m[4]} or ${m[2]}` : `put ${m[3]} ${m[2]}`);
}

/** The two texts, if this is one of these. */
export function twoWays(text: string): TwoWays | null {
  const joined = text.includes(` ${PARAGRAPH} `);
  const all = sentencesOf(text.replace(` ${PARAGRAPH} `, ' '));
  const k = all.findIndex((s, i) => i > 0 && /\binstead\b/.test(s) && !/^If [^,]* would /.test(s));
  if (k < 0 || all.some((s, i) => i !== k && /\binstead\b/.test(s))) return null;
  const s = all[k]!.replace(/\.$/, '').replace(/^Then /, '');
  const m =
    /^[Ii]f ([^,]+), instead (.+)$/.exec(s) ?? /^[Ii]f ([^,]+), (you may) instead (.+)$/.exec(s)?.map((x, i, l) => (i === 2 ? `${l[2]} ${l[3]}` : x)) ?? /^[Ii]f ([^,]+), (.+) instead$/.exec(s) ?? /^[Ii]f ([^,]+), (.+ instead of .+)$/.exec(s) ??
    /^(.+) instead if (.+)$/.exec(s)?.map((x, i, l) => (i === 1 ? l[2]! : i === 2 ? l[1]! : x)) ?? /^(.+ instead of .+) if (.+)$/.exec(s)?.map((x, i, l) => (i === 1 ? l[2]! : i === 2 ? l[1]! : x));
  if (!m) return null;
  const [, cond, words] = m as [string, string, string];
  const [before, base, after] = [all.slice(0, k - 1), all[k - 1]!, all.slice(k + 1)];
  // Lukka: "You may discard a card. If you do, draw a card. If …, draw two cards instead." — those as well only if you do.
  const onlyIf = /^(?:If|When) you do, /.exec(base)?.[0].toLowerCase() ?? '';
  const does = words.replace(/^([A-Z])(?=[a-z])/, (c) => c.toLowerCase());
  const upTo = all.slice(0, k).join(' ');
  const whole = (x: string): string => [x, ...after].join(' ');
  const under = (x: string): string => (x.toLowerCase().startsWith(onlyIf) ? x : onlyIf + x);
  const same = forMore(does, upTo) ?? elsewhere(does, upTo);
  if (same) return { cond, upTo, joined, plain: whole(upTo), changed: [whole(same)] };
  if (/ instead of /.test(words)) return null;
  const twice = /^(?:it|~|that creature) deals (?:twice that much|double that) damage(?: to \w+)?$/.test(does);
  // A paragraph of its own that says it all again ("instead destroy all creatures, then …") is in place of the whole one before.
  if (joined && k > 1 && !/, instead /.test(s)) return null;
  const first = joined ? [] : before;
  return {
    cond,
    upTo,
    joined,
    plain: joined ? upTo : whole(upTo),
    changed: twice ? [] : inFull(does, joined ? upTo : base).map((x) => whole([...first, `${cap(under(x))}.`].join(' '))),
    ...(twice ? { twice } : {}),
  };
}

const plainly = (l: readonly TargetSpec[]): string => JSON.stringify(l.map(({ text: _t, min: _m, ...x }: TargetSpec & { min?: number }) => x));
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The one time these deal damage, twice over if that is so. */
function twiceIf(cond: ConditionNode, effects: EffectNode[]): EffectNode[] | null {
  let found = 0;
  const go = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(go);
    if (!v || typeof v !== 'object') return v;
    const e = v as EffectNode & { amount?: unknown };
    if (e.type !== 'deal_damage') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, ['token', 'keywords'].includes(k) ? x : go(x)]));
    const a = e.amount as number | string | { times?: number };
    const amount = typeof a === 'number' ? a * 2 : a === 'X' ? { kind: 'x', times: 2 } : a && typeof a === 'object' && a.times === undefined ? { ...a, times: 2 } : null;
    found += amount === null || e.divided ? 9 : 1;
    return { type: 'if', cond, effects: [{ ...e, amount }], else: [e] };
  };
  const out = go(effects) as EffectNode[];
  return found === 1 ? out : null;
}

/**
 * One list of instructions for both: what comes before and after the difference is done either way. Only the first `before` are done before the condition
 * is looked at: a replaced instruction that starts the same as the new one hasn't begun by then (Kirtar's Wrath: not after the creatures died).
 */
export function either(cond: ConditionNode, yes: EffectNode[], no: EffectNode[], before = Infinity): EffectNode[] {
  let i = 0;
  while (i < before && i < yes.length && i < no.length && same(yes[i], no[i])) i++;
  let j = 0;
  while (j < yes.length - i && j < no.length - i && same(yes[yes.length - 1 - j], no[no.length - 1 - j])) j++;
  const [then, otherwise] = [yes.slice(i, yes.length - j), no.slice(i, no.length - j)];
  // "If you do, draw a card": what differs is under that, and the condition is looked at by then.
  const [a, b] = [then[0], otherwise[0]] as (EffectNode & { then?: EffectNode[] })[];
  if (then.length === 1 && otherwise.length === 1 && a!.type === 'may_do' && Array.isArray(a!.then) && Array.isArray(b?.then) && same({ ...a, then: 0 }, { ...b, then: 0 }))
    return [...yes.slice(0, i), { ...a!, then: either(cond, a!.then, b.then, 0) } as EffectNode, ...yes.slice(yes.length - j)];
  return [...yes.slice(0, i), { type: 'if', cond, effects: then, ...(otherwise.length ? { else: otherwise } : {}) } as EffectNode, ...yes.slice(yes.length - j)];
}

/** What does the things "this way" is said of. */
const DOES: Record<string, RegExp> = { discarded: /"type":"discard/, sacrificed: /"type":"sacrifice/, milled: /"type":"mill"/, destroyed: /"type":"destroy"/, exiled: /"type":"exile|"to":"exile"/ };
/** "If a creature card was discarded this way" can't be asked before the discard. */
const tooSoon = (effects: EffectNode[]): boolean =>
  effects.some((e, i) => {
    if (e.type !== 'if') return false;
    const [asked, does] = [JSON.stringify(e.cond), JSON.stringify([e.effects, e.else ?? []])];
    const how = Object.keys(DOES).find((h) => asked.includes(`${h}_this_way`) || (asked.includes('this_way') && asked.includes(`"how":"${h}"`)));
    return Boolean(how && DOES[how]!.test(does) && !DOES[how]!.test(JSON.stringify(effects.slice(0, i))));
  });

const COUNTED: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5 };
export const INSTEAD: Reader[] = [
  [/^The next time you would lose the game this turn, instead .+\.$/, (m, b) => nextLoss(m[0]!, b.env)],
  // Feather: "exile that card instead of putting it into your graveyard as it resolves. If you do, return it to your hand at the beginning of the next
  // end step."; Goliath Daydreamer: "… with a dream counter on it"; Soulfire Grand Master: "put that card into your hand …" (CR 608.2n).
  [
    /^(?:Exile (?:that card|that spell)(?: with (\w+) (\S+) counters? on it)? instead of putting it|(Put that card into your hand) instead of) into (?:your|its owner's) graveyard as it resolves\.(?: If you do, (.+\.))?( Then if the exiled card doesn't have suspend, it gains suspend\.)?$/s,
    (m, b) => {
      if (b.it?.ref !== 'trigger_object') return null;
      const n = m[1] ? COUNTED[m[1]] : undefined;
      if (m[1] && !n) return null;
      const c = b.clone();
      const then = !m[4] ? [] : /^it becomes plotted\.$/.test(m[4]) ? [{ type: 'becomes_plotted', what: b.it }] : effectsOf(cap(m[4]), c);
      if (!then || c.targets.length !== b.targets.length) return null;
      return [{ type: 'resolves_elsewhere', what: b.it, to: m[3] ? 'hand' : 'exile', ...(n ? { counters: { [m[2]!]: n } } : {}), ...(then.length ? { then } : {}), ...(m[5] ? { gainSuspend: true } : {}) } as EffectNode];
    },
  ],
  // Desertion, Hinder, Thranduil's Decree, Transcendent Dragon: where the countered card goes (CR 701.6a). Which spell it is is known before.
  [
    /^(Counter target [^.]+)\. If (?:an? (.+?) spell|that spell) is countered this way, (put that card onto the battlefield under your control instead of into its owner's graveyard|put that card on your choice of the top or bottom of its owner's library instead of into that player's graveyard|exile it instead of putting it into its owner's graveyard)(, then you may cast it without paying its mana cost)?\.( You may cast that card without paying its mana cost for as long as it remains exiled\.)?$/,
    (m, b) => {
      const plain = effectsOf(`${m[1]}.`, b);
      const node = plain?.[0];
      if (plain?.length !== 1 || node?.type !== 'counter' || node.to || node.exile) return null;
      const exiled = { ref: 'exiled_this_way' } as Ref;
      const to = (x: object): EffectNode[] => [{ ...node, ...x } as EffectNode];
      const how: EffectNode[] = m[3]!.startsWith('put that card onto')
        ? to({ to: 'battlefield' })
        : m[3]!.startsWith('exile')
          ? [...to({ exile: true }), ...(m[4] ? [{ type: 'cast_among_free', what: exiled, amount: 1 } as EffectNode] : []), ...(m[5] ? [{ type: 'grant_play', what: exiled, mode: 'cast', until: 'exiled', free: true } as EffectNode] : [])]
          : [{ type: 'choose_one', labels: ['Top of the library', 'Bottom of the library'], options: [to({ to: 'library_top' }), to({ to: 'library_bottom' })] } as EffectNode];
      if (!m[2]) return how;
      const filter = m[2] === 'permanent' ? { types: ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Planeswalker'] } : cards(`${m[2]} card`, b);
      return filter && [{ type: 'if', cond: { type: 'is', of: node.what, filter: { zone: 'stack', ...filter } } as ConditionNode, effects: how, else: plain }];
    },
  ],
  [
    /^(?=.*\binstead\b).+\.$/s,
    (m, b) => {
      const ways = b.begun ? null : twoWays(m[0]);
      if (!ways) return null;
      const c = b.clone();
      const no = effectsOf(ways.plain, c);
      if (!no) return null;
      const about = b.clone();
      const soFar = effectsOf(ways.upTo, about);
      // (Anax: "that creature" isn't the token the replaced words would make.)
      const before = b.clone();
      const first = ways.joined ? '' : sentencesOf(ways.upTo).slice(0, -1).join(' ');
      const done = first ? effectsOf(first, soFar ? before : b.clone()) : [];
      const cond = parseCondition(ways.cond, soFar ? about : c.clone()) ?? (about.targets.length === before.targets.length ? parseCondition(ways.cond, before) : null);
      if (!cond) return null;
      if (ways.twice) {
        const both = twiceIf(cond, no);
        if (both) b.adopt(c);
        return both;
      }
      for (const text of ways.changed) {
        const d = b.clone();
        const yes = effectsOf(text, d);
        // (The targets are chosen before anyone knows: the same ones, or none.)
        if (!yes || same(yes, no) || (d.targets.length > b.targets.length && plainly(d.targets) !== plainly(c.targets))) continue;
        const read = either(cond, yes, no, done?.length);
        if (tooSoon(read)) continue;
        b.adopt(c);
        return read;
      }
      return null;
    },
  ],
];

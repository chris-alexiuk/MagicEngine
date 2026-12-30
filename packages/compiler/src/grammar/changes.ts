import { SUBTYPES, type AbilityNode, type AmountExpr, type EffectNode, type Ref } from '@mtg/schema';
import { Binder, type GrammarEnv } from './binder.js';
import { bindX, parseCount } from './amounts.js';
import { parseCondition } from './conditions.js';
import { durationSaid } from './effects.js';
import { parseKeywordList, parseObjectRef } from './nouns.js';
import { effectsOf, type Reader } from './whole.js';
import { COLOR_WORDS, isCreatureType, subtypeOf, TYPE_NOUNS } from './words.js';

/**
 * What something is made into: "Until end of turn, target creature gets +2/+2, gains flying, and becomes a Horror enchantment creature in addition to its
 * other types." — a subject, one thing after another that is said of it, and how long. Each is a change in one of the layers of CR 613, all of the same
 * effect. `effects.ts` reads the usual ones as a whole; what gets here is put together from its parts.
 */
type Change = Record<string, unknown>;

const VERB = String.raw`(?:each )?(?:gets?|gains?|has|have|becomes?|is|are|loses?|can)\b`;
const OTHER = / in addition to (?:its|their|his|her) other (?:(?:creature |card )?types|(colors and types)|(colors))$/;
const RULES: Record<string, string[]> = {
  "can attack as though it didn't have defender": ['can_attack_with_defender'],
  "can't be blocked": ['cant_be_blocked'],
  "can't attack": ['cant_attack'],
  "can't block": ['cant_block'],
  "can't attack or block": ['cant_attack', 'cant_block'],
};

/** Cut at these places, but not inside a quoted ability. */
function split(text: string, at: RegExp): string[] {
  const kept: string[] = [];
  const said = text.replace(/"[^"]*"/g, (q) => `\u0001${kept.push(q) - 1}\u0001`);
  return said.split(at).map((s) => s.replace(/\u0001(\d+)\u0001/g, (_m, i) => kept[Number(i)]!));
}
const number = (v: string): number | 'X' => (v === 'X' ? 'X' : Number(v));

/** "base power and toughness 4/4", "base power and toughness each equal to its mana value", "base toughness 1" */
function size(words: string, what: Ref, b: Binder): Change | null {
  const plain = /^(?:base )?power and (?:base )?toughness (\d+|X)\/(\d+|X)$/.exec(words) ?? /^(\d+|X)\/(\d+|X)$/.exec(words);
  if (plain) return { setPower: number(plain[1]!), setToughness: number(plain[2]!) };
  const half = /^base (power|toughness) (\d+|X)$/.exec(words);
  if (half) return half[1] === 'power' ? { setPower: number(half[2]!), powerOnly: true } : { setToughness: number(half[2]!) };
  const equal = /^(?:base )?power and (?:base )?toughness (?:each )?equal to (.+)$/.exec(words);
  if (!equal) return null;
  if (/^(?:its|their) mana value$/.test(equal[1]!)) {
    const n = { kind: 'stat', stat: 'mana_value', of: what };
    return ['target', 'self', 'created', 'chosen_object', 'affected', 'attached'].includes(what.ref) ? { setPower: n, setToughness: n } : null;
  }
  // Mimic-like: "… become equal to that creature's power and toughness"
  const theirs = /^(.+?)['’]s power and toughness$/.exec(equal[1]!);
  const of = theirs && parseObjectRef(theirs[1]!, b);
  if (of && !of.plural) return { setPower: { kind: 'stat', stat: 'power', of: of.ref }, setToughness: { kind: 'stat', stat: 'toughness', of: of.ref } };
  const plus = /^X plus (\d+)$/.exec(equal[1]!);
  const n: AmountExpr | null = plus && b.xAllowed ? ({ kind: 'x', plus: Number(plus[1]) } as AmountExpr) : parseCount(equal[1]!, b);
  return n && { setPower: n, setToughness: n };
}

/** "trample, haste, and \"Whenever …\"", with any size among them */
function having(words: string, what: Ref, b: Binder): Change | null {
  const out: Change = {};
  const rest: string[] = [];
  for (const item of split(words, /, (?:and )?| and (?!toughness|base )/)) {
    if (item === 'all creature types') {
      out.allCreatureTypes = true;
      continue;
    }
    const s = size(item, what, b);
    if (s && !Object.keys(s).some((k) => k in out)) Object.assign(out, s);
    else if (s) return null;
    else rest.push(item);
  }
  if (rest.length) {
    const said = rest.length === 1 ? rest[0]! : `${rest.slice(0, -1).join(', ')}${rest.length > 2 ? ',' : ''} and ${rest.at(-1)}`;
    const keywords = parseKeywordList(said, b, 'granted');
    if (!keywords) return null;
    out.keywords = keywords;
  }
  return out;
}

/** "a legendary 4/4 red Dragon creature with flying and haste in addition to its other types": what it becomes, or is. */
function kind(words: string, what: Ref, b: Binder): Change | null {
  let t = words;
  const out: Change = {};
  const other = OTHER.exec(t);
  if (other) t = t.slice(0, other.index);
  const still = / (?:that's|that is|that are) still (?:an? )?(?:lands?|planeswalkers?|artifacts?|enchantments?)$/.exec(t);
  if (still) t = t.slice(0, still.index);
  const named = / named ([A-Z](?:(?!QUOTED_|\. )[^{"])*)$/.exec(t);
  if (named) {
    out.setName = named[1]!;
    t = t.slice(0, named.index);
  }
  const with_ = split(t, / with /);
  if (with_.length > 1) {
    const has = having(with_.slice(1).join(' with '), what, b);
    if (!has) return null;
    Object.assign(out, has);
    t = with_[0]!;
  }
  const colors: string[] = [];
  const types: string[] = [];
  const subtypes: string[] = [];
  let every = false;
  const left = t.replace(/^an? /, '').split(/,? and | /);
  while (left.length) {
    const w = left.shift()!;
    const pt = /^(\d+|X)\/(\d+|X)$/.exec(w);
    const noun = TYPE_NOUNS[w] ?? TYPE_NOUNS[w.replace(/s$/, '')];
    const two = left.length ? `${w} ${left[0]}` : '';
    if (w === 'legendary') out.supertypes = ['Legendary'];
    else if (pt && !('setPower' in out)) Object.assign(out, { setPower: number(pt[1]!), setToughness: number(pt[2]!) });
    else if (COLOR_WORDS[w]) colors.push(COLOR_WORDS[w]!);
    else if (w === 'colorless') every = true;
    else if (noun && /^[a-z]/.test(w)) types.push(noun);
    else if (/^[A-Z]/.test(w) && two && subtypeOf(two)) {
      subtypes.push(subtypeOf(two)!);
      left.shift();
    } else if (/^[A-Z]/.test(w) && subtypeOf(w)) subtypes.push(subtypeOf(w)!);
    else return null;
  }
  if (every && colors.length) return null;
  // Faceless Haven: "a 4/3 creature with vigilance and all creature types"
  if (out.allCreatureTypes && types.length) {
    delete out.allCreatureTypes;
    subtypes.push(...SUBTYPES.creature.filter((s) => !subtypes.includes(s)));
  }
  if (colors.length || every) out[other?.[1] || other?.[2] ? 'addColors' : 'colors'] = colors;
  const creature = subtypes.filter((s) => isCreatureType(s));
  if (other && !other[2]) Object.assign(out, { types, subtypes, retainTypes: true });
  else if (types.length) {
    // CR 205.1b: an "artifact creature" keeps every type it had, and loses only its other creature types; "It's still a land."
    const artifact = types.includes('Artifact') && types.includes('Creature');
    if (artifact && !still) Object.assign(out, { types, subtypes: subtypes.filter((s) => !creature.includes(s)), retainTypes: true, ...(creature.length ? { creatureTypes: creature } : {}) });
    else Object.assign(out, { types, subtypes, ...(still ? { retainTypes: true } : {}) });
  } else if (subtypes.length) {
    // CR 205.1a: a creature type replaces those it has.
    if (creature.length !== subtypes.length) return null;
    out.creatureTypes = creature;
  }
  return Object.keys(out).length ? out : null;
}

function one(said: string, what: Ref, b: Binder): Change | null {
  const t = said.replace(/^each /, '');
  const rules = RULES[t.replace(/\bthey\b/, 'it')];
  if (rules) return { rules };
  if (/^loses? all (?:other )?abilities$/.test(t)) return { loseAbilities: true };
  if (/^loses? all land types and abilities$/.test(t)) return { landTypes: [], loseAbilities: true };
  if (/^loses? all creature types$/.test(t)) return { creatureTypes: [] };
  if (/^becomes? the chosen color$/.test(t)) return { colors: ['chosen'] };
  const gets = /^gets? ([+-](?:\d+|X))\/([+-](?:\d+|X))$/.exec(t);
  if (gets) {
    const [p, q] = [gets[1]!, gets[2]!].map((v) => (v.slice(1) === 'X' ? (v[0] === '-' ? null : 'X') : Number(v)));
    return p === null || q === null ? null : { power: p, toughness: q };
  }
  const gains = /^(?:gains?|has|have) (.+)$/s.exec(t);
  if (gains) return gains[1] === 'all creature types' ? { allCreatureTypes: true } : having(gains[1]!, what, b);
  const becomes = /^(?:becomes?|is|are) (.+)$/s.exec(t);
  return becomes && !/^(?:no|not)\b/.test(becomes[1]!) ? kind(becomes[1]!, what, b) : null;
}

/** Everything said of it, one effect: null if two parts say different things about the same. */
function changes(said: string, what: Ref, b: Binder): Change | null {
  const out: Change = {};
  for (const part of split(said, new RegExp(String.raw`,? and (?:(?:it|they|he|she) )?(?=${VERB} )|, (?:(?:it|they|he|she) )?(?=${VERB} )`))) {
    const c = one(part.trim(), what, b);
    if (!c) return null;
    for (const [k, v] of Object.entries(c)) {
      if (k in out && !['keywords', 'rules'].includes(k)) return null;
      out[k] = k in out ? [...(out[k] as unknown[]), ...(v as unknown[])] : v;
    }
  }
  if (out.allCreatureTypes && (out.types || out.creatureTypes)) return null;
  return out;
}

const UNTIL = String.raw`until (?:end of turn|end of combat|your next turn|the end of your next turn|~ leaves the battlefield)|for as long as [^,."]+`;
const SENTENCE = new RegExp(String.raw`^(?:(${UNTIL}), )?(?:have )?([^"]+?) (${VERB} .+?)(?: (${UNTIL}))?\.(?: (?:It's|They're|He's|She's) still (?:an? )?(lands?|planeswalkers?|enchantments?|artifacts?)\.)?$`, 'is');

/** Said another way: "its base power and toughness become 4/3", "enchanted Forest", "he". */
const plainly = (t: string): string =>
  t
    .replace(/\b(?:([Ii])ts|([Tt])heir) base power and toughness becomes? /, (_m, i, t) => `${i ? `${i}t has` : `${t}hey have`} base power and toughness `)
    .replace(/(['’]s?) base power and toughness becomes? /, ' has base power and toughness ')
    .replace(/\b([Ee])nchanted (?:Forest|Island|Mountain|Plains|Swamp)\b/, '$1nchanted land');

function change(text: string, b: Binder): EffectNode[] | null {
  const m = SENTENCE.exec(plainly(text));
  if (!m) return null;
  const [, lead, subject, said, tail, still] = m;
  if (lead && tail) return null;
  const words = lead ?? tail;
  const until = words ? (/^until end of turn$/i.test(words) ? { until: 'eot' } : durationSaid(words)) : { until: 'game' };
  if (!until || (until.until.startsWith('source_') && /\b(?:Instant|Sorcery)\b/.test(b.env.typeLine))) return null;
  const who = subject!.replace(/^(?:[Hh]e|[Ss]he)$/, 'it');
  const what = (/^those (?:lands|creatures|permanents)$/i.test(who) && b.cards ? { ref: b.cards, plural: true } : null) ?? parseObjectRef(who.replace(/^[A-Z](?=[a-z]+(?: |$))/, (c) => c.toLowerCase()), b) ?? parseObjectRef(who, b);
  if (!what || (what.ref.ref === 'self' && /\b(?:Instant|Sorcery)\b/.test(b.env.typeLine))) return null;
  // Mercurial Transformation: "… becomes your choice of a blue Frog creature … or a blue Octopus creature …"; Master of Winds: "4/1 or 1/4".
  const choice = /^(.*?)(?:becomes? your choice of (.+?) or (an? .+)|has base power and toughness (\d+\/\d+) or (\d+\/\d+))$/s.exec(said!);
  const options = choice ? (choice[2] ? [choice[2], choice[3]!].map((x) => `${choice[1]}becomes ${x}`) : [choice[4]!, choice[5]!].map((x) => `${choice[1]}has base power and toughness ${x}`)) : [said!];
  const nodes: EffectNode[] = [];
  for (const option of options) {
    // Cactus Preserve: "an X/X green Plant creature with reach, where X is the greatest mana value among your commanders"
    const where = /^(.+), where X is ([^."]+)$/.exec(option);
    const c = changes(where?.[1] ?? option, what.ref, b);
    const x = where && parseCount(where[2]!, b);
    if (where && !x) return null;
    // "gains flying", "gets +1/+1" for good and nothing else is not something this reads (a sentence cut short).
    if (!c || (!words && !['types', 'creatureTypes', 'setPower', 'colors', 'addColors', 'loseAbilities'].some((k) => k in c))) return null;
    if (still) {
      if (!c.types) return null;
      c.retainTypes = true;
    }
    const node = { type: 'modify', what: what.ref, ...c, ...until } as unknown as EffectNode;
    nodes.push(x ? bindX([node], x)[0]! : node);
  }
  if (!what.plural) b.it = what.ref;
  return nodes.length === 1 ? nodes : [{ type: 'choose_one', labels: options.map((o) => o.replace(/^.*?(?:becomes an? |has base power and toughness )/s, '').slice(0, 60)), options: nodes.map((n) => [n]) } as unknown as EffectNode];
}

export const CHANGES: Reader[] = [
  [SENTENCE, (m, b) => change(m.input, b)],
  [/ base power and toughness becomes? /, (m, b) => change(m.input, b)],
  // "If it isn't a creature, it becomes a 0/0 Robot creature in addition to its other types."
  [
    /^If ([^,]+), (.+)$/s,
    (m, b) => {
      const cond = parseCondition(m[1]!, b);
      const effects = cond && change(m[2]!.replace(/^[a-z]/, (c) => c.toUpperCase()), b);
      return effects && [{ type: 'if', cond, effects } as EffectNode];
    },
  ],
  // Evolved Sleeper: "put a deathtouch counter on it and it becomes a Phyrexian Human Cleric with base power and toughness 3/3."
  [
    /^((?:If [^,]+, )?[^".]+?) and ((?:it|they) becomes? .+)$/s,
    (m, b) => {
      const cond = /^If ([^,]+), (.+)$/.exec(m[1]!);
      const when = cond && parseCondition(cond[1]!, b);
      const first = !cond || when ? effectsOf(`${cond ? cond[2] : m[1]}.`, b) : null;
      const then = first?.length ? change(m[2]!.replace(/^[a-z]/, (c) => c.toUpperCase()), b) : null;
      return then && (when ? [{ type: 'if', cond: when, effects: [...first!, ...then] } as EffectNode] : [...first!, ...then]);
    },
  ],
  // "You may have it become a 3/3 Elemental creature with haste until end of turn."
  [
    /^(?:Then )?[Yy]ou may have (.+)$/s,
    (m, b) => {
      const effects = change(m[1]!.replace(/^([^"]+?)('s base power and toughness)? become /, (_w, s, p) => (p ? `${s}'s base power and toughness become ` : `${s} becomes `)).replace(/^[a-z]/, (c) => c.toUpperCase()), b);
      return effects && [{ type: 'may', effects }];
    },
  ],
];

/** "each non-Equipment artifact and non-Aura enchantment you control with mana value 4 or greater": each that is either. */
function each(words: string, b: Binder): { ref: Ref } | null {
  const what = parseObjectRef(words, b, 'static');
  if (what) return what;
  const two = /^(?:each |all )?(\S+ \S+|\S+) and (\S+ \S+|\S+)( (?:you|your opponents) controls?.*)$/.exec(words);
  const sides = two && [two[1]!, two[2]!].map((x) => parseObjectRef(`each ${x}${two[3]}`, b, 'static')?.ref as { ref: string; filter?: object } | undefined);
  return sides?.every((s) => s?.ref === 'all' && s.filter) ? { ref: { ref: 'all', filter: { anyOf: sides.map((s) => s!.filter!) } } as Ref } : null;
}
/** "Enchanted creature loses all abilities and is a Toy artifact creature with base power and toughness 0/2 in addition to its other types." (CR 613) */
export function isMadeInto(line: string, env: GrammarEnv): AbilityNode[] | null {
  const b = new Binder(env);
  const when = /^(During your turn|As long as [^,"]+), (.+)$/s.exec(line);
  const cond = when && parseCondition(when[1] === 'During your turn' ? "it's your turn" : when[1]!.slice('As long as '.length), b);
  if (when && !cond) return null;
  const said = when ? when[2]!.replace(/^[a-z]/, (c) => c.toUpperCase()) : line;
  const m = /^((?:Enchanted|Equipped) \w+|~|(?:Each|All) [^"]+?|[A-Z][^"]+? (?:you|your opponents|enchanted player) controls?(?: with [^"]+?)?) ((?:gets?|has|have|is|are|loses?) .+?)\.(?: (?:It's|They're) still (?:an? )?(?:lands?|artifacts?|enchantments?)\.)?$/s.exec(said);
  if (!m) return null;
  const what = each(m[1]!.replace(/^[A-Z]/, (c) => c.toLowerCase()), b);
  if (!what || b.targets.length) return null;
  const of: Ref = ['self', 'attached'].includes(what.ref.ref) ? what.ref : ({ ref: 'affected' } as Ref);
  b.it = of;
  const c = changes(m[2]!, of, b);
  if (!c || c.powerOnly || (c.setToughness !== undefined && c.setPower === undefined) || !['types', 'creatureTypes', 'landTypes', 'setPower', 'colors', 'loseAbilities'].some((k) => k in c)) return null;
  const { types, subtypes, retainTypes, supertypes, allCreatureTypes, ...rest } = c as { types?: string[]; subtypes?: string[]; retainTypes?: true; supertypes?: string[]; allCreatureTypes?: true } & Change;
  if (allCreatureTypes) return null;
  const stays = retainTypes || / still (?:an? )?(?:lands?|artifacts?|enchantments?)\.$/.test(line);
  const typed = types ? (stays ? { addTypes: { types, subtypes: subtypes ?? [], ...(supertypes ? { supertypes } : {}) } } : supertypes ? null : { setTypes: { types, subtypes: subtypes ?? [] } }) : supertypes ? { addTypes: { types: [], subtypes: [], supertypes } } : {};
  if (!typed) return null;
  return [{ kind: 'static', text: line, effect: { type: 'continuous', affected: what.ref, ...typed, ...rest, ...(cond ? { condition: cond } : {}) } } as unknown as AbilityNode];
}



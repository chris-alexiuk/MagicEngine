import type { AbilityNode, Color, EffectNode, Ref } from '@mtg/schema';
import type { Binder, GrammarEnv } from './binder.js';
import { parseEffectText } from './effects.js';
import { parseKeywordList, parseObjectRef } from './nouns.js';
import { cap, CREATED, MOVED, type Reader } from './whole.js';
import { COLOR_WORDS, isCreatureType, subtypeOf, TYPE_NOUNS } from './words.js';

/** What something is said to be: "It's a 1/1 Spirit creature with flying in addition to its other types", "They're black Zombies …". */

const OTHER = / in addition to (?:its|their|his|her) other (?:(?:creature |card )?types|(colors and types)|(colors))/;

/**
 * "a 1/1 Spirit creature with flying in addition to its other types", "black Zombies in addition to their other colors and types and they
 * gain decayed", "a Skeleton in addition to its other types and has no abilities", "a green Mutant with base power and toughness 3/3":
 * the layers it changes (CR 613.1d–f, 613.4b). Without "in addition" only creature types can be named: they replace those it has (CR 205.1a).
 */
export function saidToBe(words: string, what: Ref, until: string, b: Binder): EffectNode | null {
  let t = words;
  const node: Record<string, unknown> = { type: 'modify', what };
  const other = OTHER.exec(t);
  if (other) t = t.slice(0, other.index) + t.slice(other.index + other[0].length);
  const gains = / and (?:(?:it |they )?(?:has|have|gains?)) (?!base |no )(.+)$/.exec(t) ?? (/^(?:has|have) (?!base |no )(.+?) and (?=(?:is|are) )/.exec(t) as RegExpExecArray | null);
  if (gains) t = t.slice(0, gains.index) + t.slice(gains.index + gains[0].length);
  if (/ and (?:has|have) no abilities$/.test(t)) {
    node.loseAbilities = true;
    t = t.replace(/ and (?:has|have) no abilities$/, '');
  }
  const with_ = / with (?!base )(.+)$/.exec(t);
  if (with_) t = t.slice(0, with_.index);
  const only = /^(?:has|have) base power and toughness (\d+|X)\/(\d+|X)$/.exec(t);
  if (only && !with_ && !other) return { ...node, setPower: Number(only[1]), setToughness: Number(only[2]), until } as unknown as EffectNode;
  const base = / with base power and toughness (\d+|X)\/(\d+|X)$/.exec(t) ?? /^(?=(\d+|X)\/(\d+|X) )/.exec(t.replace(/^(?:is |are )?an? /, ''));
  if (base) {
    const n = (v: string) => (v === 'X' ? 'X' : Number(v));
    Object.assign(node, { setPower: n(base[1]!), setToughness: n(base[2]!) });
    t = t.replace(/ with base power and toughness \S+$/, '').replace(/^((?:is |are )?(?:an? )?)\S+\/\S+ /, '$1');
  }
  const colors: string[] = [];
  const types: string[] = [];
  const subtypes: string[] = [];
  for (const w of t.replace(/^(?:is |are )?(?:an? )?/, '').split(/,? and (?:is |are )?(?:an? )?| /)) {
    if (!w) continue;
    const kind = TYPE_NOUNS[w];
    if (COLOR_WORDS[w]) colors.push(COLOR_WORDS[w]!);
    else if (kind && /^[a-z]/.test(w)) types.push(kind);
    else if (/^[A-Z]/.test(w) && subtypeOf(w)) subtypes.push(subtypeOf(w)!);
    else return null;
  }
  const keywords = [gains?.[1], with_?.[1]].filter((x): x is string => Boolean(x));
  if (keywords.length) {
    const read = keywords.map((k) => parseKeywordList(k, b, 'granted'));
    if (read.some((k) => !k)) return null;
    node.keywords = read.flat();
  }
  if (colors.length) node[other?.[1] || other?.[2] ? 'addColors' : 'colors'] = colors;
  if (types.length || subtypes.length) {
    if (!other && (types.length || !subtypes.every(isCreatureType))) return null;
    Object.assign(node, { types, subtypes: other ? subtypes : [], retainTypes: true, ...(other ? {} : { creatureTypes: subtypes }) });
  } else if (other && !other[2]) return null;
  return { ...node, until } as unknown as EffectNode;
}

/** The effects that end with something entering the battlefield, and what it is from then on. */
function entered(effects: EffectNode[]): { list: EffectNode[]; what: Ref } | null {
  const last = effects[effects.length - 1];
  if (!last) return null;
  if (last.type === 'return_chosen' && last.to === 'battlefield') return { list: effects, what: CREATED };
  if (last.type === 'move' && last.to === 'battlefield') {
    const what = last.what as Ref;
    return { list: effects, what: ['target', 'trigger_object', 'self', 'chosen_object'].includes(what.ref) ? what : MOVED };
  }
  if (['may', 'may_pay', 'delayed', 'may_do'].includes(last.type)) return entered((last.type === 'may_do' && last.then ? last.then : last.effects) as EffectNode[]);
  return null;
}

const IS = "(?:It's|It is|That creature is|The creature is|That permanent is|That card is|He's|She's|Each of them is|Each of those creatures is|They're|They are|Those creatures are|Those permanents are|Those cards are|(?=It has |It loses |They have ))";

export const BECOMES: Reader[] = [
  // Storm of Souls: "Return all creature cards from your graveyard to the battlefield. Each of them is a 1/1 Spirit with flying in addition
  // to its other types."; Valkyrie's Call: "… It has flying and is an Angel in addition to its other types."
  [
    new RegExp(`^(.+ (?:to|onto) the battlefield(?: [^.]+)?\\.) ${IS} ?(?:(?:It|They) )?([^."]+)\\.$`),
    (m, b) => {
      const effects = parseEffectText(m[1]!, b);
      const at = effects && entered(effects);
      const is = at && saidToBe(m[2]!, at.what, 'game', b);
      if (!is) return null;
      at.list.push(is);
      b.it = at.what;
      return effects;
    },
  ],
  // Tangletrove Kelp: "other Clues you control become 6/6 Plant creatures in addition to their other types until end of turn."; Vihaan:
  // "you may have Treasures you control become …"
  [
    /^(You may have )?([^."]+?) (?:each )?become ((?:an? )?[^."]+ in addition to (?:its|their) other (?:colors and )?(?:creature )?types(?: and (?:gain|have) [^."]+?)?)( until end of turn)?\.$/,
    (m, b) => {
      const what = parseObjectRef(m[2]!.replace(/^[A-Z](?=[a-z]+ (?:target|other|up)|ther |p to |arget )/, (x) => x.toLowerCase()), b);
      const is = what && saidToBe(m[3]!, what.ref, m[4] ? 'eot' : 'game', b);
      if (!is) return null;
      return m[1] ? [{ type: 'may', effects: [is] }] : [is];
    },
  ],
];

/**
 * Arcane Adaptation: "Creatures you control are the chosen type in addition to their other types. The same is true for creature spells you
 * control and creature cards you own that aren't on the battlefield."; Dune Chanter: "Lands you control and land cards you own that aren't
 * on the battlefield are …"; Painter's Servant: "All cards that aren't on the battlefield, spells, and permanents are …" — the line about
 * permanents, and which cards and spells it holds for, too.
 */
export function elsewhereLine(line: string, env: GrammarEnv | null): AbilityNode[] | null {
  const same = /^(.+?\.) The same is true for creature spells you control and creature cards you own that aren't on the battlefield\.$/.exec(line);
  const lands = /^Lands you control and land cards you own that aren't on the battlefield (are .+)$/.exec(line);
  const all = /^All cards that aren't on the battlefield, spells, and permanents (are .+)$/.exec(line);
  const read = same ? same[1]! : lands ? `Lands you control ${lands[1]}` : all ? `All permanents ${all[1]}` : null;
  const kind = same ? 'creature' : lands ? 'land' : 'all';
  const l = read && env?.parseAbilities?.(read, env.cardName, 'Enchantment');
  if (!l || l.unparsed.length || l.keywords.length || l.manualKeywords.length || !l.abilities.length) return null;
  const abilities = l.abilities as (AbilityNode & { effect?: { type: string; elsewhere?: string; addColors?: Color[] } })[];
  if (!abilities.every((a) => a.kind === 'static' && a.effect?.type === 'continuous')) return null;
  for (const a of abilities) a.effect!.elsewhere = kind;
  return abilities;
}

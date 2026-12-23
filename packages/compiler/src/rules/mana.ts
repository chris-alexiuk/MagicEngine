import type { ActivatedAbility, AddManaEffect, Cost } from '@mtg/schema';
import type { GrammarRule } from '../parser.js';

const MANA_SYMBOL = String.raw`\{(?:\d+|[WUBRGCSX]|[WUBRG2]\/[WUBRGP])\}`;
const MANA_RUN = new RegExp(`^(?:${MANA_SYMBOL})+$`);
const PRODUCED_RUN = /^(?:\{[WUBRGC]\})+$/;

/** "{1}, {T}" → { mana: "{1}", tap: true }. Returns null for costs v0 can't express (sacrifice, life…). */
export function parseSimpleCost(text: string): Cost | null {
  const cost: Cost = {};
  let mana = '';
  for (const item of text.split(/,\s*/)) {
    if (item === '{T}') cost.tap = true;
    else if (item === '{Q}') cost.untap = true;
    else if (MANA_RUN.test(item)) mana += item;
    else return null;
  }
  if (mana) cost.mana = mana;
  return cost;
}

function symbols(run: string): string[] {
  return [...run.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]!);
}

const COUNT: Record<string, number> = { two: 2, three: 3, four: 4, five: 5 };
const ALL_COLORS = ['W', 'U', 'B', 'R', 'G'];

/** Every multiset of `n` symbols from `colors` (with `distinct`, no repeats), as option lists. */
function combinations(colors: string[], n: number, distinct = false): string[][] {
  if (n === 0) return [[]];
  return colors.flatMap((c, i) => combinations(colors.slice(distinct ? i + 1 : i), n - 1, distinct).map((rest) => [c, ...rest]));
}

/** "colors", "{R} and/or {G}", "{U}, {B}, and/or {R}" — the colors "in any combination of …" may use. */
export function combinationColors(text: string): string[] | null {
  if (text === 'colors') return ALL_COLORS;
  const m = /^\{([WUBRG])\}(?:, \{([WUBRG])\},)? and\/or \{([WUBRG])\}$/.exec(text);
  return m ? [m[1]!, ...(m[2] ? [m[2]] : []), m[3]!] : null;
}

/** "{G}", "{C}{C}", "{R} or {G}", "{W}, {U}, or {B}", "one mana of any color". */
export function parseManaProduction(text: string): AddManaEffect | null {
  if (text === 'one mana of any color') return { type: 'add_mana', anyColor: 1 };
  // CR 903.4: Command Tower, Arcane Signet.
  if (text === "one mana of any color in your commander's color identity") return { type: 'add_mana', anyColor: 1, identity: true };
  // CR 106.7: Exotic Orchard, Fellwar Stone, Reflecting Pool
  // Gond Gate, Plaza of Harmony: "… that a Gate you control could produce"; Star Compass: "… that a basic land you control …".
  const could = /^one mana of any (color|type) that an? (land|Gate|basic land) (an opponent controls|you control) could produce$/.exec(text);
  if (could) {
    const only = could[2] === 'Gate' ? { couldProduceFilter: { subtypes: ['Gate'] } } : could[2] === 'basic land' ? { couldProduceFilter: { supertypes: ['Basic'] } } : {};
    return { type: 'add_mana', anyColor: 1, couldProduce: could[3] === 'you control' ? 'you' : 'opponents', ...(could[1] === 'type' ? { anyType: true } : {}), ...only };
  }
  // Apex of Power: "ten mana of any one color".
  const anyOne = /^(two|three|four|five|six|seven|eight|nine|ten) mana of any one color$/.exec(text);
  if (anyOne) return { type: 'add_mana', anyColor: ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'].indexOf(anyOne[1]!) + 2 };
  // Open the Omenpaths: "two mana of any one color and two mana of any other color" — each pair of colors.
  if (text === 'two mana of any one color and two mana of any other color') return { type: 'add_mana', options: combinations(ALL_COLORS, 2, true).map((pair) => pair.flatMap((c) => [c, c])) };
  // Jeweled Amulet: the type its other ability noted.
  if (text === "one mana of ~'s last noted type") return { type: 'add_mana', options: [['noted']] };
  if (PRODUCED_RUN.test(text)) return { type: 'add_mana', options: [symbols(text)] };
  // CR 106.1b-style choices: "two mana in any combination of colors", "… of {R} and/or {G}", "two mana of different colors".
  const combo = /^(two|three|four|five) mana in any combination of (.+)$/.exec(text);
  const comboColors = combo ? combinationColors(combo[2]!) : null;
  if (combo && comboColors) {
    const n = COUNT[combo[1]!]!;
    const options = combinations(comboColors, n);
    // Too many to list as separate options (Cascading Cataracts' five of any colors): the mix is chosen.
    return options.length <= 35 ? { type: 'add_mana', options } : { type: 'add_mana', combination: { amount: n, colors: comboColors } };
  }
  const different = /^(two|three) mana of different colors$/.exec(text);
  if (different) return { type: 'add_mana', options: combinations(ALL_COLORS, COUNT[different[1]!]!, true) };
  // "one mana of the chosen color" (CR 614.12: chosen as the source entered).
  const CHOSEN = 'one mana of the chosen color';
  if (text === CHOSEN) return { type: 'add_mana', options: [['chosen']] };
  // Throne of Eldraine: "four mana of the chosen color".
  const chosenMany = /^(two|three|four|five) mana of the chosen color$/.exec(text);
  if (chosenMany) return { type: 'add_mana', options: [Array.from({ length: COUNT[chosenMany[1]!]! }, () => 'chosen')] };
  const alternatives = text.split(/,? or |, /);
  if (alternatives.length > 1 && alternatives.every((a) => PRODUCED_RUN.test(a) || a === CHOSEN)) {
    return { type: 'add_mana', options: alternatives.map((a) => (a === CHOSEN ? ['chosen'] : symbols(a))) };
  }
  return null;
}

/** "{T}: Add {G}." and friends — mana abilities (CR 605) with simple costs. */
export const manaAbilityRule: GrammarRule = {
  id: 'mana_ability',
  parse(line, original) {
    const m = /^(.+?): Add (.+)\.$/.exec(line);
    if (!m) return null;
    const cost = parseSimpleCost(m[1]!);
    const effect = cost && parseManaProduction(m[2]!);
    if (!cost || !effect) return null;
    const node: ActivatedAbility = { kind: 'activated', text: original, cost, effects: [effect], mana: true };
    return node;
  },
};

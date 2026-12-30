import type { AbilityNode, Cost, ObjectFilter } from '@mtg/schema';
import { Binder, type GrammarEnv } from './binder.js';
import { parseCondition } from './conditions.js';

import { parseCost } from './lines.js';
import { parseFilter } from './nouns.js';

/**
 * Something paid instead of a mana cost (CR 118.9): for this spell, by having others gain life or giving up several things, or for the spells a
 * player casts ("You may pay {W}{U}{B}{R}{G} rather than pay the mana cost for spells you cast").
 */
type Line = readonly [RegExp, (m: RegExpExecArray, env: GrammarEnv) => object | null];

/** "pay eight {E}", "collect evidence 10", "discard an Island card and another card": as a cost. */
function costOf(words: string, b: Binder): Cost | null {
  const both = /^(discard|sacrifice|exile) (an? .+?) and another (card|creature|permanent|land)( from your hand)?$/.exec(words);
  const items = both ? [`${both[1]} ${both[2]}`, `${both[1]} a ${both[3]}${both[4] ?? ''}`] : words.split(' and ');
  const said = items.map((x) => {
    const pay = /^pay ((?:\{[^}]+\})+)$/.exec(x);
    return pay && !/\{E\}/.test(pay[1]!) ? pay[1]! : x.replace(/^\w/, (c) => c.toUpperCase());
  });
  const cost = parseCost(said.join(', '), false, b);
  return cost && !cost.tap && !cost.untap && cost.loyalty === undefined ? cost : null;
}
/** The spells it is for: "", "permanent ", "Rune ", "creature spells with mana value 3 or less". */
function spellsLike(words: string, b: Binder): ObjectFilter | null {
  if (!words.trim()) return {};
  const pf = parseFilter(/ ?spells\b/.test(words) ? words : `${words.trim()} spells`, b);
  if (!pf?.plural) return null;
  const { zone: _z, ...filter } = pf.filter;
  return filter;
}
/** Another way to cast each of these spells: as an ability they have. */
const forSpells = (filter: ObjectFilter, cost: Cost, more: object = {}): object => ({
  type: 'spell_keyword',
  keyword: 'ability',
  keywords: [{ id: 'ability', abilities: [{ kind: 'static', text: '', effect: { type: 'cast_option', id: `instead ${cost.mana ?? cost.other?.map((c) => c.type).join(' ')}`, kind: 'alternative', cost, ...more } }] }],
  filter,
});
const LINES: Line[] = [
  // Fist of Suns, Jodah, Leyline of Mutation; Nissa, Worldsoul Speaker; Conspiracy Unraveler; Runeforge Champion.
  [
    /^You may ((?:pay|collect evidence) .+?) rather than pay the mana cost for (.*?)spells you cast\.$/,
    (m, env) => {
      const b = new Binder(env);
      const cost = costOf(m[1]!, b);
      const filter = spellsLike(m[2]!, b);
      return cost && filter && forSpells(filter, cost);
    },
  ],
  // Primal Prayers.
  [
    /^You may cast (.+? spells(?: with .+?)?) by paying (.+?) rather than paying their mana costs\.( If you cast a spell this way, you may cast it as though it had flash\.)?$/,
    (m, env) => {
      const b = new Binder(env);
      const cost = costOf(`pay ${m[2]}`, b);
      const filter = spellsLike(m[1]!, b);
      return cost && filter && forSpells(filter, cost, m[3] ? { flash: true } : {});
    },
  ],
  // Invigorate, Reverent Silence, Skyshroud Cutter.
  [
    /^If (.+?), rather than pay ~'s mana cost, you may have (an opponent|each other player) gain (\d+) life\.$/,
    (m, env) => {
      const condition = parseCondition(m[1]!, new Binder(env));
      return condition && { type: 'cast_option', id: 'alt', kind: 'alternative', cost: { other: [{ type: 'gain_life_others', who: m[2] === 'an opponent' ? 'opponent' : 'opponents', amount: Number(m[3]) }] }, condition };
    },
  ],
  // Foil, Hand of Emrakul.
  [
    /^You may ((?:discard|sacrifice|exile) .+?) rather than pay ~'s mana cost\.$/,
    (m, env) => {
      const cost = costOf(m[1]!, new Binder(env));
      return cost && { type: 'cast_option', id: 'alt', kind: 'alternative', cost };
    },
  ],
  // Tegwyll's Scouring, Molten Exhale: "as though it had flash by tapping three …", "… if you behold a Dragon as an additional cost to cast it".
  [
    /^You may cast ~ as though it had flash (?:by tapping (.+?) in addition to paying its other costs|if you (behold an? [A-Z]\w+) as an additional cost to cast it)\.$/,
    (m, env) => {
      const cost = costOf(m[1] ? `tap ${m[1]}` : m[2]!, new Binder(env));
      return cost && { type: 'cast_option', id: 'flash', kind: 'additional', cost, flash: true };
    },
  ],
];
export function alternativeCostLine(text: string, env: GrammarEnv): AbilityNode[] | null {
  for (const [re, read] of LINES) {
    const m = re.exec(text);
    const effect = m && read(m, env);
    if (effect) return [{ kind: 'static', text: '', effect } as unknown as AbilityNode];
  }
  return null;
}

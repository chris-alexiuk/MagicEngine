import type { Line } from './referee.js';
import type { Model } from './study.js';

/**
 * How the star gets there: the lines of many games sorted into a tree — which way to the star, how the card for it was come by,
 * what paid for it — and how often each card had a part in one.
 */
export interface Branch { name: string; share: number; branches: Branch[] }
export interface Families {
  games: number;
  /** Of these games, the share that got there. */
  reached: number;
  tree: Branch[];
  /** Card → the share of the lines that got there it was used in. */
  used: Record<string, number>;
  /** Card → the share of the lines it was looked for in: used, and neither in the opening hand nor drawn. Where two would do, the first in the list is found. */
  looked: Record<string, number>;
  /** Share of the lines that countered or bounced a spell or rock of one's own, and the like. */
  tricks: Record<string, number>;
  /** Spells cast on the last turn, on average; and how often three or more. */
  spells: { mean: number; three: number };
  /** Average chance of the key spell to find the star (another creature in the library halves it). */
  turns: Record<string, number>;
}

export function families(lines: readonly Line[], model: Model): Families {
  const name = (i: number): string => model.study.main[i] ?? '';
  const sheet = (i: number) => model.sheets[i];
  const won = lines.filter((l) => l.value > 0 && (l.moves[l.moves.length - 1]?.goal ?? -1) >= 0);
  const short = (n: string): string => n.split(',')[0]!;
  const me = short(model.study.commanders[0]!), star = short(model.study.star);
  const count = new Map<string, number>(), used = new Map<string, number>(), looked = new Map<string, number>(), tricks = new Map<string, number>(), turns = new Map<string, number>();
  let spells = 0, three = 0;
  const add = (m: Map<string, number>, k: string): void => { m.set(k, (m.get(k) ?? 0) + 1); };
  for (const l of won) {
    const last = l.moves[l.moves.length - 1]!;
    const goal = model.goals[last.goal] ?? '';
    const key = model.sheets.find((s) => s.goal === goal)!;
    const way = key.kind === 'poly' ? `${me} becomes ${star}` : key.kind === 'staff' || key.kind === 'cauldron' ? key.name : key.kind === 'reanimate' ? 'From the graveyard' : key.kind === 'show' ? 'From the hand' : goal; // (another plan goes by its name)
    const hand = new Set([...l.order.slice(0, 8), ...l.moves.flatMap((m) => m.drew)]);
    const at = model.study.main.indexOf(goal);
    const how = l.moves.some((m) => m.op === 'cast' && m.b < 200 && sheet(m.a)?.kind === 'beseech' && name(m.b) === goal) ? 'cast by Beseech the Mirror' : hand.has(at) ? 'drawn' : 'looked for';
    // What it was paid with: the strongest mana the line used.
    const cards = [...new Set(l.moves.flatMap((m) => [m.a, ...(m.op === 'cast' && m.b < 200 ? [m.b] : [])]))].filter((i) => name(i));
    const kinds = cards.map((i) => sheet(i)!);
    const mana = kinds.some((s) => s.kind === 'jeska') ? "Jeska's Will" : kinds.some((s) => s.kind === 'ritual' || s.kind === 'filth') ? 'rituals' : kinds.some((s) => s.kind === 'led') ? "Lion's Eye Diamond" : kinds.some((s) => s.tags.includes('fast mana') && s.kind === 'rock') ? 'fast rocks' : kinds.some((s) => s.tags.includes('fast land')) ? 'fast lands' : 'lands and small rocks';
    add(count, way); add(count, `${way}|${goal}`); add(count, `${way}|${goal}|${how}`); add(count, `${way}|${goal}|${how}|${mana}`);
    for (const i of cards) { add(used, name(i)); if (!hand.has(i) && name(i) !== model.study.star) add(looked, sheet(i)!.kind === 'poly' ? 'a Polymorph of any name' : name(i)); }
    const own = new Set<string>();
    for (const m of l.moves) { if (m.op === 'daze' || m.op === 'trick') own.add(`${name(m.a)} on your own spell`); if (m.op === 'chain') own.add('Chain of Vapor on your own rocks'); if (m.op === 'led' || (m.op === 'cast' && m.c > 0 && m.c < 4)) own.add("Lion's Eye Diamond cracked"); if (m.op === 'recast') own.add(`${me} cast again`); }
    for (const t of own) add(tricks, t);
    let end = 0;
    l.moves.forEach((m, i) => { if (m.op === 'end' || m.op === 'upkeep') end = i + 1; });
    const cast = l.moves.slice(end).reduce((n, m) => n + (['cast', 'recast', 'goal', 'claw'].includes(m.op) ? (m.op === 'claw' || (m.op === 'goal' && ['staff', 'cauldron'].includes(key.kind)) ? 0 : m.b < 200 && sheet(m.a)?.kind === 'beseech' ? 2 : 1) : ['trick', 'daze'].includes(m.op) ? 2 : 0), 0);
    spells += cast; if (cast >= 3) three++;
    add(turns, String(1 + l.moves.filter((m) => m.op === 'end' || m.op === 'upkeep').length));
  }
  const n = won.length || 1;
  const under = (prefix: string, depth: number): Branch[] => [...count].filter(([k]) => k.split('|').length === depth && (depth === 1 || k.startsWith(`${prefix}|`))).sort((a, b) => b[1] - a[1]).map(([k, c]) => ({ name: k.split('|')[depth - 1]!, share: c / n, branches: under(k, depth + 1) }));
  const share = (m: Map<string, number>): Record<string, number> => Object.fromEntries([...m].sort((a, b) => b[1] - a[1]).map(([k, c]) => [k, c / n]));
  return { games: lines.length, reached: won.length / lines.length, tree: under('', 1), used: share(used), looked: share(looked), tricks: share(tricks), spells: { mean: spells / n, three: three / n }, turns: share(turns) };
}

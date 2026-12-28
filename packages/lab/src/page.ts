import { readFileSync } from 'node:fs';
import { alongside, policyFair, policyGiven, weights } from './analysis.js';
import type { Families } from './families.js';
import { CHANCES, OPS } from './referee.js';
import { listed, RACED, waited, WAYS, type RacedList } from './race.js';
import { report, roleOf, type Report } from './report.js';
import { plain, type Mean, type Runs } from './run.js';
import { total } from './sheets.js';
import { STILLS, pace, partsOf, worth } from './strength.js';
import { BLANK, LEVEL } from './study.js';
import { LAST, listsOf, missing, weighed, type Dealing, type Known, type Long, type Odd, type Refereed, type Sure, type Swap, type Threat } from './suite.js';

/** The page of a study: the report, the solver as WebAssembly to try hands with, and what there is to say about it. */

interface HandsFile { size: number; count: number; values: number[][]; halves?: number[][] }
const short = (n: string): string => n.split(',')[0]!;
const pct = (x: number, d = 0): string => `${(100 * x).toFixed(d)}%`;
/** Hands dealt and played to the end against what the same hands were counted at. */
const dealtOut = (d: Dealing): string => {
  const told = (v: number[]): string => list(v.map((x) => pct(x, 1))), at = ['with nobody answering', 'through one answer', 'through two answers'], many = (n: number): string => n.toLocaleString('en');
  const hands = d.n.every((n) => n === d.n[0]) ? many(d.n[0]!) : `${many(Math.min(...d.n))} (${many(d.n[1]!)} for one answer)`;
  // (Beyond twice the error, it isn't chance.)
  const kind = d.counted.flatMap((c, i) => (c - d.played[i]! > 2 * d.error[i]! ? [`${(100 * (c - d.played[i]!)).toFixed(1)} percentage points ${at[i]}`] : []));
  return `Random sevens were also dealt out and played, one card after the other, without knowing the next: ${hands}. A win came ${told(d.played)} of the time (through none, one and two answers); counted, the same hands come to ${told(d.counted)}. Chance alone can put the two ${list(d.error.map((e) => (200 * e).toFixed(1)))} percentage points apart.${kind.length ? ` So the odds here are a little kind: by about ${list(kind)}.` : ''}`;
};
/** Hands counted again with many times the samples. */
const sureOut = (s: Sure): string => {
  const told = (v: number[]): string => list(v.map((x) => pct(x, 1)));
  return `Which play is best is judged by a few samples of what may come. That can make a hand look better than it is, or miss its best play, so a chance of a win is told as the middle of two counts, one that errs each way. ${s.n.toLocaleString('en')} random sevens counted again with many times the samples come to ${told(s.worth)} (through none, one and two answers; give or take ${(100 * Math.max(...s.apart)).toFixed(1)} percentage points). Counted as here, they come to ${told(s.counted)}.`;
};
/** A strength, as it is said: of a hundred. */
const hundred = (x: number): string => (100 * x).toFixed(0);
const SHORT: Record<string, string> = { field: 'All', turbo: 'Turbo', midrange: 'Mid', disruption: 'Disr.', balanced: 'Mixed', mirror: 'Mirror' };
const AT: Record<string, string> = { field: 'the field', turbo: 'turbo', midrange: 'midrange', disruption: 'disruption', balanced: 'one of each', mirror: 'the mirror' };
const NAME: Record<string, string> = { field: 'The field', turbo: 'Turbo', midrange: 'Midrange', disruption: 'Disruption', balanced: 'One of each', mirror: 'Mirror' };
const list = (names: readonly string[], and = 'and'): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${and} ${names[names.length - 1]}`);

export function page(runs: Runs, here: string): string {
  const { setup } = runs, { study } = setup;
  const r = report(runs);
  const { model, config } = setup.config(study.main, weighed(study), -1, { ...LEVEL, soft: 20_000, budget: 300_000, picks: 6 });
  const wasm = readFileSync(`${here}dist/solver.wasm`);
  const places = (f: (kind: string, dest: number) => boolean): number[] => model.sheets.flatMap((s, i) => (f(s.kind, s.dest) ? [i] : []));
  const keeps = r.strength ? keepsOf(runs, r) : null;
  const data = {
    ...r, me: short(study.commanders[0]!), him: short(study.star), free: !total(setup.all.commanders[0]!.cost), slow: study.slow ?? null, last: NUMBER[LAST],
    // (Runs that weren't made leave their part of the page out.)
    swaps: ['one', 'two'].every((id) => runs.has(`swaps/${id}-size4`)) ? { one: swapOf(runs, 'one', r), two: swapOf(runs, 'two', r) } : null,
    pods: runs.has('pods4-3') && runs.has('podcards/0') ? podsOf(runs) : null, race: runs.has('race/now/field') ? raceOf(runs) : null, keeps, plans: { rows: plansOf(runs, r) },
    text: { ...texts(runs, r), draws: keeps && study.slow ? drawn(keeps.rows, study.slow) : null },
    odd: runs.has('odd') ? runs.read<Odd[]>('odd').map((x) => ({ kind: x.kind, share: x.share, worth: x.worth, hand: x.hand, layers: x.layers, with: x.with, without: x.without, first: study.main.indexOf(x.first), steps: x.moves.map((m) => [OPS.indexOf(m.op), m.a, m.b, m.c, m.goal, m.set, CHANCES.indexOf(m.chance), m.drew]) })) : [],
    solver: {
      wasm: wasm.toString('base64'), config: Buffer.from(config.buffer, config.byteOffset, config.byteLength).toString('base64'), list: study.main, protections: model.protections, goals: model.goals.map((g, i) => (i >= 24 ? g ?? null : null)),
      questions: weighed(study).length, top: places((k, d) => k === 'tutor' && d === 1), beseech: places((k) => k === 'beseech'), first: study.show ?? study.main.slice(1, 8),
    },
  };
  const round = (_: string, v: unknown): unknown => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1e5) / 1e5 : v);
  const w = study.words ?? { he: 'it', him: 'it', his: 'its' };
  const said: Record<string, string> = { ...w, title: study.title ?? study.name, about: study.about ?? `How likely a deck is to have ${study.star} at work by turn ${study.turns}, from every size of hand and through disruption; what each card adds to that, which swaps help, and a tester for hands.`, He: w.he[0]!.toUpperCase() + w.he.slice(1), slow: study.slow ?? '' };
  return readFileSync(`${here}page/page.html`, 'utf8').replace(/\{\{(\w+)\}\}/g, (all, k: string) => said[k] ?? all).replace('/*DATA*/', () => JSON.stringify(data, round).replace(/</g, '\\u003c'));
}

/** What counts as a win, in words: of the plans that do, those that are in the list. */
function wins(runs: Runs): { are: string; one: string; others: string[] } {
  const { study } = runs.setup, others = (study.wins ?? []).filter((w) => study.backups?.find((b) => b.label === w)?.cards.some((c) => study.main.includes(c)));
  return { are: list([short(study.star), ...others], 'or'), one: others.length ? 'a win' : short(study.star), others };
}

const mean = (h: HandsFile, o: number): number => h.values.reduce((x, v) => x + v[o]!, 0) / h.count;

function swapOf(runs: Runs, id: 'one' | 'two', r: Report) {
  const s = runs.read<Swap>(`swaps/${id}`), o = id === 'one' ? 1 : 2, { study, all } = runs.setup;
  // The gain is measured on the hands both lists were dealt, and added to what is known best.
  const three = (h: HandsFile): HandsFile => ({ ...h, values: h.values.map((v) => v.slice(0, 3)), ...(h.halves ? { halves: h.halves.map((v) => v.slice(0, 3)) } : {}) });
  const base = new Map([7, 6, 5, 4].map((z) => [z, three(runs.read<HandsFile>(`base${z}`))]));
  const swapped = [7, 6, 5, 4].map((z) => { const h = three(runs.read<HandsFile>(`swaps/${id}-size${z}`)), n = Math.min(h.values.length, base.get(z)!.values.length); return { ...h, count: n, values: h.values.slice(0, n), ...(h.halves ? { halves: h.halves.slice(0, n) } : {}) }; });
  const asItIs = swapped.map((h) => { const b = base.get(h.size)!; return { ...h, values: b.values.slice(0, h.count), ...(b.halves ? { halves: b.halves.slice(0, h.count) } : {}) }; });
  const before = r.odds.policy.value, a = policyFair(swapped).value, b = policyFair(asItIs).value, after = before.map((x, i) => x + a[i]! - b[i]!);
  // (Other hands than those the swaps were chosen by, so the choice can't flatter itself.)
  const seven = r.odds.seven[o]!, gain = [0, 1, 2].map((i) => mean(swapped[0]!, i) - mean(asItIs[0]!, i));
  // At a table of what is played, going second, and by turn six: both lists from the same hands.
  const at = (name: string): number => mean(runs.read<HandsFile>(name), 0);
  const met = (which: string): number | null => (runs.has(`swaps/${which}-tables`) && runs.has('pods7-1') ? at(`swaps/${which}-tables`) : null);
  const mine = met(id), other = met(id === 'one' ? 'two' : 'one');
  const table = mine === null ? '' : ` Against the field, going second, a random seven goes from ${pct(at('pods7-1'), 1)} to ${pct(mine, 1)}${other !== null && other > mine + 0.01 ? `; the list for ${id === 'one' ? 'two answers' : 'one answer'} does better there, ${pct(other, 1)}` : ''}.`;
  const strong = (name: string, only?: ReadonlySet<number>): number => { const p = runs.read<Long>(`long/${name}`), rows = p.by.filter((_, i) => !only || only.has(p.ids[i]!)); return rows.reduce((n, b) => n + worth(partsOf(b), STILLS[1]), 0) / rows.length; };
  const four = runs.has(`long/${id}`) ? ` The strength of a random seven goes from ${hundred(strong('field-7', new Set(runs.read<Long>(`long/${id}`).ids)))} to ${hundred(strong(id))}.` : '';
  // How far fewer swaps go: the best cards first.
  const fewer = [4, 8, 12, 16].filter((k) => k < s.in.length && runs.has(`swaps/${id}-${k}`)).map((k, i) => { const x = pct(runs.read<Swap>(`swaps/${id}-${k}`).mean[o]! / s.mean[o]!); return i ? `${k} bring ${x}` : `${k} swaps alone bring ${x} of the gain`; });
  const least = runs.has(`swaps/${id}-4`) && s.in.length > 4 ? runs.read<Swap>(`swaps/${id}-4`) : null, start = least && least.in.every((c) => s.in.includes(c)) && least.out.every((c) => s.out.includes(c)) ? ` The four to start with: ${list(least.in)} for ${list(least.out)}.` : '';
  const steps = fewer.length ? ` ${fewer.join(', ')}.${start}` : '';
  // What that makes the list of, by kind.
  const kind = (c: string): string => (c === study.star ? 'star' : roleOf(all.sheets.find((x) => x.name === c)!));
  const many = (k: string, cards: readonly string[]): number => cards.filter((c) => kind(c) === k).length;
  const kinds = [['land', 'lands'], ['mana', 'other mana'], ['way', `ways to ${study.words?.him ?? 'it'}`], ['tutor', 'tutors'], ['protection', 'protection']].map(([k, name]) => `${name} ${many(k!, study.main)} to ${many(k!, s.main)}`).join(', ');
  return {
    out: s.out, in: s.in, before, after, gain, kinds: `By kind: ${kinds}.`,
    say: `${s.in.length} swaps take a win from ${pct(before[o]!)} to ${pct(after[o]!)} ${o === 1 ? 'through one answer' : 'through two'}, mulliganing for that. From a random seven it goes from ${pct(seven, 1)} to ${pct(seven + gain[o]!, 1)}.${table}${four}${steps}`,
    notes: [...(study.swapNotes ?? []), 'The best list found, not surely the best there is: cards were weighed one by one, then again in the list that came out, and each package was counted whole.'],
  };
}
const NUMBER = ['none', 'one', 'two', 'three', 'four', 'five', 'six'];

function podsOf(runs: Runs) {
  const { pods, kinds, field, study } = runs.setup;
  const odds = new Map([7, 6, 5, 4].map((z) => [z, runs.read<HandsFile>(`base${z}`)]));
  const rows = pods.map((p, i) => {
    const seven: number[] = [], best: number[] = [], answers: number[] = [], spread: number[][] = [], met: [string, number][][] = [];
    for (const seat of [0, 1, 2, 3]) {
      // Whether a hand is kept goes by its odds through none, one and two answers, weighed the way this table bears them out;
      // what it comes to is what happens at the table, on draws the odds have not seen.
      const sizes = [7, 6, 5, 4].map((z) => runs.read<HandsFile>(`pods${z}-${seat}`)).map((h) => {
        const known = h.values.map((_, j) => odds.get(h.size)!.values[j]!.slice(0, 3)), w = weights(known, h.values.map((v) => v[i]!));
        return { size: h.size, count: h.count, values: h.values.map((v) => [v[i]!]), expected: known.map((x) => w.reduce((n, b, o) => n + b * x[o]!, 0)) };
      });
      best.push(policyGiven(sizes));
      seven.push(sizes[0]!.values.reduce((x, v) => x + v[0]!, 0) / sizes[0]!.count);
      const f = runs.setup.seat(seat).facts.find((x) => x.pod === p.name)!;
      answers.push(f.answers); spread.push(f.spread); met.push(Object.entries(f.met).slice(0, 5));
    }
    const lists = listsOf(p.from);
    const who = p.name === 'field' ? `Any of ${field.length} lists, as often as they are played.` : p.name === 'mirror' ? 'Three times this list.' : p.name === 'balanced' ? 'One turbo, one midrange, one disruption.' : `Any of ${lists.join(', ')}.`;
    return { name: NAME[p.name] ?? p.name, short: SHORT[p.name] ?? p.name, seven, best, answers, spread, met, who };
  });
  const protections: { name: string; in: boolean; gain: number[] }[] = [];
  for (let i = 0; runs.has(`podcards/${i}`); i++) { const c = runs.read<Mean & { card: string }>(`podcards/${i}`); protections.push({ name: c.card, in: study.main.includes(c.card), gain: c.mean }); }
  protections.sort((a, b) => b.gain[0]! - a.gain[0]!);
  return { rows, protections, kinds, threats: runs.has('threats') ? runs.read<Threat[]>('threats').filter((t) => t.cost > 2 * t.error).slice(0, 8) : [] };
}

/** The lists against opponents who go for it too (race.ts): how often each wins first, and what single cards do for that. */
function raceOf(runs: Runs) {
  const { study } = runs.setup, lists = listed(runs).filter((l) => runs.has(`race/${l.name}/field`));
  const avg = (x: readonly number[]): number => x.reduce((a, b) => a + b, 0) / Math.max(1, x.length), games = (name: string, pod: string, as = ''): RacedList['games'] => runs.read<RacedList>(`race/${name}/${pod}${as}`).games;
  const against = (name: string, pod: string, as = ''): { won: number; gain: number; error: number } => { const a = games(name, pod, as), b = games('now', pod, as), d = a.map((g, i) => g.won - b[i]!.won), m = avg(d); return { won: avg(b.map((g) => g.won)) + m, gain: m, error: Math.sqrt(avg(d.map((x) => (x - m) ** 2)) / d.length) }; };
  const pods = runs.setup.pods.filter((p) => lists.every((l) => runs.has(`race/${l.name}/${p.name}`)));
  const file = (card: string, pod: string): string => `race/cards/${(card === BLANK ? 'none' : card).replace(/[^A-Za-z]+/g, '-')}/${pod}`, alone = (study.race?.cards ?? []).filter((c) => RACED.every((p) => runs.has(file(c, p))));
  const card = (name: string): { name: string; by: number[]; all: number; error: number } => {
    const by = RACED.map((p) => { const none = runs.read<{ won: number[] }>(file(BLANK, p)).won; return runs.read<{ won: number[] }>(file(name, p)).won.flatMap((w, i) => (w >= 0 && none[i]! >= 0 ? [w - none[i]!] : [])); }), all = by.flat(), m = avg(all);
    return { name, by: by.map(avg), all: m, error: Math.sqrt(avg(all.map((x) => (x - m) ** 2)) / all.length) };
  };
  const now = pods.map((p) => games('now', p.name)), through = runs.setup.pods.map((p) => [0, 1, 2, 3].map((s) => runs.setup.race(p.name, s).tries)).flat(), total = (f: (t: (typeof through)[number]) => number[]): number => through.reduce((n, t) => n + avg(f(t)), 0), mirror = pods.some((p) => p.name === 'mirror') ? avg(games('now', 'mirror').map((g) => g.won)) : null;
  // What became of the cards that only bring cards, over all the lists and tables.
  const a = study.after, got = waited(lists.flatMap((l) => pods.flatMap((p) => games(l.name, p.name)))), kinds = a ? Object.entries(a.waits).flatMap(([name, k]) => { const [x, y] = k === 7 ? [got[0]!, got[1]!] : [got[2]!, got[3]!], [n, now, next, lost] = x.map((v, i) => v + y[i]!) as [number, number, number, number]; return n ? [`${name}, once it resolves, goes on to win ${pct((now + next) / n)} of the time (${pct(now / n)} at that end step), and loses the game before it can ${pct(lost / n)}`] : []; }) : [];
  const slowly = a && kinds.length ? `${list(Object.keys(a.waits))} only bring cards, at the end step. With ${list([...a.flash, ...a.extra], 'or')} among them and the mana for it you win there; if not, you pass the turn with seven cards (${Object.keys(a.waits).filter((c) => a.waits[c] === 5).map((c) => `five with ${c}, one of them to get rid of it`).join('; ')}), have to live through a round, and fight for the win on your next turn. Theirs work the same way. ${kinds.join('. ')}.` : null;
  return {
    lists: lists.map((l) => ({ label: l.label, out: l.out, into: l.into })), names: RACED.map((p) => SHORT[p] ?? p),
    rows: pods.map((p) => ({ name: NAME[p.name] ?? p.name, at: lists.map((l) => against(l.name, p.name)), seats: [0, 1, 2, 3].map((s) => avg(games('now', p.name).filter((g) => g.seat === s).map((g) => g.won))) })),
    cards: alone.map(card).sort((a, b) => b.all - a.all),
    say: 'Here the others go for it too. Each plays a real list: lands, mana, a tutor for what is missing, and as soon as it has the cards and the mana for one of its own ways to win, it goes, with whatever it holds to protect it. The other two answer with what they have. What gets past them is yours to stop with the cards you still hold, or the game is over. They can use Mental Misstep on your rituals and tutors, too.',
    lines: [
      `Of a hundred games, so many are won first by you, over all four seats and with mulligans. In small print: the change from the list as it is, in games of a hundred.`,
      ...(study.race?.notes ?? []),
      `Of what the others try, ${pct(total((t) => t.through) / total((t) => t.tried))} gets past the other two. You face ${avg(now.flat().map((g) => g.faced)).toFixed(1)} of those in a game and stop ${pct(avg(now.flat().map((g) => g.held)) / avg(now.flat().map((g) => g.faced)))} of them.${mirror === null ? '' : ` Against three copies of itself the list wins ${pct(mirror)}; a fair table would come to a little under 25%, as some games have no winner by turn ${NUMBER[LAST]}.`}`,
      ...(slowly ? [slowly] : []),
      ...WAYS.flatMap((w) => w.pods.map((p) => ({ p, some: lists.filter((l) => runs.has(`race/${l.name}/${p}${w.as}`)) })).filter((x) => x.some.length > 1).map(({ p, some }) => `${w.q.trap ? 'If Mindbreak Trap were always free' : w.q.off === 0 ? 'If nothing had to be kept to get rid of a Necrodominance' : 'If those who can answer did so three times in five'}, against ${AT[p] ?? p}: ${some.map((l) => `${study.candidates?.some((c) => l.label.startsWith(c)) ? l.label : `${l.label[0]!.toLowerCase()}${l.label.slice(1)}`} ${pct(against(l.name, p, w.as).won, 1)}`).join('; ')}.`)),
    ],
  };
}

/** How strong hands are, table by table: a win, a hand kept for the slow plan, and the next hand (strength.ts). */
function keepsOf(runs: Runs, r: Report) {
  const { study } = runs.setup, { tables } = r.strength!;
  const feed = study.slow && runs.setup.all.sheets.find((s) => s.feed && study.backups!.find((b) => b.label === study.slow)!.cards.includes(s.name))?.feed;
  return {
    stills: STILLS,
    rows: tables.map((t) => {
      // Cards it draws from my turn two to my turn four: if they pay with what they have to spare, and if nobody does.
      const seats = feed ? [0, 1, 2, 3].map((s) => runs.setup.fed(t.name, s, feed)) : [], two = (x: readonly number[]): number => x[2]! + x[3]!;
      const avg = (f: (x: (typeof seats)[number]) => number): number => seats.reduce((n, x) => n + f(x), 0) / Math.max(1, seats.length);
      return { name: NAME[t.name] ?? t.name, short: SHORT[t.name] ?? t.name, at: AT[t.name] ?? t.name, draws: feed ? [avg((x) => two(x.mean)), avg((x) => two(x.most))] : null, win: t.win, slow: t.hands.slow ? t.slow : null, free: t.free, onward: t.onward, n: t.hands };
    }),
  };
}

/** What the slow plan draws, in words. */
function drawn(rows: ReturnType<typeof keepsOf>['rows'], slow: string): string | null {
  const [field, ...others] = rows.filter((r) => r.draws), two = (r: (typeof rows)[number], and: string): string => `${r.draws![0]!.toFixed(1)}${and}${r.draws![1]!.toFixed(1)}`;
  return field ? `From your second turn to your fourth, ${slow} draws ${two(field, ' cards in the field if they pay whenever they have the mana to spare, and ')} if they never pay. ${others.map((r) => `${r.name}: ${two(r, ' and ')}`).join('. ')}.` : null;
}

function plansOf(runs: Runs, r: Report) {
  const star = short(r.star), slow = runs.setup.study.slow;
  const label: Record<string, string> = { star0: star, t1: 'A win on turn one', 'Mystic Remora': 'Mystic Remora on turn one', keep: `${slow} with a spell to protect it`, either: `A protected win, or a protected ${slow}` };
  const rows = r.plans.ids.map((id, i) => ({ name: label[id] ?? id, seven: r.plans.seven[i]!, along: r.plans.along[i]!, best: r.plans.best[i]! }));
  for (const b of missing(runs.setup.study)) {
    const file = (z: number): string => `plans/${b.label.replace(/[^A-Za-z]+/g, '-')}-${z}`;
    if (!runs.has(file(4))) continue;
    const sizes = [7, 6, 5, 4].map((z) => runs.read<HandsFile>(file(z)));
    rows.push({ name: `${b.label}, if it were in the list`, seven: mean(sizes[0]!, 1), along: alongside(sizes)[1]!, best: policyFair(sizes).value[1]! });
  }
  return rows;
}

/** The cards the list would miss most, or least: what cutting them costs. */
function cut(r: Report, sign: 1 | -1, n: number): string {
  return r.cards.filter((c) => c.in && c.gone && (sign < 0 || (!c.closes && c.role !== 'other plan'))).sort((a, b) => sign * (a.gone![1]! - b.gone![1]!)).slice(0, n).map((c) => (sign < 0 ? `${short(c.name)} (${(100 * c.gone![1]!).toFixed(1)})` : short(c.name))).join(', ');
}

function texts(runs: Runs, r: Report) {
  const { study } = runs.setup, P = r.odds.policy, v = P.value, W = wins(runs), slow = study.slow;
  const top = (f: (c: Report['cards'][number]) => number, n: number): string[] => r.cards.filter((c) => c.in && !c.closes && c.role !== 'star').sort((a, b) => f(b) - f(a)).slice(0, n).map((c) => c.name);
  const { tree } = r, me = short(study.commanders[0]!), star = short(study.star);
  const { he, him } = study.words ?? { he: 'it', him: 'it' };
  const phrase = (name: string): string => (name === `${me} becomes ${star}` ? `by turning ${me} into ${him}` : name.startsWith('From') ? name.toLowerCase() : `with ${name}`);
  const way = (f: Families): string => f.tree.slice(0, 4).map((b) => `${pct(b.share)} ${phrase(b.name)}`).join(', ');
  const played = (names: readonly string[]): Refereed[] => names.filter((o) => runs.has(`referee-${o}`)).map((o) => runs.read<Refereed>(`referee-${o}`)), whole = (r: readonly Refereed[]): number => r.reduce((n, x) => n + x.lines, 0);
  const later = played(runs.setup.pods.map((p) => `long/${p.name}`)), lists = played(['list/one', 'list/two']), ref = [...played(['0', '1', 'slow']), ...later, ...lists];
  const many = (x: number): string => x.toLocaleString('en'), more = list([whole(later) ? `${many(whole(later))} of them come from games played on` : '', whole(lists) ? `${many(whole(lists))} from the better lists` : ''].filter((x) => x));
  const lines = whole(ref), through = ref.reduce((n, x) => n + x.through, 0), left = ref.reduce((n, x) => n + Object.values(x.left).reduce((a, b) => a + b, 0), 0);
  // What the odds of an average seven lose, in percentage points, if something about the count is otherwise; on the same hands and draws.
  const base = runs.read<HandsFile>('base7');
  const lose = (name: string, o: number): string | null => { if (!runs.has(name)) return null; const h = runs.read<HandsFile>(name); return (100 * h.values.reduce((d, x, i) => d + base.values[i]![o]! - x[o]!, 0) / h.count).toFixed(1); };
  const hold = (h: number): number => runs.read<Mean>(`threats/hold-${h}`).mean[0]!;
  const held = runs.has('threats/hold-1') ? ` (Never would make a win ${(100 * hold(0)).toFixed(1)} percentage points likelier, always ${(-100 * hold(1)).toFixed(1)} less likely.)` : '';
  const T = r.tiers, mirror = r.strength?.tables.find((t) => t.name === 'mirror');
  const by2 = 'by the end of your second turn';
  return {
    who: runs.setup.study.byline ?? r.source,
    say: [
      `of games, you have ${W.are} ${by2}, if nobody answers and you mulligan for it as well as can be.`,
      `of games, you have ${W.are} ${by2} with a spell left over to beat an answer, if that is what you mulligan for.`,
      `of games, you have ${W.are} ${by2} through two answers, if that is what you mulligan for.`,
    ],
    alone: r.alone ? [0, 1, 2].map((o) => `${star} alone: ${pct(r.alone!.best[o]!)}.`) : null,
    sizes: [0, 1, 2].map((o) => `An average seven gets there ${pct(P.steps[0]!.kept[o]!, o ? 1 : 0)} of the time, an average six ${pct(P.steps[2]!.kept[o]!, o ? 1 : 0)}: you see seven cards either way. The bars are the chance from that hand on, sending back whatever is worth less than the next one.`),
    tiers: T && [
      `A win: ${W.are} by turn two, with a spell to protect it, is likelier than not. Good enough to keep: not that, but stronger than what a new hand would come to. Everything else goes back.`,
      `Strength is how often a hand has won by turn ${NUMBER[LAST]} at a table of three decks from the field. A win counts for less the later it comes, by a quarter for every round after your second turn, since someone else may have won by then.`,
      `Mulligan like this and you keep a win in ${pct(T.end.win)} of games and a hand that is good enough in ${pct(T.end.keep)}. In the other ${pct(T.end.back)} you are down to four cards that are neither.`,
      `A first seven that is a win has a strength of ${hundred(T.steps[0]!.does.win[2]!)}, one that is good enough ${hundred(T.steps[0]!.does.keep[2]!)}, and one that goes back ${hundred(T.steps[0]!.does.back[2]!)}. A new seven comes to ${hundred(r.strength!.tables[0]!.onward[1]![1]!)}, six cards to ${hundred(r.strength!.tables[0]!.onward[1]![2]!)}.`,
    ],
    cards: [
      ['Power', `How good the card is at what it does best. There are ${slow ? 'four' : 'three'} jobs: a win by turn two if nobody answers, a win by turn two through answers, a win on a later turn at a real table if it hasn’t come by then${slow ? `, and a protected ${slow} by turn two` : ''}. The best card in the list at a job is a 10.`],
      ['Flexibility', 'Its average over all the jobs. High: it helps whatever you are doing. Low: it does one thing.'],
['Opener', `What it adds to the strength of an opening seven; the best card is a 10.${r.rule ? ` Add up your seven and keep ${r.rule.keep[0]} or more, if there is a land or a Mox in it.` : ''}`],
    ],
rule: r.rule && `For the second seven ${r.rule.keep[1]}, for six cards ${r.rule.keep[2]}, for five ${r.rule.keep[3]}. Going by that sum alone, the hand you keep has a strength of ${hundred(r.rule.value)} on average. Counting every line, as the tester does, gets ${hundred(r.rule.best)}, and never mulliganing ${hundred(r.rule.average)}.`,
    best: `Most power: ${top((c) => c.power + c.flex / 100, 6).join(', ')}. Most flexible: ${top((c) => c.flex, 6).join(', ')}. Best in the opener: ${top((c) => c.opener, 6).join(', ')}.`,
    missed: r.cards.some((c) => c.gone) ? `Cut for a card that does nothing, these would be missed most: ${cut(r, -1, 8)}. And least: ${cut(r, 1, 10)}. (In percentage points of a protected win from a random seven. What a card does to stop the others isn’t counted.)` : null,
    closes: 'W marks the cards that win the game once you have what you came for. They stay in, and that part of what they do isn’t scored.',
    tree: tree && [`Of the hands that get there with nobody answering: ${way(tree.any)}.`, `Of the hands that get there through one answer: ${way(tree.one)}.`],
    looked: tree && [tree.any, tree.one].map((f) => `What the tutors go for: ${Object.entries(f.looked).slice(0, 7).map(([k, x]) => `${k} (${pct(x)})`).join(', ')}. Where two would do, the tree has them find the first in the list.`),
    tricks: tree && `${Object.entries(tree.any.tricks).slice(0, 6).map(([k, x]) => `${k}: ${pct(x, x < 0.0995 ? 1 : 0)}`).join('. ')}. ${pct(tree.any.spells.three)} of these turns cast three spells or more, which makes an opposing Mindbreak Trap free.`,
    odd: `Answering your own spell, bouncing your own rocks${runs.setup.all.sheets.some((s) => s.kind === 'led' && study.main.includes(s.name)) ? ', or cracking the Diamond while a tutor looks,' : ''} is worth ${runs.has('notricks7') ? `${lose('notricks7', 0)} percentage points over all hands` : 'a little over all hands'}, but some hands need it. For each trick, a hand it does much for.`,
    tips: study.tips ?? [],
    pairs: 'How much more two cards are worth in the same hand than apart, in percentage points: first by kind, then the pairs that stand out from chance.',
    pods: 'The chance of a win by turn two through what three real opponents have in hand and open, by seat. They use every answer they have on the key spell; you use the protection you hold. Tap a number for more.',
    threats: `At the table: how often one of the three can answer with it on your second turn, counting Mindbreak Trap as free (it is once the key spell is your third). Costs you: how many percentage points likelier a win would be if nobody played it, going second, from a random seven.`,
    keeps: slow && `The strength of a hand that is likelier than not to have a protected ${slow} by turn two, but no win, not even if nobody answers: first if they pay whenever they have the mana to spare, then if nobody ever pays. Beside it a hand that is a win, and what a new seven or six cards would come to; all of it give or take two. The faster the others are, the less a later turn is worth.${mirror ? ` Three others with this very list would let a round go by without a win about ${Math.round(10 * pace(mirror.first))} times in ten.` : ''}`,
    plans: !r.plans.ids.length ? '' : 'Each plan by itself, by turn two: from a random seven, at the hand you keep if you mulligan for a protected win, and if that plan is what you mulligan for.',
    foot: [
      { title: 'What counts', points: [
        `A win is ${W.are}: ${star} once on the battlefield, or once a creature of yours can do what ${he} does${W.others.length ? `; ${list(W.others)} once resolved` : ''}.${(study.wins ?? []).filter((w) => !W.others.includes(w)).map((w) => ` ${w} would count too, but isn’t in the list.`).join('')} How the game is closed from there isn’t counted.`,
        'One answer means: a separate card still castable with what is left while the key spell is on the stack, good against at least half of the answers the field has. A Daze spent for mana protects nothing.',
        'The next card is never known: every number is the average over what you might draw, playing as well as can be without knowing. First mulligan free, then six, five, four, choosing what to keep of seven.',
        ...(r.strength ? [`Strength comes from games played on to turn ${NUMBER[LAST]}: each turn for the best chance by the end of the next one, against what that table can answer with by then. If a win is stopped, the game goes on without the key spell and what was cast for it. For a hand you build here it is told from what the hand can do by turn two and from its cards, by what came of ${r.strength.hands.toLocaleString('en')} others.`] : []),
      ] },
      { title: 'How it was checked', points: [
        `The cards’ rules are read from the engine’s own compiled text.${!lines ? '' : ` ${lines.toLocaleString('en')} lines that got there were played again by the engine, each protection against an answer: ${through === lines ? 'all went through' : `${through} went through${left ? `, ${left} are of a kind it can’t replay yet` : ''}, ${lines - through - left || 'none'} didn’t`}.${more ? ` ${more[0]!.toUpperCase()}${more.slice(1)}.` : ''}`}`,
        ...(runs.setup.study.checks ?? []),
        'Which card stops which spell, and which protection beats that, was played out in the engine for every card of the field, not taken from a list.',
        ...(runs.has('sure') ? [sureOut(runs.read<Sure>('sure'))] : []),
        ...(runs.has('dealt') ? [dealtOut(runs.read<Dealing>('dealt'))] : []),
        'Every hand was judged on eight first draws. A mulligan decided by a few draws is too kind to hands those draws happen to suit; that was measured, by judging on four and counting on the other four, and taken off.',
      ] },
      { title: 'What it leaves out', points: [
        `Lines with Underworld Breach or Praetor’s Grasp, and what opponents do on their own turns: hate they play is counted, a win of theirs is not${slow ? `, nor one that you stop${runs.has('race/now/field') ? ' (but for the section about that)' : ''}. ${slow} is counted for the cards it draws, not for the mana the others pay` : ''}.`,
        `Opponents are dealt from ${runs.setup.field.length} lists of the last year. They keep hands with two to five sources of mana, and leave mana open for an answer half the time.${held}`,
        `Jeska’s Will counts six cards in the fullest hand${runs.has('jeska4') ? ` (with four, a win would be ${lose('jeska4', 1)} percentage points less likely through one answer)` : ''}. If all the hands were dealt again, the odds would move by about half a percentage point, and a card’s score by about half a point.`,
        ...(runs.setup.study.leaves ?? []),
      ] },
    ],
  };
}

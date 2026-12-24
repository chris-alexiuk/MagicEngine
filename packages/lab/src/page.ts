import { readFileSync } from 'node:fs';
import { alongside, policyFair, policyGiven, weights } from './analysis.js';
import type { Families } from './families.js';
import { report, roleOf, type Report } from './report.js';
import { PLAIN, type Mean, type Runs } from './run.js';
import { total } from './sheets.js';
import { SETTINGS } from './study.js';
import { CHANCES, OPS } from './referee.js';
import { listsOf, missing, type Odd, type Refereed, type Swap, type Threat } from './suite.js';

/** The page of a study: the report, the solver as WebAssembly to try hands with, and what there is to say about it. */

interface HandsFile { size: number; count: number; values: number[][]; halves?: number[][] }
const short = (n: string): string => n.split(',')[0]!;
const pct = (x: number, d = 0): string => `${(100 * x).toFixed(d)}%`;
const SHORT: Record<string, string> = { field: 'All', turbo: 'Turbo', midrange: 'Mid', disruption: 'Disr.', balanced: 'Mixed', mirror: 'Mirror' };
const NAME: Record<string, string> = { field: 'The field', turbo: 'Turbo', midrange: 'Midrange', disruption: 'Disruption', balanced: 'One of each', mirror: 'Mirror' };

export function page(runs: Runs, here: string): string {
  const { setup } = runs, { study } = setup;
  const r = report(runs);
  const { model, config } = setup.config(study.main, PLAIN, -1, { ...SETTINGS, soft: 20_000, budget: 300_000, picks: 6 });
  const wasm = readFileSync(`${here}dist/solver.wasm`);
  const places = (f: (kind: string, dest: number) => boolean): number[] => model.sheets.flatMap((s, i) => (f(s.kind, s.dest) ? [i] : []));
  const data = {
    ...r, me: short(study.commanders[0]!), him: short(study.star), free: !total(setup.all.commanders[0]!.cost),
    // (Runs that weren't made leave their part of the page out.)
    swaps: ['one', 'two'].every((id) => runs.has(`swaps/${id}-size4`)) ? { one: swapOf(runs, 'one', r), two: swapOf(runs, 'two', r) } : null,
    pods: runs.has('pods4-3') && runs.has('podcards/0') ? podsOf(runs) : null, plans: { rows: plansOf(runs, r) },
    text: texts(runs, r),
    odd: runs.has('odd') ? runs.read<Odd[]>('odd').map((x) => ({ kind: x.kind, share: x.share, hand: x.hand, with: x.with, without: x.without, first: study.main.indexOf(x.first), steps: x.moves.map((m) => [OPS.indexOf(m.op), m.a, m.b, m.c, m.goal, m.set, CHANCES.indexOf(m.chance), m.drew]) })) : [],
    solver: {
      wasm: wasm.toString('base64'), config: Buffer.from(config.buffer, config.byteOffset, config.byteLength).toString('base64'), list: study.main, protections: model.protections,
      top: places((k, d) => k === 'tutor' && d === 1), beseech: places((k) => k === 'beseech'), first: study.show ?? study.main.slice(1, 8),
    },
  };
  const round = (_: string, v: unknown): unknown => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1e5) / 1e5 : v);
  const w = study.words ?? { he: 'it', him: 'it', his: 'its' };
  const said: Record<string, string> = { ...w, title: study.title ?? study.name, about: study.about ?? `How likely a deck is to have ${study.star} at work by turn ${study.turns}, from every size of hand and through disruption; what each card adds to that, which swaps help, and a tester for hands.`, He: w.he[0]!.toUpperCase() + w.he.slice(1) };
  return readFileSync(`${here}page/page.html`, 'utf8').replace(/\{\{(\w+)\}\}/g, (all, k: string) => said[k] ?? all).replace('/*DATA*/', () => JSON.stringify(data, round).replace(/</g, '\\u003c'));
}

function swapOf(runs: Runs, id: 'one' | 'two', r: Report) {
  const s = runs.read<Swap>(`swaps/${id}`), o = id === 'one' ? 1 : 2, { study, all } = runs.setup;
  // The gain is measured on the hands both lists were dealt, and added to what is known best.
  const swapped = [7, 6, 5, 4].map((z) => runs.read<HandsFile>(`swaps/${id}-size${z}`));
  const asItIs = swapped.map((h) => { const b = runs.read<HandsFile>(`base${h.size}`); return { ...h, values: b.values.slice(0, h.count).map((v) => v.slice(0, 3)), ...(b.halves ? { halves: b.halves.slice(0, h.count) } : {}) }; });
  const before = r.odds.policy.value, a = policyFair(swapped).value, b = policyFair(asItIs).value, after = before.map((x, i) => x + a[i]! - b[i]!);
  // (Other hands than those the swaps were chosen by, so the choice can't flatter itself.)
  const seven = r.odds.seven[o]!, gain = [0, 1, 2].map((i) => swapped[0]!.values.reduce((x, v, j) => x + v[i]! - asItIs[0]!.values[j]![i]!, 0) / swapped[0]!.count);
  // At a table of what is played, going second: both lists from the same hands.
  const at = (name: string): number => { const h = runs.read<HandsFile>(name); return h.values.reduce((x, v) => x + v[0]!, 0) / h.count; };
  const table = runs.has(`swaps/${id}-tables`) && runs.has('pods7-1') ? ` Against what is played, going second, a random seven goes from ${pct(at('pods7-1'), 1)} to ${pct(at(`swaps/${id}-tables`), 1)}.` : '';
  // How far fewer swaps go: the best cards first.
  const fewer = [4, 8, 12, 16].filter((k) => k < s.in.length && runs.has(`swaps/${id}-${k}`)).map((k, i) => { const x = pct(runs.read<Swap>(`swaps/${id}-${k}`).mean[o]! / s.mean[o]!); return i ? `${k} bring ${x}` : `${k} swaps alone bring ${x} of that`; });
  const steps = fewer.length ? ` ${fewer.join(', ')}.` : '';
  // What that makes the list of, by kind.
  const kind = (c: string): string => (c === study.star ? 'star' : roleOf(all.sheets.find((x) => x.name === c)!));
  const many = (k: string, list: readonly string[]): number => list.filter((c) => kind(c) === k).length;
  const kinds = [['land', 'lands'], ['mana', 'other mana'], ['way', `ways to ${study.words?.him ?? 'it'}`], ['tutor', 'tutors'], ['protection', 'protection']].map(([k, name]) => `${name} ${many(k!, study.main)} to ${many(k!, s.main)}`).join(', ');
  return {
    out: s.out, in: s.in, before, after, gain, kinds: `By kind: ${kinds}.`,
    say: `${s.in.length} swaps take ${study.words?.him ?? 'it'} from ${pct(before[o]!)} to ${pct(after[o]!)} ${o === 1 ? 'through one answer' : 'through two'}, mulliganing for that. From a random seven it is ${pct(seven, 1)} and ${pct(seven + gain[o]!, 1)}.${table}${steps}`,
    notes: [...(study.swapNotes ?? []), 'The best list found, not surely the best there is: cards were weighed one by one, then again in the list that came out, and each package was counted whole.'],
  };
}

function podsOf(runs: Runs) {
  const { pods, kinds, field, study } = runs.setup;
  const odds = new Map([7, 6, 5, 4].map((z) => [z, runs.read<HandsFile>(`base${z}`)]));
  const rows = pods.map((p, i) => {
    const seven: number[] = [], best: number[] = [], answers: number[] = [], spread: number[][] = [], met: [string, number][][] = [];
    for (const seat of [0, 1, 2, 3]) {
      // Whether a hand is kept goes by its odds through none, one and two answers, weighed the way this table bears them out;
      // what it comes to is what happens at the table, on draws the odds have not seen.
      const sizes = [7, 6, 5, 4].map((z) => runs.read<HandsFile>(`pods${z}-${seat}`)).map((h) => {
        const by = h.values.map((_, j) => odds.get(h.size)!.values[j]!.slice(0, 3)), w = weights(by, h.values.map((v) => v[i]!));
        return { size: h.size, count: h.count, values: h.values.map((v) => [v[i]!]), expected: by.map((x) => w.reduce((n, b, o) => n + b * x[o]!, 0)) };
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

function plansOf(runs: Runs, r: Report) {
  const label: Record<string, string> = { t1: `${r.star} on turn one`, necro: 'Necropotence', rhystic: 'Rhystic Study', remora: 'Mystic Remora on turn one', something: `${r.star}, Necropotence or Rhystic Study` };
  const rows = r.plans.ids.map((id, i) => ({ name: label[id] ?? id, seven: r.plans.seven[i]!, along: r.plans.along[i]!, best: r.plans.best[i]! }));
  for (const b of missing(runs.setup.study)) {
    const file = (z: number): string => `plans/${b.label.replace(/[^A-Za-z]+/g, '-')}-${z}`;
    if (!runs.has(file(4))) continue;
    const sizes = [7, 6, 5, 4].map((z) => runs.read<HandsFile>(file(z)));
    rows.push({ name: `${b.label}, if it were in the list`, seven: sizes[0]!.values.reduce((x, v) => x + v[1]!, 0) / sizes[0]!.count, along: alongside(sizes)[1]!, best: policyFair(sizes).value[1]! });
  }
  return rows;
}

function texts(runs: Runs, r: Report) {
  const { study } = runs.setup, P = r.odds.policy, v = P.value;
  const by = (o: number): string[] => [...r.cards].filter((c) => c.in).sort((a, b) => b.hand[o]! - a.hand[o]!).map((c) => c.name);
  const { tree } = r, me = short(study.commanders[0]!), star = short(study.star);
  const { he, him } = study.words ?? { he: 'it', him: 'it' };
  const phrase = (name: string): string => (name === `${me} becomes ${star}` ? `by turning ${me} into ${him}` : name.startsWith('From') ? name.toLowerCase() : `with ${name}`);
  const way = (f: Families): string => f.tree.slice(0, 3).map((b) => `${pct(b.share)} ${phrase(b.name)}`).join(', ');
  const ref = [0, 1].filter((o) => runs.has(`referee-${o}`)).map((o) => runs.read<Refereed>(`referee-${o}`));
  const lines = ref.reduce((n, x) => n + x.lines, 0), through = ref.reduce((n, x) => n + x.through, 0), left = ref.reduce((n, x) => n + Object.values(x.left).reduce((a, b) => a + b, 0), 0);
  const plain = runs.has('notricks7') ? runs.read<HandsFile>('notricks7') : null, base = runs.read<HandsFile>('base7');
  const trick = plain ? [0, 1].map((o) => { let d = 0; for (let i = 0; i < plain.count; i++) d += base.values[i]![o]! - plain.values[i]![o]!; return d / plain.count; }) : null;
  const hold = (h: number): number => runs.read<Mean>(`threats/hold-${h}`).mean[0]!;
  const held = runs.has('threats/hold-1') ? ` (Never would make ${him} ${(100 * hold(0)).toFixed(1)} percentage points likelier, always ${(-100 * hold(1)).toFixed(1)} less likely.)` : '';
  return {
    who: runs.setup.study.byline ?? r.source,
    say: [
      `of games, ${he} is on the battlefield by the end of your second turn: nobody answers, and you mulligan for ${him} as well as can be.`,
      `of games, ${he} is there by the end of your second turn with a spell left over to beat an answer, if that is what you mulligan for.`,
      `of games, ${he} is there by the end of your second turn through two answers, if that is what you mulligan for.`,
    ],
    sizes: [0, 1, 2].map((o) => `An average seven gets there ${pct(P.steps[0]!.kept[o]!, o ? 1 : 0)} of the time, an average six ${pct(P.steps[2]!.kept[o]!, o ? 1 : 0)}: you see seven cards either way. The bars are the chance from that hand on, sending back whatever is worth less than the next one.`),
    cards: [0, 1, 2].map((o) => `${by(o).slice(0, 4).join(', ')} do most. For a rule of thumb, add up the points of a seven: with ${r.points.able[o] ? `a land, a way to ${him} or a tutor, and ` : ''}${r.points.keep[o]![0]} points${r.points.able[o] ? '' : ' or more'}, keep it. That alone gets ${pct(r.points.value[o]!, o === 2 ? 1 : 0)}; counting every line gets ${pct(v[o]!, o === 2 ? 1 : 0)}.`),
    key: r.points.unit.map((u) => `Points: one for every ${u > 0.011 ? `${Math.round(100 * u)} percentage points` : 'percentage point'} in your opening hand. In hand: how much the chance rises with the card in place of a blank, with six random others. Slot: what the list loses if that slot is a blank. Share: its fair part of the whole, so that all shares add up to the chance of an average seven. All in percentage points; tap a card for more.`),
    tree: tree && [`Of the hands that get there with nobody answering: ${way(tree.any)}.`, `Of the hands that get there through one answer: ${way(tree.one)}.`],
    looked: tree && [tree.any, tree.one].map((f) => `What the tutors go for: ${Object.entries(f.looked).slice(0, 7).map(([k, x]) => `${k} (${pct(x)})`).join(', ')}. Where two would do, the tree has them find the first in the list.`),
    tricks: tree && `${Object.entries(tree.any.tricks).slice(0, 6).map(([k, x]) => `${k}: ${pct(x, x < 0.0995 ? 1 : 0)}`).join('. ')}. ${pct(tree.any.spells.three)} of these turns cast three spells or more, which makes an opposing Mindbreak Trap free.`,
    odd: `Answering your own spell, or bouncing your own rocks, is worth ${trick ? `${(100 * trick[0]!).toFixed(1)} percentage points over all hands` : 'a little over all hands'}, but some hands need it. For each trick, the hand it did most for.`,
    pairs: 'How much more two cards are worth in the same hand than apart, in percentage points: first by kind, then the pairs that stand out from chance.',
    pods: `The chance that ${he} gets through what three real opponents have in hand and open on your second turn, by seat. They use every answer they have on the key spell; you use the protection you hold. Tap a number for more.`,
    threats: `At the table: how often one of the three can answer with it on your second turn, counting Mindbreak Trap as free (it is once the key spell is your third). Costs you: how many percentage points likelier ${he} would be if nobody played it, going second, from a random seven.`,
    plans: !r.plans.ids.length ? '' : `Mulliganing for ${him}, you have ${him}, Necropotence or Rhystic Study by turn two in ${pct(r.plans.along[r.plans.ids.indexOf('something')]!)} of games.`,
    foot: [
      { title: 'What counts', points: [
        `${star} counts once on the battlefield, or once a creature of yours can do what ${he} does, by the end of your second turn.`,
        'One answer means: a separate card still castable with what is left while the key spell is on the stack, good against at least half of the answers the field has. A Daze spent for mana protects nothing.',
        'The next card is never known: every number is the average over what you might draw, playing as well as can be without knowing. First mulligan free, then six, five, four, choosing what to keep of seven.',
      ] },
      { title: 'How it was checked', points: [
        `The cards’ rules are read from the engine’s own compiled text.${!lines ? '' : ` ${lines.toLocaleString('en')} lines that got there were played again by the engine, each protection against an answer: ${through === lines ? 'all went through' : `${through} went through${left ? `, ${left} are of a kind it can’t replay yet` : ''}, ${lines - through - left || 'none'} didn’t`}.`}`,
        'Which card stops which spell, and which protection beats that, was played out in the engine for every card of the field, not taken from a list.',
        'Every hand was judged on eight first draws. A mulligan decided by a few draws is too kind to hands those draws happen to suit; that was measured, by judging on four and counting on the other four, and taken off.',
        ...(runs.setup.study.checks ?? []),
      ] },
      { title: 'What it leaves out', points: [
        'Lines with Underworld Breach or Praetor’s Grasp, and what opponents do on their own turns: hate they play is counted, a win of theirs before your second turn is not.',
        `Opponents are dealt from ${runs.setup.field.length} lists of the last year. They keep hands with two to five sources of mana, and leave mana open for an answer half the time.${held}`,
        'Jeska’s Will counts six cards in the fullest hand. If all the hands were dealt again, the odds would move by about half a percentage point, and what a card adds in hand by a little under one.',
        ...(runs.setup.study.leaves ?? []),
      ] },
    ],
  };
}

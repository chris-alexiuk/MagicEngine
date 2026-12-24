import { describe, expect, it } from 'vitest';
import { Model, SETTINGS, policy, policyApart, policyBy, policyGiven, settled, traded, weights, Seatmate, answersOf, sit, shapley, together, type Field, type Runs } from '../src/index.js';
import { dice } from '@mtg/sim';
import { find, prepared, study } from './cards.js';

const flat = (size: number, values: number[]) => ({ size, count: values.length, values: values.map((v) => [v]) });

describe('mulligans', () => {
  it('a hand goes back when the next one is worth more; four are kept', () => {
    // Every size: half the hands are worth 1, half 0.
    const p = policy([7, 6, 5, 4].map((s) => flat(s, [0, 1])));
    expect(p.steps.map((s) => s.size)).toEqual([7, 7, 6, 5, 4]);
    expect(p.steps.map((s) => s.from[0])).toEqual([1 - 2 ** -5, 1 - 2 ** -4, 1 - 2 ** -3, 0.75, 0.5]);
    expect(p.steps[0]!.keeps[0]).toBe(0.5);
  });
  it('points that say the truth lose nothing; points that say nothing are no better than keeping', () => {
    const sizes = [7, 6, 5, 4].map((s) => flat(s, [0, 0.2, 0.6, 1]));
    const best = policy(sizes).value[0]!;
    expect(policyBy(sizes.map((s) => ({ ...s, points: [0, 1, 2, 3] })), 0).value).toBeCloseTo(best);
    expect(policyBy(sizes.map((s) => ({ ...s, points: [1, 1, 1, 1] })), 0).value).toBeCloseTo(0.45);
  });
  it('judging a hand by the draws it is counted by flatters it; by others, it doesn’t', () => {
    // Every hand works with half of the draws, and four of them are tried: all hands are the same, so mulligans can't help.
    const rnd = dice('coins'), tried = Array.from({ length: 4000 }, () => Array.from({ length: 4 }, () => Number(rnd() < 0.5)));
    const sizes = [7, 6, 5, 4].map((size) => ({ size, count: 4000, values: tried.map((t) => [(t[0]! + t[1]! + t[2]! + t[3]!) / 4]), halves: tried.map((t) => [(t[0]! + t[1]!) / 2]) }));
    expect(policy(sizes).value[0]).toBeGreaterThan(0.65);
    expect(policyApart(sizes)[0]![0]).toBeCloseTo(0.5, 1);
    expect(policyGiven(sizes.map((s) => ({ ...s, expected: s.values.map(() => 0.5) })))).toBeCloseTo(0.5, 1);
  });
  it('least squares finds what the numbers were made of', () => {
    const x = Array.from({ length: 50 }, (_, i) => [i % 7, (i * i) % 5]);
    expect(weights(x, x.map(([a, b]) => 0.3 * a! - 2 * b!)).map((w) => Math.round(w * 1e6) / 1e6)).toEqual([0.3, -2]);
  });
});

describe('fair shares', () => {
  it('add up to the whole; what only works together is split evenly', () => {
    // The hand works with cards 0 and 1 together, or card 2 alone half the time.
    const worth = (m: number): number => Math.max((m & 3) === 3 ? 1 : 0, m & 4 ? 0.5 : 0);
    const s = shapley(worth);
    expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    expect(s[0]).toBeCloseTo(s[1]!);
    expect(s[5]).toBeCloseTo(0);
    expect(together(worth, 0, 1)).toBeGreaterThan(0.5);
    expect(together(worth, 0, 2)).toBeLessThan(0);
  });
});

describe('opponents', () => {
  const mirror: Field = { name: 'mirror', commanders: study.commanders, main: Object.fromEntries(study.main.map((n) => [n, 1])), entries: 1 };
  const mate = new Seatmate(mirror, find, prepared);
  const wants = new Set(Object.keys(prepared.answers.Polymorph!));
  const met = (turns: number, storm = false) => {
    const rnd = dice(`table ${turns}`);
    const all = Array.from({ length: 1500 }, () => answersOf(sit(mate, turns, rnd, wants, 0.5), 'Polymorph', storm, prepared));
    return { mean: all.reduce((n, a) => n + a.length, 0) / all.length, names: new Set(all.flat().filter((a) => a.free).map((a) => a.name)) };
  };
  it('before their first turn they have only what costs nothing', () => {
    const { names } = met(0);
    expect(names.has('Pact of Negation') && names.has('Force of Negation') && names.has('Force of Will')).toBe(true); // it isn't their turn
    expect(names.has('Fierce Guardianship')).toBe(false); // no commander yet
  });
  it('with more turns behind them they have more; a third spell makes Mindbreak Trap free', () => {
    const [none, one, two] = [met(0), met(1), met(2)];
    expect(one.mean).toBeGreaterThan(none.mean);
    expect(two.mean).toBeGreaterThan(one.mean);
    expect(one.names.has('Fierce Guardianship')).toBe(true);
    expect(one.names.has('Mindbreak Trap')).toBe(false);
    expect(met(1, true).names.has('Mindbreak Trap')).toBe(true);
  });
});

describe('a better list', () => {
  it('keeps its own of two cards that play the same, and of its own what beats more', () => {
    const all = new Model({ ...study, main: [...study.main, ...study.candidates!] }, find, [], SETTINGS, prepared.found);
    const runs = { setup: { study, all, covers: () => true, beats: (c: string) => (c === 'Flusterstorm' ? 0.96 : 0.9) } } as unknown as Runs;
    const swap = (out: string[], into: string[]) => settled(runs, { main: traded(study.main, out, into), out, in: into, n: 0, mean: [], error: [] });
    // Flusterstorm, Divert and Dispel each stop an answer for one blue mana.
    expect(swap(['Flusterstorm'], ['Dispel']).in).toEqual([]);
    expect(swap(['Flusterstorm', 'Firestorm'], ['Dispel', 'Seething Song'])).toMatchObject({ out: ['Firestorm'], in: ['Seething Song'] });
    expect(swap(['Flusterstorm'], ['Seething Song'])).toMatchObject({ out: [expect.not.stringMatching('Flusterstorm')], in: ['Seething Song'] });
  });
});

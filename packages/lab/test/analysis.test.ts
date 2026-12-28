import { describe, expect, it } from 'vitest';
import { exchanged, pace, Model, Reader, SETTINGS, beyond, policy, policyApart, policyBy, policyGiven, rowsOf, scores, settled, tablesOf, tier, tiers, told, features, traded, weights, worth, Seatmate, answersOf, fed, sit, together, type Field, type Known, type Long, type Runs } from '../src/index.js';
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

describe('cards together', () => {
  it('two that only work with each other are worth more together; one that does without them, less', () => {
    // The hand works with cards 0 and 1 together, or with card 2 half the time.
    const worth = (m: number): number => Math.max((m & 3) === 3 ? 1 : 0, m & 4 ? 0.5 : 0);
    expect(together(worth, 0, 1)).toBeGreaterThan(0.5);
    expect(together(worth, 0, 2)).toBeLessThan(0);
    expect(together(worth, 0, 5)).toBeCloseTo(0);
  });
});

describe('three numbers for a card', () => {
  const none = { fast: 0, one: 0, two: 0, long: 0, keep: 0, opener: 0 };
  it('power is the best job, flexibility the average of all; the best card at a job is a 10', () => {
    const all = new Map([['ritual', { ...none, fast: 0.2, one: 0.1, long: 0.05, opener: 0.06 }], ['counter', { ...none, one: 0.05, two: 0.04, long: 0.1, keep: 0.05, opener: 0.03 }], ['idle', none], ['worse', { ...none, one: -0.05, opener: -0.03 }]]);
    const s = scores(all, [...all.keys()]);
    expect(s.get('ritual')).toMatchObject({ power: 10, opener: 10, work: { fast: 10, protected: 5, long: 5, keep: 0 } });
    expect(s.get('ritual')!.flex).toBeCloseTo(5);
    expect(s.get('counter')).toMatchObject({ power: 10, opener: 5, work: { fast: 0, protected: 7.5, long: 10, keep: 10 } });
    expect(s.get('idle')).toMatchObject({ power: 0, flex: 0, opener: 0 });
    expect(s.get('worse')).toMatchObject({ power: 0, opener: -5 });
  });
  it('the slow plan’s own card doesn’t set the scale for the others; a job that wasn’t measured is left out', () => {
    const all = new Map([['study', { ...none, keep: 0.5 }], ['island', { ...none, keep: 0.05 }], ['new', { ...none, fast: 0.1, long: null }]]);
    const s = scores(all, ['study', 'island'], ['study']);
    expect([s.get('study')!.work.keep, s.get('island')!.work.keep]).toEqual([10, 10]);
    expect(s.get('new')!.flex).toBeCloseTo(10 / 3); // of three jobs
  });
});

describe('how strong a hand is', () => {
  // Three sorts of hands, as many of each: a win that comes off on turn two; one with the slow plan, three times in four on turn four; one that never gets there.
  const sorts = [[0.9, 0.9, 0, 0], [0, 0, 0, 0.9], [0, 0, 0, 0]], came = [[0, 1, 0, 0, 0, 0], [0, 0, 0, 0.75, 0, 0], [0, 0, 0, 0, 0, 0]];
  const known = (size: number): Known & { size: number; count: number } => ({ size, count: 30, ids: ['any', 'one', 'two', 'keep'], cards: Array.from({ length: 30 }, (_, i) => [i % 3, 3 + (i % 2)]), kept: [], values: Array.from({ length: 30 }, (_, i) => sorts[i % 3]!) });
  const played: Long = { ids: Array.from({ length: 30 }, (_, i) => i), by: Array.from({ length: 30 }, (_, i) => came[i % 3]!), fed: [], drawn: [] };
  const dealt = [7, 6, 5, 4].flatMap((size) => rowsOf({ known: known(size), played, size })), nothing = [0, 0, 0, 0, 0];
  const land = [true, true, true, false, false], mana = { land, source: land }, t = tablesOf([{ name: 'field', dealt, looked: [], free: [] }], mana, [0.5, 1]).tables[0]!;
  it('a win on a later turn counts for less the likelier somebody else has won by then', () => {
    expect(worth([0.5, 0, 0.4], 1)).toBeCloseTo(0.9);
    expect(worth([0.5, 0, 0.4], 0.5)).toBeCloseTo(0.6);
    expect(told(t.told, features(sorts[0]!, [0], 7, nothing, mana), 0.5)).toBeCloseTo(1);
    expect(told(t.told, features(sorts[1]!, [1], 7, nothing, mana), 0.5)).toBeCloseTo(0.1875); // three rounds in two halves
  });
  it('the slow hand is kept where the game is slow enough, and goes back where it isn’t', () => {
    // Sure that the game goes on: of five cards the slow hand is kept, as four are worth less than its 0.75; of six it isn't, as five are worth more.
    const four = 1.75 / 3, five = (1.75 + four) / 3, six = (1 + 2 * five) / 3;
    expect(t.onward[1]!.slice(2).map((x) => x.toFixed(4))).toEqual([six, five, four].map((x) => x.toFixed(4)));
    // One round in two: it is worth 0.1875, less than any next hand.
    const last = 1.1875 / 3;
    expect(t.onward[0]![3]).toBeCloseTo((1 + 2 * last) / 3);
    expect([t.slow, t.hands.slow]).toEqual([[0, 0, 0, 0, 0], 0]); // (none were looked for)
  });
  it('how likely a round goes by, if the three others are as fast', () => {
    // A tenth of them have won by turn two, and of the rest a fifth on turn three, a tenth on four, none on five.
    const by = [0.1, 0.9 * 0.2, 0.72 * 0.1, 0, 0];
    // Over the rounds after turns two, three and four: half of the three have the turn one is on, half the next one.
    const rounds = [0.9 * 0.8, 0.8 * 0.9, 0.9 * 1].map((x) => x ** 1.5);
    expect(pace(by)).toBeCloseTo((rounds[0]! * rounds[1]! * rounds[2]!) ** (1 / 3));
    // The hands here, sure that the game goes on: a third are wins on turn two; of five cards the slow hand is kept as well.
    expect(t.first[0]).toBeCloseTo(1 / 3 + 2 / 9 + 4 / 27 + (8 / 27) * (1 / 3 + 1 / 9));
  });
  it('a win if that is likelier than not, good enough if it is stronger than the next hand', () => {
    expect([tier(0.6, 0.1, 0.4), tier(0.4, 0.5, 0.4), tier(0.4, 0.3, 0.4)]).toEqual(['win', 'keep', 'back']);
    const x = tiers([7, 6, 5, 4].map(known), nothing, mana, t.told, t.onward[1]!, 1);
    expect(x.steps[0]!.share).toEqual({ win: 1 / 3, keep: 0, back: 2 / 3 });
    expect(x.steps[3]).toMatchObject({ size: 5, share: { win: 1 / 3, keep: 1 / 3, back: 1 / 3 }, slow: 1 });
    expect(x.end.win + x.end.keep + x.end.back).toBeCloseTo(1);
    expect(x.end.back).toBeCloseTo((2 / 3) ** 3 * (1 / 3) * (2 / 3)); // (four cards are a win or nothing)
  });
  it('a hand with no mana is told apart, and one with too many lands', () => {
    // Five lands, a Mox, two spells.
    const m = { land: [1, 1, 1, 1, 1, 0, 0, 0].map(Boolean), source: [1, 1, 1, 1, 1, 1, 0, 0].map(Boolean) }, none = m.land.map(() => 0);
    const of = (cards: number[]): number[] => features([0.5, 0.2, 0, 0.4], cards, cards.length, none, m).slice(-3); // no mana, no land, lands over three
    expect([of([6, 7]), of([5, 6]), of([0, 6]), of([0, 1, 2, 3, 4, 6, 7])]).toEqual([[1, 1, 0], [0, 1, 0], [0, 0, 0], [0, 0, 2]]);
    // The slow plan counts by itself where there is no win.
    expect(features([0.5, 0.2, 0, 0.4], [0], 7, none, m).slice(4, 6)).toEqual([0.4, 0.2]);
  });
  it('what a card brings besides is told apart from what the hand can do by turn two', () => {
    // The same hands; those with card 4 come off a tenth more often on turn two than those with card 3.
    const more = { ...played, by: played.by.map((b, i) => b.map((x, k) => x + (k === 1 ? 0.1 * (i % 2) : 0))) };
    const w = beyond([7, 6, 5, 4].flatMap((size) => rowsOf({ known: known(size), played: more, size })), mana);
    expect(w[4]! - w[3]!).toBeGreaterThan(0.05);
    expect(w[4]! - w[3]!).toBeLessThan(0.1); // (drawn towards nothing: there are few hands)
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

describe('what others cast into a Rhystic Study', () => {
  const mirror: Field = { name: 'mirror', commanders: study.commanders, main: Object.fromEntries(study.main.map((n) => [n, 1])), entries: 1 };
  const mates = new Map([['mirror', new Seatmate(mirror, find, prepared)]]), pod = { name: 'mirror', from: [[mirror], [mirror], [mirror]] };
  const at = (seat: number, creatures: boolean, tax: number) => fed(pod, seat, mates, prepared, { creatures, tax }, { samples: 400, hold: 0.5, seed: 'fed' });
  it('it draws less if they pay, a Mystic Remora only for what isn’t a creature', () => {
    const study_ = at(1, true, 1), remora = at(1, false, 4);
    expect(study_.mean[2]).toBeGreaterThan(0.5);
    expect(study_.mean[2]).toBeLessThan(study_.most[2]!);
    expect(remora.most[2]).toBeLessThan(study_.most[2]!);
    expect(study_.cases[2]).toHaveLength(6);
    expect([...study_.cases[2]!].sort((a, b) => a - b)).toEqual(study_.cases[2]);
  });
  it('the first player’s first turn is followed by three first turns; the last player’s by three second ones', () => {
    // Rograkh and the free artifacts are cast on turn one.
    expect(at(0, true, 1).spells[1]).toBeGreaterThan(at(3, true, 1).spells[1]! + 1);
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
  it('swaps as they are written: one card for one other, out of the list and not yet in it', () => {
    const runs = { setup: { study, all: { sheets: [...study.main, ...study.candidates!].map((name) => ({ name })) } } } as unknown as Runs;
    const list = exchanged(runs, 'Firestorm > Ad Nauseam; Deadly Rollick > Necrodominance');
    expect(list.main).toHaveLength(study.main.length);
    expect([list.main.includes('Firestorm'), list.main.includes('Ad Nauseam'), list.main.includes('Necrodominance')]).toEqual([false, true, true]);
    for (const [text, why] of [['Firestorm', /one card for one other/], ['Black Lotus > Ad Nauseam', /not in the list/], ['Firestorm > Necropotence', /already/], ['Firestorm > Black Lotus', /candidates/]] as const) expect(() => exchanged(runs, text)).toThrow(why);
  });
});

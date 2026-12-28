import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { NativeSolver, type Hands } from './native.js';
import type { Setup } from './setup.js';
import { BLANK, SETTINGS, type Objective, type Settings, type Study } from './study.js';

/**
 * The runs a study is made of. Each writes one file, and a file that is there isn't made again: a study can be stopped and gone
 * on with, and a run added later finds the others.
 *
 * Hand number i is the same places of the deck in every run, so lists that differ by a card are compared on the same hands.
 */

/** What a win is, for a study: the star, and the plans that are as good. */
export const won = (study: Study): string[] => ['star', ...(study.wins ?? [])];
/** The three questions everything is counted for: a win at all, through one answer, through two. */
export const plain = (study: Study): Objective[] => [0, 1, 2].map((layers) => ({ id: ['any', 'one', 'two'][layers]!, label: '', goals: won(study), lastTurn: study.turns, layers }));

/** Means and spread of some values per hand. */
export interface Mean { n: number; mean: number[]; error: number[] }
export function mean(h: Hands, only: (i: number) => boolean = () => true): Mean {
  const k = h.objectives, sum = new Array<number>(k).fill(0), sq = new Array<number>(k).fill(0);
  let n = 0;
  for (let i = 0; i < h.count; i++) if (only(i)) { n++; for (let o = 0; o < k; o++) { const v = h.values[i * k + o]!; sum[o]! += v; sq[o]! += v * v; } }
  return { n, mean: sum.map((x) => x / n), error: sum.map((x, o) => Math.sqrt(Math.max(0, sq[o]! / n - (x / n) ** 2) / n)) };
}
/** The same for the difference of two runs on the same hands. */
export function difference(a: Hands, b: Hands, only: (i: number) => boolean = () => true): Mean {
  return mean({ ...a, values: a.values.map((v, i) => v - b.values[i]!) }, only);
}

export class Runs {
  constructor(readonly setup: Setup, readonly dir: string, private readonly say: (text: string) => void = () => undefined) { mkdirSync(dir, { recursive: true }); setup.store ??= `${dir}/tables`; }

  file(name: string): string { return `${this.dir}/${name}.json`; }
  has(name: string): boolean { return existsSync(this.file(name)); }
  read<T>(name: string): T { return JSON.parse(readFileSync(this.file(name), 'utf8')) as T; }

  async make<T>(name: string, work: () => Promise<T>): Promise<T> {
    if (this.has(name)) return this.read<T>(name);
    const t = Date.now();
    const out = await work();
    mkdirSync(dirname(this.file(name)), { recursive: true });
    writeFileSync(this.file(name), JSON.stringify(out));
    this.say(`${name}: ${((Date.now() - t) / 1000).toFixed(0)}s`);
    return out;
  }

  solver(main: readonly string[], objectives: Objective[], seat = -1, settings: Settings = SETTINGS, pod = 'field', pay = true): NativeSolver {
    return new NativeSolver(this.setup.config(main, objectives, seat, settings, pod, pay).config, objectives.length);
  }

  /** What hands of each size are worth, each hand by itself: for the odds, the mulligans, and the shape of it. */
  hands(name: string, objectives: Objective[], q: { count: number; size: number; draws?: number; seat?: number; main?: readonly string[]; settings?: Settings; first?: number; creature?: number; salt?: number; force?: number; pod?: string }): Promise<{ ids: string[]; size: number; count: number; cut: number; cards: number[][]; kept: number[][]; values: number[][]; halves?: number[][]; apart?: number[] }> {
    return this.make(name, async () => {
      const h = await this.solver(q.main ?? this.setup.study.main, objectives, q.seat ?? -1, q.settings, q.pod).hands({ count: q.count, size: q.size, draws: q.draws ?? 2, seat: q.seat ?? -1, creature: q.creature ?? 0.93, first: q.first ?? 0, salt: q.salt ?? 0, force: q.force ?? -1 });
      const k = h.objectives, rows = Array.from({ length: h.count }, (_, i) => i);
      const of = (v: Float32Array, i: number): number[] => [...v.subarray(i * k, i * k + k)].map((x) => Math.round(x * 1e4) / 1e4);
      return { ids: objectives.map((o) => o.id), size: q.size, count: h.count, cut: h.cut, cards: rows.map((i) => [...h.cards.subarray(i * 7, i * 7 + 7)]), kept: q.size < 7 ? rows.map((i) => [...h.kept.subarray(i * 7, i * 7 + q.size)]) : [], values: rows.map((i) => of(h.values, i)), ...((q.draws ?? 2) >= 4 ? { halves: rows.map((i) => of(h.halves, i)) } : {}), ...(q.settings?.both ? { apart: objectives.map((_, o) => rows.reduce((x, i) => x + h.apart[i * k + o]!, 0) / h.count) } : {}) };
    });
  }

  /** The list with this card in the slot that is looked at, and nothing where it was. */
  at(slot: number, card: string, main: readonly string[] = this.setup.study.main): string[] {
    return main.map((n, i) => (i === slot ? card : n === card && card !== BLANK ? BLANK : n));
  }

  /** Two cards in two slots at once, for how much more they are worth together than apart. `with_(a, b)`: means over the same five others. */
  async pairs(name: string, cards: readonly string[], objectives: Objective[], q: { count: number; slots: [number, number]; draws?: number }): Promise<{ cards: string[]; ids: string[]; none: number[]; one: number[][]; two: Record<string, { mean: number[]; error: number[] }> }> {
    const { main } = this.setup.study;
    const list = (a: string, b: string): string[] => main.map((n, i) => (i === q.slots[0] ? a : i === q.slots[1] ? b : n === a || n === b ? BLANK : n));
    const ask = { count: q.count, draws: q.draws ?? 1, creature: 0.93, force: q.slots[0] + 1000 * (q.slots[1] + 1) };
    const run = (a: string, b: string): Promise<Hands> => this.solver(list(a, b), objectives).hands(ask);
    return this.make(name, async () => {
      const none = await run(BLANK, BLANK);
      const one: Hands[] = [];
      for (const c of cards) one.push(await run(c, BLANK));
      const two: Record<string, { mean: number[]; error: number[] }> = {};
      for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) {
        const h = await run(cards[i]!, cards[j]!);
        const old = [main.indexOf(cards[i]!), main.indexOf(cards[j]!)].filter((x) => x >= 0 && !q.slots.includes(x));
        const free = (k: number): boolean => !old.some((x) => h.cards.subarray(k * 7, k * 7 + 7).includes(x));
        const m = mean({ ...h, values: h.values.map((v, x) => v - one[i]!.values[x]! - one[j]!.values[x]! + none.values[x]!) }, free);
        two[`${i} ${j}`] = { mean: m.mean, error: m.error };
      }
      return { cards: [...cards], ids: objectives.map((o) => o.id), none: mean(none).mean, one: one.map((h) => mean(h).mean), two };
    });
  }

  /**
   * How strong cards are in the opening hand: the same six others with it and with a card that does nothing instead. Six that
   * hold the card's own old place are left out (it isn't there any more).
   */
  async strength(name: string, cards: readonly string[], objectives: Objective[], q: { count: number; slot: number; main?: readonly string[]; seat?: number; first?: number; draws?: number; creature?: number }): Promise<Record<string, Mean>> {
    const main = q.main ?? this.setup.study.main;
    const ask = { count: q.count, draws: q.draws ?? 1, seat: q.seat ?? -1, creature: q.creature ?? 0.93, force: q.slot, first: q.first ?? 0 };
    let base: Hands | undefined;
    const out: Record<string, Mean> = {};
    for (const [i, card] of cards.entries()) {
      out[card] = await this.make(`${name}/${i}`, async () => {
        base ??= await this.solver(this.at(q.slot, BLANK, main), objectives, q.seat ?? -1).hands(ask);
        const h = await this.solver(this.at(q.slot, card, main), objectives, q.seat ?? -1).hands(ask);
        const old = main.indexOf(card);
        const free = (k: number): boolean => old < 0 || old === q.slot || !h.cards.subarray(k * 7, k * 7 + 7).includes(old);
        return { card, ...difference(h, base!, free) };
      });
      // (The files go by number: one made for another list of cards would be read as this one's.)
      const is = (out[card] as Mean & { card?: string }).card;
      if (is !== card) throw new Error(`${this.file(`${name}/${i}`)} is about ${is}, not ${card}: made for other cards`);
    }
    return out;
  }
}

/**
 * What a slot of the list is worth with a card in it, less a blank there: the card in the opening hand (seven times in ninety-eight),
 * or seen on one of the two draws, about as often as they come, and worth about as much then. (What it does as something to be
 * looked for isn't in it.)
 */
export const slotValue = (hand: Mean, size: number): number[] => hand.mean.map((h) => (7 / size + (1 - 7 / size) * (1.7 / (size - 7))) * h);

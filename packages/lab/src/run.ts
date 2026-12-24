import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { NativeSolver, type Hands } from './native.js';
import type { Setup } from './setup.js';
import { BLANK, SETTINGS, type Objective, type Settings } from './study.js';

/**
 * The runs a study is made of. Each writes one file, and a file that is there isn't made again: a study can be stopped and gone
 * on with, and a run added later finds the others.
 *
 * Hand number i is the same places of the deck in every run, so lists that differ by a card are compared on the same hands.
 */

export const star = (id: string, layers: number, lastTurn = 2, table?: number): Objective => ({ id, label: id, goals: ['star'], lastTurn, layers, ...(table === undefined ? {} : { table }) });
export const PLAIN: Objective[] = [star('any', 0), star('one', 1), star('two', 2)];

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
  constructor(readonly setup: Setup, readonly dir: string, private readonly say: (text: string) => void = () => undefined) { mkdirSync(dir, { recursive: true }); }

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

  solver(main: readonly string[], objectives: Objective[], seat = -1, settings: Settings = SETTINGS): NativeSolver {
    return new NativeSolver(this.setup.config(main, objectives, seat, settings).config, objectives.length);
  }

  /** What hands of each size are worth, each hand by itself: for the odds, the mulligans, and the shape of it. */
  hands(name: string, objectives: Objective[], q: { count: number; size: number; draws?: number; seat?: number; main?: readonly string[]; settings?: Settings; first?: number; creature?: number }): Promise<{ ids: string[]; size: number; count: number; cut: number; cards: number[][]; kept: number[][]; values: number[][] }> {
    return this.make(name, async () => {
      const h = await this.solver(q.main ?? this.setup.study.main, objectives, q.seat ?? -1, q.settings).hands({ count: q.count, size: q.size, draws: q.draws ?? 2, seat: q.seat ?? -1, creature: q.creature ?? 0.93, first: q.first ?? 0 });
      const k = h.objectives, rows = Array.from({ length: h.count }, (_, i) => i);
      return { ids: objectives.map((o) => o.id), size: q.size, count: h.count, cut: h.cut, cards: rows.map((i) => [...h.cards.subarray(i * 7, i * 7 + 7)]), kept: q.size < 7 ? rows.map((i) => [...h.kept.subarray(i * 7, i * 7 + q.size)]) : [], values: rows.map((i) => [...h.values.subarray(i * k, i * k + k)].map((v) => Math.round(v * 1e4) / 1e4)) };
    });
  }

  /** The list with this card in the slot that is looked at, and nothing where it was. */
  at(slot: number, card: string): string[] {
    const { main } = this.setup.study;
    return main.map((n, i) => (i === slot ? card : n === card && card !== BLANK ? BLANK : n));
  }

  /**
   * How strong cards are in the opening hand: the same six others with it and with a card that does nothing instead. Six that
   * hold the card's own old place are left out (it isn't there any more).
   */
  async strength(name: string, cards: readonly string[], objectives: Objective[], q: { count: number; slot: number; seat?: number; first?: number; draws?: number; creature?: number }): Promise<Record<string, Mean>> {
    const ask = { count: q.count, draws: q.draws ?? 1, seat: q.seat ?? -1, creature: q.creature ?? 0.93, force: q.slot, first: q.first ?? 0 };
    const base = await this.solver(this.at(q.slot, BLANK), objectives, q.seat ?? -1).hands(ask);
    const out: Record<string, Mean> = {};
    for (const [i, card] of cards.entries()) {
      out[card] = await this.make(`${name}/${i}`, async () => {
        const h = await this.solver(this.at(q.slot, card), objectives, q.seat ?? -1).hands(ask);
        const old = this.setup.study.main.indexOf(card);
        const free = (k: number): boolean => old < 0 || old === q.slot || !h.cards.subarray(k * 7, k * 7 + 7).includes(old);
        return { card, ...difference(h, base, free) };
      });
    }
    return out;
  }
}

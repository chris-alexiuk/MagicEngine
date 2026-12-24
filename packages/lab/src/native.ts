import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The solver as a program of its own (pnpm --filter @mtg/lab build), a run shared out over the processors. */
const PROGRAM = process.env.LAB_SOLVER ?? fileURLToPath(new URL('../dist/solver', import.meta.url));

export interface HandsAsked {
  first?: number;
  count: number;
  /** Cards kept of the seven seen. */
  size?: number;
  /** First draws tried for each hand (0: all). */
  draws?: number;
  /** The question whose best cards are reported for a hand of fewer than seven. */
  main?: number;
  /** Which seat you have: 0 (first) to 3; -1 for each in turn. */
  seat?: number;
  /** How often some opponent has a creature by your second turn. */
  creature?: number;
  /** A place of the deck that is in every hand. */
  force?: number;
  /** Another number, other draws for the same hands. */
  salt?: number;
}

export interface Hands {
  count: number;
  /** Seven places of the deck per hand. */
  cards: Uint8Array;
  /** The places kept (255: none). */
  kept: Uint8Array;
  /** Objectives per hand. */
  values: Float32Array;
  /** The same over the first half of the draws: to decide on a hand by draws other than those it is counted by. */
  halves: Float32Array;
  objectives: number;
  /** Hands on which the search was cut short. */
  cut: number;
}

export class NativeSolver {
  private readonly file: string;
  constructor(readonly config: Int32Array, readonly objectives: number) {
    if (!existsSync(PROGRAM)) throw new Error(`the solver isn't built: pnpm --filter @mtg/lab build (${PROGRAM})`);
    this.file = join(mkdtempSync(join(tmpdir(), 'lab-')), 'config.bin');
    writeFileSync(this.file, new Uint8Array(config.buffer, config.byteOffset, config.byteLength));
  }

  private run(args: (string | number)[]): Promise<Buffer> {
    return new Promise((done, fail) => {
      const p = spawn(PROGRAM, [this.file, ...args.map(String)], { stdio: ['ignore', 'pipe', 'pipe'] });
      const out: Buffer[] = [];
      let err = '';
      p.stdout.on('data', (b: Buffer) => out.push(b));
      p.stderr.on('data', (b: Buffer) => (err += b.toString()));
      p.on('error', fail);
      p.on('close', (code) => (code ? fail(new Error(`solver: ${code} ${err}`)) : done(Buffer.concat(out))));
    });
  }

  /** The work in even parts, one after the other on each processor. */
  private async share(count: number, part: (from: number, n: number) => (string | number)[], jobs = cpus().length): Promise<Buffer> {
    const size = Math.max(1, Math.ceil(count / (jobs * 4)));
    const parts = Array.from({ length: Math.ceil(count / size) }, (_, i) => [i * size, Math.min(size, count - i * size)] as const);
    const out: Buffer[] = new Array(parts.length);
    let next = 0;
    await Promise.all(Array.from({ length: jobs }, async () => {
      while (next < parts.length) {
        const i = next++;
        out[i] = await this.run(part(...parts[i]!));
      }
    }));
    return Buffer.concat(out);
  }

  async hands(q: HandsAsked): Promise<Hands> {
    const first = q.first ?? 0;
    const b = await this.share(q.count, (from, n) => ['hands', first + from, n, q.size ?? 7, q.draws ?? 6, q.main ?? 0, q.seat ?? -1, Math.round((q.creature ?? 0.8) * 1000), q.force ?? -1, q.salt ?? 0]);
    const rec = 16 + 8 * this.objectives;
    const count = b.length / rec;
    const cards = new Uint8Array(count * 7), kept = new Uint8Array(count * 7), values = new Float32Array(count * this.objectives), halves = new Float32Array(count * this.objectives);
    let cut = 0;
    for (let i = 0; i < count; i++) {
      const at = i * rec;
      for (let k = 0; k < 7; k++) (cards[i * 7 + k] = b[at + k]!), (kept[i * 7 + k] = b[at + 8 + k]!);
      cut += b[at + 7]!;
      for (let o = 0; o < this.objectives; o++) (values[i * this.objectives + o] = b.readFloatLE(at + 16 + 4 * o)), (halves[i * this.objectives + o] = b.readFloatLE(at + 16 + 4 * (this.objectives + o)));
    }
    return { count, cards, kept, values, halves, objectives: this.objectives, cut };
  }

  /** For each seven-card hand, what every part of it is worth by itself (128 parts, by bits). */
  async parts(q: Omit<HandsAsked, 'size' | 'main'>): Promise<{ count: number; cards: Uint8Array; values: Float32Array }> {
    const first = q.first ?? 0;
    const b = await this.share(q.count, (from, n) => ['subsets', first + from, n, q.draws ?? 4, q.seat ?? -1, Math.round((q.creature ?? 0.8) * 1000), q.force ?? -1]);
    const rec = 8 + 128 * 4 * this.objectives;
    const count = b.length / rec;
    const cards = new Uint8Array(count * 7), values = new Float32Array(count * 128 * this.objectives);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 7; k++) cards[i * 7 + k] = b[i * rec + k]!;
      for (let k = 0; k < 128 * this.objectives; k++) values[i * 128 * this.objectives + k] = b.readFloatLE(i * rec + 8 + 4 * k);
    }
    return { count, cards, values };
  }

  /** What these places of the deck are worth as a hand, over every first draw. */
  async value(places: readonly number[]): Promise<number[]> {
    const b = await this.run(['value', ...places]);
    return Array.from({ length: this.objectives }, (_, o) => b.readFloatLE(4 * o));
  }

  async games(q: { first?: number; count: number; objective: number; seat?: number; creature?: number; force?: number }): Promise<string> {
    const first = q.first ?? 0;
    return (await this.share(q.count, (from, n) => ['games', first + from, n, q.objective, q.seat ?? -1, Math.round((q.creature ?? 0.8) * 1000), q.force ?? -1])).toString();
  }
}

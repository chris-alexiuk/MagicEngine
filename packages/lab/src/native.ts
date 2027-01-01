import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TURNS } from './study.js';

/** The solver as a program of its own (pnpm --filter @mtg/lab build), a run shared out over the processors. */
const PROGRAM = process.env.LAB_SOLVER ?? fileURLToPath(new URL('../dist/solver', import.meta.url));
/** Where the parts of a long run are kept as they are done, so that one that was cut short can be taken up again; none if unset. */
const PARTS = process.env.LAB_PARTS;
let program: Buffer | undefined;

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
  /** With `both` (study.ts): how far the two numbers that a value is then the middle of are from it. */
  apart: Float32Array;
  objectives: number;
  /** Hands on which the search was cut short. */
  cut: number;
}

/** A hand to be played on: a number for its luck, the places of the deck that are kept, and those on the bottom. */
export interface PlayedHand { id: number; kept: readonly number[]; under: readonly number[] }
export interface PlayedAsked { objective: number; begin?: number; seat: number; creature: number; times: number; last: number }
/** `won`, `lost`: by turn of mine (`lost` from 0, before the first), how likely the game was over then. `faced`: attempts that were mine to stop, `held`: that I did, `used`: with which cards (bits). */
export interface Raced { id: number; won: number[]; lost: number[]; faced: number; held: number; used: number; /** Wins that wait: [seven cards kept or five][mana over or not]: resolved, won at once, won the turn after, lost in between. */ slow: number[] }
export interface PlayedOn { id: number; /** How likely the goal was reached on turn 1, 2, 3, 4. */ by: number[]; fed: number; drawn: number[] }

/** A folder for what one solver is given, in this process's own. That one goes when the process ends. */
let own: string | null = null;
function folder(): string {
  if (!own) {
    const made = (own = mkdtempSync(join(tmpdir(), 'lab-')));
    process.once('exit', () => rmSync(made, { recursive: true, force: true }));
  }
  return mkdtempSync(join(own, 'solver-'));
}

export class NativeSolver {
  private readonly file: string;
  private get both(): boolean { return this.config[24] === 1; }
  constructor(readonly config: Int32Array, readonly objectives: number) {
    if (!existsSync(PROGRAM)) throw new Error(`the solver isn't built: pnpm --filter @mtg/lab build (${PROGRAM})`);
    this.file = join(folder(), 'config.bin');
    writeFileSync(this.file, new Uint8Array(config.buffer, config.byteOffset, config.byteLength));
  }

  private async run(args: (string | number)[]): Promise<Buffer> {
    if (!PARTS) return this.started(args);
    const files = args.filter((a): a is string => typeof a === 'string' && a.endsWith('.txt')).map((f) => readFileSync(f));
    const key = createHash('sha1').update((program ??= readFileSync(PROGRAM))).update(new Uint8Array(this.config.buffer, this.config.byteOffset, this.config.byteLength)).update(args.map((a) => (String(a).endsWith('.txt') ? '-' : a)).join(' '));
    for (const f of files) key.update(f);
    const at = join(PARTS, key.digest('hex'));
    if (existsSync(at)) return readFileSync(at);
    const out = await this.started(args);
    mkdirSync(PARTS, { recursive: true });
    writeFileSync(`${at}.new`, out);
    renameSync(`${at}.new`, at);
    return out;
  }

  private started(args: (string | number)[]): Promise<Buffer> {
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
    const k = this.objectives, rec = 16 + (this.both ? 12 : 8) * k;
    const count = b.length / rec;
    const cards = new Uint8Array(count * 7), kept = new Uint8Array(count * 7), values = new Float32Array(count * k), halves = new Float32Array(count * k), apart = new Float32Array(count * k);
    let cut = 0;
    for (let i = 0; i < count; i++) {
      const at = i * rec;
      for (let c = 0; c < 7; c++) (cards[i * 7 + c] = b[at + c]!), (kept[i * 7 + c] = b[at + 8 + c]!);
      cut += b[at + 7]!;
      for (const [j, into] of [values, halves, ...(this.both ? [apart] : [])].entries()) for (let o = 0; o < k; o++) into[i * k + o] = b.readFloatLE(at + 16 + 4 * (j * k + o));
    }
    return { count, cards, kept, values, halves, apart, objectives: k, cut };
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

  /**
   * Hands played on to turn `last`, each turn for the best chance by the end of the next one (playOn in solver.c), each with
   * `times` libraries; the first turn for the question `begin`. What came of it, turn by turn; cards drawn off the others' spells;
   * the first three cards of the library.
   */
  async on(hands: readonly PlayedHand[], q: PlayedAsked): Promise<PlayedOn[]> {
    return (await this.played('on', hands, q)).flatMap((text) => text.trim().split('\n').flatMap((l) => {
      const [id, ...v] = l.split(' ').map(Number) as [number, ...number[]];
      return Array.from({ length: v.length / (TURNS + 3) }, (_, k): PlayedOn => { const one = v.slice((TURNS + 3) * k, (TURNS + 3) * (k + 1)); return { id, by: one.slice(0, TURNS - 1), fed: one[TURNS - 1]!, drawn: one.slice(TURNS) }; });
    }));
  }
  /** The same against opponents who go for it too (rivals.ts). */
  async race(hands: readonly PlayedHand[], q: PlayedAsked): Promise<Raced[]> {
    return (await this.played('race', hands, q)).flatMap((text) => text.trim().split('\n').flatMap((l) => {
      const [id, ...v] = l.split(' ').map(Number) as [number, ...number[]], each = 2 * TURNS + 18;
      return Array.from({ length: v.length / each }, (_, k): Raced => { const one = v.slice(each * k, each * (k + 1)); return { id, won: one.slice(0, TURNS - 1), lost: one.slice(TURNS - 1, 2 * TURNS - 1), faced: one[2 * TURNS - 1]!, held: one[2 * TURNS]!, used: one[2 * TURNS + 1]!, slow: one.slice(2 * TURNS + 2) }; });
    }));
  }
  /** The same games, those that come to an attempt told move by move up to it (readLines). */
  async told(hands: readonly PlayedHand[], q: PlayedAsked): Promise<string> { return (await this.played('online', hands, q)).join(''); }

  private async played(how: 'on' | 'online' | 'race', hands: readonly PlayedHand[], q: PlayedAsked): Promise<string[]> {
    const size = Math.max(1, Math.ceil(hands.length / (cpus().length * 6)));
    const parts = Array.from({ length: Math.ceil(hands.length / size) }, (_, i) => hands.slice(i * size, i * size + size));
    const out: string[] = new Array(parts.length);
    let next = 0;
    await Promise.all(Array.from({ length: cpus().length }, async () => {
      while (next < parts.length) {
        const i = next++, file = join(this.file, '..', `hands-${i}.txt`);
        writeFileSync(file, `${parts[i]!.map((h) => [h.id, h.kept.length, ...h.kept, h.under.length, ...h.under].join(' ')).join('\n')}\n`);
        out[i] = (await this.run([how, file, q.objective, q.begin ?? q.objective, q.seat, Math.round(1000 * q.creature), q.times, q.last])).toString();
      }
    }));
    return out;
  }

  /** What came of hands played out one card after the other, never knowing the next: 1 for a win (or the odds of the spell that is for it). */
  async dealt(q: { first?: number; count: number; objective: number; seat?: number; creature?: number }): Promise<number[]> {
    const text = (await this.share(q.count, (from, n) => ['played', (q.first ?? 0) + from, n, q.objective, q.seat ?? -1, Math.round((q.creature ?? 0.8) * 1000)])).toString();
    return text.trim().split('\n').map((l) => Number(l.split(' ')[1]));
  }

  /** Games played out, a hand each; with `salt`, all of the hand `first`, the library in other orders. */
  async games(q: { first?: number; count: number; objective: number; seat?: number; creature?: number; force?: number; salt?: number }): Promise<string> {
    const first = q.first ?? 0;
    return (await this.share(q.count, (from, n) => ['games', q.salt ? first : first + from, n, q.objective, q.seat ?? -1, Math.round((q.creature ?? 0.8) * 1000), q.force ?? -1, q.salt ? q.salt + from : 0])).toString();
  }
}

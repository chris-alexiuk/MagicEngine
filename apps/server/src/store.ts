import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, fdatasyncSync, ftruncateSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { Action, GameState, PlayerId } from '@mtg/engine';
import type { MatchResult, MatchSetup, Stops } from '@mtg/host';
import type { CardDef } from '@mtg/schema';

/**
 * Rooms on disk. Each is a file that is only ever added to: a line of JSON for everything that happened, written before
 * anyone is told of it — so a server that stops at any moment, by any cause, knows after it starts again everything it had
 * told anyone. A line cut short by the stop is the one nobody was told of, and is dropped.
 *
 * Beside it: the definitions of the cards the game started with (a newer card database mustn't change a game under way), and
 * now and then a picture of the game, so that a long one needn't be played back from its first action.
 */

export interface SeatRecord {
  id: PlayerId;
  name: string;
  deckName: string;
  commanders: string[];
  cards: string[];
  /** Printings by card name, for the other players' screens: nothing here is read. */
  skins?: Record<string, unknown>;
  /** What the seat's token hashes to: whoever has the token is the player. */
  key: string;
}

export interface RoomSettings {
  /** Seconds a player has for a decision before it is made for them (0: as long as they like). */
  clock: number;
  /** Moving cards and changing life totals by hand. */
  manual: boolean;
  /** Whether people who aren't playing may watch. */
  watch: boolean;
}

export type Entry =
  | { k: 'room'; v: 1; code: string; at: number; settings: RoomSettings }
  | { k: 'seat'; seat: SeatRecord }
  | { k: 'left'; seat: PlayerId }
  | { k: 'start'; at: number; setup: MatchSetup }
  | { k: 'a'; a: Action[] }
  | { k: 'stops'; seat: PlayerId; stops: Stops }
  | { k: 'absent'; seat: PlayerId; absent: boolean }
  | { k: 'end'; at: number; result: MatchResult };

/** A room as its file has it. */
export interface RoomRecord {
  code: string;
  created: number;
  touched: number;
  settings: RoomSettings;
  seats: SeatRecord[];
  setup: MatchSetup | null;
  log: Action[];
  stops: Record<PlayerId, Stops>;
  absent: PlayerId[];
  result: MatchResult | null;
}

export const newToken = (): string => randomBytes(24).toString('base64url');
export const keyOf = (token: string): string => createHash('sha256').update(token).digest('hex');
/** Letters and digits that can't be taken for one another. */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const newCode = (): string => [...randomBytes(6)].map((b) => LETTERS[b % LETTERS.length]).join('');
export const isCode = (s: string): boolean => /^[A-HJKMNP-Z2-9]{6}$/.test(s);

/** Data reaches the disk itself at least this often; the system has it at once, so a server that dies loses nothing. */
const SYNC_EVERY = 1000;

export class Store {
  private files = new Map<string, { fd: number; synced: number; dirty: boolean }>();
  private readonly dir: string;
  private timer: ReturnType<typeof setInterval>;

  constructor(dataDir: string) {
    this.dir = join(dataDir, 'rooms');
    mkdirSync(this.dir, { recursive: true });
    this.timer = setInterval(() => this.sync(), SYNC_EVERY);
    this.timer.unref();
  }

  private path(code: string, kind: 'log' | 'cards' | 'picture'): string {
    if (!isCode(code)) throw new Error('That isn’t a room code.');
    return join(this.dir, `${code}${{ log: '.jsonl', cards: '.cards.gz', picture: '.picture.gz' }[kind]}`);
  }

  exists(code: string): boolean {
    return existsSync(this.path(code, 'log'));
  }

  codes(): string[] {
    return readdirSync(this.dir).filter((f) => f.endsWith('.jsonl')).map((f) => f.slice(0, 6)).filter(isCode);
  }

  /** Adds to a room's file. When this returns, what it says has happened. */
  add(code: string, ...entries: Entry[]): void {
    let f = this.files.get(code);
    if (!f) {
      f = { fd: openSync(this.path(code, 'log'), 'a'), synced: 0, dirty: false };
      this.files.set(code, f);
    }
    const data = Buffer.from(entries.map((e) => `${JSON.stringify(e)}\n`).join(''));
    for (let at = 0; at < data.length; ) at += writeSync(f.fd, data, at);
    f.dirty = true;
  }

  sync(): void {
    for (const f of this.files.values()) {
      if (!f.dirty) continue;
      f.dirty = false;
      fdatasyncSync(f.fd);
    }
  }

  read(code: string): RoomRecord | null {
    const path = this.path(code, 'log');
    if (!existsSync(path)) return null;
    const text = readFileSync(path, 'utf8');
    const lines = text.split('\n');
    const tail = lines.pop()!;
    // A last line without its end was being written as the server stopped: nobody was told of it.
    if (tail) {
      const fd = openSync(path, 'r+');
      ftruncateSync(fd, Buffer.byteLength(text) - Buffer.byteLength(tail));
      closeSync(fd);
    }
    let room: RoomRecord | null = null;
    for (const line of lines) {
      const e = JSON.parse(line) as Entry;
      if (e.k === 'room') room = { code: e.code, created: e.at, touched: statSync(path).mtimeMs, settings: e.settings, seats: [], setup: null, log: [], stops: {}, absent: [], result: null };
      if (!room) return null;
      if (e.k === 'seat') room.seats = [...room.seats.filter((s) => s.id !== e.seat.id), e.seat];
      else if (e.k === 'left') room.seats = room.seats.filter((s) => s.id !== e.seat);
      else if (e.k === 'start') room.setup = e.setup;
      else if (e.k === 'a') room.log.push(...e.a);
      else if (e.k === 'stops') room.stops[e.seat] = e.stops;
      else if (e.k === 'absent') room.absent = e.absent ? [...new Set([...room.absent, e.seat])] : room.absent.filter((s) => s !== e.seat);
      else if (e.k === 'end') room.result = e.result;
    }
    return room;
  }

  /** Written whole or not at all: to another name first, and then put in place. */
  private put(path: string, data: unknown): void {
    const temp = `${path}.${process.pid}.tmp`;
    writeFileSync(temp, gzipSync(JSON.stringify(data)));
    renameSync(temp, path);
  }
  private get<T>(path: string): T | null {
    try {
      return JSON.parse(gunzipSync(readFileSync(path)).toString('utf8')) as T;
    } catch {
      return null;
    }
  }

  putCards(code: string, cards: Record<string, CardDef>): void {
    this.put(this.path(code, 'cards'), cards);
  }
  cards(code: string): Record<string, CardDef> | null {
    return this.get(this.path(code, 'cards'));
  }

  putPicture(code: string, picture: { n: number; state: Omit<GameState, 'cards'> }): void {
    this.put(this.path(code, 'picture'), picture);
  }
  picture(code: string): { n: number; state: Omit<GameState, 'cards'> } | null {
    return this.get(this.path(code, 'picture'));
  }

  /** When something was last written of a room. */
  touchedAt(code: string): number | null {
    try {
      return statSync(this.path(code, 'log')).mtimeMs;
    } catch {
      return null;
    }
  }

  /** Lets go of a room's file (it is opened again when there is something to add). */
  release(code: string): void {
    const f = this.files.get(code);
    if (!f) return;
    fdatasyncSync(f.fd);
    closeSync(f.fd);
    this.files.delete(code);
  }

  remove(code: string): void {
    this.release(code);
    for (const kind of ['log', 'cards', 'picture'] as const) rmSync(this.path(code, kind), { force: true });
  }

  close(): void {
    clearInterval(this.timer);
    for (const code of [...this.files.keys()]) this.release(code);
  }
}

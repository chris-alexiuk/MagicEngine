import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Action, PlayerId } from '@mtg/engine';
import { DEFAULT_STOPS, type MatchSetup, type PassUntil, type Stops } from '@mtg/host';
import type { CardDef } from '@mtg/schema';
import type { Config } from './config.js';
import type { GamePool } from './pool.js';
import { LOST } from './pool.js';
import { keyOf, newCode, newToken, type RoomRecord, type RoomSettings, type SeatRecord, type Store } from './store.js';
import { SPECTATORS, type Reply, type Request, type Standing, type WireStep } from './worker.js';

/**
 * Rooms: who is in which, and what each of them is told. A room does one thing at a time, in the order things reached it.
 * What a game does is written down before anyone hears of it (store.ts).
 */

/** A connection, as a room needs it. */
export interface Client {
  send(message: object): void;
  close(code: number, reason: string): void;
}

export interface DeckOrder {
  name: string;
  commanders: string[];
  /** Every card of the deck by name, commanders included. */
  cards: string[];
  skins?: Record<string, unknown>;
}

/** What anyone with the code may know of a room. */
export interface RoomInfo {
  code: string;
  settings: RoomSettings;
  state: 'waiting' | 'playing' | 'over';
  seats: { id: PlayerId; name: string; deckName: string; commanders: string[]; here: boolean; absent: boolean; skins?: Record<string, unknown> }[];
  watching: number;
}

/** Something a person did that can't be done; said to them as it is. */
export class Refusal extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const SEATS: PlayerId[] = ['p1', 'p2', 'p3', 'p4'];
/** How long a player has to have been away before the others may play on without them. */
const AWAY = 60_000;
/** A picture of the game is taken every so many actions. */
const PICTURE_EVERY = 300;

const text = (x: unknown, max: number, what: string): string => {
  if (typeof x !== 'string' || !x.trim()) throw new Refusal(`${what} is missing.`);
  // Names are shown to others: one line, of things that can be seen.
  return x.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').trim().slice(0, max);
};

export class Room {
  private readonly clients = new Map<Client, string>();
  private queue: Promise<unknown> = Promise.resolve();
  private open = false;
  private standing: Standing | null = null;
  private pictureAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private deadline = 0;
  private readonly awaySince = new Map<PlayerId, number>();
  touched = Date.now();

  constructor(
    readonly record: RoomRecord,
    private readonly rooms: Rooms,
  ) {
    this.pictureAt = record.log.length;
    for (const s of record.seats) this.awaySince.set(s.id, Date.now());
  }

  get code(): string {
    return this.record.code;
  }
  get busy(): boolean {
    return this.clients.size > 0;
  }

  /** One thing at a time. */
  private inTurn<T>(run: () => Promise<T> | T): Promise<T> {
    this.touched = Date.now();
    const p = this.queue.then(run);
    this.queue = p.catch(() => undefined);
    return p;
  }

  info(): RoomInfo {
    const here = new Set(this.clients.values());
    const r = this.record;
    return {
      code: r.code,
      settings: r.settings,
      state: r.result ? 'over' : r.setup ? 'playing' : 'waiting',
      seats: r.seats.map((s) => ({ id: s.id, name: s.name, deckName: s.deckName, commanders: s.commanders, here: here.has(s.id), absent: r.absent.includes(s.id), ...(s.skins ? { skins: s.skins } : {}) })),
      watching: [...this.clients.values()].filter((s) => s === SPECTATORS).length,
    };
  }

  private tellAll(message: object): void {
    for (const c of this.clients.keys()) c.send(message);
  }
  private tellRoom(): void {
    this.tellAll({ t: 'room', room: this.info() });
  }

  /** The seat a token is for. */
  seatOf(token: unknown): SeatRecord | null {
    if (typeof token !== 'string' || token.length > 100) return null;
    const key = Buffer.from(keyOf(token));
    return this.record.seats.find((s) => timingSafeEqual(Buffer.from(s.key), key)) ?? null;
  }

  // -- before the game ----------------------------------------------------------------------------------------------

  sit(name: unknown, order: unknown): Promise<{ seat: PlayerId; token: string }> {
    return this.inTurn(() => {
      const r = this.record;
      if (r.setup) throw new Refusal('This game has started already.', 409);
      const id = SEATS.find((s) => !r.seats.some((x) => x.id === s));
      if (!id) throw new Refusal('This table is full.', 409);
      const deck = this.rooms.deckOf(order);
      const token = newToken();
      const seat: SeatRecord = { id, name: text(name, 40, 'Your name'), deckName: text(deck.name, 80, 'The deck’s name'), commanders: deck.commanders, cards: deck.cards, ...(deck.skins ? { skins: deck.skins } : {}), key: keyOf(token) };
      this.rooms.store.add(this.code, { k: 'seat', seat });
      r.seats = [...r.seats, seat].sort((a, b) => a.id.localeCompare(b.id));
      this.awaySince.set(id, Date.now());
      this.tellRoom();
      return { seat: id, token };
    });
  }

  leave(token: unknown): Promise<void> {
    return this.inTurn(() => {
      const seat = this.seatOf(token);
      if (!seat) throw new Refusal('That isn’t your seat.', 403);
      if (this.record.setup) throw new Refusal('The game has started: concede instead.', 409);
      this.rooms.store.add(this.code, { k: 'left', seat: seat.id });
      this.record.seats = this.record.seats.filter((s) => s.id !== seat.id);
      for (const [c, s] of this.clients) if (s === seat.id) c.close(4000, 'You left the table.');
      this.tellRoom();
    });
  }

  start(token: unknown): Promise<void> {
    return this.inTurn(async () => {
      const r = this.record;
      if (!this.seatOf(token)) throw new Refusal('Only someone at the table can start the game.', 403);
      if (r.setup) throw new Refusal('This game has started already.', 409);
      if (r.seats.length < 2) throw new Refusal('A game takes two players or more.', 409);
      // Who sits where, and the seed: from the system's own randomness.
      const order = r.seats.map((s) => ({ s, by: randomBytes(8).toString('hex') })).sort((a, b) => a.by.localeCompare(b.by)).map((x) => x.s);
      const setup: MatchSetup = { seed: randomBytes(16).toString('hex'), format: 'commander', seats: order.map((s) => ({ id: s.id, name: s.name, deck: s.cards, ...(s.commanders.length ? { commanders: s.commanders } : {}) })) };
      const cards = this.rooms.definitions(order.flatMap((s) => s.cards));
      this.rooms.store.putCards(this.code, cards);
      const reply = await this.rooms.pool.ask(this.code, { op: 'open', setup, cards, manual: r.settings.manual, log: [], stops: {}, absent: [] });
      if (!reply.ok) throw new Refusal(`The game couldn’t be set up: ${reply.error}`, 500);
      this.rooms.store.add(this.code, { k: 'start', at: Date.now(), setup }, ...(reply.actions?.length ? [{ k: 'a' as const, a: reply.actions }] : []));
      r.setup = setup;
      r.log = [...(reply.actions ?? [])];
      this.open = true;
      this.standing = reply.standing!;
      this.tellRoom();
      for (const [c, seat] of this.clients) await this.sync(c, seat);
      this.clock();
    });
  }

  // -- the game -----------------------------------------------------------------------------------------------------

  /** Has the game open in a thread: played back from what was written down, if it isn't. */
  private async opened(): Promise<void> {
    const r = this.record;
    if (this.open && this.rooms.pool.isOpen(this.code)) return;
    if (!r.setup) throw new Refusal('The game hasn’t started.', 409);
    this.open = false;
    const cards = this.rooms.store.cards(this.code) ?? this.rooms.definitions(r.seats.flatMap((s) => s.cards));
    const picture = this.rooms.store.picture(this.code);
    const base = { op: 'open' as const, setup: r.setup, cards, manual: r.settings.manual, log: r.log, stops: r.stops, absent: r.absent };
    let reply = await this.rooms.pool.ask(this.code, { ...base, ...(picture && picture.n <= r.log.length ? { from: picture } : {}) });
    // A picture that can't be gone on from isn't the end: the game is still all there in its actions.
    if (!reply.ok && picture) {
      if (this.rooms.pool.isOpen(this.code)) await this.rooms.pool.ask(this.code, { op: 'close' });
      reply = await this.rooms.pool.ask(this.code, base);
    }
    if (!reply.ok) {
      if (this.rooms.pool.isOpen(this.code)) await this.rooms.pool.ask(this.code, { op: 'close' });
      throw new Refusal(`This game can’t be taken up again: ${reply.error}`, 500);
    }
    this.open = true;
    this.standing = reply.standing!;
    if (reply.actions?.length) this.took(reply.actions);
    if (r.result && !this.standing.over) await this.rooms.pool.ask(this.code, { op: 'callOff', result: r.result });
    // Whoever is connected goes on from a whole view again.
    for (const [c, seat] of this.clients) await this.sync(c, seat);
  }

  /** Writes down what was done. */
  private took(actions: Action[]): void {
    this.rooms.store.add(this.code, { k: 'a', a: actions });
    this.record.log.push(...actions);
  }

  private async ask(request: Request): Promise<Reply> {
    await this.opened();
    const reply = await this.rooms.pool.ask(this.code, request);
    if (!reply.ok && reply.error === LOST) {
      this.open = false;
      // What was asked for was never done, so it isn't in the log: the game goes on from before it.
      await this.opened();
      return { ok: false, error: 'The engine broke on that and it wasn’t done. The game stands as it was before.', crash: true };
    }
    return reply;
  }

  /** What came of an action: written down, and then told to everyone, each as they saw it. */
  private async settle(reply: Extract<Reply, { ok: true }>): Promise<void> {
    if (reply.actions?.length) this.took(reply.actions);
    this.standing = reply.standing ?? this.standing;
    if (this.standing?.over && !this.record.result) {
      this.record.result = this.standing.result!;
      this.rooms.store.add(this.code, { k: 'end', at: Date.now(), result: this.record.result });
      this.tellRoom();
    }
    this.clock();
    for (const [c, seat] of this.clients) {
      const steps = reply.updates?.[seat];
      if (steps?.length) c.send({ t: 'steps', steps: steps satisfies WireStep[], ...this.now() });
    }
    if (this.record.log.length - this.pictureAt >= PICTURE_EVERY && !this.standing?.over) {
      this.pictureAt = this.record.log.length;
      const p = await this.rooms.pool.ask(this.code, { op: 'snapshot' });
      if (p.ok && p.state) this.rooms.store.putPicture(this.code, { n: p.standing!.n, state: p.state });
    }
  }

  private now(): object {
    return { standing: this.standing, ...(this.deadline ? { deadline: this.deadline } : {}) };
  }

  private async sync(c: Client, seat: string): Promise<void> {
    const reply = await this.rooms.pool.ask(this.code, { op: 'sync', seat });
    if (reply.ok) c.send({ t: 'sync', view: reply.view, stops: this.record.stops[seat] ?? null, ...this.now() });
  }

  /** A player's time for the decision they have now. */
  private clock(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.deadline = 0;
    const s = this.standing;
    const seconds = this.record.settings.clock;
    if (!seconds || !s || s.over || !s.decider || !this.busy) return;
    this.deadline = Date.now() + seconds * 1000;
    const { decider, n } = s;
    this.timer = setTimeout(() => {
      void this.inTurn(async () => {
        if (this.standing?.n !== n || this.standing.decider !== decider) return;
        const reply = await this.ask({ op: 'timeout', seat: decider });
        if (reply.ok) await this.settle(reply);
      }).catch((err: Error) => this.rooms.note(`${this.code}: ${err.message}`));
    }, seconds * 1000);
    this.timer.unref();
  }

  // -- connections --------------------------------------------------------------------------------------------------

  /** Someone connects: a player with their token, or someone watching. */
  enter(c: Client, token: unknown): Promise<void> {
    return this.inTurn(async () => {
      const seat = this.seatOf(token);
      if (token !== undefined && token !== null && !seat) throw new Refusal('That seat isn’t yours, or no longer there.', 403);
      if (!seat && !this.record.settings.watch) throw new Refusal('This table isn’t open to onlookers.', 403);
      const as = seat?.id ?? SPECTATORS;
      if (this.record.setup) await this.opened();
      this.clients.set(c, as);
      if (seat) {
        this.awaySince.delete(seat.id);
        // Back at the table: they decide for themselves again.
        if (this.record.absent.includes(seat.id)) await this.setAbsent(seat.id, false);
      }
      c.send({ t: 'welcome', seat: seat?.id ?? null, room: this.info() });
      this.tellRoom();
      if (this.record.setup) {
        await this.sync(c, as);
        if (!this.timer) this.clock();
      }
    });
  }

  exit(c: Client): void {
    const seat = this.clients.get(c);
    if (seat === undefined) return;
    this.clients.delete(c);
    this.touched = Date.now();
    if (seat !== SPECTATORS && ![...this.clients.values()].includes(seat)) this.awaySince.set(seat, Date.now());
    if (this.open && ![...this.clients.values()].includes(seat)) void this.inTurn(() => this.rooms.pool.ask(this.code, { op: 'watching', seats: [...new Set(this.clients.values())] })).catch(() => undefined);
    this.tellRoom();
  }

  private async setAbsent(seat: PlayerId, absent: boolean): Promise<void> {
    this.rooms.store.add(this.code, { k: 'absent', seat, absent });
    this.record.absent = absent ? [...new Set([...this.record.absent, seat])] : this.record.absent.filter((s) => s !== seat);
    if (this.record.setup && !this.record.result) {
      const reply = await this.ask({ op: 'absent', seat, absent });
      if (reply.ok) await this.settle(reply);
    }
    this.tellRoom();
  }

  /** A message from someone at the table. */
  hear(c: Client, m: Record<string, unknown>): Promise<void> {
    return this.inTurn(async () => {
      const seat = this.clients.get(c);
      if (seat === undefined || seat === SPECTATORS) throw new Refusal('You’re watching: only the players can do that.', 403);
      switch (m.t) {
        case 'act': {
          const action = m.action as Action | undefined;
          if (typeof action !== 'object' || action === null || typeof action.type !== 'string') throw new Refusal('That isn’t an action.');
          const reply = await this.ask({ op: 'act', seat, action: { ...action, player: typeof action.player === 'string' ? action.player : seat }, ...(m.holding === true ? { holding: true } : {}) });
          if (!reply.ok) {
            c.send({ t: 'refused', id: m.id ?? null, error: reply.error });
            if (reply.crash) this.rooms.note(`${this.code}: the engine broke on ${JSON.stringify(action).slice(0, 300)}: ${reply.error}`);
            return;
          }
          await this.settle(reply);
          c.send({ t: 'done', id: m.id ?? null });
          return;
        }
        case 'stops': {
          const stops = stopsFrom(m.stops);
          this.rooms.store.add(this.code, { k: 'stops', seat, stops });
          this.record.stops[seat] = stops;
          if (!this.record.setup || this.record.result) return;
          const reply = await this.ask({ op: 'stops', seat, stops });
          if (reply.ok) await this.settle(reply);
          return;
        }
        case 'until': {
          const u = m.until as { turn?: unknown; step?: unknown } | null;
          const until: PassUntil = u && Number.isInteger(u.turn) ? ({ player: seat, turn: u.turn as number, ...(typeof u.step === 'string' ? { step: u.step } : {}) } as PassUntil) : null;
          const reply = await this.ask({ op: 'until', seat, until });
          if (reply.ok) await this.settle(reply);
          return;
        }
        case 'absent': {
          const who = String(m.seat);
          const since = this.awaySince.get(who);
          if (!this.record.seats.some((s) => s.id === who) || who === seat) throw new Refusal('There is no such player.');
          if (since === undefined || Date.now() - since < this.rooms.away) throw new Refusal('They have to have been away for a minute before you play on without them.', 409);
          return this.setAbsent(who, true);
        }
        case 'hang':
          await this.ask({ op: 'hang' });
          c.send({ t: 'refused', id: m.id ?? null, error: 'It hung, and the game was opened again.' });
          return;
        default:
          throw new Refusal('There is no such message.');
      }
    });
  }

  /** Out of memory; still on disk. */
  async rest(): Promise<void> {
    await this.inTurn(async () => {
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      if (this.open && this.rooms.pool.isOpen(this.code)) await this.rooms.pool.ask(this.code, { op: 'close' });
      this.open = false;
      this.rooms.store.release(this.code);
    });
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    for (const c of this.clients.keys()) c.close(1012, 'The server is starting again. Your game is kept.');
  }
}

const STEPS = new Set(['untap', 'upkeep', 'draw', 'main1', 'beginning_of_combat', 'declare_attackers', 'declare_blockers', 'combat_damage', 'end_of_combat', 'main2', 'end', 'cleanup']);
function stopsFrom(x: unknown): Stops {
  const s = (x ?? {}) as Partial<Stops>;
  const steps = (l: unknown): Stops['mine'] => (Array.isArray(l) ? ([...new Set(l)].filter((v) => STEPS.has(v as string)) as Stops['mine']) : []);
  return { ...DEFAULT_STOPS, mine: steps(s.mine), theirs: steps(s.theirs), skipIfNothing: s.skipIfNothing === true, hold: s.hold === true };
}

/** Every room there is. */
export class Rooms {
  private readonly live = new Map<string, Room>();
  private count: number;
  /** How long a player has to have been away before the others may play on without them. */
  away = process.env.TEST_HOOKS === '1' ? 50 : AWAY;

  constructor(
    readonly store: Store,
    readonly pool: GamePool,
    private readonly find: (name: string) => CardDef | undefined,
    private readonly dungeons: Record<string, CardDef>,
    private readonly config: Config,
    readonly note: (text: string) => void,
  ) {
    this.count = store.codes().length;
  }

  get size(): number {
    return this.count;
  }
  get inMemory(): number {
    return this.live.size;
  }

  create(settings: unknown): Room {
    if (this.count >= this.config.maxRooms) throw new Refusal('The server is full. Try again later.', 503);
    const s = (settings ?? {}) as Partial<RoomSettings>;
    const clock = Number(s.clock ?? 0);
    const clean: RoomSettings = { clock: Number.isFinite(clock) && clock > 0 ? Math.min(3600, Math.max(5, Math.round(clock))) : 0, manual: s.manual !== false, watch: s.watch === true };
    let code = newCode();
    while (this.live.has(code) || this.store.exists(code)) code = newCode();
    const at = Date.now();
    this.store.add(code, { k: 'room', v: 1, code, at, settings: clean });
    const room = new Room({ code, created: at, touched: at, settings: clean, seats: [], setup: null, log: [], stops: {}, absent: [], result: null }, this);
    this.live.set(code, room);
    this.count++;
    return room;
  }

  /** A room by its code: from memory, or from its file. */
  get(code: unknown): Room {
    const c = typeof code === 'string' ? code.trim().toUpperCase() : '';
    const there = this.live.get(c);
    if (there) return there;
    const record = /^[A-HJKMNP-Z2-9]{6}$/.test(c) ? this.store.read(c) : null;
    if (!record) throw new Refusal('There is no table with that code.', 404);
    const room = new Room(record, this);
    this.live.set(c, room);
    return room;
  }

  /** A deck as someone sent it, with every name known. */
  deckOf(x: unknown): DeckOrder {
    const d = (x ?? {}) as Partial<DeckOrder>;
    const names = (l: unknown, max: number): string[] => (Array.isArray(l) && l.length <= max && l.every((n) => typeof n === 'string' && n.length < 200) ? (l as string[]) : []);
    const cards = names(d.cards, 250);
    if (cards.length < 40) throw new Refusal('A deck has from 40 to 250 cards.');
    const unknown = [...new Set(cards.filter((n) => !this.find(n)))];
    if (unknown.length) throw new Refusal(`The server doesn’t know ${unknown.slice(0, 5).join(', ')}${unknown.length > 5 ? ` and ${unknown.length - 5} more` : ''}.`);
    const key = (n: string): string => this.find(n)!.name;
    const all = cards.map(key);
    const commanders = names(d.commanders, 2).map((n) => (this.find(n) ? key(n) : n));
    if (commanders.some((c) => !all.includes(c))) throw new Refusal('The commander has to be one of the deck’s cards.');
    const skins = d.skins && typeof d.skins === 'object' && JSON.stringify(d.skins).length < 60_000 ? d.skins : undefined;
    return { name: typeof d.name === 'string' ? d.name : 'A deck', commanders, cards: all, ...(skins ? { skins } : {}) };
  }

  definitions(names: readonly string[]): Record<string, CardDef> {
    const out: Record<string, CardDef> = { ...this.dungeons };
    for (const n of names) out[n] = this.find(n)!;
    return out;
  }

  /** Rooms nobody is in leave memory after a while, and the disk after a longer one. */
  async tidy(idle = 10 * 60_000): Promise<void> {
    const now = Date.now();
    for (const [code, room] of this.live) {
      if (room.busy || now - room.touched < idle) continue;
      this.live.delete(code);
      await room.rest();
    }
    const old = now - this.config.keepHours * 3600_000;
    for (const code of this.store.codes()) {
      if (this.live.has(code)) continue;
      const r = this.store.touchedAt(code);
      if (r !== null && r < old) {
        this.store.remove(code);
        this.count--;
      }
    }
  }

  stop(): void {
    for (const r of this.live.values()) r.stop();
  }
}

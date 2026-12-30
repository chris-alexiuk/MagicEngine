import { stateFromView, type Action, type GameEvent, type GameState, type PlayerId, type PlayerView } from '@mtg/engine';
import { patchView, type LoopDone, type PassUntil, type Stops, type TableLoop, type ViewPatch } from '@mtg/host';
import type { Printing } from '../skins';
import type { GameSetup, Seat } from './session';

/**
 * A game played over the network: the connection to it, kept up through drops and restarts, and the game as this seat sees
 * it. The server holds the game; what is here is what it said of it.
 */

export interface RoomInfo {
  code: string;
  settings: { clock: number; manual: boolean; watch: boolean };
  state: 'waiting' | 'playing' | 'over';
  seats: { id: PlayerId; name: string; deckName: string; commanders: string[]; here: boolean; absent: boolean; skins?: Record<string, Printing> }[];
  watching: number;
}

export interface Step {
  action: Action;
  before: GameState;
  after: GameState;
  events: GameEvent[];
  /** Not one action but a loop gone round, and what came of it. */
  loop?: LoopDone;
}
/** What has arrived and isn't on the table yet: things that happened — or, after a gap, the game as it is. */
export type Arrived = { steps: Step[] } | { whole: GameState };

/** A seat somewhere, as this browser remembers it. */
export interface Ticket {
  server: string;
  code: string;
  /** Null: watching. */
  token: string | null;
}

const TICKETS = 'mtg-online-v1';
export function tickets(): Ticket[] {
  try {
    const v = JSON.parse(localStorage.getItem(TICKETS) ?? '[]') as Ticket[];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
export function keepTicket(t: Ticket): void {
  try {
    localStorage.setItem(TICKETS, JSON.stringify([t, ...tickets().filter((x) => x.code !== t.code || x.server !== t.server)].slice(0, 12)));
  } catch {
    /* then a reload loses the seat */
  }
}
export function dropTicket(code: string): void {
  try {
    localStorage.setItem(TICKETS, JSON.stringify(tickets().filter((t) => t.code !== code)));
  } catch {
    /* nothing to drop */
  }
}

const SERVER = 'mtg-server';
/** Where games are played: the server this page came from, unless told otherwise. */
export function serverAddress(): string {
  try {
    const own = localStorage.getItem(SERVER);
    if (own) return own;
  } catch {
    /* the usual one */
  }
  return (import.meta.env.VITE_SERVER as string | undefined) ?? location.origin;
}
export function setServerAddress(url: string): void {
  try {
    if (url) localStorage.setItem(SERVER, url.replace(/\/+$/, ''));
    else localStorage.removeItem(SERVER);
  } catch {
    /* only for now, then */
  }
}
/** Whether there is a game server there. */
export async function serverThere(url: string): Promise<boolean> {
  try {
    const r = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(5000) });
    return r.ok && ((await r.json()) as { ok?: boolean }).ok === true;
  } catch {
    return false;
  }
}

export async function ask<T>(server: string, path: string, body?: object): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`${server}/api/rooms${path}`, body ? { method: 'POST', body: JSON.stringify(body) } : {});
  } catch {
    throw new Error('The game server can’t be reached.');
  }
  const v = (await r.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!r.ok || !v) throw new Error(v?.error ?? `The game server answered with an error (${r.status}).`);
  return v;
}

/** The part of a deck the server needs. */
export const deckFor = (s: Seat): object => ({ name: s.deckName, commanders: s.commanders, ...(s.companion ? { companion: s.companion } : {}), cards: s.cards, ...(s.skins ? { skins: s.skins } : {}) });

export class OnlineGame {
  room: RoomInfo | null = null;
  seat: PlayerId | null = null;
  /** Whether the connection is up now. */
  connected = false;
  /** Why it can't go on, if it can't. */
  problem: string | null = null;
  /** When the time of whoever is deciding runs out, by this browser's clock. */
  deadline = 0;
  decider: PlayerId | null = null;
  /** What whoever decides could go round again, or proposes to. */
  loop: TableLoop | null = null;
  /** The stops the server has for this seat. */
  stops: Stops | null = null;
  /** The game as last told. */
  state: GameState | null = null;
  private view: PlayerView | null = null;
  private known: PlayerView['cards'] = {};
  private queue: Arrived[] = [];
  private ws: WebSocket | null = null;
  private tries = 0;
  private again: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private asked = new Map<number, (error: string | null) => void>();
  private n = 0;
  private listeners = new Set<() => void>();
  version = 0;

  constructor(readonly ticket: Ticket) {
    this.connect();
    window.addEventListener('online', this.hurry);
    document.addEventListener('visibilitychange', this.hurry);
  }

  readonly subscribe = (f: () => void): (() => void) => {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  };
  readonly at = (): number => this.version;
  private changed(): void {
    this.version++;
    for (const f of this.listeners) f();
  }

  /** Back from sleep, or on the network again: no waiting for the next try. */
  private readonly hurry = (): void => {
    if (this.closed || this.connected || document.visibilityState === 'hidden' || !this.again) return;
    clearTimeout(this.again);
    this.again = null;
    this.connect();
  };

  private connect(): void {
    if (this.closed) return;
    const ws = new WebSocket(`${this.ticket.server.replace(/^http/, 'ws')}/play`);
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ t: 'enter', room: this.ticket.code, ...(this.ticket.token ? { token: this.ticket.token } : {}) }));
    ws.onmessage = (e) => this.hear(JSON.parse(String(e.data)) as Record<string, unknown> & { t: string });
    ws.onclose = () => {
      if (this.ws !== ws || this.closed) return;
      this.connected = false;
      for (const f of this.asked.values()) f('The connection was lost before that arrived. Look at the table and try again.');
      this.asked.clear();
      // Tried again at once, and then less and less often; never all of a table's players at the same moment.
      const wait = Math.min(15_000, 400 * 2 ** this.tries++) * (0.6 + Math.random() * 0.8);
      if (!this.problem) this.again = setTimeout(() => ((this.again = null), this.connect()), wait);
      this.changed();
    };
  }

  private hear(m: Record<string, unknown> & { t: string }): void {
    const standing = m.standing as { decider: PlayerId | null; over: boolean; loop?: TableLoop } | undefined;
    if (standing) {
      this.decider = standing.over ? null : standing.decider;
      this.loop = standing.over ? null : (standing.loop ?? null);
      this.deadline = typeof m.deadline === 'number' ? m.deadline : 0;
    }
    switch (m.t) {
      case 'welcome':
        this.connected = true;
        this.tries = 0;
        this.seat = m.seat as PlayerId | null;
        this.room = m.room as RoomInfo;
        break;
      case 'room':
        this.room = m.room as RoomInfo;
        break;
      case 'sync':
        this.view = m.view as PlayerView;
        this.known = { ...this.view.cards };
        this.stops = (m.stops as Stops | null) ?? null;
        this.state = stateFromView(this.view);
        this.queue = [{ whole: this.state }];
        break;
      case 'steps': {
        const steps: Step[] = [];
        for (const s of m.steps as { action: Action; events: GameEvent[]; patch: ViewPatch; loop?: LoopDone }[]) {
          this.view = patchView(this.view, s.patch, this.known);
          const after = stateFromView(this.view);
          steps.push({ action: s.action, events: s.events, before: this.state ?? after, after, ...(s.loop ? { loop: s.loop } : {}) });
          this.state = after;
        }
        this.queue.push({ steps });
        break;
      }
      case 'done':
      case 'refused':
        this.answer(m.id, m.t === 'refused' ? String(m.error) : null);
        return;
      case 'error':
        if (m.id !== null && m.id !== undefined && this.asked.has(m.id as number)) this.answer(m.id, String(m.error));
        else if (!this.room) {
          // Not let in: no use in trying again.
          this.problem = String(m.error);
          this.ws?.close();
        }
        break;
    }
    this.changed();
  }

  private answer(id: unknown, error: string | null): void {
    const f = this.asked.get(id as number);
    this.asked.delete(id as number);
    f?.(error);
    this.changed();
  }

  /** The next thing to show, taken off the queue. */
  take(): Arrived | null {
    // Far behind (a tab that slept): straight to how things are.
    if (this.queue.length > 6 && this.state) this.queue = [{ whole: this.state }];
    return this.queue.shift() ?? null;
  }
  get waiting(): boolean {
    return this.queue.length > 0;
  }
  /** An action is on its way and hasn't been answered. */
  get sending(): boolean {
    return this.asked.size > 0;
  }

  private send(m: object): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN || !this.connected) return false;
    this.ws.send(JSON.stringify(m));
    return true;
  }

  /** Sends an action; what comes back is why it was refused, or null once it is done. */
  act(action: Action, holding = false): Promise<string | null> {
    return this.request({ t: 'act', action, ...(holding ? { holding: true } : {}) });
  }
  /** About a loop: to look for one ({}), to propose going round it so often, to take that back; or to let another's happen or not. */
  aboutLoop(what: { times?: number; back?: true; let?: boolean }): Promise<string | null> {
    return this.request({ t: 'loop', ...what });
  }
  private request(m: object): Promise<string | null> {
    const id = ++this.n;
    if (!this.send({ ...m, id })) return Promise.resolve('There is no connection to the game right now. It is being tried again.');
    return new Promise((resolve) => {
      this.asked.set(id, resolve);
      this.changed();
    });
  }
  setStops(stops: Stops): void {
    this.stops = stops;
    this.send({ t: 'stops', stops });
  }
  setUntil(until: PassUntil): void {
    this.send({ t: 'until', until });
  }
  playOnWithout(seat: PlayerId): void {
    this.send({ t: 'absent', seat });
  }

  close(): void {
    this.closed = true;
    if (this.again) clearTimeout(this.again);
    window.removeEventListener('online', this.hurry);
    document.removeEventListener('visibilitychange', this.hurry);
    this.ws?.close();
  }

  /** The table's seats as the rest of the app knows them. */
  setup(): GameSetup {
    const order = this.state?.order ?? [];
    const seats = [...(this.room?.seats ?? [])].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    return { mode: 'online', seed: 0, seats: seats.map((s) => ({ id: s.id, name: s.name, deckName: s.deckName, commanders: s.commanders, cards: [], ...(s.skins ? { skins: s.skins } : {}) })) };
  }
}

import type { Action, GameEvent, GameState, PlayerId, PlayerView, SeenAction } from '@mtg/engine';
import { diffView, isQuiet, Table, type LoopDone, type MatchResult, type MatchSetup, type PassUntil, type Stops, type TableLoop, type TableStep, type ViewPatch } from '@mtg/host';
import type { CardDef } from '@mtg/schema';

/**
 * What games run in. The rules engine works here and nowhere else in the server: whatever it does — take long, break, never
 * come back — the rest goes on, and the games it held are opened again from what was written down.
 */

/** Everyone who isn't playing sees the same. */
export const SPECTATORS = '';

export interface WireStep {
  action: SeenAction;
  events: GameEvent[];
  patch: ViewPatch;
  /** Not one action but a loop gone round, and what came of it. */
  loop?: LoopDone;
}

/** How a game stands, for whoever runs the room. */
export interface Standing {
  /** Actions taken so far. */
  n: number;
  decider: PlayerId | null;
  over: boolean;
  result: MatchResult | null;
  turn: number;
  /** What could be done again, or is proposed to be. */
  loop?: TableLoop;
}

export type Request =
  | { op: 'open'; setup: MatchSetup; cards: Record<string, CardDef>; manual: boolean; log: Action[]; from?: { n: number; state: Omit<GameState, 'cards'> }; stops: Record<PlayerId, Stops>; absent: PlayerId[] }
  | { op: 'act'; seat: PlayerId; action: Action; holding?: boolean }
  | { op: 'timeout'; seat: PlayerId }
  /** About a loop: to look for one (nothing else said), to propose going round it so many times, to take that back; or to let another player's happen, or not. */
  | { op: 'loop'; seat: PlayerId; times?: number; back?: boolean; let?: boolean }
  | { op: 'stops'; seat: PlayerId; stops: Stops }
  | { op: 'until'; seat: PlayerId; until: PassUntil }
  | { op: 'absent'; seat: PlayerId; absent: boolean }
  | { op: 'sync'; seat: PlayerId | typeof SPECTATORS }
  | { op: 'watching'; seats: string[] }
  | { op: 'callOff'; result: MatchResult }
  | { op: 'snapshot' }
  | { op: 'close' }
  | { op: 'hang' };

export type Reply =
  | { ok: true; standing?: Standing; actions?: Action[]; updates?: Record<string, WireStep[]>; view?: PlayerView; state?: Omit<GameState, 'cards'>; digest?: string }
  | { ok: false; error: string; crash?: true };

interface Held {
  table: Table;
  watching: Set<string>;
  /** What each seat was last sent, and the definitions it has. */
  sent: Map<string, { view: PlayerView; known: Set<string>; cards: Record<string, CardDef> }>;
}

const tables = new Map<string, Held>();
const viewer = (seat: string): PlayerId | null => (seat === SPECTATORS ? null : seat);

function standing(t: Table): Standing {
  const m = t.match;
  const { loop } = t;
  return { n: m.log.length, decider: m.decider, over: m.over, result: m.result, turn: m.state.turn, ...(loop ? { loop } : {}) };
}

/** Runs something that takes actions, and makes of them what each seat is told. */
function telling(h: Held, run: (each: (s: TableStep) => void) => { ok: true } | { ok: false; error: string; crash?: true }): Reply {
  const { match } = h.table;
  const actions: Action[] = [];
  const updates: Record<string, WireStep[]> = {};
  const waiting = new Map<string, { action: SeenAction; events: GameEvent[]; loop?: LoopDone }>();
  const flush = (seat: string): void => {
    const w = waiting.get(seat);
    if (!w) return;
    waiting.delete(seat);
    const view = match.view(viewer(seat));
    const last = h.sent.get(seat);
    const known = last?.known ?? new Set<string>();
    const patch = diffView(last?.view ?? null, view, known);
    (updates[seat] ??= []).push({ ...w, patch });
    h.sent.set(seat, { view, known, cards: patch.cards ? { ...last?.cards, ...patch.cards } : (last?.cards ?? {}) });
  };
  const r = run(({ action, events, loop }) => {
    if (loop) for (const a of loop.actions) actions.push(a);
    else actions.push(action);
    for (const seat of h.watching) {
      const seen = match.seen(action, events, viewer(seat));
      const w = waiting.get(seat);
      // (Passes nobody sees anything of go with what comes after them.)
      waiting.set(seat, { action: seen.action, events: [...(w?.events ?? []), ...seen.events], ...(loop ? { loop: loop.done } : {}) });
      if (loop || !isQuiet(events)) flush(seat);
    }
  });
  if (!r.ok) return r;
  for (const seat of h.watching) flush(seat);
  return { ok: true, standing: standing(h.table), actions, updates };
}

function handle(id: string, r: Request): Reply {
  if (r.op === 'open') {
    const opts = { cards: r.cards, manual: r.manual };
    let table: Table;
    if (r.from) {
      // From the last picture taken of it, and what was done since.
      table = Table.resume(r.setup, opts, { ...r.from.state, cards: r.cards } as GameState, r.log.slice(0, r.from.n));
      for (const a of r.log.slice(r.from.n)) {
        const done = table.match.redo(a);
        if (!done.ok) return { ok: false, error: `The game no longer plays back: ${done.error}` };
      }
    } else table = new Table(r.setup, opts, r.log.length ? r.log : undefined);
    for (const [seat, stops] of Object.entries(r.stops)) table.setStops(seat, stops);
    for (const seat of r.absent) table.absent.add(seat);
    const h: Held = { table, watching: new Set(), sent: new Map() };
    tables.set(id, h);
    return telling(h, (each) => (table.advance(each), { ok: true }));
  }
  const h = tables.get(id);
  if (!h) return { ok: false, error: 'That game isn’t open here.' };
  const { table } = h;
  switch (r.op) {
    case 'act':
      return telling(h, (each) => table.act(r.seat, r.action, each, r.holding));
    case 'timeout':
      return telling(h, (each) => table.timeOut(r.seat, each));
    case 'loop':
      return telling(h, (each) => (r.let !== undefined ? table.answerLoop(r.seat, r.let, each) : r.back ? table.takeBack(r.seat) : r.times !== undefined ? table.propose(r.seat, r.times, each) : table.lookForLoop(r.seat)));
    case 'stops':
      table.setStops(r.seat, r.stops);
      return telling(h, (each) => (table.advance(each), { ok: true }));
    case 'until':
      table.setUntil(r.seat, r.until);
      return telling(h, (each) => (table.advance(each), { ok: true }));
    case 'absent':
      if (r.absent) table.absent.add(r.seat);
      else table.absent.delete(r.seat);
      return telling(h, (each) => (table.advance(each), { ok: true }));
    case 'watching':
      h.watching = new Set(r.seats);
      for (const seat of h.sent.keys()) if (!h.watching.has(seat)) h.sent.delete(seat);
      return { ok: true };
    case 'sync': {
      h.watching.add(r.seat);
      // What the seat's other screens have been sent is what this one gets too: they go on from the same view.
      let last = h.sent.get(r.seat);
      if (!last) {
        const view = table.match.view(viewer(r.seat));
        last = { view, known: new Set(Object.keys(view.cards)), cards: view.cards };
        h.sent.set(r.seat, last);
      }
      // (With every definition its other screens have: the patches to come leave those out.)
      return { ok: true, view: { ...last.view, cards: last.cards }, standing: standing(table) };
    }
    case 'callOff':
      table.match.callOff(r.result);
      return { ok: true, standing: standing(table) };
    case 'snapshot': {
      const { cards: _cards, ...state } = table.match.state;
      return { ok: true, state, standing: standing(table), digest: table.match.digest() };
    }
    case 'close':
      tables.delete(id);
      return { ok: true };
    case 'hang':
      // For the tests: what an engine that never comes back does.
      if (process.env.TEST_HOOKS === '1') for (;;);
      return { ok: false, error: 'No.' };
  }
}

/** What is asked, answered: whatever breaks in here is the answer too. */
export function answer(id: string, request: Request): Reply {
  try {
    return handle(id, request);
  } catch (err) {
    return { ok: false, error: (err as Error).message, crash: true };
  }
}

import type { Action, GameEvent, GameState } from '@mtg/engine';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { reducedMotion } from '../components/glass';

/**
 * What the table shows between two decisions. One click can carry a game a long way (a spell, its resolving, three
 * triggers, combat, somebody's whole turn), and the engine reports every step of it with the state before and after. This
 * turns those steps into beats, and plays them one at a time, so that what happened is seen to happen.
 *
 * Nothing here decides anything: the game is already where it's going. The last beat's state is the game's own, and the
 * player can act the moment it is shown — a single step (a land, a spell cast) never makes anyone wait.
 */

export type Speed = 'full' | 'fast' | 'off';

export interface Moment {
  action: Action;
  before: GameState;
  after: GameState;
  events: GameEvent[];
}

/** Something that happened, big enough to be shown: one engine step, with the unremarkable ones before it folded in. */
export interface Beat {
  before: GameState;
  after: GameState;
  events: GameEvent[];
}

/** One picture held on the table: a beat's state before (while a blow or a bolt is on its way), or after it. */
export interface Frame {
  beat: Beat;
  phase: 'lead' | 'main';
  state: GameState;
  /** How long it's held before the next. */
  ms: number;
  /** How fast things move in it: 1 as they are drawn, less is quicker. */
  pace: number;
  /** How many of the new log lines have been told by now. */
  log: number;
}

const PACE: Record<Speed, number> = { full: 1, fast: 0.55, off: 0 };
/** However much happens at once, it is all told in about this long. */
const LONGEST = 5200;
/** The longer others have been at it since the player last decided something, the quicker it is told. */
const hurry = (shown: number): number => (shown < 4000 ? 1 : shown < 8000 ? 0.65 : 0.4);

/** How long something that happened is worth looking at. */
function weight(e: GameEvent): number {
  switch (e.type) {
    case 'cast':
      return 640;
    case 'ability_activated':
      return 520;
    case 'triggered':
      return 460;
    case 'resolved':
      return 300;
    case 'fizzled':
    case 'countered':
      return 620;
    case 'land_played':
      return 420;
    case 'attacks_declared':
      return e.attacks.length ? 640 : 0;
    case 'blocks_declared':
      return e.blocks.length ? 560 : 0;
    case 'damage':
      return e.combat ? 760 : 620;
    case 'life':
      return 520;
    case 'prevented':
      return e.to ? 560 : 0;
    case 'moved':
      return e.from === 'battlefield' || e.to === 'battlefield' ? 480 : e.from === 'library' && e.to === 'library' ? 0 : 280;
    case 'created':
    case 'emblem':
      return 420;
    case 'counters':
    case 'player_counters':
      return 340;
    case 'transformed':
    case 'flipped':
    case 'turned_face_up':
      return 460;
    case 'drew':
      return 280;
    case 'turn_began':
      // (The banner stays a while longer by itself.)
      return 560;
    case 'monarch':
    case 'day_night':
      return 420;
    case 'player_lost':
      return 1000;
    default:
      return 0;
  }
}

/** The draw of a turn's draw step, and nothing else: the card may still be on its way as the next thing happens. */
const plainDraw = (events: GameEvent[]): boolean =>
  events.filter((e) => e.type === 'drew').length === 1 && events.every((e) => e.type === 'drew' || (e.type === 'moved' && e.from === 'library' && e.to === 'hand') || !weight(e));

/** Time for something to cross the table before what it does is shown: an attacker's lunge, a spell's bolt. */
function leadOf(events: GameEvent[], before: GameState): number {
  if (events.some((e) => (e.type === 'damage' && e.combat) || (e.type === 'prevented' && e.to && before.combat?.attackers[e.source]))) return 300;
  const hits = events.some((e) => e.type === 'resolved' && e.entry.targets.flat().length > 0);
  return hits ? 260 : 0;
}

/**
 * The pictures to show for what just happened, in order. Empty: go straight to the end. `handover`: somebody else decides
 * next, so the table is about to turn to them (or the curtain to fall): the last picture is held first, like the others.
 * `shown`: for how long things have been shown already since the player last decided something.
 */
export function framesOf(moments: readonly Moment[], logEnds: readonly number[], speed: Speed, handover = false, shown = 0): Frame[] {
  const pace = PACE[speed];
  if (!pace || !moments.length) return [];
  const out: Frame[] = [];
  let held: { before: GameState; events: GameEvent[] } | null = null;
  moments.forEach((m, i) => {
    const events = held ? [...held.events, ...m.events] : m.events;
    const before = held ? held.before : m.before;
    const heavy = m.events.map(weight).filter((w) => w > 0);
    const last = i === moments.length - 1;
    // A pass, or a step where nothing happens, isn't a picture of its own.
    if (!heavy.length && !last) {
      held = { before, events };
      return;
    }
    held = null;
    const beat: Beat = { before, after: m.after, events };
    const lead = leadOf(events, before);
    const told = logEnds[i] ?? 0;
    if (lead) out.push({ beat, phase: 'lead', state: before, ms: lead, pace, log: i ? (logEnds[i - 1] ?? 0) : 0 });
    const holds = !last || (handover && heavy.length > 0);
    const ms = plainDraw(m.events) ? 120 : Math.min(1300, Math.max(0, ...heavy) + 70 * Math.min(heavy.length - 1, 5));
    out.push({ beat, phase: 'main', state: m.after, ms: holds ? ms : 0, pace, log: told });
    if (last && holds) out.push({ beat: { before: m.after, after: m.after, events: [] }, phase: 'main', state: m.after, ms: 0, pace, log: told });
  });
  const total = out.reduce((n, f) => n + f.ms, 0);
  const squeeze = Math.min(1, LONGEST / Math.max(total, 1));
  let told = shown;
  for (const f of out) {
    f.pace = pace * hurry(told);
    f.ms = Math.round(f.ms * f.pace * squeeze);
    told += f.ms;
  }
  return out;
}

export interface Reel {
  frames: Frame[];
  i: number;
  /** Log lines there were before any of this. */
  log0: number;
  /** Jumped to the end: show how things stand, without playing what was passed over. */
  skipped?: boolean;
}

export interface Playback {
  /** What the table shows: the game, or how it stood at the beat being played. */
  state: GameState;
  /** Something is still being shown; the game itself is further on. */
  busy: boolean;
  frame: Frame | null;
  skipped: boolean;
  /** How many log lines have been told, while something is being shown. */
  log: number | null;
  /** `own`: it came of something the player decided (what others do after it is told quicker the longer it takes). */
  play: (moments: readonly Moment[], logEnds: readonly number[], log0: number, handover: boolean, own: boolean) => void;
  skip: () => void;
  clear: () => void;
}

/** Plays what happened on its way to `final` (the game's own state). */
export function usePlayback(final: GameState, speed: Speed): Playback {
  const [reel, setReel] = useState<Reel | null>(null);
  const pace = useRef(speed);
  pace.current = speed;
  const shown = useRef(0);
  const lastFrame = reel ? reel.frames.length - 1 : 0;
  const busy = Boolean(reel && reel.i < lastFrame);
  useEffect(() => {
    if (!reel || reel.i >= reel.frames.length - 1) return;
    const t = setTimeout(() => setReel((r) => (r === reel ? { ...r, i: r.i + 1 } : r)), reel.frames[reel.i]!.ms);
    return () => clearTimeout(t);
  }, [reel]);
  const play = useCallback((moments: readonly Moment[], logEnds: readonly number[], log0: number, handover: boolean, own: boolean) => {
    if (own) shown.current = 0;
    const frames = framesOf(moments, logEnds, reducedMotion() ? 'off' : pace.current, handover, shown.current);
    shown.current += frames.reduce((n, f) => n + f.ms, 0);
    setReel(frames.length ? { frames, i: 0, log0 } : null);
  }, []);
  const skip = useCallback(() => setReel((r) => (r && r.i < r.frames.length - 1 ? { ...r, i: r.frames.length - 1, skipped: true } : r)), []);
  const clear = useCallback(() => setReel(null), []);
  const frame = reel?.frames[reel.i] ?? null;
  return useMemo(
    () => ({ state: busy ? frame!.state : final, busy, frame, skipped: Boolean(reel?.skipped), log: busy && reel ? reel.log0 + frame!.log : null, play, skip, clear }),
    [busy, frame, final, reel, play, skip, clear],
  );
}

// ---------------------------------------------------------------------------
// How this person likes their table
// ---------------------------------------------------------------------------

export interface TableSettings {
  speed: Speed;
  sound: boolean;
}
const SETTINGS_KEY = 'mtg-table-v1';

export function useTableSettings(): [TableSettings, (s: Partial<TableSettings>) => void] {
  const [settings, set] = useState<TableSettings>(() => {
    const usual: TableSettings = { speed: 'full', sound: false };
    try {
      const v = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<TableSettings>;
      return { speed: v.speed === 'fast' || v.speed === 'off' ? v.speed : usual.speed, sound: v.sound === true };
    } catch {
      return usual;
    }
  });
  const update = (part: Partial<TableSettings>) => {
    const next = { ...settings, ...part };
    set(next);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {
      /* not remembered */
    }
  };
  return [settings, update];
}

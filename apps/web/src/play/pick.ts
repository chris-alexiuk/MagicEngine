import type { GameState, PlayerId, Target } from '@mtg/engine';
import { sameTarget } from '@mtg/host';

export { liveCandidates, playerOfTarget, promptRange } from '@mtg/host';

/**
 * What the board offers to click right now. While a choice is being made, only these objects, players and stack
 * entries respond; they come from the engine's candidates (a target prompt or a pending choice), never from the UI.
 */
export interface Pick {
  objects: ReadonlySet<string>;
  players: ReadonlySet<string>;
  entries: ReadonlySet<string>;
  /** What's chosen so far (shown as selected). */
  chosen: readonly Target[];
  onPick: (t: Target) => void;
}

export function pickOf(candidates: readonly Target[], chosen: readonly Target[], onPick: (t: Target) => void): Pick {
  return {
    objects: new Set(candidates.flatMap((t) => (t.kind === 'object' ? [t.object] : []))),
    players: new Set(candidates.flatMap((t) => (t.kind === 'player' ? [t.player] : []))),
    entries: new Set(candidates.flatMap((t) => (t.kind === 'ability' ? [t.entry] : []))),
    chosen,
    onPick,
  };
}

/**
 * A library as one looks through it for a card: by name, and of a card with several copies no more of them than can be
 * taken, the first with how many there are. What the search takes from another zone comes after.
 */
export function lookedThrough(ids: readonly string[], max: number, of: (id: string) => { name: string; zone: string }): { id: string; copies: number }[] {
  const groups = new Map<string, { name: string; zone: string; ids: string[] }>();
  for (const id of ids) {
    const o = of(id);
    const key = `${o.zone}|${o.name}`;
    const g = groups.get(key);
    if (g) g.ids.push(id);
    else groups.set(key, { ...o, ids: [id] });
  }
  return [...groups.values()]
    .sort((a, b) => Number(a.zone !== 'library') - Number(b.zone !== 'library') || a.name.localeCompare(b.name))
    .flatMap((g) => g.ids.slice(0, Math.max(1, max)).map((id, i) => ({ id, copies: i ? 1 : g.ids.length })));
}

/**
 * Where the things to pick are, as classes of the table: on a small screen that part of it gets the room (table.css), so
 * that none of them is out of sight.
 */
export function pickPlaces(g: GameState, seat: PlayerId, pick: Pick | null): string {
  if (!pick) return '';
  const at = new Set<string>();
  for (const id of pick.objects) {
    const o = g.objects[id];
    if (o?.zone === 'battlefield') at.add(o.controller === seat ? 'mine' : 'theirs');
    else if (o?.zone === 'hand' || o?.zone === 'stack') at.add(o.zone);
  }
  if (pick.entries.size) at.add('stack');
  // (On both sides: both as they are.)
  if (at.has('mine') && at.has('theirs')) at.delete('mine'), at.delete('theirs');
  return [' picking', ...[...at].map((x) => `pick-${x}`)].join(' ');
}

export const isChosen = (pick: Pick | null, t: Target) => Boolean(pick?.chosen.some((c) => sameTarget(c, t)));

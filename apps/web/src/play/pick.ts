import type { Target, TargetPrompt } from '@mtg/engine';
import { sameTarget } from '@mtg/host';

export { liveCandidates, playerOfTarget } from '@mtg/host';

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

export const isChosen = (pick: Pick | null, t: Target) => Boolean(pick?.chosen.some((c) => sameTarget(c, t)));

/** The fewest and most targets a prompt takes. */
export function promptRange(pr: TargetPrompt): [number, number] {
  return pr.upTo ? [pr.min ?? 0, pr.count] : [pr.count, pr.count];
}

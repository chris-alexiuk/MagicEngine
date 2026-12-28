import type { GameState, PlayerId } from './types.js';

/**
 * CR 723: controlling another player. Emrakul, the Promised End: "you gain control of target opponent during that player's
 * next turn." The controlled player is still the one who acts — it's their turn, their priority, their cards and mana — and
 * somebody else decides what they do. So the engine takes and offers their actions as ever, in their name; whoever holds the
 * game (a server, a table, a benchmark) asks `decidesFor` whose decision it is, and a view shows the one what the other sees.
 */

/** Who makes this player's decisions now: another player for the turn they control them, else the player (CR 723.5). */
export function decidesFor(g: Pick<GameState, 'controlled' | 'players'>, player: PlayerId): PlayerId {
  const c = g.controlled;
  return c && c.player === player && !g.players[c.by]?.lost ? c.by : player;
}

/** The players whose hidden information this one sees: their own, and that of a player they control (CR 723.4). */
export function eyesOf(g: Pick<GameState, 'controlled' | 'players'>, viewer: PlayerId | null): ReadonlySet<PlayerId | null> {
  return new Set(viewer !== null && g.controlled && decidesFor(g, g.controlled.player) === viewer ? [viewer, g.controlled.player] : [viewer]);
}

/** CR 500.7: a turn after this one, before any given earlier. Its id: what "that turn" is known by. */
export function giveExtraTurn(g: GameState, player: PlayerId): string {
  const id = `x${g.nextId++}`;
  (g.extraTurns ??= []).unshift({ id, player });
  return id;
}

/** CR 723.1: as a player's turn begins — control promised for their next turn starts, and what was before it ends. */
export function controlAsTurnBegins(g: GameState, player: PlayerId): void {
  delete g.controlled;
  const waiting = (g.controlNext ?? []).filter((c) => c.player === player);
  if (!waiting.length) return;
  g.controlNext = g.controlNext!.filter((c) => c.player !== player);
  if (!g.controlNext.length) delete g.controlNext;
  // CR 723.1a: the last one created is the one that works — but each extra turn promised with one is still taken.
  const { by } = waiting[waiting.length - 1]!;
  g.controlled = { player, by };
  for (const c of waiting) if (c.extraTurn) giveExtraTurn(g, player);
}

import type { GameState, PlayerId, Target, TargetPrompt } from '@mtg/engine';

/** Choosing targets one prompt after another, as a client or a player's program does. */

export const sameTarget = (a: Target, b: Target) =>
  a.kind === b.kind && (a.kind === 'player' ? a.player === (b as typeof a).player : a.kind === 'object' ? a.object === (b as typeof a).object : a.entry === (b as typeof a).entry);

/** The player a target stands for: the player, or the permanent's controller (a card's owner elsewhere). */
export function playerOfTarget(g: GameState, t: Target | undefined): PlayerId | undefined {
  if (!t || t.kind === 'ability') return undefined;
  if (t.kind === 'player') return t.player;
  const o = g.objects[t.object];
  return o ? (o.zone === 'battlefield' ? o.controller : o.owner) : undefined;
}

/** A prompt's candidates given the targets picked for earlier prompts ("… that player controls", "attached to it"). */
export function liveCandidates(g: GameState, prompts: readonly TargetPrompt[], picked: readonly Target[][], i: number): Target[] {
  const pr = prompts[i]!;
  let out = pr.candidates;
  if (pr.controlledByTarget !== undefined) {
    const who = playerOfTarget(g, picked[pr.controlledByTarget]?.[0]);
    out = out.filter((t) => who !== undefined && playerOfTarget(g, t) === who);
  }
  if (pr.attachedToTarget !== undefined) {
    const host = picked[pr.attachedToTarget]?.[0];
    out = out.filter((t) => t.kind === 'object' && host?.kind === 'object' && g.objects[t.object]?.attachedTo?.id === host.object);
  }
  if (pr.goesWith) {
    const host = picked[pr.goesWith.target]?.[0];
    const allowed = host?.kind === 'object' ? (pr.goesWith.allowed[host.object] ?? []) : [];
    out = out.filter((t) => t.kind === 'object' && allowed.includes(t.object));
  }
  if (pr.another) {
    const earlier = picked.slice(0, i).flat();
    out = out.filter((t) => !earlier.some((u) => sameTarget(t, u)));
  }
  const mine = picked[i] ?? [];
  if (pr.sameOwner && mine.length) {
    const owner = mine[0]!.kind === 'object' ? g.objects[mine[0]!.object]?.owner : undefined;
    out = out.filter((t) => t.kind === 'object' && g.objects[t.object]?.owner === owner);
  }
  if (pr.perPlayer && mine.length) {
    const taken = new Set(mine.map((t) => playerOfTarget(g, t)));
    out = out.filter((t) => mine.some((m) => sameTarget(m, t)) || !taken.has(playerOfTarget(g, t)));
  }
  return out;
}

/** The fewest and most targets a prompt takes. */
export function promptRange(pr: TargetPrompt): [number, number] {
  return pr.upTo ? [pr.min ?? 0, pr.count] : [pr.count, pr.count];
}

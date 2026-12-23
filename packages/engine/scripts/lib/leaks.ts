import { applyInPlace, cloneState, decidesFor, eventsFor, legalActions, stateFromView, viewFor, type Action, type GameEvent, type GameObject, type GameState, type PlayerId } from '../../src/index.js';

/**
 * What a player is shown must not depend on what is hidden from them. Checked by playing it both ways: the hidden cards of
 * a state change places with each other — a library in another order, another hand, a different card under a face-down one
 * — and the view has to come out the same, letter for letter.
 */

/** Where two values first differ, as a path. */
export function firstDifference(a: unknown, b: unknown, path = ''): string | null {
  if (a === b) return null;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return `${path}: ${JSON.stringify(a)?.slice(0, 80)} / ${JSON.stringify(b)?.slice(0, 80)}`;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const d = firstDifference((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
    if (d) return d;
  }
  return null;
}

/** Whether this player can't tell which card an object is. */
export function hiddenFrom(g: GameState, o: GameObject, viewer: PlayerId, shown: ReturnType<typeof viewFor>): boolean {
  if (o.token || o.spellCopy) return false;
  const seen = shown.objects[o.id];
  return !seen || (seen.card !== o.card && seen.card.startsWith('face-down'));
}

/** The same game with the cards hidden from `viewer` dealt out differently (each player's among themselves). */
export function otherwiseHidden(g: GameState, viewer: PlayerId, shown: ReturnType<typeof viewFor>, rnd: () => number): GameState {
  const objects = { ...g.objects };
  for (const p of g.order) {
    const ids = Object.values(g.objects).filter((o) => o.owner === p && !o.commander && hiddenFrom(g, o, viewer, shown) && ['hand', 'library', 'exile', 'battlefield'].includes(o.zone)).map((o) => o.id);
    const cards = ids.map((id) => ({ card: g.objects[id]!.card, face: g.objects[id]!.face }));
    for (let i = cards.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [cards[i], cards[j]] = [cards[j]!, cards[i]!];
    }
    ids.forEach((id, i) => (objects[id] = { ...g.objects[id]!, ...cards[i]! }));
  }
  return { ...g, objects, rng: Math.floor(rnd() * 2 ** 31), config: { ...g.config, seed: Math.floor(rnd() * 2 ** 31) } };
}

/** What this player could learn that they shouldn't, or null. `known`: the objects they have seen in the game so far. */
export function leak(g: GameState, viewer: PlayerId, known: Set<string>, rnd: () => number): string | null {
  const view = viewFor(g, viewer);
  for (const id of Object.keys(view.objects)) known.add(id);
  const text = JSON.stringify(view);
  const other = otherwiseHidden(g, viewer, view, rnd);
  const theirs = viewFor(other, viewer);
  if (JSON.stringify(theirs) !== text) return `view of ${viewer} depends on hidden cards at ${firstDifference(view, theirs)}`;
  // Which object a hidden card is: an id they have never seen belongs to nothing they know of.
  for (const m of text.match(/"o\d+"/g) ?? []) {
    const id = m.slice(1, -1);
    if (g.objects[id] && !known.has(id)) return `view of ${viewer} names ${id} (${g.objects[id]!.card}, ${g.objects[id]!.zone}), which they have never seen`;
  }
  // What they can do follows from what they see (and so tells them nothing more).
  if (!g.pending && g.priority === viewer) {
    const real = legalActions(g, viewer);
    const seen = legalActions(stateFromView(view), viewer);
    if (JSON.stringify(real) !== JSON.stringify(seen)) {
      const a = new Set(seen.map((x) => JSON.stringify(x)));
      const b = new Set(real.map((x) => JSON.stringify(x)));
      return `actions of ${viewer} differ from what their view allows: only in the game ${[...b].filter((x) => !a.has(x)).slice(0, 2).join(' ')}; only in the view ${[...a].filter((x) => !b.has(x)).slice(0, 2).join(' ')}`;
    }
  }
  return null;
}

/** What the events of an action tell this player that they shouldn't know, or null. */
export function eventLeak(after: GameState, events: GameEvent[], viewer: PlayerId, known: ReadonlySet<string>): string | null {
  const view = viewFor(after, viewer);
  for (const e of eventsFor(after, events, viewer)) {
    if (e.type === 'revealed' || e.type === 'milled') continue;
    for (const m of JSON.stringify(e).match(/"o\d+"/g) ?? []) {
      const id = m.slice(1, -1);
      const o = after.objects[id];
      if (o && !known.has(id) && !view.objects[id] && ['hand', 'library'].includes(o.zone) && o.owner !== viewer && !events.some((x) => (x.type === 'revealed' || x.type === 'milled') && x.objects.includes(id))) return `event ${JSON.stringify(e).slice(0, 160)} tells ${viewer} of ${id} (${o.card}, ${o.zone})`;
    }
  }
  return null;
}

/** Applied to the state itself, an action has to come to the same as applied to a copy. */
export function inPlaceDiffers(g: GameState, action: Action, after: GameState): string | null {
  const own = cloneState({ ...g, history: g.history ? [...g.history] : undefined }) as GameState;
  if (!g.history) delete own.history;
  const events = applyInPlace(own, action);
  if (!events) return after.pending?.kind === 'choose_option' && after.pending.resume ? null : g.pending?.kind === 'choose_option' && g.pending.resume ? null : 'refused in place';
  const d = JSON.stringify(own) === JSON.stringify(after) ? null : firstDifference(own, after);
  return d ? `in place ${d}` : null;
}

/** Keeps up with what each player has seen: everything public, their own hand, cards revealed, and what a choice of theirs shows them. */
export function noteSeen(g: GameState, events: readonly GameEvent[], known: ReadonlyMap<PlayerId, Set<string>>): void {
  // (An ability on the stack names its source, wherever that is: cycling, a card that puts itself onto the battlefield.)
  const open = [...g.zones.battlefield, ...g.zones.exile, ...g.zones.command, ...Object.values(g.zones.graveyard).flat(), ...g.stack.flatMap((e) => (e.kind === 'spell' ? [e.object] : [e.source.id]))];
  for (const e of events) if (e.type === 'revealed' || e.type === 'milled') open.push(...e.objects);
  for (const [p, set] of known) {
    for (const id of open) set.add(id);
    for (const id of g.zones.hand[p] ?? []) set.add(id);
  }
  // (CR 723.4: who controls a player sees what they see.)
  const { controlled } = g;
  if (controlled) for (const id of g.zones.hand[controlled.player] ?? []) known.get(controlled.by)?.add(id);
  if (g.pending) for (const id of JSON.stringify(g.pending).match(/"o\d+"/g) ?? []) for (const p of [g.pending.player, decidesFor(g, g.pending.player)]) known.get(p)?.add(id.slice(1, -1));
}

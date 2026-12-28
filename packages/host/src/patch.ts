import { cloneState, type Keep, type PlayerView } from '@mtg/engine';

/**
 * What changed between two views of a game, for sending: most of a view is the same after an action as before it. Card
 * definitions never change, so each is sent once.
 */
export interface ViewPatch {
  /** Parts of the view that are different now, whole. */
  set?: Partial<PlayerView>;
  /** Parts it no longer has. */
  unset?: string[];
  /** Objects that are new or different. */
  objects?: PlayerView['objects'];
  /** Objects out of sight. */
  gone?: string[];
  /** Definitions not sent before. */
  cards?: PlayerView['cards'];
}

/** Whether two values would be written the same. (Most are compared to find that nothing changed, so it is done without writing them.) */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  // What is undefined isn't sent: to have it is the same as not to.
  let n = 0;
  for (const k in x) {
    if (x[k] === undefined) continue;
    if (!same(x[k], y[k])) return false;
    n++;
  }
  for (const k in y) if (y[k] !== undefined) n--;
  return n === 0;
}

/** What turns `from` into `to`. `known`: the definitions the other side has (added to). */
export function diffView(from: PlayerView | null, to: PlayerView, known: Set<string>): ViewPatch {
  const patch: ViewPatch = {};
  const set: Record<string, unknown> = {};
  const now = to as unknown as Record<string, unknown>;
  const was = (from ?? {}) as unknown as Record<string, unknown>;
  for (const k of Object.keys(now)) if (k !== 'objects' && k !== 'cards' && !same(was[k], now[k])) set[k] = now[k];
  const unset = Object.keys(was).filter((k) => !(k in now));
  const objects: PlayerView['objects'] = {};
  for (const [id, o] of Object.entries(to.objects)) if (!same(from?.objects[id], o)) objects[id] = o;
  const gone = Object.keys(from?.objects ?? {}).filter((id) => !to.objects[id]);
  const cards: PlayerView['cards'] = {};
  for (const [k, def] of Object.entries(to.cards)) {
    if (known.has(k)) continue;
    known.add(k);
    cards[k] = def;
  }
  if (Object.keys(set).length) patch.set = set as Partial<PlayerView>;
  if (unset.length) patch.unset = unset;
  if (Object.keys(objects).length) patch.objects = objects;
  if (gone.length) patch.gone = gone;
  if (Object.keys(cards).length) patch.cards = cards;
  return patch;
}

/** The view after a patch. `known`: every definition received so far (added to). */
export function patchView(from: PlayerView | null, patch: ViewPatch, known: Record<string, PlayerView['cards'][string]>): PlayerView {
  Object.assign(known, patch.cards ?? {});
  const objects = { ...(from?.objects ?? {}), ...(patch.objects ?? {}) };
  for (const id of patch.gone ?? []) delete objects[id];
  const next = { ...(from ?? {}), ...(patch.set ?? {}), objects, cards: known } as PlayerView;
  for (const k of patch.unset ?? []) delete (next as unknown as Record<string, unknown>)[k];
  return next;
}

/**
 * Copies of the parts of a game, for views of it made one after another: a part that is as it was is the copy it was, for
 * every seat, so that nothing is copied twice and what hasn't changed is seen at a glance (diffView).
 */
export class Copies {
  private step = -1;
  private readonly held = new Map<string, { copy: object; step: number }>();

  /** For a view of the game after so many actions. */
  at(step: number): Keep {
    this.step = step;
    return this.keep;
  }

  private readonly keep: Keep = (name, part) => {
    const h = this.held.get(name);
    if (h && (h.step === this.step || same(h.copy, part))) {
      h.step = this.step;
      return h.copy as typeof part;
    }
    const copy = cloneState(part);
    this.held.set(name, { copy, step: this.step });
    return copy;
  };
}

import type { PlayerView } from '@mtg/engine';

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

const same = (a: unknown, b: unknown): boolean => a === b || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));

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

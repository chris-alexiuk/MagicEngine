/**
 * Copying a game state. A state is plain data (objects, arrays, numbers, strings), and an action works on a copy of the
 * one it's given. What can't change is shared by every state instead of copied: card definitions, and every node of
 * their rules that a state refers to (a continuous effect, an ability on the stack). `freezeCards` makes them so — a
 * frozen object is one nothing can change, so a copy may point to it — and an attempt to change one is an error.
 */
import type { CardDef } from '@mtg/schema';

/** Freezes a value and everything in it. */
export function freeze<T>(x: T): T {
  if (x === null || typeof x !== 'object' || Object.isFrozen(x)) return x;
  Object.freeze(x);
  for (const v of Object.values(x)) freeze(v);
  return x;
}

export function freezeCards(cards: Record<string, CardDef>): void {
  for (const def of Object.values(cards)) freeze(def);
}

/** A copy that shares nothing, of plain data (a card's rules are, and what an effect remembers): for code that goes on to change it. */
export function plainCopy<T>(x: T): T {
  if (x === null || typeof x !== 'object') return x;
  if (Array.isArray(x)) return x.map(plainCopy) as T;
  const out: Record<string, unknown> = {};
  for (const k in x) {
    const v = x[k] as unknown;
    out[k] = typeof v === 'object' && v !== null ? plainCopy(v) : v;
  }
  return out as T;
}

/** A copy that shares what is frozen. */
export function cloneState<T>(x: T): T {
  return (x !== null && typeof x === 'object' ? cloneAny(x as object) : x) as T;
}

function cloneAny(x: object): object {
  if (Object.isFrozen(x)) return x;
  if (Array.isArray(x)) {
    const n = x.length;
    const out = x.slice();
    for (let i = 0; i < n; i++) {
      const v = out[i] as unknown;
      if (typeof v === 'object' && v !== null) out[i] = cloneAny(v);
    }
    return out;
  }
  const out = { ...x } as Record<string, unknown>;
  for (const k in out) {
    const v = out[k];
    if (typeof v === 'object' && v !== null) out[k] = cloneAny(v);
  }
  return out;
}

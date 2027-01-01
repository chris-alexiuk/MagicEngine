import { apply, defaultChoiceAtX, type Action, type GameState } from '@mtg/engine';

/** A listed action that stands for a range of X (the engine gives the least X and `xMax`, the most that can be paid for). */
export function hasXRange(a: Action): a is Extract<Action, { type: 'cast' | 'activate' | 'turn_face_up' }> & { xMax: number } {
  return (a.type === 'cast' || a.type === 'activate' || a.type === 'turn_face_up') && a.xMax !== undefined;
}

/**
 * What the UI adds to legalActions(): one action for each X in the range the engine lists for an X spell or ability,
 * kicked casts, and additional costs paid more than once or two at a time. Each one offered here is an action apply() has just accepted on a copy of the state (or the listed one
 * itself), so the engine still decides what's legal; the UI only asks for the number.
 */
export function extraCasts(g: GameState, id: string, listed: Action[]): Action[] {
  const o = g.objects[id];
  const def = o ? g.cards[o.card] : undefined;
  if (!o || !def) return [];
  const out: Action[] = [];
  const ok = (a: Action) => {
    try {
      return apply(g, a).ok;
    } catch {
      return false;
    }
  };

  // CR 702.33a: the same spell with its kicker paid.
  const kicks = (a: Extract<Action, { type: 'cast' }>): Extract<Action, { type: 'cast' }>['kicked'][] => {
    const kicker = def.faces[a.face ?? 0]?.keywords.find((k) => k.id === 'kicker' || k.id === 'multikicker');
    // (A kicker cost of one part is listed as what it is: an additional cost.)
    if (!kicker || a.kicked || kicker.abilities?.length) return [];
    if (kicker.id === 'multikicker') return [1, 2, 3, 4, 5, 6, 7, 8];
    // "Kicker {1}{U} and/or {B}": either kicker, or both (CR 702.33c).
    return kicker.cost?.includes(' and/or ') ? [[0], [1], [0, 1]] : [true];
  };
  const atEachX = (a: Extract<Action, { type: 'cast' | 'activate' | 'turn_face_up' }>, from: number, to: number) => {
    const { xMax: _max, ...rest } = a;
    for (let x = from; x <= to; x++) {
      if (x === from && x === (a.x ?? 0) && !(a.type === 'cast' && a.kicked)) {
        out.push({ ...rest, x } as Action);
        continue;
      }
      // Another X can need other targets ("destroy X target artifacts", "with mana value X") and other things to pay
      // with ("discard X cards"): the engine's default choice for that number — and only what it then accepts (there
      // may not be that many to target).
      const { targets: _t, modes: _m, costs: _c, ...bare } = rest as Extract<Action, { type: 'activate' }>;
      const choice = defaultChoiceAtX(g, a, x);
      const v = { ...bare, x, ...(choice ?? {}) } as Action;
      if (choice && ok(v)) out.push(v);
    }
  };

  for (const a of listed) {
    if (!hasXRange(a) || a.object !== id) continue;
    atEachX(a, a.x ?? 0, a.xMax);
    if (a.type === 'cast') for (const kicked of kicks(a)) atEachX({ ...a, kicked }, a.x ?? 0, a.xMax);
  }

  for (const a of listed) {
    if (a.type !== 'cast' || a.object !== id || hasXRange(a)) continue;
    for (const kicked of kicks(a)) {
      const k: Action = { ...a, kicked };
      if (ok(k)) out.push(k);
      // (More of the same costs more.)
      else if (typeof kicked === 'number') break;
    }
    // CR 702.56a, 702.157a: replicate and squad can be paid any number of times.
    if (a.extras?.length === 1) {
      for (let n = 2; n <= 8; n++) {
        const k: Action = { ...a, extras: Array.from({ length: n }, () => a.extras![0]!) };
        if (!ok(k)) break;
        out.push(k);
      }
    }
  }
  // Two additional costs of the same spell ("Buyback", "Kicker"): each was listed alone.
  const paid = listed.filter((a): a is Extract<Action, { type: 'cast' }> => a.type === 'cast' && a.object === id && a.extras?.length === 1 && !hasXRange(a));
  paid.forEach((a, i) => {
    for (const b of paid.slice(i + 1)) {
      if (a.extras![0] === b.extras![0] || a.alt !== b.alt || (a.face ?? 0) !== (b.face ?? 0)) continue;
      const k: Action = { ...a, extras: [...a.extras!, ...b.extras!] };
      if (ok(k)) out.push(k);
    }
  });
  return out;
}

import { describe, expect, it } from 'vitest';
import { apply, type Action } from '../src/index.js';
import { start, toStep } from './helpers.js';

// A client may send anything at all: what isn't an action is refused, and nothing happens (CR 733.1).
const refused = (g: ReturnType<typeof start>, a: unknown): void => {
  const before = JSON.stringify(g);
  const r = apply(g, a as Action);
  expect(r).toEqual({ ok: false, error: 'There is no such action.' });
  expect(JSON.stringify(g)).toBe(before);
};

describe('what is no action', () => {
  it('is refused, whoever has priority', () => {
    const g = toStep(start(), 'main1');
    const player = g.priority!;
    for (const a of [{ type: 'win', player }, { player }, {}, null, 'pass', ['pass'], { type: 7, player }, { type: 'Pass', player }]) refused(g, a);
    expect(apply(g, { type: 'pass', player }).ok).toBe(true);
  });

  it('is refused as an answer, too', () => {
    const g = start({ mulligan: true });
    const { player, kind } = g.pending!;
    expect(kind).toBe('mulligan');
    for (const answer of [{ kind: 'whatever', keep: true }, { keep: true }, {}, null, undefined, 'mulligan']) refused(g, { type: 'choose', player, answer });
    expect(apply(g, { type: 'choose', player, answer: { kind: 'mulligan', keep: true } }).ok).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import type { GameEvent, GameState } from '@mtg/engine';
import { framesOf, type Moment } from './director';

// The playback only ever shows what the engine reported, in order, and ends where the game is.

const at = (n: number, combat?: unknown) => ({ n, combat }) as unknown as GameState;
const step = (n: number, events: GameEvent[], combat?: unknown): Moment => ({ action: { type: 'pass', player: 'p1' }, before: at(n - 1, combat), after: at(n), events });
const cast = { type: 'cast', player: 'p1', object: 'o1' } as GameEvent;
const passed = { type: 'passed', player: 'p1' } as GameEvent;
const turn = { type: 'turn_began', turn: 2, player: 'p2' } as GameEvent;
const hit = { type: 'damage', source: 'o1', to: { kind: 'player', player: 'p2' }, amount: 3, combat: true } as GameEvent;

describe('what the table shows between two decisions', () => {
  it('ends on the state the game is at, whatever happened, and that picture holds nobody up', () => {
    for (const events of [[passed], [cast], [turn], [hit, cast, turn]]) {
      const moments = [step(1, [cast]), step(2, events)];
      const last = framesOf(moments, [1, 2], 'full').at(-1)!;
      expect(last.state).toBe(moments[1]!.after);
      expect(last.ms).toBe(0);
      expect(last.log).toBe(2);
    }
  });

  it('before the table turns to somebody else, the last picture is held too', () => {
    const [m] = [step(1, [cast])];
    const frames = framesOf([m!], [1], 'full', true);
    expect(frames).toHaveLength(2);
    expect(frames[0]!.ms).toBeGreaterThan(0);
    expect(frames[1]).toMatchObject({ ms: 0, state: m!.after, beat: { events: [] } });
    // With nothing to see there's nothing to hold.
    expect(framesOf([step(1, [passed])], [1], 'full', true)).toHaveLength(1);
  });

  it('one step — a spell cast, a land played — is shown at once: the player can act in the same moment', () => {
    const frames = framesOf([step(1, [cast])], [1], 'full');
    expect(frames).toHaveLength(1);
    expect(frames[0]!.phase).toBe('main');
  });

  it('passes are folded into what comes after them, with what they started from', () => {
    const moments = [step(1, [passed]), step(2, [passed]), step(3, [cast]), step(4, [turn])];
    const frames = framesOf(moments, [0, 0, 1, 2], 'full');
    expect(frames.map((f) => f.state)).toEqual([moments[2]!.after, moments[3]!.after]);
    expect(frames[0]!.beat.before).toBe(moments[0]!.before);
    expect(frames[0]!.beat.events).toEqual([passed, passed, cast]);
  });

  it('a blow is shown on its way first, on the table as it stood', () => {
    const [lead, main] = framesOf([step(1, [hit])], [1], 'full');
    expect([lead!.phase, lead!.state, main!.phase]).toEqual(['lead', at(0), 'main']);
    expect(lead!.ms).toBeGreaterThan(0);
    // One that will be prevented is struck all the same.
    const stopped = { type: 'prevented', source: 'o1', amount: 3, to: { kind: 'player', player: 'p2' } } as GameEvent;
    expect(framesOf([step(1, [stopped], { attackers: { o1: {} } })], [1], 'full')[0]!.phase).toBe('lead');
  });

  it('the longer others have been at it, the quicker it is told', () => {
    const some = [step(1, [cast]), step(2, [turn]), step(3, [cast])];
    const held = (shown: number) => framesOf(some, [1, 2, 3], 'full', false, shown).reduce((n, f) => n + f.ms, 0);
    expect(held(5000)).toBeLessThan(held(0) * 0.7);
    expect(held(20_000)).toBeLessThan(held(5000) * 0.7);
    expect(framesOf(some, [1, 2, 3], 'full', false, 20_000).every((f) => f.pace < 0.5)).toBe(true);
  });

  it('a turn’s plain draw hardly holds the table up', () => {
    const drew = [{ type: 'drew', player: 'p2', object: 'o9' }, { type: 'moved', object: 'o9', from: 'library', to: 'hand' }] as unknown as GameEvent[];
    const [draw] = framesOf([step(1, drew), step(2, [cast])], [1, 2], 'full');
    const [three] = framesOf([step(1, [...drew, ...drew, ...drew]), step(2, [cast])], [1, 2], 'full');
    expect(draw!.ms).toBeLessThan(150);
    expect(three!.ms).toBeGreaterThan(300);
  });

  it('however much happens, it is told in a few seconds; faster if asked; and not at all when animation is off', () => {
    const long = Array.from({ length: 60 }, (_, i) => step(i + 1, [cast]));
    const ends = long.map((_, i) => i);
    const total = (speed: 'full' | 'fast') => framesOf(long, ends, speed).reduce((n, f) => n + f.ms, 0);
    expect(total('full')).toBeLessThanOrEqual(5300);
    expect(total('fast')).toBeLessThan(total('full') * 0.6);
    expect(framesOf(long, ends, 'off')).toEqual([]);
  });
});

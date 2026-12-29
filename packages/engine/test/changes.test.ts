import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ask, json } from '../src/core.js';
import { apply, createGame, decidesFor, legalActions, Player, setStrict, viewFor, type GameState, type PlayerId, type PlayerView } from '../src/index.js';
import { CARDS } from './helpers.js';

// A program that goes on with what the engine gave it is told only what an action changed (core.ts). What it puts together
// from that has to be what the engine would have written out whole, and must leave the states before it as they were.

const whole = ({ cards: _cards, ...rest }: GameState): string => json(rest);

describe('states told by what has changed in them', () => {
  beforeAll(() => setStrict(false));
  afterAll(() => setStrict(true));

  it('are what the engine writes out whole, to the letter, and so are the views of them', () => {
    const names = Object.values(CARDS).filter((c) => c.automation === 'full' && !c.faces[0]!.types.includes('Dungeon')).map((c) => c.name);
    let actions = 0;
    let shared = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const seats = ['a', 'b', 'c'];
      const lands = Object.values(CARDS).filter((c) => c.faces[0]!.supertypes.includes('Basic')).map((c) => c.name);
      const deck = (i: number) => [...Array.from({ length: 24 }, (_, n) => lands[n % lands.length]!), ...Array.from({ length: 36 }, (_, n) => names[(n * 7 + i * 13 + seed * 31) % names.length]!)];
      let g = createGame({ players: seats.map((id, i) => ({ id, name: id, deck: deck(i) })), cards: CARDS, seed, format: 'constructed' }).state;
      const players = new Map(seats.map((id) => [id, new Player('random', `${seed}/${id}`)]));
      const last = new Map<PlayerId | null, { view: PlayerView; of: GameState }>();
      for (let n = 0; n < 220 && !g.over; n++) {
        const who = g.pending?.player ?? g.priority;
        const move = who && players.get(decidesFor(g, who))!.move(g, true);
        if (!move) break;
        const before = whole(g);
        const written = ask<{ state: GameState; events: unknown[] }>('apply', g, move.action);
        const r = apply(g, move.action);
        if (!r.ok) throw new Error(r.error);
        expect(whole(r.state)).toBe(json(written.state));
        expect(json(r.events)).toBe(json(written.events));
        // The one before it is as it was, though most of it is in both.
        expect(whole(g)).toBe(before);
        shared += Object.keys(r.state.objects).filter((id) => r.state.objects[id] === g.objects[id]).length;
        g = r.state;
        for (const seat of [...seats, null]) {
          const kept = viewFor(g, seat, last.get(seat));
          const anew = viewFor(g, seat);
          expect(kept).toEqual(anew);
          expect(Object.keys(kept.objects)).toEqual(Object.keys(anew.objects));
          expect(Object.keys(kept.cards)).toEqual(Object.keys(anew.cards));
          last.set(seat, { view: kept, of: g });
        }
        actions++;
      }
    }
    expect(actions).toBeGreaterThan(600);
    expect(shared / actions).toBeGreaterThan(100);
  });

  it('can be asked about however long ago they were: the engine is sent those it no longer has', () => {
    let g = createGame({ players: ['a', 'b'].map((id) => ({ id, name: id, deck: Array.from({ length: 40 }, () => 'Forest') })), cards: CARDS, seed: 5, format: 'constructed' }).state;
    const [a, b] = [new Player('develop', 'a'), new Player('develop', 'b')];
    const all: GameState[] = [];
    for (let n = 0; n < 120; n++) {
      const who = (g.pending?.player ?? g.priority)!;
      const r = apply(g, (who === 'a' ? a : b).move(g, true)!.action);
      if (!r.ok) throw new Error(r.error);
      all.push((g = r.state));
    }
    const early = all.find((s) => s.priority && !s.pending)!;
    const listed = legalActions(early, early.priority!);
    expect(listed).toContainEqual({ type: 'pass', player: early.priority });
    // And gone on with from there, it is told whole again where the engine doesn't know what it came of.
    const again = apply(early, { type: 'pass', player: early.priority! });
    expect(again.ok && whole(again.state)).toBe(whole(all[all.indexOf(early) + 1]!));
    expect(viewFor(early, 'a', { view: viewFor(g, 'a'), of: g })).toEqual(viewFor(early, 'a'));
  });
});

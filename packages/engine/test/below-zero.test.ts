import { describe, expect, it } from 'vitest';
import { power } from '../src/index.js';
import { give } from './helpers.js';
import { on, settle, vanilla } from './cedh.js';
import { cast, game, zone } from './printed.js';

describe('a calculated number below zero (CR 107.1b)', () => {
  it('Rampant Rejuvenator with power −1 searches for no lands', () => {
    let g = game(['Rampant Rejuvenator', vanilla('Shrink', 'Instant', '{0}', 'Target creature gets -3/-2 until end of turn.')]);
    const plant = give(g, 'alice', 'Rampant Rejuvenator', 'battlefield');
    g.objects[plant]!.counters = { '+1/+1': 2 };
    const lands = () => g.zones.battlefield.filter((x) => g.cards[g.objects[x]!.card]!.faces[0]!.types.includes('Land')).length;
    const before = lands();
    expect(power(g, g.objects[plant]!)).toBe(2);
    let asked: unknown;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Shrink', 'hand'), { targets: [[on(plant)]] }), { search: ((p: { count: number }) => ((asked = p.count), { kind: 'search', objects: [] })) as never });
    expect([zone(g, plant), lands(), asked ?? 0]).toEqual(['graveyard', before, 0]);
  });
});

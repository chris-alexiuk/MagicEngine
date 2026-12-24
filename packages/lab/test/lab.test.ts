import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Judge, Model, Reader, Referee, families, readLines, shown, swapped, type Branch, type Objective } from '../src/index.js';
import { find, prepared, study } from './cards.js';

const reader = new Reader(['U', 'B', 'R']);
const sheet = (n: string) => shown(reader, find(n)!, prepared.found[n]);
const judge = new Judge({ find, commander: 'Rograkh, Son of Rohgahh', star: 'Griselbrand', creature: 'Ornithopter' });
const polymorph = { name: 'Polymorph', kind: 'poly' as const }, reanimate = { name: 'Reanimate', kind: 'reanimate' as const };

describe('sheets: what a card is for in the first turns, from its words', () => {
  it('mana', () => {
    expect(sheet('Dark Ritual')).toMatchObject({ kind: 'ritual', n: 3, mask: 2, cost: { generic: 0, pips: [0, 1, 0] } });
    expect(sheet('Mana Vault')).toMatchObject({ kind: 'rock', n: 3, mask: 0, how: '3 colourless once' });
    expect(sheet('Ancient Tomb')).toMatchObject({ kind: 'land', n: 2, mask: 0 });
    expect(sheet('Arid Mesa')).toMatchObject({ kind: 'fetch' });
    expect(sheet("Jeska's Will")).toMatchObject({ kind: 'jeska', n: 3, mask: 4 });
    expect(sheet('Culling the Weak').how).toBe('4 B, for a creature');
  });
  it('ways to the star, and to a card', () => {
    expect(sheet('Polymorph')).toMatchObject({ kind: 'poly', goal: 'Polymorph' });
    expect(sheet('Divergent Transformations').cost).toEqual({ generic: 3, pips: [0, 0, 1] }); // undaunted, three opponents
    expect(sheet('Entomb')).toMatchObject({ kind: 'tutor', dest: 2 });
    expect(sheet('Vampiric Tutor')).toMatchObject({ kind: 'tutor', dest: 1, filter: 0 });
    expect(sheet('Personal Tutor')).toMatchObject({ kind: 'tutor', dest: 1, filter: 2 });
  });
  it('protection, and every way to cast it with the key spell on the stack', () => {
    expect(sheet('Force of Will').protect).toBe(1 | 8);
    expect(sheet('Force of Negation').protect).toBe(1); // free only on another player's turn
    expect(sheet('Fierce Guardianship').protect).toBe(1 | 4);
    expect(sheet('Mindbreak Trap').protect).toBe(1); // free once an opponent has cast three spells
    expect(sheet('Pact of Negation').protect).toBe(2);
    expect(sheet('Daze').protect).toBe(1 | 32);
  });
  it('a card whose words it can’t read is shown by the engine what it does', () => {
    expect(judge.finds('Exhume')).toEqual({ kind: 'reanimate', face: 0 });
    expect(judge.finds('Life // Death')).toEqual({ kind: 'reanimate', face: 1 });
    expect(judge.finds('Buried Alive')).toEqual({ kind: 'entomb', face: 0 });
    expect(judge.finds('Thoughtseize')).toEqual({ kind: 'outlet', face: 0 });
    expect(judge.finds('Snapback')).toBeNull();
    expect(sheet('Life // Death')).toMatchObject({ kind: 'reanimate', from: 'engine', cost: { generic: 1, pips: [0, 1, 0] } });
  });
});

describe('the judge: which answer stops which spell, and what beats it', () => {
  it('answers', () => {
    for (const a of ['Counterspell', 'Swords to Plowshares', 'Lightning Bolt', 'Orcish Bowmasters', 'Flusterstorm', 'Mindbreak Trap', 'Commandeer']) expect([a, judge.stops(polymorph, a)]).toEqual([a, true]);
    for (const a of ['Mental Misstep', 'Endurance']) expect([a, judge.stops(polymorph, a)]).toEqual([a, false]);
    for (const a of ['Mental Misstep', 'Endurance', 'Swan Song']) expect([a, judge.stops(reanimate, a)]).toEqual([a, true]);
    expect(judge.stops(reanimate, 'Swords to Plowshares')).toBe(false);
  });
  it('protections', () => {
    expect(judge.beats(polymorph, 'Counterspell', 'Force of Will')).toBe(true);
    expect(judge.beats(polymorph, 'Swords to Plowshares', 'Red Elemental Blast')).toBe(false);
    // Every copy of a storm spell has to go: Force of Will stops one, Mindbreak Trap all of them.
    expect(judge.beats(polymorph, 'Flusterstorm', 'Force of Will')).toBe(false);
    expect(judge.beats(polymorph, 'Flusterstorm', 'Mindbreak Trap')).toBe(true);
    expect(judge.beats(polymorph, 'Counterspell', 'Deflecting Swat')).toBe(true);
  });
  it('what is in the way', () => {
    expect(judge.blocks(polymorph, "Grafdigger's Cage")).toBe(true);
    expect(judge.blocks(polymorph, 'Containment Priest')).toBe(true);
    expect(judge.blocks(polymorph, 'Rhystic Study')).toBe(false);
  });
});

const objectives: Objective[] = [0, 1, 2].map((layers) => ({ id: `${layers}`, label: '', goals: ['star'], lastTurn: 2, layers }));
const covers = (goal: string, p: string): boolean => Object.values(prepared.answers[goal] ?? {}).some((beaten) => beaten.includes(p));

describe('the solver, and the engine as its referee', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lab-'));
  execFileSync('sh', [new URL('../solver/build.sh', import.meta.url).pathname, dir, 'native']);
  const model = new Model(study, find, objectives, undefined, prepared.found);
  const run = (m: Model, ...args: (string | number)[]): Buffer => {
    const c = m.config(covers);
    writeFileSync(join(dir, 'config.bin'), new Uint8Array(c.buffer, c.byteOffset, c.byteLength));
    return execFileSync(join(dir, 'solver'), [join(dir, 'config.bin'), ...args.map(String)], { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
  };
  const values = (b: Buffer): number[][] => Array.from({ length: b.length / 40 }, (_, i) => [0, 1, 2].map((o) => b.readFloatLE(i * 40 + 16 + 4 * o)));

  it('more to ask for is never likelier; a card that does nothing never helps', () => {
    const all = values(run(model, 'hands', 0, 60, 7, 2, 0, -1, 800, -1));
    for (const [any, one, two] of all) { expect(one! <= any! + 1e-4 && two! <= one! + 1e-4).toBe(true); }
    const mean = (v: number[][]): number => v.reduce((n, x) => n + x[0]!, 0) / v.length;
    const at = study.main.indexOf('Dark Ritual');
    const without = new Model(swapped(study, 'Dark Ritual', 'Snapback'), find, objectives, undefined, prepared.found);
    expect(mean(values(run(without, 'hands', 0, 60, 7, 2, 0, -1, 800, at)))).toBeLessThan(mean(values(run(model, 'hands', 0, 60, 7, 2, 0, -1, 800, at))));
  }, 120_000);

  it('the lines it tells go through in the engine, protection and all', () => {
    const lines = readLines(run(model, 'games', 5000, 260, 1, -1, 1000, -1).toString()).filter((l) => l.value === 1);
    expect(lines.length).toBeGreaterThan(20);
    const lost = lines.map((l) => ({ l, r: new Referee(find, model, prepared.answers).replay(l) })).filter(({ r }) => !r.ok && !r.why.startsWith('not replayed'));
    expect(lost.map(({ l, r }) => `hand ${l.hand}: ${r.why}`)).toEqual([]);
    // Sorted into families, each line is in one: the branches add up at every fork.
    const { tree, reached } = families(lines, model);
    const sum = (b: Branch[]): number => b.reduce((n, x) => n + x.share, 0);
    expect(reached).toBe(1);
    expect(sum(tree)).toBeCloseTo(1);
    expect(tree[0]!.name).toBe('Rograkh becomes Griselbrand');
    for (const b of tree) for (const c of b.branches) { expect(sum(b.branches)).toBeCloseTo(b.share); expect(sum(c.branches)).toBeCloseTo(c.share); }
  }, 240_000);

  it('a hand one can count on one’s fingers: Rograkh, a Mox for red, Dark Ritual off a Badlands, Transmogrify', () => {
    const hand = ['Badlands', 'Mox Amber', 'Dark Ritual', 'Transmogrify'];
    const worth = (cards: string[]): number[] => { const b = run(model, 'value', ...cards.map((c) => study.main.indexOf(c))); return [0, 1, 2].map((o) => b.readFloatLE(4 * o)); };
    expect(worth(hand)[0]).toBeGreaterThan(0.95); // all but the draw that is Griselbrand himself
    expect(worth(hand)[1]).toBeLessThan(0.5);
    expect(worth(['Badlands', 'Mox Amber', 'Dark Ritual'])[0]).toBeLessThan(0.6);
    expect(worth([...hand, 'Pact of Negation'])[1]).toBeGreaterThan(0.95);
  });
});

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Judge, Model, Reader, Referee, families, readLines, SETTINGS, shown, swapped, type Branch, type Objective } from '../src/index.js';
import { find, prepared, study } from './cards.js';

const reader = new Reader(['U', 'B', 'R']);
const sheet = (n: string) => shown(reader, find(n)!, prepared.found[n]);
const judge = new Judge({ find, commander: 'Rograkh, Son of Rohgahh', star: 'Griselbrand', creature: 'Ornithopter' });
const polymorph = { name: 'Polymorph', kind: 'poly' as const }, reanimate = { name: 'Reanimate', kind: 'reanimate' as const };

describe('sheets: what a card is for in the first turns, from its words', () => {
  it('mana', () => {
    expect(sheet('Dark Ritual')).toMatchObject({ kind: 'ritual', n: 3, mask: 2, cost: { generic: 0, pips: [0, 1, 0] } });
    expect(sheet('Mana Vault')).toMatchObject({ kind: 'rock', n: 3, mask: 0, how: '3 colourless mana once' });
    expect(sheet('Ancient Tomb')).toMatchObject({ kind: 'land', n: 2, mask: 0 });
    expect(sheet('Arid Mesa')).toMatchObject({ kind: 'fetch' });
    expect(sheet("Jeska's Will")).toMatchObject({ kind: 'jeska', n: 3, mask: 4 });
    expect(sheet('Culling the Weak').how).toBe('4 black mana, for a creature');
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
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('sh', [new URL('../solver/build.sh', import.meta.url).pathname, dir, 'native']);
  const model = new Model(study, find, objectives, undefined, prepared.found);
  const run = (m: Model, ...args: (string | number)[]): Buffer => { set(m.config(covers)); return solver(...args); };
  const set = (c: Int32Array): void => {
    writeFileSync(join(dir, 'config.bin'), new Uint8Array(c.buffer, c.byteOffset, c.byteLength));
  };
  const solver = (...args: (string | number)[]): Buffer => execFileSync(join(dir, 'solver'), [join(dir, 'config.bin'), ...args.map(String)], { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
  const worthOf = (m: Model, cards: string[]): number[] => { const b = run(m, 'value', ...cards.map((c) => study.main.indexOf(c))); return m.objectives.map((_, o) => b.readFloatLE(4 * o)); };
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
    const lost = lines.map((l) => ({ l, r: new Referee(find, model, prepared).replay(l) })).filter(({ r }) => !r.ok && !r.why.startsWith('not replayed'));
    expect(lost.map(({ l, r }) => `hand ${l.hand}: ${r.why}`)).toEqual([]);
    // Sorted into families, each line is in one: the branches add up at every fork.
    const { tree, reached } = families(lines, model);
    const sum = (b: Branch[]): number => b.reduce((n, x) => n + x.share, 0);
    expect(reached).toBe(1);
    expect(sum(tree)).toBeCloseTo(1);
    expect(tree[0]!.name).toBe('Rograkh becomes Griselbrand');
    for (const b of tree) for (const c of b.branches) { expect(sum(b.branches)).toBeCloseTo(b.share); expect(sum(c.branches)).toBeCloseTo(c.share); }
  }, 240_000);

  it('a star that is a spell is worth what the same card is as another plan, and its lines go through too', () => {
    const asking = (goal: string): Objective[] => [0, 1, 2].map((layers) => ({ id: `${layers}`, label: '', goals: [goal], lastTurn: 2, layers }));
    const plan = new Model(study, find, asking('Rhystic Study'), undefined, prepared.found);
    const lead = new Model({ ...study, star: 'Rhystic Study', backups: [] }, find, asking('star'), undefined, prepared.found);
    const [a, b] = [plan, lead].map((m) => values(run(m, 'hands', 0, 80, 7, 2, 0, -1, 800, -1)).reduce((n, v) => n.map((x, o) => x + v[o]! / 80), [0, 0, 0])) as [number[], number[]];
    expect(a[0]).toBeGreaterThan(0.2);
    for (const o of [0, 1, 2]) expect(Math.abs(a[o]! - b[o]!)).toBeLessThan(0.02);
    const lines = readLines(run(lead, 'games', 0, 80, 0, -1, 1000, -1).toString()).filter((l) => l.value === 1);
    expect(lines.length).toBeGreaterThan(10);
    expect(lines.map((l) => new Referee(find, lead, prepared).replay(l)).filter((r) => !r.ok)).toEqual([]);
  }, 120_000);

  it('a hand one can count on one’s fingers: Rograkh, a Mox for red, Dark Ritual off a Badlands, Transmogrify', () => {
    const hand = ['Badlands', 'Mox Amber', 'Dark Ritual', 'Transmogrify'];
    const worth = (cards: string[]): number[] => worthOf(model, cards);
    expect(worth(hand)[0]).toBeGreaterThan(0.95); // all but the draw that is Griselbrand himself
    expect(worth(hand)[1]).toBeLessThan(0.5);
    expect(worth(['Badlands', 'Mox Amber', 'Dark Ritual'])[0]).toBeLessThan(0.6);
    expect(worth([...hand, 'Pact of Negation'])[1]).toBeGreaterThan(0.95);
  }, 60_000);

  it('a card looked for on turn one is named before the next draw is seen', () => {
    const m = new Model(study, find, [{ id: '0', label: '', goals: ['star', 'Necropotence'], lastTurn: 2, layers: 0 }], undefined, prepared.found);
    const [worth] = worthOf(m, ['Badlands', 'Volcanic Island', 'Mox Amber', 'Demonic Tutor']) as [number];
    expect(worth).toBeGreaterThan(0.4);
    expect(worth).toBeLessThan(0.5); // (59% if it could be whatever goes best with the draw)
  }, 120_000);

  it('looked at once more over other samples, what was chosen is worth about as much', () => {
    const both = new Model(study, find, objectives, { ...SETTINGS, both: true }, prepared.found), ask = ['hands', 0, 40, 7, 2, 0, -1, 800, -1];
    const once = values(run(model, ...ask)), b = run(both, ...ask), at = (i: number, k: number): number => b.readFloatLE(i * 52 + 16 + 4 * k);
    expect(b.length).toBe(40 * 52);
    // A value is then the middle of the two, and the first of them is what it was (all but what is remembered from looking again).
    for (const [i, v] of once.entries()) for (const o of [0, 1, 2]) expect(Math.abs(at(i, o) + at(i, 6 + o) - v[o]!)).toBeLessThan(0.01);
    for (const o of [0, 1, 2]) expect(Math.abs(once.reduce((x, _, i) => x + at(i, 6 + o), 0) / 40)).toBeLessThan(0.02);
  }, 120_000);

  it('Necropotence is a win as soon as it resolves: what is done with its cards is no better one', () => {
    const ask = (goals: string[], layers: number): Objective => ({ id: `${goals.length}${layers}`, label: '', goals, lastTurn: 2, layers });
    const m = new Model(study, find, [ask(['star', 'Necropotence'], 0), ask(['star', 'Necropotence'], 1), ask(['star'], 1)], undefined, prepared.found);
    const [any, one, star] = worthOf(m, ['Badlands', 'Dark Ritual', 'Necropotence']) as [number, number, number];
    expect(any).toBeGreaterThan(0.99); // on turn one
    expect(star).toBeGreaterThan(0.2); // eighteen cards later he may be there with a spell to protect him
    expect(one).toBeLessThan(star); // but an answer would have been for Necropotence
    expect(worthOf(m, ['Badlands', 'Dark Ritual', 'Necropotence', 'Pact of Negation'])[1]).toBeGreaterThan(0.99);
  }, 120_000);

  it('a card looked for may be one that pays, or looks for another; a blue one is kept for Force of Will', () => {
    const ask = (layers: number): Objective => ({ id: `${layers}`, label: '', goals: ['star', 'Necropotence'], lastTurn: 2, layers });
    const m = new Model(study, find, [ask(0), ask(1)], undefined, prepared.found);
    // The Seal finds Dark Ritual.
    expect(worthOf(m, ['Watery Grave', 'Imperial Seal', 'Necropotence'])[0]).toBeGreaterThan(0.99);
    // Mystical Tutor finds Demonic Tutor, and Lion's Eye Diamond is cracked for black while that one looks for Necropotence.
    expect(worthOf(m, ['Watery Grave', 'Mystical Tutor', "Lion's Eye Diamond", 'Lotus Petal'])[0]).toBeGreaterThan(0.99);
    // The same for a card that draws what Vampiric Tutor put on top.
    expect(worthOf(m, ['Watery Grave', 'Vampiric Tutor', "Lion's Eye Diamond", 'Gitaxian Probe'])[0]).toBeGreaterThan(0.99);
    // Or for Vexing Bauble, cashed in: all on turn one.
    expect(worthOf(new Model(study, find, [{ ...ask(0), lastTurn: 1 }], undefined, prepared.found), ['Badlands', 'Dark Ritual', 'Vexing Bauble', 'Vampiric Tutor', "Lion's Eye Diamond"])[0]).toBeGreaterThan(0.99);
    // Gamble finds Reality Scramble: if that is what goes, it can still be cast from the graveyard, for a land card.
    expect(worthOf(m, ['Gamble', 'Badlands', 'Volcanic Island', 'Sandstone Needle', 'Mox Amber', 'Lotus Petal'])[0]).toBeGreaterThan(0.9);
    // Mystic Remora could be cast on turn one, and isn't.
    expect(worthOf(m, ['Underground Sea', 'Badlands', 'Mox Amber', 'Arcane Signet', 'Polymorph', 'Force of Will', 'Mystic Remora'])[1]).toBeGreaterThan(0.95);
  }, 120_000);

  it('Lion’s Eye Diamond cracked while a tutor looks: the engine plays those lines too', () => {
    const m = new Model(study, find, [{ id: '0', label: '', goals: ['star', 'Necropotence'], lastTurn: 2, layers: 0 }], undefined, prepared.found);
    const lines = readLines(run(m, 'games', 0, 90, 0, -1, 1000, study.main.indexOf("Lion's Eye Diamond")).toString()).filter((l) => l.value === 1 && l.moves.some((x) => x.op === 'cast' && x.c > 0 && x.c < 4));
    expect(lines.length).toBeGreaterThan(10);
    expect(lines.map((l) => new Referee(find, m, prepared).replay(l)).filter((r) => !r.ok)).toEqual([]);
  }, 120_000);

  it('a longer game: Rhystic Study draws off what others cast, and the lines go through in the engine', () => {
    const last = 5, m = new Model(study, find, [{ id: 'long', label: '', goals: ['star', 'Necropotence'], lastTurn: last, layers: 0 }, { id: 'keep', label: '', goals: ['Rhystic Study'], lastTurn: 2, layers: 0 }], undefined, prepared.found);
    const hand = ['Command Tower', 'Badlands', 'Sandstone Needle', 'Rhystic Study', 'Talisman of Dominance', 'Commandeer', 'Firestorm'].map((c) => study.main.indexOf(c));
    writeFileSync(join(dir, 'hands.txt'), Array.from({ length: 12 }, (_, i) => `${i} 7 ${hand.join(' ')} 0\n`).join(''));
    const played = (cards: number): number[][] => {
      set(m.config(covers, undefined, undefined, [0, 1, 2, 3].map(() => () => Array.from({ length: 7 }, () => new Array<number>(6).fill(cards)))));
      return solver('on', join(dir, 'hands.txt'), 0, 1, 1, 1000, 1, last).toString().trim().split('\n').map((l) => l.split(' ').map(Number));
    };
    const [none, two] = [played(0), played(2)], fed = (rows: number[][]): number => rows.reduce((n, r) => n + r[7]!, 0), wins = (rows: number[][]): number => rows.reduce((n, r) => n + r.slice(1, 7).reduce((a, b) => a + b, 0), 0);
    expect(fed(none)).toBe(0);
    expect(fed(two)).toBeGreaterThan(10);
    expect(wins(two)).toBeGreaterThan(wins(none));
    for (const r of [...none, ...two]) expect(r.slice(1, 7).reduce((a, b) => a + b, 0)).toBeLessThan(1.0001);
    const lines = readLines(solver('online', join(dir, 'hands.txt'), 0, 1, 1, 1000, 1, last).toString());
    expect(lines.length).toBeGreaterThan(5);
    expect(lines.some((l) => l.moves.some((x) => x.op === 'end' && x.drew.length === 3))).toBe(true);
    expect(lines.map((l) => new Referee(find, m, prepared).replay(l)).filter((r) => !r.ok)).toEqual([]);
  }, 240_000);
});

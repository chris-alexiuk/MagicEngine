import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dice } from '@mtg/sim';
import { describe, expect, it } from 'vitest';
import { held, LONG, Model, raids, Rival, Seatmate, STORM, withField, won, type Field, type FieldSurvey, type Plays, type Race } from '../src/index.js';
import { find, prepared, study } from './cards.js';

const read = <T>(f: string): T => JSON.parse(readFileSync(new URL(`../studies/${f}.json`, import.meta.url), 'utf8')) as T;
const book = read<Plays>('cedh-2026.plays'), all = withField(prepared, read<FieldSurvey>('cedh-2026.survey'));
/** A deck of ninety-nine with so many of each card. */
const deck = (main: Record<string, number>): Seatmate => new Seatmate({ name: 'test', commanders: ['Rograkh, Son of Rohgahh'], main, entries: 1 } as Field, find, all);
const wants = new Set<string>(['Force of Will']);

describe('a fight over their key spell', () => {
  it('every answer has to be beaten by a guard of its own; a hush beats any', () => {
    expect(held([['a'], ['a', 'b']], ['a', 'b'], [])).toBe(true);
    expect(held([['a'], ['a']], ['a', 'b'], [])).toBe(false);
    expect(held([['a'], ['x']], ['a', 'Silence'], ['Silence'])).toBe(true);
    expect(held([], [], [])).toBe(true);
  });
  it('the engine: what stops the field’s key spells', () => {
    expect(all.answers['Underworld Breach']!['Force of Negation']).toContain('Fierce Guardianship');
    expect(all.answers['Underworld Breach']!.Pyroblast).toBeUndefined();
    expect(all.answers["Thassa's Oracle"]!['Force of Negation']).toBeUndefined();
    expect(all.answers["Thassa's Oracle"]!.Pyroblast).toBeDefined();
    expect(all.answers.Curiosity!['Mental Misstep']).toBeDefined();
    expect(all.answers.ability!['Deadly Rollick']).toBeDefined();
    expect(all.answers.ability!['Force of Will']).toBeUndefined();
  });
});

describe('opponents who go for it too', () => {
  it('go off when they have the cards and the mana, with a ritual if that is what it takes', () => {
    const slow = new Rival(deck({ Swamp: 45, Necropotence: 54 }), book, wants, dice('a'), 0.5);
    expect(slow.turn(1)).toBeNull();
    expect(slow.turn(2)).toBeNull();
    const now = slow.turn(3)!;
    expect(now.play.name).toBe('Necropotence');
    expect([now.spells, now.ones]).toEqual([1, false]);
    const fast = new Rival(deck({ Swamp: 40, 'Dark Ritual': 30, Necropotence: 29 }), book, wants, dice('b'), 0.5), first = fast.turn(1)!;
    // Dark Ritual and Necropotence: two spells, one of them for one mana that it can't do without.
    expect(first.used.map((c) => c.name)).toEqual(['Dark Ritual']);
    expect([first.spells, first.ones]).toEqual([2, true]);
  });
  it('look for what is missing a turn ahead, and a Misstep on that would have done', () => {
    const r = new Rival(deck({ Swamp: 50, 'Vampiric Tutor': 48, Necropotence: 1 }), book, wants, dice('c'), 0.5);
    let a = null;
    for (let t = 1; t < 7 && !a; t++) a = r.turn(t);
    expect(a!.early).toBe(true);
  });
  const ours = ['Mental Misstep', 'Force of Will', 'Mindbreak Trap', 'Deadly Rollick'], q = { samples: 60, hold: 0.5, will: 1, seed: 'test' };
  const table = (main: Record<string, number>, more = {}) => raids({ name: 'test', from: [0, 1, 2].map(() => [{ name: 'test', commanders: [], main: {}, entries: 1 }]) }, 0, new Map([['test', deck(main)]]), all, book, ours, { ...q, ...more });
  it('what gets through can be stopped by what stops that spell', () => {
    const { scripts, tries } = table({ Swamp: 40, 'Dark Ritual': 30, Necropotence: 29 }), some = scripts.flat(2);
    expect(some.length).toBeGreaterThan(60);
    // Nobody holds an answer or a guard: every attempt gets through, and Force of Will always would do; Deadly Rollick never.
    expect(tries.through).toEqual(tries.tried);
    expect(some.every((r) => r.alone >> 1 & 1 && !(r.any >> 3 & 1) && r.need === 1)).toBe(true);
    // Misstep where a ritual paid for it, not where three Swamps did.
    expect(some.some((r) => r.alone & 1)).toBe(true);
    expect(some.some((r) => !(r.any & 1))).toBe(true);
    expect(table({ Swamp: 45, Necropotence: 54 }).scripts.flat(2).every((r) => !(r.any & 1) && !r.storm)).toBe(true);
    expect(table({ Swamp: 45, Necropotence: 54 }, { trap: true }).scripts.flat(2).every((r) => r.storm)).toBe(true);
  });
  it('guards and answers of the others count: through one Force of Will with one of their own', () => {
    const { tries } = table({ Swamp: 30, 'Dark Ritual': 20, Necropotence: 20, 'Force of Will': 28 });
    expect(tries.guarded).toBeGreaterThan(0);
    expect(tries.through.reduce((a, b) => a + b)).toBeLessThan(tries.tried.reduce((a, b) => a + b));
  });
});

describe('the race, in the solver', () => {
  const main = study.main, model = new Model(study, find, [{ id: 'race', label: '', goals: won(study), lastTurn: 4, layers: 0, still: 0.75 }], LONG, prepared.found);
  const threat = (alone: number, any = alone, need = 1, storm = false) => ({ alone, any, need, storm });
  const race = (scripts: Race['scripts'], ways = 2): Race => ({ scripts, stops: new Map([['Mental Misstep', { id: 0, ways: 2 }], ['Mindbreak Trap', { id: 1, ways: STORM }], ['Force of Will', { id: 2, ways: 8 }], ['Deadly Rollick', { id: 3, ways }]]), keep: () => 1 });
  const none = Array.from({ length: 7 }, () => [] as ReturnType<typeof threat>[]), after = (t: number, ...r: ReturnType<typeof threat>[]) => [none.map((x, i) => (i === t ? r : x))];
  const dir = mkdtempSync(join(tmpdir(), 'lab-'));
  execFileSync('sh', [new URL('../solver/build.sh', import.meta.url).pathname, dir, 'native']);
  /** One game with this hand: won by turn, lost by turn, attempts faced and stopped, with which cards. */
  const play = (names: string[], r: Race, seat = 1): { won: number[]; lost: number[]; faced: number; held: number; used: number } => {
    const c = model.config(() => true, undefined, undefined, undefined, r), file = join(dir, 'hands.txt'), sum = (x: number[]): number => x.reduce((n, y) => n + y, 0);
    writeFileSync(join(dir, 'config.bin'), new Uint8Array(c.buffer, c.byteOffset, c.byteLength));
    writeFileSync(file, `0 ${names.length} ${names.map((n) => main.indexOf(n)).join(' ')} 0\n`);
    const v = execFileSync(join(dir, 'solver'), [join(dir, 'config.bin'), 'race', file, 0, 0, seat, 1000, 1, 4].map(String), { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim().split(' ').slice(1).map(Number);
    expect(v.length).toBe(16);
    expect(sum(v.slice(0, 13))).toBeLessThan(1.001);
    return { won: v.slice(0, 6), lost: v.slice(6, 13), faced: v[13]!, held: v[14]!, used: v[15]! };
  };
  const idle = ['Aetherflux Reservoir', 'Brain Freeze', 'Burnt Offering', 'Swan Song', 'Misdirection', 'Borne Upon a Wind'];
  it('an attempt that can’t be stopped ends the game there; one that can costs the card', () => {
    const lost = play([...idle, 'Mental Misstep'], race(after(1, threat(0))));
    expect([lost.faced, lost.held, lost.won.slice(1).reduce((a, b) => a + b)]).toEqual([1, 0, 0]);
    expect(lost.lost[1]).toBeCloseTo(1 - lost.won[0]!, 3);
    const held = play([...idle, 'Mental Misstep'], race(after(1, threat(1))));
    expect([held.faced, held.held, held.used, held.lost.reduce((a, b) => a + b)]).toEqual([1, 1, 1, 0]);
    // A second one of the same finds it gone.
    expect((play([...idle, 'Mental Misstep'], race([none.map((x, i) => (i === 1 || i === 2 ? [threat(1)] : x))]))).held).toBe(1);
  });
  it('Mindbreak Trap waits for three spells; Force of Will for a blue card; two are needed against a guard', () => {
    expect((play([...idle, 'Mindbreak Trap'], race(after(1, threat(2))))).held).toBe(0);
    expect((play([...idle, 'Mindbreak Trap'], race(after(1, threat(2, 2, 1, true))))).held).toBe(1);
    expect((play([...idle, 'Force of Will'], race(after(0, threat(4))))).held).toBe(1);
    expect((play([...idle, 'Mental Misstep'], race(after(1, threat(0, 5, 2))))).held).toBe(0);
    expect((play([...idle.slice(1), 'Mental Misstep', 'Force of Will'], race(after(1, threat(0, 5, 2))))).held).toBe(1);
  });
});

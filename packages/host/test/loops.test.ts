import { describe, expect, it } from 'vitest';
import type { Action, GameState, PlayerId } from '@mtg/engine';
import { CARDS, give, makeCard } from '../../engine/test/helpers.js';
import { changeText, LoopRun, LoopWatch, Match, Table, type MatchSetup, type TableStep } from '../src/index.js';

// CR 732.2: a player goes through a sequence once, and proposes to do it so many times more. What is offered has been tried on
// a copy of the game, and every time round is played by the engine.

const card = (name: string, type_line: string, oracle_text: string, more: object = {}) => makeCard({ name, type_line, oracle_text, mana_cost: '{1}', ...more });
const cards = {
  ...CARDS,
  Basalt: card('Basalt', 'Artifact', "Basalt doesn't untap during your untap step.\n{T}: Add {C}{C}{C}.\n{3}: Untap Basalt."),
  Maker: card('Maker', 'Artifact', '{0}: Create a 1/1 red Goblin creature token.\nSacrifice a creature: Each opponent loses 1 life.'),
  Pinger: card('Pinger', 'Artifact Creature — Construct', 'Remove a +1/+1 counter from Pinger: It deals 1 damage to any target.\nWhenever Pinger deals damage, put a +1/+1 counter on it.', { power: '0', toughness: '1' }),
  Twin: card('Twin', 'Sorcery', "Create a token that's a copy of target creature you control, except it has haste."),
  Mage: card('Mage', 'Creature — Human Wizard', 'Flash\nWhen this creature enters, copy target instant or sorcery spell. You may choose new targets for the copy.', { power: '2', toughness: '2' }),
  Kinnan: card('Kinnan', 'Legendary Creature — Human Druid', 'Whenever you tap a nonland permanent for mana, add one mana of any type that permanent produced.', { power: '2', toughness: '2' }),
};
const deck = ['Basalt', 'Maker', 'Kinnan', 'Pinger', 'Twin', 'Mage', ...Array.from({ length: 40 }, (_, i) => (i % 2 ? 'Forest' : 'Grizzly Bears'))];
const setup = (seats: number): MatchSetup => ({ seed: 7, format: 'constructed', firstPlayer: 'a', seats: ['a', 'b', 'c', 'd'].slice(0, seats).map((id) => ({ id, name: id.toUpperCase(), deck })) });

interface Scene {
  m: Match;
  watch: LoopWatch;
  me: PlayerId;
  go: (...actions: Action[]) => void;
  /** Everyone passes: what is on top of the stack resolves. */
  resolve: () => void;
  put: (name: string) => string;
}
/** The first player's main phase, with nothing on the table. */
function scene(seats = 4): Scene {
  const m = new Match(setup(seats), { cards, manual: true });
  const watch = new LoopWatch();
  while (m.state.pending?.kind === 'mulligan') m.redo({ type: 'choose', player: m.state.pending.player, answer: { kind: 'mulligan', keep: true } });
  while (m.state.step !== 'main1') m.redo({ type: 'pass', player: m.state.priority! });
  const go = (...actions: Action[]): void => {
    for (const a of actions) {
      watch.note(m.state, a);
      const r = m.redo(a);
      if (!r.ok) throw new Error(`${JSON.stringify(a)}: ${r.error}`);
    }
  };
  return {
    m,
    watch,
    me: 'a',
    go,
    resolve: () => {
      for (const p of m.state.order.filter((x) => !m.state.players[x]!.lost)) go({ type: 'pass', player: p });
    },
    put: (name) => give(m.state, 'a', name, 'battlefield'),
  };
}
const goblin = (g: GameState): string => g.zones.battlefield.find((id) => g.objects[id]!.token)!;

/** Basalt makes four with Kinnan, and three untap it. */
function rocks(s: Scene): void {
  s.put('Kinnan');
  const rock = s.put('Basalt');
  s.go({ type: 'activate_mana', player: 'a', object: rock, ability: 0, bonus: ['C'] }, { type: 'activate', player: 'a', object: rock, ability: 0 });
  s.resolve();
}
/** A Goblin is made and sacrificed: each opponent loses 1. */
function drain(s: Scene, maker: string): void {
  s.go({ type: 'activate', player: 'a', object: maker, ability: 0 });
  s.resolve();
  s.go({ type: 'activate', player: 'a', object: maker, ability: 1, costs: { sacrifice: [goblin(s.m.state)] } });
  s.resolve();
}

describe('a loop a player has shown once', () => {
  it('is found as soon as it has been gone round, with what each time round gains', () => {
    const s = scene();
    expect(s.watch.find(s.m.state, 'a', true)).toBeNull();
    rocks(s);
    const loop = s.watch.find(s.m.state, 'a', true)!;
    expect(loop.each).toEqual([{ kind: 'mana', player: 'a', what: 'C', n: 1 }]);
    expect(loop).toMatchObject({ steady: true, player: 'a' });
    expect(loop.text).toHaveLength(2);
    expect(loop.text[1]).toContain('Untap Basalt');
    expect(changeText(s.m.state, loop.each, 'a')).toEqual(['+{C}']);
    expect(changeText(s.m.state, loop.each, 'a', 50)).toEqual(['+50 {C}']);
    // Looking changes nothing, and it isn't anybody else's.
    expect(s.m.state.players.a!.pool.C).toBe(1);
    expect(s.watch.find(s.m.state, 'b', true)).toBeNull();
    const run = new LoopRun(s.m.state, loop, 100).go();
    expect(run).toMatchObject({ rounds: 100, stopped: null, done: true });
    expect(run.state.players.a!.pool.C).toBe(101);
    // Every action of it is one the game takes, one after the other: that is what is written down.
    for (const a of run.actions) expect(s.m.redo(a).ok).toBe(true);
    expect(s.m.state.players.a!.pool.C).toBe(101);
  });

  it('goes on after somebody has lost, with one fewer to pass, and until the game is won', () => {
    const s = scene();
    const maker = s.put('Maker');
    s.m.state.players.c!.life = 6;
    drain(s, maker);
    const loop = s.watch.find(s.m.state, 'a', true)!;
    expect(changeText(s.m.state, loop.each, 'a')).toEqual(['B loses 1 life', 'C loses 1 life', 'D loses 1 life']);
    expect(loop).toMatchObject({ first: 5, all: 19 });
    const run = new LoopRun(s.m.state, loop, 1000).go();
    expect(run).toMatchObject({ rounds: 19, stopped: null });
    expect([run.state.over, run.state.winner]).toEqual([true, 'a']);
    expect(new LoopRun(s.m.state, loop, loop.first!).go().state.players).toMatchObject({ b: { lost: false }, c: { lost: true } });
  });

  it('that uses something up is offered only when asked for, and ends with the last time round that can be finished', () => {
    const s = scene();
    const maker = s.put('Maker');
    const bears = Array.from({ length: 6 }, () => s.put('Grizzly Bears'));
    s.go({ type: 'activate', player: 'a', object: maker, ability: 1, costs: { sacrifice: [bears[0]!] } });
    s.resolve();
    expect(s.watch.find(s.m.state, 'a', true)).toBeNull();
    const loop = s.watch.find(s.m.state, 'a')!;
    expect(loop.steady).toBe(false);
    expect(changeText(s.m.state, loop.each, 'a')).toContain('you lose Grizzly Bears');
    const run = new LoopRun(s.m.state, loop, 50).go();
    expect(run.rounds).toBe(5);
    expect(run.stopped).toBe('there is no untapped Grizzly Bears any more');
    expect([run.state.priority, run.state.stack.length]).toEqual(['a', 0]);
  });

  it('may be broken into by another player, who then has priority', () => {
    const s = scene();
    rocks(s);
    const loop = s.watch.find(s.m.state, 'a', true)!;
    const asked: string[] = [];
    const run = new LoopRun(s.m.state, loop, 100, (seat) => (asked.push(seat), seat === 'c')).go();
    expect(run).toMatchObject({ rounds: 0, stopped: 'C does something', done: true });
    expect(run.state.priority).toBe('c');
    expect(run.state.stack).toHaveLength(1);
    // Those who let it happen are asked once, and not at every time round.
    asked.length = 0;
    expect(new LoopRun(s.m.state, loop, 100, (seat) => (asked.push(seat), false)).go().rounds).toBe(100);
    expect(asked).toEqual(['b', 'c', 'd']);
  });

  it('aimed at one player is aimed at the next when they are out', () => {
    const s = scene();
    const pinger = s.put('Pinger');
    s.m.state.objects[pinger]!.counters['+1/+1'] = 1;
    for (const [p, life] of [['b', 4], ['c', 3], ['d', 2]] as const) s.m.state.players[p]!.life = life;
    s.go({ type: 'activate', player: 'a', object: pinger, ability: 0, targets: [[{ kind: 'player', player: 'b' }]] } as Action);
    for (let i = 0; s.m.state.stack.length && i < 5; i++) s.resolve();
    const loop = s.watch.find(s.m.state, 'a', true)!;
    expect(changeText(s.m.state, loop.each, 'a')).toEqual(['B loses 1 life']);
    expect(loop).toMatchObject({ first: 3, all: 8 });
    const run = new LoopRun(s.m.state, loop, 1000).go();
    expect(run).toMatchObject({ rounds: 8, stopped: null });
    expect(run.state.winner).toBe('a');
  });

  it('may begin and end with a question, where one thing sets off the next and nobody has priority to do anything', () => {
    const s = scene();
    const bear = s.put('Grizzly Bears');
    Object.assign(s.m.state.players.a!.pool, { C: 2 });
    const inHand = (name: string): string => give(s.m.state, 'a', name, 'hand');
    s.go({ type: 'cast', player: 'a', object: inHand('Twin'), targets: [[{ kind: 'object', object: bear }]] } as Action);
    const twin = (s.m.state.stack[0] as { object: string }).object;
    s.go({ type: 'cast', player: 'a', object: inHand('Mage') } as Action);
    // The Mage copies Twin, and the copy copies the Mage: again and again.
    const tokens = (): string[] => s.m.state.zones.battlefield.filter((id) => s.m.state.objects[id]!.token);
    for (let i = 0; i < 60 && !(s.m.state.pending?.kind === 'copy_targets' && tokens().length === 2); i++) {
      const g = s.m.state;
      const mage = [...g.zones.battlefield].reverse().find((id) => g.objects[id]!.card === 'Mage')!;
      if (g.pending?.kind === 'trigger_targets') s.go({ type: 'choose', player: 'a', answer: { kind: 'trigger_targets', targets: [[{ kind: 'object', object: twin }]] } } as Action);
      else if (g.pending?.kind === 'copy_targets') s.go({ type: 'choose', player: 'a', answer: { kind: 'copy_targets', targets: [[{ kind: 'object', object: mage }]] } } as Action);
      else if (g.pending) throw new Error(g.pending.kind);
      else s.go({ type: 'pass', player: g.priority! });
    }
    const loop = s.watch.find(s.m.state, 'a', true)!;
    expect(loop.steady).toBe(true);
    expect(changeText(s.m.state, loop.each, 'a')).toEqual(['+1 Mage token']);
    expect(loop.text).toEqual(['Mage’s ability resolves', 'Twin resolves']);
    const run = new LoopRun(s.m.state, loop, 30).go();
    expect(run).toMatchObject({ rounds: 30, stopped: null });
    expect(run.state.pending?.kind).toBe('copy_targets');
  });

  it('done by hand is repeated when it is asked for, and not offered', () => {
    const s = scene();
    s.go({ type: 'manual', player: 'a', op: { kind: 'life', target: 'a', delta: 1 } });
    expect(s.watch.find(s.m.state, 'a', true)).toBeNull();
    expect(new LoopRun(s.m.state, s.watch.find(s.m.state, 'a')!, 5).go().state.players.a!.life).toBe(26);
  });

  it('isn’t one if it gets nobody anywhere, or can’t be done again', () => {
    const s = scene();
    const rock = s.put('Basalt');
    s.go({ type: 'activate_mana', player: 'a', object: rock, ability: 0 });
    expect(s.watch.find(s.m.state, 'a')).toBeNull();
    s.go({ type: 'activate', player: 'a', object: rock, ability: 0 });
    s.resolve();
    // Untapped with all the mana it made: as it was.
    expect(s.watch.find(s.m.state, 'a')).toBeNull();
    s.watch.clear();
    expect(s.watch.find(s.m.state, 'a')).toBeNull();
  });

  it('can be gone round a bit at a time', () => {
    const s = scene();
    rocks(s);
    const run = new LoopRun(s.m.state, s.watch.find(s.m.state, 'a', true)!, 20);
    run.go(0);
    expect(run).toMatchObject({ rounds: 1, done: false });
    while (!run.done) run.go(0);
    expect(run.changes(s.m.state)).toEqual([{ kind: 'mana', player: 'a', what: 'C', n: 20 }]);
  });
});

describe('at a table with others (CR 732.2b)', () => {
  /** Three players, and the first has gone round once: a counter off Basalt's four mana. */
  const seated = () => {
    const m = new Match(setup(3), { cards });
    while (m.state.pending?.kind === 'mulligan') m.redo({ type: 'choose', player: m.state.pending.player, answer: { kind: 'mulligan', keep: true } });
    while (m.state.step !== 'main1') m.redo({ type: 'pass', player: m.state.priority! });
    give(m.state, 'a', 'Kinnan', 'battlefield');
    const rock = give(m.state, 'a', 'Basalt', 'battlefield');
    const t = new Table(m.setup, { cards }, m);
    const steps: TableStep[] = [];
    const each = (s: TableStep): void => void steps.push(s);
    // (Nobody stops for anything: the others' priority is passed for them.)
    expect(t.act('a', { type: 'activate_mana', player: 'a', object: rock, ability: 0, bonus: ['C'] }, each).ok).toBe(true);
    expect(t.act('a', { type: 'activate', player: 'a', object: rock, ability: 0 }, each).ok).toBe(true);
    for (const p of ['b', 'c']) if (t.match.decider === p) t.act(p, { type: 'pass', player: p }, each);
    expect(t.match.decider).toBe('a');
    steps.length = 0;
    return { t, m, steps, each };
  };

  it('it is shown to everyone, and done once nobody objects', () => {
    const { t, m, steps, each } = seated();
    expect(t.loop).toMatchObject({ player: 'a', steady: true, each: [{ kind: 'mana', what: 'C', n: 1 }] });
    expect(t.loop).not.toHaveProperty('steps');
    expect(t.loop!.times).toBeUndefined();
    expect(t.propose('b', 5, each).ok).toBe(false);
    expect(t.propose('a', 0, each).ok).toBe(false);
    expect(t.propose('a', 50, each)).toEqual({ ok: true, steps: 0 });
    expect(t.loop).toMatchObject({ times: 50, waiting: ['b', 'c'] });
    expect(t.answerLoop('a', true, each).ok).toBe(false);
    expect(t.answerLoop('b', true, each).ok).toBe(true);
    expect(m.state.players.a!.pool.C).toBe(1);
    expect(t.loop!.waiting).toEqual(['c']);
    const before = m.log.length;
    expect(t.answerLoop('c', true, each).ok).toBe(true);
    expect(m.state.players.a!.pool.C).toBe(51);
    // One thing that happened, with every action of it in the log: the game plays back to the same.
    expect(steps).toHaveLength(1);
    expect(steps[0]!.loop!.done).toEqual({ player: 'a', rounds: 50, changes: [{ kind: 'mana', player: 'a', what: 'C', n: 50 }], stopped: null });
    expect(m.log.slice(before)).toEqual(steps[0]!.loop!.actions);
    // It can be gone on with.
    expect(t.loop!.times).toBeUndefined();
    expect(t.propose('a', 1, each).ok).toBe(true);
  });

  it('whoever objects has priority where they first would, and nothing more has been done', () => {
    const { t, m, steps, each } = seated();
    t.propose('a', 50, each);
    expect(t.answerLoop('c', false, each).ok).toBe(true);
    expect(m.decider).toBe('c');
    // They are asked, though their stops would have it passed for them.
    t.setStops('b', { mine: [], theirs: [], skipIfNothing: false, hold: false });
    t.advance(each);
    expect(m.decider).toBe('c');
    expect(m.state.stack).toHaveLength(1);
    expect(steps.at(-1)!.loop!.done).toMatchObject({ rounds: 0, stopped: 'C does something' });
    expect(t.loop).toBeNull();
    expect(t.act('c', { type: 'pass', player: 'c' }, each).ok).toBe(true);
  });

  it('is taken back, or given up by doing something else, or goes ahead when time is up or they have left', () => {
    const one = seated();
    one.t.propose('a', 5, one.each);
    expect(one.t.takeBack('b').ok).toBe(false);
    expect(one.t.takeBack('a').ok).toBe(true);
    expect(one.t.loop!.times).toBeUndefined();
    one.t.propose('a', 5, one.each);
    one.t.act('a', { type: 'pass', player: 'a' }, one.each);
    expect(one.t.answerLoop('b', true, one.each).ok).toBe(false);
    const two = seated();
    two.t.propose('a', 5, two.each);
    two.t.timeOut('a', two.each);
    expect(two.m.state.players.a!.pool.C).toBe(6);
    const three = seated();
    three.t.propose('a', 5, three.each);
    three.t.absent.add('b');
    three.t.advance(three.each);
    expect(three.t.loop!.waiting).toEqual(['c']);
    three.t.absent.add('c');
    three.t.advance(three.each);
    expect(three.m.state.players.a!.pool.C).toBe(6);
  });
});

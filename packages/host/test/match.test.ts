import { describe, expect, it, onTestFinished } from 'vitest';
import { apply, fewestAttackers, legalActions, setStrict, stateFromView, UNKNOWN_CARD, viewFor, type Action, type PlayerId } from '@mtg/engine';
import { CARDS, give, makeCard } from '../../engine/test/helpers.js';
import { decide, describeGame, diffView, dummyAnswer, LoopWatch, Match, patchView, plainAnswers, Table, type MatchOptions, type MatchSetup, type Question } from '../src/index.js';

const basalt = makeCard({ name: 'Basalt', type_line: 'Artifact', mana_cost: '{3}', oracle_text: "Basalt doesn't untap during your untap step.\n{T}: Add {C}{C}{C}.\n{3}: Untap Basalt." });
const maker = makeCard({ name: 'Maker', type_line: 'Artifact', mana_cost: '{1}', oracle_text: '{0}: Create a 1/1 red Goblin creature token.\nSacrifice a creature: Each opponent loses 1 life.' });
const kinnan = makeCard({ name: 'Kinnan, Bonder Prodigy', type_line: 'Legendary Creature — Human Druid', mana_cost: '{G}{U}', cmc: 2, power: '2', toughness: '2', oracle_text: 'Whenever you tap a nonland permanent for mana, add one mana of any type that permanent produced.' });
const cards = { ...CARDS, Basalt: basalt, Maker: maker, 'Kinnan, Bonder Prodigy': kinnan };
const deck = [...Array.from({ length: 24 }, () => 'Forest'), ...Array.from({ length: 8 }, () => 'Llanowar Elves'), ...Array.from({ length: 8 }, () => 'Grizzly Bears'), 'Basalt', 'Maker', 'Kinnan, Bonder Prodigy'];
const setup = (seed: number | string = 7, seats = 4): MatchSetup => ({ seed, format: 'constructed', seats: ['a', 'b', 'c', 'd'].slice(0, seats).map((id) => ({ id, name: id.toUpperCase(), deck })) });

/** Dice of its own, so that two players' programs with the same seed do the same. */
function dice(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function play(m: Match, actions: number, seed = 1): void {
  const rnd = dice(seed);
  for (let i = 0; i < actions && !m.over; i++) {
    const p = m.state.pending;
    if (p) {
      // (Attacks now and then, so that something happens.)
      const target = m.state.order.find((x) => x !== p.player && !m.state.players[x]!.lost);
      const attacks = p.kind === 'declare_attackers' && target ? p.attackers.filter(() => rnd() < 0.4).map((attacker) => ({ attacker, target: { kind: 'player' as const, player: target } })) : [];
      const answers = [...(attacks.length ? [{ kind: 'declare_attackers' as const, attacks }] : []), ...plainAnswers(m.state, p)];
      if (!answers.some((answer) => m.redo({ type: 'choose', player: p.player, answer }).ok)) throw new Error(`no answer to ${p.kind}`);
      continue;
    }
    const list = m.legal(m.acting!);
    const r = m.redo(list[Math.floor(rnd() * list.length)]!);
    if (!r.ok) throw new Error(r.error);
  }
}

const keepAll = (m: Match): Match => {
  while (m.state.pending?.kind === 'mulligan') m.act(m.state.pending.player, { type: 'choose', player: m.state.pending.player, answer: { kind: 'mulligan', keep: true } });
  return m;
};
/** Everyone passes until `seat` has priority in their main phase. */
function toMain(m: Match, seat: PlayerId): void {
  for (let i = 0; i < 400; i++) {
    const g = m.state;
    if (g.priority === seat && g.active === seat && g.step === 'main1' && !g.pending) return;
    const p = g.pending;
    if (p?.kind === 'declare_attackers') m.act(p.player, { type: 'choose', player: p.player, answer: { kind: 'declare_attackers', attacks: [] } });
    else if (p?.kind === 'discard_to_hand_size') m.act(p.player, { type: 'choose', player: p.player, answer: { kind: p.kind, objects: g.zones.hand[p.player]!.slice(0, p.count) } });
    else m.act(g.priority!, { type: 'pass', player: g.priority! });
  }
  throw new Error('never got there');
}
const opts: MatchOptions = { cards };

describe('a match', () => {
  it('is its setup and its log: played again, it comes out the same', () => {
    const m = new Match(setup(), opts);
    play(m, 600);
    expect(m.log.length).toBe(600);
    expect(Match.replay(setup(), opts, m.log).digest()).toBe(m.digest());
  });

  it('is as it was after an action the rules refuse', () => {
    const m = new Match(setup(), opts);
    for (let k = 0; k < 6; k++) {
      play(m, 97, k);
      const before = m.digest();
      const seat = m.decider!;
      expect(m.act(seat, { type: 'cast', player: seat, object: m.state.zones.library[seat]![0]! }).ok).toBe(false);
      expect(m.digest()).toBe(before);
    }
  });

  it('shows every seat the same whether a view is made anew or of the last and what has changed since', () => {
    // (As programs run: a state that came of another shares with it what is as it was.)
    setStrict(false);
    onTestFinished(() => setStrict(true));
    // (Cards that ask something halfway through what they do, among others.)
    const asks = makeCard({ name: 'Asker', type_line: 'Creature — Elf', mana_cost: '{G}', power: '1', toughness: '1', oracle_text: 'When this creature enters, you may draw a card. If you do, discard a card.\nWhenever another creature you control enters, scry 1, then you gain 1 life.' });
    const game: MatchSetup = { ...setup(3), seats: setup(3).seats.map((s) => ({ ...s, deck: [...s.deck, ...Array.from({ length: 10 }, () => 'Asker')] })) };
    const m = new Match(game, { cards: { ...cards, Asker: asks } });
    const seats = [...m.state.order, null];
    const last = seats.map((seat) => ({ seat, anew: viewFor(m.state, seat), kept: m.view(seat), text: '', known: new Set<string>(), cards: {} as Record<string, never>, theirs: viewFor(m.state, seat) }));
    let halfway = 0;
    for (let k = 0; k < 400 && !m.over; k++) {
      for (const l of last) l.text = JSON.stringify(l.kept);
      play(m, 1, k);
      if (m.state.resolving && m.state.pending) halfway++;
      for (const l of last) {
        // What was seen before is as it was seen, and what is seen now is what a view made anew shows.
        expect(JSON.stringify(l.kept)).toBe(l.text);
        const [a, b] = [viewFor(m.state, l.seat), m.view(l.seat)];
        expect(b).toEqual(a);
        const patch = diffView(l.kept, b, l.known);
        expect(patch.set ?? {}).toEqual(diffView(l.anew, a, new Set()).set ?? {});
        l.theirs = patchView(l.theirs, JSON.parse(JSON.stringify(patch)) as never, l.cards);
        expect({ ...l.theirs, cards: 0 }).toEqual({ ...(JSON.parse(JSON.stringify(b)) as object), cards: 0 });
        Object.assign(l, { anew: a, kept: b });
      }
    }
    expect(halfway).toBeGreaterThan(5);
  });

  it('takes an action only from the seat it belongs to, and by-hand changes only where they are allowed', () => {
    const m = keepAll(new Match(setup(), opts));
    const p = m.decider!;
    const other = m.state.order.find((x) => x !== p)!;
    expect(m.act(other, { type: 'pass', player: p })).toMatchObject({ ok: false });
    expect(m.act(p, { type: 'manual', player: p, op: { kind: 'life', target: p, delta: 100 } })).toMatchObject({ ok: false });
    expect(m.log.filter((a) => a.type !== 'choose')).toEqual([]);
    const casual = keepAll(new Match(setup(), { ...opts, manual: true }));
    expect(casual.act(p, { type: 'manual', player: p, op: { kind: 'life', target: p, delta: 1 } })).toMatchObject({ ok: true });
  });

  it('is unmoved by nonsense', () => {
    const m = keepAll(new Match(setup(), opts));
    const p = m.decider!;
    const before = m.digest();
    const nonsense = [{}, { type: 'cast' }, { type: 'choose', answer: null }, { type: 'activate', object: 'o1', ability: 1e9 }, { type: 'cast', object: '__proto__' }, { type: 'play_land', object: { toString: 1 } }, { type: 'cast', object: 'o3', targets: 'x', x: -5 }, { type: 'activate_mana', object: null, ability: -1 }];
    for (const x of nonsense) expect(m.act(p, { ...x, player: p } as unknown as Action).ok).toBe(false);
    expect(m.digest()).toBe(before);
  });

  it('forks: what happens in a copy doesn’t happen here', () => {
    const m = new Match(setup(), opts);
    play(m, 200);
    const before = m.digest();
    const f = m.fork();
    play(f, 200, 5);
    expect(m.digest()).toBe(before);
    expect(f.log.length).toBeGreaterThan(m.log.length);
    expect(Match.replay(setup(), opts, f.log).digest()).toBe(f.digest());
  });

  it('is given up as a draw when a turn doesn’t end', () => {
    const m = keepAll(new Match(setup(), { ...opts, turnLimit: 50 }));
    const p = m.decider!;
    const maker = give(m.state, p, 'Maker', 'battlefield');
    for (let i = 0; i < 80 && !m.over; i++) {
      const seat = m.decider!;
      m.act(seat, seat === p ? { type: 'activate', player: p, object: maker, ability: 0 } : { type: 'pass', player: seat });
    }
    expect(m.result).toEqual({ winner: null, by: 'stalled' });
    expect(m.act(p, { type: 'pass', player: p })).toEqual({ ok: false, error: 'The game is over.' });
  });
});

describe('what a seat is told', () => {
  it('has the engine offer it the same actions from its own view as from the whole game', () => {
    const m = new Match(setup('a seed nobody knows'), opts);
    let compared = 0;
    for (let k = 0; k < 60; k++) {
      play(m, 11, k);
      if (m.over) break;
      const seat = m.decider!;
      const g = stateFromView(m.view(seat));
      expect(legalActions(g, seat)).toEqual(legalActions(m.state, seat));
      for (const p of m.state.order) if (p !== seat) expect(g.zones.hand[p]!.every((id) => g.objects[id]!.card === UNKNOWN_CARD)).toBe(true);
      if (!g.pending) compared++;
    }
    expect(compared).toBeGreaterThan(20);
  });

  it('says that a card was drawn, and to its owner which', () => {
    const m = keepAll(new Match(setup(), opts));
    const p = m.decider!;
    const other = m.state.order.find((x) => x !== p)!;
    let drew = false;
    for (let i = 0; i < 60 && !drew; i++) {
      const seat = m.decider!;
      const action: Action = { type: 'pass', player: seat };
      const r = m.act(seat, action);
      if (!r.ok) break;
      const card = r.events.find((e) => e.type === 'drew' && e.player === p);
      if (!card || card.type !== 'drew') continue;
      drew = true;
      expect(JSON.stringify(m.seen(action, r.events, p).events)).toContain(card.object);
      expect(JSON.stringify(m.seen(action, r.events, other).events)).not.toContain(card.object);
      expect(JSON.stringify(m.seen(action, r.events, null).events)).not.toContain(card.object);
    }
    expect(drew).toBe(true);
  });

  it('never gives the seed, nor ids that follow the deck list', () => {
    const m = new Match(setup('5f3a9c0e5f3a9c0e5f3a9c0e5f3a9c0e'), opts);
    expect(JSON.stringify(m.view('a'))).not.toContain('5f3a9c0e');
    const ids = Object.values(m.state.objects).filter((o) => o.owner === 'a').sort((x, y) => Number(x.id.slice(1)) - Number(y.id.slice(1)));
    expect(ids.map((o) => o.card)).not.toEqual(deck);
    expect(ids.map((o) => o.card).sort()).toEqual([...deck].sort());
  });
});

describe('a player controlled by another (CR 723)', () => {
  const controlled = (): Match => {
    const m = keepAll(new Match(setup(5, 3), opts));
    toMain(m, 'a');
    m.state.controlNext = [{ player: 'b', by: 'c' }];
    toMain2(m, 'b');
    return m;
  };
  /** (As toMain, whoever decides for whom.) */
  const toMain2 = (m: Match, seat: PlayerId): void => {
    for (let i = 0; i < 400 && !(m.state.priority === seat && m.state.active === seat && m.state.step === 'main1' && !m.state.pending); i++) {
      const p = m.state.pending;
      const player = m.acting!;
      m.redo(!p ? { type: 'pass', player } : { type: 'choose', player, answer: p.kind === 'discard_to_hand_size' ? { kind: p.kind, objects: m.state.zones.hand[player]!.slice(0, p.count) } : { kind: 'declare_attackers', attacks: [] } } as Action);
    }
  };

  it('acts by the one who controls them, and not by themself — but concedes for themself', () => {
    const m = controlled();
    expect([m.acting, m.decider]).toEqual(['b', 'c']);
    const land = m.legal('b').find((a) => a.type === 'play_land')!;
    expect(m.act('b', land)).toEqual({ ok: false, error: 'Another player decides for you this turn.' });
    expect(m.act('a', land).ok).toBe(false);
    expect(m.act('c', { type: 'concede', player: 'b' }).ok).toBe(false);
    expect(m.act('c', land).ok).toBe(true);
    expect(m.act('b', { type: 'concede', player: 'b' }).ok).toBe(true);
    // The log plays back, whoever took what.
    expect(m.log.at(-2)!.player).toBe('b');
  });

  it('is described to the one who decides, with their hand', () => {
    const m = controlled();
    const seen = stateFromView(m.view('c'));
    expect(describeGame(seen, 'c')).toContain('You decide for B this turn. Their hand: ');
    expect(describeGame(stateFromView(m.view('a')), 'a')).not.toContain('Their hand');
    const asked = decide(seen, 'b', m.legal('b')).next().value as Question;
    expect(asked.text).toBe('You decide for B this turn. They have priority. What do they do?');
    expect(legalActions(seen, 'b')).toEqual(m.legal('b'));
  });

  it('is passed for by the stops of the one who decides, and by the dummy only if that is a dummy', () => {
    const m = controlled();
    const t = new Table(m.setup, opts, m);
    t.absent.add('b');
    t.advance(() => undefined);
    expect([t.match.state.active, t.match.state.step, t.match.decider]).toEqual(['b', 'main1', 'c']);
    t.absent.add('c');
    t.advance(() => undefined);
    expect(t.match.state.turn).toBeGreaterThan(m.setup.seats.length - 1);
    expect(t.match.decider).toBe('a');
  });
});

describe('repeating a loop', () => {
  /** The player does `round` as often as it takes for the watch to see it. */
  function twice(m: Match, watch: LoopWatch, round: () => Action[]): void {
    for (let i = 0; i < 2; i++) {
      for (const a of round()) {
        watch.note(m.state, a);
        const r = m.redo(a);
        if (!r.ok) throw new Error(`${JSON.stringify(a)}: ${r.error}`);
      }
    }
  }

  it('makes the mana it should: Kinnan with Basalt, one more each time round', () => {
    const m = keepAll(new Match(setup(), opts));
    const p = m.decider!;
    toMain(m, p);
    give(m.state, p, 'Kinnan, Bonder Prodigy', 'battlefield');
    const rock = give(m.state, p, 'Basalt', 'battlefield');
    const watch = new LoopWatch();
    const passes = () => m.state.order.map((_, i) => ({ type: 'pass' as const, player: m.state.order[(m.state.order.indexOf(p) + i) % 4]! }));
    twice(m, watch, () => [{ type: 'activate_mana', player: p, object: rock, ability: 0, bonus: ['C'] }, { type: 'activate', player: p, object: rock, ability: 0 }, ...passes()]);
    expect(watch.repeats(p)).toBe(6);
    expect(watch.repeats(m.state.order.find((x) => x !== p)!)).toBe(0);
    const before = m.state.players[p]!.pool.C;
    expect(watch.run(m, p, 100)).toEqual({ rounds: 100, actions: 600 });
    expect(m.state.players[p]!.pool.C).toBe(before + 100);
  });

  it('follows new objects each time round, and stops when the game is won', () => {
    const m = keepAll(new Match(setup(3, 2), opts));
    const p = m.decider!;
    const foe = m.state.order.find((x) => x !== p)!;
    toMain(m, p);
    const maker = give(m.state, p, 'Maker', 'battlefield');
    const watch = new LoopWatch();
    const go = (a: Action): void => {
      watch.note(m.state, a);
      const r = m.redo(a);
      if (!r.ok) throw new Error(r.error);
    };
    for (let i = 0; i < 2; i++) {
      go({ type: 'activate', player: p, object: maker, ability: 0 });
      go({ type: 'pass', player: p });
      go({ type: 'pass', player: foe });
      const goblin = m.state.zones.battlefield.find((id) => m.state.objects[id]!.token)!;
      go({ type: 'activate', player: p, object: maker, ability: 1, costs: { sacrifice: [goblin] } });
      go({ type: 'pass', player: p });
      go({ type: 'pass', player: foe });
    }
    expect(m.state.players[foe]!.life).toBe(18);
    const done = watch.run(m, p, 1000);
    expect(done).toMatchObject({ rounds: 18, stopped: 'the game is over' });
    expect(m.result).toEqual({ winner: p, by: 'rules' });
  });

  it('is carried out by the rules: a loop that runs dry stops', () => {
    const m = keepAll(new Match(setup(), opts));
    const p = m.decider!;
    toMain(m, p);
    const maker = give(m.state, p, 'Maker', 'battlefield');
    for (let i = 0; i < 5; i++) give(m.state, p, 'Grizzly Bears', 'battlefield');
    const watch = new LoopWatch();
    const order = m.state.order;
    const round = (): Action[] => [{ type: 'activate', player: p, object: maker, ability: 1, costs: { sacrifice: [m.state.zones.battlefield.find((id) => m.state.objects[id]!.card === 'Grizzly Bears')!] } }, ...order.map((_, i) => ({ type: 'pass' as const, player: order[(order.indexOf(p) + i) % 4]! }))];
    twice(m, watch, round);
    expect(watch.run(m, p, 50).rounds).toBe(3);
  });

  it('asks the others before they are passed for', () => {
    const m = keepAll(new Match(setup(), opts));
    const p = m.decider!;
    toMain(m, p);
    give(m.state, p, 'Kinnan, Bonder Prodigy', 'battlefield');
    const rock = give(m.state, p, 'Basalt', 'battlefield');
    const watch = new LoopWatch();
    const order = m.state.order;
    twice(m, watch, () => [{ type: 'activate_mana', player: p, object: rock, ability: 0, bonus: ['C'] }, { type: 'activate', player: p, object: rock, ability: 0 }, ...order.map((_, i) => ({ type: 'pass' as const, player: order[(order.indexOf(p) + i) % 4]! }))]);
    const next = order[(order.indexOf(p) + 1) % 4]!;
    expect(watch.run(m, p, 100, (seat, round) => seat === next && round === 3)).toMatchObject({ rounds: 3, stopped: `${next} acts` });
    expect(m.decider).toBe(next);
    expect(apply(m.state, { type: 'pass', player: next }).ok).toBe(true);
  });
});

describe('a seat nobody plays', () => {
  it('attacks with what has to attack, and with nothing else', () => {
    const m = new Match(setup(3, 3), { cards });
    play(m, 6);
    const g = m.state;
    const [bear, elf] = [give(g, g.active, 'Grizzly Bears', 'battlefield'), give(g, g.active, 'Llanowar Elves', 'battlefield')];
    const [foe, other] = g.order.filter((p) => p !== g.active);
    for (const id of [bear!, elf!]) g.objects[id]!.sick = false;
    g.objects[bear!]!.goadedBy = [foe!];
    let s = g;
    while (s.pending?.kind !== 'declare_attackers') {
      const r = apply(s, s.pending ? ({ type: 'choose', ...dummyAnswer(s)! } as Action) : { type: 'pass', player: s.priority! });
      if (!r.ok) throw new Error(r.error);
      s = r.state;
    }
    // Goaded by one opponent, it attacks the other (CR 701.15b).
    expect(fewestAttackers(s)).toEqual([{ attacker: bear, target: { kind: 'player', player: other } }]);
    expect(dummyAnswer(s)?.answer).toEqual({ kind: 'declare_attackers', attacks: [{ attacker: bear, target: { kind: 'player', player: other } }] });
    const q = decide(s, s.active).next().value as Question;
    expect(q.text).toContain('each has to attack if it can: Grizzly Bears');
  });

  it('passing without being asked comes to the same game as passing by hand', () => {
    const base = setup(11, 3);
    const quick = new Match({ ...base, firstPlayer: 'a', seats: base.seats.map((s, i) => ({ ...s, passes: i ? ('always' as const) : ('between_mains' as const) })) }, { cards });
    const slow = new Match({ ...base, firstPlayer: 'a' }, { cards });
    const waits = (m: Match): boolean => !m.state.pending && (m.acting !== 'a' || m.state.active !== 'a' || (!m.state.stack.length && m.state.step !== 'main1' && m.state.step !== 'main2'));
    const plain = (m: Match): Action => {
      if (m.state.pending) return { type: 'choose', ...dummyAnswer(m.state)! } as Action;
      const land = m.legal('a').find((a) => a.type === 'play_land') ?? m.legal('a').find((a) => a.type === 'cast');
      return land ?? { type: 'pass', player: 'a' };
    };
    while (quick.state.turn < 12) {
      const action = plain(quick);
      while (waits(slow)) expect(slow.redo({ type: 'pass', player: slow.acting! }).ok).toBe(true);
      expect(plain(slow)).toEqual(action);
      expect(quick.redo(action).ok && slow.redo(action).ok).toBe(true);
    }
    while (waits(slow)) slow.redo({ type: 'pass', player: slow.acting! });
    const bare = (m: Match): unknown => ({ turn: m.state.turn, step: m.state.step, zones: m.state.zones, objects: m.state.objects, life: Object.values(m.state.players).map((p) => p.life) });
    expect(bare(quick)).toEqual(bare(slow));
    expect(quick.log.length).toBeLessThan(slow.log.length / 5);
  });
});

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { CardDef } from '@mtg/schema';
import { CARDS, makeCard } from '../../engine/test/helpers.js';
import pool20 from '../decks/cedh-2026.json';
import { agentFrom, builtIn, cardsFrom, deckProblems, findLine, parseAgent, playPod, playSpec, processAgent, schedule, serveEnvironment, standings, type Asked, type DeckPool, type PodRecord, type Policy, type SimDeck } from '../src/index.js';

// A small pool: decks of cards the fixture has, with a way to win written for them.
const boss = makeCard({ name: 'Boss', type_line: 'Legendary Creature — Bear', mana_cost: '{G}', power: '2', toughness: '2', oracle_text: 'Trample', color_identity: ['G'], colors: ['G'], legalities: { commander: 'legal' } });
const key = makeCard({ name: 'Key', type_line: 'Artifact', mana_cost: '{1}', oracle_text: '', legalities: { commander: 'legal' } });
const lock = makeCard({ name: 'Lock', type_line: 'Artifact', mana_cost: '{1}', oracle_text: '{T}, Sacrifice an artifact: You win the game.', legalities: { commander: 'legal' } });
const all: CardDef[] = [...Object.values(CARDS), boss, key, lock];
const cards = cardsFrom({ cards: all, tokens: [] });
const deck = (id: string, main: Record<string, number>): SimDeck => ({ id, name: id, commanders: ['Boss'], main });
const pool: DeckPool = {
  about: '',
  decks: [
    deck('elves', { Forest: 60, 'Llanowar Elves': 39 }),
    deck('bears', { Forest: 50, 'Grizzly Bears': 49 }),
    deck('birds', { Forest: 60, 'Birds of Paradise': 39 }),
    deck('combo', { Forest: 40, Key: 30, Lock: 29 }),
  ],
};
const table = ['elves', 'bears', 'birds', 'combo'];
const spec = (agents: string[], seed = 'x') => ({ game: 'g', round: 0, seed, seats: table.map((d, i) => ({ deck: d, agent: agents[i % agents.length]! })) });
const quick = { agents: [], maxTurns: 30, answerTime: 0 };

describe('the schedule', () => {
  const ids = pool20.decks.map((d) => d.id);
  it('gives each of four players each deck of a round, from one deal', () => {
    const s = schedule({ agents: ['a', 'b', 'c', 'd', 'e'], decks: ids, rounds: 40, seed: '1' });
    expect(s.length).toBe(160);
    for (let r = 0; r < 40; r++) {
      const four = s.filter((x) => x.round === r);
      expect(new Set(four.map((x) => x.seed)).size).toBe(1);
      expect(new Set(four.map((x) => x.seats.map((y) => y.deck).join())).size).toBe(1);
      const had = new Map<string, Set<string>>();
      for (const x of four) for (const y of x.seats) had.set(y.agent, (had.get(y.agent) ?? new Set()).add(y.deck));
      expect([...had.values()].map((d) => d.size)).toEqual([4, 4, 4, 4]);
    }
    const count = (f: (y: { deck: string; agent: string }) => string) => Object.values(s.flatMap((x) => x.seats.map(f)).reduce<Record<string, number>>((n, k) => ({ ...n, [k]: (n[k] ?? 0) + 1 }), {}));
    // 40 rounds of four decks out of twenty: each deck in eight of them. Five agents, four at a time: each in 32.
    expect(new Set(count((y) => y.deck))).toEqual(new Set([32]));
    expect(new Set(count((y) => y.agent))).toEqual(new Set([128]));
  });
  it('an agent named four times sits in all four seats', () => {
    const s = schedule({ agents: ['a', 'a', 'a', 'a'], decks: ids, rounds: 3, seed: '1' });
    expect(new Set(s.flatMap((x) => x.seats.map((y) => y.agent)))).toEqual(new Set(['a']));
    expect(s).toHaveLength(12);
  });
});

describe('the standings', () => {
  it('tell a good player from a good deck', () => {
    // A strong player and a strong deck, winners drawn from what the model says they do.
    const s = schedule({ agents: ['good', 'b', 'c', 'd'], decks: table, rounds: 250, seed: '3' });
    const strength = (x: { deck: string; agent: string }) => (x.agent === 'good' ? 3 : 1) * (x.deck === 'combo' ? 5 : 1);
    let h = 7;
    const rnd = () => (h = (h * 48271) % 2147483647) / 2147483647;
    const records = s.map((x): PodRecord => {
      const w = x.seats.map(strength);
      let r = rnd() * w.reduce((a, b) => a + b, 0);
      let win = 0;
      while ((r -= w[win]!) > 0) win++;
      return { spec: x, game: x.game, result: { winner: `p${win + 1}`, by: 'rules' }, turns: 10, actions: 1, ms: 1, seats: x.seats.map((y, i) => ({ seat: `p${i + 1}`, policy: y.agent, won: i === win, life: 1, mulligans: 0, decisions: 1, questions: 1, refused: 0, defaulted: 0, ms: 1 })) };
    });
    const st = standings(records, 100);
    expect(st.agents[0]!.name).toBe('good');
    expect(st.decks[0]!.name).toBe('combo');
    const gap = (list: { name: string; rating: number }[], a: string) => list.find((x) => x.name === a)!.rating - list.filter((x) => x.name !== a).reduce((n, x) => n + x.rating, 0) / 3;
    // 400·log10(3) = 191 and 400·log10(5) = 280.
    expect(Math.abs(gap(st.agents, 'good') - 191)).toBeLessThan(45);
    expect(Math.abs(gap(st.decks, 'combo') - 280)).toBeLessThan(45);
    expect(st.agents[0]!.low).toBeGreaterThan(0.25);
    expect(st.agents[0]!.ratingLow).toBeGreaterThan(st.agents[1]!.ratingHigh);
  });
});

describe('a pod', () => {
  const policies = (...list: Policy[]) => new Map(list.map((p) => [p.name, p]));

  it('plays to the end, and the same way again', async () => {
    const go = () => playSpec(spec(['random', 'develop']), pool, cards, policies(builtIn('random', 's'), builtIn('develop', 's')), { ...quick, logs: true });
    const [a, b] = [await go(), await go()];
    expect(a.log!.length).toBeGreaterThan(50);
    expect(b.log).toEqual(a.log);
    expect(b.result).toEqual(a.result);
    expect(a.seats.reduce((n, s) => n + s.refused, 0)).toBe(0);
  });

  it('comes out the same played in the engine as asked for each move from out here', async () => {
    const at = () => policies(builtIn('computer', 's'), builtIn('develop', 's'));
    const inside = await playSpec(spec(['computer', 'develop']), pool, cards, at(), { ...quick, logs: true });
    const outside = await playSpec(spec(['computer', 'develop']), pool, cards, at(), { ...quick, logs: true, outside: true });
    expect(outside.log).toEqual(inside.log);
    const bare = (r: PodRecord) => ({ ...r.result, turns: r.turns, seats: r.seats.map(({ ms: _ms, ...s }) => s) });
    expect(bare(outside)).toEqual(bare(inside));
  });

  it('counts answers that aren’t, says why, and decides for whoever goes on giving them', async () => {
    const problems: string[] = [];
    let n = 0;
    const bad: Policy = {
      name: 'bad',
      answer: (a: Asked) => {
        if (a.problem) problems.push(a.problem);
        return [[99], [0, 0], [NaN]][n++ % 3]!;
      },
    };
    const r = await playSpec(spec(['bad', 'idle', 'idle', 'idle']), pool, cards, policies(bad, builtIn('idle')), { ...quick, maxTurns: 6 });
    expect(r.seats[0]!.defaulted).toBeGreaterThan(0);
    expect(r.seats[0]!.refused).toBe(3 * r.seats[0]!.defaulted);
    expect(problems[0]).toMatch(/There is no option 99/);
    expect(r.seats[1]!.refused).toBe(0);
  });

  it('doesn’t wait for ever', async () => {
    const slow: Policy = { name: 'slow', answer: () => new Promise(() => undefined) };
    const r = await playSpec(spec(['slow', 'idle', 'idle', 'idle']), pool, cards, policies(slow, builtIn('idle')), { ...quick, maxTurns: 1, answerTime: 5 });
    expect(r.seats[0]!.defaulted).toBeGreaterThan(0);
  });

  it('shows a player nothing that is hidden from it', async () => {
    let asked = 0;
    const look: Policy = {
      name: 'look',
      answer: (a) => {
        asked++;
        const g = a.state;
        for (const p of g.order) for (const id of [...(p === a.seat ? [] : g.zones.hand[p]!), ...g.zones.library[p]!]) if (a.question.kind !== 'search') expect(g.objects[id]!.card).toBe('?');
        expect(JSON.stringify(g.config)).toContain('"seed":0');
        return builtIn('idle').answer(a);
      },
    };
    await playSpec(spec(['look']), pool, cards, policies(look), { ...quick, maxTurns: 8, askAlways: true } as never);
    expect(asked).toBeGreaterThan(20);
  });

  it('lets a loop be gone round again, and a player who could answer it stop it', async () => {
    const spin = makeCard({ name: 'Spin', type_line: 'Artifact', mana_cost: '{0}', oracle_text: '{0}: Each opponent loses 1 life.' });
    const stopper = makeCard({ name: 'Stopper', type_line: 'Artifact', mana_cost: '{0}', oracle_text: '{0}: You gain 1 life.' });
    const defs = Object.fromEntries([...all, spin, stopper].map((c) => [c.name, c]));
    const said: string[] = [];
    const looper: Policy = {
      name: 'looper',
      answer: ({ question: q, state }) => {
        if (q.kind === 'times') return [500];
        if (q.kind === 'act' && state.stack.length) return [0];
        const at = (t: string) => q.options.findIndex((o) => o.includes(t));
        for (const t of ['again, a number', 'Each opponent loses', 'Spin [', 'Play ']) if (q.kind === 'act' && at(t) >= 0) return [at(t)];
        return Array.from({ length: q.min }, (_, i) => i);
      },
    };
    const watcher: Policy = { name: 'watcher', answer: ({ question: q, news }) => (said.push(...news), q.kind === 'loop' ? [0] : Array.from({ length: q.min }, (_, i) => i)) };
    const seats = ['p1', 'p2', 'p3', 'p4'].map((id, i) => ({ id, name: id, deck: Array.from({ length: 60 }, () => (i ? 'Stopper' : 'Spin')) }));
    const { record, match } = await playPod('loop', { seats, seed: 1, format: 'constructed', firstPlayer: 'p1' }, { cards: defs, policies: { p1: looper, p2: watcher, p3: watcher, p4: watcher }, maxTurns: 5 });
    expect(record.result).toEqual({ winner: 'p1', by: 'rules' });
    expect(match.state.turn).toBe(1);
    // Twice by itself, and then it was asked how often: not twenty decisions of its own.
    expect(record.seats[0]!.decisions).toBeLessThan(8);
  });
});

describe('players outside this program', () => {
  it('a command is asked in lines of JSON and answers in any order', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'agent.mjs');
    writeFileSync(file, `import { createInterface } from 'node:readline'; console.log('not an answer'); for await (const l of createInterface({ input: process.stdin })) { const m = JSON.parse(l); if (m.type === 'ask') setTimeout(() => console.log(JSON.stringify({ id: m.id, picks: Array.from({ length: m.question.min }, (_, i) => i) })), m.id % 3); }`);
    const agent = processAgent('mine', `node ${file}`);
    const games = await Promise.all(['a', 'b', 'c'].map((s) => playSpec({ ...spec(['mine', 'idle', 'idle', 'idle'], s), game: s }, pool, cards, policies2(agent), { ...quick, maxTurns: 8 })));
    agent.close();
    expect(games.map((g) => g.seats[0]!.refused)).toEqual([0, 0, 0]);
    expect(games[0]!.seats[0]!.questions).toBeGreaterThan(0);
  });

  it('a program that starts the games itself plays the seats it wants', async () => {
    const [input, output] = [new PassThrough(), new PassThrough()];
    const lines: Record<string, unknown>[] = [];
    const served = serveEnvironment(pool, cards, input, output);
    let done = 0;
    for await (const chunk of output) {
      for (const l of String(chunk).split('\n').filter(Boolean)) {
        const m = JSON.parse(l) as { type: string; id?: number; seat?: string; question?: { min: number }; table?: string };
        lines.push(m);
        if (m.type === 'ready') for (const g of ['x', 'y']) input.write(`${JSON.stringify({ type: 'new', game: g, seed: 5, turns: 6, seats: table.map((d, i) => ({ deck: d, agent: i ? 'idle' : 'me' })) })}\n`);
        if (m.type === 'ask') input.write(`${JSON.stringify({ type: 'answer', id: m.id, picks: Array.from({ length: m.question!.min }, (_, i) => i) })}\n`);
        if (m.type === 'done') done++;
      }
      if (done === 2) break;
    }
    input.end();
    await served;
    const asked = lines.filter((m) => m.type === 'ask');
    expect(asked.length).toBeGreaterThan(4);
    expect(new Set(asked.map((m) => m.seat))).toEqual(new Set(['p1']));
    expect(String(asked.at(-1)!.table)).toContain('Player 1 (you)');
  });

  it('are named as they are asked for', () => {
    expect(parseAgent('develop')).toEqual({ name: 'develop', play: 'develop' });
    expect(parseAgent('m=python a.py --x=1')).toEqual({ name: 'm', play: 'python a.py --x=1' });
    expect(parseAgent('http://h/a?b=c')).toEqual({ name: 'http://h/a?b=c', play: 'http://h/a?b=c' });
    expect(agentFrom({ name: 'z', play: 'random' }, '1').name).toBe('z');
  });
});
const policies2 = (p: Policy) => new Map([p, builtIn('idle')].map((x) => [x.name, x]));

describe('lines', () => {
  it('finds the win that is there, and it plays', () => {
    const l = findLine(pool.decks[3]!, 'hand', { cards, time: 4000, turns: 3, combos: [['Key', 'Lock']] });
    // (A Lock can be sacrificed to itself: one mana, on the first turn.)
    expect(l.turn).toBe(1);
    expect(l.text.join('\n')).toContain('You win the game');
  }, 20_000);

  // Three ways a tournament deck wins, each as printed, from a hand that has it: a library named away, mana without end, creatures without end.
  const printed = (name: string, type_line: string, mana_cost: string, oracle_text: string, more = {}): CardDef => makeCard({ name, type_line, mana_cost, cmc: [...mana_cost.matchAll(/\{(\d+|[A-Z])\}/g)].reduce((n, m) => n + (/\d/.test(m[1]!) ? Number(m[1]) : 1), 0), oracle_text, legalities: { commander: 'legal' }, ...more });
  const known = cardsFrom({
    cards: [
      ...all,
      printed("Thassa's Oracle", 'Creature — Merfolk Wizard', '{U}{U}', 'When this creature enters, look at the top X cards of your library, where X is your devotion to blue. Put up to one of them on top of your library and the rest on the bottom of your library in a random order. If X is greater than or equal to the number of cards in your library, you win the game.', { power: '1', toughness: '3' }),
      printed('Demonic Consultation', 'Instant', '{B}', 'Choose a card name. Exile the top six cards of your library, then reveal cards from the top of your library until you reveal a card with the chosen name. Put that card into your hand and exile all other cards revealed this way.'),
      printed('Any Land', 'Land', '', '{T}: Add one mana of any color.'),
      printed('Kinnan, Bonder Prodigy', 'Legendary Creature — Human Druid', '{G}{U}', 'Whenever you tap a nonland permanent for mana, add one mana of any type that permanent produced.', { power: '2', toughness: '2' }),
      printed('Basalt Monolith', 'Artifact', '{3}', "This artifact doesn't untap during your untap step.\n{T}: Add {C}{C}{C}.\n{3}: Untap this artifact."),
      printed('Cannon', 'Artifact', '{2}', '{4}: This artifact deals 10 damage to each opponent.'),
      printed('Clock', 'Artifact', '{2}', '{T}: Take an extra turn after this one.'),
      printed('Dualcaster Mage', 'Creature — Human Wizard', '{1}{R}{R}', 'Flash\nWhen this creature enters, copy target instant or sorcery spell. You may choose new targets for the copy.', { power: '2', toughness: '2', keywords: ['Flash'] }),
      printed('Twinflame', 'Sorcery', '{1}{R}', 'Strive — This spell costs {2}{R} more to cast for each target beyond the first.\nChoose any number of target creatures you control. For each of them, create a token that\'s a copy of that creature, except it has haste. Exile those tokens at the beginning of the next end step.'),
    ],
    tokens: [],
  });
  const lands = (n: number): string[] => Array.from({ length: n }, () => 'Any Land');
  it.each([
    ['Oracle and Consultation', ["Thassa's Oracle", 'Demonic Consultation'], 3, ["Thassa's Oracle resolves"]],
    ['Kinnan and Basalt Monolith', ['Kinnan, Bonder Prodigy', 'Basalt Monolith', 'Cannon'], 4, ['times:)', 'Cannon deals 10 damage']],
    ['Dualcaster Mage and Twinflame', ['Dualcaster Mage', 'Twinflame'], 5, ['You create Dualcaster Mage']],
  ] as const)('%s', (_name, combo, turns, says) => {
    const rest = 99 - combo.length;
    const d = deck('real', { 'Any Land': 60, 'Grizzly Bears': rest - 60, ...Object.fromEntries(combo.map((c) => [c, 1])) });
    for (const c of combo) expect([c, known.find(c)!.automation]).toEqual([c, 'full']);
    const l = findLine(d, 'combo', { cards: known, time: 25_000, turns, any: true, foes: 1, combos: [combo], hand: [...combo, ...lands(7 - combo.length)] });
    expect(l.turn).not.toBeNull();
    for (const x of says) expect(l.text.join('\n')).toContain(x);
  }, 60_000);

  it('turns taken one after another are one turn as the others count them', () => {
    const d = deck('clock', { 'Any Land': 97, Clock: 1, Cannon: 1 });
    expect(known.find('Clock')!.automation).toBe('full');
    const l = findLine(d, 'clock', { cards: known, time: 25_000, turns: 2, any: true, combos: [], hand: ['Clock', 'Cannon', ...lands(5)] });
    expect(l.turn).toBe(2);
    expect(l.text.join('\n')).toMatch(/Turn 2, extra turn \d+, Main 1/);
  }, 60_000);
});

describe('the decks', () => {
  it('are hundred-card lists', () => {
    for (const d of pool20.decks as unknown as SimDeck[]) expect([d.id, d.commanders.length + Object.values(d.main).reduce((a, b) => a + b, 0)]).toEqual([d.id, 100]);
    expect(pool20.decks.length).toBe(20);
    expect(deckProblems(deck('short', { Forest: 5 }), cards)).toEqual(expect.arrayContaining(['6 cards, not 100']));
  });
});

import type { CardDef } from '@mtg/schema';
import { dice, shuffled, type Dice } from '@mtg/sim';
import type { Field, Prepared } from './prepare.js';
import { Reader, total, type Cost, type Feed, type Sheet } from './sheets.js';
import { CASES, TURNS, type Tables } from './study.js';

/**
 * Who sits at the table: opponents from real lists, dealt real hands, who have had as many turns as their seat gives them, and
 * have what they have: lands, rocks, creatures and hate on the battlefield, open mana, free spells. What of it can answer a key
 * spell, and which protection beats that, is what the engine said (survey.ts).
 *
 * What is assumed here, and nowhere else: they keep hands with two to five sources of mana (one free mulligan, then six); each
 * turn they play a land, then what makes mana, then their commander, then whatever else is cheap; with an answer in hand that
 * the mana would pay for, they leave it open with the chance `hold`. They use every answer they have, on the key spell. What
 * they cast into a Rhystic Study is that too, and tutors and cantrips with the mana that is left; they pay for it with mana they
 * have over, and don't hold a spell back for its sake. A turn in which one of them goes for the win isn't in it.
 */

const WUBRG = ['W', 'U', 'B', 'R', 'G'] as const;

/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- the compiled text is read as plain data */
type Node = any;

/** A way to use an answer for no mana. */
interface Free {
  how: 'nothing' | 'commander' | 'storm' | 'life' | 'pitch';
  /** Cards of this colour (bit) exiled from the hand. */
  color?: number;
  cards?: number;
  /** Needs a land of this basic type. */
  land?: string;
  /** The card exiled has the mana value of what is to be stopped (Disrupting Shoal). */
  same?: true;
  /** Only on somebody else's turn (Force of Negation). */
  away?: true;
}

export interface Card {
  name: string;
  sheet: Sheet;
  def: CardDef;
  colors: number;
  cost: Cost;
  free: Free[];
  /** A creature that taps for mana. */
  dork?: { n: number; mask: number };
  instant: boolean;
  creature: boolean;
  permanent: boolean;
  land: boolean;
  subtypes: string[];
}

export class Seatmate {
  readonly cards: Card[];
  readonly commanders: Card[];
  constructor(readonly field: Field, find: (n: string) => CardDef | undefined, private readonly prepared: Prepared) {
    const reader = new Reader(WUBRG);
    const read = (n: string): Card => {
      const def = find(n);
      if (!def) throw new Error(`no card named ${n}`);
      const f = def.faces[0]! as Node;
      const sheet = reader.read(def);
      const abilities: Node[] = f.abilities;
      const free: Free[] = [];
      if (f.manaCost && !total(sheet.cost)) free.push(/P/.test(f.manaCost) ? { how: 'life' } : { how: 'nothing' });
      for (const a of abilities) {
        const e = a.effect;
        if (e?.type !== 'cast_option' || e.kind !== 'alternative' || e.cost?.mana && e.cost.mana !== '{0}') continue;
        const other: Node[] = e.cost?.other ?? [];
        const pitch = other.find((x) => x.type === 'exile_cards' && x.from === 'hand');
        const c = e.condition;
        if (c?.filter?.commander) free.push({ how: 'commander' });
        else if (c?.event === 'opponent_cast') free.push({ how: 'storm' });
        else if (c && c.type !== 'your_turn' && !c.filter?.subtypes) continue;
        else if (c?.type === 'your_turn' && c.value) continue;
        else if (pitch?.filter?.colors) free.push({ how: 'pitch', color: 1 << WUBRG.indexOf(pitch.filter.colors[0]), cards: pitch.amount, ...(/\{X\}/.test(f.manaCost) ? { same: true as const } : {}), ...(c?.type === 'your_turn' ? { away: true as const } : {}) });
        else if (other.every((x) => x.type === 'pay_life')) free.push({ how: 'life', ...(c?.filter?.subtypes ? { land: c.filter.subtypes[0] } : {}) });
        else if (other.some((x) => x.type === 'return_permanents' && x.filter?.subtypes?.includes('Island') && (x.amount ?? 1) === 1)) free.push({ how: 'life', land: 'Island' });
      }
      for (const k of f.keywords as Node[]) if (k.id === 'evoke' && /^Exile a (white|blue|black|red|green) card/.test(k.cost ?? '')) free.push({ how: 'pitch', color: 1 << ['white', 'blue', 'black', 'red', 'green'].indexOf(/a (\w+) card/.exec(k.cost)![1]!), cards: 1 });
      const tap = abilities.find((a) => a.mana && a.cost?.tap && !a.cost.mana && f.types.includes('Creature') && a.effects?.[0]?.type === 'add_mana' && !a.effects[0].times);
      const options: string[][] = tap?.effects[0].options ?? [];
      const dork = tap ? { n: tap.effects[0].anyColor ?? Math.max(1, ...options.map((o) => o.length)), mask: tap.effects[0].anyColor ? 31 : options.flat().reduce((m, x) => m | (WUBRG.includes(x as never) ? 1 << WUBRG.indexOf(x as never) : 0), 0) } : undefined;
      return {
        name: n, sheet, def, colors: (f.colors as string[]).reduce((m, x) => m | (1 << WUBRG.indexOf(x as never)), 0), cost: sheet.cost, free, ...(dork ? { dork } : {}),
        instant: f.types.includes('Instant') || (f.keywords as Node[]).some((k) => k.id === 'flash'), creature: f.types.includes('Creature'), land: f.types.includes('Land'),
        permanent: !f.types.includes('Instant') && !f.types.includes('Sorcery'), subtypes: f.subtypes,
      };
    };
    this.cards = Object.entries(field.main).flatMap(([n, k]) => Array.from({ length: k }, () => read(n)));
    this.commanders = field.commanders.map(read).sort((a, b) => total(a.cost) - total(b.cost));
  }

  /** How much of the list stops the study's key spells, and how much of it is fast mana: what sort of deck it is. */
  profile(keys: readonly string[]): { answers: number; free: number; hate: number; fast: number } {
    const stops = (c: Card): number => keys.filter((k) => this.prepared.answers[k]?.[c.name]).length / keys.length;
    const sum = (f: (c: Card) => number): number => this.cards.reduce((n, c) => n + f(c), 0);
    return {
      answers: sum(stops), free: sum((c) => (c.free.length ? stops(c) : 0)),
      hate: sum((c) => keys.filter((k) => this.prepared.hate[k]?.includes(c.name)).length / keys.length),
      fast: sum((c) => (!c.land && (c.sheet.tags.includes('fast mana') || c.sheet.kind === 'ritual' || c.sheet.kind === 'led') ? 1 : 0)),
    };
  }
}

export interface Source { n: number; mask: number }

/** What one opponent has by a turn of mine. */
export interface Position {
  mate: Seatmate;
  hand: Card[];
  board: Card[];
  /** Mana left open. */
  open: Source[];
  commander: boolean;
  creature: boolean;
}

/** Pays with these sources: what is left of them, or null. Coloured costs first, from the least useful source. */
export function pay(open: readonly Source[], cost: Cost): Source[] | null {
  const left = open.map((s) => ({ ...s })).sort((a, b) => bits(a.mask) - bits(b.mask));
  for (const [i, k] of cost.pips.entries()) for (let j = 0; j < k; j++) {
    const s = left.find((x) => x.n > 0 && x.mask >> i & 1);
    if (!s) return null;
    s.n--;
  }
  for (let j = 0; j < cost.generic; j++) {
    const s = left.find((x) => x.n > 0);
    if (!s) return null;
    s.n--;
  }
  return left.filter((s) => s.n > 0);
}
export const bits = (m: number): number => m.toString(2).replace(/0/g, '').length;
export const source = (c: Card): Source | null => (c.sheet.kind === 'land' && c.sheet.n ? { n: c.sheet.n, mask: c.sheet.mask } : c.sheet.kind === 'fetch' ? { n: 1, mask: 31 } : c.sheet.kind === 'rock' ? { n: c.sheet.n, mask: c.sheet.flags & 32 ? 31 : c.sheet.mask } : null);

/** One turn of an opponent's: spells cast, those that were creatures, mana left over that isn't kept for an answer. */
export interface Spent { spells: number; creatures: number; spare: number }
const LOOKING = new Set(['tutor', 'draw', 'gamble', 'wheel', 'beseech', 'jeska', 'treasure']);

/** `log`: every spell counts, so tutors and cards that draw are cast too, and what each turn came to is written down. */
export function sit(mate: Seatmate, turns: number, rnd: Dice, wants: ReadonlySet<string>, hold: number, log?: Spent[]): Position {
  let deck: Card[] = [], hand: Card[] = [];
  const sources = (h: Card[]): number => h.filter((c) => c.land || (source(c) && total(c.cost) <= 1) || c.dork).length;
  for (let tries = 0; tries < 3; tries++) {
    deck = shuffled(rnd, mate.cards);
    hand = deck.splice(0, 7);
    if (tries === 2) hand.pop();
    const n = sources(hand);
    if (n >= 2 && n <= 5 && hand.some((c) => c.land)) break;
  }
  const board: Card[] = [];
  const steady: Source[] = []; // untaps every turn
  let out = 0; // commanders on the battlefield
  let creature = false;
  let open: Source[] = [];
  for (let t = 1; t <= turns; t++) {
    hand.push(deck.shift()!);
    const land = hand.filter((c) => c.land).sort((a, b) => Number(Boolean(a.sheet.flags & 1)) - Number(Boolean(b.sheet.flags & 1)) || b.sheet.n - a.sheet.n || bits(b.sheet.mask) - bits(a.sheet.mask))[0];
    open = steady.map((s) => ({ ...s }));
    const comes: Source[] = [];
    if (land) {
      hand.splice(hand.indexOf(land), 1); board.push(land);
      const s = source(land);
      if (s) { steady.push(s); if (!(land.sheet.flags & 1)) open.push({ ...s }); }
    }
    const keeping = rnd() < hold, spent: Spent = { spells: 0, creatures: 0, spare: 0 };
    // An answer that this mana would pay for: kept open for, or not.
    const kept = (): Card | undefined => (keeping ? hand.find((c) => c.instant && wants.has(c.name) && !c.free.length && pay(open, c.cost)) : undefined);
    for (;;) {
      const held = kept();
      const rank = (c: Card): number => (c.sheet.kind === 'rock' && c.sheet.n >= total(c.cost) ? 0 : c.dork || c.sheet.kind === 'rock' ? 1 : c.permanent && !c.land ? 3 : 9);
      const next = [...hand.map((c) => ({ c, r: rank(c) })), ...mate.commanders.slice(out, out + 1).map((c) => ({ c, r: 2 }))]
        .filter((x) => x.r < 9 && !x.c.instant && !(x.c.sheet.flags & 2048 && !hand.some((y) => y.land)) && !(x.c.sheet.flags & 1024 && !hand.some((y) => y !== x.c && y.colors && !y.land)))
        .sort((a, b) => a.r - b.r || total(b.c.cost) - total(a.c.cost)).find((x) => {
          const left = pay(open, x.c.cost);
          return left && (!held || x.r === 0 || pay(left, held.cost));
        });
      if (!next) break;
      open = pay(open, next.c.cost)!;
      if (next.r === 2) out++;
      else hand.splice(hand.indexOf(next.c), 1);
      board.push(next.c);
      spent.spells++;
      if (next.c.creature) { creature = true; spent.creatures++; }
      if (next.c.sheet.flags & 2048) hand.splice(hand.findIndex((y) => y.land), 1); // Mox Diamond
      if (next.c.sheet.flags & 1024) hand.splice(hand.findIndex((y) => y.colors && !y.land && !wants.has(y.name)) >= 0 ? hand.findIndex((y) => y.colors && !y.land && !wants.has(y.name)) : hand.findIndex((y) => y.colors && !y.land), 1); // Chrome Mox
      const s = next.c.dork ?? source(next.c);
      if (s && next.c.dork) comes.push(s);
      else if (s) { open.push({ ...s }); if (!(next.c.sheet.flags & 6)) steady.push(s); }
    }
    if (log) {
      const held = kept(), can = (c: Card): Source[] | null => { const left = pay(open, c.cost); return left && (!held || pay(left, held.cost)) ? left : null; };
      for (;;) {
        const c = hand.filter((x) => LOOKING.has(x.sheet.kind) && !wants.has(x.name)).sort((a, b) => total(a.cost) - total(b.cost)).find(can);
        if (!c) break;
        open = can(c)!;
        hand.splice(hand.indexOf(c), 1);
        if (c.sheet.kind === 'draw') hand.push(...deck.splice(0, Math.max(1, c.sheet.n - c.sheet.n2)));
        spent.spells++;
      }
      spent.spare = ((held && pay(open, held.cost)) || open).reduce((n, s) => n + s.n, 0);
      log.push(spent);
    }
    steady.push(...comes);
  }
  return { mate, hand, board, open, commander: out > 0, creature };
}

/** How often a Mental Misstep that somebody holds is for a spell of mine on the way: the others cast one-mana spells too. */
const STEPPED = 0.5;

/** One answer an opponent can give: which protections beat it (names), whether it is a spell nobody paid mana for, and what mana they would still have. */
export interface Answer { name: string; beaten: string[]; spell: boolean; free: boolean; spare: number }

/** Everything this opponent could answer this key spell with, each card and each mana used once. */
export function answersOf(p: Position, key: string, storm: boolean, prepared: Prepared, mv = 4): Answer[] {
  const out: Answer[] = [];
  for (const c of p.board) {
    if (prepared.hate[key]?.includes(c.name)) out.push({ name: c.name, beaten: [], spell: false, free: false, spare: 0 });
  }
  const can = prepared.answers[key] ?? {};
  let hand = [...p.hand], open = p.open;
  const used = new Set<Card>();
  const lands = p.board.filter((c) => c.land).flatMap((c) => c.subtypes);
  const waiting = hand.filter((c) => can[c.name]);
  for (const c of [...waiting].sort((a, b) => Number(b.free.some((f) => f.how !== 'pitch')) - Number(a.free.some((f) => f.how !== 'pitch')) || total(a.cost) - total(b.cost))) {
    if (used.has(c) || !hand.includes(c)) continue;
    const say = (free: boolean): void => { out.push({ name: c.name, beaten: can[c.name]!, spell: true, free, spare: open.reduce((n, s) => n + s.n, 0) }); used.add(c); hand = hand.filter((x) => x !== c); };
    const nothing = c.free.find((f) => f.how === 'nothing' || (f.how === 'commander' && p.commander) || (f.how === 'storm' && storm) || (f.how === 'life' && (!f.land || lands.includes(f.land))));
    if (nothing) { say(true); continue; }
    const left = pay(open, c.cost);
    if (left && c.instant && !c.land && !c.free.some((f) => f.same)) { open = left; say(false); continue; }
    const pitch = c.free.find((f) => f.how === 'pitch');
    if (pitch) {
      // First what answers nothing itself.
      const others = hand.filter((x) => x !== c && x.colors & pitch.color! && (!pitch.same || x.sheet.mv === mv)).sort((a, b) => Number(Boolean(can[a.name])) - Number(Boolean(can[b.name])));
      if (others.length >= pitch.cards!) { const gone = others.slice(0, pitch.cards); hand = hand.filter((x) => !gone.includes(x)); say(true); }
    }
  }
  return out;
}

/**
 * How much of what is met each protection beats: of all the answers to a key spell that these tables have by my turn two, the
 * share it is good against. A protection that beats half of them counts as a layer.
 */
export function shares(d: Dealt, goals: readonly (string | undefined)[], protections: readonly string[]): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  goals.forEach((goal, g) => {
    if (!goal) return;
    const all = d.entries.filter((e) => e.goal === g && e.turn === 2 && !e.storm).flatMap((e) => e.answers.flat()).filter((m, _i) => m !== undefined);
    out[goal] = Object.fromEntries(protections.map((p, j) => [p, all.length ? all.filter((m) => m >>> j & 1).length / all.length : 0]));
  });
  return out;
}

/** What a card that draws off others' spells brings between one turn of mine and the next (by turn, from 1). */
export interface Fed { /** Six cases, from few to many (study.ts: Feeds). */ cases: number[][]; mean: number[]; /** If nobody ever paid. */ most: number[]; /** Spells cast in between. */ spells: number[] }

export function fed(pod: Pod, seat: number, mates: ReadonlyMap<string, Seatmate>, prepared: Prepared, feed: Feed, q: { samples: number; hold: number; seed: string }): Fed {
  const wants = new Set(Object.values(prepared.answers).flatMap((a) => Object.keys(a)));
  const rnd = dice(`${q.seed} ${pod.name} ${seat} fed`);
  const got: number[][] = Array.from({ length: TURNS }, () => []), most = got.map(() => 0), spells = got.map(() => 0);
  for (let i = 0; i < q.samples; i++) {
    const logs = [0, 1, 2, 3].filter((s) => s !== seat).map((s, k) => {
      const log: Spent[] = [];
      sit(mates.get(weighted(rnd, pod.from[k]!).name)!, TURNS, rnd, wants, q.hold, log);
      return { s, log };
    });
    for (let t = 1; t < TURNS; t++) {
      let n = 0;
      for (const { s, log } of logs) {
        const { spells: all, creatures, spare } = log[(s > seat ? t : t + 1) - 1]!, on = feed.creatures ? all : all - creatures;
        n += Math.max(0, on - Math.floor(spare / feed.tax));
        most[t]! += on / q.samples; spells[t]! += all / q.samples;
      }
      got[t]!.push(n);
    }
  }
  for (const g of got) g.sort((a, b) => a - b);
  return { cases: got.map((g) => (g.length ? Array.from({ length: CASES }, (_, i) => g[Math.floor(((i + 0.5) / CASES) * g.length)]!) : [])), mean: got.map((g) => (g.length ? g.reduce((a, b) => a + b, 0) / g.length : 0)), most, spells };
}

export interface Pod { name: string; /** The lists each of the three opponents is drawn from. */ from: Field[][] }

export interface Dealt {
  /** By pod and seat. */
  entries: Tables['entries'];
  /** For each pod and seat: how often an opponent has a creature by my turn two, the fullest opposing hand then, how many answers there are to the first key spell (on average, and the share of tables with none, one, two, three or more), and how often each of them is at the table (if it is the third spell of the turn: Mindbreak Trap is free then). */
  facts: { pod: string; seat: number; creature: number; hand: number; answers: number; spread: number[]; met: Record<string, number>; /** On my first turn and my second: how often their lands could make each colour (WUBRG). */ lands: [number[], number[]] }[];
}

/**
 * The tables the solver plays against: one for each pod, from one seat. `goals`: the key spells by number; `protections` and
 * `board` (those that lie on the battlefield: 'free' counters what nobody paid for, 'tax' makes every spell cost three more).
 */
export function seated(pods: readonly Pod[], seat: number, mates: ReadonlyMap<string, Seatmate>, prepared: Prepared, goals: readonly (string | undefined)[], protections: readonly string[], board: Readonly<Record<string, 'free' | 'tax'>>, q: { samples: number; hold: number; seed: string; /** The key spells' mana values. */ mv?: Readonly<Record<string, number>>; /** Up to which turn of mine (2). */ turns?: number; /** What beats a Mental Misstep: it is then an answer to a one-mana spell on the way as well (MISSTEP in solver.c). */ step?: readonly string[] }): Dealt {
  const wants = new Set(Object.values(prepared.answers).flatMap((a) => Object.keys(a)));
  const entries: Tables['entries'] = [];
  const facts: Dealt['facts'] = [];
  pods.forEach((pod, table) => {
    const rnd = dice(`${q.seed} ${pod.name} ${seat}`);
    const sums = { creature: 0, hand: 0, answers: 0 }, spread = [0, 0, 0, 0], met: Record<string, number> = {}, lands: [number[], number[]] = [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0]];
    for (let turn = 1; turn <= (q.turns ?? 2); turn++) {
      const lists = new Map<string, number[][]>();
      for (let i = 0; i < q.samples; i++) {
        const others = [0, 1, 2, 3].filter((s) => s !== seat);
        const at = others.map((s, k) => sit(mates.get(weighted(rnd, pod.from[k]!).name)!, s < seat ? turn : turn - 1, rnd, wants, q.hold));
        const made = at.flatMap((p) => p.board).reduce((m, c) => (c.land && c.sheet.kind === 'land' ? m | c.sheet.mask : m), 0);
        lands[turn - 1]?.forEach((n, c, all) => (all[c] = n + (made >> c & 1) / q.samples));
        if (turn === 2) { sums.creature += Number(at.some((p) => p.creature)); sums.hand += Math.max(...at.map((p) => p.hand.length)); }
        goals.forEach((goal, g) => {
          if (!goal || !prepared.answers[goal]) return;
          for (const storm of [0, 1] as const) {
            const all = at.flatMap((p) => answersOf(p, goal, storm === 1, prepared, q.mv?.[goal] ?? 4)).slice(0, 14);
            if (turn === 2 && storm === 0 && goal === goals.find((x) => x)) { sums.answers += all.length; spread[Math.min(3, all.length)]! += 1 / q.samples; }
            if (turn === 2 && storm === 1 && goal === goals.find((x) => x)) for (const n of new Set(all.map((a) => a.name))) met[n] = (met[n] ?? 0) + 1 / q.samples;
            const masks = all.map((a) => protections.reduce((m, p, j) => (a.beaten.includes(p) || (a.spell && board[p] === 'free' && a.free) || (a.spell && board[p] === 'tax' && a.spare < 3) ? m | (1 << j) : m), 0));
            if (q.step && !prepared.answers[goal]['Mental Misstep'] && at.some((p) => p.hand.some((c) => c.name === 'Mental Misstep')) && rnd() < STEPPED) masks.push(protections.reduce((m, p, j) => (q.step!.includes(p) || board[p] === 'free' || (board[p] === 'tax' && !at.some((o) => o.hand.some((c) => c.name === 'Mental Misstep') && o.open.reduce((n, s) => n + s.n, 0) >= 3)) ? m | (1 << j) : m), 1 << 31));
            const key = `${g} ${storm}`;
            (lists.get(key) ?? lists.set(key, []).get(key)!).push(masks);
          }
        });
      }
      for (const [key, answers] of lists) { const [g, storm] = key.split(' ').map(Number) as [number, 0 | 1]; entries.push({ table, goal: g, turn, storm, live: 1, answers }); }
    }
    facts.push({ pod: pod.name, seat, creature: sums.creature / q.samples, hand: sums.hand / q.samples, answers: sums.answers / q.samples, spread, met: Object.fromEntries(Object.entries(met).sort((a, b) => b[1] - a[1])), lands });
  });
  return { entries, facts };
}

/** For each turn of mine, tables followed for a turn more: what they answer a spell with, and what they have for the next one a turn later, when the first answers are gone. Each answer is the protections that beat it. */
export type Follow = { then: number[]; next: number[] }[][];
export function followed(pod: Pod, seat: number, mates: ReadonlyMap<string, Seatmate>, prepared: Prepared, goal: string, protections: readonly string[], q: { samples: number; hold: number; seed: string; mv: number; turns: number }): Follow {
  const wants = new Set(Object.values(prepared.answers).flatMap((a) => Object.keys(a))), rnd = dice(`${q.seed} ${pod.name} ${seat} followed`);
  const mask = (a: Answer): number => protections.reduce((m, p, j) => (a.beaten.includes(p) ? m | (1 << j) : m), 0);
  return Array.from({ length: q.turns + 1 }, (_, turn) => (turn ? Array.from({ length: q.samples }, (_x, i) => {
    // The same three players, the same cards in the same order: once up to my turn, once for a turn more.
    const who = [0, 1, 2, 3].filter((s) => s !== seat).map((s, k) => ({ s, mate: mates.get(weighted(rnd, pod.from[k]!).name)!, as: `${q.seed} ${pod.name} ${seat} ${turn} ${i} ${s}` }));
    const at = (more: number): Answer[][] => who.map((w) => answersOf(sit(w.mate, (w.s < seat ? turn : turn - 1) + more, dice(w.as), wants, q.hold), goal, true, prepared, q.mv));
    const then = at(0), next = at(1).map((all, k) => { const gone = then[k]!.map((a) => a.name); return all.filter((a) => { const j = gone.indexOf(a.name); if (j >= 0) gone.splice(j, 1); return j < 0; }); });
    return { then: then.flat().slice(0, 14).map(mask), next: next.flat().slice(0, 14).map(mask) };
  }) : []));
}

/**
 * The pods, from what the lists are made of rather than from what they are called: turbo are the six with the most fast mana,
 * disruption the five others with the most answers to this plan, midrange the rest; each as often as it is played.
 */
export function podsOf(field: readonly Field[], mates: ReadonlyMap<string, Seatmate>, keys: readonly string[], mine: Field): { pods: Pod[]; kinds: Record<string, 'turbo' | 'disruption' | 'midrange'> } {
  const rows = field.map((d) => ({ d, p: mates.get(d.name)!.profile(keys) }));
  const turbo = [...rows].sort((a, b) => b.p.fast - a.p.fast).slice(0, 6).map((x) => x.d);
  const disruption = rows.filter((x) => !turbo.includes(x.d)).sort((a, b) => b.p.answers + b.p.hate - a.p.answers - a.p.hate).slice(0, 5).map((x) => x.d);
  const midrange = field.filter((d) => !turbo.includes(d) && !disruption.includes(d));
  const three = (x: Field[]): Field[][] => [x, x, x];
  return {
    pods: [
      { name: 'field', from: three([...field]) }, { name: 'turbo', from: three(turbo) }, { name: 'midrange', from: three(midrange) }, { name: 'disruption', from: three(disruption) },
      { name: 'balanced', from: [turbo, midrange, disruption] }, { name: 'mirror', from: three([mine]) },
    ],
    kinds: Object.fromEntries([...turbo.map((d) => [d.name, 'turbo'] as const), ...disruption.map((d) => [d.name, 'disruption'] as const), ...midrange.map((d) => [d.name, 'midrange'] as const)]),
  };
}

/** One of the lists, as often as they are played. */
export function weighted(rnd: Dice, from: readonly Field[]): Field {
  let x = rnd() * from.reduce((n, d) => n + d.entries, 0);
  for (const d of from) if ((x -= d.entries) < 0) return d;
  return from[from.length - 1]!;
}

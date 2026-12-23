import { dice, shuffled } from './dice.js';
import type { PodResult } from './pod.js';

/**
 * How well agents play Commander, four at a table.
 *
 * Who wins a game of cEDH is decided by the deck, the seat and the cards drawn as much as by the player, so each of them is
 * held still while the players change places. A *round* is four games from one deal — the same four decks in the same
 * seats, the same shuffles — in which each of four players has each of the decks once. Whatever a deal is worth, all four
 * have had it. Decks and seats go round over the rounds, so that each deck sits in each seat.
 */

export interface PodSpec {
  game: string;
  round: number;
  seed: string;
  /** In turn order: the first seat plays first. */
  seats: { deck: string; agent: string }[];
}

export interface ScheduleOptions {
  agents: string[];
  decks: string[];
  rounds: number;
  seed: string;
  /** Who sits in where there are fewer than four agents. */
  fill?: string;
}

export function schedule({ agents, decks, rounds, seed, fill = 'develop' }: ScheduleOptions): PodSpec[] {
  if (decks.length < 4) throw new Error('A round takes four decks.');
  const rnd = dice(`schedule ${seed}`);
  const out: PodSpec[] = [];
  let order: string[] = [];
  let line: number[] = [];
  for (let round = 0; round < rounds; round++) {
    // Each deck once before any deck twice; each time the whole pool has been through, it sits one seat further on.
    if (order.length < 4) {
      const next = shuffled(rnd, decks);
      order = [...order, ...next.filter((d) => !order.includes(d)), ...next.filter((d) => order.includes(d))];
    }
    const table = order.splice(0, 4);
    // Agents likewise: four at a time, each as often as the others. (By their place in the list: one named twice sits twice.)
    const chosen: number[] = [];
    while (chosen.length < Math.min(4, agents.length)) {
      const i = line.findIndex((a) => !chosen.includes(a));
      if (i < 0) line.push(...shuffled(rnd, agents.map((_, k) => k)));
      else chosen.push(...line.splice(i, 1));
    }
    const four = chosen.map((k) => agents[k]!);
    while (four.length < 4) four.push(fill);
    for (let turn = 0; turn < 4; turn++) {
      out.push({ game: `r${round + 1}g${turn + 1}`, round, seed: `${seed}/${round}`, seats: table.map((deck, i) => ({ deck, agent: four[(i + turn) % 4]! })) });
    }
  }
  return out;
}

/** A finished game with who sat where. */
export interface PodRecord extends PodResult {
  spec: PodSpec;
}

/** One thing's effect on winning, on the Elo scale (400 points: ten times the chance to win against one other). */
export interface Rated {
  name: string;
  games: number;
  wins: number;
  draws: number;
  /** Wins as a share of its games, and the range the true value is in with 95% confidence (resampling rounds). */
  winRate: number;
  low: number;
  high: number;
  rating: number;
  ratingLow: number;
  ratingHigh: number;
}

interface Row {
  round: number;
  winner: number;
  /** For each seat, the columns that are 1 for whoever sits there. */
  seats: number[][];
}

/**
 * Who wins, explained by the player, the deck and the seat at once: the chance that a seat wins is its strength over the
 * table's, its strength being the product of the three. (Fitted by maximum likelihood with a slight pull to the middle, so
 * that who has never won isn't infinitely bad. Drawn games say nothing about who is stronger, and aren't used here.)
 */
function fit(rows: readonly Row[], columns: number, from?: Float64Array, pull = 0.5): Float64Array {
  const w = from ? Float64Array.from(from) : new Float64Array(columns);
  const grad = new Float64Array(columns);
  const curve = new Float64Array(columns);
  const s = new Float64Array(4);
  for (let step = 0; step < 300; step++) {
    for (let c = 0; c < columns; c++) {
      grad[c] = -pull * w[c]!;
      curve[c] = pull;
    }
    for (const r of rows) {
      let total = 0;
      for (let i = 0; i < 4; i++) {
        const [x, y, z] = r.seats[i]!;
        total += s[i] = Math.exp(w[x!]! + w[y!]! + w[z!]!);
      }
      for (let i = 0; i < 4; i++) {
        const p = s[i]! / total;
        const g = (i === r.winner ? 1 : 0) - p;
        const v = p * (1 - p);
        for (const c of r.seats[i]!) {
          grad[c] = grad[c]! + g;
          curve[c] = curve[c]! + v;
        }
      }
    }
    let moved = 0;
    for (let c = 0; c < columns; c++) {
      const d = (0.5 * grad[c]!) / curve[c]!;
      w[c] = w[c]! + d;
      moved = Math.max(moved, Math.abs(d));
    }
    if (moved < 1e-4) break;
  }
  return w;
}

export interface Standings {
  games: number;
  draws: number;
  /** Games that never came to an end by the rules (a turn limit, a stall), of the draws. */
  unfinished: number;
  agents: (Rated & { points: number; refusedPer1000: number; defaulted: number; secondsPerDecision: number })[];
  decks: Rated[];
  seats: Rated[];
  /** The average turn a game ended on, and the average turn it was won on. */
  turns: number;
  winTurn: number | null;
}

export function standings(records: readonly PodRecord[], samples = 400): Standings {
  const agents = [...new Set(records.flatMap((r) => r.spec.seats.map((s) => s.agent)))].sort();
  const decks = [...new Set(records.flatMap((r) => r.spec.seats.map((s) => s.deck)))].sort();
  const seatNames = ['1st', '2nd', '3rd', '4th'];
  const col = new Map<string, number>();
  for (const a of agents) col.set(`a ${a}`, col.size);
  for (const d of decks) col.set(`d ${d}`, col.size);
  seatNames.forEach((s) => col.set(`s ${s}`, col.size));
  const winnerOf = (r: PodRecord) => r.seats.findIndex((s) => s.won);
  const rows: Row[] = records.flatMap((r) => (winnerOf(r) < 0 ? [] : [{ round: r.spec.round, winner: winnerOf(r), seats: r.spec.seats.map((s, i) => [col.get(`a ${s.agent}`)!, col.get(`d ${s.deck}`)!, col.get(`s ${seatNames[i]}`)!]) }]));
  // (The samples start from the whole's answer: theirs isn't far from it.)
  let start: Float64Array | undefined;
  const ratings = (sample: readonly Row[]): Float64Array => {
    const w = fit(sample, col.size, start);
    start ??= Float64Array.from(w);
    // Each kind around its own middle.
    const mid = (prefix: string): void => {
      const cs = [...col].filter(([k]) => k.startsWith(prefix)).map(([, c]) => c);
      const mean = cs.reduce((n, c) => n + w[c]!, 0) / Math.max(1, cs.length);
      for (const c of cs) w[c] = ((w[c]! - mean) * 400) / Math.LN10;
    };
    mid('a ');
    mid('d ');
    mid('s ');
    return w;
  };
  const point = ratings(rows);

  // The same worked out for rounds drawn again with replacement: what chance alone does to it. (Whole rounds: their four
  // games share a deal, and aren't four separate pieces of evidence.)
  const byRound = new Map<number, PodRecord[]>();
  for (const r of records) byRound.set(r.spec.round, [...(byRound.get(r.spec.round) ?? []), r]);
  const rounds = [...byRound.keys()];
  const rowsOf = new Map(rounds.map((k) => [k, rows.filter((r) => r.round === k)]));
  const rnd = dice('standings');
  const drawnRatings: Float64Array[] = [];
  const drawnRates: Map<string, number>[] = [];
  const tally = (list: readonly PodRecord[]): Map<string, { games: number; wins: number; draws: number }> => {
    const t = new Map<string, { games: number; wins: number; draws: number }>();
    for (const r of list) {
      const w = winnerOf(r);
      r.spec.seats.forEach((s, i) => {
        for (const k of [`a ${s.agent}`, `d ${s.deck}`, `s ${seatNames[i]}`]) {
          const e = t.get(k) ?? { games: 0, wins: 0, draws: 0 };
          e.games++;
          if (w === i) e.wins++;
          if (w < 0) e.draws++;
          t.set(k, e);
        }
      });
    }
    return t;
  };
  for (let n = 0; n < samples && rounds.length > 1; n++) {
    const drawn = rounds.map(() => rounds[Math.floor(rnd() * rounds.length)]!);
    drawnRates.push(new Map([...tally(drawn.flatMap((k) => byRound.get(k)!))].map(([k, e]) => [k, e.wins / e.games])));
    if (n < 100) drawnRatings.push(ratings(drawn.flatMap((k) => rowsOf.get(k)!)));
  }
  const range = (xs: number[], at: number): [number, number] => {
    if (!xs.length) return [at, at];
    const s = [...xs].sort((a, b) => a - b);
    return [s[Math.floor(0.025 * (s.length - 1))]!, s[Math.ceil(0.975 * (s.length - 1))]!];
  };
  const whole = tally(records);
  const rated = (prefix: string, name: string): Rated => {
    const k = `${prefix} ${name}`;
    const e = whole.get(k) ?? { games: 0, wins: 0, draws: 0 };
    const winRate = e.games ? e.wins / e.games : 0;
    const [low, high] = range(drawnRates.flatMap((m) => m.get(k) ?? []), winRate);
    const c = col.get(k)!;
    const [ratingLow, ratingHigh] = range(drawnRatings.map((w) => w[c]!), point[c]!);
    return { name, ...e, winRate, low, high, rating: Math.round(point[c]!), ratingLow: Math.round(ratingLow), ratingHigh: Math.round(ratingHigh) };
  };
  const byRating = (a: Rated, b: Rated): number => b.rating - a.rating || b.winRate - a.winRate;
  const won = records.filter((r) => winnerOf(r) >= 0);
  const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  return {
    games: records.length,
    draws: records.length - won.length,
    unfinished: records.filter((r) => r.result.by !== 'rules').length,
    agents: agents
      .map((name) => {
        const mine = records.flatMap((r) => r.spec.seats.flatMap((s, i) => (s.agent === name ? [r.seats[i]!] : [])));
        const sum = (f: (s: (typeof mine)[number]) => number): number => mine.reduce((n, s) => n + f(s), 0);
        const r = rated('a', name);
        return {
          ...r,
          // As cEDH tournaments count: five for a win, one for a draw.
          points: r.games ? (5 * r.wins + r.draws) / r.games : 0,
          refusedPer1000: (1000 * sum((s) => s.refused)) / Math.max(1, sum((s) => s.decisions)),
          defaulted: sum((s) => s.defaulted),
          secondsPerDecision: sum((s) => s.ms) / 1000 / Math.max(1, sum((s) => s.decisions)),
        };
      })
      .sort(byRating),
    decks: decks.map((d) => rated('d', d)).sort(byRating),
    seats: seatNames.map((s) => rated('s', s)),
    turns: mean(records.map((r) => r.turns)),
    winTurn: won.length ? mean(won.map((r) => r.turns)) : null,
  };
}

/** The standings as text, for a terminal or a README. */
export function standingsText(s: Standings): string {
  const pct = (x: number): string => `${(100 * x).toFixed(0)}%`;
  const row = (r: Rated, more = ''): string => `| ${r.name} | ${r.rating > 0 ? '+' : ''}${r.rating} (${r.ratingLow} to ${r.ratingHigh}) | ${pct(r.winRate)} (${pct(r.low)}–${pct(r.high)}) | ${r.wins} | ${r.draws} | ${r.games} |${more}`;
  const head = (what: string, more = '', bar = ''): string[] => [`| ${what} | Rating (95% range) | Win rate (95% range) | Wins | Draws | Games |${more}`, `|---|---|---|---|---|---|${bar}`];
  return [
    `${s.games} games; ${s.draws} without a winner (${s.unfinished} cut off by a limit). Games ended on turn ${s.turns.toFixed(1)} on average${s.winTurn === null ? '' : `, won games on turn ${s.winTurn.toFixed(1)}`}. At a table of four, 25% is par.`,
    '',
    ...head('Agent', ' Points a game | Refused per 1,000 | Made for it | Seconds a decision |', '---|---|---|---|'),
    ...s.agents.map((a) => row(a, ` ${a.points.toFixed(2)} | ${a.refusedPer1000.toFixed(1)} | ${a.defaulted} | ${a.secondsPerDecision.toFixed(3)} |`)),
    '',
    ...head('Deck'),
    ...s.decks.map((d) => row(d)),
    '',
    ...head('Seat'),
    ...s.seats.map((d) => row(d)),
  ].join('\n');
}

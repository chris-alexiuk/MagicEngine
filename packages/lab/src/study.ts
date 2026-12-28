import type { CardDef } from '@mtg/schema';
import type { Follow } from './pods.js';
import { FILTERS, FLAG, KINDS, PROTECT, Reader, TYPE, total, type Cost, type Feed, type Sheet } from './sheets.js';

/**
 * A question about a deck: which card is it all about, by which turn, what else would do, and against whom. Everything the
 * solver is told is made from this and the compiled cards; a new deck is a new study (studies/*.json), not new code.
 */
export interface Study {
  name: string;
  /** Where the list comes from. */
  source?: string;
  commanders: string[];
  main: string[];
  /** The card to have at work: a creature put onto the battlefield (Griselbrand), or a spell to resolve (Ad Nauseam). */
  star: string;
  /** By the end of which of your turns. */
  turns: number;
  /** Other things worth doing by then, if that doesn't come off: a card, and what it is called in the results. */
  backups?: Backup[];
  /** Which of the backups are as good as the star: with one of these, too, the game is as good as won (labels). */
  wins?: string[];
  /** A plan for a longer game (a label): a hand that has it by then with a spell to protect it is good enough to keep. */
  slow?: string;
  /** Cards no swap may take out: what wins once the star is at work. */
  keep?: string[];
  /** Cards a swap may bring in. */
  candidates?: string[];
  /** Candidates that no package takes, because they do something for the others that isn't counted here. */
  not?: string[];
  /** For the page: its title, how to speak of the star, a line under the title, what it is for whoever searches, a hand to begin with, and remarks. */
  title?: string;
  words?: { he: string; him: string; his: string };
  byline?: string;
  about?: string;
  show?: string[];
  swapNotes?: string[];
  checks?: string[];
  leaves?: string[];
  /** Lines worth telling besides those that turn on answering or bouncing one's own cards. */
  tips?: string[];
  /** Cards that are as good as a win but bring their cards only at the end step: with the most that may be kept then; cards that let one go on at once (spells as though they had flash, a turn more, a land that gives flash); cards drawn, and how many of those kept are to win with. */
  after?: { waits: Record<string, 7 | 5>; flash: string[]; extra: string[]; zone: string[]; draws: number; kit: number; off: number };
  /** Lists to be raced against opponents who go for it too (race.ts), besides the one as it is: from it or from a package of `swaps` (by its file), with these cards out and in; and cards to be raced by themselves. */
  race?: { lists: { id: string; label: string; from?: string; out?: string[]; into?: string[]; /** With the others some other way, too (WAYS). */ ways?: true }[]; cards: string[]; notes?: string[] };
}

export interface Backup {
  /** Any one of these resolving. */
  cards: string[];
  label: string;
  /** Cards come at the end of turn (Necropotence): on turn one that leads on to the star on turn two. */
  necro?: true;
}

/** What each value of a hand is about. */
export interface Objective {
  id: string;
  label: string;
  /** Names of goals: enablers of the star ("star"), or labels of backups. */
  goals: string[];
  lastTurn: number;
  /** Answers that must still be in hand for it. */
  layers: number;
  /** Which pod it is played against (pods.ts), instead of counting layers. */
  table?: number;
  weight?: number;
  /** For questions that go on past turn two: how often, each round after it, the game still goes on (nobody else has won). */
  still?: number;
}

export interface Settings {
  /** Cards in the fullest opposing hand as Jeska's Will resolves. */
  jeska: number;
  necroCards: number;
  /** How many ways a draw, Jeska's Will's three cards, a wheel, Necropotence are tried; and from how many positions a chance card. */
  samples: { draw: number; exile: number; wheel: number; necro: number; places: number };
  /** Positions looked at for each first draw of a hand before chance is tried in fewer ways, and before the search is cut short. */
  soft: number;
  budget: number;
  /** First draws the parts of a hand are compared on when some of it has to go in a mulligan. */
  picks: number;
  /** The cards kept in a mulligan: the best for each question by itself, or those for the main one. */
  onePart: boolean;
  /** Whether you may counter your own spells for what that brings (Daze, An Offer You Can't Refuse, Swan Song), bounce your own rocks (Chain of Vapor), or crack Lion's Eye Diamond while a tutor looks. */
  tricks: boolean;
  /** What was chosen by samples is looked at once more over others: a value is then the middle of the two, the first of them too high if anything, the second too low (`apart`). */
  both?: boolean;
}
export const SETTINGS: Settings = { jeska: 6, necroCards: 18, samples: { draw: 12, exile: 12, wheel: 12, necro: 4, places: 2 }, soft: 100_000, budget: 1_500_000, picks: 10, onePart: false, tricks: true };
/** For odds that are told as they are, not set against others: both numbers, and their middle. */
export const LEVEL: Settings = { ...SETTINGS, both: true };
/** The search taken further, for playing a hand out: with few samples of what is drawn, a line can look good for suiting just those. */
export const FINE: Settings = { ...SETTINGS, samples: { ...SETTINGS.samples, draw: 24, exile: 24, wheel: 24 }, soft: 400_000, budget: 6_000_000 };
/** Further still, to see how far off the count is (the job `sure`). */
export const SURE: Settings = { ...FINE, samples: { ...FINE.samples, draw: 46, exile: 46, wheel: 46, places: 3 }, soft: 4_000_000, budget: 60_000_000, both: true };
/** For games that go on: each turn is searched anew, so not as far. */
export const LONG: Settings = { ...SETTINGS, samples: { ...SETTINGS.samples, draw: 6, exile: 6, wheel: 6 }, soft: 50_000, budget: 750_000 };

/** For whole lists raced against others: thousands of games, and only what sets one list apart from another matters. */
export const LIGHT: Settings = { ...LONG, samples: { ...LONG.samples, draw: 3, exile: 3, wheel: 3, necro: 2 }, soft: 8_000, budget: 100_000 };

/** For each goal and each protection, whether it is a full answer on its own (the matrix the engine makes: pods.ts). */
export type Covers = (goal: string, protection: string) => boolean;

export interface Tables {
  /** One entry per table, goal, turn and storm (three spells or more): sampled answers of a table of opponents. */
  entries: { table: number; goal: number; turn: number; storm: 0 | 1; live: number; answers: number[][] }[];
}

/** By seat, on one's first turn and on later ones: how often opponents' lands could make each of the deck's colours (Exotic Orchard, Fellwar Stone). */
export type Lands = readonly (readonly (readonly number[])[])[];

/** What opponents' spells bring a card like Rhystic Study or Mystic Remora between one turn of yours and the next: by turn (from 1), so many cards in each of CASES cases, from few to many. */
export type Feeds = (feed: Feed) => readonly (readonly number[])[];
export const CASES = 6, TURNS = 7;

/** A game in which the others go for it too (rivals.ts): what they get through each other, script by script; which cards could stop it, how each is paid for on another's turn (WAYS), and how much one would rather keep every card. */
export interface Race { scripts: readonly (readonly (readonly { alone: number; any: number; need: number; storm: boolean; slow?: number; then?: number }[])[])[]; stops: ReadonlyMap<string, { id: number; ways: number }>; keep: (sheet: Sheet) => number }
/**
 * Wins that wait: a card that brings its cards at the end step (`study.after`). It counts for `weights` (by whether seven cards are kept
 * or five, and whether mana is over for something that lets one go on at the end step); in a race it is played out (`after` in solver.c).
 * `kit`: how many of the cards kept are to win with, `off`: how many more if the graveyard is of no use while it lies there.
 */
export interface After { roles: ReadonlyMap<string, number>; draws: number; kit: number; off: number; weights: readonly [number, number, number, number]; /** The tables a turn later (pods.ts), for a race. */ follow?: Follow }
/** What a card is for that (R_FLASH … in solver.c). */
export const ROLE = { flash: 1, extra: 2, zone: 4, seven: 8, five: 16 } as const;

/** For nothing once an opponent has cast three spells; the others as in PROTECT. (solver.c: W_STORM) */
export const STORM = 64;
const MAXRAID = 6;

/** A card that does nothing at all: what a slot is worth is measured against it. */
export const BLANK = 'nothing';
export const FIELDS = 40;
/** Goals from this number on are other plans (solver.c). */
export const BACKUP = 24;

/** What the engine showed of cards whose words weren't read (Judge.finds). */
export type Found = Record<string, { kind: 'poly' | 'reanimate' | 'show' | 'outlet' | 'entomb'; face: number }>;

/** A card's sheet: as read, or as the engine showed it. */
export function shown(reader: Reader, def: CardDef, found?: Found[string]): Sheet {
  const s = reader.read(def);
  if (!found || s.kind !== 'blank' || s.protect) return s;
  const cost = found.face ? reader.cost(def.faces[found.face]!.manaCost) : s.cost;
  const how = { poly: 'turns a creature of yours into the star', reanimate: 'brings it back from the graveyard', show: 'puts it from the hand onto the battlefield', outlet: 'discards it from the hand', entomb: 'puts it into the graveyard' }[found.kind];
  const plays = found.kind === 'entomb' ? { kind: 'tutor' as const, dest: 2, useful: true } : found.kind === 'outlet' ? { kind: 'outlet' as const } : { kind: found.kind, goal: s.name, useful: true };
  return { ...s, ...plays, cost, from: 'engine', how, tags: [found.kind === 'outlet' ? 'discard outlet' : found.kind === 'entomb' ? 'entomb' : 'enabler', ...(found.kind === 'show' || found.kind === 'poly' ? [] : ['reanimation'])] };
}

export class Model {
  readonly sheets: Sheet[];
  readonly colors: string[];
  readonly commanders: Sheet[];
  /** Goal names by number: enablers from 1, backups from BACKUP. */
  readonly goals: (string | undefined)[] = [];
  /** The cards that protect, by number. */
  readonly protections: string[] = [];
  readonly star: number;
  /** The ways there are to draw off what others cast. */
  readonly feeds: Feed[] = [];
  private readonly cls: number[];

  constructor(readonly study: Study, private readonly find: (name: string) => CardDef | undefined, readonly objectives: Objective[], readonly settings: Settings = SETTINGS, found: Found = {}) {
    const get = (n: string): CardDef => {
      const c = find(n);
      if (!c) throw new Error(`no card named ${n}`);
      return c;
    };
    const identity = [...new Set(study.commanders.flatMap((n) => get(n).colorIdentity as string[]))];
    this.colors = ['W', 'U', 'B', 'R', 'G'].filter((c) => identity.includes(c));
    if (this.colors.length > 3) throw new Error('the solver is built for three colours (NCOL in solver.c)');
    const reader = new Reader(this.colors);
    this.commanders = study.commanders.map((n) => reader.read(get(n)));
    this.sheets = study.main.map((n) => (n === BLANK ? reader.nothing() : shown(reader, get(n), found[n])));
    if (!settings.tricks) for (const s of this.sheets) s.trick = 0;
    this.star = study.main.indexOf(study.star);
    if (this.star < 0) throw new Error(`${study.star} isn't in the deck`);
    // A star that isn't put onto the battlefield but cast is its own way there.
    const lead = this.sheets[this.star]!;
    if (!(lead.types & TYPE.Creature)) Object.assign(lead, { kind: lead.types & (TYPE.Instant | TYPE.Sorcery) ? 'goalspell' : 'engine', goal: lead.name, useful: true, from: 'sheet', how: 'what this is all about', tags: [...new Set([...lead.tags, 'enabler'])] });
    for (const [i, b] of (study.backups ?? []).entries()) {
      for (const name of b.cards) {
        const s = this.sheets.find((x) => x.name === name);
        if (!s) continue;
        const spell = s.types & (TYPE.Instant | TYPE.Sorcery);
        Object.assign(s, { kind: spell ? 'goalspell' : 'engine', goal: b.label, flags: s.flags | (b.necro ? FLAG.necro : 0), useful: true, from: 'sheet', how: `another plan: ${b.label}`, tags: [...new Set([...s.tags, 'backup plan'])] });
      }
      this.goals[BACKUP + i] = b.label;
    }
    // Enablers that can be answered in the same ways are told apart by name: which answers stop which is looked up by it.
    for (const s of this.sheets) if (s.goal && !this.goals.includes(s.goal)) {
      const free = Array.from({ length: BACKUP - 1 }, (_, i) => i + 1).find((i) => !this.goals[i]);
      if (!free) throw new Error('more ways to the star than there are numbers for');
      this.goals[free] = s.goal;
    }
    for (const s of this.sheets) if (s.protect && !this.protections.includes(s.name)) this.protections.push(s.name);
    if (this.protections.length > 32) throw new Error('more than thirty-two cards that protect');
    for (const { feed } of this.sheets) if (feed && !this.feeds.some((f) => f.creatures === feed.creatures && f.tax === feed.tax)) this.feeds.push(feed);
    if (this.feeds.length > 2) throw new Error('more than two ways to draw off what others cast (NFED in solver.c)');
    // Cards that play the same are one kind of card: what is found out for one holds for the other.
    const kinds = new Map<string, number>();
    this.cls = this.sheets.map((s, i) => {
      const { name: _n, how: _h, from: _f, tags: _t, ...plays } = s;
      const key = JSON.stringify([plays, s.protect ? s.name : '', i === this.star]);
      return kinds.get(key) ?? (kinds.set(key, kinds.size), kinds.size - 1);
    });
  }

  goalNumber(name: string): number {
    return this.goals.indexOf(name);
  }

  private goalBits(o: Objective): number {
    let bits = 0;
    for (const g of o.goals) {
      if (g === 'star') for (let i = 1; i < BACKUP; i++) bits |= this.goals[i] ? 1 << i : 0;
      else if (this.goalNumber(g) > 0) bits |= 1 << this.goalNumber(g);
    }
    return bits;
  }

  /** Net mana the card could bring at best this turn: for giving up early. */
  private gain(s: Sheet): number {
    const c = total(s.cost);
    if (s.kind === 'led') return 3;
    if (s.kind === 'jeska') return Math.max(0, this.settings.jeska - c);
    if (s.kind === 'ritual') return Math.max(0, Math.max(s.n, s.n2) - c);
    if (s.kind === 'treasure') return Math.max(0, s.n - c);
    if (s.kind === 'rock') return s.flags & FLAG.tapped ? 0 : Math.max(0, s.n - c);
    if (s.kind === 'token') return 0;
    return 0;
  }

  /** The numbers the solver reads (load() in solver.c). */
  config(covers: Covers, tables: Tables = { entries: [] }, lands?: Lands, /** From each seat. */ feeds?: readonly Feeds[], race?: Race, after?: After): Int32Array {
    if (this.objectives.length > 16) throw new Error('sixteen questions at once is all the solver has room for');
    const set = this.settings;
    const out: number[] = [];
    const n = this.colors.length;
    const pips = (c: Cost) => [c.generic, ...c.pips, ...new Array<number>(3 - n).fill(0)];
    const head = new Array<number>(32).fill(0);
    // (A star that is cast needs no looking after in the library, the graveyard or the hand: for that part, there is none.)
    [this.sheets.length, this.sheets[this.star]!.types & TYPE.Creature ? this.star : this.sheets.length, this.commanders.length, Math.max(this.study.turns, ...this.objectives.map((o) => o.lastTurn)), set.jeska, 1, 0, 0, set.necroCards, 0, 0, 0, set.samples.draw, set.samples.exile, set.samples.wheel, set.samples.necro, set.samples.places, set.budget, this.objectives.length, Math.max(...this.cls) + 1, set.soft, set.picks, set.onePart ? 1 : 0, set.tricks ? 0 : 1, set.both ? 1 : 0].forEach((v, i) => (head[i] = v));
    out.push(...head);
    for (let seat = 0; seat < 4; seat++) for (const turn of [0, 1]) for (let c = 0; c < 3; c++) out.push(Math.round(1000 * (lands?.[seat]?.[turn]?.[c] ?? (turn || seat ? 1 : 0))));
    for (let seat = 0; seat < 4; seat++) for (let k = 0; k < 2; k++) { const by = this.feeds[k] && feeds?.[seat]?.(this.feeds[k]!); for (let t = 0; t < TURNS; t++) for (let i = 0; i < CASES; i++) out.push(by?.[t]?.[i] ?? 0); }
    const second = this.sheets.some((s) => s.flags & FLAG.two);
    for (let i = 0; i < 2; i++) {
      const c = this.commanders[i];
      const row = new Array<number>(8).fill(0);
      if (c) [...pips(c.cost), c.colors, i === 0 || second ? 1 : 0, c.mv, c.types === TYPE.Creature ? 1 : 0].forEach((v, k) => (row[k] = v));
      out.push(...row);
    }
    for (const o of this.objectives) out.push(this.goalBits(o), o.lastTurn, o.layers, o.table ?? -1, Math.round((o.weight ?? 1) * 1000), o.still === undefined ? 0 : Math.max(1, Math.round(1000 * o.still)));
    for (let g = 0; g < 32; g++) out.push(this.goals[g] ? this.protections.reduce((m, p, i) => (covers(this.goals[g]!, p) ? m | (1 << i) : m), 0) : 0);
    this.sheets.forEach((s, i) => {
      const row = new Array<number>(FIELDS).fill(0);
      [KINDS.indexOf(s.kind), s.types, s.colors, s.mv, ...pips(s.cost)].forEach((v, k) => (row[k] = v));
      row[10] = s.n; row[11] = s.mask; row[12] = s.n2; row[13] = s.mask2; row[14] = s.alt; row[15] = s.altMask; row[16] = s.flags;
      row[17] = s.filter; row[18] = s.dest;
      row[19] = s.protect ? this.protections.indexOf(s.name) + 1 : 0;
      row[20] = s.protect;
      pips(s.protectCost.pips.length ? s.protectCost : { generic: s.protectCost.generic, pips: new Array<number>(n).fill(0) }).forEach((v, k) => (row[21 + k] = v));
      row[27] = s.goal ? this.goalNumber(s.goal) : 0;
      row[28] = this.cls[i]!;
      row[29] = s.sub; row[30] = s.seek; row[31] = s.trick; row[32] = this.gain(s); row[33] = s.useful ? 1 : 0; row[34] = s.blue ? 1 : 0; row[36] = s.feed ? this.feeds.findIndex((f) => f.creatures === s.feed!.creatures && f.tax === s.feed!.tax) + 1 : 0;
      row[35] = this.found(s);
      const stop = race?.stops.get(s.name);
      if (stop) { row[37] = stop.id + 1; row[38] = stop.ways; }
      if (race) row[39] = Math.max(0, Math.min(255, Math.round(race.keep(s))));
      out.push(...row);
    });
    const entries: number[] = [];
    const answers: number[] = [];
    for (const e of tables.entries) {
      entries.push(e.table, e.goal, e.turn, e.storm, answers.length, e.answers.length, Math.round(e.live * 1e6));
      for (const a of e.answers) answers.push(a.length, ...a);
    }
    out.push(tables.entries.length);
    const at = out.length + entries.length + answers.length, each = 1 + 3 * MAXRAID;
    const waits = at + (race ? 1 + race.scripts.length * TURNS * each : 0), follow: number[] = [];
    if (after?.follow) { const data: number[] = []; for (let t = 0; t < TURNS; t++) { const these = after.follow[t] ?? []; follow.push(2 * TURNS + data.length, these.length); for (const f of these) data.push(f.then.length, ...f.then, f.next.length, ...f.next); } follow.push(...data); }
    const all = new Int32Array(waits + (after ? this.sheets.length + 7 + follow.length : 0));
    all.set(out); all.set(entries, out.length); all.set(answers, out.length + entries.length);
    if (race) {
      all[25] = at; all[26] = 1; all[at] = race.scripts.length;
      race.scripts.forEach((s, i) => { for (let t = 0; t < TURNS; t++) { const from = at + 1 + (i * TURNS + t) * each, these = (s[t] ?? []).slice(0, MAXRAID); all[from] = these.length; these.forEach((r, k) => all.set([r.alone | 0, r.any | 0, r.need | (r.storm ? 256 : 0) | (r.slow ?? 0) << 9 | (r.then ?? 0) << 13], from + 1 + 3 * k)); } });
    }
    if (after) { all[27] = waits; all.set([...this.sheets.map((s) => after.roles.get(s.name) ?? 0), after.draws, after.kit, after.off, ...after.weights.map((w) => Math.round(1000 * w))], waits); if (follow.length) { all[28] = waits + this.sheets.length + 7; all.set(follow, all[28]); } }
    return all;
  }

  /** Which tutors can find it (bits by FILTERS). */
  private found(s: Sheet): number {
    if (s.name === BLANK) return 1;
    const def = this.find(s.name)!;
    const f = def.faces[0]!;
    const is = [true, f.types.includes('Instant') || f.types.includes('Sorcery'), f.types.includes('Sorcery'), f.types.includes('Artifact'), f.subtypes.includes('Demon'), f.types.includes('Instant')];
    return FILTERS.reduce((m, _f, i) => (is[i] ? m | (1 << i) : m), 0);
  }
}

/** The list with one card in another's place: the same hands hold it where they held the other. */
export function swapped(study: Study, out: string, into: string): Study {
  const at = study.main.indexOf(out);
  if (at < 0) throw new Error(`${out} isn't in the deck`);
  if (into !== BLANK && study.main.includes(into)) throw new Error(`${into} is in the deck already`);
  return { ...study, main: study.main.map((n, i) => (i === at ? into : n)) };
}

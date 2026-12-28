import type { CardDef } from '@mtg/schema';
import { dice, shuffled, type Dice } from '@mtg/sim';
import { answersOf, bits, pay, Seatmate, source, weighted, type Card, type Pod, type Position, type Source } from './pods.js';
import type { Field, Prepared } from './prepare.js';
import { total, type Cost } from './sheets.js';
import { TURNS } from './study.js';

/**
 * The others go for it too. Three opponents from real lists play their turns: lands, mana, their commander, a tutor for what is
 * missing — and as soon as they have the cards and the mana for one of the plays of their deck (studies/cedh-2026.plays.json),
 * they go off, with whatever they hold to protect it. The two others at the table answer with what they have; what gets through
 * them is mine to stop, or the game is over.
 *
 * What comes out is a script for each game: between one turn of mine and the next, which attempts got through the others, which of
 * my cards would stop each of them, and how many of those it takes. A script goes on as if every one of them had been stopped,
 * since otherwise there is nothing to go on with.
 *
 * What stops which spell and what beats that is the engine's word (studies/cedh-2026.survey.json). What is assumed: they go as
 * soon as they can; the others answer an attempt with every answer they have, each with the chance `will`; nobody makes deals.
 * A Mental Misstep of mine is used on the tutor that finds a card for them as well as in the turn itself.
 */

/** One way a deck wins, or as good as: the cards it needs (one of several, where there is a choice). */
export interface Play {
  name: string;
  needs: (string | string[])[];
  /** The spell that has to resolve, for what answers it; `ability` if there is no spell: the creature has to go. */
  key: string;
  /** Only for lists with this card. */
  in?: string;
  /** Cards that the play itself pays for (Lion's Eye Diamond). */
  paid?: string[];
  /** Mana it takes besides. */
  more?: number;
  /** Artifacts and creatures make one more each (Kinnan). */
  bonus?: true;
  /** The commander has to have been there since the turn began. */
  settled?: true;
  creatures?: number;
  /** Not before this turn. */
  turn?: number;
  /** Many spells in one turn: three of them before the one that wins. */
  chain?: true;
}
export interface Finder { finds: string; /** On top of the library, for the next turn. */ top?: true; creature?: true; /** Plays what it finds, up to this mana value. */ plays?: number; more?: number; cost?: number; least?: number; most?: number }
export interface Plays { plays: Play[]; tutors: Record<string, Finder>; /** Nobody else casts anything this turn. */ hushes: string[]; /** Countered unless they pay this. */ taxes: Record<string, number>; /** Cards a turn from who lies there. */ draws: Record<string, number>; later?: Later }
/**
 * Plays that only bring cards, at the end of the turn: by card, how many are kept. With one of the `flash` cards among them and the
 * mana for it (or a land of `zone` and two mana) they win then and there; if not, next turn, with what they keep to protect it:
 * `kit` cards go to the win itself, `off` more to get rid of a Necrodominance. That win is a spell like `key`, after others.
 */
export interface Later { waits: Record<string, number>; flash: string[]; zone: string[]; draws: number; kit: number; off: number; key: string }
/** The survey of the field's key spells: protections as bits (more than 32 of them, so by arithmetic). */
export interface FieldSurvey { protections: string[]; answers: Record<string, Record<string, number>>; hate: Record<string, string[]> }

/** What stops the study's key spells and the field's, in one. */
export function withField(prepared: Prepared, survey: FieldSurvey): Prepared {
  const names = (m: number): string[] => survey.protections.filter((_, i) => Math.floor(m / 2 ** i) % 2 === 1);
  const answers = { ...prepared.answers }, hate = { ...prepared.hate };
  for (const [k, a] of Object.entries(survey.answers)) { answers[k] ??= Object.fromEntries(Object.entries(a).map(([n, m]) => [n, names(m)])); hate[k] ??= survey.hate[k] ?? []; }
  // No spell to counter: what gets rid of a creature. (What stops Polymorph and not Show and Tell, but for what sends Polymorph elsewhere.)
  const poly = answers.Polymorph ?? {}, show = answers['Show and Tell'] ?? {}, elsewhere = ['Commandeer', 'Deflecting Swat', 'Divert', 'Misdirection', 'Redirect Lightning', 'Untimely Malfunction', 'Sudden Substitution', 'Hydroelectric Specimen // Hydroelectric Laboratory'];
  answers.ability = Object.fromEntries(Object.entries(poly).filter(([n]) => !show[n] && !elsewhere.includes(n)));
  // (Firestorm for as much as it takes: the scene the engine was asked about had no cards to discard.)
  if (answers.ability['Lightning Bolt']) answers.ability.Firestorm = answers.ability['Lightning Bolt'];
  hate.ability = [];
  return { ...prepared, answers, hate };
}

/** An attempt that the others didn't stop. `alone`: cards of mine (bits) each of which would by itself; `any`: that are some use; `need`: how many of those it takes; `storm`: three spells were cast. */
export interface Raid { alone: number; any: number; need: number; storm: boolean; /** What, and whose: for the report. */ play: string; who?: string; /** Nothing is lost yet if this isn't stopped: it only lets one `then`, of the same number, happen. */ slow?: number; then?: number }
/** By the turn of mine it comes after (0: before my first). */
export type Script = Raid[][];

/** How the others' turns went, over all the scripts: by round, how often somebody tried, got through, and by play. */
export interface Tries { tried: number[]; through: number[]; plays: Record<string, [number, number]>; /** Attempts that got through and rested on a one-mana spell; had three spells or more; by one card of mine, how often it would have stopped it alone. */ ones: number; storms: number; stops: Record<string, number>; /** Of those with somebody's answer to them, how often it was protected. */ guarded: number; /** Those that only brought cards (Later), and how many of them won at once. */ later: [number, number] }

interface Attempt { play: Play; cast: Card[]; used: Card[]; left: Source[]; spells: number; /** Countering a one-mana spell of this turn would stop it. */ ones: boolean; /** So would have countering the one-mana tutor of the turn before that found a card for it. */ early: boolean }

const isA = (c: Card, what: string): boolean => what === 'any' || what.split(' or ').some((t) => c.def.faces[0]!.types.some((x) => x.toLowerCase() === t));

export class Rival {
  hand: Card[] = [];
  board: Card[] = [];
  deck: Card[] = [];
  steady: Source[] = [];
  open: Source[] = [];
  /** Turn each commander came down (0: it hasn't), and how often it was cast before. */
  since: number[];
  tax: number[];
  creatures = 0;
  private turnNow = 0;
  private spells = 0;
  /** Mana rocks for one mana cast this turn, and what they make. */
  private ones: Source[] = [];
  /** Found for one mana, a turn ago or more. */
  private readonly sought = new Set<Card>();
  readonly plays: Play[];

  constructor(readonly mate: Seatmate, private readonly book: Plays, private readonly wants: ReadonlySet<string>, private readonly rnd: Dice, private readonly hold: number) {
    const own = new Set([...mate.cards, ...mate.commanders].map((c) => c.name));
    this.plays = book.plays.filter((p) => (!p.in || own.has(p.in)) && p.needs.every((n) => [n].flat().some((x) => own.has(x))));
    this.since = mate.commanders.map(() => 0); this.tax = mate.commanders.map(() => 0);
    const makes = (h: Card[]): number => h.filter((c) => c.land || (source(c) && total(c.cost) <= 1) || c.dork).length;
    // Seven, seven again, six: kept if there is mana, and something to do with it — a tutor or a card of a play — in the first of them.
    for (let tries = 0; tries < 3; tries++) {
      this.deck = shuffled(rnd, mate.cards);
      this.hand = this.deck.splice(0, 7);
      if (tries === 2) this.hand.pop();
      const n = makes(this.hand);
      if (n >= 2 && n <= 5 && this.hand.some((c) => c.land) && (tries || this.hand.some((c) => book.tutors[c.name] || this.plays.some((p) => p.needs.flat().includes(c.name)) || c.sheet.kind === 'draw'))) break;
    }
  }

  position(): Position { return { mate: this.mate, hand: this.hand, board: this.board, open: this.open, commander: this.since.some(Boolean), creature: this.creatures > 0 }; }
  private take(c: Card): void { const i = this.hand.indexOf(c); if (i >= 0) this.hand.splice(i, 1); }

  /** Its turn: what it would go off with, or null; then the turn is played out. */
  turn(t: number): Attempt | null {
    this.turnNow = t; this.spells = 0; this.ones = [];
    const more = this.board.filter((c) => c.sheet.feed || this.book.draws[c.name]).length;
    this.hand.push(...this.deck.splice(0, 1 + more));
    this.open = this.steady.map((s) => ({ ...s }));
    const land = this.hand.filter((c) => c.land).sort((a, b) => Number(Boolean(a.sheet.flags & 1)) - Number(Boolean(b.sheet.flags & 1)) || b.sheet.n - a.sheet.n || bits(b.sheet.mask) - bits(a.sheet.mask))[0];
    if (land) { this.take(land); this.board.push(land); const s = source(land); if (s) { this.steady.push(s); if (!(land.sheet.flags & 1)) this.open.push({ ...s }); } }
    this.develop(0, false);
    const now = this.best();
    if (now) return now;
    this.develop(3, this.rnd() < this.hold);
    return this.best();
  }

  /** Casts what makes mana, then a tutor for what is missing, the commander, and the rest: up to that rank. */
  private develop(most: number, keeping: boolean): void {
    const comes: Source[] = [];
    const rank = (c: Card): number => (c.sheet.kind === 'rock' && c.sheet.n >= total(c.cost) ? 0 : c.dork || c.sheet.kind === 'rock' ? 1 : c.permanent && !c.land ? 3 : 9);
    const kept = (): Card | undefined => (keeping ? this.hand.find((c) => c.instant && this.wants.has(c.name) && !c.free.length && pay(this.open, c.cost)) : undefined);
    if (most) this.look();
    for (;;) {
      const held = kept();
      const next = [...this.hand.map((c) => ({ c, r: rank(c), k: -1 })), ...(most >= 2 ? this.mate.commanders.map((c, k) => ({ c, r: 2, k })).filter((x) => !this.since[x.k]) : [])]
        .filter((x) => x.r <= most && !x.c.instant && !(x.c.sheet.flags & 2048 && !this.hand.some((y) => y.land)) && !(x.c.sheet.flags & 1024 && !this.hand.some((y) => y !== x.c && y.colors && !y.land)) && !this.precious(x.c))
        .sort((a, b) => a.r - b.r || total(b.c.cost) - total(a.c.cost)).find((x) => { const left = pay(this.open, this.price(x.c, x.k)); return left && (!held || x.r === 0 || pay(left, held.cost)); });
      if (!next) break;
      const { c, k } = next;
      this.open = pay(this.open, this.price(c, k))!;
      if (k >= 0) { this.since[k] = this.turnNow; this.tax[k]!++; } else this.take(c);
      this.board.push(c);
      this.spells++;
      if (c.creature) this.creatures++;
      const gone = c.sheet.flags & 2048 ? this.hand.find((y) => y.land) : c.sheet.flags & 1024 ? (this.hand.find((y) => y.colors && !y.land && !this.wants.has(y.name) && !this.precious(y) && !this.book.tutors[y.name]) ?? this.hand.find((y) => y.colors && !y.land)) : undefined;
      if (gone) this.take(gone);
      const s = c.dork ?? source(c);
      if (s && c.dork) comes.push(s);
      else if (s) { this.open.push({ ...s }); if (!(c.sheet.flags & 6)) this.steady.push(s); if (c.sheet.mv === 1) this.ones.push(s); }
    }
    if (most) {
      const held = kept();
      for (;;) {
        const c = this.hand.filter((x) => x.sheet.kind === 'draw' && !this.wants.has(x.name)).sort((a, b) => total(a.cost) - total(b.cost)).find((x) => { const left = pay(this.open, x.cost); return left && (!held || pay(left, held.cost)); });
        if (!c) break;
        this.open = pay(this.open, c.cost)!; this.take(c); this.spells++;
        this.hand.push(...this.deck.splice(0, Math.max(1, c.sheet.n - c.sheet.n2)));
      }
    }
    this.steady.push(...comes);
  }
  private price(c: Card, commander: number): Cost { return commander < 0 ? c.cost : { ...c.cost, generic: c.cost.generic + 2 * this.tax[commander]! }; }
  /** A card of a play isn't cast before its time (but one that is there for good may lie there). */
  private precious(c: Card): boolean { return this.plays.some((p) => p.needs.length > 1 || p.key === c.name ? p.needs.flat().includes(c.name) && !this.mate.commanders.includes(c) : false); }

  /** What a play still needs: what is in hand and has to be cast, and what is nowhere yet. */
  private lacks(p: Play): { cast: Card[]; missing: string[][] } {
    const cast: Card[] = [], missing: string[][] = [];
    for (const n of p.needs) {
      const one = [n].flat();
      if (this.board.some((c) => one.includes(c.name) && (c.permanent || c.land))) continue;
      const c = this.hand.find((x) => one.includes(x.name) && !cast.includes(x)) ?? this.mate.commanders.find((x) => one.includes(x.name));
      if (c) cast.push(c); else missing.push(one);
    }
    return { cast, missing };
  }
  private finds(f: Finder, names: readonly string[]): Card | undefined { return this.deck.find((c) => names.includes(c.name) && isA(c, f.finds) && c.sheet.mv >= (f.least ?? 0) && c.sheet.mv <= (f.most ?? 99)); }

  /** With one card missing for a play: a tutor for it now, to go off next turn. */
  private look(): void {
    for (const p of this.plays) {
      const { missing } = this.lacks(p);
      if (missing.length !== 1) continue;
      for (const c of this.hand.filter((x) => this.book.tutors[x.name]).sort((a, b) => total(a.cost) - total(b.cost))) {
        const f = this.book.tutors[c.name]!, it = this.finds(f, missing[0]!), left = it && pay(this.open, this.asks(c, f));
        if (!it || !left || (f.creature && !this.creatures) || p.needs.flat().includes(c.name)) continue;
        this.open = left; this.take(c); this.spells++;
        this.deck.splice(this.deck.indexOf(it), 1);
        if (f.top) this.deck.unshift(it); else this.hand.push(it);
        if (c.sheet.mv === 1) this.sought.add(it);
        return;
      }
    }
  }
  private asks(c: Card, f: Finder): Cost { return f.cost !== undefined ? { generic: f.cost - 1, pips: c.cost.pips.map((_, i) => Number(i === 1)) } : { ...c.cost, generic: c.cost.generic + (f.more ?? 0) }; }

  private best(): Attempt | null {
    let best: Attempt | null = null;
    for (const p of this.plays) { const a = this.way(p); if (a && (!best || a.left.length > best.left.length)) best = a; }
    return best;
  }

  private way(p: Play): Attempt | null {
    if (p.turn && this.turnNow < p.turn) return null;
    if (p.settled && !this.since.some((t) => t && t < this.turnNow)) return null;
    if (this.creatures < (p.creatures ?? 0)) return null;
    const { cast, missing } = this.lacks(p), used: Card[] = [];
    let cost: Cost = { generic: p.more ?? 0, pips: [0, 0, 0, 0, 0] };
    const plus = (c: Cost): void => { cost = { generic: cost.generic + c.generic, pips: cost.pips.map((x, i) => x + (c.pips[i] ?? 0)) }; };
    for (const one of missing) {
      const c = this.hand.find((x) => { const f = this.book.tutors[x.name]; return f && !f.top && !used.includes(x) && !cast.includes(x) && (!f.creature || this.creatures > 0) && this.finds(f, one); });
      if (!c) return null;
      const f = this.book.tutors[c.name]!, it = this.finds(f, one)!;
      used.push(c); plus(this.asks(c, f));
      if (!(f.plays && it.sheet.mv <= f.plays)) cast.push(it);
      else cast.push({ ...it, cost: { generic: 0, pips: [0, 0, 0, 0, 0] } });
    }
    for (const c of cast) if (!p.paid?.includes(c.name)) plus(this.price(c, this.mate.commanders.indexOf(c)));
    // Kinnan's one more for each artifact or creature that makes mana.
    if (p.bonus) cost = { ...cost, generic: Math.max(0, cost.generic - this.board.filter((c) => !c.land && (c.dork || c.sheet.kind === 'rock')).length) };
    const paid = this.fund(cost, this.open, [...used, ...cast]);
    if (!paid) return null;
    const rituals = paid.used, spells = this.spells + rituals.filter((c) => !(c.sheet.flags & 16777216)).length + used.length + cast.length;
    // A one-mana spell of this turn that it can't do without: a ritual, a tutor, a card of the play, or a rock whose mana is needed.
    const rock = this.ones.some((s) => { const less = this.open.map((x) => ({ ...x })), at = less.find((x) => x.mask === s.mask && x.n >= s.n); if (!at) return true; at.n -= s.n; return !this.fund(cost, less, [...used, ...cast]); });
    const ones = rock || [...rituals, ...used, ...cast].some((c) => c.sheet.mv === 1 && !(c.sheet.flags & 16777216));
    return { play: p, cast, used: [...used, ...rituals], left: paid.left, spells, ones, early: cast.some((c) => this.sought.has(c)) };
  }

  /** The mana for it, with rituals from the hand if need be: the least of them that will do, one after the other. */
  private fund(cost: Cost, from: readonly Source[], not: readonly Card[]): { left: Source[]; used: Card[] } | null {
    let open = from.map((s) => ({ ...s }));
    const used: Card[] = [];
    for (;;) {
      const left = pay(open, cost);
      if (left) return { left, used };
      const c = this.hand.filter((x) => !used.includes(x) && !not.includes(x) && (x.sheet.kind === 'ritual' || x.sheet.kind === 'treasure' || x.sheet.kind === 'jeska') && !(x.sheet.flags & 512 && !this.creatures))
        .map((x) => ({ x, gives: x.sheet.kind === 'jeska' ? 6 : x.sheet.n, left: pay(open, x.cost) })).filter((x) => x.left && x.gives > total(x.x.cost)).sort((a, b) => a.gives - total(a.x.cost) - b.gives + total(b.x.cost))[0];
      if (!c) return null;
      used.push(c.x);
      open = [...c.left!, { n: c.gives, mask: c.x.sheet.mask }];
    }
  }

  /** What it holds to protect that, with the mana left over: by name, each once. */
  guards(a: Attempt, known: ReadonlySet<string>): Card[] {
    const out: Card[] = [];
    let hand = this.hand.filter((c) => !a.used.includes(c) && !a.cast.includes(c)), open = a.left;
    const lands = this.board.filter((c) => c.land).flatMap((c) => c.subtypes), there = this.since.some(Boolean) || a.cast.some((c) => this.mate.commanders.includes(c));
    for (const c of hand.filter((x) => known.has(x.name) || this.book.hushes.includes(x.name)).sort((x, y) => Number(y.free.some((f) => f.how !== 'pitch')) - Number(x.free.some((f) => f.how !== 'pitch')) || total(x.cost) - total(y.cost))) {
      if (!hand.includes(c)) continue;
      const done = (): void => { out.push(c); hand = hand.filter((x) => x !== c); };
      if (c.free.some((f) => !f.away && (f.how === 'nothing' || (f.how === 'commander' && there) || (f.how === 'life' && (!f.land || lands.includes(f.land)))))) { done(); continue; }
      const left = pay(open, c.cost);
      if (left && c.instant) { open = left; done(); continue; }
      const pitch = c.free.find((f) => f.how === 'pitch' && !f.away && !f.same);
      const others = pitch ? hand.filter((x) => x !== c && x.colors & pitch.color!).sort((x, y) => Number(known.has(x.name)) - Number(known.has(y.name))) : [];
      if (pitch && others.length >= pitch.cards!) { const gone = others.slice(0, pitch.cards); hand = hand.filter((x) => !gone.includes(x)); done(); }
    }
    return out;
  }

  /** The cards of a Necropotence that resolved: whether it goes on at once, and if not, what it keeps to protect each of the next tries with. */
  later(a: Attempt, spent: readonly Card[], l: Later, known: ReadonlySet<string>): { now: boolean; guards: () => string[] } {
    const five = a.cast.some((c) => l.waits[c.name] === 5), deck = this.deck.filter((c) => !a.cast.some((x) => x.name === c.name)), makes = this.steady.reduce((n, s) => n + s.n, 0), open: Source[] = [];
    // (Mana of a ritual is gone by the end step: no more is over than lands and rocks make.)
    let over = 0;
    for (const s of a.left) { const n = Math.min(s.n, makes - over); if (n > 0) { open.push({ ...s, n }); over += n; } }
    let hand = [...this.hand.filter((c) => !a.used.includes(c) && !a.cast.includes(c) && !spent.includes(c)), ...deck.splice(0, l.draws)];
    const now = hand.some((c) => l.flash.includes(c.name) && pay(open, c.cost)) || (over >= 2 && this.board.some((c) => l.zone.includes(c.name)));
    const lands = this.board.filter((c) => c.land).flatMap((c) => c.subtypes), there = this.since.some(Boolean);
    const free = (c: Card): boolean => c.free.some((f) => !f.away && (f.how === 'nothing' || (f.how === 'commander' && there) || (f.how === 'life' && (!f.land || lands.includes(f.land)))));
    const guards = (): string[] => {
      const out: string[] = [];
      let room = (five ? 5 - l.off : 7) - l.kit, mana = makes - 2 - (five ? l.off : 0);
      for (const c of hand.filter((x) => known.has(x.name) || this.book.hushes.includes(x.name)).sort((x, y) => Number(free(y)) - Number(free(x)) || total(x.cost) - total(y.cost))) {
        const pitch = c.free.find((f) => f.how === 'pitch' && !f.away && !f.same);
        if (room < 1 || out.includes(c.name)) continue;
        if (free(c)) room--;
        else if (c.instant && total(c.cost) <= mana) { room--; mana -= total(c.cost); }
        else if (pitch && room > pitch.cards! && hand.filter((x) => x !== c && x.colors & pitch.color! && !out.includes(x.name)).length >= pitch.cards!) room -= 1 + pitch.cards!;
        else continue;
        out.push(c.name);
      }
      hand = deck.splice(0, 7);
      return out;
    };
    return { now, guards };
  }

  /** It was stopped: what was cast for it is gone (a commander goes home). */
  stopped(a: Attempt, guards: readonly Card[]): void {
    for (const c of [...a.cast, ...a.used, ...guards]) this.take(c);
    a.cast.forEach((c) => { const k = this.mate.commanders.indexOf(c); if (k >= 0) { this.tax[k]!++; } else { const i = this.deck.findIndex((x) => x.name === c.name); if (i >= 0 && !this.hand.includes(c)) this.deck.splice(i, 1); } });
    if (a.play.key === 'ability') this.since.forEach((t, k) => { if (t) { this.since[k] = 0; this.creatures = Math.max(0, this.creatures - 1); const i = this.board.indexOf(this.mate.commanders[k]!); if (i >= 0) this.board.splice(i, 1); } });
    this.open = a.left;
  }
  used(names: readonly string[]): void { for (const n of names) { const c = this.hand.find((x) => x.name === n); if (c) this.take(c); } }
}

/** Whether each of these can be beaten by a guard of its own. */
export function held(answers: readonly (readonly string[])[], guards: readonly string[], hushes: readonly string[]): boolean {
  if (!answers.length) return true;
  const [first, ...rest] = [...answers].sort((a, b) => a.length - b.length);
  return guards.some((g, i) => (hushes.includes(g) || first!.includes(g)) && held(rest, guards.filter((_, j) => j !== i), hushes));
}

export interface RaidsAsked { samples: number; hold: number; /** How often somebody with an answer to an attempt uses it. */ will: number; seed: string; /** Mindbreak Trap costs nothing against anything that is a spell, however few they cast: for how much hangs on that. */ trap?: true; /** Every play wins as it resolves, those that only bring cards as well. */ asgood?: true }

const CHEAP = ["An Offer You Can't Refuse", 'Dispel', 'Divert', 'Flusterstorm', 'Mental Misstep', 'Pyroblast', 'Red Elemental Blast', 'Redirect Lightning', 'Spell Pierce', 'Stubborn Denial', 'Swan Song', 'Miscast', 'Guttural Response'];
/** Games of three such opponents from one seat of mine, up to my last turn. `ours`: my cards that could stop something, by number. */
export function raids(pod: Pod, seat: number, mates: ReadonlyMap<string, Seatmate>, prepared: Prepared, book: Plays, ours: readonly string[], q: RaidsAsked): { scripts: Script[]; tries: Tries; /** Who sat at the table of each script, in the order of their seats. */ tables: string[][] } {
  const tables: string[][] = [];
  const wants = new Set(Object.values(prepared.answers).flatMap((a) => Object.keys(a))), rnd = dice(`${q.seed} ${pod.name} ${seat} raids`), rnd2 = dice(`${q.seed} ${pod.name} ${seat} later`), slowly = q.asgood ? undefined : book.later, { hushes } = book;
  const known = new Set(Object.values(prepared.answers).flatMap((a) => Object.values(a).flat())), step = prepared.answers.Reanimate?.['Mental Misstep'] ?? prepared.answers.Curiosity?.['Mental Misstep'] ?? [];
  const tries: Tries = { tried: new Array<number>(TURNS).fill(0), through: new Array<number>(TURNS).fill(0), plays: {}, ones: 0, storms: 0, stops: {}, guarded: 0, later: [0, 0] };
  const scripts = Array.from({ length: q.samples }, (): Script => {
    const script: Script = Array.from({ length: TURNS }, () => []);
    const at = [0, 1, 2, 3].filter((s) => s !== seat).map((s, k) => ({ s, r: new Rival(mates.get(weighted(rnd, pod.from[k]!).name)!, book, wants, rnd, q.hold) }));
    tables.push(at.map((x) => x.r.mate.field.name));
    const cards: { r: Rival; id: number; guards: () => string[] }[] = [];
    let ids = 0;
    /** What of mine would stop an attempt that got through these answers with these guards. */
    const mine = (key: string, answers: readonly (readonly string[])[], names: readonly string[], pays: (n: string) => boolean, storm: boolean, play: string, a?: Attempt): Raid => {
      const t: Raid = { alone: 0, any: 0, need: Math.min(3, names.length - answers.length + 1), storm, play };
      ours.forEach((c, i) => {
        const beaten = prepared.answers[key]?.[c];
        let use = Boolean(beaten) && !pays(c), alone = use && !held([...answers, beaten!], names, hushes);
        if (c === 'Mental Misstep' && !beaten) {
          // On a one-mana spell it rests on; or on one that protects it, which leaves somebody's answer standing.
          const cheap = names.filter((n) => hushes.includes(n) || CHEAP.includes(n));
          use = Boolean(a?.early || a?.ones) || (answers.length > 0 && cheap.length > 0);
          alone = Boolean(a?.early) || (use && !held([...answers, step], names, hushes) && (Boolean(a?.ones) || !held(answers, names.filter((n) => !cheap.includes(n)), hushes)));
        }
        if (use) t.any |= 1 << i;
        if (alone) t.alone |= 1 << i;
      });
      t.any >>>= 0; t.alone >>>= 0;
      return t;
    };
    for (let round = 0; round < TURNS; round++) for (const { s, r } of [...at.filter((x) => x.s > seat), ...at.filter((x) => x.s < seat)]) {
      const turn = s > seat ? round : round + 1;
      if (!turn) continue;
      // Whoever got the cards of a Necropotence goes for it now, if that one was let through.
      for (const c of cards.filter((x) => x.r === r)) {
        const names = c.guards(), answers = at.filter((x) => x.r !== r).flatMap(({ r: o }) => answersOf(o.position(), slowly!.key, true, prepared).filter(() => rnd2() < q.will).map((x) => (x.spell ? x.beaten : [])));
        if (!held(answers, names, hushes)) continue;
        script[round]!.push({ ...mine(slowly!.key, answers, names, () => false, true, slowly!.key), then: c.id, who: r.mate.field.name });
        cards.splice(cards.indexOf(c), 1);
      }
      const a = r.turn(turn);
      if (!a) continue;
      const { key, chain, name } = a.play;
      const seen = (tries.plays[name] ??= [0, 0]);
      seen[0]++; tries.tried[round]!++;
      const left = a.left.reduce((n, x) => n + x.n, 0), storm = Boolean(chain) || a.spells >= 3, pays = (n: string): boolean => (book.taxes[n] ?? 99) <= left && !(n === 'Flusterstorm' && storm);
      const guards = r.guards(a, known), names = guards.map((c) => c.name), mv = a.cast[0]?.sheet.mv ?? 0;
      // The two others: every answer they have, if they mean to use it.
      const theirs = at.filter((x) => x.r !== r).flatMap(({ r: o }) => { const all = answersOf(o.position(), key, storm, prepared, mv).filter((x) => !pays(x.name) && rnd() < q.will); return all.map((x) => ({ o, x })); });
      // (What lies in the way isn't gone around by a guard.)
      const answers = theirs.map(({ x }) => (x.spell ? x.beaten : []));
      if (a.ones) for (const { r: o } of at.filter((x) => x.r !== r)) if (o.hand.some((c) => c.name === 'Mental Misstep') && !prepared.answers[key]?.['Mental Misstep'] && rnd() < q.will) { answers.push(step); theirs.push({ o, x: { name: 'Mental Misstep', beaten: step, spell: true, free: true, spare: 0 } }); }
      const through = held(answers, names, hushes);
      if (through) {
        seen[1]++; tries.through[round]!++;
        if (a.ones) tries.ones++;
        if (answers.length) tries.guarded++;
        const cast = a.spells + answers.length, late = Boolean(chain) || cast >= 3 || Boolean(q.trap);
        if (late) tries.storms++;
        const t: Raid = { ...mine(key, answers, names, pays, late, name, a), who: r.mate.field.name };
        ours.forEach((c, i) => { if (t.alone >>> i & 1) tries.stops[c] = (tries.stops[c] ?? 0) + 1; });
        if (slowly && a.cast.some((c) => slowly.waits[c.name])) {
          const l = r.later(a, guards.slice(0, answers.length), slowly, known);
          tries.later[0]++;
          if (l.now || ids >= 15) tries.later[1]++; else { t.slow = ++ids; cards.push({ r, id: ids, guards: l.guards }); }
        }
        script[round]!.push(t);
      }
      for (const o of new Set(theirs.map((x) => x.o))) o.used(theirs.filter((x) => x.o === o).map((x) => x.x.name));
      r.stopped(a, guards.slice(0, through ? names.length : answers.length));
    }
    return script;
  });
  const n = q.samples;
  return { scripts, tables, tries: { ...tries, tried: tries.tried.map((x) => x / n), through: tries.through.map((x) => x / n) } };
}

/** For the field file's decks and for a study's own list. */
export const matesOf = (field: readonly Field[], find: (n: string) => CardDef | undefined, prepared: Prepared): Map<string, Seatmate> => new Map(field.map((d) => [d.name, new Seatmate(d, find, prepared)]));

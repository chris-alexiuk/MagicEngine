import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import type { CardDef } from '@mtg/schema';
import { fed, followed, podsOf, seated, shares, Seatmate, type Dealt, type Fed, type Follow, type Pod } from './pods.js';
import { unpack, type Field, type Packed, type Prepared } from './prepare.js';
import { raids, withField, type FieldSurvey, type Plays, type Script, type Tries } from './rivals.js';
import { PROTECT, type Feed, type Sheet } from './sheets.js';
import { BACKUP, Model, ROLE, SETTINGS, STORM, type After, type Objective, type Race, type Settings, type Study, TURNS } from './study.js';

/** Opponents who go for it too: how often somebody with an answer to an attempt uses it (1), and how many games of it. */
export interface RaceAsked { will?: number; samples?: number; /** Mindbreak Trap always for nothing. */ trap?: true; /** What a win that waits comes to on average (study.after): by default all it could; `null`: such a card is won with as it resolves. */ waits?: readonly [number, number, number, number] | null; /** How many cards more it takes to win without a graveyard. */ off?: number }

/** Everything a run needs, from the files of a study: the list, what the engine said about it, and who might sit across. */
export class Setup {
  readonly study: Study;
  readonly prepared: Prepared;
  readonly field: Field[];
  readonly mates: Map<string, Seatmate>;
  readonly pods: Pod[];
  readonly kinds: Record<string, string>;
  /** Every card in the list and among the candidates, for what doesn't depend on the list: goals, protections, tables. */
  readonly all: Model;
  /** Where the opponents that were dealt are kept for the next time (Runs sets it). A file's name says what they were dealt from, so other cards or answers are dealt anew. */
  store?: string;
  private readonly tables = new Map<string, Dealt>();
  private readonly draws = new Map<string, Fed>();
  private share?: Record<string, Record<string, number>>;
  private known?: { book: Plays; prepared: Prepared; stops: Map<string, { id: number; ways: number }> };
  private readonly raced = new Map<string, { scripts: Script[]; tries: Tries }>();

  /** `without`: a card that answers nothing here, for how much it matters that it does. */
  constructor(private readonly dir: string, private readonly name: string, private readonly fieldFile: string, readonly find: (n: string) => CardDef | undefined, readonly samples = 1500, readonly hold = 0.5, without?: string) {
    this.study = JSON.parse(readFileSync(`${dir}/${name}.json`, 'utf8')) as Study;
    this.prepared = unpack(JSON.parse(readFileSync(`${dir}/${name}.survey.json`, 'utf8')) as Packed);
    if (without) {
      for (const a of Object.values(this.prepared.answers)) delete a[without];
      for (const [k, h] of Object.entries(this.prepared.hate)) this.prepared.hate[k] = h.filter((c) => c !== without);
    }
    this.field = (JSON.parse(readFileSync(fieldFile, 'utf8')) as { decks: Field[] }).decks;
    const mine: Field = { name: 'this list', commanders: this.study.commanders, main: Object.fromEntries(this.study.main.map((n) => [n, 1])), entries: 1 };
    this.mates = new Map([...this.field, mine].map((d) => [d.name, new Seatmate(d, find, this.prepared)]));
    const keys = Object.keys(this.prepared.answers).filter((k) => this.study.main.includes(k) && this.prepared.hate[k]);
    ({ pods: this.pods, kinds: this.kinds } = podsOf(this.field, this.mates, keys, mine));
    this.all = new Model({ ...this.study, main: [...new Set([...this.study.main, ...(this.study.candidates ?? [])])] }, find, [], SETTINGS, this.prepared.found);
  }

  /** The same tables, dealt the same, if nobody could answer with this card, or if they left mana open more or less often. */
  but(q: { without?: string; hold?: number }): Setup { return new Setup(this.dir, this.name, this.fieldFile, this.find, this.samples, q.hold ?? this.hold, q.without); }

  private board(sheets: readonly Sheet[]): Record<string, 'free' | 'tax'> {
    return Object.fromEntries(sheets.filter((s) => s.protect & PROTECT.board).map((s) => [s.name, s.flags & 65536 ? 'free' : 'tax']));
  }

  /** What a Rhystic Study or a Mystic Remora draws at a table of that pod, from one seat. */
  fed(pod: string, seat: number, feed: Feed): Fed {
    const key = `${pod} ${seat} ${feed.creatures} ${feed.tax}`;
    if (!this.draws.has(key)) this.draws.set(key, fed(this.pods.find((p) => p.name === pod)!, seat, this.mates, this.prepared, feed, { samples: this.samples, hold: this.hold, seed: this.study.name }));
    return this.draws.get(key)!;
  }

  private dealtFrom?: string;
  private stored<T>(name: string, deal: () => T): T {
    if (!this.store) return deal();
    this.dealtFrom ??= createHash('sha1').update(JSON.stringify([this.prepared, this.field, this.study.main, this.all.goals, this.all.protections, this.all.sheets, this.rivals.book, this.samples, this.hold, this.study.name])).digest('hex').slice(0, 10);
    const file = `${this.store}/${name.replace(/[^\w.-]+/g, '_')}-${this.dealtFrom}.json`;
    if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as T;
    const d = deal();
    mkdirSync(this.store, { recursive: true });
    writeFileSync(`${file}.${process.pid}`, JSON.stringify(d)); renameSync(`${file}.${process.pid}`, file);
    return d;
  }

  /** The tables from one seat, by the names of goals and protections of `all`; `turns`: up to which turn of mine. */
  /** `ones`: with the Mental Missteps they have for a one-mana spell on the way. */
  seat(seat: number, turns = 2, ones = false): Dealt {
    const key = `${seat} ${turns} ${ones}`;
    const known = this.tables.get(key);
    if (known) return known;
    const mv = Object.fromEntries(this.all.sheets.map((s) => [s.name, s.mv]));
    const d = this.stored(`seat ${key}`, () => seated(this.pods, seat, this.mates, this.prepared, this.all.goals, this.all.protections, this.board(this.all.sheets), { samples: this.samples, hold: this.hold, seed: this.study.name, mv, turns, ...(ones ? { step: this.prepared.answers.Reanimate?.['Mental Misstep'] ?? [] } : {}) }));
    this.tables.set(key, d);
    return d;
  }

  /** The field's own ways to win (studies/FIELD.plays.json), what stops them, and which cards of the study's could, on another's turn. */
  get rivals(): { book: Plays; prepared: Prepared; stops: Map<string, { id: number; ways: number }> } {
    if (this.known) return this.known;
    const at = `${this.dir}/${basename(this.fieldFile, '.json')}`, read = <T>(what: string): T => JSON.parse(readFileSync(`${at}.${what}.json`, 'utf8')) as T;
    const book = read<Plays>('plays'), prepared = withField(this.prepared, read<FieldSurvey>('survey')), keys = [...new Set(book.plays.map((p) => p.key))];
    const all = [...new Set([...this.study.main, ...(this.study.candidates ?? [])])].filter((n) => n === 'Mental Misstep' || keys.some((k) => prepared.answers[k]?.[n]));
    const stops = new Map<string, { id: number; ways: number }>();
    for (const c of new Seatmate({ name: '', commanders: this.study.commanders, main: Object.fromEntries(all.map((n) => [n, 1])), entries: 1 }, this.find, prepared).cards) {
      // (Pact of Negation on another's turn is a lost game a turn later.)
      if (/you lose the game/.test(c.def.faces[0]!.oracle)) continue;
      let ways: number = PROTECT.mana;
      for (const f of c.free) ways |= f.how === 'commander' ? PROTECT.commander : f.how === 'storm' ? STORM : f.how === 'pitch' ? (f.same ? 0 : f.cards === 2 ? PROTECT.pitch2 : PROTECT.pitch1) : f.land ? PROTECT.island : PROTECT.free;
      stops.set(c.name, { id: stops.size, ways });
    }
    if (stops.size > 32) throw new Error('more than thirty-two cards that stop others');
    return (this.known = { book, prepared, stops });
  }
  /** The games of a pod in which the others go for it too, from one seat. */
  race(pod: string, seat: number, q: RaceAsked = {}): { scripts: Script[]; tries: Tries } {
    const { will = 1, samples = 4000, trap, waits } = q, key = `${pod} ${seat} ${will} ${samples} ${trap} ${waits === null}`, known = this.raced.get(key);
    if (known) return known;
    const { book, prepared, stops } = this.rivals, r = this.stored(`race ${key}`, () => raids(this.pods.find((p) => p.name === pod)!, seat, this.mates, prepared, book, [...stops.keys()], { samples, hold: this.hold, will, seed: this.study.name, ...(trap ? { trap } : {}), ...(waits === null ? { asgood: true as const } : {}) }));
    this.raced.set(key, r);
    return r;
  }
  /** The study's wins that wait, for the solver. */
  private after(q?: RaceAsked, follow?: Follow): After | undefined {
    const a = this.study.after;
    if (!a || !q || q.waits === null) return undefined;
    const roles = new Map<string, number>(Object.entries(a.waits).map(([n, k]) => [n, k === 7 ? ROLE.seven : ROLE.five]));
    for (const [as, names] of [[ROLE.flash, a.flash], [ROLE.extra, a.extra], [ROLE.zone, a.zone]] as const) for (const n of names) roles.set(n, as);
    return { roles, draws: a.draws, kit: a.kit, off: q.off ?? a.off, weights: q.waits ?? [1, 1, 1, 1], ...(follow ? { follow } : {}) };
  }
  private readonly follows = new Map<string, Follow>();
  /** Tables followed for a turn after a win that waits, by this list's protections. */
  private followed(pod: string, seat: number, protections: readonly string[]): Follow | undefined {
    const goal = Object.keys(this.study.after?.waits ?? {})[0];
    if (!goal) return undefined;
    const key = `${pod} ${seat} ${protections.join()}`, known = this.follows.get(key);
    if (known) return known;
    const f = followed(this.pods.find((p) => p.name === pod)!, seat, this.mates, this.prepared, goal, protections, { samples: 400, hold: this.hold, seed: this.study.name, mv: this.find(goal)?.cmc ?? 3, turns: TURNS - 1 });
    this.follows.set(key, f);
    return f;
  }
  /** How much one would rather keep a card than spend it on another's turn: what does nothing first, then answers by how good they are on a turn of one's own, then what the plan is made of. */
  private readonly keep = (s: Sheet): number => {
    if (s.protect) return 40 + 60 * this.beats(s.name) * (s.protect & ~PROTECT.mana ? 1 : 0.6);
    return s.useful || s.kind === 'tutor' ? 120 : s.kind === 'blank' ? 5 : 30;
  };

  /** Whether a protection is a layer against answers to that key spell: good against half of what the field has. */
  readonly covers = (goal: string, protection: string): boolean => {
    this.share ??= this.sharesOf(0);
    return (this.share[this.goalLike(goal)]?.[protection] ?? 0) >= 0.5;
  };
  sharesOf(table: number): Record<string, Record<string, number>> {
    const all = [0, 1, 2, 3].map((s) => this.seat(s));
    return shares({ facts: [], entries: all.flatMap((d) => d.entries.filter((e) => e.table === table)) }, this.all.goals, this.all.protections);
  }
  /** The share of the answers met at the tables that a protection beats, over the list's ways to the star. */
  beats(protection: string): number {
    this.share ??= this.sharesOf(0);
    const ways = this.all.goals.slice(1, BACKUP).filter((g) => g && this.study.main.includes(g));
    return ways.reduce((n, g) => n + (this.share![g!]?.[protection] ?? 0), 0) / ways.length;
  }
  /** Backups go by their label; what answers them is looked up by a card of that name. */
  private goalLike(goal: string): string { return goal; }

  /** A list's model, with tables for the pods from one seat if there are questions about them. `pod`: whose spells feed a Rhystic Study; `pay`: and whether they pay for it when they have the mana to spare. */
  config(main: readonly string[], objectives: Objective[], seat = -1, settings: Settings = SETTINGS, pod = 'field', pay = true, race?: RaceAsked, waits?: RaceAsked): { model: Model; config: Int32Array } {
    const model = new Model({ ...this.study, main: [...main] }, this.find, objectives, settings, this.prepared.found);
    // What opponents' lands could make: as in the field, for the deck's own colours.
    const lands = [0, 1, 2, 3].map((s) => this.seat(s).facts.find((f) => f.pod === 'field')!.lands.map((by) => model.colors.map((c) => by['WUBRG'.indexOf(c)]!)));
    const feeds = [0, 1, 2, 3].map((s) => (f: Feed) => this.fed(pod, s, pay ? f : { ...f, tax: 99 }).cases);
    if (!objectives.some((o) => o.table !== undefined)) return { model, config: model.config(this.covers, undefined, lands, feeds, undefined, this.after(race ?? waits)) };
    const d = this.seat(seat, Math.max(2, ...objectives.map((o) => o.lastTurn)), Boolean(race));
    // Goals and protections have other numbers in this list than among all the cards.
    const goalOf = this.all.goals.map((g) => (g ? model.goals.indexOf(g) : -1));
    const bitOf = this.all.protections.map((p) => model.protections.indexOf(p));
    const wanted = new Set(objectives.map((o) => o.table));
    const entries = d.entries.filter((e) => wanted.has(e.table) && goalOf[e.goal]! > 0).map((e) => ({ ...e, goal: goalOf[e.goal]!, answers: e.answers.map((a) => a.map((m) => bitOf.reduce((x, b, j) => (b >= 0 && m >>> j & 1 ? x | (1 << b) : x), race ? m & (1 << 31) : 0))) }));
    const against: Race | undefined = race && { scripts: this.race(pod, seat, race).scripts, stops: this.rivals.stops, keep: this.keep };
    return { model, config: model.config(this.covers, { entries }, lands, feeds, against, race && race.waits !== null ? this.after(race, this.followed(pod, seat, model.protections)) : undefined) };
  }
}

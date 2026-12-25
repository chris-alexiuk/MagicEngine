import { readFileSync } from 'node:fs';
import type { CardDef } from '@mtg/schema';
import { fed, podsOf, seated, shares, Seatmate, type Dealt, type Fed, type Pod } from './pods.js';
import { unpack, type Field, type Packed, type Prepared } from './prepare.js';
import { PROTECT, type Feed, type Sheet } from './sheets.js';
import { BACKUP, Model, SETTINGS, type Objective, type Settings, type Study } from './study.js';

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
  private readonly tables = new Map<string, Dealt>();
  private readonly draws = new Map<string, Fed>();
  private share?: Record<string, Record<string, number>>;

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

  /** The tables from one seat, by the names of goals and protections of `all`; `turns`: up to which turn of mine. */
  seat(seat: number, turns = 2): Dealt {
    const key = `${seat} ${turns}`;
    const known = this.tables.get(key);
    if (known) return known;
    const mv = Object.fromEntries(this.all.sheets.map((s) => [s.name, s.mv]));
    const d = seated(this.pods, seat, this.mates, this.prepared, this.all.goals, this.all.protections, this.board(this.all.sheets), { samples: this.samples, hold: this.hold, seed: this.study.name, mv, turns });
    this.tables.set(key, d);
    return d;
  }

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
  config(main: readonly string[], objectives: Objective[], seat = -1, settings: Settings = SETTINGS, pod = 'field', pay = true): { model: Model; config: Int32Array } {
    const model = new Model({ ...this.study, main: [...main] }, this.find, objectives, settings, this.prepared.found);
    // What opponents' lands could make: as in the field, for the deck's own colours.
    const lands = [0, 1, 2, 3].map((s) => this.seat(s).facts.find((f) => f.pod === 'field')!.lands.map((by) => model.colors.map((c) => by['WUBRG'.indexOf(c)]!)));
    const feeds = [0, 1, 2, 3].map((s) => (f: Feed) => this.fed(pod, s, pay ? f : { ...f, tax: 99 }).cases);
    if (!objectives.some((o) => o.table !== undefined)) return { model, config: model.config(this.covers, undefined, lands, feeds) };
    const d = this.seat(seat, Math.max(2, ...objectives.map((o) => o.lastTurn)));
    // Goals and protections have other numbers in this list than among all the cards.
    const goalOf = this.all.goals.map((g) => (g ? model.goals.indexOf(g) : -1));
    const bitOf = this.all.protections.map((p) => model.protections.indexOf(p));
    const wanted = new Set(objectives.map((o) => o.table));
    const entries = d.entries.filter((e) => wanted.has(e.table) && goalOf[e.goal]! > 0).map((e) => ({ ...e, goal: goalOf[e.goal]!, answers: e.answers.map((a) => a.map((m) => bitOf.reduce((x, b, j) => (b >= 0 && m >>> j & 1 ? x | (1 << b) : x), 0))) }));
    return { model, config: model.config(this.covers, { entries }, lands, feeds) };
  }
}

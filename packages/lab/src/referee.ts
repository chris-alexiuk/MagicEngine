import { activatedAbilities, legalActions, manaAbilities, planAutoTap, parseManaCost, type Action, type GameState, type ObjectId } from '@mtg/engine';
import { atWork } from './judge.js';
import { FOES, ME, deal, does, everyWay, must, named, plainly, put, rich, stacked, uses, type Find } from './stage.js';
import { FLAG, total, type Sheet } from './sheets.js';
import type { Prepared } from './prepare.js';
import type { Model } from './study.js';

/**
 * The lines the solver tells, played again card by card in the engine: whether a line that counts really gets there, with the
 * protections it claims cast against an answer each (one that the protection is good against: survey.ts). The solver keeps its mana open until it is spent and looks for a card
 * only once it knows which; here both have to be said beforehand, so several ways are tried until one goes through.
 */

export interface Told { op: Op; a: number; b: number; c: number; goal: number; set: number; chance: Chance; drew: number[] }
export interface Line { hand: number; creature: boolean; value: number; /** The deck as it was shuffled: seven in hand, then the library. */ order: number[]; moves: Told[] }
export const OPS = ['none', 'land', 'cast', 'goal', 'trick', 'equip', 'claw', 'led', 'recast', 'end', 'upkeep', 'daze', 'chain'] as const;
type Op = (typeof OPS)[number];
export const CHANCES = ['none', 'draw', 'loot', 'exile', 'wheel', 'discard', 'pact', 'next'] as const;
type Chance = (typeof CHANCES)[number];

export function readLines(text: string): Line[] {
  const out: Line[] = [];
  for (const l of text.split('\n')) {
    if (!l.trim()) continue;
    const p = l.trim().split(/\s+/).map(Number);
    if (l.startsWith('  ')) out[out.length - 1]!.moves.push({ op: OPS[p[0]!]!, a: p[1]!, b: p[2]!, c: p[3]!, goal: p[4]!, set: p[5]!, chance: CHANCES[p[6]!]!, drew: p.slice(7) });
    else out.push({ hand: p[0]!, creature: p[1] === 1, value: p[2]!, order: p.slice(3), moves: [] });
  }
  return out;
}

export interface Ruling { ok: boolean; /** The move it got to, and why not further. */ at: number; why: string; steps: number }

type Kept = { c: 'U' | 'B' | 'R'; k: number } | null;
const poolSize = (g: GameState): number => Object.values(g.players[ME]!.pool).reduce((a, b) => a + (typeof b === 'number' ? b : 0), 0);
const aside = (g: GameState, kept: Kept, sign: number): GameState => (kept ? { ...g, players: { ...g.players, [ME]: { ...g.players[ME]!, pool: { ...g.players[ME]!.pool, [kept.c]: g.players[ME]!.pool[kept.c] + sign * kept.k } } } } : g);

/** A mana ability that sacrifices its source without tapping it. */
function sacrifices(g: GameState, a: Action): boolean {
  if (a.type !== 'activate_mana') return false;
  const c = (manaAbilities(g, g.objects[a.object]!)[a.ability] as { cost?: { tap?: boolean; other?: { type: string }[] } } | undefined)?.cost;
  return Boolean(c && !c.tap && c.other?.some((x) => x.type === 'sacrifice_self'));
}

const LANDS = ['Mana Confluence', 'City of Brass'];
const USUAL = ['Counterspell', 'Swords to Plowshares', 'Swan Song', 'Lightning Bolt'];

export class Referee {
  private steps = 0;
  private far = { at: 0, why: '' };
  private order: string[] = [];
  private moves: Told[] = [];
  constructor(private readonly find: Find, private readonly model: Model, private readonly answers: Prepared['answers']) {}

  /** What an opponent tries, to see this protection beat it: an ordinary answer to that key spell. */
  private against(key: string, protection: string): string | undefined {
    const can = Object.entries(this.answers[key] ?? {}).filter(([, beaten]) => beaten.includes(protection));
    return [...USUAL.map((n) => can.find(([a]) => a === n)), ...can.sort((a, b) => b[1].length - a[1].length)].find((x) => x)?.[0];
  }

  private name(i: number): string { return this.model.study.main[i] ?? ''; }

  replay(line: Line, most = 1500): Ruling {
    const { study } = this.model;
    this.steps = most; this.far = { at: 0, why: '' };
    this.order = line.order.map((i) => this.name(i));
    this.moves = line.moves;
    const last = line.moves[line.moves.length - 1]!, key = this.model.goals[last.goal] ?? '';
    const tried = this.model.protections.flatMap((p, k) => { const a = last.set >>> k & 1 ? this.against(key, p) : undefined; return a ? [a, a] : []; });
    if (line.moves.some((m) => m.op === 'chain')) return { ok: false, at: 0, why: 'not replayed: Chain of Vapor', steps: 0 };
    const necro = (c: number): boolean => Boolean((this.model.sheets[c]?.flags ?? 0) & FLAG.necro);
    if (line.moves.some((m, i) => m.op === 'end' && line.moves.slice(0, i).some((x) => x.op === 'cast' && (necro(x.a) || necro(x.b))))) return { ok: false, at: 0, why: 'not replayed: Necropotence', steps: 0 };
    let g = deal(this.find, { commanders: study.commanders, mine: this.order, foes: [[...tried, ...LANDS], [...tried, ...LANDS], [...(line.creature ? ['Ornithopter'] : []), ...LANDS]], islands: 9 });
    for (const [i, f] of FOES.entries()) for (const l of LANDS) g = put(g, f, l, i < 3 ? 'battlefield' : 'hand');
    if (line.creature) g = put(g, FOES[2], 'Ornithopter', 'battlefield');
    for (let i = 0; i < 6; i++) g = put(g, FOES[0], 'Island', 'hand');
    for (const n of this.order.slice(0, 8)) g = put(g, ME, n, 'hand');
    g = stacked(g, ME, this.order);
    const ok = this.go(g, 0);
    return { ok, ...this.far, steps: most - this.steps };
  }

  /** What the solver takes for granted: a commander and artifacts that cost nothing are cast at once (unless one is wanted to be countered). */
  private granted(g: GameState): GameState {
    const { study, sheets } = this.model;
    const tricky = g.zones.hand[ME]!.some((id) => { const s = sheets[study.main.indexOf(g.objects[id]!.card)]; return s?.trick === 1 || s?.trick === 2; });
    for (const a of legalActions(g, ME)) {
      if (a.type !== 'cast') continue;
      const name = g.objects[a.object]?.card ?? '', s = sheets[study.main.indexOf(name)];
      const free = s ? !tricky && !total(s.cost) && (s.kind === 'rock' || s.kind === 'led' || s.kind === 'mantle') && !(s.flags & (FLAG.imprint | FLAG.diamond)) : name === study.commanders[0] && !g.zones.battlefield.some((id) => g.objects[id]!.card === name) && !total(this.model.commanders[0]!.cost);
      if (!free) continue;
      const next = does(g, a);
      if (next && Object.values(next.players[ME]!.pool).join() === Object.values(g.players[ME]!.pool).join() && next.zones.battlefield.filter((id) => next.objects[id]!.tapped).length === g.zones.battlefield.filter((id) => g.objects[id]!.tapped).length) return this.granted(this.calm(next));
    }
    return g;
  }

  private fail(i: number, why: string): false {
    if (i > this.far.at || !this.far.why) this.far = { at: i, why };
    return false;
  }

  /** Everyone passes until the stack is empty; what is asked is answered plainly. */
  private calm(g: GameState): GameState {
    for (let i = 0; i < 60 && (g.stack.length || g.pending); i++) g = g.pending ? plainly(g) : must(g, { type: 'pass', player: g.priority! });
    return g;
  }

  /** `top`: a card a tutor has put on top of the library, not drawn yet. */
  private go(g: GameState, i: number, top?: string): boolean {
    if (this.steps-- <= 0) return this.fail(i, 'too many ways to try');
    const m = this.moves[i];
    g = this.granted(g);
    if (!m) return atWork(g, this.model.study.star) || this.fail(i, 'the star is not there at the end');
    let any = false;
    for (const next of this.ways(g, m, i)) {
      any = true;
      const on = m.op === 'cast' && this.toTop(m.a) ? next.objects[next.zones.library[ME]![0]!]?.card : top;
      if (this.go(stacked(next, ME, on ? [on, ...this.order] : this.order), i + 1, on)) return true;
      if (this.steps <= 0) return false;
    }
    return any || this.far.at > i || (this.far.at === i && this.far.why) ? false : this.fail(i, `${m.op} ${this.name(m.a)}${m.b < 200 ? ` / ${this.name(m.b)}` : ''}`);
  }

  /** The cards the rest of the line uses that aren't there yet and won't be drawn: what a tutor is for. */
  private wanted(g: GameState, i: number): string[] {
    const here = new Set([...g.zones.hand[ME]!, ...g.zones.battlefield, ...g.zones.exile].map((id) => g.objects[id]!).filter((o) => o.owner === ME).map((o) => o.card));
    const out: string[] = [];
    const drawn = new Set<string>();
    const want = (c: number): void => { const n = this.name(c); if (n && !here.has(n) && !drawn.has(n) && !out.includes(n)) out.push(n); };
    for (const m of this.moves.slice(i)) {
      if (m !== this.moves[i]) {
        if (['land', 'cast', 'trick', 'daze', 'chain', 'upkeep', 'goal'].includes(m.op) && !(m.op === 'goal' && here.has(this.name(m.a)))) want(m.a);
        if (['cast', 'trick', 'daze'].includes(m.op) && m.b < 200) want(m.b);
        this.model.protections.forEach((p, k) => { if (m.set >>> k & 1 && m.goal >= 0) want(this.model.study.main.indexOf(p)); });
      }
      for (const d of m.drew) drawn.add(this.name(d));
    }
    return out;
  }

  /** The mana tapped by hand in one way and another before something is paid for: as the engine would, and keeping back a source or two. */
  private *taps(g: GameState, cost: string, less = 0): Generator<GameState> {
    yield g;
    const c = parseManaCost(cost);
    c.generic = Math.max(0, c.generic - less);
    const sources = g.zones.battlefield.filter((id) => g.objects[id]!.controller === ME && !g.objects[id]!.tapped && manaAbilities(g, g.objects[id]!).length);
    const seen = new Set<string>();
    const outs: ObjectId[][] = [[], ...sources.map((s) => [s]), ...sources.flatMap((s, i) => sources.slice(i + 1).map((t) => [s, t])), ...(sources.length > 4 ? sources.flatMap((s, i) => sources.slice(i + 1).flatMap((t, j) => sources.slice(i + j + 2).map((u) => [s, t, u]))) : [])];
    for (const out of outs) {
      const plan = planAutoTap(g, ME, c, 0, out);
      if (!plan?.length) continue;
      const key = plan.map((p) => `${p.object} ${p.ability} ${p.choice ?? ''}`).sort().join();
      if (seen.has(key)) continue;
      seen.add(key);
      let next: GameState | null = g;
      for (const p of plan) next = next && does(next, { type: 'activate_mana', player: ME, object: p.object, ability: p.ability, ...(p.choice === undefined ? {} : { choice: p.choice }), ...(p.costs ? { costs: p.costs } : {}) });
      if (next && !next.pending) yield next;
    }
    // Or more than is needed, so that one kind of mana pays and another is left: colourless sources first.
    for (const id of sources) for (const a of legalActions(g, ME)) if (a.type === 'activate_mana' && a.object === id) for (const full of everyWay(g, ME, a, 3)) { const next = does(g, full); if (next && !next.pending) yield next; }
  }

  /** Fetch lands used, for one land and another. */
  private *fetched(g: GameState): Generator<GameState> {
    const id = g.zones.battlefield.find((x) => g.objects[x]!.controller === ME && this.sheet(this.model.study.main.indexOf(g.objects[x]!.card)) === 'fetch');
    if (!id) { yield g; return; }
    const a = legalActions(g, ME).find((x) => x.type === 'activate' && x.object === id);
    if (a) {
      let t: GameState | null = does(g, a);
      for (let n = 0; t && !t.pending && t.stack.length && n < 8; n++) t = must(t, { type: 'pass', player: t.priority! });
      if (t?.pending?.kind === 'search') {
        const seen = new Set<string>();
        for (const land of t.pending.candidates) {
          const s = this.model.sheets[this.model.study.main.indexOf(t.objects[land]!.card)], key = `${s?.mask} ${s?.sub}`;
          if (seen.has(key)) continue;
          seen.add(key);
          let u = does(t, { type: 'choose', player: ME, answer: { kind: 'search', objects: [land] } });
          for (let n = 0; u && u.pending && n < 6; n++) { const pays = everyWay(u, ME, null, 6).find((x) => JSON.stringify(x).includes('"pay":true')); u = (pays && does(u, pays)) || plainly(u); }
          if (u) yield* this.fetched(stacked(u, ME, this.order));
        }
      }
    }
    yield g;
  }

  /** Mana abilities that cost more than a tap — a counter, a creature, the card itself — used before the rest, each way. */
  private *special(g: GameState, deep = 4, from = ''): Generator<GameState> {
    yield g;
    if (!deep) return;
    for (const a of legalActions(g, ME)) {
      if (a.type !== 'activate_mana' || `${a.object} ${a.ability}` < from) continue;
      const o = g.objects[a.object]!, ab = manaAbilities(g, o).find((x, i) => ((x as { index?: number }).index ?? i) === a.ability) as { cost?: { other?: { type: string }[] } } | undefined;
      // (Under Rain of Filth a land is tapped for mana first, then sacrificed.)
      const twice = !o.tapped && legalActions(g, ME).some((x) => x.type === 'activate_mana' && x.object === a.object && sacrifices(g, x));
      if ((!twice && !ab?.cost?.other?.some((x) => x.type !== 'pay_life')) || o.card === "Lion's Eye Diamond") continue;
      for (const full of everyWay(g, ME, a, 6)) {
        let next = does(g, full);
        for (let n = 0; next?.pending && next.pending.player === ME && n < 4; n++) next = next.pending.kind === 'commander_zone' ? must(next, { type: 'choose', player: ME, answer: { kind: 'commander_zone', move: true } }) : plainly(next); // (a commander sacrificed goes home)
        if (next && !next.pending) yield* this.special(next, deep - 1, `${a.object} ${a.ability}`);
      }
    }
  }

  /** Casts that card in every way that matters, up to where it is on the stack. */
  private *casts(g: GameState, name: string, filter: (a: Action) => boolean = () => true): Generator<GameState> {
    const def = this.find(name)!, seen = new Set<string>();
    const less = /Undaunted/.test(def.faces[0]!.oracle) ? 3 : 0;
    for (const f of total(this.model.sheets[this.model.study.main.indexOf(name)]?.cost ?? { generic: 1, pips: [] }) ? this.fetched(g) : [g]) for (const s of this.special(f)) for (const t of this.taps(s, def.faces[0]!.manaCost, less)) {
      // Which of the mana in the pool pays is the player's to say (CR 601.2h); the engine picks, so what is to be kept is put aside.
      for (const kept of [null, ...(['R', 'U', 'B'] as const).flatMap((c) => [1, 2, 3].filter((k) => t.players[ME]!.pool[c] >= k && poolSize(t) - k >= 1).map((k) => ({ c, k })))]) for (const a of uses(aside(t, kept, -1), ME, name, 30)) {
        if (a.type !== 'cast' || !filter(a)) continue;
        // Phyrexian mana with life first: the engine would use mana it can spare.
        const life = /P\}/.test(def.faces[0]!.manaCost) ? does(aside(t, kept, -1), { ...a, costs: { ...a.costs, phyrexian: [...def.faces[0]!.manaCost.matchAll(/\/P\}/g)].map(() => 'life' as const) } }) : null;
        const cast = life ?? does(aside(t, kept, -1), a), next = cast && aside(cast, kept, 1);
        if (!next) continue;
        const key = `${JSON.stringify(next.players[ME]!.pool)} ${next.zones.battlefield.map((id) => `${next.objects[id]!.card}${next.objects[id]!.tapped ? '*' : ''}`).sort().join()} ${JSON.stringify(a.targets ?? '')} ${JSON.stringify(a.costs ?? '')} ${JSON.stringify(a.modes ?? '')}`;
        if (seen.has(key)) continue;
        seen.add(key);
        yield next;
      }
    }
  }

  /** Lets it resolve; what is asked of me is answered as the line has it. */
  private *resolves(g: GameState, m: Told, i: number, until = 0): Generator<GameState> {
    let n = 0;
    while (g.pending || g.stack.length > until) {
      if (n++ > 60) return;
      const p = g.pending;
      if (!p) { g = must(g, { type: 'pass', player: g.priority! }); continue; }
      if (p.player !== ME) { g = plainly(g); continue; }
      const card = (id: ObjectId): string => g.objects[id]!.card;
      if (p.kind === 'search') {
        const graves = (c: number): boolean => this.sheet(c) === 'tutor' && this.model.sheets[c]!.dest === 2;
        const wants = m.op === 'cast' && m.chance === 'discard' ? [this.name(m.b)] : m.b < 200 && m.op === 'cast' && this.sheet(m.a) === 'beseech' ? [this.name(m.b), ...(graves(m.b) ? [this.model.study.star] : [])] : this.sheet(m.a) === 'tutor' && this.model.sheets[m.a]!.dest === 2 ? [this.model.study.star] : this.wanted(g, i);
        const ids = wants.map((w) => p.candidates.find((id) => card(id) === w)).filter((x): x is ObjectId => Boolean(x));
        if (!ids.length && p.candidates.length) ids.push(p.candidates.find((id) => this.of(g, id)?.blue && !this.of(g, id)!.protect) ?? p.candidates.find((id) => card(id) !== this.model.study.star) ?? p.candidates[0]!); // (nothing in particular: a blue card to pay for Force of Will)
        if (ids.length > 1 && m.b < 200 && this.sheet(m.a) === 'beseech') ids.length = 1; // (what it finds first, then what that finds)
        for (const id of ids) { const next = does(g, { type: 'choose', player: ME, answer: { kind: 'search', objects: [id] } }); if (next) yield* this.resolves(next, m, i, until); }
        return;
      }
      if (p.kind === 'pay') { const next = does(g, { type: 'choose', player: ME, answer: { kind: 'pay', pay: false } }); if (!next) return; g = next; continue; }
      if (p.kind === 'may' && m.chance === 'pact') {
        const top = g.zones.exile[g.zones.exile.length - 1]!;
        g = must(g, { type: 'choose', player: ME, answer: { kind: 'may', yes: card(top) === this.name(m.drew[0]!) } });
        continue;
      }
      if (p.kind === 'cast_free') g = stacked(g, ME, this.order); // (shuffled after the search)
      let ways = everyWay(g, ME, null, 40);
      if (m.b < 200 && (p.kind === 'as_enters' || p.kind === 'choose_objects')) {
        const id = named(g, ME, this.name(m.b), 'hand');
        const with_ = ways.filter((a) => id && JSON.stringify(a).includes(`"${id}"`));
        if (with_.length) ways = with_;
      }
      if (p.kind === 'as_enters' && ways.length > 1) ways = [...ways].sort((a, b) => Number(JSON.stringify(b).includes('"pay":true')) - Number(JSON.stringify(a).includes('"pay":true')));
      const nexts = ways.map((a) => does(g, a)).filter((x): x is GameState => Boolean(x));
      if (nexts.length === 1) { g = nexts[0]!; continue; }
      for (const next of nexts.slice(0, 12)) yield* this.resolves(next, m, i, until);
      return;
    }
    yield g;
  }

  private of(g: GameState, id: ObjectId): Sheet | undefined { return this.model.sheets[this.model.study.main.indexOf(g.objects[id]!.card)]; }
  private sheet(i: number): string { return this.model.sheets[i]?.kind ?? ''; }
  private toTop(i: number): boolean { const s = this.model.sheets[i]; return s?.kind === 'tutor' && s.dest === 1; }

  private *ways(g: GameState, m: Told, i: number): Generator<GameState> {
    const a = this.name(m.a);
    switch (m.op) {
      case 'land': {
        // City of Traitors goes with the next land: its mana first.
        for (const id of [...g.zones.battlefield]) if (g.objects[id]!.controller === ME && this.of(g, id)?.flags && this.of(g, id)!.flags & FLAG.city) {
          const tap = legalActions(g, ME).find((x) => x.type === 'activate_mana' && x.object === id), next = tap && does(g, tap);
          if (next && !next.pending) g = next;
        }
        for (const act of legalActions(g, ME)) if (act.type === 'play_land' && g.objects[act.object]!.card === a) { const next = does(g, act); if (next) yield* this.resolves(next, m, i); }
        return;
      }
      case 'cast': {
        if (m.goal >= 0) { yield* this.fought(this.casts(g, a), m, i); return; }
        if (this.sheet(m.a) === 'jeska') while (g.zones.hand[FOES[0]]!.length !== this.model.settings.jeska) g = g.zones.hand[FOES[0]]!.length > this.model.settings.jeska ? must(g, { type: 'manual', player: ME, op: { kind: 'move', object: g.zones.hand[FOES[0]]![0]!, to: 'library', position: 'bottom' } }) : put(g, FOES[0], 'Island', 'hand');
        if (!named(g, ME, a, 'hand') && !named(g, ME, a, 'exile') && named(g, ME, a, 'battlefield')) { yield g; return; } // (cast already: granted)
        // Jeska's Will for the mana only, or for the three cards too.
        for (const s of this.casts(g, a, (x) => this.sheet(m.a) !== 'jeska' || (x.type === 'cast' && (x.modes?.length ?? 0) === (m.chance === 'exile' ? 2 : 1) && x.modes![0] === 0))) {
          let t = s;
          if (m.c > 0 && m.c < 4) for (let n = 0; t.pending?.player === ME && n < 4; n++) t = t.pending.kind === 'commander_zone' ? must(t, { type: 'choose', player: ME, answer: { kind: 'commander_zone', move: true } }) : plainly(t);
          if (m.c > 0 && m.c < 4) { const led = this.led(t, m.c - 1); if (!led) continue; t = led; }
          for (const r of this.resolves(t, m, i)) yield m.chance === 'discard' ? this.lost(r, m) : r;
        }
        return;
      }
      case 'goal': { yield* this.fought(this.activates(g, a), m, i); return; }
      case 'equip': case 'claw': { for (const s of this.activates(g, m.op === 'equip' ? 'Paradise Mantle' : a)) yield* this.resolves(s, m, i); return; }
      case 'led': { const next = this.led(g, m.a); if (next) yield next; return; }
      case 'recast': { for (const s of this.casts(g, this.model.study.commanders[m.a]!)) yield* this.resolves(s, m, i); return; }
      case 'trick': case 'daze': {
        const own = this.name(m.b);
        for (const s of this.casts(g, own)) {
          const spell = s.stack[s.stack.length - 1] as { object?: ObjectId };
          for (const t of this.casts(s, a, (x) => JSON.stringify(x).includes(`"${spell.object}"`) || m.op === 'daze')) yield* this.resolves(t, { ...m, op: 'trick' }, i);
        }
        return;
      }
      case 'end': case 'upkeep': {
        let next = this.until(g, m.op === 'upkeep' ? 'upkeep' : 'main1');
        if (!next) return;
        if (m.op === 'end') { yield next; return; }
        for (const s of this.casts(next, a)) for (const r of this.resolves(s, m, i)) { next = this.until(stacked(r, ME, [r.objects[r.zones.library[ME]![0]!]!.card, ...this.order]), 'main1'); if (next) yield next; }
        return;
      }
      default: return;
    }
  }

  private *activates(g: GameState, name: string): Generator<GameState> {
    const id = named(g, ME, name, 'battlefield');
    if (!id) return;
    for (const [k, ab] of activatedAbilities(g, g.objects[id]!).entries()) for (const f of this.fetched(g)) for (const s of this.special(f)) for (const t of this.taps(s, (ab.cost as { mana?: string }).mana ?? '')) {
      for (const a of uses(t, ME, name, 12)) if (a.type === 'activate' && a.ability === k) { const next = does(t, a); if (next) yield next; }
    }
  }

  /** The key spell is on the stack: a Counterspell for each protection the line claims, and the protection on top of it. */
  private *fought(keys: Iterable<GameState>, m: Told, i: number): Generator<GameState> {
    const goal = this.model.goals[m.goal] ?? '';
    const cards = this.model.protections.filter((p, k) => m.set >>> k & 1 && this.model.sheets.find((s) => s.name === p)!.kind !== 'board' && this.against(goal, p)).slice(0, 2);
    const layer = (g: GameState, k: number): GameState[] => {
      if (k >= cards.length) return [g];
      const foe = FOES[k % 2]!;
      const answer = this.against(goal, cards[k]!)!;
      let t = g;
      // What was set off by paying for it (City of Brass) comes first.
      const isKey = (e: { kind: string; object?: ObjectId; sourceName?: string }): boolean => (e.kind === 'spell' ? t.objects[e.object!]!.card : e.sourceName) === goal;
      for (let n = 0; n < 24 && t.stack.length > 1 && !t.pending && !isKey(t.stack[t.stack.length - 1] as never); n++) t = must(t, { type: 'pass', player: t.priority! });
      for (let n = 0; n < 4 && t.priority !== ME && !t.pending; n++) t = must(t, { type: 'pass', player: t.priority! });
      if (t.pending || !t.stack.length) return [];
      if (!named(t, foe, answer, 'hand')) for (const z of ['library', 'graveyard'] as const) { const id = named(t, foe, answer, z); if (id) { t = must(t, { type: 'manual', player: ME, op: { kind: 'move', object: id, to: 'hand' } }); break; } }
      for (let n = 0; n < 4 && t.priority !== foe; n++) t = must(t, { type: 'pass', player: t.priority! });
      const low = t.stack.length;
      const key = t.stack[low - 1] as { object?: ObjectId };
      // Aimed at the key spell, or at the creature it is for.
      const aimed = [key.object, named(t, ME, this.model.study.commanders[0]!, 'battlefield')].filter((x) => x);
      const counter = uses(rich(t, [foe]), foe, answer, 12).find((x) => aimed.some((o) => JSON.stringify(x).includes(`"${o}"`)));
      if (!counter) return [];
      t = must(rich(t, [foe]), counter);
      for (let n = 0; n < 4 && t.priority !== ME; n++) t = must(t, { type: 'pass', player: t.priority! });
      const out: GameState[] = [];
      for (const s of this.casts(t, cards[k]!)) {
        for (const r of this.resolves(s, { ...m, op: 'none', b: 255, chance: 'none' }, i, low)) {
          if (r.stack.length !== low || (r.stack[low - 1] as { object?: ObjectId }).object !== key.object) continue; // (it was the key spell that got countered)
          out.push(...layer(r, k + 1)); // (each way to use it: which of them saves the key spell shows at the end)
          if (out.length >= 6) return out;
        }
        if (this.steps-- <= 0) return out;
      }
      return out;
    };
    let on = false;
    for (const g of keys) {
      on = true;
      for (const t of layer(g, 0)) for (const r of this.resolves(t, m, i)) if (atWork(r, this.model.study.star)) { yield r; return; }
      if (this.steps-- <= 0) return;
    }
    this.fail(i, on ? `${this.name(m.a)} against ${cards.map((c) => `${this.against(goal, c)} (${c})`).join(' and ') || 'nothing'}` : `casting ${this.name(m.a)}`);
  }

  private led(g: GameState, color: number): GameState | null {
    const id = named(g, ME, "Lion's Eye Diamond", 'battlefield');
    const a = id && legalActions(g, ME).find((x) => x.type === 'activate_mana' && x.object === id);
    return a ? everyWay(g, ME, { ...a, choice: this.model.colors[color] } as Action, 4).map((x) => does(g, { ...x, choice: this.model.colors[color] } as Action)).find((x) => x) ?? null : null;
  }

  /** The card Gamble discards is the one the dice had for the solver. */
  private lost(g: GameState, m: Told): GameState {
    const should = this.name(m.drew[0]!);
    if (!named(g, ME, should, 'hand')) return g;
    const grave = g.zones.graveyard[ME]!;
    const was = grave.map((id) => g.objects[id]!.card).filter((n) => n !== this.name(m.a)).pop();
    if (was) g = put(g, ME, was, 'hand');
    return put(g, ME, should, 'graveyard');
  }

  /** Nothing happens until that step of my next turn. */
  private until(g: GameState, step: 'upkeep' | 'main1'): GameState | null {
    const turn = g.turn;
    for (let i = 0; i < 400; i++) {
      if (g.active === ME && g.step === step && g.priority === ME && !g.pending && !g.stack.length && (g.turn > turn || (step === 'main1' && i > 0))) return g;
      g = g.pending ? plainly(g) : must(g, { type: 'pass', player: g.priority! });
    }
    return null;
  }
}

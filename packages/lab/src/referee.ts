import { activatedAbilities, legalActions, manaAbilities, planAutoTap, parseManaCost, type Action, type GameState, type ObjectId } from '@mtg/engine';
import { atWork } from './judge.js';
import { FOES, ME, deal, does, everyWay, must, named, plainly, put, rich, stacked, uses, type Find } from './stage.js';
import { FLAG, total, type Sheet } from './sheets.js';
import type { Prepared } from './prepare.js';
import { BACKUP, type Model } from './study.js';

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
  private late = Infinity;
  /** Where the line has been gone on from already, in vain: different ways to pay often come to the same. */
  private readonly tried = new Set<string>();
  /** Whether what makes mana only as long as something else is there is also tried tapped before that is given up. */
  private careful = false;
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
  /** Whether that goal is a spell cast for what it does — another plan, or a star that is a spell: it has worked once it has resolved. */
  private itself(goal: number): boolean { return goal >= BACKUP || !this.find(this.model.study.star)!.faces[0]!.types.includes('Creature'); }
  /** The key spell of this move, by its own name (Beseech the Mirror casts another card; a plan can have several cards). */
  private key(m: Told): string {
    const goal = this.model.goals[m.goal] ?? '', card = [m.b, m.a].find((c) => c < 200 && this.model.sheets[c]?.goal === goal);
    return card === undefined ? goal : this.name(card);
  }
  /** Necropotence: a card for each life paid, whenever one likes (Necrodominance asks for it at the end of the turn). */
  private pays(name: string): boolean { return this.find(name)!.faces[0]!.abilities.some((a) => a.kind === 'activated'); }
  /** The cards the line goes on with after this move. */
  private later(i: number): Set<string> {
    const rest = this.moves.slice(i + 1), set = rest[rest.length - 1]?.set ?? 0;
    const goal = this.model.goals[rest[rest.length - 1]?.goal ?? 0];
    // (The star too, if the line puts him onto the battlefield from the hand, or back into the library with Brainstorm.)
    const star = this.model.sheets.some((s) => s.goal === goal && s.kind === 'show') || rest.some((m) => m.chance === 'loot' && this.model.sheets[m.a]!.dest === 1);
    return new Set([...(star ? [this.model.study.star] : []), ...rest.flatMap((m) => (['recast', 'end', 'led', 'chain'].includes(m.op) ? (m.op === 'chain' ? [m.a] : []) : [m.a, m.b])).map((c) => this.name(c)), ...this.model.protections.filter((_, k) => set >>> k & 1)]);
  }

  /** `most`: ways tried before it gives up; `seconds`: or time gone by. */
  replay(line: Line, most = 1500, seconds = 120): Ruling {
    this.late = Date.now() + 1000 * seconds;
    const { study } = this.model;
    this.order = line.order.map((i) => this.name(i));
    this.moves = line.moves;
    const last = line.moves[line.moves.length - 1]!, key = this.model.goals[last.goal] ?? '';
    const tried = this.model.protections.flatMap((p, k) => { const a = last.set >>> k & 1 ? this.against(key, p) : undefined; return a ? [a, a] : []; });
    // An opposing creature, if there is one — or if the key spell has no need of it: that a removal spell can be sent elsewhere is
    // taken for granted (nineteen tables in twenty have a creature by then: pods.ts).
    const creature = line.creature || !this.model.sheets.some((s) => s.goal === key && s.flags & FLAG.two);
    // (And another one, for the second of two such spells to be sent to.)
    const two = creature && tried.length > 2;
    // (Spells for the next player to cast, if the line has cards from that: Rhystic Study, Mystic Remora.)
    const spells = line.moves.some((m) => [m.a, m.b].some((c) => this.model.sheets[c]?.feed)) ? Array.from({ length: 12 }, (_, i) => (i % 3 ? this.trifle : 'Ornithopter')) : [];
    let g = deal(this.find, { commanders: study.commanders, mine: this.order, foes: [[...tried, ...LANDS, ...spells], [...tried, ...LANDS, ...(two ? ['Ornithopter'] : [])], [...(creature ? ['Ornithopter'] : []), ...LANDS]], islands: 9, theirs: this.model.sheets.some((s) => s.kind === 'wheel') ? 40 : 9 }); // (Wheel of Fortune has them draw too)
    for (const [i, f] of FOES.entries()) for (const l of LANDS) g = put(g, f, l, i < 3 ? 'battlefield' : 'hand');
    if (creature) g = put(g, FOES[2], 'Ornithopter', 'battlefield');
    if (two) g = put(g, FOES[1], 'Ornithopter', 'battlefield');
    for (let i = 0; i < 6; i++) g = put(g, FOES[0], 'Island', 'hand');
    for (const n of this.order.slice(0, 8)) g = put(g, ME, n, 'hand');
    g = stacked(g, ME, this.order);
    // First in the ways that come to mind, then in more of them, then for longer.
    let used = 0;
    for (const [careful, patience] of [[false, 1], [true, 1], [false, 8]] as const) {
      this.careful = careful; this.steps = most * patience; this.far = { at: 0, why: '' }; this.tried.clear();
      const ok = this.go(g, 0);
      used += most * patience - this.steps;
      if (ok) return { ok, ...this.far, steps: used };
    }
    return { ok: false, ...this.far, steps: used };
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
      // (For nothing: no mana spent, nothing tapped, no Treasure gone for a commander's tax.)
      const mine = (t: GameState): number => t.zones.battlefield.filter((id) => t.objects[id]!.controller === ME).length;
      if (next && mine(next) >= mine(g) && Object.values(next.players[ME]!.pool).join() === Object.values(g.players[ME]!.pool).join() && next.zones.battlefield.filter((id) => next.objects[id]!.tapped).length === g.zones.battlefield.filter((id) => g.objects[id]!.tapped).length) return this.granted(this.calm(next));
    }
    return g;
  }

  private fail(i: number, why: string): false {
    if (i > this.far.at || !this.far.why) this.far = { at: i, why };
    return false;
  }

  /** A commander of mine that would be gone goes to the command zone. */
  private home(g: GameState): GameState | null {
    return g.pending?.kind === 'commander_zone' && g.pending.player === ME ? must(g, { type: 'choose', player: ME, answer: { kind: 'commander_zone', move: true } }) : null;
  }

  /** Everyone passes until the stack is empty; what is asked is answered plainly. */
  private calm(g: GameState): GameState {
    for (let i = 0; i < 60 && (g.stack.length || g.pending); i++) g = g.pending ? this.home(g) ?? plainly(g) : must(g, { type: 'pass', player: g.priority! });
    return g;
  }

  /** `top`: a card a tutor has put on top of the library, not drawn yet. */
  private go(g: GameState, i: number, top?: string, back: ReadonlySet<string> = new Set()): boolean {
    if (this.steps-- <= 0 || Date.now() > this.late) return this.fail(i, 'too many ways to try');
    const m = this.moves[i];
    g = this.granted(g);
    // Everything a way on from here could turn on: what is where, tapped, with which counters; the card under Chrome Mox (its
    // colours); what a commander costs by now; what still lasts (Rain of Filth).
    const names = (ids: readonly ObjectId[]): string => ids.map((id) => { const o = g.objects[id]!, by = o.exiledBy && g.objects[o.exiledBy.id]?.card; return `${o.card}${o.tapped ? '*' : ''}${o.counters && Object.keys(o.counters).length ? JSON.stringify(o.counters) : ''}${by ? `<${by}` : ''}`; }).sort().join();
    const here = [i, top, [...back].sort().join(), Object.values(g.players[ME]!.pool).join(), names(g.zones.battlefield.filter((id) => g.objects[id]!.controller === ME)), names(g.zones.hand[ME]!), names(g.zones.graveyard[ME]!), names(g.zones.exile), Object.values(g.commanderCasts).join(), g.effects.length].join('|');
    if (this.tried.has(here)) return false;
    this.tried.add(here);
    if (!m) return this.itself(this.moves[i - 1]!.goal) || atWork(g, this.model.study.star) || this.fail(i, 'the star is not there at the end');
    let any = false;
    for (const next of this.ways(g, m, i, top !== undefined && Boolean(named(g, ME, top, 'library')))) {
      any = true;
      const put = m.op === 'cast' && m.chance === 'loot' && this.model.sheets[m.a]!.dest === 1 ? this.back(g, next, m) : null;
      const on = m.op === 'cast' && this.toTop(m.a) ? next.objects[next.zones.library[ME]![0]!]?.card : put ? put.find((n) => n !== this.model.study.star) : top;
      const away = put ? new Set([...back, ...put]) : back; // (one of them is drawn next, the rest go under)
      if (this.go(stacked(next, ME, [...(on ? [on] : []), ...this.order.filter((n) => !away.has(n))]), i + 1, on, away)) return true;
      if (this.steps <= 0) return false;
    }
    return any || this.far.at > i || (this.far.at === i && this.far.why) ? false : this.fail(i, `${m.op} ${this.name(m.a)}${m.b < 200 ? ` / ${this.name(m.b)}` : ''}`);
  }

  /** The cards put back on top of the library (Brainstorm). */
  private back(before: GameState, after: GameState, m: Told): string[] {
    const had = new Set([...before.zones.hand[ME]!.map((id) => before.objects[id]!.card), ...m.drew.map((c) => this.name(c))]);
    return after.zones.library[ME]!.map((id) => after.objects[id]!.card).filter((n) => had.has(n));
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

  /** A source of mana used. Forbidden Orchard asks whose Spirit it is; with nothing else on the stack, that is seen to before anything more. */
  private tap(g: GameState, a: Action): GameState | null {
    let next = does(g, a);
    if (next && !g.pending && !g.stack.length && (next.pending?.player === ME || next.stack.length)) next = this.calm(next);
    return next && !next.pending ? next : null;
  }

  /** The mana tapped by hand in one way and another before something is paid for: as the engine would, and keeping back a source or two. */
  private *taps(g: GameState, cost: string, less = 0): Generator<GameState> {
    const c = parseManaCost(cost);
    c.generic = Math.max(0, c.generic - less);
    const sources = g.zones.battlefield.filter((id) => g.objects[id]!.controller === ME && !g.objects[id]!.tapped && manaAbilities(g, g.objects[id]!).length);
    const seen = new Set<string>();
    // First what comes back every turn: a Treasure or a Lotus Petal is worth keeping, and so is a counter on Gemstone Mine.
    const once = sources.filter((id) => manaAbilities(g, g.objects[id]!).every((x) => (x as { cost?: { other?: { type: string }[] } }).cost?.other?.some((y) => y.type === 'sacrifice_self')));
    const planned = (t: GameState, out: readonly ObjectId[]): GameState | null => {
      const plan = planAutoTap(t, ME, c, 0, out);
      let next: GameState | null = plan && t;
      for (const p of plan ?? []) next = next && this.tap(next, { type: 'activate_mana', player: ME, object: p.object, ability: p.ability, ...(p.choice === undefined ? {} : { choice: p.choice }), ...(p.costs ? { costs: p.costs } : {}) });
      return next;
    };
    // (The engine doesn't take off a counter by itself.)
    if (once.length && !planned(g, once)) for (const id of sources.filter((x) => Object.keys(g.objects[x]!.counters ?? {}).length)) for (const a of legalActions(g, ME)) if (a.type === 'activate_mana' && a.object === id) for (const full of everyWay(g, ME, a, 6)) {
      const t = this.tap(g, full), next = t && planned(t, once);
      if (next) yield next;
    }
    const outs: (ObjectId[] | 'as it would')[] = [...(once.length ? [once] : []), 'as it would', [], ...sources.map((s) => [s]), ...sources.flatMap((s, i) => sources.slice(i + 1).map((t) => [s, t])), ...(sources.length > 4 ? sources.flatMap((s, i) => sources.slice(i + 1).flatMap((t, j) => sources.slice(i + j + 2).map((u) => [s, t, u]))) : [])];
    for (const out of outs) {
      if (typeof out === 'string') { yield g; continue; }
      const plan = planAutoTap(g, ME, c, 0, out);
      if (!plan?.length) continue;
      const key = plan.map((p) => `${p.object} ${p.ability} ${p.choice ?? ''}`).sort().join();
      if (seen.has(key)) continue;
      seen.add(key);
      const next = planned(g, out);
      if (next) yield next;
    }
    // Or more than is needed, so that one kind of mana pays and another is left: colourless sources first.
    for (const id of sources) for (const a of legalActions(g, ME)) if (a.type === 'activate_mana' && a.object === id) for (const full of everyWay(g, ME, a, 3)) { const next = this.tap(g, full); if (next) yield next; }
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
        const seen = new Set<string>(), drawn = new Set(this.moves.flatMap((m, k) => [...m.drew, ...(m.op === 'land' && !this.moves.slice(0, k).some((x) => x.op === 'daze' && x.c === m.a) ? [m.a] : [])]).map((c) => this.name(c))); // (one that Daze returns isn't drawn)
        // (The one the line names, if it does; not one that is drawn later, if another does as well.)
        const said = new Set(this.moves.flatMap((m) => (m.op === 'upkeep' && m.c ? [this.name(m.c - 1)] : []))), last = (id: ObjectId): number => { const n = t!.objects[id]!.card; return said.has(n) ? -1 : Number(drawn.has(n)); };
        for (const land of [...t.pending.candidates].sort((a, b) => last(a) - last(b))) {
          const s = this.model.sheets[this.model.study.main.indexOf(t.objects[land]!.card)], key = `${s?.mask} ${s?.sub} ${(s?.flags ?? 0) & FLAG.tapped}`;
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
    // Mox Amber before the commander goes, Mox Opal before the third artifact, a creature that taps for mana before it is sacrificed.
    if (this.careful && !from) for (const id of g.zones.battlefield) {
      const o = g.objects[id]!, s = this.of(g, id);
      if (o.controller !== ME || o.tapped || !(s ? s.flags & (FLAG.amber | FLAG.metal | FLAG.drum) : manaAbilities(g, o).length)) continue;
      const seen = new Set<string>();
      for (const a of legalActions(g, ME)) if (a.type === 'activate_mana' && a.object === id) for (const full of everyWay(g, ME, a, 6)) {
        const next = this.tap(g, full), key = next ? JSON.stringify(next.players[ME]!.pool) : '';
        if (!next || seen.has(key)) continue;
        seen.add(key);
        yield* this.special(next, deep - 1);
      }
    }
    for (const a of legalActions(g, ME)) {
      if (a.type !== 'activate_mana' || `${a.object} ${a.ability}` < from) continue;
      const o = g.objects[a.object]!, ab = manaAbilities(g, o).find((x, i) => ((x as { index?: number }).index ?? i) === a.ability) as { cost?: { other?: { type: string }[] } } | undefined;
      // (Under Rain of Filth a land is tapped for mana first, then sacrificed.)
      const twice = !o.tapped && legalActions(g, ME).some((x) => x.type === 'activate_mana' && x.object === a.object && sacrifices(g, x));
      if ((!twice && !ab?.cost?.other?.some((x) => x.type !== 'pay_life')) || o.card === "Lion's Eye Diamond") continue;
      for (const full of everyWay(g, ME, a, 6)) {
        let next = does(g, full);
        for (let n = 0; next?.pending && next.pending.player === ME && n < 4; n++) next = this.home(next) ?? plainly(next);
        if (next && !next.pending && !g.stack.length && next.stack.length) next = this.calm(next);
        if (next && !next.pending) yield* this.special(next, deep - 1, `${a.object} ${a.ability}`);
      }
    }
  }

  /** Whether a card costs more than could be made of what is there, however it is made: then no way needs to be tried. */
  private beyond(g: GameState, name: string): boolean {
    const s = this.model.sheets[this.model.study.main.indexOf(name)];
    if (!s || s.protect || s.trick || /P\}/.test(this.find(name)!.faces[0]!.manaCost)) return false;
    const filth = g.zones.graveyard[ME]!.some((id) => this.of(g, id)?.kind === 'filth');
    let most = poolSize(g);
    for (const id of g.zones.battlefield) if (g.objects[id]!.controller === ME) {
      const t = this.of(g, id);
      if (!g.objects[id]!.tapped) most += !t ? 1 : t.kind === 'led' ? 3 : t.kind === 'land' || t.kind === 'rock' ? Math.max(t.n + (t.kind === 'rock' ? t.n2 : 0), t.alt) : 1;
      if (filth && (t?.kind === 'land' || t?.kind === 'fetch')) most++;
    }
    return most < total(s.cost);
  }

  /** What of the mana in the pool may be put aside, so that the rest pays. */
  private keeping(g: GameState): Kept[] {
    return [null, ...(['R', 'U', 'B'] as const).flatMap((c) => [1, 2, 3].filter((k) => g.players[ME]!.pool[c] >= k && poolSize(g) - k >= 1).map((k) => ({ c, k })))];
  }

  /** Casts that card in every way that matters, up to where it is on the stack. */
  private *casts(g: GameState, name: string, filter: (a: Action) => boolean = () => true): Generator<GameState> {
    if (this.beyond(g, name)) return;
    const def = this.find(name)!, seen = new Set<string>();
    // (Firestorm: of all it could discard, the star.)
    const outlet = this.sheet(this.model.study.main.indexOf(name)) === 'outlet' ? named(g, ME, this.model.study.star, 'hand') : undefined;
    const less = /Undaunted/.test(def.faces[0]!.oracle) ? 3 : 0;
    for (const f of total(this.model.sheets[this.model.study.main.indexOf(name)]?.cost ?? { generic: 1, pips: [] }) ? this.fetched(g) : [g]) for (const s of this.special(f)) for (const t of this.taps(s, def.faces[0]!.manaCost, less)) {
      // Which of the mana in the pool pays is the player's to say (CR 601.2h); the engine picks, so what is to be kept is put aside.
      if (Date.now() > this.late) return;
      for (const kept of this.keeping(t)) {
        const u = aside(t, kept, -1);
        if (this.beyond(u, name)) continue;
        for (const a of uses(u, ME, name, outlet ? 400 : 30)) {
          if (a.type !== 'cast' || !filter(a) || (outlet && !JSON.stringify(a.costs ?? '').includes(`"${outlet}"`))) continue;
          // Phyrexian mana with life first: the engine would use mana it can spare.
          const life = /P\}/.test(def.faces[0]!.manaCost) ? does(u, { ...a, costs: { ...a.costs, phyrexian: [...def.faces[0]!.manaCost.matchAll(/\/P\}/g)].map(() => 'life' as const) } }) : null;
          const cast = life ?? does(u, a), next = cast && aside(cast, kept, 1);
          if (!next) continue;
          const key = `${JSON.stringify(next.players[ME]!.pool)} ${next.zones.battlefield.map((id) => `${next.objects[id]!.card}${next.objects[id]!.tapped ? '*' : ''}`).sort().join()} ${JSON.stringify(a.targets ?? '')} ${JSON.stringify(a.costs ?? '')} ${JSON.stringify(a.modes ?? '')}`;
          if (seen.has(key)) continue;
          seen.add(key);
          yield next;
        }
      }
    }
  }

  /** Lets it resolve; what is asked of me is answered as the line has it. */
  private *resolves(g: GameState, m: Told, i: number, until = 0): Generator<GameState> {
    let n = 0;
    while (g.pending || g.stack.length > until) {
      if (n++ > (m.chance === 'pact' ? 400 : 60)) return; // (Tainted Pact asks for each card)
      const p = g.pending;
      if (!p) { g = must(g, { type: 'pass', player: g.priority! }); continue; }
      if (p.player !== ME) { g = plainly(g); continue; }
      const back = this.home(g);
      if (back) { g = back; continue; }
      const card = (id: ObjectId): string => g.objects[id]!.card;
      if (p.kind === 'search' && !p.candidates.length) { g = must(g, { type: 'choose', player: ME, answer: { kind: 'search', objects: [] } }); continue; }
      if (p.kind === 'search') {
        const graves = (c: number): boolean => this.sheet(c) === 'tutor' && this.model.sheets[c]!.dest === 2;
        const wants = m.op === 'cast' && m.chance === 'discard' ? [this.name(m.b)] : m.b < 200 && m.op === 'cast' && this.sheet(m.a) === 'beseech' ? [this.name(m.b), ...(graves(m.b) ? [this.model.study.star] : [])] : this.sheet(m.a) === 'tutor' && this.model.sheets[m.a]!.dest === 2 ? [this.model.study.star] : this.wanted(g, i);
        const ids = wants.map((w) => p.candidates.find((id) => card(id) === w)).filter((x): x is ObjectId => Boolean(x));
        // Or nothing in particular, if what is wanted is found by another once Lion's Eye Diamond has emptied the hand: a blue card, to pay for Force of Will.
        const lost = this.moves.slice(i + 1).some((x) => x.op === 'led' || (x.c > 0 && x.c < 4));
        const any = p.candidates.find((id) => this.of(g, id)?.blue && !this.of(g, id)!.protect && !ids.includes(id)) ?? p.candidates.find((id) => card(id) !== this.model.study.star) ?? p.candidates[0]!;
        if (!ids.length || lost) ids.push(any);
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
      if (m.op === 'chain' && p.kind === 'choose_objects') {
        // A land for another copy: one that is tapped; none once all are back that should be.
        const back = g.zones.hand[ME]!.filter((id) => this.of(g, id)?.kind === 'rock' && this.of(g, id)!.useful).length, land = back < m.c ? p.candidates.find((id) => g.objects[id]!.tapped) : undefined;
        g = must(g, { type: 'choose', player: ME, answer: { kind: 'choose_objects', objects: land ? [land] : [] } });
        continue;
      }
      if (p.kind === 'may' && m.goal >= 0 && m.op !== 'none' && this.itself(m.goal)) { g = must(g, { type: 'choose', player: ME, answer: { kind: 'may', yes: false } }); continue; } // (Ad Nauseam: one card shows that it resolved)
      if (m.op === 'chain' && p.kind === 'may') { g = must(g, { type: 'choose', player: ME, answer: { kind: 'may', yes: true } }); continue; }
      if (m.chance === 'loot' && (p.kind === 'choose_objects' || p.kind === 'discard')) {
        // What is put back or discarded: the star, then what the line has no use for.
        const keep = this.later(i), hand = [...g.zones.hand[ME]!], n = p.kind === 'discard' ? p.count : p.max, star = this.model.study.star, last = this.model.goals[this.moves[this.moves.length - 1]!.goal];
        const use = (id: ObjectId): number => (card(id) === star ? (this.model.sheets.some((s) => s.goal === last && s.kind === 'show') ? 3 : 0) : keep.has(card(id)) ? 2 : 1);
        const gone = hand.sort((a, b) => use(a) - use(b)).slice(0, n);
        g = must(g, { type: 'choose', player: ME, answer: p.kind === 'discard' ? { kind: 'discard', objects: gone } : { kind: 'choose_objects', objects: gone } });
        continue;
      }
      if (p.kind === 'cast_free') g = stacked(g, ME, this.order); // (shuffled after the search)
      let ways = everyWay(g, ME, null, 40);
      if (m.op === 'chain' && p.kind === 'copy_targets') ways = ways.filter((a) => g.zones.battlefield.some((id) => g.objects[id]!.controller === ME && g.objects[id]!.tapped && this.of(g, id)?.kind === 'rock' && JSON.stringify(a).includes(`"${id}"`)));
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

  /** `onTop`: the first card of the next turn is one a tutor has put there. */
  private *ways(g: GameState, m: Told, i: number, onTop = false): Generator<GameState> {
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
        // The fullest opposing hand is as full as the line takes it to be (Jeska's Will; Windfall).
        const full = this.sheet(m.a) === 'jeska' ? this.model.settings.jeska : this.sheet(m.a) === 'wheel' ? this.model.sheets[m.a]!.n : 0;
        while (full && g.zones.hand[FOES[0]]!.length !== full) g = g.zones.hand[FOES[0]]!.length > full ? must(g, { type: 'manual', player: ME, op: { kind: 'move', object: g.zones.hand[FOES[0]]![0]!, to: 'library', position: 'bottom' } }) : put(g, FOES[0], 'Island', 'hand');
        if (!named(g, ME, a, 'hand') && !named(g, ME, a, 'exile') && named(g, ME, a, 'battlefield')) { yield g; return; } // (cast already: granted)
        // Simian Spirit Guide: not cast, but exiled from the hand for its mana.
        const guide = this.sheet(m.a) === 'ritual' && legalActions(g, ME).find((x) => x.type === 'activate_mana' && x.object === named(g, ME, a, 'hand'));
        if (guide) { const next = this.tap(g, guide); if (next) yield next; return; }
        // Jeska's Will for the mana only, or for the three cards too.
        for (const s of this.casts(g, a, (x) => this.sheet(m.a) !== 'jeska' || (x.type === 'cast' && (x.modes?.length ?? 0) === (m.chance === 'exile' ? 2 : 1) && x.modes![0] === 0))) {
          let t = s;
          if (m.c > 0 && m.c < 4) for (let n = 0; t.pending?.player === ME && n < 4; n++) t = this.home(t) ?? plainly(t);
          if (m.c > 0 && m.c < 4) { const led = this.led(t, m.c - 1); if (!led) continue; t = led; }
          for (const r of this.resolves(t, m, i)) {
            // Jeweled Amulet is given its mana at once: any kind there is.
            if (a === 'Jeweled Amulet') for (const c of this.activates(r, a)) yield* this.resolves(c, { ...m, b: 255 }, i);
            else yield m.chance === 'discard' ? this.lost(r, m) : r;
          }
        }
        return;
      }
      case 'goal': { yield* this.fought(this.activates(g, a), m, i); return; }
      case 'equip': case 'claw': {
        for (const s of this.activates(g, m.op === 'equip' ? 'Paradise Mantle' : a)) {
          // (Lion's Eye Diamond in answer to it, if the line has it so: the card isn't there yet.)
          const led = m.c > 0 && m.c < 4 ? this.led(s, m.c - 1) : null;
          if (led) yield* this.resolves(led, m, i);
          yield* this.resolves(s, m, i);
        }
        return;
      }
      case 'led': { const next = this.led(g, m.a); if (next) yield this.calm(next); return; } // (what Necropotence does with the cards discarded comes first)
      case 'recast': { for (const s of this.casts(g, this.model.study.commanders[m.a]!)) yield* this.resolves(s, m, i); return; }
      case 'trick': case 'daze': {
        const own = this.name(m.b);
        for (const s of this.casts(g, own)) {
          const spell = s.stack[s.stack.length - 1] as { object?: ObjectId };
          for (const t of this.casts(s, a, (x) => JSON.stringify(x).includes(`"${spell.object}"`) || m.op === 'daze')) yield* this.resolves(t, { ...m, op: 'trick' }, i);
        }
        return;
      }
      case 'chain': {
        // As many of my tapped rocks as the line has it, a land sacrificed for each after the first.
        const rocks = (t: GameState): number => t.zones.hand[ME]!.filter((id) => this.sheet(this.model.study.main.indexOf(t.objects[id]!.card)) === 'rock').length, had = rocks(g);
        const mine = g.zones.battlefield.filter((id) => g.objects[id]!.controller === ME && this.of(g, id)?.kind === 'rock');
        for (const s of this.casts(g, a, (x) => mine.some((id) => JSON.stringify(x).includes(`"${id}"`)))) for (const r of this.resolves(s, { ...m, b: 255, c: had + m.b }, i)) if (rocks(r) === had + m.b) yield r;
        return;
      }
      case 'end': case 'upkeep': {
        const necro = g.zones.battlefield.find((id) => g.objects[id]!.controller === ME && (this.of(g, id)?.flags ?? 0) & FLAG.necro && this.pays(g.objects[id]!.card));
        if (necro) for (let n = 0; n < this.model.settings.necroCards; n++) {
          const pay = legalActions(g, ME).find((x) => x.type === 'activate' && x.object === necro);
          if (!pay) return;
          g = this.calm(must(g, pay));
        }
        const fed = g.zones.battlefield.some((id) => g.objects[id]!.controller === ME && this.of(g, id)?.feed) && !m.drew.slice(12).length ? m.drew.length + Number(onTop) - 1 : 0;
        let next = this.until(g, m.op === 'upkeep' ? 'upkeep' : 'main1', this.later(i), fed);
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
      for (const kept of this.keeping(t)) {
        const u = aside(t, kept, -1);
        for (const a of uses(u, ME, name, 12)) if (a.type === 'activate' && a.ability === k) { const next = does(u, a); if (next) yield aside(next, kept, 1); }
      }
    }
  }

  /** The key spell is on the stack: a Counterspell for each protection the line claims, and the protection on top of it. */
  private *fought(keys: Iterable<GameState>, m: Told, i: number): Generator<GameState> {
    const goal = this.model.goals[m.goal] ?? '', own = this.key(m);
    const cards = this.model.protections.filter((p, k) => m.set >>> k & 1 && this.model.sheets.find((s) => s.name === p)!.kind !== 'board' && this.against(goal, p)).slice(0, 2);
    const layer = (g: GameState, k: number): GameState[] => {
      if (k >= cards.length) return [g];
      const foe = FOES[k % 2]!;
      const answer = this.against(goal, cards[k]!)!;
      let t = g;
      // What was set off by paying for it (City of Brass) comes first.
      const isKey = (e: { kind: string; object?: ObjectId; sourceName?: string }): boolean => (e.kind === 'spell' ? t.objects[e.object!]!.card : e.sourceName) === own;
      for (let n = 0; n < 24 && (t.pending || (t.stack.length > 1 && !isKey(t.stack[t.stack.length - 1] as never))); n++) t = t.pending ? plainly(t) : must(t, { type: 'pass', player: t.priority! }); // (Forbidden Orchard asks whose Spirit it is)
      for (let n = 0; n < 4 && t.priority !== ME && !t.pending; n++) t = must(t, { type: 'pass', player: t.priority! });
      if (t.pending || !t.stack.length) return [];
      if (!named(t, foe, answer, 'hand')) for (const z of ['library', 'graveyard'] as const) { const id = named(t, foe, answer, z); if (id) { t = must(t, { type: 'manual', player: ME, op: { kind: 'move', object: id, to: 'hand' } }); break; } }
      for (let n = 0; n < 4 && t.priority !== foe; n++) t = must(t, { type: 'pass', player: t.priority! });
      const low = t.stack.length;
      const key = t.stack[low - 1] as { object?: ObjectId };
      // Aimed at the key spell, or at the creature it is for.
      const aimed = [key.object, ...this.model.study.commanders.map((c) => named(t, ME, c, 'battlefield'))].filter((x) => x);
      const counter = uses(rich(t, [foe]), foe, answer, 12).find((x) => aimed.some((o) => JSON.stringify(x).includes(`"${o}"`)));
      if (!counter) return [];
      t = must(rich(t, [foe]), counter);
      for (let n = 0; n < 4 && t.priority !== ME; n++) t = must(t, { type: 'pass', player: t.priority! });
      const out: GameState[] = [], theirs = [...t.stack].reverse().map((e) => (e as { object?: ObjectId }).object).find((o) => o && t.objects[o]!.card === answer && t.objects[o]!.owner === foe); // (Rhystic Study may have something to say on top of it)
      for (const s of this.casts(t, cards[k]!, (x) => JSON.stringify(x).includes(`"${theirs}"`))) { // (Deflecting Swat could take the key spell itself for its target)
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
      for (const t of layer(g, 0)) for (const r of this.resolves(t, m, i)) if (this.itself(m.goal) ? named(r, ME, own, 'battlefield') || r.zones.hand[ME]!.length > t.zones.hand[ME]!.length : atWork(r, this.model.study.star)) { yield r; return; }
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

  /** An artifact that isn't a creature, for nothing: for an opponent to cast into a Mystic Remora. */
  private get trifle(): string { return this.model.study.main.find((n) => { const f = this.find(n)?.faces[0]; return f?.manaCost === '{0}' && f.types.join() === 'Artifact' && !f.supertypes.includes('Legendary') && !f.abilities.some((a) => a.kind === 'triggered'); }) ?? 'Welding Jar'; }

  /** The next player casts a spell that draws me cards (no more than `most`), and doesn't pay. */
  private feeds(g: GameState, most: number): GameState | null {
    const foe = FOES[0], mine = g.zones.battlefield.map((id) => (g.objects[id]!.controller === ME ? this.of(g, id)?.feed : undefined)).filter((f) => f);
    const name = mine.length > most ? 'Ornithopter' : this.trifle, had = g.zones.hand[ME]!.length;
    if (!named(g, foe, name, 'library') && !named(g, foe, name, 'hand')) return null;
    if (!named(g, foe, name, 'hand')) g = must(g, { type: 'manual', player: foe, op: { kind: 'move', object: named(g, foe, name, 'library')!, to: 'hand' } });
    const cast = legalActions(g, foe).find((a) => a.type === 'cast' && g.objects[a.object]!.card === name);
    if (!cast) return null;
    g = must(g, cast);
    for (let n = 0; n < 60 && (g.stack.length || g.pending); n++) {
      const p = g.pending;
      g = !p ? must(g, { type: 'pass', player: g.priority! }) : p.kind === 'pay' ? must(g, { type: 'choose', player: p.player, answer: { kind: 'pay', pay: false } }) : p.kind === 'may' && p.player === ME ? must(g, { type: 'choose', player: ME, answer: { kind: 'may', yes: true } }) : plainly(g);
    }
    return g.zones.hand[ME]!.length > had ? g : null;
  }

  /** Nothing happens until that step of my next turn, but for the spells that bring me `fed` cards. */
  private until(g: GameState, step: 'upkeep' | 'main1', keep: ReadonlySet<string> = new Set(), fed = 0): GameState | null {
    const turn = g.turn;
    for (let i = 0; i < 400; i++) {
      if (fed > 0 && g.active === FOES[0] && g.step === 'main1' && g.priority === FOES[0] && !g.pending && !g.stack.length) {
        const had = g.zones.hand[ME]!.length, next = this.feeds(g, fed);
        if (!next) return null;
        fed -= next.zones.hand[ME]!.length - had;
        g = next;
        continue;
      }
      if (g.active === ME && g.step === step && g.priority === ME && !g.pending && !g.stack.length && (g.turn > turn || (step === 'main1' && i > 0))) return g;
      if (g.pending?.kind === 'discard_to_hand_size' && g.pending.player === ME) {
        // (The star first, unless the line wants him in the hand: he may come back from the graveyard. Blue cards last: one may have to pay for a Force of Will.)
        const use = (id: ObjectId): number => (keep.has(g.objects[id]!.card) ? 2 : g.objects[id]!.card === this.model.study.star ? -1 : this.of(g, id)?.blue ? 1 : 0), hand = [...g.zones.hand[ME]!].sort((a, b) => use(a) - use(b));
        g = must(g, { type: 'choose', player: ME, answer: { kind: 'discard_to_hand_size', objects: hand.slice(0, g.pending.count) } });
      } else if (g.pending?.kind === 'pay' && g.pending.x && g.pending.player === ME && keep.size) {
        g = must(g, { type: 'choose', player: ME, answer: { kind: 'pay', pay: true, x: this.model.settings.necroCards } });
      } else g = g.pending ? plainly(g) : must(g, { type: 'pass', player: g.priority! });
    }
    return null;
  }
}

import { apply, applyInPlace, casts, chars, hasKeyword, hasType, manaAbilities, manaMade, parseManaCost, withStableChars, type Action, type ChoiceAnswer, type GameObject, type GameState, type ObjectId } from '@mtg/engine';
import { copy, decide, plainAnswers, priorityMenu, stepOf, takeAgain, type LoopStep, type Question, type Reply } from '@mtg/host';
import type { AddManaEffect, CardDef } from '@mtg/schema';

/**
 * The search behind `lines.ts`: from a shuffle, the turns of one player who is left alone, played out over all the ways that
 * look worth it at once (a beam search). At each step every kept position is carried on by everything it could do, positions
 * that come to the same are one, and the most promising go on; a turn's best endings are where the next turn starts.
 *
 * What looks promising is judged by what a combo deck is after: the cards of a combo in reach, the mana to play them, cards
 * and mana to go on with, and — with a combo together — how far it has got. That is only a way to look: whatever is found was
 * played by the engine, action by action.
 */

export const HERO = 'you';

/** Which of the hero's turns it is, or the last there was: a turn more, right after another, is part of the same one. */
export function roundOf(g: GameState): number {
  const others = Math.max(0, ...g.order.map((p) => (p === HERO ? 0 : (g.players[p]!.turnsBegun ?? 0))));
  return g.active === HERO ? others + 1 : others;
}

export interface SolveOptions {
  /** The last of the hero's turns looked at. */
  turns: number;
  /** Positions kept at each step; and how many endings of a turn the next one starts from. */
  width: number;
  /** When to stop (performance.now()). */
  until: number;
  /** Sets of cards that win together. */
  combos: readonly (readonly string[])[];
  /** How much each thing counts (PLAIN_TASTE): another look with another taste sees other lines. */
  taste?: Taste;
}

export interface Taste {
  near: number;
  now: number;
  later: number;
  hand: number;
  board: number;
  graveyard: number;
}
export const PLAIN_TASTE: Taste = { near: 1, now: 1, later: 1, hand: 1, board: 1, graveyard: 1 };

export interface Solved {
  /** The actions of the win, or of the most promising game there was without one. */
  log: Action[];
  won: boolean;
  /** Positions looked at. */
  positions: number;
  /** Whether everything the width allows was looked at before the time was up. */
  complete: boolean;
}

/** What was done, newest first. */
interface Chain {
  action: Action;
  before: Chain | null;
}
/** The hero's latest steps, newest first, for seeing a loop. */
interface Steps {
  step: LoopStep;
  before: Steps | null;
  n: number;
}
interface Node {
  g: GameState;
  log: Chain | null;
  steps: Steps | null;
  /** How promising it is. */
  value: number;
  /** The turn it is being played out in (`GameState.turn`): one of another turn is an ending. */
  turn: number;
  /** Which position it is, and which it comes from. */
  id: number;
  from: number;
}

export function solve(root: GameState, opts: SolveOptions): Solved {
  const judge = new Judge(root, opts.combos, opts.turns, opts.taste ?? PLAIN_TASTE);
  let positions = 0;
  let win: Node | null = null;
  let best: Node | null = null;
  const late = (): boolean => performance.now() > opts.until;

  const node = (g: GameState, log: Chain | null, steps: Steps | null, turn = g.turn): Node => {
    positions++;
    const n: Node = { g, log, steps, id: positions, from: 0, turn, value: g.over ? (g.winner === HERO ? Infinity : -Infinity) : judge.value(g) };
    if (n.value === Infinity) win ??= n;
    if (n.value !== -Infinity && (!best || n.value > best.value)) best = n;
    return n;
  };

  /** The position after an action and whatever follows from it without the hero having anything to say. */
  const after = (from: Node, action: Action): Node | null => {
    let { log, steps } = from;
    let g = copy(from.g);
    const act = (a: Action, mine: boolean): boolean => {
      const step = mine ? stepOf(g, a) : null;
      let done = false;
      try {
        done = applyInPlace(g, a) !== null;
      } catch (err) {
        // A card that lay still was moved (`rest`).
        if (!(err instanceof TypeError)) throw err;
      }
      if (!done) {
        // (Refused, or a question comes with it, or it needs cards of its own: the state is spoiled, so from where it started again.)
        g = replay(wake(from.g), from.log, log);
        const r = apply(g, a);
        if (!r.ok) return false;
        g = r.state;
      }
      log = { action: a, before: log };
      if (step) steps = { step, before: steps, n: (steps?.n ?? 0) + 1 };
      return true;
    };
    if (!act(action, true)) return null;
    for (let guard = 0; guard < 400 && !g.over; guard++) {
      const p: GameState['pending'] = g.pending;
      if (p) {
        if (p.player === HERO) break;
        if (!plainAnswers(g, p).some((answer: ChoiceAnswer) => act({ type: 'choose', player: p.player, answer }, false))) return null;
      } else if (g.stack.length && g.priority === HERO && !judge.mayRespond(g)) {
        if (!act({ type: 'pass', player: HERO }, true)) return null;
      } else break;
    }
    rest(g);
    return node(g, log, steps, from.turn);
  };

  /** Passes until the next turn is somebody's to play. */
  const endTurn = (from: Node): Node | null => {
    let n: Node | null = from;
    for (let guard = 0; guard < 60 && n && !n.g.over && n.g.turn === from.turn; guard++) {
      const p: GameState['pending'] = n.g.pending;
      if (!p) n = after(n, { type: 'pass', player: HERO });
      else {
        const answer: ChoiceAnswer | undefined = plainAnswers(n.g, p)[0];
        n = answer ? after(n, { type: 'choose', player: p.player, answer }) : null;
      }
    }
    return n && n.g.turn !== from.turn ? n : null;
  };

  const next = (from: Node, seen: Set<string>, keep: Node[]): void => {
    try {
      carryOn(from, seen, keep);
    } catch (err) {
      if (!(err instanceof TypeError)) throw err;
      // (What could be done was looked into by doing it, and that moved a card deep in a library.)
      carryOn({ ...from, g: wake(from.g) }, seen, keep);
    }
  };

  const carryOn = (from: Node, seen: Set<string>, keep: Node[]): void => {
    said = 0;
    const take = (n: Node | null): void => {
      if (!n || n.value === -Infinity) return;
      // (Asked the same thing again is another question: the second copy of a storm.)
      const key = judge.key(n.g) + (n.g.pending ? `|${answers(n.log)}` : '');
      if (seen.has(key)) return;
      seen.add(key);
      if (n.g.pending) return answered(n, take);
      n.from = from.id;
      keep.push(n);
    };
    const { g } = from;
    // Round it goes: what was done twice in a row can be done many times.
    const again = loop(from);
    if (again) take(again);
    if (win) return;
    if (g.pending) return answered(from, take);
    for (const item of judge.worthDoing(g, priorityMenu(g, HERO, undefined, true))) {
      said = 0;
      for (const a of choices(() => decide(g, HERO, [], true, [item]), g, judge)) {
        take(after(from, a));
        if (win) return;
      }
    }
  };

  /**
   * What comes with an action to be said (targets for a trigger, a card to find) is said before the outcomes are compared: half
   * way through, everything looks worse than it is.
   */
  let said = 0;
  const answered = (from: Node, take: (n: Node | null) => void): void => {
    if (++said > 400 || late()) return;
    const asked = from.g.pending!;
    const kind = asked.kind;
    let all = choices(() => decide(from.g, HERO), from.g, judge);
    // A card is always taken while there are cards to spare; the last ones, only by who wins without a library.
    if (asked.kind === 'may' && /^draw\b/.test(asked.text)) {
      const spare = from.g.zones.library[HERO]!.length > 12;
      if (spare || !judge.empties) all = all.filter((a) => a.type === 'choose' && a.answer.kind === 'may' && a.answer.yes === spare);
    }
    // The same question again (each copy of a storm): the same answer again. But a yes is still a yes the tenth time, and a
    // loop that has made enough creatures has to be got out of.
    const last = lastSaid(from.log, kind);
    const out = Boolean(last) && kind === 'copy_targets' && judge.enough(from.g);
    if (last && kind !== 'may' && !out) {
      const words = (a: Action): string => (a.type === 'choose' ? JSON.stringify(a.answer).replace(/o\d+/g, (id) => from.g.objects[id]?.card ?? '') : '');
      const same = words(last);
      all = [all.find((a) => words(a) === same) ?? all[0]!];
    }
    for (const a of all) {
      const n = after(from, a);
      take(n);
      if (win || (out && n)) return;
    }
  };

  const loop = (from: Node): Node | null => {
    const k = repeats(from.steps);
    if (!k) return null;
    const round: LoopStep[] = [];
    for (let s = from.steps, i = 0; s && i < k; s = s.before, i++) round.unshift(s.step);
    let n: Node = from;
    // (What `after` passes by itself is in the loop too.)
    const own = round.filter((s) => s.action.type !== 'pass');
    for (let times = 0; times < 100; times++) {
      for (const step of own) {
        if (Boolean(n.g.pending) !== (step.action.type === 'choose')) {
          if (step.action.type === 'choose') continue;
          return n === from ? null : { ...n, steps: null };
        }
        // A choice is made afresh: another card is scried each time.
        const a = step.action.type === 'choose' && !plain(step.action) ? choices(() => decide(n.g, HERO), n.g, judge)[0] : takeAgain(n.g, step);
        const m = a ? after(n, a) : null;
        if (!m || m.value === -Infinity) return n === from ? null : { ...n, steps: null };
        n = m;
        if (n.g.over) return n;
      }
    }
    return { ...n, steps: null };
  };

  let front: Node[] = [node(root, null, null)];
  let complete = true;
  while (front.length && !win) {
    const seen = new Set<string>();
    const ends: Node[] = [];
    const over: { n: Node; value: number }[] = [];
    let layer = front;
    for (let depth = 0; depth < 200 && layer.length && !win; depth++) {
      const found: Node[] = [];
      for (const n of layer) {
        if (late()) {
          complete = false;
          break;
        }
        next(n, seen, found);
        if (win) break;
        // Any of these could be how the turn ends. (On the last turn too where another follows, or where that wins: nobody draws
        // from an empty library for long.)
        if (!n.g.pending && (roundOf(n.g) < opts.turns || judge.again(n.g) || n.g.order.some((p) => p !== HERO && !n.g.zones.library[p]!.length))) over.push({ n, value: judge.value(n.g, true) });
      }
      layer = found.filter((n) => (n.g.turn === n.turn ? true : (ends.push(n), false))).sort((a, b) => b.value - a.value);
      // With a hand like that the thing is to get on with it.
      layer = varied(layer, layer.length && judge.flood(layer[0]!.g) ? Math.ceil(opts.width / 3) : opts.width);
      if (late()) {
        complete = false;
        break;
      }
    }
    if (win) break;
    const ended = new Set<string>();
    for (const { n } of over.sort((a, b) => b.value - a.value).slice(0, opts.width)) {
      const e = endTurn(n);
      if (win) break;
      const key = e && judge.key(e.g);
      if (e && !ended.has(key!)) ends.push(e);
      if (key) ended.add(key);
    }
    front = ends.filter((n) => roundOf(n.g) <= opts.turns).sort((a, b) => b.value - a.value).slice(0, Math.max(4, Math.ceil(opts.width / 2))).map((n) => ({ ...n, turn: n.g.turn }));
    if (late() && !win) break;
  }
  const out = (win ?? best) as Node | null;
  const log: Action[] = [];
  for (let c = out?.log ?? null; c; c = c.before) log.push(c.action);
  return { log: log.reverse(), won: Boolean(win), positions, complete };
}

/**
 * Most of a state is cards that lie where they are: in libraries (but for the top ones), graveyards, exile, other players' hands.
 * Those are frozen, so that copies of the state share them; whatever does move one finds out (`wake`).
 */
function rest(g: GameState): void {
  const still = (id: ObjectId): void => {
    const o = g.objects[id]!;
    // (One that something is still noted on stays as it is.)
    if (Object.isFrozen(o)) return;
    for (const k in o) {
      const v = (o as unknown as Record<string, unknown>)[k];
      if (typeof v === 'object' && v !== null && k !== 'counters') return;
    }
    Object.freeze(o.counters);
    Object.freeze(o);
  };
  for (const p of g.order) {
    const ids = g.zones.library[p]!;
    const awake = p === HERO ? 8 : 3;
    for (let i = 0; i < ids.length; i++) {
      if (i >= awake) still(ids[i]!);
      else {
        const o = g.objects[ids[i]!]!;
        if (Object.isFrozen(o)) g.objects[o.id] = { ...o, counters: { ...o.counters } };
      }
    }
    g.zones.graveyard[p]!.forEach(still);
    if (p !== HERO) g.zones.hand[p]!.forEach(still);
  }
  g.zones.exile.forEach(still);
}

/** The same state with cards of its own. */
function wake(g: GameState): GameState {
  const objects = { ...g.objects };
  for (const id in objects) if (Object.isFrozen(objects[id])) objects[id] = { ...objects[id]!, counters: { ...objects[id]!.counters } };
  return { ...g, objects };
}

/** How many questions have been answered since something was last done. */
function answers(log: Chain | null): number {
  let n = 0;
  for (let c = log; c && (c.action.type === 'choose' || c.action.type === 'pass'); c = c.before) if (c.action.type === 'choose') n++;
  return n;
}

/** The hero's answer to a question of this kind, if that was the last thing the hero did but for passing and naming targets. */
function lastSaid(log: Chain | null, kind: string): Action | null {
  for (let c = log; c; c = c.before) {
    if (c.action.type === 'pass') continue;
    if (c.action.type !== 'choose' || c.action.player !== HERO) return null;
    if (c.action.answer.kind === kind) return c.action;
    if (c.action.answer.kind !== 'trigger_targets') return null;
  }
  return null;
}

/** A state again from an earlier one and what was done since. */
function replay(from: GameState, at: Chain | null, to: Chain | null): GameState {
  const list: Action[] = [];
  for (let c = to; c && c !== at; c = c.before) list.push(c.action);
  let g = from;
  for (const a of list.reverse()) {
    const r = apply(g, a);
    if (!r.ok) throw new Error(`a line didn't replay: ${r.error}`);
    g = r.state;
  }
  return g;
}

/** A yes or a no, the same each time; a choice of cards isn't. */
const plain = (a: Action): boolean => a.type === 'choose' && !/"o\d+"/.test(JSON.stringify(a.answer));
/** The first `n` of a sorted list, but not all from one parent: what looks best now needn't be what comes to something. */
function varied(sorted: readonly Node[], n: number): Node[] {
  const most = Math.max(3, Math.ceil(n / 4));
  const of = new Map<number, number>();
  const out: Node[] = [];
  const rest: Node[] = [];
  for (const x of sorted) {
    if (out.length >= n) break;
    const k = of.get(x.from) ?? 0;
    (k < most ? out : rest).push(x);
    of.set(x.from, k + 1);
  }
  return [...out, ...rest.slice(0, n - out.length)];
}

/** A step for telling a loop by: of a choice of cards only what sort it was. */
const shape = (s: LoopStep): string => (s.action.type === 'choose' && !plain(s.action) ? `choose ${s.action.answer.kind}` : s.text);

/** How many of the last steps are the same as those before them. */
function repeats(steps: Steps | null): number {
  const last: LoopStep[] = [];
  for (let s = steps; s && last.length < 36; s = s.before) last.push(s.step);
  for (let k = 1; 2 * k <= last.length; k++) {
    let same = true;
    for (let i = 0; i < k && same; i++) same = shape(last[i]!) === shape(last[i + k]!);
    if (same && last.slice(0, k).some((s) => s.action.type !== 'pass' && s.action.type !== 'choose')) {
      // (A third time round, and it has been offered already.)
      const third = last.length >= 3 * k && last.slice(0, k).every((s, i) => shape(s) === shape(last[i + 2 * k]!));
      return third ? 0 : k;
    }
  }
  return 0;
}

/** The actions a decision can come to, as far as they are worth telling apart. */
function choices(ask: () => Generator<Question, Action, Reply>, g: GameState, judge: Judge): Action[] {
  const out: Action[] = [];
  const open: Reply[][] = [[]];
  while (open.length && out.length < 14) {
    const given = open.pop()!;
    // (What may be chosen is only read off the state.)
    withStableChars(g, () => {
      const asking = ask();
      let n = asking.next();
      for (const r of given) if (!n.done) n = asking.next(r);
      if (n.done) out.push(n.value);
      else for (const r of judge.replies(g, n.value).reverse()) open.push([...given, r]);
    });
  }
  return out;
}

const BEFORE_COMBAT: ReadonlySet<string> = new Set(['upkeep', 'draw', 'main1']);
const EMPTY_WINS = ["Thassa's Oracle", 'Laboratory Maniac', 'Jace, Wielder of Mysteries'];
const COUNTER = /^Counter target/m;
const IDS = /\[(o\d+)\]/;
const TUTOR = /[Ss]earch your library for (?:a|an|up to \w+|two|three) ([^.]*?)cards?\b/;

interface Mana {
  all: number;
  of: Record<string, number>;
}

/** What it takes to judge a position: which cards matter, and how close they are. */
class Judge {
  private readonly pieces: Set<string>;
  /** Whether how many spells are cast matters by itself. */
  private readonly storm: boolean;
  /** Whether the deck has something that wins without a library. */
  readonly empties: boolean;
  /** The colors the combos' cards cost. */
  private readonly pips: Set<string>;
  private readonly tutors = new Map<string, (d: CardDef) => boolean>();
  /**
   * `spent`: a piece that does what it is there for as it enters is no use on the battlefield already. `attacks`: what it makes is
   * creatures, which win by attacking: it has to come before combat.
   */
  private readonly combos: { names: string[]; defs: CardDef[]; spent: boolean[]; attacks: boolean }[];

  constructor(root: GameState, combos: readonly (readonly string[])[], private readonly turns: number, private readonly taste: Taste) {
    const own = new Map<string, CardDef>();
    for (const o of Object.values(root.objects)) if (o.owner === HERO) own.set(root.cards[o.card]!.name, root.cards[o.card]!);
    this.combos = combos.filter((c) => c.every((n) => own.has(n))).map((names) => ({
      names: [...names],
      defs: names.map((n) => own.get(n)!),
      // (Unless something there makes copies of it.)
      spent: names.map((n) => !names.includes('Kiki-Jiki, Mirror Breaker') && /When (?:this creature|~|[^,.]{3,40}) enters/.test(own.get(n)!.faces[0]!.oracle)),
      attacks: names.some((n) => /token that's a copy|copy of target/.test(own.get(n)!.faces[0]!.oracle)),
    }));
    this.pieces = new Set(this.combos.flatMap((c) => c.names));
    this.storm = Object.values(root.objects).some((o) => o.owner === HERO && o.commander && /[Ww]henever you cast/.test(root.cards[o.card]!.faces[0]!.oracle));
    this.empties = EMPTY_WINS.some((n) => own.has(n));
    this.pips = new Set(this.combos.flatMap((c) => c.defs.flatMap((d) => d.faces[0]!.manaCost.match(/[WUBRG]/g) ?? [])));
    for (const d of own.values()) {
      const m = TUTOR.exec(d.faces.map((f) => f.oracle).join('\n'));
      if (!m || /basic|land\b/i.test(m[1]!)) continue;
      const kinds = ['artifact', 'enchantment', 'creature', 'instant', 'sorcery', 'planeswalker'].filter((k) => m[1]!.toLowerCase().includes(k));
      this.tutors.set(d.name, (x) => !kinds.length || x.faces.some((f) => f.types.some((t) => kinds.includes(t.toLowerCase()))));
    }
  }

  private name(g: GameState, id: ObjectId): string {
    return g.cards[g.objects[id]!.card]!.name;
  }

  /** What cards are worth to have, in this state: a card of a combo more, the more of the rest of it is at hand. */
  private worths(g: GameState): (id: ObjectId) => number {
    const held = new Set([...g.zones.hand[HERO]!, ...g.zones.battlefield, ...g.zones.command].flatMap((id) => (g.objects[id]!.owner === HERO ? [this.name(g, id)] : [])));
    const known = new Map<string, number>();
    const worth = (d: CardDef): number => {
      if (this.pieces.has(d.name)) return this.combos.reduce((n, c) => Math.max(n, c.names.includes(d.name) ? 20 + (10 * c.names.filter((x) => x !== d.name && held.has(x)).length) / c.names.length : 0), 0);
      if (this.tutors.has(d.name)) return 14;
      const f = d.faces[0]!;
      // A land for the colors the combos take; no land that only turns into one.
      if (f.types.includes('Land')) return 4 + 0.5 * [...this.pips].filter((c) => f.abilities.some((a) => a.kind === 'activated' && a.mana && JSON.stringify(a.effects).match(new RegExp(`"${c}"|anyColor`)))).length;
      if (f.abilities.some((a) => a.kind === 'activated' && a.mana)) return 10 - d.cmc;
      return /[Dd]raw|Add \{/.test(f.oracle) ? 7 : 2;
    };
    return (id) => {
      const d = g.cards[g.objects[id]?.card ?? ''];
      if (!d) return 0;
      if (!known.has(d.name)) known.set(d.name, worth(d));
      return known.get(d.name)!;
    };
  }

  /** How promising a position is; `ending`: if the turn ends here, and what mana there is goes unused. */
  value(g: GameState, ending = false): number {
    return withStableChars(g, () => this.weigh(g, ending));
  }

  private weigh(g: GameState, ending: boolean): number {
    const me = g.players[HERO]!;
    if (me.lost) return -Infinity;
    const where = new Map<string, GameObject['zone']>();
    const tutors: CardDef[] = [];
    const see = (ids: readonly ObjectId[], zone: GameObject['zone']): void => {
      for (const id of ids) {
        const o = g.objects[id]!;
        if (o.owner !== HERO && o.controller !== HERO) continue;
        const d = g.cards[o.card]!;
        if (!where.has(d.name)) where.set(d.name, zone);
        if (zone === 'hand' && this.tutors.has(d.name)) tutors.push(d);
      }
    };
    see(g.zones.battlefield, 'battlefield');
    see(g.stack.flatMap((e) => (e.kind === 'spell' ? [e.object] : [])), 'stack');
    see(g.zones.hand[HERO]!, 'hand');
    see(g.zones.command, 'command');
    see(g.zones.graveyard[HERO]!, 'graveyard');
    // The cards the turns to come will bring: the shuffle is known, so they are as good as found, only later.
    const own = roundOf(g);
    const coming = new Map<string, number>();
    g.zones.library[HERO]!.slice(0, Math.max(0, this.turns - own)).forEach((id, i) => {
      const name = this.name(g, id);
      if (!coming.has(name)) coming.set(name, i + 1);
    });
    const breach = where.get('Underworld Breach') === 'battlefield' && !ending;
    // A library that is all but gone wins with one of these, and loses without.
    const library = g.zones.library[HERO]!.length;
    const last = library > 4 ? 0 : EMPTY_WINS.some((n) => ['hand', 'stack', 'command', ...(breach ? ['graveyard'] : [])].includes(where.get(n) ?? '')) || g.stack.some((e) => e.kind === 'ability' && EMPTY_WINS.includes(e.sourceName)) ? 90 : -60;
    const { now, later } = this.mana(g);
    const playing = g.active === HERO && !ending;
    const ready = playing ? now.all : 0;
    const left = this.turns - own;
    const graveyard = g.zones.graveyard[HERO]!.length;

    // The combo that is nearest: a card for each piece that is missing, a step for one a tutor could find, and the mana it all takes.
    let near = 0;
    for (const c of this.combos) {
      let missing = 0;
      let found = 0;
      let cost = 0;
      let wait = 0;
      const pips: Record<string, number> = {};
      const spare = [...tutors];
      c.defs.forEach((d, i) => {
        const at = where.get(c.names[i]!);
        if (at === 'stack' || (at === 'battlefield' && !c.spent[i])) return;
        cost += d.cmc;
        for (const p of d.faces[0]!.manaCost.match(/[WUBRG]/g) ?? []) pips[p] = (pips[p] ?? 0) + 1;
        if (at === 'hand' || at === 'command' || (at === 'graveyard' && breach && !c.spent[i])) return;
        const soon = coming.get(c.names[i]!);
        if (soon) {
          wait = Math.max(wait, soon);
          return;
        }
        const k = spare.findIndex((t) => this.tutors.get(t.name)!(d));
        if (k < 0) missing++;
        else {
          found++;
          cost += spare[k]!.cmc;
          spare.splice(k, 1);
        }
      });
      // What stands in the way of paying for it: in this turn, or in one to come (a land more each).
      const off = (m: Mana, more: number): number => 4 * Math.min(8, Math.max(0, cost - m.all - more)) + 5 * Object.entries(pips).reduce((n, [c, k]) => n + Math.max(0, k - (m.of[c] ?? 0)), 0);
      const pay = Math.min(playing && !wait && (!c.attacks || BEFORE_COMBAT.has(g.step)) ? off(now, 0) : Infinity, left > 0 ? 8 * Math.max(1, wait) + off(later, Math.max(1, wait)) : Infinity, 120);
      near = Math.max(near, 100 - 25 * missing - 6 * found - pay - cost);
    }

    let foes = 0;
    for (const p of g.order) {
      if (p === HERO) continue;
      const f = g.players[p]!;
      foes += f.lost ? 60 : 40 - Math.min(40, f.life) + 0.6 * (100 - g.zones.library[p]!.length) + 4 * f.poison;
    }
    // Before combat, what could attack: a table's worth of damage is as good as done.
    let strike = 0;
    if (!ending) {
      const { power, life } = this.attack(g);
      strike = 0.4 * Math.min(power, life) + (power >= life ? 60 - g.stack.length : 0);
    }
    const board = g.zones.battlefield.filter((id) => g.objects[id]!.controller === HERO).length;
    const w = this.taste;
    const tokens = g.zones.battlefield.reduce((n, id) => n + (g.objects[id]!.controller === HERO && g.objects[id]!.token ? 0.5 : 0), 0);
    return (
      w.near * near + last + strike + foes + tokens + (this.again(g) ? 40 : 0) + 0.05 * Math.min(40, me.life) +
      w.now * 1.5 * Math.min(ready, 20) + 0.05 * Math.min(ready, 200) +
      w.later * 3 * Math.min(later.all, 10) +
      w.hand * 2.5 * g.zones.hand[HERO]!.length +
      w.board * board +
      (breach ? w.graveyard * 1.5 * graveyard + 2 * casts(g).length : 0.1 * graveyard)
    );
  }

  /** The damage the hero's creatures could still do this turn, and the life the others have left. */
  private attack(g: GameState): { power: number; life: number } {
    const life = g.order.reduce((n, p) => n + (p === HERO || g.players[p]!.lost ? 0 : g.players[p]!.life), 0);
    let power = 0;
    if (g.active === HERO && BEFORE_COMBAT.has(g.step)) {
      for (const id of g.zones.battlefield) {
        const o = g.objects[id]!;
        if (o.controller !== HERO || o.tapped || !hasType(g, o, 'Creature') || (o.sick && !hasKeyword(g, o, 'haste'))) continue;
        power += Math.max(0, chars(g, o).power);
      }
    }
    return { power, life };
  }

  /** Whether there are creatures enough: an attack now would do for everybody, or there are so many that more change nothing. */
  enough(g: GameState): boolean {
    if (this.asked?.g !== g) {
      const { power, life } = withStableChars(g, () => this.attack(g));
      this.asked = { g, enough: power >= life || g.zones.battlefield.reduce((n, id) => n + (g.objects[id]!.token && g.objects[id]!.controller === HERO ? 1 : 0), 0) >= (g.active === HERO && g.step === 'main1' ? 80 : 20) };
    }
    return this.asked.enough;
  }
  private asked: { g: GameState; enough: boolean } | null = null;

  /** Mana that could be made now, and in a turn to come: how much, and how much of it could be of each color. */
  mana(g: GameState): { now: Mana; later: Mana } {
    const me = g.players[HERO]!;
    const now: Mana = { all: 0, of: {} };
    const later: Mana = { all: 0, of: {} };
    const add = (m: Mana, n: number, colors: Iterable<string>): void => {
      m.all += n;
      for (const c of colors) m.of[c] = (m.of[c] ?? 0) + n;
    };
    for (const [c, n] of Object.entries(me.pool)) if (n) add(now, n, [c]);
    for (const r of me.restricted ?? []) add(now, r.amount, [r.color]);
    for (const id of g.zones.battlefield) {
      const o = g.objects[id]!;
      if (o.controller !== HERO) continue;
      let most = 0;
      let once = 0;
      const colors = new Set<string>();
      manaAbilities(g, o).forEach((ab, i) => {
        const made = ab.effects.find((e) => e.type === 'add_mana') as AddManaEffect | undefined;
        if (!made || (ab.cost.other ?? []).some((c) => c.type !== 'sacrifice_self' && c.type !== 'pay_life')) return;
        const { amount, now: open } = made.times || made.combination || ab.oncePerTurn ? manaMade(g, HERO, id, i) : { amount: made.anyColor ?? Math.max(0, ...(made.options ?? []).map((m) => m.length)), now: true };
        const n = amount - (ab.cost.mana && parseManaCost(ab.cost.mana).generic > 0 ? 1 : 0);
        // What takes no tapping comes on top of what does, and is there whatever is tapped.
        if (ab.oncePerTurn && !ab.cost.tap) {
          once += n;
          if (open) add(now, n, made.combination?.colors ?? []);
        } else most = Math.max(most, n);
        for (const c of made.combination ? made.combination.colors : made.anyColor ? 'WUBRG' : (made.options ?? []).flat()) colors.add(c);
      });
      if (once) add(later, once, colors);
      if (!most) continue;
      const f = g.cards[o.card]!.faces[0]!;
      if (!o.tapped && !(o.sick && f.types.includes('Creature'))) add(now, most, colors);
      if (!(o.tapped && /doesn't untap during your untap step/.test(f.oracle))) add(later, most, colors);
    }
    return { now, later };
  }

  /** Two positions with the same key come to the same. */
  key(g: GameState): string {
    const me = g.players[HERO]!;
    const text = (id: ObjectId): string => {
      const o = g.objects[id]!;
      return `${o.card}${o.tapped ? '*' : ''}${o.sick ? '~' : ''}${o.controller === HERO ? '' : '!'}${Object.entries(o.counters).map(([k, n]) => `${k}${n}`).join('')}${o.attachedTo ? '+' : ''}${o.copyOf ? `=${o.copyOf.card}` : ''}`;
    };
    const names = (ids: readonly ObjectId[]): string => ids.map((id) => g.objects[id]!.card).sort().join();
    const p = g.pending;
    return [
      g.turn, g.step, g.stack.map((e) => (e.kind === 'spell' ? g.objects[e.object]!.card : `${e.sourceName}:${e.text.length}`)).join(),
      p ? JSON.stringify({ ...p, candidates: undefined }).replace(/o\d+/g, (id) => g.objects[id]?.card ?? '') : '',
      g.zones.battlefield.map(text).sort().join(), names(g.zones.hand[HERO]!), names(g.zones.graveyard[HERO]!), names(g.zones.exile.filter((id) => g.objects[id]!.owner === HERO)), g.zones.library[HERO]!.length, g.zones.library[HERO]!.slice(0, 4).map((id) => g.objects[id]!.card).join(), g.zones.library[HERO]!.slice(-4).map((id) => g.objects[id]!.card).join(),
      Object.values(me.pool).join(), JSON.stringify(me.restricted ?? 0), me.life, me.landsPlayedThisTurn, breaks(g), g.order.map((o) => (o === HERO ? '' : `${g.players[o]!.life}/${g.zones.library[o]!.length}/${g.players[o]!.lost}`)).join(),
    ].join('|');
  }

  /** Whether there may be something to do before what is on the stack resolves: a Lion's Eye Diamond, a flash card of a combo. */
  mayRespond(g: GameState): boolean {
    const top = g.stack[g.stack.length - 1]!;
    if (top.controller !== HERO) return false;
    const of = top.kind === 'spell' ? this.name(g, top.object) : top.sourceName;
    if (!this.flood(g) && g.zones.battlefield.some((id) => g.objects[id]!.controller === HERO && !g.objects[id]!.tapped && this.name(g, id) === "Lion's Eye Diamond") && of !== "Lion's Eye Diamond") return true;
    // A counterspell is a spell too, if only there is something to counter.
    if (top.kind === 'spell' && this.storm && this.flood(g)) return true;
    const partners = this.combos.filter((c) => c.names.includes(of));
    return partners.some((c) => g.zones.hand[HERO]!.some((id) => {
      const d = g.cards[g.objects[id]!.card]!;
      return d.name !== of && c.names.includes(d.name) && d.faces.some((f) => f.types.includes('Instant') || f.keywords.some((k) => k.id === 'flash'));
    }));
  }

  /** What is worth looking at of everything that could be done. */
  worthDoing(g: GameState, menu: { text: string; action: Action }[]): { text: string; action: Action }[] {
    const attack = g.step === 'main1' && g.zones.battlefield.some((id) => {
      const o = g.objects[id]!;
      return o.controller === HERO && !o.tapped && hasType(g, o, 'Creature') && (!o.sick || hasKeyword(g, o, 'haste'));
    });
    const worth = this.worths(g);
    const list = menu.filter(({ action: a }) => {
      // A turn is ended as a whole (endTurn); here passing is letting something resolve, or going to attack.
      if (a.type === 'pass') return g.stack.length > 0 || attack;
      if (g.stack.length) {
        const d = 'object' in a && typeof a.object === 'string' ? g.cards[g.objects[a.object]!.card]!.name : '';
        if (a.type === 'cast' && this.storm && this.flood(g) && COUNTER.test(g.cards[g.objects[a.object]!.card]!.faces[a.face ?? 0]!.oracle)) return true;
        return (a.type === 'cast' && this.pieces.has(d)) || (a.type === 'activate_mana' && d === "Lion's Eye Diamond");
      }
      if (a.type === 'activate_mana') return this.floats(g, a) && !(this.flood(g) && this.name(g, a.object) === "Lion's Eye Diamond");
      if (a.type === 'cast') {
        const o = g.objects[a.object]!;
        const d = g.cards[o.card]!;
        if (COUNTER.test(d.faces[a.face ?? 0]!.oracle)) return false;
        // With a combo to look for, what neither finds it, pays for it nor is part of it is left in the hand (a storm wants every spell).
        return !this.combos.length || this.storm || Boolean(o.commander) || worth(a.object) > 2;
      }
      return true;
    });
    if (!this.flood(g) || list.length <= 14) return list;
    // More than there is time to look at: the cards of a combo, and what costs least.
    const price = ({ action: a }: { action: Action }): number => {
      if (a.type !== 'cast') return 1;
      const d = g.cards[g.objects[a.object]!.card]!;
      const f = d.faces[a.face ?? 0]!;
      return (a.alt ? 0 : d.cmc) - (this.pieces.has(d.name) ? 5 : 0) - (/Add \{/.test(f.oracle) ? 3 : 0) + (f.types.includes('Creature') ? 2 : 0);
    };
    return list.map((x) => ({ x, n: price(x) })).sort((a, b) => a.n - b.n).slice(0, 14).map(({ x }) => x);
  }

  /** Whether another turn of the hero's follows this one. */
  again(g: GameState): boolean {
    return g.active === HERO && Boolean(g.extraTurns?.some((t) => t.player === HERO));
  }

  /** Whether the hero has a hand so full that looking at everything would take the rest of the day. */
  flood(g: GameState): boolean {
    return g.zones.hand[HERO]!.length > 15;
  }

  /** Mana worth making before it's needed: from what paying wouldn't use by itself, or what untaps itself for less than it makes. */
  private floats(g: GameState, a: Extract<Action, { type: 'activate_mana' }>): boolean {
    const o = g.objects[a.object]!;
    const ab = manaAbilities(g, o)[a.ability];
    if (!ab) return false;
    const plain = (ab.cost.other ?? []).every((c) => c.type === 'sacrifice_self' || c.type === 'pay_life') && (ab.cost.tap || (ab.cost.other ?? []).some((c) => c.type === 'sacrifice_self')) && !ab.oncePerTurn && !ab.maxPerTurn && !(ab.effects[0] as AddManaEffect | undefined)?.combination;
    const untaps = g.cards[o.card]!.faces.some((f) => /Untap (?:this|enchanted|target)|: Untap/.test(f.oracle));
    if (plain && !untaps) return false;
    // Of the colors, those there is a use for: for the cards of a combo, if any are at hand.
    const pips = (of: (d: CardDef) => boolean): Set<string> => new Set([...g.zones.hand[HERO]!, ...g.zones.graveyard[HERO]!, ...g.zones.command].flatMap((id) => (g.objects[id]!.owner === HERO && of(g.cards[g.objects[id]!.card]!) ? (g.cards[g.objects[id]!.card]!.faces[0]!.manaCost.match(/[WUBRG]/g) ?? []) : [])));
    const near = pips((d) => this.pieces.has(d.name));
    const wants = near.size ? near : pips(() => true);
    return typeof a.choice !== 'string' || a.choice.length > 1 || wants.has(a.choice[0]!);
  }

  /** The answers to a question that are worth telling apart. */
  replies(g: GameState, q: Question): Reply[] {
    return withStableChars(g, () => this.repliesTo(g, q));
  }

  private repliesTo(g: GameState, q: Question): Reply[] {
    if (q.number) return q.kind === 'x' && q.min !== q.max ? [[q.max], [q.min], [Math.floor((q.min + q.max) / 2)]] : [[q.max]];
    if (q.kind === 'act') return [[0]];
    const n = q.options.length;
    // Enough creatures: a copy of what copies them is aimed at something else now.
    if (q.kind === 'copy_targets' && n === 2 && this.enough(g)) return [[1], [0]];
    const ids = q.options.map((t) => IDS.exec(t)?.[1]);
    const kindOf = (i: number): string => q.options[i]!.replace(/ ?\[[a-z]?\w*\]/g, '');
    const worth = this.worths(g);
    const weights = ids.map((id) => (id ? worth(id) : 0));
    const best = q.options.map((_, i) => i).sort((a, b) => weights[b]! - weights[a]!);
    // Alike is alike: one of each.
    const met = new Set<string>();
    const kinds = best.filter((i) => !met.has(kindOf(i)) && met.add(kindOf(i)));
    if (q.kind === 'targets' && q.max === 1 && q.min === 1 && this.enough(g)) {
      const other = kinds.find((i) => !ids[i] || !this.pieces.has(this.name(g, ids[i]!)));
      if (other !== undefined) return [[other], ...kinds.filter((i) => i !== other).slice(0, 2).map((i) => [i])];
    }
    const losing = q.kind === 'discard' || q.kind === 'discard_to_hand_size' || q.kind === 'sacrifice' || q.kind === 'cost' || q.kind === 'bottom_cards';
    const pick = (order: number[], k: number): Reply => (q.repeat ? Array.from({ length: k }, (_, i) => order[i % order.length]!) : order.slice(0, k));
    if (q.kind === 'mulligan') return [[q.options.indexOf('Keep')]];
    if (q.kind === 'declare_attackers') {
      // Everybody attacks: as many at each opponent as it takes, whoever has the least life first.
      const foes = g.order.filter((p) => p !== HERO && !g.players[p]!.lost).map((p) => ({ name: g.players[p]!.name, left: g.players[p]!.life })).sort((a, b) => a.left - b.left);
      const strength = new Map([...new Set(ids)].flatMap((id) => (id ? [[id, chars(g, g.objects[id]!).power] as const] : [])));
      const all: number[] = [];
      let at = 0;
      for (const [id, power] of [...strength].sort((a, b) => b[1] - a[1])) {
        while (at < foes.length - 1 && foes[at]!.left <= 0) at++;
        const i = q.options.findIndex((t, k) => ids[k] === id && t.endsWith(`attacks ${foes[at]!.name}`));
        if (i < 0) continue;
        all.push(i);
        foes[at]!.left -= power;
      }
      return all.length ? [all, []] : [[]];
    }
    if (q.kind === 'choose_option' && n > 8) {
      // Naming a card: one that isn't in the library (Demonic Consultation), or the best one there.
      const library = new Set(g.zones.library[HERO]!.map((id) => this.name(g, id)));
      const gone = q.options.findIndex((t) => !library.has(t));
      const there = q.options.map((t, i) => ({ i, w: this.pieces.has(t) && library.has(t) ? 1 : 0 })).sort((a, b) => b.w - a.w)[0]!.i;
      return [...(gone >= 0 ? [[gone]] : []), [there]];
    }
    if (q.min === 1 && q.max === 1) {
      const order = losing ? [...kinds].reverse() : kinds;
      return order.slice(0, q.kind === 'targets' ? 5 : losing ? 2 : 6).map((i) => [i]);
    }
    if (losing) return [pick([...best].reverse(), q.min)];
    const out: Reply[] = [];
    // Of lands, the few that are of most use.
    const few = q.kind === 'search' && weights.every((w) => w >= 4 && w < 7) ? 2 : 6;
    // The best that can be had; each of the best by itself; and as little as is allowed.
    if (q.max > 0) out.push(pick(q.kind === 'search' ? kinds : best, Math.min(q.max, n)));
    if (q.min <= 1 && q.max >= 1) for (const i of kinds.slice(0, few)) out.push([i]);
    if (q.min !== q.max) out.push(pick(best, q.min));
    return out.filter((r, i) => r.length >= q.min && out.findIndex((x) => x.join() === r.join()) === i);
  }
}

/** Whatever lasts for the turn and isn't on a permanent. */
const breaks = (g: GameState): string => `${g.effects?.length ?? 0}/${g.turnTriggers?.length ?? 0}/${g.delayed?.length ?? 0}/${casts(g).length}/${Object.keys(g.turnLog).length}`;

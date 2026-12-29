import { apply, chars, decidesFor, type Action, type GameEvent, type GameObject, type GameState, type PlayerId } from '@mtg/engine';
import { actionLabel, actionObject } from './labels.js';
import { publicName } from './log.js';
import { shortName } from './mana-text.js';
import type { Match } from './match.js';

/**
 * "I do that again, n times" (CR 732.2a). A player who has gone through a sequence twice may have it repeated: the engine
 * plays it out, each action applied like any other, so nothing is won by a loop that doesn't work. It stops early where a
 * step can't be taken any more, or where the game ends.
 *
 * The objects in a loop needn't be the same ones each time round — a new token copy is made and used up in every turn of
 * many — so each step names its objects by what they are, and is given the ones that are that now.
 */

/** An object as one step of a loop means it. */
interface Role {
  id: string;
  what: string;
}
/** A step of a loop: the action, and what each object in it was as it was taken. */
export interface LoopStep {
  action: Action;
  roles: Role[];
  /** The step with its objects named by what they are: two times round the same loop read the same. */
  text: string;
  /** How much was on the stack. */
  stack: number;
  /** Where its player had something to decide: how their side of the table stood (a loop begins and ends alike). */
  from?: string;
}

const describe = (o: GameObject): string => `${o.card}|${o.face}|${o.zone}|${o.controller}|${o.token ? 'token' : ''}|${o.tapped ? 'tapped' : ''}`;
const ID = /"((?:o|a|t)\d+)"/g;

export function stepOf(g: GameState, action: Action): LoopStep {
  // (The listing's note of the most X there was mana for isn't part of what was done.)
  const { xMax: _x, ...bare } = action as Action & { xMax?: number };
  const raw = JSON.stringify(bare);
  const roles: Role[] = [];
  const what = (id: string): string => {
    const o = g.objects[id];
    if (o) return describe(o);
    // An ability on the stack: by its place from the top and its text.
    const at = g.stack.findIndex((e) => e.kind === 'ability' && e.id === id);
    return at < 0 ? id : `stack ${g.stack.length - at}`;
  };
  const text = raw.replace(ID, (_m, id: string) => {
    let i = roles.findIndex((r) => r.id === id);
    if (i < 0) i = roles.push({ id, what: what(id) }) - 1;
    return JSON.stringify(`#${i}:${roles[i]!.what}`);
  });
  // (Passing with nothing on the stack is the game going on, not the beginning of anything.)
  const own = where(g, action.player) !== null && (action.type !== 'pass' || g.stack.length > 0);
  return { action: bare as Action, roles, text, stack: g.stack.length, ...(own ? { from: standing(g, action.player) } : {}) };
}

/** What this player is at: having priority, or a question; null: nothing is theirs to decide. */
function where(g: GameState, p: PlayerId): string | null {
  if (g.over) return null;
  if (g.pending) return g.pending.player === p ? `asked ${g.pending.kind}` : null;
  return g.priority === p ? 'priority' : null;
}

/** A player's side of the table, but for the tokens: what is there, and what of it is tapped. */
function standing(g: GameState, p: PlayerId): string {
  const mine = g.zones.battlefield.flatMap((id) => {
    const o = g.objects[id]!;
    return o.controller === p && !o.token ? [describe(o)] : [];
  });
  return `${where(g, p)} ${g.active === p ? 'own ' : ''}${g.step}|${mine.sort().join('\n')}`;
}

/** The step as it is to be taken now, or null if there is nothing any more that is what one of its objects was. */
export function takeAgain(g: GameState, step: LoopStep): Action | null {
  const taken = new Set<string>();
  const now = new Map<string, string>();
  for (const r of step.roles) {
    const same = g.objects[r.id];
    let id: string | undefined;
    if (r.what.startsWith('stack ')) id = (g.stack[g.stack.length - Number(r.what.slice(6))] as { id?: string } | undefined)?.id;
    else if (same && describe(same) === r.what && !taken.has(r.id)) id = r.id;
    else {
      // The newest of them: what this time round made.
      const like = Object.values(g.objects).filter((o) => !taken.has(o.id) && describe(o) === r.what);
      id = like.sort((a, b) => b.timestamp - a.timestamp)[0]?.id;
    }
    if (!id) return null;
    taken.add(id);
    now.set(r.id, id);
  }
  return JSON.parse(JSON.stringify(step.action).replace(ID, (m, id: string) => (now.has(id) ? JSON.stringify(now.get(id)) : m))) as Action;
}

// --- what a time round comes to ------------------------------------------------------------------------------------------

/** What is counted before and after: by what it is and whose. */
function measure(g: GameState): Map<string, number> {
  const out = new Map<string, number>();
  const add = (key: string, n: number): void => void (n && out.set(key, (out.get(key) ?? 0) + n));
  for (const p of g.order) {
    const s = g.players[p]!;
    for (const [c, n] of Object.entries(s.pool)) add(`mana ${p} ${c}`, n);
    for (const r of s.restricted ?? []) add(`mana ${p} ${r.color}`, r.amount);
    add(`life ${p}`, s.life);
    add(`poison ${p}`, s.poison);
    for (const [k, n] of Object.entries(s.counters ?? {})) add(`has ${p} ${k}`, n);
    for (const z of ['hand', 'library', 'graveyard'] as const) add(`${z} ${p}`, g.zones[z][p]!.length);
    if (s.lost) add(`lost ${p}`, 1);
    add(`turns ${p}`, s.turnsBegun ?? 0);
    add(`spells ${p}`, (g as { castNames?: Record<PlayerId, string[]> }).castNames?.[p]?.length ?? 0);
  }
  for (const id of g.zones.battlefield) {
    const o = g.objects[id]!;
    const name = publicName(id, g);
    add(`${o.token ? 'token' : 'permanent'} ${o.controller} ${name}`, 1);
    if (!o.tapped) add(`untapped ${o.controller}`, 1);
    for (const [k, n] of Object.entries(o.counters)) add(`counters ${o.controller} ${k} on ${name}`, n);
    const c = chars(g, o);
    if (!o.token && c.types.includes('Creature')) add(`power ${o.controller} ${name}`, c.power);
  }
  return out;
}

/** One thing that is more or less after a time round than before it. */
export interface Change {
  /** `mana`, `life`, `poison`, `hand`, `library`, `graveyard`, `token`, `permanent`, `untapped`, `counters`, `power`, `has`, `turns`, `spells`. */
  kind: string;
  player: PlayerId;
  /** Of what: a color, a card's name, a kind of counter and what it is on. */
  what: string;
  n: number;
}

function changesBetween(a: GameState, b: GameState): Change[] {
  const [x, y] = [measure(a), measure(b)];
  const out: Change[] = [];
  for (const key of new Set([...x.keys(), ...y.keys()])) {
    const n = (y.get(key) ?? 0) - (x.get(key) ?? 0);
    if (!n) continue;
    const [kind, player, ...what] = key.split(' ');
    out.push({ kind: kind!, player: player!, what: what.join(' '), n });
  }
  // (Whoever is out of the game took their things along. And a +1/+1 counter is more power too: said once.)
  const gone = new Set(out.flatMap((c) => (c.kind === 'lost' ? [c.player] : [])));
  return out.filter((c) => c.kind === 'lost' || !gone.has(c.player)).filter((c) => c.kind !== 'power' || !out.some((o) => o.kind === 'counters' && o.player === c.player && o.what.endsWith(` on ${c.what}`)));
}

/** Whether somebody is better off for it, as far as the player whose loop it is goes. */
const gain = (c: Change, me: PlayerId): boolean =>
  c.player === me
    ? c.n > 0 && ['mana', 'life', 'hand', 'token', 'permanent', 'counters', 'power', 'has', 'turns'].includes(c.kind)
    : (['poison', 'lost'].includes(c.kind) && c.n > 0) || (c.n < 0 && ['life', 'library', 'hand', 'permanent', 'token'].includes(c.kind));
/** Whether it uses up something there is only so much of. */
const spends = (c: Change, me: PlayerId): boolean => c.player === me && c.n < 0 && ['mana', 'life', 'hand', 'library', 'graveyard', 'permanent', 'token', 'untapped', 'counters', 'has'].includes(c.kind);

const cards = (n: number): string => (n === 1 ? 'a card' : `${n} cards`);
/** So many times round, in words: what comes of it for this player to read. Mana comes first, then what happens to others. */
export function changeText(g: GameState, all: readonly Change[], me: PlayerId, times = 1, /** Who reads it: they are "you". */ reader: PlayerId | null = me): string[] {
  const out: { at: number; text: string }[] = [];
  const say = (at: number, text: string): void => void out.push({ at, text });
  const mana = all.filter((c) => c.kind === 'mana' && c.player === me);
  for (const [sign, l] of [['+', mana.filter((c) => c.n > 0)], ['−', mana.filter((c) => c.n < 0)]] as const) {
    if (l.length) say(sign === '+' ? 0 : 8, l.map((c) => (Math.abs(c.n * times) > 4 ? `${sign}${Math.abs(c.n * times)} {${c.what}}` : `${sign}${`{${c.what}}`.repeat(Math.abs(c.n * times))}`)).join(' '));
  }
  for (const c of all) {
    const n = Math.abs(c.n * times);
    const up = c.n > 0;
    const mine = c.player === reader;
    const who = mine ? 'you' : g.players[c.player]!.name;
    const does = (a: string): string => (mine ? a : `${a}s`);
    const whose = mine ? '' : ` for ${who}`;
    if (c.kind === 'lost') say(0.5, `${who} ${mine ? 'are' : 'is'} out of the game`);
    else if (c.kind === 'life') say(mine ? 3 : 1, `${who} ${does(up ? 'gain' : 'lose')} ${n} life`);
    else if (c.kind === 'poison') say(1, `${who} ${does('get')} ${n} poison`);
    else if (c.kind === 'library' && !up) {
      const drawn = all.find((x) => x.kind === 'hand' && x.player === c.player && x.n > 0);
      if (!drawn || drawn.n < -c.n) say(mine ? 7 : 2, `${who} ${does('lose')} ${cards(n)} from ${mine ? 'your' : 'their'} library`);
    } else if (c.kind === 'hand') say(4, up ? `${mine ? 'you draw' : `${who} draws`} ${cards(n)}` : `${who} ${mine ? 'have' : 'has'} ${n} fewer in hand`);
    else if (c.kind === 'token') say(2, `${up ? '+' : '−'}${n} ${c.what} token${n > 1 ? 's' : ''}${whose}`);
    else if (c.kind === 'permanent') say(5, up ? `+${n} ${c.what}${whose}` : `${who} ${does('lose')} ${n > 1 ? `${n} ` : ''}${c.what}`);
    else if (c.kind === 'counters') {
      const [kind, on] = c.what.split(' on ') as [string, string];
      say(3, `${up ? '+' : '−'}${n} ${kind} counter${n > 1 ? 's' : ''} on ${on}`);
    } else if (c.kind === 'power') say(3, `${c.what} gets ${up ? '+' : '−'}${n} power`);
    else if (c.kind === 'has') say(3, `${up ? '+' : '−'}${n} ${c.what}${whose}`);
    else if (c.kind === 'turns' && up && mine) say(1, n === 1 ? 'another turn' : `${n} more turns`);
    else if (c.kind === 'untapped' && mine && !up) say(8, `${n} fewer untapped`);
  }
  return out.sort((a, b) => a.at - b.at).map((x) => x.text);
}

// --- going round it ---------------------------------------------------------------------------------------------------------

/** An action taken, with the game before and after it. */
export interface Taken {
  action: Action;
  before: GameState;
  after: GameState;
  events: GameEvent[];
}
interface Round {
  state: GameState;
  took: Taken[];
  /** Why it couldn't be gone through to the end; null: it was. */
  stopped: string | null;
  /** Another seat does something else here (it has priority now). */
  by?: PlayerId;
}

/** What is done to a player who is out of the game is done to the next one still in it: "nineteen at Ann, then the rest at Ben". */
function aimOn(g: GameState, me: PlayerId, a: Action): Action {
  const out = g.order.filter((p) => p !== me && g.players[p]!.lost);
  const i = g.order.indexOf(me);
  const next = [...g.order.slice(i + 1), ...g.order.slice(0, i)].find((p) => !g.players[p]!.lost);
  if (!out.length || !next || a.player !== me || !(('targets' in a && a.targets) || a.type === 'choose')) return a;
  const { player, type, ...rest } = a;
  return { type, player, ...(JSON.parse(JSON.stringify(rest), (k, v: unknown) => (k === 'player' && out.includes(v as PlayerId) ? next : v)) as object) } as Action;
}

/**
 * Once round, from where the player has something to decide to where they have it again. Each step is taken as it was — by whoever is
 * still in the game: a player who has lost meanwhile has nothing to pass. `other`: whether a seat that was passed for would
 * do something else (CR 732.2b).
 */
function goRound(from: GameState, steps: readonly LoopStep[], other?: (seat: PlayerId, g: GameState) => boolean): Round {
  const me = steps.find((s) => s.from !== undefined)!.action.player;
  const at = where(from, me);
  const base = from.stack.length;
  const first = steps[0]!.stack;
  let g = from;
  const took: Taken[] = [];
  const end = (stopped: string | null, by?: PlayerId): Round => ({ state: g, took, stopped, ...(by ? { by } : {}) });
  const go = (action: Action): string | null => {
    const r = apply(g, action);
    if (!r.ok) return r.error;
    took.push({ action, before: g, after: r.state, events: r.events });
    g = r.state;
    return null;
  };
  const pass = (): Round | string | null => {
    const p = g.priority;
    if (!p) return 'somebody has to choose something new';
    const decides = decidesFor(g, p);
    if (p !== me && other?.(decides, g)) return end(`${g.players[decides]!.name} does something`, decides);
    return go({ type: 'pass', player: p });
  };
  for (const s of steps) {
    if (g.over) return end(null);
    if (g.players[s.action.player]!.lost) continue;
    let failed: Round | string | null = null;
    if (s.action.type === 'pass') {
      // (What was waited for may have resolved already: there are fewer to pass.)
      if (g.stack.length - base < s.stack - first) continue;
      failed = pass();
    } else {
      const a = takeAgain(g, s);
      failed = a ? go(aimOn(g, me, a)) : `there is no ${lost(s, g) ?? 'such object'} any more`;
    }
    if (typeof failed === 'string') return end(failed);
    if (failed) return failed;
  }
  const back = (): boolean => where(g, me) === at && g.stack.length === base;
  for (let i = 0; i < 40 && !g.over && !g.pending && !back() && g.stack.length >= base && g.stack.length > 0; i++) {
    const failed = pass();
    if (typeof failed === 'string') return end(failed);
    if (failed) return failed;
  }
  if (!g.over && (!back() || g.step !== from.step || g.active !== from.active)) return end('it doesn’t end where it began');
  return end(null);
}
/** Of what a step is about, the first that isn't there now, by name. */
function lost(s: LoopStep, g: GameState): string | undefined {
  const gone = s.roles.find((r) => !r.what.startsWith('stack ') && !Object.values(g.objects).some((o) => describe(o) === r.what));
  if (!gone) return undefined;
  const [card, , zone, , , tapped] = gone.what.split('|');
  return `${zone === 'battlefield' && !tapped ? 'untapped ' : ''}${(g.cards[card!]?.name ?? card!).split(' // ')[0]}`;
}

const stepText = (g: GameState, a: Action): string => {
  const id = actionObject(a);
  return id ? `${shortName(publicName(id, g))}: ${actionLabel(g, a)}` : actionLabel(g, a);
};

/** What an action made resolve, in words. */
const resolves = (t: Taken): string[] =>
  t.events.flatMap((e) => (e.type === 'resolved' ? [e.entry.kind === 'ability' ? `${shortName(e.entry.sourceName)}’s ability resolves` : `${shortName(publicName(e.entry.object, t.before))} resolves`] : []));

/** Something a player has done once and could go on doing, as everyone at the table may know it. */
export interface ShownLoop {
  player: PlayerId;
  /** What the player does in it, in words. */
  text: string[];
  /** What the next time round changes. */
  each: Change[];
  /** The time after that changes the same, and nothing is used up: it can go on for as long as they like. */
  steady: boolean;
  /** Times round until this many of the others are out of the game, if it does that: the first of them, and all. */
  first?: number;
  all?: number;
}
export interface Loop extends ShownLoop {
  steps: LoopStep[];
}
/** What came of going round one, as one thing that happened. */
export interface LoopDone {
  player: PlayerId;
  rounds: number;
  changes: Change[];
  /** Why it ended before its time, if it did. */
  stopped: string | null;
}

/** The most times a loop is gone round at once: enough for anything that isn't a token or a counter for its own sake. */
export const MOST_ROUNDS = 1000;
/** And the most actions: every one of them is kept, for the game to be played again from its beginning. */
const MOST_ACTIONS = 20_000;

/** `aimed`: it is pointed at one player, and can be pointed at the next after them. */
function enough(g: GameState, me: PlayerId, each: readonly Change[], aimed: boolean): { first?: number; all?: number } {
  const of = (p: PlayerId, kind: string): number => each.find((c) => c.kind === kind && c.player === p)?.n ?? 0;
  const foes = g.order.filter((p) => p !== me && !g.players[p]!.lost);
  const need = foes.map((p) => {
    const [life, poison] = [of(p, 'life'), of(p, 'poison')];
    return Math.min(life < 0 ? Math.ceil(g.players[p]!.life / -life) : Infinity, poison > 0 ? Math.ceil((10 - g.players[p]!.poison) / poison) : Infinity);
  });
  const first = Math.min(...need);
  const hit = each.filter((c) => c.kind === 'life' && c.player !== me && c.n < 0);
  const one = aimed && hit.length === 1 ? -hit[0]!.n : 0;
  const all = one ? foes.reduce((n, p) => n + Math.ceil(g.players[p]!.life / one), 0) : Math.max(...need);
  return { ...(Number.isFinite(first) ? { first } : {}), ...(Number.isFinite(all) ? { all } : {}) };
}

/** Keeps the latest steps of a match, to see when a player has gone round the same sequence twice. */
export class LoopWatch {
  private steps: LoopStep[] = [];
  constructor(private readonly longest = 40) {}

  /** Called with the state each action is about to be applied to. */
  note(before: GameState, action: Action): void {
    this.steps.push(stepOf(before, action));
    if (this.steps.length > this.longest * 2) this.steps.splice(0, this.steps.length - this.longest * 2);
  }

  /** Forgets everything. */
  clear(): void {
    this.steps = [];
  }
  /** What it has seen, to go back to when the game does. */
  get seen(): readonly LoopStep[] {
    return this.steps;
  }
  backTo(steps: readonly LoopStep[]): void {
    this.steps = [...steps];
  }

  /**
   * What this player has just gone through once and could go through again: the shortest there is that ends where it began and
   * gets them somewhere. It is tried twice on a copy of the game, so what is found here works. `sure`: only what can go on for
   * as long as they like and leaves their side of the table just as it was (cheap enough to look for after every action).
   */
  find(g: GameState, me: PlayerId, sure = false): Loop | null {
    if (where(g, me) === null) return null;
    const now = sure ? standing(g, me) : null;
    let best: Loop | null = null;
    for (let k = 1; k <= Math.min(this.longest * 2, this.steps.length); k++) {
      const s = this.steps[this.steps.length - k]!;
      if (s.from === undefined || s.action.player !== me || s.stack !== g.stack.length || (now !== null && s.from !== now) || !takeAgain(g, s)) continue;
      const steps = this.steps.slice(-k);
      // (What a player did by hand is theirs to do again; it isn't something to be told of after every such move.)
      if (sure && steps.some((x) => x.action.type === 'manual')) continue;
      // Something the player does or decides in it: everybody passing is no loop of theirs.
      if (!steps.some((x) => x.action.player === me && x.action.type !== 'pass' && (x.action.type !== 'choose' || s.stack > 0 || g.pending))) continue;
      const one = goRound(g, steps);
      // (Turns of others in between: that is the game going on. A turn of one's own after another is a loop.)
      if (one.stopped || one.took.some((t) => t.after.active !== g.active)) continue;
      const each = changesBetween(g, one.state);
      if (!each.some((c) => gain(c, me))) continue;
      const two = one.state.over ? null : goRound(one.state, steps);
      const again = two && !two.stopped ? changesBetween(one.state, two.state) : null;
      const steady = !each.some((c) => spends(c, me)) && (one.state.over || (again !== null && JSON.stringify(again) === JSON.stringify(each)));
      if (sure && !steady) continue;
      const did = one.took.flatMap((t) => (t.action.player === me && t.action.type !== 'pass' && t.action.type !== 'choose' ? [stepText(t.before, t.action)] : []));
      // Where they only choose, one thing sets off the next: those are what there is to tell.
      const text = did.length ? did : one.took.flatMap(resolves);
      const aimed = steps.some((x) => x.action.player === me && /"player":/.test(JSON.stringify({ ...x.action, player: 0 })));
      const found: Loop = { player: me, steps, text, each, steady, ...enough(g, me, each, aimed) };
      if (steady) return found;
      if (again && !best) best = found;
    }
    return best;
  }

  /** The sequence this player has just been through twice in a row, the shortest there is: how many steps it has, or 0. */
  repeats(player: PlayerId): number {
    const n = this.steps.length;
    for (let k = 1; k <= this.longest && 2 * k <= n; k++) {
      let same = true;
      for (let i = 0; i < k && same; i++) same = this.steps[n - 1 - i]!.text === this.steps[n - 1 - i - k]!.text;
      // Something this player does, not everyone passing.
      if (same && this.steps.slice(n - k).some((s) => s.action.player === player && s.action.type !== 'pass' && s.action.type !== 'choose')) return k;
    }
    return 0;
  }

  /**
   * Goes round that sequence `times` more, on the match itself. `ask`: whether a player wants to do something at this
   * point instead of what the loop has them do (CR 732.2b: each other player may stop it sooner).
   */
  run(match: Match, player: PlayerId, times: number, ask?: (seat: PlayerId, round: number) => boolean): { rounds: number; actions: number; stopped?: string } {
    const k = this.repeats(player);
    if (!k) return { rounds: 0, actions: 0, stopped: 'there is no sequence to repeat' };
    const loop = this.steps.slice(-k);
    let actions = 0;
    for (let round = 0; round < times; round++) {
      for (const step of loop) {
        const seat = step.action.player;
        const decides = decidesFor(match.state, seat);
        if (seat !== player && ask?.(decides, round)) return { rounds: round, actions, stopped: `${seat} acts` };
        const action = takeAgain(match.state, step);
        const r = action ? match.act(decides, action) : null;
        if (!r?.ok) return { rounds: round, actions, stopped: r ? r.error : `${step.text.slice(0, 120)}: no such object any more` };
        actions++;
        if (match.over) return { rounds: round + 1, actions, stopped: 'the game is over' };
      }
    }
    return { rounds: times, actions };
  }
}

/**
 * A loop being gone round (CR 732.2c): a bit at a time, so that a screen can show how far it is. The states it goes through
 * are the engine's own. A time round that can't be finished is as if it hadn't been begun; where another seat steps in, the
 * game stands as it stood then, with that seat to act.
 */
export class LoopRun {
  rounds = 0;
  /** Everything done so far, in order. */
  readonly actions: Action[] = [];
  /** The latest time round, step by step. */
  latest: Taken[] = [];
  /** Why it ended before its time, if it did. */
  stopped: string | null = null;
  done = false;
  constructor(
    public state: GameState,
    readonly loop: Loop,
    readonly times: number,
    /** Whether a seat does something else than pass, here (CR 732.2b). It is asked the first time round, and passes from then on. */
    private readonly other?: (seat: PlayerId, g: GameState) => boolean,
  ) {}

  /** Goes on for about so many milliseconds. */
  go(ms = Infinity): this {
    const until = Date.now() + ms;
    while (!this.done) {
      const r = goRound(this.state, this.loop.steps, this.rounds ? undefined : this.other);
      if (r.stopped && !r.by) {
        this.stopped = r.stopped;
        this.done = true;
        break;
      }
      this.state = r.state;
      this.latest = r.took;
      for (const t of r.took) this.actions.push(t.action);
      if (r.by) this.stopped = r.stopped;
      else this.rounds++;
      this.done = Boolean(r.by) || this.rounds >= Math.min(this.times, MOST_ROUNDS) || r.state.over;
      if (!this.done && this.actions.length >= MOST_ACTIONS) {
        this.enough();
      }
      if (Date.now() >= until) break;
    }
    return this;
  }

  /** Ends it here. */
  enough(): void {
    this.stopped = 'that is as much as can be done in one go';
    this.done = true;
  }

  /** What has come of it. */
  changes(from: GameState): Change[] {
    return changesBetween(from, this.state);
  }

  /** All of it as one thing that happened: what everybody's life has come to, and who is out of the game. */
  told(from: GameState): { done: LoopDone; events: GameEvent[] } {
    const changes = this.changes(from);
    const events = changes.flatMap((c): GameEvent[] => (c.kind === 'life' ? [{ type: 'life', player: c.player, delta: c.n, life: this.state.players[c.player]!.life }] : []));
    const last = this.latest.flatMap((t) => t.events).filter((e) => e.type === 'player_lost' || e.type === 'game_over');
    return { done: { player: this.loop.player, rounds: this.rounds, changes, stopped: this.stopped }, events: [...events, ...last] };
  }
}

import type { CardDef } from '@mtg/schema';
import type { GameState } from './types.js';
import { RulesError } from './types.js';

/**
 * The rules engine is written in Rust (crates/engine). Here it is called from TypeScript: a game goes over as JSON once, and
 * by its number from then on. What it answers with is plain data again, the same as ever.
 */
export interface Core {
  /** The first character of the answer: `+` and JSON, `-` and a reason a player can read, `?`: that game isn't there (any more). */
  call(name: string, game: number, args: string): string;
}

let core: Core | null = null;
/** The parts a state has, in the order the engine writes them. */
let fields: readonly string[] | null = null;
export function useCore(c: Core): void {
  core = c;
  fields = null;
}
const engine = (): Core => {
  if (!core) throw new Error('The rules engine isn’t loaded yet (useCore).');
  return core;
};

/**
 * Whether a state may have been changed by hand since it was last sent. A program that only ever goes on with what the engine
 * gave it needn't be asked; tests put tables together by hand, and every state of theirs is looked at again.
 */
let strict = false;
export function setStrict(on: boolean): void {
  strict = on;
}

/** Freezes a value and everything in it: a card doesn't change, and one that can't is sent to the engine only once. */
function freeze<T>(x: T): T {
  if (x === null || typeof x !== 'object' || Object.isFrozen(x)) return x;
  Object.freeze(x);
  for (const v of Object.values(x)) freeze(v);
  return x;
}

interface Known {
  id: number;
  text: string;
}
const known = new WeakMap<GameState, Known>();
const tables = new WeakMap<object, { id: number; text: string }>();

const plain = (_k: string, x: unknown): unknown => (x instanceof Set ? [...x] : x);
export const json = (x: unknown): string => JSON.stringify(x, plain) ?? 'null';
function stateText(g: GameState): string {
  const { cards: _cards, ...rest } = g;
  return json(rest);
}

function said(answer: string): string {
  if (answer[0] === '-') throw new RulesError(answer.slice(1));
  return answer.slice(1);
}

const tableText = (cards: Record<string, CardDef>): string => (Object.isFrozen(cards) ? '' : Object.entries(cards).map(([k, c]) => (Object.isFrozen(c) ? k : `${k}${json(c)}`)).join('|'));
/** The number of a table of cards, sent once. (One that isn't frozen may have been added to.) */
function tableOf(cards: Record<string, CardDef>): number {
  const t = tables.get(cards);
  const text = tableText(cards);
  if (t && t.text === text) return t.id;
  const id = Number(said(engine().call('cards', 0, `[${json(cards)}]`)));
  tables.set(cards, { id, text });
  return id;
}

function numberOf(g: GameState): number {
  const k = known.get(g);
  const text = !k || strict ? stateText(g) : '';
  if (k && (!strict || k.text === text)) {
    // (Its cards may have been added to as well.)
    if (!strict || Object.isFrozen(g.cards) || tables.get(g.cards)?.text === undefined || !changedCards(g.cards)) return k.id;
  }
  const answer = engine().call('load', 0, `[${tableOf(g.cards)},${text}]`);
  if (answer[0] === '?') {
    tables.delete(g.cards);
    return numberOf(g);
  }
  const id = Number(said(answer));
  known.set(g, { id, text: strict ? text : '' });
  return id;
}
function changedCards(cards: Record<string, CardDef>): boolean {
  const before = tables.get(cards)?.id;
  return tableOf(cards) !== before;
}

function raw(name: string, g: GameState | null, args: unknown[]): string {
  const text = json(args);
  for (let i = 0; ; i++) {
    const answer = engine().call(name, g ? numberOf(g) : 0, text);
    if (answer[0] !== '?' || !g || i) return answer;
    known.delete(g);
  }
}
/** Asks about a game. A refusal is a RulesError. */
export function ask<T>(name: string, g: GameState | null, ...args: unknown[]): T {
  return JSON.parse(said(raw(name, g, args))) as T;
}

/** The engine's number for a state it has, if it was ever given one. */
export const numberIfKnown = (g: GameState): number | undefined => (strict ? undefined : known.get(g)?.id);
/** What every answer about one state is kept with, for as long as the state stays as it is. */
export function keptFor(g: GameState): number {
  return numberOf(g);
}

/** What is another in a state (or a player's view of one) than it was in an earlier one. */
export interface Changes {
  /** Parts that are different now, whole. */
  set?: Plain;
  /** Parts it no longer has. */
  unset?: string[];
  /** Lists with more at the end than they had, and as they were before that. */
  more?: Record<string, unknown[]>;
  /** Objects that are new or different, and those that are gone. */
  objects?: GameState['objects'];
  gone?: string[];
}
interface Born<E> extends Changes {
  /** All of the state, where it isn't told by its changes. */
  state?: GameState;
  events: E[];
  game: number;
  table?: number;
  cards?: Record<string, CardDef>;
  cardKeys?: string[];
}
/** The objects after these changes, in the order their numbers were given: the very same ones where they are as they were. */
export function objectsAfter(was: GameState['objects'], r: Changes): GameState['objects'] {
  if (!r.objects && !r.gone) return was;
  const objects = { ...was, ...r.objects };
  for (const id of r.gone ?? []) delete objects[id];
  const number = (id: string) => Number(id.slice(1));
  const added = Object.keys(r.objects ?? {}).filter((id) => !(id in was));
  // (New ones have the highest numbers; but an object may be seen only now that has been there for long.)
  const last = added.length ? Object.keys(was).at(-1) : undefined;
  if (last === undefined || added.every((id) => number(id) > number(last))) return objects;
  return Object.fromEntries(Object.entries(objects).sort((a, b) => number(a[0]) - number(b[0])));
}
/** The state that came of `g`: what hasn't changed is the very same in both. */
function changed(g: GameState, r: Changes): Plain {
  fields ??= JSON.parse(said(engine().call('fields', 0, '[]'))) as string[];
  const was = g as unknown as Plain;
  const now: Plain = {};
  for (const key of fields) {
    if (r.set && key in r.set) now[key] = r.set[key];
    else if (r.more && key in r.more) now[key] = [...(was[key] as unknown[]), ...r.more[key]!];
    else if (key === 'objects') now[key] = objectsAfter(g.objects, r);
    else if (key !== 'cards' && key in was && !r.unset?.includes(key)) now[key] = was[key];
  }
  return now;
}
function born<E>(r: Born<E>, before: Record<string, CardDef>, from?: GameState): { state: GameState; events: E[] } {
  let cards = before;
  if (r.cards) {
    for (const c of Object.values(r.cards)) freeze(c);
    const all = { ...before, ...r.cards };
    cards = r.cardKeys ? Object.fromEntries(r.cardKeys.map((k) => [k, all[k]!])) : all;
    // (Left open in tests, which add cards to a game.)
    if (!strict) Object.freeze(cards);
    tables.set(cards, { id: r.table!, text: tableText(cards) });
  }
  const state = { ...(r.state ?? changed(from!, r)), cards } as GameState;
  known.set(state, { id: r.game, text: strict ? stateText(state) : '' });
  return { state, events: r.events };
}
/** Does something to a game: what came of it, or why it can't be done. */
export function act<E>(name: string, g: GameState, ...args: unknown[]): { ok: true; state: GameState; events: E[] } | { ok: false; error: string } {
  // (Tests change states by hand: theirs share nothing with one another.)
  const answer = raw(name, g, strict ? args : [...args, 'changes']);
  if (answer[0] === '-') return { ok: false, error: answer.slice(1) };
  return { ok: true, ...born<E>(JSON.parse(answer.slice(1)) as Born<E>, g.cards, g) };
}
/** Asks something that takes a table of cards, and is given its answer as it came. */
export function withCards(name: string, cards: Record<string, CardDef>, ...args: unknown[]): string {
  for (const c of Object.values(cards)) freeze(c);
  const more = args.map((x) => `,${json(x)}`).join('');
  let answer = engine().call(name, 0, `[${tableOf(cards)}${more}]`);
  if (answer[0] === '?') {
    tables.delete(cards);
    answer = engine().call(name, 0, `[${tableOf(cards)}${more}]`);
  }
  return said(answer);
}
/** A game begun with these cards, and what else came of beginning it. */
export function begin<A>(name: string, cards: Record<string, CardDef>, ...args: unknown[]): { state: GameState; answer: A } {
  const r = JSON.parse(withCards(name, cards, ...args)) as Born<never> & A;
  return { state: born(r, cards).state, answer: r };
}
/** This very state becomes that one: whoever holds a part of it holds that part of what it is now. */
export function become(g: GameState, now: GameState): void {
  const k = known.get(now);
  // (What it has in common with other states stays as it is.)
  if (!strict) {
    for (const key of Object.keys(g)) if (!(key in now)) delete (g as unknown as Plain)[key];
    Object.assign(g, now);
  } else into(g as unknown as Plain, now as unknown as Plain);
  if (k) known.set(g, { ...k, text: strict ? stateText(g) : '' });
}
type Plain = Record<string, unknown>;
const isPlain = (x: unknown): x is Plain => typeof x === 'object' && x !== null && !Array.isArray(x) && !Object.isFrozen(x);
function into(a: Plain, b: Plain): void {
  for (const key of Object.keys(a)) if (!(key in b)) delete a[key];
  for (const [key, y] of Object.entries(b)) {
    const x = a[key];
    if (key !== 'cards' && isPlain(x) && isPlain(y)) into(x, y);
    else if (Array.isArray(x) && Array.isArray(y)) x.splice(0, x.length, ...(y as unknown[]));
    else a[key] = y;
  }
}

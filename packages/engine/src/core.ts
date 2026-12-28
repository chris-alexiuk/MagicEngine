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
export function useCore(c: Core): void {
  core = c;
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

/** What every answer about one state is kept with, for as long as the state stays as it is. */
export function keptFor(g: GameState): number {
  return numberOf(g);
}

interface Born<E> {
  state: GameState;
  events: E[];
  game: number;
  table?: number;
  cards?: Record<string, CardDef>;
  cardKeys?: string[];
}
function born<E>(r: Born<E>, before: Record<string, CardDef>): { state: GameState; events: E[] } {
  let cards = before;
  if (r.cards) {
    for (const c of Object.values(r.cards)) freeze(c);
    const all = { ...before, ...r.cards };
    cards = r.cardKeys ? Object.fromEntries(r.cardKeys.map((k) => [k, all[k]!])) : all;
    // (Left open in tests, which add cards to a game.)
    if (!strict) Object.freeze(cards);
    tables.set(cards, { id: r.table!, text: tableText(cards) });
  }
  const state = { ...r.state, cards } as GameState;
  known.set(state, { id: r.game, text: strict ? stateText(state) : '' });
  return { state, events: r.events };
}
/** Does something to a game: what came of it, or why it can't be done. */
export function act<E>(name: string, g: GameState, ...args: unknown[]): { ok: true; state: GameState; events: E[] } | { ok: false; error: string } {
  const answer = raw(name, g, args);
  if (answer[0] === '-') return { ok: false, error: answer.slice(1) };
  return { ok: true, ...born<E>(JSON.parse(answer.slice(1)) as Born<E>, g.cards) };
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
  into(g as unknown as Plain, now as unknown as Plain);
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

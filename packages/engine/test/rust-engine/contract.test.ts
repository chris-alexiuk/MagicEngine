import { readdirSync, readFileSync } from 'node:fs';
import { CORE_NODES, DOABLE, DURATIONS, LASTING_EFFECTS, NODE_FIELDS, SUBTYPES } from '@mtg/schema';
import { describe, expect, it } from 'vitest';
import { CARD } from '../printed.js';

// The compiler and the rules engine in Rust (crates/engine) share the card language. A word of it that the engine's
// source never names is one it can't be reading: a card that uses it would do less than it says.

const dir = new URL('../../../../crates/engine/src/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.rs'));
const source = files.map((f) => readFileSync(new URL(f, dir), 'utf8').replace(/^\s*\/\/.*$/gm, '')).join('\n');
/** `k::name` (with an underscore after a word of Rust's own), `a!("any text")`, or the name of a field. */
const named = new Set([...source.matchAll(/k::(?:r#)?([A-Za-z0-9_]+)/g)].flatMap((m) => [m[1]!, m[1]!.replace(/_$/, '')]).concat([...source.matchAll(/"([^"\n]+)"/g)].map((m) => m[1]!)));

/** Words the engine has no use for, and why. */
const NO_USE: Record<string, string> = {
  deck_rule: 'how a deck is built, not how it plays',
  allows: 'what a deck_rule lets in',
  assembles_two: 'nothing these rules have assembles a Contraption (CR 701.45a)',
  friends_forever: 'which two cards may be commanders together: the deck check',
  choose_a_background: 'the same',
  doctor_s_companion: 'the same',
  partner_with: 'the same (its search is a triggered ability of its own)',
  dungeon_entry: 'a line on a dungeon card, whose rooms the compiler gives with where they lead',
  devoid: 'the card’s colors are printed data, and come without any',
  assist: 'another player may help pay: never required',
  named: 'the names of cards an effect makes: the compiler puts the cards themselves in with them (`linkNamed`)',
};

describe('the card language, in the Rust engine', () => {
  it.each(['effects', 'statics', 'triggers', 'costs', 'conditions', 'amounts', 'keywords'] as const)('names every one of the %s the compiler can emit', (kind) => {
    expect(CORE_NODES[kind].length).toBeGreaterThan(5);
    expect((CORE_NODES[kind] as readonly string[]).filter((t) => !named.has(t) && !NO_USE[t])).toEqual([]);
  });

  it('has no excuse for a word it does name', () => {
    expect(Object.keys(NO_USE).filter((t) => named.has(t))).toEqual([]);
  });

  it('has the same subtypes, each of the same type (CR 205.3)', () => {
    const text = readFileSync(new URL('subtypes.rs', dir), 'utf8');
    const lists = [...text.matchAll(/pub const ([A-Z]+): &\[&str\] =\s*&\[([^\]]*)\]/g)].map((m) => [m[1]!.toLowerCase(), [...m[2]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!)] as const);
    expect(Object.fromEntries(lists)).toEqual(SUBTYPES);
  });

  it('names every parameter the compiler can put on a node (schema NODE_FIELDS)', () => {
    const names = [...new Set(Object.values(NODE_FIELDS).flat())];
    expect(names.length).toBeGreaterThan(400);
    expect(names.filter((name) => !named.has(name) && !NO_USE[name])).toEqual([]);
  });

  it('knows every word of a filter: one it passes over would let anything through', () => {
    // Where a filter is read: each word asked of an object (filters.rs), or put in other words first (`bind_filter`).
    const at = (file: string) => readFileSync(new URL(file, dir), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    const amounts = at('amounts.rs');
    const start = amounts.indexOf('pub fn bind_filter');
    const read = new Set([...`${at('filters.rs')}${amounts.slice(start, amounts.indexOf('\n}\n', start))}`.matchAll(/k::([A-Za-z0-9]+)_?\b/g)].map((m) => m[1]!));
    const used = new Map<string, string>();
    const look = (x: unknown, name: string, inFilter = false): void => {
      if (Array.isArray(x)) return x.forEach((y) => look(y, name, inFilter));
      if (!x || typeof x !== 'object') return;
      for (const [k, v] of Object.entries(x)) {
        if (inFilter) used.set(k, name);
        look(v, name, k === 'filter' || (inFilter && ['anyOf', 'except', 'host', 'withAttached', 'combatPartner'].includes(k)));
      }
    };
    for (const c of Object.values(CARD)) look(c.faces, c.name);
    expect(used.size).toBeGreaterThan(80);
    // (Asked by the discard itself: Sindbad's "discard the card drawn this way if …".)
    used.delete('drawnThisWay');
    // (Asked as the second target is chosen, of the first: targets.rs.)
    used.delete('sharesNoCreatureTypeWith');
    expect([...used].filter(([k]) => !read.has(k)).map(([k, name]) => `${k} (${name})`)).toEqual([]);
  });

  /** What carries out this kind of effect: the function `run_effect` hands it to. */
  const handler = (type: string): string => {
    const name = new RegExp(`\\bk::${type}_? => (?:fx_\\w+::)?(\\w+)\\(a, e`).exec(source)?.[1];
    const at = source.search(new RegExp(`\\nfn ${name}\\(|\\npub fn ${name}\\(`));
    expect(name && at > 0, `nothing carries out ${type}`).toBe(true);
    return source.slice(at, source.indexOf('\n}\n', at));
  };

  it('ends each kind of lasting effect by the one reading of how long it lasts (CR 611.2)', () => {
    for (const type of Object.keys(LASTING_EFFECTS)) expect(/\blasting\(|\blast_turn_for\(/.test(handler(type)), `${type} works out its own duration`).toBe(true);
    for (const list of Object.values(LASTING_EFFECTS)) expect(list.every((d) => DURATIONS.includes(d))).toBe(true);
  });

  it('judges each kind of instruction that may be followed by "if you do"', () => {
    const at = source.indexOf('\npub fn feasible(');
    const body = source.slice(at, source.indexOf('\n}\n', at));
    expect(DOABLE.filter((kind) => !new RegExp(`^ +k::${kind}_?(?: if .*)? => `, 'm').test(body))).toEqual([]);
  });
});

import type { CardDef } from '@mtg/schema';
import type { MatchSeat } from '@mtg/host';
import type { Cards } from './cards.js';

export interface SimDeck {
  id: string;
  name: string;
  commanders: string[];
  main: Record<string, number>;
  /** Where the list comes from. */
  list?: { event: string; date: string; players: number; tournament?: string };
  wins?: number;
  entries?: number;
  top16?: number;
}

export interface DeckPool {
  about: string;
  decks: SimDeck[];
}

/** What is wrong with a deck as a Commander deck (CR 903.5), if anything. */
export function deckProblems(d: SimDeck, cards: Cards): string[] {
  const out: string[] = [];
  const def = (n: string): CardDef | undefined => cards.find(n);
  const all = [...d.commanders.map((n) => [n, 1] as const), ...Object.entries(d.main)];
  const count = all.reduce((n, [, k]) => n + k, 0);
  if (count !== 100) out.push(`${count} cards, not 100`);
  const identity = new Set(d.commanders.flatMap((n) => def(n)?.colorIdentity ?? []));
  for (const [name, n] of all) {
    const c = def(name);
    if (!c) {
      out.push(`${name}: no such card`);
      continue;
    }
    if (!c.legal.commander) out.push(`${name}: not legal in Commander`);
    const face = c.faces[0]!;
    const any = face.supertypes.includes('Basic') || /A deck can have (?:any number of|up to)/.test(face.oracle);
    if (n > 1 && !any) out.push(`${name}: ${n} copies`);
    if (c.colorIdentity.some((x) => !identity.has(x))) out.push(`${name}: outside the commanders' color identity`);
  }
  return out;
}

/** The cards of a deck the engine doesn't carry out in full: what a result with it has to be read with. */
export function notAutomatic(d: SimDeck, cards: Cards): { name: string; automation: string }[] {
  return [...d.commanders, ...Object.keys(d.main)].flatMap((name) => {
    const c = cards.find(name);
    return c && c.automation !== 'full' ? [{ name, automation: c.automation }] : [];
  });
}

/** A seat at a table with this deck, and the definitions it needs. */
export function seatWith(id: string, name: string, d: SimDeck, cards: Cards, into: Record<string, CardDef>): MatchSeat {
  const key = (n: string): string => {
    const c = cards.find(n);
    if (!c) throw new Error(`${d.name}: no card named ${n}`);
    if (!into[c.name]) into[c.name] = c;
    return c.name;
  };
  const commanders = d.commanders.map(key);
  return { id, name, commanders, deck: [...commanders, ...Object.entries(d.main).flatMap(([n, k]) => Array.from({ length: k }, () => key(n)))] };
}

import type { CardDef } from '@mtg/schema';
import type { Deck } from '../deck/model';

/**
 * Decks that come with the app: to play against, and for whoever has none of their own yet. They are the simulator's
 * (packages/sim/decks), loaded when a game is set up.
 */
export interface ReadyDeck extends Deck {
  /** What kind of deck it is, for the list it is picked from. */
  group: 'starter' | 'tournament';
  about?: string;
}

interface Pool {
  decks: { id: string; name: string; about?: string; commanders: string[]; main: Record<string, number> }[];
}

const from = (pool: Pool, group: ReadyDeck['group']): ReadyDeck[] =>
  pool.decks.map((d) => ({
    id: `ready:${d.id}`,
    name: d.name,
    commanders: d.commanders,
    main: Object.entries(d.main).map(([name, count]) => ({ name, count })),
    sideboard: [],
    updatedAt: '',
    group,
    ...(d.about ? { about: d.about } : {}),
  }));

let loading: Promise<ReadyDeck[]> | null = null;
export function readyDecks(): Promise<ReadyDeck[]> {
  loading ??= Promise.all([import('../../../../packages/sim/decks/starters.json'), import('../../../../packages/sim/decks/cedh-2026.json')]).then(([a, b]) => [
    ...from((a as unknown as { default: Pool }).default, 'starter'),
    ...from((b as unknown as { default: Pool }).default, 'tournament'),
  ]);
  return loading;
}

/** Their cards by the names they are known by here: the lists say "Ral, Monsoon Mage" for a card with two faces. */
export function withWholeNames(decks: readonly ReadyDeck[], cards: readonly CardDef[]): ReadyDeck[] {
  const names = new Set(cards.map((c) => c.name));
  const whole = (n: string): string => (names.has(n) ? n : (cards.find((c) => c.faces[0]?.name === n)?.name ?? n));
  return decks.map((d) => ({ ...d, commanders: d.commanders.map(whole), main: d.main.map((c) => ({ ...c, name: whole(c.name) })) }));
}

export const isReady = (d: Deck): d is ReadyDeck => d.id.startsWith('ready:');

/** What an opponent is called at the table: its commander, without the title. */
export const shortName = (d: Deck): string => d.commanders.map((n) => n.split(/,| \/\/ | of | the /)[0]!).join(' & ') || d.name;

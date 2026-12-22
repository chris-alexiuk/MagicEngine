import type { CardDef } from '@mtg/schema';
import { useMemo } from 'react';
import type { Deck } from '../deck/model';
import { Light, Window } from './Light';
import { lookOf } from './Mat';

/**
 * The way in: the window, its light on the floor, and where to go from here. A game left in progress comes first, in
 * its players' colours.
 */

interface SavedSummary {
  seats: { name: string; deckName: string; commanders: string[]; dummy?: boolean }[];
  savedAt: string;
}

/** What a saved game is, read without loading the rules engine (play/session.ts writes it). */
function savedGame(): SavedSummary | null {
  try {
    const v = JSON.parse(localStorage.getItem('mtg-game-v1') ?? 'null') as { setup?: { seats?: SavedSummary['seats'] }; savedAt?: string } | null;
    return v?.setup?.seats?.length ? { seats: v.setup.seats, savedAt: v.savedAt ?? '' } : null;
  } catch {
    return null;
  }
}

const short = (name: string) => name.split(/,| \/\/ /)[0]!;

export function Home({ decks, lookup, total }: { decks: Deck[]; lookup: ((name: string) => CardDef | undefined) | null; total: number | null }) {
  const saved = useMemo(savedGame, []);
  const players = saved?.seats.filter((s) => !s.dummy) ?? [];
  const colors = useMemo(() => {
    const names = players.flatMap((s) => s.commanders);
    const own = lookup ? lookOf(names.map((n) => lookup(n))).colors : [];
    return own.length ? own : ['W', 'U', 'B', 'R', 'G'];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved, lookup]);
  return (
    <main className="home">
      <div className="home-floor" aria-hidden="true">
        <Light colors={colors} sun={0.5} power={1.25} size={0.92} at={[0.5, 0.5]} />
      </div>
      <div className="home-in">
        <Window colors={colors} className="home-rose" />
        <h1 className="home-title">MagicEngine</h1>
        <p className="home-line">Commander for one to four at a single table, with the rules played out for you.</p>
        <nav className="home-ways" aria-label="Start">
          {saved && (
            <a className="primary big" href="#/play?resume">
              <strong>Resume game</strong>
              <span>{players.map((s) => (s.commanders[0] ? short(s.commanders[0]) : s.name)).join(' vs ')}</span>
            </a>
          )}
          <a className={saved ? 'secondary big' : 'primary big'} href="#/play">
            <strong>New game</strong>
          </a>
          <a className="secondary big" href="#/decks">
            <strong>Decks</strong>
            {decks.length > 0 && <span>{decks.length}</span>}
          </a>
          <a className="secondary big" href="#/cards">
            <strong>Cards</strong>
            {total !== null && <span>{total.toLocaleString()}</span>}
          </a>
        </nav>
      </div>
    </main>
  );
}

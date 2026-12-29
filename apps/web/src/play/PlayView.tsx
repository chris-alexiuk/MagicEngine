import type { CardDB, CardDef } from '@mtg/schema';
import { useEffect, useMemo, useState } from 'react';
import { Light } from '../components/Light';
import { lookOf } from '../components/Mat';
import { Niche } from '../components/Niche';
import { Rose } from '../components/Rose';
import { Identity } from '../deck/bits';
import { validateDeck, type Deck } from '../deck/model';
import { narrate, type LogLine } from '@mtg/host';
import { isReady, readyDecks, shortName, withWholeNames, type ReadyDeck } from './ready';
import { cardsFor, clearSavedGame, dummySeat, loadSavedGame, modeOf, replay, saveGame, seatFromDeck, type GameSetup, type Mode } from './session';
import { DeckOptions } from './DeckOptions';
import { nextLogId, startLive, Table, type Live } from './Table';
import { setSeatSkins } from '../skins';
import { OnlineSeat, OnlineSetup } from './Online';
import { tickets, type Ticket } from './online';

const SEAT_IDS = ['p1', 'p2', 'p3', 'p4'];
const MODE_KEY = 'mtg-play-mode';
const FOES_KEY = 'mtg-play-foes';
const RANDOM = 'random';

const MODES: { id: Mode; title: string; text: string }[] = [
  { id: 'versus', title: 'Against the computer', text: 'You against one, two or three opponents. They curve out, attack, block and use removal, but play no combos.' },
  { id: 'solo', title: 'Solo playtest', text: 'Your deck against a practice dummy that never acts. Its turn comes around too, so you can act in it. Undo any decision.' },
  { id: 'open', title: 'Open hands', text: 'You play every seat with every hand face up. The table turns to whoever decides.' },
  { id: 'hotseat', title: 'Pass the device', text: '2–4 players share the screen, and each sees only their own hand.' },
  { id: 'online', title: 'Online', text: 'Everyone on a screen of their own. Open a table and send the others its link.' },
];

export function PlayView({ db, decks, lookup, onEditDeck, toolsEl, playtest, resumeNow, clearRequest, table, go }: { db: CardDB; decks: Deck[]; lookup: (name: string) => CardDef | undefined; onEditDeck: (id: string) => void; toolsEl: HTMLElement | null; playtest: string | null; resumeNow: boolean; clearRequest: () => void; /** The code of the table this address is for. */ table: string | null; go: (hash: string) => void }) {
  const [live, setLive] = useState<Live | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // A seat this browser has at the table of this address, taken up again on a reload.
  const [ticket, setTicket] = useState<Ticket | null>(() => (table ? (tickets().find((t) => t.code === table) ?? null) : null));
  useEffect(() => {
    if (table && ticket?.code !== table) setTicket(tickets().find((t) => t.code === table) ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table]);
  const saved = useMemo(() => (live ? null : loadSavedGame()), [live]);
  const dummyLand = lookup('Wastes') ? 'Wastes' : 'Plains';

  /** What each seat's cards are drawn with (the printings its deck asked for). */
  const dress = (setup: GameSetup) => setSeatSkins(Object.fromEntries(setup.seats.map((s) => [s.id, s.skins ?? {}])));
  const start = (setup: GameSetup) => {
    try {
      const cards = cardsFor(setup.seats, db, lookup);
      dress(setup);
      const l = startLive(setup, cards);
      setLive(l);
      saveGame({ setup, actions: l.actions, marks: [], savedAt: new Date().toISOString() });
      setNotice(null);
      try {
        localStorage.setItem(MODE_KEY, modeOf(setup));
      } catch {
        /* not remembered */
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  // "Playtest" from a deck: straight into a solo game.
  useEffect(() => {
    if (!playtest) return;
    const deck = decks.find((d) => d.id === playtest);
    clearRequest();
    if (deck) start({ seats: [seatFromDeck('p1', 'You', deck, lookup), dummySeat('p2', dummyLand)], seed: Math.floor(Math.random() * 2 ** 31), firstPlayer: 'p1', mode: 'solo' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playtest]);

  const resume = () => {
    if (!saved) return;
    try {
      const cards = cardsFor(saved.setup.seats, db, lookup);
      dress(saved.setup);
      const log: LogLine[] = [];
      const state = replay(saved, cards, (before, after, events) => log.push(...narrate(before, after, events, nextLogId)));
      if (!state) {
        setNotice('That saved game no longer replays with this version of the engine or card data, so it was discarded.');
        clearSavedGame();
        return;
      }
      setLive({ setup: saved.setup, cards, state, actions: saved.actions, marks: saved.marks ?? [], log, history: [] });
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  // "Resume game" on the start page: straight back to the table.
  useEffect(() => {
    if (!resumeNow) return;
    clearRequest();
    resume();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeNow]);

  if (ticket)
    return (
      <OnlineSeat
        ticket={ticket}
        lookup={lookup}
        toolsEl={toolsEl}
        onLeave={() => {
          setTicket(null);
          go('#/play');
        }}
      />
    );
  if (!live) return <Setup cards={db.cards} table={table} onSeat={(t) => (setTicket(t), go(`#/play/${t.code}`))} onClearTable={() => go('#/play')} decks={decks} lookup={lookup} onStart={start} saved={saved} onResume={resume} notice={notice} onEditDeck={onEditDeck} dummyLand={dummyLand} />;
  return <Table live={live} setLive={setLive} onLeave={() => setLive(null)} toolsEl={toolsEl} />;
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

function Setup({ cards, table, onSeat, onClearTable, decks, lookup, onStart, saved, onResume, notice, onEditDeck, dummyLand }: { cards: readonly CardDef[]; table: string | null; onSeat: (t: Ticket) => void; onClearTable: () => void; decks: Deck[]; lookup: (n: string) => CardDef | undefined; onStart: (s: GameSetup) => void; saved: ReturnType<typeof loadSavedGame>; onResume: () => void; notice: string | null; onEditDeck: (id: string) => void; dummyLand: string }) {
  const [mode, setMode] = useState<Mode>(() => {
    if (table) return 'online';
    try {
      const m = localStorage.getItem(MODE_KEY);
      if (MODES.some((x) => x.id === m)) return m as Mode;
    } catch {
      /* default */
    }
    return 'versus';
  });
  const [ready, setReady] = useState<ReadyDeck[]>([]);
  useEffect(() => {
    let on = true;
    readyDecks().then((d) => on && setReady(withWholeNames(d, cards)), () => undefined);
    return () => {
      on = false;
    };
  }, [cards]);
  const all: Deck[] = useMemo(() => [...decks, ...ready], [decks, ready]);
  const [count, setCount] = useState(2);
  const [foes, setFoes] = useState(() => {
    try {
      const n = Number(localStorage.getItem(FOES_KEY));
      if (n >= 1 && n <= 3) return n;
    } catch {
      /* default */
    }
    return 1;
  });
  const [rivals, setRivals] = useState([RANDOM, RANDOM, RANDOM]);
  const [names, setNames] = useState(['Player 1', 'Player 2', 'Player 3', 'Player 4']);
  const [chosenDecks, setPicks] = useState<(string | null)[]>([null, null, null, null]);
  // Until one is picked: this player's own decks in turn, else the ready ones.
  const own = decks.length ? decks : ready;
  const picks = SEAT_IDS.map((_, i) => chosenDecks[i] ?? own[i % Math.max(1, own.length)]?.id ?? '');
  const [first, setFirst] = useState<string>('random');
  const deckOf = (id: string | undefined) => all.find((d) => d.id === id);
  const reports = useMemo(() => new Map([...new Set([...picks, ...rivals])].flatMap((id) => {
    const d = all.find((x) => x.id === id);
    return d ? [[id, validateDeck(d, lookup)] as const] : [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  })), [picks.join(), rivals.join(), all, lookup]);
  const seats = mode === 'solo' || mode === 'versus' ? 1 : count;
  const canStart = SEAT_IDS.slice(0, seats).every((_, i) => deckOf(picks[i])) && (mode !== 'versus' || ready.length > 0 || rivals.slice(0, foes).every(deckOf));

  const go = () => {
    const seed = Math.floor(Math.random() * 2 ** 31);
    const who = first === 'random' ? {} : { firstPlayer: first };
    if (mode === 'solo') {
      onStart({ seats: [seatFromDeck('p1', 'You', deckOf(picks[0])!, lookup), dummySeat('p2', dummyLand)], seed, mode, ...who });
      return;
    }
    if (mode === 'versus') {
      // One of the starter decks that nobody at the table has yet, as long as there is one.
      const taken = new Set([picks[0], ...rivals.slice(0, foes)]);
      const list = rivals.slice(0, foes).map((id) => {
        const left = ready.filter((d) => d.group === 'starter' && !taken.has(d.id));
        const pool = left.length ? left : ready;
        const deck = deckOf(id) ?? pool[Math.floor(Math.random() * pool.length)]!;
        taken.add(deck.id);
        return deck;
      });
      const called = list.map(shortName);
      const seatsOf = list.map((d, i) => ({ ...seatFromDeck(SEAT_IDS[i + 1]!, called.indexOf(called[i]!) === i ? called[i]! : `${called[i]} ${called.slice(0, i + 1).filter((n) => n === called[i]).length}`, d, lookup), computer: true }));
      try {
        localStorage.setItem(FOES_KEY, String(foes));
      } catch {
        /* not remembered */
      }
      onStart({ seats: [seatFromDeck('p1', 'You', deckOf(picks[0])!, lookup), ...seatsOf], seed, mode, ...who });
      return;
    }
    const list = SEAT_IDS.slice(0, count).map((id, i) => seatFromDeck(id, names[i]!.trim() || `Player ${i + 1}`, deckOf(picks[i])!, lookup));
    onStart({ seats: list, seed, mode, ...who });
  };

  const commandersOf = (deck: Deck | undefined) => (deck?.commanders ?? []).map((n) => lookup(n)).filter((c): c is CardDef => Boolean(c));
  const deckNiche = (i: number, label: string) => {
    const deck = deckOf(picks[i]);
    const report = deck ? reports.get(deck.id) : undefined;
    return (
      <li key={i}>
        <Niche colors={report?.identity ?? []} cards={commandersOf(deck)}>
          {seats === 1 ? (
            <span className="seat-label">{label}</span>
          ) : (
            <input className="text-input seat-name" value={names[i]} onChange={(e) => setNames(names.map((n, j) => (j === i ? e.target.value : n)))} aria-label={`Player ${i + 1} name`} />
          )}
          <select className="text-input" value={picks[i]} onChange={(e) => setPicks(chosenDecks.map((p, j) => (j === i ? e.target.value : p)))} aria-label={`${label} deck`}>
            {!deck && <option value="">Choose a deck…</option>}
            <DeckOptions decks={all} />
          </select>
          {report && deck && (
            <span className={report.problems.length ? 'deck-status warn' : 'deck-status ok'}>
              <Identity colors={report.identity} />
              {report.problems.length ? `${report.problems.length} deck problem${report.problems.length > 1 ? 's' : ''}` : 'Legal'}
              {report.problems.length > 0 && !isReady(deck) && (
                <button type="button" className="linkish" onClick={() => onEditDeck(deck.id)}>
                  Fix
                </button>
              )}
            </span>
          )}
        </Niche>
      </li>
    );
  };
  const rivalNiche = (i: number) => {
    const deck = deckOf(rivals[i]);
    const report = deck ? reports.get(deck.id) : undefined;
    return (
      <li key={`rival${i}`}>
        <Niche colors={report?.identity ?? []} cards={commandersOf(deck)} className={deck ? '' : 'dummy'} empty={<Rose detail="full" colors={[]} />}>
          <span className="seat-label">{foes > 1 ? `Opponent ${i + 1}` : 'Opponent'}</span>
          <select className="text-input" value={rivals[i]} onChange={(e) => setRivals(rivals.map((p, j) => (j === i ? e.target.value : p)))} aria-label={`Opponent ${i + 1} deck`}>
            <option value={RANDOM}>Any of the ready decks</option>
            <DeckOptions decks={all} />
          </select>
          <span className="muted small">{deck ? (isReady(deck) && deck.about) || (isReady(deck) ? 'Built on combos, which the computer doesn’t play.' : deck.name) : 'Picked as the game starts.'}</span>
        </Niche>
      </li>
    );
  };
  // The page stands in the light of the decks chosen on it.
  const chosen = lookOf(SEAT_IDS.slice(0, seats).flatMap((_, i) => commandersOf(deckOf(picks[i])))).colors;

  return (
    <>
      <div className="backlight" aria-hidden="true">
        <Light colors={chosen} sun={0.42} power={0.85} size={1.25} at={[0.5, 0.6]} />
      </div>
      <div className="page setup">
      <h2 className="page-title">New game</h2>
      {notice && <p className="banner warn">{notice}</p>}
      {saved && (
        <div className="banner resume">
          <span>
            Saved {modeOf(saved.setup) === 'solo' ? 'playtest' : 'game'} from {new Date(saved.savedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}: {saved.setup.seats.map((s) => s.name).join(' vs ')}.
          </span>
          <button type="button" className="primary" onClick={onResume}>
            Resume
          </button>
        </div>
      )}
      <>
          <div className="mode-cards" role="radiogroup" aria-label="Kind of game">
            {MODES.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={mode === m.id} className={`mode-card${mode === m.id ? ' on' : ''}`} onClick={() => (setMode(m.id), table && m.id !== 'online' && onClearTable())}>
                <strong>{m.title}</strong>
                <span>{m.text}</span>
              </button>
            ))}
          </div>
          <p className="mode-note">{MODES.find((m) => m.id === mode)!.text}</p>
          {mode === 'online' && <OnlineSetup key={`${table ?? ''}${all.length ? '' : '-'}`} decks={all} lookup={lookup} code={table} onSeat={onSeat} onClearCode={onClearTable} />}
          {(mode === 'open' || mode === 'hotseat') && (
            <div className="seg-group" role="radiogroup" aria-label="Players">
              <span className="seg-label">Players</span>
              {[2, 3, 4].map((n) => (
                <button key={n} type="button" role="radio" aria-checked={count === n} className={count === n ? 'seg active' : 'seg'} onClick={() => setCount(n)}>
                  {n}
                </button>
              ))}
            </div>
          )}
          {mode === 'versus' && (
            <div className="seg-group" role="radiogroup" aria-label="Opponents">
              <span className="seg-label">Opponents</span>
              {[1, 2, 3].map((n) => (
                <button key={n} type="button" role="radio" aria-checked={foes === n} className={foes === n ? 'seg active' : 'seg'} onClick={() => setFoes(n)}>
                  {n}
                </button>
              ))}
            </div>
          )}
          {mode !== 'online' && <ol className="seat-setup">
            {mode === 'versus' ? (
              <>
                {deckNiche(0, 'Your deck')}
                {[0, 1, 2].slice(0, foes).map(rivalNiche)}
              </>
            ) : mode === 'solo' ? (
              <>
                {deckNiche(0, 'Your deck')}
                <li>
                  <Niche colors={[]} cards={[]} className="dummy" empty={<Rose detail="full" colors={[]} />}>
                    <span className="seat-label">Practice dummy</span>
                    <span className="muted small">100 {dummyLand}. It never plays, blocks or responds; attack it to see damage land.</span>
                  </Niche>
                </li>
              </>
            ) : (
              SEAT_IDS.slice(0, count).map((_, i) => deckNiche(i, names[i] ?? `Player ${i + 1}`))
            )}
          </ol>}
          {mode !== 'online' && <div className="setup-go">
          <label className="inline-field">
            <span>Who goes first</span>
            <select className="text-input" value={first} onChange={(e) => setFirst(e.target.value)}>
              <option value="random">Random</option>
              {seats === 1 ? (
                <>
                  <option value="p1">You</option>
                  {mode === 'solo' ? <option value="p2">The dummy</option> : [0, 1, 2].slice(0, foes).map((i) => (
                    <option key={i} value={SEAT_IDS[i + 1]}>
                      {foes > 1 ? `Opponent ${i + 1}` : 'Your opponent'}
                    </option>
                  ))}
                </>
              ) : (
                SEAT_IDS.slice(0, count).map((id, i) => (
                  <option key={id} value={id}>
                    {names[i]}
                  </option>
                ))
              )}
            </select>
          </label>
          <button type="button" className="primary big start" disabled={!canStart} onClick={go}>
            Start game
          </button>
          </div>}
          <p className="hint">
            {decks.length ? (
              'Decks with problems can still be played; the engine plays whatever is in them.'
            ) : (
              <>
                These decks come with the app. To play your own, <a href="#/decks">paste its list</a>.
              </>
            )}
          </p>
      </>
    </div>
    </>
  );
}

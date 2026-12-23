import type { CardDef } from '@mtg/schema';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Light } from '../components/Light';
import { lookOf } from '../components/Mat';
import { Niche } from '../components/Niche';
import { Rose } from '../components/Rose';
import { deckCount, type Deck } from '../deck/model';
import { setSeatSkins } from '../skins';
import { ask, deckFor, dropTicket, keepTicket, OnlineGame, serverAddress, serverThere, setServerAddress, tickets, type RoomInfo, type Ticket } from './online';
import { seatFromDeck } from './session';
import { Table, type Live } from './Table';

const NAME = 'mtg-name';
const CLOCKS = [
  { value: 0, label: 'No limit' },
  { value: 45, label: '45 seconds' },
  { value: 90, label: '90 seconds' },
  { value: 180, label: '3 minutes' },
];
const remembered = (): string => {
  try {
    return localStorage.getItem(NAME) ?? '';
  } catch {
    return '';
  }
};

/** Opening a table, or sitting down at one. */
export function OnlineSetup({ decks, lookup, code, onSeat, onClearCode }: { decks: Deck[]; lookup: (n: string) => CardDef | undefined; code: string | null; onSeat: (t: Ticket) => void; onClearCode: () => void }) {
  const [server, setServer] = useState(serverAddress);
  const [there, setThere] = useState<boolean | null>(null);
  const [name, setName] = useState(remembered);
  const [deckId, setDeckId] = useState(decks[0]?.id ?? '');
  const [typed, setTyped] = useState(code ?? '');
  const [clock, setClock] = useState(0);
  const [watch, setWatch] = useState(false);
  const [room, setRoom] = useState<RoomInfo | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let on = true;
    setThere(null);
    void serverThere(server).then((ok) => on && setThere(ok));
    return () => void (on = false);
  }, [server]);
  const wanted = typed.trim().toUpperCase();
  const full = /^[A-Z2-9]{6}$/.test(wanted);
  // Who is at the table, before sitting down at it.
  useEffect(() => {
    setRoom(null);
    if (!there || !full) return;
    let on = true;
    ask<RoomInfo>(server, `/${wanted}`).then(
      (r) => on && (setRoom(r), setProblem(null)),
      (err: Error) => on && setProblem(err.message),
    );
    return () => void (on = false);
  }, [there, server, wanted, full]);

  const deck = decks.find((d) => d.id === deckId);
  const mine = tickets().filter((t) => t.server === server);
  const own = mine.find((t) => t.code === wanted);
  const go = async (path: string, extra: object) => {
    if (!deck || !name.trim()) return;
    setBusy(true);
    setProblem(null);
    try {
      localStorage.setItem(NAME, name.trim());
    } catch {
      /* asked again next time */
    }
    try {
      const r = await ask<{ code: string; token: string }>(server, path, { name: name.trim(), deck: deckFor(seatFromDeck('p1', name.trim(), deck, lookup)), ...extra });
      const t = { server, code: r.code, token: r.token };
      keepTicket(t);
      onSeat(t);
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (there === false)
    return (
      <div className="online-setup">
        <p>Playing on separate devices takes a game server, and there is none at {server}. This copy of MagicEngine runs in your browser alone.</p>
        <ServerField server={server} onChange={(s) => (setServerAddress(s), setServer(serverAddress()))} />
      </div>
    );
  const ready = Boolean(there && deck && name.trim() && !busy);
  return (
    <div className="online-setup">
      {problem && <p className="banner warn">{problem}</p>}
      <div className="online-you">
        <label className="inline-field">
          <span>Your name</span>
          <input className="text-input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="As the others see it" />
        </label>
        <label className="inline-field">
          <span>Your deck</span>
          <select className="text-input" value={deckId} onChange={(e) => setDeckId(e.target.value)}>
            {decks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({deckCount(d)})
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="online-ways">
        <section>
          <h3>Sit down at a table</h3>
          <label className="inline-field">
            <span>Code</span>
            <input className="text-input code-input" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Six letters" maxLength={6} autoCapitalize="characters" autoComplete="off" spellCheck={false} />
          </label>
          {room && <p className="muted small">{room.seats.length ? `${room.seats.map((s) => `${s.name} (${s.deckName})`).join(', ')} ${room.state === 'waiting' ? 'at the table.' : room.state === 'playing' ? 'are playing.' : 'have finished.'}` : 'Nobody is there yet.'}</p>}
          <div className="btn-row">
            {own?.token ? (
              <button type="button" className="primary" onClick={() => onSeat(own)}>
                Back to your seat
              </button>
            ) : (
              <button type="button" className="primary" disabled={!ready || !room || room.state !== 'waiting' || room.seats.length >= 4} onClick={() => void go(`/${wanted}/join`, {})}>
                Sit down
              </button>
            )}
            {room && room.settings.watch && !own && (
              <button type="button" className="secondary" onClick={() => onSeat({ server, code: wanted, token: null })}>
                Watch
              </button>
            )}
            {code && (
              <button type="button" className="linkish" onClick={onClearCode}>
                Another table
              </button>
            )}
          </div>
        </section>
        {!code && (
          <section>
            <h3>Open a table</h3>
            <label className="inline-field">
              <span>Time for a decision</span>
              <select className="text-input" value={clock} onChange={(e) => setClock(Number(e.target.value))}>
                {CLOCKS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="check small">
              <input type="checkbox" checked={watch} onChange={(e) => setWatch(e.target.checked)} />
              Others may watch (they see no hands)
            </label>
            <div className="btn-row">
              <button type="button" className="primary" disabled={!ready} onClick={() => void go('', { settings: { clock, watch, manual: true } })}>
                Open a table
              </button>
            </div>
          </section>
        )}
      </div>
      {mine.length > 0 && !code && (
        <section className="online-mine">
          <h3>Your tables</h3>
          <ul>
            {mine.slice(0, 6).map((t) => (
              <li key={t.code}>
                <button type="button" className="linkish" onClick={() => onSeat(t)}>
                  {t.code}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ServerField({ server, onChange }: { server: string; onChange: (s: string) => void }) {
  const [v, setV] = useState(server === location.origin ? '' : server);
  return (
    <form
      className="inline-field"
      onSubmit={(e) => {
        e.preventDefault();
        onChange(v.trim());
      }}
    >
      <span>Game server</span>
      <input className="text-input" type="url" value={v} onChange={(e) => setV(e.target.value)} placeholder="https://…" />
      <button type="submit" className="secondary">
        Try it
      </button>
    </form>
  );
}

/** A seat at a table on a server: the table before the game, and then the game. */
export function OnlineSeat({ ticket, lookup, toolsEl, onLeave }: { ticket: Ticket; lookup: (n: string) => CardDef | undefined; toolsEl: HTMLElement | null; onLeave: () => void }) {
  const [game, setGame] = useState<OnlineGame | null>(null);
  useEffect(() => {
    const g = new OnlineGame(ticket);
    setGame(g);
    return () => g.close();
  }, [ticket]);
  return game ? <Connected key={ticket.code} game={game} lookup={lookup} toolsEl={toolsEl} onLeave={onLeave} /> : null;
}

function Connected({ game, lookup, toolsEl, onLeave }: { game: OnlineGame; lookup: (n: string) => CardDef | undefined; toolsEl: HTMLElement | null; onLeave: () => void }) {
  useSyncExternalStore(game.subscribe, game.at);
  const [live, setLive] = useState<Live | null>(null);
  const begun = Boolean(game.state);
  useEffect(() => {
    if (!begun || live) return;
    const setup = game.setup();
    setSeatSkins(Object.fromEntries(setup.seats.map((s) => [s.id, s.skins ?? {}])));
    const cards = Object.fromEntries(setup.seats.flatMap((s) => s.commanders).flatMap((n) => (lookup(n) ? [[n, lookup(n)!]] : [])));
    setLive({ setup, cards, state: game.state!, actions: [], marks: [], log: [], history: [] });
  }, [begun, live, game, lookup]);
  if (game.problem)
    return (
      <div className="page setup">
        <h2 className="page-title">
          Table <span className="table-code">{game.ticket.code}</span>
        </h2>
        <p className="banner warn">{game.problem}</p>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            dropTicket(game.ticket.code);
            onLeave();
          }}
        >
          Back
        </button>
      </div>
    );
  if (live) return <Table live={live} setLive={setLive} onLeave={onLeave} toolsEl={toolsEl} online={game} />;
  return <Lobby game={game} lookup={lookup} onLeave={onLeave} />;
}

/** The table before the game: who is there, with what, and how the others get there. */
function Lobby({ game, lookup, onLeave }: { game: OnlineGame; lookup: (n: string) => CardDef | undefined; onLeave: () => void }) {
  const { room, ticket } = game;
  const [problem, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const linkRef = useRef<HTMLInputElement>(null);
  const link = `${location.origin}${location.pathname}#/play/${ticket.code}`;
  const commandersOf = (names: string[]) => names.map((n) => lookup(n)).filter((c): c is CardDef => Boolean(c));
  const colors = useMemo(() => lookOf((room?.seats ?? []).flatMap((s) => commandersOf(s.commanders))).colors, [room]); // eslint-disable-line react-hooks/exhaustive-deps
  const tell = (path: string) => ask<object>(ticket.server, `/${ticket.code}/${path}`, { token: ticket.token }).then(() => setProblem(null), (err: Error) => setProblem(err.message));
  const seats = room?.seats ?? [];
  return (
    <>
      <div className="backlight" aria-hidden="true">
        <Light colors={colors} sun={0.42} power={0.85} size={1.25} at={[0.5, 0.6]} />
      </div>
      <div className="page setup lobby">
        <h2 className="page-title">
          Table <span className="table-code">{ticket.code}</span>
        </h2>
        {problem && <p className="banner warn">{problem}</p>}
        {!game.connected && <p className="banner">Connecting to the table…</p>}
        <div className="invite">
          <label className="inline-field">
            <span>Send the others this link</span>
            <input ref={linkRef} className="text-input" readOnly value={link} onFocus={(e) => e.target.select()} />
          </label>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              navigator.clipboard?.writeText(link).then(
                () => setCopied(true),
                () => linkRef.current?.select(),
              );
            }}
          >
            {copied ? 'Copied' : 'Copy link'}
          </button>
        </div>
        <ol className="seat-setup">
          {seats.map((s) => (
            <li key={s.id}>
              <Niche colors={lookOf(commandersOf(s.commanders)).colors} cards={commandersOf(s.commanders)}>
                <span className="seat-label">
                  {s.name}
                  {s.id === game.seat ? ' (you)' : ''}
                </span>
                <span className="muted small">{s.deckName}</span>
                <span className={s.here ? 'deck-status ok' : 'deck-status warn'}>{s.here ? 'At the table' : 'Away'}</span>
              </Niche>
            </li>
          ))}
          {seats.length < 4 && (
            <li>
              <Niche colors={[]} cards={[]} className="dummy" empty={<Rose detail="full" colors={[]} />}>
                <span className="seat-label">An empty seat</span>
                <span className="muted small">{seats.length < 2 ? 'A game takes two players or more.' : 'The game can start without them.'}</span>
              </Niche>
            </li>
          )}
        </ol>
        <div className="setup-go">
          {game.seat && (
            <button type="button" className="primary big start" disabled={!game.connected || seats.length < 2} onClick={() => void tell('start')}>
              Start with {seats.length} {seats.length === 1 ? 'player' : 'players'}
            </button>
          )}
          <button
            type="button"
            className="secondary"
            onClick={() => {
              if (ticket.token) void tell('leave');
              dropTicket(ticket.code);
              onLeave();
            }}
          >
            Leave the table
          </button>
        </div>
      </div>
    </>
  );
}

/** In the bar over a game: whose decision it is and how long they have, who is away, and whether the connection holds. */
export function OnlineStatus({ game }: { game: OnlineGame }) {
  useSyncExternalStore(game.subscribe, game.at);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!game.deadline) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [game.deadline]);
  if (!game.connected)
    return (
      <span className="online-status lost" role="status">
        Connection lost. Trying again…
      </span>
    );
  const seats = game.room?.seats ?? [];
  const who = seats.find((s) => s.id === game.decider);
  const left = game.deadline ? Math.max(0, Math.ceil((game.deadline - now) / 1000)) : null;
  const away = seats.filter((s) => !s.here && !s.absent && s.id !== game.seat);
  return (
    <>
      {who && (
        <span className={`online-status${who.id === game.seat ? ' mine' : ''}`} role="status">
          {who.id === game.seat ? 'You decide' : `${who.name} decides`}
          {left !== null && <b className={left <= 10 ? 'low' : undefined}>{`${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}</b>}
        </span>
      )}
      {game.seat &&
        game.room?.state === 'playing' &&
        away.map((s) => (
          <button key={s.id} type="button" className="tool" title="From now on they pass and make the plainest choices. If they come back, they decide for themselves again." onClick={() => game.playOnWithout(s.id)}>
            {s.name} is away: play on
          </button>
        ))}
    </>
  );
}

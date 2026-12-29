import type { GameState, PlayerId } from '@mtg/engine';
import { changeText, MOST_ROUNDS, type LoopDone, type ShownLoop } from '@mtg/host';
import { useState } from 'react';
import { RulesText } from '../components/bits';
import { Actions } from './actionbar';
import type { LogLine } from './session';

/**
 * Demonstrating a loop (CR 732.2): the player has gone round it once, sees what each time round comes to, and says how often
 * they do it again. Everything here has been tried on a copy of the game; the engine plays every time round.
 */

/** Where the loop is at, while it is gone round. */
export interface Going {
  rounds: number;
  of: number;
}

interface Way {
  n: number;
  label: string;
}
/** The numbers worth a button: what ends the game first, where the loop does that. */
export function ways(g: GameState, loop: ShownLoop): Way[] {
  const foes = g.order.filter((p) => p !== loop.player && !g.players[p]!.lost);
  const out: Way[] = [];
  if (loop.all && loop.all <= MOST_ROUNDS) out.push({ n: loop.all, label: foes.length > 1 ? 'Until all of them are out' : `Until ${g.players[foes[0]!]!.name} is out` });
  if (loop.first && loop.first !== loop.all && loop.first <= MOST_ROUNDS) out.push({ n: loop.first, label: 'Until the first is out' });
  for (const n of loop.all ? [10] : [10, 100, MOST_ROUNDS]) if (!out.some((x) => x.n === n)) out.push({ n, label: `${n} times` });
  return out;
}

const Listed = ({ texts }: { texts: string[] }) => (
  <>
    {texts.map((t, i) => (
      <span key={i}>
        {i > 0 && ', '}
        <RulesText text={t} />
      </span>
    ))}
  </>
);
/** What is done in it, and what that comes to. `reader`: they are "you". */
function Round({ g, loop, reader }: { g: GameState; loop: ShownLoop; reader: PlayerId | null }) {
  return (
    <>
      {loop.text.length > 0 && (
        <ol className="loop-steps">
          {loop.text.map((t, i) => (
            <li key={i}>
              <RulesText text={t} />
            </li>
          ))}
        </ol>
      )}
      <p className="loop-each">
        Each time: <Listed texts={changeText(g, loop.each, loop.player, 1, reader)} />
      </p>
    </>
  );
}
function Total({ g, loop, n, reader }: { g: GameState; loop: ShownLoop; n: number; reader: PlayerId | null }) {
  const all = loop.all !== undefined && n >= loop.all;
  return (
    <p className="loop-total">
      {loop.steady ? (n === 1 ? 'Once more' : `${n} times`) : `Up to ${n} times, for as long as there is something to pay with`}
      {(loop.steady || all) && (
        <>
          : <Listed texts={all ? [`everyone ${reader === loop.player ? 'else' : `but ${g.players[loop.player]!.name}`} is out of the game`] : changeText(g, loop.each, loop.player, n, reader)} />
        </>
      )}
    </p>
  );
}

/** For the player whose loop it is: how often. */
export function LoopPanel({ g, loop, agree, onStart, onCancel }: { g: GameState; loop: ShownLoop; /** Others have to let it happen: at this screen, or each at their own. */ agree: 'here' | 'theirs' | null; onStart: (n: number) => void; onCancel: () => void }) {
  const offered = ways(g, loop);
  const [n, setN] = useState(offered[0]!.n);
  return (
    <>
      <p className="prompt-kind">Repeat your loop</p>
      <Round g={g} loop={loop} reader={loop.player} />
      <div className="loop-ways" role="group" aria-label="How many times">
        {offered.map((w) => (
          <button key={w.n} type="button" className={w.n === n ? 'chip-btn selected' : 'chip-btn'} aria-pressed={w.n === n} onClick={() => setN(w.n)}>
            {w.label}
          </button>
        ))}
        <input className="mini-input" type="number" min={1} max={MOST_ROUNDS} inputMode="numeric" value={n || ''} aria-label="Times" onChange={(e) => setN(Math.max(0, Math.min(MOST_ROUNDS, Math.floor(Number(e.target.value)) || 0)))} />
      </div>
      {n > 0 && <Total g={g} loop={loop} n={n} reader={loop.player} />}
      {agree && <p className="hint">{agree === 'here' ? 'The others at the table have to let it happen, or say where they stop it.' : 'The others are asked whether they let it happen.'}</p>}
      <Actions>
        <button type="button" className="ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="primary" disabled={!n} onClick={() => onStart(n)}>
          {n === 1 ? 'Once more' : `Repeat ${n || ''} times`}
        </button>
      </Actions>
    </>
  );
}

/** While it is gone round. */
export function LoopGoing({ rounds, of, onStop }: Going & { onStop: () => void }) {
  return (
    <>
      <p className="prompt-kind">Going round</p>
      <p className="loop-count">
        <strong>{rounds}</strong> of {of}
      </p>
      <div className="loop-bar" role="progressbar" aria-valuemin={0} aria-valuemax={of} aria-valuenow={rounds}>
        <span style={{ width: `${Math.round((100 * rounds) / of)}%` }} />
      </div>
      <Actions>
        <button type="button" className="secondary" onClick={onStop}>
          Stop here
        </button>
      </Actions>
    </>
  );
}

const names = (g: GameState, l: readonly PlayerId[]): string => l.map((p) => g.players[p]!.name).join(l.length > 2 ? ', ' : ' and ');
/** Online, once it is proposed: whose word is waited for, or whether this player lets it happen. */
export function LoopProposed({ g, loop, times, waiting, me, onBack, onLet }: { g: GameState; loop: ShownLoop; times: number; waiting: readonly PlayerId[]; me: PlayerId | null; onBack: () => void; onLet: (yes: boolean) => void }) {
  const who = g.players[loop.player]!.name;
  const own = loop.player === me;
  const asked = me !== null && waiting.includes(me);
  return (
    <>
      <p className="prompt-kind">{own ? 'Repeat your loop' : `${who} repeats a loop`}</p>
      <Round g={g} loop={loop} reader={me} />
      <Total g={g} loop={loop} n={times} reader={me} />
      {!asked && <p className="hint">Waiting for {names(g, waiting)} to let it happen.</p>}
      {own ? (
        <Actions>
          <button type="button" className="secondary" onClick={onBack}>
            Take it back
          </button>
        </Actions>
      ) : (
        asked && (
          <>
            <p className="hint">If you stop it, you have priority the first time you would in it.</p>
            <Actions>
              <button type="button" className="secondary" onClick={() => onLet(false)}>
                Stop it
              </button>
              <button type="button" className="primary" onClick={() => onLet(true)}>
                Let it happen
              </button>
            </Actions>
          </>
        )
      )}
    </>
  );
}

/** What to do for a loop to be there: shown where the player asked for one and there is none. */
export function NoLoop({ onCancel }: { onCancel: () => void }) {
  return (
    <>
      <p className="prompt-kind">Repeat a loop</p>
      <p>Go through your loop once by hand, until the table is as it was when you began. Then it can be repeated from here.</p>
      <p className="hint">Nothing you’ve just done goes round again and gets you anywhere.</p>
      <Actions>
        <button type="button" className="primary" onClick={onCancel}>
          OK
        </button>
      </Actions>
    </>
  );
}

/** A loop gone round, as the log has it: for its player, and for the others. */
export function loopLines(before: GameState, done: LoopDone, turn: number, id: () => number): LogLine[] {
  const p = done.player;
  const line = (reader: PlayerId | null): string => {
    const what = changeText(before, done.changes, p, 1, reader).join(', ');
    // (Stopped the first time round: nothing has been repeated.)
    const times = done.rounds === 0 ? 'begins that again' : done.rounds === 1 ? 'does that once more' : `does that ${done.rounds} more times`;
    return `${reader === p ? 'You' : before.players[p]!.name} ${reader === p ? times.replace(/^begins/, 'begin').replace(/^does/, 'do') : times}${what && done.rounds ? `: ${what}` : ''}.${done.stopped ? ` Then ${done.stopped}.` : ''}`;
  };
  return [
    { id: id(), turn, kind: 'play', text: line(p), only: p },
    { id: id(), turn, kind: 'play', text: line(null), not: p },
  ];
}

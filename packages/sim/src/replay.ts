import type { CardDef } from '@mtg/schema';
import { lineFor, Match, narrate } from '@mtg/host';
import type { Cards } from './cards.js';
import { seatWith, type DeckPool } from './decks.js';
import type { Finished } from './run.js';

/** A finished game in words, as someone who isn't playing would have seen it. */
export function describeReplay(r: Finished, pool: DeckPool, cards: Cards): string[] {
  const defs: Record<string, CardDef> = { ...cards.dungeons };
  const seats = r.spec.seats.map((s, i) => seatWith(`p${i + 1}`, `${s.agent} (${s.deck})`, pool.decks.find((d) => d.id === s.deck)!, cards, defs));
  const m = new Match({ seats, seed: r.spec.seed, firstPlayer: 'p1' }, { cards: defs });
  const out: string[] = [];
  let n = 0;
  for (const a of r.log ?? []) {
    const before = m.state;
    const done = m.act(a.player, a);
    if (!done.ok) {
      out.push(`(From here on the game no longer replays: ${done.error} The cards or the engine have changed since it was played.)`);
      break;
    }
    for (const l of narrate(before, m.state, done.events, () => n++)) if (lineFor(l, null)) out.push(l.kind === 'turn' ? `\n${l.text}` : `  ${l.text}`);
  }
  const winner = r.seats.findIndex((s) => s.won);
  out.push('', winner < 0 ? `No winner (${r.result.by}).` : `${r.spec.seats[winner]!.agent} wins with ${r.spec.seats[winner]!.deck}.`);
  return out;
}

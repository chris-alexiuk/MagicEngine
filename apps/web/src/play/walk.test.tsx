import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { CardDef } from '@mtg/schema';
import { apply, legalActions, marks, stateFromView, viewFor, type Action, type GameState, type PendingChoice } from '@mtg/engine';
import { actionLabel, decide, describeGame, dummyAnswer, extraCasts, narrate, needsChoices, type Choosing } from '@mtg/host';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ActionFlow, ChoicePanel } from './Choices';
import { newGame, type GameSetup } from './session';
import { compiled } from './testkit';

/**
 * Every question a game comes to, and every action it offers, drawn once: nothing breaks, nothing is left without a
 * panel, and nothing shown is an id or a word of the engine's own — nor anything the log says, or an agent is told. Random
 * games of random cards, for two or three, played as the plainest player would. `POOL=cards.json.gz GAMES=200 SEED=7 [FOCUS=names.txt] npx vitest run src/play/walk.test.tsx` walks
 * the whole pool; FROM=32 GAMES=1 is game 32 alone.
 */
const pool = process.env.POOL;
const cards: Record<string, CardDef> = pool
  ? Object.fromEntries((JSON.parse(gunzipSync(readFileSync(pool)).toString()) as { cards: CardDef[] }).cards.filter((c) => c.automation === 'full').map((c) => [c.name, c]))
  : compiled([]);
const GAMES = Number(process.env.GAMES ?? 2);
const FROM = Number(process.env.FROM ?? 0);
/** A pattern of names, in a file, as `tools/dev/pool.py focus` writes it: every other card is one of those. */
const focus = process.env.FOCUS ? new RegExp(readFileSync(process.env.FOCUS, 'utf8').trim().replace(/\\([^.*+?^${}()|[\]\\/])/g, '$1'), 'u') : null;
const only = focus && Object.keys(cards).filter((n) => focus.test(n));

const dice = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
/** Words that are the engine's own: an id, a name with an underscore, a thing that isn't there. */
const RAW = /\b(?:undefined|NaN|\[object Object\]|o\d{2,}|p[12]|[a-z]+_[a-z_]+)\b/;
/** An agent is told ids, in brackets: those are its handles. */
const WORD = /\b(?:undefined|NaN|\[object Object\]|p[123]|[a-z]+_[a-z_]+)\b/;
const textOf = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ');

describe('every question of a game can be drawn', () => {
  it(`${GAMES} random games`, { timeout: 3_600_000 }, () => {
    const wrong = new Map<string, { n: number; eg: string }>();
    const note = (what: string, eg: string) => {
      const w = wrong.get(what);
      if (w) w.n++;
      else wrong.set(what, { n: 1, eg });
    };
    const aside = /Conspiracy|Plane\b|Phenomenon|Scheme|Vanguard|Attraction|Sticker|Dungeon|Contraption|Hero/;
    const names = Object.keys(cards).filter((n) => !cards[n]!.faces[0]!.supertypes.includes('Basic') && !aside.test(cards[n]!.faces[0]!.typeLine));
    const leaders = names.filter((n) => cards[n]!.faces[0]!.supertypes.includes('Legendary') && cards[n]!.faces[0]!.types.includes('Creature'));
    const drawn = new Map<string, number>();
    for (let game = FROM; game < FROM + GAMES; game++) {
      const roll = dice(game * 7919 + Number(process.env.SEED ?? 1));
      const one = <T,>(l: readonly T[]): T => l[Math.floor(roll() * l.length)]!;
      const LANDS = ['Island', 'Forest', 'Swamp', 'Mountain', 'Plains'].filter((x) => cards[x]);
      const seat = (id: string, name: string) => {
        const leader = one(leaders);
        const spells = Array.from({ length: 74 }, () => one(only && roll() < 0.5 ? only : names));
        return { id, name, deckName: name, commanders: [leader], cards: [leader, ...spells, ...Array.from({ length: 25 }, (_, i) => LANDS[i % LANDS.length]!)] };
      };
      let g: GameState;
      try {
        const seats = [seat('p1', 'Ann'), seat('p2', 'Ben'), ...(game % 3 === 2 ? [seat('p3', 'Cleo')] : [])];
        g = newGame({ seed: game + 1, mode: 'solo', seats } as unknown as GameSetup, cards).state;
      } catch (err) {
        note(`a game doesn’t begin: ${err instanceof Error ? err.message : String(err)}`, `game ${game}`);
        continue;
      }
      let lines = 0;
      const go = (action: Action) => {
        const r = apply(g, action);
        if (!r.ok) return false;
        try {
          for (const l of narrate(g, r.state, r.events, () => ++lines)) if (RAW.test(l.text)) note(`the log says “${RAW.exec(l.text)![0]}”`, `game ${game}: ${l.text}`.slice(0, 260));
        } catch (err) {
          note(`the log breaks: ${err instanceof Error ? err.message : String(err)}`, `game ${game}: ${JSON.stringify(action)}`.slice(0, 260));
        }
        g = r.state;
        return true;
      };
      /** What an agent in that seat would be told, and the first thing it would be asked. */
      const told = (who: string, where: string) => {
        try {
          const view = stateFromView(viewFor(g, who));
          const text = [describeGame(view, who)];
          const asked = decide(view, who).next();
          if (!asked.done) text.push(asked.value.text, ...asked.value.options);
          for (const t of text) if (WORD.test(t)) note(`an agent is told “${WORD.exec(t)![0]}”`, `${where} … ${t.slice(Math.max(0, WORD.exec(t)!.index - 80), WORD.exec(t)!.index + 60).replace(/\n/g, ' / ')}`);
        } catch (err) {
          note(`an agent can’t be told: ${err instanceof Error ? err.message : String(err)}`, where);
        }
      };
      for (let step = 0; step < 900 && !g.over && g.turn < 16; step++) {
        const p = g.pending;
        if (p) {
          const where = `game ${game} step ${step}: ${p.kind} ${'sourceName' in p ? p.sourceName : ''} ${'text' in p ? p.text : ''}`.slice(0, 220);
          drawn.set(p.kind, (drawn.get(p.kind) ?? 0) + 1);
          try {
            const view = viewFor(g, p.player);
            const html = renderToStaticMarkup(<ChoicePanel g={g} view={view} pending={view.pending as PendingChoice} me={p.player} answer={() => {}} act={() => {}} setPick={() => {}} />);
            const raw = RAW.exec(textOf(html));
            if (raw) note(`${p.kind} shows “${raw[0]}”`, where);
            if (/fallback/i.test(html)) note(`${p.kind} has no panel`, where);
          } catch (err) {
            note(`${p.kind} breaks: ${err instanceof Error ? err.message : String(err)}`, where);
          }
          told(p.player, where);
          const said = dummyAnswer(g);
          if (!said) break;
          if (!go({ type: 'choose', player: said.player, answer: said.answer })) break;
          continue;
        }
        const who = g.priority;
        if (!who) break;
        if (g.step === 'main1' && g.active === who && g.stack.length === 0 && !g.players[who]!.pool.G) {
          g = structuredClone(g);
          Object.assign(g.players[who]!.pool, { W: 9, U: 9, B: 9, R: 9, G: 9, C: 9 });
        }
        if (step % 5 === 0) told(who, `game ${game} step ${step}`);
        for (const [id, l] of Object.entries(marks(g, who))) for (const m of l) if (RAW.test(m)) note(`a mark says “${m}”`, g.objects[id]!.card);
        const listed = legalActions(g, who).filter((a) => a.type !== 'activate_manual' && a.type !== 'pass');
        for (const a of listed) {
          const name = 'object' in a ? (g.cards[g.objects[a.object]?.card ?? '']?.name ?? '') : '';
          const where = `game ${game} step ${step}: ${name}: ${JSON.stringify(a)}`.slice(0, 260);
          try {
            const label = actionLabel(g, a);
            const raw = RAW.exec(label) ?? (a.type === 'cast' ? /\((?!morph|megamorph|disguise|free|first|second)[a-z][a-z ]+\)/.exec(label) : null);
            if (raw) note(`an action is called “${label.slice(0, 80)}”`, where);
            if ((a.type === 'cast' || a.type === 'activate' || a.type === 'activate_mana' || a.type === 'turn_face_up') && needsChoices(g, a as Choosing)) {
              const html = renderToStaticMarkup(<ActionFlow g={g} view={viewFor(g, who)} action={a as Choosing} setPick={() => {}} onCommit={() => {}} onCancel={() => {}} />);
              const shown = RAW.exec(textOf(html));
              if (shown) note(`the choices of an action show “${shown[0]}”`, where);
            }
          } catch (err) {
            note(`an action breaks: ${err instanceof Error ? err.message : String(err)}`, where);
          }
        }
        const real = listed.filter((a) => a.type !== 'activate_mana');
        let next: Action = { type: 'pass', player: who };
        if (real.length && roll() < 0.75) {
          next = one(real);
          if (roll() < 0.2 && 'object' in next) next = one([next, ...extraCasts(g, next.object, listed)]);
        }
        if (!go(next) && !go({ type: 'pass', player: who })) break;
      }
    }
    process.stderr.write([...drawn].map(([k, n]) => `${k} ${n}`).join(', ') + '\n');
    expect([...wrong].sort((a, b) => b[1].n - a[1].n).map(([what, w]) => `×${w.n} ${what} — e.g. ${w.eg}`)).toEqual([]);
  });
});

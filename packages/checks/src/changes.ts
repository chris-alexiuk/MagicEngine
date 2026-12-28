import type { CardReport } from '@mtg/engine/checks';
import type { Automation, CardDB } from '@mtg/schema';

/** What changed between two runs of the card checks. */

/** How a card was played and what came of it are told the same way in results of the same format. */
export const FORMAT = 3;

/** A card's result, with the grade the compiler gave it and how much it is played. */
export type Row = CardReport & { id: string; name: string; grade: Automation; rank?: number };
export interface Checks {
  builtAt: string;
  format?: number;
  /** The commit the engine and compiler were at (--commit). */
  commit?: string;
  cards: Record<string, Row>;
}

export interface Changes {
  /** In the earlier pool, not in this one. */
  lost: string[];
  /** Were fully automatic, aren't now: the name and why. */
  regraded: string[];
  /** Weren't fully automatic, are now. */
  promoted: string[];
  /** No certain problem before, one now (and not fully automatic before either). */
  broke: string[];
  /** A certain problem before, none now (and still not fully automatic). */
  mended: string[];
  /** Played differently than before (and not listed above). */
  moved: string[];
  notes: string[];
}

export const byRank = (a: { rank?: number; name: string }, b: { rank?: number; name: string }): number => (a.rank ?? 1e9) - (b.rank ?? 1e9) || a.name.localeCompare(b.name);
export const fully = (r: Row): boolean => r.grade === 'full' && !r.issues.length;

/** How a card's play differs, for a person: the first run that isn't as it was. */
function difference(was: Row, now: Row): string {
  const i = now.runs.findIndex((run, k) => run.fp !== was.runs[k]?.fp);
  const [run, old] = [now.runs[i], was.runs[i]];
  if (!run) return was.runs.length > now.runs.length ? `no longer: ${was.runs[now.runs.length]!.label}` : 'what is noted about it changed';
  if (!old) return `new: ${run.label} (${run.outcome})`;
  if (old.label !== run.label) return `${run.label}: was ${old.label}`;
  if (old.outcome !== run.outcome) return `${run.label}: ${old.outcome} → ${run.outcome}`;
  const some = (did: string[]): string => `[${did.slice(0, 2).join('; ')}]`;
  return `${run.label}: ${some(old.did)} → ${some(run.did)}`;
}

export function compare(before: Checks, now: Checks, pools?: { before: CardDB; now: CardDB }): Changes {
  const c: Changes = { lost: [], regraded: [], promoted: [], broke: [], mended: [], moved: [], notes: [] };
  if (pools) {
    const here = new Set(pools.now.cards.map((x) => x.id));
    c.lost = pools.before.cards.filter((x) => !here.has(x.id)).sort(byRank).map((x) => x.name);
  }
  const told = before.format === now.format;
  if (!told) c.notes.push('The run before told what happens in another format: how cards play isn’t compared this once.');
  for (const r of Object.values(now.cards).sort(byRank)) {
    const was = before.cards[r.id];
    if (!was) continue;
    if (fully(was) && !fully(r)) c.regraded.push(`${r.name} — ${r.issues[0] ?? `the compiler reads less of it now (${r.grade})`}`);
    else if (!fully(was) && fully(r)) c.promoted.push(r.name);
    else if (!was.issues.length && r.issues.length) c.broke.push(`${r.name} — ${r.issues[0]}`);
    else if (was.issues.length && !r.issues.length) c.mended.push(r.name);
    else if (told && was.fp !== r.fp) c.moved.push(`${r.name} — ${difference(was, r)}`);
  }
  return c;
}

export function markdown(now: Checks, before?: Checks, c?: Changes): string {
  const rows = Object.values(now.cards);
  const count = (cs: Checks): number => Object.values(cs.cards).filter(fully).length;
  const out: string[] = ['# Card checks', '', `${rows.length} cards checked in the sandbox, ${rows.reduce((n, r) => n + r.runs.length, 0)} runs.`, ''];
  for (const note of c?.notes ?? []) out.push(note, '');
  out.push(`Fully automatic: **${count(now)}**${before ? ` (was ${count(before)})` : ''}. With a certain problem: ${rows.filter((r) => r.issues.length).length}. To look at: ${rows.filter((r) => !r.issues.length && r.warnings.length).length}.`);
  const section = (title: string, list: string[], max: number): void => {
    out.push('', `## ${title}: ${list.length}`, ...list.slice(0, max).map((line) => `- ${line}`));
    if (list.length > max) out.push(`- … and ${list.length - max} more (most-played first)`);
  };
  if (c) {
    section('Left the pool', c.lost, 60);
    section('No longer fully automatic', c.regraded, 80);
    section('Fully automatic now', c.promoted, 80);
    section('A certain problem that is new', c.broke, 60);
    section('A certain problem that is gone', c.mended, 60);
    section('Played differently than before', c.moved, 120);
  }
  return `${out.join('\n')}\n`;
}

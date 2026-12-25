import type { CardDef } from '@mtg/schema';
import { Judge, type Key } from './judge.js';
import { Reader, TYPE, type Sheet } from './sheets.js';
import { shown, type Found, type Study } from './study.js';
import { survey, type Survey } from './survey.js';

/** What the engine has to say about a study before anything is counted (kept beside it: studies/NAME.survey.json). */
export interface Prepared extends Survey {
  found: Found;
}

export interface Field {
  name: string;
  commanders: string[];
  main: Record<string, number>;
  entries: number;
}

/** The key spells of a study, in the list and among the candidates; and the protections. */
export function pieces(study: Study, find: (n: string) => CardDef | undefined, found: Found): { sheets: Sheet[]; keys: Key[]; protections: string[] } {
  const identity = new Set(study.commanders.flatMap((n) => find(n)!.colorIdentity as string[]));
  const reader = new Reader(['W', 'U', 'B', 'R', 'G'].filter((c) => identity.has(c)));
  const names = [...new Set([...study.main, ...(study.candidates ?? [])])];
  const sheets = names.map((n) => { const d = find(n); if (!d) throw new Error(`no card named ${n}`); return shown(reader, d, found[n]); });
  const backup = new Set((study.backups ?? []).flatMap((b) => b.cards));
  for (const s of sheets) if (s.name === study.star && !(s.types & TYPE.Creature)) backup.add(s.name);
  const keys = sheets.filter((s) => s.goal || backup.has(s.name)).map((s): Key => ({ name: s.name, kind: backup.has(s.name) ? (s.types & 48 ? 'goalspell' : 'engine') : s.kind }));
  return { sheets, keys, protections: sheets.filter((s) => s.protect && s.kind !== 'board').map((s) => s.name) };
}

export function judgeOf(study: Study, find: (n: string) => CardDef | undefined): Judge {
  return new Judge({ find, commander: study.commanders[0]!, star: study.star, creature: 'Ornithopter' });
}

/** `part` of `of`: the key spells shared out over several processes. */
export function prepare(study: Study, find: (n: string) => CardDef | undefined, field: readonly Field[], say: (text: string) => void, part = 0, of = 1): Prepared {
  const judge = judgeOf(study, find);
  const found: Found = {};
  // (What an unread spell does to the star is worth knowing of a creature; a spell is only ever cast.)
  if (find(study.star)!.faces[0]!.types.includes('Creature')) for (const s of pieces(study, find, {}).sheets) if (s.kind === 'blank' && !s.protect && s.types & 48) { const f = judge.finds(s.name); if (f) found[s.name] = f; }
  const { keys, protections } = pieces(study, find, found);
  const cards = [...new Set([...field.flatMap((d) => Object.keys(d.main)), ...study.main])].sort().map((n) => find(n)).filter((c): c is CardDef => Boolean(c));
  return { found, ...survey(judge, { keys: keys.filter((_, i) => i % of === part), cards, protections }, say) };
}

/** As it is kept in a file: the protections that beat an answer as bits. */
export interface Packed {
  protections: string[];
  found: Found;
  hate: Survey['hate'];
  early?: Survey['early'];
  answers: Record<string, Record<string, number>>;
  abilities: Record<string, Record<string, number>>;
}
export function pack(p: Prepared): Packed {
  const protections = [...new Set([p.answers, p.abilities].flatMap((x) => Object.values(x).flatMap((a) => Object.values(a).flat())))].sort();
  if (protections.length > 32) throw new Error('more than thirty-two protections');
  const bits = (x: Survey['answers']): Packed['answers'] => Object.fromEntries(Object.entries(x).map(([k, a]) => [k, Object.fromEntries(Object.entries(a).map(([n, beaten]) => [n, beaten.reduce((m, b) => (m | (1 << protections.indexOf(b))) >>> 0, 0)]))]));
  return { protections, found: p.found, hate: p.hate, ...(Object.keys(p.early).length ? { early: p.early } : {}), answers: bits(p.answers), abilities: bits(p.abilities) };
}
export function unpack(p: Packed): Prepared {
  const names = (x: Packed['answers']): Survey['answers'] => Object.fromEntries(Object.entries(x).map(([k, a]) => [k, Object.fromEntries(Object.entries(a).map(([n, m]) => [n, p.protections.filter((_, i) => m >>> i & 1)]))]));
  return { found: p.found, hate: p.hate, early: p.early ?? {}, answers: names(p.answers), abilities: names(p.abilities) };
}

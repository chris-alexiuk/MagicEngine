/**
 * Changing words (CR 612), looked at from both sides: in the text of a card, which is then compiled, and in the compiled card, as the
 * engine does it while it plays (crates/engine/src/reword.rs). Both should come to the same.
 *
 *   node --import tsx src/reworded.ts CARDS.json.gz [--kind color|land_type|creature_type] [--card "Name"] [--accept]
 *
 * Every word of every card it reads in full is changed once. The changed text isn't always the better judge: it takes a name for a word
 * ("Metallic Sliver"), or can't be read any more. Cards like that are on record (reworded.known.txt; --accept writes them down once they
 * have been looked at); one that isn't is an error.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { reparseDB } from '@mtg/compiler';
import { reworded, type WordChange } from '@mtg/engine/checks';
import { SUBTYPES, type CardDB, type CardDef } from '@mtg/schema';
import { first, flag, opt, read } from './cli.js';

const KNOWN = fileURLToPath(new URL('../reworded.known.txt', import.meta.url));
const db = read<CardDB>(first!);
const COLOR: Record<string, string> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
const LANDS = ['Island', 'Swamp', 'Mountain', 'Forest', 'Plains'];
const TYPES = SUBTYPES.creature;
const PLURAL: Record<string, string> = { Mouse: 'Mice', Ox: 'Oxen', Hero: 'Heroes' };
const plural = (w: string) =>
  PLURAL[w] ??
  (/^(Plains|Sheep|Fish|Merfolk|Kithkin|Eldrazi|Samurai|Myr)$/.test(w) ? w : /(?:lf|arf)$/.test(w) ? `${w.slice(0, -1)}ves` : /(?:s|ch|x)$/.test(w) ? `${w}es` : /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`);
const up = (s: string) => s[0]!.toUpperCase() + s.slice(1);

interface Word {
  kind: WordChange['kind'];
  from: string;
  to: string;
}
const letter = (kind: string, w: string) => (kind === 'color' ? COLOR[w]! : w);
/** The text with that word changed; a card's name isn't text of that kind (CR 612.2). */
const change = (text: string, names: string[], w: Word): string => {
  const kept: string[] = [];
  let t = text;
  const keep = (re: RegExp) => (t = t.replace(re, (x) => `\u0001${kept.push(x) - 1}\u0002`));
  for (const n of names) keep(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'));
  keep(/\bnamed [A-Z][\w'’,-]*(?: (?:[A-Z][\w'’,-]*|of|the|in|and|to|a|for|from))*/g);
  const forms: [string, string][] = [[plural(w.from), plural(w.to)], [w.from, w.to]];
  for (const [a, b] of forms) {
    t = t.replace(new RegExp(`\\b([Nn]on-?)?(${a}|${up(a)})(walk|cycling)?\\b`, 'g'), (_, non, x: string, walk) => `${non ?? ''}${x[0] === x[0]!.toUpperCase() ? up(b) : b}${walk ?? ''}`);
    if (w.kind === 'land_type') t = t.replace(new RegExp(`\\b${a.toLowerCase()}walk\\b`, 'g'), `${b.toLowerCase()}walk`);
  }
  return t.replace(/\u0001(\d+)\u0002/g, (_, i) => kept[Number(i)]!);
};
const TEXTS = new Set(['text', 'oracle', 'typeLine', 'labels', 'img']);
const bare = (x: unknown): unknown =>
  Array.isArray(x) ? (x.every((v) => typeof v === 'string') ? [...x].sort() : x.map(bare)) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([k]) => !TEXTS.has(k)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, bare(v)])) : x;

const asked: { card: CardDef; w: Word }[] = [];
for (const card of db.cards) {
  if (card.automation !== 'full' || (opt('--card') && card.name !== opt('--card'))) continue;
  const text = card.faces.map((f) => `${f.typeLine} ${f.oracle}`).join(' ');
  for (const [kind, words] of [['color', Object.keys(COLOR)], ['land_type', LANDS], ['creature_type', TYPES]] as const) {
    if (opt('--kind') && opt('--kind') !== kind) continue;
    const there = (x: string) => new RegExp(`\\b(?:[Nn]on-?)?(?:${x}|${plural(x)}|${x.toLowerCase()})(?:walk|cycling)?\\b`, kind === 'color' ? 'i' : '').test(text);
    const spare = (kind === 'creature_type' ? ['Goblin', 'Zombie', 'Bear', 'Knight'] : words).filter((x) => !there(x));
    if (spare.length) for (const from of words.filter(there)) if (from !== spare[0]) asked.push({ card, w: { kind, from, to: spare[0]! } });
  }
}
const texts = asked.map(({ card, w }) => {
  const names = [...new Set([card.name, ...card.faces.map((f) => f.name)])].sort((a, b) => b.length - a.length);
  const faces = card.faces.map((f) => ({ ...f, oracle: change(f.oracle, names, w), typeLine: change(f.typeLine, [], w), subtypes: f.subtypes.map((x) => (x === w.from ? w.to : x)) }));
  return { ...card, faces } as CardDef;
});
const made = reparseDB({ ...db, cards: texts, tokens: [] }).cards;
let same = 0;
let unread = 0;
const bad: string[] = [];
made.forEach((m, i) => {
  const { card, w } = asked[i]!;
  if (m.automation !== 'full') return void unread++;
  m.faces.forEach((f, j) => {
    const was = card.faces[j]!;
    const said = (x: { keywords: unknown; abilities: unknown }) => JSON.stringify(bare([x.keywords, x.abilities]));
    const word = { kind: w.kind, from: letter(w.kind, w.from), to: letter(w.kind, w.to) };
    const ours = reworded(was, was.name, word);
    const [a, b] = [said(f), said(ours)];
    if (a === b) return void same++;
    let at = 0;
    while (a[at] === b[at]) at++;
    bad.push(`${card.name} [${w.from} → ${w.to}]\n    text: …${a.slice(Math.max(0, at - 90), at + 60)}\n    node: …${b.slice(Math.max(0, at - 90), at + 60)}`);
  });
});
const known = new Set(existsSync(KNOWN) ? readFileSync(KNOWN, 'utf8').split('\n').filter(Boolean) : []);
const fresh = bad.filter((x) => !known.has(x.split('\n')[0]!));
console.log((opt('--card') ? bad : fresh).join('\n'));
console.log(`${asked.length} changes of a word; ${same} faces the same both ways, ${bad.length} not, ${fresh.length} of them not on record; ${unread} texts that can't be read once changed`);
if (flag('--accept')) writeFileSync(KNOWN, `${[...new Set([...(opt('--kind') ? known : []), ...bad.map((x) => x.split('\n')[0]!)])].sort().join('\n')}\n`);
else if (fresh.length) process.exitCode = 1;

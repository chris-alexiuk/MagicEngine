/**
 * Does an ability need its source? (CR 113.7a: once on the stack, an ability exists independently of its source.)
 *
 *   tsx scripts/in-response.ts <cards.json.gz> [--card NAME]... [--text REGEX] [--top N] [--jobs N] [--other] [--token]
 *
 * Every ability the tour (lib/tour.ts) and the sandbox set off is resolved twice from the same moment: as things are,
 * and with its source exiled the moment before. Whatever it does that isn't done to the source must come out the same —
 * and what it needs to know about the source (its power, its controller, what it was attached to, what was chosen for
 * it) is known as it last existed (CR 608.2h). Printed: the abilities that came out differently, with what was missing
 * and what was new. Those that count themselves among "creatures you control", or last only while the source is there,
 * differ rightly.
 *
 * The same is done to the permanent a trigger is about ("whenever another creature enters, … equal to that creature's
 * power"); --other: only that.
 *
 * --token: the source is a token that has left and ceased to exist (CR 111.7), so that nothing of it is there to ask —
 * for the abilities it has as it dies, too ("When this token dies, it deals 1 damage to any target").
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import type { CardDB, CardDef } from '@mtg/schema';
import { apply, type ChoiceAnswer, type GameEvent, type GameState } from '../src/index.js';
import { moveObject } from '../src/zones.js';
import { createBot } from './lib/bot.js';
import { buildBoards, checkCard, copyOf, ME, prepare, type Watched } from './lib/sandbox.js';
import { tour } from './lib/tour.js';

const args = process.argv.slice(2).filter((a) => a !== '--');
const opt = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const only = new Set(args.flatMap((a, i) => (a === '--card' && args[i + 1] !== undefined ? [args[i + 1]!] : [])));
const raw = readFileSync(args[0]!);
const db = JSON.parse((raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw).toString('utf8')) as CardDB;
const JOBS = Number(opt('--jobs') ?? '1');
const top = Number(opt('--top') ?? '0');
const part = opt('--part');
/** Only cards with something in their text. */
const text = opt('--text') === undefined ? null : new RegExp(opt('--text')!, 'i');
let cards = db.cards.filter((c) => c.automation === 'full' && (!only.size || only.has(c.name)) && (!text || c.faces.some((f) => text.test(f.oracle))));
if (top) cards = [...cards].sort((a, b) => ((a as { rank?: number }).rank ?? 1e9) - ((b as { rank?: number }).rank ?? 1e9)).slice(0, top);

const bot = createBot({ rnd: () => 0, constructive: true, protect: () => new Set() });

/** Lets the top of the stack resolve and returns what happened until it had (null: it can't be told). */
function resolve(g: GameState): GameEvent[] | null {
  const id = (g.stack.at(-1) as { id?: string }).id;
  const events: GameEvent[] = [];
  for (let i = 0; i < 60; i++) {
    if (g.over) return null;
    let r;
    if (g.pending) {
      const a = bot.answerFor(g);
      if (!a) return null;
      r = apply(g, { type: 'choose', player: a.player, answer: a.answer });
      const no: ChoiceAnswer | null = a.answer.kind === 'pay' ? { kind: 'pay', pay: false } : a.answer.kind === 'may' ? { kind: 'may', yes: false } : a.answer.kind === 'cast_free' ? { kind: 'cast_free', cast: false } : null;
      if (!r.ok && no) r = apply(g, { type: 'choose', player: a.player, answer: no });
    } else if (g.priority) r = apply(g, { type: 'pass', player: g.priority });
    else return null;
    if (!r.ok) return null;
    g = r.state;
    for (const e of r.events) {
      if ((e.type === 'resolved' || e.type === 'fizzled') && e.entry.kind === 'ability' && e.entry.id === id) return events;
      events.push(e);
    }
  }
  return null;
}

const SKIP = new Set(['passed', 'priority', 'step', 'triggered', 'resolved', 'became_target', 'shuffled', 'revealed', 'mana_added']);
/** An event in words that don't depend on the run: which objects by their card. */
function words(e: GameEvent, g: GameState): string {
  const name = (id: unknown): unknown => (typeof id === 'string' && g.objects[id] ? g.objects[id]!.card : id);
  const { type, ...rest } = e as unknown as Record<string, unknown>;
  const { first: _f, firstGain: _g, firstLoss: _l, life: _t, sourceZcc: _z, counters: _c, nth: _n, ...r } = rest;
  return `${type} ${JSON.stringify(r, (_k, v: unknown) => (typeof v === 'string' && /^[ot]\d+$/.test(v) ? name(v) : v))}`;
}
/** Done to the source itself (or by its going: what was attached to it falls off). */
const about = (e: GameEvent, self: string): boolean => {
  const x = e as unknown as { object?: string; to?: { object?: string } | string; objects?: string[]; blocker?: string };
  return x.object === self || (typeof x.to === 'object' && x.to?.object === self) || x.to === self || Boolean(x.objects?.includes(self)) || e.type === 'unattached';
};

interface Tally {
  cards: number;
  abilities: number;
  same: number;
  lines: string[];
}

/** Both ways of losing something: the source, and — for a trigger about another permanent — that one. */
function each(card: CardDef, where: string, text: string, start: GameState, self: string, tally: Tally): void {
  if (!args.includes('--other')) twice(card, where, text, start, self, tally);
  const entry = start.stack.at(-1);
  const other = entry?.kind === 'ability' ? entry.trigger?.object : undefined;
  if (other && other.id !== self && start.objects[other.id]?.zcc === other.zcc) twice(card, `${where}, without the ${start.objects[other.id]!.card}`, text, start, other.id, tally);
}

const TOKEN = args.includes('--token');
/** The source has left, and as a token it is nowhere (CR 704.5d). */
function vanish(g: GameState, id: string): void {
  if (g.objects[id]?.zone === 'battlefield') moveObject(g, id, 'graveyard', []);
  const o = g.objects[id];
  if (!o) return;
  const zone = o.zone === 'exile' || o.zone === 'command' ? g.zones[o.zone] : o.zone === 'graveyard' || o.zone === 'hand' || o.zone === 'library' ? g.zones[o.zone][o.owner]! : [];
  const i = zone.indexOf(id);
  if (i >= 0) zone.splice(i, 1);
  delete g.objects[id];
}

function twice(card: CardDef, where: string, text: string, start: GameState, self: string, tally: Tally): void {
  const entry = start.stack.at(-1);
  if (!entry || entry.kind !== 'ability' || !start.objects[self] || (!TOKEN && start.objects[self]!.zone !== 'battlefield')) return;
  const a = resolve(start);
  const gone = copyOf(start);
  if (TOKEN) vanish(gone, self);
  else moveObject(gone, self, 'exile', []);
  const b = resolve(gone);
  if (!a) return;
  tally.abilities++;
  const show = (es: GameEvent[] | null, g: GameState): string[] => (es ?? []).filter((e) => !SKIP.has(e.type) && !about(e, self)).map((e) => words(e, g));
  const [x, y] = [show(a, start), show(b, start)];
  const less = [...x];
  const more: string[] = [];
  for (const w of y) {
    const i = less.indexOf(w);
    if (i >= 0) less.splice(i, 1);
    else more.push(w);
  }
  if (b && !less.length && !more.length) return void tally.same++;
  tally.lines.push(`${card.name} [${where}] ${b ? '' : 'STUCK '}missing: ${less.slice(0, 4).join(' ; ') || '-'} | new: ${more.slice(0, 4).join(' ; ') || '-'} | ${text.replace(/\n/g, ' / ').slice(0, 260)}`);
}

function run(list: CardDef[]): Tally {
  prepare([...db.cards, ...db.tokens]);
  const boards = buildBoards({});
  const tally: Tally = { cards: 0, abilities: 0, same: 0, lines: [] };
  for (const card of list) {
    if (++tally.cards % 1000 === 0) process.stderr.write(`${part ?? ''} ${tally.cards} of ${list.length} cards, ${tally.lines.length} to read\n`);
    const seen = new Set<string>();
    const once = (where: string, text: string, start: GameState, self: string): void => {
      if (seen.has(text) || !start.stack.length) return;
      seen.add(text);
      try {
        each(card, where, text, start, self, tally);
      } catch (err) {
        tally.lines.push(`${card.name} [${where}] CRASH ${String((err as Error).message).split('\n')[0]} | ${text.slice(0, 200)}`);
      }
    };
    let toured = false;
    checkCard(card, boards, {
      maxRuns: 3,
      watch: (w: Watched) => {
        // An activated ability, or what triggers as it enters: from the moment it is alone on the stack.
        let g: GameState | null = null;
        if (w.action.type === 'activate' || w.action.type === 'cast') {
          let r = apply(w.start, w.action);
          g = r.ok ? r.state : null;
          for (let i = 0; g && i < 20 && w.action.type === 'cast' && g.objects[w.self]?.zone === 'stack'; i++) {
            const a = g.pending ? bot.answerFor(g) : null;
            r = g.pending ? (a ? apply(g, { type: 'choose', player: a.player, answer: a.answer }) : { ok: false, error: '' }) : apply(g, { type: 'pass', player: g.priority! });
            g = r.ok ? r.state : null;
          }
          for (let i = 0; g?.pending && i < 10; i++) {
            const a = bot.answerFor(g);
            r = a ? apply(g, { type: 'choose', player: a.player, answer: a.answer }) : { ok: false, error: '' };
            g = r.ok ? r.state : null;
          }
          const t = g?.stack.at(-1);
          if (g && t?.kind === 'ability' && t.source.id === w.self && !g.pending) once(w.label, t.text ?? '', g, w.self);
        }
        if (toured || w.end.over || w.end.objects[w.self]?.zone !== 'battlefield' || w.end.pending || w.end.stack.length || w.end.priority !== ME || w.end.active !== ME) return;
        toured = true;
        if (!card.faces.some((f) => /\b(?:When|Whenever|At the)\b/.test(f.oracle.replace(/When (?:this [a-z]+|[^,.]*?) enters,/g, '')))) return;
        for (const s of tour(w.end, w.self)) for (const f of s.fired) once(s.name, f.text, f.start, w.self);
      },
    });
  }
  return tally;
}

const report = (t: Tally): void => {
  for (const l of t.lines.sort()) console.log(l);
  console.log(`${t.cards} cards, ${t.abilities} abilities resolved twice; ${t.same} came out the same, ${t.lines.length} didn't`);
};
if (JOBS > 1 && !part) {
  const self = fileURLToPath(import.meta.url);
  const out = await Promise.all(
    Array.from({ length: JOBS }, (_, k) => new Promise<Tally>((done, fail) => {
      const child = spawn(process.execPath, [...process.execArgv, self, ...args, '--part', `${k}/${JOBS}`], { stdio: ['ignore', 'pipe', 'inherit'] });
      let text = '';
      child.stdout.on('data', (d: Buffer) => (text += d.toString()));
      child.on('exit', (code) => (code ? fail(new Error(`a part ended with ${code}`)) : done(JSON.parse(text) as Tally)));
    })),
  );
  report(out.reduce((a, b) => ({ cards: a.cards + b.cards, abilities: a.abilities + b.abilities, same: a.same + b.same, lines: [...a.lines, ...b.lines] })));
} else {
  const [k, of] = (part ?? '0/1').split('/').map(Number) as [number, number];
  const tally = run(cards.filter((_, i) => i % of === k));
  if (part) process.stdout.write(JSON.stringify(tally));
  else report(tally);
}

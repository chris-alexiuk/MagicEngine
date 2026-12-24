/**
 * A second opinion on what cards do.
 *
 *   tsx scripts/second-reader.ts <cards.json.gz> [--card NAME]... [--text REGEX] [--top N] [--jobs N] [--tour [--stops REGEX]] [--never] [--silent] [--all] [--accept]
 *
 * A card is fully automatic when the compiler read every line of it. If it read a line wrongly, or the engine carries it
 * out wrongly, nothing else notices: the same reading is behind the play and behind every check of it. So the plainest
 * sentences of Magic — draw two cards, deals 3 damage to any target, create a 1/1 token — are read here once more, by a
 * few dozen patterns that share nothing with the grammar, and what they say should happen is counted against what did
 * happen when the sandbox played the card (lib/sandbox.ts).
 *
 * What a sentence says is counted in a few classes: cards drawn, damage, life gained and lost, tokens, cards moved from
 * one zone to another, counters. A sentence these patterns don't know makes the classes it could be about unknown for that
 * play ("If you control a Wizard, draw a card" says nothing certain about drawing), and those aren't compared. A
 * disagreement isn't proof of a bug: it is a card to read. Those that were read and found to play right are on record
 * (second-reader.known.txt) and left out; --all prints them too, --accept adds what this run found to the record.
 *
 * --tour: permanents with abilities that trigger on something else than entering are taken on the tour (lib/tour.ts), and
 * read twice over: what each ability did when it resolved, and — for the commonest conditions (lib/when.ts) — how many
 * times it triggered against how many times its condition was met. --stops: only the stops named so. --never lists the abilities no stop set off, --silent
 * those that did and changed nothing at any of them.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import type { CardDB, CardDef } from '@mtg/schema';
import { activatedAbilities, chars, type GameEvent, type GameObject, type PlayerId } from '../src/index.js';
import { buildBoards, checkCard, differences, ME, prepare, type Watched } from './lib/sandbox.js';
import { tour, type Fired } from './lib/tour.js';
import { expected, noun } from './lib/when.js';

const args = process.argv.slice(2).filter((a) => a !== '--');
const opt = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const all = (name: string): string[] => args.flatMap((a, i) => (a === name && args[i + 1] !== undefined ? [args[i + 1]!] : []));

const raw = readFileSync(args[0]!);
const db = JSON.parse((raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw).toString('utf8')) as CardDB;

// ---------------------------------------------------------------------------
// What happened
// ---------------------------------------------------------------------------

const CLASSES = ['draw', 'they draw', 'damage', 'gain', 'they gain', 'lose', 'they lose', 'tokens', 'dies', 'exile', 'bounce', 'raise', 'reanimate', 'discard', 'they discard', 'mill', 'they mill', 'scry', 'surveil', '+1/+1', '-1/-1', 'tap', 'untap', 'sacrifice', 'counter', 'search', 'shuffle', 'to library', 'pump'] as const;
type Class = (typeof CLASSES)[number];
type Counts = Partial<Record<Class | 'aura', number>>;

function happened(w: Watched): Counts {
  const n: Record<string, number> = {};
  const add = (k: Class | 'aura', by = 1): void => void (n[k] = (n[k] ?? 0) + by);
  let hurt: Record<PlayerId, number> = {};
  const lost: Record<PlayerId, number> = {};
  for (const e of w.events as GameEvent[]) {
    switch (e.type) {
      case 'drew':
        add(e.player === ME ? 'draw' : 'they draw');
        break;
      case 'damage':
        if (e.combat) break;
        add('damage', e.amount);
        if (e.to.kind === 'player') hurt = { ...hurt, [e.to.player]: (hurt[e.to.player] ?? 0) + e.amount };
        break;
      case 'life':
        if (e.delta > 0) add(e.player === ME ? 'gain' : 'they gain', e.delta);
        else lost[e.player] = (lost[e.player] ?? 0) - e.delta;
        break;
      case 'created':
        add('tokens');
        break;
      case 'moved':
        if (e.object === w.self && e.from === 'stack') break;
        // (An Aura goes with what it was on.)
        if (e.from === 'battlefield' && e.to === 'graveyard') add(e.card === 'Sandbox Aura' ? 'aura' : 'dies');
        else if (e.to === 'exile') add('exile');
        else if (e.from === 'battlefield' && e.to === 'hand') add('bounce');
        else if (e.from === 'graveyard' && e.to === 'hand') add('raise');
        else if (e.from === 'graveyard' && e.to === 'battlefield') add('reanimate');
        else if (e.from !== 'library' && e.to === 'library') add('to library');
        break;
      case 'discarded':
        add(e.player === ME ? 'discard' : 'they discard');
        break;
      case 'milled':
        add(e.player === ME ? 'mill' : 'they mill', e.objects.length);
        break;
      case 'scried':
        add('scry', e.top + e.bottom);
        break;
      case 'surveilled':
        add('surveil', e.top + e.graveyard);
        break;
      case 'counters':
        if (e.counter === '+1/+1' || e.counter === '-1/-1') add(e.counter, e.delta);
        break;
      case 'tapped':
        add(e.tapped ? 'tap' : 'untap');
        break;
      case 'sacrificed':
        add('sacrifice');
        break;
      case 'countered':
        add('counter');
        break;
      case 'searched':
        add('search');
        break;
      case 'shuffled':
        add('shuffle');
        break;
    }
  }
  for (const [p, k] of Object.entries(lost)) {
    const only = k - (hurt[p] ?? 0);
    if (only > 0) add(p === ME ? 'lose' : 'they lose', only);
  }
  // How much bigger or smaller creatures got, those of them still there.
  let pump = 0;
  for (const [id, o] of Object.entries(w.end.objects)) {
    const was = w.start.objects[id];
    if (o.zone !== 'battlefield' || was?.zone !== 'battlefield' || was.zcc !== o.zcc || JSON.stringify(was.counters) !== JSON.stringify(o.counters)) continue;
    const [x, y] = [chars(w.start, was), chars(w.end, o)];
    if (!x.types.includes('Creature') || !y.types.includes('Creature')) continue;
    pump += Math.abs(y.power - x.power) + Math.abs(y.toughness - x.toughness);
  }
  if (pump) n.pump = pump;
  return n as Counts;
}

// ---------------------------------------------------------------------------
// What the text says
// ---------------------------------------------------------------------------

const NUMBER: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, another: 1, that: 1 };
const num = (s: string): number | null => (s in NUMBER ? NUMBER[s]! : /^\d+$/.test(s) ? Number(s) : null);
const N = '(a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|\\d+)';

/** The words that show a sentence could be about a class, when nothing more is known about it. */
const ABOUT: [RegExp, Class[]][] = [
  [/\bdraws?\b|\bconnive|\bcycl|\blearn|\binvestigat|\bclue/, ['draw', 'they draw']],
  [/\bdamage\b|\bfights?\b|\bbites?\b/, ['damage', 'dies']],
  [/\bgains? .*\blife\b|\blifelink\b|\blife total/, ['gain', 'they gain']],
  [/\bloses? .*\blife\b|\bpays? .*\blife\b|\blife total|\bdrain/, ['lose', 'they lose']],
  [/\bcreates?\b|\btokens?\b|\binvestigat|\bamass|\bfabricate|\bincubate|\bcop(?:y|ies)\b|\bpopulate|\bembalm|\bmanifest|\bcloak|\bafterlife|\bafflict|\bliving weapon|\bfor mirrodin|\bjob select|\brole\b/, ['tokens']],
  [/\bdestroy|\bdies?\b|\bsacrific|\bfights?\b|\b-\d+\/-\d+|\/-\d+|\blegend|\bput .*into .*graveyard|\bmove|\bstate|\bbase power/, ['dies', 'sacrifice']],
  [/\bexile|\bforetell|\bimpulse|\bdiscover|\bcascade|\bcraft|\bembalm|\beternal|\bcollect evidence|\bforage|\bsuspend|\bplot\b|\bplotted|\bhideaway|\bseek/, ['exile']],
  [/\breturns?\b|\bhand\b|\bbounce/, ['bounce', 'raise', 'reanimate']],
  [/\bfrom (?:your|a|their|any|its|target player's|an opponent's) graveyard|\bgraveyards?\b/, ['raise', 'reanimate', 'exile', 'to library']],
  [/\bdiscards?\b|\bconnive|\blearn|\bblight|\brummage|\bloot/, ['discard', 'they discard']],
  [/\bmills?\b/, ['mill', 'they mill']],
  [/\bscry/, ['scry']],
  [/\bsurveil/, ['surveil']],
  [/\bcounters? on\b|\bproliferate|\bexplore|\badapt|\bmonstro|\bbolster|\bsupport|\bamass|\bconnive|\btrain|\bmentor|\bevolve|\bcounters\b|\bwither|\binfect|\bfabricate|\bincubate|\btempt|\bearthbend|\bblight|\bendure/, ['+1/+1', '-1/-1', 'dies']],
  [/\btap(?:s|ped)?\b|\bairbend|\bwaterbend|\bdetain|\bstun/, ['tap']],
  [/\buntap/, ['untap']],
  [/\bcounter (?:target|that|it|all|up)\b|\bcountered\b/, ['counter']],
  [/\bsearch|\bseek/, ['search', 'shuffle']],
  [/\bshuffle/, ['shuffle', 'to library']],
  [/\bon (?:the )?(?:top|bottom)|\binto (?:its|their|your|that player's) (?:owner's )?librar|\blibrary\b/, ['to library']],
  [/\bgets?\b|\bpower\b|\btoughness\b|\bbecomes?\b|\bfor each\b|\bequal to\b|\blevel|\bmodified|\bgains? control|\bhas\b|\bhave\b|\bloses? all/, ['pump']],
];

/** What leaves the rest of the sentence uncertain. */
const UNCERTAIN = /\b(?:if|unless|instead|for each|equal to|where x|x|that many|that much|twice|half|random|may|whenever|when|at the beginning|as long as|until|choose|another|other than|except|only|would|can't|next|any number|up to|repeat|rather|didn't|wasn't|isn't|each time|otherwise|vote|flip|roll|clash|double|additional|chosen|divided|among|total|don't)\b/;

type Count = [Class, number | ((w: Watched) => number)];
/** Creatures (or other permanents) in play as the card was used, of one kind. */
const permanents = (type: string, whose: 'you' | 'opponents' | 'all', less?: 'self') => (w: Watched): number =>
  w.start.zones.battlefield.filter((id) => {
    const o = w.start.objects[id]!;
    if (less && id === w.self) return false;
    return (whose === 'all' || (whose === 'you') === (o.controller === ME)) && (type === 'permanent' || chars(w.start, o).types.includes(type));
  }).length;

/** What the play was aimed at, where that was one object. */
function targeted(w: Watched): GameObject | undefined {
  const ts = ((w.action as { targets?: { kind: string; object?: string; id?: string }[][] }).targets ?? []).flat();
  const id = ts.length === 1 ? (ts[0]!.object ?? ts[0]!.id) : undefined;
  return id ? w.start.objects[id] : undefined;
}

/**
 * One clause: `who` it is about ('you', 'target player', 'target opponent', 'each opponent', 'each player', 'that player'),
 * what it does. Null: not known.
 */
function clause(who: string, text: string, w: Watched): Count[] | null {
  if (/^counter target [a-z ,'-]*(?:spell|ability)$/.test(text)) return [['counter', 1]];
  const me = who === 'you' || who === 'it' || who === 'self';
  /** For something a player does: [mine, theirs] times n — or null where who the bot picked isn't known here. */
  const split = (mine: Class, theirs: Class, n: number): Count[] | null => {
    if (who === 'you') return [[mine, n]];
    if (who === 'each opponent') return [[theirs, 2 * n]];
    if (who === 'each player') return [[mine, n], [theirs, 2 * n]];
    if (who === 'target opponent') return [[theirs, n]];
    if (who === 'target player') {
      const t = (w.action as { targets?: { kind: string; player?: PlayerId }[][] }).targets?.flat().find((x) => x.kind === 'player');
      return t ? [[t.player === ME ? mine : theirs, n]] : null;
    }
    return null;
  };
  let m: RegExpMatchArray | null;
  if ((m = text.match(new RegExp(`^draws? ${N} cards?$`)))) return split('draw', 'they draw', num(m[1]!)!);
  if ((m = text.match(new RegExp(`^gains? (\\d+) life$`)))) return split('gain', 'they gain', Number(m[1]));
  if ((m = text.match(new RegExp(`^loses? (\\d+) life$`)))) return split('lose', 'they lose', Number(m[1]));
  if ((m = text.match(new RegExp(`^mills? ${N} cards?$`)))) return split('mill', 'they mill', num(m[1]!)!);
  if ((m = text.match(new RegExp(`^discards? ${N} cards?$`)))) return split('discard', 'they discard', num(m[1]!)!);
  if (me) {
    if ((m = text.match(/^scry (\d+)$/))) return [['scry', Number(m[1])]];
    if ((m = text.match(/^surveil (\d+)$/))) return [['surveil', Number(m[1])]];
    if ((m = text.match(new RegExp(`^create ${N} [^.,"]*tokens?(?: with [a-z, ]+)?(?: that's a copy of [a-z ]+)?$`)))) return [['tokens', num(m[1]!)!]];
    if ((m = text.match(new RegExp(`^investigate(?: (twice))?$`)))) return [['tokens', m[1] ? 2 : 1]];
    if (text.split('target').length > 2 || /\bspell\b/.test(text)) return null;
    if (/^destroy target (?!.*\bindestructible)[a-z ,'-]+$/.test(text)) return [['dies', (x) => (targeted(x)?.card === 'Sandbox Aura' ? 0 : 1)]];
    if ((m = text.match(new RegExp(`^destroy ${N} target [a-z ,'-]+s$`)))) return [['dies', num(m[1]!)!]];
    if ((m = text.match(/^exile target (?:creature|artifact|enchantment|land|planeswalker|permanent|nonland permanent|artifact or enchantment|creature or planeswalker|card)(?: an opponent controls| you don't control| you control| from a graveyard)?$/))) return [['exile', 1]];
    if ((m = text.match(/^return target [a-z ,'-]+ to (?:its owner's|their owner's) hand$/)) && !/card/.test(text)) return [['bounce', 1]];
    if ((m = text.match(/^return target [a-z ,'-]*card from your graveyard to your hand$/))) return [['raise', 1]];
    if ((m = text.match(/^return target [a-z ,'-]*card from your graveyard to the battlefield$/))) return [['reanimate', 1]];
    if ((m = text.match(new RegExp(`^put ${N} (\\+1/\\+1|-1/-1) counters? on (?:target [a-z ,'-]+|self|it)$`)))) return [[m[2] as Class, num(m[1]!)!]];
    if ((m = text.match(new RegExp(`^put ${N} \\+1/\\+1 counters? on each creature you control$`)))) return [['+1/+1', (x) => num(m![1]!)! * permanents('Creature', 'you')(x)]];
    if (/^tap target [a-z ,'-]+$/.test(text)) return [['tap', (x) => (targeted(x)?.tapped ? 0 : 1)]];
    if (/^untap target [a-z ,'-]+$/.test(text)) return [['untap', (x) => (targeted(x)?.tapped ? 1 : 0)]];
    if (/^shuffle$/.test(text)) return [['shuffle', 1]];
    if ((m = text.match(/^destroy all (creature|artifact|enchantment|planeswalker|land)s$/))) return [['dies', permanents(m[1]![0]!.toUpperCase() + m[1]!.slice(1), 'all')]];
  }
  if (who === 'self') {
    if ((m = text.match(/^deals (\d+) damage to (?:any target|target [a-z ,'-]+|that player|you)$/))) return [['damage', Number(m[1])]];
    if ((m = text.match(/^deals (\d+) damage to each opponent$/))) return [['damage', 2 * Number(m[1])]];
    if ((m = text.match(/^deals (\d+) damage to each player$/))) return [['damage', 3 * Number(m[1])]];
    if ((m = text.match(/^deals (\d+) damage to each creature$/))) return [['damage', (x) => Number(m![1]) * permanents('Creature', 'all')(x)]];
    if ((m = text.match(/^deals (\d+) damage to each creature and each player$/))) return [['damage', (x) => Number(m![1]) * (permanents('Creature', 'all')(x) + 3)]];
    if ((m = text.match(/^deals (\d+) damage to each creature your opponents control$/))) return [['damage', (x) => Number(m![1]) * permanents('Creature', 'opponents')(x)]];
  }
  if (who === 'target creature' && (m = text.match(/^gets ([+-]\d+)\/([+-]\d+) until end of turn$/))) return [['pump', Math.abs(Number(m[1])) + Math.abs(Number(m[2]))]];
  if (who === 'creatures you control' && (m = text.match(/^get ([+-]\d+)\/([+-]\d+) until end of turn$/))) return [['pump', (x) => (Math.abs(Number(m![1])) + Math.abs(Number(m![2]))) * permanents('Creature', 'you')(x)]];
  // What changes none of these.
  if (/^(?:gains?|have|has) (?:[a-z]+(?: strike)?(?:, | and |, and )?)+ until end of turn$/.test(text) && !/lifelink|control/.test(text)) return [];
  if (/^can't be (?:blocked|regenerated|countered)(?: this turn)?$/.test(text)) return [];
  return null;
}

/**
 * How many these patterns can't say, but surely some: "deals damage equal to its power", "draw that many cards". (It may
 * rightly be none — a creature with no power, a board with none of what is counted: another reason to read the card.)
 */
const SOME: [RegExp, Class[]][] = [
  [/\bdeals? (?:damage equal to|x damage|that much damage|twice that much)/, ['damage']],
  [/\bdraws? (?:cards equal to|x cards|that many cards|a card for each)/, ['draw', 'they draw']],
  [/\bgains? (?:life equal to|x life|that much life|\d+ life for each)/, ['gain', 'they gain']],
  [/\bloses? (?:life equal to|x life|that much life|\d+ life for each)/, ['lose', 'they lose']],
  [/\bcreates? (?:x|that many|a number of) (?!.*\bcop(?:y|ies)\b)|\bcreates? an? [^.]* token[^.]* for each/, ['tokens']],
  [/\bputs? (?:x|that many|a number of) \+1\/\+1 counters|\bputs? a \+1\/\+1 counter on [^.]* for each/, ['+1/+1']],
  [/\bmills? (?:x cards|that many cards|cards equal to)/, ['mill', 'they mill']],
];

const VERBS = 'draw|gain|lose|mill|discard|scry|surveil|create|destroy|exile|return|put|tap|untap|deals?|draws|gains|loses|mills|discards|gets?|get|investigate|shuffle|counter|sacrifice';

/** What a text says, sentence by sentence: how much of each class, and which classes nothing certain is known about. */
function reading(text: string, name: string, w: Watched): { says: Counts; unknown: Set<Class>; known: number } {
  const says: Record<string, number> = {};
  const unknown = new Set<Class>();
  let known = 0;
  const short = name.split(',')[0]!;
  let t = text.replace(/\([^)]*\)/g, ' ').replace(/[−–]/g, '-').replace(/~/g, 'self');
  for (const n of [name, short]) t = t.split(n).join('self');
  t = t.toLowerCase().replace(/\bthis (?:creature|spell|artifact|enchantment|land|permanent|token|equipment|aura|vehicle|saga|card)\b/g, 'self');
  // A copy does it all again.
  if (/\bcop(?:y|ies)\b (?:this|that|it|target)|\bcopies\b/i.test(text)) return { says: {}, unknown: new Set(CLASSES), known: 0 };
  const give = (k: string): void => {
    for (const [re, classes] of ABOUT) if (re.test(k)) for (const c of classes) unknown.add(c);
  };
  let who = 'you';
  for (const line of t.split(/\n|(?<=[.])\s+/)) {
    const sentence = line.trim().replace(/\.$/, '');
    if (!sentence) continue;
    if (UNCERTAIN.test(sentence.replace(/until end of turn/g, '')) || /["•—:]/.test(sentence)) {
      give(sentence);
      continue;
    }
    const parts = sentence.split(new RegExp(`(?:, then |, and | and then | and |, )(?=(?:you |target player |target opponent |each opponent |each player |self |it )?(?:${VERBS})\\b)`));
    for (const part of parts) {
      let p = part.trim();
      const s = p.match(/^(you|target player|target opponent|each opponent|each player|that player|self|it|target creature|creatures you control|its controller)\s+(.*)$/);
      if (s) {
        who = s[1]!;
        p = s[2]!;
      } else if (parts.indexOf(part) === 0) who = 'you';
      const got = clause(who, p, w);
      if (!got) {
        give(sentence);
        continue;
      }
      known++;
      for (const [c, n] of got) says[c] = (says[c] ?? 0) + (typeof n === 'number' ? n : n(w));
    }
  }
  return { says: says as Counts, unknown, known };
}

// ---------------------------------------------------------------------------
// The text a play is about
// ---------------------------------------------------------------------------

function textOf(card: CardDef, w: Watched): string | null {
  const m = w.label.match(/^cast(?: face (\d))?$/);
  if (m) {
    const face = card.faces[Number(m[1] ?? 0)]!;
    if (face.types.includes('Instant') || face.types.includes('Sorcery')) return /choose (?:one|two|three|any|up)|kicker|•/i.test(face.oracle) ? null : face.oracle;
    // A permanent: what happens as it enters, and nothing else, is what can have happened.
    const lines = [face.name, face.name.split(',')[0]!].reduce((t, n) => t.split(n).join('~'), face.oracle.replace(/\([^)]*\)/g, '')).split('\n');
    const enters = lines.flatMap((l) => {
      const e = l.match(/^when(?:ever)? (?:this [a-z]+|~) enters(?: the battlefield)?, (.*)$/i);
      return e ? [e[1]!] : [];
    });
    // (Whatever else the card says may matter too: a replacement, "whenever you gain life", "enters with counters".)
    const others = lines.filter((l) => l.trim() && !/^when(?:ever)? (?:this [a-z]+|~) enters(?: the battlefield)?, /i.test(l) && !/^[^.]*: /.test(l) && !/^[a-z ,]+$/i.test(l));
    return enters.length && !others.length ? enters.join('\n') : null;
  }
  const a = w.label.match(/^ability (\d+)$/);
  if (a) {
    const o = w.start.objects[w.self];
    const ab = o && activatedAbilities(w.start, o)[Number(a[1])];
    const text = ab?.text;
    if (!text || /•|choose (?:one|two)/i.test(text)) return null;
    // (The other lines of the card can change what an ability does: only cards whose every line is an ability of its own.)
    const others = card.faces[o!.face]!.oracle.replace(/\([^)]*\)/g, '').split('\n').filter((l) => /^(?:when|whenever|if|as|at) /i.test(l));
    if (others.length) return null;
    const colon = text.match(/^(?:[^"]*?): (.*)$/s);
    return colon ? colon[1]!.replace(/ Activate (?:only|this)[^.]*\./g, '') : null;
  }
  return null;
}

// ---------------------------------------------------------------------------

interface Tally {
  cards: number;
  plays: number;
  compared: number;
  lines: string[];
  /** Triggered abilities that no stop of the tour set off. */
  never: string[];
  /** Triggered abilities that resolved on the tour and never changed a thing. */
  silent: string[];
}
const KNOWN = fileURLToPath(new URL('./second-reader.known.txt', import.meta.url));
const JOBS = Number(opt('--jobs') ?? '1');
const only = new Set(all('--card'));
const top = Number(opt('--top') ?? '0');
const part = opt('--part');
/** Only cards with something in their text. */
const text = opt('--text') === undefined ? null : new RegExp(opt('--text')!, 'i');
/** Only these stops of the tour. */
const STOPS = opt('--stops') === undefined ? null : new RegExp(opt('--stops')!, 'i');
let cards = db.cards.filter((c) => c.automation === 'full' && (!only.size || only.has(c.name)) && (!text || c.faces.some((f) => text.test(f.oracle))));
if (top) cards = [...cards].sort((a, b) => ((a as { rank?: number }).rank ?? 1e9) - ((b as { rank?: number }).rank ?? 1e9)).slice(0, top);

function report(t: Tally): void {
  if (args.includes('--never')) for (const l of t.never.sort()) console.log(`never: ${l}`);
  if (args.includes('--silent')) for (const l of t.silent.sort()) console.log(`silent: ${l}`);
  // A disagreement is known by its card, the play and what is off: the text after it is only there to be read.
  const key = (l: string): string => l.replace(/ \| .*$/s, '');
  const known = new Set(existsSync(KNOWN) ? readFileSync(KNOWN, 'utf8').split('\n').filter(Boolean) : []);
  const fresh = args.includes('--all') ? t.lines : t.lines.filter((l) => !known.has(key(l)));
  for (const l of fresh.sort()) console.log(l);
  if (args.includes('--accept')) writeFileSync(KNOWN, [...new Set([...known, ...t.lines.map(key)])].sort().join('\n') + '\n');
  console.log(`${t.cards} cards, ${t.plays} plays with a text of their own; ${t.compared} of them had something to compare; ${t.lines.length} disagree${known.size ? `, ${t.lines.filter((l) => !known.has(key(l))).length} of them not on record` : ''}${t.never.length ? `; ${t.never.length} abilities never triggered` : ''}${t.silent.length ? `; ${t.silent.length} triggered and changed nothing` : ''}`);
}

/** A line without its reminder text, the card's name and "this creature" as "~". */
function plain(card: CardDef, line: string): string {
  let t = line.replace(/\([^)]*\)/g, '').trim();
  for (const f of card.faces) for (const n of [f.name, f.name.split(',')[0]!]) t = t.split(n).join('~');
  return t.replace(/\b[Tt]his (?:creature|artifact|enchantment|land|permanent|token|Equipment|Aura|Vehicle|Saga|Class|planeswalker|Room|Case|Spacecraft)\b/g, '~').replace(/ +(?=[.,;])/g, '').replace(/  +/g, ' ');
}

/** "When …, " and what follows it — the first comma after which these patterns can read on, or simply the first one. */
function conditionOf(card: CardDef, line: string): { condition: string; rest: string } | null {
  const t = plain(card, line).replace(/^[A-Z][^—"]{2,40} — /, '');
  if (!/^(?:When|Whenever|At) /.test(t)) return null;
  const at = [...t.matchAll(/, /g)].map((m) => m.index!);
  if (!at.length) return null;
  const i = at.find((x) => expected(t.slice(0, x), '', { name: '', fired: [], events: [], end: null as never }, '') !== null) ?? at[0]!;
  return { condition: t.slice(0, i), rest: t.slice(i + 2) };
}

function takeTour(card: CardDef, from: Watched, tally: Tally): void {
  const o = from.end.objects[from.self]!;
  const face = card.faces[o.face] ?? card.faces[0]!;
  const lines = face.oracle.split('\n').flatMap((l, i, all) => {
    const c = conditionOf(card, l);
    // (A Class's later levels, and what an ability does from the graveyard, aren't there to be seen.)
    if (/: Level \d/.test(all.slice(0, i).join(' ')) || /this card from your graveyard|is in your graveyard/.test(l)) return [];
    return c ? [{ text: plain(card, l), ...c, fired: 0, did: false, known: false }] : [];
  });
  if (!lines.length) return;
  // ("Choose one —" and its options are one ability, and one line here.)
  const first = (text: string) => plain(card, text.split('\n')[0]!);
  const same = (text: string) => lines.find((l) => l.text === first(text));
  for (const stop of tour(from.end, from.self, STOPS ? (name) => STOPS.test(name) : undefined)) {
    for (const f of stop.fired) {
      const line = same(f.text);
      if (!line) continue;
      line.fired++;
      tally.plays++;
      line.did ||= !f.fizzled && differences(f.start, f.end, (id) => id).length > 0;
      if (f.fizzled || /•|choose (?:one|two)/i.test(line.rest)) continue;
      compare(card, `${stop.name}`, line.rest.replace(/^if [^,]+, /, '').replace(/ (?:This ability triggers|Do this) only once each turn\./, ''), asWatched(f, from.self), tally);
    }
    // (Not a creature, or nothing can target it: that stop isn't for this card.)
    if (/a legal target for|^nothing there to aim at|can[’']t be cast \(|^no land to play/.test(stop.trouble ?? '')) continue;
    if (stop.trouble) {
      tally.lines.push(`${card.name} [${stop.name}] trouble: ${stop.trouble}`);
      continue;
    }
    for (const l of lines) {
      const want = expected(l.condition, l.rest, stop, from.self);
      if (!want) continue;
      l.known = true;
      const got = stop.events.filter(({ e }) => e.type === 'triggered' && e.source === from.self && first(e.text) === l.text).length;
      tally.compared++;
      if (got < want.min || got > want.max) tally.lines.push(`${card.name} [${stop.name}] triggered ${got}, should ${want.min === want.max ? want.min : `${want.min} to ${want.max}`} | ${l.text.slice(0, 220)}`);
    }
  }
  for (const l of lines) if (!l.fired) tally.never.push(`${card.name} | ${l.text.slice(0, 200)}`);
  for (const l of lines) if (l.fired && !l.did) tally.silent.push(`${card.name} | ${l.text.slice(0, 300)}`);
}

/** A triggered ability's resolution, as the comparison of a play wants it. */
function asWatched(f: Fired, self: string): Watched {
  return { label: 'trigger', outcome: 'resolved', action: { type: 'activate', targets: f.entry.targets } as never, self, start: f.start, end: f.end, events: f.events };
}

function compare(card: CardDef, label: string, text: string, w: Watched, tally: Tally): void {
  const sure = plain(card, text).toLowerCase().split(/\n|(?<=[.])\s+/).filter((l) => !/\b(?:if|may|unless|instead|whenever|when|until|next|would|choose)\b/.test(l));
  const none = SOME.filter(([re, classes]) => sure.some((l) => re.test(l)) && !classes.some((c) => happened(w)[c])).map(([, classes]) => classes[0]);
  if (none.length) tally.lines.push(`${card.name} [${label}] none: ${none.join(', ')} | ${text.replace(/\n/g, ' / ').slice(0, 260)}`);
  const { says, unknown, known } = reading(text, card.name, w);
  if (!known) return;
  tally.compared++;
  const did = happened(w);
  const off: string[] = [];
  for (const c of CLASSES) {
    if (unknown.has(c)) continue;
    const [x, y] = [says[c] ?? 0, did[c] ?? 0];
    if (x === y) continue;
    // What follows from something else: a creature that dies of its damage, of -1/-1; a token that is tapped …
    if (c === 'dies' && !x && (says.damage || says['-1/-1'] || says.pump || says.sacrifice)) continue;
    if (c === 'pump' && (did.dies || (!x && w.label !== 'cast') || says['+1/+1'] || says['-1/-1'] || says.dies || says.damage || says.bounce || says.exile)) continue;
    off.push(`${c}: says ${x}, was ${y}`);
  }
  if (off.length) tally.lines.push(`${card.name} [${label}] ${off.join('; ')} | ${text.replace(/\n/g, ' / ').slice(0, 220)}`);
}

const KEYWORD = 'flying|first strike|double strike|deathtouch|haste|hexproof|indestructible|lifelink|menace|reach|trample|vigilance|defender|shroud|fear|intimidate|infect|wither|skulk|shadow|prowess';
const LIST = new RegExp(`^(?:${KEYWORD})(?:(?:, | and |, and )(?:${KEYWORD}))*$`);

/**
 * "Other Zombies you control get +1/+1 and have menace", "Equipped creature gets +2/+0 and has trample": with the
 * permanent on the battlefield, each creature is what it was before and what these lines add — and nothing else changed.
 * Only for a permanent whose every other line is about something else than what creatures are.
 */
function compareStatics(card: CardDef, w: Watched, tally: Tally): void {
  const o = w.end.objects[w.self]!;
  if (o.zone !== 'battlefield') return;
  const face = card.faces[o.face]!;
  type Gives = { fits: (x: GameObject) => boolean; p: number; t: number; keywords: string[] };
  const gives: Gives[] = [];
  for (const raw of face.oracle.split('\n')) {
    const l = plain(card, raw).replace(/\.$/, '');
    if (!l || LIST.test(l.toLowerCase()) || /^(?:Enchant|Equip|Cycling|Flash$|Ward|Kicker|Convoke|Crew|Foretell|Suspend|Morph|Madness|Protection)\b/.test(l) || /^[^.]*: /.test(l) || /^(?:At|When(?:ever)?) (?!~ enters)/.test(l)) continue;
    const m = l.match(new RegExp(`^(.+?) (?:gets? ([+-]\\d+)\\/([+-]\\d+)|ha(?:s|ve) ((?:${KEYWORD})(?:(?:, | and |, and )(?:${KEYWORD}))*))(?: and ha(?:s|ve) (.+))?$`));
    if (!m || (m[5] && !LIST.test(m[5]))) return;
    let n = m[1]!;
    if (/^(?:equipped|enchanted) creature$/i.test(n)) n = n.toLowerCase();
    else {
      // "Other Elves you control" → "another Elf you control".
      const s = n.match(/^(?:(Other|Each other|All other) |All |Each )?(\S+?)(?:( tokens)|( creatures?))?( you control| your opponents control)?$/);
      if (!s) return;
      if (/^(?:nontoken|legendary|commanders?|colorless|multicolored|monocolored|white|blue|black|red|green|attacking|blocking|tapped|untapped|modified|enchanted|equipped|suspected|face-down)$/i.test(s[2]!)) return;
      const one = s[2]!.replace(/^(Zombie|Faerie|Eerie|Treefolk)s$/, '$1').replace(/^Elves$/, 'Elf').replace(/^Dwarves$/, 'Dwarf').replace(/^Wolves$/, 'Wolf').replace(/^Werewolves$/, 'Werewolf').replace(/^Merfolk$/, 'Merfolk').replace(/ies$/, 'y').replace(/([^s])s$/, '$1');
      n = `${s[1] ? 'another' : 'a'} ${/^(?:Creature|creature|Artifact|Permanent|Token)$/.test(one) ? one.toLowerCase() : one}${s[3] ? ' token' : ''}${s[4] && !/^creature$/i.test(one) ? ' creature' : ''}${s[5] ?? ''}`;
    }
    const who = n === '~' ? null : noun(n);
    if (!who) return;
    const add = (x: string | undefined) => (x ? x.split(/, and |, | and /) : []);
    gives.push({ fits: (x) => who.fits(x, w.end, w.self) && chars(w.end, x).types.includes('Creature'), p: Number(m[2] ?? 0), t: Number(m[3] ?? 0), keywords: [...add(m[4]), ...add(m[5])] });
  }
  if (!gives.length) return;
  tally.plays++;
  tally.compared++;
  const off: string[] = [];
  for (const id of w.end.zones.battlefield) {
    const [was, is] = [w.start.objects[id], w.end.objects[id]!];
    if (id === w.self || was?.zone !== 'battlefield' || was.zcc !== is.zcc || JSON.stringify(was.counters) !== JSON.stringify(is.counters)) continue;
    const [a, b] = [chars(w.start, was), chars(w.end, is)];
    if (!a.types.includes('Creature')) continue;
    const mine = gives.filter((g) => g.fits(is));
    const want = [a.power + mine.reduce((n, g) => n + g.p, 0), a.toughness + mine.reduce((n, g) => n + g.t, 0)];
    if (b.power !== want[0] || b.toughness !== want[1]) off.push(`${is.controller}'s ${is.card} is ${b.power}/${b.toughness}, should be ${want.join('/')}`);
    for (const k of mine.flatMap((g) => g.keywords)) if (!b.keywords.some((x) => x.id === k.replace(/ /g, '_'))) off.push(`${is.controller}'s ${is.card} hasn't ${k}`);
  }
  if (off.length) tally.lines.push(`${card.name} [static] ${off.slice(0, 4).join('; ')} | ${plain(card, face.oracle).replace(/\n/g, ' / ').slice(0, 220)}`);
}

function run(list: CardDef[]): Tally {
  prepare([...db.cards, ...db.tokens]);
  const dungeons = Object.fromEntries(db.cards.filter((c) => c.layout === 'dungeon' || c.faces[0]!.types.includes('Dungeon')).map((c) => [c.name, c]));
  const boards = buildBoards(dungeons);
  const tally: Tally = { cards: 0, plays: 0, compared: 0, lines: [], never: [], silent: [] };
  for (const card of list) {
    if (++tally.cards % 1000 === 0) process.stderr.write(`${part ?? ''} ${tally.cards} of ${list.length} cards, ${tally.lines.length} to read\n`);
    const watch = (w: Watched): void => {
      if (w.outcome !== 'resolved') return;
      if (w.label.startsWith('cast')) compareStatics(card, w, tally);
      const text = textOf(card, w);
      if (text === null) return;
      tally.plays++;
      compare(card, w.label, text, w, tally);
    };
    let toured = !args.includes('--tour') || !card.faces.some((f) => f.oracle.split('\n').some((l) => conditionOf(card, l) && !/^when ~ enters, /i.test(plain(card, l))));
    const visit = (w: Watched): void => {
      if (toured || w.end.over || w.end.objects[w.self]?.zone !== 'battlefield' || w.end.pending || w.end.stack.length || w.end.priority !== ME || w.end.active !== ME) return;
      toured = true;
      takeTour(card, w, tally);
    };
    checkCard(card, boards, { ...(args.includes('--tour') ? { watch: visit, maxRuns: 2 } : { watch }) });
  }
  return tally;
}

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
  report(out.reduce((a, b) => ({ cards: a.cards + b.cards, plays: a.plays + b.plays, compared: a.compared + b.compared, lines: [...a.lines, ...b.lines], never: [...a.never, ...b.never], silent: [...a.silent, ...b.silent] })));
} else {
  const [k, of] = (part ?? '0/1').split('/').map(Number) as [number, number];
  const tally = run(cards.filter((_, i) => i % of === k));
  if (part) process.stdout.write(JSON.stringify(tally));
  else report(tally);
}

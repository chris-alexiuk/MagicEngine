import type { AmountExpr, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { bindX, parseCount } from './amounts.js';
import { cardsLike } from './follow-on.js';
import { parseFilter } from './nouns.js';
import { parseAmount } from './words.js';
import { cap, CREATED, effectsOf, move, YOU, type Reader } from './whole.js';

/**
 * "[Do something any number of times], then [do something else] that many times": what can be done as often as you like, how often it was done, and
 * the rest of the text with that number in it. The rest is read with X for "that many" and X is then what was counted (CR 107.3), or, after "When you
 * do", the number is fixed as the reflexive ability triggers (CR 603.12), so that it can say how many targets there are.
 */
interface Done {
  effects: EffectNode[];
  /** How many times it was done; left out if `pays` puts the number in for X itself. */
  count?: AmountExpr;
  /** An effect that asks how much is paid and then does the rest, with X for how much. */
  pays?: (rest: EffectNode[]) => EffectNode;
}
type Action = [RegExp, (m: RegExpExecArray, b: Binder) => Done | null];

const all = (filter: object): Ref => ({ ref: 'all', filter }) as Ref;
const thisWay = (how: string, more: object = {}): AmountExpr => ({ kind: 'moved_this_way', how, ...more }) as AmountExpr;
const DISCARDED = { kind: 'discarded_this_way' } as AmountExpr;
const X = 'X' as unknown as AmountExpr;
const mayPay = (cost: string, more: object = {}) => (effects: EffectNode[]): EffectNode => ({ type: 'may_pay', cost, ...more, effects }) as EffectNode;
const permanents = (words: string, b: Binder): ObjectFilter | null => {
  const pf = parseFilter(/\byou control$/.test(words) ? words : `${words} you control`, b);
  return pf && !pf.filter.zone ? pf.filter : null;
};
const number = (word: string | undefined): number | null => {
  const n = word ? parseAmount(word) : null;
  return typeof n === 'number' ? n : null;
};
const MANA = String.raw`(?:\{(?:\d+|[WUBRGC]|[WUBRG]\/[WUBRGP])\})+`;

const ACTIONS: Action[] = [
  // Landslide, Swashbuckler Extraordinaire, Ravenous Rotbelly
  [
    /^sacrifice (?:any number of|one or more|up to (\w+)) (.+)$/,
    (m, b) => {
      const filter = permanents(m[2]!, b);
      const most = m[1] ? number(m[1]) : 99;
      if (!filter || !most) return null;
      const { controller: _c, ...what } = filter;
      return { effects: [{ type: 'sacrifice_choice', who: YOU, filter: what, amount: most, anyNumber: true }], count: thisWay('sacrificed') };
    },
  ],
  // Rites of Spring, Miasma Demon, Loamcrafter Faun
  [
    /^discard (?:any number of|one or more) (.*?)cards?$/,
    (m, b) => {
      const filter = cardsLike(`${m[1]}card`, b);
      return filter && { effects: [{ type: 'discard', amount: 0, anyNumber: true, who: YOU, filter }], count: DISCARDED };
    },
  ],
  [/^discard (?:all the cards in your hand|your hand)$/, () => ({ effects: [{ type: 'discard', all: true, amount: 0, who: YOU }], count: DISCARDED })],
  // Intrepid Adversary, Tranquil Frillback
  [
    new RegExp(String.raw`^pay (${MANA}) (?:any number of times|up to (\w+) times)$`),
    (m) => {
      const most = number(m[2]);
      return m[2] && !most ? null : { effects: [], pays: mayPay(m[1]!, { times: 'X', ...(most ? { maxX: most } : {}) }) };
    },
  ],
  [/^pay (?:any amount of|one or more) \{E\}$/, () => ({ effects: [], pays: mayPay('', { energyX: true }) })],
  // Madame Null: "you may pay life equal to its power. If you do, put that many …"; Niv-Mizzet, Ghost Counsel: "you may pay that much life."
  [
    /^pay (that much life|life equal to (.+))$/,
    (m, b) => {
      const xIs = m[2] ? parseCount(m[2], b) : b.eventAmount ? ({ kind: 'event' } as AmountExpr) : null;
      return xIs && { effects: [], pays: mayPay('', { lifeX: true, xIs }) };
    },
  ],
  [/^pay any amount of life$/, () => ({ effects: [], pays: mayPay('', { lifeX: true }) })],
  [/^pay any amount of mana$/, () => ({ effects: [], pays: mayPay('{X}') })],
  // Tetravus, Galloping Lizrog
  [
    /^remove (?:any number of|one or more) (\S+) counters from (~|among (.+))$/,
    (m, b) => {
      const from: Ref = { ref: m[3] ? 'affected' : 'self' } as Ref;
      const counter = m[1]!;
      const take = { type: 'choose_number', min: 0, max: { kind: 'counters', of: from, counter }, effects: [{ type: 'remove_counters', what: from, counter, amount: 'X' }] } as unknown as EffectNode;
      const filter = m[3] ? permanents(m[3], b) : null;
      if (m[3] && !filter) return null;
      return { effects: [filter ? ({ type: 'for_each', objects: all({ ...filter, counter }), effects: [take] } as EffectNode) : take], count: { kind: 'counters_removed' } as AmountExpr };
    },
  ],
  // Yotia Declares War
  [
    /^tap any number of (untapped .+)$/,
    (m, b) => {
      const filter = permanents(m[1]!, b);
      if (!filter) return null;
      const { controller: _c, tapped: _t, ...what } = filter as ObjectFilter & { tapped?: boolean };
      return { effects: [{ type: 'tap_choice', filter: what }], count: { kind: 'tapped_this_way' } as AmountExpr };
    },
  ],
  [
    /^exile (?:any number of|one or more|up to (\w+)) (.*?)cards? from your graveyard$/,
    (m, b) => {
      const filter = cardsLike(`${m[2]}card`, b);
      const most = !m[1] ? 999 : m[1] === 'X' ? (b.xAllowed ? 'X' : null) : number(m[1]);
      if (!most) return null;
      const from = filter && all({ ...filter, zone: 'graveyard', owner: 'you' });
      return from && { effects: [{ type: 'choose_among', from, amount: most, optional: true, then: [move(CREATED, 'exile')] } as EffectNode], count: thisWay('exiled') };
    },
  ],
];
/** Things done to all of something, or a set number of times, that the other readers read: what counts them. */
const COUNTED: [RegExp, AmountExpr][] = [
  [/^exile all .+$/, thisWay('exiled')],
  [/^destroy all .+$/, thisWay('destroyed')],
  [/^sacrifice all .+$/, thisWay('sacrificed')],
  [/^return (?:up to )?\w+ .*?target .+? to the battlefield(?: tapped)?$/, thisWay('returned')],
  [/^discard \w+ cards?$/, DISCARDED],
];

/** "that many" and "that much" as X, "twice that many" as twice X; not inside a quoted ability, which has its own. */
function withX(text: string): string | null {
  if (/\bX\b/.test(text)) return null;
  const parts = text.split('"').map((s, i) => (i % 2 ? s : s.replace(/\bthat (?:many|much)\b(?: of those)?/g, 'X').replace(/\bX times\b/g, 'X times')));
  const said = parts.join('"');
  return /\bX\b/.test(said) ? said : null;
}

function doneAnyNumber(action: string, b: Binder): Done | null {
  for (const [re, read] of ACTIONS) {
    const m = re.exec(action);
    const done = m && read(m, b);
    if (done) return done;
  }
  for (const [re, count] of COUNTED) {
    if (!re.test(action)) continue;
    const effects = effectsOf(`${action}.`, b);
    if (effects?.length) return { effects, count };
  }
  return null;
}

/** The text up to and with what's done, how the rest follows on, and the rest. */
const JOINS = /, then |\. If you do, |\. When you (?:do|pay this cost one or more times|(?:sacrifice|discard|remove|exile|tap) one or more ([^,.]+?) this way), |\. (?:Then )?/g;

function thatMany(text: string, b: Binder): EffectNode[] | null {
  for (const j of text.matchAll(JOINS)) {
    const rest = withX(text.slice(j.index + j[0].length));
    if (!rest) continue;
    const said = /^(?:(.+?)(\. (?:Then )?|, then ))?(you may )?([a-z].*)$/i.exec(text.slice(0, j.index));
    // The last thing said before is the action; what comes before that is read by itself.
    const before = text.slice(0, j.index);
    const cut = Math.max(before.lastIndexOf('. ') + 2, before.lastIndexOf(', then ') + 7);
    const starts = cut > 6 ? cut : 0;
    if (!said) continue;
    const m = /^(?:Then,? )?(you may )?(.+)$/i.exec(before.slice(starts))!;
    const read = attemptAt(b, before.slice(0, starts).replace(/, then $|\. $/, ''), Boolean(m[1]), m[2]!.replace(/^[A-Z]/, (c) => c.toLowerCase()), j, rest, text.slice(j.index + j[0].length));
    if (read) return read;
  }
  return null;
}

function attemptAt(b: Binder, first: string, may: boolean, action: string, join: RegExpExecArray, rest: string, said: string): EffectNode[] | null {
  const c = b.clone();
  const before = first ? effectsOf(`${first}.`, c) : [];
  const done = before && doneAnyNumber(action, c);
  if (!done) return null;
  const later = /When you/.test(join[0]);
  const inner = later ? c.clone() : c;
  const had = inner.xAllowed;
  if (later) {
    Object.assign(inner, { targets: [], damaged: null });
    if (!inner.it || !['self', 'trigger_object'].includes(inner.it.ref)) inner.it = null;
    if (inner.player && !['you', 'trigger_player'].includes(inner.player.ref)) inner.player = null;
  }
  inner.xAllowed = true;
  const effects = effectsOf(rest, inner);
  inner.xAllowed = had;
  if (!effects?.length || inner.unsupported || !/"X"|"kind":"x"|"countX"/.test(JSON.stringify([effects, inner.targets]))) return null;
  // What a target is, or how many there are, is settled as the spell is cast: it can't wait for this number.
  if (!later && /"countX"|"n":"X"/.test(JSON.stringify(c.targets))) return null;
  let count = done.count ?? X;
  if (join[1] && join[1] !== 'cards' && done.count) {
    // Seasoned Cryomancer: "discard two cards. When you discard one or more nonland cards this way" — only those count.
    const filter = /cards$/.test(join[1]) ? cardsLike(join[1], b) : null;
    if (filter && Object.keys(filter).length) count = { ...(done.count as object), filter } as AmountExpr;
  }
  let then = effects;
  if (later) {
    const ability = { kind: 'triggered', text: `When you do, ${said}`, trigger: { type: 'reflexive' }, effects, ...(inner.targets.length ? { targets: inner.targets } : {}) };
    then = [{ type: 'reflexive', amount: count, abilities: [ability] } as unknown as EffectNode];
  } else if (done.count) then = bindX(effects, done.count);
  if (JSON.stringify(then).includes('"X"') && !later && done.count) return null;
  b.adopt(c);
  if (done.pays) return [...before!, done.pays(then)];
  return [...before!, ...(may && !/"anyNumber"|"choose_number"|"optional"/.test(JSON.stringify(done.effects)) ? [{ type: 'may', effects: [...done.effects, ...then] }] : [...done.effects, ...then])];
}

/** The last mana these effects add, wherever in them. */
function lastMana(effects: unknown): { keep?: string } | null {
  if (!effects || typeof effects !== 'object') return null;
  for (const x of (Array.isArray(effects) ? effects : Object.values(effects)).toReversed()) {
    const found = (x as { type?: string } | null)?.type === 'add_mana' ? (x as { keep?: string }) : lastMana(x);
    if (found) return found;
  }
  return null;
}

/** An activated ability that costs any number of counters: that number is X, announced as it's activated (CR 107.3, 601.2b). */
export function countersAsX(cost: string, howMany: string, counter: string, rest: string): string[] | null {
  const said = withX(rest)?.replace(/\bAdd X (\{[CWUBRG]\})/, 'Add $1 for each counter removed this way');
  return said ? [`${cost}Remove X ${counter} counters from ~: ${said}${howMany === 'one or more' ? " X can't be 0." : ''}`] : null;
}

export const THAT_MANY: Reader[] = [
  // "Exile any number of creature cards from your graveyard."
  [
    /^(Exile (?:any number of|up to \w+) [^.]*?cards? from your graveyard)\.$/,
    (m, b) => doneAnyNumber(m[1]!.replace(/^E/, 'e'), b)?.effects ?? null,
  ],
  // CR 500.5: Neheb, Dreadhorde Champion: "… add that much {R}. Until end of turn, you don't lose this mana as steps and phases end."
  [
    /^(.+\.) Until end of (turn|combat), (?:you|they) don't lose this mana as steps(?: and phases)? end\.$/s,
    (m, b) => {
      const effects = effectsOf(m[1], b);
      const mana = lastMana(effects);
      if (!mana) return null;
      mana.keep = m[2] === 'turn' ? 'end_of_turn' : 'end_of_combat';
      return effects;
    },
  ],
  [/\bthat (?:many|much)\b/, (m, b) => thatMany(m.input, b)],
];

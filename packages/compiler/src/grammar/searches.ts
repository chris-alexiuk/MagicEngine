import type { AmountExpr, ConditionNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { parseCount } from './amounts.js';
import { parseCondition } from './conditions.js';
import { parseFilter, parseObjectRef, parsePlayerRef } from './nouns.js';
import { parseAmount } from './words.js';
import { cap, CREATED, effectsOf, move, YOU, type Reader } from './whole.js';

/**
 * Searching a library (CR 701.23), read from its parts: where, for what, and then, one after another, what is done with the cards found: "reveal them",
 * "put one of them onto the battlefield tapped and the other into your hand", "If you control an Assassin, put it into your hand", "then shuffle".
 * `effects.ts` reads the usual ones as a whole; what gets here has something more to it.
 */
type Found = { filter: ObjectFilter; filters?: ObjectFilter[]; amount: AmountExpr | number; upTo?: true; distinctNames?: true; totalMV?: number; least?: number };

const all = (filter: object): Ref => ({ ref: 'all', filter }) as Ref;
const bare = (f: ObjectFilter): ObjectFilter => (({ zone: _z, owner: _o, ...rest }) => rest)(f);
const IN_LIBRARY = { zone: 'library', owner: 'you' } as const;

/** What a card is like, said of another object or a number; taken off the end of the words, and the rest read as any card is. */
const LIKE: [RegExp, (f: Record<string, unknown>, m: RegExpExecArray, b: Binder) => boolean][] = [
  // Remembrance, Pattern Matcher, Frostpyre Arcanist; Curse of Misfortunes: "that doesn't have the same name as a Curse attached to enchanted player"
  [
    / (?:with the same name as|that (doesn't) have the same name as|with a (different) name than each) ((?:that|the exiled|the discarded) (?:card|creature|land|spell|permanent)|(?:an?|another) [^,]+|[A-Z]\w+ you control)$/,
    (f, m, b) => {
      const of = /^(?:that|the) /.test(m[3]!) ? parseObjectRef(m[3]!, b.clone())?.ref : some(m[3]!.replace(/^an? /, '').replace(/^another /, 'other '), b);
      if (of) f[m[1] || m[2] ? 'differentNameAs' : 'sameNameAs'] = of;
      return Boolean(of);
    },
  ],
  [
    / (?:with|that has|that have|and has) mana value (equal to |less than or equal to |)([^,]+)$/,
    (f, m, b) => {
      const n = /^\d+$/.test(m[2]!) ? Number(m[2]) : (parseCount(m[2]!.replace(/^((?:\w+ plus )?)that creature's mana value$/, "$1the sacrificed creature's mana value").replace(/sacrificed enchantment's/, "sacrificed permanent's"), b) as AmountExpr | null);
      if (n === null || f.manaValue || (!m[1] && typeof n !== 'number')) return false;
      f.manaValue = { op: m[1]!.startsWith('less') ? 'le' : 'eq', n };
      return true;
    },
  ],
  // Sovereigns of Lost Alara: "an Aura card that could enchant that creature"; Auratouched Mage: "… it".
  [
    / that could enchant (that creature|it|~)$/,
    (f, m, b) => {
      const of = m[1] === '~' ? ({ ref: 'self' } as Ref) : parseObjectRef(m[1]!, b.clone())?.ref;
      if (of) f.couldEnchant = of;
      return Boolean(of);
    },
  ],
  [
    / with the same total power and toughness$/,
    (f, _m, b) => {
      if (b.it?.ref !== 'trigger_object') return false;
      const stat = (s: string) => ({ kind: 'stat', stat: s, of: b.it });
      f.totalPT = { op: 'eq', n: { kind: 'sum', parts: [stat('power'), stat('toughness')] } };
      return true;
    },
  ],
  [/ with (flashback|eternalize|embalm|disturb|madness|cycling) or (flashback|eternalize|embalm|disturb|madness|cycling)$/, (f, m) => Boolean((f.keywords = [m[1], m[2]]))],
  [/ with no abilities$/, (f) => (f.noAbilities = true)],
  [/ that each have a basic land type$/, (f) => Boolean((f.subtypes = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']))],
  [/ that isn't an? (creature|artifact|enchantment|land)$/, (f, m) => Boolean((f.notTypes = [cap(m[1]!)]))],
  [/ that shares a color with (?:~|this planeswalker)$/, (f) => (f.sharesColorWithSource = true)],
];
function some(words: string, b: Binder): Ref | null {
  // "a card in your graveyard", "another creature you control", "Aura you control"
  if (words === 'card in your graveyard') return all({ zone: 'graveyard', owner: 'you' });
  const attached = / attached to enchanted player$/.test(words);
  const pf = parseFilter(words.replace(/ attached to enchanted player$/, ''), b.clone());
  if (!pf || (attached && b.player?.ref !== 'attached')) return null;
  return all(attached ? { ...pf.filter, attachedToPlayerRef: { ref: 'attached' } } : pf.filter);
}
/** "Aura card with a different name than each Aura you control": one kind of card. */
function kind(words: string, b: Binder): { filter: ObjectFilter; plural: boolean } | null {
  const more: Record<string, unknown> = {};
  let said = words;
  for (let again = true; again; ) {
    again = false;
    for (const [re, add] of LIKE) {
      const m = re.exec(said);
      if (!m || !add(more, m, b)) continue;
      said = said.slice(0, m.index);
      again = true;
    }
  }
  if (/^cards?$/.test(said)) return { filter: { ...IN_LIBRARY, ...more } as ObjectFilter, plural: said === 'cards' };
  const pf = parseFilter(`${said} in your library`, b);
  if (!pf || pf.filter.zone !== 'library' || Object.keys(more).some((k) => k in pf.filter)) return null;
  return { filter: { ...pf.filter, ...more } as ObjectFilter, plural: pf.plural };
}

function lookFor(words: string, where: string | undefined, b: Binder): Found | null {
  // "a white card, a blue card, a black card, a red card, and a green card"; "a card named X and/or a card named Y": one of each
  const list = words.split(/(?:, (?:and\/or |and )?|(?: and\/or | and ))(?=an? )/);
  if (list.length > 1 && list.every((w) => /^an? /.test(w) && !/ or an? /.test(w))) {
    const kinds = list.map((w) => kind(w.replace(/^an? /, ''), b));
    if (!kinds.every((k) => k && !k.plural)) return null;
    return { filter: { ...IN_LIBRARY }, filters: kinds.map((k) => bare(k!.filter)), amount: kinds.length };
  }
  // "a card named Halvar, God of Battle or an Equipment card": one or the other
  const either = /^an? (.+?) or an? (.+)$/.exec(words);
  if (either) {
    const kinds = [kind(either[1]!, b), kind(either[2]!, b)];
    if (kinds.every((k) => k && !k.plural)) return { filter: { ...IN_LIBRARY, anyOf: kinds.map((k) => bare(k!.filter)) } as ObjectFilter, amount: 1 };
  }
  const q = /^(?:(an?|one)|up to (\w+)|exactly (\w+)|(any number of)|(\w+)) (.+)$/.exec(words);
  if (!q) return null;
  const said = q[2] ?? q[3] ?? q[5];
  const n = q[1] ? 1 : q[4] ? 999 : said === 'X' ? (where ? parseCount(where, b) : b.xAllowed ? 'X' : null) : parseAmount(said!);
  if (n === null || (said !== 'X' && typeof n !== 'number')) return null;
  let what = q[6]!;
  const out: Partial<Found> = {};
  const different = / (?:that (?:each )?have|with) different names\b/.exec(what);
  if (different) {
    out.distinctNames = true;
    what = what.replace(different[0], '').replace(/ that each have mana value/, ' with mana value');
  }
  const k = kind(what, b);
  if (!k || k.plural !== (n !== 1)) return null;
  return { ...out, filter: k.filter, amount: n as AmountExpr, ...(q[2] || q[4] ? { upTo: true } : {}) };
}

const THEM = '(?:it|them|that card|those cards|the card|the chosen cards?)';
const DEST = String.raw`(?:into (?:your|their) (hand|graveyard)|onto the battlefield( tapped)?(?: (?:under ([^.,]+?)'s control))?(?: attached to ([^.,]+?))?( tapped)?|(on top)(?: of your library)?(?: in any order)?)`;
interface Place {
  to: string;
  more: object;
}
/** Where a card goes: groups of DEST from `at` on. */
function place(m: RegExpExecArray, at: number, b: Binder): Place | null {
  const [zone, tapped, under, on, tappedToo, top] = m.slice(at, at + 6);
  if (zone) return { to: zone, more: {} };
  if (top) return { to: 'library', more: { position: 'top' } };
  const more: Record<string, unknown> = {};
  if (tapped || tappedToo) more.tapped = true;
  if (under) {
    const who = parsePlayerRef(under, b);
    if (!who) return null;
    more.under = who;
  }
  if (on) {
    const host = on === '~' || /^this [A-Z]/.test(on) ? ({ ref: 'self' } as Ref) : (/player$|opponent$/.test(on) ? parsePlayerRef(on, b) : parseObjectRef(on, b)?.ref);
    if (!host) return null;
    more.attachTo = host;
  }
  return { to: 'battlefield', more };
}
const goes = (p: Place): EffectNode => move(CREATED, p.to, p.more);

/** The steps after the cards are found, in order. Null: something there isn't read. */
function steps(text: string, found: Found, b: Binder): { node: object; after: EffectNode[]; unless?: { cond: ConditionNode; node: object } } | null {
  let rest = text;
  let reveal = false;
  let shuffled = false;
  let simple: Place | null = null;
  let node: object = {};
  let unless: { cond: ConditionNode; place: Place } | undefined;
  const then: EffectNode[] = [];
  /** The next step, if it is this one; `before`: only before the library is shuffled. */
  const take = (re: RegExp, before = false): RegExpExecArray | null => {
    if (before && shuffled) return null;
    const m = new RegExp(String.raw`^(?:, then |, and |, | and |\. Then |\. |)(?:${re.source})(?=[,.]| and |$)`, 'i').exec(rest);
    if (m) rest = rest.slice(m[0].length);
    return m;
  };
  for (;;) {
    if (/^\.?$/.test(rest)) break;
    if (take(new RegExp(`reveal ${THEM}`))) {
      reveal = true;
      continue;
    }
    if (take(/(?:if you search your library this way, )?shuffle(?: your library)?/)) {
      shuffled = true;
      continue;
    }
    let m = take(new RegExp(`exile ${THEM}( face down)?`), true);
    if (m) {
      simple = { to: 'exile', more: m[1] ? { faceDown: true } : {} };
      continue;
    }
    // "Put it into your hand. If this spell was cast from a graveyard, put that card onto the battlefield instead."
    // Embermouth Sentinel: "… then shuffle and put that card on top. If you control a Dragon, put that card onto the battlefield tapped instead."
    m = shuffled && simple && !then.length ? take(new RegExp(`if ([^,]+), put ${THEM} ${DEST} instead`)) : null;
    if (m) {
      const cond = parseCondition(m[1]!, b);
      const p = place(m, 2, b);
      if (!cond || !p || 'under' in p.more || 'attachTo' in p.more) return null;
      unless = { cond, place: p };
      continue;
    }
    m = take(new RegExp(`if ([^,]+), (?:instead |(you may) )?put ${THEM} ${DEST}( instead)?`), true);
    if (m) {
      const may = m.splice(2, 1)[0];
      const cond = parseCondition(m[1]!, itself(b));
      const p = place(m, 2, b);
      if (!cond || !p) return null;
      // "Otherwise, put it into your hand."
      const other = take(new RegExp(`otherwise, put ${THEM} ${DEST}`));
      const q = other ? place(other, 1, b) : simple;
      if (!q && !other && !simple && !/^(?:, then|\. Then) /.test(rest) && !/[Ss]huffle|[Oo]therwise/.test(rest)) return null;
      simple = null;
      // Tibor: "If it's an artifact card, you may put it onto the battlefield. Otherwise, put that card into your hand." — also if you don't.
      if (may && q) then.push({ type: 'if', cond, effects: [{ type: 'may_do', effects: [goes(p)], then: [], else: [goes(q)] } as EffectNode], else: [goes(q)] });
      else then.push({ type: 'if', cond, effects: may ? [{ type: 'may', effects: [goes(p)] } as EffectNode] : [goes(p)], ...(q ? { else: [goes(q)] } : {}) });
      continue;
    }
    // Guidelight Pathmaker: "Put it onto the battlefield if its mana value is 2 or less. Otherwise, put it into your hand."
    m = take(new RegExp(`(?:you may )?put ${THEM} ${DEST} if ([^,.]+)`), true);
    if (m) {
      const may = /you may put/i.test(m[0]);
      const cond = parseCondition(m[7]!, itself(b));
      const p = place(m, 1, b);
      const other = take(new RegExp(`(?:otherwise|if you don't(?: put (?:it|the card) onto the battlefield)?), put ${THEM} ${DEST}`));
      const q = other && place(other, 1, b);
      if (!cond || !p || (other && !q)) return null;
      const does = may ? [{ type: 'may_do', effects: [goes(p)], then: [], ...(q ? { else: [goes(q)] } : {}) } as EffectNode] : [goes(p)];
      then.push({ type: 'if', cond, effects: does, ...(q ? { else: [goes(q)] } : {}) });
      continue;
    }
    m = take(new RegExp(`put ${THEM} ${DEST}`));
    if (m) {
      const p = place(m, 1, b);
      if (!p || simple || then.length || (shuffled && p.to !== 'library')) return null;
      simple = p;
      continue;
    }
    // Caravan Vigil: "you may put that card onto the battlefield instead of putting it into your hand"
    m = take(new RegExp(`put ${THEM} into your hand or onto the battlefield`), true);
    if (m) {
      if (simple || then.length) return null;
      then.push({ type: 'choose_one', labels: ['Hand', 'Battlefield'], options: [[move(CREATED, 'hand')], [move(CREATED, 'battlefield', { under: 'you' })]] } as unknown as EffectNode);
      continue;
    }
    // "put it into your hand or graveyard"
    m = take(new RegExp(`put ${THEM} into your hand or graveyard`), true);
    if (m) {
      if (simple || then.length) return null;
      then.push({ type: 'choose_one', labels: ['Hand', 'Graveyard'], options: ['hand', 'graveyard'].map((to) => [move(CREATED, to)]) } as unknown as EffectNode);
      continue;
    }
    // "put one onto the battlefield tapped and the other into your hand"
    m = take(new RegExp(`put (one|two)(?: of them| of those cards)? ${DEST} and the (?:other|rest) ${DEST}`), true);
    if (m) {
      const [p, q] = [place(m, 2, b), place(m, 8, b)];
      const n = parseAmount(m[1]!) as number;
      if (!p || !q) return null;
      if (p.to === 'battlefield' && q.to === 'hand' && Object.keys(p.more).every((k) => k === 'tapped')) node = { to: 'hand', split: { to: 'battlefield', ...(n > 1 ? { count: n } : {}), ...p.more } };
      else if (Object.keys({ ...p.more, ...q.more }).length) return null;
      else node = { to: q.to, divide: { chooser: YOU, count: n, chosenTo: p.to, restTo: q.to } };
      simple = { to: '-', more: {} };
      continue;
    }
    // Threats Undetected: "An opponent chooses two of those cards. Shuffle the chosen cards into your library and put the rest into your hand."
    m = take(/(an opponent|target opponent|an opponent of your choice) chooses (\w+) of (?:those cards|them)/, true);
    if (m) {
      const n = parseAmount(m[2]!);
      const chooser = m[1]!.startsWith('target') ? parsePlayerRef('target opponent', b) : ({ ref: 'chosen_opponent' } as Ref);
      const back = take(/shuffle (?:that card|the chosen cards?) into your library and put the rest into your (hand|graveyard)/);
      const put = back ? null : take(/put (?:that card|the chosen cards?) into your (hand|graveyard) and the rest into your (hand|graveyard)/);
      if (typeof n !== 'number' || !chooser || (!back && !put)) return null;
      node = { to: 'hand', reveal: true, divide: { chooser, count: n, chosenTo: back ? 'library' : put![1], restTo: back ? back[1] : put![2] } };
      if (back) shuffled = true;
      simple = { to: '-', more: {} };
      continue;
    }
    break;
  }
  if (!simple && !then.length && !reveal) return null;
  // What comes after the shuffle is about something else, or the card found.
  let after: EffectNode[] = [];
  let more = rest.replace(/^(?:, then |\. Then |\. )/i, '');
  // "… put it into your hand. If that card is legendary, create a Treasure token. Then shuffle."
  const first = shuffled ? null : /^(.+)\. Then shuffle(?: your library)?\.$/s.exec(more);
  if (first && !unless && (simple as Place | null)?.to !== '-') {
    const read = effectsOf(`${first[1]}.`, itself(b));
    if (!read?.length) return null;
    if (simple) then.push(goes(simple));
    simple = null;
    then.push(...read);
    more = '';
  }
  if (!/^\.?$/.test(more)) {
    if (!shuffled) return null;
    b.it = CREATED;
    b.card = CREATED;
    if (simple?.to === 'exile') b.cards = CREATED;
    const read = effectsOf(more, b);
    if (!read?.length) return null;
    after = read;
  }
  const one = simple && !then.length;
  if (one && simple!.to === '-') return { node: { ...node, ...(reveal ? { reveal: true } : {}) }, after };
  if (one && !('under' in simple!.more) && !('attachTo' in simple!.more)) {
    const { tapped, faceDown } = simple!.more as { tapped?: true; faceDown?: true };
    if (simple!.to === 'library' && !shuffled) return null;
    const other = unless && { to: unless.place.to, ...(reveal ? { reveal: true } : {}), ...unless.place.more };
    return { ...(other ? { unless: { cond: unless!.cond, node: other } } : {}), node: { to: simple!.to, ...(reveal ? { reveal: true } : {}), ...(tapped ? { tapped } : {}), ...(faceDown ? { faceDown } : {}) }, after };
  }
  if ((found.filters && !one) || unless) return null;
  return { node: { to: 'library', then: one ? [goes(simple!)] : [...(simple ? [goes(simple)] : []), ...then] }, after };
}
/** In "if its mana value is 2 or less" "it" is the card found. */
function itself(b: Binder): Binder {
  const c = b.clone();
  c.it = CREATED;
  c.card = CREATED;
  return c;
}

const ZONES = /^your (library|(?:library|graveyard|hand)(?:, (?:library|graveyard|hand))*,? and(?:\/or)? (?:library|graveyard|hand)) for /;
/** Where the cards looked for end and what's done with them starts. */
const DOES = /(?:, then |, and |, | and |\. Then |\. )(?=(?:reveal|exile|put|shuffle|then shuffle) (?:it|them|that card|those cards|one|two|your library)\b|shuffle\b|(?:An opponent|Target opponent|You may put|If)\b)/i;

function search(text: string, b: Binder): EffectNode[] | null {
  const z = ZONES.exec(text.replace(/^Search /, ''));
  if (!z) return null;
  const zones = z[1]!.split(/,? and(?:\/or)? |, /);
  const said = text.slice('Search '.length + z[0].length);
  const cut = DOES.exec(said);
  if (!cut) return null;
  let [what, rest] = [said.slice(0, cut.index), said.slice(cut.index)];
  // "Search your library for a basic land card. If this spell was kicked, instead search your library for a basic land card and a Shrine card. …"
  const instead = /^\. If ([^,]+), (?:instead search your library for (.+?)|search your library for (.+?) instead)\. (.+)$/s.exec(rest);
  if (instead) {
    const cond = parseCondition(instead[1]!, b);
    const [c, d] = [b.clone(), b.clone()];
    const usual = search(`Search your library for ${what}. ${instead[4]}`, c);
    const more = search(`Search your library for ${instead[2] ?? instead[3]}. ${instead[4]}`, d);
    if (!cond || !usual || !more || c.targets.length !== b.targets.length || d.targets.length !== b.targets.length) return null;
    return [{ type: 'if', cond: cond as ConditionNode, effects: more, else: usual }];
  }
  const where = /^(up to X .+?), where X is ([^.]+)$/.exec(what);
  if (where) what = where[1]!;
  const found = lookFor(what, where?.[2], b);
  const does = found && steps(rest, found, b);
  if (!does) return null;
  const { least: _l, ...f } = found!;
  const node = (how: object) => ({ type: 'search', ...f, ...(zones.length > 1 ? { zones } : {}), ...how }) as unknown as EffectNode;
  const does1 = does.unless ? ({ type: 'if', cond: does.unless.cond, effects: [node(does.unless.node)], else: [node(does.node)] } as EffectNode) : node(does.node);
  return [does1, ...does.after];
}

export const SEARCHES: Reader[] = [
  [/^Search your .+$/s, (m, b) => search(m[0]!, b)],
  // "You may search …": all of it is up to you.
  [
    /^You may (search your .+)$/s,
    (m, b) => {
      const effects = search(cap(m[1]!), b);
      return effects && [{ type: 'may', effects }];
    },
  ],
];

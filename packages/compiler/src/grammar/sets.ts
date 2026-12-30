import type { AmountExpr, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { bindX, parseCount } from './amounts.js';
import { parseFilter, parsePlayerRef } from './nouns.js';
import { parseCondition } from './conditions.js';
import { parseAmount } from './words.js';
import { cap, cards, CREATED, effectsOf, manaValue, move, YOU, type Reader } from './whole.js';

/**
 * Texts that take some cards — off a library, out of a hand or a graveyard — and go on about them, a sentence at a time:
 * "Look at the top six cards of your library. You may cast a spell from among them without paying its mana cost. Put the rest
 * on the bottom of your library in a random order." Each sentence is read by itself (`readInParts`); which cards it is about
 * is what the sentence before left behind (`Binder.cards`, `Binder.card`).
 */

const LOOKED: Ref = { ref: 'looked_at' };
const all = (filter: ObjectFilter): Ref => ({ ref: 'all', filter });
/** "without paying its mana cost", and what is paid instead. */
const FREE = 'without paying (?:its|their) mana costs?';
const FOR = `(${FREE}|by paying life equal to (?:its|the spell's|that spell's) mana value rather than paying its mana cost|by paying an amount of \\{E\\} equal to its mana value rather than paying its mana cost)`;
const pays = (words: string): object => (/life/.test(words) ? { pay: 'life' } : /\{E\}/.test(words) ? { pay: 'energy' } : {});
const INSTEAD = '(?: If (?:a|an|that|the)(?: instant or sorcery)? spell(?: cast this way)? would be put into (?:a|your|their|its owner\'s) graveyard, (exile it) instead\\.)?';

/** Where the cards named are: those the text is about, or a zone. */
function place(words: string, b: Binder): { from: Ref; filter?: ObjectFilter } | null {
  const w = words.replace(/^among /, '');
  if (/^(?:them|those cards|the exiled cards|those exiled cards|(?:the )?cards (?:exiled|revealed|milled) this way|the (?:exiled|revealed|milled) cards)$/.test(w)) return b.cards ? { from: b.cards } : null;
  if (/^(?:those (?:nonland |instant and sorcery )?cards)$/.test(w)) return b.card ? { from: b.card } : null;
  if (/^the other cards exiled this way$/.test(w) && b.cards && b.card) return { from: b.cards, filter: { otherThan: b.card } };
  if (w === 'your hand') return { from: all({ zone: 'hand', owner: 'you' }) };
  if (w === 'your graveyard') return { from: all({ zone: 'graveyard', owner: 'you' }) };
  if (/^your (?:hand or graveyard|graveyard and\/or hand|hand and\/or graveyard|graveyard or hand)$/.test(w)) return { from: all({ anyOf: [{ zone: 'hand', owner: 'you' }, { zone: 'graveyard', owner: 'you' }] }) };
  const yours = /^cards you own in exile with (?:an? )?([a-z]+) counters? on them$/.exec(w);
  if (yours) return { from: all({ zone: 'exile', owner: 'you', counter: yours[1]! }) };
  const marked = /^cards in exile with (?:an? )?([a-z]+) counters? on them$/.exec(w);
  if (marked) return { from: all({ zone: 'exile', counter: marked[1]! }) };
  if (/^(?:other )?cards exiled with ~$/.test(w)) return { from: { ref: 'exiled_with' } };
  const whose = /^(that player's|their|target opponent's|target player's|defending player's) (hand|graveyard)$/.exec(w);
  if (whose) {
    const who = parsePlayerRef(whose[1] === 'their' ? 'that player' : whose[1]!.replace(/'s$/, ''), b);
    return who && { from: all({ zone: whose[2] as 'hand', ownedBy: who }) };
  }
  return null;
}

/** "a spell", "any number of instant and/or sorcery spells", "up to two permanent spells with mana value X or less". */
export function someSpells(words: string, b: Binder): { filter?: ObjectFilter; amount?: unknown } | null {
  const m = /^(an?|any number of|up to (\w+)) (.*?)\b(spells?)(?: with (.+))?$/.exec(words) ?? /^()()(.*?)\b(spells)(?: with (.+))?$/.exec(words);
  if (!m) return null;
  const amount = /^an?$/.test(m[1]!) ? 1 : m[2] ? (m[2] === 'X' ? 'X' : parseAmount(m[2])) : undefined;
  if (amount === null) return null;
  const kind = m[3]!.trim().replace(/ and\/or /g, ' or ').replace(/ and /g, ' or ');
  const filter = kindOf(kind, m[5], b);
  return filter && { ...(Object.keys(filter).length ? { filter } : {}), ...(amount !== undefined ? { amount } : {}) };
}

/** What a card has to be: "instant or sorcery" "with mana value X or less". */
function kindOf(kind: string, having: string | undefined, b: Binder): ObjectFilter | null {
  let filter: ObjectFilter = {};
  if (kind) {
    const f = cards(`${kind} card`, b) ?? cards(`${kind} cards`, b);
    if (!f) return null;
    filter = f;
  }
  if (!having) return filter;
  // "with equal or lesser mana value", "with lesser mana value" — than the spell it is about.
  const than = /^(equal or lesser|lesser|greater|equal or greater) mana value(?: than that spell)?$/.exec(having);
  if (than) {
    if (!b.it || !['trigger_object', 'target'].includes(b.it.ref)) return null;
    const less = /lesser/.test(than[1]!);
    return { ...filter, manaValue: { op: less ? 'le' : 'ge', n: { ...manaValue(b.it), ...(/equal/.test(than[1]!) ? {} : { plus: less ? -1 : 1 }) } } } as ObjectFilter;
  }
  const mv = /^mana value (?:(less than or equal to|less than|greater than or equal to|equal to) (.+)|(\d+|X) or (less|greater))$/.exec(having);
  if (!mv) return null;
  if (mv[3]) return { ...filter, manaValue: { op: mv[4] === 'less' ? 'le' : 'ge', n: mv[3] === 'X' ? 'X' : Number(mv[3]) } } as ObjectFilter;
  const n = numberOf(mv[2]!, b);
  if (n === null) return null;
  const op = /less/.test(mv[1]!) ? 'le' : /greater/.test(mv[1]!) ? 'ge' : 'eq';
  return { ...filter, manaValue: { op, n: mv[1] === 'less than' ? (typeof n === 'number' ? n - 1 : { ...n, plus: (n.plus ?? 0) - 1 }) : n } } as ObjectFilter;
}

function numberOf(words: string, b: Binder): number | AmountExpr | null {
  if (words === 'X') return { kind: 'x' };
  if (/^\d+$/.test(words)) return Number(words);
  const plus = /^(\d+) plus (.+)$/.exec(words);
  if (plus) {
    const n = parseCount(plus[2]!, b);
    return n && { ...n, plus: (n.plus ?? 0) + Number(plus[1]) };
  }
  return parseCount(words, b);
}

/** "if that spell's mana value is 8 or less", "if it's a spell with lesser mana value": what the card has to be. */
function ifItIs(words: string, b: Binder): ObjectFilter | null {
  const mv = /^(?:its|the spell's|that spell's|that card's|the resulting spell's) mana value is (.+)$/.exec(words);
  if (mv) return /^(odd|even)$/.test(mv[1]!) ? { manaValueParity: mv[1] as 'odd' } : kindOf('', `mana value ${mv[1]}`, b);
  const as = /^it's an? (.*?)\b(?:spell|card)(?: with (.+))?$/.exec(words);
  return as && kindOf(as[1]!.trim(), as[2], b);
}

const castOffer = (from: Ref, x: object): EffectNode => ({ type: 'cast_among_free', what: from, ...x });
const NOT_CAST = { type: 'cast_this_way', not: true };

export const readSets: Reader[] = [
  // "Look at the top six cards of your library.", "reveal the top X cards of your library, where X is that spell's mana value."
  [
    /^(?:(Look at)|Reveal) (?:the top (?:(\w+) cards|card)|(that many) cards from the top) of (your|target opponent's|target player's|that player's|defending player's) library(?:, where X is (.+?))?\.$/,
    (m, b) => {
      const who = m[4] === 'your' ? YOU : parsePlayerRef(m[4]!.replace(/'s$/, ''), b);
      const x = m[5] ? parseCount(m[5], b) : null;
      if (!who || (m[5] && !x)) return null;
      const amount = m[3] ? (b.eventAmount ? { kind: 'event' } : null) : m[2] ? (m[2] === 'X' ? (x ?? 'X') : parseAmount(m[2])) : 1;
      if (amount === null || (m[2] === 'X' && !x && !b.xAllowed)) return null;
      if (x) b.whereX = x;
      b.it = !m[2] && !m[3] ? LOOKED : null;
      return [{ type: 'look_at_top', amount, who, ...(m[1] ? { quiet: true } : { reveal: true }) }];
    },
  ],
  // "Exile cards from the top of your library until you exile cards with total mana value 4 or greater."; "Each opponent exiles
  // cards from the top of their library until that player has exiled cards with total mana value 20 or greater."; "Reveal cards
  // from the top of your library until you reveal a nonland card."
  [
    /^(?:(Exile|Reveal) cards from the top of your library until(?: you (?:exile|reveal))?|(.+?) (exiles?|reveals?) cards from the top of (?:their|its owner's) library until(?: (?:they|that player) (?:exile|reveal|(?:has|have) exiled|exiles|reveals))?) (?:cards with total mana value (\d+) or greater(?: this way)?|(an?|X|two|three|four) ((?:[^.]+? )?cards?(?: with (?!total)[^.,]+?| that [^.,]+?| of the chosen type)?)( (?:is|are) revealed)?(?:, where X is ([^.]+))?|a number of ([^.]+? cards) equal to ([^.]+))\.$/,
    (m, b) => {
      if (!/ (?:you|they|that player) (?:ha|exile|reveal)/.test(m[0]!) !== Boolean(m[7])) return null;
      const who = m[1] ? YOU : parsePlayerRef(m[2]!.replace(/^[A-Z]/, (c) => c.toLowerCase()), b);
      const filter = m[4] ? {} : cards((m[6] ?? m[9])!.replace(/ of the chosen type$/, ''), b);
      const x = m[8] ?? m[10] ? parseCount((m[8] ?? m[10])!, b) : null;
      const amount = m[4] || /^an?$/.test(m[5] ?? '') ? undefined : x ?? (m[5] === 'X' ? 'X' : m[5] ? parseAmount(m[5]) : null);
      if (!who || !filter || amount === null || (amount === 'X' && !b.xAllowed) || (m[8] && m[5] !== 'X')) return null;
      if (/ of the chosen type$/.test(m[6] ?? '')) filter.chosenType = true;
      b.it = !m[4] && amount === undefined && (m[1] || (who as { who?: string }).who === undefined) ? CREATED : null;
      if (!m[1]) b.player = who;
      return [{ type: 'exile_until', who, filter, ...(m[4] ? { totalMV: Number(m[4]) } : {}), ...(amount !== undefined ? { amount } : {}), ...(/^reveal/i.test(m[1] ?? m[3]!) ? { reveal: true } : {}) }];
    },
  ],
  // "You may cast up to two spells from among the other cards exiled this way without paying their mana costs.", "You may cast an
  // instant or sorcery spell with mana value 2 or less from your graveyard without paying its mana cost. If that spell would be
  // put into your graveyard, exile it instead."
  [
    new RegExp(`^You may cast ((?:an? |any number of |up to \\w+ )?[^.]*?\\bspells?(?: with [^.]*?)?) from (among [^.]+?|your [^.]+?|that player's (?:hand|graveyard)|their (?:hand|graveyard)|[a-z]+ing player's graveyard|target [a-z]+'s graveyard)( with mana value [^.]+?)? ${FOR}\\.${INSTEAD}$`),
    (m, b) => {
      const at = place(m[2]!, b);
      const what = at && someSpells(`${m[1]}${m[3] ?? ''}`, b);
      if (!what) return null;
      const filter = { ...what.filter, ...at.filter };
      return [castOffer(at.from, { ...what, ...(Object.keys(filter).length ? { filter } : {}), ...pays(m[4]!), ...(m[5] ? { exileOnLeave: true } : {}) })];
    },
  ],
  // "You may cast it without paying its mana cost if that spell's mana value is 8 or less.", "You may cast that card by paying life
  // equal to the spell's mana value rather than paying its mana cost."
  [
    new RegExp(`^You may cast (it|that card|the exiled card|the revealed card|them|those cards|the exiled cards|the other cards) ${FOR}(?: if ([^.]+))?\\.${INSTEAD}$`),
    (m, b) => {
      const one = /^(?:it|that card|the \w+ card)$/.test(m[1]!);
      const from = one ? (b.card ?? null) : b.cards;
      const filter = m[3] ? ifItIs(m[3], b) : undefined;
      return from && filter !== null ? [castOffer(from, { ...(one ? { amount: 1 } : {}), ...(filter ? { filter } : {}), ...pays(m[2]!), ...(m[4] ? { exileOnLeave: true } : {}) })] : null;
    },
  ],
  // "If you don't cast it, put it into your hand.", "If you don't, scry 1.", "If you don't cast that card this way, …"
  [
    /^(?:If you (?:don't|didn't)(?: cast (?:it|that card|a card|a spell)(?: this way)?)?|Otherwise), (.+\.)$/s,
    (m, b) => {
      if (!b.offered) return null;
      const put = /^put (?:it|that card) (into your hand|on the bottom of your library|into your graveyard)\.$/.exec(m[1]!);
      const to = put && { 'into your hand': 'hand', 'on the bottom of your library': 'library', 'into your graveyard': 'graveyard' }[put[1]!]!;
      if (to && !b.card) return null;
      const effects = to ? [move(b.card!, to, to === 'library' ? { position: 'bottom' } : {})] : effectsOf(m[1], b);
      return effects && [{ type: 'if', cond: NOT_CAST, effects }];
    },
  ],
  // "If you control a creature with power 4 or greater, look at the top five cards of your library. You may put … Put the rest …":
  // what is said of the cards goes with the looking.
  [
    /^(?:Then i|I)f ([^.]+?), ((?:look at|reveal|exile) (?:that many cards|cards|the top) [^.]+\..*)$/s,
    (m, b) => {
      const cond = parseCondition(m[1]!, b);
      const effects = cond && effectsOf(m[2], b);
      return effects && [{ type: 'if', cond, effects }];
    },
  ],
  // "You may get {E}{E}. If you don't, you may play that card this turn.": an offer, and what happens without it.
  [
    /^You may (?!cast|play)([^.]+\.) If you don't, (.+\.)$/s,
    (m, b) => {
      const c = b.clone();
      const effects = effectsOf(m[1], b);
      const otherwise = effects && effectsOf(m[2], c);
      return otherwise && c.targets.length === b.targets.length ? [{ type: 'may_do', effects, else: otherwise }] : null;
    },
  ],
  // "If it's a land card, create a 2/2 white Ox creature token. Otherwise, you may cast it until the end of your next turn."
  [
    /^If ([^.]+?), ([^.]+\.) Otherwise, (.+\.)$/s,
    (m, b) => {
      // (Part in Friendship: "… Put the rest on the bottom of your library" is done either way.)
      // (Hans Eriksson: "… When you put a creature card onto the battlefield this way, …" isn't part of the otherwise either.)
      if (/\. (?:Then )?(?:[Pp]ut|[Ss]huffle) (?:the rest|the revealed|all )|\. When (?:you|an?) .+ this way, /.test(m[3]!)) return null;
      const cond = parseCondition(m[1]!, b);
      const before = b.clone();
      const yes = cond && effectsOf(m[2], b);
      const no = yes && effectsOf(m[3], before);
      return no && before.targets.length === b.targets.length ? [{ type: 'if', cond, effects: yes, else: no }] : null;
    },
  ],
  // "Put the rest on the bottom of your library in a random order.", "Then put all cards exiled this way that weren't cast into your
  // graveyard."
  [
    /^(?:Then )?(?:[Pp]ut|[Ss]huffle|[Tt]hat player puts) (?:the rest(?: of the cards)?|the other cards|(?:all |the )?(?:cards )?(?:exiled|revealed) (?:cards|this way)?(?: that weren't cast(?: this way)?| not cast this way)|the exiled cards that weren't cast(?: this way)?) (?:(on the bottom of (?:your|that|their) library in (?:a random|(any)) order)|into (?:your|their|that player's|their owners?') (hand|graveyard|library)s?)\.$/,
    (m, b) => {
      if (!b.cards || b.cards.ref === 'all') return null;
      // (Arthur: "… Return that creature to its owner's hand at end of combat.": still the one put onto the battlefield.)
      if (b.it?.ref === 'moved_onto') b.it = { ...b.it };
      if (m[1]) return [move(b.cards, 'library', m[2] ? { position: 'bottom', order: 'any' } : { position: 'bottom_random' })];
      return m[3] === 'library' ? [move(b.cards, 'library', { position: 'shuffle' })] : [move(b.cards, m[3]!)];
    },
  ],
  // "You may put any number of Equipment cards from among them onto the battlefield.", "Put a land card from among them into your hand."
  [
    /^(You may p|P)ut (an?|one|up to (\w+)|any number of|all) ((?:.+? )?cards?)(?: with ([^.]+?))? from among (?:them|those cards|the (?:revealed|exiled|milled) cards|cards revealed this way) (onto the battlefield(?: under your control)?( tapped)?( and attacking( that player)?)?(?: with an? (\S+) counter on it)?|into your hand)\.$/,
    (m, b) => {
      const filter = b.cards && (/^cards?$/.test(m[4]!) ? {} : cards(m[4]!, b));
      const having = m[5] ? kindOf('', m[5], b) : {};
      const amount = /^(?:an?|one)$/.test(m[2]!) ? 1 : m[3] ? (m[3] === 'X' ? 'X' : parseAmount(m[3])) : undefined;
      if (!filter || !having || amount === null || m[2] === 'all') return null;
      const then = move(CREATED, /^onto/.test(m[6]!) ? 'battlefield' : 'hand', { ...(/^onto/.test(m[6]!) ? { under: 'you' } : {}), ...(m[7] ? { tapped: true } : {}), ...(m[8] ? { attacking: m[9] ? 'that_player' : true } : {}), ...(m[10] ? { counters: { [m[10]]: 1 } } : {}) });
      b.it = amount === 1 ? { ref: /^onto/.test(m[6]!) ? 'moved_onto' : 'created' } : null;
      const f = { ...filter, ...having };
      return [{ type: 'choose_among', from: b.cards, ...(Object.keys(f).length ? { filter: f } : {}), ...(amount !== undefined ? { amount } : {}), ...(/^You/.test(m[1]!) || m[3] ? { optional: true } : {}), then: [then] }];
    },
  ],
  // "You may exile a nonland card from among them.", "Exile one of those cards."
  [
    /^(You may e|E)xile (one of them|one of those cards|(?:two|three|four) of them|an? (.+? card)(?: with ([^.]+?))? from among them)( face down)?\.$/,
    (m, b) => {
      const filter = b.cards && (m[3] ? cards(m[3], b) : {});
      const having = m[4] ? kindOf('', m[4], b) : {};
      if (!filter || !having) return null;
      const f = { ...filter, ...having };
      return [{ type: 'choose_among', from: b.cards, ...(Object.keys(f).length ? { filter: f } : {}), amount: parseAmount(/^(\w+) of/.exec(m[2]!)?.[1] ?? 'one'), ...(/^You/.test(m[1]!) ? { optional: true } : {}), then: [move(CREATED, 'exile', m[5] ? { faceDown: true } : {})] }];
    },
  ],
  // "Until end of turn, you may cast spells from among them without paying their mana costs.", "You may play those cards for as long as
  // they remain exiled, and mana of any type can be spent to cast them.", "During your next turn …": what may be played later.
  [
    /^(?:(Until end of turn|Until the end of your next turn|Until your next end step|For as long as (?:it remains|they remain|that card remains|those cards remain) exiled), y|Y)ou may (look at and )?(play|cast) (that card|it|the exiled card|those cards|them|one of (?:those cards|them)|the exiled cards|cards exiled this way|((?:an? )?[a-z, ]*?spells?) from among (?:them|those cards|those exiled cards|the exiled cards|cards exiled this way)|lands and cast spells from among (?:them|those cards|the exiled cards|cards exiled this way))( this turn| until end of turn| until the end of your next turn| until your next end step| for as long as (?:it remains|they remain|that card remains|those cards remain) exiled)?( without paying (?:its|their) mana costs?)?((?:, and|\. If you cast (?:a spell|it|spells) this way,|, and you may) (?:mana of any type can be spent to cast (?:it|them|that spell|those spells)|you may spend mana as though it were mana of any (?:color|type) to cast (?:it|them|that spell|those spells)|spend mana as though it were mana of any (?:color|type) to cast (?:it|them|that spell|those spells)))?(\. If you cast a spell this way, (?:you )?pay life equal to its mana value rather than pay(?:ing)? its mana cost)?\.$/,
    (m, b) => {
      const said = (m[1] ?? m[6] ?? '').trim().toLowerCase();
      const until = /next turn/.test(said) ? 'next_turn' : /end step/.test(said) ? 'next_end_step' : /remains? exiled/.test(said) ? 'exiled' : /turn/.test(said) ? null : undefined;
      if (until === undefined) return null;
      const single = /^(?:that card|it|the exiled card)$/.test(m[4]!);
      // ("The exiled cards" out of those looked at are the ones exiled.)
      const from = single || (/exiled|this way/.test(m[4]!) && b.cards?.ref === 'looked_at' && b.card?.ref === 'moved_onto') ? b.card : b.cards;
      if (!from || !['moved_onto', 'created', 'looked_at', 'milled_this_way'].includes(from.ref)) return null;
      const one = /^one of/.test(m[4]!) || /^an? /.test(m[5] ?? '');
      const kind = m[5] ? someSpells(m[5], b) : {};
      if (!kind) return null;
      const lands = /^lands and cast/.test(m[4]!) || (m[3] === 'play' && !m[5]);
      const color = m[8] && (/any color/.test(m[8]) ? { anyColor: true } : { anyColor: 'type' });
      return [{ type: 'grant_play', what: from, mode: lands ? 'play' : 'cast', ...(until ? { until } : {}), ...(one ? { one: true } : {}), ...(kind.filter ? { filter: kind.filter } : {}), ...(m[7] ? { free: true } : {}), ...(m[9] ? { life: true } : {}), ...color, ...(m[2] ? { lookAt: true } : {}) }];
    },
  ],
];

/** Used by texts that put a number in for X once all of it is read. */
export { bindX, parseCondition, parseFilter, cap };

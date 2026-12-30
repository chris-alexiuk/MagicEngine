import type { AmountExpr, ConditionNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { parseCount } from './amounts.js';
import { nameChosen, typeChosen } from './effects.js';
import { parsePlayerRef } from './nouns.js';
import { all, choose, num } from './odd.js';
import { OTHERS, REVEALED } from './reveals.js';
import { cap, cards, CREATED, effectsOf, move, MOVED, type Reader } from './whole.js';

/**
 * "Target opponent reveals their hand. You choose a nonland card from it. That player discards that card.": what is shown, what is
 * chosen from it, and what becomes of that — each read by itself, whichever of them a card puts together.
 */
const node = (type: string, more: object = {}): EffectNode => ({ type, ...more }) as EffectNode;
const inZone = (zone: string, them: Ref, filter: ObjectFilter = {}): Ref => all({ zone, ownedBy: them, ...filter } as ObjectFilter);
const either = (...filters: ObjectFilter[]): Ref => all({ anyOf: filters } as ObjectFilter);
const of = (r: Ref): ObjectFilter => (r as { filter: ObjectFilter }).filter;

interface Shown {
  them: Ref;
  /** What is done to show it. */
  effects: EffectNode[];
  /** Where "it", "them", "those cards" are. */
  from: Ref;
}

/** What a player shows of their cards. */
function shown(s: string, b: Binder): Shown | null {
  const hand = /^(Target (?:player|opponent)|That player|They) reveals? their hand( and the top card of their library)?$/.exec(s) ?? /^Look at (target (?:player|opponent)|that player)'s hand$/.exec(s);
  if (hand) {
    const them = parsePlayerRef(hand[1]!.toLowerCase(), b);
    if (!them) return null;
    const effects = [node('look_at_hand', { who: them, ...(/reveal/.test(s) ? { reveal: true } : {}) })];
    if (!hand[2]) return { them, effects, from: inZone('hand', them) };
    effects.push(node('look_at_top', { amount: 1, who: them, reveal: true }));
    return { them, effects, from: { ref: 'together', of: [inZone('hand', them), { ref: 'looked_at' }] } as Ref };
  }
  // Blackmail; Thieving Sprite; Bala Ged Thief: they say which.
  const some = /^(Target (?:player|opponent)) reveals (?:(\w+) cards from their hand(?:, where X is (.+))?|a number of cards from their hand equal to (.+))$/.exec(s);
  if (!some) return null;
  const them = parsePlayerRef(some[1]!.toLowerCase(), b);
  const amount = some[3] || some[4] ? parseCount((some[3] ?? some[4])!, b) : some[2] === 'X' ? ('X' as const) : num(some[2]!);
  if (!them || amount === null) return null;
  return { them, effects: [choose(inZone('hand', them), { chooser: them, amount, reveal: true })], from: CREATED };
}

/** Which of them you choose: how many, from where, and whether you have to. */
function chosen(s: string, x: Shown, b: Binder): { node: object; from: Ref } | null {
  // Distended Mindbender: "You choose from it a …"
  s = s.replace(/^(You choose) (from it) (.+)$/, '$1 $3 $2');
  const m = /^(?:[Yy]ou )?(may )?[Cc]hoose (.+?)(?: (from it|of them|of those cards|revealed this way|from (?:that player's|their) graveyard or hand|from (?:that player's|their) hand or graveyard))?( or a card from their graveyard)?$/.exec(s);
  if (!m) return null;
  const optional = m[1] ? { optional: true } : {};
  const both = / (?:graveyard|hand) or (?:hand|graveyard)$/.test(m[3] ?? '');
  const from = both ? either(of(inZone('hand', x.them)), of(inZone('graveyard', x.them))) : x.from;
  // "one of them": any.
  if (/^(?:of them|of those cards)$/.test(m[3] ?? '')) return m[2] === 'one' ? { node: { amount: 1, ...optional }, from } : null;
  if (!m[3]) return null;
  // Distended Mindbender: "a nonland card with mana value 3 or less and a card with mana value 4 or greater".
  const two = /^(an? (?:.+? )?card(?: with [^,]+?)?) and (an? (?:.+? )?card(?: with .+)?)$/.exec(m[2]!);
  const kinds = (two ? [two[1]!, two[2]!] : [m[2]!]).map((w) => (w === 'a card other than a basic land card' ? { notSupertypes: ['Basic'] } : /^an? /.test(w) ? cards(w.replace(/^an? /, ''), b) : null));
  if (kinds.some((k) => !k)) return null;
  if (two) return { node: { each: kinds, ...optional }, from };
  const filter = kinds[0]!;
  // Agonizing Remorse: "a nonland card from it or a card from their graveyard".
  if (m[4]) return { node: { amount: 1, ...optional }, from: either(of(inZone('hand', x.them, filter)), of(inZone('graveyard', x.them))) };
  return { node: { filter, amount: 1, ...optional }, from };
}

const THEIR = '(?:[Tt]hat player|[Tt]he player|[Tt]hey)';
const IT = '(?:that card|it|them|those cards|the chosen cards?)';
/** What becomes of the chosen: the effects, and how many of the sentences that took. */
function fate(rest: string[], x: Shown): { then: EffectNode[]; used: number; reveal?: true } | null {
  const s = rest[0]?.replace(/^If you do, /, '');
  if (!s) return null;
  const goes = new RegExp(`^${THEIR} discards? ${IT}(?:, then (draws? a card|discards? a card at random))?$`).exec(s);
  const discard = node('discard', { who: x.them, what: CREATED });
  if (goes) {
    const more = !goes[1] ? [] : [/^draw/.test(goes[1]) ? node('draw', { amount: 1, who: x.them }) : node('discard', { amount: 1, who: x.them, random: true })];
    return { then: [discard, ...more], used: 1 };
  }
  if (new RegExp(`^${THEIR} reveals the chosen card, puts it on the bottom of their library, then draws a card$`).test(s)) {
    return { reveal: true, then: [move(CREATED, 'library', { position: 'bottom' }), node('draw', { amount: 1, who: x.them })], used: 1 };
  }
  if (new RegExp(`^${THEIR} puts? the chosen card on the bottom of their library$`).test(s)) return { then: [move(CREATED, 'library', { position: 'bottom' })], used: 1 };
  // Lobotomy; Shimian Specter (CR 701.23).
  if (/^Search that player's graveyard, hand, and library for all cards with the same name as (?:the chosen|that) card and exile them$/.test(s) && /^Then that player shuffles$/.test(rest[1] ?? '')) {
    return { then: [node('extirpate', { who: x.them, amount: 'all', nameFrom: CREATED })], used: 2 };
  }
  if (new RegExp(`^[Ee]xile ${IT}$`).test(s)) {
    const cast = /^You may cast that card for as long as it remains exiled, and (?:you may spend mana as though it were mana of any (color)|mana of any (type) can be spent) to cast (?:that spell|it)$/.exec(rest[1] ?? '');
    const may = cast ? [node('grant_play', { what: MOVED, mode: 'cast', until: 'exiled', anyColor: cast[2] ? 'type' : true })] : [];
    return { then: [move(CREATED, 'exile'), ...may], used: cast ? 2 : 1 };
  }
  return null;
}

/** "a card with the chosen name is revealed this way", as their hand is what was revealed. */
const revealed = (them: Ref, filter: ObjectFilter): ConditionNode => ({ type: 'amount', amount: { kind: 'cards', zone: 'hand', who: 'each', player: them, filter }, op: 'ge', n: 1 }) as unknown as ConditionNode;
/** "Choose a card name" said of the rest: "that name", "that type" are the chosen ones. */
const saidOf = (s: string): string =>
  s
    .replace(/\b(cards?|spells?) with that name\b/g, '$1 with the chosen name')
    .replace(/\ball of them with that name\b/g, 'all of them with the chosen name')
    // Lammastide Weave: the milled card's.
    .replace(/(was milled this way, [^.]*? equal to) its mana value\b/g, '$1 the total mana value of the milled cards')
    .replace(/(?: of their choice)? of that type\b/g, ' of the chosen type')
    .replace(/\b(cards?) of that color\b/g, '$1 of the chosen color');

export const HANDS: Reader[] = [
  // Leshrac's Sigil; Darigaaz, the Igniter: what is paid for is all of the rest.
  [
    /^You may pay ((?:\{[^}]+\})+)\. If you do, ((?:look at that player's hand|choose a color, then that player reveals their hand) .+)$/s,
    (m, b) => {
      const rest = effectsOf(cap(m[2]!), b);
      return rest?.length ? [node('may_pay', { cost: m[1], effects: rest })] : null;
    },
  ],
  [
    /^Choose a color, then (that player reveals their hand .+)$/s,
    (m, b) => {
      const rest = effectsOf(saidOf(cap(m[1]!)), b);
      return rest?.length ? [node('choose_value', { choice: 'color' }), ...rest] : null;
    },
  ],
  // World Queller.
  [
    /^You may (choose a card type)\. If you do, (.+)$/s,
    (m, b) => {
      const rest = effectsOf(`${cap(m[1]!)}. ${cap(m[2]!)}`, b);
      return rest?.length ? [node('may', { effects: rest })] : null;
    },
  ],
  // Cursed Scroll; Magus of the Scroll; Dementia Sliver: one at random, and what follows if it's the one named.
  [
    /^(?:Reveal a card at random from your hand|(Target opponent) reveals a card at random from their hand)\. If that card has the chosen name, (.+)$/s,
    (m, b) => {
      const them = m[1] ? parsePlayerRef(m[1].toLowerCase(), b) : ({ ref: 'you' } as Ref);
      const then = !them ? null : /^that player discards it\.$/.test(m[2]!) ? [node('discard', { who: them, what: CREATED })] : effectsOf(cap(m[2]!), b);
      return then?.length ? [choose(inZone('hand', them!), { amount: 1, random: true, reveal: true, then: [node('if', { cond: { type: 'is', of: CREATED, filter: { chosenName: true } }, effects: then })] })] : null;
    },
  ],
  // Nebuchadnezzar.
  [
    /^(Target opponent) reveals X cards at random from their hand\. Then that player discards all cards with the chosen name revealed this way\.$/,
    (m, b) => {
      const them = parsePlayerRef(m[1]!.toLowerCase(), b);
      return them && [choose(inZone('hand', them), { amount: 'X', random: true, reveal: true, then: [node('discard', { who: them, what: CREATED, filter: { chosenName: true } })] })];
    },
  ],
  // Brain Pry.
  [
    /^(Target player reveals their hand)\. That player discards a card with the chosen name\. If they can't, (.+)$/,
    (m, b) => {
      const x = shown(m[1]!, b);
      const no = x && effectsOf(cap(m[2]!), b);
      return no && [...x.effects, node('if', { cond: revealed(x.them, { chosenName: true }), effects: [node('discard', { who: x.them, amount: 1, filter: { chosenName: true } })], else: no })];
    },
  ],
  // Isperia the Inscrutable.
  [
    /^(That player reveals their hand)\. If a card with the chosen name is revealed this way, (.+)$/s,
    (m, b) => {
      const x = shown(m[1]!, b);
      const then = x && effectsOf(cap(m[2]!), b);
      return then?.length ? [...x!.effects, node('if', { cond: revealed(x!.them, { chosenName: true }), effects: then })] : null;
    },
  ],
  // Thought Hemorrhage: what is done with the hand, and then the search for that name everywhere (CR 701.23).
  [
    /^(Target player reveals their hand\. [^.]+? revealed this way\.) Search that player's graveyard, hand, and library for all cards with the chosen name and exile them\. Then that player shuffles\.$/,
    (m, b) => {
      const first = effectsOf(m[1]!, b);
      return first?.length && b.targets.length === 1 ? [...first, node('extirpate', { who: { ref: 'target', index: 0 }, amount: 'all', nameFilter: { chosenName: true } })] : null;
    },
  ],
  // Tunnel Vision.
  [
    /^(Target player reveals cards from the top of their library until) a card with the chosen name is revealed\. If it is, that player puts the rest of the revealed cards into their graveyard and puts the card with the chosen name on top of their library\. Otherwise, the player shuffles\.$/,
    (m, b) => {
      const until = effectsOf(`${m[1]} they reveal a card with the chosen name.`, b);
      const them = { ref: 'target', index: 0 } as Ref;
      return until?.length === 1 && b.targets.length === 1
        ? [...until, node('if', { cond: { type: 'is', of: CREATED, filter: {} }, effects: [move(OTHERS, 'graveyard'), move(CREATED, 'library', { position: 'top' })], else: [node('shuffle', { who: them })] })]
        : null;
    },
  ],
  // Wood Sage; Desperate Research.
  [
    /^Reveal the top (\w+) cards of your library and put all of them with the chosen name into your hand\. (Put the rest into your graveyard|Exile the rest)\.$/,
    (m) => {
      const named = { ref: 'among', of: REVEALED, filter: { chosenName: true } } as unknown as Ref;
      const n = num(m[1]!);
      return typeof n === 'number' ? [node('look_at_top', { amount: n, who: { ref: 'you' }, reveal: true }), move(named, 'hand'), move(REVEALED, /^Exile/.test(m[2]!) ? 'exile' : 'graveyard')] : null;
    },
  ],
  // Hypnox.
  [
    /^Exile all cards from (target opponent)'s hand\.$/,
    (m, b) => {
      const them = parsePlayerRef(m[1]!, b);
      return them && [move(inZone('hand', them), 'exile')];
    },
  ],
  // Mindleech Mass; Zara, Renegade Recruiter.
  [
    /^You may (look at that player's hand)\. If you do, you may cast a spell from among those cards without paying its mana cost\.$/,
    (m, b) => {
      const x = shown(cap(m[1]!), b);
      return x && [node('may', { effects: [...x.effects, node('cast_among_free', { what: x.from, amount: 1 })] })];
    },
  ],
  [
    /^Look at defending player's hand\. You may put (an? .+? card) from it onto the battlefield under your control tapped and attacking that player or a planeswalker they control\. (Return that creature to its owner's hand at the beginning of the next end step\.)$/,
    (m, b) => {
      const them = parsePlayerRef('defending player', b);
      const filter = cards(m[1]!.replace(/^an? /, ''), b);
      if (!them || !filter) return null;
      const c = b.clone();
      c.it = c.card = MOVED;
      c.named = { ...c.named, 'that creature': MOVED };
      const later = effectsOf(m[2]!, c);
      const from = inZone('hand', them);
      return later && [node('look_at_hand', { who: them }), choose(from, { filter, amount: 1, optional: true, then: [move(CREATED, 'battlefield', { under: 'you', tapped: true, attacking: 'that_player', orPlaneswalker: true }), ...later] })];
    },
  ],
  // Thought-Stalker Warlock.
  [
    /^Choose (target opponent)\. If they lost life this turn, they reveal their hand, you choose (an? .+? card) from it, and they discard that card\. Otherwise, they discard a card\.$/,
    (m, b) => {
      const them = parsePlayerRef(m[1]!, b);
      const filter = cards(m[2]!.replace(/^an? /, ''), b);
      return them && filter
        ? [
            node('if', {
              cond: { type: 'amount', amount: { kind: 'life_this_turn', stat: 'lost', player: them }, op: 'ge', n: 1 },
              effects: [node('look_at_hand', { who: them, reveal: true }), choose(inZone('hand', them), { filter, amount: 1, then: [node('discard', { who: them, what: CREATED })] })],
              else: [node('discard', { who: them, amount: 1 })],
            }),
          ]
        : null;
    },
  ],
  // Medomai's Prophecy.
  [
    /^When you cast a spell with the chosen name for the first time this turn, (.+)$/s,
    (m, b) => {
      const effects = effectsOf(cap(m[1]!), b);
      return effects?.length ? [node('turn_trigger', { until: 'eot', once: true, ability: { kind: 'triggered', text: m[0]!, trigger: { type: 'cast', who: 'you', filter: { chosenName: true } }, effects } })] : null;
    },
  ],
  [/^Look at the top card of each player's library\.$/, () => [node('look_at_top', { amount: 1, who: { ref: 'players', who: 'each' } })]],
  // Vendilion Clique; Blackmail; Agonizing Remorse; Covetous Urge; Distended Mindbender; Psychotic Episode.
  [
    /^(?:Target (?:player|opponent) reveals .+|Look at target player's hand\. .+|That player reveals their hand\. You choose .+)\.$/s,
    (m, b) => {
      const c = b.clone();
      const all_ = m[0]!.slice(0, -1).split('. ');
      const first = / reveals .+? and you choose /.test(all_[0]!) ? all_.shift()!.split(/ and (?=you choose )/) : [all_.shift()!];
      const list = [...first, ...all_].flatMap((s) => s.split(/ and (?=exile it$)|, then (?=you choose )/));
      const x = shown(list.shift()!, c);
      const which = x && list.length ? chosen(list.shift()!, x, c) : null;
      const end = which && fate(list, x!);
      if (!end) return null;
      // What is left is said of nothing here.
      const rest = list.slice(end.used).join('. ');
      if (/^(?:Otherwise|If )/.test(rest)) return null;
      const more = rest ? effectsOf(`${rest}.`, c) : [];
      if (!more) return null;
      b.adopt(c);
      return [...x!.effects, choose(which!.from, { ...which!.node, ...(end.reveal ? { reveal: true } : {}), then: end.then }), ...more];
    },
  ],
  // Addle: "Choose a color. Target player reveals their hand and you choose a card of that color from it. …"
  [
    /^Choose a color\. (Target player reveals their hand) and you choose a card of that color from it\. That player discards that card\.$/,
    (m, b) => {
      const x = shown(m[1]!, b);
      return x && [node('choose_value', { choice: 'color' }), ...x.effects, choose(x.from, { filter: { chosenColor: true }, amount: 1, then: [node('discard', { who: x.them, what: CREATED })] })];
    },
  ],
  // Cabal Therapy; Predict; Tamiyo, Collector of Tales; Vigean Intuition: a name or a type is chosen, and the rest is about cards that have it.
  [
    /^Choose (.+? (?:card name(?: other than a basic land card name)?|(?:card|permanent) type(?: other than [a-z ]+?)?))(?:\. |, then )(.+)$/s,
    (m, b) => {
      const name = nameChosen(m[1]!);
      const type = name ? null : typeChosen(m[1]!);
      if (!name && !type) return null;
      const rest = effectsOf(saidOf(cap(m[2]!)), b);
      return rest?.length && /"chosen(?:Name|Type)":true/.test(JSON.stringify([rest, b.targets])) ? [node('choose_value', name ? { choice: 'card_name', ...name } : { choice: 'card_type', ...type }), ...rest] : null;
    },
  ],
  [
    /^(Target (?:player|opponent) reveals their hand) and discards all cards with (?:the chosen name|(that spell's mana value))\.$/,
    (m, b) => {
      const x = shown(m[1]!, b);
      const filter = m[2] ? { manaValue: { op: 'eq', n: { kind: 'stat', stat: 'mana_value', of: { ref: 'trigger_object' } } as AmountExpr } } : { chosenName: true };
      return x && [...x.effects, node('discard', { who: x.them, all: true, amount: 0, filter })];
    },
  ],
  // Fertile Imagination; Blood Oath; Darigaaz, the Igniter: "… for each card of the chosen type revealed this way."
  [
    /^((?:Target (?:player|opponent)|That player) reveals their hand)(?:\. | and )([^.]+?) (?:for each|equal to the number of) cards? (of the chosen (?:type|color)|of that color|with the chosen name) revealed this way\.$/,
    (m, b) => {
      const x = shown(m[1]!, b);
      const c = x && b.clone();
      if (!x || !c) return null;
      c.player = x.them;
      const filter = /name/.test(m[3]!) ? { chosenName: true } : /color/.test(m[3]!) ? { chosenColor: true } : { chosenType: true };
      const each: AmountExpr = { kind: 'cards', zone: 'hand', who: 'each', player: x.them, filter } as AmountExpr;
      const does = effectsOf(`${cap(m[2]!.replace(/deals damage to the player$/, 'deals 1 damage to that player'))}.`, c);
      const one = does?.length === 1 ? does[0]! : null;
      if (!one || typeof one.amount !== 'number' && one.amount !== undefined) return null;
      b.adopt(c);
      return [...x.effects, { ...one, amount: { ...each, times: (one.amount as number | undefined) ?? 1 } } as EffectNode];
    },
  ],
  // Skullcap Snail's kin: "Target opponent reveals their hand. …" with nothing chosen is read elsewhere.
  // Dreams of Steel and Oil: one from the hand, then one from the graveyard.
  [
    /^(Target opponent reveals their hand)\. You choose an? (.+? card) from it, then choose an? (.+? card) from their graveyard\. Exile the chosen cards\.$/,
    (m, b) => {
      const x = shown(m[1]!, b);
      const [one, two] = [cards(m[2]!, b), cards(m[3]!, b)];
      return x && one && two && [...x.effects, choose(x.from, { filter: one, amount: 1, mark: true }), choose(inZone('graveyard', x.them), { filter: two, amount: 1, mark: true }), move({ ref: 'picked' }, 'exile')];
    },
  ],
];

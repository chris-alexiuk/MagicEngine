import type { AbilityNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { Binder, type GrammarEnv } from './binder.js';
import { parseFilter, parseKeywordList, parseObjectRef, parsePlayerRef } from './nouns.js';
import { cards, CHOSEN, effectsOf, MOVED, type Reader } from './whole.js';
import { parseAmount } from './words.js';

/**
 * Face-down permanents (CR 708): turning them face up or down by an effect, and looking at them; cards exiled face down (CR 406.3). And which player or planeswalker an attacking creature
 * is attacking, chosen again (CR 508.7).
 */
const up = (what: Ref, more: object = {}): EffectNode => ({ type: 'turn_face_up', what, ...more }) as EffectNode;
const look = (what: Ref, more: object = {}): EffectNode => ({ type: 'look_face_down', what, ...more }) as EffectNode;
const reselect = (what: Ref, more: object = {}): EffectNode => ({ type: 'reselect_attack', what, ...more }) as EffectNode;
const may = (yes: unknown, effects: EffectNode[]): EffectNode[] => (yes ? [{ type: 'may', effects } as EffectNode] : effects);
/** "target face-down creature", "that creature", "it". */
const one = (words: string, b: Binder): Ref | null => {
  const r = parseObjectRef(words, b);
  return r && !r.plural ? r.ref : null;
};
/** "a creature you control": one of those that are face down. */
const chosen = (words: string, b: Binder): ObjectFilter | null => {
  const pf = parseFilter(words, b);
  return pf && !pf.plural && !pf.filter.zone ? { ...pf.filter, faceDown: true } : null;
};

/** Every effect among these, at any depth. */
function* deep(x: unknown): Generator<EffectNode> {
  if (Array.isArray(x)) for (const y of x) yield* deep(y);
  else if (x && typeof x === 'object') {
    if ('type' in x) yield x as EffectNode;
    for (const y of Object.values(x)) yield* deep(y);
  }
}
/** "2/2 Cyberman artifact creatures", "a Forest land": all a face-down permanent is (CR 708.2). */
const lookOf = (words: string, b: Binder): object | null => {
  const m = /^(?:an? )?(?:(\d+)\/(\d+) )?(.+)$/.exec(words)!;
  const pf = parseFilter(m[3]!, b);
  const { types, allTypes, subtypes, ...rest } = pf?.filter ?? ({} as ObjectFilter);
  return types && !Object.keys(rest).length ? { ...(m[1] ? { power: Number(m[1]), toughness: Number(m[2]) } : {}), types: [...(allTypes ?? []), ...types], ...(subtypes ? { subtypes } : {}) } : null;
};
/** "a 2/2 artifact creature with flying", "a 1/6 Wall artifact creature with defender in addition to its other types", "5/1". */
const formOf = (words: string, b: Binder): object | null => {
  const m = /^(?:a )?(\d+)\/(\d+)(?: ([A-Z]\w+))?(?: (artifact))?(?: creature)?(?: with (\w+))?( in addition to its other types)?$/.exec(words);
  const keywords = m?.[5] ? parseKeywordList(m[5], b, 'printed') : [];
  if (!m || !keywords || (m[3] && !m[6])) return null;
  return { power: Number(m[1]), toughness: Number(m[2]), ...(m[3] ? { addSubtypes: [m[3]] } : {}), ...(keywords.length ? { keywords } : {}) };
};
/** What is said of the cards the effect before exiled: only those who looked at them may still (CR 406.3). */
const looks = (before: readonly EffectNode[]): boolean => before.some((e) => ['look_at_top', 'look_at_hand'].includes(e.type));

export const FACE_DOWN: Reader[] = [
  // Cyber Conversion, Illithid Harvester, Cybership, Yedora: "It's a Forest land."
  [
    /^([^"]* face down\b[^"]*)\. (?:It's|They're) ([^.]+)\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const look = first && lookOf(m[2]!, b);
      const down = [...deep(first)].filter((e) => e.type === 'turn_face_down' || (e.faceDown && e.to === 'battlefield'));
      if (!look || down.length !== 1) return null;
      down[0]![down[0]!.type === 'move' ? 'faceDown' : 'look'] = look;
      return first;
    },
  ],
  // Yarus.
  [
    /^([^".]+ onto the battlefield face down[^".]*|[^".]+ to the battlefield face down[^".]*), then turn it face up\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      if (first?.length !== 1) return null;
      const back = [up(MOVED)];
      return first[0]!.type === 'if' ? [{ ...first[0]!, effects: [...(first[0]!.effects as EffectNode[]), ...back] }] : [...first, ...back];
    },
  ],
  // Deathmist Raptor.
  [
    /^(You may r|R)eturn (~|this card) from your graveyard to the battlefield face up or face down\.$/,
    (m, b) => {
      b.selfZone = 'graveyard';
      const back = (more: object = {}): EffectNode[] => [{ type: 'move', what: { ref: 'self' }, to: 'battlefield', ...more } as EffectNode];
      return may(m[1] !== 'R', [{ type: 'choose_one', labels: ['face up', 'face down'], options: [back(), back({ faceDown: true })] } as EffectNode]);
    },
  ],
  // Suppress, Memory Jar, Induced Amnesia; a hand exiled, seen by nobody (CR 406.3).
  [
    /^(.+?) exiles all cards from their hand( face down)?(?:(?:, then| and) draws (that many|\w+) cards)?\.$/,
    (m, b) => {
      const who = parsePlayerRef(m[1]!, b);
      const n = m[3] === 'that many' ? null : m[3] ? parseAmount(m[3]) : 0;
      if (!who || (n !== null && typeof n !== 'number')) return null;
      const each = who.ref !== 'players';
      const those = each ? { zone: 'hand', ownedBy: who } : m[1] === 'Each player' ? { zone: 'hand' } : null;
      if (!those) return null;
      const amount = n ?? { kind: 'moved_this_way', how: 'exile', ...(each ? {} : { ownedBy: { ref: 'each_player' } }) };
      return [{ type: 'move', what: { ref: 'all', filter: those }, to: 'exile', ...(m[2] ? { faceDown: 'nobody' } : {}) } as unknown as EffectNode, ...(n === 0 ? [] : [{ type: 'draw', amount, who } as EffectNode])];
    },
  ],
  // Memory Jar, Magus of the Jar.
  [
    /^Each player discards their hand and returns to their hand each card they exiled this way\.$/,
    () => [{ type: 'discard', all: true, amount: 0, who: { ref: 'players', who: 'each' } } as EffectNode, { type: 'move', what: MOVED, to: 'hand' } as EffectNode],
  ],
  // Suppress.
  [
    /^(.+ face down\.) At the beginning of the end step of that player's next turn, that player returns those cards to their hand\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const who = first?.length === 1 && ((first[0]!.what as { filter?: { ownedBy?: Ref } } | undefined)?.filter?.ownedBy ?? null);
      return who ? [...first, { type: 'delayed', step: 'end', whose: who, until: 'next_turn', effects: [{ type: 'move', what: MOVED, to: 'hand' }] } as unknown as EffectNode] : null;
    },
  ],
  // Vulcan Mind-Meld.
  [
    /^(.+ face down\.) For each card exiled this way, the player who exiled it may play it for as long as it remains exiled, and mana of any type can be spent to cast them\.$/,
    (m, b) => {
      const both = effectsOf(m[1], b);
      if (!both?.length || both.some((e) => e.type !== 'exile_top')) return null;
      return both.map((e) => ({ ...e, play: { mode: 'play', until: 'exiled', anyColor: 'type' } }) as EffectNode);
    },
  ],
  // Doomsday Excruciator.
  [
    /^(You exile|Exile|Each player exiles|Each opponent exiles) all but the bottom (?:card|(\w+) cards) of (?:their|your) library( face down)?\.$/,
    (m) => {
      const n = m[2] ? parseAmount(m[2]) : 1;
      const who = /^Each/.test(m[1]!) ? { ref: 'players', who: / player /.test(m[1]!) ? 'each' : 'opponents' } : { ref: 'you' };
      return typeof n === 'number' ? [{ type: 'exile_top', who, amount: { kind: 'cards', zone: 'library', who: 'each', player: who.ref === 'you' ? who : { ref: 'each_player' }, plus: -n }, ...(m[3] ? { faceDown: true } : {}) } as unknown as EffectNode] : null;
    },
  ],
  // Cybership: nobody sees the cards first.
  [
    /^Put the top (?:card|(\w+) cards) of (.+?)'s library onto the battlefield( face down) under your control\.$/,
    (m, b) => {
      const who = parsePlayerRef(m[2]!, b);
      const amount = m[1] ? parseAmount(m[1]) : 1;
      return who && typeof amount === 'number' ? [{ type: 'look_at_top', amount, who, quiet: true } as EffectNode, { type: 'move', what: { ref: 'looked_at' }, to: 'battlefield', under: 'you', faceDown: true } as EffectNode] : null;
    },
  ],
  // Arvinox.
  [
    /^Exile the bottom card of (your|.+?(?:'s|')) library( face down)?\.$/,
    (m, b) => {
      const who = m[1] === 'your' ? ({ ref: 'you' } as Ref) : parsePlayerRef(m[1]!.replace(/'s?$/, ''), b);
      return who && [{ type: 'exile_top', amount: 1, who, bottom: true, ...(m[2] ? { faceDown: true } : {}) } as unknown as EffectNode];
    },
  ],
  // Aquamorph Entity, Primal Clay: what it is, and what a copy of it would be (CR 707.2).
  [
    /^(?:It|~) becomes your choice of (.+)\.$/,
    (m, b) => {
      const all = m[1]!.split(/, or | or |, /);
      const forms = all.map((s) => formOf(s, b));
      const self = { ref: 'self' };
      if (b.it?.ref !== 'self' || forms.length < 2 || forms.some((f) => !f)) return null;
      return [{ type: 'choose_one', labels: all, options: forms.map((except) => [{ type: 'become_copy', what: self, of: self, except }]) } as unknown as EffectNode];
    },
  ],
  // Backslide, Wall of Deceit, Ixidron.
  [
    /^(You may t|T)urn ([^.]+?) face down\.$/,
    (m, b) => {
      const what = parseObjectRef(m[2]!, b);
      const pf = what ? null : parseFilter(m[2]!.replace(/^all /, ''), b);
      const those = what?.ref ?? (pf?.plural && !pf.filter.zone && /^all /.test(m[2]!) ? ({ ref: 'all', filter: pf.filter } as Ref) : null);
      return those && may(m[1] !== 'T', [{ type: 'turn_face_down', what: those } as EffectNode]);
    },
  ],
  // Lobelia, Extract Power; Gonti: "its controller looks at the top card of that opponent's library and exiles it face down."
  [
    /^(?:(.+?) looks|(?:You l|L)ook) at the top (?:card|(\w+) cards) of (your|their|.+?(?:'s|')) librar(?:y|ies)(?:,| and|, then| then) exiles? (?:it|them|those cards|that card) face down\.(?: They may play (?:that card|it|those cards) for as long as (?:it remains|they remain) exiled(, and mana of any type can be spent to cast (?:it|them|that spell))?\.)?$/,
    (m, b) => {
      const by = m[1] ? parsePlayerRef(m[1].replace(/^I/, 'i'), b) : null;
      const who = m[3] === 'your' ? ({ ref: 'you' } as Ref) : m[3] === 'their' ? b.player : parsePlayerRef(m[3]!.replace(/'s?$/, ''), b);
      const amount = m[2] ? parseAmount(m[2]) : 1;
      // ("They" are who looked.)
      const theirs = / They may play /.test(m[0]!);
      if (!who || typeof amount !== 'number' || (m[1] ? !by : theirs)) return null;
      return [{ type: 'exile_top', amount, who, ...(by ? { by } : {}), faceDown: true, lookAt: true, ...(theirs ? { play: { mode: 'play', until: 'exiled', ...(m[4] ? { anyColor: 'type' } : {}) } } : {}) } as EffectNode];
    },
  ],
  // Vivien, Champion of the Wilds.
  [
    /^For as long as it remains exiled, you may cast it if it's an? (.+? spell)\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      return filter && b.card?.ref === 'moved_onto' ? [{ type: 'grant_play', what: MOVED, mode: 'cast', until: 'exiled', filter } as EffectNode] : null;
    },
  ],
  // The Foretold Soldier, Ethereal Valkyrie (CR 702.143e).
  [
    /^It becomes foretold\.(?: Its foretell cost is its mana cost reduced by \{(\d+)\}\.)?$/,
    (m, b) => (b.card?.ref === 'moved_onto' ? [{ type: 'become_foretold', what: MOVED, ...(m[1] ? { keywords: [{ id: 'foretell', costIsManaCost: true, costLess: Number(m[1]) }] } : {}) } as EffectNode] : null),
  ],
  // Ugin's Mastery, Zimone, Bustle: "You may turn a face-down creature you control face up."
  [
    /^(You may t|T)urn (an? [^.]+?) face up\.$/,
    (m, b) => {
      const filter = chosen(m[2]!, b);
      return filter && may(m[1] !== 'T', [{ type: 'choose_object', filter }, up(CHOSEN)]);
    },
  ],
  // Ixidor, Break Open, Skirk Alarmist; Showstopping Surprise: "Turn it face up if it's face down."
  [
    /^(You may t|T)urn (target [^.]+?|it|that (?:creature|permanent)) face up(?: if it's face down)?\.$/,
    (m, b) => {
      const what = one(m[2]!, b);
      if (what) b.it = { ...what };
      return what && may(m[1] !== 'T', [up(what)]);
    },
  ],
  // Staff Room: "Turn that creature face up or put a +1/+1 counter on it."
  [
    /^Turn (that creature|it) face up or ([^.]+)\.$/,
    (m, b) => {
      const what = one(m[1]!, b);
      const other = what && effectsOf(`${m[2]}.`, b);
      return other?.length ? [{ type: 'choose_one', labels: ['turn it face up', m[2]!], options: [[up(what!)], other] }] : null;
    },
  ],
  // Hauntwoods Shrieker (CR 701.20a: revealed to everyone).
  [
    /^Reveal (target face-down (?:permanent|creature)[^.]*)\. If it's an? (creature|permanent) card, you may turn it face up\.$/,
    (m, b) => {
      const what = one(m[1]!, b);
      return what && [look(what, { reveal: true }), ...may(true, [up(what, m[2] === 'creature' ? { filter: { types: ['Creature'] } } : {})])];
    },
  ],
  // Aven Soulgazer, Smoke Teller.
  [
    /^Look at (target face-down [^.]+)\.$/,
    (m, b) => {
      const what = one(m[1]!, b);
      return what && [look(what)];
    },
  ],
  // Revealing Wind.
  [
    /^(?:You may l|L)ook at (?:each|all|any) (face-down [^.]+?)( that's attacking or blocking)?\.$/,
    (m, b) => {
      const pf = parseFilter(m[1]!, b);
      return pf && !pf.filter.zone ? [look({ ref: 'all', filter: { ...pf.filter, ...(m[2] ? { combat: 'attacking_or_blocking' } : {}) } } as Ref)] : null;
    },
  ],
  // Lumbering Laundry.
  [
    /^Until end of turn, you may look at (face-down [^.]+?) any time\.$/,
    (m, b) => {
      const pf = parseFilter(m[1]!, b);
      return pf?.plural ? [{ type: 'player_effect', who: { ref: 'you' }, rule: 'look_face_down', filter: pf.filter, until: 'eot' } as unknown as EffectNode] : null;
    },
  ],
  // Portal Mage, Misleading Signpost, Windshaper Planetar.
  [
    /^(You may r|R)eselect which player(?: or (?:permanent|planeswalker))? (target attacking creature|that creature|this creature|it|~) is attacking\.$/,
    (m, b) => {
      const what = one(m[2]!, b);
      return what && may(m[1] !== 'R', [reselect(what, / or /.test(m[0]!) ? {} : { playersOnly: true })]);
    },
  ],
  // Tuvok.
  [
    /^Choose (up to \w+ target [^.]+?creatures)\. For each of them, you may reselect which player or permanent that creature is attacking\.$/,
    (m, b) => {
      const all = parseObjectRef(m[1]!, b);
      return all && [{ type: 'for_each', objects: all.ref, effects: may(true, [reselect({ ref: 'affected' })]) } as unknown as EffectNode];
    },
  ],
  // Whatever else is exiled or put onto the battlefield face down is that, and face down: Ashcloud Phoenix, Bottled Cloister, Suppress.
  [
    /^(?=[^.]*\b(?:[Ee]xiles? |onto the battlefield |to the battlefield )[^.]*?face down\b)([^.]+?) face down\b([^.]*\.)$/,
    (m, b) => {
      const before = b.cards?.ref === 'looked_at';
      const effects = effectsOf(m[1]! + m[2]!, b);
      // (From a hand: what is chosen there, and exiled.)
      for (const e of [...deep(effects)].filter((x) => x.type === 'choose_from_hand' && x.then === 'exile' && Object.keys(x).every((k) => ['type', 'who', 'filter', 'amount', 'then'].includes(k)))) {
        const from = { ref: 'all', filter: { ...(e.filter as ObjectFilter), zone: 'hand', ownedBy: e.who } };
        const { amount } = e;
        for (const key of Object.keys(e)) delete e[key];
        Object.assign(e, { type: 'choose_among', from, amount, then: [{ type: 'move', what: { ref: 'created' }, to: 'exile' }] });
      }
      const put = [...deep(effects)].filter((e) => (e.type === 'move' || e.type === 'exile_top' || e.type === 'search') && (e.to === 'exile' || e.to === 'battlefield' || e.type === 'exile_top') && !e.faceDown);
      if (put.length !== 1) return null;
      put[0]!.faceDown = put[0]!.to === 'battlefield' || put[0]!.type !== 'move' || before || looks(effects!) ? true : 'nobody';
      return effects;
    },
  ],
];

/** Found Footage, Keeper of the Lens; Lens of Clarity, which says two things in one line. */
export function faceDownLine(text: string, env: GrammarEnv): AbilityNode[] | null {
  const m = /^You may look at (the top card of your library and at )?(face-down [^.]+?) any time\.$/.exec(text);
  const pf = m && parseFilter(m[2]!, new Binder(env));
  if (!pf?.plural || pf.filter.zone) return null;
  const rule = (x: object) => ({ kind: 'static', text: '', effect: { type: 'player_rule', who: 'you', ...x } }) as unknown as AbilityNode;
  return [...(m![1] ? [rule({ rule: 'look_at_top' })] : []), rule({ rule: 'look_face_down', filter: pf.filter })];
}

import type { AmountExpr, ConditionNode, ObjectFilter, Ref } from '@mtg/schema';
import { movedThisWay, parseCount } from './amounts.js';
import type { Binder } from './binder.js';
import { keywordIds, parseFilter, parseObjectRef, parsePlayerRef } from './nouns.js';
import { parseAmount } from './words.js';

/**
 * What an "if", "unless" or "as long as" asks, put together from who and what: "[that player] [has 5 or less life]", "[this creature]
 * [attacked or blocked this turn]", "[a creature] [an opponent controls] [was dealt excess damage this turn]". Asked where no reader of
 * the whole phrase (conditions.ts) knows it.
 *
 *  - Another player: the question is put to them in the second person ("that player controls a Plains" is "you control a Plains", asked of
 *    that player; schema `as_player`).
 *  - A thing: what is said of it is a filter it fits (`is`), read as "a permanent that …" is wherever that says it.
 *  - What happened this turn: the engine's history (`damaged`, `came_from`, `happened`, `entered_this_turn`).
 */
type Parse = (text: string, b: Binder) => ConditionNode | null;
/** (`around`: the text's own antecedents, where `b.it` is the thing asked about.) */
type Reader = [RegExp, (m: RegExpExecArray, b: Binder, parse: Parse, around: Binder) => ConditionNode | null];

const SELF: Ref = { ref: 'self' };
const YOU: Ref = { ref: 'you' };
const node = (type: string, more: object = {}): ConditionNode => ({ type, ...more }) as ConditionNode;
const not = (cond: ConditionNode | null): ConditionNode | null => (cond ? node('not', { cond }) : null);
const or = (...any: ConditionNode[]): ConditionNode => node('or', { any });
const and = (...all: ConditionNode[]): ConditionNode => node('and', { all });
const is = (of: Ref, filter: object, more: object = {}): ConditionNode => node('is', { of, filter, ...more });
const asPlayer = (who: Ref, cond: ConditionNode | null, more: object = {}): ConditionNode | null => (cond ? node('as_player', { who, cond, ...more }) : null);
const num = (w: string): number | null => {
  const n = parseAmount(w.toLowerCase());
  return typeof n === 'number' ? n : null;
};
const amount = (a: AmountExpr, op: string, n: number | AmountExpr): ConditionNode => node('amount', { amount: a, op, n });
/** "a Plains", "two or more creatures", "no Swamps": how many, of what. */
function howMany(words: string): { min?: number; max?: number; noun: string } | null {
  const m = /^(an?|another|one or more|at least one|no|(\w+) or (more|fewer|less)|exactly (\w+)) (.+)$/i.exec(words);
  if (!m) return null;
  const n = m[2] ?? m[4] ? num((m[2] ?? m[4])!) : 1;
  if (n === null) return null;
  const noun = /^another$/i.test(m[1]!) ? `other ${m[5]}` : m[5]!;
  if (/^no$/i.test(m[1]!)) return { max: 0, noun };
  if (m[4]) return { min: n, max: n, noun };
  return /fewer|less/.test(m[3] ?? '') ? { max: n, noun } : { min: n, noun };
}
const filterOf = (noun: string, b: Binder): ObjectFilter | null => {
  const other = /^other (.+)$/.exec(noun);
  const pf = parseFilter(other ? other[1]! : noun, b.clone());
  return pf ? { ...pf.filter, ...(other ? { other: true as const } : {}) } : null;
};

// --- another player (CR 109.5) ------------------------------------------------------------------------------------------

const PLAYERS = "that player|they|defending player|enchanted player|the chosen player|that opponent|an opponent|each opponent|a player|that creature's controller|its controller";
/** "they control two or more lands" → "you control two or more lands". */
function secondPerson(t: string): string | null {
  if (/\b(?:you|your|you're|you've)\b/.test(t)) return null;
  const verbs: [RegExp, string][] = [
    [/^(?:has|have) (?=an?|no|\w+ or|fewer|more)/, 'you have '],
    [/^controls? /, 'you control '],
    [/^(?:is|are) /, "you're "],
    [/^(?:was|were) /, 'you were '],
    [/^(?:attacked|cast|drew|lost|gained|had|sacrificed|discarded|played|descended) /, 'you $& '],
    [/^(?:has|have)n't /, "you haven't "],
    [/^doesn't |^don't /, "you don't "],
    [/^didn't /, "you didn't "],
  ];
  const v = verbs.find(([re]) => re.test(t));
  if (!v) return null;
  const said = v[1].includes('$&') ? `you ${t}` : t.replace(v[0], v[1]);
  return said.replace(/\btheir\b/g, 'your').replace(/\bthey control\b/g, 'you control');
}
function otherPlayer(t: string, b: Binder, parse: Parse): ConditionNode | null {
  const m = new RegExp(`^(${PLAYERS}) (.+)$`).exec(t);
  const said = m && secondPerson(m[2]!);
  if (!said) return null;
  const every = m![1] === 'each opponent';
  const who: Ref | null =
    m![1] === 'an opponent' || every ? { ref: 'players', who: 'opponents' } : m![1] === 'a player' ? { ref: 'players', who: 'each' } : parsePlayerRef(m![1] === 'that opponent' ? 'that player' : m![1]!, b.clone());
  if (!who || who.ref === 'you' || who.ref === 'target') return null;
  // (Of them, "you" is that player; nobody else is spoken of.)
  const c = b.clone();
  c.player = YOU;
  c.targets = [];
  const cond = parse(said, c);
  // ("no other creatures": than what it is about, not than this permanent, which isn't theirs.)
  if (!cond || c.targets.length) return null;
  const text = JSON.stringify(cond);
  if (!text.includes('"other":true')) return asPlayer(who, cond, every ? { all: true } : {});
  if (!b.it || b.it.ref === 'self' || b.it.ref === 'all') return null;
  return asPlayer(who, JSON.parse(text.replaceAll('"other":true', `"otherThan":${JSON.stringify(b.it)}`)) as ConditionNode, every ? { all: true } : {});
}

// --- a thing --------------------------------------------------------------------------------------------------------------

const THINGS =
  "~|it|he|she|they|the creature|this (?!turn|combat|ability|way)[a-z]+|that (?!player|opponent|turn|mana|much|many|damage)[a-z]+|(?:equipped|enchanted) (?:creature|permanent|land|artifact|Equipment|Vehicle)|target creature";
/** Which one it is, and whether it is spoken of as it was. */
function thing(words: string, b: Binder): Ref | null {
  if (/^(?:~|this [a-z]+)$/.test(words)) return SELF;
  if (/^(?:equipped|enchanted) /.test(words)) return { ref: 'attached' };
  // Anax: "If the creature had power 4 or greater": the one that died.
  if (words === 'the creature') return b.it?.ref === 'trigger_object' ? b.it : null;
  if (/^(?:it|he|she|they)$/.test(words)) {
    // (Where the text has aimed at something or found a card, "it" may be that: left to the readers who know.)
    if (b.it?.ref === 'self' && (b.targets.length || b.cards)) return null;
    return b.it && b.it.ref !== 'all' ? b.it : null;
  }
  // "Create a token. If that enchantment …": not the token.
  if (b.it?.ref === 'created' && !/^that (?:card|token)$/.test(words)) return null;
  const of = parseObjectRef(words, b.clone());
  return of && !of.plural && !of.targeted ? of.ref : null;
}
const PERMANENT = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'];
const WORDS: Record<string, object> = {
  historic: { historic: true },
  renowned: { renowned: true },
  suspected: { suspected: true },
  modified: { modified: true },
  legendary: { supertypes: ['Legendary'] },
  tapped: { tapped: true },
  untapped: { tapped: false },
  equipped: { equipped: true },
  enchanted: { enchanted: true },
  attacking: { combat: 'attacking' },
  blocking: { combat: 'blocking' },
  'attacking alone': { attackingAlone: true },
  goaded: { goaded: true },
  suspended: { zone: 'exile', suspended: true },
  colorless: { colorless: true },
  multicolored: { multicolored: true },
};
const DEEDS: Record<string, string> = { attacked: 'attackedThisTurn', blocked: 'blockedThisTurn', 'was blocked': 'gotBlockedThisTurn', 'been blocked': 'gotBlockedThisTurn', attack: 'attackedThisTurn', block: 'blockedThisTurn' };
/** "it was …": as it was when it left, if it has. */
const back = (of: Ref, was: boolean): object => (was && (of.ref === 'trigger_object' || of.ref === 'target') ? { was: true } : {});

/** "A creature card": what it is like, wherever it is. */
function cardsLike(words: string, b: Binder): ObjectFilter | null {
  const pf = parseFilter(`${words} in your graveyard`, b);
  if (!pf || pf.filter.controller) return null;
  const { zone: _z, owner: _o, ...filter } = pf.filter;
  return filter;
}
const OF_A_THING: Reader[] = [
  // "it's renowned", "it was historic", "this card is suspended", "it isn't tapped".
  [
    /^(?:is|are|'s|'re|was|were)( not|n't)? (.+)$/,
    (m, b) => {
      const was = /^w/.test(m[0]);
      const word = WORDS[m[2]!];
      let filter: object | null = word ?? null;
      if (!filter) {
        // "it was a creature", "that card is a Dragon card", "it's a land".
        // Wakandan Royal Guard: "that creature is another Hero".
        const another = /^another /.test(m[2]!);
        const noun = /^(?:an? |the |another )?(.+?)(?: card| spell)?$/.exec(m[2]!)![1]!;
        if (!another && !/^an? /.test(m[2]!) && !/^non/.test(m[2]!)) return null;
        const pf = parseFilter(noun, b.clone()) ?? parseFilter(`${noun} permanent`, b.clone());
        if (!pf || pf.plural || (pf.filter.zone && pf.filter.zone !== 'battlefield')) return null;
        // Galvanoth: "cast it if it's an instant or sorcery spell" is about a card just looked at, never this permanent.
        if (b.it!.ref === 'self' && / card$/.test(m[2]!)) return null;
        if (b.it!.ref === 'self' && pf.filter.types?.some((x) => /^(?:Instant|Sorcery)$/.test(x))) return null;
        // (A card is only that if it could be a permanent: CR 110.4a.)
        filter = Object.keys(pf.filter).length ? pf.filter : noun === 'permanent' ? { types: PERMANENT } : null;
        if (!filter) return null;
        if (another) filter = { ...filter, other: true };
      }
      const cond = is(b.it!, filter, back(b.it!, was));
      return m[1] ? not(cond) : cond;
    },
  ],
  // "attacked or blocked this turn", "didn't attack this turn", "was blocked this turn", "attacked this combat".
  [
    /^(attacked|blocked|was blocked)(?: or (attacked|blocked|was blocked|been blocked))?(?: this (turn|combat))$/,
    (m, b) => {
      const how = m[3] === 'combat' ? 'combat' : true;
      const [x, y] = [DEEDS[m[1]!]!, m[2] ? DEEDS[m[2]]! : null];
      const one = (k: string) => is(b.it!, { [k]: how });
      return y ? or(one(x), one(y)) : one(x);
    },
  ],
  [/^didn't (attack|block)(?: or (attack|block))? this (turn|combat)$/, (m, b) => {
    const one = (k: string) => is(b.it!, { [DEEDS[k]!]: m[3] === 'combat' ? 'combat' : true });
    return not(m[2] ? or(one(m[1]!), one(m[2])) : one(m[1]!));
  }],
  // CR 120: "was dealt excess damage this turn", "dealt damage to another creature this turn", "didn't deal combat damage to a creature".
  [/^was dealt excess damage this turn$/, (_m, b) => node('damaged', { to: b.it!, excess: true })],
  [
    /^(dealt|didn't deal|has dealt) (?:(\w+) or more )?(combat )?damage (?:to (.+?) )?this turn$/,
    (m, b, _parse, around) => {
      const n = m[2] ? num(m[2]) : null;
      if (m[2] && n === null) return null;
      const to = m[4] ? dealtTo(m[4], around) : {};
      if (!to) return null;
      const cond = node('damaged', { by: b.it!, ...to, ...(m[3] ? { combat: true } : {}), ...(n ? { min: n } : {}) });
      return m[1] === "didn't deal" ? not(cond) : cond;
    },
  ],
  // CR 400.7: "entered from your graveyard or you cast it from your graveyard", "was cast from exile".
  [
    /^entered (?:the battlefield )?from (your|a) graveyard or (?:(you cast|was cast|were cast)(?: it| them)?) from \1 graveyard$/,
    (m, b) => node('came_from', { of: b.it!, zone: 'graveyard', ...(m[1] === 'your' ? { own: true } : {}), ...(m[2] === 'you cast' ? { by: 'you' } : {}) }),
  ],
  [/^(?:entered|were cast|entered or were cast) from (your|a) graveyard$/, (m, b) => node('came_from', { of: b.it!, zone: 'graveyard', ...(m[1] === 'your' ? { own: true } : {}) })],
  [/^was cast from (your graveyard|a graveyard|exile|your hand)$/, (m, b) => node('cast_by_you', { of: b.it!, anyone: true, from: /graveyard/.test(m[1]!) ? 'graveyard' : /hand/.test(m[1]!) ? 'hand' : 'exile' })],
  // Bane's Contingency: "that spell targets a commander you control".
  [/^targets (an? .+)$/, (m, b) => {
    const filter = b.it!.ref === 'self' ? null : filterOf(m[1]!.replace(/^an? /, ''), b);
    return filter && is(b.it!, { zone: 'stack', targeting: { filter } });
  }],
  // Fblthp: "entered from your library or was cast from your library".
  [/^entered from your (library|hand) or was cast from your \1$/, (m, b) => node('came_from', { of: b.it!, zone: m[1], own: true })],
  // See the Truth: "was cast from anywhere other than your hand".
  [/^was cast from anywhere other than your hand$/, (_m, b) => and(node('cast_by_you', { of: b.it!, anyone: true }), not(node('cast_by_you', { of: b.it!, anyone: true, fromHand: true }))!)],
  [/^was kicked (twice|\w+ times)$/, (m, b) => (b.it!.ref === 'self' ? amount({ kind: 'kicks' } as AmountExpr, 'ge', m[1] === 'twice' ? 2 : (num(m[1]!.split(' ')[0]!) ?? 99)) : null)],
  // Counters: "has loyalty counters on it", "has no egg counters on it", "has two or more velocity counters on it".
  [
    /^(?:has|had) (an?|no|one or more|(\w+) or more)? ?(?:(\S+) )?counters? on (?:it|him|her|them)$/,
    (m, b) => {
      const n = m[2] ? num(m[2]) : 1;
      if (n === null) return null;
      return node('counters', { of: b.it!, ...(m[3] ? { counter: m[3] } : {}), ...(m[1] === 'no' ? { max: 0 } : { min: n }) });
    },
  ],
  // Another thing said of it: what "a creature with …" or "a permanent that …" could say.
  [
    /^(?:has|had) (.+)$/,
    (m, b) => {
      const pf = parseFilter(`permanent with ${m[1]}`, b.clone());
      return pf && !pf.filter.zone && !pf.filter.sameManaValueAs && Object.keys(pf.filter).length ? is(b.it!, pf.filter, back(b.it!, /^had/.test(m[0]))) : null;
    },
  ],
  [/^shares a (card|creature) type with the exiled card$/, (m, b) => (m[1] === 'card' ? is(b.it!, { sharesCardTypeWithExiled: true }) : null)],
  [
    /^.+$/,
    (m, b) => {
      if (/^(?:'s|is|was|were|are|had|did|do|does|would|could|can|enter|left|die)/.test(m[0])) return null;
      const pf = parseFilter(`permanent that ${m[0]}`, b.clone());
      return pf && !pf.filter.zone && Object.keys(pf.filter).length && !pf.filter.controller ? is(b.it!, pf.filter) : null;
    },
  ],
];
function dealtTo(words: string, b: Binder): object | null {
  if (words === 'an opponent') return { to: { ref: 'players', who: 'opponents' } };
  if (words === 'a player') return { to: { ref: 'players', who: 'each' } };
  if (words === 'you') return { to: YOU };
  if (words === 'that player') {
    const p = parsePlayerRef(words, b.clone());
    return p ? { to: p } : null;
  }
  const one = /^(?:it|that \w+)$/.test(words) ? thing(words, b) : null;
  if (one) return { to: one };
  const kind = /^(an?|another) (.+)$/.exec(words);
  const filter = kind && filterOf(kind[1] === 'another' ? `other ${kind[2]}` : kind[2]!, b);
  return filter && !filter.zone ? { toFilter: filter } : null;
}
function ofAThing(t: string, b: Binder, parse: Parse): ConditionNode | null {
  const m = new RegExp(`^(${THINGS})(?: (?=\\S)|(?='s |'re |isn't|wasn't))(.+)$`).exec(t.replace(/^(it|he|she|they)n't /, '$1 n\'t '));
  const of = m && thing(m[1]!, b);
  if (!of) return null;
  const c = b.clone();
  c.it = of;
  const said = m![2]!.replace(/^(is|was|were|are)n't /, '$1 not ').replace(/ not /, ' not ');
  for (const [re, read] of OF_A_THING) {
    const x = re.exec(said.replace(/^(is|was|were|are) not /, "$1n't "));
    const cond = x && read(x, c, parse, b);
    if (!cond) continue;
    // CR 113.6m: what asks whether it is in exile works there.
    if (of.ref === 'self' && /"zone":"exile"/.test(JSON.stringify(cond))) b.selfZone = 'exile';
    // Thirsting Axe: "if equipped creature didn't deal combat damage to a creature this turn, sacrifice it" — what was named last.
    if (!/^(?:it|he|she|they|that) ?/.test(m![1]!)) b.it = of;
    return cond;
  }
  return null;
}

// --- the rest ------------------------------------------------------------------------------------------------------------

/** The ability works in the graveyard (CR 113.6m). */
const inGraveyard = (b: Binder): true => {
  b.selfZone = 'graveyard';
  return true;
};
const ASKED: Reader[] = [
  // Jenson Carthalion.
  [/^that spell (?:was|is) all colors$/, (_m, _b, _parse, around) => (around.it ? is(around.it, { zone: 'stack', allColors: ['W', 'U', 'B', 'R', 'G'] }, { was: true }) : null)],
  // Jared Carthalion.
  [/^that card (?:was|is) all colors$/, (_m, b, _parse, around) => {
    const it = b.named['that card'] ?? b.card ?? around.it ?? b.it;
    return it ? is(it, { allColors: ['W', 'U', 'B', 'R', 'G'] }, { toHand: true }) : null;
  }],
  // Jason Bright, Glowing Prophet.
  [/^its power was different from its base power$/, (_m, b, _parse, around) => (around.it ?? b.it ? is((around.it ?? b.it)!, { powerNotBase: true }, { was: true }) : null)],
  // Alania, Divergent Storm: each kind counted by itself, this spell among them.
  [
    /^it's the first (instant) or the first (sorcery) or the first (\w+) spell other than ~ you've cast this turn$/,
    (m, b, _parse, around) => {
      const it = around.it ?? b.it;
      const first = (filter: ObjectFilter) => ({ type: 'and', all: [is(it!, { zone: 'stack', ...filter }), { type: 'amount', amount: { kind: 'spells_cast_this_turn', filter }, op: 'le', n: 1 }] });
      const kinds: ObjectFilter[] = [{ types: ['Instant'] }, { types: ['Sorcery'] }, { subtypes: [m[3]!], other: true }];
      return it ? ({ type: 'or', any: kinds.map(first) } as unknown as ConditionNode) : null;
    },
  ],
  // Lolth, Spider Queen.
  [
    /^that player lost less than (\d+) life this turn$/,
    (m, b) => (b.player ? ({ type: 'amount', amount: { kind: 'life_this_turn', who: 'a_player', stat: 'lost', player: b.player }, op: 'lt', n: Number(m[1]) } as unknown as ConditionNode) : null),
  ],
  // Adrestia.
  [/^an? (\w+) crewed it this turn$/, (m) => ({ type: 'crewed_by', filter: { subtypes: [m[1]!] } }) as unknown as ConditionNode],
  // Palladia-Mors, the Ruiner; Ratonhnhaké꞉ton.
  [/^(?:~|it) hasn't dealt damage yet$/, () => is({ ref: 'self' }, { dealtDamage: false })],
  // Breena, the Demagogue.
  [
    /^that opponent has more life than another of your opponents$/,
    (_m, b) => (b.player ? amount({ kind: 'life', who: b.player } as AmountExpr, 'gt', { kind: 'life', who: { ref: 'players', who: 'opponents', except: b.player } as Ref, least: true } as AmountExpr) : null),
  ],
  // Satoru, the Infiltrator: none cast is none spent.
  [/^none of them were cast or no mana was spent to cast them$/, () => amount({ kind: 'mana_spent', of: { ref: 'created' } } as AmountExpr, 'eq', 0)],
  // Celes, Rune Knight; Kotis, Sibsig Champion; Extraordinary Journey.
  [/^one or more of them entered from (?:a )?(graveyard|exile) or was cast from (?:a )?\1$/, (m) => node('came_from', { of: { ref: 'created' }, zone: m[1] })],
  // O-Kagachi, Vengeful Kami; Avenge.
  [
    /^(that player|a player) attacked you during their last turn$/,
    (m, b) => {
      const who: Ref | null = m[1] === 'a player' ? { ref: 'players', who: 'each' } : b.player;
      return who && node('attacked_last_turn', { who, to: YOU });
    },
  ],
  // Verity Circle; Rhoda, Geist Avenger.
  [/^it isn't being declared as an attacker$/, () => not(node('just', { what: 'attack', of: { ref: 'trigger_object' } }))],
  // Deep Gnome Terramancer.
  [/^they weren't played$/, () => not(node('just', { what: 'land', of: { ref: 'created' } }))],
  // Norn's Decree.
  [/^one or more players being attacked are poisoned$/, () => amount({ kind: 'players', who: 'each', attackedNow: true, poisonAtLeast: 1 } as AmountExpr, 'ge', 1)],
  // Glissa Sunseeker: "its mana value is equal to the amount of unspent mana you have".
  [
    /^its mana value is (less than|equal to|greater than) (?!or equal to)(.+)$/,
    (m, b) => {
      const n = b.it && parseCount(m[2]!, b);
      return n ? amount({ kind: 'stat', stat: 'mana_value', of: b.it! } as AmountExpr, ({ 'less than': 'lt', 'equal to': 'eq', 'greater than': 'gt' } as Record<string, string>)[m[1]!]! as 'lt', n) : null;
    },
  ],
  // Eshki, Temur's Roar.
  [
    /^that spell's (power|toughness) is (\d+) or (greater|less)$/,
    (m, b) => {
      const of = thing('that spell', b);
      return of && amount({ kind: 'stat', stat: m[1] as 'power', of }, m[3] === 'less' ? 'le' : 'ge', Number(m[2]));
    },
  ],
  // Shelinda, Yevon Acolyte.
  [
    /^(?:its|that creature's) (power|toughness) is (less|greater) than ~'s (power|toughness)$/,
    (m, b) =>
      b.it && b.it.ref !== 'self'
        ? amount({ kind: 'stat', stat: m[1] as 'power', of: b.it }, m[2] === 'less' ? 'lt' : 'gt', { kind: 'stat', stat: m[3] as 'power', of: { ref: 'self' } })
        : null,
  ],
  // Captain America, Living Legend.
  [
    /^it's the first time (that creature|~) has become tapped this turn$/,
    (m, b) => {
      const on = thing(m[1]!, b);
      return on && amount({ kind: 'happened', what: 'tapped', on } as AmountExpr, 'eq', 1);
    },
  ],
  // Sab-Sunen, Luxa Embodied.
  [/^(?:it|~) has an (even|odd) number of counters on it$/, (m, b) => (!b.it || b.it.ref === 'self' ? node('amount', { amount: { kind: 'counters', of: { ref: 'self' } }, op: m[1], n: 0 }) : null)],
  // Desecrate Reality.
  [
    /^at least (\w+) colorless mana was spent to cast (?:this spell|~)$/,
    (m) => {
      const n = num(m[1]!);
      return n === null ? null : node('spent_colors', { need: { C: n } });
    },
  ],
  // CR 107.4, 601.2h: "five or more mana was spent to cast that spell".
  [
    /^(\w+) or more mana was spent to cast (it|that spell|~)$/,
    (m, b) => {
      const n = num(m[1]!);
      const of = thing(m[2] === '~' ? '~' : m[2]!, b);
      return n !== null && of ? amount({ kind: 'mana_spent', of } as AmountExpr, 'ge', n) : null;
    },
  ],
  [
    /^the amount of mana spent to cast (it|that spell) was (less|greater) than its mana value$/,
    (m, b) => {
      const of = thing(m[1]!, b);
      return of ? amount({ kind: 'mana_spent', of } as AmountExpr, m[2] === 'less' ? 'lt' : 'gt', { kind: 'stat', stat: 'mana_value', of } as AmountExpr) : null;
    },
  ],
  [/^\{C\} (was|wasn't) spent to cast it$/, (m, b) => ((!b.it || b.it.ref === 'self') ? (m[1] === 'was' ? node('spent_colors', { need: { C: 1 } }) : not(node('spent_colors', { need: { C: 1 } }))) : null)],
  // "you cast it from anywhere other than your hand", "you cast it from your graveyard", "you cast it during your main phase".
  [
    /^you cast (it|them|~) from (anywhere other than your hand|your graveyard|exile)$/,
    (m, b) => {
      const of = thing(m[1] === 'them' ? 'it' : m[1]!, b);
      if (!of) return null;
      return m[2] === 'exile' || m[2] === 'your graveyard' ? node('cast_by_you', { of, from: m[2] === 'exile' ? 'exile' : 'graveyard' }) : and(node('cast_by_you', { of }), not(node('cast_by_you', { of, fromHand: true }))!);
    },
  ],
  // "you had another creature enter the battlefield under your control last turn", "a face-down creature entered under your control this turn".
  [
    /^(?:you had (.+?) enter|(.+?) entered)(?: the battlefield)?( face down)? under your control (this|last) turn$/,
    (m, b) => {
      const q = howMany((m[1] ?? m[2])!);
      const those = q && filterOf(q.noun, b);
      const filter = those && (m[3] ? { ...those, faceDown: true } : those);
      if (!filter || filter.zone || filter.controller) return null;
      return node('entered_this_turn', { filter, ...(q!.max !== undefined && q!.min === undefined ? { op: 'le', n: q!.max } : { op: 'ge', n: q!.min }), ...(m[4] === 'last' ? { lastTurn: true } : {}) });
    },
  ],
  // "you had three or more cards put into your graveyard from anywhere this turn".
  [/^you had (.+?) put into your graveyard from (anywhere|the battlefield) this turn$/, (m, b, parse) => parse(`${m[1]} ${/^an? /.test(m[1]!) ? 'was' : 'were'} put into your graveyard from ${m[2]} this turn`, b)],
  [/^you drew (.+) this turn$/, (m, b, parse) => parse(`you've drawn ${m[1]} this turn`, b)],
  // Sift Through Sands.
  [/^you've cast a spell named (.+?) and a spell named (.+?) this turn$/, (m) => and(...[m[1]!, m[2]!].map((name) => node('this_turn', { event: 'you_cast', filter: { name }, min: 1 })))],
  [/^you've activated a loyalty ability this turn$/, () => node('this_turn', { event: 'you_activated_loyalty' })],
  // CR 120: damage, said from the other end.
  [
    /^(\w+) or more damage was dealt to (it|~|that creature) this turn$/,
    (m, b) => {
      const [n, to] = [num(m[1]!), thing(m[2]!, b)];
      return n !== null && to ? node('damaged', { to, min: n }) : null;
    },
  ],
  [
    /^(an? .+?) (you|an opponent) controlled was dealt excess damage this turn$/,
    (m, b) => {
      const filter = filterOf(m[1]!.replace(/^an? /, ''), b);
      return filter && !filter.controller ? node('damaged', { toFilter: { ...filter, controller: m[2] === 'you' ? 'you' : 'opponent' }, excess: true }) : null;
    },
  ],
  // CR 122: "it's the first time counters have been put on that creature this turn".
  [
    /^it's the first time (?:(\S+) )?counters have been put on (that creature|that permanent|it|~) this turn$/,
    (m, b) => {
      const on = thing(m[2]!, b);
      return on ? node('happened', { what: 'counters_put', on, ...(m[1] ? { counter: m[1] } : {}), max: 1 }) : null;
    },
  ],
  // What this has revealed: "an instant or sorcery card is revealed this way".
  [
    /^(.+?) cards? (?:is|are|was|were) revealed this way$/,
    (m, b) => {
      const q = howMany(m[1]!);
      const filter = q && filterOf(`${q.noun} card`, b);
      if (!filter) return null;
      const { zone, ...rest } = filter;
      void zone;
      return node('revealed', { filter: rest, ...(q!.max !== undefined ? { max: q!.max } : {}), ...(q!.min !== undefined && q!.min > 1 ? { min: q!.min } : {}) });
    },
  ],
  // "two nonland cards that share a color were milled this way", "two or more of those cards have the same name".
  [/^two( nonland)? cards that share a color were milled this way$/, (m) => node('alike', { of: { ref: 'milled_this_way' }, by: 'color', ...(m[1] ? { filter: { notTypes: ['Land'] } } : {}) })],
  [/^two or more of those cards have the same name$/, (_m, b) => (b.cards ? node('alike', { of: b.cards, by: 'name' }) : null)],
  // "a nonland permanent is sacrificed this way", "one or more creatures were destroyed this way".
  [
    /^(.+?) (?:is|are|was|were) (destroyed|exiled|sacrificed|milled|returned) this way$/,
    (m, b) => {
      const q = howMany(m[1]!);
      const n = q && movedThisWay(`${q.noun} ${m[2]} this way`, b);
      return n && !/^other /.test(q!.noun) ? amount(n, q!.max === undefined ? 'ge' : 'le', q!.max ?? q!.min!) : null;
    },
  ],
  // Rally the Horde: "the last card exiled isn't a land card".
  [/^the last card exiled (is|isn't) an? (\w+) card$/, (m, b) => {
    const filter = filterOf(m[2]!, b);
    const cond = filter && b.cards ? is({ ref: 'created' }, filter) : null;
    return m[1] === 'is' ? cond : not(cond);
  }],
  // Kitsune Mystic: "this creature is enchanted by two or more Auras".
  [/^~ is enchanted by (\w+) or more Auras$/, (m) => (num(m[1]!) ? node('count', { who: 'all', filter: { subtypes: ['Aura'], attachedTo: 'self' }, min: num(m[1]!) }) : null)],
  // Dawn Evangel, Bride's Gown (attaching.ts).
  [
    /^an (Aura|Equipment) you controlled was attached to it$/,
    (m) => amount({ kind: 'count_of', of: { ref: 'attachments_of', of: { ref: 'trigger_object' }, filter: { subtypes: [m[1]!], controller: 'you' } } } as never, 'ge', 1),
  ],
  [/^an Equipment named (.+) is attached to a creature you control$/, (m) => node('count', { who: 'all', filter: { subtypes: ['Equipment'], name: m[1]!, host: { types: ['Creature'], controller: 'you' } }, min: 1 })],
  // Nezumi Graverobber: "Exile target card from an opponent's graveyard. If no cards are in that graveyard, …".
  [/^no cards are in that graveyard$/, (_m, b) => (b.targets.length === 1 && b.targets[0]!.filter?.zone === 'graveyard' ? asPlayer({ ref: 'owner_of', of: { ref: 'target', index: 0 } }, node('graveyard', { op: 'eq', n: 0 })) : null)],
  // CR 404.2: a graveyard is in order.
  [/^~ is in your graveyard with a creature card directly above it$/, (_m, b) => inGraveyard(b) && node('cards_above', { filter: { types: ['Creature'] }, next: true })],
  [/^~ is in your graveyard with (\w+) or more creature cards above it$/, (m, b) => (num(m[1]!) && inGraveyard(b) ? node('cards_above', { filter: { types: ['Creature'] }, min: num(m[1]!) }) : null)],
  [/^~ is the only creature card in your graveyard$/, (_m, b) => inGraveyard(b) && and(is(SELF, { zone: 'graveyard' }), node('graveyard', { filter: { types: ['Creature'] }, op: 'eq', n: 1 }))],
  [
    /^~ is exiled(?: with an? (\S+) counter on it)?$/,
    (m, b) => {
      b.selfZone = 'exile';
      return is(SELF, { zone: 'exile', ...(m[1] ? { counter: m[1] } : {}) });
    },
  ],
  // (Written by the parser, for what holds the rest of the time.)
  [/^it isn't so that (.+)$/, (m, b, parse) => not(parse(m[1]!, b))],
  // Goblin Charbelcher: the one land that ended it.
  [/^the revealed land card was an? ([A-Z]\w+)$/, (m) => node('revealed', { filter: { subtypes: [m[1]] } })],
  // Steer Clear, Faerie Fencing: known as it was cast (CR 601.2i).
  [/^you controlled an? ([A-Z]\w+) as you cast (?:~|this spell)$/, (m) => node('controlled_at_cast', { subtypes: [m[1]] })],
  [/^it's an opponent's turn$/, () => node('your_turn', { value: false })],
  // "you control more creatures than each other player": nobody else has as many.
  [
    /^you control more (.+) than each other player$/,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      return filter && !filter.zone && !filter.controller ? not(node('opponent_has_more', { filter, by: 0 })) : null;
    },
  ],
  [
    /^you control each creature on the battlefield with the greatest power$/,
    () => {
      const most = node('greatest_power', { filter: { types: ['Creature'] } });
      return and(most, not(asPlayer({ ref: 'players', who: 'opponents' }, most))!);
    },
  ],
  // "you control no permanents other than ~".
  [/^you control no permanents other than ~$/, () => node('count', { who: 'you', filter: { other: true }, max: 0 })],
  // Bleeding Effect; Mirkwood Trapper.
  [
    /^there is an? (.+? card) with ([a-z ]+) in your graveyard$/,
    (m, b) => {
      const f = filterOf(m[1]!, b);
      const [kw] = keywordIds(m[2]!, b) ?? [];
      return f && kw ? node('graveyard', { filter: { ...f, keywords: [kw] }, min: 1 }) : null;
    },
  ],
  [/^they aren't attacking you$/, () => node('count', { who: 'all', filter: { types: ['Creature'], combat: 'attacking', attackingYou: true }, max: 0 })],
  [/^there are no cards in your hand$/, () => node('hand', { op: 'eq', n: 0 })],
  // "you have 200 or more cards in your library".
  [
    /^you have (\w+) or (more|fewer|less) cards in your library$/,
    (m, b) => {
      const n = num(m[1]!);
      const cards = parseCount('the number of cards in your library', b.clone());
      return n !== null && cards ? amount(cards, m[2] === 'more' ? 'ge' : 'le', n) : null;
    },
  ],
  // "there are four or more basic land types among lands you control".
  [
    /^there are (?:(\w+) or more|(five)) basic land types among lands (you control|that player controls)$/,
    (m, b) => {
      const n = num(m[1] ?? m[2]!);
      return n && (m[3] === 'you control' || b.player) ? amount({ kind: 'domain', ...(m[3] === 'you control' ? {} : { player: b.player! }) } as AmountExpr, 'ge', n) : null;
    },
  ],
  // Nightkin Ambusher.
  [
    /^that player has (an?|\w+ or more) (rad|experience|energy) counters?$/,
    (m, b) => {
      const n = /^an?$/.test(m[1]!) ? 1 : num(m[1]!.replace(/ or more$/, ''));
      return n && b.player && b.player.ref !== 'you' ? amount({ kind: 'counters', of: b.player, counter: m[2]! } as unknown as AmountExpr, 'ge', n) : null;
    },
  ],
  // Profane Procession.
  [
    /^(?=there are |.+ have been )(?:there are )?(\w+) or more (\w+ )?cards (?:have been )?exiled with ~$/,
    (m, b) => {
      const exiled = parseCount('the number of cards exiled with ~', b.clone()) as { filter?: ObjectFilter } | null;
      const kind = m[2] ? cardsLike(`${m[2]}card`, b) : {};
      return num(m[1]!) && exiled?.filter && kind ? amount({ ...exiled, filter: { ...exiled.filter, ...kind } } as unknown as AmountExpr, 'ge', num(m[1]!)!) : null;
    },
  ],
  // Sin, Spira's Punishment: "the exiled card is a land card" (as it is in exile).
  [
    /^the exiled card is an? (.+? card)$/,
    (m, b) => {
      const filter = b.card ? cardsLike(m[1]!, b) : null;
      return filter && is(b.card!, filter);
    },
  ],
  // Portcullis: than the one that entered.
  [
    /^there are (\w+) or more other (creatures) on the battlefield$/,
    (m, b) => (num(m[1]!) && b.it?.ref === 'trigger_object' ? amount({ kind: 'count', filter: { types: ['Creature'], otherThan: b.it } } as AmountExpr, 'ge', num(m[1]!)!) : null),
  ],
  // CR 508: "a Pirate and a Vehicle attacked this combat".
  [
    /^(an? [A-Z]\w+) and (an? [A-Z]\w+) attacked this combat$/,
    (m, b) => {
      const all = [m[1]!, m[2]!].map((w) => filterOf(w.replace(/^an? /, ''), b));
      return all.every((f) => f && !f.zone) ? and(...all.map((f) => node('count', { who: 'all', filter: { ...f!, attackedThisTurn: 'combat' }, min: 1 }))) : null;
    },
  ],
];

export function conditionFromParts(t: string, b: Binder, parse: Parse): ConditionNode | null {
  for (const [re, read] of ASKED) {
    const m = re.exec(t);
    const cond = m && read(m, b, parse, b);
    if (cond) return cond;
  }
  return otherPlayer(t, b, parse) ?? ofAThing(t, b, parse);
}

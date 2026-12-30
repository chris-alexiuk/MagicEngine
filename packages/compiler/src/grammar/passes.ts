import type { AbilityNode, ConditionNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { Binder, type GrammarEnv } from './binder.js';
import { parseCondition } from './conditions.js';
import { splitSentences } from './effects.js';
import { choiceCost } from './lines.js';
import { cardsLike } from './follow-on.js';
import { parseObjectRef, parsePlayerRef } from './nouns.js';
import { someSpells } from './sets.js';
import { cap, cards, effectsOf, type Reader, YOU } from './whole.js';
import { parseAmount } from './words.js';

/**
 * Leave to play cards from where they usually can't be played (CR 601.3, 305.1), said in one sentence that is put together from
 * a few parts — when, which cards, from where, what is paid, and for how long — and the sentences after it, about what is cast
 * "this way". As a line of a permanent's it is a `play_pass`; as something an ability does, a `grant_play` of those very cards, a
 * `play_pass` for a while, or a spell cast there and then.
 */
interface Leave {
  mode: 'play' | 'cast';
  /** Who may, if not you ("its owner may cast it"). */
  who?: Ref;
  /** The card itself ("you may cast this card from your graveyard"). */
  own?: boolean;
  /** The cards by name ("it", "those cards", "target instant card from your graveyard"), or … */
  what?: Ref;
  single?: boolean;
  /** … whatever is of this kind in these zones. */
  zones?: string[];
  owner?: 'any';
  lands?: true | ObjectFilter;
  spells?: ObjectFilter;
  one?: boolean;
  /** "You may play a land and cast a spell": one of each. */
  each?: boolean;
  amount?: unknown;
  once?: 'yours' | 'each';
  condition?: ConditionNode;
  until?: string;
  free?: boolean;
  life?: boolean;
  anyColor?: true | 'type';
  cost?: { mana?: string; other?: EffectNode[] };
  alt?: string;
  flash?: boolean;
  generic?: number;
  exileOnLeave?: true | ObjectFilter;
  rider?: EffectNode[];
  whenCast?: AbilityNode;
  whenPlayed?: AbilityNode;
  lookAt?: boolean;
  totalMV?: unknown;
}

const NEXT: Record<string, string> = {
  'end of turn': 'eot', 'this turn': 'eot', 'the end of your next turn': 'next_turn', 'your next end step': 'next_end_step',
};
const REMAINS = '(?:it remains|they remain|that card remains|those cards remain|the card remains) exiled';
const COLOR = /(?:,? and |, )(?:you may )?(?:(mana of any type can be spent)|(?:they may |you may |he may |she may )?spend mana as though it were mana of any (color|type)) to cast (?:it|them|that spell|those spells|that card|spells this way|a spell this way|the spell)$/;
const gerund = (x: string): string => cap(x.replace(/^(pay|discard|sacrific|exil|remov|tapp|collect|forag|return|reveal|behold|blight)ing\b/, (_m, w: string) => ({ sacrific: 'sacrifice', exil: 'exile', remov: 'remove', tapp: 'tap', forag: 'forage' })[w] ?? w));
const AMONG = '(?:from )?among ';

/** "cards", "a card", "creature spells", "lands and cast spells", "a land or cast a permanent spell with mana value 2 or less". */
function kinds(words: string, l: Leave, b: Binder): boolean {
  if (/^(?:cards|a card)$/.test(words)) {
    if (l.mode === 'play') l.lands = true;
    l.spells = {};
    if (words === 'a card') l.one = true;
    return true;
  }
  const both = /^((?:an? )?([a-z]+ )?lands?)(?: (?:and|or) cast (.+))?$/.exec(words);
  if (both && l.mode === 'play') {
    const kind = both[2]?.trim();
    const land = kind ? cards(`${kind} land card`, b) : null;
    if (kind && !land) return false;
    l.lands = land ?? true;
    if (/^an? /.test(both[1]!)) l.one = true;
    if (l.one && / and cast an? /.test(words)) l.each = true;
    if (!both[3]) return true;
    words = both[3];
  }
  const of = /^(?:(an?|up to \w+|any number of) )?(.*?)\b(spells?|cards?)((?: with| of| that| you own)\b.*)?$/.exec(words);
  if (!of) return false;
  if (/^cards?$/.test(of[3]!) && l.mode === 'cast' && !of[2]) return false;
  const s = someSpells(`${of[1] ? `${of[1]} ` : ''}${of[2]}${of[1] === 'a' || of[1] === 'an' ? 'spell' : 'spells'}${of[4] ?? ''}`, b);
  let filter: ObjectFilter | null = s ? (s.filter ?? {}) : null;
  if (!filter) filter = cards(`${of[2]}${of[3]!.replace('spell', 'card')}${of[4] ?? ''}`, b);
  if (!filter) return false;
  l.spells = filter;
  if (/^cards?$/.test(of[3]!) && l.mode === 'play') l.lands = filter;
  if (/^an?$/.test(of[1] ?? '')) l.one = true;
  else if (s?.amount !== undefined) l.amount = s.amount;
  return true;
}

/** Where from: the end of what is left once when, how and how long are taken off. */
function place(rest: string, l: Leave, b: Binder): boolean {
  // "with mana value 3 from your hand": what the card is, then where from.
  rest = rest.replace(/^(an? [^"]*?spell) (from your (?:hand|graveyard)) (with .+)$/, '$1 $3 $2');
  let m = /^(it|that card|the exiled card|the revealed card|that spell)$/.exec(rest);
  if (m) {
    // CR 607.2a: "if a card is exiled with it, you may cast the exiled card".
    if (!b.card && m[1] === 'the exiled card') {
      l.what = { ref: 'exiled_with' } as Ref;
      return (l.single = true);
    }
    l.what = b.card ?? (b.it && ['trigger_object', 'target', 'chosen_object', 'milled_this_way', 'moved_onto', 'created'].includes(b.it.ref) ? b.it : undefined);
    l.single = true;
    return Boolean(l.what);
  }
  m = /^(them|those cards|the exiled cards|cards exiled this way|those exiled cards|one of (?:them|those cards|the exiled cards)|a card exiled this way|up to (\w+) of those cards)$/.exec(rest);
  if (m) {
    if (!b.cards || m[2]) return false;
    l.what = b.cards;
    if (/^(?:one|a) /.test(m[1]!)) l.one = true;
    return true;
  }
  m = /^(target .+? cards?(?: with .+?)?) (from|in) ((?:your|a|an opponent's|any|that player's) graveyard)$/.exec(rest);
  if (m) {
    const what = parseObjectRef(`${m[1]} in ${m[3]!.replace(/^any /, 'a ')}`, b);
    if (!what?.targeted || what.plural) return false;
    l.what = what.ref;
    l.single = true;
    return true;
  }
  // "… from among those cards"
  m = new RegExp(`^(.+?) ${AMONG}(?:them|those cards|the exiled cards|those exiled cards|cards exiled this way|the cards exiled this way|cards milled this way|the milled cards)$`).exec(rest);
  if (m) {
    if (!b.cards || !kinds(m[1]!, l, b)) return false;
    l.what = b.cards;
    return true;
  }
  const from = (zones: string[], filter: object = {}, owner?: 'any'): boolean => {
    l.zones = zones;
    if (owner) l.owner = owner;
    if (Object.keys(filter).length) {
      if (l.lands) l.lands = { ...(l.lands === true ? {} : l.lands), ...filter } as ObjectFilter;
      if (l.spells) l.spells = { ...l.spells, ...filter } as ObjectFilter;
    }
    return true;
  };
  if (/^(?:this card|this creature|~) from your graveyard$/.test(rest)) {
    l.own = true;
    l.spells = {};
    l.zones = ['graveyard'];
    return l.mode === 'cast';
  }
  // "cards exiled with ~", "creature spells from among cards you own exiled with ~"
  m = new RegExp(`^(?:(.+?) ${AMONG})?(the |other )?cards (you own )?exiled with (?:~|this \\w+)$`).exec(rest);
  if (m) return kinds(m[1] ?? 'cards', l, b) && from(['exile'], { exiledWithSource: true, ...(m[3] ? { owner: 'you' } : {}), ...(m[2] === 'other ' ? { other: true } : {}) });
  m = /^(an? .*?card) exiled with (?:~|this \w+)$/.exec(rest);
  if (m) return kinds(m[1]!, l, b) && from(['exile'], { exiledWithSource: true });
  // "spells from among cards you own in exile with croak counters on them", "cards you don't own with stash counters on them from exile"
  m = new RegExp(`^(?:(.+?) ${AMONG})?(a card|cards)( you own| you don't own)?(?: in exile)? with (?:an? )?(\\w+) counters? on (?:them|it)( from exile)?$`).exec(rest) ?? new RegExp(`^(?:(.+?) ${AMONG})?(a card)( you own| you don't own)? from exile with (?:an? )?(\\w+) counters? on it()$`).exec(rest);
  if (m) return kinds(m[1] ?? m[2]!, l, b) && from(['exile'], { counter: m[4], ...(m[3] ? { owner: m[3] === ' you own' ? 'you' : 'opponent' } : {}) });
  // "a spell from among cards in your graveyard that were milled this turn"
  m = new RegExp(`^(.+?) ${AMONG}cards in (your graveyard|graveyards) that were (milled|put there from (?:your library|libraries|anywhere other than the battlefield)) this turn$`).exec(rest);
  if (m) return kinds(m[1]!, l, b) && from(['graveyard'], { putThereThisTurn: /battlefield/.test(m[3]!) ? 'not_battlefield' : 'library' }, m[2] === 'graveyards' ? 'any' : undefined);
  // "a spell from your hand or the top of your library", and, only as another way to pay, spells from wherever they can be cast.
  m = /^(.+?) from your hand(?: or (?:from )?the top of your library)?$/.exec(rest);
  if (m) return kinds(m[1]!, l, b) && from(/library$/.test(rest) ? ['hand', 'library'] : ['hand']);
  m = /^(.+?) from (that player's|their) (graveyard|hand)$/.exec(rest);
  if (m) {
    if (!b.player || !kinds(m[1]!, l, b)) return false;
    if (m[3] === 'graveyard') return from(['graveyard'], { ownedBy: b.player }, 'any');
    const { zone: _z, ...filter } = (l.spells ?? {}) as ObjectFilter;
    l.what = { ref: 'all', filter: { ...filter, zone: m[3], ownedBy: b.player } } as Ref;
    l.spells = undefined;
    return true;
  }
  if ((l.free || l.life || l.cost) && l.mode === 'cast' && !/ (?:from|exiled|in) /.test(rest)) return kinds(rest, l, b);
  // "play a land from your graveyard or cast a permanent spell with mana value 3 or less from your graveyard"
  rest = rest.replace(/^(a(?: \w+)? land) from (your graveyard) or (cast .+ from \2)$/, '$1 or $3');
  m = /^(.+?) from (your graveyard|any graveyard|a graveyard|graveyards|the top of your library)$/.exec(rest);
  if (m) return kinds(m[1]!, l, b) && from([m[2] === 'the top of your library' ? 'library' : 'graveyard'], {}, /^(?:any|a|graveyards)/.test(m[2]!) ? 'any' : undefined);
  return false;
}

const costOf = (what: string, b: Binder): EffectNode | null =>
  /^Pay (\d+) life$/.test(what) ? ({ type: 'pay_life', amount: Number(/\d+/.exec(what)![0]) } as EffectNode) : what === 'Forage' ? ({ type: 'forage' } as EffectNode) : choiceCost(what, b);

/** The sentence that gives leave. */
function leave(sentence: string, b: Binder): Leave | null {
  let s = sentence.trim();
  const l: Leave = { mode: 'cast' };
  const also = (c: ConditionNode | null): boolean => {
    if (!c) return false;
    l.condition = l.condition ? ({ type: 'and', all: [l.condition, c] } as unknown as ConditionNode) : c;
    return true;
  };
  for (;;) {
    const m = new RegExp(`^(?:(Until end of turn|This turn|Until the end of your next turn|Until your next end step)|(During your turn|As long as it's your turn)|(Once during each of your turns|During each of your turns)|(Once each turn)|(For as long as ${REMAINS})|(?:As long as|If) ([^,"]+)|During any turn ([^,"]+)), (.+)$`, 'i').exec(s);
    if (!m) break;
    if (m[1]) l.until = NEXT[m[1].toLowerCase().replace(/^until /, '')];
    else if (m[2]) also({ type: 'your_turn', value: true } as ConditionNode);
    else if (m[3]) l.once = 'yours';
    else if (m[4]) l.once = 'each';
    else if (m[5]) l.until = 'exiled';
    else if (m[7]) {
      l.until = 'exiled';
      if (!also(parseCondition(`${m[7]} this turn`, b))) return null;
    } else if (!also(parseCondition(m[6]!, b))) return null;
    s = m[8]!;
  }
  s = s.replace(/^For each (?:of those cards|card exiled this way), /i, '');
  const theirs = /^(its owner|that player|they) may (.+)$/i.exec(s);
  if (theirs) {
    const who = theirs[1]!.toLowerCase() === 'its owner' ? null : (b.player ?? null);
    if (theirs[1]!.toLowerCase() === 'its owner') l.who = { ref: 'owner_of' } as Ref;
    else if (!who) return null;
    else l.who = who;
    s = `you may ${theirs[2]}`;
  }
  const you = /^you may (look at and )?(play|cast) (.+)$/i.exec(s);
  if (!you) return null;
  l.mode = you[2]!.toLowerCase() as 'play';
  if (you[1]) l.lookAt = true;
  let rest = you[3]!;
  for (;;) {
    const at = rest;
    const take = (re: RegExp, then: (m: RegExpExecArray) => boolean): boolean | null => {
      const m = re.exec(rest);
      if (!m) return null;
      if (!then(m)) return false;
      rest = rest.slice(0, m.index).replace(/,$/, '');
      return true;
    };
    const steps: (boolean | null)[] = [
      take(COLOR, (m) => ((l.anyColor = m[1] || m[2] === 'type' ? 'type' : true), true)),
      take(/,? and (?:you may )?cast (?:it|them) as though (?:it|they) had flash$/, () => (l.flash = true)),
      take(/ without paying (?:its|their) mana costs?$/, () => (l.free = true)),
      take(/ by paying life equal to (?:its|the spell's) mana value rather than paying its mana cost$/, () => (l.life = true)),
      take(/ by ((?:pay|discard|sacrific|exil|remov|tapp|collect|forag|return|reveal|behold|blight)ing\b[^.]*?) in addition to (?:paying )?(?:its|their) other costs$/, (m) => {
        const what = gerund(m[1]!);
        const c = costOf(what, b);
        if (!c) return false;
        l.cost = { other: [c] };
        return true;
      }),
      // "… by discarding a card rather than paying its mana cost"
      take(/ by ((?:pay|discard|sacrific|exil|remov|tapp|collect|forag|return|reveal)ing\b[^.]*?) rather than (?:paying )?(?:its|their) mana costs?$/, (m) => {
        const mana = /^paying ((?:\{[^}]+\})+)$/.exec(m[1]!)?.[1];
        if (mana && !/\{E\}/.test(mana)) {
          l.cost = { mana };
          return true;
        }
        const c = costOf(gerund(m[1]!), b);
        if (!c) return false;
        l.cost = { other: [c] };
        return (l.free = true);
      }),
      take(/ using (?:its|their) (\w+) abilit(?:y|ies)$/, (m) => ((l.alt = m[1]!.toLowerCase()), true)),
      take(/(?<! (?:if|as long as) [^"]*)(?<!put there from (?:your library|libraries|anywhere other than the battlefield)|milled) (this turn|until end of turn|until the end of your next turn|until your next end step)$/, (m) => ((l.until = NEXT[m[1]!.replace(/^until /, '')]), true)),
      take(new RegExp(` for as long as ${REMAINS}$`), () => ((l.until = 'exiled'), true)),
      take(/ for as long as (?:you control (?:~|this \w+))$/, () => ((l.until = 'controlled'), true)),
      take(/ for as long as (?:~|this \w+) remains on the battlefield$/, () => ((l.until = 'here'), true)),
      take(/ until you exile another card with (?:~|this \w+)$/, () => ((l.until = 'another'), true)),
      take(/ (?:if|as long as) ((?!it's|its mana)[^,]+)$/, (m) => also(parseCondition(m[1]!, b))),
    ];
    if (steps.includes(false)) return null;
    if (rest === at) break;
  }
  return place(rest, l, b) ? l : null;
}

const SPELL: Ref = { ref: 'cast_this_way' } as unknown as Ref;
/** What is said of a spell cast by it: the sentences that go on about "this way". */
function goesOn(sentence: string, l: Leave, b: Binder): boolean {
  if (/^If (?:a spell|a card|that spell|that card|an instant or sorcery spell|a spell cast from your graveyard) ?(?:cast|played)? ?(?:this way )?would be put into (?:your|a|its owner's|their|that player's) graveyard(?: this turn)?, exile it instead$/.test(sentence)) {
    l.exileOnLeave = /^If an instant or sorcery/.test(sentence) ? { types: ['Instant', 'Sorcery'] } : true;
    return true;
  }
  if (/^If you cast this (?:card|spell) this way and it would be put into your graveyard, exile it instead$/.test(sentence)) return Boolean((l.exileOnLeave = true));
  let m = /^(?:Mana of any type can be spent|(?:If you cast (?:a spell|it|spells|that card) this way, )?you may spend mana as though it were mana of any (color|type)) to cast (?:it|them|that spell|those spells|spells this way|a spell this way|spells cast this way)$/i.exec(sentence);
  if (m) return ((l.anyColor = m[1] === 'color' ? true : 'type'), true);
  m = /^(?:Spells you cast this way|If you cast a spell this way, it|A spell cast this way|That spell) costs? \{(\d+)\} (less|more) to cast$/i.exec(sentence);
  if (m) return ((l.generic = Number(m[1]) * (m[2] === 'less' ? -1 : 1)), true);
  if (/^If you cast a spell this way, (?:you )?pay life equal to (?:its|that spell's) mana value rather than pay(?:ing)? its mana cost$/.test(sentence)) return (l.life = true);
  if (/^If you cast a spell this way, (?:you may cast it as though it had flash)$/.test(sentence)) return (l.flash = true);
  // "When you cast a spell this way, its owner loses life equal to its mana value." (CR 603.12)
  m = /^When(?:ever)? you (cast a spell|play a card|cast it) this way, (.+)$/.exec(sentence);
  if (m) {
    if (l.whenCast || l.whenPlayed) return false;
    const c = new Binder(b.env);
    c.it = { ref: 'trigger_object' };
    const effects = effectsOf(`${m[2]}.`, c);
    if (!effects?.length) return false;
    l[m[1] === 'play a card' ? 'whenPlayed' : 'whenCast'] = { kind: 'triggered', text: `${sentence}.`, trigger: { type: 'reflexive' }, effects, ...(c.targets.length ? { targets: c.targets } : {}) } as unknown as AbilityNode;
    return true;
  }
  m = /^If you (?:cast (a|an|it|that) ?(.*?)(?:spell|card)?(?: this way)?|do), (.+)$/.exec(sentence);
  if (!m) return false;
  const c = b.clone();
  c.it = SPELL;
  const kind = m[2]?.trim() ? cards(`${m[2].trim()} card`, c) : {};
  if (!kind) return false;
  const effects = ridesOn(m[3]!, c);
  if (!effects) return false;
  const rides: EffectNode[] = Object.keys(kind).length ? [{ type: 'if', cond: { type: 'is', of: SPELL, filter: { zone: 'stack', ...kind } } as unknown as ConditionNode, effects }] : effects;
  l.rider = [...(l.rider ?? []), ...rides];
  return true;
}
/** "that creature enters with a finality counter on it and is a Vampire in addition to its other types", "it gains haste until end of turn". */
function ridesOn(text: string, b: Binder): EffectNode[] | null {
  const out: EffectNode[] = [];
  for (const part of text.split(/ and (?=(?:is|gains|has|enters)\b)/)) {
    const s = part.replace(/^(?:that (?:creature|artifact|permanent|artifact creature|spell|card)|it|this creature|~|he|she|they) /, '');
    const enters = /^enters? with (an?|\w+) (?:additional )?(\S+) counters? on (?:it|him|her)$/.exec(s);
    const n = enters && (/^an?$/.test(enters[1]!) ? 1 : ({ two: 2, three: 3, four: 4 } as Record<string, number>)[enters[1]!]);
    if (enters && n) {
      out.push({ type: 'spell_enter_counters', what: SPELL, counter: enters[2]!, amount: n } as EffectNode);
      continue;
    }
    if (/^enters? tapped$/.test(s)) {
      out.push({ type: 'spell_enter_counters', what: SPELL, tapped: true } as EffectNode);
      continue;
    }
    const kind = /^is an? (.+?) in addition to its other types$/.exec(s);
    const gains = /^(?:gains?|has) (.+)$/.exec(s);
    if (!kind && !gains) return null;
    // (As the words for a creature are read; the ability keeps its own.)
    const [asSaid, asRead] = ['When this permanent is put into a graveyard from the battlefield', 'When this creature dies'];
    const env = { ...b.env, ...(b.env.quotes ? { quotes: b.env.quotes.map((q) => q.replace(asSaid!, asRead!)) } : {}) };
    const how = effectsOf(kind ? `Target creature becomes a ${kind[1]} in addition to its other types.` : `Target creature gains ${gains![1]}.`, new Binder(env));
    if (how?.length !== 1 || how[0]!.type !== 'modify') return null;
    out.push(JSON.parse(JSON.stringify({ ...how[0]!, what: SPELL }).replaceAll(asRead!, asSaid!)) as EffectNode);
  }
  return out.length ? out : null;
}

/** The words that go with a cast by it, but for the ones an effect has of its own. */
const beside = (l: Leave): object => ({
  ...(l.cost ? { cost: l.cost } : {}),
  ...(l.alt ? { alt: l.alt } : {}),
  ...(l.flash ? { flash: true } : {}),
  ...(l.generic ? { generic: l.generic } : {}),
  ...(l.rider ? { rider: l.rider } : {}),
  ...(l.whenCast ? { whenCast: l.whenCast } : {}),
  ...(l.whenPlayed ? { whenPlayed: l.whenPlayed } : {}),
});
const passOf = (l: Leave): object => ({
  type: 'play_pass',
  ...(l.zones ? { zones: l.zones } : {}),
  ...(l.own ? { own: true } : {}),
  ...(l.lands ? { lands: l.lands } : {}),
  ...(l.spells ? { spells: l.spells } : {}),
  ...(l.owner ? { owner: l.owner } : {}),
  ...(l.once ? { once: l.once } : {}),
  ...(l.condition ? { condition: l.condition } : {}),
  ...(l.free ? { free: true } : {}),
  ...(l.life ? { life: true } : {}),
  ...(l.anyColor ? { anyColor: l.anyColor } : {}),
  ...(l.exileOnLeave ? { exileOnLeave: l.exileOnLeave } : {}),
  ...beside(l),
});
const HAS_LEAVE = /\b(?:[Yy]ou|[Ii]ts owner|[Tt]hat player|[Tt]hey) may (?:look at and )?(?:play|cast) /;

function said(text: string, b: Binder): Leave | null {
  const l = splitSentences(text);
  if (!l || l.length > 5 || !HAS_LEAVE.test(l[0]!)) return null;
  const out = leave(l[0]!.replace(/^Then you/, 'You'), b);
  if (!out) return null;
  return l.slice(1).every((s) => goesOn(s, out, b)) ? out : null;
}

/** A line of a permanent's: it holds as long as the permanent is there. */
export function passLine(line: string, env: GrammarEnv): AbilityNode[] | null {
  const b = new Binder(env);
  const l = said(line, b);
  if (!l || l.what || l.who || l.until || l.lookAt || l.amount !== undefined || b.targets.length || b.unsupported) return null;
  // "During your turn, you may play cards …" as often as you like; "you may cast a spell …" only says how often with "once".
  if (Boolean(l.one) !== Boolean(l.once)) return null;
  // From a hand, only a way to pay: a spell can be cast from there as it is.
  if ((!l.zones || l.zones.includes('hand')) && !(l.free || l.life || l.cost)) return null;
  // Coram: "you may play a land and cast a spell" — one of each, not one or the other.
  const passes = l.each ? [{ ...l, spells: undefined }, { ...l, lands: undefined }] : [l];
  return passes.map((l) => ({ kind: 'static', text: '', effect: passOf(l) }) as unknown as AbilityNode);
}

/** A card taken at random, or looked at, and exiled: what the leave that follows is about. */
export const PASSES: Reader[] = [
  // Edward Kenway: "Look at the top card of that player's library, then exile it face down."
  [
    /^(?:Look at|You look at) the top (?:(\w+) cards|card) of (your|that player's|their|target opponent's|target player's|defending player's) library(?:, then|, and| and) exile (?:it|them|that card|those cards) face down\.$/,
    (m, b) => {
      const who = m[2] === 'your' ? YOU : m[2] === 'their' ? b.player : parsePlayerRef(m[2]!.replace(/'s$/, ''), b);
      const amount = m[1] ? parseAmount(m[1]) : 1;
      return who && typeof amount === 'number' ? [{ type: 'exile_top', amount, who, faceDown: true, lookAt: true }] : null;
    },
  ],
  // Advanced Reconstruction: "Exile a card from your graveyard at random."
  [
    /^Exile (an?|two|three) (.*?cards?)(?: at random)? from (your|that player's|target opponent's) graveyard(?: at random)?(?<= at random.*)\.$/,
    (m, b) => {
      const filter = cardsLike(m[2]!, b);
      const who = m[3] === 'your' ? YOU : parsePlayerRef(m[3]!.replace(/'s$/, ''), b);
      const amount = parseAmount(m[1]!);
      return filter && who && typeof amount === 'number' ? [{ type: 'choose_among', from: { ref: 'all', filter: { ...filter, zone: 'graveyard', ownedBy: who } }, amount, random: true, then: [{ type: 'move', what: { ref: 'created' }, to: 'exile' }] }] : null;
    },
  ],
  // Urianger: "Look at the top card of your library. You may exile it face down." (CR 406.3)
  [
    /^You may exile (?:it|that card) face down\.$/,
    (_m, b) => (b.card?.ref === 'looked_at' ? [{ type: 'may', effects: [{ type: 'move', what: b.card, to: 'exile', faceDown: true }] }] : null),
  ],
  // Elite Spellbinder: "You may exile a nonland card from it." — the hand looked at.
  [
    /^(You may e|E)xile an? (.*?card) from it\.$/,
    (m, b) => {
      const hand = b.cards;
      const filter = hand?.ref === 'all' && (hand as { filter?: ObjectFilter }).filter?.zone === 'hand' ? cardsLike(m[2]!, b) : null;
      return filter && [{ type: 'choose_among', from: hand!, ...(Object.keys(filter).length ? { filter } : {}), amount: 1, ...(/^You/.test(m[1]!) ? { optional: true } : {}), then: [{ type: 'move', what: { ref: 'created' }, to: 'exile' }] }];
    },
  ],
  // Mission Briefing: "Choose an instant or sorcery card in your graveyard."
  [
    /^Choose an? (.*?card) in (your|a) graveyard\.$/,
    (m, b) => {
      const filter = cardsLike(m[1]!, b);
      return filter && [{ type: 'choose_object', filter: { ...filter, zone: 'graveyard', ...(m[2] === 'your' ? { owner: 'you' } : {}) } }];
    },
  ],
  [
    /^(?:Then you may|(?:[^."]*, )?(?:[Yy]ou|[Ii]ts owner|[Tt]hat player|[Tt]hey) may) (?:look at and )?(?:play|cast) .+$/s,
    (m, b) => {
      const l = said(m[0]!, b);
      if (!l) return null;
      if (l.what) {
        if (l.until) {
          const pass = { ...beside(l), ...(l.condition ? { condition: l.condition } : {}) };
          const filter = l.spells && Object.keys(l.spells).length ? l.spells : undefined;
          const lands = l.lands ?? (l.mode === 'play' && !l.spells);
          if (lands && typeof lands === 'object' && JSON.stringify(lands) !== JSON.stringify(filter)) return null;
          if (l.owner || l.amount !== undefined) return null;
          return [{
            type: 'grant_play', what: l.what, mode: lands ? 'play' : 'cast', ...(l.until === 'eot' ? {} : { until: l.until }), ...(l.one ? { one: true } : {}), ...(filter ? { filter } : {}),
            ...(l.free ? { free: true } : {}), ...(l.life ? { life: true } : {}), ...(l.anyColor ? { anyColor: l.anyColor } : {}), ...(l.exileOnLeave ? { exileOnLeave: l.exileOnLeave } : {}), ...(l.who ? { who: l.who } : {}), ...(l.lookAt ? { lookAt: true } : {}),
            ...(Object.keys(pass).length ? { pass } : {}),
          } as unknown as EffectNode];
        }
        return now(l, l.what);
      }
      if (l.until) {
        // (CR 611.2c: what cards it reaches isn't settled as it begins.)
        if (!l.zones || l.zones.includes('hand') || l.own || l.who || l.lookAt || l.amount !== undefined || !['eot', 'next_turn'].includes(l.until)) return null;
        if (l.each) return null;
        if (l.one) l.once ??= 'each';
        const text = cap(splitSentences(m[0]!)!.map((s) => `${s}.`).join(' '));
        return [{ type: 'standing_rule', until: l.until, text, abilities: [{ kind: 'static', text, effect: passOf(l) }] } as unknown as EffectNode];
      }
      // There and then: "you may cast an instant or sorcery spell with mana value 3 or less from your graveyard without paying its mana cost".
      if (l.own) {
        b.selfZone = 'graveyard';
        return now({ ...l, spells: undefined, single: true }, { ref: 'self' });
      }
      if (l.once || l.lands || l.zones?.length !== 1 || l.zones[0] === 'library') return null;
      const zone = l.zones[0]!;
      const { zone: _z, ...filter } = { ...(l.spells ?? {}) } as ObjectFilter;
      const mine = zone === 'hand' || (zone === 'graveyard' && l.owner !== 'any') ? { owner: 'you' } : {};
      return now({ ...l, spells: undefined }, { ref: 'all', filter: { ...filter, ...mine, zone } } as Ref);
    },
  ],
];

/** A spell cast as this resolves (CR 608.2g). */
function now(l: Leave, what: Ref): EffectNode[] | null {
  if (l.who || l.lookAt || l.flash) return null;
  const filter = l.spells && Object.keys(l.spells).length ? l.spells : undefined;
  const amount = l.single || l.one ? 1 : l.amount;
  const goes = beside(l);
  const pass = { ...goes, ...(l.anyColor ? { anyColor: l.anyColor } : {}) };
  const beyond = Object.keys(pass).length > 0;
  // "You may play that card without paying its mana cost": a land, too.
  if (l.mode === 'play') return l.free && l.single && !filter && !beyond && !l.exileOnLeave && !l.condition ? [{ type: 'play_free', what }] : null;
  const cast = {
    type: 'cast_among_free', what, ...(filter ? { filter } : {}), ...(amount !== undefined ? { amount } : {}),
    ...(l.life ? { pay: 'life' } : l.free ? {} : { pay: 'costs' }), ...(l.exileOnLeave ? { exileOnLeave: l.exileOnLeave } : {}), ...(beyond ? { pass } : {}),
  } as unknown as EffectNode;
  return l.condition ? [{ type: 'if', cond: l.condition, effects: [cast] }] : [cast];
}

import type { AbilityNode, ConditionNode, CopyExcept, EffectNode, ObjectFilter, Ref, TargetsFilter, TriggeredAbility, TriggerNode } from '@mtg/schema';
import { Binder, type GrammarEnv } from './binder.js';
import { parseCondition } from './conditions.js';
import { createdTokens } from './effects.js';
import { parseCopyCandidates, parseCopyExcept } from './copies.js';
import { parseFilter, parseObjectRef } from './nouns.js';
import { cap, cards, CREATED, effectsOf, MOVED, type Reader, YOU } from './whole.js';
import { parseAmount } from './words.js';

/**
 * More of what is said about copies (CR 707): one for each of these, of a card that is then cast, of a spell but for something, for
 * each it could target, for a while, and what is done as something enters as a copy.
 */

const COPIES: Ref = { ref: 'spell_copies' } as unknown as Ref;
const PERMANENTS = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'];
const except = (words: string | undefined, b: Binder): { except?: CopyExcept } | null => {
  if (!words) return {};
  const x = parseCopyExcept(words, b);
  return x && { except: x };
};

/** "each creature token you control", "each of them", "each creature card exiled this way": which things, all of them. */
function each(words: string, b: Binder): { of: Ref; filter?: ObjectFilter } | null {
  if (/^of (?:them|those (?:cards|creatures|tokens|permanents)|the exiled cards)$/.test(words)) {
    const of = b.cards ?? b.named['them'] ?? (b.it?.ref === 'target' ? b.it : null);
    return of ? { of } : null;
  }
  const way = /^((?:.+? )?card) (exiled|revealed|milled) this way$/.exec(words);
  if (way) {
    const filter = cards(way[1]!, b) ?? (way[1] === 'card' ? {} : null);
    const of = way[2] === 'exiled' ? MOVED : b.cards;
    return filter && of ? { of, ...(Object.keys(filter).length ? { filter } : {}) } : null;
  }
  const pf = parseFilter(words, b);
  return pf && !pf.plural ? { of: { ref: 'all', filter: pf.filter } as Ref } : null;
}

/** What a token is a copy of: something the text speaks of, or one chosen as it resolves. */
function copied(words: string, b: Binder): { ref: Ref; first: EffectNode[] } | null {
  const CHOSEN = { ref: 'chosen_object' } as Ref;
  if (/^the sacrificed (?:creature|artifact|permanent|token)$/.test(words)) return { ref: { ref: 'sacrificed' } as unknown as Ref, first: [] };
  if (/^(?:that card|the exiled card)$/.test(words)) return b.card ? { ref: b.card, first: [] } : words === 'the exiled card' ? { ref: { ref: 'exiled_with' } as Ref, first: [] } : null;
  if (/^one of (?:them|those \w+)$/.test(words)) {
    const among = b.cards ?? b.named['them'] ?? b.named[words.slice(7)] ?? null;
    return among && { ref: CHOSEN, first: [{ type: 'choose_object', filter: {}, among }] };
  }
  if (/^an? /.test(words)) {
    const pf = parseFilter(words.replace(/^an? /, ''), b);
    return pf && !pf.plural && !pf.filter.zone ? { ref: CHOSEN, first: [{ type: 'choose_object', filter: pf.filter }] } : null;
  }
  const o = parseObjectRef(words, b);
  return o && !o.plural ? { ref: o.ref, first: [] } : null;
}

/** "without paying its mana cost", "by paying {3} rather than paying its mana cost", or nothing: for its costs. */
function howPaid(words: string | undefined): object | null {
  if (!words) return { pay: 'costs' };
  if (/^ without paying (?:its|their) mana costs?$/.test(words)) return {};
  const cost = /^ by paying ((?:\{[^}]+\})+) rather than (?:paying )?(?:its|their) mana costs?$/.exec(words);
  return cost && { pay: 'costs', pass: { cost: { mana: cost[1] } } };
}
const PAID = '( without paying (?:its|their) mana costs?| by paying (?:\\{[^}]+\\})+ rather than (?:paying )?(?:its|their) mana costs?)?';

/** "~", "this creature", "target creature you control", "each other creature you control": what becomes a copy. */
function becomes(whatWords: string, ofWords: string, until: string, exceptWords: string | undefined, b: Binder): EffectNode[] | null {
  const pronoun = /^(?:that creature|that card|it|the chosen creature|the exiled card|the exiled creature|the sacrificed creature|the last chosen card|that permanent)$/.test(ofWords);
  const known = !pronoun
    ? null
    : ofWords === 'the sacrificed creature'
      ? ({ ref: 'sacrificed' } as unknown as Ref)
      : /^the exiled/.test(ofWords)
        ? (b.card ?? ({ ref: 'exiled_with' } as Ref))
        : (b.card ?? (parseObjectRef(ofWords, b)?.ref as Ref | undefined));
  if (pronoun && !known) return null;
  const what = parseObjectRef(whatWords, b);
  if (!what) return null;
  let of = known;
  let choose: EffectNode[] = [];
  if (!of) {
    // "a creature card exiled with it", "a creature you control": chosen as it resolves.
    const with_ = /^an? ((?:.+? )?card) exiled with (?:it|~)$/.exec(ofWords);
    if (with_) {
      const filter = cards(with_[1]!, b) ?? (with_[1] === 'card' ? {} : null);
      if (!filter) return null;
      choose = [{ type: 'choose_object', filter: { ...filter, zone: 'exile', exiledWithSource: true } }];
      of = { ref: 'chosen_object' } as Ref;
    } else {
      const o = parseObjectRef(ofWords, b);
      if (!o || (o.plural && !/^up to one /.test(ofWords)) || JSON.stringify(o.ref) === JSON.stringify(what.ref)) return null;
      of = o.ref;
    }
  }
  if (what.ref.ref === 'all' && what.ref.filter.other && of.ref !== 'self') {
    const { other: _o, ...filter } = what.ref.filter;
    what.ref = { ref: 'all', filter: { ...filter, otherThan: of } };
  }
  const x = except(exceptWords, b);
  if (!x || x.except?.entersWith) return null;
  return [...choose, { type: 'become_copy', what: what.ref, of, until, ...x }];
}
const LASTS: Record<string, string> = { 'end of turn': 'eot', 'your next turn': 'your_next_turn' };

export const COPYING: Reader[] = [
  // Foggy Swamp Visions: "For each creature card exiled this way, create a token that's a copy of it."; Mirror Match: "… and that's
  // blocking that creature" is not read.
  [
    /^For each ([^,.]+), (?:you )?create (an?|two|three|X) (tapped )?(and attacking )?tokens? (?:that's a copy|that are copies) of (?:it|that (?:card|creature|token|permanent|artifact|enchantment|land))( and that's tapped and attacking)?(?:, except (.+?))?\.$/s,
    (m, b) => {
      const those = each(m[1]!, b);
      const x = except(m[6], b);
      const amount = /^an?$/.test(m[2]!) ? 1 : m[2] === 'X' ? 'X' : parseAmount(m[2]!);
      if (!those || !x || !amount) return null;
      const from: Ref = those.filter ? ({ ref: 'among', of: those.of, filter: those.filter } as unknown as Ref) : those.of;
      createdTokens(b);
      b.named['them'] = CREATED;
      return [{ type: 'create_token', amount, copyOf: from, copyEach: true, who: YOU, ...(m[3] || m[4] || m[5] ? { tapped: true } : {}), ...(m[4] || m[5] ? { attacking: true } : {}), ...x }];
    },
  ],
  // Hate Mirage: "Choose up to two target creatures you don't control.", and what follows is about them.
  [
    /^Choose ((?:up to (?:\w+)|any number of|X|two|three|four) target [^.]+)\.$/,
    (m, b) => {
      const what = parseObjectRef(m[1]!, b);
      if (!what?.plural || !what.targeted) return null;
      b.it = b.named['them'] = b.named['those creatures'] = b.named['those permanents'] = what.ref;
      return [];
    },
  ],
  // Mardu Siegebreaker: "For each opponent, create a tapped token that's a copy of the exiled card attacking that opponent."
  [
    /^For each opponent, create a (?:tapped )?(?:and attacking )?token that's a copy of (.+?)(?: that's)?(?: tapped and)? attacking that (?:opponent|player)(?:, except (.+?))?\.$/s,
    (m, b) => {
      const of = m[1] === 'the exiled card' ? ({ ref: 'exiled_with' } as Ref) : (parseObjectRef(m[1]!, b)?.ref ?? null);
      const x = except(m[2], b);
      if (!of || !x || !/tapped/.test(m[0]!)) return null;
      createdTokens(b);
      b.named['them'] = CREATED;
      return [{ type: 'create_token', amount: 1, copyOf: of, who: YOU, tapped: true, attackingEach: true, ...x }];
    },
  ],
  // Cleaver Skaab: "Create two tokens that are copies of the sacrificed creature."; Calix: "Create a token that's a copy of a nonlegendary
  // enchantment you control."; Flamerush Rider: "… a copy of another target attacking creature and that's tapped and attacking."
  [
    /^(You may c|C)reate (an?|one|two|three|X) (tapped )?(and attacking )?tokens? (?:that's a copy|that are copies) of (.+?)(,? (?:and )?(?:that's |that are )?tapped and attacking( that player| that opponent)?)?(?:, except (.+?))?\.$/s,
    (m, b) => {
      const x = except(m[8], b);
      const amount = /^(?:an?|one)$/.test(m[2]!) ? 1 : m[2] === 'X' ? 'X' : parseAmount(m[2]!);
      const of = copied(m[5]!, b);
      const player = m[7] ? b.player : null;
      if (!x || !amount || !of || (m[7] && !player)) return null;
      const attacking = m[4] || m[6];
      createdTokens(b);
      const made: EffectNode[] = [
        ...of.first,
        { type: 'create_token', amount, copyOf: of.ref, who: YOU, ...(m[3] || attacking ? { tapped: true } : {}), ...(attacking ? { attacking: true } : {}), ...(player ? { attackingPlayer: player } : {}), ...x },
      ];
      return /^You/.test(m[1]!) ? [{ type: 'may', effects: made }] : made;
    },
  ],
  // Scion of the Ur-Dragon: "Search your library for a Dragon permanent card and put it into your graveyard. If you do, ~ becomes a copy of that card
  // until end of turn. Then shuffle."
  [
    /^(Search your library for an? [^.]+?) and put it into your graveyard\. If you do, ([^.]+\.) Then shuffle\.$/,
    (m, b) => {
      const found = effectsOf(`${m[1]}, put it into your graveyard, then shuffle.`, b);
      if (found?.length !== 1 || found[0]!.type !== 'search') return null;
      b.card = CREATED;
      const then = effectsOf(m[2], b);
      return then && [...found, ...then];
    },
  ],
  // Renegade Bull: "Exile up to one target instant or sorcery card from your graveyard and copy it. You may cast the copy without paying its
  // mana cost."; Elite Arcanist: "Copy the exiled card. You may cast the copy …"
  [
    new RegExp(`^(?:(.+?),? and |If you do, |Then |You may )?copy (it|them|that card|those cards|the exiled card|each card exiled with ~|each of those cards|a card exiled with (?:~|this \\w+))(?: (twice|three times))?\\. (?:If you do, y|Y)ou may cast (?:any number of )?(?:the cop(?:y|ies)|them|it)${PAID}\\.$`, 'i'),
    (m, b) => {
      const first = m[1] ? effectsOf(`${cap(m[1])}.`, b) : [];
      const paid = howPaid(m[4]);
      if (!first || !paid || (m[1] && first.at(-1)?.to !== 'exile' && first.at(-1)?.type !== 'exile_top' && !(first.at(-1)?.type === 'choose_among'))) return null;
      const with_ = /exiled with/.test(m[2]!) || (/^the exiled card$/i.test(m[2]!) && !b.card && !m[1]);
      const what = with_ ? ({ ref: 'exiled_with' } as Ref) : m[1] ? MOVED : (/^(?:it|that card|the exiled card)$/i.test(m[2]!) ? b.card : b.cards);
      if (!what) return null;
      const copy: EffectNode = { type: 'cast_copy_of', what, ...(/^a card/i.test(m[2]!) ? { amount: 1 } : {}), ...paid };
      return [...first, m[3] ? { type: 'repeat', times: m[3] === 'twice' ? 2 : 3, effects: [copy] } : copy];
    },
  ],
  // Donal: "Copy it, except the copy is a 1/1 Spirit in addition to its other types."; Fork: "Copy target instant or sorcery spell, except that the copy is red."
  [
    /^(You may c|C)opy (.+?), except (?:that )?(?:the copy|it) (.+?)\.( You may choose new targets for the copy\.)?$/s,
    (m, b) => {
      const what = parseObjectRef(m[2]!, b);
      const x = parseCopyExcept(`it ${m[3]!.replace(/^is (white|blue|black|red|green)$/, 'is $1')}`.replace(/^it is /, "it's "), b);
      const spec = what?.ref.ref === 'target' ? b.targets[what.ref.index] : undefined;
      if (!what || what.plural || !x || x.entersWith || (spec ? spec.filter?.zone !== 'stack' : what.ref.ref !== 'trigger_object')) return null;
      const copy: EffectNode = { type: 'copy_spell', what: what.ref, except: x, ...(m[4] ? { newTargets: true } : {}) };
      return [/^You/.test(m[1]!) ? { type: 'may', effects: [copy] } : copy];
    },
  ],
  // Nalfeshnee: "If it's a permanent spell, the copy gains haste and "At the beginning of the end step, sacrifice this permanent.""
  [
    /^If (?:it's|the copy is) a (?:permanent|creature) spell, (?:it|the copy) gains (.+?)\.?$/s,
    (m, b) => {
      const env = { ...b.env, ...(b.env.quotes ? { quotes: b.env.quotes.map((q) => q.replace(/this permanent/g, 'this creature')) } : {}) };
      const how = effectsOf(`Target creature gains ${m[1]}.`, new Binder(env));
      if (how?.length !== 1 || how[0]!.type !== 'modify') return null;
      return [{ type: 'if', cond: { type: 'is', of: COPIES, filter: { zone: 'stack', types: PERMANENTS } } as unknown as ConditionNode, effects: [JSON.parse(JSON.stringify({ ...how[0]!, what: COPIES }).replaceAll('sacrifice this creature', 'sacrifice this permanent')) as EffectNode] }];
    },
  ],
  // Zada: "Copy that spell for each other creature you control that the spell could target. Each copy targets a different one of those creatures."
  [
    /^(That player c|C)op(?:y|ies) (?:that spell|the spell|it|that ability) for each other (.+?) that (?:the|that) (?:spell|ability) could target\. Each copy targets a different one of those \w+\.$/,
    (m, b) => {
      const theirs = /^That/.test(m[1]!);
      const pf = parseFilter(m[2]!.replace(/ they control$/, ' you control'), b);
      const it = b.it?.ref === 'trigger_object' ? b.it : (b.named['that spell'] ?? null);
      if (!pf || pf.plural || !it || (theirs && !b.player)) return null;
      const { other: _o, ...filter } = pf.filter;
      const copy: EffectNode = { type: 'copy_spell', what: it, eachOther: filter };
      return [theirs ? { type: 'players_do', players: b.player!, effects: [copy] } : copy];
    },
  ],
  // Ivy: "You may copy that spell. The copy targets ~."
  [
    /^(You may c|C)opy that spell\. The copy targets (~|that token)\.$/,
    (m, b) => {
      const it = b.it?.ref === 'trigger_object' ? b.it : (b.named['that spell'] ?? null);
      if (!it) return null;
      const copy: EffectNode = { type: 'copy_spell', what: it, aim: m[2] === '~' ? { ref: 'self' } : CREATED };
      return [/^You/.test(m[1]!) ? { type: 'may', effects: [copy] } : copy];
    },
  ],
  // Volrath: "Until your next turn, ~ becomes a copy of target creature with a counter on it, except it's 7/5 and it has this ability."
  [
    /^(You may have )?(?:Until (end of turn|your next turn), )?(.+?)(?: each)? becomes? (?:a copy|copies) of (.+?)(?: until (end of turn|your next turn))?(?:, except (.+?))?\.$/s,
    (m, b) => {
      const until = LASTS[m[2] ?? m[5] ?? ''];
      if (!until || (m[2] && m[5])) return null;
      const made = becomes(m[3]!, m[4]!, until, m[6], b);
      return made && (m[1] ? [{ type: 'may', effects: made }] : made);
    },
  ],
  // Cytoshape: "Choose a nonlegendary creature on the battlefield."
  [
    /^Choose an? (.+?) on the battlefield\.$/,
    (m, b) => {
      const pf = parseFilter(m[1]!, b);
      return pf && !pf.plural && !pf.filter.zone ? [{ type: 'choose_object', filter: pf.filter }] : null;
    },
  ],
];

/** "Whenever you copy a spell", "… cast an instant or sorcery spell that targets only a single creature you control". */
export function copyTrigger(t: string, b: Binder): { trigger: TriggerNode; it: Ref; player: Ref } | null {
  const copied = /^you copy an? (.*?)spell$/.exec(t);
  if (copied) {
    const kind = copied[1]!.trim() ? parseFilter(`${copied[1]}spell`, b) : null;
    if (copied[1]!.trim() && (!kind || kind.plural)) return null;
    const { zone: _z, ...filter } = kind?.filter ?? {};
    return { trigger: { type: 'copies', who: 'you', filter } as unknown as TriggerNode, it: { ref: 'trigger_object' }, player: { ref: 'you' } };
  }
  const only = /^(you|a player|an opponent) casts? an? (.*?)spell that targets only (~|this creature|an? single (.+))$/.exec(t);
  if (only) {
    const kind = only[2]!.trim() ? parseFilter(`${only[2]}spell`, b) : null;
    if (only[2]!.trim() && (!kind || kind.plural)) return null;
    const { zone: _z, ...filter } = kind?.filter ?? {};
    const at = only[4] ? parseFilter(only[4], b) : null;
    if (only[4] && (!at || at.plural || at.filter.zone)) return null;
    const targets: TargetsFilter = { objects: at ? at.filter : { isSource: true }, only: true };
    b.named['that spell'] ??= { ref: 'trigger_object' };
    // Loki, God of Lies: "gain control of that creature" — the one it targets.
    if (at) for (const n of ['that creature', 'that permanent', `that ${only[4]!.replace(/ you control$| an opponent controls$/, '')}`]) b.named[n] = { ref: 'trigger_targeted' } as Ref;
    return {
      trigger: { type: 'cast', who: only[1] === 'you' ? 'you' : only[1] === 'an opponent' ? 'opponent' : 'any', filter, targets } as unknown as TriggerNode,
      it: { ref: 'trigger_object' },
      player: { ref: 'trigger_player' },
    };
  }
  return null;
}

/** "If you attacked this turn, you may have ~ enter as a copy of … . When you do, exile that card." */
export function copyLine(line: string, env: GrammarEnv): AbilityNode[] | null {
  const m = /^(?:If ([^,"]+), )?[Yy]ou may have ~ enter( tapped)?(?: the battlefield)? as a copy of (.+?)(?:, except (.+?))?\.(?: When you do, (.+\.))?$/s.exec(line);
  if (!m) return null;
  const b = new Binder(env);
  const filter = parseCopyCandidates(m[3]!, b);
  const condition = m[1] ? parseCondition(m[1], b) : undefined;
  const x = except(m[4], b);
  if (!filter || condition === null || !x) return null;
  let copyThen: TriggeredAbility | undefined;
  if (m[5]) {
    const c = new Binder(env);
    c.it = c.card = { ref: 'trigger_object' };
    c.named['the copied creature'] = c.named['that card'] = c.named['that creature'] = { ref: 'trigger_object' };
    const effects = effectsOf(m[5], c);
    if (!effects?.length || c.targets.length) return null;
    copyThen = { kind: 'triggered', text: `When you do, ${m[5]}`, trigger: { type: 'reflexive' }, effects } as unknown as TriggeredAbility;
  }
  return [{ kind: 'static', text: '', effect: { type: 'as_enters', choice: 'copy', filter, ...(condition ? { condition } : {}), ...(x.except ? { copyExcept: x.except } : {}), ...(m[2] ? { copyTapped: true } : {}), ...(copyThen ? { copyThen } : {}) } } as unknown as AbilityNode];
}

import type { AbilityNode, AmountExpr, ConditionNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { Binder } from './binder.js';
import { parseCount } from './amounts.js';
import { parseCondition } from './conditions.js';
import { parseKeywordList, parseObjectRef, parsePlayerRef } from './nouns.js';
import { all, choose, each, filterOf, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { cap, cards, CREATED, effectsOf, move, YOU, type Reader } from './whole.js';

/** Still further down the list of cards by how much they are played (after played.ts): sentences few cards have, made of what there is. */
export const node = (type: string, more: object = {}): EffectNode => ({ type, ...more }) as EffectNode;
export const cond = (type: string, more: object = {}): ConditionNode => ({ type, ...more }) as unknown as ConditionNode;
export const rule = (effect: object, text = ''): AbilityNode => ({ kind: 'static', text, effect }) as unknown as AbilityNode;
export const amountIs = (amount: object, op: string, n: number | AmountExpr | 'X'): ConditionNode => cond('amount', { amount, op, n });
export const triggered = (text: string, trigger: object, effects: EffectNode[], more: object = {}): AbilityNode => ({ kind: 'triggered', text, trigger, effects, ...more }) as unknown as AbilityNode;
export const EACH: Ref = { ref: 'each_player' };
export const SELF: Ref = { ref: 'self' };
export const IT: Ref = { ref: 'trigger_object' };
export const MOVED: Ref = { ref: 'moved_onto' };
export const LOOKED: Ref = { ref: 'looked_at' };
export const OPPONENT: Ref = { ref: 'chosen_opponent' };
export const CREATURE: ObjectFilter = { types: ['Creature'] };
export const whoseIs = (of: Ref): Ref => ({ ref: 'controller_of', of });
export const mv = (of: Ref): AmountExpr => ({ kind: 'stat', stat: 'mana_value', of });
/** The card revealed is still on top of the library. */
const THERE: ConditionNode = amountIs({ kind: 'count_of', of: LOOKED, filter: { zone: 'library' } }, 'ge', 1);
/** The target those words name, as chosen when the ability goes on the stack. */
export const target = (words: string, b: Binder): Ref | null => {
  const before = b.targets.length;
  const r = parseObjectRef(words, b)?.ref ?? null;
  return b.targets.length === before + 1 ? r : null;
};
/** What a text says after its first part, with "it", "that creature" and the like being this. */
export const about = (thing: Ref, text: string, b: Binder): EffectNode[] | null => {
  const c = b.clone();
  c.it = c.card = thing;
  c.named = { ...c.named, 'that creature': thing, 'that card': thing, 'that permanent': thing, 'that token': thing };
  const out = effectsOf(text, c);
  if (!out?.length) return null;
  b.adopt(c);
  return out;
};

/** So many counters, shared among things that aren't targets as it resolves. */
const shared = (many: string | AmountExpr, counter: string, among: string, b: Binder): EffectNode | null => {
  const n = typeof many !== 'string' ? many : /^that many$/i.test(many) ? (parseCount('that many', b) ?? { kind: 'event' }) : /^X$/.test(many) ? 'X' : (num(many) ?? null);
  const filter = filterOf(among, b);
  return n && filter && !/\btargets?\b/.test(among.replace(/ target player controls$/, '')) ? node('add_counters', { choose: filter, counter, amount: n, divided: true }) : null;
};

export const RARER: Reader[] = [
  // Aether Spike.
  [
    /^Choose target spell\. (You get (?:\{E\})+), then you may pay any amount of \{E\}\. Counter that spell unless its controller pays \{1\} for each \{E\} paid this way\.$/,
    (m, b) => {
      const get = effectsOf(`${m[1]}.`, b);
      const counter = effectsOf('Counter target spell unless its controller pays {X}.', b);
      return get?.length && counter?.length ? [...get, node('may_pay', { cost: '', energyX: true, effects: counter })] : null;
    },
  ],
  // Anzrag's Rampage.
  [
    /^(Destroy all .+?), then (exile the top X cards of your library, where X is .+?)\. You may put an? (.+? card) exiled this way onto the battlefield\. (It gains haste\. Return it to your hand at the beginning of the next end step\.)$/,
    (m, b) => {
      const [first, then] = [effectsOf(`${m[1]}.`, b), effectsOf(`${m[2]}.`, b)];
      const filter = cards(m[3]!, b);
      const after = about(MOVED, m[4]!, b);
      return first?.length && then?.length && filter && after
        ? [...first, ...then, choose({ ref: 'exiled_this_way' } as Ref, { filter, amount: 1, optional: true, then: [move(CREATED, 'battlefield'), ...after] })]
        : null;
    },
  ],
  // Attempted Murder: said the other way round.
  [/^For each (even|odd) result, ([^.]+)\.$/, (m, b) => effectsOf(`${m[2]} for each ${m[1]} result.`, b)],
  // Baral and Kari Zev.
  [
    /^(You may cast a spell) with lesser mana value that shares a card type with it (from your hand without paying its mana cost\..*)$/s,
    (m, b) => {
      const it = b.it;
      const out = effectsOf(`${m[1]} with mana value 1 or less ${m[2]}`, b);
      const cast = out?.[0] as { type?: string; filter?: ObjectFilter } | undefined;
      if (!it || cast?.type !== 'cast_among_free') return null;
      cast.filter = { manaValue: { op: 'lt', n: mv(it) }, sharesCardTypeWith: it } as unknown as ObjectFilter;
      return out;
    },
  ],
  // Battle for Bretagard.
  [
    /^Choose any number of artifact tokens and\/or creature tokens you control with different names\. For each of them, create a token that's a copy of it\.$/,
    () => [
      choose(all({ controller: 'you', token: true, types: ['Artifact', 'Creature'] }), { optional: true, distinctNames: true, then: [node('create_token', { amount: 1, copyOf: CREATED, who: YOU })] }),
    ],
  ],
  // Behemoth of Vault 0: what's destroyed is what the ability was aimed at.
  [
    /^You may pay an amount of \{E\} equal to (target .+?)'s mana value\. When you do, destroy that permanent\.$/,
    (m, b) => {
      const it = target(m[1]!, b);
      const then = triggered('When you do, destroy that permanent.', { type: 'reflexive' }, [node('destroy', { what: it })]);
      return it && [node('may_pay', { cost: '', energyX: true, xIs: mv(it), effects: [node('reflexive', { abilities: [then] })] })];
    },
  ],
  // Search for Blex.
  [
    /^Look at the top (\w+) cards of your library\. You may put any number of them into your hand and the rest into your graveyard\.(.*)$/s,
    (m, b) => {
      const n = num(m[1]!);
      const after = effectsOf(m[2], b);
      return !n || !after ? null : [node('dig', { amount: n, take: n, upTo: true, to: 'hand', rest: 'graveyard' }), ...after];
    },
  ],
  // Blood for Bones.
  [
    /^Return an? (.+? card) from your graveyard to the battlefield, then return another \1 from your graveyard to your hand\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      const mine = { zone: 'graveyard', owner: 'you', ...filter } as ObjectFilter;
      return (
        filter && [
          choose(all(mine), { amount: 1, then: [move(CREATED, 'battlefield')] }),
          choose(all({ ...mine, otherThan: CREATED } as ObjectFilter), { amount: 1, then: [move(CREATED, 'hand')] }),
        ]
      );
    },
  ],
  // Call for Aid (CR 508.1c, 701.21a).
  [
    /^You can't attack that player this turn\. You can't sacrifice those creatures this turn\.$/,
    (_m, b) => {
      const who = parsePlayerRef('that player', b);
      const those = b.named['those creatures'];
      const ban = rule({ type: 'attack_tax', banned: true, cost: '', who: 'chosen', filter: { types: ['Creature'], controller: 'you' } });
      return who && those ? [node('standing_rule', { until: 'eot', who, text: "You can't attack that player this turn.", abilities: [ban] }), node('modify', { what: those, rules: ['cant_be_sacrificed'], until: 'eot' })] : null;
    },
  ],
  // Discerning Financier.
  [
    /^Choose another player\. That player gains control of (target .+?)\.( .+)?$/,
    (m, b) => {
      const it = target(m[1]!, b);
      const after = effectsOf(m[2], b);
      return it && after && [node('choose_opponent'), node('gain_control', { what: it, to: OPPONENT, until: 'game' }), ...after];
    },
  ],
  // Endless Detour.
  [
    /^The owner of target spell, nonland permanent, or card in a graveyard (.+)$/,
    (m, b) => {
      const out = effectsOf(`The owner of target spell or nonland permanent ${m[1]}`, b);
      const spec = b.targets.at(-1);
      if (!out?.length || !spec?.filter?.anyOf) return null;
      spec.filter.anyOf.push({ zone: 'graveyard' });
      spec.text = 'target spell, nonland permanent, or card in a graveyard';
      return out;
    },
  ],
  // Etrata, the Silencer.
  [
    /^(.+? put a (\w+) counter on that card\.) That player loses the game if they own (\w+) or more exiled cards with \2 counters on them\. (.+)$/,
    (m, b) => {
      const who = parsePlayerRef('that player', b);
      const [first, last] = [effectsOf(m[1], b), effectsOf(m[4], b)];
      const owned: AmountExpr = { kind: 'cards', zone: 'exile', who: 'each', player: who!, filter: { counter: m[2]! } };
      return who && first?.length && last?.length ? [...first, node('if', { cond: amountIs(owned, 'ge', num(m[3]!) ?? 99), effects: [node('game_result', { result: 'lose', who })] }), ...last] : null;
    },
  ],
  // Fall of the First Civilization.
  [
    /^Each player chooses (\w+) (nonland permanents) they control\. Destroy all other \2\.$/,
    (m, b) => {
      const [n, pool] = [num(m[1]!), filterOf(m[2]!, b)];
      return n && pool ? [node('keep_choose', { who: each('each'), pool, count: n, destroy: true })] : null;
    },
  ],
  // Gerrard's Hourglass Pendant, Second Sunrise, Gerrard.
  [
    /^(You r|Each player r|R)eturns? to the battlefield (tapped )?all ([a-z, ]+?) cards in (your|their) graveyard that were put there from the battlefield this turn\.$/,
    (m) => {
      const types = m[3]!.split(/, and |, | and /).map(cap);
      if (types.some((t) => !/^(?:Artifact|Creature|Enchantment|Land|Planeswalker|Battle)$/.test(t)) || (m[4] === 'their') !== /^Each/.test(m[1]!)) return null;
      const filter = { zone: 'graveyard', ...(m[4] === 'your' ? { owner: 'you' } : {}), types, putThereThisTurn: 'battlefield' } as ObjectFilter;
      return [move(all(filter), 'battlefield', m[2] ? { tapped: true } : {})];
    },
  ],
  // Greenhouse: in other cards' words.
  [/^(Mill \w+ cards), then return (up to \w+ .+? cards) from among them to your hand\.$/i, (m, b) => effectsOf(`${m[1]}, then put ${m[2]} from among them into your hand.`, b)],
  // Hive Mind (CR 707.10c).
  [
    /^Each other player copies that spell\. Each of those players may choose new targets for their copy\.$/,
    (_m, b) => b.it && [node('players_do', { players: each('each', { except: whoseIs(b.it) }), effects: [node('copy_spell', { what: b.it, newTargets: true })] })],
  ],
  // Kaito, Dancing Shadow.
  [
    /^You may return one of them to its owner's hand\. If you do, (.+)$/,
    (m, b) => {
      const then = effectsOf(m[1], b);
      return then?.length ? [node('may_do', { effects: [choose(CREATED, { amount: 1, then: [move(CREATED, 'hand')] })], then })] : null;
    },
  ],
  [
    /^You may activate loyalty abilities of ~ twice this turn rather than only once\.$/,
    () => [node('modify', { what: SELF, rules: ['loyalty_twice'], until: 'eot' })],
  ],
  // Kiora, the Crashing Wave.
  [
    /^Until your next turn, prevent all damage that would be dealt to and dealt by (target .+)\.$/i,
    (m, b) => {
      const it = target(m[1]!, b);
      return it && [node('prevent', { amount: 'all', to: it, until: 'your_next_turn' }), node('prevent', { amount: 'all', by: it, until: 'your_next_turn' })];
    },
  ],
  // Mistbreath Elder; Shrieking Drake-like texts with a choice after it.
  [
    /^Return another (.+? you control) to its owner's hand\. If you do, (.+?)\. Otherwise, (.+)$/,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      const [then, no] = [about(SELF, `${m[2]}.`, b), about(SELF, m[3]!, b)];
      const any = amountIs({ kind: 'count', filter: { ...filter, other: true } }, 'ge', 1);
      return filter && then && no ? [node('if', { cond: any, effects: [choose(all({ ...filter, other: true }), { amount: 1, then: [move(CREATED, 'hand')] }), ...then], else: no })] : null;
    },
  ],
  // Pia's Revolution.
  [
    /^(Return .+?) unless (target opponent) has ~ deal (\d+) damage to them\.$/,
    (m, b) => {
      const effects = effectsOf(`${m[1]}.`, b);
      const payer = parsePlayerRef(m[2]!, b);
      return effects?.length && payer ? [node('unless_does', { payer, action: [node('deal_damage', { amount: Number(m[3]), to: payer })], effects })] : null;
    },
  ],
  // Protection Racket (the first opponent in turn order first, CR 101.4).
  [
    /^Repeat the following process for each opponent in turn order\. Reveal the top card of your library\. That player may pay life equal to that card's mana value\. If they do, exile that card\. Otherwise, put it into your hand\.$/i,
    () => [
      node('for_each', {
        players: each('opponents'),
        effects: [
          node('reveal_top_card'),
          node('unless_does', { payer: EACH, action: [node('lose_life', { amount: mv(LOOKED), who: EACH, paid: true })], effects: [move(LOOKED, 'hand')], then: [move(LOOKED, 'exile')] }),
        ],
      }),
    ],
  ],
  // Repay in Kind.
  [/^Each player's life total becomes the lowest life total among all players\.$/, () => [node('set_life', { who: each('each'), amount: { kind: 'life', who: each('each'), least: true } })]],
  // Sage of Hours.
  [
    /^For each (\w+) counters removed this way, take an extra turn after this one\.$/,
    (m) => {
      const n = num(m[1]!);
      return !n ? null : [node('repeat', { times: { kind: 'counters_removed', half: 'down', divisor: n }, effects: [node('extra_turn', { who: YOU })] })];
    },
  ],
  // Sigurd, Jarl of Ravensthorpe.
  [
    /^Put an? (.+?) counter on (target .+?) or remove one from it\.$/,
    (m, b) => {
      const it = target(m[2]!, b);
      const one = (type: string) => [node(type, { what: it, counter: m[1]!, amount: 1 })];
      return it && [node('choose_one', { labels: [`Put a ${m[1]} counter on it`, `Remove a ${m[1]} counter from it`], options: [one('add_counters'), one('remove_counters')] })];
    },
  ],
  // Sin Prodder.
  [
    /^Reveal the top card of your library\. Any opponent may have you put that card into your graveyard\. If a player does, ~ deals damage to that player equal to that card's mana value\. Otherwise, put that card into your hand\.$/i,
    () => [
      node('reveal_top_card'),
      node('for_each', { players: each('opponents'), effects: [node('if', { cond: THERE, effects: [node('may_do', { who: EACH, effects: [node('deal_damage', { amount: mv(LOOKED), to: EACH }), move(LOOKED, 'graveyard')] })] })] }),
      node('if', { cond: THERE, effects: [move(LOOKED, 'hand')] }),
    ],
  ],
  // Split Decision: which spell is said first.
  [
    /^(Will of the council — )?Choose (target .+? spell)\. (Starting with you, each player votes .+)$/s,
    (m, b) => {
      const it = target(m[2]!, b);
      return it && about(it, `${m[1] ?? ''}${m[3]!.replace(/\bthe spell\b/g, 'that spell')}`, b);
    },
  ],
  // Starving Revenant.
  [
    /^([Ss]urveil (\w+))\. Then for each card you put on top of your library, you draw a card and you lose (\d+) life\.$/,
    (m, b) => {
      const look = effectsOf(`${m[1]}.`, b);
      const kept = { kind: 'moved_this_way', how: 'library' } as AmountExpr;
      return look?.length ? [...look, node('repeat', { times: kept, effects: [node('draw', { amount: 1, who: YOU }), node('lose_life', { amount: Number(m[3]), who: YOU })] })] : null;
    },
  ],
  // The Akroan War (CR 508.1d, 611.2c).
  [
    /^Until your next turn, (creatures your opponents control) attack each combat if able\.$/i,
    (m) => {
      const text = `${cap(m[1]!)} attack each combat if able.`;
      return [node('standing_rule', { until: 'your_next_turn', text: m[0]!, abilities: [rule({ type: 'continuous', affected: all({ controller: 'opponent', ...CREATURE }), rules: ['attacks_each_combat'] }, text)] })];
    },
  ],
  // Ultimate Magic: Meteor.
  [
    /^For each opponent, choose an? (.+?) that player controls\. Destroy the chosen permanents\.$/i,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      return filter && [node('for_each', { players: each('opponents'), effects: [choose(all({ ...filter, controlledBy: EACH } as ObjectFilter), { amount: 1, mark: true })] }), node('destroy', { what: { ref: 'picked' } })];
    },
  ],
  // Attempted Murder: one creature, chosen as it is cast; what happens to it is said result by result.
  [
    /^Choose (target creature)\. (Roll X six-sided dice\.) (For each even result, .+? on) that creature\. (For each odd result, .+)$/,
    (m, b) => {
      const [roll, even, odd] = [effectsOf(m[2], b), effectsOf(`${m[3]} ${m[1]}.`, b), effectsOf(m[4], b)];
      return roll?.length && even?.length && odd?.length ? [...roll, ...even, ...odd] : null;
    },
  ],
  // Eventide's Shadow.
  [
    /^Remove any number of counters from among permanents on the battlefield\. (.+)$/,
    (m, b) => {
      const after = effectsOf(m[1], b);
      const on = all({ counter: 'any' } as ObjectFilter);
      return after?.length ? [choose(on, { optional: true, then: [node('remove_counters', { what: CREATED, amount: 999, upTo: true })] }), ...after] : null;
    },
  ],
  // Feast of the Victorious Dead, Blessing of Frost, Invoke Justice, Crashing Wave: shared out as it resolves.
  [
    /^(.+?),? (?:and|then) distribute (that many|\w+) (.+?) counters among any number of (.+?)\.$/i,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const rest = first?.length ? shared(m[2]!, m[3]!, m[4]!, b) : null;
      return rest && [...first!, rest];
    },
  ],
  [
    /^Distribute (X|\w+) (.+?) counters among any number of ([^,.]+?)(, where X is .+?)?\.$/i,
    (m, b) => {
      const n = m[4] ? parseCount(m[4].replace(/^, where X is /, ''), b) : m[1]!;
      const one = n && shared(n, m[2]!, m[3]!, b);
      return one ? [one] : null;
    },
  ],
  // Golden Guardian (CR 603.7c).
  [
    /^(.+?\.) When ~ dies this turn, (return (?:it|~) to the battlefield transformed under your control)\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const back = move(IT, 'battlefield', { transformed: true, under: 'you' });
      const ability = triggered(`When ~ dies this turn, ${m[2]}.`, { type: 'dies', subject: SELF }, [back]);
      return first?.length ? [...first, node('turn_trigger', { ability, once: true })] : null;
    },
  ],
  // Saffi Eriksdotter.
  [
    /^When (target .+?) is put into your graveyard this turn, return that card to the battlefield\.$/i,
    (m, b) => {
      const it = target(m[1]!, b);
      const ability = triggered(m[0]!, { type: 'dies', subject: it, while: cond('is', { of: IT, filter: { owner: 'you' } }) }, [move(IT, 'battlefield')]);
      return it && [node('turn_trigger', { ability, once: true })];
    },
  ],
  // Immortal Obligation (CR 701.15b, 611.2b).
  [
    /^(Return target .+? with an? (\w+) counter on it\.) For as long as that creature has an? \2 counter on it, it is goaded, can't attack you or a permanent you control, and can't block creatures you control\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const combat = { goaded: true, cantAttackYou: true, cantBlockOf: { controller: 'you' } };
      return first?.length ? [...first, node('modify', { what: MOVED, until: 'game', whileCounter: m[2]!, combat })] : null;
    },
  ],
  [
    /^Return (target .+? card) from an opponent's graveyard to the battlefield under their control with an? (\w+) counter on it\.$/,
    (m, b) => {
      const it = target(`${m[1]} from an opponent's graveyard`, b);
      return it && [move(it, 'battlefield', { counters: { [m[2]!]: 1 } })];
    },
  ],
  // Rootweaver Druid.
  [
    /^Each opponent may search their library for up to (\w+) (basic land) cards\. They each put one of those cards onto the battlefield tapped under your control and the rest onto the battlefield tapped under their control\. Then each player who searched their library this way shuffles\.$/i,
    (m, b) => {
      const [n, filter] = [num(m[1]!), cards(`${m[2]} card`, b)];
      const find = node('search', { filter: { ...filter, zone: 'library' }, amount: n, upTo: true, to: 'battlefield', tapped: true, who: EACH, split: { to: 'battlefield', tapped: true, under: YOU } });
      return n && filter ? [node('for_each', { players: each('opponents'), effects: [node('may_do', { who: EACH, effects: [find] })] })] : null;
    },
  ],
  // Soulfire Eruption: for the players among the targets and for the permanents.
  [
    /^Choose (any number of target creatures, planeswalkers, and\/or players)\. For each of them, exile the top card of your library, then ~ deals damage equal to that card's mana value to that permanent or player\. You may play the exiled cards until the end of your next turn\.$/,
    (_m, b) => {
      b.targets.push({ what: 'any', filter: { types: ['Creature', 'Planeswalker'] }, count: 100, upTo: true, text: 'any number of target creatures, planeswalkers, and/or players' } as unknown as (typeof b.targets)[number]);
      const it: Ref = { ref: 'target', index: b.targets.length - 1 };
      const each_ = (to: Ref) => [node('exile_top', { amount: 1, who: YOU, play: { mode: 'play', until: 'next_turn' } }), node('deal_damage', { amount: mv(MOVED), to })];
      return [node('for_each', { players: it, effects: each_(EACH) }), node('for_each', { objects: it, effects: each_({ ref: 'affected' }) })];
    },
  ],
  // Eventide's Shadow.
  [
    /^You draw cards and lose life equal to the number of counters removed this way\.$/,
    () => [node('draw', { amount: { kind: 'counters_removed' }, who: YOU }), node('lose_life', { amount: { kind: 'counters_removed' }, who: YOU })],
  ],
  // Ultimate Magic: Meteor.
  [
    /^(.+?\.) (If (?:this spell|~) was cast from exile), (for each opponent, choose .+? Destroy the chosen permanents\.)$/s,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const [when, then] = [parseCondition(m[2]!.replace(/^If /, ''), b), effectsOf(m[3], b)];
      return first?.length && when && then?.length ? [...first, node('if', { cond: when, effects: then })] : null;
    },
  ],
  // Izoni, Memory Vampire, Sample Collector, Lamplight Phoenix, Evidence Examiner, Incinerator of the Guilty (CR 701.59).
  [/^You may collect evidence (\d+)\.$/i, (m) => [node('may_do', { effects: [node('collect_evidence', { amount: Number(m[1]) })], then: [] })]],
  [
    /^You may collect evidence (\d+)\. If you do, (.+)$/is,
    (m, b) => {
      const then = effectsOf(m[2], b);
      return then?.length ? [node('may_do', { effects: [node('collect_evidence', { amount: Number(m[1]) })], then })] : null;
    },
  ],
  [
    /^You may collect evidence (\d+|X)\. (When you do, .+)$/is,
    (m, b) => {
      const then = effectsOf(`You may discard a card. ${m[2]}`, b)?.[0] as { type?: string; then?: EffectNode[] } | undefined;
      if (then?.type !== 'may_do' || !then.then?.length) return null;
      if (m[1] !== 'X') return [node('may_do', { effects: [node('collect_evidence', { amount: Number(m[1]) })], then: then.then })];
      const all_: AmountExpr = { kind: 'total_power', stat: 'mana_value', filter: { zone: 'graveyard', owner: 'you' } } as unknown as AmountExpr;
      return [node('may_do', { effects: [], then: [node('choose_number', { min: 0, max: all_, effects: [node('collect_evidence', { amount: 'X' }), ...then.then] })] })];
    },
  ],
  [
    /^You may exile (?:it|~) and collect evidence (\d+)\. If you do, return (?:this card|~) to the battlefield tapped\.$/i,
    (m) => [node('may_do', { effects: [move(SELF, 'exile'), node('collect_evidence', { amount: Number(m[1]) })], then: [move(SELF, 'battlefield', { tapped: true })] })],
  ],
  // Intellect Devourer: until it leaves (CR 610.3).
  [
    /^Each opponent exiles a card from their hand until ~ leaves the battlefield\.$/i,
    () => [node('players_do', { players: each('opponents'), effects: [node('choose_from_hand', { who: YOU, filter: {}, amount: 1, then: 'exile', until: 'source_leaves' })] })],
  ],
  // Legion's Initiative.
  [
    /^(Exile .+?\.) At the beginning of the next combat, return those cards to the battlefield under their owner's control and those creatures gain haste until end of turn\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const back = [move(MOVED, 'battlefield'), node('modify', { what: MOVED, until: 'eot', keywords: [{ id: 'haste' }] })];
      return first?.length ? [...first, node('delayed', { step: 'beginning_of_combat', effects: back })] : null;
    },
  ],
  // Nuka-Nuke Launcher.
  [
    /^Until the end of defending player's next turn, that player gets (\w+) (rad|poison|energy) counters whenever they cast a spell\.$/i,
    (m, b) => {
      const [who, n] = [parsePlayerRef('defending player', b), num(m[1]!)];
      const ability = triggered(`Whenever that player casts a spell, they get ${m[1]} ${m[2]} counters.`, { type: 'cast', who: 'chosen', filter: {} }, [node('get_counters', { who: { ref: 'trigger_player' }, counter: m[2]!, amount: n })]);
      return who && n ? [node('standing_rule', { until: 'end_of_their_next_turn', who, text: m[0]!, abilities: [ability] })] : null;
    },
  ],
  // Red Sun's Twilight: what was destroyed is copied as it last was (CR 608.2h).
  [
    /^(Destroy up to X target artifacts\.) If X is (\d+) or more, for each artifact destroyed this way, create a token that's a copy of it\. Those tokens gain haste\. Exile them at the beginning of the next end step\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const made = node('create_token', { amount: 1, copyOf: { ref: 'destroyed_this_way' }, copyEach: true, who: YOU });
      const after = [node('modify', { what: CREATED, until: 'game', keywords: [{ id: 'haste' }] }), node('delayed', { step: 'end', effects: [move(CREATED, 'exile')] })];
      return first?.length ? [...first, node('if', { cond: amountIs({ kind: 'x' }, 'ge', Number(m[2])), effects: [made, ...after] })] : null;
    },
  ],
  // Role Reversal (CR 110.4).
  [
    /^(Exchange control of two target permanents that share a )permanent( type\.)$/,
    (m, b) => {
      const out = effectsOf(`${m[1]}card${m[2]}`, b);
      const spec = b.targets.at(-1);
      if (!out?.length || !spec?.shareCardType) return null;
      spec.shareCardType = 'permanent';
      spec.text = 'two target permanents that share a permanent type';
      return out;
    },
  ],
  // Secret of Bloodbending (CR 723.1, 723.1a).
  [
    /^You control (target opponent) during their next combat phase\. If (?:this spell|~)'s additional cost was paid, you control that player during their next turn instead\.$/,
    (m, b) => {
      const who = parsePlayerRef(m[1]!, b);
      const paid = parseCondition("~'s additional cost was paid", b);
      return who && paid ? [node('if', { cond: paid, effects: [node('control_player', { who })], else: [node('control_player', { who, until: 'eoc' })] })] : null;
    },
  ],
  // TARDIS, Start the TARDIS, the Paths (CR 701.31a, 311.7: outside a Planechase game, nothing happens).
  [/^(?:You may )?(?:planeswalk|chaos ensues)\.$/i, () => [node('planeswalk')]],
  [
    /^(.+?),? and you may planeswalk\.$/i,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      return first?.length ? [...first, node('planeswalk')] : null;
    },
  ],
  // Unidentified Hovership.
  [/^The exiled card's owner manifests dread\.$/i, () => [node('manifest', { amount: 1, dread: true, who: { ref: 'owner_of', of: { ref: 'exiled_with' } } })]],
  // The Transformers: "Convert it. If you do, …" (read as transforming, CR 701.28a).
  [
    /^(Transform (?:~|it))\. If you do, (.+)$/is,
    (m, b) => {
      const [first, then] = [effectsOf(`${m[1]}.`, b), effectsOf(m[2], b)];
      return first?.length === 1 && first[0]!.type === 'transform' && then?.length ? [{ ...first[0]!, then } as EffectNode] : null;
    },
  ],
  // Blaster, Morale Booster.
  [
    /^Move X (.+?) counters from ~ onto another (target .+?)\.( .+)?$/,
    (m, b) => {
      const it = target(`another ${m[2]}`, b);
      const after = it && m[3] ? about(it, m[3].trim().replace(/^That artifact\b/, 'That permanent'), b) : [];
      return it && after && [node('move_counters', { from: SELF, to: it, counter: m[1]!, amount: 'X' }), ...after];
    },
  ],
  // Blitzwing, Cruel Tormentor.
  [
    /^(Target opponent loses life equal to .+?\.) If no life is lost this way, (.+)$/i,
    (m, b) => {
      const [first, then] = [effectsOf(m[1], b), effectsOf(m[2], b)];
      return first?.length && then?.length ? [...first, node('if', { cond: amountIs({ kind: 'life_lost' }, 'le', 0), effects: then })] : null;
    },
  ],
  // Blitzwing, Adaptive Assailant.
  [
    /^Choose ([a-z ]+) or ([a-z ]+) at random\. ~ gains that ability until end of turn\.$/i,
    (m, b) => {
      const one = effectsOf(`~ gains your choice of ${m[1]} or ${m[2]} until end of turn.`, b);
      return one?.length === 1 && one[0]!.type === 'choose_one' ? [{ ...one[0]!, random: true } as EffectNode] : null;
    },
  ],
  // Flamewar, Brash Veteran.
  [
    /^Exile that many cards from the top of your library face down\. Put an? (\w+) counter on each of them\.( .+)?$/i,
    (m, b) => {
      const after = effectsOf(m[2], b);
      const n = b.eventAmount ? ({ kind: 'event' } as AmountExpr) : null;
      return n && after && [node('exile_top', { amount: n, who: YOU, faceDown: true }), node('add_counters', { what: MOVED, counter: m[1]!, amount: 1 }), ...after];
    },
  ],
  // Megatron, Tyrant.
  [
    /^(~ deals .+ to target creature)\. If excess damage would be dealt to that creature this way, instead that damage is dealt to that creature's controller and you (.+)$/,
    (m, b) => {
      const [first, then] = [effectsOf(`${m[1]}. Excess damage is dealt to that creature's controller instead.`, b), effectsOf(m[2], b)];
      return first?.length && then?.length ? [...first, node('if', { cond: amountIs({ kind: 'excess_this_way' }, 'ge', 1), effects: then })] : null;
    },
  ],
  [
    /^(You may .+?\. When you do, ~ deals .+ to target creature)\. If excess damage would be dealt to that creature this way, instead that damage is dealt to that creature's controller and you (.+)$/,
    (m, b) => {
      const out = effectsOf(`${m[1]}. Excess damage is dealt to that creature's controller instead.`, b);
      const then = effectsOf(m[2], new Binder(b.env));
      const when = (out?.at(-1) as { then?: { type: string; abilities?: { effects?: EffectNode[] }[] }[] } | undefined)?.then?.find((x) => x.type === 'reflexive');
      if (!then?.length || !when?.abilities?.[0]?.effects) return null;
      when.abilities[0].effects.push(node('if', { cond: amountIs({ kind: 'excess_this_way' }, 'ge', 1), effects: then }));
      return out;
    },
  ],
  // Optimus Prime, Hero (CR 603.7c, 701.39).
  [
    /^(Bolster \w+)\. The chosen creature (gains .+? until end of turn)\. When that creature deals combat damage to a player this turn, (.+)$/i,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const gains = first?.length ? about(CREATED, `That creature ${m[2]}.`, b) : null;
      const then = gains && effectsOf(m[3], new Binder(b.env));
      const met = { type: 'deals_combat_damage', subject: all({ those: CREATED } as unknown as ObjectFilter), to: 'player' };
      return then?.length ? [...first!, ...gains!, node('turn_trigger', { ability: triggered(`When that creature deals combat damage to a player this turn, ${m[3]}`, met, then), once: true })] : null;
    },
  ],
  // Slicer, Hired Muscle.
  [
    /^You may have that player gain control of ~ until end of turn\. If you do, untap ~, goad it, and it can't be sacrificed this turn\. If you don't, (.+)$/i,
    (m, b) => {
      const who = parsePlayerRef('that player', b);
      const no = effectsOf(m[1]!.replace(/\bit\.$/, '~.'), b);
      const then = [node('untap', { what: SELF }), node('goad', { what: SELF }), node('modify', { what: SELF, rules: ['cant_be_sacrificed'], until: 'eot' })];
      return who && no?.length ? [node('may_do', { effects: [node('gain_control', { what: SELF, to: who, until: 'eot' })], then, else: no })] : null;
    },
  ],
  // Soundwave, Sonic Spy (CR 707.12).
  [
    /^Exile target instant or sorcery card with mana value equal to the damage dealt from their graveyard\. Copy it\. You may cast the copy without paying its mana cost\. If you do, (.+)$/i,
    (m, b) => {
      const then = effectsOf(m[1], b);
      const filter = { zone: 'graveyard', ownedBy: { ref: 'trigger_player' }, types: ['Instant', 'Sorcery'], manaValue: { op: 'eq', n: { kind: 'event' } } } as unknown as ObjectFilter;
      if (!then?.length || !b.eventAmount) return null;
      b.targets.push({ what: 'object', filter, text: 'target instant or sorcery card with mana value equal to the damage dealt from their graveyard' } as (typeof b.targets)[number]);
      const it: Ref = { ref: 'target', index: b.targets.length - 1 };
      return [move(it, 'exile'), node('cast_copy_of', { what: it }), node('if', { cond: cond('cast_this_way'), effects: then })];
    },
  ],
  // Ultra Magnus, Tactician.
  [
    /^You may put an? (.+? card) from your hand onto the battlefield tapped and attacking\. If you do, (.+?) at end of combat\.$/i,
    (m, b) => {
      const [filter, then] = [cards(m[1]!, b), effectsOf(`${m[2]}.`, b)];
      const put = node('choose_from_hand', { who: YOU, filter: filter!, amount: 1, then: 'battlefield', tapped: true, attacking: true });
      return filter && then?.length ? [node('may_do', { effects: [put], then: [node('delayed', { step: 'end_of_combat', effects: then })] })] : null;
    },
  ],
  [
    /^(Attacking creatures you control gain .+?\.) If those creatures have total power (\d+) or greater, (.+)$/i,
    (m, b) => {
      const [first, then] = [effectsOf(m[1], b), effectsOf(m[3], b)];
      const total = { kind: 'total_power', filter: { controller: 'you', combat: 'attacking', ...CREATURE } };
      return first?.length && then?.length ? [...first, node('if', { cond: amountIs(total, 'ge', Number(m[2])), effects: then })] : null;
    },
  ],
  // Fraying Omnipotence, Pox Plague (CR 107.1a).
  [
    /^Each player loses half their life, then discards half the cards in their hand, then sacrifices half the (.+?) they control of their choice\. Round (up|down) each time\.$/,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      const who = each('each');
      const half = { half: m[2] };
      return (
        filter && [
          node('lose_life', { amount: { kind: 'life', who: EACH, ...half }, who }),
          node('discard', { amount: { kind: 'cards', zone: 'hand', who: 'you', player: EACH, ...half }, who }),
          node('sacrifice_choice', { who, filter, amount: { kind: 'count', filter: { ...filter, controlledBy: EACH }, ...half } }),
        ]
      );
    },
  ],
  // Split the Party.
  [
    /^Choose target player\. Return half the (.+?) they control to their owner's hand, rounded (up|down)\.$/,
    (m, b) => {
      const who = parsePlayerRef('target player', b);
      const filter = { ...filterOf(m[1]!, b), controlledBy: who } as ObjectFilter;
      return who && [choose(all(filter), { amount: { kind: 'count', filter, half: m[2] }, then: [move(CREATED, 'hand')] })];
    },
  ],
  // Gerrard, Weatherlight Hero.
  [
    /^Exile it and (return to the battlefield (?:tapped )?all .+)$/i,
    (m, b) => {
      const back = b.it && effectsOf(m[1], b);
      return back?.length ? [move(b.it!, 'exile'), ...back] : null;
    },
  ],
  // Memory Vampire.
  [
    /^(.+?\.) Then (you may collect evidence .+)$/s,
    (m, b) => {
      const [first, then] = [effectsOf(m[1], b), effectsOf(m[2]!.replace(/\bdefending player's graveyard\b/, "that player's graveyard"), b)];
      return first?.length && then?.length ? [...first, ...then] : null;
    },
  ],
  // Celestial Convergence.
  [
    /^(Remove an? (\w+) counter from ~\.) If there are no \2 counters on ~, (the player with .+)$/i,
    (m, b) => {
      const [first, then] = [effectsOf(m[1], b), effectsOf(m[3], b)];
      return first?.length && then?.length ? [...first, node('if', { cond: cond('counters', { of: SELF, counter: m[2]!, max: 0 }), effects: then })] : null;
    },
  ],
  // Deadly Cover-Up.
  [
    /^(Destroy all .+?\.) (If evidence was collected), exile a card from an opponent's graveyard\. (Then search its owner's graveyard, hand, and library .+)$/s,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const when = parseCondition('evidence was collected', b);
      const c = new Binder(b.env);
      const rest = effectsOf(`Exile target card from an opponent's graveyard. ${m[3]!.replace(/^Then s/, 'S')}`, c)?.slice(1);
      if (!first?.length || !when || !rest?.length || c.targets.length !== 1) return null;
      const then = JSON.parse(JSON.stringify(rest), (_k, v) => (v && v.ref === 'target' ? MOVED : v)) as EffectNode[];
      return [...first, node('if', { cond: when, effects: [choose(all({ zone: 'graveyard', owner: 'opponent' }), { amount: 1, then: [move(CREATED, 'exile'), ...then] })] })];
    },
  ],
  // Porphyry Nodes, Drop of Honey, Purging Scythe.
  [
    /^(Destroy|~ deals (\d+) damage to) the creature with the least (power|toughness)\.( It can't be regenerated\.)? If two or more creatures are tied for least \3, you choose one of them\.$/i,
    (m) => {
      const least = { ...CREATURE, [m[3]!]: { op: 'eq', n: { kind: 'greatest', stat: m[3], least: true, filter: CREATURE } } } as unknown as ObjectFilter;
      const does = m[2] ? node('deal_damage', { amount: Number(m[2]), to: CREATED }) : node('destroy', { what: CREATED, ...(m[4] ? { noRegen: true } : {}) });
      return [choose(all(least), { amount: 1, then: [does] })];
    },
  ],
  // Wretched Banquet.
  [
    /^Destroy (target creature) if it has the least power or is tied for least power among creatures on the battlefield\.$/,
    (m, b) => {
      const it = target(m[1]!, b);
      const least = { kind: 'greatest', stat: 'power', least: true, filter: CREATURE } as unknown as AmountExpr;
      return it && [node('if', { cond: amountIs({ kind: 'stat', stat: 'power', of: it }, 'le', least), effects: [node('destroy', { what: it })] })];
    },
  ],
  // Witch-king, Bringer of Ruin.
  [
    /^Defending player sacrifices an? (creature) with the least power among \1s they control\.$/i,
    (_m, b) => {
      const who = parsePlayerRef('defending player', b);
      const least = { kind: 'greatest', stat: 'power', least: true, filter: { ...CREATURE, controlledBy: who } } as unknown as AmountExpr;
      return who && [node('sacrifice_choice', { who, filter: { ...CREATURE, power: { op: 'eq', n: least } }, amount: 1 })];
    },
  ],
  // Wild Dogs, Ghazbán Ogre; Loxodon Peacekeeper.
  [/^The player with the most life gains control of ~\.$/i, () => [node('gain_control', { what: SELF, to: each('each', { mostLife: true }), until: 'game' })]],
  [
    /^The player with the lowest life total gains control of ~\. If two or more players are tied for lowest life total, you choose one of them, and that player gains control of ~\.$/i,
    () => [node('choose_opponent', { anyPlayer: true, mostLife: 'least' }), node('gain_control', { what: SELF, to: OPPONENT, until: 'game' })],
  ],
  // Celestial Convergence (CR 104.4b).
  [
    /^The player with the highest life total wins the game\. If two or more players are tied for highest life total, the game is a draw\.$/i,
    () => {
      const most = each('each', { mostLife: true });
      const tied = amountIs({ kind: 'players', who: 'each', mostLife: true }, 'ge', 2);
      return [node('if', { cond: tied, effects: [node('game_result', { result: 'draw' })], else: [node('game_result', { result: 'win', who: most })] })];
    },
  ],
  // Suppression Ray.
  [
    /^(Tap all .+?\.) You may pay any amount of \{E\}\. If you do, choose up to that many creatures tapped this way\. Put a stun counter on each of them\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const what = (first?.[0] as { type?: string; what?: { ref?: string; filter?: ObjectFilter } } | undefined)?.what;
      if (first?.length !== 1 || !what?.filter) return null;
      const those = choose({ ref: 'tapped_this_way' } as unknown as Ref, { amount: 'X', optional: true, then: [node('add_counters', { what: CREATED, counter: 'stun', amount: 1 })] });
      return [...first, node('may_pay', { cost: '', energyX: true, effects: [those] })];
    },
  ],
  // Widespread Brutality.
  [
    /^([Aa]mass Zombies \w+), then the Army you amassed (.+)$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const then = first?.length ? about(CREATED, `That creature ${m[2]}`, b) : null;
      return then && [...first!, ...then];
    },
  ],
];

export const RARER_LINES: OtherWords[] = [
  // Aeve, Progenitor Ooze (CR 205.4a).
  [/^~ isn't legendary if it's a token\.$/, () => [rule({ type: 'continuous', affected: SELF, loseTypes: ['Legendary'], condition: cond('is', { of: SELF, filter: { token: true } }) })]],
  // Xantcha, Abby, Captive Audience (CR 110.2).
  [/^~ enters under the control of an opponent of your choice\.$/, () => [rule({ type: 'as_enters', choice: 'controller' })]],
  // Leonin Arbiter; Volrath's Curse, Lost in Thought (CR 116.2d).
  [
    /^(Players can't .+?\.) Any player may pay ((?:\{\w+\})+) for that player to ignore this effect until end of turn\.$/,
    (m) => [m[1]!, { kind: 'activated', text: `Any player may pay ${m[2]} for that player to ignore this effect until end of turn.`, cost: { mana: m[2]! }, special: true, anyPlayer: true, effects: [node('ignore_this')] } as unknown as AbilityNode],
  ],
  [
    /^(Enchanted creature can't attack or block, and its activated abilities can't be activated\.) (?:That creature's|Its) controller may (sacrifice a permanent of their choice|exile three cards from their graveyard) for that player to ignore this effect until end of turn\.$/,
    (m) => {
      const HOST: Ref = { ref: 'attached' };
      const pays = /^sacrifice/.test(m[2]!) ? { type: 'sacrifice', filter: {}, amount: 1 } : { type: 'exile_cards', from: 'graveyard', amount: 3 };
      return [
        {
          line: m[1]!,
          add: (a) => {
            if (a.kind !== 'static') return false;
            Object.assign(a.effect, { condition: cond('not', { cond: cond('ignored', { who: whoseIs(HOST) }) }) });
            return undefined;
          },
        },
        {
          kind: 'activated',
          text: `Enchanted creature's controller may ${m[2]} for that player to ignore this effect until end of turn.`,
          cost: { other: [pays] },
          special: true,
          anyPlayer: true,
          activateIf: cond('is', { of: HOST, filter: { controller: 'you' } }),
          effects: [node('ignore_this')],
        } as unknown as AbilityNode,
      ];
    },
  ],
  // Confusion in the Ranks (CR 601.2c): the one whose permanent entered chooses the target.
  [
    /^Whenever an artifact, creature, or enchantment enters, its controller chooses target permanent another player controls that shares a card type with it\. Exchange control of those permanents\.$/,
    (m) => {
      const theirs = whoseIs(IT);
      const filter = { sharesCardTypeWith: IT, controlledBy: each('each', { except: theirs }) };
      const targets = [{ what: 'object', filter, text: 'target permanent another player controls that shares a card type with it', chosenBy: theirs }];
      const entered = { type: 'enters', subject: all({ types: ['Artifact', 'Creature', 'Enchantment'] }) };
      return [triggered(m[0]!, entered, [node('exchange_control', { what: [IT, { ref: 'target', index: 0 }] })], { targets })];
    },
  ],
  // Galactus, Devourer of Worlds (CR 508.1d).
  [
    /^~ attacks an opponent with the most life among your opponents each combat if able( unless you control an? .+)?\.$/,
    (m) => [
      {
        line: `~ attacks each combat if able${m[1] ?? ''}.`,
        add: (a) => {
          if (a.kind !== 'static') return false;
          const e = a.effect as unknown as { rules?: string[]; combat?: object };
          delete e.rules;
          e.combat = { attacking: each('opponents', { mostLife: true }) };
          return undefined;
        },
      },
    ],
  ],
  // Godsend: one of all that block it, or of all it blocks.
  [
    /^(Whenever equipped creature blocks or becomes blocked by) one or more creatures, you may exile one of those creatures\.$/,
    (m) => [
      {
        line: `${m[1]} one or more creatures, draw a card.`,
        add: (a) => {
          if (a.kind !== 'triggered') return false;
          const met = all({ ...CREATURE, combatWithSource: 'either', combatWithAttached: true });
          a.effects = [choose(met, { amount: 1, optional: true, then: [move(CREATED, 'exile')] })];
          return undefined;
        },
      },
    ],
  ],
  // Tectonic Split.
  [
    /^As an additional cost to cast (?:this spell|~), sacrifice half the (.+? you control), rounded (up|down)\.$/,
    (m, _name, env) => {
      const filter = env && filterOf(m[1]!, new Binder(env));
      return filter && [rule({ type: 'additional_cost', cost: { type: 'sacrifice', filter, amount: { kind: 'count', filter, half: m[2] } } })];
    },
  ],
  // The Capitoline Triad.
  [
    /^Exile any number of (.+? cards) from your graveyard with total mana value (\d+) or greater: (.+)$/s,
    (m, _name, env) => {
      const b = env && new Binder(env);
      const filter = b && cards(m[1]!, b);
      const effects = filter && effectsOf(m[3], b);
      return effects?.length ? [{ kind: 'activated', text: m[0]!, cost: { other: [{ type: 'exile_cards', from: 'graveyard', filter, totalMV: Number(m[2]) }] }, effects } as unknown as AbilityNode] : null;
    },
  ],
  // Voracious Bibliophile; Arcee: how many it has.
  [
    /^(Whenever you cast a spell) (?:with (one or more) targets|that targets one or more (.+? you control)), (.*\bthat many\b.*)$/s,
    (m, _name, env) => {
      const b = env && new Binder(env);
      const filter = b && (m[3] ? filterOf(m[3], b) : null);
      if (!b || (m[3] && !filter)) return null;
      b.it = IT;
      b.eventAmount = true;
      const effects = effectsOf(m[4], b);
      const targets = m[3] ? { objects: filter } : { any: true };
      return effects?.length ? [triggered(m[0]!, { type: 'cast', who: 'you', filter: {}, targets }, effects)] : null;
    },
  ],
  // The Mimeoplasm (CR 614.12, 707.5).
  [
    /^As ~ enters, you may exile two creature cards from graveyards\. If you do, it enters as a copy of one of those cards with a number of additional \+1\/\+1 counters on it equal to the power of the other card\.$/,
    () => [rule({ type: 'as_enters', choice: 'copy', exile: true, filter: { zone: 'graveyard', types: ['Creature'] } })],
  ],
  // Scarlet Spider, Ben Reilly.
  [
    /^(If ~ was cast using web-slinging), (?:he|she|it) enters with X (\+1\/\+1 counters) on (?:him|her|it), where X is the mana value of the returned creature\.$/,
    (m) => [
      {
        line: `${m[1]}, it enters with two ${m[2]} on it.`,
        add: (a) => {
          if (a.kind !== 'static') return false;
          Object.assign(a.effect, { amount: 1, perEach: { kind: 'cost_lki', cost: 'returned', stat: 'mana_value' } });
          return undefined;
        },
      },
    ],
  ],
  // Blaster, Combat DJ: each of them nontoken.
  [
    /^Other nontoken artifact creatures and Vehicles you control have (modular \d+)\.$/,
    (m, _name, env) => {
      const given = env && parseKeywordList(m[1]!, new Binder(env), 'printed');
      const them = { controller: 'you', other: true, token: false, anyOf: [{ allTypes: ['Artifact', 'Creature'] }, { subtypes: ['Vehicle'] }] } as unknown as ObjectFilter;
      return given && [rule({ type: 'continuous', affected: all(them), keywords: given })];
    },
  ],
  // Goldbug, Humanity's Ally.
  [
    /^([A-Z][a-z]+) spells you control can't be countered\.$/,
    (m, _name, env) => {
      const filter = env && cards(`${m[1]} card`, new Binder(env));
      return filter?.subtypes ? [rule({ type: 'uncounterable', filter })] : null;
    },
  ],
  // Prowl, Stoic Strategist; Voltaic Visionary.
  [
    /^(Whenever a player plays|When you play) a card exiled with ~, (.+)$/s,
    (m, _name, env) => {
      const b = env && new Binder(env);
      if (!b) return null;
      b.it = IT;
      const effects = effectsOf(m[2], b);
      const who = m[1] === 'When you play' ? 'you' : 'any';
      const filter = { exiledWithSource: 'was' };
      return effects?.length ? [triggered(m[0]!, { type: 'either', of: [{ type: 'cast', who, filter }, { type: 'land_played', who, filter }] }, effects, b.targets.length ? { targets: b.targets } : {})] : null;
    },
  ],
  // Jetfire, Ingenious Scientist.
  [
    /^Remove one or more (\S+) counters from among (.+?): Target player adds that much \{C\}\. (This mana can't be spent .+?\.) (.+)$/s,
    (m, _name, env) => {
      const b = env && new Binder(env);
      const filter = b && filterOf(m[2]!, b);
      const mana = b && effectsOf(`Add {C}. ${m[3]}`, b);
      const who = b && parsePlayerRef('target player', b);
      const after = b && effectsOf(m[4], b);
      if (!filter || mana?.length !== 1 || !who || !after?.length) return null;
      const adds = { ...mana[0]!, times: { kind: 'x' } };
      return [
        {
          kind: 'activated',
          text: m[0]!,
          cost: { other: [{ type: 'remove_counters', counter: m[1]!, amount: 'X', filter }] },
          xMin: 1,
          targets: b.targets,
          effects: [node('players_do', { players: who, effects: [adds] }), ...after],
        } as unknown as AbilityNode,
      ];
    },
  ],
  // Divine Intervention (CR 104.4c).
  [
    /^When you remove the last (\w+) counter from ~, the game is a draw\.$/,
    (m) => [triggered(m[0]!, { type: 'last_counter_removed', counter: m[1]!, byYou: true }, [node('game_result', { result: 'draw' })])],
  ],
  // Surveillance Monitor, Evidence Examiner (CR 701.59a).
  [
    /^Whenever you collect evidence, (.+)$/s,
    (m) => [{ line: `Whenever you forage, ${m[1]}`, add: (a) => { if (a.kind !== 'triggered') return false; Object.assign(a.trigger, { kinds: ['collect_evidence'] }); return undefined; } }],
  ],
  // Brimaz, Blight of Oreskos.
  [
    /^(Whenever you cast an?) (\w+) creature or artifact creature (spell, .+)$/s,
    (m) => [
      {
        line: `${m[1]} creature ${m[3]}`,
        add: (a) => {
          if (a.kind !== 'triggered') return false;
          Object.assign(a.trigger, { filter: { anyOf: [{ types: ['Creature'], subtypes: [m[2]!] }, { allTypes: ['Artifact', 'Creature'] }] } });
          return undefined;
        },
      },
    ],
  ],
  // Fumiko the Lowblood (CR 702.45): X is counted as the ability resolves.
  [
    /^~ has (bushido|annihilator|afflict) X, where X is (.+)\.$/,
    (m, _name, env) => {
      const b = env && new Binder(env);
      const x = b && parseCount(m[2]!, b);
      const given = b && parseKeywordList(`${m[1]} 77`, b, 'printed');
      if (!x || given?.length !== 1) return null;
      const keywords = JSON.parse(JSON.stringify(given), (_k, v) => (v === 77 ? x : typeof v === 'string' ? v.replace('77', 'X') : v));
      return [rule({ type: 'continuous', affected: SELF, keywords })];
    },
  ],
  // Malignus.
  [/^Damage that would be dealt by ~ can't be prevented\.$/, () => [rule({ type: 'unpreventable', damage: { by: { isSource: true } } })]],
  // Marina Vendrell's Grimoire.
  [/^(You have no maximum hand size) and (don't lose the game for having 0 or less life)\.$/, (m) => [`${m[1]}.`, `You ${m[2]}.`]],
  // Umbris, Fear Manifest.
  [
    /^~ gets \+(\d+)\/\+(\d+) for each card your opponents own in exile\.$/,
    (m) => {
      const n = (times: string): AmountExpr => ({ kind: 'cards', zone: 'exile', who: 'opponents', times: Number(times) });
      return [rule({ type: 'continuous', affected: SELF, power: n(m[1]!), toughness: n(m[2]!) })];
    },
  ],
];

/** The same thing said in the words other cards use. */
export const RARER_REWORDED: readonly (readonly [RegExp, string | ((...m: string[]) => string)])[] = [
  // Fear of Burning Alive.
  [/\bdeals that amount of damage\b/, 'deals that much damage'],
  // Flamewar, Streetwise Operative.
  [/^Put all exiled cards you own with (\w+) counters on them into your hand\./, 'Return all cards you own in exile with $1 counters on them to your hand.'],
  // Search for Blex.
  [/\bfor each card you put into your hand this way\b/, 'for each card put into your hand this way'],
];

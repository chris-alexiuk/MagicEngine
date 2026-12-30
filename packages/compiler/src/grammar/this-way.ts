import type { AmountExpr, ConditionNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { parseCondition } from './conditions.js';
import { parseFilter } from './nouns.js';
import { parseAmount } from './words.js';
import { cardsLike } from './follow-on.js';
import { cap, CREATED, effectsOf, move, YOU, type Reader } from './whole.js';

/**
 * The last sentence of a card nearly read: it asks what was done "this way" — how many cards came back, who sacrificed, whether damage was dealt — or
 * about the target before. Read like those of follow-on.ts, after them.
 */
const EACH: Ref = { ref: 'each_player' } as Ref;
const PLAYERS: Ref = { ref: 'players', who: 'each' } as Ref;
const OPPONENTS: Ref = { ref: 'players', who: 'opponents' } as Ref;
const OPPONENT: Ref = { ref: 'chosen_opponent' } as Ref;
const SELF: Ref = { ref: 'self' };
const LOOKED: Ref = { ref: 'looked_at' };
const CREATURE = { types: ['Creature'] };
const all = (filter: object): Ref => ({ ref: 'all', filter }) as Ref;
const is = (of: Ref, filter: object, more: object = {}): ConditionNode => ({ type: 'is', of, filter, ...more }) as ConditionNode;
const amount = (a: object, op: 'ge' | 'le', n: number): ConditionNode => ({ type: 'amount', amount: a, op, n }) as ConditionNode;
const some = (a: object): ConditionNode => amount(a, 'ge', 1);
const not = (cond: ConditionNode): ConditionNode => ({ type: 'not', cond }) as unknown as ConditionNode;
const and = (...conds: ConditionNode[]): ConditionNode => ({ type: 'and', all: conds }) as unknown as ConditionNode;
const thisWay = (how: string, more: object = {}): AmountExpr => ({ kind: 'moved_this_way', how, ...more }) as AmountExpr;
const sum = (...parts: object[]): AmountExpr => ({ kind: 'sum', parts }) as AmountExpr;
const stat = (of: Ref, s: string, more: object = {}): AmountExpr => ({ kind: 'stat', stat: s, of, ...more }) as AmountExpr;
const count = (filter: object, more: object = {}): AmountExpr => ({ kind: 'count', filter, ...more }) as AmountExpr;
const when = (cond: ConditionNode, effects: EffectNode[]): EffectNode => ({ type: 'if', cond, effects });
const counters = (what: Ref, counter: string, n: unknown = 1): EffectNode => ({ type: 'add_counters', what, counter, amount: n }) as EffectNode;
const pick = (from: Ref, x: object, then: EffectNode[]): EffectNode => ({ type: 'choose_among', from, ...x, then }) as EffectNode;
const byThem = (players: Ref, effects: EffectNode[]): EffectNode => ({ type: 'players_do', players, effects });
const forPlayers = (players: Ref, effects: EffectNode[]): EffectNode => ({ type: 'for_each', players, effects });
const draw = (n: unknown, who: Ref = YOU): EffectNode => ({ type: 'draw', amount: n, who }) as EffectNode;
const loses = (n: unknown, who: Ref): EffectNode => ({ type: 'lose_life', amount: n, who }) as EffectNode;
const num = (w: string): number | null => {
  const n = parseAmount(w);
  return typeof n === 'number' ? n : null;
};
const lastTarget = (b: Binder): Ref | null => (b.targets.length ? { ref: 'target', index: b.targets.length - 1 } : null);
const damaged = some({ kind: 'damage_this_way' });
const permanents = (words: string, b: Binder): ObjectFilter | null => {
  const pf = parseFilter(words, b);
  return pf && !pf.filter.zone ? pf.filter : null;
};
const COLOR: Record<string, string> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };

export const THIS_WAY: Reader[] = [
  // Paradoxical Outcome: "Draw a card for each card returned to your hand this way."
  [/^Draw a card for each card returned to your hand this way\.$/, () => [draw(thisWay('returned', { filter: { owner: 'you' } }))]],
  // Chain Assassination: "Destroy target creature. If another creature died this turn, draw a card."
  [
    /^(Destroy target creature)\. If another creature died this turn, (.+)$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const then = first && effectsOf(cap(m[2]!), b);
      return then?.length ? [...first!, when(some(sum({ kind: 'happened', what: 'died', filter: CREATURE }, thisWay('graveyard', { ...CREATURE, times: -1 }))), then)] : null;
    },
  ],
  // Faller's Faithful: "destroy up to one other target creature. If that creature wasn't dealt damage this turn, its controller draws two cards."
  [
    /^(Destroy (?:up to one )?(?:other )?target creature)\. If that creature wasn't dealt damage this turn, its controller draws (\w+) cards?\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const what = first && lastTarget(b);
      const n = num(m[2]!);
      return what && n ? [{ type: 'if', cond: is(what, { damagedThisTurn: true }), effects: first!, else: [...first!, draw(n, { ref: 'controller_of', of: what } as Ref)] }] : null;
    },
  ],
  // Light of Judgment: "Destroy up to one Equipment attached to that creature."
  [
    /^Destroy up to one (Equipment|Aura) attached to that creature\.$/,
    (m, b) => {
      const what = lastTarget(b);
      return what && [pick(all({ subtypes: [m[1]], attachedToRef: what }), { amount: 1, optional: true }, [{ type: 'destroy', what: CREATED }])];
    },
  ],
  // Redcap Melee: "If a nonred permanent is dealt damage this way, you sacrifice a land."; Pathway Arrows: "If a colorless creature is dealt damage this
  // way, tap it."; Sonic Shrieker: "If a player is dealt damage this way, they discard a card." — of a spell or ability with one target.
  [
    /^If an? (player|(?:non(?:white|blue|black|red|green)|colorless) (?:permanent|creature)) is dealt damage this way, (.+)$/,
    (m, b) => {
      const what = lastTarget(b);
      if (!what || b.targets.length !== 1 || (b.targets[0]!.count ?? 1) !== 1) return null;
      if (m[1] === 'player') {
        const does = /^they discard (\w+) cards?\.$/.exec(m[2]!);
        const n = does && num(does[1]!);
        return n ? [when(damaged, [{ type: 'discard', amount: n, who: what }])] : null;
      }
      const [adj, noun] = m[1]!.split(' ');
      const like = { ...(adj === 'colorless' ? { colorless: true } : { notColors: [COLOR[adj!.slice(3)]] }), ...(noun === 'creature' ? CREATURE : {}) };
      const effects: EffectNode[] | null = m[2] === 'tap it.' ? [{ type: 'tap', what }] : effectsOf(cap(m[2]!), b);
      return effects?.length ? [when(and(damaged, is(what, like)), effects)] : null;
    },
  ],
  // Minion of Leshrac: "This creature deals 5 damage to you unless you …. If this creature deals damage to you this way, tap it."
  [/^If (?:~|it) deals damage to you this way, tap it\.$/, () => [when(damaged, [{ type: 'tap', what: SELF }])]],
  // Specter's Shriek: "If a nonblack card is exiled this way, exile a card from your hand."
  [
    /^If a non(white|blue|black|red|green) card is exiled this way, exile a card from your hand\.$/,
    (m) => [when(some(thisWay('exiled', { filter: { notColors: [COLOR[m[1]!]] } })), [{ type: 'choose_from_hand', who: YOU, filter: {}, amount: 1, then: 'exile' }])],
  ],
  // Mind Roots: "Put up to one land card discarded this way onto the battlefield tapped under your control."
  [
    /^Put up to (\w+) (\w+) cards? discarded this way onto the battlefield( tapped)? under your control\.$/,
    (m, b) => {
      const n = num(m[1]!);
      const filter = permanents(m[2]!, b);
      return n && filter ? [pick({ ref: 'discarded_this_way' }, { filter, amount: n, optional: true }, [move(CREATED, 'battlefield', { under: 'you', ...(m[3] ? { tapped: true } : {}) })])] : null;
    },
  ],
  // Memory Theft: "You may put a card that has an Adventure that player owns from exile into that player's graveyard."
  [
    /^You may put a card that has an Adventure that player owns from exile into that player's graveyard\.$/,
    (_m, b) => (b.player ? [pick(all({ zone: 'exile', hasAdventure: true, ownedBy: b.player }), { amount: 1, optional: true }, [move(CREATED, 'graveyard')])] : null),
  ],
  // Discerning Taste: "You gain life equal to the greatest power among creature cards put into your graveyard this way."; Shadowgrange Archfiend: "…
  // among creatures sacrificed this way."
  [
    /^You gain life equal to the greatest power among (creature cards put into your graveyard|creatures sacrificed) this way\.$/,
    (m) => [{ type: 'gain_life', amount: thisWay(m[1]!.startsWith('creatures') ? 'sacrificed' : 'graveyard', { ...CREATURE, stat: 'power', max: true }), who: YOU }],
  ],
  // Havoc Eater: "Put X +1/+1 counters on this creature, where X is the total power of creatures goaded this way."
  [
    /^Put X (\S+) counters on ~, where X is the total power of creatures goaded this way\.$/,
    (m, b) => {
      const of = lastTarget(b);
      return of && [counters(SELF, m[1]!, { kind: 'count_of', of, stat: 'power' })];
    },
  ],
  // Astarion's Thirst: "Put X +1/+1 counters on a commander creature you control, where X is the power of the creature exiled this way."
  [
    /^Put X (\S+) counters on (an? [^,]+? you control), where X is the power of the creature exiled this way\.$/,
    (m, b) => {
      const of = lastTarget(b);
      const filter = permanents(m[2]!.replace(/^an? /, ''), b);
      return of && filter && [pick(all(filter), { amount: 1 }, [counters(CREATED, m[1]!, stat(of, 'power'))])];
    },
  ],
  // Isildur's Fateful Strike: "If its controller has more than four cards in hand, they exile cards from their hand equal to the difference."
  [
    /^If its controller has more than (\w+) cards in hand, they exile cards from their hand equal to the difference\.$/,
    (m, b) => {
      const of = lastTarget(b);
      const n = num(m[1]!);
      const over = n && ({ kind: 'cards', zone: 'hand', who: 'you', plus: -n } as AmountExpr);
      return of && over ? [byThem({ ref: 'controller_of', of } as Ref, [when(some(over), [{ type: 'choose_from_hand', who: YOU, filter: {}, amount: over, then: 'exile' }])])] : null;
    },
  ],
  // Dimir Machinations: "Look at the top three cards of target player's library. Exile any number of those cards, then put the rest back in any order."
  [
    /^Look at the top (\w+) cards of (target player|target opponent)'s library\. Exile any number of those cards, then put the rest back in any order\.$/,
    (m, b) => {
      const n = num(m[1]!);
      const first = effectsOf(`Look at the top ${m[1]} cards of ${m[2]}'s library.`, b);
      const library = lastTarget(b);
      if (!n || first?.length !== 1 || !library) return null;
      return [...first, pick(LOOKED, { amount: n, optional: true }, [move(CREATED, 'exile')]), { type: 'reorder_top', library, amount: thisWay('exiled', { times: -1, plus: n }) }];
    },
  ],
  // Siphon Insight: "Look at the top two cards of target opponent's library. Exile one of them face down and put the other on the bottom of that library."
  [
    /^(Look at the top two cards of target opponent's library)\. Exile one of them face down and put the other on the bottom of that library\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      return first?.length === 1 ? [...first, pick(LOOKED, { amount: 1 }, [move(CREATED, 'exile', { faceDown: true })]), move(LOOKED, 'library', { position: 'bottom' })] : null;
    },
  ],
  // Wu Spy: "look at the top two cards of target player's library. Put one of them into their graveyard."
  [
    /^(Look at the top \w+ cards of target (?:player|opponent)'s library)\. Put one of them into (?:their|that player's) graveyard\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      return first?.length === 1 ? [...first, pick(LOOKED, { amount: 1 }, [move(CREATED, 'graveyard')])] : null;
    },
  ],
  // Marchesa, Dealer of Death: "you may pay {1}. If you do, look at the top two cards of your library. Put one of them into your hand and the other into
  // your graveyard." — all of it is what you pay for.
  [
    /^(You may pay \{[^.]+)\. If you do, (look at the top \w+ cards of your library\. (?:Put|You may reveal [^.]+\. Put) [^.]+\.)$/,
    (m, b) => {
      const then = effectsOf(cap(m[2]!), b);
      const pays = then?.length === 1 && then[0]!.type === 'dig' ? effectsOf(`${m[1]}. If you do, draw a card.`, b) : null;
      return pays?.length === 1 && pays[0]!.type === 'may_pay' ? [{ ...pays[0]!, effects: then! }] : null;
    },
  ],
  // Fold into Aether: "If that spell is countered this way, its controller may put a creature card from their hand onto the battlefield."
  [
    /^If that spell is countered this way, its controller may put an? (\w+) card from their hand onto the battlefield\.$/,
    (m, b) => {
      const of = lastTarget(b);
      const filter = permanents(m[1]!, b);
      if (!of || !filter) return null;
      return [when(some({ kind: 'countered_this_way' }), [byThem({ ref: 'controller_of', of } as Ref, [{ type: 'may', effects: [{ type: 'choose_from_hand', who: YOU, filter, amount: 1, then: 'battlefield' }] }])])];
    },
  ],
  // Emergent Sequence: "Put a +1/+1 counter on it for each land you had enter the battlefield under your control this turn."
  [
    /^Put an? (\S+) counter on it for each land you had enter the battlefield under your control this turn\.$/,
    (m, b) => (b.it ? [counters(b.it, m[1]!, { kind: 'entered_this_turn', filter: { types: ['Land'] } })] : null),
  ],
  // Xathrid Demon: "sacrifice a creature other than this creature, then each opponent loses life equal to the sacrificed creature's power. If you can't
  // sacrifice a creature, tap this creature and you lose 7 life."
  [
    /^(Sacrifice a creature other than ~), then ([^.]+)\. If you can't sacrifice a creature, (.+)$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}, then ${m[2]}.`, b);
      const cant = first?.[0]?.type === 'sacrifice_choice' ? effectsOf(cap(m[3]!), b) : null;
      return cant?.length ? [{ ...first![0]!, cant }, when(some(thisWay('sacrificed')), first!.slice(1))] : null;
    },
  ],
  // Strongarm Tactics: "Then each player who didn't discard a creature card this way loses 4 life."
  [
    /^Then each player who didn't discard an? (\w+) card this way loses (\w+) life\.$/,
    (m, b) => {
      const types = permanents(m[1]!, b)?.types;
      const n = num(m[2]!);
      return types && n ? [forPlayers(PLAYERS, [when(amount(thisWay('discarded', { types, controlledBy: EACH }), 'le', 0), [loses(n, EACH)])])] : null;
    },
  ],
  // Scythe Specter: "Each player who discarded a card with the greatest mana value among cards discarded this way loses life equal to that mana value."
  [
    /^Each player who discarded a card with the greatest mana value among cards discarded this way loses life equal to that mana value\.$/,
    () => {
      const most = (more: object) => thisWay('discarded', { stat: 'mana_value', max: true, ...more });
      return [forPlayers(PLAYERS, [when(and(some(thisWay('discarded', { controlledBy: EACH })), amount(sum(most({ controlledBy: EACH }), most({ times: -1 })), 'ge', 0)), [loses(most({}), EACH)])])];
    },
  ],
  // Turtles in Time: "Each player may shuffle their hand and graveyard into their library, then each player who does draws seven cards."
  [
    /^Each player may shuffle their hand and graveyard into their library, then each player who does draws (\w+) cards\.$/,
    (m) => {
      const n = num(m[1]!);
      return n ? [byThem(PLAYERS, [{ type: 'may', effects: [{ type: 'shuffle_zones', who: YOU, zones: ['hand', 'graveyard'] }, draw(n)] }])] : null;
    },
  ],
  // Kynaios and Tiro of Meletis: "Each player may put a land card from their hand onto the battlefield, then each opponent who didn't draws a card."
  [
    /^(Each player may put an? (\w+) card from their hand onto the battlefield), then each opponent who didn't draws a card\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const types = permanents(m[2]!, b)?.types;
      return first?.length && types ? [...first, forPlayers(OPPONENTS, [when(amount(thisWay('battlefield', { controlledBy: EACH }), 'le', 0), [draw(1, EACH)])])] : null;
    },
  ],
  // Worlds Within Worlds: "Then put all cards exiled this way into their owners' hands."
  [/^Then put all cards exiled this way into their owners' hands\.$/, () => [move({ ref: 'exiled_this_way' } as Ref, 'hand')]],
  // Infernal Offering: "Each player who sacrificed a creature this way draws two cards."
  [
    /^Each player who sacrificed a creature this way draws (\w+) cards\.$/,
    (m) => {
      const n = num(m[1]!);
      return n ? [forPlayers(PLAYERS, [when(some(thisWay('sacrificed', { ...CREATURE, controlledBy: EACH })), [draw(n, EACH)])])] : null;
    },
  ],
  // … "Choose an opponent. Return a creature card from your graveyard to the battlefield, then that player returns a creature card from their graveyard to
  // the battlefield."
  [
    /^Choose an opponent\. Return a creature card from your graveyard to the battlefield, then that player returns a creature card from their graveyard to the battlefield\.$/,
    () => {
      const back: EffectNode = { type: 'return_chosen', filter: CREATURE, amount: 1, to: 'battlefield' };
      return [{ type: 'choose_opponent' }, back, byThem(OPPONENT, [back])];
    },
  ],
  // Vengeful Villagers: "choose target creature an opponent controls. Tap it, then you may sacrifice an artifact or creature. If you do, put a stun counter
  // on the chosen creature."
  [
    /^(Choose target creature an opponent controls)\. Tap it, then (you may sacrifice [^.]+)\. If you do, put an? (\S+) counter on the chosen creature\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}. Tap it.`, b);
      const what = first && lastTarget(b);
      const may = what && effectsOf(`${cap(m[2]!)}. If you do, draw a card.`, b);
      return may?.length === 1 && may[0]!.type === 'may_do' ? [...first!, { ...may[0]!, then: [counters(what!, m[3]!)] }] : null;
    },
  ],
  // Urge to Feed: "You may tap any number of untapped Vampire creatures you control. If you do, put a +1/+1 counter on each of those Vampires."
  [
    /^You may tap any number of (untapped [^.]+? you control)\. If you do, put an? (\S+) counter on each of those \w+\.$/,
    (m, b) => {
      const filter = permanents(m[1]!, b);
      return filter && [pick(all(filter), { amount: 999, optional: true }, [{ type: 'tap', what: CREATED }, counters(CREATED, m[2]!)])];
    },
  ],
  // Omen of Fire: "Each player sacrifices a Plains or a white permanent of their choice for each white permanent they control."
  [
    /^Each player sacrifices a (Plains|Island|Swamp|Mountain|Forest) or an? (white|blue|black|red|green) permanent of their choice for each \2 permanent they control\.$/,
    (m) => {
      const colors = [COLOR[m[2]!]];
      return [{ type: 'sacrifice_choice', who: PLAYERS, filter: { anyOf: [{ subtypes: [m[1]] }, { colors }] }, amount: count({ colors, controlledBy: EACH }) }];
    },
  ],
  // Kogla and Yidaro: "Shuffle this card into your library from your graveyard, then draw a card."
  [/^Shuffle (?:this card|~) into your library from your graveyard, then draw a card\.$/, () => [move(SELF, 'library', { position: 'shuffle' }), draw(1)]],
  // Worldsoul's Rage: "Put up to X land cards from your hand and/or graveyard onto the battlefield tapped."
  [
    /^Put up to (\w+) (\w+) cards from your hand and\/or graveyard onto the battlefield( tapped)?\.$/,
    (m, b) => {
      const n = m[1] === 'X' ? 'X' : num(m[1]!);
      const filter = permanents(m[2]!, b);
      const from = all({ anyOf: ['hand', 'graveyard'].map((zone) => ({ zone, owner: 'you' })) });
      return n && filter ? [pick(from, { filter, amount: n, optional: true }, [move(CREATED, 'battlefield', { under: 'you', ...(m[3] ? { tapped: true } : {}) })])] : null;
    },
  ],
  // Lich-Knights' Conquest: "Sacrifice any number of artifacts, enchantments, and/or tokens. Return that many creature cards from your graveyard to the
  // battlefield."
  [/^Return that many creature cards from your graveyard to the battlefield\.$/, () => [{ type: 'return_chosen', filter: CREATURE, amount: thisWay('sacrificed'), to: 'battlefield' }]],
  // Rise and Shine: "Put four +1/+1 counters on each artifact that became a creature this way." — a noncreature artifact was asked for.
  [
    /^((Target|Each) noncreature artifact you control becomes a 0\/0 artifact creature)\. Put (\w+) (\S+) counters on each artifact that became a creature this way\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const n = num(m[3]!);
      const what = first?.length === 1 && first[0]!.type === 'modify' ? (first[0]!.what as Ref) : null;
      if (!what || !n) return null;
      if (m[2] === 'Target') return [...first!, counters(what, m[4]!, n)];
      // (Overloaded: those it finds before it changes them.)
      const it: Ref = { ref: 'affected' };
      return what.ref === 'all' ? [{ type: 'for_each', objects: what, effects: [{ ...first![0]!, what: it }, counters(it, m[4]!, n)] }] : null;
    },
  ],
  // Strength-Testing Hammer: "Then if it has the greatest power or is tied for greatest power among creatures on the battlefield, draw a card."
  [
    /^Then if it has the greatest power or is tied for greatest power among creatures on the battlefield, draw a card\.$/,
    (_m, b) => (b.it ? [when(amount(sum(stat(b.it, 'power'), { kind: 'greatest', stat: 'power', filter: CREATURE, times: -1 }), 'ge', 0), [draw(1)])] : null),
  ],
  // Auntie Ool, Cursewretch: "Whenever one or more -1/-1 counters are put on a creature, draw a card if you control that creature. If you don't control it,
  // its controller loses 1 life."
  [
    /^(Draw a card if you control that creature)\. If you don't control it, its controller loses (\w+) life\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const n = num(m[2]!);
      const cond = first?.length === 1 && first[0]!.type === 'if' ? (first[0]!.cond as ConditionNode & { of?: Ref }) : null;
      return cond?.of && n ? [...first!, when(not(cond), [loses(n, { ref: 'controller_of', of: cond.of } as Ref)])] : null;
    },
  ],
  // Davros, Dalek Creator: "Then each opponent who lost 3 or more life this turn faces a villainous choice — You draw a card, or that player discards a card."
  [
    /^Then each opponent who lost (\d+) or more life this turn (faces a villainous choice — .+)$/,
    (m, b) => {
      const choice = effectsOf(`Each opponent ${m[2]}`, b);
      const one = choice?.length === 1 && choice[0]!.type === 'for_each' ? choice[0]! : null;
      return one && [{ ...one, effects: [when(amount({ kind: 'life_this_turn', who: 'you', stat: 'lost', player: EACH }, 'ge', Number(m[1])), one.effects as EffectNode[])] }];
    },
  ],
  // Enlightened Confidant: "surveil 1. If you put a card with mana value less than or equal to the amount of life you gained this turn into your graveyard
  // this way, put that card into your hand."
  [
    /^(Surveil 1)\. If you put a card with mana value less than or equal to the amount of life you gained this turn into your graveyard this way, put that card into your hand\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const card: Ref = { ref: 'graveyard_this_way' };
      return first && [...first, when(is(card, { zone: 'graveyard', manaValue: { op: 'le', n: { kind: 'life_this_turn', who: 'you' } } }), [move(card, 'hand')])];
    },
  ],
  // Avatar Destiny: "Return this card to its owner's hand and up to one creature card milled this way to the battlefield under your control."
  [
    /^Return (?:this card|~) to its owner's hand and up to one (\w+) card milled this way to the battlefield under your control\.$/,
    (m, b) => {
      const filter = permanents(m[1]!, b);
      return filter && [move(SELF, 'hand'), pick({ ref: 'milled_this_way' }, { filter, amount: 1, optional: true }, [move(CREATED, 'battlefield', { under: 'you' })])];
    },
  ],
  // Blim, Comedic Genius: "Then each player loses life and discards cards equal to the number of permanents they control but don't own."
  [
    /^Then each player loses life and discards cards equal to the number of permanents they control but don't own\.$/,
    () => {
      const amount = count({ controller: 'you', owner: 'opponent' });
      return [byThem(PLAYERS, [loses(amount, YOU)]), byThem(PLAYERS, [{ type: 'discard', amount, who: YOU }])];
    },
  ],
  // Prowling Geistcatcher: "Whenever you sacrifice another creature, exile it. If that creature was a token, put a +1/+1 counter on this creature."
  [
    /^(Exile it)\. If that creature was a token, (.+)$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const what = first?.length === 1 ? (first[0]!.what as Ref | undefined) : undefined;
      if (what?.ref !== 'trigger_object') return null;
      const then = effectsOf(cap(m[2]!), b);
      return then?.length ? [when(is(what, { token: true }, { was: true }), then), ...first!] : null;
    },
  ],
  // Ecstatic Beauty: "Put four time counters on each of those cards that has suspend."
  [
    /^Put (\w+) time counters on each of those cards that has suspend\.$/,
    (m) => {
      const n = num(m[1]!);
      const it: Ref = { ref: 'affected' };
      return n ? [{ type: 'for_each', objects: CREATED, effects: [when(is(it, { zone: 'exile', keywords: ['suspend'] }), [counters(it, 'time', n)])] }] : null;
    },
  ],
  // Amareth, the Lustrous: "look at the top card of your library. If it shares a card type with that permanent, you may reveal that card and put it into
  // your hand."
  [
    /^Look at the top card of your library\. If it shares a card type with that permanent, you may reveal that card and put it into your hand\.$/,
    (_m, b) => {
      const it = b.it ?? b.named['that permanent'];
      return it ? [{ type: 'dig', amount: 1, take: 1, to: 'hand', filter: { sharesCardTypeWith: it }, rest: 'top', optional: true }] : null;
    },
  ],
  // Steamcore Scholar: "Then discard two cards unless you discard an instant or sorcery card or a creature card with flying."
  [
    /^(?:Then d|D)iscard (\w+) cards unless you discard an? ([^.]+? card) or an? (\w+ card with \w+)\.$/,
    (m, b) => {
      const n = num(m[1]!);
      const [one, other] = [cardsLike(m[2]!, b), cardsLike(m[3]!, b)];
      const discard = (x: object): EffectNode => ({ type: 'discard', who: YOU, ...x }) as EffectNode;
      return n && one && other ? [{ type: 'unless_does', payer: YOU, action: [discard({ amount: 1, filter: { anyOf: [one, other] } })], effects: [discard({ amount: n })] }] : null;
    },
  ],
  // Armored Kincaller: "you may reveal a Dinosaur card from your hand. If you do or if you control another Dinosaur, you gain 3 life."
  [
    /^(You may reveal an? \w+ card from your hand)\. If you do or if (you control [^,]+), (.+)$/,
    (m, b) => {
      const cond = parseCondition(m[2]!, b);
      const may = effectsOf(`${m[1]}. If you do, ${m[3]}`, b);
      const one = may?.length === 1 && may[0]!.type === 'may_do' && !may[0]!.else ? may[0]! : null;
      return cond && one && [{ ...one, else: [when(cond, one.then as EffectNode[])] }];
    },
  ],
  // Dismantle: "If that artifact had counters on it, put that many +1/+1 counters or charge counters on an artifact you control."
  [
    /^If that (\w+) had counters on it, put that many (\S+) counters or (\S+) counters on an? (\w+) you control\.$/,
    (m, b) => {
      const of = lastTarget(b);
      const filter = permanents(`${m[4]} you control`, b);
      if (!of || !filter) return null;
      const n = { kind: 'counters', of };
      const kinds = [m[2]!, m[3]!];
      return [when(some(n), [{ type: 'choose_one', labels: kinds.map((k) => `${cap(k)} counters`), options: kinds.map((k) => [pick(all(filter), { amount: 1 }, [counters(CREATED, k, n)])]) }])];
    },
  ],
  // Sorin, Ravenous Neonate: "Put a lifelink counter on it if you control a white permanent other than that creature or Sorin."
  [
    /^Put an? (\S+) counter on it if you control a (white|blue|black|red|green) permanent other than that creature or ~\.$/,
    (m, b) => {
      const it = lastTarget(b);
      const colors = [COLOR[m[2]!]];
      return it && [when(some(sum(count({ colors, controller: 'you', other: true }), { kind: 'count_of', of: it, filter: { colors, controller: 'you' }, times: -1 })), [counters(it, m[1]!)])];
    },
  ],
  // Death's Oasis: "Then return a creature card with lesser mana value than the creature that died from your graveyard to your hand."
  [
    /^Then return a creature card with lesser mana value than the creature that died from your graveyard to your hand\.$/,
    () => [{ type: 'return_chosen', filter: { ...CREATURE, manaValue: { op: 'le', n: stat({ ref: 'trigger_object' }, 'mana_value', { plus: -1 }) } }, amount: 1, to: 'hand' }],
  ],
  // Goblin Machinist: "Put the revealed cards on the bottom of your library in any order."; Nascent Metamorph: "Then that player puts all cards revealed
  // this way on the bottom of their library in a random order."
  [/^Put the revealed cards on the bottom of your library in any order\.$/, () => [move(LOOKED, 'library', { position: 'bottom', order: 'any' })]],
  [/^Then that player puts all cards revealed this way on the bottom of their library in a random order\.$/, () => [move(LOOKED, 'library', { position: 'bottom_random' })]],
  // Bone Mask: "The next time a source of your choice would deal damage to you this turn, prevent that damage. Exile cards from the top of your library
  // equal to the damage prevented this way."
  [
    /^(The next time a source of your choice would deal damage to you this turn, prevent that damage)\. Exile cards from the top of your library equal to the damage prevented this way\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      return first?.length === 1 && !first[0]!.then ? [{ ...first[0]!, then: [{ type: 'exile_top', amount: { kind: 'event' }, who: YOU }] }] : null;
    },
  ],
];

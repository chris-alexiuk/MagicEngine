import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import { Binder } from './binder.js';
import { namedToken } from './brim.js';
import { aimed, apart, like, PICKED, reflexive, said, stat, together, when } from './loose.js';
import { all, choose, each, filterOf, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, LOOKED, MOVED, mv, node, rule, SELF, triggered, whoseIs } from './rarer.js';
import { cap, CREATED, move, YOU, type Reader } from './whole.js';

/** The list by how much cards are played, after verge.ts: entries 1401 to 1700. */

const ref = (x: object): Ref => x as unknown as Ref;
const EXILED = ref({ ref: 'exiled_this_way' });
const ATTACHED = ref({ ref: 'attached' });
const MINE = { zone: 'graveyard', owner: 'you' };
/** A spec's filter with more asked of it, and its text. */
const also = (b: Binder, at: number, more: object, text: string): boolean => {
  const spec = b.targets[at] as unknown as { filter?: object; text: string } | undefined;
  if (spec) Object.assign(spec, { filter: { ...spec.filter, ...more }, text });
  return !!spec;
};
/** A line read with another effect than its own, which is given here. */
const doing = (line: string, effects: EffectNode[], text: string, more: object = {}) => ({
  line,
  add: (a: AbilityNode): void | false => (a.kind === 'triggered' || a.kind === 'activated' ? void Object.assign(a, { effects, text, ...more }) : false),
});
/** "As long as …, A. Otherwise, B." of the object it's attached to. */
const either = (is: object, yes: object, no: object, text: string): AbilityNode[] => [
  rule({ ...yes, condition: is }, text),
  rule({ ...no, condition: cond('not', { cond: is }) }, text),
];
const continuous = (more: object) => ({ type: 'continuous', affected: ATTACHED, ...more });

export const RIM: Reader[] = [
  // Advice from the Fae.
  [
    /^(Look at the top (\w+) cards of your library)\. If you control more creatures than each other player, put (\w+) of those cards into your hand\. Otherwise, put one of them into your hand\. Then put the rest on the bottom of your library in any order\.$/i,
    (m) => {
      const dig = (take: number) => [node('dig', { amount: num(m[2]!), take, to: 'hand', rest: 'bottom', order: 'any' })];
      return [when(cond('not', { cond: cond('opponent_has_more', { filter: CREATURE, by: 0 }) }), dig(num(m[3]!) ?? 0), dig(1))];
    },
  ],
  // Anurid Scavenger.
  [
    /^(Sacrifice ~) unless you put a card from your graveyard on the bottom of your library\.$/i,
    (m, b) => {
      const gone = said(m[1]!, b);
      return gone?.length ? [node('unless_does', { payer: YOU, action: [choose(all(like(MINE)), { amount: 1, then: [move(CREATED, 'library', { position: 'bottom' })] })], effects: gone })] : null;
    },
  ],
  // Arashin Sovereign.
  [
    /^You may put (?:it|~) on your choice of the top or bottom of its owner's library\.$/i,
    () => [node('may', { effects: [move(SELF, 'library', { position: 'choice', chooser: 'you' })] })],
  ],
  // Ardent Dustspeaker.
  [
    /^You may put an instant or sorcery card from your graveyard on the bottom of your library\. If you do, (exile the top \w+ cards of your library\. You may play those cards this turn)\.$/i,
    (m, b) => {
      const then = said(cap(m[1]!), b);
      return then?.length ? [choose(all(like({ ...MINE, types: ['Instant', 'Sorcery'] })), { amount: 1, optional: true, then: [move(CREATED, 'library', { position: 'bottom' }), ...then] })] : null;
    },
  ],
  // Bison Whistle.
  [
    /^(Look at the top card of your library)\. If it's an? (\w+) card, you may put it onto the battlefield\. If it's a creature card, you may reveal it and put it into your hand\. Otherwise, you may put it into your graveyard\.$/i,
    (m) => {
      const is = (filter: object) => cond('is', { of: LOOKED, filter: { ...filter, zone: 'library' } });
      const may = (to: string) => [node('may', { effects: [move(LOOKED, to)] })];
      return [node('look_at_top', { amount: 1, who: YOU }), when(is({ subtypes: [m[2]!] }), may('battlefield')), node('dig', { amount: 1, take: 1, to: 'hand', filter: CREATURE, rest: 'top', optional: true }), when(is({ notTypes: ['Creature'] }), may('graveyard'))];
    },
  ],
  // Breaking Wave.
  [
    /^Simultaneously untap all tapped creatures and tap all untapped creatures\.$/i,
    () => {
      const it: Ref = { ref: 'affected' };
      return [node('for_each', { objects: all(like(CREATURE)), effects: [when(cond('is', { of: it, filter: { tapped: true } }), [node('untap', { what: it })], [node('tap', { what: it })])] })];
    },
  ],
  // Carnage Interpreter.
  [
    /^(Discard your hand), then investigate (\w+) times\.$/i,
    (m, b) => {
      const [drop, clue] = [said(m[1]!, b), said('Investigate', b)];
      return drop?.length && clue?.length ? [...drop, node('repeat', { times: num(m[2]!) ?? 1, effects: clue })] : null;
    },
  ],
  // Celestial Kirin.
  [/^Destroy all permanents with that spell's mana value\.$/i, () => [node('destroy', { what: all(like({ manaValue: { op: 'eq', n: mv(IT) } })) })]],
  // Skyfire Kirin.
  [
    /^(You may gain control of target creature) with that spell's mana value (until end of turn)\.$/i,
    (m, b) => {
      const at = b.targets.length;
      const take = said(`${m[1]} ${m[2]}`, b);
      return take?.length && also(b, at, { manaValue: { op: 'eq', n: mv(IT) } }, "target creature with that spell's mana value") ? take : null;
    },
  ],
  // Cerebral Eruption.
  [
    /^Target opponent reveals the top card of their library\. ~ deals damage equal to the revealed card's mana value to that player and each creature that player controls\. If a land card is revealed this way, (return ~ to its owner's hand)\.$/i,
    (m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      const back = said(m[1]!, b);
      const hit = (to: Ref) => node('deal_damage', { amount: mv(LOOKED), to });
      return back?.length
        ? [node('look_at_top', { amount: 1, who, reveal: true }), hit(who), hit(all(like({ ...CREATURE, controlledBy: who }))), when(cond('is', { of: LOOKED, filter: { types: ['Land'] } }), back)]
        : null;
    },
  ],
  // Check for Traps, Soul Search.
  [
    /^(Target opponent reveals their hand\. You choose a nonland card from it\. Exile that card)\. If (an instant card or a card with flash is exiled this way|the card's mana value is (\d+) or less), (.+?)\.(?: Otherwise, (.+)\.)?$/i,
    (m, b) => {
      const at = b.targets.length;
      const take = said(m[1]!, b);
      const c = Object.assign(b.clone(), { player: { ref: 'target', index: at } as Ref });
      const [then, or] = [said(m[4]!, c), m[5] ? said(m[5], c) : []];
      const filter = m[3] ? { manaValue: { op: 'le', n: Number(m[3]) } } : { anyOf: [{ types: ['Instant'] }, { keywords: ['flash'] }] };
      const is = amountIs({ kind: 'count_of', of: EXILED, filter }, 'ge', 1);
      return take?.length && then?.length && or ? [...take, or.length ? when(is, then, or) : when(is, then)] : null;
    },
  ],
  // Clash of Elements.
  [
    /^Choose target nonland permanent\. Its owner may put it on top of their library\. If they do, ~ deals (\d+) damage to them\. If they didn't put the card on top of their library, they put it on the bottom\.$/i,
    (m, b) => {
      const what = aimed(b, { what: 'object', filter: { notTypes: ['Land'] }, text: 'target nonland permanent' });
      const who = ref({ ref: 'owner_of', of: what });
      const put = (position: string) => move(what, 'library', { position });
      return [node('may_do', { who, effects: [put('top')], then: [node('deal_damage', { amount: Number(m[1]), to: who })], else: [put('bottom')] })];
    },
  ],
  // Concussive Bolt.
  [
    /^(~ deals \d+ damage to target player or planeswalker)\. If you control three or more artifacts, creatures controlled by that player or by that planeswalker's controller can't block this turn\.$/i,
    (m, b) => {
      const at = b.targets.length;
      const hit = said(m[1]!, b);
      const theirs = all(like({ ...CREATURE, controlledBy: ref({ ref: 'player_or_controller', of: { ref: 'target', index: at } }) }));
      return hit?.length ? [...hit, when(cond('count', { who: 'you', filter: { types: ['Artifact'] }, min: 3 }), [node('modify', { what: theirs, rules: ['cant_block'], until: 'eot' })])] : null;
    },
  ],
  // Cone of Flame.
  [
    /^~ deals (\d+) damage to any target, (\d+) damage to another target, and (\d+) damage to a third target\.$/i,
    (m, b) => ['any target', 'another target', 'another target, a third'].map((text, i) => node('deal_damage', { amount: Number(m[i + 1]), to: aimed(b, { what: 'any', text }) })),
  ],
  // Daghatar the Adamant.
  [
    /^Move a \+1\/\+1 counter from target creature onto a second target creature\.$/i,
    (_m, b) => {
      const [from, to] = ['target creature', 'another target creature'].map((text) => aimed(b, { what: 'object', filter: CREATURE, text }));
      return [node('move_counters', { from, to, counter: '+1/+1', amount: 1 })];
    },
  ],
  // Eye of Doom.
  [
    /^Each player chooses a nonland permanent and puts an? (\w+) counter on it\.$/i,
    (m) => [node('for_each', { players: each('each'), effects: [choose(all(like({ notTypes: ['Land'] })), { amount: 1, chooser: EACH, then: [node('add_counters', { what: CREATED, counter: m[1]!, amount: 1 })] })] })],
  ],
  // Forgestoker Dragon.
  [
    /^(~ deals \d+ damage to target creature)\. That creature can't block this combat\.$/i,
    (m, b) => {
      const it: Ref = { ref: 'target', index: b.targets.length };
      const hit = said(m[1]!, b);
      return hit?.length ? [...hit, node('modify', { what: it, rules: ['cant_block'], until: 'eoc' })] : null;
    },
  ],
  // Fractured Loyalty.
  [
    /^That spell or ability's controller gains control of that creature\.$/i,
    () => [node('gain_control', { what: { ref: 'trigger_targeted' }, to: { ref: 'trigger_player' } })],
  ],
  // Gideon's Triumph.
  [
    /^Target opponent sacrifices a creature of their choice that attacked or blocked this turn\. If you control an? (\w+) planeswalker, that player sacrifices two of those creatures of their choice instead\.$/i,
    (m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      const lose = (amount: number) => [node('sacrifice_choice', { who, filter: { ...CREATURE, anyOf: [{ attackedThisTurn: true }, { blockedThisTurn: true }] }, amount })];
      return [when(cond('count', { who: 'you', filter: { subtypes: [m[1]!], types: ['Planeswalker'] }, min: 1 }), lose(2), lose(1))];
    },
  ],
  // Global Ruin.
  [
    /^Each player chooses from the lands they control a land of each basic land type, then sacrifices the rest\.$/i,
    () => [node('keep_choose', { who: each('each'), pool: { types: ['Land'] }, slots: ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].map((t) => ({ subtypes: [t] })) })],
  ],
  // Goblin Flectomancer.
  [
    /^You may change the targets of target instant or sorcery spell\.$/i,
    (_m, b) => [node('may', { effects: [node('retarget', { what: aimed(b, { what: 'object', filter: { zone: 'stack', types: ['Instant', 'Sorcery'] }, text: 'target instant or sorcery spell' }), change: true })] })],
  ],
  // Goblin Vandal.
  [
    /^You may pay ((?:\{\w+\})+)\. If you do, (destroy target artifact defending player controls) and (?:~|this creature) assigns no combat damage this turn\.$/i,
    (m, b) => {
      const gone = said(cap(m[2]!), b);
      return gone?.length ? [node('may_pay', { cost: m[1]!, effects: [...gone, node('modify', { what: SELF, rules: ['assigns_no_combat_damage'], until: 'eot' })] })] : null;
    },
  ],
  // Graceful Takedown.
  [
    /^Any number of target enchanted creatures you control and up to one other target creature you control each deal damage equal to their power to target creature you don't control\.$/i,
    (_m, b) => {
      const mine = { ...CREATURE, controller: 'you' };
      const those = aimed(b, { what: 'object', filter: { ...mine, enchanted: true }, count: 100, upTo: true, text: 'any number of target enchanted creatures you control' });
      const other = aimed(b, { what: 'object', filter: mine, upTo: true, text: 'up to one other target creature you control' });
      const to = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'not_you' }, text: "target creature you don't control" });
      return [node('each_deals', { from: together(those, other), stat: 'power', to })];
    },
  ],
  // Greensleeves.
  [/^Create an? (Giant Badger) token\.$/, (m, b) => { const t = namedToken(m[1]!, b); return t && [t]; }],
  // Grim Captain's Call.
  [
    /^Return an? (\w+) card from your graveyard to your hand, then do the same for (\w+), (\w+), and (\w+)\.$/i,
    (m) => m.slice(1, 5).map((t) => choose(all(like({ ...MINE, subtypes: [t] })), { amount: 1, then: [move(CREATED, 'hand')] })),
  ],
  // Grime Gorger.
  [
    /^Exile up to one card of each card type from defending player's graveyard\. Put a \+1\/\+1 counter on (?:it|~) for each card exiled this way\.$/i,
    () => {
      const one = (type: string) => choose(all(like({ zone: 'graveyard', ownedBy: { ref: 'trigger_player' }, types: [type], notPicked: true })), { amount: 1, optional: true, mark: true });
      const types = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery'];
      return [...types.map(one), move(PICKED, 'exile'), node('add_counters', { what: SELF, counter: '+1/+1', amount: { kind: 'moved_this_way', how: 'exiled' } })];
    },
  ],
  // Guardian of the Ages.
  [/^(?:It|~) loses defender and gains trample\.$/i, () => [node('modify', { what: SELF, loseKeywords: ['defender'], keywords: [{ id: 'trample' }], until: 'game' })]],
  // Harsh Justice.
  [
    /^This turn, whenever an attacking creature deals combat damage to you, it deals that much damage to its controller\.$/i,
    (m) => {
      const back = node('deal_damage', { amount: { kind: 'event' }, from: IT, to: whoseIs(IT) });
      return [node('turn_trigger', { ability: triggered(m[0]!, { type: 'deals_combat_damage', subject: all(like({ ...CREATURE, combat: 'attacking' })), to: 'you' }, [back]) })];
    },
  ],
  // Hazoret's Undying Fury.
  [
    /^(Shuffle your library), then (exile the top \w+ cards)\. (You may cast any number of spells .+ from among them without paying their mana costs)\. (Lands you control don't untap during your next untap step)\.$/i,
    (m, b) => {
      const parts = [said(m[1]!, b), said(`${cap(m[2]!)} of your library. ${m[3]}`, b), said(m[4]!, b)];
      return parts.every((x) => x?.length) ? (parts.flat() as EffectNode[]) : null;
    },
  ],
  // Heartmender.
  [
    /^Remove a (\S+) counter from each creature you control\.$/i,
    (m) => [node('remove_counters', { what: all(like({ ...CREATURE, controller: 'you' })), counter: m[1]!, amount: 1 })],
  ],
  // Horn of Plenty.
  [
    /^They may pay ((?:\{\w+\})+)\. If the player does, they draw a card at the beginning of the next end step\.$/i,
    (m) => {
      const who = ref({ ref: 'trigger_player' });
      return [node('may_pay', { payer: who, cost: m[1]!, effects: [node('delayed', { step: 'end', effects: [node('draw', { amount: 1, who })] })] })];
    },
  ],
  // Hunted Nightmare.
  [
    /^Target opponent puts an? (\w+) counter on a creature they control\.$/i,
    (m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      return [choose(all(like({ ...CREATURE, controlledBy: who })), { amount: 1, chooser: who, then: [node('add_counters', { what: CREATED, counter: m[1]!, amount: 1 })] })];
    },
  ],
  // Ichorid.
  [
    /^You may exile an? (\w+) creature card other than (?:~|this card) from your graveyard\. If you do, return (?:~|this card) to the battlefield\.$/i,
    (m, b) => {
      const f = filterOf(`${m[1]} creature`, b);
      return f && [choose(all(like({ ...f, ...MINE, other: true })), { amount: 1, optional: true, then: [move(CREATED, 'exile'), move(SELF, 'battlefield')] })];
    },
  ],
  // Imaginary Threats.
  [
    /^(Creatures target opponent controls attack this turn if able)\. During that player's next untap step, creatures they control don't untap\.$/i,
    (m, b) => {
      const who: Ref = { ref: 'target', index: b.targets.length };
      const go = said(m[1]!, b);
      return go?.length ? [...go, node('skip_untap', { what: all(like({ ...CREATURE, controlledBy: who })) })] : null;
    },
  ],
  // Imminent Doom.
  [
    /^~ deals that much damage to any target\. Then put an? (\w+) counter on ~\.$/i,
    (m, b) => [
      node('deal_damage', { amount: mv(IT), to: aimed(b, { what: 'any', text: 'any target' }) }),
      node('add_counters', { what: SELF, counter: m[1]!, amount: 1 }),
    ],
  ],
  // Invasive Surgery.
  [
    /^(Counter target sorcery spell)\. If there are four or more card types among cards in your graveyard, search the graveyard, hand, and library of that spell's controller for any number of cards with the same name as that spell, exile those cards, then that player shuffles\.$/i,
    (m, b) => {
      const all_ = said(`${m[1]}. Search its controller's graveyard, hand, and library for any number of cards with the same name as that spell and exile them. Then that player shuffles`, b);
      return all_ && all_.length > 1 ? [all_[0]!, when(cond('graveyard', { op: 'ge', n: 4, cardTypes: true }), all_.slice(1))] : null;
    },
  ],
  // Jagged Poppet.
  [/^That player discards cards equal to the damage\.$/i, () => [node('discard', { amount: { kind: 'event' }, who: { ref: 'trigger_player' } })]],
  // Kazandu Stomper.
  [
    /^Return up to (\w+) lands you control to their owner's hand\.$/i,
    (m) => [choose(all(like({ types: ['Land'], controller: 'you' })), { amount: num(m[1]!) ?? 0, optional: true, then: [move(CREATED, 'hand')] })],
  ],
  // Laccolith Rig.
  [
    /^You may have it deal damage equal to its power to target creature\. If you do, the first creature assigns no combat damage this turn\.$/i,
    (_m, b) => {
      const to = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      return [node('may', { effects: [node('deal_damage', { amount: stat(IT, 'power'), from: IT, to }), node('modify', { what: IT, rules: ['assigns_no_combat_damage'], until: 'eot' })] })];
    },
  ],
  // Lava Blister.
  [
    /^(Destroy target nonbasic land) unless its controller has ~ deal (\d+) damage to them\.$/i,
    (m, b) => {
      const payer = whoseIs({ ref: 'target', index: b.targets.length });
      const gone = said(m[1]!, b);
      return gone?.length ? [node('unless_does', { payer, action: [node('deal_damage', { amount: Number(m[2]), to: payer })], effects: gone })] : null;
    },
  ],
  // Mistform Sliver.
  [
    /^(~|This permanent) becomes the creature type of your choice in addition to its other types until end of turn\.$/i,
    () => [node('choose_value', { choice: 'creature_type', scope: 'resolution' }), node('modify', { what: SELF, subtypes: ['chosen'], retainTypes: true, until: 'eot' })],
  ],
  // Monomania.
  [
    /^Target player chooses a card in their hand and discards the rest\.$/i,
    (_m, b) => {
      const who = aimed(b, { what: 'player', text: 'target player' });
      const held = (more: object = {}) => all(like({ zone: 'hand', ownedBy: who, ...more }));
      return [choose(held(), { amount: 1, chooser: who, mark: true }), node('discard', { who, what: held({ notPicked: true }) })];
    },
  ],
  // Moonhold.
  [
    /^(Target player can't play lands this turn) if \{(\w)\} was spent to cast (?:this spell|~) and can't cast creature spells this turn if \{(\w)\} was spent to cast (?:this spell|~)\.$/i,
    (m, b) => {
      const at = b.targets.length;
      const lands = said(m[1]!, b);
      const c = b.clone();
      c.targets = [];
      const spells = said("Target player can't cast creature spells this turn", c);
      if (!lands?.length || !spells?.length) return null;
      const same = JSON.parse(JSON.stringify(spells).replace(/"index":0/g, `"index":${at}`)) as EffectNode[];
      const spent = (color: string) => cond('spent_colors', { need: { [color]: 1 } });
      return [when(spent(m[2]!), lands), when(spent(m[3]!), same)];
    },
  ],
  // Nightmare Incursion.
  [
    /^(Search target player's library for up to) X (cards), where X is the number of (\w+?)s you control, (?:and exile them)\. Then that player shuffles\.$/i,
    (m, b) => {
      const go = said(`${m[1]} two ${m[2]} and exile them. Then that player shuffles`, b);
      const at = go?.findIndex((e) => e.type === 'search') ?? -1;
      return at < 0 ? null : go!.map((e, i) => (i === at ? ({ ...e, amount: { kind: 'count', filter: { subtypes: [m[3]!], controller: 'you' } } } as unknown as EffectNode) : e));
    },
  ],
  // Noxious Vapors.
  [
    /^Each player reveals their hand, chooses one card of each color from it, then discards all other nonland cards\.$/i,
    () => {
      const held = (more: object) => all(like({ zone: 'hand', ownedBy: EACH, ...more }));
      const pick = ['W', 'U', 'B', 'R', 'G'].map((c) => choose(held({ colors: [c] }), { amount: 1, chooser: EACH, mark: true }));
      return [
        node('look_at_hand', { who: each('each'), reveal: true }),
        node('for_each', { players: each('each'), effects: pick }),
        node('for_each', { players: each('each'), effects: [node('discard', { who: EACH, what: held({ notTypes: ['Land'], notPicked: true }) })] }),
      ];
    },
  ],
  // Overgrown Pest.
  [
    /^(Look at the top \w+ cards of your library\. You may reveal a land) or double-faced (card from among them and put that card into your hand\. Put the rest on the bottom of your library in a random order)\.$/i,
    (m, b) => {
      const dig = said(`${m[1]} ${m[2]}`, b);
      return dig?.length === 1 && dig[0]!.type === 'dig' ? [{ ...dig[0]!, filter: { anyOf: [{ types: ['Land'] }, { doubleFaced: true }] } } as unknown as EffectNode] : null;
    },
  ],
  // Petals of Insight.
  [
    /^(Look at the top \w+ cards of your library)\. You may put those cards on the bottom of your library in any order\. If you do, (return ~ to its owner's hand)\. Otherwise, (draw \w+ cards)\.$/i,
    (m, b) => {
      const [look, back, draw] = [said(m[1]!, b), said(cap(m[2]!), b), said(cap(m[3]!), b)];
      return look?.length && back?.length && draw?.length ? [...look, node('may_do', { effects: [move(LOOKED, 'library', { position: 'bottom', order: 'any' })], then: back, else: draw })] : null;
    },
  ],
  // Plague Boiler.
  [
    /^Put an? (\w+) counter on ~ or remove an? \1 counter from it\.$/i,
    (m) => {
      const one = (type: string) => [node(type, { what: SELF, counter: m[1]!, amount: 1 })];
      return [node('choose_one', { labels: ['Put one on it', 'Remove one from it'], options: [one('add_counters'), one('remove_counters')] })];
    },
  ],
  // Powder Keg.
  [
    /^Destroy each artifact and creature with mana value equal to the number of (\w+) counters on ~\.$/i,
    (m) => [node('destroy', { what: all(like({ types: ['Artifact', 'Creature'], manaValue: { op: 'eq', n: { kind: 'counters', of: SELF, counter: m[1]! } } })) })],
  ],
  // Psychic Pickpocket.
  [
    /^(It connives)\. When it connives this way, (return up to one target nonland permanent to its owner's hand)\.$/i,
    (m, b) => {
      const con = said(m[1]!, b);
      const then = apart(m[2]!, b);
      return con?.length && then ? [...con, reflexive(`When it connives this way, ${m[2]}.`, then.effects, then.targets)] : null;
    },
  ],
  // Relive the Past.
  [
    /^Return up to one target artifact card, up to one target land card, and up to one target non-Aura enchantment card from your graveyard to the battlefield\. They are 5\/5 Elemental creatures in addition to their other types\.$/i,
    (_m, b) => {
      const one = (filter: object, what: string) => aimed(b, { what: 'object', filter: { ...filter, ...MINE }, upTo: true, text: `up to one target ${what} card from your graveyard` });
      const them = together(one({ types: ['Artifact'] }, 'artifact'), one({ types: ['Land'] }, 'land'), one({ types: ['Enchantment'], notSubtypes: ['Aura'] }, 'non-Aura enchantment'));
      return [move(them, 'battlefield'), node('modify', { what: MOVED, types: ['Creature'], subtypes: ['Elemental'], retainTypes: true, setPower: 5, setToughness: 5, until: 'game' })];
    },
  ],
  // Riding the Dilu Horse (its reminder text: "This effect lasts indefinitely.").
  [
    /^(Target creature gets \+\d\/\+\d and gains horsemanship)\.$/i,
    (m, b) => {
      const up = said(`${m[1]} until end of turn`, b);
      return up?.length === 1 ? [{ ...up[0]!, until: 'game' } as unknown as EffectNode] : null;
    },
  ],
  // Salt Vampire.
  [
    /^Look at target opponent's hand\. You may choose a nonland card from it\. If you do, that player exiles that card, then draws a card\.$/i,
    (_m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: "target opponent's hand" });
      return [node('look_at_hand', { who }), choose(all(like({ zone: 'hand', ownedBy: who, notTypes: ['Land'] })), { amount: 1, optional: true, then: [move(CREATED, 'exile'), node('draw', { amount: 1, who })] })];
    },
  ],
  // Sanity Grinding.
  [
    /^(Reveal the top \w+ cards of your library)\. For each (white|blue|black|red|green) mana symbol in the mana costs of the revealed cards, target opponent mills a card\. Then put the cards you revealed this way on the bottom of your library in any order\.$/i,
    (m, b) => {
      const n = num(/top (\w+) cards/i.exec(m[1]!)![1]!) ?? 0;
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      const color = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[m[2]!.toLowerCase()];
      return [node('look_at_top', { amount: n, who: YOU, reveal: true }), node('mill', { amount: { kind: 'mana_symbols', colors: [color], of: LOOKED }, who }), move(LOOKED, 'library', { position: 'bottom', order: 'any' })];
    },
  ],
  // Sawtooth Loon.
  [
    /^(Draw \w+ cards), then put (\w+) cards from your hand on the bottom of your library\.$/i,
    (m, b) => {
      const draw = said(m[1]!, b);
      return draw?.length ? [...draw, node('choose_from_hand', { who: YOU, filter: {}, amount: num(m[2]!) ?? 0, then: 'library_bottom' })] : null;
    },
  ],
  // Seizures.
  [
    /^(~ deals \d+ damage to that creature's controller) unless that player pays ((?:\{\w+\})+)\.$/i,
    (m, b) => {
      const hit = said(m[1]!, b);
      return hit?.length ? [node('unless_pays', { payer: whoseIs(IT), cost: m[2]!, effects: hit })] : null;
    },
  ],
  // Shadows' Verdict.
  [
    /^Exile all creatures and planeswalkers with mana value (\d+) or less from the battlefield and all creature and planeswalker cards with mana value \1 or less from all graveyards\.$/i,
    (m) => {
      const small = { types: ['Creature', 'Planeswalker'], manaValue: { op: 'le', n: Number(m[1]) } };
      return [move(together(all(like(small)), all(like({ ...small, zone: 'graveyard' }))), 'exile')];
    },
  ],
  // Sheoldred's Restoration.
  [
    /^(Return target creature card from your graveyard to the battlefield)\. If (?:this spell|~) was kicked, you gain life equal to that card's mana value\. Otherwise, you lose that much life\.$/i,
    (m, b) => {
      const it: Ref = { ref: 'target', index: b.targets.length };
      const back = said(m[1]!, b);
      const life = (type: string) => [node(type, { amount: mv(it), who: YOU })];
      return back?.length ? [...back, when(cond('kicked'), life('gain_life'), life('lose_life'))] : null;
    },
  ],
  // Snarl Song.
  [
    /^(Create two .+? creature tokens)\. Put X \+1\/\+1 counters on each of them and you gain X life, where X is the number of colors of mana spent to cast (?:this spell|~)\.$/i,
    (m, b) => {
      const made = said(m[1]!, b);
      const n = { kind: 'colors_spent' };
      return made?.length ? [...made, node('add_counters', { what: CREATED, counter: '+1/+1', amount: n }), node('gain_life', { amount: n, who: YOU })] : null;
    },
  ],
  // Soldevi Digger.
  [
    /^Put the top card of your graveyard on the bottom of your library\.$/i,
    () => [move(ref({ ref: 'graveyard_top', filter: {} }), 'library', { position: 'bottom' })],
  ],
  // Specter of Mortality.
  [
    /^You may exile one or more creature cards from your graveyard\. When you do, each other creature gets -X\/-X until end of turn, where X is the number of cards exiled this way\.$/i,
    () => {
      const gone = { kind: 'moved_this_way', how: 'exiled' };
      const less = node('modify', { what: all(like({ ...CREATURE, other: true })), power: { kind: 'x', times: -1 }, toughness: { kind: 'x', times: -1 }, until: 'eot' });
      const then = reflexive('When you do, each other creature gets -X/-X until end of turn, where X is the number of cards exiled this way.', [less], undefined, { amount: gone });
      return [choose(all(like({ ...CREATURE, ...MINE })), { optional: true, then: [move(CREATED, 'exile')] }), when(amountIs(gone, 'ge', 1), [then])];
    },
  ],
  // Sword-Point Diplomacy.
  [
    /^Reveal the top (\w+) cards of your library\. For each of those cards, put that card into your hand unless any opponent pays (\d+) life\. Then exile the rest\.$/i,
    (m) => {
      const it: Ref = { ref: 'affected' };
      const here = cond('is', { of: it, filter: { zone: 'library' } });
      const pay = node('may_pay', { payer: EACH, cost: '', life: Number(m[2]), effects: [move(it, 'exile')] });
      return [node('look_at_top', { amount: num(m[1]!) ?? 0, who: YOU, reveal: true }), node('for_each', { objects: LOOKED, effects: [node('for_each', { players: each('opponents'), effects: [when(here, [pay])] }), when(here, [move(it, 'hand')])] })];
    },
  ],
  // Teferi's Realm.
  [
    /^That player chooses artifact, creature, land, or non-Aura enchantment\. All nontoken permanents of that type phase out\.$/i,
    () => {
      const kinds = [{ types: ['Artifact'] }, CREATURE, { types: ['Land'] }, { types: ['Enchantment'], notSubtypes: ['Aura'] }];
      return [node('choose_one', { chooser: { ref: 'trigger_player' }, labels: ['Artifact', 'Creature', 'Land', 'Non-Aura enchantment'], options: kinds.map((f) => [node('phase_out', { what: all(like({ ...f, token: false })) })]) })];
    },
  ],
  // Telim'Tor's Edict.
  [
    /^Exile target permanent you own or control\.$/i,
    (_m, b) => [move(aimed(b, { what: 'object', filter: { anyOf: [{ owner: 'you' }, { controller: 'you' }] }, text: 'target permanent you own or control' }), 'exile')],
  ],
  // Tsabo's Decree.
  [
    /^(Choose a creature type)\. Target player reveals their hand and discards all creature cards of that type\. Then destroy all creatures of that type that player controls\. They can't be regenerated\.$/i,
    (m, b) => {
      const pick = said(m[1]!, b);
      const who = aimed(b, { what: 'player', text: 'target player' });
      const of = { ...CREATURE, chosenType: true };
      return pick?.length
        ? [...pick, node('look_at_hand', { who, reveal: true }), node('discard', { who, what: all(like({ ...of, zone: 'hand', ownedBy: who })) }), node('destroy', { what: all(like({ ...of, controlledBy: who })), noRegen: true })]
        : null;
    },
  ],
  // Unification.
  [
    /^The owner of up to one target creature draws (\w+) cards, then shuffles that creature into their library\.$/i,
    (m, b) => {
      const what = aimed(b, { what: 'object', filter: CREATURE, upTo: true, text: 'up to one target creature' });
      return [node('draw', { amount: num(m[1]!) ?? 0, who: { ref: 'owner_of', of: what } }), move(what, 'library', { position: 'shuffle' })];
    },
  ],
  // Vengeful Rebirth.
  [
    /^(Return target card from your graveyard to your hand)\. If you return a nonland card to your hand this way, ~ deals damage equal to that card's mana value to any target\.$/i,
    (m, b) => {
      const it: Ref = { ref: 'target', index: b.targets.length };
      const back = said(m[1]!, b);
      const to = aimed(b, { what: 'any', text: 'any target' });
      return back?.length ? [...back, when(amountIs({ kind: 'moved_this_way', how: 'hand', filter: { notTypes: ['Land'] } }, 'ge', 1), [node('deal_damage', { amount: mv(it), to })])] : null;
    },
  ],
  // Vortex Elemental.
  [
    /^Put ~ and each creature blocking or blocked by it on top of their owners' libraries, then those players shuffle\.$/i,
    () => [move(together(SELF, all(like({ ...CREATURE, combatWithSource: 'either' }))), 'library', { position: 'shuffle' })],
  ],
  // Watchers of the Dead.
  [
    /^Each opponent chooses (\w+) cards in their graveyard and exiles the rest\.$/i,
    (m) => {
      const theirs = (more: object = {}) => all(like({ zone: 'graveyard', ownedBy: EACH, ...more }));
      return [node('for_each', { players: each('opponents'), effects: [choose(theirs(), { amount: num(m[1]!) ?? 0, chooser: EACH, mark: true }), move(theirs({ notPicked: true }), 'exile')] })];
    },
  ],
  // Wormfang Crab, Newt, Turtle, Drake.
  [
    /^An opponent chooses a permanent you control other than ~ and exiles it\.$/i,
    () => [node('choose_opponent', {}), choose(all(like({ controller: 'you', other: true })), { amount: 1, chooser: { ref: 'chosen_opponent' }, then: [move(CREATED, 'exile')] })],
  ],
  [/^Exile a land you control\.$/i, () => [choose(all(like({ types: ['Land'], controller: 'you' })), { amount: 1, then: [move(CREATED, 'exile')] })]],
  [
    /^(Sacrifice (?:it|~)) unless you exile a creature you control other than ~\.$/i,
    (m, b) => {
      const gone = said(m[1]!, b);
      return gone?.length ? [node('unless_does', { payer: YOU, action: [choose(all(like({ ...CREATURE, controller: 'you', other: true })), { amount: 1, then: [move(CREATED, 'exile')] })], effects: gone })] : null;
    },
  ],
];

/** Lines said in other words, for OTHER_WORDS. */
export const RIM_LINES: OtherWords[] = [
  // Riftmarked Knight, Knights of Thorn.
  [/^(Protection from \w+); (\w+)$/, (m) => [m[1]!, cap(m[2]!)]],
  // Aetherflame Wall.
  [/^~ can block creatures with shadow as though they didn't have shadow\.$/, (m) => [rule({ type: 'continuous', affected: SELF, combat: { blocksShadow: true } }, m[0]!)]],
  // Angry Mob.
  [
    /^During your turn, ~'s power and toughness are each equal to (\d+) plus the number of (\w+?)s your opponents control\. During turns other than yours, ~'s power and toughness are each \1\.$/,
    (m) => {
      const n = { kind: 'count', filter: { subtypes: [m[2]!], controller: 'opponent' }, plus: Number(m[1]) };
      const size = (k: unknown) => ({ type: 'continuous', affected: SELF, setLayer: '7a', setPower: k, setToughness: k });
      return either(cond('your_turn', { value: true }), size(n), size(Number(m[1])), m[0]!);
    },
  ],
  // Arcades Sabboth.
  [
    /^Each untapped creature you control gets \+(\d)\/\+(\d) as long as it's not attacking\.$/,
    (m) => [rule({ type: 'continuous', affected: all(like({ ...CREATURE, controller: 'you', tapped: false, except: { combat: 'attacking' } })), power: Number(m[1]), toughness: Number(m[2]) }, m[0]!)],
  ],
  // Armament of Nyx.
  [
    /^Enchanted creature has (\w+ ?\w*) as long as it's an enchantment\. Otherwise, prevent all damage that would be dealt by enchanted creature\.$/,
    (m) => either(cond('is', { of: ATTACHED, filter: { types: ['Enchantment'] } }), continuous({ keywords: [{ id: m[1]!.replace(' ', '_') }] }), { type: 'prevent_damage', damage: { by: { sourceAttachedTo: true } } }, m[0]!),
  ],
  // Aspect of Wolf.
  [
    /^Enchanted creature gets \+X\/\+Y, where X is half the number of (\w+?)s you control, rounded down, and Y is half the number of \1s you control, rounded up\.$/,
    (m) => {
      const half = (way: string) => ({ kind: 'count', filter: { subtypes: [m[1]!], controller: 'you' }, half: way });
      return [rule(continuous({ power: half('down'), toughness: half('up') }), m[0]!)];
    },
  ],
  // Aura Flux: "this enchantment" is the one that has it.
  [
    /^(Other enchantments have) (QUOTED_\d+)\.?$/,
    (m, _name, env) => {
      const i = Number(m[2]!.slice(7));
      const quote = env?.quotes?.[i];
      if (!quote || !/\bthis enchantment\b/i.test(quote)) return null;
      env!.quotes![i] = quote.replace(/\bthis enchantment\b/g, 'this creature');
      return [{ line: `Other creatures have ${m[2]}.`, add: (a: AbilityNode) => (a.kind === 'static' ? void Object.assign(a, { effect: { ...a.effect, affected: all(like({ types: ['Enchantment'], other: true })) }, text: m[0]! }) : false) }];
    },
  ],
  // Burden of Proof.
  [
    /^Enchanted creature gets \+(\d)\/\+(\d) as long as it's an? (\w+) you control\. Otherwise, it has base power and toughness (\d)\/(\d) and can't block \3s\.$/,
    (m) =>
      either(
        cond('is', { of: ATTACHED, filter: { subtypes: [m[3]!], controller: 'you' } }),
        continuous({ power: Number(m[1]), toughness: Number(m[2]) }),
        continuous({ setPower: Number(m[4]), setToughness: Number(m[5]), combat: { cantBlockOf: { subtypes: [m[3]!] } } }),
        m[0]!,
      ),
  ],
  // Cursed Rack.
  [/^The chosen player's maximum hand size is (\w+)\.$/, (m) => { const n = num(m[1]!); return n ? [rule({ type: 'player_rule', who: 'chosen', rule: 'max_hand_size', amount: n }, m[0]!)] : null; }],
  // Expedition Lookout.
  [/^(As long as an opponent has \w+ or more cards in their graveyard, ~ can attack as though it didn't have defender) and it can't be blocked\.$/, (m) => [`${m[1]}.`, `${m[1]!.replace(/~ can attack .+$/, "~ can't be blocked")}.`]],
  // Favor of the Mighty.
  [
    /^Each creature with the greatest mana value (has protection from each color)\.$/,
    (m) => [
      {
        line: `Each creature ${m[1]}.`,
        add: (a: AbilityNode) =>
          a.kind === 'static' ? void Object.assign(a, { effect: { ...a.effect, affected: all(like({ ...CREATURE, manaValue: { op: 'ge', n: { kind: 'greatest', stat: 'mana_value', filter: CREATURE } } })) }, text: m[0]! }) : false,
      },
    ],
  ],
  // Festival.
  [/^Cast (?:~|this spell) only during an opponent's upkeep\.$/, (m) => [rule({ type: 'cast_restriction', during: 'upkeep', whose: 'opponent' }, m[0]!)]],
  // Gloom.
  [
    /^Activated abilities of (\w+ enchantments) cost \{(\d+)\} more to activate\.$/,
    (m, _name, env) => {
      const filter = env && filterOf(m[1]!, new Binder(env));
      return filter ? [rule({ type: 'ability_cost_reduction', amount: Number(m[2]), more: true, filter }, m[0]!)] : null;
    },
  ],
  // Guardian of the Ages.
  [
    /^(When a creature attacks you or a planeswalker you control), if ~ has defender, (it loses defender and gains trample)\.$/,
    (m) => [{ line: `${m[1]}, ${m[2]}.`, add: (a: AbilityNode) => (a.kind === 'triggered' ? void Object.assign(a, { condition: cond('is', { of: SELF, filter: { keywords: ['defender'] } }), text: m[0]! }) : false) }],
  ],
  // Hellkite Hatchling.
  [/^~ has (\w+) and (\w+) if it devoured a creature\.$/, (m) => [rule({ type: 'continuous', affected: SELF, keywords: [{ id: m[1]! }, { id: m[2]! }], condition: amountIs({ kind: 'devoured' }, 'ge', 1) }, m[0]!)]],
  // Historian's Wisdom.
  [
    /^(When ~ enters), if enchanted permanent is a creature with the greatest power among creatures on the battlefield, (.+)$/,
    (m) => {
      const top = { ...CREATURE, power: { op: 'ge', n: { kind: 'greatest', stat: 'power', filter: CREATURE } } };
      return [{ line: `${m[1]}, ${m[2]}`, add: (a: AbilityNode) => (a.kind === 'triggered' ? void Object.assign(a, { condition: cond('is', { of: ATTACHED, filter: top }), text: m[0]! }) : false) }];
    },
  ],
  // Imminent Doom.
  [
    /^(Whenever you cast a spell) with mana value equal to the number of (\w+) counters on ~, (.+)$/,
    (m) => [{ line: `${m[1]}, ${m[3]}`, add: (a: AbilityNode) => (a.kind === 'triggered' ? void Object.assign(a, { trigger: { ...a.trigger, filter: { manaValue: { op: 'eq', n: { kind: 'counters', of: SELF, counter: m[2]! } } } }, text: m[0]! }) : false) }],
  ],
  // Jagged Poppet.
  [
    /^(Whenever ~ deals combat damage to a player), if you have no cards in hand, (.+)$/,
    (m) => [{ line: `${m[1]}, ${m[2]}`, add: (a: AbilityNode) => (a.kind === 'triggered' ? void Object.assign(a, { condition: amountIs({ kind: 'cards', zone: 'hand', who: 'you' }, 'eq', 0), text: m[0]! }) : false) }],
  ],
  // Kirk, Man of Action.
  [
    /^Other ((?:\w+?s, )+)and Spacecraft creatures you control get \+(\d)\/\+(\d)\.$/,
    (m) => {
      const subtypes = [...m[1]!.split(', ').filter(Boolean).map((w) => w.replace(/s$/, '')), 'Spacecraft'];
      return [rule({ type: 'continuous', affected: all(like({ ...CREATURE, subtypes, controller: 'you', other: true })), power: Number(m[2]), toughness: Number(m[3]) }, m[0]!)];
    },
  ],
  // Light from Within.
  [
    /^Each creature you control gets \+1\/\+1 for each (white|blue|black|red|green) mana symbol in its mana cost\.$/,
    (m) => {
      const color = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[m[1]!];
      const n = { kind: 'mana_symbols', colors: [color], of: { ref: 'affected' } };
      return [rule({ type: 'continuous', affected: all(like({ ...CREATURE, controller: 'you' })), power: n, toughness: n }, m[0]!)];
    },
  ],
  // Lush Growth, Phantasmal Terrain.
  [
    /^Enchanted land is an? (\w+), (\w+), and (\w+)\.$/,
    (m) => (m.slice(1, 4).every((t) => /^(?:Plains|Island|Swamp|Mountain|Forest)$/.test(t)) ? [rule(continuous({ landTypes: m.slice(1, 4) }), m[0]!)] : null),
  ],
  [/^Enchanted land is the chosen type\.$/, (m) => [rule(continuous({ landTypes: ['chosen'] }), m[0]!)]],
  // Mishra's Domination.
  [
    /^As long as you control enchanted creature, it gets \+(\d)\/\+(\d)\. Otherwise, it can't block\.$/,
    (m) => either(cond('is', { of: ATTACHED, filter: { controller: 'you' } }), continuous({ power: Number(m[1]), toughness: Number(m[2]) }), continuous({ rules: ['cant_block'] }), m[0]!),
  ],
  // Mister Immortal.
  [
    /^((?:\{\w+\})+): Return ~ from your graveyard or from exile to the battlefield( tapped)?\.$/,
    (m) => {
      const line = `${m[1]}: Return ~ from your graveyard to the battlefield${m[2] ?? ''}.`;
      return [line, { line, add: (a: AbilityNode) => (a.kind === 'activated' ? void Object.assign(a, { zone: 'exile', text: m[0]! }) : false) }];
    },
  ],
  // Mystic Decree.
  [
    /^All creatures lose flying and islandwalk\.$/,
    (m) => [{ line: 'All creatures lose flying.', add: (a: AbilityNode) => (a.kind === 'static' ? void Object.assign(a, { effect: { ...a.effect, loseKeywords: ['flying', 'landwalk:island'] }, text: m[0]! }) : false) }],
  ],
  // One with the Stars.
  [/^Enchanted permanent is an enchantment and loses all other card types\.$/, (m) => [rule(continuous({ setTypes: { types: ['Enchantment'], subtypes: [] } }), m[0]!)]],
  // Voracious Brood.
  [
    /^(Whenever one or more creature cards are put into your graveyard from anywhere), put that many \+1\/\+1 counters on ~\.$/,
    (m) => [doing(`${m[1]}, put a +1/+1 counter on ~.`, [node('add_counters', { what: SELF, counter: '+1/+1', amount: { kind: 'event' } })], m[0]!)],
  ],
  // Witch Engine (CR 605.1a: with a target, it is no mana ability).
  [
    /^\{T\}: Add ((?:\{[WUBRGC]\})+)\. Target opponent gains control of ~\.$/,
    (m) => {
      const targets = [{ what: 'player', player: 'opponent', text: 'target opponent' }];
      const effects = [node('add_mana', { options: [m[1]!.match(/\w/g)] }), node('gain_control', { what: SELF, to: { ref: 'target', index: 0 } })];
      return [doing('{T}: Draw a card.', effects, m[0]!, { targets })];
    },
  ],
  // Whiplash Wordsmith.
  [
    /^As long as an opponent was dealt noncombat damage this turn, (~ has .+)$/,
    (m) => [{ line: m[1]!, add: (a: AbilityNode) => (a.kind === 'static' ? void Object.assign(a, { effect: { ...a.effect, condition: cond('this_turn', { event: 'opponent_noncombat_damaged' }) }, text: m[0]! }) : false) }],
  ],
];

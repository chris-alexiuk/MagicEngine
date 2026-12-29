import type { AmountExpr, ConditionNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { parseCount } from './amounts.js';
import { parseCondition } from './conditions.js';
import { parseFilter, parseObjectRef, parsePlayerRef } from './nouns.js';
import { COLOR_WORDS, parseAmount } from './words.js';
import { cap, cards, CREATED, effectsOf, manaValue, MOVED, move, YOU, type Reader } from './whole.js';

/**
 * Sentences that few cards share, each read by itself or with its neighbours (`readInParts`): what they do is made of the same
 * effects as everything else.
 */

const EACH: Ref = { ref: 'each_player' };
const each = (who: 'each' | 'opponents', more: object = {}): Ref => ({ ref: 'players', who, ...more }) as Ref;
const all = (filter: ObjectFilter): Ref => ({ ref: 'all', filter });
const object = (words: string, b: Binder) => parseObjectRef(words, b);
const filterOf = (words: string, b: Binder): ObjectFilter | null => parseFilter(words, b)?.filter ?? null;
const num = (w: string): number | null => {
  const n = parseAmount(w);
  return typeof n === 'number' ? n : null;
};
const choose = (from: Ref, x: object): EffectNode => ({ type: 'choose_among', from, ...x });
/** What each of some players does by themselves, "that player" being each in turn. */
const forEach = (players: Ref, text: string, b: Binder, more: object = {}): EffectNode[] | null => {
  const c = b.clone();
  c.player = EACH;
  c.it = null;
  c.named = { ...c.named, 'that player': EACH, 'the voter': EACH };
  const effects = effectsOf(text, c);
  if (!effects || c.targets.length !== b.targets.length) return null;
  return [{ type: 'for_each', players, effects, ...more }];
};

export const ODD: Reader[] = [
  // Sphinx of the Second Sun: "there is an additional beginning phase after this phase."; Y'shtola Rhul: "there is an additional end
  // step after this step."; "there's an additional combat phase after this phase." (CR 500.8, 500.9)
  [
    /^There(?: is|'s) an additional (beginning|upkeep|end|combat) (?:phase|step) after this (?:phase|step)\.$/,
    (m) => [{ type: 'extra_combat', ...(m[1] === 'combat' ? {} : { phase: m[1] }) }],
  ],
  // Paradox Haze: "that player gets an additional upkeep step after this step."
  [/^That player gets an additional upkeep step after this step\.$/, () => [{ type: 'extra_combat', phase: 'upkeep' }]],
  // Master of Ceremonies: "each opponent chooses money, friends, or secrets. For each player who chose money, you and that player each
  // create a Treasure token. …"; Prisoner's Dilemma: "Each opponent secretly chooses silence or snitch, then the choices are revealed."
  [
    /^(Each opponent|Each player)( secretly)? chooses ((?!an? )[a-z]+(?:, [a-z]+)*,? or [a-z]+)(?:, then the choices are revealed)?\.$/,
    (m, b) => {
      const options = m[3]!.replace(/,? or /, ', ').split(', ');
      b.votes = options;
      return [{ type: 'vote', options, who: each(m[1] === 'Each player' ? 'each' : 'opponents'), ...(m[2] ? { secret: true } : {}) }];
    },
  ],
  [
    /^For each (?:player|opponent) who chose (\w+), (?:(you and that player) each ([^.]+)|([^.]+))\.$/,
    (m, b) => {
      if (!b.votes.includes(m[1]!)) return null;
      const who = each('each', { said: m[1] });
      if (!m[2]) return forEach(who, `${m[4]}.`, b);
      const mine = effectsOf(`${m[3]}.`, b);
      return mine && !b.targets.length ? [{ type: 'for_each', players: who, effects: [...mine, { type: 'players_do', players: EACH, effects: mine }] }] : null;
    },
  ],
  [
    /^If each opponent chose (\w+), (~ deals (\w+) damage to each) of them\. If each opponent chose (\w+), (~ deals (\w+) damage to each) of them\. Otherwise, (~ deals (\w+) damage to each) opponent who chose \1\.$/,
    (m, b) => {
      const [x, y, z] = [num(m[3]!), num(m[6]!), num(m[8]!)];
      if (!b.votes.includes(m[1]!) || !b.votes.includes(m[4]!) || x === null || y === null || z === null) return null;
      const hit = (amount: number, to: Ref): EffectNode[] => [{ type: 'deal_damage', amount, to }];
      const none = (option: string): ConditionNode => ({ type: 'amount', amount: { kind: 'votes', option }, op: 'eq', n: 0 }) as ConditionNode;
      return [{ type: 'if', cond: none(m[4]!), effects: hit(x, each('opponents')), else: [{ type: 'if', cond: none(m[1]!), effects: hit(y, each('opponents')), else: hit(z, each('opponents', { said: m[1] })) }] }];
    },
  ],
  // Expropriate: "For each money vote, choose a permanent owned by the voter and gain control of it."
  [
    /^For each (\w+) vote, choose (an?) (.+?) owned by the voter and gain control of it\.$/,
    (m, b) => {
      const filter = filterOf(m[3]!, b);
      if (!b.votes.includes(m[1]!) || !filter) return null;
      return [{ type: 'for_each', players: each('each', { said: m[1] }), effects: [choose(all({ ...filter, ownedBy: EACH }), { amount: 1, then: [{ type: 'gain_control', what: CREATED }] })] }];
    },
  ],
  // Ichormoon Gauntlet: "choose a counter on target permanent. Put an additional counter of that kind on that permanent."; Animation
  // Module: "Choose a counter on target permanent or player. Give that permanent or player another counter of that kind."
  [
    /^Choose a counter on (target [^.]+?)\. (?:Put an additional counter of that kind on that \w+|Give that permanent or player another counter of that kind)\.$/,
    (m, b) => {
      const player = / or player$/.test(m[1]!);
      const what = object(m[1]!.replace(/ or player$/, ''), b);
      if (!what?.targeted) return null;
      if (player) b.targets[b.targets.length - 1] = { what: 'any', text: m[1]!, permanentOrPlayer: true } as never;
      if (player) return null;
      return [{ type: 'choose_counter', on: what.ref }, { type: 'add_counters', what: what.ref, counter: 'chosen', amount: 1 }];
    },
  ],
  // Clockspinning-like: "For each kind of counter on target permanent, put another counter of that kind on it or remove one from it."
  // Halvar, God of Battle: "you may attach target Aura or Equipment attached to a creature you control to target creature you control."
  [
    /^(You may a|A)ttach (target (Aura or Equipment|Equipment|Aura)) attached to (a creature you control|a creature) to (target creature(?: you control)?)\.$/,
    (m, b) => {
      const host = filterOf(m[4]!.replace(/^a /, ''), b);
      const what = b.addTarget({ what: 'object', filter: { subtypes: m[3]!.split(' or '), host: host! } as ObjectFilter, text: `${m[2]} attached to ${m[4]}` });
      const to = object(m[5]!, b);
      if (!host || !to) return null;
      const effect: EffectNode = { type: 'attach', what, to: to.ref };
      return [/^You/.test(m[1]!) ? { type: 'may', effects: [effect] } : effect];
    },
  ],
  // Professor Onyx: "Each opponent may discard a card. If they don't, they lose 3 life. Repeat this process six more times."
  [
    /^(.+\.) Repeat this process (\w+) more times?\.$/s,
    (m, b) => {
      const times = num(m[2]!);
      const effects = times === null ? null : effectsOf(m[1], b);
      return effects && !b.targets.length ? [{ type: 'repeat', times: times! + 1, effects }] : null;
    },
  ],
  [
    /^(Each opponent|Each player|Each other player) may (discard a card|sacrifice (?:a|an) [^.]+?|pay \d+ life)\. (?:If (?:they|a player|that player) (?:don't|doesn't)|Each (?:opponent|player) who doesn't), ?(?:they|that player)? ?(.+)\.$/,
    (m, b) => {
      const who = parsePlayerRef(m[1]!.toLowerCase(), b);
      const read = (text: string) => effectsOf(`${text}.`, Object.assign(b.clone(), { it: null, player: null }));
      const action = who && read(cap(m[2]!));
      const effects = action && read(`You ${m[3]!.replace(/^loses\b/, 'lose')}`);
      return effects ? [{ type: 'unless_does', perPlayer: who, actions: [action], effects }] : null;
    },
  ],
  // Selvala, Explorer Returned: "Parley — Each player reveals the top card of their library. For each nonland card revealed this way, add
  // {G} and you gain 1 life. Then each player draws a card."
  [
    /^Each player reveals the top card of their library\.$/,
    () => [{ type: 'look_at_top', amount: 1, who: each('each'), reveal: true }],
  ],
  [
    /^For each (.+? card) revealed this way, ([^.]+)\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      if (!filter || b.cards?.ref !== 'looked_at') return null;
      const effects = effectsOf(`${cap(m[2]!)}.`, b);
      const n: AmountExpr = { kind: 'count_of', of: b.cards, filter } as never;
      return effects && [{ type: 'repeat', times: n, effects }];
    },
  ],
  // The Last Agni Kai: "Target creature you control fights target creature an opponent controls. If the creature the opponent controls is
  // dealt excess damage this way, add that much {R}."
  [
    /^(Target creature you control fights target creature [^.]+)\. If the creature the opponent controls is dealt excess damage this way, add that much \{([WUBRGC])\}\.$/,
    (m, b) => {
      const fight = effectsOf(`${m[1]}.`, b);
      return fight && [...fight, { type: 'add_mana', options: [[m[2]!]], times: { kind: 'excess_this_way' } }];
    },
  ],
  // Sunforger: "Search your library for a red or white instant card with mana value 4 or less and cast that card without paying its mana
  // cost. Then shuffle."
  [
    /^Search your library for (an? .+? card(?: with [^.]+?)?) and cast (?:that card|it) without paying its mana cost\. Then shuffle\.$/,
    (m, b) => {
      const found = effectsOf(`Search your library for ${m[1]}, exile it, then shuffle.`, b);
      if (found?.[0]?.type !== 'search') return null;
      const { filter } = found[0] as { filter?: ObjectFilter };
      return [{ type: 'search', filter, amount: 1, upTo: true, to: 'library', then: [{ type: 'cast_among_free', what: CREATED, amount: 1 }] }];
    },
  ],
  // Brudiclad: "Then you may choose a token you control. If you do, each other token you control becomes a copy of that token."
  [
    /^(?:Then y|Y)ou may choose (an? [^.]+?)\. If you do, each other ([^.]+?) becomes a copy of that (?:token|creature|permanent)\.$/,
    (m, b) => {
      const one = filterOf(m[1]!.replace(/^an? /, ''), b);
      const others = filterOf(m[2]!, b);
      return one && others ? [choose(all(one), { amount: 1, optional: true, then: [{ type: 'become_copy', what: all({ ...others, otherThan: { ref: 'chosen_object' } }), of: { ref: 'chosen_object' } }] })] : null;
    },
  ],
  // Dragonhawk: "At the beginning of your next end step, ~ deals 2 damage to each opponent for each of those cards that are still exiled."
  [
    /^At the beginning of (your|the) next end step, ~ deals (\w+) damage to (each opponent|any target) for each of those cards that(?: are|'s) still exiled\.$/,
    (m, b) => {
      const n = num(m[2]!);
      if (n === null || b.cards?.ref !== 'moved_onto' || m[3] !== 'each opponent') return null;
      const amount = { kind: 'count_of', of: MOVED, filter: { zone: 'exile' }, ...(n > 1 ? { times: n } : {}) };
      return [{ type: 'delayed', step: 'end', ...(m[1] === 'your' ? { whose: 'you' } : {}), effects: [{ type: 'deal_damage', amount, to: each('opponents') }] }];
    },
  ],
  // Mimic Vat: "return each other card exiled with this artifact to its owner's graveyard." is a sentence of its own.
  [
    /^You may exile that card\. If you do, return each other card exiled with ~ to its owner's graveyard\.$/,
    (_m, b) => (b.it?.ref === 'trigger_object' ? [{ type: 'may_do', effects: [move(b.it, 'exile')], then: [move({ ref: 'all', filter: { zone: 'exile', exiledWithSource: true, otherThan: MOVED } } as Ref, 'graveyard')] }] : null),
  ],
  // "Create a token that's a copy of a card exiled with this artifact."
  [
    /^Create a token that's a copy of (?:a|one of the) cards? exiled with ~(, except [^.]+)?\.(?: (.+))?$/s,
    (m, b) => {
      const made = effectsOf(`Create a token that's a copy of the exiled card${m[1] ?? ''}.`, b);
      if (made?.length !== 1 || made[0]!.type !== 'create_token') return null;
      const rest = m[2] ? effectsOf(m[2], b) : [];
      return rest && [choose({ ref: 'exiled_with' }, { amount: 1, then: [{ ...made[0]!, copyOf: { ref: 'chosen_object' } }, ...rest] })];
    },
  ],
  // Druid of Purification: "starting with you, each player may choose an artifact or enchantment you don't control. Destroy each
  // permanent chosen this way."
  [
    /^Starting with you, each player may choose (an? [^.]+?)\. (Destroy|Exile|Sacrifice) each permanent chosen this way\.$/,
    (m, b) => {
      const filter = filterOf(m[1]!.replace(/^an? /, ''), b);
      if (!filter) return null;
      const act: EffectNode = m[2] === 'Destroy' ? { type: 'destroy', what: { ref: 'picked' } } : move({ ref: 'picked' } as Ref, 'exile');
      return m[2] === 'Sacrifice' ? null : [{ type: 'for_each', players: each('each', { from: 'you' }), effects: [choose(all(filter), { amount: 1, optional: true, chooser: EACH, mark: true })] }, act];
    },
  ],
  // The Eternal Wanderer: "For each player, choose a creature that player controls. Each player sacrifices all creatures they control not
  // chosen this way."; Tragic Arrogance: "For each player, you choose from among the permanents that player controls an artifact, a
  // creature, an enchantment, and a planeswalker. Then each player sacrifices all other nonland permanents they control."
  [
    /^For each player, choose (an? \w+) that player controls\. Each player sacrifices all (\w+) they control not chosen this way\.$/,
    (m, b) => {
      const one = filterOf(m[1]!.replace(/^an? /, ''), b);
      const rest = filterOf(m[2]!, b);
      return one && rest ? [{ type: 'for_each', players: each('each'), effects: [choose(all({ ...one, controlledBy: EACH }), { amount: 1, mark: true })] }, { type: 'sacrifice', what: all({ ...rest, notPicked: true }), byController: true }] : null;
    },
  ],
  [
    /^For each player, you choose from among the permanents that player controls (an? .+)\. Then each player sacrifices all other (.+?) they control\.$/,
    (m, b) => {
      const kinds = m[1]!.replace(/,? and /, ', ').split(/, /).map((w) => filterOf(w.replace(/^an? /, ''), b));
      const rest = filterOf(m[2]!, b);
      if (!rest || kinds.some((k) => !k)) return null;
      return [
        { type: 'for_each', players: each('each'), effects: kinds.map((k) => choose(all({ ...k!, controlledBy: EACH }), { amount: 1, mark: true })) },
        { type: 'sacrifice', what: all({ ...rest, notPicked: true }), byController: true },
      ];
    },
  ],
  // Seize the Spotlight: "For each player who chose fame, gain control of a creature that player controls until end of turn. Untap those
  // creatures and they gain haste until end of turn."
  [
    /^For each (?:player|opponent) who chose (\w+), gain control of an? (\w+) that player controls until end of turn\. Untap those \w+ and they gain haste until end of turn\.$/,
    (m, b) => {
      const one = filterOf(m[2]!, b);
      const those = { ref: 'picked' } as const;
      if (!b.votes.includes(m[1]!) || !one) return null;
      return [
        { type: 'for_each', players: each('each', { said: m[1] }), effects: [choose(all({ ...one, controlledBy: EACH }), { amount: 1, mark: true })] },
        { type: 'gain_control', what: those, until: 'eot' },
        { type: 'untap', what: those },
        { type: 'modify', what: those, until: 'eot', keywords: [{ id: 'haste' }] },
      ] as EffectNode[];
    },
  ],
  // Ardenn-like: "You may attach any number of Equipment you control to target creature." (each of them one it can be attached to)
  [
    /^You may attach any number of ((?:Auras|Equipment)(?: and (?:Auras|Equipment))?) you control to (target [^.]+|~)\.$/,
    (m, b) => {
      const to = object(m[2]!, b);
      const subtypes = m[1]!.split(' and ').map((w) => w.replace(/s$/, ''));
      return to && [choose(all({ subtypes, controller: 'you' }), { optional: true, then: [{ type: 'attach', what: CREATED, to: to.ref, all: true }] })];
    },
  ],
  // World at War: "After the second main phase this turn, there's an additional combat phase followed by an additional main phase. At the
  // beginning of that combat, untap all creatures that attacked this turn."
  [
    /^After (?:the second main phase this turn|this main phase), there(?:'s| is) an additional combat phase followed by an additional main phase\. At the beginning of that combat, (.+)\.$/,
    (m, b) => {
      const begin = effectsOf(`${cap(m[1]!)}.`, b);
      return begin && !b.targets.length ? [{ type: 'extra_combat', main: true, begin }] : null;
    },
  ],
  // Tamiyo, Field Researcher: "Choose up to two target creatures. Until your next turn, whenever either of those creatures deals combat
  // damage, you draw a card."
  [
    /^Choose (up to two target creatures)\. (Until your next turn|Until end of turn), whenever either of those creatures deals combat damage, (.+)\.$/,
    (m, b) => {
      const those = object(m[1]!, b);
      const effects = those && effectsOf(`${cap(m[3]!)}.`, b);
      return effects && [{ type: 'turn_trigger', until: /^Until your/.test(m[2]!) ? 'your_next_turn' : 'eot', ability: { kind: 'triggered', text: cap(m[0]!.replace(/^[^.]+\. /, '')), trigger: { type: 'deals_damage', subject: those.ref, combat: true }, effects } }];
    },
  ],
  // Tinybones, Bauble Burglar: "exile it from their graveyard with a stash counter on it."
  [/^Exile (?:it|that card) from (?:their|its owner's|that player's) graveyard with an? (\w+) counter on it\.$/, (m, b) => (b.it && b.it.ref !== 'self' ? [move(b.it, 'exile', { counters: { [m[1]!]: 1 } })] : null)],
  // Angel of Destiny: "each player this creature attacked this turn loses the game."
  // Consuming Tide: "Each player chooses a nonland permanent they control. Return all nonland permanents not chosen this way to their
  // owners' hands."
  [
    /^Each player chooses (an?|two|three) ([^.]+?) they control\. (Return all|Exile all|Destroy all|Destroy the rest|Exile the rest) ?(?:(?:other )?([^.]+?) not chosen this way)?( to their owners' hands)?\.$/,
    (m, b) => {
      const amount = /^an?$/.test(m[1]!) ? 1 : num(m[1]!);
      const one = filterOf(m[2]!, b);
      const rest = m[4] ? filterOf(m[4], b) : one;
      if (!one || !rest || amount === null || /^Return/.test(m[3]!) !== Boolean(m[5])) return null;
      const what = all({ ...rest, notPicked: true } as ObjectFilter);
      return [
        { type: 'for_each', players: each('each'), effects: [choose(all({ ...one, controlledBy: EACH }), { amount, chooser: EACH, mark: true })] },
        /^Return/.test(m[3]!) ? move(what, 'hand') : /^Exile/.test(m[3]!) ? move(what, 'exile') : { type: 'destroy', what },
      ];
    },
  ],
  // Oblivion Sower: "you may put any number of land cards that player owns from exile onto the battlefield under your control."
  [
    /^(?:Then y|Y)ou may put (any number of|an?) (.+? cards?) that player owns from exile onto the battlefield under your control\.$/,
    (m, b) => {
      const filter = cards(m[2]!, b);
      return filter && b.player ? [choose(all({ ...filter, zone: 'exile', ownedBy: b.player }), { ...(m[1] === 'any number of' ? {} : { amount: 1 }), optional: true, then: [move(CREATED, 'battlefield', { under: 'you' })] })] : null;
    },
  ],
  // Arcane Bombardment: "exile an instant or sorcery card at random from your graveyard. Then copy each card exiled with this
  // enchantment. You may cast any number of the copies without paying their mana costs."
  [
    /^Exile an? ((?:.+? )?card) at random from (your graveyard|each opponent's graveyard|that player's graveyard)\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b) ?? (m[1] === 'card' ? {} : null);
      if (!filter) return null;
      const from = (who: Ref) => choose(all({ ...filter, zone: 'graveyard', ownedBy: who }), { amount: 1, random: true, mark: true });
      if (m[2] === "each opponent's graveyard") return [{ type: 'for_each', players: each('opponents'), effects: [from(EACH)] }, move({ ref: 'picked' } as Ref, 'exile')];
      const who = m[2] === 'your graveyard' ? YOU : b.player;
      return who && [choose(all({ ...filter, zone: 'graveyard', ownedBy: who }), { amount: 1, random: true, then: [move(CREATED, 'exile')] })];
    },
  ],
  [
    /^(?:Then c|C)opy (each card exiled with ~|the exiled card|it|that card|those cards|each of those cards)\. You may cast (?:any number of )?(?:the cop(?:y|ies)|them|it) without paying (?:its|their) mana costs?\.$/,
    (m, b) => {
      const what = /exiled with|^the exiled/.test(m[1]!) && !(b.card && /^the exiled/.test(m[1]!)) ? ({ ref: 'exiled_with' } as Ref) : /^(?:it|that card|the exiled card)$/.test(m[1]!) ? b.card : b.cards;
      return what && [{ type: 'cast_copy_of', what }];
    },
  ],
  // Plargg and Nassari: "An opponent chooses a nonland card exiled this way."
  [
    /^An opponent chooses (one of (?:those cards|them)|an? (.+? card) (?:exiled|revealed) this way)\.$/,
    (m, b) => {
      const filter = m[2] ? cards(m[2], b) : {};
      if (!b.cards || !filter) return null;
      return [{ type: 'choose_opponent' }, choose(b.cards, { ...(Object.keys(filter).length ? { filter } : {}), amount: 1, chooser: { ref: 'chosen_opponent' }, mark: true })];
    },
  ],
  // Tinybones, the Pickpocket: "you may cast target nonland permanent card from that player's graveyard, and mana of any type can be spent
  // to cast that spell."
  [
    /^You may cast (target .+? card (?:from|in) (?:that player's|an opponent's|your) graveyard)(, and mana of any type can be spent to cast (?:that spell|it))?\.$/,
    (m, b) => {
      const what = object(m[1]!.replace(/ from (that|an|your)/, ' in $1'), b);
      return what?.targeted ? [{ type: 'cast_paid', what: what.ref, ...(m[2] ? { anyColor: 'type' } : {}) }] : null;
    },
  ],
  // Akiri: "You may unattach an Equipment from a creature you control. If you do, tap that creature and it gains indestructible until end
  // of turn."
  [
    /^You may unattach an Equipment from a creature you control\. If you do, (.+)$/s,
    (m, b) => {
      const c = b.clone();
      c.it = { ref: 'was_attached' } as never;
      const then = effectsOf(m[1], c);
      return then && [choose(all({ subtypes: ['Equipment'], host: { types: ['Creature'], controller: 'you' } } as ObjectFilter), { amount: 1, optional: true, then: [{ type: 'unattach', what: CREATED }, ...then] })];
    },
  ],
  // "This turn"/"until end of turn" rules said whole: Walk-In Closet: "you may cast spells from your graveyard this turn, and if a card
  // would be put into your graveyard from anywhere this turn, exile it instead."
  [
    /^(?:Until end of turn, y|Y)ou may (cast (.*?)spells|play lands and cast spells) from (your graveyard|any graveyard)(?: this turn)?(?:, and if a card would be put into your graveyard from anywhere this turn, exile it instead|\. If a (?:spell|card) (?:cast|played) this way would be put into a graveyard(?: this turn)?, exile it instead)?\.$/,
    (m, b) => {
      const filter = m[2]?.trim() ? cards(`${m[2].trim().replace(/ and /g, ' or ')} cards`, b) : {};
      if (!filter || m[3] !== 'your graveyard') return null;
      const lands = /^play/.test(m[1]!);
      const own = /into your graveyard from anywhere/.test(m[0]!);
      const rule = { kind: 'static', text: 'You may cast spells from your graveyard.', effect: { type: 'graveyard_cast', filter, ...(lands ? { lands: true } : {}), ...(/cast this way/.test(m[0]!) ? { exileOnLeave: true } : {}) } };
      const instead = { kind: 'static', text: 'If a card would be put into your graveyard from anywhere, exile it instead.', effect: { type: 'exile_instead', owner: 'you' } };
      return [{ type: 'standing_rule', until: 'eot', text: cap(m[0]!), abilities: own ? [rule, instead] : [rule] }];
    },
  ],
  // Gwenom: "until end of turn, you may look at the top card of your library any time and you may play cards from the top of your library.
  // If you cast a spell this way, pay life equal to its mana value rather than pay its mana cost."
  [
    /^Until end of turn, you may look at the top card of your library any time and you may play cards from the top of your library\.( If you cast a spell this way, pay life equal to its mana value rather than pay its mana cost\.)?$/,
    (m) => [{
      type: 'standing_rule',
      until: 'eot',
      text: m[0]!,
      abilities: [
        { kind: 'static', text: 'You may look at the top card of your library any time.', effect: { type: 'player_rule', who: 'you', rule: 'look_at_top' } },
        { kind: 'static', text: 'You may play cards from the top of your library.', effect: { type: 'top_permission', lands: true, spells: {}, ...(m[1] ? { lifeCost: true } : {}) } },
      ],
    }],
  ],
  // Perch Protection: "all permanents you control phase out, and until your next turn, your life total can't change and you gain protection
  // from everything."
  [
    /^All permanents you control phase out, and (until your next turn, your life total can't change and you gain protection from everything)\.$/,
    (_m, b) => {
      const rest = effectsOf('Until your next turn, your life total can\'t change and you gain protection from everything.', b);
      return rest && [...rest, { type: 'phase_out', what: all({ controller: 'you' }) }];
    },
  ],
  // Grist: "… then mill a card. If an Insect card was milled this way, put a loyalty counter on ~ and repeat this process."
  [
    /^(.+\.) If (an? .+? card) was milled this way, (.+?) and repeat this process\.$/s,
    (m, b) => {
      const once = effectsOf(m[1], b);
      const filter = once && cards(m[2]!.replace(/^an? /, ''), b);
      const then = filter && effectsOf(`${m[3]}.`, b);
      if (!then || b.targets.length) return null;
      return [{ type: 'repeat', times: 999, while: { type: 'amount', amount: { kind: 'count_of', of: { ref: 'milled_this_way' }, filter }, op: 'ge', n: 1 }, effects: once!, then }];
    },
  ],
  // Reckless Handling: "… then discard a card at random. If an artifact card was discarded this way, ~ deals 2 damage to each opponent."
  [
    /^If an? (.+? card) was discarded this way, ([^.]+)\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      const effects = filter && effectsOf(`${m[2]}.`, b);
      return effects && [{ type: 'if', cond: { type: 'amount', amount: { kind: 'discarded_this_way', filter }, op: 'ge', n: 1 }, effects }];
    },
  ],
  // Animist's Awakening: "Spell mastery — If there are two or more …, untap those lands." is a line of its own.
  // Kindred Summons: "Choose a creature type. Reveal cards from the top of your library until you reveal X creature cards of the chosen
  // type, where X is the number of creatures you control of that type. Put those cards onto the battlefield, then shuffle the rest of the
  // revealed cards into your library."
  [
    /^Choose a creature type\. Reveal cards from the top of your library until you reveal X creature cards of the chosen type, where X is the number of creatures you control of that type\. Put those cards onto the battlefield, then shuffle the rest of the revealed cards into your library\.$/,
    () => {
      const ofType: ObjectFilter = { types: ['Creature'], subtypesChosenThisWay: true };
      return [
        { type: 'choose_value', choice: 'creature_type', each: true, scope: 'you' },
        { type: 'exile_until', who: YOU, filter: ofType, amount: { kind: 'count', filter: { ...ofType, controller: 'you' } }, reveal: true },
        move(CREATED, 'battlefield', { under: 'you' }),
        move({ ref: 'looked_at' }, 'library', { position: 'shuffle' }),
      ];
    },
  ],
  // "Put those cards onto the battlefield tapped and the rest on the bottom of your library in a random order."; "Put all creature cards
  // revealed this way into your hand and the rest …": the cards looked for, and the others.
  [
    /^Put (?:those(?: [a-z]+)? cards|that card|all [a-z]+ cards revealed this way|the revealed [a-z]+ cards) (onto the battlefield|into your hand|into your graveyard)( tapped)?(?:,)? (?:and|then put|then shuffle) the rest (?:of the revealed cards )?(?:(on the bottom of your library in (?:a random|any) order)|(into your (graveyard|hand|library)))\.$/,
    (m, b) => {
      if (b.card?.ref !== 'created' || b.cards?.ref !== 'looked_at') return null;
      const to = /battlefield/.test(m[1]!) ? 'battlefield' : /hand/.test(m[1]!) ? 'hand' : 'graveyard';
      const rest = m[3] ? move(b.cards, 'library', / any order/.test(m[3]) ? { position: 'bottom', order: 'any' } : { position: 'bottom_random' }) : m[5] === 'library' ? move(b.cards, 'library', { position: 'shuffle' }) : move(b.cards, m[5]!);
      return [move(b.card, to, { ...(to === 'battlefield' ? { under: 'you' } : {}), ...(m[2] ? { tapped: true } : {}) }), rest];
    },
  ],
  // Armored Skyhunter: "If an Equipment is put onto the battlefield this way, you may attach it to a creature you control."
  [
    /^If an? (Equipment|Aura) is put onto the battlefield this way, you may attach it to (a creature you control|~)\.$/,
    (m, b) => {
      const cond: ConditionNode = { type: 'is', of: MOVED, filter: { subtypes: [m[1]!] } } as ConditionNode;
      if (m[2] === '~') return [{ type: 'if', cond, effects: [{ type: 'may', effects: [{ type: 'attach', what: MOVED, to: { ref: 'self' } }] }] }];
      const to = filterOf('creature you control', b);
      return to && [{ type: 'if', cond, effects: [{ type: 'attach', what: MOVED, choose: to, optional: true }] }];
    },
  ],
  // Invert Polarity: "Choose target spell, then flip a coin. If you win the flip, gain control of that spell and you may choose new
  // targets for it. If you lose the flip, counter that spell."
  [
    /^Choose (target [^.]*?spell), then flip a coin\. If you win the flip, gain control of that spell and you may choose new targets for it\. If you lose the flip, counter that spell\.$/,
    (m, b) => {
      const what = object(m[1]!, b)?.ref;
      if (!what) return null;
      return [
        { type: 'flip_coin' },
        { type: 'if', cond: { type: 'won_flip' }, effects: [{ type: 'gain_control', what }, { type: 'may', effects: [{ type: 'retarget', what }] }], else: [{ type: 'counter', what }] },
      ];
    },
  ],
  // Krark, the Thumbless: "flip a coin. If you lose the flip, return that spell to its owner's hand. If you win the flip, copy that
  // spell, and you may choose new targets for the copy."
  [
    /^Flip a coin\. If you (win|lose) the flip, ([^.]+)\. If you (win|lose) the flip, ([^.]+)\.$/,
    (m, b) => {
      if (m[1] === m[3]) return null;
      const read = (t: string) => {
        const c = b.clone();
        const effects = effectsOf(`${t.replace(/, and you may choose new targets for the copy$/, '. You may choose new targets for the copy')}.`, c);
        return effects && c.targets.length === b.targets.length ? effects : null;
      };
      const [one, two] = [read(m[2]!), read(m[4]!)];
      return one && two ? [{ type: 'flip_coin' }, { type: 'if', cond: { type: 'won_flip', ...(m[1] === 'lose' ? { not: true } : {}) }, effects: one, else: two }] : null;
    },
  ],
  // Lifestream's Blessing, Mana Sculpt and others say "that much" of something counted before; see amounts.ts.
  // Slaughter the Strong: "Each player chooses any number of creatures they control with total power 4 or less, then sacrifices all other
  // creatures they control."
  [
    /^Each player chooses any number of (\w+) they control with total power (\d+) or less, then sacrifices all other \1 they control\.$/,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      return filter && [
        { type: 'for_each', players: each('each'), effects: [choose(all({ ...filter, controlledBy: EACH }), { chooser: EACH, optional: true, totalPower: Number(m[2]), mark: true })] },
        { type: 'sacrifice', what: all({ ...filter, notPicked: true }), byController: true },
      ];
    },
  ],
  // Resourceful Defense: "Move any number of counters from target permanent you control onto a second target permanent you control."
  [
    /^Move any number of counters from (target [^.]+?) onto (?:a second |another )?(target [^.]+?)\.$/,
    (m, b) => {
      const from = object(m[1]!, b);
      const to = from && object(m[2]!, b);
      return to ? [{ type: 'move_counters', from: from!.ref, to: to.ref, amount: 'any' }] : null;
    },
  ],
  // "put those counters on target permanent you control." after "if it had counters on it".
  [
    /^Put (?:those counters|its counters) on (target [^.]+|~)\.$/,
    (m, b) => {
      const to = object(m[1]!, b);
      return to && b.it?.ref !== 'self' ? [{ type: 'put_lki_counters', to: to.ref }] : null;
    },
  ],
  // Breena: "that attacking player draws a card and you put two +1/+1 counters on a creature you control."
  [
    /^That attacking player ([^.]+?) and you ([^.]+)\.$/,
    (m, b) => {
      if (b.player?.ref !== 'trigger_player') return null;
      const theirs = effectsOf(`That player ${m[1]}.`, b);
      const mine = theirs && effectsOf(`You ${m[2]}.`, b);
      return mine && [...theirs, ...mine];
    },
  ],
  // Emrakul's and others' "that player gains control of ~, untaps it, and puts a +1/+1 counter on it."
  [
    /^That player gains control of ~(?:, untaps it)?(?:,? and puts (an?|two|three) (\S+) counters? on it)?\.(?: (It gains haste until end of turn)\.)?$/,
    (m, b) => {
      if (!b.player) return null;
      const n = m[1] ? num(m[1]) : null;
      const me: Ref = { ref: 'self' };
      const haste = m[3] ? effectsOf('~ gains haste until end of turn.', b) : [];
      return haste && [{ type: 'gain_control', what: me, to: b.player }, ...(/untaps/.test(m[0]!) ? [{ type: 'untap', what: me } as EffectNode] : []), ...(m[1] ? [{ type: 'add_counters', what: me, counter: m[2]!, amount: n ?? 1 } as EffectNode] : []), ...haste];
    },
  ],
  // Stagger — "until your next turn, if a source would deal damage to that player or a permanent that player controls, it deals double that
  // damage instead."
  [
    /^Until your next turn, if a source would deal damage to that player or a permanent that player controls, it deals double that damage instead\.$/,
    (m, b) => (b.player ? [{ type: 'standing_rule', until: 'your_next_turn', who: b.player, text: m[0]!, abilities: [{ kind: 'static', text: 'If a source would deal damage to the chosen player or a permanent the chosen player controls, it deals double that damage instead.', effect: { type: 'replace_quantity', event: 'damage', op: 'double', damage: { players: 'chosen', objects: 'theirs' } } }] }] : null),
  ],
  // Summon: Yojimbo: "Until your next turn, creatures can't attack you unless their controller pays {2} for each of those creatures."
  [
    /^Until your next turn, creatures can't attack you( or planeswalkers you control)? unless their controller pays (\{\d+\}) for each of those creatures\.$/,
    (m) => [{ type: 'standing_rule', until: 'your_next_turn', text: m[0]!, abilities: [{ kind: 'static', text: cap(m[0]!.slice(22)), effect: { type: 'attack_tax', cost: m[2]!, ...(m[1] ? { planeswalkers: true } : {}) } }] }],
  ],
  // Scholar of New Horizons: "Search your library for a Plains card and reveal it. If an opponent controls more lands than you, you may put
  // that card onto the battlefield tapped. If you don't put the card onto the battlefield, put it into your hand. Then shuffle."
  [
    /^Search your library for (an? .+? card(?: with [^.]+?)?) and reveal it\. If ([^.]+?), you may put (?:that card|it) onto the battlefield( tapped)?\. If you don't put (?:the|that) card onto the battlefield, put it into your hand\. Then shuffle\.$/,
    (m, b) => {
      const cond = parseCondition(m[2]!, b);
      const found = cond && effectsOf(`Search your library for ${m[1]}, reveal it, put it into your hand, then shuffle.`, b);
      if (found?.length !== 1 || found[0]!.type !== 'search') return null;
      const hand = move(CREATED, 'hand');
      const then: EffectNode[] = [{ type: 'if', cond, effects: [{ type: 'may_do', effects: [move(CREATED, 'battlefield', { under: 'you', ...(m[3] ? { tapped: true } : {}) })], else: [hand] }], else: [hand] }];
      return [{ ...found[0]!, to: 'library', then }];
    },
  ],
  // Seedship Impact-like and Kalemne-like texts: "that spell's controller" is read by nouns.ts.
  // Bonny Pall, Eladamri: "Reveal a card from your hand or the top card of your library. If you reveal a creature card this way, put it
  // onto the battlefield."
  [
    /^Reveal a card from your hand or the top card of your library\. If you reveal an? (.+? card) this way, put it onto the battlefield\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      if (!filter) return null;
      const onto = (what: Ref): EffectNode => ({ type: 'if', cond: { type: 'is', of: what, filter }, effects: [move(what, 'battlefield', { under: 'you' })] });
      return [{ type: 'choose_one', labels: ['a card from your hand', 'the top card of your library'], options: [
        [choose(all({ zone: 'hand', owner: 'you' }), { amount: 1, reveal: true, then: [onto(CREATED)] })],
        [{ type: 'look_at_top', amount: 1, who: YOU, reveal: true }, onto({ ref: 'looked_at' })],
      ] }];
    },
  ],
  // Demonstrate (CR 702.144a): "You may copy it and you may choose new targets for the copy. If you copy the spell, choose an opponent. That
  // player copies the spell and may choose new targets for that copy."
  [
    /^You may copy (?:it|~) and you may choose new targets for the copy\. If you copy the spell, choose an opponent\. That player copies the spell and may choose new targets for that copy\.$/,
    () => {
      const copy: EffectNode = { type: 'copy_spell', what: { ref: 'self' }, newTargets: true };
      return [{ type: 'may_do', effects: [copy], then: [{ type: 'choose_opponent' }, { type: 'players_do', players: { ref: 'chosen_opponent' }, effects: [copy] }] }];
    },
  ],
  // Chandra, Awakened Inferno: 'Each opponent gets an emblem with "…"'
  [
    /^(Each opponent|Each player|Target opponent|Target player) gets (an emblem with .+)\.?$/,
    (m, b) => {
      const who = parsePlayerRef(m[1]!.toLowerCase(), b);
      const mine = who && effectsOf(`You get ${m[2]!.replace(/\.$/, '')}.`, b);
      return mine && [{ type: 'players_do', players: who, effects: mine }];
    },
  ],
  // Nautiloid Ship: "You may put a creature card exiled with this Vehicle onto the battlefield under your control."; Bonny Pall: "You may
  // put a land card from your hand or graveyard onto the battlefield."
  [
    /^You may put an? ((?:.+? )?card) (exiled with ~|from (?:your hand or graveyard|your graveyard or hand)) onto the battlefield( tapped)?( under your control)?\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b) ?? (m[1] === 'card' ? {} : null);
      if (!filter) return null;
      const from = /^exiled/.test(m[2]!) ? ({ ref: 'exiled_with' } as Ref) : all({ anyOf: [{ zone: 'hand', owner: 'you' }, { zone: 'graveyard', owner: 'you' }] });
      return [choose(from, { ...(Object.keys(filter).length ? { filter } : {}), amount: 1, optional: true, then: [move(CREATED, 'battlefield', { under: 'you', ...(m[3] ? { tapped: true } : {}) })] })];
    },
  ],
  // Songbirds' Blessing: "You may put that card onto the battlefield. If you don't, put it into your hand."
  [
    /^You may put (?:that card|it) onto the battlefield( tapped)?( under your control)?\. If you don't, put (?:it|that card) into your (hand|graveyard)\.$/,
    (m, b) => {
      if (!b.card) return null;
      const onto = move(b.card, 'battlefield', { under: 'you', ...(m[1] ? { tapped: true } : {}) });
      return [{ type: 'may_do', effects: [onto], else: [move(b.card, m[3]!)] }];
    },
  ],
  // Rikku: "Move a counter from target creature an opponent controls onto target creature you control." — of a kind you choose.
  [
    /^Move a counter from (target [^.]+?) onto (?:another )?(target [^.]+?)\.$/,
    (m, b) => {
      const from = object(m[1]!, b);
      const to = from && object(m[2]!, b);
      return to ? [{ type: 'move_counters', from: from!.ref, to: to.ref, counter: 'any', amount: 1 }] : null;
    },
  ],
  // Court of Locthwain: "Until end of turn, you may cast a spell from among cards exiled with this enchantment without paying its mana cost."
  [
    /^Until (end of turn|the end of your next turn), you may cast an? ((?:.+? )?spell) from among cards exiled with ~( without paying its mana cost)?\.$/,
    (m, b) => {
      const filter = m[2] === 'spell' ? {} : cards(m[2]!.replace(/ spell$/, ' card'), b);
      if (!filter) return null;
      return [{ type: 'grant_play', what: { ref: 'exiled_with' }, mode: 'cast', one: true, ...(m[1] === 'end of turn' ? {} : { until: 'next_turn' }), ...(m[3] ? { free: true } : {}), ...(Object.keys(filter).length ? { filter } : {}) }];
    },
  ],
  // Atraxa, Grand Unifier: "For each card type, you may put a card of that type from among the revealed cards into your hand."
  [
    /^For each (card type|permanent type|color), you may put a card of that (?:type|color) from among (?:the (?:revealed|exiled|milled) cards|them|those cards) (into your hand|onto the battlefield)\.$/,
    (m, b) => {
      if (!b.cards) return null;
      const kinds = m[1] === 'color' ? ['W', 'U', 'B', 'R', 'G'].map((c) => ({ colors: [c] })) : ['Artifact', 'Battle', 'Creature', 'Enchantment', ...(m[1] === 'card type' ? ['Instant', 'Sorcery', 'Kindred'] : []), 'Land', 'Planeswalker'].map((t) => ({ types: [t] }));
      return [choose(b.cards, { each: kinds, optional: true, then: [m[2]!.startsWith('into') ? move(CREATED, 'hand') : move(CREATED, 'battlefield', { under: 'you' })] })];
    },
  ],
  // Deadbridge Chant: "Choose a card at random in your graveyard. If it's a creature card, put it onto the battlefield. Otherwise, put it
  // into your hand."
  [/^Choose a card at random (?:in|from) your graveyard\.$/, () => [choose(all({ zone: 'graveyard', owner: 'you' }), { amount: 1, random: true })]],
  // Mnemonic Deluge: "Copy that card three times. You may cast the copies without paying their mana costs."
  [
    /^Copy (?:that card|it|the exiled card) (twice|three times)\. You may cast the copies without paying their mana costs\.$/,
    (m, b) => b.card && [{ type: 'repeat', times: m[1] === 'twice' ? 2 : 3, effects: [{ type: 'cast_copy_of', what: b.card }] }],
  ],
  // Ajani, Strength of the Pride: "If you have at least 15 life more than your starting life total, exile ~ and each artifact and creature your
  // opponents control."
  [
    /^(?:If ([^.]+?), )?([Ee]xile|[Dd]estroy|[Tt]ap) (~|target [^.,]+?) and (each [^.,]+)\.$/,
    (m, b) => {
      const cond = m[1] ? parseCondition(m[1], b) : null;
      const both = m[1] && !cond ? null : effectsOf(`${cap(m[2]!)} ${m[3]}.`, b);
      const rest = both && effectsOf(`${cap(m[2]!)} ${m[4]}.`, b);
      if (!rest) return null;
      return cond ? [{ type: 'if', cond, effects: [...both!, ...rest] }] : [...both!, ...rest];
    },
  ],
  // Rundvelt Hordemaster: "If it's a Goblin creature card, you may cast that card until the end of your next turn."
  [
    /^(?:If it's an? ([^,]+? card), y|Y)ou may (cast|play) (?:it|that card) (this turn|until end of turn|until the end of your next turn|until your next end step)\.$/,
    (m, b) => {
      const filter = m[1] ? cards(m[1], b) : {};
      if (!b.card || !filter) return null;
      const until = { 'until the end of your next turn': 'next_turn', 'until your next end step': 'next_end_step' }[m[3]!];
      const play: EffectNode = { type: 'grant_play', what: b.card, mode: m[2]!, ...(until ? { until } : {}) };
      return [m[1] ? { type: 'if', cond: { type: 'is', of: b.card, filter }, effects: [play] } : play];
    },
  ],
  // Geode Golem: "You may cast your commander from the command zone without paying its mana cost."
  [
    /^You may cast your commander from the command zone without paying its mana cost\.$/,
    () => [{ type: 'cast_among_free', what: all({ zone: 'command', commander: true, owner: 'you' }), amount: 1 }],
  ],
  // Moonmist: "Transform all Humans. Prevent all combat damage that would be dealt this turn by creatures other than Werewolves and
  // Wolves."; Surge of Salvation: "Prevent all damage that black and/or red sources would deal to creatures you control this turn."
  [/^Transform (all|each) ([^.]+)\.$/, (m, b) => { const filter = filterOf(m[2]!, b); return filter && [{ type: 'transform', what: all(filter) }]; }],
  [
    /^Prevent all (combat )?damage that would be dealt this turn by creatures other than ([A-Z][a-z]+)(?: and ([A-Z][a-z]+))?\.$/,
    (m, b) => {
      const kinds = [m[2]!, m[3]].filter(Boolean).map((w) => filterOf(w!, b)?.subtypes?.[0]);
      return kinds.every(Boolean) ? [{ type: 'prevent', amount: 'all', ...(m[1] ? { combat: true } : {}), by: all({ types: ['Creature'], notSubtypes: kinds as string[] }) }] : null;
    },
  ],
  [
    /^Prevent all damage that (white|blue|black|red|green)(?: and\/or (white|blue|black|red|green))? sources would deal to ([^.]+?) this turn\.$/,
    (m, b) => {
      const to = filterOf(m[3]!, b);
      const colors = [m[1], m[2]].filter(Boolean).map((w) => COLOR_WORDS[w!]!);
      return to && [{ type: 'prevent', amount: 'all', to: all(to), by: all({ colors }) }];
    },
  ],
  // Cauldron of Souls: "Choose any number of target creatures. Each of those creatures gains persist until end of turn."
  [
    /^Choose ((?:any number of|up to \w+|one or two|two|three) target creatures)\. (?:Each of t|T)hose creatures gains? ([^.]+)\.$/,
    (m, b) => effectsOf(`${cap(m[1]!)} each gain ${m[2]}.`, b),
  ],
  // Scavenged Brawler: "Choose target creature. Put four +1/+1 counters, a flying counter, a vigilance counter, and a lifelink counter on
  // that creature."
  [
    /^(?:Choose (target [^.]+?)\. )?Put ((?:(?:an?|two|three|four) \S+ counters?, )+and (?:an?|two|three|four) \S+ counters?) on (that \w+|target [^.]+|~|it)\.$/,
    (m, b) => {
      const what = object(m[1] ?? m[3]!, b)?.ref;
      if (!what || (m[1] && !/^that /.test(m[3]!)) || (!m[1] && m[3] === 'it' && !b.it)) return null;
      const each = m[2]!.replace(/, and /, ', ').split(', ').map((w) => /^(\S+) (\S+) counters?$/.exec(w)!);
      const counters = each.map((x) => ({ n: /^an?$/.test(x[1]!) ? 1 : num(x[1]!), counter: x[2]! }));
      return counters.every((c) => c.n) ? counters.map((c) => ({ type: 'add_counters', what, counter: c.counter, amount: c.n! })) : null;
    },
  ],
  // Olórin's Searing Light: "Each opponent exiles a creature with the greatest power among creatures that player controls."
  // Minn: "You may put a permanent card with mana value less than or equal to that creature's power from your hand onto the battlefield."
  [
    /^You may put an? ((?:.+? )?card) with mana value less than or equal to (.+?) from your hand onto the battlefield( tapped)?\.$/,
    (m, b) => {
      const filter = m[1] === 'card' ? {} : cards(m[1]!, b);
      const n = filter && parseCount(m[2]!, b);
      return n && [choose(all({ zone: 'hand', owner: 'you' }), { filter: { ...filter, manaValue: { op: 'le', n } }, amount: 1, optional: true, then: [move(CREATED, 'battlefield', { under: 'you', ...(m[3] ? { tapped: true } : {}) })] })];
    },
  ],
  // Fractured Identity: "Exile target nonland permanent. Each player other than its controller creates a token that's a copy of it."
  [
    /^(Exile|Destroy) (target [^.]+?)\. Each player other than its controller creates a token that's a copy of it\.$/,
    (m, b) => {
      const what = object(m[2]!, b)?.ref;
      if (!what) return null;
      const who = each('each', { except: { ref: 'controller_of', of: what } });
      return [m[1] === 'Exile' ? move(what, 'exile') : { type: 'destroy', what }, { type: 'players_do', players: who, effects: [{ type: 'create_token', amount: 1, copyOf: what, who: YOU }] }];
    },
  ],
  // Ghostly Dancers: "Return an enchantment card from your graveyard to your hand or unlock a locked door of a Room you control."
  [
    /^(Return an? [^.]+? card from your graveyard to your hand) or (unlock a locked door of a Room you control)\.$/,
    (m, b) => {
      const [one, two] = [effectsOf(`${m[1]}.`, b), effectsOf(`${cap(m[2]!)}.`, b)];
      return one && two && !b.targets.length ? [{ type: 'choose_one', labels: [m[1]!, cap(m[2]!)], options: [one, two] }] : null;
    },
  ],
  // Emeritus of Ideation: "You may exile eight cards from your graveyard. If you do, this creature becomes prepared."
  [
    /^You may exile (\w+) ((?:[a-z]+ )*cards?) from your graveyard\. If you do, (.+)$/s,
    (m, b) => {
      const amount = /^an?$/.test(m[1]!) ? 1 : num(m[1]!);
      const filter = /^cards?$/.test(m[2]!) ? {} : cards(m[2]!, b);
      const c = b.clone();
      const then = amount !== null && filter && effectsOf(cap(m[3]!), c);
      if (!then) return null;
      b.adopt(c);
      return [{ type: 'may_do', effects: [choose(all({ ...filter, zone: 'graveyard', owner: 'you' }), { amount, then: [move(CREATED, 'exile')] })], then }];
    },
  ],
  // Aang, at the Crossroads: "Transform ~ at the beginning of the next upkeep."
  [
    /^((?:Transform|Sacrifice|Untap|Tap|Exile) ~|(?:You d|D)raw (?:a card|\w+ cards)) at the beginning of the next (upkeep|end step)\.$/,
    (m, b) => {
      const effects = effectsOf(`${m[1]}.`, b);
      return effects && [{ type: 'delayed', step: m[2] === 'upkeep' ? 'upkeep' : 'end', effects }];
    },
  ],
  // Inventory Management: "For each Aura and Equipment you control, you may attach it to a creature you control."
  // Canopy Gargantuan: "Put a number of +1/+1 counters on each other creature you control equal to that creature's toughness."
  // Phyresis Outbreak: "Then each creature your opponents control gets -1/-1 until end of turn for each poison counter its controller has."
  // Necromantic Selection, Come Back Wrong: a card put into a graveyard this way.
  // Determined Iteration: "Populate. The token created this way gains haste. Sacrifice it at the beginning of the next end step."
  [
    /^Populate\. The token created this way (.+)$/s,
    (m, b) => {
      const c = b.clone();
      c.it = CREATED;
      const rest = effectsOf(`It ${m[1]!}`, c);
      return rest && [{ type: 'populate' }, ...rest];
    },
  ],
  // Doubling Cube.
  [/^Double the amount of each type of unspent mana you have\.$/, () => [{ type: 'double_mana' }]],
  // Dina's Guidance: "Search your library for a creature card, reveal it, put it into your hand or graveyard, then shuffle."
  [
    /^Search your library for (an? .+? card(?: with [^.,]+?)?), reveal it, put it into your hand or graveyard, then shuffle\.$/,
    (m, b) => {
      const found = effectsOf(`Search your library for ${m[1]}, reveal it, put it into your hand, then shuffle.`, b);
      if (found?.length !== 1 || found[0]!.type !== 'search') return null;
      return [{ ...found[0]!, to: 'library', then: [{ type: 'choose_one', labels: ['into your hand', 'into your graveyard'], options: [[move(CREATED, 'hand')], [move(CREATED, 'graveyard')]] }] }];
    },
  ],
  // Stinging Study: "You draw X cards and you lose X life, where X is the mana value of a commander you own on the battlefield or in the
  // command zone." — yours to choose, if you have two.
  [
    /^(You draw X cards and you lose X life|[^.]+?), where X is the mana value of a commander you own on the battlefield or in the command zone\.$/,
    (m, b) => {
      const c = b.clone();
      c.whereX = manaValue({ ref: 'chosen_object' });
      const then = m[1]!.startsWith('You draw') ? ([{ type: 'draw', amount: c.whereX, who: YOU }, { type: 'lose_life', amount: c.whereX, who: YOU }] as EffectNode[]) : null;
      return then && [choose(all({ commander: true, owner: 'you', anyOf: [{ zone: 'battlefield' }, { zone: 'command' }] }), { amount: 1, then })];
    },
  ],
  // Gluntch: "Choose a player. They …" — one after another.
  [
    /^Choose (a player|an opponent)\. (?:They|That player) ([^.]+)\.$/,
    (m, b) => {
      const c = b.clone();
      const chosen = { ref: 'chosen_opponent' } as Ref;
      c.player = chosen;
      c.named = { ...c.named, 'that player': chosen };
      const effects = effectsOf(`That player ${m[2]!.replace(/^(\w+?)s?\b/, (_x, v: string) => (/(?:s|x|ch|sh)$/.test(v) ? `${v}es` : `${v}s`))}.`, c);
      return effects && c.targets.length === b.targets.length ? [{ type: 'choose_opponent', ...(m[1] === 'a player' ? { any: true } : {}) }, ...effects] : null;
    },
  ],
  // Victory Chimes: "A player of your choice adds {C}."
  [
    /^A player of your choice adds ((?:\{[WUBRGC]\})+)\.$/,
    (m) => [{ type: 'choose_opponent', any: true }, { type: 'players_do', players: { ref: 'chosen_opponent' }, effects: [{ type: 'add_mana', options: [[...m[1]!.matchAll(/\{(\w)\}/g)].map((x) => x[1]!)] }] }],
  ],
  // Rashmi: "You may cast it without paying its mana cost if it's a spell with lesser mana value." is read by sets.ts.
  // Fist of numbers: "Each opponent loses life equal to …" is read elsewhere. "they lose life equal to its mana value" (Brainstealer
  // Dragon): that player, that card.
  [
    /^They (lose|gain) life equal to (?:its|that spell's|that card's|that permanent's) mana value\.$/,
    (m, b) => {
      const who = b.player ?? (b.it?.ref === 'trigger_object' ? ({ ref: 'owner_of', of: b.it } as Ref) : null);
      return who && b.it ? [{ type: m[1] === 'lose' ? 'lose_life' : 'gain_life', amount: manaValue(b.it), who }] : null;
    },
  ],
];

export { parseCount };

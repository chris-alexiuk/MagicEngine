import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import { as } from './brink.js';
import { aimed, like, reflexive, said, stat, together, when } from './loose.js';
import { all, choose, each, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, LOOKED, MOVED, node, rule, SELF, triggered, whoseIs } from './rarer.js';
import type { Binder } from './binder.js';
import { cap, CREATED, move, YOU, type Reader } from './whole.js';

/** The list by how much cards are played, entries 1701 to 2288: the cards from H to P, and some before them. */

const ref = (x: object): Ref => x as unknown as Ref;
const ATTACHED = ref({ ref: 'attached' });
const PLAYER = ref({ ref: 'trigger_player' });
const PICKED_ONES = ref({ ref: 'picked' });
const MINE = { zone: 'graveyard', owner: 'you' };
const COLOR: Record<string, string> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
const last = (b: Binder): Ref => ({ ref: 'target', index: b.targets.length - 1 });
const inHand = (who: Ref, more: object = {}): Ref => all(like({ zone: 'hand', ownedBy: who, ...more }));
const count = (filter: object) => ({ kind: 'count', filter });
const player = (b: Binder, word: string): Ref => aimed(b, { what: 'player', ...(word === 'opponent' ? { player: 'opponent' } : {}), text: `target ${word}` });
/** "When that creature leaves the battlefield this turn, …" (CR 603.7): once, whatever becomes of it later. */
const thisTurn = (words: string, trigger: object, effects: EffectNode[]): EffectNode => node('turn_trigger', { once: true, ability: triggered(words, trigger as never, effects) });
/** "Reveals the top card of their library" of a player, and what comes of it. */
const topCard = (who: Ref, filter: object, yes: EffectNode[], no: EffectNode[] = []): EffectNode[] => [
  node('look_at_top', { amount: 1, who, reveal: true }),
  when(cond('is', { of: LOOKED, filter: { ...filter, zone: 'library' } }), yes, no),
];

export const CREST: Reader[] = [
  // Kjeldoran Elite Guard, Kjeldoran Guard, Heart Wolf.
  [
    /^(.*\btarget (?:\w+ )?creature\b.+ until end of turn)\. When that creature leaves the battlefield this turn, sacrifice ~\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const words = 'When that creature leaves the battlefield this turn, sacrifice this permanent.';
      return first?.length ? [...first, thisTurn(words, { type: 'leaves', subject: all(like({ those: last(b) })) }, [node('sacrifice', { what: SELF })])] : null;
    },
  ],
  // Phantasmal Mount.
  [
    /^(Target creature .+ until end of turn)\. When ~ leaves the battlefield this turn, sacrifice that creature\. When the creature leaves the battlefield this turn, sacrifice ~\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      if (!first?.length) return null;
      const it = last(b);
      return [
        ...first,
        thisTurn('When this creature leaves the battlefield this turn, sacrifice that creature.', { type: 'leaves', subject: SELF }, [node('sacrifice', { what: it })]),
        thisTurn('When the creature leaves the battlefield this turn, sacrifice this creature.', { type: 'leaves', subject: all(like({ those: it })) }, [node('sacrifice', { what: SELF })]),
      ];
    },
  ],
  // War Barge.
  [
    /^(Target creature .+ until end of turn)\. When ~ leaves the battlefield this turn, destroy that creature\. A creature destroyed this way can't be regenerated\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const words = "When this artifact leaves the battlefield this turn, destroy that creature. A creature destroyed this way can't be regenerated.";
      return first?.length ? [...first, thisTurn(words, { type: 'leaves', subject: SELF }, [node('destroy', { what: last(b), noRegen: true })])] : null;
    },
  ],
  // Harmonic Convergence, Plow Under, Rebuking Ceremony.
  [/^Put all enchantments on top of their owners' libraries\.$/i, () => [move(all(like({ types: ['Enchantment'] })), 'library', { position: 'top', order: 'any' })]],
  [
    /^Put two target (land|artifact)s on top of their owners' libraries\.$/i,
    (m, b) => [move(aimed(b, { what: 'object', filter: { types: [cap(m[1]!)] }, count: 2, text: `two target ${m[1]}s` }), 'library', { position: 'top', order: 'any' })],
  ],
  // Harvest Wurm.
  [
    /^Sacrifice (?:it|~) unless you return an? (basic land|\w+) card from your graveyard to your hand\.$/i,
    (m) => {
      const filter = m[1] === 'basic land' ? { types: ['Land'], supertypes: ['Basic'] } : { types: [cap(m[1]!)] };
      return [node('unless_does', { payer: YOU, action: [choose(all(like({ ...filter, ...MINE })), { amount: 1, then: [move(CREATED, 'hand')] })], effects: [node('sacrifice', { what: SELF })] })];
    },
  ],
  // Heretic's Punishment.
  [
    /^Choose any target, then (mill \w+ cards)\. ~ deals damage to that permanent or player equal to the greatest mana value among the milled cards\.$/i,
    (m, b) => {
      const to = aimed(b, { what: 'any', text: 'any target' });
      const gone = said(cap(m[1]!), b);
      return gone?.length ? [...gone, node('deal_damage', { amount: { kind: 'max', parts: ['graveyard', 'exile'].map((zone) => ({ kind: 'greatest', stat: 'mana_value', filter: { zone, those: ref({ ref: 'milled_this_way' }) } })) }, to })] : null;
    },
  ],
  // Hisoka, Minamo Sensei.
  [
    /^(Counter target spell) if it has the same mana value as the discarded card\.$/i,
    (m, b) => {
      const no = said(m[1]!, b);
      return no?.length ? [when(amountIs(stat(last(b), 'mana_value') as never, 'eq', { kind: 'cost_lki', cost: 'discarded', stat: 'mana_value' } as never), no)] : null;
    },
  ],
  // Identity Crisis.
  [
    /^Exile all cards from target (player|opponent)'s hand and graveyard\.$/i,
    (m, b) => {
      const who = player(b, m[1]!);
      return [move(together(inHand(who), all(like({ zone: 'graveyard', ownedBy: who }))), 'exile')];
    },
  ],
  // Illuminate.
  [
    /^~ deals X damage to target creature\. If (?:this spell|~) was kicked with its (\S+) kicker, it deals X damage to that creature's controller\. If (?:this spell|~) was kicked with its (\S+) kicker, you draw X cards\.$/i,
    (m, b) => {
      const it = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      return [
        node('deal_damage', { amount: 'X', to: it }),
        when(cond('kicked_with', { cost: m[1]! }), [node('deal_damage', { amount: 'X', to: whoseIs(it) })]),
        when(cond('kicked_with', { cost: m[2]! }), [node('draw', { amount: 'X', who: YOU })]),
      ];
    },
  ],
  // Joven's Ferrets.
  [
    /^Tap all creatures that blocked ~ this turn\. They don't untap during their controller's next untap step\.$/i,
    () => {
      const them = all(like({ ...CREATURE, blockedThisTurn: true, blockedWith: { those: SELF } }));
      return [node('tap', { what: them }), node('skip_untap', { what: them })];
    },
  ],
  // Kaervek's Hex, Tropical Storm: all of it at once, so once for each creature (CR 120.3).
  [
    /^~ deals 1 damage to each nonblack creature and an additional 1 damage to each green creature\.$/i,
    () => {
      const hit = (amount: number, anyOf: object[]) => node('deal_damage', { amount, to: all(like({ anyOf })) });
      return [
        hit(1, [
          { ...CREATURE, notColors: ['B', 'G'] },
          { ...CREATURE, allColors: ['B', 'G'] },
        ]),
        hit(2, [{ ...CREATURE, colors: ['G'], notColors: ['B'] }]),
      ];
    },
  ],
  [
    /^~ deals X damage to each creature with flying and 1 additional damage to each blue creature\.$/i,
    () => {
      const hit = (amount: unknown, filter: object) => node('deal_damage', { amount, to: all(like({ ...CREATURE, ...filter })) });
      return [hit('X', { keywords: ['flying'], notColors: ['U'] }), hit({ kind: 'x', plus: 1 }, { keywords: ['flying'], colors: ['U'] }), hit(1, { notKeywords: ['flying'], colors: ['U'] })];
    },
  ],
  // Keldon Twilight.
  [
    /^That player sacrifices a creature of their choice that they controlled since the beginning of the turn\.$/i,
    (_m, b) => (b.player ? [node('sacrifice_choice', { who: b.player, filter: { ...CREATURE, heldSinceTurnBegan: true }, amount: 1 })] : null),
  ],
  // Killer Instinct.
  [
    /^Reveal the top card of your library\. If it's a creature card, put it onto the battlefield\. That creature gains haste until end of turn\. Sacrifice it at the beginning of the next end step\.$/i,
    () =>
      topCard(YOU, CREATURE, [
        move(LOOKED, 'battlefield'),
        node('modify', { what: MOVED, keywords: [{ id: 'haste' }], until: 'eot' }),
        node('delayed', { step: 'end', effects: [node('sacrifice', { what: MOVED })] }),
      ]),
  ],
  // Kitsune Palliator.
  [
    /^Prevent the next (\d+) damage that would be dealt to each creature and each player this turn\.$/i,
    (m) => [node('prevent', { amount: Number(m[1]), to: together(all(CREATURE), each('each')) })],
  ],
  // Knight of the Mists.
  [
    /^You may pay ((?:\{\w+\})+)\. If you don't, (destroy target \w+) and it can't be regenerated\.$/i,
    (m, b) => {
      const gone = said(cap(m[2]!), b);
      return gone?.length === 1 && gone[0]!.type === 'destroy' ? [node('may_pay', { cost: m[1]!, effects: [], else: [node('destroy', { ...gone[0]!, noRegen: true })] })] : null;
    },
  ],
  // Laquatus's Disdain.
  [/^Counter target spell cast from a graveyard\.$/i, (_m, b) => [node('counter', { what: aimed(b, { what: 'object', filter: { zone: 'stack', castFromZone: 'graveyard' }, text: 'target spell cast from a graveyard' }) })]],
  // Last Rites.
  [
    /^Discard any number of cards\. Target player reveals their hand, then you choose a nonland card from it for each card discarded this way\. That player discards those cards\.$/i,
    (_m, b) => {
      const who = player(b, 'player');
      return [
        node('discard', { who: YOU, anyNumber: true, amount: 0 }),
        node('look_at_hand', { who, reveal: true }),
        choose(inHand(who, { notTypes: ['Land'] }), { amount: { kind: 'discarded_this_way' }, then: [node('discard', { who, what: CREATED })] }),
      ];
    },
  ],
  // Lava Runner, Retromancer.
  [/^That spell or ability's controller sacrifices a land of their choice\.$/i, () => [node('sacrifice_choice', { who: PLAYER, filter: { types: ['Land'] }, amount: 1 })]],
  [/^~ deals (\d+) damage to that spell or ability's controller\.$/i, (m) => [node('deal_damage', { amount: Number(m[1]), to: PLAYER })]],
  // Lava Storm.
  [
    /^~ deals (\d+) damage to each (attacking|blocking) creature or ~ deals (\d+) damage to each (attacking|blocking) creature\.$/i,
    (m) => {
      const hit = (n: string, combat: string) => [node('deal_damage', { amount: Number(n), to: all(like({ ...CREATURE, combat })) })];
      return [node('choose_one', { labels: [`${m[1]} damage to each ${m[2]} creature`, `${m[3]} damage to each ${m[4]} creature`], options: [hit(m[1]!, m[2]!), hit(m[3]!, m[4]!)] })];
    },
  ],
  // Living Inferno.
  [
    /^~ deals damage equal to its power divided as you choose among any number of target creatures\. Each of those creatures deals damage equal to its power to ~\.$/i,
    (_m, b) => {
      const them = aimed(b, { what: 'object', filter: CREATURE, count: 100, upTo: true, text: 'any number of target creatures' });
      return [
        node('deal_damage', { amount: stat(SELF, 'power'), to: them, divided: true }),
        node('for_each', { objects: them, effects: [node('deal_damage', { amount: stat(ref({ ref: 'affected' }), 'power'), to: SELF, from: ref({ ref: 'affected' }) })] }),
      ];
    },
  ],
  // Lost Hours.
  [
    /^Target player reveals their hand\. You choose a nonland card from it\. That player puts that card into their library third from the top\.$/i,
    (_m, b) => {
      const who = player(b, 'player');
      return [node('look_at_hand', { who, reveal: true }), choose(inHand(who, { notTypes: ['Land'] }), { amount: 1, then: [move(CREATED, 'library', { position: 3 })] })];
    },
  ],
  // Malignant Growth.
  [
    /^That player draws an additional card for each (\w+) counter on ~, then ~ deals damage to the player equal to the number of cards they drew this way\.$/i,
    (m, b) => {
      const who = b.player;
      return who ? [node('draw', { amount: { kind: 'counters', of: SELF, counter: m[1]! }, who }), node('deal_damage', { amount: { kind: 'drawn_this_way', player: who }, to: who })] : null;
    },
  ],
  // Meteor Shower.
  [
    /^~ deals X plus 1 damage divided as you choose among any number of targets\.$/i,
    (_m, b) => [node('deal_damage', { amount: { kind: 'x', plus: 1 }, to: aimed(b, { what: 'any', count: 100, upTo: true, text: 'any number of targets' }), divided: true })],
  ],
  // Mind Extraction.
  [
    /^Target player reveals their hand and discards all cards of each of the sacrificed creature's colors\.$/i,
    (_m, b) => {
      const who = player(b, 'player');
      return [node('look_at_hand', { who, reveal: true }), node('discard', { who, what: inHand(who, { sharesColorWith: { ref: 'sacrificed' } }) })];
    },
  ],
  // Mist of Stagnation.
  [
    /^That player chooses a permanent for each card in their graveyard, then untaps those permanents\.$/i,
    (_m, b) => {
      const who = b.player;
      return who ? [choose(all(like({})), { chooser: who, amount: { kind: 'count_of', of: all(like({ zone: 'graveyard', ownedBy: who })) }, then: [node('untap', { what: CREATED })] })] : null;
    },
  ],
  // Mistfolk.
  [/^Counter target spell that targets ~\.$/i, (_m, b) => [node('counter', { what: aimed(b, { what: 'object', filter: { zone: 'stack', targeting: { filter: { isSource: true } } }, text: 'target spell that targets this creature' }) })]],
  // Monsoon.
  [
    /^Tap all untapped (\w+?)s that player controls and ~ deals X damage to the player, where X is the number of \1s tapped this way\.$/i,
    (m, b) => {
      const who = b.player;
      return who ? [node('tap', { what: all(like({ subtypes: [m[1]!], tapped: false, controlledBy: who })) }), node('deal_damage', { amount: { kind: 'tapped_this_way' }, to: who })] : null;
    },
  ],
  // Moratorium Stone.
  [
    /^Exile target nonland card from a graveyard, all other cards from graveyards with the same name as that card, and all permanents with that name\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: { notTypes: ['Land'], zone: 'graveyard' }, text: 'target nonland card from a graveyard' });
      return [move(together(it, all(like({ zone: 'graveyard', sameNameAs: it, otherThan: it })), all(like({ sameNameAs: it }))), 'exile')];
    },
  ],
  // Mount Velus Manticore.
  [
    /^You may discard a card\. When you do, ~ deals X damage to any target, where X is the number of card types the discarded card has\.$/i,
    (m, b) => {
      const c = b.clone();
      c.targets.length = 0;
      const to = aimed(c, { what: 'any', text: 'any target' });
      const hit = node('deal_damage', { amount: 'X', to });
      const done = { ...reflexive(m[0]!.replace(/^.+?\. /, ''), [hit], c.targets), amount: { kind: 'card_types', discardedThisWay: true } } as EffectNode;
      return [node('may_do', { effects: [node('discard', { amount: 1, who: YOU })], then: [done] })];
    },
  ],
  // Mtenda Lion.
  [
    /^Defending player may pay (\{\w\})\. If that player does, prevent all combat damage that would be dealt by ~ this turn\.$/i,
    (m) => [node('may_pay', { payer: PLAYER, cost: m[1]!, effects: [node('prevent', { amount: 'all', combat: true, by: SELF })] })],
  ],
  // Muse Vessel.
  [
    /^Choose a card exiled with ~\. You may play that card this turn\.$/i,
    () => [choose(ref({ ref: 'exiled_with' }), { amount: 1, then: [node('grant_play', { what: CREATED, mode: 'play', until: 'eot' })] })],
  ],
  // Noggin Whack.
  [
    /^Target player reveals (\w+) cards from their hand\. You choose (\w+) of them\. That player discards those cards\.$/i,
    (m, b) => {
      const who = player(b, 'player');
      const shown = choose(inHand(who), { chooser: who, amount: num(m[1]!), reveal: true, then: [choose(CREATED, { amount: num(m[2]!), then: [node('discard', { who, what: CREATED })] })] });
      return [shown];
    },
  ],
  // Nulltread Gargantuan.
  [/^Put a creature you control on top of its owner's library\.$/i, () => [choose(all(like({ ...CREATURE, controller: 'you' })), { amount: 1, then: [move(CREATED, 'library', { position: 'top' })] })]],
  // Odds // Ends.
  [
    /^Flip a coin\. If it comes up heads, counter target instant or sorcery spell\. If it comes up tails, copy that spell and you may choose new targets for the copy\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: { zone: 'stack', types: ['Instant', 'Sorcery'] }, text: 'target instant or sorcery spell' });
      return [node('flip_coin', { sides: true }), when(cond('won_flip', {}), [node('counter', { what: it })], [node('copy_spell', { what: it, newTargets: true })])];
    },
  ],
  // Ouphe Vandals.
  [
    /^Counter target activated ability from an artifact source and destroy that artifact if it's on the battlefield\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'ability', abilities: ['activated'], source: { types: ['Artifact'] }, text: 'target activated ability from an artifact source' });
      return [node('counter', { what: it }), node('destroy', { what: ref({ ref: 'countered_source' }) })];
    },
  ],
  // Paroxysm.
  [
    /^That player reveals the top card of their library\. If that card is a land card, destroy that creature\. Otherwise, it gets \+(\d)\/\+(\d) until end of turn\.$/i,
    (m, b) =>
      b.player
        ? topCard(
            b.player,
            { types: ['Land'] },
            [node('destroy', { what: ATTACHED })],
            [node('modify', { what: ATTACHED, power: Number(m[1]), toughness: Number(m[2]), until: 'eot' })],
          )
        : null,
  ],
  // Pattern Matcher.
  [
    /^You may search your library for a card with the same name as another creature you control, reveal it, put it into your hand, then shuffle\.$/i,
    () => [node('may', { effects: [node('search', { filter: { sameNameAs: all(like({ ...CREATURE, controller: 'you', other: true })) }, amount: 1, to: 'hand', reveal: true })] })],
  ],
  // Perilous Predicament.
  [
    /^Each opponent sacrifices an artifact creature and a nonartifact creature of their choice\.$/i,
    () => [
      node('sacrifice_choice', { who: each('opponents'), filter: { allTypes: ['Artifact', 'Creature'] }, amount: 1 }),
      node('sacrifice_choice', { who: each('opponents'), filter: { ...CREATURE, notTypes: ['Artifact'] }, amount: 1 }),
    ],
  ],
  // Phosphorescent Feast.
  [
    /^Reveal any number of cards in your hand\. You gain (\d+) life for each (white|blue|black|red|green) mana symbol in those cards' mana costs\.$/i,
    (m) => [
      choose(inHand(YOU), {
        reveal: true,
        then: [node('gain_life', { amount: { kind: 'mana_symbols', colors: [COLOR[m[2]!.toLowerCase()]], of: CREATED, times: Number(m[1]) }, who: YOU })],
      }),
    ],
  ],
  // Pitchstone Wall.
  [
    /^You may sacrifice ~\. If you do, return the discarded card from your graveyard to your hand\.$/i,
    () => [node('may_do', { effects: [node('sacrifice', { what: SELF })], then: [move(IT, 'hand')] })],
  ],
  // Planar Overlay: one land may be chosen for more than one type.
  [
    /^Each player chooses a land they control of each basic land type\. Return those lands to their owners' hands\.$/i,
    () => {
      const one = (type: string) => choose(all(like({ types: ['Land'], subtypes: [type], controlledBy: EACH })), { chooser: EACH, amount: 1, mark: true });
      return [node('for_each', { players: each('each'), effects: ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].map(one) }), move(PICKED_ONES, 'hand')];
    },
  ],
  // Purgatory.
  [
    /^You may pay ((?:\{\w+\})+) and (\d+) life\. If you do, return a card exiled with ~ to the battlefield\.$/i,
    (m) => [node('may_pay', { cost: m[1]!, life: Number(m[2]), effects: [choose(ref({ ref: 'exiled_with' }), { amount: 1, then: [move(CREATED, 'battlefield')] })] })],
  ],
  // Elkin Bottle.
  [
    /^Exile the top card of your library\. Until the beginning of your next upkeep, you may play that card\.$/i,
    () => [node('exile_top', { amount: 1, who: YOU }), node('grant_play', { what: MOVED, mode: 'play', until: 'your_next_upkeep' })],
  ],
  // Grinning Totem.
  [
    /^(Search target opponent's library for a card and exile it\. Then that player shuffles)\. Until the beginning of your next upkeep, you may play that card\. At the beginning of your next upkeep, if you haven't played it, put it into its owner's graveyard\.$/i,
    (m, b) => {
      const gone = said(m[1]!, b);
      if (!gone?.length) return null;
      const later = when(cond('is', { of: CREATED, filter: { zone: 'exile' } }), [move(CREATED, 'graveyard')]);
      return [...gone, node('grant_play', { what: CREATED, mode: 'play', until: 'your_next_upkeep' }), node('delayed', { step: 'upkeep', whose: 'you', effects: [later] })];
    },
  ],
  // Spatial Binding, Ertai's Familiar.
  [
    /^Until your next upkeep, (target permanent|~) can't phase out\.$/i,
    (m, b) => [node('modify', { what: m[1] === '~' ? SELF : aimed(b, { what: 'object', filter: {}, text: 'target permanent' }), rules: ['cant_phase_out'], until: 'your_next_upkeep' })],
  ],
  // Cycle of Life.
  [
    /^Target creature you cast this turn has base power and toughness (\d+)\/(\d+) until your next upkeep\. At the beginning of your next upkeep, put a \+1\/\+1 counter on that creature\.$/i,
    (m, b) => {
      const it = aimed(b, { what: 'object', filter: { ...CREATURE, castThisTurn: { by: 'you' } }, text: 'target creature you cast this turn' });
      const grown = node('delayed', { step: 'upkeep', whose: 'you', effects: [node('add_counters', { what: it, counter: '+1/+1', amount: 1 })] });
      return [node('modify', { what: it, setPower: Number(m[1]), setToughness: Number(m[2]), until: 'your_next_upkeep' }), grown];
    },
  ],
  // Gabriel Angelfire.
  [
    /^Choose flying, first strike, trample, or rampage 3\. ~ gains that ability until your next upkeep\.$/i,
    (_m, b) => {
      const words = ['flying', 'first strike', 'trample', 'rampage 3'];
      const options = words.map((w) => said(`~ gains ${w} until your next upkeep`, b));
      return options.every((o) => o?.length) ? [node('choose_one', { labels: words.map(cap), options })] : null;
    },
  ],
  // Excavator.
  [
    /^Target creature gains landwalk of each of the land types of the sacrificed land until end of turn\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      const walk = (type: string) =>
        when(cond('is', { of: { ref: 'sacrificed' }, filter: { subtypes: [type] } }), [node('modify', { what: it, keywords: [{ id: 'landwalk', text: type.toLowerCase() }], until: 'eot' })]);
      return ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].map(walk);
    },
  ],
  // Giant Albatross.
  [
    /^You may pay ((?:\{\w+\})+)\. If you do, for each creature that dealt damage to ~ this turn, destroy that creature unless its controller pays (\d+) life\. A creature destroyed this way can't be regenerated\.$/i,
    (m) => {
      const it = ref({ ref: 'affected' });
      const gone = node('unless_pays', { payer: whoseIs(it), cost: '', life: Number(m[2]), effects: [node('destroy', { what: it, noRegen: true })] });
      return [node('may_pay', { cost: m[1]!, effects: [node('for_each', { objects: all(like({ ...CREATURE, dealtDamageToSource: true })), effects: [gone] })] })];
    },
  ],
  // Guard Dogs.
  [
    /^Choose a permanent you control\. Prevent all combat damage target creature would deal this turn if it shares a color with that permanent\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      return [
        choose(all(like({ controller: 'you' })), {
          amount: 1,
          then: [when(cond('is', { of: it, filter: { sharesColorWith: CREATED } }), [node('prevent', { amount: 'all', combat: true, by: it })])],
        }),
      ];
    },
  ],
  // Feint.
  [
    /^Tap all creatures blocking target attacking creature\. Prevent all combat damage that would be dealt this turn by that creature and each creature blocking it\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: { ...CREATURE, combat: 'attacking' }, text: 'target attacking creature' });
      const them = all(like({ ...CREATURE, combatPartner: { those: it } }));
      return [node('tap', { what: them }), node('prevent', { amount: 'all', combat: true, by: together(it, them) })];
    },
  ],
  // Hour of Glory.
  [
    /^Exile target creature\. If that creature was a God, its controller reveals their hand and exiles all cards from it with the same name as that creature\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      const who = whoseIs(it);
      return [
        move(it, 'exile'),
        when(cond('is', { of: it, filter: { subtypes: ['God'] } }), [node('look_at_hand', { who, reveal: true }), move(inHand(who, { sameNameAs: it }), 'exile')]),
      ];
    },
  ],
];

/** Lines said in other words, for OTHER_WORDS. */
export const CREST_LINES: OtherWords[] = [
  // Howling Galefang, Warden of the Beyond.
  [
    /^~ has (\w[\w ]*) as long as you own a card in exile that has an Adventure\.$/,
    (m) => [as(`~ has ${m[1]}.`, (a) => a.kind === 'static' && { effect: { ...(a.effect as object), condition: amountIs({ kind: 'count_of', of: all(like({ zone: 'exile', owner: 'you', hasAdventure: true })) } as never, 'ge', 1) } }, m[0]!)],
  ],
  [
    /^~ gets \+(\d)\/\+(\d) as long as an opponent owns a card in exile\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, power: Number(m[1]), toughness: Number(m[2]), condition: amountIs({ kind: 'count_of', of: all(like({ zone: 'exile', owner: 'opponent' })) } as never, 'ge', 1) }, m[0]!)],
  ],
  // Hundred-Battle Veteran.
  [
    /^As long as there are (\w+) or more different kinds of counters among creatures you control, ~ gets \+(\d)\/\+(\d)\.$/,
    (m) => [
      rule(
        { type: 'continuous', affected: SELF, power: Number(m[2]), toughness: Number(m[3]), condition: amountIs({ kind: 'counters_among', filter: { ...CREATURE, controller: 'you' }, kinds: true } as never, 'ge', num(m[1]!)!) },
        m[0]!,
      ),
    ],
  ],
  // Mutagen Connoisseur.
  [
    /^~ gets \+(\d)\/\+(\d) for each transformed permanent you control\.$/,
    (m) => {
      const n = (k: string) => (Number(k) ? { ...count({ transformed: true, controller: 'you' }), times: Number(k) } : 0);
      return [rule({ type: 'continuous', affected: SELF, power: n(m[1]!), toughness: n(m[2]!) }, m[0]!)];
    },
  ],
  // Oculus Whelp.
  [
    /^As long as you control a transformed permanent, ~ has (QUOTED_\d+)\.?$/,
    (m) => [as(`~ has ${m[1]}.`, (a) => a.kind === 'static' && { effect: { ...(a.effect as object), condition: cond('count', { who: 'you', filter: { transformed: true }, min: 1 }) } }, m[0]!)],
  ],
  // Justice: whether it was a creature or a spell, once for each.
  [
    /^Whenever a red creature or spell deals damage, ~ deals that much damage to that creature's or spell's controller\.$/,
    (m) => {
      const back = [node('deal_damage', { amount: { kind: 'event' }, to: whoseIs(IT) })];
      const one = (filter: object) => triggered(m[0]!, { type: 'deals_damage', subject: all(like(filter)) } as never, back);
      return [one({ ...CREATURE, colors: ['R'] }), one({ zone: 'stack', colors: ['R'] })];
    },
  ],
  // Mangara's Blessing.
  [
    /^When a spell or ability an opponent controls causes you to discard ~, you gain (\d+) life, and you return ~ from your graveyard to your hand at the beginning of the next end step\.$/,
    (m) => [
      as(
        `When a spell or ability an opponent controls causes you to discard ~, you gain ${m[1]} life.`,
        (a) => a.kind === 'triggered' && { effects: [...(a.effects as EffectNode[]), node('delayed', { step: 'end', effects: [move(SELF, 'hand')] })] },
        m[0]!,
      ),
    ],
  ],
  // Prison Barricade, the volvers: what it enters with is only there if it was kicked (CR 702.33e).
  [
    /^If ~ was kicked(?: with its (\S+) kicker)?, it enters with (an?|\w+) \+1\/\+1 counters? on it and with (QUOTED_\d+)\.?$/,
    (m) => {
      const kicked = m[1] ? cond('kicked_with', { cost: m[1] }) : cond('kicked', {});
      const how = m[1] ? ` with its ${m[1]} kicker` : '';
      const n = num(m[2]!) ?? 1;
      return [
        `If ~ was kicked${how}, it enters with ${n === 1 ? 'a +1/+1 counter' : `${m[2]} +1/+1 counters`} on it.`,
        as(`~ has ${m[3]}.`, (a) => a.kind === 'static' && { effect: { ...(a.effect as object), condition: kicked } }, m[0]!),
      ];
    },
  ],
  // Kemba's Legion.
  [
    /^~ can block an additional creature each combat for each Equipment attached to ~\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, combat: { extraBlocks: { kind: 'count_of', of: all(like({ subtypes: ['Equipment'], attachedTo: 'self' })) } } }, m[0]!)],
  ],
  // Magma Burst.
  [
    /^~ deals (\d+) damage to any target\. If ~ was kicked, it deals (\d+) damage to another target\.$/,
    (m) => {
      const one = { what: 'any', text: 'any target' };
      const hit = (n: string, index: number) => node('deal_damage', { amount: Number(n), to: { ref: 'target', index } as Ref });
      const kicked = { condition: cond('kicked', {}), targets: [one, { what: 'any', text: 'another target' }], effects: [hit(m[1]!, 0), hit(m[2]!, 1)] };
      return [{ kind: 'spell', text: m[0]!, targets: [one], effects: [hit(m[1]!, 0)], variant: kicked } as unknown as AbilityNode];
    },
  ],
  // Hedron Alignment.
  [
    /^At the beginning of your upkeep, you may reveal your hand\. If you do, you win the game if you own a card named (.+) in exile, in your hand, in your graveyard, and on the battlefield\.$/,
    (m, name) => {
      const own = (zone: string) => amountIs({ kind: 'count_of', of: all(like({ zone, owner: 'you', name: m[1] === '~' ? name : m[1]! })) } as never, 'ge', 1);
      const win = when(cond('and', { all: ['exile', 'hand', 'graveyard', 'battlefield'].map(own) }), [node('game_result', { who: YOU, result: 'win' })]);
      return [triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'you' } as never, [node('may', { effects: [node('look_at_hand', { who: YOU, reveal: true }), win] })])];
    },
  ],
];

import { SUBTYPES, type AbilityNode, type EffectNode, type Ref } from '@mtg/schema';
import { as } from './brink.js';
import type { Binder } from './binder.js';
import { aimed, like, reflexive, said, stat, when } from './loose.js';
import { all, choose, each, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, IT, MOVED, node, rule, SELF, triggered } from './rarer.js';
import { cap, CREATED, move, YOU, type Reader } from './whole.js';

/** The most played cards nothing had read, once the rest of the list was done: their entries 1 to 330. */

const ref = (x: object): Ref => x as unknown as Ref;
const last = (b: Binder): Ref => ({ ref: 'target', index: b.targets.length - 1 });
const X = { kind: 'x' };
/** The players who took what was offered to each of them. */
const TOOK = (who: 'each' | 'opponents'): Ref => ref({ ref: 'players', who, accepted: true });
const ENERGY = (who: Ref = YOU) => ({ kind: 'counters', of: who, counter: 'energy' });
/** "You may pay one or more {E}. If you do, …": at least one. */
const payEnergy = (effects: EffectNode[], otherwise?: EffectNode[]): EffectNode =>
  node('may_pay', { cost: '', energyX: true, effects: [when(amountIs(X, 'ge', 1), effects, otherwise)], ...(otherwise ? { else: otherwise } : {}) });

export const APEX: Reader[] = [
  // Faerie Artisans.
  [/^(?:Then e|E)xile all other tokens created with ~\.$/, () => [move(all(like({ token: true, createdWithSource: true, otherThan: CREATED })), 'exile')]],
  // Frodo, Adventurous Hobbit.
  [
    /^(?:Then i|I)f ~ is your Ring-bearer and the Ring has tempted you (\w+) or more times this game, (.+)\.$/,
    (m, b) => {
      const then = said(m[2]!, b);
      return then && [when(cond('and', { all: [cond('ring_bearer'), amountIs({ kind: 'ring_tempted' }, 'ge', num(m[1]!)!)] }), then)];
    },
  ],
  // Grist, the Plague Swarm.
  [
    /^Put an? (\w+) counter on the token if a (white|blue|black|red|green) card was milled this way\.$/,
    (m) => {
      const color = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[m[2]!]!;
      return [when(amountIs({ kind: 'count_of', of: all(like({ those: { ref: 'milled_this_way' }, zone: 'graveyard', colors: [color] })) }, 'ge', 1), [node('add_counters', { what: CREATED, counter: m[1]!, amount: 1 })])];
    },
  ],
  // Aether Refinery, Pia Nalaar.
  [
    /^(You get (?:\{E\})+), then you may pay one or more \{E\}\. If you do, (.+), where X is the amount of \{E\} paid this way\.$/,
    (m, b) => {
      const [first, then] = [said(m[1]!, b), said(m[2]!, b)];
      return first && then && [...first, payEnergy(then)];
    },
  ],
  [
    /^You may pay one or more \{E\}\. If you do, (.+), where X is the amount of \{E\} paid this way\.$/,
    (m, b) => {
      const then = said(m[1]!, b);
      return then && [payEnergy(then)];
    },
  ],
  // Blaster Hulk.
  [
    /^(You get (?:\{E\})+), then you may pay (\w+) \{E\}\. When you do, (.+)\.$/,
    (m, b) => {
      const n = num(m[2]!);
      return !n ? null : said(`${m[1]}. You may pay ${'{E}'.repeat(n)}. When you do, ${m[3]}.`, b);
    },
  ],
  // Razorfield Ripper: whichever of them attacks.
  [
    /^(You get (?:\{E\})+), then it gets \+X\/\+X until end of turn, where X is the amount of \{E\} you have\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      return first && b.it && [...first, node('modify', { what: b.it, power: ENERGY(), toughness: ENERGY(), until: 'eot' })];
    },
  ],
  // Wheel of Potential.
  [
    /^(You get (?:\{E\})+), then you may pay any amount of \{E\}\. Each player may exile their hand and draw a number of cards equal to the amount of \{E\} paid this way\. If (\w+) or more \{E\} was paid this way, you may play cards you own exiled this way until the end of your next turn\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      const wheel = (x: unknown): EffectNode => node('opponents_may', { everyone: true, effects: [move(all({ zone: 'hand', owner: 'you' }), 'exile'), node('draw', { amount: x, who: YOU })] });
      const play = when(amountIs(X, 'ge', num(m[2]!)!), [node('grant_play', { what: all(like({ those: { ref: 'exiled_this_way' }, zone: 'exile', owner: 'you' })), mode: 'play', until: 'next_turn' })]);
      return first && [...first, node('may_pay', { cost: '', energyX: true, effects: [wheel('X'), play], else: [wheel(0)] })];
    },
  ],
  // Iridescent Hornbeetle.
  [
    /^(Create a .+ token) for each (\S+) counter you've put on creatures under your control this turn\.$/,
    (m, b) => {
      const make = said(m[1]!, b);
      return make?.length === 1 && make[0]!.type === 'create_token' ? [{ ...make[0]!, amount: { kind: 'counters_you_put', filter: CREATURE, counter: m[2]! } }] : null;
    },
  ],
  // Pendant of Prosperity (you, then its owner).
  [
    /^(.+)\. ~'s owner draws a card, then that player may put a land card from their hand onto the battlefield\.$/,
    (m, b) => {
      const mine = said(m[1]!, b);
      const his = said('Draw a card, then you may put a land card from your hand onto the battlefield', b.clone());
      return mine && his && [...mine, node('players_do', { players: { ref: 'owner_of', of: SELF }, effects: his })];
    },
  ],
  // Champions of Minas Tirith.
  [
    /^That opponent may pay \{X\}, where X is the number of cards in their hand\. If they don't, they can't attack you this combat\.$/,
    (_m, b) => {
      const who = b.player;
      if (!who) return null;
      const stay = node('modify', { what: all(like({ ...CREATURE, controlledBy: who })), combat: { cantAttackYou: true }, until: 'eoc' });
      return [node('unless_pays', { payer: who, cost: '', costX: { kind: 'cards', zone: 'hand', who: 'you', player: who }, effects: [stay] })];
    },
  ],
  // Omo, Queen of Vesuva.
  [
    /^Put an? (\w+) counter on each of up to one target land and up to one target creature\.$/,
    (m, b) => {
      const land = aimed(b, { what: 'object', filter: { types: ['Land'] }, upTo: true, text: 'up to one target land' });
      const creature = aimed(b, { what: 'object', filter: CREATURE, upTo: true, text: 'up to one target creature' });
      return [land, creature].map((what) => node('add_counters', { what, counter: m[1]!, amount: 1 }));
    },
  ],
  // March of Progress: what is chosen is what it's aimed at, or all of them (CR 702.96c).
  [
    /^Choose (target|each) (.+)\. For each creature chosen this way, create a token that's a copy of it\.$/,
    (m, b) => said(m[1] === 'each' ? `For each ${m[2]}, create a token that's a copy of it` : `Create a token that's a copy of target ${m[2]}`, b),
  ],
  // Orvar, the All-Form.
  [
    /^Create a token that's a copy of one of those permanents\.$/,
    () => [choose(CREATED, { amount: 1, mark: true }), node('create_token', { amount: 1, copyOf: { ref: 'picked' }, who: YOU })],
  ],
  // Winnowing.
  [
    /^For each player, you choose a creature that player controls\. Then each player sacrifices all other creatures they control that don't share a creature type with the chosen creature they control\.$/,
    () => {
      const theirs = { ...CREATURE, controlledBy: { ref: 'each_player' } };
      return [
        node('for_each', {
          players: each('each'),
          effects: [choose(all(like(theirs)), { amount: 1, chooser: YOU, mark: true })],
        }),
        node('sacrifice', { what: all(like({ ...CREATURE, notPicked: true, unlikeTheirPicked: true })), byController: true }),
      ];
    },
  ],
  // Out of Time.
  [
    /^Untap all creatures, then those creatures phase out until ~ leaves the battlefield\. Put an? (\w+) counter on ~ for each creature that phased out this way\.$/,
    (m) => [
      node('untap', { what: all(CREATURE) }),
      node('add_counters', { what: SELF, counter: m[1]!, amount: { kind: 'count', filter: CREATURE } }),
      node('phase_out', { what: all(CREATURE), until: 'source_leaves' }),
    ],
  ],
  // Path of the Pyromancer.
  [
    /^Discard all the cards in your hand\. Add \{([WUBRGC])\} for each card discarded this way, then draw that many cards plus one\.$/,
    (m, b) => {
      const all_ = said('Discard your hand', b);
      const n = { kind: 'discarded_this_way' };
      return all_ && [...all_, node('add_mana', { options: [[m[1]!]], times: n }), node('draw', { amount: { ...n, plus: 1 }, who: YOU })];
    },
  ],
  // Twins of Discord.
  [
    /^Choose odd or even\. Creatures with mana value of that quality can't block this turn\.$/,
    () => [
      node('choose_value', { choice: 'word', options: ['odd', 'even'], scope: 'resolution' }),
      node('modify', { what: all({ ...CREATURE, manaValueParity: 'chosen' }), rules: ['cant_block'], until: 'eot' }),
    ],
  ],
  // Semester's End: each with one more of what it counts by.
  [
    /^Exile any number of target creatures and\/or planeswalkers you control\. At the beginning of the next end step, return each of them to the battlefield under its owner's control\. Each of them enters with an additional \+1\/\+1 counter on it if it's a creature and an additional loyalty counter on it if it's a planeswalker\.$/,
    (_m, b) => {
      const them = aimed(b, { what: 'object', filter: { types: ['Creature', 'Planeswalker'], controller: 'you' }, count: 100, upTo: true, text: 'any number of target creatures and/or planeswalkers you control' });
      const back = move({ ref: 'moved_onto' }, 'battlefield', { counters: { '+1/+1': 1, loyalty: 1 }, countersIfCreature: true });
      return [move(them, 'exile'), node('delayed', { step: 'end', effects: [back] })];
    },
  ],
  // Lathiel, the Bounteous Dawn.
  [
    /^Distribute up to that many \+1\/\+1 counters among any number of other target creatures\.$/,
    (_m, b) => {
      const them = aimed(b, { what: 'object', filter: { ...CREATURE, other: true }, count: 100, upTo: true, text: 'any number of other target creatures' });
      return [node('add_counters', { what: them, counter: '+1/+1', amount: { kind: 'life_this_turn', who: 'you' }, divided: 'up_to' })];
    },
  ],
  // Slippery Bogbonder.
  [
    /^(Put an? \w+ counter on target creature)\. Then move any number of counters from among creatures you control onto that creature\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      return first && [...first, node('for_each', { objects: all(like({ ...CREATURE, controller: 'you', counter: 'any', otherThan: last(b) })), effects: [node('move_counters', { from: { ref: 'affected' }, to: last(b), amount: 'any' })] })];
    },
  ],
  // Yenna, Redtooth Regent.
  [
    /^If the token is an? (Aura|Equipment|Saga|creature), (.+)\.$/,
    (m, b) => {
      const then = said(m[2]!, b);
      return then && [when(cond('is', { of: CREATED, filter: m[1] === 'creature' ? CREATURE : { subtypes: [m[1]] } }), then)];
    },
  ],
  // Snort.
  [
    /^Each player may discard their hand and draw (\w+) cards\. Then ~ deals (\d+) damage to each opponent who discarded their hand this way\.$/,
    (m) => [
      node('opponents_may', { everyone: true, effects: [node('discard', { all: true, amount: 0, who: YOU }), node('draw', { amount: num(m[1]!), who: YOU })] }),
      node('deal_damage', { amount: Number(m[2]), to: TOOK('opponents') }),
    ],
  ],
  // Mog, Moogle Warrior.
  [/^Each player who discarded a card this way draws a card\.$/, () => [node('draw', { amount: 1, who: TOOK('each') })]],
  // Nicol Bolas, Dragon-God: each of them chooses, then all of it goes at once (CR 101.4).
  [
    /^Each opponent exiles a card from their hand or a permanent they control\.$/,
    () => {
      const theirs = { ref: 'each_player' };
      return [
        node('for_each', { players: each('opponents'), effects: [choose(all(like({ anyOf: [{ zone: 'hand', ownedBy: theirs }, { zone: 'battlefield', controlledBy: theirs }] })), { amount: 1, chooser: theirs, mark: true })] }),
        move({ ref: 'picked' }, 'exile'),
      ];
    },
  ],
  // The Millennium Calendar.
  [/^Double the number of (\w+) counters on ~\.$/, (m) => [node('double_counters', { what: SELF, counter: m[1]! })]],
  // Espers to Magicite.
  [
    /^Exile each opponent's graveyard\. When you do, choose up to one target creature card exiled this way\. Create a token that's a copy of that card, except it's an artifact and it loses all other card types\.$/,
    () => [
      move(all({ zone: 'graveyard', owner: 'opponent' }), 'exile'),
      reflexive(
        "Create a token that's a copy of target creature card exiled this way, except it's an artifact and it loses all other card types.",
        [node('create_token', { amount: 1, copyOf: { ref: 'target', index: 0 }, who: YOU, except: { setTypes: ['Artifact'] } })],
        [{ what: 'object', filter: { ...CREATURE, zone: 'exile', those: { ref: 'moved_onto' } }, upTo: true, text: 'up to one target creature card exiled this way' }],
      ),
    ],
  ],
  // Grishnákh, Brash Instigator: the Army's power, as it is by then too.
  [
    /^Amass Orcs (\d+)\. When you do, until end of turn, gain control of target nonlegendary creature an opponent controls with power less than or equal to the amassed Army's power\. Untap that creature\. It gains haste until end of turn\.$/,
    (m, b) => {
      const first = said(`Amass Orcs ${m[1]}`, b);
      const inner = b.clone();
      const then = said('Gain control of target nonlegendary creature an opponent controls until end of turn. Untap that creature. It gains haste until end of turn', inner);
      const spec = inner.targets.at(-1);
      if (!first || !then || !spec) return null;
      return [
        ...first,
        reflexive('Gain control of target creature until end of turn. Untap it. It gains haste until end of turn.', then, [
          { ...spec, filter: { ...spec.filter, power: { op: 'le', n: stat(CREATED, 'power') as never } }, text: "target nonlegendary creature an opponent controls with power less than or equal to the amassed Army's power" },
        ]),
      ];
    },
  ],
  // Mister Negative.
  [/^If you lost life this way, draw that many cards\.$/, () => [when(amountIs({ kind: 'life_lost', who: YOU }, 'ge', 1), [node('draw', { amount: { kind: 'life_lost', who: YOU }, who: YOU })])]],
  // Zimone's Hypothesis.
  [
    /^You may put a \+1\/\+1 counter on a creature\. Then choose odd or even\. Return each creature with power of the chosen quality to its owner's hand\.$/,
    () => [
      choose(all(CREATURE), { amount: 1, optional: true, then: [node('add_counters', { what: CREATED, counter: '+1/+1', amount: 1 })] }),
      node('choose_value', { choice: 'word', options: ['odd', 'even'], scope: 'resolution' }),
      move(all(like({ ...CREATURE, powerParity: 'chosen' })), 'hand'),
    ],
  ],
  // Primo, the Unbounded.
  [/^Put a number of \+1\/\+1 counters on it equal to the damage dealt\.$/, () => [node('add_counters', { what: CREATED, counter: '+1/+1', amount: { kind: 'event' } })]],
  // Unlucky Cabbage Merchant.
  [
    /^You may (search your library for a basic land card and put it onto the battlefield tapped)\. If you search your library this way, put ~ on the bottom of its owner's library, then shuffle\.$/,
    (m, b) => {
      const find = said(`${cap(m[1]!)}, then shuffle`, b);
      return find && [node('may_do', { effects: find, then: [move(SELF, 'library', { position: 'bottom' }), node('shuffle', { who: YOU })] })];
    },
  ],
  // Central Elevator // Promising Stairs.
  [
    /^You win the game if there are (\w+) or more different names among unlocked doors of Rooms you control\.$/,
    (m) => [when(amountIs({ kind: 'unlocked_doors', names: true }, 'ge', num(m[1]!)!), [node('game_result', { who: YOU, result: 'win' })])],
  ],
  // Karn, Living Legacy.
  [
    /^Pay any amount of mana\. Look at that many cards from the top of your library, then put one of those cards into your hand and the rest on the bottom of your library in a random order\.$/,
    () => [node('may_pay', { cost: '{X}', effects: [node('dig', { amount: 'X', take: 1, to: 'hand', rest: 'bottom', order: 'random' })] })],
  ],
  // Glorious Purpose.
  [
    /^Sacrifice it\. If you do, (exile the top \w+ cards of your library\. You may cast any number of spells from among them without paying their mana costs)\. Put the rest into your hand\.$/,
    (m, b) => {
      const then = said(cap(m[1]!), b);
      return then && [node('may_do', { mandatory: true, effects: [node('sacrifice', { what: SELF })], then: [...then, move(all(like({ zone: 'exile', those: { ref: 'exiled_this_way' } })), 'hand')] })];
    },
  ],
  // The Eagles Are Coming!, Firion, Wild Rose Warrior: whoever's upkeep is next.
  [
    /^At the beginning of the next upkeep, (.+)\.$/,
    (m, b) => {
      const n = b.targets.length;
      const then = said(cap(m[1]!), b);
      return then && b.targets.length === n ? [node('delayed', { step: 'upkeep', effects: then })] : null;
    },
  ],
  [/^Sacrifice that token at the beginning of the next upkeep\.$/, () => [node('delayed', { step: 'upkeep', effects: [node('sacrifice', { what: CREATED })] })]],
  // Karn, Living Legacy.
  [/^This emblem (deals .+)\.$/, (m, b) => said(`~ ${m[1]}`, b)],
  // Agent's Toolkit.
  [/^You may move a counter from ~ onto that creature\.$/, (_m, b) => b.it && [node('may', { effects: [node('move_counters', { from: SELF, to: b.it, counter: 'any', amount: 1 })] })]],
  // Diluvian Primordial.
  [
    /^For each opponent, you may cast up to one target instant or sorcery card from that player's graveyard without paying its mana cost\. If a spell cast this way would be put into a graveyard, exile it instead\.$/,
    (_m, b) => [
      node('cast_among_free', {
        what: aimed(b, { what: 'object', filter: { zone: 'graveyard', types: ['Instant', 'Sorcery'] }, upTo: true, perPlayer: 'opponents', text: "up to one target instant or sorcery card from that player's graveyard" }),
        exileOnLeave: true,
      }),
    ],
  ],
  // Court of Vantress.
  [
    /^Choose up to one other target enchantment or artifact\. If you're the monarch, you may create a token that's a copy of it\. If you're not the monarch, you may have ~ become a copy of it, except it has this ability\.$/,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: { types: ['Artifact', 'Enchantment'], other: true }, upTo: true, text: 'up to one other target enchantment or artifact' });
      return [
        when(
          cond('monarch', {}),
          [node('may', { effects: [node('create_token', { amount: 1, copyOf: it, who: YOU })] })],
          [node('may', { effects: [node('become_copy', { what: SELF, of: it, except: { keepThisAbility: true } })] })],
        ),
      ];
    },
  ],
  // Auspicious Starrix; Aurora Awakener.
  [/^Put those permanent cards onto the battlefield\.$/, () => [move(CREATED, 'battlefield', { under: 'you' })]],
  [
    /^Put any number of those permanent cards onto the battlefield, then put the rest of the revealed cards on the bottom of your library in a random order\.$/,
    () => [
      choose(CREATED, { optional: true, then: [move(CREATED, 'battlefield', { under: 'you' })] }),
      move(all(like({ zone: 'library', those: { ref: 'looked_at' } })), 'library', { position: 'bottom_random' }),
    ],
  ],
  // Sothera, the Supervoid.
  [
    /^Each opponent chooses a creature they control and exiles it\.$/,
    () => {
      const theirs = { ref: 'each_player' };
      return [node('for_each', { players: each('opponents'), effects: [choose(all(like({ ...CREATURE, controlledBy: theirs })), { amount: 1, chooser: theirs, mark: true })] }), move({ ref: 'picked' }, 'exile')];
    },
  ],
  // Plague Reaver.
  [/^Sacrifice each other creature you control\.$/, () => [node('sacrifice', { what: all({ ...CREATURE, controller: 'you', other: true }) })]],
  [
    /^Choose target opponent\. Return ~ to the battlefield under that player's control at the beginning of their next upkeep\.$/,
    (_m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      return [node('delayed', { step: 'upkeep', whose: who, effects: [move(SELF, 'battlefield', { under: who })] })];
    },
  ],
  // Curse of Hospitality.
  [
    /^That player exiles the top card of their library\. Until end of turn, that creature's controller may play that card and they may spend mana as though it were mana of any color to cast that spell\.$/,
    (_m, b) => [
      node('exile_top', { amount: 1, who: { ref: 'enchanted_player' } }),
      node('grant_play', { what: { ref: 'moved_onto' }, mode: 'play', until: 'eot', anyColor: true, who: { ref: 'controller_of', of: b.it ?? IT } }),
    ],
  ],
  // Disorienting Choice.
  [
    /^For each opponent, choose up to one target artifact or enchantment that player controls\. For each permanent chosen this way, its controller may exile it\. Then if one or more of the chosen permanents are still on the battlefield, you search your library for up to that many land cards, put them onto the battlefield tapped, then shuffle\.$/,
    (_m, b) => {
      const them = aimed(b, { what: 'object', filter: { types: ['Artifact', 'Enchantment'] }, upTo: true, perPlayer: 'opponents', text: 'up to one target artifact or enchantment that player controls' });
      const there = { kind: 'count_of', of: all(like({ those: them })) };
      return [
        node('for_each', { objects: them, effects: [node('may', { who: { ref: 'controller_of', of: { ref: 'affected' } }, effects: [move({ ref: 'affected' }, 'exile')] })] }),
        when(amountIs(there, 'ge', 1), [node('search', { filter: { zone: 'library', owner: 'you', types: ['Land'] }, amount: there, upTo: true, to: 'battlefield', tapped: true })]),
      ];
    },
  ],
  // Lae'zel's Acrobatics.
  [/^Return those cards to the battlefield under their owner's control, then exile them again\.$/, () => [move(MOVED, 'battlefield'), move(MOVED, 'exile')]],
  // Cone of Cold.
  [
    /^Until your next turn, creatures your opponents control enter tapped\.$/,
    (m) => [node('standing_rule', { until: 'your_next_turn', abilities: [rule({ type: 'enter_tapped_others', filter: { ...CREATURE, controller: 'opponent' } }, m[0]!)] })],
  ],
  // Thunderwave.
  [
    /^You may choose a creature\. ~ deals (\d+) damage to each creature not chosen this way\.$/,
    (m) => [choose(all(CREATURE), { amount: 1, optional: true, mark: true }), node('deal_damage', { amount: Number(m[1]), to: all({ ...CREATURE, notPicked: true }) })],
  ],
  // Danse Macabre.
  [
    /^Roll a d20 and add the toughness of the creature you sacrificed this way\.$/,
    () => [node('roll_die', { sides: 20, plus: { kind: 'moved_this_way', how: 'sacrificed', controlledBy: YOU, stat: 'toughness' } })],
  ],
  [
    /^Return (a|up to two) creature cards? put into (?:a graveyard|graveyards) this way to the battlefield under your control\.$/,
    (m) => [
      choose({ ref: 'graveyard_this_way' }, { filter: { ...CREATURE, zone: 'graveyard' }, amount: m[1] === 'a' ? 1 : 2, ...(m[1] === 'a' ? {} : { optional: true }), then: [move(CREATED, 'battlefield', { under: 'you' })] }),
    ],
  ],
  // Revivify.
  [
    /^Return those cards from your graveyard to the battlefield\.$/,
    () => [move(all(like({ ...CREATURE, zone: 'graveyard', owner: 'you', putThereThisTurn: 'battlefield' })), 'battlefield')],
  ],
  // Wyll's Reversal.
  [
    /^Choose target spell or ability with one or more targets\.$/,
    (_m, b) => {
      aimed(b, { what: 'ability', abilities: ['activated', 'triggered'], spells: {}, targeting: { any: true }, text: 'target spell or ability with one or more targets' });
      return [];
    },
  ],
  [/^You may choose new targets for that spell or ability\.$/, (_m, b) => (b.targets.at(-1)?.what === 'ability' ? [node('may', { effects: [node('retarget', { what: last(b) })] })] : null)],
  [
    /^You may choose new targets for that spell or ability\. Then copy it\. You may choose new targets for the copy\.$/,
    (_m, b) =>
      b.targets.at(-1)?.what === 'ability' ? [node('may', { effects: [node('retarget', { what: last(b) })] }), node('copy_spell', { what: last(b), amount: 1, newTargets: true })] : null,
  ],
  // Lae'zel's Acrobatics.
  [/^Return those cards to the battlefield under their owner's control at the beginning of the next end step\.$/, () => [node('delayed', { step: 'end', effects: [move(MOVED, 'battlefield')] })]],
  // Revivify.
  [
    /^Roll a d20 and add the number of creature cards in your graveyard that were put there from the battlefield this turn\.$/,
    () => [node('roll_die', { sides: 20, plus: { kind: 'count', filter: { ...CREATURE, zone: 'graveyard', owner: 'you', putThereThisTurn: 'battlefield' } } })],
  ],
  // Power Sink.
  [
    /^(Counter target spell unless its controller pays \{X\})\. If that player doesn't, they tap all lands with mana abilities they control and lose all unspent mana\.$/,
    (m, b) => {
      const e = said(m[1]!, b)?.[0] as unknown as { type: string; payer: Ref; effects: EffectNode[] } | undefined;
      if (e?.type !== 'unless_pays') return null;
      e.effects.push(node('tap', { what: all(like({ types: ['Land'], manaAbility: true, controlledBy: e.payer })) }), node('lose_mana', { who: e.payer }));
      return [e as unknown as EffectNode];
    },
  ],
  // Tolsimir, Friend to Wolves.
  [
    /^You gain (\d+) life and that creature fights up to one target creature you don't control\.$/,
    (m, b) =>
      b.it && [
        node('gain_life', { amount: Number(m[1]), who: YOU }),
        node('fight', { a: b.it, b: aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'not_you' }, upTo: true, text: "up to one target creature you don't control" }) }),
      ],
  ],
  // Tombstone Stairwell.
  [
    /^Each player creates an? (.+ creature token with \w+)(?: named (\w+))? for each creature card in their graveyard\.$/,
    (m, b) => {
      const made = said(`Create a ${m[1]}`, b);
      const token = (made?.[0] as { token?: { name: string } } | undefined)?.token;
      if (made?.length !== 1 || !token) return null;
      if (m[2]) token.name = m[2];
      return [node('players_do', { players: each('each'), effects: [{ ...made[0]!, amount: { kind: 'count', filter: { ...CREATURE, zone: 'graveyard', owner: 'you' } } } as EffectNode] })];
    },
  ],
  // Aspiring Champion.
  [
    /^Sacrifice it\. If you do, (reveal cards from the top of your library until you reveal a creature card\. Put that card onto the battlefield, then shuffle the rest into your library)\. If that creature is an? (\w+), it deals damage equal to its power to each opponent\.$/,
    (m, b) => {
      const then = said(cap(m[1]!), b);
      const more = when(cond('is', { of: CREATED, filter: { subtypes: [m[2]] } }), [node('deal_damage', { amount: stat(CREATED, 'power'), to: each('opponents'), from: CREATED })]);
      return then && [node('may_do', { mandatory: true, effects: [node('sacrifice', { what: SELF })], then: [...then, more] })];
    },
  ],
  // Jinxed Choker.
  [
    /^Target opponent gains control of ~ and puts an? (\w+) counter on it\.$/,
    (m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      return [node('gain_control', { what: SELF, to: who }), node('players_do', { players: who, effects: [node('add_counters', { what: SELF, counter: m[1]!, amount: 1 })] })];
    },
  ],
  [
    /^Put an? (\w+) counter on ~ or remove one from it\.$/,
    (m) => [
      node('choose_one', {
        labels: [`Put a ${m[1]} counter on it`, `Remove a ${m[1]} counter from it`],
        options: [[node('add_counters', { what: SELF, counter: m[1]!, amount: 1 })], [node('remove_counters', { what: SELF, counter: m[1]!, amount: 1 })]],
      }),
    ],
  ],
  // Dakra Mystic.
  [
    /^Each player reveals the top card of their library\. You may put the revealed cards into their owners' graveyards\. If you don't, each player draws a card\.$/,
    () => [
      node('look_at_top', { amount: 1, who: each('each'), reveal: true }),
      node('may_do', { effects: [move({ ref: 'looked_at' }, 'graveyard')], else: [node('draw', { amount: 1, who: each('each') })] }),
    ],
  ],
  // Keys to the House, Marina Vendrell.
  [
    /^Lock or unlock a door of target Room you control\.$/,
    (_m, b) => [node('lock_or_unlock', { what: aimed(b, { what: 'object', filter: { subtypes: ['Room'], controller: 'you' }, text: 'target Room you control' }) })],
  ],
  // Estrid, the Masked.
  [
    /^Return all non-Aura enchantment cards from your graveyard to the battlefield, then do the same for Aura cards\.$/,
    () => [{ notSubtypes: ['Aura'] }, { subtypes: ['Aura'] }].map((f) => move(all({ zone: 'graveyard', owner: 'you', types: ['Enchantment'], ...f }), 'battlefield')),
  ],
  // Dragon Turtle.
  [
    /^Tap it and (up to one target creature an opponent controls)\. They don't untap during their controllers' next untap steps\.$/,
    (m, b) => {
      const it = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'opponent' }, upTo: true, text: m[1]! });
      return [SELF, it].flatMap((what) => [node('tap', { what }), node('skip_untap', { what })]);
    },
  ],
  // Fated Clash.
  [
    /^Target creature you control and target creature an opponent controls each gain indestructible until end of turn\. Then destroy all creatures\.$/,
    (_m, b) => {
      const two = [
        aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'you' }, text: 'target creature you control' }),
        aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'opponent' }, text: 'target creature an opponent controls' }),
      ];
      return [...two.map((what) => node('modify', { what, keywords: [{ id: 'indestructible' }], until: 'eot' })), node('destroy', { what: all(CREATURE) })];
    },
  ],
  // Tolsimir, Friend to Wolves; Zimone, All-Questioning.
  [
    /^Create ([A-Z]\w+, [A-Z][^,]+), a (legendary \d+\/\d+ .+ creature token)(, then .+)?\.$/,
    (m, b) => {
      const made = said(`Create ${m[1]!.replace(', ', ' ')}, a ${m[2]}`, b);
      const token = (made?.[0] as { token?: { name: string } } | undefined)?.token;
      if (made?.length !== 1 || !token) return null;
      token.name = m[1]!;
      if (!m[3]) return made;
      const more = said(cap(m[3].replace(/^, then /, '')), b);
      return more && [...made, ...more];
    },
  ],
];

/** Lines said in other words, for OTHER_WORDS. */
export const APEX_LINES: OtherWords[] = [
  // Izzet Generatorium, Aether Refinery (CR 107.14).
  [
    /^If you would get one or more \{E\}, you get (that many plus (\w+)|twice that many) \{E\} instead\.$/,
    (m) => [rule({ type: 'replace_quantity', event: 'counters', counter: 'energy', players: 'you', ...(m[2] ? { op: 'plus', n: num(m[2]) } : { op: 'double' }) }, m[0]!)],
  ],
  [/^(\{T\}: .+) Activate only if you've paid or lost (\w+) or more \{E\} this turn\.$/, (m) => [as(m[1]!, (a) => (a.kind === 'activated' ? { activateIf: amountIs({ kind: 'energy_spent_this_turn' }, 'ge', num(m[2]!)!) } : false), m[0]!)]],
  // Blaster Hulk.
  [
    /^(?:~|This spell) costs \{1\} less to cast for each \{E\} you've paid or lost this turn\.$/,
    (m) => [as("This spell costs {1} less to cast for each card you've drawn this turn.", (a) => (a.kind === 'static' && a.effect.amount ? { effect: { ...a.effect, amount: { kind: 'energy_spent_this_turn' } } } : false), m[0]!)],
  ],
  // Relentless Dead: only the value of the card it's aimed at does anything.
  [
    /^When ~ dies, you may pay \{X\}\. If you do, return another target (.+? card) with mana value X from your graveyard to the battlefield\.$/,
    (m) => [
      as(
        `When ~ dies, return another target ${m[1]} from your graveyard to the battlefield.`,
        (a) => (a.kind === 'triggered' ? { effects: [node('may_pay', { cost: '{X}', xIs: stat({ ref: 'target', index: 0 }, 'mana_value'), effects: a.effects })] } : false),
        m[0]!,
      ),
    ],
  ],
  // Razorfield Ripper (CR 702.151a): either of the two costs, each time.
  [
    /^Reconfigure—Pay (\{\d\}) or ((?:\{E\})+)\.$/,
    (m) => [
      as(`Reconfigure ${m[1]}`, () => ({}), m[0]!),
      as(`Pay ${m[2]}: Attach this permanent to another target creature you control. Activate only as a sorcery.`, () => ({}), m[0]!),
      as(`Pay ${m[2]}: Unattach this permanent. Activate only if this permanent is attached to a creature and only as a sorcery.`, () => ({}), m[0]!),
    ],
  ],
  // Kid Loki.
  [
    /^Each creature you control that you've put one or more (\S+) counters on this turn has (\w+)\.$/,
    (m) => [as(`Creatures you control have ${m[2]}.`, (a) => (a.kind === 'static' ? { effect: { ...a.effect, affected: all(like({ ...CREATURE, controller: 'you', countersPutThisTurn: m[1]! })) } } : false), m[0]!)],
  ],
  // Barbflare Gremlin, Winter's Night: still a mana ability (CR 605.1b).
  [
    /^(Whenever a player taps an? (?:\w+ )?land for mana, (?:if ~ is tapped, )?that player adds one mana of any type that land produced)\. (Then that land deals (\d+) damage to that player|That land doesn't untap during its controller's next untap step)\.$/,
    (m) => [
      as(
        `${m[1]!.replace('if ~ is tapped, ', '')}.`,
        (a) => {
          if (a.kind !== 'triggered') return false;
          const more = m[3] ? node('deal_damage', { amount: Number(m[3]), to: { ref: 'trigger_player' }, from: IT }) : node('skip_untap', { what: IT });
          return { effects: [...a.effects, more], ...(/ if ~ is tapped/.test(m[1]!) ? { condition: cond('is', { of: SELF, filter: { tapped: true } }) } : {}) };
        },
        m[0]!,
      ),
    ],
  ],
  // Tromokratis.
  [/^~ can't be blocked unless all creatures defending player controls block it\.$/, (m) => [rule({ type: 'continuous', affected: SELF, combat: { minBlockers: 'all' } }, m[0]!)]],
  // War's Toll.
  [/^If a creature an opponent controls attacks, all creatures that opponent controls attack if able\.$/, (m) => [rule({ type: 'player_rule', who: 'opponents', rule: 'attack_together' }, m[0]!)]],
  // Omo, Queen of Vesuva (CR 205.3i).
  [
    /^Each land with an? (\w+) counter on it is every land type in addition to its other types\.$/,
    (m) => [rule({ type: 'continuous', affected: all({ types: ['Land'], counter: m[1]! }), addTypes: { types: [], subtypes: [...SUBTYPES.land] } }, m[0]!)],
  ],
  // Orvar, the All-Form.
  [
    /^Whenever you cast an instant or sorcery spell, if it targets one or more other permanents you control, (.+)$/,
    (m) => [
      as(
        `Whenever you cast an instant or sorcery spell, ${m[1]}`,
        (a) => (a.kind === 'triggered' ? { trigger: { ...a.trigger, targets: { objects: { controller: 'you', other: true, zone: 'battlefield' } } } } : false),
        m[0]!,
      ),
    ],
  ],
  // Gale, Waterdeep Prodigy: one for each of the two.
  [
    /^Whenever you cast an instant or sorcery spell from your hand, you may cast up to one target card of the other type from your graveyard\. If a spell cast from your graveyard this way would be put into your graveyard, exile it instead\.$/,
    (m) =>
      [
        ['Instant', 'Sorcery'],
        ['Sorcery', 'Instant'],
      ].map(([cast, other]) =>
        triggered(
          m[0]!,
          { type: 'cast', who: 'you', filter: { types: [cast] }, from: 'hand' },
          [node('cast_among_free', { what: { ref: 'target', index: 0 }, amount: 1, pay: 'costs', exileOnLeave: true })],
          { targets: [{ what: 'object', filter: { zone: 'graveyard', owner: 'you', types: [other] }, upTo: true, text: `up to one target ${other!.toLowerCase()} card from your graveyard` }] },
        ),
      ),
  ],
  // Sidisi, Regent of the Mire.
  [
    /^\{T\}, Sacrifice a creature you control with mana value X other than ~: Return target creature card with mana value X plus 1 from your graveyard to the battlefield\. Activate only as a sorcery\.$/,
    (m) => [
      {
        kind: 'activated',
        text: m[0]!,
        cost: { tap: true, other: [{ type: 'sacrifice', filter: { ...CREATURE, other: true, manaValue: { op: 'eq', n: 'X' } }, amount: 1 }] },
        effects: [move({ ref: 'target', index: 0 }, 'battlefield')],
        targets: [{ what: 'object', filter: { ...CREATURE, zone: 'graveyard', owner: 'you', manaValue: { op: 'eq', n: { kind: 'x', plus: 1 } } }, text: 'target creature card with mana value X plus 1 from your graveyard' }],
        timing: 'sorcery',
      } as unknown as AbilityNode,
    ],
  ],
  // Out of Time (CR 702.63b): the counters come from elsewhere.
  [
    /^Vanishing$/,
    (m) => [
      triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'you' }, [node('remove_counters', { what: SELF, counter: 'time', amount: 1 })], { condition: cond('counters', { of: SELF, counter: 'time', min: 1 }) }),
      triggered(m[0]!, { type: 'last_counter_removed', counter: 'time' }, [node('sacrifice', { what: SELF })]),
    ],
  ],
  // Twins of Discord.
  [
    /^Each other colorless creature you control has bloodthirst (\d+)\.$/,
    (m) => [
      rule({ type: 'enter_counters_others', filter: { ...CREATURE, controller: 'you', other: true, colorless: true }, counter: '+1/+1', amount: Number(m[1]), condition: cond('this_turn', { event: 'opponent_damaged' }) }, m[0]!),
    ],
  ],
  // Minthara, Merciless Soul.
  [
    /^~ has ward \{X\}, where X is (.+)\.$/,
    (m) => [as(`Whenever ~ becomes the target of a spell or ability an opponent controls, counter that spell or ability unless its controller pays {X}, where X is ${m[1]}.`, () => ({}), m[0]!)],
  ],
  // Mariposa Military Base.
  [
    /^You may have ~ enter tapped\. If you do, you get two rad counters\.$/,
    (m) => [rule({ type: 'as_enters', choice: 'do', effects: [node('may_do', { effects: [node('tap', { what: SELF })], then: [node('get_counters', { who: YOU, counter: 'rad', amount: 2 })] })] }, m[0]!)],
  ],
  // The Millennium Calendar (CR 502.3).
  [
    /^Whenever you untap one or more permanents during your untap step, put that many (\w+) counters on ~\.$/,
    (m) => [
      triggered(m[0]!, { type: 'becomes_tapped', subject: all({ controller: 'you' }), untapped: true, batch: true, by: 'untap_step' }, [
        node('add_counters', { what: SELF, counter: m[1]!, amount: { kind: 'event' } }),
      ]),
    ],
  ],
  [
    /^When there are 1,000 or more (\w+) counters on ~, sacrifice it and each opponent loses 1,000 life\.$/,
    (m) => [
      triggered(m[0]!, { type: 'state', condition: cond('counters', { of: SELF, counter: m[1]!, min: 1000 }) }, [node('sacrifice', { what: SELF }), node('lose_life', { amount: 1000, who: each('opponents') })]),
    ],
  ],
  // Ochre Jelly.
  [
    /^When ~ dies, if it had two or more \+1\/\+1 counters on it, create a token that's a copy of it at the beginning of the next end step\. The token enters with half that many \+1\/\+1 counters on it, rounded down\.$/,
    (m) => {
      const had = { kind: 'counters', of: IT, counter: '+1/+1' };
      return [
        triggered(
          m[0]!,
          { type: 'dies', subject: SELF },
          [node('delayed', { step: 'end', amount: { ...had, half: 'down' }, effects: [node('create_token', { amount: 1, copyOf: IT, who: YOU, counters: { '+1/+1': { kind: 'event' } } })] })],
          { condition: cond('counters', { of: IT, counter: '+1/+1', min: 2 }) },
        ),
      ];
    },
  ],
  // Sigarda's Splendor.
  [/^As ~ enters, note your life total\.$/, (m) => [rule({ type: 'as_enters', choice: 'do', effects: [node('note_number', { amount: { kind: 'life', who: YOU } })] }, m[0]!)]],
  [
    /^At the beginning of your upkeep, draw a card if your life total is greater than or equal to the last noted life total for ~\. Then note your life total\.$/,
    (m) => [
      triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'you' }, [
        when(amountIs({ kind: 'life', who: YOU }, 'ge', { kind: 'chosen_number' } as never), [node('draw', { amount: 1, who: YOU })]),
        node('note_number', { amount: { kind: 'life', who: YOU } }),
      ]),
    ],
  ],
  // Phyrexian Processor.
  [
    /^As ~ enters, pay any amount of life\.$/,
    (m) => [rule({ type: 'as_enters', choice: 'do', effects: [node('note_number', { amount: 0 }), node('may_pay', { cost: '', lifeX: true, effects: [node('note_number', { amount: 'X' })] })] }, m[0]!)],
  ],
  [
    /^(\{4\}, \{T\}: Create an X\/X black Phyrexian Minion creature token), where X is the life paid as ~ entered\.$/,
    (m) => [
      as(
        `${m[1]}, where X is your life total.`,
        (a) => (a.kind === 'activated' && a.effects[0]?.type === 'create_token' ? { effects: [{ ...a.effects[0], size: { kind: 'chosen_number' } }] } : false),
        m[0]!,
      ),
    ],
  ],
  // Ketramose, the New Dawn.
  [
    /^~ can't attack or block unless there are (\w+) or more cards in exile\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, rules: ['cant_attack', 'cant_block'], condition: cond('not', { cond: amountIs({ kind: 'count', filter: { zone: 'exile' } }, 'ge', num(m[1]!)!) }) }, m[0]!)],
  ],
  [
    /^Whenever one or more cards are put into exile from graveyards and\/or the battlefield during your turn, (.+)$/,
    (m) => [
      as(
        `Whenever one or more cards are put into exile from your graveyard, ${m[1]}`,
        (a) => (a.kind === 'triggered' ? { trigger: { type: 'leave_graveyard', from: ['graveyard', 'battlefield'], to: 'exile', anyOwner: true, while: cond('your_turn', { value: true }) } } : false),
        m[0]!,
      ),
    ],
  ],
  // The Eagles Are Coming!
  [
    /^Choose target creature you own\. If (?:this spell|~) was kicked, instead choose any number of target creatures you own\. Return each chosen creature to your hand\. At the beginning of the next upkeep, create a (.+ creature token(?: with \w+)?) for each creature returned to your hand this way\.$/,
    (m) => [
      as(
        `Return target creature you own to your hand. At the beginning of the next upkeep, create a ${m[1]}.`,
        (a) => {
          if (a.kind !== 'spell' || a.effects.length !== 2 || a.effects[1]!.type !== 'delayed') return false;
          const [back, later] = a.effects as [EffectNode, EffectNode & { effects: EffectNode[] }];
          const effects = [back, { ...later, amount: { kind: 'moved_this_way', how: 'returned' }, effects: later.effects.map((e) => ({ ...e, amount: { kind: 'event' } })) }] as EffectNode[];
          const any = { ...a.targets![0]!, count: 100, upTo: true, text: 'any number of target creatures you own' };
          return { effects, variant: { condition: cond('kicked', {}), targets: [any], effects } };
        },
        m[0]!,
      ),
    ],
  ],
  // Errant, Street Artist.
  [
    /^(\{1\}\{U\}, \{T\}: Copy target spell you control) that wasn't cast\. You may choose new targets for the copy\.$/,
    (m) => [
      as(
        `${m[1]}. You may choose new targets for the copy.`,
        (a) => (a.kind === 'activated' && a.targets?.[0] ? { targets: [{ ...a.targets[0], filter: { ...a.targets[0].filter, uncast: true }, text: "target spell you control that wasn't cast" }] } : false),
        m[0]!,
      ),
    ],
  ],
  // Theorist's Sanctum.
  [
    /^As ~ enters, you may behold an? (\w+)\. If you don't, ~ enters tapped\.$/,
    (m) => [rule({ type: 'as_enters', choice: 'behold', filter: { zone: 'hand', owner: 'you', subtypes: [m[1]] } }, m[0]!)],
  ],
  // Crown of Doom.
  [
    /^(\{\d\}): Target player other than ~'s owner gains control of it\. Activate only during your turn\.$/,
    (m) => [
      {
        kind: 'activated',
        text: m[0]!,
        cost: { mana: m[1]! },
        targets: [{ what: 'player', who: { notOwner: true }, text: "target player other than this artifact's owner" }],
        effects: [node('gain_control', { what: SELF, to: { ref: 'target', index: 0 } })],
        activateIf: cond('your_turn', { value: true }),
      } as unknown as AbilityNode,
    ],
  ],
  // Squandered Resources (CR 605.1a, 106.7).
  [
    /^Sacrifice a land: Add one mana of any type the sacrificed land could produce\.$/,
    (m) => [
      {
        kind: 'activated',
        text: m[0]!,
        cost: { other: [{ type: 'sacrifice', filter: { types: ['Land'] }, amount: 1 }] },
        effects: [node('add_mana', { anyColor: 1, anyType: true, couldProduce: 'sacrificed' })],
        mana: true,
      } as unknown as AbilityNode,
    ],
  ],
  // Overwhelming Splendor.
  [
    /^Enchanted player can't activate abilities that aren't mana abilities or loyalty abilities\.$/,
    (m) => [rule({ type: 'cast_prohibition', who: 'enchanted_player', activateOnly: true, activate: { nonMana: true, nonLoyalty: true } }, m[0]!)],
  ],
  // Archelos, Lagoon Mystic.
  [
    /^As long as ~ is (tapped|untapped), other permanents enter (tapped|untapped)\.$/,
    (m) => [
      { ...rule({ type: m[2] === 'tapped' ? 'enter_tapped_others' : 'enter_untapped_others', filter: { other: true } }, m[0]!), gate: cond('is', { of: SELF, filter: { tapped: m[1] === 'tapped' } }) } as AbilityNode,
    ],
  ],
  // Selvala, Explorer Returned: a mana ability, though one for when an instant could be cast.
  [
    /^\{T\}: Each player reveals the top card of their library\. For each nonland card revealed this way, add \{(\w)\} and you gain 1 life\. Then each player draws a card\.$/,
    (m) => {
      const n = { kind: 'count_of', of: { ref: 'library_top', of: each('each') }, filter: { notTypes: ['Land'] } };
      return [
        {
          kind: 'activated',
          text: m[0]!,
          cost: { tap: true },
          effects: [
            node('look_at_top', { amount: 1, who: each('each'), reveal: true }),
            node('add_mana', { options: [[m[1]!]], times: n }),
            node('gain_life', { amount: n, who: YOU }),
            node('draw', { amount: 1, who: each('each') }),
          ],
          mana: true,
          timing: 'instant',
        } as unknown as AbilityNode,
      ];
    },
  ],
  // Campsite Cuisine.
  [
    /^Whenever you attack, you may sacrifice X Foods\. When you do, up to X target attacking creatures each get \+3\/\+3 and gain trample and indestructible until end of turn\.$/,
    (m) => [
      triggered(m[0]!, { type: 'you_attack' }, [
        choose(all(like({ subtypes: ['Food'], controller: 'you' })), { optional: true, then: [node('sacrifice', { what: CREATED })] }),
        {
          ...reflexive(
            'Up to X target attacking creatures each get +3/+3 and gain trample and indestructible until end of turn.',
            [node('modify', { what: { ref: 'target', index: 0 }, power: 3, toughness: 3, keywords: [{ id: 'trample' }, { id: 'indestructible' }], until: 'eot' })],
            [{ what: 'object', filter: { ...CREATURE, combat: 'attacking' }, countAmount: X as never, upTo: true, text: 'up to X target attacking creatures' }],
          ),
          amount: { kind: 'moved_this_way', how: 'sacrificed' },
        } as unknown as EffectNode,
      ]),
    ],
  ],
  // Luxurious Locomotive.
  [/^Crew (\d+)\. Activate only once each turn\.$/, (m) => [as(`Crew ${m[1]}`, () => ({ oncePerTurn: true }), m[0]!)]],
  // Agent's Toolkit.
  [
    /^~ enters with an? (\S+) counter, an? (\S+) counter, an? (\S+) counter, and an? (\S+) counter on it\.$/,
    (m) => m.slice(1).map((c) => as(`~ enters with a ${c} counter on it.`, () => ({}), m[0]!)),
  ],
  // Firion, Wild Rose Warrior.
  [/^(?:~|[Tt]his Equipment)'s equip abilities cost \{(\d)\} less to activate\.$/, (m) => [rule({ type: 'ability_cost_reduction', keyword: 'equip', filter: { isSource: true }, amount: Number(m[1]) }, m[0]!)]],
  // Not of This World.
  [
    /^(?:~|This spell) costs \{(\d+)\} less to cast if it targets a spell or ability that targets a creature you control with power (\d+) or greater\.$/,
    (m) => [rule({ type: 'cost_modifier', self: true, change: 'less', amount: Number(m[1]), targets: { targeting: { filter: { ...CREATURE, controller: 'you', power: { op: 'ge', n: Number(m[2]) } } } } }, m[0]!)],
  ],
  // Sothera, the Supervoid.
  [
    /^At the beginning of your end step, if a player controls no creatures, sacrifice ~, then put a creature card exiled with it onto the battlefield under your control with two additional \+1\/\+1 counters on it\.$/,
    (m) => [
      triggered(
        m[0]!,
        { type: 'phase', step: 'end', whose: 'you' },
        [
          node('sacrifice', { what: SELF }),
          node('choose_object', { filter: { ...CREATURE, zone: 'exile' }, among: { ref: 'exiled_with' } }),
          move({ ref: 'chosen_object' }, 'battlefield', { under: 'you', counters: { '+1/+1': 2 } }),
        ],
        { condition: amountIs({ kind: 'players', who: 'each', controlsNone: CREATURE }, 'ge', 1) },
      ),
    ],
  ],
  // Curse of Hospitality.
  [
    /^Creatures attacking enchanted player have (\w+)\.$/,
    (m) => [as(`Attacking creatures have ${m[1]}.`, (a) => (a.kind === 'static' ? { effect: { ...a.effect, affected: all(like({ ...CREATURE, combat: 'attacking', attackingPlayerRef: { ref: 'enchanted_player' } })) } } : false), m[0]!)],
  ],
  // Fear of Sleep Paralysis.
  [/^Stun counters can't be removed from permanents your opponents control\.$/, (m) => [rule({ type: 'continuous', affected: all({ controller: 'opponent' }), rules: ['stun_stays'] }, m[0]!)]],
  // Tombstone Stairwell.
  [
    /^At the beginning of each upkeep, if ~ is on the battlefield, (each player creates .+)$/,
    (m) => [as(`At the beginning of each upkeep, ${m[1]}`, (a) => (a.kind === 'triggered' ? { condition: cond('is', { of: SELF, filter: {} }) } : false), m[0]!)],
  ],
  // Phyrexian Dreadnought.
  [
    /^When ~ enters, sacrifice it unless you sacrifice any number of creatures with total power (\d+) or greater\.$/,
    (m) => [
      triggered(m[0]!, { type: 'enters', subject: SELF }, [
        choose(all({ ...CREATURE, controller: 'you' }), { optional: true, totalPower: { atLeast: Number(m[1]) }, then: [node('sacrifice', { what: CREATED })], else: [node('sacrifice', { what: SELF })] }),
      ]),
    ],
  ],
  // Boxing Ring.
  [
    /^Whenever a creature you control enters, it fights up to one target creature you don't control with the same mana value\.$/,
    (m) => [
      triggered(m[0]!, { type: 'enters', subject: all({ ...CREATURE, controller: 'you' }) }, [node('fight', { a: IT, b: { ref: 'target', index: 0 } })], {
        targets: [{ what: 'object', filter: { ...CREATURE, controller: 'not_you', manaValue: { op: 'eq', n: stat(IT, 'mana_value') } }, upTo: true, text: "up to one target creature you don't control with the same mana value" }],
      }),
    ],
  ],
  [
    /^(\{T\}: .+) Activate only if you control a creature that fought this turn\.$/,
    (m) => [as(m[1]!, (a) => (a.kind === 'activated' ? { activateIf: cond('count', { who: 'you', filter: { ...CREATURE, foughtThisTurn: true }, min: 1 }) } : false), m[0]!)],
  ],
  // Leather Armor.
  [/^Equip (\{\d+\})\. Activate only once each turn\.$/, (m) => [as(`Equip ${m[1]}`, () => ({ oncePerTurn: true }), m[0]!)]],
  // The Beast, Deathless Prince.
  [
    /^Whenever a creature deals combat damage to its owner, (.+)$/,
    (m) => [
      as(
        `Whenever a creature deals combat damage to a player, ${m[1]}`,
        (a) => (a.kind === 'triggered' ? { condition: cond('is', { of: IT, filter: { ownedBy: { ref: 'trigger_player' } } }) } : false),
        m[0]!,
      ),
    ],
  ],
  // Anya, Merciless Angel.
  [
    /^~ gets \+(\d+)\/\+(\d+) for each opponent whose life total is less than half their starting life total\.$/,
    (m) => {
      const n = (x: string) => ({ kind: 'players', who: 'opponents', underHalfStarting: true, times: Number(x) });
      return [rule({ type: 'continuous', affected: SELF, power: n(m[1]!), toughness: n(m[2]!) }, m[0]!)];
    },
  ],
  [
    /^As long as an opponent's life total is less than half their starting life total, (~ has \w+)\.$/,
    (m) => [as(`${m[1]}.`, (a) => (a.kind === 'static' ? { effect: { ...a.effect, condition: amountIs({ kind: 'players', who: 'opponents', underHalfStarting: true }, 'ge', 1) } } : false), m[0]!)],
  ],
  // Obsidian Charmaw.
  [
    /^(?:~|This spell) costs \{1\} less to cast for each land your opponents control that could produce \{C\}\.$/,
    (m) => [rule({ type: 'cost_modifier', self: true, change: 'less', amount: { kind: 'count', filter: { types: ['Land'], controller: 'opponent', producesType: 'C' } } }, m[0]!)],
  ],
  // Fated Clash.
  [
    /^You may cast ~ as though it had flash if a creature is attacking and a creature is blocking\.$/,
    (m) => [rule({ type: 'flash_if', condition: cond('and', { all: ['attacking', 'blocking'].map((combat) => cond('count', { who: 'all', filter: { ...CREATURE, combat }, min: 1 })) }) }, m[0]!)],
  ],
  // Ace's Baseball Bat.
  [
    /^As long as equipped creature is attacking, it has first strike and must be blocked by an? (\w+) if able\.$/,
    (m) => [as('As long as equipped creature is attacking, it has first strike.', (a) => (a.kind === 'static' ? { effect: { ...a.effect, combat: { mustBeBlocked: 'one', mustBeBlockedBy: { subtypes: [m[1]] } } } } : false), m[0]!)],
  ],
  // Defenders of Humanity.
  [
    /^(.+: .+) Activate only if you control no creatures and only during your turn\.$/,
    (m) => [as(`${m[1]} Activate only during your turn.`, (a) => (a.kind === 'activated' && a.activateIf ? { activateIf: cond('and', { all: [a.activateIf, cond('count', { who: 'you', filter: CREATURE, max: 0 })] }) } : false), m[0]!)],
  ],
  // Kianne, Corrupted Memory.
  [
    /^As long as ~'s power is (even|odd), (you may cast .+ spells as though they had flash)\.$/,
    (m) => [as(`${cap(m[2]!)}.`, (a) => (a.kind === 'static' ? { effect: { ...a.effect, condition: cond('is', { of: SELF, filter: { powerParity: m[1] } }) } } : false), m[0]!)],
  ],
  // Zimone, All-Questioning.
  [
    /^At the beginning of your end step, if a land entered the battlefield under your control this turn and you control a prime number of lands, (create .+), then put that many \+1\/\+1 counters on it\.$/,
    (m) => {
      const mine = { kind: 'count', filter: { types: ['Land'], controller: 'you' } };
      return [
        as(
          `At the beginning of your end step, if a land entered the battlefield under your control this turn, ${m[1]}.`,
          (a) =>
            a.kind === 'triggered' && a.condition
              ? { condition: cond('and', { all: [a.condition, amountIs(mine, 'prime', 0)] }), effects: [...a.effects, node('add_counters', { what: CREATED, counter: '+1/+1', amount: mine })] }
              : false,
          m[0]!,
        ),
      ];
    },
  ],
  // Visions of Phyrexia.
  [
    /^At the beginning of your end step, if you didn't play a card from exile this turn, (.+)$/,
    (m) => [as(`At the beginning of your end step, ${m[1]}`, (a) => (a.kind === 'triggered' ? { condition: cond('not', { cond: cond('this_turn', { event: 'played_from_exile' }) }) } : false), m[0]!)],
  ],
];

import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { as } from './brink.js';
import { aimed, like, said, stat, together, when } from './loose.js';
import { all, choose, each, filterOf, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, LOOKED, MOVED, node, rule, SELF, triggered, whoseIs } from './rarer.js';
import { cap, CREATED, move, YOU, type Reader } from './whole.js';

/** The list by how much cards are played, entries 1701 to 2288: the cards from Q to Z, and what else says the same things. */

const ref = (x: object): Ref => x as unknown as Ref;
const ATTACHED = ref({ ref: 'attached' });
const PLAYER = ref({ ref: 'trigger_player' });
const CHOSEN = ref({ ref: 'chosen_opponent' });
const EXILED = ref({ ref: 'exiled_with' });
const MINE = { zone: 'graveyard', owner: 'you' };
const COLOR: Record<string, string> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
const BASICS = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];
/** CR 205.3i. */
const LAND_TYPES = [...BASICS, 'Cave', 'Desert', 'Gate', 'Lair', 'Locus', 'Mine', 'Planet', 'Power-Plant', 'Sphere', 'Tower', 'Town', "Urza's"];
const last = (b: Binder): Ref => ({ ref: 'target', index: b.targets.length - 1 });
const inHand = (who: Ref, more: object = {}): Ref => all(like({ zone: 'hand', ownedBy: who, ...more }));
const player = (b: Binder, word: string): Ref => aimed(b, { what: 'player', ...(word === 'opponent' ? { player: 'opponent' } : {}), text: `target ${word}` });
const show = (who: Ref): EffectNode => node('look_at_hand', { who, reveal: true });
const dealt = (amount: unknown, to: Ref, from?: Ref): EffectNode => node('deal_damage', { amount, to, ...(from ? { from } : {}) });
/** "The player who controls the most Wizards", if one does (Thoughtbound Primoc). */
const most = (filter: object) => ({ controlsMost: { filter, alone: true } });
const THE_MOST = (filter: object): Ref => ref({ ref: 'players', who: 'each', ...most(filter) });
const condition = (a: AbilityNode & Record<string, unknown>, more: object) => ({ condition: a.condition ? cond('and', { all: [a.condition, more] }) : more });

export const PEAK: Reader[] = [
  // Matopi Golem, Skeleton Scavengers, Soldevi Sentry, Debt of Loyalty.
  [
    /^(?:Choose target opponent\. )?Regenerate ~\. When it regenerates this way, (.+)\.$/i,
    (m, b) => {
      const who = /^Choose target opponent/i.test(m[0]!) ? player(b, 'opponent') : null;
      const then = who ? (/^that player may draw a card$/i.test(m[1]!) ? [node('may', { who, effects: [node('draw', { amount: 1, who })] })] : null) : said(cap(m[1]!.replace(/\bon it\b/, 'on ~')), b);
      if (!then?.length) return null;
      return [node('regenerate', { what: SELF, ability: triggered('When it regenerates this way, ' + m[1] + '.', { type: 'did', what: 'regenerated', subject: SELF } as never, then) })];
    },
  ],
  [
    /^Regenerate target creature\. You gain control of that creature if it regenerates this way\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      return [node('regenerate', { what: it, ability: triggered('You gain control of that creature if it regenerates this way.', { type: 'did', what: 'regenerated', subject: it } as never, [node('gain_control', { what: IT, to: YOU })]) })];
    },
  ],
  // Chlorophant.
  [/^You may put another \+1\/\+1 counter on ~\.$/i, () => [node('may', { effects: [node('add_counters', { what: SELF, counter: '+1/+1', amount: 1 })] })]],
  // Khârn the Betrayer, Coffin Queen, Duplicity, Gustha's Scepter: what happens as you lose control of it.
  [/^Put all cards exiled with ~ into their owner's graveyard\.$/i, () => [move(EXILED, 'graveyard')]],
  [/^Exile a card from your hand face down\. You may look at it for as long as it remains exiled\.$/i, () => [choose(inHand(YOU), { amount: 1, then: [node('move', { what: CREATED, to: 'exile', faceDown: true })] })]],
  [
    /^Return a card you own exiled with ~ to your hand\.$/i,
    () => [choose(all(like({ zone: 'exile', owner: 'you', exiledWithSource: true })), { amount: 1, then: [move(CREATED, 'hand')] })],
  ],
  [
    /^(Put target creature card from a graveyard onto the battlefield under your control)\. When ~ becomes untapped or you lose control of ~, exile that creature\.$/i,
    (m, b) => {
      const back = said(m[1]!, b);
      const words = 'When this creature becomes untapped or you lose control of this creature, exile that creature.';
      const either = { type: 'either', of: [{ type: 'becomes_tapped', untapped: true, subject: SELF }, { type: 'control_lost', subject: SELF }] };
      return back?.length ? [...back, node('turn_trigger', { until: 'game', once: true, ability: triggered(words, either as never, [move(all(like({ those: MOVED })), 'exile')]) })] : null;
    },
  ],
  // Lumbering Battlement.
  [
    /^Exile any number of other nontoken creatures you control until (?:it|~) leaves the battlefield\.$/i,
    () => [node('exile_chosen', { filter: { ...CREATURE, controller: 'you', token: false, other: true }, until: 'source_leaves' })],
  ],
  // Quarantine Field.
  [
    /^For each (\w+) counter on (?:~|it), exile up to one target nonland permanent an opponent controls until ~ leaves the battlefield\.$/i,
    (m, b) => {
      const it = aimed(b, {
        what: 'object',
        filter: { notTypes: ['Land'], controller: 'opponent' },
        countAmount: { kind: 'counters', of: SELF, counter: m[1]! },
        upTo: true,
        text: `up to one target nonland permanent an opponent controls for each ${m[1]} counter`,
      });
      return [node('move', { what: it, to: 'exile', until: 'source_leaves' })];
    },
  ],
  // Foreboding Steamboat.
  [
    /^Each player chooses (\w+) nontoken, non-Vehicle creatures they control\. Exile them until ~ leaves the battlefield\.$/i,
    (m) => {
      const those = all(like({ ...CREATURE, token: false, notSubtypes: ['Vehicle'], controlledBy: EACH }));
      return [
        node('for_each', { players: each('each'), effects: [choose(those, { chooser: EACH, amount: num(m[1]!), mark: true })] }),
        node('move', { what: ref({ ref: 'picked' }), to: 'exile', until: 'source_leaves' }),
      ];
    },
  ],
  [
    /^Put a card exiled with (?:~|it) into its owner's graveyard\. If you do, (\w+)\.$/i,
    (m, b) => {
      const then = said(cap(m[1]!), b);
      return then?.length ? [node('may_do', { mandatory: true, effects: [choose(EXILED, { amount: 1, then: [move(CREATED, 'graveyard')] })], then })] : null;
    },
  ],
  // Puppet Master.
  [
    /^Return that card to its owner's hand\. If that card is returned to its owner's hand this way, you may pay ((?:\{\w\})+)\. If you do, return ~ to its owner's hand\.$/i,
    (m) => [move(IT, 'hand'), when(amountIs({ kind: 'moved_this_way', how: 'hand' } as never, 'ge', 1), [node('may_pay', { cost: m[1]!, effects: [move(SELF, 'hand')] })])],
  ],
  // Pyrrhic Revival.
  [
    /^Each player returns each creature card from their graveyard to the battlefield with an additional (-1\/-1|\+1\/\+1) counter on it\.$/i,
    (m) => [node('move', { what: all(like({ ...CREATURE, zone: 'graveyard' })), to: 'battlefield', counters: { [m[1]!]: 1 } })],
  ],
  // Rakdos Augermage.
  [
    /^Reveal your hand and discard a card of target opponent's choice\. Then that player reveals their hand and discards a card of your choice\.$/i,
    (_m, b) => {
      const who = player(b, 'opponent');
      return [
        show(YOU),
        choose(inHand(YOU), { chooser: who, amount: 1, then: [node('discard', { who: YOU, what: CREATED })] }),
        show(who),
        choose(inHand(who), { amount: 1, then: [node('discard', { who, what: CREATED })] }),
      ];
    },
  ],
  // Recursive Recruitment.
  [
    /^(Create two .+?)\. If (?:this spell|~) was cast from a graveyard, put a \+1\/\+1 counter on each of them for every (\w+) cards in your graveyard\.$/i,
    (m, b) => {
      const made = said(m[1]!, b);
      const n = { kind: 'cards', zone: 'graveyard', who: 'you', divisor: num(m[2]!), half: 'down' };
      return made?.length ? [...made, when(cond('cast_by_you', { from: 'graveyard' }), [node('add_counters', { what: CREATED, counter: '+1/+1', amount: n })])] : null;
    },
  ],
  // Reviving Vapors.
  [
    /^Reveal the top (\w+) cards of your library and put one of them into your hand\. You gain life equal to that card's mana value\. Put all other cards revealed this way into your graveyard\.$/i,
    (m) => [
      node('look_at_top', { amount: num(m[1]!), who: YOU, reveal: true }),
      choose(LOOKED, { amount: 1, then: [node('gain_life', { amount: stat(CREATED, 'mana_value'), who: YOU }), move(CREATED, 'hand')] }),
      move(all(like({ zone: 'library', those: LOOKED })), 'graveyard'),
    ],
  ],
  // Rhystic Circle.
  [
    /^Any player may pay (\{\w+\})\. If no one does, (the next time a source of your choice would deal damage to you this turn, prevent that damage)\.$/i,
    (m, b) => {
      const guard = said(cap(m[2]!), b);
      return guard?.length ? [node('unless_pays', { payer: each('each'), anyPlayer: true, cost: m[1]!, effects: guard })] : null;
    },
  ],
  // Rhystic Lightning.
  [
    /^~ deals (\d+) damage to any target unless that permanent's controller or that player pays (\{\w+\})\. If they do, ~ deals (\d+) damage to the permanent or player\.$/i,
    (m, b) => {
      const to = aimed(b, { what: 'any', text: 'any target' });
      return [node('unless_pays', { payer: ref({ ref: 'player_or_controller', of: to }), cost: m[2]!, effects: [dealt(Number(m[1]), to)], then: [dealt(Number(m[3]), to)] })];
    },
  ],
  // Rite of Ruin.
  [
    /^Choose an order for artifacts, creatures, and lands\. Each player sacrifices one permanent of their choice of the first type, sacrifices two of their choice of the second type, then sacrifices three of their choice of the third type\.$/i,
    () => {
      const types = ['Artifact', 'Creature', 'Land'];
      const orders = types.flatMap((x) => types.filter((y) => y !== x).map((y) => [x, y, types.find((z) => z !== x && z !== y)!]));
      const gone = (order: string[]) => order.map((t, i) => node('sacrifice_choice', { who: each('each'), filter: { types: [t] }, amount: i + 1 }));
      return [node('choose_one', { labels: orders.map((o) => o.map((t) => `${t}s`).join(', ')), options: orders.map(gone) })];
    },
  ],
  // Ritual of the Returned, Soul Separator: a token as large as the card.
  [
    /^(Exile target creature card from (?:your|a) graveyard)\. (Create a .+? creature token(?: with \w+)?)\. Its power is equal to that card's power and its toughness is equal to that card's toughness\.$/i,
    (m, b) => {
      const gone = said(m[1]!, b);
      const made = gone?.length ? said(m[2]!.replace(/^Create a /i, 'Create a 0/0 '), b) : null;
      if (!gone || made?.length !== 1 || made[0]!.type !== 'create_token') return null;
      const token = made[0] as EffectNode & { token: object };
      return [...gone, node('create_token', { ...token, token: { ...token.token, power: 'X', toughness: 'X' }, size: { power: stat(MOVED, 'power'), toughness: stat(MOVED, 'toughness') } })];
    },
  ],
  // Rohgahh of Kher Keep.
  [
    /^You may pay ((?:\{\w\})+)\. If you don't, tap ~ and all creatures named (.+?), then an opponent gains control of them\.$/i,
    (m) => {
      const them = together(SELF, all(like({ ...CREATURE, name: m[2]! })));
      return [node('may_pay', { cost: m[1]!, effects: [], else: [node('tap', { what: them }), node('choose_opponent'), node('gain_control', { what: them, to: CHOSEN })] })];
    },
  ],
  // Rumbling Aftershocks.
  [
    /^You may have ~ deal damage to any target equal to the number of times that spell was kicked\.$/i,
    (_m, b) => [node('may', { effects: [dealt({ kind: 'kicks', of: IT }, aimed(b, { what: 'any', text: 'any target' }))] })],
  ],
  // Rumbling Ruin.
  [
    /^Count the number of \+1\/\+1 counters on creatures you control\. Creatures your opponents control with power less than or equal to that number can't block this turn\.$/i,
    () => {
      const n = { kind: 'counters_among', counter: '+1/+1', filter: { ...CREATURE, controller: 'you' } };
      return [node('modify', { what: all(like({ ...CREATURE, controller: 'opponent', power: { op: 'le', n } })), rules: ['cant_block'], until: 'eot' })];
    },
  ],
  // Rysorian Badger.
  [
    /^You may exile up to (\w+) target creature cards from defending player's graveyard\. If you do, you gain (\d+) life for each card exiled this way and ~ assigns no combat damage this turn\.$/i,
    (m, b) => {
      const them = aimed(b, { what: 'object', filter: { ...CREATURE, zone: 'graveyard', ownedBy: PLAYER }, count: num(m[1]!), upTo: true, text: `up to ${m[1]} target creature cards from defending player's graveyard` });
      const n = { kind: 'moved_this_way', how: 'exiled', times: Number(m[2]) };
      return [node('may_do', { effects: [move(them, 'exile')], then: [node('gain_life', { amount: n, who: YOU }), node('modify', { what: SELF, rules: ['assigns_no_combat_damage'], until: 'eot' })] })];
    },
  ],
  // Sanguine Praetor.
  [
    /^Destroy each creature with the same mana value as the sacrificed creature\.$/i,
    () => [node('destroy', { what: all(like({ ...CREATURE, manaValue: { op: 'eq', n: { kind: 'cost_lki', cost: 'sacrificed', stat: 'mana_value' } } })) })],
  ],
  // Scarwood Bandits.
  [
    /^Unless an opponent pays (\{\w+\}), gain control of target artifact for as long as ~ remains on the battlefield\.$/i,
    (m, b) => {
      const it = aimed(b, { what: 'object', filter: { types: ['Artifact'] }, text: 'target artifact' });
      return [node('unless_pays', { payer: each('opponents'), anyPlayer: true, cost: m[1]!, effects: [node('gain_control', { what: it, until: 'source_present' })] })];
    },
  ],
  // Sengir Nosferatu.
  [
    /^Return an exiled card named (.+?) to the battlefield under its owner's control\.$/i,
    (m) => [choose(all(like({ zone: 'exile', name: m[1]! })), { amount: 1, then: [node('move', { what: CREATED, to: 'battlefield' })] })],
  ],
  // Serendib Djinn.
  [
    /^Sacrifice a land\. If you sacrifice an? (\w+) this way, (~ deals \d+ damage to you)\.$/i,
    (m, b) => {
      const hit = said(m[2]!, b);
      const was = cond('is', { of: ref({ ref: 'sacrificed_this_way' }), filter: { subtypes: [m[1]!] } });
      return hit?.length ? [node('sacrifice_choice', { who: YOU, filter: { types: ['Land'] }, amount: 1 }), when(was, hit)] : null;
    },
  ],
  // Sewers of Estark.
  [
    /^Choose target creature\. If it's attacking, it can't be blocked this turn\. If it's blocking, prevent all combat damage that would be dealt this combat by it and each creature it's blocking\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      const is = (combat: string) => cond('is', { of: it, filter: { ...CREATURE, combat } });
      return [
        when(is('attacking'), [node('modify', { what: it, rules: ['cant_be_blocked'], until: 'eot' })]),
        when(is('blocking'), [node('prevent', { amount: 'all', combat: true, until: 'eoc', by: together(it, all(like({ ...CREATURE, combat: 'attacking', combatPartner: { those: it } }))) })]),
      ];
    },
  ],
  // Sirocco.
  [
    /^Target player reveals their hand\. For each (white|blue|black|red|green) instant card revealed this way, that player discards that card unless they pay (\d+) life\.$/i,
    (m, b) => {
      const who = player(b, 'player');
      const it = ref({ ref: 'affected' });
      const gone = node('unless_pays', { payer: who, cost: '', life: Number(m[2]), effects: [node('discard', { who, what: it })] });
      return [show(who), node('for_each', { objects: inHand(who, { types: ['Instant'], colors: [COLOR[m[1]!.toLowerCase()]] }), effects: [gone] })];
    },
  ],
  // Sizzling Barrage.
  [
    /^~ deals (\d+) damage to target creature that blocked this turn\.$/i,
    (m, b) => [dealt(Number(m[1]), aimed(b, { what: 'object', filter: { ...CREATURE, blockedThisTurn: true }, text: 'target creature that blocked this turn' }))],
  ],
  // Sokenzan Renegade, Thoughtbound Primoc, Wild Mammoth.
  [/^The player who has the most cards in hand gains control of ~\.$/i, () => [node('gain_control', { what: SELF, to: THE_MOST({ zone: 'hand' }) })]],
  [
    /^The player who controls the most (\w+) gains control of ~\.$/i,
    (m, b) => {
      const filter = filterOf(m[1]!.replace(/s$/, ''), b.clone());
      return filter ? [node('gain_control', { what: SELF, to: THE_MOST(filter) })] : null;
    },
  ],
  // Soul Strings.
  [
    /^(Return two target creature cards from your graveyard to your hand) unless any player pays (\{X\})\.$/i,
    (m, b) => {
      const back = said(m[1]!, b);
      return back?.length ? [node('unless_pays', { payer: each('each'), anyPlayer: true, cost: m[2]!, effects: back })] : null;
    },
  ],
  // Spoils of the Hunt.
  [
    /^Target creature you control gets \+1\/\+0 until end of turn for each mana from a Treasure that was spent to cast (?:this spell|~)\. Then that creature deals damage equal to its power to target creature an opponent controls\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'you' }, text: 'target creature you control' });
      const to = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'opponent' }, text: 'target creature an opponent controls' });
      return [node('modify', { what: it, power: { kind: 'mana_from', of: SELF, filter: { subtypes: ['Treasure'] } }, toughness: 0, until: 'eot' }), dealt(stat(it, 'power'), to, it)];
    },
  ],
  // Stench of Evil: once for each, land by land, and asked of whoever had it.
  [
    /^Destroy all (\w+)\. For each land destroyed this way, ~ deals (\d+) damage to that land's controller unless they pay (\{\w+\})\.$/i,
    (m) => {
      const hit = node('unless_pays', { payer: EACH, cost: m[3]!, effects: [dealt(Number(m[2]), EACH)] });
      const theirs = { kind: 'moved_this_way', how: 'destroyed', types: ['Land'], controlledBy: EACH };
      return [node('destroy', { what: all(like({ subtypes: [m[1]!] })) }), node('for_each', { players: each('each'), effects: [node('repeat', { times: theirs, effects: [hit] })] })];
    },
  ],
  // Stomping Slabs.
  [
    /^Reveal the top (\w+) cards of your library, then put those cards on the bottom of your library in any order\. If a card named (.+?) was revealed this way, ~ deals (\d+) damage to any target\.$/i,
    (m, b) => {
      const to = aimed(b, { what: 'any', text: 'any target' });
      const name = m[2] === '~' ? b.env.cardName : m[2]!;
      const there = amountIs({ kind: 'count_of', of: all(like({ zone: 'library', those: LOOKED, name })) } as never, 'ge', 1);
      return [
        node('look_at_top', { amount: num(m[1]!), who: YOU, reveal: true }),
        when(there, [move(LOOKED, 'library', { position: 'bottom', order: 'any' }), dealt(Number(m[3]), to)], [move(LOOKED, 'library', { position: 'bottom', order: 'any' })]),
      ];
    },
  ],
  // Stone Giant.
  [
    /^Target creature you control with toughness less than ~'s power gains (\w+) until end of turn\. (Destroy) that creature at the beginning of the next end step\.$/i,
    (m, b) => {
      const it = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'you', toughness: { op: 'lt', n: stat(SELF, 'power') } }, text: "target creature you control with toughness less than this creature's power" });
      return [node('modify', { what: it, keywords: [{ id: m[1]! }], until: 'eot' }), node('delayed', { step: 'end', effects: [node('destroy', { what: it })] })];
    },
  ],
  // Storm Elemental.
  [
    /^If the exiled card is a snow land, ~ gets \+(\d)\/\+(\d) until end of turn\.$/i,
    (m) => [when(cond('is', { of: EXILED, filter: { types: ['Land'], supertypes: ['Snow'], zone: 'exile' } }), [node('modify', { what: SELF, power: Number(m[1]), toughness: Number(m[2]), until: 'eot' })])],
  ],
  // Superior Numbers.
  [
    /^~ deals damage to target creature equal to the number of creatures you control in excess of the number of creatures target opponent controls\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      const who = player(b, 'opponent');
      const more = { kind: 'sum', parts: [{ kind: 'count', filter: { ...CREATURE, controller: 'you' } }, { kind: 'count_of', of: all(like({ ...CREATURE, controlledBy: who })), times: -1 }] };
      return [dealt({ kind: 'max', parts: [0, more] }, it)];
    },
  ],
  // Tainted Specter.
  [
    /^Target player discards a card unless they put a card from their hand on top of their library\. If that player discards a card this way, (~ deals \d+ damage to each creature and each player)\.$/i,
    (m, b) => {
      const who = player(b, 'player');
      const hit = said(m[1]!, b);
      const back = choose(inHand(who), { chooser: who, amount: 1, then: [move(CREATED, 'library', { position: 'top' })] });
      const drop = [node('discard', { amount: 1, who }), when(amountIs({ kind: 'discarded_this_way' } as never, 'ge', 1), hit ?? [])];
      return hit?.length ? [node('unless_does', { payer: who, action: [back], effects: drop })] : null;
    },
  ],
  // Talara's Bane.
  [
    /^Target opponent reveals their hand\. You choose an? (\w+) or (\w+) creature card from it\. You gain life equal to that creature card's toughness, then that player discards that card\.$/i,
    (m, b) => {
      const who = player(b, 'opponent');
      const colors = [COLOR[m[1]!], COLOR[m[2]!]];
      if (colors.some((c) => !c)) return null;
      return [show(who), choose(inHand(who, { ...CREATURE, colors }), { amount: 1, then: [node('gain_life', { amount: stat(CREATED, 'toughness'), who: YOU }), node('discard', { who, what: CREATED })] })];
    },
  ],
  // Temporal Firestorm.
  [
    /^Choose up to X creatures and\/or planeswalkers you control, where X is the number of times (?:this spell|~) was kicked\. Those permanents phase out\.$/i,
    () => [choose(all(like({ types: ['Creature', 'Planeswalker'], controller: 'you' })), { amount: { kind: 'kicks' }, optional: true, then: [node('phase_out', { what: CREATED })] })],
  ],
  // Thelon's Chant, Tourach's Chant.
  [
    /^~ deals (\d+) damage to that player unless (?:the player puts|they put) a -1\/-1 counter on a creature they control\.$/i,
    (m, b) => {
      const who = b.player ?? PLAYER;
      const mark = choose(all(like({ ...CREATURE, controlledBy: who })), { chooser: who, amount: 1, then: [node('add_counters', { what: CREATED, counter: '-1/-1', amount: 1 })] });
      return [node('unless_does', { payer: who, action: [mark], effects: [dealt(Number(m[1]), who)] })];
    },
  ],
  // Thran Tome.
  [
    /^Reveal the top (\w+) cards of your library\. Target opponent chooses one of those cards\. Put that card into your graveyard, then draw (\w+) cards\.$/i,
    (m, b) => {
      const who = player(b, 'opponent');
      return [node('look_at_top', { amount: num(m[1]!), who: YOU, reveal: true }), choose(LOOKED, { chooser: who, amount: 1, then: [move(CREATED, 'graveyard')] }), node('draw', { amount: num(m[2]!), who: YOU })];
    },
  ],
  // Topple.
  [
    /^Exile target creature with the greatest power among creatures on the battlefield\.$/i,
    (_m, b) => {
      const power = { op: 'ge', n: { kind: 'greatest', stat: 'power', filter: CREATURE } };
      return [move(aimed(b, { what: 'object', filter: { ...CREATURE, power }, text: 'target creature with the greatest power among creatures on the battlefield' }), 'exile')];
    },
  ],
  // Touch of the Eternal.
  [/^Count the number of permanents you control\. Your life total becomes that number\.$/i, () => [node('set_life', { who: YOU, amount: { kind: 'count', filter: { controller: 'you' } } })]],
  // Trial // Error.
  [
    /^Return all creatures blocking or blocked by target creature to their owner's hand\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      return [move(all(like({ ...CREATURE, combatPartner: { those: it } })), 'hand')];
    },
  ],
  // Triceraton Regenta.
  [/^Untap up to one other target creature\.$/i, (_m, b) => [node('untap', { what: aimed(b, { what: 'object', filter: { ...CREATURE, other: true }, count: 1, upTo: true, text: 'up to one other target creature' }) })]],
  // Unerring Sling.
  [
    /^~ deals damage equal to the tapped creature's power to (target .+)\.$/i,
    (m, b) => {
      const hit = said(`~ deals 1 damage to ${m[1]}`, b);
      return hit?.length === 1 && hit[0]!.type === 'deal_damage' ? [node('deal_damage', { ...hit[0]!, amount: { kind: 'cost_lki', cost: 'tapped', stat: 'power' } })] : null;
    },
  ],
  // Unnatural Hunger.
  [
    /^~ deals damage equal to that creature's power to that player unless they sacrifice another creature of their choice\.$/i,
    (_m, b) => {
      const who = b.player ?? PLAYER;
      const other = node('sacrifice_choice', { who, filter: { ...CREATURE, otherThan: ATTACHED }, amount: 1 });
      return [node('unless_does', { payer: who, action: [other], effects: [dealt(stat(ATTACHED, 'power'), who)] })];
    },
  ],
  // Venerated Teacher.
  [
    /^Put (\w+) level counters on each creature you control with level up\.$/i,
    (m) => [node('add_counters', { what: all(like({ ...CREATURE, controller: 'you', keywords: ['level_up'] })), counter: 'level', amount: num(m[1]!) })],
  ],
  // Venomous Breath.
  [
    /^Choose target creature\. At this turn's next end of combat, destroy all creatures that blocked or were blocked by it this turn\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      return [node('delayed', { step: 'end_of_combat', until: 'eot', effects: [node('destroy', { what: all(like({ ...CREATURE, blockedWith: { those: it } })) })] })];
    },
  ],
  // Venser's Diffusion.
  [
    /^Return target nonland permanent or suspended card to its owner's hand\.$/i,
    (_m, b) => [move(aimed(b, { what: 'object', filter: { anyOf: [{ zone: 'battlefield', notTypes: ['Land'] }, { zone: 'exile', suspended: true }] }, text: 'target nonland permanent or suspended card' }), 'hand')],
  ],
  // Ventifact Bottle.
  [
    /^Tap it and remove all (\w+) counters from it\. Add \{C\} for each \1 counter removed this way\.$/i,
    (m) => [node('tap', { what: SELF }), node('remove_counters', { what: SELF, counter: m[1]!, amount: 'all' }), node('add_mana', { options: [['C']], times: { kind: 'counters_removed' } })],
  ],
  // Vigorous Charge.
  [
    /^(Target creature gains \w+ until end of turn)\. Whenever that creature deals combat damage this turn, if (?:this spell|~) was kicked, you gain life equal to that damage\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      if (!first?.length) return null;
      const words = 'Whenever that creature deals combat damage this turn, you gain life equal to that damage.';
      const ability = triggered(words, { type: 'deals_damage', combat: true, subject: all(like({ those: last(b) })) } as never, [node('gain_life', { amount: { kind: 'event' }, who: YOU })]);
      return [...first, when(cond('kicked', {}), [node('turn_trigger', { ability })])];
    },
  ],
  // Visions.
  [
    /^Look at the top (\w+) cards of target player's library\. You may then have that player shuffle that library\.$/i,
    (m, b) => {
      const who = player(b, 'player');
      return [node('look_at_top', { amount: num(m[1]!), who }), node('may', { effects: [node('shuffle', { who })] })];
    },
  ],
  // Void Stalker.
  [
    /^Put ~ and target creature on top of their owners' libraries, then those players shuffle their libraries\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      return [move(together(SELF, it), 'library', { position: 'shuffle' })];
    },
  ],
  // Whipkeeper.
  [
    /^~ deals damage to target creature equal to the damage already dealt to it this turn\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      return [dealt({ kind: 'damage_taken', of: it }, it)];
    },
  ],
  // Wicked Guardian.
  [
    /^You may have it deal (\d+) damage to another creature you control\. If you do, (.+)\.$/i,
    (m, b) => {
      const then = said(cap(m[2]!), b);
      const hit = choose(all(like({ ...CREATURE, controller: 'you', other: true })), { amount: 1, then: [dealt(Number(m[1]), CREATED)] });
      return then?.length ? [node('may_do', { effects: [hit], then })] : null;
    },
  ],
  // Winnow.
  [
    /^Destroy target nonland permanent if another permanent with the same name is on the battlefield\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: { notTypes: ['Land'] }, text: 'target nonland permanent' });
      return [when(amountIs({ kind: 'count_of', of: all(like({ sameNameAs: it, otherThan: it })) } as never, 'ge', 1), [node('destroy', { what: it })])];
    },
  ],
  // Winter Blast.
  [
    /^Tap X target creatures\. ~ deals (\d+) damage to each of those creatures with flying\.$/i,
    (m, b) => {
      const them = aimed(b, { what: 'object', filter: CREATURE, countX: true, text: 'X target creatures' });
      return [node('tap', { what: them }), dealt(Number(m[1]), all(like({ ...CREATURE, keywords: ['flying'], those: them })))];
    },
  ],
  // Word of Blasting.
  [
    /^(Destroy target \w+)\. It can't be regenerated\. ~ deals damage equal to that \w+'s mana value to the \w+'s controller\.$/i,
    (m, b) => {
      const gone = said(m[1]!, b);
      const it = last(b);
      return gone?.length === 1 ? [node('destroy', { ...gone[0]!, noRegen: true }), dealt(stat(it, 'mana_value'), whoseIs(it))] : null;
    },
  ],
  // Zombie Boa.
  [
    /^Choose a color\. Whenever ~ becomes blocked by a creature of that color this turn, destroy that creature\.$/i,
    () => {
      const names = Object.keys(COLOR);
      const eats = (name: string) => {
        const words = `Whenever this creature becomes blocked by a ${name} creature this turn, destroy that creature.`;
        return [node('turn_trigger', { ability: triggered(words, { type: 'becomes_blocked', subject: SELF, by: { ...CREATURE, colors: [COLOR[name]] } } as never, [node('destroy', { what: IT })]) })];
      };
      return [node('choose_one', { labels: names.map(cap), options: names.map(eats) })];
    },
  ],
  // Phyrexian Grimoire.
  [
    /^Target opponent chooses one of the top two cards of your graveyard\. Exile that card and put the other one into your hand\.$/i,
    (_m, b) => {
      const who = player(b, 'opponent');
      const two = ref({ ref: 'graveyard_top', filter: {}, n: 2 });
      // (Once that one is gone, the other is the top card.)
      return [choose(two, { chooser: who, amount: 1, then: [move(CREATED, 'exile'), move(ref({ ref: 'graveyard_top', filter: {} }), 'hand')] })];
    },
  ],
  // Psychic Transfer: a difference of 5 or less, whichever way it lies.
  [
    /^If the difference between your life total and target player's life total is (\d+) or less, exchange life totals with that player\.$/i,
    (m, b) => {
      const who = player(b, 'player');
      const less = (one: Ref, two: Ref) => amountIs({ kind: 'life', who: one } as never, 'le', { kind: 'life', who: two, plus: Number(m[1]) } as never);
      return [when(cond('and', { all: [less(YOU, who), less(who, YOU)] }), [node('exchange_life', { who: [YOU, who] })])];
    },
  ],
  // Haunting Echoes, Reap Intellect: the same for every card exiled.
  [
    /^Exile all cards from target player's graveyard other than basic land cards\. For each card exiled this way, search that player's library for all cards with the same name as that card and exile them\. Then that player shuffles\.$/i,
    (_m, b) => {
      const who = player(b, 'player');
      return [
        move(all(like({ zone: 'graveyard', ownedBy: who, except: { types: ['Land'], supertypes: ['Basic'] } })), 'exile'),
        node('for_each', { objects: MOVED, effects: [node('search', { library: who, filter: { sameNameAs: ref({ ref: 'affected' }) }, amount: 99, upTo: true, to: 'exile' })] }),
      ];
    },
  ],
  // Barbarian Guides, Giant Slug, Illusionary Presence.
  [
    /^Choose a (basic )?land type\. (~|Target creature you control) gains (snow )?landwalk of the chosen type until (?:end of turn|the end of that turn)\.(?: (Return that creature to its owner's hand at the beginning of the next end step)\.)?$/i,
    (m, b) => {
      const it = m[2] === '~' ? SELF : aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'you' }, text: 'target creature you control' });
      const types = m[1] ? BASICS : LAND_TYPES;
      const walk = (t: string) => [node('modify', { what: it, keywords: [{ id: 'landwalk', text: `${m[3] ? 'snow ' : ''}${t.toLowerCase()}` }], until: 'eot' })];
      return [node('choose_one', { labels: types, options: types.map(walk) }), ...(m[4] ? [node('delayed', { step: 'end', effects: [move(it, 'hand')] })] : [])];
    },
  ],
  // Premature Burial.
  [
    /^Destroy target nonblack creature that entered since your last turn ended\.$/i,
    (_m, b) => [node('destroy', { what: aimed(b, { what: 'object', filter: { ...CREATURE, notColors: ['B'], enteredSinceYourLastTurn: true }, text: 'target nonblack creature that entered since your last turn ended' }) })],
  ],
  // Second Guess.
  [
    /^Counter target spell that's the second spell cast this turn\.$/i,
    (_m, b) => [node('counter', { what: aimed(b, { what: 'object', filter: { zone: 'stack', castThisTurn: { nth: 2 } }, text: "target spell that's the second spell cast this turn" }) })],
  ],
  // Dead Ringers.
  [
    /^Destroy two target nonblack creatures unless either one is a color the other isn't\. They can't be regenerated\.$/i,
    (_m, b) => {
      const them = aimed(b, { what: 'object', filter: { ...CREATURE, notColors: ['B'] }, count: 2, text: 'two target nonblack creatures' });
      const has = (color: string) => ({ kind: 'count_of', of: all(like({ those: them, colors: [color] })) });
      const alike = ['W', 'U', 'R', 'G'].map((c) => cond('not', { cond: amountIs(has(c) as never, 'eq', 1) }));
      return [when(cond('and', { all: alike }), [node('destroy', { what: them, noRegen: true })])];
    },
  ],
  // Dichotomancy.
  [
    /^For each tapped nonland permanent target opponent controls, search that player's library for a card with the same name as that permanent\. Put those cards onto the battlefield under your control, then that player shuffles\.$/i,
    (_m, b) => {
      const who = player(b, 'opponent');
      const find = node('search', { library: who, filter: { sameNameAs: ref({ ref: 'affected' }) }, amount: 1, to: 'battlefield' });
      return [node('for_each', { objects: all(like({ notTypes: ['Land'], tapped: true, controlledBy: who })), effects: [find] })];
    },
  ],
];

/** Lines said in other words, for OTHER_WORDS. */
export const PEAK_LINES: OtherWords[] = [
  // Duplicity, Gustha's Scepter, Khârn the Betrayer (CR 603.10a).
  [/^When you lose control of ~, (.+)$/, (m) => [as(`When ~ enters, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: { type: 'control_lost', subject: SELF } }, m[0]!)]],
  // Stalking Yeti.
  [
    /^When ~ enters, if it's on the battlefield, it deals damage equal to its power to target creature an opponent controls and that creature deals damage equal to its power to ~\.$/,
    (m) => {
      const it = { ref: 'target', index: 0 } as Ref;
      const there = cond('is', { of: SELF, filter: { zone: 'battlefield' } });
      const ability = triggered(m[0]!, { type: 'enters', subject: SELF } as never, [dealt(stat(SELF, 'power'), it), dealt(stat(it, 'power'), SELF, it)]);
      return [{ ...ability, condition: there, targets: [{ what: 'object', filter: { ...CREATURE, controller: 'opponent' }, text: 'target creature an opponent controls' }] } as AbilityNode];
    },
  ],
  // Khârn the Betrayer: "an opponent of your choice".
  [
    /^If damage would be dealt to ~, prevent that damage and an opponent of your choice gains control of it\.$/,
    (m) => [rule({ type: 'prevent_damage', damage: { objects: { isSource: true } }, then: [node('choose_opponent'), node('gain_control', { what: SELF, to: CHOSEN })] }, m[0]!)],
  ],
  // Lumbering Battlement.
  [
    /^~ gets \+(\d)\/\+(\d) for each card exiled with it\.$/,
    (m) => {
      const n = (k: string) => ({ kind: 'count_of', of: EXILED, times: Number(k) });
      return [rule({ type: 'continuous', affected: SELF, power: n(m[1]!), toughness: n(m[2]!) }, m[0]!)];
    },
  ],
  // Skeleton Scavengers.
  [
    /^Pay (\{1\}) for each (\S+) counter on ~: (.+)$/,
    (m) => [as(`{1}: ${m[3]}`, (a) => a.kind === 'activated' && { cost: { mana: m[1]!, manaTimes: { kind: 'counters', of: SELF, counter: m[2]! } } }, m[0]!)],
  ],
  // Katabatic Winds, Serra Bestiary.
  [
    /^(Creatures with flying|Enchanted creature) can't attack or block, and (?:their|its) activated abilities with \{T\} in their costs can't be activated\.$/,
    (m) => {
      const affected = m[1] === 'Enchanted creature' ? ATTACHED : all(like({ ...CREATURE, keywords: ['flying'] }));
      return [rule({ type: 'continuous', affected, rules: ['cant_attack', 'cant_block', 'cant_activate_tap'] }, m[0]!)];
    },
  ],
  // Marble Priest, Talruum Piper.
  [
    /^All (Walls|creatures with flying) able to block ~ do so\.$/,
    (m) => {
      const by = m[1] === 'Walls' ? { ...CREATURE, subtypes: ['Wall'] } : { ...CREATURE, keywords: ['flying'] };
      return [rule({ type: 'continuous', affected: SELF, combat: { mustBeBlocked: 'all', mustBeBlockedBy: by } }, m[0]!)];
    },
  ],
  // Slayer's Cleaver.
  [
    /^(Equipped creature gets \+\d\/\+\d) and must be blocked by an? (\w+) if able\.$/,
    (m) => [`${m[1]}.`, rule({ type: 'continuous', affected: ATTACHED, combat: { mustBeBlocked: 'one', mustBeBlockedBy: { ...CREATURE, subtypes: [m[2]!] } } }, m[0]!)],
  ],
  // Rakshasa Vizier.
  [
    /^Whenever one or more cards are put into exile from your graveyard, put that many \+1\/\+1 counters on ~\.$/,
    (m) => [triggered(m[0]!, { type: 'leave_graveyard', from: ['graveyard'], to: 'exile' } as never, [node('add_counters', { what: SELF, counter: '+1/+1', amount: { kind: 'event' } })])],
  ],
  // Rampaging Soulrager.
  [
    /^~ gets \+(\d)\/\+(\d) as long as there are (\w+) or more unlocked doors among Rooms you control\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, power: Number(m[1]), toughness: Number(m[2]), condition: amountIs({ kind: 'unlocked_doors' } as never, 'ge', num(m[3]!)!) }, m[0]!)],
  ],
  // Reborn Hero, Chlorophant.
  [
    /^As long as there are (\w+) or more cards in your graveyard, ~ has (QUOTED_\d+)\.?$/,
    (m) => [as(`~ has ${m[2]}.`, (a) => a.kind === 'static' && { effect: { ...(a.effect as object), condition: cond('graveyard', { op: 'ge', n: num(m[1]!) }) } }, m[0]!)],
  ],
  // Sea Troll.
  [
    /^(.+) Activate only if ~ blocked or was blocked by a (white|blue|black|red|green) creature this turn\.$/,
    (m) => [as(m[1]!, (a) => a.kind === 'activated' && !a.activateIf && { activateIf: cond('is', { of: SELF, filter: { blockedWith: { ...CREATURE, colors: [COLOR[m[2]!]] } } }) }, m[0]!)],
  ],
  // Sheltering Prayers.
  [
    /^Basic lands each player controls have (\w+) as long as that player controls (\w+) or fewer lands\.$/,
    (m) => {
      const few = { filter: { types: ['Land'] }, max: num(m[2]!) };
      return [rule({ type: 'continuous', affected: all(like({ types: ['Land'], supertypes: ['Basic'], controllerHas: few })), keywords: [{ id: m[1]! }] }, m[0]!)];
    },
  ],
  // Shipwreck Sifters.
  [
    /^Whenever you discard a (\w+) card or a card with (\w+), (.+)$/,
    (m) => [as(`Whenever you discard a card, ${m[3]}`, (a) => a.kind === 'triggered' && { trigger: { ...(a.trigger as object), filter: { anyOf: [{ subtypes: [m[1]!] }, { keywords: [m[2]!] }] } } }, m[0]!)],
  ],
  // Species 8472.
  [
    /^~ can't be the target of abilities from artifact sources your opponents control\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, keywords: [{ id: 'untargetable', by: 'abilities', opponents: true, filter: { types: ['Artifact'] } }] }, m[0]!)],
  ],
  // Tangle Kelp.
  [
    /^Enchanted creature doesn't untap during its controller's untap step if it attacked during its controller's last turn\.$/,
    (m) => [rule({ type: 'continuous', affected: ATTACHED, rules: ['doesnt_untap'], condition: cond('is', { of: ATTACHED, filter: { attackedLastTurn: true } }) }, m[0]!)],
  ],
  // Tephraderm.
  [
    /^Whenever a spell deals damage to ~, ~ deals that much damage to that spell's controller\.$/,
    (m) => [
      triggered(m[0]!, { type: 'deals_damage', subject: all(like({ zone: 'stack' })), to: 'creature', hitFilter: { isSource: true }, tellsSource: true } as never, [dealt({ kind: 'event' }, PLAYER)]),
    ],
  ],
  // Tribal Golem.
  [
    /^(~ has \w[\w ]* as long as you control a \w+)((?:, \w[\w ]* as long as you control a \w+)+), and (QUOTED_\d+) as long as you control a (\w+)\.$/,
    (m) => {
      const more = m[2]!.split(', ').slice(1);
      const quoted = as(`~ has ${m[3]}.`, (a) => a.kind === 'static' && { effect: { ...(a.effect as object), condition: cond('count', { who: 'you', filter: { subtypes: [m[4]!] }, min: 1 }) } }, m[0]!);
      return [`${m[1]}.`, ...more.map((x) => `~ has ${x}.`), quoted];
    },
  ],
  // Umbra Stalker.
  [
    /^~'s power and toughness are each equal to the number of (white|blue|black|red|green) mana symbols in the mana costs of cards in your graveyard\.$/,
    (m) => {
      const n = { kind: 'mana_symbols', colors: [COLOR[m[1]!]], of: all(like(MINE)) };
      return [rule({ type: 'continuous', affected: SELF, setLayer: '7a', setPower: n, setToughness: n }, m[0]!)];
    },
  ],
  // Urborg Stalker.
  [
    /^At the beginning of each player's upkeep, if that player controls a nonblack, nonland permanent, ~ deals (\d+) damage to that player\.$/,
    (m) => {
      const has = amountIs({ kind: 'count_of', of: all(like({ notColors: ['B'], notTypes: ['Land'], controlledBy: PLAYER })) } as never, 'ge', 1);
      return [as(`At the beginning of each player's upkeep, ~ deals ${m[1]} damage to that player.`, (a) => a.kind === 'triggered' && condition(a, has), m[0]!)];
    },
  ],
  // Veteran's Voice.
  [
    /^Tap enchanted creature: Target creature other than the creature tapped this way (gets \+\d\/\+\d until end of turn)\. Activate only if enchanted creature is untapped\.$/,
    (m) => [
      as(
        `{0}: Target creature ${m[1]}.`,
        (a) =>
          a.kind === 'activated' && {
            cost: { other: [{ type: 'tap_creatures', amount: 1, filter: { ...CREATURE, attachedToSource: true } }] },
            activateIf: cond('is', { of: ATTACHED, filter: { tapped: false } }),
            targets: [{ what: 'object', filter: { ...CREATURE, sourceAttachedTo: false }, text: 'target creature other than the creature tapped this way' }],
          },
        m[0]!,
      ),
    ],
  ],
  // Virtual Assistant.
  [
    /^Whenever you cast a spell using teamwork, (.+)$/,
    (m) => [as(`Whenever you cast a spell, ${m[1]}`, (a) => a.kind === 'triggered' && condition(a, cond('is', { of: IT, filter: { zone: 'stack', paidCost: 'teamwork' } })), m[0]!)],
  ],
  // Wild Mammoth, Thoughtbound Primoc, Sokenzan Renegade.
  [
    /^At the beginning of your upkeep, if a player (has|controls) more (cards in hand|\w+) than each other player, (the player who .+)$/,
    (m, _name) => {
      const one = m[2]!.replace(/s$/, '');
      const filter = m[2] === 'cards in hand' ? { zone: 'hand' } : /^creatures$/i.test(m[2]!) ? CREATURE : { subtypes: [one] };
      const any = amountIs({ kind: 'players', who: 'each', ...most(filter) } as never, 'ge', 1);
      return [as(`At the beginning of your upkeep, ${m[3]}`, (a) => a.kind === 'triggered' && condition(a, any), m[0]!)];
    },
  ],
  // Hooded Horror: whoever could block it is the defending player.
  [
    /^~ can't be blocked as long as defending player controls the most creatures or is tied for the most\.$/,
    (m) => {
      return [rule({ type: 'continuous', affected: SELF, combat: { cantBeBlockedBy: { ...CREATURE, controllerHas: { filter: CREATURE, most: true } } } }, m[0]!)];
    },
  ],
  // Melting.
  [/^All lands are no longer snow\.$/, (m) => [rule({ type: 'continuous', affected: all(like({ types: ['Land'] })), loseTypes: ['Snow'] }, m[0]!)]],
  // Giant Slug.
  [
    /^(\{\w+\}): At the beginning of your next upkeep, choose a basic land type\. ~ gains landwalk of the chosen type until the end of that turn\.$/,
    (m) => [
      as(
        `${m[1]}: Choose a basic land type. ~ gains landwalk of the chosen type until end of turn.`,
        (a) => a.kind === 'activated' && { effects: [node('delayed', { step: 'upkeep', whose: 'you', effects: a.effects })] },
        m[0]!,
      ),
    ],
  ],
];

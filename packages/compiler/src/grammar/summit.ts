import type { AbilityNode, EffectNode, KeywordInstance, Ref } from '@mtg/schema';
import { as } from './brink.js';
import { Binder } from './binder.js';
import { aimed, like, reflexive, said, stat, together, when } from './loose.js';
import { all, choose, each, filterOf, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, IT, LOOKED, MOVED, node, rule, SELF, triggered } from './rarer.js';
import { cards, CREATED, move, YOU, type Reader } from './whole.js';

/** On down the list of the most played cards nothing had read: entries 331 to 560. */

const ref = (x: object): Ref => x as unknown as Ref;
const T = (index: number): Ref => ({ ref: 'target', index });
const last = (b: Binder): Ref => T(b.targets.length - 1);
/** "Target creature you control with the greatest power": among those you control (CR 115.1). */
const greatest = (b: Binder): Ref =>
  aimed(b, {
    what: 'object',
    filter: { ...CREATURE, controller: 'you', power: { op: 'ge', n: { kind: 'greatest', stat: 'power', filter: { ...CREATURE, controller: 'you' } } } },
    text: 'target creature you control with the greatest power',
  });
const X = { kind: 'x' };
const EACH_OPPONENT: Ref = { ref: 'players', who: 'opponents' };
const gives = (what: Ref, abilities: AbilityNode[], until = 'game'): EffectNode => node('modify', { what, until, keywords: [{ id: 'ability', text: abilities[0]!.text, abilities, ...(abilities.some((a) => a.kind === 'static') ? { holds: true } : {}) }] });
const EXACTLY_TWO = ['WU', 'WB', 'WR', 'WG', 'UB', 'UR', 'UG', 'BR', 'BG', 'RG'].map((c) => ({ exactColors: [...c] }));

export const SUMMIT: Reader[] = [
  // Firemind's Foresight.
  [
    /^Search your library for an? (.+?) card with mana value (\d+), reveal it, and put it into your hand\. Then repeat this process for \1 cards with mana values (\d+) and (\d+)\. Then shuffle\.$/,
    (m, b) => {
      const what = cards(`${m[1]} card`, b);
      return what && [node('search', { filter: { zone: 'library', owner: 'you' }, filters: [m[2], m[3], m[4]].map((n) => ({ ...what, manaValue: { op: 'eq', n: Number(n) } })), amount: 3, upTo: true, to: 'hand', reveal: true })];
    },
  ],
  // Coin of Fate.
  [
    /^An opponent chooses one of the exiled cards\. You put that card on the bottom of your library and return the other to the battlefield tapped\.$/,
    () => [
      node('choose_opponent'),
      choose(ref({ ref: 'exiled_with' }), { amount: 1, mark: true, chooser: { ref: 'chosen_opponent' } }),
      move(ref({ ref: 'among', of: { ref: 'exiled_with' }, filter: { otherThan: { ref: 'picked' } } }), 'battlefield', { tapped: true }),
      move(ref({ ref: 'picked' }), 'library', { position: 'bottom' }),
    ],
  ],
  // Cruel Entertainment.
  [
    /^Choose target player and another target player\. The first player controls the second player during the second player's next turn, and the second player controls the first player during the first player's next turn\.$/,
    (_m, b) => {
      const one = aimed(b, { what: 'player', text: 'target player' });
      const two = aimed(b, { what: 'player', text: 'another target player' });
      return [node('players_do', { players: one, effects: [node('control_player', { who: two })] }), node('players_do', { players: two, effects: [node('control_player', { who: one })] })];
    },
  ],
  // Garruk, Veiled Butcher.
  [
    /^For each opponent who didn't discard (\w+) nonland cards this way, (you draw a card|you create .+)\.$/,
    (m, b) => {
      const then = said(m[2]!, b);
      if (then?.length !== 1 || (then[0] as { amount?: number }).amount !== 1) return null;
      return [{ ...then[0]!, amount: { kind: 'players', who: 'opponents', discardedFewer: { n: num(m[1]!)!, filter: { notTypes: ['Land'] } }, times: 1 } } as EffectNode];
    },
  ],
  // Azula, Ruthless Firebender.
  [
    /^(?:Then y|Y)ou get an experience counter for each player who discarded a card this turn\.$/,
    () => [node('get_counters', { who: YOU, counter: 'experience', amount: { kind: 'players', who: 'each', discardedThisTurn: true, times: 1 } })],
  ],
  // Volatile Arsonist // Dire-Strain Anarchist: all of it at once.
  [
    /^(?:~|It) deals (\d+) damage to each of up to one target creature, up to one target player, and\/or up to one target planeswalker\.$/,
    (m, b) => [
      node('deal_damage', {
        amount: Number(m[1]),
        to: together(
          aimed(b, { what: 'object', filter: CREATURE, upTo: true, text: 'up to one target creature' }),
          aimed(b, { what: 'player', upTo: true, text: 'up to one target player' }),
          aimed(b, { what: 'object', filter: { types: ['Planeswalker'] }, upTo: true, text: 'up to one target planeswalker' }),
        ),
      }),
    ],
  ],
  // Knight-Errant of Eos.
  [
    /^Look at the top (\w+) cards of your library\. You may reveal up to (\w+) creature cards with mana value X or less from among them, where X is the number of creatures that convoked ~\. Put the revealed cards into your hand, then shuffle\.$/,
    (m) => [
      node('dig', { amount: num(m[1]!)!, take: num(m[2]!)!, upTo: true, filter: { ...CREATURE, manaValue: { op: 'le', n: { kind: 'convoked', of: SELF } } }, to: 'hand', rest: 'shuffle', reveal: true, optional: true }),
    ],
  ],
  // Strength of the Tajuru.
  [
    /^Choose target creature, then choose another target creature for each time (?:~|this spell) was kicked\. Put X \+1\/\+1 counters on each of them\.$/,
    (_m, b) => [
      node('add_counters', {
        what: aimed(b, { what: 'object', filter: CREATURE, plusKicks: true, text: 'target creature, then another target creature for each time this spell was kicked' }),
        counter: '+1/+1',
        amount: 'X',
      }),
    ],
  ],
  // The Tale of Tamiyo.
  [
    /^Mill two cards\. If two cards that share a card type were milled this way, draw a card and repeat this process\.$/,
    () => [
      node('process_steps', {
        effects: [node('mill', { amount: 2, who: YOU }), when(cond('alike', { of: { ref: 'milled_this_way' }, by: 'card_type' }), [node('draw', { amount: 1, who: YOU }), node('repeat_process')])],
      }),
    ],
  ],
  // Chandra, Pyromaster.
  [
    /^Exile the top (\w+) cards of your library\. Choose an instant or sorcery card exiled this way and copy it three times\. You may cast the copies without paying their mana costs\.$/,
    (m) => [
      node('exile_top', { amount: num(m[1]!)!, who: YOU }),
      choose(ref({ ref: 'exiled_this_way' }), { amount: 1, filter: { types: ['Instant', 'Sorcery'] } }),
      node('repeat', { times: 3, effects: [node('cast_copy_of', { what: CREATED })] }),
    ],
  ],
  // Gandalf, Westward Voyager.
  [
    /^Each opponent reveals the top card of their library\. If any of those cards shares a card type with that spell, copy that spell, you may choose new targets for the copy, and each opponent draws a card\. Otherwise, you draw a card\.$/,
    () => [
      node('look_at_top', { amount: 1, who: EACH_OPPONENT, reveal: true }),
      when(
        amountIs({ kind: 'count_of', of: all(like({ those: LOOKED, zone: 'library', sharesCardTypeWith: IT })) }, 'ge', 1),
        [node('copy_spell', { what: IT, amount: 1, newTargets: true }), node('draw', { amount: 1, who: EACH_OPPONENT })],
        [node('draw', { amount: 1, who: YOU })],
      ),
    ],
  ],
  // Lodestone Bauble.
  [
    /^Put up to (\w+) target basic land cards from a player's graveyard on top of their library in any order\. That player draws a card at the beginning of the next turn's upkeep\.$/,
    (m, b) => {
      const them = aimed(b, { what: 'object', filter: { zone: 'graveyard', types: ['Land'], supertypes: ['Basic'] }, sameOwner: true, count: num(m[1]!)!, upTo: true, text: `up to ${m[1]} target basic land cards from a player's graveyard` });
      return [node('delayed', { step: 'upkeep', effects: [node('draw', { amount: 1, who: { ref: 'owner_of', of: them } })] }), move(them, 'library', { position: 'top', order: 'any' })];
    },
  ],
  // Lavabrink Floodgates.
  [
    /^That player may put an? (\w+) counter on ~ or remove an? \1 counter from it\. Then if it has (\w+) or more \1 counters on it, sacrifice ~\. When you do, (.+)\.$/,
    (m, b) => {
      const then = said(m[3]!.replace(/^it deals/, '~ deals'), b);
      return (
        then && [
          node('choose_one', {
            chooser: { ref: 'trigger_player' },
            labels: ['Do neither', `Put a ${m[1]} counter on it`, `Remove a ${m[1]} counter from it`],
            options: [[], [node('add_counters', { what: SELF, counter: m[1]!, amount: 1 })], [node('remove_counters', { what: SELF, counter: m[1]!, amount: 1 })]],
          }),
          when(amountIs({ kind: 'counters', of: SELF, counter: m[1]! }, 'ge', num(m[2]!)!), [node('may_do', { mandatory: true, effects: [node('sacrifice', { what: SELF })], then: [reflexive(`When you do, ${m[3]}.`, then)] })]),
        ]
      );
    },
  ],
  // Ms. Marvel, Kamala Khan.
  [
    /^Until end of turn, ~ gains QUOTED_(\d+)\.?$/,
    (m, b) => /^.+'s base power is equal to the number of cards in your hand\.$/.test(b.env.quotes?.[Number(m[1])] ?? '') ? [gives(SELF, [rule({ type: 'continuous', affected: SELF, setPower: { kind: 'cards', zone: 'hand', who: 'you' } }, "This creature's base power is equal to the number of cards in your hand.")], 'eot')] : null,
  ],
  // Spirit-Sister's Call.
  [
    /^Choose target permanent card in your graveyard\. You may sacrifice a permanent that shares a card type with the chosen card\. If you do, return the chosen card from your graveyard to the battlefield and it gains QUOTED_(\d+)\.?$/,
    (m, b) => {
      if (!/^If this permanent would leave the battlefield, exile it instead of putting it anywhere else\.$/.test(b.env.quotes?.[Number(m[1])] ?? '')) return null;
      const card = aimed(b, { what: 'object', filter: { zone: 'graveyard', owner: 'you', types: ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'] }, text: 'target permanent card in your graveyard' });
      return [
        node('may_do', {
          effects: [node('sacrifice_choice', { who: YOU, amount: 1, filter: { sharesCardTypeWith: card } })],
          then: [move(card, 'battlefield'), node('exile_on_leave', { what: card })],
        }),
      ];
    },
  ],
  // Storrev, Devkarin Lich.
  [
    /^Return to your hand target creature or planeswalker card in your graveyard that wasn't put there this combat\.$/,
    (_m, b) => [
      move(
        aimed(b, { what: 'object', filter: { zone: 'graveyard', owner: 'you', types: ['Creature', 'Planeswalker'], notPutThereThisCombat: true }, text: "target creature or planeswalker card in your graveyard that wasn't put there this combat" }),
        'hand',
      ),
    ],
  ],
  // Spiteful Repossession.
  [
    /^~ deals damage to each opponent who controls more lands than you equal to the difference\. Then create a number of Treasure tokens equal to the damage dealt this way\.$/,
    (_m, b) => {
      const made = said('Create a Treasure token', b);
      const theirs = { kind: 'count', filter: { types: ['Land'], controlledBy: { ref: 'each_player' } } };
      return (
        made && [
          node('for_each', {
            players: { ref: 'players', who: 'opponents', controlsMore: { types: ['Land'] } },
            effects: [node('deal_damage', { amount: { kind: 'sum', parts: [theirs, { kind: 'count', filter: { types: ['Land'], controller: 'you' }, times: -1 }] }, to: { ref: 'each_player' } })],
          }),
          { ...made[0]!, amount: { kind: 'damage_this_way' } } as EffectNode,
        ]
      );
    },
  ],
  // Hellcarver Demon.
  [
    /^Sacrifice all other permanents you control and discard your hand\. Exile the top (\w+) cards of your library\. You may cast any number of spells from among cards exiled this way without paying their mana costs\.$/,
    (m) => {
      return [
        node('sacrifice', { what: all({ controller: 'you', other: true }) }),
        node('discard', { amount: 0, all: true, who: YOU }),
        node('exile_top', { amount: num(m[1]!)!, who: YOU }),
        node('cast_among_free', { what: { ref: 'exiled_this_way' } }),
      ];
    },
  ],
  // Psychic Surgery.
  [
    /^You may look at the top (\w+) cards of that library\. You may exile one of those cards\. Then put the rest on top of that library in any order\.$/,
    (m) => [
      node('may', {
        effects: [node('dig', { amount: num(m[1]!)!, who: { ref: 'trigger_player' }, chooser: 'you', take: 1, upTo: true, to: 'exile', rest: 'top', order: 'any', optional: true })],
      }),
    ],
  ],
  // Rowan Kenrith.
  [
    /^During target player's next turn, each creature that player controls attacks if able\.$/,
    (m, b) => {
      const who = aimed(b, { what: 'player', text: 'target player' });
      const attack = rule({ type: 'continuous', affected: { ref: 'all', filter: { ...CREATURE, controller: 'you' } }, rules: ['attacks_each_combat'] }, m[0]!);
      return [node('delayed', { step: 'upkeep', whose: who, effects: [node('players_do', { players: who, effects: [node('standing_rule', { until: 'eot', abilities: [attack] })] })] })];
    },
  ],
  // Suspend Aggression.
  [
    /^Exile (target nonland permanent) and the top card of your library\. For each of those cards, its owner may play it until the end of their next turn\.$/,
    (m, b) => {
      const filter = filterOf('nonland permanent', b);
      if (!filter) return null;
      const it = aimed(b, { what: 'object', filter, text: m[1]! });
      return [
        move(it, 'exile'),
        node('exile_top', { amount: 1, who: YOU }),
        node('for_each', { objects: { ref: 'exiled_this_way' }, effects: [node('players_do', { players: { ref: 'owner_of', of: { ref: 'affected' } }, effects: [node('grant_play', { what: { ref: 'affected' }, mode: 'play', until: 'next_turn' })] })] }),
      ];
    },
  ],
  // Xira, the Golden Sting.
  [
    /^Put an? (\w+) counter on (another target creature without an? \1 counter on it)\. When that creature dies, if it has an? \1 counter on it, (.+)\.$/,
    (m, b) => {
      const filter = { ...CREATURE, other: true, notCounter: m[1] };
      const it = aimed(b, { what: 'object', filter, text: m[2]! });
      const then = said(m[3]!, b);
      return then && [node('add_counters', { what: it, counter: m[1]!, amount: 1 }), node('turn_trigger', { until: 'game', once: true, ability: triggered(`When that creature dies, ${m[3]}.`, { type: 'dies', subject: it }, then, { condition: cond('was_type', { counter: m[1] }) }) })];
    },
  ],
  // Triumph of Saint Katherine.
  [
    /^Exile it and the top (\w+) cards of your library in a face-down pile\. If you do, shuffle that pile and put it back on top of your library\.$/,
    (m) => [
      node('may_do', {
        mandatory: true,
        effects: [move(IT, 'exile', { faceDown: true })],
        then: [node('exile_top', { amount: num(m[1]!)!, who: YOU, faceDown: true }), move(ref({ ref: 'exiled_this_way' }), 'library', { position: 'top', order: 'random' })],
      }),
    ],
  ],
  // Merieke Ri Berit.
  [
    /^(Gain control of target creature for as long as you control ~)\. When ~ leaves the battlefield or becomes untapped, destroy that creature\. It can't be regenerated\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      return first && [...first, 
        node('turn_trigger', {
          until: 'game',
          once: true,
          ability: triggered('When ~ leaves the battlefield or becomes untapped, destroy that creature.', { type: 'either', of: [{ type: 'leaves', subject: SELF }, { type: 'becomes_tapped', subject: SELF, untapped: true }] }, [node('destroy', { what: last(b), noRegen: true })]),
        }),
      ];
    },
  ],
  // Full Bore.
  [
    /^(Target creature you control gets \+\d+\/\+\d+ until end of turn)\. If that creature was cast for its warp cost, it also gains (.+ until end of turn)\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      const then = said(`It gains ${m[2]}`, b);
      return first && then && [...first, when(cond('is', { of: last(b), filter: { paidCost: 'warp' } }), then)];
    },
  ],
  // Kaya, Spirits' Justice.
  [
    /^Exile target creature you control\. For each other player, exile up to one target creature that player controls\.$/,
    (_m, b) => [
      move(aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'you' }, text: 'target creature you control' }), 'exile'),
      move(aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'opponent' }, perPlayer: 'opponents', upTo: true, text: 'up to one target creature that player controls' }), 'exile'),
    ],
  ],
  // The War Games.
  [
    /^(Each player creates .+ tokens)\. The tokens are goaded for as long as ~ remains on the battlefield\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      return first && [...first, node('modify', { what: CREATED, combat: { goaded: true }, until: 'source_present' })];
    },
  ],
  [
    /^You may exile (a nontoken creature you control)\. When you do, exile all Warriors\.$/,
    () => [
      node('may_do', {
        effects: [choose(all(like({ ...CREATURE, token: false, controller: 'you' })), { amount: 1 }), move(CREATED, 'exile')],
        then: [reflexive('When you do, exile all Warriors.', [move(all(like({ subtypes: ['Warrior'] })), 'exile')])],
      }),
    ],
  ],
  // Creeping Dread.
  [
    /^Each player discards a card\. Each opponent who discarded a card that shares a card type with the card you discarded loses (\d+) life\.$/,
    (m) => [node('discard', { amount: 1, who: each('each') }), node('lose_life', { amount: Number(m[1]), who: { ref: 'players', who: 'opponents', discardedLikeYou: true } })],
  ],
  // Invasion of Ravnica // Guildpact Paragon.
  [
    /^Exile target nonland permanent an opponent controls that isn't exactly two colors\.$/,
    (_m, b) => [move(aimed(b, { what: 'object', filter: { notTypes: ['Land'], controller: 'opponent', except: { anyOf: EXACTLY_TWO } }, text: "target nonland permanent an opponent controls that isn't exactly two colors" }), 'exile')],
  ],
  [
    /^Look at the top (\w+) cards of your library\. You may reveal a card that's exactly two colors from among them and put it into your hand\. Put the rest on the bottom of your library in a random order\.$/,
    (m) => [node('dig', { amount: num(m[1]!)!, take: 1, upTo: true, optional: true, filter: { anyOf: EXACTLY_TWO }, to: 'hand', reveal: true, rest: 'bottom', order: 'random' })],
  ],
  // Cut Short.
  [
    /^Destroy target planeswalker that was activated this turn or tapped creature\.$/,
    (_m, b) => [
      node('destroy', {
        what: aimed(b, { what: 'object', filter: { anyOf: [{ types: ['Planeswalker'], activatedThisTurn: true }, { ...CREATURE, tapped: true }] }, text: 'target planeswalker that was activated this turn or tapped creature' }),
      }),
    ],
  ],
  // Soul Exchange.
  [
    /^(Return target creature card from your graveyard to the battlefield)\. Put an? (\S+) counter on that creature if the exiled creature was an? (\w+)\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      return first && [...first, when(cond('was_type', { of: { ref: 'exiled_with' }, subtype: m[3] }), [node('add_counters', { what: last(b), counter: m[2]!, amount: 1 })])];
    },
  ],
  // Power of Persuasion.
  [
    /^Choose target creature an opponent controls, then roll a d20\.$/,
    (_m, b) => {
      b.it = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'opponent' }, text: 'target creature an opponent controls' });
      return [node('roll_die', { sides: 20 })];
    },
  ],
  [/^Its owner puts it on their choice of the top or bottom of their library\.$/, (_m, b) => b.it && [move(b.it, 'library', { position: 'choice' })]],
  // Shai-Hulud.
  [
    /^(Destroy all artifacts and enchantments)\. For each player who controlled a permanent destroyed this way, search your library for a basic land card or a Desert card\. Put those cards onto the battlefield tapped, then shuffle\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      return (
        first && [
          ...first,
          node('search', {
            filter: { zone: 'library', owner: 'you', anyOf: [{ types: ['Land'], supertypes: ['Basic'] }, { subtypes: ['Desert'] }] },
            amount: { kind: 'players', who: 'each', lostThisWay: 'destroyed', times: 1 },
            upTo: true,
            to: 'battlefield',
            tapped: true,
          }),
        ]
      );
    },
  ],
  // First Family.
  [
    /^You draw X cards and gain X life, where X is the number of colors among permanents you control and spells you've cast this turn\.$/,
    () => {
      const amount = { kind: 'colors_among', filter: { controller: 'you' }, castToo: true };
      return [node('draw', { amount, who: YOU }), node('gain_life', { amount, who: YOU })];
    },
  ],
  // Blood Tyrant.
  [
    /^(Each player loses 1 life)\. Put a \+1\/\+1 counter on ~ for each 1 life lost this way\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      return first && [...first, node('add_counters', { what: SELF, counter: '+1/+1', amount: { kind: 'life_lost' } })];
    },
  ],
  // Domri, Chaos Bringer.
  [
    /^Add \{R\} or \{G\}\. If that mana is spent on a creature spell, it gains riot\.$/,
    (_m, b) => {
      const given = said('Target creature gains riot until end of turn', b)?.[0] as unknown as { keywords?: KeywordInstance[] } | undefined;
      b.targets.pop();
      return given?.keywords ? [node('add_mana', { options: [['R'], ['G']], spentRider: { filter: CREATURE, keywords: given.keywords } })] : null;
    },
  ],
  // Predatory Focus.
  [
    /^You may have creatures you control assign their combat damage this turn as though they weren't blocked\.$/,
    () => [node('modify', { what: all({ ...CREATURE, controller: 'you' }), rules: ['assign_as_unblocked'], until: 'eot' })],
  ],
  // Beastie Beatdown.
  [
    /^The creature you control deals damage equal to its power to the creature an opponent controls\.$/,
    (_m, b) => (b.targets.length === 2 ? [node('deal_damage', { amount: stat(T(0), 'power'), to: T(1), from: T(0) })] : null),
  ],
  // Sanctifier en-Vec.
  [/^Exile all cards that are black or red from all graveyards\.$/, () => [move(all({ zone: 'graveyard', colors: ['B', 'R'] }), 'exile')]],
  // Silver Surfer, Cosmic Voyager.
  [
    /^Exile any number of other target permanents you control\. Return those cards to the battlefield under their owner's control at the beginning of the next end step\. If a land enters this way, it enters tapped\.$/,
    (_m, b) => {
      const them = aimed(b, { what: 'object', filter: { controller: 'you', other: true }, count: 100, upTo: true, text: 'any number of other target permanents you control' });
      return [move(them, 'exile'), node('delayed', { step: 'end', effects: [move(MOVED, 'battlefield', { tapped: { types: ['Land'] } })] })];
    },
  ],
  // Kalitas, Bloodchief of Ghet.
  [
    /^(Destroy target creature)\. If that creature dies this way, (create an? .+ creature token)\. Its power is equal to that creature's power and its toughness is equal to that creature's toughness\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      const it = last(b);
      const made = first && said(m[2]!.replace(/^(create an? )/, '$10/0 '), b);
      const token = (made?.[0] as { token?: object } | undefined)?.token;
      if (!first || made?.length !== 1 || !token) return null;
      const size = { power: stat(it, 'power'), toughness: stat(it, 'toughness') };
      return [...first, when(amountIs({ kind: 'moved_this_way', how: 'graveyard' }, 'ge', 1), [{ ...made[0]!, token: { ...token, power: 'X', toughness: 'X' }, size } as EffectNode])];
    },
  ],
  // Triumph of Gerrard.
  [
    /^Put a \+1\/\+1 counter on target creature you control with the greatest power\.$/,
    (_m, b) => [node('add_counters', { what: greatest(b), counter: '+1/+1', amount: 1 })],
  ],
  [
    /^Target creature you control with the greatest power gains (.+) until end of turn\.$/,
    (m, b) => {
      const given = said(`Target creature gains ${m[1]} until end of turn`, b);
      if (given?.length !== 1 || given[0]!.type !== 'modify') return null;
      b.targets.pop();
      return [{ ...given[0]!, what: greatest(b) } as EffectNode];
    },
  ],
  // Tetzin, Gnome Champion // The Golden-Gear Colossus.
  [
    /^Transform up to one other target double-faced artifact you control\. (Create .+)\.$/,
    (m, b) => {
      const it = aimed(b, { what: 'object', filter: { types: ['Artifact'], doubleFaced: true, controller: 'you', other: true }, upTo: true, text: 'up to one other target double-faced artifact you control' });
      const then = said(m[1]!, b);
      return then && [node('transform', { what: it }), ...then];
    },
  ],
  // Blink.
  [
    /^Choose target creature\. Its owner shuffles it into their library, then investigates\.$/,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      const clue = said('Investigate', b);
      return clue && [move(it, 'library', { position: 'shuffle' }), node('players_do', { players: { ref: 'owner_of', of: it }, effects: clue })];
    },
  ],
  [/^(?:~|This token) isn't a creature until end of turn\.$/, () => [node('modify', { what: SELF, loseTypes: ['Creature'], until: 'eot' })]],
  // Ellywick Tumblestrum.
  [
    /^Look at the top (\w+) cards of your library\. You may reveal a creature card from among them and put it into your hand\. If it's legendary, you gain (\d+) life\. Put the rest on the bottom of your library in a random order\.$/,
    (m) => [
      node('dig', { amount: num(m[1]!)!, take: 1, upTo: true, optional: true, filter: CREATURE, to: 'hand', reveal: true, rest: 'bottom', order: 'random' }),
      when(amountIs({ kind: 'moved_this_way', how: 'hand', filter: { supertypes: ['Legendary'] } }, 'ge', 1), [node('gain_life', { amount: Number(m[2]), who: YOU })]),
    ],
  ],
  // Ashiok, Wicked Manipulator.
  [
    /^Look at the top two cards of your library\. Exile one of them and put the other into your hand\.$/,
    () => [node('dig', { amount: 2, take: 1, to: 'exile', rest: 'hand' })],
  ],
  [
    /^Target player exiles the top X cards of their library, where X is the total mana value of cards you own in exile\.$/,
    (_m, b) => [node('exile_top', { who: aimed(b, { what: 'player', text: 'target player' }), amount: { kind: 'count_of', of: all({ zone: 'exile', owner: 'you' }), stat: 'mana_value' } })],
  ],
  // Avacyn, Guardian Angel.
  [
    /^Prevent all damage that would be dealt to (another target creature|target player or planeswalker) this turn by sources of the color of your choice\.$/,
    (m, b) => {
      const to = m[1]!.startsWith('another')
        ? aimed(b, { what: 'object', filter: { ...CREATURE, other: true }, text: m[1]! })
        : aimed(b, { what: 'any', filter: { types: ['Planeswalker'] }, text: m[1]! });
      return [node('choose_value', { choice: 'color', scope: 'resolution' }), node('prevent', { amount: 'all', to, by: all({ chosenColor: true }) })];
    },
  ],
  // Volcano Hellion.
  [
    /^It deals an amount of damage of your choice to you and target creature\. The damage can't be prevented\.$/,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      return [node('choose_number', { min: 0, max: 99, effects: [node('deal_damage', { amount: X, to: together(YOU, it), unpreventable: true })] })];
    },
  ],
];

/** Lines said in other words, for OTHER_WORDS. */
export const SUMMIT_LINES: OtherWords[] = [
  // City of Solitude.
  [
    /^Players can cast spells and activate abilities only during their own turns\.$/,
    (m) => [
      rule({ type: 'cast_prohibition', who: 'each', during: 'others_turns' }, m[0]!),
      rule({ type: 'cast_prohibition', who: 'each', during: 'others_turns', activateOnly: true, activate: { filter: {} } }, m[0]!),
    ],
  ],
  // Galea, Kindler of Hope.
  [
    /^You may cast Aura and Equipment spells from the top of your library\. When you cast an Equipment spell this way, it gains QUOTED_(\d+)\.?$/,
    (m, _name, env) => {
      if (!/^When this Equipment enters, attach it to target creature you control\.$/.test(env?.quotes?.[Number(m[1])] ?? '')) return null;
      const arrives = triggered('When this Equipment enters, attach it to target creature you control.', { type: 'enters', subject: SELF }, [node('attach', { what: SELF, to: T(0) })], {
        targets: [{ what: 'object', filter: { ...CREATURE, controller: 'you' }, text: 'target creature you control' }],
      });
      return [
        rule({ type: 'top_permission', spells: { subtypes: ['Aura', 'Equipment'] } }, m[0]!),
        triggered(m[0]!, { type: 'cast', who: 'you', filter: { subtypes: ['Equipment'], owner: 'you' }, from: 'library' }, [gives(IT, [arrives])]),
      ];
    },
  ],
  // Gollum, Riddle Master.
  [/^As ~ enters, choose odd or even\.$/, (m) => [rule({ type: 'as_enters', choice: 'word', options: ['odd', 'even'] }, m[0]!)]],
  // Ib Halfheart, Goblin Tactician.
  [
    /^Whenever another (\w+) you control becomes blocked, sacrifice it\. If you do, it deals (\d+) damage to each creature blocking it\.$/,
    (m) => [
      triggered(m[0]!, { type: 'becomes_blocked', subject: { ref: 'all', filter: { controller: 'you', other: true, subtypes: [m[1]] } } }, [
        node('may_do', {
          mandatory: true,
          effects: [choose(all(like({ ...CREATURE, combatPartner: { those: IT } })), { mark: true, amount: { kind: 'count_of', of: all(like({ ...CREATURE, combatPartner: { those: IT } })) } }), node('sacrifice', { what: IT })],
          then: [node('deal_damage', { amount: Number(m[2]), to: { ref: 'picked' }, from: IT })],
        }),
      ]),
    ],
  ],
  // Undercellar Sweep.
  [
    /^Whenever you attack, if you or a player you're attacking has the initiative, (.+)\.$/,
    (m) => [as(`Whenever you attack, ${m[1]}.`, (a) => (a.kind === 'triggered' ? { condition: cond('or', { any: [cond('initiative'), amountIs({ kind: 'players', who: 'opponents', attackedNow: true, initiative: true, times: 1 }, 'ge', 1)] }) } : false), m[0]!)],
  ],
  // Invasion of Ravnica // Guildpact Paragon.
  [
    /^Whenever you cast a spell that's exactly two colors, (.+)$/,
    (m) => [as(`Whenever you cast a spell, ${m[1]}`, (a) => (a.kind === 'triggered' ? { trigger: { type: 'cast', who: 'you', filter: { anyOf: EXACTLY_TWO } } } : false), m[0]!)],
  ],
  // Lifeline.
  [
    /^Whenever a creature dies, if another creature is on the battlefield, return the first card to the battlefield under its owner's control at the beginning of the next end step\.$/,
    (m) => [
      triggered(m[0]!, { type: 'dies', subject: { ref: 'all', filter: CREATURE } }, [node('delayed', { step: 'end', effects: [move(IT, 'battlefield')] })], {
        condition: amountIs({ kind: 'count', filter: CREATURE }, 'ge', 1),
      }),
    ],
  ],
  // Reset.
  [/^Cast (?:this spell|~) only during an opponent's turn after their upkeep step\.$/, (m) => [rule({ type: 'cast_restriction', whose: 'opponent', during: 'after_upkeep' }, m[0]!)]],
  // Vengeful Pharaoh.
  [
    /^Whenever combat damage is dealt to you or a planeswalker you control, if (?:~|this card) is in your graveyard, destroy target attacking creature, then put (?:~|this card) on top of your library\.$/,
    (m) => [
      triggered(
        m[0]!,
        { type: 'either', of: [{ type: 'player_dealt_damage', who: 'you', combat: true }, { type: 'dealt_damage', combat: true, subject: { ref: 'all', filter: { types: ['Planeswalker'], controller: 'you' } } }] },
        [node('destroy', { what: T(0) }), move(SELF, 'library', { position: 'top' })],
        { zone: 'graveyard', targets: [{ what: 'object', filter: { ...CREATURE, combat: 'attacking' }, text: 'target attacking creature' }] },
      ),
    ],
  ],
// Quicksilver Fountain.
  [
    /^At the beginning of each player's upkeep, that player puts a (\w+) counter on target non-Island land they control of their choice\. That land is an Island for as long as it has a \1 counter on it\.$/,
    (m) => [
      triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'each' }, [node('add_counters', { what: T(0), counter: m[1]!, amount: 1 }), node('modify', { what: T(0), landTypes: ['Island'], until: 'game', whileCounter: m[1]! })], {
        targets: [{ what: 'object', filter: { types: ['Land'], notSubtypes: ['Island'], controlledBy: { ref: 'trigger_player' } }, chooser: { ref: 'trigger_player' }, text: 'target non-Island land they control' }],
      }),
    ],
  ],
  [
    /^At the beginning of each end step, if all lands on the battlefield are Islands, remove all (\w+) counters from them\.$/,
    (m) => [
      triggered(m[0]!, { type: 'phase', step: 'end', whose: 'each' }, [node('remove_counters', { what: { ref: 'all', filter: { types: ['Land'] } }, counter: m[1]!, amount: 'all' })], {
        condition: amountIs({ kind: 'count', filter: { types: ['Land'], notSubtypes: ['Island'] } }, 'eq', 0),
      }),
    ],
  ],
  // Magosi, the Waterveil.
  [/^(\{U\}, \{T\}: Put an? (\w+) counter on ~)\. Skip your next turn\.$/, (m) => [as(`${m[1]}.`, (a) => (a.kind === 'activated' ? { effects: [...a.effects, node('skip_next', { what: 'turn', who: YOU, amount: 1 })] } : false), m[0]!)]],
  [
    /^\{T\}, Remove an? (\w+) counter from ~ and return it to its owner's hand: (.+)$/,
    (m) => [as(`{T}, Remove a ${m[1]} counter from ~, Return ~ to its owner's hand: ${m[2]}`, (a) => (a.kind === 'activated' ? {} : false), m[0]!)],
  ],
  // Laboratory Drudge.
  [
    /^At the beginning of each end step, draw a card if you've cast a spell from a graveyard or activated an ability of a card in a graveyard this turn\.$/,
    (m) => [
      triggered(m[0]!, { type: 'phase', step: 'end', whose: 'each' }, [
        when(cond('or', { any: [cond('this_turn', { event: 'you_cast', from: 'graveyard', min: 1 }), cond('this_turn', { event: 'you_activated_from_graveyard' })] }), [node('draw', { amount: 1, who: YOU })]),
      ]),
    ],
  ],
  // Ashes of the Fallen.
  [
    /^Each creature card in your graveyard has the chosen creature type in addition to its other types\.$/,
    (m) => [rule({ type: 'continuous', affected: { ref: 'all', filter: { ...CREATURE, zone: 'graveyard', owner: 'you' } }, addTypes: { types: [], subtypes: [], chosenType: true }, elsewhere: 'graveyard' }, m[0]!)],
  ],
  // Uphill Battle.
  [/^Creatures played by your opponents enter tapped\.$/, (m) => [rule({ type: 'enter_tapped_others', filter: { ...CREATURE, controller: 'opponent', wasCast: true } }, m[0]!)]],
  // Land Grant.
  [
    /^If you have no land cards in hand, you may reveal your hand rather than pay (?:~|this spell)'s mana cost\.$/,
    (m) => [
      rule(
        {
          type: 'cast_option',
          id: 'reveal_hand',
          kind: 'alternative',
          cost: { other: [{ type: 'reveal_from_hand', amount: 'all' }] },
          condition: amountIs({ kind: 'count', filter: { types: ['Land'], zone: 'hand', owner: 'you' } }, 'eq', 0),
        },
        m[0]!,
      ),
    ],
  ],
  // Volcano Hellion (CR 702.30a).
  [
    /^~ has echo \{X\}, where X is your life total\.$/,
    (m) => [
      triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'you' }, [node('unless_pays', { payer: YOU, cost: '', costX: { kind: 'life', who: YOU }, effects: [node('sacrifice', { what: SELF })] })], { condition: cond('arrived_since_upkeep') }),
    ],
  ],
  // Triarch Stalker.
  [
    /^Creatures attacking the last chosen player have menace\.$/,
    (m) => [rule({ type: 'continuous', affected: { ref: 'all', filter: { ...CREATURE, combat: 'attacking', attackingPlayerRef: { ref: 'chosen_player' } } }, keywords: [{ id: 'menace' }] }, m[0]!)],
  ],
  // Sanctifier en-Vec.
  [
    /^If a black or red permanent, spell, or card not on the battlefield would be put into a graveyard, exile it instead\.$/,
    (m) => [rule({ type: 'exile_instead', filter: { colors: ['B', 'R'] } }, m[0]!)],
  ],
  // Mossbridge Troll: as a Vehicle is crewed, but with creatures of any kind.
  [
    /^Tap any number of untapped creatures you control other than ~ with total power (\d+) or greater: (.+)$/,
    (m) => [as(`{0}: ${m[2]}`, (a) => (a.kind === 'activated' ? { cost: { other: [{ type: 'crew', power: Number(m[1]) }] } } : false), m[0]!)],
  ],
  // Dance of Many.
  [/^When ~ leaves the battlefield, exile the token\.$/, (m) => [triggered(m[0]!, { type: 'leaves', subject: SELF }, [move(all(like({ token: true, createdWithSource: true })), 'exile')])]],
  [
    /^When the token leaves the battlefield, sacrifice ~\.$/,
    (m) => [triggered(m[0]!, { type: 'leaves', subject: all(like({ token: true, createdWithSource: true })) }, [node('sacrifice', { what: SELF })])],
  ],
  // Tetzin, Gnome Champion.
  [
    /^Whenever ~ or another double-faced artifact you control enters, (.+)$/,
    (m) => [
      as(`Whenever another artifact you control enters, ${m[1]}`, (a) => (a.kind === 'triggered' ? { trigger: { type: 'enters', subject: { ref: 'all', filter: { types: ['Artifact'], controller: 'you', doubleFaced: true, orSource: true } } } } : false), m[0]!),
    ],
  ],
  // Blood Sun.
  [/^All lands lose all abilities except mana abilities\.$/, (m) => [rule({ type: 'continuous', affected: { ref: 'all', filter: { types: ['Land'] } }, loseAbilities: 'nonmana' }, m[0]!)]],
  // Rulebreaker commanders (CR 113.6n): what the deck may have besides.
  [/^A deck with this commander can have any land cards\.$/, (m) => [rule({ type: 'deck_rule', allows: [{ types: ['Land'] }] }, m[0]!)]],
  [
    /^If ~ is your commander, the color identity of instant and sorcery cards in your deck can include one color of your choice not in your commander's color identity, and your deck can have any basic land cards\.$/,
    (m) => [rule({ type: 'deck_rule', allows: [{ types: ['Instant', 'Sorcery'], oneMoreColor: true }, { types: ['Land'], supertypes: ['Basic'] }] }, m[0]!)],
  ],
  [
    /^A deck with this commander can have (.+) cards(?: with mana value (\d+) or greater)? of any color identity and any basic land cards\.$/,
    (m, _name, env) => {
      if (!env) return null;
      const kinds = m[1]!.split(' and ').map((w) => cards(`${w} cards`, new Binder(env)));
      if (kinds.some((k) => !k)) return null;
      const allowed = kinds.map((f) => {
        return { ...f, ...(m[2] ? { manaValue: { op: 'ge', n: Number(m[2]) } } : {}) };
      });
      return [rule({ type: 'deck_rule', allows: [...allowed, { types: ['Land'], supertypes: ['Basic'] }] }, m[0]!)];
    },
  ],
];

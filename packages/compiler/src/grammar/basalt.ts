import type { EffectNode, Ref } from '@mtg/schema';
import { as } from './brink.js';
import { aimed, like, said, stat, when } from './loose.js';
import { all, choose, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, LOOKED, MOVED, mv, node, rule, SELF, triggered } from './rarer.js';
import { cap, CREATED, move, YOU, type Reader } from './whole.js';

/** The most played cards that were still by hand, second round. */

const ref = (x: object): Ref => x as unknown as Ref;
const T = (index: number): Ref => ({ ref: 'target', index });
const PICKED = ref({ ref: 'picked' });
const RIVAL = ref({ ref: 'chosen_opponent' });
const PLAYER: Ref = { ref: 'trigger_player' };
const players = (who: 'each' | 'opponents', more: object = {}): Ref => ref({ ref: 'players', who, ...more });
const EVERYONE = players('each');
const OPPONENTS = players('opponents');
const modify = (what: Ref, more: object, until = 'eot'): EffectNode => node('modify', { what, until, ...more });
const damage = (to: Ref, amount: unknown, more: object = {}): EffectNode => node('deal_damage', { amount, to, ...more });
const draw = (amount: unknown, who: Ref = YOU): EffectNode => node('draw', { amount, who });
const life = (up: boolean, amount: unknown, who: Ref): EffectNode => node(up ? 'gain_life' : 'lose_life', { amount, who });
const OPPONENT = { what: 'player', player: 'opponent', text: 'target opponent' };
const thing = (text: string, filter: object, more: object = {}) => ({ what: 'object', filter: { zone: 'battlefield', ...filter }, text, ...more });
const count = (of: Ref, more: object = {}) => ({ kind: 'count_of', of, ...more });
const some = (of: Ref, more: object = {}) => amountIs(count(of, more), 'ge', 1);
const DALEK = { subtypes: ['Dalek'] };
/** "… faces a villainous choice — One thing, or the other." */
const dilemma = (chooser: Ref, one: [string, EffectNode[]], other: [string, EffectNode[]]) =>
  node('choose_one', { villainous: true, chooser, labels: [cap(one[0]), cap(other[0])], options: [one[1], other[1]] });

export const BASALT: Reader[] = [
  // Burning-Rune Demon.
  [
    /^You may search your library for exactly two cards not named ~ that have different names\. If you do, reveal those cards\. An opponent chooses one of them\. Put the chosen card into your hand and the other into your graveyard, then shuffle\.$/,
    (_, b) => {
      const divide = { chooser: RIVAL, count: 1, chosenTo: 'hand', restTo: 'graveyard' };
      const filter = { zone: 'library', owner: 'you', notName: b.env.cardName };
      return [node('may', { effects: [node('choose_opponent'), node('search', { filter, amount: 2, exactly: true, distinct: 'name', reveal: true, to: 'hand', divide })] })];
    },
  ],
  // Whirlwind Denial.
  [
    /^For each spell and ability your opponents control, counter it unless its controller pays (\{\d+\})\.$/,
    (m) => [
      node('for_each', {
        objects: { ref: 'stack_abilities', who: 'opponents', spells: true },
        effects: [node('unless_pays', { payer: { ref: 'controller_of', of: T(0) }, cost: m[1]!, effects: [node('counter', { what: T(0) })] })],
      }),
    ],
  ],
  // Olórin's Searing Light.
  [
    /^If there are two or more instant and\/or sorcery cards in your graveyard, ~ deals damage to each opponent equal to the power of the creature they exiled\.$/,
    () => {
      const theirs = { kind: 'moved_this_way', how: 'exiled', stat: 'power', controlledBy: EACH };
      return [when(cond('graveyard', { op: 'ge', n: 2, filter: { types: ['Instant', 'Sorcery'] } }), [node('for_each', { players: OPPONENTS, effects: [damage(EACH, theirs)] })])];
    },
  ],
  // Chef's Kiss.
  [
    /^Gain control of target spell that targets only a single permanent or player\. Copy it, then reselect the targets at random for the spell and the copy\. The new targets can't be you or a permanent you control\.$/,
    (_, b) => {
      const it = aimed(b, { what: 'object', filter: { zone: 'stack' }, singleTarget: true, text: 'target spell that targets only a single permanent or player' });
      const anew = (what: Ref) => node('retarget', { what, random: true, players: 'opponents', filter: { controller: 'not_you' } });
      return [node('gain_control', { what: it }), node('copy_spell', { what: it }), anew(it), anew(ref({ ref: 'spell_copies' }))];
    },
  ],
  // Valki, God of Lies.
  [
    /^Each opponent reveals their hand\. For each opponent, exile a creature card they revealed this way until ~ leaves the battlefield\.$/,
    () => {
      const theirs = all(like({ zone: 'hand', ownedBy: EACH, types: ['Creature'] }));
      return [
        node('look_at_hand', { who: OPPONENTS, reveal: true }),
        node('for_each', { players: OPPONENTS, effects: [choose(theirs, { amount: 1, mark: true })] }),
        move(PICKED, 'exile', { until: 'source_leaves' }),
      ];
    },
  ],
  [
    /^Choose a creature card exiled with ~ with mana value X\. ~ becomes a copy of that card\.$/,
    () => [
      choose(all(like({ zone: 'exile', exiledWithSource: true, types: ['Creature'], manaValue: { op: 'eq', n: 'X' } })), {
        amount: 1,
        then: [node('become_copy', { what: SELF, of: CREATED, ofCard: true })],
      }),
    ],
  ],
  // Plague of Vermin.
  [
    /^Starting with you, each player may pay any amount of life\. Repeat this process until no one pays life\. Each player creates (.+ creature token) for each 1 life they paid this way\.$/,
    (m, b) => {
      const rat = said(`Create ${m[1]}.`, b)?.[0];
      const from = players('each', { from: 'you' });
      if (!rat) return null;
      const theirs = { ...rat, who: EACH, amount: { kind: 'life_lost', who: EACH } } as unknown as EffectNode;
      return [node('pay_any_life', { who: from }), node('for_each', { players: from, effects: [theirs] })];
    },
  ],
  // Genesis of the Daleks.
  [
    /^Target opponent faces a villainous choice — (Destroy all Dalek creatures and each of your opponents loses life equal to the total power of Daleks that died this turn), or (destroy all non-Dalek creatures)\.$/,
    (m, b) => {
      const who = aimed(b, OPPONENT);
      const died = { kind: 'happened', what: 'died', filter: DALEK, stat: 'power' };
      return [
        dilemma(
          who,
          [m[1]!, [node('destroy', { what: all({ ...CREATURE, ...DALEK }) }), life(false, died, OPPONENTS)]],
          [m[2]!, [node('destroy', { what: all({ ...CREATURE, notSubtypes: ['Dalek'] }) })]],
        ),
      ];
    },
  ],
  // Midnight Crusader Shuttle.
  [
    /^Defending player faces a villainous choice — (That player sacrifices a creature of their choice), or (you gain control of a creature of your choice that player controls until end of turn)\. If you gain control of a creature this way, tap it, and it's attacking that player\.$/,
    (m) => [
      dilemma(
        PLAYER,
        [m[1]!, [node('sacrifice_choice', { who: PLAYER, filter: CREATURE, amount: 1 })]],
        [
          m[2]!,
          [
            choose(all(like({ ...CREATURE, controlledBy: PLAYER })), {
              amount: 1,
              then: [node('gain_control', { what: CREATED, until: 'eot' }), node('tap', { what: CREATED }), node('now_attacking', { what: CREATED, who: PLAYER, attacking: true })],
            }),
          ],
        ],
      ),
    ],
  ],
  // Missy.
  [
    /^Return it to the battlefield under your control face down and tapped\. It's a 2\/2 Cyberman artifact creature\.$/,
    () => [move(IT, 'battlefield', { under: 'you', tapped: true, faceDown: { power: 2, toughness: 2, types: ['Artifact', 'Creature'], subtypes: ['Cyberman'] } })],
  ],
  [
    /^Each opponent faces a villainous choice — (Each artifact creature you control deals (\d+) damage to that opponent), or (you draw a card and chaos ensues)\.$/,
    (m) => {
      const robots = all({ types: ['Creature'], allTypes: ['Artifact'], controller: 'you' } as never);
      const hurt = node('each_deals', { from: robots, amount: Number(m[2]), to: EACH });
      return [node('for_each', { players: OPPONENTS, effects: [dilemma(EACH, [m[1]!, [hurt]], [m[3]!, [draw(1), node('planeswalk')]])] })];
    },
  ],
  // Unstable Glyphbridge.
  [
    /^For each player, choose a creature with power 2 or less that player controls\. Then destroy all creatures except creatures chosen this way\.$/,
    () => {
      const small = all(like({ ...CREATURE, controlledBy: EACH, power: { op: 'le', n: 2 } }));
      return [node('for_each', { players: EVERYONE, effects: [choose(small, { amount: 1, mark: true })] }), node('destroy', { what: all(like({ ...CREATURE, notPicked: true })) })];
    },
  ],
  // Lightstall Inquisitor.
  [
    /^Each opponent exiles a card from their hand and may play that card for as long as it remains exiled\. Each spell cast this way costs (\{\d+\}) more to cast\. Each land played this way enters tapped\.$/,
    (m) => {
      const pass = { rider: [node('spell_enter_counters', { what: SELF, lands: true, tapped: true })] };
      const play = node('grant_play', { what: MOVED, mode: 'play', until: 'exiled', generic: Number(m[1]!.slice(1, -1)), pass });
      return [node('players_do', { players: OPPONENTS, effects: [choose(all({ zone: 'hand', owner: 'you' }), { amount: 1, then: [move(CREATED, 'exile'), play] })] })];
    },
  ],
  // Signal the Clans.
  [
    /^Search your library for three creature cards and reveal them\. If you reveal three cards with different names, choose one of them at random and put that card into your hand\. Shuffle the rest into your library\.$/,
    () => {
      const alike = amountIs({ kind: 'distinct_names', filter: { zone: 'library', those: CREATED } } as never, 'eq', 3);
      const one = choose(CREATED, { amount: 1, random: true, then: [move(CREATED, 'hand')] });
      return [node('search', { filter: { zone: 'library', owner: 'you', types: ['Creature'] }, amount: 3, reveal: true, then: [when(alike, [one])] })];
    },
  ],
  // Admiral Beckett Brass.
  [
    /^Gain control of target nonland permanent controlled by a player who was dealt combat damage by three or more Pirates this turn\.$/,
    (_, b) => {
      const hit = { controllerHitBy: { filter: { subtypes: ['Pirate'] }, min: 3 } };
      return [node('gain_control', { what: aimed(b, thing('target nonland permanent controlled by a player three or more Pirates hit this turn', { notTypes: ['Land'], ...hit })) })];
    },
  ],
  // Calix, Destiny's Hand.
  [
    /^Exile target creature or enchantment you don't control until target enchantment you control leaves the battlefield\.$/,
    (_, b) => {
      const what = aimed(b, thing("target creature or enchantment you don't control", { types: ['Creature', 'Enchantment'], controller: 'not_you' }));
      const of = aimed(b, thing('target enchantment you control', { types: ['Enchantment'], controller: 'you' }));
      return [move(what, 'exile', { until: 'source_leaves', of })];
    },
  ],
  // Abstruse Appropriation.
  [
    /^Exile target nonland permanent\. You may cast that card for as long as it remains exiled, and you may spend colorless mana as though it were mana of any color to cast that spell\.$/,
    (_, b) => [
      move(aimed(b, thing('target nonland permanent', { notTypes: ['Land'] })), 'exile'),
      node('grant_play', { what: MOVED, mode: 'cast', until: 'exiled', anyColor: 'C' }),
    ],
  ],
  // Hofri Ghostforge.
  [
    /^Exile it\. If you do, create a token that's a copy of that creature, except it's a Spirit in addition to its other types and it has QUOTED_\d+\.$/,
    () => {
      const back = 'When this token leaves the battlefield, return the exiled card to its owner\'s graveyard.';
      const leaves = triggered(back, { type: 'leaves', subject: SELF }, [move(ref({ ref: 'granter' }), 'graveyard')]);
      const except = { addSubtypes: ['Spirit'], abilities: [leaves], granter: MOVED };
      return [move(IT, 'exile'), when(some(MOVED), [node('create_token', { amount: 1, copyOf: IT, except })])];
    },
  ],
  // Retether.
  [
    /^Return each Aura card from your graveyard to the battlefield\. Only creatures can be enchanted this way\.$/,
    () => [move(all({ zone: 'graveyard', owner: 'you', subtypes: ['Aura'] }), 'battlefield', { filter: CREATURE })],
  ],
  // Boltbender.
  [
    /^You may choose new targets for any number of other spells and\/or abilities\.$/,
    () => {
      const anew = when(cond('entry_is', { of: T(0), targets: { any: true } }), [node('may', { effects: [node('retarget', { what: T(0) })] })]);
      return [node('for_each', { objects: { ref: 'stack_abilities', who: 'each', spells: true }, effects: [anew] })];
    },
  ],
  // Erdwal Illuminator.
  [/^Investigate an additional time\.$/, (_, b) => said('Investigate.', b)],
];

export const BASALT_LINES: OtherWords[] = [
  // Sower of Discord.
  [/^As ~ enters, choose two players\.$/, (m) => [rule({ type: 'as_enters', choice: 'player', amount: 2 }, m[0]!)]],
  [
    /^Whenever damage is dealt to one of the chosen players, the other chosen player also loses that much life\.$/,
    (m) => [triggered(m[0]!, { type: 'player_dealt_damage', who: 'chosen' }, [life(false, { kind: 'event' }, ref({ ref: 'chosen_player', except: PLAYER }))])],
  ],
  // Victory Chimes.
  [
    /^\{T\}: A player of your choice adds (\{C\})\.$/,
    (m) => [as(`{T}: Add ${m[1]}.`, (a) => a.kind === 'activated' && { effects: a.effects.map((e) => ({ ...e, anyPlayer: true })) as never }, m[0]!)],
  ],
  // Displaced Dinosaurs.
  [
    /^As a historic permanent you control enters, it becomes a (\d+)\/(\d+) Dinosaur creature in addition to its other types\.$/,
    (m) => {
      const becomes = { setPower: Number(m[1]), setToughness: Number(m[2]), types: ['Creature'], asSubtypes: ['Dinosaur'] };
      return [rule({ type: 'enter_counters_others', filter: { controller: 'you', historic: true }, ...becomes }, m[0]!)];
    },
  ],
  // Greymond, Avacyn's Stalwart.
  [
    /^As ~ enters, choose two abilities from among first strike, vigilance, and lifelink\.$/,
    (m) => [rule({ type: 'as_enters', choice: 'word', options: ['first strike and vigilance', 'first strike and lifelink', 'vigilance and lifelink'] }, m[0]!)],
  ],
  [
    /^Humans you control have each of the chosen abilities\.$/,
    (m) =>
      ['first strike', 'vigilance', 'lifelink'].map((w) => {
        const affected = { ref: 'all', filter: { controller: 'you', subtypes: ['Human'] } };
        const words = ['first strike and vigilance', 'first strike and lifelink', 'vigilance and lifelink'].filter((x) => x.includes(w));
        const chose = cond('or', { any: words.map((word) => cond('chosen_word', { word })) });
        return rule({ type: 'continuous', affected, keywords: [{ id: w.replace(' ', '_') }], condition: chose }, m[0]!);
      }),
  ],
  // Rootpath Purifier.
  [
    /^Lands you control and land cards in your library are basic\.$/,
    (m) =>
      [{ controller: 'you' }, { zone: 'library', owner: 'you' }].map((x) => {
        const affected = { ref: 'all', filter: { types: ['Land'], ...x } };
        const more = 'zone' in x ? { elsewhere: 'library' } : {};
        return rule({ type: 'continuous', affected, addTypes: { types: [], subtypes: [], supertypes: ['Basic'] }, ...more }, m[0]!);
      }),
  ],
  // Way of the Mind Sculptor.
  [
    /^(Whenever you activate a loyalty ability), if you removed two or more loyalty counters to activate it, (draw a card\.)$/,
    (m) => [as(`${m[1]}, ${m[2]}`, (a) => a.kind === 'triggered' && { trigger: { ...a.trigger, atLeast: 2 } as never }, m[0]!)],
  ],
  // Wizard's Rockets.
  [
    /^\{X\}, \{T\}, Sacrifice ~: Add X mana in any combination of colors\.$/,
    (m) => [as('{T}, Sacrifice ~: Add {W}.', (a) => a.kind === 'activated' && { cost: { ...a.cost, mana: '{X}' }, effects: [node('add_mana', { combination: { amount: 'X', colors: ['W', 'U', 'B', 'R', 'G'] } })] }, m[0]!)],
  ],
  // Erdwal Illuminator.
  [
    /^Whenever you investigate for the first time each turn, (.+)$/,
    (m) => [as(`Whenever you cast a spell, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: { type: 'did', what: 'investigated', who: 'you', firstEachTurn: true } }, m[0]!)],
  ],
  // Hulking Metamorph.
  [
    /^You may have ~ enter as a copy of an artifact or creature you control, except it's an artifact creature in addition to its other types, and its power and toughness are equal to ~'s power and toughness\.$/,
    (m) => {
      const filter = { controller: 'you', types: ['Artifact', 'Creature'] };
      return [rule({ type: 'as_enters', choice: 'copy', filter, copyExcept: { addTypes: ['Artifact', 'Creature'], ownSize: true } }, m[0]!)];
    },
  ],
  // Hierophant Bio-Titan, Explosive Singularity.
  [
    /^As an additional cost to cast ~, you may (remove any number of (\S+) counters from among|tap any number of untapped) creatures you control\. ~ costs \{(\d+)\} less to cast for each (?:counter removed|creature tapped) this way\.$/,
    (m) => {
      const kind = m[2] ? 'remove_counters' : 'tap_creatures';
      const cost = { type: kind, filter: { ...CREATURE, controller: 'you' }, amount: 'any', ...(m[2] && { counter: m[2] }) };
      return [rule({ type: 'additional_cost', cost }, m[0]!), rule({ type: 'cost_modifier', self: true, change: 'less', amount: Number(m[3]), perPaid: kind }, m[0]!)];
    },
  ],
  // Imodane, the Pyrohammer.
  [
    /^Whenever an instant or sorcery spell you control that targets only a single creature deals damage to that creature, ~ deals that much damage to each opponent\.$/,
    (m) => {
      const spell = { ref: 'all', filter: { controller: 'you', zone: 'stack', types: ['Instant', 'Sorcery'] } };
      return [triggered(m[0]!, { type: 'deals_damage', subject: spell, to: 'creature', targets: 'only' }, [damage(OPPONENTS, { kind: 'event' })])];
    },
  ],
  // Aluren.
  [
    /^Any player may cast creature spells with mana value (\d+) or less without paying their mana costs and as though they had flash\.$/,
    (m) => [rule({ type: 'player_rule', who: 'each', rule: 'free_cast', filter: { types: ['Creature'], manaValue: { op: 'le', n: Number(m[1]) } }, flash: true }, m[0]!)],
  ],
  // Enduring Angel.
  [
    /^If your life total would be reduced to 0 or less, instead transform ~ and your life total becomes (\d+)\. Then if ~ didn't transform this way, you lose the game\.$/,
    (m) => {
      const still = cond('not', { cond: cond('is', { of: SELF, filter: { transformed: true } }) });
      const effects = [node('transform', { what: SELF }), node('set_life', { who: YOU, amount: Number(m[1]) }), when(still, [node('game_result', { who: YOU, result: 'lose' })])];
      return [rule({ type: 'does_instead', action: 'run_out_of_life', effects }, m[0]!)];
    },
  ],
  // Unstable Glyphbridge: Sandswirl Wanderglyph.
  [
    /^Whenever an opponent casts a spell during their turn, they can't attack you or planeswalkers you control this turn\.$/,
    (m) => {
      const banned = rule({ type: 'attack_tax', banned: true, planeswalkers: true, cost: '', filter: like({ ...CREATURE, controlledBy: { ref: 'chosen_player' } }) }, m[0]!);
      const stand = node('standing_rule', { until: 'eot', who: PLAYER, abilities: [banned] });
      return [as('Whenever an opponent casts a spell during their turn, you draw a card.', (a) => a.kind === 'triggered' && { effects: [stand] }, m[0]!)];
    },
  ],
  [
    /^Each opponent who attacked you or a planeswalker you control this turn can't cast spells\.$/,
    (m) => [rule({ type: 'cast_prohibition', who: 'opponents', during: 'they_attacked_you' }, m[0]!)],
  ],
  // Valki, God of Lies: Tibalt, Cosmic Impostor.
  [
    /^As ~ enters, you get an emblem with QUOTED_(\d+)\.$/,
    (m) => {
      const with_ = { exiledWithSource: true };
      const text = 'You may play cards exiled with Tibalt, Cosmic Impostor, and you may spend mana as though it were mana of any color to cast those spells.';
      const play = rule({ type: 'play_pass', zones: ['exile'], lands: with_, spells: with_, anyColor: true }, text);
      return [rule({ type: 'as_enters', choice: 'do', effects: [node('emblem', { abilities: [play] })] }, m[0]!)];
    },
  ],
];
void [IT, LOOKED, mv, stat, draw, thing, some, num];

import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import { as } from './brink.js';
import { parseKeywordList } from './nouns.js';
import { aimed, like, PICKED, when } from './loose.js';
import { all, choose } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, LOOKED, node, rule, SELF, triggered } from './rarer.js';
import { CREATED, move, YOU, type Reader } from './whole.js';

/** The last of the cards people play, one after the other. */

const activated = (text: string, cost: object, effects: EffectNode[], more: object = {}) => ({ kind: 'activated', text, cost, effects, ...more }) as unknown as AbilityNode;
const here = (filter: object = {}) => like({ zone: 'battlefield', ...filter });
const EACH: Ref = { ref: 'affected' };
const AIMED: Ref = { ref: 'target', index: 0 };
const own = (line: RegExp) => new RegExp(line.source.replace(/[Tt]his (?:card|creature|artifact|enchantment|land|spell|Aura|Vehicle)/g, '(?:$&|~)'), line.flags);
const stat = (what: string, of: Ref) => ({ kind: 'stat', stat: what, of });
const counters = (counter: string, of: Ref) => ({ kind: 'counters', of, counter });
const among = (of: Ref, filter: object): Ref => ({ ref: 'among', of, filter }) as unknown as Ref;
const having = (text: string, its: AbilityNode): object => ({ id: 'ability', text, abilities: [its] });
const MOST = cond('most_common_color', { color: 'chosen', alone: true, filter: { controller: 'you', token: false } });
/** (Nothing yet, while the player is still to be chosen.) */
const theirs = (c: object) => cond('as_player', { who: { ref: 'chosen_player' }, cond: c });
const TARGET_CREATURE = { what: 'object', filter: here(CREATURE), text: 'target creature' };

export const DUNE: Reader[] = [
  // Glittering Lion, Glittering Lynx.
  [
    own(/^Until end of turn, this creature loses "?(QUOTED_\d+|[^"]+)"?\.$/),
    (m, b) => {
      const text = m[1]!.startsWith("QUOTED_") ? (b.env.quotes?.[Number(m[1]!.slice(7))] ?? "") : m[1]!;
      return [node('modify', { what: SELF, loses: text, until: 'eot' })];
    },
  ],
  // Soul Sculptor.
  [
    /^Target creature becomes an enchantment and loses all abilities until a player casts a creature spell\.$/,
    (_, b) => [node('modify', { what: aimed(b, TARGET_CREATURE), types: ['Enchantment'], subtypes: [], loseAbilities: true, until: 'creature_cast' })],
  ],
  // Whippoorwill.
  [
    /^Target creature can't be regenerated this turn\. Damage that would be dealt to that creature this turn can't be prevented or dealt instead to another permanent or player\. When the creature dies this turn, exile the creature\.$/,
    (_, b) => {
      const it = aimed(b, TARGET_CREATURE);
      const exiled = triggered('When the creature dies this turn, exile the creature.', { type: 'dies', subject: it }, [move({ ref: 'trigger_object' }, 'exile')]);
      return [node('modify', { what: it, rules: ['cant_be_regenerated', 'damage_stays'], until: 'eot' }), node('turn_trigger', { ability: exiled })];
    },
  ],
  // Pearl Collector.
  [
    /^Another target creature perpetually gains lifelink\.$/,
    (_, b) => [node('perpetuate', { what: aimed(b, { what: 'object', filter: here({ ...CREATURE, other: true }), text: 'another target creature' }), keywords: [{ id: 'lifelink' }] })],
  ],
  // Peace Talks.
  [
    /^This turn and next turn, creatures can't attack, and players and permanents can't be the targets of spells or activated abilities\.$/,
    (m) => [
      node('standing_rule', {
        until: 'end_of_next_turn',
        text: m[0]!,
        abilities: [
          rule({ type: 'continuous', affected: all(here(CREATURE)), rules: ['cant_attack'] }, "Creatures can't attack."),
          rule({ type: 'player_rule', who: 'each', rule: 'at_peace' }, "Players and permanents can't be the targets of spells or activated abilities."),
        ],
      }),
    ],
  ],
  // Dread Wight.
  [
    own(/^Put a paralyzation counter on each creature blocking or blocked by this creature and tap those creatures\. Each of those creatures doesn't untap during its controller's untap step for as long as it has a paralyzation counter on it\. Each of those creatures gains "?(QUOTED_\d+|\{4\}: Remove a paralyzation counter from this creature\.)"?\.?$/),
    () => {
      const those = all(here({ ...CREATURE, combatWithSource: 'either' }));
      const text = '{4}: Remove a paralyzation counter from this creature.';
      const its = activated(text, { mana: '{4}' }, [node('remove_counters', { what: SELF, counter: 'paralyzation', amount: 1 })]);
      return [
        node('add_counters', { what: those, counter: 'paralyzation', amount: 1 }),
        node('tap', { what: those }),
        node('for_each', {
          objects: those,
          effects: [
            node('modify', { what: EACH, rules: ['doesnt_untap'], until: 'game', whileCounter: 'paralyzation' }),
            node('modify', { what: EACH, keywords: [having(text, its)], until: 'game' }),
          ],
        }),
      ];
    },
  ],
  // Break the Ice.
  [
    /^Destroy (target land|each land) that is snow or could produce \{C\}\.$/,
    (m, b) => {
      const such = here({ types: ['Land'], anyOf: [{ supertypes: ['Snow'] }, { producesType: 'C' }] });
      return [node('destroy', { what: m[1] === 'each land' ? all(such) : aimed(b, { what: 'object', filter: such, text: 'target land that is snow or could produce {C}' }) })];
    },
  ],
  // False Dawn.
  [
    /^Until end of turn, spells and abilities you control that would add colored mana instead add that much white mana\. Until end of turn, you may spend white mana as though it were mana of any color\.$/,
    (m) => [
      node('standing_rule', {
        until: 'eot',
        text: m[0]!,
        abilities: [
          rule({ type: 'player_rule', who: 'you', rule: 'makes_white' }, 'Spells and abilities you control that would add colored mana instead add that much white mana.'),
          rule({ type: 'player_rule', who: 'you', rule: 'spend_any_color', colors: ['W'] }, 'You may spend white mana as though it were mana of any color.'),
        ],
      }),
    ],
  ],
  // Jötun Grunt (CR 702.24a).
  [/^Put two cards from a single graveyard on the bottom of their owner's library for each age counter on it\.$/, () => [node('repeat', { times: counters('age', SELF), effects: [node('bury', { amount: 2 })] })]],
  // Reflecting Mirror.
  [
    /^Change the target of target spell with a single target if that target is you\. The new target must be a player\. X is twice the mana value of that spell\.$/,
    (_, b) => {
      const half = (way: string) => ({ zone: 'stack', manaValue: { op: 'eq', n: { kind: 'x', half: way } } });
      const it = aimed(b, { what: 'object', filter: like({ ...half('up'), allOf: [half('down')] }), singleTarget: true, targeting: { you: true, only: true }, text: 'target spell with a single target that targets only you, with half X as its mana value' });
      return [node('retarget', { what: it, change: true, players: 'each' })];
    },
  ],
  // Thought Dissector.
  [
    own(/^Target opponent reveals cards from the top of their library until an artifact card or X cards are revealed, whichever comes first\. If an artifact card is revealed this way, put it onto the battlefield under your control and sacrifice this artifact\. Put the rest of the revealed cards into that player's graveyard\.$/),
    (_, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      return [
        node('exile_until', { who, filter: { types: ['Artifact'] }, reveal: true, atMost: 'X' }),
        when(amountIs({ kind: 'count_of', of: CREATED }, 'ge', 1), [move(CREATED, 'battlefield', { under: 'you' }), node('sacrifice', { what: SELF })]),
        move(among(LOOKED, { zone: 'library' }), 'graveyard'),
      ];
    },
  ],
  // Reap Intellect.
  [
    /^Target opponent reveals their hand\. You choose up to X nonland cards from it and exile them\. For each card exiled this way, search that player's graveyard, hand, and library for any number of cards with the same name as that card and exile them\. Then that player shuffles\.$/,
    (_, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      return [
        node('choose_from_hand', { who, filter: { notTypes: ['Land'] }, amount: 'X', optional: true, then: 'exile', revealHand: true }),
        node('for_each', { objects: CREATED, effects: [node('extirpate', { who, amount: 'any', nameFrom: { ref: 'affected' } })] }),
        node('shuffle', { who }),
      ];
    },
  ],
  // Mangara's Tome: nobody knows the order of a pile that was shuffled face down, so its top card is any of them.
  [
    /^The next time you would draw a card this turn, instead put the top card of the exiled pile into its owner's hand\.$/,
    (m) => [node('next_draw_instead', { effects: [choose({ ref: 'exiled_with' } as unknown as Ref, { amount: 1, random: true, then: [move(CREATED, 'hand')] })], text: m[0]! })],
  ],
  // Phyrexian Portal.
  [
    /^If your library has ten or more cards in it, target opponent looks at the top ten cards of your library and separates them into two face-down piles\. Exile one of those piles\. Search the other pile for a card, put it into your hand, then shuffle the rest of that pile into your library\.$/,
    (_, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      const rest = among(LOOKED, { notPicked: true });
      const [one, other] = [PICKED, rest].map((pile, i, l) => [
        move(pile as Ref, 'exile', { faceDown: true }),
        choose(l[1 - i] as Ref, { amount: 1, then: [move(CREATED, 'hand')] }),
        node('shuffle', { who: YOU }),
      ]);
      return [
        when(amountIs({ kind: 'cards', zone: 'library', who: 'you' }, 'ge', 10), [
          node('look_at_top', { amount: 10, who: YOU, quiet: true }),
          choose(LOOKED, { chooser: who, optional: true, mark: true }),
          node('choose_one', { piles: LOOKED, faceDown: 'both', options: [one, other] }),
        ]),
      ];
    },
  ],
  // Captain Rex Nebula.
  [
    /^Choose target nonland permanent you control\. Until end of turn, it becomes a Vehicle artifact with base power and toughness each equal to its mana value, and it gains crew 2 and "?(QUOTED_\d+|Crash Land[^"]+)"?\.?$/,
    (_, b) => {
      const it = aimed(b, { what: 'object', filter: here({ notTypes: ['Land'], controller: 'you' }), text: 'target nonland permanent you control' });
      const crew = parseKeywordList('crew 2', b, 'granted');
      const text = "Whenever this Vehicle deals damage, roll a six-sided die. If the result is equal to this Vehicle's mana value, sacrifice this Vehicle, then it deals that much damage to any target.";
      const size = stat('mana_value', it);
      if (!crew?.length) return null;
      const crash = {
        ...triggered(text, { type: 'deals_damage', subject: SELF }, [
          node('roll_die', { sides: 6 }),
          when(amountIs({ kind: 'die_result' }, 'eq', stat('mana_value', SELF) as never), [node('sacrifice', { what: SELF }), node('deal_damage', { amount: { kind: 'die_result' }, to: AIMED })]),
        ]),
        targets: [{ what: 'any', filter: { types: ['Creature', 'Planeswalker', 'Battle'] }, text: 'any target' }],
      } as unknown as AbilityNode;
      return [node('modify', { what: it, types: ['Artifact'], subtypes: ['Vehicle'], setPower: size, setToughness: size, keywords: [...crew, having(text, crash)], until: 'eot' })];
    },
  ],
];

export const DUNE_LINES: OtherWords[] = [
  // Halfdane.
  [
    /^At the beginning of your upkeep, ~'s base power and toughness become equal to the power and toughness of target creature other than ~ until the end of your next upkeep\.$/,
    (m) => [
      {
        ...triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'you' }, [
          node('modify', { what: SELF, setPower: stat('power', AIMED), setToughness: stat('toughness', AIMED), until: 'end_of_your_next_upkeep' }),
        ]),
        targets: [{ what: 'object', filter: here({ ...CREATURE, other: true }), text: 'target creature other than it' }],
      } as unknown as AbilityNode,
    ],
  ],
  // Thijarian Witness.
  [
    /^(?:Bear Witness — )?Whenever another creature dies, if it was attacking or blocking alone, (exile it and investigate\.)$/,
    (m) => [as(`Whenever another creature dies, ${m[1]}`, () => ({ condition: cond('was_attacking', { alone: true }) }), m[0]!)],
  ],
  // Temple of Khonshu.
  [
    own(/^This land enters tapped unless you control a Dimension\.$/),
    (m) => [rule({ type: 'enters_tapped', unless: cond('count', { who: 'you', filter: { subtypes: ['Dimension'] }, min: 1 }) }, m[0]!)],
  ],
  // Susan Foreman: nobody has a planar deck here (CR 901.3), so nobody planeswalks.
  [
    /^If you would planeswalk, instead look at the top two cards of your planar deck, put one on the bottom of your planar deck and the other on top, then planeswalk\.$/,
    (m) => [rule({ type: 'planar_deck' }, m[0]!)],
  ],
  // Volrath's Shapeshifter.
  [
    own(/^As long as the top card of your graveyard is a creature card, this creature has the full text of that card and has the text "?(QUOTED_\d+|\{2\}: Discard a card\.)"?\.?$/),
    (m) => [rule({ type: 'full_text_of_top', abilities: [activated('{2}: Discard a card.', { mana: '{2}' }, [node('discard', { amount: 1, who: YOU })])] }, m[0]!)],
  ],
  [/^\{2\}: Discard a card\.$/, (m) => [activated(m[0]!, { mana: '{2}' }, [node('discard', { amount: 1, who: YOU })])]],
  // Spy Kit.
  [
    /^(Equipped creature gets \+1\/\+1) and has all names of nonlegendary creature cards in addition to its name\.$/,
    (m) => [`${m[1]}.`, rule({ type: 'more_names' }, m[0]!)],
  ],
  // Diseased Vermin.
  [
    own(/^At the beginning of your upkeep, this creature deals X damage to target opponent previously dealt damage by it, where X is the number of infection counters on it\.$/),
    (m) => [
      {
        ...triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'you' }, [node('deal_damage', { amount: { kind: 'counters', counter: 'infection', of: SELF }, to: AIMED })]),
        targets: [{ what: 'player', player: 'opponent', who: { hurtThisGame: true }, text: 'target opponent it has dealt damage to' }],
      } as unknown as AbilityNode,
    ],
  ],
  // Eelectrocute.
  [
    own(/^(You may cast this card from your graveyard as long as )you've rolled a 6 this turn\. If you cast it this way and it would be put into your graveyard, exile it instead\.$/),
    (m) => [
      as(`${m[1]}you control a Zombie.`, (a) => ({ effect: { ...(a.effect as object), condition: amountIs({ kind: 'dice_rolled_this_turn', n: 6 }, 'ge', 1), exileOnLeave: true } }), m[0]!),
    ],
  ],
  // Flowering Lumberknot.
  [
    own(/^This creature can't attack or block unless it's paired with a creature with soulbond\.$/),
    (m) => [
      rule(
        {
          type: 'continuous',
          affected: SELF,
          rules: ['cant_attack', 'cant_block'],
          condition: cond('not', { cond: cond('is', { of: { ref: 'paired_with', of: SELF }, filter: { keywords: ['soulbond'] } }) }),
        },
        m[0]!,
      ),
    ],
  ],
  // Quantum Reduction.
  [own(/^You may cast this spell as though it had flash if it's cast using teamwork\.$/), (m) => [rule({ type: 'flash_if', condition: cond('paid', { cost: 'teamwork' }) }, m[0]!)]],
  // Bone Shaman.
  [
    own(/^Creatures dealt damage by this creature this turn can't be regenerated this turn\.$/),
    (m) => [rule({ type: 'continuous', affected: all(here({ ...CREATURE, damagedBySource: true })), rules: ['cant_be_regenerated'] }, m[0]!)],
  ],
  // Bill Potts.
  [
    /^Whenever you cast an instant or sorcery spell that targets only ~ or activate an ability that targets only ~, copy that spell or ability\. You may choose new targets for the copy\. This ability triggers only once each turn\.$/,
    (m) => {
      const only = { objects: { isSource: true }, only: true };
      const either = { type: 'either', of: [{ type: 'cast', who: 'you', filter: { types: ['Instant', 'Sorcery'] }, targets: only }, { type: 'activate', who: 'you', targets: only }] };
      return [triggered(m[0]!, either, [node('copy_spell', { what: { ref: 'trigger_object' }, newTargets: true })], { oncePerTurn: true })];
    },
  ],
  // Hipparion.
  [
    own(/^This creature can't block creatures with power 3 or greater unless you pay \{1\}\.$/),
    (m) => [rule({ type: 'attack_tax', cost: '{1}', blocks: true, subject: 'self', attacker: all(here({ ...CREATURE, power: { op: 'ge', n: 3 } })) }, m[0]!)],
  ],
  // Heat Wave (attacking creatures are the active player's).
  [
    /^Nonblue creatures can't block creatures you control unless their controller pays 1 life for each blocking creature they control\.$/,
    (m) => [rule({ type: 'attack_tax', blocks: true, other: { type: 'pay_life', amount: 1 }, filter: { ...CREATURE, notColors: ['U'] }, condition: cond('your_turn', { value: true }) }, m[0]!)],
  ],
  // Kylox's Voltstrider.
  [
    own(/^Whenever this Vehicle attacks, you may cast an instant or sorcery spell from among cards exiled with it\. If that spell would be put into a graveyard, put it on the bottom of its owner's library instead\.$/),
    (m) => [
      triggered(m[0]!, { type: 'attacks', subject: SELF }, [
        node('cast_among_free', { what: among({ ref: 'exiled_with' } as unknown as Ref, { types: ['Instant', 'Sorcery'] }), amount: 1, pay: 'costs', pass: { exileOnLeave: 'library_bottom' } }),
      ]),
    ],
  ],
  // Time Vault.
  [
    own(/^If you would begin your turn while this artifact is tapped, you may skip that turn instead\. If you do, untap this artifact\.$/),
    (m) => [rule({ type: 'may_skip_turn' }, m[0]!)],
  ],
  // Imprison.
  [
    own(/^Whenever a player activates an ability of enchanted creature with \{T\} in its activation cost that isn't a mana ability, you may pay \{1\}\. If you do, counter that ability\. If you don't, destroy this Aura\.$/),
    (m) => [
      triggered(m[0]!, { type: 'activate', who: 'any', subject: { ref: 'attached' }, cost: 'tap' }, [
        node('may_pay', { cost: '{1}', effects: [node('counter', { what: { ref: 'trigger_object' } })], else: [node('destroy', { what: SELF })] }),
      ]),
    ],
  ],
  [
    own(/^Whenever enchanted creature attacks or blocks, you may pay \{1\}\. If you do, tap the creature, remove it from combat, and creatures it was blocking that had become blocked by only that creature this combat become unblocked\. If you don't, destroy this Aura\.$/),
    (m) => {
      const it: Ref = { ref: 'trigger_object' };
      return [
        triggered(m[0]!, { type: 'either', of: [{ type: 'attacks', subject: { ref: 'attached' } }, { type: 'blocks', subject: { ref: 'attached' } }] }, [
          node('may_pay', { cost: '{1}', effects: [node('tap', { what: it }), node('stop_blocking', { what: it })], else: [node('destroy', { what: SELF })] }),
        ]),
      ];
    },
  ],
  // Call to Arms.
  [
    /^White creatures get \+1\/\+1 as long as the chosen color is the most common color among nontoken permanents the chosen player controls but isn't tied for most common\.$/,
    (m) => [rule({ type: 'continuous', affected: all(here({ ...CREATURE, colors: ['W'] })), power: 1, toughness: 1, condition: theirs(MOST) }, m[0]!)],
  ],
  [
    own(/^When the chosen color isn't the most common color among nontoken permanents the chosen player controls or is tied for most common, sacrifice this enchantment\.$/),
    (m) => [triggered(m[0]!, { type: 'state', condition: theirs(cond('not', { cond: MOST })) }, [node('sacrifice', { what: SELF })])],
  ],
];

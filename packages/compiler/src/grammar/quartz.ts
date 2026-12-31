import type { EffectNode, Ref } from '@mtg/schema';
import { as } from './brink.js';
import { aimed, like, PICKED, reflexive, said, stat, when } from './loose.js';
import { all, choose } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, IT, LOOKED, node, rule, SELF, triggered, whoseIs } from './rarer.js';
import { CREATED, move, YOU, type Reader } from './whole.js';

/** The most played cards that were still by hand, eighth round. */

const ref = (x: object): Ref => x as unknown as Ref;
/** What the ability put onto the battlefield, kept in mind (it is chosen, with nothing to choose from). */
const REMEMBERED: Ref = { ref: 'chosen_permanent' };
const creatureOf = (who: Ref) => ({ ...CREATURE, controlledBy: who });
const counted = (filter: object) => ({ kind: 'count', filter });
/** "Copies" of a line: the same ability under this trigger. */
const by = (trigger: object, words: string, text: string, more: object = {}) =>
  as(`When ~ dies, ${words}`, (a) => a.kind === 'triggered' && ({ trigger, ...more } as never), text);

export const QUARTZ: Reader[] = [
  // Reverse the Sands.
  [/^Redistribute any number of players' life totals\.$/, () => [node('redistribute_life', {})]],
  // Mana Web.
  [
    /^Tap all lands that player controls that could produce any type of mana that land could produce\.$/,
    () => [node('tap', { what: all(like({ types: ['Land'], controlledBy: whoseIs(IT), producesLike: IT })) })],
  ],
  // Cultural Exchange.
  [
    /^Choose any number of creatures target player controls\. Choose the same number of creatures another target player controls\. Those players exchange control of those creatures\.$/,
    (_, b) => {
      const [one, two] = [aimed(b, { what: 'player', text: 'target player' }), aimed(b, { what: 'player', distinct: true, text: 'another target player' })];
      return [
        choose(all(like(creatureOf(one))), { amount: counted(creatureOf(two)), optional: true, mark: true }),
        choose(all(like(creatureOf(two))), { amount: { kind: 'count_of', of: PICKED }, mark: true }),
        node('exchange_control', { what: [PICKED], batch: true }),
      ];
    },
  ],
  // Day of the Moon; Long List of the Ents.
  [
    /^Choose a creature card name, then goad all creatures with a name chosen for ~\.$/,
    () => [node('note_type', { choice: 'card_name' }), node('goad', { what: all(like({ ...CREATURE, noted: 'name' })) })],
  ],
  [
    /^Note a creature type that hasn't been noted for ~\. When you next cast a creature spell of that type this turn, that creature enters with an additional \+1\/\+1 counter on it\.$/,
    () => [
      node('note_type', { choice: 'creature_type' }),
      node('delayed', { on: { who: 'you', filter: { ...CREATURE, noted: 'last' } }, effects: [node('spell_enter_counters', { what: IT, counter: '+1/+1', amount: 1 })] }),
    ],
  ],
  // Aminatou's Augury.
  [
    /^Exile the top eight cards of your library\. You may put a land card from among them onto the battlefield\. Until end of turn, for each nonland card type, you may cast a spell of that type from among the exiled cards without paying its mana cost\.$/,
    (m) => {
      const those = CREATED;
      const lands = ref({ ref: 'among', of: PICKED, filter: { types: ['Land'] } });
      const pass = rule({ type: 'play_pass', zones: ['exile'], spells: { those: PICKED, notTypes: ['Land'] }, eachType: true, free: true }, m[0]!);
      return [
        node('exile_top', { amount: 8, who: YOU }),
        choose(those, { amount: 999, mark: true }),
        node('may', { effects: [choose(lands, { amount: 1, then: [move(CREATED, 'battlefield')] })] }),
        node('standing_rule', { until: 'eot', abilities: [pass] }),
      ];
    },
  ],
  // Triton Tactics.
  [
    /^Up to two target creatures each get \+0\/\+3 until end of turn\. Untap those creatures\. At this turn's next end of combat, tap each creature that was blocked by one of those creatures this turn and it doesn't untap during its controller's next untap step\.$/,
    (_, b) => {
      const those = aimed(b, { what: 'object', filter: { zone: 'battlefield', ...CREATURE }, count: 2, upTo: true, text: 'up to two target creatures' });
      const met = all(like({ ...CREATURE, gotBlockedThisTurn: true, blockedWith: { those } }));
      return [
        node('modify', { what: those, power: 0, toughness: 3, until: 'eot' }),
        node('untap', { what: those }),
        node('delayed', { step: 'end_of_combat', until: 'eot', effects: [node('tap', { what: met }), node('skip_untap', { what: met })] }),
      ];
    },
  ],
  // Plagiarize.
  [
    /^Until end of turn, if target player would draw a card, instead that player skips that draw and you draw a card\.$/,
    (m, b) => {
      const who = aimed(b, { what: 'player', text: 'target player' });
      return [node('standing_rule', { until: 'eot', who, abilities: [rule({ type: 'draw_replacement', who: 'chosen', steal: true }, m[0]!)] })];
    },
  ],
  // Touch of Moonglove.
  [
    /^Target creature you control gets \+1\/\+0 and gains deathtouch until end of turn\. Whenever a creature dealt damage by that creature dies this turn, its controller loses 2 life\.$/,
    (m, b) => {
      const it = aimed(b, { what: 'object', filter: { zone: 'battlefield', ...CREATURE, controller: 'you' }, text: 'target creature you control' });
      const dying = triggered(m[0]!, { type: 'dies', subject: all(like({ ...CREATURE, damagedBy: { those: it } })) }, [node('lose_life', { amount: 2, who: whoseIs(IT) })]);
      return [node('modify', { what: it, power: 1, toughness: 0, keywords: [{ id: 'deathtouch' }], until: 'eot' }), node('turn_trigger', { ability: dying })];
    },
  ],
  // The Dragon-Kami Reborn.
  [
    /^You gain 2 life\. Look at the top three cards of your library\. Exile one of them face down with a hatching counter on it, then put the rest on the bottom of your library in any order\.$/,
    () => [
      node('gain_life', { amount: 2, who: YOU }),
      node('look_at_top', { amount: 3, who: YOU, quiet: true }),
      choose(LOOKED, { amount: 1, then: [move(CREATED, 'exile', { faceDown: true, counters: { hatching: 1 } })] }),
      move(LOOKED, 'library', { position: 'bottom' }),
    ],
  ],
  // Yavimaya Bloomsage // Channel.
  [
    /^Until end of turn, any time you could activate a mana ability, you may pay 1 life\. If you do, add \{C\}\.$/,
    (m) => {
      const pays = { kind: 'activated', text: m[0]!, cost: { other: [{ type: 'pay_life', amount: 1 }] }, effects: [node('add_mana', { options: [['C']] })], mana: true, zone: 'command' };
      return [node('standing_rule', { until: 'eot', abilities: [pays] })];
    },
  ],
  // Taunt.
  [
    /^During target player's next turn, creatures that player controls attack you if able\.$/,
    (m, b) => {
      const who = aimed(b, { what: 'player', text: 'target player' });
      const at = rule({ type: 'continuous', affected: all({ ...CREATURE, controller: 'active' }), combat: { attacking: YOU } }, m[0]!);
      return [node('delayed', { step: 'upkeep', whose: who, effects: [node('standing_rule', { until: 'eot', abilities: [at] })] })];
    },
  ],
  // Siren's Call.
  [
    /^Creatures the active player controls attack this turn if able\.$/,
    (m) => {
      // (CR 611.2c: also those that come under their control later.)
      const all_ = rule({ type: 'continuous', affected: all({ ...CREATURE, controller: 'active' }), rules: ['attacks_each_combat'] }, m[0]!);
      return [node('standing_rule', { until: 'eot', abilities: [all_] })];
    },
  ],
  [
    /^At the beginning of the next end step, destroy all non-Wall creatures that player controls that didn't attack this turn\. Ignore this effect for each creature the player didn't control continuously since the beginning of the turn\.$/,
    () => {
      const those = all(like({ ...creatureOf({ ref: 'turn_player' } as unknown as Ref), notSubtypes: ['Wall'], heldSinceTurnBegan: true, except: { attackedThisTurn: true } }));
      return [node('delayed', { step: 'end', effects: [node('destroy', { what: those })] })];
    },
  ],
  // Master Warcraft.
  [/^You choose which creatures attack this turn\.$/, () => [node('player_effect', { who: YOU, rule: 'chooses_attackers', until: 'eot' })]],
  // Gather Specimens.
  [
    /^If a creature would enter the battlefield under an opponent's control this turn, it enters under your control instead\.$/,
    () => [node('player_effect', { who: YOU, rule: 'takes_creatures', until: 'eot' })],
  ],
  // Avatar Aang.
  [
    /^Draw a card\. Then if you've done all four this turn, transform ~\.$/,
    (_, b) => {
      const [one, turn] = [said('Draw a card.', b), said('Transform ~.', b)];
      return one && turn && [...one, when(amountIs({ kind: 'bends_this_turn' }, 'ge', 4), turn)];
    },
  ],
];

export const QUARTZ_LINES: OtherWords[] = [
  // Wolverine, Fierce Fighter.
  [
    /^If damage would be dealt to ~, instead that damage is dealt, but all other damage already dealt to (?:him|her|it) is healed\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, rules: ['heals_as_damaged'] }, m[0]!)],
  ],
  // Spirit of Resilience.
  [
    /^(Whenever one or more cards leave your graveyard, put a \+1\/\+1 counter on ~), then you may have ~ become a copy of an artifact or creature card from among those cards until end of turn\.$/,
    (m) => {
      const from = ref({ ref: 'among', of: CREATED, filter: { types: ['Artifact', 'Creature'] } });
      const copy = node('may', { effects: [choose(from, { amount: 1, then: [node('become_copy', { what: SELF, of: CREATED, until: 'eot' })] })] });
      return [as(`${m[1]}.`, (a) => a.kind === 'triggered' && { trigger: { ...a.trigger, batch: true } as never, effects: [...a.effects, copy] }, m[0]!)];
    },
  ],
  // Codie, Ravenous Codex.
  [
    /^Whenever you cast a prepared spell, copy it\. You may choose new targets for the copy\.$/,
    (m) => [as('Whenever you cast a colorless spell, copy it. You may choose new targets for the copy.', () => ({ trigger: { type: 'cast', who: 'you', filter: { preparedSpell: true } } }) as never, m[0]!)],
  ],
  // Guile.
  [
    /^If a spell or ability you control would counter a spell, instead exile that spell and you may play that card without paying its mana cost\.$/,
    (m) => [rule({ type: 'player_rule', who: 'you', rule: 'exiles_countered' }, m[0]!)],
  ],
  // Three Dog, Galaxy News DJ.
  [
    /^Whenever you attack, you may pay \{2\} and sacrifice an Aura attached to ~\. When you sacrifice an Aura this way, for each other attacking creature you control, create a token that's a copy of that Aura attached to that creature\.$/,
    (m) => {
      const other = all(like({ ...CREATURE, controller: 'you', combat: 'attacking', other: true }));
      const copies = node('for_each', { objects: other, effects: [node('create_token', { amount: 1, who: YOU, copyOf: ref({ ref: 'sacrificed' }), attachTo: ref({ ref: 'affected' }) })] });
      const pay = node('may_pay', { cost: '{2}', with: [node('sacrifice_choice', { who: YOU, filter: { subtypes: ['Aura'], attachedToRef: SELF }, amount: 1 })], effects: [reflexive(m[0]!, [copies])] });
      return [triggered(m[0]!, { type: 'you_attack', min: 1 }, [pay])];
    },
  ],
  // Mana Web.
  [
    /^Whenever a land an opponent controls is tapped for mana, (tap all lands .+)$/,
    (m) => [by({ type: 'tapped_for_mana', subject: all({ types: ['Land'], controller: 'opponent' }) }, m[1]!, m[0]!)],
  ],
  // Diabolic Servitude; Havengul Mystery.
  [
    /^When the creature put onto the battlefield with ~ dies, (exile it and return ~ to its owner's hand)\.$/,
    (m) => [by({ type: 'dies', subject: REMEMBERED }, `${m[1]}.`, m[0]!)],
  ],
  [/^When ~ leaves the battlefield, exile the creature put onto the battlefield with ~\.$/, (m) => [triggered(m[0]!, { type: 'leaves', subject: SELF }, [move(REMEMBERED, 'exile')])]],
  [/^When the creature put onto the battlefield with ~ leaves the battlefield, transform ~\.$/, (m) => [triggered(m[0]!, { type: 'leaves', subject: REMEMBERED }, [node('transform', { what: SELF })])]],
  // Aradesh, the Founder.
  [
    /^Whenever a creature you control attacks, if it enlisted a creature this combat, the creature that attacked gains double strike until end of turn\. If that creature's power is 4 or greater, draw a card\.$/,
    (m) => {
      const strong = when(amountIs(stat(IT, 'power'), 'ge', 4), [node('draw', { amount: 1, who: YOU })]);
      const more = { condition: cond('is', { of: IT, filter: { enlisted: true } }) };
      return [triggered(m[0]!, { type: 'attacks', subject: all({ ...CREATURE, controller: 'you' }) }, [node('modify', { what: IT, keywords: [{ id: 'double_strike' }], until: 'eot' }), strong], more)];
    },
  ],
  // Ashiok, Wicked Manipulator.
  [
    /^If you would pay life while your library has at least that many cards in it, exile that many cards from the top of your library instead\.$/,
    (m) => [rule({ type: 'player_rule', who: 'you', rule: 'pays_life_with_library' }, m[0]!)],
  ],
  // Dominion Saboteur.
  [
    /^You may have ~ enter as a copy of any artifact or creature on the battlefield, except it isn't legendary\. If you do, it enters with additional counters on it equal to the same number and kinds of counters the copied permanent has on it\.$/,
    (m) => [rule({ type: 'as_enters', choice: 'copy', filter: { types: ['Artifact', 'Creature'] }, copyExcept: { nonlegendary: true, entersWith: [{ counter: 'those' }] } }, m[0]!)],
  ],
  // Cryptic Spires.
  [/^As you create your deck, circle two of the colors below\.$/, (m) => [rule({ type: 'circled_colors' }, m[0]!)]],
  [
    /^\{T\}: Add one mana of either of the circled colors\.$/,
    (m) => [as('{T}: Add {C}.', (a) => a.kind === 'activated' && { effects: [node('add_mana', { options: [] })] }, m[0]!)],
  ],
  // Zabaz, the Glimmerwasp.
  [
    /^If a modular triggered ability would put one or more \+1\/\+1 counters on a creature you control, that many plus one \+1\/\+1 counters are put on it instead\.$/,
    (m) => [as('If one or more +1/+1 counters would be put on a creature you control, that many plus one +1/+1 counters are put on it instead.', (a) => a.kind === 'static' && { effect: { ...(a.effect as object), cause: 'modular' } as never }, m[0]!)],
  ],
  // Storage Matrix.
  [
    /^As long as ~ is untapped, each player chooses artifact, creature, or land during their untap step\. That player can untap only permanents of the chosen type this step\.$/,
    (m) => [rule({ type: 'player_rule', who: 'each', rule: 'untaps_one_type', condition: cond('is', { of: SELF, filter: { tapped: false } }) }, m[0]!)],
  ],
  // Titania's Song.
  [
    /^Each noncreature artifact loses all abilities and becomes an artifact creature with power and toughness each equal to its mana value\. If ~ leaves the battlefield, this effect continues until end of turn\.$/,
    (m) => [
      as('Each noncreature artifact is an artifact creature with power and toughness each equal to its mana value.', (a) => a.kind === 'static' && { effect: { ...(a.effect as object), loseAbilities: true, until: 'eot' } as never }, m[0]!),
    ],
  ],
  // Selenia, the Cursed Heart.
  [
    /^(When ~ dies), create a legendary black Aura Curse enchantment token named Selenia's Curse attached to target opponent\. The token has enchant player and QUOTED_\d+\.?$/,
    (m) => {
      const text = 'If enchanted player would lose life, they lose twice that much life instead.';
      const token = {
        name: "Selenia's Curse", supertypes: ['Legendary'], types: ['Enchantment'], subtypes: ['Aura', 'Curse'], colors: ['B'], keywords: [{ id: 'enchant', text: 'player', player: 'any' }],
        abilities: [rule({ type: 'replace_quantity', event: 'lose_life', who: 'enchanted', op: 'double' }, text)],
        manaCost: '', typeLine: 'Token Legendary Enchantment — Aura Curse', oracle: `Enchant player\n${text}`,
      };
      const make = node('create_token', { amount: 1, token, who: YOU, attachTo: { ref: 'target', index: 0 } });
      return [as(`${m[1]}, target opponent loses 1 life.`, (a) => a.kind === 'triggered' && { effects: [make] }, m[0]!)];
    },
  ],
  // Bomb Squad.
  [
    /^Whenever a creature has four or more fuse counters on it, remove all fuse counters from it and destroy it\. That creature deals 4 damage to its controller\.$/,
    (m) => {
      const fused = all(like({ ...CREATURE, counter: { counter: 'fuse', min: 4 } }));
      const fire = [node('remove_counters', { what: IT, counter: 'fuse', amount: 'all' }), node('destroy', { what: IT }), node('deal_damage', { from: IT, amount: 4, to: whoseIs(IT) })];
      return [triggered(m[0]!, { type: 'state', each: fused }, fire)];
    },
  ],
  // Valleymaker.
  [
    /^(\{T\}, Sacrifice a Forest): Choose a player\. That player adds (\{G\}\{G\}\{G\})\.$/,
    (m) => [as(`${m[1]}: Add ${m[2]}.`, (a) => a.kind === 'activated' && { effects: a.effects!.map((e) => ({ ...(e as object), anyPlayer: true })) as never }, m[0]!)],
  ],
  // Kira Nerys, Firebrand.
  [
    /^If a creature you control would enter while you control an attacking creature, instead it enters tapped and attacking\.$/,
    (m) => {
      const at = cond('count', { who: 'you', filter: { ...CREATURE, combat: 'attacking' }, min: 1 });
      return [rule({ type: 'enter_tapped_others', filter: { ...CREATURE, controller: 'you' }, attacking: true, condition: at }, m[0]!)];
    },
  ],
  // Blue, Loyal Raptor.
  [
    /^For each kind of counter on ~, each other Dinosaur you control enters with a counter of that kind on it\.$/,
    (m) => [rule({ type: 'enter_counters_others', filter: { subtypes: ['Dinosaur'], controller: 'you', other: true }, counter: 'those', amount: 1 }, m[0]!)],
  ],
  // Soulflayer.
  [
    /^If a creature card with flying was exiled with ~'s delve ability, ~ has flying\. The same is true for (.+)\.$/,
    (m) => {
      const words = m[1]!.split(/, and |, | and /).map((w) => w.replace(/ /g, '_'));
      return [rule({ type: 'continuous', affected: SELF, abilitiesOf: ref({ ref: 'among', of: ref({ ref: 'exiled_with' }), filter: CREATURE }), only: ['flying', ...words] }, m[0]!)];
    },
  ],
  // Awesome Presence.
  [
    /^Enchanted creature can't be blocked unless defending player pays \{3\} for each creature they control that's blocking it\.$/,
    (m) => [rule({ type: 'attack_tax', cost: '{3}', blocks: true, attacker: { ref: 'attached' } }, m[0]!)],
  ],
  // The Fourteenth Doctor.
  [
    /^You may have ~ enter as a copy of a Doctor card in your graveyard that was put there from your library this turn\. If you do, it gains haste until end of turn\.$/,
    (m) => {
      const filter = { zone: 'graveyard', owner: 'you', subtypes: ['Doctor'], putThereThisTurn: 'library' };
      return [rule({ type: 'as_enters', choice: 'copy', filter, copyExcept: { entersWith: [{ keywords: [{ id: 'haste' }] }] } }, m[0]!)];
    },
  ],
  // Mindstorm Crown.
  [
    /^At the beginning of your upkeep, draw a card if you had no cards in hand at the beginning of this turn\. If you had a card in hand, ~ deals 1 damage to you\.$/,
    (m) => {
      const none = amountIs({ kind: 'hand_as_turn_began' }, 'eq', 0);
      return [triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'you' }, [when(none, [node('draw', { amount: 1, who: YOU })], [node('deal_damage', { amount: 1, to: YOU })])])];
    },
  ],
  // Voodoo Doll; Bargaining Table.
  [
    /^\{X\}\{X\}, \{T\}: ~ deals damage equal to the number of pin counters on it to any target\. X is the number of pin counters on ~\.$/,
    (m) => {
      const per = { kind: 'counters', of: SELF, counter: 'pin' };
      return [as('{0}, {T}: ~ deals damage equal to the number of pin counters on it to any target.', (a) => a.kind === 'activated' && { costReduction: { amount: 2, per, more: true } }, m[0]!)];
    },
  ],
  [
    /^\{X\}, \{T\}: Draw a card\. X is the number of cards in an opponent's hand\.$/,
    (m) => [as('{0}, {T}: Draw a card.', (a) => a.kind === 'activated' && { costReduction: { amount: 1, per: { kind: 'cards', zone: 'hand', who: 'opponents', least: true }, more: true } }, m[0]!)],
  ],
  // Master Warcraft; Siren's Call.
  [/^Cast (?:this spell|~) only before attackers are declared\.$/, (m) => [rule({ type: 'cast_restriction', during: 'before_attackers' }, m[0]!)]],
  [/^Cast (?:this spell|~) only during an opponent's turn, before attackers are declared\.$/, (m) => [rule({ type: 'cast_restriction', whose: 'opponent', during: 'before_attackers' }, m[0]!)]],
  // Avatar Aang // Aang, Master of Elements.
  [
    /^Whenever you waterbend, earthbend, firebend, or airbend, (draw a card\. Then .+)$/,
    (m) => [by({ type: 'did', what: 'bent', who: 'you' }, m[1]!, m[0]!)],
  ],
  [
    /^Spells you cast cost \{W\}\{U\}\{B\}\{R\}\{G\} less to cast\.$/,
    (m) => [rule({ type: 'cost_modifier', who: 'you', change: 'less', amount: 1, colors: ['W', 'U', 'B', 'R', 'G'] }, m[0]!)],
  ],
  [
    /^At the beginning of each upkeep, you may transform ~\. If you do, you gain 4 life, draw four cards, put four \+1\/\+1 counters on (?:him|~), and (?:he|~) deals 4 damage to each opponent\.$/,
    (m) => {
      const then = [
        node('gain_life', { amount: 4, who: YOU }),
        node('draw', { amount: 4, who: YOU }),
        node('add_counters', { what: SELF, counter: '+1/+1', amount: 4 }),
        node('deal_damage', { amount: 4, to: { ref: 'players', who: 'opponents' } }),
      ];
      return [triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'each' }, [node('may', { effects: [node('transform', { what: SELF }), ...then] })])];
    },
  ],
];

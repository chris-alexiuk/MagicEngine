import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import { as } from './brink.js';
import { aimed, like, PICKED, said, when } from './loose.js';
import { all, choose, each } from './odd.js';
import { Binder } from './binder.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, node, rule, SELF, triggered } from './rarer.js';
import { CREATED, move, YOU, type Reader } from './whole.js';

/** The most played cards that were still by hand, eleventh round; and the cards that make other cards by name. */

const ref = (x: object): Ref => x as unknown as Ref;
const AIMED: Ref = { ref: 'target', index: 0 };
const HOST: Ref = { ref: 'attached' };
const EXILED: Ref = ref({ ref: 'exiled_with' });
const KNOWN: Ref = ref({ ref: 'chosen_permanent' });
const TOP: Ref = ref({ ref: 'library_top' });
const YOURS = { ...CREATURE, controller: 'you' };
const SPELLS = { types: ['Instant', 'Sorcery'] };
const activated = (text: string, cost: object, effects: EffectNode[], more: object = {}) => ({ kind: 'activated', text, cost, effects, ...more }) as unknown as AbilityNode;
/** The same line with more to it than the common words say. */
const more = (line: string, change: (a: AbilityNode & Record<string, unknown>) => object | false, text: string) => as(line, change as never, text);
const POWER_NINE = ['Ancestral Recall', 'Black Lotus', 'Mox Emerald', 'Mox Jet', 'Mox Pearl', 'Mox Ruby', 'Mox Sapphire', 'Time Walk', 'Timetwister'];
const PLACES: Record<string, string> = { 'onto the battlefield': 'battlefield', 'into your hand': 'hand', 'into your library': 'library' };

/** Metamorphic Alteration: what it's on is a copy of what was chosen, as that was then. */
const COPIES = (): EffectNode => node('become_copy', { what: HOST, of: KNOWN, whileAttached: SELF });

/** "conjure four cards named Lightning Bolt into your library": what they are is put in with the card (`linkNamed`). */
const conjure = (words: string, extra: object = {}): EffectNode | null => {
  const m = /^conjure (?:(a card|four cards) named (.+?)|(the Power Nine))( at random)? (onto the battlefield|into your hand|into your library)( and reveal it)?$/i.exec(words);
  if (!m) return null;
  const named = m[3] ? POWER_NINE : m[4] ? m[2]!.split(/, or |, /) : [m[2]!];
  return node('conjure', { named, ...(m[1] === 'four cards' ? { amount: 4 } : {}), ...(m[4] ? { random: true } : {}), ...(m[6] ? { reveal: true } : {}), to: PLACES[m[5]!], ...extra });
};

export const JASPER: Reader[] = [
  [/^(Conjure .+?)(, then shuffle)?\.$/i, (m) => { const it = conjure(m[1]!); return it && [it, ...(m[2] ? [node('shuffle', { who: YOU })] : [])]; }],
  // Sanguine Brushstroke.
  [/^(Create .+?) and (conjure .+?)\.$/i, (m, b) => { const first = said(`${m[1]}.`, b); const it = conjure(m[2]!); return first && it && [...first, it]; }],
  // Sigardian Evangel.
  [
    /^(Conjure .+? into your hand)\. Discard that card at the beginning of the next end step\.$/i,
    (m) => { const it = conjure(m[1]!); return it && [it, node('delayed', { step: 'end', effects: [node('discard', { what: CREATED })] })]; },
  ],
  // Perforator Crocodile.
  [
    /^For each creature your opponents control, (conjure .+?) attached to that creature\.$/i,
    (m) => { const it = conjure(m[1]!, { attachTo: all(like({ ...CREATURE, controller: 'opponent' })) }); return it && [it]; },
  ],
  // Juxtapose.
  [
    /^You and target player exchange control of the creature you each control with the greatest mana value\. Then exchange control of artifacts the same way\. If two or more permanents a player controls are tied for greatest, their controller chooses one of them\.$/,
    (_, b) => {
      const who = aimed(b, { what: 'player', text: 'target player' });
      const swap = (type: string): EffectNode[] => [
        ...[YOU, who].map((p) => choose(all(like({ types: [type], controlledBy: p, greatestManaValueTheirs: type })), { amount: 1, chooser: p, mark: true })),
        node('exchange_control', { what: PICKED, batch: true }),
      ];
      return [...swap('Creature'), ...swap('Artifact')];
    },
  ],
  // Storyweave.
  [
    /^(Put two lore counters on target Saga you control\.) The next time one or more enchantment creatures you control enter this turn, each enters with two additional \+1\/\+1 counters on it\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      const next = rule({ type: 'enter_counters_others', filter: { types: ['Enchantment', 'Creature'], allTypes: ['Enchantment', 'Creature'], controller: 'you' }, counter: '+1/+1', amount: 2, doOnce: true }, m[0]!);
      return first && [...first, node('standing_rule', { until: 'eot', text: m[0]!, abilities: [next] })];
    },
  ],
  // Liquid Fire.
  [
    /^~ deals X damage to target creature and 5 minus X damage to that creature's controller, where X is the chosen number\.$/,
    (_, b) => {
      const it = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      const x = { kind: 'chosen_number' };
      return [
        node('deal_damage', { amount: x, to: it }),
        node('deal_damage', { amount: { kind: 'sum', parts: [{ ...x, times: -1 }], plus: 5 }, to: ref({ ref: 'controller_of', of: it }) }),
      ];
    },
  ],
];

export const JASPER_LINES: OtherWords[] = [
  // Garth One-Eye.
  [
    /^\{T\}: Choose a card name that hasn't been chosen from among (.+?), and (.+?)\. Create a copy of the card with the chosen name\. You may cast the copy\.$/,
    (m) => [activated(m[0]!, { tap: true }, [node('copy_named', { named: [...m[1]!.split(', '), m[2]!] })])],
  ],
  // The Collectors.
  [/^(When .+\.) This ability triggers only once\.$/, (m) => [more(m[1]!, (a) => a.kind === 'triggered' && !a.manual && { oncePerGame: true }, m[0]!)]],
  // Overcooked.
  [
    /^(At the beginning of your end step, create a Food token\.) If two or more nonland permanents entered the battlefield under your control this turn, instead (conjure .+)\.$/,
    (m) => {
      const it = conjure(m[2]!);
      const many = amountIs({ kind: 'entered_this_turn', filter: { notTypes: ['Land'], controller: 'you' } }, 'ge', 2);
      return it && [more(m[1]!, (a) => a.kind === 'triggered' && { effects: [when(many, [it], a.effects as EffectNode[])] }, m[0]!)];
    },
  ],
  // The Fallen.
  [
    /^At the beginning of your upkeep, ~ deals 1 damage to each opponent and planeswalker it has dealt damage to this game\.$/,
    (m) => {
      const hurt = { hurtThisGame: true };
      const to = [each('opponents', hurt), all(like({ types: ['Planeswalker'], ...hurt }))];
      return [triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'you' }, to.map((who) => node('deal_damage', { amount: 1, to: who })))];
    },
  ],
  // Bell Borca, Spectral Sergeant.
  [/^Note the mana value of each card as it's put into exile\.$/, (m) => [rule({ type: 'notes_exiled' }, m[0]!)]],
  [
    /^~'s power is equal to the greatest number noted for (?:it|her|him) this turn\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, setLayer: '7a', setPower: { kind: 'noted_this_turn' } }, m[0]!)],
  ],
  // Damping Engine (CR 116.2d).
  [
    /^A player who controls more permanents than each other player can't play lands or cast artifact, creature, or enchantment spells\. That player may sacrifice a permanent of their choice for that player to ignore this effect until end of turn\.$/,
    (m) => {
      const who = 'most_permanents';
      const may = cond('and', { all: [cond(who), cond('not', { cond: cond('ignored', { who: YOU }) })] });
      return [
        rule({ type: 'cast_prohibition', who, filter: { types: ['Artifact', 'Creature', 'Enchantment'] } }, m[0]!),
        rule({ type: 'player_rule', who, rule: 'cant_play_lands' }, m[0]!),
        activated(
          'A player who controls more permanents than each other player may sacrifice a permanent to ignore this effect until end of turn.',
          { other: [{ type: 'sacrifice', filter: {}, amount: 1 }] },
          [node('ignore_this')],
          { special: true, anyPlayer: true, activateIf: may },
        ),
      ];
    },
  ],
  // Unpredictable Cyclone.
  [
    /^If a cycling ability of another nonland card would cause you to draw a card, instead exile cards from the top of your library until you exile a card that shares a card type with the cycled card\. You may cast that card without paying its mana cost\. Then put the exiled cards that weren't cast this way on the bottom of your library in a random order\.$/,
    (m) => {
      const until = node('reveal_until', { filter: { sharesCardTypeWith: IT }, exile: true, to: 'cast', rest: 'bottom_random' });
      return [rule({ type: 'does_instead', action: 'cycling_draw', who: 'you', filter: { notTypes: ['Land'], other: true }, effects: [until] }, m[0]!)];
    },
  ],
  // Shape of the Wiitigo; Wiitigo.
  [
    /^At the beginning of your upkeep, put a \+1\/\+1 counter on (enchanted creature|~) if it (attacked or blocked|has blocked or been blocked) since your last upkeep\. Otherwise, remove a \+1\/\+1 counter from it\.$/,
    (m) => {
      const it = m[1] === '~' ? SELF : HOST;
      const fought = cond('is', { of: it, filter: { foughtSinceUpkeep: m[2] === 'attacked or blocked' ? ['attacked', 'blocked'] : ['blocked', 'was_blocked'] } });
      const one = (type: string) => node(type, { what: it, counter: '+1/+1', amount: 1 });
      return [triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'you' }, [when(fought, [one('add_counters')], [one('remove_counters')])])];
    },
  ],
  // Vodalian War Machine.
  [
    /^When ~ dies, destroy all Merfolk tapped this turn to pay for its abilities\.$/,
    (m) => [triggered(m[0]!, { type: 'dies', subject: SELF }, [node('destroy', { what: all(like({ subtypes: ['Merfolk'], tappedToPayFor: true })) })])],
  ],
  // Liquid Fire.
  [
    /^As an additional cost to cast ~, choose a number between 0 and 5\.$/,
    (m) => [rule({ type: 'as_cast', choice: 'number', options: ['0', '1', '2', '3', '4', '5'] }, m[0]!)],
  ],
  // Mirror-Shield Hoplite (CR 702.165a).
  [
    /^Whenever a creature you control becomes the target of a backup ability, copy that ability\. You may choose new targets for the copy\. This ability triggers only once each turn\.$/,
    (m) => [triggered(m[0]!, { type: 'becomes_target', subject: all(like(YOURS)), targetedBy: 'backup' }, [node('copy_spell', { what: IT, newTargets: true })], { oncePerTurn: true })],
  ],
  // Heart of Bogardan (CR 702.24a).
  [
    /^When a player doesn't pay ~'s cumulative upkeep, ~ deals X damage to target player or planeswalker and each creature that player or that planeswalker's controller controls, where X is twice the number of age counters on ~ minus 2\.$/,
    (m) => {
      const amount = { kind: 'sum', parts: [{ kind: 'counters', of: SELF, counter: 'age', times: 2 }], plus: -2 };
      const line = "When ~ dies, it deals 4 damage to target player or planeswalker and each creature that player or that planeswalker's controller controls.";
      return [more(line, (a) => a.kind === 'triggered' && { trigger: { type: 'did', what: 'unpaid_upkeep', subject: SELF }, effects: (a.effects as EffectNode[]).map((e) => ({ ...e, amount })) }, m[0]!)];
    },
  ],
  // Security Rhox (CR 106.6).
  [
    /^(You may pay (?:\{\w+\})+ rather than pay ~'s mana cost)\. Spend only mana produced by Treasures to cast it this way\.$/,
    (m) => [as(`${m[1]}.`, () => ({}) as never, m[0]!), rule({ type: 'spend_only', from: { subtypes: ['Treasure'] }, castAs: true }, m[0]!)],
  ],
  // Quarum Trench Gnomes.
  [
    /^\{T\}: If target Plains is tapped for mana, it produces colorless mana instead of white mana\.$/,
    (m) => {
      const makes = rule({ type: 'lands_make', mana: 'C', color: 'W', filter: { those: AIMED } }, m[0]!);
      const targets = [{ what: 'object', filter: { zone: 'battlefield', subtypes: ['Plains'] }, text: 'target Plains' }];
      return [activated(m[0]!, { tap: true }, [node('standing_rule', { until: 'game', text: m[0]!, abilities: [makes] })], { targets })];
    },
  ],
  // Temporal Aperture.
  [
    /^(\{5\}), \{T\}: Shuffle your library, then reveal the top card\. Until end of turn, for as long as that card remains on top of your library, play with the top card of your library revealed and you may play that card without paying its mana cost\.$/,
    (m) => {
      const there = cond('is', { of: TOP, filter: { zone: 'library', those: TOP } });
      const shown = rule({ type: 'player_rule', who: 'you', rule: 'top_revealed', condition: there }, m[0]!);
      return [
        activated(m[0]!, { mana: m[1], tap: true }, [
          node('shuffle', { who: YOU }),
          node('reveal_top_card'),
          node('grant_play', { what: TOP, mode: 'play', free: true, until: 'on_top' }),
          node('standing_rule', { until: 'eot', text: m[0]!, abilities: [shown] }),
        ]),
      ];
    },
  ],
  // Bösium Strip (CR 404.2).
  [
    /^(\{3\}), \{T\}: Until end of turn, you may cast instant and sorcery spells from the top of your graveyard\. If a spell cast this way would be put into a graveyard, exile it instead\.$/,
    (m) => {
      const may = rule({ type: 'play_pass', zones: ['graveyard'], own: true, spells: { ...SPELLS, onTop: true }, exileOnLeave: true }, m[0]!);
      return [activated(m[0]!, { mana: m[1], tap: true }, [node('standing_rule', { until: 'eot', text: m[0]!, abilities: [may] })])];
    },
  ],
  // Metamorphic Alteration (CR 707.2c).
  [
    /^As ~ enters, choose a creature\.$/,
    (m) => [rule({ type: 'as_enters', choice: 'do', effects: [node('choose_object', { filter: CREATURE, scope: 'source' }), COPIES()] }, m[0]!)],
  ],
  // (And of whatever it is moved to.)
  [/^Enchanted creature is a copy of the chosen creature\.$/, (m) => [rule({ type: 'as_attached', effects: [COPIES()] }, m[0]!)]],
  // Dinosaur Headdress.
  [
    /^As ~ becomes attached to a creature, choose an exiled creature card used to craft ~\.$/,
    (m) => [rule({ type: 'as_attached', effects: [node('choose_object', { filter: CREATURE, among: EXILED, scope: 'source' })] }, m[0]!)],
  ],
  [/^Equipped creature is a copy of the last chosen card\.$/, (m) => [rule({ type: 'as_attached', effects: [COPIES()] }, m[0]!)]],
  // Case of the Lost Witness.
  [
    /^(You may look at the top card of your library any time) and (you may play lands and cast spells from the top of your library\.)$/,
    (m) => [`${m[1]}.`, `Y${m[2]!.slice(1)}`],
  ],
  // Sapphire Collector.
  [
    /^When you cast your second noncreature spell in a turn, (.+) This ability triggers only once\.$/,
    (m) => [as(`Whenever you cast your second noncreature spell each turn, ${m[1]}`, (a) => a.kind === 'triggered' && !a.manual && ({ oncePerGame: true } as never), m[0]!)],
  ],
  // Musician.
  [
    /^\{T\}: Put a music counter on target creature\. If it doesn't have (QUOTED_\d+),? it gains that ability\.$/,
    (m, _name, env) => {
      const given = said(`Target creature gains ${m[1]}.`, new Binder(env as never))?.[0] as unknown as { keywords?: { text?: string }[] } | undefined;
      const text = given?.keywords?.[0]?.text;
      if (!given || !text) return null;
      const lacks = cond('not', { cond: cond('is', { of: AIMED, filter: { abilityText: text } }) });
      const targets = [{ what: 'object', filter: { zone: 'battlefield', ...CREATURE }, text: 'target creature' }];
      const effects = [node('add_counters', { what: AIMED, counter: 'music', amount: 1 }), when(lacks, [{ ...given, what: AIMED, until: 'game' } as unknown as EffectNode])];
      return [activated(m[0]!, { tap: true }, effects, { targets })];
    },
  ],
  // Illusionary Terrain.
  [/^As ~ enters, choose two basic land types\.$/, (m) => [rule({ type: 'as_enters', choice: 'land_type', amount: 2 }, m[0]!)]],
  [
    /^Basic lands of the first chosen type are the second chosen type\.$/,
    (m) => [rule({ type: 'continuous', affected: all(like({ types: ['Land'], supertypes: ['Basic'], chosenType: true })), landTypes: ['chosen_word'] }, m[0]!)],
  ],
  // Raiding Party.
  [
    /^Sacrifice an Orc: Each player may tap any number of untapped white creatures they control\. For each creature tapped this way, that player chooses up to two Plains\. Then destroy all Plains that weren't chosen this way by any player\.$/,
    (m) => {
      const spare = choose(all(like({ subtypes: ['Plains'] })), { amount: { kind: 'count_of', of: CREATED, times: 2 }, optional: true, chooser: EACH, mark: true });
      const tap = choose(all(like({ ...CREATURE, colors: ['W'], tapped: false, controlledBy: EACH })), { amount: 999, optional: true, chooser: EACH, then: [node('tap', { what: CREATED }), spare] });
      const effects = [node('for_each', { players: each('each'), effects: [tap] }), node('destroy', { what: all(like({ subtypes: ['Plains'], notPicked: true })) })];
      return [activated(m[0]!, { other: [{ type: 'sacrifice', filter: { subtypes: ['Orc'] }, amount: 1 }] }, effects)];
    },
  ],
  // Johan.
  [
    /^At the beginning of combat on your turn, you may have ~ gain QUOTED_\d+ until end of combat\. If you do, attacking doesn't cause creatures you control to tap this combat if ~ is untapped\.$/,
    (m) => {
      const untapped = amountIs({ kind: 'count', filter: { those: SELF, tapped: false } }, 'ge', 1);
      const stands = rule({ type: 'continuous', affected: all(like(YOURS)), rules: ['attacks_untapped'], condition: untapped }, m[0]!);
      const effects = [node('modify', { what: SELF, rules: ['cant_attack'], until: 'eoc' })];
      const then = [node('standing_rule', { until: 'eoc', text: m[0]!, abilities: [stands] })];
      return [triggered(m[0]!, { type: 'phase', step: 'beginning_of_combat', whose: 'you' }, [node('may_do', { effects, then })])];
    },
  ],
  // Rock Hydra (CR 615.1).
  [
    /^For each 1 damage that would be dealt to ~, if it has a \+1\/\+1 counter on it, remove a \+1\/\+1 counter from it and prevent that 1 damage\.$/,
    (m) => {
      const amount = { kind: 'counters', of: SELF, counter: '+1/+1' };
      return [rule({ type: 'prevent_damage', damage: { objects: { isSource: true } }, amount, then: [node('remove_counters', { what: SELF, counter: '+1/+1', amount: { kind: 'event' } })] }, m[0]!)];
    },
  ],
  // Tetravus.
  [/^~ can't be enchanted\.$/, (m) => [rule({ type: 'continuous', affected: SELF, rules: ['cant_be_enchanted'] }, m[0]!)]],
  [
    /^(At the beginning of your upkeep, you may remove any number of \+1\/\+1 counters from ~\. If you do, create that many 1\/1 colorless Tetravite artifact creature tokens)\. They each have flying and (QUOTED_\d+)\.?$/,
    (m) => [as(`${m[1]} with flying and ${m[2]}.`, () => ({}) as never, m[0]!)],
  ],
  [
    /^At the beginning of your upkeep, you may exile any number of tokens created with ~\. If you do, put that many \+1\/\+1 counters on ~\.$/,
    (m) => {
      const then = [node('add_counters', { what: SELF, counter: '+1/+1', amount: { kind: 'count_of', of: CREATED } }), move(CREATED, 'exile')];
      return [triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'you' }, [choose(all(like({ token: true, createdWithSource: true })), { amount: 999, optional: true, then })])];
    },
  ],
  // Wall of Shadows.
  [
    /^~ can't be the target of spells that can target only Walls or of abilities that can target only Walls\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, keywords: [{ id: 'untargetable', only: 'Wall' }] }, m[0]!)],
  ],
  // Melira, the Living Cure.
  [
    /^If you would get one or more poison counters, instead you get one poison counter and you can't get additional poison counters this turn\.$/,
    (m) => [rule({ type: 'player_rule', who: 'you', rule: 'one_poison' }, m[0]!)],
  ],
  [
    /^Exile ~: Choose another target creature or artifact\. When it's put into a graveyard this turn, return that card to the battlefield under its owner's control\.$/,
    (m) => {
      const text = "When it's put into a graveyard this turn, return that card to the battlefield under its owner's control.";
      const dies = triggered(text, { type: 'dies', subject: AIMED }, [move(IT, 'battlefield')]);
      const targets = [{ what: 'object', filter: { zone: 'battlefield', types: ['Creature', 'Artifact'], other: true }, text: 'another target creature or artifact' }];
      return [activated(m[0]!, { other: [{ type: 'exile_self_battlefield' }] }, [node('turn_trigger', { ability: dies, once: true, until: 'eot' })], { targets })];
    },
  ],
];

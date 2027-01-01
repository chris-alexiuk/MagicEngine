import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import { as } from './brink.js';
import { like, PICKED, when } from './loose.js';
import { all, choose } from './odd.js';
import type { BlockWords } from './modes.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, IT, LOOKED, MOVED, mv, node, rule, SELF, triggered, whoseIs } from './rarer.js';
import { CHOSEN, CREATED, move, YOU, type Reader } from './whole.js';

/** The most played cards that were still by hand, twelfth round. */

const ref = (x: object): Ref => x as unknown as Ref;
const AIMED: Ref = { ref: 'target', index: 0 };
const EXILED: Ref = ref({ ref: 'exiled_with' });
const THEY: Ref = ref({ ref: 'chosen_player' });
const AFFECTED: Ref = { ref: 'affected' };
const SPELLS = { types: ['Instant', 'Sorcery'] };
const UPKEEP = { type: 'phase', step: 'upkeep', whose: 'you' };
const activated = (text: string, cost: object, effects: EffectNode[], more: object = {}) => ({ kind: 'activated', text, cost, effects, ...more }) as unknown as AbilityNode;
const more = (line: string, change: (a: AbilityNode & Record<string, unknown>) => object | false, text: string) => as(line, change as never, text);
const among = (of: Ref, filter: object): Ref => ref({ ref: 'among', of, filter });
const isYourTurn = cond('your_turn', { value: true });
/** The word an opponent chose as the spell was cast is this one. */
const said = (word: string) => cond('chosen_word', { word });
/** "It gains …", of an exiled card: abilities that work there. */
const inExile = (what: Ref, abilities: AbilityNode[]): EffectNode =>
  node('modify', { what, keywords: abilities.map((a) => ({ id: 'ability', text: a.text, abilities: [{ ...a, zone: 'exile' }] })), until: 'game' });
const mana = (w: string) => w.trim();

/** Library of Lat-Nam: "An opponent chooses one" — as it is cast, whichever of them its caster picks (CR 700.2e). */
const opponentPicks = (options: string[], text: string): AbilityNode[] => [
  rule({ type: 'as_cast', choice: 'player', opponent: true }, text),
  rule({ type: 'as_cast', choice: 'word', options, chooser: 'chosen_player' }, text),
];
const KEYWORDS = ['flying', 'first_strike', 'double_strike', 'deathtouch', 'haste', 'hexproof', 'indestructible', 'lifelink', 'menace', 'reach', 'trample', 'vigilance'];

export const CORAL: Reader[] = [
  // Selective Adaptation.
  [
    /^Reveal the top seven cards of your library\. Choose from among them a card with flying, a card with first strike, and so on for double strike, deathtouch, haste, hexproof, indestructible, lifelink, menace, reach, trample, and vigilance\. Put one of the chosen cards onto the battlefield, the other chosen cards into your hand, and the rest into your graveyard\.$/,
    () => [
      node('look_at_top', { amount: 7, who: YOU, reveal: true }),
      ...KEYWORDS.map((k) => choose(among(LOOKED, { keywords: [k] }), { amount: 1, mark: true })),
      choose(among(PICKED, { notTypes: ['Instant', 'Sorcery'] }), { amount: 1, then: [move(CREATED, 'battlefield')] }),
      move(among(PICKED, { zone: 'library' }), 'hand'),
      move(among(LOOKED, { zone: 'library' }), 'graveyard'),
    ],
  ],
  // Winter's Chill.
  [
    /^Choose X target attacking creatures\. For each of those creatures, its controller may pay \{1\} or \{2\}\. If that player doesn't, destroy that creature at end of combat\. If that player pays only \{1\}, prevent all combat damage that would be dealt to and dealt by that creature this combat\.$/,
    (_, b) => {
      b.targets.push({ what: 'object', filter: { zone: 'battlefield', ...CREATURE, combat: 'attacking' }, countX: true, text: 'X target attacking creatures' } as never);
      const payer = whoseIs(AFFECTED);
      const spare = (x: object) => node('prevent', { amount: 'all', combat: true, until: 'eoc', ...x });
      const one = node('may_pay', { cost: '{1}', payer, effects: [spare({ to: AFFECTED }), spare({ by: AFFECTED })], else: [node('delayed', { step: 'end_of_combat', effects: [node('destroy', { what: AFFECTED })] })] });
      return [node('for_each', { objects: AIMED, effects: [node('may_pay', { cost: '{2}', payer, effects: [], else: [one] })] })];
    },
  ],
  // Drain Power.
  [
    /^Target player activates a mana ability of each land they control\. Then that player loses all unspent mana and you add the mana lost this way\.$/,
    (_, b) => {
      b.targets.push({ what: 'player', text: 'target player' } as never);
      return [node('tap_lands_for_mana', { who: AIMED }), node('lose_mana', { who: AIMED, to: YOU })];
    },
  ],
  // Don't Blink.
  [
    /^Until end of turn, if one or more creatures would enter from exile or after being cast from exile, their owners shuffle them into their libraries instead\.$/,
    (m) => [node('standing_rule', { until: 'eot', text: m[0]!, abilities: [rule({ type: 'enter_exile_uncast', filter: CREATURE, from: 'exile', to: 'library' }, m[0]!)] })],
  ],
];

export const CORAL_LINES: OtherWords[] = [
  // Karn Liberated (CR 727).
  [
    /^[−-]14: Restart the game, leaving in exile all non-Aura permanent cards exiled with ~\. Then put those cards onto the battlefield under your control\.$/,
    (m) => {
      const stays = among(EXILED, { notTypes: ['Instant', 'Sorcery'], except: { subtypes: ['Aura'] } });
      return [activated(m[0]!, { loyalty: -14 }, [node('restart_game', { what: stays })])];
    },
  ],
  // Serum Powder (CR 103.5).
  [
    /^Any time you could mulligan and (?:this card|~) is in your hand, you may exile all the cards from your hand, then draw that many cards\.$/,
    (m) => [rule({ type: 'swap_opening_hand' }, m[0]!)],
  ],
  // Panglacial Wurm.
  [/^While you're searching your library, you may cast (?:this card|~) from your library\.$/, (m) => [rule({ type: 'castable_while_searching' }, m[0]!)]],
  // Magar of the Magic Strings (CR 708.2a).
  [
    /^((?:\{\w+\})+): Note the name of target instant or sorcery card in your graveyard and put it onto the battlefield face down\. It's a 3\/3 creature with QUOTED_\d+,? and QUOTED_\d+\.?$/,
    (m) => {
      const may = "Whenever this creature deals combat damage to a player, you may create a copy of the card with the noted name. You may cast the copy without paying its mana cost.";
      const gone = 'If this creature would leave the battlefield, exile it instead of putting it anywhere else.';
      const casts = triggered(may, { type: 'deals_combat_damage', subject: SELF, to: 'player' }, [node('cast_copy_of', { what: SELF, ofCard: true })]);
      const given = [casts, rule({ type: 'exile_instead', leaves: true, filter: { isSource: true } }, gone)].map((a) => ({ id: 'ability', text: a.text, abilities: [a] }));
      const targets = [{ what: 'object', filter: { zone: 'graveyard', owner: 'you', ...SPELLS }, text: 'target instant or sorcery card in your graveyard' }];
      const effects = [move(AIMED, 'battlefield', { under: 'you', faceDown: { power: 3, toughness: 3, types: ['Creature'], subtypes: [] } }), node('modify', { what: MOVED, keywords: given, until: 'game' })];
      return [activated(m[0]!, { mana: m[1] }, effects, { targets })];
    },
  ],
  // Alaundo the Seer.
  [
    /^\{T\}: Draw a card, then exile a card from your hand and put a number of time counters on it equal to its mana value\. It gains QUOTED_\d+\.? Then remove a time counter from each other card you own in exile\.$/,
    (m) => {
      const text = "When the last time counter is removed from this card, if it's exiled, you may cast it without paying its mana cost. If you cast a creature spell this way, it gains haste until end of turn.";
      const haste = when(cond('is', { of: ref({ ref: 'cast_this_way' }), filter: { zone: 'stack', ...CREATURE } }), [node('modify', { what: ref({ ref: 'cast_this_way' }), keywords: [{ id: 'haste' }], until: 'eot' })]);
      const last = triggered(text, { type: 'last_counter_removed', counter: 'time' }, [node('cast_among_free', { what: SELF, amount: 1 }), haste]);
      const exiled = [move(CREATED, 'exile'), node('add_counters', { what: MOVED, counter: 'time', amount: mv(MOVED) }), inExile(MOVED, [last])];
      const others = all(like({ zone: 'exile', owner: 'you', counter: 'time', otherThan: MOVED }));
      return [
        activated(m[0]!, { tap: true }, [
          node('draw', { amount: 1, who: YOU }),
          choose(all(like({ zone: 'hand', owner: 'you' })), { amount: 1, then: exiled }),
          node('remove_counters', { what: others, counter: 'time', amount: 1 }),
        ]),
      ];
    },
  ],
  // Uvilda, Dean of Perfection.
  [
    /^\{T\}: You may exile an instant or sorcery card from your hand and put three refine counters on it\. It gains QUOTED_\d+ and QUOTED_\d+\.?$/,
    (m) => {
      const tick = "At the beginning of your upkeep, if this card is exiled, remove a refine counter from it.";
      const done = "When the last refine counter is removed from this card, if it's exiled, you may cast it. It costs {4} less to cast this way.";
      const abilities = [
        triggered(tick, UPKEEP, [node('remove_counters', { what: SELF, counter: 'refine', amount: 1 })]),
        triggered(done, { type: 'last_counter_removed', counter: 'refine' }, [node('cast_among_free', { what: SELF, amount: 1, pay: 'costs', pass: { generic: -4 } })]),
      ];
      const then = [move(CREATED, 'exile'), node('add_counters', { what: MOVED, counter: 'refine', amount: 3 }), inExile(MOVED, abilities)];
      return [activated(m[0]!, { tap: true }, [choose(all(like({ zone: 'hand', owner: 'you', ...SPELLS })), { amount: 1, optional: true, then })])];
    },
  ],
  // Hama, the Bloodbender (CR 701.67a).
  [
    /^When ~ enters, target opponent mills three cards\. Exile up to one noncreature, nonland card from that player's graveyard\. For as long as you control ~, you may cast the exiled card during your turn by waterbending \{X\} rather than paying its mana cost, where X is its mana value\.$/,
    (m) => {
      const pass = { cost: { waterbend: 'mana_value' }, condition: isYourTurn };
      const then = [move(CREATED, 'exile'), node('grant_play', { what: MOVED, mode: 'cast', until: 'controlled', pass })];
      const effects = [node('mill', { amount: 3, who: AIMED }), choose(all(like({ zone: 'graveyard', ownedBy: AIMED, notTypes: ['Creature', 'Land'] })), { amount: 1, optional: true, then })];
      return [triggered(m[0]!, { type: 'enters', subject: SELF }, effects, { targets: [{ what: 'player', player: 'opponent', text: 'target opponent' }] })];
    },
  ],
  // Q, Stacking the Deck.
  [
    /^When (?:~|Q) enters, shuffle your library, then exile cards from the top of your library until you exile a nonland card\. That nonland card gains QUOTED_\d+\.?$/,
    (m) => {
      const text = 'Exile a card from your hand: Create a copy of this card. You may cast the copy. Activate only during your turn and only if this card is exiled.';
      const copies = activated(text, { other: [{ type: 'exile_cards', amount: 1, from: 'hand' }] }, [node('cast_copy_of', { what: SELF, pay: 'costs' })], { activateIf: isYourTurn });
      return [triggered(m[0]!, { type: 'enters', subject: SELF }, [node('shuffle', { who: YOU }), node('exile_until', { amount: 1, filter: { notTypes: ['Land'] }, who: YOU }), inExile(CREATED, [copies])])];
    },
  ],
  // The Face of Boe (CR 702.62a).
  [
    /^\{T\}: You may cast a spell with suspend from your hand\. If you do, pay its suspend cost rather than its mana cost\. Activate only as a sorcery\.$/,
    (m) => [activated(m[0]!, { tap: true }, [node('cast_among_free', { what: all(like({ zone: 'hand', owner: 'you', keywords: ['suspend'] })), amount: 1, pay: 'suspend' })], { timing: 'sorcery' })],
  ],
  // Sanar, Innovative First-Year.
  [
    /^(?:Vivid — )?At the beginning of your first main phase, reveal cards from the top of your library until you reveal X nonland cards, where X is the number of colors among permanents you control\. For each of those colors, you may exile a card of that color from among the revealed cards\. Then shuffle\. You may cast the exiled cards this turn\.$/,
    (m) => {
      const yours = { controller: 'you' };
      const each = ['W', 'U', 'B', 'R', 'G'].map((c) => when(amountIs({ kind: 'count', filter: { ...yours, colors: [c] } }, 'ge', 1), [choose(among(LOOKED, { colors: [c], notPicked: true }), { amount: 1, optional: true, mark: true })]));
      const effects = [
        node('exile_until', { amount: { kind: 'colors_among', filter: yours }, filter: { notTypes: ['Land'] }, who: YOU, reveal: true }),
        ...each,
        move(PICKED, 'exile'),
        node('shuffle', { who: YOU }),
        node('grant_play', { what: MOVED, mode: 'cast', until: 'eot' }),
      ];
      return [triggered(m[0]!, { type: 'phase', step: 'main1', whose: 'you' }, effects)];
    },
  ],
  [/^X can't be greater than the number of snow lands you control\.$/, (m) => [rule({ type: 'x_range', max: { kind: 'count', filter: { types: ['Land'], supertypes: ['Snow'], controller: 'you' } } }, m[0]!)]],
  // Tahngarth, First Mate.
  [
    /^Whenever an opponent attacks with one or more creatures, if ~ is tapped, you may have that opponent gain control of ~ until end of combat\. If you do, choose a player or planeswalker that opponent is attacking\. ~ is attacking that player or planeswalker\.$/,
    (m) => {
      const they: Ref = { ref: 'trigger_player' };
      const effects = [node('gain_control', { what: SELF, to: they, until: 'eoc' })];
      const joins = node('may_do', { effects, then: [node('now_attacking', { what: SELF, who: they, attacking: 'with_them' })] });
      return [triggered(m[0]!, { type: 'you_attack', opponent: true, min: 1 }, [joins], { condition: cond('self_tapped', { tapped: true }) })];
    },
  ],
  // Mana Cache.
  [
    /^Remove a charge counter from ~: Add \{C\}\. Any player may activate this ability but only during their turn before the end step\.$/,
    (m) => [more('Remove a charge counter from ~: Add {C}.', (a) => a.kind === 'activated' && { anyPlayer: true, activateIf: cond('step', { before: 'end', yours: true }) }, m[0]!)],
  ],
  // Lava Burst.
  [
    /^(~ deals X damage to any target\.) If ~ would deal damage to a creature, that damage can't be prevented or dealt instead to another permanent or player\.$/,
    (m) => [m[1]!, rule({ type: 'continuous', affected: SELF, rules: ['damage_stays'] }, m[0]!)],
  ],
  // Olag, Ludevic's Hubris.
  [
    /^As (?:this creature|~) transforms into .+?, it becomes a copy of a creature card exiled with it, except its name is .+?, it's 4\/4, and it's a legendary blue and black Zombie in addition to its other colors and types\. Put a number of \+1\/\+1 counters on .+? equal to the number of creature cards exiled with it\.$/,
    (m, name) => {
      const theirs = among(EXILED, CREATURE);
      const except = { name, power: 4, toughness: 4, supertypes: ['Legendary'], addColors: ['U', 'B'], addSubtypes: ['Zombie'] };
      const effects = [
        node('choose_object', { filter: { zone: 'exile', ...CREATURE }, among: EXILED }),
        node('become_copy', { what: SELF, of: CHOSEN, ofCard: true, except }),
        node('add_counters', { what: SELF, counter: '+1/+1', amount: { kind: 'count_of', of: theirs } }),
      ];
      return [rule({ type: 'as_transforms', effects }, m[0]!)];
    },
  ],
  // Charmed Pendant.
  [
    /^\{T\}, Mill a card: For each colored mana symbol in the milled card's mana cost, add one mana of that color\.$/,
    (m) => [activated(m[0]!, { tap: true, other: [{ type: 'mill', amount: 1 }] }, [node('add_mana', { of: { ref: 'paid_with' } })], { special: true })],
  ],
  // Oracle en-Vec.
  [
    /^\{T\}: Target opponent chooses any number of creatures they control\. During that player's next turn, the chosen creatures attack if able, and other creatures can't attack\. At the beginning of that turn's end step, destroy each of the chosen creatures that didn't attack this turn\. Activate only during your turn\.$/,
    (m) => {
      const later = cond('later_turn');
      const theirs = { ...CREATURE, controlledBy: AIMED };
      const must = rule({ type: 'continuous', affected: all(like({ those: PICKED })), rules: ['attacks_each_combat'], condition: later }, m[0]!);
      const cant = rule({ type: 'continuous', affected: all(like({ ...CREATURE, except: { those: PICKED } })), rules: ['cant_attack'], condition: later }, m[0]!);
      const idle = node('destroy', { what: among(CREATED, { zone: 'battlefield', except: { attackedThisTurn: true } }) });
      return [
        activated(
          m[0]!,
          { tap: true },
          [
            choose(all(like(theirs)), { amount: 999, optional: true, chooser: AIMED, mark: true }),
            node('standing_rule', { until: 'end_of_their_next_turn', who: AIMED, text: m[0]!, abilities: [must, cant] }),
            node('delayed', { step: 'end', whose: AIMED, effects: [idle] }),
          ],
          { targets: [{ what: 'player', player: 'opponent', text: 'target opponent' }], activateIf: isYourTurn },
        ),
      ];
    },
  ],
  // Ogre Battlecaster.
  [
    /^Whenever ~ attacks, you may cast target instant or sorcery card from your graveyard by paying ((?:\{\w+\})+) in addition to its other costs\. If that spell would be put into a graveyard, exile it instead\. When you cast that spell, ~ gets \+X\/\+0 until end of turn, where X is that spell's mana value\.$/,
    (m) => {
      const cast = ref({ ref: 'cast_this_way' });
      const grows = triggered('When you cast that spell, this creature gets +X/+0 until end of turn.', { type: 'reflexive' }, [node('modify', { what: SELF, power: 'X', toughness: 0, until: 'eot' })]);
      const effects = [
        node('cast_among_free', { what: AIMED, amount: 1, pay: 'costs', exileOnLeave: true, pass: { cost: { mana: mana(m[1]!), withManaCost: true } } }),
        when(cond('cast_this_way'), [node('reflexive', { abilities: [grows], amount: mv(cast) })]),
      ];
      const targets = [{ what: 'object', filter: { zone: 'graveyard', owner: 'you', ...SPELLS }, text: 'target instant or sorcery card from your graveyard' }];
      return [triggered(m[0]!, { type: 'attacks', subject: SELF }, effects, { targets })];
    },
  ],
  // Pygmy Hippo.
  [
    /^Whenever ~ attacks and isn't blocked, you may have defending player activate a mana ability of each land they control and lose all unspent mana\. If you do, ~ assigns no combat damage this turn and at the beginning of your next main phase this turn, you add an amount of \{C\} equal to the amount of mana that player lost this way\.$/,
    (m) => {
      const they: Ref = { ref: 'trigger_player' };
      const effects = [node('tap_lands_for_mana', { who: they }), node('lose_mana', { who: they })];
      const then = [
        node('modify', { what: SELF, rules: ['assigns_no_combat_damage'], until: 'eot' }),
        node('delayed', { step: 'main', whose: 'you', until: 'eot', amount: { kind: 'lost_mana' }, effects: [node('add_mana', { options: [['C']], times: { kind: 'event' } })] }),
      ];
      return [triggered(m[0]!, { type: 'unblocked', subject: SELF }, [node('may_do', { effects, then })])];
    },
  ],
  // Spoils of War.
  [
    /^X is the number of artifact and\/or creature cards in an opponent's graveyard as you cast (?:this spell|~)\.$/,
    (m) => [rule({ type: 'x_range', who: 'opponent', max: { kind: 'count', filter: { zone: 'graveyard', ownedBy: { ref: 'each_player' }, types: ['Artifact', 'Creature'] } } }, m[0]!)],
  ],
  // Wall of Dust.
  [
    /^Whenever ~ blocks a creature, that creature can't attack during its controller's next turn\.$/,
    (m) => {
      const stays = rule({ type: 'continuous', affected: all(like({ those: IT })), rules: ['cant_attack'], condition: cond('later_turn') }, m[0]!);
      return [more('Whenever ~ blocks a creature, destroy that creature.', (a) => {
        const it = (a.effects as unknown as { what: Ref }[])[0]!.what;
        const abilities = [{ ...stays, effect: { ...(stays as unknown as { effect: object }).effect, affected: all(like({ those: it })) } }];
        return { effects: [node('standing_rule', { until: 'end_of_their_next_turn', who: whoseIs(it), text: m[0]!, abilities })] };
      }, m[0]!)];
    },
  ],
  // Pulse of Llanowar; Harvest Mage.
  [
    /^If a basic land you control is tapped for mana, it produces mana of a color of your choice instead of any other type\.$/,
    (m) => [rule({ type: 'lands_make', mana: 'any', filter: { supertypes: ['Basic'], controller: 'you' } }, m[0]!)],
  ],
  [
    /^(\{G\}, \{T\}, Discard a card): Until end of turn, if you tap a land for mana, it produces one mana of a color of your choice instead of any other type and amount\.$/,
    (m) => {
      const makes = rule({ type: 'lands_make', mana: 'any', one: true, filter: { controller: 'you' } }, m[0]!);
      return [more(`${m[1]}: Draw a card.`, () => ({ effects: [node('standing_rule', { until: 'eot', text: m[0]!, abilities: [makes] })] }), m[0]!)];
    },
  ],
  // Fasting (CR 614.10).
  [
    /^If you would begin your draw step, you may skip that step instead\. If you do, you gain 2 life\.$/,
    (m) => [rule({ type: 'player_rule', who: 'you', rule: 'may_skip_draw' }, m[0]!)],
  ],
  // Cunning Giant; Butcher Orgg (CR 510.1).
  [
    /^If ~ is unblocked, you may have it assign its combat damage to a creature defending player controls\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, rules: ['may_hit_a_creature'] }, m[0]!)],
  ],
  [
    /^You may assign ~'s combat damage divided as you choose among defending player and\/or any number of creatures they control\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, rules: ['divides_freely'] }, m[0]!)],
  ],
];

/** What a list of modes is read as, whole: each an ability of its own. */
const madeOf = (abilities: AbilityNode[]) =>
  abilities.map((x) => ({
    text: 'Draw a card.',
    add: (a: AbilityNode): void => {
      for (const k of Object.keys(a)) delete (a as unknown as Record<string, unknown>)[k];
      Object.assign(a, x);
    },
  }));
export const CORAL_BLOCKS: BlockWords[] = [
  // Library of Lat-Nam; Misfortune.
  [
    /^An opponent chooses one —$/,
    (_, bullets) => {
      const lines = bullets.join('\n');
      const spell = (options: string[], effects: EffectNode[]) => madeOf([...opponentPicks(options, lines), { kind: 'spell', text: lines, effects } as unknown as AbilityNode]);
      if (/^• You draw three cards at the beginning of the next turn's upkeep\.\n• You search your library for a card, put that card into your hand, then shuffle\.$/.test(lines)) {
        const [draw, search] = ['They draw three cards', 'They search their library for a card'] as const;
        return spell(
          [draw, search],
          [
            when(said(draw), [node('delayed', { step: 'upkeep', effects: [node('draw', { amount: 3, who: YOU })] })]),
            when(said(search), [node('search', { filter: { zone: 'library', owner: 'you' }, amount: 1, to: 'hand' })]),
          ],
        );
      }
      if (/^• You put a \+1\/\+1 counter on each creature you control and gain 4 life\.\n• You put a -1\/-1 counter on each creature that player controls and ~ deals 4 damage to that player\.$/.test(lines)) {
        const [grow, hurt] = ['They put a +1/+1 counter on each creature they control and gain 4 life', 'They put a -1/-1 counter on each creature you control and you are dealt 4 damage'] as const;
        const each = (filter: object, counter: string) => node('add_counters', { what: all(like({ ...CREATURE, ...filter })), counter, amount: 1 });
        return spell(
          [grow, hurt],
          [
            when(said(grow), [each({ controller: 'you' }, '+1/+1'), node('gain_life', { amount: 4, who: YOU })]),
            when(said(hurt), [each({ controlledBy: THEY }, '-1/-1'), node('deal_damage', { amount: 4, to: THEY })]),
          ],
        );
      }
      // Fatal Lore: its targets are chosen once the mode is.
      if (/^• You draw three cards\.\n• You destroy up to two target creatures that player controls\. They can't be regenerated\. That player draws up to three cards\.$/.test(lines)) {
        const [draw, kill] = ['They draw three cards', 'They destroy up to two creatures you control, and you draw up to three cards'] as const;
        const prey = { what: 'object', filter: like({ ...CREATURE, zone: 'battlefield', controlledBy: THEY }), count: 2, upTo: true, text: 'up to two target creatures that player controls' };
        const aims = rule({ type: 'settles_as_cast', effects: [when(said(kill), [node('aim_spell', { targets: [prey] })])] }, lines);
        const kills = [node('destroy', { what: { ref: 'target', index: 0 }, noRegen: true }), node('draw', { amount: 3, upTo: true, who: THEY })];
        const effects = [when(said(draw), [node('draw', { amount: 3, who: YOU })]), when(said(kill), kills)];
        return madeOf([...opponentPicks([draw, kill], lines), aims, { kind: 'spell', text: lines, effects } as unknown as AbilityNode]);
      }
      return null;
    },
  ],
];

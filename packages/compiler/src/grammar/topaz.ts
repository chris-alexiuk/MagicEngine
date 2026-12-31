import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import { Binder } from './binder.js';
import { as } from './brink.js';
import { aimed, like, PICKED, said, stat, together, when } from './loose.js';
import { all, choose } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, IT, node, rule, SELF, triggered, whoseIs } from './rarer.js';
import { CREATED, MOVED, move, YOU, type Reader } from './whole.js';

/** The most played cards that were still by hand, ninth round. */

const ref = (x: object): Ref => x as unknown as Ref;
const AIMED: Ref = { ref: 'target', index: 0 };
const HERE: Ref = ref({ ref: 'exiled_this_way' });
const EXILED: Ref = ref({ ref: 'exiled_with' });
const YOURS = { ...CREATURE, controller: 'you' };
const HOST: Ref = { ref: 'attached' };
const COUNT: Record<string, number> = { two: 2, three: 3, seven: 7 };
const paid = (cost: string, which: string) => ({ kind: 'cost_lki', cost, stat: which });
/** The same line with more to it than the common words say. */
const more = (words: string, effects: EffectNode[] | ((a: AbilityNode & Record<string, unknown>) => object | false), text: string) =>
  as(words, typeof effects === 'function' ? effects : (a) => 'effects' in a && { effects: [...(a.effects as EffectNode[]), ...effects] }, text);

export const TOPAZ: Reader[] = [
  // CR 706.7, 901.3a: there is no planar die outside a Planechase game.
  [/^Roll the planar die\.$/, () => [node('planeswalk')]],
  // Eye for an Eye.
  [
    /^The next time a source of your choice would deal damage to you this turn, instead that source deals that much damage to you and ~ deals that much damage to that source's controller\.$/,
    () => [
      node('prevent_chosen_source', {
        filter: {},
        amount: 'all',
        once: true,
        times: 1,
        to: YOU,
        then: [node('deal_damage', { amount: { kind: 'event' }, to: whoseIs(IT) })],
      }),
    ],
  ],
  // Blood of the Martyr.
  [
    /^Until end of turn, if damage would be dealt to any creature, you may have that damage dealt to you instead\.$/,
    () => [node('prevent', { amount: 'all', to: all(CREATURE), redirect: YOU, optional: true })],
  ],
  // Ghastly Conscription.
  [
    /^Exile all creature cards from target player's graveyard in a face-down pile, shuffle that pile, then manifest those cards\.$/,
    (_, b) => {
      const who = aimed(b, { what: 'player', text: 'target player' });
      return [move(all(like({ zone: 'graveyard', ...CREATURE, ownedBy: who })), 'exile', { faceDown: true }), node('manifest', { what: HERE })];
    },
  ],
  // Expose the Culprit.
  [
    /^Exile any number of face-up creatures you control with disguise in a face-down pile, shuffle that pile, then cloak them\.$/,
    () => {
      const those = like({ ...YOURS, faceDown: false, keywords: ['disguise'] });
      return [
        choose(all(those), { amount: { kind: 'count', filter: those }, optional: true, mark: true }),
        move(PICKED, 'exile', { faceDown: true }),
        node('manifest', { what: HERE, cloak: true }),
      ];
    },
  ],
  // Tazri, Stalwart Survivor.
  [
    /^(Mill five cards\.) Put all creature cards with activated abilities that aren't mana abilities from among the milled cards into your hand\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      const such = { zone: 'graveyard', ...CREATURE, activatedAbility: 'nonmana' };
      return first && [...first, move(ref({ ref: 'among', of: { ref: 'milled_this_way' }, filter: such }), 'hand')];
    },
  ],
  // Duelist's Flame.
  [
    /^Until end of turn, (target blocked creature you control gets \+X\/\+0 and gains trample and .+)$/,
    (m, b) => said(`${m[1]!.replace(/^t/, 'T').replace(/\.?$/, '')} until end of turn.`, b),
  ],
  [
    /^[Ll]ook at that many cards from the top of your library\. Exile up to one nonland card from among them and put the rest on the bottom of your library in a random order\. You may cast the exiled card without paying its mana cost\.$/,
    () => [
      node('dig', { amount: { kind: 'event' }, take: 1, upTo: true, filter: like({ notTypes: ['Land'] }), to: 'exile', rest: 'bottom', order: 'random' }),
      node('cast_free', { what: HERE }),
    ],
  ],
  // The Caves of Androzani.
  [
    /^For each non-Saga permanent, choose a counter on it\. You may put an additional counter of that kind on that permanent\.$/,
    () => {
      const one: Ref = { ref: 'affected' };
      return [
        node('for_each', {
          objects: all(like({ notSubtypes: ['Saga'], counter: 'any' })),
          effects: [node('choose_counter', { on: one }), node('may', { effects: [node('add_counters', { what: one, counter: 'chosen', amount: 1 })] })],
        }),
      ];
    },
  ],
  // The Unluckiest Planeswalker.
  [
    /^Discard your hand, then draw cards equal to twice the number of Auras you control\. For each Aura attached to you, attach it to an opponent of your choice\.$/,
    (_, b) => {
      const first = said('Discard your hand, then draw cards equal to twice the number of Auras you control.', b);
      const mine = like({ subtypes: ['Aura'], attachedToPlayerRef: YOU });
      return first && [...first, node('for_each', { objects: all(mine), effects: [node('choose_opponent'), node('attach', { what: { ref: 'affected' }, to: { ref: 'chosen_opponent' } })] })];
    },
  ],
  // CR 702.65a.
  [
    /^You may exchange (?:~|this permanent) with an Aura card in your hand\.$/,
    () => [choose(all(like({ zone: 'hand', owner: 'you', subtypes: ['Aura'] })), { amount: 1, optional: true, then: [node('exchange_with_card', { what: SELF, of: CREATED })] })],
  ],
  // Close Encounter.
  [
    /^~ deals damage equal to the power of the chosen creature or card to target creature\.$/,
    (_, b) => [node('deal_damage', { amount: paid('revealed', 'power'), to: aimed(b, { what: 'object', filter: { zone: 'battlefield', ...CREATURE }, text: 'target creature' }) })],
  ],
  // Awaken the Maelstrom.
  [
    /^(Target player draws two cards\. You may put an artifact card from your hand onto the battlefield)\. Create a token that's a copy of a permanent you control\. Distribute three \+1\/\+1 counters among one, two, or three creatures you control\. (Destroy target permanent an opponent controls\.)$/,
    (m, b) => {
      const first = said(`${m[1]}.`, b);
      const last = first && said(m[2]!, b);
      return (
        last && [
          ...first,
          choose(all(like({ controller: 'you' })), { amount: 1, then: [node('create_token', { amount: 1, copyOf: CREATED, who: YOU })] }),
          node('add_counters', { choose: YOURS, counter: '+1/+1', amount: 3, divided: true }),
          ...last,
        ]
      );
    },
  ],
  // Invasion of Alara.
  [
    /^Exile cards from the top of your library until you exile two nonland cards with mana value 4 or less\. You may cast one of those two cards without paying its mana cost\. Put one of them into your hand\. Then put the other cards exiled this way on the bottom of your library in a random order\.$/,
    () => {
      const such = like({ notTypes: ['Land'], manaValue: { op: 'le', n: 4 } });
      const those = (filter: object) => ref({ ref: 'among', of: HERE, filter: { zone: 'exile', ...filter } });
      return [
        node('exile_until', { who: YOU, filter: such, amount: 2 }),
        choose(those(such), { amount: 1, optional: true, then: [node('cast_free', { what: CREATED })] }),
        choose(those(such), { amount: 1, then: [move(CREATED, 'hand')] }),
        move(those({}), 'library', { position: 'bottom', order: 'random' }),
      ];
    },
  ],
  // Dimensional Breach.
  [
    /^Exile all permanents\. For as long as any of those cards remain exiled, at the beginning of each player's upkeep, that player returns one of the exiled cards they own to the battlefield\.$/,
    (m) => {
      const player: Ref = { ref: 'trigger_player' };
      const theirs = like({ zone: 'exile', those: MOVED, ownedBy: player });
      const back = choose(all(theirs), { amount: 1, chooser: player, then: [move(CREATED, 'battlefield')] });
      const any = amountIs({ kind: 'count', filter: { zone: 'exile', those: MOVED } }, 'ge', 1);
      const text = m[0]!.slice(m[0]!.indexOf('For as'));
      const each = triggered(text, { type: 'phase', step: 'upkeep', whose: 'each' }, [back], { condition: any });
      return [move(all({}), 'exile'), node('turn_trigger', { ability: each, until: 'game' })];
    },
  ],
];

export const TOPAZ_LINES: OtherWords[] = [
  // Ichor Elixir (CR 901.3a: only a Planechase game has planar dice).
  [/^If you would roll one or more planar dice, instead roll that many planar dice plus one and ignore one\.$/, (m) => [rule({ type: 'player_rule', who: 'you', rule: 'extra_planar_die' }, m[0]!)]],
  // The Muckslinger Gang.
  [
    /^Each other creature you control gets \+3\/\+3 as long as it's not attacking or blocking\.$/,
    (m) => [rule({ type: 'continuous', affected: all(like({ ...YOURS, other: true, notCombat: 'attacking_or_blocking' })), power: 3, toughness: 3 }, m[0]!)],
  ],
  [
    /^Creature spells you control and creature cards you own in any zone other than the battlefield or the stack get \+3\/\+3\.$/,
    (m) => [rule({ type: 'continuous', affected: all(like({ zone: 'hand', ...CREATURE, owner: 'you' })), power: 3, toughness: 3, elsewhere: 'creature' }, m[0]!)],
  ],
  // Celestial Dawn.
  [
    /^Nonland permanents you control are white\. The same is true for spells you control and nonland cards you own that aren't on the battlefield\.$/,
    (m) => [rule({ type: 'continuous', affected: all(like({ controller: 'you', notTypes: ['Land'] })), colors: ['W'], elsewhere: 'nonland' }, m[0]!)],
  ],
  [
    /^You may spend white mana as though it were mana of any color\. You may spend other mana only as though it were colorless mana\.$/,
    (m) => [rule({ type: 'player_rule', who: 'you', rule: 'white_is_any' }, m[0]!)],
  ],
  // Become the Pilot.
  [
    /^Enchanted creature gets \+2\/\+2 and can't be blocked unless it's attacking its owner or a permanent its owner controls\.$/,
    (m) => [
      rule({ type: 'continuous', affected: HOST, power: 2, toughness: 2 }, m[0]!),
      rule({ type: 'continuous', affected: HOST, rules: ['cant_be_blocked'], condition: cond('not', { cond: cond('is', { of: HOST, filter: { attackingOwner: true } }) }) }, m[0]!),
    ],
  ],
  // Captain America, First Avenger.
  [
    /^(?:Throw \.\.\. — )?(\{\d\}), Unattach an Equipment from ~: (?:He|She|It|~) deals damage equal to that Equipment's mana value divided as you choose among one, two, or three targets\.$/,
    (m) => [
      as(
        `${m[1]}: ~ deals 3 damage divided as you choose among one, two, or three targets.`,
        (a) => {
          const effects = (a.effects as EffectNode[]).map((e) => (e.type === 'deal_damage' ? { ...e, amount: paid('returned', 'mana_value') } : e));
          return { cost: { mana: m[1], other: [{ type: 'return_permanents', amount: 1, filter: { subtypes: ['Equipment'] }, to: 'unattached' }] }, effects };
        },
        m[0]!,
      ),
    ],
  ],
  [/^\.\.\. Catch — (At the beginning of combat on your turn, .+)$/, (m) => [as(m[1]!, () => ({}), m[0]!)]],
  // Rasputin Dreamweaver.
  [
    /^At the beginning of your upkeep, if ~ started the turn untapped, (put a \w+ counter on it)\.$/,
    (m) => [as(`At the beginning of your upkeep, ${m[1]!.replace(/it$/, '~')}.`, (a) => a.kind === 'triggered' && ({ condition: cond('is', { of: SELF, filter: { beganTurnUntapped: true } }) } as never), m[0]!)],
  ],
  [/^~ can't have more than (two|three|seven) (\w+) counters on it\.$/, (m) => [rule({ type: 'counter_limit', counter: m[2]!, amount: COUNT[m[1]!] }, m[0]!)]],
  // Archangel of Strife.
  [
    /^Creatures controlled by players who chose (war|peace) get \+(\d)\/\+(\d)\.$/,
    (m) => [rule({ type: 'continuous', affected: all(like({ ...CREATURE, controllerSaid: m[1]! })), power: Number(m[2]), toughness: Number(m[3]) }, m[0]!)],
  ],
  // Agent Maria Hill (CR 702.194a).
  [
    /^Whenever ~ becomes tapped to pay a teamwork cost, (.+)$/,
    (m) => [as(`Whenever ~ becomes tapped, ${m[1]}`, (a) => a.kind === 'triggered' && ({ trigger: { type: 'did', what: 'teams_up', subject: SELF } } as never), m[0]!)],
  ],
  // Arboria.
  [
    /^Creatures can't attack a player unless that player cast a spell or put a nontoken permanent onto the battlefield during their last turn\.$/,
    (m) => [rule({ type: 'attack_tax', banned: true, who: 'idle_last_turn', cost: '{0}' }, m[0]!)],
  ],
  // Goramou the Coral-Taken.
  [
    /^Whenever you discard one or more land cards, you may exile one of them from your graveyard\. If you do, put that card onto the battlefield tapped at the beginning of the next end step\.$/,
    (m) => {
      const later = node('delayed', { step: 'end', effects: [move(MOVED, 'battlefield', { tapped: true })] });
      const one = choose(ref({ ref: 'among', of: CREATED, filter: { zone: 'graveyard' } }), { amount: 1, optional: true, then: [move(CREATED, 'exile'), later] });
      return [triggered(m[0]!, { type: 'discard', who: 'you', batch: true, filter: { types: ['Land'] } }, [one])];
    },
  ],
  // Bludgeon Brawl.
  [
    /^Each noncreature, non-Equipment artifact is an Equipment with equip \{X\} and QUOTED_\d+,? where X is that artifact's mana value\.$/,
    (m) => {
      const equip = {
        kind: 'activated',
        text: 'Equip {0}',
        cost: { mana: '{0}' },
        effects: [node('attach', { what: SELF, to: AIMED })],
        timing: 'sorcery',
        targets: [{ what: 'object', filter: YOURS, text: 'target creature you control' }],
      };
      const words = "Equipped creature gets +X/+0, where X is this artifact's mana value.";
      const bigger = rule({ type: 'continuous', affected: HOST, power: stat(SELF, 'mana_value'), toughness: 0 }, words);
      const those = all(like({ types: ['Artifact'], notTypes: ['Creature'], notSubtypes: ['Equipment'] }));
      const keywords = [{ id: 'equip', cost: '{0}', costIsManaCost: 'generic', abilities: [equip] }];
      return [
        rule({ type: 'continuous', affected: those, addTypes: { types: [], subtypes: ['Equipment'] }, keywords }, m[0]!),
        { ...bigger, holders: those } as unknown as AbilityNode,
      ];
    },
  ],
  // H.M.S. Bounty, Unlikely Timeship.
  [
    /^(Whenever ~ deals combat damage to a player, draw a card)\. If you control a Whale and haven't begun an extra turn this game, take an extra turn after this one\.$/,
    (m) => {
      const whale = amountIs({ kind: 'count', filter: { subtypes: ['Whale'], controller: 'you' } }, 'ge', 1);
      const first = cond('not', { cond: cond('extra_turn', { who: 'you' }) });
      return [more(`${m[1]}.`, [when(cond('and', { all: [whale, first] }), [node('extra_turn', { who: YOU })])], m[0]!)];
    },
  ],
  // Spikeshell Harrier (CR 702.179b).
  [
    /^(When ~ enters, return target creature or Vehicle an opponent controls to its owner's hand)\. If that opponent's speed is greater than each other player's speed, reduce that opponent's speed by 1\. This effect can't reduce their speed below 1\.$/,
    (m) => [more(`${m[1]}.`, [node('increase_speed', { amount: -1, who: whoseIs(AIMED), most: true })], m[0]!)],
  ],
  // Oath of Lim-Dûl.
  [
    /^Whenever you lose life, for each 1 life you lost, sacrifice a permanent other than ~ unless you discard a card\.$/,
    (m) => {
      const out = node('sacrifice_choice', { who: YOU, filter: { other: true }, amount: 1 });
      const one = node('unless_does', { payer: YOU, action: [node('discard', { amount: 1, who: YOU })], effects: [out] });
      return [triggered(m[0]!, { type: 'lose_life', who: 'you' }, [node('repeat', { times: { kind: 'event' }, effects: [one] })])];
    },
  ],
  // Clay Golem.
  [
    /^(\{\d\}), Roll a d(\d+): Monstrosity X, where X is the result\.$/,
    (m) => [{ kind: 'activated', text: m[0]!, cost: { mana: m[1]!, other: [{ type: 'roll_die', sides: Number(m[2]) }] }, effects: [node('monstrosity', { amount: 'X' })] } as unknown as AbilityNode],
  ],
  // C.A.M.P.
  [
    /^Whenever (?:fortified|enchanted) land is tapped for mana, (put a \+1\/\+1 counter on target creature you control)\. If that creature shares a color with the mana that land produced, (create a Junk token)\.(?: \(.*\))?$/,
    (m, _name, env) => {
      const junk = env && said(`${m[2]!.replace(/^c/, 'C')}.`, new Binder(env));
      if (!junk) return null;
      const alike = cond('is', { of: AIMED, filter: { sharesColorWith: { ref: 'trigger_mana' } } });
      return [
        more(
          `When ~ enters, ${m[1]}.`,
          (a) => a.kind === 'triggered' && ({ trigger: { type: 'tapped_for_mana', subject: HOST }, effects: [...a.effects, when(alike, junk)] } as never),
          m[0]!,
        ),
      ];
    },
  ],
  // Braided Net.
  [
    /^(\{T\}, Remove a net counter from ~: Tap another target nonland permanent)\. Its activated abilities can't be activated for as long as it remains tapped\.$/,
    (m) => [more(`${m[1]}.`, [node('modify', { what: AIMED, rules: ['cant_activate'], until: 'it_stays_tapped' })], m[0]!)],
  ],
  // Curse of Leeches.
  [/^As (?:this permanent|~) transforms into .+, attach it to a player\.$/, (m) => [rule({ type: 'as_transforms', effects: [node('choose_opponent', { anyPlayer: true }), node('attach', { what: SELF, to: { ref: 'chosen_opponent' } })] }, m[0]!)]],
  // Battletide Alchemist.
  [
    /^If a source would deal damage to a player, you may prevent X of that damage, where X is the number of Clerics you control\.$/,
    (m) => [rule({ type: 'prevent_damage', damage: { players: 'each' }, amount: { kind: 'count', filter: { subtypes: ['Cleric'], controller: 'you' } }, optional: true }, m[0]!)],
  ],
  // Defensive Formation.
  [
    /^Rather than the attacking player, you assign the combat damage of each creature attacking you\. You can divide that creature's combat damage as you choose among any of the creatures blocking it\.$/,
    (m) => [rule({ type: 'player_rule', who: 'you', rule: 'assigns_damage_dealt_to_them' }, m[0]!)],
  ],
  // Bewitching Leechcraft.
  [
    /^If (?:this creature|~) would untap during your untap step, remove a (\S+) counter from it instead\. If you do, untap it\.$/,
    (m) => [rule({ type: 'untap_instead', counter: m[1]!, self: true }, m[0]!)],
  ],
  // Spellweaver Helix.
  [
    /^Whenever a player casts a card, if it has the same name as one of the cards exiled with ~, you may copy the other\. If you do, you may cast the copy without paying its mana cost\.$/,
    (m) => {
      const named = cond('is', { of: IT, filter: { zone: 'stack', sameNameAs: EXILED } });
      const both = cond('amount', { amount: { kind: 'count', filter: { zone: 'exile', exiledWithSource: true, differentNameAs: IT } }, op: 'eq', n: 0 });
      const other = node('cast_copy_of', { what: ref({ ref: 'among', of: EXILED, filter: { zone: 'exile', differentNameAs: IT } }) });
      const same = choose(EXILED, { amount: 1, then: [node('cast_copy_of', { what: CREATED })] });
      return [triggered(m[0]!, { type: 'cast', who: 'any', filter: { notCopy: true } }, [when(both, [same], [other])], { condition: named })];
    },
  ],
  // Back from the Brink.
  [
    /^Exile a creature card from your graveyard and pay its mana cost: Create a token that's a copy of that card\. Activate only as a sorcery\.$/,
    (m) => [
      {
        kind: 'activated',
        text: m[0]!,
        timing: 'sorcery',
        cost: { other: [{ type: 'exile_cards', amount: 1, from: 'graveyard', filter: CREATURE, withManaCost: true }] },
        effects: [node('create_token', { amount: 1, copyOf: ref({ ref: 'exiled_with' }), ofCard: true, who: YOU })],
      } as unknown as AbilityNode,
    ],
  ],
  // Tazri, Stalwart Survivor.
  [
    /^(\{T\}: Add one mana of any of (?:~|this creature)'s colors)\. Spend this mana only to activate an ability of a creature\. Activate only if (?:~|this creature) has another activated ability\.$/,
    (m) => {
      const spend = { abilities: CREATURE };
      const another = cond('is', { of: SELF, filter: { activatedAbility: 'another' } });
      return [as(`${m[1]}.`, (a) => a.kind === 'activated' && ({ effects: a.effects.map((e) => ({ ...e, spend })), activateIf: another } as never), m[0]!)];
    },
  ],
  // Synthesis Pod.
  [
    /^(\{1\}\{U\/P\}, \{T\}, Exile a spell you control): Target opponent reveals cards from the top of their library until they reveal a card with mana value equal to 1 plus the exiled spell's mana value\. Exile that card, then that player shuffles\. You may cast that exiled card without paying its mana cost\.$/,
    (m) => {
      const such = like({ manaValue: { op: 'eq', n: { ...paid('exiled', 'mana_value'), plus: 1 } } });
      const effects = [node('reveal_until', { who: AIMED, filter: such, to: 'exile', rest: 'shuffle' }), node('cast_free', { what: HERE })];
      return [more(`${m[1]}: Draw a card.`, () => ({ effects, targets: [{ what: 'player', player: 'opponent', text: 'target opponent' }] }), m[0]!)];
    },
  ],
  // Starfleet Communicator.
  [
    /^Whenever (?:~|this creature) attacks, draw X cards, then you may put up to X land cards from your hand onto the battlefield tapped, where X is the number of other creatures you control with a Communicator attached to them\.$/,
    (m) => {
      const x = { kind: 'count', filter: { ...YOURS, other: true, withAttached: { subtypes: ['Communicator'] } } };
      const lands = choose(all(like({ zone: 'hand', owner: 'you', types: ['Land'] })), { amount: x, optional: true, then: [move(CREATED, 'battlefield', { tapped: true })] });
      return [triggered(m[0]!, { type: 'attacks', subject: SELF }, [node('draw', { amount: x, who: YOU }), lands])];
    },
  ],
  // Chief Montgomery Scott.
  [
    /^(?:Strange new worlds — )?(\{\d\}, \{T\}): You may put a creature or Spacecraft card from your hand onto the battlefield\. It enters with X additional \+1\/\+1 counters on it if it's a creature and X additional charge counters on it if it's a Spacecraft, where X is the number of differently named lands you control\.$/,
    (m) => {
      const x = { kind: 'distinct_names', filter: { controller: 'you', types: ['Land'] } };
      const from = all(like({ zone: 'hand', owner: 'you', anyOf: [CREATURE, { subtypes: ['Spacecraft'] }] }));
      const is = (filter: object) => cond('is', { of: CREATED, filter: { zone: 'hand', ...filter } });
      const enter = (counters: object) => [move(CREATED, 'battlefield', { counters })];
      const both = when(is({ subtypes: ['Spacecraft'] }), enter({ '+1/+1': x, charge: x }), enter({ '+1/+1': x }));
      return [more(`${m[1]}: Draw a card.`, () => ({ effects: [choose(from, { amount: 1, optional: true, then: [when(is(CREATURE), [both], enter({ charge: x }))] })] }), m[0]!)];
    },
  ],
  // The Madcap Jester.
  [
    /^Whenever a spell or ability you control causes one or more cards to be exiled from an opponent's library, you may play those cards until the end of your next turn\. Mana of any type can be spent to cast spells this way\.$/,
    (m) => [
      triggered(m[0]!, { type: 'leave_graveyard', from: ['library'], to: 'exile', batch: true, filter: { owner: 'opponent' }, anyOwner: true, while: cond('caused', { who: 'you' }) }, [
        node('grant_play', { what: CREATED, mode: 'play', until: 'next_turn', anyColor: 'type' }),
      ]),
    ],
  ],
  // Kaya, Spirits' Justice.
  [
    /^Whenever one or more creatures you control and\/or creature cards in your graveyard are put into exile, you may choose a creature card from among them\. Until end of turn, target token you control becomes a copy of it, except it has flying\.$/,
    (m) => {
      const gone = { type: 'either', batch: true, of: [
        { type: 'leaves', batch: true, subject: all(like(YOURS)), toZones: ['exile'] },
        { type: 'leave_graveyard', from: ['graveyard'], to: 'exile', batch: true, filter: { ...CREATURE, owner: 'you' } },
      ] };
      const copy = node('become_copy', { what: AIMED, of: CREATED, ofCard: true, until: 'eot', except: { keywords: [{ id: 'flying' }] } });
      const one = choose(ref({ ref: 'among', of: CREATED, filter: { zone: 'exile', ...CREATURE } }), { amount: 1, optional: true, then: [copy] });
      return [triggered(m[0]!, gone, [one], { targets: [{ what: 'object', filter: { controller: 'you', token: true }, text: 'target token you control' }] })];
    },
  ],
  // Close Encounter.
  [
    /^As an additional cost to cast (?:this spell|~), choose a creature you control or a warped creature card you own in exile\.$/,
    (m) => [rule({ type: 'additional_cost', cost: { type: 'behold', amount: 1, filter: CREATURE, from: 'warped' } }, m[0]!)],
  ],
  // The Book of Vile Darkness.
  [
    /^\{T\}, Exile ~ and artifacts you control named Eye of Vecna and Hand of Vecna: Create Vecna, a legendary 8\/8 black Zombie God creature token with indestructible and all triggered abilities of the exiled cards\.$/,
    (m) => {
      const part = (name: string) => ({ type: 'exile_cards', amount: 1, from: 'battlefield', filter: { types: ['Artifact'], name } });
      const its = node('modify', { what: CREATED, abilitiesOf: together(EXILED, SELF), only: ['triggered'], until: 'game' });
      return [
        more('{T}: Create a legendary 8/8 black Zombie God creature token named Vecna with indestructible.', (a) => ({
          cost: { tap: true, other: [{ type: 'exile_self_battlefield' }, part('Eye of Vecna'), part('Hand of Vecna')] },
          effects: [...(a.effects as EffectNode[]), its],
        }), m[0]!),
      ];
    },
  ],
  // Lagrella, the Magpie.
  [
    /^(When ~ enters, exile any number of other target creatures controlled by different players until ~ leaves the battlefield)\. (When an exiled card enters under your control this way, put two \+1\/\+1 counters on it\.)$/,
    (m) => [
      triggered(
        m[0]!,
        { type: 'enters', subject: SELF },
        [
          move(AIMED, 'exile', { until: 'source_leaves' }),
node('turn_trigger', { ability: triggered(m[2]!, { type: 'enters', batch: true, fromZone: 'exile', subject: all(like({ ...YOURS, those: HERE })) }, [node('add_counters', { what: CREATED, counter: '+1/+1', amount: 2 })]), once: true, until: 'game' }),
        ],
        { targets: [{ what: 'object', filter: { ...CREATURE, other: true }, count: 100, upTo: true, differentControllers: true, text: 'any number of other target creatures controlled by different players' }] },
      ),
    ],
  ],
  // The Unluckiest Planeswalker.
  [
    /^(\+1: Add one mana of any color)\. When you spend this mana to cast an Aura spell this turn, (create a 1\/1 red Gremlin creature token)\.$/,
    (m, _name, env) => {
      const made = env && said(`${m[2]!.replace(/^c/, 'C')}.`, new Binder(env));
      if (!made) return null;
      const text = `When you spend this mana to cast an Aura spell this turn, ${m[2]}.`;
      const then = [triggered(text, { type: 'mana_spent', filter: { subtypes: ['Aura'] } }, made)];
      return [as(`${m[1]}.`, (a) => 'effects' in a && ({ effects: (a.effects as EffectNode[]).map((e) => (e.type === 'add_mana' ? { ...e, abilities: then } : e)) } as never), m[0]!)];
    },
  ],
];

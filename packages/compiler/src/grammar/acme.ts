import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import { as } from './brink.js';
import { aimed, apart, like, said, together, when } from './loose.js';
import { all, choose, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, LOOKED, MOVED, node, rule, SELF, triggered, whoseIs } from './rarer.js';
import { CREATED, move, YOU, type Reader } from './whole.js';

/** Further down the list of the most played cards nothing had read: entries 830 to 1010, and others like them. */

const ref = (x: object): Ref => x as unknown as Ref;
const T = (index: number): Ref => ({ ref: 'target', index });
const EXILED_WITH = ref({ ref: 'exiled_with' });
const ATTACHED: Ref = { ref: 'attached' };
const PLAYER: Ref = { ref: 'trigger_player' };
const EVERYONE: Ref = { ref: 'players', who: 'each' };
const AFFECTED = ref({ ref: 'affected' });
const COLOR: Record<string, 'W' | 'U' | 'B' | 'R' | 'G'> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
const NAME: Record<string, string> = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' };
const PLAYER_TARGET = { what: 'player', text: 'target player' };
const OPPONENT_TARGET = { what: 'player', player: 'opponent', text: 'target opponent' };
const isA = (of: Ref, filter: object) => cond('is', { of, filter });
/** So many counters of that kind on it, no more and no fewer. */
const exactly = (n: number, counter: string) => cond('counters', { of: SELF, counter, min: n, max: n });
/** What a creature can't attack without (CR 508.1h): what else is paid for each. */
const owed = (more: object, other: object, text: string): AbilityNode => rule({ type: 'attack_tax', cost: '', other, ...more }, text);
const lore = (m: RegExpExecArray, b: Parameters<Reader[1]>[1]): EffectNode[] => {
  const who = aimed(b, OPPONENT_TARGET);
  const left = all(like({ zone: 'graveyard', owner: 'you', notPicked: true }));
  return [
    node('process_steps', {
      effects: [
        choose(left, { amount: 1, chooser: who, mark: true }),
        when(amountIs({ kind: 'count', filter: { zone: 'graveyard', owner: 'you', notPicked: true } }, 'ge', 1), [node('may_pay', { cost: m[1]!, effects: [node('repeat_process')] })]),
      ],
    }),
    move(CREATED, 'hand'),
  ];
};

export const ACME: Reader[] = [
  // Tahngarth's Glare.
  [
    /^Look at the top (\w+) cards of target opponent's library, then put them back in any order\. That player looks at the top \1 cards of your library, then puts them back in any order\.$/,
    (m, b) => {
      const who = aimed(b, OPPONENT_TARGET);
      const amount = num(m[1]!)!;
      return [node('reorder_top', { amount, library: who }), node('players_do', { players: who, effects: [node('reorder_top', { amount, library: whoseIs(SELF) })] })];
    },
  ],
  // Sealed Fate, Cruel Fate, Ransack.
  [
    /^Look at the top (\w+) cards of target opponent's library\. (?:Exile one of those cards and put the rest back on top of that player's|Put one of those cards into that player's (graveyard) and the rest on top of their) library in any order\.$/,
    (m, b) => [node('dig', { amount: m[1] === 'X' ? 'X' : num(m[1]!)!, take: 1, to: m[2] ?? 'exile', rest: 'top', order: 'any', who: aimed(b, OPPONENT_TARGET), chooser: 'you' })],
  ],
  [
    /^Look at the top (\w+) cards of target player's library\. Put any number of them on the bottom of that library in any order and the rest on top of the library in any order\.$/,
    (m, b) => [node('fateseal', { amount: num(m[1]!)!, who: aimed(b, PLAYER_TARGET) })],
  ],
  // Forgotten Lore, Shrouded Lore.
  [
    /^Target opponent chooses a card in your graveyard\. You may pay ((?:\{\w\})+)\. If you do, repeat this process except that opponent can't choose a card already chosen for ~\. Then put the last chosen card into your hand\.$/,
    lore,
  ],
  // Psychic Theft.
  [
    /^Target player reveals their hand\. You choose an instant or sorcery card from it and exile that card\. You may cast that card for as long as it remains exiled\. At the beginning of the next end step, if you haven't cast the card, return it to its owner's hand\.$/,
    (_m, b) => {
      const who = aimed(b, PLAYER_TARGET);
      return [
        node('look_at_hand', { who, reveal: true }),
        choose(all(like({ zone: 'hand', ownedBy: who, types: ['Instant', 'Sorcery'] })), { amount: 1 }),
        move(CREATED, 'exile'),
        node('grant_play', { what: MOVED, mode: 'cast', until: 'exiled' }),
        node('delayed', { step: 'end', effects: [move(MOVED, 'hand')] }),
      ];
    },
  ],
  // Search for Survivors.
  [
    /^Reorder your graveyard at random\. An opponent chooses a card at random in your graveyard\. If it's a creature card, put it onto the battlefield\. Otherwise, exile it\.$/,
    () => [
      node('reorder_graveyard', { random: true }),
      choose(all(like({ zone: 'graveyard', owner: 'you' })), { amount: 1, random: true }),
      when(isA(CREATED, CREATURE), [move(CREATED, 'battlefield')], [move(CREATED, 'exile')]),
    ],
  ],
  // Fossil Find.
  [
    /^(Return a card at random from your graveyard to your hand), then reorder your graveyard as you choose\.$/,
    (m, b) => {
      const back = said(m[1]!, b);
      return back && [...back, node('reorder_graveyard')];
    },
  ],
  // Song of Blood.
  [
    /^Mill (\w+) cards\. Whenever a creature attacks this turn, it gets \+1\/\+0 until end of turn for each creature card put into your graveyard this way\.$/,
    (m) => [
      node('mill', { amount: num(m[1]!)!, who: YOU }),
      node('for_each', {
        objects: ref({ ref: 'among', of: { ref: 'milled_this_way' }, filter: CREATURE }),
        effects: [
          node('turn_trigger', {
            ability: triggered('Whenever a creature attacks this turn, it gets +1/+0 until end of turn.', { type: 'attacks', subject: all(CREATURE) }, [node('modify', { what: IT, until: 'eot', power: 1, toughness: 0 })]),
          }),
        ],
      }),
    ],
  ],
  // Rivals' Duel.
  [
    /^Choose two target creatures that share no creature types\. Those creatures fight each other\.$/,
    (_m, b) => {
      const a = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      const z = aimed(b, { what: 'object', filter: { ...CREATURE, sharesNoCreatureTypeWith: a }, text: 'another target creature that shares no creature types with it' });
      return [node('fight', { a, b: z })];
    },
  ],
  // Searing Barb.
  [
    /^~ deals (\d+) damage to any target\. If it's a creature, it can't block this turn\. (.+)$/,
    (m, b) => {
      const hit = said(`~ deals ${m[1]} damage to any target`, b);
      const rest = hit && b.targets.length === 1 ? said(m[2]!, b) : null;
      return rest && [...hit!, when(isA(T(0), CREATURE), [node('modify', { what: T(0), until: 'eot', rules: ['cant_block'] })]), ...rest];
    },
  ],
  // Searing Rays.
  [
    /^Choose a color\. ~ deals damage to each player equal to the number of creatures of that color that player controls\.$/,
    () => [node('choose_value', { choice: 'color' }), node('deal_damage', { amount: { kind: 'count', filter: { ...CREATURE, chosenColor: true, controlledBy: EACH } }, to: EVERYONE })],
  ],
  // Scars of the Veteran, Sacred Boon.
  [
    /^Prevent the next (\d+) damage that would be dealt to any target this turn\. If it's a creature, put a (\S+) counter on it for each 1 damage prevented this way at the beginning of the next end step\.$/,
    (m, b) => {
      const to = aimed(b, { what: 'any', filter: { types: ['Creature', 'Planeswalker', 'Battle'] }, text: 'any target' });
      const later = node('delayed', { step: 'end', amount: { kind: 'event' }, effects: [node('add_counters', { what: to, counter: m[2]!, amount: { kind: 'event' } })] });
      return [node('prevent', { amount: Number(m[1]), to, then: [when(isA(to, CREATURE), [later])] })];
    },
  ],
  [
    /^Prevent the next (\d+) damage that would be dealt to target creature this turn\. At the beginning of the next end step, put a (\S+) counter on that creature for each 1 damage prevented this way\.$/,
    (m, b) => {
      const to = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      return [node('prevent', { amount: Number(m[1]), to, then: [node('delayed', { step: 'end', amount: { kind: 'event' }, effects: [node('add_counters', { what: to, counter: m[2]!, amount: { kind: 'event' } })] })] })];
    },
  ],
  // Rapid Fire.
  [
    /^If it doesn't have rampage, that creature gains (rampage \d) until end of turn\.$/,
    (m, b) => {
      const it = b.it;
      const gains = it && said(`Target creature gains ${m[1]} until end of turn`, b.clone());
      return gains?.length === 1 ? [when(cond('not', { cond: isA(it!, { keywords: ['rampage'] }) }), [{ ...gains[0]!, what: it! } as EffectNode])] : null;
    },
  ],
  // Yare.
  [
    /^Target creature defending player controls gets \+(\d)\/\+(\d) until end of turn\. That creature can block up to (\w+) additional creatures this turn\.$/,
    (m, b) => {
      const it = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'defending' }, text: 'target creature defending player controls' });
      return [node('modify', { what: it, until: 'eot', power: Number(m[1]), toughness: Number(m[2]), combat: { extraBlocks: num(m[3]!)! } })];
    },
  ],
  // Hint of Insanity.
  [
    /^Target player reveals their hand\. That player discards all nonland cards with the same name as another card in their hand\.$/,
    (_m, b) => {
      const who = aimed(b, PLAYER_TARGET);
      return [node('look_at_hand', { who, reveal: true }), node('discard', { what: all(like({ zone: 'hand', ownedBy: who, notTypes: ['Land'], sameNameAsAnother: true })), who })];
    },
  ],
  // Legion's End.
  [
    /^Then that player reveals their hand and exiles all cards with that name from their hand and graveyard\.$/,
    (_m, b) => {
      if (b.targets.length !== 1) return null;
      const who = whoseIs(T(0));
      const there = (zone: string) => all(like({ zone, ownedBy: who, sameNameAs: T(0) }));
      return [node('look_at_hand', { who, reveal: true }), move(together(there('hand'), there('graveyard')), 'exile')];
    },
  ],
  // Rhystic Scrying.
  [
    /^Then if any player pays ((?:\{\w\})+), (.+)$/,
    (m, b) => {
      const then = said(m[2]!, b);
      return then && [node('unless_pays', { payer: EVERYONE, anyPlayer: true, cost: m[1]!, effects: [], then })];
    },
  ],
  // Game Preserve.
  [
    /^If all cards revealed this way are creature cards, put those cards onto the battlefield under their owners' control\.$/,
    () => [
      when(cond('and', { all: [amountIs({ kind: 'count_of', of: LOOKED }, 'ge', 1), amountIs({ kind: 'count_of', of: LOOKED, filter: { notTypes: ['Creature'] } }, 'le', 0)] }), [
        move(LOOKED, 'battlefield', { under: { ref: 'owner_of', of: AFFECTED } }),
      ]),
    ],
  ],
  // Preferred Selection.
  [
    /^Look at the top two cards of your library\. You may sacrifice ~ and pay ((?:\{\w\})+)\. If you do, put one of those cards into your hand\. If you don't, put one of those cards on the bottom of your library\.$/,
    (m) => {
      const one = (to: string, rest: string) => node('dig', { amount: 2, take: 1, to, rest });
      return [node('look_at_top', { amount: 2, who: YOU }), node('may_pay', { cost: m[1]!, with: [node('sacrifice', { what: SELF })], effects: [one('hand', 'top')], else: [one('top', 'bottom')] })];
    },
  ],
  // Corrosion.
  [
    /^Put a (\w+) counter on each artifact target opponent controls\. Then destroy each artifact with mana value less than or equal to the number of \1 counters on it\. Artifacts destroyed this way can't be regenerated\.$/,
    (m, b) => {
      const who = aimed(b, OPPONENT_TARGET);
      return [
        node('add_counters', { what: all(like({ types: ['Artifact'], controlledBy: who })), counter: m[1]!, amount: 1 }),
        node('destroy', { what: all(like({ types: ['Artifact'], manaValueAtMostCounters: m[1]! })), noRegen: true }),
      ];
    },
  ],
  // Grim Reminder.
  [
    /^Search your library for a nonland card and reveal it\. Each opponent who cast a spell this turn with the same name as that card loses (\d+) life\. Then shuffle\.$/,
    (m) => [
      node('search', { filter: { zone: 'library', owner: 'you', notTypes: ['Land'] }, amount: 1, reveal: true, to: 'library' }),
      node('lose_life', { amount: Number(m[1]), who: { ref: 'players', who: 'opponents', castNamedLike: CREATED } }),
      node('shuffle', { who: YOU }),
    ],
  ],
  // Brine Hag.
  [
    /^The base power and toughness of each creature that dealt damage to (?:it|~) this turn become (\d)\/(\d)\.$/,
    (m) => [node('modify', { what: all(like({ ...CREATURE, dealtDamageToSource: true })), until: 'game', setPower: Number(m[1]), setToughness: Number(m[2]) })],
  ],
  // Arcum's Weathervane.
  [/^Target snow land is no longer snow\.$/, (_m, b) => [node('modify', { what: aimed(b, { what: 'object', filter: { types: ['Land'], supertypes: ['Snow'] }, text: 'target snow land' }), until: 'game', loseTypes: ['Snow'] })]],
  [
    /^Target nonsnow basic land becomes snow\.$/,
    (_m, b) => [
      node('modify', {
        what: aimed(b, { what: 'object', filter: { types: ['Land'], supertypes: ['Basic'], notSupertypes: ['Snow'] }, text: 'target nonsnow basic land' }),
        until: 'game',
        types: [],
        subtypes: [],
        supertypes: ['Snow'],
        retainTypes: true,
      }),
    ],
  ],
  // Gargantuan Gorilla.
  [
    /^You may sacrifice a Forest\. If you sacrifice a snow Forest this way, ~ gains trample until end of turn\. If you don't sacrifice a Forest, sacrifice ~ and it deals (\d+) damage to you\.$/,
    (m) => [
      node('may_do', {
        effects: [node('sacrifice_choice', { who: YOU, filter: { subtypes: ['Forest'] }, amount: 1 })],
        then: [when(isA(ref({ ref: 'sacrificed_this_way' }), { supertypes: ['Snow'] }), [node('modify', { what: SELF, until: 'eot', keywords: [{ id: 'trample' }] })])],
        else: [node('sacrifice', { what: SELF }), node('deal_damage', { amount: Number(m[1]), to: YOU })],
      }),
    ],
  ],
  // Tidal Flats.
  [
    /^For each attacking creature without flying, its controller may pay (\{\w\})\. If that player doesn't, creatures you control blocking that creature gain first strike until end of turn\.$/,
    (m) => [
      node('for_each', {
        objects: all(like({ ...CREATURE, combat: 'attacking', notKeywords: ['flying'] })),
        effects: [
          node('unless_pays', {
            payer: whoseIs(AFFECTED),
            cost: m[1]!,
            effects: [node('modify', { what: all(like({ ...CREATURE, controller: 'you', combat: 'blocking', combatPartner: { those: AFFECTED } })), until: 'eot', keywords: [{ id: 'first_strike' }] })],
          }),
        ],
      }),
    ],
  ],
  // Sylvia Tilly, Joy of Discovery.
  [
    /^You may pay (\{\w\}) and exile a card from your graveyard\. When you do, (.+)$/,
    (m, b) => {
      const it = apart(m[2]!, b);
      return (
        it && [
          node('may_pay', {
            cost: m[1]!,
            with: [choose(all(like({ zone: 'graveyard', owner: 'you' })), { amount: 1 }), move(CREATED, 'exile')],
            effects: [node('reflexive', { abilities: [triggered(`When you do, ${m[2]}`, { type: 'reflexive' }, it.effects, it.targets.length ? { targets: it.targets } : {})] })],
          }),
        ]
      );
    },
  ],
  // Three Wishes.
  [
    /^Exile the top (\w+) cards of your library face down\. You may look at those cards for as long as they remain exiled\. Until your next turn, you may play those cards\. At the beginning of your next upkeep, put any of those cards you didn't play into your graveyard\.$/,
    (m) => [
      node('exile_top', { amount: num(m[1]!)!, who: YOU, faceDown: true, lookAt: true }),
      node('grant_play', { what: MOVED, mode: 'play', until: 'your_next_turn' }),
      node('delayed', { step: 'upkeep', whose: 'you', effects: [move(MOVED, 'graveyard')] }),
    ],
  ],
  // Mourner's Shield.
  [
    /^Prevent all damage that would be dealt this turn by a source of your choice that shares a color with the exiled card\.$/,
    () => [node('prevent_chosen_source', { filter: { sharesColorWith: EXILED_WITH }, amount: 'all' })],
  ],
  // Shapeshifter.
  [
    /^You may choose a number between 0 and (\d+)\.$/,
    (m) => [node('may', { effects: [node('choose_number', { min: 0, max: Number(m[1]), effects: [node('note_number', { amount: 'X' })] })] })],
  ],
  // Gurzigost.
  [/^You may have ~ assign its combat damage this turn as though it weren't blocked\.$/, () => [node('modify', { what: SELF, until: 'eot', rules: ['assign_as_unblocked'] })]],
  // Dwarven Catapult.
  [
    /^~ deals X damage divided evenly, rounded down, among all creatures target opponent controls\.$/,
    (_m, b) => [node('deal_damage', { amount: 'X', to: all(like({ ...CREATURE, controlledBy: aimed(b, OPPONENT_TARGET) })), evenly: true })],
  ],
  // Meddle, Quicksilver Dragon.
  [
    /^If target spell has only one target and that target is (a creature|~), change that spell's target to another creature\.$/,
    (m, b) => {
      const spell = aimed(b, { what: 'object', filter: { zone: 'stack' }, text: 'target spell' });
      const at = m[1] === '~' ? { isSource: true } : CREATURE;
      return [when(isA(spell, { zone: 'stack', targeting: { filter: at, only: true } }), [node('retarget', { what: spell, change: true, filter: CREATURE })])];
    },
  ],
  // Silver Wyvern.
  [
    /^Change the target of target spell or ability that targets only ~\. The new target must be a creature\.$/,
    (_m, b) => {
      const spell = aimed(b, { what: 'ability', spells: true, singleTarget: true, targeting: { filter: { isSource: true } }, text: 'target spell or ability that targets only this creature' });
      return [node('retarget', { what: spell, change: true, filter: CREATURE })];
    },
  ],
  // Rebound.
  [
    /^Change the target of target spell that targets only a player\. The new target must be a player\.$/,
    (_m, b) => {
      const spell = aimed(b, { what: 'object', filter: { zone: 'stack' }, singleTarget: true, targeting: { anyPlayer: true }, text: 'target spell that targets only a player' });
      return [node('retarget', { what: spell, change: true, players: 'each' })];
    },
  ],
  // Sideswipe.
  [
    /^You may change any targets of target Arcane spell\.$/,
    (_m, b) => [node('may', { effects: [node('retarget', { what: aimed(b, { what: 'object', filter: { zone: 'stack', subtypes: ['Arcane'] }, text: 'target Arcane spell' }) })] })],
  ],
];

export const ACME_LINES: OtherWords[] = [
  // Flooded Woodlands, Reclamation.
  [
    /^(\w+) creatures can't attack unless their controller sacrifices a land of their choice for each \w+ creature they control that's attacking\.$/,
    (m) => (COLOR[m[1]!.toLowerCase()] ? [owed({ filter: { ...CREATURE, colors: [COLOR[m[1]!.toLowerCase()]] } }, { type: 'sacrifice', amount: 1, filter: { types: ['Land'] } }, m[0]!)] : null),
  ],
  // Leviathan, Exalted Dragon.
  [
    /^~ can't attack unless you sacrifice (a|two) (land|Island)s?\.$/,
    (m) => [owed({ subject: 'self' }, { type: 'sacrifice', amount: num(m[1]!)!, filter: m[2] === 'land' ? { types: ['Land'] } : { subtypes: [m[2]!] } }, m[0]!)],
  ],
  // Floodtide Serpent.
  [
    /^~ can't attack unless you return an enchantment you control to its owner's hand\.$/,
    (m) => [owed({ subject: 'self' }, { type: 'return_permanents', amount: 1, filter: { types: ['Enchantment'] } }, m[0]!)],
  ],
  // Hollow Warrior.
  [
    /^~ can't attack or block unless you tap an untapped creature you control not declared as an attacking or blocking creature this combat\.$/,
    (m) => [owed({ subject: 'self', alsoBlocks: true }, { type: 'tap_creatures', amount: 1, filter: { ...CREATURE, notCombat: 'attacking_or_blocking' } }, m[0]!)],
  ],
  // Scarred Puma, Orcish Conscripts.
  [
    /^~ can't attack unless a (\w+) or (\w+) creature also attacks\.$/,
    (m) => (COLOR[m[1]!] && COLOR[m[2]!] ? [rule({ type: 'continuous', affected: SELF, combat: { attackOnlyWith: { ...CREATURE, colors: [COLOR[m[1]!], COLOR[m[2]!]] } } }, m[0]!)] : null),
  ],
  [
    /^~ can't (attack|block) unless at least (\w+) other creatures (?:attack|block)\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, combat: { [m[1] === 'attack' ? 'attackOnlyWith' : 'blockOnlyWith']: CREATURE, onlyWithMin: num(m[2]!)! } }, m[0]!)],
  ],
  // Viashino Bey, Ekundu Cyclops.
  [/^If ~ attacks, all creatures you control attack if able\.$/, (m) => [rule({ type: 'continuous', affected: SELF, rules: ['all_attack_with'] }, m[0]!)]],
  [/^If a creature you control attacks, ~ also attacks if able\.$/, (m) => [rule({ type: 'continuous', affected: SELF, rules: ['attacks_with_any'] }, m[0]!)]],
  // Graxiplon.
  [
    /^~ can't be blocked unless defending player controls (\w+) or more creatures that share a creature type\.$/,
    (m) => [
      rule(
        { type: 'continuous', affected: SELF, combat: { unblockableIfDefender: cond('not', { cond: amountIs({ kind: 'most_sharing_type', filter: { ...CREATURE, controlledBy: PLAYER } }, 'ge', num(m[1]!)!) }) } },
        m[0]!,
      ),
    ],
  ],
  // Pompous Gadabout.
  [/^~ can't be blocked by creatures that don't have a name\.$/, (m) => [rule({ type: 'continuous', affected: SELF, combat: { cantBeBlockedBy: { nameless: true } } }, m[0]!)]],
  // Ironclaw Curse.
  [
    /^Enchanted creature can't block creatures with power equal to or greater than the enchanted creature's toughness\.$/,
    (m) => [rule({ type: 'continuous', affected: ATTACHED, combat: { cantBlockOf: { powerAtLeastToughnessOfSource: true } } }, m[0]!)],
  ],
  // Revoke Privileges.
  [/^Enchanted creature can't attack, block, or crew Vehicles\.$/, (m) => [rule({ type: 'continuous', affected: ATTACHED, rules: ['cant_attack', 'cant_block', 'cant_crew'] }, m[0]!)]],
  // War Historian.
  [
    /^~ has (\w+) as long as it attacked a battle this turn\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, keywords: [{ id: m[1]! }], condition: isA(SELF, { attackedBattleThisTurn: true }) }, m[0]!)],
  ],
  // Flummoxed Cyclops.
  [
    /^Whenever two or more creatures your opponents control attack, ~ can't block this combat\.$/,
    (m) => [triggered(m[0]!, { type: 'you_attack', opponent: true, min: 2 }, [node('modify', { what: SELF, rules: ['cant_block'], until: 'eoc' })])],
  ],
  // Rock Jockey.
  [
    /^You can't cast (?:~|this spell) if you've played a land this turn\.$/,
    (m) => [rule({ type: 'cast_restriction', condition: cond('not', { cond: cond('this_turn', { event: 'you_played_land' }) }) }, m[0]!)],
  ],
  [
    /^You can't play lands if ~ was cast this turn\.$/,
    (m) => [
      rule({ type: 'player_rule', who: 'you', rule: 'cant_play_lands', condition: cond('and', { all: [isA(SELF, { enteredThisTurn: true }), cond('cast_by_you', { anyone: true })] }) }, m[0]!),
    ],
  ],
  // Cornered Market.
  [
    /^Players can't cast spells with the same name as a nontoken permanent\.$/,
    (m) => [rule({ type: 'cast_prohibition', who: 'each', filter: { sameNameAs: all({ token: false }) } }, m[0]!)],
  ],
  [
    /^Players can't play nonbasic lands with the same name as a nontoken permanent\.$/,
    (m) => [rule({ type: 'player_rule', who: 'each', rule: 'cant_play_lands', filter: { notSupertypes: ['Basic'], sameNameAs: all({ token: false }) } }, m[0]!)],
  ],
  // Hand to Hand.
  [
    /^During combat, players can't cast instant spells or activate abilities that aren't mana abilities\.$/,
    (m) => [rule({ type: 'cast_prohibition', who: 'each', during: 'combat', filter: { types: ['Instant'] }, activate: { nonMana: true } }, m[0]!)],
  ],
  // Stabilizer.
  [/^Players can't cycle cards\.$/, (m) => [rule({ type: 'player_rule', who: 'each', rule: 'cant_cycle' }, m[0]!)]],
  // Worms of the Earth.
  [/^Lands can't enter the battlefield\.$/, (m) => [rule({ type: 'cant_enter', filter: { types: ['Land'] } }, m[0]!)]],
  // Homarid, Tidal Influence.
  [
    /^As long as there (?:is|are) exactly (\w+) (\w+) counters? on ~, (?:it|all (\w+) creatures) gets? ([+-])(\d)\/[+-](\d)\.$/,
    (m) => {
      const sign = m[4] === '-' ? -1 : 1;
      return m[3] && !COLOR[m[3]]
        ? null
        : [
            rule(
              { type: 'continuous', affected: m[3] ? all(like({ ...CREATURE, colors: [COLOR[m[3]]] })) : SELF, power: sign * Number(m[5]) || 0, toughness: sign * Number(m[6]) || 0, condition: exactly(num(m[1]!)!, m[2]!) },
              m[0]!,
            ),
          ];
    },
  ],
  [
    /^Whenever there are (\w+) or more (\w+) counters on ~, remove all \2 counters from it\.$/,
    (m) => [triggered(m[0]!, { type: 'state', condition: cond('counters', { of: SELF, counter: m[2]!, min: num(m[1]!)! }) }, [node('remove_counters', { what: SELF, counter: m[2]!, amount: 'all' })])],
  ],
  // Maelstrom Djinn.
  [
    /^When ~ is turned face up, put (\w+) time counters on it and it gains vanishing\.$/,
    (m) => [
      as(`When ~ is turned face up, put ${m[1]} time counters on it.`, (a) => (a.kind === 'triggered' ? { effects: [...a.effects, node('modify', { what: SELF, until: 'game', keywords: [vanishing()] })] } : false), m[0]!),
    ],
  ],
  // Opal Titan.
  [
    /^When an opponent casts a creature spell, if ~ is an enchantment, it becomes a 4\/4 Giant creature with protection from each of that spell's colors\.$/,
    (m) => [
      as(
        'When an opponent casts a creature spell, if ~ is an enchantment, ~ becomes a 4/4 Giant creature.',
        (a) =>
          a.kind === 'triggered'
            ? {
                effects: [
                  ...a.effects,
                  ...Object.entries(NAME).map(([c, name]) => when(isA(IT, { colors: [c] }), [node('modify', { what: SELF, until: 'game', keywords: [{ id: 'protection', text: name }] })])),
                ],
              }
            : false,
        m[0]!,
      ),
    ],
  ],
  // Urza's Miter.
  [
    /^Whenever an artifact you control is put into a graveyard from the battlefield, if it wasn't sacrificed, (.+)$/,
    (m) => [
      as(
        `Whenever an artifact you control is put into a graveyard from the battlefield, ${m[1]}`,
        (a) => (a.kind === 'triggered' ? { condition: cond('not', { cond: cond('happened', { what: 'sacrificed', on: IT, min: 1 }) }) } : false),
        m[0]!,
      ),
    ],
  ],
  // Chrome Replicator.
  [
    /^When ~ enters, if you control two or more nonland, nontoken permanents with the same name as one another, (.+)$/,
    (m) => [as(`When ~ enters, ${m[1]}`, (a) => (a.kind === 'triggered' ? { condition: cond('same_name', { filter: { controller: 'you', notTypes: ['Land'], token: false }, min: 2 }) } : false), m[0]!)],
  ],
  // Rage Extractor.
  [
    /^Whenever you cast a spell with \{H\} in its mana cost, (.+)$/,
    (m) => [as(`Whenever you cast a creature spell, ${m[1]}`, (a) => (a.kind === 'triggered' ? { trigger: { type: 'cast', who: 'you', filter: { phyrexianMana: true } } } : false), m[0]!)],
  ],
  // Beta Ray Bill.
  [
    /^Whenever ~ becomes the target of a spell or ability you control for the first time each turn, put a \+1\/\+1 counter on (?:him|her|it) and up to one target (\w+) you control\.$/,
    (m) => [
      as(
        `Whenever ~ becomes the target of a spell or ability you control for the first time each turn, put a +1/+1 counter on up to one target ${m[1]} you control.`,
        (a) => (a.kind === 'triggered' ? { effects: [node('add_counters', { what: SELF, counter: '+1/+1', amount: 1 }), ...a.effects] } : false),
        m[0]!,
      ),
    ],
  ],
  // Kongming's Contraptions.
  [
    /^\{T\}: ~ deals (\d) damage to target attacking creature\. Activate only during the declare attackers step and only if you've been attacked this step\.$/,
    (m) => [
      as(
        `{T}: ~ deals ${m[1]} damage to target attacking creature.`,
        () => ({ activateIf: cond('and', { all: [cond('step', { step: 'declare_attackers' }), amountIs({ kind: 'count', filter: { ...CREATURE, combat: 'attacking', attackingYou: true } }, 'ge', 1)] }) }),
        m[0]!,
      ),
    ],
  ],
  // Thunderblade Charge.
  [
    /^Whenever one or more creatures you control deal combat damage to a player, if (?:this card|~) is in your graveyard, you may pay ((?:\{\w\})+)\. If you do, you may cast it without paying its mana cost\.$/,
    (m) => [
      triggered(m[0]!, { type: 'combat_damage_batch', filter: { ...CREATURE, controller: 'you' }, to: 'player' }, [node('may_pay', { cost: m[1]!, effects: [node('cast_free', { what: SELF })] })], { zone: 'graveyard' }),
    ],
  ],
  // Mangara's Equity.
  [
    /^As ~ enters, choose (\w+) or (\w+)\.$/,
    (m) =>
      COLOR[m[1]!] && COLOR[m[2]!]
        ? [rule({ type: 'as_enters', choice: 'color', except: Object.values(COLOR).filter((c) => c !== COLOR[m[1]!] && c !== COLOR[m[2]!]) }, m[0]!)]
        : null,
  ],
  [
    /^Whenever a creature of the chosen color deals damage to you or a (\w+) creature you control, ~ deals that much damage to that creature\.$/,
    (m) => {
      const subject = all(like({ ...CREATURE, chosenColor: true }));
      return COLOR[m[1]!]
        ? [
            triggered(
              m[0]!,
              { type: 'either', of: [{ type: 'deals_damage', subject, to: 'you' }, { type: 'deals_damage', subject, to: 'creature', hitFilter: { controller: 'you', colors: [COLOR[m[1]!]] }, tellsSource: true }] },
              [node('deal_damage', { amount: { kind: 'event' }, to: IT })],
            ),
          ]
        : null;
    },
  ],
  // Reborn Hero.
  [
    /^As long as there are seven or more cards in your graveyard, ~ has QUOTED_(\d+)\.?$/,
    (m, _name, env) => {
      const text = env?.quotes?.[Number(m[1])] ?? '';
      const cost = /^When this creature dies, you may pay ((?:\{\w\})+)\. If you do, return this card to the battlefield under your control\.$/.exec(text)?.[1];
      const its = cost && triggered(text, { type: 'dies', subject: SELF }, [node('may_pay', { cost, effects: [move(IT, 'battlefield', { under: YOU })] })]);
      return its
        ? [rule({ type: 'continuous', affected: SELF, keywords: [{ id: 'ability', text, abilities: [its] }], condition: cond('graveyard', { op: 'ge', n: 7 }) }, m[0]!)]
        : null;
    },
  ],
  // Crown of Convergence.
  [
    /^As long as the top card of your library is a creature card, creatures you control that share a color with that card get \+1\/\+1\.$/,
    (m) => [
      rule({ type: 'continuous', affected: all(like({ ...CREATURE, controller: 'you', sharesColorWith: { ref: 'library_top' } })), power: 1, toughness: 1, condition: cond('top_card', { filter: CREATURE }) }, m[0]!),
    ],
  ],
  [
    /^((?:\{\w\})+): Put the top card of your library on the bottom of your library\.$/,
    (m) => [as(`${m[1]}: Draw a card.`, () => ({ effects: [move(ref({ ref: 'library_top' }), 'library', { position: 'bottom' })] }), m[0]!)],
  ],
  // Shapeshifter.
  [
    /^~'s power is equal to the last chosen number and its toughness is equal to (\d+) minus that number\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, setPower: { kind: 'chosen_number' }, setToughness: { kind: 'chosen_number', times: -1, plus: Number(m[1]) }, setLayer: '7a' }, m[0]!)],
  ],
  // Nameless Race.
  [
    /^As ~ enters, pay any amount of life\. The amount you pay can't be more than the total number of (\w+) nontoken permanents your opponents control plus the total number of \1 cards in their graveyards\.$/,
    (m) => {
      const colors = [COLOR[m[1]!]];
      const most = { kind: 'sum', parts: [{ kind: 'count', filter: { controller: 'opponent', token: false, colors } }, { kind: 'count', filter: { zone: 'graveyard', owner: 'opponent', colors } }] };
      return colors[0]
        ? [rule({ type: 'as_enters', choice: 'do', effects: [node('note_number', { amount: 0 }), node('may_pay', { cost: '', lifeX: true, maxX: most, effects: [node('note_number', { amount: 'X' })] })] }, m[0]!)]
        : null;
    },
  ],
  // Sheltered Valley.
  [
    /^If ~ would enter, instead sacrifice each other permanent named (.+) you control, then put ~ onto the battlefield\.$/,
    (m, name) => [
      rule({ type: 'as_enters', choice: 'do', effects: [node('sacrifice', { what: all(like({ controller: 'you', other: true, name: m[1] === '~' ? name : m[1]! })) })] }, m[0]!),
    ],
  ],
  // Stangg.
  [
    /^When ~ enters, (create .+ creature token)\. Exile that token when ~ leaves the battlefield\. Sacrifice ~ when that token leaves the battlefield\.$/,
    (m) => {
      const its = all(like({ createdWithSource: true, token: true }));
      return [
        `When ~ enters, ${m[1]}.`,
        triggered('Exile that token when ~ leaves the battlefield.', { type: 'leaves', subject: SELF }, [move(its, 'exile')]),
        triggered('Sacrifice ~ when that token leaves the battlefield.', { type: 'leaves', subject: its }, [node('sacrifice', { what: SELF })]),
      ];
    },
  ],
  // Essence Leak.
  [
    /^As long as enchanted permanent is (\w+) or (\w+), it has QUOTED_(\d+)\.?$/,
    (m, _name, env) => {
      const text = env?.quotes?.[Number(m[3])] ?? '';
      if (!COLOR[m[1]!] || !COLOR[m[2]!] || !/^At the beginning of your upkeep, sacrifice this permanent unless you pay its mana cost\.$/.test(text)) return null;
      const its = triggered(text, { type: 'phase', step: 'upkeep', whose: 'you' }, [node('unless_pays', { payer: YOU, cost: '', costOf: SELF, effects: [node('sacrifice', { what: SELF })] })]);
      return [rule({ type: 'continuous', affected: ATTACHED, keywords: [{ id: 'ability', text, abilities: [its] }], condition: isA(ATTACHED, { colors: [COLOR[m[1]!], COLOR[m[2]!]] }) }, m[0]!)];
    },
  ],
  // Hiveheart Shaman.
  [
    /^Whenever ~ attacks, you may search your library for a basic land card that doesn't share a land type with a land you control, put that card onto the battlefield, then shuffle\.$/,
    (m) => [
      triggered(m[0]!, { type: 'attacks', subject: SELF }, [
        node('may', { effects: [node('search', { filter: { zone: 'library', owner: 'you', types: ['Land'], supertypes: ['Basic'], landTypeNotYours: true }, amount: 1, to: 'battlefield' })] }),
      ]),
    ],
  ],
  // Chromatic Armor.
  [
    /^Prevent all damage that would be dealt to enchanted creature by sources of the last chosen color\.$/,
    (m) => [rule({ type: 'prevent_damage', damage: { objects: { sourceAttachedTo: true }, by: { chosenColor: true } } }, m[0]!)],
  ],
  // Mirror Golem.
  [
    /^~ has protection from (each of the exiled card's card types)\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, keywords: [{ id: 'protection', text: m[1]! }] }, m[0]!)],
  ],
  // All Good Things...
  [
    /^IV — If all cards exiled with ~ share a card type, (.+)$/,
    (m) => [as(`IV — ${m[1]!.replace(/^\w/, (c) => c.toUpperCase())}`, (a) => (a.kind === 'triggered' ? { effects: [when(cond('alike', { of: EXILED_WITH, by: 'card_type', all: true }), a.effects)] } : false), m[0]!)],
  ],
  // Power Leak, Errant Minion.
  [
    /^At the beginning of the upkeep of enchanted (enchantment|creature)'s controller, that player may pay any amount of mana\. ~ deals (\d) damage to that player\. Prevent X of that damage, where X is the amount of mana that player paid this way\.$/,
    (m) => [
      as(
        `At the beginning of the upkeep of enchanted ${m[1]}'s controller, ~ deals ${m[2]} damage to that player.`,
        (a) =>
          a.kind === 'triggered'
            ? { effects: [node('may_pay', { payer: PLAYER, cost: '{X}', maxX: Number(m[2]), effects: [node('prevent', { amount: 'X', to: PLAYER, by: SELF })] }), ...a.effects] }
            : false,
        m[0]!,
      ),
    ],
  ],
  // Chromatic Armor: X is what is on it, so that many is what it costs.
  [
    /^\{X\}: Put a (\w+) counter on ~ and choose a color\. X is the number of \1 counters on ~\.$/,
    (m) => [
      as(
        `{0}: Put a ${m[1]} counter on ~.`,
        (a) =>
          a.kind === 'activated'
            ? { effects: [...a.effects, node('choose_value', { choice: 'color' })], costReduction: { amount: 1, more: true, per: { kind: 'counters', of: SELF, counter: m[1]! } } }
            : false,
        m[0]!,
      ),
    ],
  ],
  // Gurzigost.
  [
    /^At the beginning of your upkeep, sacrifice ~ unless you put (\w+) cards from your graveyard on the bottom of your library\.$/,
    (m) => [
      triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'you' }, [
        node('unless_does', {
          payer: YOU,
          action: [choose(all(like({ zone: 'graveyard', owner: 'you' })), { amount: num(m[1]!)! }), move(CREATED, 'library', { position: 'bottom', order: 'any' })],
          effects: [node('sacrifice', { what: SELF })],
        }),
      ]),
    ],
  ],
  // Rapid Fire.
  [/^Cast (?:this spell|~) only before blockers are declared\.$/, (m) => [rule({ type: 'cast_restriction', during: 'before_combat' }, m[0]!)]],
  // Seraph, Krovikan Vampire.
  [
    /^At the beginning of each end step, if a creature dealt damage by ~ this turn died, put that card onto the battlefield under your control\. Sacrifice it when you lose control of ~\.$/,
    (m) => [
      triggered(
        m[0]!,
        { type: 'phase', step: 'end', whose: 'each' },
        [
          node('for_each', {
            objects: all(like({ zone: 'graveyard', putThereThisTurn: 'battlefield', damagedBySource: true })),
            effects: [when(cond('is', { of: AFFECTED, filter: CREATURE, was: true }), [move(AFFECTED, 'battlefield', { under: YOU })])],
          }),
          ...lostWith(),
        ],
        { condition: amountIs({ kind: 'count', filter: { zone: 'graveyard', putThereThisTurn: 'battlefield', damagedBySource: true } }, 'ge', 1) },
      ),
    ],
  ],
  [
    /^Whenever a creature dealt damage by ~ this turn dies, put that card onto the battlefield under your control at the beginning of the next end step\. Sacrifice the creature when you lose control of ~\.$/,
    (m) => [
      triggered(m[0]!, { type: 'dies', subject: all(like({ ...CREATURE, damagedBySource: true })) }, [
        node('delayed', { step: 'end', effects: [move(IT, 'battlefield', { under: YOU }), ...lostWith()] }),
      ]),
    ],
  ],
];
/** "Sacrifice the creature when you lose control of ~." */
function lostWith(): EffectNode[] {
  const ability = triggered('Sacrifice the creature when you lose control of ~.', { type: 'control_lost', subject: SELF }, [node('sacrifice', { what: all(like({ those: MOVED })) })]);
  return [node('turn_trigger', { until: 'game', once: true, ability })];
}
/** CR 702.63a. */
function vanishing(): object {
  return {
    id: 'vanishing',
    abilities: [
      triggered('Vanishing', { type: 'phase', step: 'upkeep', whose: 'you' }, [node('remove_counters', { what: SELF, counter: 'time', amount: 1 })], { condition: cond('counters', { of: SELF, counter: 'time', min: 1 }) }),
      triggered('Vanishing', { type: 'last_counter_removed', counter: 'time' }, [node('sacrifice', { what: SELF })]),
    ],
  };
}

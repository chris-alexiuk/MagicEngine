import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import { as } from './brink.js';
import { aimed, like, said, stat, when } from './loose.js';
import { Binder } from './binder.js';
import { all, choose, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, LOOKED, MOVED, node, rule, SELF, triggered } from './rarer.js';
import { CREATED, move, YOU, type Reader } from './whole.js';

/** Back at the top of the list: the most played cards that were left, one part of the engine at a time. */

const ref = (x: object): Ref => x as unknown as Ref;
const T = (index: number): Ref => ({ ref: 'target', index });
const EXILED_WITH = ref({ ref: 'exiled_with' });
const EXILED = ref({ ref: 'exiled_this_way' });
const PICKED = ref({ ref: 'picked' });
const PLAYER: Ref = { ref: 'trigger_player' };
const OPPONENTS: Ref = { ref: 'players', who: 'opponents' };
const CHOSEN = ref({ ref: 'chosen_opponent' });
const COLOR: Record<string, string> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
const isA = (of: Ref, filter: object) => cond('is', { of, filter });
const both = (...all_: object[]) => cond('and', { all: all_ });
/** An ability that something has, said in quotes. */
const having = (text: string, its: AbilityNode, more: object = {}): object => ({ id: 'ability', text, ...more, abilities: [its] });
const quoteOf = (env: { quotes?: string[] } | null | undefined, n: string): string => env?.quotes?.[Number(n)] ?? '';
/** Duplicant. */
const LAST = { ref: 'last_exiled_with', filter: CREATURE };

export const ATLAS: Reader[] = [
  // Lifestream's Blessing.
  [
    /^Draw X cards, where X is the greatest power among creatures you controlled as you cast (?:~|this spell)\. If (?:~|this spell) was cast from exile, you gain twice X life\.$/,
    () => {
      const most = { kind: 'controlled_at_cast', filter: { controller: 'you', ...CREATURE }, stat: 'power' };
      return [node('draw', { amount: most, who: YOU }), when(cond('cast_by_you', { anyone: true, from: 'exile' }), [node('gain_life', { amount: { ...most, times: 2 }, who: YOU })])];
    },
  ],
  // Ensnared by the Mara.
  [
    /^(?:Each opponent faces a villainous choice — )?They exile cards from the top of their library until they exile a nonland card, then you may cast that card without paying its mana cost, or that player exiles the top (\w+) cards of their library and ~ deals damage equal to the total mana value of those exiled cards to that player\.$/,
    (m) => [
      node('for_each', {
        players: OPPONENTS,
        effects: [
          node('choose_one', {
            villainous: true,
            chooser: EACH,
            labels: ['Exile cards until you exile a nonland card, which they may cast', `Exile the top ${m[1]} cards and be dealt their total mana value`],
            options: [
              [node('exile_until', { amount: 1, filter: { notTypes: ['Land'] }, who: EACH }), node('cast_free', { what: CREATED })],
              [node('exile_top', { amount: num(m[1]!)!, who: EACH }), node('deal_damage', { amount: { kind: 'count_of', of: CREATED, stat: 'mana_value' }, to: EACH })],
            ],
          }),
        ],
      }),
    ],
  ],
  // Benthic Anomaly.
  [
    /^For each opponent, choose a creature that player controls\. Create a token that's a copy of one of those creatures, except its power is equal to the total power of those creatures, its toughness is equal to the total toughness of those creatures, and it's a colorless Eldrazi creature\.$/,
    () => {
      const total = (s: string) => ({ kind: 'count_of', of: PICKED, stat: s });
      return [
        node('for_each', { players: OPPONENTS, effects: [choose(all(like({ ...CREATURE, controlledBy: EACH })), { amount: 1, mark: true })] }),
        choose(PICKED, { amount: 1 }),
        node('create_token', { amount: 1, copyOf: CREATED, who: YOU, except: { power: total('power'), toughness: total('toughness'), colors: [], setCreatureTypes: ['Eldrazi'] } }),
      ];
    },
  ],
  // The Great Synthesis.
  [
    /^You have no maximum hand size for as long as you control ~\.$/,
    () => [node('player_effect', { rule: 'no_max_hand_size', who: YOU, until: 'source_controlled' })],
  ],
  // Bigger on the Inside: with a target, so no mana ability (CR 605.1a).
  [
    /^Target player adds two mana of any one color\. The next spell they cast this turn has cascade\.$/,
    (_m, b) => {
      const next = said('The next spell you cast this turn has cascade', b.clone());
      return next && [node('players_do', { players: aimed(b, { what: 'player', text: 'target player' }), effects: [node('add_mana', { anyColor: 2, allOne: true }), ...next] })];
    },
  ],
  // Tempt with Mayhem.
  [
    /^Choose target instant or sorcery spell\. Each opponent may copy that spell and may choose new targets for the copy they control\. You copy that spell once plus an additional time for each opponent who copied the spell this way\. You may choose new targets for the copies you control\.$/,
    (_m, b) => {
      const what = aimed(b, { what: 'object', filter: { zone: 'stack', types: ['Instant', 'Sorcery'] }, text: 'target instant or sorcery spell' });
      const copies = [node('copy_spell', { what, newTargets: true })];
      return [node('tempting_offer', { theirs: copies, mine: copies }), ...copies];
    },
  ],
  // Green Sun's Twilight.
  [
    /^Reveal the top X plus one cards of your library\. Choose a creature card and\/or a land card from among them\. Put those cards into your hand and the rest on the bottom of your library in a random order\. If X is (\d+) or more, instead put the chosen cards onto the battlefield or into your hand and the rest on the bottom of your library in a random order\.$/,
    (m) => [
      node('look_at_top', { amount: { kind: 'x', plus: 1 }, who: YOU, reveal: true }),
      choose(LOOKED, { each: [CREATURE, { types: ['Land'] }], optional: true, amount: 2, mark: true }),
      when(
        amountIs({ kind: 'x' }, 'ge', Number(m[1])),
        [
          node('for_each', {
            objects: PICKED,
            effects: [node('choose_one', { chooser: YOU, labels: ['Onto the battlefield', 'Into your hand'], options: [[move(ref({ ref: 'affected' }), 'battlefield')], [move(ref({ ref: 'affected' }), 'hand')]] })],
          }),
        ],
        [move(PICKED, 'hand')],
      ),
      move(ref({ ref: 'among', of: LOOKED, filter: { zone: 'library' } }), 'library', { position: 'bottom', order: 'random' }),
    ],
  ],
  // The Tenth Doctor.
  [
    /^Exile cards from the top of your library until you exile a nonland card\. Put (\w+) time counters on it\. If it doesn't have suspend, it gains suspend\.$/,
    (m) => [node('exile_until', { amount: 1, filter: { notTypes: ['Land'] }, who: YOU }), node('add_counters', { what: CREATED, counter: 'time', amount: num(m[1]!)!, gainSuspend: true })],
  ],
  // Shelob, Dread Weaver.
  [
    /^Put target creature card with mana value X exiled with ~ onto the battlefield tapped under your control\.$/,
    (_m, b) => {
      const what = aimed(b, { what: 'object', filter: { zone: 'exile', exiledWithSource: true, ...CREATURE, manaValue: { op: 'eq', n: 'X' } }, text: 'target creature card with mana value X exiled with it' });
      return [move(what, 'battlefield', { tapped: true, under: YOU })];
    },
  ],
  // Emergent Ultimatum.
  [
    /^Search your library for up to (\w+) monocolored cards with different names and exile them\. An opponent chooses one of those cards\. Shuffle that card into your library\. You may cast the other cards without paying their mana costs\. Exile ~\.$/,
    (m) => [
      node('search', { filter: { zone: 'library', owner: 'you', monocolored: true }, amount: num(m[1]!)!, upTo: true, distinct: true, to: 'exile' }),
      node('choose_opponent'),
      choose(EXILED, { amount: 1, chooser: CHOSEN }),
      move(CREATED, 'library'),
      node('shuffle', { who: YOU }),
      node('cast_among_free', { what: ref({ ref: 'among', of: EXILED, filter: { zone: 'exile' } }) }),
      move(SELF, 'exile'),
    ],
  ],
  // Nissa, Steward of Elements.
  [
    /^Look at the top card of your library\. If it's a land card or a creature card with mana value less than or equal to the number of loyalty counters on ~, you may put that card onto the battlefield\.$/,
    () => [
      node('look_at_top', { amount: 1, who: YOU }),
      when(isA(LOOKED, { anyOf: [{ types: ['Land'] }, { ...CREATURE, manaValue: { op: 'le', n: { kind: 'counters', of: SELF, counter: 'loyalty' } } }] }), [node('may', { effects: [move(LOOKED, 'battlefield')] })]),
    ],
  ],
  // Wand of Wonder: with the row of its table read in place of X.
  [
    /^Each opponent exiles cards from the top of their library until they exile an instant or sorcery card, then shuffles the rest into their library\. You may cast up to (\w+) instant and\/or sorcery spells from among cards exiled this way without paying their mana costs\.$/,
    (m) => {
      const such = { types: ['Instant', 'Sorcery'] };
      const amount = num(m[1]!);
      if (typeof amount !== 'number') return null;
      return [
        node('for_each', {
          players: OPPONENTS,
          effects: [
            node('exile_until', { amount: 1, filter: such, who: EACH }),
            move(ref({ ref: 'among', of: MOVED, filter: { otherThan: CREATED } }), 'library', { position: 'shuffle' }),
          ],
        }),
        node('cast_among_free', { what: ref({ ref: 'among', of: EXILED, filter: { zone: 'exile', ...such } }), amount }),
      ];
    },
  ],
  // The Deck of Many Things.
  [
    /^Put a creature card from any graveyard onto the battlefield under your control\. When that creature dies, its owner loses the game\.$/,
    () => {
      const doom = triggered('When that creature dies, its owner loses the game.', { type: 'dies', subject: all(like({ those: MOVED })) }, [node('game_result', { result: 'lose', who: ref({ ref: 'owner_of', of: IT }) })]);
      return [choose(all({ zone: 'graveyard', ...CREATURE }), { amount: 1, then: [move(CREATED, 'battlefield', { under: YOU }), node('turn_trigger', { until: 'game', once: true, ability: doom })] })];
    },
  ],
  // Selective Obliteration.
  [
    /^Each player chooses a color\. Then exile each permanent unless it's colorless or it's only the color its controller chose\.$/,
    () => [
      node('for_each', {
        players: { ref: 'players', who: 'each' },
        effects: [
          node('players_do', { players: EACH, effects: [node('choose_value', { choice: 'color' })] }),
          choose(all(like({ controlledBy: EACH, colors: Object.values(COLOR), except: { chosenColor: true, monocolored: true } })), { amount: 999, mark: true }),
        ],
      }),
      move(PICKED, 'exile'),
    ],
  ],
  // Goldberry, River-Daughter.
  [
    /^Move a counter of each kind not on ~ from another target permanent you control onto ~\.$/,
    (_m, b) => [node('move_counters', { from: aimed(b, { what: 'object', filter: { controller: 'you', other: true }, text: 'another target permanent you control' }), to: SELF, counter: 'missing', amount: 1 })],
  ],
  [
    /^Move one or more counters from ~ onto another target permanent you control\. If you do, draw a card\.$/,
    (_m, b) => {
      const to = aimed(b, { what: 'object', filter: { controller: 'you', other: true }, text: 'another target permanent you control' });
      return [
        when(isA(SELF, { counter: 'any' }), [
          node('move_counters', { from: SELF, to, counter: 'any', amount: 1 }),
          node('move_counters', { from: SELF, to, amount: 'any' }),
          node('draw', { amount: 1, who: YOU }),
        ]),
      ];
    },
  ],
];

export const ATLAS_LINES: OtherWords[] = [
  // Sokrates, Athenian Teacher.
  [
    /^(.*\{T\}: )Until end of turn, target creature gains QUOTED_(\d+)\.?$/,
    (m, _name, env) => {
      const text = quoteOf(env, m[2]!);
      if (!/^If this creature would deal combat damage to a player, prevent that damage\. This creature's controller and that player each draw half that many cards, rounded down\.$/.test(text)) return null;
      const half = { kind: 'event', half: 'down' };
      const its = rule(
        {
          type: 'prevent_damage',
          damage: { by: { isSource: true }, players: 'each', combat: true },
          then: [node('draw', { amount: half, who: ref({ ref: 'controller_of', of: SELF }) }), node('draw', { amount: half, who: PLAYER })],
        },
        text,
      );
      return [
        as(`${m[1]}Target creature gains flying until end of turn.`, (a) => (a.kind === 'activated' ? { effects: [node('modify', { what: T(0), until: 'eot', keywords: [having(text, its, { holds: true })] })] } : false), m[0]!),
      ];
    },
  ],
  // Sin, Unending Cataclysm.
  [
    /^As ~ enters, remove all counters from any number of artifacts, creatures, and enchantments\. ~ enters with X (\S+) counters on it, where X is twice the number of counters removed this way\.$/,
    (m) => {
      const such = { counter: 'any', types: ['Artifact', 'Creature', 'Enchantment'] };
      return [
        rule(
          {
            type: 'as_enters',
            choice: 'do',
            effects: [
              choose(all(like(such)), {
                optional: true,
                then: [node('add_counters', { what: SELF, counter: m[1]!, amount: { kind: 'counters_among', filter: { those: CREATED }, times: 2 } }), node('remove_counters', { what: CREATED, amount: 'all' })],
              }),
            ],
          },
          m[0]!,
        ),
      ];
    },
  ],
  // Mechtitan Core.
  [
    /^(\{\d\}), Exile ~ and four other artifact creatures and\/or Vehicles you control: (Create .+ that's all colors\.) When that token leaves the battlefield, return all cards exiled with ~ except (?:this card|~) to the battlefield tapped under their owners' control\.$/,
    (m) => [
      as(
        `${m[1]}, Exile ~: ${m[2]}`,
        (a) =>
          a.kind === 'activated'
            ? {
                cost: {
                  ...a.cost,
                  other: [
                    ...((a.cost as { other?: object[] }).other ?? []),
                    { type: 'exile_cards', amount: 4, from: 'battlefield', filter: { controller: 'you', other: true, anyOf: [{ allTypes: ['Artifact', 'Creature'] }, { subtypes: ['Vehicle'] }] } },
                  ],
                } as never,
                effects: [
                  choose(EXILED_WITH, { amount: 999, mark: true }),
                  ...a.effects,
                  node('turn_trigger', {
                    until: 'game',
                    once: true,
                    ability: triggered('When that token leaves the battlefield, return those cards to the battlefield tapped.', { type: 'leaves', subject: all(like({ those: CREATED })) }, [
                      move(all({ zone: 'exile', those: PICKED }), 'battlefield', { tapped: true }),
                    ]),
                  }),
                ],
              }
            : false,
        m[0]!,
      ),
    ],
  ],
  // Firkraag, Cunning Instigator.
  [
    /^Whenever a creature deals combat damage to one of your opponents, if that creature had to attack this combat, (.+)$/,
    (m) => [
      as(
        `Whenever a creature deals combat damage to an opponent, ${m[1]!.replace(/^you put (.+) and you draw a card\.$/, 'put $1. Draw a card.')}`,
        (a) => (a.kind === 'triggered' ? { trigger: { type: 'deals_combat_damage', subject: all(like({ ...CREATURE, hadToAttack: true })), to: 'opponent' } as never } : false),
        m[0]!,
      ),
    ],
  ],
  [
    /^Whenever one or more (\w+) you control attack an opponent, goad target creature that player controls\.$/,
    (m) => [
      triggered(m[0]!, { type: 'you_attack', perPlayer: true, filter: { subtypes: [m[1]!.replace(/s$/, '')] } }, [node('goad', { what: T(0) })], {
        targets: [{ what: 'object', filter: { ...CREATURE, controlledBy: PLAYER }, text: 'target creature that player controls' }] as never,
      }),
    ],
  ],
  // Dragon's Fire.
  [
    /^As an additional cost to cast (?:~|this spell), you may reveal an? (\w+) card from your hand or choose an? \1 you control\.$/,
    (m) => [rule({ type: 'cast_option', id: 'behold', kind: 'additional', cost: { other: [{ type: 'behold', amount: 1, filter: { subtypes: [m[1]!] } }] } }, m[0]!)],
  ],
  [
    /^~ deals (\d+) damage to target creature or planeswalker\. If you revealed an? (\w+) card or chose an? \2 as you cast (?:~|this spell), ~ deals damage equal to the power of that card or creature instead\.$/,
    (m) => [
      as(
        `~ deals ${m[1]} damage to target creature or planeswalker.`,
        (a) => {
          const hit = a.kind === 'spell' && a.effects.length === 1 ? a.effects[0]! : null;
          return hit?.type === 'deal_damage' ? { effects: [when(cond('paid', { cost: 'behold' }), [{ ...hit, amount: { kind: 'cost_lki', cost: 'revealed', stat: 'power' } } as unknown as EffectNode], [hit])] } : false;
        },
        m[0]!,
      ),
    ],
  ],
  // Soul Immolation.
  [
    /^As an additional cost to cast (?:~|this spell), blight X\. X can't be greater than the greatest toughness among creatures you control\.$/,
    (m) => [
      rule({ type: 'additional_cost', cost: { type: 'blight', amount: 'X' } }, m[0]!),
      rule({ type: 'x_range', max: { kind: 'greatest', stat: 'toughness', filter: { controller: 'you', ...CREATURE } } }, m[0]!),
    ],
  ],
  // Angelic Arbiter.
  [
    /^Each opponent who cast a spell this turn can't attack with creatures\.$/,
    (m) => [rule({ type: 'continuous', affected: all(like({ ...CREATURE, controller: 'opponent' })), rules: ['cant_attack'], condition: amountIs({ kind: 'spells_cast_this_turn', player: { ref: 'turn_player' } }, 'ge', 1) }, m[0]!)],
  ],
  [/^Each opponent who attacked with a creature this turn can't cast spells\.$/, (m) => [rule({ type: 'cast_prohibition', who: 'opponents', during: 'they_attacked' }, m[0]!)]],
  // The Master, Multiplied.
  [
    /^Triggered abilities you control can't cause you to sacrifice or exile creature tokens you control\.$/,
    (m) => [rule({ type: 'player_rule', who: 'you', rule: 'tokens_stay' }, m[0]!)],
  ],
  // Perplexing Chimera.
  [
    /^Whenever an opponent casts a spell, you may exchange control of ~ and that spell\. If you do, you may choose new targets for the spell\.$/,
    (m) => [
      triggered(m[0]!, { type: 'cast', who: 'opponent', filter: {} }, [
        node('may_do', { effects: [node('exchange_control', { what: [SELF, IT] })], then: [node('retarget', { what: IT })] }),
      ]),
    ],
  ],
  // Hot Pursuit.
  [
    /^(When ~ enters, suspect target creature an opponent controls\.) As long as ~ remains on the battlefield, that creature is also goaded\.$/,
    (m) => [as(m[1]!, (a) => (a.kind === 'triggered' ? { effects: [...a.effects, node('modify', { what: T(0), until: 'source_present', combat: { goaded: true } })] } : false), m[0]!)],
  ],
  [
    /^At the beginning of combat on your turn, if two or more players have lost the game, gain control of all goaded and\/or suspected creatures until end of turn\. Untap them\. They gain haste until end of turn\.$/,
    (m) => {
      const such = all(like({ ...CREATURE, anyOf: [{ goaded: true }, { suspected: true }] }));
      return [
        triggered(
          m[0]!,
          { type: 'phase', step: 'beginning_of_combat', whose: 'you' },
          [choose(such, { amount: 999, mark: true }), node('gain_control', { what: PICKED, until: 'eot' }), node('untap', { what: PICKED }), node('modify', { what: PICKED, until: 'eot', keywords: [{ id: 'haste' }] })],
          { condition: amountIs({ kind: 'players', lostGame: true }, 'ge', 2) },
        ),
      ];
    },
  ],
  // Primordial Mist.
  [
    /^Exile a face-down permanent you control face up: You may play that card this turn\.$/,
    (m) => [
      as(
        'Exile a creature you control: Draw a card.',
        () => ({
          cost: { other: [{ type: 'exile_cards', amount: 1, from: 'battlefield', filter: { controller: 'you', faceDown: true } }] } as never,
          effects: [node('grant_play', { what: EXILED_WITH, mode: 'play', until: 'eot' })],
        }),
        m[0]!,
      ),
    ],
  ],
  // Wretched Bonemass.
  [
    /^~'s power and toughness are each equal to the total power of the exiled cards used to craft it\.$/,
    (m) => {
      const n = { kind: 'total_power', filter: { zone: 'exile', exiledWithSource: true } };
      return [rule({ type: 'continuous', affected: SELF, setPower: n, setToughness: n, setLayer: '7a' }, m[0]!)];
    },
  ],
  [
    /^~ has (\w+) as long as an exiled card used to craft it has \1\. The same is true for (.+)\.$/,
    (m) => {
      const only = [m[1]!, ...m[2]!.split(/, (?:and )?/)].map((k) => k.replace(/ /g, '_'));
      return [rule({ type: 'continuous', affected: SELF, abilitiesOf: EXILED_WITH, only }, m[0]!)];
    },
  ],
  // Yidaro, Wandering Monster.
  [
    /^When you cycle ~, shuffle it into your library from your graveyard\. If you've cycled a card named (.+) (\w+) or more times this game, put it onto the battlefield from your graveyard instead\.$/,
    (m, name) => [
      as(
        'When you cycle ~, draw a card.',
        (a) => {
          const often = amountIs({ kind: 'cycled_this_game', name: m[1] === '~' ? name : m[1]! }, 'ge', num(m[2]!)!);
          const here = isA(SELF, { zone: 'graveyard' });
          return a.kind === 'triggered' ? { effects: [when(here, [when(often, [move(SELF, 'battlefield')], [move(SELF, 'library', { position: 'shuffle' })])])] } : false;
        },
        m[0]!,
      ),
    ],
  ],
  // Gollum, Obsessed Stalker.
  [
    /^At the beginning of your end step, each opponent dealt combat damage this game by a creature named (.+) loses life equal to the amount of life you gained this turn\.$/,
    (m, name) => [
      triggered(m[0]!, { type: 'phase', step: 'end', whose: 'you' }, [
        node('lose_life', { amount: { kind: 'life_this_turn', who: 'you' }, who: { ref: 'players', who: 'opponents', hitByNamed: m[1] === '~' ? name : m[1]! } }),
      ]),
    ],
  ],
  // Ojer Axonil, Temple of Power.
  [
    /^If a (\w+) source you control would deal an amount of noncombat damage less than ~'s power to an opponent, that source deals damage equal to ~'s power instead\.$/,
    (m) =>
      COLOR[m[1]!]
        ? [rule({ type: 'replace_quantity', event: 'damage', op: 'raise', n: stat(SELF, 'power'), damage: { by: { controller: 'you', colors: [COLOR[m[1]!]] }, combat: false, players: 'opponents' } }, m[0]!)]
        : null,
  ],
  [
    /^((?:\{\w\})+), \{T\}: Transform ~\. Activate only if (\w+) sources you controlled dealt (\d+) or more noncombat damage this turn and only as a sorcery\.$/,
    (m) =>
      COLOR[m[2]!]
        ? [
            as(
              `${m[1]}, {T}: Transform ~. Activate only as a sorcery.`,
              () => ({ activateIf: amountIs({ kind: 'damage_sources', stat: 'damage', combat: false, filter: { controller: 'you', colors: [COLOR[m[2]!]] } }, 'ge', Number(m[3])) }),
              m[0]!,
            ),
          ]
        : null,
  ],
  // Unbound Flourishing.
  [
    /^Whenever you cast a permanent spell with a mana cost that contains \{X\}, double the value of X\.$/,
    (m) => [triggered(m[0]!, { type: 'cast', who: 'you', filter: { types: ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'], xInCost: true } }, [node('double_x', { what: IT })])],
  ],
  [
    /^Whenever you cast an instant or sorcery spell or activate an ability, if that spell's mana cost or that ability's activation cost contains \{X\}, copy that spell or ability\. You may choose new targets for the copy\.$/,
    (m) => [
      triggered(m[0]!, { type: 'either', of: [{ type: 'cast', who: 'you', filter: { types: ['Instant', 'Sorcery'], xInCost: true } }, { type: 'activate', who: 'you', xCost: true }] }, [
        node('copy_spell', { what: IT, newTargets: true }),
      ]),
    ],
  ],
  // Magus Lucea Kane.
  [
    /^\{T\}: Add ((?:\{\w\})+)\. When you next cast a spell with \{X\} in its mana cost or activate an ability with \{X\} in its activation cost this turn, copy that spell or ability\. You may choose new targets for the copy\.$/,
    (m) => [
      as(
        `{T}: Add ${m[1]}.`,
        (a) => {
          const next = triggered(m[0]!, { type: 'either', of: [{ type: 'cast', who: 'you', filter: { xInCost: true } }, { type: 'activate', who: 'you', xCost: true }] }, [node('copy_spell', { what: IT, newTargets: true })]);
          return a.kind === 'activated' ? { effects: [...a.effects, node('turn_trigger', { until: 'eot', once: true, ability: next })] } : false;
        },
        m[0]!,
      ),
    ],
  ],
  // Gogo, Master of Mimicry.
  [
    /^\{X\}\{X\}, \{T\}: Copy target activated or triggered ability you control X times\. You may choose new targets for the copies\. This ability can't be copied and X can't be 0\.$/,
    (m) => [
      as(
        '{X}{X}, {T}: Copy target activated or triggered ability you control. You may choose new targets for the copy.',
        (a) => (a.kind === 'activated' ? { xMin: 1, effects: [node('cant_be_copied'), ...a.effects.map((e) => (e.type === 'copy_spell' ? { ...e, amount: 'X' } : e))] } : false),
        m[0]!,
      ),
    ],
  ],
  // Mari, the Killing Quill.
  [
    /^(.+ you control have deathtouch) and QUOTED_(\d+)\.?$/,
    (m, _name, env) => {
      const text = quoteOf(env, m[2]!);
      if (!env || text !== 'Whenever this creature deals combat damage to a player, you may remove a hit counter from a card that player owns in exile. If you do, draw a card and create two Treasure tokens.') return null;
      const hit = { zone: 'exile', ownedBy: PLAYER, counter: 'hit' };
      const gets = said('Draw a card and create two Treasure tokens', new Binder(env));
      const its = gets && triggered(text, { type: 'deals_combat_damage', subject: SELF, to: 'player' }, [
        when(amountIs({ kind: 'count_of', of: all(like(hit)) }, 'ge', 1), [
          node('may_do', { effects: [choose(all(like(hit)), { amount: 1, then: [node('remove_counters', { what: CREATED, counter: 'hit', amount: 1 })] })], then: gets }),
        ]),
      ]);
      return (
        its && [
          as(`${m[1]}.`, (a) => (a.kind === 'static' ? { effect: { ...a.effect, keywords: [...((a.effect as unknown as { keywords?: object[] }).keywords ?? []), having(text, its)] } as never } : false), m[0]!),
        ]
      );
    },
  ],
  // Duplicant.
  [
    /^As long as a card exiled with ~ is a creature card, ~ has the power, toughness, and creature types of the last creature card exiled with it\. It's still a Shapeshifter\.$/,
    (m) => [
      rule(
        {
          type: 'continuous',
          affected: SELF,
          setPower: stat(ref(LAST), 'power'),
          setToughness: stat(ref(LAST), 'toughness'),
          creatureTypes: { of: LAST, plus: ['Shapeshifter'] },
          condition: amountIs({ kind: 'count_of', of: EXILED_WITH, filter: CREATURE }, 'ge', 1),
        },
        m[0]!,
      ),
    ],
  ],
  // Oscorp Industries.
  [
    /^Mayhem$/,
    (m) => [{ ...rule({ type: 'play_pass', zones: ['graveyard'], own: true, lands: { isSource: true }, condition: isA(SELF, { putThereThisTurn: 'discarded' }) }, m[0]!), zone: 'graveyard' } as unknown as AbilityNode],
  ],
  // Sorcerer Class.
  [
    /^(Creatures you control) have QUOTED_(\d+)\.?$/,
    (m, _name, env) => {
      const text = quoteOf(env, m[2]!);
      const q = /^\{T\}: Add \{(\w)\} or \{(\w)\}\. Spend this mana only to cast an instant or sorcery spell or to gain a Class level\.$/.exec(text);
      if (!q) return null;
      const spend = { spells: { types: ['Instant', 'Sorcery'] }, marked: ['class_level'] };
      const its = { kind: 'activated', text, cost: { tap: true }, mana: true, effects: [node('add_mana', { options: [[q[1]], [q[2]]], spend })] } as unknown as AbilityNode;
      return [as(`${m[1]} have flying.`, (a) => (a.kind === 'static' ? { effect: { ...a.effect, keywords: [having(text, its)] } as never } : false), m[0]!)];
    },
  ],
  [
    /^Whenever you cast an instant or sorcery spell, that spell deals damage to each opponent equal to the number of instant and sorcery spells you've cast this turn\.$/,
    (m) => {
      const such = { types: ['Instant', 'Sorcery'] };
      return [triggered(m[0]!, { type: 'cast', who: 'you', filter: such }, [node('deal_damage', { amount: { kind: 'spells_cast_this_turn', filter: such, player: YOU }, from: IT, to: OPPONENTS })])];
    },
  ],
  // Neyith of the Dire Hunt.
  [
    /^Whenever one or more creatures you control fight or become blocked, (.+)$/,
    (m) => {
      const subject = all(like({ ...CREATURE, controller: 'you' }));
      return [
        as(
          `Whenever one or more creatures you control become blocked, ${m[1]}`,
          (a) => (a.kind === 'triggered' ? { trigger: { type: 'either', of: [{ type: 'did', what: 'fought', subject, batch: true }, { type: 'becomes_blocked', subject, batch: true }] } } : false),
          m[0]!,
        ),
      ];
    },
  ],
  [
    /^(At the beginning of combat on your turn, you may pay (?:\{[^}]+\})+\. If you do, double target creature's power until end of turn\.) That creature must be blocked this combat if able\.$/,
    (m) => [
      as(
        m[1]!,
        (a) => {
          const pay = a.kind === 'triggered' && a.effects.length === 1 && a.effects[0]!.type === 'may_pay' ? (a.effects[0] as EffectNode & { effects: EffectNode[] }) : null;
          return pay ? { effects: [{ ...pay, effects: [...pay.effects, node('modify', { what: T(0), until: 'eoc', combat: { mustBeBlocked: 'one' } })] } as EffectNode] } : false;
        },
        m[0]!,
      ),
    ],
  ],
  // Shinryu, Transcendent Rival.
  [/^As ~ transforms into .+, choose an opponent\.$/, (m) => [rule({ type: 'as_transforms', effects: [node('choose_opponent')] }, m[0]!)]],
  [
    /^When the chosen player loses the game, you win the game\.$/,
    (m) => [triggered(m[0]!, { type: 'did', what: 'lost_game', who: 'chosen' }, [when(cond('not', { cond: cond('player_is_you', { who: ref({ ref: 'chosen_player' }) }) }), [node('game_result', { result: 'win', who: YOU })])])],
  ],
  // Ramses, Assassin Lord.
  [
    /^Whenever a player loses the game, if they were attacked this turn by an? (\w+) you controlled, you win the game\.$/,
    (m) => [
      triggered(m[0]!, { type: 'did', what: 'lost_game', who: 'any' }, [node('game_result', { result: 'win', who: YOU })], { condition: cond('this_turn', { event: 'was_attacked_by', filter: { controller: 'you', subtypes: [m[1]!] } }) }),
    ],
  ],
  // Professor Hojo.
  [
    /^The first activated ability you activate during your turn that targets a creature you control costs \{(\d)\} less to activate\.$/,
    (m) => [
      rule({ type: 'ability_cost_reduction', amount: Number(m[1]), firstEachTurn: true, byYou: true, targets: { objects: { ...CREATURE, controller: 'you' } }, condition: cond('your_turn', { value: true }) }, m[0]!),
    ],
  ],
  [
    /^Whenever one or more creatures you control become the target of an activated ability, (.+)$/,
    (m) => [as(`Whenever a creature you control becomes the target of an ability, ${m[1]}`, (a) => (a.kind === 'triggered' ? { trigger: { ...a.trigger, targetedBy: 'activated_ability' } as never } : false), m[0]!)],
  ],
  // Faramir, Prince of Ithilien.
  [
    /^At the beginning of your end step, choose an opponent\. At the beginning of that player's next end step, you draw a card if they didn't attack you that turn\. Otherwise, (create .+)$/,
    (m, _name, env) => {
      const men = env && said(m[1]!, new Binder(env));
      return (
        men && [
          triggered(m[0]!, { type: 'phase', step: 'end', whose: 'you' }, [
            node('choose_opponent'),
            node('delayed', { step: 'end', whose: CHOSEN, effects: [when(cond('this_turn', { event: 'attacked_you', of: ref({ ref: 'turn_player' }) }), men, [node('draw', { amount: 1, who: YOU })])] }),
          ]),
        ]
      );
    },
  ],
  // Esper Terra.
  [
    /^(I, II, III — Create a token that's a copy of target nonlegendary enchantment you control\. It gains haste\.) If it's a Saga, put up to three lore counters on it\. (Sacrifice it at the beginning of your next end step\.)$/,
    (m) => [
      as(
        `${m[1]} ${m[2]}`,
        (a) => {
          const lore = when(isA(CREATED, { subtypes: ['Saga'] }), [node('choose_number', { min: 0, max: 3, effects: [node('add_counters', { what: CREATED, counter: 'lore', amount: 'X' })] })]);
          return a.kind === 'triggered' ? { effects: [...a.effects.slice(0, -1), lore, a.effects.at(-1)!] } : false;
        },
        m[0]!,
      ),
    ],
  ],
  [
    /^IV — Add ((?:\{\w\})+), ((?:\{\w\})+), ((?:\{\w\})+), ((?:\{\w\})+), and ((?:\{\w\})+)\. (Exile ~, then return it to the battlefield)( \(front face up\))?\.$/,
    (m) => [
      as(
        `IV — ${m[6]}${m[7] ?? ''}.`,
        (a) => (a.kind === 'triggered' ? { effects: [node('add_mana', { options: [m.slice(1, 6).flatMap((x) => [...x.matchAll(/\{(\w)\}/g)].map((y) => y[1]!))] }), ...a.effects] } : false),
        m[0]!,
      ),
    ],
  ],
  // Maralen, Fae Ascendant.
  [
    /^Once each turn, you may cast a spell with mana value less than or equal to the number of (.+) you control from among cards exiled with ~ this turn without paying its mana cost\.$/,
    (m, _name, env) => {
      const kinds = m[1]!.split(' and ').map((k) => (k === 'Elves' ? 'Elf' : k.replace(/ies$/, 'ie').replace(/s$/, '')));
      return env && kinds.length === 2
        ? [
            rule(
              { type: 'play_pass', zones: ['exile'], free: true, once: 'turn', spells: { exiledWithSource: true, exiledThisTurn: true, manaValue: { op: 'le', n: { kind: 'count', filter: { controller: 'you', subtypes: kinds } } } } },
              m[0]!,
            ),
          ]
        : null;
    },
  ],
  // Bloatfly Swarm.
  [
    /^If damage would be dealt to ~ while it has a (\S+) counter on it, prevent that damage, remove that many \1 counters from it, then give each player a rad counter for each \1 counter removed this way\.$/,
    (m) => [
      rule(
        {
          type: 'prevent_damage',
          damage: { objects: { isSource: true } },
          condition: cond('counters', { of: SELF, counter: m[1]!, min: 1 }),
          then: [
            node('get_counters', { who: { ref: 'players', who: 'each' }, counter: 'rad', amount: { kind: 'least', parts: [{ kind: 'event' }, { kind: 'counters', of: SELF, counter: m[1]! }] } }),
            node('remove_counters', { what: SELF, counter: m[1]!, amount: { kind: 'event' } }),
          ],
        },
        m[0]!,
      ),
    ],
  ],
  // Shelob, Dread Weaver.
  [
    /^((?:\{\w\})+), Put a creature card exiled with ~ into its owner's graveyard: (.+)$/,
    (m) => [
      as(
        `${m[1]}: ${m[2]}`,
        (a) => (a.kind === 'activated' ? { cost: { ...a.cost, other: [{ type: 'put_cards', amount: 1, filter: { ...CREATURE, exiledWithSource: true }, from: 'exile', to: 'graveyard' }] } as never } : false),
        m[0]!,
      ),
    ],
  ],
  // Mighty Servant of Leuk-o.
  [
    /^(Whenever ~ becomes crewed for the first time each turn), if it was crewed by exactly two creatures, (.+)$/,
    (m) => [
      as(
        `${m[1]}, ${m[2]}`,
        (a) => (a.kind === 'triggered' ? { trigger: { ...a.trigger, while: amountIs({ kind: 'count', filter: { ...CREATURE, crewedSource: true } }, 'eq', 2) } as never } : false),
        m[0]!,
      ),
    ],
  ],
  // Blitzball Stadium.
  [
    /^When ~ enters, support X\.$/,
    (m) => [as('When ~ enters, put a +1/+1 counter on each of up to X target creatures.', (a) => (a.kind === 'triggered' ? {} : false), m[0]!)],
  ],
  [
    /^(.+: Until end of turn, target creature gains )QUOTED_(\d+) and it can't be blocked this turn\.$/,
    (m, _name, env) => {
      const text = quoteOf(env, m[2]!);
      if (text !== 'Whenever this creature deals combat damage to a player, draw a card for each kind of counter on it.' && text !== 'Whenever this creature deals combat damage to a player, draw a card for each kind of counter on it') return null;
      const its = triggered(text, { type: 'deals_combat_damage', subject: SELF, to: 'player' }, [node('draw', { amount: { kind: 'counters_among', kinds: true, filter: { isSource: true } }, who: YOU })]);
      return [
        as(
          `${m[1]!.replace(' Until end of turn, target creature gains ', ' Target creature gains flying until end of turn.')}`,
          (a) => (a.kind === 'activated' ? { effects: [node('modify', { what: T(0), until: 'eot', keywords: [having(text, its)], rules: ['cant_be_blocked'] })] } : false),
          m[0]!,
        ),
      ];
    },
  ],
  // River Song's Diary.
  [
    /^Whenever a player casts an instant or sorcery spell from their hand, exile it instead of putting it into a graveyard as it resolves\.$/,
    (m) => [triggered(m[0]!, { type: 'cast', who: 'any', from: 'hand', filter: { types: ['Instant', 'Sorcery'] } }, [node('resolves_elsewhere', { what: IT, to: 'exile' })])],
  ],
  [
    /^At the beginning of your upkeep, if there are (\w+) or more cards exiled with ~, choose one of them at random\. You may cast it without paying its mana cost\.$/,
    (m) => {
      const those = { zone: 'exile', exiledWithSource: true };
      return [
        triggered(m[0]!, { type: 'phase', step: 'upkeep', whose: 'you' }, [choose(all(like(those)), { amount: 1, random: true }), node('cast_free', { what: CREATED })], {
          condition: amountIs({ kind: 'count', filter: those }, 'ge', num(m[1]!)!),
        }),
      ];
    },
  ],
  // Marchesa, Resolute Monarch.
  [
    /^At the beginning of your upkeep, if you haven't been dealt combat damage since your last turn, (.+)$/,
    (m) => [as(`At the beginning of your upkeep, ${m[1]}`, (a) => (a.kind === 'triggered' ? { condition: cond('not', { cond: cond('this_turn', { event: 'you_hit_since_your_turn' }) }) } : false), m[0]!)],
  ],
  // Spider-Man 2099.
  [
    /^You can't cast ~ during your first, second, or third turns of the game\.$/,
    (m) => [rule({ type: 'cast_restriction', condition: cond('not', { cond: both(cond('early_turn', { max: 3 }), cond('your_turn', { value: true })) }) }, m[0]!)],
  ],
  [
    /^At the beginning of your end step, if you've played a land or cast a spell this turn from anywhere other than your hand, (.+)$/,
    (m) => [as(`At the beginning of your end step, ${m[1]}`, (a) => (a.kind === 'triggered' ? { condition: cond('this_turn', { event: 'played_from_elsewhere' }) } : false), m[0]!)],
  ],
  // Desert Warfare.
  [
    /^Whenever you sacrifice an? (\w+) and whenever an? \1 card is put into your graveyard from your hand or library, put that card onto the battlefield under your control at the beginning of your next end step\.$/,
    (m) => {
      const such = { subtypes: [m[1]!] };
      const put = (fromZone: string) => ({ type: 'put_into_graveyard', subject: all(like({ ...such, owner: 'you' })), fromZone });
      return [
        triggered(m[0]!, { type: 'either', of: [{ type: 'sacrificed', who: 'you', filter: such }, put('hand'), put('library')] }, [node('delayed', { step: 'end', whose: 'you', effects: [move(IT, 'battlefield', { under: YOU })] })]),
      ];
    },
  ],
  [
    /^At the beginning of combat on your turn, if you control five or more (\w+)s, create that many (.+)$/,
    (m) => [
      as(
        `At the beginning of combat on your turn, if you control five or more ${m[1]}s, create five ${m[2]}`,
        (a) =>
          a.kind === 'triggered' && a.effects[0]?.type === 'create_token'
            ? { effects: [{ ...a.effects[0], amount: { kind: 'count', filter: { controller: 'you', subtypes: [m[1]!] } } } as unknown as EffectNode, ...a.effects.slice(1)] }
            : false,
        m[0]!,
      ),
    ],
  ],
  // Jubilant Skybonder: for each of them that a spell targets.
  [
    /^Creatures you control with flying have QUOTED_(\d+)\.?$/,
    (m, _name, env) => {
      const q = /^Spells your opponents cast that target this creature cost \{(\d)\} more to cast\.$/.exec(quoteOf(env, m[1]!));
      return q && [rule({ type: 'cost_modifier', who: 'opponents', filter: {}, change: 'more', amount: Number(q[1]), targets: { objects: { ...CREATURE, controller: 'you', keywords: ['flying'] } }, perTarget: true }, m[0]!)];
    },
  ],
];

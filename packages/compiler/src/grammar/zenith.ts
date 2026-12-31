import { SUBTYPES, type AbilityNode, type EffectNode, type Ref } from '@mtg/schema';
import { as } from './brink.js';
import { Binder } from './binder.js';
import { aimed, apart, like, said, stat, together, when } from './loose.js';
import { all, choose, filterOf, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, IT, MOVED, node, rule, SELF, triggered, whoseIs } from './rarer.js';
import { cap, cards, CREATED, move, YOU, type Reader } from './whole.js';

/** Further down the list of the most played cards nothing had read: entries 610 to 830, and others like them. */

const ref = (x: object): Ref => x as unknown as Ref;
const T = (index: number): Ref => ({ ref: 'target', index });
const EXILED_WITH = ref({ ref: 'exiled_with' });
/** The permanent its source goes on knowing, chosen as it entered. */
const KNOWN = ref({ ref: 'chosen_permanent' });
const PICKED = ref({ ref: 'picked' });
const PLAYER: Ref = { ref: 'trigger_player' };
const OPPONENTS: Ref = { ref: 'players', who: 'opponents' };
const COLOR: Record<string, 'W' | 'U' | 'B' | 'R' | 'G'> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
const WUBRG = ['W', 'U', 'B', 'R', 'G'] as const;
/** "With exactly three colors": each three there are. */
const ofColors = (n: number): object => ({
  anyOf: Array.from({ length: 32 }, (_, i) => WUBRG.filter((_c, j) => i & (1 << j))).filter((l) => l.length === n).map((exactColors) => ({ exactColors })),
});
/** So much more of these than of those. */
const over = (mine: object, theirs: object): object => ({ kind: 'sum', parts: [{ kind: 'count', filter: mine }, { kind: 'count', filter: theirs, times: -1 }] });
/** It becomes this, as a copy of it would be too (CR 707.2). */
const asA = (except: object): EffectNode => node('become_copy', { what: SELF, of: SELF, except });
/** The card on top of that player's library, turned up; if it has the name just chosen, it goes to the hand. */
const named = (who: Ref, otherwise: EffectNode[]): EffectNode[] => [
  node('choose_value', { choice: 'card_name' }),
  node('look_at_top', { amount: 1, who, reveal: true }),
  when(amountIs({ kind: 'count_of', of: { ref: 'looked_at' }, filter: { chosenName: true } }, 'ge', 1), [move(ref({ ref: 'looked_at' }), 'hand')], otherwise),
];

export const ZENITH: Reader[] = [
  // Rambling Possum.
  [
    /^(?:Then )?you may return any number of creatures that saddled it this turn to their owner's hand\.$/i,
    () => [choose(all(like({ ...CREATURE, crewedSource: true })), { mark: true }), move(PICKED, 'hand')],
  ],
  // La Forge, Thoughtful as Ever.
  [
    /^For each permanent you control that you've put a counter on this turn, (create a .+ token(?: with .+)?)\.$/,
    (m, b) => {
      const made = said(m[1]!, b);
      return made?.length === 1 && made[0]!.type === 'create_token' ? [{ ...made[0]!, amount: { kind: 'count', filter: { controller: 'you', countersPutThisTurn: true } } } as EffectNode] : null;
    },
  ],
  // Riptide Replicator, Volrath's Laboratory, Sarpadian Empires, Vol. VII.
  [
    /^Create an? (\w+)\/(\w+) creature token of the chosen color and type(?:, where X is (the number of .+))?\.$/,
    (m, b) => {
      const made = said(`Create ${m[1] === 'X' ? 'an' : 'a'} ${m[1]}/${m[2]} colorless creature token${m[3] ? `, where X is ${m[3]}` : ''}`, b) ?? said(`Create a ${m[1]}/${m[2]} colorless Shapeshifter creature token${m[3] ? `, where X is ${m[3]}` : ''}`, b);
      const token = (made?.[0] as { token?: object } | undefined)?.token;
      return made?.length === 1 && token ? [{ ...made[0]!, token: { ...token, name: 'Token', typeLine: 'Token Creature', colors: ['chosen'], subtypes: ['chosen'] } } as unknown as EffectNode] : null;
    },
  ],
  // Drafna's Restoration.
  [
    /^Put any number of target (\w+) cards from target player's graveyard on top of their library in any order\.$/,
    (m, b) => {
      const filter = cards(`${m[1]} cards`, b);
      if (!filter) return null;
      const who = aimed(b, { what: 'player', text: 'target player' });
      const them = aimed(b, { what: 'object', filter: { ...filter, zone: 'graveyard', ownedBy: who }, count: 100, upTo: true, text: `any number of target ${m[1]} cards from that player's graveyard` });
      return [move(them, 'library', { position: 'top', order: 'choose' })];
    },
  ],
  // Flame Discharge.
  [
    /^~ deals X damage to target creature or planeswalker\. If you controlled a modified creature as you cast (?:~|this spell), it deals X plus 2 damage instead\.$/,
    (_m, b) => {
      const to = aimed(b, { what: 'object', filter: { types: ['Creature', 'Planeswalker'] }, text: 'target creature or planeswalker' });
      return [
        when(
          cond('controlled_at_cast', { filter: { ...CREATURE, modified: true } }),
          [node('deal_damage', { amount: { kind: 'x', plus: 2 }, to })],
          [node('deal_damage', { amount: { kind: 'x' }, to })],
        ),
      ];
    },
  ],
  // Lethal Exploit.
  [
    /^(Target creature gets -\d\/-\d until end of turn)\. It gets (?:an additional )?-(\d)\/-(\d) until end of turn for each modified creature you controlled as you cast (?:~|this spell)\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      const amount = (n: string) => ({ kind: 'controlled_at_cast', filter: { ...CREATURE, modified: true }, times: -Number(n) });
      return first && b.targets.length === 1 ? [...first, node('modify', { what: T(0), until: 'eot', power: amount(m[2]!), toughness: amount(m[3]!) })] : null;
    },
  ],
  // Soul Separator.
  [
    /^Create a token that's a copy of that card, except it's 1\/1, it's a Spirit in addition to its other types, and it has flying\.$/,
    (_m, b) => (b.it ? [node('create_token', { amount: 1, copyOf: b.it, ofCard: true, who: YOU, except: { power: 1, toughness: 1, addSubtypes: ['Spirit'], keywords: [{ id: 'flying' }] } })] : null),
  ],
  [
    /^Create a black Zombie creature token with power equal to that card's power and toughness equal to that card's toughness\.$/,
    (_m, b) => {
      const made = b.targets.length === 1 ? said('Create a 1/1 black Zombie creature token', b) : null;
      const token = (made?.[0] as { token?: object } | undefined)?.token;
      return token ? [{ ...made![0]!, token: { ...token, power: 'X', toughness: 'X' }, size: { power: stat(T(0), 'power'), toughness: stat(T(0), 'toughness') } } as unknown as EffectNode] : null;
    },
  ],
  // Rampaging Geoderm.
  [
    /^Target attacking creature gets \+1\/\+1 until end of turn\. If it's attacking a battle, put a \+1\/\+1 counter on it instead\.$/,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: { ...CREATURE, combat: 'attacking' }, text: 'target attacking creature' });
      return [
        when(
          cond('is', { of: it, filter: { combat: 'attacking', attackingBattle: true } }),
          [node('add_counters', { what: it, counter: '+1/+1', amount: 1 })],
          [node('modify', { what: it, until: 'eot', power: 1, toughness: 1 })],
        ),
      ];
    },
  ],
  // Bone Dancer.
  [
    /^You may put the top creature card of defending player's graveyard onto the battlefield under your control\. If you do, ~ assigns no combat damage this turn\.$/,
    () => [
      node('may_do', {
        effects: [move(ref({ ref: 'graveyard_top', filter: CREATURE, of: PLAYER }), 'battlefield', { under: YOU })],
        then: [node('modify', { what: SELF, rules: ['assigns_no_combat_damage'], until: 'eot' })],
      }),
    ],
  ],
  // Meeting of the Five.
  [
    /^Exile the top (\w+) cards of your library\. You may cast spells with exactly three colors from among them this turn\.$/,
    (m) => [node('exile_top', { amount: num(m[1]!)!, who: YOU }), node('grant_play', { what: MOVED, mode: 'cast', filter: ofColors(3) })],
  ],
  [
    /^Add ((?:\{[WUBRG]\})+)\. Spend this mana only to cast spells with exactly three colors\.$/,
    (m) => [node('add_mana', { options: [[...m[1]!.matchAll(/\{(\w)\}/g)].map((x) => x[1])], spend: { spells: ofColors(3) } })],
  ],
  // Grimoire Thief.
  [
    /^Turn all cards exiled with ~ face up\. Counter all spells with those names\.$/,
    () => [node('look_face_down', { what: EXILED_WITH, reveal: true }), node('counter', { what: all(like({ zone: 'stack', sameNameAs: EXILED_WITH })) })],
  ],
  // Thought Prison.
  [
    /^You may have target player reveal their hand\. If you do, choose a nonland card from it and exile that card\.$/,
    (_m, b) => {
      const who = aimed(b, { what: 'player', text: 'target player' });
      return [
        node('may_do', {
          effects: [node('look_at_hand', { who, reveal: true })],
          then: [choose(all(like({ zone: 'hand', ownedBy: who, notTypes: ['Land'] })), { amount: 1 }), move(CREATED, 'exile')],
        }),
      ];
    },
  ],
  // Haphazard Bombardment.
  [
    /^Choose (\w+) nonenchantment permanents you don't control and put an? (\w+) counter on each of them\.$/,
    (m) => [
      choose(all(like({ controller: 'not_you', notTypes: ['Enchantment'] })), { amount: num(m[1]!)!, mark: true }),
      node('add_counters', { what: PICKED, counter: m[2]!, amount: 1 }),
    ],
  ],
  [
    /^Destroy one of those permanents at random\.$/,
    () => [choose(all(like({ controller: 'not_you', counter: 'aim' })), { amount: 1, random: true }), node('destroy', { what: CREATED })],
  ],
  // T'Pring, Never Parted.
  [
    /^Choose another target creature you control and target creature an opponent controls\. You may have the chosen creatures fight each other\. Whenever a creature that fought this way dies this turn, you draw a card\.$/,
    (_m, b) => {
      const a = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'you', other: true }, text: 'another target creature you control' });
      const z = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'opponent' }, text: 'target creature an opponent controls' });
      const dies = (what: Ref) =>
        node('turn_trigger', { ability: triggered('Whenever a creature that fought this way dies this turn, you draw a card.', { type: 'dies', subject: what }, [node('draw', { amount: 1, who: YOU })]) });
      return [node('may_do', { effects: [node('fight', { a, b: z })], then: [dies(a), dies(z)] })];
    },
  ],
  // Turf War.
  [
    /^That creature's controller gains control of one of those lands of their choice and untaps it\.$/,
    () => [
      choose(all(like({ types: ['Land'], counter: 'contested', controlledBy: PLAYER })), { amount: 1, chooser: whoseIs(IT), mark: true }),
      node('gain_control', { what: PICKED, to: whoseIs(IT), until: 'game' }),
      node('untap', { what: PICKED }),
    ],
  ],
  // Spellshift.
  [
    /^Counter target (instant or sorcery) spell\. Its controller reveals cards from the top of their library until they reveal an \1 card\. That player may cast that card without paying its mana cost\. Then the player shuffles\.$/,
    (_m, b) => {
      const spell = aimed(b, { what: 'object', filter: { zone: 'stack', types: ['Instant', 'Sorcery'] }, text: 'target instant or sorcery spell' });
      const who = whoseIs(spell);
      return [
        node('counter', { what: spell }),
        node('exile_until', { who, filter: { types: ['Instant', 'Sorcery'] }, reveal: true }),
        node('players_do', { players: who, effects: [node('cast_among_free', { what: CREATED, amount: 1 })] }),
        node('shuffle', { who }),
      ];
    },
  ],
  // Undergrowth.
  [
    /^Prevent all combat damage that would be dealt this turn\. If (?:~|this spell)'s additional cost was paid, this effect doesn't affect combat damage that would be dealt by (\w+) creatures\.$/,
    (m) =>
      COLOR[m[1]!]
        ? [
            when(
              cond('paid', { cost: 'additional' }),
              [node('prevent', { amount: 'all', combat: true, by: all(like({ except: { ...CREATURE, colors: [COLOR[m[1]!]] } })) })],
              [node('prevent', { amount: 'all', combat: true })],
            ),
          ]
        : null,
  ],
  // Ensign Pavel Chekov.
  [
    /^Each opponent exiles the top X cards of their library, where X is the number of differently named lands you control\. For each opponent, choose a land card that player owns exiled this way\. You may play the chosen cards for as long as they remain exiled\.$/,
    () => [
      node('exile_top', { amount: { kind: 'distinct_names', filter: { types: ['Land'], controller: 'you' } }, who: OPPONENTS }),
      node('for_each', {
        players: OPPONENTS,
        effects: [
          choose(ref({ ref: 'among', of: MOVED, filter: { types: ['Land'], ownedBy: { ref: 'each_player' } } }), { amount: 1, chooser: YOU }),
          node('grant_play', { what: CREATED, mode: 'play', until: 'exiled', who: YOU }),
        ],
      }),
    ],
  ],
  // Twinning Glass.
  [
    /^You may cast a spell from your hand without paying its mana cost if it has the same name as a spell that was cast this turn\.$/,
    () => [node('cast_among_free', { what: all(like({ zone: 'hand', owner: 'you' })), filter: { castNameThisTurn: true, notTypes: ['Land'] }, amount: 1 })],
  ],
  // Dancing Sword.
  [
    /^You may have ~ become a 2\/1 Construct artifact creature with flying and ward \{1\}\. If you do, it isn't an Equipment\.$/,
    (_m, b) => {
      const it = apart('~ becomes a 2/1 Construct artifact creature with flying and ward {1}', b);
      return it && !it.targets.length ? [node('may_do', { effects: it.effects, then: [node('modify', { what: SELF, until: 'game', loseTypes: ['Equipment'] })] })] : null;
    },
  ],
  // Petra Sphinx, Vexing Arcanix.
  [
    /^Target player chooses a card name, then reveals the top card of their library\. If that card has the chosen name, that player puts it into their hand\. (?:If it doesn't, the player puts it into their graveyard|Otherwise, they put it into their graveyard( and ~ deals 2 damage to them))\.$/,
    (m, b) => {
      const who = aimed(b, { what: 'player', text: 'target player' });
      return [
        node('players_do', { players: who, effects: named(YOU, [move(ref({ ref: 'looked_at' }), 'graveyard'), ...(m[1] ? [node('deal_damage', { amount: 2, to: YOU })] : [])]) }),
      ];
    },
  ],
  // Conundrum Sphinx.
  [
    /^Each player chooses a card name\. Then each player reveals the top card of their library\. If the card a player revealed has the name they chose, that player puts it into their hand\. If it doesn't, that player puts it on the bottom of their library\.$/,
    () => [node('players_do', { players: { ref: 'players', who: 'each' }, effects: named(YOU, [move(ref({ ref: 'looked_at' }), 'library', { position: 'bottom' })]) })],
  ],
  // Shapeshifter's Marrow.
  [
    /^That player reveals the top card of their library\. If it's a creature card, the player puts the card into their graveyard and ~ becomes a copy of that card\.(?: \(If it does, it loses this ability\.\))?$/,
    () => [
      node('look_at_top', { amount: 1, who: PLAYER, reveal: true }),
      when(amountIs({ kind: 'count_of', of: { ref: 'looked_at' }, filter: CREATURE }, 'ge', 1), [
        node('become_copy', { what: SELF, of: { ref: 'looked_at' }, ofCard: true }),
        move(ref({ ref: 'looked_at' }), 'graveyard'),
      ]),
    ],
  ],
  // Zenos yae Galvus.
  [
    /^Choose a creature an opponent controls\. Until end of turn, creatures other than ~ and the chosen creature get -2\/-2\.$/,
    () => [
      node('choose_object', { filter: { ...CREATURE, controller: 'opponent' }, scope: 'source' }),
      node('modify', { what: all(like({ ...CREATURE, other: true, otherThan: { ref: 'chosen_object' } })), until: 'eot', power: -2, toughness: -2 }),
    ],
  ],
  // Goblin Researcher.
  [
    /^Exile the top card of your library\. During any turn you attacked with ~, you may play that card\.$/,
    () => [
      node('exile_top', { amount: 1, who: YOU }),
      node('grant_play', { what: MOVED, mode: 'play', until: 'exiled', pass: { condition: cond('is', { of: SELF, filter: { attackedThisTurn: true } }) } }),
    ],
  ],
  // Neyali, Suns' Vanguard.
  [
    /^Exile the top card of your library\. During any turn you attacked with a token, you may play that card\.$/,
    () => [
      node('exile_top', { amount: 1, who: YOU }),
      node('grant_play', { what: MOVED, mode: 'play', until: 'exiled', pass: { condition: cond('attacked_with', { n: 1, filter: { token: true } }) } }),
    ],
  ],
];

export const ZENITH_LINES: OtherWords[] = [
  // Tyrannical Pitlord, Dauntless Bodyguard.
  [
    /^As ~ enters, choose another creature you control\.$/,
    (m) => [rule({ type: 'as_enters', choice: 'do', effects: [node('choose_object', { filter: { ...CREATURE, controller: 'you', other: true }, scope: 'source' })] }, m[0]!)],
  ],
  [
    /^The chosen creature gets \+(\d+)\/\+(\d+) and has (\w+)\.$/,
    (m) => [rule({ type: 'continuous', affected: KNOWN, power: Number(m[1]), toughness: Number(m[2]), keywords: [{ id: m[3]! }] }, m[0]!)],
  ],
  [/^When ~ leaves the battlefield, sacrifice the chosen creature\.$/, (m) => [triggered(m[0]!, { type: 'leaves', subject: SELF }, [node('sacrifice', { what: KNOWN })])]],
  [
    /^Sacrifice ~: The chosen creature gains indestructible until end of turn\.$/,
    (m) => [as('Sacrifice ~: Draw a card.', () => ({ effects: [node('modify', { what: KNOWN, until: 'eot', keywords: [{ id: 'indestructible' }] })] }), m[0]!)],
  ],
  // Zenos yae Galvus.
  [
    /^When the chosen creature leaves the battlefield, transform ~\.$/,
    (m) => [triggered(m[0]!, { type: 'leaves', subject: KNOWN }, [node('transform', { what: SELF })])],
  ],
  // Laquatus's Champion, Soul Scourge: the two lines are read together (parser.ts).
  [
    /^When ~ enters, target player loses (\d+) life\. When ~ leaves the battlefield, that player gains (\d+) life\.$/,
    (m) => {
      const [enters, leaves] = [/^.*? life\./.exec(m[0]!)![0], m[0]!.replace(/^.*? life\. /, '')];
      return [
        triggered(enters, { type: 'enters', subject: SELF }, [node('lose_life', { amount: Number(m[1]), who: T(0) }), node('choose_opponent', { anyPlayer: true, among: T(0) })], {
          targets: [{ what: 'player', text: 'target player' }],
        }),
        triggered(leaves, { type: 'leaves', subject: SELF }, [node('gain_life', { amount: Number(m[2]), who: { ref: 'chosen_player' } })]),
      ];
    },
  ],
  // Beast, Erudite Aerialist.
  [
    /^As long as you've put one or more \+1\/\+1 counters on ~ this turn, (?:he|she|it) has (\w+)\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, keywords: [{ id: m[1]! }], condition: cond('is', { of: SELF, filter: { countersPutThisTurn: '+1/+1' } }) }, m[0]!)],
  ],
  // Riptide Replicator, Volrath's Laboratory.
  [
    /^As ~ enters, choose a color and a creature type\.$/,
    (m) => [rule({ type: 'as_enters', choice: 'color' }, m[0]!), rule({ type: 'as_enters', choice: 'creature_type' }, m[0]!)],
  ],
  // Sarpadian Empires, Vol. VII.
  [
    /^As ~ enters, choose (white \w+(?:, \w+ \w+)*, or \w+ \w+)\.$/,
    (m) => {
      const kinds = m[1]!.split(/, (?:or )?/).map((k) => k.split(' ') as [string, string]);
      if (!kinds.every(([color]) => COLOR[color])) return null;
      const options = kinds.map(([color, type]) => [node('choose_value', { choice: 'color', options: [COLOR[color]] }), node('choose_value', { choice: 'creature_type', options: [type] })]);
      return [rule({ type: 'as_enters', choice: 'do', effects: [node('choose_one', { labels: kinds.map((k) => k.join(' ')), options })] }, m[0]!)];
    },
  ],
  // Goblin Goon, Monstrous Hound.
  [
    /^~ can't attack unless you control more (creature|land)s than defending player\.$/,
    (m) => {
      const such = { types: [cap(m[1]!)] };
      return [rule({ type: 'continuous', affected: SELF, combat: { attackOnlyIfDefender: amountIs(over({ ...such, controller: 'you' }, { ...such, controlledBy: PLAYER }), 'ge', 1) } }, m[0]!)];
    },
  ],
  [
    /^~ can't block unless you control more (creature|land)s than attacking player\.$/,
    (m) => {
      const such = { types: [cap(m[1]!)] };
      const more = amountIs(over({ ...such, controller: 'you' }, { ...such, controlledBy: { ref: 'turn_player' } }), 'ge', 1);
      return [rule({ type: 'continuous', affected: SELF, rules: ['cant_block'], condition: cond('not', { cond: more }) }, m[0]!)];
    },
  ],
  // Undergrowth.
  [
    /^As an additional cost to cast (?:~|this spell), you may pay ((?:\{\w+\})+)\.$/,
    (m) => [rule({ type: 'cast_option', id: 'additional', kind: 'additional', cost: { mana: m[1]! } }, m[0]!)],
  ],
  // Kaervek's Torch.
  [
    /^As long as ~ is on the stack, spells that target it cost \{(\d)\} more to cast\.$/,
    (m) => [{ ...rule({ type: 'cost_modifier', who: 'each', change: 'more', amount: Number(m[1]), targets: { objects: { isSource: true, zone: 'stack' } } }, m[0]!), zone: 'stack' } as unknown as AbilityNode],
  ],
  // Abu Ja'far.
  [
    /^When ~ dies, destroy all creatures blocking or blocked by it\. They can't be regenerated\.$/,
    (m) => [triggered(m[0]!, { type: 'dies', subject: SELF }, [node('destroy', { what: all(like({ ...CREATURE, combatPartner: { those: SELF } })), noRegen: true })])],
  ],
  // Molten Sentry.
  [
    /^As ~ enters, flip a coin\. If the coin comes up heads, ~ enters as a (\d)\/(\d) creature with (\w+)\. If it comes up tails, ~ enters as a (\d)\/(\d) creature with (\w+)\.$/,
    (m) => [
      rule(
        {
          type: 'as_enters',
          choice: 'do',
          effects: [
            node('flip_coin', { sides: true }),
            when(
              cond('won_flip'),
              [asA({ power: Number(m[1]), toughness: Number(m[2]), keywords: [{ id: m[3]! }] })],
              [asA({ power: Number(m[4]), toughness: Number(m[5]), keywords: [{ id: m[6]! }] })],
            ),
          ],
        },
        m[0]!,
      ),
    ],
  ],
  // Flame Channeler // Embodiment of Flame.
  [
    /^When(?:ever)? a spell you control deals damage, (.+)$/,
    (m) => [as(`Whenever ~ deals damage, ${m[1]}`, (a) => (a.kind === 'triggered' ? { trigger: { type: 'deals_damage', subject: all(like({ controller: 'you', zone: 'stack' })) } } : false), m[0]!)],
  ],
  // Grimoire Thief, Bane Alley Broker.
  [/^You may look at cards exiled with ~\.$/, (m) => [rule({ type: 'look_exiled' }, m[0]!)]],
  [
    /^((?:\{\w+\})+, \{T\}): Return a card exiled with ~ to its owner's hand\.$/,
    (m) => [as(`${m[1]}: Draw a card.`, () => ({ effects: [choose(EXILED_WITH, { amount: 1 }), move(CREATED, 'hand')] }), m[0]!)],
  ],
  // Well-Laid Plans.
  [
    /^Prevent all damage that would be dealt to a creature by another creature if they share a color\.$/,
    (m) => [rule({ type: 'prevent_damage', damage: { objects: CREATURE, by: { ...CREATURE, sharesColorWith: { ref: 'affected' }, otherThan: { ref: 'affected' } } } }, m[0]!)],
  ],
  // Dream Leash, Enthralling Hold.
  [/^You can't choose an untapped (?:permanent|creature) as (?:~|this spell)'s target as you cast it\.$/, (m) => [rule({ type: 'cast_target', filter: { tapped: true } }, m[0]!)]],
  // Thought Prison.
  [
    /^Whenever a player casts a spell that shares a color or mana value with the exiled card, (.+)$/,
    (m) => [
      as(
        `Whenever a player casts a creature spell, ${m[1]}`,
        (a) => (a.kind === 'triggered' ? { trigger: { type: 'cast', who: 'any', filter: {}, while: cond('or', { any: [cond('is', { of: IT, filter: { sharesColorWith: EXILED_WITH } }), cond('is', { of: IT, filter: { sameManaValueAs: EXILED_WITH } })] }) } } : false),
        m[0]!,
      ),
    ],
  ],
  // Brothers Yamazaki.
  [
    /^If there are exactly two permanents named (.+) on the battlefield, the (?:"legend rule"|QUOTED_\d+) doesn't apply to them\.$/,
    (m, name) => {
      const mine = { name: m[1] === '~' ? name : m[1]! };
      return [rule({ type: 'player_rule', who: 'each', rule: 'no_legend_rule', filter: mine, condition: amountIs({ kind: 'count', filter: mine }, 'eq', 2) }, m[0]!)];
    },
  ],
  // Booby Trap.
  [
    /^As ~ enters, choose an opponent and a card name other than a basic land card name\.$/,
    (m) => [rule({ type: 'as_enters', choice: 'player', opponent: true }, m[0]!), rule({ type: 'as_enters', choice: 'card_name', filter: { except: { types: ['Land'], supertypes: ['Basic'] } } }, m[0]!)],
  ],
  [/^The chosen player reveals each card they draw\.$/, (m) => [rule({ type: 'player_rule', who: 'chosen', rule: 'reveals_draws' }, m[0]!)]],
  [
    /^When the chosen player draws a card with the chosen name, (.+)$/,
    (m) => [
      as(`Whenever an opponent draws a card, ${m[1]!.replace(/that player\.$/, 'that player.')}`, (a) => (a.kind === 'triggered' ? { trigger: { type: 'draw', who: 'chosen', filter: { chosenName: true } } } : false), m[0]!),
    ],
  ],
  // Aladdin's Lamp.
  [
    /^\{X\}, \{T\}: The next time you would draw a card this turn, instead look at the top X cards of your library, put all but one of them on the bottom of your library in a random order, then draw a card\. X can't be 0\.$/,
    (m) => [
      as(
        '{X}, {T}: Draw a card.',
        () => ({
          xMin: 1,
          effects: [node('next_draw_instead', { effects: [node('dig', { amount: 'X', take: 1, to: 'top', rest: 'bottom', order: 'random' }), node('draw', { amount: 1, who: YOU })] })],
        }),
        m[0]!,
      ),
    ],
  ],
  // Shuriken.
  [
    /^Equipped creature has QUOTED_(\d+)\.?$/,
    (m, _name, env) => {
      const said = env?.quotes?.[Number(m[1])] ?? '';
      if (!/^\{T\}, Unattach .+: .+ deals 2 damage to target creature\. That creature's controller gains control of .+ unless it was unattached from a Ninja\.$/.test(said)) return null;
      const its = {
        kind: 'activated',
        text: said,
        cost: { tap: true, other: [{ type: 'unattach_self', granter: true }] },
        targets: [{ what: 'object', filter: CREATURE, text: 'target creature' }],
        effects: [
          node('deal_damage', { amount: 2, to: T(0), from: { ref: 'granter' } }),
          when(cond('not', { cond: cond('is', { of: SELF, filter: { subtypes: ['Ninja'] } }) }), [node('gain_control', { what: { ref: 'granter' }, to: whoseIs(T(0)), until: 'game' })]),
        ],
      };
      return [rule({ type: 'continuous', affected: { ref: 'attached' }, keywords: [{ id: 'ability', granter: true, text: its.text, abilities: [its] }] }, m[0]!)];
    },
  ],
  // Widespread Panic.
  [
    /^Whenever a spell or ability causes its controller to shuffle their library, that player (.+)$/,
    (m) => [as(`Whenever a player shuffles their library, that player ${m[1]}`, (a) => (a.kind === 'triggered' ? { trigger: { type: 'did', what: 'shuffled', who: 'any', by: 'themself' } } : false), m[0]!)],
  ],
  // Shimmer.
  [/^As ~ enters, choose a land type\.$/, (m) => [rule({ type: 'as_enters', choice: 'land_type', options: [...SUBTYPES.land] }, m[0]!)]],
  // Minion of the Wastes.
  [
    /^~'s power and toughness are each equal to the life paid as it entered\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, setPower: { kind: 'chosen_number' }, setToughness: { kind: 'chosen_number' }, setLayer: '7a' }, m[0]!)],
  ],
  // Rootwater Matriarch, Old Man of the Sea.
  [
    /^\{T\}: Gain control of target creature for as long as that creature is enchanted\.$/,
    (m) => [as('{T}: Gain control of target creature.', () => ({ effects: [node('gain_control', { what: T(0), until: 'game', while: { enchanted: true } })] }), m[0]!)],
  ],
  [
    /^\{T\}: Gain control of target creature with power less than or equal to ~'s power for as long as ~ remains tapped and that creature's power remains less than or equal to ~'s power\.$/,
    (m) => {
      const weak = { except: { powerAboveSource: true } };
      return [
        as('{T}: Gain control of target creature.', () => ({ targets: [{ what: 'object', filter: { ...CREATURE, ...weak }, text: "target creature with power less than or equal to this creature's power" }], effects: [node('gain_control', { what: T(0), until: 'source_tapped', while: weak })] }), m[0]!),
      ];
    },
  ],
  // Canal Courier.
  [
    /^Whenever ~ and another creature attack different players, ~ can't be blocked this combat\.$/,
    (m) => [
      triggered(m[0]!, { type: 'attacks', subject: SELF, while: amountIs({ kind: 'count', filter: { ...CREATURE, combat: 'attacking', attacksAnotherPlayer: true } }, 'ge', 1) }, [
        node('modify', { what: SELF, rules: ['cant_be_blocked'], until: 'eoc' }),
      ]),
    ],
  ],
  // Null Summoner.
  [
    /^As long as there are (\w+) or more cards in your graveyard, you may cast the exiled card, and mana of any type can be spent to cast that spell\.$/,
    (m) => [rule({ type: 'play_pass', zones: ['exile'], spells: { exiledWithSource: true }, anyColor: 'type', condition: cond('graveyard', { op: 'ge', n: num(m[1]!)! }) }, m[0]!)],
  ],
  // Haphazard Bombardment.
  [
    /^At the beginning of your end step, if two or more permanents you don't control have an? (\w+) counter on them, (.+)$/,
    (m) => [
      as(`At the beginning of your end step, ${m[2]}`, (a) => (a.kind === 'triggered' ? { condition: amountIs({ kind: 'count', filter: { controller: 'not_you', counter: m[1]! } }, 'ge', 2) } : false), m[0]!),
    ],
  ],
  // Okk.
  [
    /^~ can't (attack|block) unless a creature with greater power also (?:attack|block)s\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, combat: { [m[1] === 'attack' ? 'attackOnlyWith' : 'blockOnlyWith']: { powerAboveSource: true } } }, m[0]!)],
  ],
  // Inferno Trap.
  [
    /^If you've been dealt damage by two or more creatures this turn, you may pay ((?:\{\w\})+) rather than pay (?:this spell|~)'s mana cost\.$/,
    (m) => [rule({ type: 'cast_option', id: 'alternative', kind: 'alternative', cost: { mana: m[1]! }, condition: amountIs({ kind: 'damage_sources', filter: CREATURE, to: YOU }, 'ge', 2) }, m[0]!)],
  ],
  // No Quarter.
  [
    /^Whenever a creature (becomes blocked by|blocks) a creature with lesser power, destroy the (?:blocking|attacking) creature\.$/,
    (m) => [
      triggered(m[0]!, { type: m[1] === 'blocks' ? 'blocks' : 'becomes_blocked', subject: all(CREATURE), [m[1] === 'blocks' ? 'blocked' : 'by']: { ...CREATURE, powerBelowSource: true } }, [node('destroy', { what: IT })]),
    ],
  ],
  // Eye of Singularity.
  [
    /^When ~ enters, destroy each permanent with the same name as another permanent, except for basic lands\. They can't be regenerated\.$/,
    (m) => [triggered(m[0]!, { type: 'enters', subject: SELF }, [node('destroy', { what: all(like({ sameNameAsAnother: true, except: { types: ['Land'], supertypes: ['Basic'] } })), noRegen: true })])],
  ],
  [
    /^Whenever a permanent other than a basic land enters, destroy all other permanents with that name\. They can't be regenerated\.$/,
    (m) => [
      triggered(m[0]!, { type: 'enters', subject: all(like({ except: { types: ['Land'], supertypes: ['Basic'] } })) }, [
        node('destroy', { what: all(like({ sameNameAs: IT, otherThan: IT })), noRegen: true }),
      ]),
    ],
  ],
  // Kyren Toy.
  [
    /^\{T\}, Remove X (\w+) counters from ~: Add an amount of \{C\} equal to X plus one\.$/,
    (m) => [as(`{T}, Remove X ${m[1]} counters from ~: Add X mana of any one color.`, () => ({ effects: [node('add_mana', { options: [['C']], times: { kind: 'x', plus: 1 } })] }), m[0]!)],
  ],
  // Skophos Maze-Warden.
  [
    /^Whenever another creature becomes the target of an ability of a land you control named ([^,]+), you may have ~ fight that creature\.$/,
    (m) => [
      triggered(m[0]!, { type: 'becomes_target', subject: all(like({ ...CREATURE, other: true })), targetedBy: 'ability', by: { name: m[1]!, types: ['Land'], controller: 'you' } }, [
        node('may', { effects: [node('fight', { a: SELF, b: ref({ ref: 'trigger_targeted' }) })] }),
      ]),
    ],
  ],
  // Pardic Dragon.
  [
    /^Whenever an opponent casts a spell, if (?:~|this card) is suspended, that player may put a time counter on (?:this card|~|it)\.$/,
    (m) => [
      as('Whenever an opponent casts a spell, if this card is suspended, remove a time counter from it.', (a) => (a.kind === 'triggered' ? { effects: [node('may', { who: PLAYER, effects: [node('add_counters', { what: SELF, counter: 'time', amount: 1 })] })] } : false), m[0]!),
    ],
  ],
  // Withering Wisps.
  [
    /^(\{\w\}: .+) Activate no more times each turn than the number of (.+)\.$/,
    (m, _name, env) => {
      const filter = env && filterOf(m[2]!, new Binder(env));
      return filter && [as(m[1]!, (a) => (a.kind === 'activated' ? { maxPerTurn: { kind: 'count', filter } } : false), m[0]!)];
    },
  ],
  // Jester's Scepter.
  [
    /^When ~ enters, exile the top (\w+) cards of target player's library face down\. You may look at those cards for as long as they remain exiled\.$/,
    (m) => [triggered(m[0]!, { type: 'enters', subject: SELF }, [node('exile_top', { amount: num(m[1]!)!, who: T(0), faceDown: true, lookAt: true })], { targets: [{ what: 'player', text: 'target player' }] })],
  ],
  // Crumbling Sanctuary.
  [
    /^If damage would be dealt to a player, that player exiles that many cards from the top of their library instead\.$/,
    (m) => [rule({ type: 'prevent_damage', instead: true, damage: { players: 'each' }, then: [node('exile_top', { amount: { kind: 'event' }, who: PLAYER })] }, m[0]!)],
  ],
  // Spinning Darkness.
  [
    /^You may exile the top three (\w+) cards of your graveyard rather than pay (?:this spell|~)'s mana cost\.$/,
    (m) => (COLOR[m[1]!] ? [rule({ type: 'cast_option', id: 'alternative', kind: 'alternative', cost: { other: [{ type: 'exile_cards', amount: 3, top: true, filter: { colors: [COLOR[m[1]!]] } }] } }, m[0]!)] : null),
  ],
  // Haktos the Unscarred, Lavabrink Venturer.
  [
    /^As ~ enters, choose (\d(?:, \d)*, or \d) at random\.$/,
    (m) => [rule({ type: 'as_enters', choice: 'number', options: m[1]!.split(/, (?:or )?/), random: true }, m[0]!)],
  ],
  [
    /^~ has protection from (each mana value (?:other than the chosen number|of the chosen quality))\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, keywords: [{ id: 'protection', text: m[1]! }] }, m[0]!)],
  ],
  // Traveling Plague.
  [
    /^When enchanted creature leaves the battlefield, that creature's controller returns ~ from its owner's graveyard to the battlefield\.$/,
    (m) => [triggered(m[0]!, { type: 'leaves', subject: { ref: 'attached' } }, [move(SELF, 'battlefield', { under: whoseIs(IT) })])],
  ],
  // Sutured Ghoul.
  [
    /^~'s power is equal to the total power of the exiled cards and its toughness is equal to their total toughness\.$/,
    (m) => [
      rule({ type: 'continuous', affected: SELF, setPower: { kind: 'count_of', of: EXILED_WITH, stat: 'power' }, setToughness: { kind: 'count_of', of: EXILED_WITH, stat: 'toughness' }, setLayer: '7a' }, m[0]!),
    ],
  ],
  // Standard Bearer, Coalition Honor Guard, Coalition Flag.
  [
    /^While an opponent is choosing targets as part of casting a spell they control or activating an ability they control, that player must choose at least one Flagbearer on the battlefield if able\.$/,
    (m) => [rule({ type: 'player_rule', who: 'opponents', rule: 'target_one', filter: { subtypes: ['Flagbearer'] } }, m[0]!)],
  ],
  // Rootwater Shaman, Tallowisp.
  [
    /^You may cast Aura spells with enchant creature as though they had flash\.$/,
    (m) => [rule({ type: 'player_rule', who: 'you', rule: 'flash', filter: { subtypes: ['Aura'], enchants: 'Creature' } }, m[0]!)],
  ],
  [
    /^(.+, you may search your library for )an Aura card with enchant creature(, reveal it, put it into your hand, then shuffle\.)$/,
    (m) => [
      as(`${m[1]}an Aura card${m[2]}`, (a) => {
        const text = JSON.stringify((a as { effects?: unknown }).effects ?? null);
        const to = text.replace('"subtypes":["Aura"]', '"subtypes":["Aura"],"enchants":"Creature"');
        return to === text ? false : { effects: JSON.parse(to) as EffectNode[] };
      }, m[0]!),
    ],
  ],
];
void together;

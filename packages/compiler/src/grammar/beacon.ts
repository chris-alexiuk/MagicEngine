import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { as } from './brink.js';
import { aimed, like, reflexive, said, stat, when } from './loose.js';
import { all, choose, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, IT, LOOKED, MOVED, node, rule, SELF, triggered, whoseIs } from './rarer.js';
import { CREATED, move, YOU, type Reader } from './whole.js';

/** The most played cards once more, from 110 on: what mana was spent, the monarch, copies of cards, and one of a kind. */

const ref = (x: object): Ref => x as unknown as Ref;
const T = (index: number): Ref => ({ ref: 'target', index });
const EXILED_WITH = ref({ ref: 'exiled_with' });
const PICKED = ref({ ref: 'picked' });
const PLAYER: Ref = { ref: 'trigger_player' };
const OPPONENTS: Ref = { ref: 'players', who: 'opponents' };
const EVERYONE: Ref = { ref: 'players', who: 'each' };
const CHOSEN = ref({ ref: 'chosen_opponent' });
const isA = (of: Ref, filter: object) => cond('is', { of, filter });
const SPELLS = { types: ['Instant', 'Sorcery'] };
/** An ability that something has, said in quotes. */
const having = (text: string, its: AbilityNode, more: object = {}): object => ({ id: 'ability', text, ...more, abilities: [its] });
const quoteOf = (env: { quotes?: string[] } | null | undefined, n: string): string => env?.quotes?.[Number(n)] ?? '';
const modify = (what: Ref, more: object, until = 'eot'): EffectNode => node('modify', { what, until, ...more });
const counters = (what: Ref, counter: string, amount: unknown): EffectNode => node('add_counters', { what, counter, amount });
const mv = (of: Ref) => stat(of, 'mana_value');
/** How much of the mana spent on this ability a Treasure made. */
const spentFrom = (kind: string, more: object = {}) => ({ kind: 'ability_mana', filter: { subtypes: [kind] }, ...more });

export const BEACON: Reader[] = [
  // Forsworn Paladin.
  [
    /^(Target creature gets \S+ until end of turn)\. If mana from an? (\w+) was spent to activate this ability, that creature also gains ([\w ]+) until end of turn\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      const also = said(`Target creature gains ${m[3]} until end of turn`, b.clone())?.[0];
      return first && also?.keywords ? [...first, when(amountIs(spentFrom(m[2]!), 'ge', 1), [modify(T(b.targets.length - 1), { keywords: also.keywords })])] : null;
    },
  ],
  // Jetmir's Fixer; Paragon of Modernity.
  [
    /^(~ gets \S+ until end of turn)\. If (?:mana from an? (\w+) was|exactly (\w+) colors of mana were) spent to activate this ability, put (?:a|an) (\S+) counter on (?:~|it) instead\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      const c = m[2] ? amountIs(spentFrom(m[2]), 'ge', 1) : amountIs({ kind: 'ability_mana', stat: 'colors' }, 'eq', num(m[3]!)!);
      return first && [when(c, [counters(SELF, m[4]!, 1)], first)];
    },
  ],
  // Mr. House, President and CEO.
  [
    /^Roll a six-sided die plus an additional six-sided die for each mana from (\w+)s spent to activate this ability\.$/,
    (m) => [node('roll_die', { sides: 6, count: spentFrom(m[1]!, { plus: 1 }) })],
  ],
  // Jared Carthalion, True Heir.
  [
    /^(Target opponent becomes the monarch)\. You can't become the monarch this turn\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      return first && [...first, node('player_effect', { rule: 'cant_become_monarch', who: YOU, until: 'eot' })];
    },
  ],
  // Crafty Cutpurse.
  [
    /^Each token that would be created under an opponent's control this turn is created under your control instead\.$/,
    () => [node('player_effect', { rule: 'takes_tokens', who: YOU, until: 'eot' })],
  ],
  // Fisher's Talent.
  [
    /^Look at the top card of your library\. You may reveal it if it's an? (\w+) card\. (Create .+ token) if you revealed it this way\. Then draw a card\.$/,
    (m, b) => {
      const made = said(m[2]!, b);
      return made && [node('look_at_top', { amount: 1, who: YOU }), when(isA(LOOKED, { types: [m[1]!.replace(/^\w/, (c) => c.toUpperCase())] }), [node('may', { effects: [node('reveal_top_card'), ...made] })]), node('draw', { amount: 1, who: YOU })];
    },
  ],
  // Savage Summoning.
  [
    /^The next creature spell you cast this turn can be cast as though it had flash\. That spell can't be countered\. That creature enters with an additional (\S+) counter on it\.$/,
    (m) => [
      node('next_spell', {
        filter: CREATURE,
        flash: true,
        uncounterable: true,
        keywords: [having('', rule({ type: 'enters_with_counters', counter: m[1]!, amount: 1 }, ''))],
      }),
    ],
  ],
  // Squee's Revenge.
  [
    /^Choose a number\. Flip a coin that many times or until you lose a flip, whichever comes first\. If you win all the flips, draw (\w+) cards for each flip\.$/,
    (m) => [
      node('choose_number', {
        min: 0,
        max: 99,
        effects: [node('flip_coin', { times: 'X', untilLose: true }), when(amountIs({ kind: 'flips_won' }, 'ge', 'X' as never), [node('draw', { amount: { kind: 'flips_won', times: num(m[1]!)! }, who: YOU })])],
      }),
    ],
  ],
  // Taii Wakeen, Perfect Shot.
  [
    /^If a source you control would deal noncombat damage to a permanent or player this turn, it deals that much damage plus X instead\.$/,
    (m) => [
      node('standing_rule', {
        until: 'eot',
        amount: 'X',
        abilities: [rule({ type: 'replace_quantity', event: 'damage', op: 'plus', n: 'X', damage: { by: { controller: 'you' }, combat: false } }, m[0]!)],
      }),
    ],
  ],
  // Spinerock Tyrant.
  [
    /^You may copy it\. If you do, those spells gain (\w+)\. You may choose new targets for the copy\.$/,
    (m) => {
      const keywords = [{ id: m[1]! }];
      return [node('may_do', { effects: [node('copy_spell', { what: IT, newTargets: true })], then: [modify(IT, { keywords }, 'game'), modify(ref({ ref: 'spell_copies' }), { keywords }, 'game')] })];
    },
  ],
  // Overseer of Vault 76.
  [
    /^You may remove (\w+) (\w+) counters from among permanents you control\. When you do, (.+)\.$/,
    (m, b) => {
      const such = { controller: 'you', counter: m[2]! };
      const n = num(m[1]!)!;
      const then = said(m[3]!, b);
      const one = choose(all(like(such)), { amount: 1, mark: true, then: [node('remove_counters', { what: CREATED, counter: m[2]!, amount: 1 })] });
      return (
        then && [
          when(amountIs({ kind: 'counters_among', filter: { controller: 'you' }, counter: m[2]! }, 'ge', n), [node('may', { effects: [node('repeat', { times: n, effects: [one] }), reflexive(m[0]!, then)] })]),
        ]
      );
    },
  ],
  // Stardew Valley.
  [
    /^Choose target permanent you control\. Draw a card, then another player of your choice may gain control of that permanent\.$/,
    (_m, b) => {
      const what = aimed(b, { what: 'object', filter: { controller: 'you' }, text: 'target permanent you control' });
      return [node('draw', { amount: 1, who: YOU }), node('choose_opponent'), node('may_do', { who: CHOSEN, effects: [node('gain_control', { what, to: CHOSEN })] })];
    },
  ],
  // The Seventh Doctor.
  [
    /^Choose a card in your hand\. Defending player guesses whether that card's mana value is greater than the number of artifacts you control\. If they guessed wrong, you may cast it without paying its mana cost\. If you don't cast a spell this way, investigate\.$/,
    (_m, b) => {
      const many = { kind: 'count', filter: { types: ['Artifact'], controller: 'you' } };
      const cast = node('cast_among_free', { what: PICKED, amount: 1 });
      const is = (op: string) => amountIs(mv(PICKED), op as never, many as never);
      const clue = said('Investigate', b);
      return (
        clue && [
          choose(all(like({ zone: 'hand', owner: 'you' })), { amount: 1, mark: true }),
          when(amountIs({ kind: 'count_of', of: PICKED }, 'ge', 1), [
            node('choose_one', {
              chooser: PLAYER,
              guess: true,
              labels: ['Its mana value is greater', "Its mana value isn't greater"],
              options: [[when(is('le'), [cast])], [when(is('gt'), [cast])]],
            }),
          ]),
          when(amountIs({ kind: 'count_of', of: ref({ ref: 'cast_this_way' }) }, 'le', 0), clue),
        ]
      );
    },
  ],
  // Starlight Spectacular.
  [
    /^Choose creatures you control one at a time until each creature you control has been chosen\. Each of those creatures gets \+1\/\+1 until end of turn for each creature chosen before it\.$/,
    () => {
      const before = { kind: 'count_of', of: PICKED, plus: -1 };
      const mine = { ...CREATURE, controller: 'you' };
      return [
        node('repeat', {
          times: { kind: 'count', filter: mine },
          effects: [choose(all(like({ ...mine, notPicked: true })), { amount: 1, mark: true }), modify(CREATED, { power: before, toughness: before })],
        }),
      ];
    },
  ],
  // The Creation of Avacyn.
  [
    /^Turn the exiled card face up\. If it's a creature card, you lose life equal to its mana value\.$/,
    () => [node('turn_face_up', { what: EXILED_WITH }), when(isA(EXILED_WITH, CREATURE), [node('lose_life', { amount: mv(EXILED_WITH), who: YOU })])],
  ],
  [
    /^You may put the exiled card onto the battlefield if it's a creature card\. If you don't put it onto the battlefield, put it into its owner's hand\.$/,
    () => {
      const back = [move(EXILED_WITH, 'hand')];
      return [when(isA(EXILED_WITH, CREATURE), [node('may_do', { effects: [move(EXILED_WITH, 'battlefield', { under: YOU })], else: back })], back)];
    },
  ],
  // Primeval Spawn.
  [
    /^Exile the top (\w+) cards of your library\. You may cast any number of spells with total mana value (\d+) or less from among them without paying their mana costs\.$/,
    (m) => [node('exile_top', { amount: num(m[1]!)!, who: YOU }), node('cast_among_free', { what: MOVED, amount: 99, totalMV: Number(m[2]) })],
  ],
  // Mutated Cultist.
  [
    /^Remove all counters from up to one target permanent or opponent\. The next spell you cast this turn costs \{1\} less to cast for each counter removed this way\.$/,
    (_m, b) => {
      const what = aimed(b, { what: 'any', filter: {}, player: 'opponent', upTo: true, text: 'up to one target permanent or opponent' });
      return [node('remove_counters', { what, amount: 'all' }), node('next_spell', { filter: {}, reduce: { kind: 'counters_removed' } })];
    },
  ],
  // Reversal of Fortune.
  [
    /^Target opponent reveals their hand\. You may copy an instant or sorcery card in it\. If you do, you may cast the copy without paying its mana cost\.$/,
    (_m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      return [node('look_at_hand', { who, reveal: true }), choose(all(like({ ...SPELLS, zone: 'hand', ownedBy: who })), { amount: 1, optional: true, then: [node('cast_copy_of', { what: CREATED })] })];
    },
  ],
  // Saruman of Many Colors.
  [
    /^Each opponent mills (\w+) cards\. When one or more cards are milled this way, exile target enchantment, instant, or sorcery card with equal or lesser mana value than that spell from an opponent's graveyard\. Copy the exiled card\. You may cast the copy without paying its mana cost\.$/,
    (m) => {
      const filter = { zone: 'graveyard', owner: 'opponent', types: ['Enchantment', 'Instant', 'Sorcery'], manaValue: { op: 'le', n: 'X' } };
      const targets = [{ what: 'object', filter, text: "target enchantment, instant, or sorcery card with equal or lesser mana value than that spell from an opponent's graveyard" }] as unknown as Binder['targets'];
      return [
        node('mill', { amount: num(m[1]!)!, who: OPPONENTS }),
        when(amountIs({ kind: 'count_of', of: ref({ ref: 'milled_this_way' }) }, 'ge', 1), [reflexive(m[0]!, [move(T(0), 'exile'), node('cast_copy_of', { what: MOVED })], targets, { amount: mv(IT) })]),
      ];
    },
  ],
  // Zethi, Arcane Blademaster.
  [
    /^(Exile up to X target .+? cards from your graveyard, where X is .+?)\. Put a (\w+) counter on each of them\.$/,
    (m, b) => {
      const out = said(m[1]!, b);
      return out?.length === 1 && out[0]!.type === 'move' ? [{ ...out[0]!, counters: { [m[2]!]: 1 } } as EffectNode] : null;
    },
  ],
  [
    /^Copy each exiled card you own with a (\w+) counter on it\. You may cast the copies\.$/,
    (m) => [node('cast_copy_of', { what: all(like({ zone: 'exile', owner: 'you', counter: m[1]! })), pay: 'costs' })],
  ],
  // Wizard's Spellbook.
  [/^Copy that card\. You may cast the copy\.$/, () => [node('cast_copy_of', { what: MOVED, pay: 'costs' })]],
  [/^Copy that card\. You may cast the copy by paying (\{\d\}) rather than paying its mana cost\.$/, (m) => [node('cast_copy_of', { what: MOVED, pay: 'costs', pass: { cost: { mana: m[1]! } } })]],
  [/^Copy each card exiled with ~\. You may cast any number of the copies without paying their mana costs\.$/, () => [node('cast_copy_of', { what: EXILED_WITH })]],
  // Excess.
  [
    /^Create (an? \w+ token) for each creature you controlled that dealt combat damage to a player this turn\.$/,
    (m, b) => {
      const one = said(`Create ${m[1]}`, b)?.[0];
      return one?.type === 'create_token' ? [{ ...one, amount: { kind: 'damage_sources', filter: { ...CREATURE, controller: 'you' }, combat: true, to: EVERYONE } } as unknown as EffectNode] : null;
    },
  ],
  // Lucy MacLean, Positively Armed.
  [
    /^You may have target player other than its controller create a token that's a copy of it, then you draw a card if an opponent created a token this way\.(?: Do this only once each turn\.)?$/,
    (_m, b) => {
      const who = aimed(b, { what: 'player', who: { except: whoseIs(IT) }, text: 'target player other than its controller' });
      return [
        node('may_do', {
          doOnce: true,
          effects: [node('create_token', { amount: 1, copyOf: IT, who })],
          then: [when(cond('and', { all: [amountIs({ kind: 'count_of', of: CREATED }, 'ge', 1), cond('not', { cond: cond('player_is_you', { who }) })] }), [node('draw', { amount: 1, who: YOU })])],
        }),
      ];
    },
  ],
];

export const BEACON_LINES: OtherWords[] = [
  // Myr Superion; Imperiosaur; Hogaak, Arisen Necropolis.
  [
    /^Spend only mana produced by (creatures|basic lands) to cast (?:~|this spell)\.$/,
    (m) => [rule({ type: 'spend_only', from: m[1] === 'creatures' ? CREATURE : { types: ['Land'], basic: true } }, m[0]!)],
  ],
  [/^You can't spend mana to cast (?:~|this spell)\.$/, (m) => [rule({ type: 'spend_only' }, m[0]!)]],
  // Garland, Royal Kidnapper.
  [
    /^Whenever an opponent becomes the monarch, gain control of target creature that player controls for as long as they're the monarch\.$/,
    (m) => [
      triggered(m[0]!, { type: 'became_monarch', who: 'opponent' }, [node('gain_control', { what: T(0), while: { monarch: PLAYER } })], {
        targets: [{ what: 'object', filter: { ...CREATURE, controlledBy: PLAYER }, text: 'target creature that player controls' }] as never,
      }),
    ],
  ],
  [
    /^Creatures you control but don't own get \+(\d)\/\+(\d) and can't be sacrificed\.$/,
    (m) => [rule({ type: 'continuous', affected: all(like({ ...CREATURE, controller: 'you', notOwned: true })), power: Number(m[1]), toughness: Number(m[2]), rules: ['cant_be_sacrificed'] }, m[0]!)],
  ],
  // Knights of the Black Rose.
  [
    /^(Whenever an opponent becomes the monarch), if you were the monarch as the turn began, (.+)$/,
    (m) => [as(`${m[1]}, ${m[2]}`, (a) => (a.kind === 'triggered' ? { condition: cond('monarch', { who: 'you_as_turn_began' }) } : false), m[0]!)],
  ],
  // Fealty to the Realm.
  [/^The monarch controls enchanted creature\.$/, (m) => [rule({ type: 'continuous', affected: { ref: 'attached' }, control: 'monarch' }, m[0]!)]],
  [
    /^Enchanted creature attacks each combat if able and can't attack you\.$/,
    (m) => [as('Enchanted creature attacks each combat if able.', () => ({}), m[0]!), rule({ type: 'continuous', affected: { ref: 'attached' }, combat: { cantAttackYou: 'player' } }, m[0]!)],
  ],
  // Sengir, the Dark Baron.
  [
    /^Whenever another player loses the game, you gain life equal to that player's life total as the turn began\.$/,
    (m) => [triggered(m[0]!, { type: 'did', what: 'lost_game', who: 'opponent' }, [node('gain_life', { amount: { kind: 'life_as_turn_began' }, who: YOU })])],
  ],
  // Yurlok of Scorch Thrash.
  [/^A player losing unspent mana causes that player to lose that much life\.$/, (m) => [rule({ type: 'player_rule', who: 'each', rule: 'lost_mana_hurts' }, m[0]!)]],
  [
    /^(.*\{T\}): Each player adds ((?:\{[WUBRGC]\})+)\.$/,
    (m) => [as(`${m[1]}: Add ${m[2]}.`, (a) => (a.kind === 'activated' && a.mana ? { effects: [node('players_do', { players: EVERYONE, effects: a.effects })] } : false), m[0]!)],
  ],
  // Reed Richards, Smartest Man.
  [
    /^The first time you would draw a card each turn except the first card you draw during each of your draw steps, you draw (\w+) cards instead\.$/,
    (m) => [rule({ type: 'draw_replacement', firstEachTurn: true, exceptFirst: true, effects: [node('draw', { amount: num(m[1]!)!, who: YOU })] }, m[0]!)],
  ],
  // Fisher's Talent.
  [
    /^If you would create an? (\w+) token, create an? (\d+\/\d+ \w+ \w+ creature) token instead\.$/,
    (m) => [
      as(
        `If one or more creature tokens would be created under your control, that many ${m[2]} tokens are created instead.`,
        (a) => (a.kind === 'static' && (a.effect as { tokenFilter?: object }).tokenFilter ? { effect: { ...(a.effect as object), tokenFilter: { subtypes: [m[1]!] } } } : false),
        m[0]!,
      ),
    ],
  ],
  // Uba Mask.
  [
    /^If a player would draw a card, that player exiles that card face up instead\.$/,
    (m) => [rule({ type: 'draw_replacement', who: 'each', effects: [node('exile_top', { amount: 1, who: PLAYER })] }, m[0]!)],
  ],
  [
    /^Each player may play lands and cast spells from among cards they exiled with ~ this turn\.$/,
    (m) => {
      const such = { exiledWithSource: true, exiledThisTurn: true, owner: 'you' };
      return [rule({ type: 'play_pass', who: 'each', zones: ['exile'], lands: such, spells: such }, m[0]!)];
    },
  ],
  // Island Sanctuary.
  [
    /^If you would draw a card during your draw step, instead you may skip that draw\. If you do, until your next turn, you can't be attacked except by creatures with (\w+) and\/or (\w+)\.$/,
    (m) => {
      const no = rule({ type: 'attack_tax', banned: true, cost: '', filter: { ...CREATURE, notKeywords: [m[1]!, m[2]!] } }, m[0]!);
      return [rule({ type: 'draw_replacement', optional: true, condition: cond('step', { step: 'draw', yours: true }), effects: [node('standing_rule', { until: 'your_next_turn', abilities: [no] })] }, m[0]!)];
    },
  ],
  // Depala, Pilot Exemplar.
  [
    /^Each (\w+) you control gets \+(\d)\/\+(\d) as long as it's a creature\.$/,
    (m) => [rule({ type: 'continuous', affected: all(like({ controller: 'you', subtypes: [m[1]!], ...CREATURE })), power: Number(m[2]), toughness: Number(m[3]) }, m[0]!)],
  ],
  [
    /^(Whenever ~ becomes tapped, you may pay \{X\})\. If you do, reveal the top X cards of your library, put all (\w+) and (\w+) cards from among them into your hand, then put the rest on the bottom of your library in a random order\.$/,
    (m) => {
      const dig = node('dig', { amount: 'X', take: 99, to: 'hand', filter: { subtypes: [m[2]!, m[3]!] }, rest: 'bottom', order: 'random', reveal: true });
      const inner = (a: { effects?: EffectNode[] }) => a.effects?.length === 1 && a.effects[0]!.type === 'may_pay';
      return [as(`${m[1]}. If you do, draw X cards.`, (a) => (inner(a as never) ? { effects: [{ ...(a.effects as EffectNode[])[0]!, effects: [dig] }] } : false), m[0]!)];
    },
  ],
  // Sanctum Prelate.
  [/^As ~ enters, choose a number\.$/, (m) => [rule({ type: 'as_enters', choice: 'number', options: Array.from({ length: 31 }, (_, i) => String(i)) }, m[0]!)]],
  [
    /^Noncreature spells with mana value equal to the chosen number can't be cast\.$/,
    (m) => [rule({ type: 'cast_prohibition', who: 'each', filter: { notTypes: ['Creature'], manaValue: { op: 'eq', n: { kind: 'chosen_number' } } } }, m[0]!)],
  ],
  // Curie, Emergent Intelligence.
  [
    /^(Whenever ~ deals combat damage to a player), draw cards equal to its base power\.$/,
    (m) => [as(`${m[1]}, draw a card.`, () => ({ effects: [node('draw', { amount: stat(SELF, 'base_power'), who: YOU })] }), m[0]!)],
  ],
  [
    /^(\{1\}\{U\}, Exile another nontoken artifact creature you control): ~ becomes a copy of the exiled creature, except it has QUOTED_(\d+)\.?$/,
    (m, _name, env) => {
      const text = quoteOf(env, m[2]!);
      if (!/^Whenever this creature deals combat damage to a player, draw cards equal to its base power\.$/.test(text)) return null;
      const its = triggered(text, { type: 'deals_combat_damage', subject: SELF, to: 'player' }, [node('draw', { amount: stat(SELF, 'base_power'), who: YOU })]);
      return [as(`${m[1]}: Draw a card.`, () => ({ effects: [node('become_copy', { what: SELF, of: EXILED_WITH, except: { abilities: [its] } })] }), m[0]!)];
    },
  ],
  // Taii Wakeen, Perfect Shot.
  [
    /^Whenever a source you control deals noncombat damage to a creature equal to that creature's toughness, (draw a card)\.$/,
    (m) => [
      as(
        `Whenever a source you control deals noncombat damage to a creature, ${m[1]}.`,
        (a) => (a.kind === 'triggered' && (a.trigger as { type: string }).type === 'deals_damage' ? { trigger: { ...(a.trigger as object), while: amountIs({ kind: 'event' }, 'eq', stat(IT, 'toughness') as never) } } : false),
        m[0]!,
      ),
    ],
  ],
  // Spinerock Tyrant.
  [
    /^Whenever you cast an instant or sorcery spell with a single target, (you may copy it\. If you do, .+)$/,
    (m) => [
      as(
        `Whenever you cast an instant or sorcery spell, ${m[1]}`,
        (a) => (a.kind === 'triggered' ? { trigger: { ...(a.trigger as object), targets: { any: true }, while: amountIs({ kind: 'event' }, 'eq', 1) } as never } : false),
        m[0]!,
      ),
    ],
  ],
  // Lucy MacLean, Positively Armed.
  [
    /^Whenever a token enters, (you may have .+)$/,
    (m) => [as(`Whenever a token you control enters, ${m[1]}`, (a) => (a.kind === 'triggered' ? { trigger: { type: 'enters', subject: all(like({ token: true })) } as never } : false), m[0]!)],
  ],
  // Hand of Vecna.
  [
    /^Equip—Pay (\d+) life for each card in your hand\.?$/,
    (m) => [as('Equip {0}', (a) => (a.kind === 'activated' ? { cost: { other: [{ type: 'pay_life', amount: { kind: 'cards', zone: 'hand', who: 'you', times: Number(m[1]) } }] } as never } : false), m[0]!)],
  ],
  [
    /^At the beginning of combat on your turn, equipped creature or a creature you control named (\w+) gets \+X\/\+X until end of turn, where X is the number of cards in your hand\.$/,
    (m) => {
      const n = { kind: 'cards', zone: 'hand', who: 'you' };
      const either = ref({ ref: 'together', of: [{ ref: 'attached' }, all(like({ ...CREATURE, controller: 'you', name: m[1]! }))] });
      return [as('At the beginning of combat on your turn, draw a card.', () => ({ effects: [choose(either, { amount: 1, then: [modify(CREATED, { power: n, toughness: n })] })] }), m[0]!)];
    },
  ],
  // Overencumbered.
  [
    /^When ~ enters, enchanted opponent creates an? (\w+) token, an? (\w+) token, and an? (\w+) token\.$/,
    (m) => [
      as(
        `When ~ enters, create a ${m[1]} token, a ${m[2]} token, and a ${m[3]} token.`,
        (a) => (a.kind === 'triggered' ? { effects: (a.effects as EffectNode[]).map((e) => ({ ...e, who: { ref: 'enchanted_player' } })) } : false),
        m[0]!,
      ),
    ],
  ],
  [
    /^At the beginning of combat on enchanted opponent's turn, that player may pay (\{1\}) for each artifact they control\. If they don't, creatures can't attack this combat\.$/,
    (m) => {
      const n = { kind: 'count', filter: { types: ['Artifact'], controlledBy: PLAYER } };
      return [triggered(m[0]!, { type: 'phase', step: 'beginning_of_combat', whose: 'enchanted' }, [node('unless_pays', { payer: PLAYER, cost: '', costX: n, effects: [modify(all(CREATURE), { rules: ['cant_attack'] }, 'eoc')] })])];
    },
  ],
  // Loot Dispute.
  [
    /^Whenever you attack the player who has the initiative, (.+)$/,
    (m) => [
      as(
        `Whenever you attack, ${m[1]}`,
        (a) => (a.kind === 'triggered' ? { trigger: { type: 'you_attack', while: amountIs({ kind: 'players', who: 'opponents', attackedNow: true, initiative: true }, 'ge', 1) } as never } : false),
        m[0]!,
      ),
    ],
  ],
  // Etrata, Deadly Fugitive.
  [
    /^Face-down creatures you control have QUOTED_(\d+)\.?$/,
    (m, _name, env) => {
      const text = quoteOf(env, m[1]!);
      const q = /^((?:\{\w\})+): Turn this creature face up\. If you can't, exile it, then you may cast the exiled card without paying its mana cost\.$/.exec(text);
      if (!q) return null;
      const effects = [node('turn_face_up', { what: SELF }), when(isA(SELF, { faceDown: true }), [move(SELF, 'exile'), node('cast_free', { what: MOVED })])];
      const its = { kind: 'activated', text, cost: { mana: q[1]! }, effects } as unknown as AbilityNode;
      return [rule({ type: 'continuous', affected: all(like({ ...CREATURE, controller: 'you', faceDown: true })), keywords: [having(text, its)] }, m[0]!)];
    },
  ],
  [
    /^(Whenever an? \w+ you control deals combat damage to an opponent), cloak the top card of that player's library\.$/,
    (m) => [as(`${m[1]}, draw a card.`, () => ({ effects: [node('manifest', { amount: 1, cloak: true, from: PLAYER })] }), m[0]!)],
  ],
  // Primeval Spawn.
  [
    /^If ~ would enter and it wasn't cast or no mana was spent to cast it, exile it instead\.$/,
    (m) => [rule({ type: 'enter_exile_uncast', filter: { isSource: true } }, m[0]!)],
  ],
  // Cryptic Gateway.
  [
    /^(Tap two untapped creatures you control: You may put a creature card from your hand) that shares a creature type with each creature tapped this way onto the battlefield\.$/,
    (m) => [
      as(
        `${m[1]} onto the battlefield.`,
        (a) => {
          const text = JSON.stringify(a.effects);
          const such = text.replace('"types":["Creature"]', '"types":["Creature"],"sharesCreatureTypeWithTapped":true');
          return such !== text ? { effects: JSON.parse(such) } : false;
        },
        m[0]!,
      ),
    ],
  ],
  // Wayta, Trainer Prodigy.
  [
    /^(.+?: Target creature you control fights another target creature)\. This ability costs \{(\d)\} less to activate if it targets two creatures you control\.$/,
    (m) => [
      as(`${m[1]}.`, () => ({}), m[0]!),
      rule({ type: 'ability_cost_reduction', byYou: true, filter: { isSource: true }, targets: { objects: { ...CREATURE, controller: 'you' }, each: true }, amount: Number(m[2]) }, m[0]!),
    ],
  ],
  [
    /^If a creature you control being dealt damage causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time\.$/,
    (m) => [rule({ type: 'trigger_extra', cause: { event: 'damaged', filter: { ...CREATURE, controller: 'you' } }, source: { controller: 'you' }, permanent: true }, m[0]!)],
  ],
  // Elite Arcanist.
  [
    /^\{X\}, \{T\}: Copy the exiled card\. You may cast the copy without paying its mana cost\. X is the mana value of the exiled card\.$/,
    (m) => [as('{0}, {T}: Draw a card.', () => ({ effects: [node('cast_copy_of', { what: EXILED_WITH })], costReduction: { amount: 1, per: mv(EXILED_WITH), more: true } }), m[0]!)],
  ],
  // Eye of the Storm.
  [
    /^Whenever a player casts an instant or sorcery card, exile it\. Then that player copies each instant or sorcery card exiled with ~\. For each copy, the player may cast the copy without paying its mana cost\.$/,
    (m) => [
      triggered(m[0]!, { type: 'cast', who: 'any', filter: { ...SPELLS, notCopy: true } }, [
        move(IT, 'exile'),
        node('players_do', { players: PLAYER, effects: [node('cast_copy_of', { what: ref({ ref: 'among', of: EXILED_WITH, filter: { ...SPELLS, zone: 'exile' } }) })] }),
      ]),
    ],
  ],
  // Denry Klin, Editor in Chief.
  [
    /^~ enters with your choice of an? (\S+), ([\w ]+), or ([\w ]+) counter on it\.$/,
    (m) => {
      const kinds = [m[1]!, m[2]!, m[3]!].map((k) => k.replace(/ /g, '_'));
      return [rule({ type: 'as_enters', choice: 'counter_kind', options: kinds }, m[0]!)];
    },
  ],
  [
    /^Whenever a nontoken creature you control enters, if ~ has counters on it, put the same number of each kind of counter on that creature\.$/,
    (m) => [
      triggered(m[0]!, { type: 'enters', subject: all(like({ ...CREATURE, controller: 'you', token: false })) }, [node('put_same_counters', { from: SELF, to: IT })], { condition: isA(SELF, { counter: 'any' }) }),
    ],
  ],
  // Indominus Rex, Alpha.
  [
    /^As ~ enters, discard any number of creature cards\. It enters with a (\w+) counter on it if a card discarded this way has \1\. The same is true for (.+)\.$/,
    (m) => {
      const kinds = [m[1]!, ...m[2]!.split(/, (?:and )?/)].map((k) => k.replace(/ /g, '_'));
      const gone = ref({ ref: 'discarded_this_way' });
      return [
        rule(
          {
            type: 'as_enters',
            choice: 'do',
            effects: [
              node('discard', { amount: 99, anyNumber: true, who: YOU, filter: CREATURE }),
              ...kinds.map((k) => when(amountIs({ kind: 'count_of', of: gone, filter: { keywords: [k] } }, 'ge', 1), [counters(SELF, k, 1)])),
            ],
          },
          m[0]!,
        ),
      ];
    },
  ],
  // Weeping Angel.
  [
    /^If ~ would deal combat damage to a creature, prevent that damage and that creature's owner shuffles it into their library\.$/,
    (m) => [rule({ type: 'prevent_damage', damage: { by: { isSource: true }, combat: true, objects: CREATURE }, then: [move(IT, 'library', { position: 'shuffle' })] }, m[0]!)],
  ],
];

import type { EffectNode, Ref } from '@mtg/schema';
import { as } from './brink.js';
import { aimed, like, when } from './loose.js';
import { all, choose } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, LOOKED, mv, node, rule, SELF, triggered, whoseIs } from './rarer.js';
import { CREATED, move, YOU, type Reader } from './whole.js';

/** The most played cards that were still by hand, fourth round. */

const ref = (x: object): Ref => x as unknown as Ref;
const PLAYER: Ref = { ref: 'trigger_player' };
const ONTO: Ref = { ref: 'moved_onto' };
const PICKED: Ref = { ref: 'picked' };
const THOSE = { exiledWithSource: true };
const CASTER: Ref = { ref: 'caster' };
const players = (who: 'each' | 'opponents', more: object = {}): Ref => ref({ ref: 'players', who, ...more });
const OPPONENT = { what: 'player', player: 'opponent', text: 'target opponent' };
const thing = (text: string, filter: object, more: object = {}) => ({ what: 'object', filter: { zone: 'battlefield', ...filter }, text, ...more });
const given = (abilities: unknown[]) => [{ id: 'ability', abilities }];
/** "for each opponent": that many less. */
const UNDAUNTED = { generic: { kind: 'players', who: 'opponents', times: -1 } };
/** A nonland card from this player's hand, with time counters for its mana value. */
const awaits = (who: Ref): EffectNode[] => [
  choose(all(like({ zone: 'hand', ownedBy: who, notTypes: ['Land'] })), {
    amount: 1,
    optional: true,
    chooser: who,
    then: [move(CREATED, 'exile'), node('add_counters', { what: ONTO, counter: 'time', amount: mv(ONTO), gainSuspend: true })],
  }),
];

export const MARBLE: Reader[] = [
  // Teferi's Reproach.
  [
    /^Choose target opponent\. Until that player's next turn, they gain protection from everything and their life total can't change\. All nonland permanents they control phase out\.$/,
    (_, b) => {
      const who = aimed(b, OPPONENT);
      const gets = (what: string) => node('player_effect', { who, rule: what, until: 'until_their_next_turn' });
      return [gets('protection_everything'), gets('life_cant_change'), node('phase_out', { what: all(like({ controlledBy: who, notTypes: ['Land'] })) })];
    },
  ],
  // Durnan of the Yawning Portal.
  [
    /^Look at the top four cards of your library\. You may exile a creature card from among them\. Put the rest on the bottom of your library in any order\. For as long as that card remains exiled, you may cast it\. That spell has undaunted\.$/,
    () => [
      node('look_at_top', { amount: 4, who: YOU, quiet: true }),
      choose(LOOKED, { filter: CREATURE, amount: 1, optional: true, then: [move(CREATED, 'exile')] }),
      move(LOOKED, 'library', { position: 'bottom' }),
      node('grant_play', { what: ONTO, mode: 'cast', until: 'exiled', pass: UNDAUNTED }),
    ],
  ],
  // Marshland Bloodcaster.
  [/^Rather than pay the mana cost of the next spell you cast this turn, you may pay life equal to that spell's mana value\.$/, () => [node('next_spell', { filter: {}, life: true })]],
  // Leori, Sparktouched Hunter.
  [
    /^Choose a planeswalker type\. Until end of turn, whenever you activate an ability of a planeswalker of that type, copy that ability\. You may choose new targets for the copies\.$/,
    (m) => {
      const walker = all(like({ types: ['Planeswalker'], chosenType: true }));
      const ability = triggered(m[0]!, { type: 'activate', who: 'you', subject: walker }, [node('copy_spell', { what: IT, newTargets: true })]);
      return [node('choose_value', { choice: 'planeswalker_type', scope: 'resolution' }), node('turn_trigger', { until: 'eot', ability })];
    },
  ],
  // Pit Automaton.
  [
    /^When you next activate an exhaust ability that isn't a mana ability this turn, copy it\. You may choose new targets for the copy\.$/,
    (m) => [node('turn_trigger', { once: true, until: 'eot', ability: triggered(m[0]!, { type: 'activate', who: 'you', keyword: 'exhaust' }, [node('copy_spell', { what: IT, newTargets: true })]) })],
  ],
  // The Phasing of Zhalfir.
  [
    /^Another target nonland permanent phases out\. It can't phase in for as long as you control ~\.$/,
    (_, b) => [node('phase_out', { what: aimed(b, thing('another target nonland permanent', { notTypes: ['Land'], other: true })), until: 'controlled' })],
  ],
  // The Wedding of River Song.
  [
    /^Draw two cards, then you may exile a nonland card from your hand with a number of time counters on it equal to its mana value\. Then target opponent does the same\. Cards exiled this way that don't have suspend gain suspend\.$/,
    (_, b) => {
      const who = aimed(b, OPPONENT);
      return [YOU, who].flatMap((p) => [node('draw', { amount: 2, who: p }), ...awaits(p)]);
    },
  ],
  // Chaotic Transformation.
  [
    /^Exile up to one target artifact, up to one target creature, up to one target enchantment, up to one target planeswalker, and\/or up to one target land\. For each permanent exiled this way, its controller reveals cards from the top of their library until they reveal a card that shares a card type with it, puts that card onto the battlefield, then shuffles\.$/,
    (_, b) => {
      const them = ['Artifact', 'Creature', 'Enchantment', 'Planeswalker', 'Land'].map((t) => aimed(b, thing(`up to one target ${t.toLowerCase()}`, { types: [t] }, { count: 1, upTo: true })));
      const it: Ref = { ref: 'affected' };
      const who = whoseIs(it);
      return [
        move(ref({ ref: 'together', of: them }), 'exile'),
        node('for_each', { objects: ref({ ref: 'exiled_this_way' }), effects: [node('reveal_until', { filter: { sharesCardTypeWith: it }, who, to: 'battlefield', rest: 'shuffle' })] }),
      ];
    },
  ],
  // Gideon, Battle-Forged.
  [
    /^Up to one target creature an opponent controls attacks ~ during its controller's next turn if able\.$/,
    (_, b) => [node('attacks_player', { what: aimed(b, thing('up to one target creature an opponent controls', { ...CREATURE, controller: 'opponent' }, { count: 1, upTo: true })), until: 'their_next_turn' })],
  ],
  // Noble Heritage.
  [
    /^Each player may put two \+1\/\+1 counters on a creature they control\. For each opponent who does, you gain protection from that player until your next turn\.$/,
    () => {
      const safe = node('player_effect', { who: YOU, rule: 'protection', filter: { controlledBy: EACH }, until: 'your_next_turn' });
      const then = [node('add_counters', { what: CREATED, counter: '+1/+1', amount: 2 }), when(cond('not', { cond: cond('player_is_you', { who: EACH }) }), [safe])];
      const theirs = all(like({ ...CREATURE, controlledBy: EACH }));
      return [node('for_each', { players: players('each', { from: 'you' }), effects: [choose(theirs, { amount: 1, optional: true, chooser: EACH, then })] })];
    },
  ],
  // Hellish Rebuke.
  [
    /^Until end of turn, permanents your opponents control gain QUOTED_\d+\.$/,
    (_, b) => {
      const text = (b.env as { quotes?: string[] }).quotes?.[0] ?? '';
      if (!/^When this permanent deals damage to the player who cast .+, sacrifice this permanent\. You lose 2 life\.$/.test(text)) return null;
      const ability = triggered(text, { type: 'deals_damage', subject: SELF, to: 'player', while: cond('as_player', { who: CASTER, cond: cond('player_is_you', { who: PLAYER }) }) }, [node('sacrifice', { what: SELF }), node('lose_life', { amount: 2, who: YOU })]);
      return [node('modify', { what: all({ controller: 'opponent' }), until: 'eot', keywords: given([ability]) })];
    },
  ],
  // Quintorius, Loremaster.
  [
    /^Choose target card exiled with ~\. You may cast that card this turn without paying its mana cost\. If that spell would be put into a graveyard, put it on the bottom of its owner's library instead\.$/,
    (_, b) => [node('grant_play', { what: aimed(b, thing('target card exiled with it', { zone: 'exile', ...THOSE })), mode: 'cast', until: 'eot', free: true, pass: { exileOnLeave: 'library_bottom' } })],
  ],
  // Mavinda, Students' Advocate.
  [
    /^You may cast target instant or sorcery card from your graveyard this turn\. If that spell doesn't target a creature you control, it costs \{8\} more to cast this way\. If that spell would be put into your graveyard, exile it instead\.$/,
    (_, b) => {
      const it = aimed(b, thing('target instant or sorcery card from your graveyard', { zone: 'graveyard', owner: 'you', types: ['Instant', 'Sorcery'] }));
      return [node('grant_play', { what: it, mode: 'cast', until: 'eot', exileOnLeave: true, pass: { generic: 8, targets: { none: true, objects: { ...CREATURE, controller: 'you' } } } })];
    },
  ],
  // Flickerform.
  [
    /^Exile enchanted creature and all Auras attached to it\. At the beginning of the next end step, return that card to the battlefield under its owner's control\. If you do, return the other cards exiled this way to the battlefield under their owners' control attached to that creature\.$/,
    () => {
      const host: Ref = { ref: 'attached' };
      const auras = all(like({ subtypes: ['Aura'], attachedTo: host }));
      const others = ref({ ref: 'among', of: ONTO, filter: { notPicked: true } });
      const back = [
        choose(CREATED, { amount: 999, mark: true }),
        choose(others, { amount: 999 }),
        move(PICKED, 'battlefield'),
        when(amountIs({ kind: 'count_of', of: ONTO }, 'ge', 1), [move(CREATED, 'battlefield', { attachTo: ONTO })]),
      ];
      return [choose(ref({ ref: 'together', of: [host, auras] }), { amount: 999, mark: true }), choose(host, { amount: 999 }), move(PICKED, 'exile'), node('delayed', { step: 'end', effects: back })];
    },
  ],
  // The Omenkeel.
  [
    /^That player exiles that many cards from the top of their library\. You may play lands from among those cards for as long as they remain exiled\.$/,
    () => [node('exile_top', { amount: { kind: 'event' }, who: PLAYER }), node('grant_play', { what: ONTO, mode: 'play', until: 'exiled', filter: { types: ['Land'] } })],
  ],
  // Eternal Dominion.
  [
    /^Search target opponent's library for an artifact, creature, enchantment, or land card\. Put that card onto the battlefield under your control\. Then that player shuffles\.$/,
    (_, b) => {
      const library = aimed(b, OPPONENT);
      return [node('search', { filter: { zone: 'library', types: ['Artifact', 'Creature', 'Enchantment', 'Land'] }, amount: 1, to: 'battlefield', library }), node('shuffle', { who: library })];
    },
  ],
  // Neverending Torment.
  [
    /^Search target player's library for X cards, where X is the number of cards in your hand, and exile them\. Then that player shuffles\.$/,
    (_, b) => {
      const library = aimed(b, { what: 'player', text: 'target player' });
      return [node('search', { filter: { zone: 'library' }, amount: { kind: 'cards', zone: 'hand', who: 'you' }, to: 'exile', library }), node('shuffle', { who: library })];
    },
  ],
  // Herigast, Erupting Nullkite (with no cards in hand too).
  [/^You may exile your hand\. If you do, draw three cards\.$/, () => [node('may', { effects: [move(all({ zone: 'hand', owner: 'you' }), 'exile'), node('draw', { amount: 3, who: YOU })] })]],
  // Illusionist's Gambit.
  [
    /^Remove all attacking creatures from combat and untap them\. After this phase, there is an additional combat phase\. Each of those creatures attacks that combat if able\. They can't attack you or planeswalkers you control that combat\.$/,
    () => [
      choose(all(like({ ...CREATURE, combat: 'attacking' })), { amount: 999, mark: true }),
      node('remove_from_combat', { what: PICKED }),
      node('untap', { what: PICKED }),
      node('extra_combat'),
      node('modify', { what: PICKED, until: 'their_next_combat', rules: ['attacks_each_combat'], combat: { cantAttackYou: true } }),
    ],
  ],
];

export const MARBLE_LINES: OtherWords[] = [
  // Share the Spoils.
  [
    /^During each player's turn, that player may play a land or cast a spell from among cards exiled with ~, and they may spend mana as though it were mana of any color to cast that spell\. When they do, exile the top card of their library\.$/,
    (m) => {
      const then = triggered('When they do, exile the top card of their library.', { type: 'reflexive' }, [node('exile_top', { amount: 1, who: YOU })]);
      return [rule({ type: 'play_pass', zones: ['exile'], who: 'active', owner: 'any', lands: THOSE, spells: THOSE, once: true, anyColor: true, whenPlayed: then }, m[0]!)];
    },
  ],
  // Ian Malcolm, Chaotician.
  [
    /^During each player's turn, that player may cast a spell from among the cards they don't own exiled with ~, and mana of any type can be spent to cast it\.$/,
    (m) => [rule({ type: 'play_pass', zones: ['exile'], who: 'active', owner: 'any', spells: { ...THOSE, owner: 'opponent' }, once: true, anyColor: 'type' }, m[0]!)],
  ],
  // Eye of Duskmantle.
  [
    /^You may play lands and cast spells from among cards in your graveyard you've surveilled this turn\. If you cast a spell this way, you pay life equal to its mana value rather than paying its mana cost\.$/,
    (m) => {
      const those = { putThereThisTurn: 'surveilled' };
      return [rule({ type: 'play_pass', zones: ['graveyard'], own: true, lands: those, spells: those, life: true }, m[0]!)];
    },
  ],
  // River Song.
  [/^You draw cards from the bottom of your library rather than the top\.$/, (m) => [rule({ type: 'player_rule', who: 'you', rule: 'draws_from_bottom' }, m[0]!)]],
  [
    /^Whenever an opponent scries, surveils, or searches their library, (.+)$/,
    (m) => {
      const of = [{ type: 'scry', who: 'opponent', kinds: ['scry', 'surveil'] }, { type: 'searched', who: 'opponent' }];
      return [as(`Whenever an opponent draws a card, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: { type: 'either', of } as never }, m[0]!)];
    },
  ],
  // Sunken Palace.
  [
    /^(\{1\}\{U\}, \{T\}, Exile seven cards from your graveyard: Add \{U\}\.) When you spend this mana to cast a spell or activate an ability, copy that spell or ability\. You may choose new targets for the copy\.$/,
    (m) => {
      const copied = triggered(m[0]!, { type: 'mana_spent', abilities: true }, [node('copy_spell', { what: IT, newTargets: true })]);
      return [as(m[1]!, (a) => a.kind === 'activated' && { effects: (a.effects as EffectNode[]).map((e) => (e.type === 'add_mana' ? { ...e, abilities: [copied] } : e)) as never }, m[0]!)];
    },
  ],
  // Cosima, God of the Voyage.
  [
    /^At the beginning of your upkeep, you may exile ~\. If you do, it gains QUOTED_(\d+)\.$/,
    (m, _name, env) => {
      const text = env?.quotes?.[Number(m[1])] ?? '';
      if (!/^Whenever a land you control enters, if .+ is exiled, you may put a voyage counter on it\. If you don't, return .+ to the battlefield with X \+1\/\+1 counters on it and draw X cards, where X is the number of voyage counters on it\.$/.test(text)) return null;
      const x = { kind: 'chosen_number' };
      const back = [node('note_number', { amount: { kind: 'counters', counter: 'voyage', of: SELF } }), move(SELF, 'battlefield', { counters: { '+1/+1': x } }), node('draw', { amount: x, who: YOU })];
      const away = cond('is', { of: SELF, filter: { zone: 'exile', ...THOSE } });
      const lands = { type: 'enters', subject: all({ types: ['Land'], controller: 'you' }) };
      return [
        as('At the beginning of your upkeep, draw a card.', (a) => a.kind === 'triggered' && { effects: [node('may', { effects: [move(SELF, 'exile')] })] }, m[0]!),
        triggered(text, lands, [node('may_do', { effects: [node('add_counters', { what: SELF, counter: 'voyage', amount: 1 })], else: back })], { zone: 'exile', condition: away }),
      ];
    },
  ],
  // Herigast, Erupting Nullkite.
  [
    /^Each creature spell you cast has emerge\. The emerge cost is equal to its mana cost\.$/,
    (m) => [rule({ type: 'spell_keyword', keyword: 'emerge', keywords: [{ id: 'emerge', costIsManaCost: true }], filter: CREATURE }, m[0]!)],
  ],
  // Esix, Fractal Bloom.
  [
    /^The first time you would create one or more tokens during each of your turns, you may instead choose a creature other than ~ and create that many tokens that are copies of that creature\.$/,
    (m) => {
      const extra = { copyOf: all(like({ ...CREATURE, other: true })) };
      return [rule({ type: 'replace_quantity', event: 'tokens', who: 'you', op: 'swap', optional: true, firstEachTurn: true, extra, condition: cond('your_turn', { value: true }) }, m[0]!)];
    },
  ],
];

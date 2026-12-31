import type { EffectNode, Ref } from '@mtg/schema';
import { aimed, like, reflexive, said, when } from './loose.js';
import { all, choose, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { as } from './brink.js';
import { amountIs, cond, CREATURE, EACH, IT, LOOKED, MOVED, mv, node, rule, SELF, triggered } from './rarer.js';
import { CREATED, move, YOU, type Reader } from './whole.js';

/** What players choose in secret, vote for, part into piles or leave to a coin. */

const ref = (x: object): Ref => x as unknown as Ref;
const T0: Ref = { ref: 'target', index: 0 };
const PICKED = ref({ ref: 'picked' });
const UNPICKED = ref({ ref: 'unpicked' });
const EXILED_WITH = ref({ ref: 'exiled_with' });
const RIVAL = ref({ ref: 'chosen_opponent' });
const CHOSEN = ref({ ref: 'chosen_player' });
const PLAYER: Ref = { ref: 'trigger_player' };
const PERMANENT = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'];
const TURN = ref({ ref: 'turn_player' });
const players = (who: 'each' | 'opponents', more: object = {}): Ref => ref({ ref: 'players', who, ...more });
const EVERYONE = players('each');
const OPPONENTS = players('opponents');
const together = (...of: Ref[]): Ref => ref({ ref: 'together', of });
const modify = (what: Ref, more: object, until = 'eot'): EffectNode => node('modify', { what, until, ...more });
const put = (what: Ref, amount: unknown): EffectNode => node('add_counters', { what, counter: '+1/+1', amount });
const damage = (to: Ref, amount: unknown): EffectNode => node('deal_damage', { amount, to });
const draw = (amount: unknown, who: Ref = YOU): EffectNode => node('draw', { amount, who });
const life = (up: boolean, amount: unknown, who: Ref): EffectNode => node(up ? 'gain_life' : 'lose_life', { amount, who });
const votes = (option: string, more: object = {}) => ({ kind: 'votes', option, ...more });
const received = (of: Ref, more: object = {}) => ({ kind: 'votes', of, ...more });
const voted = (any: boolean): Ref => ref({ ref: 'voted', ...(any && { any: true }) });
const yours = like({ ...CREATURE, controller: 'you' });
const FLIP = node('flip_coin', {});
const won = cond('won_flip');
const lost = cond('won_flip', { not: true });
const OPPONENT = { what: 'player', player: 'opponent', text: 'target opponent' };
const creature = (text: string, more: object = {}) => ({ what: 'object', filter: { ...CREATURE, ...more }, text });
/** "Exile target …" and what else is read already, but only if. */
const onlyIf = (c: ReturnType<typeof cond>, list: EffectNode[] | null) => list && [when(c, list)];
/** They sacrifice what is in the piles chosen. */
const giveUp = node('sacrifice', { what: PICKED, byController: true });

export const GRANITE: Reader[] = [
  // Mob Verdict.
  [
    /^Each player secretly votes for another player, then those votes are revealed\. For each vote an opponent received, ~ deals (\d+) damage to that player and each creature that player controls\. For each vote you received, draw a card\.$/,
    (m) => {
      const n = received(EACH, { times: Number(m[1]) });
      const theirs = all(like({ ...CREATURE, controlledBy: EACH }));
      return [node('vote', { players: true, secret: true, other: true }), node('for_each', { players: OPPONENTS, effects: [damage(EACH, n), damage(theirs, n)] }), draw(received(YOU))];
    },
  ],
  // Elrond of the White Council.
  [
    /^Each player secretly votes for fellowship or aid, then those votes are revealed\. For each fellowship vote, the voter chooses a creature they control\. You gain control of each creature chosen this way, and they gain QUOTED_(\d+)\.? Then for each aid vote, put a \+1\/\+1 counter on each creature you control\.$/,
    (m, b) => {
      const text = (b.env as { quotes?: string[] }).quotes?.[Number(m[1])] ?? '';
      if (!/^This creature can't attack its owner\.?$/.test(text)) return null;
      const stays = rule({ type: 'continuous', affected: SELF, combat: { cantAttackOwner: true } }, text);
      return [
        node('vote', { options: ['fellowship', 'aid'], secret: true }),
        node('players_do', { players: EVERYONE, effects: [when(amountIs(votes('fellowship', { by: YOU }), 'ge', 1), [choose(all(yours), { amount: votes('fellowship', { by: YOU }), mark: true })])] }),
        node('gain_control', { what: PICKED }),
        modify(PICKED, { keywords: [{ id: 'ability', text, holds: true, abilities: [stays] }] }, 'game'),
        put(all(yours), votes('aid')),
      ];
    },
  ],
  // Vault 11: Voter's Dilemma.
  [
    /^Each player secretly votes for up to one creature, then those votes are revealed\. If no creature got votes, each player draws a card\. Otherwise, destroy each creature with the most votes or tied for most votes\.$/,
    () => [
      node('vote', { among: CREATURE, secret: true, optional: true }),
      when(amountIs({ kind: 'count_of', of: voted(true) }, 'eq', 0), [draw(1, EVERYONE)], [node('destroy', { what: voted(false) })]),
    ],
  ],
  // Malik, Grim Manipulator.
  [
    /^You and target opponent each secretly choose a creature that player controls\. Then those choices are revealed, and that player sacrifices those creatures\.$/,
    (_, b) => {
      const them = aimed(b, OPPONENT);
      return [node('vote', { among: like({ ...CREATURE, controlledBy: them }), who: together(YOU, them), secret: true }), node('sacrifice', { what: voted(true), byController: true })];
    },
  ],
  // Call to the Void.
  [
    /^Each player secretly chooses a creature they control and a creature they don't control\. Then those choices are revealed\. Destroy each creature chosen this way\.$/,
    () => [node('vote', { among: [yours, like({ ...CREATURE, controller: 'not_you' })], secret: true }), node('destroy', { what: voted(true) })],
  ],
  // The Toymaker's Trap.
  [
    /^Secretly choose a number between (\d+) and (\d+) that hasn't been chosen\. If you do, an opponent guesses which number you chose, then you reveal the number you chose\. If they guessed wrong, they lose life equal to the number they guessed and you draw a card\. If they guessed right, sacrifice ~\.$/,
    (m) => [node('guess_number', { min: Number(m[1]), max: Number(m[2]), else: [life(false, 'X', RIVAL), draw(1)], then: [node('sacrifice', { what: SELF })] })],
  ],
  // Expert-Level Safe.
  [
    /^You and target opponent each secretly choose 1, 2, or 3\. Then those choices are revealed\. If they match, sacrifice ~ and put all cards exiled with it into their owners' hands\. Otherwise, exile the top card of your library face down\.$/,
    (_, b) => {
      const them = aimed(b, OPPONENT);
      const options = ['1', '2', '3'];
      const match = cond('or', { any: options.map((x) => amountIs(votes(x), 'ge', 2)) });
      return [
        node('vote', { options, who: together(YOU, them), secret: true }),
        when(match, [node('sacrifice', { what: SELF }), move(EXILED_WITH, 'hand')], [node('exile_top', { amount: 1, who: YOU, faceDown: true })]),
      ];
    },
  ],
  // Itazura, Lingering Wick.
  [
    /^Exile the top (\w+) cards of your library\. Each opponent secretly chooses a number 0 or greater\. Then those numbers are revealed\. Choose an opponent with the highest number\. ~ deals that much damage to them, then they may cast a spell from among those cards without paying its mana cost\. You put a card from among them that wasn't cast this way into your hand\.$/,
    (m) => [
      node('exile_top', { amount: num(m[1]!)!, who: YOU }),
      choose(MOVED, { amount: 999, mark: true }),
      node('secret_numbers', { who: OPPONENTS }),
      node('choose_opponent', { among: players('opponents', { chose: 'highest' }) }),
      damage(RIVAL, { kind: 'highest_chosen' }),
      node('players_do', { players: RIVAL, effects: [node('cast_among_free', { what: PICKED, amount: 1 })] }),
      choose(PICKED, { filter: { zone: 'exile' }, amount: 1, then: [move(CREATED, 'hand')] }),
    ],
  ],
  // Stalking Leonin.
  [/^Secretly choose an opponent\.$/, () => [node('choose_opponent', { secret: true })]],
  [
    /^(Exile target creature that's attacking you) if it's controlled by the chosen player\.$/,
    (m, b) => onlyIf(cond('is', { of: T0, filter: like({ controlledBy: CHOSEN }) }), said(`${m[1]}.`, b)),
  ],
  // Emissary of Grudges.
  [
    /^(Choose new targets for target spell or ability) if it's controlled by the chosen player and if it targets you or a permanent you control\.$/,
    (m, b) => onlyIf(cond('entry_is', { of: T0, who: CHOSEN, targets: { you: true, filter: { controller: 'you' } } }), said(`${m[1]}.`, b)),
  ],
  // Guardian Archon.
  [
    /^You and target permanent you control each gain protection from the chosen player until end of turn\.$/,
    (_, b) => {
      const it = aimed(b, { what: 'object', filter: { controller: 'you' }, text: 'target permanent you control' });
      return [
        node('player_effect', { who: YOU, rule: 'protection', filter: like({ controlledBy: CHOSEN }), until: 'eot' }),
        modify(it, { keywords: [{ id: 'protection', text: 'the chosen player' }] }),
      ];
    },
  ],
  // A Killer Among Us.
  [
    /^(Create .+ tokens?)\. Then secretly choose (\w+), (\w+), or (\w+)\.$/,
    (m, b) => {
      const made = said(`${m[1]}.`, b);
      return made && [...made, node('choose_value', { choice: 'creature_type', options: [m[2]!, m[3]!, m[4]!], secret: true })];
    },
  ],
  [
    /^If target attacking creature token is the chosen type, put (\w+) \+1\/\+1 counters on it and it gains deathtouch until end of turn\.$/,
    (m, b) => {
      const it = aimed(b, creature('target attacking creature token', { combat: 'attacking', token: true }));
      return [when(cond('is', { of: it, filter: { chosenType: true } }), [put(it, num(m[1]!)!), modify(it, { keywords: [{ id: 'deathtouch' }] })])];
    },
  ],
  // Sail into the West.
  [
    /^Starting with you, each player votes for return or embark\. If return gets more votes, each player returns up to (\w+) cards from their graveyard to their hand, then you exile ~\. If embark gets more votes or the vote is tied, (each player may discard their hand and draw seven cards\.)$/,
    (m, b) => {
      const other = said(m[2]!.replace(/^e/, 'E'), b);
      const back = node('players_do', { players: EVERYONE, effects: [node('return_chosen', { filter: {}, amount: num(m[1]!)!, to: 'hand', optional: true })] });
      return other && [node('vote', { options: ['return', 'embark'] }), when(amountIs(votes('return'), 'gt', votes('embark') as unknown as number), [back, move(SELF, 'exile')], other)];
    },
  ],
  // Model of Unity, Grudge Keeper, Erestor of the Council.
  [
    /^You and each opponent who voted for a choice you voted for may scry (\d+)\.$/,
    (m) => [node('players_do', { players: together(YOU, players('opponents', { votedAlike: true })), effects: [node('may', { effects: [node('scry', { amount: Number(m[1]) })] })] })],
  ],
  [/^Each opponent who voted for a choice you didn't vote for loses (\d+) life\.$/, (m) => [life(false, Number(m[1]), players('opponents', { votedAlike: false }))]],
  [
    /^Each opponent who voted for a choice you voted for (creates a Treasure token)\. You scry X, where X is the number of opponents who voted for a choice you didn't vote for\. Draw a card\.$/,
    (m, b) => {
      const made = said(`Each opponent ${m[1]}.`, b)?.map((x) => ({ ...x, who: players('opponents', { votedAlike: true }) }) as EffectNode);
      return made ? [...made, node('scry', { amount: { kind: 'count_of', of: players('opponents', { votedAlike: false }) } }), draw(1)] : null;
    },
  ],
  // Make an Example.
  [
    /^Each opponent separates the creatures they control into two piles\. For each opponent, you choose one of their piles\. Each opponent sacrifices the creatures in their chosen pile\.$/,
    () => [node('split', { players: OPPONENTS, filter: yours, chooser: 'you' }), giveUp],
  ],
  // Whims of the Fates.
  [
    /^Starting with you, each player separates all permanents they control into three piles\. Then each player chooses one of their piles at random and sacrifices those permanents\.$/,
    () => [node('split', { players: players('each', { from: 'you' }), filter: { controller: 'you' }, piles: 3, chooser: 'random' }), giveUp],
  ],
  // Fight or Flight.
  [
    /^Separate all creatures that player controls into two piles\. Only creatures in the pile of their choice can attack this turn\.$/,
    () => [node('split', { players: TURN, filter: yours, separator: 'you' }), modify(all(like({ ...CREATURE, controlledBy: TURN, notPicked: true })), { rules: ['cant_attack'] })],
  ],
  // Stand or Fall.
  [
    /^For each defending player, separate all creatures that player controls into two piles and that player chooses one\. Only creatures in the chosen piles can block this turn\.$/,
    () => [node('split', { players: OPPONENTS, filter: yours, separator: 'you' }), modify(all(like({ ...CREATURE, notPicked: true })), { rules: ['cant_block'] })],
  ],
  // Bend or Break.
  [
    /^Each player separates all nontoken lands they control into two piles\. For each player, one of their piles is chosen by one of their opponents of their choice\. Destroy all lands in the chosen piles\. Tap all lands in the other piles\.$/,
    () => [node('split', { players: EVERYONE, filter: { types: ['Land'], token: false, controller: 'you' }, chooser: 'opponent' }), node('destroy', { what: PICKED }), node('tap', { what: UNPICKED })],
  ],
  // Raging River.
  [
    /^Each defending player divides all creatures without flying they control into a QUOTED_\d+ pile and a QUOTED_\d+ pile\. Then, for each attacking creature you control, choose QUOTED_\d+ or QUOTED_\d+\.? That creature can't be blocked this combat except by creatures with flying and creatures in a pile with the chosen label\.$/,
    () => {
      const by = (pile: Ref) => [modify(ref({ ref: 'affected' }), { combat: { blockableOnlyBy: { anyOf: [{ keywords: ['flying'] }, { those: pile }] } } }, 'eoc')];
      // (CR 802.2: all of your opponents.)
      return [
        node('split', { players: OPPONENTS, filter: like({ ...CREATURE, notKeywords: ['flying'], controller: 'you' }), chooser: 'none' }),
        node('for_each', { objects: all(like({ ...CREATURE, combat: 'attacking', controller: 'you' })), effects: [node('choose_one', { labels: ['Left', 'Right'], options: [by(PICKED), by(UNPICKED)] })] }),
      ];
    },
  ],
  // Fiery Gambit.
  [
    /^Flip a coin until you lose a flip or choose to stop flipping\. If you lose a flip, ~ has no effect\. If you win one or more flips, ~ deals (\d+) damage to target creature\. If you win two or more flips, ~ deals (\d+) damage to each opponent\. If you win three or more flips, draw (\w+) cards and untap all lands you control\.$/,
    (m, b) => {
      const it = aimed(b, creature('target creature'));
      const wins = (n: number, list: EffectNode[]) => when(amountIs({ kind: 'flips_won' }, 'ge', n), list);
      return [
        node('flip_coin', { untilLose: true, optional: true }),
        when(won, [damage(it, Number(m[1])), wins(2, [damage(OPPONENTS, Number(m[2]))]), wins(3, [draw(num(m[3]!)!), node('untap', { what: all(like({ types: ['Land'], controller: 'you' })) })])]),
      ];
    },
  ],
  // Game of Chaos.
  [
    /^Flip a coin\. If you win the flip, you gain 1 life and target opponent loses 1 life, and you decide whether to flip again\. If you lose the flip, you lose 1 life and that opponent gains 1 life, and that player decides whether to flip again\. Double the life stakes with each flip\.$/,
    (_, b) => [node('flip_for_life', { amount: 1, who: aimed(b, OPPONENT) })],
  ],
  // Mana Clash.
  [
    /^You and target opponent each flip a coin\. ~ deals (\d+) damage to each player whose coin comes up tails\. Repeat this process until both players' coins come up heads on the same flip\.$/,
    (m, b) => {
      const them = aimed(b, OPPONENT);
      const tails = players('each', { tails: true });
      const round = [node('flip_coin', { who: YOU }), node('flip_coin', { who: them }), damage(tails, Number(m[1]))];
      return [node('repeat', { effects: round, while: amountIs({ kind: 'count_of', of: tails }, 'ge', 1) })];
    },
  ],
  // Mogg Assassin.
  [
    /^You choose target creature an opponent controls, and that opponent chooses target creature\. Flip a coin\. If you win the flip, destroy the creature you chose\. If you lose the flip, destroy the creature your opponent chose\.$/,
    (_, b) => {
      const mine = aimed(b, creature('target creature an opponent controls', { controller: 'opponent' }));
      const theirs = aimed(b, { what: 'opponents_choice', of: creature('target creature'), byControllerOf: 0, text: 'target creature that opponent chooses' });
      return [FLIP, when(won, [node('destroy', { what: mine })]), when(lost, [node('destroy', { what: theirs })])];
    },
  ],
  // Risky Move.
  [
    /^Choose a creature you control and an opponent\. Flip a coin\. If you lose the flip, that opponent gains control of that creature\.$/,
    () => [choose(all(yours), { amount: 1, mark: true }), node('choose_opponent', {}), FLIP, when(lost, [node('gain_control', { what: PICKED, to: RIVAL })])],
  ],
  // Goblin Assassin.
  [
    /^Each player flips a coin\. Each player whose coin comes up tails sacrifices a creature of their choice\.$/,
    () => [node('players_do', { players: EVERYONE, effects: [FLIP] }), node('sacrifice_choice', { who: players('each', { tails: true }), filter: CREATURE, amount: 1 })],
  ],
  // Desperate Gambit.
  [
    /^Choose a source you control and flip a coin\. If you win the flip, the next time that source would deal damage this turn, it deals double that damage instead\. If you lose the flip, the next time it would deal damage this turn, prevent that damage\.$/,
    () => {
      const next = (more: object) => [node('prevent', { by: PICKED, amount: 'all', once: true, ...more })];
      return [choose(all(like({ controller: 'you', anyOf: [{ zone: 'battlefield' }, { zone: 'stack' }] })), { amount: 1, mark: true }), FLIP, when(won, next({ times: 2 })), when(lost, next({}))];
    },
  ],
  // The Celestial Toymaker.
  [
    /^Look at the top (\w+) cards of your library\. Exile any number of them in a face-down pile and the rest in a face-up pile\. Defending player chooses one of those piles\. Put that pile into your hand\.$/,
    (m) => [node('exile_piles', { amount: num(m[1]!)!, who: PLAYER })],
  ],
  [
    /^Each opponent loses (\d+) life for each spell or ability that caused one or more players to guess or to group cards or permanents into a pile this turn\.$/,
    (m) => [life(false, { kind: 'grouped_this_turn', times: Number(m[1]) }, OPPONENTS)],
  ],
  // Chaos Dragon.
  [
    /^Each player rolls a d20\. If one or more opponents had the highest result, ~ can't attack those players or planeswalkers they control this combat\.$/,
    () => [
      node('players_do', { players: EVERYONE, effects: [node('roll_die', { sides: 20 })] }),
      node('players_do', { players: players('opponents', { rolledHighest: true }), effects: [modify(SELF, { combat: { cantAttackYou: true } }, 'eoc')] }),
    ],
  ],
  // Celebr-8000.
  [
    /^Roll two six-sided dice\. For each result of 1, ~ gets \+1\/\+1 until end of turn\. For each other result, it gains the indicated ability until end of turn\. If you rolled doubles, it also gains double strike until end of turn\.((?: • \d — [a-z ]+)+)$/,
    (m) => {
      const times = (n: number) => ({ kind: 'die_result', each: n });
      const gains = (id: string) => modify(SELF, { keywords: [{ id }] });
      const rows = [...m[1]!.matchAll(/ • (\d) — ([a-z ]+?)(?= •|$)/g)].map((x) => [Number(x[1]), x[2]!.replace(/ /g, '_')] as const);
      const doubles = cond('or', { any: [1, 2, 3, 4, 5, 6].map((n) => amountIs(times(n), 'ge', 2)) });
      return [
        node('roll_die', { sides: 6, count: 2 }),
        when(amountIs(times(1), 'ge', 1), [modify(SELF, { power: times(1), toughness: times(1) })]),
        ...rows.map(([n, id]) => when(amountIs(times(n), 'ge', 1), [gains(id)])),
        when(doubles, [gains('double_strike')]),
      ];
    },
  ],
  // Journey to the Lost City.
  [/^You may put a land card from among those cards onto the battlefield\.$/, () => [choose(MOVED, { filter: { types: ['Land'] }, amount: 1, optional: true, then: [move(CREATED, 'battlefield')] })]],
  [
    /^(Create a .+ creature token), then put a \+1\/\+1 counter on it for each creature card among those cards\.$/,
    (m, b) => {
      const made = said(`${m[1]}.`, b);
      return made && [...made, put(CREATED, { kind: 'count_of', of: MOVED, filter: { types: ['Creature'] } })];
    },
  ],
  [
    /^Put all permanent cards exiled with ~ onto the battlefield, then sacrifice it\.$/,
    () => [move(all(like({ zone: 'exile', exiledWithSource: true, types: PERMANENT })), 'battlefield'), node('sacrifice', { what: SELF })],
  ],
  // Invasion of Arcavios.
  [
    /^Search your library, graveyard, and\/or outside the game for an instant or sorcery card you own, reveal it, and put it into your hand\. If you search your library this way, shuffle\.$/,
    () => {
      const types = ['Instant', 'Sorcery'];
      const search = node('search', { filter: { zone: 'library', owner: 'you', types }, amount: 1, to: 'hand', reveal: true, zones: ['library', 'graveyard'] });
      return [search, when(amountIs({ kind: 'moved_this_way', how: 'any', to: 'hand' }, 'eq', 0), [node('wish', { filter: { types }, optional: true, reveal: true })])];
    },
  ],
];

export const GRANITE_LINES: OtherWords[] = [
  // Emissary of Grudges, Guardian Archon.
  [/^As ~ enters, secretly choose an opponent\.$/, (m) => [rule({ type: 'as_enters', choice: 'player', opponent: true, secret: true }, m[0]!)]],
  // Model of Unity, Grudge Keeper, Erestor of the Council.
  [
    /^Whenever players finish voting, (.+)$/,
    (m) => [as(`Whenever you cast a spell, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: { type: 'did', what: 'finished_voting', who: 'any' } }, m[0]!)],
  ],
  // Xenosquirrels, Night Shift of the Living Dead.
  [
    /^After you roll a die, you may (?:remove a (\S+) counter from ~|pay (\d+) life)\. If you do, increase or decrease the result by 1\.( Do this only once each turn\.)?$/,
    (m) => [rule({ type: 'after_roll', ...(m[1] ? { counter: m[1] } : { life: Number(m[2]) }), ...(m[3] && { oncePerTurn: true }) }, m[0]!)],
  ],
  // Priority Boarding.
  [
    /^Whenever you roll a die, you may reveal the top card of your library\. Do this only once each turn\. Whenever you reveal a card with mana value less than the result this way, you may exile it\. If you do, you may play it this turn\.$/,
    (m) => {
      const play = node('grant_play', { what: MOVED, mode: 'play', until: 'eot' });
      const take = when(cond('is', { of: CREATED, filter: { zone: 'library' } }), [node('may_do', { effects: [move(CREATED, 'exile')], then: [play] })]);
      const then = [choose(LOOKED, { amount: 999 }), reflexive('When you do, you may exile it. If you do, you may play it this turn.', [take])];
      const look = node('look_at_top', { amount: 1, who: YOU, reveal: true });
      const cheap = when(amountIs(mv(LOOKED), 'lt', { kind: 'die_result' }), then);
      return [triggered(m[0]!, { type: 'die_rolled', who: 'you' }, [node('may_do', { effects: [look], then: [cheap], doOnce: true })], { doOnce: true })];
    },
  ],
  // Chancellor of the Annex.
  [
    /^You may reveal (?:~|this card) from your opening hand\. If you do, when each opponent casts their first spell of the game, counter that spell unless that player pays (\{\d+\})\.$/,
    (m) => {
      const text = `When each opponent casts their first spell of the game, counter that spell unless that player pays ${m[1]}.`;
      const first = triggered(text, { type: 'cast', who: 'opponent', filter: {}, while: amountIs({ kind: 'spells_cast_this_game', player: PLAYER }, 'eq', 1) }, [
        node('unless_pays', { payer: PLAYER, cost: m[1]!, effects: [node('counter', { what: IT })] }),
      ]);
      return [rule({ type: 'opening_reveal', abilities: [first] }, m[0]!)];
    },
  ],
  // Whtz, the Bibliophile. (CR 100.2a: how a deck is built is nothing to a game.)
  [/^A deck with this commander has no maximum deck size\.$/, (m) => [rule({ type: 'deck_rule' }, m[0]!)]],
  [
    /^(\{.+: .+\.) This ability costs (\{\d+\}) less to activate if you had (\d+) or more cards in your starting deck\.$/,
    (m) => [as(m[1]!, (a) => a.kind === 'activated' && { costReduction: { amount: Number(m[2]!.slice(1, -1)), condition: amountIs({ kind: 'starting_deck' }, 'ge', Number(m[3])) } }, m[0]!)],
  ],
  // Risky Move.
  [
    /^When you gain control of ~ from another player, (.+)$/,
    (m) => [as(`Whenever you cast a spell, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: { type: 'control_gained', who: 'you', from: 'opponent', filter: { isSource: true } } }, m[0]!)],
  ],
];

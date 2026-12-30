import type { AmountExpr, ConditionNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { parseCount, parseForEach } from './amounts.js';
import type { Binder } from './binder.js';
import { parseCondition } from './conditions.js';
import { createdTokens } from './effects.js';
import { parseFilter, parseKeywordList, parseObjectRef, parsePlayerRef } from './nouns.js';
import { cap, cards, CHOSEN, CREATED, effectsOf, manaValue, MOVED, move, YOU, type Reader } from './whole.js';
import { COLOR_WORDS, isSubtype, parseAmount } from './words.js';

/**
 * Cards put onto the battlefield by an effect: what a player reveals, chooses from a hand or a graveyard, or is told to search for, each player's
 * part of it, and what is said of the cards once they're there.
 */
const SELF: Ref = { ref: 'self' };
const TRIGGER: Ref = { ref: 'trigger_object' };
const EACH: Ref = { ref: 'each_player' };
const LOOKED: Ref = { ref: 'looked_at' };
const PICKED: Ref = { ref: 'picked' };
const EXILED: Ref = { ref: 'exiled_this_way' };
const OPPONENT: Ref = { ref: 'chosen_opponent' };
const everyone = { ref: 'players', who: 'each' } as Ref;
const opponents = { ref: 'players', who: 'opponents' } as Ref;
const PERMANENT = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'];
const LAND: ObjectFilter = { types: ['Land'] };
const all = (filter: object): Ref => ({ ref: 'all', filter }) as Ref;
const among = (of: Ref, filter: object): Ref => ({ ref: 'among', of, filter }) as Ref;
const onto = (what: Ref, more: object = {}): EffectNode => move(what, 'battlefield', { under: 'you', ...more });
const node = (type: string, more: object = {}): EffectNode => ({ type, ...more }) as EffectNode;
const when = (cond: object, effects: EffectNode[], otherwise?: EffectNode[]): EffectNode => node('if', { cond, effects, ...(otherwise ? { else: otherwise } : {}) });
const is = (of: Ref, filter: object): ConditionNode => ({ type: 'is', of, filter }) as ConditionNode;
const cmp = (amount: object, op: string, n: number | object): ConditionNode => ({ type: 'amount', amount, op, n }) as ConditionNode;
const count = (filter: object, more: object = {}): AmountExpr => ({ kind: 'count', filter, ...more }) as AmountExpr;
const thisWay = (how: string, more: object = {}): AmountExpr => ({ kind: 'moved_this_way', how, ...more }) as AmountExpr;
const choose = (from: Ref, more: object): EffectNode => node('choose_among', { from, ...more });
const may = (yes: unknown, effects: EffectNode[]): EffectNode[] => (yes ? [node('may', { effects })] : effects);
const theyDo = (players: Ref, effects: EffectNode[]): EffectNode => node('players_do', { players, effects });
const forEach = (players: Ref, effects: EffectNode[]): EffectNode => node('for_each', { players, effects });
const lookAt = (amount: number | AmountExpr | string, who: Ref, reveal: boolean): EffectNode => node('look_at_top', { amount, who, ...(reveal ? { reveal: true } : { quiet: true }) });
const toBottom = (what: Ref): EffectNode => move(what, 'library', { position: 'bottom_random' });
const BARGAINED = { type: 'paid', cost: 'bargain' };
const inHand = { zone: 'hand', owner: 'you' };
const num = (w: string): number | null => {
  const n = parseAmount(w);
  return typeof n === 'number' ? n : null;
};
const target = (words: string, b: Binder): Ref | null => {
  const r = parseObjectRef(words, b);
  return r?.targeted ? r.ref : null;
};
/** What is said of somebody else, "they" being each in turn. */
const theirs = <T>(b: Binder, read: (c: Binder) => T): T => {
  const c = b.clone();
  c.player = EACH;
  return read(c);
};
/** "for a basic land card": each player who may, as many as they lost this way (CR 101.4), found at once. */
const mayFind = (filter: ObjectFilter, amount: AmountExpr, more: object): EffectNode =>
  forEach(everyone, [when(cmp(amount, 'ge', 1), [node('may', { who: EACH, effects: [node('search', { who: EACH, filter: { ...filter, zone: 'library', owner: 'you' }, amount, upTo: true, to: 'battlefield', ...more })] })])]);

export const ONTO: Reader[] = [
  // Clear the Land, Over the Top (CR 101.4: all of it at once).
  [
    /^Each player reveals (?:the top (\w+) cards of their library|a number of cards from the top of their library equal to ([^,]+)), puts all (.+? cards) (?:they )?revealed this way onto the battlefield( tapped)?, and (exiles the rest|puts the rest into their graveyard)\.$/,
    (m, b) => {
      const amount = m[1] ? num(m[1]) : theirs(b, (c) => parseCount(m[2]!, c));
      const filter = cards(m[3]!, b);
      return amount && filter ? [lookAt(amount, everyone, true), move(among(LOOKED, filter), 'battlefield', m[4] ? { tapped: true } : {}), move(LOOKED, m[5]!.startsWith('exiles') ? 'exile' : 'graveyard')] : null;
    },
  ],
  // Warp World; Glimpse of Tomorrow.
  [
    /^Each player shuffles all permanents they own into their library, then reveals that many cards from the top of their library\. Each player puts all artifact, creature, and land cards revealed this way onto the battlefield, then does the same for enchantment cards, then puts all cards revealed this way that weren't put onto the battlefield on the bottom of their library\.$/,
    () => [
      move(all({}), 'library', { position: 'shuffle' }),
      lookAt(thisWay('library', { ownedBy: EACH }), everyone, true),
      move(among(LOOKED, { types: ['Artifact', 'Creature', 'Land'] }), 'battlefield'),
      move(among(LOOKED, { types: ['Enchantment'] }), 'battlefield'),
      theyDo(everyone, [move(among(LOOKED, { owner: 'you' }), 'library', { position: 'bottom', order: 'any' })]),
    ],
  ],
  [
    /^Shuffle all permanents you own into your library, then reveal that many cards from the top of your library\. Put all non-Aura permanent cards revealed this way onto the battlefield, then do the same for Aura cards, then put the rest on the bottom of your library in a random order\.$/,
    () => [
      move(all({ owner: 'you' }), 'library', { position: 'shuffle' }),
      lookAt(thisWay('library', { ownedBy: YOU }), YOU, true),
      onto(among(LOOKED, { types: PERMANENT, notSubtypes: ['Aura'] })),
      onto(among(LOOKED, { subtypes: ['Aura'] })),
      toBottom(LOOKED),
    ],
  ],
  // The Great Aurora.
  [
    /^Each player shuffles all cards from their hand and all permanents they own into their library, then draws that many cards\.$/,
    () => [move({ ref: 'together', of: [all({}), all({ zone: 'hand' })] } as Ref, 'library', { position: 'shuffle' }), node('draw', { amount: thisWay('library', { ownedBy: EACH }), who: everyone })],
  ],
  // Collision of Realms.
  [
    /^Each player shuffles all creatures they own into their library\. Each player who shuffled a nontoken creature into their library this way reveals cards from the top of their library until they reveal a creature card, then puts that card onto the battlefield and the rest on the bottom of their library in a random order\.$/,
    () => [
      move(all({ types: ['Creature'] }), 'library', { position: 'shuffle' }),
      forEach(everyone, [when(cmp(thisWay('library', { ownedBy: EACH, token: false }), 'ge', 1), [node('reveal_until', { filter: { types: ['Creature'] }, who: EACH, to: 'battlefield', rest: 'bottom' })])]),
    ],
  ],
  // Eureka, Hypergenesis: one after the other, and again while anyone does (CR 608.2c).
  [
    /^Starting with you, each player may put an? (.+? card) from their hand onto the battlefield\. Repeat this process until no one puts a card onto the battlefield\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      const put = node('choose_from_hand', { who: YOU, filter, amount: 1, optional: true, then: 'battlefield' });
      return filter && [node('process_steps', { effects: [theyDo(everyone, [put]), when(cmp(thisWay('battlefield'), 'ge', 1), [node('repeat_process')])] })];
    },
  ],
  // Metamorphose, Wumpus Aberration, Charmed Griffin, Braids.
  [
    /^(target opponent|target player|that player|that opponent|the player|each other player|each player|each opponent) may put an? (.+? card) (?:from their hand onto the battlefield|onto the battlefield from their hand)( tapped)?\.$/i,
    (m, b) => {
      const filter = cards(m[2]!, b);
      if (!filter) return null;
      const put = node('choose_from_hand', { who: YOU, filter, amount: 1, then: 'battlefield', ...(m[3] ? { tapped: true } : {}) });
      if (/^each/i.test(m[1]!)) return [node('opponents_may', { effects: [put], ...(/^each player/i.test(m[1]!) ? { everyone: true } : {}) })];
      const that = /^that opponent$/i.test(m[1]!) && b.it?.ref === 'target' ? ({ ref: 'controller_of', of: b.it } as Ref) : null;
      const who = that ?? parsePlayerRef(m[1]!.toLowerCase(), b);
      return who && [theyDo(who, [node('may', { effects: [put] })])];
    },
  ],
  // From the Ashes, Wave of Vitriol, Krenko's Buzzcrusher.
  [
    /^For each (land|permanent|creature) (destroyed|sacrificed|exiled) this way, its controller may search their library for an? (.+? card), put (?:it|them) onto the battlefield( tapped)?, then shuffle\.$/,
    (m, b) => {
      const filter = cards(m[3]!, b);
      return filter && [mayFind(filter, thisWay(m[2]!, { ...(m[1] === 'permanent' ? {} : { types: [cap(m[1]!)] }), controlledBy: EACH }), m[4] ? { tapped: true } : {})];
    },
  ],
  [
    /^For each player, (destroy|exile) up to one ([^.]+?) that player controls\.$/i,
    (m, b) => {
      const pf = parseFilter(m[2]!.replace(/^/, 'a '), b) ?? parseFilter(m[2]!, b);
      if (/\btarget\b/.test(m[2]!) || !pf || pf.filter.zone || pf.filter.controller) return null;
      return [forEach(everyone, [choose(all({ ...pf.filter, controlledBy: EACH }), { amount: 1, optional: true, mark: true })]), m[1]!.toLowerCase() === 'destroy' ? node('destroy', { what: PICKED }) : move(PICKED, 'exile')];
    },
  ],
  // Natural Balance.
  [
    /^Each player who controls six or more lands chooses five lands they control and sacrifices the rest\. Each player who controls four or fewer lands may search their library for up to X basic land cards, put them onto the battlefield, then shuffle, where X is five minus the number of lands they control\.$/,
    () => {
      const own = { types: ['Land'], controlledBy: EACH };
      return [
        node('sacrifice_choice', { filter: LAND, amount: { ...(count(own) as object), plus: -5 }, who: everyone }),
        mayFind({ types: ['Land'], supertypes: ['Basic'] }, { ...(count(own) as object), times: -1, plus: 5 } as AmountExpr, {}),
      ];
    },
  ],
  // Scholarship Sponsor.
  [
    /^Each player who controls fewer lands than the player who controls the most lands searches their library for a number of basic land cards less than or equal to the difference, puts those cards onto the battlefield tapped, then shuffles\.$/i,
    () => {
      const less = { kind: 'sum', parts: [count(LAND, { most: true, anyPlayer: true }), { ...(count({ types: ['Land'], controlledBy: EACH }) as object), times: -1 }] };
      return [forEach(everyone, [when(cmp(less, 'ge', 1), [node('search', { who: EACH, filter: { types: ['Land'], supertypes: ['Basic'], zone: 'library', owner: 'you' }, amount: less, upTo: true, tapped: true, to: 'battlefield' })])])];
    },
  ],
  // Turtle Tracks.
  [
    /^Any number of target players may each (search their library .+)$/s,
    (m, b) => {
      const who = b.addTarget({ what: 'player', count: 99, upTo: true, text: 'any number of target players' } as never);
      const c = b.clone();
      const find = who && effectsOf(m[1]!.replace(/\btheir library\b/g, 'your library').replace(' under their control', '').replace(/^s/, 'S'), c);
      return find?.length === 1 && find[0]!.type === 'search' && c.targets.length === b.targets.length ? [theyDo(who!, [node('may', { effects: find })])] : null;
    },
  ],
  // Dredge the Mire, The Weaver King.
  [
    /^Each opponent chooses an? (.+? card) in their graveyard\. Put those cards onto the battlefield under your control\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      return filter && [forEach(opponents, [choose(all({ zone: 'graveyard', ownedBy: EACH }), { filter, amount: 1, chooser: EACH, mark: true })]), onto(PICKED)];
    },
  ],
  [
    /^(?:Then f|F)or each opponent, put an? (.+? card) from that player's graveyard that was put there from their library this turn onto the battlefield under your control\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      return filter && [forEach(opponents, [choose(all({ zone: 'graveyard', ownedBy: EACH, putThereThisTurn: 'library' }), { filter, amount: 1, mark: true })]), onto(PICKED)];
    },
  ],
  // Visions of Dread, Tariel.
  [
    /^(Target opponent|Target player) puts an? (.+? card) of their choice from their graveyard onto the battlefield under your control\.$/,
    (m, b) => {
      const who = parsePlayerRef(m[1]!.toLowerCase(), b);
      const filter = who && cards(m[2]!, b);
      return filter && [choose(all({ zone: 'graveyard', ownedBy: who }), { filter, amount: 1, chooser: who, then: [onto(CREATED)] })];
    },
  ],
  [
    /^Choose an? (.+? card) at random (?:from|in) (target opponent|target player)'s graveyard\. Put that card onto the battlefield under your control\.$/,
    (m, b) => {
      const who = parsePlayerRef(m[2]!, b);
      const filter = who && cards(m[1]!, b);
      if (filter) b.it = MOVED;
      return filter && [choose(all({ zone: 'graveyard', ownedBy: who }), { filter, amount: 1, random: true, then: [onto(CREATED)] })];
    },
  ],
  // Neyam Shai Murad.
  [
    /^You may have that player return (target permanent card from their graveyard) to their hand\. If you do, that player chooses a permanent card in your graveyard, then you put it onto the battlefield under your control\.$/i,
    (_m, b) => {
      const who = parsePlayerRef('that player', b);
      const card = who && b.addTarget({ what: 'object', filter: { types: PERMANENT, zone: 'graveyard', ownedBy: who }, text: "target permanent card from that player's graveyard" });
      return card && [node('may_do', { effects: [move(card, 'hand')], then: [choose(all({ zone: 'graveyard', owner: 'you' }), { filter: { types: PERMANENT }, amount: 1, chooser: who, then: [onto(CREATED)] })] })];
    },
  ],
  // Rona, Tolarian Obliterator.
  [
    /^(That source's controller|Target player|Target opponent|That player) exiles a card from their hand at random\.$/i,
    (m, b) => {
      const who = parsePlayerRef(m[1]!.replace(/^T/, 't'), b);
      b.it = MOVED;
      return who && [choose(all({ zone: 'hand', ownedBy: who }), { amount: 1, random: true, then: [move(CREATED, 'exile')] })];
    },
  ],
  // Manabond, Retraced Image, Mitotic Manipulation.
  [
    /^You may reveal your hand and put all (.+? cards) from it onto the battlefield\. If you do, discard your hand\.$/i,
    (m, b) => {
      const filter = cards(m[1]!, b);
      return filter && may(true, [node('look_at_hand', { who: YOU, reveal: true }), onto(all({ ...filter, ...inHand })), node('discard', { amount: 0, all: true, who: YOU })]);
    },
  ],
  [
    /^Reveal a card in your hand, then put that card onto the battlefield if it has the same name as a permanent\.$/,
    () => [choose(all(inHand), { amount: 1, reveal: true, then: [when(cmp(count({ sameNameAs: CREATED }), 'ge', 1), [onto(CREATED)])] })],
  ],
  [
    /^You may put one of (?:those cards|them) onto the battlefield if it has the same name as a permanent\.$/,
    (_m, b) => b.cards && [choose(b.cards, { amount: 1, optional: true, then: [when(cmp(count({ sameNameAs: CREATED }), 'ge', 1), [onto(CREATED)])] })],
  ],
  // Hew the Entwood.
  [
    /^Choose any number of (.+? cards) revealed this way\. Put all nonland cards chosen this way onto the battlefield, then put all land cards chosen this way onto the battlefield tapped, then put the rest on the bottom of your library in a random order\.$/,
    (m, b) => {
      const filter = b.cards && cards(m[1]!.replace(' and/or ', ' or '), b);
      return filter && [choose(b.cards!, { filter, optional: true, mark: true }), onto(among(PICKED, { notTypes: ['Land'] })), onto(among(PICKED, LAND), { tapped: true }), toBottom(b.cards!)];
    },
  ],
  // Zimone's Experiment, Thunderous Debut, Whiskervale Forerunner, Break Out: revealed first, and then where they go.
  [
    /^You may reveal up to two creature and\/or land cards from among them, then put the rest on the bottom of your library in a random order\. Put all land cards revealed this way onto the battlefield tapped and put all creature cards revealed this way into your hand\.$/,
    (_m, b) =>
      b.cards && [
        choose(b.cards, { filter: { types: ['Creature', 'Land'] }, amount: 2, optional: true, reveal: true, mark: true }),
        toBottom(among(b.cards, { notPicked: true })),
        onto(among(PICKED, LAND), { tapped: true }),
        move(among(PICKED, { types: ['Creature'] }), 'hand'),
      ],
  ],
  [
    /^You may reveal up to (\w+) (.+? cards) from among them\. If (?:~|this spell) was bargained, put the revealed cards onto the battlefield\. Otherwise, put the revealed cards into your hand\. Then shuffle\.$/,
    (m, b) => {
      const filter = b.cards && cards(m[2]!, b);
      const cond = filter && BARGAINED;
      return cond && [choose(b.cards!, { filter, amount: num(m[1]!), optional: true, reveal: true, mark: true }), when(cond, [onto(PICKED)], [move(PICKED, 'hand')]), node('shuffle', { who: YOU })];
    },
  ],
  [
    /^You may reveal an? (.+? card(?: with mana value \d+ or less)?) from among them\. (?:If that card has (mana value \d+ or less), you may put it onto the battlefield and it gains (haste) until end of turn|You may put it onto the battlefield if (it's your turn))\. If you (?:didn't put the revealed card|don't put it) onto the battlefield(?: this way)?, put it into your hand\.$/,
    (m, b) => {
      const filter = b.cards && cards(m[1]!, b);
      const less = m[2] && cards(`card with ${m[2]}`, b);
      const cond = less ? is(CREATED, less) : m[4] && parseCondition(m[4], b);
      if (!filter || !cond) return null;
      const hand = [move(CREATED, 'hand')];
      const put = [onto(CREATED), ...(m[3] ? [node('modify', { what: MOVED, until: 'eot', keywords: [{ id: m[3], text: m[3] }] })] : [])];
      return [choose(b.cards!, { filter, amount: 1, optional: true, reveal: true, then: [when(cond, [node('may_do', { effects: put, else: hand })], hand)] })];
    },
  ],
  // Getaway Barrel; Choco: "You may put one of them into your hand."
  [
    /^Put a random (.+? card) from among them onto the battlefield\.$/,
    (m, b) => {
      const filter = b.cards && cards(m[1]!, b);
      return filter && [choose(b.cards!, { filter, amount: 1, random: true, then: [onto(CREATED)] })];
    },
  ],
  [/^(You may p|P)ut one of (?:them|those cards) into your hand\.$/, (m, b) => b.cards && b.cards.ref !== 'all' ? [choose(b.cards, { amount: 1, ...(m[1] === 'P' ? {} : { optional: true }), then: [move(CREATED, 'hand')] })] : null],
  // Illuna: "Put that card onto the battlefield or into your hand."
  [
    /^Put that card onto the battlefield or into your hand\.$/,
    (_m, b) => b.card && [node('choose_one', { labels: ['onto the battlefield', 'into your hand'], options: [[onto(b.card)], [move(b.card, 'hand')]] })],
  ],
  // Dubious Challenge.
  [
    /^Look at the top (\w+) cards of your library, exile up to (\w+) (.+? cards) from among them, then shuffle\. (Target opponent) may choose one of the exiled cards and put it onto the battlefield under their control\. Put the rest onto the battlefield under your control\.$/,
    (m, b) => {
      const filter = cards(m[3]!, b);
      const who = filter && parsePlayerRef(m[4]!.toLowerCase(), b);
      const [n, up] = [num(m[1]!), num(m[2]!)];
      return who && n && up
        ? [lookAt(n, YOU, false), choose(LOOKED, { filter, amount: up, optional: true, then: [move(CREATED, 'exile')] }), node('shuffle', { who: YOU }), theyDo(who, [choose(EXILED, { amount: 1, optional: true, then: [onto(CREATED)] })]), onto(EXILED)]
        : null;
    },
  ],
  // Mimeofacture; Canoptek Wraith; March of Burgeoning Life.
  [
    /^Choose (target permanent an opponent controls)\. Search that player's library for a card with the same name and put it onto the battlefield under your control\. Then that player shuffles\.$/,
    (m, b) => {
      const what = target(m[1]!, b);
      return what && [node('search', { library: { ref: 'controller_of', of: what }, filter: { zone: 'library', sameNameAs: what }, amount: 1, to: 'battlefield' })];
    },
  ],
  [
    /^Choose (a land you control)\. Then search your library for up to (\w+) (basic land cards) which have the same name as the chosen land, put them onto the battlefield tapped, then shuffle\.$/i,
    (m, b) => {
      const n = num(m[2]!);
      const filter = cards(m[3]!, b);
      return n && filter ? [node('choose_object', { filter: { types: ['Land'], controller: 'you' } }), node('search', { filter: { ...filter, zone: 'library', owner: 'you', sameNameAs: CHOSEN }, amount: n, upTo: true, to: 'battlefield', tapped: true })] : null;
    },
  ],
  [
    /^Choose target creature with mana value less than X\. Search your library for a creature card with the same name as that creature, put it onto the battlefield tapped, then shuffle\.$/,
    (_m, b) => {
      const what = b.addTarget({ what: 'object', filter: { types: ['Creature'], manaValue: { op: 'lt', n: 'X' } } as ObjectFilter, text: 'target creature with mana value less than X' });
      return [node('search', { filter: { types: ['Creature'], zone: 'library', owner: 'you', sameNameAs: what }, amount: 1, to: 'battlefield', tapped: true })];
    },
  ],
  // Magmatic Hellkite.
  [
    /^Its controller searches their library for an? (.+? card), puts it onto the battlefield tapped with an? (\w+) counter on it, then shuffles\.$/,
    (m, b) => {
      const filter = b.it?.ref === 'target' && cards(m[1]!, b);
      return filter ? [node('search', { who: { ref: 'controller_of', of: b.it }, filter: { ...filter, zone: 'library', owner: 'you' }, amount: 1, to: 'battlefield', tapped: true, counters: { [m[2]!]: 1 } })] : null;
    },
  ],
  // Gaea's Balance.
  [
    /^Search your library for a land card of each basic land type, put those cards onto the battlefield, then shuffle\.$/,
    () => [node('search', { filter: { types: ['Land'], zone: 'library', owner: 'you' }, filters: ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].map((t) => ({ types: ['Land'], subtypes: [t] })), amount: 5, upTo: true, to: 'battlefield' })],
  ],
  // Elemental Teachings, Ecological Appreciation.
  [
    /^(Search your library (?:and graveyard )?for up to \w+ .+?) and reveal them\. An opponent chooses (\w+) of those cards\. (?:Put the chosen cards into your (graveyard) and the rest onto the battlefield( tapped)?, then shuffle|Shuffle the chosen cards into your library and put the rest onto the battlefield)\.$/,
    (m, b) => {
      const n = num(m[2]!);
      const found = effectsOf(`${m[1]}, put them onto the battlefield, then shuffle.`, b);
      if (!n || found?.length !== 1 || found[0]!.type !== 'search') return null;
      return [node('choose_opponent'), { ...found[0]!, divide: { chooser: OPPONENT, count: n, chosenTo: m[3] ?? 'library', restTo: 'battlefield', ...(m[4] ? { tapped: true } : {}) } }];
    },
  ],
  // Dragon's Approach, Sphinx's Approach: only if there are four to exile (CR 118.3).
  [
    /^(?:Then y|Y)ou may exile (?:~|this spell) and (\w+) cards named ~ from your graveyard\. If you do, (.+)$/s,
    (m, b) => {
      const n = num(m[1]!);
      const named = { zone: 'graveyard', owner: 'you', name: b.env.cardName };
      const then = n && effectsOf(m[2], b);
      return then ? [when(cmp({ kind: 'cards', zone: 'graveyard', who: 'you', filter: { name: b.env.cardName } }, 'ge', n), [node('may_do', { effects: [move(SELF, 'exile'), choose(all(named), { amount: n, then: [move(CREATED, 'exile')] })], then })])] : null;
    },
  ],
  // Kethek, Crucible Goliath.
  [
    /^You may (sacrifice [^.]+)\. If you do, reveal cards from the top of your library until you reveal an? (.+? card) with lesser mana value, put it onto the battlefield, then put the rest on the bottom of your library in a random order\.$/i,
    (m, b) => {
      const effects = effectsOf(`${m[1]}.`, b);
      const filter = effects?.length === 1 && cards(m[2]!, b);
      const was = filter && parseCount("the sacrificed creature's mana value", b);
      return was ? [node('may_do', { effects, then: [node('reveal_until', { filter: { ...filter, manaValue: { op: 'lt', n: was } }, to: 'battlefield', rest: 'bottom' })] })] : null;
    },
  ],
  // Shape Anew, Reweave, Audacious Swap, Mirror-Mad Phantasm.
  [
    /^The controller of (target \w+) sacrifices it, then reveals cards from the top of their library until they reveal an? (.+? card)\. That player puts that card onto the battlefield, then shuffles all other cards revealed this way into their library\.$/,
    (m, b) => {
      const what = target(m[1]!, b);
      const filter = what && cards(m[2]!, b);
      return filter && [node('sacrifice', { what, byController: true }), node('reveal_until', { filter, who: { ref: 'controller_of', of: what }, to: 'battlefield', rest: 'shuffle' })];
    },
  ],
  [
    /^(Target permanent)'s controller sacrifices it\. If the player does, they reveal cards from the top of their library until they reveal a permanent card that shares a card type with the sacrificed permanent, put that card onto the battlefield, then shuffle\.$/,
    (m, b) => {
      const what = target(m[1]!.toLowerCase(), b);
      const until = node('reveal_until', { filter: { types: PERMANENT, sharesCardTypeWith: what }, who: { ref: 'controller_of', of: what }, to: 'battlefield', rest: 'shuffle' });
      return what && [node('sacrifice', { what, byController: true }), when(cmp(thisWay('sacrificed'), 'ge', 1), [until])];
    },
  ],
  [
    /^The owner of (target [^.]+?) shuffles it into their library, then (exiles the top card of their library\. If it's a land card, they put it onto the battlefield\. Otherwise, they may cast it without paying its mana cost\.)$/,
    (m, b) => {
      const what = target(m[1]!, b);
      return what && [move(what, 'library', { position: 'shuffle' }), theyDo({ ref: 'owner_of', of: what } as Ref, [node('exile_top', { amount: 1, who: YOU }), when(is(CREATED, LAND), [onto(CREATED)], [node('cast_free', { what: CREATED })])])];
    },
  ],
  [
    /^(?:~|This creature)'s owner shuffles it into their library\. If that player does, they reveal cards from the top of that library until a card named ~ is revealed\. (?:The|That) player puts that card onto the battlefield and all other cards revealed this way into their graveyard\.$/,
    (_m, b) => [
      theyDo({ ref: 'owner_of', of: SELF } as Ref, [
        move(SELF, 'library', { position: 'shuffle' }),
        when(cmp(thisWay('library'), 'ge', 1), [node('reveal_until', { filter: { name: b.env.cardName }, to: 'battlefield', rest: 'graveyard' })]),
      ]),
    ],
  ],
  // Indomitable Creativity.
  [
    /^(Destroy [^.]+\.) For each permanent destroyed this way, its controller reveals cards from the top of their library until an? (.+? card) is revealed and exiles that card\. Those players put the exiled cards onto the battlefield, then shuffle\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const filter = first && cards(m[2]!, b);
      const lost = thisWay('destroyed', { controlledBy: EACH });
      return filter && [...first!, forEach(everyone, [when(cmp(lost, 'ge', 1), [node('reveal_until', { filter, amount: lost, who: EACH, to: 'battlefield', rest: 'shuffle' })])])];
    },
  ],
  // Hans Eriksson, Vivien's Invocation: a reflexive triggered ability (CR 603.12), about what was put there.
  [
    /^When (?:you put an? (\w+) card|an? (\w+) is put) onto the battlefield this way, (.+)$/s,
    (m, b) => {
      const kind = cards(`${m[1] ?? m[2]} card`, b);
      if (!kind) return null;
      const own = b.clone();
      Object.assign(own, { targets: [], damaged: null, it: MOVED, player: null });
      const effects = effectsOf(m[3], own);
      if (!effects?.length || own.unsupported) return null;
      const ability = { kind: 'triggered', text: `When a ${m[1] ?? m[2]} is put onto the battlefield this way, ${m[3]}`, trigger: { type: 'reflexive' }, effects, ...(own.targets.length ? { targets: own.targets } : {}) };
      return [when(cmp(thisWay('battlefield', kind), 'ge', 1), [node('reflexive', { abilities: [ability] })])];
    },
  ],
  // Bane, Lord of Darkness; Arni Metalbrow; Dermoplasm.
  [
    /^(Target opponent) may have you draw a card\. If they don't, (you may put .+)$/s,
    (m, b) => {
      const who = parsePlayerRef(m[1]!.toLowerCase(), b);
      const otherwise = who && effectsOf(m[2], b);
      return otherwise?.length ? [node('may_do', { who, effects: [node('draw', { amount: 1, who: YOU })], else: otherwise })] : null;
    },
  ],
  [
    /^You may put an? (.+? card) with (?:(equal or lesser) (toughness|power|mana value)|mana value less than that creature's (mana value)) from your hand onto the battlefield( tapped and attacking)?\.$/,
    (m, b) => {
      const filter = b.it?.ref === 'trigger_object' && cards(m[1]!, b);
      if (!filter) return null;
      const by = (m[3] ?? m[4])!;
      const than = { op: m[2] ? 'le' : 'lt', n: by === 'mana value' ? manaValue(TRIGGER) : { kind: 'stat', stat: by, of: TRIGGER } };
      return may(true, [node('choose_from_hand', { who: YOU, filter: { ...filter, [by === 'mana value' ? 'manaValue' : by]: than }, amount: 1, then: 'battlefield', ...(m[5] ? { tapped: true, attacking: true } : {}) })]);
    },
  ],
  [
    /^You may put a creature card with a morph ability from your hand onto the battlefield face up\. If you do, (return this creature to its owner's hand|return ~ to its owner's hand)\.$/i,
    () => [node('may_do', { effects: [node('choose_from_hand', { who: YOU, filter: { types: ['Creature'], keywords: ['morph', 'megamorph'] }, amount: 1, then: 'battlefield' })], then: [move(SELF, 'hand')] })],
  ],
  // Nissa of Shadowed Boughs, Swift Warkite.
  [
    /^You may put an? (.+? card)(?: with mana value (?:less than or equal to ([^.]+?)|(\d+) or less))? (?:from your hand or graveyard onto the battlefield|onto the battlefield from your hand or graveyard)(?: with (\w+) (\S+) counters? on it)?\.$/i,
    (m, b) => {
      const filter = cards(m[1]!, b);
      const n = m[2] ? parseCount(m[2], b) : m[3] ? Number(m[3]) : undefined;
      const counters = m[4] ? { counters: { [m[5]!]: num(m[4]) } } : {};
      if (!filter || n === null) return null;
      b.it = MOVED;
      return [choose(all({ anyOf: [inHand, { zone: 'graveyard', owner: 'you' }] }), { filter: { ...filter, ...(n !== undefined ? { manaValue: { op: 'le', n } } : {}) }, amount: 1, optional: true, then: [onto(CREATED, counters)] })];
    },
  ],
  // The First Tyrannic War; Summoner's Grimoire.
  [
    /^You may put an? (.+? card) from your hand onto the battlefield\. If its mana cost contains \{X\}, it enters with a number of (\S+) counters on it equal to ([^.]+)\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      const n = filter && parseCount(m[3]!, b);
      return n && [choose(all(inHand), { filter, amount: 1, optional: true, then: [when(is(CREATED, { xInCost: true }), [onto(CREATED, { counters: { [m[2]!]: n } })], [onto(CREATED)])] })];
    },
  ],
  [
    /^You may put an? (.+? card) from your hand onto the battlefield\. If that card is an enchantment card, it enters tapped and attacking\.$/i,
    (m, b) => {
      const filter = cards(m[1]!, b);
      return filter && [choose(all(inHand), { filter, amount: 1, optional: true, then: [when(is(CREATED, { types: ['Enchantment'] }), [onto(CREATED, { tapped: true, attacking: true })], [onto(CREATED)])] })];
    },
  ],
  // Call to the Kindred, Gate to the Aether.
  [
    /^You may look at the top (\w+) cards of your library\. If you do, you may put a creature card that shares a creature type with enchanted creature from among them onto the battlefield, then you put the rest of those cards on the bottom of your library in any order\.$/i,
    (m) => {
      const amount = num(m[1]!);
      return amount ? may(true, [node('dig', { amount, take: 1, to: 'battlefield', filter: { types: ['Creature'], sharesCreatureTypeWith: { ref: 'attached' } }, optional: true, rest: 'bottom', order: 'any' })]) : null;
    },
  ],
  [
    /^That player reveals the top card of their library\. If it's an? ([^.]+? card), the player may put it onto the battlefield\.$/i,
    (m, b) => {
      const who = parsePlayerRef('that player', b);
      const filter = who && cards(m[1]!, b);
      return filter && [theyDo(who, [node('dig', { amount: 1, take: 1, to: 'battlefield', filter, optional: true, rest: 'top', reveal: true })])];
    },
  ],
  // Trove Warden, Underworld Sentinel, Clone Shell; Emperor of Bones' kind: Chaos Shrine's Black Crystal, Ashiok, Omenpath Journey.
  [
    /^Put (?:each|all) (?:(.+?) )?cards? exiled with (?:it|~) onto the battlefield( under the control of that card's owner| under their owners' control)?\.$/i,
    (m, b) => {
      const filter = m[1] ? cards(`${m[1]} cards`, b) : {};
      const what = filter && (m[1] ? among({ ref: 'exiled_with' }, filter) : ({ ref: 'exiled_with' } as Ref));
      return what && [m[2] ? move(what, 'battlefield') : onto(what)];
    },
  ],
  [
    /^Turn the exiled card face up\. If it's an? (\w+) card, put it onto the battlefield under your control\.$/i,
    (m, b) => {
      const filter = cards(`${m[1]} card`, b);
      const it: Ref = { ref: 'exiled_with' };
      return filter && [node('turn_face_up', { what: it }), when(is(it, filter), [onto(it)])];
    },
  ],
  // Pyxis of Pandemonium.
  [
    /^Each player turns face up all cards they own exiled with ~, then puts all permanent cards among them onto the battlefield\.$/,
    () => [node('turn_face_up', { what: { ref: 'exiled_with' } }), move(among({ ref: 'exiled_with' }, { types: PERMANENT }), 'battlefield')],
  ],
  [
    /^You may put an? (.+? card) exiled with ~ onto the battlefield under your control(?: with an? (\w+) counter on it)?\.$/i,
    (m, b) => {
      const filter = cards(m[1]!, b);
      return filter && [choose({ ref: 'exiled_with' }, { filter, amount: 1, optional: true, then: [onto(CREATED, m[2] ? { counters: { [m[2]]: 1 } } : {})] })];
    },
  ],
  [
    /^Put an? (.+? card) with mana value X exiled with ~ onto the battlefield under your control\.(?: That creature is an? (\w+) in addition to its other types\.)?$/,
    (m, b) => {
      const filter = b.xAllowed && cards(m[1]!, b);
      return filter
        ? [
            node('choose_object', { filter: { ...filter, manaValue: { op: 'eq', n: 'X' }, zone: 'exile' }, among: { ref: 'exiled_with' } }),
            onto(CHOSEN),
            ...(m[2] ? [node('modify', { what: MOVED, until: 'game', types: [], subtypes: [m[2]], retainTypes: true })] : []),
          ]
        : null;
    },
  ],
  [
    /^Choose a card at random exiled with ~ and put it onto the battlefield( tapped)?\.$/i,
    (m) => [choose({ ref: 'exiled_with' }, { amount: 1, random: true, then: [move(CREATED, 'battlefield', m[1] ? { tapped: true } : {})] })],
  ],
  // Druidic Satchel: a card revealed, and what happens for each thing it may be.
  [
    /^Reveal the top card of your library\.((?: If it's an? (?:[a-z]+, )?[^.,]+? card, [^.]+\.){2,})$/,
    (m, b) => {
      const parts = [...m[1]!.matchAll(/ If it's an? ((?:[a-z]+, )?[^.,]+? card), ([^.]+\.)/g)].map((x) => {
        const filter = cards(x[1]!, b);
        const c = b.clone();
        c.it = c.card = LOOKED;
        const put = /^put (?:it|that card) onto the battlefield(?: under your control)?( tapped)?\.$/.exec(x[2]!);
        const effects = filter && (put ? [onto(LOOKED, put[1] ? { tapped: true } : {})] : effectsOf(x[2], c));
        return effects?.length && c.targets.length === b.targets.length ? when(is(LOOKED, filter!), effects) : null;
      });
      return parts.every(Boolean) ? [lookAt(1, YOU, true), ...(parts as EffectNode[])] : null;
    },
  ],
  // Impromptu Raid.
  [
    /^Reveal the top card of your library\. If it isn't an? (.+? card), put it into your graveyard\. Otherwise, put that card onto the battlefield\.(?: (.+))?$/s,
    (m, b) => {
      const filter = cards(m[1]!, b);
      b.it = MOVED;
      const then = filter && effectsOf(m[2], b);
      return then && [lookAt(1, YOU, true), when(is(LOOKED, filter), [onto(LOOKED), ...then], [move(LOOKED, 'graveyard')])];
    },
  ],
  // Hans Eriksson, Chorale of the Void.
  [
    /^Put (target [^.]+?|it|that card) onto the battlefield( under your control)? tapped and attacking( defending player or a planeswalker they control)?\.$/i,
    (m, b) => {
      const what = /^target/.test(m[1]!) ? target(m[1]!, b) : (b.card ?? b.it);
      return what && what.ref !== 'self' ? [move(what, 'battlefield', { ...(m[2] ? { under: 'you' } : {}), tapped: true, ...(m[3] ? { attacking: 'that_player', orPlaneswalker: true } : { attacking: true }) })] : null;
    },
  ],
  // Rona, Commander Spock: the card set apart just before.
  [
    /^(You may p|P)ut (?:it|that card) onto the battlefield( under your control)?( tapped)?\.$/,
    (m, b) => {
      const what = b.it ?? b.card;
      return what && ['moved_onto', 'looked_at'].includes(what.ref) ? may(m[1] !== 'P', [onto(what, m[3] ? { tapped: true } : {})]) : null;
    },
  ],
  [
    /^If it's an? (.+? card), you may put it onto the battlefield( tapped)?\.$/,
    (m, b) => {
      const filter = b.card?.ref === 'looked_at' && cards(m[1]!, b);
      return filter ? [when(is(LOOKED, filter), may(true, [onto(LOOKED, m[2] ? { tapped: true } : {})]))] : null;
    },
  ],
  [
    /^If that card is still on top of your library, (.+)$/s,
    (m, b) => {
      const then = b.cards?.ref === 'looked_at' && effectsOf(m[1], b);
      return then ? [when(cmp({ kind: 'count_of', of: LOOKED }, 'ge', 1), then)] : null;
    },
  ],
  // Lorcan, Warlock Collector.
  [
    /^You may pay life equal to its (power|toughness|mana value)\. If you do, (.+)$/is,
    (m, b) => {
      const n = b.it && b.it.ref !== 'self' ? { kind: 'stat', stat: m[1]!.replace(' ', '_').toLowerCase(), of: b.it } : null;
      const effects = n && effectsOf(m[2], b);
      return effects?.length ? [node('may_pay', { cost: '', lifeX: true, xIs: n, effects })] : null;
    },
  ],
  // Wave of Vitriol.
  [
    /^Each player sacrifices all ([^.]+?s), ([^.]+?s), and ([^.]+?s) they control\.$/,
    (m, b) => {
      const kinds = m.slice(1, 4).map((x) => parseFilter(x, b)?.filter ?? null);
      return kinds.every(Boolean) ? [node('sacrifice', { what: all({ anyOf: kinds }), byController: true })] : null;
    },
  ],
  // Ghouls' Night Out.
  [
    /^(For each player, choose an? .+? card in that player's graveyard\. Put those cards onto the battlefield under your control\.) They're (\w+) (\w+)s in addition to their other colors and types and they gain (\w+)\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const color = COLOR_WORDS[m[2]!];
      const keywords = first && parseKeywordList(m[4]!, b, 'granted');
      return keywords && color && isSubtype(m[3]!) ? [...first!, node('modify', { what: MOVED, until: 'game', types: [], retainTypes: true, subtypes: [m[3]], addColors: [color], keywords })] : null;
    },
  ],
  // Canoptek Wraith, Skirk Drill Sergeant: all of it only if the cost was paid.
  [
    /^You may pay ((?:\{[^}]+\})+)( and sacrifice (?:it|~))?\. If you do, ((?:choose a land you control|reveal the top card of your library)\b.+)$/is,
    (m, b) => {
      const effects = effectsOf(m[3], b);
      return effects?.length && !effects.some((e) => e.type === 'manual') ? [node('may_pay', { cost: m[1], ...(m[2] ? { with: [node('sacrifice', { what: SELF })] } : {}), effects })] : null;
    },
  ],
  // Silvan Reveler.
  [
    /^If you discard an? (.+? card) this way, put it from your graveyard onto the battlefield( tapped)?\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      const it: Ref = { ref: 'discarded_this_way' };
      return filter && [when(is(it, filter), [onto(it, m[2] ? { tapped: true } : {})])];
    },
  ],
  // Esper Origins.
  [
    /^If (?:~|this spell) was cast from a graveyard, exile it, then put it onto the battlefield transformed under its owner's control with an? (\w+) counter on it\.$/,
    (m, b) => {
      const cond = parseCondition('~ was cast from a graveyard', b);
      return cond && [when(cond, [move(SELF, 'exile'), move(SELF, 'battlefield', { transformed: true, counters: { [m[1]!]: 1 } })])];
    },
  ],
  // Back for Seconds.
  [
    /^Return (up to two target creature cards from your graveyard) to your hand\. If (?:~|this spell) was bargained, you may put one of those cards with (mana value \d+ or less) onto the battlefield instead of putting it into your hand\.$/,
    (m, b) => {
      const those = target(m[1]!, b);
      const filter = those && cards(`card with ${m[2]}`, b);
      return filter && [when(BARGAINED, [choose(those!, { filter, amount: 1, optional: true, then: [onto(CREATED)] })]), move(among(those!, { otherThan: MOVED }), 'hand')];
    },
  ],
  // Aberrant Return, Command the Dreadhorde.
  [
    /^Put one, two, or three target creature cards from graveyards onto the battlefield under your control\. Each of them enters with an additional (\S+) counter on it\.$/,
    (m, b) => {
      const what = target('one, two, or three target creature cards from graveyards', b);
      return what && [onto(what, { counters: { [m[1]!]: 1 } })];
    },
  ],
  [
    /^Choose any number of target creature and\/or planeswalker cards in graveyards\. ~ deals damage to you equal to the total mana value of those cards\. Put them onto the battlefield under your control\.$/,
    (_m, b) => {
      const what = b.addTarget({ what: 'object', filter: { types: ['Creature', 'Planeswalker'], zone: 'graveyard' }, count: 99, upTo: true, text: 'any number of target creature and/or planeswalker cards in graveyards' } as never);
      return [node('deal_damage', { amount: { kind: 'count_of', of: what, stat: 'mana_value' }, to: YOU }), onto(what)];
    },
  ],
  // Hunting Wilds.
  [
    /^If (?:~|this spell) was kicked, untap all (\w+) put onto the battlefield this way\. They become (\d+)\/(\d+) (\w+) creatures with haste that are still lands\.$/i,
    (m) => {
      const color = COLOR_WORDS[m[4]!];
      const become = { what: CREATED, until: 'game', types: ['Creature'], retainTypes: true, colors: [color], setPower: Number(m[2]), setToughness: Number(m[3]), keywords: [{ id: 'haste', text: 'haste' }] };
      return color ? [when({ type: 'kicked' }, [node('untap', { what: CREATED }), node('modify', become)])] : null;
    },
  ],
  // Expand the Sphere.
  [
    /^If you put fewer than two lands onto the battlefield this way, proliferate a number of times equal to the difference\.$/,
    () => [node('repeat', { times: { ...(thisWay('battlefield', { types: ['Land'] }) as object), times: -1, plus: 2 }, effects: [node('proliferate')] })],
  ],
  // The Gitrog's kind, Starfleet Communicator: "draw X cards, then you may put up to X land cards from your hand onto the battlefield tapped, where X is …"
  [
    /^Draw X cards, then (you may )?put up to X (.+? cards) from your hand onto the battlefield( tapped)?, where X is ([^.]+)\.$/i,
    (m, b) => {
      const filter = cards(m[2]!, b);
      const x = filter && parseCount(m[4]!, b);
      return x && [node('draw', { amount: x, who: YOU }), node('choose_from_hand', { who: YOU, filter, amount: x, optional: true, then: 'battlefield', ...(m[3] ? { tapped: true } : {}) })];
    },
  ],
  // Thieves' Auction.
  [
    /^(Exile all [^.]+\.) Starting with you, each player chooses one of the exiled cards and puts it onto the battlefield tapped under their control\. Repeat this process until all cards exiled this way have been chosen\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const left: Ref = { ref: 'exiled_with' };
      return first && [...first, node('process_steps', { effects: [theyDo(everyone, [choose(left, { amount: 1, then: [onto(CREATED, { tapped: true })] })]), when(cmp({ kind: 'count_of', of: left }, 'ge', 1), [node('repeat_process')])] })];
    },
  ],
  // --- tapped and attacking (CR 508.4) ---
  // Stampede Surfer, Shredder: one for each, attacking that player.
  [
    /^For each (other )?opponent, (?:you )?(create an? (?:.+? )?token(?: that's a copy of ~)?)(?: that's)? tapped and attacking that (?:player|opponent)(, except it isn't legendary)?\.(?: (.+))?$/is,
    (m, b) => {
      const made = effectsOf(`${m[2]}${m[3] ?? ''}.`, b);
      if (made?.length !== 1 || made[0]!.type !== 'create_token') return null;
      const others = m[1] ? parsePlayerRef('that player', b) : null;
      if (m[1] && !others) return null;
      const those = b.clone();
      createdTokens(those);
      const after = effectsOf(m[4], those);
      return after && [forEach({ ...opponents, ...(others ? { except: others } : {}) } as Ref, [{ ...made[0]!, tapped: true, attacking: true, attackingPlayer: EACH }]), ...after];
    },
  ],
  // Ghired.
  [/^Populate\. The token enters tapped and attacking\.$/i, () => [node('populate', { tapped: true, attacking: true })]],
  // Shark Shredder; Nick Fury, Spymaster.
  [
    /^Put ((?:up to one )?target [^.]+?) onto the battlefield under your control\. It enters tapped and attacking( that player)?\.$/i,
    (m, b) => {
      const what = target(m[1]!, b);
      return what && [onto(what, { tapped: true, attacking: m[2] ? 'that_player' : true })];
    },
  ],
  [
    /^You may put an? (.+? card(?: with mana value \d+ or less)?) from your hand onto the battlefield\. It enters tapped and attacking( and gains [^.]+)?\.$/i,
    (m, b) => {
      const filter = cards(m[1]!, b);
      const c = b.clone();
      c.it = MOVED;
      const then = filter && effectsOf(m[2] && `It ${m[2].slice(5)}.`, c);
      return then && [choose(all(inHand), { filter, amount: 1, optional: true, then: [onto(CREATED, { tapped: true, attacking: true }), ...then] })];
    },
  ],
  // The Last Ronin's Technique.
  [
    /^(Create [^.]+? tokens)\. If (?:~|this spell)'s sneak cost was paid, they enter tapped and attacking\.$/,
    (m, b) => {
      const made = effectsOf(`${m[1]}.`, b);
      return made?.length === 1 && made[0]!.type === 'create_token' ? [when({ type: 'paid', cost: 'sneak' }, [{ ...made[0]!, tapped: true, attacking: true }], made)] : null;
    },
  ],
  // Living Laser.
  [
    /^For each ([^,]+), create a token that's a copy of ~, except the token isn't legendary\. The tokens enter tapped and attacking\.(?: (.+))?$/is,
    (m, b) => {
      const amount = parseForEach(m[1]!, b);
      const made = amount && effectsOf("Create a token that's a copy of ~, except it isn't legendary.", b);
      const those = b.clone();
      createdTokens(those);
      const after = made?.length === 1 && effectsOf(m[2], those);
      return after ? [{ ...made![0]!, amount, tapped: true, attacking: true }, ...after] : null;
    },
  ],
  // The Neutrinos.
  [
    /^Exile (up to one target creature you own), then return it to the battlefield under your control tapped and attacking\.$/i,
    (m, b) => {
      const what = target(m[1]!, b);
      return what && [move(what, 'exile'), onto(what, { tapped: true, attacking: true })];
    },
  ],
  // Calamity, Galloping Inferno; Fortune, Loyal Steed.
  [
    /^Choose an? ([^.]+? that saddled it this turn) and create a tapped and attacking token that's a copy of it\. Sacrifice that token at the beginning of the next end step\. Repeat this process once\.$/i,
    (m, b) => {
      const filter = parseFilter(m[1]!, b)?.filter;
      return filter && !filter.zone
        ? [node('repeat', { times: 2, effects: [node('choose_object', { filter }), node('create_token', { amount: 1, copyOf: CHOSEN, who: YOU, tapped: true, attacking: true }), node('delayed', { step: 'end', effects: [node('sacrifice', { what: CREATED })] })] })]
        : null;
    },
  ],
  [
    /^At end of combat, exile (?:it|~) and up to one ([^.]+? that saddled it this turn), then return those cards to the battlefield under their owner's control\.$/i,
    (m, b) => {
      const filter = parseFilter(m[1]!, b)?.filter;
      return filter && !filter.zone
        ? [node('delayed', { step: 'end_of_combat', effects: [choose(all(filter), { amount: 1, optional: true, mark: true }), move({ ref: 'together', of: [SELF, PICKED] } as Ref, 'exile'), move(MOVED, 'battlefield')] })]
        : null;
    },
  ],
  // Endless Whispers.
  [
    /^Choose (target opponent)\. That player puts (?:this card|~) from its owner's graveyard onto the battlefield under their control at the beginning of the next end step\.$/i,
    (m, b) => {
      const who = parsePlayerRef(m[1]!, b);
      return who && [node('delayed', { step: 'end', effects: [theyDo(who, [onto(TRIGGER)])] })];
    },
  ],
];

/** What says the same as a sentence that is read. */
export const ONTO_REWORDED: readonly (readonly [RegExp, string | ((...m: string[]) => string)])[] = [
  // Gyrus.
  [/\bcreate a token that's a copy of that card and that's tapped and attacking\./g, "create a tapped and attacking token that's a copy of that card."],
  // Kari Zev, Stangg.
  [/\b([Cc]reate) ([A-Z][^,."]*?), an? legendary ([^."]+? token)\. (?:\2|It) enters /g, '$1 a legendary $3 named $2. The token enters '],
  // Thrilling Encore, Myojin of Grim Betrayal, Supper for Spiders; Faith's Reward.
  [/\bPut onto the battlefield under your control (all [^.]+? that were put there [^.]+?)\./g, 'Return $1 to the battlefield under your control.'],
  [/\bReturn to the battlefield (all [^.]+? that were put there [^.]+?)\./g, 'Return $1 to the battlefield.'],
  // From the Ashes, New Frontiers.
  [/ library for ([^.]+?),? and put (?:it|them) onto the battlefield( tapped)?(, where X is [^.]+)?\. Then each player who searched their library this way shuffles\./g, (_m, what, tapped, x) => ` library for ${what}, put ${/^an? /.test(what!) ? 'it' : 'them'} onto the battlefield${tapped ?? ''}, then shuffle${x ?? ''}.`],
  // Afterlife from the Loam.
  [/^For each player, choose up to one target creature card in that player's graveyard\. Put those cards onto the battlefield under your control\./, "For each player, put up to one target creature card from that player's graveyard onto the battlefield under your control."],
  // Through the Forest Gate.
  [/\b([Ll]ook at the top [^.]+? cards of your library), put (any number of [^.]+? from among them onto)/g, '$1. Put $2'],
  // Bounty of Skemfar, Choco.
  [/\b(You may put up to one [^.]+? from among them onto the battlefield(?: tapped)?) and (up to one [^.]+? from among them into your hand)\./g, '$1. You may put $2.'],
  [/\bThen put (any number of [^.]+? from among them onto the battlefield(?: tapped)?) and the rest /g, 'Put $1. Put the rest '],
  // Prince of Thralls.
  [/\b([Pp])ut that card onto the battlefield under your control unless that opponent pays /g, (_m, p) => `${p === 'P' ? 'R' : 'r'}eturn that card to the battlefield under your control unless that player pays `],
  // Tato Farmer, The Master.
  [/\bPut (target [^.]+? card in a graveyard that was milled this turn) onto the battlefield( tapped)? under your control\./g, (_m, what, tapped) => `Return ${what} to the battlefield${tapped ?? ''} under your control.`],
  // Commander Spock.
  [/\bif that spell's mana value is equal to or less than\b/g, "if that spell's mana value is less than or equal to"],
  // Lonis.
  [/\b(Target opponent|Target player|That player) reveals the top (X|\w+) cards of their library\. (?=You may put )/g, (_m, who, n) => `Reveal the top ${n} cards of ${who!.replace(/^T/, 't')}'s library. `],
  // Push // Pull.
  [/\bPut (up to \w+ target creature cards from a single graveyard) onto the battlefield under your control\./g, 'Return $1 to the battlefield under your control.'],
];

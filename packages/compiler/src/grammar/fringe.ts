import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import { Binder } from './binder.js';
import { parseCondition } from './conditions.js';
import { aimed, apart, both, KEYWORD, like, PICKED, reflexive, said, some, stat, together, when } from './loose.js';
import { all, choose, each, filterOf, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, LOOKED, MOVED, node, rule, SELF, triggered, whoseIs } from './rarer.js';
import { cap, cards, CREATED, move, YOU, type Reader } from './whole.js';
import { COLOR_WORDS } from './words.js';

/** The list by how much cards are played, after loose.ts; and the cards players own outside the game (CR 400.11). */

/** "…, and if you do so, this": an effect with one of its parts said otherwise. */
const withLast = (list: EffectNode[] | null | undefined, more: object): EffectNode[] | null =>
  list?.length ? [...list.slice(0, -1), { ...list.at(-1)!, ...more } as EffectNode] : null;
/** Two targets that one player controls, one of which is singled out by somebody: it, and the other one. */
const oneOfTwo = (words: string, b: Binder, chooser: 'theirs' | 'yours', one: EffectNode[], other: (rest: Ref) => EffectNode[]): EffectNode[] | null => {
  const of = /^two target (\w+) controlled by the same (player|opponent)$/.exec(words);
  const filter = of && filterOf(of[1]!, b);
  if (!filter) return null;
  const two = aimed(b, { what: 'object', filter: of[2] === 'opponent' ? { ...filter, controller: 'opponent' } : filter, count: 2, sameController: true, text: words });
  const by = chooser === 'theirs' ? { chooser: whoseIs(two) } : {};
  return [choose(two, { amount: 1, ...by, mark: true, then: one }), ...other(all(like({ those: two, notPicked: true })))];
};
const SAME = 'two target \\w+ controlled by the same (?:player|opponent)';
/** The exiled cards a permanent was crafted with (CR 702.167c). */
const CRAFTED = () => ({ zone: 'exile', exiledWithSource: true });
/** Cards a player owns from outside the game: how many, which, and where they go. */
const wished = (m: RegExpExecArray, b: Binder): EffectNode[] | null => {
  const n = /^an?$/.test(m[2]!) ? 1 : num(m[2]!.replace(/^up to /, ''));
  const words = m[3]?.trim();
  const named = m[4]?.trim().replace(/^named /, '');
  const filter = named ? { name: named === '~' ? b.env.cardName : named } : !words ? {} : /^multicolored$/.test(words) ? { multicolored: true } : cards(`${words} card`, b);
  const to = /^put it into your hand$|^into your hand$/.test(m[5]!) ? {} : /^on top of your library$/.test(m[5]!) ? { to: 'library', position: 'top' } : /^into your library$/.test(m[5]!) ? { to: 'library' } : null;
  if (!n || !filter || !to) return null;
  return [node('wish', { filter, ...(n > 1 ? { amount: n } : {}), ...(m[1] ? { optional: true } : {}), ...(/reveal/i.test(m[0]) ? { reveal: true } : {}), ...to })];
};

export const FRINGE: Reader[] = [
  // The wishes; Fae of Wishes, Legion Angel, Vivien, Mastermind's Acquisition, North Wind Avatar, The Raven's Warning.
  [/^(You may )?(?:reveal|put) (an?) ([^.]+? )?card you own (named [^.]+? )?from outside the game (?:and )?(put it into your hand|into your hand|on top of your library)\.$/i, (m, b) => wished(m, b)],
  // Research // Development.
  [/^()Shuffle (up to \w+) ()cards you own ()from outside the game (into your library)\.$/i, (m, b) => wished(m, b)],
  // Rith, the Awakener, and the other Dragons of Invasion.
  [/^Choose a color, then (.+ for each permanent of) that color\.$/i, (m, b) => both('Choose a color', `${m[1]} the chosen color`, b)],
  // Barrin's Spite, Retribution.
  [
    new RegExp(`^Choose (${SAME})\\. (?:Their controller|That player) chooses and sacrifices one of (?:them|those \\w+)\\. (Return the other to its owner's hand|Put a -1/-1 counter on the other)\\.$`, 'i'),
    (m, b) => {
      const other = (rest: Ref) => [/^Return/i.test(m[2]!) ? move(rest, 'hand') : node('add_counters', { what: rest, counter: '-1/-1', amount: 1 })];
      return oneOfTwo(m[1]!, b, 'theirs', [node('sacrifice', { what: CREATED, byController: true })], other);
    },
  ],
  // Incriminate.
  [
    new RegExp(`^Choose (${SAME})\\. That player sacrifices one of them of their choice\\.$`, 'i'),
    (m, b) => oneOfTwo(m[1]!, b, 'theirs', [node('sacrifice', { what: CREATED, byController: true })], () => []),
  ],
  // Cannibalize.
  [
    new RegExp(`^Choose (${SAME})\\. Exile one of those \\w+ and put (\\w+) \\+1/\\+1 counters on the other\\.$`, 'i'),
    (m, b) => oneOfTwo(m[1]!, b, 'yours', [move(CREATED, 'exile')], (rest) => [node('add_counters', { what: rest, counter: '+1/+1', amount: num(m[2]!) ?? 1 })]),
  ],
  // Trial of Agony.
  [
    new RegExp(`^Choose (${SAME})\\. That player chooses one of those \\w+\\. ~ deals (\\d+) damage to that \\w+, and the other can't block this turn\\.$`, 'i'),
    (m, b) => oneOfTwo(m[1]!, b, 'theirs', [node('deal_damage', { amount: Number(m[2]), to: CREATED })], (rest) => [node('modify', { what: rest, rules: ['cant_block'], until: 'eot' })]),
  ],
  // Random Encounter.
  [
    /^Shuffle your library, then mill (\w+) cards\. Put each creature card milled this way onto the battlefield\. They gain haste\. At the beginning of the next end step, return those creatures to their owner's hand\.$/i,
    (m) => {
      const milled = all(like({ ...CREATURE, zone: 'graveyard', those: { ref: 'milled_this_way' } }));
      const back = node('delayed', { step: 'end', effects: [move(MOVED, 'hand')] });
      return [node('shuffle', { who: YOU }), node('mill', { amount: num(m[1]!) ?? 0, who: YOU }), move(milled, 'battlefield'), node('modify', { what: MOVED, keywords: [{ id: 'haste' }], until: 'game' }), back];
    },
  ],
  // Juvenile Mist Dragon.
  [
    /^(.+)\. Each of those creatures doesn't untap during its controller's next untap step\.$/i,
    (m, b) => said(`${m[1]}. Those creatures don't untap during their controllers' next untap steps`, b),
  ],
  // Legerdemain.
  [
    /^Exchange control of target artifact or creature and another target permanent that shares one of those types with it\.$/i,
    (_m, b) => {
      const types = { types: ['Artifact', 'Creature'] };
      const one = aimed(b, { what: 'object', filter: types, text: 'target artifact or creature' });
      const two = aimed(b, { what: 'object', filter: { ...types, sharesCardTypeWith: one }, text: 'another target permanent that shares one of those types with it' });
      return [node('exchange_control', { what: [one, two] })];
    },
  ],
  // Kamahl's Summons.
  [
    /^Each player may reveal any number of creature cards from their hand\. Then each player creates (an? .+ creature token) for each card they revealed this way\.$/i,
    (m, b) => {
      const token = said(`Create ${m[1]}`, b)?.[0];
      if (token?.type !== 'create_token') return null;
      const hand = (more: object) => all(like({ zone: 'hand', ownedBy: EACH, ...more }));
      const show = choose(hand(CREATURE), { chooser: EACH, reveal: true, mark: true });
      return [
        node('for_each', { players: each('each'), effects: [show] }),
        node('for_each', { players: each('each'), effects: [node('create_token', { ...token, amount: { kind: 'count_of', of: hand({ those: PICKED }) }, who: EACH })] }),
      ];
    },
  ],
  // War Tax; War Cadence.
  [
    /^This turn, creatures can't (attack|block) unless their controller pays \{X\} for each \1ing creature they control\.$/i,
    (m) => {
      const tax = rule({ type: 'attack_tax', who: 'any', x: 'X', ...(m[1] === 'block' ? { blocks: true } : {}) }, m[0]!);
      return [node('standing_rule', { until: 'eot', amount: 'X', abilities: [tax] })];
    },
  ],
  // Frantic Scapegoat.
  [
    /^You may suspect one of the other creatures\. If you do, ~ is no longer suspected\.$/i,
    () => [node('may_do', { effects: [choose(CREATED, { amount: 1, then: [node('suspect', { what: CREATED })] })], then: [node('suspect', { what: SELF, off: true })] })],
  ],
  // Urza's Sylex.
  [
    /^Each player chooses (\w+) lands they control\. Destroy all other permanents\.$/i,
    (m) => [
      node('for_each', { players: each('each'), effects: [choose(all(like({ types: ['Land'], controlledBy: EACH })), { amount: num(m[1]!) ?? 0, chooser: EACH, mark: true })] }),
      node('destroy', { what: all(like({ notPicked: true })) }),
    ],
  ],
  // Noetic Scales.
  [
    /^Return to its owner's hand each creature that player controls with power greater than the number of cards in their hand\.$/i,
    (_m, b) => (b.player ? [move(all(like({ ...CREATURE, controlledBy: b.player, power: { op: 'gt', n: { kind: 'cards', zone: 'hand', player: b.player } } })), 'hand')] : null),
  ],
  // Godsire.
  [/^(Create an? \S+) ([A-Z]\w+) creature token that's (.+)\.$/, (m, b) => said(`${m[1]} ${m[3]} ${m[2]} creature token`, b)],
  // Moira, Urborg Haunt.
  [/^Return to the battlefield (target [^.]+)\.$/i, (m, b) => said(`Return ${m[1]} to the battlefield`, b)],
  // Myr Incubator.
  [
    /^(Search your library for any number of .+?, exile them), then create that many (.+ tokens)\. Then shuffle\.$/i,
    (m, b) => {
      const first = said(`${m[1]}, then shuffle`, b);
      const token = first?.length ? said(`Create two ${m[2]}`, b) : null;
      const made = token?.length === 1 ? withLast(token, { amount: { kind: 'moved_this_way', how: 'exiled' } }) : null;
      return first && made ? [...first, ...made] : null;
    },
  ],
  // Callous Oppressor.
  [/^(Gain control of target creature) that isn't of the chosen type (for as long as ~ remains tapped)\.$/i, (m, b) => {
    const out = said(`${m[1]} ${m[2]}`, b);
    const spec = b.targets.at(-1);
    if (!out?.length || !spec) return null;
    Object.assign(spec, { filter: { ...CREATURE, notChosenType: true }, text: "target creature that isn't of the chosen type" });
    return out;
  }],
  // Amber Gristle O'Maul: "Draw a card for each player being attacked."
  [/^Draw a card for each player being attacked\.$/i, () => [node('draw', { amount: { kind: 'players', who: 'each', attackedNow: true }, who: YOU })]],
  // Sold Out.
  [
    /^(Exile target creature)\. If it was dealt damage this turn, (.+)\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const it: Ref = { ref: 'target', index: b.targets.length - 1 };
      const then = first?.length ? said(m[2]!, b) : null;
      return first && then?.length ? [when(cond('is', { of: it, filter: { damagedThisTurn: true } }), [...first, ...then], first)] : null;
    },
  ],
  // Truce.
  [
    /^Each player may draw up to two cards\. For each card less than two a player draws this way, that player gains (\d+) life\.$/i,
    (m) => {
      const less = { kind: 'sum', parts: [{ kind: 'drawn_this_way', player: EACH, times: -Number(m[1]) }], plus: 2 * Number(m[1]) };
      return [node('for_each', { players: each('each'), effects: [node('draw', { amount: 2, upTo: true, who: EACH }), node('gain_life', { amount: less, who: EACH })] })];
    },
  ],
  // Vivien's Stampede.
  [
    /^At the beginning of the next main phase this turn, draw a card for each player who was dealt combat damage this turn\.$/i,
    () => {
      const hit = { kind: 'players', who: 'each', combatDamaged: true };
      return [node('delayed', { step: 'main', until: 'eot', effects: [node('draw', { amount: hit, who: YOU })] })];
    },
  ],
  // Reason // Believe.
  [
    /^Look at the top card of your library\. You may put it onto the battlefield if it's an? (.+?) card\. If you don't, put it into your hand\.$/i,
    (m, b) => {
      const is = cards(`${m[1]} card`, b);
      const keep = move(LOOKED, 'hand');
      return is ? [node('look_at_top', { amount: 1, who: YOU, quiet: true }), when(cond('is', { of: LOOKED, filter: is }), [node('may_do', { effects: [move(LOOKED, 'battlefield')], else: [keep] })], [keep])] : null;
    },
  ],
  // Helmut Zemo, Mastermind.
  [
    /^You may cast target (instant or sorcery card) with mana value less than or equal to (?:his|her|its|their|~'s) power from your graveyard\. If that spell would be put into your graveyard, exile it instead\. If you cast a spell this way, (.+)\.$/i,
    (m, b) => {
      const filter = cards(m[1]!, b);
      if (!filter) return null;
      const what = aimed(b, { what: 'object', filter: { ...filter, zone: 'graveyard', owner: 'you', manaValue: { op: 'le', n: stat(SELF, 'power') } }, text: `target ${m[1]} with mana value less than or equal to ~'s power from your graveyard` });
      const then = said(m[2]!, b);
      return then?.length ? [node('cast_among_free', { what, amount: 1, pay: 'costs', exileOnLeave: true }), when(cond('cast_this_way'), then)] : null;
    },
  ],
  // Tamiyo Meets the Story Circle.
  [
    /^(.+?, then investigate) twice for each (.+)\.$/i,
    (m, b) => {
      const out = said(`${m[1]} for each ${m[2]}`, b);
      const n = out?.at(-1)?.amount as { times?: number } | undefined;
      return out && n && typeof n === 'object' ? withLast(out, { amount: { ...n, times: 2 * (n.times ?? 1) } }) : null;
    },
  ],
  // Spreading Plague.
  [
    /^Destroy all other creatures that share a color with it(\. They can't be regenerated)?\.$/i,
    (m, b) => (b.it ? [node('destroy', { what: all(like({ ...CREATURE, sharesColorWith: b.it, otherThan: b.it })), ...(m[1] ? { noRegen: true } : {}) })] : null),
  ],
  // Storm of Forms.
  [
    /^(Copy it) for each kind of counter among (permanents you control)\. (You may choose new targets for the copies\.)$/i,
    (m, b) => {
      const copy = said(`${m[1]}. You may choose new targets for the copy`, b);
      const filter = filterOf(m[2]!, b);
      return copy?.length === 1 && filter ? withLast(copy, { amount: { kind: 'counters_among', kinds: true, filter } }) : null;
    },
  ],
  // Moonlight Bargain.
  [
    /^Look at the top (\w+) cards of your library\. For each card, put that card into your graveyard unless you pay (\d+) life\. Then put the rest into your hand\.$/i,
    (m) => [
      node('look_at_top', { amount: num(m[1]!) ?? 0, who: YOU, quiet: true }),
      node('for_each', { objects: LOOKED, effects: [node('unless_pays', { payer: YOU, life: Number(m[2]), effects: [move({ ref: 'affected' }, 'graveyard')] })] }),
      move(all(like({ zone: 'library', those: LOOKED })), 'hand'),
    ],
  ],
  // Stangg, Echo Warrior.
  [
    /^(Create (?:Stangg|~) Twin, .+? creature token\. It enters tapped and attacking)\. (For each Aura and Equipment attached to ~, create a token that's a copy of it) attached to (?:Stangg|~) Twin\. Sacrifice all tokens created this way at the beginning of the next end step\.$/i,
    (m, b) => {
      const twin = said(m[1]!.replace('~ Twin', 'Stangg Twin'), b);
      const copies = twin?.length ? said(m[2]!, b) : null;
      const gone = node('delayed', { step: 'end', effects: [node('sacrifice', { what: CREATED })] });
      return twin && copies?.length === 1 ? [...twin, gone, { ...copies[0]!, attachTo: CREATED } as EffectNode, gone] : null;
    },
  ],
  // Peace in Our Time.
  [
    /^That player may draw a card\. If they do, they can't attack this turn and you (put an? \w+ counter on ~)\.$/i,
    (m, b) => {
      const who = b.player;
      const put = said(m[1]!, b);
      if (!who || !put?.length) return null;
      // (A rule about them, so about those that come later too: CR 611.2c.)
      const stay = node('modify', { what: all(like({ ...CREATURE, controlledBy: who })), rules: ['cant_attack'], until: 'eot' });
      return [node('may_do', { who, effects: [node('draw', { amount: 1, who })], then: [stay, ...put] })];
    },
  ],
  // Lat-Nam's Legacy.
  [
    /^(Shuffle a card from your hand into your library)\. If you do, (.+)\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const then = first?.length ? said(m[2]!, b) : null;
      return first && then?.length ? [node('may_do', { mandatory: true, effects: first, then })] : null;
    },
  ],
  // Lucius the Eternal.
  [
    /^Exile (?:it|~) and choose (target .+)\. When that creature leaves the battlefield, return (?:this card|~) from exile to the battlefield under its owner's control\.$/i,
    (m, b) => {
      const filter = filterOf(m[1]!.replace(/^target /, ''), b);
      if (!filter) return null;
      const what = aimed(b, { what: 'object', filter, text: m[1]! });
      return [move(IT, 'exile'), node('delayed_leave', { what, effects: [move(MOVED, 'battlefield')] })];
    },
  ],
  // Weird Harvest.
  [
    /^Each player may (search) their library for up to (.+?), reveal those cards, put them into their hand, then shuffle\.$/i,
    (m, b) => {
      const find = said(`Search your library for up to ${m[2]}, reveal those cards, put them into your hand, then shuffle`, b);
      return find?.length ? [node('opponents_may', { effects: find, everyone: true })] : null;
    },
  ],
  // Seven of Nine, Unassimilated.
  [
    /^(Draw a card)\. Then discard a card unless (.+)\.$/i,
    (m, b) => {
      const unless = parseCondition(m[2]!, b);
      return unless ? [node('draw', { amount: 1, who: YOU }), when(cond('not', { cond: unless }), [node('discard', { amount: 1, who: YOU })])] : null;
    },
  ],
  // Contested Game Ball (CR 506.2).
  [/^The attacking player gains control of ~ and untaps it\.$/i, () => [node('gain_control', { what: SELF, to: { ref: 'active_player' } }), node('untap', { what: SELF })]],
  // April O'Neil, Hacktivist.
  [/^Draw a card for each card type among spells you've cast this turn\.$/i, () => [node('draw', { amount: { kind: 'spells_cast_this_turn', player: YOU, cardTypes: true }, who: YOU })]],
  // Nezumi Shortfang.
  [
    /^That player loses 1 life for each card fewer than (\w+) in their hand\.$/i,
    (m, b) => {
      const n = num(m[1]!);
      if (!n || !b.player) return null;
      const short = { kind: 'sum', parts: [{ kind: 'cards', zone: 'hand', player: b.player, times: -1 }], plus: n };
      return [node('lose_life', { amount: { kind: 'max', parts: [short, { kind: 'sum', parts: [] }] }, who: b.player })];
    },
  ],
  // Long Rest.
  [
    /^Return X target cards with different mana values from your graveyard to your hand\. If (\w+) or more cards were returned to your hand this way, (your life total becomes equal to your starting life total)\.( Exile ~\.)?$/i,
    (m, b) => {
      const what = aimed(b, { what: 'object', filter: { zone: 'graveyard', owner: 'you' }, countX: true, distinctManaValues: true, text: 'X target cards with different mana values from your graveyard' });
      const life = said(m[2]!, b);
      return life?.length ? [move(what, 'hand'), when(amountIs(some({ kind: 'moved_this_way', how: 'hand' }), 'ge', num(m[1]!) ?? 0), life), ...(m[3] ? [move(SELF, 'exile')] : [])] : null;
    },
  ],
  // Vraska, the Cutting Glare.
  [/^(Destroy target permanent an opponent controls)\. They (create .+)\.$/i, (m, b) => said(`${m[1]}. Its controller creates${m[2]!.slice(6)}`, b)],
  // The Three Seasons.
  [
    /^Choose (\w+) cards in each graveyard\. Their owners shuffle those cards into their libraries\.$/i,
    (m) => [
      node('for_each', { players: each('each'), effects: [choose(all(like({ zone: 'graveyard', ownedBy: EACH })), { amount: num(m[1]!) ?? 0, mark: true })] }),
      move(PICKED, 'library', { position: 'shuffled' }),
    ],
  ],
  // Outmaneuver.
  [
    /^X (target blocked creatures) assign their combat damage this turn as though they weren't blocked\.$/i,
    (m, b) => {
      const what = aimed(b, { what: 'object', filter: { ...CREATURE, combat: 'attacking', blockedState: 'blocked' }, countX: true, text: `X ${m[1]}` });
      return [node('modify', { what, rules: ['assigns_as_unblocked'], until: 'eot' })];
    },
  ],
  // Outpace Oblivion.
  [
    /^(?:~|It) deals (\d+) damage to each player who doesn't have max speed\.$/i,
    (m) => [node('for_each', { players: each('each'), effects: [when(cond('not', { cond: cond('as_player', { who: EACH, cond: cond('max_speed') }) }), [node('deal_damage', { amount: Number(m[1]), to: EACH })])] })],
  ],
  // Toluz, Clever Conductor.
  [/^Exile them from your graveyard\.$/i, () => [move(all(like({ zone: 'graveyard', those: CREATED })), 'exile')]],
  // Infernal Tutor.
  [
    /^Reveal a card from your hand\. Search your library for a card with the same name as that card, reveal it, put it into your hand, then shuffle\. (?:\S+ — )?If you have no cards in hand, instead (search your library for a card, put it into your hand, then shuffle)\.$/i,
    (m, b) => {
      const any = said(m[1]!, b);
      if (!any?.length) return null;
      const same = node('search', { filter: { zone: 'library', owner: 'you', sameNameAs: CREATED }, amount: 1, reveal: true, to: 'hand' });
      const named = choose(all(like({ zone: 'hand', owner: 'you' })), { amount: 1, reveal: true, then: [same] });
      return [when(amountIs(some({ kind: 'cards', zone: 'hand', who: 'you' }), 'eq', 0), any, [named])];
    },
  ],
  // Incite Rebellion.
  [
    /^For each player, ~ deals damage to that player and each creature that player controls equal to the number of creatures they control\.$/i,
    () => {
      const theirs = all(like({ ...CREATURE, controlledBy: EACH }));
      return [node('for_each', { players: each('each'), effects: [node('deal_damage', { amount: { kind: 'count_of', of: theirs }, to: { ref: 'together', of: [EACH, theirs] } })] })];
    },
  ],
  // Merciful Mandate.
  [/^If it's a combat phase, you may end the combat phase\.$/i, () => [when(cond('step', { combat: true }), [node('may', { effects: [node('end_combat')] })])]],
  // Karolina Dean, Runaway.
  [/^(Add (?:\{\w\})+)\. This mana can't be spent to cast spells from your hand\.$/i, (m, b) => withLast(said(m[1]!, b), { spend: { spells: { notCastFromHand: true }, abilities: {}, special: ['unlock', 'face_up'], other: true } })],
  // Skyship Plunderer.
  [
    /^For each kind of counter on target permanent or player, give that permanent or player another counter of that kind\.$/i,
    (_m, b) => [node('proliferate', { what: aimed(b, { what: 'any', filter: {}, player: 'any', text: 'target permanent or player' }) })],
  ],
  // Brad Boimler, Eager Ensign.
  [/^Until end of turn, (if .+ would .+)$/i, (m, b) => forTheTurn(m[1]!, b)],
  // The Raven's Warning.
  [/^(Look at that player's hand) and (draw .+)\.$/i, (m, b) => both(m[1]!, m[2]!, b)],
  // Jadeheart Attendant (CR 702.167c).
  [/^You gain life equal to the mana value of the exiled card used to craft (?:it|~)\.$/i, () => [node('gain_life', { amount: stat({ ref: 'exiled_with' }, 'mana_value'), who: YOU })]],
  // Cosmium Catalyst.
  [
    /^Choose an exiled card used to craft ~ at random\. You may cast that card without paying its mana cost\.$/i,
    () => [choose({ ref: 'exiled_with' }, { amount: 1, random: true, then: [node('cast_free', { what: CREATED })] })],
  ],
  // The Grim Captain.
  [
    /^(.+)\. Then you may put an exiled creature card used to craft ~ onto the battlefield under your control tapped and attacking\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const put = choose({ ref: 'exiled_with' }, { amount: 1, optional: true, filter: CREATURE, then: [move(CREATED, 'battlefield', { under: 'you', tapped: true, attacking: true })] });
      return first?.length ? [...first, put] : null;
    },
  ],
  // Return of the Mole Man.
  [
    /^(Create X .+ creature tokens named \w+, where X is .+)\. The tokens have (QUOTED_\d+)\.?$/i,
    (m, b) => {
      const made = said(m[1]!, b);
      const like = made?.length === 1 ? said(`Create a 1/1 green Minion creature token with ${m[2]}`, b)?.[0] : null;
      const [token, model] = [made?.[0]?.token as object | undefined, like?.token as { abilities?: unknown[] } | undefined];
      return token && model?.abilities?.length ? withLast(made, { token: { ...token, abilities: model.abilities } }) : null;
    },
  ],
  // Absorbing Man.
  [
    /^(Until .+?, ~ becomes a copy of .+), except (?:his|her|its) name is ~, (?:he|she|it)'s a legendary (\d+)\/(\d+) ((?:[A-Z]\w+ )+)creature in addition to (?:his|her|its) other types, and (?:he|she|it) has (\w+)\.$/i,
    (m, b) => {
      const at = b.targets.length;
      const copy = said(m[1]!.replace('target artifact, non-Aura enchantment, or land', 'target permanent'), b);
      // (The commas and the "non-Aura" belong to one kind each.)
      const kinds = { anyOf: [{ types: ['Artifact', 'Land'] }, { types: ['Enchantment'], notSubtypes: ['Aura'] }] };
      if (/artifact, non-Aura enchantment, or land/.test(m[1]!)) Object.assign(b.targets[at] ?? {}, { filter: kinds, text: 'up to one target artifact, non-Aura enchantment, or land' });
      const except = { name: b.env.cardName, supertypes: ['Legendary'], power: Number(m[2]), toughness: Number(m[3]), addTypes: ['Creature'], addSubtypes: m[4]!.trim().split(' '), keywords: [{ id: KEYWORD(m[5]!) }] };
      return copy?.length === 1 && copy[0]!.type === 'become_copy' ? withLast(copy, { except }) : null;
    },
  ],
  // Outmuscle.
  [
    /^(Put a \+1\/\+1 counter on target creature you control, then it fights target creature you don't control)\. If (.+?), the creature you control (gains .+)\.$/i,
    (m, b) => {
      const c = b.clone();
      c.targets = [];
      const gains = said(`Target creature ${m[3]}`, c);
      const mine = b.targets.length;
      const first = gains?.length === 1 ? said(m[1]!, b) : null;
      const condition = first?.length ? parseCondition(m[2]!, b) : null;
      return first && gains && condition ? [...first, when(condition, [{ ...gains[0]!, what: { ref: 'target', index: mine } } as EffectNode])] : null;
    },
  ],
  // Lady Loki, Agent of Chaos.
  [
    /^Exile it, then (exile cards from the top of your library until you exile a nonland card)\. ~ deals damage to each opponent equal to the difference between that spell's mana value and that nonland card's mana value\. You may cast that card without paying its mana cost\.$/i,
    (m, b) => {
      const find = said(m[1]!, b);
      if (!find?.length) return null;
      const [x, y] = [stat(IT, 'mana_value'), stat(CREATED, 'mana_value')];
      const less = (p: object, q: object) => ({ kind: 'sum', parts: [p, { ...q, times: -1 }] });
      const hurt = node('deal_damage', { amount: { kind: 'max', parts: [less(x, y), less(y, x)] }, to: each('opponents') });
      // (With no nonland card there is no difference.)
      return [move(IT, 'exile'), ...find, when(amountIs(some({ kind: 'count_of', of: CREATED }), 'ge', 1), [hurt, node('cast_free', { what: CREATED })])];
    },
  ],
  // --- entries 960 to 1100 ---
  // Counterlash.
  [
    /^(Counter target spell)\. You may cast a spell that shares a card type with it from your hand without paying its mana cost\.$/i,
    (m, b) => {
      const at = b.targets.length;
      const first = said(m[1]!, b);
      const like_ = all(like({ zone: 'hand', owner: 'you', notTypes: ['Land'], sharesCardTypeWith: { ref: 'target', index: at } }));
      return first?.length ? [...first, node('cast_among_free', { what: like_, amount: 1 })] : null;
    },
  ],
  // Mirror of Fate.
  [
    /^Choose up to (\w+) face-up exiled cards you own\. Exile all the cards from your library, then put the chosen cards on top of your library\.$/i,
    (m) => [
      choose(all(like({ zone: 'exile', owner: 'you', faceDown: false })), { amount: num(m[1]!) ?? 0, optional: true, mark: true }),
      move(all(like({ zone: 'library', owner: 'you' })), 'exile'),
      move(PICKED, 'library', { position: 'top' }),
    ],
  ],
  // Fatal Fissure.
  [
    /^Choose target creature\. (When that creature dies this turn, you (.+))\.$/i,
    (m, b) => {
      const then = apart(cap(m[2]!), b);
      if (!then) return null;
      const what = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      // (The land it is done to is a target of its own, so the creature is said as itself.)
      const ability = triggered(`${m[1]}.`, { type: 'dies', subject: all({ those: what } as never) }, then.effects, then.targets.length ? { targets: then.targets } : {});
      return [node('turn_trigger', { ability })];
    },
  ],
  // Blue Dragon.
  [
    /^(Until your next turn), (target .+?), (up to one other target .+?), and (up to one other target .+)\.$/i,
    (m, b) => {
      const each_ = [m[2]!, m[3]!, m[4]!].map((w) => said(`${m[1]}, ${w}`, b));
      return each_.every((x) => x?.length) ? each_.flatMap((x) => x!) : null;
    },
  ],
  // Mega Flare.
  [
    /^For each opponent, choose up to one target creature that player controls\. ~ deals damage equal to (the greatest power among creatures you control) to each of the chosen creatures\.$/i,
    (_m, b) => {
      const what = aimed(b, { what: 'object', filter: CREATURE, upTo: true, perPlayer: 'opponents', text: 'up to one target creature that player controls' });
      return [node('deal_damage', { amount: { kind: 'greatest', stat: 'power', filter: { ...CREATURE, controller: 'you' } }, to: what })];
    },
  ],
  // Lim-Dûl's Hex: "unless they pay {B} or {3}".
  [
    /^For each player, ~ deals (\d+) damage to that player unless they pay (\{\w+\}) or (\{\w+\})\.$/i,
    (m) => {
      const unless = (cost: string, effects: EffectNode[]) => node('unless_pays', { payer: EACH, cost, effects });
      return [node('for_each', { players: each('each'), effects: [unless(m[2]!, [unless(m[3]!, [node('deal_damage', { amount: Number(m[1]), to: EACH })])])] })];
    },
  ],
  // All Suns' Dawn, Rogues' Gallery.
  [
    /^For each color, return up to one target (creature )?card of that color from your graveyard to your hand\.$/i,
    (m, b) => {
      const one = (color: string, name: string) =>
        aimed(b, { what: 'object', filter: { ...(m[1] ? CREATURE : {}), zone: 'graveyard', owner: 'you', colors: [color] }, upTo: true, text: `up to one target ${name} ${m[1] ?? ''}card from your graveyard` });
      return [move(together(one('W', 'white'), one('U', 'blue'), one('B', 'black'), one('R', 'red'), one('G', 'green')), 'hand')];
    },
  ],
  // Rise from the Wreck.
  [
    /^Return up to one target creature card, up to one target Mount card, up to one target Vehicle card, and up to one target creature card with no abilities from your graveyard to your hand\.$/i,
    (_m, b) => {
      const one = (filter: object, name: string) => aimed(b, { what: 'object', filter: { ...filter, zone: 'graveyard', owner: 'you' }, upTo: true, text: `up to one target ${name} from your graveyard` });
      const four = [one(CREATURE, 'creature card'), one({ subtypes: ['Mount'] }, 'Mount card'), one({ subtypes: ['Vehicle'] }, 'Vehicle card'), one({ ...CREATURE, noAbilities: true }, 'creature card with no abilities')];
      return [move(together(...four), 'hand')];
    },
  ],
  // Rotisserie Elemental.
  [
    /^(Put an? (\w+) counter on ~)\. Then you may sacrifice it\. If you do, exile the top X cards of your library, where X is the number of \2 counters on ~\. You may play those cards this turn\.$/i,
    (m, b) => {
      const put = said(m[1]!, b);
      const top = node('exile_top', { amount: { kind: 'counters', of: SELF, counter: m[2]! }, who: YOU, play: { mode: 'play', until: 'eot' } });
      return put?.length ? [...put, node('may_do', { effects: [node('sacrifice', { what: SELF })], then: [top] })] : null;
    },
  ],
  // Spore Cloud.
  [
    /^(Tap all blocking creatures\. Prevent all combat damage that would be dealt this turn)\. Each attacking creature and each blocking creature doesn't untap during its controller's next untap step\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      return first?.length ? [...first, node('skip_untap', { what: all(like({ ...CREATURE, anyOf: [{ combat: 'attacking' }, { combat: 'blocking' }] })) })] : null;
    },
  ],
  // Revenge of the Hunted.
  [
    /^(Until end of turn, target creature .+?), and all creatures able to block it this turn do so\.$/i,
    (m, b) => {
      const at = b.targets.length;
      const first = said(m[1]!, b);
      return first?.length ? [...first, node('modify', { what: { ref: 'target', index: at }, combat: { mustBeBlocked: 'all' }, until: 'eot' })] : null;
    },
  ],
  // Rose Tyler.
  [
    /^Put a time counter on (?:it|~) for each suspended card you own and each other permanent you control with a time counter on it\.$/i,
    () => {
      const n = { kind: 'sum', parts: [{ kind: 'count', filter: { zone: 'exile', owner: 'you', suspended: true } }, { kind: 'count', filter: { controller: 'you', other: true, counter: 'time' } }] };
      return [node('add_counters', { what: SELF, counter: 'time', amount: n })];
    },
  ],
  // U.S.S. Farragut.
  [
    /^You may put a creature card from your hand onto the battlefield\. That creature gains haste\. At the beginning of the next end step, put it on the bottom of your library\. When you do, draw a card\.$/i,
    () => {
      const away = [move(MOVED, 'library', { position: 'bottom' }), when(amountIs(some({ kind: 'moved_this_way', how: 'library' }), 'ge', 1), [reflexive('When you do, draw a card.', [node('draw', { amount: 1, who: YOU })])])];
      const then = [move(CREATED, 'battlefield'), node('modify', { what: MOVED, keywords: [{ id: 'haste' }], until: 'game' }), node('delayed', { step: 'end', effects: away })];
      return [choose(all(like({ ...CREATURE, zone: 'hand', owner: 'you' })), { amount: 1, optional: true, then })];
    },
  ],
  // Faces of the Past.
  [
    /^Tap all untapped creatures that share a creature type with it or untap all tapped creatures that share a creature type with it\.$/i,
    (_m, b) => {
      if (!b.it) return null;
      const those = (tapped: boolean) => all(like({ ...CREATURE, tapped, sharesCreatureTypeWith: b.it }));
      return [node('choose_one', { labels: ['Tap the untapped ones', 'Untap the tapped ones'], options: [[node('tap', { what: those(false) })], [node('untap', { what: those(true) })]] })];
    },
  ],
  // Allure of the Unknown.
  [
    /^Reveal the top (\w+) cards of your library\. An opponent exiles a nonland card from among them, then you put the rest into your hand\. That opponent may cast the exiled card without paying its mana cost\.$/i,
    (m) => {
      const who: Ref = { ref: 'chosen_opponent' };
      return [
        node('look_at_top', { amount: num(m[1]!) ?? 0, who: YOU, reveal: true }),
        node('choose_opponent'),
        choose(LOOKED, { amount: 1, filter: { notTypes: ['Land'] }, chooser: who, then: [move(CREATED, 'exile')] }),
        move(all(like({ zone: 'library', those: LOOKED })), 'hand'),
        node('players_do', { players: who, effects: [node('cast_free', { what: { ref: 'exiled_this_way' } })] }),
      ];
    },
  ],
  // Angrath, Minotaur Pirate.
  [
    /^Destroy all creatures (target opponent) controls\. ~ deals damage to that player equal to their total power\.$/i,
    (m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: m[1]! });
      return [node('destroy', { what: all(like({ ...CREATURE, controlledBy: who })) }), node('deal_damage', { amount: { kind: 'moved_this_way', how: 'destroyed', stat: 'power' }, to: who })];
    },
  ],
  // Molten Influence, Dwarven Driller.
  [
    /^(Counter target instant or sorcery spell|Destroy target land) unless its controller has ~ deal (\d+) damage to them\.$/i,
    (m, b) => {
      const at = b.targets.length;
      const act = said(m[1]!, b);
      const payer = whoseIs({ ref: 'target', index: at });
      return act?.length ? [node('unless_does', { payer, action: [node('deal_damage', { amount: Number(m[2]), to: payer })], effects: act })] : null;
    },
  ],
  // Xathrid Gorgon.
  [
    /^(Put a petrification counter on target creature)\. It gains defender and becomes a colorless artifact in addition to its other types\. Its activated abilities can't be activated\.$/i,
    (m, b) => {
      const at = b.targets.length;
      const put = said(m[1]!, b);
      const stone = { keywords: [{ id: 'defender' }], colors: [], types: ['Artifact'], retainTypes: true, rules: ['cant_activate'] };
      return put?.length ? [...put, node('modify', { what: { ref: 'target', index: at }, ...stone, until: 'game' })] : null;
    },
  ],
  // Keldon Firebombers.
  [
    /^Each player sacrifices all (\w+) they control except for (\w+)\.$/i,
    (m, b) => {
      const pool = filterOf(m[1]!, b);
      const n = num(m[2]!);
      return pool && n ? [node('keep_choose', { who: each('each'), pool, count: n })] : null;
    },
  ],
  // Disciple of Deceit.
  [
    /^You may (discard a nonland card)\. If you do, search your library for a card with the same mana value as that card, reveal it, put it into your hand, then shuffle\.$/i,
    (m, b) => {
      const drop = said(m[1]!, b);
      const same = { zone: 'library', owner: 'you', manaValue: { op: 'eq', n: stat({ ref: 'discarded_this_way' } as Ref, 'mana_value') } };
      return drop?.length ? [node('may_do', { effects: drop, then: [node('search', { filter: same, amount: 1, reveal: true, to: 'hand' })] })] : null;
    },
  ],
  // Aphetto Dredging.
  [
    /^Return up to (\w+) target creature cards of the creature type of your choice from your graveyard to your hand\.$/i,
    (m, b) => {
      const text = `up to ${m[1]} target creature cards of one creature type from your graveyard`;
      return [move(aimed(b, { what: 'object', filter: { ...CREATURE, zone: 'graveyard', owner: 'you' }, count: num(m[1]!) ?? 1, upTo: true, shareCreatureType: true, text }), 'hand')];
    },
  ],
  // Courier of Comestibles.
  [
    /^(You may search your library for .+? card, reveal it, put it into your hand, then shuffle)\. If you don't put a card into your hand this way, (.+)\.$/i,
    (m, b) => {
      const find = said(m[1]!, b);
      const other = find?.length ? said(m[2]!, b) : null;
      return find && other?.length ? [...find, when(amountIs(some({ kind: 'moved_this_way', how: 'hand' }), 'eq', 0), other)] : null;
    },
  ],
  // Ray of Command, Magus of the Unseen, Ogre Geargrabber.
  [
    /^(.+)\. When you lose control of (?:the|that) (\w+), (tap|unattach) it\.$/i,
    (m, b) => {
      const at = b.targets.length;
      const first = said(m[1]!, b);
      const it: Ref = { ref: 'target', index: at };
      if (!first?.length || b.targets.length !== at + 1) return null;
      const ability = triggered(`When you lose control of that ${m[2]}, ${m[3]} it.`, { type: 'control_lost', subject: it }, [node(m[3]!.toLowerCase(), { what: IT })]);
      return [...first, node('turn_trigger', { ability, once: true })];
    },
  ],
  // Stolen Uniform.
  [
    /^Choose target creature you control and target Equipment\. Gain control of that Equipment until end of turn\. Attach it to the chosen creature\. (When you lose control of that Equipment this turn, if it's attached to a creature you control, unattach it\.)$/i,
    (m, b) => {
      const who = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'you' }, text: 'target creature you control' });
      const what = aimed(b, { what: 'object', filter: { subtypes: ['Equipment'] }, text: 'target Equipment' });
      const off = when(cond('is', { of: IT, filter: { host: { ...CREATURE, controller: 'you' } } }), [node('unattach', { what: IT })]);
      const ability = triggered(m[1]!, { type: 'control_lost', subject: what }, [off]);
      return [node('gain_control', { what, until: 'eot' }), node('attach', { what, to: who }), node('turn_trigger', { ability, once: true })];
    },
  ],
  // Remedy, Embolden, Angel of Salvation, Serra's Hymn (CR 601.2d).
  [
    /^Prevent the next (\d+|X) damage that would be dealt this turn to any number of targets, divided as you choose(, where X is .+)?\.$/i,
    (m, b) => {
      const at = b.targets.length;
      const hurt = said(`~ deals ${m[1]} damage divided as you choose among any number of targets${m[2] ?? ''}`, b);
      const e = hurt?.length === 1 ? hurt[0]! : null;
      return e && b.targets.length === at + 1 ? [node('prevent', { amount: e.amount, to: { ref: 'target', index: at }, divided: true })] : null;
    },
  ],
  // The Kingpin of Crime.
  [
    /^(Until end of turn, creatures you control) with toughness greater than their power (assign combat damage equal to their toughness rather than their power)\.$/i,
    (m, b) => {
      const out = said(`${m[1]} ${m[2]}`, b);
      const what = out?.[0]?.what as { filter?: object } | undefined;
      return out?.length === 1 && what?.filter ? withLast(out, { what: { ...what, filter: { ...what.filter, toughnessAbovePower: true } } }) : null;
    },
  ],
  // Devoted Caretaker.
  [/^(Target permanent you control gains protection from) instant spells and from sorcery spells (until end of turn)\.$/i, (m, b) => said(`${m[1]} instants and from sorceries ${m[2]}`, b)],
  // Arzakon.
  [
    /^Create a Black Lotus token\.$/i,
    (_m, b) => {
      const read = b.env.parseAbilities?.('{T}, Sacrifice this token: Add three mana of any one color.', 'Black Lotus', 'Artifact');
      const token = { name: 'Black Lotus', manaCost: '{0}', typeLine: 'Token Artifact', supertypes: [], types: ['Artifact'], subtypes: [], oracle: '{T}, Sacrifice this token: Add three mana of any one color.', colors: [], keywords: [], abilities: read?.abilities ?? [], unparsed: [] };
      return read?.abilities.length === 1 ? [node('create_token', { amount: 1, token, who: YOU })] : null;
    },
  ],
  // Feldon, Ronom Excavator.
  [
    /^(Exile that many cards from the top of your library)\. Choose one of them\. Until the end of your next turn, you may play that card\.$/i,
    (m, b) => {
      void b;
      const top = /^exile that many/i.test(m[1]!) ? [node('exile_top', { amount: { kind: 'event' }, who: YOU })] : null;
      return top ? [...top, choose({ ref: 'exiled_this_way' } as Ref, { amount: 1, then: [node('grant_play', { what: CREATED, mode: 'play', until: 'next_turn' })] })] : null;
    },
  ],
  // Curse of the Werefox.
  [
    /^(Create a \w+ Role token attached to target creature you control)\. When you do, that creature fights (up to one target creature you don't control)\.$/i,
    (m, b) => {
      const made = said(m[1]!, b);
      const filter = filterOf("creature you don't control", b);
      if (!made?.length || !filter) return null;
      const host = { ref: 'host_of', of: CREATED } as unknown as Ref;
      const foe = { what: 'object', filter, upTo: true, text: m[2]! } as unknown as Binder['targets'][number];
      return [...made, reflexive(`When you do, that creature fights ${m[2]}.`, [node('fight', { a: host, b: { ref: 'target', index: 0 } })], [foe])];
    },
  ],
  // Rampaging Raptor.
  [
    /^(?:it|~) deals that much damage to target planeswalker that player controls or battle that player protects\.$/i,
    (_m, b) => {
      const who = b.player;
      if (!who) return null;
      const to = aimed(b, { what: 'object', filter: { anyOf: [{ types: ['Planeswalker'], controlledBy: who }, { types: ['Battle'], protectedBy: who }] }, text: 'target planeswalker that player controls or battle that player protects' });
      return [node('deal_damage', { amount: { kind: 'event' }, to })];
    },
  ],
  // Spider-Woman, Secret Agent.
  [
    /^(Tap target creature an opponent controls)\. That creature can't become untapped for as long as you control ~\.$/i,
    (m, b) => {
      const at = b.targets.length;
      const tap = said(m[1]!, b);
      return tap?.length ? [...tap, node('modify', { what: { ref: 'target', index: at }, rules: ['cant_become_untapped'], until: 'source_controlled' })] : null;
    },
  ],
  // Olinda the Oblivious.
  [
    /^For each opponent, put an (\w+) counter on up to one target creature that player controls without an \1 counter on it\. Each of those creatures has (QUOTED_\d+) for as long as it has an \1 counter on it\.$/i,
    (m, b) => {
      const to = aimed(b, { what: 'object', filter: { ...CREATURE, notCounter: m[1]! }, upTo: true, perPlayer: 'opponents', text: `up to one target creature that player controls without an ${m[1]} counter on it` });
      const has = said(`It gains ${m[2]} until end of turn`, Object.assign(b.clone(), { it: to }));
      return has?.length === 1 ? [node('add_counters', { what: to, counter: m[1]!, amount: 1 }), { ...has[0]!, until: 'game', whileCounter: m[1]! } as EffectNode] : null;
    },
  ],
  // Parnesse, the Subtle Brush.
  [
    /^Up to one target opponent may also copy that spell\. They may choose new targets for that copy\.$/i,
    (_m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', upTo: true, text: 'up to one target opponent' });
      return [node('may_do', { who, effects: [node('copy_spell', { what: IT, who, newTargets: true })] })];
    },
  ],
  // Gift of Perfection.
  [
    /^Each opponent reveals cards from the top of their library until they reveal a creature card\. Assimilate one of the creature cards revealed this way\. Then each opponent puts the other cards they revealed this way on the bottom of their library in a random order\.$/i,
    () => [
      node('exile_until', { who: each('opponents'), filter: CREATURE, reveal: true }),
      choose(CREATED, {
        amount: 1,
        then: [
          move(CREATED, 'battlefield', { under: 'you', counters: { '+1/+1': 1 } }),
          node('modify', { what: MOVED, types: ['Artifact', 'Creature'], retainTypes: true, creatureTypes: ['Borg'], until: 'game' }),
        ],
      }),
      move(LOOKED, 'library', { position: 'bottom_random' }),
    ],
  ],
  // Magnetic Mountain, Thelon's Curse, Dream Tides.
  [
    /^That player may choose any number of (tapped (?:\w+ )?creatures) they control and pay (\{\w+\}) for each creature chosen this way\. If the player does, untap those creatures\.$/i,
    (m, b) => {
      const who = b.player;
      const filter = filterOf(m[1]!, b);
      if (!who || !filter) return null;
      const n = { kind: 'count', filter: { those: CREATED } };
      const pay = node('may_pay', { payer: who, cost: m[2]!, times: n, effects: [node('untap', { what: CREATED })] });
      return [choose(all(like({ ...filter, controlledBy: who })), { optional: true, chooser: who, then: [pay] })];
    },
  ],
  // Tatsumasa, the Dragon's Fang.
  [
    /^(Create a .+ token(?: with \w+)?)\. (Return ~ to the battlefield under its owner's control) when that token dies\.$/i,
    (m, b) => {
      const made = said(m[1]!, b);
      const ability = triggered(`When that token dies, return this card to the battlefield under its owner's control.`, { type: 'dies', subject: all({ those: CREATED } as never) }, [move(SELF, 'battlefield')]);
      return made?.length ? [...made, node('turn_trigger', { ability, once: true, until: 'game' })] : null;
    },
  ],
  // Secret Invasion.
  [
    /^Exile up to one target creature other than enchanted creature until ~ leaves the battlefield\. Enchanted creature becomes a copy of that creature until ~ leaves the battlefield\.$/i,
    (_m, b) => {
      const host: Ref = { ref: 'attached' };
      const what = aimed(b, { what: 'object', filter: { ...CREATURE, otherThan: host }, upTo: true, text: 'up to one target creature other than enchanted creature' });
      return [move(what, 'exile', { until: 'source_leaves' }), node('become_copy', { what: host, of: what, until: 'source_present' })];
    },
  ],
  // Etched Slith.
  [
    /^(Put a \+1\/\+1 counter on (?:it|~))\. (When you do, you may remove a counter from another target permanent or opponent\.)$/i,
    (m, b) => {
      const put = said(m[1]!, b);
      const from = { what: 'any', filter: { other: true }, player: 'opponent', text: 'another target permanent or opponent' } as unknown as Binder['targets'][number];
      const take = node('may', { effects: [node('remove_counters', { what: { ref: 'target', index: 0 }, amount: 1 })] });
      return put?.length ? [...put, reflexive(m[2]!, [take], [from])] : null;
    },
  ],
  // Uncle's Musings.
  [
    /^(?:Converge — )?Return up to X permanent cards from your graveyard to your hand, where X is the number of colors of mana spent to cast (?:this spell|~)\.( Exile ~\.)?$/i,
    (m) => {
      const mine = all(like({ types: ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'], zone: 'graveyard', owner: 'you' }));
      return [choose(mine, { amount: { kind: 'colors_spent' }, optional: true, then: [move(CREATED, 'hand')] }), ...(m[1] ? [move(SELF, 'exile')] : [])];
    },
  ],
  // Fiend of the Shadows.
  [
    /^That player exiles a card from their hand\. You may play that card for as long as it remains exiled\.$/i,
    (_m, b) => {
      const who = b.player;
      return who ? [choose(all(like({ zone: 'hand', ownedBy: who })), { amount: 1, chooser: who, then: [move(CREATED, 'exile'), node('grant_play', { what: MOVED, mode: 'play', until: 'exiled' })] })] : null;
    },
  ],
  // Alpha Brawl.
  [
    /^Target creature an opponent controls deals damage equal to its power to each other creature that player controls, then each of those creatures deals damage equal to its power to that creature\.$/i,
    (_m, b) => {
      const one = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'opponent' }, text: 'target creature an opponent controls' });
      const others = all(like({ ...CREATURE, controlledBy: whoseIs(one), otherThan: one }));
      return [node('deal_damage', { amount: stat(one, 'power'), from: one, to: others }), node('each_deals', { from: others, stat: 'power', to: one })];
    },
  ],
  // Ancestral Knowledge.
  [
    /^Look at the top (\w+) cards of your library, then exile any number of them and put the rest back on top of your library in any order\.$/i,
    (m) => {
      const n = num(m[1]!) ?? 0;
      const left = { kind: 'sum', parts: [{ kind: 'moved_this_way', how: 'exiled', times: -1 }], plus: n };
      return [node('look_at_top', { amount: n, who: YOU, quiet: true }), choose(LOOKED, { then: [move(CREATED, 'exile')] }), node('reorder_top', { amount: left })];
    },
  ],
  // Borderland Explorer.
  [
    /^Each player may (discard a card)\. Each player who discarded a card this way may search their library for (.+?), reveal it, put it into their hand, then shuffle\.$/i,
    (m, b) => {
      const drop = said(cap(m[1]!), b);
      const find = drop?.length ? said(`You may search your library for ${m[2]}, reveal it, put it into your hand, then shuffle`, b) : null;
      return drop && find?.length ? [node('opponents_may', { effects: [...drop, ...find], everyone: true })] : null;
    },
  ],
  // Conjured Currency.
  [
    /^You may exchange control of ~ and target permanent you neither own nor control\.$/i,
    (_m, b) => {
      const theirs = aimed(b, { what: 'object', filter: { controller: 'opponent', owner: 'opponent' }, text: 'target permanent you neither own nor control' });
      return [node('may', { effects: [node('exchange_control', { what: [SELF, theirs] })] })];
    },
  ],
  // Council Guardian.
  [
    /^Starting with you, each player votes for blue, black, red, or green\. ~ gains protection from each color with the most votes or tied for most votes\.$/i,
    () => {
      const colors = ['blue', 'black', 'red', 'green'];
      const gains = (color: string) => when(cond('votes', { option: color, orTied: true }), [node('modify', { what: SELF, keywords: [{ id: 'protection', text: color }], until: 'game' })]);
      return [node('vote', { options: colors }), ...colors.map(gains)];
    },
  ],
  // Culmination of Studies.
  [
    /^Exile the top X cards of your library\. For each land card exiled this way, (create a Treasure token)\. For each blue card exiled this way, draw a card\. For each red card exiled this way, ~ deals 1 damage to each opponent\.$/i,
    (m, b) => {
      const token = said(cap(m[1]!), b);
      const n = (filter: object) => ({ kind: 'moved_this_way', how: 'exiled', filter });
      return token?.length === 1
        ? [
            node('exile_top', { amount: 'X', who: YOU }),
            { ...token[0]!, amount: n({ types: ['Land'] }) } as EffectNode,
            node('draw', { amount: n({ colors: ['U'] }), who: YOU }),
            node('repeat', { times: n({ colors: ['R'] }), effects: [node('deal_damage', { amount: 1, to: each('opponents') })] }),
          ]
        : null;
    },
  ],
  // Elfhame Sanctuary.
  [
    /^You may (search your library for a basic land card), reveal that card, (put it into your hand, then shuffle)\. If you do, you skip your draw step this turn\.$/i,
    (m, b) => {
      const find = said(`${cap(m[1]!)}, reveal it, ${m[2]}`, b);
      return find?.length ? [node('may_do', { effects: find, then: [node('skip_next', { what: 'draw', thisTurn: true, who: YOU })] })] : null;
    },
  ],
  // Goblin Festival.
  [
    /^(~ deals \d+ damage to any target)\. Flip a coin\. If you lose the flip, choose one of your opponents\. That player gains control of ~\.$/i,
    (m, b) => {
      const hurt = said(m[1]!, b);
      const lose = [node('choose_opponent'), node('gain_control', { what: SELF, to: { ref: 'chosen_opponent' }, until: 'game' })];
      return hurt?.length ? [...hurt, node('flip_coin'), when(cond('won_flip', { not: true }), lose)] : null;
    },
  ],
  // Greenbelt Rampager.
  [
    /^Pay ((?:\{E\})+)\. If you can't, (return ~ to its owner's hand and you get \{E\})\.$/i,
    (m, b) => {
      const n = m[1]!.length / 3;
      const other = said(cap(m[2]!), b);
      return other?.length ? [when(amountIs(some({ kind: 'counters', of: YOU, counter: 'energy' }), 'ge', n), [node('pay_energy', { amount: n })], other)] : null;
    },
  ],
  // Joyful Stormsculptor.
  [
    /^~ deals (\d+) damage to each opponent and each battle they protect\.$/i,
    (m) => [node('deal_damage', { amount: Number(m[1]), to: together(each('opponents'), all(like({ types: ['Battle'], protectedBy: 'opponent' }))) })],
  ],
  // Kav Landseeker.
  [
    /^(Create an? \w+ token)\. At the beginning of the end step on your next turn, sacrifice that token\.$/i,
    (m, b) => {
      const made = said(m[1]!, b);
      return made?.length ? [...made, node('delayed', { step: 'end', whose: 'you', until: 'next_turn', effects: [node('sacrifice', { what: CREATED })] })] : null;
    },
  ],
  // Kuroki, Thief of Talents.
  [
    /^(Target opponent) may draw (\w+) cards\. If they do, look at that player's hand and you may cast a spell from their hand without paying its mana cost\. If they don't, (put .+)\.$/i,
    (m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      const other = said(cap(m[3]!), b);
      const cast = node('cast_among_free', { what: all(like({ zone: 'hand', ownedBy: who, notTypes: ['Land'] })), amount: 1 });
      return other?.length ? [node('may_do', { who, effects: [node('draw', { amount: num(m[2]!) ?? 0, who })], then: [node('look_at_hand', { who }), cast], else: other })] : null;
    },
  ],
  // Mind Bomb.
  [
    /^Each player may discard up to (\w+) cards\. ~ deals damage to each player equal to \d+ minus the number of cards they discarded this way\.$/i,
    (m) => {
      const n = num(m[1]!) ?? 0;
      const drop = choose(all(like({ zone: 'hand', ownedBy: EACH })), { amount: n, optional: true, chooser: EACH, then: [node('discard', { what: CREATED, who: EACH })] });
      const left = { kind: 'sum', parts: [{ kind: 'discarded_this_way', player: EACH, times: -1 }], plus: n };
      return [node('for_each', { players: each('each'), effects: [drop] }), node('for_each', { players: each('each'), effects: [node('deal_damage', { amount: left, to: EACH })] })];
    },
  ],
  // Phyrexian Furnace.
  [
    /^Exile the bottom card of target player's graveyard\.$/i,
    (_m, b) => [move({ ref: 'graveyard_top', bottom: true, of: aimed(b, { what: 'player', text: 'target player' }) } as unknown as Ref, 'exile')],
  ],
  // Springjack Shepherd.
  [
    /^(Create an? .+ creature token) for each (white|blue|black|red|green) mana symbol in the mana costs of permanents you control\.$/i,
    (m, b) => {
      const colors = [{ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[m[2]!.toLowerCase()]];
      return withLast(said(m[1]!, b), { amount: { kind: 'devotion', colors } });
    },
  ],
  // Starke of Rath.
  [
    /^(Destroy target artifact or creature)\. That permanent's controller gains control of ~\.$/i,
    (m, b) => {
      const at = b.targets.length;
      const first = said(m[1]!, b);
      return first?.length ? [...first, node('gain_control', { what: SELF, to: whoseIs({ ref: 'target', index: at }), until: 'game' })] : null;
    },
  ],
  // Stensia Uprising.
  [
    /^(.+)\. Then if you control exactly (\w+) permanents, you may sacrifice ~\. (When you do, (?:it|~) (deals \d+ damage to any target))\.$/i,
    (m, b) => {
      const n = num(m[2]!);
      const first = said(m[1]!, b);
      const then = apart(`~ ${m[4]}`, b);
      if (!n || !first?.length || !then) return null;
      const may = node('may_do', { effects: [node('sacrifice', { what: SELF })], then: [reflexive(`${m[3]}.`, then.effects, then.targets)] });
      return [...first, when(amountIs(some({ kind: 'count', filter: { controller: 'you' } }), 'eq', n), [may])];
    },
  ],
  // Treacherous Urge.
  [
    /^(Target opponent) reveals their hand\. You may put a creature card from it onto the battlefield under your control\. That creature gains haste\. Sacrifice it at the beginning of the next end step\.$/i,
    (_m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      const then = [move(CREATED, 'battlefield', { under: 'you' }), node('modify', { what: MOVED, keywords: [{ id: 'haste' }], until: 'game' }), node('delayed', { step: 'end', effects: [node('sacrifice', { what: MOVED })] })];
      return [node('look_at_hand', { who, reveal: true }), choose(all(like({ ...CREATURE, zone: 'hand', ownedBy: who })), { amount: 1, optional: true, then })];
    },
  ],
  // Wanderwine Farewell.
  [
    /^(Return one or two target nonland permanents to their owners' hands)\. Then if (you control an? \w+), (create an? .+ creature token) for each permanent returned to its owner's hand this way\.$/i,
    (m, b) => {
      const back = said(m[1]!, b);
      const condition = back?.length ? parseCondition(m[2]!, b) : null;
      const token = condition ? withLast(said(cap(m[3]!), b), { amount: { kind: 'moved_this_way', how: 'returned' } }) : null;
      return back && condition && token ? [...back, when(condition, token)] : null;
    },
  ],
  // Graveyard Glutton.
  [
    /^(Exile up to two target cards from graveyards)\. For each creature card exiled this way, each opponent loses 1 life and you gain 1 life\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const each_ = [node('lose_life', { amount: 1, who: each('opponents') }), node('gain_life', { amount: 1, who: YOU })];
      return first?.length ? [...first, node('repeat', { times: { kind: 'moved_this_way', how: 'exiled', types: ['Creature'] }, effects: each_ })] : null;
    },
  ],
  // Mirror Match.
  [
    /^For each creature attacking you or a planeswalker you control, create a token that's a copy of that creature and that's blocking that creature\. Exile those tokens at end of combat\.$/i,
    () => {
      const one: Ref = { ref: 'affected' };
      const made = [node('create_token', { amount: 1, copyOf: one, who: YOU, blocking: one }), node('delayed', { step: 'end_of_combat', effects: [move(CREATED, 'exile')] })];
      return [node('for_each', { objects: all(like({ ...CREATURE, combat: 'attacking', attackingYou: true })), effects: made })];
    },
  ],
];

/** "Until end of turn, if … would …": a rule for the turn, in the words of a static ability. */
const forTheTurn = (words: string, b: Binder): EffectNode[] | null => {
  const read = b.env.parseAbilities?.(cap(words), b.env.cardName, b.env.typeLine);
  const one = read?.abilities.length === 1 && !read.unparsed.length ? read.abilities[0]! : null;
  return one?.kind === 'static' && one.effect.type === 'replace_quantity' ? [node('standing_rule', { until: 'eot', abilities: [one] })] : null;
};
const graveyardOption = (cost: object, more: object, text: string) => rule({ type: 'cast_option', id: 'alt', kind: 'alternative', cost, zone: 'graveyard', ...more }, text);

export const FRINGE_LINES: OtherWords[] = [
  // --- entries 960 to 1100 ---
  // Magnigoth Treefolk.
  [
    /^(?:Domain — )?For each basic land type among lands you control, ~ has landwalk of that type\.$/,
    () => ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].map((t) => `As long as you control ${t === 'Island' ? 'an' : 'a'} ${t}, ~ has ${t.toLowerCase()}walk.`),
  ],
  // Intercessor's Arrest.
  [/^(Enchanted permanent can't attack, block, or crew Vehicles)\. Its (activated abilities can't be activated unless they're mana abilities\.)$/, (m) => [`${m[1]}, and its ${m[2]}`]],
  // Overflow Submatrix.
  [/^(Once during each of your turns, you may cast an? .+ creature spell from your graveyard\. If you cast a spell this way, that) (?:\w+ )?(creature enters with .+)$/, (m) => (/that \w+ creature enters/.test(m[0]!) ? [`${m[1]} ${m[2]}`] : null)],
  // Skyseer's Chariot.
  [/^Activated abilities of sources with the chosen name cost \{(\d+)\} more to activate\.$/, (m) => [rule({ type: 'ability_cost_reduction', amount: Number(m[1]), more: true, filter: { chosenName: true } }, m[0]!)]],
  // Heat Stroke.
  [
    /^At end of combat, destroy each creature that blocked or was blocked this turn\.$/,
    (m) => [triggered(m[0]!, { type: 'phase', step: 'end_of_combat', whose: 'each' }, [node('destroy', { what: all(like({ ...CREATURE, anyOf: [{ blockedThisTurn: true }, { gotBlockedThisTurn: true }] })) })])],
  ],
  // Hedonist's Trove.
  [
    /^You may cast spells from among cards exiled with ~\. You can't cast more than one spell this way each turn\.$/,
    () => ['Once each turn, you may cast a spell from among cards exiled with ~.'],
  ],
  // Enduring Renewal.
  [/^Play with your hand revealed\.$/, (m) => [rule({ type: 'player_rule', who: 'you', rule: 'hand_revealed' }, m[0]!)]],
  // Barren Glory.
  [
    /^(At the beginning of your upkeep), if you control no permanents other than ~ and have no cards in hand, (.+)$/,
    (m) => {
      const condition = cond('and', { all: [amountIs({ kind: 'count', filter: { controller: 'you', other: true } }, 'eq', 0), cond('hand', { op: 'eq', n: 0 })] });
      return [{ line: `${m[1]}, ${m[2]}`, add: (a: AbilityNode) => (a.kind === 'triggered' ? void Object.assign(a, { condition, text: m[0]! }) : false) }];
    },
  ],
  // Meatsqueak, Hoard Lord.
  [
    /^For every (\w+) (\w+) you control, (\w+ you control get) \+(\d+)\/\+\4\.$/,
    (m, _name, env) => {
      const [n, filter] = [num(m[1]!), env ? filterOf(m[2]!, new Binder(env)) : null];
      const sets = n && filter ? { kind: 'count', filter: { ...filter, controller: 'you' }, half: 'down', divisor: n, times: Number(m[4]) } : null;
      return sets ? [{ line: `${m[3]} +1/+1.`, add: (a: AbilityNode) => (a.kind === 'static' && a.effect.power === 1 ? void Object.assign(a, { effect: { ...a.effect, power: sets, toughness: sets }, text: m[0]! }) : false) }] : null;
    },
  ],
  // Takeno, Samurai General.
  [
    /^(Each other Samurai creature you control gets) \+1\/\+1 for each point of bushido it has\.$/,
    (m) => {
      const n = stat({ ref: 'affected' }, 'bushido');
      return [{ line: `${m[1]} +1/+1.`, add: (a: AbilityNode) => (a.kind === 'static' && a.effect.power === 1 ? void Object.assign(a, { effect: { ...a.effect, power: n, toughness: n }, text: m[0]! }) : false) }];
    },
  ],
  // Tsagan, Raider Warlord.
  [/^(~ has \w+) and (other creatures you control have .+)$/, (m) => [`${m[1]}.`, cap(m[2]!)]],
  // Lymph Sliver (CR 702.64a).
  [/^All Sliver creatures have absorb (\d+)\.$/, (m) => [{ line: `All Sliver creatures have "If a source would deal damage to this creature, prevent ${m[1]} of that damage."`, add: () => undefined }]],
  // Mana Maze.
  [
    /^Players can't cast spells that share a color with the spell most recently cast this turn\.$/,
    (m) => [rule({ type: 'cast_prohibition', who: 'each', filter: { sharesColorWith: { ref: 'last_spell' } } }, m[0]!)],
  ],
  // Dr. McCoy, Surly Surgeon.
  [
    /^If another creature you control with a \+1\/\+1 counter on it would be destroyed, instead remove all \+1\/\+1 counters from it and all damage already dealt to it is healed\.$/,
    (m) => [rule({ type: 'continuous', affected: all(like({ ...CREATURE, controller: 'you', other: true, counter: '+1/+1' })), rules: ['counters_heal'] }, m[0]!)],
  ],
  // Wonder Man, Hollywood Hero.
  [/^Each power-up ability of permanents you control can be activated an additional time\.$/, (m) => [rule({ type: 'player_rule', who: 'you', rule: 'power_up_again' }, m[0]!)]],
  // Undiscovered Paradise.
  [
    /^(\{T\}: Add one mana of any color\.) During your next untap step, as you untap your permanents, return ~ to its owner's hand\.$/,
    (m) => [
      {
        line: m[1]!,
        add: (a: AbilityNode) => (a.kind === 'activated' ? void Object.assign(a, { effects: [...a.effects, node('modify', { what: SELF, rules: ['returns_as_you_untap'], until: 'game' })], text: m[0]! }) : false),
      },
    ],
  ],
  // Necrotic Plague (CR 601.2c: they choose the target).
  [
    /^When enchanted creature dies, its controller chooses target creature one of their opponents controls\. Return ~ from its owner's graveyard to the battlefield attached to that creature\.$/,
    (m) => {
      const theirs = { ref: 'players', who: 'each', opponentsOf: { ref: 'trigger_player' } } as unknown as Ref;
      const to = { what: 'object', filter: { ...CREATURE, controlledBy: theirs }, chosenBy: { ref: 'trigger_player' }, text: 'target creature one of their opponents controls' };
      const back = move(SELF, 'battlefield', { attachTo: { ref: 'target', index: 0 } });
      return [triggered(m[0]!, { type: 'dies', subject: { ref: 'attached' } }, [back], { targets: [to] })];
    },
  ],
  // Gift of the Deity.
  [/^(As long as enchanted creature is (?=(\w+))\w+), it gets (\+\d\/\+\d) and all creatures able to block it do so\.$/, (m) => {
      const condition = cond('is', { of: { ref: 'attached' }, filter: { colors: [COLOR_WORDS[m[2]!]!] } });
      const lure = (a: AbilityNode) => (a.kind === 'static' ? void Object.assign(a, { effect: { ...a.effect, condition }, text: m[0]! }) : false);
      return [`${m[1]}, it gets ${m[3]}.`, { line: 'All creatures able to block enchanted creature do so.', add: lure }];
    }],
  // Gideon, the Oathsworn.
  [
    /^(Whenever you attack with two or more) non-(\w+|~) (creatures, put a \+1\/\+1 counter on each of those creatures\.)$/,
    (m, name) => [
      {
        line: `${m[1]} ${m[3]}`,
        add: (a: AbilityNode) => {
          if (a.kind !== 'triggered' || a.trigger.type !== 'you_attack') return false;
          const type = m[2] === '~' ? name.replace(/,.*$/, '') : m[2]!;
          return void Object.assign(a, { trigger: { ...a.trigger, filter: { ...CREATURE, notSubtypes: [type] } }, text: m[0]! });
        },
      },
    ],
  ],
  // Nemesis Phoenix.
  [
    /^(\{.+?: Return ~ from your graveyard to the battlefield tapped) and attacking\. Activate only during the declare attackers step and only if you're attacking two or more opponents\.$/,
    (m) => [
      {
        line: `${m[1]}.`,
        add: (a: AbilityNode) => {
          if (a.kind !== 'activated' || a.effects[0]?.type !== 'move') return false;
          const activateIf = cond('and', { all: [cond('step', { step: 'declare_attackers', yours: true }), amountIs({ kind: 'players', who: 'opponents', attackedNow: true }, 'ge', 2)] });
          return void Object.assign(a, { effects: [{ ...a.effects[0], attacking: true }], activateIf, text: m[0]! });
        },
      },
    ],
  ],
  // Harness the Storm.
  [
    /^(Whenever you cast an instant or sorcery spell from your hand), you may cast target card with the same name as that spell from your graveyard\.$/,
    (m) => [
      {
        line: `${m[1]}, you may cast target instant or sorcery card from your graveyard.`,
        add: (a: AbilityNode) => {
          const spec = a.kind === 'triggered' ? (a.targets?.[0] as unknown as Record<string, unknown> | undefined) : undefined;
          return spec ? void Object.assign(spec, { filter: { zone: 'graveyard', owner: 'you', sameNameAs: IT }, text: 'target card with the same name as that spell from your graveyard' }) : false;
        },
      },
    ],
  ],
  // Isu the Abominable.
  [
    /^(Whenever .+?), you may pay \{(\w)\}, \{(\w)\}, or \{(\w)\}\. If you do, (.+)$/,
    (m) => [{ line: `${m[1]}, you may pay {${m[2]}}. If you do, ${m[5]}`, add: (a: AbilityNode) => (a.kind === 'triggered' && a.effects[0]?.type === 'may_pay' ? void Object.assign(a, { effects: [{ ...a.effects[0], cost: `{${m[2]}/${m[3]}/${m[4]}}` }], text: m[0]! }) : false) }],
  ],
  // Atomwheel Acrobats.
  [
    /^(Whenever you roll a \d or \d, put) that many (\+1\/\+1 counters on ~)\.$/,
    (m) => [{ line: `${m[1]} two ${m[2]}.`, add: (a: AbilityNode) => (a.kind === 'triggered' && a.effects[0]?.amount === 2 ? void Object.assign(a, { effects: [{ ...a.effects[0], amount: { kind: 'event' } }], text: m[0]! }) : false) }],
  ],
  // Grand Master of Flowers.
  [
    /^As long as ~ has (\w+) or more loyalty counters on (?:him|her|it|them), (?:he's|she's|it's|they're) an? (\d+)\/(\d+) ((?:[A-Z]\w+ )+)creature with (\w+) and (\w+)\.$/,
    (m) => {
      const body = { setTypes: { types: ['Creature'], subtypes: m[4]!.trim().split(' ') }, setPower: Number(m[2]), setToughness: Number(m[3]), keywords: [{ id: KEYWORD(m[5]!) }, { id: KEYWORD(m[6]!) }] };
      return [rule({ type: 'continuous', affected: SELF, ...body, condition: cond('counters', { of: SELF, counter: 'loyalty', min: num(m[1]!) ?? 1 }) }, m[0]!)];
    },
  ],
  // Kentaro, the Smiling Cat.
  [
    /^You may pay \{X\} rather than pay the mana cost for (\w+) spells you cast, where X is that spell's mana value\.$/,
    (m) => [rule({ type: 'play_pass', zones: ['hand'], spells: { subtypes: [m[1]!] }, cost: { mana: 'generic' } }, m[0]!)],
  ],
  // Glimpse the Cosmos.
  [
    /^As long as (.+), you may cast ~ from your graveyard by paying ((?:\{\w+\})+) rather than paying its mana cost\. If you cast ~ this way and it would be put into your graveyard, exile it instead\.$/,
    (m, _name, env) => {
      const condition = env ? parseCondition(m[1]!, new Binder(env)) : null;
      return condition ? [graveyardOption({ mana: m[2]! }, { exileOnLeave: true, condition }, m[0]!)] : null;
    },
  ],
  // Viral Spawning.
  [
    /^(?:[A-Z]\w+ — )?As long as (.+) and ~ is in your graveyard, it has flashback ((?:\{\w+\})+)\.$/,
    (m, _name, env) => {
      const condition = env ? parseCondition(m[1]!, new Binder(env)) : null;
      return condition ? [rule({ type: 'continuous', affected: SELF, fromGraveyard: true, keywords: [{ id: 'flashback', cost: m[2]! }], condition }, m[0]!)] : null;
    },
  ],
  // Risen Executioner.
  [
    /^You may cast ~ from your graveyard if you pay \{(\d+)\} more to cast it for each other creature card in your graveyard\.$/,
    (m) => {
      const others = { kind: 'cards', zone: 'graveyard', who: 'you', filter: { ...CREATURE, other: true }, times: Number(m[1]) };
      return ['You may cast ~ from your graveyard.', rule({ type: 'cost_modifier', self: true, change: 'more', amount: others, castFrom: ['graveyard'] }, m[0]!)];
    },
  ],
  // Callous Oppressor.
  [/^As ~ enters, an opponent chooses a creature type\.$/, (m) => [rule({ type: 'as_enters', choice: 'creature_type', opponent: true }, m[0]!)]],
  // Gibbering Descent.
  [/^(?:[A-Z]\w+ — )?Skip your upkeep step if you have no cards in hand\.$/, (m) => [rule({ type: 'player_rule', who: 'you', rule: 'skip_upkeep', condition: cond('hand', { op: 'eq', n: 0 }) }, m[0]!)]],
  // Wiretapping.
  [
    /^Whenever you draw your first card during each of your draw steps, (.+)$/,
    (m) => [{ line: `Whenever you draw a card, ${m[1]}`, add: (a: AbilityNode) => (a.kind === 'triggered' && a.trigger.type === 'draw' ? void Object.assign(a, { trigger: { ...a.trigger, nth: 'draw_step' }, text: m[0]! }) : false) }],
  ],
  // Boneyard Mycodrax.
  [
    /^~'s power and toughness are each equal to the number of other (.+ cards?) in your graveyard\.$/,
    (m) => [
      {
        line: `~'s power and toughness are each equal to the number of ${m[1]} in your graveyard.`,
        add: (a: AbilityNode) => {
          const n = a.kind === 'static' ? (a.effect.setPower as { filter?: object } | undefined) : undefined;
          if (a.kind !== 'static' || !n?.filter) return false;
          const others = { ...n, filter: { ...n.filter, other: true } };
          return void Object.assign(a, { effect: { ...a.effect, setPower: others, setToughness: others }, text: m[0]! });
        },
      },
    ],
  ],
  // Oppressive Rays.
  [
    /^Activated abilities of enchanted creature cost \{(\d+)\} more to activate\.$/,
    (m) => [rule({ type: 'ability_cost_reduction', amount: Number(m[1]), more: true, filter: { withAttached: { isSource: true } } }, m[0]!)],
  ],
  // Mastercraft Raptor; Sunbird Effigy (CR 702.167c).
  [
    /^~'s power is equal to the total power of the exiled cards used to craft it\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, setLayer: '7a', setPower: { kind: 'total_power', filter: CRAFTED() } }, m[0]!)],
  ],
  [
    /^~'s power and toughness are each equal to the number of colors among the exiled cards used to craft it\.$/,
    (m) => {
      const n = { kind: 'colors_among', filter: CRAFTED() };
      return [rule({ type: 'continuous', affected: SELF, setLayer: '7a', setPower: n, setToughness: n }, m[0]!)];
    },
  ],
  [
    /^\{T\}: For each color among the exiled cards used to craft ~, add one mana of that color\.$/,
    (m) => [
      {
        line: '{T}: For each color among permanents you control, add one mana of that color.',
        add: (a: AbilityNode) => (a.kind === 'activated' && a.effects[0]?.colorsAmong ? void Object.assign(a, { effects: [{ ...a.effects[0], colorsAmong: CRAFTED() }], text: m[0]! }) : false),
      },
    ],
  ],
  // Roiling Horror.
  [
    /^~'s power and toughness are each equal to your life total minus the life total of an opponent with the most life\.$/,
    (m) => {
      const n = { kind: 'sum', parts: [{ kind: 'life', who: YOU }, { kind: 'life', who: each('opponents'), most: true, times: -1 }] };
      return [rule({ type: 'continuous', affected: SELF, setLayer: '7a', setPower: n, setToughness: n }, m[0]!)];
    },
  ],
  // Dearly Departed.
  [
    /^As long as ~ is in your graveyard, (each .+ you control enters with .+)$/,
    (m) => [{ line: cap(m[1]!), add: (a: AbilityNode) => (a.kind === 'static' && a.effect.type === 'enter_counters_others' ? void Object.assign(a, { effect: { ...a.effect, fromGraveyard: true }, text: m[0]! }) : false) }],
  ],
  // Bound in Gold.
  [
    /^Enchanted permanent can't attack, block, or crew Vehicles, and (its .+)$/,
    (m) => [{ line: `Enchanted permanent can't attack or block, and ${m[1]}`, add: (a: AbilityNode) => (a.kind === 'static' && Array.isArray(a.effect.rules) ? void Object.assign(a, { effect: { ...a.effect, rules: [...a.effect.rules, 'cant_crew'] }, text: m[0]! }) : false) }],
  ],
  // Embodiment of Agonies.
  [
    /^~ enters with a \+1\/\+1 counter on it for each different mana cost among nonland cards in your graveyard\.$/,
    (m) => [rule({ type: 'enters_with_counters', counter: '+1/+1', amount: 1, perEach: { kind: 'distinct_mana_costs', filter: { zone: 'graveyard', notTypes: ['Land'] } } }, m[0]!)],
  ],
  // Qasali Ambusher.
  [
    /^If a creature is attacking you and (you control .+), you may cast ~ without paying its mana cost and as though it had flash\.$/,
    (m, _name, env) => {
      const own = env ? parseCondition(m[1]!, new Binder(env)) : null;
      return own ? [rule({ type: 'cast_option', id: 'alt', kind: 'alternative', cost: {}, flash: true, condition: cond('and', { all: [cond('attacking_you', { min: 1 }), own] }) }, m[0]!)] : null;
    },
  ],
  // Veiled Ascension.
  [
    /^Face-down creatures you control enter with an? (\w+) counter on them\.$/,
    (m) => [rule({ type: 'enter_counters_others', filter: { ...CREATURE, controller: 'you', faceDown: true }, counter: m[1]!, amount: 1 }, m[0]!)],
  ],
  // Shaun & Rebecca, Agents (CR 603.12a: "When you do" of a mana ability).
  [
    /^(\{T\}: Add (?:\{\w\})+\.) When you do, (.+)$/,
    (m, _name, env) => [
      {
        line: m[1]!,
        add: (a: AbilityNode) => {
          const effects = env ? said(m[2]!.replace(/\.$/, ''), new Binder(env)) : null;
          return a.kind === 'activated' && effects?.length ? void Object.assign(a, { effects: [...a.effects, node('reflexive', { abilities: [triggered(`When you do, ${m[2]}`, { type: 'reflexive' }, effects)] })], text: m[0]! }) : false;
        },
      },
    ],
  ],
];

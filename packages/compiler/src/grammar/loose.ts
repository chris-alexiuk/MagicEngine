import type { AbilityNode, AmountExpr, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { Binder } from './binder.js';
import { parseCondition } from './conditions.js';
import { all, choose, each, filterOf, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { about, amountIs, cond, CREATURE, EACH, IT, LOOKED, MOVED, node, rule, SELF, target, triggered, whoseIs } from './rarer.js';
import { cap, cards, CREATED, effectsOf, move, YOU, type Reader } from './whole.js';

/** The list by how much cards are played, after stray.ts. */
/** All that were chosen with `mark`, by whoever chose them. */
export const PICKED: Ref = { ref: 'picked' };
export const when = (c: object, effects: EffectNode[], otherwise?: EffectNode[]): EffectNode => node('if', { cond: c, effects, ...(otherwise ? { else: otherwise } : {}) });
export const said = (words: string, b: Binder): EffectNode[] | null => effectsOf(cap(/[."]$/.test(words) ? words : `${words}.`), b);
export const like = (f: object) => f as unknown as ObjectFilter;
export const some = (a: object) => a as unknown as AmountExpr;
export const aimed = (b: Binder, spec: object): Ref => {
  b.targets.push(spec as unknown as Binder['targets'][number]);
  return { ref: 'target', index: b.targets.length - 1 };
};
export const reflexive = (text: string, effects: EffectNode[], targets?: Binder['targets'], more: object = {}): EffectNode =>
  node('reflexive', { abilities: [triggered(text, { type: 'reflexive' }, effects, targets?.length ? { targets } : {})], ...more });
export const apart = (words: string, b: Binder): { effects: EffectNode[]; targets: Binder['targets'] } | null => {
  const c = b.clone();
  c.targets = [];
  const effects = said(words, c);
  return effects?.length ? { effects, targets: c.targets } : null;
};
export const stat = (of: Ref, which: string, more: object = {}) => ({ kind: 'stat', stat: which, of, ...more });
export const together = (...of: Ref[]) => ({ ref: 'together', of }) as unknown as Ref;
/** "A, then B": both read, with the same targets and names. */
export const both = (one: string, two: string, b: Binder): EffectNode[] | null => {
  const first = said(one, b);
  const second = first?.length ? said(two, b) : null;
  return first && second?.length ? [...first, ...second] : null;
};
/** What the player whose upkeep it is may do, having chosen a player who has more of something. */
const oath = (than: object, words: string, b: Binder): EffectNode[] | null => {
  const who = b.player;
  if (!who) return null;
  b.targets.push({ what: 'player', chosenBy: who, notTriggerPlayer: true, who: { more: { ...than, than: 'trigger_player' } }, text: 'target player' } as unknown as Binder['targets'][number]);
  const second: Ref = { ref: 'target', index: b.targets.length - 1 };
  const reveal = /^reveal cards from the top of their library until they reveal a creature card\. If the first player does, that player puts that card onto the battlefield and all other cards revealed this way into their graveyard\.$/;
  if (reveal.test(words)) return [node('may_do', { who, effects: [node('reveal_until', { filter: CREATURE, to: 'battlefield', rest: 'graveyard', who })] })];
  const hurt = /^have ~ deal (\d+) damage to the second player\.$/.exec(words);
  if (hurt) return [node('may_do', { who, effects: [node('deal_damage', { amount: Number(hurt[1]), to: second })] })];
  const mine = all(like({ ...CREATURE, zone: 'graveyard', ownedBy: who }));
  if (/^return a creature card from their graveyard to their hand\.$/.test(words)) return [node('may_do', { who, effects: [choose(mine, { amount: 1, chooser: who, then: [move(CREATED, 'hand')] })] })];
  const draw = num(/^discard their hand and draw (\w+) cards\.$/.exec(words)?.[1] ?? '');
  if (draw) return [node('may_do', { who, effects: [node('discard', { all: true, amount: 0, who }), node('draw', { amount: draw, who })] })];
  return said(`That player may ${words}`, b);
};
/** What assimilating a card does, wherever it is. */
const assimilated = (what: Ref): EffectNode[] => [
  move(what, 'battlefield', { under: 'you', counters: { '+1/+1': 1 } }),
  node('modify', { what: MOVED, types: ['Artifact', 'Creature'], retainTypes: true, creatureTypes: ['Borg'], until: 'game' }),
];
export const KEYWORD = (w: string) => w.trim().replace(/^and /, '').replace(/ /g, '_');

export const LOOSE: Reader[] = [
  // Acorn Catapult.
  [
    /^(~ deals \d+ damage to any target)\. That permanent's controller or that player (creates .+)\.$/i,
    (m, b) => {
      const hurt = said(m[1]!, b);
      const c = b.clone();
      c.player = { ref: 'player_or_controller', of: { ref: 'target', index: b.targets.length - 1 } } as unknown as Ref;
      const then = hurt?.length ? said(`That player ${m[2]}`, c) : null;
      return hurt && then?.length ? [...hurt, ...then] : null;
    },
  ],
  // Act of Authority.
  [
    /^(You may exile target artifact or enchantment)\. If you do, its controller gains control of ~\.$/i,
    (m, b) => {
      const out = said(`${m[1]}. If you do, draw a card`, b);
      const last = out?.at(-1);
      const it: Ref = { ref: 'target', index: b.targets.length - 1 };
      return out && last && Array.isArray(last.then) ? [...out.slice(0, -1), node(last.type, { ...last, then: [node('gain_control', { what: SELF, to: whoseIs(it) })] })] : null;
    },
  ],
  // Amy Pond.
  [
    /^Choose a suspended card you own and remove that many time counters from it\.$/i,
    () => [choose(all(like({ zone: 'exile', owner: 'you', suspended: true })), { amount: 1, then: [node('remove_counters', { what: CREATED, counter: 'time', amount: { kind: 'event' } })] })],
  ],
  // Decoy Gambit.
  [
    /^For each opponent, choose up to one target creature that player controls, then return that creature to its owner's hand unless its controller has you draw a card\.$/i,
    (_m, b) => {
      const what = aimed(b, { what: 'object', filter: CREATURE, upTo: true, perPlayer: 'opponents', text: 'up to one target creature that player controls' });
      const one: Ref = { ref: 'affected' };
      const back = node('unless_does', { payer: whoseIs(one), action: [node('draw', { amount: 1, who: YOU })], effects: [move(one, 'hand')] });
      return [node('for_each', { objects: what, effects: [back] })];
    },
  ],
  // Delaying Shield.
  [
    /^Remove all (\w+) counters from ~\. For each \1 counter removed this way, (you lose \d+ life unless you pay (?:\{\w+\})+)\.$/i,
    (m, b) => {
      const lose = said(m[2]!, b);
      return lose?.length ? [node('remove_counters', { what: SELF, counter: m[1]!, amount: 'all' }), node('repeat', { times: { kind: 'counters_removed' }, effects: lose })] : null;
    },
  ],
  // Deliver Unto Evil.
  [
    /^Choose up to four target cards in your graveyard\. If you control an? ([\w ]+), return those cards to your hand\. Otherwise, an opponent chooses two of them\. Leave the chosen cards in your graveyard and put the rest into your hand\.$/i,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      if (!filter) return null;
      const what = aimed(b, { what: 'object', filter: { zone: 'graveyard', owner: 'you' }, count: 4, upTo: true, text: 'up to four target cards in your graveyard' });
      const rest = [node('choose_opponent'), choose(what, { amount: 2, chooser: { ref: 'chosen_opponent' }, mark: true }), move(all(like({ zone: 'graveyard', those: what, notPicked: true })), 'hand')];
      return [when(cond('count', { who: 'you', filter, min: 1 }), [move(what, 'hand')], rest)];
    },
  ],
  // Demonic Bargain.
  [/^(Exile the top \w+ cards of your library), then (search your library for a card)\. Put that card into your hand, then shuffle\.$/i, (m, b) => both(m[1]!, `${m[2]}, put it into your hand, then shuffle`, b)],
  // "An opponent chooses up to two nonland permanents they control and returns them to their owner's hand."
  [
    /^An opponent chooses (up to )?(\w+) (.+? they control) and returns (?:it|them) to (?:its|their) owner's hand\.$/i,
    (m, b) => {
      const n = num(m[2]!);
      const who: Ref = { ref: 'chosen_opponent' };
      const filter = filterOf(m[3]!.replace(/ they control$/, ''), b);
      return n && filter
        ? [node('choose_opponent'), choose(all(like({ ...filter, controlledBy: who })), { amount: n, ...(m[1] ? { optional: true } : {}), chooser: who, then: [move(CREATED, 'hand')] })]
        : null;
    },
  ],
  // Drizzt Do'Urden.
  [
    /^Put a number of \+1\/\+1 counters on ~ equal to the difference\.$/i,
    (_m, b) => (b.it?.ref === 'trigger_object' ? [node('add_counters', { what: SELF, counter: '+1/+1', amount: { kind: 'sum', parts: [stat(IT, 'power'), stat(SELF, 'power', { times: -1 })] } })] : null),
  ],
  // Duel for Dominance.
  [
    /^Choose (target creature you control) and (target creature you don't control)\. If (.+?), put a \+1\/\+1 counter on the chosen creature you control\. Then the chosen creatures fight each other\.$/i,
    (m, b) => {
      const [mine, theirs] = [target(m[1]!, b), target(m[2]!, b)];
      const c = said(`If ${m[3]}, draw a card`, b)?.[0];
      return mine && theirs && c?.type === 'if' ? [when(c.cond as object, [node('add_counters', { what: mine, counter: '+1/+1', amount: 1 })]), node('fight', { a: mine, b: theirs })] : null;
    },
  ],
  // Eiganjo Uprising.
  [
    /^(.+? creates?) X minus one (.+ tokens .+)\.$/i,
    (m, b) => {
      const out = said(`${m[1]} X ${m[2]}`, b);
      return out?.length === 1 && out[0]!.type === 'create_token' && out[0]!.amount === 'X' ? [node('create_token', { ...out[0]!, amount: { kind: 'x', plus: -1 } })] : null;
    },
  ],
  // End-Blaze Epiphany.
  [
    /^(~ deals X damage to target creature)\. (When that creature dies this turn, exile a number of cards from the top of your library equal to its power, then choose a card exiled this way\. Until the end of your next turn, you may play that card)\.$/i,
    (m, b) => {
      const hurt = said(m[1]!, b);
      const what: Ref = { ref: 'target', index: b.targets.length - 1 };
      const one = choose({ ref: 'exiled_this_way' } as Ref, { amount: 1, then: [node('grant_play', { what: CREATED, mode: 'play', until: 'next_turn' })] });
      const ability = triggered(`${m[2]}.`, { type: 'dies', subject: all(like({ those: what })) }, [node('exile_top', { amount: stat(IT, 'power'), who: YOU }), one]);
      return hurt?.length ? [...hurt, node('turn_trigger', { until: 'eot', once: true, ability })] : null;
    },
  ],
  // Endless Horizons.
  [
    /^You may put a card you own exiled with ~ into your hand\.$/i,
    () => [choose({ ref: 'exiled_with' }, { amount: 1, optional: true, filter: { owner: 'you' }, then: [move(CREATED, 'hand')] })],
  ],
  // Gimli, Mournful Avenger.
  [
    /^(Put a \+1\/\+1 counter on ~)\. (When this ability resolves for the (second|third) time this turn, (.+))\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const then = apart(m[4]!, b);
      return first?.length && then ? [...first, when(cond('ability_resolutions', { n: m[3] === 'second' ? 2 : 3 }), [reflexive(`${m[2]}.`, then.effects, then.targets)])] : null;
    },
  ],
  // Goliath Hatchery (CR 702.164b).
  [
    /^Choose a creature you control, then draw cards equal to its total toxic value\.$/i,
    () => [choose(all(like({ ...CREATURE, controller: 'you' })), { amount: 1, then: [node('draw', { amount: stat(CREATED, 'toxic'), who: YOU })] })],
  ],
  // Haunting Imitation.
  [
    /^Each player reveals the top card of their library\. For each creature card revealed this way, create a token that's a copy of that card, except it's 1\/1, it's a Spirit in addition to its other types, and it has flying\. If no creature cards were revealed this way, return ~ to its owner's hand\.$/i,
    () => {
      const seen = all(like({ zone: 'library', those: LOOKED, types: ['Creature'] }));
      const except = { power: 1, toughness: 1, subtypes: ['Spirit'], keywords: [{ id: 'flying' }] };
      const copies = node('create_token', { amount: 1, copyOf: seen, ofCard: true, copyEach: true, who: YOU, except });
      return [node('look_at_top', { amount: 1, who: each('each'), reveal: true }), when(amountIs(some({ kind: 'count_of', of: seen }), 'ge', 1), [copies], [move(SELF, 'hand')])];
    },
  ],
  // Head Games.
  [
    /^Target opponent puts the cards from their hand on top of their library\. Search that player's library for that many cards\. The player puts those cards into their hand, then shuffles\.$/i,
    (_m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      const cards = node('search', { filter: {}, library: who, amount: { kind: 'moved_this_way', how: 'library' }, to: 'hand' });
      return [move(all(like({ zone: 'hand', ownedBy: who })), 'library', { position: 'top' }), cards];
    },
  ],
  // Heroic Return.
  [
    /^Return target creature card from your graveyard to the battlefield\. If an? ([A-Z]\w+) enters this way, it enters with (\w+) additional \+1\/\+1 counters on it\.$/i,
    (m, b) => {
      const what = target('target creature card from your graveyard', b);
      const n = num(m[2]!);
      const counters = { '+1/+1': n };
      return what && n ? [when(cond('is', { of: what, filter: { subtypes: [m[1]!] } }), [move(what, 'battlefield', { counters })], [move(what, 'battlefield')])] : null;
    },
  ],
  // Highcliff Felidar.
  [
    /^For each opponent, choose a creature with the greatest power among creatures that player controls\. Destroy those creatures\.$/i,
    () => {
      const theirs = like({ ...CREATURE, controlledBy: EACH });
      const most = { ...theirs, power: { op: 'ge', n: { kind: 'greatest', stat: 'power', filter: theirs } } };
      return [node('for_each', { players: each('opponents'), effects: [choose(all(like(most)), { amount: 1, mark: true })] }), node('destroy', { what: PICKED })];
    },
  ],
  // Hokori, Dust Drinker.
  [
    /^That player untaps an? ([\w ]+?) they control\.$/i,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      return filter && b.player ? [choose(all(like({ ...filter, controlledBy: b.player })), { amount: 1, chooser: b.player, then: [node('untap', { what: CREATED })] })] : null;
    },
  ],
  // Invasion of Regatha.
  [
    /^(?:~|It) (deals \d+ damage to) (another target battle or opponent) and (\d+) damage to (up to one target creature)\.$/i,
    (m, b) => {
      const first = said(`~ ${m[1]} any target`, b);
      const spec = b.targets.at(-1);
      if (!first?.length || !spec) return null;
      Object.assign(spec, { what: 'any', filter: { types: ['Battle'], other: true }, player: 'opponent', text: m[2] });
      const second = said(`~ deals ${m[3]} damage to ${m[4]}`, b);
      return second?.length ? [...first, ...second] : null;
    },
  ],
  // Karona, False God.
  [
    /^That player untaps ~ and gains control of it\.$/i,
    (_m, b) => (b.player ? [node('untap', { what: SELF }), node('gain_control', { what: SELF, to: b.player })] : null),
  ],
  // Contested War Zone.
  [
    /^That creature's controller gains control of ~\.$/i,
    (_m, b) => {
      const who = b.named['that creature'] ?? b.it;
      return who ? [node('gain_control', { what: SELF, to: whoseIs(who) })] : null;
    },
  ],
  // Kathril, Aspect Warper.
  [
    /^Put a (\w+) counter on any creature you control if a creature card in your graveyard has \1\. Repeat this process for (.+?)\. Then put a \+1\/\+1 counter on ~ for each counter put on a creature this way\.$/i,
    (m) => {
      const kinds = [m[1]!, ...m[2]!.split(',')].map(KEYWORD);
      const mine = all(like({ ...CREATURE, controller: 'you' }));
      const has = (k: string) => cond('graveyard', { op: 'ge', n: 1, filter: { ...CREATURE, keywords: [k] } });
      const put = (k: string) => choose(mine, { amount: 1, text: `Which creature gets a ${k.replace(/_/g, ' ')} counter?`, then: [node('add_counters', { what: CREATED, counter: k, amount: 1 })] });
      return [...kinds.map((k) => when(has(k), [put(k)])), node('add_counters', { what: SELF, counter: '+1/+1', amount: { kind: 'counters_put_this_way' } })];
    },
  ],
  // Kellan, Daring Traveler.
  [
    /^(Reveal the top card of your library)\. If it's an? (.+?), put it into your hand\. Otherwise, you may put it into your graveyard\.$/i,
    (m, b) => {
      const is = cards(m[2]!, b);
      if (!is) return null;
      return [node('look_at_top', { amount: 1, who: YOU, reveal: true }), when(cond('is', { of: LOOKED, filter: is }), [move(LOOKED, 'hand')], [node('may', { effects: [move(LOOKED, 'graveyard')] })])];
    },
  ],
  // Mana Short.
  [
    /^(Tap all lands target player controls) and that player loses all unspent mana\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      return first?.length ? [...first, node('lose_mana', { who: { ref: 'target', index: b.targets.length - 1 } })] : null;
    },
  ],
  // Messenger Jays: "For each card drawn this way, discard a card."
  [
    /^(.+ draw a card for each \w+ vote)\. For each card drawn this way, discard a card\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      return first?.length ? [...first, node('discard', { amount: { kind: 'drawn_this_way' }, who: YOU })] : null;
    },
  ],
  // Moorland Rescuer.
  [
    /^Return any number of other creature cards with total power X or less from your graveyard to the battlefield, where X is ~'s power\. Exile ~\.$/i,
    () => [choose(all(like({ ...CREATURE, zone: 'graveyard', owner: 'you', other: true })), { totalPower: stat(SELF, 'power'), then: [move(CREATED, 'battlefield')] }), move(SELF, 'exile')],
  ],
  // Morality Shift.
  [/^Exchange your graveyard and library\. Then shuffle your library\.$/i, () => [node('exchange_zones', { zones: ['graveyard', 'library'] }), node('shuffle', { who: YOU })]],
  // Muck Drubb.
  [
    /^Change the target of target spell that targets only a single creature to ~\.$/i,
    (_m, b) => {
      const what = aimed(b, { what: 'object', filter: { zone: 'stack', targeting: { filter: CREATURE } }, singleTarget: true, text: 'target spell that targets only a single creature' });
      return [node('retarget', { what, change: true, toSelf: true })];
    },
  ],
  // Nazahn, Revered Bladesmith.
  [
    /^Search your library for an? (\w+) card and reveal it\. If you reveal a card named ([A-Z][^.]+?) this way, put it onto the battlefield\. Otherwise, put that card into your hand\. Then shuffle\.$/i,
    (m, b) => {
      const filter = filterOf(`${m[1]} card in your library`, b);
      if (!filter) return null;
      const then = when(cond('is', { of: CREATED, filter: { name: m[2]! } }), [move(CREATED, 'battlefield')], [move(CREATED, 'hand')]);
      return [node('search', { filter, amount: 1, reveal: true, then: [then] })];
    },
  ],
  // Nissa, Genesis Mage.
  [/^Untap (up to \w+ target \w+) and (up to \w+ target \w+)\.$/i, (m, b) => both(`Untap ${m[1]}`, `Untap ${m[2]}`, b)],
  // The Oaths of Exodus.
  [
    /^That player chooses target player who (.+?) than they do and is their opponent\. The first player may (.+)$/i,
    (m, b) => {
      const than = { 'controls more creatures': { stat: 'creatures' }, 'controls more lands': { stat: 'lands' }, 'has more cards in hand': { stat: 'hand' }, 'has more life': { stat: 'life' } }[m[1]!.toLowerCase()];
      return than ? oath(than, m[2]!, b) : null;
    },
  ],
  [
    /^That player chooses target player whose graveyard has fewer creature cards in it than their graveyard does and is their opponent\. The first player may (.+)$/i,
    (m, b) => oath({ stat: 'graveyard_creatures', fewer: true }, m[1]!, b),
  ],
  // Portent Tracker.
  [
    /^Choose target battle\. If an opponent protects it, remove (a|\w+) defense counters? from it\. Otherwise, put \1 defense counters? on it\.$/i,
    (m, b) => {
      const what = aimed(b, { what: 'object', filter: { types: ['Battle'] }, text: 'target battle' });
      const n = (type: string) => node(type, { what, counter: 'defense', amount: num(m[1]!) ?? 1 });
      return [when(cond('is', { of: what, filter: { protectedBy: 'opponent' } }), [n('remove_counters')], [n('add_counters')])];
    },
  ],
  // Rags // Riches.
  [
    /^Each opponent chooses an? ([\w ]+?) they control\. You gain control of those (?:creatures|permanents)\.$/i,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      return filter
        ? [
            node('for_each', { players: each('opponents'), effects: [choose(all(like({ ...filter, controlledBy: EACH })), { amount: 1, chooser: EACH, mark: true })] }),
            node('gain_control', { what: PICKED, until: 'game' }),
          ]
        : null;
    },
  ],
  // Rinoa, Angel Wing.
  [
    /^You may return one of them to the battlefield tapped under its owner's control with a (\w+) counter on it\.$/i,
    (m) => [node('may', { effects: [choose(CREATED, { amount: 1, then: [move(CREATED, 'battlefield', { tapped: true, counters: { [m[1]!]: 1 } })] })] })],
  ],
  // Rite of Renewal.
  [
    /^(.+\. )?Target player shuffles up to (\w+) target cards from their graveyard into their library\.( Exile ~\.)?$/i,
    (m, b) => {
      const first = m[1] ? said(m[1].trim(), b) : [];
      const n = num(m[2]!);
      if (!first || (m[1] && !first.length) || !n) return null;
      const who = aimed(b, { what: 'player', text: 'target player' });
      const what = aimed(b, { what: 'object', filter: { zone: 'graveyard', ownedBy: who }, count: n, upTo: true, text: `up to ${m[2]} target cards from their graveyard` });
      const none = amountIs(some({ kind: 'count_of', of: what }), 'eq', 0);
      return [...first, when(none, [node('shuffle', { who })], [move(what, 'library', { position: 'shuffle' })]), ...(m[3] ? [move(SELF, 'exile')] : [])];
    },
  ],
  // Sculpted Sunburst.
  [
    /^Choose a creature you control, then each opponent chooses a creature they control with equal or lesser power\. If you chose a creature this way, exile each creature not chosen by any player this way\.$/i,
    () => {
      const mine = choose(all(like({ ...CREATURE, controller: 'you' })), { amount: 1, mark: true });
      const theirs = like({ ...CREATURE, controlledBy: EACH, power: { op: 'le', n: stat(PICKED, 'power') } });
      const rest = [node('for_each', { players: each('opponents'), effects: [choose(all(theirs), { amount: 1, chooser: EACH, mark: true })] }), move(all(like({ ...CREATURE, notPicked: true })), 'exile')];
      return [mine, when(amountIs(some({ kind: 'count_of', of: PICKED }), 'ge', 1), rest)];
    },
  ],
  // Skyclave Shade.
  [/^You may cast (?:it|~|this card) from your graveyard this turn\.$/i, (_m, b) => (b.it === null || b.it.ref === 'self' || b.it.ref === 'trigger_object' ? [node('grant_play', { what: SELF, mode: 'cast', until: 'eot' })] : null)],
  // Stitcher Geralf.
  [
    /^(Each player mills \w+ cards)\. Exile up to two creature cards put into graveyards this way\. Create an X\/X (.+? creature token), where X is the total power of the cards exiled this way\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const token = said(`Create an X/X ${m[2]}, where X is the number of cards in your hand`, b)?.[0];
      if (!first?.length || token?.type !== 'create_token') return null;
      const size = stat({ ref: 'exiled_this_way' } as Ref, 'power', { all: true });
      return [...first, choose({ ref: 'milled_this_way' } as Ref, { amount: 2, optional: true, filter: CREATURE, then: [move(CREATED, 'exile')] }), node('create_token', { ...token, size })];
    },
  ],
  // Systems Override.
  [
    /^(.+)\. If it's a Spacecraft, put ten charge counters on it\. If you do, remove ten charge counters from it at the beginning of the next end step\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const what: Ref = { ref: 'target', index: b.targets.length - 1 };
      const n = (type: string) => node(type, { what, counter: 'charge', amount: 10 });
      return first?.length ? [...first, when(cond('is', { of: what, filter: { subtypes: ['Spacecraft'] } }), [n('add_counters'), node('delayed', { step: 'end', effects: [n('remove_counters')] })])] : null;
    },
  ],
  // The Day of the Doctor.
  [
    /^(Exile cards from the top of your library until you exile a legendary card)\. You may play that card for as long as ~ remains on the battlefield\. Put the rest of those exiled cards on the bottom of your library in a random order\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const rest = move(all(like({ zone: 'exile', those: { ref: 'exiled_this_way' }, except: { those: CREATED } })), 'library', { position: 'bottom', order: 'random' });
      return first?.length ? [...first, node('grant_play', { what: CREATED, mode: 'play', until: 'here' }), rest] : null;
    },
  ],
  [
    /^Choose up to three ([A-Z]\w+)s\. You may exile all other creatures\. If you do, (~ deals \d+ damage to you)\.$/i,
    (m, b) => {
      const hurt = said(m[2]!, b);
      const picked = choose(all(like({ subtypes: [m[1]!] })), { amount: 3, optional: true, mark: true });
      return hurt?.length ? [picked, node('may_do', { effects: [move(all(like({ ...CREATURE, notPicked: true })), 'exile')], then: hurt })] : null;
    },
  ],
  // Tide of War.
  [/^Each (blocking|blocked) creature is sacrificed by its controller\.$/i, (m) => [node('sacrifice', { what: all(like(m[1]!.toLowerCase() === 'blocking' ? { ...CREATURE, combat: 'blocking' } : { ...CREATURE, combat: 'attacking', blockedState: 'blocked' })), byController: true })]],
  // U.S.S. Defiant.
  [/^It and (up to one target creature you control) phase out\.$/i, (m, b) => {
    const other = target(m[1]!, b);
    return other && [node('phase_out', { what: together(SELF, other) })];
  }],
  // Umbilicus.
  [
    /^That player may pay (\d+) life\. If they don't, they return a permanent they control to its owner's hand\.$/i,
    (m, b) => {
      const who = b.player;
      if (!who) return null;
      const back = choose(all(like({ controlledBy: who })), { amount: 1, chooser: who, then: [move(CREATED, 'hand')] });
      return [node('may_do', { who, effects: [node('lose_life', { amount: Number(m[1]), paid: true, who })], else: [back] })];
    },
  ],
  // Vault 13: Dweller's Journey.
  [
    /^Return (\w+) cards exiled with ~ to the battlefield under their owners' control and put the rest on the bottom of their owners' libraries\.$/i,
    (m) => {
      const n = num(m[1]!);
      return n ? [choose({ ref: 'exiled_with' }, { amount: n, then: [move(CREATED, 'battlefield')] }), move({ ref: 'exiled_with' }, 'library', { position: 'bottom' })] : null;
    },
  ],
  // Waking the Trolls.
  [
    /^Choose target opponent\. If they control fewer lands than you, create a number of (.+?) tokens (with .+?) equal to the difference\.$/i,
    (m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      const made = said(`Create two ${m[1]} tokens ${m[2]}`, b);
      const lands = (f: object, more: object = {}) => ({ kind: 'count', filter: { types: ['Land'], ...f }, ...more });
      const n = { kind: 'sum', parts: [lands({ controller: 'you' }), lands({ controlledBy: who }, { times: -1 })] };
      return made?.length === 1 && made[0]!.type === 'create_token' ? [when(amountIs(n, 'ge', 1), [node('create_token', { ...made[0]!, amount: n })])] : null;
    },
  ],
  // Wurmquake.
  [
    /^(Create an X\/X .+?), where X is the amount of mana spent to cast (?:~|this spell)\. Then for each opponent with three or more poison counters, you create another one of those tokens\.$/i,
    (m, b) => {
      const made = said(`${m[1]}, where X is the amount of mana spent to cast this spell`, b);
      const more = { kind: 'players', who: 'opponents', poisonAtLeast: 3, plus: 1 };
      return made?.length === 1 && made[0]!.type === 'create_token' ? [node('create_token', { ...made[0]!, amount: more })] : null;
    },
  ],
  // Barroom Brawl.
  [
    /^(Target creature you control) fights target creature the opponent to your left controls\. Then that player may copy (?:~|this spell) and may choose new targets for the copy\.$/i,
    (m, b) => {
      const left = { ref: 'beside', of: YOU, direction: 'left' } as unknown as Ref;
      const mine = target(m[1]!, b);
      const theirs = aimed(b, { what: 'object', filter: { ...CREATURE, controlledBy: left }, text: 'target creature the opponent to your left controls' });
      return mine && [node('fight', { a: mine, b: theirs }), node('may_do', { who: left, effects: [node('copy_spell', { what: SELF, who: left, newTargets: true })] })];
    },
  ],
  // Crooked Scales.
  [
    /^Flip a coin\. If you win the flip, destroy (target creature an opponent controls)\. If you lose the flip, destroy (target creature you control) unless you pay ((?:\{\w+\})+) and repeat this process\.$/i,
    (m, b) => {
      const [theirs, mine] = [target(m[1]!, b), target(m[2]!, b)];
      const lost = node('may_pay', { cost: m[3]!, effects: [node('repeat_process')], else: [node('destroy', { what: mine })] });
      return theirs && mine && [node('process_steps', { effects: [node('flip_coin'), when(cond('won_flip'), [node('destroy', { what: theirs })], [lost])] })];
    },
  ],
  // Daring Thief.
  [
    /^You may exchange control of (target nonland permanent you control) and target permanent an opponent controls that shares a card type with it\.$/i,
    (m, b) => {
      const mine = target(m[1]!, b);
      const theirs = mine && aimed(b, { what: 'object', filter: { controller: 'opponent', sharesCardTypeWith: mine }, text: 'target permanent an opponent controls that shares a card type with it' });
      return theirs && [node('may', { effects: [node('exchange_control', { what: [mine, theirs] })] })];
    },
  ],
  // Dark Intimations.
  [
    /^(.+)\. That (creature|planeswalker) enters with an additional (\w+|\+1\/\+1) counter on it\.$/i,
    (m, b) => {
      const it = b.it;
      const first = it?.ref === 'trigger_object' ? said(m[1]!, b) : null;
      return first?.length ? [...first, node('spell_enter_counters', { what: it, counter: m[3]!, amount: 1 })] : null;
    },
  ],
  // Death to Our Enemies.
  [
    /^Sacrifice (?:~|it)\. (When you do, (?:~|it) deals (\d+) damage divided as you choose among one or two targets)\.$/i,
    (m) => {
      const hurt = node('deal_damage', { amount: Number(m[2]), to: { ref: 'target', index: 0 }, divided: true });
      return [node('sacrifice', { what: SELF }), reflexive(`${m[1]}.`, [hurt], [{ what: 'any', count: 2, min: 1, text: 'one or two targets' }] as unknown as Binder['targets'])];
    },
  ],
  // Orca, Siege Demon.
  [
    /^(?:~|It) deals damage equal to its power divided as you choose among any number of targets\.$/i,
    (_m, b) => {
      const to = aimed(b, { what: 'any', count: 100, upTo: true, text: 'any number of targets' });
      return [node('deal_damage', { amount: stat(SELF, 'power'), to, divided: true })];
    },
  ],
  // Assimilate: "Put it onto the battlefield under your control with a +1/+1 counter. It's a Borg artifact creature and loses all other creature types."
  [
    /^Assimilate a creature card exiled with (?:~|it)\.(?: If you can't, (exile up to one target creature)\.)?$/i,
    (m, b) => {
      const from = { ref: 'exiled_with' } as Ref;
      const one = choose(from, { amount: 1, filter: CREATURE, then: assimilated(CREATED) });
      if (!m[1]) return [one];
      const other = said(m[1], b);
      return other?.length ? [when(amountIs(some({ kind: 'count_of', of: from, filter: CREATURE }), 'ge', 1), [one], other)] : null;
    },
  ],
  [
    /^(Target opponent exiles cards from the top of their library until they exile a creature card)\. Assimilate that card\. They put the rest on the bottom in a random order\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const rest = move(all(like({ zone: 'exile', those: { ref: 'exiled_this_way' } })), 'library', { position: 'bottom', order: 'random' });
      return first?.length ? [...first, ...assimilated(CREATED), rest] : null;
    },
  ],
  [
    /^For each opponent, assimilate up to one target creature card from that player's graveyard that was put there from the battlefield this turn\.$/i,
    (_m, b) => {
      const filter = { ...CREATURE, zone: 'graveyard', putThereThisTurn: 'battlefield' };
      return assimilated(aimed(b, { what: 'object', filter, upTo: true, perPlayer: 'opponents', text: "up to one target creature card from that player's graveyard that was put there from the battlefield this turn" }));
    },
  ],
  // Olórin's Searing Light.
  [
    /^Each opponent exiles a creature with the greatest power among creatures that player controls\.$/i,
    () => [node('sacrifice_choice', { who: each('opponents'), filter: CREATURE, amount: 1, greatest: 'power', exile: true })],
  ],
  // Riveteers Charm.
  [
    /^(Target opponent) sacrifices a creature or planeswalker they control with the greatest mana value among creatures and planeswalkers they control\.$/i,
    (_m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      return [node('sacrifice_choice', { who, filter: { types: ['Creature', 'Planeswalker'] }, amount: 1, greatest: 'mana_value' })];
    },
  ],
  // Gix's Command.
  [
    /^Put (\w+) \+1\/\+1 counters on up to one creature\. It (gains .+? until end of turn)\.$/i,
    (m, b) => {
      const n = num(m[1]!);
      const more = about(CREATED, `It ${m[2]}.`, b);
      return n && more ? [choose(all(CREATURE), { amount: 1, optional: true, then: [node('add_counters', { what: CREATED, counter: '+1/+1', amount: n }), ...more] })] : null;
    },
  ],
  // Hurkyl, Master Wizard.
  [
    /^Reveal the top (\w+) cards of your library\. For each card type among noncreature spells you've cast this turn, you may put a card of that type from among the revealed cards into your hand\. Put the rest on the bottom of your library in a random order\.$/i,
    (m) => {
      const n = num(m[1]!);
      const kinds = ['Artifact', 'Battle', 'Enchantment', 'Instant', 'Kindred', 'Planeswalker', 'Sorcery', 'Land'];
      const cast = (t: string) => cond('this_turn', { event: 'you_cast', filter: { types: [t], notTypes: ['Creature'] } });
      const take = (t: string) => choose(all(like({ zone: 'library', those: LOOKED, types: [t] })), { amount: 1, optional: true, text: `Put which ${t.toLowerCase()} card into your hand?`, then: [move(CREATED, 'hand')] });
      return n ? [node('look_at_top', { amount: n, who: YOU, reveal: true }), ...kinds.map((t) => when(cast(t), [take(t)])), move(all(like({ zone: 'library', those: LOOKED })), 'library', { position: 'bottom', order: 'random' })] : null;
    },
  ],
  // Kaya, Ghost Assassin.
  [
    /^Exile ~ or (up to one target creature)\. Return that card to the battlefield under its owner's control at the beginning of your next upkeep\. (You lose \d+ life)\.$/i,
    (m, b) => {
      const what = target(m[1]!, b);
      const lose = what && said(m[2]!, b);
      const back = node('delayed', { step: 'upkeep', whose: 'you', effects: [move(MOVED, 'battlefield')] });
      return lose?.length ? [node('choose_one', { labels: ['Exile this', 'Exile the target'], options: [[move(SELF, 'exile'), back], [move(what!, 'exile'), back]] }), ...lose] : null;
    },
  ],
  // Memory Vessel.
  [
    /^Each player exiles the top (\w+) cards of their library\. Until your next turn, players may play cards they exiled this way, and they can't play cards from their hand\.$/i,
    (m) => {
      const n = num(m[1]!);
      const bans = [rule({ type: 'cast_prohibition', who: 'each', fromZones: ['hand'] }, "Players can't cast spells from their hands."), rule({ type: 'player_rule', who: 'each', rule: 'cant_play_lands', filter: { castFromZone: 'hand' } }, "Players can't play lands from their hands.")];
      const top = node('exile_top', { amount: n, who: EACH, by: EACH, play: { mode: 'play', until: 'your_next_turn' } });
      return n ? [node('for_each', { players: each('each'), effects: [top] }), node('standing_rule', { until: 'your_next_turn', who: YOU, text: m[0]!, abilities: bans })] : null;
    },
  ],
  // Mimeoplasm, Revered One.
  [
    /^~ becomes a copy of target creature card exiled with it, except it's 0\/0 and has this ability\.$/i,
    (_m, b) => {
      const of = aimed(b, { what: 'object', filter: { ...CREATURE, zone: 'exile', exiledWithSource: true }, text: 'target creature card exiled with it' });
      return [node('become_copy', { what: SELF, of, except: { power: 0, toughness: 0, keepThisAbility: true } })];
    },
  ],
  // Mischievous Quanar.
  [
    /^Copy target instant or sorcery spell\. You may choose new targets for (?:the|that) copy\.$/i,
    (_m, b) => [node('copy_spell', { what: aimed(b, { what: 'object', filter: { zone: 'stack', types: ['Instant', 'Sorcery'] }, text: 'target instant or sorcery spell' }), newTargets: true })],
  ],
  // Old Fat Spider Can't See Me.
  [
    /^Prevent all damage that would be dealt by (up to one target creature) for as long as ~ remains on the battlefield\.$/i,
    (m, b) => {
      const by = target(m[1]!, b);
      return by && [node('prevent', { amount: 'all', by, until: 'source_present' })];
    },
  ],
  // Shadow Urchin.
  [
    /^Exile that many cards from the top of your library\. Until your next end step, you may play those cards\.$/i,
    (_m, b) => (b.it?.ref === 'trigger_object' ? [node('exile_top', { amount: { kind: 'counters', of: IT }, who: YOU, play: { mode: 'play', until: 'next_end_step' } })] : null),
  ],
  // Two-Headed Giant (CR 705.2).
  [
    /^Flip two coins\. If both coins come up heads, (.+?)\. If both coins come up tails, (.+?)\.$/i,
    (m, b) => {
      const [heads, tails] = [said(m[1]!, b), said(m[2]!, b)];
      const both_ = (more: object) => amountIs({ kind: 'flips_won', ...more }, 'ge', 2);
      return heads?.length && tails?.length ? [node('flip_coin', { times: 2, sides: true }), when(both_({}), heads), when(both_({ lost: true }), tails)] : null;
    },
  ],
  // Vision Quest.
  [
    /^Search your library and\/or graveyard for (an? .+? card with mana value X or less) and put it onto the battlefield with X additional \+1\/\+1 counters on it\. If X is (\d+) or greater, it (gains \w+ until end of turn)\. If you search your library this way, shuffle\.$/i,
    (m, b) => {
      const filter = cards(m[1]!.replace(/^an? /, ''), b);
      const more = filter && about(CREATED, `It ${m[3]}.`, b);
      if (!filter || !more) return null;
      const find = node('search', { filter, amount: 1, zones: ['library', 'graveyard'], to: 'battlefield', counters: { '+1/+1': 'X' } });
      return [find, when(amountIs({ kind: 'x' }, 'ge', Number(m[2])), more)];
    },
  ],
  // Worldpurge.
  [
    /^(Return all permanents to their owners' hands)\. Each player chooses up to (\w+) cards in their hand, then shuffles the rest into their library\. Each player loses all unspent mana\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const n = num(m[2]!);
      const hand = (f: object) => all(like({ zone: 'hand', ownedBy: EACH, ...f }));
      const rest = [choose(hand({}), { amount: n, optional: true, chooser: EACH, mark: true }), when(amountIs(some({ kind: 'count_of', of: hand({ notPicked: true }) }), 'eq', 0), [node('shuffle', { who: EACH })], [move(hand({ notPicked: true }), 'library', { position: 'shuffle' })])];
      return first?.length && n ? [...first, node('for_each', { players: each('each'), effects: rest }), node('lose_mana', { who: each('each') })] : null;
    },
  ],
  // Worzel, the Protector (what the card says they are).
  [
    /^Create (\w+) Scryb Sprites tokens\.$/i,
    (m, b) => {
      const made = said(`Create ${m[1]} 1/1 green Faerie creature tokens with flying`, b);
      const token = made?.[0]?.token as object | undefined;
      return token ? [node('create_token', { ...made![0]!, token: { ...token, name: 'Scryb Sprites', manaCost: '{G}' } })] : null;
    },
  ],
];

export const LOOSE_LINES: OtherWords[] = [
  // "Whenever …, if it had counters on it, put its counters on this creature."
  [/^(.+, if it had counters on it, put) its (counters on ~)\.$/, (m) => [`${m[1]} those ${m[2]}.`]],
  // Canyon Vaulter.
  [/^(Whenever ~ saddles a Mount or crews a Vehicle during your main phase), that Mount or Vehicle (.+)$/, (m) => [`${m[1]}, that permanent ${m[2]}`]],
  // Bloodthorn Flail (either cost).
  [/^Equip—Pay (\{\d+\}) or discard a card\.$/, (m) => [`Equip ${m[1]}`, 'Equip—Discard a card.']],
  // Fires of Invention.
  [
    /^You can cast spells only during your turn and you can cast no more than (\w+) spells each turn\.$/,
    (m) => {
      const n = num(m[1]!);
      return n ? [rule({ type: 'cast_prohibition', who: 'you', during: 'others_turns' }, 'You can cast spells only during your turn.'), rule({ type: 'cast_prohibition', who: 'you', maxPerTurn: n }, `You can cast no more than ${m[1]} spells each turn.`)] : null;
    },
  ],
  // Experimental Frenzy.
  [
    /^You can't play lands or cast spells from your hand\.$/,
    (m) => [rule({ type: 'cast_prohibition', who: 'you', fromZones: ['hand'] }, m[0]!), rule({ type: 'player_rule', who: 'you', rule: 'cant_play_lands', filter: { castFromZone: 'hand' } }, m[0]!)],
  ],
  // Fall from Favor.
  [
    /^Enchanted creature doesn't untap during its controller's untap step unless that player is the monarch\.$/,
    (m) => {
      const monarch = cond('as_player', { who: { ref: 'controller_of', of: { ref: 'attached' } }, cond: cond('monarch') });
      return [rule({ type: 'continuous', affected: { ref: 'attached' }, rules: ['doesnt_untap'], condition: cond('not', { cond: monarch }) }, m[0]!)];
    },
  ],
  // Greatbow Doyen.
  [
    /^Whenever an? ([A-Z]\w+) you control deals damage to a creature, that \1 deals that much damage to that creature's controller\.$/,
    (m) => [triggered(m[0]!, { type: 'deals_damage', subject: all(like({ controller: 'you', subtypes: [m[1]!] })), to: 'creature', tellsSource: 'hit_player' }, [node('deal_damage', { amount: { kind: 'event' }, to: { ref: 'trigger_player' }, from: IT })])],
  ],
  // Immortal Coil.
  [
    /^If damage would be dealt to you, prevent that damage\. Exile a card from your graveyard for each 1 damage prevented this way\.$/,
    (m) => [rule({ type: 'prevent_damage', damage: { players: 'you' }, then: [choose(all(like({ zone: 'graveyard', owner: 'you' })), { amount: { kind: 'event' }, then: [move(CREATED, 'exile')] })] }, m[0]!)],
  ],
  // Kosei, Penitent Warlord.
  [
    /^As long as ~ is enchanted, equipped, and has a counter on it, ~ has (QUOTED_\d+)\.?$/,
    (m, name, env) => {
      // (It gives the ability to itself: its name there is what has it.)
      const i = Number(/\d+/.exec(m[1]!)![0]);
      if (!env?.quotes?.[i]) return null;
      env.quotes[i] = env.quotes[i]!.replaceAll(name.split(',')[0]!, 'this creature');
      return [
        {
          line: `As long as ~ is enchanted, ~ has ${m[1]}`,
          add: (a: AbilityNode) => {
            if (a.kind !== 'static' || !a.effect.condition) return false;
            const on = (subtype: string) => cond('has_attached', { subtype });
            return void Object.assign(a.effect, { condition: cond('and', { all: [on('Aura'), on('Equipment'), cond('counters', { of: SELF, min: 1 })] }) });
          },
        },
      ];
    },
  ],
  // Lich's Tomb.
  [/^Whenever you lose life, sacrifice a permanent for each 1 life you lost\.$/, () => ['Whenever you lose life, sacrifice that many permanents.']],
  // Master's Manufactory (itself or another: any of them).
  [/^(.+) Activate only if ~ or another artifact entered the battlefield under your control this turn\.$/, (m) => [`${m[1]} Activate only if an artifact entered the battlefield under your control this turn.`]],
  // Meteor Swarm.
  [
    /^~ deals (\d+) damage divided as you choose among X target (.+)\.$/,
    (m) => [
      {
        line: `~ deals ${m[1]} damage divided as you choose among any number of target ${m[2]}.`,
        add: (a: AbilityNode) => {
          const spec = a.kind === 'spell' ? (a.targets?.[0] as Record<string, unknown> | undefined) : undefined;
          if (!spec) return false;
          delete spec.count;
          delete spec.upTo;
          return void Object.assign(spec, { countX: true, text: `X target ${m[2]}` });
        },
      },
    ],
  ],
  // Murktide Regent.
  [
    /^~ enters with a \+1\/\+1 counter on it for each (.+? card) exiled with it\.$/,
    (m) => [rule({ type: 'enters_with_counters', counter: '+1/+1', amount: 1, perEach: { kind: 'count_of', of: { ref: 'exiled_with' }, filter: /^instant and sorcery card$/.test(m[1]!) ? { types: ['Instant', 'Sorcery'] } : { types: [cap(m[1]!.split(' ')[0]!)] } } }, m[0]!)],
  ],
  // Nullstone Gargoyle (whoever cast the ones before).
  [
    /^Whenever the first (\w+) spell of a turn is cast, counter that spell\.$/,
    (m) => [
      {
        line: `Whenever a player casts their first ${m[1]} spell each turn, counter that spell.`,
        add: (a: AbilityNode) => (a.kind === 'triggered' && (a.trigger as { nthOfKind?: unknown }).nthOfKind ? void Object.assign(a, { trigger: { ...a.trigger, nthOfKind: 'anyone' }, text: m[0]! }) : false),
      },
    ],
  ],
  // Profaner of the Dead.
  [
    /^When(?:ever)? ~ exploits a creature, return to their owners' hands all creatures your opponents control with toughness less than the exploited creature's toughness\.$/,
    (m) => [
      {
        line: "When ~ exploits a creature, return all creatures your opponents control to their owners' hands.",
        add: (a: AbilityNode) => {
          const what = a.kind === 'triggered' ? (a.effects[0]?.what as { filter?: Record<string, unknown> } | undefined) : undefined;
          if (!what?.filter) return false;
          what.filter = { ...what.filter, toughness: { op: 'lt', n: stat(IT, 'toughness') } };
          return void Object.assign(a, { text: m[0]! });
        },
      },
    ],
  ],
  // Rigo, Streetwise Mentor.
  [
    /^(Whenever you attack a player) or planeswalker (with one or more creatures.*)$/,
    (m) => [
      {
        line: `${m[1]} ${m[2]}`,
        add: (a: AbilityNode) => (a.kind === 'triggered' && a.trigger.type === 'you_attack' ? void Object.assign(a.trigger, { perPlayer: 'planeswalkers' }) : false),
      },
    ],
  ],
  // Skyblade's Boon.
  [
    /^(\{.+?: Return ~ to its owner's hand\.) Activate only if ~ is on the battlefield or in your graveyard\.$/,
    (m) => [m[1]!, { line: m[1]!, add: (a: AbilityNode) => (a.kind === 'activated' ? void Object.assign(a, { zone: 'graveyard' }) : false) }],
  ],
  // Tuktuk the Explorer.
  [
    /^(When ~ dies, create) ~ (the \w+), (a legendary .+)$/,
    (m, name) => [
      {
        line: `${m[1]} Someone, ${m[3]}`,
        add: (a: AbilityNode) => {
          const token = a.kind === 'triggered' ? (a.effects[0]?.token as { name: string } | undefined) : undefined;
          return token?.name === 'Someone' ? void (token.name = `${name.split(/,? the /)[0]} ${m[2]}`) : false;
        },
      },
    ],
  ],
  // Wolverine, Claws Out.
  [/^You may have ~ assign (?:his|her|their) combat damage as though (?:he|she|they) weren't blocked\.$/, () => ["You may have ~ assign its combat damage as though it weren't blocked."]],
  // Blast-Furnace Hellkite.
  [
    /^Creatures attacking your opponents have ([a-z ]+)\.$/,
    (m) => {
      const id = KEYWORD(m[1]!);
      return [rule({ type: 'continuous', affected: all(like({ ...CREATURE, combat: 'attacking', attackingOpponent: true })), keywords: [{ id }] }, m[0]!)];
    },
  ],
  // Cavernous Maw.
  [
    /^(.+) Activate only if the number of (other .+? you control) plus the number of (.+? cards) in your graveyard is (\w+) or greater\.$/,
    (m) => {
      const kind = /^other ([A-Z]\w+?)s you control$/.exec(m[2]!)?.[1];
      const n = num(m[4]!);
      if (!kind || !n || m[3] !== `${kind} cards`) return null;
      const parts = [{ kind: 'count', filter: { controller: 'you', subtypes: [kind], other: true } }, { kind: 'cards', zone: 'graveyard', who: 'you', filter: { subtypes: [kind] } }];
      return [{ line: m[1]!.replace(`still a ${kind} land`, 'still a land'), add: (a: AbilityNode) => (a.kind === 'activated' && !a.activateIf ? void Object.assign(a, { activateIf: amountIs({ kind: 'sum', parts }, 'ge', n), text: m[0]! }) : false) }];
    },
  ],
  // Djinn of Infinite Deceits.
  [
    /^(\{.+?: .+\.) You can't activate this ability during combat\.$/,
    (m) => [{ line: m[1]!, add: (a: AbilityNode) => (a.kind === 'activated' && !a.activateIf ? void Object.assign(a, { activateIf: cond('not', { cond: cond('step', { combat: true }) }), text: m[0]! }) : false) }],
  ],
  // Ethereal Forager.
  [
    /^(Whenever .+?), you may return an instant or sorcery card exiled with ~ to its owner's hand\.$/,
    (m) => [
      {
        line: `${m[1]}, you may put a card exiled with ~ into its owner's hand.`,
        add: (a: AbilityNode) => {
          const one = a.kind === 'triggered' ? (a.effects[0]?.effects as EffectNode[] | undefined)?.[0] : undefined;
          return one?.type === 'choose_among' ? void Object.assign(one, { filter: { types: ['Instant', 'Sorcery'] } }) : false;
        },
      },
    ],
  ],
  // Grimdancer.
  [
    /^~ enters with your choice of two different counters on it from among (\w+), (\w+), and (\w+)\.$/,
    (m) => {
      const [x, y, z] = [m[1]!, m[2]!, m[3]!];
      return [rule({ type: 'as_enters', choice: 'counter_kind', options: [`${x} and ${y}`, `${x} and ${z}`, `${y} and ${z}`] }, m[0]!)];
    },
  ],
  // Happily Ever After.
  [
    /^At the beginning of your upkeep, if there are five colors among permanents you control, there are (\w+) or more card types among permanents you control and\/or cards in your graveyard, and your life total is greater than or equal to your starting life total, you win the game\.$/,
    (m) => {
      const types = { kind: 'card_types', filter: { anyOf: [{ zone: 'battlefield', controller: 'you' }, { zone: 'graveyard', owner: 'you' }] } };
      const condition = cond('and', { all: [amountIs({ kind: 'colors_among', filter: { controller: 'you' } }, 'ge', 5), amountIs(types, 'ge', num(m[1]!) ?? 6), cond('life', { op: 'ge', starting: true })] });
      return [{ line: 'At the beginning of your upkeep, you win the game.', add: (a: AbilityNode) => void Object.assign(a, { condition, text: m[0]! }) }];
    },
  ],
  // Kumano Faces Kakkazan.
  [
    /^If a creature dealt damage this turn by a source you controlled would die, exile it instead\.$/,
    (m) => [rule({ type: 'exile_instead', dies: true, filter: { ...CREATURE, damagedBy: { controller: 'you' } } }, m[0]!)],
  ],
  // Ludevic, Necro-Alchemist (as it resolves, not as it triggers).
  [
    /^(At the beginning of each player's end step, that player may draw a card) if a player other than you lost life this turn\.$/,
    (m) => [{ line: `${m[1]}.`, add: (a: AbilityNode) => (a.kind === 'triggered' ? void Object.assign(a, { effects: [when(cond('this_turn', { event: 'opponent_lost_life' }), a.effects)], text: m[0]! }) : false) }],
  ],
  // Patron of the Nezumi.
  [
    /^Whenever a permanent is put into an opponent's graveyard, that player (loses \d+ life)\.$/,
    (m) => [triggered(m[0]!, { type: 'put_into_graveyard', subject: all(like({ owner: 'opponent' })), fromZone: 'battlefield' }, [node('lose_life', { amount: Number(/\d+/.exec(m[1]!)![0]), who: { ref: 'owner_of', of: IT } })])],
  ],
  // Quark, Humble Proprietor.
  [
    /^You can't sacrifice ([A-Z]\w+) tokens\.$/,
    (m) => [rule({ type: 'continuous', affected: all(like({ controller: 'you', token: true, subtypes: [m[1]!] })), rules: ['cant_be_sacrificed'] }, m[0]!)],
  ],
  // Skyclave Shade.
  [
    /^((?:[A-Z]\w+ — )?Whenever .+?, if ~ is in your graveyard) and it's your turn, (.+)$/,
    (m) => [
      {
        line: `${m[1]}, ${m[2]}`,
        add: (a: AbilityNode) => {
          if (a.kind !== 'triggered') return false;
          const yours = cond('your_turn', { value: true });
          return void Object.assign(a, { condition: a.condition ? cond('and', { all: [a.condition, yours] }) : yours, text: m[0]! });
        },
      },
    ],
  ],
  // Tide of War.
  [
    /^Whenever one or more creatures block, (.+)$/,
    (m) => [{ line: `At the beginning of combat on your turn, ${m[1]}`, add: (a: AbilityNode) => (a.kind === 'triggered' ? void Object.assign(a, { trigger: { type: 'blocks', subject: all(CREATURE), batch: true }, text: m[0]! }) : false) }],
  ],
  // Diligent Zookeeper.
  [
    /^Each non-(\w+) creature you control gets \+1\/\+1 for each of its creature types, to a maximum of (\d+)\.$/,
    (m) => {
      const n = { kind: 'stat', stat: 'creature_types', of: { ref: 'affected' }, atMost: Number(m[2]) };
      return [rule({ type: 'continuous', affected: all(like({ ...CREATURE, controller: 'you', notSubtypes: [m[1]!] })), power: n, toughness: n }, m[0]!)];
    },
  ],
  // New Perspectives; Gavi, Nest Warden.
  [
    /^(?:As long as (you have .+?), )?you may pay \{0\} rather than pay cycling costs\.$/i,
    (m, _name, env) => {
      const c = m[1] && env ? parseCondition(m[1], new Binder(env)) : null;
      return m[1] && !c ? null : [rule({ type: 'ability_cost_reduction', byYou: true, keyword: 'cycling', amount: 'free', ...(c ? { condition: c } : {}) }, m[0]!)];
    },
  ],
  [/^You may pay \{0\} rather than pay the cycling cost of the first card you cycle each turn\.$/, (m) => [rule({ type: 'ability_cost_reduction', byYou: true, keyword: 'cycling', amount: 'free', firstEachTurn: true }, m[0]!)]],
  // Shadow Urchin.
  [/^Whenever a creature you control with one or more counters on it dies, (.+)$/, (m) => [`Whenever a creature you control dies, if it had counters on it, ${m[1]}`]],
  // Sugar Coat.
  [/^Enchanted permanent is a colorless (\w+) artifact with (QUOTED_\d+) and loses all other card types and abilities\.$/, (m) => [`Enchanted creature loses all abilities and is a colorless ${m[1]} artifact with ${m[2]}.`]],
  // Nathan Drake, Treasure Hunter.
  [
    /^You may spend mana as though it were mana of any color to cast spells you don't own or to activate abilities of permanents you control but don't own\.$/,
    (m) => {
      const any = (more: object) => rule({ type: 'player_rule', who: 'you', rule: 'spend_any_color', ...more }, m[0]!);
      return [any({ filter: { owner: 'opponent' } }), any({ abilitiesOf: all(like({ controller: 'you', notOwned: true })) })];
    },
  ],
];

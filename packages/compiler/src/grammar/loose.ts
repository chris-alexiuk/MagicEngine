import type { AbilityNode, AmountExpr, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { all, choose, each, filterOf, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { about, amountIs, cond, CREATURE, EACH, IT, LOOKED, MOVED, node, rule, SELF, target, triggered, whoseIs } from './rarer.js';
import { cap, CREATED, effectsOf, move, YOU, type Reader } from './whole.js';

/** The list by how much cards are played, after stray.ts. */
const when = (c: object, effects: EffectNode[], otherwise?: EffectNode[]): EffectNode => node('if', { cond: c, effects, ...(otherwise ? { else: otherwise } : {}) });
const said = (words: string, b: Binder): EffectNode[] | null => effectsOf(cap(/[."]$/.test(words) ? words : `${words}.`), b);
const like = (f: object) => f as unknown as ObjectFilter;
const some = (a: object) => a as unknown as AmountExpr;
const aimed = (b: Binder, spec: object): Ref => {
  b.targets.push(spec as unknown as Binder['targets'][number]);
  return { ref: 'target', index: b.targets.length - 1 };
};
const reflexive = (text: string, effects: EffectNode[], targets?: Binder['targets'], more: object = {}): EffectNode =>
  node('reflexive', { abilities: [triggered(text, { type: 'reflexive' }, effects, targets?.length ? { targets } : {})], ...more });
const apart = (words: string, b: Binder): { effects: EffectNode[]; targets: Binder['targets'] } | null => {
  const c = b.clone();
  c.targets = [];
  const effects = said(words, c);
  return effects?.length ? { effects, targets: c.targets } : null;
};
const stat = (of: Ref, which: string, more: object = {}) => ({ kind: 'stat', stat: which, of, ...more });
const together = (...of: Ref[]) => ({ ref: 'together', of }) as unknown as Ref;
/** "A, then B": both read, with the same targets and names. */
const both = (one: string, two: string, b: Binder): EffectNode[] | null => {
  const first = said(one, b);
  const second = first?.length ? said(two, b) : null;
  return first && second?.length ? [...first, ...second] : null;
};
const KEYWORD = (w: string) => w.trim().replace(/^and /, '').replace(/ /g, '_');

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
      const one = choose({ ref: 'exiled_this_way' } as Ref, { amount: 1, then: [node('grant_play', { what: CREATED, mode: 'play', until: 'end_of_your_next_turn' })] });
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
      const who = aimed(b, { what: 'player', filter: 'opponent', text: 'target opponent' });
      const cards = node('search', { filter: {}, library: who, amount: { kind: 'moved_this_way', how: 'all' }, to: 'hand' });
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
      return [node('for_each', { players: each('opponents'), effects: [choose(all(like(most)), { amount: 1, mark: true })] }), node('destroy', { what: CREATED })];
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
    /^(~ deals \d+ damage to) (another target battle or opponent) and (\d+) damage to (up to one target creature)\.$/i,
    (m, b) => {
      const first = said(`${m[1]} any target`, b);
      const spec = b.targets.at(-1);
      if (!first?.length || !spec) return null;
      Object.assign(spec, { what: 'any', filter: { types: ['Battle'], other: true }, playerFilter: 'opponent', text: m[2] });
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
      return [...kinds.map((k) => when(has(k), [put(k)])), node('add_counters', { what: SELF, counter: '+1/+1', amount: { kind: 'counters_put' } })];
    },
  ],
  // Kellan, Daring Traveler.
  [
    /^(Reveal the top card of your library)\. If it's an? (.+?), put it into your hand\. Otherwise, you may put it into your graveyard\.$/i,
    (m, b) => {
      const filter = filterOf(m[2]!, b);
      if (!filter) return null;
      const { zone: _z, ...is } = filter;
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
  // Oath of Druids.
  [
    /^That player chooses target player who controls more creatures than they do and is their opponent\. The first player may reveal cards from the top of their library until they reveal a creature card\. If the first player does, that player puts that card onto the battlefield and all other cards revealed this way into their graveyard\.$/i,
    (_m, b) => {
      if (!b.player) return null;
      const who = b.player;
      b.targets.push({ what: 'player', filter: 'any', chooser: 'turn_player', controlsMore: { filter: CREATURE, than: 'turn_player' }, text: 'target player who controls more creatures than you and is your opponent' } as unknown as Binder['targets'][number]);
      return [node('may_do', { who, effects: [node('reveal_until', { filter: CREATURE, amount: 1, to: 'battlefield', rest: 'graveyard', who })] })];
    },
  ],
  // Portent Tracker.
  [
    /^Choose target battle\. If an opponent protects it, remove a defense counter from it\. Otherwise, put a defense counter on it\.$/i,
    (_m, b) => {
      const what = aimed(b, { what: 'object', filter: { types: ['Battle'] }, text: 'target battle' });
      const n = (type: string) => node(type, { what, counter: 'defense', amount: 1 });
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
            node('gain_control', { what: CREATED, until: 'game' }),
          ]
        : null;
    },
  ],
  // Rinoa, Angel Wing.
  [
    /^You may return one of them to the battlefield tapped under its owner's control with a (\w+) counter on it\.$/i,
    (m) => [choose({ ref: 'trigger_objects' } as unknown as Ref, { amount: 1, optional: true, then: [move(CREATED, 'battlefield', { tapped: true, counters: { [m[1]!]: 1 } })] })],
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
      return [...first, move(what, 'library', { position: 'shuffle' }), node('shuffle', { who }), ...(m[3] ? [move(SELF, 'exile')] : [])];
    },
  ],
  // Sculpted Sunburst.
  [
    /^Choose a creature you control, then each opponent chooses a creature they control with equal or lesser power\. If you chose a creature this way, exile each creature not chosen by any player this way\.$/i,
    () => {
      const mine = choose(all(like({ ...CREATURE, controller: 'you' })), { amount: 1, mark: true });
      const theirs = like({ ...CREATURE, controlledBy: EACH, power: { op: 'le', n: stat(CREATED, 'power') } });
      const rest = [node('for_each', { players: each('opponents'), effects: [choose(all(theirs), { amount: 1, chooser: EACH, mark: true })] }), move(all(like({ ...CREATURE, notPicked: true })), 'exile')];
      return [mine, when(amountIs(some({ kind: 'count_of', of: CREATED }), 'ge', 1), rest)];
    },
  ],
  // Skyclave Shade.
  [/^You may cast (?:it|~|this card) from your graveyard this turn\.$/i, (_m, b) => (b.it === null || b.it.ref === 'self' || b.it.ref === 'trigger_object' ? [node('grant_play', { what: SELF, mode: 'cast', until: 'eot' })] : null)],
  // Stitcher Geralf.
  [
    /^(Each player mills \w+ cards)\. Exile up to two creature cards put into graveyards this way\. Create an X\/X (.+? creature token), where X is the total power of the cards exiled this way\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const token = said(`Create a 1/1 ${m[2]}`, b)?.[0];
      if (!first?.length || token?.type !== 'create_token') return null;
      const size = stat({ ref: 'exiled_this_way' } as Ref, 'power', { all: true });
      return [...first, choose({ ref: 'milled_this_way' } as Ref, { amount: 2, optional: true, filter: CREATURE, then: [move(CREATED, 'exile')] }), node('create_token', { ...token, size: { power: size, toughness: size } })];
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
      const rest = move(all(like({ zone: 'exile', those: { ref: 'exiled_this_way' }, except: { those: MOVED } })), 'library', { position: 'bottom', order: 'random' });
      return first?.length ? [...first, node('grant_play', { what: MOVED, mode: 'play', until: 'source_present' }), rest] : null;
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
  [/^Each (blocking|blocked) creature is sacrificed by its controller\.$/i, (m) => [node('sacrifice', { what: all(like(m[1]!.toLowerCase() === 'blocking' ? { ...CREATURE, combat: 'blocking' } : { ...CREATURE, blockedState: 'blocked' })) })]],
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
      const who = aimed(b, { what: 'player', filter: 'opponent', text: 'target opponent' });
      const made = said(`Create two ${m[1]} tokens ${m[2]}`, b);
      const lands = (f: object, more: object = {}) => ({ kind: 'count', filter: { types: ['Land'], ...f }, ...more });
      const n = { kind: 'sum', parts: [lands({ controller: 'you' }), lands({ controlledBy: who }, { times: -1 })] };
      return made?.length === 1 && made[0]!.type === 'create_token' ? [when(amountIs(n, 'ge', 1), [node('create_token', { ...made[0]!, amount: n })])] : null;
    },
  ],
  // Wurmquake.
  [
    /^(Create an X\/X .+?), where X is the amount of mana spent to cast this spell\. Then for each opponent with three or more poison counters, you create another one of those tokens\.$/i,
    (m, b) => {
      const made = said(`${m[1]}, where X is the amount of mana spent to cast this spell`, b);
      const more = { kind: 'players', who: 'opponents', cond: cond('poison', { min: 3 }), plus: 1 };
      return made?.length === 1 && made[0]!.type === 'create_token' ? [node('create_token', { ...made[0]!, amount: more })] : null;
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
      return n ? [rule({ type: 'cast_prohibition', who: 'you', during: 'not_yours' }, 'You can cast spells only during your turn.'), rule({ type: 'cast_prohibition', who: 'you', maxPerTurn: n }, `You can cast no more than ${m[1]} spells each turn.`)] : null;
    },
  ],
  // Experimental Frenzy.
  [
    /^You can't play lands or cast spells from your hand\.$/,
    (m) => [rule({ type: 'cast_prohibition', who: 'you', fromZones: ['hand'] }, m[0]!), rule({ type: 'player_rule', who: 'you', rule: 'cant_play_lands', filter: { zone: 'hand' } }, m[0]!)],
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
    (m) => [triggered(m[0]!, { type: 'deals_damage', subject: all(like({ controller: 'you', subtypes: [m[1]!] })), to: 'creature' }, [node('deal_damage', { amount: { kind: 'event' }, to: whoseIs(IT), source: { ref: 'trigger_source' } })])],
  ],
  // Immortal Coil.
  [
    /^If damage would be dealt to you, prevent that damage\. Exile a card from your graveyard for each 1 damage prevented this way\.$/,
    (m) => [rule({ type: 'prevent_damage', damage: { players: 'you' }, then: [choose(all(like({ zone: 'graveyard', owner: 'you' })), { amount: { kind: 'event' }, then: [move(CREATED, 'exile')] })] }, m[0]!)],
  ],
  // Kosei, Penitent Warlord.
  [
    /^As long as ~ is enchanted, equipped, and has a counter on it, ~ has (QUOTED_\d+)\.?$/,
    (m) => [
      {
        line: `As long as ~ is enchanted, ~ has ${m[1]}`,
        add: (a: AbilityNode) => {
          if (a.kind !== 'static' || !a.effect.condition) return false;
          const all_ = [{ enchanted: true }, { equipped: true }, { counter: 'any' }].map((filter) => cond('is', { of: SELF, filter }));
          return void Object.assign(a.effect, { condition: cond('and', { all: all_ }) });
        },
      },
    ],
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
  // Nullstone Gargoyle.
  [/^Whenever the first (\w+) spell of a turn is cast, counter that spell\.$/, (m) => [`Whenever a player casts the first ${m[1]} spell of a turn, counter that spell.`]],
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
  [/^(When ~ dies, create) ~ (the \w+), (a legendary .+)$/, (m, name) => [`${m[1]} ${name.split(/,? the /)[0]} ${m[2]}, ${m[3]}`]],
  // Wolverine, Claws Out.
  [/^You may have ~ assign (?:his|her|their) combat damage as though (?:he|she|they) weren't blocked\.$/, () => ["You may have ~ assign its combat damage as though it weren't blocked."]],
];

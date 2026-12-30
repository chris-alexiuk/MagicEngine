import type { AmountExpr, ConditionNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { parseCount } from './amounts.js';
import { parseCondition } from './conditions.js';
import { parseFilter } from './nouns.js';
import { parseAmount } from './words.js';
import { cap, CREATED, effectsOf, move, YOU, type Reader } from './whole.js';

/**
 * Sentences that go on about what the ones before them did: "Put a stun counter on each of those creatures.", "If they do, you draw three cards.",
 * "Put all artifact cards from among them onto the battlefield." Read after those (`readInParts`), or together with the one they need.
 */
const EACH: Ref = { ref: 'each_player' } as Ref;
const PLAYERS: Ref = { ref: 'players', who: 'each' } as Ref;
const SELF: Ref = { ref: 'self' };
const LOOKED: Ref = { ref: 'looked_at' };
const all = (filter: object): Ref => ({ ref: 'all', filter }) as Ref;
const num = (w: string): number | 'X' | null => {
  const n = w === 'X' ? 'X' : parseAmount(w);
  return n === 'X' || typeof n === 'number' ? n : null;
};
const is = (of: Ref, filter: object): ConditionNode => ({ type: 'is', of, filter }) as ConditionNode;
const amount = (a: object, op: 'ge' | 'le' | 'eq', n: number): ConditionNode => ({ type: 'amount', amount: a, op, n }) as ConditionNode;
const thisWay = (how: string, more: object = {}): AmountExpr => ({ kind: 'moved_this_way', how, ...more }) as AmountExpr;
const when = (cond: ConditionNode, effects: EffectNode[]): EffectNode => ({ type: 'if', cond, effects });
const counters = (what: Ref, counter: string, n: unknown = 1): EffectNode => ({ type: 'add_counters', what, counter, amount: n }) as EffectNode;
const stat = (of: Ref, s: string, more: object = {}): AmountExpr => ({ kind: 'stat', stat: s, of, ...more }) as AmountExpr;
const pick = (from: Ref, x: object, then: EffectNode[]): EffectNode => ({ type: 'choose_among', from, ...x, then }) as EffectNode;
/** What the last target prompt before this chose. */
const lastTarget = (b: Binder): Ref | null => (b.targets.length ? { ref: 'target', index: b.targets.length - 1 } : null);
/** "instant, sorcery, or battle card", "noncreature, nonland cards", "card": what cards are like, whoever's and wherever they are. */
export const cardsLike = (words: string, b: Binder): ObjectFilter | null => {
  if (/^cards?$/.test(words)) return {};
  const pf = parseFilter(`${words} in your graveyard`, b);
  if (!pf) return null;
  const { zone: _z, owner: _o, ...filter } = pf.filter;
  return filter;
};
/** The same for that player, who does it for themselves. */
const byThem = (who: Ref | null | undefined, effects: EffectNode[]): EffectNode[] | null => (who ? [{ type: 'players_do', players: who, effects }] : null);

/** A sentence that stands for the ones after "If you do," while the ones before are read. */
const SOME_LIFE = 987;
/** "[You may do or pay this]. If you do, [several sentences]." — the first read with something simple, which the rest then takes the place of. */
function ifYouDo(first: string, then: string, b: Binder): EffectNode[] | null {
  const effects = effectsOf(`${first}. If you do, you gain ${SOME_LIFE} life.`, b);
  const inner = effects && effectsOf(cap(then), b);
  if (!effects || !inner?.length) return null;
  let put = 0;
  const fill = (x: unknown): unknown =>
    Array.isArray(x)
      ? x.flatMap((e) => ((e as EffectNode | null)?.type === 'gain_life' && (e as { amount?: unknown }).amount === SOME_LIFE ? (put++, inner) : [fill(e)]))
      : x && typeof x === 'object'
        ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, fill(v)]))
        : x;
  const out = fill(effects) as EffectNode[];
  return put === 1 ? out : null;
}

export const FOLLOW_ON: Reader[] = [
  // Najal, Mercurial Spelldancer: "… If you do, when you next cast an instant or sorcery spell this turn, copy it. You may choose new targets …"
  [/^([Yy]ou may [^.]+)\. If you do, (when you next cast [^"]+)$/s, (m, b) => ifYouDo(cap(m[1]!), m[2]!, b)],
  // Howl of the Horde: "If you attacked this turn, when you next cast …, copy that spell an additional time." — a trigger of its own.
  [
    /^(If [^,.]+, when you next cast [^,.]+, copy that spell) an additional time\. (You may choose new targets for the copy\.)$/,
    (m, b) => effectsOf(`${m[1]}. ${m[2]}`, b),
  ],
  // Sea Gate Stormcaller: "copy that spell. If ~ was kicked, copy that spell twice instead."
  [
    /^(When you next cast [^,.]+, )copy that spell\. If (?:~|this creature|this spell) was kicked, copy that spell twice instead\. You may choose new targets for the copies\.$/i,
    (m, b) => {
      const [once, twice] = ['copy that spell. You may choose new targets for the copy.', 'copy that spell twice. You may choose new targets for the copies.'].map((w) => effectsOf(cap(`${m[1]}${w}`), b.clone()));
      return once && twice ? [{ ...when({ type: 'kicked' } as ConditionNode, twice), else: once } as EffectNode] : null;
    },
  ],
  // Toph, Hardheaded Teacher: "If that spell is a Lesson, put an additional +1/+1 counter on that land."
  [
    /^If that spell is an? ([A-Z]\w+), put an additional (\S+) counter on that (?:land|creature)\.$/,
    (m, b) => {
      const what = lastTarget(b);
      return what && [when(is({ ref: 'trigger_object' }, { subtypes: [m[1]] }), [counters(what, m[2]!)])];
    },
  ],
  // Fandaniel, Telophoroi Ascian: "each opponent may sacrifice a nontoken creature of their choice. Each opponent who doesn't loses 2 life for each
  // instant and sorcery card in your graveyard."; The Death of Gwen Stacy: "Each player may discard a card. Each player who doesn't loses 3 life."
  [
    /^Each (opponent|player) may ([^.]+)\. Each \1 who doesn't ([^.]+)\.$/,
    (m, b) => {
      const does = m[2]!.replace(/ of their choice\b/g, '').replace(/\btheir\b/g, 'your').replace(/\bthey control\b/g, 'you control');
      if (/\b(?:they|them|their)\b/.test(does)) return null;
      const [c, d] = [b.clone(), b.clone()];
      d.player = EACH;
      d.named = { ...d.named, 'that player': EACH };
      const effects = effectsOf(`${cap(does)}.`, c);
      const declined = effectsOf(`That player ${m[3]}.`, d);
      if (!effects?.length || !declined?.length || c.targets.length !== b.targets.length || d.targets.length !== b.targets.length) return null;
      return [{ type: 'opponents_may', effects, declined, ...(m[1] === 'player' ? { everyone: true } : {}) }];
    },
  ],
  // Tezzeret, Master of the Bridge: "Exile the top ten cards of your library. Put all artifact cards from among them onto the battlefield."; Deep Space
  // 9: "Put all permanent cards exiled this way onto the battlefield."
  [
    /^(Exile the top \w+ cards of your library)\. Put all (\w+) cards (?:from among them|exiled this way) onto the battlefield\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const filter = cardsLike(`${m[2]} cards`, b);
      return first?.length === 1 && filter ? [...first, pick(CREATED, { filter, amount: 999 }, [move(CREATED, 'battlefield', { under: 'you' })])] : null;
    },
  ],
  // Elspeth Conquers Death: "… to the battlefield. Put a +1/+1 counter or a loyalty counter on it."; Vivien, Monsters' Advocate: "Create a 3/3 green Beast
  // creature token. Put your choice of a reach counter, a vigilance counter, or a trample counter on it." — as with one of them, whichever is chosen.
  [
    /^(.+\.) Put (?:your choice of )?(an? \S+ counter(?:,? or an? \S+ counter|, an? \S+ counter)+) on it\.$/s,
    (m, b) => {
      const kinds = m[2]!.split(/,? or |, /);
      const reads = kinds.map((k) => {
        const c = b.clone();
        const effects = effectsOf(`${m[1]} Put ${k} on it.`, c);
        return effects && effects.length > 1 ? { effects, c } : null;
      });
      const first = reads[0];
      if (!first || reads.some((r) => !r || r.effects.length !== first.effects.length || JSON.stringify([r.effects.slice(0, -1), r.c.targets]) !== JSON.stringify([first.effects.slice(0, -1), first.c.targets]))) return null;
      b.targets = first.c.targets;
      return [...first.effects.slice(0, -1), { type: 'choose_one', labels: kinds.map(cap), options: reads.map((r) => r!.effects.slice(-1)) }];
    },
  ],
  // Haunting Voyage: "Return up to two creature cards of that type from your graveyard to the battlefield."
  [
    /^Return up to (\w+) creature cards of that type from your graveyard to the battlefield\.$/,
    (m) => {
      const n = num(m[1]!);
      return n ? [{ type: 'return_chosen', filter: { types: ['Creature'], chosenType: true }, amount: n, to: 'battlefield', optional: true }] : null;
    },
  ],
  // Skullwinder: "That player returns a card from their graveyard to their hand."
  [
    /^That player returns an? (.*?card) from their graveyard to (their hand|the battlefield)\.$/,
    (m, b) => {
      const filter = cardsLike(m[1]!, b);
      return filter && byThem(b.player, [{ type: 'return_chosen', filter, amount: 1, to: m[2] === 'their hand' ? 'hand' : 'battlefield' }]);
    },
  ],
  // Divine Gambit: "That player may put a permanent card from their hand onto the battlefield."
  [
    /^(?:That player|Its controller) may put an? (\w+ card) from their hand onto the battlefield\.$/,
    (m, b) => {
      const filter = cardsLike(m[1]!, b);
      const who = b.player ?? b.named['that player'] ?? (b.it?.ref === 'target' ? ({ ref: 'controller_of', of: b.it } as Ref) : null);
      return filter && byThem(who, [{ type: 'may', effects: [{ type: 'choose_from_hand', who: YOU, filter, amount: 1, then: 'battlefield' }] }]);
    },
  ],
  // Amalia Benavides Aguirre: "Then destroy all other creatures if its power is exactly 20."
  [
    /^(?:Then d|D)estroy all other creatures if its power is exactly (\d+)\.$/,
    (m) => [when(amount(stat(SELF, 'power'), 'eq', Number(m[1])), [{ type: 'destroy', what: all({ types: ['Creature'], other: true }) }])],
  ],
  // Arwen, Mortal Queen: "Put a +1/+1 counter and a lifelink counter on that creature and a +1/+1 counter and a lifelink counter on Arwen."
  [
    /^Put an? (\S+) counter and an? (\S+) counter on that creature and an? \1 counter and an? \2 counter on ~\.$/,
    (m, b) => {
      const what = lastTarget(b);
      return what && [what, SELF].flatMap((x) => [counters(x, m[1]!), counters(x, m[2]!)]);
    },
  ],
  // Oriq Loremage: "Search your library for a card, put it into your graveyard, then shuffle. If it's an instant or sorcery card, …"
  [
    /^(Search your library for an? card, put it into your graveyard, then shuffle)\. If it's an? (.+? card), put an? (\S+) counter on ~\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const filter = cardsLike(m[2]!, b);
      return first && filter?.types ? [...first, when(amount(thisWay('graveyard', { types: filter.types }), 'ge', 1), [counters(SELF, m[3]!)])] : null;
    },
  ],
  // Green Slime: "If a permanent's ability is countered this way, destroy that permanent."
  [/^If a permanent's ability is countered this way, destroy that permanent\.$/, () => [{ type: 'destroy', what: { ref: 'countered_source' } as Ref }]],
  // Rules of Acquisition, Stiltzkin, Kain: "Target opponent gains control of another target permanent you control. If they do, you draw a card."; Yes Man:
  // "When they do, …" (CR 603.12).
  [
    /^((?:Target opponent|That player) gains control of [^.]+)\. (If|When) they do, (.+)$/s,
    (m, b) => {
      const c = b.clone();
      const first = effectsOf(`${m[1]}.`, c);
      const given = first?.at(-1);
      if (given?.type !== 'gain_control' || !given.what) return null;
      const what = given.what as Ref;
      c.it = null;
      const before = c.targets.length;
      const then = effectsOf(cap(m[3]!), c);
      if (!then?.length || c.targets.length !== before) return null;
      b.adopt(c);
      const does: EffectNode[] = m[2] === 'If' ? then : [{ type: 'reflexive', abilities: [{ kind: 'triggered', text: cap(m[3]!), trigger: { type: 'reflexive' }, effects: then }] } as unknown as EffectNode];
      return [...first!, when(is(what, { controller: 'opponent' }), does)];
    },
  ],
  // Cosmic Rebirth, N'Yami-Class Mother Ship: "If you don't put it onto the battlefield, put it into your hand."; Lantern of Revealing, Bucolic Ranch: "…
  // you may put it on the bottom of your library."
  [
    /^If you don't put (?:it|the card) (?:onto the battlefield|into your hand), (put it into your hand|you may put it on the bottom of your library)\.$/,
    (m, b) => {
      const target = b.it?.ref === 'target' ? b.it : null;
      const what = target ?? LOOKED;
      const does = m[1]!.startsWith('put') ? [move(what, 'hand')] : [{ type: 'may', effects: [move(what, 'library', { position: 'bottom' })] }];
      return [when(is(what, { zone: target ? 'graveyard' : 'library' }), does)];
    },
  ],
  // Assemble the Entmoot: "Create three tapped X/X green Treefolk creature tokens, …. Put a reach counter on each of them."
  [
    /^(Create .+? tokens\b[^.]*)\. Put an? (\S+) counter on each of them\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      return first?.at(-1)?.type === 'create_token' ? [...first, counters(CREATED, m[2]!)] : null;
    },
  ],
  // Elixir: "You gain life equal to the number of cards shuffled into your library this way."
  [/^You gain life equal to the number of cards shuffled into your library this way\.$/, () => [{ type: 'gain_life', amount: thisWay('library'), who: YOU }]],
  // Modify Memory: "If you control neither creature, draw three cards."
  [
    /^If you control neither creature, (.+)$/,
    (m, b) => {
      const both = [0, 1].map((index): Ref => ({ ref: 'target', index }));
      const [one] = b.targets;
      const effects = effectsOf(cap(m[1]!), b);
      if (!effects?.length || !(one?.count === 2 || b.targets.length === 2)) return null;
      const mine = one?.count === 2 ? [both[0]!] : both;
      return [when(amount({ kind: 'sum', parts: mine.map((of) => ({ kind: 'count_of', of, filter: { controller: 'you' } })) }, 'le', 0), effects)];
    },
  ],
  // Worldfire: "Exile all cards from all hands and graveyards."
  [/^Exile all cards from all hands and graveyards\.$/, () => [move(all({ zone: 'hand' }), 'exile'), move(all({ zone: 'graveyard' }), 'exile')]],
  // Summoner's Sending: "Put a +1/+1 counter on it if the exiled card's mana value is 4 or greater."
  [
    /^Put an? (\S+) counter on it if the exiled card's mana value is (\d+) or greater\.$/,
    (m, b) => {
      const card = lastTarget(b);
      return card && [when(amount(stat(card, 'mana_value'), 'ge', Number(m[2])), [counters(CREATED, m[1]!)])];
    },
  ],
  // Hapatra, the Desert Frost: "Put a stun counter on each of those creatures."; Omega, Heartless Evolution: "Put X stun counters on each of those
  // permanents and you gain X life, where X is the number of nonbasic lands you control."
  [
    /^Put (?:an? (\S+) counter|X (\S+) counters) on each of those (?:creatures|permanents)(?:( and you gain X life), where X is ([^.]+))?\.$/,
    (m, b) => {
      const what = lastTarget(b);
      if (!what) return null;
      if (m[1]) return m[3] ? null : [counters(what, m[1])];
      const n = m[4] ? parseCount(m[4], b) : null;
      return n && [counters(what, m[2]!, n), { type: 'gain_life', amount: n, who: YOU }];
    },
  ],
  // Yorvo, Lord of Garenbrig: "Then if that creature's power is greater than Yorvo's power, put another +1/+1 counter on Yorvo."
  [
    /^Then if that creature's power is greater than ~'s power, put another (\S+) counter on ~\.$/,
    (m) => [when(amount({ kind: 'sum', parts: [stat({ ref: 'trigger_object' }, 'power'), stat(SELF, 'power', { times: -1 })] }, 'ge', 1), [counters(SELF, m[1]!)])],
  ],
  // Conformer Shuriken: "If that creature has greater power than this creature, put a number of +1/+1 counters on this creature equal to the difference."
  [
    /^If that creature has greater power than ~, put a number of (\S+) counters on ~ equal to the difference\.$/,
    (m, b) => {
      const it = lastTarget(b);
      const more = it && ({ kind: 'sum', parts: [stat(it, 'power'), stat(SELF, 'power', { times: -1 })] } as AmountExpr);
      return more && [when(amount(more, 'ge', 1), [counters(SELF, m[1]!, more)])];
    },
  ],
  // Glowspore Shaman, Sequestered Stash, Halo-Charged Skaab: "Then you may put an artifact card from your graveyard on top of your library."
  [
    /^(?:Then y|Y)ou may put an? (.+? card) from your graveyard on top of your library\.$/,
    (m, b) => {
      const filter = cardsLike(m[1]!, b);
      return filter && [pick(all({ zone: 'graveyard', owner: 'you', ...filter }), { amount: 1, optional: true }, [move(CREATED, 'library', { position: 'top' })])];
    },
  ],
  // Stream of Thought: "You shuffle up to four cards from your graveyard into your library."
  [
    /^You shuffle up to (\w+) cards from your graveyard into your library\.$/,
    (m) => {
      const n = num(m[1]!);
      return n ? [pick(all({ zone: 'graveyard', owner: 'you' }), { amount: n, optional: true }, [move(CREATED, 'library', { position: 'shuffle' })])] : null;
    },
  ],
  // Grasping Tentacles: "You may put an artifact card from that player's graveyard onto the battlefield under your control."; Liliana, the Necromancer: "Put
  // up to two creature cards from graveyards onto the battlefield under your control."
  [
    /^(?:(?:You may p|P)ut an? (\w+ card) from (?:that player's|their) graveyard|Put up to (\w+) (\w+ cards) from graveyards) onto the battlefield( tapped)? under your control\.$/,
    (m, b) => {
      const filter = cardsLike(m[1] ?? m[3]!, b);
      const n = m[2] ? num(m[2]) : 1;
      if (!filter || !n || (m[1] && !b.player)) return null;
      if (n === 1) b.it = { ref: 'moved_onto' };
      return [pick(all({ zone: 'graveyard', ...filter, ...(m[1] ? { ownedBy: b.player } : {}) }), { amount: n, ...(m[1] && /^Put/.test(m[0]!) ? {} : { optional: true }) }, [move(CREATED, 'battlefield', { under: 'you', ...(m[4] ? { tapped: true } : {}) })])];
    },
  ],
  // Reap the Past: "Return X cards at random from your graveyard to your hand."
  [/^Return X cards at random from your graveyard to your hand\.$/, () => [{ type: 'return_chosen', filter: {}, amount: 'X', to: 'hand', random: true }]],
  // Recall: "Discard X cards, then return a card from your graveyard to your hand for each card discarded this way."
  [
    /^Discard X cards, then return a card from your graveyard to your hand for each card discarded this way\.$/,
    () => [{ type: 'discard', amount: 'X', who: YOU }, { type: 'return_chosen', filter: {}, amount: { kind: 'discarded_this_way' }, to: 'hand' }],
  ],
  // Ill-Gotten Gains: "Each player discards their hand, then returns up to three cards from their graveyard to their hand."
  [
    /^Each player discards their hand, then returns up to (\w+) cards from their graveyard to their hand\.$/,
    (m, b) => {
      const n = num(m[1]!);
      const first = effectsOf('Each player discards their hand.', b);
      return first && n ? [...first, { type: 'players_do', players: PLAYERS, effects: [{ type: 'return_chosen', filter: {}, amount: n, to: 'hand', optional: true }] }] : null;
    },
  ],
  // Diminishing Returns: "Then each player draws up to seven cards."
  [
    /^(?:Then e|E)ach player draws up to (\w+) cards\.$/,
    (m) => {
      const n = num(m[1]!);
      return n ? [{ type: 'players_do', players: PLAYERS, effects: [{ type: 'draw', amount: n, who: YOU, upTo: true }] }] : null;
    },
  ],
  // Sway of the Stars: "Each player shuffles their hand, graveyard, and all permanents they own into their library, then draws seven cards."
  [
    /^Each player shuffles their hand, graveyard, and all permanents they own into their library, then draws (\w+) cards\.$/,
    (m) => {
      const n = num(m[1]!);
      return n ? [move(all({}), 'library', { position: 'shuffle' }), move(all({ zone: 'hand' }), 'library', { position: 'shuffle' }), move(all({ zone: 'graveyard' }), 'library', { position: 'shuffle' }), { type: 'draw', amount: n, who: PLAYERS }] : null;
    },
  ],
  // Paradigm Shift: "Then shuffle your graveyard into your library."
  [/^Then shuffle your graveyard into your library\.$/, () => [move(all({ zone: 'graveyard', owner: 'you' }), 'library', { position: 'shuffle' })]],
  // Kaima, the Fractured Calm: "Put a +1/+1 counter on Kaima for each creature goaded this way."
  [
    /^(Goad each (creature [^.]+))\. Put an? (\S+) counter on ~ for each creature goaded this way\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const what = first?.length === 1 && first[0]!.type === 'goad' ? (first[0]!.what as { ref?: string; filter?: ObjectFilter }) : null;
      return what?.ref === 'all' ? [counters(SELF, m[3]!, { kind: 'count', filter: what.filter }), ...first!] : null;
    },
  ],
  // Driftgloom Coyote: "If that creature had power 2 or less, put a +1/+1 counter on ~." — as it last was (CR 608.2h).
  [
    /^If that creature had power (\d+) or (less|greater), (.+)$/,
    (m, b) => {
      const what = lastTarget(b);
      const effects = what && effectsOf(cap(m[3]!), b);
      return effects?.length ? [when(amount(stat(what!, 'power'), m[2] === 'less' ? 'le' : 'ge', Number(m[1])), effects)] : null;
    },
  ],
  // Skull Raid: "If fewer than two cards were discarded this way, you draw cards equal to the difference."
  [
    /^If fewer than (\w+) cards were discarded this way, you draw cards equal to the difference\.$/,
    (m) => {
      const n = num(m[1]!);
      return typeof n === 'number' ? [{ type: 'draw', amount: { kind: 'discarded_this_way', times: -1, plus: n } as AmountExpr, who: YOU }] : null;
    },
  ],
  // Skullknocker Ogre: "that player discards a card at random. If the player does, they draw a card."
  [/^If the player does, they draw a card\.$/, (_m, b) => (b.player ? [when(amount({ kind: 'discarded_this_way' }, 'ge', 1), [{ type: 'draw', amount: 1, who: b.player }])] : null)],
  // Thought Distortion: "Exile all noncreature, nonland cards from that player's hand and graveyard."
  [
    /^Exile all (.+? cards) from that player's hand and graveyard\.$/,
    (m, b) => {
      const filter = cardsLike(m[1]!, b);
      return filter && b.player ? ['hand', 'graveyard'].map((zone) => move(all({ ...filter, zone, ownedBy: b.player }), 'exile')) : null;
    },
  ],
  // Blow Your House Down: "Destroy any of them that are Walls."
  [
    /^Destroy any of them that are ([A-Z]\w+)s\.$/,
    (m, b) => {
      const what = lastTarget(b);
      const it: Ref = { ref: 'affected' };
      return what && [{ type: 'for_each', objects: what, effects: [when(is(it, { subtypes: [m[1]] }), [{ type: 'destroy', what: it }])] }];
    },
  ],
  // Thought Gorger: "put a +1/+1 counter on it for each card in your hand. If you do, discard your hand."
  [
    /^(Put an? \S+ counter on (?:it|~) for each card in your hand)\. If you do, discard your hand\.$/,
    (m, b) => {
      const effects = effectsOf(`${m[1]}. Discard your hand.`, b);
      return effects?.length === 2 ? effects : null;
    },
  ],
  // Baleful Stare, Withering Gaze: "You draw a card for each Mountain and red card in it."
  [
    /^You draw a card for each (Plains|Island|Swamp|Mountain|Forest) and (white|blue|black|red|green) card in it\.$/,
    (m, b) => {
      const color = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[m[2]!];
      return b.player ? [{ type: 'draw', amount: { kind: 'cards', zone: 'hand', who: 'you', player: b.player, filter: { anyOf: [{ subtypes: [m[1]] }, { colors: [color] }] } } as unknown as AmountExpr, who: YOU }] : null;
    },
  ],
  // Wasp, Shrinking Savior: "Then draw a card for each creature with power less than 0 on the battlefield."
  [/^Then draw a card for each creature with power less than 0 on the battlefield\.$/, () => [{ type: 'draw', amount: { kind: 'count', filter: { types: ['Creature'], power: { op: 'le', n: -1 } } } as unknown as AmountExpr, who: YOU }]],
  // Lost in the Woods: "Then put the revealed card on the bottom of your library."
  [/^Then put the revealed card on the bottom of your library\.$/, () => [move(LOOKED, 'library', { position: 'bottom' })]],
  // Bag of Devouring: "Return up to X cards from among cards exiled with this artifact to their owners' hands, where X is the result."
  [
    /^Return up to X cards from among cards exiled with ~ to their owners' hands, where X is the result\.$/,
    () => [pick({ ref: 'exiled_with' } as Ref, { amount: { kind: 'die_result' }, optional: true }, [move(CREATED, 'hand')])],
  ],
  // Bounding Felidar: "You gain 1 life for each of those creatures."
  [
    /^(Put an? \S+ counter on each other (creature you control))\. You gain (\d+) life for each of those creatures\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      return first && [...first, { type: 'gain_life', amount: { kind: 'count', filter: { types: ['Creature'], controller: 'you', other: true }, times: Number(m[3]) } as AmountExpr, who: YOU }];
    },
  ],
  // Quest for Ula's Temple: "you may look at the top card of your library. If it's a creature card, you may reveal it and put a quest counter on ~."
  [
    /^You may look at the top card of your library\. If it's an? (\w+ card), you may reveal it and put an? (\S+) counter on ~\.$/,
    (m, b) => {
      const filter = cardsLike(m[1]!, b);
      return filter && [{ type: 'may', effects: [{ type: 'look_at_top', amount: 1, who: YOU, quiet: true }, when(is(LOOKED, filter), [{ type: 'may', effects: [{ type: 'look_at_top', amount: 1, who: YOU, reveal: true }, counters(SELF, m[2]!)] }])] }];
    },
  ],
  // Struggle for Project Purity's kin, Nuclear Fallout: "Each player gets X rad counters."
  [/^Each (player|opponent) gets X (\S+) counters\.$/, (m) => [{ type: 'get_counters', who: m[1] === 'player' ? PLAYERS : ({ ref: 'players', who: 'opponents' } as Ref), counter: m[2]!, amount: 'X' }]],
  // Andúril, Flame of the West: "create two tapped 1/1 white Spirit creature tokens with flying. If that creature is legendary, instead create two of those
  // tokens that are tapped and attacking."
  [
    /^Create (\w+) tapped ([^.]+? tokens(?: with [^.]+)?)\. If ([^.]+?), instead create \1 of those tokens that are tapped and attacking\.$/,
    (m, b) => {
      const cond = parseCondition(m[3]!, b);
      const [usual, other] = [effectsOf(`Create ${m[1]} tapped ${m[2]}.`, b), effectsOf(`Create ${m[1]} ${m[2]} that are tapped and attacking.`, b)];
      return cond && usual?.length && other?.length ? [{ type: 'if', cond, effects: other, else: usual }] : null;
    },
  ],
  // Tectonic Giant: "Exile the top two cards of your library. Choose one of them. Until the end of your next turn, you may play that card."
  [
    /^(Exile the top \w+ cards of your library)\. Choose one of them\. Until the end of your next turn, you may play that card\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      return first?.length === 1 ? [...first, pick(CREATED, { amount: 1 }, [{ type: 'grant_play', what: CREATED, mode: 'play', until: 'next_turn' }])] : null;
    },
  ],
];

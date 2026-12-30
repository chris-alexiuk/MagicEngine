import type { AbilityNode, AmountExpr, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { all, choose, each, filterOf, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { about, amountIs, cond, CREATURE, EACH, IT, node, rule, SELF, target, triggered, whoseIs } from './rarer.js';
import { cap, CREATED, effectsOf, move, type Reader } from './whole.js';

/** The list by how much cards are played, after lesser.ts. */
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
/** "Permanent card". */
const PERMANENTS = () => ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'];
/** The keywords Super-Adaptoid lists, each as the counter of that name. */
const keyword = (w: string) => w.trim().replace(/^and /, '').replace(/ /g, '_');

export const STRAY: Reader[] = [
  // Ashling the Pilgrim.
  [
    /^(Put a \+1\/\+1 counter on ~)\. If this is the (second|third) time this ability has resolved this turn, remove all \+1\/\+1 counters from ~, and it deals that much damage to each creature and each player\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const hurt = (to: Ref) => node('deal_damage', { amount: { kind: 'counters_removed' }, to });
      const burst = [node('remove_counters', { what: SELF, counter: '+1/+1', amount: 'all' }), hurt({ ref: 'together', of: [all(CREATURE), each('each')] } as unknown as Ref)];
      return first?.length ? [...first, when(cond('ability_resolutions', { n: m[2] === 'second' ? 2 : 3 }), burst)] : null;
    },
  ],
  // Back for More.
  [
    /^(Return target creature card from your graveyard to the battlefield)\. (When you do, it fights (up to one target creature you don't control))\.$/i,
    (m, b) => {
      const back = said(m[1]!, b);
      const c = b.clone();
      c.targets = [];
      const other = target(m[3]!, c);
      const fight = other && node('fight', { a: { ref: 'moved_onto' }, b: other });
      const came = amountIs(some({ kind: 'count_of', of: { ref: 'moved_onto' } }), 'ge', 1);
      return back?.length && fight ? [...back, when(came, [reflexive(`${m[2]}.`, [fight], c.targets)])] : null;
    },
  ],
  // Band Together.
  [
    /^Up to two target creatures you control each deal damage equal to their power to another target creature\.$/i,
    (_m, b) => {
      const from = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'you' }, count: 2, upTo: true, text: 'up to two target creatures you control' });
      const to = aimed(b, { what: 'object', filter: CREATURE, text: 'another target creature' });
      return [node('each_deals', { from, stat: 'power', to })];
    },
  ],
  // Bounty of the Luxa.
  [
    /^Remove all (\w+) counters from ~\. If no counters were removed this way, (put a \1 counter on ~ and draw a card)\. Otherwise, (add (?:\{\w\})+)\.$/i,
    (m, b) => {
      const [none, some_] = [said(m[2]!, b), said(m[3]!, b)];
      const has = cond('counters', { of: SELF, counter: m[1]!, min: 1 });
      return none?.length && some_?.length ? [when(has, [node('remove_counters', { what: SELF, counter: m[1]!, amount: 'all' }), ...some_], none)] : null;
    },
  ],
  // Brood Birthing.
  [
    /^If you control an? ([A-Z][\w ]+?), (create )(\w+) (.+? tokens\. They have QUOTED_\d+)\. Otherwise, create one of those tokens\.$/i,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      const many = said(`${m[2]}${m[3]} ${m[4]}`, b);
      return filter && many?.length === 1 && many[0]!.type === 'create_token' ? [when(cond('count', { who: 'you', filter, min: 1 }), many, [node('create_token', { ...many[0]!, amount: 1 })])] : null;
    },
  ],
  // Captivating Glance (CR 701.30d).
  [
    /^(Clash with an opponent\. If you win, gain control of enchanted creature)\. Otherwise, that player gains control of enchanted creature\.$/i,
    (m, b) => {
      const won = said(m[1]!, b);
      const then = won?.at(-1);
      const theirs = node('gain_control', { what: { ref: 'attached' }, to: { ref: 'chosen_opponent' } });
      return won && then?.type === 'if' ? [...won.slice(0, -1), node('if', { ...then, else: [theirs] })] : null;
    },
  ],
  // "… Whenever a nontoken creature you control dies this turn, create a 1/1 black Rat creature token with "This token can't block.""
  [
    /^(.+\. Whenever [^.]+ this turn), ([^.]*QUOTED_\d+[^.]*)\.$/i,
    (m, b) => {
      const out = said(`${m[1]}, draw a card.`, b);
      const later = out?.at(-1);
      const at = later?.type === 'turn_trigger' ? (later.ability as AbilityNode) : null;
      const c = b.clone();
      c.targets = [];
      c.it = IT;
      const then = at?.kind === 'triggered' ? said(m[2]!, c) : null;
      if (!then?.length || c.targets.length) return null;
      Object.assign(at!, { effects: then, text: (at as { text: string }).text.replace(/draw a card\.$/, `${m[2]}.`) });
      return out;
    },
  ],
  // Cerebral Vortex.
  [
    /^(Target player draws \w+ cards), then ~ deals damage to that player equal to the number of cards they've drawn this turn\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const who: Ref = { ref: 'target', index: b.targets.length - 1 };
      return first?.length ? [...first, node('deal_damage', { amount: { kind: 'drawn_this_turn', player: who }, to: who })] : null;
    },
  ],
  // Cheering Crowd.
  [
    /^That player may put a \+1\/\+1 counter on ~\. If they do, they add (\{\w\}) for each counter on it\.$/i,
    (m, b) => {
      const who = b.player ?? { ref: 'turn_player' };
      const mana = node('players_do', { players: who, effects: [node('add_mana', { options: [[m[1]!.slice(1, -1)]], times: { kind: 'counters', of: SELF } })] });
      return [node('may_do', { who, effects: [node('add_counters', { what: SELF, counter: '+1/+1', amount: 1 })], then: [mana] })];
    },
  ],
  // Decree of Annihilation.
  [
    /^Exile all artifacts, creatures, and lands from the battlefield, all cards from all graveyards, and all cards from all hands\.$/i,
    () => {
      const of = [all({ types: ['Artifact', 'Creature', 'Land'] } as unknown as ObjectFilter), all({ zone: 'graveyard' }), all({ zone: 'hand' } as unknown as ObjectFilter)];
      return [move({ ref: 'together', of } as unknown as Ref, 'exile')];
    },
  ],
  // "… exile up to one target artifact you control and up to one target creature you control. Then return them to the battlefield under their owners' control."
  [
    /^Exile (up to one target artifact you control) and (up to one target creature you control)\. Then return them to the battlefield under their owners' control\.$/i,
    (m, b) => {
      const [one, two] = [target(m[1]!, b), target(m[2]!, b)];
      return one && two ? [move({ ref: 'together', of: [one, two] } as unknown as Ref, 'exile'), move({ ref: 'moved_onto' }, 'battlefield')] : null;
    },
  ],
  // Ent's Fury.
  [
    /^Put a \+1\/\+1 counter on (target creature you control) if its power is (\d+) or greater\. Then that creature (gets .+? until end of turn) and fights (target creature you don't control)\.$/i,
    (m, b) => {
      const mine = target(m[1]!, b);
      const more = mine && about(mine, `It ${m[3]}.`, b);
      const theirs = more && target(m[4]!, b);
      const big = cond('is', { of: mine, filter: { power: { op: 'ge', n: Number(m[2]) } } });
      return mine && more && theirs ? [when(big, [node('add_counters', { what: mine, counter: '+1/+1', amount: 1 })]), ...more, node('fight', { a: mine, b: theirs })] : null;
    },
  ],
  // Heaven Sent (nobody has lost yet: CR 704.3).
  [
    /^(~ deals 1 damage to each opponent)\. Then if an opponent has 0 or less life, (draw \w+ cards)\. Otherwise, exile ~ and you may cast it this turn\.$/i,
    (m, b) => {
      const [first, then] = [said(m[1]!, b), said(m[2]!, b)];
      const down = cond('life', { who: 'any_opponent', op: 'le', n: 0 });
      return first?.length && then?.length ? [...first, when(down, then, [move(SELF, 'exile'), node('grant_play', { what: { ref: 'moved_onto' }, mode: 'cast', until: 'eot' })])] : null;
    },
  ],
  // Hellcarver Demon.
  [
    /^(Sacrifice all other permanents you control) and (discard your hand)\. (Exile the top \w+ cards of your library\. You may cast any number of spells from among cards exiled this way without paying their mana costs)\.$/i,
    (m, b) => {
      const out: EffectNode[] = [];
      for (const w of [m[1]!, m[2]!, m[3]!.replace('from among cards exiled this way', 'from among them')]) {
        const l = said(w, b);
        if (!l?.length) return null;
        out.push(...l);
      }
      return out;
    },
  ],
  // Herald of the Forgotten (CR 702.29).
  [
    /^Return any number of target permanent cards with cycling abilities from your graveyard to the battlefield\.$/i,
    (_m, b) => {
      const filter = { zone: 'graveyard', owner: 'you', types: PERMANENTS(), keywords: ['cycling', 'typecycling'] };
      return [move(aimed(b, { what: 'object', filter, count: 100, upTo: true, text: 'any number of target permanent cards with cycling abilities from your graveyard' }), 'battlefield')];
    },
  ],
  // "For as long as ~ remains tapped, another target permanent loses all abilities and can't attack or block."
  [
    /^For as long as ~ remains tapped, (another target \w+) loses all abilities and can't attack or block\.$/i,
    (m, b) => {
      const what = target(m[1]!, b);
      return what && [node('modify', { what, loseAbilities: true, rules: ['cant_attack', 'cant_block'], until: 'source_tapped' })];
    },
  ],
  // Invincible Hymn (CR 119.5).
  [
    /^Count the number of cards in your library\. Your life total becomes that number\.$/i,
    () => [node('set_life', { who: { ref: 'you' }, amount: { kind: 'cards', zone: 'library', who: 'you' } })],
  ],
  // "… When that permanent enters, return up to one target permanent card with equal or lesser mana value from your graveyard to the battlefield."
  [
    /^(Return target permanent card in an opponent's graveyard to the battlefield under their control)\. (When that permanent enters, return (up to one target permanent card) with equal or lesser mana value (from your graveyard) to the battlefield)\.$/i,
    (m, b) => {
      const what = aimed(b, { what: 'object', filter: { zone: 'graveyard', owner: 'opponent', types: PERMANENTS() }, text: "target permanent card in an opponent's graveyard" });
      const c = b.clone();
      c.targets = [];
      const mine = target(`${m[3]} ${m[4]}`, c);
      if (!mine) return null;
      Object.assign((c.targets[0]!.filter ??= {}), { manaValue: { op: 'le', n: { kind: 'stat', stat: 'mana_value', of: { ref: 'moved_onto' } } } });
      const came = amountIs(some({ kind: 'count_of', of: { ref: 'moved_onto' } }), 'ge', 1);
      return [move(what, 'battlefield'), when(came, [reflexive(`${m[2]}.`, [move(mine, 'battlefield')], c.targets)])];
    },
  ],
  // Kang Dynasty.
  [
    /^For each opponent, tap up to one target creature that player controls\. Goad those creatures\. Until your next turn, (whenever any of those creatures deals combat damage to a player, (.+))$/i,
    (m, b) => {
      const what = aimed(b, { what: 'object', filter: CREATURE, upTo: true, perPlayer: 'opponents', text: 'up to one target creature that player controls' });
      const then = apart(m[2]!, b);
      if (!then || then.targets.length) return null;
      const later = triggered(cap(m[1]!), { type: 'deals_combat_damage', subject: all(like({ those: what })), to: 'player' }, then.effects);
      return [node('tap', { what }), node('goad', { what }), node('turn_trigger', { until: 'your_next_turn', ability: later })];
    },
  ],
  // Kinzu of the Bleak Coven and its like.
  [
    /^You may pay (\d+) life and exile it\. If you do, (create a token that's a copy of that creature, except .+)$/i,
    (m, b) => {
      const it = b.it;
      const then = it && about(it, m[2]!, b);
      const cost = [node('lose_life', { amount: Number(m[1]), paid: true, who: { ref: 'you' } }), it && move(it, 'exile')];
      return it && then?.length ? [node('may_do', { effects: cost, then })] : null;
    },
  ],
  // Augusta, Dean of Order.
  [
    /^(Untap each creature you control), then tap any number of creatures you control\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      return first?.length ? [...first, node('tap_choice', { filter: { ...CREATURE, controller: 'you' } })] : null;
    },
  ],
  // Precursor Golem.
  [
    /^That player copies that spell for each other ([A-Z]\w+) that spell could target\. Each copy targets a different one of those \1s\.$/i,
    (m, b) => (b.player ? [node('copy_spell', { what: IT, eachOther: { subtypes: [m[1]!] }, who: b.player })] : null),
  ],
  // Reno and Rude.
  [
    /^Exile the top card of that player's library\. Then (you may sacrifice another creature or artifact)\. If you do, you may play the exiled card this turn, and mana of any type can be spent to cast it\.$/i,
    (m, b) => {
      if (!b.player) return null;
      const may = said(`${m[1]}. If you do, draw a card`, b);
      const one = may?.at(-1);
      const play = node('grant_play', { what: { ref: 'moved_onto' }, mode: 'play', until: 'eot', anyColor: 'type' });
      return one?.type === 'may_do' ? [node('exile_top', { amount: 1, who: b.player }), node('may_do', { ...one, then: [play] })] : null;
    },
  ],
  // "Put a card exiled with this Saga into its owner's hand."
  [/^Put a card exiled with ~ into its owner's hand\.$/i, () => [choose({ ref: 'exiled_with' }, { amount: 1, then: [move(CREATED, 'hand')] })]],
  // Spy Network.
  [
    /^Look at (target player)'s hand, the top card of that player's library, and any face-down creatures they control\. (Look at the top \w+ cards of your library, then put them back in any order)\.$/i,
    (m, b) => {
      const seen = said(`Look at ${m[1]}'s hand`, b);
      const mine = seen?.length && said(m[2]!, b);
      if (!seen || !mine || !mine.length) return null;
      const who: Ref = { ref: 'target', index: b.targets.length - 1 };
      return [...seen, node('look_at_top', { amount: 1, who }), node('look_face_down', { what: all(like({ ...CREATURE, faceDown: true, controlledBy: who })) }), ...mine];
    },
  ],
  // "Exile X target cards from target player's graveyard. For each card exiled this way, that player loses 1 life and you gain 1 life."
  [
    /^Exile X target cards from target player's graveyard\. For each card exiled this way, that player loses (\d+) life and you gain (\d+) life\.$/i,
    (m, b) => {
      const who = aimed(b, { what: 'player', text: 'target player' });
      const what = aimed(b, { what: 'object', filter: { zone: 'graveyard', ownedBy: who }, countX: true, text: "X target cards from target player's graveyard" });
      const n = (times: string) => ({ kind: 'moved_this_way', how: 'exiled', times: Number(times) });
      return [move(what, 'exile'), node('lose_life', { amount: n(m[1]!), who }), node('gain_life', { amount: n(m[2]!), who: { ref: 'you' } })];
    },
  ],
  // Super-Adaptoid.
  [
    /^Choose (another target creature)\. If that creature has (\w+) and ~ doesn't, put a \2 counter on ~\. Do the same for (.+)\.$/i,
    (m, b) => {
      const what = target(m[1]!, b);
      const lacks = (k: string) => cond('not', { cond: cond('is', { of: SELF, filter: { keywords: [k] } }) });
      const has = (k: string) => cond('is', { of: what, filter: { keywords: [k] } });
      const all_ = [m[2]!, ...m[3]!.split(',')].map(keyword);
      return what && all_.map((k) => when(cond('and', { all: [has(k), lacks(k)] }), [node('add_counters', { what: SELF, counter: k, amount: 1 })]));
    },
  ],
  // Talus Paladin.
  [
    /^(You may have .+? until end of turn), and (you may put an? \S+ counter on ~)\.$/i,
    (m, b) => {
      const [one, two] = [said(m[1]!, b), said(m[2]!, b)];
      return one?.length && two?.length ? [...one, ...two] : null;
    },
  ],
  // Turn the Earth.
  [
    /^Choose (up to \w+) target cards in graveyards\. The owners of those cards shuffle them into their libraries\. (You gain \d+ life)\.$/i,
    (m, b) => {
      const n = num(m[1]!.slice(6));
      const then = said(m[2]!, b);
      if (!n || !then?.length) return null;
      const what = aimed(b, { what: 'object', filter: { zone: 'graveyard' }, count: n, upTo: true, text: `${m[1]} target cards in graveyards` });
      return [move(what, 'library', { position: 'shuffle' }), ...then];
    },
  ],
  // Witch-king, Sky Scourge.
  [
    /^Exile the top X cards of your library, where X is their total power\. You may play those cards this turn\.$/i,
    () => [node('exile_top', { amount: { kind: 'stat', stat: 'power', of: CREATED, all: true }, who: { ref: 'you' }, play: { mode: 'play', until: 'eot' } })],
  ],
  // Arbiter of the Ideal.
  [
    /^Reveal the top card of your library\. If it's an? (.+? card), you may put it onto the battlefield with an? (\w+) counter on it\. That permanent is an enchantment in addition to its other types\.$/i,
    (m, b) => {
      const filter = filterOf(m[1]!.replace(/, or /, ' or ').replace(/, /g, ' or '), b);
      if (!filter) return null;
      const { zone: _z, ...is } = filter;
      const top: Ref = { ref: 'looked_at' };
      const put = move(top, 'battlefield', { counters: { [m[2]!]: 1 } });
      const more = node('modify', { what: { ref: 'moved_onto' }, types: ['Enchantment'], retainTypes: true, until: 'game' });
      return [node('look_at_top', { amount: 1, who: { ref: 'you' }, reveal: true }), when(cond('is', { of: top, filter: is }), [node('may', { effects: [put, more] })])];
    },
  ],
  // Prisoner Zero's Saga: "… except it's a legendary Alien named Prisoner Zero."
  [
    /^Create a token that's a copy of (target creature), except it's a legendary ([A-Z]\w+) named ([A-Z][\w ]+)\.$/i,
    (m, b) => {
      const of = target(m[1]!, b);
      return of && [node('create_token', { amount: 1, copyOf: of, who: { ref: 'you' }, except: { supertypes: ['Legendary'], subtypes: [m[2]!], name: m[3]! } })];
    },
  ],
];

export const STRAY_LINES: OtherWords[] = [
  // Dark Matter Manipulator.
  [
    /^~ gets \+(\d+)\/\+(\d+) for every (\w+) cards in your graveyard\.$/,
    (m) => {
      const every = (times: string) => ({ kind: 'cards', zone: 'graveyard', who: 'you', half: 'down', divisor: num(m[3]!), times: Number(times) });
      return num(m[3]!) ? [rule({ type: 'continuous', affected: SELF, power: every(m[1]!), toughness: m[2] === '0' ? 0 : every(m[2]!) }, m[0]!)] : null;
    },
  ],
  // Phyrexian Ingester (CR 607.2a).
  [
    /^~ gets \+X\/\+Y, where X is the exiled creature card's power and Y is its toughness\.$/,
    (m) => {
      const of = (stat: string) => ({ kind: 'stat', stat, of: { ref: 'exiled_with' } });
      return [rule({ type: 'continuous', affected: SELF, power: of('power'), toughness: of('toughness') }, m[0]!)];
    },
  ],
  // Frozen in Ice; "Enchanted creature can't become untapped and can't have counters put on it."
  [
    /^Enchanted creature loses all abilities and can't become untapped\.$/,
    (m) => ['Enchanted creature loses all abilities.', rule({ type: 'continuous', affected: { ref: 'attached' }, rules: ['cant_become_untapped'] }, m[0]!)],
  ],
  [
    /^(Enchanted creature) can't become untapped and (can't have counters put on it)\.$/,
    (m) => [`${m[1]} ${m[2]}.`, rule({ type: 'continuous', affected: { ref: 'attached' }, rules: ['cant_become_untapped'] }, m[0]!)],
  ],
  // Molten Disaster (CR 702.61a).
  [/^If (?:~|this spell) was kicked, it has split second\.$/, () => ['This spell has split second if it was kicked.']],
  // "Creatures with flying can't attack you or block creatures you control."
  [/^(Creatures with \w+) can't attack you or block creatures you control\.$/, (m) => [`${m[1]} can't attack you.`, `Creatures you control can't be blocked by ${m[1]!.toLowerCase()}.`]],
  // "Artifact creatures you control have menace and "Whenever a creature blocks this creature, …""
  [/^Whenever a creature blocks ~, (that creature .+)$/, (m) => [`Whenever ~ becomes blocked by a creature, ${m[1]}`]],
  // Cephalid Constable.
  [
    /^(Whenever ~ deals combat damage to a player), return up to that many target permanents that player controls to their owner's hand\.$/,
    (m) => [
      {
        line: `${m[1]}, return target permanent that player controls to its owner's hand.`,
        add: (a: AbilityNode) => {
          const spec = a.kind === 'triggered' ? a.targets?.[0] : undefined;
          return spec ? void Object.assign(spec, { upTo: true, countAmount: { kind: 'event' }, text: 'up to that many target permanents that player controls' }) : false;
        },
      },
    ],
  ],
  // Quicksilver, Brash Blur.
  [/^If (?:~|this card) is in your opening hand, you may begin the game with (?:him|her|them) on the battlefield\.$/, () => ['If this card is in your opening hand, you may begin the game with it on the battlefield.']],
  // "When this enchantment enters and whenever you expend 4, …" (one ability, that triggers on either).
  [
    /^When ~ enters and whenever you expend (\d+), (.+)$/,
    (m) => [
      {
        line: `When ~ enters, ${m[2]}`,
        add: (a: AbilityNode) => (a.kind === 'triggered' ? void Object.assign(a, { trigger: { type: 'either', of: [a.trigger, { type: 'expend', n: Number(m[1]) }] } }) : false),
      },
    ],
  ],
  // Taeko, the Patient Avalanche.
  [/^(Whenever .+? leaves the battlefield), if it didn't die, (.+)$/, (m) => [`${m[1]} without dying, ${m[2]}`]],
  // "Each instant and sorcery card in your graveyard that's exactly two colors has jump-start."
  [
    /^(Each instant and sorcery card in your graveyard) that's exactly two colors (has .+)$/,
    (m) => [
      {
        line: `${m[1]} ${m[2]}`,
        add: (a: AbilityNode) => {
          const f = a.kind === 'static' ? (a.effect.affected as { filter?: Record<string, unknown> } | undefined)?.filter : null;
          const colors = ['W', 'U', 'B', 'R', 'G'];
          const pairs = colors.flatMap((x, i) => colors.slice(i + 1).map((y) => ({ exactColors: [x, y] })));
          return f ? void Object.assign(f, { anyOf: pairs }) : false;
        },
      },
    ],
  ],
];

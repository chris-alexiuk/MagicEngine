import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import type { Binder, GrammarEnv } from './binder.js';
import { aimed, apart, like, PICKED, reflexive, said, stat, together, when } from './loose.js';
import { all, choose, each, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, LOOKED, MOVED, mv, node, rule, SELF, whoseIs } from './rarer.js';
import { cap, CREATED, move, YOU, type Reader } from './whole.js';

/** The same part of the list as brim.ts, and the cards about bands, being blocked, and life gained. */

const BANDED = { ...{ types: ['Creature'], combat: 'attacking' }, bandedWithSource: true };
const FOUND: Ref = { ref: 'exiled_this_way' } as unknown as Ref;
/** Whether the card is still where it was put. */
const still = (what: Ref, zone: string) => amountIs({ kind: 'count_of', of: what, filter: { zone } }, 'ge', 1);
/** The ability with a condition of its own, and the text it has on the card. */
const given =
  (condition: object, text: string) =>
  (a: AbilityNode): void | false =>
    a.kind === 'static' ? void Object.assign(a, { effect: { ...a.effect, condition }, text }) : a.kind === 'triggered' ? void Object.assign(a, { condition, text }) : false;
/** A line read with another effect than its own, which is given here. */
const doing = (line: string, effects: EffectNode[], text: string) => ({ line, add: (a: AbilityNode): void | false => (a.kind === 'triggered' || a.kind === 'activated' ? void Object.assign(a, { effects, text }) : false) });
/** One effect, or another of the same kind. */
const oneOf = (labels: string[], options: EffectNode[][]): EffectNode => node('choose_one', { labels, options });

export const VERGE: Reader[] = [
  // Curtain of Light, Dazzling Beauty, Trap Runner; Choking Vines (CR 509.1h).
  [
    /^(Target unblocked attacking creature becomes|X target attacking creatures become) blocked\.(?: ~ deals (\d+) damage to each of those creatures\.)?$/i,
    (m, b) => {
      const many = /^X/.test(m[1]!);
      const filter = { ...CREATURE, combat: 'attacking', ...(many ? {} : { blockedState: 'unblocked' }) };
      const what = aimed(b, { what: 'object', filter, ...(many ? { countX: true } : {}), text: many ? 'X target attacking creatures' : 'target unblocked attacking creature' });
      return [node('become_blocked', { what }), ...(m[2] ? [node('deal_damage', { amount: Number(m[2]), to: what })] : [])];
    },
  ],
  // Master of Cruelties.
  [
    /^That player's life total becomes (\d+)\. ~ assigns no combat damage this combat\.$/i,
    (m) => [node('set_life', { who: { ref: 'trigger_player' }, amount: Number(m[1]) }), node('modify', { what: SELF, rules: ['assigns_no_combat_damage'], until: 'eoc' })],
  ],
  // Ayesha Tanaka.
  [
    /^(Counter target activated ability from an artifact source) unless that ability's controller pays ((?:\{\w+\})+)\.$/i,
    (m, b) => {
      const it: Ref = { ref: 'target', index: b.targets.length };
      const counter = said(m[1]!, b);
      return counter?.length ? [node('unless_pays', { payer: whoseIs(it), cost: m[2]!, effects: counter })] : null;
    },
  ],
  // Tolaria, Shelkin Brownie.
  [
    /^Target creature loses (banding and )?all (QUOTED_\d+) abilities until end of turn\.$/i,
    (m, b) => {
      if (!/^bands with other\.?$/.test(b.env.quotes?.[Number(m[2]!.slice(7))] ?? '')) return null;
      const what = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      return [node('modify', { what, loseKeywords: [...(m[1] ? ['banding'] : []), 'bands_with_other'], until: 'eot' })];
    },
  ],
  // Master of the Hunt (CR 702.22b).
  [
    /^(Create an? .+? creature token named [\w ]+)\. It has (QUOTED_\d+)\.?$/i,
    (m, b) => {
      const name = /^bands with other creatures named (.+?)\.?$/.exec(b.env.quotes?.[Number(m[2]!.slice(7))] ?? '')?.[1];
      const made = name ? said(m[1]!, b) : null;
      const token = made?.length === 1 ? (made[0] as unknown as { token?: { keywords: object[] } }).token : undefined;
      return token ? [{ ...made![0]!, token: { ...token, keywords: [...token.keywords, { id: 'bands_with_other', filter: { ...CREATURE, name } }] } } as unknown as EffectNode] : null;
    },
  ],
  // Icatian Skirmishers, Urza's Engine.
  [
    /^(?:All|Attacking) creatures banded with (?:it|~) (gain [\w ]+ until end of turn)\.$/i,
    (m, b) => {
      const gain = said(`Attacking creatures ${m[1]}`, b);
      return gain?.length === 1 ? [{ ...gain[0]!, what: all(like(BANDED)) } as unknown as EffectNode] : null;
    },
  ],
  // Nature's Blessing.
  [
    /^(Put a \+1\/\+1 counter on target creature) or that creature gains (\w[\w ]*), (\w[\w ]*), or (\w[\w ]*)\.$/i,
    (m, b) => {
      const it: Ref = { ref: 'target', index: b.targets.length };
      const put = said(m[1]!, b);
      const words = [m[2]!, m[3]!, m[4]!];
      return put?.length
        ? [oneOf(['A +1/+1 counter', ...words], [put, ...words.map((w) => [node('modify', { what: it, keywords: [{ id: w.replace(/ /g, '_') }], until: 'game' })])])]
        : null;
    },
  ],
  // Invoke the Ancients.
  [
    /^(Create two .+? tokens(?: with \w+)?)\. For each of them, put your choice of an? (\w+) counter, an? (\w+) counter, or an? (\w+) counter on it\.$/i,
    (m, b) => {
      const made = said(m[1]!, b);
      const kinds = [m[2]!, m[3]!, m[4]!];
      const put = oneOf(kinds, kinds.map((counter) => [node('add_counters', { what: { ref: 'affected' }, counter, amount: 1 })]));
      return made?.length ? [...made, node('for_each', { objects: CREATED, effects: [put] })] : null;
    },
  ],
  // Food Fight.
  [
    /^(?:It|~) deals damage to any target equal to (\d+) plus the number of permanents named ([A-Z][\w' ]+) you control\.$/i,
    (m, b) => [node('deal_damage', { amount: { kind: 'count', filter: { name: m[2]!, controller: 'you' }, plus: Number(m[1]) }, to: aimed(b, { what: 'any', text: 'any target' }) })],
  ],
  // Gilt-Leaf Winnower.
  [
    /^(You may )?(destroy target non-\w+ creature) whose power and toughness aren't equal\.$/i,
    (m, b) => {
      const at = b.targets.length;
      const gone = said(m[2]!, b);
      const spec = b.targets[at] as unknown as { filter: object; text: string } | undefined;
      if (!gone?.length || !spec) return null;
      Object.assign(spec, { filter: { ...spec.filter, statsDiffer: true }, text: `${spec.text} whose power and toughness aren't equal` });
      return m[1] ? [node('may', { effects: gone })] : gone;
    },
  ],
  // Invasion of Pyrulea.
  [
    /^(Scry \d+), then reveal the top card of your library\. If it's a land or double-faced card, (draw a card)\.$/i,
    (m, b) => {
      const [scry, draw] = [said(m[1]!, b), said(m[2]!, b)];
      const is = cond('is', { of: LOOKED, filter: { anyOf: [{ types: ['Land'] }, { doubleFaced: true }] } });
      return scry?.length && draw?.length ? [...scry, node('look_at_top', { amount: 1, who: YOU, reveal: true }), when(is, draw)] : null;
    },
  ],
  // Kitesail Skirmisher.
  [
    /^Another target creature attacking the same player or planeswalker (gains \w+ until end of turn)\.$/i,
    (m, b) => {
      const at = b.targets.length;
      const gain = said(`Another target attacking creature ${m[1]}`, b);
      const spec = b.targets[at] as unknown as { filter: object; text: string } | undefined;
      if (!gain?.length || !spec) return null;
      Object.assign(spec, { filter: { ...spec.filter, attackingWithSource: true }, text: 'another target creature attacking the same player or planeswalker' });
      return gain;
    },
  ],
  // Mohiam, Imperial Truthsayer.
  [
    /^(Look at the top card of target player's library)\. You may put it into their graveyard\.$/i,
    (m, b) => {
      const look = said(m[1]!, b);
      return look?.length ? [...look, node('may', { effects: [move(LOOKED, 'graveyard')] })] : null;
    },
  ],
  [
    /^Exile the top card of two target players' libraries\. For each nonland card exiled this way, its owner loses life equal to its mana value and it becomes plotted\.$/i,
    (_m, b) => {
      const who = aimed(b, { what: 'player', count: 2, text: "two target players' libraries" });
      const it: Ref = { ref: 'affected' };
      const lost = node('lose_life', { amount: mv(it), who: { ref: 'owner_of', of: it } });
      return [node('exile_top', { amount: 1, who }), node('for_each', { objects: all(like({ zone: 'exile', those: FOUND, notTypes: ['Land'] })), effects: [lost, node('becomes_plotted', { what: it })] })];
    },
  ],
  [
    /^You may pay ((?:\{\w+\})+)\. When you do, (exile the top card of two target players' libraries\. .+)$/i,
    (m, b) => {
      const then = apart(m[2]!, b);
      return then && [node('may_pay', { cost: m[1]!, effects: [reflexive(`When you do, ${m[2]}`, then.effects, then.targets)] })];
    },
  ],
  // All Hallow's Eve.
  [
    /^Remove an? (\w+) counter from (?:it|~)\. If there are no more \1 counters on it, put it into your graveyard and each player returns all creature cards from their graveyard to the battlefield\.$/i,
    (m) => {
      const none = amountIs({ kind: 'counters', of: SELF, counter: m[1]! }, 'eq', 0);
      return [node('remove_counters', { what: SELF, counter: m[1]!, amount: 1 }), when(none, [move(SELF, 'graveyard'), move(all(like({ ...CREATURE, zone: 'graveyard' })), 'battlefield')])];
    },
  ],
  // Deathpact Angel's Cleric.
  [
    /^Return a card named (.+?) from your graveyard to (the battlefield|your hand)\.$/i,
    (m) => [choose(all(like({ zone: 'graveyard', owner: 'you', name: m[1]! })), { amount: 1, then: [move(CREATED, m[2] === 'your hand' ? 'hand' : 'battlefield')] })],
  ],
  // Nimble Hobbit.
  [
    /^You may sacrifice a (\w+) or pay ((?:\{\w+\})+)\. When you do, (tap target creature an opponent controls)\.$/i,
    (m, b) => {
      const then = apart(m[3]!, b);
      const eat = said(`Sacrifice a ${m[1]}`, b);
      if (!then || !eat?.length) return null;
      const done = reflexive(`When you do, ${m[3]}.`, then.effects, then.targets);
      return [node('may_do', { effects: eat, then: [done], else: [node('may_pay', { cost: m[2]!, effects: [done] })] })];
    },
  ],
  // Swallow Whole.
  [
    /^(Exile target tapped creature)\. (?:Put a \+1\/\+1 counter on) the creature tapped to pay (?:this spell|~)'s additional cost\.$/i,
    (m, b) => {
      const go = said(m[1]!, b);
      return go?.length ? [...go, node('add_counters', { what: { ref: 'tapped_this_way' }, counter: '+1/+1', amount: 1 })] : null;
    },
  ],
  // Woodcaller Automaton.
  [
    /^(Untap target land you control)\. It becomes an? (\w+) creature with haste and base power and toughness equal to ~'s power and toughness\. It's still a land\.$/i,
    (m, b) => {
      const became = said(`${m[1]}. It becomes a 1/1 ${m[2]} creature with haste. It's still a land`, b);
      const at = became?.findIndex((e) => e.type === 'modify') ?? -1;
      if (!became || at < 0) return null;
      return became.map((e, i) => (i === at ? ({ ...e, setPower: stat(SELF, 'power'), setToughness: stat(SELF, 'toughness') } as unknown as EffectNode) : e));
    },
  ],
  // Yannik, Scavenging Sentinel.
  [
    /^(Exile another creature you control until ~ leaves the battlefield)\. When you do, distribute X \+1\/\+1 counters among any number of target creatures, where X is the exiled creature's power\.$/i,
    (_m, b) => {
      const go = said('Exile target creature you control until ~ leaves the battlefield', b.clone());
      if (go?.length !== 1) return null;
      const mine = choose(all(like({ ...CREATURE, controller: 'you', other: true })), { amount: 1, then: [{ ...go[0]!, what: CREATED } as unknown as EffectNode] });
      const spec = { what: 'object', filter: CREATURE, count: 100, upTo: true, text: 'any number of target creatures' } as unknown as Binder['targets'][number];
      const put = node('add_counters', { what: { ref: 'target', index: 0 }, counter: '+1/+1', amount: 'X', divided: true });
      const then = reflexive('When you do, distribute X +1/+1 counters among any number of target creatures, where X is the exiled creature’s power.', [put], [spec], { amount: stat(FOUND, 'power') });
      return [mine, when(amountIs({ kind: 'moved_this_way', how: 'exiled' }, 'ge', 1), [then])];
    },
  ],
  // Spike Cannibal.
  [
    /^Move all (\+1\/\+1) counters from all creatures onto (?:it|~)\.$/i,
    (m) => [node('for_each', { objects: all(like({ ...CREATURE, counter: m[1]!, other: true })), effects: [node('move_counters', { from: { ref: 'affected' }, to: SELF, counter: m[1]!, amount: 'all' })] })],
  ],
  // Wake to Slaughter.
  [
    /^Choose up to two target creature cards in your graveyard\. An opponent chooses one of them\. Return that card to your hand\. Return the other to the battlefield under your control\. It gains haste\. Exile it at the beginning of the next end step\.$/i,
    (_m, b) => {
      const them = aimed(b, { what: 'object', filter: { ...CREATURE, zone: 'graveyard', owner: 'you' }, count: 2, upTo: true, text: 'up to two target creature cards in your graveyard' });
      const other = { ref: 'among', of: them, filter: { notPicked: true } } as unknown as Ref;
      return [
        node('choose_opponent', {}),
        choose(them, { amount: 1, chooser: { ref: 'chosen_opponent' }, mark: true }),
        node('for_each', {
          objects: other,
          effects: [
            move({ ref: 'affected' }, 'battlefield', { under: 'you' }),
            node('modify', { what: MOVED, keywords: [{ id: 'haste' }], until: 'game' }),
            node('delayed', { step: 'end', effects: [move(MOVED, 'exile')] }),
          ],
        }),
        move(PICKED, 'hand'),
      ];
    },
  ],
  // Inspire Awe.
  [
    /^Prevent all combat damage that would be dealt this turn except combat damage that would be dealt by enchanted creatures and enchantment creatures\.$/i,
    () => [node('prevent', { amount: 'all', combat: true, by: all(like({ ...CREATURE, except: { anyOf: [{ enchanted: true }, { types: ['Enchantment'] }] } })) })],
  ],
  // Boros Battleshaper.
  [
    /^Up to one target creature attacks or blocks this combat if able and up to one target creature can't attack or block this combat\.$/i,
    (_m, b) => {
      const one = () => aimed(b, { what: 'object', filter: CREATURE, upTo: true, text: 'up to one target creature' });
      const [must, cant] = [one(), one()];
      return [node('modify', { what: must, rules: ['attacks_each_combat', 'blocks_each_combat'], until: 'eoc' }), node('modify', { what: cant, rules: ['cant_attack', 'cant_block'], until: 'eoc' })];
    },
  ],
  // Covenant of Minds.
  [
    /^(Reveal the top (\w+) cards of your library)\. Target opponent may choose to put those cards into your hand\. If they don't, put those cards into your graveyard and (draw \w+ cards)\.$/i,
    (m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      const draw = said(m[3]!, b);
      return draw?.length ? [node('look_at_top', { amount: num(m[2]!) ?? 0, who: YOU, reveal: true }), node('may_do', { who, effects: [move(LOOKED, 'hand')], else: [move(LOOKED, 'graveyard'), ...draw] })] : null;
    },
  ],
  // Distant Memories.
  [
    /^(Search your library for a card, exile it, then shuffle)\. Any opponent may have you put that card into your hand\. If no player does, (?:you )?(draw \w+ cards)\.$/i,
    (m, b) => {
      const go = said(m[1]!, b);
      const draw = said(m[2]!, b);
      const ask = node('may_do', { who: EACH, effects: [move(FOUND, 'hand')] });
      return go?.length && draw?.length ? [...go, node('for_each', { players: each('opponents'), effects: [when(still(FOUND, 'exile'), [ask])] }), when(amountIs({ kind: 'moved_this_way', how: 'hand' }, 'eq', 0), draw)] : null;
    },
  ],
  // Chisei, Heart of Oceans.
  [
    /^(Sacrifice ~) unless you remove a counter from a permanent you control\.$/i,
    (m, b) => {
      const gone = said(m[1]!, b);
      const take = [node('choose_counter', { on: CREATED }), node('remove_counters', { what: CREATED, counter: 'chosen', amount: 1 })];
      return gone?.length ? [node('unless_does', { payer: YOU, action: [choose(all(like({ controller: 'you', counter: 'any' })), { amount: 1, then: take })], effects: gone })] : null;
    },
  ],
  // Dathon, His Heart Open.
  [
    /^Choose a counter on target (enchantment|artifact|creature|permanent) you control\. Put another counter of that kind on it\.$/i,
    (m, b) => {
      const filter = { ...(m[1] === 'permanent' ? {} : { types: [cap(m[1]!)] }), controller: 'you' };
      const what = aimed(b, { what: 'object', filter, text: `target ${m[1]} you control` });
      return [node('choose_counter', { on: what }), node('add_counters', { what, counter: 'chosen', amount: 1 })];
    },
  ],
  // Aethermage's Touch.
  [
    /^(Reveal the top \w+ cards of your library\. You may put a creature card from among them onto the battlefield)\. It gains (QUOTED_\d+)\.? Then (put the rest) of the cards revealed this way (on the bottom of your library in any order)\.$/i,
    (m, b) => {
      const dig = said(`${m[1]}. ${cap(m[3]!)} ${m[4]}`, b);
      const gain = said(`Target creature gains ${m[2]}`, b.clone());
      return dig?.length === 1 && gain?.length === 1 ? [...dig, { ...gain[0]!, what: CREATED, until: 'game' } as unknown as EffectNode] : null;
    },
  ],
  // Sphere of Annihilation.
  [
    /^Exile ~, all creatures and planeswalkers with mana value less than or equal to the number of (\w+) counters on it, and all creature and planeswalker cards in graveyards with mana value less than or equal to (?:that number|the number of \1 counters on it)\.$/i,
    (m) => {
      const small = { types: ['Creature', 'Planeswalker'], manaValue: { op: 'le', n: { kind: 'counters', of: SELF, counter: m[1]! } } };
      return [move(together(SELF, all(like(small)), all(like({ ...small, zone: 'graveyard' }))), 'exile')];
    },
  ],
  // Hezrou's Demonic Stench.
  [
    /^Each creature that blocked this turn (gets [+-]\d\/[+-]\d until end of turn)\.$/i,
    (m, b) => {
      const change = said(`Each creature ${m[1]}`, b);
      return change?.length === 1 ? [{ ...change[0]!, what: all(like({ ...CREATURE, blockedThisTurn: true })) } as unknown as EffectNode] : null;
    },
  ],
  // Henry Wu, InGen Geneticist.
  [
    /^(Draw a card)\. If the exploited creature had power (\d+) or greater, (create a \w+ token)\.$/i,
    (m, b) => {
      const [draw, made] = [said(m[1]!, b), said(m[3]!, b)];
      const strong = cond('is', { of: { ref: 'trigger_object' }, filter: { power: { op: 'ge', n: Number(m[2]) } } });
      return draw?.length && made?.length ? [...draw, when(strong, made)] : null;
    },
  ],
];

/** A quote about the card itself, which it gives itself: its name in it is "this creature". */
const ofItself = (item: string, env: GrammarEnv | null): string => {
  const i = Number(item.slice(7));
  const quote = env?.quotes?.[i];
  const names = env ? [env.cardName, env.faceName, ...[env.cardName, env.faceName].map((n) => n.split(',')[0]!)].sort((x, y) => y.length - x.length) : [];
  const name = quote && names.find((n) => n && quote.includes(n));
  if (name)
    env!.quotes![i] = quote
      .replaceAll(name, 'this creature')
      .replace(/(^|[.:] )this creature/g, '$1This creature')
      .replace(/\b(?:his|her|their) (power|toughness)\b/g, 'its $1');
  return item;
};
/** Lines said in other words, for OTHER_WORDS. */
export const VERGE_LINES: OtherWords[] = [
  // Mana-Charged Dragon.
  [
    /^(Whenever ~ attacks or blocks), each player starting with you may pay any amount of mana\. ~ gets \+X\/\+0 until end of turn, where X is the total amount of mana paid this way\.$/,
    (m) => [doing(`${m[1]}, draw a card.`, [node('join_forces', { effects: [node('modify', { what: SELF, power: 'X', toughness: 0, until: 'eot' })] })], m[0]!)],
  ],
  // The Guardian of Forever.
  [
    /^(\{\d\}, Sacrifice another nontoken creature): Return that card to the battlefield under its owner's control at the beginning of the next end step\.$/,
    (m) => [doing(`${m[1]}: Draw a card.`, [node('for_each', { objects: { ref: 'sacrificed' }, effects: [node('delayed', { step: 'end', effects: [move({ ref: 'affected' }, 'battlefield')] })] })], m[0]!)],
  ],
  // Master of Cruelties.
  [
    /^Whenever ~ attacks a player and isn't blocked, (.+)$/,
    (m) => [
      {
        line: `Whenever ~ attacks and isn't blocked, ${m[1]}`,
        add: (a: AbilityNode) => (a.kind === 'triggered' && a.trigger.type === 'unblocked' ? void Object.assign(a, { trigger: { type: 'unblocked', subject: all(like({ isSource: true, attackingOpponent: true })) }, text: m[0]! }) : false),
      },
    ],
  ],
  // Nog, Ambitious Cadet.
  [
    /^(\{\d\}: If ~ is an? \w+), (?:he|she) becomes (.+) and gains (QUOTED_\d+)(?: and (QUOTED_\d+))?\.?$/,
    (m, _name, env) => [`${m[1]}, it becomes ${m[2]} and gains ${ofItself(m[3]!, env)}${m[4] ? ` and ${ofItself(m[4], env)}` : ''}.`],
  ],
  // Iron Fist, Living Weapon.
  [/^(Whenever you cast a spell that targets a creature you control, ~ gains) (QUOTED_\d+) until end of turn\.$/, (m, _name, env) => (/this creature/i.test(env?.quotes?.[Number(m[2]!.slice(7))] ?? '') ? null : [`${m[1]} ${ofItself(m[2]!, env)} until end of turn.`])],
  // Battering Ram.
  [/^(Whenever ~ (?:blocks or )?becomes blocked by an? (?:Wall|\w+)), destroy that (?:Wall) at end of combat\.$/, (m) => [`${m[1]}, destroy that creature at end of combat.`]],
  // Camel.
  [
    /^As long as ~ is attacking, prevent all damage (\w+?)s would deal to ~ and to creatures banded with ~\.$/,
    (m) => [
      rule(
        {
          type: 'prevent_damage',
          damage: { by: { subtypes: [m[1]!] }, objects: { anyOf: [{ isSource: true }, { bandedWithSource: true }] } },
          condition: cond('is', { of: SELF, filter: { combat: 'attacking' } }),
        },
        m[0]!,
      ),
    ],
  ],
  // Lich, Nefarious Lich.
  [/^If you would gain life, draw that many cards instead\.$/, (m) => [rule({ type: 'player_rule', who: 'you', rule: 'gain_becomes_draw' }, m[0]!)]],
  // Hezrou.
  [
    /^Whenever one or more creatures you control become blocked, (.+)$/,
    (m) => [{ line: `Whenever a creature you control becomes blocked, ${m[1]}`, add: (a: AbilityNode) => (a.kind === 'triggered' && a.trigger.type === 'becomes_blocked' ? void Object.assign(a, { trigger: { ...a.trigger, batch: true }, text: m[0]! }) : false) }],
  ],
  // Ayesha Tanaka, Armorer.
  [
    /^~ can't be blocked as long as defending player controls (\w+) or more (\w+?)s\.$/,
    (m) => {
      const min = num(m[1]!);
      return min ? [rule({ type: 'continuous', affected: SELF, combat: { unblockableIfDefender: amountIs({ kind: 'count', filter: { types: [cap(m[2]!)], controlledBy: { ref: 'trigger_player' } } }, 'ge', min) } }, m[0]!)] : null;
    },
  ],
  // Firemane Angel.
  [
    /^At the beginning of your upkeep, if ~ is in your graveyard or on the battlefield, (.+)$/,
    (m) => {
      const there = cond('is', { of: SELF, filter: { anyOf: [{ zone: 'graveyard' }, { zone: 'battlefield' }] } });
      return [{ line: `At the beginning of your upkeep, ${m[1]}`, add: given(there, m[0]!) }, `At the beginning of your upkeep, if ~ is in your graveyard, ${m[1]}`];
    },
  ],
  // Gruul Spellbreaker.
  [/^During your turn, you have hexproof\.$/, (m) => [rule({ type: 'player_rule', who: 'you', rule: 'hexproof', condition: cond('your_turn', { value: true }) }, m[0]!)]],
  // Arcbound Wanderer.
  [/^Modular—Sunburst$/, () => ['Sunburst', 'When ~ dies, you may put its +1/+1 counters on target artifact creature.']],
  // Voidpouncer.
  [/^(If ~ was kicked, it enters with) (\w+ \+1\/\+1 counters) and (an? \w+ counter) on it\.$/, (m) => [`${m[1]} ${m[2]} on it.`, `${m[1]} ${m[3]} on it.`]],
  // The Space Family Goblinson.
  [
    /^(~ has \w+) as long as you've rolled (\w+) or more dice this turn\.$/,
    (m) => {
      const n = num(m[2]!);
      return n ? [{ line: `${m[1]}.`, add: given(amountIs({ kind: 'dice_rolled_this_turn' }, 'ge', n), m[0]!) }] : null;
    },
  ],
  // Veteran Survivor.
  [
    /^As long as there are (\w+) or more cards exiled with ~, it (gets .+)$/,
    (m) => {
      const n = num(m[1]!);
      return n ? [{ line: `~ ${m[2]}`, add: given(amountIs({ kind: 'count_of', of: { ref: 'exiled_with' } }, 'ge', n), m[0]!) }] : null;
    },
  ],
  // Wardscale Dragon.
  [
    /^As long as ~ is attacking, defending player can't cast spells\.$/,
    (m) => [rule({ type: 'cast_prohibition', who: 'defending' }, m[0]!)],
  ],
  // Aether Web.
  [
    /^Enchanted creature can block creatures with shadow as though they didn't have shadow\.$/,
    (m) => [rule({ type: 'continuous', affected: { ref: 'attached' }, combat: { blocksShadow: true } }, m[0]!)],
  ],
  // Invasion of Pyrulea's Gargantuan Slabhorn.
  [
    /^Other transformed permanents you control (have .+)$/,
    (m) => [
      {
        line: `Other creatures you control ${m[1]}`,
        add: (a: AbilityNode) => (a.kind === 'static' ? void Object.assign(a, { effect: { ...a.effect, affected: all(like({ controller: 'you', other: true, transformed: true })) }, text: m[0]! }) : false),
      },
    ],
  ],
  // Sentinel's Mark.
  [
    /^(When ~ enters), if you cast it during your main phase, (.+)$/,
    (m) => [{ line: `${m[1]}, ${m[2]}`, add: given(cond('cast_in_main_phase'), m[0]!) }],
  ],
];

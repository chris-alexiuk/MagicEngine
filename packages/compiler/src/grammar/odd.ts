import type { AmountExpr, ConditionNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { parseCount, parseForEach } from './amounts.js';
import { parseCondition } from './conditions.js';
import { createdTokens } from './effects.js';
import { parseFilter, parseObjectRef, parsePlayerRef } from './nouns.js';
import { COLOR_WORDS, parseAmount } from './words.js';
import { cap, cards, CREATED, effectsOf, manaValue, MOVED, move, YOU, type Reader } from './whole.js';

/**
 * Sentences that few cards share, each read by itself or with its neighbours (`readInParts`): what they do is made of the same
 * effects as everything else.
 */

const EACH: Ref = { ref: 'each_player' };
const LOOKED: Ref = { ref: 'looked_at' };
export const each = (who: 'each' | 'opponents', more: object = {}): Ref => ({ ref: 'players', who, ...more }) as Ref;
export const all = (filter: ObjectFilter): Ref => ({ ref: 'all', filter });
export const object = (words: string, b: Binder) => parseObjectRef(words, b);
export const filterOf = (words: string, b: Binder): ObjectFilter | null => parseFilter(words, b)?.filter ?? null;
export const num = (w: string): number | null => {
  const n = parseAmount(w);
  return typeof n === 'number' ? n : null;
};
export const choose = (from: Ref, x: object): EffectNode => ({ type: 'choose_among', from, ...x });
/** What each of some players does by themselves, "that player" being each in turn. */
export const forEach = (players: Ref, text: string, b: Binder, more: object = {}): EffectNode[] | null => {
  const c = b.clone();
  c.player = EACH;
  c.it = null;
  c.named = { ...c.named, 'that player': EACH, 'the voter': EACH };
  const effects = effectsOf(text, c);
  if (!effects || c.targets.length !== b.targets.length) return null;
  return [{ type: 'for_each', players, effects, ...more }];
};

/** The same for each object of a kind, one after the other: "it" and "that creature" are that one. */
export const forObjects = (what: Ref, text: string, b: Binder): EffectNode[] | null => {
  const c = b.clone();
  c.it = { ref: 'affected' };
  // "return it to its owner's hand unless that player pays {3}", "its controller may … . If that player does, …"
  const whose = /\bowner\b/.test(text) ? 'owner_of' : /\bcontroller\b/.test(text) ? 'controller_of' : null;
  c.player = whose && ({ ref: whose, of: { ref: 'affected' } } as Ref);
  const effects = effectsOf(text, c);
  if (!effects?.length || c.targets.length !== b.targets.length) return null;
  // (What happens later would no longer know which one it was about.)
  const later = (x: unknown): boolean => Boolean(x && typeof x === 'object') && (Array.isArray(x) ? x.some(later) : (['delayed', 'delayed_leave', 'turn_trigger', 'standing_rule', 'reflexive'].includes(String((x as EffectNode).type)) && JSON.stringify(x).includes('"affected"')) || Object.values(x as object).some(later));
  return later(effects) ? null : [{ type: 'for_each', objects: what, effects }];
};
/** One of these, chosen as it resolves; each reads with the same targets. */
export const oneOf = (texts: string[], labels: string[], b: Binder, more: object = {}): EffectNode[] | null => {
  const reads = texts.map((t) => {
    const c = b.clone();
    const effects = effectsOf(t, c);
    return effects?.length ? { effects, targets: c.targets } : null;
  });
  const first = reads[0];
  if (!first || reads.some((r) => !r || JSON.stringify(r.targets) !== JSON.stringify(first.targets))) return null;
  b.targets = first.targets;
  return [{ type: 'choose_one', labels, options: reads.map((r) => r!.effects), ...more }];
};
/** "a +1/+1, first strike, or trample counter", "a +1/+1 counter or two charge counters", "a counter from among flying and reach". */
const counterKinds = (words: string): { n: number; kind: string }[] | null => {
  const among = /^(?:an? )?counter from among (.+)$/.exec(words);
  const shared = /^an? (.+) counter$/.exec(words);
  const split = (s: string) => s.split(/, (?:and |or )?| (?:and|or) /);
  if (among) return split(among[1]!).map((kind) => ({ n: 1, kind }));
  if (shared && !/ counters? /.test(shared[1]!)) return split(shared[1]!).map((kind) => ({ n: 1, kind: kind.replace(/^an? /, '') }));
  const each = words.split(/,? or /).map((w) => /^(an?|one|two|three|four) (\S+(?: strike)?) counters?$/.exec(w));
  return each.some((m) => !m) ? null : each.map((m) => ({ n: /^an?$/.test(m![1]!) ? 1 : num(m![1]!)!, kind: m![2]! }));
};
/** What a player may do, as they do it: "pay 5 life", "sacrifice a creature of their choice", "have ~ deal 4 damage to them". */
export const asThey = (words: string, b: Binder): EffectNode[] | null => {
  const hurt = /^have (?:~|it|this creature|this enchantment) deal (\d+) damage to (?:them|that player)$/.exec(words);
  if (hurt) return [{ type: 'deal_damage', amount: Number(hurt[1]), to: YOU }];
  const life = /^pay (?:(\d+) life|half their life, rounded up)$/.exec(words);
  if (life) return [{ type: 'lose_life', amount: life[1] ? Number(life[1]) : ({ kind: 'life', who: YOU, half: 'up' } as AmountExpr), who: YOU, paid: true }];
  const does = words.replace(/ of their choice\b/g, '').replace(/\btheir\b/g, 'your').replace(/\bthey control\b/g, 'you control');
  if (/\b(?:they|them|their)\b/.test(does)) return null;
  const c = b.clone();
  c.it = null;
  const effects = effectsOf(sentence(does), c);
  return effects && c.targets.length === b.targets.length ? effects : null;
};
export const sentence = (s: string): string => cap(s.endsWith('.') ? s : `${s}.`);

/** "Searches their library …, then shuffles": the same told to each of them (`you`, as they are when it's done). */
export const toldTo = (text: string): string => {
  const verbs: Record<string, string> = { searches: 'search', puts: 'put', shuffles: 'shuffle', discards: 'discard', draws: 'draw', returns: 'return', sacrifices: 'sacrifice', creates: 'create', chooses: 'choose', taps: 'tap' };
  const said = text.replace(/\b(\w+es|\w+s)\b/g, (w) => verbs[w] ?? w);
  return cap(said.replace(/\btheir\b/g, 'your').replace(/\bthey control\b/g, 'you control').replace(/ of your choice\b/g, '').replace(/\bdiscard all cards from your hand\b/, 'discard all the cards in your hand'));
};

export const ODD: Reader[] = [
  // Battlebond's Pir's Whim, Regna's Sanction, …: all are chosen first, then the friends do their part, then the foes.
  [
    /^For each player, choose friend or foe\. Each friend ([^.]+)\. (?:Each foe ([^.]+)|~ deals damage to each foe ([^.]+))\.$/,
    (m, b) => {
      const part = (text: string): EffectNode[] | null => {
        const c = b.clone();
        const effects = effectsOf(text, c);
        return effects?.length && c.targets.length === b.targets.length ? effects : null;
      };
      const friends = part(`${toldTo(m[1]!)}.`);
      const foes = part(m[2] ? `${toldTo(m[2])}.` : `~ deals damage to you ${m[3]!.replace(/\btheir\b/, 'your')}.`);
      return friends && foes && [{ type: 'friend_or_foe', friends, foes }];
    },
  ],
  // Necromantic Summons.
  [
    /^(Put target .+ onto the battlefield under your control)\. If (.+), that creature enters with (\w+) additional (\S+) counters on it\.$/,
    (m, b) => {
      const c = b.clone();
      const plain = effectsOf(`${m[1]}.`, b);
      const more = effectsOf(`${m[1]} with ${m[3]} additional ${m[4]} counters on it.`, c);
      const cond = parseCondition(m[2]!, b);
      return plain?.length && more?.length && cond && JSON.stringify(b.targets) === JSON.stringify(c.targets) ? [{ type: 'if', cond, effects: more, else: plain }] : null;
    },
  ],
  // Cleansing Meditation.
  [
    /^(Destroy all [^.]+\.) If (.+), return all cards in your graveyard destroyed this way to the battlefield\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const cond = parseCondition(m[2]!, b);
      return first?.length && cond ? [...first, { type: 'if', cond, effects: [move({ ref: 'among', of: { ref: 'graveyard_this_way' }, filter: { owner: 'you' } } as Ref, 'battlefield')] }] : null;
    },
  ],
  // Animist's Awakening.
  [
    /^Reveal the top X cards of your library\. Put all (.+? cards) from among them onto the battlefield tapped and the rest on the bottom of your library in a random order\. If (.+), untap those \w+\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      const cond = parseCondition(m[2]!, b);
      if (!filter || !cond) return null;
      return [
        { type: 'look_at_top', amount: 'X', who: YOU, reveal: true },
        move({ ref: 'among', of: LOOKED, filter } as Ref, 'battlefield', { tapped: true }),
        move(LOOKED, 'library', { position: 'bottom_random' }),
        { type: 'if', cond, effects: [{ type: 'untap', what: MOVED }] },
      ];
    },
  ],
  // Portcullis: it comes back when this leaves, and stays gone if this already has (CR 603.7).
  [
    /^Exile (that creature)\. Return that card to the battlefield under its owner's control when ~ leaves the battlefield\.$/,
    (m, b) => {
      const what = object(m[1]!, b);
      return what && [move(what.ref, 'exile'), { type: 'delayed_leave', what: { ref: 'self' }, anyZone: true, effects: [move(MOVED, 'battlefield')] }];
    },
  ],
  // Pick the Brain.
  [
    /^(.+ reveals their hand\. You choose an? [a-z]+ card from it and exile that card\.) If (.+), search that player's graveyard, hand, and library for any number of cards with the same name as the exiled card, exile those cards, then that player shuffles\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const cond = parseCondition(m[2]!, b);
      const who = first?.length === 1 && first[0]!.type === 'choose_from_hand' ? first[0]!.who : null;
      return cond && who ? [...first!, { type: 'if', cond, effects: [{ type: 'extirpate', who, amount: 'any', nameFrom: CREATED }] }] : null;
    },
  ],
  // Regna's Sanction, of each foe.
  [
    /^Choose one untapped creature you control, then tap the rest\.$/,
    () => [
      { type: 'choose_object', filter: { controller: 'you', types: ['Creature'], tapped: false } },
      { type: 'tap', what: all({ controller: 'you', types: ['Creature'], otherThan: { ref: 'chosen_object' } } as ObjectFilter) },
    ],
  ],
  // Sphinx of the Second Sun: "there is an additional beginning phase after this phase."; Y'shtola Rhul: "there is an additional end
  // step after this step."; "there's an additional combat phase after this phase." (CR 500.8, 500.9)
  [
    /^There(?: is|'s) an additional (beginning|upkeep|end|combat) (?:phase|step) after this (?:phase|step)\.$/,
    (m) => [{ type: 'extra_combat', ...(m[1] === 'combat' ? {} : { phase: m[1] }) }],
  ],
  // Paradox Haze: "that player gets an additional upkeep step after this step."
  [/^(?:That player gets|You get) an additional upkeep step after this step\.$/, () => [{ type: 'extra_combat', phase: 'upkeep' }]],
  // Master of Ceremonies: "each opponent chooses money, friends, or secrets. For each player who chose money, you and that player each
  // create a Treasure token. …"; Prisoner's Dilemma: "Each opponent secretly chooses silence or snitch, then the choices are revealed."
  [
    /^(Each opponent|Each player)( secretly)? chooses ((?!an? )[a-z]+(?:, [a-z]+)*,? or [a-z]+)(?:, then the choices are revealed)?\.$/,
    (m, b) => {
      const options = m[3]!.replace(/,? or /, ', ').split(', ');
      b.votes = options;
      return [{ type: 'vote', options, who: each(m[1] === 'Each player' ? 'each' : 'opponents'), ...(m[2] ? { secret: true } : {}) }];
    },
  ],
  [
    /^For each (?:player|opponent) who chose (\w+), (?:(you and that player) each ([^.]+)|([^.]+))\.$/,
    (m, b) => {
      if (!b.votes.includes(m[1]!)) return null;
      const who = each('each', { said: m[1] });
      if (!m[2]) return forEach(who, `${m[4]}.`, b);
      const mine = effectsOf(`${m[3]}.`, b);
      return mine && !b.targets.length ? [{ type: 'for_each', players: who, effects: [...mine, { type: 'players_do', players: EACH, effects: mine }] }] : null;
    },
  ],
  [
    /^If each opponent chose (\w+), (~ deals (\w+) damage to each) of them\. If each opponent chose (\w+), (~ deals (\w+) damage to each) of them\. Otherwise, (~ deals (\w+) damage to each) opponent who chose \1\.$/,
    (m, b) => {
      const [x, y, z] = [num(m[3]!), num(m[6]!), num(m[8]!)];
      if (!b.votes.includes(m[1]!) || !b.votes.includes(m[4]!) || x === null || y === null || z === null) return null;
      const hit = (amount: number, to: Ref): EffectNode[] => [{ type: 'deal_damage', amount, to }];
      const none = (option: string): ConditionNode => ({ type: 'amount', amount: { kind: 'votes', option }, op: 'eq', n: 0 }) as ConditionNode;
      return [{ type: 'if', cond: none(m[4]!), effects: hit(x, each('opponents')), else: [{ type: 'if', cond: none(m[1]!), effects: hit(y, each('opponents')), else: hit(z, each('opponents', { said: m[1] })) }] }];
    },
  ],
  // Expropriate: "For each money vote, choose a permanent owned by the voter and gain control of it."
  [
    /^For each (\w+) vote, choose (an?) (.+?) owned by the voter and gain control of it\.$/,
    (m, b) => {
      const filter = filterOf(m[3]!, b);
      if (!b.votes.includes(m[1]!) || !filter) return null;
      return [{ type: 'for_each', players: each('each', { said: m[1] }), effects: [choose(all({ ...filter, ownedBy: EACH }), { amount: 1, then: [{ type: 'gain_control', what: CREATED }] })] }];
    },
  ],
  // Ichormoon Gauntlet: "choose a counter on target permanent. Put an additional counter of that kind on that permanent."; Animation
  // Module: "Choose a counter on target permanent or player. Give that permanent or player another counter of that kind."
  [
    /^Choose a counter on (target [^.]+?)\. (?:Put an additional counter of that kind on that \w+|Give that permanent or player another counter of that kind)\.$/,
    (m, b) => {
      const player = / or player$/.test(m[1]!);
      const what = object(m[1]!.replace(/ or player$/, ''), b);
      if (!what?.targeted) return null;
      if (player) b.targets[b.targets.length - 1] = { what: 'any', text: m[1]!, permanentOrPlayer: true } as never;
      if (player) return null;
      return [{ type: 'choose_counter', on: what.ref }, { type: 'add_counters', what: what.ref, counter: 'chosen', amount: 1 }];
    },
  ],
  // Clockspinning-like: "For each kind of counter on target permanent, put another counter of that kind on it or remove one from it."
  // Halvar, God of Battle: "you may attach target Aura or Equipment attached to a creature you control to target creature you control."
  [
    /^(You may a|A)ttach (target (Aura or Equipment|Equipment|Aura)) attached to (a creature you control|a creature) to (target creature(?: you control)?)\.$/,
    (m, b) => {
      const host = filterOf(m[4]!.replace(/^a /, ''), b);
      const what = b.addTarget({ what: 'object', filter: { subtypes: m[3]!.split(' or '), host: host! } as ObjectFilter, text: `${m[2]} attached to ${m[4]}` });
      const to = object(m[5]!, b);
      if (!host || !to) return null;
      const effect: EffectNode = { type: 'attach', what, to: to.ref };
      return [/^You/.test(m[1]!) ? { type: 'may', effects: [effect] } : effect];
    },
  ],
  // Inspirit: "put your choice of a +1/+1 counter or two charge counters on up to one other target artifact."
  [
    /^Put your choice of (.+?) on (~|it|that \w+|(?:up to one )?(?:other |another )?target [^.]+)\.$/,
    (m, b) => {
      const kinds = counterKinds(m[1]!);
      return kinds && oneOf(kinds.map((k) => `Put ${k.n === 1 ? 'a' : k.n} ${k.kind} counter${k.n === 1 ? '' : 's'} on ${m[2]}.`), kinds.map((k) => (k.n === 1 ? `${/^[aeiou]/.test(k.kind) ? 'an' : 'a'} ${k.kind} counter` : `${k.n} ${k.kind} counters`)), b);
    },
  ],
  // Walking Sponge: "Target creature loses your choice of flying, first strike, or trample until end of turn."
  [
    /^(.+?) (gains?|loses?) your choice of ([a-z ,]+?) until end of turn\.$/,
    (m, b) => {
      const kinds = m[3]!.split(/, (?:or )?| or /);
      return oneOf(kinds.map((k) => `${m[1]} ${m[2]} ${k} until end of turn.`), kinds, b);
    },
  ],
  // CR 701.55a: "each opponent faces a villainous choice — That player discards a card, or you draw a card."
  [
    /^(?:Then e|E)ach opponent faces a villainous choice — (.+)\.$/,
    (m, b) => {
      for (const x of m[1]!.matchAll(/, or /g)) {
        const [one, two] = [m[1]!.slice(0, x.index), m[1]!.slice(x.index! + 5)];
        const read = (t: string) => {
          const c = b.clone();
          c.player = EACH;
          c.it = null;
          c.named = { ...c.named, 'that player': EACH, 'that opponent': EACH };
          const effects = effectsOf(sentence(t.replace(/^They /, 'That player ').replace(/^they /, 'that player ')), c);
          return effects?.length && c.targets.length === b.targets.length ? effects : null;
        };
        const options = [read(one), read(two)];
        if (options.every(Boolean)) return [{ type: 'for_each', players: each('opponents'), effects: [{ type: 'choose_one', villainous: true, chooser: EACH, labels: [cap(one), cap(two)], options: options as EffectNode[][] }] }];
      }
      return null;
    },
  ],
  [
    /^(Target opponent|That player|Defending player) faces a villainous choice — (.+)\.$/,
    (m, b) => {
      const who = parsePlayerRef(m[1]!.toLowerCase(), b);
      if (!who) return null;
      for (const x of m[2]!.matchAll(/, or /g)) {
        const [one, two] = [m[2]!.slice(0, x.index), m[2]!.slice(x.index! + 5)];
        const read = (t: string) => {
          const c = b.clone();
          c.player = who;
          c.named = { ...c.named, 'that player': who, 'that opponent': who };
          const effects = effectsOf(sentence(t.replace(/^They /, 'That player ').replace(/^they /, 'that player ')), c);
          return effects?.length && c.targets.length === b.targets.length ? effects : null;
        };
        const options = [read(one), read(two)];
        if (options.every(Boolean)) return [{ type: 'choose_one', villainous: true, chooser: who, labels: [cap(one), cap(two)], options: options as EffectNode[][] }];
      }
      return null;
    },
  ],
  // Liliana of the Veil: "Separate all permanents target player controls into two piles. That player sacrifices all permanents in the pile
  // of their choice."; Do or Die: "Destroy all creatures in the pile of that player's choice. They can't be regenerated."
  [
    /^Separate all (\w+) (target (?:player|opponent)|that player) controls into two piles\. (?:(?:That player|They) (sacrifices?|exiles?) all \1 in the pile of their choice|Destroy all \1 in the pile of that player's choice)\.( They can't be regenerated\.)?$/,
    (m, b) => {
      const who = parsePlayerRef(m[2]!, b);
      const filter = who && filterOf(m[1]!, b);
      if (!filter) return null;
      const theirs = { ...filter, controlledBy: who };
      const act = (what: Ref): EffectNode[] =>
        !m[3] ? [{ type: 'destroy', what, ...(m[4] ? { noRegen: true } : {}) }] : /^sac/.test(m[3]) ? [{ type: 'sacrifice', what, byController: true }] : [move(what, 'exile')];
      return [
        choose(all(theirs), { optional: true, mark: true, text: 'Choose the first pile.' }),
        { type: 'choose_one', chooser: who, piles: all(theirs), options: [act({ ref: 'picked' }), act(all({ ...theirs, notPicked: true }))] },
      ];
    },
  ],
  // The Warring Triad: "Target player adds one mana of any color."
  [
    /^(Target player|That player) adds (.+)\.$/,
    (m, b) => {
      const who = parsePlayerRef(m[1]!.toLowerCase(), b);
      const made = who && effectsOf(`Add ${m[2]}.`, b);
      return made?.every((e) => e.type === 'add_mana') ? [{ type: 'players_do', players: who, effects: made }] : null;
    },
  ],
  // Deadbridge Chant: "choose a card at random in your graveyard. If it's a creature card, put it onto the battlefield. Otherwise, put it
  // into your hand."
  [
    /^Choose a card at random in your graveyard\. If it's an? (.+? card), put it onto the battlefield\. Otherwise, put it into your hand\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      return filter && [choose(all({ zone: 'graveyard', owner: 'you' }), { amount: 1, random: true, then: [{ type: 'if', cond: { type: 'is', of: CREATED, filter } as ConditionNode, effects: [move(CREATED, 'battlefield', { under: 'you' })], else: [move(CREATED, 'hand')] }] })];
    },
  ],
  // The top card, and what becomes of it. Descendants' Path: "Reveal the top card of your library. If it's a creature card that shares a
  // creature type with a creature you control, you may cast it without paying its mana cost. If you don't cast it, put it on the bottom of
  // your library."; Rashmi: "You may cast it without paying its mana cost if it's a spell with lesser mana value. If you don't cast it, put it
  // into your hand."; Powerbalance: "… if the two spells have the same mana value."
  [
    /^(You may r|R)eveal the top card of your library\.(?: If you do, y| Y| If it's (an? .+?), y)ou may cast (?:it|that card) without paying its mana cost(?: if (it's a spell with lesser mana value|the two spells have the same mana value))?\.(?: If you don't cast it, put it (on the bottom of your library|into your hand)\.)?$/,
    (m, b) => {
      const c = b.clone();
      const filter: ObjectFilter | null = m[2] ? cards(m[2].replace(/^an? /, ''), c) : {};
      if (!filter || Boolean(m[2]) === Boolean(m[3])) return null;
      if (m[3] && b.it?.ref !== 'trigger_object') return null;
      if (m[3]) filter.manaValue = { op: /lesser/.test(m[3]) ? 'lt' : 'eq', n: manaValue({ ref: 'trigger_object' }) } as never;
      const seen: Ref = { ref: 'looked_at' };
      const effects: EffectNode[] = [
        { type: 'look_at_top', amount: 1, who: YOU, reveal: true },
        { type: 'cast_among_free', what: seen, filter, amount: 1 },
        ...(m[4] ? [m[4] === 'into your hand' ? move(seen, 'hand') : move(seen, 'library', { position: 'bottom' })] : []),
      ];
      return /^You may/.test(m[1]!) ? [{ type: 'may', effects }] : effects;
    },
  ],
  // Gathering Stone: "look at the top card of your library. If it's a card of the chosen type, you may reveal it and put it into your hand.
  // If you don't put the card into your hand, you may put it into your graveyard."
  [
    /^Look at the top card of your library\. If it's an? (.+?), you may reveal it and put it into your hand\. If you don't put (?:the|that) card into your hand, you may put it (into your graveyard|on the bottom of your library)\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      const seen: Ref = { ref: 'looked_at' };
      const other: EffectNode[] = [{ type: 'may', effects: [m[2] === 'into your graveyard' ? move(seen, 'graveyard') : move(seen, 'library', { position: 'bottom' })] }];
      return filter && [{ type: 'look_at_top', amount: 1, who: YOU, quiet: true }, { type: 'if', cond: { type: 'is', of: seen, filter } as ConditionNode, effects: [{ type: 'may_do', effects: [move(seen, 'hand')], else: other }], else: other }];
    },
  ],
  // Realms Uncharted: "Search your library for up to four land cards with different names and reveal them. An opponent chooses two of those
  // cards. Put the chosen cards into your graveyard and the rest into your hand. Then shuffle."
  [
    /^(Search your library for up to \w+ .+?) and reveal them\. An opponent chooses (\w+) of those cards\. Put the chosen cards (into your \w+) and the rest (into your \w+)(?:, then shuffle|\. Then shuffle)\.$/,
    (m, b) => {
      const found = effectsOf(`${m[1]}, reveal them, put them into your hand, then shuffle.`, b);
      const n = num(m[2]!);
      if (found?.length !== 1 || found[0]!.type !== 'search' || !n) return null;
      return [{ type: 'choose_opponent' }, { ...found[0]!, to: 'hand', divide: { chooser: { ref: 'chosen_opponent' }, count: n, chosenTo: m[3]!.slice(10), restTo: m[4]!.slice(10) } }];
    },
  ],
  // Turnabout: "Choose artifact, creature, or land. Tap all untapped permanents of the chosen type target player controls, or untap all
  // tapped permanents of that type that player controls."
  [
    /^Choose artifact, creature, or land\. Tap all untapped permanents of the chosen type target player controls, or untap all tapped permanents of that type that player controls\.$/,
    (_m, b) => {
      const who = parsePlayerRef('target player', b);
      const theirs = (t: string) => all({ types: [t], controlledBy: who } as ObjectFilter);
      const kinds = ['Artifact', 'Creature', 'Land'];
      return [{ type: 'choose_one', labels: [...kinds.map((t) => `Tap all ${t.toLowerCase()}s`), ...kinds.map((t) => `Untap all ${t.toLowerCase()}s`)], options: [...kinds.map((t) => [{ type: 'tap', what: theirs(t) }]), ...kinds.map((t) => [{ type: 'untap', what: theirs(t) }])] }];
    },
  ],
  // Browbeat: "Any player may have ~ deal 5 damage to them. If no one does, target player draws three cards."; Desecration Demon: "any opponent may
  // sacrifice a creature of their choice. If a player does, tap ~ and put a +1/+1 counter on it." — each of them in turn order may (CR 101.4), and
  // what follows happens once.
  [
    /^Any (player|opponent) may ([^.]+)\. If (a player does|a player does either|they do|no one does|no player does), (.+)$/s,
    (m, b) => {
      const theirs = m[2]!.split(/ or (?=have |sacrifice |pay |discard )/).map((x) => asThey(x, b));
      if (theirs.some((x) => !x?.length)) return null;
      const does = theirs.length === 1 ? theirs[0]! : [{ type: 'choose_one', feasibleOnly: true, labels: m[2]!.split(/ or (?=have |sacrifice |pay |discard )/).map(cap), options: theirs as EffectNode[][] }];
      const effects = effectsOf(cap(m[4]!), b);
      if (!effects?.length) return null;
      const cond = { type: 'amount', amount: { kind: 'accepted_this_way' }, op: 'ge', n: 1 } as ConditionNode;
      return [
        { type: 'opponents_may', effects: does, ...(m[1] === 'player' ? { everyone: true } : {}) },
        /^no /.test(m[3]!) ? { type: 'if', cond, effects: [], else: effects } : { type: 'if', cond, effects },
      ];
    },
  ],
  // Xantcha, Sleeper Agent: "~'s controller loses 2 life and you draw a card."; Soul Ransom: "~'s controller sacrifices it, then draws two cards."
  // (Whoever activated it is "you".)
  [
    /^(?:~|This Aura)'s controller (?:loses (\d+) life and you draw a card|sacrifices it, then draws (\w+) cards)\.$/,
    (m) => {
      const who: Ref = { ref: 'controller_of', of: { ref: 'self' } };
      if (m[1]) return [{ type: 'lose_life', amount: Number(m[1]), who }, { type: 'draw', amount: 1, who: YOU }];
      const n = num(m[2]!);
      return n ? [{ type: 'sacrifice', what: { ref: 'self' }, byController: true }, { type: 'draw', amount: n, who }] : null;
    },
  ],
  // Zodiark, Vona's Hunger: "each player sacrifices half the creatures they control of their choice, rounded up."
  [
    /^(Each player|Each opponent|Target player|Target opponent) sacrifices half the (.+?) they control(?: of their choice)?, rounded (up|down)\.$/,
    (m, b) => {
      const filter = filterOf(m[2]!, b);
      const one = parsePlayerRef(m[1]!.toLowerCase(), b);
      if (!filter || !one) return null;
      const whose = /^Each/.test(m[1]!) ? EACH : one;
      return [{ type: 'sacrifice_choice', who: one, filter, amount: { kind: 'count', filter: { ...filter, controlledBy: whose }, half: m[3] } as never }];
    },
  ],
  // Another Round: "Exile any number of creatures you control, then return them to the battlefield under their owner's control. Then repeat
  // this process X more times."
  [
    /^Exile any number of (.+? you control), then return them to the battlefield under their owner's control\.( Then repeat this process X more times\.)?$/,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      if (!filter) return null;
      const once: EffectNode[] = [choose(all(filter), { optional: true, then: [move(CREATED, 'exile'), move(MOVED, 'battlefield')] })];
      return m[2] ? [...once, { type: 'repeat', times: 'X', effects: once }] : once;
    },
  ],
  // The Legend of Yangchen: "Starting with you, each player chooses up to one permanent with mana value 3 or greater from among permanents
  // your opponents control. Exile those permanents."
  [
    /^Starting with you, each player chooses (up to one|an?) (.+?) from among (?:the )?permanents your opponents control\. (Destroy|Exile) those permanents\.$/,
    (m, b) => {
      const filter = filterOf(m[2]!, b);
      if (!filter || filter.controller) return null;
      const those: Ref = { ref: 'picked' };
      return [{ type: 'for_each', players: each('each', { from: 'you' }), effects: [choose(all({ ...filter, controller: 'opponent' }), { amount: 1, ...(m[1] === 'up to one' ? { optional: true } : {}), chooser: EACH, mark: true })] }, m[3] === 'Destroy' ? { type: 'destroy', what: those } : move(those, 'exile')];
    },
  ],
  // Ghost Vacuum: "Put each creature card exiled with this artifact onto the battlefield under your control with a flying counter on it."
  [
    /^Put (?:each|all) (.+? cards?) exiled with ~ onto the battlefield under your control(?: with an? (\w+) counter on (?:it|them))?\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      return filter && [move(all({ ...filter, zone: 'exile', exiledWithSource: true }), 'battlefield', { under: 'you', ...(m[2] ? { counters: { [m[2]]: 1 } } : {}) })];
    },
  ],
  // Rottenmouth Viper: "Then for each blight counter on it, each opponent loses 4 life unless that player …"
  [
    /^(?:Then f|F)or each (.+? counter on (?:it|~)), ([^.]+)\.$/,
    (m, b) => {
      const times = parseForEach(m[1]!, b);
      const effects = times && effectsOf(sentence(m[2]!), b);
      return effects?.length && !b.targets.length ? [{ type: 'repeat', times, effects }] : null;
    },
  ],
  // Light-Paws: "search your library for an Aura card with mana value less than or equal to that Aura …, put that card onto the battlefield
  // attached to ~, then shuffle."
  [
    /^(You may s|S)earch your library(?: and\/or graveyard)? for (an? .+?), put (?:that card|it) onto the battlefield attached to (~|that creature|a creature you control), then shuffle\.$/,
    (m, b) => {
      const what = m[2]!.replace(/(less than or equal to that \w+)(?='| |$)(?!'s)/, "$1's mana value");
      const to = m[3] === 'a creature you control' ? null : object(m[3]!, b);
      if (/ and\/or graveyard/.test(m[0]!) || !to) return null;
      const found = effectsOf(`Search your library for ${what}, reveal it, put it into your hand, then shuffle.`, b);
      if (found?.length !== 1 || found[0]!.type !== 'search') return null;
      const effect: EffectNode = { ...found[0]!, to: 'library', then: [move(CREATED, 'battlefield', { under: 'you', attachTo: to.ref })] };
      return [/^You/.test(m[1]!) ? { type: 'may', effects: [effect] } : effect];
    },
  ],
  // Redoubled Stormsinger: "for each creature token you control that entered this turn, create a tapped and attacking token that's a copy of
  // that token."; Doppelgang: "For each of X target permanents, create X tokens that are copies of that permanent."
  [
    /^For each (of (?:X|\w+) target [^,]+|[^,.]+), create (an?|X|\w+) (tapped and attacking )?tokens? (?:that's a copy|that are copies) of (?:that \w+|it)(, except [^.]+)?\.$/,
    (m, b) => {
      const targets = /^of (.+)$/.exec(m[1]!);
      const what = targets ? object(targets[1]!, b)?.ref : filterOf(m[1]!, b);
      if (!what) return null;
      const from: Ref = targets ? (what as Ref) : all(what as ObjectFilter);
      const amount = /^an?$/.test(m[2]!) ? 1 : m[2] === 'X' ? 'X' : num(m[2]!);
      const like = m[4] ? effectsOf(`Create a token that's a copy of ~${m[4]}.`, b) : [];
      if (amount === null || !like || (m[4] && (like.length !== 1 || like[0]!.type !== 'create_token'))) return null;
      createdTokens(b);
      b.named['them'] = CREATED;
      return [{ type: 'create_token', amount, copyOf: from, copyEach: true, who: YOU, ...(m[3] ? { tapped: true, attacking: true } : {}), ...(like[0]?.except ? { except: like[0].except } : {}) }];
    },
  ],
  // Nuclear Fallout: "Each creature gets twice -X/-X until end of turn."
  [
    /^Each (\w+) gets twice -X\/-X until end of turn\.$/,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      const n = { kind: 'x', times: -2 };
      return filter && [{ type: 'modify', what: all(filter), until: 'eot', power: n, toughness: n }];
    },
  ],
  // Stargaze: "Look at twice X cards from the top of your library. Put X cards from among them into your hand and the rest into your
  // graveyard."
  [
    /^Look at twice X cards from the top of your library\. Put X cards from among them into your hand and the rest into your graveyard\.$/,
    () => [{ type: 'dig', amount: { kind: 'x', times: 2 } as never, take: 'X' as never, to: 'hand', rest: 'graveyard' }],
  ],
  // Assault Suit: "you may have that player gain control of equipped creature until end of turn. If you do, untap it."
  [
    /^You may have that player gain control of (equipped creature|~) until end of turn\. If you do, (.+)$/s,
    (m, b) => {
      const what: Ref = m[1] === '~' ? { ref: 'self' } : { ref: 'attached' };
      const c = b.clone();
      c.it = what;
      const then = b.player && effectsOf(m[2], c);
      return then && [{ type: 'may_do', effects: [{ type: 'gain_control', what, to: b.player, until: 'eot' }], then } as EffectNode];
    },
  ],
  // Shuri: "Target artifact you control becomes a copy of a second target artifact you control until end of turn, except it isn't legendary."
  [
    /^(Target .+?) becomes a copy of (?:a second|another) (target .+?) until end of turn(, except .+)?\.$/,
    (m, b) => {
      const what = object(m[1]!.toLowerCase(), b);
      const made = what && effectsOf(`Create a token that's a copy of ${m[2]}${m[3] ?? ''}.`, b);
      const other = made?.length === 1 && made[0]!.type === 'create_token' ? made[0]! : null;
      if (!other?.copyOf || b.targets.length !== 2) return null;
      delete (b.targets[1]!.filter as ObjectFilter).other;
      return [{ type: 'become_copy', what: what!.ref, of: other.copyOf, until: 'eot', ...(other.except ? { except: other.except } : {}) } as EffectNode];
    },
  ],
  // Mirror March: "For each flip you won, create a token that's a copy of that creature."
  [
    /^For each flip you (won|lost), ([^.]+)\.$/,
    (m, b) => {
      const effects = effectsOf(sentence(m[2]!), b);
      const times = { kind: 'flips_won', ...(m[1] === 'lost' ? { lost: true } : {}) } as never;
      if (effects?.length === 1 && effects[0]!.type === 'create_token' && effects[0]!.amount === 1) return [{ ...effects[0]!, amount: times }];
      return effects?.length ? [{ type: 'repeat', times, effects }] : null;
    },
  ],
  // Neheb: "you may discard any number of cards. If you do, draw that many cards and add that much {R}."
  [
    /^You may discard any number of cards\. If you do, draw that many cards(?: and add that much \{([WUBRGC])\})?\.$/,
    (m) => {
      const n = { kind: 'discarded_this_way' } as never;
      return [{ type: 'discard', anyNumber: true, amount: 0, who: YOU }, { type: 'draw', amount: n, who: YOU }, ...(m[1] ? [{ type: 'add_mana', options: [[m[1]]], times: n } as EffectNode] : [])];
    },
  ],
  // Vivien: "For as long as it remains exiled, you may cast it if it's a creature spell."
  [
    /^You may (?:look at that card and you may )?cast it for as long as it remains exiled if it's an? (\w+) spell\.$/,
    (m, b) => {
      const filter = cards(`${m[1]} card`, b);
      return filter && b.card ? [{ type: 'grant_play', what: b.card, mode: 'cast', until: 'exiled', filter }] : null;
    },
  ],
  // Scavenger's Talent: "you may sacrifice three other nonland permanents. If you do, …"
  [
    /^You may sacrifice (\w+) other (.+?)\. If you do, (.+)$/s,
    (m, b) => {
      const amount = num(m[1]!);
      const filter = amount && filterOf(m[2]!, b);
      const then = filter && effectsOf(m[3], b);
      return then ? [{ type: 'may_do', effects: [{ type: 'sacrifice_choice', who: YOU, filter: { ...filter, other: true }, amount }], then }] : null;
    },
  ],
  // Elder Brain: "exile all cards from that player's hand. That player draws that many cards."
  [
    /^Exile all cards from (that player's|target player's|your) hand\.(?: (?:That player|You) draws? that many cards\.)?$/,
    (m, b) => {
      const who = m[1] === 'your' ? YOU : parsePlayerRef(m[1]!.replace(/'s$/, ''), b);
      if (!who) return null;
      const out = move(all({ zone: 'hand', ownedBy: who }), 'exile');
      return /draws? that many/.test(m[0]!) ? [out, { type: 'draw', amount: { kind: 'moved_this_way', how: 'exiled' } as never, who }] : [out];
    },
  ],
  // Aang's Journey: "Search your library for a basic land card. If this spell was kicked, instead search your library for a basic land card
  // and a Shrine card. Reveal those cards, put them into your hand, then shuffle."
  [
    /^Search your library for (an? .+? card)\. If this spell was kicked, instead search your library for \1 and (an? .+? card)\. Reveal those cards, put them into your hand, then shuffle\.$/,
    (m, b) => {
      const one = effectsOf(`Search your library for ${m[1]}, reveal it, put it into your hand, then shuffle.`, b);
      const two = cards(m[2]!.replace(/^an? /, ''), b);
      if (one?.length !== 1 || one[0]!.type !== 'search' || !two) return null;
      const { filter } = one[0]! as { filter?: ObjectFilter };
      return [{ type: 'if', cond: { type: 'kicked' } as ConditionNode, effects: [{ ...one[0]!, filter: undefined, filters: [filter, { ...two, zone: 'library', owner: 'you' }], amount: 2 } as never], else: one }];
    },
  ],
  // Teferi, Temporal Pilgrim: "Target opponent chooses a permanent they control and returns it to its owner's hand. Then they shuffle each
  // nonland permanent they control into its owner's library."
  [
    /^(Target opponent|That player|Target player) chooses (an? .+?) they control and returns it to its owner's hand\. Then they shuffle each (.+?) they control into its owner's library\.$/,
    (m, b) => {
      const who = parsePlayerRef(m[1]!.toLowerCase(), b);
      const [one, rest] = [filterOf(m[2]!.replace(/^an? /, ''), b), filterOf(m[3]!, b)];
      return who && one && rest ? [choose(all({ ...one, controlledBy: who }), { amount: 1, chooser: who, then: [move(CREATED, 'hand')] }), move(all({ ...rest, controlledBy: who }), 'library', { position: 'shuffle' })] : null;
    },
  ],
  // Dalkovan Encampment: "Whenever you attack this turn, create two … . Sacrifice them at the beginning of the next end step."
  [
    /^(Whenever [^.,"]+?) this turn, ([^.]+\. .+)$/s,
    (m, b) => {
      const read = b.env.parseAbilities?.(`${m[1]}, ${m[2]}`, b.env.faceName, b.env.typeLine);
      const [ability] = read?.abilities ?? [];
      if (!ability || read!.abilities.length !== 1 || read!.unparsed.length || read!.keywords.length || ability.kind !== 'triggered' || ability.manual || ability.targets?.length) return null;
      return [{ type: 'turn_trigger', until: 'eot', ability: ability as never }];
    },
  ],
  // Canopy Gargantuan: "put a number of +1/+1 counters on each other creature you control equal to that creature's toughness."
  [
    /^Put a number of (\S+) counters on each (.+?) equal to (?:its|that creature's) (power|toughness|mana value)\.$/,
    (m, b) => {
      const filter = filterOf(m[2]!, b);
      const it: Ref = { ref: 'affected' };
      return filter && [{ type: 'for_each', objects: all(filter), effects: [{ type: 'add_counters', what: it, counter: m[1]!, amount: { kind: 'stat', stat: m[3] === 'mana value' ? 'mana_value' : m[3], of: it } as never }] }];
    },
  ],
  // Phyresis Outbreak: "each creature your opponents control gets -1/-1 until end of turn for each poison counter its controller has."
  [
    /^(?:Then e|E)ach (.+?) gets ([+-]\d+)\/([+-]\d+) until end of turn for each (\w+) counter its controller has\.$/,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      const it: Ref = { ref: 'affected' };
      if (!filter || m[4] !== 'poison') return null;
      const n = (times: string) => ({ kind: 'counters', of: { ref: 'controller_of', of: it }, counter: m[4], times: Number(times) });
      return [{ type: 'for_each', objects: all(filter), effects: [{ type: 'modify', what: it, until: 'eot', power: n(m[2]!) as never, toughness: n(m[3]!) as never }] }];
    },
  ],
  // Professor Onyx: "Each opponent may discard a card. If they don't, they lose 3 life. Repeat this process six more times."
  [
    /^(.+\.) Repeat this process (\w+) more times?\.$/s,
    (m, b) => {
      const times = num(m[2]!);
      const effects = times === null ? null : effectsOf(m[1], b);
      return effects && !b.targets.length ? [{ type: 'repeat', times: times! + 1, effects }] : null;
    },
  ],
  [
    /^(Each opponent|Each player|Each other player) may (discard a card|sacrifice (?:a|an) [^.]+?|pay \d+ life)\. (?:If (?:they|a player|that player) (?:don't|doesn't)|Each (?:opponent|player) who doesn't), ?(?:they|that player)? ?(.+)\.$/,
    (m, b) => {
      const who = parsePlayerRef(m[1]!.toLowerCase(), b);
      const read = (text: string) => effectsOf(`${text}.`, Object.assign(b.clone(), { it: null, player: null }));
      const action = who && read(cap(m[2]!));
      const effects = action && read(`You ${m[3]!.replace(/^loses\b/, 'lose')}`);
      return effects ? [{ type: 'unless_does', perPlayer: who, actions: [action], effects }] : null;
    },
  ],
  // Selvala, Explorer Returned: "Parley — Each player reveals the top card of their library. For each nonland card revealed this way, add
  // {G} and you gain 1 life. Then each player draws a card."
  [
    /^Each player reveals the top card of their library\.$/,
    () => [{ type: 'look_at_top', amount: 1, who: each('each'), reveal: true }],
  ],
  [
    /^For each (.+? card) revealed this way, ([^.]+)\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      if (!filter || b.cards?.ref !== 'looked_at') return null;
      const effects = effectsOf(`${cap(m[2]!)}.`, b);
      const n: AmountExpr = { kind: 'count_of', of: b.cards, filter } as never;
      return effects && [{ type: 'repeat', times: n, effects }];
    },
  ],
  // The Last Agni Kai: "Target creature you control fights target creature an opponent controls. If the creature the opponent controls is
  // dealt excess damage this way, add that much {R}."
  [
    /^(Target creature you control fights target creature [^.]+)\. If the creature the opponent controls is dealt excess damage this way, add that much \{([WUBRGC])\}\.$/,
    (m, b) => {
      const fight = effectsOf(`${m[1]}.`, b);
      return fight && [...fight, { type: 'add_mana', options: [[m[2]!]], times: { kind: 'excess_this_way' } }];
    },
  ],
  // Sunforger: "Search your library for a red or white instant card with mana value 4 or less and cast that card without paying its mana
  // cost. Then shuffle."
  [
    /^Search your library for (an? .+? card(?: with [^.]+?)?) and cast (?:that card|it) without paying its mana cost\. Then shuffle\.$/,
    (m, b) => {
      const found = effectsOf(`Search your library for ${m[1]}, exile it, then shuffle.`, b);
      if (found?.[0]?.type !== 'search') return null;
      const { filter } = found[0] as { filter?: ObjectFilter };
      return [{ type: 'search', filter, amount: 1, upTo: true, to: 'library', then: [{ type: 'cast_among_free', what: CREATED, amount: 1 }] }];
    },
  ],
  // Brudiclad: "Then you may choose a token you control. If you do, each other token you control becomes a copy of that token."
  [
    /^(?:Then y|Y)ou may choose (an? [^.]+?)\. If you do, each other ([^.]+?) becomes a copy of that (?:token|creature|permanent)\.$/,
    (m, b) => {
      const one = filterOf(m[1]!.replace(/^an? /, ''), b);
      const others = filterOf(m[2]!, b);
      return one && others ? [choose(all(one), { amount: 1, optional: true, then: [{ type: 'become_copy', what: all({ ...others, otherThan: { ref: 'chosen_object' } }), of: { ref: 'chosen_object' } }] })] : null;
    },
  ],
  // Dragonhawk: "At the beginning of your next end step, ~ deals 2 damage to each opponent for each of those cards that are still exiled."
  [
    /^At the beginning of (your|the) next end step, ~ deals (\w+) damage to (each opponent|any target) for each of those cards that(?: are|'s) still exiled\.$/,
    (m, b) => {
      const n = num(m[2]!);
      if (n === null || b.cards?.ref !== 'moved_onto' || m[3] !== 'each opponent') return null;
      const amount = { kind: 'count_of', of: MOVED, filter: { zone: 'exile' }, ...(n > 1 ? { times: n } : {}) };
      return [{ type: 'delayed', step: 'end', ...(m[1] === 'your' ? { whose: 'you' } : {}), effects: [{ type: 'deal_damage', amount, to: each('opponents') }] }];
    },
  ],
  // Mimic Vat: "return each other card exiled with this artifact to its owner's graveyard." is a sentence of its own.
  [
    /^You may exile that card\. If you do, return each other card exiled with ~ to its owner's graveyard\.$/,
    (_m, b) => (b.it?.ref === 'trigger_object' ? [{ type: 'may_do', effects: [move(b.it, 'exile')], then: [move({ ref: 'all', filter: { zone: 'exile', exiledWithSource: true, otherThan: MOVED } } as Ref, 'graveyard')] }] : null),
  ],
  // "Create a token that's a copy of a card exiled with this artifact."
  [
    /^Create a token that's a copy of (?:a|one of the) cards? exiled with ~(, except [^.]+)?\.(?: (.+))?$/s,
    (m, b) => {
      const made = effectsOf(`Create a token that's a copy of the exiled card${m[1] ?? ''}.`, b);
      if (made?.length !== 1 || made[0]!.type !== 'create_token') return null;
      const rest = m[2] ? effectsOf(m[2], b) : [];
      return rest && [choose({ ref: 'exiled_with' }, { amount: 1, then: [{ ...made[0]!, copyOf: { ref: 'chosen_object' } }, ...rest] })];
    },
  ],
  // Druid of Purification: "starting with you, each player may choose an artifact or enchantment you don't control. Destroy each
  // permanent chosen this way."
  [
    /^Starting with you, each player may choose (an? [^.]+?)\. (Destroy|Exile|Sacrifice) each permanent chosen this way\.$/,
    (m, b) => {
      const filter = filterOf(m[1]!.replace(/^an? /, ''), b);
      if (!filter) return null;
      const act: EffectNode = m[2] === 'Destroy' ? { type: 'destroy', what: { ref: 'picked' } } : move({ ref: 'picked' } as Ref, 'exile');
      return m[2] === 'Sacrifice' ? null : [{ type: 'for_each', players: each('each', { from: 'you' }), effects: [choose(all(filter), { amount: 1, optional: true, chooser: EACH, mark: true })] }, act];
    },
  ],
  // The Eternal Wanderer: "For each player, choose a creature that player controls. Each player sacrifices all creatures they control not
  // chosen this way."; Tragic Arrogance: "For each player, you choose from among the permanents that player controls an artifact, a
  // creature, an enchantment, and a planeswalker. Then each player sacrifices all other nonland permanents they control."
  [
    /^For each player, choose (an? \w+) that player controls\. Each player sacrifices all (\w+) they control not chosen this way\.$/,
    (m, b) => {
      const one = filterOf(m[1]!.replace(/^an? /, ''), b);
      const rest = filterOf(m[2]!, b);
      return one && rest ? [{ type: 'for_each', players: each('each'), effects: [choose(all({ ...one, controlledBy: EACH }), { amount: 1, mark: true })] }, { type: 'sacrifice', what: all({ ...rest, notPicked: true }), byController: true }] : null;
    },
  ],
  [
    /^For each player, you choose from among the permanents that player controls (an? .+)\. Then each player sacrifices all other (.+?) they control\.$/,
    (m, b) => {
      const kinds = m[1]!.replace(/,? and /, ', ').split(/, /).map((w) => filterOf(w.replace(/^an? /, ''), b));
      const rest = filterOf(m[2]!, b);
      if (!rest || kinds.some((k) => !k)) return null;
      return [
        { type: 'for_each', players: each('each'), effects: kinds.map((k) => choose(all({ ...k!, controlledBy: EACH }), { amount: 1, mark: true })) },
        { type: 'sacrifice', what: all({ ...rest, notPicked: true }), byController: true },
      ];
    },
  ],
  // Seize the Spotlight: "For each player who chose fame, gain control of a creature that player controls until end of turn. Untap those
  // creatures and they gain haste until end of turn."
  [
    /^For each (?:player|opponent) who chose (\w+), gain control of an? (\w+) that player controls until end of turn\. Untap those \w+ and they gain haste until end of turn\.$/,
    (m, b) => {
      const one = filterOf(m[2]!, b);
      const those = { ref: 'picked' } as const;
      if (!b.votes.includes(m[1]!) || !one) return null;
      return [
        { type: 'for_each', players: each('each', { said: m[1] }), effects: [choose(all({ ...one, controlledBy: EACH }), { amount: 1, mark: true })] },
        { type: 'gain_control', what: those, until: 'eot' },
        { type: 'untap', what: those },
        { type: 'modify', what: those, until: 'eot', keywords: [{ id: 'haste' }] },
      ] as EffectNode[];
    },
  ],
  // Ardenn-like: "You may attach any number of Equipment you control to target creature." (each of them one it can be attached to)
  [
    /^You may attach any number of ((?:Auras|Equipment)(?: and (?:Auras|Equipment))?) you control to (target [^.]+|~)\.$/,
    (m, b) => {
      const to = object(m[2]!, b);
      const subtypes = m[1]!.split(' and ').map((w) => w.replace(/s$/, ''));
      return to && [choose(all({ subtypes, controller: 'you' }), { optional: true, then: [{ type: 'attach', what: CREATED, to: to.ref, all: true }] })];
    },
  ],
  // World at War: "After the second main phase this turn, there's an additional combat phase followed by an additional main phase. At the
  // beginning of that combat, untap all creatures that attacked this turn."
  [
    /^After (?:the second main phase this turn|this main phase), there(?:'s| is) an additional combat phase followed by an additional main phase\. At the beginning of that combat, (.+)\.$/,
    (m, b) => {
      const begin = effectsOf(`${cap(m[1]!)}.`, b);
      return begin && !b.targets.length ? [{ type: 'extra_combat', main: true, begin }] : null;
    },
  ],
  // Tamiyo, Field Researcher: "Choose up to two target creatures. Until your next turn, whenever either of those creatures deals combat
  // damage, you draw a card."
  [
    /^Choose (up to two target creatures)\. (Until your next turn|Until end of turn), whenever either of those creatures deals combat damage, (.+)\.$/,
    (m, b) => {
      const those = object(m[1]!, b);
      const effects = those && effectsOf(`${cap(m[3]!)}.`, b);
      return effects && [{ type: 'turn_trigger', until: /^Until your/.test(m[2]!) ? 'your_next_turn' : 'eot', ability: { kind: 'triggered', text: cap(m[0]!.replace(/^[^.]+\. /, '')), trigger: { type: 'deals_damage', subject: those.ref, combat: true }, effects } }];
    },
  ],
  // Tinybones, Bauble Burglar: "exile it from their graveyard with a stash counter on it."
  [/^Exile (?:it|that card) from (?:their|its owner's|that player's) graveyard with an? (\w+) counter on it\.$/, (m, b) => (b.it && b.it.ref !== 'self' ? [move(b.it, 'exile', { counters: { [m[1]!]: 1 } })] : null)],
  // Angel of Destiny: "each player this creature attacked this turn loses the game."
  // Consuming Tide: "Each player chooses a nonland permanent they control. Return all nonland permanents not chosen this way to their
  // owners' hands."
  [
    /^Each player chooses (an?|two|three) ([^.]+?) they control\. (Return all|Exile all|Destroy all|Destroy the rest|Exile the rest) ?(?:(?:other )?([^.]+?) not chosen this way)?( to their owners' hands)?\.$/,
    (m, b) => {
      const amount = /^an?$/.test(m[1]!) ? 1 : num(m[1]!);
      const one = filterOf(m[2]!, b);
      const rest = m[4] ? filterOf(m[4], b) : one;
      if (!one || !rest || amount === null || /^Return/.test(m[3]!) !== Boolean(m[5])) return null;
      const what = all({ ...rest, notPicked: true } as ObjectFilter);
      return [
        { type: 'for_each', players: each('each'), effects: [choose(all({ ...one, controlledBy: EACH }), { amount, chooser: EACH, mark: true })] },
        /^Return/.test(m[3]!) ? move(what, 'hand') : /^Exile/.test(m[3]!) ? move(what, 'exile') : { type: 'destroy', what },
      ];
    },
  ],
  // Oblivion Sower: "you may put any number of land cards that player owns from exile onto the battlefield under your control."
  [
    /^(?:Then y|Y)ou may put (any number of|an?) (.+? cards?) that player owns from exile onto the battlefield under your control\.$/,
    (m, b) => {
      const filter = cards(m[2]!, b);
      return filter && b.player ? [choose(all({ ...filter, zone: 'exile', ownedBy: b.player }), { ...(m[1] === 'any number of' ? {} : { amount: 1 }), optional: true, then: [move(CREATED, 'battlefield', { under: 'you' })] })] : null;
    },
  ],
  // Arcane Bombardment: "exile an instant or sorcery card at random from your graveyard. Then copy each card exiled with this
  // enchantment. You may cast any number of the copies without paying their mana costs."
  [
    /^Exile an? ((?:.+? )?card) at random from (your graveyard|each opponent's graveyard|that player's graveyard)\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b) ?? (m[1] === 'card' ? {} : null);
      if (!filter) return null;
      const from = (who: Ref) => choose(all({ ...filter, zone: 'graveyard', ownedBy: who }), { amount: 1, random: true, mark: true });
      if (m[2] === "each opponent's graveyard") return [{ type: 'for_each', players: each('opponents'), effects: [from(EACH)] }, move({ ref: 'picked' } as Ref, 'exile')];
      const who = m[2] === 'your graveyard' ? YOU : b.player;
      return who && [choose(all({ ...filter, zone: 'graveyard', ownedBy: who }), { amount: 1, random: true, then: [move(CREATED, 'exile')] })];
    },
  ],
  [
    /^(?:Then c|C)opy (each card exiled with ~|the exiled card|it|that card|those cards|each of those cards)\. You may cast (?:any number of )?(?:the cop(?:y|ies)|them|it) without paying (?:its|their) mana costs?\.$/,
    (m, b) => {
      const what = /exiled with|^the exiled/.test(m[1]!) && !(b.card && /^the exiled/.test(m[1]!)) ? ({ ref: 'exiled_with' } as Ref) : /^(?:it|that card|the exiled card)$/.test(m[1]!) ? b.card : b.cards;
      return what && [{ type: 'cast_copy_of', what }];
    },
  ],
  // Plargg and Nassari: "An opponent chooses a nonland card exiled this way."
  [
    /^An opponent chooses (one of (?:those cards|them)|an? (.+? card) (?:(?:exiled|revealed) this way|from among them))\.$/,
    (m, b) => {
      const filter = m[2] ? cards(m[2], b) : {};
      if (!b.cards || !filter) return null;
      return [{ type: 'choose_opponent' }, choose(b.cards, { ...(Object.keys(filter).length ? { filter } : {}), amount: 1, chooser: { ref: 'chosen_opponent' }, mark: true })];
    },
  ],
  // Tinybones, the Pickpocket: "you may cast target nonland permanent card from that player's graveyard, and mana of any type can be spent
  // to cast that spell."
  [
    /^You may cast (target .+? card (?:from|in) (?:that player's|an opponent's|your) graveyard)(, and mana of any type can be spent to cast (?:that spell|it))?\.$/,
    (m, b) => {
      const what = object(m[1]!.replace(/ from (that|an|your)/, ' in $1'), b);
      return what?.targeted ? [{ type: 'cast_paid', what: what.ref, ...(m[2] ? { anyColor: 'type' } : {}) }] : null;
    },
  ],
  // Akiri: "You may unattach an Equipment from a creature you control. If you do, tap that creature and it gains indestructible until end
  // of turn."
  [
    /^You may unattach an Equipment from a creature you control\. If you do, (.+)$/s,
    (m, b) => {
      const c = b.clone();
      c.it = { ref: 'was_attached' } as never;
      const then = effectsOf(m[1], c);
      return then && [choose(all({ subtypes: ['Equipment'], host: { types: ['Creature'], controller: 'you' } } as ObjectFilter), { amount: 1, optional: true, then: [{ type: 'unattach', what: CREATED }, ...then] })];
    },
  ],
  // "This turn"/"until end of turn" rules said whole: Walk-In Closet: "you may cast spells from your graveyard this turn, and if a card
  // would be put into your graveyard from anywhere this turn, exile it instead."
  [
    /^(?:Until end of turn, y|Y)ou may (cast (.*?)spells|play lands and cast spells) from (your graveyard|any graveyard)(?: this turn)?(?:, and if a card would be put into your graveyard from anywhere this turn, exile it instead|\. If a (?:spell|card) (?:cast|played) this way would be put into a graveyard(?: this turn)?, exile it instead)?\.$/,
    (m, b) => {
      const filter = m[2]?.trim() ? cards(`${m[2].trim().replace(/ and /g, ' or ')} cards`, b) : {};
      if (!filter || m[3] !== 'your graveyard') return null;
      const lands = /^play/.test(m[1]!);
      const own = /into your graveyard from anywhere/.test(m[0]!);
      const rule = { kind: 'static', text: 'You may cast spells from your graveyard.', effect: { type: 'graveyard_cast', filter, ...(lands ? { lands: true } : {}), ...(/cast this way/.test(m[0]!) ? { exileOnLeave: true } : {}) } };
      const instead = { kind: 'static', text: 'If a card would be put into your graveyard from anywhere, exile it instead.', effect: { type: 'exile_instead', owner: 'you' } };
      return [{ type: 'standing_rule', until: 'eot', text: cap(m[0]!), abilities: own ? [rule, instead] : [rule] }];
    },
  ],
  // Cosmic Intervention: "If a permanent you control would be put into a graveyard from the battlefield this turn, exile it instead. Return
  // it to the battlefield under its owner's control at the beginning of the next end step."
  [
    /^(If [^.]+? would (?:die|be put into a graveyard from the battlefield)) this turn, (exile it instead\. Return it to the battlefield [^.]+ at the beginning of the next end step\.)$/,
    (m, b) => {
      const read = b.env.parseAbilities?.(`${m[1]}, ${m[2]}`, b.env.cardName, 'Enchantment');
      if (!read || read.unparsed.length || read.keywords.length || read.abilities.length !== 1) return null;
      return [{ type: 'standing_rule', until: 'eot', text: m[0]!, abilities: read.abilities }];
    },
  ],
  // Gwenom: "until end of turn, you may look at the top card of your library any time and you may play cards from the top of your library.
  // If you cast a spell this way, pay life equal to its mana value rather than pay its mana cost."
  [
    /^Until end of turn, you may look at the top card of your library any time and you may play cards from the top of your library\.( If you cast a spell this way, pay life equal to its mana value rather than pay its mana cost\.)?$/,
    (m) => [{
      type: 'standing_rule',
      until: 'eot',
      text: m[0]!,
      abilities: [
        { kind: 'static', text: 'You may look at the top card of your library any time.', effect: { type: 'player_rule', who: 'you', rule: 'look_at_top' } },
        { kind: 'static', text: 'You may play cards from the top of your library.', effect: { type: 'top_permission', lands: true, spells: {}, ...(m[1] ? { lifeCost: true } : {}) } },
      ],
    }],
  ],
  // Perch Protection: "all permanents you control phase out, and until your next turn, your life total can't change and you gain protection
  // from everything."
  [
    /^All permanents you control phase out, and (until your next turn, your life total can't change and you gain protection from everything)\.$/,
    (_m, b) => {
      const rest = effectsOf('Until your next turn, your life total can\'t change and you gain protection from everything.', b);
      return rest && [...rest, { type: 'phase_out', what: all({ controller: 'you' }) }];
    },
  ],
  // Reckless Handling: "… then discard a card at random. If an artifact card was discarded this way, ~ deals 2 damage to each opponent."
  [
    /^If an? (.+? card) was discarded this way, ([^.]+)\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      const effects = filter && effectsOf(`${m[2]}.`, b);
      return effects && [{ type: 'if', cond: { type: 'amount', amount: { kind: 'discarded_this_way', filter }, op: 'ge', n: 1 }, effects }];
    },
  ],
  // Kindred Summons: "Choose a creature type. Reveal cards from the top of your library until you reveal X creature cards of the chosen
  // type, where X is the number of creatures you control of that type. Put those cards onto the battlefield, then shuffle the rest of the
  // revealed cards into your library."
  [
    /^Choose a creature type\. Reveal cards from the top of your library until you reveal X creature cards of the chosen type, where X is the number of creatures you control of that type\. Put those cards onto the battlefield, then shuffle the rest of the revealed cards into your library\.$/,
    () => {
      const ofType: ObjectFilter = { types: ['Creature'], subtypesChosenThisWay: true };
      return [
        { type: 'choose_value', choice: 'creature_type', each: true, scope: 'you' },
        { type: 'exile_until', who: YOU, filter: ofType, amount: { kind: 'count', filter: { ...ofType, controller: 'you' } }, reveal: true },
        move(CREATED, 'battlefield', { under: 'you' }),
        move({ ref: 'looked_at' }, 'library', { position: 'shuffle' }),
      ];
    },
  ],
  // "Put those cards onto the battlefield tapped and the rest on the bottom of your library in a random order."; "Put all creature cards
  // revealed this way into your hand and the rest …": the cards looked for, and the others.
  [
    /^Put (?:those(?: [a-z]+)? cards|that card|all [a-z]+ cards revealed this way|the revealed [a-z]+ cards) (onto the battlefield|into your hand|into your graveyard)( tapped)?(?:,)? (?:and|then put|then shuffle) the rest (?:of the revealed cards )?(?:(on the bottom of your library in (?:a random|any) order)|(into your (graveyard|hand|library)))\.$/,
    (m, b) => {
      if (b.card?.ref !== 'created' || b.cards?.ref !== 'looked_at') return null;
      const to = /battlefield/.test(m[1]!) ? 'battlefield' : /hand/.test(m[1]!) ? 'hand' : 'graveyard';
      const rest = m[3] ? move(b.cards, 'library', / any order/.test(m[3]) ? { position: 'bottom', order: 'any' } : { position: 'bottom_random' }) : m[5] === 'library' ? move(b.cards, 'library', { position: 'shuffle' }) : move(b.cards, m[5]!);
      return [move(b.card, to, { ...(to === 'battlefield' ? { under: 'you' } : {}), ...(m[2] ? { tapped: true } : {}) }), rest];
    },
  ],
  // Armored Skyhunter: "If an Equipment is put onto the battlefield this way, you may attach it to a creature you control."
  [
    /^If an? (Equipment|Aura) is put onto the battlefield this way, you may attach it to (a creature you control|~)\.$/,
    (m, b) => {
      const cond: ConditionNode = { type: 'is', of: MOVED, filter: { subtypes: [m[1]!] } } as ConditionNode;
      if (m[2] === '~') return [{ type: 'if', cond, effects: [{ type: 'may', effects: [{ type: 'attach', what: MOVED, to: { ref: 'self' } }] }] }];
      const to = filterOf('creature you control', b);
      return to && [{ type: 'if', cond, effects: [{ type: 'attach', what: MOVED, choose: to, optional: true }] }];
    },
  ],
  // Invert Polarity: "Choose target spell, then flip a coin. If you win the flip, gain control of that spell and you may choose new
  // targets for it. If you lose the flip, counter that spell."
  [
    /^Choose (target [^.]*?spell), then flip a coin\. If you win the flip, gain control of that spell and you may choose new targets for it\. If you lose the flip, counter that spell\.$/,
    (m, b) => {
      const what = object(m[1]!, b)?.ref;
      if (!what) return null;
      return [
        { type: 'flip_coin' },
        { type: 'if', cond: { type: 'won_flip' }, effects: [{ type: 'gain_control', what }, { type: 'may', effects: [{ type: 'retarget', what }] }], else: [{ type: 'counter', what }] },
      ];
    },
  ],
  // Krark, the Thumbless: "flip a coin. If you lose the flip, return that spell to its owner's hand. If you win the flip, copy that
  // spell, and you may choose new targets for the copy."
  [
    /^Flip a coin\. If you (win|lose) the flip, ([^.]+)\. If you (win|lose) the flip, ([^.]+)\.$/,
    (m, b) => {
      if (m[1] === m[3]) return null;
      const read = (t: string) => {
        const c = b.clone();
        const effects = effectsOf(`${t.replace(/, and you may choose new targets for the copy$/, '. You may choose new targets for the copy')}.`, c);
        return effects && c.targets.length === b.targets.length ? effects : null;
      };
      const [one, two] = [read(m[2]!), read(m[4]!)];
      return one && two ? [{ type: 'flip_coin' }, { type: 'if', cond: { type: 'won_flip', ...(m[1] === 'lose' ? { not: true } : {}) }, effects: one, else: two }] : null;
    },
  ],
  // Lifestream's Blessing, Mana Sculpt and others say "that much" of something counted before; see amounts.ts.
  // Slaughter the Strong: "Each player chooses any number of creatures they control with total power 4 or less, then sacrifices all other
  // creatures they control."
  [
    /^Each player chooses any number of (\w+) they control with total power (\d+) or less, then sacrifices all other \1 they control\.$/,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      return filter && [
        { type: 'for_each', players: each('each'), effects: [choose(all({ ...filter, controlledBy: EACH }), { chooser: EACH, optional: true, totalPower: Number(m[2]), mark: true })] },
        { type: 'sacrifice', what: all({ ...filter, notPicked: true }), byController: true },
      ];
    },
  ],
  // Resourceful Defense: "Move any number of counters from target permanent you control onto a second target permanent you control."
  [
    /^Move any number of counters from (target [^.]+?) onto (?:a second |another )?(target [^.]+?)\.$/,
    (m, b) => {
      const from = object(m[1]!, b);
      const to = from && object(m[2]!, b);
      return to ? [{ type: 'move_counters', from: from!.ref, to: to.ref, amount: 'any' }] : null;
    },
  ],
  // "put those counters on target permanent you control." after "if it had counters on it".
  [
    /^Put (?:those counters|its counters) on ((?:up to one )?target [^.]+|~)\.$/,
    (m, b) => {
      const to = object(m[1]!, b);
      return to && b.it?.ref !== 'self' ? [{ type: 'put_lki_counters', to: to.ref }] : null;
    },
  ],
  // Breena: "that attacking player draws a card and you put two +1/+1 counters on a creature you control."
  [
    /^That attacking player ([^.]+?) and you ([^.]+)\.$/,
    (m, b) => {
      if (b.player?.ref !== 'trigger_player') return null;
      const theirs = effectsOf(`That player ${m[1]}.`, b);
      const mine = theirs && effectsOf(`You ${m[2]}.`, b);
      return mine && [...theirs, ...mine];
    },
  ],
  // Emrakul's and others' "that player gains control of ~, untaps it, and puts a +1/+1 counter on it."
  [
    /^That player gains control of ~(?:, untaps it)?(?:,? and puts (an?|two|three) (\S+) counters? on it)?\.(?: (It gains haste until end of turn)\.)?$/,
    (m, b) => {
      if (!b.player) return null;
      const n = m[1] ? num(m[1]) : null;
      const me: Ref = { ref: 'self' };
      const haste = m[3] ? effectsOf('~ gains haste until end of turn.', b) : [];
      return haste && [{ type: 'gain_control', what: me, to: b.player }, ...(/untaps/.test(m[0]!) ? [{ type: 'untap', what: me } as EffectNode] : []), ...(m[1] ? [{ type: 'add_counters', what: me, counter: m[2]!, amount: n ?? 1 } as EffectNode] : []), ...haste];
    },
  ],
  // Stagger — "until your next turn, if a source would deal damage to that player or a permanent that player controls, it deals double that
  // damage instead."
  [
    /^Until your next turn, if a source would deal damage to that player or a permanent that player controls, it deals double that damage instead\.$/,
    (m, b) => (b.player ? [{ type: 'standing_rule', until: 'your_next_turn', who: b.player, text: m[0]!, abilities: [{ kind: 'static', text: 'If a source would deal damage to the chosen player or a permanent the chosen player controls, it deals double that damage instead.', effect: { type: 'replace_quantity', event: 'damage', op: 'double', damage: { players: 'chosen', objects: 'theirs' } } }] }] : null),
  ],
  // Summon: Yojimbo: "Until your next turn, creatures can't attack you unless their controller pays {2} for each of those creatures."
  [
    /^Until your next turn, creatures can't attack you( or planeswalkers you control)? unless their controller pays (\{\d+\}) for each of those creatures\.$/,
    (m) => [{ type: 'standing_rule', until: 'your_next_turn', text: m[0]!, abilities: [{ kind: 'static', text: cap(m[0]!.slice(22)), effect: { type: 'attack_tax', cost: m[2]!, ...(m[1] ? { planeswalkers: true } : {}) } }] }],
  ],
  // Scholar of New Horizons: "Search your library for a Plains card and reveal it. If an opponent controls more lands than you, you may put
  // that card onto the battlefield tapped. If you don't put the card onto the battlefield, put it into your hand. Then shuffle."
  [
    /^Search your library for (an? .+? card(?: with [^.]+?)?) and reveal it\. If ([^.]+?), you may put (?:that card|it) onto the battlefield( tapped)?\. If you don't put (?:the|that) card onto the battlefield, put it into your hand\. Then shuffle\.$/,
    (m, b) => {
      const cond = parseCondition(m[2]!, b);
      const found = cond && effectsOf(`Search your library for ${m[1]}, reveal it, put it into your hand, then shuffle.`, b);
      if (found?.length !== 1 || found[0]!.type !== 'search') return null;
      const hand = move(CREATED, 'hand');
      const then: EffectNode[] = [{ type: 'if', cond, effects: [{ type: 'may_do', effects: [move(CREATED, 'battlefield', { under: 'you', ...(m[3] ? { tapped: true } : {}) })], else: [hand] }], else: [hand] }];
      return [{ ...found[0]!, to: 'library', then }];
    },
  ],
  // Seedship Impact-like and Kalemne-like texts: "that spell's controller" is read by nouns.ts.
  // Bonny Pall, Eladamri: "Reveal a card from your hand or the top card of your library. If you reveal a creature card this way, put it
  // onto the battlefield."
  [
    /^Reveal a card from your hand or the top card of your library\. If you reveal an? (.+? card) this way, put it onto the battlefield\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      if (!filter) return null;
      const onto = (what: Ref): EffectNode => ({ type: 'if', cond: { type: 'is', of: what, filter }, effects: [move(what, 'battlefield', { under: 'you' })] });
      return [{ type: 'choose_one', labels: ['a card from your hand', 'the top card of your library'], options: [
        [choose(all({ zone: 'hand', owner: 'you' }), { amount: 1, reveal: true, then: [onto(CREATED)] })],
        [{ type: 'look_at_top', amount: 1, who: YOU, reveal: true }, onto({ ref: 'looked_at' })],
      ] }];
    },
  ],
  // Demonstrate (CR 702.144a): "You may copy it and you may choose new targets for the copy. If you copy the spell, choose an opponent. That
  // player copies the spell and may choose new targets for that copy."
  [
    /^You may copy (?:it|~) and you may choose new targets for the copy\. If you copy the spell, choose an opponent\. That player copies the spell and may choose new targets for that copy\.$/,
    () => {
      const copy: EffectNode = { type: 'copy_spell', what: { ref: 'self' }, newTargets: true };
      return [{ type: 'may_do', effects: [copy], then: [{ type: 'choose_opponent' }, { type: 'players_do', players: { ref: 'chosen_opponent' }, effects: [copy] }] }];
    },
  ],
  // Chandra, Awakened Inferno: 'Each opponent gets an emblem with "…"'
  [
    /^(Each opponent|Each player|Target opponent|Target player) gets (an emblem with .+)\.?$/,
    (m, b) => {
      const who = parsePlayerRef(m[1]!.toLowerCase(), b);
      const mine = who && effectsOf(`You get ${m[2]!.replace(/\.$/, '')}.`, b);
      return mine && [{ type: 'players_do', players: who, effects: mine }];
    },
  ],
  // Nautiloid Ship: "You may put a creature card exiled with this Vehicle onto the battlefield under your control."; Bonny Pall: "You may
  // put a land card from your hand or graveyard onto the battlefield."
  [
    /^You may put an? ((?:.+? )?card) (exiled with ~|from (?:your hand or graveyard|your graveyard or hand)) onto the battlefield( tapped)?( under your control)?\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b) ?? (m[1] === 'card' ? {} : null);
      if (!filter) return null;
      const from = /^exiled/.test(m[2]!) ? ({ ref: 'exiled_with' } as Ref) : all({ anyOf: [{ zone: 'hand', owner: 'you' }, { zone: 'graveyard', owner: 'you' }] });
      return [choose(from, { ...(Object.keys(filter).length ? { filter } : {}), amount: 1, optional: true, then: [move(CREATED, 'battlefield', { under: 'you', ...(m[3] ? { tapped: true } : {}) })] })];
    },
  ],
  // Songbirds' Blessing: "You may put that card onto the battlefield. If you don't, put it into your hand."
  [
    /^You may put (?:that card|it) onto the battlefield( tapped)?( under your control)?\. If you don't, put (?:it|that card) into your (hand|graveyard)\.$/,
    (m, b) => {
      if (!b.card) return null;
      const onto = move(b.card, 'battlefield', { under: 'you', ...(m[1] ? { tapped: true } : {}) });
      return [{ type: 'may_do', effects: [onto], else: [move(b.card, m[3]!)] }];
    },
  ],
  // Rikku: "Move a counter from target creature an opponent controls onto target creature you control." — of a kind you choose.
  [
    /^Move a counter from (target [^.]+?) onto (?:another )?(target [^.]+?)\.$/,
    (m, b) => {
      const from = object(m[1]!, b);
      const to = from && object(m[2]!, b);
      return to ? [{ type: 'move_counters', from: from!.ref, to: to.ref, counter: 'any', amount: 1 }] : null;
    },
  ],
  // Court of Locthwain: "Until end of turn, you may cast a spell from among cards exiled with this enchantment without paying its mana cost."
  [
    /^Until (end of turn|the end of your next turn), you may cast an? ((?:.+? )?spell) from among cards exiled with ~( without paying its mana cost)?\.$/,
    (m, b) => {
      const filter = m[2] === 'spell' ? {} : cards(m[2]!.replace(/ spell$/, ' card'), b);
      if (!filter) return null;
      return [{ type: 'grant_play', what: { ref: 'exiled_with' }, mode: 'cast', one: true, ...(m[1] === 'end of turn' ? {} : { until: 'next_turn' }), ...(m[3] ? { free: true } : {}), ...(Object.keys(filter).length ? { filter } : {}) }];
    },
  ],
  // Atraxa, Grand Unifier: "For each card type, you may put a card of that type from among the revealed cards into your hand."
  [
    /^For each (card type|permanent type|color), you may put a card of that (?:type|color) from among (?:the (?:revealed|exiled|milled) cards|them|those cards) (into your hand|onto the battlefield)\.$/,
    (m, b) => {
      if (!b.cards) return null;
      const kinds = m[1] === 'color' ? ['W', 'U', 'B', 'R', 'G'].map((c) => ({ colors: [c] })) : ['Artifact', 'Battle', 'Creature', 'Enchantment', ...(m[1] === 'card type' ? ['Instant', 'Sorcery', 'Kindred'] : []), 'Land', 'Planeswalker'].map((t) => ({ types: [t] }));
      return [choose(b.cards, { each: kinds, optional: true, then: [m[2]!.startsWith('into') ? move(CREATED, 'hand') : move(CREATED, 'battlefield', { under: 'you' })] })];
    },
  ],
  // Deadbridge Chant: "Choose a card at random in your graveyard. If it's a creature card, put it onto the battlefield. Otherwise, put it
  // into your hand."
  [/^Choose a card at random (?:in|from) your graveyard\.$/, () => [choose(all({ zone: 'graveyard', owner: 'you' }), { amount: 1, random: true })]],
  // Mnemonic Deluge: "Copy that card three times. You may cast the copies without paying their mana costs."
  [
    /^Copy (?:that card|it|the exiled card) (twice|three times)\. You may cast the copies without paying their mana costs\.$/,
    (m, b) => b.card && [{ type: 'repeat', times: m[1] === 'twice' ? 2 : 3, effects: [{ type: 'cast_copy_of', what: b.card }] }],
  ],
  // Ajani, Strength of the Pride: "If you have at least 15 life more than your starting life total, exile ~ and each artifact and creature your
  // opponents control."
  [
    /^(?:If ([^.]+?), )?([Ee]xile|[Dd]estroy|[Tt]ap) (~|target [^.,]+?) and (each [^.,]+)\.$/,
    (m, b) => {
      const cond = m[1] ? parseCondition(m[1], b) : null;
      const both = m[1] && !cond ? null : effectsOf(`${cap(m[2]!)} ${m[3]}.`, b);
      const rest = both && effectsOf(`${cap(m[2]!)} ${m[4]}.`, b);
      if (!rest) return null;
      return cond ? [{ type: 'if', cond, effects: [...both!, ...rest] }] : [...both!, ...rest];
    },
  ],
  // Rundvelt Hordemaster: "If it's a Goblin creature card, you may cast that card until the end of your next turn."
  [
    /^(?:If it's an? ([^,]+? card), y|Y)ou may (cast|play) (?:it|that card) (this turn|until end of turn|until the end of your next turn|until your next end step)\.$/,
    (m, b) => {
      const filter = m[1] ? cards(m[1], b) : {};
      if (!b.card || !filter) return null;
      const until = { 'until the end of your next turn': 'next_turn', 'until your next end step': 'next_end_step' }[m[3]!];
      const play: EffectNode = { type: 'grant_play', what: b.card, mode: m[2]!, ...(until ? { until } : {}) };
      return [m[1] ? { type: 'if', cond: { type: 'is', of: b.card, filter }, effects: [play] } : play];
    },
  ],
  // Geode Golem: "You may cast your commander from the command zone without paying its mana cost."
  [
    /^You may cast your commander from the command zone without paying its mana cost\.$/,
    () => [{ type: 'cast_among_free', what: all({ zone: 'command', commander: true, owner: 'you' }), amount: 1 }],
  ],
  // Moonmist: "Transform all Humans. Prevent all combat damage that would be dealt this turn by creatures other than Werewolves and
  // Wolves."; Surge of Salvation: "Prevent all damage that black and/or red sources would deal to creatures you control this turn."
  [/^Transform (all|each) ([^.]+)\.$/, (m, b) => { const filter = filterOf(m[2]!, b); return filter && [{ type: 'transform', what: all(filter) }]; }],
  [
    /^Prevent all (combat )?damage that would be dealt this turn by creatures other than ([A-Z][a-z]+)(?: and ([A-Z][a-z]+))?\.$/,
    (m, b) => {
      const kinds = [m[2]!, m[3]].filter(Boolean).map((w) => filterOf(w!, b)?.subtypes?.[0]);
      return kinds.every(Boolean) ? [{ type: 'prevent', amount: 'all', ...(m[1] ? { combat: true } : {}), by: all({ types: ['Creature'], notSubtypes: kinds as string[] }) }] : null;
    },
  ],
  [
    /^Prevent all damage that (white|blue|black|red|green)(?: and\/or (white|blue|black|red|green))? sources would deal to ([^.]+?) this turn\.$/,
    (m, b) => {
      const to = filterOf(m[3]!, b);
      const colors = [m[1], m[2]].filter(Boolean).map((w) => COLOR_WORDS[w!]!);
      return to && [{ type: 'prevent', amount: 'all', to: all(to), by: all({ colors }) }];
    },
  ],
  // Cauldron of Souls: "Choose any number of target creatures. Each of those creatures gains persist until end of turn."
  [
    /^Choose ((?:any number of|up to \w+|one or two|two|three) target creatures)\. (?:Each of t|T)hose creatures gains? ([^.]+)\.$/,
    (m, b) => effectsOf(`${cap(m[1]!)} each gain ${m[2]}.`, b),
  ],
  // Scavenged Brawler: "Choose target creature. Put four +1/+1 counters, a flying counter, a vigilance counter, and a lifelink counter on
  // that creature."
  [
    /^(?:Choose (target [^.]+?)\. )?Put ((?:(?:an?|two|three|four) \S+ counters?, )+and (?:an?|two|three|four) \S+ counters?) on (that \w+|target [^.]+|~|it)\.$/,
    (m, b) => {
      const what = object(m[1] ?? m[3]!, b)?.ref;
      if (!what || (m[1] && !/^that /.test(m[3]!)) || (!m[1] && m[3] === 'it' && !b.it)) return null;
      const each = m[2]!.replace(/, and /, ', ').split(', ').map((w) => /^(\S+) (\S+) counters?$/.exec(w)!);
      const counters = each.map((x) => ({ n: /^an?$/.test(x[1]!) ? 1 : num(x[1]!), counter: x[2]! }));
      return counters.every((c) => c.n) ? counters.map((c) => ({ type: 'add_counters', what, counter: c.counter, amount: c.n! })) : null;
    },
  ],
  // Olórin's Searing Light: "Each opponent exiles a creature with the greatest power among creatures that player controls."
  // Minn: "You may put a permanent card with mana value less than or equal to that creature's power from your hand onto the battlefield."
  [
    /^You may put an? ((?:.+? )?card) with mana value less than or equal to (.+?) from your hand onto the battlefield( tapped)?\.$/,
    (m, b) => {
      const filter = m[1] === 'card' ? {} : cards(m[1]!, b);
      const n = filter && parseCount(m[2]!, b);
      return n && [choose(all({ zone: 'hand', owner: 'you' }), { filter: { ...filter, manaValue: { op: 'le', n } }, amount: 1, optional: true, then: [move(CREATED, 'battlefield', { under: 'you', ...(m[3] ? { tapped: true } : {}) })] })];
    },
  ],
  // Fractured Identity: "Exile target nonland permanent. Each player other than its controller creates a token that's a copy of it."
  [
    /^(Exile|Destroy) (target [^.]+?)\. Each player other than its controller creates a token that's a copy of it\.$/,
    (m, b) => {
      const what = object(m[2]!, b)?.ref;
      if (!what) return null;
      const who = each('each', { except: { ref: 'controller_of', of: what } });
      return [m[1] === 'Exile' ? move(what, 'exile') : { type: 'destroy', what }, { type: 'players_do', players: who, effects: [{ type: 'create_token', amount: 1, copyOf: what, who: YOU }] }];
    },
  ],
  // Ghostly Dancers: "Return an enchantment card from your graveyard to your hand or unlock a locked door of a Room you control."
  [
    /^(Return an? [^.]+? card from your graveyard to your hand) or (unlock a locked door of a Room you control)\.$/,
    (m, b) => {
      const [one, two] = [effectsOf(`${m[1]}.`, b), effectsOf(`${cap(m[2]!)}.`, b)];
      return one && two && !b.targets.length ? [{ type: 'choose_one', labels: [m[1]!, cap(m[2]!)], options: [one, two] }] : null;
    },
  ],
  // Emeritus of Ideation: "You may exile eight cards from your graveyard. If you do, this creature becomes prepared."
  [
    /^You may exile (\w+) ((?:[a-z]+ )*cards?) from your graveyard\. If you do, (.+)$/s,
    (m, b) => {
      const amount = /^an?$/.test(m[1]!) ? 1 : num(m[1]!);
      const filter = /^cards?$/.test(m[2]!) ? {} : cards(m[2]!, b);
      const c = b.clone();
      const then = amount !== null && filter && effectsOf(cap(m[3]!), c);
      if (!then) return null;
      b.adopt(c);
      return [{ type: 'may_do', effects: [choose(all({ ...filter, zone: 'graveyard', owner: 'you' }), { amount, then: [move(CREATED, 'exile')] })], then }];
    },
  ],
  // Aang, at the Crossroads: "Transform ~ at the beginning of the next upkeep."
  [
    /^((?:Transform|Sacrifice|Untap|Tap|Exile) ~|(?:You d|D)raw (?:a card|\w+ cards)) at the beginning of the next (upkeep|end step)\.$/,
    (m, b) => {
      const effects = effectsOf(`${m[1]}.`, b);
      return effects && [{ type: 'delayed', step: m[2] === 'upkeep' ? 'upkeep' : 'end', effects }];
    },
  ],
  // Inventory Management: "For each Aura and Equipment you control, you may attach it to a creature you control."
  // Canopy Gargantuan: "Put a number of +1/+1 counters on each other creature you control equal to that creature's toughness."
  // Phyresis Outbreak: "Then each creature your opponents control gets -1/-1 until end of turn for each poison counter its controller has."
  // Necromantic Selection, Come Back Wrong: a card put into a graveyard this way.
  // Determined Iteration: "Populate. The token created this way gains haste. Sacrifice it at the beginning of the next end step."
  [
    /^Populate\. The token created this way (.+)$/s,
    (m, b) => {
      const c = b.clone();
      c.it = CREATED;
      const rest = effectsOf(`It ${m[1]!}`, c);
      return rest && [{ type: 'populate' }, ...rest];
    },
  ],
  // Doubling Cube.
  [/^Double the amount of each type of unspent mana you have\.$/, () => [{ type: 'double_mana' }]],
  // Dina's Guidance: "Search your library for a creature card, reveal it, put it into your hand or graveyard, then shuffle."
  [
    /^Search your library for (an? .+? card(?: with [^.,]+?)?), reveal it, put it into your hand or graveyard, then shuffle\.$/,
    (m, b) => {
      const found = effectsOf(`Search your library for ${m[1]}, reveal it, put it into your hand, then shuffle.`, b);
      if (found?.length !== 1 || found[0]!.type !== 'search') return null;
      return [{ ...found[0]!, to: 'library', then: [{ type: 'choose_one', labels: ['into your hand', 'into your graveyard'], options: [[move(CREATED, 'hand')], [move(CREATED, 'graveyard')]] }] }];
    },
  ],
  // Stinging Study: "You draw X cards and you lose X life, where X is the mana value of a commander you own on the battlefield or in the
  // command zone." — yours to choose, if you have two.
  [
    /^(You draw X cards and you lose X life|[^.]+?), where X is the mana value of a commander you own on the battlefield or in the command zone\.$/,
    (m, b) => {
      const c = b.clone();
      c.whereX = manaValue({ ref: 'chosen_object' });
      const then = m[1]!.startsWith('You draw') ? ([{ type: 'draw', amount: c.whereX, who: YOU }, { type: 'lose_life', amount: c.whereX, who: YOU }] as EffectNode[]) : null;
      return then && [choose(all({ commander: true, owner: 'you', anyOf: [{ zone: 'battlefield' }, { zone: 'command' }] }), { amount: 1, then })];
    },
  ],
  // Gluntch: "Choose a player. They …" — one after another.
  [
    /^Choose (a player|an opponent)\. (?:They|That player) ([^.]+)\.$/,
    (m, b) => {
      const c = b.clone();
      const chosen = { ref: 'chosen_opponent' } as Ref;
      c.player = chosen;
      c.named = { ...c.named, 'that player': chosen };
      const effects = effectsOf(`That player ${m[2]!.replace(/^(\w+?)s?\b/, (_x, v: string) => (/(?:s|x|ch|sh)$/.test(v) ? `${v}es` : `${v}s`))}.`, c);
      return effects && c.targets.length === b.targets.length ? [{ type: 'choose_opponent', ...(m[1] === 'a player' ? { any: true } : {}) }, ...effects] : null;
    },
  ],
  // Victory Chimes: "A player of your choice adds {C}."
  [
    /^A player of your choice adds ((?:\{[WUBRGC]\})+)\.$/,
    (m) => [{ type: 'choose_opponent', any: true }, { type: 'players_do', players: { ref: 'chosen_opponent' }, effects: [{ type: 'add_mana', options: [[...m[1]!.matchAll(/\{(\w)\}/g)].map((x) => x[1]!)] }] }],
  ],
  // Rashmi: "You may cast it without paying its mana cost if it's a spell with lesser mana value." is read by sets.ts.
  // Fist of numbers: "Each opponent loses life equal to …" is read elsewhere. "they lose life equal to its mana value" (Brainstealer
  // Dragon): that player, that card.
  [
    /^They (lose|gain) life equal to (?:its|that spell's|that card's|that permanent's) mana value\.$/,
    (m, b) => {
      const who = b.player ?? (b.it?.ref === 'trigger_object' ? ({ ref: 'owner_of', of: b.it } as Ref) : null);
      return who && b.it ? [{ type: m[1] === 'lose' ? 'lose_life' : 'gain_life', amount: manaValue(b.it), who }] : null;
    },
  ],
  // "If that artifact is an Equipment, attach it to ~."; "If that enchantment is an Aura, you may attach it to the token."
  [
    /^If (?:that|the) (artifact|enchantment|permanent|creature|card|token|land|Equipment|Aura) is an? ([^,.]+), (.+)$/s,
    (m, b) => {
      // (After "create a 2/2 Cat creature token", "that enchantment" is what came before it.)
      const it = b.it?.ref === 'created' && !/^(?:token|card|creature)$/.test(m[1]!) ? b.other : b.it;
      const filter = it && !['self', 'created'].includes(it.ref) ? (filterOf(m[2]!, b) ?? cards(m[2]!, b)) : null;
      const c = b.clone();
      c.it = it;
      const effects = filter && effectsOf(m[3], c);
      if (!effects?.length) return null;
      b.targets = c.targets;
      return [{ type: 'if', cond: { type: 'is', of: it!, filter } as ConditionNode, effects }];
    },
  ],
  [
    /^(You may a|A)ttach it to (the token|that token|~|that creature|a creature you control)\.$/,
    (m, b) => {
      if (!b.it || b.it.ref === 'self') return null;
      const what = b.it;
      const wrap = (e: EffectNode): EffectNode[] => [/^You/.test(m[1]!) ? { type: 'may', effects: [e] } : e];
      if (m[2] === 'a creature you control') return [{ type: 'attach', what, choose: { types: ['Creature'], controller: 'you' }, ...(/^You/.test(m[1]!) ? { optional: true } : {}) } as EffectNode];
      const to: Ref | undefined = / token$/.test(m[2]!) ? CREATED : object(m[2]!, b)?.ref;
      return to ? wrap({ type: 'attach', what, to } as EffectNode) : null;
    },
  ],
  // "For each creature you control, …": one after the other, with what a flip of its own says.
  [
    /^For each ([^,.]+), ([^.]+\.(?: If (?:you (?:win|lose) the flip|they do|they don't|you do|you don't|it's|that player)[^.]*\.)*)$/,
    (m, b) => {
      if (/^(?:player|opponent|card|other player|of )/.test(m[1]!)) return null;
      const filter = filterOf(m[1]!.replace(/^other /, ''), b);
      return filter && !filter.zone ? forObjects(all({ ...filter, ...(/^other /.test(m[1]!) ? { other: true } : {}) }), cap(m[2]!), b) : null;
    },
  ],
  // "Look at the top three cards …. Put one of them into your hand and the rest … . If …, instead put two of them …": the last sentence, or
  // this in place of it. What it depends on is so or not before any of it happens.
  [
    /^((?:(?:Look at|Reveal|Search|Choose) [^.]+\. )*)([^.]+\.) If ([^,.]+(?:, [^,.]+)*?), (?:instead ([^.]+)|([^.]+) instead)\.$/,
    (m, b) => {
      const cond = parseCondition(m[3]!, b);
      if (!cond || / instead\b/.test(m[2]!)) return null;
      const read = (last: string) => {
        const c = b.clone();
        const effects = effectsOf(`${m[1]}${last}`, c);
        return effects?.length ? { effects, targets: c.targets } : null;
      };
      const [usual, other] = [read(m[2]!), read(sentence(m[4] ?? m[5]!))];
      if (!usual || !other || JSON.stringify(usual.targets) !== JSON.stringify(other.targets)) return null;
      b.targets = usual.targets;
      return [{ type: 'if', cond, effects: other.effects, else: usual.effects }];
    },
  ],
  // Any other sentence after a condition.
  [
    /^(?:Then i|I)f ([^.]+)\.$/,
    (m, b) => {
      if (/\b(?:would|instead)\b/.test(m[1]!)) return null;
      for (const x of m[1]!.matchAll(/, /g)) {
        const c = b.clone();
        const cond = parseCondition(m[1]!.slice(0, x.index), c);
        const effects = cond && effectsOf(sentence(m[1]!.slice(x.index! + 2)), c);
        if (!effects?.length) continue;
        b.targets = c.targets;
        return [{ type: 'if', cond, effects }];
      }
      return null;
    },
  ],
];

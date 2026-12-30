import type { AbilityNode, AmountExpr, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { all, choose, each, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { about, amountIs, cond, CREATURE, EACH, IT, node, rule, SELF, target, triggered, whoseIs } from './rarer.js';
import { cap, CREATED, effectsOf, move, type Reader } from './whole.js';

/** The list by how much cards are played, after sparse.ts. */
const when = (c: object, effects: EffectNode[], otherwise?: EffectNode[]): EffectNode => node('if', { cond: c, effects, ...(otherwise ? { else: otherwise } : {}) });
/** These words as a sentence of their own. */
const said = (words: string, b: Binder): EffectNode[] | null => effectsOf(cap(/[."]$/.test(words) ? words : `${words}.`), b);
/** Each of these, one after another; null if any isn't read. */
const both = (b: Binder, ...words: string[]): EffectNode[] | null => {
  const out: EffectNode[] = [];
  for (const w of words) {
    const l = said(w, b);
    if (!l?.length) return null;
    out.push(...l);
  }
  return out;
};
const like = (f: object) => f as unknown as ObjectFilter;
const some = (a: object) => a as unknown as AmountExpr;
const ref = (r: object) => r as unknown as Ref;
const last = (b: Binder): Ref => ({ ref: 'target', index: b.targets.length - 1 });
const aimed = (b: Binder, spec: object): Ref => {
  b.targets.push(spec as unknown as Binder['targets'][number]);
  return last(b);
};
const reflexive = (text: string, effects: EffectNode[], targets?: Binder['targets'], more: object = {}): EffectNode =>
  node('reflexive', { abilities: [triggered(text, { type: 'reflexive' }, effects, targets?.length ? { targets } : {})], ...more });
/** What a text says with targets of its own (a reflexive trigger's). */
const apart = (words: string, b: Binder): { effects: EffectNode[]; targets: Binder['targets'] } | null => {
  const c = b.clone();
  c.targets = [];
  const effects = said(words, c);
  return effects?.length ? { effects, targets: c.targets } : null;
};
const WON = (): Ref => ({ ref: 'chosen_opponent' });
const BIDS = /In turn order, each player may top the high bid\. The bidding ends if the high bid stands\. The high bidder loses life equal to the high bid/.source;

export const LESSER: Reader[] = [
  // Aether Snap.
  [/^(Remove all counters from all permanents) and (exile all tokens)\.$/i, (m, b) => both(b, m[1]!, m[2]!)],
  // Life's Finale.
  [/^(Destroy all creatures), then (search target opponent's library for up to three creature cards and put them into their graveyard\. Then that player shuffles)\.$/i, (m, b) => both(b, m[1]!, m[2]!)],
  // Renegade Silent.
  [/^(Goad up to one target .+?) and (put an? \S+ counter on ~)\. (~ phases out)\.$/i, (m, b) => both(b, m[1]!, m[2]!, m[3]!)],
  // Bioshift; Simic Guildmage (CR 122.5: any number of them at once).
  [
    /^Move (a|any number of) (\S+) counters? from (target creature) onto another target creature with the same controller\.$/i,
    (m, b) => {
      const from = target(m[3]!, b);
      if (!from) return null;
      const to = aimed(b, { what: 'object', filter: { ...CREATURE, controlledBy: whoseIs(from) }, text: 'another target creature with the same controller' });
      const moved = (amount: number | 'X') => node('move_counters', { from, to, counter: m[2]!, amount });
      return [m[1] === 'a' ? moved(1) : node('choose_number', { min: 0, max: { kind: 'counters', of: from, counter: m[2]! }, effects: [moved('X')] })];
    },
  ],
  // Call a Surprise Witness.
  [
    /^(Return target .+? to the battlefield)\. Put an? (\S+) counter on it\. (It's an? .+ in addition to its other types\.)$/i,
    (m, b) => {
      const back = said(`${m[1]}. ${m[3]}`, b);
      return back?.length ? [...back, node('add_counters', { what: last(b), counter: m[2]!, amount: 1 })] : null;
    },
  ],
  // Chronomantic Escape (CR 611.2c: whichever creatures there are by then).
  [
    /^(Until your next turn, creatures can't attack you)\. (Exile ~ with .+)$/i,
    (m, b) => {
      const away = said(m[2]!, b);
      return away?.length ? [node('standing_rule', { abilities: [rule({ type: 'attack_tax', banned: true }, `${m[1]}.`)], until: 'your_next_turn', text: `${m[1]}.` }), ...away] : null;
    },
  ],
  // Daredevil, Man Without Fear.
  [
    /^You may exile the top card of your library\. If that card is an? ([A-Z]\w+) card, (.+?)\. You may play that card this turn\.$/i,
    (m, b) => {
      const then = said(m[2]!, b);
      const top = node('exile_top', { amount: 1, who: { ref: 'you' }, play: { mode: 'play', until: 'eot' } });
      return then?.length ? [node('may', { effects: [top, when(cond('is', { of: { ref: 'moved_onto' }, filter: { subtypes: [m[1]!] } }), then)] })] : null;
    },
  ],
  // Daretti, Ingenious Iconoclast.
  [
    /^Choose target artifact card in a graveyard or artifact on the battlefield\. Create (\w+) tokens that are copies of it\.$/i,
    (m, b) => {
      const n = num(m[1]!);
      const filter = { anyOf: [{ types: ['Artifact'], zone: 'graveyard' }, { types: ['Artifact'], zone: 'battlefield' }] };
      return n ? [node('create_token', { amount: n, copyOf: aimed(b, { what: 'object', filter, text: 'target artifact card in a graveyard or artifact on the battlefield' }), who: { ref: 'you' } })] : null;
    },
  ],
  // Desperate Measures.
  [
    /^(Target creature .+? until end of turn)\. (When it dies under your control this turn, (.+))$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const what = last(b);
      const then = first?.length && apart(m[3]!, b);
      if (!first || !then || then.targets.length) return null;
      return [...first, node('turn_trigger', { ability: triggered(m[2]!, { type: 'dies', subject: all(like({ controller: 'you', those: what })) }, then.effects) })];
    },
  ],
  // Egon, God of Death.
  [
    /^Exile (\w+) cards from your graveyard\. If you can't, (.+)$/i,
    (m, b) => {
      const n = num(m[1]!);
      const otherwise = said(m[2]!, b);
      const enough = amountIs(some({ kind: 'cards', zone: 'graveyard', who: 'you' }), 'ge', n ?? 0);
      return n && otherwise?.length ? [when(enough, [choose(all({ zone: 'graveyard', owner: 'you' }), { amount: n, then: [move(CREATED, 'exile')] })], otherwise)] : null;
    },
  ],
  // Expedited Inheritance.
  [
    /^Its controller may exile that many cards from the top of their library\. They may play those cards until the end of their next turn\.$/i,
    (_m, b) => {
      if (b.it?.ref !== 'trigger_object') return null;
      const who = whoseIs(IT);
      return [node('may', { who, effects: [node('exile_top', { amount: { kind: 'event' }, who, by: who, play: { mode: 'play', until: 'next_turn' } })] })];
    },
  ],
  // "Exile a creature with the greatest power among creatures target opponent controls." (You choose among them.)
  [
    /^(Exile|Destroy) a creature with the greatest (power|toughness|mana value) among creatures (target \w+) controls\.$/i,
    (m, b) => {
      const who = aimed(b, { what: 'player', text: m[3]!, ...(m[3] === 'target opponent' ? { player: 'opponent' } : {}) });
      const theirs = { ...CREATURE, controlledBy: who };
      const stat = m[2]!.replace(' ', '_');
      const key = m[2] === 'mana value' ? 'manaValue' : m[2]!;
      const most = { op: 'ge', n: { kind: 'greatest', stat, filter: theirs } };
      return [choose(all(like({ ...theirs, [key]: most })), { amount: 1, then: [/^E/i.test(m[1]!) ? move(CREATED, 'exile') : node('destroy', { what: CREATED })] })];
    },
  ],
  // Grenzo, Dungeon Warden; Cellar Door. (Not milled: CR 701.17a is about the top.)
  [
    /^(?:Put the bottom card of your library into your graveyard|(target player) puts the bottom card of their library into their graveyard)\. If it's a creature card(?: with power less than or equal to (~'s power))?, (.+)$/i,
    (m, b) => {
      const who = m[1] ? aimed(b, { what: 'player', text: 'target player' }) : null;
      const card: Ref = { ref: 'moved_onto' };
      const then = about(card, m[3]!, b);
      const filter = { ...CREATURE, ...(m[2] ? { power: { op: 'le', n: { kind: 'stat', stat: 'power', of: SELF } } } : {}) };
      return then?.length ? [move(ref({ ref: 'library_top', bottom: true, ...(who ? { of: who } : {}) }), 'graveyard'), when(cond('is', { of: card, filter }), then)] : null;
    },
  ],
  // Insatiable Frugivore.
  [
    /^(Create an? \w+ token), then you may exile (\w+) cards from your graveyard\. If you do, repeat this process\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const n = num(m[2]!);
      const gone = n && choose(all({ zone: 'graveyard', owner: 'you' }), { amount: n, then: [move(CREATED, 'exile')] });
      return first?.length && gone ? [node('process_steps', { effects: [...first, node('may_do', { effects: [gone], then: [node('repeat_process')] })] })] : null;
    },
  ],
  // Legate Lanius, Caesar's Ace.
  [
    /^Each opponent sacrifices a tenth of the creatures they control of their choice, rounded up\.$/i,
    () => {
      const amount = { kind: 'count', filter: { ...CREATURE, controlledBy: EACH }, half: 'up', divisor: 10 };
      return [node('sacrifice_choice', { who: each('opponents'), filter: CREATURE, amount })];
    },
  ],
  // Liege of the Tangle.
  [
    /^You may choose any number of target lands you control and put an? (\w+) counter on each of them\. Each of those lands is an? (\d+)\/(\d+) (\w+) ([A-Z]\w+) creature for as long as it has an? \1 counter on it\. They're still lands\.$/i,
    (m, b) => {
      const color = ({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' } as Record<string, string>)[m[4]!];
      if (!color) return null;
      const what = aimed(b, { what: 'object', filter: { types: ['Land'], controller: 'you' }, count: 100, upTo: true, text: 'any number of target lands you control' });
      const is = { types: ['Creature'], subtypes: [m[5]!], retainTypes: true, colors: [color], setPower: Number(m[2]), setToughness: Number(m[3]) };
      return [node('add_counters', { what, counter: m[1]!, amount: 1 }), node('modify', { what, ...is, until: 'game', whileCounter: m[1]! })];
    },
  ],
  // Lightmine Field.
  [
    /^~ deals damage to each of those creatures equal to the number of attacking creatures\.$/i,
    () => [node('deal_damage', { amount: { kind: 'count', filter: { ...CREATURE, combat: 'attacking' } }, to: CREATED })],
  ],
  // Luminate Primordial. (Its power is as it last was there, CR 608.2h.)
  [
    /^For each opponent, exile up to one target creature that player controls and that player gains life equal to its power\.$/i,
    (_m, b) => {
      const what = aimed(b, { what: 'object', filter: CREATURE, upTo: true, perPlayer: 'opponents', text: 'up to one target creature that player controls' });
      const it: Ref = { ref: 'affected' };
      const life = node('gain_life', { amount: { kind: 'stat', stat: 'power', of: it }, who: whoseIs(it) });
      return [node('for_each', { objects: what, effects: [life] }), move(what, 'exile')];
    },
  ],
  // Parallel Evolution (all of them at once).
  [
    /^For each creature token on the battlefield, its controller creates a token that's a copy of that creature\.$/i,
    () => [node('create_token', { amount: 1, copyOf: all(like({ ...CREATURE, token: true, controlledBy: EACH })), copyEach: true, who: each('each') })],
  ],
  // Polukranos, World Eater (CR 701.37b: X is what it was monstrosity's).
  [
    /^It deals X damage divided as you choose among any number of target creatures your opponents control\. Each of those creatures deals damage equal to its power to ~\.$/i,
    (_m, b) => {
      const what = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'opponent' }, count: 100, upTo: true, text: 'any number of target creatures your opponents control' });
      return [node('deal_damage', { amount: { kind: 'event' }, to: what, divided: true }), node('each_deals', { from: what, stat: 'power', to: SELF })];
    },
  ],
  // Read the Runes.
  [
    /^(Draw X cards)\. For each card drawn this way, (discard a card unless you sacrifice a permanent)\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const then = first && said(m[2]!, b);
      return first && then?.length ? [...first, node('repeat', { times: { kind: 'drawn_this_way' }, effects: then })] : null;
    },
  ],
  // Rent Is Due.
  [
    /^You may tap (\w+) untapped creatures and\/or ([A-Z]\w+?)s you control\. If you do, (.+?)\. Otherwise, (.+)$/i,
    (m, b) => {
      const n = num(m[1]!);
      const [then, otherwise] = [said(m[3]!, b), said(m[4]!, b)];
      const filter = { controller: 'you', anyOf: [CREATURE, { subtypes: [m[2]!] }] };
      return n && then?.length && otherwise?.length ? [node('may_do', { effects: [node('tap_choice', { filter, amount: n })], then, else: otherwise })] : null;
    },
  ],
  // Rhino's Rampage.
  [
    /^(Target creature you control gets .+? until end of turn\. It fights target creature an opponent controls)\. (When excess damage is dealt to the creature an opponent controls this way, (.+))$/i,
    (m, b) => {
      const n = b.targets.length;
      const first = said(m[1]!, b);
      const then = first?.length && b.targets.length === n + 2 && apart(m[3]!, b);
      if (!first || !then) return null;
      const [mine, theirs]: Ref[] = [{ ref: 'target', index: n }, { ref: 'target', index: n + 1 }];
      return [...first, when(cond('damaged', { by: mine, to: theirs, excess: true }), [reflexive(m[2]!, then.effects, then.targets)])];
    },
  ],
  // Sinister Concierge.
  [
    /^You may exile it and put (\w+) time counters on it\. If you do, exile (up to one target creature) and put \1 time counters on it\. Each card exiled this way that doesn't have suspend gains suspend\.$/i,
    (m, b) => {
      const n = num(m[1]!);
      const it = b.it;
      const other = it?.ref === 'trigger_object' ? target(m[2]!, b) : null;
      const away = (what: Ref) => move(what, 'exile', { counters: { time: n }, gainSuspend: true });
      return n && it && other ? [node('may_do', { effects: [away(it)], then: [away(other)] })] : null;
    },
  ],
  // Tales of the Ancestors.
  [
    /^Each player with fewer cards in hand than the player with the most cards in hand draws cards equal to the difference\.$/i,
    () => {
      const theirs = { kind: 'cards', zone: 'hand', who: 'you', player: EACH };
      return [node('draw', { amount: { kind: 'sum', parts: [{ kind: 'cards', zone: 'hand', who: 'each', most: true }, { ...theirs, times: -1 }] }, who: each('each') })];
    },
  ],
  // Kitt Kanto, Mayhem Diva.
  [
    /^You may tap (\w+) untapped creatures you control\. (When you do, (target creature that player controls .+))$/i,
    (m, b) => {
      const n = num(m[1]!);
      const then = n && b.player && apart(m[3]!, b);
      return n && then ? [node('may_do', { effects: [node('tap_choice', { filter: { ...CREATURE, controller: 'you' }, amount: n })], then: [reflexive(m[2]!, then.effects, then.targets)] })] : null;
    },
  ],
  // "Prevent all combat damage that would be dealt by creatures other than target creature this turn."
  [
    /^Prevent all combat damage that would be dealt by creatures other than (target creature) this turn\.$/i,
    (m, b) => {
      const but = target(m[1]!, b);
      return but && [node('prevent', { amount: 'all', combat: true, by: all(like({ ...CREATURE, otherThan: but })) })];
    },
  ],
  // Transcendence.
  [/^You gain (\d+) life for each 1 life you lost\.$/i, (m) => [node('gain_life', { amount: { kind: 'event', times: Number(m[1]) }, who: { ref: 'you' } })]],
  // Transforming Flourish.
  [
    /^Destroy (target .+?)\. If that permanent is destroyed this way, its controller exiles cards from the top of their library until they exile a nonland card, then they may cast that card without paying its mana cost\.$/i,
    (m, b) => {
      const what = target(m[1]!, b);
      if (!what) return null;
      const found = [node('exile_until', { who: { ref: 'you' }, filter: { notTypes: ['Land'] } }), node('cast_free', { what: CREATED })];
      return [node('destroy', { what }), when(amountIs(some({ kind: 'moved_this_way', how: 'destroyed' }), 'ge', 1), [node('players_do', { players: whoseIs(what), effects: found })])];
    },
  ],
  // "… that player may exile a card from their graveyard. If the player doesn't, creatures they control can't attack you this turn."
  [
    /^That player may exile a card from their graveyard\. If the player doesn't, creatures they control can't attack you this turn\.$/i,
    (_m, b) => {
      const who = b.player ?? { ref: 'turn_player' };
      const one = choose(all(like({ zone: 'graveyard', ownedBy: who })), { chooser: who, amount: 1, then: [move(CREATED, 'exile')] });
      return [node('unless_does', { payer: who, action: [one], effects: [node('modify', { what: all(like({ ...CREATURE, controlledBy: who })), combat: { cantAttackYou: true }, until: 'eot' })] })];
    },
  ],
  // "Put a coin counter on this artifact. When you do, you may cast target instant or sorcery card with mana value equal to the number of coin counters …"
  [
    /^(Put an? (\w+) counter on ~)\. When you do, (you may cast target .+? card) with mana value equal to the number of \2 counters on ~ (from your graveyard without paying its mana cost\..*)$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const then = first?.length && apart(`${m[3]} ${m[4]}`, b);
      if (!first || !then || then.targets.length !== 1) return null;
      Object.assign((then.targets[0]!.filter ??= {}), { manaValue: { op: 'eq', n: { kind: 'counters', of: SELF, counter: m[2]! } } });
      return [...first, reflexive(cap(m[0]!.slice(m[1]!.length + 2)), then.effects, then.targets)];
    },
  ],
  // Illicit Auction; Pain's Reward; Mages' Contest.
  [
    new RegExp(`^Each player may bid life for control of (target creature)\\. You start the bidding with a bid of (\\d+)\\. ${BIDS} and gains control of the creature\\.$`, 'i'),
    (m, b) => {
      const what = target(m[1]!, b);
      return what && [node('bid_life', { who: each('each'), amount: Number(m[2]), effects: [node('gain_control', { what, to: WON() })] })];
    },
  ],
  [
    new RegExp(`^Each player may bid life\\. You start the bidding with a bid of any number\\. ${BIDS} and draws (\\w+) cards\\.$`, 'i'),
    (m) => {
      const n = num(m[1]!);
      return n ? [node('bid_life', { who: each('each'), amount: 'any', effects: [node('draw', { amount: n, who: WON() })] })] : null;
    },
  ],
  [
    new RegExp(`^You and (target spell)'s controller bid life\\. You start the bidding with a bid of (\\d+)\\. ${BIDS}\\. If you win the bidding, counter that spell\\.$`, 'i'),
    (m, b) => {
      const what = target(m[1]!, b);
      return what && [node('bid_life', { who: whoseIs(what), amount: Number(m[2]), effects: [when(cond('player_is_you', { who: WON() }), [node('counter', { what })])] })];
    },
  ],
];

export const LESSER_LINES: OtherWords[] = [
  // Zareth San, the Trickster (CR 508.4: attacking whom its controller chooses).
  [
    /^(\{.+), (Return an unblocked attacking [A-Z]\w+ you control to its owner's hand): Put (?:~|this card) from your hand onto the battlefield tapped and attacking\.$/,
    (m) => [
      {
        line: `${m[1]}, ${m[2]}: Draw a card.`,
        add: (a: AbilityNode) => (a.kind === 'activated' ? void Object.assign(a, { effects: [move(SELF, 'battlefield', { tapped: true, attacking: true })], zone: 'hand' }) : false),
      },
    ],
  ],
  // Syr Gwyn, Hero of Ashvale (CR 702.6e).
  [
    /^(Equipment you control have equip) ([A-Z]\w+) (\{[^}]+\})\.$/,
    (m) => [
      {
        line: `${m[1]} ${m[3]}.`,
        add: (a: AbilityNode) => {
          const k = a.kind === 'static' ? (a.effect.keywords as { cost?: string; abilities?: AbilityNode[] }[] | undefined)?.[0] : null;
          const at = k?.abilities?.[0] as { text: string; targets?: { filter?: object; text?: string }[] } | undefined;
          if (!k || !at?.targets?.[0]) return false;
          Object.assign(k, { cost: `${m[2]} ${m[3]}` });
          Object.assign(at, { text: `Equip ${m[2]} ${m[3]}` });
          Object.assign(at.targets[0], { filter: { ...at.targets[0].filter, subtypes: [m[2]!] }, text: `target ${m[2]} creature you control` });
        },
      },
    ],
  ],
  // Jasmine Boreal of the Seven.
  [
    /^Creatures you control with no abilities can't be blocked by creatures with abilities\.$/,
    (m) => [rule({ type: 'continuous', affected: all(like({ ...CREATURE, controller: 'you', noAbilities: true })), combat: { cantBeBlockedBy: { ...CREATURE, except: { noAbilities: true } } } }, m[0]!)],
  ],
  // Masako the Humorless.
  [
    /^Tapped creatures you control can block as though they were untapped\.$/,
    (m) => [rule({ type: 'continuous', affected: all(like({ ...CREATURE, controller: 'you', tapped: true })), rules: ['block_while_tapped'] }, m[0]!)],
  ],
  // Ground Seal; Dennick, Pious Apprentice.
  [
    /^Cards in graveyards can't be the targets of spells or abilities\.$/,
    (m) => [rule({ type: 'continuous', affected: all({ zone: 'graveyard' }), keywords: [{ id: 'untargetable' }] }, m[0]!)],
  ],
  // Scourge of the Skyclaves (CR 604.3).
  [
    /^~'s power and toughness are each equal to (\d+) minus the highest life total among players\.$/,
    (m) => {
      const n = { kind: 'life', who: each('each'), most: true, times: -1, plus: Number(m[1]) };
      return [rule({ type: 'continuous', affected: SELF, setLayer: '7a', setPower: n, setToughness: n }, m[0]!)];
    },
  ],
  // Solemn Doomguide.
  [
    /^(Each creature card in your graveyard) that's an? ([A-Z]\w+(?:, [A-Z]\w+)*), and\/or ([A-Z]\w+) (has unearth .+)$/,
    (m) => [
      {
        line: `${m[1]} ${m[4]}`,
        add: (a: AbilityNode) => {
          const f = a.kind === 'static' ? (a.effect.affected as { filter?: Record<string, unknown> } | undefined)?.filter : null;
          return f ? void Object.assign(f, { subtypes: [...m[2]!.split(', '), m[3]!] }) : false;
        },
      },
    ],
  ],
  // Transmogrant's Crown (CR 702.6a: one cost or the other).
  [/^Equip (\{[^}]+\}) or (\{[^}]+\})$/, (m) => [`Equip ${m[1]}`, `Equip ${m[2]}`]],
  // Tui and La, Moon and Ocean.
  [/^Whenever ~ becomes? untapped, (.+) on them\.$/, (m) => [`Whenever ~ becomes untapped, ${m[1]} on it.`]],
];

export const LESSER_REWORDED: readonly (readonly [RegExp, string | ((...m: string[]) => string)])[] = [
  // Cursed Wombat.
  [/^put an additional (\S+ counter on it)\./i, 'Put a $1.'],
  // Elegy Acolyte.
  [/\bdraw another card\b/g, 'draw a card'],
  // Banewhip Punisher.
  [/\b(target creature) that has (an? \S+ counter on it)/gi, '$1 with $2'],
  // Parallax Wave and its like.
  [/^Each player returns to the battlefield all cards they own exiled with (?:it|~)\./i, "Return all cards exiled with ~ to the battlefield under their owners' control."],
];

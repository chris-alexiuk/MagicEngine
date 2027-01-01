import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { as } from './brink.js';
import { like, when } from './loose.js';
import { all, choose, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { cond, CREATURE, IT, node, rule, SELF, triggered } from './rarer.js';
import { CREATED, move, YOU, type Reader } from './whole.js';

/** Stickers and tickets (CR 123, 107.17a). What is on the sheets themselves is read where a card's text is (`parser.ts`). */

const AIMED: Ref = { ref: 'target', index: 0 };
const HOST: Ref = { ref: 'attached' };
const ANY = { what: 'any', filter: { types: ['Creature', 'Planeswalker', 'Battle'] }, text: 'any target' };
const KINDS: Record<string, string> = { name: 'name', art: 'art', ability: 'ability', 'power and toughness': 'power_toughness' };
const YOURS = { owner: 'you' };
/** What a sticker may be put on; `null`: the thing already spoken of. */
const PLACES: [RegExp, object | null][] = [
  [/^(?:it|~|this (?:creature|enchantment|aura|equipment|vehicle))$/i, null],
  [/^a nonland permanent you own$/, { ...YOURS, notTypes: ['Land'] }],
  [/^a creature you own$/, { ...YOURS, ...CREATURE }],
  [/^a creature you own that entered this turn$/, { ...YOURS, ...CREATURE, enteredThisTurn: true }],
  [/^a creature card in your graveyard$/, { ...YOURS, ...CREATURE, zone: 'graveyard' }],
];
const tickets = (words: string): EffectNode => node('get_counters', { who: YOU, counter: 'ticket', amount: words.split('{TK}').length - 1 });
/** "put a name sticker on it": whether to is asked with which. */
function put(words: string, it: Ref | null, more: object = {}): EffectNode | null {
  const m = /^put (an?|up to two) (?:(name|art|ability|power and toughness) )?stickers? on (.+)$/i.exec(words);
  const place = m && PLACES.find(([re]) => re.test(m[3]!));
  if (!m || !place) return null;
  return node('put_sticker', { ...(m[2] ? { sticker: KINDS[m[2]] } : {}), ...(m[1] === 'up to two' ? { amount: 2 } : {}), ...(place[1] ? { among: place[1] } : { what: it ?? SELF }), ...more });
}
const onIt = (b: Binder): Ref => (b as unknown as { it: Ref | null }).it ?? SELF;
const stickers = (more: object) => ({ kind: 'stickers', ...more });
const puts = (more: object = {}) => ({ type: 'puts_sticker', ...more });
const activated = (text: string, cost: object, effects: EffectNode[], more: object = {}) => ({ kind: 'activated', text, cost, effects, ...more }) as unknown as AbilityNode;
const more = (line: string, change: (a: AbilityNode & Record<string, unknown>) => object | false, text: string) => as(line, change as never, text);
/** Said of a stickered thing where the common words say it of one that isn't. */
const stickered = (line: string, kind: string | true, text: string) =>
  more(line, (a) => {
    const targets = a.targets as { filter: object }[] | undefined;
    return targets?.length ? { targets: targets.map((t, i) => (i === targets.length - 1 ? { ...t, filter: { ...t.filter, stickered: kind } } : t)) } : false;
  }, text);

export const STICKERS: Reader[] = [
  [/^You get ((?:\{TK\})+)\.$/i, (m) => [tickets(m[1]!)]],
  [/^You get (\w+) \{TK\}\.$/i, (m) => { const n = num(m[1]!); return n === null ? null : [node('get_counters', { who: YOU, counter: 'ticket', amount: n })]; }],
  [/^You (?:get ((?:\{TK\})+), then you )?may (put .+?)\.$/i, (m, b) => { const it = put(m[2]!, onIt(b)); return it && [...(m[1] ? [tickets(m[1])] : []), it]; }],
  // Wizards of the _____.
  [
    /^You may (put a name sticker on it), then look at the top X cards of your library, where X is the number of unique vowels on that sticker\. Put one of those cards into your hand and the rest on the bottom of your library in any order\.$/i,
    (m, b) => { const it = put(m[1]!, onIt(b)); return it && [it, node('dig', { amount: { kind: 'sticker_vowels' }, take: 1, to: 'hand', rest: 'bottom', order: 'any' })]; },
  ],
  // Roxi, Publicist to the Stars.
  [/^Distribute up to two art stickers among one or two nonland permanents you own\.$/i, () => [node('put_sticker', { sticker: 'art', amount: 2, among: PLACES[1]![1]! })]],
  // Pin Collection.
  [/^You may put an ability sticker with ticket cost X or less on it without paying that sticker's ticket cost\.$/i, (_, b) => [node('put_sticker', { sticker: 'ability', free: { kind: 'x' }, what: onIt(b) })]],
];

export const STICKER_LINES: OtherWords[] = [
  // Of sheets.
  [
    /^Whenever you cast a spell, ~ gets \+X\/\+X until end of turn, where X is the amount of generic mana in that spell's mana cost\.$/,
    (m) => {
      const n = { kind: 'stat', stat: 'generic_mana', of: IT };
      return [triggered(m[0]!, { type: 'cast', who: 'you' }, [node('modify', { what: SELF, power: n, toughness: n, until: 'eot' })])];
    },
  ],
  [
    /^Whenever ~ attacks, tap each creature an opponent controls with the same power and\/or same toughness as ~\.$/,
    (m) => {
      const same = (stat: string) => ({ [stat]: { op: 'eq', n: { kind: 'stat', stat, of: SELF } } });
      return [triggered(m[0]!, { type: 'attacks', subject: SELF }, [node('tap', { what: all(like({ ...CREATURE, controller: 'opponent', anyOf: [same('power'), same('toughness')] })) })])];
    },
  ],
  [
    /^Whenever ~ attacks, if it's not a Brushwagg, it gets \+X\/\+0 until end of turn, where X is the number of supertypes, card types, and subtypes it has\.$/,
    (m) => [triggered(m[0]!, { type: 'attacks', subject: SELF }, [node('modify', { what: SELF, power: { kind: 'stat', stat: 'all_types', of: SELF }, toughness: 0, until: 'eot' })], { condition: cond('is', { of: SELF, filter: { except: { subtypes: ['Brushwagg'] } } }) })],
  ],
  // (… and Bamboozling Beeble.)
  [
    /^((?:\{1\}, )?\{T\}): The next time target player would roll one or more dice this turn, instead they roll that many dice plus one(?:, then| and) you choose one of those rolls to ignore\.$/,
    (m) => [activated(m[0]!, { ...(m[1]!.startsWith('{1}') ? { mana: '{1}' } : {}), tap: true }, [node('player_effect', { who: AIMED, rule: 'one_roll_ignored', until: 'eot' })], { targets: [{ what: 'player', text: 'target player' }] })],
  ],
  [
    /^(?:Metalcraft — )?This permanent has protection from noncreature permanents as long as you control three or more artifacts\.$|^(?:Metalcraft — )?~ has protection from noncreature permanents as long as you control three or more artifacts\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, keywords: [{ id: 'protection', text: 'noncreature permanents' }], condition: cond('count', { who: 'you', filter: { types: ['Artifact'] }, min: 3 }) }, m[0]!)],
  ],
  [/^(~ must be blocked if able\.) (Whenever ~ becomes blocked, it gets \+1\/\+1 until end of turn for each creature blocking it\.)$/, (m) => [m[1]!, m[2]!]],
  // Big Winner, Croakid Amphibonaut, Grabby Tabby, Sanguine Sipper, Scared Stiff (CR 123.4).
  [
    /^~ has (\w+) as long as you control a stickered permanent\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, keywords: [{ id: m[1]!.replace(' ', '_') }], condition: cond('count', { filter: { stickered: true }, min: 1, who: 'you' }) }, m[0]!)],
  ],
  // _____ _____ _____ Trespasser.
  [
    /^(\{3\}\{U\}): ~ gets \+1\/\+0 until end of turn for each name sticker on it\. It can't be blocked this turn\.$/,
    (m) => [activated(m[0]!, { mana: m[1] }, [node('modify', { what: SELF, power: stickers({ sticker: 'name', of: SELF }), toughness: 0, until: 'eot' }), node('modify', { what: SELF, rules: ['cant_be_blocked'], until: 'eot' })])],
  ],
  // _____ _____ Rocketship.
  [
    /^Whenever ~ attacks, choose a letter\. ~ gets \+1\/\+1 until end of turn for each name sticker on it that begins with the chosen letter\.$/,
    (m) => {
      const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
      const grows = (c: string) => { const n = stickers({ sticker: 'name', of: SELF, begins: c }); return [node('modify', { what: SELF, power: n, toughness: n, until: 'eot' })]; };
      return [triggered(m[0]!, { type: 'attacks', subject: SELF }, [node('choose_one', { labels: letters, options: letters.map(grows) })])];
    },
  ],
  // _____ Balls of Fire.
  [
    /^Whenever you put a sticker on ~, it deals damage equal to the number of (\w)'s in name stickers on ~ to any target\.$/,
    (m) => [triggered(m[0]!, puts({ subject: SELF }), [node('deal_damage', { amount: stickers({ sticker: 'name', of: SELF, stat: 'letter', letter: m[1] }), to: AIMED })], { targets: [ANY] })],
  ],
  // Make a _____ Splash.
  [
    /^Whenever you put a sticker on ~, tap up to X target creatures, where X is the number of (\w)'s in name stickers on ~\.$/,
    (m) => {
      const count = stickers({ sticker: 'name', of: SELF, stat: 'letter', letter: m[1] });
      const targets = [{ what: 'object', filter: { zone: 'battlefield', ...CREATURE }, upTo: true, countAmount: count, text: 'up to X target creatures' }];
      return [triggered(m[0]!, puts({ subject: SELF }), [node('tap', { what: AIMED })], { targets })];
    },
  ],
  // A Good Day to Pie; Unlawful Entry.
  [
    /^Whenever you put an? (name|art) sticker on a creature, you may return (?:this card|~) from your graveyard to your hand\.$/,
    (m) => [triggered(m[0]!, puts({ sticker: m[1], subject: all(like(CREATURE)) }), [node('may', { effects: [move(SELF, 'hand')] })], { zone: 'graveyard' })],
  ],
  // Ambassador Blorpityblorpboop (CR 123.8a).
  [
    /^At the beginning of each combat, you may have ~'s base power become equal to the total power of all stickers on permanents you control and its base toughness become equal to those stickers' total toughness\.$/,
    (m) => {
      const total = (stat: string) => stickers({ stat, filter: { controller: 'you' } });
      const becomes = node('modify', { what: SELF, setPower: total('power'), setToughness: total('toughness'), until: 'game' });
      return [triggered(m[0]!, { type: 'phase', step: 'beginning_of_combat', whose: 'each' }, [node('may', { effects: [becomes] })])];
    },
  ],
  // Baaallerina; Proficient Pyrodancer; Sword-Swallowing Seraph.
  [/^(.+: (?:Put .+ on )?[Aa]nother target creature) with an? (name|art) sticker on it(.*\.)$/, (m) => [stickered(`${m[1]}${m[3]}`, KINDS[m[2]!]!, m[0]!)]],
  // Clandestine Chameleon (CR 123.7a).
  [
    /^~ has all abilities of ability stickers on other permanents you own and cards in your graveyard\.$/,
    (m) => {
      const has = (filter: object) => rule({ type: 'continuous', affected: SELF, abilitiesOf: all(like(filter)), sticker: 'ability' }, m[0]!);
      return [has({ ...YOURS, other: true }), has({ ...YOURS, zone: 'graveyard' })];
    },
  ],
  // Pin Collection.
  [
    /^(Equipped creature gets \+1\/\+1) and has all abilities of ability stickers on ~\.$/,
    (m) => [`${m[1]}.`, rule({ type: 'continuous', affected: HOST, abilitiesOf: SELF, sticker: 'ability' }, m[0]!)],
  ],
  // Done for the Day.
  [
    /^At the beginning of your end step, if you control an Employee, a Performer, or a Robot, you may get \{TK\} or create a Treasure token\. If you control all three, you may (put a sticker on a nonland permanent you own)\.$/,
    (m) => {
      const has = ['Employee', 'Performer', 'Robot'].map((t) => cond('count', { who: 'you', filter: { subtypes: [t] }, min: 1 }));
      return [
        more('At the beginning of your end step, create a Treasure token.', (a) => {
          const one = node('choose_one', { labels: ['Get {TK}', 'Create a Treasure token', 'Neither'], options: [[tickets('{TK}')], a.effects, []] });
          return { condition: cond('or', { any: has }), effects: [one, when(cond('and', { all: has }), [put(m[1]!, null)!])] };
        }, m[0]!),
      ];
    },
  ],
  // Fight the _____ Fight; Last Voyage of the _____.
  [
    /^Enchanted creature gets \+(\d)\/\+(\d) for each name sticker on ~ with (eight or more|seven or fewer) letters\.$/,
    (m) => {
      const n = stickers({ sticker: 'name', of: SELF, letters: m[3] === 'eight or more' ? { op: 'ge', n: 8 } : { op: 'le', n: 7 } });
      const times = (x: string) => (x === '0' ? 0 : { ...n, ...(x === '1' ? {} : { times: Number(x) }) });
      return [rule({ type: 'continuous', affected: HOST, power: times(m[1]!), toughness: times(m[2]!) }, m[0]!)];
    },
  ],
  // Goblin Airbrusher; Wee Champion.
  [
    /^Whenever you place a sticker, create a Treasure token\. If it's an art sticker, instead create two Treasure tokens\.$/,
    (m) => [
      more('Whenever you cast a spell, create a Treasure token.', () => ({ trigger: puts({ except: 'art' }) }), m[0]!),
      more('Whenever you cast a spell, create two Treasure tokens.', () => ({ trigger: puts({ sticker: 'art' }) }), m[0]!),
    ],
  ],
  [
    /^Whenever you place a sticker, ~ gets \+1\/\+1 until end of turn\. If it's an art sticker, instead put a \+1\/\+1 counter on ~\.$/,
    (m) => [
      triggered(m[0]!, puts({ except: 'art' }), [node('modify', { what: SELF, power: 1, toughness: 1, until: 'eot' })]),
      triggered(m[0]!, puts({ sticker: 'art' }), [node('add_counters', { what: SELF, counter: '+1/+1', amount: 1 })]),
    ],
  ],
  // Lineprancers.
  [
    /^(\{3\}\{G\}: Target creature you don't control blocks target creature you control) with a power and toughness sticker on it other than ~( this turn if able\.)$/,
    (m) => [
      activated(m[0]!, { mana: '{3}{G}' }, [node('must_block', { what: AIMED, attacker: { ref: 'target', index: 1 } })], {
        targets: [
          { what: 'object', filter: { zone: 'battlefield', ...CREATURE, controller: 'opponent' }, text: "target creature you don't control" },
          { what: 'object', filter: { zone: 'battlefield', ...CREATURE, controller: 'you', stickered: 'power_toughness', other: true }, text: 'target creature you control with a power and toughness sticker on it' },
        ],
      }),
    ],
  ],
  // Wicker Picker (CR 702.33h).
  [
    /^Creature spells you cast have sticker kicker \{1\}\.$/,
    (m) => {
      const then = [tickets('{TK}'), node('put_sticker', { what: SELF })];
      const option = rule({ type: 'cast_option', id: 'sticker_kicker', kind: 'additional', cost: { mana: '{1}' }, then }, m[0]!);
      return [rule({ type: 'spell_keyword', keyword: 'sticker_kicker', keywords: [{ id: 'sticker_kicker', cost: '{1}', abilities: [option] }], filter: CREATURE }, m[0]!)];
    },
  ],
  // Park Bleater.
  [/^Whenever another creature you own enters, you get \{TK\}\.$/, (m) => [triggered(m[0]!, { type: 'enters', subject: all(like({ ...CREATURE, ...YOURS, other: true })) }, [tickets('{TK}')])]],
  // Roxi, Publicist to the Stars.
  [
    /^~'s power is equal to the number of permanents you control with an art sticker plus the number of cards in your graveyard with an art sticker\.$/,
    (m) => {
      const parts = [{ kind: 'count', filter: { controller: 'you', stickered: 'art' } }, { kind: 'cards', zone: 'graveyard', who: 'you', filter: { stickered: 'art' } }];
      return [rule({ type: 'continuous', affected: SELF, setLayer: '7a', setPower: { kind: 'sum', parts } }, m[0]!)];
    },
  ],
  // Scampire.
  [/^(\{3\}\{B\}: Return target creature card) with a sticker on it( from your graveyard to the battlefield\..+)$/, (m) => [stickered(`${m[1]}${m[2]}`, true, m[0]!)]],
  // Tusk and Whiskers.
  [
    /^Whenever you put an ability sticker on a creature, put a \+1\/\+1 counter on that creature\.$/,
    (m) => [triggered(m[0]!, puts({ sticker: 'ability', subject: all(like(CREATURE)) }), [node('add_counters', { what: IT, counter: '+1/+1', amount: 1 })])],
  ],
  // Last Voyage of the _____ (CR 303.4).
  [
    /^When ~ enters, you may put a name sticker on it, then it becomes an Aura with enchant creature\. Return a creature card from your graveyard to the battlefield and attach ~ to it\.$/,
    (m) => {
      const back = choose(all(like({ zone: 'graveyard', ...YOURS, ...CREATURE })), { amount: 1, then: [node('reanimate_attach', { becomeAura: true, what: CREATED })] });
      // (With no creature card to return, it is an Aura attached to nothing: CR 704.5m.)
      const some = cond('graveyard', { filter: CREATURE, op: 'ge', n: 1 });
      return [triggered(m[0]!, { type: 'enters', subject: SELF }, [node('put_sticker', { sticker: 'name', what: SELF }), when(some, [back], [move(SELF, 'graveyard')])])];
    },
  ],
];

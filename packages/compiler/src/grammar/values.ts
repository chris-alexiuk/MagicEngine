import type { AbilityNode, AmountExpr, ConditionNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { parsePlayerRef } from './nouns.js';
import { all, choose, each, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { cap, cards, CREATED, effectsOf, manaValue, move, YOU, type Reader } from './whole.js';

/**
 * Mana, and mana values: what a card's mana value is compared with or counts for ("When you discard a card this way, … equal to its mana
 * value"), spells cast from among some cards for nothing, and mana made of what a cost took.
 */
const node = (type: string, more: object = {}): EffectNode => ({ type, ...more }) as EffectNode;
const EACH: Ref = { ref: 'each_player' };
const LOOKED: Ref = { ref: 'looked_at' };
const HERE: Ref = { ref: 'target', index: 0 };
const is = (of: Ref, filter: ObjectFilter): ConditionNode => ({ type: 'is', of, filter }) as ConditionNode;
const lose = (who: Ref, amount: AmountExpr | number): EffectNode => node('lose_life', { amount, who });

/** What a card did "this way", and how the moves of a resolution are asked about it. */
const HOW: Record<string, string> = { discard: 'discarded', exile: 'exiled', reveal: 'hand' };
/** "equal to that card's mana value", "where X is its mana value": X, which is worked out as the ability is made (CR 603.12). */
const asX = (s: string): string =>
  s
    .replace(/\b(deals?) damage equal to (?:that card's|the exiled card's|the discarded card's|its) mana value\b/, '$1 X damage')
    .replace(/\b(mills?) cards equal to (?:that card's|its) mana value\b/, '$1 X cards')
    .replace(/, where X is (?:that card's mana value|the mana value of that card)(?=\.)/, '')
    .replace(/\bmana value less than or equal to the mana value of the discarded card\b/, 'mana value X or less');

/** Cards somebody may cast "from among": where they are. */
function among(words: string, b: Binder): ObjectFilter | null {
  if (words === 'your hand, from your graveyard, or from among cards you own in exile') return { anyOf: (['hand', 'graveyard', 'exile'] as const).map((zone) => ({ zone, owner: 'you' as const })) };
  if (words === 'among face-up cards your opponents own from exile') return { zone: 'exile', owner: 'opponent', faceDown: false } as ObjectFilter;
  if (words === 'your graveyard') return { zone: 'graveyard', owner: 'you' };
  void b;
  return null;
}
const spellCard = (words: string, b: Binder): ObjectFilter | null => (/^(?:an? )?(?:spells?|cards?)$/.test(words) ? {} : cards(words.replace(/^an? /, '').replace(/ and\/or /, ' or ').replace(/ spell(s?)$/, ' card$1'), b));

export const VALUES: Reader[] = [
  // The Ancient One; Summon: Kujata; Argentum Masticore; Hidetsugu, Devouring Chaos; Yuna's Whistle: a reflexive ability (CR 603.12), for as much as the card's mana value.
  [
    /^(.+?\.) When (?:you (discard|exile|reveal)|(one or more) nonland cards are exiled) (an? .*?card)?(?: ?this way), (.+)$/s,
    (m, b) => {
      if (Boolean(m[3]) === Boolean(m[4])) return null;
      const kind = m[4] && !/^an? card$/.test(m[4]) ? cards(m[4].replace(/^an? /, ''), b) : m[3] ? { notTypes: ['Land'] } : {};
      const first = kind && effectsOf(m[1], b);
      if (!first?.length) return null;
      const own = b.clone();
      Object.assign(own, { targets: [], damaged: null, it: null, player: null, xAllowed: true });
      const said = m[3] ? m[5]!.replace(/\bthat many\b/, 'X') : asX(m[5]!);
      const effects = effectsOf(cap(said), own);
      if (!effects?.length || own.unsupported || /\b(?:that card|its) mana value\b/.test(said)) return null;
      // Calibrated Blast: the card found, asked about while it is the last one revealed (it goes back into the library).
      // Yuna's Whistle: it is in the hand, as the only card that went there.
      const found = m[2] === 'reveal' && first[0]!.type === 'exile_until' && first[0]!.reveal === true;
      if (m[2] === 'reveal' && !found && (first[0]!.type !== 'reveal_until' || first[0]!.to !== 'hand')) return null;
      const moved = { kind: 'moved_this_way', how: m[3] ? 'exiled' : HOW[m[2]!], ...(kind!.types ? { types: kind!.types } : {}), ...(kind!.notTypes ? { notTypes: kind!.notTypes } : {}) } as AmountExpr;
      const counts = said !== m[5];
      const text = `When ${m[3] ? 'one or more nonland cards are exiled' : `you ${m[2]} ${m[4]}`} this way, ${m[5]}`;
      const ability = { kind: 'triggered', text, trigger: { type: 'reflexive' }, effects, ...(own.targets.length ? { targets: own.targets } : {}) };
      const makes = node('reflexive', { ...(counts ? { amount: m[3] ? moved : found ? { kind: 'stat', stat: 'mana_value', of: CREATED } : { ...moved, stat: 'mana_value' }, ...(m[3] ? {} : { anyway: true }) } : {}), abilities: [ability] });
      if (found) return [first[0]!, node('if', { cond: is(CREATED, kind!), effects: [makes] }), ...first.slice(1)];
      return [...first, node('if', { cond: { type: 'amount', amount: moved, op: 'ge', n: 1 }, effects: [makes] })];
    },
  ],
  // Extinction Event; Mutinous Massacre; Thanos, the Mad Titan.
  [
    /^(.*?)Choose odd or even\. (.+)$/s,
    (m, b) => {
      const first = m[1] ? effectsOf(m[1], b) : [];
      const rest = first && effectsOf(m[2], b);
      return rest?.length && JSON.stringify(rest).includes('"manaValueParity":"chosen"') ? [...first!, node('choose_value', { choice: 'word', options: ['odd', 'even'], scope: 'resolution' }), ...rest] : null;
    },
  ],
  // Kaya the Inexorable; Ashiok, Nightmare Muse.
  [
    /^You may cast (an? .*?spell|up to (\w+) spells) from (.+?) without paying (?:its mana cost|their mana costs)\.$/,
    (m, b) => {
      const where = among(m[3]!, b);
      const what = m[2] ? {} : spellCard(m[1]!, b);
      const n = m[2] ? num(m[2]) : 1;
      return where && what && n ? [node('cast_among_free', { what: all(where), ...(Object.keys(what).length ? { filter: what } : {}), amount: n })] : null;
    },
  ],
  // Chandra Ablaze; Izzet Chemister.
  [
    /^Cast any number of (.*?cards) (from your graveyard|exiled with ~) without paying their mana costs\.$/,
    (m, b) => {
      const what = spellCard(m[1]!, b);
      return what && [node('cast_among_free', { what: m[2] === 'exiled with ~' ? { ref: 'exiled_with' } : all({ zone: 'graveyard', owner: 'you' }), ...(Object.keys(what).length ? { filter: what } : {}) })];
    },
  ],
  // Knowledge Exploitation.
  [
    /^Search (target opponent)'s library for an? (.+? card)\. You may cast that card without paying its mana cost\. Then that player shuffles\.$/,
    (m, b) => {
      const them = parsePlayerRef(m[1]!, b);
      const filter = cards(m[2]!, b);
      return them && filter && [node('search', { filter: { zone: 'library', ...filter }, amount: 1, upTo: true, to: 'library', library: them, then: [node('cast_among_free', { what: CREATED, amount: 1 })] }), node('shuffle', { who: them })];
    },
  ],
  // Galvanoth.
  [
    /^You may look at the top card of your library\. You may cast it without paying its mana cost if it's an? (.+? spell)\.$/,
    (m, b) => {
      const filter = spellCard(m[1]!, b);
      return filter && [node('may', { effects: [node('look_at_top', { amount: 1, who: YOU }), node('cast_among_free', { what: LOOKED, filter, amount: 1 })] })];
    },
  ],
  // Flotsam.
  [
    /^(Each opponent mills \w+ cards), then you may cast a spell from each opponent's graveyard without paying its mana cost\. If a spell cast this way would be put into a graveyard, exile it instead\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      return first?.length ? [...first, node('for_each', { players: each('opponents'), effects: [node('cast_among_free', { what: all({ zone: 'graveyard', ownedBy: EACH }), amount: 1, exileOnLeave: true })] })] : null;
    },
  ],
  // Author of Shadows.
  [
    /^Exile all opponents' graveyards\. Choose a (.+? card) exiled this way\. (You may cast that card for as long as it remains exiled, and .+)$/,
    (m, b) => {
      const first = effectsOf("Exile all opponents' graveyards.", b);
      const filter = cards(m[1]!, b);
      const c = b.clone();
      c.it = c.card = CREATED;
      c.named = { ...c.named, 'that card': CREATED };
      const may = filter && effectsOf(m[2], c);
      return first?.length && may?.length ? [...first, choose({ ref: 'exiled_this_way' } as Ref, { filter, amount: 1, then: may })] : null;
    },
  ],
  // Sorin the Mirthless.
  [
    /^Look at the top card of your library\. You may reveal that card and put it into your hand\. If you do, you lose life equal to its mana value\.$/,
    () => [node('look_at_top', { amount: 1, who: YOU }), node('may', { effects: [lose(YOU, manaValue(LOOKED)), move(LOOKED, 'hand')] })],
  ],
  // Runo Stromkirk.
  [
    /^Look at the top card of your library\. You may reveal that card\. If an? (.+? card(?: with [^,]+)?) is revealed this way, (.+)$/s,
    (m, b) => {
      const filter = cards(m[1]!, b);
      const then = filter && effectsOf(m[2], b);
      return then?.length ? [node('look_at_top', { amount: 1, who: YOU }), node('may', { effects: [node('look_at_top', { amount: 1, who: YOU, reveal: true }), node('if', { cond: is(LOOKED, filter!), effects: then })] })] : null;
    },
  ],
  // Duskmantle Seer.
  [
    /^Each player reveals the top card of their library, loses life equal to that card's mana value, then puts it into their hand\.$/,
    () => [node('for_each', { players: each('each'), effects: [node('look_at_top', { amount: 1, who: EACH, reveal: true }), lose(EACH, manaValue(LOOKED)), move(LOOKED, 'hand')] })],
  ],
  // Demonlord Belzenlok.
  [
    /^Exile cards from the top of your library until you exile a nonland card, then put that card into your hand\. If the card's mana value is (\d+) or greater, repeat this process\. ~ deals 1 damage to you for each card put into your hand this way\.$/,
    (m) => [
      node('process_steps', {
        effects: [
          node('exile_until', { who: YOU, filter: { notTypes: ['Land'] } }),
          // (Asked while it is in exile: in the hand it is another object.)
          node('if', { cond: { type: 'amount', amount: manaValue(CREATED), op: 'ge', n: Number(m[1]) }, effects: [move(CREATED, 'hand'), node('repeat_process')], else: [move(CREATED, 'hand')] }),
        ],
      }),
      node('deal_damage', { amount: { kind: 'moved_this_way', how: 'hand' }, to: YOU }),
    ],
  ],
  // Mists of Lórien.
  [
    /^Return (target nonland permanent) and each other nonland permanent with the same mana value as that permanent to their owners' hands\.$/,
    (m, b) => {
      const t = b.addTarget({ what: 'object', filter: { notTypes: ['Land'] }, text: m[1]! });
      return [move(all({ notTypes: ['Land'], manaValue: { op: 'eq', n: manaValue(t) } } as ObjectFilter), 'hand')];
    },
  ],
  // Enchanter's Bane.
  [
    /^(Target enchantment) deals damage equal to its mana value to its controller unless that player sacrifices it\.$/,
    (m, b) => {
      const t = b.addTarget({ what: 'object', filter: { types: ['Enchantment'] }, text: cap(m[1]!).toLowerCase() });
      const them = { ref: 'controller_of', of: t } as Ref;
      return [node('may_do', { who: them, effects: [node('sacrifice', { what: t, byController: true })], then: [], else: [node('deal_damage', { amount: manaValue(t), to: them, from: t })] })];
    },
  ],
  // Quag Feast.
  [
    /^Choose target (.+?)\. (Mill \w+ cards), then destroy the chosen permanent if (its mana value is .+)\.$/,
    (m, b) => {
      const rest = effectsOf(`Destroy target ${m[1]} if ${m[3]}.`, b);
      const mill = rest && effectsOf(`${m[2]}.`, b);
      return mill?.length ? [...mill, ...rest!] : null;
    },
  ],
  // Plasm Capture.
  [
    /^(Counter target spell)\. At the beginning of your next first main phase, add X mana in any combination of colors, where X is that spell's mana value\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      return first?.length ? [...first, node('delayed', { step: 'main', whose: 'you', effects: [node('add_mana', { combination: { amount: manaValue(HERE), colors: ['W', 'U', 'B', 'R', 'G'] } })] })] : null;
    },
  ],
  // Angrath, the Flame-Chained: whatever its mana value is by then.
  [
    /^(.+?\.) Sacrifice it at the beginning of the next end step if (it has mana value \d+ or less)\.$/s,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const n = Number(/\d+/.exec(m[2]!)![0]);
      return first?.length && b.targets.length === 1 ? [...first, node('delayed', { step: 'end', effects: [node('if', { cond: is(HERE, { manaValue: { op: 'le', n } }), effects: [node('sacrifice', { what: HERE })] })] })] : null;
    },
  ],
];

const act = (text: string, cost: object, effect: object): AbilityNode => ({ kind: 'activated', text, cost, effects: [{ type: 'add_mana', ...effect }], mana: true }) as unknown as AbilityNode;
export const VALUE_LINES: OtherWords[] = [
  // Meteor Crater; Corrupted Grafstone (CR 106.5: no color, no mana).
  [
    /^(\{T\}: )Choose a color of a (permanent you control|card in your graveyard)\. Add one mana of that color\.$/,
    (m) => [`${m[1]}Add one mana of any color among ${m[2]!.replace(/^(\w+)/, '$1s')}.`],
  ],
  // Katilda, Dawnhart Prime.
  [/^\{T\}: Add one mana of any of (?:this creature|~)'s colors\.$/, (m) => [act(m[0]!, { tap: true }, { anyColor: 1, colorsAmong: { isSource: true } })]],
  // Yuriko, Blade of the Mighty.
  [
    /^During combat, players can't cast spells or activate abilities that aren't mana abilities\.$/,
    (m) => [{ kind: 'static', text: m[0]!, effect: { type: 'cast_prohibition', who: 'each', during: 'combat', activate: { nonMana: true } } } as unknown as AbilityNode],
  ],
];

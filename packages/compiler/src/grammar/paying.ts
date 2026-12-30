import type { AmountExpr, EffectNode, ObjectFilter } from '@mtg/schema';
import { parseCount } from './amounts.js';
import type { Binder } from './binder.js';
import { parseFilter } from './nouns.js';
import type { OtherWords } from './other-words.js';
import { parseAmount } from './words.js';

/**
 * What else an ability costs (CR 118, 602.1a), where parseCost doesn't know the words: which things together ("three cards with different names"),
 * from where and to where ("put a card from your hand on top of your library"), and one cost or another.
 */
type CostItem = [RegExp, (m: RegExpExecArray, b: Binder) => EffectNode[] | null];

const ANNOUNCED = /^(?:X|one or more|any number of)$/;
const pay = (type: string, more: object = {}): EffectNode => ({ type, ...more }) as EffectNode;
/** What the words say, where a cost's parts say the zone and whose themselves. */
const filterIn = (words: string, b: Binder, plural: boolean): ObjectFilter | null => {
  const pf = parseFilter(words, b);
  if (!pf || (pf.plural !== plural && !pf.invariant)) return null;
  const { zone: _z, owner: _o, ...filter } = pf.filter;
  return filter as ObjectFilter;
};
const num = (w: string): number | null => {
  const n = parseAmount(w.replace(/^an(?:other)?$/, 'a'));
  return typeof n === 'number' ? n : null;
};
const has = (f: ObjectFilter): object => (Object.keys(f).length ? { filter: f } : {});
/** "With different names", "that share a creature type": which may be chosen together. */
const TOGETHER: Record<string, object> = {
  'with different names': { distinct: true },
  'with the same name': { sharing: 'name' },
  'that share a creature type': { sharing: 'creatureType' },
  'that share a color': { sharing: 'color' },
};
const GROUP = `(${'with different names|with the same name|that share a creature type|that share a color'})`;

export const COST_ITEMS: CostItem[] = [
  // Forecast (CR 702.57a), Tetzimoc.
  [/^[Rr]eveal ~ from your hand$/, () => [pay('reveal_self')]],
  // Rot Farm Skeleton.
  [/^[Mm]ill (four|five|six|seven|eight|nine|ten) cards$/, (m) => [pay('mill', { amount: num(m[1]!)! })]],
  // Penance, Hidden Retreat, Leashling; Battlefield Scrounger.
  [
    /^[Pp]ut (a|two|three) cards? from your (hand|graveyard) on (?:(top)|the bottom) of your library$/,
    (m) => [pay('put_cards', { amount: num(m[1]!)!, from: m[2]!, to: m[3] ? 'top' : 'bottom' })],
  ],
  // Void Maw.
  [/^[Pp]ut a card exiled with ~ into its owner's graveyard$/, () => [pay('put_cards', { amount: 1, from: 'exile', to: 'graveyard', filter: { exiledWithSource: true } })]],
  // Timestream Navigator; Daniels, Temporal Agent.
  [/^[Pp]ut ~ (?:on the bottom of its owner's library|(from your graveyard) on the bottom of your library)$/, (m) => [pay('put_self', { to: 'bottom', ...(m[1] ? { from: 'graveyard' } : {}) })]],
  // Transmutation Font, Ormos, Sphinx of the Chimes, Weight of Conscience, Illuminated Folio.
  [
    new RegExp(`^([Ss]acrifice|[Dd]iscard|[Tt]ap|[Rr]eveal) (two|three|four) (.+?)(?: (from your hand))? ${GROUP}$`),
    (m, b) => {
      const verb = m[1]!.toLowerCase();
      const words = verb === 'tap' ? /^untapped (.+ you control)$/.exec(m[3]!)?.[1] : m[3];
      const inHand = verb === 'discard' || verb === 'reveal';
      if (!words || Boolean(m[4]) !== (verb === 'reveal')) return null;
      const filter = words === 'cards' && inHand ? {} : filterIn(`${words}${inHand ? ' in your hand' : ''}`, b, true);
      const type = { sacrifice: 'sacrifice', discard: 'discard', tap: 'tap_creatures', reveal: 'reveal_from_hand' }[verb]!;
      return filter && [pay(type, { amount: num(m[2]!)!, ...(inHand ? has(filter) : { filter }), ...TOGETHER[m[5]!] })];
    },
  ],
  // Baba Lysaga.
  [
    /^[Ss]acrifice up to (two|three|four) (.+)$/,
    (m, b) => {
      const filter = filterIn(m[2]!, b, true);
      return filter && [pay('sacrifice', { filter, amount: num(m[1]!)!, upTo: true })];
    },
  ],
  // Tomb of Urami.
  [
    /^[Ss]acrifice all (.+) you control$/,
    (m, b) => {
      const filter = filterIn(m[1]!, b, true);
      return filter && [pay('sacrifice', { filter, amount: 'all' })];
    },
  ],
  // Betrothed of Fire, Bloodfire Infusion; Earthlore, Tourach's Gate.
  [/^[Ss]acrifice enchanted (creature|artifact|land)$/, (m) => [pay('sacrifice', { filter: { types: [cap(m[1]!)], attachedToSource: true }, amount: 1 })]],
  [/^[Tt]ap enchanted (land|artifact)$/, (m) => [pay('tap_creatures', { amount: 1, filter: { types: [cap(m[1]!)], controller: 'you', attachedToSource: true } })]],
  // Malevolent Noble; Sky Hussar.
  [/^[Ss]acrifice an artifact or another creature$/, () => [pay('sacrifice', { filter: { anyOf: [{ types: ['Artifact'] }, { types: ['Creature'], other: true }] }, amount: 1 })]],
  [
    /^[Tt]ap (two|three|four|five) untapped (.+?)(?:,)? and\/or (.+ you control)$/,
    (m, b) => {
      const filter = filterIn(`${m[2]!.replace(/, /g, ' or ')} or ${m[3]}`, b, true);
      return filter && filter.controller === 'you' ? [pay('tap_creatures', { amount: num(m[1]!)!, filter })] : null;
    },
  ],
  // The Heralds: "sacrifice a green creature, a white creature, and a blue creature"; Urborg Panther, Magus of the Order, Emrakul's Evangel.
  [
    /^[Ss]acrifice (.+)$/,
    (m, b) => {
      const parts = m[1]!.split(/, and |, | and (?=~|an?(?:other)? |any number of )/);
      if (parts.length < 2) return null;
      const out = parts.map((p) => {
        if (p === '~') return pay('sacrifice_self');
        const what = /^(an?|another|any number of) (other )?(.+)$/.exec(p);
        const some = what?.[1] === 'any number of';
        const named = what && /^creature named ([A-Z][\w' ]+)$/.exec(what[3]!);
        const filter = named ? ({ types: ['Creature'], name: named[1]! } as ObjectFilter) : what && filterIn(what[3]!.replace(/ you control$/, ''), b, some);
        return filter && pay('sacrifice', { filter: { ...filter, ...(what![1] === 'another' || what![2] ? { other: true } : {}) }, amount: some ? 'X' : 1 });
      });
      return out.every((x) => x) ? (out as EffectNode[]) : null;
    },
  ],
  // Champion of Stray Souls.
  [
    /^[Ss]acrifice X other (.+)$/,
    (m, b) => {
      const filter = filterIn(m[1]!, b, true);
      return filter && [pay('sacrifice', { filter: { ...filter, other: true }, amount: 'X' })];
    },
  ],
  // Aether Tide, Scorched Earth; Infernal Harvest; Burn at the Stake; Kaervek's Spite.
  [
    /^[Dd]iscard X (.+ cards)$/,
    (m, b) => {
      const filter = filterIn(`${m[1]} in your hand`, b, true);
      return filter && [pay('discard', { amount: 'X', filter })];
    },
  ],
  [
    /^[Rr]eturn X (.+ you control) to their owner's hand$/,
    (m, b) => {
      const filter = filterIn(m[1]!, b, true);
      return filter && [pay('return_permanents', { amount: 'X', filter })];
    },
  ],
  [
    /^[Tt]ap any number of untapped (.+ you control)$/,
    (m, b) => {
      const filter = filterIn(m[1]!, b, true);
      return filter && [pay('tap_creatures', { amount: 'any', filter })];
    },
  ],
  [/^[Dd]iscard your hand$/, () => [pay('discard_hand')]],
  // Scrapheap Scrounger, Gallia, Despoiler of Souls: the card itself is never among them.
  [
    /^[Ee]xile (another|two other|three other|X|one or more|any number of) (.*?)cards? from your graveyard$/,
    (m, b) => {
      const some = ANNOUNCED.test(m[1]!);
      const n = some ? 'X' : num(m[1]!.replace(/ other$/, ''));
      const filter = m[2] ? filterIn(`${m[2]}card${n === 1 ? '' : 's'} in your graveyard`, b, n !== 1) : {};
      return n && filter ? [pay('exile_cards', { amount: n, other: true, ...has(filter) })] : null;
    },
  ],
  // Nethergoyf.
  [
    /^[Ee]xile any number of other cards from your graveyard with (\w+) or more card types among them$/,
    (m) => {
      const n = num(m[1]!);
      return n ? [pay('exile_cards', { amount: 'any', other: true, typesAmong: n })] : null;
    },
  ],
  // Necratog, Zombie Scavengers, Alms, Nature's Kiss (CR 404.2).
  [
    /^[Ee]xile the top (creature )?card of your graveyard$/,
    (m) => [pay('exile_cards', { amount: 1, top: true, other: true, ...(m[1] ? { filter: { types: ['Creature'] } } : {}) })],
  ],
  // Araumi of the Dead Tide.
  [
    /^[Ee]xile cards from your graveyard equal to (the number of .+)$/,
    (m, b) => {
      const amount = parseCount(m[1]!, b);
      return amount && [pay('exile_cards', { amount, other: true })];
    },
  ],
  // Thelon of Havenwood; Night Soil.
  [
    /^[Ee]xile (an?|two|three) (.+? cards?) from a( single)? graveyard$/,
    (m, b) => {
      const n = num(m[1]!)!;
      const filter = filterIn(`${m[2]} in a graveyard`, b, n > 1);
      return filter && n > 1 === Boolean(m[3]) ? [pay('exile_cards', { amount: n, anyone: true, other: true, filter, ...(m[3] ? { sharing: 'owner' } : {}) })] : null;
    },
  ],
  // Say Its Name.
  [
    /^[Ee]xile ~ and (two|three) other cards named ~ from your graveyard$/,
    (m, b) => [pay('exile_self'), pay('exile_cards', { amount: num(m[1]!)!, other: true, filter: { name: b.env.cardName } })],
  ],
  // Zombie Assassin.
  [/^[Ee]xile (two|three|four) cards from your graveyard and ~$/, (m) => [pay('exile_cards', { amount: num(m[1]!)!, other: true }), pay('exile_self_battlefield')]],
  // Synthesis Pod, Nivmagus Elemental.
  [
    /^[Ee]xile an? (.*?)spell you control$/,
    (m, b) => {
      const filter = m[1] ? filterIn(`${m[1]}spell`, b, false) : {};
      return filter && [pay('exile_cards', { amount: 1, from: 'stack', ...has(filter) })];
    },
  ],
  // Fabrication Foundry.
  [
    /^[Ee]xile one or more other (.+ you control) with total mana value X$/,
    (m, b) => {
      const filter = filterIn(m[1]!, b, true);
      return filter && [pay('exile_cards', { from: 'battlefield', filter: { ...filter, other: true }, totalMV: 'X', exactly: true })];
    },
  ],
  // Key to the Side-Door.
  [
    /^[Dd]iscard a (.+? card) with the same name as an? (.+ you control)$/,
    (m, b) => {
      const filter = filterIn(`${m[1]} in your hand`, b, false);
      const like = parseFilter(m[2]!, b);
      return filter && like && !like.plural ? [pay('discard', { amount: 1, filter: { ...filter, sameNameAs: { ref: 'all', filter: like.filter } } })] : null;
    },
  ],
  // Simic Manipulator; Ooze Flux; Rift Elemental; The Filigree Sylex.
  [
    /^[Rr]emove (one or more|any number of) (\S+) counters from (~|among .+ you control)$/,
    (m, b) => {
      const counter = m[2]!.replace(/−/g, '-');
      if (m[3] === '~') return [pay('remove_counters_self', { counter, amount: 'X', xAnnounced: true })];
      const filter = filterIn(m[3]!.slice(6), b, true);
      return filter && [pay('remove_counters', { counter, amount: 'X', filter, xAnnounced: true })];
    },
  ],
  [
    /^[Rr]emove a time counter from a permanent you control or suspended card you own$/,
    () => [pay('remove_counters', { counter: 'time', amount: 1, filter: { anyOf: [{ zone: 'battlefield', controller: 'you' }, { zone: 'exile', owner: 'you', suspended: true }] } })],
  ],
  [
    /^[Rr]emove (ten|twelve) (\S+) counters from among (.+ you control) and sacrifice ~$/,
    (m, b) => {
      const filter = filterIn(m[3]!, b, true);
      return filter && [pay('remove_counters', { counter: m[2]!, amount: num(m[1]!)!, filter }), pay('sacrifice_self')];
    },
  ],
  // Murderous Betrayal, Lurking Evil; Tornado; Krumar Initiate.
  [/^[Pp]ay half your life, rounded (up|down)$/, (m) => [pay('pay_life', { amount: { kind: 'life', who: { ref: 'you' }, half: m[1]! } })]],
  [
    /^[Pp]ay (\d+) life for each (\S+) counter on ~$/,
    (m) => [pay('pay_life', { amount: { kind: 'counters', of: { ref: 'self' }, counter: m[2]!, times: Number(m[1]) } as unknown as AmountExpr })],
  ],
  // Roar of Jukai.
  [/^[Aa]n opponent gains (\d+) life$/, (m) => [pay('gain_life_others', { who: 'opponent', amount: Number(m[1]) })]],
  [/^[Pp]ay X life$/, () => [pay('pay_life', { amount: 'X' })]],
];
const cap = (w: string): string => w.replace(/^[a-z]/, (c) => c.toUpperCase());

export function costItem(item: string, b: Binder | null): EffectNode[] | null {
  if (!b) return null;
  for (const [re, read] of COST_ITEMS) {
    const m = re.exec(item);
    const parts = m && read(m, b);
    if (parts) return parts;
  }
  return null;
}

/** What a cost's own "one or more", "any number of" is called further on: the X that was announced for it (CR 107.3a). */
export function asAnnounced(costText: string, effectText: string): string {
  if (!/\b(?:[Ss]acrifice|[Rr]emove|[Ee]xile) (?:.+ and )?(?:one or more|any number of) /.test(costText)) return effectText;
  const it = 'the number of (?:[+-]?\\d*(?:/[+-]?\\d+)?\\S* ?counters removed|(?:creature )?cards exiled) this way';
  return effectText
    .replace(new RegExp(`, where X is ${it}(?=[.,])`, 'g'), '')
    .replace(new RegExp(`(?<!twice )${it}`, 'g'), 'X')
    .replace(new RegExp(`(?<=twice )${it}`, 'g'), 'the announced number')
    // Emrakul's Evangel: itself among them.
    .replace(/\bCreate an? (.+? creature) token for each creature sacrificed this way\./, (_all, token: string) => `Create a number of ${token} tokens equal to ${/ ~ and /.test(costText) ? 'one plus ' : ''}the announced number.`)
    .replace(/\bwith (power|toughness|mana value) less than or equal to X\b/g, 'with $1 X or less');
}

export const PAYING_LINES: OtherWords[] = [
  // Kaervek's Spite; Devouring Rage (none is any number of them).
  [/^(As an additional cost to cast (?:this spell|~), )(sacrifice all .+ you control) and (discard your hand)\.$/, (m) => [`${m[1]}${m[2]}.`, `${m[1]}${m[3]}.`]],
  [/^(As an additional cost to cast (?:this spell|~), )you may (sacrifice any number of [A-Z]\w+)\.$/, (m) => [`${m[1]}${m[2]}.`]],
  [
    /^(Target creature gets \S+ until end of turn\.) For each ([A-Z]\w+ sacrificed this way), that creature gets an additional (\S+) until end of turn\.$/,
    (m) => [`${m[1]} That creature gets ${m[3]} until end of turn for each ${m[2]}.`],
  ],
  // Bullseye, Ion Storm, Tidal Control: one cost or the other — an ability for each.
  [
    /^((?:(?:\{[^}]+\})+, )*)(?:(Sacrifice an? \w+) or (discard an? (?:\w+ )?card)|(Remove an? \S+ counter) or (an? \S+ counter)( from an? .+? you control)|(Pay \d+ life) or ((?:\{[^}]+\})+)): (.+)$/,
    (m) => {
      const [one, other] = m[2] ? [m[2], cap(m[3]!)] : m[4] ? [m[4] + m[6], `Remove ${m[5]}${m[6]}`] : [m[7]!, m[8]!];
      return [one, other].map((c) => `${m[1]}${c}: ${m[9]}`);
    },
  ],
  // Phyrexian Splicer: an ability for each of the four.
  [
    /^((?:\{[^}]+\}(?:, )?)+)Choose (flying, first strike, trample, or shadow): Until end of turn, target creature with the chosen ability loses it and another target creature gains it\.$/,
    (m) => m[2]!.split(/, (?:or )?/).map((w) => `${m[1]!.replace(/, $/, '')}: Target creature with ${w} loses ${w} until end of turn. Another target creature gains ${w} until end of turn.`),
  ],
  // The Mana Batteries.
  [
    /^(\{T\}, Remove any number of (\S+) counters from ~: Add (\{[WUBRG]\})), then add an additional \3 for each \2 counter removed this way\.$/,
    (m) => [
      {
        line: `${m[1]} for each ${m[2]} counter removed this way.`,
        add: (a) => {
          const made = a.kind === 'activated' ? a.effects.find((e) => e.type === 'add_mana') : undefined;
          if (made) made.times = { kind: 'x', plus: 1 };
        },
      },
    ],
  ],
];

/** What a cost gave, in the words other cards use. */
export const PAYING_REWORDED: readonly (readonly [RegExp, string | ((...m: string[]) => string)])[] = [
  // Burn at the Stake.
  [/^(~ deals) damage to (any target) equal to three times the number of (creature)s (tapped this way)\./i, '$1 3 damage to $2 for each $3 $4.'],
  // Tormented Thoughts.
  [/^(Target player discards) a number of (cards equal to the sacrificed creature's power)\./i, '$1 $2.'],
  // Ultimate Nullification.
  [/^(Exile all creatures) and graveyards\./i, '$1. Exile all graveyards.'],
];

import type { AmountExpr, Color, ObjectFilter, Ref } from '@mtg/schema';
import { parseCount } from './amounts.js';
import type { Binder } from './binder.js';
import { parseFilter, parseObjectRef, parsePlayerRef } from './nouns.js';
import { COLOR_WORDS, parseAmount } from './words.js';

/** Numbers the game counts, tried when nothing in amounts.ts reads the words: what happened this turn or this way, the greatest or least of several, and counts put together. */
type Reading = readonly [RegExp, (m: RegExpExecArray, b: Binder) => AmountExpr | null];
type Stat = 'power' | 'toughness' | 'mana_value';
const EVERYONE = { ref: 'players', who: 'each' } as Ref;
const STAT = '(power|toughness|mana value)';
const statOf = (w: string): Stat => (w === 'mana value' ? 'mana_value' : (w as Stat));
const amount = (x: object): AmountExpr => x as AmountExpr;
const greatest = (stat: Stat, filter: ObjectFilter): AmountExpr => ({ kind: 'greatest', stat, filter });
/** "creatures you control", "Rooms you control": which permanents, several of them. */
const those = (words: string, b: Binder): ObjectFilter | null => {
  // Focus Fire: "creatures and/or Spacecraft you control".
  const either = /^(\w+) and\/or (\w+) you control$/.exec(words);
  if (either) {
    const kinds = [kindOf(either[1]!, b), kindOf(either[2]!, b)];
    return kinds.every(Boolean) ? ({ controller: 'you', anyOf: kinds } as ObjectFilter) : null;
  }
  const pf = parseFilter(words, b);
  return pf?.plural && (!pf.filter.zone || pf.filter.zone === 'battlefield') ? pf.filter : null;
};
/** "Spirits", "enchantments", "instant cards", "have an Adventure", "are named ~": one thing a card or permanent can be. */
const kindOf = (words: string, b: Binder): ObjectFilter | null => {
  if (words === 'have an Adventure') return { hasAdventure: true } as ObjectFilter;
  if (words === 'are named ~') return { name: b.env.cardName } as ObjectFilter;
  const w = words.replace(/^are /, '');
  const pf = parseFilter(/ cards$/.test(w) ? `${w} in your graveyard` : w, b.clone());
  if (!pf || (!pf.plural && !pf.invariant)) return null;
  const { zone: _z, owner: _o, ...filter } = pf.filter;
  return Object.keys(filter).length ? filter : null;
};
const WAY = '(discarded|revealed|exiled|milled|destroyed|sacrificed|returned)';
const thisWay = (how: string, more: object): AmountExpr => amount(how === 'revealed' ? { kind: 'revealed', ...more } : { kind: 'moved_this_way', how, ...more });
/** "creatures", "permanents", "cards", "creature cards" moved this way: their card types. */
const typesOf = (words: string): object | null => {
  const w = words.replace(/ ?cards?$/, '').replace(/s$/, '');
  if (!w || w === 'permanent') return {};
  const t = w[0]!.toUpperCase() + w.slice(1);
  return ['Creature', 'Artifact', 'Enchantment', 'Land', 'Planeswalker', 'Instant', 'Sorcery'].includes(t) ? { types: [t] } : null;
};
const HIDDEN = ['battlefield', 'command', 'hand', 'graveyard', 'library', 'exile'] as const;
const text0 = (m: RegExpExecArray): string => m[0]!;
const commanders = (zones: readonly string[]): AmountExpr => ({ kind: 'max', parts: zones.map((zone) => greatest('mana_value', { commander: true, owner: 'you', ...(zone === 'battlefield' ? {} : { zone }) } as ObjectFilter)) });

const READINGS: Reading[] = [
  // The commander-spell cycle with flashback, Majestic Genesis, Cloudkill; Tangleweave Armor (wherever they are).
  [/^the greatest mana value of a commander you own on the battlefield or in the command zone$/, () => commanders(['battlefield', 'command'])],
  [/^the greatest mana value among your commanders$/, () => commanders(HIDDEN)],
  // Tetsuo, Imperial Champion; Curse of Surveillance.
  [
    /^the greatest (power|toughness|mana value) among (Equipment|Auras) attached to (it|~)$/,
    (m, b) => (m[3] === '~' || !b.it || b.it.ref === 'self' ? greatest(statOf(m[1]!), { subtypes: [m[2] === 'Auras' ? 'Aura' : 'Equipment'], attachedTo: 'self' } as ObjectFilter) : null),
  ],
  [
    /^the number of (Curses|Auras) attached to (you|enchanted player|that player)$/,
    (m, b) => {
      const who = m[2] === 'you' ? ({ ref: 'you' } as Ref) : m[2] === 'enchanted player' ? ({ ref: 'enchanted_player' } as Ref) : (b.player ?? null);
      return who && ({ kind: 'count', filter: { subtypes: [m[1] === 'Curses' ? 'Curse' : 'Aura'], attachedToPlayerRef: who } } as AmountExpr);
    },
  ],
  // Freelance Muscle: "the greatest power and/or toughness among other creatures you control".
  [
    /^the greatest power and\/or toughness among (.+)$/,
    (m, b) => {
      const parts = ['power', 'toughness'].map((s) => parseCount(`the greatest ${s} among ${m[1]}`, b.clone()));
      return parts.every(Boolean) ? { kind: 'max', parts: parts as AmountExpr[] } : null;
    },
  ],
  // Ambitious Dragonborn, Skanos Dragonheart: "… among creatures you control and creature cards in your graveyard".
  [
    new RegExp(`^the greatest ${STAT} among (.+?) and (.+ in your graveyard)$`),
    (m, b) => {
      const parts = [m[2], m[3]].map((x) => parseCount(`the greatest ${m[1]} among ${x}`, b.clone()));
      return parts.every(Boolean) ? { kind: 'max', parts: parts as AmountExpr[] } : null;
    },
  ],
  // Rootha: "… among instant and sorcery spells you've cast this turn".
  [
    /^the greatest mana value among (.+? )?spells you've cast this turn$/,
    (m, b) => {
      const pf = m[1] ? parseFilter(`${m[1]}spells`, b.clone()) : null;
      if (m[1] && !pf?.plural) return null;
      const { zone: _z, ...filter } = pf?.filter ?? {};
      return amount({ kind: 'spells_cast_this_turn', greatestMv: true, ...(m[1] ? { filter } : {}) });
    },
  ],
  // Impending Flux: "the number of spells you've cast from anywhere other than your hand this turn".
  [/^the number of spells you've cast from anywhere other than your hand this turn$/, () => amount({ kind: 'spells_cast_this_turn', notFromHand: true })],
  // Aloy, Shriekwood Devourer: "the greatest power among them".
  [
    new RegExp(`^the greatest ${STAT} among (?:them|those creatures|those cards)$`),
    (m, b) => {
      const of = b.named['them'] ?? (/creatures/.test(text0(m)) ? b.named['those creatures'] : undefined) ?? (b.it?.ref === 'all' ? b.it : undefined);
      return of && !/cards$/.test(text0(m)) ? amount({ kind: 'count_of', of, stat: statOf(m[1]!), max: true }) : null;
    },
  ],
  // Kotis, Desmond Miles, Mask of the Schemer; Quartzwood Crasher: all that batch dealt.
  [/^the amount of damage (?:dealt|it dealt to that player|(?:~|this creature) dealt to that player|those creatures dealt to that player|dealt to that player)$/, (_m, b) => (b.eventAmount ? { kind: 'event' } : null)],
  [/^that excess damage$/, (_m, b) => (b.eventAmount ? { kind: 'event' } : null)],
  // Elvish Mariner: "the number of cards looked at while scrying this way" (CR 701.22).
  [/^the number of cards looked at while scrying this way$/, () => ({ kind: 'event' })],
  // Tangled Colony; Blazing Effigy: "… by other sources named ~".
  [
    /^the amount of damage dealt to (it|this creature|~) this turn( by other sources named ~)?$/,
    (m, b) => {
      const of = m[1] === 'it' ? b.it : ({ ref: 'self' } as Ref);
      return of ? amount({ kind: 'damage_taken', of, ...(m[2] ? { byOthersNamed: true } : {}) }) : null;
    },
  ],
  [/^the greatest amount of damage dealt by a source to a permanent or player this turn$/, () => amount({ kind: 'damage_taken', most: true })],
  // Pack Attack, Commander Liara Portyr (CR 508.1b); Custodi Soulcaller, Martok.
  [/^the number of players being attacked$/, () => amount({ kind: 'players', who: 'each', attackedNow: true })],
  [/^the number of (?:players|opponents) you attacked this combat$/, () => ({ kind: 'opponents_attacked' })],
  [/^the number of (?:players|opponents) you attacked this turn$/, () => ({ kind: 'opponents_attacked', thisTurn: true })],
  // Oreskos Explorer; Surveyor's Scope: "at least two more lands than you".
  [
    /^the number of players who control (?:at least (\w+) )?more (.+) than you$/,
    (m, b) => {
      const filter = those(m[2]!, b);
      const by = m[1] ? parseAmount(m[1]) : 1;
      return filter && typeof by === 'number' ? amount({ kind: 'players', who: 'opponents', controlsMore: filter, ...(by > 1 ? { controlsMoreBy: by } : {}) }) : null;
    },
  ],
  // Summon: Yojimbo: "the number of opponents who control a creature with power 4 or greater".
  [
    /^the number of opponents who control an? (.+)$/,
    (m, b) => {
      const pf = parseFilter(m[1]!, b);
      return pf && !pf.plural && !pf.filter.zone ? { kind: 'players', who: 'opponents', controlsSome: pf.filter } : null;
    },
  ],
  // Glissa's Retriever.
  [
    /^the number of opponents who have (\w+) or more poison counters$/,
    (m) => {
      const n = parseAmount(m[1]!);
      return typeof n === 'number' ? amount({ kind: 'players', who: 'opponents', poisonAtLeast: n }) : null;
    },
  ],
  // Estinien Varlineau.
  [
    /^the number of your opponents who were dealt combat damage by ~ or an? ([A-Z]\w+) this turn$/,
    (m) => amount({ kind: 'players', who: 'opponents', combatDamagedBy: { subtypes: [m[1]] } }),
  ],
  // Vault 12: The Necropolis.
  [/^the total number of (\w+) counters among players$/, (m) => ({ kind: 'counters', of: EVERYONE, counter: m[1]! })],
  // Kate Stewart; Perrie: "the number of different kinds of counters among permanents you control".
  [
    /^the number of (different kinds of |\w+ )?counters among (.+)$/,
    (m, b) => {
      const filter = those(m[2]!, b);
      return filter && amount({ kind: 'counters_among', filter, ...(m[1]?.startsWith('different') ? { kinds: true } : m[1] ? { counter: m[1].trim() } : {}) });
    },
  ],
  // The Mycotyrant (CR 700.11).
  [/^the number of times you descended this turn$/, () => ({ kind: 'happened', what: 'put_into_graveyard', filter: { owner: 'you', types: ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'] }, card: true })],
  // Welcome the Dead, Cruel Calculations.
  [
    /^the number of cards that were put into (your|target player's) graveyard from (your|their) (hand or library|library) this turn$/,
    (m, b) => {
      const of = m[1] === 'your' ? null : parsePlayerRef('target player', b);
      if (m[1] !== 'your' && !of) return null;
      return amount({ kind: 'happened', what: 'put_into_graveyard', filter: { owner: 'you' }, card: true, from: m[3] === 'library' ? ['library'] : ['hand', 'library'], ...(of ? { of } : {}) });
    },
  ],
  // Vren: creatures exiled while opponents controlled them.
  [/^the number of creatures that were exiled under your opponents' control this turn$/, () => amount({ kind: 'happened', what: 'exiled', filter: { controller: 'opponent', types: ['Creature'] }, from: ['battlefield'] })],
  // Abaddon; Rowan, Will.
  [/^the total amount of life your opponents have lost this turn$/, () => ({ kind: 'life_this_turn', who: 'opponents', stat: 'lost' })],
  [/^the amount of life you (lost|gained) this turn$/, (m) => ({ kind: 'life_this_turn', who: 'you', ...(m[1] === 'lost' ? { stat: 'lost' as const } : {}) })],
  // Profane Transfusion.
  [
    /^the difference between those players' life totals$/,
    (_m, b) => {
      const i = b.targets.findLastIndex((t) => t.what === 'player');
      return i < 0 ? null : amount({ kind: 'life', who: { ref: 'target', index: i }, spread: true });
    },
  ],
  // Katilda, Niv-Mizzet, Hearth Elemental, Slime Against Humanity: "… that are Spirits and/or enchantments", "… that are Oozes or are named ~".
  [
    /^the (?:total )?number of ((?:cards|permanents|creatures) .+?) that (are .+?|have an Adventure)$/,
    (m, b) => {
      const base = parseCount(`the number of ${m[1]}`, b);
      const kinds = m[2]!.split(/, and\/or |, or | and\/or | or |, /).map((w) => kindOf(w, b));
      if (!base || !['count', 'cards', 'sum'].includes(base.kind) || !kinds.every(Boolean)) return null;
      const like = (kinds.length === 1 ? kinds[0]! : { anyOf: kinds }) as ObjectFilter;
      const with_ = (e: AmountExpr): AmountExpr | null => ('filter' in e && (e.filter as { anyOf?: unknown } | undefined)?.anyOf ? null : amount({ ...e, filter: { ...(e as { filter?: object }).filter, ...like } }));
      if (base.kind !== 'sum') return with_(base);
      const parts = base.parts.map(with_);
      return parts.every(Boolean) ? { ...base, parts: parts as AmountExpr[] } : null;
    },
  ],
  // Niv-Mizzet, Guildpact: "the number of different color pairs among permanents you control that are exactly two colors".
  [
    /^the number of different color pairs among (.+) that are exactly two colors$/,
    (m, b) => {
      const filter = those(m[1]!, b);
      return filter && amount({ kind: 'color_pairs_among', filter });
    },
  ],
  // Smoky Lounge, and the other Rooms (CR 709.5).
  [/^the number of unlocked doors among Rooms you control$/, () => amount({ kind: 'unlocked_doors' })],
  // All-Seeing Arbiter; Celebrate the Harvest.
  [/^the number of different mana values among cards in your graveyard$/, () => ({ kind: 'distinct_mana_values', filter: { zone: 'graveyard', owner: 'you' } })],
  [
    /^the number of different powers among (.+)$/,
    (m, b) => {
      const filter = those(m[1]!, b);
      return filter && { kind: 'distinct_powers', filter };
    },
  ],
  // Tam, Infinite Diversity.
  [
    /^the number of (creature|planeswalker) types among (.+)$/,
    (m, b) => {
      const filter = those(m[2]!, b);
      return filter && amount({ kind: 'creature_types_among', filter, ...(m[1] === 'planeswalker' ? { planeswalker: true } : {}) });
    },
  ],
  // Odric, Blood-Cursed.
  [
    /^the number of abilities from among (.+?) found among (.+)$/,
    (m, b) => {
      const filter = those(m[2]!, b);
      const keywords = m[1]!.split(/, and |, /).map((w) => w.replace(/ /g, '_'));
      return filter && keywords.length > 2 ? amount({ kind: 'keywords_among', filter, keywords }) : null;
    },
  ],
  // Heartlash Cinder: devotion in other words (CR 700.5).
  [
    /^the number of (white|blue|black|red|green) mana symbols in the mana costs of permanents you control$/,
    (m) => ({ kind: 'devotion', colors: [COLOR_WORDS[m[1]!] as Color] }),
  ],
  // Rootwire Amalgam.
  [
    /^(three|four|five) times (.+)$/,
    (m, b) => {
      const inner = parseCount(m[2]!, b);
      const n = parseAmount(m[1]!);
      return inner && typeof n === 'number' && !inner.half && !inner.plus ? { ...inner, times: (inner.times ?? 1) * n } : null;
    },
  ],
  [
    /^the number of (\w+ and\/or \w+ you control)$/,
    (m, b) => {
      const filter = those(m[1]!, b);
      return filter && { kind: 'count', filter };
    },
  ],
  // Jovial Evil: "the number of white creatures that player controls"; Officious Interrogation: "those players".
  [
    /^the (?:total )?number of (.+?) (that player|those players|target opponent|target player|they) controls?$/,
    (m, b) => {
      const filter = those(m[1]!, b);
      const group = b.targets.findLastIndex((t) => t.what === 'player' && (t.count ?? 1) !== 1);
      const player = m[2] === 'they' ? b.player : m[2] === 'those players' ? (group < 0 ? null : ({ ref: 'target', index: group } as Ref)) : parsePlayerRef(m[2]!, b);
      return filter && player && player.ref !== 'you' ? { kind: 'count', filter: { ...filter, controlledBy: player } as ObjectFilter } : null;
    },
  ],
  // Flunk: "the number of cards in that creature's controller's hand".
  [
    /^the number of cards in (that creature|it)'s controller's hand$/,
    (m, b) => {
      const of = m[1] === 'it' ? b.it : parseObjectRef(m[1]!, b.clone())?.ref;
      return of ? { kind: 'cards', zone: 'hand', who: 'each', player: { ref: 'controller_of', of } as Ref } : null;
    },
  ],
  // Hostile Hostel: "the number of creature cards exiled with this creature" (CR 607.2a).
  [
    /^the number of (\w+) cards exiled with (?:~|this \w+)$/,
    (m) => {
      const types = typesOf(`${m[1]} cards`);
      return types && Object.keys(types).length ? { kind: 'cards', zone: 'exile', who: 'each', filter: { exiledWithSource: true, ...types } as ObjectFilter } : null;
    },
  ],
  // Ruinous Intrusion, Yuna's Whistle, Convert to Slime, Ill-Timed Explosion, Naya Soulbeast: of what was moved or shown this way.
  [
    new RegExp(`^the ${STAT} of the (\\w+(?: card)?) ${WAY} this way$`),
    (m) => {
      const types = typesOf(m[2]!);
      return types && thisWay(m[3]!, { stat: statOf(m[1]!), ...(m[3] === 'revealed' ? {} : types) });
    },
  ],
  [
    new RegExp(`^the (greatest|total) ${STAT} (?:among|of) (?:all |the )?(.+?) ${WAY} this way$`),
    (m) => {
      const types = typesOf(m[3]!);
      return types && thisWay(m[4]!, { stat: statOf(m[2]!), ...(m[1] === 'greatest' ? { max: true } : {}), ...(m[4] === 'revealed' ? {} : types) });
    },
  ],
  // Titan's Presence: "the revealed card's power" — the one revealed as it was cast, unless something before it reveals one.
  [new RegExp(`^the (exiled|revealed) (?:creature )?card's ${STAT}$`), (m, b) => (m[1] === 'revealed' && !b.revealing ? { kind: 'cost_lki', cost: 'revealed', stat: statOf(m[2]!) } : thisWay(m[1]!, { stat: statOf(m[2]!) }))],
  // Foray of Orcs (CR 701.47c).
  [new RegExp(`^the amassed Army's ${STAT}$`), (m) => ({ kind: 'stat', stat: statOf(m[1]!), of: { ref: 'created' } })],
  [/^the number of cards discarded this way$/, () => ({ kind: 'discarded_this_way' })],
  // Impelled Giant: "the power of the creature tapped this way" (by the cost).
  [new RegExp(`^the ${STAT} of the creature tapped this way$`), (m) => ({ kind: 'cost_lki', cost: 'tapped', stat: statOf(m[1]!) })],
  // Induce Paranoia: "the spell's mana value", of the spell it countered.
  [/^the spell's mana value$/, (_m, b) => (b.it?.ref === 'target' && b.targets[b.it.index]?.what !== 'player' ? { kind: 'stat', stat: 'mana_value', of: b.it } : null)],
  // Inferno Project: "the total mana value of instant and sorcery cards in your graveyard".
  [
    new RegExp(`^the total ${STAT} of (.+ cards) in your graveyard$`),
    (m, b) => {
      const like = kindOf(m[2]!, b);
      return like && amount({ kind: 'total_power', filter: { ...like, zone: 'graveyard', owner: 'you' }, stat: statOf(m[1]!) });
    },
  ],
  // Loot: "the number of card types among other nonland permanents you control".
  [
    /^the number of card types among (other )?(.+)$/,
    (m, b) => {
      const filter = those(m[2]!, b);
      return filter && amount({ kind: 'card_types', filter: { ...filter, ...(m[1] ? { other: true } : {}) } });
    },
  ],
  // Reverse Polarity: "the damage dealt to you so far this turn by artifacts".
  [
    /^the damage dealt to you so far this turn by (\w+)$/,
    (m, b) => {
      const by = kindOf(m[1]!, b);
      return by && amount({ kind: 'damage_taken', of: { ref: 'you' }, filter: by });
    },
  ],
  // Snarl Song: "the number of colors of mana spent to cast this spell"; Wolf in _____ Clothing.
  [/^the number of unique vowels on that sticker$/, () => ({ kind: 'sticker_vowels' })],
  // Toph: "the amount of mana spent to cast her".
  [/^the amount of mana spent to cast (?:her|him)$/, () => ({ kind: 'mana_spent', of: { ref: 'self' } })],
  // Snarl Song reads "this spell"; Wildgrowth Archaic: "… to cast it", of the creature that enters.
  // Whiplash: "the number of Equipment attached to him".
  [/^the number of (Auras|Equipment) attached to (?:him|her|it|~)$/, (m) => ({ kind: 'count', filter: { subtypes: [m[1] === 'Auras' ? 'Aura' : 'Equipment'], attachedToRef: { ref: 'self' } } as ObjectFilter })],
  // Aether Burst: "the number of cards named ~ in all graveyards".
  [/^the number of cards named ~ in all graveyards$/, (_m, b) => ({ kind: 'cards', zone: 'graveyard', who: 'each', filter: { name: b.env.cardName } as ObjectFilter })],
  // Cephalid Shrine: "… with the same name as the spell".
  [/^the number of cards in all graveyards with the same name as the spell$/, (_m, b) => parseCount('the number of cards in all graveyards with the same name as that spell', b)],
];

export function moreAmounts(text: string, b: Binder): AmountExpr | null {
  for (const [re, read] of READINGS) {
    const m = re.exec(text);
    const x = m && read(m, b);
    if (x) return x;
  }
  return null;
}

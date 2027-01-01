import type { Amount, Color, FaceDef } from '@mtg/schema';
import type { Binder } from './binder.js';
import { namesKeywords } from './nouns.js';
import { closedQuote, GRANTER, innerQuotes, isQuoted, named, quotedText, withGranter } from './quoted.js';
import { COLOR_WORDS, parseAmount, subtypeOf, TYPE_NOUNS } from './words.js';

/** CR 111.10: predefined tokens, by the name effects use ("a Treasure token"). */
const PREDEFINED: Record<string, { typeLine: string; text: string; colors?: Color[]; name?: string; pt?: [string, string]; manaCost?: string }> = {
  Treasure: { typeLine: 'Artifact — Treasure', text: '{T}, Sacrifice this token: Add one mana of any color.' }, // CR 111.10a
  Food: { typeLine: 'Artifact — Food', text: '{2}, {T}, Sacrifice this token: You gain 3 life.' }, // CR 111.10b
  Gold: { typeLine: 'Artifact — Gold', text: 'Sacrifice this token: Add one mana of any color.' }, // CR 111.10c
  Walker: { typeLine: 'Creature — Zombie', text: '', colors: ['B'], name: 'Walker', pt: ['2', '2'] }, // CR 111.10d
  Shard: { typeLine: 'Enchantment — Shard', text: '{2}, Sacrifice this token: Scry 1, then draw a card.' }, // CR 111.10e
  Clue: { typeLine: 'Artifact — Clue', text: '{2}, Sacrifice this token: Draw a card.' }, // CR 111.10f
  Blood: { typeLine: 'Artifact — Blood', text: '{1}, {T}, Discard a card, Sacrifice this token: Draw a card.' }, // CR 111.10g
  Powerstone: { typeLine: 'Artifact — Powerstone', text: "{T}: Add {C}. This mana can't be spent to cast a nonartifact spell." },
  'Deep Dish Pizza': { typeLine: 'Artifact — Food', text: '{3}, {T}, Sacrifice this token: You gain 3 life and draw a card.' },
  'Questing Role': {
    typeLine: 'Enchantment — Aura Role',
    name: 'Questing',
    text: [
      'Enchant creature',
      'Enchanted creature has vigilance, deathtouch, and haste.',
      'Enchanted creature has “This creature can’t be blocked by creatures with power 2 or less.”',
      'Enchanted creature has “Combat damage that would be dealt by creatures you control can’t be prevented.”',
      'Enchanted creature has “Whenever this creature deals combat damage to an opponent, it deals that much damage to target planeswalker that player controls.”',
    ].join('\n'),
  },
  'Cursed Role': { typeLine: 'Enchantment — Aura Role', name: 'Cursed', text: 'Enchant creature\nEnchanted creature has base power and toughness 1/1.' },
  'Monster Role': { typeLine: 'Enchantment — Aura Role', name: 'Monster', text: 'Enchant creature\nEnchanted creature gets +1/+1 and has trample.' },
  'Royal Role': { typeLine: 'Enchantment — Aura Role', name: 'Royal', text: 'Enchant creature\nEnchanted creature gets +1/+1 and has ward {1}.' },
  'Sorcerer Role': { typeLine: 'Enchantment — Aura Role', name: 'Sorcerer', text: 'Enchant creature\nEnchanted creature gets +1/+1 and has “Whenever this creature attacks, scry 1.”' },
  'Virtuous Role': { typeLine: 'Enchantment — Aura Role', name: 'Virtuous', text: 'Enchant creature\nEnchanted creature gets +1/+1 for each enchantment you control.' },
  'Wicked Role': {
    typeLine: 'Enchantment — Aura Role',
    name: 'Wicked',
    text: 'Enchant creature\nEnchanted creature gets +1/+1.\nWhen this token is put into a graveyard from the battlefield, each opponent loses 1 life.',
  },
  'Young Hero Role': {
    typeLine: 'Enchantment — Aura Role',
    name: 'Young Hero',
    text: 'Enchant creature\nEnchanted creature has “Whenever this creature attacks, if its toughness is 3 or less, put a +1/+1 counter on it.”',
  },
  Map: { typeLine: 'Artifact — Map', text: '{1}, {T}, Sacrifice this token: Target creature you control explores. Activate only as a sorcery.' },
  Junk: { typeLine: 'Artifact — Junk', text: '{T}, Sacrifice this token: Exile the top card of your library. You may play that card this turn. Activate only as a sorcery.' },
  Lander: { typeLine: 'Artifact — Lander', text: '{2}, {T}, Sacrifice this token: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.' },
  Mutagen: { typeLine: 'Artifact — Mutagen', text: '{1}, {T}, Sacrifice this token: Put a +1/+1 counter on target creature. Activate only as a sorcery.' },
  Vibranium: { typeLine: 'Artifact — Vibranium', text: "Indestructible\n{T}: Add {C}. This mana can't be spent to cast a nonartifact spell." },
  // Mutable Explorer: the land of that name.
  Mutavault: { typeLine: 'Land', name: 'Mutavault', text: "{T}: Add {C}.\n{1}: This land becomes a 2/2 creature with all creature types until end of turn. It's still a land." },
  Heartwood: { typeLine: 'Artifact — Heartwood', text: '{T}: Add {R} or {G}.', colors: ['R', 'G'] },
  // Ginger, Queen of Sweets: "(It's a {1} 1/1 Food Golem artifact creature with haste, …)" — a mana cost of its own.
  Gingerbrute: {
    typeLine: 'Artifact Creature — Food Golem',
    name: 'Gingerbrute',
    manaCost: '{1}',
    pt: ['1', '1'],
    text: "Haste\n{1}: This token can't be blocked this turn except by creatures with haste.\n{2}, {T}, Sacrifice this token: You gain 3 life.",
  },
};

export interface ParsedToken {
  amount: Amount;
  face: FaceDef;
  tapped: boolean;
  /** "an X/X … token": its power and toughness are X, worked out as the effect resolves. */
  size?: 'X';
}

/**
 * "a 1/1 white Soldier creature token with flying", "two Treasure tokens",
 * "a tapped 2/2 black Zombie creature token". CR 111.4: an unnamed token is named
 * after its subtypes plus "Token".
 */
export function parseTokenPhrase(text: string, b: Binder, called = ''): ParsedToken | null {
  // Dark Depths: "Marit Lage, a legendary 20/20 black Avatar creature token with flying and indestructible" — the name first.
  // Tamiyo, Compleated Sage: "Tamiyo's Notebook, a legendary colorless Book artifact token" — the card's short name is "~".
  // Nissa, Sage Animist: "Ashaya, the Awoken World, a legendary 4/4 …".
  const named = /^((?:~'s )?[A-Z][^,]+(?:, the [A-Z][^,]+)?|~(?:,? [A-Z]\w+(?: [A-Z]\w+)*)?), (a legendary .+ token(?: with .+)?)$/.exec(text.trim());
  if (named) {
    // (Marit Lage's Slumber: the token has the name the card is called after.)
    const name = /^~(?!')/.test(named[1]!) ? named[1]!.replace('~', b.env.faceName.split(/'s |, | /)[0]!) : named[1]!.replace(/^~/, b.env.faceName.split(',')[0]!);
    const inner = parseTokenPhrase(named[2]!, b, name);
    return inner && inner.amount === 1 ? { ...inner, face: { ...inner.face, name } } : null;
  }
  // Dragonbroods' Relic: "a 4/4 Dragon creature token named Reliquary Dragon that's all colors" (legendary or not).
  if (/ that's all colors$/.test(text)) {
    const inner = parseTokenPhrase(text.replace(/ that's all colors$/, ''), b, called);
    return inner && !inner.face.colors.length ? { ...inner, face: { ...inner.face, colors: ['W', 'U', 'B', 'R', 'G'] } } : null;
  }
  // CR 111.4: "named X" gives it that name instead.
  // Koma: "a 3/3 blue Serpent creature token named Koma's Coil" — the card's own name was shortened to "~".
  const legendary = /^(\w+) (tapped )?legendary /.test(text.trim());
  if (legendary) text = text.trim().replace(/^(\w+ (?:tapped )?)legendary /, '$1');
  // Overlord of the Hauntwoods: "a tapped colorless land token named Everywhere that is every basic land type".
  const everyBasic = / named [A-Z]\w* that is every basic land type$/.test(text.trim());
  if (everyBasic) text = text.trim().replace(/ that is every basic land type$/, '');
  // Murmuration: "a 1/2 blue Bird creature token with flying named Storm Crow" — the name after the abilities.
  text = text.trim().replace(/^(.+? tokens?) with ([a-z][a-z ,]*?) named ([A-Z][\w' -]*)$/, '$1 named $3 with $2');
  const m = /^(\w+) (tapped )?(?:(\d+|X)\/(\d+|X) )?(.+?) tokens?(?: named ((?:~'s )?[A-Z][^,]*?))?(?: with (.+))?$/.exec(text.trim());
  // "… named Storm Crow for each spell you've cast this turn": the count isn't part of the name.
  if (m?.[6] && / for each | equal to | that(?:'s| is| are) /.test(m[6])) return null;
  if (m?.[6]?.startsWith('~')) m[6] = m[6].replace(/^~/, b.env.faceName.split(',')[0]!);
  if (!m) return null;
  const amount = parseAmount(m[1]!);
  if (amount === null) return null;
  // Koma, World-Eater: "four 3/3 blue Serpent creature tokens named Koma's Coil".
  const plural = /tokens(?: named (?:~'s )?[A-Z][^,]*?)?(?: with .+)?$/.test(text.trim());
  // A numeral comes from a keyword definition ("create N … tokens" with N = 1), so either number is fine.
  if ((amount === 1) === plural && amount !== 'X' && !/^\d+$/.test(m[1]!)) return null;
  const tapped = Boolean(m[2]);
  const words = m[5]!;
  // "X/X", or Urabrask's Forge's "X/1": X is one number, worked out as the token is made.
  const sizeX = m[3] === 'X' || m[4] === 'X';

  const predefined = PREDEFINED[words];
  if (predefined) {
    if (m[3] || m[6] || m[7]) return null;
    const face = tokenFace(b, predefined.name ?? words.replace(/ Role$/, ''), predefined.typeLine, predefined.text, predefined.colors ?? [], predefined.pt);
    if (predefined.manaCost) face.manaCost = predefined.manaCost;
    return { amount, tapped, face };
  }

  // Colors, then subtypes, then card types.
  const parts = words.split(' ');
  const colors: Color[] = [];
  let i = 0;
  for (; i < parts.length; i++) {
    // Sand Scout: "a 1/1 red, green, and white Sand Warrior creature token".
    const w = parts[i]!.replace(/,$/, '');
    if (COLOR_WORDS[w]) colors.push(COLOR_WORDS[w]!);
    else if (w === 'and' && colors.length) continue;
    else if (w === 'colorless') continue;
    else break;
  }
  // Replicating Ring: "eight colorless snow artifact tokens named Replicated Ring" (CR 205.4a: snow is a supertype).
  const snow = parts[i] === 'snow';
  if (snow) i++;
  const subtypes: string[] = [];
  for (; i < parts.length && subtypeOf(parts[i]!) === parts[i]; i++) subtypes.push(parts[i]!);
  const types: string[] = [];
  for (; i < parts.length; i++) {
    const t = TYPE_NOUNS[parts[i]!];
    if (!t || t.toLowerCase() !== parts[i]) return null;
    types.push(t);
  }
  // A token without subtypes needs a name (CR 111.4).
  if ((!subtypes.length && !m[6]) || !types.length) return null;
  const isCreature = types.includes('Creature');
  // CR 306.5a: "a blue Jace planeswalker token with 0 loyalty, …" — a planeswalker token says the loyalty it enters with.
  const loyal = types.includes('Planeswalker') && m[7] ? /^(\d+) loyalty(?:,? (?:and )?(.+))?$/.exec(m[7]) : null;
  if (types.includes('Planeswalker') && !loyal) return null;
  const extra = loyal ? (loyal[2] ? withText(loyal[2], b, called) : { text: '', quoted: [] }) : m[7] ? withText(m[7], b, called) : { text: '', quoted: [] };
  if (!extra) return null;
  // Wrenn and Seven: "a green Treefolk creature token with reach and "This token's power and toughness are each equal to
  // the number of lands you control."" — no stated size; it's defined by the ability (CR 604.3).
  const cda = isCreature && !m[3] && /^This (?:token|creature)'s power (?:and toughness are each|is) equal to /m.test(extra.text);
  // Creature tokens state P/T; others don't — but a Vehicle does (CR 301.7: Mu Yanling's "3/2 colorless Vehicle artifact token
  // with crew 1").
  const vehicle = !isCreature && subtypes.includes('Vehicle') && Boolean(m[3]);
  if (isCreature !== Boolean(m[3]) && !cda && !vehicle) return null;
  const typeLine = subtypes.length ? `${types.join(' ')} — ${subtypes.join(' ')}` : types.join(' ');
  const face = tokenFace(b, m[6] ?? `${subtypes.join(' ')} Token`, typeLine, extra.text, colors, isCreature || vehicle ? (cda ? ['*', '*'] : [m[3]!, m[4]!]) : undefined);
  // CR 205.4a: a legendary token is a legendary permanent (the legend rule applies to it).
  if (legendary) {
    face.supertypes = ['Legendary'];
    face.typeLine = `Legendary ${face.typeLine}`;
  }
  if (everyBasic) {
    if (!types.includes('Land') || subtypes.length) return null;
    face.subtypes = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];
    face.typeLine = `${face.typeLine} — ${face.subtypes.join(' ')}`;
  }
  if (snow) {
    face.supertypes = [...face.supertypes, 'Snow'];
    face.typeLine = face.typeLine.replace(/^Token /, 'Token Snow ');
  }
  if (loyal) face.loyalty = loyal[1]!;
  // A quoted ability the grammar can't read leaves the whole phrase unread, rather than a token resolved by hand.
  if (extra.quoted.some((q) => face.unparsed.includes(q))) return null;
  return { amount, tapped, face, ...(sizeX ? { size: 'X' as const } : {}) };
}

/** What a "with …" clause adds to a token: keywords on one line, each quoted ability on its own. */
function withText(text: string, b: Binder, called = ''): { text: string; quoted: string[] } | null {
  // (Icingdeath, Frost Tyrant: 'with "…," "…," and equip {2}' — the commas are inside the quotes.)
  const items = text.split(/,\s*(?:and\s+)?|\s+and\s+|(?<=QUOTED_\d+) (?=QUOTED_)/).filter(Boolean);
  const words = items.filter((i) => !isQuoted(i));
  // Tamiyo's Notebook: 'with "Spells you cast cost {2} less to cast" and "{T}: Draw a card."' — a quote in a list has no
  // period of its own; as a line of the token's text it ends with one.
  const quoted = items
    .filter(isQuoted)
    // The Sentry, Golden Guardian: "The Void attacks each combat if able" — it speaks of itself by name (CR 201.5).
    .map((i) => (called ? (quotedText(i, b)?.replaceAll(called, 'this token').replace(/^t/, 'T') ?? null) : quotedText(i, b)))
    .map((t) => t && closedQuote(t.replace(/,$/, '')))
    .map((t) => (t && !/[.:!]['’"]?$/.test(t) ? `${t}.` : t))
    // CR 606.4: a loyalty ability quoted in running text has its cost in brackets ("[−1]: Surveil 1."); on the token it is
    // written as on a card ("−1: Surveil 1.").
    .map((t) => t?.replace(/^\[([+−-]?\d+)\]: /, '$1: ') ?? null)
    // Settlement: "Enchanted land has '{T}: Add one mana of any color.'" — a quote inside the quote.
    .map((t) => (t ? innerQuotes(t) : null));
  if (quoted.some((t) => t === null)) return null;
  if (words.length && !namesKeywords(words.join(', '), b)) return null;
  const lines = [...(words.length ? [words.join(', ').replace(/^\w/, (c) => c.toUpperCase())] : []), ...(quoted as string[])];
  return { text: lines.join('\n'), quoted: quoted as string[] };
}

/** "Create a 1/1 Eldrazi Scion token. It has "Sacrifice this token: Add {C}."" — more of the token's own text. */
export function addTokenText(face: FaceDef, text: string, b: Binder): FaceDef | null {
  const extra = withText(text, b);
  if (!extra) return null;
  const typeLine = face.typeLine.replace(/^Token /, '');
  const next = tokenFace(b, face.name, typeLine, [face.oracle, extra.text].filter(Boolean).join('\n'), face.colors, face.power !== undefined ? [face.power, face.toughness!] : undefined);
  return extra.quoted.some((q) => next.unparsed.includes(q)) ? null : next;
}

function tokenFace(b: Binder, name: string, typeLine: string, text: string, colors: Color[], pt?: [string, string]): FaceDef {
  const [left, right = ''] = typeLine.split(' — ');
  // Gutter Grime: "… equal to the number of slime counters on Gutter Grime" — the enchantment, not the token.
  const given = b.env.cardName && text.includes(b.env.faceName || b.env.cardName) && !name.includes(b.env.cardName) ? withGranter(text, b) : null;
  const read = b.env.parseAbilities?.(given?.text ?? text, name, typeLine);
  const parsed = (read && given ? named(read, given.name!) : read) ?? { keywords: [], abilities: [], unparsed: text ? text.split('\n') : [], manualKeywords: [] };
  const face: FaceDef = {
    name,
    manaCost: '',
    typeLine: `Token ${typeLine}`,
    supertypes: [],
    types: left!.split(' '),
    subtypes: right ? right.split(' ') : [],
    oracle: text,
    colors,
    keywords: parsed.keywords,
    abilities: parsed.abilities,
    unparsed: parsed.unparsed,
  };
  if (given?.text.includes(GRANTER)) face.granter = true;
  if (parsed.manualKeywords.length) face.manualKeywords = parsed.manualKeywords;
  if (pt) {
    face.power = pt[0];
    face.toughness = pt[1];
  }
  return face;
}

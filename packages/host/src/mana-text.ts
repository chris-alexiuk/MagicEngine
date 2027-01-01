import type { ManaSpend, ObjectFilter } from '@mtg/schema';

/** Mana as its symbols, for text that's drawn with them ("{G}{G}"). */
export const manaSymbols = (mana: readonly string[]): string => mana.map((c) => `{${c}}`).join('');

/** A card's name the way players say it at the table: "Kinnan" for "Kinnan, Bonder Prodigy". */
export const shortName = (name: string): string => name.split(' // ')[0]!.split(',')[0]!;

/** What a spending restriction can say of a spell, one key of the filter at a time: before "spells", or after it. */
const COLORS: Record<string, string> = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' };
const ALL_COLORS = 5;
type Filter = ObjectFilter & Record<string, unknown>;
const ZONES: Record<string, string> = { graveyard: 'from a graveyard', exile: 'from exile', library: 'from a library', hand: 'from a hand', command: 'from the command zone' };

/**
 * What kind of spell or source a spending restriction is about, around the word for it: ["creature", "from exile"] is
 * "creature spells from exile"; ["", ""] is any. Null: there is no short way to say it.
 */
function kindOf(filter: ObjectFilter): [string, string] | null {
  const f = filter as Filter;
  const before: string[] = [];
  const after: string[] = [];
  const SAID: Record<string, () => unknown> = {
    colorless: () => before.push('colorless'),
    multicolored: () => before.push('multicolored'),
    monocolored: () => before.push('monocolored'),
    supertypes: () => before.push((f.supertypes as string[]).map((t) => t.toLowerCase()).join(' ')),
    notTypes: () => before.push((f.notTypes as string[]).map((t) => `non${t.toLowerCase()}`).join(' ')),
    chosenType: () => before.push('chosen-type'),
    chosenColor: () => before.push('chosen-color'),
    subtypes: () => before.push([...((f.allSubtypes as string[]) ?? []), (f.subtypes as string[]).join(' or ')].join(' ')),
    allSubtypes: () => f.subtypes ?? before.push((f.allSubtypes as string[]).join(' ')),
    types: () => before.push([...((f.allTypes as string[]) ?? []), ...(f.types as string[])].map((t) => t.toLowerCase()).join(f.allTypes ? ' ' : ' or ')),
    allTypes: () => f.types ?? before.push((f.allTypes as string[]).map((t) => t.toLowerCase()).join(' ')),
    // (Each of the five is any color at all; "white or blue" is not.)
    colors: () => before.push((f.colors as string[]).length === ALL_COLORS ? 'colored' : (f.colors as string[]).map((c) => COLORS[c]).join(' or ')),
    exactColors: () => before.push((f.exactColors as string[]).map((c) => COLORS[c]).join('-')),
    commander: () => before.push('commander'),
    castFromZone: () => after.push(f.owner === 'you' ? ZONES[f.castFromZone as string]!.replace(/ an? /, ' your ') : ZONES[f.castFromZone as string]!),
    notCastFromHand: () => after.push('from anywhere but a hand'),
    keywords: () => after.push(`with ${(f.keywords as string[]).map((w) => w.replaceAll('_', ' ')).join(' and ')}`),
    manaValue: () => {
      const { op, n } = f.manaValue as { op: string; n: number };
      after.push(`with mana value ${n}${op === 'ge' ? ' or more' : op === 'le' ? ' or less' : ''}`);
    },
    noAbilities: () => after.push('with no abilities'),
    xInCost: () => after.push(f.xInCost ? 'with {X}' : 'without {X}'),
    owner: () => (f.owner === 'you' ? undefined : after.push('you don’t own')),
    exiledWithSource: () => after.push('exiled with it'),
    spellsBefore: () => before.push(['first', 'second', 'third', 'fourth'][f.spellsBefore as number] ?? 'later'),
  };
  if (Object.keys(f).some((key) => !SAID[key])) return null;
  for (const [key, say] of Object.entries(SAID)) if (key in f) say();
  return [before.join(' '), after.join(' ')];
}
/** "creature spells from exile"; of several kinds: "Elemental or Chandra planeswalker spells". */
function kinds(f: ObjectFilter, word: string): string {
  const any = (f as Filter).anyOf as ObjectFilter[] | undefined;
  // Meeting of the Five: each set of three.
  const sizes = new Set(any?.map((x) => ((x as Filter).exactColors as string[] | undefined)?.length));
  if (sizes.size === 1 && !sizes.has(undefined)) return `${word} of exactly ${['no', 'one', 'two', 'three', 'four', 'five'][[...sizes][0]!]} colors`;
  const each = (any && Object.keys(f).length === 1 ? any : [f]).map(kindOf);
  if (each.some((k) => !k) || each.length > 4) return `certain ${word}`;
  const said = each as [string, string][];
  const spell = (k: [string, string]) => [k[0], word, k[1]].filter(Boolean).join(' ');
  return said.every((k) => !k[1]) ? spell([said.map((k) => k[0]).join(' or '), '']) : said.map(spell).join(' or ');
}

/** Costs that a restriction names, rather than what they are for. */
const MARKED: Record<string, string> = {
  x: 'costs with {X}', C: 'costs with {C}', kicked: 'kicked spells', equip: 'equip abilities', face_down: 'face-down spells', power_up: 'power-up abilities', class_level: 'Class levels', disturb: 'disturb costs',
};
const SPECIAL: Record<string, string> = { unlock: 'unlocking doors', face_up: 'turning permanents face up', cumulative: 'cumulative upkeep', foretell: 'foretelling', morph: 'morph costs' };

/**
 * What restricted mana can be spent on (CR 106.6), in a few words: "creature abilities", "creature spells",
 * "artifact spells and abilities". (The card's own sentence is longer; this is for a chip beside the mana.)
 */
export function spendText(s: ManaSpend): string {
  const spells = s.spells ? kinds(s.spells, 'spells') : null;
  // A Powerstone: anything except casting a spell that isn't an artifact.
  if (s.other) return spells ? `anything but ${/^[a-z]/.test(spells) && s.spells?.types ? 'non' : ''}${s.spells?.notCastFromHand ? 'spells from a hand' : spells}` : 'anything but spells';
  const same = s.spells && s.abilities && JSON.stringify(s.spells) === JSON.stringify(s.abilities);
  const { colored, marked } = s as { colored?: true; marked?: string[] };
  const parts = [
    ...(same ? [kinds(s.spells!, 'spells and abilities')] : [...(spells ? [spells] : []), ...(s.abilities ? [kinds(s.abilities, 'abilities')] : [])]),
    ...(marked ?? []).map((m) => MARKED[m] ?? 'certain costs'),
    ...(s.special ?? []).map((m) => SPECIAL[m] ?? 'certain actions'),
    ...(colored ? ['colored costs'] : []),
  ];
  return parts.join(' or ') || 'some things';
}

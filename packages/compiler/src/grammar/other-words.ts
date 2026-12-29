import type { AbilityNode, ConditionNode, EffectNode, ObjectFilter } from '@mtg/schema';

/**
 * Lines that say what other lines say, in other words: each is rewritten as one or more lines the grammar knows, or, where no
 * line says it, as what it means. Only a line nothing else reads gets here (`ParserRegistry.parse`), and only if every line it
 * is rewritten as is read whole. "~" is the card.
 */
export type OtherWords = readonly [RegExp, (m: RegExpExecArray) => string[] | AbilityNode[] | null];

const COND = '(?:As long as|If|During)';
/** "Solved — ", "Level up"-like words before a line stay before each of the lines it becomes. */
const LEAD = `((?:Solved — |${COND} [^,"]+, )?)`;
const RULE = (rules: string[], combat?: object): AbilityNode[] => [{ kind: 'static', text: '', effect: { type: 'continuous', affected: { ref: 'self' }, ...(rules.length ? { rules } : {}), ...(combat ? { combat } : {}) } } as unknown as AbilityNode];
const cap = (s: string): string => s.replace(/^[a-z]/, (c) => c.toUpperCase());

export const OTHER_WORDS: OtherWords[] = [
  // Alexios: "… can't be sacrificed, and can't attack its owner."; Xantcha: "can't attack its owner or planeswalkers its owner controls."
  [/^~ can't be sacrificed\.$/, () => RULE(['cant_be_sacrificed'])],
  [/^(~|Equipped creature|Enchanted creature) can't attack its owner(?: or planeswalkers its owner controls)?\.$/, (m) => [{ kind: 'static', text: '', effect: { type: 'continuous', affected: { ref: m[1] === '~' ? 'self' : 'attached' }, combat: { cantAttackOwner: true } } } as unknown as AbilityNode]],
  // One subject, several things about it: "X a, b, and c." — a line for each.
  [
    /^(~|(?:Enchanted|Equipped) (?:creature|permanent|land|artifact)|(?:Other )?[Cc]reatures you control|The first (?:[a-z]+ )?spell you cast each turn) ((?:gets?|has|have|is|are|can't|can|attacks|blocks|costs|doesn't|assigns|loses?|enters) .+)\.$/,
    (m) => {
      const parts = m[2]!.split(/,? and (?=(?:gets?|has|have|is|are|can't|can|attacks|blocks|costs|doesn't|assigns|loses?|enters) )|, (?=(?:gets?|has|have|is|are|can't|can|attacks|blocks|costs|doesn't|assigns|loses?|enters) )/);
      return parts.length > 1 ? parts.map((p) => `${m[1]} ${p.replace(/,$/, '')}.`) : null;
    },
  ],
  // Case of the Locked Hothouse, Glarb: "You may look at the top card of your library any time, and you may play lands and …"
  [new RegExp(`^${LEAD}[Yy]ou may look at the top card of your library any time, and you may (.+)\\.$`), (m) => [`${m[1]}${m[1] ? 'you' : 'You'} may look at the top card of your library any time.`, `${m[1]}${m[1] ? 'you' : 'You'} may ${m[2]}.`]],
  // Rain of Riches: "The first spell you cast each turn that mana from a Treasure was spent to cast has cascade."
  [
    /^The first spell you cast each turn that mana from an? (\w+) was spent to cast has (cascade)\.$/,
    (m) => [{
      kind: 'static',
      text: '',
      effect: { type: 'continuous', affected: { ref: 'all', filter: { controller: 'you', zone: 'stack', firstCastThisTurn: { manaFrom: { subtypes: [m[1]!] } } } }, keywords: [{ id: 'cascade', text: 'cascade', abilities: [{ kind: 'triggered', text: 'Cascade', trigger: { type: 'cast', who: 'you', self: true }, effects: [{ type: 'cascade' }], zone: 'stack' }] }] },
    } as unknown as AbilityNode],
  ],
  // Paradox Haze: "At the beginning of enchanted player's first upkeep each turn, …" — of the first upkeep step of their turn.
  [/^At the beginning of enchanted player's first upkeep each turn, (.+)$/s, (m) => [`At the beginning of enchanted player's upkeep, if it's the first upkeep step of the turn, ${m[1]}`]],
  // Everyone else is an opponent (CR 102.2, 102.3: this engine plays free-for-all games).
  [/^(Whenever|When) another player (.+)$/s, (m) => [`${m[1]} an opponent ${m[2]}`]],
  // Mirri: "As long as Mirri is tapped, no more than one creature can attack you each combat."; The Eternal Wanderer: "No more than one
  // creature can attack The Eternal Wanderer each combat."
  [
    /^(As long as ~ is (tapped|untapped), n|N)o more than (one|two|three) creatures? can attack (you|~) each combat\.$/,
    (m) => [{
      kind: 'static',
      text: '',
      effect: { type: 'combat_limit', what: 'attack', amount: { one: 1, two: 2, three: 3 }[m[3]!]!, ...(m[4] === 'you' ? { you: true } : { self: true }), ...(m[2] ? { condition: { type: 'self_tapped', tapped: m[2] === 'tapped' } as ConditionNode } : {}) },
    } as unknown as AbilityNode],
  ],
  // Collective Inferno: "Double all damage that sources you control of the chosen type would deal."
  [
    /^Double all damage that sources you control( of the chosen type)? would deal\.$/,
    (m) => [{ kind: 'static', text: '', effect: { type: 'replace_quantity', event: 'damage', op: 'double', damage: { by: { controller: 'you', ...(m[1] ? { chosenType: true } : {}) } } } } as unknown as AbilityNode],
  ],
  // Open the Way: "X can't be greater than the number of players in the game."; Mind Grind: "X can't be 0."
  [/^X can't be greater than the number of players in the game\.$/, () => [{ kind: 'static', text: '', effect: { type: 'x_range', max: { kind: 'players', who: 'each' } } } as unknown as AbilityNode]],
  [/^X can't be 0\.$/, () => [{ kind: 'static', text: '', effect: { type: 'x_range', min: 1 } } as unknown as AbilityNode]],
  [/^(.+) X can't be 0\.$/s, (m) => [m[1]!, "X can't be 0."]],
  // Drana and Linvala: "~ has all activated abilities of all creatures your opponents control. You may spend mana as though it were mana
  // of any color to activate those abilities."
  [/^(~ has all activated abilities of .+?\.) You may spend mana as though it were mana of any color to activate those abilities\.$/, (m) => [m[1]!, "You may spend mana as though it were mana of any color to pay the activation costs of ~'s abilities."]],
  // Mycosynth Lattice: "All cards that aren't on the battlefield, spells, and permanents are colorless." — whatever zone they're in.
  // Paradigm (CR 702.192a) is an ability of the spell as it resolves.
  [/^Paradigm$/, () => [{ kind: 'spell', text: '', effects: [{ type: 'paradigm' }] as EffectNode[] } as unknown as AbilityNode]],
  // Deathtouch-like riders on mana: "{T}, Pay 2 life: Add {C}. If that mana is spent on an instant or sorcery spell, that spell can't be
  // countered." (Boseiju); "If this mana is spent to cast a creature spell, that creature enters with an additional +1/+1 counter on it."
  // Extraplanar Lens and others name a kind of land in the trigger; nouns.ts reads those.
  // Thundermane Dragon: "You may cast creature spells with power 4 or greater from the top of your library. If you cast a creature spell
  // this way, it gains haste until end of turn."
  // Radagast: "The first creature spell you cast each turn can be cast as though it had flash."
  [
    /^The first (creature|artifact|enchantment|planeswalker|noncreature)? ?spell you cast each turn can be cast as though it had flash\.$/,
    (m) => {
      const kind = m[1] && cap(m[1].replace(/^non/, ''));
      const filter: ObjectFilter = kind ? (m[1]!.startsWith('non') ? { notTypes: [kind] } : { types: [kind] }) : {};
      return [{ kind: 'static', text: '', effect: { type: 'player_rule', who: 'you', rule: 'flash', filter, oncePerTurn: true } } as unknown as AbilityNode];
    },
  ],
  // Wedding Ring: "Whenever an opponent who controls an artifact named Wedding Ring draws a card during their turn, …"
  // Two sentences that are two abilities of a permanent: "A. B." where neither speaks of the other.
];

/** The same for a text of effects: what it's rewritten as, tried when nothing reads it as it is. */
export const REWORDED: readonly (readonly [RegExp, string | ((...m: string[]) => string)])[] = [
  // Gonti, Lord of Luxury; Thief of Sanity: a list of steps, a sentence for each.
  [/([Ll]ook at the top [^.]+? cards? of [^.]+? library), exile one of them face down, (?:then|and) put the rest ([^.]+)\./g, '$1. Exile one of them face down. Put the rest $2.'],
  [/([Ll]ook at the top [^.]+? cards? of your library), exile one (?:of them )?face down, (?:then|and) put the rest ([^.]+)\./g, '$1. Exile one of them face down. Put the rest $2.'],
  // There and Back Again: 'Create Smaug, a legendary 6/6 red Dragon creature token with flying, haste, and "…"'
  [/([Cc]reate) ([A-Z][^,."]*?(?:, [A-Z][^,."]*?)?), an? legendary (.+?) token with /g, '$1 a legendary $3 token named $2 with '],
  // Oblivion Sower: "…, then you may put any number of land cards …"
  [/, then (you may put any number of [^.]+\.)/g, (_m, rest) => `. ${rest.replace(/^y/, 'Y')}`],
  // Reckless Handling: "…, put it into your hand, shuffle, then discard a card at random."
  [/, shuffle, then (discard [^.]+\.)/g, ', then shuffle. Then $1'],
];

export function reworded(text: string): string {
  return REWORDED.reduce((t, [re, to]) => (typeof to === 'string' ? t.replace(re, to) : t.replace(re, to as never)), text);
}

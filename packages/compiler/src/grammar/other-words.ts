import type { AbilityNode, ConditionNode, EffectNode, ObjectFilter } from '@mtg/schema';
import { Binder, type GrammarEnv } from './binder.js';
import { parseEffectText } from './effects.js';
import { damageLine } from './damage.js';
import { drawLine } from './draws.js';
import { passLine } from './passes.js';
import { copyLine } from './copying.js';
import { diceLine } from './dice.js';
import { elsewhereLine } from './becomes.js';
import { isMadeInto } from './changes.js';
import { countersAsX } from './that-many.js';
import { insteadLine } from './instead-of.js';
import { alternativeCostLine } from './alternative-costs.js';
import { faceDownLine } from './face-down.js';
import { countersLine, thatManyLine } from './counters.js';
import { COST_LINES } from './costs.js';
import { ATTACH_LINES } from './attaching.js';
import { GIVEN_LINES } from './given.js';
import { ONTO_REWORDED } from './onto-board.js';
import { THIS_TURN_LINES } from './this-turn.js';
import { RANKED_LINES } from './by-rank.js';
import { VALUE_LINES } from './values.js';
import { FURTHER_LINES, FURTHER_REWORDED } from './further.js';
import { LISTED_LINES, LISTED_REWORDED } from './listed.js';
import { RANDOM_LINES } from './random.js';
import { PLAYED_LINES, PLAYED_REWORDED } from './played.js';
import { RARER_LINES, RARER_REWORDED } from './rarer.js';
import { FEWER_LINES, FEWER_REWORDED } from './fewer.js';
import { PAYING_LINES, PAYING_REWORDED } from './paying.js';
import { SCARCE_LINES, SCARCE_REWORDED } from './scarce.js';
import { LESSER_LINES, LESSER_REWORDED } from './lesser.js';
import { SPARSE_LINES, SPARSE_REWORDED } from './sparse.js';
import { STRAY_LINES } from './stray.js';
import { BRIM_LINES } from './brim.js';
import { RIM_LINES } from './rim.js';
import { EDGE_LINES } from './edge.js';
import { BRINK_LINES } from './brink.js';
import { CREST_LINES } from './crest.js';
import { PEAK_LINES } from './peak.js';
import { APEX_LINES } from './apex.js';
import { CROWN_LINES } from './crown.js';
import { ZENITH_LINES } from './zenith.js';
import { ACME_LINES } from './acme.js';
import { ATLAS_LINES } from './atlas.js';
import { BEACON_LINES } from './beacon.js';
import { CAIRN_LINES } from './cairn.js';
import { DOLMEN_LINES } from './dolmen.js';
import { EMBER_LINES } from './ember.js';
import { FLINT_LINES } from './flint.js';
import { MARBLE_LINES } from './marble.js';
import { ONYX_LINES } from './onyx.js';
import { OPAL_LINES } from './opal.js';
import { PEARL_LINES } from './pearl.js';
import { QUARTZ_LINES } from './quartz.js';
import { RIDE_LINES } from './rides.js';
import { TOPAZ_LINES } from './topaz.js';
import { GARNET_LINES } from './garnet.js';
import { JASPER_LINES } from './jasper.js';
import { CORAL_LINES } from './coral.js';
import { AMBER_LINES } from './amber.js';
import { BERYL_LINES } from './beryl.js';
import { COBALT_LINES } from './cobalt.js';
import { DUNE_LINES } from './dune.js';
import { EBONY_LINES } from './ebony.js';
import { FERN_LINES } from './fern.js';
import { HAZEL_LINES } from './hazel.js';
import { STICKER_LINES } from './stickers.js';
import { SLATE_LINES } from './slate.js';
import { BASALT_LINES } from './basalt.js';
import { GRANITE_LINES } from './granite.js';
import { SUMMIT_LINES } from './summit.js';
import { VERGE_LINES } from './verge.js';
import { FRINGE_LINES } from './fringe.js';
import { LOOSE_LINES } from './loose.js';
import { SELDOM_LINES, SELDOM_REWORDED } from './seldom.js';

/**
 * Lines that say what other lines say, in other words: each is rewritten as one or more lines the grammar knows, or, where no
 * line says it, as what it means. Only a line nothing else reads gets here (`ParserRegistry.parse`), and only if every line it
 * is rewritten as is read whole. "~" is the card.
 */
export type OtherWords = readonly [RegExp, (m: RegExpExecArray, name: string, env: GrammarEnv | null) => (string | AbilityNode | Said)[] | null];
/** A line, and what is to be added to what it's read as. */
export interface Said {
  line: string;
  /** `false`: it isn't what the line said after all. */
  add: (a: AbilityNode) => void | false;
}
const during = (a: AbilityNode, more: ConditionNode): void => {
  if (a.kind !== 'triggered') return;
  const t = a.trigger as { while?: ConditionNode };
  t.while = t.while ? { type: 'and', all: [t.while, more] } : more;
};

const COND = '(?:As long as|If|During)';
/** "Solved — ", "Level up"-like words before a line stay before each of the lines it becomes. */
const LEAD = `((?:Solved — |${COND} [^,"]+, )?)`;
const RULE = (rules: string[], combat?: object): AbilityNode[] => [{ kind: 'static', text: '', effect: { type: 'continuous', affected: { ref: 'self' }, ...(rules.length ? { rules } : {}), ...(combat ? { combat } : {}) } } as unknown as AbilityNode];
/** What happens in a trigger ("you cast a spell from exile": cast), so that two of them can be told apart. */
const verbOf = (s: string): string | undefined => /\b(enters?|dies|die|leaves?|attacks?|blocks?|casts?|draws?|deals?|becomes?|gains?|loses?|sacrifices?|discards?|creates?|taps?|untaps?|mills?|scry|surveil|cycles?|put|exiles?|wins?|rolls?)\b/.exec(s)?.[1]?.replace(/s$/, '');
const cap = (s: string): string => s.replace(/^[a-z]/, (c) => c.toUpperCase());

/** What is done as ~ enters, before it has (CR 614.12); "it enters with counters" is putting them on it then (CR 122.6). */
function asItEnters(text: string, env: GrammarEnv): AbilityNode[] | null {
  const said = text
    .replace(/(?<!\w)(?:[Ii]t|[Hh]e|[Ss]he|[Tt]hey|[Tt]his (?:creature|artifact|enchantment|land)|~) enters? with (an?|\w+|a number of|(?:twice )?that many) (\S+) counters? on (?:it|him|her|them)((?: (?:equal to|for each|, where) [^.]+)?)/g, 'put $1 $2 counters on ~$3')
    .replace(/(^|\. )put /g, '$1Put ')
    .replace(/Put (.+? on ~) if (a card discarded this way has flying)\./, 'If $2, put $1.');
  if (/\b(?:enters?|becomes? a copy|chosen?|choose)\b/.test(said)) return null;
  const b = new Binder(env);
  b.it = { ref: 'self' };
  b.xAllowed = /\{X\}/.test(env.manaCost ?? '');
  const effects = parseEffectText(cap(said), b);
  if (!effects?.length || b.targets.length || b.unsupported) return null;
  return [{ kind: 'static', text: '', effect: { type: 'as_enters', choice: 'do', effects } } as unknown as AbilityNode];
}

/** The same as it is turned face up: only then, or both. */
const turnedUp = (l: AbilityNode[] | null | undefined, also: unknown): AbilityNode[] | null =>
  l?.length === 1 && l[0]!.kind === 'static' && l[0]!.effect.type === 'as_enters' ? [{ ...l[0]!, effect: { ...l[0]!.effect, turnedUp: also ? 'also' : 'only' } } as unknown as AbilityNode] : null;

const DISCARDED = (more: object): AbilityNode[] => [{ kind: 'static', text: '', effect: { type: 'discard_instead', ...more } } as unknown as AbilityNode];
export const OTHER_WORDS: OtherWords[] = [
  [/^You may look at .*face-down .* any time\.$/, (m, _name, env) => env && faceDownLine(m[0]!, env)],
  // What spells and abilities cost more or less (costs.ts).
  COST_LINES,
  // What an Equipment can be attached to (attaching.ts).
  ...ATTACH_LINES,
  // Keywords given for a cost that is the card's own (given.ts).
  ...GIVEN_LINES,
  // Down the list, by how much they are played (by-rank.ts).
  ...RANKED_LINES,
  // Mana, and mana values (values.ts).
  ...VALUE_LINES,
  // Further down the list (further.ts).
  ...FURTHER_LINES,
  ...LISTED_LINES,
  ...RANDOM_LINES,
  ...PLAYED_LINES,
  ...RARER_LINES,
  ...SELDOM_LINES,
  ...FEWER_LINES,
  ...SCARCE_LINES,
  // Costs in other words (paying.ts).
  ...PAYING_LINES,
  ...SPARSE_LINES,
  ...LESSER_LINES,
  ...STRAY_LINES,
  ...LOOSE_LINES,
  ...FRINGE_LINES,
  ...BRIM_LINES,
  ...VERGE_LINES,
  ...RIM_LINES,
  ...EDGE_LINES,
  ...BRINK_LINES,
  ...CREST_LINES,
  ...PEAK_LINES,
  ...APEX_LINES,
  ...SUMMIT_LINES,
  ...CROWN_LINES, ...ZENITH_LINES, ...ACME_LINES, ...ATLAS_LINES,
  ...BEACON_LINES,
  ...CAIRN_LINES,
  ...DOLMEN_LINES,
  ...EMBER_LINES,
  ...FLINT_LINES,
  ...GRANITE_LINES, ...BASALT_LINES, ...SLATE_LINES, ...MARBLE_LINES, ...ONYX_LINES, ...OPAL_LINES, ...PEARL_LINES, ...QUARTZ_LINES, ...RIDE_LINES, ...TOPAZ_LINES, ...GARNET_LINES, ...JASPER_LINES, ...CORAL_LINES, ...STICKER_LINES, ...AMBER_LINES, ...BERYL_LINES, ...COBALT_LINES,
  ...DUNE_LINES,
  ...EBONY_LINES,
  ...FERN_LINES,
  ...HAZEL_LINES,
  // What lasts for the turn (this-turn.ts).
  ...THIS_TURN_LINES,
  // Something paid instead of the mana cost (alternative-costs.ts).
  [/^(?:You may|If) .*(?:\brather than pay|\bas though it had flash (?:by|if)).*\.$/s, (m, _name, env) => env && alternativeCostLine(m[0]!, env)],
  // Ghyrson Starn: "… deals exactly 1 damage to a permanent or player, ~ deals 2 damage to that permanent or player": one of the two.
  [
    /^(Whenever .+? damage) to a permanent or player, (.+) to that permanent or player\.$/,
    (m) => ['permanent', 'player'].map((w) => `${m[1]} to a ${w}, ${m[2]} to that ${w}.`),
  ],
  // Ever-Watching Threshold.
  [/^Whenever an opponent attacks, if they attacked you and\/or a planeswalker you control, (.+)$/, (m) => [`Whenever an opponent attacks you and/or a planeswalker you control, ${m[1]}`]],
  // What happens instead (instead-of.ts).
  [/^(?:If|As long as|The first time) .*\binstead\b.*\.$/s, (m, _name, env) => env && insteadLine(m[0]!, env)],
  // Loxodon Smiter, Dodecapod; Library of Leng; Nephalia Academy (CR 701.9c).
  [
    /^If a spell or ability an opponent controls causes you to discard (?:this card|~), put it onto the battlefield( with two \+1\/\+1 counters on it)? instead of putting it into your graveyard\.$/,
    (m) => DISCARDED({ filter: { isSource: true }, by: 'opponent', to: 'battlefield', ...(m[1] ? { counters: { '+1/+1': 2 } } : {}) }),
  ],
  [/^If an effect causes you to discard a card, discard it, but you may put it on top of your library instead of into your graveyard\.$/, () => DISCARDED({ to: 'library', position: 'top', optional: true })],
  [/^If a spell or ability an opponent controls causes you to discard a card, you may reveal that card and put it on top of your library instead of putting it anywhere else\.$/, () => DISCARDED({ by: 'opponent', to: 'library', position: 'top', optional: true })],
  // Damage that would be dealt, and what happens instead (damage.ts).
  [/^(?!\{|\d|[^"]*: ).*\bdamage\b.*$/s, (m, _name, env) => env && damageLine(m[0]!, env)],
  [/^If you would roll one or more dice, instead roll that many dice plus one and ignore the lowest roll\.$/, () => diceLine()],
  // Permanents that enter with more counters (counters.ts).
  [/^[^"]+ enters? with (?:an|two|three) additional \S+ counters? on (?:it|them).*\.$/s, (m, _name, env) => env && countersLine(m[0]!, env)],
  [/^(?:At|When|Whenever) [^"]+, if [^"]+ that (?:many|much|number of) [^"]+$/, (m) => thatManyLine(m[0]!)],
  // Geistflame Reservoir: "Remove any number of charge counters from this artifact: It deals that much damage to any target."
  [/^([^":]*?)[Rr]emove (any number of|one or more) (\S+) counters from ~: ([^"]+)$/s, (m) => countersAsX(m[1]!, m[2]!, m[3]!, m[4]!)],
  // CR 613: what something is made into, part by part (changes.ts).
  [/^(?:(?:Enchanted|Equipped) |~ |Each |All |During your turn, |As long as |[A-Z][^"]+? (?:you|your opponents|enchanted player) controls? ).+$/s, (m, _name, env) => env && isMadeInto(m[0]!, env)],
  // CR 614.12: "As ~ enters, [do something]. It enters with …"
  [/^As ~ enters, ([^"]+)$/s, (m, name, env) => env && asItEnters(m[1]!, env)],
  // Gift of Doom.
  [
    /^As ~ is turned face up, you may attach it to (a creature)\.$/,
    () => [{ kind: 'static', text: '', effect: { type: 'as_enters', choice: 'do', turnedUp: 'only', effects: [{ type: 'attach', what: { ref: 'self' }, choose: { types: ['Creature'] }, optional: true }] } } as unknown as AbilityNode],
  ],
  // Crowd-Control Warden, Aquamorph Entity; Hooded Hydra; Vesuvan Shapeshifter (CR 708.8, 708.11).
  [/^As ~ (enters or )?is turned face up, ([^"]+)$/s, (m, _name, env) => env && turnedUp(asItEnters(m[2]!, env), m[1])],
  [
    /^As ~ enters or is turned face up, you may choose (another creature) on the battlefield\. If you do, until ~ is turned face down, it becomes a copy of that creature, (except it has QUOTED_\d+)\.?$/,
    (m) => [{ line: `You may have ~ enter as a copy of ${m[1]} on the battlefield, ${m[2]}`, add: (a) => (a.kind === 'static' ? void Object.assign(a.effect, { turnedUp: 'also', copyUntil: 'face_down' }) : false) }],
  ],
  // Exquisite Firecraft.
  [/^If (.+), (~|this spell) can't be countered\.$/, (m) => [`${m[2] === '~' ? '~' : 'This spell'} can't be countered if ${m[1]}.`]],
  // Thought Shucker.
  [/^(.+: .+\.) Activate only (if [^.]+) and only once\.$/, (m) => [`${m[1]} Activate only ${m[2]}. Activate only once.`]],
  // Tomb Tyrant.
  [/^(.+: .+\. Activate only .*if there are) at least (\w+) ([^.]+)\.$/, (m) => [`${m[1]} ${m[2]} or more ${m[3]}.`]],
  // Swift Reckoning, Serpent of the Pass, Dragon Grip.
  [/^If (.+), you may cast (~|this spell) as though it had flash\.$/, (m) => [`You may cast ${m[2]} as though it had flash if ${m[1]}.`]],
  // Mazemind Tome: "When there are four or more page counters on this artifact, exile it."
  [/^When there are (\w+ or more|no) (\S+) counters on ~, (.+)$/s, (m) => [`When ~ has ${m[1]} ${m[2]} counters on it, ${m[3]}`]],
  // Haunt (CR 702.55c): from the battlefield, and then from exile. Bartered Cow: from the battlefield, or from the hand.
  [/^When ~ (enters or the creature it haunts dies|dies and when you discard (?:~|this card)), (.+)$/s, (m) => (m[1]!.startsWith('enters') ? ['enters', 'HAUNTED'] : ['dies', 'DISCARDED']).map((w) => (w === 'HAUNTED' ? `When the creature ~ haunts dies, ${m[2]}` : w === 'DISCARDED' ? `When you discard ~, ${m[2]}` : `When ~ ${w}, ${m[2]}`))],
  // What cards and spells are, too, off the battlefield (becomes.ts).
  [/^.+ that aren't on the battlefield\b.*$/s, (m, _name, env) => elsewhereLine(m[0]!, env)],
  // Entering as a copy (copying.ts).
  [/^(?:If [^,"]+, )?[Yy]ou may have ~ enter.* as a copy of .+$/s, (m, _name, env) => env && copyLine(m[0]!, env)],
  // Leave to play cards from elsewhere (passes.ts).
  [/^(?:[^".:{]*, )?[Yy]ou may (?:play|cast) .+$/s, (m, _name, env) => env && passLine(m[0]!, env)],
  // A draw, and what happens instead (draws.ts).
  [/^(?:As long as [^,"]+, i|I)f (?:you|an opponent|a player) would draw a card.*$/s, (m, _name, env) => env && drawLine(m[0]!, env)],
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
  [new RegExp(`^${LEAD}[Yy]ou may look at the top card of your library any time, and you may (.+)\\.$`), (m) => ['look at the top card of your library any time', m[2]!].map((what) => `${m[1]}${/, $/.test(m[1]!) ? 'you' : 'You'} may ${what}.`)],
  // Rain of Riches: "The first spell you cast each turn that mana from a Treasure was spent to cast has cascade."
  [
    /^The first spell you cast each turn that mana from an? (\w+) was spent to cast has (cascade)\.$/,
    (m) => [{
      kind: 'static',
      text: '',
      effect: { type: 'continuous', affected: { ref: 'all', filter: { controller: 'you', zone: 'stack', firstCastThisTurn: { manaFrom: { subtypes: [m[1]!] } } } }, keywords: [{ id: 'cascade', text: 'cascade', abilities: [{ kind: 'triggered', text: 'Cascade', trigger: { type: 'cast', who: 'you', self: true }, effects: [{ type: 'cascade' }], zone: 'stack' }] }] },
    } as unknown as AbilityNode],
  ],
  // CR 702.72a: "Champion a creature", "Champion a Goblin or Shaman".
  [/^Champion an? (.+?)\.?$/, (m) => [`When ~ enters, sacrifice it unless you exile another ${m[1]} you control.`, "When ~ leaves the battlefield, return the exiled card to the battlefield under its owner's control."]],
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
  // Wrenn and Realmbreaker's emblem: "You may play lands and cast permanent spells from your graveyard."
  [/^You may (?:(play lands) and )?cast ((?:[a-z]+ )?)spells from your graveyard\.$/, (m) => {
    const kind = m[2]!.trim();
    const filter: ObjectFilter | null = !kind ? {} : kind === 'permanent' ? { notTypes: ['Instant', 'Sorcery'] } : ['artifact', 'creature', 'enchantment', 'instant', 'sorcery'].includes(kind) ? { types: [cap(kind)] } : null;
    return filter && [{ kind: 'static', text: '', effect: { type: 'graveyard_cast', filter, ...(m[1] ? { lands: true } : {}) } } as unknown as AbilityNode];
  }],
  // Strong Back: "Aura spells you cast that target enchanted creature cost {3} less to cast."
  [/^(?:(\w+) )?[Ss]pells you cast that target enchanted (?:creature|permanent|player) cost \{(\d+)\} less to cast\.$/, (m) => {
    const player = / enchanted player /.test(m[0]!);
    return player ? null : [{ kind: 'static', text: '', effect: { type: 'cost_modifier', who: 'you', change: 'less', ...(m[1] ? { filter: { subtypes: [m[1]] } } : {}), targets: { objects: { attachedToSource: true } }, amount: Number(m[2]) } } as unknown as AbilityNode];
  }],
  // Two things a trigger is about, each a trigger by itself: "Whenever you cast a spell from exile or a land you control enters from
  // exile, …" (Faldorn), "Whenever you or a permanent you control becomes the target of …" (Unsettled Mariner).
  [/^(Whenever|When) (you) or (an? [^,]+?) (becomes the target of [^,]+), (.+)$/s, (m) => (/\bonly once\b/.test(m[5]!) ? null : [`${m[1]} you become${m[4]!.slice(7)}, ${m[5]}`, `${m[1]} ${m[3]} ${m[4]}, ${m[5]}`])],
  [/^(Whenever|When) ([^,]+?) or ((?:an?|another|you|one or more) [^,]+), (.+)$/s, (m) => (/\bonly once\b|\bthis ability\b/.test(m[4]!) || verbOf(m[2]!) === verbOf(m[3]!) ? null : [`${m[1]} ${m[2]}, ${m[4]}`, `${m[1]} ${m[3]}, ${m[4]}`])],
  // Athreos: "Whenever a creature with a coin counter on it dies or is put into exile, …"
  [/^(Whenever|When) (.+?) dies or is put into exile(?: from the battlefield)?, (.+)$/s, (m) => [{ line: `${m[1]} ${m[2]} dies, ${m[3]}`, add: (a) => { if (a.kind === 'triggered' && a.trigger.type === 'dies') a.trigger = { ...a.trigger, type: 'leaves', toZones: ['graveyard', 'exile'] } as never; } }]],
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
  // Aetherworks Marvel: "Whenever a permanent you control is put into a graveyard, …" — from the battlefield, where it was one.
  [/^(Whenever an? (?:.+ )?(?:permanent|creature|artifact|enchantment|land|token)s?(?: you control| an opponent controls)?) is put into a graveyard, (.+)$/s, (m) => [`${m[1]} is put into a graveyard from the battlefield, ${m[2]}`]],
  // Study Hall, Scaled Nurturer: "When you spend this mana to cast …, …" — when it is spent on that.
  [/^(.+\.) When you spend this mana to cast (.+)$/s, (m) => [`${m[1]} When that mana is spent to cast ${m[2]}`]],
  // Vexing Puzzlebox: "{T}: Add one mana of any color. Roll a d20."
  // Animist's Awakening, Nissa's Pilgrimage: spell mastery is about the paragraph before it.
  // Solemnity: "Players can't get counters." / "Counters can't be put on artifacts, creatures, enchantments, or lands."
  [/^Players can't get counters\.$/, () => [{ kind: 'static', text: '', effect: { type: 'player_rule', who: 'each', rule: 'no_counters' } } as unknown as AbilityNode]],
  [
    /^Counters can't be put on ((?:[a-z]+, )*(?:[a-z]+,? or )?[a-z]+)\.$/,
    (m) => {
      const types = m[1]!.replace(/,? or /, ', ').split(', ').map((w) => cap(w.replace(/s$/, '')));
      return types.every((t) => ['Artifact', 'Creature', 'Enchantment', 'Land', 'Planeswalker', 'Battle'].includes(t)) ? [{ kind: 'static', text: '', effect: { type: 'continuous', affected: { ref: 'all', filter: { types } }, rules: ['no_counters'] } } as unknown as AbilityNode] : null;
    },
  ],
  // Inquisitor's Flail: "If equipped creature would deal combat damage, it deals double that damage instead." / "If another creature would
  // deal combat damage to equipped creature, it deals double that damage to equipped creature instead."
  [/^If (equipped|enchanted) creature would deal (combat )?damage, it deals (double|triple) that damage instead\.$/, (m) => [{ kind: 'static', text: '', effect: { type: 'replace_quantity', event: 'damage', op: m[3]!, damage: { by: { sourceAttachedTo: true }, ...(m[2] ? { combat: true } : {}) } } } as unknown as AbilityNode]],
  [/^If another creature would deal (combat )?damage to (equipped|enchanted) creature, it deals (double|triple) that damage to (?:equipped|enchanted) creature instead\.$/, (m) => [{ kind: 'static', text: '', effect: { type: 'replace_quantity', event: 'damage', op: m[3]!, damage: { by: { types: ['Creature'] }, objects: { attachedToSource: true }, ...(m[1] ? { combat: true } : {}) } } } as unknown as AbilityNode]],
  // Teferi, Temporal Archmage's emblem.
  [/^You may activate loyalty abilities of planeswalkers you control on any player's turn any time you could cast an instant\.$/, () => [{ kind: 'static', text: '', effect: { type: 'continuous', affected: { ref: 'all', filter: { types: ['Planeswalker'], controller: 'you' } }, rules: ['loyalty_instant'] } } as unknown as AbilityNode]],
  // Fire Lord Azula: "Whenever you cast a spell while ~ is attacking, …" (as it is cast, not as the ability resolves)
  [/^(Whenever you cast .+?) while ~ is (attacking|tapped|untapped), (.+)$/s, (m) => [{ line: `${m[1]}, ${m[3]}`, add: (a) => during(a, (m[2] === 'attacking' ? { type: 'is', of: { ref: 'self' }, filter: { combat: 'attacking' } } : { type: 'self_tapped', tapped: m[2] === 'tapped' }) as ConditionNode) }]],
  // Wedding Ring: "Whenever an opponent who controls an artifact named Wedding Ring draws a card during their turn, …"
  [
    /^Whenever an opponent who controls (?:an? (\w+) named (.+?)|an? (\w+)) (draws|gains|loses|casts|discards|sacrifices|creates|attacks) (.+)$/s,
    (m, name) => {
      const kind = cap(m[1] ?? m[3]!);
      const filter = { ...(['Artifact', 'Creature', 'Enchantment', 'Land', 'Planeswalker'].includes(kind) ? { types: [kind] } : { subtypes: [kind] }), ...(m[2] ? { name: m[2] === '~' ? name : m[2] } : {}) };
      return [{ line: `Whenever an opponent ${m[4]} ${m[5]}`, add: (a) => during(a, { type: 'count', who: { ref: 'trigger_player' }, filter, min: 1 } as ConditionNode) }];
    },
  ],
  // Shadow of the Second Sun: "At the beginning of each of enchanted player's postcombat main phases, …"
  [/^At the beginning of each of enchanted player's postcombat main phases, (.+)$/s, (m) => [{ line: `At the beginning of each of your postcombat main phases, ${m[1]}`, add: (a) => { if (a.kind === 'triggered') (a.trigger as { whose?: string }).whose = 'enchanted'; } }]],
];

/** The same for a text of effects: what it's rewritten as, tried when nothing reads it as it is. */
export const REWORDED: readonly (readonly [RegExp, string | ((...m: string[]) => string)])[] = [
  // Fang, Roku's Companion: "When Fang dies, if he wasn't a Spirit, …"
  [/, if (?:he|she) wasn't an? ([A-Z][a-z]+), /g, ", if it wasn't a $1, "],
  // Incremental Growth: "Put a +1/+1 counter on target creature, two +1/+1 counters on another target creature, and three +1/+1 counters on a
  // third target creature."
  [/\bPut an? (\S+) counter on (target creature), (two) \1 counters on another \2, and (three) \1 counters on a third \2\./g, 'Put a $1 counter on $2. Put $3 $1 counters on another $2. Put $4 $1 counters on another $2.'],
  [/\b(deals \d+ damage to target creature, \d+ damage to another target creature, and \d+ damage to) a third target creature\./g, '$1 another target creature.'],
  // Stalwart Successor: the same as "for the first time each turn".
  [/(?<=[Ww]henever one or more counters are put on [^,"]+), if it's the first time counters have been put on that creature this turn, /g, ' for the first time each turn, '],
  // Combine Guildmage: "This turn, each creature you control enters with an additional +1/+1 counter on it."
  [/\bThis turn, (?=each .+? enters with )/g, 'Until end of turn, '],
  // Canopy Gargantuan: "put a number of +1/+1 counters on each other creature you control equal to that creature's toughness."
  [/\b([Pp])ut a number of (\S+ counters) on each (other creature you control|creature you control) equal to that creature's (power|toughness)\./g, (_m, p, what, who, stat) => `${p === 'P' ? 'F' : 'f'}or each ${who}, put a number of ${what} on it equal to its ${stat}.`],
  // Mr. House: "create a … token. If you rolled 6 or higher, instead create that token and a Treasure token."
  [/\. If ([^,.]+), instead create that token and (an? [^.]+? tokens?)\./g, (_m, when, more) => `. If ${when}, create ${more}.`],
  // Flamehold Grappler: "copy the next spell you cast this turn when you cast it. You may choose new targets for the copy."
  [/\b([Cc])opy the next ((?:[a-z]+ (?:or [a-z]+ )?)?spell(?: with [^.]+?)?) you cast this turn when you cast it\./g, (_m, c, what) => `${c === 'C' ? 'W' : 'w'}hen you next cast ${/^[aeiou]/.test(what!) ? 'an' : 'a'} ${what} this turn, copy it.`],
  // Scrying Sheets: "Look at the top card of your library. If that card is snow, …"
  [/\bIf that card is snow, /g, "If it's a snow card, "],
  // Besmirch
  [/\bUntap and goad that creature\./g, 'Untap that creature. Goad that creature.'],
  // Trystan, Callous Cultivator
  [/, then (you may (?:exile|sacrifice) an? [^.]+?\. If you do, )/g, (_m, rest) => `. ${rest.replace(/^y/, 'Y')}`],
  // Imoen, Mystic Trickster
  [/\bDraw another card if (you've completed a dungeon)\./g, 'If $1, draw a card.'],
  // Meathook Massacre II: "they may pay 3 life. If they don't, return that card under your control with …"
  [/^[Tt]hey may pay (\d+ life)\. If they don't, return that card under your control( with [^.]+)?\./, 'Return that card to the battlefield under your control$2 unless that player pays $1.'],
  // Gonti, Lord of Luxury; Thief of Sanity: a list of steps, a sentence for each.
  [/([Ll]ook at the top [^.]+? cards? of [^.]+? library), exile one of them face down, (?:then|and) put the rest ([^.]+)\./g, '$1. Exile one of them face down. Put the rest $2.'],
  [/([Ll]ook at the top [^.]+? cards? of your library), exile one (?:of them )?face down, (?:then|and) put the rest ([^.]+)\./g, '$1. Exile one of them face down. Put the rest $2.'],
  // There and Back Again: 'Create Smaug, a legendary 6/6 red Dragon creature token with flying, haste, and "…"'
  [/([Cc]reate) ([A-Z][^,."]*?(?:, [A-Z][^,."]*?)?), an? legendary (.+?) token with /g, '$1 a legendary $3 token named $2 with '],
  // Oblivion Sower: "…, then you may put any number of land cards …"
  [/, then (you may put any number of [^.]+\.)/g, (_m, rest) => `. ${rest.replace(/^y/, 'Y')}`],
  // Reckless Handling: "…, put it into your hand, shuffle, then discard a card at random."
  [/, shuffle, then (discard [^.]+\.)/g, ', then shuffle. Then $1'],
  // All-Out Assault
  [/there is an additional combat phase after this phase followed by an additional main phase/g, 'after this phase, there is an additional combat phase followed by an additional main phase'],
  // Florian: "Exile one of those cards and put the rest on the bottom of your library in a random order."
  [/\b([Ee]xile one of (?:those cards|them)) and put the rest ([^.]+)\./g, '$1. Put the rest $2.'],
  // Consuming Tide: "… for each opponent who has more cards in their hand than you."
  [/ who has more cards in their hand than you\b/g, ' who has more cards in hand than you'],
  // Creative Technique: "Shuffle your library, then reveal cards from the top of it until you reveal a nonland card. Exile that card and
  // put the rest on the bottom of your library in a random order."
  [/^Shuffle your library, then reveal (cards from the top of|the top)( card)?(?: of)? it\b/, (_m, a) => (/^cards/.test(a) ? 'Shuffle your library. Reveal cards from the top of your library' : 'Shuffle your library. Reveal the top card of your library')],
  [/\b(Exile that card|Put that card into your hand) and put the rest ([^.]+)\./g, '$1. Put the rest $2.'],
  // Aerial Extortionist: "For as long as that card remains exiled, its owner may cast it."
  [/\bFor as long as (?:that card|it|those cards|they) remains? exiled, ([^.]+? may (?:cast|play)) (it|that card|them|those cards)([^.]*)\./g, (_m, who, what, tail) => `${who.replace(/^[a-z]/, (c) => c.toUpperCase())} ${what} for as long as ${/^(?:it|that)/.test(what) ? 'it remains' : 'they remain'} exiled${tail}.`],
  // Witch-king of Angmar: "each opponent sacrifices a creature of their choice that dealt combat damage to you this turn."
  [/\b(sacrifices? an? [a-z ]+?) of their choice (that|with) /g, '$1 $2 '],
  // Repulsive Mutation: "… unless its controller pays mana equal to the greatest power among creatures you control."
  [/\bpays mana equal to ([^.]+)\./g, 'pays {X}, where X is $1.'],
  // Mana Sculpt: "add an amount of {C} equal to … at the beginning of your next main phase"
  [/\b([Aa])dd (an amount of \{[WUBRGC]\} equal to [^.]+?) at the beginning of your next main phase\./g, (_m, a, what) => `${a === 'A' ? 'At' : 'at'} the beginning of your next main phase, add ${what}.`],
  // Meathook Massacre II: "return that card under your control with a finality counter on it."
  [/\b([Rr]eturn (?:that card|it)) under your control\b/g, '$1 to the battlefield under your control'],
  // Armored Skyhunter: "Put the rest of those cards on the bottom …"
  [/\bPut the rest of those cards\b/g, 'Put the rest'],
  // Bonny Pall: "draw a card, then you may put a land card from your hand or graveyard onto the battlefield."
  [/, then (you may put an? [^.]+? from your [^.]+ onto the battlefield[^.]*\.)/g, (_m, rest) => `. ${rest.replace(/^y/, 'Y')}`],
  // One Ring to Rule Them All: "The Ring tempts you, then each player mills cards equal to your Ring-bearer's power."
  [/\bThe Ring tempts you, then (\w)/g, (_m, c) => `The Ring tempts you. ${c.toUpperCase()}`],
  // Elder Brain: "exile all cards from that player's hand, then they draw that many cards."
  [/, then (?:they|that player) (draws?) that many cards\./g, '. That player draws that many cards.'],
  // Pit of Offerings
  [/\bany of the exiled cards' colors\b/g, "any of the exiled card's colors"],
  // Wise Mothman's kind: "each of up to X target creatures"
  // Bruce Banner: "If he's attacking, untap him and …"; Kes: "the number of time counters on her. Then if she has nine or more time counters on her, sacrifice
  // her."
  [/\bIf s?he's attacking, untap h(?:im|er)\b/g, "If it's attacking, untap it"],
  // Devour Intellect: "that player reveals their hand, you choose a nonland card from it, then that player discards that card."
  [/\breveals their hand, you choose ([^.]+? from it), then (that player discards) (that card|those cards)\./g, (_m, what, who, it) => `reveals their hand. You choose ${what}. T${who.slice(1)} ${it}.`],
  // Dewdrop Cure: "target creature cards each with mana value 2 or less"
  [/\b(target (?:\w+ )*cards) each (with mana value)/g, '$1 $2'],
  // Too Evil to Stay Dead: "Choose target creature card in your graveyard …. Return the chosen card to the battlefield."; Expel the Unworthy
  [/^Choose (target [^.]*?cards?) in (your graveyard)( with [^.]+)?\. (Return) the chosen card to\b/, (_m, what, where, more, verb) => `${verb} ${what}${more ?? ''} from ${where} to`],
  [/^Choose (target creature(?: with [^.]+)?)\. (Exile|Destroy) the chosen creature\b/, '$2 $1'],
  // Kirtar's Wrath: "Destroy all creatures, then create …. Creatures destroyed this way can't be regenerated."
  [/^(Destroy [^.,]+), then ([^.]+)\. (?:Creatures|Permanents) destroyed this way can't be regenerated\./, (_m, first, then) => `${first}. They can't be regenerated. ${then.replace(/^./, (c) => c.toUpperCase())}.`],
  // Kethek: "reveal cards … until you reveal a nonlegendary creature card with lesser mana value, put it onto the battlefield, then put the rest …"
  [/\b((?:reveals?) cards from the top of [^.]*? until (?:you|they) reveal [^.]*?),? (?:then )?(puts?) (it|that card|all creature cards revealed this way) (onto|into) /gi, (_m, first, _p, what, where) => `${first.replace(/ then$/, '')}. Put ${what === 'it' ? 'that card' : what} ${where} `],
  // Riptide Shapeshifter
  [/^(Choose a creature type\. .*?\bcreature card of) that type\b/, '$1 the chosen type'],
  // Spoils of the Vault, Tunnel Vision
  [/^(Choose a card name\. .*?\ba card with) that name\b/, '$1 the chosen name'],
  // Soulfire Grand Master
  [/^The next time you cast (an? [^,.]+? spell(?: from your hand)?) this turn, (put that card )/, 'When you next cast $1 this turn, $2'],
  // Accumulate Wisdom
  [/\bPut each of those cards into your hand\b/g, 'Put those cards into your hand'],
  // Sadistic Sacrament: "Search target player's library for up to three cards, exile them, then that player shuffles."
  [/^(Search target (?:player|opponent)'s library for [^.,]+), exile them, then that player shuffles\./, '$1 and exile them. Then that player shuffles.'],
  // What lasts until end of turn, said of what the sentence before did (this-turn.ts).
  [/\bthat Mount or Vehicle\b/g, 'that permanent'],
  [/\b([Pp]ut an? \S+ counter on [^.,]+?),? and (they|that creature) (gains? [^.]+ until end of turn)\./g, (_m, put, who, gains) => `${put}. ${cap(who!)} ${gains}.`],
  [/\b(creatures you control|[Tt]hat creature|[Ii]t) also (gains?|gets?) /g, '$1 $2 '],
  [/, and (those tokens gain haste until end of turn)\./g, (_m, said) => `. ${cap(said!)}.`],
  [/\bThat Dragon\b/g, 'That creature'],
  [/\bloses 2 life for each 1 life they gained\b/g, 'loses twice that much life'],
  [/\b(Put that card onto the battlefield) and the rest /g, '$1. Put the rest '],
  [/\bUntil end of turn, you may (play|cast) (that card|those cards)\b/g, 'You may $1 $2 this turn'],
  [/\bUntil end of turn, you may play lands and cast spells from among cards exiled this way without/g, 'You may play those cards this turn without'],
  [/\b([Rr]ed|[Ww]hite|[Bb]lue|[Bb]lack|[Gg]reen) creatures and (white|blue|black|red|green) creatures you control\b/g, (_m, x, y) => `${x} or ${y} creatures you control`],
  [/\b(the number of \w+ counters on) her\. Then if she has (\w+ or more \w+ counters) on her, sacrifice her\./g, '$1 it. Then if it has $2 on it, sacrifice it.'],
  // Elspeth Resplendent.
  [/\bPut an? (\S+) counter and a counter from among ([^.]+?) on (it|target [^.]+?)\./g, 'Put a $1 counter on $3. Put your choice of a counter from among $2 on it.'],
  ...ONTO_REWORDED,
  ...FURTHER_REWORDED,
  ...LISTED_REWORDED,
  ...PLAYED_REWORDED,
  ...RARER_REWORDED,
  ...SELDOM_REWORDED,
  ...FEWER_REWORDED,
  ...SCARCE_REWORDED,
  ...PAYING_REWORDED,
  ...SPARSE_REWORDED,
  ...LESSER_REWORDED,
  // Squirming Emergence.
  [/\b([Rr])eturn to the battlefield (target [^.]+? card) in your graveyard( with [^.]+)?\./, '$1eturn $2$3 from your graveyard to the battlefield.'],
  // Viashino Heretic.
  [/\b(deals damage) to that artifact's controller (equal to) the artifact's mana value\b/, "$1 $2 that artifact's mana value to its controller"],
  // Jade Orb of Dragonkind.
  [/\b([Ii])t (enters with an additional \+1\/\+1 counter on it) and gains (\w+)\b/, '$1t $2. It gains $3'],
  // Academic Probation.
  [/(can't attack or block), (and its activated abilities can't be activated\.)/, '$1 $2'],
  // Dance of the Manse.
  [/ cards each with mana value /g, ' cards with mana value '],
  // Prishe's Wanderings.
  [/ When you search your library this way, /g, ' When you do, '],
  [/ This ability can't be copied and X can't be 0\./g, " This ability can't be copied. X can't be 0."],
  // Gonti, Black Cat, Klaw: "Mana of any type can be spent to cast spells this way."
  [/\b(remains? exiled)\. Mana of any type can be spent to cast (?:a spell|spells) this way\./g, '$1, and mana of any type can be spent to cast them.'],
  [/\bExile one face down and put the rest\b/g, 'Exile one of them face down. Put the rest'],
  [/, exile (one|two|three|four) of them face down, then put the rest\b/g, '. Exile $1 of them face down. Put the rest'],
  [/\bExile (one of them|one of those cards) face down and put the rest\b/g, 'Exile $1 face down. Put the rest'],
  // Oriss; Linessa.
  [/, and (creatures that player controls can't attack this turn)\./g, (_m, said) => `. ${cap(said!)}.`],
  [
    /\b(Target player) returns a creature they control to its owner's hand, then repeats this process for an artifact, an enchantment, and a land\./,
    (_m, who) => ['a creature', 'an artifact', 'an enchantment', 'a land'].map((what, i) => `${i ? 'That player' : who} returns ${what} they control to its owner's hand.`).join(' '),
  ],
  // Shower of Coals.
  [/^(~ deals \d+ damage to each of [^.]+)\. (~ deals \d+ damage to each of) those permanents and\/or players instead if ([^.]+)\./, '$1. If $3, $2 them instead.'],
  // Cleansing Meditation: "instead destroy all enchantments, then …" is that much more.
  [/^((Destroy all [^.]+)\. If [^,]+), instead (destroy all [^.,]+), then /, (all, first, once, again) => (once!.toLowerCase() === again!.toLowerCase() ? `${first}, ` : all!)],
  [/\b(cards exiled with ~, transform) it\b/g, '$1 ~'],
  [/\bcopy the spell countered this way\b/g, 'copy that spell'],
  [/, also (regenerate) /g, ', $1 '],
  [/\b(that) opponent('s?)?\b/g, '$1 player$2'],
  // Arvinox.
  [/\bremain exiled, you may look at them, you may cast ([^,.]+), and you may spend mana as though it were mana of any color to cast those spells\./g, 'remain exiled, you may look at and cast $1, and you may spend mana as though it were mana of any color to cast those spells.'],
];

export function reworded(text: string): string {
  return REWORDED.reduce((t, [re, to]) => (typeof to === 'string' ? t.replace(re, to) : t.replace(re, to as never)), text);
}

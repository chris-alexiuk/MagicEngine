import { parseEffectText, readingByHand, readingModifiers } from './grammar/effects.js';
import type { AbilityNode, AsEntersNode, CastOptionNode, ConditionNode, EffectNode, KeywordInstance, ModeChoice, ObjectFilter, Ref, SpellAbility, StaticAbility } from '@mtg/schema';
import { byHand, keywordSupported, shortName, stripReminder, SUBTYPES } from '@mtg/schema';
import { Binder, type GrammarEnv } from './grammar/binder.js';
import { parseFilter } from './grammar/nouns.js';
import { grantableStatic, putQuotesBack, setAsideQuotes } from './grammar/quoted.js';
import { BLOCKS } from './grammar/modes.js';
import { OTHER_WORDS } from './grammar/other-words.js';
import { parseCondition } from './grammar/conditions.js';
import { parseCount } from './grammar/amounts.js';
import { num } from './grammar/odd.js';
import { cards } from './grammar/whole.js';
import { envOf, parseCost } from './grammar/lines.js';
import { settleOther } from './grammar/other.js';
import { apartFromEarlier } from './grammar/other-targets.js';
import { capitalise, subtypeOf, TYPE_NOUNS } from './grammar/words.js';
import { KEYWORD_DEFINITIONS, RULES_KEYWORDS, type KeywordDefinition } from './keyword-definitions.js';
import { ACTION_DEFINITIONS } from './action-definitions.js';
import { KeywordRegistry } from './keywords.js';
import { PARAGRAPH } from './grammar/instead.js';
import { companionCondition } from './grammar/by-rank.js';
import { CORE_RULES } from './rules/index.js';

/**
 * Oracle text → AST, one paragraph (line) at a time.
 *
 * Each line goes through:
 *   1. reminder-text removal ("(…)")
 *   2. keyword-line detection (KeywordRegistry)
 *   3. grammar rules, tried in order until one returns a node
 * Anything left over is recorded as unparsed and resolved by players in game.
 *
 * Grammar rules see a normalised line where every self-reference
 * ("Kinnan", "Llanowar Elves", "this creature") is replaced with "~".
 */

/** Static abilities that work from whatever permanent has them (each is asked for among all those at work). */
const HELD = new Set(['continuous', 'player_rule', 'cost_modifier', 'prevent_damage', 'combat_limit', 'draw_replacement', 'replace_quantity', 'trigger_extra', 'attack_tax', 'enter_counters_others', 'cast_prohibition', 'graveyard_cast', 'top_permission', 'play_pass', 'unpreventable']);

export interface ParseContext {
  /** Full card name and face name; both are used to spot self-references. */
  cardName: string;
  faceName: string;
  typeLine: string;
  /** The face's mana cost: "{X}" in it means X is announced as the spell is cast (CR 107.3a). */
  manaCost?: string;
  /** There is an X in what turning it face up costs, which its abilities can speak of (CR 702.37f). */
  faceUpX?: boolean;
  /** It has power and toughness printed on it (a Spacecraft's are in one of its striations, CR 721.2b). */
  sized?: boolean;
  /** Filled in by the registry for grammar rules that need to recognise keywords. */
  keywords?: KeywordRegistry;
  /** Filled in by the registry: compiles another ability text (a token's, say). */
  parseAbilities?: (text: string, name: string, typeLine: string) => ParseResult;
  /** Quoted ability texts set aside from the line being parsed (QUOTED_n). */
  quotes?: string[];
  /**
   * The reminder text printed with the line being parsed, each with the text it follows. Reminder text has no rules
   * meaning (CR 207.2); it is read only for a word the rules don't define yet, while a set is being previewed.
   */
  reminder?: { text: string; after: string }[];
}

export interface GrammarRule {
  id: string;
  /** `line` is normalised (self-references → "~"); `original` is the reminder-free source line. */
  parse(line: string, original: string, ctx: ParseContext): AbilityNode | null;
}

export interface ParseResult {
  keywords: KeywordInstance[];
  abilities: AbilityNode[];
  unparsed: string[];
  /** Keyword lines with a keyword the engine doesn't apply yet (schema keywordSupported). */
  manualKeywords: string[];
  /** CR 604.3: Planar Nexus: "This land is every nonbasic land type." — subtypes it has in every zone. */
  extraSubtypes?: string[];
}

/** CR 310.12b: every Siege has it. */
const SIEGE: AbilityNode = {
  kind: 'triggered',
  text: 'When the last defense counter is removed from this permanent, exile it, then you may cast it transformed without paying its mana cost.',
  trigger: { type: 'last_counter_removed', counter: 'defense' },
  effects: [
    { type: 'move', what: { ref: 'self' }, to: 'exile' },
    { type: 'cast_free', what: { ref: 'moved_onto' }, transformed: true },
  ],
} as AbilityNode;

/** "Backup 1", "Backup 1, backup 1, backup 1" (each is an ability of its own). */
const BACKUP = /^Backup \d+(?:, backup \d+)*$/i;

/** "two creatures", "Island", "red instant and/or sorcery cards"; "a Dinosaur, a Merfolk, a Pirate, and a Vampire": one of each (CR 702.167a). */
function craftMaterials(words: string, b: Binder): ObjectFilter[] | null {
  if (/\bthat\b/.test(words)) return null;
  if (!words) return [{}];
  // The Enigma Jewel: "four or more nonlands with activated abilities".
  if (words === 'nonlands with activated abilities') return [{ notTypes: ['Land'], activatedAbility: true } as ObjectFilter];
  const each = words.split(/, (?:and )?(?:an? )?/);
  const read = each.map((w) => parseFilter(w.replace(/ cards$/, 's'), b)?.filter ?? cards(`${w.replace(/ and\/or /, ' or ').replace(/ cards$/, '')} card`, b));
  return read.every(Boolean) ? (read as ObjectFilter[]) : null;
}

export class ParserRegistry {
  readonly keywords: KeywordRegistry;
  private readonly rules: GrammarRule[] = [];

  constructor(opts: { keywords?: KeywordRegistry; rules?: GrammarRule[] } = {}) {
    this.keywords = opts.keywords ?? new KeywordRegistry();
    for (const rule of opts.rules ?? CORE_RULES) this.addRule(rule);
  }

  addRule(rule: GrammarRule): void {
    if (this.rules.some((r) => r.id === rule.id)) throw new Error(`duplicate grammar rule id: ${rule.id}`);
    this.rules.push(rule);
  }

  get ruleIds(): string[] {
    return this.rules.map((r) => r.id);
  }

  /** A sticker sheet (CR 123.3c, 123.7, 123.8): what each of its ability stickers and its powers and toughnesses costs, and what it gives. */
  private parseSheet(text: string, ctx: ParseContext): ParseResult {
    const result: ParseResult = { keywords: [], abilities: [], unparsed: [], manualKeywords: [] };
    for (const line of text.split('\n').filter(Boolean)) {
      const m = /^((?:\{TK\})+) — (.+)$/.exec(line);
      const size = m && /^(\d+)\/(\d+)$/.exec(m[2]!);
      // ("Add {2}" is two colorless mana.)
      const says = m && !size ? this.parse(m[2]!.replace(/\bAdd \{2\}/, 'Add {C}{C}'), { ...ctx, typeLine: 'Creature' }) : null;
      const gives = says && !says.unparsed.length && !says.manualKeywords.length ? [...says.keywords, ...says.abilities.map((a) => ({ id: 'ability', text: a.text, abilities: [a] }))] : [];
      if (!m || (!size && !gives.length)) result.unparsed.push(line);
      else {
        const cost = m[1]!.length / '{TK}'.length;
        const effect = { type: 'sticker', cost, ...(size ? { power: Number(size[1]), toughness: Number(size[2]) } : { text: stripReminder(m[2]!), keywords: gives }) };
        result.abilities.push({ kind: 'static', text: line, effect } as unknown as AbilityNode);
      }
    }
    return result;
  }

  parse(text: string, ctx: ParseContext): ParseResult {
    if (ctx.typeLine === 'Stickers') return this.parseSheet(text, ctx);
    const env: ParseContext = {
      ...ctx,
      ...(/^(?:Morph|Megamorph|Disguise) \{X\}/m.test(text) ? { faceUpX: true } : {}),
      keywords: this.keywords,
      parseAbilities: (t, name, typeLine) => this.parse(t, { cardName: name, faceName: name, typeLine }),
    };
    const result: ParseResult = { keywords: [], abilities: [], unparsed: [], manualKeywords: [] };
    if (/\bBattle — (?:\w+ )*Siege\b/.test(ctx.typeLine)) result.abilities.push(structuredClone(SIEGE));
    // CR 702.148a: cleave — the text with its square-bracketed words, and (cast for the cleave cost) without them.
    const cleaved = /^Cleave (?:\{[^}]+\})+/m.test(text) && /\[[^\]]+\]/.test(text) ? text.replace(/ ?\[[^\]]+\]/g, '') : undefined;
    if (cleaved !== undefined) text = text.replace(/\[([^\]]+)\]/g, '$1');
    // Torch the Tower: "… deals 2 damage to target creature …. / If a permanent dealt damage by Torch the Tower would die
    // this turn, exile it instead." — the spell's own damage, read with the sentences before it.
    const selfName = ctx.faceName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp(`\\n(If a (?:creature|permanent) dealt damage by ${selfName} would die this turn, exile it instead\\.)$`), ' $1');
    // Bolshack Dragon: words struck out aren't there. Map to Lorthos's Temple: a box to check is a bullet.
    if (text.includes('\u0336')) text = text.replace(/.\u0336/gu, '').replace(/ {2,}/g, ' ');
    text = text.replace(/^☐ /gm, '• ');
    // Mathise: "1-9 | …"; Druid of the Emerald Grove: "9 or less | …".
    text = text.replace(/^(\d+)-(\d+) \|/gm, '$1—$2 |').replace(/^(\d+) or less \|/gm, '0—$1 |');
    // Comet, Stellar Pup: "1 or 2 — [+2], then …".
    if (/^\d+(?: or \d+)? — .*\[[+−]\d\]/m.test(text)) {
      const counters = (sign: string, n: string) => `${sign === '+' ? 'put' : 'remove'} ${n === '1' ? 'a loyalty counter' : `${['', '', 'two', 'three', 'four'][Number(n)]} loyalty counters`} ${sign === '+' ? 'on' : 'from'} this planeswalker`;
      text = text
        .replace(/^(\d+)(?: or (\d+))? — (?=.*\[[+−]\d\])/gm, (_, a: string, b?: string) => `${a}${b ? `—${b}` : ''} | `)
        .replace(/ \| \[([+−])(\d)\]/g, (_, s: string, n: string) => ` | ${counters(s, n).replace(/^./, (c) => c.toUpperCase())}`)
        .replace(/\[([+−])(\d)\]/g, (_, s: string, n: string) => counters(s, n));
    }
    // CR 702.159b: a prize is part of the visit ability before it.
    text = text.replace(/^(Visit — .+ claim the prize!)\n(?=Prize — )/m, '$1 ');
    // Celebr-8000: a die's results in bullets, each with an ability.
    if (/For each other result, it gains the indicated ability until end of turn\./.test(text)) text = text.replace(/\n• /g, ' • ');
    // Wood Elemental.
    text = text.replace(/^(As .+ enters, sacrifice any number of .+\.)\n(?=.+ power and toughness are each equal to the number of \w+ sacrificed as it entered\.$)/m, '$1 ');
    // Fugitive Codebreaker: "Disguise {5}{R}. This cost is reduced by {1} for each …": the keyword, and a line of its own.
    text = text.replace(/^(Disguise (?:\{[^}]+\})+)\. (This cost is reduced by [^.\n]+\.)/m, '$2\n$1');
    // Laquatus's Champion: "that player" is whom its other line made lose life.
    text = text.replace(/^(When .+ enters, target player loses \d+ life\.)\n(?=When .+ leaves the battlefield, that player gains \d+ life\.)/m, '$1 ');
    // Beastie Beatdown: the creatures chosen first are those of its last line.
    if (/^Choose target creature you control and target creature an opponent controls\.\n/.test(text)) text = text.replace(/\n(?:Delirium — )?/g, ' ');
    // Wheel of Potential: "… you may pay any amount of {E}. / Each player may … equal to the amount of {E} paid this way."
    text = text.replace(/(\(three energy counters\), then you may pay any amount of \{E\}\.)\n(?=Each player may exile)/, '$1 ');
    // Symbiote Spider-Man: "It gains this card's other abilities": the one on the line before.
    text = text.replace(/^([^\n"]+)(\n.+: .+ )It gains this card's other abilities\./, (_, one: string, before: string) => `${one}${before}It gains "${one}"`);
    // Battle Angels of Tyr: "Flying, myriad" — a keyword line is read once each of its keywords is (myriad's ability is
    // attached below).
    const lineKeywords = new Map<string, KeywordInstance[]>();
    // CR 309.4: a dungeon's rooms, topmost first — "Room — Effect. (Leads to: A, B)", each a room ability (CR 309.4c).
    if (/^Dungeon\b/.test(ctx.typeLine)) {
      for (const raw of text.split('\n')) {
        const line = raw.trim();
        if (!line) continue;
        if (/^You can't enter this dungeon unless you /.test(line)) {
          result.abilities.push({ kind: 'static', text: line, effect: { type: 'dungeon_entry' } });
          continue;
        }
        const room = /^(.+?) — (.+?)(?: \(Leads to: ([^)]+)\))?$/.exec(line);
        const node = room ? this.parseBlock([`When you move your venture marker into this room, ${room[2]!.replace(/^\w/, (ch) => ch.toLowerCase())}`], env) : null;
        if (!room) {
          result.unparsed.push(line);
          continue;
        }
        const trigger = { type: 'room', room: room[1]!, leadsTo: room[3] ? room[3].split(/, (?:or )?| or /) : [] };
        if (node?.kind === 'triggered') {
          node.text = line;
          node.trigger = trigger;
          result.abilities.push(node);
        } else {
          // The room still exists (the marker can move through it); its ability is resolved by hand.
          result.abilities.push({ kind: 'triggered', text: line, trigger, effects: [], manual: true });
          result.unparsed.push(line);
        }
      }
      return result;
    }
    // Traxos: "Traxos enters tapped and doesn't untap during your untap step."; Sphere of the Suns: "This artifact enters
    // tapped and with three charge counters on it." — two static abilities in one sentence, read as two lines.
    const reminders = new Map<string, { text: string; after: string }[]>();
    for (const raw of text.split('\n')) {
      const said = [...raw.matchAll(/\(([^()]*)\)/g)].map((m) => ({ text: m[1]!.trim(), after: normaliseSelf(stripReminder(raw.slice(0, m.index)), env).replace(/[‘’]/g, "'") })).filter((r) => r.text);
      if (said.length && stripReminder(raw)) reminders.set(stripReminder(raw), said);
    }
    const lines = text
      .split('\n')
      .map(stripReminder)
      .flatMap((l) => {
        // Thunderfoot Baloth: "Lieutenant — As long as you control your commander, this creature gets +2/+2 and other
        // creatures you control get +2/+2 and have trample." — two static abilities under one condition.
        const names = [ctx.faceName, ctx.faceName.split(',')[0]!].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
        const pair = new RegExp(`^((?:[A-Z][\\w' ]+ — )?As long as [^,]+, )((?:this creature|${names}) gets? [+-]\\d+\\/[+-]\\d+) and ((?:other )?creatures you control (?:get|have) [^"]+)\\.$`).exec(l);
        if (pair) return [`${pair[1]}${pair[2]}.`, `${pair[1]}${pair[3]}.`];
        // Rakdos, Lord of Riots: "You can't cast Rakdos unless an opponent lost life this turn." — cast it only if that holds.
        const castUnless = new RegExp(`^You can't cast (?:~|this spell|${names}) unless (.+)\\.$`).exec(l);
        if (castUnless) return [`Cast this spell only if ${castUnless[1]}.`];
        // Nighthowler, Eidolon of Countless Battles (bestow): "This creature and enchanted creature each get +X/+X, where X is …"
        const andEnchanted = /^(?:This creature|~) and enchanted creature each get (.+)\.$/.exec(l);
        if (andEnchanted) {
          // Eidolon of Countless Battles: "+1/+1 for each creature you control and +1/+1 for each Aura you control" — the two
          // counts added.
          const each = andEnchanted[1]!.replace(/^(\+\d+\/\+\d+) for each (.+?) and \1 for each (.+)$/, '$1 for each $2 and each $3');
          return [`This creature gets ${each}.`, `Enchanted creature gets ${each}.`];
        }
        // Kavu Titan: "If this creature was kicked, it enters with three +1/+1 counters on it and with trample." — the counters
        // as it enters (CR 614.1c), and the keyword for as long as it's on the battlefield (CR 702.33d: it was kicked).
        const kickedWith = new RegExp(`^If (?:this creature|~|${names}) was (kicked(?: with its \\{[^}]+\\}(?:\\{[^}]+\\})* kicker)?), it enters with (.+? on it) and with ([a-z ]+)\\.$`).exec(l);
        if (kickedWith) return [`If this creature was ${kickedWith[1]}, it enters with ${kickedWith[2]}.`, `This creature has ${kickedWith[3]} as long as it was ${kickedWith[1]}.`];
        // Homicidal Seclusion: "As long as you control exactly one creature, that creature gets +3/+1 and has lifelink." — the one
        // creature you control.
        const lone = /^As long as you control exactly one creature, that creature gets ([+-]\d+\/[+-]\d+) and has (.+)\.$/.exec(l);
        if (lone) return [`As long as you control exactly one creature, creatures you control get ${lone[1]} and have ${lone[2]}.`];
        // Hobble: "Enchanted creature can't block if it's black." — for as long as it is.
        const ifIts = /^((?:Enchanted|Equipped) creature) (can't (?:attack|block)(?: or block)?) if it's ([^,.]+)\.$/.exec(l);
        if (ifIts) return [`${ifIts[1]} ${ifIts[2]} as long as it's ${ifIts[3]}.`];
        // Ruthless Disposal: "As an additional cost to cast this spell, discard a card and sacrifice a creature." — both costs
        // (CR 601.2f).
        const twoCosts = /^(As an additional cost to cast this spell, )((?:discard|sacrifice|pay|exile|tap|return|reveal) [^.]+?) and ((?:discard|sacrifice|pay|exile|tap|return|reveal) [^.]+)\.$/.exec(l);
        if (twoCosts) return [`${twoCosts[1]}${twoCosts[2]}.`, `${twoCosts[1]}${twoCosts[3]}.`];
        // Greener Pastures: "…, if that player controls more lands than each other player, the player creates …" — that player.
        if (/, if that player [^,]+, the player /.test(l)) return [l.replace(/(, if that player [^,]+, )the player /, '$1that player ')];
        // Esper Sojourners: "When you cycle this card and when this creature dies, you may tap or untap target permanent." — two
        // triggered abilities with the same effect.
        const cycleDies = /^When you cycle (this card|~) and when (this creature|~) dies, (.+)$/.exec(l);
        if (cycleDies) return [`When you cycle ${cycleDies[1]}, ${cycleDies[3]}`, `When ${cycleDies[2]} dies, ${cycleDies[3]}`];
        // Bloodstone Goblin, Hallar: "Whenever you cast a spell, if that spell was kicked, …" — a kicked spell (it stays kicked).
        if (/^Whenever you cast a spell, if that spell was kicked, /.test(l)) return [l.replace(/^Whenever you cast a spell, if that spell was kicked, /, 'Whenever you cast a kicked spell, ')];
        // The Shards: "{3}, {T} or {U}, {T}: Return target creature to its owner's hand." — either cost (two abilities).
        const eitherCost = /^((?:\{[^}]+\})+, \{T\}) or ((?:\{[^}]+\})+, \{T\}): (.+)$/.exec(l);
        if (eitherCost) return [`${eitherCost[1]}: ${eitherCost[3]}`, `${eitherCost[2]}: ${eitherCost[3]}`];
        // Tidal Barracuda: "Any player may cast spells as though they had flash."
        if (l === 'Any player may cast spells as though they had flash.') return ['Players may cast spells as though they had flash.'];
        // Vizier of the Menagerie: "You can spend mana of any type to cast creature spells." — as though any color.
        const anyType = /^You can spend mana of any type to cast (.+) spells\.$/.exec(l);
        if (anyType) return [`You may spend mana as though it were mana of any color to cast ${anyType[1]} spells.`];
        // Dion, Bahamut's Dominant: "During your turn, Dion and other Knights you control have flying."; Yuna: "Yuna and
        // enchantment creatures you control have …" — the card, and the others (once each).
        const selfAndOthers = new RegExp(`^((?:[A-Z][\\w' ]+ — )?(?:During your turn, )?)(?:~|this creature|${names}) and (?:other )?(.+? you control) have (.+)\\.$`).exec(l);
        if (selfAndOthers && !/\bget\b/.test(selfAndOthers[3]!)) {
          const lead = selfAndOthers[1]!;
          return [`${lead}${lead ? '~' : '~'} has ${selfAndOthers[3]}.`, `${lead}${lead ? 'other' : 'Other'} ${selfAndOthers[2]} have ${selfAndOthers[3]}.`];
        }
        // Mycosynth Golem: "Artifact creature spells you cast have affinity for artifacts." — CR 702.41a: each costs {1} less
        // for each artifact you control (Pearl-Ear: "affinity for Auras").
        const affinity = /^((?:[A-Z][a-z]+(?: and [a-z]+| [a-z]+)* )?[Ss]pells you cast) have affinity for (artifacts|Auras|Equipment|enchantments|creatures)\.$/.exec(l);
        if (affinity) return [`${affinity[1]} cost {1} less to cast for each ${affinity[2] === 'Equipment' ? 'Equipment' : affinity[2]!.replace(/s$/, '')} you control.`];
        // Tenza, Godo's Maul: "Equipped creature gets +1/+1. As long as it's legendary, it gets an additional +2/+2. As long as
        // it's red, it has trample." — each sentence about the equipped creature.
        const attachedThen = /^((?:Equipped|Enchanted) creature) (?:gets|has) [^.]+\.(?: As long as it's [^,.]+, it (?:gets|has) [^.]+\.)+$/.exec(l);
        if (attachedThen) {
          const subj = attachedThen[1]!.toLowerCase();
          const parts = l.split(/(?<=\.) (?=As long as it's )/);
          return [parts[0]!, ...parts.slice(1).map((x) => x.replace(/^As long as it's ([^,]+), it /, `As long as ${subj} is $1, it `))];
        }
        // Relic Axe: "Equipped creature gets +1/+1. If it's a Warrior, it gets +2/+1 instead." — the base bonus, and the rest of
        // it as long as it's a Warrior.
        const ifInstead = /^((?:Equipped|Enchanted) creature) gets \+(\d+)\/\+(\d+)\. If it's an? ([A-Z][a-z]+), it gets \+(\d+)\/\+(\d+) instead\.$/.exec(l);
        if (ifInstead) {
          const [p1, t1, p2, t2] = [ifInstead[2], ifInstead[3], ifInstead[5], ifInstead[6]].map(Number) as [number, number, number, number];
          if (p2 >= p1 && t2 >= t1) return [`${ifInstead[1]} gets +${p1}/+${t1}.`, `As long as ${ifInstead[1]!.toLowerCase()} is a ${ifInstead[4]}, it gets +${p2 - p1}/+${t2 - t1}.`];
        }
        // Scion of Draco: "Each creature you control has vigilance if it's white, hexproof if it's blue, …" — one static for each
        // color.
        const byColor = /^Each creature you control has (.+)\.$/.exec(l);
        const colorParts = byColor ? byColor[1]!.split(/, (?:and )?/).map((p) => /^([a-z ]+) if it's (white|blue|black|red|green)$/.exec(p)) : null;
        if (colorParts && colorParts.length > 1 && colorParts.every(Boolean)) return colorParts.map((m) => `${capitalise(m![2]!)} creatures you control have ${m![1]}.`);
        // Retro-Mutation: "Enchanted creature is a Turtle with base power and toughness 0/1. It can't attack and loses all
        // abilities." — two statics about the same creature.
        const isThenIt = /^(Enchanted creature) (is an? [A-Z][\w-]* with base power and toughness \d+\/\d+)\. It (can't attack(?: or block)?(?: and loses all abilities)?)\.$/.exec(l);
        if (isThenIt) return [`${isThenIt[1]} ${isThenIt[2]}.`, `${isThenIt[1]} ${isThenIt[3]}.`];
        // Fog on the Barrow-Downs: "Enchanted creature is a Spirit and can't attack or block." — two statics.
        const isAnd = /^(Enchanted creature) (is an? [A-Z][\w-]*) and (can't attack or block|can't block|can't attack)\.$/.exec(l);
        if (isAnd) return [`${isAnd[1]} ${isAnd[2]}.`, `${isAnd[1]} ${isAnd[3]}.`];
        // Gift of Fangs: "Enchanted creature gets +2/+2 as long as it's a Vampire. Otherwise, it gets -2/-2."
        // Bonds of Faith: "… as long as it's a Human. Otherwise, it can't attack or block."
        // Tahngarth's Rage: "Enchanted creature gets +3/+0 as long as it's attacking. Otherwise, it gets -2/-1."
        // Nyx Infusion: "… as long as it's an enchantment. Otherwise, it gets -2/-2."; Serra's Boon: "… as long as it's white."
        const typeOtherwise = /^(Equipped creature|Enchanted creature) gets ([+-]\d+\/[+-]\d+) as long as it's (an? [A-Z][\w-]*|an? (?:artifact|enchantment|land)|attacking|white|blue|black|red|green)\. Otherwise, it (gets [+-]\d+\/[+-]\d+|can't attack or block|can't block)\.$/.exec(l);
        if (typeOtherwise) return [`${typeOtherwise[1]} gets ${typeOtherwise[2]} as long as it's ${typeOtherwise[3]}.`, `${typeOtherwise[1]} ${typeOtherwise[4]} as long as it isn't ${typeOtherwise[3]}.`];
        // Precipitous Drop, Mind Carver: "Equipped creature gets +1/+0. It gets +3/+1 instead as long as an opponent has eight or more cards in their graveyard."
        const insteadWhile = /^((?:Equipped|Enchanted) creature) gets ([+-]\d+\/[+-]\d+)\. It gets ([+-]\d+\/[+-]\d+) instead as long as (.+)\.$/.exec(l);
        if (insteadWhile) {
          const when = insteadWhile[4]!.replace(/^its /, "that creature's ");
          return [`As long as ${when}, ${insteadWhile[1]!.toLowerCase()} gets ${insteadWhile[3]}.`, `As long as it isn't so that ${when}, ${insteadWhile[1]!.toLowerCase()} gets ${insteadWhile[2]}.`];
        }
        // Hunter's Blowgun: "Equipped creature has deathtouch during your turn. Otherwise, it has reach."
        const turnOtherwise = /^(Equipped creature|Enchanted creature|~) has (.+?) during your turn\. Otherwise, it has (.+)\.$/.exec(l);
        if (turnOtherwise) return [`During your turn, ${turnOtherwise[1]} has ${turnOtherwise[2]}.`, `During turns other than yours, ${turnOtherwise[1]} has ${turnOtherwise[3]}.`];
        // Assassin's Ink: "This spell costs {1} less to cast if you control an artifact and {1} less to cast if you control an
        // enchantment."; Geistlight Snare: "… if you control a Spirit. It also costs {1} less to cast if you control an
        // enchantment." — two reductions, each with its own condition.
        const twoIfs = /^This spell costs (\{\d+\}) less to cast if (.+?)(?: and|\. It also costs) (\{\d+\}) less to cast if (.+)\.$/.exec(l);
        if (twoIfs) return [`This spell costs ${twoIfs[1]} less to cast if ${twoIfs[2]}.`, `This spell costs ${twoIfs[3]} less to cast if ${twoIfs[4]}.`];
        // Thryx, the Sudden Storm: "Spells you cast with mana value 5 or greater cost {1} less to cast and can't be countered."
        const costAndUncounterable = /^(.*\b[Ss]pells you cast\b.*?) cost (\{\d+\}) less to cast and can't be countered\.$/.exec(l);
        if (costAndUncounterable) return [`${costAndUncounterable[1]} cost ${costAndUncounterable[2]} less to cast.`, `${costAndUncounterable[1]} can't be countered.`];
        // "gets +1/+1 for each creature you control and +1/+1 for each Aura you control" — the two counts added.
        const twoEach = /^(.+? gets? )(\+\d+\/\+\d+) for each (.+?) and (\+\d+\/\+\d+) for each (.+?)\.$/.exec(l);
        if (twoEach && twoEach[2] === twoEach[4]) return [`${twoEach[1]}${twoEach[2]} for each ${twoEach[3]} and each ${twoEach[5]}.`];
        // Khalni Heart Expedition: "Remove three quest counters from this enchantment and sacrifice it: …" — both costs.
        const removeAndSac = /^(Remove (?:a|an|\w+) \S+ counters? from (?:this \w+|~)) and sacrifice it: (.+)$/.exec(l);
        if (removeAndSac) return [`${removeAndSac[1]}, Sacrifice ~: ${removeAndSac[2]}`];
        // Jace Reawakened: "You can't cast Jace Reawakened during your first, second, or third turns of the game."
        if (new RegExp(`^You can't cast (?:~|this spell|${names}) during your first, second, or third turns of the game\\.$`).test(l)) return ["Cast this spell only if it isn't your first, second, or third turn of the game."];
        // Aettir and Priwen: "… has base power and toughness X/X, where X is your life total." — each equal to that.
        const baseX = /^(.+ ha(?:s|ve) base power and toughness) X\/X, where X is (.+)\.$/.exec(l);
        if (baseX) return [`${baseX[1]} each equal to ${baseX[2]}.`];
        // Multiversal Passage: "As this land enters, choose a basic land type. Then you may pay 2 life. If you don't, it enters
        // tapped." — two replacement effects as it enters, in that order (CR 614.12).
        const thenPay = /^(As (?:this land|~) enters), (choose a basic land type)\. Then (you may pay \d+ life\. If you don't, it enters tapped\.)$/.exec(l);
        if (thenPay) return [`${thenPay[1]}, ${thenPay[2]}.`, `${thenPay[1]}, ${thenPay[3]}`];
        // "This land is the chosen type." — a land with no land types of its own just has that one (CR 305.7 has nothing to replace).
        if (/^(?:This land|~) is the chosen type\.$/.test(l) && /^Land$/.test(ctx.typeLine.trim())) return [l.replace(/\.$/, ' in addition to its other types.')];
        const both = /^(.+?) enters tapped and (doesn't untap during your untap step|with .+ counters? on it)\.$/.exec(l);
        if (!both) return [l];
        return [`${both[1]} enters tapped.`, both[2]!.startsWith('with') ? `${both[1]} enters ${both[2]}.` : `${both[1]} ${both[2]}.`];
      });
    // Cabal Ritual: "Add {B}{B}{B}." then "Threshold — Add {B}{B}{B}{B}{B} instead if …" — on an instant or sorcery
    // the second line replaces the first (CR 608.2c), so they're read as one.
    if (/\b(?:Instant|Sorcery)\b/.test(ctx.typeLine)) {
      for (let i = 1; i < lines.length; i++) {
        const next = stripAbilityWord(lines[i]!);
        // Stubborn Denial: "Ferocious — If you control a creature with power 4 or greater, counter that spell instead.";
        // Temur Battle Rage: "Ferocious — That creature also gains trample …" — about what the line before did.
        const wordless = next !== lines[i];
        // Dispatch: "Metalcraft — If you control three or more artifacts, exile that creature." — the target of the line before.
        const refersBack = /\b(?:that|those) (?:creature|creatures|spell|permanent|player|card|lands?)\b|\bthe same (?:target|creature)\b|\bcountered this way\b|\bthe creature you control\b/i.test(next);
        // Demonic Counsel: "Delirium — If there are four or more card types …, instead search your library for any card, …".
        const joins =
          /^[A-Z][^.]* instead if [^.]+\.$/.test(next) ||
          // Talent of the Telepath.
          /^If [^.]+ from among the revealed cards instead of one\.$/.test(next) ||
          // Savage Punch.
          /^(?:Ferocious — )?The creature you control gets [^.]+ before it fights if [^.]+\.$/.test(next) ||
          /^If (?![^,]* would )[^.]+, [^.]+ instead\.$/.test(next) ||
          /^If (?![^,]* would )[^,]+, instead [^.]+\.$/.test(next) ||
          (wordless && refersBack && /^(?:If|That|Those)\b[^.]*\.(?: You may choose new targets for the copy\.)?$/.test(next));
        const plain = (l: string | undefined) => Boolean(l) && /\.$/.test(l!) && !/^[•+]/.test(l!) && !/^(?:As an additional cost|This spell|Cast this spell|~ can't be countered)/.test(l!);
        if (joins && plain(lines[i - 1])) {
          // Code of Constraint: "Target creature gets -4/-0 …. / Draw a card. / Addendum — If …, tap that creature …" — back
          // to the line that has the target.
          let j = i - 1;
          if (refersBack && !/\btarget\b/i.test(lines[j]!)) {
            let k = j - 1;
            while (k >= 0 && plain(lines[k]) && !/\btarget\b/i.test(lines[k]!)) k--;
            if (k >= 0 && plain(lines[k])) j = k;
          }
          lines.splice(j, i - j + 1, [...lines.slice(j, i), next].join(' '));
          i = j;
        } else if (plain(lines[i - 1]) && (/^If (?![^,]* would )[^,]+, (?:you may )?instead [^.]+\.(?: .+)?$/.test(next) || /^(?:If (?![^,]* would )[^,]+, )?(?:you may )?(?:put|search)\b[^.]+ instead of [^.]+\.$/i.test(next))) {
          // Kirtar's Wrath: "Destroy all creatures. … / Threshold — If …, instead destroy all creatures, then …. Creatures destroyed this way …"
          lines.splice(i - 1, 2, `${lines[i - 1]} ${PARAGRAPH} ${next}`);
          i--;
        }
      }
    }
    // Abilities below a class level bar (CR 716.2a) or a level symbol (CR 711.2a) exist only at that level.
    let gate: ConditionNode | undefined;
    let wordOptions: string[] | undefined;
    const isClass = /\bClass\b/.test(ctx.typeLine);
    // Whatever reads the line below a bar, its abilities are that level's (Rogue Class, Barbarian Class).
    let below = 0;
    const gates = new Map<string, ConditionNode>();
    const gated = () => {
      for (const a of result.abilities.slice(below)) if (gate && !a.gate && !(a.kind === 'activated' && a.effects[0]?.type === 'class_level')) a.gate = gate;
      below = result.abilities.length;
      for (const line of [...result.unparsed, ...result.manualKeywords]) if (gate && !gates.has(line)) gates.set(line, gate);
    };
    for (let i = 0; i < lines.length; i++) {
      gated();
      let line = lines[i]!;
      if (line === '') continue; // pure reminder text, e.g. a basic land's "({T}: Add {G}.)"
      env.reminder = reminders.get(line);

      // CR 716.2a: "[Cost]: Level N" — "This Class's level becomes N. Activate only if this Class is level N-1
      // and only as a sorcery." What follows is the level N ability.
      const level = isClass ? /^((?:\{[^}]+\})+): Level (\d+)$/.exec(line) : null;
      if (level) {
        const n = Number(level[2]);
        result.abilities.push({
          kind: 'activated',
          text: line,
          cost: { mana: level[1]! },
          effects: [{ type: 'class_level', level: n }],
          timing: 'sorcery',
          activateIf: { type: 'class_level', exactly: n - 1 },
        });
        gate = { type: 'class_level', min: n };
        continue;
      }
      // CR 711.2a/b: "LEVEL 1-3" / "LEVEL 4+", then that striation's P/T and abilities.
      const striation = /^LEVEL (\d+)(?:-(\d+)|\+)$/.exec(line);
      if (striation) {
        gate = { type: 'counters', of: { ref: 'self' }, counter: 'level', min: Number(striation[1]), ...(striation[2] ? { max: Number(striation[2]) } : {}) };
        continue;
      }
      const pt = gate?.counter === 'level' ? /^(\d+)\/(\d+)$/.exec(line) : null;
      if (pt) {
        result.abilities.push({
          kind: 'static',
          text: line,
          gate,
          effect: { type: 'continuous', affected: { ref: 'self' }, setPower: Number(pt[1]), setToughness: Number(pt[2]), setLayer: '7b' },
        });
        continue;
      }

      // Torgaar, Famine Incarnate: "As an additional cost to cast this spell, you may sacrifice any number of creatures. This
      // spell costs {2} less to cast for each creature sacrificed this way."; Plumb the Forbidden: "… you may sacrifice one or
      // more creatures. When you do, copy this spell for each creature sacrificed this way." — as many as you choose.
      const sacAny = /^As an additional cost to cast (?:this spell|~), you may sacrifice (?:any number of|one or more) (.+?)\. (?:(?:This spell|~) costs \{(\d+)\} less to cast for each (?:[a-z]+) sacrificed this way|When you do, (copy (?:this spell|~) for each [a-z]+ sacrificed this way))\.$/.exec(line);
      if (sacAny) {
        const base = this.parseBlock([`As an additional cost to cast this spell, sacrifice X ${sacAny[1]}.`], env, line);
        const cost = base?.kind === 'static' && base.effect.type === 'additional_cost' ? (base.effect as unknown as { cost: { type: string; amount?: unknown } }).cost : null;
        if (cost?.type === 'sacrifice' && cost.amount === 'X') {
          cost.amount = 'any';
          result.abilities.push(base!);
          if (sacAny[2]) {
            result.abilities.push({ kind: 'static', text: line, effect: { type: 'cost_modifier', self: true, change: 'less', amount: Number(sacAny[2]), perPaid: 'sacrifice' } } as AbilityNode);
          } else {
            result.abilities.push({
              kind: 'triggered',
              text: line,
              trigger: { type: 'cast', who: 'you', self: true },
              condition: { type: 'amount', amount: { kind: 'sacrificed_to_cast', of: { ref: 'self' } }, op: 'ge', n: 1 },
              effects: [{ type: 'copy_spell', what: { ref: 'self' }, amount: { kind: 'sacrificed_to_cast', of: { ref: 'self' } } }],
              zone: 'stack',
            } as AbilityNode);
          }
          continue;
        }
      }
      // Devouring Greed: "As an additional cost to cast this spell, you may sacrifice any number of Spirits." — on its own line, for
      // "… for each Spirit sacrificed this way" below.
      const sacAlone = /^As an additional cost to cast (?:this spell|~), you may sacrifice any number of (.+?)\.$/.exec(line);
      if (sacAlone) {
        const base = this.parseBlock([`As an additional cost to cast this spell, sacrifice X ${sacAlone[1]}.`], env, line);
        const cost = base?.kind === 'static' && base.effect.type === 'additional_cost' ? (base.effect as unknown as { cost: { type: string; amount?: unknown } }).cost : null;
        if (cost?.type === 'sacrifice' && cost.amount === 'X') {
          cost.amount = 'any';
          base!.text = line;
          result.abilities.push(base!);
          continue;
        }
      }
      // March of Swirling Mist: "As an additional cost to cast this spell, you may exile any number of blue cards from your hand.
      // This spell costs {2} less to cast for each card exiled this way." — as many as you choose (CR 601.2b, 601.2f).
      const exileAny = /^As an additional cost to cast (?:this spell|~), you may exile any number of (.+?) cards from your (hand|graveyard)\. (?:This spell|~) costs \{(\d+)\} less to cast for each card exiled this way\.$/.exec(line);
      if (exileAny) {
        const one = /^[aeiou]/i.test(exileAny[1]!) ? 'an' : 'a';
        const base = this.parseBlock([`As an additional cost to cast this spell, exile ${one} ${exileAny[1]} card from your ${exileAny[2]}.`], env, line);
        const cost = base?.kind === 'static' && base.effect.type === 'additional_cost' ? (base.effect as unknown as { cost: { type: string; amount?: unknown; from?: string } }).cost : null;
        if (cost?.type === 'exile_cards' && (cost.from ?? 'graveyard') === exileAny[2] && cost.amount === 1) {
          cost.amount = 'any';
          result.abilities.push(base!, { kind: 'static', text: line, effect: { type: 'cost_modifier', self: true, change: 'less', amount: Number(exileAny[3]), perPaid: 'exile_cards' } } as AbilityNode);
        } else result.unparsed.push(line);
        continue;
      }
      // Necromancy: "You may cast this spell as though it had flash. If you cast it any time a sorcery couldn't have been cast,
      // the controller of the permanent it becomes sacrifices it at the beginning of the next cleanup step." — flash, and (as
      // the permanent it became) a delayed trigger for the next cleanup step (CR 514.3a).
      if (/^You may cast (?:this spell|~) as though it had flash\. If you cast it any time a sorcery couldn't have been cast, the controller of the permanent it becomes sacrifices it at the beginning of the next cleanup step\.$/.test(line)) {
        result.keywords.push({ id: 'flash' } as KeywordInstance);
        result.abilities.push({
          kind: 'triggered',
          text: line,
          trigger: { type: 'enters', subject: { ref: 'self' } },
          condition: { type: 'cast_off_sorcery_timing' },
          effects: [{ type: 'delayed', step: 'cleanup', effects: [{ type: 'sacrifice', what: { ref: 'self' } }] }],
        } as AbilityNode);
        continue;
      }
      // Necromancy: "When this enchantment enters, if it's on the battlefield, it becomes an Aura with "enchant creature put onto
      // the battlefield with Necromancy." Put target creature card from a graveyard onto the battlefield under your control and
      // attach this enchantment to it. When this enchantment leaves the battlefield, that creature's controller sacrifices it."
      const becomesAura = /^When (?:this enchantment|~) enters, if it's on the battlefield, it becomes an Aura with "enchant creature put onto the battlefield with (?:~|this enchantment|[^"]+)\.?" Put target creature card from a graveyard onto the battlefield under your control and attach (?:this enchantment|~) to it\. When (?:this enchantment|~) leaves the battlefield, that creature's controller sacrifices it\.$/.exec(line);
      if (becomesAura) {
        result.abilities.push(
          {
            kind: 'triggered',
            text: line,
            trigger: { type: 'enters', subject: { ref: 'self' } },
            targets: [{ what: 'object', filter: { zone: 'graveyard', types: ['Creature'] }, text: 'target creature card from a graveyard' }],
            effects: [{ type: 'reanimate_attach', what: { ref: 'target', index: 0 }, becomeAura: true }],
          } as AbilityNode,
          {
            kind: 'triggered',
            text: "When this enchantment leaves the battlefield, that creature's controller sacrifices it.",
            trigger: { type: 'leaves', subject: { ref: 'self' } },
            effects: [{ type: 'sacrifice_linked' }],
          } as AbilityNode,
        );
        continue;
      }
      // Animate Dead: "… attach this Aura to it. When this Aura leaves the battlefield, that creature's controller sacrifices
      // it." — two triggered abilities in one paragraph, the second linked to the first (CR 607.2): it sacrifices the
      // creature the first put onto the battlefield.
      const linked = /^(When .+ attach this Aura to it\.) When this Aura leaves the battlefield, that creature's controller sacrifices it\.$/.exec(line);
      if (linked) {
        const first = this.parseBlock([linked[1]!], env);
        if (first?.kind === 'triggered' && first.effects.some((e) => e.type === 'reanimate_attach')) {
          result.abilities.push(first, {
            kind: 'triggered',
            text: "When this Aura leaves the battlefield, that creature's controller sacrifices it.",
            trigger: { type: 'leaves', subject: { ref: 'self' } },
            effects: [{ type: 'sacrifice_linked' }],
          } as AbilityNode);
        } else result.unparsed.push(line);
        continue;
      }
      // Maelstrom Nexus: "The first spell you cast each turn has cascade."; Wild-Magic Sorcerer: "The first spell you cast from
      // exile each turn has cascade."; Thrumming Stone-like grants: "Spells you cast have cascade." — layer 6 on spells (CR
      // 613.1f), so the cast trigger is there as it's cast (CR 702.85a).
      // Imoti, Celebrant of Bounty: "Spells you cast with mana value 6 or greater have cascade."
      // Wildsear, Scouring Maw: "Enchantment spells you cast from your hand have cascade."
      // Zhulodok, Void Gorger: "Colorless spells you cast from your hand with mana value 7 or greater have "Cascade, cascade."" —
      // two instances (each triggers, CR 702.85c).
      const twice = / have "Cascade, cascade\."$/.test(line);
      const grantLine = twice ? line.replace(/ have "Cascade, cascade\."$/, ' have cascade.') : line;
      const fromHand = / from your hand (?:with mana value \d+ or greater )?have (?:cascade|storm)\.$/.test(grantLine) ? grantLine.replace(/ from your hand (?=(?:with mana value \d+ or greater )?have )/, ' ') : grantLine;
      // The First Sliver: "Sliver spells you cast have cascade." — a card type or a subtype.
      const kind = /^([A-Z][a-z]+) spells you cast (?:have|with)/.exec(fromHand)?.[1];
      const kindFilter = kind ? parseFilter(`${['Enchantment', 'Artifact', 'Creature', 'Instant', 'Sorcery', 'Planeswalker', 'Colorless'].includes(kind) ? kind.toLowerCase() : kind} spells`, new Binder(env as GrammarEnv)) : null;
      // Thrumming Stone: "Spells you cast have ripple 4."
      const spellGrant = /^(?:The first spell you cast( from exile)? each turn has|((?:Instant and sorcery )?)Spells you cast(?: with mana value (\d+) or greater)? have) (cascade|storm|ripple \d+)\.$/i.exec(kind ? fromHand.replace(/^\w+ spells/, 'Spells') : fromHand);
      if (spellGrant) {
        const kws = this.keywordsOf(spellGrant[4]!, env);
        if (kws?.length === 1 && keywordSupported(kws[0]!) && (!kind || kindFilter)) {
          if (twice) kws.push(structuredClone(kws[0]!));
          const filter: ObjectFilter = { controller: 'you', zone: 'stack', ...(spellGrant[2] ? { types: ['Instant', 'Sorcery'] } : {}), ...(kindFilter ? (({ zone: _z, ...f }) => f)(kindFilter.filter) : {}), ...(fromHand !== grantLine ? { castFromZone: 'hand' as const } : {}), ...(spellGrant[3] ? { manaValue: { op: 'ge', n: Number(spellGrant[3]) } } : {}), ...(/^The first/i.test(line) ? { firstCastThisTurn: spellGrant[1] ? { fromZone: 'exile' as const } : {} } : {}) };
          result.abilities.push({ kind: 'static', text: line, effect: { type: 'continuous', affected: { ref: 'all', filter }, keywords: kws } } as AbilityNode);
        } else result.unparsed.push(line);
        continue;
      }
      // Sephiroth, One-Winged Angel: "Super Nova — As this creature transforms into Sephiroth, One-Winged Angel, you get an
      // emblem with "…"" — done as it transforms (not a trigger, CR 701.27).
      const asTransforms = /^(?:[A-Z][\w' ]+ — )?As (?:this creature|this permanent|~) transforms into ([^,]+(?:, [^,]+)?), (you get an emblem with .+)$/.exec(line);
      if (asTransforms && (asTransforms[1] === '~' || asTransforms[1] === ctx.faceName || asTransforms[1] === ctx.faceName.split(',')[0])) {
        const node = this.parseBlock([`When this creature transforms into ~, ${asTransforms[2]}`], env, line);
        if (node?.kind === 'triggered' && node.effects.length && node.effects.every((e) => e.type === 'emblem') && !node.targets?.length) {
          result.abilities.push({ kind: 'static', text: line, effect: { type: 'as_transforms', effects: node.effects } } as AbilityNode);
        } else result.unparsed.push(line);
        continue;
      }
      // Ulamog, the Defiler: "Ulamog has annihilator X, where X is the number of +1/+1 counters on it." — CR 702.86a's
      // trigger, with that many permanents.
      const annihilatorX = /^(.+?) has annihilator X, where X is the number of (\S+) counters on it\.$/.exec(line);
      const selfName = (n: string) => n === '~' || n === 'This creature' || n === ctx.faceName || n === ctx.faceName.split(',')[0];
      // CR 604.3: Mistform Ultimus: "~ is every creature type (even if this card isn't on the battlefield)." — the same
      // characteristic-defining ability as changeling (CR 702.73a), in every zone.
      const everyType = /^(.+?) is every creature type\.$/.exec(line);
      if (everyType && selfName(everyType[1]!)) {
        result.keywords.push({ id: 'changeling' });
        continue;
      }
      // CR 604.3, 205.3i: Planar Nexus: "This land is every nonbasic land type." — a characteristic-defining ability (it has
      // those subtypes in every zone).
      if (/^(?:This land|~) is every nonbasic land type\.$/.test(line) && /\bLand\b/.test(ctx.typeLine)) {
        result.extraSubtypes = SUBTYPES.land.filter((t) => !['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(t));
        continue;
      }
      // Firebending Student: "Firebending X, where X is this creature's power."; Zuko: "… the number of experience counters you have." (CR 702.189a, with
      // X counted as it attacks); Fumiko: "~ has bushido X, where X is the number of attacking creatures."; Kodama: soulshift X.
      const keywordX = /^(?:(.+?) has )?(firebending|bushido|soulshift) X, where X is (.+)\.$/i.exec(line);
      if (keywordX && (!keywordX[1] || selfName(keywordX[1]))) {
        const b = new Binder(env as GrammarEnv);
        b.it = { ref: 'self' };
        const n = parseCount(normaliseSelf(keywordX[3]!, env).replace(/^this creature's /, "~'s "), b);
        const id = keywordX[2]!.toLowerCase();
        const SOME = 987;
        const put = (x: unknown): unknown => (x === SOME ? n : Array.isArray(x) ? x.map(put) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === 'text' ? line : put(v)])) : x);
        const kw = n && id !== 'firebending' ? this.keywordsOf(`${id[0]!.toUpperCase()}${id.slice(1)} ${SOME}`, env)?.[0] : null;
        if (n && id === 'firebending') {
          result.keywords.push({
            id: 'firebending',
            abilities: [{ kind: 'triggered', text: line, trigger: { type: 'attacks', subject: { ref: 'self' } }, effects: [{ type: 'add_mana', options: [['R']], times: n, keep: 'end_of_combat', bend: 'fire' }] }],
          } as KeywordInstance);
        } else if (kw?.abilities?.length) {
          result.keywords.push({ id: kw.id, abilities: put(kw.abilities) } as KeywordInstance);
        } else result.unparsed.push(line);
        continue;
      }
      // CR 702.82c: "Devour land 3", "Devour artifact 1", "Devour Food 3" — any number of those; Thromok: "Devour X, where X is the number of creatures
      // devoured this way".
      const devour = /^Devour (?:(land|artifact|[A-Z]\w+) (\d+)|X, where X is the number of creatures devoured this way)$/.exec(line);
      if (devour) {
        const of = devour[1];
        const filter = !of ? null : /^[A-Z]/.test(of) ? { subtypes: [of] } : { types: [of[0]!.toUpperCase() + of.slice(1)] };
        result.keywords.push({
          id: 'devour',
          ...(devour[2] ? { n: Number(devour[2]) } : {}),
          abilities: [{ kind: 'static', text: line, effect: { type: 'as_enters', choice: 'devour', amount: devour[2] ? Number(devour[2]) : { kind: 'devoured' }, ...(filter ? { filter } : {}) } }],
        } as KeywordInstance);
        continue;
      }
      // Avenger of the Fallen: "Mobilize X, where X is the number of creature cards in your graveyard." (counted as it attacks)
      const ownMobilizeX = /^Mobilize X, where X is (.+)\.$/.exec(line);
      if (ownMobilizeX) {
        const kw = this.keywordsOf('Mobilize 1', env);
        const abilities = kw?.length === 1 ? kw[0]!.abilities : null;
        const n = parseCount(ownMobilizeX[1]!, new Binder(env as GrammarEnv));
        const make = abilities?.[0]?.kind === 'triggered' ? (abilities[0] as { effects: EffectNode[] }).effects.find((e) => e.type === 'create_token') : undefined;
        if (kw?.length === 1 && make && n) {
          make.amount = n;
          delete kw[0]!.n;
          result.keywords.push(kw[0]!);
        } else result.unparsed.push(line);
        continue;
      }
      // Infantry Shield: "Equipped creature has menace and mobilize X, where X is its power." — the creature's power as it attacks.
      const mobilizeX = /^((?:Equipped|Enchanted) creature has (?:[a-z ]+ and )?)mobilize X, where X is its power\.$/.exec(line);
      if (mobilizeX) {
        const node = this.parseBlock([`${mobilizeX[1]}mobilize 1.`], env, line);
        const kw = node?.kind === 'static' && node.effect.type === 'continuous' ? ((node.effect as { keywords?: KeywordInstance[] }).keywords ?? []).find((k) => k.id === 'mobilize') : undefined;
        const make = kw?.abilities?.[0]?.kind === 'triggered' ? (kw.abilities[0] as { effects: EffectNode[] }).effects.find((e) => e.type === 'create_token') : undefined;
        if (node && kw && make) {
          make.amount = { kind: 'stat', stat: 'power', of: { ref: 'self' } };
          delete kw.n;
          result.abilities.push(node);
        } else result.unparsed.push(line);
        continue;
      }
      if (annihilatorX && selfName(annihilatorX[1]!)) {
        const node = this.parseBlock(['Whenever ~ attacks, defending player sacrifices two permanents of their choice.'], env, line);
        const sac = node?.kind === 'triggered' && node.effects.length === 1 && node.effects[0]!.type === 'sacrifice_choice' ? node.effects[0]! : null;
        if (node && sac) {
          sac.amount = { kind: 'counters', of: { ref: 'self' }, counter: annihilatorX[2]! };
          result.abilities.push(node);
        } else result.unparsed.push(line);
        continue;
      }
      // The Sieges, Mirrodin Besieged: "As this enchantment enters, choose Khans or Dragons." then "• Khans — [ability]" and
      // "• Dragons — [ability]" — each ability is the permanent's only while that word is the one chosen (CR 614.12).
      const words = /^As (?:this (?:enchantment|permanent|creature|artifact)|~) enters, choose ([A-Z][A-Za-z]+) or ([A-Z][A-Za-z]+)\.$/.exec(line);
      if (words && lines.slice(i + 1).some((l) => l.startsWith(`• ${words[1]} — `) || l.startsWith(`• ${words[2]} — `))) {
        wordOptions = [words[1]!, words[2]!];
        result.abilities.push({ kind: 'static', text: line, effect: { type: 'as_enters', choice: 'word', options: wordOptions } } as AbilityNode);
        continue;
      }
      const wordBullet = wordOptions ? /^• ([A-Z][A-Za-z]+) — (.+)$/.exec(line) : null;
      if (wordBullet && wordOptions!.includes(wordBullet[1]!)) {
        const wordGate: ConditionNode = { type: 'chosen_word', word: wordBullet[1]! };
        const inner = this.keywordsOf(wordBullet[2]!, env);
        if (inner) {
          if (!inner.every(keywordSupported)) result.manualKeywords.push(line);
          else result.abilities.push({ kind: 'static', text: line, gate: wordGate, effect: { type: 'continuous', affected: { ref: 'self' }, keywords: inner } });
          continue;
        }
        const node = this.parseBlock([wordBullet[2]!], env, line);
        if (node) {
          node.gate = wordGate;
          result.abilities.push(node);
        } else result.unparsed.push(line);
        continue;
      }
      // CR 719.3c: "To solve — [condition]" means "At the beginning of your end step, if this Case is not solved and
      // [condition], it becomes solved."
      const toSolve = /^To solve — (.+?)\.?$/.exec(line);
      if (toSolve) {
        const cond = parseCondition(toSolve[1]!.replace(/^\w/, (c) => c.toLowerCase()), new Binder(env as GrammarEnv));
        if (cond) result.abilities.push({ kind: 'triggered', text: line, trigger: { type: 'phase', step: 'end', whose: 'you' }, condition: { type: 'and', all: [{ type: 'solved', not: true }, cond] }, effects: [{ type: 'solve' }] } as AbilityNode);
        else result.unparsed.push(line);
        continue;
      }
      // CR 702.169a: "Solved — [ability]" means "As long as this Case is solved, [ability]."
      const solvedLine = /^Solved — (.+)$/.exec(line);
      if (solvedLine) {
        const node = this.parseBlock([solvedLine[1]!], env, line);
        if (node) {
          node.gate = { type: 'solved' };
          result.abilities.push(node);
        } else result.unparsed.push(line);
        continue;
      }
      // CR 702.178a: "Max speed — [Ability]" means "As long as your speed is 4, this object has '[Ability].'"
      // CR 721.2a: "{N+} | [abilities]" means "As long as this permanent has N or more charge counters on it, it has [abilities]."
      // CR 702.186b: "∞ — [Ability]" means "As long as this permanent is harnessed, it has [ability]."
      const maxSpeed = /^Max speed — (.+)$/.exec(line) ?? /^∞ — (.+)$/.exec(line);
      const stationSymbol = /^(\d+)\+ \| (.+)$/.exec(line);
      if (maxSpeed || stationSymbol) {
        const speedGate: ConditionNode = maxSpeed ? (line.startsWith('∞') ? { type: 'harnessed' } : { type: 'max_speed' }) : { type: 'counters', of: { ref: 'self' }, counter: 'charge', min: Number(stationSymbol![1]) };
        // CR 721.2a: the lines after a striation's first are in its box too (Hearthhull, the Worldseed: "8+ | Flying,
        // vigilance" then "Whenever you sacrifice a land, …").
        if (stationSymbol) gate = speedGate;
        const rest = maxSpeed ? maxSpeed[1]! : stationSymbol![2]!;
        const inner = this.keywordsOf(rest, env);
        if (inner) {
          if (!inner.every(keywordSupported)) result.manualKeywords.push(line);
          else result.abilities.push({ kind: 'static', text: line, gate: speedGate, effect: { type: 'continuous', affected: { ref: 'self' }, keywords: inner } });
          continue;
        }
        const node = this.parseBlock([rest], env, line);
        if (node) {
          node.gate = speedGate;
          result.abilities.push(node);
        } else result.unparsed.push(line);
        continue;
      }
      // CR 702.47a: "Splice onto Arcane {1}{R}" (a keyword with a quality and a cost).
      const splice = /^Splice onto (Arcane|instant or sorcery) ((?:\{[^}]+\})+)$/.exec(line);
      if (splice) {
        result.keywords.push({ id: 'splice', text: splice[1]!, cost: splice[2]! });
        continue;
      }
      // "Splice onto Arcane—Sacrifice two Mountains."
      const spliceFor = /^Splice onto (Arcane|instant or sorcery)—(.+?)\.?$/.exec(line);
      const spliceCost = spliceFor ? parseCost(spliceFor[2]!, false, new Binder(env as GrammarEnv)) : null;
      if (spliceFor && spliceCost) {
        result.keywords.push({ id: 'splice', text: spliceFor[1]!, abilities: [{ kind: 'static', text: line, effect: { type: 'splice_cost', cost: spliceCost } } as AbilityNode] });
        continue;
      }
      // CR 702.167a: "Craft with a Dinosaur, a Merfolk, a Pirate, and a Vampire {4}".
      const crafted = /^Craft (with .+ (?:\{[^}]+\})+)$/.exec(line);
      if (crafted) {
        result.keywords.push({ id: 'craft', cost: crafted[1]! });
        // (Until its materials are read, below.)
        result.manualKeywords.push(line);
        continue;
      }
      // CR 702.62a, 107.3a: "Suspend X—{X}{3}{U}. X can't be 0."
      const suspendX = /^Suspend X—((?:\{[^}]+\})+)\. X can't be 0\.?$/.exec(line);
      if (suspendX) {
        result.keywords.push({ id: 'suspend', n: 'X' as unknown as number, cost: suspendX[1]! });
        continue;
      }
      // CR 702.119b: "Emerge from artifact {5}{B}{B}".
      const emerge = /^Emerge from (artifact|enchantment|land) ((?:\{[^}]+\})+)$/.exec(line);
      if (emerge) {
        result.keywords.push({ id: 'emerge', filter: { types: [capitalise(emerge[1]!)] }, cost: emerge[2]! } as KeywordInstance);
        continue;
      }
      // CR 702.48a: "Snake offering".
      const offering = /^(Artifact|Goblin|Fox|Moonfolk|Rat|Snake) offering$/.exec(line);
      if (offering) {
        result.keywords.push({ id: 'offering', filter: offering[1] === 'Artifact' ? { types: ['Artifact'] } : { subtypes: [offering[1]!] } } as KeywordInstance);
        continue;
      }
      // CR 702.177a: "Exhaust — [Cost]: [Effect]" means "[Cost]: [Effect]. Activate only once."
      // CR 702.193a: "Power-up — [Cost]: [Effect]" also costs less by its mana cost the turn it entered.
      const exhaust = /^(Exhaust|Power-up) — (.+)$/.exec(line);
      if (exhaust) {
        const node = this.parseBlock([exhaust[2]!], env, line);
        if (node?.kind === 'activated') {
          node.oncePerGame = true;
          if (exhaust[1] === 'Power-up') node.powerUp = true;
          if (gate) node.gate = gate;
          result.abilities.push(node);
        } else result.unparsed.push(line);
        continue;
      }
      // A flavor word before a keyword line ("Diana — Equip {2}", CR 207.2c-style): just the keyword.
      const flavored = /^[A-Z][A-Za-z'’ ]{0,30} — (.+)$/.exec(line);
      const kws = this.keywordsOf(line, env) ?? (flavored && !/^Choose\b/.test(line) ? this.keywordsOf(flavored[1]!, env) : null);
      if (kws && gate) {
        // A keyword at a level: "it has [abilities]" while the level holds (granted, layer 6).
        if (!kws.every(keywordSupported)) result.manualKeywords.push(line);
        else result.abilities.push({ kind: 'static', text: line, gate, effect: { type: 'continuous', affected: { ref: 'self' }, keywords: kws } });
        continue;
      }
      if (kws) {
        result.keywords.push(...kws);
        if (!kws.every(keywordSupported)) {
          result.manualKeywords.push(line);
          lineKeywords.set(line, kws);
        }
        continue;
      }

      // "You may cast this spell as though it had flash." — that's flash (CR 702.8a).
      if (line === 'You may cast this spell as though it had flash.' || line === 'You may cast ~ as though it had flash.') {
        result.keywords.push({ id: 'flash' });
        continue;
      }
      // CR 702.174: "Gift a card" — an optional additional cost (choose an opponent), and what they get: first, as an
      // instant or sorcery resolves (CR 702.174j), or "When this permanent enters, if its gift cost was paid, …".
      const gift = /^Gift (a card|a Food|a Treasure|a tapped Fish|an Octopus|an extra turn)$/.exec(line);
      if (gift) {
        const what: Record<string, string> = {
          'a card': 'Draw a card.',
          'a Food': 'Create a Food token.',
          'a Treasure': 'Create a Treasure token.',
          'a tapped Fish': 'Create a tapped 1/1 blue Fish creature token.',
          'an Octopus': 'Create an 8/8 blue Octopus creature token.',
          'an extra turn': 'Take an extra turn after this one.',
        };
        const effects = parseEffectText(what[gift[1]!]!, new Binder(env as GrammarEnv));
        if (!effects) {
          result.unparsed.push(line);
          continue;
        }
        result.abilities.push({ kind: 'static', text: line, effect: { type: 'cast_option', id: 'gift', kind: 'additional', cost: {} } });
        if (/\b(?:Instant|Sorcery)\b/.test(ctx.typeLine)) result.abilities.push({ kind: 'static', text: line, effect: { type: 'gift_spell', effects } });
        else {
          result.abilities.push({
            kind: 'triggered',
            text: line,
            trigger: { type: 'enters', subject: { ref: 'self' } },
            condition: { type: 'paid', cost: 'gift' },
            effects: [{ type: 'give_gift', effects }],
          });
        }
        continue;
      }
      // CR 702.172a: "Spree" — choose one or more modes, paying each one's "+ {cost} —" as an additional cost;
      // CR 702.183a: "Tiered" — choose one, paying its "• Name — {cost} —".
      if (line === 'Spree' || line === 'Tiered') {
        const raw: string[] = [line];
        const bullets: string[] = [];
        const costs: string[] = [];
        const spree = line === 'Spree';
        // Vincent's Limit Break: what they have in common comes first, and each says how large.
        const common = !spree && /^(?!• ).+ has the chosen base power and toughness\.$/.test(lines[i + 1] ?? '') ? lines[++i]! : null;
        if (common) raw.push(common);
        while (i + 1 < lines.length) {
          const m = spree ? /^\+ ((?:\{[^}]+\})+) — (.+)$/.exec(lines[i + 1]!) : /^• [^—]+ — ((?:\{[^}]+\})+) — (.+)$/.exec(lines[i + 1]!);
          if (!m) break;
          raw.push(lines[++i]!);
          costs.push(m[1]!);
          bullets.push(`• ${common ? common.replace('the chosen base power and toughness', `base power and toughness ${m[2]!.replace(/\.$/, '')}`) : m[2]}`);
        }
        const node = bullets.length ? this.parseBlock([spree ? 'Choose one or more —' : 'Choose one —', ...bullets], env, raw.join('\n')) : null;
        if (node && node.kind === 'spell' && node.modes && node.modes.options.length === costs.length) {
          node.modes.options.forEach((o, k) => {
            if (costs[k] !== '{0}') o.cost = costs[k];
          });
          result.abilities.push(node);
        } else result.unparsed.push(...raw);
        continue;
      }
      // CR 700.2: a modal header ("Choose one —", "When ~ enters, choose one —") and its bullets form one ability.
      // Aetheric Amplifier: "{4}, {T}: Choose one. Activate only as a sorcery." — the restriction is the ability's, read
      // after the modes.
      const limited = /^([^:]+: )Choose (one|two)\. (Activate only as a sorcery\.|Activate only once each turn\.)$/.exec(line);
      let tail = '';
      if (limited && lines[i + 1]?.startsWith('• ')) {
        line = `${limited[1]}Choose ${limited[2]} —`;
        tail = ` ${limited[3]}`;
      }
      // Cunning Nightbonder: "Spells with flash you cast cost {1} less to cast and can't be countered." — two statics.
      line = line.replace(/^((?:[A-Z][\w ]*?)?[Ss]pells[^.]*? you cast) cost (\{\d+\}) less to cast and can['’]t be countered\.$/, "$1 cost $2 less to cast. $1 can't be countered.");
      // Draconic Destiny: "Enchanted creature gets +1/+1 and has flying, … It's a Dragon in addition to its other types." — two
      // statics about the enchanted creature.
      line = line.replace(/^(Enchanted|Equipped) creature (.+?(?:\.|\."))\s+It['’]s an? ([A-Z][\w-]*) in addition to its other types\.$/, '$1 creature $2 $1 creature is a $3 in addition to its other types.');
      // Tadeas, Juniper Ascendant: "Tadeas has hexproof unless it's attacking."
      line = line.replace(/^([^,.]+?) has ([a-z ]+) unless it['’]s attacking\.$/, "As long as $1 isn't attacking, $1 has $2.");
      // Tadeas: "Whenever a creature you control with reach attacks, untap it and it can't be blocked by creatures with greater
      // power this combat." — the attack trigger applies it again in any later combat this turn, so "this turn" is the same.
      line = line.replace(/^(Whenever a creature you control with reach attacks, untap it and it can['’]t be blocked by creatures with greater power) this combat\.$/, '$1 this turn.');
      // Mornsong Aria: "Players can't draw cards or gain life." — two player rules.
      line = line.replace(/^(Players|You|Your opponents) can['’]t draw cards or gain life\.$/, "$1 can't draw cards. $1 can't gain life.");
      const block = [line];
      if (
        /\bchoose (?:one|two|three|four|five|one or both|one or more|any number|up to one|up to two) —$/i.test(line) ||
        /\bchoose one that hasn['’]t been chosen(?: this turn)?(?: —|\.)$/i.test(line) ||
        /(?:^C|, c| — C)hoose (?:one|two)\. If .+ instead\.$/.test(line) ||
        /\b[Cc]hoose (?:up to )?(?:one|two|three|four|five|X)\. You may choose the same mode more than once\.$/.test(line) ||
        /^Choose up to \w+ \{P\} worth of modes\. You may choose the same mode more than once\.$/.test(line)
      ) {
        while (i + 1 < lines.length && (lines[i + 1]!.startsWith('• ') || /^(?:\{P\})+ — /.test(lines[i + 1]!))) block.push(lines[++i]!);
        if (tail) block[block.length - 1] += tail;
        // Marath, Atalya: "X can't be 0.", "Spend only white mana on X." of each mode is the ability's: said once, at the end.
        const same = / (?:X can['’]t be 0|Spend only \w+ mana on X)\.$/.exec(block.at(-1)!)?.[0];
        if (same && block.length > 2 && block.slice(1).every((l) => l.endsWith(same))) for (let k = 1; k < block.length - 1; k++) block[k] = block[k]!.slice(0, -same.length);
      }
      // CR 706.3b: a die roll and its results table are one ability.
      // (Wizard's Spellbook: … "Activate only as a sorcery."; Loathsome Troll: "… if this card is in your graveyard.")
      if (/\b[Rr]oll (?:a|two) d\d+(?: and ignore the lower roll| and add [^.]+)?\.(?: Activate only (?:as a sorcery|if this card is in your graveyard)\.)?$/.test(line)) {
        while (i + 1 < lines.length && /^\d+(?:—\d+|\+)? \| /.test(lines[i + 1]!)) block.push(lines[++i]!);
      }
      // Six-Sided Die: "1 — It has base toughness 1 until end of turn."
      if (/[Rr]oll an? [\w-]+ die\.$/.test(line)) while (/^\d+(?: —|(?:—\d+)? \|) /.test(lines[i + 1] ?? '')) block.push(lines[++i]!.replace(/^(\d+) — /, '$1 | '));

      let node = this.parseBlock(block, env);
      // Elenda, Saint of Dusk: "As long as …, Elenda gets +1/+1 and has menace. Elenda gets an additional +5/+5 as long as …"
      // — two static abilities on one line, each naming what it's about (no pronoun reaching back to the other).
      if (!node && !gate && block.length === 1 && !/\b(?:Instant|Sorcery)\b/.test(ctx.typeLine) && !/:/.test(line) && !/^(?:When|Whenever|At) /.test(line) && !/"/.test(line)) {
        const parts = line.match(/[^.]+\./g)?.map((x) => x.trim()) ?? [];
        const pronoun = /\b(?:it|its|it's|they|them|their|that creature|those creatures)\b/i;
        if (parts.length > 1 && parts.join(' ') === line.trim() && parts.slice(1).every((p) => !pronoun.test(p))) {
          const each = parts.map((p) => this.parseBlock([p], env, p));
          if (each.every((n) => n?.kind === 'static')) {
            for (const n of each) result.abilities.push(n!);
            continue;
          }
        }
      }
      // Polukranos, Unchained: "Polukranos enters with six +1/+1 counters on it. It escapes with twelve +1/+1 counters on it
      // instead." — one or the other (CR 702.138c).
      const escapesInstead = !node && block.length === 1 ? /^(.+?) enters with (\w+) (\S+) counters on it\. It escapes with (\w+) \3 counters on it instead\.$/.exec(line) : null;
      if (escapesInstead) {
        const parts = [`${escapesInstead[1]} enters with ${escapesInstead[2]} ${escapesInstead[3]} counters on it unless it escaped.`, `${escapesInstead[1]} escapes with ${escapesInstead[4]} ${escapesInstead[3]} counters on it.`];
        const each = parts.map((p) => this.parseBlock([p], env, line));
        if (each.every((n) => n?.kind === 'static')) {
          for (const n of each) result.abilities.push(n!);
          continue;
        }
      }
      // Dust Animus: "If you control five or more untapped lands, this creature enters with two +1/+1 counters and a lifelink
      // counter on it." — one replacement effect per kind of counter, both applying as it enters (CR 614.1c).
      const twoKinds = !node && block.length === 1 ? /^((?:If [^,]+, )?(?:[Tt]his creature|~) enters(?: the battlefield)? with )(\w+ \S+ counters?) and (an? \S+ counter) on it\.$/.exec(line) : null;
      if (twoKinds) {
        const each = [`${twoKinds[1]}${twoKinds[2]} on it.`, `${twoKinds[1]}${twoKinds[3]} on it.`].map((p) => this.parseBlock([p], env, line));
        if (each.every((n) => n?.kind === 'static')) {
          for (const n of each) result.abilities.push(n!);
          continue;
        }
      }
      // Drownyard Lurker: "When you cast or cycle Drownyard Lurker, create …" — two triggered abilities, one from the stack
      // and one from the graveyard (CR 702.29c).
      const castOrCycle = !node && block.length === 1 ? /^When you cast or cycle (.+?), (.+)$/.exec(line) : null;
      if (castOrCycle) {
        const each = [`When you cast ${castOrCycle[1]}, ${castOrCycle[2]}`, `When you cycle ${castOrCycle[1]}, ${castOrCycle[2]}`].map((p) => this.parseBlock([p], env, line));
        if (each.every((n) => n?.kind === 'triggered')) {
          for (const n of each) result.abilities.push(n!);
          continue;
        }
      }
      // Draconic Destiny: "Enchanted creature gets +1/+1 and has … "{1}: …" Enchanted creature is a Dragon in addition to its
      // other types." — after a quoted ability, a second static about the same creature.
      const typeAfter = !node && !gate && block.length === 1 ? /^((?:Enchanted|Equipped) creature .+?\.")\s+((?:Enchanted|Equipped) creature is an? [A-Z][\w-]* in addition to its other types\.)$/.exec(line) : null;
      if (typeAfter) {
        const each = [typeAfter[1]!, typeAfter[2]!].map((p) => this.parseBlock([p], env, p));
        if (each.every((n) => n?.kind === 'static')) {
          for (const n of each) result.abilities.push(n!);
          continue;
        }
      }
      // A keyword the rules don't have yet, known by the reminder text printed with it.
      const previewed = !node && !gate && block.length === 1 ? this.keywordFromReminder(line, reminders.get(line), env) : null;
      if (previewed) {
        result.keywords.push(previewed);
        continue;
      }
      // What nothing read: once more, with the part the grammar can't read left to the player — one sentence of it,
      // or all a triggered ability does (then the line is still an unread one, and the engine only knows when it
      // triggers).
      if (!node) {
        node = this.parseBlock(block, env, undefined, true);
        if (node?.kind === 'triggered' && node.manual) result.unparsed.push(...block);
      }
      if (node && gate) node.gate = gate;
      if (node) result.abilities.push(node);
      else result.unparsed.push(...block);
    }
    gated();
    delete env.reminder;
    for (const kw of result.keywords) {
      // CR 702.110a: "When this creature enters, you may sacrifice a creature" — marked so "exploits a creature" can see it.
      if (kw.id === 'exploit') {
        kw.abilities = [{
          kind: 'triggered',
          text: 'Exploit',
          trigger: { type: 'enters', subject: { ref: 'self' } },
          effects: [{ type: 'may', effects: [{ type: 'sacrifice_choice', who: { ref: 'you' }, filter: { types: ['Creature'] }, amount: 1, exploit: true }] }],
        }];
      }
      if (kw.abilities?.length) continue;
      // CR 702.82a: "Devour N" — "As this object enters, you may sacrifice any number of creatures. This permanent
      // enters with N +1/+1 counters on it for each creature sacrificed this way."
      if (kw.id === 'devour' && kw.n !== undefined) {
        kw.abilities = [{ kind: 'static', text: `Devour ${kw.n}`, effect: { type: 'as_enters', choice: 'devour', amount: kw.n } }];
      }
      // CR 702.139a: "Companion — [Condition]".
      if (kw.id === 'companion') {
        const effect = kw.text && companionCondition(kw.text);
        if (effect) kw.abilities = [{ kind: 'static', text: `Companion — ${kw.text}.`, effect } as unknown as AbilityNode];
      }
      // CR 702.120a with other costs: "Escalate—Discard a card."
      if (kw.id === 'escalate' && kw.cost && !/^(\{[^}]+\})+$/.test(kw.cost)) {
        const cost = parseCost(kw.cost.replace(/\.$/, ''), false, new Binder(env as GrammarEnv));
        if (cost?.other?.length && Object.keys(cost).length === 1) kw.abilities = [{ kind: 'static', text: `Escalate—${kw.cost}`, effect: { type: 'mode_cost', cost } } as unknown as AbilityNode];
      }
      // CR 702.38a: "Amplify N" — "As this object enters, reveal any number of cards from your hand that share a creature type with it. This permanent
      // enters with N +1/+1 counters on it for each card revealed this way."
      if (kw.id === 'amplify' && kw.n !== undefined) {
        kw.abilities = [{ kind: 'static', text: `Amplify ${kw.n}`, effect: { type: 'as_enters', choice: 'amplify', amount: kw.n } }];
      }
      // CR 702.133a: "Jump-start" — cast from the graveyard by discarding a card as well; exiled as it leaves the stack.
      if (kw.id === 'jump_start') {
        kw.abilities = [{
          kind: 'static',
          text: 'Jump-start',
          effect: { type: 'cast_option', id: 'jump_start', kind: 'alternative', cost: { other: [{ type: 'discard', amount: 1 }] }, zone: 'graveyard', withManaCost: true, exileOnLeave: true } as CastOptionNode,
        }];
      }
      // CR 702.6a with a quality: "Equip legendary creature {1}", "Equip Knight {1}" — "Attach to target [quality] you control."
      const qualified = kw.id === 'equip' && kw.cost ? /^([a-z][a-z ]*?|[A-Z][a-z]+) ((?:\{[^}]+\})+)$/.exec(kw.cost) : null;
      if (qualified) {
        // CR 702.6e: "Equip planeswalker" — that planeswalker, as though it were a creature.
        const quality = /creature$|^planeswalker$/.test(qualified[1]!) ? qualified[1]! : `${qualified[1]} creature`;
        // Mjölnir: "a creature is worthy if it's a legendary non-Villain that's red and/or white".
        const worthy = qualified[1] === 'worthy';
        const node = this.parseBlock([`${qualified[2]}: Attach ~ to target ${worthy ? 'legendary creature' : quality} you control. Activate only as a sorcery.`], env, `Equip ${kw.cost}`);
        if (worthy && node?.kind === 'activated' && node.targets?.[0]) node.targets[0] = { ...node.targets[0], text: 'target worthy creature you control', filter: { ...node.targets[0].filter, notSubtypes: ['Villain'], colors: ['R', 'W'] } };
        if (node?.kind === 'activated') kw.abilities = [node];
      }
      // CR 702.34a with other costs: "Flashback—{1}{G}, Pay 3 life."
      if (kw.id === 'flashback' && kw.cost && !/^(\{[^}]+\})+$/.test(kw.cost)) {
        // Light Up the Night: "Flashback—{3}{R}, Remove X loyalty counters from among planeswalkers you control. If you cast this spell this way, X can't be 0."
        const some = /^(.+)\. If you cast (?:this spell|~) this way, X can't be 0\.?$/.exec(kw.cost);
        const cost = parseCost((some?.[1] ?? kw.cost).replace(/\.$/, ''), false, new Binder(env as GrammarEnv));
        if (cost && !cost.tap && !cost.untap && cost.loyalty === undefined) {
          kw.abilities = [{ kind: 'static', text: `Flashback—${kw.cost}`, effect: { type: 'cast_option', id: 'flashback', kind: 'alternative', cost, zone: 'graveyard', exileOnLeave: true } as CastOptionNode }];
          if (some) kw.abilities.push({ kind: 'static', text: "If you cast this spell this way, X can't be 0.", effect: { type: 'x_range', min: 1, condition: { type: 'paid', cost: 'flashback' } } } as unknown as AbilityNode);
        }
      }
      // CR 702.35a, 702.103a with other costs: "Madness—{2}{B}, Pay 8 life.", "Madness—Pay six {C}.", "Bestow—{R}, Collect evidence 6."
      if ((kw.id === 'madness' || kw.id === 'bestow') && kw.cost && !/^(\{[^}]+\})+$/.test(kw.cost)) {
        const six = /^Pay (\w+) (\{\w\})$/.exec(kw.cost.replace(/\.$/, ''));
        const cost = parseCost(six ? six[2]!.repeat(Number(num(six[1]!))) : kw.cost.replace(/\.$/, ''), false, new Binder(env as GrammarEnv));
        const from = kw.id === 'madness' ? { zone: 'exile' as const } : {};
        if (cost && !cost.tap && !cost.untap && cost.loyalty === undefined) {
          kw.abilities = [{ kind: 'static', text: `${capitalise(kw.id)}—${kw.cost}`, effect: { type: 'cast_option', id: kw.id, kind: 'alternative', cost, ...from } as CastOptionNode }];
        }
      }
      // Flavor Disaster: megamorph, but for the counter.
      if (kw.id === 'negamorph') Object.assign(kw, { id: 'megamorph', counter: '-1/-1' });
      // CR 702.37a, 702.168a with other costs, or an X in it (CR 702.37f): "Morph—Discard a card.", "Morph {X}{B}{B}".
      if (['morph', 'megamorph', 'disguise'].includes(kw.id) && kw.cost && (kw.cost.includes('{X}') || !/^(\{[^}]+\})+$/.test(kw.cost))) {
        const cost = parseCost(kw.cost.replace(/\.$/, ''), false, new Binder(env as GrammarEnv));
        if (cost && !cost.tap && !cost.untap && cost.loyalty === undefined) kw.abilities = [{ kind: 'static', text: `${capitalise(kw.id)}—${kw.cost}`, effect: { type: 'face_up_cost', cost } } as unknown as AbilityNode];
      }
      if (kw.abilities?.length) result.manualKeywords = result.manualKeywords.filter((l) => !l.toLowerCase().startsWith(kw.id.replace(/_/g, '-')) && !l.toLowerCase().startsWith(kw.id.replace(/_/g, ' ')));
    }
    // CR 702.113a: "Awaken N—[cost]" — cast for [cost], the spell also puts N +1/+1 counters on target land you control,
    // which becomes a 0/0 Elemental creature with haste that's still a land.
    for (const kw of result.keywords) {
      if (kw.id !== 'awaken' || kw.n === undefined || !kw.cost || !/^(\{[^}]+\})+$/.test(kw.cost) || kw.abilities?.length) continue;
      const spells = result.abilities.filter((a) => a.kind === 'spell');
      if (spells.length !== 1 || result.unparsed.length) continue;
      const counters = kw.n === 1 ? 'a +1/+1 counter' : `${kw.n} +1/+1 counters`;
      const awakened = this.parse(`${spells[0]!.text} Put ${counters} on target land you control. That land becomes a 0/0 Elemental creature with haste. It's still a land.`, ctx);
      let spell = awakened.abilities.find((a): a is SpellAbility => a.kind === 'spell');
      const first = spells[0] as SpellAbility;
      if ((!spell || awakened.unparsed.length || awakened.abilities.length !== 1) && !first.targets?.length && !first.modes) {
        // Ondu Rising: what the spell does can't be read with something after it, and has no targets.
        const land = this.parse(`Put ${counters} on target land you control. That land becomes a 0/0 Elemental creature with haste. It's still a land.`, ctx);
        const then = land.abilities.find((a): a is SpellAbility => a.kind === 'spell');
        spell = then && !land.unparsed.length && land.abilities.length === 1 ? { ...then, text: `${first.text} ${then.text}`, effects: [...first.effects, ...then.effects] } : undefined;
      } else if (awakened.unparsed.length || awakened.abilities.length !== 1) continue;
      if (!spell) continue;
      kw.abilities = [{ kind: 'static', text: `Awaken ${kw.n}—${kw.cost}`, effect: { type: 'cast_option', id: 'awaken', kind: 'alternative', cost: { mana: kw.cost }, spell } as CastOptionNode }];
      result.manualKeywords = result.manualKeywords.filter((l) => !/^Awaken\b/.test(l));
    }
    for (const kw of result.keywords) {
      if (kw.abilities?.length) continue;
      // CR 702.194a: "Teamwork N" — "As an additional cost to cast this spell, you may tap any number of creatures you
      // control with total power N or more."
      // CR 702.167a: "Craft with [materials] [cost]" — "[Cost], Exile this permanent, Exile [materials] from among
      // permanents you control and/or cards in your graveyard: Return this card to the battlefield transformed under its
      // owner's control. Activate only as a sorcery."
      // "Craft with two creatures", "with one or more artifacts", "with Island", "with four or more red instant and/or sorcery cards".
      const craft = kw.id === 'craft' ? /^with (?:an? |(one|two|three|four|five|six)( or more)?\b ?)?(.*?) ?((?:\{[^}]+\})+)$/.exec(kw.cost ?? '') : null;
      // Eye of Ojer Taq: "two that share a card type".
      const alike = craft?.[3] === 'that share a card type';
      const materials = craft ? (alike ? [{}] : craftMaterials(craft[3]!, new Binder(env as GrammarEnv))) : null;
      if (craft && materials) {
        const n = craft[1] ? ['one', 'two', 'three', 'four', 'five', 'six'].indexOf(craft[1]) + 1 : 1;
        kw.abilities = [{
          kind: 'activated',
          text: `Craft ${kw.cost}`,
          cost: { mana: craft[4]!, other: materials.map((filter) => ({ type: 'craft', filter, amount: n, ...(craft[2] ? { anyNumber: true } : {}), ...(alike ? { sharing: 'card_type' } : {}) })) },
          effects: [{ type: 'craft_return' }],
          timing: 'sorcery',
        }];
        result.manualKeywords = result.manualKeywords.filter((l) => !/^Craft\b/.test(l));
      }
      // CR 702.55a, on a permanent and on a spell.
      if (kw.id === 'haunt') {
        const spell = /\b(?:Instant|Sorcery)\b/.test(ctx.typeLine);
        kw.abilities = [{
          kind: 'triggered',
          text: 'Haunt',
          trigger: spell ? { type: 'did', what: 'resolved', subject: { ref: 'self' } } : { type: 'dies', subject: { ref: 'self' } },
          ...(spell ? { zone: 'graveyard' as const } : {}),
          targets: [{ what: 'object', filter: { types: ['Creature'] }, text: 'target creature' }],
          effects: [{ type: 'haunt', what: { ref: 'target', index: 0 } }],
        }];
        result.manualKeywords = result.manualKeywords.filter((l) => l !== 'Haunt');
      }
      if (kw.id === 'teamwork' && kw.n !== undefined) {
        kw.abilities = [{ kind: 'static', text: `Teamwork ${kw.n}`, effect: { type: 'cast_option', id: 'teamwork', kind: 'additional', cost: { other: [{ type: 'crew', power: kw.n }] } } }];
        result.manualKeywords = result.manualKeywords.filter((l) => !/^Teamwork\b/.test(l));
      }
      // CR 702.191a: "Increment" — "Whenever you cast a spell, if … the amount of mana spent to cast that spell is greater
      // than this creature's power or this creature's toughness, put a +1/+1 counter on this creature."
      if (kw.id === 'increment') {
        kw.abilities = [{
          kind: 'triggered',
          text: 'Increment',
          trigger: { type: 'cast', who: 'you', filter: {}, increment: true },
          effects: [{ type: 'add_counters', counter: '+1/+1', amount: 1, what: { ref: 'self' } }],
        }];
        result.manualKeywords = result.manualKeywords.filter((l) => l !== 'Increment');
      }
      // CR 702.116a: "Myriad" — whenever this creature attacks, token copies attacking each other opponent.
      // CR 702.189a: "Whenever this creature attacks, add N {R}. Until end of combat, you don't lose this mana as steps and phases end."
      if (kw.id === 'firebending' && kw.n !== undefined) {
        kw.abilities = [{
          kind: 'triggered',
          text: `Firebending ${kw.n}`,
          trigger: { type: 'attacks', subject: { ref: 'self' } },
          effects: [{ type: 'add_mana', options: [Array.from({ length: kw.n }, () => 'R')], keep: 'end_of_combat', bend: 'fire' }],
        }];
        result.manualKeywords = result.manualKeywords.filter((l) => !/^Firebending\b/.test(l));
      }
      // CR 702.75a: "Hideaway N" — "When this permanent enters, look at the top N cards of your library. Exile one of
      // them face down and put the rest on the bottom of your library in a random order."
      if (kw.id === 'hideaway' && kw.n !== undefined) {
        kw.abilities = [{ kind: 'triggered', text: `Hideaway ${kw.n}`, trigger: { type: 'enters', subject: { ref: 'self' } }, effects: [{ type: 'hideaway', amount: kw.n }] }];
        result.manualKeywords = result.manualKeywords.filter((l) => !/^Hideaway\b/.test(l));
      }
      if (kw.id === 'myriad') {
        kw.abilities = [{ kind: 'triggered', text: 'Myriad', trigger: { type: 'attacks', subject: { ref: 'self' } }, effects: [{ type: 'myriad' }] }];
        result.manualKeywords = result.manualKeywords.filter((l) => l !== 'Myriad');
      }
      // CR 702.141a: "Encore [cost]" — "[Cost], Exile this card from your graveyard: For each opponent, create a token
      // that's a copy of this card that attacks that opponent this turn if able. The tokens gain haste. Sacrifice them at
      // the beginning of the next end step. Activate only as a sorcery."
      if (kw.id === 'encore' && kw.cost && /^(\{[^}]+\})+$/.test(kw.cost)) {
        kw.abilities = [{ kind: 'activated', text: `Encore ${kw.cost}`, zone: 'graveyard', timing: 'sorcery', cost: { mana: kw.cost, other: [{ type: 'exile_self' }] }, effects: [{ type: 'encore' }] }];
        result.manualKeywords = result.manualKeywords.filter((l) => !/^Encore\b/.test(l));
      }
    }
    // CR 702.49a: "Ninjutsu [cost]" — "[Cost], Reveal this card from your hand, Return an unblocked attacking creature you
    // control to its owner's hand: Put this card onto the battlefield from your hand tapped and attacking."
    for (const kw of result.keywords) {
      if (kw.id !== 'ninjutsu' || !kw.cost || !/^(\{[^}]+\})+$/.test(kw.cost) || kw.abilities?.length) continue;
      kw.abilities = [{ kind: 'activated', text: `Ninjutsu ${kw.cost}`, zone: 'hand', cost: { mana: kw.cost, other: [{ type: 'return_unblocked' }] }, effects: [{ type: 'ninjutsu' }] }];
      result.manualKeywords = result.manualKeywords.filter((l) => !/^Ninjutsu\b/.test(l));
    }
    // CR 702.49d: "Commander ninjutsu [cost]" — the same, from the hand or the command zone (it isn't cast: no commander tax).
    for (const kw of result.keywords) {
      if (kw.id !== 'commander_ninjutsu' || !kw.cost || !/^(\{[^}]+\})+$/.test(kw.cost) || kw.abilities?.length) continue;
      kw.abilities = (['hand', 'command'] as const).map((zone) => ({ kind: 'activated' as const, text: `Commander ninjutsu ${kw.cost}`, zone, cost: { mana: kw.cost, other: [{ type: 'return_unblocked' }] }, effects: [{ type: 'ninjutsu' }] }));
      result.manualKeywords = result.manualKeywords.filter((l) => !/^Commander ninjutsu\b/.test(l));
    }
    // CR 702.184a: "Station" — "Tap another untapped creature you control: Put a number of charge counters on this
    // permanent equal to the tapped creature's power. Activate only as a sorcery."
    for (const kw of result.keywords) {
      if (kw.id !== 'station' || kw.abilities?.length) continue;
      kw.abilities = [{
        kind: 'activated',
        text: 'Station',
        cost: { other: [{ type: 'station' }] },
        timing: 'sorcery',
        effects: [{ type: 'add_counters', what: { ref: 'self' }, counter: 'charge', amount: { kind: 'cost_lki', cost: 'tapped', stat: 'power' } }],
      }];
      result.manualKeywords = result.manualKeywords.filter((l) => l !== 'Station');
      // CR 721.2b: a power/toughness box in a striation — "It's an artifact creature at 8+." (in the reminder text). Where that isn't
      // printed (Borg Cube), it is the last one's.
      const at = /It's an artifact creature at (\d+)\+/.exec(text) ?? (ctx.sized ? [...text.matchAll(/^(\d+)\+ \| /gm)].at(-1) : undefined);
      if (at) {
        result.abilities.push({
          kind: 'static',
          text: `${at[1]}+ | (artifact creature)`,
          gate: { type: 'counters', of: { ref: 'self' }, counter: 'charge', min: Number(at[1]) },
          effect: { type: 'continuous', affected: { ref: 'self' }, addTypes: { types: ['Creature'], subtypes: [] } },
        });
      }
    }
    // CR 702.165a: "Backup N" — "When this creature enters, put N +1/+1 counters on target creature. If that's
    // another creature, it also gains the non-backup abilities of this creature printed below this one until end of turn."
    for (const kw of result.keywords) {
      if (kw.id !== 'backup' || kw.n === undefined || kw.abilities?.length) continue;
      const at = lines.findIndex((l) => BACKUP.test(l.trim()) && l.match(/\d+/g)!.some((n) => Number(n) === kw.n));
      if (at < 0) continue;
      const below = lines.slice(at + 1).filter((l) => l !== '' && !BACKUP.test(l.trim()));
      const granted = below.length ? this.parse(below.join('\n'), ctx) : { keywords: [], abilities: [], unparsed: [], manualKeywords: [] };
      if (granted.unparsed.length || granted.manualKeywords.length) continue;
      const target = { ref: 'target' as const, index: 0 };
      const gain = granted.keywords.length || granted.abilities.length
        ? [{
            type: 'if',
            cond: { type: 'is', of: target, filter: { other: true } },
            effects: [{ type: 'modify', what: target, keywords: [...granted.keywords, ...(granted.abilities.length ? [{ id: 'ability', text: 'backup', abilities: granted.abilities }] : [])], until: 'eot' }],
          }]
        : [];
      kw.abilities = [{
        kind: 'triggered',
        text: `Backup ${kw.n}`,
        trigger: { type: 'enters', subject: { ref: 'self' } },
        targets: [{ what: 'object', filter: { types: ['Creature'] }, text: 'target creature' }],
        effects: [{ type: 'add_counters', what: target, counter: '+1/+1', amount: kw.n }, ...gain],
      }];
      result.manualKeywords = result.manualKeywords.filter((l) => !BACKUP.test(l.trim()));
    }
    // CR 702.96a–b: "Overload [cost]" — cast for that cost, the spell's "target"s read "each".
    for (const kw of result.keywords) {
      if (kw.id !== 'overload' || !kw.cost || !/^(\{[^}]+\})+$/.test(kw.cost) || kw.abilities?.length) continue;
      const spells = result.abilities.filter((a) => a.kind === 'spell');
      if (spells.length !== 1 || result.unparsed.length) continue;
      const text = spells[0]!.text.replace(/\btarget\b/g, 'each').replace(/\bTarget\b/g, 'Each');
      const overloaded = this.parse(text, ctx);
      const spell = overloaded.abilities.find((a): a is SpellAbility => a.kind === 'spell');
      if (!spell || overloaded.unparsed.length || overloaded.abilities.length !== 1 || spell.targets?.length || byHand(spell).length) continue;
      kw.abilities = [{ kind: 'static', text: `Overload ${kw.cost}`, effect: { type: 'cast_option', id: 'overload', kind: 'alternative', cost: { mana: kw.cost }, spell } as CastOptionNode }];
      result.manualKeywords = result.manualKeywords.filter((l) => !/^Overload\b/.test(l));
    }
    // CR 702.148a: "Cleave [cost]" — cast for that cost, the spell is its text without the bracketed words.
    for (const kw of result.keywords) {
      if (kw.id !== 'cleave' || !kw.cost || !/^(\{[^}]+\})+$/.test(kw.cost) || kw.abilities?.length || cleaved === undefined) continue;
      if (!result.abilities.some((a) => a.kind === 'spell') || result.unparsed.length) continue;
      const without = this.parse(cleaved, ctx);
      // Lunar Rejection: "Return target creature to its owner's hand. / Draw a card." — one spell, its lines in order.
      const parts = without.abilities.filter((a): a is SpellAbility => a.kind === 'spell');
      if (!parts.length || without.unparsed.length || byHand(parts).length || parts.slice(1).some((p) => p.targets?.length || p.modes) || (parts.length > 1 && parts[0]!.modes)) continue;
      const spell: SpellAbility = parts.length === 1 ? parts[0]! : { ...parts[0]!, text: parts.map((p) => p.text).join('\n'), effects: parts.flatMap((p) => p.effects) };
      kw.abilities = [{ kind: 'static', text: `Cleave ${kw.cost}`, effect: { type: 'cast_option', id: 'cleave', kind: 'alternative', cost: { mana: kw.cost }, spell } as CastOptionNode }];
      result.manualKeywords = result.manualKeywords.filter((l) => !/^Cleave\b/.test(l));
    }
    result.manualKeywords = result.manualKeywords.filter((l) => !lineKeywords.get(l)?.every(keywordSupported));
    // A permanent that enters as a copy with part of its exception left for the players to do by hand (`copyByHand`):
    // its line is unread as far as the card's grade goes, and is shown that way.
    for (const a of result.abilities) {
      if (a.kind === 'static' && a.effect.type === 'as_enters' && (a.effect as AsEntersNode).copyByHand && a.text && !result.unparsed.includes(a.text)) result.unparsed.push(a.text);
    }
    // Diabolic Servitude, Havengul Mystery: "the creature put onto the battlefield with ~" is kept in mind by what puts it there.
    if (/ the creature put onto the battlefield with /.test(text)) {
      for (const a of result.abilities) {
        const last = a.kind === 'triggered' && a.effects.length === 1 ? (a.effects[0] as EffectNode & { to?: unknown }) : null;
        if (last?.type === 'move' && last.to === 'battlefield' && a.kind === 'triggered') a.effects = [last, { type: 'choose_object', among: { ref: 'moved_onto' }, scope: 'source' } as EffectNode];
      }
    }
    return apartFromEarlier(this.inOtherWords(result, ctx, env, gates));
  }

  /**
   * 'Commander creatures you own have "Creature tokens you control get +2/+2."': a static ability given to other permanents works from each of them
   * (`holders`); whatever else the line says is read without it. Which permanents: by what is printed on them.
   */
  private held(said: string, quotes: string[], ctx: ParseContext, env: ParseContext): { abilities: AbilityNode[]; rest: string } | null {
    const m = /^(As long as enchanted permanent is an Equipment, it|Enchanted (?:creature|permanent)|Equipped creature|(?:All )?[A-Z][^"]*?(?: you control| you own| creatures)) ((?:gets?|has|have|is|are) .+)$/.exec(said);
    const grammar = m && envOf(env);
    if (!grammar) return null;
    let holders: Ref;
    if (/^As long as/.test(m[1]!)) holders = { ref: 'attached', filter: { subtypes: ['Equipment'] } } as Ref;
    else if (/^(?:Enchanted|Equipped)/.test(m[1]!)) holders = { ref: 'attached' };
    else {
      const who = m[1]!.replace(/^All /, '');
      const pf = parseFilter(who.replace(/^[A-Z]/, (c) => c.toLowerCase()), new Binder(grammar)) ?? parseFilter(who, new Binder(grammar));
      const PRINTED = new Set(['types', 'subtypes', 'allSubtypes', 'supertypes', 'allTypes', 'notTypes', 'notSubtypes', 'controller', 'owner', 'commander', 'token', 'other']);
      if (!pf || !Object.keys(pf.filter).every((k) => PRINTED.has(k))) return null;
      holders = { ref: 'all', filter: pf.filter };
    }
    const abilities: AbilityNode[] = [];
    let rest = m[2]!;
    for (const [i, quote] of quotes.entries()) {
      if (/\bthis (?:equipment|aura|enchantment|artifact)\b/i.test(quote)) return null;
      const r = this.parse(/[.:]$/.test(quote) ? quote : `${quote}.`, { cardName: '\u0001', faceName: '\u0001', typeLine: /\bthis planeswalker\b/.test(quote) ? 'Planeswalker' : 'Creature' } as ParseContext);
      if (r.unparsed.length || r.manualKeywords.length || r.keywords.length || !r.abilities.length || !r.abilities.every((a) => a.kind === 'static' && HELD.has(a.effect.type) && !grantableStatic(a))) continue;
      const e = r.abilities.map((a) => (a as StaticAbility).effect);
      if (e.some((x) => ['addTypes', 'setTypes', 'loseTypes', 'abilitiesOf', 'loseAbilities', 'landTypes', 'elsewhere'].some((k) => k in x))) return null;
      abilities.push(...r.abilities.map((a) => ({ ...a, holders }) as AbilityNode));
      rest = rest
        .replace(new RegExp(`(,? and|,) QUOTED_${i}(?=[,.]| and )`), '')
        .replace(new RegExp(`QUOTED_${i},? and `), '')
        .replace(new RegExp(`^(?:has|have) QUOTED_${i}\\.?$`), '')
        .replace(new RegExp(`(,? and|,) (?:has|have) QUOTED_${i}(?=[,.])`), '');
      if (rest.includes(`QUOTED_${i}`)) return null;
    }
    return abilities.length ? { abilities, rest: rest && `${m[1]} ${rest}` } : null;
  }

  /** Lines nothing read, said in other words (grammar/other-words.ts): each keeps its own text. */
  private inOtherWords(result: ParseResult, ctx: ParseContext, env: ParseContext, gates: ReadonlyMap<string, ConditionNode>): ParseResult {
    // CR 702.169a, 702.178a, 702.186b: words before a line that say when it is there.
    const wordGate = (line: string): ConditionNode | undefined => {
      const w = /^(Solved|Max speed|∞) — /.exec(line)?.[1];
      return w ? { type: w === 'Solved' ? 'solved' : w === '∞' ? 'harnessed' : 'max_speed' } : undefined;
    };
    // What is read of a line below a level bar is that level's, as it is where the line is read at once.
    const add = (line: string, abilities: AbilityNode[], keywords: KeywordInstance[]): void => {
      const gate = gates.get(line) ?? wordGate(line);
      result.abilities.push(...abilities.map((a) => (gate && !a.gate ? { ...a, gate } : a)));
      if (gate && keywords.length) result.abilities.push({ kind: 'static', text: line, gate, effect: { type: 'continuous', affected: { ref: 'self' }, keywords } });
      else result.keywords.push(...keywords);
    };
    const again = (lines: string[]): string[] =>
      lines.filter((line) => {
        if (line.includes('\n')) return true;
        const quotes: string[] = [];
        const masked = setAsideQuotes(stripReminder(line), quotes);
        // (Those that say how often it can be activated stay: CR 702.142a, 702.177a, 702.193a.)
        const said = normaliseSelf(/^(?:Boast|Exhaust|Power-up|Visit) — /.test(masked) ? masked : stripAbilityWord(masked), env).replace(/[‘’]/g, "'");
        const held = quotes.length ? this.held(said, quotes, ctx, env) : null;
        if (held) {
          const r = held.rest ? this.parse(putQuotesBack(held.rest, quotes), ctx) : null;
          if (!r || (!r.unparsed.length && !r.manualKeywords.length && (r.abilities.length || r.keywords.length))) {
            add(line, [...held.abilities, ...(r?.abilities ?? [])].map((a) => ({ ...a, text: line })), r?.keywords ?? []);
            return false;
          }
        }
        for (const [re, words] of OTHER_WORDS) {
          const m = re.exec(said);
          const made = m && words(m, ctx.faceName, envOf(quotes.length ? { ...env, quotes } : env));
          if (!made?.length) continue;
          const read = made.map((one): ParseResult => {
            if (typeof one !== 'string' && !('line' in one)) return { abilities: [one], keywords: [], unparsed: [], manualKeywords: [] };
            const r = this.parse(putQuotesBack(typeof one === 'string' ? one : one.line, quotes), ctx);
            if (typeof one !== 'string' && [...r.abilities, ...r.keywords.flatMap((k) => k.abilities ?? [])].some((a) => one.add(a) === false)) return { abilities: [], keywords: [], unparsed: [line], manualKeywords: [] };
            return r;
          });
          if (read.some((r) => r.unparsed.length || r.manualKeywords.length || !(r.abilities.length || r.keywords.length))) continue;
          // A static ability an instant or sorcery can't have is no reading of it.
          // (One that says itself which part of the line it is keeps that: a Licid's two.)
          add(line, read.flatMap((r) => r.abilities).map((a) => ({ ...a, text: made.includes(a) && a.text ? a.text : line })), read.flatMap((r) => r.keywords));
          // What was kept of it as an ability to do by hand goes.
          // … as does what could be read of how it enters as a copy.
          const half = (a: AbilityNode): boolean => (a.kind === 'triggered' ? Boolean(a.manual) : a.kind === 'static' && Boolean((a.effect as { copyByHand?: string[] }).copyByHand));
          result.abilities = result.abilities.filter((a) => !(a.text === line && half(a)) || read.some((r) => r.abilities.includes(a)));
          return false;
        }
        return true;
      });
    const ROW = /^\d+(?:—\d+|\+)? (?:\||—) /;
    // A header and its bullets are one ability (CR 700.2), and are rewritten as one (grammar/modes.ts).
    const blocks = (lines: string[]): string[] => {
      const left: string[] = [];
      for (let i = 0; i < lines.length; ) {
        let end = i + 1;
        while (!lines[i]!.startsWith('• ') && lines[end]?.startsWith('• ')) end++;
        // … as is a die roll with its table (CR 706.3b).
        while (!ROW.test(lines[i]!) && ROW.test(lines[end] ?? '')) end++;
        const block = lines.slice(i, end);
        i = end;
        if (block.length < 2 || !this.blockInOtherWords(block, ctx, env, add)) left.push(...block);
        else result.abilities = result.abilities.filter((a) => !((a.text === block[0] || a.text === block.join('\n')) && a.kind === 'triggered' && a.manual));
      }
      return left;
    };
    if (result.unparsed.some((l) => l.startsWith('• ') || ROW.test(l))) result.unparsed = blocks(result.unparsed);
    if (result.unparsed.length) result.unparsed = again(result.unparsed);
    if (result.manualKeywords.length) result.manualKeywords = again(result.manualKeywords);
    // Light Up the Night: what its flashback says of X is said of the spell.
    for (const kw of result.keywords) {
      const own = kw.abilities?.filter((a) => a.kind === 'static' && a.effect.type === 'x_range');
      if (own?.length) result.abilities.push(...own);
      if (own?.length) kw.abilities = kw.abilities!.filter((a) => !own.includes(a));
    }
    return result;
  }

  private blockInOtherWords(block: string[], ctx: ParseContext, env: ParseContext, add: (line: string, abilities: AbilityNode[], keywords: KeywordInstance[]) => void): boolean {
    const quotes: string[] = [];
    const [header, ...bullets] = block.map((l, n) => {
      const masked = setAsideQuotes(stripReminder(l), quotes);
      return normaliseSelf(n === 0 && !masked.startsWith('Visit — ') ? stripAbilityWord(masked) : masked, env).replace(/[‘’]/g, "'");
    });
    const grammar = envOf(quotes.length ? { ...env, quotes } : env);
    for (const [re, words] of grammar ? BLOCKS : []) {
      const m = re.exec(header!);
      const made = m && words(m, bullets, grammar!);
      if (!made) continue;
      const text = block.join('\n');
      const read = (Array.isArray(made) ? made : [made]).map((one): AbilityNode | null => {
        const r = this.parse(putQuotesBack(one.text, quotes), ctx);
        const [ability] = r.abilities;
        if (r.unparsed.length || r.manualKeywords.length || r.keywords.length || r.abilities.length !== 1 || byHand(r.abilities).length) return null;
        if ((ability as { modes?: ModeChoice }).modes?.options.some((o) => o.manual) || one.add?.(ability!) === false) return null;
        return { ...ability!, text };
      });
      if (!read.every((a) => a !== null)) continue;
      add(text, read, []);
      return true;
    }
    return false;
  }

  /** One ability's lines (a modal block has several) through the grammar rules. */
  private parseBlock(block: string[], env: ParseContext, original = block.join('\n'), byHand = false): AbilityNode | null {
    // Quoted abilities are set aside as QUOTED_n, so sentence and list splitting don't look inside
    // them and the card's name inside them isn't taken for "~" (see grammar/quoted.ts).
    const quotes: string[] = [];
    const masked = block.map((l) => setAsideQuotes(l, quotes));
    const normalised = masked
      .map((l, n) => normaliseSelf(n === 0 ? stripAbilityWord(l) : l, env).replace(/[‘’]/g, "'"))
      // Elenda, Saint of Dusk: "~ gets an additional +5/+5 as long as …" — more of the same, added on.
      .map((l) => l.replace(/\b(gets?) an additional ([+-]\d+\/[+-]\d+)/g, '$1 $2'))
      // Undermountain Adventurer: "add six {G} instead"
      .map((l) => l.replace(/\badd (two|three|four|five|six|seven) (\{[WUBRGC]\}) instead\b/, (_m, n: string, x: string) => `add ${x.repeat(['two', 'three', 'four', 'five', 'six', 'seven'].indexOf(n) + 2)} instead`))
      // Death's Approach: "Enchanted creature gets -X/-X, where X is the number of creature cards in its controller's
      // graveyard." — the same as "-1/-1 for each creature card in its controller's graveyard".
      .map((l) => l.replace(/^((?:Enchanted|Equipped) creature) gets ([+-])X\/([+-])(X|0), where X is the number of ((?:[a-z]+ )*)cards in its controller's (graveyard|hand)\.$/, (_m, who: string, ps: string, ts: string, t: string, kind: string, zone: string) => `${who} gets ${ps}1/${ts}${t === 'X' ? '1' : '0'} for each ${kind}card in its controller's ${zone}.`))
      // Ordeal of Purphoros: "When you sacrifice this Aura, it deals 3 damage to any target." — the Aura does.
      .map((l) => l.replace(/^(When you sacrifice (this Aura|this enchantment|this artifact|~)), it deals /, '$1, $2 deals '))
      // Mongrel Pack: "When this creature dies during combat, …" — dying in the combat phase.
      .map((l) => l.replace(/^When (this creature|~) dies during combat, /, 'When $1 dies, if it died during combat, '))
      // Ravaging Riftwurm: "If this creature was kicked, it enters with three additional time counters on it." — added to
      // the ones vanishing gives it (each replacement adds its own, CR 614.1c).
      .map((l) => l.replace(/^(If (?:this creature|~) was kicked, it enters with (?:an?|one|two|three|four|five)) additional /, '$1 '))
      // Fallaji Wayfarer: "~ is all colors. This ability doesn't affect its color identity." — color identity is the deck's
      // business (CR 903.4), already set from the card.
      .map((l) => l.replace(/\. This ability doesn't affect its color identity\.$/, '.'))
      // Siege Dragon: "Whenever this creature attacks, if defending player controls no Walls, it deals 2 damage to each creature
      // without flying that player controls." — the defending player.
      .map((l) => l.replace(/^(Whenever (?:this creature|~) attacks, if defending player [^,]+, [^.]+?) that player controls\.$/, '$1 defending player controls.'))
      // Hedron Matrix: "Equipped creature gets +X/+X, where X is its mana value." — the equipped creature's.
      .map((l) => l.replace(/^(Equipped|Enchanted) creature gets \+X\/\+X, where X is its mana value\.$/, (_m, w: string) => `${w} creature gets +X/+X, where X is ${w.toLowerCase()} creature's mana value.`))
      // Earth Surge: "Each land gets +2/+2 as long as it's a creature." — each land creature (CR 613.4c after layer 4).
      .map((l) => l.replace(/^Each (land|artifact) gets ([+-]\d+\/[+-]\d+) as long as it's a creature\.$/, 'Each $1 creature gets $2.'))
      // Sawblade Skinripper: "if you sacrificed one or more permanents this turn, this creature deals that much damage" — as many
      // as were sacrificed.
      .map((l) => l.replace(/^(At the beginning of your end step, if you sacrificed one or more (permanent|creature)s this turn, (?:this creature|~) deals) that much damage /, '$1 damage equal to the number of $2s you sacrificed this turn '))
      // Rushblade Commander: "Warriors your team controls have haste." — in a game without teams, your team is just you
      // (as Surge's "you or one of your teammates").
      .map((l) => l.replace(/\byour team (controls|gained)\b/g, (_m, v: string) => (v === 'controls' ? 'you control' : 'you gained')))
      // Runic Repetition: "Return target exiled card with flashback you own to your hand."; Rootcoil Creeper: "… target card
      // with flashback you own from exile to your hand."
      .map((l) => l.replace(/\btarget exiled (cards?(?: with [a-z]+)?) you own\b/g, 'target $1 you own in exile').replace(/\b(target cards?(?: with [a-z]+)? you own) from exile (to your hand)\b/g, '$1 in exile $2'))
      // Vengevine: "Whenever you cast a spell, if it's the second creature spell you cast this turn, …" — the same as "Whenever
      // you cast your second creature spell each turn" (the spell stays the second one).
      .map((l) => l.replace(/^Whenever you cast a spell, if it's the (first|second|third) ([a-z]+) spell you cast this turn, /, 'Whenever you cast your $1 $2 spell each turn, '))
      // Soul Tithe: "At the beginning of the upkeep of enchanted permanent's controller, that player sacrifices it unless they pay
      // {X}, where X is its mana value." — "it" is the enchanted permanent.
      .map((l) => l.replace(/^(At the beginning of the upkeep of enchanted permanent's controller, that player sacrifices) it unless they pay \{X\}, where X is its mana value\.$/, "$1 that permanent unless they pay {X}, where X is that permanent's mana value."))
      // Hurkyl's Final Meditation: "During turns other than yours, this spell costs {3} more to cast."
      .map((l) => l.replace(/^During turns other than yours, (this spell|~) costs (\{\d+\}) (more|less) to cast\.$/, "This spell costs $2 $3 to cast if it's not your turn."))
      // Captain America, Liberator: "for each Equipment attached to him" — the character itself.
      .map((l) => l.replace(/\b(for each (?:Equipment|Aura) attached to) (?:him|her)\b/g, '$1 ~'))
      // Strategic Betrayal: "Target opponent exiles a creature they control and their graveyard."
      .map((l) => l.replace(/^(Target (?:player|opponent) exiles an? [a-z]+ they control) and their graveyard\.$/, "$1. Then exile that player's graveyard."))
      // Tombfire: "Target player exiles all cards with flashback from their graveyard." — those in that player's graveyard.
      .map((l) => l.replace(/^Target (player|opponent) exiles all (.+?) from their graveyard\.$/, "Exile all $2 from target $1's graveyard."))
      // Nullmage Advocate: "Return two target cards from an opponent's graveyard to their hand." — that opponent's, the cards'
      // owner's.
      .map((l) => l.replace(/\b(target cards? from an opponent's graveyard) to their hand\b/g, "$1 to their owner's hand"))
      // Ivory Gargoyle: "return it … at the beginning of the next end step and you skip your next draw step." — the skip
      // as the trigger resolves, whether or not it returns (2008-10-01 ruling).
      .map((l) => l.replace(/^(When (?:this creature|~) dies, return it to the battlefield under its owner's control at the beginning of the next end step) and you skip your next draw step\.$/, '$1. You skip your next draw step.'))
      .join('\n');
    original = original.replace(` ${PARAGRAPH} `, ' ');
    const ctx = { ...env, ...(quotes.length ? { quotes } : {}), printed: original };
    const read = (): AbilityNode | null => {
      for (const rule of this.rules) {
        const node = rule.parse(normalised, original, ctx);
        if (node && !exiledCostMissing(node)) return settleOther(node, env.typeLine);
      }
      return null;
    };
    // As written first, by the readers that each know their own cards' wordings; a line none of them reads is read
    // again with the shared readers of what modifies an effect or a static ability (how long, "if", "unless").
    // `byHand`: the last reading of a line nothing else read — with one sentence the player can carry out left to
    // them (a `manual` step), or the whole effect of a triggered ability whose trigger reads.
    // (Each reading sets both switches: a line read inside another — a quoted ability — starts over as written.)
    if (byHand) return readingModifiers(true, () => readingByHand(true, read));
    return readingByHand(false, () => readingModifiers(false, read) ?? readingModifiers(true, read));
  }

  /**
   * The keyword instances a line of keywords stands for ("Flying, prowess", "Equip {2}", "Enchant creature you
   * control"), each complete — the one place a keyword instance is built from text. A keyword the engine applies itself
   * is its id and parameters; one it knows only through its definition in CR 702 (prowess, cycling, equip) carries that
   * definition's abilities; an Aura's "Enchant …" says what it can be attached to. Null if the line isn't keywords.
   * (Whether the engine can run each is `keywordSupported`: one it can't is a line players resolve.)
   */
  keywordsOf(line: string, env: ParseContext): KeywordInstance[] | null {
    const kws = this.keywords.parseLine(line);
    if (!kws) return null;
    for (const kw of kws) {
      // Mothers Yamazaki: "Partner with itself".
      if (kw.id === 'partner_with' && kw.text === 'itself') kw.text = env.faceName;
      // CR 702.5a / CR 303.4a: what an Aura can enchant is also what the Aura spell targets.
      if (kw.id === 'enchant' && kw.text) {
        if (kw.text === 'player' || kw.text === 'opponent') kw.player = kw.text === 'player' ? 'any' : 'opponent';
        else {
          const pf = parseFilter(kw.text, new Binder(env as GrammarEnv));
          if (pf && !pf.plural) kw.filter = pf.filter;
        }
      }
      const abilities = this.expandKeyword(kw, env);
      if (abilities) kw.abilities = abilities;
      // A keyword known only from its definition is one only where that definition reads.
      else if (this.keywords.isLearned(kw.id)) return null;
    }
    return kws;
  }

  /**
   * A keyword the rules don't define yet — a set being previewed — read from the reminder text printed with it, which
   * says what it does in a card's words: "Beam me up {3}{G} (You may cast this card from your graveyard for {3}{G} if you
   * also return a creature you control to its owner's hand. Then exile this spell.)" Only a line that is a name, with a
   * number or a mana cost, that no rule (CR 702) and no list here knows; the keyword is then its abilities, as one read
   * from the rules is. When the rules define it, the rule is read instead and this never runs for it.
   */
  private keywordFromReminder(line: string, reminder: { text: string }[] | undefined, env: ParseContext): KeywordInstance | null {
    const m = reminder?.length === 1 ? /^([A-Z][A-Za-z'-]*(?: [a-z][A-Za-z'-]*){0,3})(?: (\d+|X))?(?:(?: |—)((?:\{[^}]+\})+))?$/.exec(line) : null;
    if (!m || !reminder) return null;
    const name = m[1]!.toLowerCase();
    const id = name.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    // (Nor a variant of a keyword the rules have: "artifact landcycling", "equip worthy" — the rule says what those do.)
    if (KEYWORD_DEFINITIONS[id] || this.keywords.all.some((k) => k.id === id || k.name === name) || RULES_KEYWORDS.some((k) => name === k || name.endsWith(k) || name.startsWith(`${k} `))) return null;
    // The reminder as one ability, or each of its sentences as one.
    const text = reminder[0]!.text;
    const whole = this.parseBlock([text], env, line);
    const sentences = whole ? [] : (text.match(/[^.]+\.(?:"|\))?/g)?.map((s) => s.trim()) ?? []);
    const abilities = whole ? [whole] : sentences.length > 1 && sentences.join(' ') === text ? sentences.map((s) => this.parseBlock([s], env, line)) : [];
    if (!abilities.length || !abilities.every((a): a is AbilityNode => Boolean(a))) return null;
    for (const a of abilities) {
      a.text = line;
      // The option is named after its keyword, as one read from the rules is ("if its evoke cost was paid").
      if (a.kind === 'static' && a.effect.type === 'cast_option') a.effect.id = id;
    }
    return { id, ...(m[2] ? (m[2] === 'X' ? { text: 'X' } : { n: Number(m[2]) }) : {}), ...(m[3] ? { cost: m[3] } : {}), abilities };
  }

  /**
   * A keyword's abilities, compiled from its definition in CR 702 (e.g. prowess, 702.108a)
   * with the same grammar as card text. Null when any part of the definition doesn't parse.
   */
  private expandKeyword(kw: KeywordInstance, env: ParseContext): AbilityNode[] | null {
    // The CR names some keywords with their connecting word ("Affinity for [text]", CR 702.41a).
    // Awaken's second sentence is conditional as a whole; it's compiled with the spell instead (see parse()).
    if (kw.id === 'awaken') return null;
    // CR 702.95a: soulbond — "When this creature enters, if you control both this creature and another creature and both
    // are unpaired, you may pair this creature with another unpaired creature you control …" and "Whenever another creature
    // you control enters, if you control both it and this creature and both are unpaired, you may pair this creature with
    // it …".
    if (kw.id === 'soulbond') {
      return [
        { kind: 'triggered', text: 'Soulbond', trigger: { type: 'enters', subject: { ref: 'self' } }, condition: { type: 'paired', not: true }, effects: [{ type: 'soulbond_pair' }] },
        {
          kind: 'triggered',
          text: 'Soulbond',
          trigger: { type: 'enters', subject: { ref: 'all', filter: { types: ['Creature'], controller: 'you', other: true } } },
          condition: { type: 'paired', not: true },
          effects: [{ type: 'soulbond_pair', with: { ref: 'trigger_object' } }],
        },
      ] as AbilityNode[];
    }
    const def: KeywordDefinition | undefined = EXTRA_DEFINITIONS[kw.id] ?? KEYWORD_DEFINITIONS[kw.id] ?? KEYWORD_DEFINITIONS[`${kw.id}_for`];
    if (!def) return null;
    const printed = keywordText(def.pattern, kw);
    if (printed === null) return null;
    // CR 702.131a–b: what some keywords mean on an instant or sorcery spell is said apart (ascend: a spell ability).
    const meaning = def.spell && /\b(?:Instant|Sorcery)\b/.test(env.typeLine) ? def.spell.meaning : def.meaning;
    if (!meaning.length) return null;
    const out: AbilityNode[] = [];
    for (const sentence of meaning) {
      // The CR quotes granted abilities with ‘…’; card text uses "…".
      const text = keywordText(sentence, kw)?.replace(/‘([^’']*)['’]/g, '"$1"') ?? null;
      const node = text === null ? null : this.parseBlock([text], env, printed);
      if (!node) return null;
      if (def.zone && (node.kind === 'activated' || (node.kind === 'triggered' && kw.id === 'recover'))) node.zone = def.zone;
      // "Evoke [cost]": the option is named after its keyword, for "if its evoke cost was paid".
      if (node.kind === 'static' && node.effect.type === 'cast_option') node.effect.id = kw.id;
      out.push(node);
    }
    return out;
  }
}

/**
 * Keywords whose CR definition is one of several in a rule: CR 702.124j "Partner with [name]" — the deck
 * rule does nothing in a game; the other ability is this trigger.
 */
const EXTRA_DEFINITIONS: Record<string, KeywordDefinition> = {
  // CR 702.125a: "Undaunted means 'This spell costs {1} less to cast for each opponent you have.'"
  undaunted: { rule: '702.125a', pattern: 'Undaunted', meaning: ['This spell costs {1} less to cast for each opponent you have.'] },
  // CR 702.176a, in words the grammar reads ("this permanent's impending cost" is "its impending cost").
  impending: {
    rule: '702.176a',
    pattern: 'Impending N—[cost]',
    meaning: [
      "You may choose to pay [cost] rather than pay this spell's mana cost.",
      'If its impending cost was paid, it enters with N time counters on it.',
      "As long as its impending cost was paid and this creature has a time counter on it, this creature isn't a creature.",
      'At the beginning of your end step, if its impending cost was paid and this creature has a time counter on it, remove a time counter from this creature.',
    ],
  },
  // CR 702.151a: two activated abilities, quoted in one sentence of the rule.
  reconfigure: {
    rule: '702.151a',
    pattern: 'Reconfigure [cost]',
    meaning: [
      '[cost]: Attach this permanent to another target creature you control. Activate only as a sorcery.',
      '[cost]: Unattach this permanent. Activate only if this permanent is attached to a creature and only as a sorcery.',
    ],
  },
  aura_swap: {
    rule: '702.65a',
    pattern: 'Aura swap [cost]',
    meaning: ['[cost]: You may exchange this permanent with an Aura card in your hand.'],
  },
  casualty: {
    rule: '702.153a',
    pattern: 'Casualty N',
    meaning: [
      'As an additional cost to cast this spell, you may sacrifice a creature with power N or greater.',
      'When you cast this spell, if a casualty cost was paid for it, copy it. If the spell has any targets, you may choose new targets for the copy.',
    ],
  },
  partner_with: {
    rule: '702.124j',
    pattern: 'Partner with [text]',
    meaning: ['When this permanent enters, target player may search their library for a card named [text], reveal it, put it into their hand, then shuffle.'],
  },
};

/** Fills a definition's parameters ("N", "[cost]", "[type]", "[quality]") from a keyword instance. */
/**
 * "pays [cost]" with a cost that isn't mana reads as a verb: "pays 3 life", "pays {2} and 2 life",
 * "discards a card", "sacrifices a creature" (ward, CR 702.21a).
 */
function paysCost(cost: string): string | null {
  if (/^(\{[^}]+\})+$/.test(cost)) return `pays ${cost}`;
  const life = /^(?:((?:\{[^}]+\})+), )?[Pp]ay (\d+) life$/.exec(cost);
  if (life) return life[1] ? `pays ${life[1]} and ${life[2]} life` : `pays ${life[2]} life`;
  // (CR 701.67a.)
  const bend = /^Waterbend (\{\d+\})$/.exec(cost);
  if (bend) return `waterbends ${bend[1]}`;
  const verb = /^(Discard|Sacrifice) (an? .+|one .+|two .+|three .+)$/.exec(cost);
  // "Ward—Discard a card or pay {2}."
  if (verb) return `${verb[1]!.toLowerCase()}s ${verb[2]!.replace(/ or pay /, ' or pays ')}`;
  // "Ward—Pay life equal to this creature's power.", "Ward—Get five poison counters.", "Ward—Blight 2.", "Ward—Collect evidence 4."
  const other = /^(Pay|Get|Blight|Collect) (life equal to .+|\w+ poison counters|\d+|evidence \d+)$/.exec(cost);
  if (other) return `${other[1]!.toLowerCase()}s ${other[2]}`;
  return null;
}

function keywordText(template: string, kw: KeywordInstance): string | null {
  let ok = true;
  const out = template
    // (After "you may sacrifice a creature for each age counter on it", "it" would be that creature.)
    .replace(/If you don't, sacrifice it\.$/, "If you don't, sacrifice this permanent.")
    .replace(/pays \[cost\]/g, () => (kw.cost ? (paysCost(kw.cost) ?? ((ok = false), '')) : ((ok = false), '')))
    // "you may pay [cost] for each age counter" with "Pay 1 life" (cumulative upkeep).
    .replace(/\bpay \[cost\]/g, (m) => {
      const life = kw.cost ? /^[Pp]ay (\d+ life|half your life, rounded up)$/.exec(kw.cost) : null;
      if (life) return `pay ${life[1]}`;
      // Infernal Darkness.
      const both = kw.cost ? /^[Pp]ay ((?:\{[^}]+\})+) and (\d+) life$/.exec(kw.cost) : null;
      if (both) return `pay ${both[1]} and ${both[2]} life`;
      // "Cumulative upkeep {U} or {B}": either, each time.
      const either = kw.cost ? /^\{([WUBRG])\} or \{([WUBRG])\}$/.exec(kw.cost) : null;
      if (either) return `pay {${either[1]}/${either[2]}}`;
      // "Cumulative upkeep—Sacrifice a creature.", "Echo—Discard a card.", "Cumulative upkeep—An opponent gains 1 life."
      const doing = kw.cost && (kw.id === 'cumulative_upkeep' || kw.id === 'echo') ? /^(?:(Sacrifice|Discard|Exile|Draw|Put|Add|Gain control|Have|Flip) .+|An opponent gains (\d+) life)$/.exec(kw.cost.replace(/\.$/, '')) : null;
      if (doing) return doing[1] ? doing[0]!.replace(/^\w/, (c) => c.toLowerCase()) : `have an opponent gain ${doing[2]} life`;
      return m;
    })
    .replace(/\[(cost|Cost)\]/g, () => kw.cost ?? ((ok = false), ''))
    .replace(/\[(type|Type)\]/g, (_m, t: string) => {
      if (!kw.text) return ((ok = false), '');
      // "plains" → "Plains" (a subtype), "basic land" stays as it is.
      const words = kw.text.split(' ').map((w) => (subtypeOf(capitalise(w)) ? capitalise(w) : w)).join(' ');
      return t === 'Type' ? capitalise(words) : words;
    })
    .replace(/\[quality\]/g, () => kw.text ?? ((ok = false), ''))
    // "for each [text]" reads the plural keyword text ("Affinity for artifacts") as one: "for each artifact".
    .replace(/for each \[text\]/g, () => (kw.text ? `for each ${singular(kw.text)}` : ((ok = false), '')))
    .replace(/\[text\]/g, () => kw.text ?? ((ok = false), ''))
    .replace(/\bN\b/g, () => (kw.n !== undefined ? String(kw.n) : kw.text === 'X' ? 'X' : ((ok = false), '')));
  return ok ? out : null;
}

/** "artifacts" → "artifact", "Plains" → "Plains", "Equipment" → "Equipment" (the last word only). */
function singular(text: string): string {
  const words = text.split(' ');
  const last = words[words.length - 1]!;
  const type = TYPE_NOUNS[last.toLowerCase()];
  const sub = subtypeOf(capitalise(last));
  words[words.length - 1] = type ? type.toLowerCase() : sub ?? last.replace(/s$/, '');
  return words.join(' ');
}

export { stripReminder };

/** "Landfall — Whenever…" → "Whenever…". Ability words have no rules meaning (CR 207.2c). */
export function stripAbilityWord(line: string): string {
  // Flavor words too: "10,000 Needles —", "Brand-new Sky —", "Exterminate! —".
  // "Do You Like Squirrels? —", "In You, All Things Are Possible —", "Nitro-9 —", "Pavitr's Sevā —".
  const m = /^((?:\d[\d,]* )?\p{Lu}[\p{L}'’\-!?.,\d ]{0,40}?(?: \d+)?) — (.+)$/u.exec(line);
  if (!m) return line;
  // "Choose one —" is a modal spell, not an ability word; "II —" is a Saga's chapter symbol (CR 714.2); exhaust and
  // power-up are keywords (CR 702.177a, 702.193a).
  if (/^Choose\b/.test(m[1]!) || /^[IVX]+(?:, [IVX]+)*$/.test(m[1]!) || /^(?:Exhaust|Power-up)$/.test(m[1]!)) return line;
  return m[2]!;
}

const SELF_NOUNS =
  'creature|land|artifact|enchantment|planeswalker|battle|spell|card|permanent|aura|equipment|vehicle|token|saga|class|case|room|siege|spacecraft|planet|fortification';

const TITLES = new Set(['The', 'Lord', 'Lady', 'Captain', 'King', 'Queen', 'General', 'Sir', 'Saint', 'Mother', 'Father', 'Doctor', 'Professor', 'Agent', 'Ambassador', 'Prince', 'Princess', 'Grand', 'High', 'Old', 'Young', 'Great', 'Elder', 'Master', 'Commander', 'Baron', 'Count', 'Duke', 'Sister', 'Brother', 'Uncle', 'Aunt', 'Mister', 'Miss', 'Admiral', 'Chief', 'Emperor', 'Empress']);
function firstName(name: string): string | undefined {
  if (name.includes(',') || name.includes(' // ')) return undefined;
  // (Any capital: "Óin the Brave" → "Óin".)
  const m = /^(\p{Lu}[\p{L}'’-]{2,}) (?:of |the |\p{Lu})/u.exec(name);
  const w = m?.[1];
  if (!w || TITLES.has(w) || /['’]s$/.test(w)) return undefined;
  // A creature type or card type word is more likely the type than the card ("Goblin …").
  if ((SUBTYPES.creature as readonly string[]).includes(w) || TYPE_NOUNS[w.toLowerCase()]) return undefined;
  return w;
}

/** Keyword actions that name a character ("empower Jace", CR 701.71): there the name isn't the card speaking of itself. */
const NAMED_ACTIONS = Object.values(ACTION_DEFINITIONS)
  .map((d) => d.pattern.replace(/ (?:N|\[[^\]]+\])$/, ''))
  .filter((p) => /\s\p{Lu}/u.test(p));
const NAMED_ACTION = NAMED_ACTIONS.length ? new RegExp(`\\b(?:${NAMED_ACTIONS.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'gi') : null;

export function normaliseSelf(line: string, ctx: ParseContext): string {
  // Jace, Reality Sculptor: "+1: Empower Jace X, …" — the action's own name is set aside while the card's is replaced.
  const held: string[] = [];
  let out = NAMED_ACTION ? line.replace(NAMED_ACTION, (m) => `\u0003${held.push(m) - 1}\u0003`) : line;
  // A legendary card may call itself by the first word of its name: "Barrowin of Clan Undurr" → "Barrowin",
  // "Acererak the Archlich" → "Acererak", "Ajani Vengeant" → "Ajani" (not a title or a type word).
  const legendary = /\bLegendary\b/.test(ctx.typeLine);
  const ofName = legendary ? firstName(ctx.faceName) : undefined;
  // "Rosie Cotton of South Lane" → "Rosie Cotton"; "Tor Wauki the Younger" → "Tor Wauki".
  const beforeOf = legendary && !ctx.faceName.includes(',') ? /^([A-Z][\p{L}'’-]+ [A-Z][\p{L}'’-]+|[A-Z][\p{L}'’-]+(?= and the )) (?:of|the|and the) [A-Z]/u.exec(ctx.faceName)?.[1] : undefined;
  // "Captain Kathryn Janeway" → "Captain Janeway"; "Dr. Beverly Crusher" → "Dr. Crusher".
  const ranked = legendary ? /^([A-Z][a-z]+\.?) (?:["“]?[A-Z][\p{L}'’.-]*["”]? )+([A-Z][\p{L}'’-]+)$/u.exec(shortName(ctx.faceName)) : null;
  // "King Darien XLVIII" → "King Darien".
  const numbered = legendary ? /^(.+) [IVXLC]{2,}$/.exec(ctx.faceName)?.[1] : undefined;
  const names = new Set([ctx.faceName, ctx.cardName, shortName(ctx.faceName), ...(ranked ? [`${ranked[1]} ${ranked[2]}`] : []), ...(ofName ? [ofName] : []), ...(beforeOf ? [beforeOf] : []), ...(numbered ? [numbered] : [])].filter((n) => n.length > 1));
  // Longest first so "Kinnan, Bonder Prodigy" is replaced before "Kinnan".
  // (Not inside another card's name: Nissa Revane's "a card named Nissa's Chosen", Kookus's "a creature named Keeper of Kookus",
  // Mishra's "its name is Mishra's Warform".)
  // (Nor a creature type a one-word name shares: Aurochs's "for each other attacking Aurochs", "an Aurochs card".)
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    const asType = /^[A-Z][a-z]+$/.test(name) ? '(?<!\\b(?:other|attacking|blocking|each|an?|another|non-) )' : '';
    // (The card Exile's own "Exile target …" is what to do, not who does it.)
    const asVerb = /^[A-Z][a-z]+$/.test(name) ? '(?! target )' : '';
    out = out.replace(new RegExp(`(?<![\\w'])(?<!\\b[A-Z][a-z]+ of )${asType}${escapeRegExp(name)}(?![\\w])${asVerb}(?!['’]s [A-Z][a-z]+(?![a-z]* (?:creature|card|token|permanent)s?\\b))`, 'g'), '~');
  }
  // (A pair: "Whenever Aang and La attack, …")
  // "this creature", "this Aura", "this Equipment" (the subtype words are capitalised).
  out = out.replace(new RegExp(`\\b[Tt]his (?:${SELF_NOUNS})\\b`, 'gi'), '~');
  // CR 301.6: a Fortification is attached to a land as an Equipment is to a creature; "enchanted land" is said of what something is attached to.
  if (/\bFortification\b/.test(ctx.typeLine)) out = out.replace(/\b([Ff])ortified land\b/g, (_m, f: string) => `${f === 'F' ? 'E' : 'e'}nchanted land`);
  // Falcon and Redwing: a pair's name takes plural verbs ("Whenever ~ deal combat damage", "~ attack") — the same as "deals".
  if (/ (?:and|&) /.test(ctx.faceName)) out = out.replace(/(^|[ ,(])~ (deal|attack|enter|die|block|leave|get|gain|have|become)(?=[ ,])/g, (_m, pre: string, verb: string) => `${pre}~ ${verb === 'have' ? 'has' : `${verb}s`}`).replace(/(~ (?:enters|attacks|blocks)) or (attack|block|die)\b/g, '$1 or $2s');
  // Blood for the Blood God!: "… Exile Blood for the Blood God!" — the name's "!" ended the sentence.
  if (/~$/.test(out) && [...names].some((n) => n.endsWith('!'))) out += '.';
  // CR 701.28a: converting is turning over, by the same rules as transforming.
  if (/\bconvert(?:s|ed)?\b/i.test(out)) out = out.replace(/\b([Cc])onvert(s|ed)?\b(?! mana)/g, (_m, c: string, s?: string) => `${c === 'C' ? 'T' : 't'}ransform${s ?? ''}`);
  return held.length ? out.replace(/\u0003(\d+)\u0003/g, (_m, i: string) => held[Number(i)]!) : out;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Shared default registry; plugins can construct their own and add rules/keywords. */
export const defaultRegistry = new ParserRegistry();

/** Food Chain: "the exiled creature's mana value" is about an exile cost — an ability without one can't read it. */
function exiledCostMissing(node: AbilityNode): boolean {
  if (!JSON.stringify(node).includes('"cost":"exiled"')) return false;
  return !(node.kind === 'activated' && node.cost.other?.some((c) => c.type === 'exile_cards' && c.from === 'battlefield'));
}

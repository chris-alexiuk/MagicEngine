import { cards } from './whole.js';
import { PARAGRAPH, twoWays } from './instead.js';
import { dieTrigger } from './dice.js';
import { copyTrigger } from './copying.js';
import { moreTriggers, type ParsedTrigger } from './trigger-words.js';
import type {
  AmountExpr,
  AttackTaxNode,
  CastProhibitionNode,
  CastOptionNode,
  AbilityNode,
  ActivatedAbility,
  Amount,
  ConditionNode,
  AsEntersNode,
  Color,
  ContinuousEffectNode,
  DamageFilter,
  Cost,
  CostModifierNode,
  QuantityReplacementNode,
  TriggerExtraNode,
  AddManaEffect,
  ExileInsteadNode,
  FaceDef,
  KeywordInstance,
  ManaSpend,
  ObjectFilter,
  PlayerRule,
  PlayerRuleNode,
  RedirectDamageNode,
  EffectNode,
  ModeChoice,
  Program,
  Ref,
  RuleFlag,
  SpellAbility,
  StaticAbility,
  StaticPreventionNode,
  TriggerNode,
  TriggeredAbility,
  TargetsFilter,
} from '@mtg/schema';
import { CONDITIONAL_STATICS, qualitiesRead, readQuality, splitQualities, SUBTYPES } from '@mtg/schema';
import type { GrammarRule } from '../parser.js';
import { combinationColors, parseManaProduction } from '../rules/mana.js';
import { attempt, Binder, type GrammarEnv } from './binder.js';
import { bindX, parseCount, parseForEach, scaleBy } from './amounts.js';
import { parseCombatRule } from './combat.js';
import { conditionSubject, parseCondition } from './conditions.js';
import { parseCopyCandidates, parseCopyExcept, parseCopyExceptLoosely } from './copies.js';
import { byHandOn, modifiersOn, nameChosen, parseCastBan, parseEffectText, parseManaSpend, readingModifiers, splitSentences, typeChosen } from './effects.js';
import { keywordIds, parseFilter, parseKeywordList, parseObjectRef } from './nouns.js';
import { asAnnounced, costItem } from './paying.js';
import { COLOR_WORDS, isSubtype, NUMBER_WORDS, parseAmount, parsePT, subtypeOf, TYPE_NOUNS } from './words.js';
import { DESIGNATION_RULE } from '../designations.js';

/** The grammar rules need the keyword registry; the parser passes it in the context. */
export function envOf(ctx: Parameters<GrammarRule['parse']>[2]): GrammarEnv | null {
  return ctx.keywords ? (ctx as GrammarEnv) : null;
}

// ---------------------------------------------------------------------------
// Programs: effect text, possibly modal
// ---------------------------------------------------------------------------

const MODAL_HEADER = /^choose (one|two|three|four|five|one or both|one or more|any number|up to one|up to two)(?: —$|( that hasn['’]t been chosen( this turn)?)(?: —|\.)$)/i;

function modeCount(word: string, options: number): { min: number; max: number } {
  switch (word.toLowerCase()) {
    case 'one': return { min: 1, max: 1 };
    case 'two': return { min: 2, max: 2 };
    case 'three': return { min: 3, max: 3 };
    case 'four': return { min: 4, max: 4 };
    case 'five': return { min: 5, max: 5 };
    case 'one or both': return { min: 1, max: 2 };
    case 'one or more': return { min: 1, max: options };
    // CR 700.2: "choose up to one —" allows choosing none.
    case 'up to one': return { min: 0, max: 1 };
    case 'up to two': return { min: 0, max: 2 };
    default: return { min: 0, max: options }; // "any number"
  }
}

/**
 * Effect text → program. "Choose one —\n• A.\n• B." becomes a modal program whose
 * modes keep their own targets (CR 700.2c).
 */
export function parseProgram(text: string, b: Binder): Program | null {
  const program = parseProgramText(text, b);
  // "target creature with mana value X or less": only where X is announced (CR 107.3a).
  if (program && !b.xAllowed && /"n":"X"|"maxTotalMV":"X"/.test(JSON.stringify([program.targets ?? [], program.modes ?? null]))) return null;
  return program && !b.unsupported && !countsEachTarget(program, b) ? program : null;
}

/**
 * Singularity Rupture: "any number of target players each mill half their library" — each of them counts their own;
 * a count of "their" cards with several target players would add them up, so such text is left to players.
 */
function countsEachTarget(program: Program, b: Binder): boolean {
  const many = b.targets.flatMap((t, i) => (t.what === 'player' && (t.count ?? 1) > 1 ? [i] : []));
  if (!many.length) return false;
  const json = JSON.stringify(program.effects);
  return many.some((i) => json.includes(`"player":{"ref":"target","index":${i}}`));
}

function parseProgramText(text: string, b: Binder): Program | null {
  const [head, ...bullets] = text.split('\n');
  // "Choose one. If you control a commander as you cast this spell, you may choose both instead."
  const bonus =
    /^Choose (one|two)\. If (.+?)(?: as you cast ~)?, you may choose (both|any number|two|three) instead\.$/i.exec(head!.trim()) ??
    // Captain James T. Kirk: "choose one. If you have no cards in hand, choose one or more instead."
    /^Choose (one)\. If (.+?)(?: as you cast ~)?, choose (one or more) instead\.$/i.exec(head!.trim()) ??
    // CR 702.194b: "Choose one. If this spell was cast using teamwork, choose both instead."
    /^Choose (one|two)\. If ~ (was cast using teamwork), choose (both|any number|three) instead\.$/.exec(head!.trim()) ??
    // Pyrrhic Strike: "Choose one. If this spell's additional cost was paid, choose both instead."
    /^Choose (one|two)\. If (~'s additional cost was paid), choose (both|any number|three) instead\.$/.exec(head!.trim()) ??
    // Inscription of Abundance: "Choose one. If this spell was kicked, choose any number instead."
    /^Choose (one|two)\. If (~ was kicked), choose (both|any number|three) instead\.$/.exec(head!.trim()) ??
    // Prophetic Titan, Depth Defiler.
    /^Choose (one)\. If (.+?), choose (both) instead\.$/i.exec(head!.trim());
  if (bonus) {
    const cond = bonus[2] === 'was cast using teamwork' ? ({ type: 'paid', cost: 'teamwork' } as ConditionNode) : parseCondition(bonus[2]!, b);
    const inner = cond && parseProgram([`Choose ${bonus[1]} —`, ...bullets].join('\n'), b);
    if (!cond || !inner?.modes) return null;
    const max = bonus[3] === 'both' || bonus[3] === 'two' ? 2 : bonus[3] === 'three' ? 3 : inner.modes.options.length;
    return { ...inner, modes: { ...inner.modes, bonus: { condition: cond, max, ...(/, you may choose /.test(head!) || ['any number', 'one or more'].includes(bonus[3]!) ? {} : { exact: true as const }) } } };
  }
  // CR 706.3: a die roll and its results table ("1—9 | Draw a card.", "20 | …"), all one ability (CR 706.3b).
  const ROW = /^(\d+)(?:—(\d+)|(\+))? \| (.+)$/;
  if (bullets.length && bullets.every((l) => ROW.test(l))) {
    const top = parseProgram(head!, b);
    const roll = top?.effects[top.effects.length - 1];
    if (!top || top.modes || roll?.type !== 'roll_die') return null;
    const table: { min: number; max: number; effects: EffectNode[] }[] = [];
    // Only one row happens: Contraband Livestock's "its controller" is the exiled creature's in every row, not that of the
    // token an earlier row would have made.
    const { it, other, player, named } = b;
    for (const row of bullets) {
      Object.assign(b, { it, other, player, named });
      const m = ROW.exec(row)!;
      // Swarming Goblins: "20 | Create three of those tokens." — the first row's; Treasure Chest: "1 | Trapped! — You lose 3 life."
      const those = /^Create (two|three|four|five) of those tokens\.$/.exec(m[4]!);
      const made = those && table[0]?.effects.length === 1 && table[0].effects[0]!.type === 'create_token' ? table[0].effects[0]! : null;
      const effects = made ? [{ ...made, amount: parseAmount(those![1]!)! }] : parseEffectText(m[4]!.replace(/^[A-Z][a-z]+! — /, ''), b);
      if (!effects) return null;
      // ("9 or less", which the parser says as "0—9".)
      table.push({ min: Number(m[1]) || -999, max: m[3] ? 999 : Number(m[2] ?? m[1]), effects });
    }
    roll.table = table;
    return { ...(b.targets.length ? { targets: b.targets } : {}), effects: top.effects };
  }
  // CR 700.2i: "Choose up to five {P} worth of modes. You may choose the same mode more than once." — each mode costs its
  // pawprints; the chosen ones add up to no more than five, and the same mode may be chosen again.
  const paws = /^Choose up to (\w+) \{P\} worth of modes\. You may choose the same mode more than once\.$/.exec(head!.trim());
  if (paws) {
    const budget = parseAmount(paws[1]!);
    const rows = bullets.map((l) => /^((?:\{P\})+) — (.+)$/.exec(l));
    if (typeof budget !== 'number' || rows.length < 2 || rows.some((r) => !r)) return null;
    const inner = parseProgram(['Choose one —', ...rows.map((r) => `• ${r![2]}`)].join('\n'), b);
    if (!inner?.modes) return null;
    const options = inner.modes.options.map((o, i) => ({ ...o, weight: rows[i]![1]!.length / 3 }));
    return { ...inner, modes: { ...inner.modes, options, min: 1, max: budget, repeat: true, budget } };
  }
  // Doomsday Confluence: "Choose X. You may choose the same mode more than once." (X is announced first: CR 601.2b.)
  if (/^Choose X\. You may choose the same mode more than once\.$/.test(head!.trim()) && b.env.manaCost?.includes('{X}')) {
    const inner = parseProgram(['Choose one —', ...bullets].join('\n'), b);
    return inner?.modes ? { ...inner, modes: { ...inner.modes, min: 'X', max: 'X', repeat: true } as never } : null;
  }
  // CR 700.2d: "Choose three. You may choose the same mode more than once."
  const repeat = /^Choose (up to )?(one|two|three|four|five)\. You may choose the same mode more than once\.$/.exec(head!.trim());
  if (repeat) {
    // With repeats, there can be more choices than modes ("Choose three" of two).
    const inner = parseProgram(['Choose one —', ...bullets].join('\n'), b);
    const n = modeCount(repeat[2]!, 99).min;
    return inner?.modes ? { ...inner, modes: { ...inner.modes, min: repeat[1] ? 0 : n, max: n, repeat: true } } : null;
  }
  const modal = MODAL_HEADER.exec(head!.trim());
  if (modal) {
    if (bullets.length < 2 || !bullets.every((l) => l.startsWith('• '))) return null;
    const options: ModeChoice['options'] = [];
    for (const bullet of bullets) {
      // A mode's name ("• Sell Contraband — Create a Treasure token.") has no rules meaning.
      const text = bullet.slice(2).replace(/^(?:[A-Z][\w' ,!-]{1,40}|~) — (?=[A-Z~])/, '');
      const reads = (shared: boolean) => {
        const mb = b.clone();
        mb.targets = [];
        const effects = mb.unsupported ? null : readingModifiers(shared, () => parseEffectText(text, mb));
        return effects && !mb.unsupported ? { effects, targets: mb.targets } : null;
      };
      // Each mode is first read as written; only one nothing reads that way gets the shared readers of what modifies an
      // effect (as a whole line does, parser.ts `parseBlock`).
      const mode = reads(modifiersOn()) ?? (modifiersOn() ? null : reads(true));
      // A mode the grammar can't read stays manual; the others still run (CR 700.2).
      if (!mode) options.push({ text: bullet.slice(2), effects: [], manual: true });
      else options.push({ text: bullet.slice(2), ...(mode.targets.length ? { targets: mode.targets } : {}), effects: mode.effects });
    }
    if (options.every((o) => o.manual)) return null;
    const { min, max } = modeCount(modal[1]!, options.length);
    if (min > options.length) return null;
    // "Choose one that hasn't been chosen this turn —": each mode once per turn (or once while it's this object).
    const unchosen = modal[2] ? { unchosen: modal[3] ? ('turn' as const) : ('ever' as const) } : {};
    return { effects: [], modes: { min, max, options, ...unchosen } };
  }
  if (bullets.length) return null;
  const effects = parseEffectText(head!, b);
  if (!effects) return null;
  return { ...(b.targets.length ? { targets: b.targets } : {}), effects };
}

// ---------------------------------------------------------------------------
// Spells: instants and sorceries
// ---------------------------------------------------------------------------

/** CR 113.3a: a spell ability is followed as an instruction while an instant or sorcery resolves. */
export const spellRule: GrammarRule = {
  id: 'spell',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    if (!env || !/\b(?:Instant|Sorcery)\b/.test(ctx.typeLine)) return null;
    const b = new Binder(env);
    b.it = { ref: 'self' };
    b.xAllowed = /\{X\}/.test(env.manaCost ?? '');
    const variant = variantOf(line, env);
    if (variant === null) return insteadOf(line, env, original);
    const program = parseProgram(variant ? variant.base : line, b);
    if (!program) return insteadOf(line, env, original);
    if (variant) {
      if (program.modes || variant.program.modes || unfindable(variant.program)) return null;
      program.variant = { condition: variant.condition, ...(variant.program.targets ? { targets: variant.program.targets } : {}), effects: variant.program.effects };
    }
    // "X target creatures" with X the announced X only (CR 601.2b), not an X the text works out.
    if (hasCountX(program) && /\bX is\b(?! \w+ or (?:more|less|greater)\b)|\bthat many target/.test(line)) return null;
    if (unfindable(program)) return null;
    const node: SpellAbility = { kind: 'spell', text: original, ...targetsIfPaid(program) };
    return node;
  },
};

/** The places of the targets something speaks of. */
const targetsOf = (x: unknown, found = new Set<number>()): Set<number> => {
  if (Array.isArray(x)) x.forEach((y) => targetsOf(y, found));
  else if (x && typeof x === 'object') {
    const r = x as { ref?: string; index?: number };
    if (r.ref === 'target') found.add(r.index ?? 0);
    Object.values(x).forEach((y) => targetsOf(y, found));
  }
  return found;
};
/** The same, with the targets at other places. */
const placed = <T>(x: T, at: ReadonlyMap<number, number>): T => {
  if (Array.isArray(x)) return x.map((y) => placed(y, at)) as T;
  if (!x || typeof x !== 'object') return x;
  const o = Object.fromEntries(Object.entries(x).map(([k, y]) => [k, placed(y, at)])) as { ref?: string; index?: number };
  return (o.ref === 'target' ? { ...o, index: at.get(o.index ?? 0) } : o) as T;
};
/**
 * CR 601.2c: what is a target only if a cost was paid is chosen only then: Hulk's Thunderclap "If this spell's additional cost was
 * paid, destroy target noncreature artifact", Brave the Wilds "If this spell was bargained, target land you control becomes …".
 */
function targetsIfPaid(p: Program): Program {
  const n = p.effects.findIndex((e) => e.type === 'if' && ['kicked', 'paid'].includes((e.cond as ConditionNode).type) && !e.else);
  if (p.variant || p.modes || !p.targets || n < 0) return p;
  const paid = p.effects[n]! as EffectNode & { cond: ConditionNode; effects: EffectNode[] };
  const rest = p.effects.filter((_, i) => i !== n);
  const others = targetsOf([rest, paid.cond, p.targets]);
  const only = new Set([...targetsOf(paid.effects)].filter((i) => !others.has(i)));
  if (![...only].some((i) => p.targets![i] && !p.targets![i]!.upTo)) return p;
  const kept = p.targets.map((_, i) => i).filter((i) => !only.has(i));
  const base = placed({ targets: kept.map((i) => p.targets![i]!), effects: rest }, new Map(kept.map((i, at) => [i, at])));
  const variant = { condition: paid.cond, targets: p.targets, effects: p.effects.flatMap((e, i) => (i === n ? paid.effects : [e])) };
  return { ...p, ...base, ...(base.targets.length ? {} : { targets: undefined }), variant } as Program;
}

/** … with targets of its own: "Exile target creature with mana value 3 or less. If this spell was cast using teamwork, instead exile target creature …". */
function insteadOf(line: string, env: GrammarEnv, original: string): SpellAbility | null {
  const ways = twoWays(line);
  if (!ways) return null;
  const read = (text: string): Program | null => {
    const b = new Binder(env);
    b.it = { ref: 'self' };
    b.xAllowed = /\{X\}/.test(env.manaCost ?? '') || /madness cost/.test(ways.cond);
    const p = parseProgram(text, b);
    return p && !p.modes && !unfindable(p) ? p : null;
  };
  const about = new Binder(env);
  about.it = { ref: 'self' };
  const condition = parseCondition(ways.cond, about);
  // (Known as the targets are chosen: what was paid for it, CR 601.2b.)
  if (!condition || !['kicked', 'paid', 'cast_in_main_phase'].includes(condition.type)) return null;
  const base = read(ways.plain);
  const changed = base && ways.changed.map(read).find((p) => p);
  if (!changed) return null;
  return { kind: 'spell', text: original, ...base, variant: { condition, ...(changed.targets ? { targets: changed.targets } : {}), effects: changed.effects } } as SpellAbility;
}

/**
 * CR 601.2c: "If this spell was kicked, exile target nonland permanent instead." (Tear Asunder), "If the gift was promised,
 * instead return target nonland permanent …", "If this spell was kicked, it also deals 4 damage to target player" — the
 * targets depend on it, so they're chosen knowing whether it's kicked: the text without that sentence, and the text as
 * it reads when it holds ("instead": that sentence in place of the one before; otherwise added). Undefined when the line
 * isn't this shape; null when it is but a reading fails.
 */
function variantOf(line: string, env: GrammarEnv): { base: string; condition: ConditionNode; program: Program } | null | undefined {
  const sentences = splitSentences(line);
  if (!sentences || sentences.length < 2) return undefined;
  const IF = /^If (?:this spell|~) was kicked, |^If the gift was promised, |^If you cast (?:this spell|~) during your main phase, /;
  // (Not a replacement: "If this spell was kicked, … would die …"; Falling Timber's "… another target creature would deal this
  // turn" is a target.)
  const k = sentences.findIndex((s, i) => i > 0 && IF.test(s) && /\btarget\b/.test(s) && !/\bwould\b(?! deal this turn$)/.test(s));
  if (k < 0) return undefined;
  const s = sentences[k]!;
  const head = /^If [^,]+/.exec(s)![0];
  const condition = (/gift/.test(head) ? { type: 'paid', cost: 'gift' } : /main phase/.test(head) ? { type: 'cast_in_main_phase' } : { type: 'kicked' }) as ConditionNode;
  let clause = s.replace(IF, '');
  const instead = /^instead /.test(clause) || / instead$/.test(clause);
  clause = clause.replace(/^instead /, '').replace(/ instead$/, '');
  // "it also deals 4 damage to …": the spell does, as in the sentence before.
  clause = clause.replace(/^it (?:also )?deals /, '~ deals ').replace(/^(\S.*?) also /, '$1 ');
  const sentence = clause.replace(/^\w/, (c) => c.toUpperCase());
  const base = sentences.filter((_, i) => i !== k);
  const changed = instead ? sentences.flatMap((x, i) => (i === k - 1 ? [] : i === k ? [sentence] : [x])) : sentences.map((x, i) => (i === k ? sentence : x));
  const vb = new Binder(env);
  vb.it = { ref: 'self' };
  const program = parseProgram(`${changed.join('. ')}.`, vb);
  return program ? { base: `${base.join('. ')}.`, condition, program } : null;
}

/**
 * A card discarded outside the resolution (a cost) can't be found by "the discarded card"; only a discard by the same
 * resolution can (Malcolm: "you may cast the discarded card").
 */
const unfindable = (program: object): boolean => JSON.stringify(program).includes('"ref":"discarded_this_way"') && !JSON.stringify(program).includes('"type":"discard"');

/** Whether these effects add mana themselves (not a Treasure token's ability, nor a granted one). */
function addsMana(v: unknown): boolean {
  if (Array.isArray(v)) return v.some(addsMana);
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  if (o.type === 'add_mana') return true;
  return Object.entries(o).some(([k, x]) => k !== 'token' && k !== 'abilities' && k !== 'keywords' && addsMana(x));
}

/** Whether a program has a target count that is "X" (TargetSpec.countX). */
const hasCountX = (x: unknown): boolean => {
  if (!x || typeof x !== 'object') return false;
  if (Array.isArray(x)) return x.some(hasCountX);
  const e = x as { type?: string; amount?: unknown; cost?: unknown; countX?: boolean };
  // "When you do, … up to that many target creatures", "you may pay {X}. When you do, …": that number is known by then (CR 603.12).
  if ((e.type === 'reflexive' && e.amount !== undefined) || (e.type === 'may_pay' && String(e.cost).includes('{X}'))) return false;
  return e.countX === true || Object.values(x).some(hasCountX);
};

/**
 * Whether an effect uses an X nothing defines (CR 107.3): "draw X cards" with no "where X is …". A spell or an
 * activated ability has X announced; a triggered ability has only the X its permanent entered with (CR 107.3m).
 * Granted abilities and token definitions have X of their own.
 */
function hasFreeX(v: unknown): boolean {
  if (v === 'X') return true;
  if (!v || typeof v !== 'object') return false;
  if (Array.isArray(v)) return v.some(hasFreeX);
  if ((v as { kind?: unknown }).kind === 'x') return true;
  // Yusri, Fortune's Flame: "choose a number between 1 and 5 …" — X is the number chosen.
  if ((v as { type?: unknown }).type === 'choose_number') return hasFreeX((v as { max?: unknown }).max);
  // (The number guessed.)
  if ((v as { type?: unknown }).type === 'guess_number') return false;
  // "You may pay {X}. If you do, draw X cards." — that X is the one paid.
  if ((v as { type?: unknown }).type === 'may_pay' && (String((v as { cost?: unknown }).cost).includes('{X}') || 'xIs' in v || 'lifeX' in v || 'energyX' in v)) return false;
  return Object.entries(v).some(([k, x]) => k !== 'token' && k !== 'abilities' && k !== 'grant' && hasFreeX(x));
}

// ---------------------------------------------------------------------------
// Activated abilities
// ---------------------------------------------------------------------------

const MANA_RUN = /^(?:\{(?:\d+|[WUBRGCSX]|[WUBRG2]\/[WUBRGP])\})+$/;

/** "Sacrifice a creature", "Sacrifice another artifact", "Discard a card" — costs where the player picks what. */
/** "by removing three counters …" → "Remove three counters …": a cost as an instruction. */
const imperative = (x: string): string => x.replace(/^(pay|discard|sacrific|exil|remov)ing /, (_m, w: string) => `${w === 'sacrific' ? 'sacrifice' : w === 'exil' ? 'exile' : w === 'remov' ? 'remove' : w} `).replace(/^\w/, (c) => c.toUpperCase());

export function choiceCost(item: string, b: Binder | null, announcesX = false): EffectNode | null {
  const c = choiceCostOf(item, b);
  // Blazing Shoal, Osgir: "exile a red card with mana value X" — one thing, and only where an X is announced (as a spell is cast
  // or an ability activated, CR 601.2b).
  return c && JSON.stringify(c.filter ?? {}).includes('"n":"X"') && !(announcesX && c.amount === 1 && ['exile_cards', 'sacrifice', 'discard'].includes(c.type)) ? null : c;
}

function choiceCostOf(item: string, b: Binder | null): EffectNode | null {
  // Processors (Void Attendant): "Put a card an opponent owns from exile into that player's graveyard".
  const processed = /^[Pp]ut (a card|two cards) (?:an opponent owns|your opponents own) from exile into (?:that player's graveyard|their owners' graveyards)$/.exec(item);
  if (processed) return { type: 'process', amount: processed[1] === 'a card' ? 1 : 2 };
  // Chatterfang: "Sacrifice X Squirrels" — as many as the X announced.
  // (Radiant Lotus: "one or more artifacts": and no fewer than one, which the ability says: `xMin`.)
  const sacX = /^[Ss]acrifice (?:X|one or more) (.+)$/.exec(item);
  if (sacX && b) {
    const pf = parseFilter(sacX[1]!, b);
    if (!pf || !pf.plural || pf.filter.zone) return null;
    return { type: 'sacrifice', filter: pf.filter, amount: 'X' };
  }
  // Vicious Betrayal, Corpse Cobble: "As an additional cost to cast this spell, sacrifice any number of creatures.";
  // Soulblast: "… sacrifice all creatures you control."
  const sacAny = /^[Ss]acrifice (any number of|all) (.+?)( you control)?$/.exec(item);
  if (sacAny && b && (sacAny[1] === 'any number of' || sacAny[3])) {
    const pf = parseFilter(sacAny[2]!, b);
    if (!pf || !pf.plural || pf.filter.zone || pf.filter.controller) return null;
    return { type: 'sacrifice', filter: pf.filter, amount: sacAny[1] === 'all' ? 'all' : 'any' };
  }
  const sac = /^[Ss]acrifice (a|an|one|two|three|four|five|six|seven|eight|nine|ten|thirteen|another) (other )?(.+)$/.exec(item);
  if (sac && b) {
    // Mondrak: "Sacrifice two other artifacts and/or creatures"
    const pf = parseFilter(sac[3]!.replace(/ and\/or /g, ' or '), b);
    const amount = sac[1] === 'another' ? 1 : parseAmount(sac[1]!);
    // Eldrazi Ravager: "Sacrifice two Eldrazi" — a word that's its own plural.
    if (!pf || typeof amount !== 'number' || (pf.plural !== amount > 1 && !pf.invariant)) return null;
    if (sac[1] === 'another' || sac[2]) pf.filter.other = true;
    return { type: 'sacrifice', filter: pf.filter, amount };
  }
  // Pyromancy: "Discard a card at random" — the card is picked at random (CR 701.9b).
  const discard = /^[Dd]iscard (a|one|two|three) cards?( at random)?$/.exec(item);
  if (discard) return { type: 'discard', amount: parseAmount(discard[1]!), ...(discard[2] ? { random: true } : {}) };
  // Grandeur (CR 207.2c): another card of that name.
  if (/^[Dd]iscard another card named ~$/.test(item) && b) return { type: 'discard', amount: 1, filter: { name: b.env.cardName } };
  const discardMV = /^[Dd]iscard a card with mana value (\d+)$/.exec(item);
  if (discardMV) return { type: 'discard', amount: 1, filter: { manaValue: { op: 'eq', n: Number(discardMV[1]) } } };
  // CR 701.59a: "Collect evidence 6"
  const evidence = /^[Cc]ollect evidence (\d+)$/.exec(item);
  if (evidence) return { type: 'collect_evidence', amount: Number(evidence[1]) };
  // "As an additional cost to cast this spell, discard X cards." / "pay X life" — X as the spell is cast.
  const discardX = /^[Dd]iscard X cards( at random)?$/.exec(item);
  if (discardX) return { type: 'discard', amount: 'X', ...(discardX[1] ? { random: true } : {}) };
  if (/^[Pp]ay X life$/.test(item)) return { type: 'pay_life', amount: 'X' };
  const discardSome = /^[Dd]iscard (a|an|one|two|three) (.+? cards?)$/.exec(item);
  if (discardSome && b) {
    const amount = parseAmount(discardSome[1]!.replace(/^an$/, 'a'));
    const pf = parseFilter(`${discardSome[2]} in your hand`, b);
    if (!pf || typeof amount !== 'number' || pf.plural !== amount > 1) return null;
    const { zone: _z, owner: _o, ...filter } = pf.filter;
    return { type: 'discard', amount, filter };
  }
  // Nature's Chosen: "Tap enchanted creature: …" — the creature this Aura is on, if it's yours and untapped.
  if (/^[Tt]ap enchanted creature$/.test(item)) return { type: 'tap_creatures', amount: 1, filter: { types: ['Creature'], controller: 'you', attachedToSource: true } };
  // "Tap an untapped creature you control", "tap two untapped creatures you control that each share a color with it"
  // Tyvar, the Pummeler: "Tap another untapped creature you control" — not this one.
  // Saradoc, Master of Buckland: "Tap two other untapped Halflings you control" — not this one.
  const tap = /^[Tt]ap (a|an|another|one|two|three|four|five|six|seven|eight|nine|ten|X)( other)? untapped (.+?)( that each share a color with (?:it|~))?$/.exec(item)?.map((x, i, m) => (i === 2 ? m[3] : i === 3 ? m[4] : i === 4 ? m[2] : x));
  if (tap && b) {
    const amount = parseAmount(tap[1]!.replace(/^an(?:other)?$/, 'a'));
    const pf = parseFilter(tap[2]!, b);
    // Myr Turbine: "Tap five untapped Myr you control" — a word that's its own plural.
    const ownPlural = /^(?:Myr|Treefolk|Merfolk|Kithkin|Moonfolk|Samurai|Eldrazi) /.test(tap[2]!) || Boolean(pf?.invariant);
    // Secluded Starforge: "Tap X untapped artifacts you control" — as many as announced (CR 107.3a).
    if (!pf || (amount !== 'X' && typeof amount !== 'number') || (pf.plural !== (amount === 'X' || amount > 1) && !ownPlural) || pf.filter.controller !== 'you' || pf.filter.zone) return null;
    if (tap[1] === 'another' || tap[4]) pf.filter.other = true;
    if (tap[3]) pf.filter.sharesColorWithSource = true;
    return { type: 'tap_creatures', amount, filter: pf.filter };
  }
  // Halo Fountain: "Untap a tapped creature you control", "Untap fifteen tapped creatures you control".
  const untapCost = /^[Uu]ntap (a|an|another|\w+)( other)? tapped (.+)$/.exec(item);
  if (untapCost && b) {
    const amount = parseAmount(untapCost[1]!.replace(/^an(?:other)?$/, 'a'));
    const pf = parseFilter(untapCost[3]!, b);
    if (!pf || typeof amount !== 'number' || amount < 1 || pf.plural !== amount > 1 || pf.filter.controller !== 'you' || pf.filter.zone) return null;
    if (untapCost[1] === 'another' || untapCost[2]) pf.filter.other = true;
    return { type: 'tap_creatures', amount, filter: pf.filter, untap: true };
  }
  // War Room: "Pay life equal to the number of colors in your commanders' color identity"
  const lifeEqual = /^[Pp]ay life equal to (.+)$/.exec(item);
  if (lifeEqual && b) {
    const n = parseCount(lifeEqual[1]!, b);
    return n ? { type: 'pay_life', amount: n } : null;
  }
  // "As an additional cost to cast this spell, pay 3 life." (CR 119.4)
  const life = /^[Pp]ay (\d+) life$/.exec(item);
  if (life) return { type: 'pay_life', amount: Number(life[1]) };
  // Force of Will: "exile a blue card from your hand", "exile two green cards from your hand".
  const exileHand = /^[Ee]xile (a|an|one|two|three) (.+?) from your hand$/.exec(item);
  if (exileHand && b) {
    const amount = parseAmount(exileHand[1]!.replace(/^an$/, 'a'));
    const pf = parseFilter(`${exileHand[2]} in your hand`, b);
    if (!pf || typeof amount !== 'number' || pf.plural !== amount > 1) return null;
    const { zone: _z, owner: _o, ...filter } = pf.filter;
    return { type: 'exile_cards', amount, from: 'hand', ...(Object.keys(filter).length ? { filter } : {}) };
  }
  // CR 701.68a: "Blight 2"; "put a -1/-1 counter on a creature you control" is the same. CR 701.61a: "Forage".
  const blightCost = /^[Bb]light (\d+)$/.exec(item) ?? /^[Pp]ut (a|one|two|three) -1\/-1 counters? on a creature you control$/.exec(item);
  if (blightCost) {
    const amount = parseAmount(blightCost[1]!);
    return typeof amount === 'number' ? { type: 'blight', amount } : null;
  }
  if (/^[Ff]orage$/.test(item)) return { type: 'forage' };
  // "Reveal a Pirate card from your hand"; CR 701.4a: "behold a Dragon".
  // The Martyrs: "Reveal X white cards from your hand" — X is said as the ability is activated (CR 601.2b).
  const reveal = /^[Rr]eveal (a|an) (.+? card) (?:from|in) your hand$/.exec(item) ?? /^[Rr]eveal (X) (.+? cards) from your hand$/.exec(item);
  if (reveal && b) {
    const pf = parseFilter(`${reveal[2]} in your hand`, b);
    if (!pf || pf.plural !== (reveal[1] === 'X')) return null;
    const { zone: _z, owner: _o, ...filter } = pf.filter;
    return { type: 'reveal_from_hand', amount: reveal[1] === 'X' ? 'X' : 1, filter };
  }
  // Champions of the Perfect: "behold an Elf and exile it".
  // Kindle the Inner Flame: "Behold three Elementals".
  const behold = /^[Bb]ehold (a|an|two|three|four) (.+?)( and exile it)?$/.exec(item);
  if (behold && b) {
    const pf = parseFilter(behold[2]!, b);
    const amount = { two: 2, three: 3, four: 4 }[behold[1]!] ?? 1;
    if (!pf || pf.plural !== amount > 1 || pf.filter.zone || pf.filter.controller) return null;
    return { type: 'behold', amount, filter: pf.filter, ...(behold[3] ? { exile: true } : {}) };
  }
  // O'aka: "Remove a counter from a nonland permanent you control"; Hopeful Initiate: "Remove two +1/+1 counters from among
  // creatures you control"; Tekuthal: "Remove three counters from among other artifacts, creatures, and planeswalkers you
  // control" (CR 118.3: any counters, of any kind unless one is named).
  const removeFrom = /^[Rr]emove (a|an|one|two|three|four|five|six|X) (?:(\S+) )?counters? from (a|an|another|among) (.+? you control)$/.exec(item);
  if (removeFrom && b && !/^(?:counters?)$/.test(removeFrom[2] ?? '')) {
    const amount = parseAmount(removeFrom[1]!.replace(/^an$/, 'a'));
    const among = removeFrom[3] === 'among';
    const other = removeFrom[3] === 'another' || /^other /.test(removeFrom[4]!);
    const pf = parseFilter(removeFrom[4]!.replace(/^other /, '').replace(/, and /g, ', or ').replace(/ and (?=\w+ you control$)/, ' or '), b);
    if ((typeof amount !== 'number' && amount !== 'X') || !pf || pf.plural !== among || pf.filter.zone || pf.filter.controller !== 'you') return null;
    if (other) pf.filter.other = true;
    // Moxite Refinery: "Remove X counters from an artifact or creature you control" — all of them from the one.
    const one = !among && amount !== 1;
    const counter = removeFrom[2]?.replace(/−/g, '-');
    return { type: 'remove_counters', amount, filter: pf.filter, ...(counter ? { counter } : {}), ...(one ? { one: true } : {}), ...(amount === 'X' ? { xAnnounced: true } : {}) };
  }
  // Glen Elendra Guardian: "Remove a counter from this creature" — any kind, the player's choice (CR 118.3).
  const removeAny = /^[Rr]emove (a|an|one|two|three) counters? from ~$/.exec(item);
  if (removeAny) {
    const amount = parseAmount(removeAny[1]!.replace(/^an$/, 'a'));
    return typeof amount === 'number' ? { type: 'remove_counters', amount, filter: { isSource: true } } : null;
  }
  // "Return an Island you control to its owner's hand", "return two Islands you control to their owner's hand"
  const ret = /^[Rr]eturn (a|an|one|two|three) (.+?) you control to (?:its|their) owners?'s? hands?$/.exec(item);
  if (ret && b) {
    const amount = parseAmount(ret[1]!.replace(/^an$/, 'a'));
    const pf = parseFilter(`${ret[2]} you control`, b);
    if (!pf || typeof amount !== 'number' || pf.plural !== amount > 1 || pf.filter.zone) return null;
    return { type: 'return_permanents', amount, filter: pf.filter };
  }
  // Food Chain: "Exile a creature you control"; The Soul Stone, Altar of Bhaal.
  const exileOwn = /^[Ee]xile (a|an|another) (.+? you control)$/.exec(item);
  if (exileOwn && b && !/ from /.test(exileOwn[2]!)) {
    const pf = parseFilter(exileOwn[2]!, b);
    if (!pf || pf.plural || pf.filter.zone) return null;
    return { type: 'exile_cards', amount: 1, from: 'battlefield', filter: { ...pf.filter, ...(exileOwn[1] === 'another' ? { other: true } : {}) } };
  }
  // Summons of Saruman's flashback: as many as the X announced (CR 107.3a).
  if (/^[Ee]xile X cards from your graveyard$/.test(item)) return { type: 'exile_cards', amount: 'X', other: true };
  // "Exile a creature card from your graveyard", "Exile two cards from your graveyard" (CR 118.3).
  const exile = /^[Ee]xile (a|an|one|two|three|four|five|six|seven|eight|nine|ten) (.+?) from your graveyard$/.exec(item);
  if (exile && b) {
    const amount = parseAmount(exile[1]!);
    if (typeof amount !== 'number') return null;
    if (/^(?:other )?cards?$/.test(exile[2]!)) return { type: 'exile_cards', amount, other: true };
    const pf = parseFilter(`${exile[2]} in your graveyard`, b);
    if (!pf || pf.plural !== amount > 1) return null;
    const { zone: _z, owner: _o, ...filter } = pf.filter;
    return { type: 'exile_cards', amount, other: true, filter };
  }
  return null;
}

/** "{2}, {T}, Sacrifice ~" → cost. Null for costs the engine can't pay yet. */
export function parseCost(text: string, planeswalker: boolean, b: Binder | null = null): Cost | null {
  const cost: Cost = {};
  let mana = '';
  const loyalty = /^([+−-]?)(\d+)$/.exec(text.trim());
  if (loyalty && planeswalker) {
    // CR 606.4: the loyalty symbol's number is the cost.
    cost.loyalty = (loyalty[1] === '+' || loyalty[1] === '' ? 1 : -1) * Number(loyalty[2]);
    return cost;
  }
  // "−X: …" — X announced as it's activated (CR 107.3, 606.4).
  const loyaltyX = /^([+−-])X$/.exec(text.trim());
  if (loyaltyX && planeswalker) return { loyalty: 0, loyaltyX: loyaltyX[1] === '+' ? 1 : -1 };
  // Items start with a capital or a symbol; a comma before a lowercase word is a list inside one ("Remove a counter from an
  // artifact, creature, land, or planeswalker you control").
  // Glass-Cast Heart; Trenzalore Clocktower: two things in one item.
  text = text.replace(/^(.*\b[Ss]acrifice ~) and (\w+ [A-Z]\w+ tokens)$/, '$1, Sacrifice $2').replace(/^(.*\b[Rr]emove \w+ \S+ counters? from ~) and (exile|sacrifice) it$/, (_all, first: string, verb: string) => `${first}, ${verb === 'exile' ? 'Exile' : 'Sacrifice'} ~`);
  // The Archimandrite: "three untapped Advisors, Artificers, and/or Monks you control" is one thing to tap.
  text = text.replace(/\b([A-Z]\w+s), ([A-Z]\w+s),? and\/or ([A-Z]\w+s you control)/, '$1 or $2 or $3');
  // Sidisi, Regent of the Mire.
  text = text.replace(/\b([Ss])acrifice an? (\w+) you control with mana value X other than ~$/, '$1acrifice another $2 with mana value X');
  for (const item of text.split(/,\s*(?=[^\sa-z])/)) {
    // CR 701.67a: "Waterbend {3}" — mana, each generic of which may be paid by tapping an artifact or creature.
    const waterbend = /^[Ww]aterbend ((?:\{\d+\})+|\{X\})$/.exec(item);
    if (waterbend) {
      if (cost.waterbend) return null;
      mana += waterbend[1]!;
      // Katara, Water Tribe's Hope: "Waterbend {X}".
      cost.waterbend = waterbend[1] === '{X}' ? 'X' : [...waterbend[1]!.matchAll(/\{(\d+)\}/g)].reduce((n, m) => n + Number(m[1]), 0);
      continue;
    }
    if (item === '{T}') cost.tap = true;
    else if (item === '{Q}') cost.untap = true;
    else if (MANA_RUN.test(item)) mana += item;
    // "Sacrifice Blazing Torch", "Unattach Heartseeker", in an ability it gives (quoted.ts).
    else if (/^(?:sacrifice|unattach|exile|tap) §$/i.test(item))
      (cost.other ??= []).push({ type: { s: 'sacrifice_self', u: 'unattach_self', e: 'exile_self_battlefield', t: 'tap_self' }[item[0]!.toLowerCase()]!, granter: true });
    else if (/^[Ss]acrifice ~$/.test(item)) (cost.other ??= []).push({ type: 'sacrifice_self' });
    // Stalking Leonin, A Killer Among Us. (Told before the card itself goes.)
    else if (/^[Rr]eveal the (?:player|creature type) you chose$/.test(item)) (cost.other ??= []).unshift({ type: 'reveal_chosen' });
    // Sunforger: "{R}{W}, Unattach this Equipment" (CR 701.3d).
    else if (/^[Uu]nattach ~$/.test(item) && /\bEquipment\b/.test(b?.env.typeLine ?? '')) (cost.other ??= []).push({ type: 'unattach_self' });
    // CR 701.43a: Arena of Glory: "{R}, {T}, Exert this land: Add {R}{R}."
    else if (/^[Ee]xert ~$/.test(item)) (cost.other ??= []).push({ type: 'exert_self' });
    else if (/^[Dd]iscard ~$/.test(item)) (cost.other ??= []).push({ type: 'discard_self' });
    else if (/^[Ee]xile ~ from your graveyard$/.test(item)) (cost.other ??= []).push({ type: 'exile_self' });
    // Simian Spirit Guide: "Exile this card from your hand: Add {R}." (CR 605.1a: from the hand)
    else if (/^[Ee]xile ~ from your hand$/.test(item)) (cost.other ??= []).push({ type: 'exile_self_hand' });
    // Devoted Druid: "Put a -1/-1 counter on this creature"; Mazemind Tome: "Put a page counter on this artifact".
    else if (/^[Pp]ut (a|an|one|two) (\S+) counters? on ~$/.test(item)) {
      const m = /^[Pp]ut (\S+) (\S+) counters? on ~$/.exec(item)!;
      (cost.other ??= []).push({ type: 'put_counters_self', counter: m[2]!.replace(/−/g, '-'), amount: parseAmount(m[1]!.replace(/^an$/, 'a')) ?? 1 });
    }
    // Millikin: "Mill a card" (CR 701.17b).
    // Arc-Slogger: "Exile the top ten cards of your library".
    else if (/^[Ee]xile the top (two|three|four|five|six|seven|eight|nine|ten) cards of your library$/.test(item)) (cost.other ??= []).push({ type: 'exile_top', amount: parseAmount(/^[Ee]xile the top (\w+)/.exec(item)![1]!) as number });
    // Royal Herbalist: "Exile the top card of your library".
    else if (/^[Ee]xile the top card of your library$/.test(item)) (cost.other ??= []).push({ type: 'exile_top', amount: 1 });
    else if (/^[Mm]ill (a card|two cards|three cards)$/.test(item)) (cost.other ??= []).push({ type: 'mill', amount: { 'a card': 1, 'two cards': 2, 'three cards': 3 }[/^[Mm]ill (.+)$/.exec(item)![1]!]! });
    // Relic of Progenitus, Plaza of Heroes: "Exile this artifact", "Exile this land" (CR 118.3).
    else if (/^[Ee]xile ~$/.test(item)) (cost.other ??= []).push({ type: 'exile_self_battlefield' });
    // Shigeki, Maze's End: "Return this land to its owner's hand" (CR 118.3).
    else if (/^[Rr]eturn ~ to its owner's hand$/.test(item)) (cost.other ??= []).push({ type: 'return_self' });
    // Lion's Eye Diamond: "Discard your hand" (CR 701.9b).
    else if (/^[Dd]iscard your hand$/.test(item)) (cost.other ??= []).push({ type: 'discard_hand' });
    // "Remove a +1/+1 counter from ~", "Remove three spore counters from ~" (CR 118.3).
    else if (/^[Rr]emove (a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifty|\d+) (\S+) counters? from ~$/.test(item)) {
      const m = /^[Rr]emove (\S+) (\S+) counters? from ~$/.exec(item)!;
      const amount = parseAmount(m[1]!);
      if (typeof amount !== 'number') return null;
      (cost.other ??= []).push({ type: 'remove_counters_self', counter: m[2]!.replace(/−/g, '-'), amount });
    }
    // Arcbound Javelineer: "Remove X +1/+1 counters from this creature" — X announced as it's activated (CR 107.3a).
    else if (/^[Rr]emove X (\S+) counters from ~$/.test(item)) {
      (cost.other ??= []).push({ type: 'remove_counters_self', counter: /^[Rr]emove X (\S+)/.exec(item)![1]!.replace(/−/g, '-'), amount: 'X', xAnnounced: true });
    }
    // Molten Hydra: "Remove all +1/+1 counters from this creature" — however many (CR 118.3).
    else if (/^[Rr]emove all (\S+) counters from [~§]$/.test(item)) {
      (cost.other ??= []).push({ type: 'remove_counters_self', counter: /^[Rr]emove all (\S+)/.exec(item)![1]!.replace(/−/g, '-'), amount: 'all', ...(item.endsWith('§') ? { granter: true } : {}) });
    }
    // Storage lands: "Remove any number of storage counters from ~" (the number is X for the ability).
    else if (/^[Rr]emove any number of (\S+) counters from ~$/.test(item)) {
      (cost.other ??= []).push({ type: 'remove_counters_self', counter: /^[Rr]emove any number of (\S+)/.exec(item)![1]!, amount: 'X' });
    }
    // Escape's "Exile five other cards from your graveyard" (CR 702.138a).
    else if (/^[Ee]xile (\w+) other cards? from your graveyard$/.test(item) && typeof parseAmount(/^[Ee]xile (\w+)/.exec(item)![1]!) === 'number') {
      (cost.other ??= []).push({ type: 'exile_cards', amount: parseAmount(/^[Ee]xile (\w+)/.exec(item)![1]!) as number, other: true });
    }
    // CR 702.122a (crew): "Tap any number of other untapped creatures you control with total power N or greater".
    else if (/^[Tt]ap any number of (?:other )?untapped creatures you control with total power (\d+) or greater$/.test(item)) {
      (cost.other ??= []).push({ type: 'crew', power: Number(/power (\d+)/.exec(item)![1]) });
    }
    // CR 107.14: "Pay {E}{E}" removes energy counters from you.
    else if (/^[Pp]ay (?:\{E\})+$/.test(item)) (cost.other ??= []).push({ type: 'pay_energy', amount: (item.length - 4) / 3 });
    // Sphinx of the Revelation, HELIOS One: "Pay X {E}" — X announced with the ability (CR 107.3).
    else if (/^[Pp]ay X \{E\}$/.test(item)) (cost.other ??= []).push({ type: 'pay_energy', amount: 'X' });
    // Gonti's Aether Heart: "Pay eight {E}".
    else if (/^[Pp]ay (two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifty) \{E\}$/.test(item)) (cost.other ??= []).push({ type: 'pay_energy', amount: parseAmount(/^[Pp]ay (\w+)/.exec(item)![1]!) as number });
    // ("sacrifice any number of …" / "all …" is read only as a spell's additional cost.)
    // Kozilek, the Great Distortion: "Discard a card with mana value X" — the X announced as it's activated (the engine binds it to
    // the discarded card, CR 601.2b via 602.2b).
    else if (/^[Dd]iscard a card with mana value X$/.test(item) && !planeswalker) (cost.other ??= []).push({ type: 'discard', amount: 1, filter: { manaValue: { op: 'eq', n: 'X' } } });
    else if (choiceCost(item, b, !planeswalker) && !['any', 'all'].includes(String(choiceCost(item, b, !planeswalker)!.amount))) (cost.other ??= []).push(choiceCost(item, b, !planeswalker)!);
    // Sandstone Deadfall: "Sacrifice two lands and this artifact" — those, and itself.
    else if (/^[Ss]acrifice (?:two|three) [a-z]+ and ~$/.test(item) && choiceCost(item.replace(/ and ~$/, ''), b)) (cost.other ??= []).push(choiceCost(item.replace(/ and ~$/, ''), b)!, { type: 'sacrifice_self' });
    // Jarad: "Sacrifice a Swamp and a Forest"; Mount Doom: "Sacrifice Mount Doom and a legendary artifact" — each its own.
    else if (/^[Ss]acrifice (?:~|(?:a|an) [^,]+?) and (?:a|an) [^,]+$/.test(item)) {
      const m = /^[Ss]acrifice (~|(?:a|an) [^,]+?) and ((?:a|an) [^,]+)$/.exec(item)!;
      const parts = [m[1]!, m[2]!].map((p) => (p === '~' ? { type: 'sacrifice_self' } : choiceCost(`Sacrifice ${p}`, b)));
      if (parts.some((p) => !p)) return null;
      (cost.other ??= []).push(...(parts as EffectNode[]));
    }
    else {
      const life = /^[Pp]ay (\d+) life$/.exec(item);
      const more = life ? [{ type: 'pay_life', amount: Number(life[1]) }] : planeswalker ? null : costItem(item, b);
      if (!more) return null;
      (cost.other ??= []).push(...more);
    }
  }
  if (mana) cost.mana = mana;
  return cost;
}

/** Effects that never stop for a player's choice (for the extra effects of mana abilities). */
const NO_CHOICE = new Set(['gain_life', 'lose_life', 'deal_damage', 'draw', 'mill', 'add_counters', 'tap', 'untap', 'create_token', 'add_mana', 'skip_untap', 'roll_die']);
const noChoices = (e: EffectNode): boolean =>
  e.type === 'if'
    ? [...((e.effects as EffectNode[]) ?? []), ...((e.else as EffectNode[]) ?? [])].every(noChoices)
    : (NO_CHOICE.has(e.type) && !e.choose && !e.table) ||
      (e.type === 'sacrifice' && (e.what as Ref | undefined)?.ref === 'self') ||
      // Barbed Sextant: "Draw a card at the beginning of the next turn's upkeep." — set up now, done later (CR 603.7).
      (e.type === 'delayed' && !(e as { targets?: unknown }).targets) ||
      // Temple of Cyclical Time: "Remove a time counter from this land." — one named kind (no choice of kind).
      (e.type === 'remove_counters' && e.counter !== undefined && !e.upTo && !e.ifCant);

const andIf = (a: ActivatedAbility, c: ConditionNode) => {
  a.activateIf = a.activateIf ? { type: 'and', all: [a.activateIf, c] } : c;
  // Greater Gargadon: "Activate only if this card is suspended" — from exile (CR 113.6m).
  if (c.type === 'is' && (c.filter as ObjectFilter).suspended && (c.of as Ref).ref === 'self') a.zone = 'exile';
  return a.activateIf;
};
/** The steps a moment comes before ("before blockers are declared"), or a stretch of the turn is. */
const BEFORE: Record<string, string> = { combat: 'beginning_of_combat', 'attackers are declared': 'declare_attackers', 'blockers are declared': 'declare_blockers', 'the combat damage step': 'combat_damage', 'the end of combat step': 'end_of_combat' };
/** What "Activate only …" says after those words (CR 602.5b): each part of it, all of them holding. False: one of them isn't known. */
function limitsOf(words: string, a: ActivatedAbility, env: GrammarEnv): boolean {
  for (const part of words.split(/,? and only |, (?=(?:before|after) )/)) {
    const when = /^(?:during )?(your|an opponent's|any|the) (upkeep|draw|end|declare attackers|declare blockers|combat damage|end of combat|beginning of combat)(?: step)?$/.exec(part);
    const turn = /^during (your|an opponent's) turn$/.exec(part);
    const before = /^before (.+)$/.exec(part);
    const after = part === 'during combat after blockers are declared';
    if (part === 'as a sorcery' || part === 'as an instant') a.timing = part === 'as a sorcery' ? 'sorcery' : 'instant';
    else if (part === 'once each turn') a.oncePerTurn = true;
    else if (part === 'once') a.oncePerGame = true;
    else if (part === 'during combat') andIf(a, { type: 'step', combat: true });
    else if (after) andIf(a, { type: 'and', all: [{ type: 'step', combat: true }, { type: 'not', cond: { type: 'step', before: 'declare_blockers' } }] } as ConditionNode);
    else if (turn) andIf(a, { type: 'your_turn', value: turn[1] === 'your' });
    else if (when) {
      andIf(a, { type: 'step', step: when[2]!.replace(/ /g, '_'), ...(when[1] === 'your' ? { yours: true } : {}) } as ConditionNode);
      if (when[1] === "an opponent's") andIf(a, { type: 'your_turn', value: false });
    } else if (before && BEFORE[before[1]!]) andIf(a, { type: 'step', before: BEFORE[before[1]!] } as ConditionNode);
    else {
      const cond = /^if /.test(part) ? parseCondition(part.slice(3).replace(/^there are at least (\w+) /, 'there are $1 or more '), new Binder(env)) : null;
      if (!cond) return false;
      andIf(a, cond);
    }
  }
  return true;
}
const ACTIVATION_LIMITS: [RegExp, (a: ActivatedAbility) => void][] = [
  // CR 602.5b: timing restrictions on activating.
  // Vivi Ornitier: "Activate only during your turn and only once each turn."
  [/ Activate only during your turn and only once each turn\.$/, (a) => (andIf(a, { type: 'your_turn', value: true }), (a.oncePerTurn = true))],
  [/ Activate only during your turn\.$/, (a) => andIf(a, { type: 'your_turn', value: true })],
  // Lavinia, Foil to Conspiracy: "Activate only during an opponent's turn."
  [/ Activate only during an opponent's turn\.$/, (a) => andIf(a, { type: 'your_turn', value: false })],
  [/ Activate only during your upkeep\.$/, (a) => andIf(a, { type: 'step', step: 'upkeep', yours: true })],
  [/ Activate only during combat\.$/, (a) => andIf(a, { type: 'step', combat: true })],
  // Desert: "Activate only during the end of combat step."
  [/ Activate only during the end of combat step\.$/, (a) => andIf(a, { type: 'step', step: 'end_of_combat' })],
  [/ (?:Activate|Transmute|Transfigure) only as a sorcery\.$/, (a) => (a.timing = 'sorcery')],
  // Invigorating Hot Spring: "Activate only as a sorcery and only once each turn."
  [/ Activate only as a sorcery and only once each turn\.$/, (a) => ((a.timing = 'sorcery'), (a.oncePerTurn = true))],
  // Lion's Eye Diamond: matters only for a mana ability (CR 605.3a) — any other ability is activated at instant speed anyway.
  [/ Activate only as an instant\.$/, (a) => (a.timing = 'instant')],
  // CR 702.151a (reconfigure)
  [/ Activate only if ~ is attached to a creature and only as a sorcery\.$/, (a) => ((a.timing = 'sorcery'), andIf(a, { type: 'is', of: { ref: 'self' }, filter: { attached: true } }))],
  [/ Activate only once each turn\.$/, (a) => (a.oncePerTurn = true)],
  // Glory: "Activate only if this card is in your graveyard." — an ability that works from there (CR 113.6m).
  [/ Activate only if (?:this card|~) is in your graveyard\.$/, (a) => (a.zone = 'graveyard')],
  [/ Activate no more than twice each turn\.$/, (a) => (a.maxPerTurn = 2)],
  [/ Activate no more than three times each turn\.$/, (a) => (a.maxPerTurn = 3)],
  // CR 602.2
  [/ Any player may activate this ability\.$/, (a) => (a.anyPlayer = true)],
  // Scandalmonger: "Any player may activate this ability but only as a sorcery."
  [/ Any player may activate this ability but only as a sorcery\.$/, (a) => ((a.anyPlayer = true), (a.timing = 'sorcery'))],
  // Infinite Hourglass, Well of Knowledge, Volrath's Dungeon: "Any player may activate this ability but only during any upkeep step." / "their
  // draw step." / "their turn." — theirs is the one's who activates it.
  [/ Any player may activate this ability but only during any upkeep step\.$/, (a) => ((a.anyPlayer = true), andIf(a, { type: 'step', step: 'upkeep' }))],
  [/ Any player may activate this ability but only during their draw step\.$/, (a) => ((a.anyPlayer = true), andIf(a, { type: 'step', step: 'draw', yours: true }))],
  [/ Any player may activate this ability but only during their turn\.$/, (a) => ((a.anyPlayer = true), andIf(a, { type: 'your_turn', value: true }))],
  // Detention Vortex: "Only your opponents may activate this ability and only as a sorcery."
  [/ Only your opponents may activate this ability\.$/, (a) => (a.anyPlayer = 'opponents')],
  // Personal Incarnation.
  [/ Only ~'s owner may activate this ability\.$/, (a) => (a.anyPlayer = 'owner')],
  [/ Only your opponents may activate this ability and only as a sorcery\.$/, (a) => ((a.anyPlayer = 'opponents'), (a.timing = 'sorcery'))],
  // CR 702.177a (exhaust)
  [/ Activate only once\.$/, (a) => (a.oncePerGame = true)],
  // Throne of Eldraine: "Spend only mana of the chosen color to activate this ability."
  [/ Spend only mana of the chosen color to activate this ability\.$/, (a) => (a.payOnly = 'chosen')],
  // Crypt Rats: "Spend only black mana on X." (CR 107.3)
  [/ Spend only white mana on X\.$/, (a) => (a.xColor = 'W')],
  [/ Spend only blue mana on X\.$/, (a) => (a.xColor = 'U')],
  [/ Spend only black mana on X\.$/, (a) => (a.xColor = 'B')],
  [/ Spend only red mana on X\.$/, (a) => (a.xColor = 'R')],
  [/ Spend only green mana on X\.$/, (a) => (a.xColor = 'G')],
];

/** The parts of a cost whose X is announced as the ability is activated (CR 107.3a). */
const announced = (c: EffectNode): boolean => Boolean(c.xAnnounced) || ['sacrifice', 'pay_energy', 'tap_creatures', 'reveal_from_hand', 'discard', 'exile_cards', 'pay_life'].includes(c.type);

/** "[Cost]: [Effect]." (CR 602.1). Mana abilities are handled by the mana rule. */
export const activatedRule: GrammarRule = {
  id: 'activated',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    // CR 702.6a: "Equip {3}. This ability costs {1} less to activate for each other Equipment you control." (Plate Armor,
    // Crown of Gondor) — "[Cost]: Attach this permanent to target creature you control. Activate only as a sorcery."
    const equip = /^Equip ((?:\{[^}]+\})+)\. (This ability costs [^.]+\.)$/.exec(line);
    if (equip) line = `${equip[1]}: Attach ~ to target creature you control. Activate only as a sorcery. ${equip[2]}`;
    const colon = line.indexOf(': ');
    if (!env || colon < 0) return null;
    const cost = parseCost(line.slice(0, colon), /\bPlaneswalker\b/.test(ctx.typeLine), new Binder(env));
    if (!cost) return null;
    let effectText = line.slice(colon + 2);
    // "the exiled creature's mana value" is about an exile cost — the ability needs one.
    if (/\bthe exiled (?:creature|artifact|permanent)'s\b/.test(effectText) && !cost.other?.some((c) => c.type === 'exile_cards' && c.from === 'battlefield')) return null;
    const node: ActivatedAbility = { kind: 'activated', text: original, cost, effects: [] };
    // A cost of discarding this card means it's activated from the hand (channel, cycling);
    // exiling it from your graveyard, from the graveyard (CR 113.6m).
    if (cost.other?.some((c) => c.type === 'discard_self')) node.zone = 'hand';
    if (cost.other?.some((c) => c.type === 'exile_self')) node.zone = 'graveyard';
    if (cost.other?.some((c) => c.type === 'exile_self_hand')) node.zone = 'hand';
    // CR 702.142a: "Boast — [Cost]: [Effect]" — activate only if this creature attacked this turn, and once each turn
    // (Birgi lets it be twice).
    if (/^Boast — /.test(original)) {
      if (!/\bCreature\b/.test(ctx.typeLine)) return null;
      node.boast = true;
      node.maxPerTurn = 1;
      andIf(node, { type: 'is', of: { ref: 'self' }, filter: { attackedThisTurn: true } });
    }
    // Relic Amulet: "Remove all charge counters from this artifact: It deals that much damage to target creature." — as many as
    // the cost removed.
    if (cost.other?.some((c) => c.type === 'remove_counters_self' && c.amount === 'all')) effectText = effectText.replace(/\bdeals that much damage to ([^.]+)\./, 'deals damage to $1 equal to the number of counters removed this way.');
    if (/\b(?:[Ss]acrifice|[Rr]emove|[Ee]xile) one or more /.test(line.slice(0, colon)) && !/ with total mana value X$/.test(line.slice(0, colon))) node.xMin = 1;
    effectText = asAnnounced(line.slice(0, colon), effectText);
    if (cost.other?.some((c) => c.type === 'reveal_self')) node.zone = 'hand';
    if (cost.other?.some((c) => c.type === 'put_self' && c.from === 'graveyard')) node.zone = 'graveyard';
    // CR 702.57a–b: "Forecast — [Activated ability]" — from its owner's hand, during their upkeep step, and only once each turn.
    if (/^Forecast — /.test(original)) {
      if (node.zone !== 'hand') return null;
      node.oncePerTurn = true;
      andIf(node, { type: 'step', step: 'upkeep', yours: true } as ConditionNode);
    }
    // Lair of the Hydra: "X can't be 0." — announced as 1 or more (CR 107.3, 601.2b).
    if (/ X can't be 0\.(?=$| Activate only )/.test(effectText) && (/\{X\}/.test(cost.mana ?? '') || cost.other?.some((c) => c.amount === 'X'))) {
      effectText = effectText.replace(/ X can't be 0\.(?=$| Activate only )/, '');
      node.xMin = 1;
    }
    for (let changed = true; changed; ) {
      changed = false;
      for (const [re, set] of ACTIVATION_LIMITS) {
        if (re.test(effectText)) {
          effectText = effectText.replace(re, '');
          set(node);
          changed = true;
        }
      }
      // "This ability costs {1} less to activate for each legendary creature you control." (channel lands)
      // Dragonfire Blade: "This ability costs {1} less to activate for each color of the creature it targets."; Belt of Giant
      // Strength: "This ability costs {X} less to activate, where X is the power of the creature it targets."
      // Warrior's Blades: "… for each +1/+1 counter on the creature it targets."; Raft Security Officer: "… if it targets a creature with power 3 or less."
      const aimedAt = / This ability costs \{(\d+)\} less to activate (?:for each (\S+) counter on the creature it targets|if it targets an? ([^.]+))\.$/.exec(effectText);
      if (aimedAt && !node.costReduction) {
        const like = aimedAt[3] ? parseFilter(aimedAt[3], new Binder(env)) : null;
        if (aimedAt[3] && (!like || like.plural)) return null;
        const target = { ref: 'target', index: 0 } as Ref;
        node.costReduction = { amount: Number(aimedAt[1]), ...(like ? { condition: { type: 'is', of: target, filter: like.filter } } : { per: { kind: 'counters', of: target, counter: aimedAt[2]! } }) };
        effectText = effectText.slice(0, aimedAt.index);
        changed = true;
      }
      const byTarget = / This ability costs \{(\d+|X)\} less to activate(?: for each (color) of the creature it targets|, where X is the (power) of the creature it targets)\.$/.exec(effectText);
      if (byTarget && (byTarget[1] === 'X') === Boolean(byTarget[3]) && !node.costReduction) {
        node.costReduction = { amount: byTarget[1] === 'X' ? 1 : Number(byTarget[1]), per: { kind: 'stat', stat: byTarget[2] ? 'colors' : 'power', of: { ref: 'target', index: 0 } } };
        effectText = effectText.slice(0, byTarget.index);
        changed = true;
      }
      // Baru, Wurmspeaker: "This ability costs {X} less to activate, where X is the greatest power among Wurms you control."
      // Loreseeker's Stone: "This ability costs {1} more to activate for each card in your hand."
      const reduce = / This ability costs \{(\d+|X)\} (less|more) to activate(?: for each ([^.]+?)| if ([^.]+?)| (during your turn)|, where X is ([^.]+?))\.$/.exec(effectText);
      const more = reduce?.[2] === 'more';
      if (reduce) reduce.splice(2, 1);
      if (reduce && (reduce[1] === 'X') === Boolean(reduce[5])) {
        const rb = new Binder(env);
        const per = reduce[2] ? parseForEach(reduce[2], rb) : reduce[5] ? parseCount(reduce[5], rb) : undefined;
        if (reduce[5] && !per) return null;
        if (reduce[1] === 'X') reduce[1] = '1';
        const condition = reduce[3] ? parseCondition(reduce[3], rb) : undefined;
        if ((reduce[2] && !per) || (reduce[3] && !condition) || node.costReduction) return null;
        node.costReduction = { amount: Number(reduce[1]), ...(per ? { per } : {}), ...(condition ? { condition } : reduce[4] ? { condition: { type: 'your_turn', value: true } } : {}), ...(more ? { more: true as const } : {}) };
        effectText = effectText.slice(0, reduce.index) + (effectText.endsWith('.') && !effectText.slice(0, reduce.index).endsWith('.') ? '.' : '');
        changed = true;
      }
      // Kami of Jealous Thirst: "This ability costs {4}{B} less to activate if you've drawn three or more cards this turn."
      const reduceMana = !node.costReduction ? / This ability costs ((?:\{(?:\d+|[WUBRGC])\})*\{[WUBRGC]\}(?:\{(?:\d+|[WUBRGC])\})*) less to activate if ([^.]+?)\.$/.exec(effectText) : null;
      if (reduceMana) {
        const condition = parseCondition(reduceMana[2]!, new Binder(env));
        if (!condition) return null;
        node.costReduction = { amount: 0, mana: reduceMana[1]!, condition };
        effectText = effectText.slice(0, reduceMana.index) + (effectText.endsWith('.') && !effectText.slice(0, reduceMana.index).endsWith('.') ? '.' : '');
        changed = true;
      }
      // "Activate only if you control an Island." (CR 602.5b); Temple of Civilization: "Activate only if you attacked with
      // three or more creatures this turn and only as a sorcery."
      // Sheoldred // The True Scriptures: "Activate only as a sorcery and only if an opponent has eight or more cards in
      // their graveyard."
      // Hired Claw: "Activate only if an opponent lost life this turn and only once each turn."
      const onceToo = / Activate only if ([^.]+?) and only once each turn\.$/.exec(effectText);
      if (onceToo) {
        effectText = effectText.slice(0, onceToo.index) + ` Activate only if ${onceToo[1]}.`;
        node.oncePerTurn = true;
      }
      const onlyIf = / Activate only if ([^.]+?)( and only as a sorcery)?\.$/.exec(effectText) ?? / Activate only (as a sorcery) and only if ([^.]+?)\.$/.exec(effectText);
      // Gutterbones: "Activate only during your turn and only if an opponent lost life this turn."
      const turnIf = onlyIf ? null : / Activate only during your turn and only if ([^.]+?)\.$/.exec(effectText);
      if (turnIf) {
        const cond = parseCondition(turnIf[1]!, new Binder(env));
        if (!cond) return null;
        andIf(node, { type: 'your_turn', value: true });
        andIf(node, cond);
        effectText = effectText.slice(0, turnIf.index);
        changed = true;
      }
      if (onlyIf) {
        const sorceryFirst = onlyIf[1] === 'as a sorcery';
        const cond = parseCondition(sorceryFirst ? onlyIf[2]! : onlyIf[1]!, new Binder(env));
        if (!cond) return null;
        andIf(node, cond);
        if (onlyIf[2] || sorceryFirst) node.timing = 'sorcery';
        effectText = effectText.slice(0, onlyIf.index);
        changed = true;
      }
      // Several at once: "Activate only during your upkeep and only if you control a Swamp.", "… during combat after blockers are declared."
      const only = / Activate only ([^."]+)\.$/.exec(effectText);
      if (only) {
        if (!limitsOf(only[1]!, node, env)) return null;
        effectText = effectText.slice(0, only.index);
        changed = true;
      }
    }
    // CR 605.1a: mana abilities produce mana and have no targets; loyalty abilities never are.
    // Metalworker: "Reveal any number of artifact cards in your hand. Add {C}{C} for each card revealed this way." — which cards
    // is said as it's activated, with the rest of what it takes (CR 605.3b: nobody gets to do anything in between).
    const shown = cost.loyalty === undefined ? /^Reveal any number of (.+? cards(?: with power \d+ or greater)?) (?:in|from) your hand\. Add ((?:\{[WUBRGC]\})+) for each card revealed this way\.$/.exec(effectText) : null;
    if (shown) {
      const pf = parseFilter(`${shown[1]} in your hand`, new Binder(env));
      if (!pf || !pf.plural || node.timing || node.maxPerTurn || node.oncePerGame) return null;
      const { zone: _z, owner: _o, ...filter } = pf.filter;
      const symbols = [...shown[2]!.matchAll(/\{(.)\}/g)].map((x) => x[1]!);
      return { ...node, cost: { ...node.cost, other: [...(node.cost.other ?? []), { type: 'reveal_from_hand', amount: 'any', filter }] }, effects: [{ type: 'add_mana', options: [symbols], times: { kind: 'x' } }], mana: true };
    }
    // Bloom Tender: "For each color among permanents you control, add one mana of that color."
    const eachColor = cost.loyalty === undefined ? /^For each color among (.+?), add one mana of that color\.$/.exec(effectText) : null;
    if (eachColor) {
      const pf = parseFilter(eachColor[1]!, new Binder(env));
      if (!pf || !pf.plural || pf.filter.zone || node.timing || node.maxPerTurn || node.oncePerGame) return null;
      return { ...node, effects: [{ type: 'add_mana', colorsAmong: pf.filter, eachColor: true }], mana: true };
    }
    // Chrome Mox: "Add one mana of any of the exiled card's colors."
    if (cost.loyalty === undefined && /^Add one mana of any of the exiled (?:card's|cards') colors\.$/.test(effectText)) {
      if (node.timing || node.maxPerTurn || node.oncePerGame) return null;
      return { ...node, effects: [{ type: 'add_mana', anyColor: 1, exiledColors: true }], mana: true };
    }
    // Mox Amber: "Add one mana of any color among legendary creatures and planeswalkers you control."
    const among = cost.loyalty === undefined ? /^Add one mana of any color among (.+?)\.$/.exec(effectText) : null;
    if (among) {
      const pf = parseFilter(among[1]!.replace(/, and /, ', or ').replace(/ and /, ' or '), new Binder(env));
      if (!pf || !pf.plural || (pf.filter.zone && !(pf.filter.zone === 'graveyard' && pf.filter.owner === 'you')) || node.timing || node.maxPerTurn || node.oncePerGame) return null;
      return { ...node, effects: [{ type: 'add_mana', anyColor: 1, colorsAmong: pf.filter }], mana: true };
    }
    // Nykthos, Three Tree City: "Choose a color. Add an amount of mana of that color equal to your devotion to that color."
    // Astral Cornucopia: "Choose a color. Add one mana of that color for each charge counter on this artifact."
    // Queen's Diamond: "… Spend this mana only to cast your commander."
    const onlyTo = /^(Choose a color\. Add [^.]+\.) Spend this mana only ([^.]+)\.$/.exec(effectText);
    const spendIt = onlyTo && parseManaSpend(onlyTo[2]!, new Binder(env));
    if (onlyTo && spendIt) effectText = onlyTo[1]!;
    const chooseAdd = cost.loyalty === undefined ? /^Choose a color\. Add an amount of mana of that color equal to (.+)\.$/.exec(effectText) ?? /^Choose a color\. Add one mana of that color for (each .+)\.$/.exec(effectText) : null;
    if (chooseAdd) {
      const cb = new Binder(env);
      const each = /^each (.+)$/.exec(chooseAdd[1]!);
      const times = chooseAdd[1] === 'your devotion to that color' ? { kind: 'devotion' as const, colors: [], manaColor: true as const } : each ? parseForEach(each[1]!, cb) : parseCount(chooseAdd[1]!, cb);
      if (!times || cb.targets.length) return null;
      return { ...node, effects: [{ type: 'add_mana', anyColor: 1, times, ...(spendIt ? { spend: spendIt } : {}) }], mana: true };
    }
    if (cost.loyalty === undefined) {
      // Empowered Autogenerator: "{T}: Put a charge counter on this artifact. Add X mana of any one color, where X is the
      // number of charge counters on this artifact." — the counter first, then the mana.
      const before = /^(Put an? \S+ counter on (?:this \w+|~)\.) (Add [^.]+\.)$/.exec(effectText);
      let first: EffectNode[] = [];
      if (before) {
        const fb = new Binder(env);
        fb.it = { ref: 'self' };
        const done = parseEffectText(before[1]!, fb);
        if (!done || fb.targets.length || !done.every(noChoices)) return null;
        first = done;
        effectText = before[2]!;
      }
      const mana = /^Add (.+?)\.(?: (.+))?$/.exec(effectText);
      // "Add {G} for each Elf you control", "Add an amount of {G} equal to ~'s power"; storage lands' "for each storage
      // counter removed this way" (X, the number removed).
      // Castle Garenbrig: "Add six {G}."
      const many = mana ? /^(two|three|four|five|six|seven|eight|nine|ten) (\{[WUBRGC]\})$/.exec(mana[1]!) : null;
      if (mana && many) mana[1] = many[2]!.repeat(parseAmount(many[1]!) as number);
      const xAny = mana ? /^X mana of any one color, where X is (.+)$/.exec(mana[1]!) : null;
      if (xAny && mana) mana[1] = `an amount of ANY equal to ${xAny[1]}`;
      // Selvala, Axebane Guardian: "Add X mana in any combination of colors, where X is …" (Vivi: "… of {U} and/or {R}").
      const xCombo = mana ? /^X mana in any combination of (.+?), where X is (.+)$/.exec(mana[1]!) : null;
      if (xCombo && mana) {
        const colors = combinationColors(xCombo[1]!);
        const cb = new Binder(env);
        const amount = colors ? parseCount(xCombo[2]!, cb) : null;
        if (!colors || !amount || cb.targets.length || mana[2] || node.timing || node.maxPerTurn || node.oncePerGame) return null;
        return { ...node, effects: [{ type: 'add_mana', combination: { amount, colors } }], mana: true };
      }
      // Brigid, Doun's Mind: "Add X {G} or X {W}, where X is the number of other creatures you control."
      const xOr = mana ? /^X (\{[WUBRGC]\})(?: or X (\{[WUBRGC]\}))?, where X is (.+)$/.exec(mana[1]!) : null;
      if (xOr && mana && !mana[2]) {
        const unit = parseManaProduction(xOr[2] ? `${xOr[1]} or ${xOr[2]}` : xOr[1]!);
        const amount = parseCount(xOr[3]!, new Binder(env));
        if (!unit || !amount || node.timing || node.maxPerTurn || node.oncePerGame) return null;
        return { ...node, effects: [{ ...unit, times: amount, ...(xOr[2] ? { allOne: true as const } : {}) }], mana: true };
      }
      const scaled = mana ? /^(?:((?:\{[WUBRGC]\})+) for each (.+)|an amount of (\{[WUBRGC]\}|ANY) equal to (.+))$/.exec(mana[1]!) : null;
      const removedThisWay = scaled?.[2] && /^\S+ counter removed this way$/.test(scaled[2]) && cost.other?.some((c) => c.amount === 'X');
      const times = scaled ? (removedThisWay ? { kind: 'x' as const } : scaled[2] ? parseForEach(scaled[2], new Binder(env)) : parseCount(scaled[4]!, new Binder(env))) : null;
      const unit = scaled ? (scaled[3] === 'ANY' ? parseManaProduction('one mana of any color') : parseManaProduction(scaled[1] ?? scaled[3]!)) : null;
      // Molten Slagheap; Hazel of the Rootbloom; Haruspex: as much as the cost took (CR 107.3).
      const paidX = mana && cost.other?.some((c) => c.amount === 'X') ? /^X mana (?:in any combination of (.+)|of any one color)$/.exec(mana[1]!) : null;
      const mix = paidX?.[1] ? combinationColors(paidX[1]) : null;
      if (paidX && ((paidX[1] && !mix) || node.maxPerTurn || node.oncePerGame)) return null;
      const effect = paidX
        ? ((mix ? { type: 'add_mana', combination: { amount: { kind: 'x' }, colors: mix } } : { type: 'add_mana', anyColor: 1, times: { kind: 'x' } }) as AddManaEffect)
        : scaled
          ? times && unit
            ? { ...unit, times }
            : null
          : mana && parseManaProduction(mana[1]!);
      // CR 106.6: "Spend this mana only to cast creature spells."
      const spendOnly = mana?.[2] ? /^Spend this mana only ([^.]+)\.(?: (.+))?$/.exec(mana[2]) : null;
      if (mana && effect && spendOnly) {
        const spend = parseManaSpend(spendOnly[1]!, new Binder(env));
        if (!spend) return null;
        effect.spend = spend;
        mana[2] = spendOnly[2]!;
      }
      // Powerstone: "This mana can't be spent to cast a nonartifact spell." — anything else it can pay for (CR 106.6).
      // Heartwood Crafter; Vhal: "This mana can't be spent to cast spells from your hand."
      const noSpells = mana?.[2] ? /^This mana can't be spent to cast spells( from your hand)?\.(?: (.+))?$/.exec(mana[2]) : null;
      if (mana && effect && noSpells && !effect.spend) {
        effect.spend = { ...(noSpells[1] ? { spells: { notCastFromHand: true } } : {}), abilities: {}, special: ['unlock', 'face_up'], other: true };
        mana[2] = noSpells[2] ?? '';
      }
      const cantSpend = mana?.[2] ? /^This mana can't be spent to cast (?:a )?nonartifact spells?\.(?: (.+))?$/.exec(mana[2]) : null;
      if (mana && effect && cantSpend && !effect.spend) {
        effect.spend = { spells: { types: ['Artifact'] }, abilities: {}, special: ['unlock', 'face_up'], other: true };
        mana[2] = cantSpend[1] ?? '';
      }
      // Path of Ancestry: "When that mana is spent to cast a creature spell that shares a creature type with your commander, scry 1."
      const spentWhen = mana?.[2] ? /^When that mana is spent to cast (.+?), (.+)\.$/.exec(mana[2]) : null;
      if (mana && effect && spentWhen) {
        const sb = new Binder(env);
        const pf = spentWhen[1] === 'your commander' ? { filter: { zone: 'stack', commander: true, owner: 'you' } as ObjectFilter } : parseFilter(spentWhen[1]!.replace(/^(?:a|an) /, ''), sb);
        sb.it = { ref: 'trigger_object' };
        // Primal Wellspring: "copy that spell and you may choose new targets for the copy" — the spell it paid for.
        sb.named['that spell'] = { ref: 'trigger_object' };
        const then = pf && pf.filter.zone === 'stack' ? parseEffectText(`${spentWhen[2]!.replace(/^\w/, (c) => c.toUpperCase())}.`, sb) : null;
        if (!pf || !then || sb.targets.length) return null;
        const { zone: _z, ...filter } = pf.filter;
        effect.abilities = [{ kind: 'triggered', text: mana[2]!, trigger: { type: 'mana_spent', filter }, effects: then }];
        mana[2] = '';
      }
      // Arena of Glory: "If any of that mana is spent on a creature spell, it gains haste until end of turn."; Hall of the
      // Bandit Lord: "… it gains haste." (for good).
      const spentHaste = mana?.[2] ? /^If (?:any of )?that mana is spent on (?:a|an) (.+?) spell, it gains haste( until end of turn)?\.$/.exec(mana[2]) : null;
      if (mana && effect && spentHaste) {
        const pf = parseFilter(`${spentHaste[1]} spell`, new Binder(env));
        if (!pf || pf.filter.zone !== 'stack') return null;
        const { zone: _z, ...filter } = pf.filter;
        effect.spentHaste = { filter, ...(spentHaste[2] ? { eot: true as const } : {}) };
        mana[2] = '';
      }
      // Boseiju, Who Shelters All: "If that mana is spent on an instant or sorcery spell, that spell can't be countered."; Biophagus: "If
      // this mana is spent to cast a creature spell, that creature enters with an additional +1/+1 counter on it."
      const rider = mana?.[2] ? /^(?:If|When) (?:any of )?(?:that|this) mana is spent (?:on|to cast) (?:a|an) (.+?) spell, (?:that (?:spell can't be countered)|that creature enters with an additional (\+1\/\+1) counter on it)\.$/.exec(mana[2]) : null;
      if (mana && effect && rider) {
        const pf = parseFilter(`${rider[1]} spell`, new Binder(env));
        if (!pf || pf.filter.zone !== 'stack') return null;
        const { zone: _z, ...filter } = pf.filter;
        effect.spentRider = { filter, ...(rider[2] ? { counters: 1 } : { uncounterable: true as const }) };
        mana[2] = '';
      }
      // Opal Palace: "If you spend this mana to cast your commander, it enters with a number of additional +1/+1 counters on it
      // equal to the number of times it's been cast from the command zone this game."
      if (mana && effect && mana[2] === "If you spend this mana to cast your commander, it enters with a number of additional +1/+1 counters on it equal to the number of times it's been cast from the command zone this game.") {
        effect.spentCommanderCounters = true;
        mana[2] = '';
      }
      // CR 500.5: "Until end of turn, you don't lose this mana as steps and phases end."
      const keep = mana?.[2] ? /^Until end of turn, you don't lose this mana as steps and phases end\.(?: (.+))?$/.exec(mana[2]) : null;
      if (mana && effect && keep) {
        effect.keep = 'end_of_turn';
        mana[2] = keep[1]!;
      }
      // Urza's Tower: "{T}: Add {C}. If you control an Urza's Mine and an Urza's Power-Plant, add {C}{C}{C} instead."
      // Incubation Druid: "If this creature has a +1/+1 counter on it, add three mana of that type instead."
      // Gemstone Caverns: "If ~ has a luck counter on it, instead add one mana of any color."
      // Ilysian Caryatid: "If you control a creature with power 4 or greater, add two mana of any one color instead."
      const insteadMana = mana && effect && mana[2] ? (/^If (.+?), add ((?:\{[WUBRGC]\})+|(?:two|three) mana of that (?:type|color)|(?:two|three) mana of any one color|one mana of any color) instead\.$/.exec(mana[2]) ?? /^If (.+?), instead add ((?:\{[WUBRGC]\})+|one mana of any color)\.$/.exec(mana[2])) : null;
      if (mana && effect && insteadMana) {
        const cond = parseCondition(insteadMana[1]!, new Binder(env));
        const many = /^(two|three) mana of that/.exec(insteadMana[2]!);
        const alt = cond ? (many ? (effect.anyColor === 1 ? { ...effect, anyColor: parseAmount(many[1]!) as number } : null) : parseManaProduction(insteadMana[2]!)) : null;
        if (!cond || !alt || node.timing || node.maxPerTurn || node.oncePerGame) return null;
        return { ...node, effects: [{ type: 'if', cond, effects: [alt], else: [effect] }], mana: true };
      }
      if (mana && effect) {
        // Grinning Ignus: "Activate only as a sorcery" (CR 602.5d) — not while a spell is being cast, so never for
        // autotapping; "only as an instant" is only with priority; conditions ("Activate only if you control a Swamp")
        // are checked as they're activated (CR 602.5b). Manaforge Cinder: "Activate no more than three times each turn."
        if (node.oncePerGame) return null;
        // "{T}: Add {R} or {W}. ~ deals 1 damage to you." — extra untargeted effects (CR 605.1a allows them).
        const b = new Binder(env);
        b.it = { ref: 'self' };
        const rest = mana[2] ? parseEffectText(mana[2], b) : [];
        // A mana ability resolves at once (CR 605.3b), so its other effects can't stop to ask anything.
        if (!rest || b.targets.length || !rest.every(noChoices)) return null;
        return { ...node, effects: [...first, effect, ...rest], mana: true };
      }
    }
    // "Remove any number of … counters" is X only for mana abilities so far; "Sacrifice X Squirrels" is announced (CR 107.3a).
    // Sphinx of the Revelation: "Pay X {E}" — announced too.
    if (cost.other?.some((c) => c.amount === 'X' && !announced(c))) return null;
    const b = new Binder(env);
    b.it = { ref: 'self' };
    // "{X}, {T}: Tap target creature with power X or less."; "−X: Return target creature card with mana value X …".
    // Ruthless Technomancer: "Sacrifice X artifacts: Return target creature card with power X or less …" — X announced first.
    b.xAllowed = /\{X\}/.test(cost.mana ?? '') || cost.loyaltyX === -1 || Boolean(cost.other?.some((c) => (c.filter as ObjectFilter | undefined)?.manaValue?.n === 'X' || (announced(c) && c.amount === 'X') || c.totalMV === 'X'));
    // Shadowheart: "Sacrifice another creature: Draw X cards, where X is that creature's power." — the one sacrificed
    // (its power as it was, CR 608.2h).
    const sacCost = cost.other?.find((c) => c.type === 'sacrifice' && c.amount === 1 && ((c.filter as ObjectFilter | undefined)?.types ?? []).includes('Creature'));
    if (sacCost) b.other = { ref: 'sacrificed_this_way' };
    const program = parseProgram(effectText, b);
    if (!program) return null;
    // Only its stats are known (cost_lki); anything else about it isn't something the ability can find.
    if (sacCost && JSON.stringify(program).includes('"sacrificed_this_way"')) return null;
    if (unfindable(program)) return null;
    if (b.selfZone && b.selfZone !== 'exile') {
      // "{2}{B}: Return ~ from your graveyard to your hand."
      if (node.zone && node.zone !== b.selfZone) return null;
      node.zone = b.selfZone;
    }
    // "{X}, {T}: Tap X target creatures." — X paid in the cost; not "up to X target …, where X is …".
    if (hasCountX(program) && !(node.cost.mana?.includes('{X}') || node.cost.other?.some((c) => c.amount === 'X'))) return null;
    // CR 605.1a: an activated ability that could add mana, has no targets and isn't a loyalty ability is a mana ability (it
    // doesn't use the stack) — one the mana-ability path above didn't read isn't something to put on the stack instead.
    if (!program.targets?.length && !program.modes && node.cost.loyalty === undefined && addsMana(program.effects)) return null;
    return { ...node, ...program };
  },
};

// ---------------------------------------------------------------------------
// Triggered abilities (CR 603.1: "[When/Whenever/At] [trigger event], [effect].")
// ---------------------------------------------------------------------------

const STEP_WORDS: Record<string, string> = {
  upkeep: 'upkeep',
  'draw step': 'draw',
  'precombat main phase': 'main1',
  // CR 505.1: the first main phase (the 2025 name for the precombat main phase).
  'first main phase': 'main1',
  'end step': 'end',
  combat: 'beginning_of_combat',
  // CR 505.1: the second (postcombat) main phase.
  'second main phase': 'main2',
  'postcombat main phase': 'main2',
};

/**
 * When a trigger's event has to happen: "… during your turn" (true), "… during an opponent's turn" (false) — the
 * controller's; 'theirs': "… during their turn" — the turn of the player the event is about. Part of the trigger
 * event (`while`), like any other condition on it.
 */
const duringTurn = (yours: boolean, whose: 'yours' | 'theirs' = 'yours'): ConditionNode => ({ type: 'your_turn', value: yours, ...(whose === 'theirs' ? { who: { ref: 'trigger_player' } } : {}) });

/** A damage trigger's "combat damage" / "noncombat damage": `combat` true or false, as for any damage (schema DamageFilter); any damage if it says neither. */
const damageKind = (word: string | undefined): { combat?: boolean } => (word === 'combat' ? { combat: true } : word === 'noncombat' ? { combat: false } : {});

/** What triggers it: by one of the readers of whole phrases here, or put together from its parts (trigger-words.ts). */
function parseTrigger(word: string, text: string, b: Binder): ParsedTrigger | null {
  const known = b.clone();
  known.named = { ...b.named };
  const r = triggerPhrase(word, text, known);
  if (!r) return moreTriggers(word, text.trim(), b, parseTrigger);
  b.adopt(known);
  return r;
}
function triggerPhrase(word: string, text: string, b: Binder): ParsedTrigger | null {
  // CR 903.3: Tome of Legends: "Whenever your commander enters or attacks" — a commander you own.
  const t = text.trim().replace(/^your commander (?=enters|attacks|dies|deals|becomes|blocks)/, 'a commander you own ');
  // Ruby, Daring Tracker: "Whenever Ruby attacks while you control a creature with power 4 or greater" — the condition is
  // part of the trigger event, checked as it attacks (not again as the ability resolves).
  // ("while saddled" is the attack trigger's own `saddled`, below.)
  // Jenova, Ancient Calamity: "Whenever a Mutant you control dies during your turn" — only as it happens on your turn.
  // Brineborn Cutthroat: "Whenever you cast a spell during an opponent's turn"; The Watcher in the Water: "Whenever you draw
  // a card during an opponent's turn". "… during their turn": the turn of the player the event is about.
  const during = word === 'Whenever' ? /^(.+) during (your turn|an opponent's turn|their turn)$/.exec(t) : null;
  if (during) {
    const base = parseTrigger(word, during[1]!, b);
    const theirs = during[2] === 'their turn';
    if (base && base.trigger.type !== 'phase' && !base.trigger.while && (!theirs || base.player?.ref === 'trigger_player')) {
      return { ...base, trigger: { ...base.trigger, while: theirs ? duringTurn(true, 'theirs') : duringTurn(during[2] === 'your turn') } };
    }
  }
  // Wax-Wane Witness: "Whenever you gain or lose life during your turn" — either event, each time.
  if (t === 'you gain or lose life') return { trigger: { type: 'either', of: [{ type: 'gain_life', who: 'you' }, { type: 'lose_life', who: 'you' }] }, it: { ref: 'self' }, player: { ref: 'you' } };
  // Emberwilde Captain: "Whenever an opponent attacks you while you're the monarch".
  const oppWhile = /^(an opponent attacks you) while (.+)$/.exec(t);
  if (oppWhile) {
    const base = parseTrigger(word, oppWhile[1]!, b);
    const cond = base ? parseCondition(oppWhile[2]!, b.clone()) : null;
    if (!base || !cond || base.trigger.while) return null;
    return { ...base, trigger: { ...base.trigger, while: cond } };
  }
  // Burning Sun Cavalry: "Whenever this creature attacks or blocks while you control a Dinosaur".
  const whileCond = /^(~|this creature) (attacks|attacks or blocks|blocks) while (?!saddled$)(.+)$/.exec(t);
  if (whileCond) {
    const base = parseTrigger(word, `~ ${whileCond[2]}`, b);
    const cond = base ? parseCondition(whileCond[3]!, b.clone()) : null;
    if (!base || !cond) return null;
    return { ...base, trigger: { ...base.trigger, while: cond } };
  }
  // Moonshadow: "Whenever one or more permanent cards are put into your graveyard from anywhere while this creature has a -1/-1
  // counter on it"; Pyromancer Ascension: "… while this enchantment has two or more quest counters on it" — whatever the event.
  const whileCounters = /^(.+) while ((?:~|this \w+|it) has (?:an?|\w+ or more) (\S+) counters? on it)$/.exec(t);
  if (whileCounters) {
    const base = parseTrigger(word, whileCounters[1]!, b);
    const cond = base ? parseCondition(whileCounters[2]!.replace(/^(?:this \w+|it) /, '~ '), b.clone()) : null;
    if (!base || !cond || base.trigger.while) return null;
    return { ...base, trigger: { ...base.trigger, while: cond } };
  }
  // A "this turn" ability about what its creator targeted (Hunter's Insight: "Whenever that creature deals combat damage
  // … this turn"): read as the source's own event, about that object instead.
  const outer = /^TARGETREF(\d+) (.+)$/.exec(t);
  if (outer) {
    const r = parseTrigger(word, `~ ${outer[2]}`, b);
    if (!r) return null;
    const target: Ref = { ref: 'target', index: Number(outer[1]) };
    const swap = <T>(x: T): T => JSON.parse(JSON.stringify(x).split('{"ref":"self"}').join(JSON.stringify(target))) as T;
    return { trigger: swap(r.trigger), it: r.it?.ref === 'self' ? target : r.it, player: r.player };
  }
  if (word === 'At') {
    // Shrine of Boundless Growth: "At the beginning of your upkeep and whenever you cast a green spell" — two events, one
    // ability (CR 603.2).
    const andWhen = /^(the beginning of .+?) and whenever (.+)$/.exec(t);
    if (andWhen) {
      const one = parseTrigger('At', andWhen[1]!, b);
      const two = one ? parseTrigger('Whenever', andWhen[2]!, b) : null;
      if (!one || !two) return null;
      return { trigger: { type: 'either', of: [one.trigger, two.trigger] }, it: null, player: null };
    }
    // Curses: "At the beginning of enchanted player's upkeep" — "that player" is the enchanted player.
    // Tenuous Truce: "At the beginning of enchanted opponent's end step".
    const cursed = /^the beginning of enchanted (?:player|opponent)'s (upkeep|draw step|end step)$/.exec(t);
    if (cursed) return { trigger: { type: 'phase', step: STEP_WORDS[cursed[1]!]!, whose: 'enchanted' }, it: { ref: 'self' }, player: { ref: 'enchanted_player' } };
    // Black Vise: "At the beginning of the chosen player's upkeep" — "that player" is the chosen player.
    const chosenStep = /^the beginning of the chosen player's (upkeep|draw step|end step)$/.exec(t);
    if (chosenStep) return { trigger: { type: 'phase', step: STEP_WORDS[chosenStep[1]!]!, whose: 'chosen' }, it: { ref: 'self' }, player: { ref: 'chosen_player' } };
    // Archivist of Gondor: "At the beginning of the monarch's end step, that player draws a card." (CR 725)
    const monarchStep = /^the beginning of the monarch's (upkeep|draw step|end step)$/.exec(t);
    if (monarchStep) return { trigger: { type: 'phase', step: STEP_WORDS[monarchStep[1]!]!, whose: 'monarch' }, it: { ref: 'self' }, player: { ref: 'trigger_player' } };
    // CR 511.1: "At end of combat"
    if (t === 'end of combat') return { trigger: { type: 'phase', step: 'end_of_combat', whose: 'each' }, it: { ref: 'self' }, player: null };
    // Rose, Cutthroat Raider: "At end of combat on your turn".
    if (t === 'end of combat on your turn') return { trigger: { type: 'phase', step: 'end_of_combat', whose: 'you' }, it: { ref: 'self' }, player: null };
    // Righteous Authority: "At the beginning of the draw step of enchanted creature's controller, that player draws …".
    // Erosion, Power Taint, Curse Artifact, Soul Tithe: "… of enchanted land's / enchantment's / artifact's / permanent's
    // controller".
    const ofEnchanted = /^the beginning of the (upkeep|draw step|end step) of enchanted (creature|land|artifact|enchantment|permanent)'s controller$/.exec(t);
    if (ofEnchanted) {
      // Apathy, Unstable Mutation: "… untap that creature", "put a -1/-1 counter on that creature" — the enchanted creature.
      b.named[`that ${ofEnchanted[2]}`] = { ref: 'attached' };
      // Paralyze: "untap the creature".
      b.named[`the ${ofEnchanted[2]}`] = { ref: 'attached' };
      return { trigger: { type: 'phase', step: STEP_WORDS[ofEnchanted[1]!]!, whose: 'attached_controller' }, it: { ref: 'self' }, player: { ref: 'trigger_player' } };
    }
    // Frontier Siege, Carpet of Flowers: "At the beginning of each of your main phases" — precombat and postcombat both (CR 505.1).
    if (t === 'the beginning of each of your main phases') {
      return { trigger: { type: 'either', of: [{ type: 'phase', step: 'main1', whose: 'you' }, { type: 'phase', step: 'main2', whose: 'you' }] }, it: { ref: 'self' }, player: null };
    }
    if (t === 'the beginning of each of your postcombat main phases' || t === 'the beginning of each of your second main phases') {
      return { trigger: { type: 'phase', step: 'main2', whose: 'you' }, it: { ref: 'self' }, player: null };
    }
    // Well of Ideas: "each other player's draw step" — every other player is an opponent (CR 102.2).
    const m = /^the beginning of (?:(your|each|each opponent's|each other player's|each player's|the) )?(upkeep|draw step|precombat main phase|first main phase|second main phase|postcombat main phase|end step|combat)( on your turn| on each opponent's turn)?$/.exec(t);
    if (!m) return null;
    if (m[2] === 'combat' ? (m[3] ? m[1] !== undefined : m[1] !== 'each') : !m[1] || m[3]) return null;
    const whose = m[3] === " on each opponent's turn" ? 'opponent' : m[1] === 'your' || m[3] ? 'you' : m[1] === "each opponent's" || m[1] === "each other player's" ? 'opponent' : 'each';
    // "At the beginning of each player's upkeep, that player …": the player whose turn it is (Rivalry: "… to them").
    if (whose !== 'you') b.named['them'] ??= { ref: 'trigger_player' };
    return { trigger: { type: 'phase', step: STEP_WORDS[m[2]!]!, whose }, it: { ref: 'self' }, player: whose === 'you' ? null : { ref: 'trigger_player' } };
  }

  // Baral: "Whenever a spell or ability you control counters a spell" (CR 701.6a).
  if (t === 'a spell or ability you control counters a spell') return { trigger: { type: 'counters_spell', who: 'you' }, it: null, player: null };
  // CR 731.1a: "Whenever day becomes night or night becomes day"
  if (t === 'day becomes night or night becomes day') return { trigger: { type: 'day_night_changed' }, it: { ref: 'self' }, player: null };
  // Chandra, Fire Artisan: "Whenever one or more loyalty counters are removed from Chandra, she deals that much damage …"
  const removedFrom = /^one or more (\S+) counters are removed from ~$/.exec(t);
  if (removedFrom) {
    b.eventAmount = true;
    return { trigger: { type: 'counters_removed', counter: removedFrom[1]! }, it: { ref: 'self' }, player: null };
  }
  // CR 702.63a (vanishing): "When the last time counter is removed from ~"
  const lastCounter = /^the last (\S+) counter is removed from ~$/.exec(t);
  if (lastCounter) return { trigger: { type: 'last_counter_removed', counter: lastCounter[1]! }, it: { ref: 'self' }, player: null };
  // CR 702.37 / 708: "When ~ is turned face up"
  if (t === '~ is turned face up') return { trigger: { type: 'turned_face_up', subject: { ref: 'self' } }, it: { ref: 'self' }, player: null };
  // CR 716.2a: "When this Class becomes level 2"
  const level = /^~ becomes level (\d+)$/.exec(t);
  if (level) return { trigger: { type: 'becomes_level', level: Number(level[1]) }, it: { ref: 'self' }, player: null };
  // CR 702.21a (ward): "becomes the target of a spell or ability an opponent controls".
  // Venerated Rotpriest: "Whenever a creature you control becomes the target of a spell" — any of them.
  // Wild Defiance: "… becomes the target of an instant or sorcery spell" — a spell of those types.
  const targeted = /^(~|(?:a|an|another) .+?) becomes the target of (a spell or ability|a spell|an ability|an instant or sorcery spell)(?: (an opponent|you) controls?)?( for the first time each turn)?$/.exec(t);
  if (targeted) {
    let subject: Ref = { ref: 'self' };
    if (targeted[1] !== '~') {
      const other = /^another /.test(targeted[1]!);
      const pf = parseFilter(targeted[1]!.replace(/^(?:a|an|another) /, ''), b);
      if (!pf || pf.plural || pf.filter.zone) return null;
      subject = { ref: 'all', filter: { ...pf.filter, ...(other ? { other: true } : {}) } };
    }
    // Goldspan Dragon: "becomes the target of a spell" — not an ability.
    const of = targeted[2] === 'a spell' ? { targetedBy: 'spell' } : targeted[2] === 'an ability' ? { targetedBy: 'ability' } : targeted[2] === 'an instant or sorcery spell' ? { targetedBy: 'spell', spellTypes: ['Instant', 'Sorcery'] } : {};
    // Willbreaker: "… gain control of that creature"; Cowardice: "return that creature to its owner's hand" — the permanent
    // that became a target.
    if (subject.ref !== 'self') for (const n of ['that creature', 'that permanent']) b.named[n] = { ref: 'trigger_targeted' };
    // Phantasmal Image: "When this creature becomes the target of a spell or ability, sacrifice it." — "it" is this
    // creature; "that spell" (Bonecrusher Giant's "that spell's controller") is the spell.
    // Frost Titan, Kira: "counter that spell or ability".
    for (const n of ['that spell or ability', 'that spell', 'that ability']) b.named[n] ??= { ref: 'trigger_object' };
    return {
      trigger: { type: 'becomes_target', subject, ...of, ...(targeted[3] ? { by: targeted[3] === 'you' ? 'you' : 'opponent' } : {}), ...(targeted[4] ? { firstEachTurn: true } : {}) },
      it: subject.ref === 'self' ? { ref: 'self' } : { ref: 'trigger_targeted' },
      player: { ref: 'trigger_player' },
    };
  }
  // "Whenever ~ blocks a creature with flying" — the creature it blocks is of that kind.
  const blocksA = /^~ blocks (?:a|an) (.+)$/.exec(t);
  if (blocksA) {
    const pf = parseFilter(blocksA[1]!, b);
    if (!pf || pf.plural) return null;
    // "that creature" is the one it blocks (the trigger's object).
    b.named['that creature'] = { ref: 'trigger_object' };
    b.named['both creatures'] = { ref: 'self' };
    return { trigger: { type: 'blocks', subject: { ref: 'self' }, blocked: pf.filter }, it: { ref: 'self' }, player: null };
  }
  // CR 509.3c: "blocks or becomes blocked", "becomes blocked", "becomes blocked by a creature without flanking".
  // Infiltration Lens: "Whenever equipped creature becomes blocked by a creature".
  const attachedBlocked = /^(equipped|enchanted) creature becomes blocked(?: by (?:a|an) (.+))?$/.exec(t);
  if (attachedBlocked) {
    const by = attachedBlocked[2] ? parseFilter(attachedBlocked[2], b) : null;
    if (attachedBlocked[2] && (!by || by.plural)) return null;
    if (by) b.named['the blocking creature'] = b.named['that creature'] = { ref: 'trigger_object' };
    b.named['defending player'] = { ref: 'trigger_player' };
    return { trigger: { type: 'becomes_blocked', subject: { ref: 'attached' }, ...(by ? { by: by.filter } : {}) }, it: by ? { ref: 'trigger_object' } : { ref: 'attached' }, player: null };
  }
  // Barrow-Blade: "Whenever equipped creature blocks or becomes blocked by a creature, that creature loses all abilities …".
  const attachedEither = /^(?:equipped|enchanted) creature blocks or becomes blocked by (?:a|an) (.+)$/.exec(t);
  if (attachedEither) {
    const by = parseFilter(attachedEither[1]!, b);
    if (!by || by.plural) return null;
    // Venom: "… blocks or becomes blocked by a non-Wall creature, destroy the other creature at end of combat."
    b.named['that creature'] = b.named['the creature'] = b.named['the other creature'] = { ref: 'trigger_object' };
    b.named['both creatures'] = { ref: 'attached' };
    return { trigger: { type: 'blocks', subject: { ref: 'attached' }, orBlocked: true, other: by.filter }, it: { ref: 'trigger_object' }, player: null };
  }
  const blocked = /^~ (blocks or becomes blocked|becomes blocked)(?: by (?:a|an) (.+))?$/.exec(t);
  if (blocked) {
    const by = blocked[2] ? parseFilter(blocked[2], b) : null;
    if (blocked[2] && (!by || by.plural)) return null;
    // "Whenever ~ becomes blocked by a creature, destroy that creature." — the blocker (CR 509.3d: one trigger each).
    if (by) {
      b.named['the blocking creature'] = { ref: 'trigger_object' };
      if (blocked[1] === 'becomes blocked') b.named['that creature'] = b.named['the creature'] = { ref: 'trigger_object' };
    }
    // CR 506.2: the defending player is the one whose creatures block it.
    if (blocked[1] === 'becomes blocked') b.named['defending player'] = { ref: 'trigger_player' };
    // Engulfing Slagwurm: "Whenever ~ blocks or becomes blocked by a creature, destroy that creature." — once for each
    // creature it blocks or is blocked by, about that creature (CR 509.3c–d).
    if (by && blocked[1] === 'blocks or becomes blocked') b.named['that creature'] = b.named['the creature'] = b.named['the other creature'] = { ref: 'trigger_object' };
    if (by) b.named['both creatures'] = { ref: 'self' };
    const trigger: TriggerNode =
      blocked[1] === 'becomes blocked'
        ? { type: 'becomes_blocked', subject: { ref: 'self' }, ...(by ? { by: by.filter } : {}) }
        : { type: 'blocks', subject: { ref: 'self' }, orBlocked: true, ...(by ? { other: by.filter } : {}) };
    return { trigger, it: { ref: 'self' }, player: null };
  }

  // Innocent Bystander: "Whenever this creature is dealt 3 or more damage" — at once.
  const dealtAtLeast = /^~ is dealt (\w+) or more damage$/.exec(t);
  if (dealtAtLeast && typeof parseAmount(dealtAtLeast[1]!) === 'number') {
    b.eventAmount = true;
    return { trigger: { type: 'dealt_damage', subject: { ref: 'self' }, atLeast: parseAmount(dealtAtLeast[1]!) as number }, it: { ref: 'self' }, player: null };
  }
  // "Whenever ~ deals damage", "deals combat damage", "is dealt damage" — with an amount ("that much").
  const damage = /^(~|enchanted creature|equipped creature) (deals damage|deals combat damage|is dealt damage|is dealt (?:non)?combat damage)$/.exec(t);
  if (damage) {
    const subject: Ref = damage[1] === '~' ? { ref: 'self' } : { ref: 'attached' };
    const dealtKind = /^is dealt (noncombat|combat) damage$/.exec(damage[2]!)?.[1];
    const trigger: TriggerNode = dealtKind
      ? { type: 'dealt_damage', subject, ...damageKind(dealtKind) }
      : damage[2] === 'is dealt damage' ? { type: 'dealt_damage', subject } : { type: 'deals_damage', subject, ...(damage[2] === 'deals combat damage' ? { combat: true } : {}) };
    b.eventAmount = true;
    return { trigger, it: subject, player: null };
  }
  // CR 701.17a: Mirelurk Queen: "Whenever one or more nonland cards are milled"; Zellix: "Whenever a player mills one or
  // more creature cards"; Glowing One: "Whenever a player mills a nonland card" (once for each).
  const milled = /^one or more (nonland |creature )?cards are milled$/.exec(t) ?? /^(?:a player|an opponent|you) mills? (?:one or more|a|an) (nonland |creature )?cards?$/.exec(t);
  if (milled) {
    const batch = /one or more/.test(t);
    const who = /^an opponent/.test(t) ? 'opponent' : /^you /.test(t) ? 'you' : 'any';
    const filter: ObjectFilter | undefined = milled[1] === 'nonland ' ? { notTypes: ['Land'] } : milled[1] === 'creature ' ? { types: ['Creature'] } : undefined;
    b.eventAmount = batch;
    return { trigger: { type: 'milled', who, ...(batch ? { batch: true } : {}), ...(filter ? { filter } : {}) }, it: batch ? null : { ref: 'trigger_object' }, player: { ref: 'trigger_player' } };
  }
  // Quilled Greatwurm: "Whenever a creature you control deals combat damage during your turn, put that many +1/+1
  // counters on it." — once for all the damage it dealt at once.
  const othersDeal = / creature or spell deals /.test(t) ? null : /^(a|an|another) (.+?) deals (combat )?damage$/.exec(t);
  if (othersDeal) {
    const pf = parseFilter(othersDeal[2]!, b);
    if (!pf || pf.plural || pf.filter.zone) return null;
    if (othersDeal[1] === 'another') pf.filter.other = true;
    b.eventAmount = true;
    b.itOnField = true;
    return { trigger: { type: 'deals_damage', subject: { ref: 'all', filter: pf.filter }, ...(othersDeal[3] ? { combat: true } : {}) }, it: { ref: 'trigger_object' }, player: null };
  }
  // Wrathful Red Dragon: "Whenever a Dragon you control is dealt damage, it deals that much damage to …".
  const othersDealt = t === 'an opponent is dealt damage' ? null : /^(a|an|another) (.+?) is dealt damage$/.exec(t);
  if (othersDealt) {
    const pf = parseFilter(othersDealt[2]!, b);
    if (!pf || pf.plural || pf.filter.zone) return null;
    if (othersDealt[1] === 'another') pf.filter.other = true;
    b.eventAmount = true;
    b.itOnField = true;
    return { trigger: { type: 'dealt_damage', subject: { ref: 'all', filter: pf.filter } }, it: { ref: 'trigger_object' }, player: null };
  }
  // Briarbridge Patrol: "Whenever this creature deals damage to one or more creatures" — once for all of them at a time.
  const toCreatures = /^(~|enchanted creature|equipped creature) deals (combat )?damage to one or more creatures$/.exec(t);
  if (toCreatures) {
    const subject: Ref = toCreatures[1] === '~' ? { ref: 'self' } : { ref: 'attached' };
    return { trigger: { type: 'deals_damage', subject, to: 'creatures', ...(toCreatures[2] ? { combat: true } : {}) }, it: subject, player: null };
  }
  // Vampire Slayer: "Whenever this creature deals damage to a Vampire, destroy that creature." — a creature of that type.
  const toSubtype = /^(~|enchanted creature|equipped creature) deals (combat )?damage to an? ([A-Z][a-z]+)$/.exec(t);
  if (toSubtype && isSubtype(toSubtype[3]!)) {
    const subject: Ref = toSubtype[1] === '~' ? { ref: 'self' } : { ref: 'attached' };
    b.eventAmount = true;
    b.named['that creature'] = { ref: 'trigger_object' };
    return { trigger: { type: 'deals_damage', subject, to: 'creature', hitFilter: { subtypes: [toSubtype[3]!] }, ...(toSubtype[2] ? { combat: true } : {}) }, it: subject, player: null };
  }
  // "Whenever ~ deals damage to a player", "… to an opponent": "that player" is the player dealt damage.
  const damageTo = /^(~|enchanted creature|equipped creature) deals (combat )?damage to (a player|an opponent|a creature)$/.exec(t);
  if (damageTo && !(damageTo[2] && damageTo[3] !== 'an opponent')) {
    const subject: Ref = damageTo[1] === '~' ? { ref: 'self' } : { ref: 'attached' };
    b.eventAmount = true;
    // "Whenever ~ deals damage to a creature" — "that creature" is the creature dealt damage.
    if (damageTo[3] === 'a creature') {
      // Venomous Fangs: "Whenever enchanted creature deals damage to a creature, destroy the other creature."
      b.named['that creature'] = b.named['the other creature'] = { ref: 'trigger_object' };
      return { trigger: { type: 'deals_damage', subject, to: 'creature' }, it: subject, player: null };
    }
    // Fungal Shambler: "… deals damage to an opponent, you draw a card and that opponent discards a card."
    if (damageTo[3] === 'an opponent') b.named['that opponent'] ??= { ref: 'trigger_player' };
    return {
      trigger: { type: 'deals_damage', subject, to: damageTo[3] === 'a player' ? 'player' : 'opponent', ...(damageTo[2] ? { combat: true } : {}) },
      it: subject,
      player: { ref: 'trigger_player' },
    };
  }
  // Niv-Mizzet, Visionary: "Whenever a source you control deals noncombat damage to an opponent" — once for each source
  // and player; "that player" is the one dealt damage.
  // Dragonborn Champion: "Whenever a source you control deals 5 or more damage to a player".
  const sourceHits = /^a source you control deals (noncombat |combat )?(?:(\w+) or more )?damage to (an opponent|a player)$/.exec(t);
  if (sourceHits) {
    b.eventAmount = true;
    const kind = sourceHits[1]?.trim();
    const least = sourceHits[2] ? parseAmount(sourceHits[2]) : null;
    if (sourceHits[2] && typeof least !== 'number') return null;
    return {
      trigger: { type: 'deals_damage', subject: { ref: 'all', filter: { controller: 'you' } }, to: sourceHits[3] === 'a player' ? 'player' : 'opponent', ...damageKind(kind), ...(typeof least === 'number' ? { atLeast: least } : {}) },
      it: { ref: 'trigger_object' },
      player: { ref: 'trigger_player' },
    };
  }
  // No Mercy, Mikaeus: "Whenever a creature deals damage to you" — once for each source.
  const hitsYou = /^(?:a|an) (.+?) deals (combat )?damage to you$/.exec(t);
  if (hitsYou) {
    // Michiko Konda: "Whenever a source an opponent controls deals damage to you, that player sacrifices …" — the
    // source's controller.
    const source = /^source( an opponent controls)?$/.exec(hitsYou[1]!);
    const pf = source ? { filter: source[1] ? { controller: 'opponent' as const } : {}, plural: false } : parseFilter(hitsYou[1]!, b);
    if (pf && !pf.plural && !(pf.filter as ObjectFilter).zone) {
      b.eventAmount = true;
      const subject: Ref = { ref: 'all', filter: pf.filter };
      const theirs = (pf.filter as ObjectFilter).controller === 'opponent';
      return { trigger: { type: 'deals_damage', subject, to: 'you', ...(hitsYou[2] ? { combat: true } : {}) }, it: { ref: 'trigger_object' }, player: theirs ? { ref: 'trigger_player' } : null };
    }
  }
  // "Whenever ~ deals combat damage to a player or planeswalker" / "… or battle"
  const hitsOr = /^(~|enchanted creature|equipped creature) deals combat damage to a player or (planeswalker|battle)$/.exec(t);
  if (hitsOr) {
    const subject: Ref = hitsOr[1] === '~' ? { ref: 'self' } : { ref: 'attached' };
    b.eventAmount = true;
    return { trigger: { type: 'deals_combat_damage', subject, to: `player_or_${hitsOr[2]}` }, it: subject, player: { ref: 'trigger_player' } };
  }
  // "Whenever a source deals damage to ~"
  // Once for each source (Phyrexian Obliterator: "that source's controller sacrifices that many permanents").
  if (t === 'a source deals damage to ~') {
    b.eventAmount = true;
    b.named["that source's controller"] = { ref: 'trigger_player' };
    return { trigger: { type: 'dealt_damage', subject: { ref: 'self' }, perSource: true }, it: { ref: 'self' }, player: null };
  }
  // CR 701.37: "When ~ becomes monstrous"; CR 702.110b: "When ~ exploits a creature"; "When you sacrifice ~".
  if (t === '~ becomes monstrous') {
    b.eventAmount = true;
    return { trigger: { type: 'becomes_monstrous' }, it: { ref: 'self' }, player: null };
  }
  if (t === '~ exploits a creature') return { trigger: { type: 'sacrificed', exploit: true, filter: { types: ['Creature'] } }, it: { ref: 'self' }, player: null };
  if (t === 'you sacrifice ~') return { trigger: { type: 'sacrificed', self: true }, it: { ref: 'trigger_object' }, player: null };
  const attachedHits = /^(enchanted|equipped) creature deals combat damage to a player$/.exec(t);
  if (attachedHits) {
    b.eventAmount = true;
    return { trigger: { type: 'deals_combat_damage', subject: { ref: 'attached' }, to: 'player' }, it: { ref: 'attached' }, player: { ref: 'trigger_player' } };
  }
  // "Whenever enchanted player is attacked" / "a player attacks enchanted player with one or more creatures"
  // ("that player" is the enchanted player; "that attacking player" the one attacking).
  if (t === 'enchanted player is attacked') {
    return { trigger: { type: 'player_attacked', who: 'enchanted' }, it: { ref: 'self' }, player: { ref: 'enchanted_player' } };
  }
  if (/^a player attacks enchanted player with one or more creatures$|^you attack enchanted player with one or more creatures$/.test(t)) {
    b.named['that attacking player'] = { ref: 'trigger_player' };
    return {
      trigger: { type: 'player_attacked', who: 'enchanted', ...(t.startsWith('you ') ? { by: 'you' } : {}) },
      it: { ref: 'self' },
      player: { ref: 'trigger_player' },
    };
  }
  const attacksCursed = /^(?:a|an) (.+?) attacks enchanted player$/.exec(t);
  if (attacksCursed) {
    const pf = parseFilter(attacksCursed[1]!, b);
    if (!pf || pf.plural) return null;
    return { trigger: { type: 'attacks', subject: { ref: 'all', filter: pf.filter }, defender: 'enchanted' }, it: { ref: 'trigger_object' }, player: { ref: 'enchanted_player' } };
  }
  const hitsCursed = /^(?:a|an) (.+?) deals combat damage to enchanted player$/.exec(t);
  if (hitsCursed) {
    const pf = parseFilter(hitsCursed[1]!, b);
    if (!pf || pf.plural) return null;
    b.eventAmount = true;
    return { trigger: { type: 'deals_combat_damage', subject: { ref: 'all', filter: pf.filter }, to: 'enchanted' }, it: { ref: 'trigger_object' }, player: { ref: 'trigger_player' } };
  }
  if (/^you're dealt damage$|^you are dealt damage$|^enchanted player is dealt damage$/.test(t)) {
    b.eventAmount = true;
    const cursed = t.startsWith('enchanted');
    return { trigger: { type: 'player_dealt_damage', who: cursed ? 'enchanted' : 'you' }, it: { ref: 'self' }, player: cursed ? { ref: 'enchanted_player' } : { ref: 'you' } };
  }
  // War Elemental: "Whenever an opponent is dealt damage"; Chandra's Spitfire: "… is dealt noncombat damage".
  const oppDealt = /^an opponent is dealt (combat |noncombat )?damage$/.exec(t);
  if (oppDealt) {
    b.eventAmount = true;
    const kind = oppDealt[1]?.trim();
    return { trigger: { type: 'player_dealt_damage', who: 'opponent', ...damageKind(kind) }, it: { ref: 'self' }, player: { ref: 'trigger_player' } };
  }
  // Master of Barbs: "Whenever one or more opponents are dealt noncombat damage" — once for all of them at a time.
  const oppsDealt = /^one or more opponents are dealt (combat |noncombat )?damage$/.exec(t);
  if (oppsDealt) {
    const kind = oppsDealt[1]?.trim();
    return { trigger: { type: 'player_dealt_damage', who: 'opponent', batch: true, ...damageKind(kind) }, it: { ref: 'self' }, player: null };
  }
  // Valgavoth, Harrower of Souls: "Whenever an opponent loses life for the first time during each of their turns"; The Master
  // of Lake-town: "Whenever a player loses life".
  // Emet-Selch: "Whenever one or more opponents lose life" — once for all of them at a time.
  if (t === 'one or more opponents lose life') return { trigger: { type: 'lose_life', who: 'opponent', batch: true }, it: { ref: 'self' }, player: null };
  const loses = /^(an opponent|you|a player) loses? life( for the first time each turn| for the first time during each of their turns| during their turn)?$/.exec(t);
  if (loses) {
    b.eventAmount = true;
    const first = /first time/.test(loses[2] ?? '');
    const theirTurn = /their turn/.test(loses[2] ?? '');
    if (theirTurn && loses[1] === 'you') return null;
    return {
      trigger: { type: 'lose_life', who: loses[1] === 'you' ? 'you' : loses[1] === 'a player' ? 'any' : 'opponent', ...(first ? { firstEachTurn: true } : {}), ...(theirTurn ? { while: duringTurn(true, 'theirs') } : {}) },
      it: { ref: 'self' },
      player: { ref: 'trigger_player' },
    };
  }

  // Guild Artisan: "Whenever this creature attacks a player, if no opponent has more life than that player, …" — a player,
  // not a planeswalker or battle; "that player" is the one attacked.
  // Kaalia of the Vast: "Whenever Kaalia attacks an opponent" — the same, since only opponents can be attacked (CR 506.2).
  if (t === '~ attacks a player' || t === '~ attacks an opponent') {
    b.named['that player'] = b.named['that opponent'] = { ref: 'trigger_player' };
    return { trigger: { type: 'attacks', subject: { ref: 'self' }, defender: 'player' }, it: { ref: 'self' }, player: { ref: 'trigger_player' } };
  }
  // CR 702.105a (dethrone): "Whenever ~ attacks the player with the most life or tied for most life"
  if (t === '~ attacks the player with the most life or tied for most life') {
    b.named['defending player'] = { ref: 'trigger_player' };
    return { trigger: { type: 'attacks', subject: { ref: 'self' }, defender: 'most_life' }, it: { ref: 'self' }, player: null };
  }
  // CR 702.149a (training): "Whenever ~ and at least one other creature with power greater than ~'s power attack"
  if (t === "~ and at least one other creature with power greater than ~'s power attack") {
    return { trigger: { type: 'attacks', subject: { ref: 'self' }, withGreaterPower: true }, it: { ref: 'self' }, player: null };
  }
  // Merry, Esquire of Rohan: "Whenever you attack with Merry and another legendary creature".
  const withAnother = /^you attack with ~ and (?:another|at least one other) (.+)$/.exec(t);
  if (withAnother) {
    const pf = parseFilter(withAnother[1]!, b);
    if (!pf || pf.plural || pf.filter.zone) return null;
    return { trigger: { type: 'attacks', subject: { ref: 'self' }, withOther: pf.filter }, it: { ref: 'self' }, player: null };
  }
  // "Whenever ~ and at least two other creatures attack"
  const withOthers = /^~ and at least (\w+) other creatures? attack$/.exec(t);
  if (withOthers) {
    const n = NUMBER_WORDS[withOthers[1]!];
    if (!n) return null;
    b.named['defending player'] = { ref: 'trigger_player' };
    return { trigger: { type: 'attacks', subject: { ref: 'self' }, withOthers: n }, it: { ref: 'self' }, player: null };
  }
  // "Whenever a creature attacks you or a planeswalker you control"
  const attacksYou = /^(?:a|an) (.+?) attacks you or a planeswalker you control$/.exec(t);
  if (attacksYou) {
    const pf = parseFilter(attacksYou[1]!, b);
    if (!pf || pf.plural) return null;
    b.named['that creature'] = { ref: 'trigger_object' };
    return { trigger: { type: 'attacks', subject: { ref: 'all', filter: pf.filter }, defender: 'you' }, it: { ref: 'trigger_object' }, player: null };
  }
  // Aurelia, the Law Above: "Whenever a player attacks with three or more creatures" — anyone (CR 508.3d).
  // Firemane Commando: "Whenever another player attacks with two or more creatures, they draw a card if none of those
  // creatures attacked you."
  // Avatar Roku: "Whenever a player attacks" — once as attackers are declared, whoever attacks (CR 508.3d).
  // Jolene, the Plunder Queen: "Whenever a player attacks one or more of your opponents" — creatures attacking them.
  if (t === 'a player attacks one or more of your opponents') {
    b.named['that attacking player'] = { ref: 'trigger_player' };
    return { trigger: { type: 'you_attack', anyone: true, atOpponents: true }, it: { ref: 'self' }, player: { ref: 'trigger_player' } };
  }
  // Karazikar, the Eye Tyrant: "Whenever an opponent attacks another one of your opponents" — creatures attacking them.
  if (t === 'an opponent attacks another one of your opponents') {
    b.named['the attacking player'] = b.named['that attacking player'] = { ref: 'trigger_player' };
    return { trigger: { type: 'you_attack', anyone: true, other: true, atOpponents: true }, it: { ref: 'self' }, player: { ref: 'trigger_player' } };
  }
  const playerAttacks = /^(a|another) player attacks(?: with (\w+) or more creatures)?$/.exec(t);
  if (playerAttacks) {
    const min = playerAttacks[2] ? NUMBER_WORDS[playerAttacks[2]!] : 1;
    if (!min) return null;
    b.named['those creatures'] = { ref: 'all', filter: { types: ['Creature'], combat: 'attacking' } };
    return { trigger: { type: 'you_attack', anyone: true, min, ...(playerAttacks[1] === 'another' ? { other: true } : {}) }, it: { ref: 'self' }, player: { ref: 'trigger_player' } };
  }
  // CR 508.3d: "Whenever you attack", "… with two or more creatures", "Whenever one or more creatures you control attack".
  const youAttack = /^(?:you attack|one or more creatures you control attack)(?: with (\w+) or more creatures)?$/.exec(t);
  if (youAttack) {
    const min = youAttack[1] ? (NUMBER_WORDS[youAttack[1]] ?? Number(youAttack[1])) : undefined;
    if (youAttack[1] && !min) return null;
    // Champions from Beyond: "Whenever you attack with eight or more creatures, those creatures get +4/+4" — the attackers.
    b.named['those creatures'] = { ref: 'all', filter: { types: ['Creature'], controller: 'you', combat: 'attacking' } };
    // Angelic Guardian: "Whenever one or more creatures you control attack, they gain indestructible until end of turn."
    if (/^one or more/.test(t)) {
      b.named['they'] = b.named['those creatures'];
      b.named['them'] = b.named['those creatures'];
    }
    // Rabble Rousing: "Whenever you attack with one or more creatures, create that many …" — how many attack.
    b.eventAmount = true;
    return { trigger: { type: 'you_attack', ...(min ? { min } : {}) }, it: { ref: 'self' }, player: null };
  }
  // Trouble in Pairs: "Whenever an opponent attacks you with two or more creatures"; Mangara: "Whenever an opponent
  // attacks with creatures, if two or more of those creatures are attacking you and/or planeswalkers you control".
  // Lulu, Stern Guardian: "Whenever an opponent attacks you"; Cunning Rhetoric: "… you and/or one or more planeswalkers you
  // control" — once, as they declare attackers.
  // Orim's Prayer: "Whenever one or more creatures attack you" — the same.
  const oppAttacksYou = /^an opponent attacks you( and\/or one or more planeswalkers you control)?$/.exec(t.replace(/^one or more creatures attack you$/, 'an opponent attacks you'));
  if (oppAttacksYou) {
    // Sabotage Strategist: "Whenever one or more creatures attack you, those creatures get -1/-0 until end of turn."
    if (/^one or more creatures attack you$/.test(t)) b.named['those creatures'] = { ref: 'all', filter: { types: ['Creature'], combat: 'attacking', attackingYou: true } };
    return { trigger: { type: 'you_attack', opponent: true, atYou: oppAttacksYou[1] ? 'or_planeswalkers' : 'you', min: 1 }, it: { ref: 'self' }, player: { ref: 'trigger_player' } };
  }
  const oppAttacks =
    /^an opponent attacks you with (\w+) or more creatures$/.exec(t) ??
    /^an opponent attacks with creatures, if (\w+) or more of those creatures are attacking you(?: and\/or| or) (planeswalkers you control)$/.exec(t);
  if (oppAttacks) {
    const min = NUMBER_WORDS[oppAttacks[1]!] ?? Number(oppAttacks[1]);
    if (!min) return null;
    // Tomik, Wielder of Law: "that opponent loses 3 life" — the attacking player.
    b.named['that opponent'] = { ref: 'trigger_player' };
    return { trigger: { type: 'you_attack', opponent: true, atYou: oppAttacks[2] ? 'or_planeswalkers' : 'you', min }, it: { ref: 'self' }, player: { ref: 'trigger_player' } };
  }
  // General Kreat: "Whenever one or more Goblins you control attack" — once per declaration, if any of them attack.
  // Hermes, Overseer of Elpis: "Whenever you attack with one or more Birds" — the same.
  // Ainok Strike Leader: "Whenever you attack with this creature and/or your commander" — once, if either attacks (CR 903.3).
  // Jocasta, Automaton Avenger: "Whenever you attack with your commander".
  if (t === 'you attack with your commander') return { trigger: { type: 'you_attack', filter: { commander: true, owner: 'you' } }, it: { ref: 'self' }, player: null };
  if (/^you attack with (?:~|this creature) and\/or your commander$/.test(t)) {
    return { trigger: { type: 'you_attack', filter: { anyOf: [{ isSource: true }, { commander: true, owner: 'you' }] } }, it: { ref: 'self' }, player: null };
  }
  // Tide Skimmer: "Whenever you attack with two or more creatures with flying"; Harbin: "with five or more Soldiers".
  const attackWithN = /^you attack with (two|three|four|five|six|seven|eight) or more (.+)$/.exec(t);
  if (attackWithN && attackWithN[2] !== 'creatures') {
    const pf = parseFilter(attackWithN[2]!, b);
    if (!pf || !pf.plural || pf.filter.controller || pf.filter.zone) return null;
    const filter = { ...pf.filter, types: [...new Set([...(pf.filter.types ?? []), 'Creature'])] };
    b.named['those creatures'] = { ref: 'all', filter: { ...filter, controller: 'you', combat: 'attacking' } };
    return { trigger: { type: 'you_attack', filter, min: NUMBER_WORDS[attackWithN[1]!]! }, it: { ref: 'self' }, player: null };
  }
  const attackWith = /^you attack with one or more (.+)$/.exec(t);
  if (attackWith && !/ you control$/.test(attackWith[1]!) && attackWith[1] !== 'creatures') return parseTrigger(word, `one or more ${attackWith[1]} you control attack`, b);
  // The Earth King: "Whenever one or more creatures you control with power 4 or greater attack".
  const someAttack = /^one or more (.+? you control(?: with [^,]+)?) attack$/.exec(t);
  if (someAttack && someAttack[1] !== 'creatures you control') {
    const pf = parseFilter(someAttack[1]!, b);
    if (!pf || !(pf.plural || pf.invariant) || pf.filter.controller !== 'you') return null;
    const { controller: _c, ...filter } = pf.filter;
    b.named['those creatures'] = { ref: 'all', filter: { ...filter, types: [...new Set([...(filter.types ?? []), 'Creature'])], controller: 'you', combat: 'attacking' } };
    // Angelic Guardian: "Whenever one or more creatures you control attack, they gain indestructible until end of turn."
    b.named['they'] = b.named['those creatures'];
    b.named['them'] = b.named['those creatures'];
    // Vrestin, Menoptra Leader: "put a +1/+1 counter on each of them".
    b.named['each of them'] = b.named['those creatures'];
    // Poetic Ingenuity: "Whenever one or more Dinosaurs you control attack, create that many Treasure tokens."
    b.eventAmount = true;
    return { trigger: { type: 'you_attack', filter }, it: { ref: 'self' }, player: null };
  }
  // Duelist's Heritage: "Whenever one or more creatures attack" — whoever attacks (once per declaration, CR 508.3d).
  if (t === 'one or more creatures attack') return { trigger: { type: 'you_attack', anyone: true }, it: { ref: 'self' }, player: null };
  // CR 508.3e: "Whenever you attack a player" — "that player" is the one attacked.
  if (t === 'you attack a player') return { trigger: { type: 'you_attack', perPlayer: true }, it: { ref: 'self' }, player: { ref: 'trigger_player' } };
  // Akiri, Fearless Voyager: "Whenever you attack a player with one or more equipped creatures"; Dollmaker's Shop:
  // "Whenever one or more non-Toy creatures you control attack a player"; Horn of the Mark: "Whenever two or more
  // creatures you control attack a player" — once for each player attacked by enough of them (CR 508.3e).
  const attackPlayer =
    /^you attack a player with (one) or more (.+)$/.exec(t) ?? /^(one|two|three) or more (.+? you control(?: that .+)?) attack a player$/.exec(t);
  if (attackPlayer) {
    const pf = parseFilter(attackPlayer[2]!, b);
    if (!pf || !(pf.plural || pf.invariant) || (pf.filter.controller && pf.filter.controller !== 'you')) return null;
    const { controller: _c, ...filter } = pf.filter;
    const min = NUMBER_WORDS[attackPlayer[1]!]!;
    const isCreatures = JSON.stringify(filter) === JSON.stringify({ types: ['Creature'] });
    return {
      trigger: { type: 'you_attack', perPlayer: true, ...(isCreatures ? {} : { filter }), ...(min > 1 ? { min } : {}) },
      it: { ref: 'self' },
      player: { ref: 'trigger_player' },
    };
  }
  // Coveted Jewel: "Whenever one or more creatures an opponent controls attack you and aren't blocked" — once; "that
  // player" is the attacking player.
  const unblockedYou = /^(?:(a|an) (.+?) attacks you and isn't blocked|one or more (.+?) attack you and aren't blocked)$/.exec(t);
  if (unblockedYou) {
    const batch = Boolean(unblockedYou[3]);
    const pf = parseFilter((unblockedYou[2] ?? unblockedYou[3])!, b);
    if (!pf || pf.plural !== batch) return null;
    return {
      trigger: { type: 'unblocked', subject: { ref: 'all', filter: pf.filter }, you: true, ...(batch ? { batch: true } : {}) },
      it: batch ? null : { ref: 'trigger_object' },
      player: { ref: 'trigger_player' },
    };
  }
  // CR 509.3g: "Whenever ~ attacks and isn't blocked"
  const unblocked = /^(~|(?:enchanted|equipped) creature|(?:a|an) (.+?)) attacks and isn't blocked$/.exec(t);
  if (unblocked) {
    let subject: Ref = unblocked[1] === '~' ? { ref: 'self' } : { ref: 'attached' };
    if (unblocked[2]) {
      const pf = parseFilter(unblocked[2], b);
      if (!pf || pf.plural) return null;
      subject = { ref: 'all', filter: pf.filter };
    }
    b.named['defending player'] = { ref: 'trigger_player' };
    return { trigger: { type: 'unblocked', subject }, it: subject.ref === 'all' ? { ref: 'trigger_object' } : subject, player: null };
  }
  // "Whenever one or more creatures you control deal combat damage to a player": once for each player.
  // Kutzil: "one or more creatures you control each with power greater than its base power deals combat damage …"
  // Contaminant Grafter: "… deal combat damage to one or more players" — once, however many players.
  // Starscream, Norn's Decree: "Whenever one or more creatures [an opponent controls] deal combat damage to you" — once for
  // each player whose creatures did; "that opponent" is that player.
  const batchHitsYou = /^one or more (.+?) deal combat damage to you$/.exec(t);
  if (batchHitsYou) {
    const pf = parseFilter(batchHitsYou[1]!, b);
    if (!pf || !pf.plural || (pf.filter.controller && pf.filter.controller !== 'opponent')) return null;
    b.eventAmount = true;
    b.named['that opponent'] = { ref: 'trigger_player' };
    b.named['that player'] = { ref: 'trigger_player' };
    return { trigger: { type: 'combat_damage_batch', filter: pf.filter, to: 'you' }, it: { ref: 'self' }, player: { ref: 'trigger_player' } };
  }
  const batchHits =
    /^one or more (.+?) deal combat damage to (a player|an opponent|one of your opponents|one or more players)$/.exec(t) ??
    /^one or more (.+? each with .+?) deals combat damage to (a player|an opponent|one of your opponents)$/.exec(t);
  if (batchHits) {
    const pf = parseFilter(batchHits[1]!, b);
    if (!pf || !pf.plural) return null;
    const anyPlayers = batchHits[2] === 'one or more players';
    if (!anyPlayers) {
      b.eventAmount = true;
      // Heroes in a Half Shell: "a counter on each of those creatures" — those that dealt some of it.
      b.named['those creatures'] = b.named['each of those creatures'] = { ref: 'created' };
    }
    return {
      // To whom: "an opponent"; "one or more players" (one trigger for them all); "a player" otherwise (each of them).
      trigger: { type: 'combat_damage_batch', filter: pf.filter, ...(anyPlayers ? { to: 'any' } : batchHits[2] !== 'a player' ? { to: 'opponent' } : {}) },
      it: { ref: 'self' },
      player: anyPlayers ? null : { ref: 'trigger_player' },
    };
  }
  // "Whenever ~ attacks for the first time each turn" (with additional combat phases, CR 500.8)
  if (t === '~ attacks for the first time each turn') {
    b.named['defending player'] = { ref: 'trigger_player' };
    return { trigger: { type: 'attacks', subject: { ref: 'self' }, firstEachTurn: true }, it: { ref: 'self' }, player: null };
  }
  // CR 702.171b: "Whenever ~ attacks while saddled" — it's saddled as it attacks.
  if (t === '~ attacks while saddled') {
    b.named['defending player'] = { ref: 'trigger_player' };
    return { trigger: { type: 'attacks', subject: { ref: 'self' }, saddled: true }, it: { ref: 'self' }, player: null };
  }
  // Kaya's Ghostform: "When enchanted permanent dies or is put into exile" — it leaves for one of those zones.
  // God-Eternal Oketra: "When ~ dies or is put into exile from the battlefield".
  const attachedGone = /^(~|(?:enchanted|equipped) (?:creature|permanent|artifact|land)) (dies or is put into exile|is put into exile)(?: from the battlefield)?$/.exec(t);
  if (attachedGone) {
    const subject: Ref = attachedGone[1] === '~' ? { ref: 'self' } : { ref: 'attached' };
    const toZones = attachedGone[2] === 'is put into exile' ? ['exile'] : ['graveyard', 'exile'];
    return { trigger: { type: 'leaves', subject, toZones }, it: { ref: 'trigger_object' }, player: null };
  }
  // "Whenever equipped creature attacks", "When enchanted creature dies" (CR 603.10a: it looks back).
  const attachedEvent = /^(?:enchanted|equipped) (?:creature|land|permanent|artifact) (dies|is put into a graveyard|leaves the battlefield|attacks alone|attacks|blocks)$/.exec(t);
  if (attachedEvent) {
    const type = eventType(attachedEvent[1] === 'is put into a graveyard' ? 'dies' : attachedEvent[1]!);
    if (type === 'attacks') b.named['defending player'] = { ref: 'trigger_player' };
    const leaves = type === 'dies' || type === 'leaves';
    const alone = attachedEvent[1] === 'attacks alone' ? { alone: true } : {};
    return { trigger: { type, subject: { ref: 'attached' }, ...alone }, it: leaves ? { ref: 'trigger_object' } : { ref: 'attached' }, player: null };
  }
  // Forbidden Orchard: "Whenever you tap ~ for mana" — an ordinary triggered ability when it doesn't add mana (CR 605.1b).
  if (t === 'you tap ~ for mana') return { trigger: { type: 'tapped_for_mana', subject: { ref: 'self' } }, it: { ref: 'self' }, player: null };
  // Treasure Nabber: "Whenever an opponent taps an artifact for mana" — not a mana ability (CR 605.1b); it goes on the stack.
  // (Savage Firecat: "you tap a land for mana"; Storm Cauldron: "a land is tapped for mana".)
  const tapsFor = /^(an opponent|a player|you) taps? (a|an) (.+?) for mana$/.exec(t.replace(/^(an?) (.+) is tapped for mana$/, 'a player taps $1 $2 for mana'));
  if (tapsFor) {
    const pf = parseFilter(tapsFor[3]!, b);
    if (!pf || pf.plural || pf.filter.controller) return null;
    b.named[`that ${tapsFor[3]!.split(' ').pop()}`] = { ref: 'trigger_object' };
    const controller = tapsFor[1] === 'an opponent' ? { controller: 'opponent' as const } : tapsFor[1] === 'you' ? { controller: 'you' as const } : {};
    // Manabarbs: "… deals 1 damage to that player" — who tapped it.
    return { trigger: { type: 'tapped_for_mana', subject: { ref: 'all', filter: { ...pf.filter, ...controller } }, its: true }, it: { ref: 'trigger_object' }, player: { ref: 'trigger_player' } };
  }
  // Oscorp Industries: "When this land enters from a graveyard"; River Kelpie: "Whenever this creature or another permanent
  // enters from a graveyard" — any permanent (this one too).
  const fromYard = /^(.+?) enters from a graveyard$/.exec(t);
  if (fromYard) {
    const who = fromYard[1] === '~ or another permanent' ? 'a permanent' : fromYard[1]!;
    const inner = parseTrigger(word, `${who} enters`, b);
    if (!inner || inner.trigger.type !== 'enters' || inner.trigger.batch) return null;
    return { ...inner, trigger: { ...inner.trigger, fromZone: 'graveyard' } };
  }
  // Mystic Sanctuary: "When ~ enters untapped" — only if it isn't tapped as it enters.
  if (t === '~ enters untapped') return { trigger: { type: 'enters', subject: { ref: 'self' }, untapped: true }, it: { ref: 'self' }, player: null };
  // Ezuri, Stalker of Spheres: "Whenever you proliferate" (CR 701.34)
  // Voidwing Hybrid: "When you proliferate, return this card from your graveyard to your hand." — each time, as with "whenever".
  if (t === 'you proliferate') return { trigger: { type: 'proliferated' }, it: null, player: null };
  // Archivist of Oghma: "Whenever an opponent searches their library" (CR 701.23)
  const searches = /^(an opponent|a player) searches their library$/.exec(t);
  if (searches) return { trigger: { type: 'searched', who: searches[1] === 'an opponent' ? 'opponent' : 'any' }, it: null, player: { ref: 'trigger_player' } };
  // Burgeoning: "Whenever an opponent plays a land", Fastbond-style "Whenever you play a land"
  // City of Traitors: "When you play another land" (any land played, other than this one).
  // Shanid: "Whenever you play a legendary land"; Pia Nalaar, Consul of Revival: "… a land from exile".
  const plays = /^(you|an opponent|a player) plays? (a|another) (?:(legendary|basic|nonbasic) )?land(?: from (exile|your graveyard|a graveyard))?$/.exec(t);
  if (plays && (word === 'Whenever' || plays[2] === 'another')) {
    const who = plays[1] === 'you' ? 'you' : plays[1] === 'an opponent' ? 'opponent' : 'any';
    const filter: ObjectFilter | null =
      plays[3] === 'legendary' ? { supertypes: ['Legendary'] } : plays[3] === 'basic' ? { supertypes: ['Basic'] } : plays[3] === 'nonbasic' ? { notSupertypes: ['Basic'] } : null;
    return {
      trigger: { type: 'land_played', who, ...(plays[2] === 'another' ? { other: true } : {}), ...(filter ? { filter } : {}), ...(plays[4] ? { from: plays[4] === 'exile' ? 'exile' : 'graveyard' } : {}) },
      it: { ref: 'trigger_object' },
      player: who === 'you' ? { ref: 'you' } : { ref: 'trigger_player' },
    };
  }
  // Mirkwood Bats: "Whenever you create or sacrifice a token"; "Whenever you create a token", "… one or more creature
  // tokens" — tokens are created on the battlefield (CR 111.1), so as they enter under your control.
  // Akim, the Soaring Wind: "Whenever you create one or more tokens for the first time each turn".
  if (t === 'you create one or more tokens for the first time each turn' && word === 'Whenever') {
    return { trigger: { type: 'enters', subject: { ref: 'all', filter: { token: true, controller: 'you' } }, batch: true, firstEachTurn: true }, it: null, player: null };
  }
  const createOrSac = /^you create or sacrifice a token$/.test(t);
  const create = createOrSac ? null : /^you create (a|an|one or more) (?:(.+?) )?tokens?$/.exec(t);
  if ((create || createOrSac) && word === 'Whenever') {
    let filter: ObjectFilter = { token: true, controller: 'you' };
    if (create?.[2]) {
      const pf = parseFilter(`${create[2]} tokens`, b);
      if (!pf || !pf.plural || pf.filter.zone) return null;
      filter = { ...pf.filter, token: true, controller: 'you' };
    }
    const enters = { type: 'enters', subject: { ref: 'all', filter }, ...(create?.[1] === 'one or more' ? { batch: true } : {}) } as TriggerNode;
    if (!createOrSac) return { trigger: enters, it: { ref: 'trigger_object' }, player: null };
    const sac = parseTrigger(word, 'you sacrifice a token', b);
    if (!sac) return null;
    return { trigger: { type: 'either', of: [enters, sac.trigger] }, it: null, player: null };
  }
  // Amulet of Vigor: "Whenever a permanent you control enters tapped"; Charismatic Conqueror: "… enters untapped"
  const entersTapped = /^(.+) enters (tapped|untapped)$/.exec(t);
  if (entersTapped && entersTapped[1] !== '~') {
    const one = parseTrigger(word, `${entersTapped[1]} enters`, b);
    if (one && one.trigger.type === 'enters' && !one.trigger.batch) return { ...one, trigger: { ...one.trigger, [entersTapped[2]!]: true } };
  }
  const self = /^~ (enters(?: the battlefield)?|dies|is put into (?:a|your) graveyard from the battlefield|leaves the battlefield|attacks alone|attacks|blocks|deals combat damage to a player)$/.exec(t);
  if (self) {
    const type = eventType(self[1]!);
    if (type === 'deals_combat_damage') b.eventAmount = true;
    const leaves = type === 'dies' || type === 'leaves';
    // CR 506.2: for an attacking creature, "defending player" is the player it's attacking.
    if (type === 'attacks') b.named['defending player'] = { ref: 'trigger_player' };
    return {
      // Enigma Sphinx: "When this creature is put into your graveyard from the battlefield" — not when someone else controlled
      // it (its owner's graveyard isn't theirs, CR 603.3a).
      trigger: { type, subject: { ref: 'self' }, ...(type === 'deals_combat_damage' ? { to: 'player' } : {}), ...(self[1] === 'attacks alone' ? { alone: true } : {}), ...(/your graveyard/.test(self[1]!) ? { ownGraveyard: true } : {}) },
      // After a zone change "it" is the new object in the graveyard or wherever it went (CR 603.10a looks back to find it).
      it: leaves ? { ref: 'trigger_object' } : { ref: 'self' },
      player: type === 'deals_combat_damage' ? { ref: 'trigger_player' } : null,
    };
  }

  // CR 603.8: a state trigger — "When you control no Islands, sacrifice ~."
  // Dark Depths: "When Dark Depths has no ice counters on it, …"
  // Endrek Sahr: "When you control seven or more Thrulls, sacrifice Endrek Sahr."
  // Darksteel Reactor: "When this artifact has twenty or more charge counters on it, you win the game."
  // Endangered Armodon: "When you control a creature with toughness 2 or less, sacrifice this creature."
  if (word === 'When' && (/^you control no /.test(t) || /^you control (?:\w+) or more /.test(t) || /^you control an? \w+ with (?:power|toughness) \d+ or (?:less|greater)$/.test(t) || /^~ has no \S+ counters on it$/.test(t) || /^~ has (?:\w+) or (?:more|fewer) \S+ counters on (?:it|him|her)$/.test(t))) {
    const cond = parseCondition(t, b);
    if (cond) return { trigger: { type: 'state', condition: cond }, it: { ref: 'self' }, player: null };
  }
  // Eerie (before the "~ or another …" subjects): "Whenever an enchantment you control enters and whenever you fully unlock a Room"
  const eerie = /^(.+?) and whenever you fully unlock a Room$/.exec(t);
  if (eerie) {
    const one = parseTrigger(word, eerie[1]!, b);
    if (!one) return null;
    return { trigger: { type: 'either', of: [one.trigger, { type: 'fully_unlocked' }] }, it: { ref: 'trigger_object' }, player: one.player };
  }
  // Scrap Trawler: "Whenever this creature dies or another artifact you control is put into a graveyard from the
  // battlefield" — either event; "it" is what died.
  const selfOrOther = /^(~ dies) or ((?:a|an|another) .+? (?:dies|is put into a graveyard from the battlefield))$/.exec(t);
  if (selfOrOther) {
    const one = parseTrigger(word, selfOrOther[1]!, b);
    const two = one ? parseTrigger(word, selfOrOther[2]!, b) : null;
    if (one && two) return { trigger: { type: 'either', of: [one.trigger, two.trigger] }, it: { ref: 'trigger_object' }, player: null };
  }
  // Acquisition Octopus, Thassa's Emissary: "Whenever this creature or equipped creature deals combat damage to a player"
  // — either object's event; "it" is the one it happened to (Ogre-Head Helm's ruling: the equipped creature is sacrificed, not the Helm).
  const selfOrAttached = /^~ or (equipped|enchanted) creature (deals combat damage to a player|attacks|becomes blocked)$/.exec(t);
  if (selfOrAttached) {
    const one = parseTrigger(word, `~ ${selfOrAttached[2]}`, b);
    const two = one ? parseTrigger(word, `${selfOrAttached[1]} creature ${selfOrAttached[2]}`, b) : null;
    if (!one || !two) return null;
    b.itOnField = true;
    return { trigger: { type: 'either', of: [one.trigger, two.trigger] }, it: { ref: 'trigger_object' }, player: one.player ?? two.player };
  }
  // "When ~ enters or attacks", "Whenever ~ attacks or blocks", "When ~ enters or dies",
  // "When ~ enters and whenever it attacks": one ability with two trigger events (CR 603.2).
  // Aerial Extortionist: "enters or deals combat damage to a player"; Alpha Deathclaw: "enters or becomes monstrous".
  // Cryoshatter: "When enchanted creature becomes tapped or is dealt damage, destroy it."
  const either = /^(~|enchanted creature|equipped creature) (enters|attacks|blocks|dies|deals combat damage to a player|becomes tapped) (?:or|and whenever (?:it|~)) (attacks|blocks|dies|leaves the battlefield|is turned face up|is put into a graveyard from the battlefield|transforms into ~|becomes the target of a spell(?: or ability)?(?: an opponent controls)?|deals combat damage to a player|becomes monstrous|becomes tapped|is dealt damage)$/.exec(t);
  if (either && either[2] !== either[3]) {
    const one = parseTrigger(word, `${either[1]} ${either[2]}`, b);
    const two = one ? parseTrigger(word, `${either[1]} ${either[3]}`, b) : null;
    if (!one || !two) return null;
    // "It" is the object either event was about — the source itself (CR 603.10a looks back for "dies"); a spell that
    // targets it is "that spell".
    return { trigger: { type: 'either', of: [one.trigger, two.trigger] }, it: /becomes the target/.test(either[3]!) && either[1] === '~' ? { ref: 'self' } : { ref: 'trigger_object' }, player: one.player ?? two.player };
  }
  // Null Profusion, Recycle: "Whenever you play a card" — cast a spell or play a land (CR 601.1, 305.1).
  if (t === 'you play a card') {
    const one = parseTrigger(word, 'you cast a spell', b);
    const two = one ? parseTrigger(word, 'you play a land', b) : null;
    if (!one || !two) return null;
    return { trigger: { type: 'either', of: [one.trigger, two.trigger] }, it: null, player: null };
  }
  // Powerstone Minefield: "Whenever a creature attacks or blocks" — any creature, either way.
  const anyAttacksOrBlocks = /^(a creature|a creature you control|another creature|another creature you control) attacks or blocks$/.exec(t);
  if (anyAttacksOrBlocks) {
    const one = parseTrigger(word, `${anyAttacksOrBlocks[1]} attacks`, b);
    const two = one ? parseTrigger(word, `${anyAttacksOrBlocks[1]} blocks`, b) : null;
    if (!one || !two) return null;
    return { trigger: { type: 'either', of: [one.trigger, two.trigger] }, it: { ref: 'trigger_object' }, player: null };
  }
  // Giggling Skitterspike: "Whenever this creature attacks, blocks, or becomes the target of a spell".
  const three = /^~ (enters|attacks|blocks|dies), (attacks|blocks|dies|becomes tapped), or (attacks|blocks|dies|becomes the target of a spell(?: or ability)?)$/.exec(t);
  if (three && new Set(three.slice(1)).size === 3) {
    const parsed = three.slice(1).map((e) => parseTrigger(word, `~ ${e}`, b));
    if (!parsed.every(Boolean)) return null;
    return { trigger: { type: 'either', of: parsed.map((p) => p!.trigger) }, it: { ref: 'self' }, player: null };
  }
  // Staff of the Sun Magus: "Whenever you cast a white spell or a Plains you control enters"; Necklace of Girion: "Whenever
  // you cast a green spell and whenever a Forest you control enters" (CR 603.2).
  const castOrEnters = /^(you cast an? .+? spell) (?:or|and whenever) (an? .+? you control enters)$/.exec(t);
  if (castOrEnters) {
    const one = parseTrigger(word, castOrEnters[1]!, b.clone());
    const two = one ? parseTrigger(word, castOrEnters[2]!, b.clone()) : null;
    if (!one || !two) return null;
    return { trigger: { type: 'either', of: [one.trigger, two.trigger] }, it: null, player: null };
  }
  // Minsc & Boo: "When Minsc & Boo enters and at the beginning of your upkeep" (CR 603.2).
  const entersAt = /^~ enters and at (the beginning of .+)$/.exec(t);
  if (entersAt) {
    const one = parseTrigger(word, '~ enters', b);
    const two = one ? parseTrigger('At', entersAt[1]!, b) : null;
    if (!one || !two) return null;
    return { trigger: { type: 'either', of: [one.trigger, two.trigger] }, it: { ref: 'self' }, player: one.player ?? two.player };
  }
  // Heaped Harvest: "When this artifact enters and when you sacrifice it" (CR 603.2).
  const entersSac = /^~ enters and when you sacrifice (?:it|~)$/.exec(t);
  if (entersSac) {
    const one = parseTrigger(word, '~ enters', b);
    const two = one ? parseTrigger(word, 'you sacrifice ~', b) : null;
    if (!one || !two) return null;
    return { trigger: { type: 'either', of: [one.trigger, two.trigger] }, it: { ref: 'self' }, player: one.player ?? two.player };
  }
  // Cityscape Leveler: "When you cast this spell and whenever this creature attacks" (CR 603.2) — from the stack, then from
  // the battlefield.
  // Eldrazi Repurposer: "When you cast this spell and when this creature dies".
  const castAnd = /^you cast ~ and when(?:ever)? (?:it|~) (attacks|blocks|dies)$/.exec(t);
  if (castAnd) {
    const one = parseTrigger(word, 'you cast ~', b);
    const two = one ? parseTrigger('Whenever', `~ ${castAnd[1]}`, b) : null;
    if (!one || !two) return null;
    return { trigger: { type: 'either', of: [one.trigger, two.trigger] }, it: { ref: 'self' }, player: null };
  }
  // Up the Beanstalk: "When this enchantment enters and whenever you cast a spell with mana value 5 or greater" — two
  // unrelated events (CR 603.2), so there's no "it" or "that player" to speak of.
  const andWhenever = /^~ enters and whenever (.+)$/.exec(t);
  if (andWhenever && !/^(?:it|~) /.test(andWhenever[1]!)) {
    const one = parseTrigger(word, '~ enters', b);
    const two = one ? parseTrigger('Whenever', andWhenever[1]!, b) : null;
    if (!one || !two) return null;
    return { trigger: { type: 'either', of: [one.trigger, two.trigger] }, it: null, player: null };
  }
  // Kindred Discovery: "Whenever a creature you control of the chosen type enters or attacks"
  const eitherAny = /^((?:a|an|another) .+?) (enters|attacks) or (attacks|dies)$/.exec(t);
  if (eitherAny && eitherAny[2] !== eitherAny[3]) {
    const one = parseTrigger(word, `${eitherAny[1]} ${eitherAny[2]}`, b);
    const two = one ? parseTrigger(word, `${eitherAny[1]} ${eitherAny[3]}`, b) : null;
    if (!one || !two) return null;
    return { trigger: { type: 'either', of: [one.trigger, two.trigger] }, it: { ref: 'trigger_object' }, player: one.player ?? two.player };
  }
  // "Whenever ~ becomes tapped", "Whenever enchanted land becomes tapped", "Whenever a creature you control becomes tapped"
  // Hawkeye's Bow: "Whenever equipped creature becomes tapped".
  const tapped = /^(~|(?:enchanted|equipped) (?:creature|land|permanent|artifact)|(?:a|an|another) (.+?)) becomes (un)?tapped$/.exec(t);
  if (tapped) {
    let subject: Ref;
    if (tapped[1] === '~') subject = { ref: 'self' };
    else if (/^(?:enchanted|equipped) /.test(tapped[1]!)) subject = { ref: 'attached' };
    else {
      const pf = parseFilter(tapped[2]!, b);
      if (!pf || pf.plural) return null;
      if (/^another /.test(tapped[1]!)) pf.filter.other = true;
      subject = { ref: 'all', filter: pf.filter };
    }
    return { trigger: { type: 'becomes_tapped', subject, ...(tapped[3] ? { untapped: true } : {}) }, it: subject.ref === 'all' ? { ref: 'trigger_object' } : subject, player: null };
  }
  // "Whenever ~ or another Ally you control enters": the source itself, or another such object.
  const orSelf = /^~ or (?:another|other) (.+)$/.exec(t);
  if (orSelf) {
    const inner = parseTrigger(word, `another ${orSelf[1]}`, b);
    const subject = inner?.trigger.subject as Ref | undefined;
    if (!inner || subject?.ref !== 'all') return null;
    const { other: _o, ...filter } = subject.filter;
    inner.trigger.subject = { ref: 'all', filter: { ...filter, orSource: true } };
    return inner;
  }
  // "Whenever ~ deals combat damage to a creature" — "that creature" is the creature dealt damage.
  // Giant's Skewer: "Whenever equipped creature deals combat damage to a creature".
  const hitsCreature = /^(~|equipped creature|enchanted creature) deals combat damage to a creature$/.exec(t);
  if (hitsCreature) {
    b.eventAmount = true;
    b.named['that creature'] = { ref: 'trigger_object' };
    const subject: Ref = hitsCreature[1] === '~' ? { ref: 'self' } : { ref: 'attached' };
    return { trigger: { type: 'deals_combat_damage', subject, to: 'creature' }, it: subject, player: null };
  }
  // Sosuke, Son of Seshiro: "Whenever a Warrior you control deals combat damage to a creature" — "that creature" is the one
  // dealt damage.
  const othersHit = /^(a|an|another) (.+?) deals combat damage to a creature$/.exec(t);
  if (othersHit) {
    const pf = parseFilter(othersHit[2]!, b.clone());
    if (!pf || pf.plural || pf.filter.zone) return null;
    if (othersHit[1] === 'another') pf.filter.other = true;
    b.eventAmount = true;
    b.named['that creature'] = { ref: 'trigger_object' };
    return { trigger: { type: 'deals_combat_damage', subject: { ref: 'all', filter: pf.filter }, to: 'creature' }, it: { ref: 'trigger_object' }, player: null };
  }
  // "Whenever a creature you control becomes blocked", "Whenever a permanent you control is turned face up"
  const otherEvent = /^(?:a|an|another) (.+?) (becomes blocked|is turned face up)$/.exec(t);
  if (otherEvent) {
    const pf = parseFilter(otherEvent[1]!, b);
    if (!pf || pf.plural) return null;
    if (/^another /.test(t)) pf.filter.other = true;
    const subject: Ref = { ref: 'all', filter: pf.filter };
    return { trigger: { type: otherEvent[2] === 'becomes blocked' ? 'becomes_blocked' : 'turned_face_up', subject }, it: { ref: 'trigger_object' }, player: null };
  }
  // "Whenever one or more tokens you control enter": once for the batch.
  const batchEnter = /^one or more (other )?(.+?) enter(?: the battlefield)?( under your control)?$/.exec(t);
  if (batchEnter) {
    const pf = parseFilter(batchEnter[2]!, b);
    if (!pf || !pf.plural) return null;
    // "Whenever one or more other creatures you control with power 2 or less enter" (Welcoming Vampire)
    if (batchEnter[1]) pf.filter.other = true;
    if (batchEnter[3]) {
      if (pf.filter.controller) return null;
      pf.filter.controller = 'you';
    }
    // Ingenious Artillerist: "… deals that much damage" — how many entered.
    b.eventAmount = true;
    // Kambal: "for each of them, create a tapped token that's a copy of it" — the ones that entered.
    b.named['them'] = { ref: 'created' };
    return { trigger: { type: 'enters', subject: { ref: 'all', filter: pf.filter }, batch: true }, it: { ref: 'self' }, player: null };
  }
  // Skyboon Evangelist: "Whenever a creature with a counter on it attacks one of your opponents" — a player, not a planeswalker
  // or battle (every other player is an opponent, CR 806).
  const atOpponent = /^((?:a|an|another) .+?) attacks (?:a player|an opponent|one of your opponents)$/.exec(t);
  if (atOpponent) {
    const r = parseTrigger(word, `${atOpponent[1]} attacks`, b);
    if (!r || r.trigger.type !== 'attacks' || (r.trigger as { defender?: string }).defender) return null;
    // Calculating Lich: "Whenever a creature attacks one of your opponents, that player loses 1 life." — the one attacked.
    return { ...r, trigger: { ...r.trigger, defender: 'opponent' }, player: { ref: 'trigger_player' } };
  }
  const other = /^(?:a|an|another|one of your) (.+?) (enters(?: the battlefield)?(?: under your control)?|dies|is put into (?:a|your|an opponent's) graveyard from the battlefield|leaves the battlefield|attacks alone|attacks you|attacks|blocks|deals combat damage to (?:a player|an opponent|one of your opponents|TARGETPLAYER\d+))$/.exec(t);
  if (other) {
    const pf = parseFilter(other[1]!, b);
    if (!pf || pf.plural) return null;
    if (/^another /.test(t)) pf.filter.other = true;
    if (/under your control$/.test(other[2]!)) {
      if (pf.filter.controller) return null;
      pf.filter.controller = 'you';
    }
    // "is put into your graveyard from the battlefield": a card you own.
    if (/your graveyard/.test(other[2]!)) {
      if (pf.filter.owner) return null;
      pf.filter.owner = 'you';
    }
    // Viridian Revel: "Whenever an artifact is put into an opponent's graveyard from the battlefield" — one an opponent owns.
    if (/an opponent's graveyard/.test(other[2]!)) {
      if (pf.filter.owner) return null;
      pf.filter.owner = 'opponent';
    }
    // Great Train Heist: "Choose target opponent. Whenever a creature you control deals combat damage to that player this
    // turn, …" — the player the spell targeted.
    const toTarget = / to TARGETPLAYER(\d+)$/.exec(other[2]!);
    const type = eventType(other[2]!.replace(/ under your control$/, '').replace(/ alone$/, '').replace(/ you$/, '').replace(/ to (?:an opponent|one of your opponents|TARGETPLAYER\d+)$/, ' to a player'));
    if (type === 'attacks' && / you$/.test(other[2]!)) b.named['that creature'] = { ref: 'trigger_object' };
    // Brutal Hordechief: "Whenever a creature you control attacks, defending player loses 1 life" — the player it's attacking
    // (CR 506.2), or the controller of the planeswalker it's attacking.
    if (type === 'attacks' && !/ you$/.test(other[2]!)) b.named['defending player'] = { ref: 'trigger_player' };
    // Taborax: "Whenever another nontoken creature you control dies, put a +1/+1 counter on Taborax. If that creature was a
    // Cleric, …" — the creature that died, whatever "it" has become since.
    if (type === 'dies' && (pf.filter.types ?? []).includes('Creature')) b.named['that creature'] = { ref: 'trigger_object' };
    // Oran-Rief Hydra: "Whenever a land you control enters, put a +1/+1 counter on this creature. If that land is a Forest, …"
    if (type === 'enters' && (pf.filter.types ?? []).includes('Land')) b.named['that land'] = { ref: 'trigger_object' };
    // Old Gnawbone: "Whenever a creature you control deals combat damage to a player, create that many Treasure tokens."
    if (type === 'deals_combat_damage') b.eventAmount = true;
    return {
      trigger: {
        type,
        subject: { ref: 'all', filter: pf.filter },
        ...(type === 'deals_combat_damage' ? { to: toTarget ? 'target' : / to a player$/.test(other[2]!) ? 'player' : 'opponent' } : {}),
        ...(toTarget ? { index: Number(toTarget[1]) } : {}),
        ...(/ you$/.test(other[2]!) ? { defender: 'you_only' } : {}),
        // CR 702.83b: it's the only creature declared as an attacker.
        ...(/ alone$/.test(other[2]!) ? { alone: true } : {}),
      },
      it: { ref: 'trigger_object' },
      // "Whenever a creature enchanted player controls enters, that player …"; "Whenever a creature an opponent
      // controls dies, that player loses 2 life" (who controlled it).
      player:
        type === 'deals_combat_damage'
          ? { ref: 'trigger_player' }
          : pf.filter.controller === 'enchanted'
            ? { ref: 'enchanted_player' }
            : pf.filter.controller === 'opponent' && (type === 'dies' || type === 'leaves' || type === 'enters')
              ? { ref: 'trigger_player' }
              : null,
    };
  }

  // Trouble in Pairs: "Whenever an opponent attacks you with two or more creatures, draws their second card each turn, or
  // casts their second spell each turn" — one player, any of the events (CR 603.2).
  const playerEvents = word === 'Whenever' ? /^(an opponent|a player|you) ([a-z][^,]+), ([a-z][^,]+),? or ([a-z][^,]+)$/.exec(t) : null;
  if (playerEvents) {
    const parsed = playerEvents.slice(2).map((p) => parseTrigger('Whenever', `${playerEvents[1]} ${p}`, b.clone()));
    if (parsed.every(Boolean) && new Set(parsed.map((p) => JSON.stringify(p!.player))).size === 1) {
      return { trigger: { type: 'either', of: parsed.map((p) => p!.trigger) }, it: null, player: parsed[0]!.player };
    }
  }
  // Prosper: "Whenever you play a card from exile" — a land played or a spell cast from there.
  const playCard = word === 'Whenever' ? /^(an opponent|a player|you) plays? a card from (exile|your graveyard)$/.exec(t) : null;
  if (playCard) {
    const play = playCard[1] === 'you' ? 'play' : 'plays';
    const cast = playCard[1] === 'you' ? 'cast' : 'casts';
    const from = playCard[2] === 'exile' ? 'exile' : 'your graveyard';
    return parseTrigger(word, `${playCard[1]} ${play} a land from ${from} or ${cast} a spell from ${from}`, b);
  }
  // The Endstone: "Whenever you play a land or cast a spell"; Rocco: "Whenever a player plays a land from exile or casts a
  // spell from exile" — either event by the same player (CR 603.2).
  const twoEvents =
    word === 'Whenever'
      ? /^(an opponent|a player|you) ((?:plays?|casts?|draws?|discards?|sacrifices?|gains?|loses?|commits?) .+?) or ((?:plays?|casts?|draws?|discards?|sacrifices?|gains?|loses?|commits?) .+)$/.exec(t)
      : null;
  if (twoEvents) {
    const ok = [twoEvents[2]!, twoEvents[3]!].every((p) => parseTrigger('Whenever', `${twoEvents[1]} ${p}`, b.clone()));
    // Tergrid: "… sacrifices a nontoken permanent or discards a permanent card, you may put that card …" — what either
    // part names.
    const parsed = ok ? [twoEvents[2]!, twoEvents[3]!].map((p) => parseTrigger('Whenever', `${twoEvents[1]} ${p}`, b)) : [];
    if (ok && parsed.every(Boolean)) {
      // Cemetery Gatekeeper: "if it shares a card type with …" — the land or spell.
      const its = parsed.map((p) => JSON.stringify(p!.it));
      return {
        trigger: { type: 'either', of: parsed.map((p) => p!.trigger) },
        it: its[0] === its[1] ? parsed[0]!.it : null,
        player: twoEvents[1] === 'you' ? null : { ref: 'trigger_player' },
      };
    }
  }
  // Syr Konrad: "Whenever another creature dies, or a creature card is put into a graveyard from anywhere other than the
  // battlefield, or a creature card leaves your graveyard" — any of the events (CR 603.2).
  if (word === 'Whenever' && / or (?:a|an|another|one) /.test(t) && t.includes(', or ')) {
    const parts = t.split(/,? or (?=(?:a|an|another|one or more) )/);
    if (parts.length >= 3) {
      const parsed = parts.map((p) => parseTrigger('Whenever', p.replace(/,$/, ''), b.clone()));
      if (parsed.every(Boolean)) return { trigger: { type: 'either', of: parsed.map((p) => p!.trigger) }, it: { ref: 'trigger_object' }, player: null };
    }
  }
  // "Whenever a creature card is put into a graveyard from anywhere other than the battlefield" (Syr Konrad)
  // The Gitrog Monster: "Whenever one or more land cards are put into your graveyard from anywhere" — once per batch.
  // Hedge Shredder: "Whenever one or more land cards are put into your graveyard from your library, put them onto the
  // battlefield tapped." — "them" are the cards of that batch.
  // Crawling Sensation: "… from anywhere for the first time each turn".
  const intoYardBatch = /^one or more ((?:.+? )?cards) are put into (your|a|an opponent's) graveyard from (anywhere( other than the battlefield)?|your library)( for the first time each turn)?$/.exec(t);
  if (intoYardBatch) {
    const pf = parseFilter(`${intoYardBatch[1]} in a graveyard`, b);
    if (pf && pf.plural && pf.filter.zone === 'graveyard') {
      const { zone: _z, ...filter } = pf.filter;
      filter.token = false;
      if (intoYardBatch[2] !== 'a') filter.owner = intoYardBatch[2] === 'your' ? 'you' : 'opponent';
      // Only card types are known of the earlier cards (and only from anywhere).
      if (intoYardBatch[5] && (intoYardBatch[3] !== 'anywhere' || Object.keys(filter).some((k) => !['types', 'token', 'owner'].includes(k)))) return null;
      const fromLibrary = intoYardBatch[3] === 'your library';
      if (fromLibrary) b.named['them'] = { ref: 'created' };
      return { trigger: { type: 'put_into_graveyard', subject: { ref: 'all', filter }, batch: true, ...(intoYardBatch[4] ? { notFromBattlefield: true } : {}), ...(fromLibrary ? { fromZone: 'library' } : {}), ...(intoYardBatch[5] ? { firstEachTurn: true } : {}) }, it: null, player: null };
    }
  }
  // Bloodchief Ascension: "Whenever a card is put into an opponent's graveyard from anywhere" — "that player" is its owner.
  const intoYard = /^(a|an) ((?:.+? )?card) is put into (a|your|an opponent's) graveyard from anywhere( other than the battlefield)?$/.exec(t);
  if (intoYard) {
    const pf = parseFilter(`${intoYard[2]} in a graveyard`, b);
    if (pf && !pf.plural && pf.filter.zone === 'graveyard') {
      const { zone: _z, ...filter } = pf.filter;
      // A card: not a token (CR 108.2a).
      filter.token = false;
      if (intoYard[3] !== 'a') filter.owner = intoYard[3] === 'your' ? 'you' : 'opponent';
      return {
        trigger: { type: 'put_into_graveyard', subject: { ref: 'all', filter }, ...(intoYard[4] ? { notFromBattlefield: true } : {}) },
        it: { ref: 'trigger_object' },
        player: { ref: 'owner_of', of: { ref: 'trigger_object' } },
      };
    }
  }
  // "Whenever a creature card leaves your graveyard" — once for each card.
  // Vash, Freelance Archaeologist: "Whenever a card leaves your graveyard".
  const leavesOne = /^(a|an) ((?:.+? )?card) leaves your graveyard$/.exec(t);
  if (leavesOne) {
    const pf = parseFilter(`${leavesOne[2]} in your graveyard`, b);
    if (pf && !pf.plural && pf.filter.zone === 'graveyard') {
      const { zone: _z, owner: _o, ...filter } = pf.filter;
      return { trigger: { type: 'leave_graveyard', filter, each: true }, it: { ref: 'trigger_object' }, player: null };
    }
  }
  // Laelia, the Blade Reforged: "Whenever one or more cards are put into exile from your library and/or your graveyard"
  const exiledFromYours = /^one or more cards are put into exile from your (library|graveyard)(?: and\/or your (library|graveyard))?$/.exec(t);
  if (exiledFromYours) {
    const from = [exiledFromYours[1]!, ...(exiledFromYours[2] ? [exiledFromYours[2]] : [])];
    return { trigger: { type: 'leave_graveyard', from, to: 'exile' }, it: { ref: 'self' }, player: null };
  }
  // "Whenever one or more cards leave your graveyard", "… creature cards …"
  const leaveGy = /^one or more (cards|.+? cards) leave your graveyard$/.exec(t);
  if (leaveGy) {
    let filter: ObjectFilter | undefined;
    if (leaveGy[1] !== 'cards') {
      const pf = parseFilter(`${leaveGy[1]} in your graveyard`, b);
      if (!pf || !pf.plural || pf.filter.zone !== 'graveyard') return null;
      const { zone: _z, owner: _o, ...rest } = pf.filter;
      filter = rest;
    }
    return { trigger: { type: 'leave_graveyard', ...(filter ? { filter } : {}) }, it: { ref: 'self' }, player: null };
  }
  // CR 701.9 / 702.29d: "Whenever you discard a card", "an opponent discards a card", "you cycle or discard a card",
  // "you discard one or more cards", "you discard a creature card".
  // Archfiend of Ifnir: "Whenever you cycle or discard another card" — cycling is discarding (CR 702.29a): one event.
  // Hostile Investigator: "Whenever one or more players discard one or more cards".
  if (t === 'one or more players discard one or more cards') {
    b.eventAmount = true;
    return { trigger: { type: 'discard', who: 'any', batch: true, allPlayers: true }, it: { ref: 'self' }, player: null };
  }
  const discard = /^(you|an opponent|a player) (?:cycles? or )?discards? (a card|another card|one or more cards|(?:a|an) (.+?) card|one or more (.+?) cards)$/.exec(t);
  if (discard) {
    const kind = discard[3] ?? discard[4];
    let filter: ObjectFilter | undefined;
    if (kind) {
      const pf = parseFilter(`${kind} card in your hand`, b);
      if (!pf || pf.filter.zone !== 'hand') return null;
      const { zone: _z, owner: _o, ...rest } = pf.filter;
      filter = rest;
    }
    const batch = /^one or more/.test(discard[2]!);
    if (!batch) b.named['that card'] = { ref: 'trigger_object' };
    // Magmakin Artillerist: "… deals that much damage", Marauding Mako: "put that many +1/+1 counters" — how many.
    else b.eventAmount = true;
    return {
      trigger: { type: 'discard', who: discard[1] === 'you' ? 'you' : discard[1] === 'an opponent' ? 'opponent' : 'any', ...(batch ? { batch: true } : {}), ...(filter ? { filter } : {}), ...(discard[2] === 'another card' ? { other: true } : {}) },
      it: batch ? { ref: 'self' } : { ref: 'trigger_object' },
      player: { ref: 'trigger_player' },
    };
  }
  // CR 702.29c: "When you cycle ~" — when it's discarded to pay a cycling cost; it triggers from the graveyard.
  if (t === 'you cycle ~' || t === 'you cycle this card') {
    b.selfZone = 'graveyard';
    return { trigger: { type: 'activate', who: 'you', keyword: 'cycling', self: true }, it: { ref: 'self' }, player: null };
  }
  // "Whenever you cycle a card", "Whenever a player cycles a card", "Whenever you cycle another card"
  // Valiant Rescuer: "Whenever you cycle another card for the first time each turn".
  const cycles = /^(you|a player|an opponent) cycles? (a|another) card( for the first time each turn)?$/.exec(t);
  if (cycles) {
    const who = cycles[1] === 'you' ? 'you' : cycles[1] === 'an opponent' ? 'opponent' : 'any';
    if (cycles[3] && who !== 'you') return null;
    return { trigger: { type: 'activate', who, keyword: 'cycling', ...(cycles[2] === 'another' ? { other: true } : {}), ...(cycles[3] ? { firstEachTurn: true } : {}) }, it: { ref: 'self' }, player: { ref: 'trigger_player' } };
  }
  // CR 705: "Whenever you win a coin flip" (Tavern Scoundrel), "Whenever you lose a coin flip", "… flip a coin".
  const flip = /^you (win|lose|flip) a coin(?: flip)?$/.exec(t);
  if (flip) return { trigger: { type: 'coin_flipped', ...(flip[1] !== 'flip' ? { won: flip[1] === 'win' } : {}) }, it: { ref: 'self' }, player: { ref: 'you' } };
  // Grafted Exoskeleton: "Whenever this Equipment becomes unattached from a permanent" — "that permanent" is the one.
  if (/^(?:~|this (?:Equipment|Aura)) becomes unattached from a permanent$/.test(t)) {
    b.named['that permanent'] = { ref: 'trigger_object' };
    return { trigger: { type: 'unattached' }, it: { ref: 'trigger_object' }, player: null };
  }
  // Zndrsplt, Eye of Wisdom: "Whenever a player wins a coin flip" — anyone's.
  const anyFlip = /^a player (wins|loses|flips) a coin(?: flip)?$/.exec(t);
  if (anyFlip) return { trigger: { type: 'coin_flipped', anyone: true, ...(anyFlip[1] !== 'flips' ? { won: anyFlip[1] === 'wins' } : {}) }, it: { ref: 'self' }, player: { ref: 'trigger_player' } };
  // CR 701.22 / 701.25: "Whenever you scry", "Whenever you surveil", "Whenever you scry or surveil"
  const scry = /^you (scry|surveil|scry or surveil|forage)$/.exec(t);
  if (scry) return { trigger: { type: 'scry', kinds: scry[1]!.split(' or ') }, it: { ref: 'self' }, player: null };
  // Whispering Snitch: "Whenever you surveil for the first time each turn".
  if (t === 'you surveil for the first time each turn') return { trigger: { type: 'scry', kinds: ['surveil'], firstEachTurn: true }, it: { ref: 'self' }, player: null };
  // "Whenever one or more +1/+1 counters are put on ~": "that many" is how many.
  // Exemplar of Light: "Whenever you put one or more +1/+1 counters on this creature" — counters you put on (CR 122.6).
  // Generous Patron: "Whenever you put one or more counters on a creature you don't control" — of any kind.
  const youPut = /^you put one or more (?:([+-]\d+\/[+-]\d+|\w+) )?counters on (~|(?:a|an|another) (.+?))$/.exec(t);
  // Danny Pink: "Whenever one or more counters are put on this creature for the first time each turn".
  const firstTime = / for the first time each turn$/.test(t) && !youPut;
  const countersOn = /^one or more (?:([+-]\d+\/[+-]\d+|\w+) )?counters are put on (~|(?:a|an|another) (.+?))$/.exec(t.replace(/^(one or more (?:\S+ )?counters are put on ~) for the first time each turn$/, '$1')) ?? youPut;
  if (countersOn) {
    let subject: Ref = { ref: 'self' };
    // All Will Be One: "Whenever you put one or more counters on a permanent or player" — players too (CR 122.1).
    const orPlayer = youPut && countersOn[3] === 'permanent or player';
    if (orPlayer) countersOn[3] = 'permanent';
    if (countersOn[3]) {
      const pf = parseFilter(countersOn[3], b);
      if (!pf || pf.plural) return null;
      if (/^another /.test(countersOn[2]!)) pf.filter.other = true;
      subject = { ref: 'all', filter: pf.filter };
    }
    b.eventAmount = true;
    if (subject.ref !== 'self') {
      b.named['that creature'] = { ref: 'trigger_object' };
      b.named['that permanent'] = { ref: 'trigger_object' };
    }
    return {
      trigger: { type: 'counters_put', ...(countersOn[1] ? { counter: countersOn[1] } : {}), subject, ...(youPut ? { byYou: true } : {}), ...(orPlayer ? { players: true } : {}), ...(firstTime ? { firstEachTurn: true } : {}) },
      it: subject.ref === 'self' ? subject : { ref: 'trigger_object' },
      player: null,
    };
  }
  // Fathom Mage: "Whenever a +1/+1 counter is put on this creature" — once for each counter.
  // Flourishing Defenses: "Whenever a -1/-1 counter is put on a creature".
  // Hollowmurk Siege: "Whenever a counter is put on a creature you control" — of any kind.
  const aCounter = /^an? (?:([+-]\d+\/[+-]\d+|(?!counter\b)\w+) )?counter is put on (~|(?:a|an|another) (.+))$/.exec(t);
  if (aCounter) {
    let subject: Ref = { ref: 'self' };
    if (aCounter[3]) {
      const pf = parseFilter(aCounter[3], b);
      if (!pf || pf.plural) return null;
      if (/^another /.test(aCounter[2]!)) pf.filter.other = true;
      subject = { ref: 'all', filter: pf.filter };
      b.named['that creature'] = { ref: 'trigger_object' };
    }
    return { trigger: { type: 'counters_put', ...(aCounter[1] ? { counter: aCounter[1] } : {}), subject, each: true }, it: subject.ref === 'self' ? subject : { ref: 'trigger_object' }, player: null };
  }
  // Midnight Clock: "When the twelfth hour counter is put on this artifact" — as its count of them reaches twelve.
  const nthCounter = /^the (first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth) ([+-]\d+\/[+-]\d+|\w+) counter is put on ~$/.exec(t);
  if (nthCounter) {
    const ORD = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'];
    return { trigger: { type: 'counters_put', counter: nthCounter[2]!, subject: { ref: 'self' }, reaches: ORD.indexOf(nthCounter[1]!) + 1 }, it: { ref: 'self' }, player: null };
  }
  // CR 701.21a: "Whenever you sacrifice a Clue", "… another permanent", "… a creature"
  // Mayhem Devil: "Whenever a player sacrifices a permanent"
  // Camellia, the Seedmiser: "Whenever you sacrifice one or more Foods" — once for those sacrificed together (CR 603.2c).
  // Kingpin, Wilson Fisk: "Whenever you sacrifice Kingpin or another creature" — any creature, it included (it is one).
  const selfOrAnotherSac = /^you sacrifice ~ or another (creature|artifact|permanent)$/.exec(t);
  if (selfOrAnotherSac && (selfOrAnotherSac[1] === 'permanent' || b.env.typeLine.split('—')[0]!.toLowerCase().split(/\s+/).includes(selfOrAnotherSac[1]!))) {
    return parseTrigger(word, `you sacrifice a${selfOrAnotherSac[1] === 'artifact' ? 'n' : ''} ${selfOrAnotherSac[1]}`, b);
  }
  const sacrificed = /^(you|a player|an opponent|one or more players) sacrifices? (a|an|another|one or more(?: other)?) (.+)$/.exec(t);
  if (sacrificed) {
    const batch = sacrificed[2]!.startsWith('one or more');
    if (sacrificed[1] === 'one or more players' && !batch) return null;
    const pf = parseFilter(sacrificed[3]!, b);
    if (!pf || pf.plural !== batch || (pf.filter.controller && pf.filter.controller !== 'you')) return null;
    if (sacrificed[1] !== 'you' && pf.filter.controller) return null;
    const { controller: _c, ...filter } = pf.filter;
    if (!batch) {
      b.named['that creature'] = { ref: 'trigger_object' };
      b.named['that permanent'] = { ref: 'trigger_object' };
    }
    const who = sacrificed[1] === 'you' ? {} : { who: sacrificed[1] === 'an opponent' ? 'opponent' : 'any' };
    const other = sacrificed[2] === 'another' || sacrificed[2] === 'one or more other';
    return {
      trigger: { type: 'sacrificed', filter, ...who, ...(other ? { other: true } : {}), ...(batch ? { batch: true } : {}) },
      it: batch ? null : { ref: 'trigger_object' },
      player: sacrificed[1] === 'you' || batch ? null : { ref: 'trigger_player' },
    };
  }
  // Selfless Squire: "Whenever damage that would be dealt to you is prevented".
  if (t === 'damage that would be dealt to you is prevented') {
    b.eventAmount = true;
    return { trigger: { type: 'damage_prevented', who: 'you' }, it: { ref: 'self' }, player: { ref: 'you' } };
  }
  // Cat Collector: "Whenever you gain life for the first time during each of your turns" — the first time that turn, on yours.
  const life = /^(you) gain life( for the first time each turn| for the first time during each of your turns)?$/.exec(t);
  if (life) {
    b.eventAmount = true;
    const yours = / during each of your turns$/.test(t);
    return { trigger: { type: 'gain_life', who: 'you', ...(life[2] ? { firstEachTurn: true } : {}), ...(yours ? { while: duringTurn(true) } : {}) }, it: { ref: 'self' }, player: { ref: 'you' } };
  }
  // Kavu Predator, Punishing Fire: "Whenever an opponent gains life" — that player, and how much.
  if (t === 'an opponent gains life' || t === 'a player gains life') {
    b.eventAmount = true;
    return { trigger: { type: 'gain_life', who: t.startsWith('a ') ? 'any' : 'opponent' }, it: { ref: 'self' }, player: { ref: 'trigger_player' } };
  }
  // "Whenever you draw your second card each turn"
  // Alandra: "your fifth card each turn"; Tamiyo, Inquisitive Student: "When you draw your third card in a turn"; King T'Challa:
  // "Whenever a player draws their second card each turn" (that player's own count).
  const nth = /^(you|an opponent|a player) draws? (?:your|their) (first|second|third|fourth|fifth) card (each turn|in a turn|during their turn)$/.exec(t);
  if (nth) {
    const who = nth[1] === 'you' ? 'you' : nth[1] === 'a player' ? 'any' : 'opponent';
    return { trigger: { type: 'draw', who, nth: ['first', 'second', 'third', 'fourth', 'fifth'].indexOf(nth[2]!) + 1, ...(nth[3] === 'during their turn' ? { while: duringTurn(true, 'theirs') } : {}) }, it: { ref: 'self' }, player: who === 'you' ? { ref: 'you' } : { ref: 'trigger_player' } };
  }
  if (t === 'an opponent draws a card') return { trigger: { type: 'draw', who: 'opponent' }, it: { ref: 'self' }, player: { ref: 'trigger_player' } };
  // Spiteful Visions, Kami of the Crescent Moon: "Whenever a player draws a card"
  if (t === 'a player draws a card') return { trigger: { type: 'draw', who: 'any' }, it: { ref: 'self' }, player: { ref: 'trigger_player' } };
  // Orcish Bowmasters: "whenever an opponent draws a card except the first one they draw in each of their draw steps"
  const exceptFirst = /^(you draw|an opponent draws) a card except the first one (?:you|they) draw in each of (?:your|their) draw steps$/.exec(t);
  if (exceptFirst) {
    const opp = exceptFirst[1] !== 'you draw';
    return { trigger: { type: 'draw', who: opp ? 'opponent' : 'you', exceptFirstInDrawStep: true }, it: { ref: 'self' }, player: opp ? { ref: 'trigger_player' } : { ref: 'you' } };
  }
  const draw = /^(you draw|enchanted (?:player|opponent) draws) a card$/.exec(t);
  if (draw) {
    const cursed = draw[1] !== 'you draw';
    return { trigger: { type: 'draw', who: cursed ? 'enchanted' : 'you' }, it: { ref: 'self' }, player: cursed ? { ref: 'enchanted_player' } : { ref: 'you' } };
  }

  // CR 602.2: "Whenever you activate an ability that isn't a mana ability", "Whenever an opponent activates a
  // loyalty ability", "Whenever you activate an ability of an artifact or creature that isn't a mana ability".
  // Mana abilities don't use the stack (CR 605.3b): only triggers that leave them out are supported.
  const activate =
    /^(you|an opponent|a player) activates? (?:an? )?(?:(loyalty|exhaust|boast|outlast|embalm or eternalize|eternalize or embalm) )?ability(?: of (.+?))?( that isn't a mana ability)?$/.exec(t) ??
    /^()an ability of ((?:equipped|enchanted) creature)( that isn't a mana ability)? is activated$/.exec(t);
  if (activate) {
    const passive = activate.length === 4;
    const [who, kind, of, nonMana] = passive ? ['a player', undefined, activate[2], activate[3]] : [activate[1]!, activate[2], activate[3], activate[4]];
    // A planeswalker's abilities are loyalty abilities, never mana abilities (CR 606.3, 605.1a).
    if (!kind && !nonMana && !/^(?:a|an) (?:\w+ )?planeswalker$/.test(of ?? '')) return null;
    const trigger: TriggerNode = { type: 'activate', who: who === 'you' ? 'you' : who === 'an opponent' ? 'opponent' : 'any' };
    if (kind === 'loyalty') trigger.loyalty = true;
    else if (kind) {
      if (/embalm|eternalize/.test(kind)) return null;
      trigger.keyword = kind;
    }
    if (of) {
      const subject = /^(?:enchanted|equipped) (?:creature|planeswalker|permanent|artifact)$/.test(of)
        ? { ref: 'attached' as const }
        : (() => {
            const pf = parseFilter(of.replace(/ on the battlefield$/, '').replace(/^(?:a|an) /, ''), b);
            return pf && !pf.plural ? { ref: 'all' as const, filter: pf.filter } : null;
          })();
      if (!subject) return null;
      trigger.subject = subject;
    }
    b.named['that ability'] = { ref: 'trigger_object' };
    return { trigger, it: { ref: 'trigger_object' }, player: { ref: 'trigger_player' } };
  }
  // "When ~ is put into a graveyard from anywhere" — it triggers once it's there (CR 603.6c-style, from the graveyard).
  if (t === '~ is put into a graveyard from anywhere') {
    b.selfZone = 'graveyard';
    return { trigger: { type: 'put_into_graveyard', subject: { ref: 'self' } }, it: { ref: 'self' }, player: null };
  }
  // Narcomoeba: "When this card is put into your graveyard from your library" — milled, surveilled or discarded from the
  // top; never cast or played, and a card goes only to its owner's graveyard (CR 404.2).
  if (t === '~ is put into your graveyard from your library') {
    b.selfZone = 'graveyard';
    return { trigger: { type: 'put_into_graveyard', subject: { ref: 'self' }, fromZone: 'library' }, it: { ref: 'self' }, player: null };
  }
  // CR 309.4c: a room ability's trigger (the dungeon parser fills in the room).
  if (t === 'you move your venture marker into this room' || t === 'you move your venture marker into ~') return { trigger: { type: 'room' }, it: { ref: 'self' }, player: null };
  // Soulherder: "Whenever a creature is exiled from the battlefield" (CR 603.6c: it leaves for exile).
  const exiledFrom = /^(a|an|another) (.+?) is exiled from the battlefield$/.exec(t);
  if (exiledFrom) {
    const pf = parseFilter(exiledFrom[2]!, b);
    if (!pf || pf.plural || pf.filter.zone) return null;
    if (exiledFrom[1] === 'another') pf.filter.other = true;
    return { trigger: { type: 'leaves', subject: { ref: 'all', filter: pf.filter }, toZones: ['exile'] }, it: { ref: 'trigger_object' }, player: null };
  }
  // Multani's Presence: "Whenever a spell you've cast is countered" (CR 701.6a).
  if (/^a spell you(?:'ve cast| control) is countered$/.test(t)) return { trigger: { type: 'spell_countered' }, it: { ref: 'trigger_object' }, player: null };
  // CR 701.44: "Whenever a creature you control explores" — once for each explore; "that creature" is the explorer.
  // CR 702.140d: "Whenever this creature mutates", in the same words.
  const explores = /^(a creature you control|another creature you control|~) (explores|mutates)$/.exec(t);
  if (explores) {
    if (explores[1] === '~') return { trigger: { type: explores[2] as 'explores', subject: { ref: 'self' } }, it: { ref: 'self' }, player: null };
    const pf = parseFilter(explores[1]!.replace(/^another /, 'a '), b);
    if (!pf || pf.plural) return null;
    if (/^another /.test(explores[1]!)) pf.filter.other = true;
    b.named['that creature'] = { ref: 'trigger_object' };
    return { trigger: { type: explores[2] as 'explores', subject: { ref: 'all', filter: pf.filter } }, it: { ref: 'trigger_object' }, player: null };
  }
  // Azorius Aethermage: "Whenever a permanent is returned to your hand"; Warped Devotion: "… to a player's hand, that player
  // discards a card" — from the battlefield to its owner's hand (CR 400.3).
  const returned = /^(a|an|another) (.+?) is returned to (your|a player's|its owner's) hand(?: from the battlefield)?$/.exec(t);
  if (returned) {
    const pf = parseFilter(returned[2]!, b);
    if (!pf || pf.plural || pf.filter.zone) return null;
    if (returned[1] === 'another') pf.filter.other = true;
    if (returned[3] === 'your') pf.filter.owner = 'you';
    b.named['that player'] = { ref: 'owner_of', of: { ref: 'trigger_object' } };
    return { trigger: { type: 'leaves', subject: { ref: 'all', filter: pf.filter }, toZones: ['hand'] }, it: { ref: 'trigger_object' }, player: { ref: 'owner_of', of: { ref: 'trigger_object' } } };
  }
  // Dour Port-Mage: "Whenever one or more other creatures you control leave the battlefield without dying" (once per
  // batch); "Whenever another creature you control leaves the battlefield without dying".
  const manyLeave = /^(?:one or more (other )?(.+?) leave|(another|a|an) (.+?) leaves) the battlefield( without dying)?$/.exec(t);
  if (manyLeave) {
    const batch = manyLeave[2] !== undefined;
    const pf = parseFilter(batch ? manyLeave[2]! : manyLeave[4]!, b);
    if (!pf || pf.plural !== batch || pf.filter.zone) return null;
    if (manyLeave[1] || manyLeave[3] === 'another') pf.filter.other = true;
    if (!batch && !manyLeave[5]) return null;
    return {
      trigger: { type: 'leaves', subject: { ref: 'all', filter: pf.filter }, ...(batch ? { batch: true } : {}), ...(manyLeave[5] ? { withoutDying: true } : {}) },
      it: batch ? { ref: 'self' } : { ref: 'trigger_object' },
      player: null,
    };
  }
  // "Whenever one or more other creatures die", "Whenever one or more creatures you control die" (once per batch).
  const manyDie = /^one or more (other )?(.+?) die$/.exec(t);
  if (manyDie) {
    const pf = parseFilter(manyDie[2]!, b);
    if (!pf || !pf.plural || pf.filter.zone) return null;
    if (manyDie[1]) pf.filter.other = true;
    if (pf.filter.types?.length === 1 && pf.filter.types[0] === 'Creature') b.batchPower = true;
    return { trigger: { type: 'dies', subject: { ref: 'all', filter: pf.filter }, batch: true }, it: { ref: 'self' }, player: null };
  }
  // CR 706: "Whenever you roll one or more dice", "Whenever you roll a die"
  const die = dieTrigger(t);
  if (die) return die as never;
  if (t === 'you roll one or more dice' || t === 'you roll a die') return { trigger: { type: 'die_rolled', who: 'you', ...(t === 'you roll a die' ? {} : { batch: true as const }) }, it: null, player: { ref: 'trigger_player' } };
  // CR 709.5h–i: "When you unlock this door", "Whenever you fully unlock a Room", "When you fully unlock ~"
  if (t === 'you unlock this door' || t === 'you unlock ~') return { trigger: { type: 'unlock_door' }, it: { ref: 'self' }, player: null };
  if (t === 'you fully unlock a Room') return { trigger: { type: 'fully_unlocked' }, it: { ref: 'trigger_object' }, player: null };
  if (t === 'you fully unlock ~' || t === 'you fully unlock this Room') return { trigger: { type: 'fully_unlocked', self: true }, it: { ref: 'self' }, player: null };
  // CR 701.27e: "When this creature transforms into ~", "Whenever ~ transforms"
  if (t === '~ transforms into ~' || t === '~ transforms') return { trigger: { type: 'transforms' }, it: { ref: 'self' }, player: null };
  // CR 700.13: "Whenever you commit a crime"; CR 700.14: "Whenever you expend 4"
  if (t === 'you commit a crime') return { trigger: { type: 'crime' }, it: { ref: 'self' }, player: null };
  // Patrolling Peacemaker: "Whenever an opponent commits a crime" — that player.
  if (t === 'an opponent commits a crime') return { trigger: { type: 'crime', who: 'opponent' }, it: { ref: 'self' }, player: { ref: 'trigger_player' } };
  const expend = /^you expend (\d+)$/.exec(t);
  if (expend) return { trigger: { type: 'expend', n: Number(expend[1]) }, it: { ref: 'self' }, player: null };
  // CR 309.7: "Whenever you complete a dungeon"
  if (t === 'you complete a dungeon') return { trigger: { type: 'dungeon_completed' }, it: { ref: 'self' }, player: null };
  // CR 701.54d: "Whenever the Ring tempts you"; "Whenever you choose a creature as your Ring-bearer".
  if (t === 'the Ring tempts you') return { trigger: { type: 'ring_tempted' }, it: { ref: 'self' }, player: null };
  if (t === 'you choose a creature as your Ring-bearer') {
    b.named['that creature'] = { ref: 'trigger_object' };
    return { trigger: { type: 'ring_tempted', chose: true }, it: { ref: 'trigger_object' }, player: null };
  }
  // CR 701.43: "Whenever you exert a creature"; CR 701.30: "Whenever you clash", "Whenever you win a clash".
  if (t === 'you exert a creature') {
    return { trigger: { type: 'exerted', subject: { ref: 'all', filter: { types: ['Creature'], controller: 'you' } } }, it: { ref: 'trigger_object' }, player: null };
  }
  if (t === 'you clash' || t === 'you win a clash') return { trigger: { type: 'clashed', ...(t === 'you win a clash' ? { won: true } : {}) }, it: { ref: 'self' }, player: null };
  // "When you cast this spell": it triggers from the stack (storm, CR 702.40a).
  if (t === 'you cast ~') return { trigger: { type: 'cast', who: 'you', self: true }, it: { ref: 'self' }, player: { ref: 'you' } };
  // Skyfire Phoenix: "When you cast your commander, return this card from your graveyard to the battlefield." (CR 903.3)
  if (t === 'you cast your commander') return { trigger: { type: 'cast', who: 'you', filter: { commander: true, owner: 'you' } }, it: { ref: 'trigger_object' }, player: { ref: 'you' } };
  // Custodi Lich: "Whenever you become the monarch"; Garland: "Whenever an opponent becomes the monarch" (CR 725.1).
  if (t === 'you become the monarch') return { trigger: { type: 'became_monarch', who: 'you' }, it: { ref: 'self' }, player: { ref: 'you' } };
  if (t === 'an opponent becomes the monarch') return { trigger: { type: 'became_monarch', who: 'opponent' }, it: { ref: 'self' }, player: { ref: 'trigger_player' } };
  const copied = copyTrigger(t, b);
  if (copied) return copied;
  // Heroic: "Whenever you cast a spell that targets ~" (CR 601.2c: the targets are chosen as it's cast).
  const heroic = /^you cast a spell that targets ~$/.exec(t);
  if (heroic) return { trigger: { type: 'cast', who: 'you', filter: {}, targets: { objects: { isSource: true } } }, it: { ref: 'self' }, player: { ref: 'you' } };
  // "Whenever you cast your second spell each turn", "… your first spell during each opponent's turn"
  const nthSpell = /^(you|an opponent|a player) casts? (?:your|their) (first|second|third) spell (each turn|during each opponent's turn|during each of your opponents' turns|during their turn)$/.exec(t);
  if (nthSpell) {
    const who = nthSpell[1] === 'you' ? 'you' : nthSpell[1] === 'an opponent' ? 'opponent' : 'any';
    const nth = ['first', 'second', 'third'].indexOf(nthSpell[2]!) + 1;
    // "during their turn": the caster's own; "during each opponent's turn": not the caster's.
    const when = nthSpell[3] === 'each turn' ? {} : { while: nthSpell[3] === 'during their turn' ? duringTurn(true, 'theirs') : duringTurn(false, who === 'you' ? 'yours' : 'theirs') };
    return {
      trigger: { type: 'cast', who, filter: {}, nth, ...when },
      it: { ref: 'trigger_object' },
      // "during each opponent's turn, look at the top card of that player's library": whose turn it is.
      player: who === 'you' && 'while' in when ? { ref: 'turn_player' } : { ref: 'trigger_player' },
    };
  }
  // Arcbound Tracker: "Whenever you cast a spell other than your first spell each turn" — the second and later.
  if (t === 'you cast a spell other than your first spell each turn') {
    b.named['that spell'] ??= { ref: 'trigger_object' };
    return { trigger: { type: 'cast', who: 'you', filter: {}, nthAtLeast: 2 }, it: { ref: 'trigger_object' }, player: { ref: 'trigger_player' } };
  }
  // Esper Sentinel: "Whenever an opponent casts their first noncreature spell each turn"
  // Nev, the Practical Dean: "Whenever you cast your first spell with {X} in its mana cost each turn".
  const nthKind = /^(you|an opponent|a player) casts? (?:your|their) (first|second|third) (.+? spell|spell with .+?) each turn$/.exec(t);
  if (nthKind) {
    const pf = parseFilter(nthKind[3]!, b);
    if (!pf || pf.plural) return null;
    const { zone: _z, ...filter } = pf.filter;
    const who = nthKind[1] === 'you' ? 'you' : nthKind[1] === 'an opponent' ? 'opponent' : 'any';
    return {
      trigger: { type: 'cast', who, filter, nth: ['first', 'second', 'third'].indexOf(nthKind[2]!) + 1, nthOfKind: true },
      it: { ref: 'trigger_object' },
      player: { ref: 'trigger_player' },
    };
  }
  // Edgar Markov (eminence): "Whenever you cast another Vampire spell" — not this card, cast from the command zone.
  const cast = /^(you|an opponent|a player|enchanted player|the chosen player) (casts?|cast or copy|casts or copies) (a|an|another) (.+)$/.exec(t);
  if (cast) {
    let what = cast[4]!;
    const extra: Record<string, unknown> = {};
    // Where it was cast from, and when.
    // Ghostly Pilferer: "Whenever an opponent casts a spell from anywhere other than their hand"
    const from = / from (anywhere other than (?:your|their) hand|your hand|their hand|exile|your graveyard|their graveyard|a graveyard|your library)$/.exec(what);
    if (from) {
      what = what.slice(0, from.index);
      if (/^anywhere other than/.test(from[1]!)) extra.notFrom = 'hand';
      else extra.from = /hand$/.test(from[1]!) ? 'hand' : from[1] === 'exile' ? 'exile' : from[1] === 'your library' ? 'library' : 'graveyard';
    }
    // "Whenever you cast a kicked spell"
    if (/^kicked /.test(what)) {
      what = what.slice('kicked '.length);
      extra.kicked = true;
    }
    // "… an instant or sorcery spell that targets a creature" — as it's cast.
    // Reparations: "a spell that targets you or a creature you control".
    const targets = / that targets (you or )?(?:a|an) (.+)$/.exec(what) ?? / that targets (you)()$/.exec(what);
    if (targets) {
      const pf = targets[2] ? parseFilter(targets[2], b) : null;
      if (targets[2] && (!pf || pf.plural)) return null;
      extra.targets = { ...(pf ? { objects: pf.filter } : {}), ...(targets[1] ? { you: true } : {}) } satisfies TargetsFilter;
      what = what.slice(0, targets.index);
    }
    if (/or cop/.test(cast[2]!)) extra.orCopy = true;
    // Questing Druid: "a spell that's white, blue, black, or red".
    what = what.replace(/^spell that's ((?:white|blue|black|red|green)(?:,? (?:or )?(?:white|blue|black|red|green))*)$/, '$1 spell');
    const spell = what === 'spell' ? { filter: {}, plural: false } : parseFilter(what, b);
    if (!spell || spell.plural || (what !== 'spell' && spell.filter.zone !== 'stack')) return null;
    delete spell.filter.zone;
    const who = cast[1] === 'you' ? 'you' : cast[1] === 'an opponent' ? 'opponent' : cast[1] === 'enchanted player' ? 'enchanted' : cast[1] === 'the chosen player' ? 'chosen' : 'any';
    // "that player" is whoever cast the spell; Scytheclaw Raptor's "deals 4 damage to them" too (one spell is never "them").
    if (who !== 'you') b.named['them'] = { ref: 'trigger_player' };
    // Manaform Hellkite: "the amount of mana spent to cast that spell".
    b.named['that spell'] ??= { ref: 'trigger_object' };
    if (cast[3] === 'another') spell.filter.other = true;
    // Burning Vengeance: "your graveyard" holds your own cards; one cast from another player's isn't meant.
    if (from && who === 'you' && /^your /.test(from[1]!)) spell.filter.owner = 'you';
    return { trigger: { type: 'cast', who, filter: spell.filter, ...extra }, it: { ref: 'trigger_object' }, player: { ref: 'trigger_player' } };
  }
  return null;
}

function eventType(verb: string): string {
  if (verb.startsWith('enters')) return 'enters';
  if (verb === 'dies' || /^is put into (?:a|your|an opponent's) graveyard from the battlefield$/.test(verb)) return 'dies';
  if (verb === 'leaves the battlefield') return 'leaves';
  if (verb === 'attacks' || verb === 'attacks alone') return 'attacks';
  if (verb === 'blocks') return 'blocks';
  return 'deals_combat_damage';
}

export const triggeredRule: GrammarRule = {
  id: 'triggered',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    const m = /^(When|Whenever|At) (.+)$/s.exec(
      // "Whenever you activate an ability, if it isn't a mana ability, …": mana abilities never trigger these (CR 605.3b).
      line
        .replace(/^(Whenever .+? activates? an ability(?: of .+?)?), if it isn't a mana ability, /, (_m, head: string) => `${head} that isn't a mana ability, `)
        .replace(/^Whenever an ability of ((?:equipped|enchanted) creature) is activated, if it isn't a mana ability, /, "Whenever an ability of $1 that isn't a mana ability is activated, ")
        // Liability: "Whenever a nontoken permanent is put into a player's graveyard from the battlefield, that player loses 1
        // life." — its owner's graveyard (CR 400.3), so its owner.
        .replace(/^(Whenever an? .+?) is put into a player's graveyard from the battlefield, that player /, '$1 is put into a graveyard from the battlefield, its owner '),
    );
    if (!env || !m) return null;
    const body = m[2]!;
    // The last reading of a line (parser.ts): the trigger alone, where it can only end in one place — see below.
    const triggers: TriggeredAbility[] = [];
    // Try each ", " as the boundary between the trigger condition and the effect.
    for (const comma of body.matchAll(/, /g)) {
      const r = attempt(new Binder(env), (b) => {
        const trig = parseTrigger(m[1]!, body.slice(0, comma.index), b);
        if (!trig) return null;
        // (As for one that reads: not from the hand or the command zone; from the graveyard if the trigger says so. And
        // not where what follows goes on with the trigger — "Whenever ~ attacks, blocks, or …" — which then is more than
        // was read.)
        const goesOn = /^(?:or|and) |^(?:attacks|blocks|dies|enters|leaves|becomes|is|deals|taps|untaps|transforms|explores|mutates|crews|saddles|fights|connives|casts|plays|draws|discards|gains|loses|sacrifices|activates|cycles|exiles|creates|puts|returns)\b/.test(body.slice(comma.index! + 2));
        if (byHandOn() && !goesOn && b.selfZone !== 'hand' && b.selfZone !== 'command') triggers.push({ kind: 'triggered', text: original, trigger: trig.trigger, effects: [], manual: true, ...(b.selfZone ? { zone: b.selfZone } : {}) });
        b.it = trig.it;
        b.player = trig.player;
        // CR 107.3m: "When Orcus enters, … total mana value X or less": the X it was cast for.
        if (trig.trigger.type === 'enters' && (trig.trigger.subject as Ref | undefined)?.ref === 'self' && /\{X\}/.test(env.manaCost ?? '')) b.xAllowed = true;
        // God-Eternal Bontu: "When ~ dies or is put into exile from the battlefield, you may put her into her owner's library"
        // — the card where it went (CR 603.10a), as "it" would be.
        const leavesSelf = (t: TriggerNode): boolean =>
          t.type === 'either' ? (t.of as TriggerNode[]).some(leavesSelf) : ['dies', 'leaves'].includes(t.type) && (t.subject as Ref | undefined)?.ref === 'self';
        if (trig.it?.ref === 'trigger_object' && leavesSelf(trig.trigger)) b.named['him'] = b.named['her'] = trig.it;
        // Razorkin Needlehead: "Whenever an opponent draws a card, this creature deals 1 damage to them." — that player (a
        // trigger about a player's own action, with nothing else "them" could be).
        if (trig.player?.ref === 'trigger_player' && ['draw', 'gain_life', 'lose_life'].includes(trig.trigger.type) && (trig.trigger as { who?: string }).who !== 'you') b.named['them'] ??= trig.player;
        // Dragon Tempest: "Whenever a Dragon you control enters, it deals X damage to any target" — that Dragon deals it.
        // Saskia: "Whenever a creature you control deals combat damage to a player, it deals that much damage to …"
        if (['enters', 'attacks', 'blocks', 'deals_combat_damage', 'becomes_blocked'].includes(trig.trigger.type) && (trig.trigger.subject as Ref | undefined)?.ref === 'all') b.itOnField = true;
        // Inalla: "Whenever another nontoken Wizard you control enters, … create a token that's a copy of that Wizard." — the
        // permanent the trigger is about, by its creature type.
        const subjectTypes = ((trig.trigger.subject as { filter?: ObjectFilter } | undefined)?.filter?.subtypes ?? []);
        if (trig.it?.ref === 'trigger_object' && subjectTypes.length === 1) b.named[`that ${subjectTypes[0]!.toLowerCase()}`] ??= trig.it;
        // CR 113.6m: "When ~ dies, return ~ from your graveyard…" — the trigger put it there; it's the card that died.
        const selfLeaves = (trig.trigger.type === 'dies' || trig.trigger.type === 'leaves') && (trig.trigger.subject as Ref).ref === 'self';
        if (selfLeaves) {
          b.named['~ from your graveyard'] = { ref: 'trigger_object' };
          b.itIsSource = true;
        }
        // Inferno Titan: "Whenever this creature enters or attacks, it deals 3 damage …" — either way "it" is the source.
        const ofs = trig.trigger.type === 'either' ? (trig.trigger.of as { subject?: Ref }[]) : [];
        if (ofs.length && ofs.every((o) => o.subject?.ref === 'self')) b.itIsSource = true;
        let effectText = body.slice(comma.index! + 2);
        // CR 603.4: "When …, if [condition], [effect]."
        let condition: ConditionNode | null = null;
        let eminence = false;
        // CR 712.4a: Gisela, the Broken Blade: "if you both own and control ~ and a creature named Bruna, the Fading Light,
        // exile them, …" — the counterpart's name has a comma.
        const meldIf = /^if ((?:[^,]+ and )?you both own and control ~ and an? (?:creature|land|artifact) named .+?), ((?:exile them|you may pay [^.]+\. If you do, exile them), then meld them into [^.]+\.)$/s.exec(effectText);
        const iff = meldIf ?? /^if ([^,]+), (.+)$/s.exec(effectText);
        // Boromir: "Whenever an opponent casts a spell, if no mana was spent to cast it, counter that spell." — the mana
        // spent can't change, so it's checked with the cast (CR 603.4).
        if (iff && (iff[1] === 'no mana was spent to cast it' || iff[1] === 'no mana was spent to cast that spell') && trig.trigger.type === 'cast') {
          trig.trigger = { ...trig.trigger, noManaSpent: true };
          effectText = iff[2]!;
        } else if (iff && iff[1] === 'no colored mana was spent to cast it' && trig.trigger.type === 'cast') {
          // Void Mirror — "no mana was spent" is one way for none of it to have been colored.
          trig.trigger = { ...trig.trigger, noManaSpent: 'colored' };
          effectText = iff[2]!;
        } else if (iff && iff[1] === "it wasn't put onto the battlefield with this ability" && trig.trigger.type === 'enters' && !trig.trigger.batch) {
          // Kodama of the East Tree: what this permanent's ability put there can't trigger it again.
          trig.trigger = { ...trig.trigger, notBySource: true };
          effectText = iff[2]!;
        } else if (iff && iff[1] === "you haven't added mana with this ability this turn" && /^you may add /.test(iff[2]!)) {
          // Carpet of Flowers: "if you haven't added mana with this ability this turn, you may add X mana …" — that's "you may
          // add …. Do this only once each turn." (CR 603.2h): it triggers again only if you didn't take the mana.
          effectText = `${iff[2]!.replace(/\.$/, '')}. Do this only once each turn.`;
        } else if (iff && iff[1] === "you're the defending player" && trig.trigger.type === 'attacks' && !trig.trigger.defender) {
          // Kazuul: "Whenever a creature an opponent controls attacks, if you're the defending player" — it attacks you or a
          // planeswalker you control (CR 506.2); that can't change before it resolves.
          trig.trigger = { ...trig.trigger, defender: 'you' };
          effectText = iff[2]!;
        } else if (iff && /^(?:~|this card|this creature) is in your graveyard$/.test(iff[1]!)) {
          // Master of Death: "At the beginning of your upkeep, if this card is in your graveyard, you may pay 1 life. If you do,
          // return it to your hand." — it triggers from the graveyard (CR 603.4: and only while it's still there), whatever
          // it triggers on: Bridge from Below, "Whenever a nontoken creature is put into your graveyard from the battlefield, …".
          condition = { type: 'is', of: { ref: 'self' }, filter: { zone: 'graveyard' } } as ConditionNode;
          b.selfZone = 'graveyard';
          b.it = { ref: 'self' };
          effectText = iff[2]!;
        } else if (iff && /^~ is in the command zone(?: or on the battlefield)?$/.test(iff[1]!)) {
          // Eminence (Edgar Markov): it triggers from the command zone as well as the battlefield, and does nothing once it's
          // elsewhere (CR 603.4). Oloro, Ageless Ascetic: "if Oloro is in the command zone" — only from there.
          const at = (zone: 'command' | 'battlefield'): ConditionNode => ({ type: 'is', of: { ref: 'self' }, filter: { zone } }) as ConditionNode;
          condition = / or on the battlefield$/.test(iff[1]!) ? ({ type: 'or', any: [at('command'), at('battlefield')] } as ConditionNode) : at('command');
          eminence = true;
          effectText = iff[2]!;
        } else if (iff) {
          // Otherworldly Escort: "When this creature dies, if it's not a Spirit, …" — as it last existed (CR 603.10a).
          condition = parseCondition(trig.trigger.type === 'dies' ? iff[1]!.replace(/^it(?:'s not| isn't) an? (?=[A-Z])/, "it wasn't a ") : iff[1]!, b);
          // "Whenever another creature enters, if ~ has a counter on it, … onto that creature": the event's object
          // stays "that creature" after a condition about ~.
          if (trig.it?.ref === 'trigger_object') b.it = trig.it;
          // Deep-Sea Kraken: "if this card is suspended, remove a time counter from it".
          if (condition?.type === 'is' && (condition.filter as ObjectFilter).suspended) b.it = { ref: 'self' };
          // Adaptive Training Post: "Whenever you cast an instant or sorcery spell, if this artifact has fewer than three charge
          // counters on it, put a charge counter on it." — a spell can't have counters, so "it" is this permanent.
          if (trig.trigger.type === 'cast' && /^~ has .+ counters? on it$/.test(iff[1]!)) b.it = { ref: 'self' };
          if (!condition) return null;
          // Lurking Skirge: "When a creature is put into an opponent's graveyard …, if this permanent is an enchantment, it
          // becomes a 3/2 Phyrexian Imp creature" — "it" is this permanent.
          if (condition.type === 'is' && JSON.stringify((condition as unknown as { of: Ref }).of) === '{"ref":"self"}' && /^it becomes /.test(iff[2]!)) b.it = { ref: 'self' };
          // Howl of the Hunt: "When this Aura enters, if enchanted creature is a Wolf or Werewolf, untap that creature." —
          // "that creature" is the one the condition is about.
          // Narcolepsy: "At the beginning of each upkeep, if enchanted creature is untapped, tap it." — so is "it".
          if (/^(?:enchanted|equipped) creature is /.test(iff[1]!) && condition.type === 'is') b.it = b.named['that creature'] = (condition as unknown as { of: Ref }).of;
          // Valakut Exploration: "if there are cards exiled with this enchantment, put them into …".
          if (/^there (?:are|is) (?:one or more )?cards? exiled with ~$/.test(iff[1]!)) b.named['them'] ??= { ref: 'exiled_with' };
          effectText = iff[2]!;
        }
        if (/^unless /i.test(effectText)) return null;
        let oncePerTurn = false;
        // Nadu, Winged Wisdom.
        const twice = / This ability triggers only twice each turn\.$/.test(effectText);
        if (twice) effectText = effectText.replace(/ This ability triggers only twice each turn\.$/, '');
        if (/ This ability triggers only once each turn\.$/.test(effectText)) {
          effectText = effectText.replace(/ This ability triggers only once each turn\.$/, '');
          oncePerTurn = true;
        }
        // CR 603.2h: "you may draw that many cards. Do this only once each turn." — it triggers only if you haven't taken
        // that action this turn (here, after an optional action).
        let doOnce = false;
        if (/\byou may .+\. Do this only once each turn\.$/is.test(effectText)) {
          effectText = effectText.replace(/ Do this only once each turn\.$/, '');
          doOnce = true;
        }
        effectText = effectText.replace(/^\w/, (c) => c.toUpperCase());
        // Genesis Hydra: "When you cast this spell, reveal the top X cards …" — the X it was cast with (CR 107.3b).
        if (trig.trigger.type === 'cast' && (trig.trigger as { self?: boolean }).self && /\{X\}/.test(env.manaCost ?? '')) b.xAllowed = true;
        // Thieving Skydiver: "gain control of target artifact with mana value X or less" — the X it was cast, or kicked, with (CR 107.3m).
        if (trig.trigger.type === 'enters' && (trig.trigger as { subject?: Ref }).subject?.ref === 'self' && (/\{X\}/.test(env.manaCost ?? '') || /\bkicked\b/.test(body))) b.xAllowed = true;
        // Bane of the Living, Warbreak Trumpeter (CR 702.37f).
        if (env.faceUpX && trig.trigger.type === 'turned_face_up' && (trig.trigger as { subject?: Ref }).subject?.ref === 'self') b.xAllowed = true;
        // Webstrike Elite: the X paid for cycling it.
        if (trig.trigger.type === 'activate' && (trig.trigger as { self?: boolean }).self && (trig.trigger as { keyword?: string }).keyword === 'cycling') b.xAllowed = true;
        // Karmic Justice: "target permanent that opponent controls" — "that player".
        const host = (trig.trigger as { subject?: { filter?: ObjectFilter } }).subject?.filter?.damagedBy === 'attached' && / by enchanted creature this turn /.test(body);
        // Vampiric Embrace: "that creature" is the enchanted one, the other being dead.
        if (host) effectText = effectText.replace(/ counter on that creature\b/, ' counter on enchanted creature');
        const theirs = b.player?.ref === 'trigger_player' && b.named['that opponent']?.ref === 'trigger_player';
        const program = parseProgram(theirs ? effectText.replace(/\bthat opponent controls\b/g, 'that player controls') : effectText, b);
        // A triggered ability doesn't work from the hand ("put ~ from your hand onto the battlefield" is unread).
        if (b.selfZone === 'hand' || b.selfZone === 'command') return null;
        if (program && doOnce) {
          const offers = (program.effects ?? []).filter((e) => ['may', 'cast_among_free', 'may_pay', 'may_do'].includes(e.type));
          if (offers.length !== 1 || (offers[0]!.type !== 'cast_among_free' && program.effects?.length !== 1)) return null;
          offers[0]!.doOnce = true;
        }
        if (eminence && b.selfZone) return null;
        return program ? { trig, program, oncePerTurn, twice, doOnce, condition, zone: eminence ? ('command' as const) : (b.selfZone as 'graveyard' | 'exile' | null) } : null;
      });
      if (r) {
        // CR 701.37c: Death Kiss: "When ~ becomes monstrous, goad up to X target creatures …" — X is known as it triggers.
        if (r.trig.trigger.type === 'becomes_monstrous') for (const t of r.program.targets ?? []) if (t.countX) (delete t.countX, (t.countAmount = { kind: 'event' }));
        // The Rollercrusher Ride, Lost in the Maze: the X it was cast with (CR 107.3m).
        if (r.trig.trigger.type === 'enters' && (r.trig.trigger as { subject?: Ref }).subject?.ref === 'self' && /\{X\}/.test(env.manaCost ?? ''))
          for (const t of [...(r.program.targets ?? []), ...(r.program.modes?.options ?? []).flatMap((o) => o.targets ?? [])]) if (t.countX) (delete t.countX, (t.countAmount = { kind: 'x' }));
        // Rampaging War Mammoth: the X its cycling cost was paid with (CR 107.3k).
        if (r.trig.trigger.type === 'activate' && (r.trig.trigger as { self?: true; keyword?: string }).self && (r.trig.trigger as { keyword?: string }).keyword === 'cycling')
          for (const t of r.program.targets ?? []) if (t.countX) (delete t.countX, (t.countAmount = { kind: 'x' }));
        // A triggered ability has no X announced for "X target …" (CR 601.2b).
        if (hasCountX(r.program)) return null;
        if (unfindable(r.program)) return null;
        const node: TriggeredAbility = { kind: 'triggered', text: original, trigger: r.trig.trigger, ...r.program };
        if (r.oncePerTurn) node.oncePerTurn = true;
        if (r.twice) node.maxPerTurn = 2;
        if (r.doOnce) node.doOnce = true;
        // (Screams from Within, the Genjus: what it is attached to goes first, and the Aura is in the graveyard only as the ability resolves.)
        if (r.zone && !(r.zone === 'graveyard' && (node.trigger as { subject?: Ref }).subject?.ref === 'attached')) node.zone = r.zone;
        if (node.trigger.type === 'cast' && node.trigger.self) {
          if (node.zone) return null;
          node.zone = 'stack';
        }
        if (r.condition) node.condition = r.condition;
        // CR 701.37c: in "When ~ becomes monstrous", X is the N it became monstrous with.
        if (node.trigger.type === 'becomes_monstrous' && node.effects) node.effects = bindX(node.effects, { kind: 'event' });
        // CR 107.3m: otherwise X is the X this permanent entered with, which only its own "enters" trigger sees.
        const ownEnters = node.trigger.type === 'enters' && (node.trigger as { subject?: { ref?: string } }).subject?.ref === 'self';
        // CR 107.3i: "When you cast this spell" sees the spell's own X (Hydroid Krasis).
        const ownCast = node.trigger.type === 'cast' && Boolean((node.trigger as { self?: boolean }).self);
        // Shark Typhoon: "When you cycle this card, create an X/X …" — the X paid for cycling it.
        const ownCycle = node.trigger.type === 'activate' && Boolean((node.trigger as { self?: boolean }).self) && (node.trigger as { keyword?: string }).keyword === 'cycling';
        // Zaxara: "Whenever you cast a spell with {X} in its mana cost, … put X +1/+1 counters on it" — that spell's X.
        const xSpellCast = node.trigger.type === 'cast' && Boolean((node.trigger as { filter?: ObjectFilter }).filter?.xInCost);
        // CR 702.37f: "When ~ is turned face up" — the X of its morph cost.
        const ownTurned = node.trigger.type === 'turned_face_up' && (node.trigger as { subject?: Ref }).subject?.ref === 'self' && env.faceUpX;
        if (!ownEnters && !ownCast && !ownCycle && !xSpellCast && !ownTurned && hasFreeX([node.effects, node.modes, node.condition])) return null;
        return node;
      }
    }
    // A trigger that reads with an effect nothing reads: the engine puts the ability on the stack when it triggers, and
    // its controller resolves it by hand (`manual`; the line stays among the unread ones). Only where the trigger can
    // end in one place: "Whenever you cast an instant, sorcery, or Wizard spell, …" could end after "instant".
    const [only] = triggers;
    // (One whose unread text has the card itself in or from another zone may work from there — "…, if this card is in your
    // graveyard, …", "…, return this card from your graveyard …": where it works is in what's unread, so it isn't read.)
    const elsewhere = /~ (?:is )?(?:from|in) (?:your|a|its owner's|their) (?:graveyard|hand|library)\b|\bcommand zone\b/i;
    if (only && triggers.length === 1 && !elsewhere.test(body)) {
      if (/ This ability triggers only once each turn\.$/.test(body)) only.oncePerTurn = true;
      if (only.trigger.type === 'cast' && only.trigger.self && !only.zone) only.zone = 'stack';
      return only;
    }
    return null;
  },
};

// ---------------------------------------------------------------------------
// Static abilities
// ---------------------------------------------------------------------------

const STATIC_FLAGS: Record<string, RuleFlag[]> = {
  "can't block": ['cant_block'],
  // Doran, the Siege Tower (CR 510.1a)
  'assigns combat damage equal to its toughness rather than its power': ['damage_by_toughness'],
  "can't attack": ['cant_attack'],
  // CR 122.1: Melira, Sylvok Outcast; Blightbeetle; Melira's Keepers.
  "can't have counters put on it": ['no_counters'],
  "can't have counters put on them": ['no_counters'],
  "can't have -1/-1 counters put on it": ['no_minus_counters'],
  "can't have -1/-1 counters put on them": ['no_minus_counters'],
  "can't have +1/+1 counters put on it": ['no_plus_counters'],
  "can't have +1/+1 counters put on them": ['no_plus_counters'],
  // CR 506.5
  "can't attack alone": ['cant_attack_alone'],
  // Port Razer: "This creature can't attack a player it has already attacked this turn."
  "can't attack a player it has already attacked this turn": ['cant_attack_same_player'],
  "can't block alone": ['cant_block_alone'],
  "can't attack or block alone": ['cant_attack_alone', 'cant_block_alone'],
  "can't attack or block": ['cant_attack', 'cant_block'],
  // Bound by Moonsilver
  "can't attack, block, or transform": ['cant_attack', 'cant_block', 'cant_transform'],
  "can't transform": ['cant_transform'],
  "can't be turned face up": ['cant_turn_face_up'],
  // CR 602.5: Arrest
  "can't attack or block, and its activated abilities can't be activated": ['cant_attack', 'cant_block', 'cant_activate'],
  "can't block, and its activated abilities can't be activated": ['cant_block', 'cant_activate'],
  "can't be blocked": ['cant_be_blocked'],
  // The Aetherspark (a planeswalker: CR 506.2).
  "can't be attacked": ['cant_be_attacked'],
  'attacks each combat if able': ['attacks_each_combat'],
  'attack each combat if able': ['attacks_each_combat'],
  // CR 509.1c
  'blocks each combat if able': ['blocks_each_combat'],
  'block each combat if able': ['blocks_each_combat'],
  'attacks or blocks each combat if able': ['attacks_each_combat', 'blocks_each_combat'],
  'attack or block each combat if able': ['attacks_each_combat', 'blocks_each_combat'],
  "can't be countered": ['cant_be_countered'],
  // Airtight Alibi: "Enchanted creature … can't become suspected." (CR 701.60)
  "can't become suspected": ['cant_be_suspected'],
  "doesn't untap during your untap step": ['doesnt_untap'],
  "doesn't untap during its controller's untap step": ['doesnt_untap'],
  // Back to Basics, Meekstone: "Nonbasic lands don't untap during their controllers' untap steps."
  "don't untap during their controllers' untap steps": ['doesnt_untap'],
  "don't untap during your untap step": ['doesnt_untap'],
  "can attack as though it didn't have defender": ['can_attack_with_defender'],
  "can attack as though they didn't have defender": ['can_attack_with_defender'],
  // CR 602.5 (after the rewrite in parseContinuous): "its activated abilities can't be activated [unless they're mana abilities]"
  "can't have its abilities activated": ['cant_activate'],
  "can't have their abilities activated": ['cant_activate'],
  "can't have its non-mana abilities activated": ['cant_activate_nonmana'],
  "can't have their non-mana abilities activated": ['cant_activate_nonmana'],
};

/** "Creatures you control get +1/+1.", "Equipped creature has flying.", "~ can't block." (CR 611.3) */
export const continuousRule: GrammarRule = {
  id: 'continuous',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    // CR 704.5j: 'The "legend rule" doesn't apply to permanents you control.' (Mirror Box, Sakashima), "… to Slivers you
    // control", 'The "legend rule" doesn't apply.' (Mirror Gallery).
    // (The quoted words are set aside as QUOTED_n.)
    const legend = env ? /^The QUOTED_(\d+) doesn't apply(?: to (.+?) you control)?\.$/.exec(line) : null;
    if (legend && (ctx as { quotes?: string[] }).quotes?.[Number(legend[1])] === 'legend rule') {
      legend.splice(1, 1);
      const pf = legend[1] && legend[1] !== 'permanents' ? parseFilter(legend[1], new Binder(env!)) : null;
      if (legend[1] && legend[1] !== 'permanents' && (!pf || !pf.plural || pf.filter.zone)) return null;
      const effect: PlayerRuleNode = { type: 'player_rule', who: legend[1] ? 'you' : 'each', rule: 'no_legend_rule', ...(pf ? { filter: pf.filter } : {}) };
      return { kind: 'static', text: original, effect } as AbilityNode;
    }
    if (!env || !line.endsWith('.') || /["“”]/.test(line)) return null;
    const b = new Binder(env);
    // Banefire: "If X is 5 or more, this spell can't be countered and the damage can't be prevented."; Demonfire (hellbent).
    const banefire = /^If (.+?), (?:this spell|~) can't be countered and the damage can't be prevented\.$/.exec(line);
    if (banefire && /\b(?:Instant|Sorcery)\b/.test(env.typeLine)) {
      const condition = attempt(b, (b) => parseCondition(banefire[1]!, b));
      return condition ? ({ kind: 'static', text: original, effect: { type: 'continuous', affected: { ref: 'self' }, rules: ['cant_be_countered', 'damage_unpreventable'], condition } } as StaticAbility) : null;
    }
    // Conditions in front: "During your turn, …", "As long as [condition], …" (CR 611.3a: checked continuously).
    const conds: ConditionNode[] = [];
    let rest = line.slice(0, -1);
    // "Creatures with power less than ~'s power can't block it." — the same as "~ can't be blocked by …".
    const cantBlockIt = /^(Creatures .+?) can't block (?:it|~)$/.exec(rest);
    if (cantBlockIt) rest = `~ can't be blocked by ${cantBlockIt[1]!.replace(/^C/, 'c')}`;
    // Champion of Lambholt: "Creatures with power less than this creature's power can't block creatures you control."
    const cantBlockYours = /^(Creatures .+?) can't block creatures you control$/.exec(rest);
    if (cantBlockYours) rest = `Creatures you control can't be blocked by ${cantBlockYours[1]!.replace(/^C/, 'c').replace(/\bthis creature's\b/, "~'s")}`;
    // Gornog, the Red Reaper: "Cowards can't block Warriors." — the same as "Warriors can't be blocked by Cowards."
    const typeBlocks = /^([A-Z][a-z]+) can't block ([A-Z][a-z]+)$/.exec(rest);
    if (typeBlocks && subtypeOf(typeBlocks[1]!) && subtypeOf(typeBlocks[2]!) && subtypeOf(typeBlocks[1]!) !== typeBlocks[1] && subtypeOf(typeBlocks[2]!) !== typeBlocks[2]) rest = `${typeBlocks[2]} can't be blocked by ${typeBlocks[1]}`;
    // Void Winnower: "Your opponents can't block with creatures with even mana values."
    const blockWith = /^Your opponents can't block with (creatures .+)$/.exec(rest);
    if (blockWith) rest = `${blockWith[1]!.replace(/^creatures/, 'Creatures your opponents control')} can't block`;
    rest = rest.replace(/^(~ doesn't untap during (?:your|its controller's) untap step) if (.+)$/, '$1 as long as $2');
    // Razorkin Needlehead: "This creature has first strike during your turn." — the same as "During your turn, …".
    // (Cast prohibitions keep their own "during your turn" reading.)
    if (!/can't (?:cast|activate)/.test(rest)) rest = rest.replace(/^(.+?) during (your turn|turns other than yours)$/, 'During $2, $1');
    // Topiary Stomper: "This creature can't attack or block unless you control seven or more lands." (CR 611.3a)
    // ("… unless defending player controls an Island" is checked per attack, elsewhere.)
    const unless = /^(~ can't (?:attack|block|attack or block)) unless (?!defending player)(.+)$/.exec(rest);
    const unlessCond = unless ? attempt(b, (b) => parseCondition(unless[2]!, b)) : null;
    if (unless && unlessCond) {
      conds.push({ type: 'not', cond: unlessCond });
      rest = unless[1]!;
    }
    // Branded Brawlers: "This creature can't block if you control an untapped land." — continuously (CR 611.3a).
    // ("… can't attack if defending player controls …" is checked per attack, elsewhere.)
    const ifCant = !unless ? /^(~ can't (?:attack|block|attack or block)) if (?!defending player)(.+)$/.exec(rest) : null;
    const ifCond = ifCant ? attempt(b, (b) => parseCondition(ifCant[2]!, b)) : null;
    if (ifCant && ifCond) {
      conds.push(ifCond);
      rest = ifCant[1]!;
    }
    // CR 702.95: soulbond — "As long as ~ is paired with another creature, each of those creatures has …" ("both
    // creatures have …"): the creature and its partner, while they're paired.
    const paired = /^As long as (?:~|this creature) is paired with another creature, (?:each of those creatures|both creatures) (.+)$/.exec(rest);
    if (paired) rest = `~ ${paired[1]!.replace(/^have /, 'has ').replace(/^get /, 'gets ')}`;
    // Wonder: "As long as this card is in your graveyard and you control an Island, creatures you control have flying."
    const inYard = /^As long as (?:this card|~) is in your graveyard(?: and (.+?))?, (.+)$/.exec(rest);
    let fromGraveyard = false;
    if (inYard) {
      if (inYard[1]) {
        const cond = attempt(b, (b) => parseCondition(inYard[1]!, b));
        if (!cond) return null;
        conds.push(cond);
      }
      rest = inYard[2]!;
      fromGraveyard = true;
    }
    // Fugitive Droid: "This creature can't be blocked if an artifact entered the battlefield under your control this turn." —
    // a static ability's "if" is "as long as".
    rest = rest.replace(/^(~|Equipped creature|Enchanted creature) (can't be blocked|has [a-z ]+?) if (.+)$/, '$1 $2 as long as $3');
    for (;;) {
      const during = /^During (your turn|turns other than yours), (.+)$/i.exec(rest);
      if (during) {
        conds.push({ type: 'your_turn', value: during[1]!.toLowerCase() === 'your turn' });
        rest = during[2]!;
        continue;
      }
      // Final-Word Phantom: "During each opponent's end step, you may cast spells as though they had flash."
      const duringStep = /^During (your|each opponent's) (upkeep|end step), (.+)$/i.exec(rest);
      if (duringStep) {
        conds.push({ type: 'your_turn', value: duringStep[1]!.toLowerCase() === 'your' }, { type: 'step', step: duringStep[2] === 'upkeep' ? 'upkeep' : 'end' } as ConditionNode);
        rest = duringStep[3]!.replace(/^you /, 'You ');
        continue;
      }
      // "~ gets +2/+2 as long as there are seven or more cards in your graveyard." (the condition last)
      // Scrapdiver Serpent: "can't be blocked as long as defending player controls an artifact" — a combat rule of its own.
      const trailing = /can't be blocked as long as defending player (?:controls|has|is) /.test(rest) ? null : /^(.+?) as long as (.+)$/.exec(rest);
      if (trailing && !/^As long as /i.test(rest)) {
        const cond = attempt(b, (b) => {
          // "~ has first strike as long as it's attacking": "it" is the subject.
          const it = b.it;
          if (/^~ /.test(trailing[1]!)) b.it = { ref: 'self' };
          // Sting, the Glinting Dagger: "Equipped creature has first strike as long as it's blocking or blocked by …".
          // Thieves' Tools: "Equipped creature can't be blocked as long as its power is 3 or less."
          else if (/^(?:Equipped|Enchanted) creature /.test(trailing[1]!) && /^it(?:'s| is|s| isn't) /.test(trailing[2]!)) b.it = { ref: 'attached' };
          const c = parseCondition(trailing[2]!, b);
          b.it = it;
          return c;
        });
        if (!cond) return null;
        conds.push(cond);
        rest = trailing[1]!;
        break;
      }
      const asLong = /^As long as (.+)$/i.exec(rest);
      if (!asLong) break;
      const tail = asLong[1]!;
      let found = false;
      for (let i = tail.indexOf(', '); i >= 0 && !found; i = tail.indexOf(', ', i + 1)) {
        const cond = attempt(b, (b) => parseCondition(tail.slice(0, i), b));
        if (cond) {
          conds.push(cond);
          // Face of Divinity: "As long as another Aura is attached to enchanted creature, it has …" — the creature.
          b.it = conditionSubject(cond) ?? (/ attached to (?:enchanted|equipped) creature$/.test(tail.slice(0, i)) ? { ref: 'attached' } : b.it);
          rest = tail.slice(i + 2);
          found = true;
        }
      }
      if (!found) return null;
    }
    // Arixmethes: "As long as Arixmethes has a slumber counter on it, it's a land."
    if (conds.length) rest = rest.replace(/^it's /, 'it is ');
    const effect: ContinuousEffectNode | PlayerRuleNode | CastProhibitionNode | AttackTaxNode | EffectNode | null =
      parseNamedSources(rest) ?? parseCantEnter(rest, b) ?? parseContinuous(rest, b) ?? parsePlayerRule(rest) ?? parseFlashFor(rest, b) ?? parseAnyColor(rest, b) ?? parseCastProhibition(rest, b) ?? parseAttackTax(rest, b) ?? parseOthersEnterTapped(rest, b) ?? parseLoyaltyAnyTime(rest) ?? parseRedirect(rest, b) ?? parseUntapLimit(rest, b);
    if (!effect) return null;
    // Off the battlefield, continuous effects reach only keyword grants (Lier's flashback, Jo Grant's cycling) and the
    // spells on the stack; Yixlid Jailer's "Cards in graveyards lose all abilities" isn't applied there.
    if (effect.type === 'continuous') {
      const ce = effect as ContinuousEffectNode;
      const zone = ce.affected?.ref === 'all' ? (ce.affected.filter as { zone?: string }).zone : undefined;
      const extra = Object.keys(ce).filter((k) => !['type', 'affected', 'keywords', 'condition', 'fromGraveyard'].includes(k));
      if (zone && zone !== 'battlefield' && zone !== 'stack' && extra.length) return null;
    }
    if (fromGraveyard) {
      if (effect.type !== 'continuous') return null;
      effect.fromGraveyard = true;
    }
    if (paired) {
      if (effect.type !== 'continuous' || (effect as ContinuousEffectNode).affected.ref !== 'self') return null;
      (effect as ContinuousEffectNode).affected = { ref: 'pair' };
    }
    if (conds.length) effect.condition = conds.length === 1 ? conds[0]! : { type: 'and', all: conds };
    const node: StaticAbility = { kind: 'static', text: original, effect };
    return node;
  },
};

/**
 * CR 614.1b: "All damage that would be dealt to you is dealt to enchanted creature instead." (Pariah); Palisade Giant: "… to
 * you and other permanents you control is dealt to this creature instead"; Treacherous Link: "All damage that would be dealt
 * to enchanted creature is dealt to its controller instead"; Veteran Bodyguard: "… to you by unblocked creatures …".
 */
function parseRedirect(body: string, b: Binder): RedirectDamageNode | null {
  const m = /^[Aa]ll (combat )?damage that would be dealt to (you|you and other permanents you control|you and permanents you control|enchanted creature|equipped creature)( by unblocked creatures)? is dealt to (enchanted creature|equipped creature|~|its controller) instead$/.exec(body);
  if (!m) return null;
  const attachment = /\b(?:Aura|Equipment)\b/.test(b.env.typeLine);
  const toAttached = m[4] === 'enchanted creature' || m[4] === 'equipped creature';
  if ((toAttached || m[4] === 'its controller' || /^(?:enchanted|equipped)/.test(m[2]!)) && !attachment) return null;
  if (m[4] === 'its controller' && !/^(?:enchanted|equipped)/.test(m[2]!)) return null;
  if (m[4] === '~' && !/\bCreature\b/.test(b.env.typeLine)) return null;
  // Which damage: who it would be dealt to, by what, in combat or not.
  const damage: DamageFilter = {};
  if (/^you\b/.test(m[2]!)) damage.players = 'you';
  if (/permanents you control$/.test(m[2]!)) damage.objects = { controller: 'you', ...(/other permanents/.test(m[2]!) ? { other: true } : {}) };
  if (/^(?:enchanted|equipped) creature$/.test(m[2]!)) damage.objects = { sourceAttachedTo: true };
  if (m[1]) damage.combat = true;
  // "by unblocked creatures": attacking, and not blocked (CR 509.1h).
  if (m[3]) damage.by = { combat: 'attacking', blockedState: 'unblocked' };
  return { type: 'redirect_damage', damage, to: m[4] === '~' ? 'self' : toAttached ? 'attached' : 'attached_controller' };
}

/** Rules changes for players: hand size (CR 402.2), extra land plays (CR 305.2), skipping a step (CR 614.10). */
/** CR 614.1d: "Creatures your opponents control enter tapped.", "Artifacts and creatures your opponents control enter tapped." */
function parseOthersEnterTapped(body: string, b: Binder): EffectNode | null {
  // Rhythm of the Wild: "Creature spells you control can't be countered." (CR 101.2)
  // Lier, Prowling Pyromancer: "Spells can't be countered." — anyone's.
  if (/^Spells can't be countered$/.test(body)) return { type: 'uncounterable', filter: {}, anyone: true };
  // Root Sliver: "Sliver spells can't be countered." — anyone's Sliver spells.
  const kindOnly = /^([A-Z][\w-]*) spells can't be countered$/.exec(body);
  if (kindOnly && isSubtype(kindOnly[1]!)) return { type: 'uncounterable', filter: { subtypes: [kindOnly[1]!] }, anyone: true };
  // Gaea's Herald: "Creature spells can't be countered." — anyone's.
  const typeOnly = /^(Creature|Artifact|Enchantment|Instant|Sorcery|Planeswalker) spells can't be countered$/.exec(body);
  if (typeOnly) return { type: 'uncounterable', filter: { types: [typeOnly[1]!] }, anyone: true };
  // Spider-Punk: "Spells and abilities can't be countered." — activated and triggered abilities too.
  if (/^Spells and abilities can't be countered$/.test(body)) return { type: 'uncounterable', filter: {}, anyone: true, abilitiesToo: true };
  // Autumn's Veil: "Spells you control can't be countered by blue or black spells."
  const byColors = /^Spells you control can't be countered by ((?:white|blue|black|red|green)(?: or (?:white|blue|black|red|green))?) spells$/.exec(body);
  if (byColors) return { type: 'uncounterable', filter: {}, by: { colors: byColors[1]!.split(' or ').map((w) => COLOR_WORDS[w]! as Color) } };
  // Thryx, the Sudden Storm: "Spells you cast with mana value 5 or greater can't be countered."
  // Cunning Nightbonder: "Spells with flash you cast can't be countered." — the quality after "you cast".
  const uncounterable = /^(.*?)\bspells you (?:control|cast)( with [^,]+?)? can't be countered$/i.exec(body.replace(/^(.*?\b[Ss]pells) (with [a-z ]+?) (you (?:control|cast)) can't be countered$/, "$1 $3 $2 can't be countered"));
  if (uncounterable) {
    const words = uncounterable[1]!.trim();
    if (!words && !uncounterable[2]) return { type: 'uncounterable', filter: {} };
    const pf = parseFilter(`${words ? `${words.replace(/ and /g, ' or ').replace(/^\w/, (c) => c.toLowerCase())} ` : ''}spells${uncounterable[2] ?? ''}`, b);
    if (!pf) return null;
    const { zone: _z, ...filter } = pf.filter;
    return { type: 'uncounterable', filter };
  }
  // Metallic Mimic: "Each other creature you control of the chosen type enters with an additional +1/+1 counter on it."
  const extra = /^Each (other )?(.+?) enters with an additional (\S+) counter on it$/.exec(body);
  if (extra) {
    const pf = parseFilter(extra[2]!, b);
    if (!pf || pf.plural || pf.filter.zone) return null;
    return { type: 'enter_counters_others', filter: { ...pf.filter, ...(extra[1] ? { other: true } : {}) }, counter: extra[3]!, amount: 1 };
  }
  // Curator Beastie: "Colorless creatures you control enter with two additional +1/+1 counters on them." — the plural.
  // Gev, Scaled Scorch: "… an additional +1/+1 counter on them for each opponent who lost life this turn".
  const extraPlural = /^(Other )?(.+?) enter with (an|one|two|three) additional (\S+) counters? on them(?: for each (.+))?$/.exec(body);
  if (extraPlural) {
    const pf = parseFilter(extraPlural[2]!.replace(/^\w/, (c) => c.toLowerCase()), b);
    const n = parseAmount(extraPlural[3] === 'an' ? 'one' : extraPlural[3]!);
    if (!pf || !pf.plural || pf.filter.zone || typeof n !== 'number' || (n === 1) !== / counter on /.test(body)) return null;
    const each = extraPlural[5] ? parseForEach(extraPlural[5], b) : null;
    if (extraPlural[5] && (!each || n !== 1)) return null;
    return { type: 'enter_counters_others', filter: { ...pf.filter, ...(extraPlural[1] ? { other: true } : {}) }, counter: extraPlural[4]!, amount: each ?? n };
  }
  // Giada: "Each other Angel you control enters with an additional +1/+1 counter on it for each Angel you already control";
  // Arwen: "… enters with a number of additional +1/+1 counters on it equal to Arwen's toughness".
  const extraMany =
    /^Each (other )?(.+?) enters with an additional (\S+) counter on it for each (.+?) you already control$/.exec(body) ??
    /^Each (other )?(.+?) enters with a number of additional (\S+) counters on it equal to (.+?)(?= and as an? [A-Z]\w* in addition to its other types$|$)/.exec(body) ??
    // Bloodspore Thrinax: "… enters with an additional X +1/+1 counters on it, where X is the number of +1/+1 counters on this
    // creature."
    /^Each (other )?(.+?) enters with an additional X (\S+) counters on it, where X is (.+)$/.exec(body);
  if (extraMany) {
    const pf = parseFilter(extraMany[2]!, b);
    if (!pf || pf.plural || pf.filter.zone) return null;
    const already = /for each/.test(body);
    const amount = already ? parseForEach(`${extraMany[4]} you control`, b) : parseCount(extraMany[4]!, b);
    if (!amount || amount.kind === 'x') return null;
    // Master Biomancer: "… and as a Mutant in addition to its other types" — a creature type it keeps (layer 4).
    const asType = / and as an? ([A-Z]\w*) in addition to its other types$/.exec(body);
    if (asType && !isSubtype(asType[1]!)) return null;
    return { type: 'enter_counters_others', filter: { ...pf.filter, ...(extraMany[1] ? { other: true } : {}) }, counter: extraMany[3]!, amount, ...(already ? { notEntering: true } : {}), ...(asType ? { asSubtypes: [asType[1]!] } : {}) };
  }
  // Spelunking: "Lands you control enter untapped." — the controller orders replacement effects (CR 616.1), so it wins.
  const untapped = /^(.+?) you control enter untapped$/.exec(body);
  if (untapped) {
    // Gond Gate: "Gates you control enter untapped." — a subtype keeps its capital.
    const pf = parseFilter(`${untapped[1]!.replace(/^\w/, (c) => c.toLowerCase())} you control`, b.clone()) ?? parseFilter(`${untapped[1]!} you control`, b);
    if (!pf || !pf.plural || pf.filter.zone) return null;
    return { type: 'enter_untapped_others', filter: pf.filter };
  }
  const m = /^(.+?) enter(?: the battlefield)? tapped$/.exec(body);
  if (!m || /^(?:~|It|This)\b/.test(m[1]!)) return null;
  const pf = parseFilter(m[1]!.replace(/, and /, ', or ').replace(/^(\w+) and (\w+)/, '$1 or $2').replace(/^\w/, (c) => c.toLowerCase()), b);
  if (!pf || !pf.plural || pf.filter.zone) return null;
  return { type: 'enter_tapped_others', filter: pf.filter };
}

/** CR 508.1g: "Creatures can't attack you unless their controller pays {2} for each creature they control that's attacking you."
 * Norn's Annex: "{W/P}" — Phyrexian mana, paid with {W} or 2 life (CR 107.4f). */
function parseAttackTax(body: string, b: Binder): AttackTaxNode | null {
  // Sandwurm Convergence: "Creatures with flying can't attack you or planeswalkers you control." (CR 508.1c)
  // Rite of the Raging Storm: "Creatures named Lightning Rager can't attack you or planeswalkers you control."
  // Eriette of the Charmed Apple: "Each creature that's enchanted by an Aura you control can't attack you …".
  body = body.replace(/^Each creature that's (enchanted by an Aura you control) can't attack you/, "Creatures that are $1 can't attack you");
  // Reverence: "Creatures with power 2 or less can't attack you." — checked as they attack.
  // Form of the Dragon: "Creatures without flying can't attack you."
  const ban = /^(.*?creatures(?: with [a-z]+| without [a-z]+| with power \d+ or (?:less|greater)| named [A-Z][\w ,'-]+?| that are enchanted by an Aura you control)?) can't attack you( or planeswalkers you control)?$/i.exec(body);
  if (ban) {
    const pf = parseFilter(ban[1]!.replace(/^\w/, (c) => c.toLowerCase()), b);
    if (!pf || !pf.plural || pf.filter.zone || pf.filter.controller) return null;
    const { types, ...rest } = pf.filter;
    if (types && (types.length !== 1 || types[0] !== 'Creature')) return null;
    return { type: 'attack_tax', cost: '', banned: true, ...(ban[2] ? { planeswalkers: true } : {}), ...(Object.keys(rest).length ? { filter: rest } : {}) };
  }
  // CR 509.1d: Archangel of Tithes: "creatures can't block unless their controller pays {1} for each of those creatures".
  const block = /^creatures can't block unless their controller pays ((?:\{(?:\d+|[WUBRGC])\})+) for each (?:of those creatures|creature they control that's blocking)$/i.exec(body);
  if (block) return { type: 'attack_tax', cost: block[1]!, blocks: true };
  // Brainwash: "Enchanted creature can't attack unless its controller pays {3}."; Oppressive Rays: "… can't attack or block
  // unless …"; Phyrexian Marauder: "This creature can't attack unless you pay {1} for each +1/+1 counter on it."; Cowed by
  // Wisdom: "… pays {1} for each card in your hand."
  const one = /^(~|This creature|Enchanted creature) can't (attack|block|attack or block) unless (?:you pay|its controller pays) \{(\d+)\}(?: for each (.+))?$/.exec(body);
  if (one) {
    const subject = one[1] === 'Enchanted creature' ? 'attached' : 'self';
    if (subject === 'self' && !/\bCreature\b/.test(b.env.typeLine ?? '')) return null;
    const per = one[4] ? parseForEach(one[4], b) : null;
    if (one[4] && !per) return null;
    const n = Number(one[3]);
    const x = per ? (n === 1 ? per : { ...per, times: n * (per.times ?? 1) }) : undefined;
    return { type: 'attack_tax', cost: x ? '{X}' : `{${n}}`, ...(x ? { x } : {}), subject, ...(one[2] === 'block' ? { blocks: true } : one[2] === 'attack or block' ? { alsoBlocks: true } : {}) };
  }
  const m = /^(.*?creatures) can't attack you( or planeswalkers you control)? unless their controller pays ((?:\{(?:\d+|[WUBRGCX]|[WUBRG]\/P)\})+) for each (?:creature they control that's attacking you|of those creatures)(?:, where X is (.+))?$/i.exec(body);
  if (!m || /X/.test(m[3]!) !== Boolean(m[4])) return null;
  const x = m[4] ? parseCount(m[4], b) : undefined;
  if (x === null || (x && m[3] !== '{X}')) return null;
  const pf = parseFilter(m[1]!.replace(/^\w/, (c) => c.toLowerCase()), b);
  if (!pf || !pf.plural || pf.filter.zone || pf.filter.controller) return null;
  const { types, ...rest } = pf.filter;
  if (types && (types.length !== 1 || types[0] !== 'Creature')) return null;
  return { type: 'attack_tax', cost: m[3]!, ...(x ? { x } : {}), ...(m[2] ? { planeswalkers: true } : {}), ...(Object.keys(rest).length ? { filter: rest } : {}) };
}

/** CR 101.2: "Your opponents can't cast spells during your turn.", "Each player can't cast more than one spell each turn." */
/**
 * Pithing Needle, Disruptor Flute: "Activated abilities of sources with the chosen name can't be activated unless they're mana
 * abilities." — sources anywhere: a card with cycling or channel in a hand is one (CR 113.7a).
 */
function parseNamedSources(body: string): CastProhibitionNode | null {
  const m = /^Activated abilities of sources with the chosen name can't be activated( unless they're mana abilities)?$/.exec(body);
  return m ? { type: 'cast_prohibition', who: 'each', activateOnly: true, activate: { filter: { chosenName: true }, ...(m[1] ? { nonMana: true as const } : {}) } } : null;
}

function parseCastProhibition(body: string, b: Binder): CastProhibitionNode | null {
  // After a condition ("During your turn, your opponents can't …") the subject starts lower-case.
  body = body.replace(/^\w/, (c) => c.toUpperCase());
  // Dosan the Falling Leaf: "Players can cast spells only during their own turns."
  if (body === 'Players can cast spells only during their own turns') return { type: 'cast_prohibition', who: 'each', during: 'others_turns' };
  // Ethersworn Canonist: "Each player who has cast a nonartifact spell this turn can't cast additional nonartifact spells." —
  // the spells cast this turn count, before it entered too.
  body = body.replace(/^Each player who has cast (?:a|an) (\w+) spell this turn can't cast additional \1 spells$/, "Each player can't cast more than one $1 spell each turn");
  // Gaddock Teeg: "Noncreature spells with mana value 4 or greater can't be cast."
  const passive = /^(Spells .+|.+ spells|[A-Z]\w* spells with .+) can't be cast$/.exec(body);
  if (passive) {
    const ban = parseCastBan(passive[1]!.replace(/^S/, 's'), b);
    return ban && !ban.maxPerTurn ? { type: 'cast_prohibition', who: 'each', ...ban } : null;
  }
  const m = /^(You|Your opponents|Each opponent|Opponents|Players|Each player|Enchanted player|Enchanted creature's controller) can't ((?:cast|activate) .+)$/.exec(body);
  if (!m) return null;
  const WHO: Record<string, CastProhibitionNode['who']> = {
    You: 'you',
    'Your opponents': 'opponents',
    'Each opponent': 'opponents',
    Opponents: 'opponents',
    Players: 'each',
    'Each player': 'each',
    'Enchanted player': 'enchanted_player',
    "Enchanted creature's controller": 'enchanted_controller',
  };
  // The Immortal Sun: "Players can't activate planeswalkers' loyalty abilities." (CR 606)
  if (m[2] === "activate planeswalkers' loyalty abilities") return { type: 'cast_prohibition', who: WHO[m[1]!]!, activateOnly: true, activate: { filter: { types: ['Planeswalker'] }, loyalty: true } };
  // Revel in Silence: "… can't cast spells or activate planeswalkers' loyalty abilities".
  const loyaltyToo = /^cast (.+) or activate planeswalkers' loyalty abilities$/.exec(m[2]!);
  if (loyaltyToo) {
    const spells = parseCastBan(loyaltyToo[1]!, b);
    return spells && !spells.maxPerTurn ? { type: 'cast_prohibition', who: WHO[m[1]!]!, ...spells, activate: { filter: { types: ['Planeswalker'] }, loyalty: true } } : null;
  }
  // Grand Abolisher: "… can't cast spells or activate abilities of artifacts, creatures, or enchantments".
  const act = /^(?:(.+?) or )?activate (?:activated )?abilities(?: of (.+?))?( that aren't mana abilities)?$/.exec(m[2]!.replace(/^activate /, ' activate ').trim().replace(/^cast /, ''));
  if (act) {
    const spells = act[1] ? parseCastBan(act[1], b) : null;
    if (act[1] && (!spells || spells.maxPerTurn)) return null;
    let filter: ObjectFilter | undefined;
    if (act[2]) {
      const pf = parseFilter(act[2].replace(/, and /, ', or ').replace(/^(\w+) and (\w+)$/, '$1 or $2'), b);
      if (!pf || !pf.plural || pf.filter.zone) return null;
      filter = pf.filter;
    }
    return {
      type: 'cast_prohibition',
      who: WHO[m[1]!]!,
      ...(spells ?? {}),
      ...(act[1] ? {} : { activateOnly: true as const }),
      activate: { ...(filter ? { filter } : {}), ...(act[3] ? { nonMana: true as const } : {}) },
    };
  }
  // Lavinia, Azorius Renegade: "Each opponent can't cast noncreature spells with mana value greater than the number of lands
  // that player controls." — counted for the player who would cast it.
  const own = b.player;
  if (/^(?:Each opponent|Each player)$/.test(m[1]!)) b.player = { ref: 'each_player' };
  const ban = parseCastBan(m[2]!.replace(/^cast /, ''), b);
  b.player = own;
  return ban ? { type: 'cast_prohibition', who: WHO[m[1]!]!, ...ban } : null;
}

/** Sigarda's Aid, Shimmer Myr: "You may cast Aura and Equipment spells as though they had flash." (CR 702.8a) */
function parseFlashFor(body: string, b: Binder): PlayerRuleNode | null {
  // Teferi, Mage of Zhalfir: "Creature cards you own that aren't on the battlefield have flash." — cast as though they had it
  // (the cards you own; CR 702.8a).
  const cards = /^(\w+) cards you own that aren't on the battlefield have flash$/.exec(body);
  if (cards) {
    const pf = parseFilter(`${cards[1]!.toLowerCase()} spells`, b);
    if (!pf || !pf.plural) return null;
    const { zone: _z, ...filter } = pf.filter;
    return { type: 'player_rule', who: 'you', rule: 'flash', filter: { ...filter, owner: 'you' } };
  }
  // Quick Sliver: "Any player may cast Sliver spells as though they had flash."
  const m = /^(You|Any player) may cast (.+?) spells as though they had flash$/.exec(body);
  if (!m) return null;
  const pf = parseFilter(`${m[2]!.replace(/ and /g, ' or ')} spells`, b);
  if (!pf || !pf.plural) return null;
  const { zone: _z, ...filter } = pf.filter;
  return Object.keys(filter).length ? { type: 'player_rule', who: m[1] === 'You' ? 'you' : 'each', rule: 'flash', filter } : null;
}

/**
 * CR 609.4b: Chromatic Orrery: "You may spend mana as though it were mana of any color."; Oath of Nissa: "… to cast
 * planeswalker spells." (for those spells only).
 */
/**
 * Grafdigger's Cage: "Creature cards in graveyards and libraries can't enter the battlefield."; Containment Priest: "If a
 * nontoken creature would enter and it wasn't cast, exile it instead." (CR 614.1a)
 */
function parseCantEnter(body: string, b: Binder): EffectNode | null {
  if (body === "If a nontoken creature would enter and it wasn't cast, exile it instead") return { type: 'enter_exile_uncast', filter: { types: ['Creature'], token: false } };
  const m = /^((?:[A-Za-z]+ )*?cards) in (graveyards|libraries|graveyards and libraries) can't enter(?: the battlefield)?$/.exec(body);
  if (!m) return null;
  const pf = parseFilter(`${m[1]!.replace(/^\w/, (c) => c.toLowerCase())} in graveyards`, b);
  if (!pf || !pf.plural || pf.filter.zone !== 'graveyard' || pf.filter.owner) return null;
  const { zone: _z, ...filter } = pf.filter;
  return { type: 'cant_enter', filter, fromZones: m[2] === 'graveyards' ? ['graveyard'] : m[2] === 'libraries' ? ['library'] : ['graveyard', 'library'] };
}

/**
 * CR 502.3: Winter Orb: "Players can't untap more than one land during their untap steps."; Static Orb: "… more than two
 * permanents …"; Mungha Wurm: "You can't untap more than one land during your untap step."
 */
function parseUntapLimit(body: string, b: Binder): PlayerRuleNode | null {
  const m = /^([Pp]layers|[Yy]ou|[Yy]our opponents) can't untap more than (\w+) (.+?) during (?:their|your) untap steps?$/.exec(body);
  if (!m) return null;
  m[1] = m[1]!.toLowerCase();
  const n = NUMBER_WORDS[m[2]!];
  if (!n) return null;
  const noun = m[3]!.replace(/s$/, '');
  const pf = noun === 'permanent' ? { filter: {} as ObjectFilter } : parseFilter(noun, b.clone());
  if (!pf || pf.filter.controller || pf.filter.zone) return null;
  return { type: 'player_rule', who: m[1] === 'players' ? 'each' : m[1] === 'you' ? 'you' : 'opponents', rule: 'untap_limit', amount: n, ...(Object.keys(pf.filter).length ? { filter: pf.filter } : {}) };
}

/** Teferi, Master of Time: "You may activate loyalty abilities of Teferi on any player's turn any time you could cast an instant." */
function parseLoyaltyAnyTime(body: string): ContinuousEffectNode | null {
  // The Wandering Emperor: "As long as ~ entered this turn, you may activate her loyalty abilities any time you could cast an
  // instant." (CR 606.3: an effect may change when.)
  return body === "You may activate loyalty abilities of ~ on any player's turn any time you could cast an instant" || /^you may activate (?:her|his|its|~'s) loyalty abilities any time you could cast an instant$/i.test(body)
    ? { type: 'continuous', affected: { ref: 'self' }, rules: ['loyalty_instant'] }
    : null;
}

function parseAnyColor(body: string, b: Binder): PlayerRuleNode | null {
  if (body === 'You may activate the loyalty abilities of planeswalkers you control twice each turn rather than only once') return { type: 'player_rule', who: 'you', rule: 'loyalty_twice' } as PlayerRuleNode;
  if (body === "Spells and abilities your opponents control can't cause their controller to search their library") return { type: 'player_rule', who: 'opponents', rule: 'cant_search_own_library' } as PlayerRuleNode;
  // Forge Anew, Bruenor Battlehammer: equip at instant speed during your turn; the first equip ability each turn for {0}.
  // (Leonin Shikari: any time; Forge Anew: "During your turn, …" — a condition, here or already taken off by the caller.)
  const equipInstant = /^(During your turn, )?[Yy]ou may activate equip abilities any time you could cast an instant$/.exec(body);
  if (equipInstant) return { type: 'player_rule', who: 'you', rule: 'equip_instant', ...(equipInstant[1] ? { condition: { type: 'your_turn', value: true } } : {}) } as PlayerRuleNode;
  const firstEquip = /^You may pay \{0\} rather than pay the equip cost of the first equip ability you activate (during each of your turns|each turn)$/.exec(body);
  if (firstEquip) return { type: 'player_rule', who: 'you', rule: firstEquip[1] === 'each turn' ? 'first_equip_free_each_turn' : 'first_equip_free' } as PlayerRuleNode;
  // Worship: "If you control a creature, damage that would reduce your life total to less than 1 reduces it to 1 instead."
  // Elderscale Wurm: "As long as you have 7 or more life, damage that would reduce your life total to less than 7 reduces it
  // to 7 instead." — a higher floor.
  const floor = /^(?:(?:If|As long as) (.+?), )?[Dd]amage that would reduce your life total to less than (\d+) reduces it to \2 instead$/.exec(body);
  if (floor) {
    const condition = floor[1] ? parseCondition(floor[1], b) : undefined;
    if (condition === null) return null;
    const n = Number(floor[2]);
    return { type: 'player_rule', who: 'you', rule: 'damage_floor', ...(n !== 1 ? { amount: n } : {}), ...(condition ? { condition } : {}) } as PlayerRuleNode;
  }
  // Dracogenesis: "You may cast Dragon spells without paying their mana costs."; Rooftop Storm: "You may pay {0} rather than pay
  // the mana cost for Zombie creature spells you cast." (CR 118.9: an alternative cost, wherever they're cast from).
  // Darksteel Monolith: "Once each turn, you may pay {0} rather than pay the mana cost for a colorless spell you cast from your
  // hand."; As Foretold: "… for a spell you cast with mana value X or less, where X is the number of time counters on this
  // enchantment."
  const onceFree = /^Once each turn, you may pay \{0\} rather than pay the mana cost for (?:a|an) (.*?)spell you cast( from your hand| from exile)?(?: with mana value X or less, where X is (.+))?$/.exec(body);
  if (onceFree) {
    const words = onceFree[1]!.trim();
    let filter: ObjectFilter = {};
    if (words) {
      const pf = parseFilter(`${words} spell`, b);
      if (!pf || pf.plural) return null;
      const { zone: _z, ...rest } = pf.filter;
      filter = rest;
    }
    if (onceFree[3]) {
      const n = parseCount(onceFree[3], b);
      if (!n) return null;
      filter.manaValue = { op: 'le', n } as ObjectFilter['manaValue'];
    }
    return { type: 'player_rule', who: 'you', rule: 'free_cast', filter, oncePerTurn: true, ...(onceFree[2] ? { fromZone: onceFree[2] === ' from exile' ? ('exile' as const) : ('hand' as const) } : {}) };
  }
  const free = /^You may cast (.+?) spells without paying their mana costs$/.exec(body) ?? /^You may pay \{0\} rather than pay the mana cost for (.+?) spells you cast$/.exec(body);
  if (free) {
    const first = free[1]!.split(' ')[0]!;
    const pf = parseFilter(`${isSubtype(first) ? free[1] : free[1]!.replace(/^\w/, (c) => c.toLowerCase())} spells`, b);
    if (!pf || !pf.plural) return null;
    const { zone: _z, ...filter } = pf.filter;
    return Object.keys(filter).length ? { type: 'player_rule', who: 'you', rule: 'free_cast', filter } : null;
  }
  // Agatha's Soul Cauldron: "You may spend mana as though it were mana of any color to activate abilities of creatures you
  // control."; Quicksilver Elemental: "You may spend blue mana as though … to pay the activation costs of this creature's abilities."
  const activating = /^You may spend (?:(white|blue|black|red|green) )?mana as though it were mana of any color to (?:activate abilities of (.+)|pay the activation costs of (?:~|this (?:creature|artifact))'s abilities)$/.exec(body);
  if (activating) {
    const pf = activating[2] ? parseFilter(activating[2], b) : null;
    if (activating[2] && !pf?.plural) return null;
    return { type: 'player_rule', who: 'you', rule: 'spend_any_color', abilitiesOf: pf ? { ref: 'all', filter: pf.filter } : { ref: 'self' }, ...(activating[1] ? { colors: [COLOR_WORDS[activating[1]]!] } : {}) };
  }
  const m = /^(You|Players) may spend mana as though it were mana of any color(?: to cast (.+?) spells)?$/.exec(body);
  if (!m) return null;
  const who = m[1] === 'You' ? 'you' : 'each';
  if (!m[2]) return { type: 'player_rule', who, rule: 'spend_any_color' };
  const pf = parseFilter(`${m[2].replace(/ and /g, ' or ')} spells`, b);
  if (!pf || !pf.plural) return null;
  const { zone: _z, ...filter } = pf.filter;
  return { type: 'player_rule', who, rule: 'spend_any_color', filter };
}

function parsePlayerRule(body: string): PlayerRuleNode | null {
  const who = (w: string): PlayerRuleNode['who'] | null =>
    w === 'You' || w === 'you' ? 'you' : /^(?:each player|players)$/i.test(w) ? 'each' : /^(?:each opponent|your opponents)$/i.test(w) ? 'opponents' : /^enchanted player$/i.test(w) ? 'enchanted' : null;
  const subject = /^(You|Players|Each player|Each opponent|Your opponents|Enchanted player) (.+)$/.exec(body);
  const simple: Record<string, PlayerRule> = {
    'have hexproof': 'hexproof',
    'has hexproof': 'hexproof',
    'have shroud': 'shroud',
    'has shroud': 'shroud',
    "can't gain life": 'cant_gain_life',
    // Melira, Sylvok Outcast (CR 122.1f).
    "can't get poison counters": 'no_poison',
    "don't lose the game for having 0 or less life": 'no_lose_for_life',
    "can't lose the game": 'cant_lose',
    'may cast spells as though they had flash': 'flash',
    'may cast spells from your hand without paying their mana costs': 'free_from_hand',
  };
  if (subject && simple[subject[2]!] && who(subject[1]!)) return { type: 'player_rule', who: who(subject[1]!)!, rule: simple[subject[2]!]! };
  // CR 702.16b–e: Absolute Virtue: "You have protection from each of your opponents."
  const protection = /^(You|Each player|Players) ha(?:s|ve) protection from (.+)$/.exec(body);
  if (protection && qualitiesRead(protection[2]!) && readQuality(protection[2]!.toLowerCase())?.kind !== 'choice' && readQuality(protection[2]!.toLowerCase())?.kind !== 'type_choice') return { type: 'player_rule', who: who(protection[1]!)!, rule: 'protection', quality: protection[2]! };
  // CR 500.5: Omnath, Locus of Mana: "You don't lose unspent green mana as steps and phases end."; Upwelling: "Players
  // don't lose unspent mana as steps and phases end."
  const keepMana = /^(You|Players) don't lose unspent (?:(white|blue|black|red|green) )?mana as steps and phases end$/.exec(body);
  if (keepMana) return { type: 'player_rule', who: keepMana[1] === 'You' ? 'you' : 'each', rule: 'keep_mana', ...(keepMana[2] ? { colors: [COLOR_WORDS[keepMana[2]]!] } : {}) };
  // CR 500.5 / 614.1a: Kruphix, God of Horizons: "If you would lose unspent mana, that mana becomes colorless instead."
  const becomes = /^If you would lose unspent mana, that mana becomes (colorless|white|blue|black|red|green) instead$/.exec(body);
  if (becomes) return { type: 'player_rule', who: 'you', rule: 'mana_becomes', colors: [becomes[1] === 'colorless' ? 'C' : COLOR_WORDS[becomes[1]!]!] };
  // Birgi, God of Storytelling (CR 702.142a)
  if (body === 'Creatures you control can boast twice during each of your turns rather than once') return { type: 'player_rule', who: 'you', rule: 'boast_twice' };
  // K'rrik, Son of Yawgmoth: "For each {B} in a cost, you may pay 2 life rather than pay that mana." (CR 107.4f)
  if (body === 'For each {B} in a cost, you may pay 2 life rather than pay that mana') return { type: 'player_rule', who: 'you', rule: 'black_as_phyrexian' };
  // Platinum Angel: "You can't lose the game and your opponents can't win the game." (CR 104.3a: conceding still works.)
  if (body === "You can't lose the game and your opponents can't win the game") return { type: 'player_rule', who: 'you', rule: 'opponents_cant_win' };
  // Archon of Coronation: "As long as you're the monarch, damage doesn't cause you to lose life."
  if (/^damage doesn't cause you to lose life$/i.test(body)) return { type: 'player_rule', who: 'you', rule: 'damage_no_life_loss' };
  // Stasis: "Players skip their untap steps." (CR 614.10)
  if (body === 'Players skip their untap steps') return { type: 'player_rule', who: 'each', rule: 'skip_untap' };
  // Eon Hub: "Players skip their upkeep steps."
  if (body === 'Players skip their upkeep steps') return { type: 'player_rule', who: 'each', rule: 'skip_upkeep' };
  // Telepathy: "Your opponents play with their hands revealed."; Revelation: "Players play with their hands revealed."
  const handsRevealed = /^(Players|Your opponents) play with their hands revealed$/.exec(body);
  if (handsRevealed) return { type: 'player_rule', who: handsRevealed[1] === 'Players' ? 'each' : 'opponents', rule: 'hand_revealed' };
  // Mindlock Orb: "Players can't search libraries."; Stranglehold: "Your opponents can't search libraries."
  const noSearch = /^(Players|Your opponents) can't search libraries$/.exec(body);
  if (noSearch) return { type: 'player_rule', who: noSearch[1] === 'Players' ? 'each' : 'opponents', rule: 'cant_search' };
  // Maralen of the Mornsong: "Players can't draw cards."; Omen Machine.
  const noDraw = /^(You|Players|Your opponents) can't draw cards$/.exec(body);
  if (noDraw) return { type: 'player_rule', who: ({ You: 'you', Players: 'each', 'Your opponents': 'opponents' } as const)[noDraw[1] as 'You'], rule: 'cant_draw' };
  // Aggressive Mining: "You can't play lands." (CR 305.2: no land plays at all)
  const noLands = /^(You|Players|Your opponents) can't play lands$/.exec(body);
  if (noLands) return { type: 'player_rule', who: ({ You: 'you', Players: 'each', 'Your opponents': 'opponents' } as const)[noLands[1] as 'You'], rule: 'cant_play_lands' };
  // Conjurer's Ban (CR 305.3).
  if (body === "Lands with the chosen name can't be played") return { type: 'player_rule', who: 'each', rule: 'cant_play_lands', filter: { chosenName: true } };
  // Tainted Remedy: "If an opponent would gain life, that player loses that much life instead."
  if (body === 'If an opponent would gain life, that player loses that much life instead') return { type: 'player_rule', who: 'opponents', rule: 'gain_becomes_loss' };
  // Abyssal Persecutor: the other way around.
  if (body === "You can't win the game and your opponents can't lose the game") return { type: 'player_rule', who: 'you', rule: 'cant_win_opponents_cant_lose' };
  // Narset, Parter of Veils
  const oneDraw = /^(Each opponent|Each player|You) can't draw more than one card each turn$/.exec(body);
  if (oneDraw) return { type: 'player_rule', who: who(oneDraw[1]!)!, rule: 'max_one_draw' };
  const hand = /^(You|Players|Each player|Each opponent|Your opponents) ha(?:s|ve) no maximum hand size$/.exec(body);
  if (hand) return { type: 'player_rule', who: who(hand[1]!)!, rule: 'no_max_hand_size' };
  // CR 402.2: "Your maximum hand size is twenty", "Each opponent's maximum hand size is reduced by seven".
  const handSize = /^(Your|Each player's|Each opponent's) maximum hand size is (?:(reduced|increased) by )?(\w+)$/.exec(body);
  if (handSize) {
    const n = parseAmount(handSize[3]!);
    const whose = handSize[1] === 'Your' ? 'you' : handSize[1] === "Each player's" ? 'each' : 'opponents';
    if (typeof n !== 'number') return null;
    return handSize[2]
      ? { type: 'player_rule', who: whose, rule: 'hand_size_delta', amount: handSize[2] === 'reduced' ? -n : n }
      : { type: 'player_rule', who: whose, rule: 'max_hand_size', amount: n };
  }
  const land = /^([Yy]ou|Each player) may play (an|two|three) additional lands? on each of (?:your|their) turns$/.exec(body);
  if (land) return { type: 'player_rule', who: who(land[1]!)!, rule: 'extra_lands', amount: land[2] === 'an' ? 1 : (parseAmount(land[2]!) as number) };
  // "You may play lands from your graveyard." (CR 305.1 allows it when an effect does)
  if (/^You may play lands from your graveyard$/.test(body)) return { type: 'player_rule', who: 'you', rule: 'lands_from_graveyard' };
  // Titania, Nature's Force: "You may play Forests from your graveyard."
  const someLands = /^You may play (Plains|Islands|Swamps|Mountains|Forests) from your graveyard$/.exec(body);
  if (someLands) return { type: 'player_rule', who: 'you', rule: 'lands_from_graveyard', filter: { subtypes: [someLands[1]!.replace(/s$/, '').replace(/^Plain$/, 'Plains')] } };
  // Hazezon, Shaper of Sand: "You may play Desert lands from your graveyard."
  const kindOfLand = /^You may play ([A-Z][\w-]*) lands from your graveyard$/.exec(body);
  if (kindOfLand && (SUBTYPES.land as readonly string[]).includes(kindOfLand[1]!)) return { type: 'player_rule', who: 'you', rule: 'lands_from_graveyard', filter: { subtypes: [kindOfLand[1]!] } };
  if (/^Skip your draw step$/.test(body)) return { type: 'player_rule', who: 'you', rule: 'skip_draw' };
  // Sulfuric Vortex: "If a player would gain life, that player gains no life instead." (CR 614.1a: no life is gained.)
  const noGain = /^If (a player|an opponent|you) would gain life, (?:that player gains|you gain) no life instead$/.exec(body);
  if (noGain) return { type: 'player_rule', who: noGain[1] === 'a player' ? 'each' : noGain[1] === 'you' ? 'you' : 'opponents', rule: 'cant_gain_life' };
  // Aven Mindcensor (CR 614.1a).
  if (/^If an opponent would search a library, that player searches the top four cards of that library instead$/.test(body)) return { type: 'player_rule', who: 'opponents', rule: 'search_top_four' };
  // Trouble in Pairs (CR 614.10: skipping is a replacement).
  const skipExtra = /^If (an opponent|a player|you) would begin an extra turn, (?:that player skips|you skip) that turn instead$/.exec(body);
  if (skipExtra) return { type: 'player_rule', who: skipExtra[1] === 'an opponent' ? 'opponents' : skipExtra[1] === 'you' ? 'you' : 'each', rule: 'skip_extra_turns' };
  // CR 401.5: looking at, or playing with, the top card of your library revealed.
  if (/^You may look at the top card of your library (?:any time|at any time)$/.test(body)) return { type: 'player_rule', who: 'you', rule: 'look_at_top' };
  if (body === 'You may activate abilities of creatures you control as though those creatures had haste') return { type: 'player_rule', who: 'you', rule: 'abilities_haste' };
  // Teferi, Time Raveler; Dosan the Falling Leaf: "Players can cast spells only during their own turns" is different.
  const sorceryOnly = /^(Each opponent|Your opponents|Each player|Players) can cast spells only any time (?:they|he or she) could cast a sorcery$/.exec(body);
  if (sorceryOnly) return { type: 'player_rule', who: /opponent/i.test(sorceryOnly[1]!) ? 'opponents' : 'each', rule: 'sorcery_timing' };
  if (/^Play with the top card of your library revealed$/.test(body)) return { type: 'player_rule', who: 'you', rule: 'top_revealed' };
  // CR 701.38d: "While voting, you get an additional vote." / "While voting, you may vote an additional time."
  if (/^While voting, you get an additional vote$/.test(body)) return { type: 'player_rule', who: 'you', rule: 'extra_vote' };
  // Seedborn Muse (CR 502.3 lets an effect untap permanents in another player's untap step).
  // Teferi, Who Slows the Sunset: "… during each opponent's untap step" (each other player is one).
  if (/^You draw a card during each opponent's draw step$/.test(body)) return { type: 'player_rule', who: 'you', rule: 'draw_during_others' };
  if (/^[Uu]ntap all permanents you control during each (?:other player|opponent)'s untap step$/.test(body)) return { type: 'player_rule', who: 'you', rule: 'untap_during_others' };
  if (/^While voting, you may vote an additional time$/.test(body)) return { type: 'player_rule', who: 'you', rule: 'may_extra_vote' };
  return null;
}

/**
 * What can't target it (CR 115): "abilities your opponents control" (Shanna), "spells" (Dense Foliage), "black or red
 * spells your opponents control" (Fiendslayer Paladin), "Aura spells" (Tetsuo Umezawa), "red spells or abilities from red
 * sources" (Suq'Ata Firewalker), "nongreen spells your opponents control or abilities from nongreen sources your opponents
 * control" (Thrun, Breaker of Silence), "abilities from artifact sources" (Artifact Ward).
 */
function untargetableBy(text: string): KeywordInstance | null {
  const colorsOf = (words: string): Pick<ObjectFilter, 'colors' | 'notColors'> | null => {
    const list = words.split(/ or |, (?:or )?/);
    const non = list.every((w) => /^non(?:white|blue|black|red|green)$/.test(w));
    if (!non && !list.every((w) => COLOR_WORDS[w])) return null;
    const colors = list.map((w) => COLOR_WORDS[w.replace(/^non/, '')]!) as Color[];
    return non ? { notColors: colors } : { colors };
  };
  const opp = (s: string | undefined) => (s ? { opponents: true as const } : {});
  const simple = /^(spells|abilities)( your opponents control)?$/.exec(text);
  if (simple) return { id: 'untargetable', by: simple[1] as 'spells' | 'abilities', ...opp(simple[2]) };
  const aura = /^Aura spells$/.exec(text);
  if (aura) return { id: 'untargetable', by: 'spells', filter: { subtypes: ['Aura'] } };
  const colored = /^((?:non)?(?:white|blue|black|red|green)(?: or (?:non)?(?:white|blue|black|red|green))?) spells( your opponents control)?$/.exec(text);
  if (colored && colorsOf(colored[1]!)) return { id: 'untargetable', by: 'spells', filter: colorsOf(colored[1]!)!, ...opp(colored[2]) };
  const both = /^((?:non)?(?:white|blue|black|red|green)) spells( your opponents control)? or abilities from \1 sources( your opponents control)?$/.exec(text);
  if (both && Boolean(both[2]) === Boolean(both[3]) && colorsOf(both[1]!)) return { id: 'untargetable', filter: colorsOf(both[1]!)!, ...opp(both[2]) };
  const fromType = /^abilities from (artifact|creature|enchantment|land) sources$/.exec(text);
  if (fromType) return { id: 'untargetable', by: 'abilities', filter: { types: [TYPE_NOUNS[fromType[1]!]!] } };
  return null;
}

/** The effect part of a static ability: "Creatures you control get +1/+1", "it has first strike". */
/** Whose abilities something has: "all creature cards exiled with ~", "each other creature with a +1/+1 counter on it", "the exiled card". */
function parseLenders(text: string, b: Binder): Ref | null {
  // Myr Welder; Dark Impostor; Patchwork Crawler; Rex, Cyber-Hound: cards in exile.
  const gone = /^all (?:(creature|artifact) )?cards (?:exiled with (?:it|~)|in exile with (\w+) counters on them)$/.exec(text);
  if (gone) return { ref: 'all', filter: { zone: 'exile', ...(gone[1] ? { types: [gone[1] === 'creature' ? 'Creature' : 'Artifact'] } : {}), ...(gone[2] ? { counter: gone[2] } : { exiledWithSource: true }) } };
  if (text === 'the exiled card') return { ref: 'all', filter: { zone: 'exile', exiledWithSource: true } };
  const m = /^(?:all |(each) )?(other )?(.+?)( that don't have the same name as ~)?$/.exec(text)!;
  const pf = parseFilter(m[3]!, b);
  if (!pf || pf.plural === Boolean(m[1])) return null;
  return { ref: 'all', filter: { ...pf.filter, ...(m[2] ? { other: true } : {}), ...(m[4] ? { differentNameAs: { ref: 'self' } } : {}) } };
}

function parseContinuous(body: string, b: Binder): ContinuousEffectNode | null {
  // Jetmir, Nexus of Revels: "Creatures you control also get +1/+0 and have trample as long as …" — "also" adds nothing.
  body = body.replace(/^(.+?) also (?=(?:gets?|ha(?:s|ve)) )/, '$1 ');
  // Zoetic Glyph: "Enchanted artifact is a Golem creature with base power and toughness 5/4 in addition to its other types."
  body = body.replace(/^(Enchanted (?:artifact|land|permanent)) is an? ([A-Z][\w-]* )?creature with base power and toughness (\d+\/\d+) in addition to its other types$/, (_m, who: string, kind: string | undefined) => `${who} is a ${kind ?? ''}creature in addition to its other types and has base power and toughness ${/(\d+\/\d+)/.exec(_m)![1]}`);
  // Tajuru Paragon: "~ is also a Cleric, Rogue, Warrior, and Wizard." (CR 205.1b: in addition to its other types).
  body = body.replace(/^~ is also an? ((?:[A-Z][\w-]*, )+and [A-Z][\w-]*|[A-Z][\w-]*)$/, (m, list: string) => `~ is a ${list.replace(/,? and /g, ' ').replace(/,/g, '')} in addition to its other types`);
  // Canopy Cover: "Enchanted creature can't be the target of spells or abilities your opponents control." (the Aura's
  // controller's opponents)
  const shielded = /^(.+?) can't be the targets? of spells or abilities your opponents control$/.exec(body);
  if (shielded) {
    const what = parseObjectRef(shielded[1]!.replace(/^(?=Enchanted|Equipped|Creatures|Other|Each)\w/, (c) => c.toLowerCase()), b, 'static');
    return what && !what.targeted ? { type: 'continuous', affected: what.ref, keywords: [{ id: 'untargetable_by_opponents' }] } : null;
  }
  // Shanna, Sisay's Legacy: "Shanna can't be the target of abilities your opponents control."; Dense Foliage: "Creatures
  // can't be the targets of spells."; Suq'Ata Firewalker: "… of red spells or abilities from red sources" (CR 115).
  // Spectral Shield: "Enchanted creature gets +0/+2 and can't be the target of spells."
  const pumpToo = /^(.+?) gets ([+-]\d+\/[+-]\d+) and can't be the target of (.+)$/.exec(body);
  const alsoNot = pumpToo ? untargetableBy(pumpToo[3]!) : null;
  if (pumpToo && alsoNot) {
    const pump = parseContinuous(`${pumpToo[1]} gets ${pumpToo[2]}`, b);
    return pump && !pump.keywords && !pump.condition ? { ...pump, keywords: [alsoNot] } : null;
  }
  const untargetable = /^(.+?) can't be the targets? of (.+)$/.exec(body);
  const notBy = untargetable ? untargetableBy(untargetable[2]!) : null;
  if (untargetable && notBy) {
    const what = parseObjectRef(untargetable[1]!.replace(/^(?=Enchanted|Equipped|Creatures|Other|Each)\w/, (c) => c.toLowerCase()), b, 'static');
    return what && !what.targeted ? { type: 'continuous', affected: what.ref, keywords: [notBy] } : null;
  }
  // Shalai: "You, planeswalkers you control, and other creatures you control have hexproof." — the player too.
  // Serra's Emissary: "You and creatures you control have protection from the chosen card type." (CR 702.16b–e)
  const youToo = /^You, (.+), and (.+?) have (hexproof|shroud|protection from .+)$/.exec(body) ?? /^You and (.+?)() have (hexproof|shroud|protection from .+)$/.exec(body);
  if (youToo) {
    const inner = parseContinuous(`${youToo[1]}${youToo[2] ? ` and ${youToo[2]}` : ''} have ${youToo[3]}`, b);
    const rule = /^protection /.test(youToo[3]!) ? 'protection' : (youToo[3] as 'hexproof' | 'shroud');
    // A quality chosen as the effect resolves has no static meaning here.
    if (rule === 'protection' && (inner?.keywords ?? []).some((k) => k.id !== 'protection' || !k.text || splitQualities(k.text).some((q) => ['choice', 'type_choice'].includes(readQuality(q)?.kind ?? 'choice')))) return null;
    return inner && !inner.condition ? { ...inner, alsoPlayer: rule } : null;
  }
  // Shorikai's Pilot token: "This token crews Vehicles as though its power were 2 greater." (and saddles Mounts).
  if (/^~ (?:saddles Mounts and )?crews Vehicles as though its power were 2 greater$/.test(body)) return { type: 'continuous', affected: { ref: 'self' }, rules: ['crews_plus_2'] };
  // Bender's Waterskin, Unwinding Clock: "Untap this artifact / all artifacts you control during each other player's untap step."
  // Dazzling Theater: "Untap each creature you control during each other player's untap step."
  // Quest for Renewal: "As long as …, untap all creatures you control during each other player's untap step."
  const untapOthers = /^[Uu]ntap (~|all (.+?)|each (.+?)) during each other player's untap step$/.exec(body);
  // (Seedborn Muse's "all permanents you control" is a rule for the player.)
  if (untapOthers && untapOthers[2] !== 'permanents you control' && untapOthers[3] !== 'permanent you control') {
    if (untapOthers[1] === '~') return { type: 'continuous', affected: { ref: 'self' }, rules: ['untap_during_others'] };
    const pf = parseFilter((untapOthers[2] ?? untapOthers[3])!, b);
    return pf && pf.plural === Boolean(untapOthers[2]) && !pf.filter.zone ? { type: 'continuous', affected: { ref: 'all', filter: pf.filter }, rules: ['untap_during_others'] } : null;
  }
  // CR 602.5: "Enchanted creature's activated abilities can't be activated", "Activated abilities of artifacts your
  // opponents control can't be activated", "… and its activated abilities can't be activated unless they're mana abilities".
  const lock = (mana: string | undefined, their: boolean) => `can't have ${their ? 'their' : 'its'} ${mana ? 'non-mana ' : ''}abilities activated`;
  body = body
    // Dryad of the Ilysian Grove: "Lands you control are every basic land type in addition to their other types."
    .replace(/ (are|is) every basic land type in addition to (their|its) other types$/, ' $1 Plains Island Swamp Mountain Forest in addition to $2 other types')
    .replace(/^Activated abilities of sources /, 'Activated abilities of permanents ')
    .replace(/^Activated abilities of (.+?) can't be activated( unless they're mana abilities)?$/, (_m, what: string, mana?: string) => `${what.replace(/, and /, ', or ').replace(/^(\w+) and (\w+)$/, '$1 or $2').replace(/^\w/, (c) => c.toUpperCase())} ${lock(mana, true)}`)
    .replace(/^(.+?)'s activated abilities can't be activated( unless they're mana abilities)?$/, (_m, what: string, mana?: string) => `${what} ${lock(mana, false)}`)
    .replace(/,? and its activated abilities can't be activated( unless they're mana abilities)?$/, (_m, mana?: string) => ` and ${lock(mana, false)}`);
  // "Creatures you control get +X/+X, where X is …" (CR 107.3a)
  const where = /^(.+), where X is (.+)$/.exec(body);
  if (where) {
    const expr = parseCount(where[2]!, b);
    const inner = expr && parseContinuous(where[1]!, b);
    return inner && expr ? (bindX([inner], expr)[0] as ContinuousEffectNode) : null;
  }
  // Layer 2 (CR 613.1b): "You control enchanted creature." (Control Magic).
  const control = /^You control (enchanted (?:creature|permanent|artifact|land|planeswalker|enchantment|Equipment))$/.exec(body);
  if (control) return { type: 'continuous', affected: { ref: 'attached' }, control: 'you' };
  // Layer 7a (CR 604.3): "~'s power and toughness are each equal to the number of creatures you control."
  const cda = /^~'s (power and toughness are each|power is|toughness is) equal to (.+?)(?: and its toughness is equal to (.+))?$/.exec(body);
  if (cda) {
    // Chimeric Mass: "… equal to the number of charge counters on it" — on this object.
    const it = b.it;
    b.it = { ref: 'self' };
    const first = parseCount(cda[2]!, b);
    b.it = it;
    if (!first) return null;
    const effect: ContinuousEffectNode = { type: 'continuous', affected: { ref: 'self' }, setLayer: '7a' };
    if (cda[1] !== 'toughness is') effect.setPower = first;
    if (cda[1] !== 'power is') effect.setToughness = first;
    if (cda[3]) {
      if (cda[1] !== 'power is') return null;
      // Tarmogoyf: "… and its toughness is equal to that number plus 1".
      const plus = /^that number plus (\d+|one|two)$/.exec(cda[3]);
      const n = plus ? parseAmount(plus[1]!) : null;
      const second = typeof n === 'number' && typeof first === 'object' ? { ...first, plus: (first.plus ?? 0) + n } : parseCount(cda[3], b);
      if (!second) return null;
      effect.setToughness = second;
    }
    return effect;
  }
  // Layer 7b: "Enchanted creature has base power and toughness 1/1."
  const base = /^(.+?) ha(?:s|ve) base power and toughness (\d+)\/(\d+)$/.exec(body);
  if (base) {
    // Utter Insignificance: "Enchanted creature loses all abilities and has base power and toughness 1/1." — a list, below.
    const subject = parseObjectRef(base[1]!, b, 'static');
    if (subject) return { type: 'continuous', affected: subject.ref, setPower: Number(base[2]), setToughness: Number(base[3]), setLayer: '7b' };
  }
  // Aettir and Priwen: "Equipped creature has base power and toughness X/X, where X is your life total."; Dollmaker's Shop:
  // Opalescence: "Each other non-Aura enchantment is a creature in addition to its other types and has base power and base
  // toughness each equal to its mana value."; March of the Machines: "Each noncreature artifact is an artifact creature with
  // power and toughness each equal to its mana value." — layers 4 and 7b, each object's own mana value (CR 613.4b).
  const byMv =
    /^(.+?) (?:is|are) (?:an? )?creatures? in addition to (?:its|their) other types and ha(?:s|ve) base power and base toughness each equal to its mana value$/.exec(body) ??
    /^(.+?) (?:is|are) (?:an? )?artifact creatures? with power and toughness each equal to its mana value$/.exec(body);
  if (byMv) {
    const subject = parseObjectRef(byMv[1]!.replace(/^Each /, 'each '), b, 'static');
    if (!subject || subject.ref.ref !== 'all') return null;
    const mv = { kind: 'stat', stat: 'mana_value', of: { ref: 'affected' } } as never;
    return { type: 'continuous', affected: subject.ref, addTypes: { types: ['Creature'], subtypes: [] }, setPower: mv, setToughness: mv, setLayer: '7b' };
  }
  // "Creatures you control have base power and toughness each equal to the number of creatures you control." (layer 7b)
  const baseCount = /^(.+?) ha(?:s|ve) base power and toughness (?:each equal to (.+)|X\/X, where X is (.+))$/.exec(body);
  if (baseCount) {
    const subject = parseObjectRef(baseCount[1]!, b, 'static');
    const n = subject ? parseCount((baseCount[2] ?? baseCount[3])!, b) : null;
    if (!subject || !n || JSON.stringify(n).includes('"ref":"affected"')) return null;
    return { type: 'continuous', affected: subject.ref, setPower: n as never, setToughness: n as never, setLayer: '7b' };
  }
  // Maha, Its Feathers Night: "Creatures your opponents control have base toughness 1." — only that one (layer 7b).
  const baseOne = /^(.+?) ha(?:s|ve) base (power|toughness) (\d+)$/.exec(body);
  if (baseOne) {
    const subject = parseObjectRef(baseOne[1]!, b, 'static');
    const n = Number(baseOne[3]);
    return subject ? { type: 'continuous', affected: subject.ref, ...(baseOne[2] === 'power' ? { setPower: n } : { setToughness: n }), setLayer: '7b' } : null;
  }
  // CR 509.1c: "All creatures able to block ~ do so." (lure)
  const lure = /^All creatures able to block (.+) do so$/.exec(body);
  if (lure) {
    const subject = parseObjectRef(lure[1]!, b, 'static');
    return subject && !subject.plural ? { type: 'continuous', affected: subject.ref, combat: { mustBeBlocked: 'all' } } : null;
  }
  // Necrotic Ooze: "As long as this creature is on the battlefield, it has all activated abilities of all creature cards in all
  // graveyards."; Marvin, Murderous Mimic: "… of creatures you control that don't have the same name as this creature."
  const borrows = /^(?:As long as ~ is on the battlefield, it (has)|(.+?) ha(?:s|ve)) all activated abilities of (.+?)(?: except (mana) abilities| except for (loyalty) abilities)?$/.exec(body.replace(/\bthis (?:creature|artifact|permanent)\b/g, '~'));
  if (borrows) {
    const subject = borrows[1] ? { ref: { ref: 'self' } as Ref } : parseObjectRef(borrows[2]!, b, 'static');
    const of = subject ? parseLenders(borrows[3]!, b) : null;
    const except = borrows[4] ?? borrows[5];
    return of && { type: 'continuous', affected: subject!.ref, abilitiesOf: of, ...(except ? { except: except as 'mana' | 'loyalty' } : {}) };
  }
  // Sylvan Advocate: "this creature and land creatures you control get +2/+2"; Vampire Nocturnus: "this creature and other
  // Vampire creatures you control get +2/+1 and have flying" — the source, and the others.
  const andOthers = /^(?:~|this creature) and ((?:other )?.+? you control) (get .+|have .+)$/.exec(body);
  if (andOthers) {
    const pf = parseFilter(andOthers[1]!.replace(/^other /, ''), b);
    if (!pf || !pf.plural || pf.filter.zone) return null;
    if (/^other /.test(andOthers[1]!)) pf.filter.other = true;
    const inner = parseContinuous(`Creatures you control ${andOthers[2]}`, b);
    return inner && !inner.condition && JSON.stringify(inner.affected) === JSON.stringify({ ref: 'all', filter: { controller: 'you', types: ['Creature'] } })
      ? { ...inner, affected: { ref: 'all', filter: { ...pf.filter, orSource: true } } }
      : null;
  }
  // Subject, then a predicate.
  const m = /^(.+?) (gets? .+|ha(?:s|ve) .+|can't .+|can block only .+|can block (?:an additional(?: \w+)?|\w+ additional|any number of) creatures?(?: each combat)?|can block creatures with shadow as though it had shadow|must be blocked if able|can attack as though (?:it|they) didn't have defender|attacks? each combat if able|(?:attacks? or )?blocks? each combat if able|attack or block each combat if able|doesn't untap during .+|don't untap during .+|loses? all abilities.*|loses? (?!all abilities)[a-z ,]+(?: and can't have(?: or gain)? [a-z ,]+)?|(?:is|are) (?:an? )?(?:(?:white|blue|black|red|green|colorless)(?: and | ))*(?:[A-Z][\w’'-]* )*(?:(?:artifact|enchantment) )*creature with base power and toughness \d+\/\d+.*|is an? (?:(?:white|blue|black|red|green|colorless) )?(?:[A-Z][\w’'-]* )+with base power and toughness \d+\/\d+.*|is an? (?:colorless )?(?:(?:Plains|Island|Swamp|Mountain|Forest) )?land(?: with .+| and .+)?|(?:is|are) (?:white|blue|black|red|green|colorless|the chosen color)|is an artifact creature|is an? \d+\/\d+ (?:[A-Z][\w’'-]* )*artifact creature(?: with [a-z ,]+)?|is an? (?:(?:white|blue|black|red|green) )?[A-Z][\w’'-]*(?: [A-Z][\w’'-]*)*|(?:is|are) goaded|(?:is|are) all colors|(?:is|are) (?:legendary|snow)(?:,? (?:and )?(?:gets?|ha(?:s|ve)) .+)?|(?:is|are) (?:every|all) creature types?|is an? (?:Plains|Island|Swamp|Mountain|Forest)|are (?:Plains|Islands|Swamps|Mountains|Forests)|(?:is|are) the chosen color in addition to (?:its|their) other colors|(?:is|are) .+ in addition to (?:its|their) other (?:colors and )?(?:land |creature )?types.*|isn't a creature|aren't creatures|assigns combat damage equal to its toughness rather than its power|(?:is|are) (?:an? )?\d+\/\d+ (?:(?:white|blue|black|red|green) )?(?:[A-Z][\w-]* )*creatures? (?:that's|that (?:is|are)) still (?:an? )?lands?)$/.exec(body);
  if (!m) return null;
  const subject = parseObjectRef(m[1]!, b, 'static');
  if (!subject) return null;
  const effect: ContinuousEffectNode = { type: 'continuous', affected: subject.ref };
  // "gets +2/+0 and has menace", "has hexproof and can't be blocked", "gets -1/-1 and can't block".
  // "gets +1/+0, has "…," and is a Wizard in addition to its other types": a list of predicates.
  // Brotherhood Regalia: "has ward {2}, is an Assassin in addition to its other types, and can't be blocked"
  // Darksteel Mutation: "…, and it loses all other abilities, card types, and creature types"; Imprisoned in the Moon: "is a
  // colorless land with "{T}: Add {C}" and loses all other card types and abilities".
  const normalized = m[2]!
    .replace(/, and it loses /, ' and loses ')
    .replace(/^(is an? (?:colorless )?land) with (QUOTED_\d+)(?= and |$)/, '$1 and has $2');
  // Stasis Field: "has base power and toughness 0/2, has defender, and loses all other abilities".
  const predicates = normalized.replace(/, (?=(?:and )?(?:ha(?:s|ve) |gets? |is |are |can't |must be |loses all other abilities$))/g, ' and ').replace(/ and and /g, ' and ');
  let loseOtherAbilities = false;
  let loseOthers = false;
  // Treefolk Umbra: "gets +0/+2 and assigns combat damage equal to its toughness rather than its power".
  for (const part of predicates.split(/ and (?=ha(?:s|ve) |gets? |can't |can attack |can block |must be |attacks? each |blocks? each |doesn't |is |are |loses? |assigns? combat damage )/)) {
    // "loses all other abilities, card types, and creature types" / "… card types and abilities" — with the types this
    // effect sets (layer 4 replaces them) and the abilities it grants (layer 6, in this effect's own order).
    if (/^loses all other (?:abilities, card types, and creature types|card types and abilities)$/.test(part) && !effect.loseAbilities) {
      effect.loseAbilities = true;
      loseOthers = true;
      continue;
    }
    // "has defender, and loses all other abilities" — what this effect grants stays (layer 6, in this effect's order).
    if (/^loses? all other abilities$/.test(part) && !effect.loseAbilities) {
      effect.loseAbilities = true;
      loseOtherAbilities = true;
      continue;
    }
    // Archetype of Endurance: "… lose hexproof and can't have or gain hexproof".
    // (Not Arrest's "can't have its abilities activated" — a rule flag.)
    const cantHave = /^can't have(?: or gain)? (?!(?:its|their) )(?![a-z ,]*\bcounters\b)([a-z ,]+)$/.exec(part);
    if (cantHave && !effect.cantHave) {
      const banned = keywordIds(cantHave[1]!.replace(/ or /g, ' and '), b);
      if (!banned) return null;
      effect.cantHave = banned;
      continue;
    }
    const get = /^gets? (\S+(?: for each .+)?)$/.exec(part);
    // CR 205.1b: "is a Wizard in addition to its other types", "are Equipment in addition to their other types"
    // Blade of the Oni: "is a black Demon in addition to its other colors and types" (layers 4 and 5).
    // Captain's Hook: "is a Pirate in addition to its other creature types".
    const also = /^(?:is|are) (?:a |an )?(.+?) in addition to (?:its|their) other (colors and )?(?:land |creature )?types$/.exec(part);
    // On Serra's Wings: "Enchanted creature is legendary"; Glittering Frost: "Enchanted land is snow" (CR 205.4, layer 4).
    const superType = /^(?:is|are) (legendary|snow)$/.exec(part);
    if (superType && !effect.addTypes) {
      effect.addTypes = { types: [], subtypes: [], supertypes: [superType[1] === 'snow' ? 'Snow' : 'Legendary'] };
      continue;
    }
    // Arachnoform: "is every creature type" (CR 205.3m, layer 4).
    if (/^(?:is|are) (?:every|all) creature types?$/.test(part) && !effect.addTypes) {
      effect.addTypes = { types: [], subtypes: [], allCreatureTypes: true };
      continue;
    }
    // Painter's Servant: "are the chosen color in addition to their other colors".
    if (/^(?:is|are) the chosen color in addition to (?:its|their) other colors$/.test(part) && !effect.addColors) {
      effect.addColors = ['chosen' as Color];
      continue;
    }
    if (also && !effect.addTypes && (also[1] === 'the chosen type' || also[1] === 'the chosen creature type')) {
      effect.addTypes = { types: [], subtypes: [], chosenType: true };
      continue;
    }
    if (also && !effect.addTypes) {
      const types: string[] = [];
      const subtypes: string[] = [];
      const colors: Color[] = [];
      for (const w of also[1]!.split(' ')) {
        if (also[2] && COLOR_WORDS[w]) {
          colors.push(COLOR_WORDS[w]! as Color);
          continue;
        }
        if (also[2] && w === 'and' && colors.length) continue;
        const t = TYPE_NOUNS[w.toLowerCase()];
        // "are Forest lands in addition to their other types" — the plural with a plural subject.
        if (t && (t.toLowerCase() === w.toLowerCase() || (/s$/.test(w) && t.toLowerCase() === w.toLowerCase().slice(0, -1)))) types.push(t);
        else if (subtypeOf(w)) subtypes.push(subtypeOf(w)!);
        else return null;
      }
      if (also[2] && !colors.length) return null;
      effect.addTypes = { types, subtypes };
      if (colors.length) effect.addColors = colors;
      continue;
    }
    // Layer 4: "isn't a creature" (the Theros Gods, under their condition).
    if (/^(?:isn't a creature|aren't creatures)$/.test(part) && !effect.loseTypes) {
      effect.loseTypes = ['Creature'];
      continue;
    }
    // CR 613.1f: "loses all abilities" (layer 6).
    if (/^loses? all abilities$/.test(part)) {
      effect.loseAbilities = true;
      continue;
    }
    // Layer 6: "Creatures your opponents control lose trample" (keywords only).
    const loseKw = /^loses? ([a-z ,]+)$/.exec(part);
    if (loseKw && !effect.loseKeywords) {
      const lost = keywordIds(loseKw[1]!, b);
      if (!lost) return null;
      effect.loseKeywords = lost;
      continue;
    }
    // Layer 7b: "has base power and toughness 1/1"
    const basePT = /^ha(?:s|ve) base power and toughness (\d+)\/(\d+)$/.exec(part);
    if (basePT && effect.setPower === undefined) {
      effect.setPower = Number(basePT[1]);
      effect.setToughness = Number(basePT[2]);
      effect.setLayer = '7b';
      continue;
    }
    // Layers 4, 5, 7b: Living Lands: "All Forests are 1/1 creatures that are still lands."; Ambush Commander: "Forests you
    // control are 1/1 green Elf creatures that are still lands." (CR 205.1b: still lands; base P/T in layer 7b)
    const stillLands = /^(?:is|are) (?:an? )?(\d+)\/(\d+) ((?:white|blue|black|red|green) )?((?:[A-Z][\w-]* )*)creatures? (?:that's|that (?:is|are)) still (?:an? )?lands?$/.exec(part);
    if (stillLands && !effect.setTypes && !effect.addTypes && effect.setPower === undefined) {
      const subtypes = stillLands[4]!.trim() ? stillLands[4]!.trim().split(' ') : [];
      if (subtypes.some((w) => subtypeOf(w) !== w)) return null;
      effect.addTypes = { types: ['Creature'], subtypes };
      if (stillLands[3]) effect.colors = [COLOR_WORDS[stillLands[3].trim()]!] as Color[];
      effect.setPower = Number(stillLands[1]);
      effect.setToughness = Number(stillLands[2]);
      effect.setLayer = '7b';
      continue;
    }
    // Layers 4, 5, 7b: "is a blue Frog creature with base power and toughness 1/1"
    // Darksteel Mutation: "is an Insect artifact creature with base power and toughness 0/1"; "a green and white Elk creature".
    // Witness Protection: "… with base power and toughness 1/1 named Legitimate Businessperson".
    const isA = /^(?:is|are) (?:an? )?((?:(?:white|blue|black|red|green|colorless)(?: and | ))*)((?:[A-Z][\w’'-]* )*)((?:artifact |enchantment )*)creature with base power and toughness (\d+)\/(\d+)(?: named ([A-Z][\w’' -]+))?$/.exec(part);
    if (isA && !effect.setTypes) {
      if (isA[6]) effect.setName = isA[6];
      const colors = isA[1]!.trim() ? isA[1]!.trim().split(/ and | /).filter((w) => w !== 'colorless').map((w) => COLOR_WORDS[w]!) : null;
      const subtypes = isA[2]!.trim() ? isA[2]!.trim().split(' ') : [];
      if (subtypes.some((w) => subtypeOf(w) !== w)) return null;
      const more = isA[3]!.trim() ? isA[3]!.trim().split(' ').map((w) => TYPE_NOUNS[w]!) : [];
      effect.setTypes = { types: [...more, 'Creature'], subtypes };
      if (colors) effect.colors = colors as Color[];
      effect.setPower = Number(isA[4]);
      effect.setToughness = Number(isA[5]);
      effect.setLayer = '7b';
      continue;
    }
    // Rusted Relic: "This artifact is a 5/5 Golem artifact creature as long as …"; Warden of the Wall: "During turns other than
    // yours, this artifact is a 2/3 Gargoyle artifact creature with flying." (layers 4, 6 and 7b)
    const artifactCreature = /^is an? (\d+)\/(\d+) ((?:[A-Z][\w’'-]* )*)artifact creature(?: with ([a-z ,]+))?$/.exec(part);
    if (artifactCreature && !effect.setTypes && effect.setPower === undefined && /\bArtifact\b/.test(b.env.typeLine) && !/\bCreature\b/.test(b.env.typeLine)) {
      const subtypes = artifactCreature[3]!.trim() ? artifactCreature[3]!.trim().split(' ') : [];
      if (subtypes.some((w) => subtypeOf(w) !== w)) return null;
      const kws = artifactCreature[4] ? parseKeywordList(artifactCreature[4], b, 'granted') : [];
      if (!kws) return null;
      effect.setTypes = { types: ['Artifact', 'Creature'], subtypes };
      effect.setPower = Number(artifactCreature[1]);
      effect.setToughness = Number(artifactCreature[2]);
      effect.setLayer = '7b';
      if (kws.length) effect.keywords = [...(effect.keywords ?? []), ...kws];
      continue;
    }
    // Lignify: "is a Treefolk with base power and toughness 0/4" — its creature types replaced, its card types kept.
    // Eye of Nidhogg: "is a black Dragon with base power and toughness 4/2" — its color too (layer 5).
    // Noggle the Mind: "is a colorless Noggle with base power and toughness 1/1".
    const isKind = /^is an? (?:(white|blue|black|red|green|colorless) )?((?:[A-Z][\w’'-]* )+)with base power and toughness (\d+)\/(\d+)$/.exec(part);
    if (isKind && !effect.creatureTypes && effect.setPower === undefined && !(isKind[1] && effect.colors)) {
      if (isKind[1]) effect.colors = isKind[1] === 'colorless' ? [] : [COLOR_WORDS[isKind[1]]! as Color];
      isKind.splice(1, 1);
      const kinds = isKind[1]!.trim().split(' ');
      if (kinds.some((w) => subtypeOf(w) !== w || !(SUBTYPES.creature as readonly string[]).includes(w))) return null;
      effect.creatureTypes = kinds;
      effect.setPower = Number(isKind[2]);
      effect.setToughness = Number(isKind[3]);
      effect.setLayer = '7b';
      continue;
    }
    // Imprisoned in the Moon: "is a colorless land" (layers 4 and 5; its subtypes go with its other types).
    // Song of the Dryads: "is a colorless Forest land" — only a Forest land, with a Forest's mana ability and not its
    // own (CR 305.7).
    const isLandType = /^is an? (colorless )?(?:(Plains|Island|Swamp|Mountain|Forest) )?land$/.exec(part);
    if (isLandType && !effect.setTypes) {
      effect.setTypes = { types: ['Land'], subtypes: [] };
      if (isLandType[1]) effect.colors = [];
      if (isLandType[2]) effect.landTypes = [isLandType[2]];
      continue;
    }
    // Layer 5: "is blue"; layer 4 (CR 305.7): "Enchanted land is an Island"
    // Leyline of the Guildpact: "Each nonland permanent you control is all colors." (CR 105.2)
    if (/^(?:is|are) all colors$/.test(part) && !effect.colors) {
      effect.colors = ['W', 'U', 'B', 'R', 'G'];
      continue;
    }
    // Midnight Mangler: "During turns other than yours, this Vehicle is an artifact creature." (CR 301.7: a Vehicle that's a
    // creature keeps its other types; it uses its printed power and toughness)
    if (part === 'is an artifact creature' && /\bVehicle\b/.test(b.env.typeLine) && !effect.addTypes) {
      effect.addTypes = { types: ['Creature'], subtypes: [] };
      continue;
    }
    // Darkest Hour: "All creatures are black."
    const isColor = /^(?:is|are) (white|blue|black|red|green|colorless)$/.exec(part);
    if (isColor && !effect.colors) {
      effect.colors = isColor[1] === 'colorless' ? [] : [COLOR_WORDS[isColor[1]!]! as Color];
      continue;
    }
    // Shimmerwilds Growth: "Enchanted land is the chosen color." (layer 5)
    if (part === 'is the chosen color' && !effect.colors) {
      effect.colors = ['chosen' as Color];
      continue;
    }
    // Nim Deathmantle: "… and is a black Zombie" — its color and creature types replaced (layers 4 and 5).
    // Oni Possession: "Enchanted creature is a Demon Spirit." — both creature types (layer 4).
    const isCreatureKind = /^is an? (?:(white|blue|black|red|green) )?([A-Z][\w’'-]*(?: [A-Z][\w’'-]*)*)$/.exec(part);
    if (isCreatureKind && isCreatureKind[2]!.split(' ').every((w) => (SUBTYPES.creature as readonly string[]).includes(w)) && !effect.creatureTypes && !(isCreatureKind[1] && effect.colors)) {
      effect.creatureTypes = isCreatureKind[2]!.split(' ');
      if (isCreatureKind[1]) effect.colors = [COLOR_WORDS[isCreatureKind[1]]! as Color];
      continue;
    }
    // Blood Moon: "Nonbasic lands are Mountains." (CR 305.7)
    const isLand = /^is an? (Plains|Island|Swamp|Mountain|Forest)$/.exec(part) ?? /^are (Plains|Island|Swamp|Mountain|Forest)s?$/.exec(part);
    if (isLand && !effect.landTypes) {
      effect.landTypes = [isLand[1]!];
      continue;
    }
    const has = /^ha(?:s|ve) (.+)$/.exec(part);
    const flags = STATIC_FLAGS[part];
    const combat = flags ? null : parseCombatRule(part, b);
    if (combat) {
      effect.combat = { ...effect.combat, ...combat };
    } else if (flags) {
      // A spell's "can't be countered" works on the stack; other flags are about permanents.
      if (flags.includes('cant_be_countered') && subject.ref.ref !== 'self') return null;
      effect.rules = [...(effect.rules ?? []), ...flags];
    } else if (get && effect.power === undefined) {
      // "gets +1/+1 for each other Zombie you control" (counted continuously, CR 611.3a)
      const each = /^(\S+) for each (.+)$/.exec(get[1]!);
      const pt = parsePT(each ? each[1]! : get[1]!);
      if (!pt) return null;
      effect.power = pt.power;
      effect.toughness = pt.toughness;
      if (each) {
        // Coat of Arms: "Each creature gets +1/+1 for each other creature … that shares at least one creature type with
        // it" — "it" is each creature in turn.
        const saved = b.it;
        if (subject.ref.ref === 'all') b.it = { ref: 'affected' };
        const expr = parseForEach(each[2]!, b);
        b.it = saved;
        // "Other Elves get +1/+1 for each other Elf": "other" would mean other than each affected one — not modelled.
        // (An Aura's or Equipment's "for each other enchantment" is other than itself, the source.)
        if (expr?.kind === 'count' && expr.filter.other && subject.ref.ref !== 'self' && subject.ref.ref !== 'attached') return null;
        const scaled = expr && scaleBy([{ type: 'x', power: pt.power, toughness: pt.toughness }], expr);
        if (!scaled) return null;
        effect.power = scaled[0]!.power as Amount;
        effect.toughness = scaled[0]!.toughness as Amount;
      }
    } else if (has && !effect.keywords) {
      const kws = parseKeywordList(has[1]!, b, 'granted');
      if (!kws) return null;
      effect.keywords = kws;
    } else return null;
  }
  // "all other card types" only makes sense with the types the effect sets.
  if (loseOthers && !effect.setTypes) return null;
  if (loseOtherAbilities && !effect.keywords?.length) return null;
  // Sandwurm Convergence: "Creatures with flying can't attack you …" is checked as they attack (parseAttackTax), with
  // whatever abilities they have by then.
  if (effect.combat?.cantAttackYou && subject.ref.ref === 'all') return null;
  return effect;
}

/**
 * Deck-construction rules (CR 113.6n): "~ can be your commander." (CR 903.3a), "A deck can have any
 * number of cards named ~." They work before the game begins, so in a game there's nothing to do.
 */
export const deckRule: GrammarRule = {
  id: 'deck_rule',
  parse(line, original) {
    const m =
      /^~ can be your commander\.$/.exec(line) ??
      /^A deck can have (?:any number of|up to \w+) cards named ~\.$/.exec(line);
    if (!m) return null;
    const node: StaticAbility = { kind: 'static', text: original, effect: { type: 'deck_rule' } };
    return node;
  },
};

/**
 * CR 601.2f: "Creature spells you cast cost {1} less to cast.", "Spells your opponents cast cost {1} more
 * to cast.", "This spell costs {2} less to cast if you control a Wizard.", "… for each artifact you control."
 */
/** CR 510.1c: "You may have ~ assign its combat damage as though it weren't blocked." */
export const asUnblockedRule: GrammarRule = {
  id: 'assign_as_unblocked',
  parse(line, original, ctx) {
    // Indomitable Might: "Enchanted creature's controller may have it assign its combat damage as though it weren't blocked."
    if (/^(?:Enchanted|Equipped) creature's controller may have it assign its combat damage as though it weren't blocked\.$/.test(line)) {
      return { kind: 'static', text: original, effect: { type: 'continuous', affected: { ref: 'attached' }, rules: ['assign_as_unblocked'] } };
    }
    // Ancient Adamantoise: "Damage isn't removed from this creature during cleanup steps." (CR 514.2)
    if (/^Damage isn't removed from ~ during cleanup steps\.$/.test(line)) return { kind: 'static', text: original, effect: { type: 'continuous', affected: { ref: 'self' }, rules: ['damage_not_removed'] } };
    // Zilortha, Apex of Ikoria: "For each non-Human creature you control, you may have that creature assign its combat damage as
    // though it weren't blocked."
    const each = /^For each (.+?), you may have that creature assign its combat damage as though it weren't blocked\.$/.exec(line);
    if (each) {
      const env = envOf(ctx);
      const pf = env && parseFilter(each[1]!, new Binder(env));
      return pf && !pf.plural && pf.filter.controller === 'you' ? { kind: 'static', text: original, effect: { type: 'continuous', affected: { ref: 'all', filter: pf.filter }, rules: ['assign_as_unblocked'] } } : null;
    }
    if (!/^You may have ~ assign its combat damage as though it weren't blocked\.$/.test(line)) return null;
    return { kind: 'static', text: original, effect: { type: 'continuous', affected: { ref: 'self' }, rules: ['assign_as_unblocked'] } };
  },
};

/** Doc Aurlock: "Plotting cards from your hand costs {2} less." (CR 116.2k: plotting is a special action.) Exiled Doomsayer: morph costs, everybody's. */
export const specialActionDiscountRule: GrammarRule = {
  id: 'special_action_discount',
  parse(line, original) {
    const morph = /^All morph costs cost \{(\d+)\} more\.$/.exec(line);
    if (morph) return { kind: 'static', text: original, effect: { type: 'special_action_discount', action: 'face_up', amount: -Number(morph[1]) } };
    const m = /^(Plotting|Foretelling) cards from your hand costs \{(\d+)\} less\.$/.exec(line);
    if (!m) return null;
    return { kind: 'static', text: original, effect: { type: 'special_action_discount', action: m[1] === 'Plotting' ? 'plot' : 'foretell', amount: Number(m[2]) } };
  },
};

/** CR 502.3: "You may choose not to untap ~ during your untap step." */
export const optionalUntapRule: GrammarRule = {
  id: 'optional_untap',
  parse(line, original) {
    if (!/^You may choose not to untap ~ during your untap step\.$/.test(line)) return null;
    return { kind: 'static', text: original, effect: { type: 'continuous', affected: { ref: 'self' }, rules: ['may_not_untap'] } };
  },
};

/** CR 601.3: "Cast this spell only during combat.", "… only during the declare attackers step and only if you've been attacked this step." */
export const castRestrictionRule: GrammarRule = {
  id: 'cast_restriction',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    const m = /^Cast (?:this spell|~) only (.+)\.$/.exec(line);
    if (!env || !m) return null;
    const DURING: Record<string, string> = {
      'during combat': 'combat',
      'during the declare attackers step': 'declare_attackers',
      'during the declare blockers step': 'declare_blockers',
      'during combat before blockers are declared': 'before_blockers',
      'during combat on your turn before blockers are declared': 'before_blockers',
      'during combat after blockers are declared': 'after_blockers',
      'before the combat damage step': 'before_damage',
      'after combat': 'after_combat',
      'before combat or during combat before blockers are declared': 'before_combat',
    };
    let rest = m[1]!;
    const effect: Record<string, unknown> = { type: 'cast_restriction' };
    if (/ and only if you've been attacked this step$/.test(rest)) {
      effect.attacked = true;
      rest = rest.replace(/ and only if you've been attacked this step$/, '');
    }
    if (/^during combat on your turn before /.test(rest)) effect.whose = 'your';
    const turn = / on (?:an opponent's|your) turn$/.exec(rest);
    if (turn) {
      effect.whose = /opponent/.test(turn[0]) ? 'opponent' : 'your';
      rest = rest.slice(0, turn.index);
    }
    // "during your upkeep"; Necrologia: "during your end step" — that step of your own turn.
    const yourStep = /^during your (upkeep|end step|declare attackers step)$/.exec(rest);
    if (rest === "during an opponent's turn") effect.whose = 'opponent';
    else if (rest === 'during your turn') effect.whose = 'your';
    else if (yourStep) {
      effect.during = ({ upkeep: 'upkeep', 'end step': 'end' } as Record<string, string>)[yourStep[1]!] ?? 'declare_attackers';
      effect.whose = 'your';
    } else if (DURING[rest]) effect.during = DURING[rest];
    else {
      const iff = /^if (.+)$/.exec(rest);
      const cond = iff ? parseCondition(iff[1]!, new Binder(env)) : null;
      if (!cond) return null;
      effect.condition = cond;
    }
    return { kind: 'static', text: original, effect: effect as never };
  },
};

/**
 * "Artifact spells you cast have convoke.", "Nonartifact spells you cast have improvise.", "Noncreature spells you cast from
 * exile have convoke." — they help pay as such a spell is cast (CR 702.51a, 702.126a, 702.66a).
 */
export const spellKeywordRule: GrammarRule = {
  id: 'spell_keyword',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    // Hunting Velociraptor: "Dinosaur spells you cast have prowl {2}{R}."; Ezio: "Assassin spells you cast have freerunning
    // {B}{B}." — another way to cast each (CR 702.76a, 702.173a).
    const m = /^(?:(.+?) )?[Ss]pells you cast( from exile| from your hand)? have (convoke|improvise|delve|(?:prowl|freerunning) (?:\{[^}]+\})+)\.$/.exec(line);
    if (!env || !m) return null;
    const way = m[3]!.includes(' ') ? parseKeywordList(m[3]!, new Binder(env), 'printed') : undefined;
    if (way === null || way?.some((k) => !k.abilities?.every((a) => a.kind === 'static' && a.effect.type === 'cast_option'))) return null;
    let filter: ObjectFilter = {};
    if (m[1]) {
      const first = m[1].split(' ')[0]!;
      const words = isSubtype(first) ? m[1] : m[1].replace(/^\w/, (c) => c.toLowerCase());
      const pf = parseFilter(`${words.replace(/ and /g, ' or ')} spells`, new Binder(env));
      if (!pf || (pf.filter.zone && pf.filter.zone !== 'stack')) return null;
      const { zone: _z, ...rest } = pf.filter;
      filter = rest;
    }
    const from = m[2] ? (m[2] === ' from exile' ? 'exile' : 'hand') : undefined;
    return { kind: 'static', text: original, effect: { type: 'spell_keyword', keyword: m[3]!.split(' ')[0]!, ...(way ? { keywords: way } : {}), filter, ...(from ? { from } : {}) } };
  },
};

export const costModifierRule: GrammarRule = {
  id: 'cost_modifier',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    if (!env || !line.endsWith('.')) return null;
    // Eminence (The Ur-Dragon): "As long as ~ is in the command zone or on the battlefield, other Dragon spells you cast cost {1}
    // less to cast." — it works from the command zone as well as the battlefield.
    const eminence = /^As long as ~ is in the command zone or on the battlefield, (.+)$/.exec(line);
    if (eminence) {
      const rest = eminence[1]!.replace(/^\w/, (c) => c.toUpperCase());
      const inner = costModifierRule.parse(rest, rest, ctx) as StaticAbility | null;
      const e = inner?.kind === 'static' && inner.effect.type === 'cost_modifier' ? (inner.effect as CostModifierNode) : null;
      if (!e || e.self || e.condition) return null;
      return { kind: 'static', text: original, effect: { ...e, eminence: true } as CostModifierNode };
    }
    // Gran-Gran: "Noncreature spells you cast cost {1} less to cast as long as there are three or more Lesson cards in your
    // graveyard." — checked as each spell's cost is determined (CR 601.2f).
    // Geyser Drake: "During turns other than yours, spells you cast cost {1} less to cast."; "During your turn, …".
    const duringTurn = /^During (turns other than yours|your turn), ((?!this spell |~ ).+ cost \{[^}]+\} (?:less|more) to cast\.)$/.exec(line);
    if (duringTurn) line = `As long as it's ${duringTurn[1] === 'your turn' ? '' : 'not '}your turn, ${duringTurn[2]}`;
    const whileCond = /^As long as ([^,]+), ((?!this spell |~ ).+ cost \{[^}]+\} (?:less|more) to cast)\.$/.exec(line)?.map((x, i, m) => (i === 1 ? m[2]! : i === 2 ? m[1]! : x));
    if (whileCond) {
      const rest = `${whileCond[1]!.replace(/^\w/, (c) => c.toUpperCase())}.`;
      const inner = costModifierRule.parse(rest, rest, ctx) as StaticAbility | null;
      const e = inner?.kind === 'static' && inner.effect.type === 'cost_modifier' ? (inner.effect as CostModifierNode) : null;
      const condition = e && !e.self && !e.condition ? parseCondition(whileCond[2]!, new Binder(env)) : null;
      if (e && condition) return { kind: 'static', text: original, effect: { ...e, condition } as CostModifierNode };
    }
    const b = new Binder(env);
    const body = line.slice(0, -1);
    const amountOf = (sym: string): { amount: Amount; color?: Color; colors?: Color[]; generic?: number } | null => {
      // Brush Off: "{1}{U} less"; Even the Score: "{U}{U}{U} less" — several symbols, each taken off once.
      const several = /^((?:\{(?:\d+|[WUBRG])\}){2,})$/.exec(sym);
      if (several) {
        const parts = [...sym.matchAll(/\{(\d+|[WUBRG])\}/g)].map((x) => x[1]!);
        const colors = parts.filter((p) => !/^\d+$/.test(p)) as Color[];
        const generic = parts.filter((p) => /^\d+$/.test(p)).reduce((n, p) => n + Number(p), 0);
        if (!colors.length || parts.filter((p) => /^\d+$/.test(p)).length > 1) return null;
        return { amount: 1, colors, ...(generic ? { generic } : {}) };
      }
      const m = /^\{(\d+|X|[WUBRG])\}$/.exec(sym);
      if (!m) return null;
      if (/^\d+$/.test(m[1]!)) return { amount: Number(m[1]) };
      if (m[1] === 'X') return { amount: 'X' };
      return { amount: 1, color: m[1] as Color };
    };
    // Defiler of Vigor: "As an additional cost to cast green permanent spells, you may pay 2 life. Those spells cost {G} less to
    // cast if you paid life this way. This effect reduces only the amount of green mana you pay." — one {G} paid with 2 life.
    const defiler = /^As an additional cost to cast (white|blue|black|red|green) permanent spells, you may pay 2 life\. Those spells cost \{([WUBRG])\} less to cast if you paid life this way\. This effect reduces only the amount of \1 mana you pay$/.exec(body);
    if (defiler && COLOR_WORDS[defiler[1]!] === defiler[2]) {
      return { kind: 'static', text: original, effect: { type: 'phyrexian_grant', filter: { colors: [defiler[2] as Color], types: ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'] }, color: defiler[2] as Color } } as StaticAbility;
    }
    // Morophon, the Boundless: "Spells of the chosen type you cast cost {W}{U}{B}{R}{G} less to cast. This effect reduces only
    // the amount of colored mana you pay."
    const colored = /^(.+?) cost ((?:\{[WUBRG]\})+) less to cast\. This effect reduces only the amount of colored mana you pay$/.exec(body);
    if (colored) {
      const inner = costModifierRule.parse(`${colored[1]} cost {1} less to cast.`, `${colored[1]} cost {1} less to cast.`, ctx) as StaticAbility | null;
      const e = inner?.kind === 'static' && inner.effect.type === 'cost_modifier' ? (inner.effect as CostModifierNode) : null;
      if (!e || e.amount !== 1 || e.color || e.condition) return null;
      const colors = [...colored[2]!.matchAll(/\{([WUBRG])\}/g)].map((m) => m[1] as Color);
      return { kind: 'static', text: original, effect: { ...e, colors, coloredOnly: true } as CostModifierNode };
    }
    // Drag to the Roots: "This spell costs {2} less to cast as long as there are four or more card types among cards in your
    // graveyard." — the same as "if" (it's checked as the cost is determined, CR 601.2f).
    // Mental Modulation: "This spell costs {1} less to cast during your turn."; Closing Statement: "during your end step".
    // Discontinuity: "During your turn, this spell costs {2}{U}{U} less to cast."
    const duringAfter = /^(?:~|This spell) costs ((?:\{[^}]+\})+) (less|more) to cast during your (turn|end step)$/.exec(body);
    const duringBefore = /^During your (turn|end step), (?:~|this spell) costs ((?:\{[^}]+\})+) (less|more) to cast$/.exec(body);
    const during = duringAfter ? { sym: duringAfter[1]!, change: duringAfter[2]!, when: duringAfter[3]! } : duringBefore ? { sym: duringBefore[2]!, change: duringBefore[3]!, when: duringBefore[1]! } : null;
    if (during) {
      const a = amountOf(during.sym);
      if (!a || a.amount === 'X') return null;
      const condition = during.when === 'turn' ? { type: 'your_turn', value: true } : { type: 'step', step: 'end', yours: true };
      return { kind: 'static', text: original, effect: { type: 'cost_modifier', self: true, change: during.change as 'less' | 'more', ...a, condition } as CostModifierNode };
    }
    // Valiant Changeling: "This spell costs {1} less to cast for each creature type among creatures you control. This effect
    // can't reduce the amount of mana this spell costs by more than {5}."
    const capped = /^((?:~|This spell) costs \{\d+\} less to cast for each .+)\. This effect can't reduce the amount of mana (?:~|this spell) costs by more than \{(\d+)\}$/.exec(body);
    if (capped) {
      const inner = costModifierRule.parse(`${capped[1]}.`, `${capped[1]}.`, ctx) as StaticAbility | null;
      const e = inner?.kind === 'static' && inner.effect.type === 'cost_modifier' ? (inner.effect as CostModifierNode) : null;
      if (!e || typeof e.amount !== 'object') return null;
      return { kind: 'static', text: original, effect: { ...e, amount: { ...e.amount, atMost: Number(capped[2]) } } as CostModifierNode };
    }
    // Avatar of Woe: "If there are ten or more creature cards total in all graveyards, this spell costs {6} less to cast."
    const leadingIf = /^If ([^,]+), (?:~|this spell) costs (\{[^}]+\}) (less|more) to cast$/.exec(body);
    if (leadingIf) return costModifierRule.parse(`This spell costs ${leadingIf[2]} ${leadingIf[3]} to cast if ${leadingIf[1]}.`, original, ctx);
    const own = /^(?:~|This spell) costs ((?:\{[^}]+\})+) (less|more) to cast(?: for each (.+?)| (?:if|as long as) (.+?)|, where X is (.+?))?$/.exec(body);
    if (own) {
      const a = amountOf(own[1]!);
      if (!a) return null;
      const node: CostModifierNode = { type: 'cost_modifier', self: true, change: own[2] as 'less' | 'more', ...a };
      // "if it targets a tapped creature", "if it targets an attacking creature"
      const targets = own[4] ? /^it targets (?:a|an) (.+)$/.exec(own[4]) : null;
      if (targets) {
        const pf = parseFilter(targets[1]!, b);
        if (!pf || pf.plural || a.amount === 'X') return null;
        node.targets = { objects: pf.filter };
        return { kind: 'static', text: original, effect: node };
      }
      if (own[3]) {
        const each = parseForEach(own[3], b);
        if (!each || a.amount === 'X' || a.generic) return null;
        node.amount = { ...each, times: (each.times ?? 1) * (a.amount as number) };
      } else if (own[4]) {
        const cond = parseCondition(own[4], b);
        if (!cond) return null;
        node.condition = cond;
      } else if (own[5]) {
        const x = parseCount(own[5], b);
        if (!x || a.amount !== 'X') return null;
        node.amount = x;
      } else if (a.amount === 'X') return null;
      const ability: StaticAbility = { kind: 'static', text: original, effect: node };
      return ability;
    }
    // Killian, Ink Duelist: "Spells you cast that target a creature cost {2} less to cast." (CR 601.2f: targets first)
    // Charix: "Spells your opponents cast that target Charix cost {2} more to cast."
    // Monastery Siege: "Spells your opponents cast that target you or a permanent you control cost {2} more to cast."
    // Esior, Wardwing Familiar: "Spells your opponents cast that target one or more commanders you control cost {3} more".
    const thatTarget = /^Spells (you|your opponents) cast that target (?:(you or )?(a|an|one or more) (.+?)|(~)) cost (\{\d+\}) (less|more) to cast$/.exec(body);
    if (thatTarget) {
      thatTarget.splice(3, 1, ...[]);
      const many = /^one or more /.test(body.replace(/^Spells \w+(?: \w+)? cast that target (?:you or )?/, ''));
      const a = amountOf(thatTarget[5]!);
      const pf = a && !thatTarget[4] ? parseFilter(thatTarget[3]!, b) : null;
      if (!a || (!thatTarget[4] && (!pf || pf.plural !== many))) return null;
      if (thatTarget[2] && thatTarget[1] === 'you') return null;
      const targets: TargetsFilter = { objects: thatTarget[4] ? { isSource: true } : pf!.filter, ...(thatTarget[2] ? { you: true } : {}) };
      return { kind: 'static', text: original, effect: { type: 'cost_modifier', who: thatTarget[1] === 'you' ? 'you' : 'opponents', change: thatTarget[6] as 'less' | 'more', targets, ...a } as CostModifierNode };
    }
    // Herald's Horn, Urza's Incubator: "Creature spells you cast of the chosen type cost {1} less to cast."
    // Goblin Anarchomancer: "Each spell you cast that's red or green costs {1} less to cast."
    const thats = /^Each (?:(.+?) )?spell you cast that's (.+?) costs (\{\d+\}) (less|more) to cast$/.exec(body);
    if (thats) {
      const a = amountOf(thats[3]!);
      const pf = a ? parseFilter(`${thats[1] ? `${thats[1]} ` : ''}${thats[2]} spells`, b) : null;
      if (!a || !pf || pf.filter.zone !== 'stack') return null;
      const { zone: _z, ...filter } = pf.filter;
      return { kind: 'static', text: original, effect: { type: 'cost_modifier', who: 'you', filter, change: thats[4] as 'less' | 'more', ...a } as CostModifierNode };
    }
    // Emet-Selch: "Spells you cast from your graveyard cost {2} less to cast."; Fortune Teller's Talent: "Spells you cast from
    // anywhere other than your hand cost {2} less to cast."; Doc Aurlock: "… from your graveyard or from exile …".
    // Semblance Anvil: "Spells you cast that share a card type with the exiled card cost {2} less to cast." (imprint)
    const sharesExiled = /^Spells you cast that share a card type with the exiled card cost (\{\d+\}) less to cast$/.exec(body);
    if (sharesExiled) {
      const a = amountOf(sharesExiled[1]!);
      if (!a) return null;
      return { kind: 'static', text: original, effect: { type: 'cost_modifier', who: 'you', filter: { sharesCardTypeWithExiled: true }, change: 'less', ...a } as CostModifierNode };
    }
    // Damping Sphere: "Each spell a player casts costs {1} more to cast for each other spell that player has cast this turn."
    const others0 = /^Each spell a player casts costs (\{\d+\}) more to cast for each other spell that player has cast this turn$/.exec(body);
    if (others0) {
      const a = amountOf(others0[1]!);
      return a && typeof a.amount === 'number' ? { kind: 'static', text: original, effect: { type: 'cost_modifier', who: 'each', filter: {}, change: 'more', amount: { kind: 'spells_cast_this_turn', player: { ref: 'each_player' }, times: a.amount } } as CostModifierNode } : null;
    }
    // Aven Interrupter: "Spells your opponents cast from graveyards or from exile cost {2} more to cast."
    const fromZone =
      /^Spells (you|your opponents) cast from (your graveyard|graveyards|exile|(?:your graveyard|graveyards) or from exile|anywhere other than (?:your hand|their hands)) cost (\{\d+\}) (less|more) to cast$/.exec(body);
    if (fromZone && (fromZone[1] === 'you' ? !/their hands|^graveyards/.test(fromZone[2]!) : !/\byour\b/.test(fromZone[2]!))) {
      const a = amountOf(fromZone[3]!);
      if (!a) return null;
      const where = fromZone[2]!;
      const zones = /^anywhere other/.test(where) ? undefined : where === 'exile' ? ['exile'] : / or from exile$/.test(where) ? ['graveyard', 'exile'] : ['graveyard'];
      const who = fromZone[1] === 'you' ? 'you' : 'opponents';
      const node: CostModifierNode = { type: 'cost_modifier', who, change: fromZone[4] as 'less' | 'more', ...a, ...(zones ? { castFrom: zones as ('graveyard' | 'exile')[] } : { notFromHand: true }) };
      return { kind: 'static', text: original, effect: node };
    }
    // Conduit of Ruin: "The first creature spell you cast each turn costs {2} less to cast."
    // Defense Grid: "Each spell costs {3} more to cast except during its controller's turn."
    const grid = /^Each spell costs (\{\d+\}) more to cast except during its controller's turn$/.exec(body);
    if (grid) {
      const a = amountOf(grid[1]!);
      if (!a) return null;
      return { kind: 'static', text: original, effect: { type: 'cost_modifier', who: 'each', filter: {}, change: 'more', exceptCastersTurn: true, ...a } as CostModifierNode };
    }
    // Alisaie Leveilleur: "The second spell you cast each turn costs {2} less to cast."
    // Eluge, the Shoreless Sea: "The first instant or sorcery spell you cast each turn costs {U} (or {1}) less to cast for each
    // land you control with a flood counter on it." — the "(or {1})" is gone by here (read as reminder text); a colored
    // reduction takes generic mana when there's none of that color left, as the engine does.
    const firstEach = /^The (first|second) ((?:[a-z]+ )*)spell you cast each turn costs (\{\d+\}|\{[WUBRG]\}) less to cast( for each (.+))?$/.exec(body);
    if (firstEach && (!/\{[WUBRG]\}/.test(firstEach[3]!) || firstEach[4])) {
      const a = amountOf(firstEach[3]!);
      const pf = firstEach[2] ? parseFilter(`${firstEach[2]}spells`, b) : null;
      if (!a || (firstEach[2] && !pf)) return null;
      const { zone: _z, ...filter } = pf?.filter ?? {};
      const each = firstEach[5] ? parseForEach(firstEach[5], b) : null;
      if (firstEach[5] && (!each || typeof a.amount !== 'number')) return null;
      const amount = each ? { amount: { ...each, times: (each.times ?? 1) * (a.amount as number) } } : {};
      return { kind: 'static', text: original, effect: { type: 'cost_modifier', who: 'you', filter, change: 'less', firstEachTurn: true, ...(firstEach[1] === 'second' ? { nthEachTurn: 2 } : {}), ...a, ...amount } as CostModifierNode };
    }
    // Herald's Horn, Goreclaw: "Creature spells you cast of the chosen type / with power 4 or greater cost {1} less to cast."
    // Temur Battlecrier: "During your turn, spells you cast cost {1} less to cast for each creature you control with power
    // 4 or greater."; Animar: "Creature spells you cast cost {1} less to cast for each +1/+1 counter on Animar."
    let rest = body;
    const duringYours = /^During your turn, /.test(rest);
    if (duringYours) rest = rest.replace(/^During your turn, /, '').replace(/^\w/, (c) => c.toUpperCase());
    const perEach = / to cast for each (.+)$/.exec(rest);
    if (perEach) rest = `${rest.slice(0, perEach.index)} to cast`;
    // Golden-Tail Trainer: "Aura and Equipment spells you cast cost {X} less to cast, where X is this creature's power.";
    // Ezzaroot Channeler: "… where X is the amount of life you gained this turn."
    const whereX = !perEach ? / cost \{X\} less to cast, where X is (.+)$/.exec(rest) : null;
    if (whereX) rest = `${rest.slice(0, whereX.index)} cost {1} less to cast`;
    // Paladin Class: "Spells your opponents cast during your turn cost {1} more to cast."
    const theirsDuringYours = /^Spells your opponents cast during your turn cost /.test(rest);
    if (theirsDuringYours) rest = rest.replace(/ during your turn cost /, ' cost ');
    // Morophon: "Spells of the chosen type you cast" — the same as "Spells you cast of the chosen type".
    rest = rest.replace(/^((?:[A-Z][a-z]+ )?[Ss]pells) of the chosen type you cast /, '$1 you cast of the chosen type ');
    // Warden of Evos Isle: "Creature spells with flying you cast cost {1} less to cast." — the quality before "you cast".
    // Cunning Nightbonder: "Spells with flash you cast cost {1} less to cast".
    rest = rest.replace(/^(.*?\bspells) (with (?:flying|trample|haste|vigilance|deathtouch|lifelink|reach|menace|defender|flash)) (you cast) /i, '$1 $3 $2 ');
    const others = /^(.*?)\b(?:spells?) (?:(you|your opponents|each opponent) casts? )?((?:of the chosen type|with the chosen name|with power \d+ or greater|with mana value \d+ or greater|with (?:flying|trample|haste|vigilance|deathtouch|lifelink|reach|menace|defender|flash)|that share a creature type with (?:this creature|~)) )?costs? (\{[^}]+\}) (less|more) to cast$/i.exec(rest);
    if (others && (duringYours || perEach) && others[2] !== 'you') return null;
    if (others) {
      const suffix = others[3] ? ` ${others[3].trim()}` : '';
      others.splice(3, 1);
      const chosenType = false;
      const a = amountOf(others[3]!);
      if (!a || a.amount === 'X') return null;
      // The Ur-Dragon: "other Dragon spells you cast" — not this card (cast from the command zone).
      const otherSpells = /^Other /i.test(others[1]!.trim());
      const adjectives = others[1]!.trim().replace(/^Other /i, '').replace(/ and /g, ' or ');
      let filter: ObjectFilter = {};
      if ((adjectives && !/^Spells?$/i.test(adjectives)) || suffix) {
        // "Aura and Equipment spells": a subtype keeps its capital (The Destined Warrior: "Cleric, Rogue, Warrior, and Wizard").
        const first = adjectives.split(/[ ,]/)[0]!;
        const words = isSubtype(first) ? adjectives : adjectives.replace(/^\w/, (c) => c.toLowerCase());
        const pf = parseFilter(`${adjectives && !/^Spells?$/i.test(adjectives) ? `${words} ` : ''}spells${suffix}`, b);
        if (!pf) return null;
        const { zone: _z, ...rest } = pf.filter;
        filter = rest;
      }
      if (chosenType) filter.chosenType = true;
      if (otherSpells) filter.other = true;
      const who = !others[2] ? 'each' : others[2] === 'you' ? 'you' : 'opponents';
      const node: CostModifierNode = { type: 'cost_modifier', who, filter, change: others[4]!.toLowerCase() as 'less' | 'more', ...a };
      if (perEach) {
        const each = parseForEach(perEach[1]!, b);
        if (!each || typeof a.amount !== 'number') return null;
        node.amount = { ...each, times: (each.times ?? 1) * a.amount };
      }
      if (whereX) {
        const x = parseCount(whereX[1]!, b);
        if (!x || x.kind === 'x') return null;
        node.amount = x;
      }
      if (duringYours || theirsDuringYours) node.condition = { type: 'your_turn', value: true };
      const ability: StaticAbility = { kind: 'static', text: original, effect: node };
      return ability;
    }
    return null;
  },
};

/** "twice that many", "that many plus one", "double that damage", "triple that damage". */
function quantityOp(text: string): { op: 'double' | 'triple' | 'plus' | 'half'; n?: number } | null {
  if (/^(?:twice that (?:many|much)|double that)/.test(text)) return { op: 'double' };
  if (/^half that many/.test(text)) return { op: 'half' };
  if (/^(?:triple that|three times that (?:many|much))/.test(text)) return { op: 'triple' };
  const plus = /^that (?:many|much)(?: \w+)? plus (\w+)/.exec(text);
  const n = plus ? parseAmount(plus[1]!) : null;
  return typeof n === 'number' ? { op: 'plus', n } : null;
}

/**
 * CR 614.1a: replacement effects that change an amount — life gained, tokens created, counters put on
 * something, damage dealt ("If you would gain life, you gain twice that much life instead.").
 */
export const quantityReplacementRule: GrammarRule = {
  id: 'replace_quantity',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    if (!env) return null;
    const b = new Binder(env);
    const make = (node: Omit<QuantityReplacementNode, 'type'>): StaticAbility => ({ kind: 'static', text: original, effect: { type: 'replace_quantity', ...node } });
    // The Water Crystal: "If an opponent would mill one or more cards, they mill that many cards plus four instead."
    const mill = /^If (an opponent|a player|you) would mill one or more cards, (?:they|that player|you) mill (.+?) instead\.$/.exec(line);
    if (mill) {
      const op = quantityOp(mill[2]!);
      return op ? make({ event: 'mill', who: mill[1] === 'you' ? 'you' : mill[1] === 'a player' ? 'each' : 'opponents', ...op }) : null;
    }
    // Twinning Staff: "If you would copy a spell one or more times, instead copy it that many times plus an additional time. You
    // may choose new targets for the additional copy."
    if (/^If you would copy a spell one or more times, instead copy it that many times plus an additional time\. You may choose new targets for the additional copy\.$/.test(line)) {
      return make({ event: 'copies', who: 'you', op: 'plus', n: 1, newTargetsForExtra: true });
    }
    // Tekuthal, Inquiry Dominus: "If you would proliferate, proliferate twice instead."
    if (/^If you would proliferate, proliferate twice instead\.$/.test(line)) return make({ event: 'proliferate', who: 'you', op: 'double' });
    // When it applies, where the card says: "… while you have 5 or less life", "… during your turn" — a condition like any
    // other static ability's (the engine checks it as the event would happen).
    const when = (words: string | undefined): { condition?: ConditionNode } | null => {
      if (!words) return {};
      if (words === 'during your turn') return { condition: { type: 'your_turn', value: true } };
      const condition = parseCondition(words.replace(/^while /, ''), b.clone());
      return condition ? { condition } : null;
    };
    // Bloodletter of Aclazotz: "If an opponent would lose life during your turn, they lose twice that much life instead."
    const lose = /^If (an opponent|a player) would lose life(?: (during your turn|while .+?))?, (?:they|that player) loses? (.+?) instead\.$/.exec(line);
    if (lose) {
      const op = quantityOp(lose[3]!);
      const cond = when(lose[2]);
      return op && cond && /\blife\b/.test(lose[3]!) ? make({ event: 'lose_life', who: lose[1] === 'a player' ? 'each' : 'opponents', ...op, ...cond }) : null;
    }
    // Phial of Galadriel: "If you would gain life while you have 5 or less life, you gain twice that much life instead."
    const life = /^If you would gain life(?: (during your turn|while .+?))?, you gain (.+?) instead\.$/.exec(line);
    if (life) {
      const op = quantityOp(life[2]!);
      const cond = when(life[1]);
      return op && cond && /\blife\b/.test(life[2]!) ? make({ event: 'gain_life', who: 'you', ...op, ...cond }) : null;
    }
    // Peregrin Took, Xorn, Chatterfang: "… those tokens plus an additional Food token are created instead."
    const plusToken =
      /^If one or more (?:(.+?) )?tokens would be created under your control, those tokens plus (an additional|that many|an?) (.+?) (?:are created|is created) instead\.$/.exec(line) ??
      /^If you would create one or more (?:(.+?) )?tokens, instead create those tokens plus (an additional|that many|an?) (.+?)\.$/.exec(line);
    if (plusToken) {
      const made = parseEffectText(`Create ${plusToken[2] === 'that many' ? 'a' : 'a'} ${plusToken[3]!.replace(/tokens$/, 'token')}.`.replace(/ a ([AEIOU])/, ' an $1'), new Binder(env));
      const token = made?.length === 1 && made[0]!.type === 'create_token' && made[0]!.amount === 1 ? (made[0]!.token as FaceDef | undefined) : undefined;
      if (!token) return null;
      let tokenFilter: ObjectFilter | undefined;
      if (plusToken[1]) {
        const pf = parseFilter(`${plusToken[1]} tokens`, b);
        if (!pf || !pf.plural) return null;
        const { token: _t, ...f } = pf.filter;
        tokenFilter = f;
      }
      return make({ event: 'tokens', who: 'you', op: 'extra', extra: { token, ...(plusToken[2] === 'that many' ? { thatMany: true as const } : {}) }, ...(tokenFilter ? { tokenFilter } : {}) });
    }
    // Divine Visitation: "If one or more creature tokens would be created under your control, that many 4/4 white Angel creature
    // tokens with flying and vigilance are created instead." (CR 614.1a)
    const swapToken = /^If one or more (creature) tokens would be created under your control, that many (.+?) tokens (.*?)are created instead\.$/.exec(line);
    if (swapToken) {
      const made = parseEffectText(`Create a ${swapToken[2]} token${swapToken[3] ? ` ${swapToken[3].trim()}` : ''}.`, new Binder(env));
      const token = made?.length === 1 && made[0]!.type === 'create_token' && made[0]!.amount === 1 && !made[0]!.tapped ? (made[0]!.token as FaceDef | undefined) : undefined;
      if (!token || !token.types.includes('Creature')) return null;
      return make({ event: 'tokens', who: 'you', op: 'swap', extra: { token }, tokenFilter: { types: ['Creature'] } });
    }
    // Teferi's Ageless Insight: "If you would draw a card except the first one you draw in each of your draw steps, draw
    // two cards instead."; Thought Reflection: "If you would draw a card, draw two cards instead."
    // Phial of Galadriel: "If you would draw a card while you have no cards in hand, draw two cards instead."
    const drawTwo = /^If you would draw a card(?: (except the first one you draw in each of your draw steps|while .+?))?, draw two cards instead\.$/.exec(line);
    if (drawTwo) {
      const cond = drawTwo[1]?.startsWith('while ') ? when(drawTwo[1]) : {};
      return cond ? { kind: 'static', text: original, effect: { type: 'draw_replacement', ...(drawTwo[1]?.startsWith('except') ? { exceptFirst: true } : {}), ...cond } } : null;
    }
    // Notion Thief: "If an opponent would draw a card except the first one they draw in each of their draw steps, instead that
    // player skips that draw and you draw a card."
    if (/^If an opponent would draw a card except the first one they draw in each of their draw steps, instead that player skips that draw and you draw a card\.$/.test(line)) {
      return { kind: 'static', text: original, effect: { type: 'draw_replacement', exceptFirst: true, steal: true } };
    }
    // Laboratory Maniac, Jace, Wielder of Mysteries
    if (/^If you would draw a card while your library has no cards in it, you win the game instead\.$/.test(line)) return { kind: 'static', text: original, effect: { type: 'draw_replacement', emptyWin: true } };
    // Doubling Season: "If an effect would put one or more counters on a permanent you control, it puts twice that many
    // of those counters on that permanent instead."
    const effectPuts = /^If an effect would put one or more (?:(\S+) )?counters on (.+?), it puts (.+?) of those counters on (?:that \w+|it) instead\.$/.exec(line);
    if (effectPuts) {
      const op = quantityOp(effectPuts[3]!);
      const pf = parseFilter(effectPuts[2]!.replace(/^(?:a|an) /, ''), b);
      return op && pf && !pf.plural ? make({ event: 'counters', ...(effectPuts[1] ? { counter: effectPuts[1] } : {}), filter: pf.filter, ...op, effectOnly: true }) : null;
    }
    // Ojer Taq: "If one or more creature tokens would be created under your control, three times that many of those tokens
    // are created instead."
    const someTokens = /^If one or more (artifact|creature|Treasure|Food|Clue) tokens would be created under your control, (.+?) of those tokens are created instead\.$/.exec(line);
    if (someTokens) {
      const op = quantityOp(someTokens[2]!);
      const word = someTokens[1]!;
      const tokenFilter: ObjectFilter = /^[a-z]/.test(word) ? { types: [word.replace(/^\w/, (c) => c.toUpperCase())] } : { subtypes: [word] };
      return op ? make({ event: 'tokens', who: 'you', ...op, tokenFilter }) : null;
    }
    const tokens =
      /^If (?:one or more|an effect would create one or more) tokens would be created under your control, (.+?) of those tokens are created instead\.$/.exec(line) ??
      /^If an effect would create one or more tokens under your control, it creates (.+?) of those tokens instead\.$/.exec(line) ??
      /^If you would create one or more tokens, create (.+?) of those tokens instead\.$/.exec(line);
    if (tokens) {
      const op = quantityOp(tokens[1]!);
      return op ? make({ event: 'tokens', who: 'you', ...op }) : null;
    }
    // Academy Manufactor: "If you would create a Clue, Food, or Treasure token, instead create one of each."
    if (/^If you would create a Clue, Food, or Treasure token, instead create one of each\.$/.test(line)) {
      const faces = ['Clue', 'Food', 'Treasure'].map((kind) => {
        const made = parseEffectText(`Create a ${kind} token.`, new Binder(env));
        return made?.length === 1 && made[0]!.type === 'create_token' ? (made[0]!.token as FaceDef | undefined) : undefined;
      });
      if (faces.some((f) => !f)) return null;
      return { kind: 'static', text: original, effect: { type: 'token_one_of_each', tokens: faces } };
    }
    // Primal Vigor: "If one or more tokens would be created, twice that many of those tokens are created instead." — anyone's.
    const anyTokens = /^If one or more tokens would be created, (.+?) of those tokens are created instead\.$/.exec(line);
    if (anyTokens) {
      const op = quantityOp(anyTokens[1]!);
      return op ? make({ event: 'tokens', who: 'each', ...op }) : null;
    }
    // Winding Constrictor: "If you would get one or more counters, you get that many plus one of each of those kinds of counters
    // instead." — counters on that player, whoever puts them.
    const getCounters = /^If you would get one or more counters, you get (.+?) of each of those kinds of counters instead\.$/.exec(line);
    if (getCounters) {
      const op = quantityOp(getCounters[1]!);
      return op ? make({ event: 'counters', ...op, players: 'you', onlyPlayers: true }) : null;
    }
    // Winding Constrictor: "If one or more counters would be put on an artifact or creature you control, that many plus one of
    // each of those kinds of counters are put on that permanent instead."
    // Mauhúr, Uruk-hai Captain: "on an Army, Goblin, or Orc you control, …" — the list keeps its commas.
    const anyKind = /^If one or more counters would be put on (.+), ((?:that many|twice that many|three times that many)[^,]*?) of each of those kinds of counters are put on (?:it|that \w+) instead\.$/.exec(line);
    if (anyKind) {
      const op = quantityOp(anyKind[2]!);
      const pf = parseFilter(anyKind[1]!.replace(/^(?:a|an) /, ''), b);
      return op && pf && !pf.plural ? make({ event: 'counters', filter: pf.filter, ...op }) : null;
    }
    const counters = /^If one or more (\S+) counters would be put on (.+), ((?:that many|twice that many|three times that many)[^,]*?) \S+ counters are put on (?:it|that \w+) instead\.$/.exec(line);
    if (counters) {
      const op = quantityOp(counters[3]!);
      // Mowu, Loyal Companion: "… would be put on Mowu, that many plus one +1/+1 counters are put on it instead." — this one,
      // whoever puts them.
      if (counters[2] === '~') return op ? make({ event: 'counters', who: 'each', counter: counters[1]!, filter: { isSource: true }, ...op }) : null;
      // Benevolent Hydra: "on another creature you control".
      const pf = parseFilter(counters[2]!.replace(/^(?:a|an|another) /, ''), b);
      if (pf && /^another /.test(counters[2]!)) pf.filter.other = true;
      return op && pf && !pf.plural ? make({ event: 'counters', counter: counters[1]!, filter: pf.filter, ...op }) : null;
    }
    // Vorinclex, Monstrous Raider: "If an opponent would put one or more counters on a permanent or player, they put half that
    // many of each of those kinds of counters on that permanent or player instead, rounded down."
    const put =
      /^If (you) would put one or more (?:(\S+) )?counters on (.+?), put (.+?) (?:of each of those kinds of counters|\S+ counters) on (?:that \w+(?: or \w+)?|it) instead\.$/.exec(line) ??
      /^If (an opponent) would put one or more (?:(\S+) )?counters on (.+?), they put (half that many) of each of those kinds of counters on that permanent or player instead, rounded down\.$/.exec(line);
    if (put) {
      const op = quantityOp(put[4]!);
      let target = put[3]!.replace(/^(?:a|an) /, '');
      // Lae'zel, Vlaakith's Champion: "on a creature or planeswalker you control or on yourself".
      const onYou = / or on yourself$/.test(target);
      if (onYou) target = target.replace(/ or on yourself$/, '');
      const anyPlayer = target === 'permanent or player';
      const pf = anyPlayer ? { filter: {}, plural: false } : parseFilter(target, b);
      if (!op || !pf || pf.plural || (op.op === 'half' && !anyPlayer)) return null;
      return make({ event: 'counters', who: put[1] === 'you' ? 'you' : 'opponents', ...(put[2] ? { counter: put[2] } : {}), filter: pf.filter, ...op, ...(anyPlayer ? { players: 'any' as const } : onYou ? { players: 'you' as const } : {}) });
    }
    // The Sound of Drums: "If enchanted creature would deal combat damage to a permanent or player, it deals double that
    // damage instead."; Mjölnir: "Double all damage equipped creature would deal."
    const attachedDmg =
      /^If (equipped|enchanted) creature would deal (combat )?damage to a permanent or player, it deals (double|triple) that damage instead\.$/.exec(line) ??
      /^(Double|Triple)() all (combat )?damage (equipped|enchanted) creature would deal\.$/.exec(line);
    if (attachedDmg) {
      const word = attachedDmg[3] === 'double' || attachedDmg[3] === 'triple' ? attachedDmg[3] : attachedDmg[1]!.toLowerCase();
      const combatOnly = attachedDmg[3] === 'double' || attachedDmg[3] === 'triple' ? Boolean(attachedDmg[2]) : Boolean(attachedDmg[3]);
      return make({ event: 'damage', op: word as 'double' | 'triple', damage: { by: { sourceAttachedTo: true }, ...(combatOnly ? { combat: true } : {}) } });
    }
    // Gratuitous Violence: "If a creature you control would deal damage …"
    // Gisela, Blade of Goldnight: "… that source deals double that damage to that player or permanent instead."
    const damage = /^If (a|an|another) (.*?)(?:source|(creature))( you control)? would deal (noncombat )?damage to (a permanent or player|an opponent or a permanent an opponent controls|the chosen player or a permanent they control|any target|an opponent), (?:it|that source) deals (.+?) (?:to that (?:permanent or player|player or permanent|player) )?instead\.$/.exec(line);
    if (damage) {
      const creature = Boolean(damage.splice(3, 1)[0]);
      const op = quantityOp(damage[6]!);
      if (!op) return null;
      const filter: ObjectFilter = creature ? { types: ['Creature'] } : {};
      const adjective = damage[2]!.trim();
      if (adjective) {
        // Mechanized Warfare: "a red or artifact source you control" — either.
        // Pyromancer's Swath: "an instant or sorcery source you control".
        const each = adjective.replace(/^(?:an? )/, '').split(' or ').map((w): ObjectFilter | null => (COLOR_WORDS[w] ? { colors: [COLOR_WORDS[w]!] } : w === 'artifact' || w === 'instant' || w === 'sorcery' ? { types: [w.replace(/^\w/, (c) => c.toUpperCase())] } : null));
        if (each.some((f) => !f)) return null;
        if (each.length === 1) Object.assign(filter, each[0]);
        else filter.anyOf = each as ObjectFilter[];
      }
      if (damage[1] === 'another') filter.other = true;
      if (damage[3]) filter.controller = 'you';
      const to = damage[5]!;
      const which: DamageFilter = {
        ...(Object.keys(filter).length ? { by: filter } : {}),
        ...(damage[4] ? { combat: false } : {}),
        // "an opponent or a permanent an opponent controls"; Sawhorn Nemesis: "the chosen player or a permanent they
        // control"; Fiendish Duo: "an opponent" — the player, not their permanents.
        ...(to.startsWith('an opponent') ? { players: 'opponents' as const } : to.startsWith('the chosen player') ? { players: 'chosen' as const } : {}),
        ...(to === 'an opponent or a permanent an opponent controls' || to.startsWith('the chosen player') ? { objects: 'theirs' as const } : {}),
      };
      // (Any source, anyone: nothing to say about which damage.)
      return make({ event: 'damage', ...op, ...(Object.keys(which).length ? { damage: which } : {}) });
    }
    // Charging Tuskodon: "If this creature would deal combat damage to a player, it deals double that damage to that player
    // instead."
    const selfToPlayer = /^If (?:~|this creature) would deal (combat )?damage to a player, it deals (double|triple) that damage to that player instead\.$/.exec(line);
    if (selfToPlayer) return make({ event: 'damage', op: selfToPlayer[2] as 'double' | 'triple', damage: { by: { isSource: true }, players: 'each', ...(selfToPlayer[1] ? { combat: true } : {}) } });
    // Goldnight Castigator: "If a source would deal damage to you, it deals double that damage to you instead." / "… to this
    // creature …".
    const toYouOrSelf = /^If a source would deal damage to (you|~), it deals (double|triple) that damage to \1 instead\.$/.exec(line);
    if (toYouOrSelf) return make({ event: 'damage', op: toYouOrSelf[2] as 'double' | 'triple', damage: toYouOrSelf[1] === 'you' ? { players: 'you' } : { objects: { isSource: true } } });
    // Curse of Bloodletting: "If a source would deal damage to enchanted player, it deals double that damage to that player instead."
    const curse = /^If a source would deal damage to enchanted player, it deals (double|triple) that damage to that player instead\.$/.exec(line);
    if (curse && /\bAura\b/.test(env.typeLine)) return make({ event: 'damage', op: curse[1] as 'double' | 'triple', damage: { players: 'enchanted' } });
    // Uncivil Unrest: "If a creature you control with a +1/+1 counter on it would deal damage to a permanent or player, it
    // deals double that damage instead." — any description of the source.
    const described = /^If (a|an|another) (.+?) would deal (noncombat )?damage to (a permanent or player|any target), it deals (double|triple) that damage instead\.$/.exec(line);
    if (described) {
      const op = quantityOp(`${described[5]} that damage`);
      const pf = parseFilter(described[2]!, b);
      if (!op || !pf || pf.plural || pf.filter.zone) return null;
      if (described[1] === 'another') pf.filter.other = true;
      return make({ event: 'damage', ...op, damage: { by: pf.filter, ...(described[3] ? { combat: false } : {}) } });
    }
    return null;
  },
};

/**
 * CR 615.1a: static prevention — "Prevent all combat damage that would be dealt to attacking creatures you control."
 * (Dolmen Gate), "Prevent all damage that would be dealt to you." (Glacial Chasm), "Prevent all noncombat damage that
 * would be dealt to you and other permanents you control." (The Wanderer), "… to and dealt by this creature" (Fog Bank).
 */
export const staticPreventionRule: GrammarRule = {
  id: 'static_prevention',
  parse(line, original, ctx) {
    // Temple Altisaur: "If a source would deal damage to another Dinosaur you control, prevent all but 1 of that damage."
    const allBut = /^(If a source would deal damage to .+?), prevent all but (\w+) of that damage\.$/.exec(line);
    if (allBut) {
      const n = parseAmount(allBut[2]!);
      const r = typeof n === 'number' ? staticPreventionRule.parse(`${allBut[1]}, prevent that damage.`, original, ctx) : null;
      const e = r && 'effect' in r ? (r.effect as StaticPreventionNode) : null;
      if (!e || e.type !== 'prevent_damage' || e.then) return null;
      e.allBut = n as number;
      return r;
    }
    const env = envOf(ctx);
    if (!env || /\b(?:Instant|Sorcery)\b/.test(env.typeLine)) return null;
    // Guardian Naga: "During your turn, prevent all damage that would be dealt to this creature." — the same as "… during
    // your turn" after it.
    line = line.replace(/^During your turn, prevent (all (?:combat |noncombat )?damage that would be dealt [^.]+)\.$/, 'Prevent $1 during your turn.');
    // Gisela, Blade of Goldnight: "If a source would deal damage to you or a permanent you control, prevent half that
    // damage, rounded up."
    const half = /^If a source would deal damage to (you or a permanent you control|you|a permanent you control), prevent half that damage, rounded up\.$/.exec(line);
    if (half) {
      const damage: DamageFilter = { ...(half[1]!.startsWith('you') ? { players: 'you' as const } : {}), ...(half[1]!.includes('permanent') ? { objects: { controller: 'you' as const } } : {}) };
      const node: StaticPreventionNode = { type: 'prevent_damage', damage, half: 'up' };
      return { kind: 'static', text: original, effect: node } as StaticAbility;
    }
    // Orbs of Warding: "If a creature would deal damage to you, prevent 1 of that damage."; Sphere of Law: "If a red source
    // would deal damage to you, prevent 2 of that damage."; Thunderstaff: "As long as this artifact is untapped, if a creature
    // would deal combat damage to you, prevent 1 of that damage." (CR 615.7)
    const some = /^(?:As long as (.+?), i|I)f (a source|a source an opponent controls|an? (?:white|blue|black|red|green) source|a creature|an artifact) would deal (combat )?damage to (you or a permanent you control|you or a creature you control|you|a planeswalker you control|equipped creature|enchanted creature|an? [A-Z][a-z]+ creature you control), prevent (\d+) of that damage\.$/.exec(line);
    if (some) {
      const b = new Binder(env);
      const condition = some[1] ? parseCondition(some[1], b) : undefined;
      if (condition === null) return null;
      const colorOf = /^an? (white|blue|black|red|green) source$/.exec(some[2]!);
      const from: ObjectFilter | undefined =
        some[2] === 'a source an opponent controls' ? { controller: 'opponent' } : colorOf ? { colors: [COLOR_WORDS[colorOf[1]!]!] } : some[2] === 'a creature' ? { types: ['Creature'] } : some[2] === 'an artifact' ? { types: ['Artifact'] } : undefined;
      const to = some[4]!;
      const kind = /^an? ([A-Z][a-z]+) creature you control$/.exec(to);
      const objects: ObjectFilter | undefined =
        to === 'you or a permanent you control'
          ? { controller: 'you' }
          : to === 'you or a creature you control'
            ? { controller: 'you', types: ['Creature'] }
            : to === 'a planeswalker you control'
              ? { controller: 'you', types: ['Planeswalker'] }
              : kind
                ? { controller: 'you', types: ['Creature'], subtypes: [kind[1]!] }
                : /^(?:equipped|enchanted) creature$/.test(to)
                  ? { sourceAttachedTo: true }
                  : undefined;
      const node: StaticPreventionNode = {
        type: 'prevent_damage',
        damage: { ...(from ? { by: from } : {}), ...(to.startsWith('you') ? { players: 'you' as const } : {}), ...(objects ? { objects } : {}), ...(some[3] ? { combat: true } : {}) },
        amount: Number(some[5]),
        ...(condition ? { condition } : {}),
      };
      if (kind && !isSubtype(kind[1]!)) return null;
      return { kind: 'static', text: original, effect: node } as StaticAbility;
    }
    // Opposition Agent (CR 722): "You control your opponents while they're searching their libraries." / "While an opponent
    // is searching their library, they exile each card they find. You may play those cards for as long as they remain
    // exiled, and you may spend mana as though it were mana of any color to cast them."
    if (line === "You control your opponents while they're searching their libraries.") return { kind: 'static', text: original, effect: { type: 'search_control' } } as StaticAbility;
    if (line === 'While an opponent is searching their library, they exile each card they find. You may play those cards for as long as they remain exiled, and you may spend mana as though it were mana of any color to cast them.') {
      return { kind: 'static', text: original, effect: { type: 'search_exile' } } as StaticAbility;
    }
    // CR 615.5: a prevention effect with an additional effect right after it. "If damage would be dealt to Anti-Venom,
    // prevent that damage and put that many +1/+1 counters on him."; "If damage would be dealt to this creature while it
    // has a +1/+1 counter on it, prevent that damage and remove a +1/+1 counter from this creature." (Undergrowth
    // Champion); "If a source you control would deal damage to an opponent, prevent that damage and each opponent mills
    // that many cards." (The Mindskinner); "If damage would be dealt to you, prevent that damage and mill twice that many
    // cards." (Angel of Suffering); "If a creature would deal combat damage to this creature, prevent that damage and put
    // a +1/+1 counter on this creature." (Ironscale Hydra); "If equipped creature would be dealt damage, …" (Panther Habit).
    const pm = /^If (.+?), prevent that damage(?:(?: and|\.) ([^.]+?))?\.$/.exec(line);
    if (pm && !/^(?:(?:non)?combat )?damage would be dealt to (?:another|an?) /.test(pm[1]!)) {
      let head = pm[1]!;
      const b = new Binder(env);
      b.it = { ref: 'self' };
      // "that many": the damage prevented.
      b.eventAmount = true;
      let condition: ConditionNode | undefined;
      const whileAt = / while (.+)$/.exec(head);
      if (whileAt) {
        const c = parseCondition(whileAt[1]!, b);
        if (!c) return null;
        condition = c;
        head = head.slice(0, whileAt.index);
      }
      const damage: DamageFilter = {};
      const node: StaticPreventionNode = { type: 'prevent_damage', damage, ...(condition ? { condition } : {}) };
      let who: string | undefined;
      let h: RegExpExecArray | null;
      // Purity: "If noncombat damage would be dealt to you, prevent that damage."
      if ((h = /^(noncombat |combat )?damage would be dealt to (.+)$/.exec(head))) {
        who = h[2];
        if (h[1]) damage.combat = h[1].trim() === 'combat';
      } else if ((h = /^(.+?) would be dealt damage$/.exec(head))) who = h[1];
      else if ((h = /^a source would deal (\w+) or less damage to (.+)$/.exec(head))) {
        // Callous Giant: "If a source would deal 3 or less damage to this creature".
        const n = parseAmount(h[1]!);
        if (typeof n !== 'number') return null;
        node.atMost = n;
        node.eachSource = true;
        who = h[2];
      } else if ((h = /^a source( you control)? would deal damage to (.+)$/.exec(head))) {
        if (h[1]) damage.by = { controller: 'you' };
        node.eachSource = true;
        who = h[2];
      } else if ((h = /^a creature would deal (combat )?damage to (.+)$/.exec(head))) {
        damage.by = { types: ['Creature'] };
        node.eachSource = true;
        if (h[1]) damage.combat = true;
        who = h[2];
      }
      if (!who) return null;
      if (who === 'you') damage.players = 'you';
      // The Mindskinner: "damage to an opponent" — a player, not their permanents.
      else if (who === 'an opponent') damage.players = 'opponents';
      else if (/^(?:~|this creature|this permanent|him|her)$/.test(who)) damage.objects = { isSource: true };
      else if (/^(?:equipped|enchanted) creature$/.test(who)) {
        // Panther Habit: "If equipped creature would be dealt damage" — what this is attached to.
        damage.objects = { sourceAttachedTo: true };
        b.it = { ref: 'trigger_object' };
      } else if (/^(?:another|other) /.test(who) && / you control$/.test(who)) {
        // Temple Altisaur: "another Dinosaur you control" — each other one.
        const pf = parseFilter(who.replace(/^(?:another|other) /, ''), b);
        if (!pf || pf.filter.zone || pf.filter.controller !== 'you') return null;
        damage.objects = { ...pf.filter, other: true };
      } else return null;
      if (pm[2]) {
        const follow = pm[2]
          .replace(/^[Pp]ut an? ([+-]1\/[+-]1) counter on (this creature|~) for each 1 damage prevented this way$/, 'put that many $1 counters on $2')
          .replace(/^([a-z])/, (c) => c.toUpperCase());
        const effects = andThen(follow, b);
        if (!effects) return null;
        node.then = effects;
      }
      return { kind: 'static', text: original, effect: node } as StaticAbility;
    }
    // Vigor: "If damage would be dealt to another creature you control, prevent that damage. Put a +1/+1 counter on that
    // creature for each 1 damage prevented this way." (CR 615.5: the counters right after)
    const vigor = /^If damage would be dealt to (.+?), prevent that damage\. Put an? \+1\/\+1 counter on that creature for each 1 damage prevented this way\.$/.exec(line);
    if (vigor) {
      const other = /^another /.test(vigor[1]!);
      const pf = parseFilter(vigor[1]!.replace(/^(?:a|an|another) /, ''), new Binder(env));
      if (!pf || pf.filter.zone || !(pf.filter.types ?? []).includes('Creature')) return null;
      if (other) pf.filter.other = true;
      const node: StaticPreventionNode = { type: 'prevent_damage', damage: { objects: pf.filter }, then: [{ type: 'add_counters', what: { ref: 'trigger_object' }, counter: '+1/+1', amount: { kind: 'event' } }] };
      return { kind: 'static', text: original, effect: node } as StaticAbility;
    }
    // CR 615.12: Frenzied Baloth: "Combat damage can't be prevented."; "Damage can't be prevented."
    const cant = /^(Combat damage|Damage) can't be prevented\.$/.exec(line);
    if (cant) return { kind: 'static', text: original, effect: { type: 'unpreventable', ...(cant[1] === 'Combat damage' ? { damage: { combat: true } } : {}) } } as StaticAbility;
    // Questing Beast: "Combat damage that would be dealt by creatures you control can't be prevented."
    const by = /^(Combat damage|Damage) that would be dealt by (.+?) can't be prevented\.$/.exec(line);
    if (by && env) {
      const pf = parseFilter(by[2]!, new Binder(env));
      if (pf?.plural && !pf.filter.zone) return { kind: 'static', text: original, effect: { type: 'unpreventable', damage: { by: pf.filter, ...(by[1] === 'Combat damage' ? { combat: true } : {}) } } } as StaticAbility;
    }
    // Energy Field: "Prevent all damage that would be dealt to you by sources you don't control."
    // Wall of Vapor: "Prevent all damage that would be dealt to this creature by creatures it's blocking."; Armored Transport:
    // "… combat damage … by creatures blocking it."
    // Desert Nomads: "Prevent all damage that would be dealt to this creature by Deserts."; Wall of Putrid Flesh: "… by
    // enchanted creatures"; Argothian Treefolk: "… by artifact sources" — any source of that kind (a spell too).
    const bySelf = env ? /^Prevent all (combat )?damage that would be dealt to (?:~|this creature) by ((?:[a-z]+ )+(?:sources|creatures)|[A-Z][a-z]+s)\.$/.exec(line) : null;
    if (bySelf && !/^(?:sources you|sources your|creatures (?:it's|blocking))/.test(bySelf[2]!)) {
      const sources = /^(.+?) sources$/.exec(bySelf[2]!);
      const pf = parseFilter(sources ? `${sources[1]} permanents` : bySelf[2]!, new Binder(env!));
      if (pf?.plural && !pf.filter.zone && !pf.filter.controller) {
        const node: StaticPreventionNode = { type: 'prevent_damage', damage: { by: pf.filter, objects: { isSource: true }, ...(bySelf[1] ? { combat: true } : {}) } };
        return { kind: 'static', text: original, effect: node };
      }
    }
    // Goblin Furrier: "Prevent all damage that this creature would deal to snow creatures."
    const selfTo = /^Prevent all (combat |noncombat )?damage that (?:~|this creature) would deal to (.+)\.$/.exec(line);
    if (selfTo) {
      const pf = parseFilter(selfTo[2]!, new Binder(env));
      if (!pf || !pf.plural || pf.filter.zone) return null;
      return { kind: 'static', text: original, effect: { type: 'prevent_damage', damage: { by: { isSource: true }, objects: pf.filter, ...(selfTo[1] ? { combat: selfTo[1].trim() === 'combat' } : {}) } } as StaticPreventionNode };
    }
    const m = /^Prevent all (combat |noncombat )?damage that would be dealt (to and dealt by|to|by) (.+?)(?: by (sources you don't control|sources your opponents control|sources you control|creatures(?: it's blocking| blocking it)?))?( during your turn)?\.$/.exec(line);
    if (!m) return null;
    const b = new Binder(env);
    const damage: DamageFilter = {};
    const node: StaticPreventionNode = { type: 'prevent_damage', damage };
    if (m[4]) {
      if (m[2] !== 'to') return null;
      // Uncle Istvan: "Prevent all damage that would be dealt to this creature by creatures."
      if (m[4] === 'creatures') {
        if (!/^(?:~|this creature)$/.test(m[3]!)) return null;
        damage.by = { types: ['Creature'] };
      } else if (/^creatures /.test(m[4])) {
        const pf = /^(?:~|this creature)$/.test(m[3]!) ? parseFilter(m[4], b) : null;
        if (!pf?.plural || !pf.filter.combatWithSource) return null;
        damage.by = pf.filter;
      } else damage.by = m[4] === "sources you don't control" ? { controller: 'not_you' } : m[4] === 'sources you control' ? { controller: 'you' } : { controller: 'opponent' };
    }
    if (m[1]) damage.combat = m[1].trim() === 'combat';
    if (m[5]) node.condition = { type: 'your_turn', value: true };
    const self = (t: string) => t === '~' || /^this (?:creature|permanent|artifact|enchantment|land)$/.test(t);
    // "dealt to and dealt by …": damage it would be dealt, and damage it would deal — either.
    const either = (it: ObjectFilter): DamageFilter[] => [{ by: it }, { objects: it }];
    // Defang: "Prevent all damage that would be dealt by enchanted creature."; Ghostly Possession: "… to and dealt by
    // enchanted creature"; General's Kabuto: "… to equipped creature".
    if (/^(?:enchanted|equipped) creature$/.test(m[3]!)) {
      const it: ObjectFilter = { sourceAttachedTo: true };
      if (m[2] === 'to') damage.objects = it;
      else if (m[2] === 'by') damage.by = it;
      else damage.anyOf = either(it);
      return { kind: 'static', text: original, effect: node };
    }
    // Statecraft: "Prevent all combat damage that would be dealt to and dealt by creatures you control."
    if (m[2] !== 'to' && !self(m[3]!)) {
      const pf = parseFilter(m[3]!, b);
      if (!pf || !pf.plural || pf.filter.zone) return null;
      if (m[2] === 'by') damage.by = pf.filter;
      else damage.anyOf = either(pf.filter);
      return { kind: 'static', text: original, effect: node };
    }
    if (m[2] === 'by') return null;
    if (m[2] === 'to and dealt by') damage.anyOf = either({ isSource: true });
    else {
      // "you and other permanents you control", "you and creatures you control", "attacking creatures you control"
      const objects: ObjectFilter[] = [];
      let described = false;
      for (const part of m[3]!.split(/,? and /)) {
        if (part === 'you') damage.players = 'you';
        else if (self(part)) objects.push({ isSource: true });
        else {
          // Temple Altisaur: "another Dinosaur you control" — each other one.
          const other = /^(?:an)?other /.test(part);
          const pf = described ? null : parseFilter(part.replace(/^(?:an)?other /, ''), b);
          if (!pf || (!pf.plural && !/^another /.test(part))) return null;
          described = true;
          objects.push({ ...pf.filter, ...(other ? { other: true as const } : {}) });
        }
      }
      if (objects.length) damage.objects = objects.length === 1 ? objects[0]! : { anyOf: objects };
      // (Damage to no one in particular is not something this reads.)
      if (!damage.players && !damage.objects) return null;
    }
    return { kind: 'static', text: original, effect: node };
  },
};

/**
 * The rest of a replacement or prevention effect — "… and you gain 2 life", "put that many +1/+1 counters on it" — which
 * the engine does right as the event takes place (CR 614.6, 615.5), not on the stack: effects that never ask anyone
 * anything, and target nothing.
 */
const QUIET_EFFECTS = new Set(['extra_turn', 'add_counters', 'remove_counters', 'mill', 'lose_life', 'gain_life', 'draw', 'get_counters', 'create_token']);
function andThen(words: string, b: Binder): EffectNode[] | null {
  const effects = parseEffectText(`${words.replace(/^[a-z]/, (c) => c.toUpperCase())}.`, b);
  if (!effects?.length || b.targets.length || !effects.every((e) => QUIET_EFFECTS.has(e.type) && !(e as { upTo?: true }).upTo)) return null;
  return effects;
}

/**
 * Where a card goes instead of the graveyard (CR 614.1a): exile — "exile it instead", "instead exile it with a void counter
 * on it", "instead exile it and you gain 2 life" — or its owner's library, on top or on the bottom. The parts are the ones
 * a `move` has (to, position, counters), and what else happens is a list of effects.
 */
function goesInstead(words: string, b: Binder): Pick<ExileInsteadNode, 'to' | 'position' | 'counters' | 'then'> | null {
  if (words === 'exile it instead' || words === 'exile that card instead') return {};
  const library = /^put it on (top|the bottom) of its owner's library instead$/.exec(words);
  if (library) return { to: 'library', position: library[1] === 'top' ? 'top' : 'bottom' };
  // Necromancer's Magemark: "return it to its owner's hand instead".
  if (words === "return it to its owner's hand instead") return { to: 'hand' };
  // Darigaaz Reincarnated: "instead exile it with three egg counters on it"; Draugr Necromancer: "exile that card with an ice counter on
  // it instead"; Ravenloft Adventurer: "instead exile it and put a hit counter on it".
  const with_ = /^(?:instead )?exile (?:it|that card) with (an?|two|three|four|five) (\S+) counters? on it(?: instead)?$/.exec(words) ?? /^instead exile (?:it|that card) and put (an?|two|three|four|five) (\S+) counters? on it$/.exec(words);
  if (with_) return { counters: { [with_[2]!]: (/^an?$/.test(with_[1]!) ? 1 : parseAmount(with_[1]!)) as AmountExpr } };
  // Nemata: "exile it instead. When you do, create a 1/1 green Saproling creature token." (CR 603.12)
  const reflexive = /^(.+)\. When you do, (.+)$/s.exec(words);
  if (reflexive) {
    const goes = goesInstead(reflexive[1]!, b);
    const c = new Binder(b.env);
    c.it = { ref: 'trigger_object' };
    const program = goes && !goes.then ? parseProgram(`${reflexive[2]!.replace(/^\w/, (x) => x.toUpperCase())}.`, c) : null;
    return program && { ...goes, then: [{ type: 'reflexive', abilities: [{ kind: 'triggered', text: `When you do, ${reflexive[2]}.`, trigger: { type: 'reflexive' }, ...program }] } as unknown as EffectNode] };
  }
  const back = /^exile it instead\. (Return it to the battlefield [^.]+ at the beginning of the next end step)$/.exec(words);
  if (back) {
    const c = new Binder(b.env);
    c.it = { ref: 'trigger_object' };
    const then = parseEffectText(`${back[1]}.`, c);
    return then && !c.targets.length ? { then } : null;
  }
  const exile = /^instead exile (?:it|that card)(?: with an? (\S+) counter on it)?(?: and (.+))?$/.exec(words);
  if (!exile || (!exile[1] && !exile[2])) return null;
  // (Ravenous Slime: "equal to that creature's power" — the one exiled.)
  b.it = { ref: 'trigger_object' };
  const then = exile[2] ? andThen(exile[2], b) : undefined;
  if (then === null) return null;
  return { ...(exile[1] ? { counters: { [exile[1]]: 1 as unknown as AmountExpr } } : {}), ...(then ? { then } : {}) };
}

/** CR 614.1a: "If a creature an opponent controls would die, exile it instead.", Rest in Peace. */
export const exileInsteadRule: GrammarRule = {
  id: 'exile_instead',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    if (!env) return null;
    const make = (node: Omit<ExileInsteadNode, 'type'>): StaticAbility => ({ kind: 'static', text: original, effect: { type: 'exile_instead', ...node } });
    const b = new Binder(env);
    // Gloomshrieker: "If this creature would die, exile it instead." — this one. Nissa's Chosen: "… put it on the bottom of
    // its owner's library instead."; Gravebane Zombie: "… on top of its owner's library instead."
    // Kalitas, Traitor of Ghet: "If a nontoken creature an opponent controls would die, instead exile that card and create a 2/2
    // black Zombie creature token."; The Darkness Crystal: "… instead exile it and you gain 2 life."
    // Ugin's Nexus: "would be put into a graveyard from the battlefield"; Samurai of the Pale Curtain: "If a permanent would be put into a graveyard".
    const dies = /^If (~|(?:a|an|another) .+?) would (?:die|be put into a graveyard from the battlefield), (.+)\.$/s.exec(line) ?? /^If (a permanent) would be put into a graveyard, (.+)\.$/.exec(line);
    if (dies) {
      const goes = goesInstead(dies[2]!, b);
      if (!goes) return null;
      if (dies[1] === '~') return make({ dies: true, filter: { isSource: true }, ...goes });
      const pf = parseFilter(dies[1]!.replace(/^(?:a|an|another) /, ''), b);
      if (!pf || pf.plural) return null;
      if (/^another /.test(dies[1]!)) pf.filter.other = true;
      return make({ dies: true, filter: pf.filter, ...goes });
    }
    // "It gains 'If this permanent would leave the battlefield, exile it instead of putting it anywhere else.'"
    if (/^If (?:~|this [a-z]+) would leave the battlefield, exile it instead of putting it anywhere else\.$/.test(line)) return make({ leaves: true, filter: { isSource: true } });
    // Anafenza: a creature that dies, or a creature card from anywhere else: one that is no token.
    if (/^If a nontoken creature an opponent owns would die or a creature card not on the battlefield would be put into an opponent's graveyard, exile that card instead\.$/.test(line)) return make({ owner: 'opponents', filter: { types: ['Creature'], token: false } });
    // Wheel of Sun and Moon
    if (/^If a card would be put into enchanted player's graveyard from anywhere, instead that card is revealed and put on the bottom of that player's library\.$/.test(line)) return make({ owner: 'enchanted_player', filter: { token: false }, to: 'library', position: 'bottom' });
    // Rest in Peace: "If a card or token would be put into a graveyard from anywhere, exile it instead."; Dauthi Voidwalker:
    // "If a card would be put into an opponent's graveyard from anywhere, instead exile it with a void counter on it."
    const gy = /^If an? (card|card or token|nontoken creature|[a-z ]+ card|card you didn't control) would be put into (your|a|an opponent's) graveyard from anywhere, (.+)\.$/.exec(line);
    if (gy) {
      const goes = goesInstead(gy[3]!, b);
      if (!goes) return null;
      // Dryad Militant: "an instant or sorcery card"; Valgavoth: "a card you didn't control".
      if (!/^(?:card|card or token|nontoken creature)$/.test(gy[1]!)) {
        const kind = gy[1] === "card you didn't control" ? ({ controller: 'not_you' } as ObjectFilter) : cards(gy[1]!, b);
        return kind && make({ owner: gy[2] === 'your' ? 'you' : gy[2] === 'a' ? 'each' : 'opponents', filter: kind, ...goes });
      }
      const owner = gy[2] === 'your' ? 'you' : gy[2] === 'a' ? 'each' : 'opponents';
      return make({ owner, ...(gy[1] === 'nontoken creature' ? { filter: { types: ['Creature'], token: false } } : {}), ...goes });
    }
    return null;
  },
};

/** Static replacement effects about this object (CR 614.1a): "If ~ would be put into a graveyard from anywhere, exile it instead." */
export const selfReplacementRule: GrammarRule = {
  id: 'self_replacement',
  parse(line, original) {
    if (/^If ~ would be put into a graveyard from anywhere, reveal ~ and shuffle it into its owner's library instead\.$/.test(line)) {
      return { kind: 'static', text: original, effect: { type: 'graveyard_to_library' } } satisfies StaticAbility;
    }
    if (!/^If ~ would be put into a graveyard from anywhere, exile it instead\.$/.test(line)) return null;
    const node: StaticAbility = { kind: 'static', text: original, effect: { type: 'graveyard_to_exile' } };
    return node;
  },
};

/** Maskwood Nexus (CR 205.3m, layer 4). */
export const everyCreatureTypeRule: GrammarRule = {
  id: 'every_creature_type',
  parse(line, original) {
    // Encroaching Mycosynth: "Nonland permanents you control are artifacts in addition to their other types. The same is true
    // for permanent spells you control and nonland permanent cards you own that aren't on the battlefield."
    if (line === "Nonland permanents you control are artifacts in addition to their other types. The same is true for permanent spells you control and nonland permanent cards you own that aren't on the battlefield.") {
      return { kind: 'static', text: original, effect: { type: 'continuous', affected: { ref: 'all', filter: { notTypes: ['Land'], controller: 'you' } }, addTypes: { types: ['Artifact'], subtypes: [] }, elsewhere: 'nonland_permanent' } } as StaticAbility;
    }
    if (line !== "Creatures you control are every creature type. The same is true for creature spells you control and creature cards you own that aren't on the battlefield.") return null;
    return { kind: 'static', text: original, effect: { type: 'continuous', affected: { ref: 'all', filter: { types: ['Creature'], controller: 'you' } }, addTypes: { types: [], subtypes: [], allCreatureTypes: true }, elsewhere: 'creature' } } as StaticAbility;
  },
};

/** "This land enters tapped unless you control a Plains or an Island." (CR 614.1d, checked as it enters, CR 614.12) */
export const entersTappedUnlessRule: GrammarRule = {
  id: 'enters_tapped_unless',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    const m = /^~ enters(?: the battlefield)? tapped unless (.+)\.$/.exec(line);
    // Den of the Bugbear: "If you control two or more other lands, this land enters tapped." — unless it's false.
    // Eddymurk Crab: "This creature enters tapped if it's not your turn."
    const iff = !m ? /^If (.+), ~ enters(?: the battlefield)? tapped\.$/.exec(line) ?? /^~ enters(?: the battlefield)? tapped if (.+)\.$/.exec(line) : null;
    if (!env || (!m && !iff)) return null;
    const cond = parseCondition((m ?? iff)![1]!, new Binder(env));
    if (!cond) return null;
    const unless: ConditionNode = m ? cond : { type: 'not', cond };
    const node: StaticAbility = { kind: 'static', text: original, effect: { type: 'enters_tapped', unless } };
    return node;
  },
};

/**
 * "As ~ enters, you may pay 2 life. If you don't, it enters tapped." and other choices made
 * as a permanent enters (CR 614.12): reveal a card, choose a color, choose a creature type.
 */
export const asEntersRule: GrammarRule = {
  id: 'as_enters',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    // Deadpool, Trading Card: "As Deadpool enters, you may exchange his text box and another creature's."
    if (/^As ~ enters, you may exchange (?:his|her|its|their) text box and another creature's\.$/.test(line)) {
      return { kind: 'static', text: original, effect: { type: 'as_enters', choice: 'exchange_text', filter: { types: ['Creature'], other: true } } as AsEntersNode } as StaticAbility;
    }
    // Mox Diamond: "If ~ would enter, you may discard a land card instead. If you do, put ~ onto the battlefield. If you
    // don't, put it into its owner's graveyard." (CR 614.1c) — chosen as it would enter (CR 614.12).
    const mox = /^If ~ would enter, you may discard (?:a|an) (.+?) instead\. If you do, put ~ onto the battlefield\. If you don't, put (?:it|~) into its owner's graveyard\.$/.exec(line);
    if (mox && env) {
      const pf = parseFilter(`${mox[1]!} in your hand`, new Binder(env));
      if (!pf || pf.plural) return null;
      const effect: AsEntersNode = { type: 'as_enters', choice: 'discard_or_leave', filter: pf.filter };
      return { kind: 'static', text: original, effect } as StaticAbility;
    }
    // Lake of the Dead: "If this land would enter, sacrifice a Swamp instead. If you do, put this land onto the
    // battlefield. If you don't, put it into its owner's graveyard."
    const sac = /^If ~ would enter, sacrifice (a|an|two) (.+?) instead\. If you do, put ~ onto the battlefield\. If you don't, put (?:it|~) into its owner's graveyard\.$/.exec(line);
    if (sac && env) {
      const pf = parseFilter(`${sac[1] === 'two' ? '' : 'a '}${sac[2]!} you control`, new Binder(env));
      if (!pf || pf.plural !== (sac[1] === 'two') || pf.filter.zone) return null;
      const effect: AsEntersNode = { type: 'as_enters', choice: 'sacrifice_or_leave', filter: pf.filter, amount: sac[1] === 'two' ? 2 : 1 };
      return { kind: 'static', text: original, effect } as StaticAbility;
    }
    const m = /^(~ enters tapped\. )?As (?:~|it) enters, (.+)\.$/.exec(line);
    if (!env || !m) return null;
    const what = m[2]!;
    const orTapped = / If you don't, (?:it|~) enters tapped$/;
    let node: AsEntersNode | null = null;
    const pay = /^you may pay (\d+) life\.( If you don't, (?:it|~) enters tapped)$/.exec(what);
    if (pay) node = { type: 'as_enters', choice: 'pay_life', amount: Number(pay[1]) };
    const reveal = /^you may reveal (?:a|an) (.+?) from your hand\.( If you don't, (?:it|~) enters tapped)$/.exec(what);
    if (reveal) {
      const pf = parseFilter(`${reveal[1]!.replace(/ or an? /g, ' or ')} in your hand`, new Binder(env));
      if (!pf || pf.plural) return null;
      node = { type: 'as_enters', choice: 'reveal', filter: pf.filter };
    }
    // Temple of the Dragon Queen: "you may reveal a Dragon card from your hand. This land enters tapped unless you revealed a
    // Dragon card this way or you control a Dragon."
    const revealOr = /^you may reveal (?:a|an) (.+?) card from your hand\. (?:~|[Tt]his land) enters tapped unless you revealed (?:a|an) \1 card this way or you control (?:a|an) (.+)$/.exec(what);
    if (revealOr) {
      const pf = parseFilter(`${revealOr[1]} card in your hand`, new Binder(env));
      const ctl = parseFilter(revealOr[2]!, new Binder(env));
      if (!pf || pf.plural || !ctl || ctl.plural || ctl.filter.zone) return null;
      node = { type: 'as_enters', choice: 'reveal', filter: pf.filter, unlessControl: ctl.filter };
    }
    const color = /^choose a color(?: other than (\w+))?$/.exec(what);
    if (color) {
      node = { type: 'as_enters', choice: 'color' };
      if (color[1]) {
        const c = COLOR_WORDS[color[1]];
        if (!c) return null;
        node.except = c;
      }
    }
    if (what === 'choose a creature type') node = { type: 'as_enters', choice: 'creature_type' };
    // Talion, the Kindly Lord: "choose a number between 1 and 10".
    const between = /^choose a number between (\d+) and (\d+)$/.exec(what);
    if (between && Number(between[2]) - Number(between[1]) <= 30) node = { type: 'as_enters', choice: 'number', options: Array.from({ length: Number(between[2]) - Number(between[1]) + 1 }, (_, i) => String(Number(between[1]) + i)) };
    // Multiversal Passage, Thran Portal: "choose a basic land type".
    if (what === 'choose a basic land type') node = { type: 'as_enters', choice: 'land_type' };
    // True-Name Nemesis: "choose a player"; Black Vise: "choose an opponent" — "the chosen player" later.
    if (what === 'choose a player') node = { type: 'as_enters', choice: 'player' };
    if (what === 'choose an opponent') node = { type: 'as_enters', choice: 'player', opponent: true };
    // Banner of Kinship: "choose a creature type. This artifact enters with a fellowship counter on it for each creature you
    // control of the chosen type." — counted once the type is chosen, as it enters (CR 614.12, 122.6).
    const typeThenCounters = /^choose a creature type\. ~ enters with an? (\S+) counter on it for each (.+)$/.exec(what);
    if (typeThenCounters) {
      const pf = parseFilter(typeThenCounters[2]!, new Binder(env));
      if (!pf || pf.filter.zone) return null;
      node = { type: 'as_enters', choice: 'creature_type', thenCounters: { counter: typeThenCounters[1]!, filter: pf.filter } };
    }
    // Cloud Key: "choose artifact, creature, enchantment, instant, or sorcery"; "choose a card type" (CR 205.2a).
    const cardTypes = /^choose (?:a card type|((?:(?:artifact|battle|creature|enchantment|instant|land|planeswalker|sorcery|kindred), )+or (?:artifact|battle|creature|enchantment|instant|land|planeswalker|sorcery|kindred)))$/.exec(what);
    if (cardTypes) {
      node = { type: 'as_enters', choice: 'card_type' };
      if (cardTypes[1]) node.options = cardTypes[1].split(/, (?:or )?/).map((w) => w.replace(/^\w/, (c) => c.toUpperCase()));
    }
    const kind = /^choose (.+ type(?: other than .+)?)$/.exec(what);
    const type = kind && !node ? typeChosen(kind[1]!) : null;
    if (type) node = { type: 'as_enters', choice: 'card_type', ...type };
    // CR 201.3: "choose a card name", "choose a nonland card name", "choose a creature card name"
    const name = /^choose (.+ card name)$/.exec(what);
    const which = name && nameChosen(name[1]!);
    if (which) node = { type: 'as_enters', choice: 'card_name', ...which };
    if (!node || (orTapped.test(what) !== (node.choice === 'pay_life' || (node.choice === 'reveal' && !node.unlessControl)))) return null;
    if (m[1]) {
      if (node.choice === 'pay_life' || node.choice === 'reveal') return null;
      node.tapped = true;
    }
    const ability: StaticAbility = { kind: 'static', text: original, effect: node };
    return ability;
  },
};

/**
 * CR 707.5 / CR 614.1c: "You may have ~ enter as a copy of any creature on the battlefield[, except …]."
 * The choice is made as it enters (CR 614.12), like the other "as ~ enters" choices.
 */
/**
 * Animate Dead, Dance of the Dead: "When ~ enters, if it's on the battlefield, it loses "enchant creature card in a
 * graveyard" and gains "enchant creature put onto the battlefield with ~." Return enchanted creature card to the
 * battlefield under your control and attach ~ to it." (The quoted words are set aside as QUOTED_n.)
 */
export const reanimateAuraRule: GrammarRule = {
  id: 'reanimate_aura',
  parse(line, original, ctx) {
    const m = /^When ~ enters, if it's on the battlefield, it loses QUOTED_(\d+) and gains QUOTED_(\d+)\. (?:Return enchanted creature card to the battlefield|Put enchanted creature card onto the battlefield( tapped)?) under your control and attach ~ to it\.$/.exec(line);
    const quotes = (ctx as { quotes?: string[] }).quotes;
    if (!m || !quotes) return null;
    if (quotes[Number(m[1])] !== 'enchant creature card in a graveyard' || !/^enchant creature put onto the battlefield with (?:this Aura|.+)\.?$/.test(quotes[Number(m[2])] ?? '')) return null;
    return { kind: 'triggered', text: original, trigger: { type: 'enters', subject: { ref: 'self' } }, effects: [{ type: 'reanimate_attach', ...(m[3] ? { tapped: true } : {}) }] } as TriggeredAbility;
  },
};

export const entersAsCopyRule: GrammarRule = {
  id: 'enters_as_copy',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    // Vesuva: "You may have this land enter tapped as a copy of any land on the battlefield."
    // Cursed Mirror: "As this artifact enters, you may have it become a copy of any creature on the battlefield until end of
    // turn, except it has haste."
    const enter = /^You may have ~ enter( tapped)?(?: the battlefield)? as a copy of (.+?)(?:, except (.+))?\.$/.exec(line);
    const become = /^As ~ enters, you may have it become a copy of (.+?) until end of turn(?:, except (.+))?\.$/.exec(line);
    const m = enter ? { tapped: enter[1], what: enter[2], except: enter[3] } : become ? { tapped: undefined, what: become[1], except: become[2] } : null;
    if (!env || !m) return null;
    const b = new Binder(env);
    const filter = parseCopyCandidates(m.what!, b);
    let except = m.except ? parseCopyExcept(m.except, b) : undefined;
    if (!filter) return null;
    // An exception the grammar can't read whole: the permanent still enters as a copy (Evil Twin, a 0/0, would die
    // otherwise), with what could be read of it; the rest is on the copy in the card's words, for its controller to
    // resolve by hand — and the line counts as unread (see `copyByHand`).
    let byHand: string[] | undefined;
    if (except === null && enter) {
      const loose = parseCopyExceptLoosely(m.except!, original, b);
      except = loose.except;
      byHand = loose.byHand;
    }
    if (except === null) return null;
    const until = become ? { copyUntil: 'eot' as const } : {};
    const node: AsEntersNode = { type: 'as_enters', choice: 'copy', filter, ...(except ? { copyExcept: except } : {}), ...(byHand?.length ? { copyByHand: byHand } : {}), ...(m.tapped ? { copyTapped: true } : {}), ...until };
    const ability: StaticAbility = { kind: 'static', text: original, effect: node };
    return ability;
  },
};

const ROMAN: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7 };

/**
 * CR 714.2b: a Saga's chapter ability "II — [Effect]" means "When one or more lore counters are put onto
 * this Saga, if the number of lore counters on it was less than 2 and became at least 2, [effect]."
 * CR 714.2c: "I, II — [Effect]" is both.
 */
export const chapterRule: GrammarRule = {
  id: 'chapter',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    const m = /^((?:I|II|III|IV|V|VI|VII)(?:, (?:I|II|III|IV|V|VI|VII))*) — (.+)$/s.exec(line);
    if (!env || !m || !/\bSaga\b/.test(ctx.typeLine)) return null;
    const chapters = m[1]!.split(', ').map((r) => ROMAN[r]!);
    const b = new Binder(env);
    b.it = { ref: 'self' };
    // Summon: Bahamut: "IV — Mega Flare — This creature deals …" — a name for the chapter, with no rules meaning (CR 207.2c).
    const named = /^([A-Z][A-Za-z' ]*?!?) — (.+)$/s.exec(m[2]!);
    const body = named && !/^Choose\b|\bchoice$/.test(named[1]!) ? named[2]! : m[2]!;
    const program = parseProgram(body.replace(/^\w/, (c) => c.toUpperCase()), b);
    if (!program) return null;
    const node: TriggeredAbility = { kind: 'triggered', text: original, trigger: { type: 'chapter', chapters }, ...program };
    return node;
  },
};

/** "~ enters with two +1/+1 counters on it." — CR 614.1c: a replacement effect on how it enters. */
export const entersWithCountersRule: GrammarRule = {
  id: 'enters_with_counters',
  parse(line, original, ctx) {
    // CR 702.138c: "~ escapes with a +1/+1 counter on it" — if it escaped, it enters with the counter.
    const escapes = /^~ escapes with (\S+) (\S+) counters? on it\.$/.exec(line);
    if (escapes) {
      const n = parseAmount(escapes[1]!);
      if (typeof n !== 'number') return null;
      const node: StaticAbility = { kind: 'static', text: original, effect: { type: 'enters_with_counters', counter: escapes[2]!.replace(/−/g, '-'), amount: n, condition: { type: 'paid', cost: 'escape' } } };
      return node;
    }
    // Diregraf Colossus: "~ enters with a +1/+1 counter on it for each Zombie card in your graveyard" — counted as it enters.
    // Sheriff of Safe Passage: "~ enters with a +1/+1 counter on it plus an additional +1/+1 counter on it for each other
    // creature you control." — one, and one for each.
    const plusEach = /^~ enters(?: the battlefield)? with (?:a|an) (\S+) counter on it plus an additional \1 counter on it for each (.+?)\.$/.exec(line);
    if (plusEach) {
      const env = envOf(ctx);
      const each = env ? parseForEach(plusEach[2]!, new Binder(env)) : null;
      if (!each || each.plus || each.times || each.kind !== 'count') return null;
      return { kind: 'static', text: original, effect: { type: 'enters_with_counters', counter: plusEach[1]!.replace(/−/g, '-'), amount: 1, perEach: { ...each, plus: 1 } } } satisfies StaticAbility;
    }
    // Myriad Construct: "If this creature was kicked, it enters with a +1/+1 counter on it for each …".
    const perEachIf = /^If (.+?), (?:~|it) (enters(?: the battlefield)? with .+)$/.exec(line);
    const perEach = /^~ enters(?: the battlefield)? with (a|an|one|two|three)(?: additional)? (\S+) counters? on (?:it|him|her) for each (?!time it was kicked|color of mana spent)(.+?)\.$/.exec(perEachIf ? `~ ${perEachIf[2]}` : line);
    if (perEach) {
      const env = envOf(ctx);
      const n = parseAmount(perEach[1]!);
      // Ulasht, the Hate Seed: "… for each other red creature you control and a +1/+1 counter on it for each other green
      // creature you control." — both counts (a red and green creature counts twice).
      const two = /^(.+?) and (?:a|an) (\S+) counters? on (?:it|him|her) for each (.+)$/.exec(perEach[3]!);
      const both = two && env && two[2] === perEach[2] ? [parseForEach(two[1]!, new Binder(env)), parseForEach(two[3]!, new Binder(env))] : null;
      const each = both ? (both[0] && both[1] ? ({ kind: 'sum', parts: [both[0], both[1]] } as AmountExpr) : null) : env && typeof n === 'number' ? parseForEach(perEach[3]!, new Binder(env)) : null;
      if (!each || typeof n !== 'number') return null;
      const condition = perEachIf && env ? parseCondition(perEachIf[1]!, new Binder(env)) : undefined;
      if (condition === null) return null;
      return { kind: 'static', text: original, effect: { type: 'enters_with_counters', counter: perEach[2]!.replace(/−/g, '-'), amount: n, perEach: each, ...(condition ? { condition } : {}) } } satisfies StaticAbility;
    }
    // Towering Titan: "~ enters with X +1/+1 counters on it, where X is …"; Boss's Chauffeur: "… a number of +1/+1 counters
    // on it equal to …" — counted as it enters (CR 614.1c).
    const counted = /^~ enters(?: the battlefield)? with X (\S+) counters on (?:it|him|her), where X is (.+?)\.$/.exec(line) ?? /^~ enters(?: the battlefield)? with a number of (\S+) counters on (?:it|him|her) equal to (.+?)\.$/.exec(line);
    if (counted) {
      const env = envOf(ctx);
      const expr = env ? parseCount(counted[2]!, new Binder(env)) : null;
      if (!expr) return null;
      return { kind: 'static', text: original, effect: { type: 'enters_with_counters', counter: counted[1]!.replace(/−/g, '-'), amount: 1, perEach: expr } } satisfies StaticAbility;
    }
    // Thief of Blood: "As this creature enters, remove all counters from all permanents. This creature enters with a +1/+1
    // counter on it for each counter removed this way." — one replacement (CR 614.1c): counted, removed, then put on it.
    const thief = /^As ~ enters, remove all counters from all permanents\. ~ enters with an? (\S+) counter on it for each counter removed this way\.$/.exec(line);
    if (thief) return { kind: 'static', text: original, effect: { type: 'enters_with_counters', counter: thief[1]!, amount: 1, perEach: { kind: 'counters_among', filter: {} }, removeAllCounters: true } } satisfies StaticAbility;
    // Apocalypse Hydra: "… enters with X +1/+1 counters on it. If X is 5 or more, it enters with an additional X +1/+1
    // counters on it." — one replacement (CR 614.1c), twice X counters from that X up.
    const xMore = /^~ enters with X (\S+) counters on it\. If X is (\w+) or more, it enters with an additional X \1 counters on it\.$/.exec(line);
    if (xMore && typeof parseAmount(xMore[2]!) === 'number') return { kind: 'static', text: original, effect: { type: 'enters_with_counters', counter: xMore[1]!.replace(/−/g, '-'), amount: 'X', doubledIfXAtLeast: parseAmount(xMore[2]!) as number } } satisfies StaticAbility;
    // Polukranos, Unchained: "… enters with six +1/+1 counters on it unless it escaped" (as the parser splits it).
    const unlessEscaped = / unless it escaped\.$/.test(line);
    if (unlessEscaped) line = line.replace(/ unless it escaped\.$/, '.');
    // Steel Exemplar: "… enters with two +1/+1 counters on it unless two or more colors of mana were spent to cast it."
    const unlessCond = !unlessEscaped ? / unless ([^.]+)\.$/.exec(line) : null;
    if (unlessCond) line = line.slice(0, unlessCond.index) + '.';
    const m = /^(?:If (.+?), (?:~|it)|~) enters(?: the battlefield)?( tapped)? with (twice X|\S+) (\S+) counters? on (?:it|him|her)( for each time it was kicked| for each color of mana spent to cast it)?(?: if (.+?))?\.$/.exec(line);
    const tapped = Boolean(m?.[2]);
    if (m) m.splice(2, 1);
    // Banquet Guests: "This creature enters with twice X +1/+1 counters on it."
    const amount = m && (m[2] === 'twice X' ? { kind: 'x' as const, times: 2 } : parseAmount(m[2]!));
    // X is the value paid as it was cast (CR 107.3m).
    if (!m || amount === null || amount === undefined) return null;
    // CR 702.54a (bloodthirst): "If an opponent was dealt damage this turn, …"; "If ~ was kicked, …";
    // raid's "… if you attacked this turn".
    const env = envOf(ctx);
    const condText = m[1] ?? m[5];
    if ((m[1] && m[5]) || (unlessCond && condText)) return null;
    const unlessNode = unlessCond ? (env ? parseCondition(unlessCond[1]!, new Binder(env)) : null) : undefined;
    if (unlessNode === null) return null;
    const condition = condText ? (env ? parseCondition(condText, new Binder(env)) : null) : unlessNode ? ({ type: 'not', cond: unlessNode } as ConditionNode) : undefined;
    if (condition === null) return null;
    const node: StaticAbility = {
      kind: 'static',
      text: original,
      effect: {
        type: 'enters_with_counters',
        counter: m[3]!.replace(/−/g, '-'),
        amount,
        ...(condition ? { condition } : unlessEscaped ? { condition: { type: 'paid', cost: 'escape', not: true } } : {}),
        // CR 702.33c (multikicker); converge
        ...(m[4] === ' for each time it was kicked' ? { perKick: true } : m[4] ? { perColor: true } : {}),
        ...(tapped ? { tapped: true } : {}),
      },
    };
    return node;
  },
};

/** "As an additional cost to cast this spell, sacrifice a creature." — CR 601.2f / CR 118.8. */
/**
 * CR 118.9 / CR 601.2b: "You may cast this card by paying [cost] rather than paying its mana cost"
 * (evoke, dash), "…from your graveyard…" (escape), "You may pay [cost] rather than pay this spell's
 * mana cost [if …]" (spectacle, and plain alternative costs), "You may pay an additional [cost] as you
 * cast this spell" (buyback), entwine.
 */
export const castOptionRule: GrammarRule = {
  id: 'cast_option',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    if (!env || !line.endsWith('.')) return null;
    const t = line.slice(0, -1);
    const b = new Binder(env);
    const make = (kind: CastOptionNode['kind'], costText: string, extra: Partial<CastOptionNode> = {}): StaticAbility | null => {
      // "by paying {2}{W} and returning a tapped creature you control to its owner's hand" (web-slinging, CR 702.188a):
      // what is done as well as paid, each as the cost it is.
      const and = /^((?:\{[^}]+\})+) and ((?:returning|sacrificing|discarding|exiling|tapping) .+)$/.exec(costText);
      const text = and ? `${and[1]}, ${and[2]!.replace(/^(\w+?)ing /, (_m, v: string) => `${v.replace(/^\w/, (c) => c.toUpperCase())}${/(?:sacrific|exil)$/.test(v) ? 'e' : ''} `).replace(/^Tapp /, 'Tap ')}` : costText.replace(/^an? /, '');
      const cost = parseCost(text, false, b);
      if (!cost || cost.tap || cost.untap || cost.loyalty !== undefined) return null;
      return { kind: 'static', text: original, effect: { type: 'cast_option', id: 'alt', kind, cost, ...extra } as CastOptionNode };
    };
    // A set's reminder text says the same in plainer words, before the rules have the keyword: "You may cast this spell
    // for {2}{W} if you also return a tapped creature you control to its owner's hand." (web-slinging); "You may cast this
    // card from your graveyard for {3}{G} if you also return a creature you control to its owner's hand. Then exile this
    // spell." (Beam me up: exiled instead of going anywhere else, as flashback's is).
    const also = /^You may cast ~( from your graveyard)? for ((?:\{[^}]+\})+) if you also (.+?)(\. Then exile (?:~|it))?$/.exec(t);
    if (also) {
      const cost = parseCost(`${also[2]}, ${also[3]!.replace(/^\w/, (c) => c.toUpperCase())}`, false, b);
      if (!cost || cost.tap || cost.untap || cost.loyalty !== undefined || !cost.other?.length) return null;
      if (also[4] && !also[1]) return null;
      // (A creature that "can't be beamed up" isn't returned for it.)
      if (also[4]) cost.other = cost.other.map((x) => (x.type === 'return_permanents' ? { ...x, beam: true } : x));
      return { kind: 'static', text: original, effect: { type: 'cast_option', id: 'alt', kind: 'alternative', cost, ...(also[1] ? { zone: 'graveyard' } : {}), ...(also[4] ? { exileOnLeave: true } : {}) } as CastOptionNode };
    }
    // CR 702.81a (retrace): from the graveyard, discarding a land card as well as paying its mana cost.
    const retrace = /^You may cast ~ from your graveyard by discarding (a|an) (.+?) as an additional cost to cast it$/.exec(t);
    if (retrace) {
      const choice = choiceCost(`Discard ${retrace[1]} ${retrace[2]}`, b);
      if (!choice) return null;
      return { kind: 'static', text: original, effect: { type: 'cast_option', id: 'alt', kind: 'alternative', cost: { other: [choice] }, zone: 'graveyard', withManaCost: true } as CastOptionNode };
    }
    // Gravecrawler: "You may cast this card from your graveyard [as long as you control a Zombie]"; Rona: "… by discarding
    // two cards in addition to paying its other costs" — a permission, with the mana cost still paid (CR 601.2a).
    // Misthollow Griffin: "You may cast this card from exile."; Squee, the Immortal: "… from your graveyard or from exile."
    const fromExile = /^You may cast ~ from (your graveyard or from )?exile$/.exec(t);
    if (fromExile) return { kind: 'static', text: original, effect: { type: 'cast_option', id: 'alt', kind: 'alternative', cost: {}, zone: fromExile[1] ? 'graveyard' : 'exile', withManaCost: true, ...(fromExile[1] ? { alsoExile: true } : {}) } as CastOptionNode };
    const fromYard = /^You may cast ~ from your graveyard(?:,? (?:as long as|if) (.+?)| by (.+?) in addition to paying its other costs)?$/.exec(t);
    if (fromYard) {
      const condition = fromYard[1] ? parseCondition(fromYard[1], b) : undefined;
      if (fromYard[1] && !condition) return null;
      let cost: Cost = {};
      if (fromYard[2]) {
        const items = fromYard[2].split(/,? and |, /).map((x) => {
          const pay = /^paying ((?:\{[^}]+\})+)$/.exec(x);
          return pay ? pay[1]! : imperative(x);
        });
        const parsed = parseCost(items.join(', '), false, b);
        if (!parsed || parsed.tap || parsed.untap || parsed.loyalty !== undefined || parsed.mana) return null;
        cost = parsed;
      }
      return { kind: 'static', text: original, effect: { type: 'cast_option', id: 'alt', kind: 'alternative', cost, zone: 'graveyard', withManaCost: true, ...(condition ? { condition } : {}) } as CastOptionNode };
    }
    // "As long as you discarded this card this turn, you may cast it from your graveyard by paying …" (mayhem).
    const byPaying = /^(?:As long as (.+?), )?[Yy]ou may cast (?:~|it)( transformed| converted)?( from your graveyard| from your hand)? by paying (.+?) rather than (?:paying )?its mana cost$/.exec(t);
    if (byPaying) {
      const condition = byPaying[1] ? parseCondition(byPaying[1], b) : undefined;
      if (byPaying[1] && !condition) return null;
      // (Warp, CR 702.185a: "from your hand" — not from the exile it comes back from.)
      const zone = byPaying[3] === ' from your graveyard' ? { zone: 'graveyard' as const } : byPaying[3] === ' from your hand' ? { zone: 'hand' as const } : {};
      return make('alternative', byPaying[4]!, { ...zone, ...(byPaying[2] ? { transformed: true } : {}), ...(condition ? { condition } : {}) });
    }
    // CR 118.9: Patrician's Scorn: "If you've cast another white spell this turn, you may cast this spell without paying its
    // mana cost." — an alternative cost of nothing.
    const freeIf = /^If (.+?), you may cast ~ without paying its mana cost$/.exec(t);
    if (freeIf) {
      const condition = parseCondition(freeIf[1]!, b);
      return condition ? { kind: 'static', text: original, effect: { type: 'cast_option', id: 'alt', kind: 'alternative', cost: {}, condition } as CastOptionNode } : null;
    }
    const ratherThan = /^(?:If (.+?), )?[Yy]ou may (?:choose to )?pay (.+?) rather than pay ~'s mana cost(?: as you cast ~)?(?: if (.+))?$/.exec(t);
    if (ratherThan) {
      const when = ratherThan[1] ?? ratherThan[3];
      const condition = when ? parseCondition(when, b) : undefined;
      if (when && !condition) return null;
      const plain = attempt(b, () => make('alternative', ratherThan[2]!, condition ? { condition } : {}));
      if (plain) return plain;
    }
    // "You may exile a blue card from your hand rather than pay this spell's mana cost", "You may pay 1 life and
    // exile a black card from your hand …", "If you control a Swamp, you may sacrifice a creature …" (CR 118.9).
    const instead = /^(?:If (.+?), )?[Yy]ou may (.+?) rather than pay ~'s mana cost$/.exec(t);
    if (instead) {
      const condition = instead[1] ? parseCondition(instead[1], b) : undefined;
      if (instead[1] && !condition) return null;
      const items = instead[2]!.split(' and ').map((x) => {
        const pay = /^pay ((?:\{[^}]+\})+)$/.exec(x);
        return pay ? pay[1]! : x.replace(/^\w/, (c) => c.toUpperCase());
      });
      const cost = parseCost(items.join(', '), false, b);
      if (!cost || cost.tap || cost.untap || cost.loyalty !== undefined) return null;
      return { kind: 'static', text: original, effect: { type: 'cast_option', id: 'alt', kind: 'alternative', cost, ...(condition ? { condition } : {}) } as CastOptionNode };
    }
    const additional = /^You may pay an additional (.+?) as you cast ~$/.exec(t);
    if (additional) return make('additional', additional[1]!);
    // Timely Ward: "You may cast this spell as though it had flash if it targets a commander."; Bard's Company: "… if you control
    // a Human." (CR 702.8a)
    // Hungering Yeti: "As long as you control a green or blue permanent, you may cast this spell as though it had flash."
    const flashAsLong = /^As long as (.+?), you may cast ~ as though it had flash$/.exec(t);
    const flashIf = flashAsLong ? ([t, flashAsLong[1]!] as unknown as RegExpExecArray) : /^You may cast ~ as though it had flash if (?!you pay )(.+)$/.exec(t);
    if (flashIf) {
      const targets = /^it targets (?:a|an) (.+)$/.exec(flashIf[1]!);
      if (targets) {
        const pf = parseFilter(targets[1]!, b);
        return pf && !pf.plural ? { kind: 'static', text: original, effect: { type: 'flash_if', targets: { objects: pf.filter } satisfies TargetsFilter } as never } : null;
      }
      const condition = parseCondition(flashIf[1]!, b);
      // Silver Scrutiny: "if X is 3 or less" — X isn't chosen yet when timing is checked here.
      if (!condition || /"kind":"x"|"X"/.test(JSON.stringify(condition))) return null;
      return { kind: 'static', text: original, effect: { type: 'flash_if', condition } as never };
    }
    // Rout, Saproling Symbiosis: "You may cast this spell as though it had flash if you pay {2} more to cast it." (CR 702.8a)
    const flashTax = /^You may cast ~ as though it had flash if you pay ((?:\{\d+\})+) more to cast it$/.exec(t);
    if (flashTax) return { kind: 'static', text: original, effect: { type: 'cast_option', id: 'flash', kind: 'additional', cost: { mana: flashTax[1]! }, flash: true } as CastOptionNode };
    // Replicate, squad: "As an additional cost to cast this spell, you may pay [cost] any number of times."
    const anyTimes = /^As an additional cost to cast ~, you may pay (.+?) any number of times$/.exec(t);
    if (anyTimes) return make('additional', anyTimes[1]!, { repeatable: true });
    // Spirit Water Revival: "As an additional cost to cast this spell, you may waterbend {6}." — "if this spell's additional
    // cost was paid" asks about it.
    const mayBend = /^As an additional cost to cast ~, you may waterbend \{(\d+)\}$/.exec(t);
    if (mayBend) return { kind: 'static', text: original, effect: { type: 'cast_option', id: 'additional', kind: 'additional', cost: { mana: `{${mayBend[1]}}`, waterbend: Number(mayBend[1]) } } as CastOptionNode };
    // CR 702.166a (bargain): "As an additional cost to cast this spell, you may sacrifice an artifact, enchantment, or token."
    // Dispelling Exhale: "you may behold a Dragon"; Silumgar's Scorn: "you may reveal a Dragon card from your hand".
    const mayAdditional = /^As an additional cost to cast ~, you may (sacrifice .+|discard .+|tap .+|collect evidence \d+|blight \d+|behold an? [A-Z]\w+(?: creature)?|reveal an? [A-Z]\w+ card from your hand)$/.exec(t);
    if (mayAdditional) {
      const choice = choiceCost(mayAdditional[1]!.replace(/^\w/, (x) => x.toUpperCase()), b);
      if (!choice) return null;
      // "If evidence was collected, …" (CR 701.59c) names it.
      const id = choice.type === 'collect_evidence' ? 'collect_evidence' : choice.type === 'behold' ? 'behold' : choice.type === 'reveal_from_hand' ? 'reveal' : 'alt';
      return { kind: 'static', text: original, effect: { type: 'cast_option', id, kind: 'additional', cost: { other: [choice] } } as CastOptionNode };
    }
    // CR 702.42a: "You may choose all modes of this spell instead of just the number specified. If you do, you pay an additional [cost]."
    const entwine = /^You may choose all modes of ~ instead of just the number specified\. If you do, you pay an additional (.+)$/.exec(t);
    if (entwine) return make('additional', entwine[1]!, { allModes: true });
    return null;
  },
};

/** CR 702.160a: "Prototype {1}{R} — 2/2" — an alternative cost with an inset mana cost, power and toughness (CR 718). */
export const prototypeRule: GrammarRule = {
  id: 'prototype',
  parse(line, original) {
    const m = /^Prototype ((?:\{[^}]+\})+) — (\d+|\*)\/(\d+|\*)$/.exec(line);
    if (!m) return null;
    return { kind: 'static', text: original, effect: { type: 'cast_option', id: 'prototype', kind: 'alternative', cost: { mana: m[1]! }, prototype: { power: m[2]!, toughness: m[3]! } } as CastOptionNode };
  },
};

/** CR 702.27a (buyback): "If the buyback cost was paid, put this spell into its owner's hand instead of into that player's graveyard as it resolves." */
export const resolveToHandRule: GrammarRule = {
  id: 'resolve_to_hand',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    const m = /^If (.+?), put ~ into its owner's hand instead of into that player's graveyard as it resolves\.$/.exec(line);
    if (!env || !m) return null;
    const condition = parseCondition(m[1]!, new Binder(env));
    if (!condition) return null;
    const node: StaticAbility = { kind: 'static', text: original, effect: { type: 'resolve_to_hand', condition } };
    return node;
  },
};

/**
 * CR 702.109a (dash): "If this spell's dash cost was paid, return the permanent this spell becomes to its
 * owner's hand at the beginning of the next end step" — read as a trigger on entering.
 */
export const returnIfPaidRule: GrammarRule = {
  id: 'return_if_paid',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    const m =
      /^If (.+?), (return the permanent ~ becomes to its owner's hand|sacrifice the permanent ~ becomes|exile the permanent ~ becomes) at the beginning of the next end step\.( Its owner may cast ~ after the current turn has ended for as long as it remains exiled\.)?$/.exec(line);
    if (!env || !m) return null;
    const condition = parseCondition(m[1]!, new Binder(env));
    if (!condition) return null;
    const verb = m[2]!.split(' ')[0];
    // CR 702.109a (dash), 702.152a (blitz), 702.185a (warp)
    const effect: EffectNode =
      verb === 'return'
        ? { type: 'move', what: { ref: 'self' }, to: 'hand' }
        : verb === 'sacrifice'
          ? { type: 'sacrifice', what: { ref: 'self' } }
          : { type: 'move', what: { ref: 'self' }, to: 'exile', ...(m[3] ? { warp: true } : {}) };
    if (verb === 'exile' && !m[3]) return null;
    const node: TriggeredAbility = {
      kind: 'triggered',
      text: original,
      trigger: { type: 'enters', subject: { ref: 'self' } },
      condition,
      effects: [{ type: 'delayed', step: 'end', effects: [effect] }],
    };
    return node;
  },
};

/**
 * CR 702.88a (rebound): "If this spell was cast from your hand, instead of putting it into your graveyard
 * as it resolves, exile it and, at the beginning of your next upkeep, you may cast this card from exile
 * without paying its mana cost."
 */
/** Consume Spirit: "Spend only black mana on X." — the spell's X paid in that color (CR 107.3). */
/** Great Wall: "Creatures with plainswalk can be blocked as though they didn't have plainswalk." (CR 702.14) */
/**
 * CR 702.131b, 702.195a: "Any time you control ten or more permanents and you don't have the city's blessing, you get the
 * city's blessing for the rest of the game." — a designation that is only a marker, given whenever its condition holds
 * (the engine looks when it checks state-based actions).
 */
export const designationRule: GrammarRule = {
  id: 'designation',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    const m = DESIGNATION_RULE.exec(line);
    if (!env || !m) return null;
    const condition = parseCondition(m[1]!, new Binder(env));
    return condition ? ({ kind: 'static', text: original, effect: { type: 'designation', name: m[2]!, condition } } as StaticAbility) : null;
  },
};

export const ignoreLandwalkRule: GrammarRule = {
  id: 'ignore_landwalk',
  parse(line, original) {
    const m = /^Creatures with (plains|island|swamp|mountain|forest)walk can be blocked as though they didn't have \1walk\.$/.exec(line);
    // Staff of the Ages: "Creatures with landwalk abilities can be blocked as though they didn't have those abilities."
    if (line === "Creatures with landwalk abilities can be blocked as though they didn't have those abilities.") return { kind: 'static', text: original, effect: { type: 'ignore_landwalk', walk: 'all' } } as StaticAbility;
    return m ? ({ kind: 'static', text: original, effect: { type: 'ignore_landwalk', walk: m[1]! } } as StaticAbility) : null;
  },
};

export const xColorRule: GrammarRule = {
  id: 'x_color',
  parse(line, original, ctx) {
    const m = /^Spend only (white|blue|black|red|green) mana on X\.$/.exec(line);
    if (!m || !/\b(?:Instant|Sorcery)\b/.test(ctx.typeLine)) return null;
    const node: StaticAbility = { kind: 'static', text: original, effect: { type: 'x_color', color: COLOR_WORDS[m[1]!]! } };
    return node;
  },
};

export const reboundRule: GrammarRule = {
  id: 'rebound',
  parse(line, original) {
    if (line !== "If ~ was cast from your hand, instead of putting it into your graveyard as it resolves, exile it and, at the beginning of your next upkeep, you may cast ~ from exile without paying its mana cost.") return null;
    const node: StaticAbility = { kind: 'static', text: original, effect: { type: 'rebound' } };
    return node;
  },
};

/** CR 702.99a (cipher): "For as long as this card is encoded on that creature, that creature has '…'." */
export const encodedRule: GrammarRule = {
  id: 'encoded',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    const m = /^For as long as (?:~|this card) is encoded on that creature, that creature has (.+?)\.?$/.exec(line);
    const keywords = env && m ? parseKeywordList(m[1]!, new Binder(env), 'granted') : null;
    return keywords ? ({ kind: 'static', text: original, effect: { type: 'encoded', keywords } } as StaticAbility) : null;
  },
};

/**
 * CR 702.136a (riot): "You may have this permanent enter with an additional +1/+1 counter on it. If you
 * don't, it gains haste." CR 702.98a (unleash): the first sentence alone.
 */
export const enterWithCounterRule: GrammarRule = {
  id: 'enter_with_counter',
  parse(line, original) {
    const m = /^You may have ~ enter with an additional \+1\/\+1 counter on it\.( If you don't, it gains haste\.)?$/.exec(line);
    if (!m) return null;
    const node: StaticAbility = { kind: 'static', text: original, effect: { type: 'as_enters', choice: 'counter', ...(m[1] ? { elseHaste: true } : {}) } };
    return node;
  },
};

/** CR 702.104a (tribute): "As this creature enters, choose an opponent. That player may put an additional N +1/+1 counters on it as it enters." */
export const tributeRule: GrammarRule = {
  id: 'tribute',
  parse(line, original) {
    const m = /^As ~ enters, choose an opponent\. That player may put an additional (\w+) \+1\/\+1 counters? on it as it enters\.$/.exec(line);
    const n = m ? parseAmount(m[1]!) : null;
    if (typeof n !== 'number') return null;
    const node: StaticAbility = { kind: 'static', text: original, effect: { type: 'as_enters', choice: 'tribute', amount: n } };
    return node;
  },
};

/** Boot Nipper: "This creature enters with your choice of a deathtouch counter or a lifelink counter on it." (CR 614.1c) */
export const enterWithCounterChoiceRule: GrammarRule = {
  id: 'enter_with_counter_choice',
  parse(line, original) {
    const m = /^~ enters with your choice of an? ([a-z+/0-9 -]+?) counter or an? ([a-z+/0-9 -]+?) counter on it\.$/.exec(line);
    if (!m) return null;
    const node: StaticAbility = { kind: 'static', text: original, effect: { type: 'as_enters', choice: 'counter_kind', options: [m[1]!, m[2]!].map((c) => c.replace(/ /g, '_')) } };
    return node;
  },
};

/** Strive: "This spell costs {2}{W} more to cast for each target beyond the first." (CR 601.2f) */
export const perTargetCostRule: GrammarRule = {
  id: 'per_target_cost',
  parse(line, original) {
    const m = /^~ costs ((?:\{[^}]+\})+) more to cast for each target beyond the first\.$/.exec(line);
    if (!m) return null;
    const node: StaticAbility = { kind: 'static', text: original, effect: { type: 'per_target_cost', cost: m[1]! } };
    return node;
  },
};

/** CR 731: "If it's neither day nor night, it becomes day as ~ enters." */
/**
 * CR 701.43d: "You may exert ~ as it attacks. When you do, …" — an optional cost to attack and the trigger linked
 * to it; alone, just the option ("Exerted creatures don't untap", with the rest elsewhere on the card).
 */
export const exertRule: GrammarRule = {
  id: 'exert',
  parse(line, original, ctx) {
    // Combat Celebrant: "If this creature hasn't been exerted this turn, you may exert it as it attacks."
    const once = /^If ~ hasn't been exerted this turn, you may exert it as it attacks\./.test(line);
    // Themberchaud: "You may exert Themberchaud as he attacks."
    const m = /^(?:You may exert ~|If ~ hasn't been exerted this turn, you may exert it) as (?:it|he|she) attacks\.(?: When you do, (.+))?$/s.exec(line);
    if (!m) return null;
    const flag = once ? { notExertedThisTurn: true } : {};
    if (!m[1]) return { kind: 'static', text: original, effect: { type: 'exert_option', ...flag } } satisfies StaticAbility;
    const env = envOf(ctx);
    if (!env) return null;
    const r = attempt(new Binder(env), (b) => {
      b.it = { ref: 'self' };
      return parseProgram(m[1]!.replace(/^\w/, (x) => x.toUpperCase()), b);
    });
    if (!r) return null;
    return { kind: 'triggered', text: original, trigger: { type: 'exerted', subject: { ref: 'self' }, option: true, ...flag }, ...r } satisfies TriggeredAbility;
  },
};

/** CR 103.6a: "If this card is in your opening hand, you may begin the game with it on the battlefield." (leylines) */
export const openingHandRule: GrammarRule = {
  id: 'opening_hand',
  parse(line, original, ctx) {
    // Gemstone Caverns: "If this card is in your opening hand and you're not the starting player, you may begin the game with
    // ~ on the battlefield with a luck counter on it. If you do, exile a card from your hand." (CR 103.6a)
    const caverns = /^If (?:~|this card) is in your opening hand and you're not the starting player, you may begin the game with (?:it|~) on the battlefield with a (\S+) counter on it\. If you do, exile a card from your hand\.$/.exec(line);
    if (caverns) return { kind: 'static', text: original, effect: { type: 'begin_on_battlefield', notStarting: true, counter: caverns[1]!, exileFromHand: 1 } } satisfies StaticAbility;
    // CR 103.6b: the Chancellors, Providence, Sphinx of Foresight: "You may reveal this card from your opening hand. If you do,
    // at the beginning of the first upkeep, …" — a delayed trigger made as the game begins.
    const revealA = /^You may reveal (?:~|this card) from your opening hand\. If you do, at the beginning of (the first upkeep|your first upkeep|your first main phase of the game), (.+)$/.exec(line);
    const revealB = /^You may reveal (?:~|this card) from your opening hand\. If you do, (.+) at the beginning of your first upkeep\.$/.exec(line);
    const reveal = revealA ? { when: revealA[1]!, text: revealA[2]! } : revealB ? { when: 'your first upkeep', text: `${revealB[1]}.` } : null;
    if (reveal) {
      const env = envOf(ctx);
      if (!env) return null;
      const effects = attempt(new Binder(env), (b) => parseEffectText(reveal.text.replace(/^\w/, (x) => x.toUpperCase()), b));
      if (!effects?.length || JSON.stringify(effects).includes('"ref":"target"')) return null;
      const when = reveal.when === 'your first main phase of the game' ? { step: 'main1', whose: 'you' } : { step: 'upkeep', ...(reveal.when === 'your first upkeep' ? { whose: 'you' } : {}) };
      return { kind: 'static', text: original, effect: { type: 'opening_reveal', ...when, effects } } satisfies StaticAbility;
    }
    if (!/^If (?:~|this card) is in your opening hand, you may begin the game with (?:it|~) on the battlefield\.$/.test(line)) return null;
    return { kind: 'static', text: original, effect: { type: 'begin_on_battlefield' } } satisfies StaticAbility;
  },
};

/** CR 722.3a: "This creature enters prepared." */
export const entersPreparedRule: GrammarRule = {
  id: 'enters_prepared',
  parse(line, original) {
    if (line !== '~ enters prepared.') return null;
    return { kind: 'static', text: original, effect: { type: 'enters_prepared' } } satisfies StaticAbility;
  },
};

export const entersDayRule: GrammarRule = {
  id: 'enters_day',
  parse(line, original) {
    if (line !== "If it's neither day nor night, it becomes day as ~ enters.") return null;
    const node: StaticAbility = { kind: 'static', text: original, effect: { type: 'enters_day' } };
    return node;
  },
};

/**
 * CR 605.1b / 106.12a: triggered mana abilities — "Whenever enchanted land is tapped for mana, its controller adds an
 * additional {G}" (Wild Growth), "Whenever you tap a Swamp for mana, add an additional {B}" (Crypt Ghast),
 * "Whenever a Forest is tapped for mana, its controller adds an additional {G}", "… add one mana of any type that
 * land produced" (Mirari's Wake). They resolve at once, as the mana ability does.
 */
/** Silent Arbiter: "No more than one creature can attack each combat."; Crawlspace: "No more than two creatures can attack you each combat." */
export const combatLimitRule: GrammarRule = {
  id: 'combat_limit',
  parse(line, original) {
    const m = /^No more than (one|two|three) creatures? can (attack|block)( you)? each combat\.$/.exec(line);
    if (!m || (m[3] && m[2] === 'block')) return null;
    const amount = { one: 1, two: 2, three: 3 }[m[1] as 'one' | 'two' | 'three'];
    return { kind: 'static', text: original, effect: { type: 'combat_limit', what: m[2], amount, ...(m[3] ? { you: true } : {}) } } as StaticAbility;
  },
};

/** CR 106.12b: Mana Reflection, Nyxbloom Ancient — "If you tap a permanent for mana, it produces three times as much of that mana instead." */
export const manaMultiplierRule: GrammarRule = {
  id: 'mana_multiplier',
  parse(line, original) {
    // Virtue of Strength: "If you tap a basic land for mana, …".
    const m = /^If you tap a (permanent|basic land) for mana, it produces (twice|three times) as much of that mana instead\.$/.exec(line);
    return m ? ({ kind: 'static', text: original, effect: { type: 'mana_multiplier', factor: m[2] === 'twice' ? 2 : 3, ...(m[1] === 'basic land' ? { basicLand: true } : {}) } } as StaticAbility) : null;
  },
};

/**
 * Rules about what mana does, on a permanent: Trinisphere: "As long as this artifact is untapped, each spell that would cost
 * less than three mana to cast costs three mana to cast."; Damping Sphere: "If a land is tapped for two or more mana, it
 * produces {C} instead of any other type and amount."; Thran Portal: "Mana abilities of this land cost an additional 1 life
 * to activate."
 */
export const manaRuleRule: GrammarRule = {
  id: 'mana_rule',
  parse(line, original) {
    const make = (effect: EffectNode) => ({ kind: 'static', text: original, effect }) as StaticAbility;
    const floor = /^[Ee]ach spell that would cost less than (\w+) mana to cast costs \1 mana to cast\.$/.exec(line);
    const n = floor ? parseAmount(floor[1]!) : null;
    if (typeof n === 'number') return make({ type: 'spell_cost_floor', amount: n });
    if (/^If a land is tapped for two or more mana, it produces \{C\} instead of any other type and amount\.$/.test(line)) return make({ type: 'lands_make', mana: 'C', one: true, atLeast: 2 });
    const life = /^Mana abilities of ~ cost an additional (\d+) life to activate\.$/.exec(line);
    return life ? make({ type: 'mana_ability_cost', life: Number(life[1]) }) : null;
  },
};

export const manaTriggerRule: GrammarRule = {
  id: 'mana_trigger',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    if (!env) return null;
    // High Tide: "Until end of turn, whenever a player taps an Island for mana, that player adds an additional {U}." — a
    // spell that sets up a triggered mana ability for the rest of the turn.
    const thisTurn = /^Until end of turn, (whenever .+)$/.exec(line);
    if (thisTurn) {
      const inner = this.parse(thisTurn[1]!.replace(/^w/, 'W'), thisTurn[1]!, ctx) as TriggeredAbility | null;
      return inner ? ({ kind: 'spell', text: original, effects: [{ type: 'mana_trigger_this_turn', ability: inner }] } as AbilityNode) : null;
    }
    const enchanted = /^Whenever enchanted (?:land|Forest|Plains|Island|Swamp|Mountain) is tapped for mana, its controller adds (?:an additional )?(.+)\.$/.exec(line);
    // Forsaken Monument: "Whenever you tap a permanent for {C}, add an additional {C}."
    // Regal Behemoth: "Whenever you tap a land for mana while you're the monarch, add an additional one mana of any color."
    const yours = /^Whenever you tap (?:a|an) (.+?) for (?:mana|\{([WUBRGC])\})( while you're the monarch)?, add (?:an additional )?(.+)\.$/.exec(line);
    const anyone =
      /^Whenever (?:a|an) (.+?) is tapped for mana, its controller adds (?:an additional )?(.+)\.$/.exec(line) ??
      /^Whenever a player taps (?:a|an) (.+?) for mana, that player adds (?:an additional )?(.+)\.$/.exec(line);
    // Caged Sun: "Whenever a land's ability causes you to add one or more mana of the chosen color, add an additional one
    // mana of that color." (CR 106.12a)
    if (/^Whenever a land's ability causes you to add one or more mana of the chosen color, add an additional one mana of that color\.$/.test(line)) {
      return { kind: 'triggered', text: original, trigger: { type: 'tapped_for_mana', subject: { ref: 'all', filter: { types: ['Land'], controller: 'you' } }, producedColor: 'chosen' }, effects: [{ type: 'add_mana', options: [['chosen']] }] } as TriggeredAbility;
    }
    // Gauntlet of Power: "Whenever a basic land is tapped for mana of the chosen color, its controller adds an additional one
    // mana of that color."
    const ofChosen = /^Whenever a (basic land|land) is tapped for mana of the chosen color, its controller adds an additional one mana of that color\.$/.exec(line);
    if (ofChosen) {
      const pf = parseFilter(ofChosen[1]!, new Binder(env));
      if (!pf) return null;
      return { kind: 'triggered', text: original, trigger: { type: 'tapped_for_mana', subject: { ref: 'all', filter: pf.filter }, its: true, producedColor: 'chosen' }, effects: [{ type: 'add_mana', options: [['chosen']] }] } as TriggeredAbility;
    }
    const m = enchanted ?? yours ?? anyone;
    if (!m) return null;
    const producedColor = yours?.[2];
    const manaText = enchanted ? enchanted[1]! : yours ? yours[4]! : m[2]!;
    let subject: Ref = { ref: 'attached' };
    if (!enchanted) {
      const pf = parseFilter(`${m[1]!}${yours ? ' you control' : ''}`, new Binder(env));
      if (!pf || pf.plural || pf.filter.zone) return null;
      subject = { ref: 'all', filter: pf.filter };
    }
    let effect: AddManaEffect | null = null;
    if (/^one mana of any type that (?:land|permanent|creature|artifact token) produced$/.test(manaText)) effect = { type: 'add_mana', produced: true };
    else if (manaText === 'one mana of the chosen color') effect = { type: 'add_mana', options: [['chosen']] };
    else if (MANA_RUN.test(manaText) && !/[X\/]/.test(manaText)) effect = parseManaProduction(manaText) as AddManaEffect | null;
    // Fertile Ground: "one mana of any color"; Market Festival: "two mana in any combination of colors" (chosen as the
    // mana ability resolves, CR 605.3b).
    else if (/^(?:one mana of any color|two mana in any combination of colors)$/.test(manaText)) effect = parseManaProduction(manaText) as AddManaEffect | null;
    // Elvish Guidance: "{G} for each Elf on the battlefield".
    if (!effect && /^\{[WUBRGC]\} for each /.test(manaText)) {
      const own = new Binder(env);
      const l = parseEffectText(`Add ${manaText}.`, own);
      if (l?.length === 1 && l[0]!.type === 'add_mana' && !own.targets.length) effect = l[0]! as AddManaEffect;
    }
    if (!effect) return null;
    return { kind: 'triggered', text: original, trigger: { type: 'tapped_for_mana', subject, ...(yours ? {} : { its: true }), ...(producedColor ? { producedColor } : {}), ...(yours?.[3] ? { while: { type: 'monarch' } } : {}) }, effects: [effect] } as TriggeredAbility;
  },
};

/**
 * CR 401.? / 601.3: "You may play lands from the top of your library" (Oracle of Mul Daya), "You may cast creature spells
 * from the top of your library" (Eladamri), "You may play lands and cast spells from the top of your library".
 */
export const topPermissionRule: GrammarRule = {
  id: 'top_permission',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    // The Reality Chip: "As long as ~ is attached to a creature, you may …"; Augur of Autumn: "As long as you control three
    // or more creatures with different powers, …" — only while that holds.
    const gated = /^As long as (.+?), you may (.+)$/.exec(line);
    const condition = gated && env ? parseCondition(gated[1]!, new Binder(env)) : null;
    if (gated && !condition) return null;
    // Fortune Teller's Talent: "you may play cards from the top of your library" — lands and spells.
    const body = (gated ? `You may ${gated[2]}` : line).replace(/^You may play cards from the top of your library\.$/, 'You may play lands and cast spells from the top of your library.');
    // Bolas's Citadel: "… If you cast a spell this way, pay life equal to its mana value rather than pay its mana cost."
    // Crystal Skull, Isu Spyglass: "You may play historic lands and cast historic spells from the top of your library."
    const m = /^You may (?:(play (?:(historic) )?lands)(?: and )?)?(?:cast (.+?))? from the top of your library\.( If you cast a spell this way, pay life equal to its mana value rather than pay its mana cost\.)?$/.exec(body)?.filter((_, i) => i !== 2) ?? null;
    const landWord = /^You may play (historic) lands/.exec(body)?.[1];
    if (!env || !m || (!m[1] && !m[2]) || (m[3] && !m[2])) return null;
    const effect: EffectNode = { type: 'top_permission', ...(m[1] ? { lands: true } : {}), ...(landWord ? { landFilter: { historic: true } } : {}), ...(m[3] ? { lifeCost: true } : {}), ...(condition ? { condition } : {}) };
    if (m[2]) {
      let phrase = m[2];
      // "Angel spells and Human spells", "instant and sorcery spells"
      const two = /^(\w+) spells and (\w+) spells$/.exec(phrase);
      if (two) phrase = `${two[1]} or ${two[2]} spells`;
      phrase = phrase.replace(/^(\w+) and (\w+) spells/, '$1 or $2 spells');
      if (phrase === 'spells') effect.spells = {};
      else {
        const first = phrase.split(' ')[0]!.replace(/,$/, '');
        const pf = parseFilter(isSubtype(first) ? phrase : phrase.replace(/^\w/, (c) => c.toLowerCase()), new Binder(env));
        if (!pf || !pf.plural || pf.filter.zone !== 'stack') return null;
        const { zone: _z, ...filter } = pf.filter;
        effect.spells = filter;
      }
    }
    return { kind: 'static', text: original, effect } as StaticAbility;
  },
};

/**
 * Nightveil Specter: "You may play lands and cast spells from among cards exiled with this creature."; The Temporal Anchor:
 * "During your turn, you may play cards exiled with ~."; Rona: "You may cast spells from among cards exiled with ~."; Pick
 * Up the Pace: "… as long as you attacked this turn." — the cards this object exiled (CR 601.3, 305.1, 607.2a).
 */
export const exilePlayRule: GrammarRule = {
  id: 'exile_play',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    if (!env) return null;
    const m = /^(?:During your turn, (?:as long as ([^,]+), |if ([^,]+), )?)?you may (play lands and cast spells from among|play|cast (?:\w+ )?spells from among|play lands from among) (?:the )?cards (?:(you own) )?exiled with (?:~|this (?:creature|artifact|enchantment|permanent|Class|land))(?: as long as (.+?)| by (.+?) in addition to paying their other costs)?\.$/i.exec(line);
    if (!m) return null;
    const b = new Binder(env);
    const conditions: ConditionNode[] = [];
    if (/^During your turn/.test(line)) conditions.push({ type: 'your_turn', value: true });
    for (const text of [m[1], m[2], m[5]]) {
      if (!text) continue;
      const c = parseCondition(text, b);
      if (!c) return null;
      conditions.push(c);
    }
    // Dawnhand Dissident: "creature spells from among cards you own …, by removing three counters from among creatures you control
    // in addition to paying their other costs".
    const kind = /^cast (\w+) spells/i.exec(m[3]!)?.[1];
    const kinds = kind ? parseFilter(`${kind} spells`, b)?.filter : {};
    const extra = m[6] ? choiceCost(imperative(m[6]), b) : undefined;
    if (!kinds || extra === null) return null;
    const { zone: _z, ...filter } = { ...kinds, ...(m[4] ? { owner: 'you' as const } : {}) };
    const what = m[3]!.toLowerCase().replace(/^cast \w+ spells/, 'cast spells');
    // "you may play cards exiled with ~" — lands and spells.
    const condition: ConditionNode | undefined = conditions.length > 1 ? ({ type: 'and', all: conditions } as ConditionNode) : conditions[0];
    return {
      kind: 'static',
      text: original,
      effect: { type: 'exile_play', ...(what !== 'cast spells from among' ? { lands: true } : {}), ...(what !== 'play lands from among' ? { spells: true } : {}), ...(Object.keys(filter).length ? { filter } : {}), ...(extra ? { cost: { other: [extra] } } : {}), ...(condition ? { condition } : {}) },
    } as StaticAbility;
  },
};

/**
 * Lurrus of the Dream-Den: "Once during each of your turns, you may cast a permanent spell with mana value 2 or less from
 * your graveyard."; Karador, Gisa and Geralf, Rivaz of the Claw, Danitha (CR 601.3).
 */
export const graveyardCastRule: GrammarRule = {
  id: 'graveyard_cast',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    // Muldrotha, the Gravetide: "During each of your turns, you may play a land and cast a permanent spell of each permanent
    // type from your graveyard."
    if (env && /^During each of your turns, you may play a land and cast a permanent spell of each permanent type from your graveyard\.$/.test(line)) {
      return { kind: 'static', text: original, effect: { type: 'graveyard_cast', filter: {}, eachType: true, lands: true } } as StaticAbility;
    }
    // Yawgmoth's Agenda: "You may play lands and cast spells from your graveyard."
    if (env && /^You may play lands and cast spells from your graveyard\.$/.test(line)) return { kind: 'static', text: original, effect: { type: 'graveyard_cast', filter: {}, lands: true } } as StaticAbility;
    // Exploration Broodship: "… from your graveyard by sacrificing a land in addition to paying its other costs."
    // Kess, Dissident Mage: "… If a spell cast this way would be put into your graveyard, exile it instead."
    const exiles = / If a spell cast this way would be put into your graveyard, exile it instead\.$/.test(line);
    if (exiles) line = line.replace(/ If a spell cast this way would be put into your graveyard, exile it instead\.$/, '');
    const m = /^Once during each of your turns, you may cast (?:a|an) (.+? spell(?: with [^,]+)?) from your graveyard(?: by (sacrificing (?:a|an) [a-z]+) in addition to paying its other costs)?\.$/.exec(line);
    if (!env || !m) return null;
    const words = m[1]!.split(' ');
    const phrase = isSubtype(words[0]!) ? m[1]! : m[1]!.replace(/^\w/, (c) => c.toLowerCase());
    const b = new Binder(env);
    const pf = parseFilter(phrase.replace(/ or /, ' or ').replace(/^(\w+) and (\w+) spell/, '$1 or $2 spell'), b);
    if (!pf || pf.plural || pf.filter.zone !== 'stack') return null;
    const { zone: _z, ...filter } = pf.filter;
    const extra = m[2] ? choiceCost(m[2].replace(/^sacrificing/, 'Sacrifice'), b) : undefined;
    if (extra === null) return null;
    return { kind: 'static', text: original, effect: { type: 'graveyard_cast', filter, oncePerTurn: true, ...(extra ? { cost: { other: [extra] } } : {}), ...(exiles ? { exileOnLeave: true } : {}) } } as StaticAbility;
  },
};

/**
 * Training Grounds, Zirda: "Activated abilities of creatures you control cost {2} less to activate. This effect can't
 * reduce the mana in that cost to less than one mana." (CR 601.2f)
 */
export const abilityCostReductionRule: GrammarRule = {
  id: 'ability_cost_reduction',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    const zirda = /^Abilities you activate that aren't mana abilities cost \{(\d+)\} less to activate\. This effect can't reduce the mana in that cost to less than one mana\.$/.exec(line);
    if (zirda) return { kind: 'static', text: original, effect: { type: 'ability_cost_reduction', byYou: true, amount: Number(zirda[1]), minOne: true } } as StaticAbility;
    // Fighter Class: "Equip abilities you activate cost {2} less to activate." (CR 702.6a: generic mana only, CR 601.2f)
    // Auriok Steelshaper: "Equip costs you pay cost {1} less." — the same.
    // Silver-Fur Master: "Ninjutsu abilities you activate cost {1} less to activate." (commander ninjutsu too, CR 702.49d)
    // Fluctuator: "Cycling abilities you activate cost {2} less to activate." (typecycling too, CR 702.29f)
    // Which keyword's abilities: `keyword`, as on "Whenever you activate a cycling ability".
    const ofKeyword = /^(Equip|Cycling|Ninjutsu) abilities you activate cost \{(\d+)\} less to activate\.$/.exec(line) ?? /^(Equip) costs you pay cost \{(\d+)\} less\.$/.exec(line);
    if (ofKeyword) return { kind: 'static', text: original, effect: { type: 'ability_cost_reduction', byYou: true, keyword: ofKeyword[1]!.toLowerCase(), amount: Number(ofKeyword[2]) } } as StaticAbility;
    // Fervent Champion: "Equip abilities you activate that target this creature cost {3} less to activate."; Bladehold War-Whip: "Equip
    // abilities you activate of other Equipment cost {1} less to activate."
    const equips = /^Equip abilities you activate (?:that target (~|enchanted creature)|of (other Equipment)) cost \{(\d+)\} less to activate\.$/.exec(line);
    if (equips) {
      const targets = equips[1] ? { targets: { objects: equips[1] === '~' ? { isSource: true } : { attachedToSource: true } } } : { filter: { subtypes: ['Equipment'], other: true } };
      return { kind: 'static', text: original, effect: { type: 'ability_cost_reduction', byYou: true, keyword: 'equip', amount: Number(equips[3]), ...targets } } as StaticAbility;
    }
    // Power Artifact: "Enchanted artifact's activated abilities cost {2} less to activate. This effect can't reduce …"
    const attached = /^(?:Enchanted|Equipped) (?:artifact|creature|permanent|land)'s activated abilities cost \{(\d+)\} less to activate\.( This effect can't reduce the mana in that cost to less than one mana\.)?$/.exec(line);
    if (attached) return { kind: 'static', text: original, effect: { type: 'ability_cost_reduction', filter: { sourceAttachedTo: true }, amount: Number(attached[1]), ...(attached[2] ? { minOne: true } : {}) } } as StaticAbility;
    const m = /^Activated abilities of (.+?) cost \{(\d+)\} less to activate\.( This effect can't reduce the mana in that cost to less than one mana\.)?$/.exec(line);
    if (!env || !m) return null;
    const pf = parseFilter(m[1]!.replace(/ and /g, ' or '), new Binder(env));
    if (!pf || !pf.plural || pf.filter.zone) return null;
    // Blossoming Tortoise: without the clause, down to nothing.
    return { kind: 'static', text: original, effect: { type: 'ability_cost_reduction', filter: pf.filter, amount: Number(m[2]), ...(m[3] ? { minOne: true } : {}) } } as StaticAbility;
  },
};

/** Terror of the Peaks: "Spells your opponents cast that target this creature cost an additional 3 life to cast." */
export const targetLifeTaxRule: GrammarRule = {
  id: 'target_life_tax',
  parse(line, original) {
    const m = /^Spells your opponents cast that target (?:~|this creature|this permanent) cost an additional (\w+) life to cast\.$/.exec(line);
    const n = m ? parseAmount(m[1]!) : null;
    return typeof n === 'number' ? ({ kind: 'static', text: original, effect: { type: 'target_life_tax', life: n } } as StaticAbility) : null;
  },
};

/**
 * Underworld Breach: "Each nonland card in your graveyard has escape. The escape cost is equal to the card's mana cost
 * plus exile three other cards from your graveyard." (CR 702.138a)
 */
export const grantedEscapeRule: GrammarRule = {
  id: 'granted_escape',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    const m = /^Each (.+?) in your graveyard has escape\. The escape cost is equal to (?:the card's|its) mana cost plus exile (\w+) other cards from your graveyard\.$/.exec(line);
    if (!env || !m) return null;
    const n = parseAmount(m[2]!);
    const pf = parseFilter(`${m[1]} in your graveyard`, new Binder(env));
    if (typeof n !== 'number' || !pf || pf.plural) return null;
    const { zone: _z, owner: _o, ...filter } = pf.filter;
    return { kind: 'static', text: original, effect: { type: 'grant_escape', filter, exile: n } } as StaticAbility;
  },
};

/** Six: "During your turn, nonland permanent cards in your graveyard have retrace." (CR 702.81a) */
export const grantedRetraceRule: GrammarRule = {
  id: 'granted_retrace',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    const m = /^(During your turn, )?(?:Each )?(.+?) in your graveyard (?:has|have) retrace\.$/.exec(line);
    if (!env || !m) return null;
    const pf = parseFilter(`${m[2]} in your graveyard`, new Binder(env));
    if (!pf) return null;
    const { zone: _z, owner: _o, ...filter } = pf.filter;
    return { kind: 'static', text: original, effect: { type: 'grant_retrace', filter, ...(m[1] ? { condition: { type: 'your_turn', value: true } } : {}) } } as StaticAbility;
  },
};

/** Lier, Disciple of the Drowned: "Each instant and sorcery card in your graveyard has flashback. The flashback cost is equal to that card's mana cost." */
export const grantedFlashbackRule: GrammarRule = {
  id: 'granted_flashback',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    const m = /^(.+?) (?:has|have) flashback\. The flashback cost is equal to (?:its|that card's|their) mana cost\.$/.exec(line);
    if (!env || !m) return null;
    const what = parseObjectRef(m[1]!.replace(/^\w/, (c) => c.toLowerCase()), new Binder(env));
    if (!what || what.ref.ref !== 'all' || (what.ref.filter as ObjectFilter | undefined)?.zone !== 'graveyard') return null;
    return { kind: 'static', text: original, effect: { type: 'continuous', affected: what.ref, keywords: [{ id: 'flashback', costIsManaCost: true }] } } as StaticAbility;
  },
};

export const additionalCostRule: GrammarRule = {
  id: 'additional_cost',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    const m = /^As an additional cost to cast ~, (.+)\.$/.exec(line);
    if (!env || !m) return null;
    // CR 701.67a: "As an additional cost to cast this spell, waterbend {5}" / "waterbend {X}" — that much more mana, each
    // generic of which an untapped artifact or creature may pay by tapping.
    const bend = /^waterbend \{(\d+|X)\}$/.exec(m[1]!);
    if (bend) return { kind: 'static', text: original, effect: { type: 'additional_mana', mana: `{${bend[1]}}`, waterbend: bend[1] === 'X' ? 'X' : Number(bend[1]) } } as StaticAbility;
    const b = new Binder(env);
    const said = m[1]!.replace(/^\w/, (c) => c.toUpperCase());
    // (An X in it is announced as the spell is cast, CR 601.2b: Nahiri's Sacrifice.)
    const more = costItem(said, b);
    const cost = choiceCost(said, b, true) ?? (more?.length === 1 ? more[0]! : null);
    if (cost) return { kind: 'static', text: original, effect: { type: 'additional_cost', cost } } as StaticAbility;
    // "sacrifice a creature or pay {3}", "sacrifice a creature, discard a card, or pay 4 life" (CR 118.8): one of them.
    const part = (s: string): Cost | null => {
      const mana = /^pay ((?:\{[^}]+\})+)$/.exec(s);
      if (mana) return MANA_RUN.test(mana[1]!) ? { mana: mana[1]! } : null;
      const c = choiceCost(s.replace(/^\w/, (x) => x.toUpperCase()), b);
      return c ? { other: [c] } : null;
    };
    const text = m[1]!;
    // Every way of cutting it at ", " / " or " / ", or " into parts that each read as a cost ("sacrifice an artifact or creature" stays whole).
    const cuts = (s: string): Cost[] | null => {
      const one = part(s);
      if (one) return [one];
      const re = /,? or |, /g;
      for (let hit = re.exec(s); hit; hit = re.exec(s)) {
        const head = part(s.slice(0, hit.index));
        if (!head) continue;
        const rest = cuts(s.slice(hit.index + hit[0].length));
        if (rest) return [head, ...rest];
      }
      return null;
    };
    if (!/ or /.test(text)) return null;
    const options = cuts(text);
    if (!options || options.length < 2) return null;
    return { kind: 'static', text: original, effect: { type: 'additional_cost_choice', options } } as StaticAbility;
  },
};

/**
 * CR 603.2d: "If an artifact or creature entering causes a triggered ability of a permanent you control to trigger, that
 * ability triggers an additional time." (Panharmonicon, Teysa Karlov, Isshin, Veyran); "If a triggered ability of a Shaman
 * or another Wizard you control triggers, that ability triggers an additional time." (Harmonic Prodigy, Roaming Throne);
 * and "Creatures entering don't cause abilities to trigger." (Torpor Orb, Hushbringer, Elesh Norn's second line).
 */
export const triggerExtraRule: GrammarRule = {
  id: 'trigger_extra',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    if (!env) return null;
    const b = new Binder(env);
    const make = (node: Omit<TriggerExtraNode, 'type'>): StaticAbility => ({ kind: 'static', text: original, effect: { type: 'trigger_extra', ...node } });
    // "another Elemental you control", "a Shaman or another Wizard you control"
    const filterOf = (text: string, plural = false): ObjectFilter | null => {
      let other = false;
      const t = text
        .replace(/^another /, () => ((other = true), 'a '))
        .replace(/^(an? \w+) or another (\w+)/, (_m, a: string, w: string) => ((other = true), `${a} or ${w}`))
        .replace(/^(\w+s) and (\w+s)$/, '$1 or $2');
      const pf = parseFilter(t, b);
      if (!pf || pf.plural !== plural || pf.filter.zone) return null;
      return { ...pf.filter, ...(other ? { other: true } : {}) };
    };
    type Cause = NonNullable<TriggerExtraNode['cause']>;
    const causeOf = (text: string): Cause | null => {
      if (text === 'you casting or copying an instant or sorcery spell') return { event: 'cast_copy', filter: { types: ['Instant', 'Sorcery'] } };
      if (text === 'a player drawing a card') return { event: 'draw' };
      if (text === 'you gaining life') return { event: 'gain_life' };
      const m = /^(.+?) (entering(?: or leaving)?(?: the battlefield)?|dying|attacking|dealing combat damage to a player)$/.exec(text);
      if (!m) return null;
      const filter = filterOf(m[1]!);
      if (!filter) return null;
      const event: Cause['event'] = /^entering or leaving/.test(m[2]!) ? 'enters_or_leaves' : m[2]!.startsWith('entering') ? 'enters' : m[2] === 'dying' ? 'dies' : m[2] === 'attacking' ? 'attacks' : 'combat_damage_player';
      return { event, ...(Object.keys(filter).length ? { filter } : {}) };
    };
    const caused = /^If (.+?) causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time\.$/.exec(line);
    if (caused) {
      const cause = causeOf(caused[1]!);
      return cause ? make({ cause, source: { controller: 'you' }, permanent: true }) : null;
    }
    const of = /^If a triggered ability of (.+?) triggers, (?:it|that ability) triggers an additional time\.$/.exec(line);
    if (of) {
      if (of[1] === 'equipped creature') return make({ sourceAttached: true, permanent: true });
      if (of[1] === 'a permanent you control') return make({ source: { controller: 'you' }, permanent: true });
      // Cloud, Midgar Mercenary.
      if (of[1] === '~ or an Equipment attached to it') return make({ source: { anyOf: [{ isSource: true }, { subtypes: ['Equipment'], attachedTo: 'self' }] } as ObjectFilter, permanent: true });
      // Echoes of Eternity: "a colorless spell you control or another colorless permanent you control" — cast triggers too.
      if (of[1] === 'a colorless spell you control or another colorless permanent you control') {
        return make({ source: { controller: 'you', colorless: true, anyOf: [{ zone: 'stack' }, { zone: 'battlefield', other: true }] } });
      }
      const source = filterOf(of[1]!);
      return source ? make({ source, permanent: true }) : null;
    }
    // Torpor Orb, Hushbringer ("entering or dying"), Elesh Norn ("… abilities of permanents your opponents control …").
    const none = /^(.+?) entering(?: the battlefield)?( or dying)? don't cause abilities( of permanents your opponents control)? to trigger\.$/.exec(line);
    if (none) {
      const filter = filterOf(none[1]!, true);
      if (!filter) return null;
      const cause: Cause = { event: none[2] ? 'enters_or_dies' : 'enters', ...(Object.keys(filter).length ? { filter } : {}) };
      return make({ cause, none: true, ...(none[3] ? { source: { controller: 'opponent' }, permanent: true } : {}) });
    }
    return null;
  },
};

/**
 * A condition on a static ability, read once for every static ability that can have one (CR 611.3a: it holds only while
 * the condition does): "As long as [condition], …", "… as long as [condition]", "… if [condition]", "… unless
 * [condition]". The rules above each read the wordings their own cards use. A line none of them reads is read here:
 * the ability without its condition, by whichever rule reads that, and the condition given to it — only for the kinds
 * of static ability the engine checks a condition for (CONDITIONAL_STATICS). Last in the list: it never takes a line
 * from another rule.
 */
export const conditionalStaticRule: GrammarRule = {
  id: 'conditional_static',
  parse(line, original, ctx) {
    const env = envOf(ctx);
    if (!modifiersOn() || !env || !line.endsWith('.') || line.includes('\n')) return null;
    const t = line.slice(0, -1);
    const splits: { rest: string; cond: string; not?: true }[] = [];
    const front = /^As long as (.+?), (.+)$/.exec(t);
    if (front) splits.push({ cond: front[1]!, rest: front[2]!.replace(/^\w/, (c) => c.toUpperCase()) });
    for (const [word, not] of [[' as long as ', false], [' unless ', true], [' if ', false]] as const) {
      for (const m of t.matchAll(new RegExp(word, 'g'))) splits.push({ rest: t.slice(0, m.index), cond: t.slice(m.index! + word.length), ...(not ? { not: true as const } : {}) });
    }
    for (const s of splits) {
      let inner: AbilityNode | null = null;
      for (const rule of GRAMMAR_RULES) {
        if (rule === conditionalStaticRule) continue;
        inner = rule.parse(`${s.rest}.`, original, ctx);
        if (inner) break;
      }
      if (!inner || inner.kind !== 'static' || inner.gate || !CONDITIONAL_STATICS.includes(inner.effect.type) || inner.effect.condition) continue;
      // "… if it has a sleep counter on it": what the ability is about.
      const b = new Binder(env);
      const about = (inner.effect as { affected?: Ref }).affected;
      if (about && (about.ref === 'self' || about.ref === 'attached')) b.it = about;
      const cond = parseCondition(s.cond, b);
      if (!cond || b.targets.length) continue;
      return { ...inner, text: original, effect: { ...inner.effect, condition: s.not ? { type: 'not', cond } : cond } } as StaticAbility;
    }
    return null;
  },
};

export const GRAMMAR_RULES: GrammarRule[] = [
  topPermissionRule,
  exilePlayRule,
  encodedRule,
  graveyardCastRule,
  manaTriggerRule,
  manaMultiplierRule,
  manaRuleRule,
  combatLimitRule,
  grantedFlashbackRule,
  grantedEscapeRule,
  grantedRetraceRule,
  targetLifeTaxRule,
  abilityCostReductionRule,
  chapterRule,
  entersWithCountersRule,
  entersTappedUnlessRule,
  everyCreatureTypeRule,
  asEntersRule,
  entersAsCopyRule,
  reanimateAuraRule,
  deckRule,
  optionalUntapRule,
  prototypeRule,
  asUnblockedRule,
  specialActionDiscountRule,
  castRestrictionRule,
  spellKeywordRule,
  costModifierRule,
  quantityReplacementRule,
  triggerExtraRule,
  staticPreventionRule,
  exileInsteadRule,
  selfReplacementRule,
  castOptionRule,
  reboundRule,
  xColorRule,
  ignoreLandwalkRule,
  designationRule,
  entersDayRule,
  entersPreparedRule,
  exertRule,
  openingHandRule,
  enterWithCounterRule,
  tributeRule,
  enterWithCounterChoiceRule,
  perTargetCostRule,
  resolveToHandRule,
  returnIfPaidRule,
  additionalCostRule,
  continuousRule,
  triggeredRule,
  activatedRule,
  spellRule,
  conditionalStaticRule,
];

export { splitSentences };
export type { AbilityNode };

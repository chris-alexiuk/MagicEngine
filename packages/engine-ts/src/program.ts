import { plainCopy } from './clone.js';
import type { ActivatedAbility, ConditionNode, EffectNode, FaceDef, Program, TargetSpec } from '@mtg/schema';
import { chars, keywordAbilities, onceOf, usableAbilities } from './characteristics.js';
import { faceOf } from './zones.js';
import { canAutomate } from './registry.js';
import { RulesError, type CompiledProgram, type GameObject, type GameState } from './types.js';

/**
 * Turns the compiled programs of a spell or ability (with modes chosen) into the one
 * list of target specs and effects the engine runs. Target indexes in later programs
 * are shifted so every effect points at the right spec.
 */
export function flatten(programs: Program[], modes: number[] | undefined, holds?: (c: ConditionNode) => boolean, allModes = false): CompiledProgram {
  const specs: TargetSpec[] = [];
  const effects: EffectNode[] = [];
  const add = (targets: TargetSpec[] | undefined, list: EffectNode[]) => {
    const offset = specs.length;
    // "… target creature that player controls" in a mode: its reference to the mode's earlier target, renumbered too.
    // Quandrix Command: "… up to three target cards from their graveyard" (owned by the mode's target player) likewise.
    specs.push(...(targets ?? []).map((t) => (offset && (t.filter?.controlledBy || t.filter?.ownedBy) ? shiftTargets(t, offset) : t)));
    effects.push(...list.map((e) => shiftTargets(e, offset)));
  };
  let usedModes = false;
  let manual = false;
  for (const p of programs) {
    if ((p as { manual?: true }).manual) manual = true;
    if (p.modes) {
      // CR 700.2a / CR 700.2d: the chosen modes, each at most once, followed in printed order.
      const chosen = modes ?? [];
      if (usedModes) throw new RulesError('Only one modal choice is supported per spell or ability.');
      usedModes = true;
      // "If you control a commander as you cast this spell, you may choose both instead."
      // CR 702.42a: entwine chooses every mode.
      const bonus = !allModes && p.modes.bonus && holds?.(p.modes.bonus.condition);
      const max = allModes ? p.modes.options.length : bonus ? Math.max(p.modes.max, p.modes.bonus!.max) : p.modes.max;
      // Pyrrhic Strike: "If this spell's additional cost was paid, choose both instead." — both.
      const min = bonus && p.modes.bonus!.exact ? max : p.modes.min;
      if (chosen.length < min || chosen.length > max) {
        throw new RulesError(`Choose ${min === max ? min : `${min}–${max}`} mode(s).`);
      }
      // CR 700.2d: "You may choose the same mode more than once" — each time is its own instance, with its own targets.
      if ((!p.modes.repeat && new Set(chosen).size !== chosen.length) || chosen.some((m) => !p.modes!.options[m])) {
        throw new RulesError('Choose each mode at most once.');
      }
      // CR 700.2i: pawprint modes add up to no more than the budget ("up to five {P} worth of modes").
      if (p.modes.budget !== undefined && chosen.reduce((n, m) => n + (p.modes!.options[m]!.weight ?? 1), 0) > p.modes.budget) {
        throw new RulesError(`Choose up to ${p.modes.budget} {P} worth of modes.`);
      }
      // A mode the compiler couldn't read is done by hand where it comes, the others as written (CR 700.2) — unless
      // it has targets of its own, which the engine can't ask for: then the whole of it is resolved by hand.
      const byHand = (m: number) => Boolean(p.modes!.options[m]!.manual);
      const step = (m: number): EffectNode[] => [{ type: 'manual', text: p.modes!.options[m]!.text }];
      for (const m of [...chosen].sort((a, b) => a - b)) add(p.modes.options[m]!.targets, byHand(m) ? step(m) : p.modes.options[m]!.effects);
      if (chosen.some((m) => byHand(m) && /\btarget\b/i.test(p.modes!.options[m]!.text))) manual = true;
    }
    // CR 601.2c: chosen as it's cast — kicked, or the gift promised — so its targets are those of what it will do.
    if (p.variant && holds?.(p.variant.condition)) add(p.variant.targets, p.variant.effects);
    else add(p.targets, p.effects);
  }
  if (modes?.length && !usedModes) throw new RulesError('That isn’t modal.');
  return { specs, effects, ...(manual ? { manual: true as const } : {}) };
}

/** "Choose one that hasn't been chosen [this turn] —": the modes this object's ability can't choose now. */
export function usedModes(g: GameState, source: { id: string; zcc: number } | null | undefined, ability: Program & { text: string }): number[] {
  const how = ability.modes?.unchosen;
  if (!how || !source) return [];
  const rec = g.modesChosen?.[`${source.id}:${source.zcc}:${ability.text}`];
  return rec && (how === 'ever' || rec.turn === g.turn) ? rec.modes : [];
}

/** Remembers the modes chosen as the ability is activated or put on the stack (CR 700.2a–b); refuses one used already. */
/** "Choose one that hasn't been chosen this turn": that none of these modes has been. */
export function checkModes(g: GameState, source: { id: string; zcc: number } | null | undefined, ability: Program & { text: string }, modes: readonly number[] | undefined): void {
  if (!ability.modes?.unchosen || !source || !modes?.length) return;
  if (modes.some((m) => usedModes(g, source, ability).includes(m))) throw new RulesError('That mode has already been chosen.');
}

export function recordModes(g: GameState, source: { id: string; zcc: number } | null | undefined, ability: Program & { text: string }, modes: readonly number[] | undefined): void {
  if (!ability.modes?.unchosen || !source || !modes?.length) return;
  const used = usedModes(g, source, ability);
  if (modes.some((m) => used.includes(m))) throw new RulesError('That mode has already been chosen.');
  g.modesChosen ??= {};
  g.modesChosen[`${source.id}:${source.zcc}:${ability.text}`] = { turn: g.turn, modes: [...used, ...modes] };
}

/** CR 702.47c: a spell with more text after its own (spliced cards' rules text): its targets come after the spell's. */
export function appendProgram(base: CompiledProgram, extra: CompiledProgram): CompiledProgram {
  const offset = base.specs.length;
  return {
    specs: [...base.specs, ...extra.specs],
    effects: [...base.effects, ...extra.effects.map((e) => shiftTargets(e, offset))],
    ...(base.manual || extra.manual ? { manual: true as const } : {}),
  };
}

function shiftTargets<T>(node: T, offset: number): T {
  if (offset === 0) return plainCopy(node);
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = walk(x);
      if (out.ref === 'target' && typeof out.index === 'number') out.index = out.index + offset;
      return out;
    }
    return v;
  };
  return walk(node) as T;
}

/** Every effect in a program, including those inside modes and "may" wrappers. */
function allEffects(p: Program): EffectNode[] {
  const out: EffectNode[] = [];
  const visit = (list: EffectNode[]) => {
    for (const e of list) {
      out.push(e);
      if (Array.isArray(e.effects)) visit(e.effects as EffectNode[]);
    }
  };
  visit(p.effects);
  for (const m of p.modes?.options ?? []) visit(m.effects);
  if (p.variant) visit(p.variant.effects);
  return out;
}

/** True when the engine has a handler for every effect a program can produce. */
export function programRuns(p: Program): boolean {
  let v = RUNS.get(p);
  if (v === undefined) {
    v = canAutomate({ effects: allEffects(p) });
    if (Object.isFrozen(p)) RUNS.set(p, v);
  }
  return v;
}
const RUNS = new WeakMap<Program, boolean>();

/** The spell programs of an instant or sorcery face, or null if players must resolve it (some line unparsed). */
export function spellPrograms(face: FaceDef): Program[] | null {
  if (face.unparsed.length) return null;
  // A keyword can stand for a spell ability (ascend on an instant or sorcery, CR 702.131a): it is printed first, and is
  // carried out first.
  // (Cipher, CR 702.99a, is printed last: "Then you may exile this spell card …".)
  const last = face.keywords.filter((k) => k.id === 'cipher');
  const programs = [...keywordAbilities(face.keywords.filter((k) => !last.includes(k))), ...face.abilities, ...keywordAbilities(last)].filter((a) => a.kind === 'spell');
  return programs.every(programRuns) ? programs : null;
}

/**
 * The non-mana activated abilities an object can use from where it is now, in a stable
 * order: printed ones, then those its keywords stand for (equip, cycling… compiled from
 * CR 702). Most work on the battlefield; some only from the hand (cycling, CR 702.29a).
 */
export function activatedAbilities(g: GameState, o: GameObject): readonly ActivatedAbility[] {
  return onceOf(g, o, 'activated', () => activatedNow(g, o));
}

/**
 * What the uses of an ability with a limit ("Activate only once each turn.") are counted under. A printed one's place among
 * the object's abilities is the same all game. One it was given — Marvin has every ability of the creatures beside him —
 * moves up and down the list as they come and go: that is counted by its text, with as many uses as it has of it.
 */
export function usesOf(g: GameState, o: GameObject, index: number, ability: ActivatedAbility, all: readonly ActivatedAbility[]): { key: number; copies: number } {
  if (faceOf(g, o).abilities.includes(ability)) return { key: index, copies: 1 };
  const text = ability.text ?? JSON.stringify(ability);
  let h = 7;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) >>> 0;
  return { key: 1000 + h, copies: all.filter((a) => (a.text ?? JSON.stringify(a)) === text).length };
}

function activatedNow(g: GameState, o: GameObject): readonly ActivatedAbility[] {
  // CR 602.5: "its activated abilities can't be activated" (Arrest).
  if (o.zone === 'battlefield') {
    const rules = chars(g, o).rules;
    if (rules.has('cant_activate') || rules.has('cant_activate_nonmana')) return [];
  }
  return usableAbilities(g, o, programRuns);
}

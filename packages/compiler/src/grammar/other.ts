import type { AbilityNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { parseTypeLine } from '../typeline.js';

/**
 * "Other" than what?
 *
 * On a creature, "other creatures you control" are those other than it. On something that isn't a creature the words
 * compare with what the sentence is about: "Enchanted creature gets +1/+1 for each other creature you control" (Bravado),
 * "Target creature you control deals damage equal to its power to each other creature" (Chandra's Ignition), "Create X
 * Soldier tokens. … destroy all other creatures" (Martial Coup), "Whenever a Mountain you control enters, if you control at
 * least five other Mountains" (Valakut, which is no Mountain).
 *
 * The readers of nouns write down `other`, meaning the source. This goes over an ability once it is read whole: where the
 * source can't be among the objects spoken of, `other` becomes `otherThan` what it is. (With nothing else spoken of, all of
 * them are other: `other` says so as it is.) An ability with several things it could be is left unread (null).
 */
type Json = Record<string, unknown>;
const isObject = (x: unknown): x is Json => typeof x === 'object' && x !== null && !Array.isArray(x);
/** Abilities given to something else, or a token's, are about that thing (they were read as its own). */
const ELSEWHERE = new Set(['abilities', 'keywords', 'token', 'spell']);
const TARGET: Ref = { ref: 'target', index: 0 };
/** What a sentence is about: one thing, nothing, or more than one. */
type About = Ref | null | 'several';

export function settleOther(node: AbilityNode, typeLine: string): AbilityNode | null {
  if (!JSON.stringify(node).includes('"other":true')) return node;
  const mine = parseTypeLine(typeLine);
  // (A Vehicle, a Spacecraft, and whatever attacks or blocks — Restless Prairie — is a creature when it matters.)
  if (mine.types.includes('Creature') || mine.subtypes.some((t) => t === 'Vehicle' || t === 'Spacecraft')) return otherTokens(node);
  if (node.kind === 'triggered' && /^\{"type":"(?:attacks|blocks)","subject":\{"ref":"self"\}/.test(JSON.stringify(node.trigger))) return node;
  /** Could the source itself be meant by this filter, so that "other" means other than it? */
  const canBe = (f: ObjectFilter): boolean => {
    if (f.zone && f.zone !== 'battlefield') return true;
    const kinds = [f, ...(f.anyOf ?? [])].filter((x) => x.types || x.subtypes);
    if (!kinds.length) return true;
    return kinds.some((x) => (!x.types || x.types.some((t) => mine.types.includes(t))) && (!x.subtypes || x.subtypes.some((s) => mine.subtypes.includes(s))));
  };

  let open = false;
  /** Every `other` in `x` that can't mean the source is what `about` is. */
  const walk = (x: unknown, about: About): unknown => {
    if (Array.isArray(x)) return x.map((v) => walk(v, about));
    if (!isObject(x)) return x;
    const out: Json = {};
    for (const [k, v] of Object.entries(x)) out[k] = ELSEWHERE.has(k) ? v : walk(v, about);
    // (A filter has no `type` or `kind`; what "spells cast this turn", "moved this way" and the like say with `other` they say themselves.)
    if (out.other !== true || 'type' in out || 'kind' in out || canBe(out as ObjectFilter)) return out;
    if (about === 'several') open = true;
    if (!about || about === 'several') return out;
    const { other: _o, ...rest } = out;
    return { ...rest, otherThan: about };
  };

  if (node.kind === 'static') {
    const effect = node.effect as unknown as Json;
    const host: Ref | null = mine.subtypes.includes('Aura') || mine.subtypes.includes('Equipment') ? { ref: 'attached' } : null;
    const done = walk(effect, host);
    return open ? null : ({ ...node, effect: done } as AbilityNode);
  }

  const triggered = node.kind === 'triggered';
  const subject = triggered ? ((node.trigger as unknown as Json).subject as Ref | undefined) : undefined;
  const event: Ref | null = subject?.ref === 'attached' ? subject : subject?.ref === 'all' ? { ref: 'trigger_object' } : null;
  /** What a program's sentences are about, one after the other. */
  const program = (p: Json, from: About): Json => {
    const targets = (p.targets as { what: string; count?: number; countX?: boolean }[] | undefined) ?? [];
    const one = targets.length === 1 && targets[0]!.what !== 'player' && (targets[0]!.count ?? 1) === 1 && !targets[0]!.countX;
    let about: About = one ? TARGET : targets.some((t) => t.what !== 'player') ? 'several' : from;
    let group: ObjectFilter | null = null;
    const step = (e: EffectNode): EffectNode => {
      // "…, then put a counter on each other Wizard token you control" — than the one just created.
      if (e.type === 'create_token') {
        const made = walk(e, about) as EffectNode;
        about = { ref: 'created' };
        return made;
      }
      const what = e.what as (Ref & { filter?: ObjectFilter }) | undefined;
      // In Oketra's Name: "Zombies you control get +2/+1 … Other creatures you control get +1/+1" — those that aren't Zombies.
      if (group?.subtypes && what?.ref === 'all' && what.filter?.other && !canBe(what.filter)) {
        const { other: _o, ...rest } = what.filter;
        return { ...e, what: { ref: 'all', filter: { ...rest, notSubtypes: [...group.subtypes] } } } as EffectNode;
      }
      // Run: "Attacking creatures you control get +1/+0 for each other attacking creature" — each of them is one of those counted.
      if (what?.ref === 'all' && e.type === 'modify') {
        const less = (n: unknown): unknown => {
          if (!isObject(n) || n.kind !== 'count' || !(n.filter as ObjectFilter).other || canBe(n.filter as ObjectFilter)) return n;
          const { other: _o, ...rest } = n.filter as ObjectFilter;
          const among = Object.entries(rest).every(([k, v]) => JSON.stringify((what.filter as Json)[k]) === JSON.stringify(v));
          return among && (n.times ?? 1) === 1 ? { ...n, filter: rest, plus: Number(n.plus ?? 0) - 1 } : n;
        };
        e = { ...e, ...(e.power !== undefined ? { power: less(e.power) } : {}), ...(e.toughness !== undefined ? { toughness: less(e.toughness) } : {}) } as EffectNode;
      }
      const f = what?.ref === 'all' ? what.filter : undefined;
      const done = Array.isArray(e.effects) || Array.isArray(e.then) || Array.isArray(e.else) ? inside(e) : (walk(e, about) as EffectNode);
      group = f && Object.keys(f).every((k) => k === 'controller' || k === 'subtypes') ? f : null;
      return done;
    };
    /** "If …, …": its effects follow on from what came before. */
    const inside = (e: EffectNode): EffectNode => {
      const out: Json = {};
      for (const [k, v] of Object.entries(e)) out[k] = (k === 'effects' || k === 'then' || k === 'else') && Array.isArray(v) ? (v as EffectNode[]).map(step) : ELSEWHERE.has(k) ? v : walk(v, about);
      return out as unknown as EffectNode;
    };
    const out: Json = { ...p, ...(Array.isArray(p.effects) ? { effects: (p.effects as EffectNode[]).map(step) } : {}) };
    if (isObject(p.variant)) out.variant = program(p.variant, from);
    if (isObject(p.modes)) out.modes = { ...p.modes, options: ((p.modes.options as Json[] | undefined) ?? []).map((o) => program(o, from)) };
    return out;
  };
  const done = program(node as unknown as Json, event);
  // (Targets that have to be different are told apart as they are chosen: CR 115.3. `other` stays on them.)
  if (done.condition) done.condition = walk(done.condition, event);
  return open ? null : (done as unknown as AbilityNode);
}

/** Abyssal Harvester: "Create a token that's a copy of it, … . Then exile all other Nightmare tokens you control." — than the one just made. */
function otherTokens(node: AbilityNode): AbilityNode {
  const { effects } = node as unknown as { effects?: EffectNode[] };
  if (!Array.isArray(effects)) return node;
  const settled = effects.map((e, i): EffectNode => {
    const what = e.what as (Ref & { filter?: ObjectFilter }) | undefined;
    if (e.type !== 'move' || effects[i - 1]?.type !== 'create_token' || what?.ref !== 'all' || !what.filter?.other || !what.filter.token) return e;
    const { other: _o, ...filter } = what.filter;
    return { ...e, what: { ref: 'all', filter: { ...filter, otherThan: { ref: 'created' } } } } as EffectNode;
  });
  return { ...node, effects: settled } as unknown as AbilityNode;
}

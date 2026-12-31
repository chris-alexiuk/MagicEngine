import type { AbilityNode } from '@mtg/schema';
import { isCreatureType } from './words.js';

type Spec = { what?: string; filter?: { types?: string[]; subtypes?: string[]; other?: boolean }; text?: string };

/** What kinds of permanent a filter asks for, as far as it says. */
const typesOf = (f: Spec['filter']): string[] | null => f?.types ?? (f?.subtypes?.length ? (f.subtypes.every(isCreatureType) ? ['Creature'] : []) : null);

/**
 * "Target creature you control fights another target creature" (CR 115.3): other than the first target, not other than the permanent whose
 * ability it is — Ulvenwald Tracker can be the second. Where no earlier target is that kind of thing, "other" is about the source: "Attach up to one
 * target Equipment to her. Then up to one other target attacking creature gets +X/+0".
 */
export const apartFromEarlier = <T extends { abilities: AbilityNode[] }>(read: T): T => {
  const look = (x: unknown): void => {
    if (Array.isArray(x)) return x.forEach(look);
    if (!x || typeof x !== 'object') return;
    const targets = (x as { targets?: unknown }).targets;
    if (Array.isArray(targets)) {
      (targets as Spec[]).forEach((spec, i) => {
        if (!i || !spec?.filter?.other || !/\b(?:an)?other target/i.test(spec.text ?? '')) return;
        const [its, before] = [typesOf(spec.filter), (targets as Spec[]).slice(0, i).filter((s) => s.what === 'object' || s.what === 'any')];
        const alike = (s: Spec) => {
          const theirs = typesOf(s.filter);
          return !theirs || !its || theirs.some((t) => its.includes(t));
        };
        if (before.some(alike)) {
          const { other: _, ...rest } = spec.filter;
          spec.filter = rest;
        }
      });
    }
    Object.values(x).forEach(look);
  };
  for (const a of read.abilities) if (a.kind !== 'spell') look(a);
  return read;
};

import type { CardDef } from '@mtg/schema';
import type { Judge, Key } from './judge.js';

/**
 * Every card opponents might have, held against every key spell: what stops it, from the hand or from the battlefield; what is
 * in the way just by being there; and which protections beat what stops it. The engine decides all of it (judge.ts).
 */
export interface Survey {
  /** Key spell → what an opponent can answer it with → the protections that beat that answer. */
  answers: Record<string, Record<string, string[]>>;
  /** The same for abilities of permanents opponents already have. */
  abilities: Record<string, Record<string, string[]>>;
  /** Key spell → permanents that stop it by being on the battlefield. */
  hate: Record<string, string[]>;
  /** An artifact that does it by an ability → the answers that are none any more once it lies there: what counters it as it is cast. */
  early: Record<string, string[]>;
}

export interface Asked {
  keys: readonly Key[];
  cards: readonly CardDef[];
  /** Spells that protect. (What lies on the battlefield and taxes or counters what opponents cast depends on how they pay: pods.ts.) */
  protections: readonly string[];
}

const instant = (c: CardDef): boolean => c.faces.some((f) => f.types.includes('Instant') || /\bflash\b/i.test(f.oracle) || /from your hand|Discard this card:|Channel/i.test(f.oracle));
const permanent = (c: CardDef): boolean => !c.faces[0]!.types.some((t) => t === 'Instant' || t === 'Sorcery') && !c.faces[0]!.types.includes('Land');
const active = (c: CardDef): boolean => c.faces[0]!.abilities.some((a) => a.kind === 'activated' && !('mana' in a && a.mana));

export function survey(judge: Judge, asked: Asked, progress: (text: string) => void = () => undefined): Survey {
  const out: Survey = { answers: {}, abilities: {}, hate: {}, early: {} };
  for (const key of asked.keys) {
    if (!judge.works(key)) { progress(`${key.name}: doesn't work in the engine`); continue; }
    const answers: Record<string, string[]> = {}, abilities: Record<string, string[]> = {}, hate: string[] = [];
    const odd = (what: string, e: unknown): void => progress(`${key.name} / ${what}: ${e instanceof Error ? e.message : String(e)}`);
    for (const c of asked.cards) {
      try {
        if (instant(c) && judge.stops(key, c.name)) answers[c.name] = asked.protections.filter((p) => judge.beats(key, c.name, p));
      } catch (e) { odd(c.name, e); }
      if (!permanent(c)) continue;
      try {
        if (judge.blocks(key, c.name)) { hate.push(c.name); continue; }
        if (active(c) && judge.stops(key, c.name, 'battlefield')) abilities[c.name] = asked.protections.filter((p) => judge.beats(key, c.name, p, 'battlefield'));
      } catch (e) { odd(c.name, e); }
    }
    out.answers[key.name] = answers; out.abilities[key.name] = abilities; out.hate[key.name] = hate;
    // An artifact that does it by an ability has to resolve first: what counters it then is an answer just as well (one that is both has to be beaten either way).
    if (key.kind === 'staff' || key.kind === 'cauldron') {
      const cast: Key = { name: key.name, kind: 'engine' }, early: string[] = [];
      for (const c of asked.cards) {
        try {
          if (!instant(c) || !judge.stops(cast, c.name)) continue;
          const beaten = asked.protections.filter((p) => judge.beats(cast, c.name, p));
          if (!answers[c.name]) early.push(c.name);
          answers[c.name] = answers[c.name] ? answers[c.name]!.filter((p) => beaten.includes(p)) : beaten;
        } catch (e) { odd(c.name, e); }
      }
      out.early[key.name] = early;
    }
    progress(`${key.name}: ${Object.keys(answers).length} answers, ${Object.keys(abilities).length} abilities, ${hate.length} in the way`);
  }
  return out;
}

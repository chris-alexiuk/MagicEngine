import { activatedAbilities, legalActions, type Action, type GameState } from '@mtg/engine';
import type { Sheet } from './sheets.js';
import { FOES, ME, deal, does, must, named, plainly, plays, put, rich, uses, type Find } from './stage.js';

/**
 * Which answer stops which spell, and what beats that answer: found out by playing it in the engine, not from a list someone
 * wrote. A position in which the spell would do what it is for, everyone with all the mana they want; then an opponent tries
 * the answer in every way it can be used, and I try the protection in every way.
 */

export interface Setting {
  find: Find;
  commander: string;
  star: string;
  /** Something for a spell that needs another creature: an opponent's. */
  creature: string;
}

export type Key = Pick<Sheet, 'name' | 'kind'>;

/** Is what the star does at work: the star itself with me, or something of mine that can do what it does. */
export function atWork(g: GameState, star: string): boolean {
  if (named(g, ME, star, 'battlefield')) return true;
  const texts = new Set(g.cards[star]!.faces[0]!.abilities.filter((a) => a.kind === 'activated').map((a) => a.text));
  return texts.size > 0 && legalActions(g, ME).some((a) => a.type === 'activate' && texts.has(activatedAbilities(g, g.objects[a.object]!)[a.ability]?.text ?? ''));
}

/** The moment before the key spell (or ability), and what success looks like. */
export function scene(set: Setting, key: Key, mine: readonly string[], foe: readonly string[], theirs?: string): { g: GameState; good: (g: GameState) => boolean } {
  const { star, commander } = set;
  const lasting = key.kind === 'engine', other = lasting || key.kind === 'goalspell';
  let g = deal(set.find, { commanders: [commander], mine: [...new Set([key.name, ...mine, star])], foes: [theirs ? [...foe, theirs] : foe, [set.creature]], islands: 16 });
  // The star far down in the library, where no stray card taken from the top finds it.
  g = { ...g, zones: { ...g.zones, library: { ...g.zones.library, [ME]: [...g.zones.library[ME]!].sort((a, b) => Number(g.objects[a]!.card === star) - Number(g.objects[b]!.card === star)) } } };
  // What an opponent has had there was there first: what it does as it enters is done with.
  if (theirs) g = put(g, FOES[0], theirs, 'battlefield');
  const home = key.kind === 'staff' || key.kind === 'cauldron' ? 'battlefield' : 'hand';
  g = put(g, ME, commander, 'battlefield');
  g = put(g, ME, key.name, home);
  if (key.kind === 'reanimate' || key.kind === 'cauldron') g = put(g, ME, star, 'graveyard');
  if (key.kind === 'show') g = put(g, ME, star, 'hand');
  g = put(g, FOES[1], set.creature, 'battlefield');
  for (const c of mine) if (c !== key.name) g = put(g, ME, c, 'hand');
  const hand = g.zones.hand[ME]!.length;
  const good = lasting ? (x: GameState) => Boolean(named(x, ME, key.name, 'battlefield')) : other ? (x: GameState) => x.zones.hand[ME]!.length > hand : (x: GameState) => atWork(x, star);
  return { g: rich(g), good };
}

export class Judge {
  constructor(readonly set: Setting) {}
  private readonly ways = new Map<string, Action>();

  /** The way the key spell is cast when nobody minds: found once for each. */
  private cast(g: GameState, key: Key, good: (g: GameState) => boolean): GameState {
    const known = this.ways.get(key.name);
    for (const a of known ? [known, ...uses(g, ME, key.name)] : uses(g, ME, key.name)) {
      const next = does(g, a);
      if (next && plays(next, good)) { this.ways.set(key.name, a); return next; }
    }
    throw new Error(`${key.name} doesn't do it in the engine even with nobody in the way`);
  }

  /**
   * What a spell does to the star, for one whose words weren't read (sheets.ts): it is cast with the star in the library, the
   * hand, the graveyard, and where the star ends up says what it is. `face`: the half of a split card that does it.
   */
  finds(name: string): { kind: 'poly' | 'reanimate' | 'show' | 'outlet' | 'entomb'; face: number } | null {
    const inGrave = (g: GameState): boolean => g.zones.graveyard[ME]!.some((id) => g.objects[id]!.card === this.set.star);
    const tries = [['reanimate', 'reanimate', null], ['show', 'show', null], ['poly', 'poly', null], ['outlet', 'show', inGrave], ['entomb', 'poly', inGrave]] as const;
    for (const [kind, as, other] of tries) {
      try {
        const s = scene(this.set, { name, kind: as }, [], []);
        for (const a of uses(s.g, ME, name, 24)) {
          if (a.type !== 'cast' || a.alt) continue;
          const next = does(s.g, a);
          if (next && plays(next, other ?? s.good, { n: 200 })) return { kind, face: a.face ?? 0 };
        }
      } catch { /* not that */ }
    }
    return null;
  }

  works(key: Key): boolean {
    try {
      const s = scene(this.set, key, [], []);
      this.cast(s.g, key, s.good);
      return true;
    } catch { return false; }
  }

  /** The ways this answer of an opponent's stops the key spell: positions with it on the stack (or done). */
  private stopping(key: Key, answer: string, mine: readonly string[], from: 'hand' | 'battlefield'): { after: GameState; good: (g: GameState) => boolean }[] {
    const s = scene(this.set, key, mine, from === 'hand' ? [answer] : [], from === 'battlefield' ? answer : undefined);
    let g = rich(from === 'hand' ? put(s.g, FOES[0], answer, 'hand') : s.g);
    g = this.cast(g, key, s.good);
    if (g.pending) return [];
    g = must(g, { type: 'pass', player: ME });
    const out: { after: GameState; good: (g: GameState) => boolean }[] = [];
    if (g.priority !== FOES[0]) return [];
    for (const a of uses(g, FOES[0], answer, 24)) {
      const next = does(g, a);
      if (!next || next.pending) continue;
      const left = { n: 400 };
      if (!plays(next, s.good, left) && left.n > 0) out.push({ after: next, good: s.good });
      if (out.length >= 4) break;
    }
    return out;
  }

  stops(key: Key, answer: string, from: 'hand' | 'battlefield' = 'hand'): boolean {
    return this.stopping(key, answer, [], from).length > 0;
  }

  /** A permanent of an opponent's that is in the way just by being there. */
  blocks(key: Key, permanent: string): boolean {
    let s: ReturnType<typeof scene>;
    try { s = scene(this.set, key, [], [], permanent); } catch { return false; }
    if (!named(s.g, FOES[0], permanent, 'battlefield')) return false;
    try { this.cast(s.g, key, s.good); return false; } catch { return true; }
  }

  /** Whether this protection, cast on top of the answer, gets the key spell through — whichever way the answer is used. */
  beats(key: Key, answer: string, protection: string, from: 'hand' | 'battlefield' = 'hand'): boolean {
    const ways = this.stopping(key, answer, [protection], from);
    if (!ways.length) return false;
    return ways.every(({ after, good }) => {
      /* whenever I could, as long as it matters: at once, or once a storm of copies is there */
      let g = after;
      for (let i = 0; i < 24 && g.stack.length; i++) {
        if (g.pending) { g = plainly(g); continue; }
        if (g.priority === ME && uses(g, ME, protection, 60).some((a) => {
          const next = does(g, a);
          return Boolean(next && plays(next, good, { n: 250 }));
        })) return true;
        g = must(g, { type: 'pass', player: g.priority! });
      }
      return false;
    });
  }
}

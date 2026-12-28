import type { AbilityNode, CardDef, ContinuousEffectNode, FaceDef, KeywordInstance } from '@mtg/schema';
import type { GameState } from './types.js';

/**
 * What kinds of abilities the cards of a game have at all. The engine keeps asking "does anything in play say that …?"
 * about dozens of things, and in most games no card says most of them: `inGame` answers those without looking at the
 * board. Only ever a shortcut — "yes" means the board has to be looked at.
 *
 * A kind is a static ability's kind of effect ('player_rule'), 'when:' and what a triggered ability triggers on, 'keyword:'
 * and a printed keyword, 'rule:' and a rule for players ('rule:flash'), 'any player', or one of the notes below, for questions about one part of a continuous effect.
 */
export type Kind = string;

/** Looked up like a kind of effect: the continuous effects that are about a player as well. */
export const ALSO_PLAYER = 'continuous:player';

const BASIC_TYPES = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];
const grantsMana = (kws: KeywordInstance[] | undefined): boolean => Boolean(kws?.some((k) => k.abilities?.some((a) => a.kind === 'activated' && a.mana)));

/** The abilities printed on a face, and those its printed keywords stand for. */
export const allPrinted = (face: FaceDef): AbilityNode[] => [...face.abilities, ...face.keywords.flatMap((k) => k.abilities ?? [])];

function kindsOf(a: AbilityNode): Kind[] {
  if (a.kind === 'triggered') return [`when:${a.trigger.type}`, ...(a.zone === 'graveyard' || a.zone === 'command' ? [`triggers from ${a.zone}`] : [])];
  if (a.kind !== 'static') return [];
  const out: Kind[] = [a.effect.type];
  if (a.effect.type === 'player_rule') out.push(`rule:${String((a.effect as unknown as { rule: string }).rule)}`);
  if (a.effect.type !== 'continuous') return out;
  const e = a.effect as ContinuousEffectNode;
  if (e.alsoPlayer) out.push(ALSO_PLAYER, `rule:${e.alsoPlayer}`);
  if (e.fromGraveyard) out.push('continuous:graveyard');
  if (e.addTypes?.elsewhere) out.push('continuous:elsewhere');
  if (e.addTypes?.chosenType || e.addTypes?.subtypes?.some((s) => BASIC_TYPES.includes(s))) out.push('continuous:land types');
  if (e.loseAbilities || e.landTypes) out.push('continuous:loses');
  if (e.rules?.includes('cant_activate')) out.push('continuous:cant_activate');
  if (grantsMana(e.keywords) || e.abilitiesOf) out.push('continuous:mana');
  if (e.control) out.push('continuous:control');
  if (e.addTypes || e.setTypes || e.loseTypes) out.push('continuous:types');
  if (e.keywords?.length || e.abilitiesOf) out.push('continuous:keywords');
  return out;
}

const OF_CARD = new WeakMap<CardDef, ReadonlySet<Kind>>();
function ofCard(def: CardDef): ReadonlySet<Kind> {
  let v = OF_CARD.get(def);
  if (!v) {
    const kinds = new Set(def.faces.flatMap((f) => [...allPrinted(f).flatMap(kindsOf), ...f.keywords.map((k) => `keyword:${k.id}`)]));
    // "Any player may activate this ability." — its own, or one it gives.
    if (/"anyPlayer":true/.test(JSON.stringify(def.faces))) kinds.add('any player');
    v = kinds;
    if (Object.isFrozen(def)) OF_CARD.set(def, v);
  }
  return v;
}

/** Kept with the table of cards, which is replaced when a token's or an emblem's definition joins it, never changed. */
const OF_GAME = new WeakMap<GameState['cards'], ReadonlySet<Kind>>();
let last: { cards: GameState['cards']; kinds: ReadonlySet<Kind> } | null = null;

export function inGame(g: GameState, kind: Kind): boolean {
  if (last?.cards !== g.cards) {
    let kinds = OF_GAME.get(g.cards);
    if (!kinds) {
      const all = new Set<Kind>();
      for (const def of Object.values(g.cards)) for (const k of ofCard(def)) all.add(k);
      OF_GAME.set(g.cards, (kinds = all));
    }
    last = { cards: g.cards, kinds };
  }
  return last!.kinds.has(kind);
}

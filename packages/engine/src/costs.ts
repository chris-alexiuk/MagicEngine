import type { Color, CostModifierNode, FaceDef, StaticAbility } from '@mtg/schema';
import { matchesFilter, gateOpen, lostAbilities, printedStatics, staticConditionHolds, staticsOf } from './characteristics.js';
import { evalCondition } from './conditions.js';
import { castMatches, casts } from './history.js';
import type { ManaCost } from './mana.js';
import type { EffectContext } from './registry.js';
import { amountOf } from './resolve.js';
import type { GameObject, GameState, ManaColor, PlayerId } from './types.js';
import type { TargetRef } from './types.js';
import { faceOf, abilitySources } from './zones.js';
import { faceDownKindOf } from './face-down.js';
import { fitsTargets } from './targets-filter.js';

/** Whether a permanent's cost change looks at a spell's targets (Icefall Regent, Killian) — then legal casts check them. */
export function targetCostModifiersInPlay(g: GameState): boolean {
  return staticsOf(g, 'cost_modifier').some(([, a]) => Boolean((a.effect as CostModifierNode).targets));
}

/**
 * CR 601.2f: the total cost of a spell is its mana cost (or an alternative cost), plus additional
 * costs and cost increases, minus cost reductions. This applies the increases and reductions
 * from the spell itself ("This spell costs {1} less to cast for each artifact you control") and
 * from permanents ("Creature spells you cast cost {1} less to cast").
 */
/** `targets`: the spell's chosen targets, for "costs {2} less to cast if it targets a tapped creature". */
export function applyCostModifiers(g: GameState, player: PlayerId, spell: GameObject, face: FaceDef, cost: ManaCost, targets?: TargetRef[][]): void {
  const changes: { n: number; color?: Color; change: 'less' | 'more'; coloredOnly?: true }[] = [];
  // CR 708.4: cast face down, it's a 2/2 creature spell with no name, color or mana cost — what the filters see (Dream Chisel:
  // "Face-down creature spells you cast cost {1} less to cast").
  const down = faceDownKindOf(face);
  const asCast: GameObject = down && !spell.faceDown ? { ...spell, zone: 'stack', faceDown: down } : spell;
  const ctxFor = (controller: PlayerId, source: GameObject): EffectContext => ({ g, controller, source, events: [], targets: [], x: 0, memo: {}, eachPlayer: player });

  // CR 113.6e: the spell's own ability works wherever it's cast from (including keywords like affinity, CR 702.41a).
  for (const a of printedStatics(face, 'cost_modifier')) {
    const e = a.effect as CostModifierNode;
    // Torgaar: "for each creature sacrificed this way" — counted from the cost choices as it's cast (see cast()).
    if (!e.self || e.perSacrificed || e.perExiled) continue;
    const ctx = ctxFor(player, spell);
    if (e.condition && !evalCondition(e.condition, ctx)) continue;
    // "… if it targets a tapped creature": one of the chosen targets is like that.
    if (e.targets && !fitsTargets(g, e.targets, targets, player, spell)) continue;
    for (const color of e.colors ?? [e.color]) changes.push({ n: amountOf(ctx, e.amount), ...(color ? { color } : {}), change: e.change, ...(e.coloredOnly ? { coloredOnly: true } : {}) });
    if (e.generic) changes.push({ n: e.generic, change: e.change });
  }
  // Eminence (The Ur-Dragon): a card in the command zone whose cost reduction works from there too.
  const eminent = g.zones.command.filter((id) => {
    const o = g.objects[id];
    return o && !o.emblem && printedStatics(faceOf(g, o), 'cost_modifier').some((a) => (a.effect as CostModifierNode).eminence);
  });
  for (const id of eminent.length ? [...abilitySources(g), ...eminent] : abilitySources(g)) {
    const source = g.objects[id]!;
    const inCommand = source.zone === 'command' && !source.emblem;
    const printedOnes = printedStatics(faceOf(g, source), 'cost_modifier');
    if (!printedOnes.length || (source.zone === 'battlefield' && lostAbilities(g).has(id))) continue;
    for (const a of printedOnes) {
      if (!inCommand && !gateOpen(g, source, a)) continue;
      const e = a.effect as CostModifierNode;
      if (e.self || (inCommand && !e.eminence)) continue;
      const whose = e.who ?? 'each';
      if (whose === 'you' ? player !== source.controller : whose === 'opponents' ? player === source.controller : false) continue;
      const ctx = ctxFor(source.controller, source);
      if (e.filter && !matchesFilter(g, asCast, e.filter, { controller: source.controller, source, anyZone: true })) continue;
      // As its cost is worked out, the spell is still where it's cast from (it moves to the stack after, CR 601.2a's order here).
      if (e.castFrom && !e.castFrom.includes(spell.zone as 'graveyard' | 'exile')) continue;
      if (e.notFromHand && spell.zone === 'hand') continue;
      // Defense Grid: "except during its controller's turn".
      if (e.exceptCastersTurn && g.active === player) continue;
      // Conduit of Ruin: "The first creature spell you cast each turn" — none like it cast before this one this turn.
      if (e.firstEachTurn) {
        // (As they were cast; this spell itself isn't cast yet — the same card cast earlier this turn was another spell.)
        const before = casts(g).filter((c) => c.player === player && !(c.id === spell.id && (c.zcc === undefined || c.zcc === spell.zcc)) && castMatches(g, c, e.filter, { controller: source.controller, source }));
        // Alisaie Leveilleur: "The second spell you cast each turn" — exactly one cast before it.
        if (before.length !== (e.nthEachTurn ?? 1) - 1) continue;
      }
      if (e.condition && !evalCondition(e.condition, ctx)) continue;
      // Killian: "Spells you cast that target a creature cost {2} less to cast."; Monastery Siege: "… that target you or a
      // permanent you control cost {2} more".
      if (e.targets && !fitsTargets(g, e.targets, targets, source.controller, source)) continue;
      for (const color of e.colors ?? [e.color]) changes.push({ n: amountOf(ctx, e.amount), ...(color ? { color } : {}), change: e.change, ...(e.coloredOnly ? { coloredOnly: true } : {}) });
      if (e.generic) changes.push({ n: e.generic, change: e.change });
    }
  }

  // "The next spell you cast this turn costs {1} less to cast."
  for (const n of g.nextSpell ?? []) {
    if (n.player !== player || n.turn !== g.turn || !n.reduce) continue;
    if (!matchesFilter(g, spell, n.filter, { controller: player, source: g.objects[n.source.id] ?? null, anyZone: true })) continue;
    changes.push({ n: n.reduce, change: 'less' });
  }
  // Increases first, then reductions; generic mana can't go below zero (CR 601.2f).
  for (const c of changes) {
    if (c.change !== 'more' || c.n <= 0) continue;
    if (c.color) cost.specific[c.color as ManaColor] = (cost.specific[c.color as ManaColor] ?? 0) + c.n;
    else cost.generic += c.n;
  }
  for (const c of changes) {
    if (c.change !== 'less' || c.n <= 0) continue;
    let n = c.n;
    if (c.color) {
      // A colored reduction takes that color off first, and generic mana with what's left.
      const have = cost.specific[c.color as ManaColor] ?? 0;
      const off = Math.min(have, n);
      cost.specific[c.color as ManaColor] = have - off;
      n -= off;
      // Morophon: "reduces only the amount of colored mana you pay" — a Phyrexian symbol of that color too (CR 107.4f).
      for (let i = cost.phyrexian.length - 1; i >= 0 && n > 0 && c.coloredOnly; i--) {
        if (cost.phyrexian[i]!.includes(c.color as ManaColor)) {
          cost.phyrexian = cost.phyrexian.filter((_, j) => j !== i);
          n--;
        }
      }
      if (c.coloredOnly) continue;
    }
    cost.generic = Math.max(0, cost.generic - n);
  }
}

/**
 * CR 601.2f: Trinisphere: "each spell that would cost less than three mana to cast costs three mana to cast" — looked at once
 * everything else has raised and lowered the cost; what's missing is generic mana, which convoke or delve can still pay.
 */
export function applyCostFloor(g: GameState, cost: ManaCost): void {
  let floor = 0;
  for (const [source, a] of staticsOf(g, 'spell_cost_floor')) if (staticConditionHolds(g, a.effect as never, source)) floor = Math.max(floor, Number(a.effect.amount));
  if (!floor) return;
  const total = cost.generic + Object.values(cost.specific).reduce((n, v) => n + (v ?? 0), 0) + cost.hybrid.length + cost.phyrexian.length;
  if (total < floor) cost.generic += floor - total;
}

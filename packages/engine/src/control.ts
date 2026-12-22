import type { ContinuousEffectNode, StaticAbility } from '@mtg/schema';
import { objectAbilities, staticConditionHolds } from './characteristics.js';
import { removeFromCombat } from './permanents.js';
import type { GameEvent, GameState, PlayerId } from './types.js';
import { moveObject } from './zones.js';

/**
 * Layer 2 (CR 613.1b): control-changing effects. A permanent's controller is the player
 * it entered under (CR 110.2), then each control effect in timestamp order (CR 613.7):
 * static ones like "You control enchanted creature", and resolved ones like
 * "Gain control of target creature until end of turn". The result is written to
 * `controller` so the rest of the engine reads it directly.
 *
 * CR 800.4a / 800.4c: a permanent left under the control of a player who has left the game (they put it onto the
 * battlefield, and no effect gives it to anyone still playing) is exiled.
 */
export function applyControlEffects(g: GameState, events: GameEvent[]): void {
  const changes: { timestamp: number; object: string; zcc: number; to: PlayerId }[] = [];
  for (const id of g.zones.battlefield) {
    const source = g.objects[id]!;
    for (const a of objectAbilities(g, source)) {
      if (a.kind !== 'static' || (a as StaticAbility).effect.type !== 'continuous') continue;
      const e = (a as StaticAbility).effect as ContinuousEffectNode;
      if (e.control !== 'you' || e.affected.ref !== 'attached' || !source.attachedTo || !staticConditionHolds(g, e, source)) continue;
      changes.push({ timestamp: source.timestamp, object: source.attachedTo.id, zcc: source.attachedTo.zcc, to: source.controller });
    }
  }
  for (const e of g.effects) {
    if (!e.control) continue;
    for (const r of e.objects) changes.push({ timestamp: e.timestamp, object: r.id, zcc: r.zcc, to: e.control });
  }
  changes.sort((a, b) => a.timestamp - b.timestamp);

  const nobodys: string[] = [];
  for (const id of g.zones.battlefield) {
    const o = g.objects[id]!;
    let controller = o.baseController ?? o.controller;
    for (const c of changes) if (c.object === id && c.zcc === o.zcc) controller = c.to;
    if (g.players[controller]?.lost) {
      nobodys.push(id);
      continue;
    }
    if (controller === o.controller) continue;
    o.controller = controller;
    // CR 302.6: it hasn't been under its new controller's control since their turn began.
    o.sick = true;
    // CR 506.4: a permanent whose controller changes is removed from combat.
    removeFromCombat(g, id);
    events.push({ type: 'control_changed', object: id, controller });
  }
  for (const id of nobodys) if (g.objects[id]?.zone === 'battlefield') moveObject(g, id, 'exile', events);
}

import { cloneState } from './clone.js';
import type { GameEvent, GameObject, GameState, ObjectId, PlayerId, StackEntry } from './types.js';
import { noteFleeting } from './zones.js';

/**
 * CR 707.10: to copy a spell is to put a copy of it onto the stack. The copy isn't cast; it has
 * the original's characteristics and the choices made for it (modes, X, kicker, targets), and its
 * controller is whoever copied it. It ceases to exist once it leaves the stack (CR 704.5e); a copy
 * of a permanent spell becomes a token as it resolves (CR 608.3f).
 *
 * `orig`: the spell as it last existed on the stack, with `entry` its place there, for one that has left the stack
 * since (CR 608.2h: an ability that says "copy it" copies it even if it has been countered).
 */
export function copySpell(g: GameState, entry: StackEntry & { kind: 'spell' }, controller: PlayerId, events: GameEvent[], orig: GameObject = g.objects[entry.object]!): ObjectId {
  const id = `o${g.nextId++}`;
  const o: GameObject = {
    id,
    card: orig.card,
    owner: controller,
    controller,
    zone: 'stack',
    zcc: 0,
    face: orig.face,
    tapped: false,
    sick: false,
    damage: 0,
    counters: {},
    timestamp: ++g.clock,
    spellCopy: true,
    ...(orig.copyOf ? { copyOf: { ...orig.copyOf } } : {}),
    // CR 707.10: a copy copies the choices made as the spell was cast, the additional and alternative costs paid among
    // them — how many times it was kicked and with which kicker (CR 702.33f), a behold or reveal cost. It wasn't cast,
    // so nothing about the casting itself (what its controller controlled then) carries over.
    cast: {
      by: controller,
      from: 'stack',
      copy: true,
      ...(orig.cast?.kicked ? { kicked: true as const } : {}),
      ...(orig.cast?.kicks !== undefined ? { kicks: orig.cast.kicks } : {}),
      ...(orig.cast?.kickedWith ? { kickedWith: [...orig.cast.kickedWith] } : {}),
      ...(orig.cast?.paid ? { paid: cloneState(orig.cast.paid) } : {}),
    },
  };
  g.objects[id] = o;
  noteFleeting(g, o);
  g.stack.push({ ...cloneState(entry), object: id, controller });
  events.push({ type: 'copied', object: id, of: orig.id, controller });
  return id;
}

/**
 * CR 707.10: a copy of an activated or triggered ability — same source (CR 707.10b), same choices
 * (targets, X, what was paid), controlled by whoever copied it. A copy of an activated ability isn't activated.
 */
export function copyAbility(g: GameState, entry: StackEntry & { kind: 'ability' }, controller: PlayerId, events: GameEvent[]): string {
  const id = `a${g.nextId++}`;
  g.stack.push({ ...cloneState(entry), id, controller });
  events.push({ type: 'copied', object: id, of: entry.id, controller });
  return id;
}

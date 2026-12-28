import { cloneState } from './clone.js';
import { noteFleeting } from './zones.js';
export function copySpell(g, entry, controller, events, orig = g.objects[entry.object]) {__u[3114]=1;
    const id = `o${g.nextId++}`;
    const o = {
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
        ...orig.copyOf ? {
            copyOf: {
                ...orig.copyOf
            }
        } : {},
        cast: {
            by: controller,
            from: 'stack',
            copy: true,
            ...orig.cast?.kicked ? {
                kicked: true
            } : {},
            ...orig.cast?.kicks !== undefined ? {
                kicks: orig.cast.kicks
            } : {},
            ...orig.cast?.kickedWith ? {
                kickedWith: [
                    ...orig.cast.kickedWith
                ]
            } : {},
            ...orig.cast?.paid ? {
                paid: cloneState(orig.cast.paid)
            } : {}
        }
    };
    g.objects[id] = o;
    noteFleeting(g, o);
    g.stack.push({
        ...cloneState(entry),
        object: id,
        controller
    });
    events.push({
        type: 'copied',
        object: id,
        of: orig.id,
        controller
    });
    return id;
}
export function copyAbility(g, entry, controller, events) {__u[3115]=1;
    const id = `a${g.nextId++}`;
    g.stack.push({
        ...cloneState(entry),
        id,
        controller
    });
    events.push({
        type: 'copied',
        object: id,
        of: entry.id,
        controller
    });
    return id;
}

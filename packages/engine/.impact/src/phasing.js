import { hasKeyword } from './characteristics.js';
import { removeFromCombat } from './permanents.js';
export function phaseOut(g, o, events, indirectly = false) {__u[2706]=1;
    const i = g.zones.battlefield.indexOf(o.id);
    if (i < 0) return;
    g.zones.battlefield.splice(i, 1);
    (g.phasedOut ??= []).push(o.id);
    o.phasedOut = indirectly ? 'indirectly' : 'directly';
    removeFromCombat(g, o.id);
    events.push({
        type: 'phased',
        object: o.id,
        out: true
    });
    for (const id of [
        ...g.zones.battlefield
    ]){__u[2707]=1;
        const x = g.objects[id];
        if (x.attachedTo?.id === o.id) phaseOut(g, x, events, true);
    }
}
function phaseIn(g, o, events) {__u[2708]=1;
    g.phasedOut = (g.phasedOut ?? []).filter((id)=>id !== o.id);
    delete o.phasedOut;
    g.zones.battlefield.push(o.id);
    events.push({
        type: 'phased',
        object: o.id,
        out: false
    });
}
export function phasingStep(g, events) {__u[2709]=1;
    const goingOut = g.zones.battlefield.map((id)=>g.objects[id]).filter((o)=>o.controller === g.active && hasKeyword(g, o, 'phasing'));
    const comingIn = (g.phasedOut ?? []).map((id)=>g.objects[id]).filter((o)=>o && o.controller === g.active);
    for (const o of comingIn)phaseIn(g, o, events);
    for (const o of goingOut)if (g.zones.battlefield.includes(o.id)) phaseOut(g, o, events);
}

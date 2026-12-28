import { createObject, noteFleeting } from './zones.js';
export function hasPrepareSpell(g, o) {__u[2744]=1;
    const def = g.cards[o.copyOf?.card ?? o.card];
    return def?.layout === 'prepare' && def.faces.length > 1 && !o.faceDown;
}
export function becomePrepared(g, o, events) {__u[2745]=1;
    if (o.zone !== 'battlefield' || o.prepared || !hasPrepareSpell(g, o)) return;
    o.prepared = true;
    const copy = createObject(g, o.copyOf?.card ?? o.card, o.controller, 'exile');
    copy.face = 1;
    copy.prepareOf = {
        id: o.id,
        zcc: o.zcc
    };
    noteFleeting(g, copy);
    events.push({
        type: 'prepared',
        object: o.id,
        prepared: true
    });
}
export function unprepare(g, o, events) {__u[2746]=1;
    if (!o.prepared) return;
    delete o.prepared;
    for (const id of [
        ...g.zones.exile
    ]){__u[2747]=1;
        const copy = g.objects[id];
        if (copy?.prepareOf?.id === o.id) {__u[2748]=1;
            g.zones.exile = g.zones.exile.filter((x)=>x !== id);
            delete g.objects[id];
        }
    }
    events.push({
        type: 'prepared',
        object: o.id,
        prepared: false
    });
}
export function preparedSource(g, copy, player) {__u[2749]=1;
    const r = copy.prepareOf;
    const o = r ? g.objects[r.id] : undefined;
    if (!o || !r || o.zcc !== r.zcc || o.zone !== 'battlefield' || !o.prepared) return undefined;
    if (player !== undefined && o.controller !== player) return undefined;
    return o;
}

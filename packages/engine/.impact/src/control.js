import { staticConditionHolds, staticsOf } from './characteristics.js';
import { inGame } from './kinds.js';
import { removeFromCombat } from './permanents.js';
import { moveObject } from './zones.js';
export function applyControlEffects(g, events) {__u[1045]=1;
    const changes = [];
    if (inGame(g, 'continuous:control')) {__u[1046]=1;
        for (const [source, a] of staticsOf(g, 'continuous')){__u[1047]=1;
            const e = a.effect;
            if (e.control !== 'you' || e.affected.ref !== 'attached' || !source.attachedTo || !staticConditionHolds(g, e, source)) continue;
            changes.push({
                timestamp: source.timestamp,
                object: source.attachedTo.id,
                zcc: source.attachedTo.zcc,
                to: source.controller
            });
        }
    }
    for (const e of g.effects){__u[1048]=1;
        if (!e.control) continue;
        for (const r of e.objects)changes.push({
            timestamp: e.timestamp,
            object: r.id,
            zcc: r.zcc,
            to: e.control
        });
    }
    changes.sort((a, b)=>a.timestamp - b.timestamp);
    const nobodys = [];
    for (const id of g.zones.battlefield){__u[1049]=1;
        const o = g.objects[id];
        let controller = o.baseController ?? o.controller;
        for (const c of changes)if (c.object === id && c.zcc === o.zcc) controller = c.to;
        if (g.players[controller]?.lost) {__u[1050]=1;
            nobodys.push(id);
            continue;
        }
        if (controller === o.controller) continue;
        o.controller = controller;
        o.sick = true;
        removeFromCombat(g, id);
        events.push({
            type: 'control_changed',
            object: id,
            controller
        });
    }
    for (const id of nobodys)if (g.objects[id]?.zone === 'battlefield') moveObject(g, id, 'exile', events);
}

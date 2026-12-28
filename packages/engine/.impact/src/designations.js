import { evalCondition } from './conditions.js';
import { chars } from './characteristics.js';
import { inGame } from './kinds.js';
import { faceOf } from './zones.js';
export function checkDesignations(g, events) {__u[1920]=1;
    if (!inGame(g, 'keyword:start_your_engines') && !inGame(g, 'designation')) return;
    const printed = (o, id)=>faceOf(g, o).keywords.some((k)=>k.id === id);
    const has = (o, id)=>printed(o, id) && chars(g, o).keywords.some((k)=>k.id === id);
    let engines = null;
    let marking = null;
    for (const id of g.zones.battlefield){__u[1921]=1;
        const o = g.objects[id];
        if (printed(o, 'start_your_engines')) (engines ??= []).push(o);
        for (const k of faceOf(g, o).keywords){__u[1922]=1;
            for (const a of k.abilities ?? []){__u[1923]=1;
                if (a.kind === 'static' && a.effect.type === 'designation') (marking ??= []).push({
                    o,
                    keyword: k.id,
                    name: String(a.effect.name),
                    condition: a.effect.condition
                });
            }
        }
    }
    if (!engines && !marking) return;
    for (const p of g.order){__u[1924]=1;
        const ps = g.players[p];
        if (ps.lost) continue;
        if (ps.speed === undefined && engines?.some((o)=>o.controller === p && has(o, 'start_your_engines'))) {__u[1925]=1;
            ps.speed = 1;
            events.push({
                type: 'speed',
                player: p,
                speed: 1
            });
        }
        for (const m of marking ?? []){__u[1926]=1;
            if (m.o.controller !== p || ps.designations?.[m.name] || !has(m.o, m.keyword)) continue;
            if (evalCondition(m.condition, {
                g,
                controller: p,
                source: m.o,
                events: [],
                targets: [],
                x: 0,
                memo: {}
            })) giveDesignation(g, p, m.name, events);
        }
    }
}
export function giveDesignation(g, p, name, events) {__u[1927]=1;
    const ps = g.players[p];
    if (ps.designations?.[name]) return;
    ps.designations = {
        ...ps.designations ?? {},
        [name]: true
    };
    events.push({
        type: 'designation',
        player: p,
        name
    });
}

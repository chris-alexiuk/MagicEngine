import { faceOf } from './zones.js';
import { hasRule } from './characteristics.js';
import { inGame } from './kinds.js';
const has = (g, o, id)=>faceOf(g, o).keywords.some((k)=>k.id === id);
export function dayNightCard(g, o) {__u[1912]=1;
    return Boolean(g.cards[o.card]?.faces.some((f)=>f.keywords.some((k)=>k.id === 'daybound' || k.id === 'nightbound')));
}
function transformBound(g, events) {__u[1913]=1;
    for (const id of g.zones.battlefield){__u[1914]=1;
        const o = g.objects[id];
        const def = g.cards[o.card];
        if (!def || def.faces.length !== 2 || o.faceDown) continue;
        if ((g.dayNight === 'night' && o.face === 0 && has(g, o, 'daybound') || g.dayNight === 'day' && o.face === 1 && has(g, o, 'nightbound')) && !hasRule(g, o, 'cant_transform')) {__u[1915]=1;
            o.face = o.face === 0 ? 1 : 0;
            events.push({
                type: 'transformed',
                object: o.id,
                face: o.face
            });
        }
    }
}
export function setDayNight(g, to, events) {__u[1916]=1;
    if (g.dayNight === to) return;
    const from = g.dayNight;
    g.dayNight = to;
    events.push({
        type: 'day_night',
        to,
        ...from ? {
            from
        } : {}
    });
    transformBound(g, events);
}
export function checkDayNight(g, previous, events) {__u[1917]=1;
    if (!g.dayNight || previous === undefined) return;
    if (g.dayNight === 'day' && previous === 0) setDayNight(g, 'night', events);
    else if (g.dayNight === 'night' && previous >= 2) setDayNight(g, 'day', events);
}
export function syncDayNight(g, events) {__u[1918]=1;
    if (!inGame(g, 'keyword:daybound') && !inGame(g, 'keyword:nightbound')) return;
    if (!g.dayNight) {__u[1919]=1;
        const bound = g.zones.battlefield.map((id)=>g.objects[id]).filter((o)=>!o.faceDown);
        if (bound.some((o)=>has(g, o, 'daybound'))) setDayNight(g, 'day', events);
        else if (bound.some((o)=>has(g, o, 'nightbound'))) setDayNight(g, 'night', events);
        return;
    }
    transformBound(g, events);
}

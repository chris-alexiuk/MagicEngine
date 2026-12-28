import { drawCard, faceOf, moveObject, zoneList } from './zones.js';
export function dredgeOptions(g, player) {__u[1928]=1;
    const library = zoneList(g, 'library', player).length;
    return zoneList(g, 'graveyard', player).filter((id)=>{__u[1929]=1;
        const n = faceOf(g, g.objects[id]).keywords.find((k)=>k.id === 'dredge')?.n;
        return n !== undefined && library >= n;
    });
}
export function drawOrDredge(g, player, dredge, events) {__u[1930]=1;
    if (!dredge) {__u[1931]=1;
        drawCard(g, player, events);
        return;
    }
    const o = g.objects[dredge];
    const n = faceOf(g, o).keywords.find((k)=>k.id === 'dredge').n;
    for (const id of zoneList(g, 'library', player).slice(0, n))moveObject(g, id, 'graveyard', events);
    moveObject(g, dredge, 'hand', events);
}

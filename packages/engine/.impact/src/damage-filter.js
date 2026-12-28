import { matchesFilter } from './characteristics.js';
function fitsPlayer(players, holder, p) {__u[1901]=1;
    switch(players){
        case 'you':__u[1902]=1;
            return p === holder.controller;
        case 'opponents':__u[1903]=1;
            return p !== holder.controller;
        case 'each':__u[1904]=1;
            return true;
        case 'enchanted':__u[1905]=1;
            return p === holder.attachedToPlayer;
        case 'chosen':__u[1906]=1;
            return holder.chosen?.player !== undefined && p === holder.chosen.player;
        default:__u[1907]=1;
            return false;
    }
}
export function fitsDamage(g, spec, holder, d) {__u[1908]=1;
    if (!spec) return true;
    if (spec.combat !== undefined && spec.combat !== d.combat) return false;
    const ctx = {
        controller: holder.controller,
        source: holder
    };
    if (spec.by && !matchesFilter(g, d.source, spec.by, {
        ...ctx,
        anyZone: true
    })) return false;
    if (spec.players !== undefined || spec.objects !== undefined) {__u[1909]=1;
        if (d.to.kind === 'player') {__u[1910]=1;
            if (!fitsPlayer(spec.players, holder, d.to.player)) return false;
        } else {__u[1911]=1;
            const o = g.objects[d.to.object];
            if (!o || spec.objects === undefined) return false;
            if (spec.objects === 'theirs' ? !fitsPlayer(spec.players, holder, o.controller) : !matchesFilter(g, o, spec.objects, ctx)) return false;
        }
    }
    return !spec.anyOf || spec.anyOf.some((alt)=>fitsDamage(g, alt, holder, d));
}

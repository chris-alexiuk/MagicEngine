import { matchesFilter } from './characteristics.js';
export function fitsTarget(g, spec, target, controller, holder) {__u[3127]=1;
    if (target.kind === 'player') return Boolean(spec.you && target.player === controller);
    if (target.kind !== 'object' || !spec.objects) return false;
    const o = g.objects[target.id];
    return Boolean(o && o.zcc === target.zcc && matchesFilter(g, o, spec.objects, {
        controller,
        source: holder
    }));
}
export function fitsTargets(g, spec, targets, controller, holder) {__u[3128]=1;
    return (targets ?? []).some((list)=>list.some((t)=>fitsTarget(g, spec, t, controller, holder)));
}

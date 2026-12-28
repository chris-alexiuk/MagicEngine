import { matchesFilter, objectAbilities, staticConditionHolds, staticsOf } from './characteristics.js';
import { faceOf } from './zones.js';
import { preparedSource } from './prepare.js';
export function permissionLive(g, p) {__u[2669]=1;
    if (p.lastTurn < g.turn || (p.firstTurn ?? 0) > g.turn) return false;
    return !(p.untilEndStep && p.lastTurn === g.turn && (g.step === 'end' || g.step === 'cleanup'));
}
export function graveyardPermission(g, player, o) {__u[2670]=1;
    if (o.zone !== 'graveyard' || o.owner !== player) return null;
    return graveyardPermissionPass(g, player, o, false) ?? graveyardPermissionPass(g, player, o, true);
}
export function graveyardPermissionCosts(g, key) {__u[2671]=1;
    const [id, zcc] = (key ?? '').split(':');
    const src = id ? g.objects[id] : undefined;
    if (!src || String(src.zcc) !== zcc) return [];
    for (const a of objectAbilities(g, src)){__u[2672]=1;
        if (a.kind === 'static' && (a.effect.type === 'graveyard_cast' || a.effect.type === 'exile_play') && a.effect.cost) return a.effect.cost.other ?? [];
    }
    return [];
}
export function graveyardPermissionExiles(g, key) {__u[2673]=1;
    const [id, zcc] = (key ?? '').split(':');
    const src = id ? g.objects[id] : undefined;
    if (!src || String(src.zcc) !== zcc) return false;
    return objectAbilities(g, src).some((a)=>a.kind === 'static' && a.effect.type === 'graveyard_cast' && Boolean(a.effect.exileOnLeave));
}
function graveyardPermissionPass(g, player, o, withCost) {__u[2674]=1;
    for (const [src, a] of staticsOf(g, 'graveyard_cast')){__u[2675]=1;
        if (src.controller !== player) continue;
        if (Boolean(a.effect.cost) !== withCost) continue;
        if (!staticConditionHolds(g, a.effect, src)) continue;
        if (a.effect.eachType) {__u[2676]=1;
            if (g.active !== player) continue;
            const types = faceOf(g, o).types;
            const slot = [
                'Artifact',
                'Battle',
                'Enchantment',
                'Planeswalker',
                'Creature'
            ].find((t)=>types.includes(t) && !(g.turnLog.graveyardCasts ?? []).includes(`${src.id}:${src.zcc}:${t}`));
            if (slot) return `${src.id}:${src.zcc}:${slot}`;
            continue;
        }
        const key = `${src.id}:${src.zcc}`;
        if (a.effect.oncePerTurn && (g.active !== player || (g.turnLog.graveyardCasts ?? []).includes(key))) continue;
        const filter = a.effect.filter;
        if (filter && !matchesFilter(g, o, filter, {
            controller: player,
            source: src,
            anyZone: true
        })) continue;
        return key;
    }
    for (const grant of g.graveyardGrants ?? []){__u[2677]=1;
        if (grant.player !== player || grant.turn !== g.turn || (g.turnLog.graveyardCasts ?? []).includes(grant.key)) continue;
        if (matchesFilter(g, o, grant.filter, {
            controller: player,
            source: null,
            anyZone: true
        })) return grant.key;
    }
    return null;
}
export function graveyardLandPermission(g, player, o) {__u[2678]=1;
    if (o.zone !== 'graveyard' || o.owner !== player || !faceOf(g, o).types.includes('Land')) return null;
    for (const [src, a] of staticsOf(g, 'graveyard_cast')){__u[2679]=1;
        if (src.controller !== player || !a.effect.lands) continue;
        if (!a.effect.eachType) return `${src.id}:${src.zcc}`;
        const key = `${src.id}:${src.zcc}:Land`;
        if (g.active === player && !(g.turnLog.graveyardCasts ?? []).includes(key)) return key;
    }
    return null;
}
function hasGraveyardPermissions(g, player) {__u[2680]=1;
    if ((g.graveyardGrants ?? []).some((p)=>p.player === player && p.turn === g.turn)) return true;
    return staticsOf(g, 'graveyard_cast').some(([src])=>src.controller === player);
}
function effectPermission(g, player, o, what) {__u[2681]=1;
    return (g.mayPlay ?? []).some((p)=>p.player === player && p.object.id === o.id && p.object.zcc === o.zcc && permissionLive(g, p) && (what === 'spell' || p.mode === 'play'));
}
export function graveyardPermissionUsed(g, player, o) {__u[2682]=1;
    if (o.zone === 'exile') {__u[2683]=1;
        if (!o.exiledBy || effectPermission(g, player, o, 'spell') || castableFromExileItself(g, o) || !exiledWithPermission(g, player, o, 'spell')) return null;
        return `${o.exiledBy.id}:${g.objects[o.exiledBy.id].zcc}`;
    }
    return o.zone === 'graveyard' && !effectPermission(g, player, o, 'spell') ? graveyardPermission(g, player, o) : null;
}
export function mayPlayFrom(g, player, o, what) {__u[2684]=1;
    if (o.zone === 'library') return fromTop(g, player, o, what);
    if (o.zone === 'graveyard' && what === 'spell' && graveyardPermission(g, player, o)) return true;
    if (o.zone === 'exile' && what === 'spell' && o.owner === player && !o.faceDown && castableFromExileItself(g, o)) return true;
    if (o.zone === 'exile' && o.exiledBy && exiledWithPermission(g, player, o, what)) return true;
    return (g.mayPlay ?? []).some((p)=>p.player === player && p.object.id === o.id && p.object.zcc === o.zcc && permissionLive(g, p) && (what === 'spell' || p.mode === 'play'));
}
function exiledWithPermission(g, player, o, what) {__u[2685]=1;
    const src = g.objects[o.exiledBy.id];
    if (!src || src.zone !== 'battlefield' || src.controller !== player) return false;
    return objectAbilities(g, src).some((a)=>{__u[2686]=1;
        if (a.kind !== 'static' || a.effect.type !== 'exile_play') return false;
        if (what === 'land' ? !a.effect.lands : !a.effect.spells) return false;
        return staticConditionHolds(g, a.effect, src) && matchesFilter(g, o, {
            ...a.effect.filter,
            zone: 'exile',
            exiledWithSource: true
        }, {
            controller: player,
            source: src,
            anyZone: true
        });
    });
}
function castableFromExileItself(g, o) {__u[2687]=1;
    return (g.cards[o.card]?.faces[0]?.abilities ?? []).some((a)=>{__u[2688]=1;
        if (a.kind !== 'static' || a.effect.type !== 'cast_option') return false;
        const e = a.effect;
        return Boolean(e.withManaCost && !e.condition && (e.zone === 'exile' || e.alsoExile));
    });
}
export function freePermission(g, player, o) {__u[2689]=1;
    return (g.mayPlay ?? []).some((p)=>p.free && p.player === player && p.object.id === o.id && p.object.zcc === o.zcc && permissionLive(g, p));
}
export function castableForItsCosts(g, player, o) {__u[2690]=1;
    if (o.zone === 'library') return fromTop(g, player, o, 'spell') && !topLifeOnly(g, player, o);
    if (o.zone === 'graveyard' && graveyardPermission(g, player, o)) return true;
    if (o.zone === 'exile' && o.owner === player && !o.faceDown && castableFromExileItself(g, o)) return true;
    if (o.zone === 'exile' && o.exiledBy && exiledWithPermission(g, player, o, 'spell')) return true;
    return (g.mayPlay ?? []).some((p)=>p.player === player && p.object.id === o.id && p.object.zcc === o.zcc && permissionLive(g, p) && !p.free && p.cost === undefined);
}
export function anyColorPermission(g, player, o) {__u[2691]=1;
    const live = (g.mayPlay ?? []).filter((p)=>p.anyColor && p.player === player && p.object.id === o.id && p.object.zcc === o.zcc && permissionLive(g, p));
    return live.some((p)=>p.anyColor === 'type') ? 'type' : live.length ? 'color' : false;
}
export function permissionTax(g, player, o) {__u[2692]=1;
    const live = (g.mayPlay ?? []).filter((p)=>p.player === player && p.object.id === o.id && p.object.zcc === o.zcc && permissionLive(g, p));
    return live.length ? Math.min(...live.map((p)=>p.more ?? 0)) : 0;
}
export function exileOnLeavePermission(g, player, o) {__u[2693]=1;
    return (g.mayPlay ?? []).some((p)=>p.exileOnLeave && p.player === player && p.object.id === o.id && p.object.zcc === o.zcc && permissionLive(g, p));
}
export function permittedFace(g, player, o) {__u[2694]=1;
    if (o.zone !== 'exile') return undefined;
    const live = (g.mayPlay ?? []).filter((p)=>p.player === player && p.object.id === o.id && p.object.zcc === o.zcc && permissionLive(g, p));
    return live.length && live.every((p)=>p.face !== undefined && p.face === live[0].face) ? live[0].face : undefined;
}
export function permissionCost(g, player, o) {__u[2695]=1;
    return (g.mayPlay ?? []).find((p)=>p.cost !== undefined && p.player === player && p.object.id === o.id && p.object.zcc === o.zcc && permissionLive(g, p))?.cost;
}
function fromTop(g, player, o, what) {__u[2696]=1;
    const lib = g.zones.library[player] ?? [];
    if (o.owner !== player || lib[0] !== o.id) return false;
    for (const [src, a] of staticsOf(g, 'top_permission')){__u[2697]=1;
        if (src.controller !== player || !staticConditionHolds(g, a.effect, src)) continue;
        if (what === 'land' && a.effect.lands && (!a.effect.landFilter || matchesFilter(g, o, a.effect.landFilter, {
            controller: player,
            source: src,
            anyZone: true
        }))) return true;
        const spells = a.effect.spells;
        if (what === 'spell' && spells && matchesFilter(g, o, spells, {
            controller: player,
            source: src,
            anyZone: true
        })) return true;
    }
    return false;
}
export function topLifeOnly(g, player, o) {__u[2698]=1;
    const lib = g.zones.library[player] ?? [];
    if (o.zone !== 'library' || o.owner !== player || lib[0] !== o.id) return false;
    let life = false;
    for (const [src, a] of staticsOf(g, 'top_permission')){__u[2699]=1;
        if (src.controller !== player || !staticConditionHolds(g, a.effect, src)) continue;
        const spells = a.effect.spells;
        if (!spells || !matchesFilter(g, o, spells, {
            controller: player,
            source: src,
            anyZone: true
        })) continue;
        if (!a.effect.lifeCost) return false;
        life = true;
    }
    return life;
}
export function playableFromTop(g, player) {__u[2700]=1;
    const top = g.zones.library[player]?.[0];
    const o = top ? g.objects[top] : undefined;
    return o && (fromTop(g, player, o, 'land') || fromTop(g, player, o, 'spell')) ? [
        o.id
    ] : [];
}
export function playableFromExile(g, player) {__u[2701]=1;
    return g.zones.exile.filter((id)=>{__u[2702]=1;
        const o = g.objects[id];
        if (o.prepareOf) return Boolean(preparedSource(g, o, player));
        return mayPlayFrom(g, player, o, 'spell') || mayPlayFrom(g, player, o, 'land');
    });
}
export function playableFromGraveyard(g, player) {__u[2703]=1;
    const statics = hasGraveyardPermissions(g, player) ? (g.zones.graveyard[player] ?? []).filter((id)=>graveyardPermission(g, player, g.objects[id])) : [];
    return [
        ...new Set([
            ...(g.mayPlay ?? []).filter((p)=>p.player === player).map((p)=>p.object.id),
            ...statics
        ])
    ].filter((id)=>{__u[2704]=1;
        const o = g.objects[id];
        return o?.zone === 'graveyard' && (mayPlayFrom(g, player, o, 'spell') || mayPlayFrom(g, player, o, 'land'));
    });
}
export function prunePermissions(g) {__u[2705]=1;
    if (!g.mayPlay?.length) return;
    g.mayPlay = g.mayPlay.filter((p)=>p.lastTurn >= g.turn && !(p.untilEndStep && p.lastTurn === g.turn && (g.step === 'end' || g.step === 'cleanup')) && g.objects[p.object.id]?.zcc === p.object.zcc);
}

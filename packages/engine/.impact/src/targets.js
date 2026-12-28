import { amountOf } from './resolve.js';
import { boundDefender, abilitySource, chars, creatureTypesOf, filterZones, hasHexproofFrom, hasKeyword, hasProtectionFrom, matchesFilter, withStableChars } from './characteristics.js';
import { RulesError } from './types.js';
import { playerProtectedFrom, playerRule } from './player-rules.js';
import { faceOf, livePlayers, manaValueOf, nameOf, zoneList } from './zones.js';
import { attacksMade, damageTaken, dealtBy, lifeChange } from './history.js';
let byAbility = false;
export function targetingAs(ability, fn) {__u[3129]=1;
    const before = byAbility;
    byAbility = ability;
    try {__u[3130]=1;
        return fn();
    } finally{__u[3131]=1;
        byAbility = before;
    }
}
let resolving = false;
export function checkingOnResolution(fn) {__u[3132]=1;
    const before = resolving;
    resolving = true;
    try {__u[3133]=1;
        return fn();
    } finally{__u[3134]=1;
        resolving = before;
    }
}
function playerWhoOk(g, controller, who, player, source) {__u[3135]=1;
    if (who.lostLife && !(lifeChange(g, player, -1) > 0)) return false;
    if (who.attacked && !attacksMade(g).some((a)=>a.by === player)) return false;
    const hit = (combat)=>Boolean(source && dealtBy(g, source).some((d)=>d.to.kind === 'player' && d.to.player === player && (!combat || d.combat)));
    if (who.damagedBySource && !resolving && !hit(false)) return false;
    if (who.combatDamagedBySource && !resolving && !hit(true)) return false;
    if (who.more && !(who.asActivated && resolving)) {__u[3136]=1;
        const stat = (p)=>{__u[3137]=1;
            switch(who.more.stat){
                case 'life':__u[3138]=1;
                    return g.players[p].life;
                case 'hand':__u[3139]=1;
                    return zoneList(g, 'hand', p).length;
                case 'creatures':__u[3140]=1;
                    return g.zones.battlefield.filter((id)=>g.objects[id].controller === p && !g.objects[id].phasedOut && chars(g, g.objects[id]).types.includes('Creature')).length;
                case 'graveyard_creatures':__u[3141]=1;
                    return zoneList(g, 'graveyard', p).filter((id)=>faceOf(g, g.objects[id]).types.includes('Creature')).length;
            default:__u[3142]=1;}
        };
        const diff = who.more.fewer ? stat(controller) - stat(player) : stat(player) - stat(controller);
        if (diff < Math.max(1, who.more.by ?? 1)) return false;
    }
    return true;
}
let triggerInfo;
export function withTriggerInfo(info, fn) {__u[3143]=1;
    const before = triggerInfo;
    triggerInfo = info;
    try {__u[3144]=1;
        return fn();
    } finally{__u[3145]=1;
        triggerInfo = before;
    }
}
let targetKicks = 0;
export function withTargetKicks(kicks, fn) {__u[3146]=1;
    const before = targetKicks;
    targetKicks = kicks;
    try {__u[3147]=1;
        return fn();
    } finally{__u[3148]=1;
        targetKicks = before;
    }
}
let targetX;
export function withTargetX(x, fn) {__u[3149]=1;
    const before = targetX;
    targetX = x;
    try {__u[3150]=1;
        return fn();
    } finally{__u[3151]=1;
        targetX = before;
    }
}
let priorTargets;
export function withPriorTargets(list, fn) {__u[3152]=1;
    const before = priorTargets;
    priorTargets = list;
    try {__u[3153]=1;
        return fn();
    } finally{__u[3154]=1;
        priorTargets = before;
    }
}
export function controlledByTargetIndex(filter) {__u[3155]=1;
    let r = filter?.controlledBy;
    if (r && (r.ref === 'player_or_controller' || r.ref === 'controller_of')) r = r.of;
    return r?.ref === 'target' ? r.index ?? 0 : undefined;
}
export function ownedByTargetIndex(filter) {__u[3156]=1;
    let r = filter?.ownedBy;
    if (r?.ref === 'controller_of') r = r.of;
    return r?.ref === 'target' ? r.index ?? 0 : undefined;
}
function playerOfTarget(g, t) {__u[3157]=1;
    if (!t || t.kind === 'ability') return undefined;
    if (t.kind === 'player') return t.player;
    const o = g.objects['id' in t ? t.id : t.object];
    return o ? o.zone === 'battlefield' ? o.controller : o.owner : undefined;
}
function countedFilter(g, controller, given, source) {__u[3158]=1;
    let filter = boundDefender(g, given, triggerInfo?.object);
    if (filter.ownedBy) {__u[3159]=1;
        const { ownedBy, ...rest } = filter;
        const r = ownedBy;
        const index = ownedByTargetIndex(filter);
        if (index !== undefined) filter = priorTargets ? {
            ...rest,
            ownerPlayer: playerOfTarget(g, priorTargets[index]?.[0]) ?? '\u0000none'
        } : rest;
        else {__u[3160]=1;
            const player = r.ref === 'trigger_player' ? triggerInfo?.player : undefined;
            filter = {
                ...rest,
                ownerPlayer: player ?? '\u0000none'
            };
        }
    }
    if (filter.controlledBy) {__u[3161]=1;
        const { controlledBy, ...rest } = filter;
        const index = controlledByTargetIndex(filter);
        const known = controlledBy.ref === 'trigger_player' ? Boolean(triggerInfo) : index !== undefined && Boolean(priorTargets);
        const player = !known ? undefined : index === undefined ? triggerInfo.player : playerOfTarget(g, priorTargets[index]?.[0]);
        filter = known ? {
            ...rest,
            controllerPlayer: player ?? '\u0000none'
        } : rest;
    }
    if (filter.attackingPlayerRef) {__u[3162]=1;
        const { attackingPlayerRef: _a, ...rest } = filter;
        filter = triggerInfo?.player ? {
            ...rest,
            attackingPlayer: triggerInfo.player
        } : rest;
    }
    if (filter.otherThan && filter.otherThan.ref === 'attached') {__u[3163]=1;
        const { otherThan: _o, ...rest } = filter;
        filter = {
            ...rest,
            notObject: source?.attachedTo?.id ?? ''
        };
    }
    if (filter.attachedToRef) {__u[3164]=1;
        const { attachedToRef, ...rest } = filter;
        const r = attachedToRef;
        const t = r.ref === 'target' && priorTargets ? priorTargets[r.index ?? 0]?.[0] : undefined;
        const id = t && t.kind === 'object' ? t.id ?? t.object : undefined;
        const o = id ? g.objects[id] : undefined;
        filter = r.ref === 'target' && priorTargets ? {
            ...rest,
            attachedToObject: o ? {
                id: o.id,
                zcc: o.zcc
            } : {
                id: '',
                zcc: -1
            }
        } : rest;
    }
    const keys = [
        'power',
        'toughness',
        'manaValue'
    ].filter((k)=>typeof filter[k]?.n === 'object' || filter[k]?.n === 'X' && targetX !== undefined);
    if (!keys.length) return filter;
    const ctx = {
        g,
        controller,
        ...source ? {
            source
        } : {},
        events: [],
        targets: [],
        x: targetX ?? 0,
        memo: {},
        ...triggerInfo ? {
            trigger: triggerInfo
        } : {}
    };
    const out = {
        ...filter
    };
    for (const k of keys)out[k] = {
        ...filter[k],
        n: filter[k].n === 'X' ? targetX : amountOf(ctx, filter[k].n)
    };
    return out;
}
function untargetableBy(g, k, controller, source) {__u[3165]=1;
    if (k.by === 'spells' && byAbility) return false;
    if (k.by === 'abilities' && !byAbility) return false;
    if (k.opponents && (!k.you || k.you === controller)) return false;
    if (k.filter && !(source && matchesFilter(g, source, k.filter, {
        controller: source.controller,
        source,
        anyZone: true
    }))) return false;
    return true;
}
function canTargetObject(g, controller, spec, o, source) {__u[3166]=1;
    if (source && source.id === o.id && o.zone === 'stack') return false;
    const filter = countedFilter(g, controller, spec.filter ?? {}, source);
    if (!matchesFilter(g, o, filter, {
        controller,
        source
    })) return false;
    if (o.zone === 'battlefield') {__u[3167]=1;
        if (hasKeyword(g, o, 'shroud')) return false;
        if (o.controller !== controller && hasKeyword(g, o, 'hexproof')) return false;
        if (o.controller !== controller && source && hasHexproofFrom(g, o, source, byAbility)) return false;
        if (chars(g, o).keywords.some((k)=>k.id === 'untargetable_by_opponents' && k.you && k.you !== controller)) return false;
        if (chars(g, o).keywords.some((k)=>k.id === 'untargetable' && untargetableBy(g, k, controller, source))) return false;
        if (source && hasProtectionFrom(g, o, source)) return false;
    }
    return true;
}
function singleTargeted(entry) {__u[3168]=1;
    return Boolean(entry && entry.targets.reduce((n, list)=>n + list.length, 0) === 1);
}
function stackEntryOk(g, controller, spec, entry) {__u[3169]=1;
    if (spec.singleTarget && !singleTargeted(entry)) return false;
    const want = spec.targeting;
    if (!want) return true;
    if (!entry) return false;
    return entry.targets.some((list)=>list.some((t)=>{__u[3170]=1;
            if (t.kind === 'player') return Boolean(want.anyPlayer) || Boolean(want.you) && t.player === controller;
            if (t.kind !== 'object' || !want.filter) return false;
            const o = g.objects[t.id];
            return Boolean(o && o.zcc === t.zcc && matchesFilter(g, o, want.filter, {
                controller
            }));
        }));
}
function canTargetAbility(g, controller, spec, id) {__u[3171]=1;
    const entry = g.stack.find((s)=>s.kind === 'ability' && s.id === id);
    if (entry?.kind !== 'ability') return false;
    if (!stackEntryOk(g, controller, spec, entry)) return false;
    const kind = entry.trigger ? 'triggered' : 'activated';
    if (spec.abilities && !spec.abilities.includes(kind)) return false;
    if (spec.player === 'you' && entry.controller !== controller) return false;
    if (spec.player === 'opponent' && entry.controller === controller) return false;
    if (spec.source) {__u[3172]=1;
        const src = abilitySource(g, entry.source.id);
        if (!src || !matchesFilter(g, src, spec.source, {
            controller,
            anyZone: true
        })) return false;
    }
    return true;
}
function canTargetPlayer(g, controller, spec, player, source) {__u[3173]=1;
    if (!livePlayers(g).includes(player)) return false;
    if (spec.player === 'opponent' && player === controller) return false;
    if (spec.player === 'you' && player !== controller) return false;
    if (spec.notTriggerPlayer && triggerInfo?.player === player) return false;
    if (spec.damagedThisTurn && !(damageTaken(g, player) > 0)) return false;
    if (spec.who && !playerWhoOk(g, controller, spec.who, player, source)) return false;
    if (playerRule(g, player, 'shroud')) return false;
    if (playerRule(g, player, 'protection_everything')) return false;
    if (source && playerProtectedFrom(g, player, source)) return false;
    if (player !== controller && playerRule(g, player, 'hexproof')) return false;
    if (player !== controller && source && (g.playerEffects ?? []).some((e)=>e.player === player && e.rule === 'hexproof_from' && e.lastTurn >= g.turn && e.filter && matchesFilter(g, source, e.filter, {
            controller: player,
            anyZone: true
        }))) return false;
    return true;
}
export function isLegalTarget(g, controller, spec, t, source) {__u[3174]=1;
    if (t.kind === 'player') return spec.what !== 'object' && spec.what !== 'ability' && canTargetPlayer(g, controller, spec, t.player, source);
    if (t.kind === 'ability') return spec.what === 'ability' && canTargetAbility(g, controller, spec, t.entry);
    if (spec.what === 'player') return false;
    if (spec.what === 'ability' && !spec.spells) return false;
    const id = 'id' in t ? t.id : t.object;
    const o = g.objects[id];
    if (!o) return false;
    if ((spec.singleTarget || spec.targeting) && !stackEntryOk(g, controller, spec, g.stack.find((s)=>s.kind === 'spell' && s.object === id))) return false;
    if ('zcc' in t && o.zcc !== t.zcc) return false;
    return canTargetObject(g, controller, spec.what === 'ability' ? {
        ...spec,
        filter: {
            ...spec.spells,
            zone: 'stack'
        }
    } : spec, o, source);
}
export function targetCandidates(g, controller, spec, source) {__u[3175]=1;
    const out = [];
    if (spec.what === 'ability') {__u[3176]=1;
        for (const s of g.stack){__u[3177]=1;
            if (s.kind === 'ability' && canTargetAbility(g, controller, spec, s.id)) out.push({
                kind: 'ability',
                entry: s.id
            });
            if (s.kind === 'spell' && spec.spells && stackEntryOk(g, controller, spec, s)) {__u[3178]=1;
                const o = g.objects[s.object];
                if (o && canTargetObject(g, controller, {
                    ...spec,
                    filter: {
                        ...spec.spells,
                        zone: 'stack'
                    }
                }, o, source)) out.push({
                    kind: 'object',
                    object: s.object
                });
            }
        }
        return out;
    }
    if (spec.what !== 'object') {__u[3179]=1;
        for (const p of livePlayers(g))if (canTargetPlayer(g, controller, spec, p, source)) out.push({
            kind: 'player',
            player: p
        });
    }
    if (spec.what !== 'player') {__u[3180]=1;
        const ids = filterZones(spec.filter).flatMap((zone)=>zone === 'battlefield' ? g.zones.battlefield : zone === 'stack' ? g.stack.flatMap((e)=>e.kind === 'spell' ? [
                    e.object
                ] : []) : zone === 'exile' || zone === 'command' ? g.zones[zone] : g.order.flatMap((p)=>g.zones[zone][p] ?? []));
        const players = spec.perPlayer ? perPlayerSet(g, controller, spec) : null;
        for (const id of ids){__u[3181]=1;
            if ((spec.singleTarget || spec.targeting) && !stackEntryOk(g, controller, spec, g.stack.find((s)=>s.kind === 'spell' && s.object === id))) continue;
            const o = g.objects[id];
            if (!o || players && !players.includes(o.zone === 'battlefield' ? o.controller : o.owner)) continue;
            if (canTargetObject(g, controller, spec, o, source)) out.push({
                kind: 'object',
                object: id
            });
        }
    }
    return out;
}
export function perPlayerSet(g, controller, spec) {__u[3182]=1;
    if (!spec.perPlayer) return [];
    return livePlayers(g).filter((p)=>spec.perPlayer === 'each' || p !== controller);
}
function whoseTarget(g, t) {__u[3183]=1;
    if (t.kind !== 'object') return undefined;
    const o = g.objects[t.object];
    return o ? o.zone === 'battlefield' ? o.controller : o.owner : undefined;
}
export function targetCount(g, controller, spec, x = 0, source = null) {__u[3184]=1;
    if (spec.countX) return Math.max(0, x);
    if (spec.countAmount) return Math.max(0, amountOf({
        g,
        controller,
        source,
        events: [],
        targets: [],
        x,
        memo: {}
    }, spec.countAmount));
    if (spec.plusKicks) return (spec.count ?? 1) + targetKicks;
    return spec.perPlayer ? perPlayerSet(g, controller, spec).length : spec.count ?? 1;
}
export function targetsRequired(g, controller, spec, candidates, x = 0) {__u[3185]=1;
    if (spec.upTo) return spec.min ?? 0;
    if (spec.countX) return Math.max(0, x);
    if (spec.plusKicks) return (spec.count ?? 1) + targetKicks;
    if (spec.perPlayer) {__u[3186]=1;
        const players = new Set(candidates.map((t)=>whoseTarget(g, t)));
        return Math.max(1, perPlayerSet(g, controller, spec).filter((p)=>players.has(p)).length);
    }
    return spec.count ?? 1;
}
export function targetPrompts(g, controller, specs, source, x = 0) {__u[3187]=1;
    return withTargetX(x, ()=>withStableChars(g, ()=>targetPromptsNow(g, controller, specs, source, x)));
}
function targetPromptsNow(g, controller, specs, source, x) {__u[3188]=1;
    return specs.map((spec, i)=>{__u[3189]=1;
        const candidates = targetCandidates(g, controller, spec, source);
        const min = spec.perPlayer ? targetsRequired(g, controller, spec, candidates) : spec.upTo ? spec.min : undefined;
        return {
            text: spec.text,
            count: targetCount(g, controller, spec, x, source),
            upTo: Boolean(spec.upTo || spec.perPlayer),
            ...min ? {
                min
            } : {},
            ...spec.sameOwner ? {
                sameOwner: true
            } : {},
            ...spec.perPlayer ? {
                perPlayer: true
            } : {},
            ...i > 0 && another(spec) ? {
                another: true
            } : {},
            ...related(spec) ? {
                related: relationOf(spec)
            } : {},
            ...(controlledByTargetIndex(spec.filter) ?? ownedByTargetIndex(spec.filter)) !== undefined ? {
                controlledByTarget: controlledByTargetIndex(spec.filter) ?? ownedByTargetIndex(spec.filter)
            } : {},
            ...spec.filter?.attachedToRef?.ref === 'target' ? {
                attachedToTarget: spec.filter.attachedToRef.index ?? 0
            } : {},
            candidates
        };
    });
}
export function canChooseTargets(g, controller, specs, source, x = 0) {__u[3190]=1;
    return withTargetX(x, ()=>canChooseTargetsNow(g, controller, specs, source, x));
}
function canChooseTargetsNow(g, controller, specs, source, x) {__u[3191]=1;
    return specs.every((spec)=>{__u[3192]=1;
        const candidates = targetCandidates(g, controller, spec, source);
        const need = targetsRequired(g, controller, spec, candidates, x);
        return (related(spec) ? relatedPick(g, spec, candidates, need).length : candidates.length) >= need;
    });
}
export function cantDivide(effects, targets, x) {__u[3193]=1;
    const node = findDivided(effects);
    if (!node || !(node.amount === 'X' || typeof node.amount === 'number')) return false;
    const index = (node.to ?? node.what).index ?? 0;
    return (targets[index]?.length ?? 0) > (node.amount === 'X' ? x : node.amount);
}
export function divisionFor(effects, targets, x, given, count) {__u[3194]=1;
    const node = findDivided(effects);
    if (!node) return undefined;
    const total = node.amount === 'X' ? x : typeof node.amount === 'number' ? node.amount : count?.(node.amount) ?? 0;
    const index = (node.to ?? node.what).index ?? 0;
    const k = targets[index]?.length ?? 0;
    const what = node.type === 'add_counters' ? 'counters' : 'damage';
    if (k === 0) return [];
    if (k > total) throw new RulesError(`Each target needs at least 1 of the ${total} ${what}.`);
    if (given) {__u[3195]=1;
        if (given.length !== k || given.some((n)=>!Number.isInteger(n) || n < 1) || given.reduce((a, b)=>a + b, 0) !== total) {__u[3196]=1;
            throw new RulesError(`Divide ${total} ${what} among the ${k} target(s), at least 1 each.`);
        }
        return [
            ...given
        ];
    }
    return Array.from({
        length: k
    }, (_, i)=>Math.floor(total / k) + (i < total % k ? 1 : 0));
}
export function dividedCap(effects, x, count) {__u[3197]=1;
    const node = findDivided(effects);
    if (!node) return null;
    const total = node.amount === 'X' ? x : typeof node.amount === 'number' ? node.amount : count?.(node.amount) ?? 0;
    return {
        index: (node.to ?? node.what).index ?? 0,
        total
    };
}
function findDivided(effects) {__u[3198]=1;
    for (const e of effects){__u[3199]=1;
        if ((e.type === 'deal_damage' || e.type === 'add_counters') && e.divided) return e;
        for (const k of [
            'effects',
            'then',
            'else'
        ]){__u[3200]=1;
            const inner = Array.isArray(e[k]) ? findDivided(e[k]) : undefined;
            if (inner) return inner;
        }
    }
    return undefined;
}
export function defaultTargets(g, controller, specs, source, x = 0) {__u[3201]=1;
    return withTargetX(x, ()=>defaultTargetsNow(g, controller, specs, source, x));
}
function defaultTargetsNow(g, controller, specs, source, x) {__u[3202]=1;
    const out = [];
    return withPriorTargets(out, ()=>defaultTargetsInto(g, controller, specs, source, x, out));
}
function defaultTargetsInto(g, controller, specs, source, x, out) {__u[3203]=1;
    for (const spec of specs){__u[3204]=1;
        const candidates = targetCandidates(g, controller, spec, source).filter((t)=>!another(spec) || !out.flat().some((u)=>sameTarget(t, u)));
        const n = targetCount(g, controller, spec, x, source);
        if (candidates.length < targetsRequired(g, controller, spec, candidates, x)) return null;
        if (spec.perPlayer) {__u[3205]=1;
            const picks = [];
            for (const p of perPlayerSet(g, controller, spec)){__u[3206]=1;
                const t = candidates.find((c)=>whoseTarget(g, c) === p);
                if (t) picks.push(t);
            }
            out.push(picks);
            continue;
        }
        if (spec.sameOwner) {__u[3207]=1;
            const need = targetsRequired(g, controller, spec, candidates);
            const ownerOf = (t)=>t.kind === 'object' ? g.objects[t.object]?.owner : undefined;
            const owner = [
                ...new Set(candidates.map(ownerOf))
            ].find((p)=>p && candidates.filter((t)=>ownerOf(t) === p).length >= need);
            if (!owner && need > 0) return null;
            out.push(owner ? candidates.filter((t)=>ownerOf(t) === owner).slice(0, n) : []);
            continue;
        }
        if (related(spec)) {__u[3208]=1;
            const pick = relatedPick(g, spec, candidates, n);
            if (pick.length < targetsRequired(g, controller, spec, candidates, x)) return null;
            out.push(pick);
            continue;
        }
        out.push(candidates.slice(0, n));
    }
    return out;
}
const related = (spec)=>Boolean(spec.distinctManaValues || spec.differentControllers || spec.shareCreatureType || spec.shareCardType || spec.maxTotalMV !== undefined);
const relationOf = (spec)=>({
        ...spec.differentControllers ? {
            differentControllers: true
        } : {},
        ...spec.distinctManaValues ? {
            distinctManaValues: true
        } : {},
        ...spec.shareCreatureType ? {
            shareCreatureType: true
        } : {},
        ...spec.shareCardType ? {
            shareCardType: true
        } : {},
        ...spec.maxTotalMV !== undefined ? {
            maxTotalMV: spec.maxTotalMV === 'X' ? targetX ?? 0 : spec.maxTotalMV
        } : {}
    });
export function targetsRelated(g, spec, list) {__u[3209]=1;
    const objs = list.map((t)=>t.kind === 'object' ? g.objects[t.object] : undefined);
    if (objs.some((o)=>!o)) return !related(spec);
    const os = objs;
    if (spec.distinctManaValues && new Set(os.map((o)=>manaValueOf(g, o))).size !== os.length) return false;
    if (spec.maxTotalMV !== undefined && os.reduce((n, o)=>n + manaValueOf(g, o), 0) > (spec.maxTotalMV === 'X' ? targetX ?? 0 : spec.maxTotalMV)) return false;
    if (spec.differentControllers && new Set(os.map((o)=>o.zone === 'battlefield' ? o.controller : o.owner)).size !== os.length) return false;
    if (spec.shareCreatureType && os.length > 1) {__u[3210]=1;
        const sets = os.map((o)=>creatureTypesOf(chars(g, o)));
        if (!sets[0].some((t)=>sets.every((s)=>s.includes(t)))) return false;
    }
    if (spec.shareCardType && os.length > 1) {__u[3211]=1;
        const sets = os.map((o)=>chars(g, o).types);
        if (!sets[0].some((t)=>sets.every((s)=>s.includes(t)))) return false;
    }
    return true;
}
export function relatedPick(g, spec, candidates, n) {__u[3212]=1;
    if (!related(spec)) return candidates.slice(0, n);
    const greedy = (pool)=>{__u[3213]=1;
        const out = [];
        for (const t of pool){__u[3214]=1;
            if (out.length >= n) break;
            if (targetsRelated(g, spec, [
                ...out,
                t
            ])) out.push(t);
        }
        return out;
    };
    if (!spec.shareCreatureType && !spec.shareCardType) return greedy(candidates);
    const typesOf = (t)=>{__u[3215]=1;
        const o = t.kind === 'object' ? g.objects[t.object] : undefined;
        return o ? spec.shareCreatureType ? creatureTypesOf(chars(g, o)) : chars(g, o).types : [];
    };
    let best = [];
    for (const type of new Set(candidates.flatMap(typesOf))){__u[3216]=1;
        const pick = greedy(candidates.filter((t)=>typesOf(t).includes(type)));
        if (pick.length > best.length) best = pick;
        if (best.length >= n) break;
    }
    return best;
}
const another = (spec)=>/\b(?:another|other) targets?\b/i.test(spec.text ?? '');
const sameTarget = (a, b)=>a.kind === b.kind && (a.kind === 'player' ? a.player === b.player : a.kind === 'ability' ? a.entry === b.entry : a.object === b.object);
export function chooseTargets(g, controller, specs, chosen, source, x = 0) {__u[3217]=1;
    return withTargetX(x, ()=>chooseTargetsNow(g, controller, specs, chosen, source, x));
}
function chooseTargetsNow(g, controller, specs, chosen, source, x) {__u[3218]=1;
    return withPriorTargets(chosen ?? [], ()=>chooseTargetsGiven(g, controller, specs, chosen, source, x));
}
function chooseTargetsGiven(g, controller, specs, chosen, source, x) {__u[3219]=1;
    const given = chosen ?? [];
    if (given.length !== specs.length) {__u[3220]=1;
        throw new RulesError(specs.length ? `Choose targets: ${specs.map((s)=>s.text).join('; ')}.` : 'This doesn’t take targets.');
    }
    return specs.map((spec, i)=>{__u[3221]=1;
        const list = given[i];
        const n = targetCount(g, controller, spec, x, source);
        if (spec.perPlayer) {__u[3222]=1;
            const need = targetsRequired(g, controller, spec, targetCandidates(g, controller, spec, source));
            if (list.length > n || list.length < need) throw new RulesError(`Choose ${spec.upTo ? 'up to ' : ''}one for each player for “${spec.text}”.`);
            const owners = list.map((t)=>whoseTarget(g, t));
            const players = perPlayerSet(g, controller, spec);
            if (new Set(owners).size !== owners.length || owners.some((p)=>!p || !players.includes(p))) throw new RulesError(`Each target for “${spec.text}” must belong to a different player.`);
        } else if (list.length > n || !spec.upTo && list.length < n || list.length < (spec.min ?? 0)) {__u[3223]=1;
            throw new RulesError(`Choose ${spec.upTo ? `${spec.min ? `${spec.min} to ` : 'up to '}` : ''}${n} for “${spec.text}”.`);
        }
        if (spec.sameOwner && new Set(list.map((t)=>t.kind === 'object' ? g.objects[t.object]?.owner : undefined)).size > 1) {__u[3224]=1;
            throw new RulesError(`The targets for “${spec.text}” must all be in one graveyard.`);
        }
        if (related(spec) && !targetsRelated(g, spec, list)) {__u[3225]=1;
            const how = spec.distinctManaValues ? 'each have a different mana value' : spec.differentControllers ? 'be controlled by different players' : spec.shareCreatureType ? 'share a creature type' : spec.shareCardType ? 'share a card type' : `have total mana value ${spec.maxTotalMV === 'X' ? targetX ?? 0 : spec.maxTotalMV} or less`;
            throw new RulesError(`The targets for “${spec.text}” must ${how}.`);
        }
        list.forEach((t, j)=>{__u[3226]=1;
            if (list.slice(0, j).some((u)=>sameTarget(t, u))) throw new RulesError(`The same target was chosen twice for “${spec.text}”.`);
            if (another(spec) && given.slice(0, i).flat().some((u)=>sameTarget(t, u))) throw new RulesError(`“${spec.text}” must be different from the other targets.`);
            if (!isLegalTarget(g, controller, spec, t, source)) {__u[3227]=1;
                const what = t.kind === 'player' ? g.players[t.player]?.name ?? t.player : t.kind === 'ability' ? 'That ability' : g.objects[t.object] ? nameOf(g, g.objects[t.object]) : t.object;
                throw new RulesError(`${what} isn’t a legal target for “${spec.text}”.`);
            }
        });
        return list.map((t)=>t.kind === 'player' || t.kind === 'ability' ? t : {
                kind: 'object',
                id: t.object,
                zcc: g.objects[t.object].zcc
            });
    });
}

import { plainCopy } from './clone.js';
import { abilitySource, asItLastWas, attackOf, boundDefender, chars, colorsAmong, creatureTypesOf, filterZones, hasType, matchesFilter, power, toughness } from './characteristics.js';
import { enteredThisTurn, unrecorded } from './conditions.js';
import { attackers, attacksBy, attacksMade, castMatches, castOf, casts, combatHits, countHappened, damageDealt, damageTaken, dealtBy, discards, lifeChange, otherCasts, ownCast } from './history.js';
import { runEffect } from './registry.js';
import { checkingOnResolution, isLegalTarget, targetingAs, withPriorTargets, withTargetX, withTriggerInfo } from './targets.js';
import { copiable } from './copies.js';
import { uniqueVowels } from './stickers.js';
import { battlefieldZcc, faceOf, livePlayers, manaValueOf, nameOf, nextPlayer, zoneList } from './zones.js';
function controlledCount(ctx, p, f) {__u[2817]=1;
    const g = ctx.g;
    return g.zones.battlefield.filter((id)=>g.objects[id].controller === p && matchesFilter(g, g.objects[id], f, {
            controller: p,
            source: sourceOf(ctx) ?? null
        })).length;
}
export function apnap(g) {__u[2818]=1;
    const live = livePlayers(g);
    const out = [];
    let p = g.active;
    for(let i = 0; i < g.order.length; i++){__u[2819]=1;
        if (live.includes(p) && !out.includes(p)) out.push(p);
        p = nextPlayer(g, p);
    }
    return out;
}
const foundNow = (ctx, o)=>ctx.resolution?.found?.[o.id] === o.zcc;
function sourceOf(ctx) {__u[2820]=1;
    const s = ctx.source;
    if (!s || !ctx.g.objects[s.id]) return null;
    if (ctx.sourceZcc === undefined || s.zcc === ctx.sourceZcc || foundNow(ctx, s)) return s;
    if (ctx.trigger?.auraFind && s.zone === 'graveyard' && s.zcc === ctx.sourceZcc + 1 && ctx.g.lastKnown?.[s.id]?.zcc === ctx.sourceZcc) return s;
    return null;
}
function targetObjects(ctx, index) {__u[2821]=1;
    return (ctx.targets[index] ?? []).flatMap((t)=>{__u[2822]=1;
        if (t.kind !== 'object') return [];
        const o = ctx.g.objects[t.id];
        return o && (o.zcc === t.zcc || foundNow(ctx, o)) ? [
            o
        ] : [];
    });
}
export function refEntries(ctx, ref) {__u[2823]=1;
    const { g } = ctx;
    const spellEntry = (id, zcc)=>g.stack.filter((s)=>s.kind === 'spell' && s.object === id && (zcc === undefined || g.objects[id]?.zcc === zcc));
    const abilityEntry = (id)=>g.stack.filter((s)=>s.kind === 'ability' && s.id === id);
    switch(ref.ref){
        case 'target':__u[2824]=1;
            return (ctx.targets[ref.index] ?? []).flatMap((t)=>t.kind === 'ability' ? abilityEntry(t.entry) : t.kind === 'object' ? spellEntry(t.id, ctx.resolution?.found?.[t.id] ?? t.zcc) : []);
        case 'trigger_object':__u[2825]=1;
            {__u[2826]=1;
                if (ctx.trigger?.entry) return abilityEntry(ctx.trigger.entry);
                const r = ctx.trigger?.object;
                return r ? spellEntry(r.id, r.zcc) : [];
            }
        case 'self':__u[2827]=1;
            return ctx.source?.zone === 'stack' ? spellEntry(ctx.source.id) : [];
        default:__u[2828]=1;
            return [];
    }
}
export function lastKnownSpell(ctx, ref) {__u[2829]=1;
    const all = casts(ctx.g);
    const about = ref.ref === 'trigger_object' && !ctx.trigger?.entry ? ctx.trigger?.object : undefined;
    const at = ref.ref === 'self' && ctx.source ? ownCast(all, ctx.source, ctx.sourceZcc ?? ctx.source.zcc) : about ? all.findIndex((c)=>c.id === about.id && c.zcc === about.zcc) : -1;
    const s = at < 0 ? undefined : all[at].spell;
    return s?.object && s.entry ? {
        entry: s.entry,
        object: s.object
    } : null;
}
export function copiableThen(g, r) {__u[2830]=1;
    const o = g.objects[r.id];
    if (o?.zcc === r.zcc) return {
        copy: copiable(o),
        controller: o.controller
    };
    const lk = g.lastKnown?.[r.id];
    return lk?.zcc === r.zcc ? {
        copy: lk.copy,
        controller: lk.controller ?? ''
    } : null;
}
function attachedRef(ctx) {__u[2831]=1;
    if (ctx.trigger?.host) return ctx.trigger.host;
    const s = sourceOf(ctx);
    const src = ctx.source;
    const lk = src ? ctx.g.lastKnown?.[src.id] : undefined;
    if (src && src.zone !== 'battlefield' && lk && (s ? lk.zcc === src.zcc - 1 : lk.zcc === ctx.sourceZcc || ctx.trigger?.lki && lk.zcc === (ctx.sourceZcc ?? 0) - 1)) return lk.attachedTo;
    return s?.attachedTo;
}
export function refCopiables(ctx, ref, card = false) {__u[2832]=1;
    const { g } = ctx;
    const now = ()=>refObjects(ctx, ref).map((o)=>({
                copy: copiable(o),
                controller: o.controller
            }));
    const then = (rs)=>rs.flatMap((r)=>r ? copiableThen(g, r) ?? [] : []);
    switch(ref.ref){
        case 'self':__u[2833]=1;
            {__u[2834]=1;
                const s = ctx.source;
                if (!s) return [];
                return [
                    (ctx.sourceZcc === undefined ? null : copiableThen(g, {
                        id: s.id,
                        zcc: ctx.sourceZcc
                    })) ?? {
                        copy: copiable(s),
                        controller: s.controller
                    }
                ];
            }
        case 'trigger_object':__u[2835]=1;
            {__u[2836]=1;
                const r = ctx.trigger?.object;
                if (!r || card) return now();
                const lk = g.lastKnown?.[r.id];
                if (lk?.zcc === r.zcc - 1) return [
                    {
                        copy: lk.copy,
                        controller: lk.controller ?? ''
                    }
                ];
                const was = then([
                    r
                ]);
                return was.length ? was : now();
            }
        case 'target':__u[2837]=1;
            {__u[2838]=1;
                const ts = (ctx.targets[ref.index] ?? []).flatMap((t)=>t.kind === 'object' ? [
                        t
                    ] : []);
                return ts.flatMap((t)=>{__u[2839]=1;
                    const o = g.objects[t.id];
                    return copiableThen(g, t) ?? (o && foundNow(ctx, o) ? {
                        copy: copiable(o),
                        controller: o.controller
                    } : []);
                });
            }
        case 'attached':__u[2840]=1;
            return then([
                attachedRef(ctx)
            ]);
        case 'created':__u[2841]=1;
            return then(ctx.resolution?.created ?? ctx.trigger?.created ?? []);
        default:__u[2842]=1;
            return now();
    }
}
export function refObjects(ctx, ref) {__u[2843]=1;
    const { g } = ctx;
    switch(ref.ref){
        case 'self':__u[2844]=1;
            {__u[2845]=1;
                const s = sourceOf(ctx);
                return s ? [
                    s
                ] : [];
            }
        case 'target':__u[2846]=1;
            return targetObjects(ctx, ref.index);
        case 'trigger_object':__u[2847]=1;
            {__u[2848]=1;
                const r = ctx.trigger?.object;
                const o = r ? g.objects[r.id] : undefined;
                return o && r && (o.zcc === r.zcc || foundNow(ctx, o)) ? [
                    o
                ] : [];
            }
        case 'trigger_targeted':__u[2849]=1;
            {__u[2850]=1;
                const r = ctx.trigger?.targeted;
                const o = r ? g.objects[r.id] : undefined;
                return o && r && (o.zcc === r.zcc || foundNow(ctx, o)) ? [
                    o
                ] : [];
            }
        case 'chosen_object':__u[2851]=1;
            {__u[2852]=1;
                const r = ctx.resolution?.chosenObject;
                const o = r ? g.objects[r.id] : undefined;
                return o && (o.zcc === r.zcc || foundNow(ctx, o)) ? [
                    o
                ] : [];
            }
        case 'affected':__u[2853]=1;
            return ctx.affected ? [
                ctx.affected
            ] : [];
        case 'attached':__u[2854]=1;
            {__u[2855]=1;
                const r = attachedRef(ctx);
                const o = r ? g.objects[r.id] : undefined;
                return o && r && o.zcc === r.zcc ? [
                    o
                ] : [];
            }
        case 'all':__u[2856]=1;
            {__u[2857]=1;
                const ids = filterZones(ref.filter).flatMap((zone)=>zone === 'battlefield' ? g.zones.battlefield : zone === 'stack' ? g.stack.flatMap((e)=>e.kind === 'spell' ? [
                            e.object
                        ] : []) : zone === 'exile' || zone === 'command' ? g.zones[zone] : g.order.flatMap((p)=>g.zones[zone][p] ?? []));
                const owners = ref.filter.controlledBy ? refPlayers(ctx, ref.filter.controlledBy) : null;
                const ownedBy = ref.filter.ownedBy ? refPlayers(ctx, ref.filter.ownedBy) : null;
                const filter = bindFilter(ctx, ref.filter);
                return ids.map((id)=>g.objects[id]).filter((o)=>o && (!owners || owners.includes(o.controller)) && (!ownedBy || ownedBy.includes(o.owner)) && matchesFilter(g, o, filter, {
                        controller: ctx.controller,
                        source: ctx.source ?? null
                    }));
            }
        case 'graveyard_top':__u[2858]=1;
            {__u[2859]=1;
                const filter = bindFilter(ctx, {
                    ...ref.filter,
                    zone: 'graveyard'
                });
                const top = [
                    ...g.zones.graveyard[ctx.controller] ?? []
                ].reverse().find((id)=>matchesFilter(g, g.objects[id], filter, {
                        controller: ctx.controller,
                        source: ctx.source ?? null
                    }));
                return top ? [
                    g.objects[top]
                ] : [];
            }
        case 'moved_onto':__u[2860]=1;
            {__u[2861]=1;
                return (ctx.resolution?.movedOnto ?? ctx.trigger?.movedOnto ?? []).flatMap((r)=>{__u[2862]=1;
                    const o = g.objects[r.id];
                    return o && o.zcc === r.zcc ? [
                        o
                    ] : [];
                });
            }
        case 'countered_this_way':__u[2863]=1;
            {__u[2864]=1;
                const kind = ref.counter;
                const seen = new Set();
                return (ctx.resolution?.countersPut ?? []).flatMap((r)=>{__u[2865]=1;
                    const o = g.objects[r.id];
                    if (!o || o.zcc !== r.zcc || kind && r.counter !== kind || seen.has(o.id)) return [];
                    seen.add(o.id);
                    return [
                        o
                    ];
                });
            }
        case 'created':__u[2866]=1;
            {__u[2867]=1;
                const made = ctx.resolution?.created ?? ctx.trigger?.created ?? [];
                return made.flatMap((r)=>{__u[2868]=1;
                    const o = g.objects[r.id];
                    return o && o.zcc === r.zcc ? [
                        o
                    ] : [];
                });
            }
        case 'voted':__u[2869]=1;
            {__u[2870]=1;
                return (ctx.resolution?.voted ?? []).flatMap((r)=>{__u[2871]=1;
                    const o = g.objects[r.id];
                    return o && o.zcc === r.zcc ? [
                        o
                    ] : [];
                });
            }
        case 'milled_this_way':__u[2872]=1;
            return movedThisWay(ctx, {
                how: 'milled'
            }).flatMap((m)=>g.objects[m.id]?.zone === 'graveyard' ? [
                    g.objects[m.id]
                ] : []);
        case 'sacrificed_this_way':__u[2873]=1;
            return movedThisWay(ctx, {
                how: 'sacrificed'
            }).flatMap((m)=>g.objects[m.id] ? [
                    g.objects[m.id]
                ] : []);
        case 'graveyard_this_way':__u[2874]=1;
            return movedThisWay(ctx, {
                how: 'graveyard'
            }).flatMap((m)=>g.objects[m.id]?.zone === 'graveyard' ? [
                    g.objects[m.id]
                ] : []);
        case 'discarded_this_way':__u[2875]=1;
            return (ctx.resolution?.moves ?? []).filter((m)=>m.effect === 'discard' && m.from === 'hand').flatMap((m)=>g.objects[m.id] && g.objects[m.id].zone === m.to ? [
                    g.objects[m.id]
                ] : []);
        case 'countered_source':__u[2876]=1;
            return (ctx.resolution?.counteredSources ?? []).flatMap((r)=>g.objects[r.id]?.zcc === r.zcc && g.objects[r.id].zone === 'battlefield' ? [
                    g.objects[r.id]
                ] : []);
        case 'convoked':__u[2877]=1;
            {__u[2878]=1;
                return (howCast(ctx)?.convoked ?? []).flatMap((r)=>g.objects[r.id]?.zcc === r.zcc && g.objects[r.id].zone === 'battlefield' ? [
                        g.objects[r.id]
                    ] : []);
            }
        case 'exiled_with':__u[2879]=1;
            {__u[2880]=1;
                const paid = ctx.resolution?.entry.costLKI?.exiledCards;
                if (paid?.length) return paid.flatMap((r)=>g.objects[r.id]?.zcc === r.zcc && g.objects[r.id].zone === 'exile' ? [
                        g.objects[r.id]
                    ] : []);
                const s = ctx.source;
                if (!s) return [];
                const zcc = battlefieldZcc(g, s);
                return g.zones.exile.map((id)=>g.objects[id]).filter((o)=>o.exiledBy?.id === s.id && o.exiledBy.zcc === zcc);
            }
        default:__u[2881]=1;
            return [];
    }
}
function choseNumber(ctx, p, which) {__u[2882]=1;
    const all = ctx.resolution?.numbers ?? {};
    const mine = all[p];
    return mine !== undefined && (which === 'highest' ? mine === Math.max(...Object.values(all)) : mine > Math.min(...Object.values(all)));
}
export function refPlayers(ctx, ref) {__u[2883]=1;
    const { g } = ctx;
    const live = livePlayers(g);
    switch(ref.ref){
        case 'you':__u[2884]=1;
            return live.includes(ctx.controller) ? [
                ctx.controller
            ] : [];
        case 'each_player':__u[2885]=1;
            return ctx.eachPlayer && live.includes(ctx.eachPlayer) ? [
                ctx.eachPlayer
            ] : [];
        case 'players':__u[2886]=1;
            {__u[2887]=1;
                const not = ref.except ? refPlayers(ctx, ref.except) : [];
                const of = ref.opponentsOf ? refPlayers(ctx, ref.opponentsOf)[0] ?? '\u0000' : ctx.controller;
                const all = apnap(g).filter((p)=>(ref.who === 'each' || p !== of) && !not.includes(p) && (!ref.lostLife || lifeChange(g, p, -1, false, unrecorded(ctx.events)) > 0) && (!ref.discardedNone || (ctx.resolution?.discarded?.[p] ?? 0) === 0) && (!ref.chose || choseNumber(ctx, p, ref.chose)) && (!ref.controlsNone || controlledCount(ctx, p, ref.controlsNone) === 0) && (ref.poisonAtLeast === undefined || g.players[p].poison >= ref.poisonAtLeast) && (!ref.controlsSome || controlledCount(ctx, p, ref.controlsSome) > 0));
                if (ref.controlsMost) {__u[2888]=1;
                    const m = ref.controlsMost;
                    const counts = new Map(live.map((p)=>[
                            p,
                            controlledCount(ctx, p, m.filter)
                        ]));
                    const best = m.fewest ? Math.min(...counts.values()) : Math.max(...counts.values());
                    return all.filter((p)=>counts.get(p) === best);
                }
                if (!ref.attacking) return all;
                const defenders = refPlayers(ctx, ref.attacking);
                const attackers = Object.entries(g.combat?.attackers ?? {}).flatMap(([id, a])=>a.target.kind === 'player' && defenders.includes(a.target.player) && g.objects[id] ? [
                        g.objects[id].controller
                    ] : []);
                return all.filter((p)=>attackers.includes(p));
            }
        case 'target':__u[2889]=1;
            return (ctx.targets[ref.index] ?? []).flatMap((t)=>t.kind === 'player' && live.includes(t.player) ? [
                    t.player
                ] : []);
        case 'trigger_player':__u[2890]=1;
            return ctx.trigger?.player && live.includes(ctx.trigger.player) ? [
                ctx.trigger.player
            ] : [];
        case 'chosen_player':__u[2891]=1;
            {__u[2892]=1;
                const s = ctx.source;
                const p = s?.chosen?.player ?? (s ? g.lastKnown?.[s.id]?.chosen?.player : undefined);
                return p && live.includes(p) ? [
                    p
                ] : [];
            }
        case 'chosen_opponent':__u[2893]=1;
            {__u[2894]=1;
                const p = ctx.resolution?.chosenOpponent;
                return p && live.includes(p) ? [
                    p
                ] : [];
            }
        case 'active_player':__u[2895]=1;
            return g.combat && live.includes(g.active) ? [
                g.active
            ] : [];
        case 'enchanted_player':__u[2896]=1;
            {__u[2897]=1;
                const s = ctx.source;
                const p = s?.attachedToPlayer ?? (s ? g.lastKnown?.[s.id]?.enchantedPlayer : undefined);
                return p && live.includes(p) ? [
                    p
                ] : [];
            }
        case 'player_or_controller':__u[2898]=1;
            {__u[2899]=1;
                const of = ref.of;
                const players = refPlayers(ctx, of);
                return players.length ? players : refPlayers(ctx, {
                    ref: 'controller_of',
                    of
                });
            }
        case 'controller_of':__u[2900]=1;
        case 'owner_of':__u[2901]=1;
            {__u[2902]=1;
                const out = [];
                const of = ref.of;
                const attachedTo = of.ref === 'attached' ? attachedRef(ctx) : undefined;
                const objects = of.ref === 'target' ? (ctx.targets[of.index] ?? []).flatMap((t)=>t.kind === 'object' ? [
                        t
                    ] : []) : attachedTo ? [
                    {
                        kind: 'object',
                        id: attachedTo.id,
                        zcc: attachedTo.zcc
                    }
                ] : of.ref === 'trigger_object' && ctx.trigger?.object && !ctx.trigger.entry ? [
                    {
                        kind: 'object',
                        id: ctx.trigger.object.id,
                        zcc: ctx.trigger.object.zcc
                    }
                ] : refObjects(ctx, of).map((o)=>({
                        kind: 'object',
                        id: o.id,
                        zcc: o.zcc
                    }));
                for (const t of objects){__u[2903]=1;
                    const o = g.objects[t.id];
                    const last = g.lastKnown?.[t.id];
                    const died = ctx.trigger?.lki && t.id === (of.ref === 'trigger_object' ? ctx.trigger.object?.id : of.ref === 'self' ? ctx.source?.id : undefined) && last?.zcc === t.zcc - 1;
                    const was = last?.zcc === t.zcc || died ? last : undefined;
                    const p = ref.ref === 'owner_of' ? o?.owner ?? was?.owner ?? was?.controller : o && o.zcc === t.zcc && !died ? o.controller : (o ? ctx.resolution?.lki[o.id] : undefined) ?? was?.controller ?? o?.owner;
                    if (p && live.includes(p) && !out.includes(p)) out.push(p);
                }
                return out;
            }
        default:__u[2904]=1;
            return [];
    }
}
export function refRecipients(ctx, ref) {__u[2905]=1;
    if (ref.ref === 'attacked_by') {__u[2906]=1;
        const [r] = refRefs(ctx, ref.of);
        const a = r ? attackOf(ctx.g, r.id, r.zcc) : undefined;
        if (!a) return [];
        if (a.target.kind === 'player') return livePlayers(ctx.g).includes(a.target.player) ? [
            {
                kind: 'player',
                player: a.target.player
            }
        ] : [];
        const t = ctx.g.objects[a.target.object];
        return t && t.zone === 'battlefield' ? [
            {
                kind: 'permanent',
                object: t.id
            }
        ] : [];
    }
    if (ref.ref === 'target') {__u[2907]=1;
        return (ctx.targets[ref.index] ?? []).flatMap((t)=>{__u[2908]=1;
            if (t.kind === 'player') return livePlayers(ctx.g).includes(t.player) ? [
                {
                    kind: 'player',
                    player: t.player
                }
            ] : [];
            if (t.kind === 'ability') return [];
            const o = ctx.g.objects[t.id];
            return o && o.zcc === t.zcc && o.zone === 'battlefield' ? [
                {
                    kind: 'permanent',
                    object: o.id
                }
            ] : [];
        });
    }
    const players = refPlayers(ctx, ref).map((p)=>({
            kind: 'player',
            player: p
        }));
    const objects = refObjects(ctx, ref).filter((o)=>o.zone === 'battlefield').map((o)=>({
            kind: 'permanent',
            object: o.id
        }));
    return [
        ...players,
        ...objects
    ];
}
export const AMOUNT_KINDS = [
    'count',
    'happened',
    'cards',
    'stat',
    'life',
    'counters',
    'players',
    'devotion',
    'x',
    'event',
    'cast_before',
    'commander_casts',
    'kicks',
    'party',
    'life_lost',
    'opponents_attacked',
    'colors_spent',
    'cost_lki',
    'paid_times',
    'domain',
    'card_types',
    'blockers',
    'die_result',
    'votes',
    'greatest',
    'discarded_this_way',
    'spells_cast_this_turn',
    'colors_among',
    'commander_colors',
    'total_power',
    'moved_this_way',
    'damage_this_way',
    'life_this_turn',
    'excess_this_way',
    'mana_spent',
    'sum',
    'max',
    'unspent_mana',
    'attackers_this_turn',
    'distinct_mana_values',
    'drawn_this_turn',
    'tapped_this_way',
    'counters_among',
    'counters_removed',
    'attacks_this_turn',
    'convoked',
    'sacrificed_to_cast',
    'discover_shortfall',
    'source_damage_this_turn',
    'entered_this_turn',
    'discarded_this_turn',
    'distinct_names',
    'flips_won',
    'speed',
    'drawn_this_way',
    'creature_types_among',
    'distinct_powers',
    'most_sharing_type',
    'ability_resolutions',
    'countered_this_way',
    'devoured',
    'accepted_this_way',
    'highest_chosen',
    'sticker_vowels'
];
function refRefs(ctx, ref) {__u[2909]=1;
    if (ref.ref === 'target') return (ctx.targets[ref.index] ?? []).flatMap((t)=>t.kind === 'object' ? [
            {
                id: t.id,
                zcc: t.zcc
            }
        ] : []);
    if (ref.ref === 'trigger_object') return ctx.trigger?.object ? [
        ctx.trigger.object
    ] : [];
    if (ref.ref === 'self' && ctx.source) return [
        {
            id: ctx.source.id,
            zcc: ctx.sourceZcc ?? ctx.source.zcc
        }
    ];
    if (ref.ref === 'chosen_object') return ctx.resolution?.chosenObject ? [
        ctx.resolution.chosenObject
    ] : [];
    if (ref.ref === 'attached') {__u[2910]=1;
        const r = attachedRef(ctx);
        return r ? [
            r
        ] : [];
    }
    return refObjects(ctx, ref).map((o)=>({
            id: o.id,
            zcc: o.zcc
        }));
}
export function refAsLast(ctx, ref) {__u[2911]=1;
    const [now] = refObjects(ctx, ref);
    if (now?.zone === 'battlefield' || ref.ref === 'target') return now ?? null;
    const [r] = refRefs(ctx, ref);
    if (!r) return now ?? null;
    const before = ctx.trigger?.lki && r.id === (ref.ref === 'trigger_object' ? ctx.trigger.object?.id : ctx.source?.id) ? asItLastWas(ctx.g, {
        id: r.id,
        zcc: r.zcc - 1
    }) : null;
    return before ?? asItLastWas(ctx.g, r) ?? now ?? null;
}
export function howCast(ctx, ref = {
    ref: 'self'
}) {__u[2912]=1;
    return refAsLast(ctx, ref)?.cast;
}
function statOf(ctx, ref, stat) {__u[2913]=1;
    const { g } = ctx;
    const [r] = refRefs(ctx, ref);
    if (!r) return 0;
    const o = g.objects[r.id];
    if (stat === 'mana_value' && ref.ref === 'trigger_object' && ctx.trigger?.mv !== undefined && (!o || o.zcc !== r.zcc)) return ctx.trigger.mv;
    const left = stat === 'mana_value' && (!o || o.zcc !== r.zcc) ? (ctx.resolution?.moves ?? []).find((m)=>m.id === r.id && m.from === 'stack' && m.mv !== undefined) : undefined;
    if (left) return left.mv;
    const now = (x)=>stat === 'mana_value' ? manaValueOf(g, x) : stat === 'colors' ? chars(g, x).colors.length : chars(g, x)[stat];
    if (o && o.zcc === r.zcc && o.zone === 'battlefield') return now(o);
    const last = g.lastKnown?.[r.id];
    if (last && (last.zcc === r.zcc || (ref.ref === 'trigger_object' || ref.ref === 'self' && ctx.trigger?.lki) && last.zcc === r.zcc - 1)) return stat === 'mana_value' ? last.mv : stat === 'colors' ? (last.colors ?? []).length : last[stat];
    return o ? now(o) : 0;
}
function devotion(ctx, colors) {__u[2914]=1;
    let n = 0;
    for (const id of ctx.g.zones.battlefield){__u[2915]=1;
        const o = ctx.g.objects[id];
        if (o.controller !== ctx.controller) continue;
        for (const m of (faceOf(ctx.g, o).manaCost ?? '').matchAll(/\{([^}]+)\}/g)){__u[2916]=1;
            if (m[1].split('/').some((c)=>colors.includes(c))) n++;
        }
    }
    return n;
}
function count(ctx, e) {__u[2917]=1;
    const { g } = ctx;
    const source = ctx.source ?? null;
    switch(e.kind){
        case 'count':__u[2918]=1;
            {__u[2919]=1;
                const owners = e.filter.controlledBy ? refPlayers(ctx, e.filter.controlledBy) : null;
                const filter = bindFilter(ctx, e.filter);
                const matching = g.zones.battlefield.filter((id)=>(!owners || owners.includes(g.objects[id].controller)) && matchesFilter(g, g.objects[id], filter, {
                        controller: ctx.controller,
                        source
                    }));
                if (e.most) return Math.max(0, ...livePlayers(g).filter((p)=>e.anyPlayer || p !== ctx.controller).map((p)=>matching.filter((id)=>g.objects[id].controller === p).length));
                return matching.length;
            }
        case 'counters_among':__u[2920]=1;
            {__u[2921]=1;
                const filter = bindFilter(ctx, e.filter);
                return g.zones.battlefield.filter((id)=>matchesFilter(g, g.objects[id], filter, {
                        controller: ctx.controller,
                        source
                    })).reduce((n, id)=>n + (e.counter ? g.objects[id].counters[String(e.counter)] ?? 0 : Object.values(g.objects[id].counters).reduce((a, b)=>a + (b ?? 0), 0)), 0);
            }
        case 'cards':__u[2922]=1;
            {__u[2923]=1;
                const players = e.player ? refPlayers(ctx, e.player) : e.who === 'you' ? [
                    ctx.controller
                ] : livePlayers(g).filter((p)=>e.who === 'each' || p !== ctx.controller);
                const zone = e.zone;
                if (e.least && zone !== 'exile') return Math.min(...players.map((p)=>(g.zones[zone][p] ?? []).length));
                const ids = zone === 'exile' ? g.zones.exile : players.flatMap((p)=>g.zones[zone][p] ?? []);
                return ids.filter((id)=>{__u[2924]=1;
                    const o = g.objects[id];
                    return e.zone !== 'exile' || players.includes(o.owner) ? !e.filter || matchesFilter(g, o, e.filter, {
                        controller: ctx.controller,
                        source,
                        anyZone: true
                    }) : false;
                }).length;
            }
        case 'stat':__u[2925]=1;
            return statOf(ctx, e.of, e.stat);
        case 'mana_spent':__u[2926]=1;
            {__u[2927]=1;
                const how = howCast(ctx, e.of);
                if (!how && e.of.ref === 'trigger_object' && ctx.trigger?.manaSpent !== undefined) return ctx.trigger.manaSpent;
                return how?.manaSpent ?? 0;
            }
        case 'convoked':__u[2928]=1;
            return howCast(ctx, e.of)?.convoked?.length ?? 0;
        case 'sacrificed_to_cast':__u[2929]=1;
            return howCast(ctx, e.of)?.sacrificed ?? 0;
        case 'sum':__u[2930]=1;
            return e.parts.reduce((n, p)=>n + amountOf(ctx, p), 0);
        case 'max':__u[2931]=1;
            return Math.max(...e.parts.map((p)=>amountOf(ctx, p)));
        case 'unspent_mana':__u[2932]=1;
            {__u[2933]=1;
                const ps = g.players[ctx.controller];
                if (!ps) return 0;
                const colors = e.color ? [
                    e.color
                ] : Object.keys(ps.pool);
                return colors.reduce((n, c)=>n + (ps.pool[c] ?? 0), 0) + (ps.restricted ?? []).filter((r)=>!e.color || r.color === e.color).reduce((n, r)=>n + r.amount, 0);
            }
        case 'life':__u[2934]=1;
            if (e.most) return Math.max(0, ...refPlayers(ctx, e.who).map((p)=>g.players[p]?.life ?? 0));
            return g.players[refPlayers(ctx, e.who)[0] ?? '']?.life ?? 0;
        case 'counters':__u[2935]=1;
            {__u[2936]=1;
                const playerTarget = e.of.ref === 'target' ? ctx.targets[e.of.index]?.[0] : undefined;
                if (e.of.ref === 'players' || e.of.ref === 'trigger_player') {__u[2937]=1;
                    return refPlayers(ctx, e.of).reduce((n, p)=>{__u[2938]=1;
                        const ps = g.players[p];
                        return n + (e.counter === 'poison' ? ps?.poison ?? 0 : e.counter ? ps?.counters?.[e.counter] ?? 0 : 0);
                    }, 0);
                }
                if (e.of.ref === 'you' || playerTarget?.kind === 'player') {__u[2939]=1;
                    const ps = g.players[playerTarget?.kind === 'player' ? playerTarget.player : ctx.controller];
                    const pc = ps?.counters ?? {};
                    if (e.counter === 'poison') return ps?.poison ?? 0;
                    return e.counter ? pc[e.counter] ?? 0 : Object.values(pc).reduce((a, b)=>a + (b ?? 0), 0) + (ps?.poison ?? 0);
                }
                const [o] = refObjects(ctx, e.of);
                let counters = o?.counters;
                if (o && o.zone !== 'battlefield' && !Object.keys(o.counters).length) {__u[2940]=1;
                    const lk = g.lastKnown?.[o.id];
                    if (lk && lk.zcc + 1 === o.zcc) counters = lk.counters ?? {};
                }
                if (!o && e.of.ref === 'trigger_object' && ctx.trigger?.lki) counters = ctx.trigger.lki.counters;
                if (!o && !counters) {__u[2941]=1;
                    const [was] = refRefs(ctx, e.of);
                    const lk = was ? g.lastKnown?.[was.id] : undefined;
                    if (lk && (lk.zcc === was.zcc || ctx.trigger?.lki && lk.zcc === was.zcc - 1)) counters = lk.counters;
                }
                counters ??= {};
                return e.counter ? counters[e.counter] ?? 0 : Object.values(counters).reduce((a, b)=>a + b, 0);
            }
        case 'players':__u[2942]=1;
            {__u[2943]=1;
                if (e.lostGame) return g.order.filter((p)=>g.players[p]?.lost).length;
                const lands = (p)=>(g.turnLog.entered?.[p] ?? []).filter((id)=>g.objects[id] && (g.objects[id].zone === 'battlefield' ? hasType(g, g.objects[id], 'Land') : faceOf(g, g.objects[id]).types.includes('Land'))).length;
                return livePlayers(g).filter((p)=>(e.who === 'each' || p !== ctx.controller) && (!e.lostLife || lifeChange(g, p, -1, false, unrecorded(ctx.events)) > 0) && (e.drew === undefined || (g.turnLog.drawn?.[p] ?? 0) >= e.drew) && (e.landsEntered === undefined || lands(p) >= e.landsEntered) && (!e.drewThisWay || (ctx.resolution?.drew?.[p] ?? 0) > 0) && (!e.discardedNone || (ctx.resolution?.discarded?.[p] ?? 0) === 0) && (e.handAtMost === undefined || zoneList(g, 'hand', p).length <= e.handAtMost) && (e.handAtLeast === undefined || zoneList(g, 'hand', p).length >= e.handAtLeast) && (!e.handMoreThanYou || zoneList(g, 'hand', p).length > zoneList(g, 'hand', ctx.controller).length) && (!e.controlsMore || controlledCount(ctx, p, e.controlsMore) > controlledCount(ctx, ctx.controller, e.controlsMore)) && (!e.controlsFewer || controlledCount(ctx, p, e.controlsFewer) < controlledCount(ctx, ctx.controller, e.controlsFewer)) && (!e.combatDamaged || combatHits(g, false, unrecorded(ctx.events)).some((d)=>d.player === p)) && (!e.damaged || damageDealt(g, false, unrecorded(ctx.events)).some((d)=>d.to.kind === 'player' && d.to.player === p))).length;
            }
        case 'devotion':__u[2944]=1;
            return devotion(ctx, e.colors);
        case 'domain':__u[2945]=1;
            {__u[2946]=1;
                const types = new Set();
                const who = e.player ? refPlayers(ctx, e.player)[0] : ctx.controller;
                for (const id of g.zones.battlefield){__u[2947]=1;
                    const o = g.objects[id];
                    if (o.controller !== who) continue;
                    const c = chars(g, o);
                    if (c.types.includes('Land')) {__u[2948]=1;
                        for (const t of [
                            'Plains',
                            'Island',
                            'Swamp',
                            'Mountain',
                            'Forest'
                        ])if (c.subtypes.includes(t)) types.add(t);
                    }
                }
                return types.size;
            }
        case 'colors_among':__u[2949]=1;
            return colorsAmong(g, ctx.controller, e.filter, source).length;
        case 'creature_types_among':__u[2950]=1;
            {__u[2951]=1;
                const kinds = new Set();
                const filter = bindFilter(ctx, e.filter);
                for (const id of g.zones.battlefield){__u[2952]=1;
                    const o = g.objects[id];
                    if (matchesFilter(g, o, filter, {
                        controller: ctx.controller,
                        source
                    })) for (const k of creatureTypesOf(chars(g, o)))kinds.add(k);
                }
                return kinds.size;
            }
        case 'spells_cast_this_turn':__u[2953]=1;
            {__u[2954]=1;
                const p = e.player ? refPlayers(ctx, e.player)[0] : ctx.controller;
                if (p === undefined) return 0;
                const all = casts(g, false, unrecorded(ctx.events));
                const cast = e.other ? otherCasts(all, ctx.source, ctx.sourceZcc) : all;
                if (e.totalMv) return cast.filter((s)=>s.player === p).reduce((n, s)=>n + s.mv, 0);
                if (e.filter) return cast.filter((s)=>s.player === p && castMatches(g, s, e.filter, {
                        controller: ctx.controller,
                        source: ctx.source ?? null
                    })).length;
                if (e.opponents) return cast.filter((s)=>s.player !== ctx.controller).length;
                if (e.anyone) return cast.length;
                return cast.filter((s)=>s.player === p).length;
            }
        case 'attackers_this_turn':__u[2955]=1;
            return attackers(attacksMade(g, false, unrecorded(ctx.events))).filter((a)=>!e.mine || a.by === ctx.controller).length;
        case 'happened':__u[2956]=1;
            {__u[2957]=1;
                const [you] = e.of ? refPlayers(ctx, e.of) : [
                    ctx.controller
                ];
                return you ? countHappened(g, e, you, unrecorded(ctx.events)) : 0;
            }
        case 'distinct_mana_values':__u[2958]=1;
            {__u[2959]=1;
                const f = e.filter;
                const zone = f.zone ?? 'battlefield';
                const pool = zone === 'battlefield' ? g.zones.battlefield : zone === 'graveyard' || zone === 'hand' || zone === 'library' ? zoneList(g, zone, ctx.controller) : zone === 'exile' ? g.zones.exile : [];
                const mvs = new Set(pool.filter((id)=>matchesFilter(g, g.objects[id], f, {
                        controller: ctx.controller,
                        source: ctx.source ?? null,
                        anyZone: zone !== 'battlefield'
                    })).map((id)=>manaValueOf(g, g.objects[id])));
                return mvs.size;
            }
        case 'most_sharing_type':__u[2960]=1;
            {__u[2961]=1;
                const counts = new Map();
                const filter = bindFilter(ctx, e.filter);
                for (const id of g.zones.battlefield){__u[2962]=1;
                    const o = g.objects[id];
                    if (matchesFilter(g, o, filter, {
                        controller: ctx.controller,
                        source
                    })) for (const k of creatureTypesOf(chars(g, o)))counts.set(k, (counts.get(k) ?? 0) + 1);
                }
                return Math.max(0, ...counts.values());
            }
        case 'distinct_powers':__u[2963]=1;
            {__u[2964]=1;
                const f = e.filter;
                const ids = g.zones.battlefield.filter((id)=>matchesFilter(g, g.objects[id], f, {
                        controller: ctx.controller,
                        source: ctx.source ?? null
                    }));
                return new Set(ids.map((id)=>power(g, g.objects[id]))).size;
            }
        case 'discarded_this_turn':__u[2965]=1;
            {__u[2966]=1;
                const who = e.player ? refPlayers(ctx, e.player)[0] ?? null : ctx.controller;
                if (!who) return 0;
                return discards(g, false, unrecorded(ctx.events)).filter((d)=>d.player === who).length;
            }
        case 'ability_resolutions':__u[2967]=1;
            return g.resolving?.abilityCount ?? 0;
        case 'countered_this_way':__u[2968]=1;
            return ctx.resolution?.countered ?? 0;
        case 'devoured':__u[2969]=1;
            return ctx.source?.devoured ?? 0;
        case 'drawn_this_way':__u[2970]=1;
            return Object.values(ctx.resolution?.drew ?? {}).reduce((n, k)=>n + (k ?? 0), 0);
        case 'drawn_this_turn':__u[2971]=1;
            if (e.who === 'opponents' && e.max) return Math.max(0, ...livePlayers(g).filter((p)=>p !== ctx.controller).map((p)=>g.turnLog.drawn?.[p] ?? 0));
            if (e.who === 'opponents') return livePlayers(g).filter((p)=>p !== ctx.controller).reduce((n, p)=>n + (g.turnLog.drawn?.[p] ?? 0), 0);
            return g.turnLog.drawn?.[ctx.controller] ?? 0;
        case 'tapped_this_way':__u[2972]=1;
            return ctx.resolution?.tappedThisWay ?? 0;
        case 'damage_this_way':__u[2973]=1;
            return ctx.resolution?.damageDealt ?? 0;
        case 'source_damage_this_turn':__u[2974]=1;
            {__u[2975]=1;
                const s = ctx.source;
                if (!s) return 0;
                return dealtBy(g, {
                    id: s.id,
                    zcc: ctx.sourceZcc ?? s.zcc
                }, false, unrecorded(ctx.events)).reduce((n, d)=>n + d.amount, 0);
            }
        case 'discover_shortfall':__u[2976]=1;
            {__u[2977]=1;
                const mv = ctx.resolution?.discoveredMv;
                return mv === undefined ? 0 : Math.max(0, Number(e.n ?? 0) - mv);
            }
        case 'excess_this_way':__u[2978]=1;
            return ctx.resolution?.excess ?? 0;
        case 'accepted_this_way':__u[2979]=1;
            return ctx.resolution?.accepted ?? 0;
        case 'sticker_vowels':__u[2980]=1;
            return ctx.resolution?.sticker ? uniqueVowels(ctx.resolution.sticker) : 0;
        case 'highest_chosen':__u[2981]=1;
            return Math.max(0, ...Object.values(ctx.resolution?.numbers ?? {}));
        case 'distinct_names':__u[2982]=1;
            {__u[2983]=1;
                const f = e.filter;
                const names = g.zones.battlefield.map((id)=>g.objects[id]).filter((o)=>!o.faceDown && matchesFilter(g, o, f, {
                        controller: ctx.controller,
                        source: ctx.source ?? null
                    })).map((o)=>chars(g, o).name);
                return new Set(names).size;
            }
        case 'moved_this_way':__u[2984]=1;
            {__u[2985]=1;
                const moved = movedThisWay(ctx, e);
                if (e.stat === 'mana_value') return moved.reduce((n, m)=>n + (g.objects[m.id] ? manaValueOf(g, g.objects[m.id]) : 0), 0);
                if (e.stat === 'power' || e.stat === 'toughness') return moved.reduce((n, m)=>n + (g.objects[m.id] ? Math.max(0, chars(g, g.objects[m.id])[e.stat] ?? 0) : 0), 0);
                return moved.length;
            }
        case 'life_this_turn':__u[2986]=1;
            {__u[2987]=1;
                const damage = e.stat === 'damage' || e.stat === 'noncombat_damage';
                const players = e.player ? refPlayers(ctx, e.player) : e.who === 'you' ? [
                    ctx.controller
                ] : e.who === 'a_player' ? [
                    ...g.order
                ] : g.order.filter((p)=>p !== ctx.controller);
                const fresh = unrecorded(ctx.events);
                const each = players.map((p)=>damage ? damageTaken(g, p, false, fresh, e.stat === 'noncombat_damage') : lifeChange(g, p, e.stat === 'lost' ? -1 : 1, false, fresh));
                return e.who === 'an_opponent' || e.who === 'a_player' ? Math.max(0, ...each) : each.reduce((n, v)=>n + v, 0);
            }
        case 'discarded_this_way':__u[2988]=1;
            {__u[2989]=1;
                if (e.filter) {__u[2990]=1;
                    return (ctx.resolution?.moves ?? []).filter((m)=>m.effect === 'discard' && m.from === 'hand' && g.objects[m.id] && matchesFilter(g, g.objects[m.id], e.filter, {
                            controller: ctx.controller,
                            source: ctx.source ?? null,
                            anyZone: true
                        })).length;
                }
                if (e.mine) return ctx.resolution?.discarded?.[ctx.controller] ?? 0;
                const counts = Object.values(ctx.resolution?.discarded ?? {});
                return e.max ? Math.max(0, ...counts) : counts.reduce((a, b)=>a + b, 0);
            }
        case 'greatest':__u[2991]=1;
            {__u[2992]=1;
                const zone = e.filter.zone ?? 'battlefield';
                const ids = zone === 'battlefield' ? g.zones.battlefield : zone === 'exile' || zone === 'command' ? g.zones[zone] : zone === 'stack' ? [] : (e.filter.owner === 'you' ? [
                    ctx.controller
                ] : g.order).flatMap((p)=>g.zones[zone][p] ?? []);
                let best = 0;
                for (const id of ids){__u[2993]=1;
                    const o = g.objects[id];
                    if (!matchesFilter(g, o, e.filter, {
                        controller: ctx.controller,
                        source,
                        anyZone: zone !== 'battlefield'
                    })) continue;
                    const v = e.stat === 'power' ? power(g, o) : e.stat === 'toughness' ? toughness(g, o) : manaValueOf(g, o);
                    if (v > best) best = v;
                }
                return best;
            }
        case 'votes':__u[2994]=1;
            return ctx.resolution?.votes?.[e.option] ?? 0;
        case 'die_result':__u[2995]=1;
            return ctx.resolution?.dieResult ?? ctx.trigger?.dieResult ?? 0;
        case 'blockers':__u[2996]=1;
            {__u[2997]=1;
                const [o] = refObjects(ctx, e.of);
                const blocking = o && g.combat ? Object.entries(g.combat.blockers).filter(([id, bl])=>g.objects[id]?.zcc === bl.zcc && (bl.blocking === o.id || bl.alsoBlocking?.includes(o.id))).length : 0;
                return Math.max(0, blocking - (e.beyond ?? 0));
            }
        case 'entered_this_turn':__u[2998]=1;
            {__u[2999]=1;
                return enteredThisTurn(g, ctx.controller, e.filter);
            }
        case 'card_types':__u[3000]=1;
            {__u[3001]=1;
                if (e.discardedThisWay) return new Set((ctx.resolution?.moves ?? []).filter((m)=>m.effect === 'discard' && m.from === 'hand').flatMap((m)=>m.types)).size;
                const whose = e.whose === 'all' ? g.order : e.whose === 'opponents' ? g.order.filter((p)=>p !== ctx.controller) : [
                    ctx.controller
                ];
                return new Set(whose.flatMap((p)=>zoneList(g, 'graveyard', p)).flatMap((id)=>faceOf(g, g.objects[id]).types)).size;
            }
        case 'x':__u[3002]=1;
            return e.doubledAtLeast !== undefined && ctx.x >= e.doubledAtLeast ? 2 * ctx.x : ctx.x;
        case 'event':__u[3003]=1;
            return e.stat === 'power' ? ctx.trigger?.power ?? 0 : ctx.trigger?.amount ?? 0;
        case 'attacks_this_turn':__u[3004]=1;
            {__u[3005]=1;
                const [o] = refObjects(ctx, e.of);
                return o ? attacksBy(g, o, unrecorded(ctx.events)).length : 0;
            }
        case 'counters_removed':__u[3006]=1;
            return ctx.resolution?.countersRemoved ?? ctx.resolution?.entry.costLKI?.countersRemoved ?? 0;
        case 'speed':__u[3007]=1;
            return g.players[ctx.controller]?.speed ?? 0;
        case 'flips_won':__u[3008]=1;
            return (e.lost ? ctx.resolution?.flipsLost : ctx.resolution?.flipsWon) ?? 0;
        case 'party':__u[3009]=1;
            {__u[3010]=1;
                const roles = [
                    'Cleric',
                    'Rogue',
                    'Warrior',
                    'Wizard'
                ];
                const creatures = g.zones.battlefield.map((id)=>g.objects[id]).filter((o)=>o.controller === ctx.controller && chars(g, o).types.includes('Creature')).map((o)=>roles.filter((r)=>chars(g, o).subtypes.includes(r))).filter((rs)=>rs.length);
                const best = (i, used)=>i >= creatures.length ? 0 : Math.max(best(i + 1, used), ...creatures[i].filter((r)=>!used.has(r)).map((r)=>1 + best(i + 1, new Set([
                            ...used,
                            r
                        ]))));
                return Math.min(4, best(0, new Set()));
            }
        case 'life_lost':__u[3011]=1;
            return ctx.resolution?.lifeLost ?? 0;
        case 'opponents_attacked':__u[3012]=1;
            {__u[3013]=1;
                if (e.thisTurn) return new Set(attacksMade(g, false, unrecorded(ctx.events)).flatMap((a)=>a.was && a.by === ctx.controller && a.target.kind === 'player' && a.target.player !== ctx.controller ? [
                        a.target.player
                    ] : [])).size;
                const attacked = new Set();
                for (const [id, a] of Object.entries(g.combat?.attackers ?? {})){__u[3014]=1;
                    if (g.objects[id]?.controller === ctx.controller && a.target.kind === 'player' && a.target.player !== ctx.controller) attacked.add(a.target.player);
                }
                return attacked.size;
            }
        case 'cost_lki':__u[3015]=1;
            {__u[3016]=1;
                const lki = ctx.resolution?.entry.costLKI?.[e.cost] ?? ctx.resolution?.lkiThisWay?.[e.cost] ?? ctx.trigger?.lkiThisWay?.[e.cost];
                return lki?.reduce((n, x)=>n + x[e.stat], 0) ?? 0;
            }
        case 'colors_spent':__u[3017]=1;
            return howCast(ctx)?.colors ?? 0;
        case 'paid_times':__u[3018]=1;
            return (howCast(ctx)?.paid ?? []).filter((p)=>p === e.cost).length;
        case 'kicks':__u[3019]=1;
            return howCast(ctx)?.kicks ?? (howCast(ctx)?.kicked ? 1 : 0);
        case 'total_power':__u[3020]=1;
            {__u[3021]=1;
                let n = 0;
                for (const id of g.zones.battlefield){__u[3022]=1;
                    const o = g.objects[id];
                    if (matchesFilter(g, o, e.filter, {
                        controller: ctx.controller,
                        source: ctx.source ?? null
                    })) n += e.stat === 'mana_value' ? manaValueOf(g, o) : e.stat === 'toughness' ? Math.max(0, toughness(g, o)) : Math.max(0, power(g, o));
                }
                return n;
            }
        case 'commander_colors':__u[3023]=1;
            {__u[3024]=1;
                const colors = new Set();
                for (const o of Object.values(g.objects))if (o.commander && o.owner === ctx.controller && !o.spellCopy) for (const c of g.cards[o.card]?.colorIdentity ?? [])colors.add(c);
                return colors.size;
            }
        case 'commander_casts':__u[3025]=1;
            return Object.entries(g.commanderCasts).reduce((n, [id, k])=>n + (g.objects[id]?.owner === ctx.controller ? k : 0), 0);
        case 'cast_before':__u[3026]=1;
            {__u[3027]=1;
                const all = casts(g);
                const o = e.of.ref === 'self' ? ctx.source : refObjects(ctx, e.of)[0];
                const spell = e.of.ref === 'trigger_object' ? ctx.trigger?.object : undefined;
                const at = spell ? castOf(all, spell) : o ? ownCast(all, o, e.of.ref === 'self' ? ctx.sourceZcc ?? o.zcc : o.zcc) : -1;
                if (at < 0) return 0;
                return all.slice(0, at).filter((c)=>(!e.yours || c.player === ctx.controller) && castMatches(g, c, e.filter, {
                        controller: ctx.controller,
                        source: null
                    })).length;
            }
        default:__u[3028]=1;
            return 0;
    }
}
export const PERMANENT_CARD_TYPES = [
    'Artifact',
    'Battle',
    'Creature',
    'Enchantment',
    'Land',
    'Planeswalker'
];
export function bindFilter(ctx, f) {__u[3029]=1;
    if (f.controller === 'defending' && ctx.trigger?.object) f = boundDefender(ctx.g, f, ctx.trigger.object);
    const counted = [
        'power',
        'toughness',
        'manaValue'
    ].filter((k)=>f[k] && (typeof f[k].n === 'object' || f[k].n === 'X'));
    if (counted.length) {__u[3030]=1;
        const out = {
            ...f
        };
        for (const k of counted)out[k] = {
            ...f[k],
            n: f[k].n === 'X' ? ctx.x : amountOf(ctx, f[k].n)
        };
        return bindFilter(ctx, out);
    }
    if (f.attachedTo === 'affected') {__u[3031]=1;
        const { attachedTo: _a, ...rest } = f;
        const o = ctx.affected;
        return bindFilter(ctx, {
            ...rest,
            attachedToObject: o ? {
                id: o.id,
                zcc: o.zcc
            } : {
                id: '',
                zcc: -1
            }
        });
    }
    if (f.attachedToRef) {__u[3032]=1;
        const { attachedToRef, ...rest } = f;
        const o = refObjects(ctx, attachedToRef)[0];
        return bindFilter(ctx, {
            ...rest,
            attachedToObject: o && o.zone === 'battlefield' ? {
                id: o.id,
                zcc: o.zcc
            } : {
                id: '',
                zcc: -1
            }
        });
    }
    if (f.attachedToPlayerRef) {__u[3033]=1;
        const { attachedToPlayerRef, ...rest } = f;
        return bindFilter(ctx, {
            ...rest,
            attachedToPlayerId: refPlayers(ctx, attachedToPlayerRef)[0] ?? '\u0000none'
        });
    }
    if (f.attackingPlayerRef) {__u[3034]=1;
        const { attackingPlayerRef, ...rest } = f;
        return bindFilter(ctx, {
            ...rest,
            attackingPlayer: refPlayers(ctx, attackingPlayerRef)[0] ?? '\u0000none'
        });
    }
    if (f.subtypesChosenThisWay) {__u[3035]=1;
        const { subtypesChosenThisWay: _c, ...rest } = f;
        return bindFilter(ctx, {
            ...rest,
            subtypes: [
                ...new Set(ctx.resolution?.chosenTypes ?? [])
            ].length ? [
                ...new Set(ctx.resolution.chosenTypes)
            ] : [
                '\u0000none'
            ]
        });
    }
    if (f.sharesCreatureTypeWithSacrificed) {__u[3036]=1;
        const was = ctx.resolution?.entry.costLKI?.sacrificed?.[0] ?? ctx.resolution?.lkiThisWay?.sacrificed?.[0];
        const { sharesCreatureTypeWithSacrificed: _s, ...rest } = f;
        return bindFilter(ctx, {
            ...rest,
            sharesCreatureTypes: [
                ...was?.creatureTypes ?? []
            ]
        });
    }
    if (f.sharesCardTypeWithSacrificed) {__u[3037]=1;
        const was = ctx.resolution?.lkiThisWay?.sacrificed?.[0]?.types ?? [];
        const { sharesCardTypeWithSacrificed: _s, ...rest } = f;
        const types = PERMANENT_CARD_TYPES.filter((t)=>was.includes(t));
        return bindFilter(ctx, {
            ...rest,
            types: rest.types ? rest.types.filter((t)=>types.includes(t)) : types
        });
    }
    if (f.sharesCardTypeWith) {__u[3038]=1;
        const { sharesCardTypeWith, ...rest } = f;
        const [r] = refRefs(ctx, sharesCardTypeWith);
        const o = r ? ctx.g.objects[r.id]?.zcc === r.zcc ? ctx.g.objects[r.id] : asItLastWas(ctx.g, r) : null;
        const types = o ? chars(ctx.g, o).types : [];
        return bindFilter(ctx, {
            ...rest,
            types: rest.types ? rest.types.filter((t)=>types.includes(t)) : [
                ...types
            ]
        });
    }
    if (!f.sharesCreatureTypeWith && !f.otherThan && !f.sameNameAs && !f.differentNameAs && !f.radianceOf) return f;
    const out = {
        ...f
    };
    if (f.radianceOf) {__u[3039]=1;
        const [o] = refObjects(ctx, f.radianceOf);
        out.radiance = o ? {
            id: o.id,
            colors: [
                ...chars(ctx.g, o).colors
            ]
        } : {
            id: '',
            colors: []
        };
    }
    if (f.sameNameAs) {__u[3040]=1;
        const [o] = refObjects(ctx, f.sameNameAs);
        out.sameName = o ? nameOf(ctx.g, o) : '\u0000';
    }
    if (f.differentNameAs) {__u[3041]=1;
        const [o] = refObjects(ctx, f.differentNameAs);
        out.differentName = o ? nameOf(ctx.g, o) : '\u0000';
    }
    if (f.sharesCreatureTypeWith) {__u[3042]=1;
        const o = refAsLast(ctx, f.sharesCreatureTypeWith);
        out.sharesCreatureTypes = o ? [
            ...creatureTypesOf(chars(ctx.g, o))
        ] : [];
    }
    if (f.otherThan) {__u[3043]=1;
        const ids = refObjects(ctx, f.otherThan).map((o)=>o.id);
        out.notObject = ids.length > 1 ? ids : ids[0] ?? '';
    }
    return out;
}
export function movedThisWay(ctx, e) {__u[3044]=1;
    const how = e.how;
    const paid = how === 'sacrificed' ? ctx.resolution?.entry.costLKI?.sacrificed ?? [] : [];
    const fromCost = paid.map((s)=>({
            id: '',
            effect: 'sacrifice',
            from: 'battlefield',
            to: 'graveyard',
            types: s.types ?? [],
            subtypes: s.subtypes ?? [],
            controller: ctx.controller,
            ...s.token ? {
                token: true
            } : {}
        }));
    return [
        ...fromCost,
        ...ctx.resolution?.moves ?? []
    ].filter((m)=>{__u[3045]=1;
        if (e.yours && m.controller !== ctx.controller) return false;
        if (e.controlledBy && !refPlayers(ctx, e.controlledBy).includes(m.controller)) return false;
        const right = how === 'destroyed' ? m.effect === 'destroy' && m.from === 'battlefield' : how === 'exiled' ? m.to === 'exile' : how === 'sacrificed' ? /^sacrifice/.test(m.effect) && m.from === 'battlefield' : how === 'graveyard' ? m.to === 'graveyard' : how === 'returned' ? m.to === 'hand' && m.from === 'battlefield' : how === 'discarded' ? m.effect === 'discard' && m.from === 'hand' : how === 'library' ? m.to === 'library' : how === 'hand' ? m.to === 'hand' && m.from !== 'battlefield' : m.effect === 'mill' && m.from === 'library';
        if (e.other && ctx.source && m.id === ctx.source.id) return false;
        if (e.subtypes && !e.subtypes.some((t)=>(m.subtypes ?? []).includes(t))) return false;
        return right && (!e.types || e.types.some((t)=>m.types.includes(t))) && !(e.notTypes ?? []).some((t)=>m.types.includes(t)) && (e.token === undefined || Boolean(m.token) === e.token);
    });
}
export function amountOf(ctx, a) {__u[3046]=1;
    if (a === 'X') return ctx.x;
    if (typeof a === 'number') return a;
    if (a && typeof a === 'object' && 'kind' in a) {__u[3047]=1;
        const e = a;
        const base = count(ctx, e);
        const d = e.divisor ?? 2;
        const n = e.half ? e.half === 'up' ? Math.ceil(base / d) : Math.floor(base / d) : base;
        const out = n * (e.times ?? 1) + (e.plus ?? 0);
        return e.atMost !== undefined ? Math.min(out, e.atMost) : out;
    }
    return 0;
}
function contextFor(g, entry, r, events, answer, node) {__u[3048]=1;
    const sourceId = entry.kind === 'spell' ? entry.object : entry.source.id;
    const source = abilitySource(g, sourceId);
    const ctx = {
        g,
        controller: node?.asPlayer ?? entry.controller,
        events,
        targets: r.targets,
        x: entry.x,
        memo: r.memo,
        resolution: r
    };
    if (source) ctx.source = source;
    if (entry.kind === 'ability') {__u[3049]=1;
        ctx.sourceZcc = entry.source.zcc;
        if (entry.trigger) ctx.trigger = entry.trigger;
    } else if (source) ctx.sourceZcc = source.zcc;
    if (answer) ctx.answer = answer;
    if (node?.eachPlayer) ctx.eachPlayer = node.eachPlayer;
    return ctx;
}
export function recheckTargets(g, entry) {__u[3050]=1;
    const program = entry.program;
    if (program.specs.length === 0) return entry.targets;
    const sourceId = entry.kind === 'spell' ? entry.object : entry.source.id;
    const source = abilitySource(g, sourceId) ?? null;
    let chosen = 0;
    let legal = 0;
    const out = checkingOnResolution(()=>targetingAs(entry.kind === 'ability', ()=>withTriggerInfo(entry.kind === 'ability' ? entry.trigger : undefined, ()=>withPriorTargets(entry.targets, ()=>withTargetX(entry.x, ()=>program.specs.map((spec, i)=>(entry.targets[i] ?? []).filter((t)=>{__u[3051]=1;
                                chosen++;
                                const ok = isLegalTarget(g, entry.controller, spec, t, source);
                                if (ok) legal++;
                                return ok;
                            })))))));
    return chosen > 0 && legal === 0 && !program.specs.some((s)=>s.stillResolves) ? null : out;
}
export function startResolution(g, entry, targets) {__u[3052]=1;
    const lki = {};
    for (const list of targets)for (const t of list)if (t.kind === 'object' && g.objects[t.id]) lki[t.id] = g.objects[t.id].controller;
    const src = entry.kind === 'spell' ? g.objects[entry.object] : g.objects[entry.source.id];
    const att = src?.attachedTo ? g.objects[src.attachedTo.id] : undefined;
    if (att && att.zcc === src.attachedTo.zcc && lki[att.id] === undefined) lki[att.id] = att.controller;
    g.resolving = {
        entry,
        effects: plainCopy(entry.program.effects),
        index: 0,
        memo: {},
        targets,
        lki
    };
    if (entry.kind === 'ability' && JSON.stringify(entry.program.effects).includes('"ability_resolutions"')) {__u[3053]=1;
        const key = `${entry.source.id}:${entry.source.zcc}:${entry.text}`;
        const counts = g.turnLog.abilityResolutions ??= {};
        g.resolving.abilityCount = counts[key] = (counts[key] ?? 0) + 1;
    }
}
export function runResolution(g, events, answer) {__u[3054]=1;
    const r = g.resolving;
    const entry = r.entry;
    let pendingAnswer = answer;
    while(r.index < r.effects.length){__u[3055]=1;
        const node = r.effects[r.index];
        const result = runEffect(node, contextFor(g, entry, r, events, pendingAnswer, node));
        pendingAnswer = undefined;
        if (typeof result === 'object' && 'ask' in result) {__u[3056]=1;
            g.pending = result.ask;
            return false;
        }
        if (typeof result === 'object' && 'expand' in result) {__u[3057]=1;
            const as = node.asPlayer;
            const each = node.eachPlayer;
            const expanded = as ? result.expand.map((e)=>e.asPlayer ? e : {
                    ...e,
                    asPlayer: as
                }) : result.expand;
            r.effects.splice(r.index, 1, ...each ? expanded.map((e)=>e.eachPlayer ? e : {
                    ...e,
                    eachPlayer: each
                }) : expanded);
            r.memo = {};
            continue;
        }
        r.index++;
        r.memo = {};
        if (g.over) break;
    }
    g.resolving = null;
    return true;
}

import { matchesFilter, printedStatics, staticConditionHolds, staticsOf } from './characteristics.js';
import { evalCondition } from './conditions.js';
import { castMatches, casts } from './history.js';
import { amountOf } from './resolve.js';
import { faceOf } from './zones.js';
import { faceDownKindOf } from './face-down.js';
import { fitsTargets } from './targets-filter.js';
export function targetCostModifiersInPlay(g) {__u[1880]=1;
    return staticsOf(g, 'cost_modifier').some(([, a])=>Boolean(a.effect.targets));
}
export function applyCostModifiers(g, player, spell, face, cost, targets) {__u[1881]=1;
    const changes = [];
    const down = faceDownKindOf(face);
    const asCast = down && !spell.faceDown ? {
        ...spell,
        zone: 'stack',
        faceDown: down
    } : spell;
    const ctxFor = (controller, source)=>({
            g,
            controller,
            source,
            events: [],
            targets: [],
            x: 0,
            memo: {},
            eachPlayer: player
        });
    for (const a of printedStatics(face, 'cost_modifier')){__u[1882]=1;
        const e = a.effect;
        if (!e.self || e.perSacrificed || e.perExiled) continue;
        const ctx = ctxFor(player, spell);
        if (e.condition && !evalCondition(e.condition, ctx)) continue;
        if (e.targets && !fitsTargets(g, e.targets, targets, player, spell)) continue;
        for (const color of e.colors ?? [
            e.color
        ])changes.push({
            n: amountOf(ctx, e.amount),
            ...color ? {
                color
            } : {},
            change: e.change,
            ...e.coloredOnly ? {
                coloredOnly: true
            } : {}
        });
        if (e.generic) changes.push({
            n: e.generic,
            change: e.change
        });
    }
    const eminent = g.zones.command.flatMap((id)=>{__u[1883]=1;
        const o = g.objects[id];
        if (!o || o.emblem) return [];
        return printedStatics(faceOf(g, o), 'cost_modifier').flatMap((a)=>a.effect.eminence ? [
                [
                    o,
                    a
                ]
            ] : []);
    });
    const working = staticsOf(g, 'cost_modifier');
    for (const [source, a] of eminent.length ? [
        ...working,
        ...eminent
    ] : working){__u[1884]=1;
        const e = a.effect;
        if (e.self) continue;
        const whose = e.who ?? 'each';
        if (whose === 'you' ? player !== source.controller : whose === 'opponents' ? player === source.controller : false) continue;
        const ctx = ctxFor(source.controller, source);
        if (e.filter && !matchesFilter(g, asCast, e.filter, {
            controller: source.controller,
            source,
            anyZone: true
        })) continue;
        if (e.castFrom && !e.castFrom.includes(spell.zone)) continue;
        if (e.notFromHand && spell.zone === 'hand') continue;
        if (e.exceptCastersTurn && g.active === player) continue;
        if (e.firstEachTurn) {__u[1885]=1;
            const before = casts(g).filter((c)=>c.player === player && !(c.id === spell.id && (c.zcc === undefined || c.zcc === spell.zcc)) && castMatches(g, c, e.filter, {
                    controller: source.controller,
                    source
                }));
            if (before.length !== (e.nthEachTurn ?? 1) - 1) continue;
        }
        if (e.condition && !evalCondition(e.condition, ctx)) continue;
        if (e.targets && !fitsTargets(g, e.targets, targets, source.controller, source)) continue;
        for (const color of e.colors ?? [
            e.color
        ])changes.push({
            n: amountOf(ctx, e.amount),
            ...color ? {
                color
            } : {},
            change: e.change,
            ...e.coloredOnly ? {
                coloredOnly: true
            } : {}
        });
        if (e.generic) changes.push({
            n: e.generic,
            change: e.change
        });
    }
    for (const n of g.nextSpell ?? []){__u[1886]=1;
        if (n.player !== player || n.turn !== g.turn || !n.reduce) continue;
        if (!matchesFilter(g, spell, n.filter, {
            controller: player,
            source: g.objects[n.source.id] ?? null,
            anyZone: true
        })) continue;
        changes.push({
            n: n.reduce,
            change: 'less'
        });
    }
    for (const c of changes){__u[1887]=1;
        if (c.change !== 'more' || c.n <= 0) continue;
        if (c.color) cost.specific[c.color] = (cost.specific[c.color] ?? 0) + c.n;
        else cost.generic += c.n;
    }
    for (const c of changes){__u[1888]=1;
        if (c.change !== 'less' || c.n <= 0) continue;
        let n = c.n;
        if (c.color) {__u[1889]=1;
            const have = cost.specific[c.color] ?? 0;
            const off = Math.min(have, n);
            cost.specific[c.color] = have - off;
            n -= off;
            for(let i = cost.phyrexian.length - 1; i >= 0 && n > 0 && c.coloredOnly; i--){__u[1890]=1;
                if (cost.phyrexian[i].includes(c.color)) {__u[1891]=1;
                    cost.phyrexian = cost.phyrexian.filter((_, j)=>j !== i);
                    n--;
                }
            }
            if (c.coloredOnly) continue;
        }
        cost.generic = Math.max(0, cost.generic - n);
    }
}
export function applyCostFloor(g, cost) {__u[1892]=1;
    let floor = 0;
    for (const [source, a] of staticsOf(g, 'spell_cost_floor'))if (staticConditionHolds(g, a.effect, source)) floor = Math.max(floor, Number(a.effect.amount));
    if (!floor) return;
    const total = cost.generic + Object.values(cost.specific).reduce((n, v)=>n + (v ?? 0), 0) + cost.hybrid.length + cost.phyrexian.length;
    if (total < floor) cost.generic += floor - total;
}

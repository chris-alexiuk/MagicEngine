import { colorsAmong, hasType, manaAbilities, matchesFilter, once } from './characteristics.js';
import { evalCondition } from './conditions.js';
export const MANA_COLORS = [
    'W',
    'U',
    'B',
    'R',
    'G',
    'C'
];
export function manaOption(option, source) {__u[2435]=1;
    const out = [];
    for (const sym of option){__u[2436]=1;
        const c = sym === 'chosen' ? source?.chosen?.color : sym === 'noted' ? source?.chosen?.noted : sym;
        if (!c || !MANA_COLORS.includes(c)) return null;
        out.push(c);
    }
    return out;
}
export function commanderIdentity(g, player) {__u[2437]=1;
    return once(g, `identity ${player}`, ()=>identityOf(g, player));
}
function identityOf(g, player) {__u[2438]=1;
    const out = new Set();
    for (const o of Object.values(g.objects)){__u[2439]=1;
        if (!o.commander || o.owner !== player) continue;
        for (const c of g.cards[o.card]?.colorIdentity ?? [])out.add(c);
    }
    return [
        ...out
    ];
}
export function branchNow(g, player, o, node) {__u[2440]=1;
    if (node.type !== 'if' || !node.cond) return null;
    const holds = evalCondition(node.cond, {
        g,
        controller: player,
        source: o,
        events: [],
        targets: [],
        x: 0,
        memo: {}
    });
    return (holds ? node.effects : node.else) ?? [];
}
function producible(g, player, who, anyType, only) {__u[2441]=1;
    const out = new Set();
    for (const id of g.zones.battlefield){__u[2442]=1;
        const land = g.objects[id];
        if (who === 'you' !== (land.controller === player) || !hasType(g, land, 'Land')) continue;
        if (only && !matchesFilter(g, land, only, {
            controller: player,
            source: null
        })) continue;
        for (const a of manaAbilities(g, land)){__u[2443]=1;
            for (const e of a.effects.flatMap((x)=>branchNow(g, land.controller, land, x) ?? [
                    x
                ])){__u[2444]=1;
                if (e.type !== 'add_mana') continue;
                const m = e;
                if (m.couldProduce) continue;
                for (const option of m.options ?? [])for (const c of manaOption(option, land) ?? [])out.add(c);
                if (m.anyColor) for (const c of anyColorChoices(g, land.controller, m.identity))out.add(c);
            }
        }
    }
    return MANA_COLORS.filter((c)=>out.has(c) && (anyType || c !== 'C'));
}
export function anyColorChoices(g, player, identity, effect, source) {__u[2445]=1;
    if (effect?.couldProduce) return producible(g, player, effect.couldProduce, Boolean(effect.anyType), effect.couldProduceFilter);
    if (effect?.exiledColors) {__u[2446]=1;
        if (!source) return [];
        const colors = new Set();
        for (const id of g.zones.exile){__u[2447]=1;
            const o = g.objects[id];
            if (o.exiledBy?.id === source.id && o.exiledBy.zcc === source.zcc) for (const c of g.cards[o.card]?.faces[0]?.colors ?? [])colors.add(c);
        }
        return [
            ...colors
        ];
    }
    if (effect?.colorsAmong) return colorsAmong(g, player, effect.colorsAmong, null);
    const all = [
        'W',
        'U',
        'B',
        'R',
        'G'
    ];
    if (!identity) return all;
    const allowed = commanderIdentity(g, player);
    return all.filter((c)=>allowed.includes(c));
}
export function emptyPool() {__u[2448]=1;
    return {
        W: 0,
        U: 0,
        B: 0,
        R: 0,
        G: 0,
        C: 0
    };
}
export function poolTotal(pool) {__u[2449]=1;
    return MANA_COLORS.reduce((n, c)=>n + pool[c], 0);
}
export function manaOnly(cost, life = []) {__u[2450]=1;
    if (!cost.phyrexian.length) return cost;
    const out = {
        ...cost,
        specific: {
            ...cost.specific
        },
        hybrid: [
            ...cost.hybrid
        ],
        phyrexian: []
    };
    cost.phyrexian.forEach((colors, i)=>{__u[2451]=1;
        if (life.includes(i)) return;
        if (colors.length === 1) out.specific[colors[0]] = (out.specific[colors[0]] ?? 0) + 1;
        else out.hybrid.push([
            ...colors
        ]);
    });
    return out;
}
export function reduceCostBy(cost, by) {__u[2452]=1;
    let generic = by.generic;
    for (const [c, n] of Object.entries(by.specific)){__u[2453]=1;
        const have = cost.specific[c] ?? 0;
        const off = Math.min(have, n);
        if (off) cost.specific[c] = have - off;
        generic += n - off;
    }
    generic += by.hybrid.length + by.phyrexian.length;
    cost.generic = Math.max(0, cost.generic - generic);
}
export function parseManaCost(cost) {__u[2454]=1;
    const out = {
        generic: 0,
        specific: {},
        hybrid: [],
        x: 0,
        unsupported: [],
        phyrexian: []
    };
    for (const m of cost.matchAll(/\{([^}]+)\}/g)){__u[2455]=1;
        const sym = m[1];
        if (/^\d+$/.test(sym)) out.generic += Number(sym);
        else if (sym === 'X') out.x++;
        else if (/^[WUBRGC]$/.test(sym)) {__u[2456]=1;
            const c = sym;
            out.specific[c] = (out.specific[c] ?? 0) + 1;
        } else if (/^([WUBRGC2])\/([WUBRG])$/.test(sym)) {__u[2457]=1;
            out.hybrid.push(sym.split('/'));
        } else if (/^[WUBRG](?:\/[WUBRG])?\/P$/.test(sym)) {__u[2458]=1;
            out.phyrexian.push(sym.split('/').slice(0, -1));
        } else out.unsupported.push(sym);
    }
    return out;
}
export function payFromPool(pool, cost, xValue = 0) {__u[2459]=1;
    if (cost.unsupported.length) return null;
    cost = manaOnly(cost);
    const left = {
        ...pool
    };
    for (const c of MANA_COLORS){__u[2460]=1;
        const need = cost.specific[c] ?? 0;
        if (left[c] < need) return null;
        left[c] -= need;
    }
    let generic = cost.generic + cost.x * xValue;
    for (const options of cost.hybrid){__u[2461]=1;
        const colors = options.filter((o)=>o !== '2');
        const best = colors.filter((c)=>left[c] > 0).sort((a, b)=>left[b] - left[a])[0];
        if (best) left[best]--;
        else if (options.includes('2')) generic += 2;
        else return null;
    }
    const order = [
        ...MANA_COLORS
    ].sort((a, b)=>a === 'C' ? -1 : b === 'C' ? 1 : left[b] - left[a]);
    for (const c of order){__u[2462]=1;
        const take = Math.min(left[c], generic);
        left[c] -= take;
        generic -= take;
    }
    return generic === 0 ? left : null;
}
export function shortfall(pool, cost, xValue = 0) {__u[2463]=1;
    if (cost.unsupported.length) return null;
    cost = manaOnly(cost);
    const left = {
        ...pool
    };
    const specific = [];
    for (const c of MANA_COLORS){__u[2464]=1;
        let need = cost.specific[c] ?? 0;
        const have = Math.min(left[c], need);
        left[c] -= have;
        need -= have;
        for(let i = 0; i < need; i++)specific.push(c);
    }
    let generic = cost.generic + cost.x * xValue;
    for (const options of cost.hybrid){__u[2465]=1;
        const color = options.find((o)=>o !== '2' && left[o] > 0);
        if (color) left[color]--;
        else if (options.includes('2')) generic += 2;
        else specific.push(options[0]);
    }
    generic = Math.max(0, generic - poolTotal(left));
    return {
        specific,
        generic
    };
}

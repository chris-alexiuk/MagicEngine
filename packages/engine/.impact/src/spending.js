import { matchesFilter } from './characteristics.js';
import { MANA_COLORS, manaOnly, payFromPool } from './mana.js';
import { anyColorPermission } from './permissions.js';
import { spendAnyColor } from './player-rules.js';
export const OTHER_PURPOSE = {
    kind: 'other'
};
export function canSpend(g, player, spend, purpose, source) {__u[3116]=1;
    if (!spend) return true;
    const ok = (o, f)=>matchesFilter(g, o, f, {
            controller: player,
            anyZone: true,
            source: source ?? null
        });
    if (purpose.kind === 'spell') return Boolean(spend.spells && ok(purpose.object, spend.spells));
    if (purpose.kind === 'ability') return Boolean(spend.abilities && ok(purpose.source, spend.abilities));
    if (purpose.kind === 'unlock' || purpose.kind === 'face_up') return Boolean(spend.special?.includes(purpose.kind));
    return Boolean(spend.other);
}
export function spendablePool(g, player, purpose) {__u[3117]=1;
    const ps = g.players[player];
    const out = {
        ...ps.pool
    };
    for (const r of ps.restricted ?? [])if (canSpend(g, player, r.spend, purpose, sourceOf(g, r))) out[r.color] += r.amount;
    return out;
}
const sourceOf = (g, r)=>r.source ? g.objects[r.source.id] ?? null : null;
export let lastSpentRestricted = [];
export function asThoughAnyColor(g, player, purpose) {__u[3118]=1;
    const spell = purpose.kind === 'spell' ? purpose.object : undefined;
    const permission = spell ? anyColorPermission(g, player, spell) : false;
    if (permission) return permission;
    const rule = spendAnyColor(g, player, spell, purpose.kind === 'ability' ? purpose.source : undefined);
    return rule === true ? 'color' : rule;
}
export function anyColorCost(cost, how = 'color') {__u[3119]=1;
    cost = manaOnly(cost);
    if (typeof how === 'object') {__u[3120]=1;
        const colored = MANA_COLORS.filter((c)=>c !== 'C').flatMap((c)=>Array.from({
                length: cost.specific[c] ?? 0
            }, ()=>[
                    c
                ]));
        const wider = [
            ...colored,
            ...cost.hybrid
        ].map((options)=>[
                ...new Set([
                    ...options,
                    ...how
                ])
            ]);
        return {
            ...cost,
            specific: {
                ...cost.specific.C ? {
                    C: cost.specific.C
                } : {},
                ...Object.fromEntries(how.map((c)=>[
                        c,
                        wider.filter((o)=>o.length === 1 && o[0] === c).length
                    ]).filter(([, n])=>n))
            },
            hybrid: wider.filter((o)=>o.length > 1)
        };
    }
    const kinds = how === 'type' ? MANA_COLORS : MANA_COLORS.filter((c)=>c !== 'C');
    const colored = kinds.reduce((n, c)=>n + (cost.specific[c] ?? 0), 0);
    return {
        ...cost,
        generic: cost.generic + colored + cost.hybrid.length,
        specific: how === 'color' && cost.specific.C ? {
            C: cost.specific.C
        } : {},
        hybrid: []
    };
}
export function canPayMana(g, player, cost, x, purpose) {__u[3121]=1;
    const anyColor = asThoughAnyColor(g, player, purpose);
    return payFromPool(spendablePool(g, player, purpose), anyColor ? anyColorCost(cost, anyColor) : cost, x) !== null;
}
export function payMana(g, player, cost, x, purpose) {__u[3122]=1;
    const anyColor = asThoughAnyColor(g, player, purpose);
    if (anyColor) cost = anyColorCost(cost, anyColor);
    const ps = g.players[player];
    const usable = (ps.restricted ?? []).filter((r)=>r.amount > 0 && canSpend(g, player, r.spend, purpose, sourceOf(g, r)));
    lastSpentRestricted = [];
    const combined = {
        ...ps.pool
    };
    for (const r of usable)combined[r.color] += r.amount;
    const left = payFromPool(combined, cost, x);
    if (!left) return null;
    const spent = {
        ...combined
    };
    for (const c of MANA_COLORS){__u[3123]=1;
        spent[c] = combined[c] - left[c];
        let owed = spent[c];
        for (const r of usable){__u[3124]=1;
            if (r.color !== c || !owed) continue;
            const take = Math.min(r.amount, owed);
            r.amount -= take;
            owed -= take;
            if (take) lastSpentRestricted.push(r);
        }
        ps.pool[c] -= owed;
    }
    if (ps.restricted) ps.restricted = ps.restricted.filter((r)=>r.amount > 0);
    return spent;
}

import { chars, hasProtectionFrom, hasType, matchesFilter, objectAbilities, staticConditionHolds } from './characteristics.js';
import { fitsDamage } from './damage-filter.js';
import { says } from './instead-moves.js';
import { removeShield } from './permanents.js';
import { playerProtectedFrom } from './player-rules.js';
import { amountEffects } from './quantities.js';
import { runThrough } from './registry.js';
import { abilitySources } from './zones.js';
const recipientKey = (to)=>to.kind === 'player' ? to.player : to.object;
const same = (a, b)=>a.kind === 'player' ? b.kind === 'player' && a.player === b.player : b.kind === 'permanent' && a.object === b.object;
let together;
export function dealtTogether(run) {__u[2199]=1;
    const was = together;
    together = new Set();
    try {__u[2200]=1;
        return run();
    } finally{__u[2201]=1;
        together = was;
    }
}
const record = (h, amount)=>({
        key: '',
        run: (_g, _o, events)=>void events.push({
                type: 'prevented',
                source: h.source.id,
                amount,
                to: h.to
            })
    });
function followUp(g, then, amount, source, to, events) {__u[2202]=1;
    const holder = then.source ? g.objects[then.source.id] : undefined;
    const ctx = {
        g,
        controller: then.controller,
        ...holder ? {
            source: holder
        } : {},
        events,
        targets: then.targets ?? [],
        x: 0,
        memo: {},
        trigger: {
            amount,
            object: then.about === 'recipient' && to.kind === 'permanent' && g.objects[to.object] ? {
                id: to.object,
                zcc: g.objects[to.object].zcc
            } : {
                id: source.id,
                zcc: source.zcc
            },
            ...to.kind === 'player' ? {
                player: to.player
            } : {}
        }
    };
    runThrough(then.effects, ctx);
}
function less(h, left, more = []) {__u[2203]=1;
    return {
        ...h,
        amount: left,
        also: [
            ...h.also,
            ...h.amount > left ? [
                record(h, h.amount - left)
            ] : [],
            ...more
        ]
    };
}
export const DAMAGE_RULES = {
    redirected (g, h) {__u[2204]=1;
        if (h.amount <= 0) return [];
        const out = [];
        const { source, to, combat } = h;
        for (const id of g.zones.battlefield){__u[2205]=1;
            const holder = g.objects[id];
            objectAbilities(g, holder).forEach((a, i)=>{__u[2206]=1;
                if (a.kind !== 'static' || a.effect.type !== 'redirect_damage') return;
                const e = a.effect;
                if (!staticConditionHolds(g, e, holder) || !fitsDamage(g, e.damage, holder, {
                    source,
                    to,
                    combat
                })) return;
                const attached = holder.attachedTo && g.objects[holder.attachedTo.id]?.zcc === holder.attachedTo.zcc ? g.objects[holder.attachedTo.id] : undefined;
                const there = e.to === 'self' ? holder : attached;
                if (!there || there.zone !== 'battlefield') return;
                const candidate = e.to === 'attached_controller' ? {
                    kind: 'player',
                    player: there.controller
                } : {
                    kind: 'permanent',
                    object: there.id
                };
                if (candidate.kind === 'permanent' && ![
                    'Creature',
                    'Planeswalker',
                    'Battle'
                ].some((t)=>hasType(g, there, t))) return;
                if (same(candidate, to)) return;
                out.push({
                    key: `redirect:${id}:${holder.zcc}:${i}`,
                    label: says(g, holder, a.text),
                    apply: (d)=>({
                            ...d,
                            to: candidate
                        })
                });
            });
        }
        return out;
    },
    changed (g, h) {__u[2207]=1;
        if (h.amount <= 0) return [];
        return amountEffects(g, 'damage', {
            source: h.source,
            to: h.to,
            combat: h.combat
        }).map((e)=>({
                key: `amount:${e.key}`,
                label: e.label,
                apply: (d)=>({
                        ...d,
                        amount: e.change(d.amount)
                    })
            }));
    },
    prevented (g, h) {__u[2208]=1;
        if (h.unpreventable || h.amount <= 0) return [];
        const out = [];
        const { source, to, combat, amount } = h;
        const about = {
            source,
            to,
            combat
        };
        const recipient = to.kind === 'permanent' ? g.objects[to.object] : undefined;
        if (recipient) {__u[2209]=1;
            chars(g, recipient).keywords.forEach((k, ki)=>{__u[2210]=1;
                if (k.id !== 'ability') return;
                (k.abilities ?? []).forEach((a, ai)=>{__u[2211]=1;
                    if (a.kind !== 'static' || a.effect.type !== 'prevent_damage') return;
                    if (!fitsDamage(g, a.effect.damage, recipient, about)) return;
                    out.push({
                        key: `prevent:own:${recipient.id}:${ki}:${ai}`,
                        label: says(g, recipient, a.text),
                        apply: (d)=>less(d, 0)
                    });
                });
            });
        }
        for (const id of abilitySources(g)){__u[2212]=1;
            const holder = g.objects[id];
            objectAbilities(g, holder).forEach((a, i)=>{__u[2213]=1;
                if (a.kind !== 'static' || a.effect.type !== 'prevent_damage') return;
                const e = a.effect;
                const batch = `${holder.id}:${recipientKey(to)}`;
                const batched = Boolean(e.then && !e.eachSource);
                if (!staticConditionHolds(g, e, holder) && !(batched && together?.has(batch))) return;
                if (e.atMost !== undefined && amount > e.atMost) return;
                if (!fitsDamage(g, e.damage, holder, about)) return;
                const key = `prevent:${holder.id}:${holder.zcc}:${i}`;
                const label = says(g, holder, a.text);
                if (e.allBut !== undefined) {__u[2214]=1;
                    const cap = e.allBut;
                    if (amount > cap) out.push({
                        key,
                        label,
                        apply: (d)=>d.amount > cap ? less(d, cap) : d
                    });
                    return;
                }
                if (e.half) {__u[2215]=1;
                    out.push({
                        key,
                        label,
                        apply: (d)=>less(d, Math.floor(d.amount / 2))
                    });
                    return;
                }
                if (e.amount) {__u[2216]=1;
                    const n = e.amount;
                    out.push({
                        key,
                        label,
                        apply: (d)=>less(d, Math.max(0, d.amount - n))
                    });
                    return;
                }
                const then = e.then;
                const once = batched && !JSON.stringify(then).includes('"kind":"event"');
                const holderRef = {
                    id: holder.id,
                    zcc: holder.zcc
                };
                const controller = holder.controller;
                out.push({
                    key,
                    label,
                    apply: (d)=>less(d, 0, then ? [
                            {
                                key: '',
                                late: true,
                                run: (game, _o, events)=>{__u[2217]=1;
                                    const again = once && together?.has(batch);
                                    if (batched) together?.add(batch);
                                    if (!again) followUp(game, {
                                        effects: then,
                                        controller,
                                        source: holderRef,
                                        about: 'recipient'
                                    }, d.amount, d.source, d.to, events);
                                }
                            }
                        ] : [])
                });
            });
        }
        return out;
    },
    shielded (g, h) {__u[2218]=1;
        if (h.unpreventable || h.amount <= 0) return [];
        const out = [];
        const { source, to, combat } = h;
        for (const p of g.prevention){__u[2219]=1;
            if (p.turn !== g.turn && p.untilTurnOf === undefined || p.combat && !combat) continue;
            if (!(p.amount === 'all' || p.amount > 0)) continue;
            if (p.to) {__u[2220]=1;
                const hit = p.to.kind === 'player' ? to.kind === 'player' && to.player === p.to.player : p.to.kind === 'object' && to.kind === 'permanent' && to.object === p.to.id && g.objects[p.to.id]?.zcc === p.to.zcc;
                if (!hit) continue;
            }
            if (p.by && !(p.by.kind === 'object' && p.by.id === source.id && p.by.zcc === source.zcc)) continue;
            const fctx = {
                controller: p.controller ?? source.controller,
                source: null,
                anyZone: true
            };
            if (p.byFilter && !matchesFilter(g, source, p.byFilter, fctx)) continue;
            if (p.toFilter && !(to.kind === 'permanent' && g.objects[to.object] && matchesFilter(g, g.objects[to.object], p.toFilter, fctx))) continue;
            out.push({
                key: `shield:${p.id}`,
                label: 'An effect this turn: prevent that damage',
                apply: (d)=>{__u[2221]=1;
                    const used = p.once || p.amount === 'all' ? d.amount : Math.min(p.amount, d.amount);
                    const then = p.then;
                    return {
                        ...less(d, d.amount - used, [
                            {
                                key: '',
                                run: (game)=>{__u[2222]=1;
                                    const shield = game.prevention.find((x)=>x.id === p.id);
                                    if (!shield) return;
                                    if (shield.once) shield.amount = 0;
                                    else if (shield.amount !== 'all') shield.amount -= used;
                                    if (shield.amount !== 'all' && shield.amount <= 0) game.prevention = game.prevention.filter((x)=>x !== shield);
                                }
                            },
                            ...then && used > 0 ? [
                                {
                                    key: '',
                                    late: true,
                                    run: (game, _o, events)=>followUp(game, then, used, d.source, d.to, events)
                                }
                            ] : []
                        ]),
                        spent: d.spent + (p.once ? 1 : p.amount === 'all' ? 0 : used)
                    };
                }
            });
        }
        return out;
    },
    protected (g, h) {__u[2223]=1;
        if (h.unpreventable || h.amount <= 0) return [];
        const { source, to } = h;
        if (to.kind === 'player') {__u[2224]=1;
            if (!playerProtectedFrom(g, to.player, source)) return [];
            return [
                {
                    key: `protection:${to.player}`,
                    label: 'Protection from its source: the damage is prevented',
                    apply: (d)=>less(d, 0)
                }
            ];
        }
        const o = g.objects[to.object];
        if (!o || o.zone !== 'battlefield' || !hasProtectionFrom(g, o, source)) return [];
        return [
            {
                key: `protection:${o.id}`,
                label: 'Protection from its source: the damage is prevented',
                apply: (d)=>({
                        ...d,
                        amount: 0
                    })
            }
        ];
    },
    shield_counter (g, h) {__u[2225]=1;
        if (h.amount <= 0 || h.to.kind !== 'permanent') return [];
        const o = g.objects[h.to.object];
        if (!o || o.zone !== 'battlefield' || (o.counters.shield ?? 0) <= 0) return [];
        return [
            {
                key: `shield_counter:${o.id}`,
                label: 'Its shield counter: remove it instead',
                apply: (d)=>({
                        ...d,
                        amount: 0,
                        spent: d.spent + 1000,
                        also: [
                            ...d.also,
                            {
                                key: '',
                                run: (_g, _o, events)=>void removeShield(o, events)
                            }
                        ]
                    })
            }
        ];
    }
};
export const leastDamage = (a, b)=>(b?.amount ?? 0) - (a?.amount ?? 0) || (b?.spent ?? 0) - (a?.spent ?? 0);

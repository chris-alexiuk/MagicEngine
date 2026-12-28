import { chars, matchesFilter, objectAbilities, staticConditionHolds } from './characteristics.js';
import { enterReplacementFor } from './registry.js';
import { amountOf } from './resolve.js';
import { abilitySources, entersAlongside, withText } from './zones.js';
function changed(h, change) {__u[2241]=1;
    const counters = {
        ...h.counters
    };
    for (const [counter, n] of Object.entries(change.counters ?? {}))counters[counter] = (counters[counter] ?? 0) + n;
    return {
        ...h,
        tapped: change.tapped ?? h.tapped,
        counters,
        also: [
            ...h.also,
            ...change.also ?? []
        ]
    };
}
function* others(g, o, tag, sameController = false) {__u[2242]=1;
    for (const id of abilitySources(g)){__u[2243]=1;
        if (id === o.id || entersAlongside(id)) continue;
        const source = g.objects[id];
        if (!source || source.zone !== 'battlefield' || sameController && source.controller !== o.controller) continue;
        for (const [i, a] of objectAbilities(g, source).entries()){__u[2244]=1;
            if (a.kind !== 'static' || a.effect.type !== tag) continue;
            if (!staticConditionHolds(g, a.effect, source)) continue;
            if (!matchesFilter(g, o, a.effect.filter ?? {}, {
                controller: source.controller,
                source,
                anyZone: true
            })) continue;
            yield {
                source,
                node: a.effect,
                text: a.text,
                key: `${tag}:${source.id}:${source.zcc}:${i}`
            };
        }
    }
}
export const ENTER_RULES = {
    own (g, h) {__u[2245]=1;
        const o = h.object;
        const at = o.copyOf ?? o;
        const def = g.cards[at.card];
        const printedFace = def?.faces[at.face] ?? def?.faces[0];
        const face = printedFace && withText(g, printedFace, o.textBox);
        const abilities = face ? [
            ...face.abilities,
            ...face.keywords.flatMap((k)=>k.abilities ?? [])
        ] : [];
        const out = [];
        abilities.forEach((ability, i)=>{__u[2246]=1;
            if (ability.kind !== 'static') return;
            const change = enterReplacementFor(ability.effect.type)?.(ability.effect, o, g);
            if (change) out.push({
                key: `own:${i}`,
                label: ability.text,
                apply: (e)=>changed(e, change)
            });
        });
        return out;
    },
    granted (g, h) {__u[2247]=1;
        const o = h.object;
        const at = o.copyOf ?? o;
        const def = g.cards[at.card];
        const printedFace = def?.faces[at.face] ?? def?.faces[0];
        const face = printedFace && withText(g, printedFace, o.textBox);
        const printed = new Set(face?.keywords.map((k)=>k.id) ?? []);
        const out = [];
        chars(g, o).keywords.forEach((k, i)=>{__u[2248]=1;
            if (printed.has(k.id)) return;
            (k.abilities ?? []).forEach((a, j)=>{__u[2249]=1;
                if (a.kind !== 'static' || a.effect.type !== 'as_enters') return;
                const change = enterReplacementFor('as_enters')?.(a.effect, o, g);
                if (change) out.push({
                    key: `granted:${i}:${j}`,
                    label: a.text,
                    apply: (e)=>changed(e, change)
                });
            });
        });
        return out;
    },
    tapped_by_others (g, h) {__u[2250]=1;
        return [
            ...others(g, h.object, 'enter_tapped_others')
        ].map((s)=>({
                key: s.key,
                label: s.text,
                apply: (e)=>changed(e, {
                        tapped: true
                    })
            }));
    },
    counters_by_others (g, h) {__u[2251]=1;
        const o = h.object;
        return [
            ...others(g, o, 'enter_counters_others')
        ].map((s)=>{__u[2252]=1;
            const effect = s.node;
            let n = Number(effect.amount ?? 1);
            if (effect.amount && typeof effect.amount === 'object') {__u[2253]=1;
                const a = effect.amount;
                const counted = effect.notEntering && a.kind === 'count' ? {
                    ...a,
                    filter: {
                        ...a.filter,
                        notObject: o.id
                    }
                } : a;
                n = Math.max(0, amountOf({
                    g,
                    controller: s.source.controller,
                    source: s.source,
                    events: [],
                    targets: [],
                    x: 0,
                    memo: {}
                }, counted));
            }
            const asSubtypes = effect.asSubtypes;
            const src = s.source;
            const change = {
                counters: {
                    [String(effect.counter)]: n
                },
                ...asSubtypes?.length ? {
                    also: [
                        {
                            key: '',
                            run: (game, it)=>{__u[2254]=1;
                                game.effects.push({
                                    id: `e${game.nextId++}`,
                                    timestamp: ++game.clock,
                                    source: {
                                        id: src.id,
                                        zcc: src.zcc
                                    },
                                    controller: src.controller,
                                    objects: [
                                        {
                                            id: it.id,
                                            zcc: it.zcc
                                        }
                                    ],
                                    types: [],
                                    subtypes: asSubtypes,
                                    retainTypes: true,
                                    until: 'game'
                                });
                            }
                        }
                    ]
                } : {}
            };
            return {
                key: s.key,
                label: s.text,
                apply: (e)=>changed(e, change)
            };
        });
    },
    untapped_by_others (g, h) {__u[2255]=1;
        return [
            ...others(g, h.object, 'enter_untapped_others', true)
        ].map((s)=>({
                key: s.key,
                label: s.text,
                apply: (e)=>changed(e, {
                        tapped: false
                    })
            }));
    }
};
export const untappedIfItCan = (a, b)=>Number(b?.tapped ?? true) - Number(a?.tapped ?? true);

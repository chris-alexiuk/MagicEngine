import { tokenCounts } from './instead.js';
import { says, statics } from './instead-moves.js';
import { changedBy } from './quantities.js';
function scan(g) {__u[2281]=1;
    const out = [];
    for (const s of statics(g, 'replace_quantity')){__u[2282]=1;
        const e = s.node;
        if (e.event !== 'tokens') continue;
        const you = s.source.controller;
        out.push({
            key: s.key,
            label: says(g, s.source, s.text),
            on: (p)=>!e.who || e.who === 'each' || (e.who === 'you' ? p === you : p !== you),
            node: e
        });
    }
    for (const s of statics(g, 'token_one_of_each')){__u[2283]=1;
        const you = s.source.controller;
        out.push({
            key: s.key,
            label: says(g, s.source, s.text),
            on: (p)=>p === you,
            node: s.node
        });
    }
    return out;
}
let found;
export function settling(g, run) {__u[2284]=1;
    const was = found;
    found = {
        g,
        effects: scan(g)
    };
    try {__u[2285]=1;
        return run();
    } finally{__u[2286]=1;
        found = was;
    }
}
const effectsOn = (g, player)=>(found?.g === g ? found.effects : scan(g)).filter((e)=>e.on(player));
const fits = (f, lot)=>lot.n > 0 && (!f?.types || f.types.some((t)=>lot.face.types.includes(t))) && (!f?.subtypes || f.subtypes.some((t)=>lot.face.subtypes.includes(t)));
const TRINKETS = [
    'Clue',
    'Food',
    'Treasure'
];
const trinket = (lot)=>lot.n > 0 && !lot.copy && lot.face.subtypes.some((t)=>TRINKETS.includes(t));
export const TOKEN_RULES = {
    one_of_each (g, h) {__u[2287]=1;
        if (!h.lots.some(trinket)) return [];
        const out = [];
        for (const e of effectsOn(g, h.player)){__u[2288]=1;
            if (e.node.type !== 'token_one_of_each') continue;
            const faces = e.node.tokens;
            out.push({
                key: e.key,
                label: e.label,
                apply: (t)=>({
                        ...t,
                        lots: t.lots.flatMap((lot)=>trinket(lot) ? faces.map((face)=>({
                                    face,
                                    n: lot.n,
                                    ...lot.added ? {
                                        added: true
                                    } : {}
                                })) : [
                                lot
                            ])
                    })
            });
        }
        return out;
    },
    added (g, h) {__u[2289]=1;
        const out = [];
        for (const e of effectsOn(g, h.player)){__u[2290]=1;
            if (e.node.type !== 'replace_quantity' || e.node.op !== 'extra' || !e.node.extra) continue;
            const { token, thatMany } = e.node.extra;
            const f = e.node.tokenFilter;
            if (!h.lots.some((lot)=>fits(f, lot)) || !thatMany && h.already.includes(e.key)) continue;
            out.push({
                key: e.key,
                label: e.label,
                apply: (t)=>({
                        ...t,
                        lots: [
                            ...t.lots,
                            {
                                face: token,
                                n: thatMany ? t.lots.reduce((sum, lot)=>sum + (fits(f, lot) ? lot.n : 0), 0) : 1,
                                added: true
                            }
                        ]
                    })
            });
        }
        return out;
    },
    changed (g, h) {__u[2289]=1;
        const out = [];
        for (const e of effectsOn(g, h.player)){__u[2291]=1;
            if (e.node.type !== 'replace_quantity' || e.node.op === 'extra' || e.node.op === 'swap') continue;
            const node = e.node;
            if (!h.lots.some((lot)=>fits(node.tokenFilter, lot))) continue;
            out.push({
                key: e.key,
                label: e.label,
                apply: (t)=>({
                        ...t,
                        lots: t.lots.map((lot)=>fits(node.tokenFilter, lot) ? {
                                ...lot,
                                n: changedBy(node, lot.n)
                            } : lot)
                    })
            });
        }
        return out;
    },
    swapped (g, h) {__u[2289]=1;
        const out = [];
        for (const e of effectsOn(g, h.player)){__u[2292]=1;
            if (e.node.type !== 'replace_quantity' || e.node.op !== 'swap' || !e.node.extra) continue;
            const { token } = e.node.extra;
            const f = e.node.tokenFilter;
            if (!h.lots.some((lot)=>fits(f, lot))) continue;
            out.push({
                key: e.key,
                label: e.label,
                apply: (t)=>({
                        ...t,
                        lots: t.lots.map((lot)=>fits(f, lot) ? {
                                face: token,
                                n: lot.n,
                                ...lot.added ? {
                                    added: true
                                } : {}
                            } : lot)
                    })
            });
        }
        return out;
    }
};
export function noFewerTokens(a, b) {__u[2293]=1;
    if (!b) return true;
    if (!a) return !Object.keys(tokenCounts(b)).length;
    const mine = tokenCounts(a);
    return Object.entries(tokenCounts(b)).every(([kind, n])=>(mine[kind] ?? 0) >= n);
}
export function tokensQuestion(g, h) {__u[2294]=1;
    const who = g.players[h.player]?.name ?? h.player;
    const what = h.lots.map((lot)=>`${lot.n} ${lot.face.name}`).join(', ');
    return {
        text: `${who} would create tokens (${what}), and more than one effect replaces that. Which applies first?`,
        sourceName: h.lots[0]?.face.name ?? 'Tokens'
    };
}

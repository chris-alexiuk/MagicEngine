import { faceOf } from './zones.js';
const ROMAN = {
    I: 1,
    II: 2,
    III: 3,
    IV: 4,
    V: 5,
    VI: 6,
    VII: 7
};
export function finalChapter(face) {__u[3072]=1;
    if (!face.subtypes.includes('Saga')) return 0;
    let n = 0;
    for (const m of face.oracle.matchAll(/^((?:I|II|III|IV|V|VI|VII)(?:, (?:I|II|III|IV|V|VI|VII))*) —/gm)){__u[3073]=1;
        for (const r of m[1].split(', '))n = Math.max(n, ROMAN[r] ?? 0);
    }
    return n;
}
export function hasReadAhead(g, o) {__u[3074]=1;
    return faceOf(g, o).keywords.some((k)=>k.id === 'read_ahead');
}
export function addLore(g, o, events, entering = false) {__u[3075]=1;
    const final = finalChapter(faceOf(g, o));
    if (!final) return;
    if (entering && hasReadAhead(g, o) && final > 1) {__u[3076]=1;
        (g.asEnters ??= []).push({
            object: o.id,
            zcc: o.zcc,
            node: {
                type: 'as_enters',
                choice: 'read_ahead',
                amount: final
            }
        });
        return;
    }
    o.counters.lore = (o.counters.lore ?? 0) + 1;
    events.push({
        type: 'counters',
        object: o.id,
        counter: 'lore',
        delta: 1
    });
}
export function sagaDone(g, o) {__u[3077]=1;
    const final = finalChapter(faceOf(g, o));
    if (!final || (o.counters.lore ?? 0) < final) return false;
    const waiting = g.triggers.some((t)=>t.source.id === o.id && t.source.zcc === o.zcc && t.ability.trigger.type === 'chapter') || g.stack.some((e)=>e.kind === 'ability' && e.source.id === o.id && e.source.zcc === o.zcc && e.trigger !== undefined);
    return !waiting;
}

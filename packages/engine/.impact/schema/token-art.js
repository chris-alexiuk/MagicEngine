const WUBRG = 'WUBRG';
const unnamed = (name)=>name.endsWith(' Token');
const nameOf = (name)=>name.replace(/ Token$/, '').toLowerCase();
const sorted = (list)=>[
        ...list ?? []
    ].sort().join(' ');
const size = (v)=>v === undefined ? '' : v === 'X' ? '*' : v;
function baseKey(f) {__u[3491]=1;
    const colors = [
        ...f.colors
    ].sort((a, b)=>WUBRG.indexOf(a) - WUBRG.indexOf(b)).join('');
    return [
        sorted(f.supertypes),
        sorted(f.types),
        colors,
        `${size(f.power)}/${size(f.toughness)}`
    ].join('|');
}
export function tokenTextKey(f) {__u[3492]=1;
    const self = nameOf(f.name);
    const out = [];
    for (const raw of f.oracle.replace(/\([^)]*\)/g, '').split('\n')){__u[3493]=1;
        let l = raw.trim().toLowerCase().replace(/[“”]/g, '"').replace(/’/g, "'").replace(/\s+/g, ' ').replace(/\.$/, '');
        if (!l) continue;
        if (self) l = l.split(self).join('this');
        l = l.replace(/\bthis (?:token|creature|artifact|enchantment|permanent|land|vehicle|equipment|aura)\b/g, 'this').replace(/ enters the battlefield\b/g, ' enters');
        const parts = l.split(/,\s*/);
        if (!/[:."]/.test(l) && parts.every((p)=>p.split(' ').length <= 3)) out.push(...parts);
        else out.push(l);
    }
    return out.sort().join('\n');
}
export function tokenArtFinder(tokens) {__u[3494]=1;
    const index = new Map();
    for (const t of tokens){__u[3495]=1;
        for (const f of t.faces){__u[3496]=1;
            if (!f.img || !f.types.length) continue;
            const key = baseKey(f);
            const list = index.get(key) ?? [];
            list.push({
                name: nameOf(f.name),
                subtypes: new Set(f.subtypes),
                text: tokenTextKey(f),
                img: f.img
            });
            index.set(key, list);
        }
    }
    return (face)=>{__u[3497]=1;
        const text = tokenTextKey(face);
        const same = (index.get(baseKey(face)) ?? []).filter((p)=>p.text === text);
        if (!same.length) return undefined;
        const want = new Set(face.subtypes);
        const name = nameOf(face.name);
        const sameSubtypes = (p)=>p.subtypes.size === want.size && [
                ...want
            ].every((s)=>p.subtypes.has(s));
        const exact = same.find((p)=>p.name === name && sameSubtypes(p));
        if (exact) return exact.img;
        if (!unnamed(face.name)) return undefined;
        const bySubtypes = same.find(sameSubtypes);
        if (bySubtypes) return bySubtypes.img;
        const older = same.filter((p)=>p.subtypes.size > 0 && [
                ...p.subtypes
            ].every((s)=>want.has(s))).sort((a, b)=>b.subtypes.size - a.subtypes.size);
        return older[0]?.img;
    };
}
export function isTokenFace(v) {__u[3498]=1;
    if (!v || typeof v !== 'object') return false;
    const f = v;
    return typeof f.typeLine === 'string' && /(?:^|\s)Token\b/.test(f.typeLine) && Array.isArray(f.types) && Array.isArray(f.subtypes) && typeof f.oracle === 'string' && Array.isArray(f.colors);
}
export function linkTokenArt(cards, tokens) {__u[3499]=1;
    const find = tokenArtFinder(tokens);
    let linked = 0;
    const walk = (v)=>{__u[3500]=1;
        if (Array.isArray(v)) {__u[3501]=1;
            for (const x of v)walk(x);
            return;
        }
        if (!v || typeof v !== 'object') return;
        if (isTokenFace(v) && !v.img) {__u[3502]=1;
            const img = find(v);
            if (img) {__u[3503]=1;
                v.img = img;
                linked++;
            }
        }
        for (const x of Object.values(v))walk(x);
    };
    for (const c of cards)for (const f of c.faces)walk(f.abilities);
    return linked;
}

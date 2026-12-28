export function freeze(x) {__u[702]=1;
    if (x === null || typeof x !== 'object' || Object.isFrozen(x)) return x;
    Object.freeze(x);
    for (const v of Object.values(x))freeze(v);
    return x;
}
export function freezeCards(cards) {__u[703]=1;
    for (const def of Object.values(cards))freeze(def);
}
export function plainCopy(x) {__u[704]=1;
    if (x === null || typeof x !== 'object') return x;
    if (Array.isArray(x)) return x.map(plainCopy);
    const out = {};
    for(const k in x){__u[705]=1;
        const v = x[k];
        out[k] = typeof v === 'object' && v !== null ? plainCopy(v) : v;
    }
    return out;
}
export function cloneState(x) {__u[706]=1;
    return x !== null && typeof x === 'object' ? cloneAny(x) : x;
}
function cloneAny(x) {__u[707]=1;
    if (Object.isFrozen(x)) return x;
    if (Array.isArray(x)) {__u[708]=1;
        const n = x.length;
        const out = x.slice();
        for(let i = 0; i < n; i++){__u[709]=1;
            const v = out[i];
            if (typeof v === 'object' && v !== null) out[i] = cloneAny(v);
        }
        return out;
    }
    const out = {
        ...x
    };
    for(const k in out){__u[710]=1;
        const v = out[k];
        if (typeof v === 'object' && v !== null) out[k] = cloneAny(v);
    }
    return out;
}

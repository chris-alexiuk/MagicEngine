import { SUBTYPES } from "../schema/index.js";
export const CREATURE_TYPES = [
    ...SUBTYPES.creature
];
const known = new Set(CREATURE_TYPES);
const otherKinds = new Set(Object.keys(SUBTYPES).filter((k)=>k !== 'creature').flatMap((k)=>SUBTYPES[k]));
const seen = new WeakSet();
export const isCreatureType = (s)=>known.has(s);
export function learnCreatureTypes(cards) {__u[1893]=1;
    const visit = (v)=>{__u[1894]=1;
        if (Array.isArray(v)) {__u[1895]=1;
            for (const x of v)visit(x);
            return;
        }
        if (!v || typeof v !== 'object') return;
        const o = v;
        if (Array.isArray(o.creatureTypes)) {__u[1896]=1;
            for (const s of o.creatureTypes){__u[1897]=1;
                if (typeof s !== 'string' || s === 'chosen' || known.has(s) || otherKinds.has(s)) continue;
                known.add(s);
                CREATURE_TYPES.push(s);
            }
        }
        if (typeof o.typeLine === 'string' && Array.isArray(o.types) && Array.isArray(o.subtypes) && (o.types.includes('Creature') || o.types.includes('Kindred'))) {__u[1898]=1;
            for (const s of o.subtypes){__u[1899]=1;
                if (known.has(s) || otherKinds.has(s)) continue;
                known.add(s);
                CREATURE_TYPES.push(s);
            }
        }
        for (const x of Object.values(v))if (x && typeof x === 'object') visit(x);
    };
    for (const card of cards){__u[1900]=1;
        if (seen.has(card)) continue;
        seen.add(card);
        visit(card.faces);
    }
}

import { plainCopy } from './clone.js';
import { addCard } from './zones.js';
import { SUBTYPES } from "../schema/index.js";
import { isCreatureType } from './creature-types.js';
import { faceDownKey } from './face-down.js';
export function copiable(o) {__u[1051]=1;
    if (o.faceDown && (o.zone === 'battlefield' || o.zone === 'stack')) return {
        card: faceDownKey(o),
        face: 0
    };
    return o.copyOf ? {
        ...o.copyOf
    } : {
        card: o.card,
        face: o.face
    };
}
function typeLine(face) {__u[1052]=1;
    const left = [
        ...face.supertypes,
        ...face.types
    ].join(' ');
    return face.subtypes.length ? `${left} — ${face.subtypes.join(' ')}` : left;
}
function applyExcept(face, x) {__u[1053]=1;
    const f = plainCopy(face);
    if (x.name) f.name = x.name;
    if (x.nonlegendary) f.supertypes = f.supertypes.filter((s)=>s !== 'Legendary');
    for (const s of x.supertypes ?? [])if (!f.supertypes.includes(s)) f.supertypes.push(s);
    if (x.setTypes) {__u[1054]=1;
        f.types = [
            ...x.setTypes
        ];
        const allowed = new Set(x.setTypes.flatMap((t)=>SUBTYPES[t.toLowerCase()] ?? []));
        if (x.setTypes.some((t)=>t === 'Instant' || t === 'Sorcery')) for (const s of SUBTYPES.spell)allowed.add(s);
        f.subtypes = f.subtypes.filter((s)=>allowed.has(s) || x.setTypes.includes('Creature') && isCreatureType(s));
    }
    for (const t of x.addTypes ?? [])if (!f.types.includes(t)) f.types.push(t);
    if (x.setCreatureTypes) f.subtypes = [
        ...f.subtypes.filter((s)=>!isCreatureType(s)),
        ...x.setCreatureTypes
    ];
    for (const s of x.addSubtypes ?? [])if (!f.subtypes.includes(s)) f.subtypes.push(s);
    if (x.colors) f.colors = [
        ...x.colors
    ];
    if (x.addColors) f.colors = [
        'W',
        'U',
        'B',
        'R',
        'G'
    ].filter((c)=>f.colors.includes(c) || x.addColors.includes(c));
    if (x.power !== undefined) f.power = String(x.power);
    if (x.toughness !== undefined) f.toughness = String(x.toughness);
    if (x.loyalty !== undefined) f.loyalty = String(x.loyalty);
    for (const k of plainCopy(x.keywords ?? [])){__u[1055]=1;
        if (k.id === 'ability' && k.abilities) f.abilities.push(...k.abilities.map((a)=>({
                ...a,
                text: a.text ?? k.text
            })));
        else f.keywords.push(k);
    }
    for (const k of plainCopy(x.keywordsIfLacking ?? []))if (!f.keywords.some((q)=>q.id === k.id)) f.keywords.push(k);
    if (x.abilities) {__u[1056]=1;
        for (const a of x.abilities)if (!f.abilities.some((b)=>b.text === a.text)) f.abilities.push(plainCopy(a));
    }
    if (x.byHand?.length) {__u[1057]=1;
        f.oracle = [
            f.oracle,
            ...x.byHand
        ].filter(Boolean).join('\n');
        f.unparsed = [
            ...f.unparsed,
            ...x.byHand
        ];
    }
    if (x.noManaCost) f.manaCost = '';
    f.typeLine = typeLine(f);
    return f;
}
function hash(s) {__u[1058]=1;
    let h = 0;
    for(let i = 0; i < s.length; i++)h = Math.imul(h, 31) + s.charCodeAt(i) | 0;
    return (h >>> 0).toString(36);
}
export function settleExcept(except, has) {__u[1059]=1;
    if (!except?.keywordsIfLacking) return except;
    const { keywordsIfLacking, ...rest } = except;
    const added = keywordsIfLacking.filter((k)=>!has(k.id));
    return added.length ? {
        ...rest,
        keywords: [
            ...rest.keywords ?? [],
            ...added
        ]
    } : rest;
}
export function withExceptions(g, base, except) {__u[1060]=1;
    if (!except || !Object.keys(except).length) return base;
    const def = g.cards[base.card];
    if (!def) return base;
    const face = applyExcept(def.faces[base.face] ?? def.faces[0], except);
    const key = `copy:${base.card}:${base.face}:${hash(JSON.stringify(except))}`;
    if (!g.cards[key]) {__u[1061]=1;
        const copy = {
            ...def,
            id: key,
            name: face.name,
            layout: 'normal',
            cmc: except.noManaCost ? 0 : def.cmc,
            faces: [
                face
            ],
            legal: {}
        };
        addCard(g, key, copy);
    }
    return {
        card: key,
        face: 0
    };
}

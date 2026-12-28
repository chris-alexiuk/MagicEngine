import { cloneState } from './clone.js';
import { HAPPENED_FILTER } from "../schema/index.js";
import { chars, creatureTypesOf, matchesFilter } from './characteristics.js';
import { manaValueOf } from './zones.js';
export function recordHistory(g, events) {__u[2140]=1;
    const list = g.history ??= [];
    for (const h of entries(g, events)){__u[2141]=1;
        const e = h.e;
        if (e.type === 'cast') {__u[2142]=1;
            let nth = 1;
            let spent = 0;
            for (const x of list){__u[2143]=1;
                if (x.e.type !== 'cast' || x.e.player !== e.player) continue;
                nth++;
                spent += x.e.manaSpent ?? 0;
            }
            e.nth = nth;
            e.manaBefore = spent;
        }
        if (e.type === 'life' && e.delta !== 0) {__u[2144]=1;
            const before = list.some((x)=>x.e.type === 'life' && x.e.player === e.player && Math.sign(x.e.delta) === Math.sign(e.delta));
            if (!before && e.delta > 0) e.firstGain = true;
            if (!before && e.delta < 0) e.firstLoss = true;
        }
        list.push(h);
    }
}
function entries(g, events) {__u[2145]=1;
    const list = [];
    for (const e of events){__u[2146]=1;
        switch(e.type){
            case 'moved':__u[2147]=1;
                if (seen(g, e)) list.push({
                    e,
                    was: wasOf(g, e)
                });
                else {__u[2148]=1;
                    e.hidden = true;
                    const object = HIDDEN_ZONES.includes(g.objects[e.object]?.zone) ? '' : e.object;
                    if (e.to === 'exile') list.push({
                        e: {
                            type: 'moved',
                            object,
                            from: e.from,
                            to: e.to,
                            controller: e.controller,
                            card: '',
                            face: 0,
                            ...e.token ? {
                                token: true
                            } : {},
                            ...e.counters ? {
                                counters: e.counters
                            } : {},
                            ...e.by ? {
                                by: e.by
                            } : {},
                            ...e.meldPart ? {
                                meldPart: true
                            } : {}
                        },
                        was: {
                            ...wasOf(g, e),
                            id: object,
                            types: [],
                            subtypes: [],
                            supertypes: [],
                            printed: []
                        }
                    });
                }
                break;
            case 'created':__u[2149]=1;
            case 'sacrificed':__u[2150]=1;
                list.push({
                    e,
                    was: wasOf(g, e)
                });
                break;
            case 'cast':__u[2151]=1;
                list.push({
                    e,
                    ...asCast(g, e)
                });
                break;
            case 'damage':__u[2152]=1;
                {__u[2153]=1;
                    const s = g.objects[e.source];
                    list.push(s ? {
                        e,
                        was: {
                            ...asItIs(g, s, chars(g, s)),
                            ...s.commander ? {
                                commander: true
                            } : {}
                        }
                    } : {
                        e
                    });
                    break;
                }
            case 'attacks_declared':__u[2154]=1;
                for (const a of e.attacks){__u[2155]=1;
                    const o = g.objects[a.attacker];
                    list.push({
                        e,
                        attack: {
                            attacker: a.attacker,
                            target: a.target,
                            by: g.active
                        },
                        ...o ? {
                            was: asItIs(g, o, chars(g, o))
                        } : {}
                    });
                }
                break;
            case 'discarded':__u[2156]=1;
                {__u[2157]=1;
                    const o = g.objects[e.object];
                    list.push(o ? {
                        e,
                        was: {
                            id: o.id,
                            zcc: o.zcc,
                            controller: e.player,
                            owner: o.owner,
                            token: Boolean(o.token),
                            types: [],
                            subtypes: [],
                            supertypes: [],
                            printed: []
                        }
                    } : {
                        e
                    });
                    break;
                }
            case 'life':__u[2158]=1;
            case 'crime':__u[2159]=1;
            case 'searched':__u[2160]=1;
            case 'ability_activated':__u[2161]=1;
                list.push({
                    e
                });
                break;
        default:__u[2162]=1;}
    }
    return list;
}
function asItIs(g, o, c, controller = o.controller) {__u[2163]=1;
    const at = o.copyOf ?? {
        card: o.card,
        face: o.face ?? 0
    };
    const face = g.cards[at.card]?.faces[at.face];
    const subtypes = c.keywords.some((k)=>k.id === 'changeling') ? [
        ...new Set([
            ...c.subtypes,
            ...creatureTypesOf(c)
        ])
    ] : [
        ...c.subtypes
    ];
    return {
        id: o.id,
        zcc: o.zcc,
        controller,
        owner: o.owner,
        token: Boolean(o.token),
        types: [
            ...c.types
        ],
        subtypes,
        supertypes: [
            ...c.supertypes
        ],
        printed: [
            ...o.faceDown ? c.types : face?.types ?? c.types
        ]
    };
}
function asCast(g, e) {__u[2164]=1;
    const o = g.objects[e.object];
    if (!o) return {
        was: {
            id: e.object,
            controller: e.player,
            token: false,
            types: [],
            subtypes: [],
            supertypes: [],
            printed: []
        }
    };
    const c = chars(g, o);
    const entry = o.faceDown ? undefined : g.stack.find((s)=>s.kind === 'spell' && s.object === o.id);
    return {
        was: asItIs(g, o, c, e.player),
        spell: {
            name: c.name,
            colors: [
                ...c.colors
            ],
            power: c.power,
            toughness: c.toughness,
            hasPT: c.hasPT,
            keywords: c.keywords.map((k)=>({
                    id: k.id,
                    ...k.text !== undefined ? {
                        text: k.text
                    } : {}
                })),
            mv: manaValueOf(g, o),
            ...o.cast?.from ? {
                from: o.cast.from
            } : {},
            ...o.cast?.paid?.includes('warp') ? {
                warped: true
            } : {},
            ...o.faceDown ? {} : {
                object: cloneState(o)
            },
            ...entry ? {
                entry: cloneState(entry)
            } : {}
        }
    };
}
const SEEN_ZONES = [
    'battlefield',
    'graveyard',
    'command'
];
const HIDDEN_ZONES = [
    'hand',
    'library'
];
export function seen(g, e) {__u[2165]=1;
    if (e.hidden) return false;
    if (SEEN_ZONES.includes(e.from)) return true;
    const o = g.objects[e.object];
    if (o && (o.faceDown || o.zone === 'exile' && (o.hiddenFor !== undefined || o.foretold !== undefined))) return false;
    if (HIDDEN_ZONES.includes(e.to)) return e.from === 'stack';
    return true;
}
function wasOf(g, e) {__u[2166]=1;
    const o = g.objects[e.object];
    const lk = g.lastKnown?.[e.object];
    if (e.type === 'moved') {__u[2167]=1;
        const face = g.cards[e.card]?.faces[e.face];
        const printed = face?.types ?? [];
        const there = e.from === 'battlefield' ? lk : undefined;
        return {
            id: e.object,
            controller: e.controller,
            ...o ? {
                owner: o.owner
            } : {},
            token: Boolean(e.token),
            types: [
                ...there?.types ?? printed
            ],
            subtypes: [
                ...e.from === 'battlefield' ? lk?.subtypes ?? [] : face?.subtypes ?? []
            ],
            supertypes: [
                ...there?.supertypes ?? face?.supertypes ?? []
            ],
            printed: [
                ...printed
            ]
        };
    }
    const face = o ? g.cards[o.card]?.faces[o.face ?? 0] : undefined;
    const printed = face?.types ?? [];
    const last = e.type === 'sacrificed' ? lk : undefined;
    return {
        id: e.object,
        controller: e.type === 'sacrificed' ? e.player : e.controller,
        ...o ? {
            owner: o.owner
        } : {},
        token: Boolean(o?.token),
        types: [
            ...last?.types ?? printed
        ],
        subtypes: [
            ...last?.subtypes ?? face?.subtypes ?? []
        ],
        supertypes: [
            ...last?.supertypes ?? face?.supertypes ?? []
        ],
        printed: [
            ...printed
        ]
    };
}
export function turnHistory(g) {__u[2168]=1;
    g.lastHistory = g.history ?? [];
    g.history = [];
}
const PERMANENT_TYPES = [
    'Artifact',
    'Battle',
    'Creature',
    'Enchantment',
    'Land',
    'Planeswalker'
];
const all = (g, lastTurn, fresh = [])=>lastTurn ? g.lastHistory ?? [] : fresh.length ? [
        ...g.history ?? [],
        ...entries(g, fresh)
    ] : g.history ?? [];
const BY_TYPE = new WeakMap();
function sorted(list) {__u[2169]=1;
    let ix = BY_TYPE.get(list);
    if (!ix || ix.n !== list.length) {__u[2170]=1;
        ix = {
            n: list.length,
            by: new Map()
        };
        for (const h of list){__u[2171]=1;
            const of = ix.by.get(h.e.type);
            if (of) of.push(h);
            else ix.by.set(h.e.type, [
                h
            ]);
        }
        BY_TYPE.set(list, ix);
    }
    return ix.by;
}
function ofType(g, type, lastTurn, fresh = []) {__u[2172]=1;
    const kept = sorted((lastTurn ? g.lastHistory : g.history) ?? []).get(type) ?? [];
    const more = lastTurn ? [] : entries(g, fresh.filter((e)=>e.type === type));
    return more.length ? [
        ...kept,
        ...more
    ] : kept;
}
const moves = (g, lastTurn, fresh)=>ofType(g, 'moved', lastTurn, fresh).filter((h)=>Boolean(h.was));
const READ = new WeakMap();
function read(list, as, each) {__u[2173]=1;
    let m = READ.get(list);
    if (!m) READ.set(list, m = new Map());
    let v = m.get(as);
    if (!v) m.set(as, v = list.flatMap(each));
    return v;
}
const permanent = (h)=>h.e.from === 'battlefield' && !h.e.meldPart;
export function happened(g, kind, lastTurn = false, fresh) {__u[2174]=1;
    switch(kind){
        case 'died':__u[2175]=1;
            return moves(g, lastTurn, fresh).filter((h)=>permanent(h) && h.e.to === 'graveyard');
        case 'left':__u[2176]=1;
            return moves(g, lastTurn, fresh).filter(permanent);
        case 'returned_to_hand':__u[2177]=1;
            return moves(g, lastTurn, fresh).filter((h)=>permanent(h) && h.e.to === 'hand');
        case 'put_into_graveyard':__u[2178]=1;
            return moves(g, lastTurn, fresh).filter((h)=>h.e.to === 'graveyard');
        case 'exiled':__u[2179]=1;
            return moves(g, lastTurn, fresh).filter((h)=>h.e.to === 'exile');
        case 'left_graveyard':__u[2180]=1;
            return moves(g, lastTurn, fresh).filter((h)=>h.e.from === 'graveyard');
        case 'sacrificed':__u[2181]=1;
            return ofType(g, 'sacrificed', lastTurn, fresh).filter((h)=>Boolean(h.was));
        case 'created':__u[2182]=1;
            return ofType(g, 'created', lastTurn, fresh).filter((h)=>Boolean(h.was));
    default:__u[2183]=1;}
}
export function wasMatches(was, filter, you, card = false) {__u[2184]=1;
    if (card && was.token) return false;
    if (!filter) return true;
    const f = filter;
    if (Object.keys(f).some((k)=>!HAPPENED_FILTER.includes(k))) return false;
    const types = card ? was.printed : was.types;
    const any = (v, of)=>v.some((t)=>of.includes(t));
    if (f.types && !any(f.types, types)) return false;
    if (f.notTypes && any(f.notTypes, types)) return false;
    if (f.subtypes && !any(f.subtypes, was.subtypes)) return false;
    if (f.notSubtypes && any(f.notSubtypes, was.subtypes)) return false;
    if (f.supertypes && !f.supertypes.every((t)=>was.supertypes.includes(t))) return false;
    if (f.token !== undefined && Boolean(f.token) !== was.token) return false;
    for (const [whose, who] of [
        [
            f.controller,
            was.controller
        ],
        [
            f.owner,
            was.owner
        ]
    ]){__u[2185]=1;
        if (whose === undefined) continue;
        if (whose === 'you' ? who !== you : whose === 'opponent' || whose === 'not_you' ? who === undefined || who === you : true) return false;
    }
    return true;
}
export function countHappened(g, asked, you, fresh) {__u[2186]=1;
    return happened(g, asked.what, Boolean(asked.lastTurn), fresh).filter((h)=>wasMatches(h.was, asked.filter, you, Boolean(asked.card))).length;
}
export const putIntoGraveyard = (g, lastTurn = false)=>happened(g, 'put_into_graveyard', lastTurn).flatMap((h)=>h.was.owner ? [
            {
                event: h.e,
                owner: h.was.owner,
                types: h.was.printed,
                token: h.was.token
            }
        ] : []);
export const descended = (g, player, lastTurn = false)=>countHappened(g, {
        what: 'put_into_graveyard',
        card: true,
        filter: {
            owner: 'you',
            types: PERMANENT_TYPES
        },
        lastTurn
    }, player);
export const tokensCreated = (g, player, lastTurn = false)=>countHappened(g, {
        what: 'created',
        filter: {
            controller: 'you'
        },
        lastTurn
    }, player);
const players = (g, lastTurn, who)=>[
        ...new Set(all(g, lastTurn).flatMap((h)=>who(h.e) ?? []))
    ];
export const crimes = (g, lastTurn = false)=>players(g, lastTurn, (e)=>e.type === 'crime' ? e.player : undefined);
export const searchedOwn = (g, lastTurn = false)=>players(g, lastTurn, (e)=>e.type === 'searched' && e.owner === e.player ? e.player : undefined);
export const loyaltyActivated = (g, lastTurn = false)=>players(g, lastTurn, (e)=>e.type === 'ability_activated' && e.loyalty ? e.player : undefined);
export const casts = (g, lastTurn = false, fresh)=>read(ofType(g, 'cast', lastTurn, fresh), 'casts', (h)=>{__u[2187]=1;
        const w = h.was;
        const s = h.spell;
        return [
            {
                event: h.e,
                player: h.e.player,
                id: h.e.object,
                ...w.zcc !== undefined ? {
                    zcc: w.zcc
                } : {},
                ...s?.from ? {
                    from: s.from
                } : {},
                mv: s?.mv ?? 0,
                warped: Boolean(s?.warped),
                spent: h.e.manaSpent ?? 0,
                was: w,
                ...s ? {
                    spell: s
                } : {}
            }
        ];
    });
const AS_CAST = new WeakMap();
function asCastChars(w, s) {__u[2188]=1;
    let c = AS_CAST.get(s);
    if (!c) {__u[2189]=1;
        c = {
            name: s.name,
            types: w.types,
            subtypes: w.subtypes,
            supertypes: w.supertypes,
            colors: s.colors,
            keywords: s.keywords,
            power: s.power,
            toughness: s.toughness,
            rules: new Set(),
            combat: [],
            hasPT: s.hasPT
        };
        AS_CAST.set(s, c);
    }
    return c;
}
const COMPARE = {
    le: (v, n)=>v <= n,
    ge: (v, n)=>v >= n,
    eq: (v, n)=>v === n,
    lt: (v, n)=>v < n,
    gt: (v, n)=>v > n
};
export function castMatches(g, c, filter, ctx) {__u[2190]=1;
    if (!filter || !Object.keys(filter).length) return true;
    const s = c.spell;
    const o = s?.object ?? g.objects[c.id];
    if (!s || !o || !g.cards[(o.copyOf ?? o).card]) return false;
    const { manaValue: mv, ...rest } = filter;
    const fixed = mv && typeof mv.n === 'number' ? mv : undefined;
    if (fixed && !COMPARE[fixed.op]?.(s.mv, fixed.n)) return false;
    return matchesFilter(g, o, fixed ? rest : filter, {
        ...ctx,
        anyZone: true,
        lastController: c.player
    }, asCastChars(c.was, s));
}
export function ownCast(list, o, asZcc = o.zcc) {__u[2191]=1;
    const zccs = asZcc !== o.zcc ? [
        asZcc,
        asZcc - 1
    ] : o.zone === 'stack' ? [
        asZcc
    ] : o.zone === 'battlefield' && o.cast ? [
        asZcc - 1
    ] : [];
    if (!zccs.length) return -1;
    for(let i = list.length - 1; i >= 0; i--){__u[2192]=1;
        const c = list[i];
        if (c.id === o.id && (c.zcc === undefined || zccs.includes(c.zcc))) return i;
    }
    return -1;
}
export function castOf(list, ref) {__u[2193]=1;
    let last = -1;
    for(let i = list.length - 1; i >= 0; i--){__u[2194]=1;
        const c = list[i];
        if (c.id !== ref.id) continue;
        if (ref.zcc === undefined || c.zcc === undefined || c.zcc === ref.zcc) return i;
        if (last < 0) last = i;
    }
    return last;
}
export const otherCasts = (list, o, asZcc)=>{__u[2195]=1;
    const own = o ? ownCast(list, o, asZcc ?? o.zcc) : -1;
    return own < 0 ? list : list.filter((_, i)=>i !== own);
};
export const lifeChange = (g, player, sign, lastTurn = false, fresh)=>ofType(g, 'life', lastTurn, fresh).reduce((n, h)=>n + (h.e.player === player && Math.sign(h.e.delta) === sign ? Math.abs(h.e.delta) : 0), 0);
export const lifeChanged = (g, sign, lastTurn = false, fresh)=>[
        ...new Set(ofType(g, 'life', lastTurn, fresh).flatMap((h)=>Math.sign(h.e.delta) === sign ? [
                h.e.player
            ] : []))
    ];
export const damageDealt = (g, lastTurn = false, fresh)=>read(ofType(g, 'damage', lastTurn, fresh), 'damage', (h)=>{__u[2196]=1;
        const zcc = h.e.sourceZcc ?? h.was?.zcc;
        return [
            {
                source: h.e.source,
                ...zcc !== undefined ? {
                    zcc
                } : {},
                to: h.e.to,
                amount: h.e.amount,
                combat: h.e.combat,
                ...h.was ? {
                    was: h.was
                } : {}
            }
        ];
    });
export const dealtBy = (g, o, lastTurn = false, fresh)=>damageDealt(g, lastTurn, fresh).filter((d)=>d.was && d.source === o.id && d.zcc === o.zcc);
export const damageTaken = (g, player, lastTurn = false, fresh, noncombat = false)=>damageDealt(g, lastTurn, fresh).reduce((n, d)=>n + (d.to.kind === 'player' && d.to.player === player && !(noncombat && d.combat) ? d.amount : 0), 0);
export const combatHits = (g, lastTurn = false, fresh)=>damageDealt(g, lastTurn, fresh).flatMap((d)=>d.combat && d.to.kind === 'player' && d.was ? [
            {
                player: d.to.player,
                source: d.source,
                ...d.zcc !== undefined ? {
                    zcc: d.zcc
                } : {},
                was: d.was
            }
        ] : []);
export const attacksMade = (g, lastTurn = false, fresh)=>read(ofType(g, 'attacks_declared', lastTurn, fresh), 'attacks', (h)=>h.attack ? [
            {
                ...h.attack,
                ...h.was ? {
                    was: h.was
                } : {}
            }
        ] : []);
export const attacksBy = (g, o, fresh)=>attacksMade(g, false, fresh).filter((a)=>a.attacker === o.id && a.was?.zcc === o.zcc);
export const attackers = (list)=>{__u[2197]=1;
    const seen = new Set();
    return list.filter((a)=>{__u[2198]=1;
        const key = `${a.attacker}:${a.was?.zcc ?? ''}`;
        return !seen.has(key) && Boolean(seen.add(key));
    });
};
export const discards = (g, lastTurn = false, fresh)=>read(ofType(g, 'discarded', lastTurn, fresh), 'discards', (h)=>h.was?.zcc !== undefined ? [
            {
                id: h.was.id,
                zcc: h.was.zcc,
                player: h.e.player
            }
        ] : []);

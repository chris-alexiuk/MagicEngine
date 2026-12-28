import { cardTypePlural, readQuality, splitQualities, SUBTYPES } from "../schema/index.js";
import { CREATURE_TYPES, isCreatureType } from './creature-types.js';
import { stickeredName } from './stickers.js';
import { isRingBearer } from './ring.js';
import { evalCondition } from './conditions.js';
import { allPrinted, ALSO_PLAYER, inGame } from './kinds.js';
import { amountOf } from './resolve.js';
import { attacksBy, casts, damageDealt, dealtBy, putIntoGraveyard } from './history.js';
import { abilitySources, battlefieldZcc, faceOf, manaValueOf, nameOf, pairedPartner } from './zones.js';
export function manaMultiplier(g, player, tapped) {__u[444]=1;
    const m = manaMultipliers(g, player);
    return m.basicLand === 1 ? m.any : m.any * (isBasicLand(g, tapped) ? m.basicLand : 1);
}
export function manaMultipliers(g, player) {__u[445]=1;
    const out = {
        any: 1,
        basicLand: 1
    };
    for (const [s, a] of staticsOf(g, 'mana_multiplier')){__u[446]=1;
        if (s.zone !== 'battlefield' || s.controller !== player) continue;
        out[a.effect.basicLand ? 'basicLand' : 'any'] *= Math.max(1, Number(a.effect.factor ?? 1));
    }
    return out;
}
export function isBasicLand(g, o) {__u[447]=1;
    const c = chars(g, o);
    return c.supertypes.includes('Basic') && c.types.includes('Land');
}
export function isModified(g, o) {__u[448]=1;
    if (Object.values(o.counters).some((n)=>n > 0)) return true;
    if (o.zone !== 'battlefield') return false;
    return g.zones.battlefield.some((id)=>{__u[449]=1;
        const a = g.objects[id];
        if (a.attachedTo?.id !== o.id || a.attachedTo.zcc !== o.zcc) return false;
        const sub = faceOf(g, a).subtypes;
        return sub.includes('Equipment') || sub.includes('Aura') && a.controller === o.controller;
    });
}
const KEYWORD_COUNTERS = new Set([
    'flying',
    'first_strike',
    'double_strike',
    'deathtouch',
    'haste',
    'hexproof',
    'indestructible',
    'lifelink',
    'menace',
    'reach',
    'shadow',
    'trample',
    'vigilance'
]);
export const isKeywordCounter = (k)=>KEYWORD_COUNTERS.has(k);
const SUBTYPE_OF_TYPE = {
    Creature: 'creature',
    Land: 'land',
    Artifact: 'artifact',
    Enchantment: 'enchantment',
    Planeswalker: 'planeswalker',
    Instant: 'spell',
    Sorcery: 'spell',
    Kindred: 'creature'
};
function subtypeKind(s) {__u[450]=1;
    return Object.keys(SUBTYPES).find((k)=>SUBTYPES[k].includes(s)) ?? (isCreatureType(s) ? 'creature' : undefined);
}
const LAND_TYPES = SUBTYPES.land;
let elsewhereMemo = null;
const NOWHERE = {
    creatureTypes: new Set(),
    artifacts: new Set()
};
function elsewhere(g) {__u[451]=1;
    if (!inGame(g, 'continuous:elsewhere')) return NOWHERE;
    const key = `${g.clock}|${g.nextId}|${g.zones.battlefield.length}`;
    if (elsewhereMemo?.g === g && elsewhereMemo.key === key) return elsewhereMemo;
    const out = {
        g,
        key,
        creatureTypes: new Set(),
        artifacts: new Set()
    };
    for (const id of g.zones.battlefield){__u[452]=1;
        const src = g.objects[id];
        for (const a of printedStatics(faceOf(g, src), 'continuous')){__u[453]=1;
            const add = a.effect.addTypes;
            if (!add?.elsewhere) continue;
            if (add.allCreatureTypes) out.creatureTypes.add(src.controller);
            if (add.types.includes('Artifact')) out.artifacts.add(src.controller);
        }
    }
    return elsewhereMemo = out;
}
function artifactElsewhere(g, o, types) {__u[454]=1;
    return !types.includes('Land') && types.some((t)=>t === 'Creature' || t === 'Enchantment' || t === 'Planeswalker' || t === 'Battle') && elsewhere(g).artifacts.has(o.zone === 'stack' ? o.controller : o.owner);
}
function moreTypesElsewhere(g, o, c) {__u[455]=1;
    if (!c.types.includes('Artifact') && artifactElsewhere(g, o, c.types)) c.types = [
        ...c.types,
        'Artifact'
    ];
    if (c.types.includes('Creature') && elsewhere(g).creatureTypes.has(o.zone === 'stack' ? o.controller : o.owner)) c.subtypes = [
        ...new Set([
            ...c.subtypes,
            ...CREATURE_TYPES
        ])
    ];
}
function printed(face) {__u[456]=1;
    return {
        name: face.name,
        types: face.types,
        subtypes: indexOf(face).changeling ? [
            ...new Set([
                ...face.subtypes,
                ...CREATURE_TYPES
            ])
        ] : face.subtypes,
        supertypes: face.supertypes,
        colors: face.colors,
        keywords: [
            ...face.keywords
        ],
        power: Number(face.power ?? 0) || 0,
        toughness: Number(face.toughness ?? 0) || 0,
        rules: new Set(),
        combat: [],
        hasPT: face.power !== undefined
    };
}
export function grantedKeywordOff(g, o, id) {__u[457]=1;
    for (const e of g.effects){__u[458]=1;
        const k = e.keywords?.find((x)=>x.id === id);
        if (k && e.objects.some((r)=>r.id === o.id && r.zcc === o.zcc)) return k;
    }
    if (!inGame(g, 'continuous:keywords')) return undefined;
    for (const [src, a] of staticsOf(g, 'continuous')){__u[459]=1;
        const e = a.effect;
        if (src.zone !== 'battlefield' || e.condition) continue;
        const k = e.keywords?.find((x)=>x.id === id);
        if (!k || e.affected.ref !== 'all') continue;
        if (matchesFilter(g, o, e.affected.filter, {
            controller: src.controller,
            source: src
        })) return k;
    }
    return undefined;
}
export function creatureTypesOf(c) {__u[460]=1;
    return c.keywords.some((k)=>k.id === 'changeling') ? CREATURE_TYPES : c.subtypes.filter(isCreatureType);
}
function sharesTypeWithCommander(g, c, player) {__u[461]=1;
    const kinds = (x)=>x.keywords.some((k)=>k.id === 'changeling') ? CREATURE_TYPES : x.subtypes.filter(isCreatureType);
    const mine = kinds(c);
    if (!mine.length) return false;
    for (const o of Object.values(g.objects)){__u[462]=1;
        if (!o.commander || o.owner !== player || o.spellCopy) continue;
        const theirs = kinds(chars(g, o));
        if (theirs.some((t)=>mine.includes(t))) return true;
    }
    return false;
}
export function keywordAbilities(keywords) {__u[463]=1;
    return keywords.flatMap((k)=>k.abilities ?? []);
}
const FACE_INDEX = new WeakMap();
const NO_STATICS = [];
function indexOf(face) {__u[464]=1;
    const kept = FACE_INDEX.get(face);
    if (kept) return kept;
    const all = allPrinted(face);
    const statics = new Map();
    const triggers = new Map();
    for (const a of all){__u[465]=1;
        if (a.kind === 'triggered') triggers.set(a.trigger.type, [
            ...triggers.get(a.trigger.type) ?? [],
            a
        ]);
        if (a.kind !== 'static') continue;
        const list = statics.get(a.effect.type);
        if (list) list.push(a);
        else statics.set(a.effect.type, [
            a
        ]);
        if (a.effect.type === 'continuous' && a.effect.alsoPlayer) statics.set(ALSO_PLAYER, [
            ...statics.get(ALSO_PLAYER) ?? [],
            a
        ]);
    }
    const defines = (statics.get('continuous') ?? []).some((a)=>{__u[466]=1;
        const e = a.effect;
        return e.affected.ref === 'self' && (e.colors || e.setLayer === '7a');
    });
    const index = {
        all,
        statics,
        triggers,
        gated: all.some((a)=>a.gate),
        changeling: face.keywords.some((k)=>k.id === 'changeling'),
        away: null,
        plain: null,
        usable: new Map(),
        mana: new Map()
    };
    if (Object.isFrozen(face)) {__u[467]=1;
        FACE_INDEX.set(face, index);
        const kept = (c)=>(Object.freeze(c.keywords), Object.freeze(c));
        if (!defines) index.away = kept(printed(face));
        const c = printed(face);
        if (!c.keywords.some((k)=>k.id === 'ability')) index.plain = kept({
            ...c,
            basePower: c.power,
            baseToughness: c.toughness
        });
    }
    return index;
}
export function printedAbilities(face) {__u[468]=1;
    return indexOf(face).all;
}
export function hasPrintedTrigger(face) {__u[469]=1;
    return indexOf(face).triggers.size > 0;
}
export function printedStatics(face, type) {__u[470]=1;
    return indexOf(face).statics.get(type) ?? NO_STATICS;
}
export function staticsOf(g, type) {__u[471]=1;
    if (!inGame(g, type)) return NOBODYS;
    if (!stable || stable.g !== g) return onBoard(g, (face)=>face.statics.get(type));
    const { statics, gated } = stable.board ??= boardOf(g);
    return gated.has(type) ? onBoard(g, (face)=>face.statics.get(type)) : statics.get(type) ?? NOBODYS;
}
export function triggersOf(g, on) {__u[472]=1;
    if (!inGame(g, `when:${on}`)) return NOBODYS;
    if (!stable || stable.g !== g) return onBoard(g, (face)=>face.triggers.get(on));
    const { triggers, gated } = stable.board ??= boardOf(g);
    return gated.has(`when:${on}`) ? onBoard(g, (face)=>face.triggers.get(on)) : triggers.get(on) ?? NOBODYS;
}
const NOBODYS = [];
function onBoard(g, of) {__u[473]=1;
    const out = [];
    for (const id of abilitySources(g)){__u[474]=1;
        const source = g.objects[id];
        if (!source) continue;
        const list = of(indexOf(faceOf(g, source)));
        if (!list?.length || source.zone === 'battlefield' && lostAbilities(g).has(id)) continue;
        for (const a of list)if (gateOpen(g, source, a)) out.push([
            source,
            a
        ]);
    }
    return out;
}
function boardOf(g) {__u[475]=1;
    const out = {
        statics: new Map(),
        triggers: new Map(),
        gated: new Set()
    };
    const add = (to, source, from, prefix)=>{__u[476]=1;
        for (const [kind, list] of from){__u[477]=1;
            let all = to.get(kind);
            if (!all) to.set(kind, all = []);
            for (const a of list){__u[478]=1;
                if (a.gate) out.gated.add(prefix + kind);
                all.push([
                    source,
                    a
                ]);
            }
        }
    };
    for (const id of abilitySources(g)){__u[479]=1;
        const source = g.objects[id];
        if (!source) continue;
        const { statics, triggers } = indexOf(faceOf(g, source));
        if (!statics.size && !triggers.size || source.zone === 'battlefield' && lostAbilities(g).has(id)) continue;
        if (statics.size) add(out.statics, source, statics, '');
        if (triggers.size) add(out.triggers, source, triggers, 'when:');
    }
    return out;
}
export function gateOpen(g, o, a) {__u[480]=1;
    if (!a.gate) return true;
    if (a.gate.type === 'class_level') return (o.classLevel ?? 1) >= Number(a.gate.min ?? 1);
    return evalCondition(a.gate, {
        g,
        controller: o.controller,
        source: o,
        events: [],
        targets: [],
        x: 0,
        memo: {}
    });
}
export function objectAbilities(g, o) {__u[481]=1;
    if (o.zone === 'battlefield' && lostAbilities(g).has(o.id)) return [];
    const { all, gated } = indexOf(faceOf(g, o));
    return gated ? all.filter((a)=>gateOpen(g, o, a)) : all;
}
export function abilitiesOf(g, o) {__u[482]=1;
    if (asPrinted(g, o)) return indexOf(faceOf(g, o)).all;
    const printedOnes = o.zone === 'battlefield' && lostAbilities(g).has(o.id) ? [] : faceOf(g, o).abilities.filter((a)=>gateOpen(g, o, a));
    return [
        ...printedOnes,
        ...keywordAbilities(chars(g, o).keywords)
    ];
}
function asPrinted(g, o) {__u[483]=1;
    const { plain, away, gated } = indexOf(faceOf(g, o));
    if (gated || o.zone === 'stack') return false;
    const c = chars(g, o);
    return o.zone === 'battlefield' ? c === plain && !lostAbilities(g).has(o.id) : c === away;
}
export function usableAbilities(g, o, runs) {__u[484]=1;
    const pick = (all)=>all.filter((a)=>a.kind === 'activated' && !a.mana && (a.zone ?? 'battlefield') === o.zone && runs(a));
    if (!asPrinted(g, o)) return pick(abilitiesOf(g, o));
    const { all, usable } = indexOf(faceOf(g, o));
    let kept = usable.get(o.zone);
    if (!kept) usable.set(o.zone, kept = pick(all));
    return kept;
}
const removesAbilities = (e)=>Boolean(e.loseAbilities || e.landTypes);
function mayLoseAbilities(g) {__u[485]=1;
    return g.effects.length > 0 && g.effects.some(removesAbilities) || inGame(g, 'continuous:loses');
}
let lostMemo = null;
const NONE = new Set();
export function lostAbilities(g) {__u[486]=1;
    return lostSets(g).ids;
}
const NOTHING_LOST = {
    ids: NONE,
    retyped: NONE
};
function lostSets(g) {__u[487]=1;
    if (stable?.g === g && stable.keep !== undefined) {__u[488]=1;
        if (stable.keep) return NOTHING_LOST;
    } else {__u[489]=1;
        const may = mayLoseAbilities(g);
        if (stable?.g === g) stable.keep = !may;
        if (!may) return NOTHING_LOST;
    }
    const key = `${g.clock}|${g.nextId}|${g.effects.length}|${g.zones.battlefield.length}|${g.turn}`;
    if (lostMemo && lostMemo.g === g && lostMemo.key === key) return lostMemo;
    const ids = new Set();
    const retyped = new Set();
    const mark = (id, e)=>{__u[490]=1;
        ids.add(id);
        if (e.landTypes && !e.loseAbilities) retyped.add(id);
    };
    for (const e of g.effects){__u[491]=1;
        if (!removesAbilities(e)) continue;
        for (const r of e.objects)if (g.objects[r.id]?.zcc === r.zcc) mark(r.id, e);
    }
    const adders = [];
    for (const id of abilitySources(g)){__u[492]=1;
        const source = g.objects[id];
        if (!source) continue;
        for (const a of printedStatics(faceOf(g, source), 'continuous')){__u[493]=1;
            if (a.gate) continue;
            const e = a.effect;
            if (e.addTypes?.types?.length && !e.condition) adders.push({
                source,
                e
            });
        }
    }
    const typedMemo = new Map();
    const typed = (o)=>{__u[494]=1;
        let c = typedMemo.get(o.id);
        if (c) return c;
        c = printed(faceOf(g, o));
        const more = new Set();
        for (const fx of g.effects){__u[495]=1;
            const t = fx.types?.types;
            if (t?.length && fx.objects.some((r)=>r.id === o.id && r.zcc === o.zcc)) for (const x of t)more.add(x);
        }
        for (const { source, e } of adders)if (affectedBy(g, e.affected, source, o, c)) for (const x of e.addTypes.types)more.add(x);
        if ([
            ...more
        ].some((x)=>!c.types.includes(x))) c = {
            ...c,
            types: [
                ...new Set([
                    ...c.types,
                    ...more
                ])
            ]
        };
        typedMemo.set(o.id, c);
        return c;
    };
    for (const id of abilitySources(g)){__u[496]=1;
        const source = g.objects[id];
        if (!source || ids.has(id)) continue;
        for (const a of printedStatics(faceOf(g, source), 'continuous')){__u[497]=1;
            if (a.gate) continue;
            const e = a.effect;
            if (!removesAbilities(e) || e.condition) continue;
            for (const oid of g.zones.battlefield){__u[498]=1;
                const o = g.objects[oid];
                if (affectedBy(g, e.affected, source, o, typed(o))) mark(oid, e);
            }
        }
    }
    lostMemo = {
        g,
        key,
        ids,
        retyped
    };
    return lostMemo;
}
const checking = [];
let conditionMemo = null;
let amountMemo = null;
let effectsMemo = null;
let charsDepth = 0;
export function staticConditionHolds(g, e, source) {__u[499]=1;
    if (!e.condition) return true;
    const key = `${source.id}:${source.zcc}`;
    const cached = conditionMemo?.get(e)?.get(key);
    if (cached !== undefined) return cached;
    if (checking.some(([n, k])=>n === e && k === key)) return false;
    checking.push([
        e,
        key
    ]);
    let holds;
    try {__u[500]=1;
        holds = evalCondition(e.condition, {
            g,
            controller: source.controller,
            source,
            events: [],
            targets: [],
            x: 0,
            memo: {}
        });
    } finally{__u[501]=1;
        checking.pop();
    }
    if (conditionMemo) {__u[502]=1;
        let m = conditionMemo.get(e);
        if (!m) conditionMemo.set(e, m = new Map());
        m.set(key, holds);
    }
    return holds;
}
const counting = [];
function staticAmount(g, a, source, affected) {__u[503]=1;
    if (a === undefined) return 0;
    if (typeof a === 'number') return a;
    const base = `${source.id}:${source.zcc}`;
    const key = affected ? `${base}>${affected.id}:${affected.zcc}` : base;
    const cached = typeof a === 'object' ? amountMemo?.get(a)?.get(key) : undefined;
    if (cached !== undefined) return cached;
    if (counting.some(([n, k])=>n === a && k === base)) return 0;
    counting.push([
        a,
        base
    ]);
    let n;
    try {__u[504]=1;
        n = amountOf({
            g,
            controller: source.controller,
            source,
            events: [],
            targets: [],
            x: 0,
            memo: {},
            ...affected ? {
                affected
            } : {}
        }, a);
    } finally{__u[505]=1;
        counting.pop();
    }
    if (amountMemo && typeof a === 'object' && reusableCount(a)) {__u[506]=1;
        let m = amountMemo.get(a);
        if (!m) amountMemo.set(a, m = new Map());
        m.set(key, n);
    }
    return n;
}
const reusableCount = (a)=>a.kind !== 'stat' && (a.kind !== 'sum' || (a.parts ?? []).every(reusableCount));
const PER_OBJECT = new WeakMap();
function countsPerObject(e) {__u[507]=1;
    let v = PER_OBJECT.get(e);
    if (!v) {__u[508]=1;
        v = {
            pt: /"ref":"affected"|"attachedTo":"affected"/.test(JSON.stringify([
                e.power,
                e.toughness
            ])),
            set: /"ref":"affected"/.test(JSON.stringify([
                e.setPower,
                e.setToughness
            ]))
        };
        PER_OBJECT.set(e, v);
    }
    return v;
}
const borrowing = [];
let borrowCuts = 0;
export function lentAbilities(g, o, except) {__u[509]=1;
    const c = chars(g, o);
    const intrinsic = c.types.includes('Land') ? c.subtypes.flatMap((s)=>BASIC_LAND_MANA[s] ? [
            intrinsicManaAbility(BASIC_LAND_MANA[s])
        ] : []) : [];
    const own = o.zone === 'battlefield' ? abilitiesOf(g, o) : printedAbilities(faceOf(g, o));
    return [
        ...intrinsic,
        ...own
    ].filter((a)=>a.kind === 'activated' && (a.zone ?? 'battlefield') === 'battlefield' && !(except === 'mana' && a.mana) && !(except === 'loyalty' && a.cost.loyalty !== undefined)).map((a)=>({
            id: 'ability',
            text: a.text,
            abilities: [
                a
            ]
        }));
}
export function lentBy(g, objects, except) {__u[510]=1;
    const had = new Set();
    return objects.flatMap((o)=>lentAbilities(g, o, except)).filter((k)=>{__u[511]=1;
        const a = k.abilities[0];
        if (a.oncePerTurn || a.maxPerTurn || a.oncePerGame) return true;
        const key = JSON.stringify(a);
        return !had.has(key) && Boolean(had.add(key));
    });
}
function borrower(g, of, except, source) {__u[512]=1;
    let kept = null;
    return ()=>{__u[513]=1;
        if (kept) return kept;
        const key = `${source.id}:${JSON.stringify(of)}`;
        if (borrowing.includes(key)) {__u[514]=1;
            borrowCuts++;
            return [];
        }
        if (of.ref !== 'all') return [];
        const cuts = borrowCuts;
        borrowing.push(key);
        try {__u[515]=1;
            const f = of.filter;
            const filter = f.differentNameAs?.ref === 'self' ? {
                ...f,
                differentName: nameOf(g, source)
            } : f;
            const ids = f.zone === 'graveyard' ? g.order.flatMap((p)=>g.zones.graveyard[p] ?? []) : f.zone === 'exile' ? g.zones.exile : g.zones.battlefield;
            const out = lentBy(g, ids.map((id)=>g.objects[id]).filter((o)=>!o.phasedOut && matchesFilter(g, o, filter, {
                    controller: source.controller,
                    source
                })), except);
            if (cuts === borrowCuts || borrowing.length === 1) kept = out;
            return out;
        } finally{__u[516]=1;
            borrowing.pop();
        }
    };
}
function ptParts(g, e, source) {__u[517]=1;
    const out = {};
    const perObject = countsPerObject(e).pt;
    if (e.power !== undefined || e.toughness !== undefined) {__u[518]=1;
        out.pt = (o)=>[
                staticAmount(g, e.power, source, perObject ? o : undefined),
                staticAmount(g, e.toughness, source, perObject ? o : undefined)
            ];
    }
    if (e.setPower !== undefined || e.setToughness !== undefined) {__u[519]=1;
        const perObjectSet = countsPerObject(e).set;
        out.set = {
            layer: e.setLayer ?? '7b',
            pt: (o)=>[
                    e.setPower === undefined ? null : staticAmount(g, e.setPower, source, perObjectSet ? o : undefined),
                    e.setToughness === undefined ? null : staticAmount(g, e.setToughness, source, perObjectSet ? o : undefined)
                ]
        };
    }
    return out;
}
const YARD_STATIC = new WeakMap();
function hasYardStatic(g, card) {__u[520]=1;
    const def = g.cards[card];
    if (!def) return false;
    let v = YARD_STATIC.get(def);
    if (v === undefined) YARD_STATIC.set(def, v = def.faces.some((f)=>f.abilities.some((a)=>a.kind === 'static' && a.effect.type === 'continuous' && Boolean(a.effect.fromGraveyard))));
    return v;
}
function staticEffects(g) {__u[521]=1;
    const out = [];
    const yard = [];
    if (inGame(g, 'continuous:graveyard')) {__u[522]=1;
        for (const p of g.order){__u[523]=1;
            for (const id of g.zones.graveyard[p] ?? []){__u[524]=1;
                const o = g.objects[id];
                if (o && hasYardStatic(g, o.card)) {__u[525]=1;
                    for (const a of printedStatics(faceOf(g, o), 'continuous'))if (gateOpen(g, o, a)) yard.push([
                        o,
                        a
                    ]);
                }
            }
        }
    }
    const working = staticsOf(g, 'continuous');
    for (const [source, ability] of yard.length ? [
        ...working,
        ...yard
    ] : working){__u[526]=1;
        const e = ability.effect;
        if (Boolean(e.fromGraveyard) !== (source.zone === 'graveyard')) continue;
        if (!staticConditionHolds(g, e, source)) continue;
        out.push({
            timestamp: source.timestamp,
            ...ptParts(g, e, source),
            ...e.keywords ? {
                keywords: bindQualityKeywords(e.keywords, {
                    you: source.controller,
                    grantedBy: source.id,
                    ...source.chosen?.color ? {
                        color: source.chosen.color
                    } : {},
                    ...source.chosen?.creatureType ? {
                        creatureType: source.chosen.creatureType
                    } : {},
                    ...source.chosen?.cardType ? {
                        chosenCardType: source.chosen.cardType
                    } : {}
                })
            } : {},
            ...e.abilitiesOf ? {
                borrows: borrower(g, e.abilitiesOf, e.except, source)
            } : {},
            ...e.rules ? {
                rules: e.rules
            } : {},
            ...e.combat ? {
                combat: {
                    ...e.combat,
                    from: source.id,
                    ...e.combat.cantAttackYou ? {
                        cantAttackPlayer: source.controller
                    } : {}
                }
            } : {},
            ...e.addTypes ? {
                types: {
                    types: e.addTypes.types,
                    subtypes: [
                        ...e.addTypes.subtypes,
                        ...e.addTypes.chosenType && (source.chosen?.creatureType ?? source.chosen?.landType) ? [
                            source.chosen.creatureType ?? source.chosen.landType
                        ] : [],
                        ...e.addTypes.allCreatureTypes ? CREATURE_TYPES : []
                    ],
                    retain: true,
                    ...e.addTypes.supertypes ? {
                        supertypes: e.addTypes.supertypes
                    } : {}
                }
            } : {},
            ...e.setTypes ? {
                types: {
                    types: e.setTypes.types,
                    subtypes: e.setTypes.subtypes,
                    retain: false
                }
            } : {},
            ...e.setName ? {
                name: e.setName
            } : {},
            ...e.loseTypes ? {
                types: {
                    types: [],
                    subtypes: [],
                    retain: true,
                    lose: e.loseTypes
                }
            } : {},
            ...e.creatureTypes ? {
                creatureTypes: e.creatureTypes
            } : {},
            ...e.landTypes ? {
                landTypes: e.landTypes
            } : {},
            ...e.colors ? {
                colors: e.colors.flatMap((c)=>c === 'chosen' ? source.chosen?.color ? [
                        source.chosen.color
                    ] : [] : [
                        c
                    ])
            } : {},
            ...e.addColors ? {
                addColors: e.addColors
            } : {},
            ...e.loseAbilities ? {
                loseAbilities: true
            } : {},
            ...e.loseKeywords ? {
                loseKeywords: e.loseKeywords
            } : {},
            ...e.cantHave ? {
                cantHave: e.cantHave
            } : {},
            ...ptGated(e) ? {
                ptGated: true
            } : {},
            applies: (o, c)=>affectedBy(g, e.affected, source, o, c),
            ...e.affected.ref === 'self' ? {
                only: [
                    source.id
                ]
            } : e.affected.ref === 'attached' ? {
                only: source.attachedTo ? [
                    source.attachedTo.id
                ] : []
            } : {},
            ...e.affected.ref === 'all' && e.affected.filter?.zone === 'stack' ? {
                spells: true
            } : {}
        });
    }
    return out;
}
function ptGated(e) {__u[527]=1;
    if (e.affected.ref !== 'all') return false;
    const f = e.affected.filter;
    const byPT = (x)=>Boolean(x.power || x.toughness || x.anyOf?.some(byPT));
    if (!byPT(f)) return false;
    if (e.power !== undefined || e.toughness !== undefined || e.setPower !== undefined || e.addTypes || e.setTypes || e.loseTypes || e.colors || e.addColors || e.loseAbilities || e.loseKeywords || e.cantHave || e.creatureTypes || e.landTypes) return false;
    return !(e.keywords ?? []).some((k)=>k.id === 'ability' || k.abilities?.some((a)=>a.kind === 'static'));
}
let spellGrantsMemo = null;
function spellGrants(g) {__u[528]=1;
    const key = `${g.clock}:${g.nextId}:${g.zones.battlefield.length}:${g.turn}`;
    if (spellGrantsMemo?.key === key) return spellGrantsMemo.list;
    const list = staticEffects(g).filter((e)=>e.keywords?.length && e.spells);
    spellGrantsMemo = {
        key,
        list
    };
    return list;
}
function inLayers(list) {__u[529]=1;
    const out = {
        types: [],
        names: [],
        subtypes: [],
        colors: [],
        abilities: [],
        set: [],
        pt: [],
        switches: [],
        gated: [],
        bans: []
    };
    for (const e of list){__u[530]=1;
        if (e.types) out.types.push(e);
        if (e.name) out.names.push(e);
        if (e.creatureTypes || e.landTypes) out.subtypes.push(e);
        if (e.colors || e.addColors) out.colors.push(e);
        if (!e.ptGated && (e.keywords || e.borrows || e.rules || e.combat || e.loseAbilities || e.loseKeywords)) out.abilities.push(e);
        if (e.set) out.set.push(e);
        if (e.pt) out.pt.push(e);
        if (e.switchPT) out.switches.push(e);
        if (e.ptGated) out.gated.push(e);
        if (e.cantHave) out.bans.push(e);
    }
    return out;
}
function affectedBy(g, ref, source, o, c) {__u[531]=1;
    switch(ref.ref){
        case 'self':__u[532]=1;
            return o.id === source.id;
        case 'attached':__u[533]=1;
            return source.attachedTo?.id === o.id && source.attachedTo.zcc === o.zcc;
        case 'pair':__u[534]=1;
            {__u[535]=1;
                const partner = pairedPartner(g, source);
                return Boolean(partner) && (o.id === source.id || o.id === partner.id);
            }
        case 'all':__u[536]=1;
            return matchesFilter(g, o, ref.filter, {
                controller: source.controller,
                source
            }, c);
        default:__u[537]=1;
            return false;
    }
}
function resolvedEffects(g) {__u[538]=1;
    return g.effects.map((e)=>({
            timestamp: e.timestamp,
            ...e.power !== undefined ? {
                pt: ()=>[
                        e.power ?? 0,
                        e.toughness ?? 0
                    ]
            } : {},
            ...e.setPower !== undefined || e.setToughness !== undefined ? {
                set: {
                    layer: '7b',
                    pt: ()=>[
                            e.setPower ?? null,
                            e.setToughness ?? null
                        ]
                }
            } : {},
            ...e.livePT ? {
                set: {
                    layer: '7b',
                    pt: (o)=>[
                            staticAmount(g, e.livePT.power, o),
                            staticAmount(g, e.livePT.toughness, o)
                        ]
                }
            } : {},
            ...e.types ? {
                types: {
                    types: e.types,
                    subtypes: e.subtypes ?? [],
                    retain: Boolean(e.retainTypes)
                }
            } : {},
            ...e.colors ? {
                colors: e.colors
            } : {},
            ...e.addColors ? {
                addColors: e.addColors
            } : {},
            ...e.creatureTypes ? {
                creatureTypes: e.creatureTypes
            } : {},
            ...e.landTypes ? {
                landTypes: e.landTypes
            } : {},
            ...e.loseAbilities ? {
                loseAbilities: true
            } : {},
            ...e.loseKeywords ? {
                loseKeywords: e.loseKeywords
            } : {},
            ...e.cantHave ? {
                cantHave: e.cantHave
            } : {},
            ...e.keywords ? {
                keywords: e.keywords
            } : {},
            ...e.rules ? {
                rules: e.rules
            } : {},
            ...e.combat ? {
                combat: e.combat
            } : {},
            ...e.switchPT ? {
                switchPT: true
            } : {},
            applies: e.filter ? (o, c)=>o.zone === 'battlefield' && !o.phasedOut && matchesFilter(g, o, e.filter, {
                    controller: e.controller,
                    source: g.objects[e.source.id] ?? null
                }, c) : (o)=>e.objects.some((r)=>r.id === o.id && r.zcc === o.zcc) && (!e.whileCounter || (o.counters[e.whileCounter] ?? 0) > 0),
            ...e.filter ? {} : {
                only: e.objects.map((r)=>r.id)
            }
        }));
}
export function chars(g, o) {__u[539]=1;
    if (o.last !== undefined) return o.last;
    const kept = stable && stable.g === g && !checking.length && !counting.length && !SPELL_CONDITIONS.size ? stable.of : null;
    const hit = kept?.get(o);
    if (hit) {__u[540]=1;
        if (SHADOW) shadow(g, o, hit);
        return hit;
    }
    const cuts = borrowCuts;
    const c = withCharsCache(()=>layered(g, o));
    if (cuts === borrowCuts || !borrowing.length) kept?.set(o, c);
    return c;
}
let stable = null;
const nothingYet = (g)=>({
        g,
        of: new Map(),
        board: null,
        answers: new Map(),
        perObject: new Map()
    });
let held = null;
let latest = null;
export function letGo() {__u[541]=1;
    held = latest = null;
}
export function holdOn(g, sinceLastLook) {__u[542]=1;
    held = sinceLastLook && latest?.g === g ? latest : nothingYet(g);
}
export function withStableChars(g, fn) {__u[543]=1;
    if (stable?.g === g) return fn();
    const outer = stable;
    const now = held?.g === g ? held : nothingYet(g);
    stable = now;
    try {__u[544]=1;
        return withCharsCache(fn);
    } finally{__u[545]=1;
        stable = outer;
        latest = now;
    }
}
export function once(g, key, fn) {__u[546]=1;
    if (!stable || stable.g !== g || checking.length || counting.length || SPELL_CONDITIONS.size) return fn();
    const { answers } = stable;
    if (answers.has(key)) {__u[547]=1;
        const kept = answers.get(key);
        if (SHADOW && JSON.stringify(fn()) !== JSON.stringify(kept)) throw new Error(`the answer kept for ${key} is out of date`);
        return kept;
    }
    const v = fn();
    answers.set(key, v);
    return v;
}
export function onceOf(g, o, key, fn) {__u[548]=1;
    if (!stable || stable.g !== g || checking.length || counting.length || SPELL_CONDITIONS.size) return fn();
    let kept = stable.perObject.get(key);
    if (!kept) stable.perObject.set(key, kept = new Map());
    if (kept.has(o)) {__u[549]=1;
        const v = kept.get(o);
        if (SHADOW && JSON.stringify(fn()) !== JSON.stringify(v)) throw new Error(`the ${key} kept for ${o.card} (${o.id}) is out of date`);
        return v;
    }
    const v = fn();
    kept.set(o, v);
    return v;
}
export function charsChanged() {__u[550]=1;
    if (!stable) return;
    stable.of.clear();
    stable.board = null;
    stable.settled = stable.keep = undefined;
    stable.answers.clear();
    stable.perObject.clear();
}
export const SHADOW = globalThis.process?.env?.MTG_SHADOW_CHARS === '1';
const charsText = (c)=>JSON.stringify(c, (_k, v)=>v instanceof Set ? [
            ...v
        ].sort() : v);
function shadow(g, o, kept) {__u[551]=1;
    const outer = stable;
    stable = null;
    let now;
    try {__u[552]=1;
        now = withCharsCache(()=>layered(g, o));
    } finally{__u[553]=1;
        stable = outer;
    }
    if (charsText(now) !== charsText(kept)) throw new Error(`shared characteristics of ${o.card} (${o.id}) are out of date:\n  kept ${charsText(kept)}\n  now  ${charsText(now)}`);
}
export function withCharsCache(fn) {__u[554]=1;
    if (charsDepth === 0) {__u[555]=1;
        conditionMemo = new Map();
        amountMemo = new Map();
    }
    charsDepth++;
    try {__u[556]=1;
        return fn();
    } finally{__u[557]=1;
        if (--charsDepth === 0) {__u[558]=1;
            conditionMemo = amountMemo = null;
            effectsMemo = null;
            grantedManaMemo = addsLandTypesMemo = cantActivateMemo = manaTriggerMemo = null;
        }
    }
}
function reachOf(list) {__u[559]=1;
    const out = {
        named: new Set(),
        wide: []
    };
    for (const e of list){__u[560]=1;
        if (e.only) for (const id of e.only)out.named.add(id);
        else out.wide.push(e);
    }
    return out;
}
function unmarked(o) {__u[561]=1;
    return noCounters(o) && !(o.cast && (o.cast.suspended || o.cast.hasteUntil !== undefined)) && !o.stickers?.length && !o.becameAura && o.ringBearer === undefined && o.suspected === undefined && !o.handPT;
}
function noCounters(o) {__u[562]=1;
    for(const k in o.counters)if (o.counters[k]) return false;
    return true;
}
function layered(g, o) {__u[563]=1;
    const face = faceOf(g, o);
    if (o.zone !== 'battlefield' && o.zone !== 'stack') {__u[564]=1;
        const { away } = indexOf(face);
        if (away && !o.cast && noCounters(o) && !inGame(g, 'continuous:elsewhere')) return away;
    }
    if (o.zone === 'battlefield') {__u[565]=1;
        if (!effectsMemo || effectsMemo.g !== g) {__u[566]=1;
            conditionMemo?.clear();
            amountMemo?.clear();
            const all = [
                ...staticEffects(g),
                ...resolvedEffects(g)
            ].sort((a, b)=>a.timestamp - b.timestamp);
            effectsMemo = {
                g,
                layers: inLayers(all),
                honed: g.zones.battlefield.filter((id)=>(g.objects[id].counters.hone ?? 0) > 0 && g.objects[id].attachedTo),
                reach: reachOf(all)
            };
        }
        const { plain } = indexOf(face);
        const { reach, honed } = effectsMemo;
        if (plain && !honed.length && !reach.named.has(o.id) && unmarked(o) && !(o.attachedTo && inGame(g, 'keyword:reconfigure')) && !reach.wide.some((e)=>e.applies(o, plain))) return plain;
    }
    const c = printed(face);
    if (o.cast?.suspended && o.controller === o.cast.by && !c.keywords.some((k)=>k.id === 'haste')) c.keywords.push({
        id: 'haste'
    });
    if (o.cast?.hasteUntil !== undefined && o.zone === 'battlefield' && g.turn <= o.cast.hasteUntil && !c.keywords.some((k)=>k.id === 'haste')) c.keywords.push({
        id: 'haste'
    });
    if (o.zone === 'stack') {__u[567]=1;
        for (const a of printedStatics(faceOf(g, o), 'continuous')){__u[568]=1;
            const e = a.effect;
            if (e.affected.ref !== 'self' || !e.rules?.length) continue;
            if (e.condition) {__u[569]=1;
                if (SPELL_CONDITIONS.has(o.id)) continue;
                const entry = g.stack.find((s)=>s.kind === 'spell' && s.object === o.id);
                SPELL_CONDITIONS.add(o.id);
                let holds = false;
                try {__u[570]=1;
                    holds = evalCondition(e.condition, {
                        g,
                        controller: o.controller,
                        source: o,
                        events: [],
                        targets: [],
                        x: entry?.x ?? 0,
                        memo: {}
                    });
                } finally{__u[571]=1;
                    SPELL_CONDITIONS.delete(o.id);
                }
                if (!holds) continue;
            }
            for (const r of e.rules)c.rules.add(r);
        }
        moreTypesElsewhere(g, o, c);
        const stacks = (k)=>Boolean(k.abilities?.some((a)=>a.kind === 'triggered'));
        for (const e of spellGrants(g))if (e.applies(o, c)) {__u[572]=1;
            for (const k of e.keywords ?? [])if (stacks(k) || !c.keywords.some((x)=>x.id === k.id)) c.keywords.push(k);
        }
        applyOwnCDA(g, o, c);
        if (g.effects.length) {__u[573]=1;
            const locked = resolvedEffects(g).filter((e)=>e.applies(o, c)).sort((a, b)=>a.timestamp - b.timestamp);
            for (const e of locked)if (e.colors) c.colors = [
                ...e.colors
            ];
            for (const e of locked)for (const k of e.keywords ?? [])if (stacks(k) || !c.keywords.some((x)=>x.id === k.id)) c.keywords.push(k);
            for (const e of locked)for (const r of e.rules ?? [])c.rules.add(r);
        }
        return c;
    }
    if (o.zone !== 'battlefield') {__u[574]=1;
        applyOwnCDA(g, o, c);
        moreTypesElsewhere(g, o, c);
        return withCounters(c, o);
    }
    const { layers } = effectsMemo;
    if (o.becameAura && o.zone === 'battlefield' && !c.subtypes.includes('Aura')) c.subtypes = [
        ...c.subtypes,
        'Aura'
    ];
    const started = new Set();
    const ordered = layers.types.filter((e)=>e.types);
    for(let i = 0; ordered.length;){__u[575]=1;
        const e = ordered[i];
        if (!e.applies(o, c)) {__u[576]=1;
            if (++i >= ordered.length) break;
            continue;
        }
        ordered.splice(i, 1);
        i = 0;
        if (!e.types) continue;
        started.add(e);
        if (e.types.lose) {__u[577]=1;
            const lose = e.types.lose;
            c.types = c.types.filter((t)=>!lose.includes(t));
            if (!c.types.includes('Creature') && !c.subtypes.includes('Vehicle')) c.hasPT = false;
            continue;
        }
        if (e.types.retain) {__u[578]=1;
            c.types = [
                ...new Set([
                    ...c.types,
                    ...e.types.types
                ])
            ];
            c.subtypes = [
                ...new Set([
                    ...c.subtypes,
                    ...e.types.subtypes
                ])
            ];
            if (e.types.supertypes) c.supertypes = [
                ...new Set([
                    ...c.supertypes,
                    ...e.types.supertypes
                ])
            ];
        } else {__u[579]=1;
            const types = e.types.types;
            const given = e.types.subtypes;
            const kept = c.subtypes.filter((s)=>{__u[580]=1;
                const kind = subtypeKind(s);
                if (!kind || !types.some((t)=>SUBTYPE_OF_TYPE[t] === kind)) return false;
                return !given.some((n)=>subtypeKind(n) === kind);
            });
            c.types = [
                ...types
            ];
            c.subtypes = [
                ...new Set([
                    ...kept,
                    ...given
                ])
            ];
        }
        if (c.types.includes('Creature')) c.hasPT = true;
    }
    for (const e of layers.names)if (e.name && e.applies(o, c)) c.name = e.name;
    if (o.stickers?.length) c.name = stickeredName(c.name, o.stickers);
    for (const e of layers.subtypes){__u[581]=1;
        if (!e.applies(o, c)) continue;
        if (e.creatureTypes) c.subtypes = [
            ...c.subtypes.filter((s)=>!isCreatureType(s)),
            ...e.creatureTypes
        ];
        if (e.landTypes) {__u[582]=1;
            c.subtypes = [
                ...c.subtypes.filter((s)=>!LAND_TYPES.includes(s)),
                ...e.landTypes
            ];
            c.keywords = [];
        }
    }
    if (o.zone === 'battlefield' && o.attachedTo && c.types.includes('Creature') && c.subtypes.includes('Equipment') && c.keywords.some((k)=>k.id === 'reconfigure')) {__u[583]=1;
        c.types = c.types.filter((t)=>t !== 'Creature');
    }
    if (o.ringBearer !== undefined && o.ringBearer === o.controller && o.zone === 'battlefield' && !c.supertypes.includes('Legendary')) {__u[584]=1;
        c.supertypes = [
            ...c.supertypes,
            'Legendary'
        ];
    }
    for (const e of layers.colors){__u[585]=1;
        if (e.colors && e.applies(o, c)) c.colors = [
            ...e.colors
        ];
        else if (e.addColors && e.applies(o, c)) c.colors = [
            'W',
            'U',
            'B',
            'R',
            'G'
        ].filter((x)=>c.colors.includes(x) || e.addColors.includes(x));
    }
    const keywordCounters = Object.entries(o.counters).filter(([k, n])=>n > 0 && KEYWORD_COUNTERS.has(k));
    const stampOf = (k)=>o.counterStamps?.[k] ?? -Infinity;
    let counted = 0;
    const sortedCounters = [
        ...keywordCounters
    ].sort((a, b)=>stampOf(a[0]) - stampOf(b[0]));
    let suspect = o.zone === 'battlefield' && o.suspected !== undefined ? o.suspected : undefined;
    const countersUpTo = (t)=>{__u[586]=1;
        while(counted < sortedCounters.length && stampOf(sortedCounters[counted][0]) < t)c.keywords.push({
            id: sortedCounters[counted++][0]
        });
        if (suspect !== undefined && suspect < t) {__u[587]=1;
            c.keywords.push({
                id: 'menace'
            }, SUSPECT_CANT_BLOCK);
            suspect = undefined;
        }
    };
    const inLayer6 = layers.abilities.filter((e)=>e.applies(o, c));
    for (const e of inLayer6){__u[588]=1;
        countersUpTo(e.timestamp);
        if (e.loseAbilities) c.keywords = [];
        if (e.loseKeywords) c.keywords = c.keywords.filter((k)=>!e.loseKeywords.includes(k.id));
        if (e.keywords) c.keywords.push(...e.keywords);
        if (e.borrows) c.keywords.push(...e.borrows());
        for (const r of e.rules ?? [])c.rules.add(r);
        if (e.combat) c.combat.push(e.combat);
    }
    countersUpTo(Infinity);
    const grantedPT = applyGrantedStatics(c);
    for (const layer of [
        '7a',
        '7b'
    ]){__u[589]=1;
        for (const e of layers.set){__u[590]=1;
            if (e.set?.layer !== layer || !(started.has(e) || e.applies(o, c))) continue;
            const [p, t] = e.set.pt(o);
            if (p !== null) c.power = p;
            if (t !== null) c.toughness = t;
        }
        if (layer === '7a' && o.handPT && o.zone === 'battlefield' && !o.copyOf) {__u[591]=1;
            c.power = o.handPT.power;
            c.toughness = o.handPT.toughness;
        }
    }
    c.basePower = c.power;
    c.baseToughness = c.toughness;
    for (const e of layers.pt){__u[592]=1;
        if (!e.pt || !(started.has(e) || e.applies(o, c))) continue;
        const [p, t] = e.pt(o);
        c.power += p;
        c.toughness += t;
    }
    c.power += grantedPT[0];
    c.toughness += grantedPT[1];
    const out = withCounters(c, o);
    for (const id of effectsMemo.honed){__u[593]=1;
        const e = g.objects[id];
        if (e.attachedTo.id === o.id && e.attachedTo.zcc === o.zcc && faceOf(g, e).subtypes.includes('Equipment')) out.power += e.counters.hone;
    }
    for (const e of layers.switches){__u[594]=1;
        if (!e.applies(o, out)) continue;
        [out.power, out.toughness] = [
            out.toughness,
            out.power
        ];
    }
    for (const e of layers.gated){__u[595]=1;
        if (!e.applies(o, out)) continue;
        if (e.keywords) out.keywords.push(...e.keywords);
        for (const r of e.rules ?? [])out.rules.add(r);
        if (e.combat) out.combat.push(e.combat);
    }
    const banned = layers.bans.flatMap((e)=>e.cantHave && e.applies(o, out) ? e.cantHave : []);
    if (banned.length) out.keywords = out.keywords.filter((k)=>!banned.includes(k.id));
    return out;
}
const SUSPECT_CANT_BLOCK = {
    id: 'ability',
    text: "This creature can't block.",
    abilities: [
        {
            kind: 'static',
            text: "This creature can't block.",
            effect: {
                type: 'continuous',
                affected: {
                    ref: 'self'
                },
                rules: [
                    'cant_block'
                ]
            }
        }
    ]
};
function applyGrantedStatics(c) {__u[596]=1;
    const pt = [
        0,
        0
    ];
    const seen = new Set();
    for(let i = 0; i < c.keywords.length; i++){__u[597]=1;
        const k = c.keywords[i];
        if (k.id !== 'ability' || seen.has(k)) continue;
        seen.add(k);
        for (const a of k.abilities ?? []){__u[598]=1;
            if (a.kind !== 'static' || a.gate || a.effect.type !== 'continuous') continue;
            const e = a.effect;
            if (e.affected.ref !== 'self' || e.condition) continue;
            for (const r of e.rules ?? [])c.rules.add(r);
            if (e.combat) c.combat.push(e.combat);
            if (e.keywords) c.keywords.push(...e.keywords);
            if (typeof e.power === 'number') pt[0] += e.power;
            if (typeof e.toughness === 'number') pt[1] += e.toughness;
        }
    }
    return pt;
}
function applyOwnCDA(g, o, c) {__u[599]=1;
    for (const a of printedStatics(faceOf(g, o), 'continuous')){__u[600]=1;
        const e = a.effect;
        if (e.affected.ref === 'self' && e.colors && !e.condition && o.zone !== 'battlefield') c.colors = [
            ...e.colors
        ];
        if (e.setLayer !== '7a' || e.affected.ref !== 'self') continue;
        if (e.setPower !== undefined) c.power = staticAmount(g, e.setPower, o);
        if (e.setToughness !== undefined) c.toughness = staticAmount(g, e.setToughness, o);
    }
}
const PT_COUNTER = /^([+-])(\d+)\/([+-])(\d+)$/;
function withCounters(c, o) {__u[601]=1;
    for (const [kind, n] of Object.entries(o.counters)){__u[602]=1;
        const m = n ? PT_COUNTER.exec(kind) : null;
        if (!m) continue;
        c.power += n * (m[1] === '-' ? -1 : 1) * Number(m[2]);
        c.toughness += n * (m[3] === '-' ? -1 : 1) * Number(m[4]);
    }
    return c;
}
function typesNow(g, o) {__u[603]=1;
    return typesSettled(g) ? faceOf(g, o).types : null;
}
export function typesSettled(g) {__u[604]=1;
    if (stable?.g === g && stable.settled !== undefined) return stable.settled;
    const v = !inGame(g, 'continuous:types') && !inGame(g, 'keyword:reconfigure') && !(g.effects.length > 0 && g.effects.some((e)=>e.types));
    if (stable?.g === g) stable.settled = v;
    return v;
}
export function hasType(g, o, type) {__u[605]=1;
    if (o.zone !== 'battlefield') return faceOf(g, o).types.includes(type) || type === 'Artifact' && artifactElsewhere(g, o, faceOf(g, o).types);
    return (typesNow(g, o) ?? chars(g, o).types).includes(type);
}
export function abilityOfKeyword(text, keyword) {__u[606]=1;
    const t = (text ?? '').toLowerCase();
    if (keyword === 'cycling') return /^[a-z -]*cycling\b/.test(t);
    if (keyword === 'ninjutsu') return /^(?:commander )?ninjutsu\b/.test(t);
    return t.startsWith(keyword) && !/[a-z]/.test(t[keyword.length] ?? '');
}
export function hasKeyword(g, o, id) {__u[607]=1;
    return chars(g, o).keywords.some((k)=>k.id === id);
}
export function colorsAmong(g, controller, filter, source) {__u[608]=1;
    const out = new Set();
    const ids = filter.zone === 'graveyard' ? filter.owner === 'you' ? g.zones.graveyard[controller] ?? [] : g.order.flatMap((p)=>g.zones.graveyard[p] ?? []) : g.zones.battlefield;
    for (const id of ids){__u[609]=1;
        const o = g.objects[id];
        if (!matchesFilter(g, o, filter, {
            controller,
            source,
            anyZone: filter.zone === 'graveyard'
        })) continue;
        for (const c of chars(g, o).colors)out.add(c);
    }
    return [
        'W',
        'U',
        'B',
        'R',
        'G'
    ].filter((c)=>out.has(c));
}
export function hasRule(g, o, rule) {__u[610]=1;
    return chars(g, o).rules.has(rule);
}
export function isPermanentCard(face) {__u[611]=1;
    return face.types.some((t)=>[
            'Artifact',
            'Battle',
            'Creature',
            'Enchantment',
            'Land',
            'Planeswalker'
        ].includes(t));
}
export function power(g, o) {__u[612]=1;
    return chars(g, o).power;
}
export function toughness(g, o) {__u[613]=1;
    return chars(g, o).toughness;
}
const compare = (v, c)=>typeof c.n !== 'number' ? false : c.op === 'le' ? v <= c.n : c.op === 'ge' ? v >= c.n : c.op === 'lt' ? v < c.n : c.op === 'gt' ? v > c.n : v === c.n;
export function filterZones(f) {__u[614]=1;
    if (f?.zone) return [
        f.zone
    ];
    if (f?.anyOf?.some((a)=>a.zone)) return [
        ...new Set(f.anyOf.map((a)=>a.zone ?? 'battlefield'))
    ];
    return [
        'battlefield'
    ];
}
function keywordIs(k, word) {__u[615]=1;
    if (k.id === word) return true;
    return word.startsWith('landwalk:') && k.id === 'landwalk' && (k.text ?? '').toLowerCase() === word.slice(9);
}
export function combatPartners(g, id) {__u[616]=1;
    const combat = g.combat;
    if (!combat) return [];
    const out = [];
    const blocking = combat.blockers[id];
    if (blocking) out.push(blocking.blocking, ...blocking.alsoBlocking ?? []);
    for (const [blocker, b] of Object.entries(combat.blockers))if (b.blocking === id || b.alsoBlocking?.includes(id)) out.push(blocker);
    return out;
}
const asLastKnown = (now, then)=>({
        ...now,
        ...then.name !== undefined ? {
            name: then.name
        } : {},
        types: then.types ?? [],
        subtypes: then.subtypes ?? [],
        supertypes: then.supertypes ?? [],
        colors: then.colors ?? [],
        keywords: (then.keywords ?? []).map((id)=>now.keywords.find((k)=>k.id === id) ?? {
                id
            }),
        power: then.power,
        toughness: then.toughness
    });
export function asItLastWas(g, r) {__u[617]=1;
    const o = g.objects[r.id];
    if (o && o.zcc === r.zcc) return o;
    const lk = g.lastKnown?.[r.id];
    if (!lk || lk.zcc !== r.zcc) return null;
    const base = o ?? {
        id: r.id,
        card: lk.copy.card,
        face: lk.copy.face,
        owner: lk.controller ?? '',
        controller: lk.controller ?? '',
        zone: 'graveyard',
        zcc: r.zcc,
        tapped: false,
        sick: false,
        damage: 0,
        counters: {},
        timestamp: 0,
        token: true
    };
    return {
        ...base,
        zone: 'battlefield',
        zcc: r.zcc,
        controller: lk.controller ?? base.controller,
        counters: {
            ...lk.counters
        },
        copyOf: {
            ...lk.copy
        },
        ...lk.faceDown ? {
            faceDown: lk.faceDown
        } : {},
        tapped: Boolean(lk.tapped),
        attachedTo: lk.attachedTo,
        chosen: lk.chosen,
        cast: lk.cast,
        last: asLastKnown(chars(g, base), lk)
    };
}
const justLeft = (g, s)=>s.zone !== 'battlefield' && s.zone !== 'stack' && g.lastKnown?.[s.id]?.zcc === s.zcc - 1 ? g.lastKnown[s.id] : undefined;
const hostOf = (g, s)=>s ? s.attachedTo ?? justLeft(g, s)?.attachedTo : undefined;
export const chosenFor = (g, s)=>s ? s.chosen ?? justLeft(g, s)?.chosen : undefined;
export function attackOf(g, id, zcc) {__u[618]=1;
    const a = g.combat?.attackers[id] ?? g.combat?.removed?.[id];
    return a && (zcc === undefined || a.zcc === zcc) ? a : undefined;
}
const defenderOf = (g, a)=>a.target.kind === 'player' ? a.target.player : g.objects[a.target.object]?.controller;
export function boundDefender(g, f, about) {__u[619]=1;
    const a = f.controller === 'defending' && about ? attackOf(g, about.id) : undefined;
    if (!a) return f;
    const { controller: _c, ...rest } = f;
    return {
        ...rest,
        controllerPlayer: defenderOf(g, a) ?? '\u0000none'
    };
}
export function abilitySource(g, id) {__u[620]=1;
    const o = g.objects[id];
    if (o) return o;
    const lk = g.lastKnown?.[id];
    const was = lk ? {
        card: lk.copy.card,
        face: lk.copy.face,
        copyOf: {
            ...lk.copy
        },
        owner: lk.controller ?? '',
        controller: lk.controller ?? '',
        zcc: lk.zcc
    } : g.ceased?.[id];
    return was ? {
        id,
        ...was,
        zone: 'graveyard',
        zcc: was.zcc + 1,
        tapped: false,
        sick: false,
        damage: 0,
        counters: {},
        timestamp: 0,
        token: true
    } : undefined;
}
export function matchesFilter(g, o, f, ctx, known) {__u[621]=1;
    const altZones = !f.zone && Boolean(f.anyOf?.some((a)=>a.zone));
    if (!ctx.anyZone && !altZones && o.zone !== (f.zone ?? 'battlefield')) return false;
    if (f.orSource && ctx.source && o.id === ctx.source.id) return true;
    if (f.isSource && (!ctx.source || o.id !== ctx.source.id)) return false;
    const controller = ctx.lastController ?? o.controller;
    if (!known) {__u[622]=1;
        if (f.controller === 'you' && controller !== ctx.controller) return false;
        if (f.controller === 'opponent' && controller === ctx.controller) return false;
        if (f.token !== undefined && Boolean(o.token) !== f.token) return false;
        if (f.tapped !== undefined && o.tapped !== f.tapped && !ctx.lookBack) return false;
        if (f.types || f.notTypes) {__u[623]=1;
            const types = o.zone === 'battlefield' ? typesNow(g, o) : null;
            if (types && (f.types && !f.types.some((t)=>types.includes(t)) || f.notTypes?.some((t)=>types.includes(t)))) return false;
        }
    }
    const last = ctx.lookBack && o.zone !== 'battlefield' ? g.lastKnown?.[o.id] : undefined;
    const then = last && last.zcc === o.zcc - 1 ? last : undefined;
    const c = known ?? (then ? asLastKnown(chars(g, o), then) : chars(g, o));
    if (f.types && !f.types.some((t)=>c.types.includes(t))) return false;
    if (f.allTypes && !f.allTypes.every((t)=>c.types.includes(t))) return false;
    if (f.notTypes?.some((t)=>c.types.includes(t))) return false;
    if (f.subtypes && !f.subtypes.some((t)=>c.subtypes.includes(t))) return false;
    if (f.notSubtypes?.some((t)=>c.subtypes.includes(t))) return false;
    if (f.supertypes && !f.supertypes.every((t)=>c.supertypes.includes(t))) return false;
    if (f.notSupertypes?.some((t)=>c.supertypes.includes(t))) return false;
    if (f.colors && !f.colors.some((x)=>c.colors.includes(x))) return false;
    if (f.notColors?.some((x)=>c.colors.includes(x))) return false;
    if (f.colorless && c.colors.length > 0) return false;
    if (f.multicolored && c.colors.length < 2) return false;
    if (f.monocolored && c.colors.length !== 1) return false;
    if (f.sameManaValueAs === 'self' && (!ctx.source || manaValueOf(g, o) !== manaValueOf(g, ctx.source))) return false;
    if (f.historic && !(c.types.includes('Artifact') || c.supertypes.includes('Legendary') || c.subtypes.includes('Saga'))) return false;
    if (f.notHistoric && (c.types.includes('Artifact') || c.supertypes.includes('Legendary') || c.subtypes.includes('Saga'))) return false;
    if (f.damagedBySource && !(ctx.source && damageDealt(g).some((d)=>d.to.kind === 'permanent' && d.to.object === o.id && d.source === ctx.source.id))) return false;
    if (f.dealtDamageToYou && !dealtBy(g, o).some((d)=>d.to.kind === 'player' && d.to.player === ctx.controller && (f.dealtDamageToYou !== 'combat' || d.combat))) return false;
    if (f.attackedThisTurn && !attacksBy(g, o).length) return false;
    if (f.notCopy && o.spellCopy) return false;
    if (f.castFromZone && !(o.zone === 'stack' && o.cast?.from === f.castFromZone)) return false;
    if (f.notCastFromHand && o.cast?.from === 'hand') return false;
    if (f.ownerPlayer !== undefined && o.owner !== f.ownerPlayer) return false;
    if (f.hasAdventure && g.cards[o.card]?.layout !== 'adventure') return false;
    if (f.controllerPlayer !== undefined && (o.zone === 'battlefield' ? controller : o.owner) !== f.controllerPlayer) return false;
    if (f.dealtDamageThisTurn && !dealtBy(g, o).some((d)=>d.amount > 0)) return false;
    if (f.goaded && !(o.goadedBy?.length || c.combat.some((r)=>r.goaded))) return false;
    if (f.putThereThisTurn) {__u[624]=1;
        const last = putIntoGraveyard(g).reverse().find((r)=>r.event.type === 'moved' && r.event.object === o.id);
        const from = last && last.event.type === 'moved' ? last.event.from : undefined;
        if (o.zone !== 'graveyard' || !from || f.putThereThisTurn !== 'anywhere' && from !== f.putThereThisTurn) return false;
    }
    if (f.suspected !== undefined && (o.zone === 'battlefield' && o.suspected !== undefined) !== f.suspected) return false;
    if (f.controllerHitBySource && !(ctx.source && dealtBy(g, ctx.source).some((d)=>d.combat && d.to.kind === 'player' && d.to.player === (ctx.lastController ?? o.controller)))) return false;
    if (f.controller === 'you' && controller !== ctx.controller) return false;
    if ((f.controller === 'opponent' || f.controller === 'not_you') && controller === ctx.controller) return false;
    if (f.controller === 'enchanted' && (!ctx.source?.attachedToPlayer || controller !== ctx.source.attachedToPlayer)) return false;
    if (f.controller === 'defending') {__u[625]=1;
        const host = hostOf(g, ctx.source);
        const a = ctx.source ? attackOf(g, ctx.source.id) ?? (host ? attackOf(g, host.id, host.zcc) : undefined) : undefined;
        if (!a || controller !== defenderOf(g, a)) return false;
    }
    if (f.owner === 'you' && o.owner !== ctx.controller) return false;
    if (f.owner === 'opponent' && o.owner === ctx.controller) return false;
    if (f.other && ctx.source && ctx.source.id === o.id) return false;
    if (f.tapped !== undefined && (then ? Boolean(then.tapped) : o.tapped) !== f.tapped) return false;
    if (f.token !== undefined && Boolean(o.token) !== f.token) return false;
    if (f.commander && !o.commander) return false;
    if (f.commander === false && o.commander) return false;
    if (f.anyOf && !f.anyOf.some((alt)=>matchesFilter(g, o, altZones ? {
            zone: 'battlefield',
            ...alt
        } : alt, {
            ...ctx,
            anyZone: altZones ? ctx.anyZone : true
        }, c))) return false;
    if (f.except && matchesFilter(g, o, f.except, {
        ...ctx,
        anyZone: true
    }, c)) return false;
    if (f.sourceAttachedTo && !(ctx.source?.attachedTo && ctx.source.attachedTo.id === o.id && ctx.source.attachedTo.zcc === o.zcc)) return false;
    if (f.notCombat && (f.notCombat !== 'blocking' && g.combat?.attackers[o.id] || f.notCombat !== 'attacking' && g.combat?.blockers[o.id])) return false;
    if (f.combat) {__u[626]=1;
        const attacking = Boolean(g.combat?.attackers[o.id]);
        const blocking = Boolean(g.combat?.blockers[o.id]);
        if (f.combat === 'attacking' && !attacking) return false;
        if (f.attackingAlone && Object.keys(g.combat?.attackers ?? {}).length !== 1) return false;
        if (f.combat === 'blocking' && !blocking) return false;
        if (f.combat === 'attacking_or_blocking' && !attacking && !blocking) return false;
        if (f.blockedState && (!g.combat?.blockersDone || Boolean(g.combat.attackers[o.id]?.blocked) !== (f.blockedState === 'blocked'))) return false;
        if (f.attackingYou) {__u[627]=1;
            const t = g.combat?.attackers[o.id]?.target;
            if (t?.kind !== 'player' || t.player !== ctx.controller) return false;
        }
        if (f.attackingYouOrYours) {__u[628]=1;
            const t = g.combat?.attackers[o.id]?.target;
            const pw = t?.kind === 'planeswalker' ? g.objects[t.object] : undefined;
            if (!t || (t.kind === 'player' ? t.player !== ctx.controller : !pw || pw.controller !== ctx.controller || !chars(g, pw).types.includes('Planeswalker'))) return false;
        }
        if (f.attackingOpponent) {__u[629]=1;
            const t = g.combat?.attackers[o.id]?.target;
            if (t?.kind !== 'player' || t.player === ctx.controller) return false;
        }
        if (f.attackingPlayer !== undefined || f.attackingPlayerRef) {__u[630]=1;
            const t = g.combat?.attackers[o.id]?.target;
            if (t?.kind !== 'player' || t.player !== f.attackingPlayer) return false;
        }
    }
    if (f.combatPartner && !combatPartners(g, o.id).some((id)=>g.objects[id] && matchesFilter(g, g.objects[id], f.combatPartner, {
            ...ctx,
            anyZone: false
        }))) return false;
    if (f.keywords && !f.keywords.some((k)=>c.keywords.some((x)=>keywordIs(x, k)))) return false;
    if (f.notKeywords?.some((k)=>c.keywords.some((x)=>keywordIs(x, k)))) return false;
    const counted = (k)=>typeof k.n === 'object' && k.n && ctx.source ? {
            op: k.op,
            n: staticAmount(g, k.n, ctx.source)
        } : k;
    if (f.power && !compare(c.power, counted(f.power))) return false;
    if (f.toughness && !compare(c.toughness, counted(f.toughness))) return false;
    if (f.manaValue && !compare(then ? then.mv : manaValueOf(g, o), counted(f.manaValue))) return false;
    if (f.firstCastThisTurn) {__u[631]=1;
        if (o.zone !== 'stack' || !o.cast || o.cast.copy) return false;
        const from = f.firstCastThisTurn.fromZone;
        if (from && o.cast.from !== from) return false;
        const first = casts(g).find((s)=>s.player === o.cast.by && (!from || s.from === from));
        if (first && !(first.id === o.id && (first.zcc === undefined || first.zcc === o.zcc))) return false;
    }
    if (f.combatWithSource) {__u[632]=1;
        const at = f.combatWithAttached ? hostOf(g, ctx.source) : undefined;
        const host = at ? g.objects[at.id] : undefined;
        const src = f.combatWithAttached ? host && (host.zcc === at.zcc || justLeft(g, host)?.zcc === at.zcc) ? host : undefined : ctx.source;
        const cb = g.combat;
        if (!src || !cb) return false;
        const zccOf = (x)=>x.id === src.id && x.zone !== 'battlefield' ? g.lastKnown?.[x.id]?.zcc ?? x.zcc : x.zcc;
        const blocks = (b, a)=>{__u[633]=1;
            const e = cb.blockers[b.id];
            return Boolean(e && e.zcc === zccOf(b) && (e.blocking === a.id || e.alsoBlocking?.includes(a.id)));
        };
        const blocking = blocks(o, src);
        const blocked = blocks(src, o);
        if (f.combatWithSource === 'blocking' ? !blocking : f.combatWithSource === 'blocked' ? !blocked : !blocking && !blocked) return false;
    }
    if (f.statIsChosenNumber) {__u[634]=1;
        const n = chosenFor(g, ctx.source)?.number;
        if (n === undefined || manaValueOf(g, o) !== n && !(c.types.includes('Creature') && (c.power === n || c.toughness === n))) return false;
    }
    if (f.manaValueAtMostControllersGraveyard && manaValueOf(g, o) > (g.zones.graveyard[o.controller]?.length ?? 0)) return false;
    if (f.manaValueParity && manaValueOf(g, o) % 2 !== (f.manaValueParity === 'even' ? 0 : 1)) return false;
    if (f.damagedThisTurn && o.damagedTurn !== g.turn) return false;
    const renamed = c.name !== faceOf(g, o).name;
    if (f.name && (renamed ? c.name !== f.name : !(g.cards[o.card]?.faces.some((x)=>x.name === f.name) || g.cards[o.card]?.name === f.name))) return false;
    if (f.notName && (g.cards[o.card]?.faces.some((x)=>x.name === f.notName) || g.cards[o.card]?.name === f.notName)) return false;
    if (f.manaCostIs && !f.manaCostIs.includes(faceOf(g, o).manaCost)) return false;
    const counters = then ? then.counters ?? {} : o.counters;
    if (f.counter && !(f.counter === 'any' ? Object.values(counters).some((n)=>n > 0) : (counters[f.counter] ?? 0) > 0)) return false;
    if (f.notCounter && (f.notCounter === 'any' ? Object.values(counters).some((n)=>n > 0) : (counters[f.notCounter] ?? 0) > 0)) return false;
    if (f.powerBelowSource && (!ctx.source || c.power >= chars(g, ctx.source).power)) return false;
    if (f.powerAboveSource && (!ctx.source || c.power <= chars(g, ctx.source).power)) return false;
    if (f.powerAboveBase && !(c.power > (c.basePower ?? c.power))) return false;
    if (f.toughnessAbovePower && !(c.toughness > c.power)) return false;
    if (f.totalPT && !(f.totalPT.op === 'le' ? c.power + c.toughness <= f.totalPT.n : c.power + c.toughness >= f.totalPT.n)) return false;
    if (f.faceDown !== undefined && Boolean(then ? then.faceDown : o.faceDown) !== f.faceDown) return false;
    if (f.xInCost !== undefined && faceOf(g, o).manaCost.includes('{X}') !== f.xInCost) return false;
    if (f.manaAbility !== undefined) {__u[635]=1;
        const abilities = o.zone === 'battlefield' ? [
            ...lostAbilities(g).has(o.id) ? [] : faceOf(g, o).abilities.filter((a)=>gateOpen(g, o, a)),
            ...keywordAbilities(c.keywords)
        ] : printedAbilities(faceOf(g, o));
        if (abilities.some((a)=>a.kind === 'activated' && Boolean(a.mana)) !== f.manaAbility) return false;
    }
    if (f.exiledWithSource && !(o.zone === 'exile' && ctx.source && o.exiledBy?.id === ctx.source.id && o.exiledBy.zcc === battlefieldZcc(g, ctx.source))) return false;
    if (f.sharesCardTypeWithExiled) {__u[636]=1;
        const src = ctx.source;
        const exiled = src ? g.zones.exile.filter((id)=>g.objects[id].exiledBy?.id === src.id && g.objects[id].exiledBy.zcc === battlefieldZcc(g, src)) : [];
        if (!exiled.some((id)=>chars(g, g.objects[id]).types.some((t)=>c.types.includes(t)))) return false;
    }
    if (f.powerAboveOthers && g.zones.battlefield.some((id)=>id !== o.id && chars(g, g.objects[id]).types.includes('Creature') && chars(g, g.objects[id]).power >= c.power)) return false;
    if (f.modified && !(then ? then.modified : isModified(g, o))) return false;
    if (f.attached && !(o.attachedTo && g.objects[o.attachedTo.id]?.zcc === o.attachedTo.zcc)) return false;
    if (f.enchanted !== undefined) {__u[637]=1;
        const enchanted = g.zones.battlefield.some((id)=>{__u[638]=1;
            const a = g.objects[id];
            return a.attachedTo?.id === o.id && a.attachedTo.zcc === o.zcc && chars(g, a).subtypes.includes('Aura');
        });
        if (enchanted !== f.enchanted) return false;
    }
    if (f.equipped && !g.zones.battlefield.some((id)=>{__u[639]=1;
        const a = g.objects[id];
        return a.attachedTo?.id === o.id && a.attachedTo.zcc === o.zcc && chars(g, a).subtypes.includes('Equipment');
    })) return false;
    if (f.withAttached && !g.zones.battlefield.some((id)=>{__u[640]=1;
        const a = g.objects[id];
        return a.attachedTo?.id === o.id && a.attachedTo.zcc === o.zcc && matchesFilter(g, a, f.withAttached, {
            ...ctx,
            anyZone: false
        });
    })) return false;
    if (f.attachedToObject && (o.attachedTo?.id !== f.attachedToObject.id || o.attachedTo.zcc !== f.attachedToObject.zcc)) return false;
    if ((f.attachedToPlayerRef || f.attachedToPlayerId !== undefined) && (f.attachedToPlayerId === undefined || o.attachedToPlayer !== f.attachedToPlayerId)) return false;
    if (f.attachedTo === 'affected') return false;
    if (f.attachedTo) {__u[641]=1;
        const host = f.attachedTo === 'self' ? ctx.source : ctx.source?.attachedTo ? g.objects[ctx.source.attachedTo.id] : undefined;
        if (!host || o.attachedTo?.id !== host.id || o.attachedTo.zcc !== host.zcc) return false;
    }
    if (f.attachedToType) {__u[642]=1;
        const host = o.attachedTo ? g.objects[o.attachedTo.id] : undefined;
        if (!host || host.zcc !== o.attachedTo.zcc || host.zone !== 'battlefield' || !chars(g, host).types.includes(f.attachedToType)) return false;
    }
    if (f.attachedToSource && !(ctx.source?.attachedTo?.id === o.id && ctx.source.attachedTo.zcc === o.zcc)) return false;
    if (f.sharesColorWithSource) {__u[643]=1;
        const theirs = ctx.source ? chars(g, ctx.source).colors : [];
        if (!c.colors.some((x)=>theirs.includes(x))) return false;
    }
    const chosen = f.chosenType || f.notChosenType || f.chosenColor || f.chosenName ? chosenFor(g, ctx.source) : undefined;
    if (f.chosenType && !(chosen?.cardType ? c.types.includes(chosen.cardType) : chosen?.creatureType && c.subtypes.includes(chosen.creatureType))) return false;
    if (f.notChosenType && chosen?.creatureType && c.subtypes.includes(chosen.creatureType)) return false;
    if (f.enteredThisTurn && !(o.zone === 'battlefield' && Object.values(g.turnLog.entered ?? {}).some((ids)=>ids.includes(o.id)))) return false;
    if (f.enteredThisTurn === false && Object.values(g.turnLog.entered ?? {}).some((ids)=>ids.includes(o.id))) return false;
    if (f.enteredUnderYou && !(o.zone === 'battlefield' && (g.turnLog.entered?.[ctx.controller] ?? []).includes(o.id))) return false;
    if (f.sharesTypeWithCommander && !sharesTypeWithCommander(g, c, ctx.controller)) return false;
    if (f.enchantedByYou && !g.zones.battlefield.some((id)=>{__u[644]=1;
        const a = g.objects[id];
        return a.attachedTo?.id === o.id && a.attachedTo.zcc === o.zcc && a.controller === ctx.controller && chars(g, a).subtypes.includes('Aura');
    })) return false;
    if (f.sharesCreatureTypeWith && !f.sharesCreatureTypes) {__u[645]=1;
        if (f.sharesCreatureTypeWith.ref !== 'self' || !ctx.source) return false;
        const theirs = creatureTypesOf(chars(g, ctx.source));
        if (!creatureTypesOf(c).some((t)=>theirs.includes(t))) return false;
    }
    if (f.sharesCreatureTypes && !creatureTypesOf(c).some((t)=>f.sharesCreatureTypes.includes(t))) return false;
    if (f.sameName !== undefined && nameOf(g, o) !== f.sameName) return false;
    if (f.sameNameAs && f.sameName === undefined) return false;
    if (f.radianceOf && !(f.radiance && (f.radiance.id === o.id || c.colors.some((x)=>f.radiance.colors.includes(x))))) return false;
    if (f.differentName !== undefined && nameOf(g, o) === f.differentName) return false;
    if (f.otherThan && f.notObject === undefined) {__u[646]=1;
        const than = f.otherThan.ref;
        const id = than === 'self' ? ctx.source?.id : than === 'attached' ? hostOf(g, ctx.source)?.id ?? '' : undefined;
        if (id === undefined || id === o.id) return false;
    }
    if (f.notObject !== undefined && (typeof f.notObject === 'string' ? f.notObject === o.id : f.notObject.includes(o.id))) return false;
    if (f.among && !f.among.includes(o.id)) return false;
    if (f.chosenColor && !(chosen?.color && c.colors.includes(chosen.color))) return false;
    if (f.chosenName && !(chosen?.cardName && g.cards[(o.copyOf ?? o).card]?.faces.some((x)=>x.name === chosen.cardName) && !o.faceDown)) return false;
    return true;
}
const BASIC_LAND_MANA = {
    Plains: 'W',
    Island: 'U',
    Swamp: 'B',
    Mountain: 'R',
    Forest: 'G'
};
function intrinsicManaAbility(color) {__u[647]=1;
    return {
        kind: 'activated',
        text: `{T}: Add {${color}}.`,
        cost: {
            tap: true
        },
        effects: [
            {
                type: 'add_mana',
                options: [
                    [
                        color
                    ]
                ]
            }
        ],
        mana: true
    };
}
export function manaAbilities(g, o) {__u[648]=1;
    return onceOf(g, o, 'mana', ()=>{__u[649]=1;
        if (stable?.g !== g || !asPrinted(g, o)) return manaAbilitiesNow(g, o);
        const { mana } = indexOf(faceOf(g, o));
        let kept = mana.get(o.zone);
        if (!kept) mana.set(o.zone, kept = manaAbilitiesNow(g, o));
        return kept;
    });
}
function manaAbilitiesNow(g, o) {__u[650]=1;
    if (o.zone === 'battlefield' && anyCantActivate(g) && hasRule(g, o, 'cant_activate')) return [];
    const face = faceOf(g, o);
    const out = [];
    const lost = o.zone === 'battlefield' ? lostSets(g) : {
        ids: NONE,
        retyped: NONE
    };
    const gone = lost.ids.has(o.id);
    const retyped = lost.retyped.has(o.id);
    const landNow = face.types.includes('Land') || o.zone === 'battlefield' && anyAddsLandTypes(g) && chars(g, o).types.includes('Land');
    if (o.zone === 'battlefield' && (retyped || !gone && landNow)) {__u[651]=1;
        for (const sub of retyped || o.zone === 'battlefield' && anyAddsLandTypes(g) ? chars(g, o).subtypes : face.subtypes){__u[652]=1;
            const color = BASIC_LAND_MANA[sub];
            if (color) out.push(intrinsicManaAbility(color));
        }
    }
    const here = (a)=>(a.zone ?? 'battlefield') === o.zone;
    if (!gone) {__u[653]=1;
        for (const a of face.abilities)if (a.kind === 'activated' && a.mana && here(a) && gateOpen(g, o, a)) out.push(a);
    }
    if (o.zone === 'battlefield' && anyGrantedMana(g)) {__u[654]=1;
        for (const a of keywordAbilities(chars(g, o).keywords))if (a.kind === 'activated' && a.mana) out.push(a);
    }
    const dearer = o.zone === 'battlefield' && !gone ? printedStatics(face, 'mana_ability_cost') : NO_STATICS;
    if (dearer.length) return out.map((a)=>({
            ...a,
            cost: {
                ...a.cost,
                other: [
                    ...a.cost.other ?? [],
                    ...dearer.map((s)=>({
                            type: 'pay_life',
                            amount: Number(s.effect.life)
                        }))
                ]
            }
        }));
    return out;
}
const grantsMana = (kws)=>Boolean(kws?.some((k)=>k.abilities?.some((a)=>a.kind === 'activated' && a.mana)));
let grantedManaMemo = null;
let addsLandTypesMemo = null;
const BASIC_TYPES = [
    'Plains',
    'Island',
    'Swamp',
    'Mountain',
    'Forest'
];
function anyAddsLandTypes(g) {__u[655]=1;
    if (!g.effects.length && !inGame(g, 'continuous:land types')) return false;
    if (addsLandTypesMemo?.g === g) return addsLandTypesMemo.v;
    const adds = (subs)=>Boolean(subs?.some((s)=>BASIC_TYPES.includes(s)));
    let v = g.effects.some((e)=>{__u[656]=1;
        const t = e;
        return Boolean(t.retainTypes) && adds(t.subtypes);
    });
    v ||= staticsOf(g, 'continuous').some(([o, a])=>adds(a.effect.addTypes?.subtypes) || Boolean(a.effect.addTypes?.chosenType && o.chosen?.landType));
    if (charsDepth > 0) addsLandTypesMemo = {
        g,
        v
    };
    return v;
}
let cantActivateMemo = null;
function anyCantActivate(g) {__u[657]=1;
    if (!g.effects.length && !inGame(g, 'continuous:cant_activate')) return false;
    if (cantActivateMemo?.g === g) return cantActivateMemo.v;
    let v = g.effects.some((e)=>e.rules?.includes('cant_activate'));
    v ||= staticsOf(g, 'continuous').some(([, a])=>Boolean(a.effect.rules?.includes('cant_activate')));
    if (charsDepth > 0) cantActivateMemo = {
        g,
        v
    };
    return v;
}
let manaTriggerMemo = null;
export function anyManaTriggers(g) {__u[658]=1;
    if (manaTriggerMemo?.g === g) return manaTriggerMemo.v;
    const v = Boolean(g.manaTriggers?.some((f)=>f.turn === g.turn)) || triggersOf(g, 'tapped_for_mana').some(([o])=>o.zone === 'battlefield');
    if (charsDepth > 0) manaTriggerMemo = {
        g,
        v
    };
    return v;
}
function anyGrantedMana(g) {__u[659]=1;
    if (!g.effects.length && !inGame(g, 'continuous:mana')) return false;
    if (grantedManaMemo?.g === g) return grantedManaMemo.v;
    let v = g.effects.some((e)=>grantsMana(e.keywords));
    const lends = (e)=>grantsMana(e.keywords) || e.abilitiesOf !== undefined && e.except !== 'mana';
    v ||= staticsOf(g, 'continuous').some(([, a])=>lends(a.effect));
    if (charsDepth > 0) grantedManaMemo = {
        g,
        v
    };
    return v;
}
export function canUseTapAbilities(g, o) {__u[660]=1;
    if (!hasType(g, o, 'Creature')) return true;
    return !o.sick || hasKeyword(g, o, 'haste');
}
export function canActivateTapAbilities(g, o) {__u[661]=1;
    if (canUseTapAbilities(g, o)) return true;
    return staticsOf(g, 'player_rule').some(([src, a])=>a.effect.rule === 'abilities_haste' && src.controller === o.controller && src.zone === 'battlefield' && staticConditionHolds(g, a.effect, src));
}
const COLOR_NAMES = {
    W: 'white',
    U: 'blue',
    B: 'black',
    R: 'red',
    G: 'green'
};
export function lkiStats(g, o) {__u[662]=1;
    const c = chars(g, o);
    const creatureTypes = c.types.includes('Creature') || c.keywords.some((k)=>k.id === 'changeling') ? creatureTypesOf(c) : [];
    return {
        power: c.power,
        toughness: c.toughness,
        mana_value: manaValueOf(g, o),
        types: [
            ...c.types
        ],
        subtypes: [
            ...c.subtypes
        ],
        supertypes: [
            ...c.supertypes
        ],
        colors: [
            ...c.colors
        ],
        ...o.token ? {
            token: true
        } : {},
        ...creatureTypes.length ? {
            creatureTypes: [
                ...creatureTypes
            ]
        } : {}
    };
}
const SPELL_CONDITIONS = new Set();
export function protectionQualities(g, o) {__u[663]=1;
    return chars(g, o).keywords.filter((k)=>k.id === 'protection' && k.text).flatMap((k)=>splitQualities(k.text));
}
export function bindQualityKeywords(keywords, bind) {__u[664]=1;
    if (!keywords.some((k)=>(k.id === 'protection' || k.id === 'hexproof_from') && k.text || k.id === 'untargetable_by_opponents' || k.id === 'untargetable' && k.opponents)) return keywords;
    return keywords.flatMap((k)=>{__u[665]=1;
        if (k.id === 'untargetable_by_opponents' || k.id === 'untargetable' && k.opponents) return [
            {
                ...k,
                you: bind.you
            }
        ];
        if (k.id !== 'protection' && k.id !== 'hexproof_from' || !k.text) return [
            k
        ];
        let ok = true;
        const parts = splitQualities(k.text).map((q)=>{__u[666]=1;
            const r = readQuality(q);
            if (r?.kind === 'chosen_color' || r?.kind === 'choice') {__u[667]=1;
                if (!bind.color) ok = false;
                return bind.color === 'colorless' || bind.color === 'artifacts' ? bind.color : COLOR_NAMES[bind.color] ?? q;
            }
            if (r?.kind === 'type_choice') {__u[668]=1;
                if (!bind.cardType) ok = false;
                return bind.cardType ?? q;
            }
            if (r?.kind === 'chosen_card_type') {__u[669]=1;
                const plural = bind.chosenCardType ? cardTypePlural(bind.chosenCardType) : undefined;
                if (!plural) ok = false;
                return plural ?? q;
            }
            if (r?.kind === 'objects' && r.match.chosenType) {__u[670]=1;
                if (!bind.creatureType) ok = false;
                return `${bind.creatureType ?? ''} creatures`.toLowerCase();
            }
            return q;
        });
        return ok ? [
            {
                ...k,
                text: parts.join(' and from '),
                you: bind.you,
                ...bind.grantedBy ? {
                    grantedBy: bind.grantedBy
                } : {}
            }
        ] : [];
    });
}
export function sourceHasQuality(g, holder, source, q, you, byAbility = false) {__u[671]=1;
    const r = readQuality(q);
    if (!r) return false;
    const c = chars(g, source);
    const colorIn = (colors)=>[
            ...colors
        ].some((x)=>c.colors.includes(x));
    switch(r.kind){
        case 'everything':__u[672]=1;
            return true;
        case 'color':__u[673]=1;
            return c.colors.includes(r.color);
        case 'colored':__u[674]=1;
            return c.colors.length > 0;
        case 'multicolored':__u[675]=1;
            return c.colors.length > 1;
        case 'monocolored':__u[676]=1;
            return c.colors.length === 1;
        case 'colorless':__u[677]=1;
            return c.colors.length === 0;
        case 'chosen_color':__u[678]=1;
            return Boolean(holder.chosen?.color && c.colors.includes(holder.chosen.color));
        case 'choice':__u[679]=1;
        case 'type_choice':__u[680]=1;
            return false;
        case 'mana_value':__u[681]=1;
            {__u[682]=1;
                const mv = manaValueOf(g, source);
                return r.cmp === 'lte' ? mv <= r.n : r.cmp === 'gte' ? mv >= r.n : mv === r.n;
            }
        case 'opponents':__u[683]=1;
            return source.controller !== you;
        case 'abilities':__u[684]=1;
            return byAbility;
        case 'chosen_player':__u[685]=1;
            return Boolean(holder.chosen?.player) && source.controller === holder.chosen.player;
        case 'chosen_card_type':__u[686]=1;
            return Boolean(holder.chosen?.cardType) && c.types.includes(holder.chosen.cardType);
        case 'chosen_name':__u[687]=1;
            {__u[688]=1;
                const n = holder.chosen?.cardName;
                if (!n || source.faceDown && (source.zone === 'battlefield' || source.zone === 'stack')) return false;
                return c.name !== faceOf(g, source).name ? c.name === n : Boolean(g.cards[source.card]?.faces.some((x)=>x.name === n) || g.cards[source.card]?.name === n);
            }
        case 'its_colors':__u[689]=1;
            return colorIn(chars(g, holder).colors);
        case 'colors_among_yours':__u[690]=1;
            return colorIn(new Set(g.zones.battlefield.filter((id)=>g.objects[id].controller === you).flatMap((id)=>chars(g, g.objects[id]).colors)));
        case 'mana_values_among_yours':__u[691]=1;
            {__u[692]=1;
                const mvs = g.zones.battlefield.filter((id)=>g.objects[id].controller === you && (!r.type || chars(g, g.objects[id]).types.includes(r.type))).map((id)=>manaValueOf(g, g.objects[id]));
                return mvs.includes(manaValueOf(g, source));
            }
        case 'outside_identity':__u[693]=1;
            {__u[694]=1;
                const commanders = Object.values(g.objects).filter((o)=>o.commander && o.owner === you);
                if (!commanders.length) return false;
                const identity = new Set(commanders.flatMap((o)=>g.cards[o.card]?.colorIdentity ?? []));
                return c.colors.some((x)=>!identity.has(x));
            }
        case 'objects':__u[695]=1;
            {__u[696]=1;
                const m = r.match;
                if (m.types && !m.types.every((t)=>c.types.includes(t))) return false;
                const creatureTypes = (x)=>c.keywords.some((k)=>k.id === 'changeling') && isCreatureType(x) || c.subtypes.includes(x);
                if (m.subtype && !creatureTypes(m.subtype)) return false;
                if (m.notSubtype && creatureTypes(m.notSubtype)) return false;
                if (m.chosenType && !(holder.chosen?.creatureType && creatureTypes(holder.chosen.creatureType))) return false;
                if (m.supertype && !c.supertypes.includes(m.supertype)) return false;
                if (m.color && !c.colors.includes(m.color)) return false;
                if (m.colored && !c.colors.length) return false;
                if (m.opponents && source.controller === you) return false;
                if (m.spell && source.zone !== 'stack') return false;
                if (m.counter && !(source.zone === 'battlefield' && (source.counters[m.counter] ?? 0) > 0)) return false;
                if (m.ringBearer && !isRingBearer(source)) return false;
                return true;
            }
    default:__u[697]=1;}
}
function hasQualityKeyword(g, o, id, source, keep, byAbility = false) {__u[698]=1;
    return chars(g, o).keywords.some((k)=>k.id === id && k.text && !keep?.(k) && splitQualities(k.text).some((q)=>sourceHasQuality(g, o, source, q, k.you ?? o.controller, byAbility)));
}
export function hasProtectionFrom(g, o, source) {__u[699]=1;
    return hasQualityKeyword(g, o, 'protection', source);
}
export function protectedFromAttachment(g, o, attachment) {__u[700]=1;
    const aura = faceOf(g, attachment).subtypes.includes('Aura');
    return hasQualityKeyword(g, o, 'protection', attachment, (k)=>aura && (k.keeps === 'auras' || k.keeps === 'source' && k.grantedBy === attachment.id));
}
export function hasHexproofFrom(g, o, source, byAbility) {__u[701]=1;
    return hasQualityKeyword(g, o, 'hexproof_from', source, undefined, byAbility);
}

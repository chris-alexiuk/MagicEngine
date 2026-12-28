import { freeze } from './clone.js';
import { isRoom, roomFace } from './rooms.js';
import { faceDownFace } from './face-down.js';
import { RulesError } from './types.js';
import { replaced } from './instead.js';
import { DRAW_RULES, drawerPrefers } from './instead-draws.js';
import { MADNESS, MOVE_RULES, moveChooser, moveQuestion } from './instead-moves.js';
import { onEnterBattlefield } from './registry.js';
import { chars, isModified, matchesFilter, objectAbilities } from './characteristics.js';
import { copiable } from './copies.js';
import { addLore } from './sagas.js';
import { counterBlocked, replaceQuantity } from './quantities.js';
import { playerRule } from './player-rules.js';
import { stickeredName } from './stickers.js';
import { canAttach, canEnchantPlayer } from './permanents.js';
export function obj(g, id) {__u[3363]=1;
    const o = g.objects[id];
    if (!o) throw new RulesError(`no such object ${id}`);
    return o;
}
export function faceOf(g, o) {__u[3364]=1;
    return o.textBox === undefined ? ownFace(g, o) : withText(g, ownFace(g, o), o.textBox);
}
const EMPTY_BOX = {};
const REWRITTEN = new WeakMap();
export function withText(g, face, box) {__u[3365]=1;
    if (box === undefined) return face;
    const text = box && g.cards[box.card]?.faces[box.face] || EMPTY_BOX;
    let kept = REWRITTEN.get(face);
    if (!kept) REWRITTEN.set(face, kept = new WeakMap());
    let out = kept.get(text);
    if (!out) {__u[3366]=1;
        const { manualKeywords: _own, ...rest } = face;
        out = {
            ...rest,
            oracle: text.oracle ?? '',
            abilities: text.abilities ?? [],
            keywords: text.keywords ?? [],
            unparsed: text.unparsed ?? [],
            ...text.manualKeywords ? {
                manualKeywords: text.manualKeywords
            } : {}
        };
        kept.set(text, Object.freeze(out));
    }
    return out;
}
function ownFace(g, o) {__u[3367]=1;
    if (o.faceDown && (o.zone === 'battlefield' || o.zone === 'stack')) return faceDownFace(o);
    const at = o.copyOf ?? o;
    const def = g.cards[at.card];
    if (!def) throw new RulesError(`no card definition for ${at.card}`);
    if (o.unlocked && o.zone === 'battlefield' && !o.copyOf) return roomFace(def, o.unlocked);
    if (o.fused && o.zone === 'stack' && !o.copyOf) return fusedFace(def);
    const face = def.faces[at.face] ?? def.faces[0];
    if (o.prototyped && !o.copyOf && (o.zone === 'battlefield' || o.zone === 'stack')) return prototypedFace(face);
    return o.bestowed && (o.zone === 'battlefield' || o.zone === 'stack') ? bestowedFace(face) : face;
}
const FUSED = new WeakMap();
export function fusedFace(def) {__u[3368]=1;
    let out = FUSED.get(def);
    if (!out) {__u[3369]=1;
        const [l, r] = [
            def.faces[0],
            def.faces[1] ?? def.faces[0]
        ];
        const union = (a, b)=>[
                ...new Set([
                    ...a,
                    ...b
                ])
            ];
        out = {
            ...l,
            name: `${l.name} // ${r.name}`,
            manaCost: `${l.manaCost}${r.manaCost}`,
            typeLine: l.typeLine === r.typeLine ? l.typeLine : `${l.typeLine} // ${r.typeLine}`,
            supertypes: union(l.supertypes, r.supertypes),
            types: union(l.types, r.types),
            subtypes: union(l.subtypes, r.subtypes),
            oracle: `${l.oracle}\n${r.oracle}`,
            colors: union(l.colors, r.colors),
            keywords: union(l.keywords, r.keywords),
            abilities: [
                ...l.abilities,
                ...r.abilities
            ],
            unparsed: [
                ...l.unparsed,
                ...r.unparsed
            ],
            ...l.manualKeywords || r.manualKeywords ? {
                manualKeywords: [
                    ...l.manualKeywords ?? [],
                    ...r.manualKeywords ?? []
                ]
            } : {}
        };
        FUSED.set(def, out);
    }
    return out;
}
const PROTOTYPED = new WeakMap();
export function prototypedFace(face) {__u[3370]=1;
    let out = PROTOTYPED.get(face);
    if (!out) {__u[3371]=1;
        const opt = face.abilities.flatMap((a)=>a.kind === 'static' && a.effect.type === 'cast_option' && a.effect.prototype ? [
                a.effect
            ] : [])[0];
        if (!opt) return face;
        const manaCost = String(opt.cost.mana ?? '');
        const symbols = manaCost.match(/\{[^}]+\}/g) ?? [];
        const colors = [
            'W',
            'U',
            'B',
            'R',
            'G'
        ].filter((c)=>symbols.some((s)=>s.includes(c)));
        out = {
            ...face,
            manaCost,
            power: opt.prototype.power,
            toughness: opt.prototype.toughness,
            colors: colors.length ? [
                ...colors
            ] : face.colors
        };
        PROTOTYPED.set(face, out);
    }
    return out;
}
const BESTOWED = new WeakMap();
export function bestowedFace(face) {__u[3372]=1;
    let out = BESTOWED.get(face);
    if (!out) {__u[3373]=1;
        const { power: _p, toughness: _t, ...rest } = face;
        out = {
            ...rest,
            types: face.types.filter((t)=>t !== 'Creature'),
            subtypes: [
                'Aura'
            ],
            keywords: [
                ...face.keywords,
                {
                    id: 'enchant',
                    text: 'creature',
                    filter: {
                        types: [
                            'Creature'
                        ]
                    }
                }
            ]
        };
        BESTOWED.set(face, out);
    }
    return out;
}
export function addCard(g, key, def) {__u[3374]=1;
    g.cards = {
        ...g.cards,
        [key]: freeze(def)
    };
}
export function abilitySources(g) {__u[3375]=1;
    const emblems = g.zones.command.filter((id)=>g.objects[id]?.emblem);
    return emblems.length ? [
        ...g.zones.battlefield,
        ...emblems
    ] : g.zones.battlefield;
}
export function manaValueOf(g, o) {__u[3376]=1;
    if (o.faceDown && (o.zone === 'battlefield' || o.zone === 'stack')) return 0;
    const base = printedManaValue(g, o);
    if (o.zone === 'stack') {__u[3377]=1;
        const entry = g.stack.find((s)=>s.kind === 'spell' && s.object === o.id);
        const xs = entry?.x ? (faceOf(g, o).manaCost.match(/\{X\}/g) ?? []).length : 0;
        if (xs) return base + xs * entry.x;
    }
    return base;
}
function printedManaValue(g, o) {__u[3378]=1;
    if ((o.prototyped || o.unlocked) && !o.copyOf && (o.zone === 'battlefield' || o.zone === 'stack')) return costManaValue(faceOf(g, o).manaCost);
    const def = g.cards[(o.copyOf ?? o).card];
    if (o.copyOf && def?.layout === 'meld' && o.copyOf.card.startsWith('meld:')) return 0;
    if (o.fused && o.zone === 'stack' && def && !o.copyOf) return costManaValue(fusedFace(def).manaCost);
    if (def && !o.copyOf && def.faces.length > 1 && (o.zone === 'stack' && [
        'split',
        'adventure',
        'modal_dfc'
    ].includes(def.layout) || o.zone === 'battlefield' && def.layout === 'modal_dfc')) {__u[3379]=1;
        return costManaValue(faceOf(g, o).manaCost);
    }
    return def?.cmc ?? 0;
}
export function costManaValue(cost) {__u[3380]=1;
    let n = 0;
    for (const m of cost.matchAll(/\{([^}]+)\}/g)){__u[3381]=1;
        const s = m[1];
        if (/^\d+$/.test(s)) n += Number(s);
        else if (/^2\//.test(s)) n += 2;
        else if (s !== 'X' && s !== 'Y' && s !== 'Z') n += 1;
    }
    return n;
}
export function nameOf(g, o) {__u[3382]=1;
    const { name } = faceOf(g, o);
    return o.stickers?.length ? stickeredName(name, o.stickers) : name;
}
const HIDDEN_ZONES = new Set([
    'library',
    'hand'
]);
export function zoneList(g, zone, owner) {__u[3383]=1;
    switch(zone){
        case 'library':__u[3384]=1;
        case 'hand':__u[3385]=1;
        case 'graveyard':__u[3386]=1;
            return g.zones[zone][owner] ??= [];
        case 'battlefield':__u[3387]=1;
        case 'exile':__u[3388]=1;
        case 'command':__u[3389]=1;
            return g.zones[zone];
        case 'stack':__u[3390]=1;
            throw new RulesError('the stack holds entries, not a plain object list');
    default:__u[3391]=1;}
}
export function livePlayers(g) {__u[3392]=1;
    return g.order.filter((p)=>!g.players[p].lost);
}
export function nextPlayer(g, after) {__u[3393]=1;
    const live = livePlayers(g);
    const idx = g.order.indexOf(after);
    for(let i = 1; i <= g.order.length; i++){__u[3394]=1;
        const p = g.order[(idx + i) % g.order.length];
        if (live.includes(p)) return p;
    }
    return after;
}
function removeFromCurrentZone(g, o) {__u[3395]=1;
    if (o.zone === 'stack') {__u[3396]=1;
        g.stack = g.stack.filter((e)=>!(e.kind === 'spell' && e.object === o.id));
        return;
    }
    const list = zoneList(g, o.zone, o.owner);
    const i = list.indexOf(o.id);
    if (i >= 0) list.splice(i, 1);
}
export function moveObject(g, id, to, events, opts = {}) {__u[3397]=1;
    const settled = settleMove(g, id, to, opts);
    return settled ? makeMove(g, settled, events) : undefined;
}
let alongside;
export const entersAlongside = (id)=>alongside?.has(id) ?? false;
export function moveTogether(g, moves, events) {__u[3398]=1;
    const settled = moves.map((planned)=>({
            planned,
            move: settleMove(g, planned.id, planned.to, planned.opts ?? {})
        }));
    const was = alongside;
    alongside = new Set(settled.filter(({ move })=>move && move.move.to === 'battlefield' && move.from !== 'battlefield').map(({ planned })=>planned.id));
    try {__u[3399]=1;
        for (const { planned, move } of settled){__u[3400]=1;
            if (!move || move.o.zone !== move.from) {__u[3401]=1;
                planned.then?.(undefined);
                continue;
            }
            planned.before?.();
            const made = makeMove(g, move, events);
            planned.then?.(made);
        }
    } finally{__u[3402]=1;
        alongside = was;
    }
}
function settleMove(g, id, to, opts) {__u[3403]=1;
    const o = obj(g, id);
    const from = o.zone;
    if (o.token && from !== 'battlefield' && from !== 'stack') return undefined;
    const auraHosts = to === 'battlefield' && from !== 'stack' && from !== 'battlefield' && !opts.faceDown && !opts.attached ? hostsForEnteringAura(g, o, opts.controller ?? o.controller, opts.face ?? 0) : undefined;
    if (auraHosts && !auraHosts.hosts.length && !auraHosts.players.length) return undefined;
    const meld = from === 'battlefield' ? o.melded : undefined;
    if (to === 'battlefield' && (from === 'graveyard' || from === 'library') && enteringBanned(g, o, from)) return undefined;
    const asked = {
        kind: 'move',
        object: o,
        from,
        to,
        ...opts.position !== undefined ? {
            position: opts.position
        } : {},
        ...opts.discard ? {
            discard: true
        } : {},
        also: []
    };
    const move = replaced(g, asked, MOVE_RULES, {
        by: moveChooser(asked),
        about: ()=>moveQuestion(g, asked)
    }) ?? asked;
    if (move.position !== opts.position) {__u[3404]=1;
        const { position: _was, ...rest } = opts;
        opts = {
            ...rest,
            ...move.position !== undefined ? {
                position: move.position
            } : {}
        };
    }
    return {
        o,
        from,
        opts,
        move,
        auraHosts,
        meld
    };
}
function makeMove(g, settled, events) {__u[3405]=1;
    const { o, from, opts, move, auraHosts, meld } = settled;
    const id = o.id;
    const to = move.to;
    delete o.exileOnLeave;
    delete o.becameAura;
    const controllerBefore = o.controller;
    const countersBefore = from === 'battlefield' ? {
        ...o.counters
    } : undefined;
    if (from === 'battlefield') {__u[3406]=1;
        const c = chars(g, o);
        const printedKws = faceOf(g, o).keywords;
        const granted = c.keywords.filter((k)=>!printedKws.includes(k)).flatMap((k)=>(k.abilities ?? []).filter((a)=>a.kind === 'triggered'));
        (g.lastKnown ??= {})[id] = {
            zcc: o.zcc,
            power: c.power,
            toughness: c.toughness,
            mv: manaValueOf(g, o),
            ...c.name !== g.cards[o.card]?.faces[0]?.name ? {
                name: c.name
            } : {},
            ...o.tapped ? {
                tapped: true
            } : {},
            controller: o.controller,
            ...o.owner !== o.controller ? {
                owner: o.owner
            } : {},
            ...Object.keys(o.counters).length ? {
                counters: {
                    ...o.counters
                }
            } : {},
            ...isModified(g, o) ? {
                modified: true
            } : {},
            ...attachmentKinds(g, o),
            types: [
                ...c.types
            ],
            subtypes: [
                ...c.subtypes
            ],
            ...c.supertypes.length ? {
                supertypes: [
                    ...c.supertypes
                ]
            } : {},
            ...c.colors.length ? {
                colors: [
                    ...c.colors
                ]
            } : {},
            ...c.keywords.length ? {
                keywords: [
                    ...new Set(c.keywords.map((k)=>k.id))
                ]
            } : {},
            ...o.attachedToPlayer ? {
                enchantedPlayer: o.attachedToPlayer
            } : {},
            ...o.attachedTo ? {
                attachedTo: {
                    ...o.attachedTo
                }
            } : {},
            ...o.copyOf ? {
                copyOf: o.copyOf
            } : {},
            copy: copiable(o),
            ...o.textBox !== undefined ? {
                textBox: o.textBox
            } : {},
            ...granted.length ? {
                granted
            } : {},
            ...o.faceDown ? {
                faceDown: o.faceDown
            } : {},
            ...o.chosen ? {
                chosen: {
                    ...o.chosen
                }
            } : {},
            ...o.cast ? {
                cast: o.cast
            } : {}
        };
    }
    if (g.resolving) {__u[3407]=1;
        const r = g.resolving;
        (r.moves ??= []).push({
            id,
            effect: String(r.effects[r.index]?.type ?? ''),
            from,
            to,
            types: from === 'battlefield' ? [
                ...g.lastKnown?.[id]?.types ?? []
            ] : [
                ...chars(g, o).types
            ],
            subtypes: from === 'battlefield' ? [
                ...g.lastKnown?.[id]?.subtypes ?? []
            ] : [
                ...chars(g, o).subtypes
            ],
            controller: o.controller,
            ...o.token ? {
                token: true
            } : {},
            ...from === 'stack' ? {
                mv: manaValueOf(g, o)
            } : {}
        });
    }
    const castInfo = from === 'stack' && to === 'battlefield' ? o.cast : undefined;
    const faceBefore = o.face;
    removeFromCurrentZone(g, o);
    o.zone = to;
    o.zcc++;
    if (o.commander && !o.token && (to === 'graveyard' || to === 'exile')) (g.commanderReturns ??= []).push({
        id,
        zcc: o.zcc
    });
    if (from === 'stack' && to === 'battlefield') {__u[3408]=1;
        for (const e of g.effects)for (const r of e.objects)if (r.id === id && r.zcc === o.zcc - 1) r.zcc = o.zcc;
    }
    o.tapped = false;
    o.damage = 0;
    o.counters = {};
    delete o.counterStamps;
    o.sick = to === 'battlefield';
    o.timestamp = ++g.clock;
    if (to === 'battlefield') o.arrived = o.timestamp;
    delete o.loyaltyActivatedTurn;
    delete o.loyaltyActivations;
    delete o.unsized;
    delete o.handPT;
    delete o.damagedTurn;
    if (from === 'battlefield' && o.attachedTo) events.push({
        type: 'unattached',
        object: o.id,
        from: o.attachedTo.id,
        fromZcc: o.attachedTo.zcc
    });
    delete o.attachedTo;
    delete o.attachedToPlayer;
    delete o.textBox;
    if (HIDDEN_ZONES.has(to)) delete o.stickers;
    if (!(from === 'stack' && to === 'battlefield' && o.token)) delete o.copyOf;
    const faceDown = opts.faceDown ?? (from === 'stack' && to === 'battlefield' ? o.faceDown : undefined);
    if (faceDown) o.faceDown = faceDown;
    else if (o.faceDown) {__u[3409]=1;
        delete o.faceDown;
        events.push({
            type: 'revealed',
            player: o.owner,
            objects: [
                o.id
            ]
        });
    }
    delete o.regenShields;
    delete o.foretold;
    delete o.hiddenFor;
    delete o.renowned;
    delete o.saddledTurn;
    delete o.goadedBy;
    delete o.goadedForGood;
    delete o.adaptsFreely;
    delete o.suspected;
    delete o.solved;
    delete o.pairedWith;
    delete o.prepared;
    delete o.ringBearer;
    if (o.phasedOut) {__u[3410]=1;
        g.phasedOut = (g.phasedOut ?? []).filter((x)=>x !== id);
        delete o.phasedOut;
    }
    delete o.copyRevert;
    delete o.untapLocks;
    delete o.mustBlock;
    delete o.cantBlockThis;
    delete o.unlocked;
    if (!(from === 'stack' && to === 'battlefield')) delete o.bestowed;
    delete o.fused;
    if (!(from === 'stack' && to === 'battlefield')) delete o.prototyped;
    delete o.exerted;
    delete o.exertedTurn;
    delete o.activations;
    delete o.activatedOnce;
    delete o.plotted;
    delete o.suspended;
    delete o.triggeredTurn;
    delete o.monstrous;
    delete o.harnessed;
    delete o.chosen;
    delete o.devoured;
    delete o.melded;
    delete o.exiledBy;
    delete o.skipUntap;
    delete o.classLevel;
    delete o.exileWhenLeaves;
    delete o.exileIfDiesTurn;
    delete o.baseController;
    if (opts.x !== undefined) o.x = opts.x;
    else delete o.x;
    if (castInfo) o.cast = castInfo;
    else delete o.cast;
    o.controller = to === 'battlefield' || to === 'stack' ? opts.controller ?? o.controller : o.owner;
    o.face = opts.face ?? (to === 'battlefield' || to === 'stack' ? o.face : 0);
    for (const more of move.also)if (!more.late) more.run(g, o, events);
    if (g.resolving && to !== 'library' && to !== 'hand') (g.resolving.found ??= {})[id] = o.zcc;
    if (to !== 'stack') {__u[3411]=1;
        const list = zoneList(g, to, o.owner);
        if (to === 'library') {__u[3412]=1;
            if (opts.position === 'bottom') list.push(id);
            else if (typeof opts.position === 'number') list.splice(Math.min(list.length, opts.position - 1), 0, id);
            else list.unshift(id);
        } else list.push(id);
    }
    if (to === 'battlefield') {__u[3413]=1;
        o.baseController = o.controller;
        if (opts.tapped) o.tapped = true;
        for (const [counter, n] of Object.entries(opts.counters ?? {}))if (!counterBlocked(g, o, counter)) o.counters[counter] = (o.counters[counter] ?? 0) + n;
        const entering = (counter, n)=>replaceQuantity(g, 'counters', n, {
                player: o.controller,
                object: o,
                counter
            });
        for (const [counter, n] of Object.entries(castInfo?.enterCounters ?? {}))o.counters[counter] = (o.counters[counter] ?? 0) + entering(counter, n);
        const def = g.cards[o.card];
        if (isRoom(def) && !o.faceDown) {__u[3414]=1;
            const half = castInfo && !castInfo.copy ? faceBefore : -1;
            o.unlocked = [
                half === 0,
                half === 1
            ];
            o.face = 0;
            if (half === 0 || half === 1) events.push({
                type: 'unlocked',
                object: id,
                half,
                player: o.controller,
                full: false
            });
        }
        if (g.dayNight === 'night' && !o.faceDown && def?.faces.length === 2 && def.faces[0].keywords.some((k)=>k.id === 'daybound') && o.face === 0) o.face = 1;
        const face = faceOf(g, o);
        const grantedSunburst = g.effects.some((e)=>e.keywords?.some((k)=>k.id === 'sunburst') && e.objects.some((r)=>r.id === id && r.zcc === o.zcc));
        if ((face.keywords.some((k)=>k.id === 'sunburst') || grantedSunburst) && o.cast?.colors) {__u[3415]=1;
            const kind = face.types.includes('Creature') ? '+1/+1' : 'charge';
            o.counters[kind] = (o.counters[kind] ?? 0) + entering(kind, o.cast.colors);
        }
        const compleated = face.keywords.some((k)=>k.id === 'compleated') && !castInfo?.copy ? 2 * (castInfo?.phyrexianLife ?? 0) : 0;
        if (face.loyalty !== undefined && /^\d+$/.test(face.loyalty)) o.counters.loyalty = entering('loyalty', Math.max(0, Number(face.loyalty) - compleated));
        if (face.defense !== undefined && /^\d+$/.test(face.defense)) o.counters.defense = entering('defense', Number(face.defense));
        if ((o.counters['+1/+1'] ?? 0) > 0) notePlusCounters(g, o, o.controller);
        onEnterBattlefield(g, o, events);
        if (auraHosts && o.zone === 'battlefield') (g.asEnters ??= []).push({
            object: o.id,
            zcc: o.zcc,
            node: {
                type: 'as_enters',
                choice: 'enchant'
            },
            ...auraHosts
        });
    }
    events.push({
        type: 'moved',
        object: id,
        from,
        to,
        controller: controllerBefore,
        card: o.card,
        face: from === 'battlefield' || from === 'stack' ? faceBefore : o.face,
        ...o.token ? {
            token: true
        } : {},
        ...countersBefore ? {
            counters: countersBefore
        } : {},
        ...to === 'battlefield' && g.resolving?.entry.kind === 'ability' ? {
            by: {
                ...g.resolving.entry.source
            }
        } : {}
    });
    if (meld) {__u[3416]=1;
        o.card = meld.own;
        releaseMeldPartner(g, o, meld.partner, to, opts.position, controllerBefore, events);
    }
    if (to === 'battlefield') addLore(g, o, events, true);
    for (const more of move.also)if (more.late) more.run(g, o, events);
    return move;
}
export function exiledFaceDown(g, id, who, events) {__u[3417]=1;
    const o = g.objects[id];
    if (o?.zone !== 'exile') return;
    o.hiddenFor = who;
    const move = events.findLast((e)=>e.type === 'moved' && e.object === id);
    if (move?.to === 'exile' && (move.from === 'library' || move.from === 'hand')) move.hidden = true;
}
function hostsForEnteringAura(g, o, controller, faceIndex) {__u[3418]=1;
    const def = g.cards[o.card];
    const face = def?.faces[faceIndex] ?? def?.faces[0];
    if (!face?.subtypes.includes('Aura')) return undefined;
    const enchant = face.keywords.find((k)=>k.id === 'enchant' && (k.filter || k.player));
    if (!enchant) return undefined;
    const entering = {
        ...o,
        controller,
        face: faceIndex
    };
    if (enchant.player) return {
        hosts: [],
        players: livePlayers(g).filter((p)=>canEnchantPlayer(g, entering, p))
    };
    const together = new Set((g.resolving?.moves ?? []).filter((m)=>m.to === 'battlefield').map((m)=>m.id));
    const zone = enchant.filter.zone;
    const pool = zone === 'graveyard' ? Object.values(g.zones.graveyard).flat() : zone && zone !== 'battlefield' ? [] : g.zones.battlefield;
    return {
        hosts: pool.filter((id)=>id !== o.id && !together.has(id) && canAttach(g, entering, g.objects[id])).map((id)=>({
                id,
                zcc: g.objects[id].zcc
            })),
        players: []
    };
}
function releaseMeldPartner(g, a, partner, to, position, controller, events) {__u[3419]=1;
    const b = g.objects[partner];
    if (!b || b.meldedInto !== a.id || to === 'stack' || to === 'battlefield') return;
    delete b.meldedInto;
    b.zone = to;
    b.zcc++;
    b.face = 0;
    b.controller = b.owner;
    b.tapped = false;
    b.damage = 0;
    b.counters = {};
    b.sick = false;
    b.timestamp = ++g.clock;
    delete b.baseController;
    delete b.arrived;
    const list = zoneList(g, to, b.owner);
    const at = list.indexOf(a.id);
    if (to === 'library' && position !== 'bottom' && at >= 0) list.splice(at, 0, b.id);
    else list.push(b.id);
    if (g.resolving && to !== 'library' && to !== 'hand') (g.resolving.found ??= {})[b.id] = b.zcc;
    events.push({
        type: 'moved',
        object: b.id,
        from: 'battlefield',
        to,
        controller,
        card: b.card,
        face: 0,
        meldPart: true
    });
}
export function meldPartners(g, self, spec, you) {__u[3420]=1;
    const attacking = (o)=>g.combat?.attackers[o.id]?.zcc === o.zcc;
    const mine = (o)=>o.zone === 'battlefield' && o.owner === you && o.controller === you && !o.phasedOut && (!spec.attacking || attacking(o));
    if (!mine(self) || typeof spec.partner !== 'string') return [];
    const types = spec.partnerTypes ?? [];
    return g.zones.battlefield.flatMap((id)=>{__u[3421]=1;
        const o = g.objects[id];
        if (o === self || !mine(o) || nameOf(g, o) !== spec.partner) return [];
        const c = chars(g, o);
        return types.every((t)=>c.types.includes(t)) ? [
            o
        ] : [];
    });
}
export function meldCards(g, a, b, card, controller, events, opts = {}) {__u[3422]=1;
    const own = a.card;
    removeFromCurrentZone(g, b);
    b.zone = 'battlefield';
    b.meldedInto = a.id;
    b.controller = controller;
    a.card = card;
    a.face = 0;
    moveObject(g, a.id, 'battlefield', events, {
        controller,
        ...opts.tapped ? {
            tapped: true
        } : {}
    });
    if (a.zone === 'battlefield') {__u[3423]=1;
        a.melded = {
            own,
            partner: b.id
        };
        b.zcc++;
        return true;
    }
    a.card = own;
    delete b.meldedInto;
    b.zone = 'exile';
    b.controller = b.owner;
    zoneList(g, 'exile', b.owner).push(b.id);
    return false;
}
export function pairedPartner(g, o) {__u[3424]=1;
    const r = o.pairedWith;
    if (!r || o.zone !== 'battlefield') return undefined;
    const p = g.objects[r.id];
    if (!p || p.zcc !== r.zcc || p.zone !== 'battlefield' || p.controller !== o.controller) return undefined;
    return p.pairedWith?.id === o.id && p.pairedWith.zcc === o.zcc ? p : undefined;
}
export function battlefieldZcc(g, o) {__u[3425]=1;
    if (o.zone === 'battlefield') return o.zcc;
    const last = g.lastKnown?.[o.id];
    return last && last.zcc === o.zcc - 1 ? last.zcc : o.zcc;
}
const isFleeting = (o)=>Boolean(o && (o.token || o.spellCopy || o.prepareOf));
export function fleeting(g) {__u[3426]=1;
    return g.fleeting ??= Object.keys(g.objects).filter((id)=>isFleeting(g.objects[id]));
}
export function noteFleeting(g, o) {__u[3427]=1;
    const list = fleeting(g);
    if (!list.includes(o.id)) list.push(o.id);
}
export function createObject(g, card, owner, zone) {__u[3428]=1;
    const id = `o${g.nextId++}`;
    const o = {
        id,
        card,
        owner,
        controller: owner,
        zone,
        zcc: 0,
        face: 0,
        tapped: false,
        sick: zone === 'battlefield',
        damage: 0,
        counters: {},
        timestamp: ++g.clock,
        ...zone === 'battlefield' ? {
            baseController: owner
        } : {}
    };
    g.objects[id] = o;
    zoneList(g, zone, owner).push(id);
    return o;
}
export function discardCard(g, id, events) {__u[3429]=1;
    const o = obj(g, id);
    const move = moveObject(g, id, 'graveyard', events, {
        discard: true
    });
    const madness = Boolean(move?.also.some((a)=>a.key === MADNESS));
    events.push({
        type: 'discarded',
        object: id,
        player: o.owner,
        ...madness && o.zone === 'exile' ? {
            madness: true
        } : {}
    });
}
function drawLimited(g, player) {__u[3430]=1;
    if (!(g.turnLog.drawn?.[player] ?? 0)) return false;
    return abilitySources(g).some((id)=>{__u[3431]=1;
        const source = g.objects[id];
        return objectAbilities(g, source).some((a)=>{__u[3432]=1;
            if (a.kind !== 'static' || a.effect.type !== 'player_rule' || a.effect.rule !== 'max_one_draw') return false;
            const who = a.effect.who;
            if (who === 'enchanted') return source.attachedToPlayer === player;
            return who === 'each' || (who === 'you' ? player === source.controller : player !== source.controller);
        });
    });
}
export function drawCard(g, player, events, part) {__u[3433]=1;
    if (drawLimited(g, player) || playerRule(g, player, 'cant_draw')) return;
    const inDrawStep = g.step === 'draw' && g.active === player;
    const first = part ? part.first : inDrawStep && !(g.turnLog.drawStepDrew ?? []).includes(player);
    const applied = part?.applied ?? new Set();
    const asked = {
        kind: 'draw',
        player,
        n: 1,
        first
    };
    const draw = replaced(g, asked, DRAW_RULES, {
        prefer: drawerPrefers(player)
    }, applied) ?? asked;
    if (inDrawStep && draw.player === player) {__u[3434]=1;
        const drew = g.turnLog.drawStepDrew ??= [];
        if (!drew.includes(player)) drew.push(player);
    }
    if (draw.wins) {__u[3435]=1;
        g.players[draw.player].wonByEffect = true;
        return;
    }
    if (draw.player !== player || draw.n !== 1) {__u[3436]=1;
        for(let i = 0; i < draw.n; i++)drawCard(g, draw.player, events, {
            applied,
            first: first && draw.player === player && i === 0
        });
        return;
    }
    const library = zoneList(g, 'library', player);
    const top = library[0];
    if (!top) {__u[3437]=1;
        g.players[player].drewFromEmptyLibrary = true;
        return;
    }
    moveObject(g, top, 'hand', events);
    const drawn = g.turnLog.drawn ??= {};
    drawn[player] = (drawn[player] ?? 0) + 1;
    ((g.turnLog.drawnIds ??= {})[player] ??= []).push(top);
    const firstCard = inDrawStep && !g.turnLog.drawStepCards;
    if (inDrawStep) g.turnLog.drawStepCards = (g.turnLog.drawStepCards ?? 0) + 1;
    events.push({
        type: 'drew',
        player,
        object: top,
        nth: drawn[player],
        ...firstCard ? {
            firstInDrawStep: true
        } : {}
    });
}
export function enteringBanned(g, o, from) {__u[3438]=1;
    return abilitySources(g).some((id)=>{__u[3439]=1;
        const source = g.objects[id];
        return objectAbilities(g, source).some((a)=>{__u[3440]=1;
            if (a.kind !== 'static' || a.effect.type !== 'cant_enter') return false;
            const e = a.effect;
            return (!e.fromZones || e.fromZones.includes(from)) && (!e.filter || matchesFilter(g, o, e.filter, {
                controller: source.controller,
                source,
                anyZone: true
            }));
        });
    });
}
export function setTapped(g, id, tapped, events) {__u[3441]=1;
    const o = obj(g, id);
    if (o.tapped === tapped) return;
    if (!tapped && (o.counters.stun ?? 0) > 0) {__u[3442]=1;
        o.counters.stun--;
        if (!o.counters.stun) delete o.counters.stun;
        events.push({
            type: 'counters',
            object: id,
            counter: 'stun',
            delta: -1
        });
        return;
    }
    o.tapped = tapped;
    events.push({
        type: 'tapped',
        object: id,
        tapped
    });
}
function attachmentKinds(g, o) {__u[3443]=1;
    const out = {};
    for (const id of g.zones.battlefield){__u[3444]=1;
        const a = g.objects[id];
        if (a.id === o.id || a.attachedTo?.id !== o.id || a.attachedTo.zcc !== o.zcc) continue;
        const sub = chars(g, a).subtypes;
        if (sub.includes('Aura')) out.enchanted = true;
        if (sub.includes('Equipment')) out.equipped = true;
    }
    return out;
}
export function notePlusCounters(g, o, by) {__u[3445]=1;
    const log = g.turnLog;
    if (!(log.plusCountersOn ??= []).includes(o.controller)) log.plusCountersOn.push(o.controller);
    if (by && chars(g, o).types.includes('Creature') && !(log.plusCountersBy ??= []).includes(by)) log.plusCountersBy.push(by);
}

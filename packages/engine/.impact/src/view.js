import { cloneState, freeze } from './clone.js';
import { faceDownDef, faceDownKey } from './face-down.js';
import { eyesOf } from './control-player.js';
import { seen } from './history.js';
import { playerRule } from './player-rules.js';
function shown(p) {__u[3337]=1;
    if (p.kind !== 'choose_option' || !p.resume) return p;
    const { resume: _resume, ...rest } = p;
    return rest;
}
export function viewFor(g, viewer) {__u[3338]=1;
    const eyes = eyesOf(g, viewer);
    const visible = new Set();
    const hand = {};
    const library = {};
    for (const p of g.order){__u[3339]=1;
        library[p] = g.zones.library[p]?.length ?? 0;
        const h = g.zones.hand[p] ?? [];
        if (eyes.has(p) || playerRule(g, p, 'hand_revealed')) {__u[3340]=1;
            hand[p] = [
                ...h
            ];
            h.forEach((id)=>visible.add(id));
        } else hand[p] = h.length;
        (g.zones.graveyard[p] ?? []).forEach((id)=>visible.add(id));
    }
    for (const id of [
        ...g.zones.battlefield,
        ...g.zones.exile,
        ...g.zones.command
    ])visible.add(id);
    for (const e of g.stack)if (e.kind === 'spell') visible.add(e.object);
    const tops = {};
    if (g.pending && eyes.has(g.pending.player) && (g.pending.kind === 'scry' || g.pending.kind === 'surveil')) {__u[3341]=1;
        for (const id of g.pending.objects)visible.add(id);
        const lib = g.zones.library[g.pending.player] ?? [];
        if (g.pending.objects.every((id, i)=>lib[i] === id)) tops[g.pending.player] = [
            ...g.pending.objects
        ];
    }
    for (const p of g.order){__u[3342]=1;
        const top = g.zones.library[p]?.[0];
        if (top && (eyes.has(p) && playerRule(g, p, 'look_at_top') || playerRule(g, p, 'top_revealed'))) {__u[3343]=1;
            visible.add(top);
            tops[p] ??= [
                top
            ];
        }
    }
    if (g.pending?.kind === 'choose_objects') {__u[3344]=1;
        for (const id of g.pending.revealed ?? [])visible.add(id);
        if (eyes.has(g.pending.player)) for (const id of [
            ...g.pending.candidates,
            ...g.pending.seen ?? []
        ])visible.add(id);
    }
    if (g.pending?.kind === 'commander_zone') visible.add(g.pending.object);
    if (g.pending?.kind === 'search' && eyes.has(g.pending.player)) {__u[3345]=1;
        for (const id of g.zones.library[g.pending.player] ?? [])visible.add(id);
    }
    const objects = {};
    const cards = {};
    for (const id of [
        ...visible
    ].sort(byId)){__u[3346]=1;
        const o = g.objects[id];
        if (!o) continue;
        const hidden = o.hiddenFor !== undefined && o.zone === 'exile' && !eyes.has(o.hiddenFor);
        if (hidden || (o.faceDown && (o.zone === 'battlefield' || o.zone === 'stack') || o.foretold !== undefined && o.zone === 'exile') && !eyes.has(o.zone === 'exile' ? o.owner : o.controller)) {__u[3347]=1;
            const key = faceDownKey(o);
            objects[id] = {
                ...cloneState(o),
                card: key,
                face: 0
            };
            delete objects[id].copyOf;
            delete objects[id].textBox;
            delete objects[id].cast;
            delete objects[id].commander;
            cards[key] = faceDownDef(key);
            continue;
        }
        objects[id] = cloneState(o);
        cards[o.card] = g.cards[o.card];
        if (o.copyOf && g.cards[o.copyOf.card]) cards[o.copyOf.card] = g.cards[o.copyOf.card];
        if (o.textBox && g.cards[o.textBox.card]) cards[o.textBox.card] = g.cards[o.textBox.card];
    }
    const pending = !g.pending ? null : eyes.has(g.pending.player) ? inIdOrder(cloneState(shown(g.pending))) : {
        kind: g.pending.kind,
        player: g.pending.player,
        hidden: true
    };
    const { objects: _o, zones: _z, cards: _c, pending: _p, rng: _r, heldEvents: _h, fleeting: _f, resolving, turnLog, lastTurnLog, config, ...rest } = g;
    const ownDraws = (log)=>{__u[3348]=1;
        if (!log.drawnIds) return cloneState(log);
        const { drawnIds, ...others } = log;
        const theirs = Object.entries(drawnIds).filter(([p])=>eyes.has(p));
        return {
            ...cloneState(others),
            ...theirs.length ? {
                drawnIds: Object.fromEntries(theirs.map(([p, ids])=>[
                        p,
                        [
                            ...ids
                        ]
                    ]))
            } : {}
        };
    };
    return {
        ...cloneState(rest),
        config: {
            ...config,
            seed: 0
        },
        turnLog: ownDraws(turnLog),
        ...lastTurnLog ? {
            lastTurnLog: ownDraws(lastTurnLog)
        } : {},
        resolving: resolving && {
            entry: cloneState(resolving.entry),
            effects: resolving.effects,
            index: resolving.index,
            memo: {},
            targets: cloneState(resolving.targets),
            lki: {
                ...resolving.lki
            }
        },
        viewer,
        objects,
        cards,
        zones: {
            library,
            hand,
            graveyard: cloneState(g.zones.graveyard),
            battlefield: [
                ...g.zones.battlefield
            ],
            exile: [
                ...g.zones.exile
            ],
            command: [
                ...g.zones.command
            ]
        },
        ...Object.keys(tops).length ? {
            tops
        } : {},
        pending
    };
}
const byId = (a, b)=>a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
function inIdOrder(p) {__u[3349]=1;
    return p.kind === 'search' ? {
        ...p,
        candidates: [
            ...p.candidates
        ].sort(byId)
    } : p;
}
const OPEN_ANSWERS = new Set([
    'mulligan',
    'opening_battlefield',
    'keep_tapped',
    'untap_limit',
    'legend_rule',
    'commander_zone',
    'manual_resolution',
    'declare_attackers',
    'declare_blockers',
    'assign_combat_damage',
    'trigger_targets',
    'copy_targets',
    'may',
    'choose_option',
    'pay',
    'sacrifice',
    'proliferate'
]);
export function actionFor(action, viewer, after) {__u[3350]=1;
    if (action.player === viewer || after && eyesOf(after, viewer).has(action.player)) return action;
    if (action.type === 'choose') return OPEN_ANSWERS.has(action.answer.kind) ? action : {
        type: 'choose',
        player: action.player,
        hidden: action.answer.kind
    };
    return action;
}
export function eventsFor(after, events, viewer) {__u[3351]=1;
    const eyes = eyesOf(after, viewer);
    return events.map((e)=>{__u[3352]=1;
        switch(e.type){
            case 'drew':__u[3353]=1;
                return eyes.has(e.player) || e.revealed ? e : {
                    ...e,
                    object: ''
                };
            case 'moved':__u[3354]=1;
                {__u[3355]=1;
                    if (!e.hidden && seen(after, e)) return e;
                    const o = after.objects[e.object];
                    const owner = o?.owner ?? null;
                    const mine = viewer !== null && eyes.has(owner) && (e.from === 'hand' || e.to === 'hand');
                    const lookedAt = viewer !== null && o !== undefined && (o.zone === 'exile' && eyes.has(o.hiddenFor ?? owner) || o.zone === 'battlefield' && eyes.has(o.controller));
                    return mine || lookedAt ? e : {
                        ...e,
                        object: '',
                        card: '',
                        face: 0
                    };
                }
            case 'revealed':__u[3356]=1;
            case 'milled':__u[3357]=1;
                return {
                    ...e,
                    cards: e.objects.map((id)=>after.objects[id]?.card ?? '')
                };
            case 'manual':__u[3358]=1;
                return eyes.has(e.player) || !('object' in e.op) || !inHiddenZone(after, e.op.object) ? e : {
                    ...e,
                    op: {
                        ...e.op,
                        object: ''
                    }
                };
            default:__u[3359]=1;
                return e;
        }
    });
}
const inHiddenZone = (g, id)=>[
        'hand',
        'library'
    ].includes(g.objects[id]?.zone ?? '');
export const UNKNOWN_CARD = '?';
const UNKNOWN = freeze({
    id: UNKNOWN_CARD,
    name: 'Unknown card',
    layout: 'normal',
    cmc: 0,
    colorIdentity: [],
    faces: [
        {
            name: 'Unknown card',
            manaCost: '',
            typeLine: '',
            supertypes: [],
            types: [],
            subtypes: [],
            oracle: '',
            colors: [],
            keywords: [],
            abilities: [],
            unparsed: []
        }
    ],
    legal: {},
    set: '',
    rarity: 'token',
    automation: 'full'
});
export function stateFromView(v) {__u[3360]=1;
    const { viewer: _v, tops, objects: shownObjects, zones, cards, pending, ...rest } = v;
    const objects = {
        ...shownObjects
    };
    const unknown = (owner, zone, i)=>{__u[3361]=1;
        const id = `?${zone}:${owner}:${i}`;
        objects[id] = {
            id,
            card: UNKNOWN_CARD,
            owner,
            controller: owner,
            zone,
            zcc: 0,
            face: 0,
            tapped: false,
            sick: false,
            damage: 0,
            counters: {},
            timestamp: 0
        };
        return id;
    };
    const library = {};
    const hand = {};
    for (const p of v.order){__u[3362]=1;
        const held = zones.hand[p] ?? 0;
        hand[p] = typeof held === 'number' ? Array.from({
            length: held
        }, (_, i)=>unknown(p, 'hand', i)) : [
            ...held
        ];
        const top = tops?.[p] ?? [];
        const others = Object.values(shownObjects).filter((o)=>o.zone === 'library' && o.owner === p && !top.includes(o.id)).map((o)=>o.id);
        const n = Math.max(0, (zones.library[p] ?? 0) - top.length - others.length);
        library[p] = [
            ...top,
            ...others,
            ...Array.from({
                length: n
            }, (_, i)=>unknown(p, 'library', i))
        ];
    }
    return {
        ...rest,
        cards: {
            ...cards,
            [UNKNOWN_CARD]: UNKNOWN
        },
        objects,
        zones: {
            library,
            hand,
            graveyard: zones.graveyard,
            battlefield: zones.battlefield,
            exile: zones.exile,
            command: zones.command
        },
        pending: pending && 'hidden' in pending ? {
            kind: pending.kind,
            player: pending.player
        } : pending,
        rng: 0
    };
}

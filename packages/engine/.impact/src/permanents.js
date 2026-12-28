import { chars, hasKeyword, hasType, matchesFilter, protectedFromAttachment } from './characteristics.js';
import { replaced } from './instead.js';
import { DESTROY_RULES, destroyQuestion } from './instead-destroy.js';
import { TOKEN_RULES, noFewerTokens, settling, tokensQuestion } from './instead-tokens.js';
import { counterBlocked, replaceQuantity } from './quantities.js';
import { onEnterBattlefield } from './registry.js';
import { addCard, createObject, faceOf, livePlayers, moveObject, moveTogether, nameOf, noteFleeting } from './zones.js';
import { playerProtectedFrom } from './player-rules.js';
export function removeShield(o, events) {__u[2639]=1;
    if ((o.counters.shield ?? 0) <= 0) return false;
    o.counters.shield--;
    if (!o.counters.shield) delete o.counters.shield;
    events.push({
        type: 'counters',
        object: o.id,
        counter: 'shield',
        delta: -1
    });
    return true;
}
export function destroy(g, o, events, opts = {}) {__u[2640]=1;
    if (!isDestroyed(g, o, events, opts)) return false;
    moveObject(g, o.id, 'graveyard', events);
    return true;
}
export function destroyTogether(g, objects, events, opts = {}, alongside = []) {__u[2641]=1;
    const dying = objects.filter((o)=>isDestroyed(g, o, events, opts));
    moveTogether(g, [
        ...alongside,
        ...dying.map((o)=>o.id)
    ].map((id)=>({
            id,
            to: 'graveyard'
        })), events);
}
function isDestroyed(g, o, events, opts) {__u[2642]=1;
    if (o.zone !== 'battlefield') return false;
    if (hasKeyword(g, o, 'indestructible')) return false;
    const asked = {
        kind: 'destroy',
        object: o,
        noRegen: Boolean(opts.noRegen),
        also: []
    };
    const settled = replaced(g, asked, DESTROY_RULES, {
        by: o.controller,
        about: ()=>destroyQuestion(g, asked)
    }) ?? asked;
    for (const more of settled.also)more.run(g, o, events);
    return settled.saved === undefined;
}
export function removeFromCombat(g, id) {__u[2643]=1;
    if (!g.combat) return;
    const was = g.combat.attackers[id];
    if (was) (g.combat.removed ??= {})[id] = {
        zcc: was.zcc,
        target: was.target
    };
    delete g.combat.attackers[id];
    delete g.combat.blockers[id];
    for (const a of Object.values(g.combat.attackers))a.blockers = a.blockers.filter((b)=>b.id !== id);
}
export function sacrifice(g, o, player, events, exploitedBy) {__u[2644]=1;
    if (o.zone !== 'battlefield' || o.controller !== player) return false;
    events.push({
        type: 'sacrificed',
        object: o.id,
        player,
        ...exploitedBy ? {
            exploitedBy
        } : {}
    });
    moveObject(g, o.id, 'graveyard', events);
    return true;
}
export function sacrificeTogether(g, those, events) {__u[2645]=1;
    moveTogether(g, those.filter((s)=>s.object.zone === 'battlefield' && s.object.controller === s.player).map((s)=>({
            id: s.object.id,
            to: 'graveyard',
            before: ()=>void events.push({
                    type: 'sacrificed',
                    object: s.object.id,
                    player: s.player,
                    ...s.exploitedBy ? {
                        exploitedBy: s.exploitedBy
                    } : {}
                })
        })), events);
}
export function canAttach(g, attachment, target) {__u[2646]=1;
    if (target.id === attachment.id) return false;
    const link = g.reanimated?.find((l)=>l.aura.id === attachment.id && l.aura.zcc === attachment.zcc);
    if (link) return target.zone === 'battlefield' && target.id === link.creature.id && target.zcc === link.creature.zcc && !protectedFromAttachment(g, target, attachment);
    const face = faceOf(g, attachment);
    if (target.zone !== 'battlefield') {__u[2647]=1;
        const enchant = face.subtypes.includes('Aura') ? chars(g, attachment).keywords.find((k)=>k.id === 'enchant') : undefined;
        return Boolean(enchant?.filter?.zone && enchant.filter.zone === target.zone && matchesFilter(g, target, enchant.filter, {
            controller: attachment.controller,
            source: attachment
        }));
    }
    if (face.subtypes.includes('Equipment')) {__u[2648]=1;
        return hasType(g, target, 'Creature') && (!hasType(g, attachment, 'Creature') || face.keywords.some((k)=>k.id === 'reconfigure')) && !protectedFromAttachment(g, target, attachment);
    }
    if (face.subtypes.includes('Aura')) {__u[2649]=1;
        const enchant = chars(g, attachment).keywords.find((k)=>k.id === 'enchant');
        if (!enchant?.filter) return false;
        return matchesFilter(g, target, enchant.filter, {
            controller: attachment.controller,
            source: attachment
        }) && !protectedFromAttachment(g, target, attachment);
    }
    return false;
}
export function auraTargetSpec(face) {__u[2650]=1;
    if (!face.subtypes.includes('Aura')) return null;
    const enchant = face.keywords.find((k)=>k.id === 'enchant' && (k.filter || k.player));
    if (!enchant) return null;
    if (enchant.player) return {
        what: 'player',
        ...enchant.player === 'opponent' ? {
            player: 'opponent'
        } : {},
        text: `${enchant.text} to enchant`
    };
    return {
        what: 'object',
        filter: enchant.filter,
        text: `${enchant.text} to enchant`
    };
}
export function canEnchantPlayer(g, aura, player) {__u[2651]=1;
    if (!livePlayers(g).includes(player)) return false;
    const enchant = chars(g, aura).keywords.find((k)=>k.id === 'enchant');
    if (!enchant?.player) return false;
    if (playerProtectedFrom(g, player, aura)) return false;
    return enchant.player === 'any' || player !== aura.controller;
}
export function attach(g, attachment, target, events) {__u[2652]=1;
    if (attachment.zone !== 'battlefield' || !canAttach(g, attachment, target)) return false;
    if (attachment.attachedTo?.id === target.id && attachment.attachedTo.zcc === target.zcc) return false;
    if (attachment.attachedTo) events.push({
        type: 'unattached',
        object: attachment.id,
        from: attachment.attachedTo.id,
        fromZcc: attachment.attachedTo.zcc
    });
    attachment.attachedTo = {
        id: target.id,
        zcc: target.zcc
    };
    attachment.timestamp = ++g.clock;
    events.push({
        type: 'attached',
        object: attachment.id,
        to: target.id
    });
    return true;
}
function tokenCard(g, face) {__u[2653]=1;
    const json = JSON.stringify(face);
    let h = 0;
    for(let i = 0; i < json.length; i++)h = Math.imul(h, 31) + json.charCodeAt(i) | 0;
    const key = `token:${face.name}:${(h >>> 0).toString(36)}`;
    if (!g.cards[key]) {__u[2654]=1;
        const def = {
            id: key,
            name: face.name,
            layout: 'token',
            cmc: 0,
            colorIdentity: [
                ...face.colors
            ],
            faces: [
                face
            ],
            legal: {},
            set: '',
            rarity: 'token',
            automation: face.unparsed.length ? 'partial' : 'full'
        };
        addCard(g, key, def);
    }
    return key;
}
export function createTokens(g, player, face, n, events, opts = {}) {__u[2655]=1;
    return created(g, player, {
        face,
        n
    }, events, opts);
}
export function createTokenCopies(g, player, of, n, events, opts = {}) {__u[2656]=1;
    const face = g.cards[of.card]?.faces[of.face];
    if (!face) return Array.from({
        length: Math.max(0, n)
    }, ()=>putTokenCopy(g, of, player, events, opts));
    return created(g, player, {
        face,
        copy: of,
        n
    }, events, opts);
}
function created(g, player, lot, events, opts) {__u[2657]=1;
    if (lot.n <= 0) return [];
    const asked = {
        kind: 'tokens',
        player,
        lots: [
            lot
        ],
        already: opts.event ?? []
    };
    const applied = new Set();
    const settled = settling(g, ()=>replaced(g, asked, TOKEN_RULES, {
            by: player,
            about: ()=>tokensQuestion(g, asked),
            noWorse: noFewerTokens
        }, applied)) ?? asked;
    opts.event?.push(...applied);
    const those = [];
    for (const added of [
        false,
        true
    ]){__u[2658]=1;
        for (const made of settled.lots){__u[2659]=1;
            if (Boolean(made.added) !== added) continue;
            for(let i = 0; i < made.n; i++){__u[2660]=1;
                const how = added ? {} : opts;
                const token = made.copy ? putTokenCopy(g, made.copy, player, events, how) : putToken(g, made.face, player, events, how);
                if (added) continue;
                opts.each?.(token);
                those.push(token);
            }
        }
    }
    return those;
}
function putToken(g, face, controller, events, opts) {__u[2661]=1;
    const o = createObject(g, tokenCard(g, face), controller, 'battlefield');
    o.token = true;
    noteFleeting(g, o);
    o.sick = true;
    if (opts.tapped) o.tapped = true;
    intrinsicCounters(g, o);
    onEnterBattlefield(g, o, events);
    events.push({
        type: 'created',
        object: o.id,
        controller
    });
    return o;
}
function intrinsicCounters(g, o) {__u[2662]=1;
    const face = faceOf(g, o);
    const put = (counter, printed)=>{__u[2663]=1;
        if (printed === undefined || !/^\d+$/.test(printed) || o.counters[counter]) return;
        const n = replaceQuantity(g, 'counters', Number(printed), {
            player: o.controller,
            object: o,
            counter
        });
        if (n > 0) o.counters[counter] = n;
    };
    put('loyalty', face.loyalty);
    put('defense', face.defense);
}
export function createEmblem(g, face, player) {__u[2664]=1;
    const json = JSON.stringify(face);
    let h = 0;
    for(let i = 0; i < json.length; i++)h = Math.imul(h, 31) + json.charCodeAt(i) | 0;
    const key = `emblem:${(h >>> 0).toString(36)}`;
    if (!g.cards[key]) {__u[2665]=1;
        addCard(g, key, {
            id: key,
            name: face.name,
            layout: 'emblem',
            cmc: 0,
            colorIdentity: [],
            faces: [
                face
            ],
            legal: {},
            set: '',
            rarity: 'emblem',
            automation: 'full'
        });
    }
    const o = createObject(g, key, player, 'command');
    o.emblem = true;
    return o;
}
function putTokenCopy(g, of, controller, events, opts) {__u[2666]=1;
    const o = createObject(g, of.card, controller, 'battlefield');
    o.face = of.face;
    o.token = true;
    noteFleeting(g, o);
    o.sick = true;
    if (opts.tapped) o.tapped = true;
    for (const [counter, n0] of Object.entries(opts.counters ?? {})){__u[2667]=1;
        const n = opts.replace ? replaceQuantity(g, 'counters', n0, {
            player: controller,
            object: o,
            counter
        }) : counterBlocked(g, o, counter) ? 0 : n0;
        if (n > 0) o.counters[counter] = (o.counters[counter] ?? 0) + n;
    }
    intrinsicCounters(g, o);
    onEnterBattlefield(g, o, events);
    events.push({
        type: 'created',
        object: o.id,
        controller
    });
    return o;
}
export function describe(g, o) {__u[2668]=1;
    return nameOf(g, o);
}

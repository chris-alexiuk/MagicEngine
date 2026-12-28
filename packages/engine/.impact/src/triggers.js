import { copyChoicePending } from './as-enters.js';
import { inGame } from './kinds.js';
import { abilitySource, abilitiesOf, chars, hasPrintedTrigger, matchesFilter, printedAbilities, staticsOf, withStableChars } from './characteristics.js';
import { evalCondition, loggedUpTo, logTurnEvents } from './conditions.js';
import { recordHistory } from './history.js';
import { flatten, programRuns, recordModes, usedModes } from './program.js';
import { matchTrigger } from './registry.js';
import { amountOf, apnap } from './resolve.js';
import { chooseTargets, dividedCap, divisionFor, targetCandidates, targetingAs, targetPrompts, relatedPick, targetsRequired, withTriggerInfo } from './targets.js';
import { RulesError } from './types.js';
import { withText, faceOf, livePlayers, abilitySources } from './zones.js';
import { faceDownFace } from './face-down.js';
import { ringAbilities } from './ring.js';
import { collectDungeonTriggers } from './dungeons.js';
const TRIGGER_EVENTS = new Set([
    'moved',
    'created',
    'attacks_declared',
    'blocks_declared',
    'damage',
    'step',
    'cast',
    'life',
    'drew',
    'became_target',
    'counters',
    'class_level',
    'turned_face_up',
    'discarded',
    'day_night',
    'tapped',
    'ability_activated',
    'exerted',
    'clashed',
    'sacrificed',
    'blockers_done',
    'scried',
    'surveilled',
    'foraged',
    'copied',
    'became_monstrous',
    'ring_tempted',
    'room_entered',
    'dungeon_completed',
    'initiative',
    'crime',
    'transformed',
    'unlocked',
    'die_rolled',
    'land_played',
    'searched',
    'countered',
    'proliferated',
    'coin_flip',
    'prevented',
    'player_counters',
    'milled',
    'unattached',
    'monarch',
    'explored'
]);
const LOOK_BACK = new Set([
    'dies',
    'leaves',
    'sacrificed',
    'unattached'
]);
const looksBack = (t)=>LOOK_BACK.has(t.type) || t.type === 'either' && (t.of ?? []).some(looksBack);
const cursors = loggedUpTo;
export function collectTriggers(g, events) {__u[3228]=1;
    withStableChars(g, ()=>collect(g, events));
}
function collect(g, events) {__u[3229]=1;
    const from = cursors.get(events) ?? 0;
    cursors.set(events, events.length);
    if (!g.started || g.over) return;
    if (copyChoicePending(g)) {__u[3230]=1;
        (g.heldEvents ??= []).push(...events.slice(from));
        return;
    }
    const fresh = g.heldEvents?.length ? [
        ...g.heldEvents,
        ...events.slice(from)
    ] : events.slice(from);
    delete g.heldEvents;
    logTurnEvents(g, fresh);
    recordHistory(g, fresh);
    const batch = fresh.filter((e)=>TRIGGER_EVENTS.has(e.type));
    if (!batch.length) return;
    collectDelayed(g, batch);
    collectTurnTriggers(g, batch);
    collectMonarch(g, batch);
    collectRadiation(g, batch);
    collectSpeed(g, batch);
    collectDungeonTriggers(g, batch);
    collectExileKeywords(g, batch);
    const left = new Map();
    for (const e of batch){__u[3231]=1;
        if (e.type !== 'moved' || e.from !== 'battlefield' || e.meldPart) continue;
        const o = g.objects[e.object];
        if (o && o.zone !== 'battlefield') left.set(o.id, {
            o,
            controller: e.controller,
            face: e.face,
            left: true,
            card: e.card
        });
    }
    const given = g.effects.some((e)=>e.keywords) || inGame(g, 'continuous:keywords') && staticsOf(g, 'continuous').some(([, a])=>a.effect.keywords || a.effect.abilitiesOf);
    const present = abilitySources(g).flatMap((id)=>{__u[3232]=1;
        const o = g.objects[id];
        return given || o.ringBearer !== undefined || hasPrintedTrigger(faceOf(g, o)) ? [
            {
                o,
                controller: o.controller,
                face: o.face,
                left: false
            }
        ] : [];
    });
    const inGraveyards = [];
    for (const p of inGame(g, 'triggers from graveyard') || inGame(g, 'when:put_into_graveyard') ? Object.keys(g.zones.graveyard) : []){__u[3233]=1;
        for (const id of g.zones.graveyard[p]){__u[3234]=1;
            const o = g.objects[id];
            const face = g.cards[o.card]?.faces[o.face];
            if (left.has(id) && !face?.abilities.some((a)=>a.kind === 'triggered' && a.trigger.type === 'put_into_graveyard')) continue;
            if (face?.abilities.some((a)=>a.kind === 'triggered' && a.zone === 'graveyard')) inGraveyards.push({
                o,
                controller: o.owner,
                face: o.face,
                left: false
            });
        }
    }
    for (const id of inGame(g, 'triggers from command') ? g.zones.command : []){__u[3235]=1;
        const o = g.objects[id];
        if (!o || o.emblem) continue;
        const face = g.cards[o.card]?.faces[o.face];
        if (face?.abilities.some((a)=>a.kind === 'triggered' && a.zone === 'command')) inGraveyards.push({
            o,
            controller: o.owner,
            face: o.face,
            left: false
        });
    }
    const onStack = g.stack.flatMap((s)=>{__u[3236]=1;
        const o = s.kind === 'spell' ? g.objects[s.object] : undefined;
        return o && (!o.spellCopy || o.cast && !o.cast.copy) ? [
            {
                o,
                controller: s.controller,
                face: o.face,
                left: false
            }
        ] : [];
    });
    const candidates = [
        ...present,
        ...left.values(),
        ...inGraveyards,
        ...onStack
    ];
    const extras = triggerExtras(g, [
        ...left.values()
    ]);
    const withAbilities = candidates.flatMap((c)=>{__u[3237]=1;
        const last = c.left ? g.lastKnown?.[c.o.id] : undefined;
        const at = c.left ? last?.copyOf && last.zcc === c.o.zcc - 1 ? last.copyOf : {
            card: c.card ?? c.o.card,
            face: c.face
        } : c.o.copyOf ?? {
            card: c.o.card,
            face: c.face
        };
        const leftFaceDown = c.left && last?.faceDown && last.zcc === c.o.zcc - 1;
        const face = !c.left && c.o.faceDown && (c.o.zone === 'battlefield' || c.o.zone === 'stack') ? faceOf(g, c.o) : leftFaceDown ? faceDownFace({
            ...c.o,
            faceDown: last.faceDown
        }) : g.cards[at.card]?.faces[at.face] && withText(g, g.cards[at.card].faces[at.face], c.left ? last?.zcc === c.o.zcc - 1 ? last.textBox : undefined : c.o.textBox);
        if (!face) return [];
        const lastGranted = last && last.zcc === c.o.zcc - 1 ? last.granted ?? [] : [];
        const grantedOnStack = c.o.zone === 'stack' && !c.left ? grantedKeywords(chars(g, c.o).keywords, face.keywords).flatMap((k)=>(k.abilities ?? []).filter((a)=>a.kind === 'triggered')) : [];
        const abilities = c.left ? [
            ...printedAbilities(face),
            ...lastGranted
        ] : c.o.zone !== 'battlefield' ? [
            ...printedAbilities(face),
            ...grantedOnStack
        ] : [
            ...abilitiesOf(g, c.o),
            ...ringAbilities(g, c.o)
        ];
        return abilities.some((a)=>a.kind === 'triggered') ? [
            {
                ...c,
                face,
                abilities
            }
        ] : [];
    });
    for (const event of batch){__u[3238]=1;
        for (const c of withAbilities){__u[3239]=1;
            const face = c.face;
            c.abilities.forEach((ability, index)=>{__u[3240]=1;
                if (ability.kind !== 'triggered') return;
                const here = c.left || c.o.emblem ? 'battlefield' : c.o.zone;
                const castSelf = here === 'stack' && ability.trigger.type === 'either' && ability.trigger.of.some((t)=>t.type === 'cast' && t.self);
                const eminence = ability.zone === 'command' && here === 'battlefield';
                if ((ability.zone ?? 'battlefield') !== here && !castSelf && !eminence) return;
                if (c.left && !looksBack(ability.trigger)) return;
                if (!programRuns(ability)) return;
                if (ability.oncePerTurn && c.o.triggeredTurn?.[index] === g.turn) return;
                if (ability.doOnce && c.o.doneOnce?.[`${c.o.zcc}:${ability.text}`] === g.turn) return;
                const during = ability.trigger.while;
                const infos = matchTrigger(ability.trigger, {
                    g,
                    event,
                    source: c.o,
                    controller: c.controller,
                    sourceLeft: c.left,
                    batch
                }).filter((info)=>(!during || evalCondition(during, triggerContext(g, c.controller, c.o, info, ability))) && (!ability.condition || evalCondition(ability.condition, triggerContext(g, c.controller, c.o, info, ability))));
                if (ability.oncePerTurn && infos.length) {__u[3241]=1;
                    (c.o.triggeredTurn ??= {})[index] = g.turn;
                    infos.splice(1);
                }
                const host = infos.length && aboutHost(ability.trigger) ? c.o.attachedTo ?? (c.left ? g.lastKnown?.[c.o.id]?.attachedTo : undefined) : undefined;
                for (const found of infos){__u[3242]=1;
                    const info = host ? {
                        ...found,
                        host: {
                            ...host
                        }
                    } : found;
                    const times = extras.length && !info.state ? triggerTimes(g, extras, event, info, c) : 1;
                    const excludesSelf = ability.trigger.subject?.filter?.other === true;
                    const zcc = c.left && excludesSelf ? g.lastKnown?.[c.o.id]?.zcc ?? c.o.zcc : c.o.zcc;
                    for(let k = 0; k < times; k++){__u[3243]=1;
                        g.triggers.push({
                            id: `t${g.nextId++}`,
                            controller: c.controller,
                            source: {
                                id: c.o.id,
                                zcc
                            },
                            sourceName: face.name,
                            ability,
                            info
                        });
                    }
                }
            });
        }
    }
}
const aboutHost = (t)=>t.subject?.ref === 'attached' || t.type === 'either' && t.of.some(aboutHost);
function triggerExtras(g, left) {__u[3244]=1;
    const out = [];
    if (!inGame(g, 'trigger_extra')) return out;
    for (const [source, a] of staticsOf(g, 'trigger_extra')){__u[3245]=1;
        if (source.zone === 'battlefield') out.push({
            node: a.effect,
            source,
            controller: source.controller,
            left: false
        });
    }
    for (const c of left){__u[3246]=1;
        const face = g.cards[c.o.card]?.faces[c.face];
        if (!face || c.o.faceDown) continue;
        for (const a of printedAbilities(face)){__u[3247]=1;
            if (a.kind !== 'static' || a.effect.type !== 'trigger_extra') continue;
            const node = a.effect;
            if ([
                'dies',
                'leaves',
                'enters_or_leaves',
                'enters_or_dies'
            ].includes(node.cause?.event ?? '')) out.push({
                node,
                source: c.o,
                controller: c.controller,
                left: true
            });
        }
    }
    return out;
}
function causedBy(g, cause, event, info, x) {__u[3248]=1;
    const ctx = {
        controller: x.controller,
        source: x.source
    };
    const fits = (id, extra = {})=>{__u[3249]=1;
        const o = id ? g.objects[id] : undefined;
        return Boolean(o && (!cause.filter || matchesFilter(g, o, cause.filter, {
            ...ctx,
            ...extra
        })));
    };
    const entering = event.type === 'created' || event.type === 'moved' && event.to === 'battlefield';
    const leaving = event.type === 'moved' && event.from === 'battlefield' && !event.meldPart;
    switch(cause.event){
        case 'enters':__u[3250]=1;
            return entering && fits(event.object);
        case 'leaves':__u[3251]=1;
            return leaving && fits(event.object, {
                anyZone: true,
                lastController: event.controller
            });
        case 'enters_or_leaves':__u[3252]=1;
            return entering ? fits(event.object) : leaving && fits(event.object, {
                anyZone: true,
                lastController: event.controller
            });
        case 'dies':__u[3253]=1;
            return leaving && event.to === 'graveyard' && fits(event.object, {
                anyZone: true,
                lastController: event.controller
            });
        case 'enters_or_dies':__u[3254]=1;
            return entering ? fits(event.object) : leaving && event.to === 'graveyard' && fits(event.object, {
                anyZone: true,
                lastController: event.controller
            });
        case 'attacks':__u[3255]=1;
            if (event.type !== 'attacks_declared') return false;
            return info.object && event.attacks.some((a)=>a.attacker === info.object.id) ? fits(info.object.id) : event.attacks.some((a)=>fits(a.attacker));
        case 'cast_copy':__u[3256]=1;
            {__u[3257]=1;
                if (event.type === 'cast') return event.player === x.controller && fits(event.object, {
                    anyZone: true
                });
                if (event.type === 'copied') return event.controller === x.controller && fits(event.object, {
                    anyZone: true
                });
                return false;
            }
        case 'draw':__u[3258]=1;
            return event.type === 'drew';
        case 'gain_life':__u[3259]=1;
            return event.type === 'life' && event.delta > 0 && event.player === x.controller;
        case 'combat_damage_player':__u[3260]=1;
            return event.type === 'damage' && event.combat && event.to.kind === 'player' && fits(event.source, {
                anyZone: true
            });
        default:__u[3261]=1;
            return false;
    }
}
function triggerTimes(g, extras, event, info, c) {__u[3262]=1;
    let n = 1;
    for (const x of extras){__u[3263]=1;
        const node = x.node;
        if (node.permanent && (c.o.emblem || !(c.left || c.o.zone === 'battlefield'))) continue;
        if (node.sourceAttached) {__u[3264]=1;
            const at = x.source.attachedTo;
            if (!at || at.id !== c.o.id) continue;
        }
        if (node.source && !matchesFilter(g, c.o, node.source, {
            controller: x.controller,
            source: x.source,
            ...c.left ? {
                anyZone: true,
                lastController: c.controller
            } : {}
        })) continue;
        if (node.cause && !causedBy(g, node.cause, event, info, x)) continue;
        if (node.none) return 0;
        n++;
    }
    return n;
}
const MONARCH_DRAW = {
    kind: 'triggered',
    text: "At the beginning of the monarch's end step, that player draws a card.",
    trigger: {
        type: 'phase',
        step: 'end',
        whose: 'you'
    },
    effects: [
        {
            type: 'draw',
            amount: 1,
            who: {
                ref: 'you'
            }
        }
    ]
};
const MONARCH_STEAL = {
    kind: 'triggered',
    text: "Whenever a creature deals combat damage to the monarch, its controller becomes the monarch.",
    trigger: {
        type: 'deals_combat_damage',
        subject: {
            ref: 'all',
            filter: {
                types: [
                    'Creature'
                ]
            }
        },
        to: 'player'
    },
    effects: [
        {
            type: 'become_monarch',
            who: {
                ref: 'you'
            }
        }
    ]
};
const SPEED_UP = {
    kind: 'triggered',
    text: 'Whenever one or more opponents lose life during your turn, if your speed is less than 4, your speed increases by 1. This ability triggers only once each turn.',
    trigger: {
        type: 'lose_life',
        who: 'opponent'
    },
    effects: [
        {
            type: 'increase_speed'
        }
    ]
};
const RADIATION = {
    kind: 'triggered',
    text: "At the beginning of each player's precombat main phase, if that player has one or more rad counters, that player mills a number of cards equal to the number of rad counters they have. For each nonland card milled this way, that player loses 1 life and removes one rad counter from themselves.",
    trigger: {
        type: 'phase',
        step: 'main1',
        whose: 'you'
    },
    effects: [
        {
            type: 'radiation'
        }
    ]
};
function collectRadiation(g, batch) {__u[3265]=1;
    if (!batch.some((e)=>e.type === 'step' && e.step === 'main1') || !(g.players[g.active]?.counters?.rad ?? 0)) return;
    g.triggers.push({
        id: `t${g.nextId++}`,
        controller: g.active,
        source: {
            id: 'radiation',
            zcc: 0
        },
        sourceName: 'Rad counters',
        ability: RADIATION,
        info: {}
    });
}
function collectSpeed(g, batch) {__u[3266]=1;
    const ps = g.players[g.active];
    if (!ps || ps.speed === undefined || ps.speed >= 4 || ps.speedTurn === g.turn) return;
    if (!batch.some((e)=>e.type === 'life' && e.delta < 0 && e.player !== g.active)) return;
    ps.speedTurn = g.turn;
    g.triggers.push({
        id: `t${g.nextId++}`,
        controller: g.active,
        source: {
            id: 'speed',
            zcc: 0
        },
        sourceName: 'Speed',
        ability: SPEED_UP,
        info: {}
    });
}
function collectMonarch(g, batch) {__u[3267]=1;
    if (!g.monarch) return;
    const push = (controller, ability)=>g.triggers.push({
            id: `t${g.nextId++}`,
            controller,
            source: {
                id: 'monarch',
                zcc: 0
            },
            sourceName: 'The monarch',
            ability,
            info: {}
        });
    for (const e of batch){__u[3268]=1;
        if (e.type === 'step' && e.step === 'end' && g.active === g.monarch) push(g.monarch, MONARCH_DRAW);
        if (e.type === 'damage' && e.combat && e.to.kind === 'player' && e.to.player === g.monarch) {__u[3269]=1;
            const o = g.objects[e.source];
            if (o && o.controller !== g.monarch && g.cards[o.card]?.faces[o.face]?.types.includes('Creature')) push(o.controller, MONARCH_STEAL);
        }
    }
}
function abilityOf(_g, t) {__u[3270]=1;
    return t.ability;
}
export function stackTriggers(g, events) {__u[3271]=1;
    while(g.triggers.length && !g.pending && !g.over){__u[3272]=1;
        const live = livePlayers(g);
        g.triggers = g.triggers.filter((t)=>live.includes(t.controller));
        const next = apnap(g).map((p)=>g.triggers.find((t)=>t.controller === p)).find((t)=>Boolean(t));
        if (!next) return;
        putOnStack(g, next, events);
    }
}
function putOnStack(g, t, events, answer) {__u[3273]=1;
    targetingAs(true, ()=>withTriggerInfo(t.info, ()=>putOnStackNow(g, t, events, answer)));
}
function putOnStackNow(g, t, events, answer) {__u[3274]=1;
    const ability = abilityOf(g, t);
    const source = abilitySource(g, t.source.id) ?? null;
    const specs = ability.targets ?? [];
    if (t.boundTargets) {__u[3275]=1;
        g.triggers = g.triggers.filter((x)=>x.id !== t.id);
        g.stack.push({
            kind: 'ability',
            id: `a${g.nextId++}`,
            source: t.source,
            sourceName: t.sourceName,
            controller: t.controller,
            text: ability.text,
            program: {
                specs: [],
                effects: ability.effects
            },
            targets: t.boundTargets,
            x: ability.trigger.type === 'cast' && t.info.x !== undefined ? t.info.x : 0,
            trigger: t.info
        });
        events.push({
            type: 'triggered',
            source: t.source.id,
            text: ability.text,
            controller: t.controller
        });
        return;
    }
    if (!answer) {__u[3276]=1;
        const modal = Boolean(ability.modes);
        const used = usedModes(g, t.source, ability);
        if (ability.modes && used.length && ability.modes.options.every((_, i)=>used.includes(i))) {__u[3277]=1;
            g.triggers = g.triggers.filter((x)=>x !== t);
            return;
        }
        const candidates = specs.map((s)=>targetCandidates(g, t.controller, s, source));
        const available = (s, c)=>{__u[3278]=1;
            if (s.distinctManaValues || s.differentControllers || s.shareCreatureType || s.shareCardType || s.maxTotalMV !== undefined) return relatedPick(g, s, c, c.length).length;
            if (!s.sameOwner) return c.length;
            const by = new Map();
            for (const x of c){__u[3279]=1;
                const owner = x.kind === 'object' ? g.objects[x.object]?.owner : undefined;
                by.set(owner, (by.get(owner) ?? 0) + 1);
            }
            return Math.max(0, ...by.values());
        };
        if (!modal && specs.some((s, i)=>available(s, candidates[i]) < targetsRequired(g, t.controller, s, candidates[i]))) {__u[3277]=1;
            g.triggers = g.triggers.filter((x)=>x !== t);
            return;
        }
        const forced = !modal && specs.every((s, i)=>s.upTo ? candidates[i].length === 0 : !s.perPlayer && !s.sameOwner && !s.differentControllers && !s.shareCreatureType && !s.shareCardType && !s.distinctManaValues && s.maxTotalMV === undefined && candidates[i].length === (s.count ?? 1));
        if (!forced) {__u[3280]=1;
            const prompts = targetPrompts(g, t.controller, specs, source);
            const cap = modal ? null : dividedCap(ability.effects, 0, (a)=>amountOf({
                    g,
                    controller: t.controller,
                    source: source ?? undefined,
                    events: [],
                    targets: [],
                    x: 0,
                    memo: {},
                    trigger: t.info
                }, a));
            if (cap && cap.total <= 0 && (specs[cap.index]?.min ?? 1) > 0) {__u[3281]=1;
                g.triggers = g.triggers.filter((x)=>x !== t);
                return;
            }
            if (cap && prompts[cap.index]) prompts[cap.index] = {
                ...prompts[cap.index],
                count: Math.min(prompts[cap.index].count, cap.total)
            };
            g.pending = {
                kind: 'trigger_targets',
                player: t.controller,
                trigger: t.id,
                sourceName: t.sourceName,
                text: ability.text,
                prompts,
                ...ability.modes ? {
                    modes: {
                        min: ability.modes.min,
                        max: ability.modes.max,
                        ...ability.modes.repeat ? {
                            repeat: true
                        } : {},
                        ...used.length ? {
                            used
                        } : {},
                        options: ability.modes.options.map((m)=>({
                                text: m.text,
                                prompts: targetPrompts(g, t.controller, m.targets ?? [], source)
                            }))
                    }
                } : {}
            };
            return;
        }
        answer = {
            targets: candidates.map((c)=>c)
        };
    }
    const program = flatten([
        ability
    ], answer.modes);
    const targets = chooseTargets(g, t.controller, program.specs, answer.targets, source);
    recordModes(g, t.source, ability, answer.modes);
    const division = divisionFor(program.effects, targets, 0, answer.divide, (a)=>amountOf({
            g,
            controller: t.controller,
            source: source ?? undefined,
            events: [],
            targets,
            x: 0,
            memo: {},
            trigger: t.info
        }, a));
    g.triggers = g.triggers.filter((x)=>x.id !== t.id);
    g.stack.push({
        kind: 'ability',
        id: `a${g.nextId++}`,
        source: t.source,
        sourceName: t.sourceName,
        controller: t.controller,
        text: ability.text,
        program,
        targets,
        x: entersX(ability, source, t.info, g),
        ...division ? {
            division
        } : {},
        trigger: t.info,
        ...ability.condition ? {
            condition: ability.condition
        } : {}
    });
    events.push({
        type: 'triggered',
        source: t.source.id,
        text: ability.text,
        controller: t.controller
    });
    announceTargets(g.stack[g.stack.length - 1], events, g);
}
export function answerTriggerTargets(g, player, modes, targets, events) {__u[3282]=1;
    const p = g.pending;
    if (p?.kind !== 'trigger_targets' || p.player !== player) throw new RulesError('No triggered ability is waiting for targets.');
    const t = g.triggers.find((x)=>x.id === p.trigger);
    if (!t) throw new RulesError('That triggered ability is gone.');
    const ability = abilityOf(g, t);
    if (ability.modes) {__u[3283]=1;
        if (!modes?.length && ability.modes.min > 0) {__u[3284]=1;
            const used = usedModes(g, t.source, ability);
            const anyLegal = ability.modes.options.some((m, i)=>!used.includes(i) && (m.targets ?? []).every((s)=>{__u[3285]=1;
                    const c = targetingAs(true, ()=>targetCandidates(g, t.controller, s, abilitySource(g, t.source.id) ?? null));
                    return c.length >= targetsRequired(g, t.controller, s, c);
                }));
            if (!anyLegal) {__u[3286]=1;
                g.pending = null;
                g.triggers = g.triggers.filter((x)=>x !== t);
                return;
            }
        }
    }
    g.pending = null;
    putOnStack(g, t, events, {
        ...modes ? {
            modes
        } : {},
        targets
    });
}
export function announceTargets(entry, events, g) {__u[3287]=1;
    if (g) {__u[3288]=1;
        const me = entry.controller;
        const crime = entry.targets.flat().some((t)=>{__u[3289]=1;
            if (t.kind === 'player') return t.player !== me;
            if (t.kind === 'ability') {__u[3290]=1;
                const other = g.stack.find((s)=>s.kind === 'ability' && s.id === t.entry);
                return Boolean(other && other.controller !== me);
            }
            const o = g.objects[t.id];
            if (!o) return false;
            if (o.zone === 'battlefield' || o.zone === 'stack') return o.controller !== me;
            return o.zone === 'graveyard' && o.owner !== me;
        });
        if (crime) events.push({
            type: 'crime',
            player: me
        });
    }
    const seen = new Set();
    for (const t of entry.targets.flat()){__u[3291]=1;
        if (t.kind !== 'object' || seen.has(t.id)) continue;
        seen.add(t.id);
        events.push({
            type: 'became_target',
            object: t.id,
            ...entry.kind === 'spell' ? {
                spell: entry.object
            } : {
                entry: entry.id
            },
            controller: entry.controller
        });
    }
}
export function triggerContext(g, controller, source, info, ability) {__u[3292]=1;
    return {
        g,
        controller,
        source,
        sourceZcc: source.zcc,
        events: [],
        targets: [],
        x: ability ? entersX(ability, source, info, g) : 0,
        memo: {},
        trigger: info
    };
}
function entersX(ability, source, info, g) {__u[3293]=1;
    if (source && ability.trigger.type === 'enters' && info.object?.id === source.id) return source.x ?? 0;
    if (source && g && ability.trigger.type === 'cast' && ability.trigger.self && source.zone === 'stack') {__u[3294]=1;
        const entry = g.stack.find((e)=>e.kind === 'spell' && e.object === source.id);
        return entry?.x ?? 0;
    }
    if (ability.trigger.type === 'cast' && info.x !== undefined) return info.x;
    if (g && ability.trigger.type === 'activate' && ability.trigger.self && info.entry) {__u[3295]=1;
        const entry = g.stack.find((e)=>e.kind === 'ability' && e.id === info.entry);
        return entry?.x ?? 0;
    }
    return 0;
}
function collectExileKeywords(g, batch) {__u[3296]=1;
    for (const e of batch){__u[3297]=1;
        if (e.type === 'step' && e.step === 'upkeep') {__u[3298]=1;
            for (const id of g.zones.exile){__u[3299]=1;
                const o = g.objects[id];
                const suspend = o.suspended || g.cards[o.card]?.faces[0]?.keywords.some((k)=>k.id === 'suspend');
                if (!suspend || o.owner !== g.active || !(o.counters.time ?? 0)) continue;
                g.triggers.push({
                    id: `t${g.nextId++}`,
                    controller: o.owner,
                    source: {
                        id: o.id,
                        zcc: o.zcc
                    },
                    sourceName: g.cards[o.card].faces[0].name,
                    ability: {
                        kind: 'triggered',
                        text: 'Suspend — remove a time counter',
                        trigger: {
                            type: 'phase',
                            step: 'upkeep',
                            whose: 'you'
                        },
                        effects: [
                            {
                                type: 'suspend_tick'
                            }
                        ]
                    },
                    info: {}
                });
            }
        }
        if (e.type === 'drew' && e.nth === 1) {__u[3300]=1;
            const o = g.objects[e.object];
            const face = o ? g.cards[o.card]?.faces[0] : undefined;
            if (o && o.zone === 'hand' && face?.keywords.some((k)=>k.id === 'miracle' && k.cost && /^(\{[^}]+\})+$/.test(k.cost))) {__u[3301]=1;
                g.triggers.push({
                    id: `t${g.nextId++}`,
                    controller: o.owner,
                    source: {
                        id: o.id,
                        zcc: o.zcc
                    },
                    sourceName: face.name,
                    ability: {
                        kind: 'triggered',
                        text: 'Miracle',
                        trigger: {
                            type: 'drew'
                        },
                        effects: [
                            {
                                type: 'miracle_cast'
                            }
                        ]
                    },
                    info: {}
                });
                e.revealed = true;
            }
        }
        if (e.type === 'discarded' && e.madness) {__u[3302]=1;
            const o = g.objects[e.object];
            if (!o || o.zone !== 'exile') continue;
            g.triggers.push({
                id: `t${g.nextId++}`,
                controller: o.owner,
                source: {
                    id: o.id,
                    zcc: o.zcc
                },
                sourceName: g.cards[o.card].faces[0].name,
                ability: {
                    kind: 'triggered',
                    text: 'Madness',
                    trigger: {
                        type: 'discarded'
                    },
                    effects: [
                        {
                            type: 'madness_cast'
                        }
                    ]
                },
                info: {}
            });
        }
    }
}
function collectTurnTriggers(g, batch) {__u[3303]=1;
    if (!g.turnTriggers?.length) return;
    if (g.turnTriggers.some((t)=>t.turn < g.turn)) g.turnTriggers = g.turnTriggers.filter((t)=>t.turn >= g.turn);
    for (const event of batch){__u[3304]=1;
        for (const t of g.turnTriggers ?? []){__u[3305]=1;
            const source = abilitySource(g, t.source.id);
            if (!source || !programRuns(t.ability)) continue;
            const infos = matchTrigger(t.ability.trigger, {
                g,
                event,
                source,
                controller: t.controller,
                sourceLeft: false,
                batch,
                ...t.targets ? {
                    targets: t.targets
                } : {}
            });
            for (const info of infos){__u[3306]=1;
                if (t.ability.condition && !evalCondition(t.ability.condition, {
                    ...triggerContext(g, t.controller, source, info, t.ability),
                    ...t.targets ? {
                        targets: t.targets
                    } : {}
                })) continue;
                g.triggers.push({
                    id: `t${g.nextId++}`,
                    controller: t.controller,
                    source: t.source,
                    sourceName: t.sourceName,
                    ability: t.ability,
                    info,
                    ...t.targets ? {
                        boundTargets: t.targets
                    } : {}
                });
            }
        }
    }
}
function collectDelayed(g, batch) {__u[3307]=1;
    if (g.delayed.some((d)=>d.on && d.createdTurn !== g.turn)) g.delayed = g.delayed.filter((d)=>!d.on || d.createdTurn === g.turn);
    for (const e of batch){__u[3308]=1;
        if (e.type === 'moved' && e.from === 'battlefield' && g.delayed.some((d)=>d.leaves?.id === e.object)) {__u[3309]=1;
            const o = g.objects[e.object];
            for (const d of [
                ...g.delayed
            ]){__u[3310]=1;
                if (d.leaves?.id !== e.object || (o ? o.zcc !== d.leaves.zcc + 1 : !d.leavesAnyZone)) continue;
                g.delayed = g.delayed.filter((x)=>x.id !== d.id);
                if (!d.leavesAnyZone && e.to !== 'graveyard' && e.to !== 'exile') continue;
                g.triggers.push({
                    id: `t${g.nextId++}`,
                    controller: d.controller,
                    source: d.source,
                    sourceName: d.sourceName,
                    ability: {
                        kind: 'triggered',
                        text: d.text,
                        trigger: {
                            type: 'leaves',
                            subject: {
                                ref: 'self'
                            }
                        },
                        effects: d.effects
                    },
                    info: {
                        ...d.info,
                        object: {
                            id: e.object,
                            zcc: o ? o.zcc : d.leaves.zcc + 1
                        }
                    },
                    boundTargets: []
                });
            }
            continue;
        }
        if (e.type === 'cast') {__u[3311]=1;
            for (const d of [
                ...g.delayed
            ]){__u[3312]=1;
                if (!d.on || e.player !== d.controller) continue;
                const spell = g.objects[e.object];
                if (!spell || !matchesFilter(g, spell, {
                    ...d.on.filter,
                    zone: 'stack'
                }, {
                    controller: d.controller
                })) continue;
                g.delayed = g.delayed.filter((x)=>x.id !== d.id);
                g.triggers.push({
                    id: `t${g.nextId++}`,
                    controller: d.controller,
                    source: d.source,
                    sourceName: d.sourceName,
                    ability: {
                        kind: 'triggered',
                        text: d.text,
                        trigger: {
                            type: 'cast',
                            who: 'you'
                        },
                        effects: d.effects
                    },
                    info: {
                        ...d.info,
                        object: {
                            id: spell.id,
                            zcc: spell.zcc
                        },
                        player: e.player,
                        ...((x)=>x ? {
                                x
                            } : {})(g.stack.find((s)=>s.kind === 'spell' && s.object === spell.id)?.x)
                    },
                    boundTargets: d.targets
                });
            }
            continue;
        }
        if (e.type !== 'step') continue;
        for (const d of [
            ...g.delayed
        ]){__u[3313]=1;
            const isMain = e.step === 'main1' || e.step === 'main2';
            if (d.on || d.leaves || !(d.step === e.step || d.step === 'main' && isMain)) continue;
            if (d.whose === 'you' && g.active !== d.controller) continue;
            if (d.whosePlayer !== undefined && g.active !== d.whosePlayer) continue;
            if (d.step === 'upkeep' ? g.turn <= d.createdTurn : g.turn === d.createdTurn && d.createdStep === e.step) continue;
            if (d.inTurn !== undefined && d.inTurn !== g.extraTurn) continue;
            g.delayed = g.delayed.filter((x)=>x.id !== d.id);
            g.triggers.push({
                id: `t${g.nextId++}`,
                controller: d.controller,
                source: d.source,
                sourceName: d.sourceName,
                ability: {
                    kind: 'triggered',
                    text: d.text,
                    trigger: {
                        type: 'phase',
                        step: d.step,
                        whose: 'each'
                    },
                    effects: d.effects
                },
                info: d.info ?? {},
                boundTargets: d.targets
            });
        }
    }
}
function grantedKeywords(all, printed) {__u[3314]=1;
    const left = new Map();
    for (const k of printed)left.set(k.id, (left.get(k.id) ?? 0) + 1);
    return all.filter((k)=>{__u[3315]=1;
        const n = left.get(k.id) ?? 0;
        if (n > 0) {__u[3316]=1;
            left.set(k.id, n - 1);
            return false;
        }
        return true;
    });
}

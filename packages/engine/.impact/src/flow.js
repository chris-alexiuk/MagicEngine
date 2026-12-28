import { dredgeOptions } from './dredge.js';
import { phasingStep } from './phasing.js';
import { checkDungeonDone } from './dungeons.js';
import { abilitySource, chars, charsChanged, hasKeyword, hasRule, hasType, isPermanentCard, letGo, matchesFilter, printedAbilities, SHADOW, toughness, typesSettled, withStableChars } from './characteristics.js';
import { needsSecondDamageStep, newCombat, promptAttackers, promptNextBlocker, startBlockers, startCombatDamage } from './combat.js';
import { emptyPool } from './mana.js';
import { canAttach, canEnchantPlayer, destroyTogether } from './permanents.js';
import { recheckTargets, runResolution, startResolution } from './resolve.js';
import { evalCondition, newTurnLog } from './conditions.js';
import { casts, turnHistory } from './history.js';
import { applyControlEffects } from './control.js';
import { keptManaColors, legendRuleExempt, manaBecomes, maxHandSize, playerRule, untapLimits } from './player-rules.js';
import { promptAsEnters } from './as-enters.js';
import { checkDayNight, syncDayNight } from './day-night.js';
import { preparedSource } from './prepare.js';
import { checkDesignations } from './designations.js';
import { prunePermissions } from './permissions.js';
import { shuffleInPlace } from './rng.js';
import { addLore, sagaDone } from './sagas.js';
import { collectTriggers, stackTriggers, triggerContext } from './triggers.js';
import { STEPS } from './types.js';
import { apnap } from './resolve.js';
import { controlAsTurnBegins, decidesFor } from './control-player.js';
import { drawCard, faceOf, fleeting, livePlayers, moveObject, nameOf, nextPlayer, obj, pairedPartner, setTapped, zoneList } from './zones.js';
function stepHasPriority(step) {__u[1957]=1;
    return step !== 'untap' && step !== 'cleanup';
}
export function givePriority(g, player) {__u[1958]=1;
    g.priority = player;
    g.passed = [];
}
export function settle(g, events, unchanged = false) {__u[1959]=1;
    let passed = 0;
    for(let guard = 0; guard < 1000; guard++){__u[1960]=1;
        if (unchanged) {__u[1961]=1;
            if (SHADOW) nothingToSettle(g);
        } else {__u[1962]=1;
            letGo();
            if (g.over) return;
            returnExiledUntil(g, events);
            collectTriggers(g, events);
            if (g.pending || !g.started) return;
            if (promptAsEnters(g, events)) return;
            applyControlEffects(g, events);
            syncDayNight(g, events);
            checkDesignations(g, events);
            checkStateBasedActions(g, events);
            if (g.over || g.pending) return;
            if (returnExiledUntil(g, events)) continue;
        }
        if (g.priority === null) return;
        if (g.triggers.length) {__u[1963]=1;
            stackTriggers(g, events);
            if (g.pending) return;
            unchanged = false;
            continue;
        }
        if (g.players[g.priority].lost) g.priority = nextPlayer(g, g.priority);
        if (passed < 5000 && passesUnasked(g, g.priority)) {__u[1964]=1;
            passed++;
            guard = 0;
            unchanged = passPriority(g, g.priority, events);
            continue;
        }
        events.push({
            type: 'priority',
            player: g.priority
        });
        return;
    }
    throw new Error('settle did not converge');
}
function nothingToSettle(g) {__u[1965]=1;
    const { cards, ...rest } = g;
    const was = JSON.stringify(rest);
    const copy = {
        ...JSON.parse(was),
        cards
    };
    const events = [];
    collectTriggers(copy, events);
    applyControlEffects(copy, events);
    syncDayNight(copy, events);
    checkDesignations(copy, events);
    checkStateBasedActions(copy, events);
    const { cards: _c, ...now } = copy;
    if (events.length || JSON.stringify(now) !== was) throw new Error('something was left to settle after a pass that only handed on priority');
}
function passesUnasked(g, player) {__u[1966]=1;
    const how = g.players[player].passes;
    if (!how || decidesFor(g, player) !== player) return false;
    if (how === 'between_mains') return g.active !== player || !g.stack.length && g.step !== 'main1' && g.step !== 'main2';
    return livePlayers(g).some((p)=>g.players[p].passes !== 'always');
}
function returnExiledUntil(g, events) {__u[1967]=1;
    if (!g.exiledUntil?.length) return false;
    let changed = false;
    for (const link of [
        ...g.exiledUntil
    ]){__u[1968]=1;
        if (link.monarch) {__u[1969]=1;
            const now = g.monarch ?? null;
            if (now === link.monarch.was) continue;
            if (now === null || now === link.monarch.controller) {__u[1970]=1;
                link.monarch.was = now;
                continue;
            }
        } else {__u[1971]=1;
            const src = g.objects[link.source.id];
            if (src && src.zone === 'battlefield' && src.zcc === link.source.zcc) continue;
        }
        g.exiledUntil = g.exiledUntil.filter((l)=>l !== link);
        const o = g.objects[link.object.id];
        if (!o || o.zone !== 'exile' || o.zcc !== link.object.zcc) continue;
        if (link.returnTo === 'hand') moveObject(g, o.id, 'hand', events);
        else moveObject(g, o.id, 'battlefield', events, {
            controller: o.owner
        });
        changed = true;
    }
    return changed;
}
export function passPriority(g, player, events) {__u[1972]=1;
    events.push({
        type: 'passed',
        player
    });
    if (!g.passed.includes(player)) g.passed.push(player);
    const everyone = livePlayers(g);
    if (everyone.every((p)=>g.passed.includes(p))) {__u[1973]=1;
        letGo();
        g.passed = [];
        if (g.stack.length > 0) {__u[1974]=1;
            g.priority = null;
            resolveTop(g, events);
        } else {__u[1975]=1;
            g.priority = null;
            endStep(g, events);
        }
        return false;
    }
    g.priority = nextPlayer(g, player);
    return true;
}
export function resolveTop(g, events) {__u[1976]=1;
    const entry = g.stack[g.stack.length - 1];
    if (!entry) return;
    if (entry.kind === 'ability' && (!entry.program || entry.program.manual)) {__u[1977]=1;
        g.pending = {
            kind: 'manual_resolution',
            player: entry.controller,
            text: entry.text,
            sourceName: entry.sourceName
        };
        return;
    }
    if (entry.kind === 'spell') {__u[1978]=1;
        const o = obj(g, entry.object);
        const face = faceOf(g, o);
        if (isPermanentCard(face)) {__u[1979]=1;
            resolvePermanentSpell(g, entry, o, events);
            return;
        }
        if (!entry.program || entry.program.manual) {__u[1980]=1;
            g.pending = {
                kind: 'manual_resolution',
                player: entry.controller,
                text: face.oracle,
                sourceName: face.name
            };
            return;
        }
    }
    if (entry.kind === 'ability' && entry.condition) {__u[1981]=1;
        const source = abilitySource(g, entry.source.id);
        const ok = source ? evalCondition(entry.condition, {
            ...triggerContext(g, entry.controller, source, entry.trigger ?? {}),
            sourceZcc: entry.source.zcc,
            x: entry.x
        }) : false;
        if (!ok) {__u[1982]=1;
            finishResolution(g, entry, events);
            return;
        }
    }
    const targets = recheckTargets(g, entry);
    if (!targets) {__u[1983]=1;
        if (entry.kind === 'spell') moveObject(g, entry.object, 'graveyard', events);
        events.push({
            type: 'fizzled',
            entry
        });
        finishResolution(g, entry, events);
        return;
    }
    startResolution(g, entry, targets);
    continueResolution(g, events);
}
export function continueResolution(g, events, answer) {__u[1984]=1;
    const entry = g.resolving.entry;
    if (!runResolution(g, events, answer)) return;
    if (g.endTurn) {__u[1985]=1;
        endTheTurn(g, events);
        return;
    }
    if (entry.kind === 'spell') {__u[1986]=1;
        const o = g.objects[entry.object];
        if (o && o.zone === 'stack') toGraveyardAfterResolving(g, o, events);
    }
    finishResolution(g, entry, events);
}
function resolvePermanentSpell(g, entry, o, events) {__u[1987]=1;
    if (o.spellCopy) {__u[1988]=1;
        delete o.spellCopy;
        o.token = true;
    }
    if (entry.program?.specs.length) {__u[1989]=1;
        const targets = recheckTargets(g, entry);
        const target = targets?.[0]?.[0];
        const enchanted = target?.kind === 'object' ? g.objects[target.id] : undefined;
        if (target?.kind === 'player') {__u[1990]=1;
            moveObject(g, o.id, 'battlefield', events, {
                controller: entry.controller
            });
            o.attachedToPlayer = target.player;
            events.push({
                type: 'attached',
                object: o.id,
                to: target.player,
                player: true
            });
            finishResolution(g, entry, events);
            return;
        }
        if (!enchanted && o.bestowed) {__u[1991]=1;
            delete o.bestowed;
        } else if (!enchanted) {__u[1992]=1;
            moveObject(g, o.id, 'graveyard', events);
            events.push({
                type: 'fizzled',
                entry
            });
            finishResolution(g, entry, events);
            return;
        } else {__u[1993]=1;
            moveObject(g, o.id, 'battlefield', events, {
                controller: entry.controller
            });
            o.attachedTo = {
                id: enchanted.id,
                zcc: enchanted.zcc
            };
            g.clock++;
            events.push({
                type: 'attached',
                object: o.id,
                to: enchanted.id
            });
            finishResolution(g, entry, events);
            return;
        }
    }
    const sneak = o.cast?.paid?.includes('sneak') ? entry.costLKI?.attackTarget : undefined;
    moveObject(g, o.id, 'battlefield', events, {
        controller: entry.controller,
        x: entry.x,
        ...sneak ? {
            tapped: true
        } : {}
    });
    if (sneak && g.combat && g.combat.attackersDeclared && hasType(g, o, 'Creature')) g.combat.attackers[o.id] = {
        zcc: o.zcc,
        target: {
            ...sneak
        },
        blocked: false,
        blockers: []
    };
    finishResolution(g, entry, events);
}
export function completeManualResolution(g, events) {__u[1994]=1;
    const entry = g.stack[g.stack.length - 1];
    g.pending = null;
    if (!entry) return;
    if (entry.kind === 'spell') {__u[1995]=1;
        const o = g.objects[entry.object];
        if (o && o.zone === 'stack') toGraveyardAfterResolving(g, o, events);
    }
    finishResolution(g, entry, events);
}
function toGraveyardAfterResolving(g, o, events) {__u[1996]=1;
    if (o.spellCopy) {__u[1997]=1;
        removeObjectEntirely(g, o.id);
        return;
    }
    const toHand = printedAbilities(faceOf(g, o)).some((a)=>a.kind === 'static' && a.effect.type === 'resolve_to_hand' && evalCondition(a.effect.condition, {
            g,
            controller: o.controller,
            source: o,
            events: [],
            targets: [],
            x: 0,
            memo: {}
        }));
    const rebound = !toHand && o.cast?.from === 'hand' && (o.reboundGranted === o.zcc || printedAbilities(faceOf(g, o)).some((a)=>a.kind === 'static' && a.effect.type === 'rebound'));
    if (rebound) {__u[1998]=1;
        const controller = o.controller;
        moveObject(g, o.id, 'exile', events);
        g.delayed.push({
            id: `d${g.nextId++}`,
            controller,
            source: {
                id: o.id,
                zcc: o.zcc
            },
            sourceName: nameOf(g, o),
            text: 'rebound',
            step: 'upkeep',
            whose: 'you',
            createdTurn: g.turn,
            createdStep: g.step,
            effects: [
                {
                    type: 'cast_free',
                    what: {
                        ref: 'self'
                    }
                }
            ],
            targets: []
        });
        return;
    }
    const half = g.cards[o.card]?.layout === 'adventure' && o.face > 0 && !o.copyOf && !toHand && !o.exileOnLeave ? faceOf(g, o) : undefined;
    if (half?.subtypes.includes('Omen')) {__u[1999]=1;
        const owner = o.owner;
        moveObject(g, o.id, 'library', events);
        if (o.zone === 'library') {__u[2000]=1;
            shuffleInPlace(g, zoneList(g, 'library', owner));
            events.push({
                type: 'shuffled',
                player: owner
            });
        }
        return;
    }
    if (half?.subtypes.includes('Adventure')) {__u[2001]=1;
        const controller = o.controller;
        moveObject(g, o.id, 'exile', events);
        if (o.zone === 'exile') (g.mayPlay ??= []).push({
            object: {
                id: o.id,
                zcc: o.zcc
            },
            player: controller,
            mode: 'cast',
            lastTurn: Number.MAX_SAFE_INTEGER,
            face: 0
        });
        return;
    }
    moveObject(g, o.id, toHand ? 'hand' : 'graveyard', events);
}
const sameEntry = (a, b)=>a === b || (a.kind === 'spell' && b.kind === 'spell' ? a.object === b.object : a.kind === 'ability' && b.kind === 'ability' && a.id === b.id);
function finishResolution(g, entry, events) {__u[2002]=1;
    g.stack = g.stack.filter((e)=>!sameEntry(e, entry));
    events.push({
        type: 'resolved',
        entry
    });
    givePriority(g, g.active);
}
function nextStepAfter(step) {__u[2003]=1;
    const i = STEPS.indexOf(step);
    return i >= 0 && i < STEPS.length - 1 ? STEPS[i + 1] : null;
}
function extraPhaseStep(g, next) {__u[2004]=1;
    const endsPhase = g.step === 'main1' || g.step === 'main2' || g.step === 'end_of_combat';
    if (!endsPhase) return next;
    const x = g.inExtra;
    if (x && g.step === 'end_of_combat' && x.main && !x.mainNow) {__u[2005]=1;
        x.mainNow = true;
        return 'main2';
    }
    const queued = g.extraPhases?.shift();
    if (queued) {__u[2006]=1;
        g.inExtra = {
            main: queued.main,
            then: x ? x.then : next ?? 'end'
        };
        if (queued.begin) {__u[2007]=1;
            const b = queued.begin;
            g.delayed.push({
                id: `d${g.nextId++}`,
                controller: b.controller,
                source: b.source,
                sourceName: b.sourceName,
                text: `${b.sourceName}: at the beginning of that combat`,
                step: 'beginning_of_combat',
                createdTurn: g.turn,
                createdStep: g.step,
                effects: b.effects,
                targets: []
            });
        }
        return 'beginning_of_combat';
    }
    if (x) {__u[2008]=1;
        delete g.inExtra;
        return x.then;
    }
    return next;
}
function endTheTurn(g, events) {__u[2009]=1;
    const onlyCombat = g.endTurn === 'combat';
    delete g.endTurn;
    for (const e of [
        ...g.stack
    ].reverse()){__u[2010]=1;
        if (e.kind !== 'spell') continue;
        const o = g.objects[e.object];
        if (!o || o.zone !== 'stack') continue;
        if (o.spellCopy) removeObjectEntirely(g, o.id);
        else moveObject(g, o.id, 'exile', events);
    }
    g.stack = [];
    g.priority = null;
    g.passed = [];
    checkStateBasedActions(g, events);
    if (g.over) return;
    if (onlyCombat) {__u[2011]=1;
        collectTriggers(g, events);
        g.step = 'end_of_combat';
        endStep(g, events);
        return;
    }
    g.combat = null;
    delete g.inExtra;
    delete g.extraPhases;
    emptyManaPools(g, true);
    collectTriggers(g, events);
    beginStep(g, 'cleanup', events);
}
function emptyManaPools(g, combatEnds) {__u[2012]=1;
    for (const p of Object.values(g.players)){__u[2013]=1;
        const keep = keptManaColors(g, p.id);
        const becomes = manaBecomes(g, p.id);
        const pool = emptyPool();
        for (const c of keep)pool[c] = p.pool[c];
        if (becomes) {__u[2014]=1;
            for (const c of Object.keys(p.pool))if (!keep.has(c)) pool[becomes] += p.pool[c];
        }
        p.pool = pool;
        const survives = (r)=>keep.has(r.color) || (r.keep === 'end_of_turn' ? g.step !== 'cleanup' : r.keep === 'end_of_combat' ? !combatEnds : false);
        const kept = (p.restricted ?? []).flatMap((r)=>{__u[2015]=1;
            if (survives(r)) return [
                r
            ];
            const { keep: _k, ...rest } = r;
            return becomes ? [
                {
                    ...rest,
                    color: becomes
                }
            ] : [];
        });
        if (kept.length) p.restricted = kept;
        else delete p.restricted;
    }
}
export function endStep(g, events) {__u[2016]=1;
    emptyManaPools(g, g.step === 'end_of_combat');
    if (g.step === 'end_of_combat' && g.effects.some((e)=>e.endOfCombat)) g.effects = g.effects.filter((e)=>!e.endOfCombat);
    if (g.step === 'cleanup') {__u[2017]=1;
        if (g.extraCleanup) {__u[2018]=1;
            beginStep(g, 'cleanup', events);
            return;
        }
        beginNextTurn(g, events);
        return;
    }
    let next = nextStepAfter(g.step);
    if (g.step === 'declare_attackers' && g.combat && Object.keys(g.combat.attackers).length === 0) {__u[2019]=1;
        next = 'end_of_combat';
    }
    if (g.step === 'combat_damage' && needsSecondDamageStep(g)) {__u[2020]=1;
        next = 'combat_damage';
    }
    if (g.step === 'end_of_combat') {__u[2021]=1;
        g.combat = null;
    }
    next = extraPhaseStep(g, next);
    while(next === 'beginning_of_combat' && takeSkip(g, 'combat')){__u[2022]=1;
        g.step = 'end_of_combat';
        next = extraPhaseStep(g, 'main2');
    }
    beginStep(g, next ?? 'cleanup', events);
}
function takeSkip(g, kind) {__u[2023]=1;
    const sk = g.players[g.active]?.skipNext;
    if (!sk) return false;
    if (kind === 'combat' && sk.combatAllTurn === g.turn) return true;
    if (kind === 'combat' && sk.combatThisTurn !== undefined) {__u[2024]=1;
        const now = sk.combatThisTurn === g.turn;
        delete sk.combatThisTurn;
        if (now) return true;
    }
    if (!sk[kind]) return false;
    sk[kind]--;
    return true;
}
export function drawStepDraws(g, events) {__u[2025]=1;
    while(g.drawStep?.length){__u[2026]=1;
        const player = g.drawStep.shift();
        const dredge = dredgeOptions(g, player);
        if (dredge.length) {__u[2027]=1;
            g.pending = {
                kind: 'dredge',
                player,
                candidates: dredge
            };
            return true;
        }
        drawCard(g, player, events);
    }
    delete g.drawStep;
    return false;
}
function beginNextTurn(g, events) {__u[2028]=1;
    const takeExtra = ()=>{__u[2029]=1;
        while(g.extraTurns?.length && (g.players[g.extraTurns[0].player]?.lost || playerRule(g, g.extraTurns[0].player, 'skip_extra_turns')))g.extraTurns.shift();
        return g.extraTurns?.shift();
    };
    let base = g.inOrder ?? g.active;
    let extra = takeExtra();
    let player = extra?.player ?? nextPlayer(g, base);
    for(let guard = 0; guard < 1000 && g.players[player]?.skipNext?.turn; guard++){__u[2030]=1;
        g.players[player].skipNext.turn--;
        if (!extra) base = player;
        extra = takeExtra();
        player = extra?.player ?? nextPlayer(g, base);
    }
    g.inOrder = base;
    beginTurn(g, player, events, extra);
}
export function beginTurn(g, player, events, extra) {__u[2031]=1;
    delete g.extraPhases;
    delete g.inExtra;
    const previousCasts = g.turn > 0 ? casts(g).filter((c)=>c.player === g.active).length : undefined;
    g.lastTurnLog = g.turnLog;
    g.turnLog = newTurnLog();
    turnHistory(g);
    g.turn++;
    g.active = player;
    if (!extra) g.inOrder = player;
    if (extra) g.extraTurn = extra.id;
    else delete g.extraTurn;
    if (extra?.unpreventable) g.unpreventableTurn = g.turn;
    controlAsTurnBegins(g, player);
    g.players[player].turnsBegun = (g.players[player].turnsBegun ?? 0) + 1;
    const skips = g.players[player].skipNext;
    if (skips?.combatTurn) {__u[2032]=1;
        skips.combatTurn--;
        skips.combatAllTurn = g.turn;
    }
    g.extraCleanup = false;
    for (const p of Object.values(g.players))p.landsPlayedThisTurn = 0;
    prunePermissions(g);
    if (g.effects.some((e)=>e.untilTurnOf === player)) g.effects = g.effects.filter((e)=>e.untilTurnOf !== player);
    endStanding(g, (s)=>s.untilTurnOf === player);
    if (g.prevention.some((p)=>p.untilTurnOf === player)) g.prevention = g.prevention.filter((p)=>p.untilTurnOf !== player);
    if (g.turnTriggers?.some((t)=>t.untilTurnOf === player)) g.turnTriggers = g.turnTriggers.filter((t)=>t.untilTurnOf !== player);
    for (const id of g.zones.battlefield){__u[2033]=1;
        const o = g.objects[id];
        if (o.goadedBy?.includes(player)) {__u[2034]=1;
            o.goadedBy = o.goadedBy.filter((p)=>p !== player || o.goadedForGood?.includes(p));
            if (!o.goadedBy.length) delete o.goadedBy;
        }
    }
    events.push({
        type: 'turn_began',
        turn: g.turn,
        player
    });
    checkDayNight(g, previousCasts, events);
    beginStep(g, 'untap', events);
}
export function beginStep(g, step, events) {__u[2035]=1;
    if (step === 'upkeep' && playerRule(g, g.active, 'skip_upkeep')) {__u[2036]=1;
        beginStep(g, 'draw', events);
        return;
    }
    g.step = step;
    g.priority = null;
    g.passed = [];
    if (step === 'upkeep') {__u[2037]=1;
        const ps = g.players[g.active];
        ps.upkeeps = [
            ...(ps.upkeeps ?? []).slice(-1),
            ++g.clock
        ];
    }
    events.push({
        type: 'step',
        step
    });
    if (step === 'beginning_of_combat') g.turnLog.combatPhases = (g.turnLog.combatPhases ?? 0) + 1;
    switch(step){
        case 'untap':__u[2038]=1;
            {__u[2039]=1;
                if (takeSkip(g, 'untap') || playerRule(g, g.active, 'skip_untap')) {__u[2040]=1;
                    for (const id of g.zones.battlefield)if (g.objects[id].controller === g.active) g.objects[id].sick = false;
                    beginStep(g, 'upkeep', events);
                    return;
                }
                phasingStep(g, events);
                const optional = g.zones.battlefield.filter((id)=>{__u[2041]=1;
                    const o = g.objects[id];
                    return o.controller === g.active && o.tapped && hasRule(g, o, 'may_not_untap');
                });
                if (optional.length) {__u[2042]=1;
                    g.pending = {
                        kind: 'keep_tapped',
                        player: g.active,
                        candidates: optional
                    };
                    return;
                }
                untapStep(g, events, []);
                return;
            }
        case 'draw':__u[2043]=1;
            {__u[2044]=1;
                const skip = g.turn === 1 && g.order.length === 2;
                if (!skip && !playerRule(g, g.active, 'skip_draw') && !takeSkip(g, 'draw')) {__u[2045]=1;
                    g.drawStep = [
                        g.active
                    ];
                }
                for (const p of apnap(g))for(let n = p === g.active ? 0 : playerRule(g, p, 'draw_during_others'); n > 0; n--)(g.drawStep ??= []).push(p);
                if (drawStepDraws(g, events)) return;
                break;
            }
        case 'main1':__u[2046]=1;
            for (const id of [
                ...g.zones.battlefield
            ]){__u[2047]=1;
                const o = g.objects[id];
                if (o.controller === g.active) addLore(g, o, events);
            }
            break;
        case 'beginning_of_combat':__u[2048]=1;
            g.combat = newCombat();
            break;
        case 'declare_attackers':__u[2049]=1;
            if (promptAttackers(g)) return;
            break;
        case 'declare_blockers':__u[2050]=1;
            startBlockers(g, events);
            if (g.pending) return;
            break;
        case 'combat_damage':__u[2051]=1;
            startCombatDamage(g, events);
            if (g.pending) return;
            break;
        case 'cleanup':__u[2052]=1;
            {__u[2053]=1;
                collectTriggers(g, events);
                startCleanup(g, events);
                return;
            }
        default:__u[2054]=1;
            break;
    }
    if (stepHasPriority(step)) givePriority(g, g.active);
}
export function untapStep(g, events, keep, chosen = []) {__u[2055]=1;
    const held = new Set(g.zones.battlefield.filter((id)=>g.objects[id].controller === g.active && hasRule(g, g.objects[id], 'doesnt_untap')));
    let allowed = null;
    const limits = untapLimits(g, g.active);
    if (limits.length) {__u[2056]=1;
        const locked = (o)=>(o.untapLocks ?? []).some((l)=>{__u[2057]=1;
                const s = g.objects[l.id];
                const there = Boolean(s && s.zone === 'battlefield' && s.zcc === l.zcc);
                return there && (l.while === 'present' || (l.while === 'controlled' ? s.controller === l.controller : s.tapped));
            });
        allowed = new Set(g.zones.battlefield.filter((id)=>{__u[2058]=1;
            const o = g.objects[id];
            return o.controller === g.active && o.tapped && !o.skipUntap && !o.exerted && !locked(o) && !keep.includes(id) && !held.has(id);
        }));
        let j = 0;
        for (const l of limits){__u[2059]=1;
            const matching = [
                ...allowed
            ].filter((id)=>!l.filter || matchesFilter(g, g.objects[id], l.filter, {
                    controller: l.source.controller,
                    source: l.source
                }));
            if (matching.length <= l.n) continue;
            const pick = chosen[j++];
            if (!pick) {__u[2060]=1;
                g.pending = {
                    kind: 'untap_limit',
                    player: g.active,
                    candidates: matching,
                    n: l.n,
                    keep: [
                        ...keep
                    ],
                    chosen: chosen.map((c)=>[
                            ...c
                        ])
                };
                return;
            }
            for (const id of matching)if (!pick.includes(id)) allowed.delete(id);
        }
    }
    for (const id of g.zones.battlefield){__u[2061]=1;
        const o = g.objects[id];
        if (o.controller !== g.active) continue;
        o.sick = false;
        const exerted = o.exerted;
        delete o.exerted;
        if (o.skipUntap) {__u[2062]=1;
            o.skipUntap--;
            if (!o.skipUntap) delete o.skipUntap;
            continue;
        }
        if (exerted) continue;
        if (o.untapLocks) {__u[2063]=1;
            o.untapLocks = o.untapLocks.filter((l)=>{__u[2064]=1;
                const s = g.objects[l.id];
                const there = Boolean(s && s.zone === 'battlefield' && s.zcc === l.zcc);
                return there && (l.while === 'present' || (l.while === 'controlled' ? s.controller === l.controller : s.tapped));
            });
            if (o.untapLocks.length) continue;
            delete o.untapLocks;
        }
        if (keep.includes(id)) continue;
        if (!held.has(id) && (!allowed || !o.tapped || allowed.has(id))) setTapped(g, id, false, events);
    }
    for (const p of g.order){__u[2065]=1;
        if (p === g.active || !playerRule(g, p, 'untap_during_others')) continue;
        for (const id of g.zones.battlefield){__u[2066]=1;
            const o = g.objects[id];
            if (o.controller === p && o.tapped) setTapped(g, id, false, events);
        }
    }
    for (const id of g.zones.battlefield){__u[2067]=1;
        const o = g.objects[id];
        if (o.tapped && o.controller !== g.active && hasRule(g, o, 'untap_during_others')) setTapped(g, id, false, events);
    }
    pruneDurations(g, events);
    beginStep(g, 'upkeep', events);
}
function startCleanup(g, events) {__u[2068]=1;
    g.extraCleanup = false;
    const hand = zoneList(g, 'hand', g.active);
    const max = maxHandSize(g, g.active);
    const excess = max === null ? 0 : hand.length - max;
    if (excess > 0) {__u[2069]=1;
        g.pending = {
            kind: 'discard_to_hand_size',
            player: g.active,
            count: excess
        };
        return;
    }
    finishCleanup(g, events);
}
export function finishCleanup(g, events) {__u[2070]=1;
    turnEffectsEnd(g, events);
    const acted = checkStateBasedActions(g, events) || g.triggers.length > 0;
    if (g.over || g.pending) return;
    if (acted) {__u[2071]=1;
        g.extraCleanup = true;
        givePriority(g, g.active);
        return;
    }
    endStep(g, events);
}
function turnEffectsEnd(g, events) {__u[2072]=1;
    for (const id of [
        ...g.zones.battlefield,
        ...g.phasedOut ?? []
    ]){__u[2073]=1;
        const o = g.objects[id];
        if (!o) continue;
        if (!o.damage || !hasRule(g, o, 'damage_not_removed')) o.damage = 0;
        delete o.regenShields;
        if (o.copyRevert) {__u[2074]=1;
            const prev = o.copyRevert[0];
            if (prev) o.copyOf = prev;
            else delete o.copyOf;
            delete o.copyRevert;
        }
    }
    g.effects = g.effects.filter((e)=>e.until !== 'eot' && !(e.throughTurn !== undefined && e.throughTurn <= g.turn) && (e.filter || e.objects.some((r)=>g.objects[r.id]?.zcc === r.zcc)));
    g.prevention = g.prevention.filter((p)=>p.untilTurnOf !== undefined);
    endStanding(g, (s)=>s.until === 'eot' || s.throughTurn !== undefined && s.throughTurn <= g.turn);
    applyControlEffects(g, events);
}
function endStanding(g, over) {__u[2075]=1;
    const done = g.zones.command.filter((id)=>g.objects[id]?.stands && over(g.objects[id].stands));
    if (!done.length) return;
    g.zones.command = g.zones.command.filter((id)=>!done.includes(id));
    for (const id of done)delete g.objects[id];
    g.clock++;
}
export function pruneDurations(g, events) {__u[2076]=1;
    const held = (r)=>{__u[2077]=1;
        const s = g.objects[r.id];
        return Boolean(s && s.zone === 'battlefield' && s.zcc === r.zcc && s.tapped);
    };
    const before = g.effects.length;
    const present = (r)=>{__u[2078]=1;
        const s = g.objects[r.id];
        return Boolean(s && s.zone === 'battlefield' && s.zcc === r.zcc && (!r.player || s.controller === r.player));
    };
    for (const e of g.effects){__u[2079]=1;
        if (!e.whileCounter) continue;
        const still = e.objects.filter((r)=>{__u[2080]=1;
            const s = g.objects[r.id];
            return Boolean(s && s.zone === 'battlefield' && s.zcc === r.zcc && (s.counters[e.whileCounter] ?? 0) > 0);
        });
        if (still.length !== e.objects.length) e.objects = still;
    }
    g.effects = g.effects.filter((e)=>(!e.whileTapped || held(e.whileTapped)) && (!e.whilePresent || present(e.whilePresent)) && (!e.whileExiled || g.objects[e.whileExiled.id]?.zone === 'exile' && g.objects[e.whileExiled.id].zcc === e.whileExiled.zcc) && (!e.whileCounter || e.objects.length > 0));
    if (g.effects.length === before) return false;
    applyControlEffects(g, events);
    return true;
}
export function checkStateBasedActions(g, events) {__u[2081]=1;
    let any = false;
    for(let round = 0; round < 100; round++){__u[2082]=1;
        if (pruneDurations(g, events)) any = true;
        collectTriggers(g, events);
        const losers = [];
        const toGraveyard = new Set();
        const toDestroy = new Set();
        const unattach = [];
        const unbestow = new Set();
        const vanish = [];
        let changed = false;
        for (const id of g.zones.battlefield){__u[2083]=1;
            const o = g.objects[id];
            if (!o.pairedWith) continue;
            const partner = pairedPartner(g, o);
            if (!partner || !chars(g, o).types.includes('Creature') || !chars(g, partner).types.includes('Creature')) {__u[2084]=1;
                delete o.pairedWith;
                if (partner) delete partner.pairedWith;
                changed = true;
            }
        }
        for (const p of livePlayers(g))if (checkDungeonDone(g, p, events)) changed = true;
        const legendGroup = withStableChars(g, ()=>{__u[2085]=1;
            const winner = livePlayers(g).find((p)=>g.players[p].wonByEffect);
            if (winner) {__u[2086]=1;
                delete g.players[winner].wonByEffect;
                if (!cantWin(g, winner)) {__u[2087]=1;
                    for (const q of livePlayers(g))if (q !== winner && !cantLose(g, q)) losers.push({
                        player: q,
                        reason: `${g.players[winner].name} won the game`
                    });
                }
            }
            for (const p of livePlayers(g)){__u[2088]=1;
                const ps = g.players[p];
                if (cantLose(g, p)) {__u[2089]=1;
                    ps.drewFromEmptyLibrary = false;
                    continue;
                }
                if (ps.life <= 0 && !playerRule(g, p, 'no_lose_for_life')) losers.push({
                    player: p,
                    reason: 'life total 0 or less'
                });
                else if (ps.drewFromEmptyLibrary) losers.push({
                    player: p,
                    reason: 'drew from an empty library'
                });
                else if (ps.poison >= 10) losers.push({
                    player: p,
                    reason: 'ten poison counters'
                });
                else if (g.config.format === 'commander' && Object.values(g.commanderDamage[p] ?? {}).some((n)=>n >= 21)) {__u[2090]=1;
                    losers.push({
                        player: p,
                        reason: '21 combat damage from one commander'
                    });
                }
                ps.drewFromEmptyLibrary = false;
            }
            if (SHADOW && Object.values(g.objects).some((o)=>(o.token || o.spellCopy || o.prepareOf) && !fleeting(g).includes(o.id))) throw new Error('a token or a copy is missing from the list of them');
            g.fleeting = fleeting(g).filter((id)=>g.objects[id]);
            for (const id of g.fleeting){__u[2091]=1;
                const o = g.objects[id];
                if (o.token && o.zone !== 'battlefield') vanish.push(o.id);
                else if (o.spellCopy && o.zone !== 'stack') vanish.push(o.id);
                else if (o.prepareOf && (o.zone !== 'exile' || !preparedSource(g, o))) vanish.push(o.id);
            }
            const settled = typesSettled(g);
            for (const id of g.zones.battlefield){__u[2092]=1;
                const o = g.objects[id];
                const plus = o.counters['+1/+1'] ?? 0;
                const minus = o.counters['-1/-1'] ?? 0;
                if (plus > 0 && minus > 0) {__u[2093]=1;
                    const n = Math.min(plus, minus);
                    o.counters['+1/+1'] = plus - n;
                    o.counters['-1/-1'] = minus - n;
                    charsChanged();
                    changed = true;
                }
                if (o.unsized && !g.asEnters?.some((e)=>e.object === id)) delete o.unsized;
                const face = faceOf(g, o);
                const types = settled ? face.types : chars(g, o).types;
                if (types.includes('Creature') && !o.unsized) {__u[2094]=1;
                    const t = toughness(g, o);
                    if (t <= 0) toGraveyard.add(id);
                    else if (o.damage >= t && !hasKeyword(g, o, 'indestructible')) toDestroy.add(id);
                    else if (o.deathtouched && !hasKeyword(g, o, 'indestructible')) toDestroy.add(id);
                }
                if (o.deathtouched) delete o.deathtouched;
                if (types.includes('Planeswalker') && (o.counters.loyalty ?? 0) <= 0 && !o.unsized) toGraveyard.add(id);
                if (face.subtypes.includes('Saga') && sagaDone(g, o)) toGraveyard.add(id);
                if (!o.attachedTo && !o.becameAura && !face.subtypes.includes('Aura')) continue;
                if (face.subtypes.includes('Aura') && face.keywords.some((k)=>k.id === 'enchant' && k.player)) {__u[2095]=1;
                    if (!o.attachedToPlayer || !canEnchantPlayer(g, o, o.attachedToPlayer)) toGraveyard.add(id);
                } else if (face.subtypes.includes('Aura') && face.keywords.some((k)=>k.id === 'enchant' && k.filter)) {__u[2096]=1;
                    const to = o.attachedTo && g.objects[o.attachedTo.id];
                    if (!to || to.zcc !== o.attachedTo.zcc || !canAttach(g, o, to)) (o.bestowed ? unbestow : toGraveyard).add(id);
                } else if (o.becameAura) {__u[2097]=1;
                    const to = o.attachedTo && g.objects[o.attachedTo.id];
                    if (!to || to.zcc !== o.attachedTo.zcc || !canAttach(g, o, to)) toGraveyard.add(id);
                } else if (o.attachedTo && face.subtypes.includes('Equipment')) {__u[2098]=1;
                    const to = g.objects[o.attachedTo.id];
                    if (!to || to.zcc !== o.attachedTo.zcc || !canAttach(g, o, to)) unattach.push(id);
                }
            }
            return findLegendRuleGroup(g, toGraveyard);
        });
        if (!losers.length && !toGraveyard.size && !toDestroy.size && !unattach.length && !unbestow.size && !vanish.length && !changed && !legendGroup) {__u[2099]=1;
            if (promptCommanderReturn(g)) return true;
            return any;
        }
        any = true;
        for (const id of unbestow){__u[2100]=1;
            const o = g.objects[id];
            delete o.attachedTo;
            delete o.bestowed;
            g.clock++;
        }
        for (const id of vanish)removeObjectEntirely(g, id);
        for (const id of unattach){__u[2101]=1;
            const at = g.objects[id].attachedTo;
            if (at) events.push({
                type: 'unattached',
                object: id,
                from: at.id,
                fromZcc: at.zcc
            });
            delete g.objects[id].attachedTo;
        }
        destroyTogether(g, [
            ...toDestroy
        ].filter((id)=>!toGraveyard.has(id)).map((id)=>g.objects[id]), events, {}, toGraveyard);
        for (const l of losers)playerLoses(g, l.player, l.reason, events);
        if (g.over) return true;
        if (legendGroup) {__u[2102]=1;
            g.pending = {
                kind: 'legend_rule',
                player: legendGroup.player,
                name: legendGroup.name,
                objects: legendGroup.objects
            };
            return true;
        }
    }
    return any;
}
function promptCommanderReturn(g) {__u[2103]=1;
    const waiting = (g.commanderReturns ?? []).filter((e)=>{__u[2104]=1;
        const o = g.objects[e.id];
        return o && o.zcc === e.zcc && (o.zone === 'graveyard' || o.zone === 'exile') && !g.players[o.owner].lost;
    });
    if (!waiting.length) {__u[2105]=1;
        delete g.commanderReturns;
        return false;
    }
    g.commanderReturns = waiting;
    const o = g.objects[waiting[0].id];
    g.pending = {
        kind: 'commander_zone',
        player: o.owner,
        object: o.id,
        zone: o.zone
    };
    return true;
}
function findLegendRuleGroup(g, leaving) {__u[2106]=1;
    const groups = new Map();
    const settled = typesSettled(g);
    for (const id of g.zones.battlefield){__u[2107]=1;
        if (leaving.has(id)) continue;
        const o = g.objects[id];
        if (settled && o.ringBearer === undefined && !faceOf(g, o).supertypes.includes('Legendary')) continue;
        const legendary = chars(g, o).supertypes.includes('Legendary');
        if (!legendary || legendRuleExempt(g, o)) continue;
        const key = `${o.controller}\u0000${chars(g, o).name}`;
        groups.set(key, [
            ...groups.get(key) ?? [],
            id
        ]);
    }
    for (const [key, ids] of groups){__u[2108]=1;
        if (ids.length > 1) {__u[2109]=1;
            const [player, name] = key.split('\u0000');
            return {
                player,
                name,
                objects: ids
            };
        }
    }
    return null;
}
function removeObjectEntirely(g, id) {__u[2110]=1;
    const o = g.objects[id];
    if (!o) return;
    if (o.spellCopy && (g.turnTriggers?.some((t)=>t.source.id === id) || g.delayed.some((d)=>d.source.id === id))) {__u[2111]=1;
        (g.ceased ??= {})[id] = {
            card: o.card,
            face: o.face,
            ...o.copyOf ? {
                copyOf: {
                    ...o.copyOf
                }
            } : {},
            owner: o.owner,
            controller: o.controller,
            zcc: o.zcc
        };
    }
    if (o.zone === 'stack') g.stack = g.stack.filter((e)=>!(e.kind === 'spell' && e.object === id));
    else {__u[2112]=1;
        const list = zoneList(g, o.zone, o.owner);
        const i = list.indexOf(id);
        if (i >= 0) list.splice(i, 1);
    }
    if (o.phasedOut) g.phasedOut = (g.phasedOut ?? []).filter((x)=>x !== id);
    delete g.objects[id];
}
export function cantLose(g, p) {__u[2113]=1;
    if (playerRule(g, p, 'cant_lose') || playerRule(g, p, 'opponents_cant_win')) return true;
    return livePlayers(g).some((q)=>q !== p && playerRule(g, q, 'cant_win_opponents_cant_lose') > 0);
}
export function cantWin(g, p) {__u[2114]=1;
    return playerRule(g, p, 'cant_win_opponents_cant_lose') > 0 || livePlayers(g).some((q)=>q !== p && playerRule(g, q, 'opponents_cant_win') > 0);
}
export function playerLoses(g, player, reason, events) {__u[2115]=1;
    const ps = g.players[player];
    if (ps.lost) return;
    ps.lost = true;
    events.push({
        type: 'player_lost',
        player,
        reason
    });
    for (const o of Object.values(g.objects))if (o.owner === player) removeObjectEntirely(g, o.id);
    const casting = g.stack.flatMap((e)=>e.kind === 'spell' && e.controller === player && g.objects[e.object] ? [
            e.object
        ] : []);
    g.stack = g.stack.filter((e)=>e.controller !== player);
    g.effects = g.effects.filter((e)=>e.control !== player);
    for (const zone of [
        'library',
        'hand',
        'graveyard'
    ])g.zones[zone][player] = [];
    const theirChoice = g.pending && g.pending.player === player ? g.pending.kind : null;
    if (theirChoice) g.pending = null;
    if (g.combat) g.combat.toDeclareBlockers = g.combat.toDeclareBlockers.filter((p)=>p !== player);
    const remaining = livePlayers(g);
    if (g.initiative === player && remaining.length) {__u[2116]=1;
        g.initiative = g.active !== player && remaining.includes(g.active) ? g.active : nextPlayer(g, player);
        events.push({
            type: 'initiative',
            player: g.initiative
        });
    }
    if (g.monarch === player && remaining.length) {__u[2117]=1;
        g.monarch = g.active !== player && remaining.includes(g.active) ? g.active : nextPlayer(g, player);
        events.push({
            type: 'monarch',
            player: g.monarch
        });
    }
    if (remaining.length <= 1) {__u[2118]=1;
        g.winner = remaining[0] ?? null;
        g.over = true;
        g.priority = null;
        events.push({
            type: 'game_over',
            winner: g.winner
        });
        return;
    }
    for (const id of casting)moveObject(g, id, 'exile', events);
    applyControlEffects(g, events);
    if (g.priority === player) g.priority = nextPlayer(g, player);
    if (theirChoice === 'declare_blockers' && g.active !== player) {__u[2119]=1;
        promptNextBlocker(g, events);
        if (!g.pending) givePriority(g, g.active);
    }
    g.passed = g.passed.filter((p)=>p !== player);
    if (theirChoice && !g.pending && g.priority === null && g.step === 'cleanup' && g.active !== player && !g.resolving) {__u[2120]=1;
        checkStateBasedActions(g, events);
        if (!g.pending && !g.over) {__u[2121]=1;
            g.extraCleanup = true;
            givePriority(g, g.active);
        }
        return;
    }
    if (g.active === player && g.started) {__u[2122]=1;
        g.stack = [];
        g.combat = null;
        delete g.inExtra;
        delete g.extraPhases;
        turnEffectsEnd(g, events);
        for (const p of Object.values(g.players)){__u[2123]=1;
            p.pool = emptyPool();
            delete p.restricted;
        }
        beginNextTurn(g, events);
    }
}

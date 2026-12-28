import { cloneState, freeze } from './clone.js';
import { inGame } from './kinds.js';
import { activationProhibited, castProhibition, loyaltyProhibited } from './cast-bans.js';
import { drawOrDredge } from './dredge.js';
import { unlockHalf } from './rooms.js';
import { drawStepDraws, untapStep } from './flow.js';
import { OrderNeeded, deciding, lookingAhead } from './instead.js';
import { STEPS } from './types.js';
import { abilitySources, livePlayers } from './zones.js';
import { auraTargetSpec } from './permanents.js';
import { helperChoices, helperKeywords, helpWith, payHelpers } from './helpers-cost.js';
import { ensureFaceDownDefs, faceDownFace, FACE_DOWN_KEYWORDS } from './face-down.js';
import { fitsTargets } from './targets-filter.js';
import { amountOf } from './resolve.js';
import { assignCombatDamage, declareAttackers, declareBlockers, promptNextBlocker } from './combat.js';
import { canActivateTapAbilities, chars, hasRule, holdOn, letGo, hasType, isPermanentCard, manaAbilities, staticsOf, withStableChars } from './characteristics.js';
import { grantedKeywordOff, hasKeyword, matchesFilter, objectAbilities, power, printedAbilities, staticConditionHolds } from './characteristics.js';
import { evalCondition } from './conditions.js';
import { checkStateBasedActions, completeManualResolution, continueResolution, finishCleanup, givePriority, passPriority, playerLoses, settle } from './flow.js';
import { MANA_COLORS, reduceCostBy, parseManaCost } from './mana.js';
import { canPayMana, lastSpentRestricted, OTHER_PURPOSE, payMana } from './spending.js';
const UNLOCK = {
    kind: 'unlock'
};
const FACE_UP = {
    kind: 'face_up'
};
import { asksCardOfX, atX, abilityCostReductions, autoTap, checkOtherCosts, costAsks, costLKI, defaultCostChoices, lifeCost, payOtherCosts, runManaAbility, runPayment, sacrificeCandidates, withRandomDiscards } from './payment.js';
import { onlyWhether, planAutoTap, planManaOnly, settlePhyrexian } from './autotap.js';
import { appendProgram, activatedAbilities, checkModes, flatten, recordModes, spellPrograms, usesOf } from './program.js';
import { answerOpening } from './setup.js';
import { chooseTargets, divisionFor, targetingAs, withTargetKicks } from './targets.js';
import { announceTargets, answerTriggerTargets } from './triggers.js';
import { RulesError } from './types.js';
import { flashPermission, landsAllowed, onceFreeCastKey, playerRule, ruleAllows } from './player-rules.js';
import { preparedSource, unprepare } from './prepare.js';
import { bestowedFace, fusedFace, manaValueOf } from './zones.js';
import { answerAsEnters } from './as-enters.js';
import { applyCostFloor, applyCostModifiers } from './costs.js';
import { castableForItsCosts, permissionTax, exileOnLeavePermission, freePermission, graveyardLandPermission, graveyardPermissionCosts, graveyardPermissionExiles, graveyardPermissionUsed, mayPlayFrom, permissionCost, permittedFace, topLifeOnly } from './permissions.js';
import { counterBlocked, lifeLoss, replaceQuantity } from './quantities.js';
import { drawCard, enteringBanned, faceOf, moveObject, nameOf, obj, setTapped, zoneList, discardCard } from './zones.js';
export function apply(state, action) {__u[0]=1;
    const p = state.pending;
    if (p?.kind === 'choose_option' && p.resume && action.type === 'choose') {__u[1]=1;
        if (action.player !== p.player) return {
            ok: false,
            error: 'You have no choice to make.'
        };
        const at = action.answer.kind === 'choose_option' ? p.options.indexOf(action.answer.choice) : -1;
        if (at < 0) return {
            ok: false,
            error: 'That is not one of the options.'
        };
        const { pending: _asked, ...rest } = state;
        const asIt = {
            ...rest,
            pending: p.resume.pending ?? null
        };
        const again = attempt(asIt, p.resume.action, [
            ...p.resume.answers,
            p.resume.keys[at]
        ]);
        return again.ok ? again : {
            ok: true,
            state: asIt,
            events: []
        };
    }
    return attempt(state, action, []);
}
export function foresee(state, action) {__u[2]=1;
    return attempt(state, action, null);
}
export function applyInPlace(state, action) {__u[3]=1;
    if (state.pending?.kind === 'choose_option' && state.pending.resume) return null;
    const events = [];
    if (action.type !== 'pass') letGo();
    try {__u[4]=1;
        deciding([], ()=>settle(state, events, handle(state, action, events) === true));
        holdOn(state, !state.pending && !state.over && state.priority !== null);
        return events;
    } catch (err) {__u[5]=1;
        letGo();
        if (err instanceof RulesError || err instanceof OrderNeeded) return null;
        throw err;
    }
}
function attempt(state, action, answers) {__u[6]=1;
    const { cards, history, lastHistory, ...rest } = state;
    const g = {
        ...cloneState(rest),
        cards,
        ...history ? {
            history: [
                ...history
            ]
        } : {},
        ...lastHistory ? {
            lastHistory
        } : {}
    };
    const events = [];
    const run = ()=>{__u[7]=1;
        handle(g, action, events);
        settle(g, events);
    };
    try {__u[8]=1;
        if (answers) deciding(answers, run);
        else lookingAhead(run);
        return {
            ok: true,
            state: g,
            events
        };
    } catch (err) {__u[9]=1;
        if (err instanceof RulesError) return {
            ok: false,
            error: err.message
        };
        if (err instanceof OrderNeeded && answers) {__u[10]=1;
            const labels = uniqueLabels(err.options.map((o)=>o.label));
            const pending = {
                kind: 'choose_option',
                player: err.player,
                options: labels,
                text: err.text,
                sourceName: err.sourceName,
                resume: {
                    action,
                    keys: err.options.map((o)=>o.key),
                    answers,
                    ...state.pending ? {
                        pending: state.pending
                    } : {}
                }
            };
            return {
                ok: true,
                state: {
                    ...state,
                    pending
                },
                events: []
            };
        }
        throw err;
    }
}
function uniqueLabels(labels) {__u[11]=1;
    const seen = new Map();
    return labels.map((label)=>{__u[12]=1;
        const n = (seen.get(label) ?? 0) + 1;
        seen.set(label, n);
        return n > 1 || labels.filter((l)=>l === label).length > 1 ? `${label} (${n})` : label;
    });
}
function handle(g, a, events) {__u[13]=1;
    if (g.over) throw new RulesError('The game is over.');
    if (!g.players[a.player] || g.players[a.player].lost) throw new RulesError('That player is not in the game.');
    switch(a.type){
        case 'concede':__u[14]=1;
            playerLoses(g, a.player, 'conceded', events);
            return;
        case 'choose':__u[15]=1;
            return choose(g, a.player, a.answer, events);
        case 'activate_mana':__u[16]=1;
            return activateMana(g, a.player, a.object, a.ability, a.choice, events, a.costs, a.bonus, a.autoTap);
        case 'manual':__u[17]=1;
            return manual(g, a.player, a.op, events);
    default:__u[18]=1;}
    if (g.pending) throw new RulesError(`Waiting for ${g.players[g.pending.player].name} to choose (${g.pending.kind}).`);
    if (g.priority !== a.player) throw new RulesError('You don’t have priority.');
    if ((a.type === 'cast' || a.type === 'activate') && splitSecond(g)) throw new RulesError('A spell with split second is on the stack.');
    switch(a.type){
        case 'pass':__u[19]=1;
            return passPriority(g, a.player, events);
        case 'play_land':__u[20]=1;
            return playLand(g, a.player, a.object, a.face ?? 0, events);
        case 'turn_face_up':__u[21]=1;
            return turnFaceUp(g, a.player, a.object, a.autoTap ?? false, events);
        case 'unlock':__u[22]=1;
            return unlockDoor(g, a.player, a.object, a.half, a.autoTap ?? false, events);
        case 'foretell':__u[23]=1;
        case 'plot':__u[24]=1;
        case 'suspend':__u[25]=1;
            return exileToCastLater(g, a.player, a.object, a.type, a.autoTap ?? false, events);
        case 'cast':__u[26]=1;
            return cast(g, castArgsOf(a), events);
        case 'activate':__u[27]=1;
            return activate(g, a.player, a.object, a.ability, {
                x: a.x ?? 0,
                autoTap: a.autoTap ?? false,
                targets: a.targets,
                modes: a.modes,
                costs: a.costs ?? {},
                divide: a.divide
            }, events);
        case 'activate_manual':__u[28]=1;
            return activateManual(g, a.player, a.object, a.line, a.autoTap ?? false, events);
        default:__u[29]=1;
            throw new RulesError(`There is no action “${String(a.type)}”.`);
    }
}
function choose(g, player, answer, events) {__u[30]=1;
    const p = g.pending;
    if (!p || p.player !== player) throw new RulesError('You have no choice to make.');
    if (p.kind !== answer.kind) throw new RulesError(`Expected a ${p.kind} answer.`);
    switch(answer.kind){
        case 'mulligan':__u[31]=1;
        case 'bottom_cards':__u[32]=1;
        case 'opening_battlefield':__u[33]=1;
            answerOpening(g, player, answer, events);
            return;
        case 'discard_to_hand_size':__u[34]=1;
            {__u[35]=1;
                const count = p.count;
                const ids = answer.objects;
                const hand = zoneList(g, 'hand', player);
                if (ids.length !== count || new Set(ids).size !== ids.length || !ids.every((id)=>hand.includes(id))) {__u[36]=1;
                    throw new RulesError(`Choose exactly ${count} card(s) from your hand to discard.`);
                }
                g.pending = null;
                for (const id of ids)discardCard(g, id, events);
                finishCleanup(g, events);
                return;
            }
        case 'dredge':__u[37]=1;
            {__u[38]=1;
                const candidates = p.candidates;
                if (answer.object !== null && !candidates.includes(answer.object)) throw new RulesError('Choose a card with dredge in your graveyard, or draw.');
                g.pending = null;
                drawOrDredge(g, player, answer.object, events);
                if (!drawStepDraws(g, events)) givePriority(g, g.active);
                return;
            }
        case 'keep_tapped':__u[39]=1;
            {__u[40]=1;
                const candidates = p.candidates;
                if (new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id)=>candidates.includes(id))) {__u[41]=1;
                    throw new RulesError('Choose permanents you may leave tapped.');
                }
                g.pending = null;
                untapStep(g, events, answer.objects);
                return;
            }
        case 'untap_limit':__u[42]=1;
            {__u[43]=1;
                const q = p;
                if (new Set(answer.objects).size !== answer.objects.length || answer.objects.length !== q.n || !answer.objects.every((id)=>q.candidates.includes(id))) {__u[44]=1;
                    throw new RulesError(`Choose ${q.n} of these permanents to untap.`);
                }
                g.pending = null;
                untapStep(g, events, q.keep, [
                    ...q.chosen,
                    answer.objects
                ]);
                return;
            }
        case 'legend_rule':__u[45]=1;
            {__u[46]=1;
                const objects = p.objects;
                if (!objects.includes(answer.keep)) throw new RulesError('Choose one of the legendary permanents to keep.');
                g.pending = null;
                for (const id of objects)if (id !== answer.keep) moveObject(g, id, 'graveyard', events);
                if (g.step === 'cleanup' && g.priority === null) {__u[47]=1;
                    checkStateBasedActions(g, events);
                    if (!g.pending && !g.over) {__u[48]=1;
                        g.extraCleanup = true;
                        givePriority(g, g.active);
                    }
                }
                return;
            }
        case 'commander_zone':__u[49]=1;
            {__u[50]=1;
                const q = p;
                g.pending = null;
                g.commanderReturns = (g.commanderReturns ?? []).filter((e)=>e.id !== q.object);
                const o = g.objects[q.object];
                if (answer.move && o && o.zone === q.zone) moveObject(g, q.object, 'command', events);
                if (g.step === 'cleanup' && g.priority === null) {__u[51]=1;
                    checkStateBasedActions(g, events);
                    if (!g.pending && !g.over) {__u[52]=1;
                        g.extraCleanup = true;
                        givePriority(g, g.active);
                    }
                }
                return;
            }
        case 'manual_resolution':__u[53]=1;
            if (g.resolving) {__u[54]=1;
                g.pending = null;
                continueResolution(g, events, answer);
            } else completeManualResolution(g, events);
            return;
        case 'declare_attackers':__u[55]=1;
            g.pending = null;
            declareAttackers(g, answer.attacks, events, answer.exert ?? [], answer.enlist ?? []);
            givePriority(g, g.active);
            return;
        case 'declare_blockers':__u[56]=1;
            declareBlockers(g, player, answer.blocks, events);
            promptNextBlocker(g, events);
            if (!g.pending) givePriority(g, g.active);
            return;
        case 'assign_combat_damage':__u[57]=1;
            assignCombatDamage(g, answer.assignments, events);
            if (!g.pending) givePriority(g, g.active);
            return;
        case 'trigger_targets':__u[58]=1;
            answerTriggerTargets(g, player, answer.modes, answer.targets, events);
            return;
        case 'as_enters':__u[59]=1;
            answerAsEnters(g, player, answer, events);
            return;
        case 'scry':__u[60]=1;
        case 'surveil':__u[61]=1;
        case 'discard':__u[62]=1;
        case 'may':__u[63]=1;
        case 'pay':__u[64]=1;
        case 'search':__u[65]=1;
        case 'sacrifice':__u[66]=1;
        case 'proliferate':__u[67]=1;
        case 'choose_objects':__u[68]=1;
        case 'choose_option':__u[69]=1;
        case 'copy_targets':__u[70]=1;
        case 'cast_free':__u[71]=1;
            if (!g.resolving) throw new RulesError('Nothing is resolving.');
            g.pending = null;
            continueResolution(g, events, answer);
            return;
    default:__u[72]=1;}
}
export function splitSecond(g) {__u[73]=1;
    return g.stack.some((e)=>e.kind === 'spell' && g.objects[e.object] && hasKeyword(g, g.objects[e.object], 'split_second'));
}
export function exileActionCost(face, kind) {__u[74]=1;
    const kw = face.keywords.find((k)=>k.id === kind && k.cost && /^(\{[^}]+\})+$/.test(k.cost) && (kind !== 'suspend' || k.n));
    if (!kw) return null;
    return kind === 'foretell' ? '{2}' : kw.cost;
}
export function exileActionMana(g, player, costText, kind) {__u[75]=1;
    const cost = parseManaCost(costText);
    for (const id of abilitySources(g)){__u[76]=1;
        const o = g.objects[id];
        if (o.controller !== player) continue;
        for (const a of objectAbilities(g, o)){__u[77]=1;
            if (a.kind === 'static' && a.effect.type === 'special_action_discount' && a.effect.action === kind) cost.generic = Math.max(0, cost.generic - Number(a.effect.amount ?? 0));
        }
    }
    return cost;
}
export function exileActionTiming(g, player, face, kind) {__u[78]=1;
    const sorcery = g.active === player && (g.step === 'main1' || g.step === 'main2') && g.stack.length === 0;
    if (kind === 'foretell') return g.active === player;
    if (kind === 'plot') return sorcery;
    const instant = face.types.includes('Instant') || face.keywords.some((k)=>k.id === 'flash') || playerRule(g, player, 'flash') > 0;
    return instant || sorcery;
}
function exileToCastLater(g, player, id, kind, wantsAutoTap, events) {__u[79]=1;
    const o = obj(g, id);
    if (o.zone !== 'hand' || o.owner !== player) throw new RulesError(`You can only ${kind} a card from your hand.`);
    const face = faceOf(g, o);
    const costText = exileActionCost(face, kind);
    if (!costText) throw new RulesError(`${face.name} can’t be ${kind === 'suspend' ? 'suspended' : `${kind}ted`.replace('tt', 't')}.`);
    if (!exileActionTiming(g, player, face, kind)) throw new RulesError(`You can’t ${kind} ${face.name} now.`);
    const cost = exileActionMana(g, player, costText, kind);
    if (wantsAutoTap) autoTap(g, player, cost, 0, events);
    if (!payMana(g, player, cost, 0, OTHER_PURPOSE)) throw new RulesError(`Not enough mana to pay ${costText}.`);
    moveObject(g, id, 'exile', events);
    if (kind === 'foretell') o.foretold = g.turn;
    if (kind === 'plot') o.plotted = g.turn;
    if (kind === 'suspend') {__u[80]=1;
        o.suspended = true;
        o.counters.time = face.keywords.find((k)=>k.id === 'suspend').n;
    }
    givePriority(g, player);
}
function unlockDoor(g, player, id, half, wantsAutoTap, events) {__u[81]=1;
    const o = obj(g, id);
    if (o.zone !== 'battlefield' || o.controller !== player || !o.unlocked) throw new RulesError('You can only unlock a Room you control.');
    if (o.unlocked[half]) throw new RulesError('That door is already unlocked.');
    if (g.active !== player || g.step !== 'main1' && g.step !== 'main2' || g.stack.length > 0) throw new RulesError('Doors can be unlocked only during your main phase while the stack is empty.');
    const cost = parseManaCost(g.cards[o.card].faces[half].manaCost);
    if (cost.unsupported.length || cost.x) throw new RulesError('That unlock cost isn’t supported yet.');
    if (wantsAutoTap) autoTap(g, player, cost, 0, events, [], UNLOCK);
    if (!payMana(g, player, cost, 0, UNLOCK)) throw new RulesError('Not enough mana to unlock that door.');
    unlockHalf(g, o, half, events);
    givePriority(g, player);
}
function turnFaceUp(g, player, id, wantsAutoTap, events) {__u[82]=1;
    const o = obj(g, id);
    if (!o.faceDown || o.zone !== 'battlefield' || o.controller !== player) throw new RulesError('You can only turn a face-down permanent you control face up.');
    const costText = faceUpCost(g, o);
    if (!costText) throw new RulesError('That can’t be turned face up.');
    const cost = parseManaCost(costText);
    if (cost.unsupported.length || cost.x) throw new RulesError(`Paying ${costText} isn’t supported yet.`);
    if (wantsAutoTap) autoTap(g, player, cost, 0, events, [], FACE_UP);
    if (!payMana(g, player, cost, 0, FACE_UP)) throw new RulesError(`Not enough mana to pay ${costText}.`);
    const face = g.cards[o.card].faces[o.face] ?? g.cards[o.card].faces[0];
    delete o.faceDown;
    if (face.keywords.some((k)=>k.id === 'megamorph') && !counterBlocked(g, o, '+1/+1')) {__u[83]=1;
        const n = replaceQuantity(g, 'counters', 1, {
            player: o.controller,
            object: o,
            counter: '+1/+1'
        });
        if (n > 0) {__u[84]=1;
            o.counters['+1/+1'] = (o.counters['+1/+1'] ?? 0) + n;
            events.push({
                type: 'counters',
                object: id,
                counter: '+1/+1',
                delta: n,
                by: o.controller
            });
        }
    }
    for (const a of face.abilities){__u[85]=1;
        if (a.kind !== 'static' || a.effect.type !== 'as_turned_face_up') continue;
        const counter = String(a.effect.counter);
        if (counterBlocked(g, o, counter)) continue;
        const n = replaceQuantity(g, 'counters', Number(a.effect.amount ?? 1), {
            player: o.controller,
            object: o,
            counter
        });
        if (n > 0) {__u[86]=1;
            o.counters[counter] = (o.counters[counter] ?? 0) + n;
            events.push({
                type: 'counters',
                object: id,
                counter,
                delta: n,
                by: o.controller
            });
        }
    }
    events.push({
        type: 'turned_face_up',
        object: id
    });
    givePriority(g, player);
}
function playLand(g, player, id, faceIndex, events) {__u[87]=1;
    const o = obj(g, id);
    const def = g.cards[o.card];
    const face = def.faces[faceIndex];
    if (!face) throw new RulesError('That card has no such face.');
    const fromExile = (o.zone === 'exile' || o.zone === 'library' || o.zone === 'graveyard') && mayPlayFrom(g, player, o, 'land');
    const fromGraveyard = o.zone === 'graveyard' && o.owner === player && ruleAllows(g, player, 'lands_from_graveyard', o);
    const landKey = !fromExile && !fromGraveyard ? graveyardLandPermission(g, player, o) : null;
    if (!fromExile && !fromGraveyard && !landKey && (o.zone !== 'hand' || o.owner !== player)) throw new RulesError('You can only play lands from your hand.');
    if (!face.types.includes('Land')) throw new RulesError(`${face.name} isn’t a land.`);
    if ((o.zone === 'graveyard' || o.zone === 'library') && enteringBanned(g, o, o.zone)) throw new RulesError(`${face.name} can’t enter the battlefield from there.`);
    if (faceIndex > 0 && def.layout !== 'modal_dfc') throw new RulesError('Only modal double-faced cards can be played back face up.');
    if (g.active !== player) throw new RulesError('You can only play lands during your own turn.');
    if (g.step !== 'main1' && g.step !== 'main2') throw new RulesError('Lands can only be played during a main phase.');
    if (g.stack.length > 0) throw new RulesError('Lands can only be played while the stack is empty.');
    if (g.players[player].landsPlayedThisTurn >= landsAllowed(g, player)) throw new RulesError('You’ve already played a land this turn.');
    g.players[player].landsPlayedThisTurn++;
    if (landKey) (g.turnLog.graveyardCasts ??= []).push(landKey);
    const from = o.zone;
    moveObject(g, id, 'battlefield', events, {
        controller: player,
        face: faceIndex
    });
    events.push({
        type: 'land_played',
        player,
        object: id,
        from
    });
    givePriority(g, player);
}
function activateMana(g, player, id, index, choice, events, costs = {}, bonus = [], tapForCost = false) {__u[88]=1;
    const paying = (g.pending?.kind === 'manual_resolution' || g.pending?.kind === 'pay') && g.pending.player === player;
    const ab = g.objects[id] ? manaAbilities(g, g.objects[id])[index] : undefined;
    if (paying && ab?.timing === 'instant') throw new RulesError('That ability can be activated only as an instant.');
    if (!paying) {__u[89]=1;
        if (g.pending) throw new RulesError(`Waiting for ${g.players[g.pending.player].name} to choose.`);
        if (g.priority !== player) throw new RulesError('You don’t have priority.');
    }
    runManaAbility(g, player, id, index, choice, events, costs, bonus, tapForCost);
    if (!paying) givePriority(g, player);
}
const CASTABLE_ALT_FACES = new Set([
    'split',
    'modal_dfc',
    'adventure'
]);
function spellProgram(face, modes, holds, allModes = false) {__u[90]=1;
    if (isPermanentCard(face)) {__u[91]=1;
        const aura = auraTargetSpec(face);
        if (modes?.length) throw new RulesError(`${face.name} isn’t modal.`);
        return aura ? {
            specs: [
                aura
            ],
            effects: []
        } : null;
    }
    const programs = spellPrograms(face);
    if (!programs) {__u[92]=1;
        if (modes?.length) throw new RulesError(`${face.name} is resolved by hand; choose its modes as it resolves.`);
        return null;
    }
    return flatten(programs, modes, holds, allModes);
}
export function additionalMana(face) {__u[93]=1;
    return face.abilities.flatMap((a)=>a.kind === 'static' && a.effect.type === 'additional_mana' ? [
            a.effect
        ] : []);
}
export function addCost(into, extra) {__u[94]=1;
    into.generic += extra.generic;
    into.x += extra.x;
    into.hybrid.push(...extra.hybrid);
    into.unsupported.push(...extra.unsupported);
    into.phyrexian.push(...extra.phyrexian);
    for (const [c, n] of Object.entries(extra.specific))into.specific[c] = (into.specific[c] ?? 0) + (n ?? 0);
}
export const hasCostChoice = (face)=>face.abilities.some((a)=>a.kind === 'static' && a.effect.type === 'additional_cost_choice');
export function foldX(face, cost, x) {__u[95]=1;
    if (!cost.x) return;
    const xColor = face.abilities.find((a)=>a.kind === 'static' && a.effect.type === 'x_color');
    const c = xColor ? xColor.effect.color : undefined;
    if (c) cost.specific[c] = (cost.specific[c] ?? 0) + cost.x * x;
    else cost.generic += cost.x * x;
    cost.x = 0;
}
export function additionalCosts(face) {__u[96]=1;
    return face.abilities.flatMap((a)=>a.kind === 'static' && a.effect.type === 'additional_cost' ? [
            a.effect.cost
        ] : []);
}
export function targetLifeTax(g, player, targets) {__u[97]=1;
    let n = 0;
    const seen = new Set();
    for (const list of targets){__u[98]=1;
        for (const t of list){__u[99]=1;
            const id = t.kind === 'object' ? 'id' in t ? t.id : t.object : null;
            if (!id || seen.has(id)) continue;
            seen.add(id);
            const o = g.objects[id];
            if (!o || o.zone !== 'battlefield' || o.controller === player) continue;
            for (const a of objectAbilities(g, o))if (a.kind === 'static' && a.effect.type === 'target_life_tax') n += Number(a.effect.life ?? 0);
        }
    }
    return n;
}
export function castOptionsFor(g, player, o, face) {__u[100]=1;
    const own = castOptions(face);
    if (!GIVES_OPTIONS.some((k)=>inGame(g, k)) && !g.playerEffects?.length && !(o.zone === 'exile' && o.plotted !== undefined) && !(o.zone === 'hand' && g.cards[o.card]?.layout === 'split')) return own;
    const base = [
        ...own
    ];
    if (o.zone === 'graveyard' && o.owner === player && !face.types.includes('Land') && !base.some((x)=>x.id === 'escape')) {__u[101]=1;
        for (const [src, grant] of staticsOf(g, 'grant_escape')){__u[102]=1;
            if (src.controller !== player) continue;
            const filter = grant.effect.filter ?? {};
            if (!matchesFilter(g, o, filter, {
                controller: player,
                source: src,
                anyZone: true
            })) continue;
            base.push({
                type: 'cast_option',
                id: 'escape',
                kind: 'alternative',
                zone: 'graveyard',
                cost: {
                    mana: face.manaCost,
                    other: [
                        {
                            type: 'exile_cards',
                            amount: Number(grant.effect.exile ?? 0),
                            other: true
                        }
                    ]
                }
            });
            break;
        }
    }
    if (o.zone === 'graveyard' && o.owner === player && !face.types.includes('Land') && !base.some((x)=>x.id === 'retrace')) {__u[103]=1;
        for (const [src, a] of staticsOf(g, 'grant_retrace')){__u[104]=1;
            if (src.controller !== player || !staticConditionHolds(g, a.effect, src) || !matchesFilter(g, o, a.effect.filter ?? {}, {
                controller: player,
                source: src,
                anyZone: true
            })) continue;
            base.push({
                type: 'cast_option',
                id: 'retrace',
                kind: 'alternative',
                zone: 'graveyard',
                withManaCost: true,
                cost: {
                    other: [
                        {
                            type: 'discard',
                            amount: 1,
                            filter: {
                                types: [
                                    'Land'
                                ]
                            }
                        }
                    ]
                }
            });
            break;
        }
    }
    if (!face.types.includes('Land')) {__u[105]=1;
        for (const [src, a] of staticsOf(g, 'spell_keyword')){__u[106]=1;
            const given = a.effect.keywords?.flatMap((k)=>k.abilities ?? []);
            if (!given || src.controller !== player || a.effect.from && a.effect.from !== o.zone || !matchesFilter(g, o, a.effect.filter ?? {}, {
                controller: player,
                source: src,
                anyZone: true
            })) continue;
            for (const x of given)if (x.kind === 'static' && x.effect.type === 'cast_option' && !base.some((y)=>y.id === x.effect.id)) base.push(x.effect);
        }
    }
    if (o.zone === 'exile' && o.plotted !== undefined && !face.types.includes('Land') && !base.some((x)=>x.id === 'plot')) {__u[107]=1;
        base.push({
            type: 'cast_option',
            id: 'plot',
            kind: 'alternative',
            cost: {},
            zone: 'exile'
        });
    }
    const def = g.cards[o.card];
    if (o.zone === 'hand' && def?.layout === 'split' && def.faces.length === 2 && def.faces[0] === face && def.faces.every((f)=>f.keywords.some((k)=>k.id === 'fuse'))) {__u[108]=1;
        base.push({
            type: 'cast_option',
            id: 'fuse',
            kind: 'additional',
            cost: {
                mana: def.faces[1].manaCost
            }
        });
    }
    if (o.zone === 'hand' && !face.types.includes('Land') && playerRule(g, player, 'free_from_hand')) return [
        ...base,
        {
            type: 'cast_option',
            id: 'free',
            kind: 'alternative',
            cost: {}
        }
    ];
    if (!face.types.includes('Land') && ruleAllows(g, player, 'free_cast', o)) return [
        ...base,
        {
            type: 'cast_option',
            id: 'free',
            kind: 'alternative',
            cost: {}
        }
    ];
    if (!face.types.includes('Land') && onceFreeCastKey(g, player, o)) return [
        ...base,
        {
            type: 'cast_option',
            id: 'free_once',
            kind: 'alternative',
            cost: {}
        }
    ];
    return base;
}
const GIVES_OPTIONS = [
    'grant_escape',
    'grant_retrace',
    'spell_keyword',
    'rule:free_from_hand',
    'rule:free_cast'
];
const OPTIONS = new WeakMap();
export function castOptions(face) {__u[109]=1;
    let kept = OPTIONS.get(face);
    if (!kept) {__u[110]=1;
        kept = optionsOf(face);
        if (Object.isFrozen(face)) OPTIONS.set(face, freeze(kept));
    }
    return kept;
}
function optionsOf(face) {__u[111]=1;
    const out = printedAbilities(face).flatMap((a)=>a.kind === 'static' && a.effect.type === 'cast_option' ? [
            a.effect
        ] : []);
    for (const a of face.abilities){__u[112]=1;
        if (a.kind !== 'static' || a.effect.type !== 'additional_cost_choice') continue;
        a.effect.options.forEach((cost, i)=>out.push({
                type: 'cast_option',
                id: `choice${i + 1}`,
                kind: 'additional',
                cost,
                required: true
            }));
    }
    for (const kw of face.keywords){__u[113]=1;
        const mana = kw.cost && /^(\{[^}]+\})+$/.test(kw.cost) ? kw.cost : null;
        if (!mana) continue;
        if (kw.id === 'foretell') out.push({
            type: 'cast_option',
            id: 'foretell',
            kind: 'alternative',
            cost: {
                mana
            },
            zone: 'exile'
        });
        if (kw.id === 'plot') out.push({
            type: 'cast_option',
            id: 'plot',
            kind: 'alternative',
            cost: {},
            zone: 'exile'
        });
        if (kw.id === 'madness') out.push({
            type: 'cast_option',
            id: 'madness',
            kind: 'alternative',
            cost: {
                mana
            },
            zone: 'exile'
        });
        if (kw.id === 'bestow') out.push({
            type: 'cast_option',
            id: 'bestow',
            kind: 'alternative',
            cost: {
                mana
            }
        });
        if (kw.id === 'miracle') out.push({
            type: 'cast_option',
            id: 'miracle',
            kind: 'alternative',
            cost: {
                mana
            },
            duringResolution: true
        });
        if (kw.id === 'emerge') out.push({
            type: 'cast_option',
            id: 'emerge',
            kind: 'alternative',
            cost: {
                mana,
                other: [
                    {
                        type: 'sacrifice',
                        filter: {
                            types: [
                                'Creature'
                            ]
                        },
                        amount: 1
                    }
                ]
            },
            reduceBySacrificed: true
        });
        if (kw.id === 'harmonize') {__u[114]=1;
            out.push({
                type: 'cast_option',
                id: 'harmonize',
                kind: 'alternative',
                zone: 'graveyard',
                exileOnLeave: true,
                reduceByTappedPower: true,
                cost: {
                    mana,
                    other: [
                        {
                            type: 'tap_creatures',
                            amount: 1,
                            upTo: true,
                            filter: {
                                types: [
                                    'Creature'
                                ],
                                controller: 'you'
                            }
                        }
                    ]
                }
            });
        }
        if (kw.id === 'sneak') out.push({
            type: 'cast_option',
            id: 'sneak',
            kind: 'alternative',
            cost: {
                mana,
                other: [
                    {
                        type: 'return_unblocked'
                    }
                ]
            }
        });
    }
    for (const kw of face.keywords){__u[115]=1;
        if (FACE_DOWN_KEYWORDS.includes(kw.id) && kw.cost && /^(\{[^}]+\})+$/.test(kw.cost)) {__u[116]=1;
            out.push({
                type: 'cast_option',
                id: kw.id,
                kind: 'alternative',
                cost: {
                    mana: '{3}'
                }
            });
        }
    }
    return out;
}
const mainPhaseNow = (g, player)=>g.active === player && (g.step === 'main1' || g.step === 'main2') && g.stack.length === 0;
const FAST = new WeakMap();
function neverFast(g, def) {__u[117]=1;
    if (g.nextSpell?.length || g.playerEffects?.length || inGame(g, 'rule:flash') || inGame(g, 'spell_keyword')) return false;
    let fast = FAST.get(def);
    if (fast === undefined) {__u[118]=1;
        fast = def.faces.some((f)=>f.types.includes('Instant')) || /flash|sneak/.test(JSON.stringify(def.faces.map((f)=>[
                f.keywords,
                f.abilities
            ])));
        if (Object.isFrozen(def)) FAST.set(def, fast);
    }
    return !fast;
}
export function faceUpCost(g, o) {__u[119]=1;
    const face = g.cards[o.card].faces[o.face] ?? g.cards[o.card].faces[0];
    const kw = face.keywords.find((k)=>FACE_DOWN_KEYWORDS.includes(k.id) && k.cost && /^(\{[^}]+\})+$/.test(k.cost));
    if (kw) return kw.cost;
    if ((o.faceDown === 'manifest' || o.faceDown === 'cloak') && face.types.includes('Creature') && face.manaCost) return face.manaCost;
    return null;
}
export function flashbackCost(face) {__u[120]=1;
    const kw = face.keywords.find((k)=>k.id === 'flashback');
    return kw?.cost && /^(\{[^}]+\})+$/.test(kw.cost) ? kw.cost : null;
}
export function hasNoManaCost(face) {__u[121]=1;
    return !face.manaCost && !face.types.includes('Land');
}
export function flashbackCostOf(g, o, face) {__u[122]=1;
    const own = flashbackCost(face);
    if (own) return own;
    const k = grantedKeywordOff(g, o, 'flashback');
    const cost = k ? k.costIsManaCost ? face.manaCost : k.cost : undefined;
    return cost && /^(\{[^}]+\})+$/.test(cost) ? cost : null;
}
export function castWay(g, a) {__u[123]=1;
    const { player, id, kickedArg, altId, extras, during } = a;
    let { faceIndex, x, modes } = a;
    const which = Array.isArray(kickedArg) ? [
        ...new Set(kickedArg)
    ] : undefined;
    const kicks = which ? which.length ? 1 : 0 : typeof kickedArg === 'number' ? Math.max(0, Math.floor(kickedArg)) : kickedArg ? 1 : 0;
    const kicked = kicks > 0;
    const o = obj(g, id);
    const prepared = o.prepareOf ? preparedSource(g, o, player) : undefined;
    if (o.prepareOf) {__u[124]=1;
        if (!prepared) throw new RulesError('That prepare spell can’t be cast now.');
        if (faceIndex !== 1) throw new RulesError('Only its prepare spell can be cast.');
    }
    const def = g.cards[o.card];
    const face = def.faces[faceIndex];
    if (!face) throw new RulesError('That card has no such face.');
    if (!during && onlyWhether() && !mainPhaseNow(g, player) && neverFast(g, def)) throw new RulesError('Only during your main phase.');
    const options = castOptionsFor(g, player, o, face);
    const alt = altId ? options.find((x)=>x.kind === 'alternative' && x.id === altId) : undefined;
    if (altId && !alt) throw new RulesError(`${face.name} has no “${altId}” cost.`);
    const added = extras.map((x)=>{__u[125]=1;
        const opt = options.find((y)=>y.kind === 'additional' && y.id === x);
        if (!opt) throw new RulesError(`${face.name} has no optional “${x}” cost.`);
        return opt;
    });
    if (options.some((y)=>y.required) && added.filter((a)=>a.required).length !== 1) throw new RulesError(`Choose which of ${face.name}’s additional costs to pay.`);
    if (extras.some((x, i)=>extras.indexOf(x) !== i && !options.find((y)=>y.id === x)?.repeatable)) throw new RulesError('Each optional cost can be paid once.');
    if (alt?.duringResolution && !during) throw new RulesError(`${face.name}'s ${alt.id} cost can be paid only as its ability resolves.`);
    if (alt?.condition && !evalCondition(alt.condition, {
        g,
        controller: player,
        source: o,
        events: [],
        targets: [],
        x,
        memo: {}
    })) {__u[126]=1;
        throw new RulesError(`${face.name} can’t be cast for that cost now.`);
    }
    const faceDown = alt && FACE_DOWN_KEYWORDS.includes(alt.id) ? alt.id === 'disguise' ? 'disguise' : 'morph' : undefined;
    if (alt?.transformed) {__u[127]=1;
        if (def.faces.length < 2) throw new RulesError(`${face.name} has no back face.`);
        faceIndex = 1;
    }
    const fused = extras.includes('fuse');
    const castFace = faceDown ? faceDownFace({
        ...o,
        faceDown
    }) : fused ? fusedFace(def) : alt?.id === 'bestow' ? bestowedFace(face) : alt?.transformed ? def.faces[1] : alt?.spell ? {
        ...face,
        abilities: [
            ...face.abilities.filter((a)=>a.kind !== 'spell'),
            alt.spell
        ]
    } : face;
    if (added.some((a)=>a.allModes)) {__u[128]=1;
        const modal = face.abilities.find((a)=>a.kind === 'spell' && Boolean(a.modes));
        const n = modal?.modes?.options.length ?? 0;
        modes = Array.from({
            length: n
        }, (_, i)=>i);
    }
    const fromCommandZone = o.zone === 'command' && o.commander === true && o.owner === player;
    const escape = o.zone === 'graveyard' && o.owner === player && alt?.zone === 'graveyard';
    const fromExileAlt = o.zone === 'exile' && o.owner === player && (alt?.id === 'foretell' && o.foretold !== undefined && o.foretold < g.turn || alt?.id === 'plot' && o.plotted !== undefined && o.plotted < g.turn && g.active === player && (g.step === 'main1' || g.step === 'main2') && g.stack.length === 0);
    const permitted = o.zone === 'graveyard' && !escape && mayPlayFrom(g, player, o, 'spell');
    const graveyardKey = permitted || o.zone === 'exile' && !during && !fromExileAlt ? graveyardPermissionUsed(g, player, o) : null;
    const freeOnceKey = alt?.id === 'free_once' ? onceFreeCastKey(g, player, o) : null;
    const flashback = o.zone === 'graveyard' && o.owner === player && !escape && !permitted ? flashbackCostOf(g, o, face) : null;
    const aftermath = face.keywords.some((k)=>k.id === 'aftermath');
    const fromExile = (o.zone === 'exile' || o.zone === 'library') && mayPlayFrom(g, player, o, 'spell') || permitted;
    const lifeInstead = !during && !alt && o.zone === 'library' && topLifeOnly(g, player, o);
    const freeFromExile = !during && !alt && fromExile && o.zone === 'exile' && freePermission(g, player, o);
    const airbent = !during && !alt && !freeFromExile && fromExile && o.zone === 'exile' ? permissionCost(g, player, o) : undefined;
    if (lifeInstead || freeFromExile || airbent !== undefined) x = 0;
    const permittedExile = !during && !alt && fromExile && exileOnLeavePermission(g, player, o);
    if (!during && !fromCommandZone && !flashback && !escape && !fromExileAlt && !fromExile && !prepared && !aftermath && (o.zone !== 'hand' || o.owner !== player)) throw new RulesError('You can only cast spells from your hand.');
    if (alt?.zone === 'exile' && !fromExileAlt && !(during && o.zone === 'exile')) throw new RulesError(`That cost is for casting ${face.name} from exile.`);
    if (alt?.zone === 'graveyard' && !escape) throw new RulesError(`That cost is for casting ${face.name} from your graveyard.`);
    if (alt?.zone === 'hand' && (o.zone !== 'hand' || o.owner !== player)) throw new RulesError(`That cost is for casting ${face.name} from your hand.`);
    if (alt && !during && !escape && !fromExileAlt) {__u[129]=1;
        if (flashback) throw new RulesError(`${face.name} is cast with flashback: no other cost can replace its mana cost.`);
        if ((o.zone === 'exile' || o.zone === 'library') && fromExile && !castableForItsCosts(g, player, o)) throw new RulesError(`${face.name} can be cast from there only the way the effect that lets you says.`);
    }
    const onlyFace = !during && !alt && fromExile ? permittedFace(g, player, o) : undefined;
    if (onlyFace !== undefined && faceIndex !== onlyFace) throw new RulesError(`${face.name} can’t be cast from exile — only ${def.faces[onlyFace]?.name ?? 'the other half'} can.`);
    if (faceIndex > 0 && !CASTABLE_ALT_FACES.has(def.layout) && !prepared && !alt?.transformed) throw new RulesError(`${face.name} can’t be cast.`);
    if (aftermath && !(o.zone === 'graveyard' && o.owner === player)) throw new RulesError(`${face.name} can be cast only from your graveyard.`);
    if (face.types.includes('Land')) throw new RulesError(`${face.name} is a land. Play it instead.`);
    if (!Number.isInteger(x) || x < 0) throw new RulesError('X must be a whole number, 0 or more.');
    if (alt?.id === 'sneak' && !(g.active === player && g.step === 'declare_blockers')) throw new RulesError(`${face.name} can be cast for its sneak cost only during your declare blockers step.`);
    const instantSpeed = !playerRule(g, player, 'sorcery_timing') && (castFace.types.includes('Instant') || castFace.keywords.some((k)=>k.id === 'flash') || flashPermission(g, player, o) || alt?.id === 'sneak' || added.some((a)=>a.flash));
    const restricted = during ? castProhibition(g, player, castFace, o) : castRestrictionProblem(g, player, castFace, o);
    if (restricted) throw new RulesError(restricted);
    const flashIfTargets = castFace.abilities.flatMap((a)=>a.kind === 'static' && a.effect.type === 'flash_if' && a.effect.targets ? [
            a.effect.targets
        ] : []);
    let needFlashTarget = false;
    if (!instantSpeed && !during) {__u[130]=1;
        if (g.active !== player || g.step !== 'main1' && g.step !== 'main2' || g.stack.length > 0) {__u[131]=1;
            if (!flashIfTargets.length) throw new RulesError(`${faceDown ? 'A face-down creature' : face.name} can only be cast during your main phase while the stack is empty.`);
            needFlashTarget = true;
        }
    }
    const holds = (c)=>c.type === 'kicked' ? kicked || extras.includes('kicker') : c.type === 'cast_in_main_phase' ? g.active === player && (g.step === 'main1' || g.step === 'main2') : c.type === 'paid' ? (extras.includes(String(c.cost)) || altId === c.cost || c.cost === 'additional' && added.some((a)=>!a.required)) !== Boolean(c.not) : evalCondition(c, {
            g,
            controller: player,
            source: o,
            events: [],
            targets: [],
            x,
            memo: {}
        });
    const allModes = added.some((a)=>a.allModes);
    return {
        which,
        kicks,
        kicked,
        o,
        prepared,
        def,
        face,
        faceIndex,
        alt,
        added,
        faceDown,
        fused,
        castFace,
        modes,
        fromCommandZone,
        graveyardKey,
        freeOnceKey,
        flashback,
        aftermath,
        lifeInstead,
        freeFromExile,
        airbent,
        x,
        permittedExile,
        flashIfTargets,
        needFlashTarget,
        holds,
        allModes
    };
}
export function castTargets(g, a, way) {__u[132]=1;
    const { player, chosenTargets, costChoices } = a;
    const { kicks, o, face, castFace, modes, x, flashIfTargets, needFlashTarget, holds, allModes } = way;
    const splices = spliceCards(g, player, o, castFace, costChoices.splice);
    let program = spellProgram(castFace, modes, holds, allModes);
    for (const s of splices){__u[133]=1;
        if (!program) throw new RulesError(`${face.name} is resolved by hand; nothing can be spliced onto it here.`);
        program = appendProgram(program, s.program);
    }
    const targets = program ? withTargetKicks(kicks, ()=>chooseTargets(g, player, program.specs, chosenTargets, o, x)) : chosenTargets?.some((t)=>t.length) ? (()=>{__u[134]=1;
        throw new RulesError(`${face.name} is resolved by hand; it doesn’t take targets here.`);
    })() : [];
    if (needFlashTarget) {__u[135]=1;
        const ok = flashIfTargets.some((f)=>fitsTargets(g, f, targets, player, o));
        if (!ok) throw new RulesError(`${face.name} can be cast at instant speed only if it targets ${flashIfTargets.length ? 'what its ability says' : 'that'}.`);
    }
    return {
        splices,
        program,
        targets
    };
}
function announcedCost(a, way) {__u[136]=1;
    const { face, castFace, alt, added, flashback, lifeInstead, freeFromExile, airbent } = way;
    const cost = parseManaCost(a.during?.free || alt?.id === 'plot' || lifeInstead || freeFromExile ? '' : flashback ?? (alt ? alt.withManaCost ? `${face.manaCost}${alt.cost.mana ?? ''}` : alt.cost.mana ?? '' : airbent ?? face.manaCost));
    for (const y of added)addCost(cost, parseManaCost(y.cost.mana ?? ''));
    for (const e of additionalMana(castFace))addCost(cost, parseManaCost(e.mana));
    return cost;
}
export function castCostParts(g, way, x) {__u[137]=1;
    return printedCostParts(g, way).map((c)=>atX(c, x));
}
export function printedCostParts(g, way) {__u[138]=1;
    const { castFace, alt, added, graveyardKey } = way;
    return [
        ...additionalCosts(castFace),
        ...alt?.cost.other ?? [],
        ...added.flatMap((y)=>y.cost.other ?? []),
        ...graveyardPermissionCosts(g, graveyardKey)
    ];
}
function printedWaterbends(way) {__u[139]=1;
    const { castFace, alt, added } = way;
    return [
        ...additionalMana(castFace).map((e)=>e.waterbend),
        ...added.map((y)=>y.cost.waterbend),
        alt?.cost.waterbend
    ];
}
export function castWaterbend(way, x) {__u[140]=1;
    return printedWaterbends(way).reduce((n, w)=>n + (w === 'X' ? x : w ?? 0), 0);
}
export function castAsksX(a, way) {__u[141]=1;
    return announcedCost(a, way).x > 0 || additionalCosts(way.castFace).some((c)=>c.amount === 'X') || (way.alt?.cost.other ?? []).some(asksCardOfX);
}
function withDiscounts(g, player, o, castFace, cost, x, additional, choices, spare) {__u[142]=1;
    const per = (key)=>castFace.abilities.reduce((n, ab)=>n + (ab.kind === 'static' && ab.effect.type === 'cost_modifier' && ab.effect[key] ? Number(ab.effect.amount) : 0), 0);
    const kinds = [
        [
            'sacrifice',
            'sacrifice',
            per('perSacrificed')
        ],
        [
            'exile_cards',
            'exile',
            per('perExiled')
        ]
    ].filter(([, , each])=>each > 0);
    if (!kinds.length) return choices;
    const payable = (less)=>Boolean(planManaOnly(g, player, {
            ...cost,
            specific: {
                ...cost.specific
            },
            generic: Math.max(0, cost.generic - less)
        }, x, choices.crew ?? [], {
            kind: 'spell',
            object: o
        }));
    if (payable(0)) return choices;
    for (const [type, list, each] of kinds){__u[143]=1;
        const ask = costAsks(g, player, o, additional, choices).find((k)=>k.list === list && k.part.type === type && k.part.amount === 'any');
        if (!ask) continue;
        const taken = choices[list] ?? [];
        const free = ask.candidates.filter((id)=>!taken.includes(id));
        const order = [
            ...free.filter((id)=>!spare.includes(id)),
            ...free.filter((id)=>spare.includes(id))
        ];
        for(let k = 1; k <= order.length; k++)if (payable(each * k)) return {
            ...choices,
            [list]: [
                ...taken,
                ...order.slice(0, k)
            ]
        };
    }
    return choices;
}
export function castCost(g, a, way, chosen) {__u[144]=1;
    const { player, id, extras, during, wantsAutoTap } = a;
    let { costChoices } = a;
    const { which, kicks, kicked, o, face, alt, added, castFace, modes, fromCommandZone, graveyardKey, flashback, lifeInstead, freeFromExile, airbent } = way;
    let { x } = way;
    const { splices, targets } = chosen;
    let kickedWith;
    const paysManaCost = !(during?.free || alt?.id === 'plot' || lifeInstead || freeFromExile) && !flashback && (alt ? Boolean(alt.withManaCost) : airbent === undefined);
    if (paysManaCost && hasNoManaCost(face)) throw new RulesError(`${face.name} has no mana cost, so it can’t be cast this way.`);
    const cost = announcedCost(a, way);
    if (during?.free) x = 0;
    const bendable = castWaterbend(way, x);
    if (fromCommandZone) cost.generic += 2 * (g.commanderCasts[id] ?? 0);
    cost.generic += permissionTax(g, player, o);
    if (kicked) {__u[145]=1;
        const kicker = face.keywords.find((k)=>(k.id === 'kicker' || k.id === 'multikicker') && k.cost && /^(\{[^}]+\})+(?: and\/or (\{[^}]+\})+)?$/.test(k.cost));
        if (!kicker) throw new RulesError(`${face.name} has no kicker cost the engine can pay.`);
        if (kicker.id === 'kicker' && kicks > 1) throw new RulesError(`${face.name} can be kicked only once.`);
        const parts = kicker.cost.split(' and/or ');
        if (parts.length > 1) {__u[146]=1;
            const chosen = which ?? parts.map((_, i)=>i);
            if (!chosen.every((i)=>parts[i] !== undefined)) throw new RulesError(`${face.name} has kicker costs ${parts.join(' and ')}.`);
            for (const i of chosen)addCost(cost, parseManaCost(parts[i]));
            kickedWith = chosen.map((i)=>parts[i]);
        } else {__u[147]=1;
            if (which && which.some((i)=>i !== 0)) throw new RulesError(`${face.name} has one kicker cost.`);
            for(let i = 0; i < kicks; i++)addCost(cost, parseManaCost(kicker.cost));
        }
    }
    addPerTargetCost(castFace, targets, cost);
    addModeCosts(castFace, modes, cost);
    for (const s of splices)addCost(cost, parseManaCost(s.cost));
    if (a.x > 0 && !cost.x && !printedCostParts(g, way).some((c)=>c.amount === 'X' || asksCardOfX(c)) && !printedWaterbends(way).includes('X')) throw new RulesError(`There is no X to choose when ${face.name} is cast this way.`);
    foldX(castFace, cost, x);
    if (a.autoCosts) {__u[148]=1;
        const parts = castCostParts(g, way, x);
        const picked = defaultCostChoices(g, player, o, parts, targets.flat().flatMap((t)=>t.kind === 'object' ? [
                t.id
            ] : []));
        if (!picked) {__u[149]=1;
            checkOtherCosts(g, player, o, {
                other: parts
            }, {});
            throw new RulesError(`${face.name}’s costs can’t be paid now.`);
        }
        costChoices = picked;
    }
    if (alt?.reduceBySacrificed) {__u[150]=1;
        const sac = costChoices.sacrifice?.[0] ? g.objects[costChoices.sacrifice[0]] : undefined;
        if (sac) cost.generic = Math.max(0, cost.generic - manaValueOf(g, sac));
    }
    if (alt?.reduceByTappedPower) {__u[151]=1;
        const tapped = costChoices.crew?.[0] ? g.objects[costChoices.crew[0]] : undefined;
        if (tapped) cost.generic = Math.max(0, cost.generic - Math.max(0, power(g, tapped)));
    }
    applyCostModifiers(g, player, o, castFace, cost, targets);
    applyCostFloor(g, cost);
    const helpers = helperKeywords(g, player, o, face);
    if (cost.unsupported.length) {__u[152]=1;
        throw new RulesError(`Paying ${cost.unsupported.map((s)=>`{${s}}`).join('')} isn’t supported yet. Use manual moves for this card.`);
    }
    const phyrexianLife = settlePhyrexian(g, player, cost, costChoices.phyrexian, x, wantsAutoTap, [
        ...costChoices.crew ?? []
    ], {
        kind: 'spell',
        object: o
    });
    const additional = {
        other: [
            ...additionalCosts(castFace),
            ...alt?.cost.other ?? [],
            ...added.flatMap((a)=>a.cost.other ?? []),
            ...lifeInstead && manaValueOf(g, o) > 0 ? [
                {
                    type: 'pay_life',
                    amount: manaValueOf(g, o)
                }
            ] : [],
            ...phyrexianLife ? [
                {
                    type: 'pay_life',
                    amount: phyrexianLife
                }
            ] : [],
            ...graveyardPermissionCosts(g, graveyardKey),
            ...targetLifeTax(g, player, targets) > 0 ? [
                {
                    type: 'pay_life',
                    amount: targetLifeTax(g, player, targets)
                }
            ] : []
        ].map((c)=>atX(c, x))
    };
    const sacAll = (additional.other ?? []).find((c)=>c.type === 'sacrifice' && c.amount === 'all');
    if (sacAll) {__u[153]=1;
        const all = sacrificeCandidates(g, player, sacAll, o);
        costChoices = {
            ...costChoices,
            sacrifice: [
                ...(costChoices.sacrifice ?? []).filter((id)=>!all.includes(id)),
                ...all
            ]
        };
        additional.other = additional.other.map((c)=>c === sacAll ? {
                ...c,
                amount: all.length
            } : c);
    }
    if (a.autoCosts) costChoices = withDiscounts(g, player, o, castFace, cost, x, additional, costChoices, targets.flat().flatMap((t)=>t.kind === 'object' ? [
            t.id
        ] : []));
    const fixedSacrifices = (additional.other ?? []).filter((c)=>c.type === 'sacrifice' && c.amount !== 'any').reduce((n, c)=>n + Number(c.amount ?? 1), 0);
    const anySacrificed = (additional.other ?? []).some((c)=>c.type === 'sacrifice' && c.amount === 'any') ? Math.max(0, (costChoices.sacrifice?.length ?? 0) - fixedSacrifices) : 0;
    additional.other = (additional.other ?? []).map((c)=>c.type === 'sacrifice' && c.amount === 'any' ? {
            ...c,
            amount: anySacrificed
        } : c);
    const fixedExiled = (additional.other ?? []).filter((c)=>c.type === 'exile_cards' && c.amount !== 'any').reduce((n, c)=>n + Number(c.amount ?? 1), 0);
    const anyExiled = (additional.other ?? []).some((c)=>c.type === 'exile_cards' && c.amount === 'any') ? Math.max(0, (costChoices.exile?.length ?? 0) - fixedExiled) : 0;
    additional.other = (additional.other ?? []).map((c)=>c.type === 'exile_cards' && c.amount === 'any' ? {
            ...c,
            amount: anyExiled
        } : c);
    for (const a of castFace.abilities){__u[154]=1;
        if (a.kind === 'static' && a.effect.type === 'cost_modifier' && a.effect.perSacrificed) cost.generic = Math.max(0, cost.generic - Number(a.effect.amount) * anySacrificed);
        if (a.kind === 'static' && a.effect.type === 'cost_modifier' && a.effect.perExiled) cost.generic = Math.max(0, cost.generic - Number(a.effect.amount) * anyExiled);
    }
    if (anySacrificed || anyExiled) applyCostFloor(g, cost);
    checkOtherCosts(g, player, o, additional, costChoices);
    const lifeTotal = (additional.other ?? []).filter((c)=>c.type === 'pay_life').reduce((n, c)=>n + lifeCost(g, player, o, c), 0);
    if (lifeTotal > 0 && lifeTotal > g.players[player].life) throw new RulesError(`You don’t have ${lifeTotal} life to pay.`);
    const purpose = {
        kind: 'spell',
        object: o
    };
    if (a.autoCosts && !planManaOnly(g, player, cost, x, costChoices.crew ?? [], purpose)) {__u[155]=1;
        if (bendable) {__u[156]=1;
            const tappable = g.zones.battlefield.filter((t)=>{__u[157]=1;
                const p = g.objects[t];
                return p.controller === player && !p.tapped && !(costChoices.crew ?? []).includes(t) && (hasType(g, p, 'Artifact') || hasType(g, p, 'Creature'));
            });
            for(let k = 1; k <= Math.min(bendable, cost.generic, tappable.length); k++){__u[158]=1;
                const pick = tappable.slice(0, k);
                if (!planManaOnly(g, player, {
                    ...cost,
                    specific: {
                        ...cost.specific
                    },
                    generic: cost.generic - k
                }, x, [
                    ...costChoices.crew ?? [],
                    ...pick
                ], purpose)) continue;
                costChoices = {
                    ...costChoices,
                    waterbend: pick
                };
                break;
            }
        } else if (helpers.length) costChoices = {
            ...costChoices,
            ...helperChoices(g, player, o, helpers, cost)
        };
    }
    const helping = Boolean(costChoices.convoke?.length || costChoices.delve?.length || costChoices.improvise?.length);
    if (helping) helpWith(g, player, o, helpers, cost, costChoices);
    const bent = costChoices.waterbend ?? [];
    if (bent.length) {__u[159]=1;
        if (bent.length > Math.min(bendable, cost.generic) || new Set(bent).size !== bent.length) throw new RulesError(`Tap at most ${Math.min(bendable, cost.generic)} artifacts and creatures to waterbend.`);
        const busy = [
            ...costChoices.crew ?? [],
            ...costChoices.convoke ?? [],
            ...costChoices.improvise ?? []
        ];
        for (const b of bent){__u[160]=1;
            const t = g.objects[b];
            if (!t || t.zone !== 'battlefield' || t.controller !== player || t.tapped || busy.includes(b) || !(hasType(g, t, 'Artifact') || hasType(g, t, 'Creature'))) throw new RulesError('Waterbend by tapping untapped artifacts and creatures you control.');
        }
        cost.generic -= bent.length;
    }
    const payment = wantsAutoTap ? planManaOnly(g, player, cost, x, [
        ...costChoices.crew ?? [],
        ...costChoices.convoke ?? [],
        ...costChoices.improvise ?? [],
        ...bent
    ], purpose) : [];
    if (!payment) throw new RulesError('You don’t have enough untapped mana sources.');
    if (!wantsAutoTap && !canPayMana(g, player, cost, x, purpose)) throw new RulesError(`Not enough mana to cast ${face.name}.`);
    const opponents = livePlayers(g).filter((p)=>p !== player);
    const promised = [
        ...alt ? [
            alt.id
        ] : [],
        ...extras
    ].includes('gift');
    const giftTo = promised ? costChoices.giftTo ?? opponents[0] : undefined;
    if (giftTo && !opponents.includes(giftTo)) throw new RulesError('Promise the gift to an opponent.');
    return {
        x,
        cost,
        bendable,
        helpers,
        helping,
        phyrexianLife,
        additional,
        costChoices,
        anySacrificed,
        anyExiled,
        kickedWith,
        bent,
        payment,
        giftTo
    };
}
export function castArgsOf(a, during) {__u[161]=1;
    return {
        player: a.player,
        id: a.object,
        faceIndex: a.face ?? 0,
        x: a.x ?? 0,
        wantsAutoTap: a.autoTap ?? false,
        chosenTargets: a.targets,
        modes: a.modes,
        costChoices: a.costs ?? {},
        kickedArg: a.kicked ?? false,
        altId: a.alt,
        extras: a.extras ?? [],
        during,
        divide: a.divide
    };
}
function cast(g, a, events) {__u[162]=1;
    const { player, id, extras, during, divide } = a;
    const { way, chosen, costed } = withStableChars(g, ()=>{__u[163]=1;
        const way = castWay(g, a);
        const chosen = castTargets(g, a, way);
        return {
            way,
            chosen,
            costed: castCost(g, a, way, chosen)
        };
    });
    const { kicks, kicked, o, prepared, face, faceIndex, alt, added, faceDown, fused, castFace, fromCommandZone, graveyardKey, freeOnceKey, flashback, aftermath, permittedExile } = way;
    const { splices, program, targets } = chosen;
    const { x, cost, phyrexianLife, additional, anySacrificed, kickedWith, bent, payment, giftTo, helping } = costed;
    let { costChoices } = costed;
    costChoices = withRandomDiscards(g, player, o, additional, costChoices);
    if (helping) payHelpers(g, costChoices, events);
    for (const b of bent)setTapped(g, b, true, events);
    runPayment(g, player, payment, events);
    const spent = payMana(g, player, cost, x, {
        kind: 'spell',
        object: o
    });
    if (!spent) throw new RulesError(`Not enough mana to cast ${face.name}.`);
    const nextUsed = (g.nextSpell ?? []).filter((n)=>n.player === player && n.turn === g.turn && matchesFilter(g, o, n.filter, {
            controller: player,
            source: g.objects[n.source.id] ?? null,
            anyZone: true
        }));
    if (g.nextSpell) g.nextSpell = g.nextSpell.filter((n)=>n.turn === g.turn && !nextUsed.includes(n));
    const uncounterableCast = lastSpentRestricted.some((r)=>r.spend?.uncounterable) || nextUsed.some((n)=>n.uncounterable);
    const spentTriggers = lastSpentRestricted.flatMap((r)=>{__u[164]=1;
        const src = r.source ? g.objects[r.source.id] : undefined;
        const filter = r.onSpent?.trigger.filter ?? {};
        return r.onSpent && matchesFilter(g, o, filter, {
            controller: player,
            source: src ?? null,
            anyZone: true
        }) ? [
            {
                ability: r.onSpent,
                source: r.source,
                name: src ? nameOf(g, src) : 'mana'
            }
        ] : [];
    });
    const hasteRider = lastSpentRestricted.find((r)=>r.haste && matchesFilter(g, o, r.haste.filter, {
            controller: player,
            source: r.source ? g.objects[r.source.id] ?? null : null,
            anyZone: true
        }));
    const hasteUntil = hasteRider ? hasteRider.haste.eot ? g.turn : Number.MAX_SAFE_INTEGER : undefined;
    const colorsSpent = [
        'W',
        'U',
        'B',
        'R',
        'G'
    ].filter((m)=>spent[m] > 0).length;
    const lki = costLKI(g, player, o, additional, costChoices);
    payOtherCosts(g, player, o, additional, events, costChoices);
    if (fromCommandZone) g.commanderCasts[id] = (g.commanderCasts[id] ?? 0) + 1;
    const palace = o.commander && o.owner === player ? lastSpentRestricted.filter((r)=>r.commanderCounters).length * (g.commanderCasts[id] ?? 0) : 0;
    const castFrom = o.zone;
    moveObject(g, id, 'stack', events, {
        controller: player,
        face: faceIndex,
        ...faceDown ? {
            faceDown
        } : {}
    });
    if (graveyardKey) (g.turnLog.graveyardCasts ??= []).push(graveyardKey);
    if (freeOnceKey) (g.turnLog.freeOnce ??= []).push(freeOnceKey);
    if (faceDown) ensureFaceDownDefs(g);
    if (alt?.id === 'bestow') o.bestowed = true;
    if (alt?.prototype) o.prototyped = true;
    if (fused) o.fused = true;
    if (splices.length) events.push({
        type: 'revealed',
        player,
        objects: splices.map((s)=>s.id)
    });
    if (prepared) {__u[165]=1;
        delete o.prepareOf;
        o.spellCopy = true;
        unprepare(g, prepared, events);
    }
    if (flashback || aftermath || alt?.exileOnLeave) o.exileOnLeave = true;
    else if (during?.exileOnLeave || permittedExile || graveyardKey && graveyardPermissionExiles(g, graveyardKey)) o.exileOnLeave = 'graveyard';
    const paid = [
        ...alt ? [
            alt.id
        ] : [],
        ...extras,
        ...kicked ? [
            'kicker'
        ] : [],
        ...added.some((a)=>!a.required) && !extras.includes('additional') ? [
            'additional'
        ] : []
    ];
    const askedTypes = [
        ...new Set([
            ...JSON.stringify(g.cards[o.card].faces).matchAll(/"type":"controlled_at_cast","subtypes":\[([^\]]*)\]/g)
        ].flatMap((m)=>JSON.parse(`[${m[1]}]`)))
    ];
    const controlledAtCast = askedTypes.filter((t)=>g.zones.battlefield.some((id)=>g.objects[id].controller === player && chars(g, g.objects[id]).subtypes.includes(t)));
    o.cast = {
        ...controlledAtCast.length ? {
            controlledAtCast
        } : {},
        by: player,
        from: castFrom,
        ...kicked ? {
            kicked: true,
            kicks: kickedWith ? kickedWith.length : kicks
        } : extras.includes('kicker') ? {
            kicked: true,
            kicks: 1
        } : {},
        ...kickedWith ? {
            kickedWith
        } : {},
        ...paid.length ? {
            paid
        } : {},
        ...colorsSpent ? {
            colors: colorsSpent
        } : {},
        ...colorsSpent ? {
            spent: Object.fromEntries([
                'W',
                'U',
                'B',
                'R',
                'G'
            ].filter((m)=>spent[m] > 0).map((m)=>[
                    m,
                    spent[m]
                ]))
        } : {},
        ...during?.suspended ? {
            suspended: true
        } : {},
        ...giftTo ? {
            giftTo
        } : {},
        ...uncounterableCast ? {
            uncounterable: true
        } : {},
        ...hasteUntil !== undefined ? {
            hasteUntil
        } : {},
        ...palace ? {
            enterCounters: {
                '+1/+1': palace
            }
        } : {},
        ...anySacrificed ? {
            sacrificed: anySacrificed
        } : {},
        ...costChoices.convoke?.length ? {
            convoked: costChoices.convoke.map((c)=>({
                    id: c,
                    zcc: g.objects[c].zcc
                }))
        } : {},
        ...phyrexianLife ? {
            phyrexianLife: phyrexianLife / 2
        } : {},
        ...g.active === player && (g.step === 'main1' || g.step === 'main2') ? {
            mainPhase: true
        } : {},
        ...!(g.active === player && (g.step === 'main1' || g.step === 'main2') && g.stack.length === 0) ? {
            offSorceryTiming: true
        } : {}
    };
    for (const t of spentTriggers)g.triggers.push({
        id: `t${g.nextId++}`,
        controller: player,
        source: t.source,
        sourceName: t.name,
        ability: t.ability,
        info: {
            object: {
                id: o.id,
                zcc: o.zcc
            }
        }
    });
    const giftSpell = giftTo ? castFace.abilities.find((a)=>a.kind === 'static' && a.effect.type === 'gift_spell') : undefined;
    if (program && giftSpell && giftSpell.kind === 'static') program.effects.unshift({
        type: 'give_gift',
        effects: giftSpell.effect.effects
    });
    const counted = (a)=>amountOf({
            g,
            controller: player,
            source: o,
            events: [],
            targets,
            x,
            memo: {}
        }, a);
    const division = program ? divisionFor(program.effects, targets, x, divide, counted) : undefined;
    g.stack.push({
        kind: 'spell',
        object: id,
        controller: player,
        x,
        targets,
        ...program ? {
            program
        } : {},
        ...lki ? {
            costLKI: lki
        } : {},
        ...division ? {
            division
        } : {}
    });
    const spentNow = Object.values(spent).reduce((a, b)=>a + b, 0);
    if (o.cast) o.cast.manaSpent = spentNow;
    events.push({
        type: 'cast',
        player,
        object: id,
        nth: 0,
        manaBefore: 0,
        manaSpent: spentNow
    });
    announceTargets(g.stack[g.stack.length - 1], events, g);
    if (!during) givePriority(g, player);
}
export function perTurnLimit(g, o, ability) {__u[166]=1;
    if (ability.boast && g.active === o.controller && playerRule(g, o.controller, 'boast_twice')) return 2;
    return ability.maxPerTurn;
}
export function activationsThisTurn(g, o, index) {__u[167]=1;
    const a = o.activations?.[index];
    return a && a.turn === g.turn ? a.n : 0;
}
export function castRestrictionProblem(g, player, face, spell) {__u[168]=1;
    const banned = castProhibition(g, player, face, spell);
    if (banned) return banned;
    for (const a of face.abilities){__u[169]=1;
        if (a.kind !== 'static' || a.effect.type !== 'cast_restriction') continue;
        const r = a.effect;
        const step = g.step;
        const combat = [
            'beginning_of_combat',
            'declare_attackers',
            'declare_blockers',
            'combat_damage',
            'end_of_combat'
        ].includes(step);
        const ok = {
            combat,
            declare_attackers: step === 'declare_attackers',
            declare_blockers: step === 'declare_blockers',
            before_blockers: step === 'beginning_of_combat' || step === 'declare_attackers',
            after_blockers: step === 'declare_blockers' || step === 'combat_damage' || step === 'end_of_combat',
            before_damage: STEPS.indexOf(step) < STEPS.indexOf('combat_damage'),
            after_combat: step === 'main2' || step === 'end' || step === 'cleanup',
            before_combat: STEPS.indexOf(step) < STEPS.indexOf('beginning_of_combat') || step === 'beginning_of_combat' || step === 'declare_attackers',
            upkeep: step === 'upkeep',
            end: step === 'end'
        };
        if (r.during && !ok[String(r.during)]) return `${face.name} can't be cast now.`;
        if (r.whose === 'your' && g.active !== player) return `${face.name} can only be cast during your turn.`;
        if (r.whose === 'opponent' && g.active === player) return `${face.name} can only be cast during an opponent's turn.`;
        if (r.attacked && !Object.values(g.combat?.attackers ?? {}).some((x)=>(x.target.kind === 'player' ? x.target.player : g.objects[x.target.object]?.controller) === player)) {__u[170]=1;
            return `${face.name} can only be cast if you've been attacked.`;
        }
        if (r.condition && !evalCondition(r.condition, {
            g,
            controller: player,
            source: spell,
            events: [],
            targets: [],
            x: 0,
            memo: {}
        })) return `${face.name} can't be cast now.`;
    }
    return null;
}
function spliceCards(g, player, spell, face, ids) {__u[171]=1;
    if (!ids?.length) return [];
    if (new Set(ids).size !== ids.length) throw new RulesError('Each card can be spliced onto a spell only once.');
    return ids.map((id)=>{__u[172]=1;
        const card = g.objects[id];
        if (!card || card.zone !== 'hand' || card.owner !== player || id === spell.id) throw new RulesError('Splice cards come from your hand.');
        const cardFace = g.cards[card.card].faces[0];
        const kw = cardFace.keywords.find((k)=>k.id === 'splice' && k.cost && /^(\{[^}]+\})+$/.test(k.cost));
        if (!kw) throw new RulesError(`${cardFace.name} has no splice cost the engine can pay.`);
        const quality = (kw.text ?? 'Arcane').toLowerCase();
        const fits = quality === 'arcane' ? face.subtypes.includes('Arcane') : face.types.includes('Instant') || face.types.includes('Sorcery');
        if (!fits) throw new RulesError(`${cardFace.name} splices only onto ${quality === 'arcane' ? 'Arcane' : 'instant or sorcery'} spells.`);
        const programs = spellPrograms(cardFace);
        if (!programs) throw new RulesError(`${cardFace.name}'s text is resolved by hand; it can't be spliced here.`);
        return {
            id,
            cost: kw.cost,
            program: flatten(programs, undefined)
        };
    });
}
export function applyPowerUp(g, o, ability, mana, player = o.controller, targets = []) {__u[173]=1;
    const r = ability.costReduction;
    if (r) {__u[174]=1;
        const ctx = {
            g,
            controller: player,
            source: o,
            events: [],
            targets,
            x: 0,
            memo: {}
        };
        const applies = !r.condition || evalCondition(r.condition, ctx);
        const n = applies ? r.amount * (r.per ? Math.max(0, amountOf(ctx, r.per)) : 1) : 0;
        if (n > 0) mana.generic = r.more ? mana.generic + n : Math.max(0, mana.generic - n);
        if (applies && r.mana) reduceCostBy(mana, parseManaCost(r.mana));
    }
    abilityCostReductions(g, o, ability, mana, player);
    if (ability.payOnly === 'chosen') {__u[175]=1;
        const c = o.chosen?.color;
        if (!c) mana.unsupported.push('chosen');
        else {__u[176]=1;
            const other = Object.entries(mana.specific).some(([k, n])=>k !== c && (n ?? 0) > 0) || mana.hybrid.some((h)=>!h.includes(c)) || mana.phyrexian.length > 0;
            if (other) mana.unsupported.push('chosen');
            mana.specific[c] = (mana.specific[c] ?? 0) + mana.generic + mana.hybrid.length;
            mana.generic = 0;
            mana.hybrid = [];
        }
    }
    if (!ability.powerUp) return;
    const entered = Object.values(g.turnLog.entered ?? {}).some((ids)=>ids.includes(o.id));
    if (entered) reduceCostBy(mana, parseManaCost(faceOf(g, o).manaCost));
}
export function addModeCosts(face, modes, cost) {__u[177]=1;
    const escalate = face.keywords.find((k)=>k.id === 'escalate' && k.cost && /^(\{[^}]+\})+$/.test(k.cost));
    if (escalate) for(let i = 1; i < (modes?.length ?? 0); i++)addCost(cost, parseManaCost(escalate.cost));
    for (const a of face.abilities){__u[178]=1;
        if (a.kind !== 'spell' || !a.modes) continue;
        for (const m of modes ?? []){__u[179]=1;
            const c = a.modes.options[m]?.cost;
            if (c) addCost(cost, parseManaCost(c));
        }
    }
}
export const hasModeCosts = (face)=>face.keywords.some((k)=>k.id === 'escalate') || face.abilities.some((a)=>a.kind === 'spell' && a.modes?.options.some((o)=>o.cost));
export function addPerTargetCost(face, targets, cost) {__u[180]=1;
    const chosen = (targets ?? []).reduce((n, list)=>n + list.length, 0);
    for (const a of face.abilities){__u[181]=1;
        if (a.kind !== 'static' || a.effect.type !== 'per_target_cost') continue;
        for(let i = 1; i < chosen; i++)addCost(cost, parseManaCost(String(a.effect.cost)));
    }
}
export function castDuringResolution(g, player, id, choice, events, opts = {}) {__u[182]=1;
    const choices = castOptions(g.cards[g.objects[id].card].faces[0]).filter((x)=>x.required);
    const pick = choices.find((x)=>(x.cost.other ?? []).every((c)=>c.type === 'pay_life')) ?? choices[0];
    cast(g, {
        player,
        id,
        faceIndex: 0,
        x: 0,
        wantsAutoTap: Boolean(opts.alt) || Boolean(opts.pay) || Boolean(pick?.cost.mana),
        chosenTargets: choice.targets,
        modes: choice.modes,
        costChoices: choice.costs ?? {},
        autoCosts: !choice.costs,
        kickedArg: false,
        altId: opts.alt,
        extras: pick ? [
            pick.id
        ] : [],
        during: {
            free: !opts.alt && !opts.pay,
            ...opts.suspended ? {
                suspended: true
            } : {},
            ...opts.exileOnLeave ? {
                exileOnLeave: true
            } : {}
        }
    }, events);
}
export function castableCard(g, o) {__u[183]=1;
    const face = g.cards[o.card]?.faces[0];
    return Boolean(face && !face.types.includes('Land'));
}
export function manaUsesItUp(g, id) {__u[184]=1;
    const o = g.objects[id];
    return Boolean(o && manaAbilities(g, o).some((a)=>(a.cost.other ?? []).length > 0));
}
export function loyaltyAbilityAvailable(g, player, o) {__u[185]=1;
    const used = o.loyaltyActivatedTurn === g.turn ? o.loyaltyActivations ?? 1 : 0;
    return used < (playerRule(g, player, 'loyalty_twice') ? 2 : 1);
}
function noteLoyaltyActivation(g, o) {__u[186]=1;
    o.loyaltyActivations = o.loyaltyActivatedTurn === g.turn ? (o.loyaltyActivations ?? 1) + 1 : 1;
    o.loyaltyActivatedTurn = g.turn;
}
export function isEquipAbility(a) {__u[187]=1;
    return /^Equip\b/.test(a.text) && a.effects.some((e)=>e.type === 'attach');
}
export function equipAtInstantSpeed(g, player, a) {__u[188]=1;
    return isEquipAbility(a) && Boolean(playerRule(g, player, 'equip_instant'));
}
export function freeEquipAvailable(g, player, a) {__u[189]=1;
    if (!isEquipAbility(a) || (g.turnLog.equipped ?? []).includes(player)) return false;
    return Boolean(playerRule(g, player, 'first_equip_free_each_turn')) || g.active === player && Boolean(playerRule(g, player, 'first_equip_free'));
}
export function activationWay(g, player, id, index, choices) {__u[190]=1;
    const o = obj(g, id);
    const yours = o.zone === 'battlefield' ? o.controller === player : (o.zone === 'hand' || o.zone === 'graveyard' || o.zone === 'command') && o.owner === player;
    const ability = activatedAbilities(g, o)[index];
    if (!yours && !(o.zone === 'battlefield' && ability?.anyPlayer)) throw new RulesError('You can’t activate abilities of that object.');
    if (!ability) throw new RulesError(`${nameOf(g, o)} has no such ability.`);
    if (activationProhibited(g, player, o, false)) throw new RulesError(`You can’t activate ${nameOf(g, o)}’s abilities now.`);
    const { key, copies } = usesOf(g, o, index, ability, activatedAbilities(g, o));
    const limit = perTurnLimit(g, o, ability);
    if (limit && activationsThisTurn(g, o, key) >= limit * copies) throw new RulesError(limit === 1 ? 'That ability can be activated only once each turn.' : `That ability can be activated only ${limit} times each turn.`);
    if (ability.xMin !== undefined && choices.x < ability.xMin) throw new RulesError(`X can't be less than ${ability.xMin}.`);
    const name = nameOf(g, o);
    const sorcerySpeed = g.active === player && (g.step === 'main1' || g.step === 'main2') && g.stack.length === 0;
    const cost = ability.cost.other?.some((c)=>c.amount === 'X' || asksCardOfX(c)) ? {
        ...ability.cost,
        other: ability.cost.other.map((c)=>atX(c, choices.x))
    } : ability.cost;
    if (cost.loyalty !== undefined) {__u[191]=1;
        if (!sorcerySpeed && !hasRule(g, o, 'loyalty_instant')) throw new RulesError('Loyalty abilities can only be activated during your main phase with an empty stack.');
        if (!loyaltyAbilityAvailable(g, player, o)) throw new RulesError(`You’ve already activated a loyalty ability of ${name} this turn.`);
        if (loyaltyProhibited(g, player, o)) throw new RulesError(`Loyalty abilities can’t be activated now.`);
        if ((o.counters.loyalty ?? 0) + cost.loyalty + (cost.loyaltyX ?? 0) * choices.x < 0) throw new RulesError(`${name} doesn’t have enough loyalty.`);
    }
    if (ability.timing === 'sorcery' && !sorcerySpeed && !equipAtInstantSpeed(g, player, ability)) throw new RulesError(`That ability can only be activated as a sorcery.`);
    if (choices.costs.freeEquip && !freeEquipAvailable(g, player, ability)) throw new RulesError('Only the first equip ability you activate each turn can be free.');
    if (ability.activateIf && !evalCondition(ability.activateIf, {
        g,
        controller: player,
        source: o,
        events: [],
        targets: [],
        x: 0,
        memo: {}
    })) {__u[192]=1;
        throw new RulesError('That ability can’t be activated now.');
    }
    if (ability.oncePerTurn && activationsThisTurn(g, o, key) >= copies) throw new RulesError('That ability can be activated only once each turn.');
    if (ability.oncePerGame && o.activatedOnce?.[key]) throw new RulesError('That ability can be activated only once.');
    if (cost.tap) {__u[193]=1;
        if (o.tapped) throw new RulesError(`${name} is already tapped.`);
        if (!canActivateTapAbilities(g, o)) throw new RulesError(`${name} hasn’t been under your control since your turn began.`);
    }
    if (cost.untap && !o.tapped) throw new RulesError(`${name} is already untapped.`);
    if (cost.untap && !canActivateTapAbilities(g, o)) throw new RulesError(`${name} hasn’t been under your control since your turn began.`);
    return {
        o,
        ability,
        name,
        cost,
        key
    };
}
export function activationTargets(g, player, way, choices) {__u[194]=1;
    const { o, ability } = way;
    const program = flatten([
        ability
    ], choices.modes);
    const targets = targetingAs(true, ()=>chooseTargets(g, player, program.specs, choices.targets, o, choices.x));
    const division = divisionFor(program.effects, targets, choices.x, choices.divide, (a)=>amountOf({
            g,
            controller: player,
            source: o,
            events: [],
            targets,
            x: choices.x,
            memo: {}
        }, a));
    const source = {
        id: o.id,
        zcc: o.zcc
    };
    checkModes(g, source, ability, choices.modes);
    return {
        program,
        targets,
        division,
        source
    };
}
export function activationCost(g, player, way, chosen, choices) {__u[195]=1;
    const { o, ability, cost } = way;
    const { targets } = chosen;
    const id = o.id;
    if (choices.autoCosts) {__u[196]=1;
        const picked = defaultCostChoices(g, player, o, cost.other ?? [], targets.flat().flatMap((t)=>t.kind === 'object' ? [
                t.id
            ] : []));
        if (!picked) {__u[197]=1;
            checkOtherCosts(g, player, o, cost, {});
            throw new RulesError('That cost can’t be paid now.');
        }
        choices = {
            ...choices,
            costs: freeEquipAvailable(g, player, ability) ? {
                ...picked,
                freeEquip: true
            } : picked
        };
    }
    checkOtherCosts(g, player, o, cost, choices.costs);
    const mana = parseManaCost(choices.costs.freeEquip ? '' : cost.mana ?? '');
    applyPowerUp(g, o, ability, mana, player, targets);
    if (!Number.isInteger(choices.x) || choices.x < 0) throw new RulesError('X must be a whole number, 0 or more.');
    if (mana.unsupported.length) throw new RulesError(`Paying ${mana.unsupported.map((s)=>`{${s}}`).join('')} isn’t supported yet.`);
    const leaving = [
        ...cost.other?.some((c)=>c.type === 'sacrifice_self' || c.type === 'return_self' || c.type === 'exile_self_battlefield') ? [
            id
        ] : [],
        ...choices.costs.sacrifice ?? []
    ];
    const usesItself = [
        ...cost.tap ? [
            id
        ] : [],
        ...leaving.filter((x)=>manaUsesItUp(g, x)),
        ...choices.costs.crew ?? []
    ];
    if (choices.autoCosts && cost.mana && !choices.costs.freeEquip && cost.waterbend && !planAutoTap(g, player, mana, choices.x, usesItself, {
        kind: 'ability',
        source: o
    })) {__u[198]=1;
        const tappable = g.zones.battlefield.filter((x)=>{__u[199]=1;
            const t = g.objects[x];
            return t.controller === player && !t.tapped && !usesItself.includes(x) && (hasType(g, t, 'Artifact') || hasType(g, t, 'Creature'));
        });
        for(let k = 1; k <= Math.min(cost.waterbend, mana.generic, tappable.length); k++){__u[200]=1;
            const pick = tappable.slice(0, k);
            if (!planAutoTap(g, player, {
                ...mana,
                generic: mana.generic - k
            }, choices.x, [
                ...usesItself,
                ...pick
            ], {
                kind: 'ability',
                source: o
            })) continue;
            choices = {
                ...choices,
                costs: {
                    ...choices.costs,
                    waterbend: pick
                }
            };
            break;
        }
    }
    const bent = choices.costs.waterbend ?? [];
    if (bent.length) {__u[201]=1;
        if (!cost.waterbend) throw new RulesError('That cost has no waterbend part.');
        if (bent.length > Math.min(cost.waterbend, mana.generic) || new Set(bent).size !== bent.length) throw new RulesError(`Tap at most ${cost.waterbend} artifacts and creatures to waterbend.`);
        for (const b of bent){__u[202]=1;
            const t = g.objects[b];
            if (!t || t.zone !== 'battlefield' || t.controller !== player || t.tapped || usesItself.includes(b) || !(hasType(g, t, 'Artifact') || hasType(g, t, 'Creature'))) throw new RulesError('Waterbend by tapping untapped artifacts and creatures you control.');
        }
        mana.generic -= bent.length;
        usesItself.push(...bent);
    }
    const phyrexianLife = settlePhyrexian(g, player, mana, choices.costs.phyrexian, choices.x, Boolean(choices.autoTap), usesItself, {
        kind: 'ability',
        source: o
    });
    if (phyrexianLife) {__u[203]=1;
        const other = (cost.other ?? []).filter((c)=>c.type === 'pay_life').reduce((n, c)=>n + lifeCost(g, player, o, c), 0);
        if (phyrexianLife + other > g.players[player].life) throw new RulesError(`You don’t have ${phyrexianLife + other} life to pay.`);
        if (playerRule(g, player, 'life_cant_change')) throw new RulesError('Your life total can’t change.');
    }
    if (ability.xColor && mana.x) {__u[204]=1;
        mana.specific[ability.xColor] = (mana.specific[ability.xColor] ?? 0) + mana.x * choices.x;
        mana.x = 0;
    }
    const paysMana = Boolean(cost.mana) && !choices.costs.freeEquip;
    const purpose = {
        kind: 'ability',
        source: o
    };
    const payment = paysMana && choices.autoTap ? planManaOnly(g, player, mana, choices.x, usesItself, purpose) : [];
    if (!payment) throw new RulesError('You don’t have enough untapped mana sources.');
    if (paysMana && !choices.autoTap && !canPayMana(g, player, mana, choices.x, purpose)) throw new RulesError('Not enough mana to activate that.');
    return {
        mana,
        bent,
        phyrexianLife,
        payment,
        paysMana,
        costs: choices.costs
    };
}
function activate(g, player, id, index, choices, events) {__u[205]=1;
    const { way, chosen, costed } = withStableChars(g, ()=>{__u[206]=1;
        const way = activationWay(g, player, id, index, choices);
        const chosen = activationTargets(g, player, way, choices);
        return {
            way,
            chosen,
            costed: activationCost(g, player, way, chosen, choices)
        };
    });
    const { o, ability, name, cost, key } = way;
    const { program, targets, division, source } = chosen;
    const { mana, bent, phyrexianLife, payment, paysMana } = costed;
    choices = {
        ...choices,
        costs: withRandomDiscards(g, player, o, cost, choices.costs)
    };
    recordModes(g, source, ability, choices.modes);
    if (isEquipAbility(ability)) (g.turnLog.equipped ??= []).push(player);
    runPayment(g, player, payment, events);
    const spent = paysMana ? payMana(g, player, mana, choices.x, {
        kind: 'ability',
        source: o
    }) : null;
    if (paysMana && !spent) throw new RulesError('Not enough mana to activate that.');
    if (phyrexianLife) {__u[207]=1;
        const ps = g.players[player];
        const lost = lifeLoss(g, player, phyrexianLife);
        ps.life -= lost;
        events.push({
            type: 'life',
            player,
            delta: -lost,
            life: ps.life
        });
    }
    if (cost.tap) setTapped(g, id, true, events);
    if (cost.untap) setTapped(g, id, false, events);
    for (const b of bent)setTapped(g, b, true, events);
    if (cost.loyalty !== undefined) {__u[208]=1;
        const paid = cost.loyalty + (cost.loyaltyX ?? 0) * choices.x;
        const delta = paid > 0 ? replaceQuantity(g, 'counters', paid, {
            player,
            object: o,
            counter: 'loyalty',
            cost: true
        }) : paid;
        o.counters.loyalty = (o.counters.loyalty ?? 0) + delta;
        noteLoyaltyActivation(g, o);
        events.push({
            type: 'counters',
            object: id,
            counter: 'loyalty',
            delta,
            by: player
        });
    }
    if (ability.oncePerTurn || ability.maxPerTurn || ability.boast) (o.activations ??= {})[key] = {
        turn: g.turn,
        n: activationsThisTurn(g, o, key) + 1
    };
    if (ability.oncePerGame) (o.activatedOnce ??= {})[key] = true;
    if (JSON.stringify(ability.effects ?? []).includes('"activated_times"')) {__u[209]=1;
        const key = `${o.id}:${o.zcc}:${ability.text}`;
        const counts = g.turnLog.abilityActivations ??= {};
        counts[key] = (counts[key] ?? 0) + 1;
    }
    const notes = spent && program?.effects.some((e)=>e.type === 'note_mana') ? {
        manaTypes: MANA_COLORS.filter((c)=>spent[c] > 0)
    } : null;
    const lki = notes ? {
        ...costLKI(g, player, o, cost, choices.costs),
        ...notes
    } : costLKI(g, player, o, cost, choices.costs);
    payOtherCosts(g, player, o, cost, events, choices.costs);
    g.stack.push({
        kind: 'ability',
        id: `a${g.nextId++}`,
        source,
        sourceName: name,
        controller: player,
        text: ability.text,
        program,
        targets,
        x: choices.x,
        ...lki ? {
            costLKI: lki
        } : {},
        ...division ? {
            division
        } : {}
    });
    events.push({
        type: 'ability_activated',
        player,
        source: id,
        text: ability.text,
        entry: g.stack[g.stack.length - 1].kind === 'ability' ? g.stack[g.stack.length - 1].id : '',
        ...cost.loyalty !== undefined ? {
            loyalty: true
        } : {}
    });
    if (/^[a-z -]*cycling\b/.test((ability.text ?? '').toLowerCase())) (g.turnLog.cycled ??= []).push({
        player,
        source: id,
        entry: g.stack[g.stack.length - 1].id ?? ''
    });
    announceTargets(g.stack[g.stack.length - 1], events, g);
    givePriority(g, player);
}
const LOYALTY_COST = /^([+−-]?)(\d+|X)$/;
function activateManual(g, player, id, lineIndex, wantsAutoTap, events) {__u[210]=1;
    const o = obj(g, id);
    if (o.zone !== 'battlefield' || o.controller !== player) throw new RulesError('You don’t control that permanent.');
    const face = faceOf(g, o);
    const line = face.unparsed[lineIndex];
    const colon = line?.indexOf(': ') ?? -1;
    if (!line || colon < 0) throw new RulesError('That line isn’t an activated ability.');
    const costText = line.slice(0, colon).trim();
    const effectText = line.slice(colon + 2);
    const sorcerySpeed = ()=>g.active === player && (g.step === 'main1' || g.step === 'main2') && g.stack.length === 0;
    const loyalty = LOYALTY_COST.exec(costText);
    if (loyalty && face.types.includes('Planeswalker')) {__u[211]=1;
        if (!sorcerySpeed()) throw new RulesError('Loyalty abilities can only be activated during your main phase with an empty stack.');
        if (!loyaltyAbilityAvailable(g, player, o)) throw new RulesError(`You’ve already activated a loyalty ability of ${face.name} this turn.`);
        if (loyaltyProhibited(g, player, o)) throw new RulesError(`Loyalty abilities can’t be activated now.`);
        if (loyalty[2] === 'X') throw new RulesError('X loyalty costs aren’t supported yet; adjust counters manually.');
        const delta = (loyalty[1] === '−' || loyalty[1] === '-' ? -1 : 1) * Number(loyalty[2]);
        const current = o.counters.loyalty ?? 0;
        if (current + delta < 0) throw new RulesError(`${face.name} doesn’t have enough loyalty.`);
        const added = delta > 0 ? replaceQuantity(g, 'counters', delta, {
            player,
            object: o,
            counter: 'loyalty',
            cost: true
        }) : delta;
        o.counters.loyalty = current + added;
        noteLoyaltyActivation(g, o);
        events.push({
            type: 'counters',
            object: id,
            counter: 'loyalty',
            delta: added,
            by: player
        });
    } else {__u[212]=1;
        if (/Activate only as a sorcery/i.test(effectText) && !sorcerySpeed()) {__u[213]=1;
            throw new RulesError('That ability can only be activated as a sorcery.');
        }
        let tap = false;
        let mana = '';
        for (const part of costText.split(/,\s*/)){__u[214]=1;
            if (part === '{T}') tap = true;
            else if (/^(\{[^}]+\})+$/.test(part)) mana += part;
        }
        if (tap) {__u[215]=1;
            if (o.tapped) throw new RulesError(`${face.name} is already tapped.`);
            if (!canActivateTapAbilities(g, o)) throw new RulesError(`${face.name} hasn’t been under your control since your turn began.`);
        }
        if (mana) {__u[216]=1;
            const cost = parseManaCost(mana);
            if (wantsAutoTap) autoTap(g, player, cost, 0, events, [], {
                kind: 'ability',
                source: o
            });
            if (!payMana(g, player, cost, 0, {
                kind: 'ability',
                source: o
            })) throw new RulesError('Not enough mana to activate that.');
        }
        if (tap) setTapped(g, id, true, events);
    }
    g.stack.push({
        kind: 'ability',
        id: `a${g.nextId++}`,
        source: {
            id,
            zcc: o.zcc
        },
        sourceName: face.name,
        controller: player,
        text: line,
        manual: true,
        targets: [],
        x: 0
    });
    events.push({
        type: 'ability_activated',
        player,
        source: id,
        text: line,
        entry: g.stack[g.stack.length - 1].id,
        ...LOYALTY_COST.test(line.split(':')[0].trim()) ? {
            loyalty: true
        } : {}
    });
    givePriority(g, player);
}
function manual(g, player, op, events) {__u[217]=1;
    const resolving = g.pending?.kind === 'manual_resolution' && g.pending.player === player;
    if (!resolving) {__u[218]=1;
        if (g.pending) throw new RulesError(`Waiting for ${g.players[g.pending.player].name} to choose.`);
        if (g.priority !== player) throw new RulesError('You need priority (or a spell resolving) to make manual moves.');
    }
    switch(op.kind){
        case 'move':__u[219]=1;
            {__u[220]=1;
                const o = obj(g, op.object);
                if (op.to === 'stack') throw new RulesError('Cast spells instead of moving them to the stack.');
                if (o.zone === 'stack') throw new RulesError('Resolve or counter spells instead of moving them off the stack.');
                moveObject(g, op.object, op.to, events, op.position ? {
                    position: op.position
                } : {});
                break;
            }
        case 'life':__u[221]=1;
            {__u[222]=1;
                const target = g.players[op.target];
                if (!target || target.lost) throw new RulesError('No such player.');
                target.life += op.delta;
                events.push({
                    type: 'life',
                    player: op.target,
                    delta: op.delta,
                    life: target.life
                });
                break;
            }
        case 'tap':__u[223]=1;
            setTapped(g, op.object, op.tapped, events);
            break;
        case 'counters':__u[224]=1;
            {__u[225]=1;
                const o = obj(g, op.object);
                const next = (o.counters[op.counter] ?? 0) + op.delta;
                if (next < 0) throw new RulesError(`There aren’t that many ${op.counter} counters.`);
                o.counters[op.counter] = next;
                events.push({
                    type: 'counters',
                    object: op.object,
                    counter: op.counter,
                    delta: op.delta
                });
                break;
            }
        case 'size':__u[226]=1;
            {__u[227]=1;
                const o = obj(g, op.object);
                if (o.zone !== 'battlefield') throw new RulesError('Only a permanent on the battlefield has a size to set.');
                if (![
                    op.power,
                    op.toughness
                ].every((n)=>Number.isInteger(n) && n >= 0 && n <= 9999)) throw new RulesError('Power and toughness are whole numbers.');
                o.handPT = {
                    power: op.power,
                    toughness: op.toughness
                };
                delete o.unsized;
                break;
            }
        case 'draw':__u[228]=1;
            for(let i = 0; i < op.count; i++)drawCard(g, player, events);
            break;
    default:__u[229]=1;}
    events.push({
        type: 'manual',
        player,
        op
    });
    if (!resolving) givePriority(g, player);
}

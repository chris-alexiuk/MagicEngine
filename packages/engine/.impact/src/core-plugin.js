import { plainCopy } from './clone.js';
import { dredgeOptions, drawOrDredge } from './dredge.js';
import { CREATURE_TYPES } from './creature-types.js';
import { hasReadAhead } from './sagas.js';
import { unlockHalf } from './rooms.js';
import { phaseOut } from './phasing.js';
import { completeDungeon, currentRoom, dungeonChoices, enterDungeon, moveToRoom } from './dungeons.js';
import { fitsTargets } from './targets-filter.js';
import { CARD_TYPE_PLURALS, CORE_NODES, readQuality, splitQualities } from "../schema/index.js";
import { cardNames, queueAsEnters } from './as-enters.js';
import { landsAllowed, playerRule } from './player-rules.js';
import { applyLifeGain, lifeLoss, putPlayerCounters, replaceQuantity } from './quantities.js';
import { abilitySource, abilityOfKeyword, bindQualityKeywords, chars, lentBy, lkiStats, hasKeyword, hasRule, hasType, matchesFilter, power, toughness, objectAbilities, colorsAmong, isKeywordCounter, printedStatics, staticsOf } from './characteristics.js';
import { damageBeforeExcess, dealDamage } from './combat.js';
import { evalCondition } from './conditions.js';
import { applyControlEffects } from './control.js';
import { anyColorChoices, MANA_COLORS, manaOption } from './mana.js';
import { blight, blightCandidates, foodCandidates, payDuringResolution } from './payment.js';
import { removeFromCombat, attach, canAttach, createEmblem, createTokenCopies, createTokens, destroyTogether, sacrifice, sacrificeTogether } from './permanents.js';
import { copiable, withExceptions } from './copies.js';
import { copyAbility, copySpell } from './spell-copies.js';
import { becomePrepared, unprepare } from './prepare.js';
import { dayNightCard, setDayNight } from './day-night.js';
import { giveDesignation } from './designations.js';
import { lastTurnFor, lastTurnOf, lasting, neverStarts } from './duration.js';
import { ensureFaceDownDefs } from './face-down.js';
import { giveExtraTurn } from './control-player.js';
import { freeStickers } from './stickers.js';
import { chooseTargets, targetingAs, targetPrompts } from './targets.js';
import { announceTargets } from './triggers.js';
import { installPlugin, matchTrigger, runEffect } from './registry.js';
import { amountOf, apnap, bindFilter, howCast, lastKnownSpell, movedThisWay, PERMANENT_CARD_TYPES, refAsLast, refCopiables, refEntries, refObjects, refPlayers, refRecipients } from './resolve.js';
import { nextRandom, shuffleInPlace } from './rng.js';
import { RulesError } from './types.js';
import { cantLose, cantWin, playerLoses } from './flow.js';
import { abilitySources, addCard, battlefieldZcc, discardCard, drawCard, exiledFaceDown, faceOf, livePlayers, manaValueOf, meldCards, meldPartners, moveObject, moveTogether, nameOf, nextPlayer, noteFleeting, pairedPartner, setTapped, zoneList } from './zones.js';
import { castableCard, castDuringResolution } from './actions.js';
import { attacksBy, castMatches, casts, putIntoGraveyard, tokensCreated } from './history.js';
const ref = (node, key)=>node[key];
function answerOf(ctx, kind) {__u[1062]=1;
    return ctx.answer?.kind === kind ? ctx.answer : null;
}
function unseenOtherwise(node, looked) {__u[1063]=1;
    if (!looked.length || node.rest === 'graveyard' || node.rest === 'hand') return false;
    if (node.reveal && !node.optional && !node.upTo) return false;
    if (node.rest === 'top' || node.rest === 'shuffle') return true;
    return looked.length < 2 || node.order === 'random';
}
const asMany = (prompts, current)=>prompts.map(({ min: _min, ...p }, i)=>({
            ...p,
            count: current[i]?.length ?? 0,
            upTo: false,
            ...current[i]?.length ? {} : {
                candidates: []
            }
        }));
function sameNumber(now, chosen) {__u[1064]=1;
    if (now.some((list, i)=>list.length !== (chosen[i]?.length ?? 0))) throw new RulesError('New targets take the place of the old ones: there have to be as many.');
}
function digRest(ctx, node, looked, chosen, library, who, done) {__u[1065]=1;
    const g = ctx.g;
    const rest = looked.filter((id)=>!chosen.includes(id) && g.objects[id].zone === 'library');
    if (node.rest === 'graveyard' || node.rest === 'hand') {__u[1066]=1;
        for (const id of rest)moveObject(g, id, node.rest, ctx.events);
        return done();
    }
    if (node.rest === 'shuffle') {__u[1067]=1;
        shuffleInPlace(g, library);
        ctx.events.push({
            type: 'shuffled',
            player: who
        });
        return done();
    }
    if (node.rest === 'top' || rest.length < 2 || node.order === 'random') {__u[1068]=1;
        if (node.order === 'random') shuffleInPlace(g, rest);
        if (node.rest !== 'top') for (const id of rest)moveObject(g, id, 'library', ctx.events, {
            position: 'bottom'
        });
        return done();
    }
    return {
        ask: {
            kind: 'choose_objects',
            player: ctx.controller,
            candidates: rest,
            min: rest.length,
            max: rest.length,
            text: 'Order these cards for the bottom of your library (first chosen goes on top of the others).',
            ordered: true
        }
    };
}
function totalMVLimit(ctx, a, candidates) {__u[1069]=1;
    return {
        max: amountOf(ctx, a),
        of: Object.fromEntries(candidates.map((id)=>[
                id,
                manaValueOf(ctx.g, ctx.g.objects[id])
            ]))
    };
}
function eachAssignable(fits, kinds, ids, used = []) {__u[1070]=1;
    return !ids.length || Array.from({
        length: kinds
    }, (_, i)=>i).some((i)=>!used[i] && fits(ids[0], i) && eachAssignable(fits, kinds, ids.slice(1), Object.assign([
            ...used
        ], {
            [i]: true
        })));
}
function perPlayerAmounts(ctx, amount, players, once) {__u[1071]=1;
    if (!JSON.stringify(amount ?? null).includes('"each_player"')) {__u[1072]=1;
        const n = once ?? amountOf(ctx, amount);
        return players.map(()=>n);
    }
    return players.map((p)=>Math.max(0, amountOf({
            ...ctx,
            eachPlayer: p
        }, amount)));
}
function sourceName(ctx) {__u[1073]=1;
    return ctx.source ? nameOf(ctx.g, ctx.source) : 'an ability';
}
function searchHijack(g, player) {__u[1074]=1;
    const out = {};
    for (const id of abilitySources(g)){__u[1075]=1;
        const src = g.objects[id];
        if (!src || src.zone !== 'battlefield' || src.controller === player) continue;
        for (const a of objectAbilities(g, src)){__u[1076]=1;
            if (a.kind !== 'static') continue;
            if (a.effect.type === 'search_control') out.chooser ??= src.controller;
            if (a.effect.type === 'search_exile') out.exiler ??= src.controller;
        }
    }
    return out;
}
function nextEndStepTurn(g, player) {__u[1077]=1;
    const before = g.active === player && g.step !== 'end' && g.step !== 'cleanup';
    return before ? g.turn : lastTurnOf(g, player, 'next_turn');
}
function lineFace(name, node) {__u[1078]=1;
    return {
        name,
        manaCost: '',
        typeLine: 'Emblem',
        supertypes: [],
        types: [],
        subtypes: [],
        oracle: String(node.text ?? ''),
        colors: [],
        keywords: [],
        abilities: plainCopy(node.abilities),
        unparsed: []
    };
}
function nothingToTurn(effects, ctx) {__u[1079]=1;
    return effects.length > 0 && effects.every((e)=>e.type === 'transform' && refObjects(ctx, ref(e, 'what')).every((o)=>(ctx.g.cards[o.card]?.faces.length ?? 0) < 2 || ![
                'transform',
                'modal_dfc'
            ].includes(ctx.g.cards[o.card].layout)));
}
function discardRecorded(ctx, id) {__u[1080]=1;
    const o = ctx.g.objects[id];
    if (o && ctx.resolution) {__u[1081]=1;
        const lki = ctx.resolution.lkiThisWay ??= {};
        lki.discarded = [
            ...lki.discarded ?? [],
            lkiStats(ctx.g, o)
        ];
    }
    discardCard(ctx.g, id, ctx.events);
}
function bindCombat(combat, controller, color) {__u[1082]=1;
    let out = combat.cantAttackYou ? {
        ...combat,
        cantAttackPlayer: controller
    } : combat;
    const by = out.cantBeBlockedBy?.colors;
    if (by?.includes('chosen')) out = {
        ...out,
        cantBeBlockedBy: {
            ...out.cantBeBlockedBy,
            colors: color && color !== 'colorless' ? [
                color
            ] : []
        }
    };
    return out;
}
function addCounters(ctx, o, counter, n) {__u[1083]=1;
    n = replaceQuantity(ctx.g, 'counters', n, {
        player: ctx.controller,
        object: o,
        counter
    });
    if (n <= 0) return;
    if (!o.counters[counter] && isKeywordCounter(counter)) o.counterStamps = {
        ...o.counterStamps,
        [counter]: ++ctx.g.clock
    };
    o.counters[counter] = (o.counters[counter] ?? 0) + n;
    ctx.events.push({
        type: 'counters',
        object: o.id,
        counter,
        delta: n,
        by: ctx.controller
    });
    if (ctx.resolution) (ctx.resolution.countersPut ??= []).push({
        id: o.id,
        zcc: o.zcc,
        counter
    });
}
const madeBy = (ctx)=>ctx.source ? {
        source: ctx.source.id
    } : {};
const effects = {
    add_mana (node, ctx) {__u[1084]=1;
        const effect = node;
        let mana;
        let choice = ctx.choice;
        if (effect.eachColor && effect.colorsAmong) {__u[1085]=1;
            const colors = colorsAmong(ctx.g, ctx.controller, effect.colorsAmong, ctx.source ?? null);
            if (!colors.length) return true;
            const ps = ctx.g.players[ctx.controller];
            for (const c of colors)ps.pool[c]++;
            ctx.events.push({
                type: 'mana_added',
                player: ctx.controller,
                mana: colors,
                ...madeBy(ctx)
            });
            return true;
        }
        if (effect.combination) {__u[1086]=1;
            const n = Math.max(0, amountOf(ctx, effect.combination.amount));
            if (!n) return true;
            const allowed = effect.combination.colors;
            const memo = ctx.memo;
            let mix;
            if (typeof choice === 'string') {__u[1087]=1;
                mix = [
                    ...choice
                ];
                if (mix.length !== n || !mix.every((c)=>allowed.includes(c))) return false;
            } else {__u[1088]=1;
                memo.mix ??= [];
                const answer = answerOf(ctx, 'choose_option');
                if (answer) {__u[1089]=1;
                    if (!allowed.includes(answer.choice)) throw new RulesError('Choose one of the colors.');
                    memo.mix.push(answer.choice);
                }
                if (memo.mix.length < n) return {
                    ask: {
                        kind: 'choose_option',
                        player: ctx.controller,
                        options: [
                            ...allowed
                        ],
                        text: `Choose the color of mana ${memo.mix.length + 1} of ${n}.`,
                        sourceName: sourceName(ctx)
                    }
                };
                mix = memo.mix;
            }
            const ps = ctx.g.players[ctx.controller];
            if (effect.spend || effect.keep) {__u[1090]=1;
                for (const c of mix)(ps.restricted ??= []).push({
                    color: c,
                    amount: 1,
                    ...effect.spend ? {
                        spend: effect.spend
                    } : {},
                    ...effect.keep ? {
                        keep: effect.keep
                    } : {}
                });
            } else for (const c of mix)ps.pool[c]++;
            ctx.events.push({
                type: 'mana_added',
                player: ctx.controller,
                mana: [
                    ...mix
                ],
                ...madeBy(ctx),
                ...effect.spend ? {
                    spend: effect.spend
                } : {}
            });
            return true;
        }
        if (effect.times !== undefined && effect.options && effect.options.length === 2 && effect.options.every((o)=>o.length === 1) && choice === undefined && !effect.allOne) {__u[1091]=1;
            const n = Math.max(0, amountOf(ctx, effect.times));
            if (!n) return true;
            const [a, b2] = effect.options.map((o)=>manaOption(o, ctx.source)?.[0]);
            if (!a || !b2) return false;
            const mixes = Array.from({
                length: n + 1
            }, (_, k)=>[
                    ...Array(n - k).fill(a),
                    ...Array(k).fill(b2)
                ]);
            const labels = mixes.map((m)=>m.map((c)=>`{${c}}`).join(''));
            const answer = answerOf(ctx, 'choose_option');
            if (!answer) return {
                ask: {
                    kind: 'choose_option',
                    player: ctx.controller,
                    options: labels,
                    text: 'Choose which mana to add.',
                    sourceName: sourceName(ctx)
                }
            };
            const i = labels.indexOf(answer.choice);
            if (i < 0) throw new RulesError('Choose one of the options.');
            const ps = ctx.g.players[ctx.controller];
            for (const c of mixes[i])ps.pool[c]++;
            ctx.events.push({
                type: 'mana_added',
                player: ctx.controller,
                mana: mixes[i],
                ...madeBy(ctx)
            });
            return true;
        }
        const many = effect.anyColor || (effect.options?.length ?? 0) > 1;
        if (many && choice === undefined) {__u[1092]=1;
            const labels = effect.anyColor ? anyColorChoices(ctx.g, ctx.controller, effect.identity, effect, ctx.source) : effect.options.map((opt)=>opt.map((s)=>`{${s === 'chosen' ? ctx.source?.chosen?.color ?? '?' : s === 'noted' ? ctx.source?.chosen?.noted ?? '?' : s}}`).join(''));
            if (!labels.length) return true;
            const answer = answerOf(ctx, 'choose_option');
            if (!answer) return {
                ask: {
                    kind: 'choose_option',
                    player: ctx.controller,
                    options: labels,
                    text: 'Choose which mana to add.',
                    sourceName: sourceName(ctx)
                }
            };
            const i = labels.indexOf(answer.choice);
            if (i < 0) throw new RulesError('Choose one of the options.');
            choice = effect.anyColor ? labels[i] : i;
        }
        if (effect.anyColor) {__u[1093]=1;
            const color = typeof choice === 'string' && MANA_COLORS.includes(choice) ? choice : undefined;
            if (!color || color === 'C' && !effect.anyType) return false;
            if ((effect.couldProduce || effect.colorsAmong || effect.exiledColors) && !anyColorChoices(ctx.g, ctx.controller, undefined, effect, ctx.source).includes(color)) return false;
            if (effect.identity && !anyColorChoices(ctx.g, ctx.controller, true).includes(color)) return false;
            mana = Array.from({
                length: effect.anyColor
            }, ()=>color);
        } else if (effect.options) {__u[1094]=1;
            const index = typeof choice === 'number' ? choice : effect.options.length === 1 ? 0 : -1;
            const option = effect.options[index];
            if (!option) return false;
            mana = manaOption(option, ctx.source) ?? undefined;
        }
        if (!mana) return false;
        if (effect.times !== undefined) {__u[1095]=1;
            const t = effect.times;
            const times = typeof t === 'object' && t.kind === 'devotion' && t.manaColor ? {
                ...t,
                colors: mana[0] && mana[0] !== 'C' ? [
                    mana[0]
                ] : []
            } : t;
            const n = Math.max(0, amountOf(ctx, times));
            mana = Array.from({
                length: n
            }, ()=>mana).flat();
            if (!mana.length) return true;
        }
        const ps = ctx.g.players[ctx.controller];
        const onSpent = effect.abilities?.find((a)=>a.kind === 'triggered' && a.trigger.type === 'mana_spent');
        if (effect.spend || effect.keep || onSpent || effect.spentHaste || effect.spentCommanderCounters) {__u[1096]=1;
            const source = ctx.source && (onSpent || effect.spentHaste || JSON.stringify(effect.spend ?? {}).includes('"chosen')) ? {
                source: {
                    id: ctx.source.id,
                    zcc: ctx.source.zcc
                }
            } : {};
            for (const c of mana)(ps.restricted ??= []).push({
                color: c,
                amount: 1,
                ...effect.spend ? {
                    spend: effect.spend
                } : {},
                ...effect.keep ? {
                    keep: effect.keep
                } : {},
                ...source,
                ...onSpent ? {
                    onSpent
                } : {},
                ...effect.spentHaste ? {
                    haste: effect.spentHaste
                } : {},
                ...effect.spentCommanderCounters ? {
                    commanderCounters: true
                } : {}
            });
        } else for (const c of mana)ps.pool[c]++;
        ctx.events.push({
            type: 'mana_added',
            player: ctx.controller,
            mana,
            ...madeBy(ctx),
            ...effect.spend ? {
                spend: effect.spend
            } : {}
        });
        return true;
    },
    deal_damage (node, ctx) {__u[1097]=1;
        const source = node.from ? refAsLast(ctx, ref(node, 'from')) : ctx.source && ctx.source.zone !== 'stack' ? refAsLast(ctx, {
            ref: 'self'
        }) ?? ctx.source : ctx.source;
        if (!source) return true;
        if (node.from && source.zone !== 'battlefield' && !ctx.resolution?.moves?.some((m)=>m.id === source.id)) return true;
        const nAll = Math.max(0, amountOf(ctx, node.amount));
        let dealt = 0;
        if (node.divided) {__u[1098]=1;
            const index = node.to.index ?? 0;
            const original = ctx.resolution?.entry.targets[index] ?? [];
            const division = ctx.resolution?.entry.division ?? [];
            const legal = ctx.targets[index] ?? [];
            original.forEach((t, i)=>{__u[1099]=1;
                const still = legal.some((l)=>l.kind === 'player' ? t.kind === 'player' && l.player === t.player : t.kind === 'object' && l.kind === 'object' && l.id === t.id && l.zcc === t.zcc);
                if (!still || t.kind === 'ability') return;
                const to = t.kind === 'player' ? {
                    kind: 'player',
                    player: t.player
                } : {
                    kind: 'permanent',
                    object: t.id
                };
                if (t.kind === 'object' && ctx.g.objects[t.id]?.zone !== 'battlefield') return;
                dealt += dealDamage(ctx.g, source, to, division[i] ?? 0, false, ctx.events);
            });
            if (dealt > 0 && hasKeyword(ctx.g, source, 'lifelink')) gainLife(ctx, source.controller, dealt);
            return true;
        }
        const perPlayer = JSON.stringify(node.amount ?? null).includes('"each_player"');
        const evenlyBy = node.evenly ? Math.max(1, (ctx.resolution?.entry.targets[node.to.index ?? 0] ?? []).length) : 1;
        for (const to of refRecipients(ctx, ref(node, 'to'))){__u[1100]=1;
            const o = to.kind === 'permanent' ? ctx.g.objects[to.object] : undefined;
            const n = perPlayer ? Math.max(0, amountOf({
                ...ctx,
                eachPlayer: to.kind === 'player' ? to.player : o?.controller
            }, node.amount)) : Math.floor(nAll / evenlyBy);
            const before = o && o.zone === 'battlefield' ? damageBeforeExcess(ctx.g, source, o) : Infinity;
            const sure = Boolean(node.unpreventable);
            if (o && node.excessToController && (node.excessAlways || hasKeyword(ctx.g, source, 'trample')) && n > before) {__u[1101]=1;
                dealt += dealDamage(ctx.g, source, to, before, false, ctx.events, sure);
                dealt += dealDamage(ctx.g, source, {
                    kind: 'player',
                    player: o.controller
                }, n - before, false, ctx.events, sure);
                continue;
            }
            const d = dealDamage(ctx.g, source, to, n, false, ctx.events, sure);
            dealt += d;
            if (d > 0 && to.kind === 'permanent' && ctx.resolution && ctx.g.objects[to.object]) (ctx.resolution.damagedObjects ??= []).push({
                id: to.object,
                zcc: ctx.g.objects[to.object].zcc
            });
            if (ctx.resolution && d > before) ctx.resolution.excess = (ctx.resolution.excess ?? 0) + (d - before);
        }
        if (ctx.resolution) ctx.resolution.damageDealt = (ctx.resolution.damageDealt ?? 0) + dealt;
        if (dealt > 0 && hasKeyword(ctx.g, source, 'lifelink')) gainLife(ctx, source.controller, dealt);
        return true;
    },
    each_deals (node, ctx) {__u[1102]=1;
        const plan = refObjects(ctx, ref(node, 'from')).filter((o)=>o.zone === 'battlefield').map((o)=>({
                o,
                n: node.stat === 'power' ? Math.max(0, power(ctx.g, o)) : amountOf(ctx, node.amount)
            }));
        for (const { o, n } of plan){__u[1103]=1;
            if (n <= 0) continue;
            const to = node.to === 'itself' ? [
                {
                    kind: 'permanent',
                    object: o.id
                }
            ] : node.to === 'controller' ? [
                {
                    kind: 'player',
                    player: o.controller
                }
            ] : refRecipients(ctx, ref(node, 'to'));
            let dealt = 0;
            for (const t of to)dealt += dealDamage(ctx.g, o, t, n, false, ctx.events);
            if (ctx.resolution) ctx.resolution.damageDealt = (ctx.resolution.damageDealt ?? 0) + dealt;
            if (dealt > 0 && hasKeyword(ctx.g, o, 'lifelink')) gainLife(ctx, o.controller, dealt);
        }
        return true;
    },
    draw (node, ctx) {__u[1104]=1;
        const memo = ctx.memo;
        memo.players ??= refPlayers(ctx, ref(node, 'who'));
        memo.before ??= {
            ...ctx.g.turnLog.drawn ?? {}
        };
        if (memo.n === undefined && node.upTo) {__u[1105]=1;
            const most = amountOf(ctx, node.amount);
            const p = memo.players[0];
            const said = answerOf(ctx, 'choose_option');
            if (!p || most <= 0) return true;
            if (!said) return {
                ask: {
                    kind: 'choose_option',
                    player: p,
                    options: Array.from({
                        length: most + 1
                    }, (_, i)=>String(i)),
                    text: `Draw up to ${most} cards: how many?`,
                    sourceName: sourceName(ctx)
                }
            };
            const n = Number(said.choice);
            if (!Number.isInteger(n) || n < 0 || n > most) throw new RulesError(`Choose a number from 0 to ${most}.`);
            memo.n = n;
            memo.players = [
                p
            ];
        }
        memo.n ??= amountOf(ctx, node.amount);
        const counts = memo.counts ??= perPlayerAmounts(ctx, node.amount, memo.players, memo.n);
        const total = counts.reduce((a, b)=>a + b, 0);
        const whose = (k)=>{__u[1106]=1;
            let i = 0;
            while(k >= counts[i])k -= counts[i++];
            return memo.players[i];
        };
        let answer = answerOf(ctx, 'choose_objects');
        const from = ctx.events.length;
        const noteDrawn = ()=>{__u[1107]=1;
            if (ctx.resolution) {__u[1108]=1;
                for (const e of ctx.events.slice(from))if (e.type === 'drew') (ctx.resolution.drawnIds ??= []).push(e.object);
            }
        };
        for(let k = memo.done ?? 0; k < total; k++){__u[1109]=1;
            const p = whose(k);
            const options = dredgeOptions(ctx.g, p);
            if (options.length && !answer) {__u[1110]=1;
                memo.done = k;
                noteDrawn();
                return {
                    ask: {
                        kind: 'choose_objects',
                        player: p,
                        candidates: options,
                        min: 0,
                        max: 1,
                        text: 'Dredge a card instead of drawing? (Choose none to draw.)'
                    }
                };
            }
            const chosen = answer?.objects[0] ?? null;
            if (chosen !== null && !options.includes(chosen)) throw new RulesError('Choose a card with dredge, or none.');
            answer = null;
            drawOrDredge(ctx.g, p, options.length ? chosen : null, ctx.events);
        }
        noteDrawn();
        if (ctx.resolution) {__u[1111]=1;
            const drew = ctx.resolution.drew ??= {};
            for (const p of new Set(memo.players)){__u[1112]=1;
                const n = (ctx.g.turnLog.drawn?.[p] ?? 0) - (memo.before[p] ?? 0);
                if (n > 0) drew[p] = (drew[p] ?? 0) + n;
            }
        }
        return true;
    },
    gain_life (node, ctx) {__u[1113]=1;
        const players = refPlayers(ctx, ref(node, 'who'));
        const n = perPlayerAmounts(ctx, node.amount, players);
        players.forEach((p, i)=>gainLife(ctx, p, n[i]));
        return true;
    },
    tap_choice (node, ctx) {__u[1114]=1;
        const g = ctx.g;
        const filter = bindFilter(ctx, node.filter ?? {});
        const candidates = g.zones.battlefield.filter((id)=>{__u[1115]=1;
            const o = g.objects[id];
            return o.controller === ctx.controller && !o.tapped && matchesFilter(g, o, filter, {
                controller: ctx.controller,
                source: ctx.source ?? null
            });
        });
        let chosen = [];
        const exactly = node.amount !== undefined ? Math.max(0, amountOf(ctx, node.amount)) : undefined;
        if (exactly !== undefined && candidates.length < exactly) return true;
        if (candidates.length && exactly !== 0) {__u[1116]=1;
            const answer = answerOf(ctx, 'choose_objects');
            if (!answer) {__u[1117]=1;
                const [min, max] = exactly !== undefined ? [
                    exactly,
                    exactly
                ] : [
                    0,
                    candidates.length
                ];
                return {
                    ask: {
                        kind: 'choose_objects',
                        player: ctx.controller,
                        candidates,
                        min,
                        max,
                        text: exactly !== undefined ? `Choose ${exactly} of them to tap.` : 'Choose any number of them to tap.'
                    }
                };
            }
            if (new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id)=>candidates.includes(id))) throw new RulesError('Choose untapped permanents among those.');
            if (exactly !== undefined && answer.objects.length !== exactly) throw new RulesError(`Choose exactly ${exactly}.`);
            chosen = answer.objects;
        }
        for (const id of chosen)setTapped(g, id, true, ctx.events);
        if (ctx.resolution) ctx.resolution.tappedThisWay = chosen.length;
        return true;
    },
    exile_until (node, ctx) {__u[1118]=1;
        const g = ctx.g;
        const filter = node.filter ?? {};
        const hits = [];
        const players = refPlayers(ctx, ref(node, 'who'));
        for (const p of apnap(g).filter((x)=>players.includes(x))){__u[1119]=1;
            for (const id of [
                ...zoneList(g, 'library', p)
            ]){__u[1120]=1;
                moveObject(g, id, 'exile', ctx.events);
                const o = g.objects[id];
                if (matchesFilter(g, o, filter, {
                    controller: ctx.controller,
                    source: ctx.source ?? null,
                    anyZone: true
                })) {__u[1121]=1;
                    hits.push(refTo(o));
                    break;
                }
            }
        }
        if (ctx.resolution) ctx.resolution.created = hits;
        return true;
    },
    set_life (node, ctx) {__u[1122]=1;
        const players = refPlayers(ctx, ref(node, 'who'));
        const start = ctx.g.config.startingLife;
        const value = node.value === 'starting' ? start : node.value === 'half_starting_up' ? Math.ceil(start / 2) : node.value === 'half_starting_down' ? Math.floor(start / 2) : undefined;
        const each = node.value === 'double' ? players.map((p)=>ctx.g.players[p].life * 2) : value === undefined ? perPlayerAmounts(ctx, node.amount, players) : players.map(()=>value);
        const out = [];
        for (const [i, p] of players.entries()){__u[1123]=1;
            const delta = each[i] - ctx.g.players[p].life;
            if (delta > 0) out.push({
                type: 'gain_life',
                amount: delta,
                who: {
                    ref: 'you'
                },
                asPlayer: p
            });
            else if (delta < 0) out.push({
                type: 'lose_life',
                amount: -delta,
                who: {
                    ref: 'you'
                },
                asPlayer: p
            });
        }
        return out.length ? {
            expand: out
        } : true;
    },
    lose_life (node, ctx) {__u[1124]=1;
        const players = refPlayers(ctx, ref(node, 'who'));
        const each = perPlayerAmounts(ctx, node.amount, players);
        for (const [i, p] of players.entries()){__u[1125]=1;
            const n = Math.max(0, each[i]);
            const ps = ctx.g.players[p];
            if (n > 0 && playerRule(ctx.g, p, 'life_cant_change')) continue;
            const lost = lifeLoss(ctx.g, p, n);
            ps.life -= lost;
            ctx.events.push({
                type: 'life',
                player: p,
                delta: -lost,
                life: ps.life
            });
            if (ctx.resolution && lost > 0) ctx.resolution.lifeLost = (ctx.resolution.lifeLost ?? 0) + lost;
        }
        return true;
    },
    destroy (node, ctx) {__u[1126]=1;
        destroyTogether(ctx.g, refObjects(ctx, ref(node, 'what')), ctx.events, {
            noRegen: Boolean(node.noRegen)
        });
        return true;
    },
    move (node, ctx) {__u[1127]=1;
        const to = node.to;
        if (to === 'library' && node.position === 'choice') {__u[1128]=1;
            const memo = ctx.memo;
            const g = ctx.g;
            memo.ids ??= refObjects(ctx, ref(node, 'what')).filter((o)=>o.zone !== 'stack' || node.what?.ref === 'target' && o.id !== ctx.source?.id).map((o)=>({
                    id: o.id,
                    zcc: o.zcc
                }));
            memo.where ??= {};
            const live = ()=>memo.ids.filter((r)=>g.objects[r.id]?.zcc === r.zcc);
            let answer = ctx.answer ?? null;
            for (const r of live()){__u[1129]=1;
                if (memo.where[r.id]) continue;
                const o = g.objects[r.id];
                const top = node.secondFromTop ? 'second from the top' : 'top';
                if (answer?.kind === 'choose_option' && !memo.piles) {__u[1130]=1;
                    if (answer.choice !== top && answer.choice !== 'bottom') throw new RulesError(`Choose ${top} or bottom.`);
                    memo.where[r.id] = answer.choice === 'bottom' ? 'bottom' : 'top';
                    answer = null;
                    continue;
                }
                const chooser = node.chooser === 'you' ? ctx.controller : o.owner;
                return {
                    ask: {
                        kind: 'choose_option',
                        player: chooser,
                        options: [
                            top,
                            'bottom'
                        ],
                        text: `Put ${nameOf(g, o)} ${node.secondFromTop ? 'second from the top' : 'on the top'} or on the bottom of ${chooser === o.owner ? 'your' : "its owner's"} library?`,
                        sourceName: sourceName(ctx)
                    }
                };
            }
            memo.order ??= {};
            memo.piles ??= [
                ...new Set(live().map((r)=>`${g.objects[r.id].owner}|${memo.where[r.id]}`))
            ].map((k)=>k.split('|'));
            for (const [owner, pos] of memo.piles){__u[1131]=1;
                const key = `${owner}|${pos}`;
                if (memo.order[key]) continue;
                const pile = live().filter((r)=>g.objects[r.id].owner === owner && memo.where[r.id] === pos).map((r)=>r.id);
                if (pile.length < 2) {__u[1132]=1;
                    memo.order[key] = pile;
                    continue;
                }
                if (answer?.kind === 'choose_objects') {__u[1133]=1;
                    if (answer.objects.length !== pile.length || new Set(answer.objects).size !== pile.length || !answer.objects.every((id)=>pile.includes(id))) throw new RulesError('Order all of those cards.');
                    memo.order[key] = answer.objects;
                    answer = null;
                    continue;
                }
                return {
                    ask: {
                        kind: 'choose_objects',
                        player: owner,
                        candidates: pile,
                        min: pile.length,
                        max: pile.length,
                        ordered: true,
                        text: `Order the cards going on the ${pos} of your library (first chosen goes on top of the others).`,
                        sourceName: sourceName(ctx)
                    }
                };
            }
            for (const [key, ids] of Object.entries(memo.order)){__u[1134]=1;
                const pos = key.split('|')[1];
                for (const id of pos === 'top' ? [
                    ...ids
                ].reverse() : ids)if (g.objects[id]?.zone !== 'library') moveObject(g, id, 'library', ctx.events, {
                    position: pos === 'top' && node.secondFromTop ? 2 : pos
                });
            }
            return true;
        }
        if (to === 'library' && node.position === 'shuffle') {__u[1135]=1;
            const owners = new Set();
            for (const o of refObjects(ctx, ref(node, 'what'))){__u[1136]=1;
                if (o.zone === 'stack' && o.id !== ctx.source?.id) continue;
                moveObject(ctx.g, o.id, 'library', ctx.events);
                owners.add(o.owner);
            }
            for (const p of owners){__u[1137]=1;
                shuffleInPlace(ctx.g, zoneList(ctx.g, 'library', p));
                ctx.events.push({
                    type: 'shuffled',
                    player: p
                });
            }
            return true;
        }
        if (to === 'library' && node.position === 'bottom_random') {__u[1138]=1;
            const ids = refObjects(ctx, ref(node, 'what')).filter((o)=>o.zone !== 'stack').map((o)=>o.id);
            shuffleInPlace(ctx.g, ids);
            for (const id of ids)moveObject(ctx.g, id, 'library', ctx.events, {
                position: 'bottom'
            });
            return true;
        }
        if (to === 'library' && node.order === 'any') {__u[1139]=1;
            const ids = refObjects(ctx, ref(node, 'what')).filter((o)=>o.zone !== 'stack' && o.zone !== 'library').map((o)=>o.id);
            const answer = ids.length > 1 ? answerOf(ctx, 'choose_objects') : null;
            if (ids.length > 1 && !answer) {__u[1140]=1;
                const where = node.position === 'top' ? 'top' : 'bottom';
                return {
                    ask: {
                        kind: 'choose_objects',
                        player: ctx.controller,
                        candidates: ids,
                        min: ids.length,
                        max: ids.length,
                        text: `Order these cards for the ${where} of ${ids.every((id)=>ctx.g.objects[id].owner === ctx.controller) ? 'your' : "their owner's"} library (first chosen goes on top of the others).`,
                        ordered: true
                    }
                };
            }
            const order = answer?.objects ?? ids;
            if (order.length !== ids.length || !order.every((id)=>ids.includes(id)) || new Set(order).size !== order.length) throw new RulesError('Put each of those cards in order.');
            for (const id of node.position === 'top' ? [
                ...order
            ].reverse() : order)moveObject(ctx.g, id, 'library', ctx.events, {
                position: node.position === 'top' ? 'top' : 'bottom'
            });
            return true;
        }
        const movedOnto = [];
        const plan = [];
        for (const o of refObjects(ctx, ref(node, 'what'))){__u[1141]=1;
            if (to === 'library') {__u[1142]=1;
                plan.push({
                    id: o.id,
                    to: 'library',
                    opts: {
                        position: node.position === 'bottom' ? 'bottom' : typeof node.position === 'number' ? node.position : node.beneath !== undefined ? Math.max(0, amountOf(ctx, node.beneath)) + 1 : 'top'
                    }
                });
            } else if (to === 'battlefield') {__u[1143]=1;
                const controller = node.under === 'you' ? ctx.controller : o.owner;
                if (o.zone === 'stack' || o.zone === 'battlefield') continue;
                const counters = node.countersIfCreature && !faceOf(ctx.g, o).types.includes('Creature') ? undefined : node.counters;
                const dfc = (ctx.g.cards[o.card]?.faces.length ?? 0) > 1 && [
                    'transform',
                    'modal_dfc',
                    'meld'
                ].includes(ctx.g.cards[o.card].layout);
                if (node.transformed && !dfc) continue;
                const attachTo = node.attachTo ? refObjects(ctx, ref(node, 'attachTo'))[0] : undefined;
                const onto = attachTo && attachTo.zone === 'battlefield' ? attachTo : undefined;
                if (node.attachTo && faceOf(ctx.g, o).subtypes.includes('Aura') && (!onto || !canAttach(ctx.g, o, onto))) continue;
                plan.push({
                    id: o.id,
                    to: 'battlefield',
                    opts: {
                        controller,
                        ...counters ? {
                            counters
                        } : {},
                        ...node.transformed ? {
                            face: 1
                        } : {},
                        ...node.tapped ? {
                            tapped: true
                        } : {},
                        ...onto ? {
                            attached: true
                        } : {}
                    },
                    then: ()=>{__u[1144]=1;
                        const now = ctx.g.objects[o.id];
                        if (now.zone === 'battlefield') movedOnto.push({
                            id: now.id,
                            zcc: now.zcc
                        });
                        if (onto && now.zone === 'battlefield') attach(ctx.g, now, onto, ctx.events);
                        if (node.attacking && now.zone === 'battlefield') enterAttacking(ctx.g, now, ctx.source ?? undefined);
                    }
                });
            } else if (node.until === 'opponent_monarch') {__u[1145]=1;
                if (o.zone !== 'battlefield') continue;
                plan.push({
                    id: o.id,
                    to: 'exile',
                    then: ()=>{__u[1146]=1;
                        const now = ctx.g.objects[o.id];
                        if (now.zone === 'exile') (ctx.g.exiledUntil ??= []).push({
                            source: {
                                id: '',
                                zcc: 0
                            },
                            object: {
                                id: now.id,
                                zcc: now.zcc
                            },
                            monarch: {
                                controller: ctx.controller,
                                was: ctx.g.monarch ?? null
                            }
                        });
                    }
                });
            } else if (node.until === 'source_leaves') {__u[1147]=1;
                const src = ctx.source;
                if (!src || src.zone !== 'battlefield' || ctx.sourceZcc !== undefined && src.zcc !== ctx.sourceZcc) continue;
                if (o.zone !== 'battlefield') continue;
                const from = {
                    id: src.id,
                    zcc: src.zcc
                };
                plan.push({
                    id: o.id,
                    to: 'exile',
                    then: ()=>void (ctx.g.exiledUntil ??= []).push({
                            source: from,
                            object: {
                                id: o.id,
                                zcc: o.zcc
                            }
                        })
                });
            } else {__u[1148]=1;
                if (o.zone === 'stack' && o.id !== ctx.source?.id && node.what?.ref !== 'target') continue;
                plan.push({
                    id: o.id,
                    to,
                    then: ()=>{__u[1149]=1;
                        if (to === 'exile' && ctx.g.objects[o.id]?.zone === 'exile') movedOnto.push({
                            id: o.id,
                            zcc: ctx.g.objects[o.id].zcc
                        });
                        if (node.faceDown && to === 'exile') exiledFaceDown(ctx.g, o.id, ctx.controller, ctx.events);
                        const withCounters = node.counters;
                        if (withCounters && to === 'exile' && ctx.g.objects[o.id].zone === 'exile') for (const [k, n] of Object.entries(withCounters))ctx.g.objects[o.id].counters[k] = (ctx.g.objects[o.id].counters[k] ?? 0) + n;
                        if (node.gainSuspend && to === 'exile' && ctx.g.objects[o.id].zone === 'exile') ctx.g.objects[o.id].suspended = true;
                        if (node.warp && o.zone === 'exile') (ctx.g.mayPlay ??= []).push({
                            object: {
                                id: o.id,
                                zcc: o.zcc
                            },
                            player: o.owner,
                            mode: 'cast',
                            firstTurn: ctx.g.turn + 1,
                            lastTurn: Number.MAX_SAFE_INTEGER
                        });
                        const src = ctx.source;
                        if (to === 'exile' && src && src.id !== o.id) o.exiledBy = {
                            id: src.id,
                            zcc: battlefieldZcc(ctx.g, src)
                        };
                    }
                });
            }
        }
        moveTogether(ctx.g, plan, ctx.events);
        if ((to === 'battlefield' || to === 'exile') && ctx.resolution) ctx.resolution.movedOnto = movedOnto;
        return true;
    },
    counter (node, ctx) {__u[1150]=1;
        for (const entry of refEntries(ctx, ref(node, 'what'))){__u[1151]=1;
            if (entry.kind !== 'ability') continue;
            if (abilitiesUncounterable(ctx.g)) continue;
            ctx.g.stack = ctx.g.stack.filter((e)=>!(e.kind === 'ability' && e.id === entry.id));
            ctx.events.push({
                type: 'countered',
                object: entry.id
            });
            const from = ctx.g.objects[entry.source.id];
            if (ctx.resolution && from?.zone === 'battlefield' && from.zcc === entry.source.zcc) (ctx.resolution.counteredSources ??= []).push({
                id: from.id,
                zcc: from.zcc
            });
        }
        for (const o of refObjects(ctx, ref(node, 'what'))){__u[1152]=1;
            if (o.zone !== 'stack') continue;
            if (hasRule(ctx.g, o, 'cant_be_countered') || uncounterable(ctx.g, o, ctx.source ?? null)) continue;
            const to = node.to;
            const caster = o.controller;
            if (to === 'hand') moveObject(ctx.g, o.id, 'hand', ctx.events);
            else if (to) moveObject(ctx.g, o.id, 'library', ctx.events, {
                position: to === 'library_top' ? 'top' : 'bottom'
            });
            else moveObject(ctx.g, o.id, node.exile ? 'exile' : 'graveyard', ctx.events);
            const now = ctx.g.objects[o.id];
            if (node.counters && now?.zone === 'exile') for (const [k, n] of Object.entries(node.counters))now.counters[k] = (now.counters[k] ?? 0) + n;
            if (node.gainSuspend && now?.zone === 'exile') now.suspended = true;
            ctx.events.push({
                type: 'countered',
                object: o.id,
                by: ctx.controller,
                caster
            });
            if (ctx.resolution) ctx.resolution.countered = (ctx.resolution.countered ?? 0) + 1;
        }
        return true;
    },
    tap (node, ctx) {__u[1153]=1;
        for (const o of refObjects(ctx, ref(node, 'what')))if (o.zone === 'battlefield') setTapped(ctx.g, o.id, true, ctx.events);
        return true;
    },
    untap (node, ctx) {__u[1154]=1;
        for (const o of refObjects(ctx, ref(node, 'what')))if (o.zone === 'battlefield') setTapped(ctx.g, o.id, false, ctx.events);
        return true;
    },
    craft_return (_node, ctx) {__u[1155]=1;
        const entry = ctx.resolution?.entry;
        const r = entry?.kind === 'ability' ? entry.source : undefined;
        const o = r ? ctx.g.objects[r.id] : undefined;
        const def = o ? ctx.g.cards[o.card] : undefined;
        if (!o || o.zone !== 'exile' || o.zcc !== r.zcc + 1 || def?.layout !== 'transform' || def.faces.length !== 2) return true;
        moveObject(ctx.g, o.id, 'battlefield', ctx.events, {
            controller: o.owner,
            face: 1
        });
        return true;
    },
    vote (node, ctx) {__u[1156]=1;
        const g = ctx.g;
        const NO_VOTE = "Don't vote";
        const memo = ctx.memo;
        const among = node.among;
        const options = node.options ?? [];
        if (!memo.ballots) {__u[1157]=1;
            const live = livePlayers(g);
            memo.ballots = [];
            for(let p = ctx.controller, i = 0; p && i < g.order.length; p = nextPlayer(g, p), i++){__u[1158]=1;
                if (!live.includes(p)) continue;
                memo.ballots.push({
                    player: p,
                    optional: false
                });
                for(let n = playerRule(g, p, 'extra_vote'); n > 0; n--)memo.ballots.push({
                    player: p,
                    optional: false
                });
                for(let n = playerRule(g, p, 'may_extra_vote'); n > 0; n--)memo.ballots.push({
                    player: p,
                    optional: true
                });
            }
            memo.next = 0;
            memo.hidden = [];
            if (among) {__u[1159]=1;
                memo.candidates = refObjects(ctx, {
                    ref: 'all',
                    filter: among
                }).map((o)=>o.id);
                if (!memo.candidates.length) memo.ballots = [];
            }
            if (ctx.resolution) {__u[1160]=1;
                ctx.resolution.votes = Object.fromEntries(options.map((o)=>[
                        o,
                        0
                    ]));
                ctx.resolution.voted = [];
            }
        }
        const ballot = memo.ballots[memo.next];
        const tally = (choice)=>{__u[1161]=1;
            if (ctx.resolution) ctx.resolution.votes[choice] = (ctx.resolution.votes[choice] ?? 0) + 1;
            const event = {
                type: 'voted',
                player: ballot.player,
                choice: among ? nameOf(g, g.objects[choice]) : choice,
                ...among ? {
                    object: choice
                } : {}
            };
            (node.secret ? memo.hidden : ctx.events).push(event);
        };
        if (ballot && among) {__u[1162]=1;
            const answer = answerOf(ctx, 'choose_objects');
            if (answer) {__u[1163]=1;
                const picked = answer.objects;
                if (picked.length > 1 || !picked.length && !ballot.optional || picked.some((id)=>!memo.candidates.includes(id))) throw new RulesError('Vote for one of them.');
                if (picked.length) tally(picked[0]);
                memo.next++;
            }
        } else if (ballot) {__u[1164]=1;
            const answer = answerOf(ctx, 'choose_option');
            if (answer) {__u[1165]=1;
                if (!options.includes(answer.choice) && !(ballot.optional && answer.choice === NO_VOTE)) throw new RulesError('Vote for one of the options.');
                if (answer.choice !== NO_VOTE) tally(answer.choice);
                memo.next++;
            }
        }
        const now = memo.ballots[memo.next];
        if (now) {__u[1166]=1;
            const extra = memo.next > 0 && memo.ballots[memo.next - 1].player === now.player ? ' (an additional vote)' : '';
            if (among) {__u[1167]=1;
                return {
                    ask: {
                        kind: 'choose_objects',
                        player: now.player,
                        candidates: memo.candidates,
                        min: now.optional ? 0 : 1,
                        max: 1,
                        text: `Vote for one${extra}.`
                    }
                };
            }
            return {
                ask: {
                    kind: 'choose_option',
                    player: now.player,
                    options: now.optional ? [
                        ...options,
                        NO_VOTE
                    ] : options,
                    text: `Vote for ${options.join(' or ')}${extra}.`,
                    sourceName: sourceName(ctx)
                }
            };
        }
        ctx.events.push(...memo.hidden);
        memo.hidden = [];
        if (among && ctx.resolution) {__u[1168]=1;
            const counts = ctx.resolution.votes;
            const most = Math.max(0, ...Object.values(counts));
            ctx.resolution.voted = most > 0 ? Object.keys(counts).filter((id)=>counts[id] === most && g.objects[id]).map((id)=>({
                    id,
                    zcc: g.objects[id].zcc
                })) : [];
        }
        return true;
    },
    skip_next (node, ctx) {__u[1169]=1;
        const what = node.what;
        const n = node.amount === undefined ? 1 : amountOf(ctx, node.amount);
        for (const p of refPlayers(ctx, ref(node, 'who'))){__u[1170]=1;
            const ps = ctx.g.players[p];
            if (!ps || n <= 0) continue;
            const sk = ps.skipNext ??= {};
            if (node.thisTurn) sk.combatThisTurn = ctx.g.turn;
            else if (what === 'combat_turn') sk.combatTurn = (sk.combatTurn ?? 0) + n;
            else sk[what] = (sk[what] ?? 0) + n;
        }
        return true;
    },
    choose_number (node, ctx) {__u[1171]=1;
        const min = node.min;
        const options = Array.from({
            length: node.max - min + 1
        }, (_, i)=>String(min + i));
        const answer = answerOf(ctx, 'choose_option');
        if (!answer) return {
            ask: {
                kind: 'choose_option',
                player: ctx.controller,
                options,
                text: `Choose a number between ${min} and ${node.max}.`,
                sourceName: sourceName(ctx)
            }
        };
        if (!options.includes(answer.choice)) throw new RulesError('Choose one of the numbers.');
        return {
            expand: bindX(node.effects, Number(answer.choice))
        };
    },
    choose_one (node, ctx) {__u[1172]=1;
        const can = (o)=>!node.feasibleOnly || o.every((e)=>feasible(e, ctx));
        const offered = node.options.flatMap((o, i)=>can(o) ? [
                i
            ] : []);
        const labels = offered.map((i)=>node.labels[i]);
        const options = offered.map((i)=>node.options[i]);
        if (!options.length) return true;
        if (node.feasibleOnly && options.length === 1) return {
            expand: options[0]
        };
        const answer = answerOf(ctx, 'choose_option');
        if (!answer) return {
            ask: {
                kind: 'choose_option',
                player: ctx.controller,
                options: labels,
                text: `Choose: ${labels.join(' or ')}.`,
                sourceName: sourceName(ctx)
            }
        };
        const i = labels.indexOf(answer.choice);
        if (i < 0) throw new RulesError('Choose one of the options.');
        return {
            expand: options[i]
        };
    },
    player_effect (node, ctx) {__u[1173]=1;
        const g = ctx.g;
        const lastTurn = lastTurnFor(node.until, g, ctx.controller);
        const players = refPlayers(ctx, ref(node, 'who'));
        const filter = node.filter ? {
            filter: node.filter
        } : {};
        const amount = typeof node.amount === 'number' ? {
            amount: node.amount,
            timestamp: ++g.clock
        } : {};
        g.playerEffects = [
            ...(g.playerEffects ?? []).filter((e)=>e.lastTurn >= g.turn),
            ...players.map((player)=>({
                    player,
                    rule: node.rule,
                    lastTurn,
                    ...filter,
                    ...amount
                }))
        ];
        return true;
    },
    prohibit_casting (node, ctx) {__u[1174]=1;
        const g = ctx.g;
        const players = refPlayers(ctx, ref(node, 'who'));
        if (!players.length) return true;
        const lastTurn = lastTurnFor(node.until, g, ctx.controller);
        g.castBans = [
            ...(g.castBans ?? []).filter((b)=>b.lastTurn >= g.turn),
            {
                players,
                controller: ctx.controller,
                lastTurn,
                ...node.filter ? {
                    filter: node.filter
                } : {},
                ...node.fromZones ? {
                    fromZones: node.fromZones
                } : {},
                ...node.activate === 'non_mana' ? {
                    activateNonMana: true
                } : {}
            }
        ];
        return true;
    },
    repeat (node, ctx) {__u[1175]=1;
        const n = Math.max(0, amountOf(ctx, node.times));
        const effects = node.effects;
        return n ? {
            expand: Array.from({
                length: n
            }, ()=>effects).flat()
        } : true;
    },
    roll_die (node, ctx) {__u[1176]=1;
        const g = ctx.g;
        const memo = ctx.memo;
        if (memo.result === undefined) {__u[1177]=1;
            const sides = Number(node.sides);
            const rolls = Array.from({
                length: Number(node.count ?? 1)
            }, ()=>1 + Math.floor(nextRandom(g) * sides));
            const kept = node.ignoreLower ? [
                Math.max(...rolls)
            ] : rolls;
            if (!node.random) for (const r of kept)ctx.events.push({
                type: 'die_rolled',
                player: ctx.controller,
                sides,
                result: r
            });
            memo.result = kept.reduce((a, b)=>a + b, 0);
            if (ctx.resolution) ctx.resolution.dieResult = memo.result;
        }
        const result = memo.result;
        const row = (node.table ?? []).find((r)=>result >= r.min && result <= r.max);
        return row ? {
            expand: row.effects
        } : true;
    },
    damage_unpreventable (node, ctx) {__u[1178]=1;
        if (node.laterTurn) {__u[1179]=1;
            const turn = ctx.g.extraTurns?.find((t)=>t.id === ctx.resolution?.extraTurn);
            if (turn) turn.unpreventable = true;
            return true;
        }
        ctx.g.unpreventableTurn = ctx.g.turn;
        return true;
    },
    untap_chosen (node, ctx) {__u[1180]=1;
        const g = ctx.g;
        const n = amountOf(ctx, node.amount ?? 1);
        const candidates = g.zones.battlefield.filter((id)=>g.objects[id].tapped && matchesFilter(g, g.objects[id], node.filter, {
                controller: ctx.controller,
                source: ctx.source ?? null
            }));
        if (!candidates.length || n <= 0) return true;
        const answer = answerOf(ctx, 'choose_objects');
        const min = node.exactly ? Math.min(n, candidates.length) : 0;
        if (!answer) return {
            ask: {
                kind: 'choose_objects',
                player: ctx.controller,
                candidates,
                min,
                max: Math.min(n, candidates.length),
                text: node.exactly ? `Untap ${n}.` : `Untap up to ${n}.`
            }
        };
        if (answer.objects.length > n || answer.objects.length < min || new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id)=>candidates.includes(id))) throw new RulesError(`Choose up to ${n} to untap.`);
        for (const id of answer.objects)setTapped(g, id, false, ctx.events);
        return true;
    },
    add_counters (node, ctx) {__u[1181]=1;
        if (node.divided) {__u[1182]=1;
            const index = node.what.index ?? 0;
            const original = ctx.resolution?.entry.targets[index] ?? [];
            const division = ctx.resolution?.entry.division ?? [];
            const legal = ctx.targets[index] ?? [];
            original.forEach((t, i)=>{__u[1183]=1;
                if (t.kind !== 'object' || !legal.some((l)=>l.kind === 'object' && l.id === t.id && l.zcc === t.zcc)) return;
                const o = ctx.g.objects[t.id];
                if (o?.zone === 'battlefield') addCounters(ctx, o, String(node.counter), division[i] ?? 0);
            });
            return true;
        }
        const n = amountOf(ctx, node.amount);
        if (node.choose) {__u[1184]=1;
            const g = ctx.g;
            const candidates = g.zones.battlefield.filter((id)=>matchesFilter(g, g.objects[id], node.choose, {
                    controller: ctx.controller,
                    source: ctx.source ?? null
                }));
            if (!candidates.length) return true;
            const answer = answerOf(ctx, 'choose_objects');
            if (!answer) return {
                ask: {
                    kind: 'choose_objects',
                    player: ctx.controller,
                    candidates,
                    min: 1,
                    max: 1,
                    text: `Choose one to put ${n === 1 ? 'a counter' : `${n} counters`} on.`,
                    sourceName: sourceName(ctx)
                }
            };
            if (answer.objects.length !== 1 || !candidates.includes(answer.objects[0])) throw new RulesError('Choose one of them.');
            const chosen = g.objects[answer.objects[0]];
            addCounters(ctx, chosen, String(node.counter), n);
            if (ctx.resolution) ctx.resolution.chosenObject = {
                id: chosen.id,
                zcc: chosen.zcc
            };
            return true;
        }
        for (const o of refObjects(ctx, ref(node, 'what')))if (o.zone === 'battlefield') addCounters(ctx, o, String(node.counter), n);
        return true;
    },
    modify (node, ctx) {__u[1185]=1;
        const flashback = Array.isArray(node.keywords) && node.keywords.every((k)=>k.id === 'flashback');
        const spellColor = Array.isArray(node.colors) && node.power === undefined && node.types === undefined && node.keywords === undefined;
        const permanentSpell = (o)=>o.zone === 'stack' && PERMANENT_CARD_TYPES.some((t)=>chars(ctx.g, o).types.includes(t));
        const objects = refObjects(ctx, ref(node, 'what')).filter((o)=>o.zone === 'battlefield' || flashback && o.zone === 'graveyard' || spellColor && o.zone === 'stack' || permanentSpell(o));
        const what = ref(node, 'what');
        const rulesOnly = (Array.isArray(node.rules) || node.combat) && CHARACTERISTIC_FIELDS.every((k)=>node[k] === undefined) && !node.double;
        let affects = what.ref === 'all' ? what.filter : undefined;
        if (rulesOnly && affects?.otherThan) (({ otherThan: _o, ...rest })=>affects = rest)(bindFilter(ctx, affects));
        const live = rulesOnly && affects && !JSON.stringify(affects).includes('"ref"') && !JSON.stringify(affects).includes('chosen') ? affects : undefined;
        if (!objects.length && !live) return true;
        const g = ctx.g;
        if (objects.length === 1 && JSON.stringify(node.keywords ?? null).includes('"ref":"exiled_with"')) {__u[1186]=1;
            for (const m of ctx.resolution?.moves ?? [])if (m.to === 'exile' && g.objects[m.id]?.zone === 'exile') g.objects[m.id].exiledBy = {
                id: objects[0].id,
                zcc: battlefieldZcc(g, objects[0])
            };
        }
        const lent = node.abilitiesOf ? lentBy(g, refObjects(ctx, node.abilitiesOf), node.except) : [];
        if (neverStarts(node, ctx.controller, ctx.source, ctx.sourceZcc)) return true;
        const chosen = ctx.resolution?.chosen ?? {};
        let keywords = Array.isArray(node.keywords) || lent.length ? [
            ...node.keywords ?? [],
            ...lent
        ] : undefined;
        if (keywords?.some((k)=>(k.id === 'protection' || k.id === 'hexproof_from') && k.text || k.id === 'untargetable_by_opponents' || k.id === 'untargetable' && k.opponents)) {__u[1187]=1;
            const src = ctx.source;
            const lk = src && !src.chosen ? g.lastKnown?.[src.id] : undefined;
            const before = src?.chosen ?? (lk && lk.zcc + 1 === src.zcc ? lk.chosen : undefined);
            let color = chosen.color ?? before?.color;
            const choice = keywords.flatMap((k)=>(k.id === 'protection' || k.id === 'hexproof_from') && k.text ? splitQualities(k.text).map(readQuality) : []).find((r)=>r?.kind === 'choice');
            if (choice?.kind === 'choice') {__u[1188]=1;
                const chooser = choice.chooser === 'its_controller' ? objects[0].controller : ctx.controller;
                const options = [
                    ...choice.colorless ? [
                        'colorless'
                    ] : [],
                    ...choice.artifacts ? [
                        'artifacts'
                    ] : [],
                    'W',
                    'U',
                    'B',
                    'R',
                    'G'
                ];
                const answer = answerOf(ctx, 'choose_option');
                if (!answer) return {
                    ask: {
                        kind: 'choose_option',
                        player: chooser,
                        options,
                        text: 'Choose a color (protection).',
                        sourceName: sourceName(ctx)
                    }
                };
                if (!options.includes(answer.choice)) throw new RulesError('Choose one of the options.');
                color = answer.choice;
            }
            let cardType;
            if (keywords.some((k)=>k.id === 'protection' && k.text && splitQualities(k.text).some((q)=>readQuality(q)?.kind === 'type_choice'))) {__u[1189]=1;
                const answer = answerOf(ctx, 'choose_option');
                if (!answer) return {
                    ask: {
                        kind: 'choose_option',
                        player: ctx.controller,
                        options: [
                            ...CARD_TYPE_PLURALS
                        ],
                        text: 'Choose a card type (protection).',
                        sourceName: sourceName(ctx)
                    }
                };
                if (!CARD_TYPE_PLURALS.includes(answer.choice)) throw new RulesError('Choose one of the options.');
                cardType = answer.choice;
            }
            const creatureType = chosen.creatureType ?? before?.creatureType;
            keywords = bindQualityKeywords(keywords, {
                you: ctx.controller,
                ...src ? {
                    grantedBy: src.id
                } : {},
                ...color ? {
                    color
                } : {},
                ...creatureType ? {
                    creatureType
                } : {},
                ...cardType ? {
                    cardType
                } : {}
            });
        }
        if (node.double) {__u[1190]=1;
            const k = node.triple ? 2 : 1;
            for (const o of objects){__u[1191]=1;
                const p = k * power(g, o);
                const t = node.double === 'both' ? k * toughness(g, o) : 0;
                g.effects.push({
                    id: `e${g.nextId++}`,
                    timestamp: ++g.clock,
                    source: ctx.source ? {
                        id: ctx.source.id,
                        zcc: ctx.source.zcc
                    } : {
                        id: '',
                        zcc: 0
                    },
                    controller: ctx.controller,
                    objects: [
                        {
                            id: o.id,
                            zcc: o.zcc
                        }
                    ],
                    power: p,
                    toughness: t,
                    ...lasting(node, g, ctx.controller, ctx.source, 'eot')
                });
            }
            return true;
        }
        g.effects.push({
            id: `e${g.nextId++}`,
            timestamp: ++g.clock,
            source: ctx.source ? {
                id: ctx.source.id,
                zcc: ctx.source.zcc
            } : {
                id: '',
                zcc: 0
            },
            controller: ctx.controller,
            objects: live ? [] : objects.map((o)=>({
                    id: o.id,
                    zcc: o.zcc
                })),
            ...live ? {
                filter: live
            } : {},
            ...node.power !== undefined ? {
                power: amountOf(ctx, node.power),
                toughness: amountOf(ctx, node.toughness ?? 0)
            } : {},
            ...keywords ? {
                keywords
            } : {},
            ...Array.isArray(node.loseKeywords) ? {
                loseKeywords: node.loseKeywords
            } : {},
            ...Array.isArray(node.cantHave) ? {
                cantHave: node.cantHave
            } : {},
            ...Array.isArray(node.rules) ? {
                rules: node.rules
            } : {},
            ...node.combat ? {
                combat: bindCombat(node.combat, ctx.controller, chosen.color ?? ctx.source?.chosen?.color)
            } : {},
            ...Array.isArray(node.types) ? {
                types: node.types,
                subtypes: node.subtypes ?? [],
                retainTypes: Boolean(node.retainTypes)
            } : {},
            ...node.allCreatureTypes ? {
                types: [],
                subtypes: [
                    ...CREATURE_TYPES
                ],
                retainTypes: true
            } : {},
            ...Array.isArray(node.colors) ? {
                colors: node.colors.flatMap((c)=>c === 'chosen' ? chosen.color ? [
                        chosen.color
                    ] : [] : c === 'chosen_colors' ? chosen.colors ?? [] : [
                        c
                    ])
            } : {},
            ...Array.isArray(node.addColors) ? {
                addColors: node.addColors
            } : {},
            ...Array.isArray(node.creatureTypes) ? {
                creatureTypes: node.creatureTypes.flatMap((t)=>t === 'chosen' ? chosen.creatureType ? [
                        chosen.creatureType
                    ] : [] : [
                        t
                    ])
            } : {},
            ...Array.isArray(node.landTypes) ? {
                landTypes: node.landTypes.flatMap((t)=>t === 'chosen' ? chosen.landType ? [
                        chosen.landType
                    ] : [] : [
                        t
                    ])
            } : {},
            ...node.loseAbilities ? {
                loseAbilities: true
            } : {},
            ...node.setPower !== undefined ? {
                setPower: amountOf(ctx, node.setPower),
                ...node.powerOnly ? {} : {
                    setToughness: amountOf(ctx, node.setToughness ?? 0)
                }
            } : {},
            ...node.setPower === undefined && node.setToughness !== undefined ? {
                setToughness: amountOf(ctx, node.setToughness)
            } : {},
            ...node.livePower !== undefined ? {
                livePT: {
                    power: node.livePower,
                    toughness: node.liveToughness ?? node.livePower
                }
            } : {},
            ...node.switchPT ? {
                switchPT: true
            } : {},
            ...lasting(node, g, ctx.controller, ctx.source, 'eot')
        });
        return true;
    },
    lock_untap (node, ctx) {__u[1192]=1;
        if (!ctx.source) return true;
        const kind = node.while === 'controlled' || node.while === 'present' ? node.while : undefined;
        for (const o of refObjects(ctx, ref(node, 'what'))){__u[1193]=1;
            if (o.zone === 'battlefield') (o.untapLocks ??= []).push({
                id: ctx.source.id,
                zcc: ctx.source.zcc,
                ...kind ? {
                    while: kind,
                    controller: ctx.controller
                } : {}
            });
        }
        return true;
    },
    create_token (node, ctx) {__u[1194]=1;
        const n = amountOf(ctx, node.amount);
        const sized = node.size !== undefined ? Math.max(0, amountOf(ctx, node.size)) : null;
        const tokenFace = node.token;
        const face = sized !== null && tokenFace ? {
            ...tokenFace,
            power: tokenFace.power === 'X' ? String(sized) : tokenFace.power,
            toughness: tokenFace.toughness === 'X' ? String(sized) : tokenFace.toughness
        } : tokenFace;
        if (node.attackingEach && face) {__u[1195]=1;
            const g = ctx.g;
            const memo = ctx.memo;
            const opponents = livePlayers(g).filter((p)=>p !== ctx.controller);
            memo.created ??= [];
            let answer = answerOf(ctx, 'choose_option');
            for(let i = memo.i ?? 0; i < opponents.length; i++){__u[1196]=1;
                const q = opponents[i];
                let at = {
                    kind: 'player',
                    player: q
                };
                const walkers = node.orPlaneswalker && g.combat?.attackersDeclared ? g.zones.battlefield.filter((id)=>g.objects[id].controller === q && hasType(g, g.objects[id], 'Planeswalker')) : [];
                if (walkers.length) {__u[1197]=1;
                    const options = [
                        g.players[q].name ?? q,
                        ...walkers.map((id)=>`${nameOf(g, g.objects[id])} (${id})`)
                    ];
                    if (!answer) {__u[1198]=1;
                        memo.i = i;
                        return {
                            ask: {
                                kind: 'choose_option',
                                player: ctx.controller,
                                options,
                                text: `The token attacks ${g.players[q].name ?? q} or one of their planeswalkers:`,
                                sourceName: sourceName(ctx)
                            }
                        };
                    }
                    const k = options.indexOf(answer.choice);
                    if (k < 0) throw new RulesError('Choose that player or one of their planeswalkers.');
                    answer = null;
                    if (k > 0) at = {
                        kind: 'planeswalker',
                        object: walkers[k - 1]
                    };
                }
                const made = memo.created;
                createTokens(g, ctx.controller, face, n, ctx.events, {
                    tapped: true,
                    event: memo.adds ??= [],
                    each: (t)=>{__u[1199]=1;
                        enterAttacking(g, t, ctx.source, at);
                        made.push({
                            id: t.id,
                            zcc: t.zcc
                        });
                    }
                });
                memo.i = i + 1;
            }
            if (ctx.resolution) ctx.resolution.created = memo.created;
            return true;
        }
        const perMoved = node.forEachMoved ? movedThisWay(ctx, node.forEachMoved).map((m)=>m.controller) : null;
        const players = perMoved ?? (node.who ? refPlayers(ctx, ref(node, 'who')) : [
            ctx.controller
        ]);
        const attachTo = node.attachTo ? refObjects(ctx, ref(node, 'attachTo'))[0] : undefined;
        if (node.attachTo && !attachTo) return true;
        const originals = node.copyOf ? refCopiables(ctx, ref(node, 'copyOf'), Boolean(node.ofCard)) : [
            undefined
        ];
        let except = node.except;
        if (except?.halfStats && node.copyOf) {__u[1200]=1;
            const of = ref(node, 'copyOf');
            const half = (stat)=>Math.max(0, amountOf(ctx, {
                    kind: 'stat',
                    stat,
                    of,
                    half: 'up'
                }));
            const { halfStats: _h, ...rest } = except;
            except = {
                ...rest,
                power: half('power'),
                toughness: half('toughness')
            };
        }
        const sources = node.copyEach ? originals : originals.slice(0, 1);
        const copies = sources.map((original)=>original ? withExceptions(ctx.g, original.copy, except) : undefined);
        if (!copies.length) return true;
        const created = [];
        const adds = (node.sameEvent ? ctx.resolution?.tokenAdds : undefined) ?? {};
        if (ctx.resolution) ctx.resolution.tokenAdds = adds;
        for (const [ci, copy] of copies.entries())for (const p of players){__u[1201]=1;
            const opts = {
                tapped: Boolean(node.tapped),
                event: adds[p] ??= [],
                each: (t)=>{__u[1202]=1;
                    if (attachTo) attach(ctx.g, t, attachTo, ctx.events);
                    const at = node.attackingPlayer ? refPlayers(ctx, node.attackingPlayer)[0] : undefined;
                    if (node.attacking) enterAttacking(ctx.g, t, ctx.source, at ? {
                        kind: 'player',
                        player: at
                    } : undefined);
                    created.push({
                        id: t.id,
                        zcc: t.zcc
                    });
                }
            };
            if (copy) createTokenCopies(ctx.g, p, copy, n, ctx.events, {
                ...opts,
                counters: copyEntersWith(ctx, except, ctx.g.cards[copy.card]?.faces[copy.face], p, sources[ci])
            });
            else if (face) createTokens(ctx.g, p, face, n, ctx.events, opts);
        }
        if (ctx.resolution) ctx.resolution.created = created;
        return true;
    },
    scry (node, ctx) {__u[1203]=1;
        if (node.who) {__u[1204]=1;
            const [p] = refPlayers(ctx, ref(node, 'who'));
            if (p === undefined) return true;
            return {
                expand: [
                    {
                        type: 'scry',
                        amount: amountOf(ctx, node.amount),
                        asPlayer: p
                    }
                ]
            };
        }
        return lookAtTop(ctx, amountOf(ctx, node.amount), 'scry');
    },
    fateseal (node, ctx) {__u[1205]=1;
        const [p] = node.who ? refPlayers(ctx, ref(node, 'who')) : [];
        if (p === undefined || p === ctx.controller) return true;
        return lookAtTop(ctx, amountOf(ctx, node.amount), 'scry', false, p, true);
    },
    surveil (node, ctx) {__u[1206]=1;
        return lookAtTop(ctx, amountOf(ctx, node.amount), 'surveil');
    },
    mill (node, ctx) {__u[1124]=1;
        const players = refPlayers(ctx, ref(node, 'who'));
        const each = perPlayerAmounts(ctx, node.amount, players);
        for (const [i, p] of players.entries()){__u[1207]=1;
            const k = replaceQuantity(ctx.g, 'mill', each[i], {
                player: p
            });
            const milled = zoneList(ctx.g, 'library', p).slice(0, k);
            for (const id of milled)moveObject(ctx.g, id, 'graveyard', ctx.events);
            if (milled.length) ctx.events.push({
                type: 'milled',
                player: p,
                objects: milled
            });
        }
        return true;
    },
    discard (node, ctx) {__u[1208]=1;
        const players = refPlayers(ctx, ref(node, 'who'));
        if (node.all) {__u[1209]=1;
            const filter = node.filter ? liveFilter(ctx, node.filter) : null;
            for (const p of players){__u[1210]=1;
                const hand = zoneList(ctx.g, 'hand', p).filter((id)=>!filter || matchesFilter(ctx.g, ctx.g.objects[id], filter, {
                        controller: ctx.controller,
                        source: ctx.source ?? null,
                        anyZone: true
                    }));
                for (const id of hand)discardRecorded(ctx, id);
                if (ctx.resolution) (ctx.resolution.discarded ??= {})[p] = (ctx.resolution.discarded[p] ?? 0) + hand.length;
            }
            return true;
        }
        const n = amountOf(ctx, node.amount);
        if (node.random) {__u[1211]=1;
            for (const p of players){__u[1212]=1;
                const hand = [
                    ...zoneList(ctx.g, 'hand', p)
                ];
                const picked = [];
                while(picked.length < n && hand.length)picked.push(hand.splice(Math.floor(nextRandom(ctx.g) * hand.length), 1)[0]);
                for (const id of picked)discardRecorded(ctx, id);
                if (ctx.resolution) (ctx.resolution.discarded ??= {})[p] = (ctx.resolution.discarded[p] ?? 0) + picked.length;
            }
            return true;
        }
        if (node.filter) {__u[1213]=1;
            const { drawnThisWay, ...filter } = node.filter;
            const drawn = drawnThisWay ? ctx.resolution?.drawnIds ?? [] : null;
            const memo = ctx.memo;
            memo.i ??= 0;
            let picked = answerOf(ctx, 'choose_objects');
            for(; memo.i < players.length; memo.i++){__u[1214]=1;
                const p = players[memo.i];
                const fits = zoneList(ctx.g, 'hand', p).filter((id)=>(!drawn || drawn.includes(id)) && matchesFilter(ctx.g, ctx.g.objects[id], filter, {
                        controller: p,
                        source: ctx.source ?? null,
                        anyZone: true
                    }));
                const k = node.anyNumber ? fits.length : Math.min(n, fits.length);
                const min = node.anyNumber ? 0 : k;
                let chosen = fits;
                if (fits.length > k || node.anyNumber && fits.length) {__u[1215]=1;
                    if (!picked) return {
                        ask: {
                            kind: 'choose_objects',
                            player: p,
                            candidates: fits,
                            min,
                            max: k,
                            text: node.anyNumber ? 'Discard any number of these cards.' : `Discard ${k} of these cards.`
                        }
                    };
                    const m = picked.objects.length;
                    if (m < min || m > k || new Set(picked.objects).size !== m || !picked.objects.every((id)=>fits.includes(id))) throw new RulesError(`Choose ${node.anyNumber ? 'any number' : k} of those cards to discard.`);
                    chosen = picked.objects;
                    picked = null;
                }
                for (const id of [
                    ...chosen
                ])discardRecorded(ctx, id);
                if (ctx.resolution) (ctx.resolution.discarded ??= {})[p] = (ctx.resolution.discarded[p] ?? 0) + chosen.length;
            }
            return true;
        }
        const done = ctx.memo.done ?? [];
        const answer = answerOf(ctx, 'discard');
        if (answer) {__u[1216]=1;
            const p = ctx.memo.asking;
            const hand = zoneList(ctx.g, 'hand', p);
            if (answer.objects.length !== Math.min(n, hand.length) || new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id)=>hand.includes(id))) {__u[1217]=1;
                throw new RulesError(`Choose ${Math.min(n, hand.length)} card(s) from your hand to discard.`);
            }
            for (const id of answer.objects)discardRecorded(ctx, id);
            if (ctx.resolution) (ctx.resolution.discarded ??= {})[p] = (ctx.resolution.discarded[p] ?? 0) + answer.objects.length;
            done.push(p);
        }
        for (const p of players){__u[1218]=1;
            if (done.includes(p)) continue;
            const hand = zoneList(ctx.g, 'hand', p);
            if (hand.length <= n) {__u[1219]=1;
                if (ctx.resolution) (ctx.resolution.discarded ??= {})[p] = (ctx.resolution.discarded[p] ?? 0) + hand.length;
                for (const id of [
                    ...hand
                ])discardRecorded(ctx, id);
                done.push(p);
                continue;
            }
            ctx.memo.done = done;
            ctx.memo.asking = p;
            return {
                ask: {
                    kind: 'discard',
                    player: p,
                    count: n
                }
            };
        }
        return true;
    },
    regenerate (node, ctx) {__u[1220]=1;
        for (const o of refObjects(ctx, ref(node, 'what')))if (o.zone === 'battlefield') o.regenShields = (o.regenShields ?? 0) + 1;
        return true;
    },
    turn_trigger (node, ctx) {__u[1221]=1;
        let ability = node.ability;
        const src = ctx.source;
        if (!src) return true;
        let json = JSON.stringify(ability);
        if (json.includes('"those":true')) {__u[1222]=1;
            json = json.replaceAll('"those":true', `"among":${JSON.stringify((ctx.resolution?.movedOnto ?? []).map((r)=>r.id))}`);
            ability = JSON.parse(json);
        }
        if (json.includes('"chosenName":true') && src.chosen?.cardName) {__u[1223]=1;
            json = json.replaceAll('"chosenName":true', `"name":${JSON.stringify(src.chosen.cardName)}`);
            ability = JSON.parse(json);
        }
        const bind = (json.includes('"ref":"target"') || json.includes('"to":"target"')) && !ability.targets?.length;
        (ctx.g.turnTriggers ??= []).push({
            id: `tt${ctx.g.nextId++}`,
            controller: ctx.controller,
            source: {
                id: src.id,
                zcc: src.zcc
            },
            sourceName: sourceName(ctx),
            ability,
            turn: node.until === 'your_next_turn' ? Number.MAX_SAFE_INTEGER : lastTurnFor(node.until, ctx.g, ctx.controller),
            ...node.until === 'your_next_turn' ? {
                untilTurnOf: ctx.controller
            } : {},
            ...bind ? {
                targets: ctx.targets.map((list)=>[
                        ...list
                    ])
            } : {}
        });
        return true;
    },
    mana_trigger_this_turn (node, ctx) {__u[1224]=1;
        (ctx.g.manaTriggers ??= []).push({
            controller: ctx.controller,
            ability: node.ability,
            turn: ctx.g.turn
        });
        ctx.g.manaTriggers = ctx.g.manaTriggers.filter((f)=>f.turn === ctx.g.turn);
        return true;
    },
    attach (node, ctx) {__u[1225]=1;
        if (node.chooseWhat) {__u[1226]=1;
            const g = ctx.g;
            const to = refObjects(ctx, ref(node, 'to'))[0];
            if (!to || to.zone !== 'battlefield') return true;
            const filter = liveFilter(ctx, node.chooseWhat);
            const candidates = g.zones.battlefield.filter((id)=>id !== to.id && matchesFilter(g, g.objects[id], filter, {
                    controller: ctx.controller,
                    source: ctx.source ?? null
                }) && canAttach(g, g.objects[id], to));
            if (!candidates.length) return true;
            const answer = answerOf(ctx, 'choose_objects');
            if (!answer) return {
                ask: {
                    kind: 'choose_objects',
                    player: ctx.controller,
                    candidates,
                    min: 1,
                    max: 1,
                    text: `Choose an Equipment to attach to ${nameOf(g, to)}.`,
                    sourceName: sourceName(ctx)
                }
            };
            if (answer.objects.length !== 1 || !candidates.includes(answer.objects[0])) throw new RulesError('Choose one of those Equipment.');
            attach(g, g.objects[answer.objects[0]], to, ctx.events);
            return true;
        }
        const what = refObjects(ctx, ref(node, 'what'))[0];
        if (node.choose) {__u[1227]=1;
            const g = ctx.g;
            if (!what || what.zone !== 'battlefield') return true;
            const filter = liveFilter(ctx, node.choose);
            const candidates = g.zones.battlefield.filter((id)=>id !== what.id && matchesFilter(g, g.objects[id], filter, {
                    controller: ctx.controller,
                    source: ctx.source ?? null
                }) && canAttach(g, what, g.objects[id]));
            if (!candidates.length) return true;
            const answer = answerOf(ctx, 'choose_objects');
            const min = node.optional ? 0 : 1;
            if (!answer) return {
                ask: {
                    kind: 'choose_objects',
                    player: ctx.controller,
                    candidates,
                    min,
                    max: 1,
                    text: `Choose a creature to attach ${nameOf(g, what)} to.`,
                    sourceName: sourceName(ctx)
                }
            };
            if (answer.objects.length < min || answer.objects.length > 1 || !answer.objects.every((id)=>candidates.includes(id))) throw new RulesError('Choose one of those creatures.');
            if (answer.objects[0]) attach(g, what, g.objects[answer.objects[0]], ctx.events);
            return true;
        }
        const to = refObjects(ctx, ref(node, 'to'))[0];
        if (node.all) {__u[1228]=1;
            for (const o of refObjects(ctx, ref(node, 'what')))if (to && o.zone === 'battlefield' && to.zone === 'battlefield' && o.id !== to.id) attach(ctx.g, o, to, ctx.events);
            return true;
        }
        if (what && to) attach(ctx.g, what, to, ctx.events);
        return true;
    },
    remove_from_combat (node, ctx) {__u[1229]=1;
        for (const o of refObjects(ctx, ref(node, 'what')))if (o.zone === 'battlefield') removeFromCombat(ctx.g, o.id);
        return true;
    },
    unattach (node, ctx) {__u[1230]=1;
        for (const o of refObjects(ctx, ref(node, 'what'))){__u[1231]=1;
            if (o.zone !== 'battlefield' || !o.attachedTo) continue;
            ctx.events.push({
                type: 'unattached',
                object: o.id,
                from: o.attachedTo.id,
                fromZcc: o.attachedTo.zcc
            });
            delete o.attachedTo;
            o.timestamp = ++ctx.g.clock;
        }
        return true;
    },
    sacrifice (node, ctx) {__u[1232]=1;
        sacrificeTogether(ctx.g, refObjects(ctx, ref(node, 'what')).map((o)=>({
                object: o,
                player: node.byController ? o.controller : ctx.controller
            })), ctx.events);
        return true;
    },
    transform (node, ctx) {__u[1230]=1;
        for (const o of refObjects(ctx, ref(node, 'what'))){__u[1233]=1;
            const def = ctx.g.cards[o.card];
            if (o.zone !== 'battlefield' || !def || def.layout !== 'transform' && def.layout !== 'modal_dfc' || def.faces.length !== 2) continue;
            if (dayNightCard(ctx.g, o)) continue;
            if (hasRule(ctx.g, o, 'cant_transform')) continue;
            const next = o.face === 0 ? 1 : 0;
            if (def.faces[next].types.some((t)=>t === 'Instant' || t === 'Sorcery')) continue;
            o.face = next;
            ctx.events.push({
                type: 'transformed',
                object: o.id,
                face: next
            });
            for (const a of def.faces[next].abilities){__u[1234]=1;
                if (a.kind !== 'static' || a.effect.type !== 'as_transforms') continue;
                for (const effect of a.effect.effects)runEffect(effect, {
                    g: ctx.g,
                    controller: o.controller,
                    source: o,
                    events: ctx.events,
                    targets: [],
                    x: 0,
                    memo: {}
                });
            }
        }
        return true;
    },
    incubate (node, ctx) {__u[1235]=1;
        const g = ctx.g;
        const n = Math.max(0, amountOf(ctx, node.amount));
        const key = 'token:Incubator:incubate';
        if (!g.cards[key]) {__u[1236]=1;
            const front = {
                name: 'Incubator',
                manaCost: '',
                typeLine: 'Token Artifact — Incubator',
                supertypes: [],
                types: [
                    'Artifact'
                ],
                subtypes: [
                    'Incubator'
                ],
                oracle: '{2}: Transform this token.',
                colors: [],
                keywords: [],
                unparsed: [],
                abilities: [
                    {
                        kind: 'activated',
                        text: '{2}: Transform this token.',
                        cost: {
                            mana: '{2}'
                        },
                        effects: [
                            {
                                type: 'transform',
                                what: {
                                    ref: 'self'
                                }
                            }
                        ]
                    }
                ]
            };
            const back = {
                name: 'Phyrexian Token',
                manaCost: '',
                typeLine: 'Token Artifact Creature — Phyrexian',
                supertypes: [],
                types: [
                    'Artifact',
                    'Creature'
                ],
                subtypes: [
                    'Phyrexian'
                ],
                oracle: '',
                colors: [],
                keywords: [],
                abilities: [],
                unparsed: [],
                power: '0',
                toughness: '0'
            };
            addCard(g, key, {
                id: key,
                name: 'Incubator',
                layout: 'transform',
                cmc: 0,
                colorIdentity: [],
                faces: [
                    front,
                    back
                ],
                legal: {},
                set: '',
                rarity: 'token',
                automation: 'full'
            });
        }
        const who = node.who ? refPlayers(ctx, ref(node, 'who')) : [
            ctx.controller
        ];
        for (const p of who){__u[1237]=1;
            for (const o of createTokenCopies(g, p, {
                card: key,
                face: 0
            }, 1, ctx.events, {
                counters: {
                    '+1/+1': n
                },
                replace: true
            })){__u[1238]=1;
                if (ctx.resolution) (ctx.resolution.created ??= []).push({
                    id: o.id,
                    zcc: o.zcc
                });
            }
        }
        return true;
    },
    fight (node, ctx) {__u[1239]=1;
        const [a] = refObjects(ctx, ref(node, 'a'));
        const [d] = refObjects(ctx, ref(node, 'b'));
        fightPair(ctx, a, d);
        return true;
    },
    scroll_rack (_node, ctx) {__u[1240]=1;
        const g = ctx.g;
        const me = ctx.controller;
        const memo = ctx.memo;
        const answer = answerOf(ctx, 'choose_objects');
        if (!memo.exiled) {__u[1241]=1;
            const hand = [
                ...zoneList(g, 'hand', me)
            ];
            if (!answer) {__u[1242]=1;
                if (!hand.length) return true;
                return {
                    ask: {
                        kind: 'choose_objects',
                        player: me,
                        candidates: hand,
                        min: 0,
                        max: hand.length,
                        text: 'Exile any number of cards from your hand face down.'
                    }
                };
            }
            if (new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id)=>hand.includes(id))) throw new RulesError('Choose cards from your hand.');
            for (const id of answer.objects){__u[1243]=1;
                moveObject(g, id, 'exile', ctx.events);
                exiledFaceDown(g, id, me, ctx.events);
            }
            memo.exiled = answer.objects.filter((id)=>g.objects[id]?.zone === 'exile');
            for (const id of zoneList(g, 'library', me).slice(0, answer.objects.length))moveObject(g, id, 'hand', ctx.events);
            if (memo.exiled.length > 1) {__u[1244]=1;
                return {
                    ask: {
                        kind: 'choose_objects',
                        player: me,
                        candidates: [
                            ...memo.exiled
                        ],
                        min: memo.exiled.length,
                        max: memo.exiled.length,
                        ordered: true,
                        text: 'Put the exiled cards on top of your library in any order (the first one chosen on top).'
                    }
                };
            }
            for (const id of memo.exiled)moveObject(g, id, 'library', ctx.events, {
                position: 'top'
            });
            return true;
        }
        const left = memo.exiled.filter((id)=>g.objects[id]?.zone === 'exile');
        if (!answer || answer.objects.length !== left.length || !left.every((id)=>answer.objects.includes(id))) throw new RulesError('Put each of the exiled cards in order.');
        for (const id of [
            ...answer.objects
        ].reverse())moveObject(g, id, 'library', ctx.events, {
            position: 'top'
        });
        return true;
    },
    fight_distinct (node, ctx) {__u[1245]=1;
        const g = ctx.g;
        const ok = (o)=>o.zone === 'battlefield' && chars(g, o).types.includes('Creature');
        const mine = refObjects(ctx, ref(node, 'a')).filter(ok);
        const theirs = refObjects(ctx, ref(node, 'b')).filter(ok);
        for(let i = 0; i < Math.min(mine.length, theirs.length); i++)fightPair(ctx, mine[i], theirs[i]);
        return true;
    },
    choose_from_hand (node, ctx) {__u[1246]=1;
        const g = ctx.g;
        const n = amountOf(ctx, node.amount ?? 1);
        const [p] = refPlayers(ctx, ref(node, 'who'));
        if (!p) return true;
        const hand = zoneList(g, 'hand', p);
        const filter = liveFilter(ctx, {
            ...node.filter,
            zone: 'hand'
        });
        const each = node.each?.map((f)=>liveFilter(ctx, {
                ...f,
                zone: 'hand'
            }));
        const fctx = {
            controller: ctx.controller,
            source: ctx.source ?? null
        };
        const fits = (id, i)=>matchesFilter(g, g.objects[id], each[i], fctx);
        const candidates = hand.filter((id)=>each ? each.some((_, i)=>fits(id, i)) : matchesFilter(g, g.objects[id], filter, fctx));
        const answer = answerOf(ctx, 'choose_objects');
        let chosen;
        if (answer) {__u[1247]=1;
            const need = node.optional ? 0 : Math.min(n, candidates.length);
            if (answer.objects.length < need || answer.objects.length > n || new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id)=>candidates.includes(id))) {__u[1248]=1;
                throw new RulesError(`Choose ${need === n ? n : `up to ${n}`} card(s) from that hand.`);
            }
            if (each && !eachAssignable(fits, each.length, answer.objects)) throw new RulesError('Choose at most one card of each kind.');
            chosen = answer.objects;
        } else {__u[1249]=1;
            if (node.revealHand) ctx.events.push({
                type: 'revealed',
                player: p,
                objects: [
                    ...hand
                ]
            });
            if (!candidates.length) return node.lookHand && hand.length ? {
                ask: {
                    kind: 'choose_objects',
                    player: ctx.controller,
                    candidates: [],
                    min: 0,
                    max: 0,
                    text: `Looking at: ${p}'s hand.`,
                    seen: [
                        ...hand
                    ]
                }
            } : node.ifNone ? {
                expand: node.ifNone
            } : true;
            const ordering = node.then === 'library_top' && Math.min(n, candidates.length) > 1;
            if (candidates.length > n || node.optional || ordering) {__u[1250]=1;
                return {
                    ask: {
                        kind: 'choose_objects',
                        player: node.theirChoice ? p : ctx.controller,
                        candidates,
                        min: node.optional ? 0 : n,
                        max: Math.min(n, candidates.length),
                        text: node.then === 'reveal' ? 'Choose a card to reveal from your hand.' : node.then === 'library_top' && (p === ctx.controller || node.theirChoice) ? `Put ${n === 1 ? 'a card' : `${n} cards`} from your hand on top of your library (the first one on top).` : `Choose ${n === 1 ? 'a card' : n >= 99 ? 'any number of cards' : `${node.optional ? 'up to ' : ''}${n} cards`} from ${p === ctx.controller ? 'your' : `${p}'s`} hand.`,
                        ...node.then === 'library_top' ? {
                            ordered: true
                        } : {},
                        ...node.revealHand ? {
                            revealed: [
                                ...hand
                            ]
                        } : {},
                        ...node.lookHand ? {
                            seen: [
                                ...hand
                            ]
                        } : {},
                        ...each ? {
                            kinds: Object.fromEntries(candidates.map((id)=>[
                                    id,
                                    each.flatMap((_, i)=>fits(id, i) ? [
                                            i
                                        ] : [])
                                ]))
                        } : {}
                    }
                };
            }
            chosen = candidates;
        }
        if (!chosen.length && node.ifNone) return {
            expand: node.ifNone
        };
        if (node.then === 'reveal') {__u[1251]=1;
            if (chosen.length) ctx.events.push({
                type: 'revealed',
                player: p,
                objects: [
                    ...chosen
                ]
            });
            return true;
        }
        if (node.then === 'library_top') {__u[1252]=1;
            for (const id of [
                ...chosen
            ].reverse())moveObject(g, id, 'library', ctx.events, {
                position: 'top'
            });
            return true;
        }
        if (node.then === 'library_shuffle') {__u[1253]=1;
            const owners = new Set();
            for (const id of chosen){__u[1254]=1;
                moveObject(g, id, 'library', ctx.events);
                owners.add(g.objects[id].owner);
            }
            for (const p of owners){__u[1255]=1;
                shuffleInPlace(g, zoneList(g, 'library', p));
                ctx.events.push({
                    type: 'shuffled',
                    player: p
                });
            }
            return true;
        }
        if (node.then === 'library_bottom') {__u[1256]=1;
            for (const id of chosen)moveObject(g, id, 'library', ctx.events, {
                position: 'bottom'
            });
            return true;
        }
        const srcHere = ctx.source && ctx.source.zone === 'battlefield' && (ctx.sourceZcc === undefined || ctx.source.zcc === ctx.sourceZcc);
        if (node.then === 'exile' && node.until === 'source_leaves' && !srcHere) return true;
        for (const id of chosen){__u[1257]=1;
            if (node.then === 'exile' && node.until === 'source_leaves') {__u[1258]=1;
                moveObject(g, id, 'exile', ctx.events);
                const now = g.objects[id];
                if (now.zone === 'exile') (g.exiledUntil ??= []).push({
                    source: {
                        id: ctx.source.id,
                        zcc: ctx.source.zcc
                    },
                    object: {
                        id,
                        zcc: now.zcc
                    },
                    returnTo: 'hand'
                });
                continue;
            }
            if (node.then === 'exile') {__u[1259]=1;
                moveObject(g, id, 'exile', ctx.events);
                const src = ctx.source;
                if (src && src.id !== id && g.objects[id].zone === 'exile') g.objects[id].exiledBy = {
                    id: src.id,
                    zcc: battlefieldZcc(g, src)
                };
            } else if (node.then === 'battlefield') {__u[1260]=1;
                moveObject(g, id, 'battlefield', ctx.events, {
                    controller: ctx.controller,
                    ...node.tapped ? {
                        tapped: true
                    } : {}
                });
                const at = node.attacking === 'that_player' && ctx.trigger?.player ? {
                    kind: 'player',
                    player: ctx.trigger.player
                } : undefined;
                if (node.attacking && g.objects[id]?.zone === 'battlefield') enterAttacking(g, g.objects[id], ctx.source ?? undefined, at);
            } else discardCard(g, id, ctx.events);
        }
        if ((node.then === 'battlefield' || node.then === 'exile') && ctx.resolution) {__u[1261]=1;
            ctx.resolution.created = chosen.filter((id)=>g.objects[id]?.zone === node.then).map((id)=>({
                    id,
                    zcc: g.objects[id].zcc
                }));
        }
        return true;
    },
    dig (node, ctx) {__u[1262]=1;
        const g = ctx.g;
        const memo = ctx.memo;
        const done = ()=>node.ifNone && !memo.chosen?.length ? {
                expand: node.ifNone
            } : true;
        const who = node.who ? refPlayers(ctx, ref(node, 'who'))[0] : ctx.controller;
        if (!who) return true;
        const library = zoneList(g, 'library', who);
        const looked = (memo.looked ??= library.slice(0, amountOf(ctx, node.amount))).filter((id)=>g.objects[id]?.zone === 'library');
        if (!looked.length) return done();
        const take = amountOf(ctx, node.take ?? 1);
        if (node.take === 0) return digRest(ctx, node, looked, [], library, who, done);
        const chooser = node.chooser === 'you' ? ctx.controller : who;
        const answer = answerOf(ctx, 'choose_objects');
        if (!memo.chosen) {__u[1263]=1;
            const filter = node.filter ? liveFilter(ctx, {
                ...node.filter,
                zone: 'library'
            }) : null;
            const each = node.each?.map((f)=>liveFilter(ctx, {
                    ...f,
                    zone: 'library'
                }));
            const fctx = {
                controller: ctx.controller,
                source: ctx.source ?? null
            };
            const fits = (id, i)=>matchesFilter(g, g.objects[id], each[i], fctx);
            const candidates = each ? looked.filter((id)=>each.some((_, i)=>fits(id, i))) : filter ? looked.filter((id)=>matchesFilter(g, g.objects[id], filter, fctx)) : looked;
            const max = Math.min(take, candidates.length);
            const min = node.optional || node.upTo ? 0 : max;
            const total = node.totalMV !== undefined ? totalMVLimit(ctx, node.totalMV, candidates) : undefined;
            if (answer) {__u[1264]=1;
                if (answer.objects.length < min || answer.objects.length > max || new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id)=>candidates.includes(id))) {__u[1265]=1;
                    throw new RulesError(min === max ? `Choose ${max} of those cards.` : `Choose up to ${max} of those cards.`);
                }
                if (each && !eachAssignable(fits, each.length, answer.objects)) throw new RulesError('Choose at most one card of each kind.');
                if (total && answer.objects.reduce((n, id)=>n + total.of[id], 0) > total.max) throw new RulesError(`Their total mana value must be ${total.max} or less.`);
                memo.chosen = answer.objects;
            } else if (min === max && (max === 0 || candidates.length === max) && !total && !(max === 0 && unseenOtherwise(node, looked))) {__u[1266]=1;
                memo.chosen = candidates.slice(0, max);
            } else {__u[1267]=1;
                const kinds = each ? Object.fromEntries(candidates.map((id)=>[
                        id,
                        each.flatMap((_, i)=>fits(id, i) ? [
                                i
                            ] : [])
                    ])) : undefined;
                const keepTop = String(node.to) === 'top' && node.rest === 'bottom';
                const text = max === 0 ? `None of the top ${looked.length === 1 ? 'card' : `${looked.length} cards`} can be chosen.` : keepTop ? `Choose the cards to leave on top (the rest go on the bottom).` : `Choose ${min === max ? max : `up to ${max}`} of the top ${looked.length} cards${total ? ` with total mana value ${total.max} or less` : ''}.`;
                return {
                    ask: {
                        kind: 'choose_objects',
                        player: chooser,
                        candidates,
                        min,
                        max,
                        text,
                        seen: looked,
                        ...total ? {
                            totalMV: total
                        } : {},
                        ...kinds ? {
                            kinds
                        } : {}
                    }
                };
            }
            const chosen = memo.chosen;
            if (node.reveal && (chosen.length || node.who)) ctx.events.push({
                type: 'revealed',
                player: who,
                objects: [
                    ...node.who ? looked : chosen
                ]
            });
            const to = String(node.to);
            if (to === 'top') {__u[1268]=1;
                const others = library.filter((id)=>!chosen.includes(id));
                library.length = 0;
                library.push(...chosen, ...others);
            } else {__u[1269]=1;
                for (const id of chosen)moveObject(g, id, to, ctx.events, to === 'battlefield' ? {
                    controller: who,
                    ...node.tapped ? {
                        tapped: true
                    } : {}
                } : {});
                if (to === 'battlefield' && ctx.resolution) ctx.resolution.created = chosen.filter((id)=>g.objects[id]?.zone === 'battlefield').map((id)=>({
                        id,
                        zcc: g.objects[id].zcc
                    }));
            }
            const pool = looked.filter((id)=>g.objects[id].zone === 'library');
            if (node.orElse && !chosen.length && pool.length) {__u[1270]=1;
                if (pool.length > 1) {__u[1271]=1;
                    memo.orElse = true;
                    return {
                        ask: {
                            kind: 'choose_objects',
                            player: who,
                            candidates: pool,
                            min: 1,
                            max: 1,
                            text: 'Choose a card to put into your hand.',
                            seen: pool
                        }
                    };
                }
                moveObject(g, pool[0], 'hand', ctx.events);
            }
            return digRest(ctx, node, looked, chosen, library, who, done);
        }
        if (memo.orElse && !memo.orElseDone) {__u[1272]=1;
            const pool = looked.filter((id)=>g.objects[id].zone === 'library');
            if (!answer || answer.objects.length !== 1 || !pool.includes(answer.objects[0])) throw new RulesError('Choose one of those cards.');
            memo.orElseDone = true;
            moveObject(g, answer.objects[0], 'hand', ctx.events);
            return digRest(ctx, node, looked, memo.chosen, library, who, done);
        }
        const rest = looked.filter((id)=>!memo.chosen.includes(id) && g.objects[id].zone === 'library');
        const order = answer?.objects ?? rest;
        if (order.length !== rest.length || !order.every((id)=>rest.includes(id)) || new Set(order).size !== order.length) throw new RulesError('Put each of those cards in order.');
        for (const id of order)moveObject(g, id, 'library', ctx.events, {
            position: 'bottom'
        });
        return done();
    },
    bolster (node, ctx) {__u[1273]=1;
        const g = ctx.g;
        const mine = g.zones.battlefield.map((id)=>g.objects[id]).filter((o)=>o.controller === ctx.controller && chars(g, o).types.includes('Creature'));
        if (!mine.length) return true;
        const least = Math.min(...mine.map((o)=>toughness(g, o)));
        const tied = mine.filter((o)=>toughness(g, o) === least).map((o)=>o.id);
        const answer = answerOf(ctx, 'choose_objects');
        let pick = tied[0];
        if (answer) {__u[1274]=1;
            if (answer.objects.length !== 1 || !tied.includes(answer.objects[0])) throw new RulesError('Choose a creature you control with the least toughness.');
            pick = answer.objects[0];
        } else if (tied.length > 1) {__u[1275]=1;
            return {
                ask: {
                    kind: 'choose_objects',
                    player: ctx.controller,
                    candidates: tied,
                    min: 1,
                    max: 1,
                    text: 'Choose a creature with the least toughness to bolster.'
                }
            };
        }
        addCounters(ctx, g.objects[pick], '+1/+1', amountOf(ctx, node.amount));
        return true;
    },
    reflexive (node, ctx) {__u[1276]=1;
        const g = ctx.g;
        const ability = node.abilities[0];
        const source = ctx.source;
        g.triggers.push({
            id: `t${g.nextId++}`,
            controller: ctx.controller,
            source: source ? {
                id: source.id,
                zcc: source.zcc
            } : {
                id: '',
                zcc: 0
            },
            sourceName: sourceName(ctx),
            ability,
            info: {
                ...ctx.trigger ?? {},
                ...ctx.resolution?.dieResult !== undefined ? {
                    dieResult: ctx.resolution.dieResult
                } : {},
                ...ctx.resolution?.lkiThisWay ? {
                    lkiThisWay: ctx.resolution.lkiThisWay
                } : {},
                ...ctx.resolution?.created ? {
                    created: ctx.resolution.created
                } : {}
            }
        });
        return true;
    },
    sylvan_library (_node, ctx) {__u[1277]=1;
        const g = ctx.g;
        const p = ctx.controller;
        const memo = ctx.memo;
        if (!memo.stage) {__u[1278]=1;
            const answer = answerOf(ctx, 'may');
            if (!answer) return {
                ask: {
                    kind: 'may',
                    player: p,
                    text: 'Draw two additional cards?',
                    sourceName: sourceName(ctx)
                }
            };
            if (!answer.yes) return true;
            drawCard(g, p, ctx.events);
            drawCard(g, p, ctx.events);
            memo.stage = 'choose';
        }
        if (memo.stage === 'choose') {__u[1279]=1;
            const drawn = [
                ...new Set(g.turnLog.drawnIds?.[p] ?? [])
            ].filter((id)=>g.objects[id]?.zone === 'hand' && g.objects[id].owner === p);
            const n = Math.min(2, drawn.length);
            if (!n) return true;
            if (drawn.length > n) {__u[1280]=1;
                const answer = answerOf(ctx, 'choose_objects');
                if (!answer) return {
                    ask: {
                        kind: 'choose_objects',
                        player: p,
                        candidates: drawn,
                        min: n,
                        max: n,
                        text: 'Choose two cards in your hand drawn this turn.'
                    }
                };
                if (answer.objects.length !== n || new Set(answer.objects).size !== n || !answer.objects.every((id)=>drawn.includes(id))) throw new RulesError('Choose two cards you drew this turn.');
                memo.chosen = answer.objects;
            } else memo.chosen = drawn;
            memo.stage = 'pay';
            memo.i = 0;
        }
        const OPTIONS = [
            'Pay 4 life',
            'Put it on top of your library'
        ];
        while((memo.i ?? 0) < (memo.chosen?.length ?? 0)){__u[1281]=1;
            const id = memo.chosen[memo.i];
            const ps = g.players[p];
            const canPay = ps.life >= 4 && !playerRule(g, p, 'life_cant_change');
            let pay = false;
            if (canPay) {__u[1282]=1;
                const answer = memo.asked === memo.i ? answerOf(ctx, 'choose_option') : null;
                if (!answer) {__u[1283]=1;
                    memo.asked = memo.i;
                    return {
                        ask: {
                            kind: 'choose_option',
                            player: p,
                            options: OPTIONS,
                            text: `${nameOf(g, g.objects[id])}: pay 4 life, or put it on top of your library?`,
                            sourceName: sourceName(ctx)
                        }
                    };
                }
                if (!OPTIONS.includes(answer.choice)) throw new RulesError('Choose one of the options.');
                pay = answer.choice === OPTIONS[0];
            }
            if (pay) {__u[1284]=1;
                const lost = lifeLoss(g, p, 4);
                ps.life -= lost;
                ctx.events.push({
                    type: 'life',
                    player: p,
                    delta: -lost,
                    life: ps.life
                });
            } else if (g.objects[id]?.zone === 'hand') moveObject(g, id, 'library', ctx.events, {
                position: 'top'
            });
            memo.i = (memo.i ?? 0) + 1;
        }
        return true;
    },
    swap_graveyard (node, ctx) {__u[1285]=1;
        const g = ctx.g;
        const type = String(node.cardType);
        const exiled = livePlayers(g).flatMap((p)=>zoneList(g, 'graveyard', p).filter((id)=>faceOf(g, g.objects[id]).types.includes(type)));
        moveTogether(g, exiled.map((id)=>({
                id,
                to: 'exile'
            })), ctx.events);
        sacrificeTogether(g, g.zones.battlefield.map((id)=>g.objects[id]).filter((o)=>hasType(g, o, type)).map((o)=>({
                object: o,
                player: o.controller
            })), ctx.events);
        moveTogether(g, exiled.filter((id)=>g.objects[id].zone === 'exile').map((id)=>({
                id,
                to: 'battlefield',
                opts: {
                    controller: g.objects[id].owner
                }
            })), ctx.events);
        return true;
    },
    double_counters (node, ctx) {__u[1286]=1;
        if (node.who) {__u[1287]=1;
            for (const p of refPlayers(ctx, ref(node, 'who'))){__u[1288]=1;
                const ps = ctx.g.players[p];
                const kinds = [
                    ...Object.entries(ps.counters ?? {}),
                    ...ps.poison ? [
                        [
                            'poison',
                            ps.poison
                        ]
                    ] : []
                ];
                for (const [k, n] of kinds)if (n > 0) putPlayerCounters(ctx.g, ctx.controller, p, k, n, ctx.events);
            }
            return true;
        }
        for (const o of refObjects(ctx, ref(node, 'what'))){__u[1289]=1;
            if (o.zone !== 'battlefield') continue;
            const kinds = node.counter === 'each' ? Object.keys(o.counters) : [
                String(node.counter)
            ];
            for (const k of kinds){__u[1290]=1;
                const n = o.counters[k] ?? 0;
                if (n > 0) addCounters(ctx, o, k, n);
            }
        }
        return true;
    },
    next_spell (node, ctx) {__u[1291]=1;
        const g = ctx.g;
        const reduce = node.reduce !== undefined ? Math.max(0, amountOf(ctx, node.reduce)) : undefined;
        const source = ctx.source ? {
            id: ctx.source.id,
            zcc: ctx.source.zcc
        } : {
            id: '',
            zcc: 0
        };
        (g.nextSpell ??= []).push({
            id: `n${g.nextId++}`,
            player: ctx.controller,
            turn: g.turn,
            filter: node.filter ?? {},
            source,
            ...node.uncounterable ? {
                uncounterable: true
            } : {},
            ...reduce !== undefined ? {
                reduce
            } : {},
            ...node.keyword ? {
                keyword: String(node.keyword)
            } : {},
            ...node.flash ? {
                flash: true
            } : {}
        });
        return true;
    },
    blight (node, ctx) {__u[1292]=1;
        const g = ctx.g;
        const n = amountOf(ctx, node.amount);
        const done = ctx.memo.done ?? [];
        const answer = answerOf(ctx, 'choose_objects');
        if (answer && ctx.memo.asking) {__u[1293]=1;
            const p = ctx.memo.asking;
            const pick = answer.objects[0];
            if (answer.objects.length !== 1 || !blightCandidates(g, p).includes(pick)) throw new RulesError('Choose a creature you control.');
            blight(g, p, g.objects[pick], n, ctx.events);
            done.push(p);
            delete ctx.memo.asking;
        }
        for (const p of refPlayers(ctx, ref(node, 'who'))){__u[1294]=1;
            if (done.includes(p)) continue;
            const mine = blightCandidates(g, p);
            if (mine.length <= 1) {__u[1295]=1;
                if (mine[0]) blight(g, p, g.objects[mine[0]], n, ctx.events);
                done.push(p);
                continue;
            }
            ctx.memo.done = done;
            ctx.memo.asking = p;
            return {
                ask: {
                    kind: 'choose_objects',
                    player: p,
                    candidates: mine,
                    min: 1,
                    max: 1,
                    text: `Choose a creature you control to put ${n} -1/-1 counter${n === 1 ? '' : 's'} on.`
                }
            };
        }
        return true;
    },
    forage (_node, ctx) {__u[1296]=1;
        const g = ctx.g;
        const p = ctx.controller;
        const foods = foodCandidates(g, p);
        const yard = zoneList(g, 'graveyard', p);
        if (!foods.length && yard.length < 3) return true;
        const WAYS = [
            'Sacrifice a Food',
            'Exile three cards from your graveyard'
        ];
        let way = ctx.memo.way;
        if (!way) {__u[1297]=1;
            const answer = answerOf(ctx, 'choose_option');
            if (foods.length && yard.length >= 3 && !answer) return {
                ask: {
                    kind: 'choose_option',
                    player: p,
                    options: WAYS,
                    text: 'Forage how?',
                    sourceName: sourceName(ctx)
                }
            };
            way = answer ? answer.choice : foods.length ? WAYS[0] : WAYS[1];
            if (!WAYS.includes(way)) throw new RulesError('Choose one of the options.');
            ctx.memo.way = way;
        }
        const answer = answerOf(ctx, 'choose_objects');
        if (way === WAYS[0]) {__u[1298]=1;
            let food = foods.length === 1 ? foods[0] : undefined;
            if (answer) {__u[1299]=1;
                if (answer.objects.length !== 1 || !foods.includes(answer.objects[0])) throw new RulesError('Choose a Food you control.');
                food = answer.objects[0];
            }
            if (!food) return {
                ask: {
                    kind: 'choose_objects',
                    player: p,
                    candidates: foods,
                    min: 1,
                    max: 1,
                    text: 'Choose a Food to sacrifice.'
                }
            };
            sacrifice(g, g.objects[food], p, ctx.events);
        } else {__u[1300]=1;
            let cards = yard.length === 3 ? yard : undefined;
            if (answer) {__u[1301]=1;
                if (answer.objects.length !== 3 || new Set(answer.objects).size !== 3 || !answer.objects.every((id)=>yard.includes(id))) throw new RulesError('Choose three cards in your graveyard.');
                cards = answer.objects;
            }
            if (!cards) return {
                ask: {
                    kind: 'choose_objects',
                    player: p,
                    candidates: yard,
                    min: 3,
                    max: 3,
                    text: 'Choose three cards in your graveyard to exile.'
                }
            };
            for (const id of cards)moveObject(g, id, 'exile', ctx.events);
        }
        ctx.events.push({
            type: 'foraged',
            player: p
        });
        return true;
    },
    reorder_top (node, ctx) {__u[1302]=1;
        const owner = node.library ? refPlayers(ctx, ref(node, 'library'))[0] : undefined;
        return lookAtTop(ctx, amountOf(ctx, node.amount), 'scry', true, owner);
    },
    move_chosen (node, ctx) {__u[1303]=1;
        const g = ctx.g;
        const n = amountOf(ctx, node.amount ?? 1);
        const candidates = ()=>g.zones.battlefield.filter((id)=>matchesFilter(g, g.objects[id], node.filter, {
                    controller: ctx.controller,
                    source: ctx.source ?? null
                }));
        const answer = answerOf(ctx, 'choose_objects');
        let chosen;
        if (answer) {__u[1304]=1;
            const list = candidates();
            if (answer.objects.length !== Math.min(n, list.length) || new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id)=>list.includes(id))) {__u[1305]=1;
                throw new RulesError(`Choose ${Math.min(n, list.length)} permanent(s).`);
            }
            chosen = answer.objects;
        } else {__u[1306]=1;
            const list = candidates();
            if (list.length > n) return {
                ask: {
                    kind: 'choose_objects',
                    player: ctx.controller,
                    candidates: list,
                    min: n,
                    max: n,
                    text: `Choose ${n === 1 ? 'a permanent' : `${n} permanents`} to return to ${n === 1 ? 'its' : 'their'} owner's hand.`
                }
            };
            chosen = list;
        }
        if (chosen.length === 1 && ctx.resolution) ctx.resolution.chosenObject = {
            id: chosen[0],
            zcc: g.objects[chosen[0]].zcc
        };
        for (const id of chosen)moveObject(g, id, 'hand', ctx.events);
        return true;
    },
    goad (node, ctx) {__u[1230]=1;
        for (const o of refObjects(ctx, ref(node, 'what'))){__u[1307]=1;
            if (o.zone !== 'battlefield' || !chars(ctx.g, o).types.includes('Creature')) continue;
            if (!(o.goadedBy ??= []).includes(ctx.controller)) o.goadedBy.push(ctx.controller);
            if (node.until === 'game' && !(o.goadedForGood ??= []).includes(ctx.controller)) o.goadedForGood.push(ctx.controller);
            if (!node.quiet) ctx.events.push({
                type: 'goaded',
                object: o.id,
                by: ctx.controller
            });
        }
        return true;
    },
    soulbond_pair (node, ctx) {__u[1308]=1;
        const g = ctx.g;
        const self = ctx.source;
        const ok = (o)=>Boolean(o && o.zone === 'battlefield' && o.controller === ctx.controller && chars(g, o).types.includes('Creature') && !pairedPartner(g, o));
        if (!self || !ok(self) || !ctx.resolution) return true;
        const pool = node.with ? refObjects(ctx, ref(node, 'with')) : g.zones.battlefield.map((id)=>g.objects[id]);
        const candidates = pool.filter((o)=>o.id !== self.id && ok(o)).map((o)=>o.id);
        if (!candidates.length) return true;
        const answer = answerOf(ctx, 'choose_objects');
        if (!answer) return {
            ask: {
                kind: 'choose_objects',
                player: ctx.controller,
                candidates,
                min: 0,
                max: 1,
                text: 'You may pair it with another unpaired creature you control (soulbond).',
                sourceName: sourceName(ctx)
            }
        };
        if (answer.objects.length > 1 || answer.objects.some((id)=>!candidates.includes(id))) throw new RulesError('Choose one of them, or none.');
        const other = answer.objects[0] ? g.objects[answer.objects[0]] : undefined;
        if (!other) return true;
        self.pairedWith = {
            id: other.id,
            zcc: other.zcc
        };
        other.pairedWith = {
            id: self.id,
            zcc: self.zcc
        };
        return true;
    },
    solve (_node, ctx) {__u[1309]=1;
        if (ctx.source?.zone === 'battlefield') ctx.source.solved = true;
        return true;
    },
    suspect (node, ctx) {__u[1230]=1;
        for (const o of refObjects(ctx, ref(node, 'what'))){__u[1310]=1;
            if (o.zone !== 'battlefield') continue;
            if (node.off) delete o.suspected;
            else if (o.suspected === undefined && !hasRule(ctx.g, o, 'cant_be_suspected')) o.suspected = ++ctx.g.clock;
        }
        return true;
    },
    reveal_random (node, ctx) {__u[1311]=1;
        const g = ctx.g;
        const p = refPlayers(ctx, ref(node, 'who'))[0];
        if (!p || !ctx.resolution) return true;
        const hand = zoneList(g, 'hand', p);
        if (!hand.length) return true;
        const id = hand[Math.floor(nextRandom(g) * hand.length)];
        ctx.resolution.chosenObject = {
            id,
            zcc: g.objects[id].zcc
        };
        ctx.events.push({
            type: 'revealed',
            player: p,
            objects: [
                id
            ]
        });
        return true;
    },
    end_turn (_node, ctx) {__u[1312]=1;
        ctx.g.endTurn = true;
        return true;
    },
    end_combat (_node, ctx) {__u[1313]=1;
        if ([
            'beginning_of_combat',
            'declare_attackers',
            'declare_blockers',
            'combat_damage',
            'end_of_combat'
        ].includes(ctx.g.step)) ctx.g.endTurn = 'combat';
        return true;
    },
    adapt (node, ctx) {__u[1314]=1;
        const [o] = refObjects(ctx, {
            ref: 'self'
        });
        if (!o || o.zone !== 'battlefield') return true;
        const freely = o.adaptsFreely === ctx.g.turn;
        delete o.adaptsFreely;
        return freely || !(o.counters['+1/+1'] ?? 0) ? {
            expand: [
                {
                    type: 'add_counters',
                    what: {
                        ref: 'self'
                    },
                    counter: '+1/+1',
                    amount: node.amount
                }
            ]
        } : true;
    },
    adapt_freely (node, ctx) {__u[1315]=1;
        for (const o of refObjects(ctx, ref(node, 'what')))if (o.zone === 'battlefield') o.adaptsFreely = ctx.g.turn;
        return true;
    },
    exile_chosen (node, ctx) {__u[1316]=1;
        const g = ctx.g;
        const candidates = g.zones.battlefield.filter((id)=>matchesFilter(g, g.objects[id], node.filter ?? {}, {
                controller: ctx.controller,
                source: ctx.source ?? null
            }));
        const answer = answerOf(ctx, 'choose_objects');
        if (!answer) {__u[1317]=1;
            if (!candidates.length) return true;
            return {
                ask: {
                    kind: 'choose_objects',
                    player: ctx.controller,
                    candidates,
                    min: 0,
                    max: candidates.length,
                    text: 'Choose any number of permanents to exile.',
                    sourceName: sourceName(ctx)
                }
            };
        }
        if (new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id)=>candidates.includes(id))) throw new RulesError('Choose among those permanents.');
        if (ctx.resolution) ctx.resolution.created = answer.objects.map((id)=>({
                id,
                zcc: g.objects[id].zcc
            }));
        return {
            expand: [
                {
                    type: 'move',
                    what: {
                        ref: 'created'
                    },
                    to: 'exile',
                    until: node.until
                }
            ]
        };
    },
    exchange_with_card (node, ctx) {__u[1318]=1;
        const [o] = refObjects(ctx, ref(node, 'what'));
        const [card] = refObjects(ctx, ref(node, 'of'));
        if (!o || o.zone !== 'battlefield' || !card || card.zone !== 'graveyard' || card.owner !== o.controller) return true;
        const player = o.controller;
        moveTogether(ctx.g, [
            {
                id: o.id,
                to: 'graveyard',
                before: ()=>void ctx.events.push({
                        type: 'sacrificed',
                        object: o.id,
                        player
                    })
            },
            {
                id: card.id,
                to: 'battlefield',
                opts: {
                    controller: player
                }
            }
        ], ctx.events);
        return true;
    },
    secret_numbers (_node, ctx) {__u[1319]=1;
        const g = ctx.g;
        const memo = ctx.memo;
        memo.chose ??= {};
        const players = apnap(g);
        const next = ()=>players.find((p)=>memo.chose[p] === undefined);
        const most = Math.max(20, ...players.map((p)=>g.players[p].life)) + 1;
        const answer = answerOf(ctx, 'choose_option');
        if (answer) {__u[1320]=1;
            const n = Number(answer.choice);
            if (!/^\d+$/.test(answer.choice) || n > most) throw new RulesError(`Choose a number from 0 to ${most}.`);
            memo.chose[next()] = n;
        }
        const p = next();
        if (p) return {
            ask: {
                kind: 'choose_option',
                player: p,
                options: Array.from({
                    length: most + 1
                }, (_, i)=>String(i)),
                text: 'Choose a number in secret. The highest deals that much damage to whoever chose it; everyone but the lowest gets a new hand of seven.',
                sourceName: sourceName(ctx)
            }
        };
        if (ctx.resolution) ctx.resolution.numbers = memo.chose;
        for (const [player, n] of Object.entries(memo.chose))ctx.events.push({
            type: 'chosen',
            object: ctx.source?.id ?? '',
            choice: `${g.players[player].name}: ${n}`
        });
        return true;
    },
    game_result (node, ctx) {__u[1321]=1;
        for (const p of refPlayers(ctx, ref(node, 'who'))){__u[1322]=1;
            if (node.result === 'lose') {__u[1323]=1;
                if (!cantLose(ctx.g, p)) playerLoses(ctx.g, p, 'an effect says so', ctx.events);
            } else if (!cantWin(ctx.g, p)) {__u[1324]=1;
                for (const q of livePlayers(ctx.g))if (q !== p && !cantLose(ctx.g, q)) playerLoses(ctx.g, q, `${p} won the game`, ctx.events);
            }
        }
        return true;
    },
    extra_turn (node, ctx) {__u[1325]=1;
        const n = typeof node.count === 'object' ? amountOf(ctx, node.count) : Number(node.count ?? 1);
        for (const p of refPlayers(ctx, ref(node, 'who')))for(let i = 0; i < n; i++){__u[1326]=1;
            const id = giveExtraTurn(ctx.g, p);
            if (ctx.resolution) ctx.resolution.extraTurn = id;
        }
        return true;
    },
    name_sticker (node, ctx) {__u[1327]=1;
        const g = ctx.g;
        const o = refObjects(ctx, ref(node, 'what')).find((x)=>x.owner === ctx.controller && x.zone !== 'hand' && x.zone !== 'library');
        const options = o ? freeStickers(g, ctx.controller) : [];
        if (!o || !options.length) return true;
        const answer = answerOf(ctx, 'choose_option');
        if (!answer) return {
            ask: {
                kind: 'choose_option',
                player: ctx.controller,
                options,
                text: `Choose a name sticker to put on ${nameOf(g, o)}.`,
                sourceName: sourceName(ctx)
            }
        };
        if (!options.includes(answer.choice)) throw new RulesError('Choose one of your stickers.');
        (o.stickers ??= []).push(answer.choice);
        g.clock++;
        if (ctx.resolution) ctx.resolution.sticker = answer.choice;
        ctx.events.push({
            type: 'stickered',
            object: o.id,
            player: ctx.controller,
            sticker: answer.choice
        });
        return true;
    },
    encode (_node, ctx) {__u[1328]=1;
        const g = ctx.g;
        const card = ctx.source;
        if (!card || card.zone !== 'stack' || card.spellCopy) return true;
        const candidates = g.zones.battlefield.filter((id)=>g.objects[id].controller === ctx.controller && hasType(g, g.objects[id], 'Creature'));
        if (!candidates.length) return true;
        const answer = answerOf(ctx, 'choose_objects');
        if (!answer) return {
            ask: {
                kind: 'choose_objects',
                player: ctx.controller,
                candidates,
                min: 0,
                max: 1,
                text: `Exile ${nameOf(g, card)} encoded on a creature you control? (Cipher)`,
                sourceName: sourceName(ctx)
            }
        };
        const [id, ...more] = answer.objects;
        if (more.length || id && !candidates.includes(id)) throw new RulesError('Choose one of your creatures, or none.');
        if (!id) return true;
        const given = printedStatics(faceOf(g, card), 'encoded').flatMap((a)=>a.effect.keywords);
        moveObject(g, card.id, 'exile', ctx.events);
        if (g.objects[card.id]?.zone !== 'exile') return true;
        const named = JSON.parse(JSON.stringify(given).split('{"ref":"encoded"}').join(JSON.stringify({
            ref: 'all',
            filter: {
                zone: 'exile',
                among: [
                    card.id
                ]
            }
        })));
        const on = g.objects[id];
        g.effects.push({
            id: `e${g.nextId++}`,
            timestamp: ++g.clock,
            source: {
                id: card.id,
                zcc: card.zcc
            },
            controller: ctx.controller,
            objects: [
                {
                    id: on.id,
                    zcc: on.zcc
                }
            ],
            keywords: named,
            until: 'game',
            whileExiled: {
                id: card.id,
                zcc: card.zcc
            }
        });
        return true;
    },
    note_mana (_node, ctx) {__u[1329]=1;
        const type = ctx.resolution?.entry.costLKI?.manaTypes?.[0];
        const o = ctx.source;
        if (type && o && ctx.g.objects[o.id]?.zcc === o.zcc) o.chosen = {
            ...o.chosen,
            noted: type
        };
        return true;
    },
    control_player (node, ctx) {__u[1330]=1;
        for (const p of refPlayers(ctx, ref(node, 'who')))(ctx.g.controlNext ??= []).push({
            player: p,
            by: ctx.controller,
            ...node.then?.some((e)=>e.type === 'extra_turn') ? {
                extraTurn: true
            } : {}
        });
        return true;
    },
    choose_value (node, ctx) {__u[1331]=1;
        if (node.each) {__u[1332]=1;
            const { each: _e, ...one } = node;
            return {
                expand: apnap(ctx.g).map((p)=>({
                        ...one,
                        scope: 'resolution_list',
                        asPlayer: p
                    }))
            };
        }
        const answer = answerOf(ctx, 'choose_option');
        if (node.choice === 'colors') {__u[1333]=1;
            const sets = Array.from({
                length: 31
            }, (_, i)=>[
                    'W',
                    'U',
                    'B',
                    'R',
                    'G'
                ].filter((_, j)=>i + 1 & 1 << j).join(''));
            if (!answer) return {
                ask: {
                    kind: 'choose_option',
                    player: ctx.controller,
                    options: sets,
                    text: 'Choose one or more colors.',
                    sourceName: sourceName(ctx)
                }
            };
            if (!sets.includes(answer.choice)) throw new RulesError('Choose one of the options.');
            if (ctx.resolution) ctx.resolution.chosen = {
                ...ctx.resolution.chosen,
                colors: [
                    ...answer.choice
                ]
            };
            return true;
        }
        const except = node.except ?? [];
        const options = node.choice === 'card_name' ? cardNames(ctx.g, node.filter) : node.choice === 'color' ? [
            'W',
            'U',
            'B',
            'R',
            'G'
        ] : node.choice === 'land_type' ? [
            'Plains',
            'Island',
            'Swamp',
            'Mountain',
            'Forest'
        ] : CREATURE_TYPES.filter((t)=>!except.includes(t));
        const text = node.choice === 'card_name' ? 'Choose a card name.' : node.choice === 'color' ? 'Choose a color.' : node.choice === 'land_type' ? 'Choose a basic land type.' : 'Choose a creature type.';
        if (!answer) return {
            ask: {
                kind: 'choose_option',
                player: ctx.controller,
                options,
                text,
                sourceName: sourceName(ctx)
            }
        };
        if (!options.includes(answer.choice)) throw new RulesError('Choose one of the options.');
        if (node.scope === 'resolution_list') {__u[1334]=1;
            if (ctx.resolution) (ctx.resolution.chosenTypes ??= []).push(answer.choice);
            return true;
        }
        if (node.scope === 'resolution') {__u[1335]=1;
            if (ctx.resolution) {__u[1336]=1;
                const key = node.choice === 'color' ? 'color' : node.choice === 'land_type' ? 'landType' : 'creatureType';
                ctx.resolution.chosen = {
                    ...ctx.resolution.chosen,
                    [key]: answer.choice
                };
            }
            return true;
        }
        const s = ctx.source;
        if (s) s.chosen = {
            ...s.chosen,
            ...node.choice === 'color' ? {
                color: answer.choice
            } : node.choice === 'card_name' ? {
                cardName: answer.choice
            } : {
                creatureType: answer.choice
            }
        };
        ctx.events.push({
            type: 'chosen',
            object: s?.id ?? '',
            choice: answer.choice
        });
        return true;
    },
    shuffle (node, ctx) {__u[1337]=1;
        for (const p of node.who ? refPlayers(ctx, ref(node, 'who')) : [
            ctx.controller
        ]){__u[1338]=1;
            shuffleInPlace(ctx.g, zoneList(ctx.g, 'library', p));
            ctx.events.push({
                type: 'shuffled',
                player: p
            });
        }
        return true;
    },
    become_prepared (node, ctx) {__u[1339]=1;
        for (const o of refObjects(ctx, ref(node, 'what')))becomePrepared(ctx.g, o, ctx.events);
        return true;
    },
    become_unprepared (node, ctx) {__u[1340]=1;
        for (const o of refObjects(ctx, ref(node, 'what')))unprepare(ctx.g, o, ctx.events);
        return true;
    },
    shuffle_zones (node, ctx) {__u[1341]=1;
        const zones = node.zones ?? [
            'graveyard'
        ];
        for (const p of node.who ? refPlayers(ctx, ref(node, 'who')) : [
            ctx.controller
        ]){__u[1342]=1;
            for (const z of zones)for (const id of [
                ...zoneList(ctx.g, z, p)
            ])moveObject(ctx.g, id, 'library', ctx.events);
            shuffleInPlace(ctx.g, zoneList(ctx.g, 'library', p));
            ctx.events.push({
                type: 'shuffled',
                player: p
            });
        }
        return true;
    },
    put_counters (node, ctx) {__u[1343]=1;
        const counters = ctx.trigger?.lki?.counters ?? {};
        for (const o of refObjects(ctx, ref(node, 'what'))){__u[1344]=1;
            if (o.zone !== 'battlefield') continue;
            for (const [k, n] of Object.entries(counters))if (n > 0) addCounters(ctx, o, k, n);
        }
        return true;
    },
    ninjutsu (_node, ctx) {__u[1345]=1;
        const g = ctx.g;
        const o = ctx.source;
        if (!o || o.zone !== 'hand' && o.zone !== 'command' || ctx.sourceZcc !== undefined && o.zcc !== ctx.sourceZcc) return true;
        moveObject(g, o.id, 'battlefield', ctx.events, {
            controller: ctx.controller,
            tapped: true
        });
        const target = ctx.resolution?.entry.costLKI?.attackTarget;
        if (g.combat && target && chars(g, o).types.includes('Creature')) g.combat.attackers[o.id] = {
            zcc: o.zcc,
            target: {
                ...target
            },
            blocked: false,
            blockers: []
        };
        return true;
    },
    put_lki_counters (node, ctx) {__u[1346]=1;
        const [to] = refObjects(ctx, ref(node, 'to')).filter((o)=>o.zone === 'battlefield');
        if (!to) return true;
        for (const [counter, n] of Object.entries(ctx.trigger?.lki?.counters ?? {}))if (n > 0) addCounters(ctx, to, counter, n);
        return true;
    },
    move_counters (node, ctx) {__u[1347]=1;
        const [from] = refObjects(ctx, ref(node, 'from'));
        if (node.counter === 'all') {__u[1348]=1;
            if (!from || from.zone !== 'battlefield') return true;
            const [to] = refObjects(ctx, ref(node, 'to')).filter((o)=>o.zone === 'battlefield' && o.id !== from.id);
            if (!to) return true;
            for (const [counter, n] of Object.entries({
                ...from.counters
            })){__u[1349]=1;
                if (!(n > 0)) continue;
                delete from.counters[counter];
                ctx.events.push({
                    type: 'counters',
                    object: from.id,
                    counter,
                    delta: -n
                });
                addCounters(ctx, to, counter, n);
            }
            return true;
        }
        let counter = String(node.counter);
        if (counter === 'any') {__u[1350]=1;
            if (!from || from.zone !== 'battlefield') return true;
            const kinds = Object.keys(from.counters).filter((k)=>(from.counters[k] ?? 0) > 0);
            if (!kinds.length) return true;
            if (kinds.length === 1) counter = kinds[0];
            else {__u[1351]=1;
                const answer = answerOf(ctx, 'choose_option');
                if (!answer) return {
                    ask: {
                        kind: 'choose_option',
                        player: ctx.controller,
                        options: kinds,
                        text: 'Choose a kind of counter to move.',
                        sourceName: sourceName(ctx)
                    }
                };
                if (!kinds.includes(answer.choice)) throw new RulesError('Choose a kind of counter it has.');
                counter = answer.choice;
            }
        }
        if (!from || from.zone !== 'battlefield' || !(from.counters[counter] ?? 0)) return true;
        const to = refObjects(ctx, ref(node, 'to')).filter((o)=>o.zone === 'battlefield' && o.id !== from.id);
        if (!to.length) return true;
        if (node.distribute) {__u[1352]=1;
            for(let answer = answerOf(ctx, 'choose_objects');; answer = null){__u[1353]=1;
                if (!(from.counters[counter] ?? 0)) return true;
                if (!answer) {__u[1354]=1;
                    return {
                        ask: {
                            kind: 'choose_objects',
                            player: ctx.controller,
                            candidates: to.map((o)=>o.id),
                            min: 0,
                            max: 1,
                            text: `Move a ${counter} counter from ${nameOf(ctx.g, from)} onto which creature? (Choose none to stop.)`,
                            sourceName: sourceName(ctx)
                        }
                    };
                }
                if (!answer.objects.length) return true;
                const onto = to.find((o)=>o.id === answer.objects[0]);
                if (answer.objects.length !== 1 || !onto) throw new RulesError('Choose one of those creatures, or none.');
                from.counters[counter] = from.counters[counter] - 1;
                if (!from.counters[counter]) delete from.counters[counter];
                ctx.events.push({
                    type: 'counters',
                    object: from.id,
                    counter,
                    delta: -1
                });
                addCounters(ctx, onto, counter, 1);
            }
        }
        const n = Math.min(from.counters[counter], amountOf(ctx, node.amount ?? 1));
        from.counters[counter] = from.counters[counter] - n;
        if (!from.counters[counter]) delete from.counters[counter];
        ctx.events.push({
            type: 'counters',
            object: from.id,
            counter,
            delta: -n
        });
        addCounters(ctx, to[0], counter, n);
        return true;
    },
    myriad (_node, ctx) {__u[1355]=1;
        const g = ctx.g;
        const src = refCopiables(ctx, {
            ref: 'self'
        })[0];
        const defending = ctx.trigger?.player;
        if (!src || !g.combat) return true;
        const made = [];
        const adds = [];
        const combat = g.combat;
        for (const p of livePlayers(g)){__u[1356]=1;
            if (p === ctx.controller || p === defending) continue;
            createTokenCopies(g, ctx.controller, src.copy, 1, ctx.events, {
                tapped: true,
                event: adds,
                each: (t)=>{__u[1357]=1;
                    combat.attackers[t.id] = {
                        zcc: t.zcc,
                        target: {
                            kind: 'player',
                            player: p
                        },
                        blocked: false,
                        blockers: []
                    };
                    made.push({
                        id: t.id,
                        zcc: t.zcc
                    });
                }
            });
        }
        if (!made.length || !ctx.resolution) return true;
        ctx.resolution.created = made;
        return {
            expand: [
                {
                    type: 'delayed',
                    step: 'end_of_combat',
                    effects: [
                        {
                            type: 'move',
                            what: {
                                ref: 'created'
                            },
                            to: 'exile'
                        }
                    ]
                }
            ]
        };
    },
    encore (_node, ctx) {__u[1358]=1;
        const g = ctx.g;
        const src = ctx.source;
        if (!src) return true;
        const made = [];
        const adds = [];
        for (const p of livePlayers(g)){__u[1359]=1;
            if (p === ctx.controller) continue;
            createTokenCopies(g, ctx.controller, copiable(src), 1, ctx.events, {
                event: adds,
                each: (t)=>{__u[1360]=1;
                    t.attacksPlayer = {
                        player: p,
                        turn: g.turn
                    };
                    g.effects.push({
                        id: `e${g.nextId++}`,
                        timestamp: ++g.clock,
                        source: {
                            id: t.id,
                            zcc: t.zcc
                        },
                        controller: ctx.controller,
                        objects: [
                            {
                                id: t.id,
                                zcc: t.zcc
                            }
                        ],
                        keywords: [
                            {
                                id: 'haste'
                            }
                        ],
                        until: 'eot'
                    });
                    made.push({
                        id: t.id,
                        zcc: t.zcc
                    });
                }
            });
        }
        if (!made.length || !ctx.resolution) return true;
        ctx.resolution.created = made;
        return {
            expand: [
                {
                    type: 'delayed',
                    step: 'end',
                    effects: [
                        {
                            type: 'sacrifice',
                            what: {
                                ref: 'created'
                            }
                        }
                    ]
                }
            ]
        };
    },
    miracle_cast (_node, ctx) {__u[1361]=1;
        const o = refObjects(ctx, {
            ref: 'self'
        })[0];
        if (!o || o.zone !== 'hand') return true;
        const answer = answerOf(ctx, 'cast_free');
        if (!answer) return {
            ask: {
                kind: 'cast_free',
                player: ctx.controller,
                object: o.id,
                sourceName: sourceName(ctx),
                text: `Cast ${nameOf(ctx.g, o)} for its miracle cost?`
            }
        };
        if (answer.cast) castDuringResolution(ctx.g, ctx.controller, o.id, answer, ctx.events, {
            alt: 'miracle'
        });
        return true;
    },
    extra_land (node, ctx) {__u[1337]=1;
        for (const p of node.who ? refPlayers(ctx, ref(node, 'who')) : [
            ctx.controller
        ]){__u[1362]=1;
            const ps = ctx.g.players[p];
            const n = typeof node.amount === 'number' ? node.amount : 1;
            ps.extraLands = {
                turn: ctx.g.turn,
                n: (ps.extraLands?.turn === ctx.g.turn ? ps.extraLands.n : 0) + n
            };
        }
        return true;
    },
    populate (_node, ctx) {__u[1363]=1;
        const g = ctx.g;
        const tokens = g.zones.battlefield.filter((id)=>{__u[1364]=1;
            const o = g.objects[id];
            return o.token && o.controller === ctx.controller && chars(g, o).types.includes('Creature');
        });
        if (!tokens.length) return true;
        const answer = answerOf(ctx, 'choose_objects');
        let pick = tokens[0];
        if (answer) {__u[1365]=1;
            if (answer.objects.length !== 1 || !tokens.includes(answer.objects[0])) throw new RulesError('Choose a creature token you control.');
            pick = answer.objects[0];
        } else if (tokens.length > 1) {__u[1366]=1;
            return {
                ask: {
                    kind: 'choose_objects',
                    player: ctx.controller,
                    candidates: tokens,
                    min: 1,
                    max: 1,
                    text: 'Choose a creature token to copy.'
                }
            };
        }
        const made = createTokenCopies(g, ctx.controller, copiable(g.objects[pick]), 1, ctx.events);
        if (ctx.resolution) ctx.resolution.created = made.map((t)=>({
                id: t.id,
                zcc: t.zcc
            }));
        return true;
    },
    piles (node, ctx) {__u[1367]=1;
        const g = ctx.g;
        const memo = ctx.memo;
        const me = ctx.controller;
        if (!memo.cards) {__u[1368]=1;
            memo.cards = zoneList(g, 'library', me).slice(0, Math.max(0, amountOf(ctx, node.amount)));
            if (memo.cards.length) ctx.events.push({
                type: 'revealed',
                player: me,
                objects: [
                    ...memo.cards
                ]
            });
        }
        const cards = memo.cards.filter((id)=>g.objects[id]?.zone === 'library');
        if (!cards.length) return true;
        let used = false;
        if (!memo.opponent) {__u[1369]=1;
            const opponents = livePlayers(g).filter((p)=>p !== me);
            if (!opponents.length) return true;
            const answer = answerOf(ctx, 'choose_option');
            if (answer) {__u[1370]=1;
                const p = opponents.find((x)=>x === answer.choice || g.players[x].name === answer.choice);
                if (!p) throw new RulesError('Choose an opponent.');
                memo.opponent = p;
                used = true;
            } else if (opponents.length === 1) memo.opponent = opponents[0];
            else return {
                ask: {
                    kind: 'choose_option',
                    player: me,
                    options: opponents.map((p)=>g.players[p].name),
                    text: `Choose an opponent to ${node.separator === 'opponent' ? 'separate the cards into two piles' : 'choose a pile'}.`,
                    sourceName: sourceName(ctx)
                }
            };
        }
        const separator = node.separator === 'opponent' ? memo.opponent : me;
        const chooser = node.chooser === 'opponent' ? memo.opponent : me;
        if (!memo.first) {__u[1371]=1;
            const answer = used ? null : answerOf(ctx, 'choose_objects');
            if (!answer) return {
                ask: {
                    kind: 'choose_objects',
                    player: separator,
                    candidates: cards,
                    min: 0,
                    max: cards.length,
                    text: 'Separate these cards into two piles: choose the cards in one pile (the rest are the other).',
                    revealed: cards
                }
            };
            if (new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id)=>cards.includes(id))) throw new RulesError('Choose cards from among the revealed cards.');
            memo.first = answer.objects;
            used = true;
        }
        const first = memo.first.filter((id)=>cards.includes(id));
        const second = cards.filter((id)=>!first.includes(id));
        const label = (n, pile)=>`Pile ${n}: ${pile.length ? pile.map((id)=>nameOf(g, g.objects[id])).join(', ') : '(empty)'}`;
        if (!memo.picked) {__u[1372]=1;
            const options = [
                label(1, first),
                label(2, second)
            ];
            const answer = used ? null : answerOf(ctx, 'choose_option');
            if (!answer) return {
                ask: {
                    kind: 'choose_option',
                    player: chooser,
                    options,
                    text: 'Choose a pile to put into the hand.',
                    sourceName: sourceName(ctx)
                }
            };
            const n = answer.choice === options[0] || answer.choice === '1' ? 1 : answer.choice === options[1] || answer.choice === '2' ? 2 : 0;
            if (!n) throw new RulesError('Choose one of the two piles.');
            memo.picked = n === 1 ? first : second;
            used = true;
            for (const id of memo.picked)moveObject(g, id, 'hand', ctx.events);
            const rest = cards.filter((id)=>!memo.picked.includes(id));
            if (node.other === 'graveyard' || rest.length < 2) {__u[1373]=1;
                for (const id of rest)moveObject(g, id, node.other === 'graveyard' ? 'graveyard' : 'library', ctx.events, node.other === 'graveyard' ? {} : {
                    position: 'bottom'
                });
                return true;
            }
            return {
                ask: {
                    kind: 'choose_objects',
                    player: me,
                    candidates: rest,
                    min: rest.length,
                    max: rest.length,
                    text: 'Order these cards for the bottom of your library (first chosen goes on top of the others).',
                    ordered: true
                }
            };
        }
        const rest = cards.filter((id)=>!memo.picked.includes(id));
        const order = (used ? null : answerOf(ctx, 'choose_objects'))?.objects ?? rest;
        if (order.length !== rest.length || !order.every((id)=>rest.includes(id)) || new Set(order).size !== order.length) throw new RulesError('Put each of those cards in order.');
        for (const id of order)moveObject(g, id, 'library', ctx.events, {
            position: 'bottom'
        });
        return true;
    },
    clash (_node, ctx) {__u[1374]=1;
        const g = ctx.g;
        const memo = ctx.memo;
        if (!memo.opponent) {__u[1375]=1;
            const opponents = livePlayers(g).filter((p)=>p !== ctx.controller);
            if (!opponents.length) return true;
            const answer = answerOf(ctx, 'choose_option');
            if (answer) {__u[1376]=1;
                const p = opponents.find((x)=>x === answer.choice || g.players[x].name === answer.choice);
                if (!p) throw new RulesError('Choose an opponent to clash with.');
                memo.opponent = p;
            } else if (opponents.length === 1) memo.opponent = opponents[0];
            else return {
                ask: {
                    kind: 'choose_option',
                    player: ctx.controller,
                    options: opponents.map((p)=>g.players[p].name),
                    text: 'Choose an opponent to clash with.',
                    sourceName: sourceName(ctx)
                }
            };
        }
        if (!memo.cards) {__u[1377]=1;
            const clashers = apnap(g).filter((p)=>p === ctx.controller || p === memo.opponent);
            memo.order = clashers;
            memo.cards = Object.fromEntries(clashers.map((p)=>[
                    p,
                    zoneList(g, 'library', p)[0] ?? null
                ]));
            for (const p of clashers)if (memo.cards[p]) ctx.events.push({
                type: 'revealed',
                player: p,
                objects: [
                    memo.cards[p]
                ]
            });
            memo.asked = 0;
            memo.bottom = [];
        } else {__u[1378]=1;
            const answer = answerOf(ctx, 'may');
            const p = memo.order[memo.asked];
            if (answer?.yes) memo.bottom.push(p);
            memo.asked++;
        }
        for(; memo.asked < memo.order.length; memo.asked++){__u[1379]=1;
            const p = memo.order[memo.asked];
            const card = memo.cards[p];
            if (!card) continue;
            return {
                ask: {
                    kind: 'may',
                    player: p,
                    text: `Put ${nameOf(g, g.objects[card])} on the bottom of your library? (Otherwise it stays on top.)`,
                    sourceName: sourceName(ctx)
                }
            };
        }
        const mv = (p)=>memo.cards[p] ? manaValueOf(g, g.objects[memo.cards[p]]) : -1;
        for (const p of memo.bottom)moveObject(g, memo.cards[p], 'library', ctx.events, {
            position: 'bottom'
        });
        for (const p of memo.order){__u[1380]=1;
            const won = memo.cards[p] !== null && memo.order.every((q)=>q === p || mv(p) > mv(q));
            if (p === ctx.controller && ctx.resolution) ctx.resolution.clashWon = won;
            ctx.events.push({
                type: 'clashed',
                player: p,
                won
            });
        }
        return true;
    },
    flip_coin (node, ctx) {__u[1381]=1;
        const player = node.who ? refPlayers(ctx, ref(node, 'who'))[0] : ctx.controller;
        if (!player) return true;
        const times = node.times === undefined ? 1 : Math.max(0, amountOf(ctx, node.times));
        for(let guard = 0, flipped = 0; guard < 200 && flipped < times; guard++){__u[1382]=1;
            const won = nextRandom(ctx.g) < 0.5;
            if (ctx.resolution) {__u[1383]=1;
                ctx.resolution.flipWon = won;
                if (won) ctx.resolution.flipsWon = (ctx.resolution.flipsWon ?? 0) + 1;
                else ctx.resolution.flipsLost = (ctx.resolution.flipsLost ?? 0) + 1;
            }
            ctx.events.push({
                type: 'coin_flip',
                player,
                won
            });
            if (!node.untilLose || !won) flipped++;
        }
        return true;
    },
    look_at_top (node, ctx) {__u[1384]=1;
        const [p] = refPlayers(ctx, ref(node, 'who'));
        if (!p || answerOf(ctx, 'choose_objects')) return true;
        const top = zoneList(ctx.g, 'library', p).slice(0, amountOf(ctx, node.amount));
        if (!top.length) return true;
        return {
            ask: {
                kind: 'choose_objects',
                player: ctx.controller,
                candidates: [],
                min: 0,
                max: 0,
                text: `Looking at the top of ${ctx.g.players[p].name}'s library.`,
                seen: top
            }
        };
    },
    look_at_hand (node, ctx) {__u[1385]=1;
        const [p] = refPlayers(ctx, ref(node, 'who'));
        if (!p || answerOf(ctx, 'choose_objects')) return true;
        const all = zoneList(ctx.g, 'hand', p);
        const hand = node.random && all.length ? [
            all[Math.floor(nextRandom(ctx.g) * all.length)]
        ] : [
            ...all
        ];
        if (node.reveal) ctx.events.push({
            type: 'revealed',
            player: p,
            objects: hand
        });
        if (!hand.length) return true;
        return {
            ask: {
                kind: 'choose_objects',
                player: ctx.controller,
                candidates: [],
                min: 0,
                max: 0,
                text: `${node.reveal ? 'Revealed' : 'Looking at'}: ${node.random ? `a card in ${p}'s hand` : `${p}'s hand`}.`,
                seen: hand,
                ...node.reveal ? {
                    revealed: hand
                } : {}
            }
        };
    },
    tap_or_untap (node, ctx) {__u[1386]=1;
        const [o] = refObjects(ctx, ref(node, 'what'));
        if (!o || o.zone !== 'battlefield') return true;
        const answer = answerOf(ctx, 'may');
        if (!answer) return {
            ask: {
                kind: 'may',
                player: ctx.controller,
                text: `Tap ${nameOf(ctx.g, o)}? (No: untap it${node.optional ? ', or leave it' : ''}.)`,
                sourceName: sourceName(ctx)
            }
        };
        setTapped(ctx.g, o.id, answer.yes, ctx.events);
        return true;
    },
    increase_speed (_node, ctx) {__u[1387]=1;
        const ps = ctx.g.players[ctx.controller];
        const speed = Math.min(4, (ps.speed ?? 0) + 1);
        if (speed !== ps.speed) {__u[1388]=1;
            ps.speed = speed;
            ctx.events.push({
                type: 'speed',
                player: ctx.controller,
                speed
            });
        }
        return true;
    },
    day_night (node, ctx) {__u[1389]=1;
        setDayNight(ctx.g, node.to === 'night' ? 'night' : 'day', ctx.events);
        return true;
    },
    become_saddled (node, ctx) {__u[1390]=1;
        for (const o of refObjects(ctx, node.what ? ref(node, 'what') : {
            ref: 'self'
        }))if (o.zone === 'battlefield') o.saddledTurn = ctx.g.turn;
        return true;
    },
    remove_counters (node, ctx) {__u[1391]=1;
        if (node.counter === undefined) {__u[1392]=1;
            const objects = refObjects(ctx, ref(node, 'what')).filter((o)=>o.zone === 'battlefield');
            if (node.amount === 'all') {__u[1393]=1;
                for (const o of objects)for (const [counter, have] of Object.entries(o.counters)){__u[1394]=1;
                    if (!have) continue;
                    if (ctx.resolution) ctx.resolution.countersRemoved = (ctx.resolution.countersRemoved ?? 0) + have;
                    delete o.counters[counter];
                    ctx.events.push({
                        type: 'counters',
                        object: o.id,
                        counter,
                        delta: -have
                    });
                }
                return true;
            }
            const memo = ctx.memo;
            memo.index ??= 0;
            const answer = answerOf(ctx, 'choose_option');
            for(; memo.index < objects.length; memo.index++, memo.left = undefined){__u[1395]=1;
                const o = objects[memo.index];
                memo.left ??= Math.max(0, amountOf(ctx, node.amount));
                if (answer && memo.asked === o.id) {__u[1396]=1;
                    memo.asked = undefined;
                    if (answer.choice === 'Done') continue;
                    if (!o.counters[answer.choice]) throw new RulesError('Choose a kind of counter it has.');
                    o.counters[answer.choice]--;
                    if (ctx.resolution) ctx.resolution.countersRemoved = (ctx.resolution.countersRemoved ?? 0) + 1;
                    if (!o.counters[answer.choice]) delete o.counters[answer.choice];
                    ctx.events.push({
                        type: 'counters',
                        object: o.id,
                        counter: answer.choice,
                        delta: -1
                    });
                    memo.left--;
                }
                const kinds = Object.keys(o.counters).filter((k)=>(o.counters[k] ?? 0) > 0);
                if (memo.left <= 0 || !kinds.length) continue;
                if (kinds.length === 1 && !node.upTo) {__u[1397]=1;
                    const k = kinds[0];
                    const n = Math.min(memo.left, o.counters[k]);
                    if (ctx.resolution) ctx.resolution.countersRemoved = (ctx.resolution.countersRemoved ?? 0) + n;
                    o.counters[k] -= n;
                    if (!o.counters[k]) delete o.counters[k];
                    ctx.events.push({
                        type: 'counters',
                        object: o.id,
                        counter: k,
                        delta: -n
                    });
                    continue;
                }
                memo.asked = o.id;
                const options = node.upTo ? [
                    ...kinds,
                    'Done'
                ] : kinds;
                return {
                    ask: {
                        kind: 'choose_option',
                        player: ctx.controller,
                        options,
                        text: `Remove a counter from ${nameOf(ctx.g, o)} (${memo.left} left).`,
                        sourceName: sourceName(ctx)
                    }
                };
            }
            return true;
        }
        const counter = String(node.counter);
        for (const o of refObjects(ctx, ref(node, 'what'))){__u[1398]=1;
            const have = o.counters[counter] ?? 0;
            if (node.ifCant && have < amountOf(ctx, node.amount)) return {
                expand: node.ifCant
            };
            const n = node.amount === 'all' ? have : Math.min(have, amountOf(ctx, node.amount));
            if (n <= 0) continue;
            if (ctx.resolution) ctx.resolution.countersRemoved = (ctx.resolution.countersRemoved ?? 0) + n;
            o.counters[counter] = have - n;
            if (!o.counters[counter]) delete o.counters[counter];
            ctx.events.push({
                type: 'counters',
                object: o.id,
                counter,
                delta: -n
            });
        }
        return true;
    },
    opponents_may (node, ctx) {__u[1399]=1;
        const g = ctx.g;
        const base = node.opponentsOf ? refPlayers(ctx, node.opponentsOf)[0] ?? '\u0000' : ctx.controller;
        const opponents = apnap(g).filter((p)=>(node.everyone || p !== base) && livePlayers(g).includes(p));
        const memo = ctx.memo;
        memo.i ??= 0;
        memo.out ??= [];
        const theirs = node.effects;
        const put = theirs.length === 1 && theirs[0].type === 'choose_from_hand' && theirs[0].then === 'battlefield' ? theirs[0] : null;
        if (put) {__u[1400]=1;
            const picks = memo.picks ??= [];
            let answer = answerOf(ctx, 'choose_objects');
            for(; memo.i < opponents.length; memo.i++){__u[1401]=1;
                const p = opponents[memo.i];
                const pctx = {
                    ...ctx,
                    controller: p
                };
                const n = amountOf(pctx, put.amount ?? 1);
                const filter = liveFilter(pctx, {
                    ...put.filter ?? {},
                    zone: 'hand'
                });
                const candidates = zoneList(g, 'hand', p).filter((id)=>matchesFilter(g, g.objects[id], filter, {
                        controller: p,
                        source: ctx.source ?? null
                    }));
                if (!candidates.length) continue;
                if (answer && memo.asking === p) {__u[1402]=1;
                    const chosen = answer.objects;
                    if (chosen.length > n || new Set(chosen).size !== chosen.length || !chosen.every((id)=>candidates.includes(id))) throw new RulesError(`Choose up to ${n >= 99 ? 'any number of' : n} of those cards.`);
                    picks.push([
                        p,
                        chosen
                    ]);
                    memo.asking = undefined;
                    answer = null;
                    continue;
                }
                memo.asking = p;
                return {
                    ask: {
                        kind: 'choose_objects',
                        player: p,
                        candidates,
                        min: 0,
                        max: Math.min(n, candidates.length),
                        text: `You may put ${n === 1 ? 'a card' : 'any number of cards'} from your hand onto the battlefield.`,
                        sourceName: sourceName(ctx)
                    }
                };
            }
            moveTogether(g, picks.flatMap(([p, ids])=>ids.filter((id)=>g.objects[id]?.zone === 'hand').map((id)=>({
                        id,
                        to: 'battlefield',
                        opts: {
                            controller: p,
                            ...put.tapped ? {
                                tapped: true
                            } : {}
                        }
                    }))), ctx.events);
            return true;
        }
        const doIt = (p)=>theirs.map((e)=>({
                    ...plainCopy(e),
                    asPlayer: p
                }));
        const declined = (p)=>(node.declined ?? []).map((e)=>({
                    ...plainCopy(e),
                    eachPlayer: p
                }));
        const answer = answerOf(ctx, 'may');
        if (answer && memo.asking) {__u[1403]=1;
            memo.out.push(...answer.yes ? doIt(memo.asking) : declined(memo.asking));
            if (answer.yes && ctx.resolution) ctx.resolution.accepted = (ctx.resolution.accepted ?? 0) + 1;
            memo.asking = undefined;
            memo.i++;
        }
        for(; memo.i < opponents.length; memo.i++){__u[1404]=1;
            const p = opponents[memo.i];
            if (!theirs.every((e)=>feasible(e, {
                    ...ctx,
                    controller: p
                }, p))) {__u[1405]=1;
                memo.out.push(...declined(p));
                continue;
            }
            memo.asking = p;
            return {
                ask: {
                    kind: 'may',
                    player: p,
                    text: describeEffects(theirs),
                    sourceName: sourceName(ctx)
                }
            };
        }
        return {
            expand: memo.out
        };
    },
    choose_opponent (node, ctx) {__u[1406]=1;
        const g = ctx.g;
        const live = livePlayers(g);
        const most = Math.max(...live.map((p)=>g.players[p].life));
        const opponents = live.filter((p)=>(node.anyPlayer || p !== ctx.controller) && (!node.mostLife || g.players[p].life === most));
        if (!opponents.length || !ctx.resolution) return true;
        const answer = answerOf(ctx, 'choose_option');
        if (opponents.length === 1) ctx.resolution.chosenOpponent = opponents[0];
        else if (node.random) ctx.resolution.chosenOpponent = opponents[Math.floor(nextRandom(g) * opponents.length)];
        else if (answer) {__u[1407]=1;
            const p = opponents.find((x)=>g.players[x].name === answer.choice || x === answer.choice);
            if (!p) throw new RulesError('Choose an opponent.');
            ctx.resolution.chosenOpponent = p;
        } else return {
            ask: {
                kind: 'choose_option',
                player: ctx.controller,
                options: opponents.map((p)=>g.players[p].name),
                text: node.anyPlayer ? 'Choose a player.' : 'Choose an opponent.',
                sourceName: sourceName(ctx)
            }
        };
        return true;
    },
    become_renowned (node, ctx) {__u[1408]=1;
        for (const o of refObjects(ctx, {
            ref: 'self'
        }))if (o.zone === 'battlefield') o.renowned = true;
        return true;
    },
    harness (_node, ctx) {__u[1409]=1;
        const s = ctx.source;
        if (s && s.zone === 'battlefield' && (ctx.sourceZcc === undefined || s.zcc === ctx.sourceZcc)) s.harnessed = true;
        return true;
    },
    monstrosity (node, ctx) {__u[1410]=1;
        for (const o of refObjects(ctx, {
            ref: 'self'
        })){__u[1411]=1;
            if (o.zone !== 'battlefield' || o.monstrous) continue;
            const n = amountOf(ctx, node.amount);
            addCounters(ctx, o, '+1/+1', n);
            o.monstrous = true;
            ctx.events.push({
                type: 'became_monstrous',
                object: o.id,
                amount: n
            });
        }
        return true;
    },
    explore (node, ctx) {__u[1412]=1;
        const memo = ctx.memo;
        if (!memo.queue) {__u[1413]=1;
            const what = ref(node, 'what');
            memo.queue = refObjects(ctx, what).map((o)=>({
                    id: o.id,
                    zcc: o.zcc
                }));
            if (!memo.queue.length) {__u[1414]=1;
                const was = what.ref === 'self' && ctx.source && ctx.sourceZcc !== undefined ? {
                    id: ctx.source.id,
                    zcc: ctx.sourceZcc
                } : what.ref === 'trigger_object' ? ctx.trigger?.object : undefined;
                if (was && ctx.g.lastKnown?.[was.id]?.zcc === was.zcc) memo.queue = [
                    {
                        id: was.id,
                        zcc: was.zcc
                    }
                ];
            }
        }
        let answer = answerOf(ctx, 'may');
        if (answer && memo.card) {__u[1415]=1;
            const card = ctx.g.objects[memo.card];
            if (answer.yes && card?.zone === 'library') moveObject(ctx.g, card.id, 'graveyard', ctx.events);
            memo.card = undefined;
            memo.queue.shift();
            answer = null;
        }
        while(memo.queue.length){__u[1416]=1;
            const r = memo.queue[0];
            const o = ctx.g.objects[r.id];
            if (!o) {__u[1417]=1;
                memo.queue.shift();
                continue;
            }
            const was = ctx.g.lastKnown?.[r.id];
            const player = o.zone === 'battlefield' && o.zcc === r.zcc ? o.controller : was?.zcc === r.zcc && was.controller ? was.controller : o.controller;
            const top = zoneList(ctx.g, 'library', player)[0];
            if (!top) {__u[1418]=1;
                if (o.zone === 'battlefield' && o.zcc === r.zcc) addCounters(ctx, o, '+1/+1', 1);
                ctx.events.push({
                    type: 'explored',
                    object: o.id,
                    land: false
                });
                memo.queue.shift();
                continue;
            }
            ctx.events.push({
                type: 'revealed',
                player,
                objects: [
                    top
                ]
            });
            const land = ctx.g.cards[ctx.g.objects[top].card].faces[0].types.includes('Land');
            ctx.events.push({
                type: 'explored',
                object: o.id,
                land
            });
            if (land) {__u[1419]=1;
                moveObject(ctx.g, top, 'hand', ctx.events);
                memo.queue.shift();
                continue;
            }
            if (o.zone === 'battlefield' && o.zcc === r.zcc) addCounters(ctx, o, '+1/+1', 1);
            memo.card = top;
            return {
                ask: {
                    kind: 'may',
                    player,
                    text: `put ${nameOf(ctx.g, ctx.g.objects[top])} into your graveyard`,
                    sourceName: sourceName(ctx)
                }
            };
        }
        return true;
    },
    radiation (_node, ctx) {__u[1420]=1;
        const g = ctx.g;
        const p = ctx.controller;
        const ps = g.players[p];
        const n = ps?.counters?.rad ?? 0;
        if (!ps || n <= 0) return true;
        const k = replaceQuantity(g, 'mill', n, {
            player: p
        });
        const milled = zoneList(g, 'library', p).slice(0, k);
        for (const id of milled)moveObject(g, id, 'graveyard', ctx.events);
        if (milled.length) ctx.events.push({
            type: 'milled',
            player: p,
            objects: milled
        });
        const nonland = milled.filter((id)=>g.objects[id] && !faceOf(g, g.objects[id]).types.includes('Land')).length;
        if (!nonland) return true;
        ps.counters.rad = Math.max(0, (ps.counters.rad ?? 0) - nonland);
        if (!ps.counters.rad) delete ps.counters.rad;
        ctx.events.push({
            type: 'player_counters',
            player: p,
            counter: 'rad',
            delta: -nonland,
            by: p
        });
        return {
            expand: [
                {
                    type: 'lose_life',
                    amount: nonland,
                    who: {
                        ref: 'you'
                    }
                }
            ]
        };
    },
    get_counters (node, ctx) {__u[1421]=1;
        const n = amountOf(ctx, node.amount);
        for (const p of refPlayers(ctx, ref(node, 'who')))putPlayerCounters(ctx.g, ctx.controller, p, String(node.counter), n, ctx.events);
        return true;
    },
    exile_top (node, ctx) {__u[1422]=1;
        const g = ctx.g;
        const n = amountOf(ctx, node.amount);
        const play = node.play;
        const exiled = [];
        for (const p of refPlayers(ctx, ref(node, 'who'))){__u[1423]=1;
            for (const id of zoneList(g, 'library', p).slice(0, n >= 999 ? undefined : n)){__u[1424]=1;
                moveObject(g, id, 'exile', ctx.events);
                const o = g.objects[id];
                if (node.faceDown) exiledFaceDown(g, id, node.lookAt ? ctx.controller : '', ctx.events);
                const src = ctx.source;
                if (src && src.id !== id && src.zone !== 'stack') o.exiledBy = {
                    id: src.id,
                    zcc: battlefieldZcc(g, src)
                };
                exiled.push({
                    id,
                    zcc: o.zcc
                });
                if (play) {__u[1425]=1;
                    const lastTurn = play.until === 'exiled' ? Number.MAX_SAFE_INTEGER : play.until === 'next_end_step' ? nextEndStepTurn(g, ctx.controller) : lastTurnOf(g, ctx.controller, play.until === 'eot' ? 'eot' : 'next_turn');
                    (g.mayPlay ??= []).push({
                        object: {
                            id,
                            zcc: o.zcc
                        },
                        player: ctx.controller,
                        mode: play.mode,
                        lastTurn,
                        ...play.until === 'during_next_turn' ? {
                            firstTurn: lastTurn
                        } : {},
                        ...play.until === 'next_end_step' ? {
                            untilEndStep: true
                        } : {},
                        ...play.free ? {
                            free: true
                        } : {},
                        ...play.anyColor ? {
                            anyColor: play.anyColor
                        } : {}
                    });
                }
            }
        }
        if (ctx.resolution) ctx.resolution.created = exiled;
        if (ctx.resolution) ctx.resolution.movedOnto = exiled;
        return true;
    },
    exile_on_leave (node, ctx) {__u[1426]=1;
        for (const o of refObjects(ctx, ref(node, 'what')))if (o.zone === 'battlefield') o.exileWhenLeaves = true;
        return true;
    },
    class_level (node, ctx) {__u[1427]=1;
        const o = refObjects(ctx, {
            ref: 'self'
        })[0];
        if (!o || o.zone !== 'battlefield') return true;
        o.classLevel = Number(node.level);
        ctx.events.push({
            type: 'class_level',
            object: o.id,
            level: o.classLevel
        });
        return true;
    },
    skip_untap (node, ctx) {__u[1428]=1;
        for (const o of refObjects(ctx, ref(node, 'what')))if (o.zone === 'battlefield') o.skipUntap = (o.skipUntap ?? 0) + 1;
        return true;
    },
    proliferate (node, ctx) {__u[1429]=1;
        const g = ctx.g;
        if (!node.replaced) {__u[1430]=1;
            const times = replaceQuantity(g, 'proliferate', 1, {
                player: ctx.controller
            });
            if (times > 1) return {
                expand: Array.from({
                    length: times
                }, ()=>({
                        type: 'proliferate',
                        replaced: true
                    }))
            };
        }
        const objects = g.zones.battlefield.filter((id)=>Object.values(g.objects[id].counters).some((n)=>n > 0));
        const players = livePlayers(g).filter((p)=>g.players[p].poison > 0 || Object.values(g.players[p].counters ?? {}).some((n)=>n > 0));
        const answer = answerOf(ctx, 'proliferate');
        if (!answer && !objects.length && !players.length) {__u[1431]=1;
            ctx.events.push({
                type: 'proliferated',
                player: ctx.controller
            });
            return true;
        }
        if (!answer) return {
            ask: {
                kind: 'proliferate',
                player: ctx.controller,
                objects,
                players
            }
        };
        ctx.events.push({
            type: 'proliferated',
            player: ctx.controller
        });
        if (!answer.objects.every((id)=>objects.includes(id)) || !answer.players.every((p)=>players.includes(p))) {__u[1432]=1;
            throw new RulesError('Choose only permanents and players that have counters.');
        }
        const got = [];
        for (const id of new Set(answer.objects)){__u[1433]=1;
            const o = g.objects[id];
            const before = Object.values(o.counters).reduce((a, b)=>a + b, 0);
            for (const [counter, n] of Object.entries(o.counters))if (n > 0) addCounters(ctx, o, counter, 1);
            if (Object.values(o.counters).reduce((a, b)=>a + b, 0) > before) got.push({
                id: o.id,
                zcc: o.zcc
            });
        }
        if (ctx.resolution) ctx.resolution.proliferated = [
            ...ctx.resolution.proliferated ?? [],
            ...got
        ];
        for (const p of new Set(answer.players)){__u[1434]=1;
            const ps = g.players[p];
            const kinds = [
                ...ps.poison > 0 ? [
                    'poison'
                ] : [],
                ...Object.entries(ps.counters ?? {}).flatMap(([counter, n])=>n > 0 ? [
                        counter
                    ] : [])
            ];
            for (const counter of kinds)putPlayerCounters(g, ctx.controller, p, counter, 1, ctx.events);
        }
        return true;
    },
    connive (node, ctx) {__u[1435]=1;
        const g = ctx.g;
        const memo = ctx.memo;
        let answer = answerOf(ctx, 'discard');
        if (!memo.queue) {__u[1436]=1;
            const n = node.amount !== undefined ? Math.max(0, amountOf(ctx, node.amount)) : 1;
            if (n === 0) return true;
            memo.n = n;
            const objs = refObjects(ctx, ref(node, 'what'));
            const order = apnap(g);
            const several = [
                'all',
                'convoked'
            ].includes(ref(node, 'what').ref);
            memo.queue = objs.length ? objs.map((o)=>({
                    id: o.id,
                    zcc: o.zcc,
                    who: o.controller
                })).sort((a, b)=>order.indexOf(a.who) - order.indexOf(b.who)) : several ? [] : [
                {
                    id: '',
                    zcc: 0,
                    who: ctx.controller
                }
            ];
        }
        const n = memo.n ?? 1;
        while(memo.queue.length){__u[1437]=1;
            const c = memo.queue[0];
            const who = c.who;
            if (!memo.drew) {__u[1438]=1;
                memo.drew = true;
                for(let i = 0; i < n; i++)drawCard(g, who, ctx.events);
            }
            const hand = zoneList(g, 'hand', who);
            const count = Math.min(n, hand.length);
            let discarded;
            if (answer) {__u[1439]=1;
                if (answer.objects.length !== count || new Set(answer.objects).size !== count || !answer.objects.every((id)=>hand.includes(id))) throw new RulesError(count === 1 ? 'Choose one card from your hand to discard.' : `Choose ${count} cards from your hand to discard.`);
                discarded = answer.objects;
                answer = null;
            } else if (hand.length > count) {__u[1440]=1;
                return {
                    ask: {
                        kind: 'discard',
                        player: who,
                        count
                    }
                };
            } else discarded = [
                ...hand
            ];
            let nonland = 0;
            for (const id of discarded){__u[1441]=1;
                const card = g.objects[id];
                if (!g.cards[card.card].faces[card.face].types.includes('Land')) nonland++;
                discardCard(g, id, ctx.events);
            }
            const o = c.id ? g.objects[c.id] : undefined;
            if (nonland && o && o.zcc === c.zcc && o.zone === 'battlefield') addCounters(ctx, o, '+1/+1', nonland);
            memo.queue.shift();
            memo.drew = false;
        }
        return true;
    },
    amass (node, ctx) {__u[1442]=1;
        const g = ctx.g;
        const subtype = String(node.subtype ?? 'Army');
        const armies = ()=>g.zones.battlefield.filter((id)=>g.objects[id].controller === ctx.controller && chars(g, g.objects[id]).subtypes.includes('Army'));
        const answer = answerOf(ctx, 'choose_objects');
        let army;
        if (answer) {__u[1443]=1;
            army = answer.objects[0];
            if (!army || !armies().includes(army)) throw new RulesError('Choose an Army creature you control.');
        } else {__u[1444]=1;
            if (!armies().length) {__u[1445]=1;
                const face = {
                    name: `${subtype} Army`,
                    manaCost: '',
                    typeLine: `Creature — ${subtype} Army`,
                    supertypes: [],
                    types: [
                        'Creature'
                    ],
                    subtypes: [
                        ...new Set([
                            subtype,
                            'Army'
                        ])
                    ],
                    oracle: '',
                    colors: [
                        'B'
                    ],
                    keywords: [],
                    abilities: [],
                    unparsed: [],
                    power: '0',
                    toughness: '0'
                };
                createTokens(g, ctx.controller, face, 1, ctx.events);
            }
            const list = armies();
            if (list.length > 1) return {
                ask: {
                    kind: 'choose_objects',
                    player: ctx.controller,
                    candidates: list,
                    min: 1,
                    max: 1,
                    text: 'Choose an Army creature you control.'
                }
            };
            army = list[0];
        }
        if (army) addCounters(ctx, g.objects[army], '+1/+1', amountOf(ctx, node.amount));
        return true;
    },
    venture (node, ctx) {__u[1446]=1;
        const g = ctx.g;
        const p = ctx.controller;
        const answer = answerOf(ctx, 'choose_option');
        const room = currentRoom(g, p);
        const start = ()=>{__u[1447]=1;
            const options = dungeonChoices(g, Boolean(node.undercity));
            if (!options.length) return true;
            let card = options[0];
            if (options.length > 1) {__u[1448]=1;
                const names = options.map((k)=>g.cards[k].name);
                if (!answer) return {
                    ask: {
                        kind: 'choose_option',
                        player: p,
                        options: names,
                        text: 'Choose a dungeon to venture into.',
                        sourceName: sourceName(ctx)
                    }
                };
                const i = names.indexOf(answer.choice);
                if (i < 0) throw new RulesError('Choose one of the dungeons.');
                card = options[i];
            }
            enterDungeon(g, p, card, ctx.events);
            return true;
        };
        if (!room) return start();
        if (!room.leadsTo.length) {__u[1449]=1;
            completeDungeon(g, p, ctx.events);
            return start();
        }
        if (room.leadsTo.length === 1) {__u[1450]=1;
            moveToRoom(g, p, room.leadsTo[0], ctx.events);
            return true;
        }
        if (!answer) return {
            ask: {
                kind: 'choose_option',
                player: p,
                options: room.leadsTo,
                text: `Venture from ${room.name}: choose the next room.`,
                sourceName: sourceName(ctx)
            }
        };
        if (!room.leadsTo.includes(answer.choice)) throw new RulesError('Choose one of the rooms.');
        moveToRoom(g, p, answer.choice, ctx.events);
        return true;
    },
    take_initiative (node, ctx) {__u[1321]=1;
        for (const p of refPlayers(ctx, ref(node, 'who'))){__u[1451]=1;
            ctx.g.initiative = p;
            ctx.events.push({
                type: 'initiative',
                player: p
            });
        }
        return true;
    },
    cant_block_attacker (node, ctx) {__u[1452]=1;
        const attacker = refObjects(ctx, ref(node, 'attacker'))[0];
        if (!attacker) return true;
        for (const o of refObjects(ctx, ref(node, 'what'))){__u[1453]=1;
            if (o.zone === 'battlefield') (o.cantBlockThis ??= []).push({
                attacker: {
                    id: attacker.id,
                    zcc: attacker.zcc
                },
                turn: ctx.g.turn
            });
        }
        return true;
    },
    must_block (node, ctx) {__u[1454]=1;
        const attacker = node.attacker ? refObjects(ctx, ref(node, 'attacker'))[0] : undefined;
        if (node.attacker && !attacker) return true;
        for (const o of refObjects(ctx, ref(node, 'what'))){__u[1455]=1;
            if (o.zone !== 'battlefield') continue;
            (o.mustBlock ??= []).push({
                ...attacker ? {
                    attacker: {
                        id: attacker.id,
                        zcc: attacker.zcc
                    }
                } : {},
                turn: ctx.g.turn
            });
        }
        return true;
    },
    unlock (node, ctx) {__u[1230]=1;
        for (const o of refObjects(ctx, ref(node, 'what'))){__u[1456]=1;
            if (o.zone !== 'battlefield' || !o.unlocked) continue;
            const half = o.unlocked[0] ? 1 : 0;
            if (!o.unlocked[half]) unlockHalf(ctx.g, o, half, ctx.events);
        }
        return true;
    },
    return_from_each_graveyard (node, ctx) {__u[1457]=1;
        const g = ctx.g;
        const memo = ctx.memo;
        const filter = bindFilter(ctx, node.filter ?? {});
        const seats = g.order.filter((p)=>!g.players[p].lost);
        const start = node.ownChoice ? Math.max(0, seats.indexOf(g.active)) : 0;
        const players = [
            ...seats.slice(start),
            ...seats.slice(0, start)
        ];
        memo.picked ??= [];
        let answer = answerOf(ctx, 'choose_objects');
        for(let i = memo.i ?? 0; i < players.length; i++){__u[1458]=1;
            const candidates = zoneList(g, 'graveyard', players[i]).filter((id)=>matchesFilter(g, g.objects[id], filter, {
                    controller: ctx.controller,
                    source: ctx.source ?? null,
                    anyZone: true
                }));
            memo.i = i;
            const chooser = node.ownChoice ? players[i] : ctx.controller;
            const n = typeof node.count === 'number' ? node.count : 1;
            if (candidates.length > n && !answer) return {
                ask: {
                    kind: 'choose_objects',
                    player: chooser,
                    candidates,
                    min: n,
                    max: n,
                    text: node.ownChoice ? `Choose ${n === 1 ? 'a card' : `${n} cards`} in your graveyard to put onto the battlefield.` : `Choose a card in ${g.players[players[i]].name}'s graveyard.`
                }
            };
            if (candidates.length > n) {__u[1459]=1;
                if (answer.objects.length !== n || new Set(answer.objects).size !== n || !answer.objects.every((id)=>candidates.includes(id))) throw new RulesError(`Choose ${n} of those cards.`);
                memo.picked.push(...answer.objects);
            } else memo.picked.push(...candidates);
            answer = null;
            memo.i = i + 1;
        }
        const moved = [];
        for (const id of memo.picked){__u[1460]=1;
            if (g.objects[id]?.zone !== 'graveyard') continue;
            moveObject(g, id, 'battlefield', ctx.events, {
                controller: node.ownChoice ? g.objects[id].owner : ctx.controller
            });
            const now = g.objects[id];
            if (now.zone === 'battlefield') moved.push({
                id,
                zcc: now.zcc
            });
        }
        if (ctx.resolution) ctx.resolution.movedOnto = moved;
        return true;
    },
    phase_out_proliferated (_node, ctx) {__u[1461]=1;
        const g = ctx.g;
        const candidates = (ctx.resolution?.proliferated ?? []).map((r)=>g.objects[r.id]).filter((o)=>Boolean(o && o.zone === 'battlefield' && !o.phasedOut && o.controller === ctx.controller)).map((o)=>o.id);
        if (!candidates.length) return true;
        const answer = answerOf(ctx, 'choose_objects');
        if (!answer) return {
            ask: {
                kind: 'choose_objects',
                player: ctx.controller,
                candidates,
                min: 0,
                max: candidates.length,
                text: 'Choose any number of those permanents to phase out.'
            }
        };
        if (new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id)=>candidates.includes(id))) throw new RulesError('Choose among those permanents.');
        for (const id of answer.objects)phaseOut(g, g.objects[id], ctx.events);
        return true;
    },
    phase_out (node, ctx) {__u[1462]=1;
        for (const o of refObjects(ctx, ref(node, 'what')))if (o.zone === 'battlefield' && !o.phasedOut) phaseOut(ctx.g, o, ctx.events);
        return true;
    },
    extra_combat (node, ctx) {__u[1463]=1;
        const begin = node.begin ? {
            begin: {
                effects: node.begin,
                controller: ctx.controller,
                source: ctx.source ? {
                    id: ctx.source.id,
                    zcc: ctx.source.zcc
                } : {
                    id: '',
                    zcc: 0
                },
                sourceName: sourceName(ctx)
            }
        } : {};
        (ctx.g.extraPhases ??= []).push({
            main: Boolean(node.main),
            ...begin
        });
        return true;
    },
    become_copy (node, ctx) {__u[1464]=1;
        const g = ctx.g;
        const of = refCopiables(ctx, ref(node, 'of'), Boolean(node.ofCard))[0];
        if (!of) return true;
        const except = {
            ...node.except ?? {}
        };
        if (except.keepThisAbility) {__u[1465]=1;
            delete except.keepThisAbility;
            const entry = ctx.resolution?.entry;
            const text = entry?.kind === 'ability' ? entry.text : undefined;
            const ability = ctx.source && text ? faceOf(g, ctx.source).abilities.find((a)=>a.text === text) : undefined;
            if (ability) except.abilities = [
                plainCopy(ability)
            ];
        }
        const to = withExceptions(g, of.copy, except);
        for (const o of refObjects(ctx, ref(node, 'what'))){__u[1466]=1;
            if (o.zone !== 'battlefield') continue;
            if (node.until === 'eot') (o.copyRevert ??= []).push(o.copyOf ? {
                ...o.copyOf
            } : null);
            o.copyOf = {
                ...to
            };
        }
        return true;
    },
    give_gift (node, ctx) {__u[1467]=1;
        const to = howCast(ctx)?.giftTo;
        if (!to || !livePlayers(ctx.g).includes(to)) return true;
        for (const effect of node.effects ?? []){__u[1468]=1;
            const r = runEffect(effect, {
                ...ctx,
                controller: to,
                memo: {}
            });
            if (r !== true) return false;
        }
        return true;
    },
    plot (node, ctx) {__u[1469]=1;
        for (const o of refObjects(ctx, ref(node, 'what')))if (o.zone === 'exile') o.plotted = ctx.g.turn;
        return true;
    },
    ring_tempts (node, ctx) {__u[1470]=1;
        const g = ctx.g;
        const p = ctx.controller;
        const creatures = g.zones.battlefield.filter((id)=>g.objects[id].controller === p && hasType(g, g.objects[id], 'Creature'));
        let chosen = creatures[0];
        if (creatures.length > 1) {__u[1471]=1;
            const answer = answerOf(ctx, 'choose_objects');
            if (!answer) return {
                ask: {
                    kind: 'choose_objects',
                    player: p,
                    candidates: creatures,
                    min: 1,
                    max: 1,
                    text: 'The Ring tempts you: choose your Ring-bearer.'
                }
            };
            if (answer.objects.length !== 1 || !creatures.includes(answer.objects[0])) throw new RulesError('Choose one creature you control.');
            chosen = answer.objects[0];
        }
        const ps = g.players[p];
        ps.ringTempted = (ps.ringTempted ?? 0) + 1;
        for (const o of Object.values(g.objects))if (o.ringBearer === p && o.id !== chosen) delete o.ringBearer;
        if (chosen) g.objects[chosen].ringBearer = p;
        ctx.events.push({
            type: 'ring_tempted',
            player: p,
            ...chosen ? {
                object: chosen
            } : {}
        });
        return true;
    },
    get_designation (node, ctx) {__u[1472]=1;
        giveDesignation(ctx.g, ctx.controller, String(node.name), ctx.events);
        return true;
    },
    become_monarch (node, ctx) {__u[1321]=1;
        for (const p of refPlayers(ctx, ref(node, 'who'))){__u[1473]=1;
            if (ctx.g.monarch === p) continue;
            ctx.g.monarch = p;
            ctx.events.push({
                type: 'monarch',
                player: p
            });
        }
        return true;
    },
    may_pay (node, ctx) {__u[1474]=1;
        const answer = answerOf(ctx, 'pay');
        const n = node.times ? ctx.memo.times ?? amountOf(ctx, node.times) : 1;
        ctx.memo.times = n;
        const fixedX = node.xIs !== undefined ? ctx.memo.xIs ?? Math.max(0, amountOf(ctx, node.xIs)) : undefined;
        if (fixedX !== undefined) ctx.memo.xIs = fixedX;
        const cost = String(node.cost ?? '').replace(/\{X\}/g, fixedX !== undefined ? `{${fixedX}}` : '{X}').repeat(Math.max(0, n));
        const lifeX = Boolean(node.lifeX);
        const chosenLife = lifeX && fixedX === undefined;
        const energyX = Boolean(node.energyX);
        let life = lifeX ? fixedX ?? 0 : Number(node.life ?? 0) * Math.max(0, n);
        const otherwise = fixedX !== undefined ? bindX(node.else ?? [], fixedX) : node.else ?? [];
        if (!cost && !life && !chosenLife && !energyX) return {
            expand: lifeX ? bindX(node.effects, 0) : node.effects
        };
        const payer = node.payer ? refPlayers(ctx, ref(node, 'payer'))[0] : ctx.controller;
        if (!payer) return {
            expand: otherwise
        };
        const extra = node.with ?? [];
        if (!extra.every((e)=>feasible(e, ctx, payer))) return {
            expand: otherwise
        };
        const hasX = cost.includes('{X}') || chosenLife || energyX;
        const maxX = chosenLife ? ctx.g.players[payer].life : energyX ? ctx.g.players[payer].counters?.energy ?? 0 : hasX && node.maxX !== undefined ? Math.max(0, amountOf(ctx, node.maxX)) : undefined;
        if (!answer) {__u[1475]=1;
            const price = [
                node.xColor ? `any amount of {${node.xColor}}` : energyX ? 'any amount of {E}' : cost,
                chosenLife ? 'X life' : life ? `${life} life` : '',
                extra.length ? describeEffects(extra) : ''
            ].filter(Boolean).join(' and ');
            const text = `pay ${price}: ${describeEffects(node.effects)}${otherwise.length ? `, or else ${describeEffects(otherwise)}` : ''}`;
            return {
                ask: {
                    kind: 'pay',
                    player: payer,
                    cost,
                    text,
                    sourceName: sourceName(ctx),
                    ...hasX ? {
                        x: maxX !== undefined ? {
                            max: Math.max(0, maxX)
                        } : {}
                    } : {}
                }
            };
        }
        if (!answer.pay) return {
            expand: otherwise
        };
        const x = hasX ? answer.x ?? 0 : 0;
        if (chosenLife) life = x;
        if (!Number.isInteger(x) || x < 0) throw new RulesError('X must be a whole number, 0 or more.');
        if (maxX !== undefined && x > maxX) throw new RulesError(`X can’t be greater than ${maxX}.`);
        const ps = ctx.g.players[payer];
        if (life && ps.life < life) throw new RulesError(`You don’t have ${life} life to pay.`);
        if (cost) payDuringResolution(ctx.g, payer, node.xColor ? cost.replace('{X}', `{${node.xColor}}`.repeat(x)) : cost, ctx.events, node.xColor ? 0 : x);
        if (energyX && x > 0) payDuringResolution(ctx.g, payer, '{E}'.repeat(x), ctx.events);
        if (life) {__u[1476]=1;
            const lost = lifeLoss(ctx.g, payer, life);
            ps.life -= lost;
            ctx.events.push({
                type: 'life',
                player: payer,
                delta: -lost,
                life: ps.life
            });
        }
        const effects = hasX || fixedX !== undefined ? bindX(node.effects, fixedX ?? x) : node.effects;
        return {
            expand: [
                ...extra,
                ...effects
            ]
        };
    },
    unless_pays (node, ctx) {__u[1477]=1;
        if (node.anyPlayer) {__u[1478]=1;
            const memo = ctx.memo;
            const players = apnap(ctx.g);
            memo.i ??= 0;
            let answer = answerOf(ctx, 'pay');
            for(; memo.i < players.length; memo.i++){__u[1479]=1;
                const p = players[memo.i];
                if (!answer) return {
                    ask: {
                        kind: 'pay',
                        player: p,
                        cost: String(node.cost),
                        text: `pay ${String(node.cost)}, or else: ${describeEffects(node.effects)}`,
                        sourceName: sourceName(ctx)
                    }
                };
                if (answer.pay) {__u[1480]=1;
                    payDuringResolution(ctx.g, p, String(node.cost), ctx.events);
                    return {
                        expand: []
                    };
                }
                answer = null;
            }
            return {
                expand: node.effects
            };
        }
        const payer = refPlayers(ctx, ref(node, 'payer'))[0];
        const cost = node.costX !== undefined ? `{${Math.max(0, amountOf(ctx, node.costX))}}` : node.costEnergy !== undefined ? '{E}'.repeat(Math.max(0, amountOf(ctx, node.costEnergy))) : String(node.cost);
        if (!payer) return {
            expand: node.effects
        };
        const answer = answerOf(ctx, 'pay');
        if (!answer) {__u[1481]=1;
            const text = `pay ${cost}, or else: ${describeEffects(node.effects)}`;
            return {
                ask: {
                    kind: 'pay',
                    player: payer,
                    cost,
                    text,
                    sourceName: sourceName(ctx)
                }
            };
        }
        if (!answer.pay) return {
            expand: node.effects
        };
        const life = Number(node.life ?? 0);
        if (life && ctx.g.players[payer].life < life) throw new RulesError(`You don’t have ${life} life to pay.`);
        if (cost) payDuringResolution(ctx.g, payer, cost, ctx.events);
        if (life) {__u[1482]=1;
            const ps = ctx.g.players[payer];
            const lost = lifeLoss(ctx.g, payer, life);
            ps.life -= lost;
            ctx.events.push({
                type: 'life',
                player: payer,
                delta: -lost,
                life: ps.life
            });
        }
        return {
            expand: []
        };
    },
    unless_does (node, ctx) {__u[1483]=1;
        if (node.perPlayer || node.actions) {__u[1484]=1;
            const players = node.perPlayer ? apnap(ctx.g).filter((p)=>refPlayers(ctx, ref(node, 'perPlayer')).includes(p)) : refPlayers(ctx, ref(node, 'payer')).slice(0, 1);
            const actions = node.actions ?? [
                node.action
            ];
            const memo = ctx.memo;
            memo.i ??= 0;
            memo.picks ??= [];
            const as = (p, list)=>node.perPlayer ? list.map((e)=>({
                        ...plainCopy(e),
                        asPlayer: p
                    })) : list;
            let answer = answerOf(ctx, 'choose_option');
            for(; memo.i < players.length; memo.i++){__u[1485]=1;
                const p = players[memo.i];
                const able = actions.map((a, k)=>a.every((e)=>feasible(e, {
                            ...ctx,
                            controller: node.perPlayer ? p : ctx.controller
                        }, p)) ? k : -1).filter((k)=>k >= 0);
                if (!able.length) {__u[1486]=1;
                    memo.picks.push(-1);
                    continue;
                }
                const labels = [
                    ...able.map((k)=>describeEffects(actions[k])),
                    `Neither: ${describeEffects(node.effects)}`
                ];
                if (answer && memo.picks.length === memo.i) {__u[1487]=1;
                    const at = labels.indexOf(answer.choice);
                    if (at < 0) throw new RulesError('Choose one of the options.');
                    memo.picks.push(at < able.length ? able[at] : -1);
                    answer = null;
                    continue;
                }
                return {
                    ask: {
                        kind: 'choose_option',
                        player: p,
                        options: labels,
                        text: `${describeEffects(node.effects)} unless you do one of these.`,
                        sourceName: sourceName(ctx)
                    }
                };
            }
            return {
                expand: players.flatMap((p, i)=>memo.picks[i] >= 0 ? as(p, actions[memo.picks[i]]) : as(p, node.effects))
            };
        }
        const payer = refPlayers(ctx, ref(node, 'payer'))[0];
        const action = node.action;
        if (!payer || !action.every((e)=>feasible(e, {
                ...ctx,
                controller: payer
            }))) return {
            expand: node.effects
        };
        const answer = answerOf(ctx, 'pay');
        if (!answer) {__u[1488]=1;
            const text = `${describeEffects(action)}, or else: ${describeEffects(node.effects)}`;
            return {
                ask: {
                    kind: 'pay',
                    player: payer,
                    cost: describeEffects(action),
                    text,
                    sourceName: sourceName(ctx)
                }
            };
        }
        return {
            expand: answer.pay ? action : node.effects
        };
    },
    extirpate (node, ctx) {__u[1489]=1;
        const g = ctx.g;
        const memo = ctx.memo;
        memo.who ??= refPlayers(ctx, ref(node, 'who'))[0];
        const who = memo.who;
        if (!who) return true;
        const names = (o)=>{__u[1490]=1;
            const def = g.cards[o.card];
            return def ? [
                def.name,
                ...def.faces.map((f)=>f.name)
            ] : [
                nameOf(g, o)
            ];
        };
        if (memo.name === undefined) {__u[1491]=1;
            if (node.nameFrom) {__u[1492]=1;
                const r = node.nameFrom;
                const t = r.ref === 'target' ? ctx.targets?.[r.index]?.[0] : undefined;
                const id = t && t.kind === 'object' ? t.id : refObjects(ctx, r)[0]?.id;
                const o = id ? g.objects[id] : undefined;
                if (!o) return true;
                memo.name = nameOf(g, o);
            } else {__u[1493]=1;
                const kinds = node.nameFilter ?? {};
                const options = new Set();
                for (const def of Object.values(g.cards)){__u[1494]=1;
                    const face = def.faces[0];
                    if (!face || def.layout === 'token') continue;
                    if (kinds.notTypes?.some((t)=>face.types.includes(t)) || kinds.types && !kinds.types.some((t)=>face.types.includes(t))) continue;
                    if (kinds.notSupertypes?.some((t)=>face.supertypes.includes(t)) && face.types.includes('Land')) continue;
                    options.add(def.faces.length > 1 && (def.layout === 'split' || def.layout === 'adventure') ? def.name : face.name);
                }
                const answer = answerOf(ctx, 'choose_option');
                if (!answer) return {
                    ask: {
                        kind: 'choose_option',
                        player: ctx.controller,
                        options: [
                            ...options
                        ].sort(),
                        text: 'Choose a card name.',
                        sourceName: sourceName(ctx)
                    }
                };
                if (!options.has(answer.choice)) throw new RulesError('Choose one of the names.');
                memo.name = answer.choice;
            }
        }
        const name = memo.name;
        const zones = [
            'graveyard',
            'hand',
            'library'
        ];
        const candidates = zones.flatMap((z)=>zoneList(g, z, who)).filter((id)=>names(g.objects[id]).includes(name) || nameOf(g, g.objects[id]) === name);
        let chosen = candidates;
        if (node.amount !== 'all' && candidates.length) {__u[1495]=1;
            const max = node.amount === 'any' ? candidates.length : Math.min(Number(node.amount), candidates.length);
            const answer = answerOf(ctx, 'choose_objects');
            if (!answer) return {
                ask: {
                    kind: 'choose_objects',
                    player: ctx.controller,
                    candidates,
                    min: 0,
                    max,
                    text: `Exile up to ${max} cards named ${name}.`,
                    sourceName: sourceName(ctx),
                    seen: [
                        ...zoneList(g, 'hand', who)
                    ]
                }
            };
            if (answer.objects.length > max || new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id)=>candidates.includes(id))) throw new RulesError(`Choose up to ${max} of them.`);
            chosen = answer.objects;
        }
        const fromHand = chosen.filter((id)=>g.objects[id].zone === 'hand').length;
        for (const id of chosen)moveObject(g, id, 'exile', ctx.events);
        shuffleInPlace(g, zoneList(g, 'library', who));
        ctx.events.push({
            type: 'shuffled',
            player: who
        });
        if (ctx.resolution) ctx.resolution.created = chosen.map((id)=>refTo(g.objects[id]));
        if (fromHand && node.perHand === 'draw') return {
            expand: [
                {
                    type: 'draw',
                    amount: fromHand,
                    who: {
                        ref: 'you'
                    },
                    asPlayer: who
                }
            ]
        };
        if (fromHand && node.perHand && typeof node.perHand === 'object') return {
            expand: [
                {
                    type: 'create_token',
                    amount: fromHand,
                    token: node.perHand,
                    who: {
                        ref: 'you'
                    },
                    asPlayer: who
                }
            ]
        };
        return true;
    },
    meld (node, ctx) {__u[1496]=1;
        const g = ctx.g;
        const n = node;
        const you = ctx.controller;
        const self = refObjects(ctx, {
            ref: 'self'
        })[0];
        if (!self) return true;
        const candidates = meldPartners(g, self, n, you).map((o)=>o.id);
        if (!candidates.length) return true;
        let partnerId = candidates[0];
        if (candidates.length > 1) {__u[1497]=1;
            const answer = answerOf(ctx, 'choose_objects');
            if (!answer) return {
                ask: {
                    kind: 'choose_objects',
                    player: you,
                    candidates,
                    min: 1,
                    max: 1,
                    text: `Choose the ${n.partner} to meld with.`,
                    sourceName: sourceName(ctx)
                }
            };
            if (answer.objects.length !== 1 || !candidates.includes(answer.objects[0])) throw new RulesError('Choose one of them.');
            partnerId = answer.objects[0];
        }
        const partner = g.objects[partnerId];
        const at = n.attacking ? g.combat?.attackers[self.id]?.target : undefined;
        moveObject(g, self.id, 'exile', ctx.events);
        moveObject(g, partner.id, 'exile', ctx.events);
        const meldable = (o)=>o.zone === 'exile' && !o.token && g.cards[o.card]?.layout === 'meld';
        if (!n.result || !meldable(self) || !meldable(partner)) return true;
        const key = `meld:${n.into}`;
        if (!g.cards[key]) g.cards = {
            ...g.cards,
            [key]: {
                id: key,
                name: n.into,
                layout: 'meld',
                cmc: n.result.cmc,
                colorIdentity: [
                    ...n.result.face.colors
                ],
                faces: [
                    n.result.face
                ],
                legal: {},
                set: '',
                rarity: '',
                automation: 'full'
            }
        };
        if (meldCards(g, self, partner, key, you, ctx.events, n.tapped ? {
            tapped: true
        } : {}) && at) enterAttacking(g, self, undefined, at);
        return true;
    },
    search (node, ctx) {__u[1498]=1;
        const g = ctx.g;
        if (node.forEachMoved) {__u[1499]=1;
            const order = apnap(g);
            const players = movedThisWay(ctx, node.forEachMoved).map((m)=>m.controller).sort((a, b)=>order.indexOf(a) - order.indexOf(b));
            const { forEachMoved: _f, ...rest } = node;
            return {
                expand: players.map((p)=>({
                        ...plainCopy(rest),
                        who: {
                            ref: 'you'
                        },
                        asPlayer: p
                    }))
            };
        }
        const searchers = node.who ? refPlayers(ctx, ref(node, 'who')) : [];
        if (node.who && (ref(node, 'who').ref === 'players' || searchers.length > 1)) {__u[1500]=1;
            const players = searchers;
            const order = apnap(g).filter((p)=>players.includes(p));
            return {
                expand: order.map((p)=>({
                        ...plainCopy(node),
                        who: {
                            ref: 'you'
                        },
                        asPlayer: p
                    }))
            };
        }
        const player = node.who ? refPlayers(ctx, ref(node, 'who'))[0] : ctx.controller;
        if (!player) return true;
        const owner = node.library ? refPlayers(ctx, ref(node, 'library'))[0] : player;
        if (!owner) return true;
        const library = zoneList(g, 'library', owner);
        const anyOf = node.filters ? {
            anyOf: node.filters.map((f)=>({
                    ...f
                }))
        } : {};
        const filter = liveFilter(ctx, {
            ...node.filter,
            ...anyOf,
            zone: 'library'
        });
        const zones = node.zones ?? [
            'library'
        ];
        const searchable = (z)=>z === 'library' && playerRule(g, player, 'search_top_four') ? zoneList(g, 'library', owner).slice(0, 4) : zoneList(g, z, owner);
        const barred = owner === player && player === ctx.controller && Boolean(playerRule(g, player, 'cant_search_own_library'));
        if (playerRule(g, player, 'cant_search') && zones.every((z)=>z === 'library')) {__u[1501]=1;
            shuffleInPlace(g, zoneList(g, 'library', owner));
            ctx.events.push({
                type: 'shuffled',
                player
            });
            return true;
        }
        const candidates = barred ? [] : zones.flatMap((z)=>searchable(z).filter((id)=>matchesFilter(g, g.objects[id], {
                    ...filter,
                    zone: z
                }, {
                    controller: player,
                    source: ctx.source ?? null
                })));
        const count = amountOf(ctx, node.amount);
        const quality = Object.keys(filter).some((k)=>k !== 'zone' && k !== 'owner');
        const mustFind = !quality && !node.upTo;
        const memo = ctx.memo;
        const split = node.split;
        const hijack = owner === player ? searchHijack(g, player) : {};
        let chosen;
        if (memo.found) chosen = memo.found;
        else {__u[1502]=1;
            const answer = answerOf(ctx, 'search');
            if (!answer) {__u[1503]=1;
                if (library.length === 0 && zones.length === 1) {__u[1504]=1;
                    ctx.events.push({
                        type: 'searched',
                        player,
                        owner
                    });
                    return true;
                }
                const descs = node.filters;
                const kinds = descs ? Object.fromEntries(candidates.map((id)=>[
                        id,
                        descs.flatMap((f, i)=>matchesFilter(g, g.objects[id], {
                                ...liveFilter(ctx, f),
                                zone: g.objects[id].zone
                            }, {
                                controller: player,
                                source: ctx.source ?? null
                            }) ? [
                                i
                            ] : [])
                    ])) : undefined;
                return {
                    ask: {
                        kind: 'search',
                        player: hijack.chooser ?? player,
                        candidates,
                        count,
                        mustFind,
                        text: describeSearch(node, count),
                        ...node.sameLandType ? {
                            sameLandType: true
                        } : {},
                        ...node.totalMV !== undefined ? {
                            totalMV: totalMVLimit(ctx, node.totalMV, candidates)
                        } : {},
                        ...node.distinctNames ? {
                            distinctNames: true
                        } : {},
                        ...kinds ? {
                            kinds
                        } : {}
                    }
                };
            }
            if (zones.includes('library')) ctx.events.push({
                type: 'searched',
                player,
                owner
            });
            chosen = answer.objects;
            const filters = node.filters;
            if (filters) {__u[1505]=1;
                const fits = (ids, fs)=>!ids.length || fs.some((f, i)=>matchesFilter(g, g.objects[ids[0]], {
                            ...liveFilter(ctx, f),
                            zone: 'library'
                        }, {
                            controller: player,
                            source: ctx.source ?? null
                        }) && fits(ids.slice(1), fs.filter((_, j)=>j !== i)));
                if (chosen.length > filters.length || new Set(chosen).size !== chosen.length || !chosen.every((id)=>candidates.includes(id)) || !fits(chosen, filters)) {__u[1506]=1;
                    throw new RulesError('Choose at most one card for each description.');
                }
            }
            const need = filters ? 0 : mustFind ? Math.min(count, candidates.length) : 0;
            if (chosen.length > count || chosen.length < need || new Set(chosen).size !== chosen.length || !chosen.every((id)=>candidates.includes(id))) {__u[1507]=1;
                throw new RulesError(mustFind ? `Choose ${need} card(s).` : `Choose up to ${count} matching card(s).`);
            }
            if (node.totalMV !== undefined && chosen.reduce((n, id)=>n + manaValueOf(g, g.objects[id]), 0) > amountOf(ctx, node.totalMV)) throw new RulesError(`Their total mana value must be ${amountOf(ctx, node.totalMV)} or less.`);
            if (node.sameLandType && chosen.length > 1) {__u[1508]=1;
                const types = (id)=>chars(g, g.objects[id]).subtypes;
                const common = types(chosen[0]).filter((t)=>chosen.every((id)=>types(id).includes(t)));
                if (!common.length) throw new RulesError('The cards must share a land type.');
            }
            if (hijack.exiler) {__u[1509]=1;
                for (const id of chosen){__u[1510]=1;
                    if (g.objects[id]?.zone !== 'library') continue;
                    moveObject(g, id, 'exile', ctx.events);
                    const o = g.objects[id];
                    (g.mayPlay ??= []).push({
                        object: {
                            id,
                            zcc: o.zcc
                        },
                        player: hijack.exiler,
                        mode: 'play',
                        lastTurn: Number.MAX_SAFE_INTEGER,
                        anyColor: true
                    });
                }
                chosen = chosen.filter((id)=>g.objects[id]?.zone !== 'exile');
                if (!chosen.length) {__u[1511]=1;
                    shuffleInPlace(g, zoneList(g, 'library', owner));
                    ctx.events.push({
                        type: 'shuffled',
                        player
                    });
                    return true;
                }
            }
            if (node.distinctNames && new Set(chosen.map((id)=>nameOf(g, g.objects[id]))).size !== chosen.length) throw new RulesError('The cards must have different names.');
            const divide = node.divide;
            if (divide && chosen.length) {__u[1512]=1;
                const chooser = refPlayers(ctx, divide.chooser)[0];
                const shown = Boolean(node.reveal) || chooser !== player;
                if (shown) ctx.events.push({
                    type: 'revealed',
                    player,
                    objects: [
                        ...chosen
                    ]
                });
                if (chooser && chosen.length > divide.count) {__u[1513]=1;
                    memo.found = chosen;
                    return {
                        ask: {
                            kind: 'choose_objects',
                            player: chooser,
                            candidates: chosen,
                            min: divide.count,
                            max: divide.count,
                            text: `Choose ${divide.count} of ${shown ? 'the revealed' : 'those'} cards to put into your ${node.divide.chosenTo}.`,
                            ...shown ? {
                                revealed: [
                                    ...chosen
                                ]
                            } : {}
                        }
                    };
                }
            }
            if (split && chosen.length) ctx.events.push({
                type: 'revealed',
                player,
                objects: [
                    ...chosen
                ]
            });
            const onto = split?.count ?? 1;
            if (split && chosen.length > onto) {__u[1514]=1;
                memo.found = chosen;
                return {
                    ask: {
                        kind: 'choose_objects',
                        player,
                        candidates: chosen,
                        min: onto,
                        max: onto,
                        text: `Choose ${onto === 1 ? 'the card' : `${onto} cards`} to put onto the battlefield${split.tapped ? ' tapped' : ''} (the rest go into your hand).`
                    }
                };
            }
        }
        if (split) {__u[1515]=1;
            const onto = split.count ?? 1;
            const pickAnswer = memo.found ? answerOf(ctx, 'choose_objects') : null;
            if (memo.found && (!pickAnswer || pickAnswer.objects.length !== onto || new Set(pickAnswer.objects).size !== onto || !pickAnswer.objects.every((id)=>chosen.includes(id)))) throw new RulesError(`Choose ${onto} of the revealed cards.`);
            const picked = pickAnswer?.objects ?? chosen.slice(0, onto);
            for (const id of chosen){__u[1516]=1;
                if (picked.includes(id)) moveObject(g, id, 'battlefield', ctx.events, {
                    controller: player,
                    ...split.tapped ? {
                        tapped: true
                    } : {}
                });
                else moveObject(g, id, 'hand', ctx.events);
            }
            shuffleInPlace(g, zoneList(g, 'library', owner));
            ctx.events.push({
                type: 'shuffled',
                player
            });
            return true;
        }
        const divide = node.divide;
        if (divide) {__u[1517]=1;
            let picked = chosen;
            if (memo.found && chosen.length > divide.count) {__u[1518]=1;
                const pick = answerOf(ctx, 'choose_objects');
                if (!pick || pick.objects.length !== divide.count || new Set(pick.objects).size !== pick.objects.length || !pick.objects.every((id)=>chosen.includes(id))) throw new RulesError(`Choose ${divide.count} of the revealed cards.`);
                picked = pick.objects;
            }
            for (const id of chosen)if (g.objects[id]?.zone === 'library') moveObject(g, id, picked.includes(id) ? divide.chosenTo : divide.restTo, ctx.events);
            shuffleInPlace(g, zoneList(g, 'library', owner));
            ctx.events.push({
                type: 'shuffled',
                player
            });
            return true;
        }
        const to = node.to;
        if (node.then) {__u[1519]=1;
            if (ctx.resolution) ctx.resolution.created = chosen.map((id)=>({
                    id,
                    zcc: g.objects[id].zcc
                }));
            if (chosen.length) ctx.events.push({
                type: 'revealed',
                player,
                objects: [
                    ...chosen
                ]
            });
            return {
                expand: [
                    ...chosen.length ? plainCopy(node.then) : [],
                    {
                        type: 'shuffle',
                        who: {
                            ref: 'you'
                        },
                        asPlayer: owner
                    }
                ]
            };
        }
        if (to !== 'library') {__u[1520]=1;
            for (const id of chosen){__u[1521]=1;
                if (node.landsTo === 'battlefield' && hasType(g, g.objects[id], 'Land')) moveObject(g, id, 'battlefield', ctx.events, {
                    controller: player,
                    ...node.landsTapped ? {
                        tapped: true
                    } : {}
                });
                else moveObject(g, id, to, ctx.events, to === 'battlefield' ? {
                    controller: player,
                    ...node.tapped ? {
                        tapped: true
                    } : {},
                    ...node.counters ? {
                        counters: node.counters
                    } : {}
                } : {});
                if (to === 'exile' && node.faceDown) exiledFaceDown(g, id, player, ctx.events);
                const src = ctx.source;
                if (to === 'exile' && src && src.id !== id && src.zone !== 'stack' && g.objects[id]?.zone === 'exile') g.objects[id].exiledBy = {
                    id: src.id,
                    zcc: battlefieldZcc(g, src)
                };
            }
            if (ctx.resolution && chosen.length) ctx.resolution.created = chosen.map((id)=>({
                    id,
                    zcc: g.objects[id].zcc
                }));
        }
        const rest = zoneList(g, 'library', owner);
        if (to === 'library') rest.splice(0, rest.length, ...rest.filter((id)=>!chosen.includes(id)));
        shuffleInPlace(g, rest);
        if (to === 'library') rest.unshift(...chosen);
        ctx.events.push({
            type: 'shuffled',
            player
        });
        return true;
    },
    sacrifice_choice (node, ctx) {__u[1522]=1;
        const g = ctx.g;
        const n = amountOf(ctx, node.amount);
        const filter = bindFilter(ctx, node.filter ?? {});
        const players = refPlayers(ctx, ref(node, 'who'));
        const done = ctx.memo.done ?? [];
        const matching = (p)=>g.zones.battlefield.filter((id)=>g.objects[id].controller === p && matchesFilter(g, g.objects[id], filter, {
                    controller: p,
                    source: ctx.source ?? null
                }));
        const statOf = (id)=>node.greatest === 'power' ? power(g, g.objects[id]) : manaValueOf(g, g.objects[id]);
        const candidatesOf = (p)=>{__u[1523]=1;
            const all = matching(p);
            if (!node.greatest || !all.length) return all;
            const most = Math.max(...all.map(statOf));
            return all.filter((id)=>statOf(id) === most);
        };
        const answer = answerOf(ctx, 'sacrifice');
        const picks = ctx.memo.picks ?? [];
        const sacrifice = (o, p)=>void picks.push([
                o.id,
                p
            ]);
        const carryOut = ()=>{__u[1524]=1;
            const those = picks.map(([id, p])=>({
                    object: g.objects[id],
                    player: p
                })).filter((s)=>s.object);
            if (ctx.resolution && those.length) {__u[1525]=1;
                const lki = ctx.resolution.lkiThisWay ??= {};
                lki.sacrificed = [
                    ...lki.sacrificed ?? [],
                    ...those.map((s)=>lkiStats(g, s.object))
                ];
            }
            if (node.exile) {__u[1526]=1;
                const src = ctx.source;
                moveTogether(g, those.map(({ object: o })=>({
                        id: o.id,
                        to: 'exile',
                        then: ()=>{__u[1527]=1;
                            if (src && src.id !== o.id && src.zone !== 'stack' && g.objects[o.id]?.zone === 'exile') g.objects[o.id].exiledBy = {
                                id: src.id,
                                zcc: battlefieldZcc(g, src)
                            };
                        }
                    })), ctx.events);
            } else sacrificeTogether(g, node.exploit && ctx.source ? those.map((s)=>({
                    ...s,
                    exploitedBy: ctx.source.id
                })) : those, ctx.events);
        };
        if (node.anyNumber) {__u[1528]=1;
            const [p] = players;
            if (!p) return true;
            const candidates = candidatesOf(p);
            const pick = answerOf(ctx, 'choose_objects');
            if (!pick) {__u[1529]=1;
                if (!candidates.length) return true;
                return {
                    ask: {
                        kind: 'choose_objects',
                        player: p,
                        candidates,
                        min: 0,
                        max: candidates.length,
                        text: 'Choose any number of permanents to sacrifice.'
                    }
                };
            }
            if (new Set(pick.objects).size !== pick.objects.length || !pick.objects.every((id)=>candidates.includes(id))) throw new RulesError('Choose among those permanents.');
            for (const id of pick.objects)sacrifice(g.objects[id], p);
            carryOut();
            return true;
        }
        if (answer) {__u[1530]=1;
            const p = ctx.memo.asking;
            const candidates = candidatesOf(p);
            if (answer.objects.length !== Math.min(n, candidates.length) || new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id)=>candidates.includes(id))) {__u[1531]=1;
                throw new RulesError(`Choose ${Math.min(n, candidates.length)} permanent(s) to sacrifice.`);
            }
            for (const id of answer.objects)sacrifice(g.objects[id], p);
            done.push(p);
        }
        for (const p of players){__u[1532]=1;
            if (done.includes(p)) continue;
            const candidates = candidatesOf(p);
            if (candidates.length <= n) {__u[1533]=1;
                if (!candidates.length) ctx.memo.couldnt = [
                    ...ctx.memo.couldnt ?? [],
                    p
                ];
                for (const id of candidates)sacrifice(g.objects[id], p);
                done.push(p);
                continue;
            }
            ctx.memo.done = done;
            ctx.memo.picks = picks;
            ctx.memo.asking = p;
            return {
                ask: {
                    kind: 'sacrifice',
                    player: p,
                    candidates,
                    count: n
                }
            };
        }
        carryOut();
        const couldnt = ctx.memo.couldnt ?? [];
        if (node.cant && couldnt.length) return {
            expand: couldnt.flatMap((p)=>node.cant.map((e)=>({
                        ...plainCopy(e),
                        asPlayer: p
                    })))
        };
        if (node.cantYou && couldnt.length) return {
            expand: couldnt.flatMap(()=>plainCopy(node.cantYou))
        };
        return true;
    },
    keep_choose (node, ctx) {__u[1534]=1;
        const g = ctx.g;
        const order = apnap(g);
        const players = refPlayers(ctx, ref(node, 'who')).sort((a, b)=>order.indexOf(a) - order.indexOf(b));
        const pool = node.pool ?? {};
        const slots = node.slots ?? null;
        const memo = ctx.memo;
        memo.kept ??= {};
        memo.p ??= 0;
        memo.slot ??= 0;
        const mine = (p)=>g.zones.battlefield.filter((id)=>(node.anyController || g.objects[id].controller === p) && matchesFilter(g, g.objects[id], pool, {
                    controller: p,
                    source: ctx.source ?? null
                }));
        let answer = answerOf(ctx, 'choose_objects');
        for(; memo.p < players.length; memo.p++, memo.slot = 0){__u[1535]=1;
            const p = players[memo.p];
            const kept = memo.kept[p] ??= [];
            if (slots) {__u[1536]=1;
                for(; memo.slot < slots.length; memo.slot++){__u[1537]=1;
                    const slot = slots[memo.slot];
                    const candidates = mine(p).filter((id)=>matchesFilter(g, g.objects[id], slot, {
                            controller: p,
                            source: ctx.source ?? null
                        }));
                    if (candidates.length <= 1) {__u[1538]=1;
                        kept.push(...candidates);
                        continue;
                    }
                    if (!answer) {__u[1539]=1;
                        const what = (slot.types ?? [
                            'permanent'
                        ]).join(' or ').toLowerCase();
                        return {
                            ask: {
                                kind: 'choose_objects',
                                player: p,
                                candidates,
                                min: 1,
                                max: 1,
                                text: `Choose ${/^[aeiou]/.test(what) ? 'an' : 'a'} ${what} to keep (the rest are sacrificed).`,
                                sourceName: sourceName(ctx)
                            }
                        };
                    }
                    if (answer.objects.length !== 1 || !candidates.includes(answer.objects[0])) throw new RulesError('Choose one of those permanents to keep.');
                    kept.push(answer.objects[0]);
                    answer = null;
                }
            } else {__u[1540]=1;
                const all = mine(p);
                const n = Math.min(amountOf(ctx, node.count ?? 1), all.length);
                if (all.length <= n && !node.upTo) {__u[1541]=1;
                    kept.push(...all);
                    continue;
                }
                if (!answer) return {
                    ask: {
                        kind: 'choose_objects',
                        player: p,
                        candidates: all,
                        min: node.upTo ? 0 : n,
                        max: n,
                        text: `Choose ${node.upTo ? 'up to ' : ''}${n} to keep (the rest are ${node.destroy ? 'destroyed' : 'sacrificed'}).`,
                        sourceName: sourceName(ctx)
                    }
                };
                if (answer.objects.length > n || answer.objects.length < (node.upTo ? 0 : n) || new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id)=>all.includes(id))) {__u[1542]=1;
                    throw new RulesError(`Choose ${node.upTo ? 'up to ' : ''}${n} of those permanents to keep.`);
                }
                kept.push(...answer.objects);
                answer = null;
            }
        }
        if (node.destroy) {__u[1543]=1;
            const keptAll = new Set(Object.values(memo.kept).flat());
            destroyTogether(g, [
                ...new Set(players.flatMap((p)=>mine(p)))
            ].filter((id)=>!keptAll.has(id)).map((id)=>g.objects[id]), ctx.events);
            return true;
        }
        for (const [counter, n] of Object.entries(node.keptCounters ?? {})){__u[1544]=1;
            for (const p of players)for (const id of memo.kept[p])if (g.objects[id]?.zone === 'battlefield') addCounters({
                ...ctx,
                controller: p
            }, g.objects[id], counter, n);
        }
        sacrificeTogether(g, players.flatMap((p)=>mine(p).filter((id)=>!memo.kept[p].includes(id)).map((id)=>({
                    object: g.objects[id],
                    player: p
                }))), ctx.events);
        if (ctx.resolution) ctx.resolution.created = players.flatMap((p)=>memo.kept[p]).filter((id)=>g.objects[id]?.zone === 'battlefield').map((id)=>({
                id,
                zcc: g.objects[id].zcc
            }));
        return true;
    },
    if (node, ctx) {__u[1545]=1;
        const yes = evalCondition(node.cond, ctx);
        return {
            expand: (yes ? node.effects : node.else) ?? []
        };
    },
    chain_copy (node, ctx) {__u[1546]=1;
        const g = ctx.g;
        const entry = ctx.resolution?.entry;
        if (!entry || entry.kind !== 'spell') return true;
        const memo = ctx.memo;
        if (memo.p === undefined) {__u[1547]=1;
            const who = ref(node, 'who');
            const players = who.ref === 'target' ? [
                ...refPlayers(ctx, who),
                ...refPlayers(ctx, {
                    ref: 'controller_of',
                    of: who
                })
            ] : refPlayers(ctx, who);
            memo.p = players[0] ?? null;
        }
        const p = memo.p;
        if (!p || g.players[p]?.lost) return true;
        const cost = node.cost;
        const name = nameOf(g, g.objects[entry.object]);
        if (memo.paid === undefined) {__u[1548]=1;
            if (!cost) memo.paid = true;
            else if (cost.mana) {__u[1549]=1;
                const a = answerOf(ctx, 'pay');
                if (!a) return {
                    ask: {
                        kind: 'pay',
                        player: p,
                        cost: cost.mana,
                        text: `Pay ${cost.mana} to copy ${name}?`,
                        sourceName: sourceName(ctx)
                    }
                };
                if (a.pay) payDuringResolution(g, p, cost.mana, ctx.events);
                memo.paid = a.pay;
            } else if (cost.sacrifice || cost.discard) {__u[1550]=1;
                const candidates = cost.sacrifice ? g.zones.battlefield.filter((id)=>g.objects[id].controller === p && matchesFilter(g, g.objects[id], cost.sacrifice, {
                        controller: p,
                        source: ctx.source ?? null
                    })) : [
                    ...zoneList(g, 'hand', p)
                ];
                if (!candidates.length) return true;
                const a = answerOf(ctx, 'choose_objects');
                if (!a) return {
                    ask: {
                        kind: 'choose_objects',
                        player: p,
                        candidates,
                        min: 0,
                        max: 1,
                        text: `${cost.sacrifice ? 'Sacrifice a land' : 'Discard a card'} to copy ${name}? (Choose none to decline.)`
                    }
                };
                if (a.objects.length > 1 || !a.objects.every((id)=>candidates.includes(id))) throw new RulesError('Choose at most one of those.');
                const pick = a.objects[0];
                if (pick && cost.sacrifice) sacrifice(g, g.objects[pick], p, ctx.events);
                if (pick && cost.discard) discardCard(g, pick, ctx.events);
                memo.paid = Boolean(pick);
            }
            if (!memo.paid) return true;
        }
        if (!memo.made) {__u[1551]=1;
            const a = answerOf(ctx, 'may');
            if (!a) return {
                ask: {
                    kind: 'may',
                    player: p,
                    text: `Copy ${name}?`,
                    sourceName: sourceName(ctx)
                }
            };
            if (!a.yes) return true;
            memo.made = copySpell(g, entry, p, ctx.events);
            const copy = g.stack.find((s)=>s.kind === 'spell' && s.object === memo.made);
            if (!copy?.program?.specs.length) return true;
            const current = copy.targets.map((list)=>list.map((t)=>t.kind === 'player' || t.kind === 'ability' ? t : {
                        kind: 'object',
                        object: t.id
                    }));
            if (!current.flat().length) return true;
            const prompts = asMany(targetPrompts(g, p, copy.program.specs, g.objects[memo.made] ?? null), current);
            return {
                ask: {
                    kind: 'copy_targets',
                    player: p,
                    object: memo.made,
                    sourceName: sourceName(ctx),
                    text: name,
                    prompts,
                    current
                }
            };
        }
        const a = answerOf(ctx, 'copy_targets');
        const copy = g.stack.find((s)=>s.kind === 'spell' && s.object === memo.made);
        if (a?.targets && copy?.program) sameNumber(copy.targets, a.targets);
        if (a?.targets && copy?.program) copy.targets = chooseTargets(g, p, copy.program.specs, a.targets, g.objects[memo.made] ?? null, copy.x ?? 0);
        if (copy) announceTargets(copy, ctx.events);
        return true;
    },
    copy_spell (node, ctx) {__u[1552]=1;
        const g = ctx.g;
        if (!ctx.memo.made) {__u[1553]=1;
            const n = amountOf(ctx, node.amount ?? 1);
            const made = [];
            const extra = [];
            const what = ref(node, 'what');
            const there = refEntries(ctx, what);
            const gone = there.length ? null : lastKnownSpell(ctx, what);
            for (const entry of gone ? [
                gone.entry
            ] : there){__u[1554]=1;
                const times = entry.kind === 'spell' && n > 0 ? replaceQuantity(g, 'copies', n, {
                    player: ctx.controller
                }) : n;
                const orig = entry.kind === 'spell' ? gone?.object ?? g.objects[entry.object] : undefined;
                for(let i = 0; i < times; i++){__u[1555]=1;
                    const id = entry.kind === 'spell' ? copySpell(g, entry, ctx.controller, ctx.events, orig) : copyAbility(g, entry, ctx.controller, ctx.events);
                    if (entry.kind === 'spell' && node.except && g.objects[id] && orig) g.objects[id].copyOf = withExceptions(g, copiable(orig), node.except);
                    made.push(id);
                    if (i >= n) extra.push(id);
                }
            }
            ctx.memo.made = made;
            ctx.memo.extra = extra;
            ctx.memo.index = 0;
        }
        const made = ctx.memo.made;
        const entryOf = (id)=>g.stack.find((s)=>s.kind === 'spell' ? s.object === id : s.id === id);
        const sourceObj = (entry)=>(entry.kind === 'spell' ? g.objects[entry.object] : abilitySource(g, entry.source.id)) ?? null;
        const answer = answerOf(ctx, 'copy_targets');
        if (answer) {__u[1556]=1;
            const id = made[ctx.memo.index];
            const entry = entryOf(id);
            if (entry?.program && answer.targets) {__u[1557]=1;
                if (answer.targets.some((list)=>list.some((t)=>t.kind === 'ability' && t.entry === id))) throw new RulesError('A copy can’t target itself.');
                sameNumber(entry.targets, answer.targets);
                entry.targets = targetingAs(entry.kind === 'ability', ()=>chooseTargets(g, ctx.controller, entry.program.specs, answer.targets, sourceObj(entry), entry.x ?? 0));
            }
            ctx.memo.index = ctx.memo.index + 1;
        }
        const extraNew = copiesNewTargetsForExtra(g, ctx.controller) ? ctx.memo.extra ?? [] : [];
        if (node.newTargets || extraNew.length) {__u[1558]=1;
            for(; ctx.memo.index < made.length; ctx.memo.index = ctx.memo.index + 1){__u[1559]=1;
                const id = made[ctx.memo.index];
                if (!node.newTargets && !extraNew.includes(id)) continue;
                const entry = entryOf(id);
                if (!entry?.program?.specs.length) continue;
                const current = entry.targets.map((list)=>list.map((t)=>t.kind === 'player' || t.kind === 'ability' ? t : {
                            kind: 'object',
                            object: t.id
                        }));
                if (!current.flat().length) continue;
                const prompts = asMany(targetingAs(entry.kind === 'ability', ()=>targetPrompts(g, ctx.controller, entry.program.specs, sourceObj(entry))), current).map((p)=>({
                        ...p,
                        candidates: p.candidates.filter((t)=>!(t.kind === 'ability' && t.entry === id))
                    }));
                const text = entry.kind === 'spell' ? nameOf(g, g.objects[id]) : `${entry.sourceName}: ${entry.text}`;
                return {
                    ask: {
                        kind: 'copy_targets',
                        player: ctx.controller,
                        object: id,
                        ...entry.kind === 'ability' ? {
                            ability: true
                        } : {},
                        sourceName: sourceName(ctx),
                        text,
                        prompts,
                        current
                    }
                };
            }
        }
        for (const id of made){__u[1560]=1;
            const entry = entryOf(id);
            if (entry) announceTargets(entry, ctx.events);
        }
        return true;
    },
    retarget (node, ctx) {__u[1561]=1;
        const g = ctx.g;
        const entry = refEntries(ctx, ref(node, 'what'))[0];
        if (!entry?.program?.specs.length) return true;
        const id = entry.kind === 'spell' ? entry.object : entry.id;
        const source = (entry.kind === 'spell' ? g.objects[entry.object] : abilitySource(g, entry.source.id)) ?? null;
        const answer = answerOf(ctx, 'copy_targets');
        const current0 = entry.targets.flat()[0];
        if (node.toSelf) {__u[1562]=1;
            const me = ctx.source;
            if (!me || me.zone !== 'battlefield') return true;
            const asked = entry.targets.map((list)=>list.map((t)=>t.kind === 'player' || t.kind === 'ability' ? t : {
                        kind: 'object',
                        object: t.id
                    }));
            const options = [];
            asked.forEach((list, i)=>list.forEach((t, j)=>{__u[1563]=1;
                    if (t.kind === 'object' && t.object === me.id) return;
                    if (!node.oneOf && (i > 0 || j > 0)) return;
                    const changed = asked.map((l, k)=>k === i ? l.map((x, m)=>m === j ? {
                                kind: 'object',
                                object: me.id
                            } : x) : l);
                    try {__u[1564]=1;
                        options.push({
                            i,
                            j,
                            targets: targetingAs(entry.kind === 'ability', ()=>chooseTargets(g, entry.controller, entry.program.specs, changed, source, entry.x ?? 0))
                        });
                    } catch (err) {__u[1565]=1;
                        if (!(err instanceof RulesError)) throw err;
                    }
                }));
            if (!options.length) return true;
            let pick = options[0];
            if (options.length > 1) {__u[1566]=1;
                const said = answerOf(ctx, 'choose_option');
                const labels = options.map((o, k)=>{__u[1567]=1;
                    const t = asked[o.i][o.j];
                    return `${k + 1}. ${t.kind === 'player' ? g.players[t.player]?.name ?? t.player : t.kind === 'ability' ? 'an ability' : nameOf(g, g.objects[t.object])}`;
                });
                if (!said) return {
                    ask: {
                        kind: 'choose_option',
                        player: ctx.controller,
                        options: labels,
                        text: `Choose which target to change to ${nameOf(g, me)}.`,
                        sourceName: sourceName(ctx)
                    }
                };
                const k = labels.indexOf(said.choice);
                if (k < 0) throw new RulesError('Choose one of its targets.');
                pick = options[k];
            }
            entry.targets = pick.targets;
            announceTargets(entry, ctx.events);
            return true;
        }
        const sameAs = (t)=>Boolean(t && current0 && (t.kind === 'player' ? current0.kind === 'player' && current0.player === t.player : t.kind === 'ability' ? current0.kind === 'ability' && current0.entry === t.entry : current0.kind === 'object' && current0.id === t.object));
        if (answer) {__u[1568]=1;
            if (node.change && answer.targets && sameAs(answer.targets.flat()[0])) throw new RulesError('Choose a different target.');
            if (answer.targets) {__u[1569]=1;
                if (answer.targets.some((list)=>list.some((t)=>t.kind === 'ability' && t.entry === id || t.kind === 'object' && t.object === id))) throw new RulesError('A spell or ability can’t target itself.');
                sameNumber(entry.targets, answer.targets);
                entry.targets = targetingAs(entry.kind === 'ability', ()=>chooseTargets(g, entry.controller, entry.program.specs, answer.targets, source, entry.x ?? 0));
                announceTargets(entry, ctx.events);
            }
            return true;
        }
        const current = entry.targets.map((list)=>list.map((t)=>t.kind === 'player' || t.kind === 'ability' ? t : {
                    kind: 'object',
                    object: t.id
                }));
        if (!current.flat().length) return true;
        const prompts = asMany(targetingAs(entry.kind === 'ability', ()=>targetPrompts(g, entry.controller, entry.program.specs, source)), current).map((p)=>({
                ...p,
                candidates: p.candidates.filter((t)=>!(t.kind === 'ability' && t.entry === id) && !(t.kind === 'object' && t.object === id))
            }));
        const text = entry.kind === 'spell' ? nameOf(g, g.objects[entry.object]) : `${entry.sourceName}: ${entry.text}`;
        if (node.change) {__u[1570]=1;
            const others = prompts[0]?.candidates.filter((t)=>!sameAs(t)) ?? [];
            if (prompts.length !== 1 || !others.length) return true;
            prompts[0] = {
                ...prompts[0],
                candidates: others
            };
        }
        return {
            ask: {
                kind: 'copy_targets',
                player: ctx.controller,
                object: id,
                ...entry.kind === 'ability' ? {
                    ability: true
                } : {},
                sourceName: sourceName(ctx),
                text,
                prompts,
                current,
                ...node.change ? {
                    mustChange: true
                } : {}
            }
        };
    },
    manifest (node, ctx) {__u[1571]=1;
        const g = ctx.g;
        ensureFaceDownDefs(g);
        const manifester = node.who ? refPlayers(ctx, node.who)[0] : ctx.controller;
        if (!manifester) return true;
        let chosen;
        let rest = [];
        if (node.dread) {__u[1572]=1;
            const memo = ctx.memo;
            const looked = (memo.looked ??= zoneList(g, 'library', manifester).slice(0, 2)).filter((id)=>g.objects[id]?.zone === 'library');
            const answer = answerOf(ctx, 'choose_objects');
            if (looked.length < 2) chosen = looked;
            else if (!answer) return {
                ask: {
                    kind: 'choose_objects',
                    player: manifester,
                    candidates: looked,
                    min: 1,
                    max: 1,
                    text: 'Choose a card to manifest (the other goes into your graveyard).',
                    seen: looked
                }
            };
            else {__u[1573]=1;
                if (answer.objects.length !== 1 || !looked.includes(answer.objects[0])) throw new RulesError('Choose one of those two cards.');
                chosen = answer.objects;
            }
            rest = looked.filter((id)=>!chosen.includes(id));
        } else chosen = zoneList(g, 'library', manifester).slice(0, amountOf(ctx, node.amount ?? 1));
        const made = [];
        for (const id of chosen){__u[1574]=1;
            moveObject(g, id, 'battlefield', ctx.events, {
                controller: manifester,
                faceDown: node.cloak ? 'cloak' : 'manifest'
            });
            if (g.objects[id]?.zone === 'battlefield') made.push({
                id,
                zcc: g.objects[id].zcc
            });
        }
        for (const id of rest)moveObject(g, id, 'graveyard', ctx.events);
        if (ctx.resolution) ctx.resolution.created = made;
        return true;
    },
    hideaway (node, ctx) {__u[1575]=1;
        const g = ctx.g;
        const memo = ctx.memo;
        const looked = (memo.looked ??= zoneList(g, 'library', ctx.controller).slice(0, amountOf(ctx, node.amount))).filter((id)=>g.objects[id]?.zone === 'library');
        if (!looked.length) return true;
        let chosen = looked[0];
        if (looked.length > 1) {__u[1576]=1;
            const answer = answerOf(ctx, 'choose_objects');
            if (!answer) return {
                ask: {
                    kind: 'choose_objects',
                    player: ctx.controller,
                    candidates: looked,
                    min: 1,
                    max: 1,
                    text: `Choose a card to exile face down (hideaway). The rest go on the bottom of your library in a random order.`,
                    seen: looked
                }
            };
            if (answer.objects.length !== 1 || !looked.includes(answer.objects[0])) throw new RulesError('Choose one of those cards.');
            chosen = answer.objects[0];
        }
        moveObject(g, chosen, 'exile', ctx.events);
        const o = g.objects[chosen];
        exiledFaceDown(g, chosen, ctx.controller, ctx.events);
        const src = ctx.source;
        if (src && src.id !== chosen) o.exiledBy = {
            id: src.id,
            zcc: battlefieldZcc(g, src)
        };
        const rest = looked.filter((id)=>id !== chosen && g.objects[id].zone === 'library');
        shuffleInPlace(g, rest);
        for (const id of rest)moveObject(g, id, 'library', ctx.events, {
            position: 'bottom'
        });
        return true;
    },
    play_free (node, ctx) {__u[1577]=1;
        const g = ctx.g;
        const o = refObjects(ctx, ref(node, 'what'))[0];
        if (!o || o.zone === 'stack' || o.zone === 'battlefield') return true;
        if (castableCard(g, o)) return offerFreeCast(ctx, o.id) ?? true;
        const ps = g.players[ctx.controller];
        if (g.active !== ctx.controller || ps.landsPlayedThisTurn >= landsAllowed(g, ctx.controller)) return true;
        const answer = answerOf(ctx, 'may');
        if (!answer) return {
            ask: {
                kind: 'may',
                player: ctx.controller,
                text: `Play ${nameOf(g, o)}?`,
                sourceName: sourceName(ctx)
            }
        };
        if (!answer.yes) return true;
        ps.landsPlayedThisTurn++;
        const from = o.zone;
        moveObject(g, o.id, 'battlefield', ctx.events, {
            controller: ctx.controller
        });
        ctx.events.push({
            type: 'land_played',
            player: ctx.controller,
            object: o.id,
            from
        });
        return true;
    },
    repeat_may (node, ctx) {__u[1578]=1;
        const effects = node.effects;
        const again = {
            type: 'repeat_may',
            effects,
            ask: true
        };
        if (!node.ask) return {
            expand: [
                ...plainCopy(effects),
                again
            ]
        };
        const answer = answerOf(ctx, 'may');
        if (!answer) return {
            ask: {
                kind: 'may',
                player: ctx.controller,
                text: 'Repeat the process?',
                sourceName: sourceName(ctx)
            }
        };
        if (answer.yes && ctx.resolution) delete ctx.resolution.lkiThisWay;
        return answer.yes ? {
            expand: [
                ...plainCopy(effects),
                again
            ]
        } : true;
    },
    name_and_dig (node, ctx) {__u[1579]=1;
        const g = ctx.g;
        const answer = answerOf(ctx, 'choose_option');
        const other = 'Another card name (none of the cards in this game)';
        if (!answer) {__u[1580]=1;
            const names = new Set();
            for (const def of Object.values(g.cards)){__u[1581]=1;
                const face = def.faces[0];
                if (!face || def.layout === 'token') continue;
                names.add(def.faces.length > 1 && (def.layout === 'split' || def.layout === 'adventure') ? def.name : face.name);
            }
            return {
                ask: {
                    kind: 'choose_option',
                    player: ctx.controller,
                    options: [
                        ...[
                            ...names
                        ].sort(),
                        other
                    ],
                    text: 'Choose a card name.',
                    sourceName: sourceName(ctx)
                }
            };
        }
        const name = answer.choice;
        const library = zoneList(g, 'library', ctx.controller);
        for (const id of library.slice(0, Number(node.exileFirst ?? 0)))moveObject(g, id, 'exile', ctx.events);
        const revealed = [];
        let found = null;
        for (const id of [
            ...zoneList(g, 'library', ctx.controller)
        ]){__u[1582]=1;
            revealed.push(id);
            const def = g.cards[g.objects[id].card];
            if (name !== other && (def.name === name || def.faces.some((f)=>f.name === name))) {__u[1583]=1;
                found = id;
                break;
            }
        }
        ctx.events.push({
            type: 'revealed',
            player: ctx.controller,
            objects: [
                ...revealed
            ]
        });
        for (const id of revealed)moveObject(g, id, id === found ? 'hand' : 'exile', ctx.events);
        return true;
    },
    tainted_pact (_node, ctx) {__u[1584]=1;
        const g = ctx.g;
        const memo = ctx.memo;
        memo.names ??= [];
        let answer = answerOf(ctx, 'may');
        for(;;){__u[1585]=1;
            if (memo.current) {__u[1586]=1;
                if (!answer) return {
                    ask: {
                        kind: 'may',
                        player: ctx.controller,
                        text: `Put ${nameOf(g, g.objects[memo.current])} into your hand?`,
                        sourceName: sourceName(ctx)
                    }
                };
                const take = answer.yes;
                answer = null;
                if (take) {__u[1587]=1;
                    moveObject(g, memo.current, 'hand', ctx.events);
                    return true;
                }
                delete memo.current;
            }
            const top = zoneList(g, 'library', ctx.controller)[0];
            if (!top) return true;
            moveObject(g, top, 'exile', ctx.events);
            const name = nameOf(g, g.objects[top]);
            if (memo.names.includes(name)) return true;
            memo.names.push(name);
            memo.current = top;
        }
    },
    look_sort (node, ctx) {__u[1588]=1;
        const g = ctx.g;
        const memo = ctx.memo;
        const looked = (memo.looked ??= zoneList(g, 'library', ctx.controller).slice(0, amountOf(ctx, node.amount))).filter((id)=>g.objects[id]?.zone === 'library');
        const slots = node.slots;
        let answer = answerOf(ctx, 'choose_objects');
        for(let i = memo.slot ?? 0; i < slots.length; i++){__u[1589]=1;
            const left = looked.filter((id)=>g.objects[id].zone === 'library' && !(memo.done ?? []).includes(id));
            if (!left.length) break;
            let id = left[0];
            if (left.length > 1) {__u[1590]=1;
                if (!answer) {__u[1591]=1;
                    memo.slot = i;
                    const where = slots[i] === 'hand' ? 'into your hand' : slots[i] === 'bottom' ? 'on the bottom of your library' : slots[i] === 'top' ? 'on top of your library' : slots[i] === 'graveyard' ? 'into your graveyard' : 'into exile (you may play it this turn)';
                    return {
                        ask: {
                            kind: 'choose_objects',
                            player: ctx.controller,
                            candidates: left,
                            min: 1,
                            max: 1,
                            text: `Choose a card to put ${where}.`,
                            seen: left
                        }
                    };
                }
                if (answer.objects.length !== 1 || !left.includes(answer.objects[0])) throw new RulesError('Choose one of those cards.');
                id = answer.objects[0];
                answer = null;
            }
            (memo.done ??= []).push(id);
            if (slots[i] === 'hand') moveObject(g, id, 'hand', ctx.events);
            else if (slots[i] === 'bottom') moveObject(g, id, 'library', ctx.events, {
                position: 'bottom'
            });
            else if (slots[i] === 'graveyard') moveObject(g, id, 'graveyard', ctx.events);
            else if (slots[i] === 'top') {__u[1592]=1;
                const lib = g.zones.library[ctx.controller];
                lib.splice(lib.indexOf(id), 1);
                lib.unshift(id);
            } else {__u[1593]=1;
                moveObject(g, id, 'exile', ctx.events);
                const o = g.objects[id];
                (g.mayPlay ??= []).push({
                    object: {
                        id,
                        zcc: o.zcc
                    },
                    player: ctx.controller,
                    mode: 'play',
                    lastTurn: g.turn
                });
            }
            memo.slot = i + 1;
        }
        return true;
    },
    cast_copy_of (node, ctx) {__u[1594]=1;
        const g = ctx.g;
        const all = refObjects(ctx, ref(node, 'what')).filter((x)=>castableCard(g, x));
        const memo = ctx.memo;
        if (all.length > 1 || memo.order) {__u[1595]=1;
            if (!memo.order) {__u[1596]=1;
                const answer = answerOf(ctx, 'choose_objects');
                const candidates = all.map((x)=>x.id);
                if (!answer) return {
                    ask: {
                        kind: 'choose_objects',
                        player: ctx.controller,
                        candidates,
                        min: 0,
                        max: candidates.length,
                        ordered: true,
                        text: 'Choose the cards to copy, in the order you cast the copies.'
                    }
                };
                if (new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id)=>candidates.includes(id))) throw new RulesError('Choose among those cards.');
                memo.order = answer.objects;
                memo.i = 0;
            }
            let answer = answerOf(ctx, 'cast_free');
            for(let i = memo.i ?? 0; i < memo.order.length; i++){__u[1597]=1;
                const card = g.objects[memo.order[i]];
                if (!card) continue;
                if (!answer) {__u[1598]=1;
                    memo.i = i;
                    return {
                        ask: {
                            kind: 'cast_free',
                            player: ctx.controller,
                            object: card.id,
                            sourceName: sourceName(ctx),
                            text: `Copy ${nameOf(g, card)} and cast the copy without paying its mana cost?`
                        }
                    };
                }
                if (answer.cast) {__u[1599]=1;
                    const id = `o${g.nextId++}`;
                    g.objects[id] = {
                        id,
                        card: card.card,
                        owner: ctx.controller,
                        controller: ctx.controller,
                        zone: card.zone,
                        zcc: 0,
                        face: card.face,
                        tapped: false,
                        sick: false,
                        damage: 0,
                        counters: {},
                        timestamp: ++g.clock,
                        spellCopy: true
                    };
                    noteFleeting(g, g.objects[id]);
                    zoneList(g, card.zone, ctx.controller).push(id);
                    castDuringResolution(g, ctx.controller, id, answer, ctx.events, {});
                }
                answer = null;
                memo.i = i + 1;
            }
            return true;
        }
        const [o] = all;
        if (!o) return true;
        const answer = answerOf(ctx, 'cast_free');
        if (!answer) return {
            ask: {
                kind: 'cast_free',
                player: ctx.controller,
                object: o.id,
                sourceName: sourceName(ctx),
                text: `Copy ${nameOf(g, o)} and cast the copy without paying its mana cost?`
            }
        };
        if (!answer.cast) return true;
        const id = `o${g.nextId++}`;
        g.objects[id] = {
            id,
            card: o.card,
            owner: ctx.controller,
            controller: ctx.controller,
            zone: o.zone,
            zcc: 0,
            face: o.face,
            tapped: false,
            sick: false,
            damage: 0,
            counters: {},
            timestamp: ++g.clock,
            spellCopy: true
        };
        noteFleeting(g, g.objects[id]);
        zoneList(g, o.zone, ctx.controller).push(id);
        castDuringResolution(g, ctx.controller, id, answer, ctx.events, {});
        return true;
    },
    cast_among_free (node, ctx) {__u[1600]=1;
        const g = ctx.g;
        const memo = ctx.memo;
        if (!memo.order) {__u[1601]=1;
            const candidates = refObjects(ctx, ref(node, 'what')).filter((o)=>[
                    'exile',
                    'graveyard',
                    'hand'
                ].includes(o.zone) && o.id !== ctx.source?.id && castableCard(g, o) && (node.totalMV === undefined || manaValueOf(g, o) <= amountOf(ctx, node.totalMV))).map((o)=>o.id);
            if (!candidates.length) return true;
            const max = node.amount !== undefined ? Math.min(amountOf(ctx, node.amount), candidates.length) : candidates.length;
            const total = node.totalMV !== undefined ? totalMVLimit(ctx, node.totalMV, candidates) : undefined;
            const answer = answerOf(ctx, 'choose_objects');
            if (answer && (answer.objects.length > max || total && answer.objects.reduce((n, id)=>n + (total.of[id] ?? 0), 0) > total.max)) throw new RulesError(total ? `Choose up to ${max} with total mana value ${total.max} or less.` : `Choose up to ${max}.`);
            if (!answer) return {
                ask: {
                    kind: 'choose_objects',
                    player: ctx.controller,
                    candidates,
                    min: 0,
                    max,
                    ...total ? {
                        totalMV: total
                    } : {},
                    ordered: true,
                    text: 'Choose the spells to cast without paying their mana costs, in the order you cast them.'
                }
            };
            if (new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id)=>candidates.includes(id))) throw new RulesError('Choose among those cards.');
            memo.order = answer.objects;
            memo.i = 0;
        }
        let answer = answerOf(ctx, 'cast_free');
        for(let i = memo.i ?? 0; i < memo.order.length; i++){__u[1602]=1;
            const o = g.objects[memo.order[i]];
            if (![
                'exile',
                'graveyard',
                'hand'
            ].includes(o.zone)) continue;
            if (!answer) {__u[1603]=1;
                memo.i = i;
                return {
                    ask: {
                        kind: 'cast_free',
                        player: ctx.controller,
                        object: o.id,
                        sourceName: sourceName(ctx),
                        text: `Cast ${nameOf(g, o)} without paying its mana cost?`
                    }
                };
            }
            if (answer.cast) castDuringResolution(g, ctx.controller, o.id, answer, ctx.events, node.exileOnLeave ? {
                exileOnLeave: true
            } : {});
            answer = null;
            memo.i = i + 1;
        }
        return true;
    },
    return_chosen (node, ctx) {__u[1604]=1;
        const g = ctx.g;
        const filter = bindFilter(ctx, node.filter ?? {});
        const notMoved = node.notMoved ? new Set(movedThisWay(ctx, {
            how: String(node.notMoved)
        }).map((m)=>m.id)) : null;
        const pool = node.fromExile ? g.zones.exile.filter((id)=>g.objects[id].owner === ctx.controller && !g.objects[id].faceDown) : node.anyGraveyard ? g.order.flatMap((p)=>zoneList(g, 'graveyard', p)) : zoneList(g, 'graveyard', ctx.controller);
        const candidates = pool.filter((id)=>!notMoved?.has(id) && matchesFilter(g, g.objects[id], filter, {
                controller: ctx.controller,
                source: ctx.source ?? null,
                anyZone: true
            }));
        if (!candidates.length) return Array.isArray(node.cant) ? {
            expand: plainCopy(node.cant)
        } : true;
        const max = Math.min(node.amount === 'all' ? candidates.length : amountOf(ctx, node.amount ?? 1), candidates.length);
        const min = node.optional ? 0 : max;
        const total = node.totalMV !== undefined ? totalMVLimit(ctx, node.totalMV, candidates) : undefined;
        const where = node.to === 'hand' ? 'to your hand' : node.to === 'exile' ? 'into exile' : 'to the battlefield';
        let chosen;
        if (candidates.length === max && min === max && !total) chosen = candidates;
        else if (node.random) {__u[1605]=1;
            const pool = [
                ...candidates
            ];
            shuffleInPlace(g, pool);
            chosen = pool.slice(0, max);
        } else {__u[1606]=1;
            const answer = answerOf(ctx, 'choose_objects');
            if (!answer) return {
                ask: {
                    kind: 'choose_objects',
                    player: ctx.controller,
                    candidates,
                    min,
                    max,
                    text: `Choose ${min === max ? max : `up to ${max}`} card(s) ${node.fromExile ? 'you own in exile' : `in ${node.anyGraveyard ? 'a' : 'your'} graveyard`}${node.distinctNames ? ' with different names' : ''}${total ? ` with total mana value ${total.max} or less` : ''} to ${node.to === 'exile' ? 'exile' : `return ${where}`}.`,
                    ...total ? {
                        totalMV: total
                    } : {},
                    ...node.distinctNames ? {
                        distinctNames: true
                    } : {}
                }
            };
            if (answer.objects.length < min || answer.objects.length > max || new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id)=>candidates.includes(id))) {__u[1607]=1;
                throw new RulesError(`Choose ${min === max ? max : `up to ${max}`} of those cards.`);
            }
            if (total && answer.objects.reduce((n, id)=>n + total.of[id], 0) > total.max) throw new RulesError(`Their total mana value must be ${total.max} or less.`);
            if (node.distinctNames && new Set(answer.objects.map((id)=>nameOf(g, g.objects[id]))).size !== answer.objects.length) throw new RulesError('The cards must have different names.');
            chosen = answer.objects;
        }
        const moved = [];
        for (const id of chosen){__u[1608]=1;
            if (node.to === 'hand' || node.to === 'exile') moveObject(g, id, node.to, ctx.events);
            else moveObject(g, id, 'battlefield', ctx.events, {
                controller: ctx.controller,
                ...node.tapped ? {
                    tapped: true
                } : {},
                ...node.counters ? {
                    counters: node.counters
                } : {}
            });
            moved.push({
                id,
                zcc: g.objects[id].zcc
            });
        }
        if (ctx.resolution) ctx.resolution.created = moved;
        return true;
    },
    grant_rebound (node, ctx) {__u[1609]=1;
        for (const o of refObjects(ctx, ref(node, 'what')))if (o.zone === 'stack') o.reboundGranted = o.zcc;
        return true;
    },
    grant_play (node, ctx) {__u[1610]=1;
        const g = ctx.g;
        const lastTurn = node.until === 'exiled' ? Number.MAX_SAFE_INTEGER : node.until === 'next_turn' ? lastTurnOf(g, ctx.controller, 'next_turn') : g.turn;
        const filter = node.filter;
        const who = node.who;
        for (const o of refObjects(ctx, ref(node, 'what'))){__u[1611]=1;
            if (o.zone === 'battlefield' || o.zone === 'stack') continue;
            if (node.until === 'exiled' && o.zone !== 'exile') continue;
            if (filter && !matchesFilter(g, o, filter, {
                controller: ctx.controller,
                source: ctx.source ?? null,
                anyZone: true
            })) continue;
            const player = !who ? ctx.controller : who.ref === 'owner_of' ? o.owner : refPlayers(ctx, who)[0];
            if (!player) continue;
            (g.mayPlay ??= []).push({
                object: {
                    id: o.id,
                    zcc: o.zcc
                },
                player,
                ...node.generic && !(node.each === 'opponents' && player === ctx.controller) ? {
                    more: node.generic
                } : {},
                mode: node.mode === 'play' ? 'play' : 'cast',
                lastTurn,
                ...node.anyColor ? {
                    anyColor: node.anyColor === 'type' ? 'type' : true
                } : {},
                ...node.exileOnLeave ? {
                    exileOnLeave: true
                } : {},
                ...node.free ? {
                    free: true
                } : {}
            });
        }
        return true;
    },
    grant_graveyard_cast (node, ctx) {__u[1612]=1;
        const g = ctx.g;
        const grants = (g.graveyardGrants ?? []).filter((p)=>p.turn === g.turn);
        grants.push({
            player: ctx.controller,
            filter: {
                ...node.filter,
                zone: 'graveyard'
            },
            turn: g.turn,
            key: `grant:${g.turn}:${grants.length}:${ctx.source?.id ?? ''}`
        });
        g.graveyardGrants = grants;
        return true;
    },
    put_from_milled (node, ctx) {__u[1613]=1;
        const g = ctx.g;
        const filter = node.filter;
        const each = node.each;
        const fctx = {
            controller: ctx.controller,
            source: ctx.source ?? null,
            anyZone: true
        };
        const fits = (id, f)=>matchesFilter(g, g.objects[id], f, fctx);
        const assignable = (ids, used = [])=>!ids.length || (each ?? []).some((f, i)=>!used[i] && fits(ids[0], f) && assignable(ids.slice(1), Object.assign([
                    ...used
                ], {
                    [i]: true
                })));
        const candidates = movedThisWay(ctx, {
            how: 'milled'
        }).map((m)=>m.id).filter((id)=>g.objects[id]?.zone === 'graveyard' && (each ? each.some((f)=>fits(id, f)) : fits(id, filter)));
        if (!candidates.length) return Array.isArray(node.cant) ? {
            expand: plainCopy(node.cant)
        } : true;
        const max = Math.min(amountOf(ctx, node.amount), candidates.length);
        const min = node.optional ? 0 : max;
        const where = node.to === 'hand' ? 'into your hand' : 'onto the battlefield';
        let chosen = min === max && max === candidates.length && !each ? [
            ...candidates
        ] : null;
        if (!chosen) {__u[1614]=1;
            const answer = answerOf(ctx, 'choose_objects');
            const kinds = each ? Object.fromEntries(candidates.map((id)=>[
                    id,
                    each.flatMap((f, i)=>fits(id, f) ? [
                            i
                        ] : [])
                ])) : undefined;
            if (!answer) return {
                ask: {
                    kind: 'choose_objects',
                    player: ctx.controller,
                    candidates,
                    min,
                    max,
                    text: `Choose ${min === max ? max : `up to ${max}`} of the milled cards to put ${where}.`,
                    seen: candidates,
                    ...kinds ? {
                        kinds
                    } : {}
                }
            };
            if (answer.objects.length < min || answer.objects.length > max || new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id)=>candidates.includes(id))) {__u[1615]=1;
                throw new RulesError(`Choose ${min === max ? max : `up to ${max}`} of those cards.`);
            }
            if (each && !assignable(answer.objects)) throw new RulesError('Choose at most one card of each kind.');
            chosen = answer.objects;
        }
        const moved = [];
        for (const id of chosen){__u[1616]=1;
            if (node.to === 'hand') moveObject(g, id, 'hand', ctx.events);
            else moveObject(g, id, 'battlefield', ctx.events, {
                controller: ctx.controller,
                ...node.tapped ? {
                    tapped: true
                } : {}
            });
            moved.push({
                id,
                zcc: g.objects[id].zcc
            });
        }
        if (ctx.resolution) ctx.resolution.created = moved;
        return true;
    },
    play_exiled (node, ctx) {__u[1617]=1;
        const g = ctx.g;
        const filter = node.filter;
        const candidates = g.zones.exile.filter((id)=>matchesFilter(g, g.objects[id], filter, {
                controller: ctx.controller,
                source: ctx.source ?? null,
                anyZone: true
            }));
        if (!candidates.length) return true;
        let chosen = candidates[0];
        if (candidates.length > 1) {__u[1618]=1;
            const answer = answerOf(ctx, 'choose_objects');
            if (!answer) return {
                ask: {
                    kind: 'choose_objects',
                    player: ctx.controller,
                    candidates,
                    min: 1,
                    max: 1,
                    text: 'Choose an exiled card. You may play it this turn without paying its mana cost.'
                }
            };
            if (answer.objects.length !== 1 || !candidates.includes(answer.objects[0])) throw new RulesError('Choose one of those cards.');
            chosen = answer.objects[0];
        }
        const o = g.objects[chosen];
        (g.mayPlay ??= []).push({
            object: {
                id: o.id,
                zcc: o.zcc
            },
            player: ctx.controller,
            mode: 'play',
            lastTurn: g.turn,
            ...node.free ? {
                free: true
            } : {}
        });
        return true;
    },
    cast_free (node, ctx) {__u[1619]=1;
        const o = refObjects(ctx, ref(node, 'what'))[0];
        if (!o || o.zone === 'stack' || o.zone === 'battlefield' || !castableCard(ctx.g, o)) return true;
        if (node.maxMV !== undefined && manaValueOf(ctx.g, o) > Number(node.maxMV)) return true;
        if (node.exileOnLeave) ctx.memo.exileOnLeave = true;
        const asked = offerFreeCast(ctx, o.id);
        if (asked) return asked;
        if (ctx.memo.castFree && ctx.resolution) ctx.resolution.found = {
            ...ctx.resolution.found,
            [o.id]: ctx.g.objects[o.id].zcc
        };
        return true;
    },
    wheel (node, ctx) {__u[1620]=1;
        const g = ctx.g;
        const memo = ctx.memo;
        memo.players ??= refPlayers(ctx, ref(node, 'who'));
        memo.counts ??= [];
        let answer = answerOf(ctx, 'choose_objects');
        for(let i = memo.i ?? 0; i < memo.players.length; i++){__u[1621]=1;
            const p = memo.players[i];
            const hand = [
                ...zoneList(g, 'hand', p)
            ];
            let chosen;
            if (node.mode === 'all' && node.ordered && hand.length > 1) {__u[1622]=1;
                if (!answer) {__u[1623]=1;
                    memo.i = i;
                    return {
                        ask: {
                            kind: 'choose_objects',
                            player: p,
                            candidates: hand,
                            min: hand.length,
                            max: hand.length,
                            text: 'Put the cards in your hand on the bottom of your library in the order you choose (the first goes on the bottom first).'
                        }
                    };
                }
                chosen = answer.objects;
                if (chosen.length !== hand.length || new Set(chosen).size !== chosen.length || !chosen.every((id)=>hand.includes(id))) throw new RulesError('Choose every card in your hand, in order.');
                answer = null;
            } else if (node.mode === 'all') chosen = hand;
            else {__u[1624]=1;
                const max = node.mode === 'up_to' ? Math.min(Number(node.upTo), hand.length) : hand.length;
                if (!answer) {__u[1625]=1;
                    memo.i = i;
                    if (!max) {__u[1626]=1;
                        memo.counts.push(0);
                        continue;
                    }
                    return {
                        ask: {
                            kind: 'choose_objects',
                            player: p,
                            candidates: hand,
                            min: 0,
                            max,
                            text: `${node.to === 'bottom' ? 'Put' : node.to === 'shuffle' ? 'Shuffle' : 'Discard'} ${node.mode === 'up_to' ? `up to ${max}` : 'any number of'} cards${node.to === 'bottom' ? ' on the bottom of your library' : node.to === 'shuffle' ? ' into your library' : ''}, then draw that many.`
                        }
                    };
                }
                chosen = answer.objects;
                if (chosen.length > max || new Set(chosen).size !== chosen.length || !chosen.every((id)=>hand.includes(id))) throw new RulesError(`Choose up to ${max} cards in your hand.`);
                answer = null;
            }
            for (const id of chosen){__u[1627]=1;
                if (node.to === 'bottom') moveObject(g, id, 'library', ctx.events, {
                    position: 'bottom'
                });
                else if (node.to === 'shuffle') moveObject(g, id, 'library', ctx.events);
                else discardCard(g, id, ctx.events);
            }
            if (node.to === 'shuffle') {__u[1628]=1;
                shuffleInPlace(g, zoneList(g, 'library', p));
                ctx.events.push({
                    type: 'shuffled',
                    player: p
                });
            }
            memo.counts.push(chosen.length);
            memo.i = i + 1;
        }
        const delta = Number(node.delta ?? 0);
        return {
            expand: memo.players.flatMap((p, i)=>memo.counts[i] + delta > 0 ? [
                    {
                        type: 'draw',
                        amount: memo.counts[i] + delta,
                        who: {
                            ref: 'you'
                        },
                        asPlayer: p
                    }
                ] : [])
        };
    },
    spell_enter_counters (node, ctx) {__u[1230]=1;
        for (const o of refObjects(ctx, ref(node, 'what'))){__u[1629]=1;
            if (o.zone !== 'stack' || !o.cast) continue;
            const k = String(node.counter);
            o.cast.enterCounters = {
                ...o.cast.enterCounters ?? {},
                [k]: (o.cast.enterCounters?.[k] ?? 0) + amountOf(ctx, node.amount ?? 1)
            };
        }
        return true;
    },
    reveal_top_card (node, ctx) {__u[1630]=1;
        const g = ctx.g;
        const top = zoneList(g, 'library', ctx.controller)[0];
        if (!top) return true;
        ctx.events.push({
            type: 'revealed',
            player: ctx.controller,
            objects: [
                top
            ]
        });
        if (ctx.resolution) ctx.resolution.chosenObject = {
            id: top,
            zcc: g.objects[top].zcc
        };
        return true;
    },
    reveal_top (node, ctx) {__u[1631]=1;
        const g = ctx.g;
        const top = zoneList(g, 'library', ctx.controller)[0];
        if (!top) return true;
        const o = g.objects[top];
        const mv = manaValueOf(g, o);
        ctx.events.push({
            type: 'revealed',
            player: ctx.controller,
            objects: [
                top
            ]
        });
        moveObject(g, top, 'hand', ctx.events);
        if (ctx.resolution) ctx.resolution.created = [
            {
                id: top,
                zcc: o.zcc
            }
        ];
        if (!node.life || mv <= 0) return true;
        return {
            expand: [
                {
                    type: node.life === 'gain' ? 'gain_life' : 'lose_life',
                    amount: mv,
                    who: {
                        ref: 'you'
                    }
                }
            ]
        };
    },
    cast_from_hand (node, ctx) {__u[1632]=1;
        const g = ctx.g;
        const filter = liveFilter(ctx, {
            ...node.filter ?? {},
            zone: 'hand'
        });
        let picked = ctx.memo.picked;
        if (!picked) {__u[1633]=1;
            const candidates = zoneList(g, 'hand', ctx.controller).filter((id)=>castableCard(g, g.objects[id]) && matchesFilter(g, g.objects[id], filter, {
                    controller: ctx.controller,
                    source: ctx.source ?? null
                }));
            if (!candidates.length) return true;
            const answer = answerOf(ctx, 'choose_objects');
            if (!answer) return {
                ask: {
                    kind: 'choose_objects',
                    player: ctx.controller,
                    candidates,
                    min: 0,
                    max: 1,
                    text: 'Choose a card to cast without paying its mana cost (or none).'
                }
            };
            const id = answer.objects[0];
            if (answer.objects.length > 1 || id !== undefined && !candidates.includes(id)) throw new RulesError('Choose one of those cards, or none.');
            if (id === undefined) return true;
            ctx.memo.picked = picked = id;
            return offerFreeCast(ctx, picked) ?? true;
        }
        return offerFreeCast(ctx, picked) ?? true;
    },
    suspend_tick (node, ctx) {__u[1634]=1;
        const o = refObjects(ctx, {
            ref: 'self'
        })[0];
        if (!o || o.zone !== 'exile') return true;
        if (!ctx.memo.ticked) {__u[1635]=1;
            ctx.memo.ticked = true;
            const n = o.counters.time ?? 0;
            if (n <= 0) return true;
            o.counters.time = n - 1;
            ctx.events.push({
                type: 'counters',
                object: o.id,
                counter: 'time',
                delta: -1
            });
            if (n - 1 > 0) return true;
        }
        if (!castableCard(ctx.g, o)) return true;
        const answer = answerOf(ctx, 'cast_free');
        if (!answer) return {
            ask: {
                kind: 'cast_free',
                player: ctx.controller,
                object: o.id,
                sourceName: sourceName(ctx),
                text: `Cast ${nameOf(ctx.g, o)} without paying its mana cost?`
            }
        };
        if (answer.cast) castDuringResolution(ctx.g, ctx.controller, o.id, answer, ctx.events, {
            suspended: true
        });
        return true;
    },
    madness_cast (node, ctx) {__u[1636]=1;
        const o = refObjects(ctx, {
            ref: 'self'
        })[0];
        if (!o || o.zone !== 'exile') return true;
        const answer = answerOf(ctx, 'cast_free');
        if (!answer) return {
            ask: {
                kind: 'cast_free',
                player: ctx.controller,
                object: o.id,
                sourceName: sourceName(ctx),
                text: `Cast ${nameOf(ctx.g, o)} for its madness cost?`
            }
        };
        if (answer.cast) castDuringResolution(ctx.g, ctx.controller, o.id, answer, ctx.events, {
            alt: 'madness'
        });
        else moveObject(ctx.g, o.id, 'graveyard', ctx.events);
        return true;
    },
    reanimate_attach (node, ctx) {__u[1637]=1;
        const g = ctx.g;
        const aura = ctx.source;
        if (!aura || aura.zone !== 'battlefield' || ctx.sourceZcc !== undefined && aura.zcc !== ctx.sourceZcc) return true;
        const target = node.what ? refObjects(ctx, ref(node, 'what'))[0] : undefined;
        if (node.what && !target) return true;
        const r = target ? {
            id: target.id,
            zcc: target.zcc
        } : aura.attachedTo;
        if (node.becomeAura) aura.becameAura = true;
        const card = r ? g.objects[r.id] : undefined;
        if (!card || card.zcc !== r.zcc || card.zone !== 'graveyard') return true;
        moveObject(g, card.id, 'battlefield', ctx.events, {
            controller: ctx.controller,
            ...node.tapped ? {
                tapped: true
            } : {}
        });
        const back = g.objects[card.id];
        if (back.zone !== 'battlefield') return true;
        (g.reanimated ??= []).push({
            aura: {
                id: aura.id,
                zcc: aura.zcc
            },
            creature: {
                id: back.id,
                zcc: back.zcc
            }
        });
        aura.attachedTo = {
            id: back.id,
            zcc: back.zcc
        };
        aura.timestamp = ++g.clock;
        ctx.events.push({
            type: 'attached',
            object: aura.id,
            to: back.id
        });
        return true;
    },
    sacrifice_linked (_node, ctx) {__u[1638]=1;
        const g = ctx.g;
        const src = ctx.source;
        if (!src) return true;
        const zcc = ctx.sourceZcc ?? src.zcc;
        const link = g.reanimated?.find((l)=>l.aura.id === src.id && (l.aura.zcc === zcc || l.aura.zcc === zcc - 1));
        if (!link) return true;
        g.reanimated = g.reanimated.filter((l)=>l !== link);
        const o = g.objects[link.creature.id];
        if (o && o.zone === 'battlefield' && o.zcc === link.creature.zcc) sacrifice(g, o, o.controller, ctx.events);
        return true;
    },
    cast_paid (node, ctx) {__u[1639]=1;
        const o = refObjects(ctx, ref(node, 'what'))[0];
        const otherwise = {
            expand: node.else ?? []
        };
        if (!o || !castableCard(ctx.g, o)) return otherwise;
        const answer = answerOf(ctx, 'cast_free');
        if (!answer) return {
            ask: {
                kind: 'cast_free',
                player: ctx.controller,
                object: o.id,
                sourceName: sourceName(ctx),
                text: `Cast ${nameOf(ctx.g, o)}, paying its costs?`
            }
        };
        if (!answer.cast) return otherwise;
        castDuringResolution(ctx.g, ctx.controller, o.id, answer, ctx.events, {
            pay: true
        });
        return node.then ? {
            expand: node.then
        } : true;
    },
    ripple (node, ctx) {__u[1640]=1;
        const g = ctx.g;
        const memo = ctx.memo;
        if (!memo.revealed) {__u[1641]=1;
            const answer = answerOf(ctx, 'may');
            if (!answer) return {
                ask: {
                    kind: 'may',
                    player: ctx.controller,
                    text: `Reveal the top ${Number(node.n)} cards of your library (ripple)?`,
                    sourceName: sourceName(ctx)
                }
            };
            if (!answer.yes) return true;
            memo.revealed = zoneList(g, 'library', ctx.controller).slice(0, Number(node.n));
            memo.name = sourceName(ctx);
            memo.i = 0;
            if (memo.revealed.length) ctx.events.push({
                type: 'revealed',
                player: ctx.controller,
                objects: [
                    ...memo.revealed
                ]
            });
        }
        const inLibrary = (id)=>g.objects[id]?.zone === 'library';
        const same = memo.revealed.filter((id)=>nameOf(g, g.objects[id]) === memo.name && castableCard(g, g.objects[id]));
        let cast = answerOf(ctx, 'cast_free');
        for(let i = memo.i ?? 0; i < same.length; i++){__u[1642]=1;
            const id = same[i];
            if (!inLibrary(id)) continue;
            if (!cast) {__u[1643]=1;
                memo.i = i;
                return {
                    ask: {
                        kind: 'cast_free',
                        player: ctx.controller,
                        object: id,
                        sourceName: sourceName(ctx),
                        text: `Cast ${nameOf(g, g.objects[id])} without paying its mana cost (ripple)?`
                    }
                };
            }
            if (cast.cast) castDuringResolution(g, ctx.controller, id, cast, ctx.events, {});
            cast = null;
            memo.i = i + 1;
        }
        memo.i = same.length;
        const rest = memo.revealed.filter(inLibrary);
        if (rest.length < 2) {__u[1644]=1;
            for (const id of rest)moveObject(g, id, 'library', ctx.events, {
                position: 'bottom'
            });
            return true;
        }
        const order = memo.ordered ? answerOf(ctx, 'choose_objects') : null;
        if (!order) {__u[1645]=1;
            memo.ordered = true;
            return {
                ask: {
                    kind: 'choose_objects',
                    player: ctx.controller,
                    candidates: rest,
                    min: rest.length,
                    max: rest.length,
                    ordered: true,
                    text: 'Order these cards for the bottom of your library (first chosen goes on top of the others).'
                }
            };
        }
        if (order.objects.length !== rest.length || new Set(order.objects).size !== rest.length || !order.objects.every((id)=>rest.includes(id))) throw new RulesError('Order all of those cards.');
        for (const id of order.objects)moveObject(g, id, 'library', ctx.events, {
            position: 'bottom'
        });
        return true;
    },
    cascade (node, ctx) {__u[1646]=1;
        return revealUntilCast(ctx, (o, g)=>manaValueOf(g, o) < (ctx.source ? manaValueOf(g, ctx.source) : 0), 'bottom');
    },
    reveal_until (node, ctx) {__u[1647]=1;
        const g = ctx.g;
        const memo = ctx.memo;
        if (node.forEachMoved) {__u[1648]=1;
            const order = apnap(g);
            const players = movedThisWay(ctx, node.forEachMoved).map((m)=>m.controller).sort((a, b)=>order.indexOf(a) - order.indexOf(b));
            const { forEachMoved: _f, ...rest } = node;
            return {
                expand: players.map((p)=>({
                        ...plainCopy(rest),
                        asPlayer: p
                    }))
            };
        }
        const who = memo.who ??= node.who ? refPlayers(ctx, ref(node, 'who'))[0] : ctx.controller;
        if (!who) return true;
        if (who !== ctx.controller && !node.youCast) return effects.reveal_until(node, {
            ...ctx,
            controller: who
        });
        const owner = who;
        if (node.amount !== undefined) {__u[1649]=1;
            const filter = liveFilter(ctx, {
                ...node.filter ?? {},
                zone: 'library'
            });
            const n = amountOf(ctx, node.amount);
            const seen = [];
            const hits = [];
            for (const id of zoneList(g, 'library', owner)){__u[1650]=1;
                if (hits.length >= n) break;
                seen.push(id);
                if (matchesFilter(g, g.objects[id], filter, {
                    controller: ctx.controller,
                    source: ctx.source ?? null
                })) hits.push(id);
            }
            if (seen.length) ctx.events.push({
                type: 'revealed',
                player: owner,
                objects: seen
            });
            moveTogether(g, hits.map((id)=>({
                    id,
                    to: node.to,
                    ...node.to === 'battlefield' ? {
                        opts: {
                            controller: ctx.controller
                        }
                    } : {}
                })), ctx.events);
            if (ctx.resolution) ctx.resolution.created = hits.filter((id)=>g.objects[id].zone === node.to).map((id)=>({
                    id,
                    zcc: g.objects[id].zcc
                }));
            if (node.rest === 'shuffle') {__u[1651]=1;
                shuffleInPlace(g, zoneList(g, 'library', owner));
                ctx.events.push({
                    type: 'shuffled',
                    player: owner
                });
            }
            return true;
        }
        if (!memo.seen) {__u[1652]=1;
            const filter = liveFilter(ctx, {
                ...node.filter ?? {},
                zone: 'library'
            });
            const seen = [];
            let hit = null;
            for (const id of zoneList(g, 'library', owner)){__u[1653]=1;
                seen.push(id);
                if (matchesFilter(g, g.objects[id], filter, {
                    controller: ctx.controller,
                    source: ctx.source ?? null
                })) {__u[1654]=1;
                    hit = id;
                    break;
                }
            }
            memo.seen = seen;
            memo.hit = hit;
            if (node.exile) for (const id of seen)moveObject(g, id, 'exile', ctx.events);
            else if (seen.length) ctx.events.push({
                type: 'revealed',
                player: owner,
                objects: [
                    ...seen
                ]
            });
        }
        const hit = memo.hit;
        const where = (id)=>g.objects[id]?.zone;
        const from = node.exile ? 'exile' : 'library';
        if (hit && where(hit) === from && !memo.placed) {__u[1655]=1;
            const to = String(node.to);
            if (to === 'cast') {__u[1656]=1;
                if (ctx.memo.castFree === undefined) {__u[1657]=1;
                    const asked = castableCard(g, g.objects[hit]) ? offerFreeCast(ctx, hit) : null;
                    if (asked) return asked;
                }
            } else if (node.optional && ctx.memo.put === undefined) {__u[1658]=1;
                const answer = answerOf(ctx, 'may');
                if (!answer) return {
                    ask: {
                        kind: 'may',
                        player: ctx.controller,
                        text: `Put ${nameOf(g, g.objects[hit])} ${to === 'battlefield' ? 'onto the battlefield' : 'into your hand'}?`,
                        sourceName: sourceName(ctx)
                    }
                };
                ctx.memo.put = answer.yes;
            }
            if (to !== 'cast' && (!node.optional || ctx.memo.put)) {__u[1659]=1;
                if (to === 'battlefield') moveObject(g, hit, 'battlefield', ctx.events, {
                    controller: ctx.controller,
                    ...node.tapped ? {
                        tapped: true
                    } : {}
                });
                else moveObject(g, hit, to === 'graveyard' ? 'graveyard' : 'hand', ctx.events);
            }
            memo.placed = true;
        }
        const rest = memo.seen.filter((id)=>where(id) === from && (id !== hit || !memo.placed));
        const r = String(node.rest ?? 'bottom');
        if (r === 'graveyard') {__u[1660]=1;
            for (const id of rest)moveObject(g, id, 'graveyard', ctx.events);
        } else if (r === 'hand') {__u[1661]=1;
            for (const id of rest)moveObject(g, id, 'hand', ctx.events);
        } else if (r === 'exile') {__u[1662]=1;
            if (from !== 'exile') for (const id of rest)moveObject(g, id, 'exile', ctx.events);
        } else if (r === 'shuffle') {__u[1663]=1;
            if (from === 'exile') for (const id of rest)moveObject(g, id, 'library', ctx.events);
            shuffleInPlace(g, zoneList(g, 'library', owner));
            ctx.events.push({
                type: 'shuffled',
                player: owner
            });
        } else if (node.order === 'any' && rest.length > 1) {__u[1664]=1;
            const answer = answerOf(ctx, 'choose_objects');
            if (!answer) return {
                ask: {
                    kind: 'choose_objects',
                    player: owner,
                    candidates: rest,
                    min: rest.length,
                    max: rest.length,
                    text: 'Order these cards for the bottom of your library (first chosen goes on top of the others).',
                    ordered: true
                }
            };
            const order = answer.objects;
            if (order.length !== rest.length || !order.every((id)=>rest.includes(id)) || new Set(order).size !== order.length) throw new RulesError('Put each of those cards in order.');
            for (const id of order)moveObject(g, id, 'library', ctx.events, {
                position: 'bottom'
            });
        } else {__u[1665]=1;
            shuffleInPlace(g, rest);
            for (const id of rest)moveObject(g, id, 'library', ctx.events, {
                position: 'bottom'
            });
        }
        return true;
    },
    discover (node, ctx) {__u[1666]=1;
        const n = ctx.memo.discoverN ?? (typeof node.n === 'number' ? node.n : amountOf(ctx, node.n));
        ctx.memo.discoverN = n;
        return revealUntilCast(ctx, (o, g)=>manaValueOf(g, o) <= n, 'hand');
    },
    standing_rule (node, ctx) {__u[1667]=1;
        const o = createEmblem(ctx.g, lineFace(sourceName(ctx), node), ctx.controller);
        o.stands = lasting(node, ctx.g, ctx.controller, ctx.source, 'eot');
        ctx.events.push({
            type: 'emblem',
            object: o.id,
            controller: ctx.controller
        });
        return true;
    },
    emblem (node, ctx) {__u[1668]=1;
        const face = lineFace(`${sourceName(ctx)} emblem`, node);
        const o = createEmblem(ctx.g, face, ctx.controller);
        ctx.events.push({
            type: 'emblem',
            object: o.id,
            controller: ctx.controller
        });
        return true;
    },
    reveal_choose (node, ctx) {__u[1669]=1;
        const g = ctx.g;
        const memo = ctx.memo;
        if (!memo.cards) {__u[1670]=1;
            memo.cards = zoneList(g, 'library', ctx.controller).slice(0, Math.max(0, amountOf(ctx, node.amount)));
            if (memo.cards.length) ctx.events.push({
                type: 'revealed',
                player: ctx.controller,
                objects: [
                    ...memo.cards
                ]
            });
        }
        const cards = memo.cards.filter((id)=>g.objects[id]?.zone === 'library');
        if (!cards.length) return true;
        const chooser = (node.chooser ? refPlayers(ctx, ref(node, 'chooser'))[0] : undefined) ?? ctx.controller;
        const to = String(node.chosenTo);
        const rest = String(node.restTo);
        const where = (z)=>z === 'exile' ? 'into exile' : `into their owner's ${z}`;
        let picked = cards.slice(0, 1);
        if (cards.length > 1) {__u[1671]=1;
            const answer = answerOf(ctx, 'choose_objects');
            if (!answer) return {
                ask: {
                    kind: 'choose_objects',
                    player: chooser,
                    candidates: cards,
                    min: 1,
                    max: 1,
                    text: `Choose one of the revealed cards to put ${where(to)}; the rest go ${where(rest)}.`,
                    revealed: [
                        ...cards
                    ],
                    sourceName: sourceName(ctx)
                }
            };
            if (answer.objects.length !== 1 || !cards.includes(answer.objects[0])) throw new RulesError('Choose one of the revealed cards.');
            picked = answer.objects;
        }
        for (const id of cards){__u[1672]=1;
            const chosen = picked.includes(id);
            moveObject(g, id, chosen ? to : rest, ctx.events);
            const o = g.objects[id];
            if (!chosen && node.restCounter && o.zone === 'exile') {__u[1673]=1;
                const counter = String(node.restCounter);
                o.counters[counter] = (o.counters[counter] ?? 0) + 1;
                ctx.events.push({
                    type: 'counters',
                    object: id,
                    counter,
                    delta: 1,
                    by: ctx.controller
                });
            }
        }
        return true;
    },
    kinship (node, ctx) {__u[1674]=1;
        const g = ctx.g;
        const top = zoneList(g, 'library', ctx.controller)[0];
        if (!top || !ctx.source) return true;
        const shares = matchesFilter(g, g.objects[top], {
            sharesCreatureTypeWith: {
                ref: 'self'
            }
        }, {
            controller: ctx.controller,
            source: ctx.source,
            anyZone: true
        });
        const answer = answerOf(ctx, 'choose_objects');
        if (!answer) return {
            ask: {
                kind: 'choose_objects',
                player: ctx.controller,
                candidates: shares ? [
                    top
                ] : [],
                min: 0,
                max: shares ? 1 : 0,
                text: shares ? 'Kinship: reveal the top card of your library?' : 'Kinship: the top card of your library.',
                seen: [
                    top
                ]
            }
        };
        if (!answer.objects.length) return true;
        if (!shares || answer.objects.length !== 1 || answer.objects[0] !== top) throw new RulesError('Reveal the top card of your library, or not.');
        ctx.events.push({
            type: 'revealed',
            player: ctx.controller,
            objects: [
                top
            ]
        });
        if (ctx.resolution) ctx.resolution.chosenObject = {
            id: top,
            zcc: g.objects[top].zcc
        };
        return {
            expand: node.effects
        };
    },
    process (node, ctx) {__u[1675]=1;
        const g = ctx.g;
        const n = amountOf(ctx, node.amount ?? 1);
        const candidates = processCandidates(ctx);
        if (!candidates.length || n <= 0) return true;
        let chosen = candidates.length <= n ? candidates : null;
        if (!chosen) {__u[1676]=1;
            const answer = answerOf(ctx, 'choose_objects');
            if (!answer) return {
                ask: {
                    kind: 'choose_objects',
                    player: ctx.controller,
                    candidates,
                    min: n,
                    max: n,
                    text: `Choose ${n === 1 ? 'a card' : `${n} cards`} your opponents own in exile to put into their owners' graveyards.`
                }
            };
            if (answer.objects.length !== n || new Set(answer.objects).size !== n || !answer.objects.every((id)=>candidates.includes(id))) throw new RulesError(`Choose ${n} of those cards.`);
            chosen = answer.objects;
        }
        for (const id of chosen)moveObject(g, id, 'graveyard', ctx.events);
        return true;
    },
    manual (node, ctx) {__u[1677]=1;
        if (answerOf(ctx, 'manual_resolution')) return true;
        return {
            ask: {
                kind: 'manual_resolution',
                player: ctx.controller,
                text: String(node.text).replace(/~/g, sourceName(ctx)),
                sourceName: sourceName(ctx),
                step: true
            }
        };
    },
    players_do (node, ctx) {__u[1678]=1;
        const players = refPlayers(ctx, ref(node, 'players'));
        return {
            expand: players.flatMap((p)=>node.effects.map((e)=>({
                        ...plainCopy(e),
                        asPlayer: p
                    })))
        };
    },
    may_do (node, ctx) {__u[1679]=1;
        const answer = answerOf(ctx, 'may');
        const first = node.effects;
        const then = node.then ?? [];
        const otherwise = node.else ?? [];
        const chooser = chooserOf(node, ctx);
        const can = Boolean(chooser) && first.every((e)=>feasible(e, ctx, chooser));
        if (node.mandatory) return {
            expand: [
                ...first,
                ...can ? then : otherwise
            ]
        };
        if (!can || !chooser) return otherwise.length ? {
            expand: otherwise
        } : true;
        if (!answer) return {
            ask: {
                kind: 'may',
                player: chooser,
                text: describeEffects([
                    ...first,
                    ...then
                ]),
                sourceName: sourceName(ctx)
            }
        };
        return {
            expand: answer.yes ? [
                ...first,
                ...then,
                ...node.repeat ? [
                    plainCopy(node)
                ] : []
            ] : otherwise
        };
    },
    delayed (node, ctx) {__u[1680]=1;
        const g = ctx.g;
        const source = ctx.source;
        g.delayed.push({
            id: `d${g.nextId++}`,
            controller: ctx.controller,
            source: source ? {
                id: source.id,
                zcc: ctx.resolution?.found?.[source.id] === source.zcc ? source.zcc : ctx.sourceZcc ?? source.zcc
            } : {
                id: '',
                zcc: 0
            },
            sourceName: sourceName(ctx),
            text: `${describeEffects(node.effects)} (delayed)`,
            step: node.step === 'upkeep' || node.step === 'end_of_combat' || node.step === 'main' || node.step === 'main1' || node.step === 'beginning_of_combat' || node.step === 'cleanup' ? node.step : 'end',
            ...node.whose === 'you' ? {
                whose: 'you'
            } : {},
            ...node.whose && typeof node.whose === 'object' ? {
                whosePlayer: refPlayers(ctx, node.whose)[0] ?? '\u0000'
            } : {},
            ...node.laterTurn ? {
                inTurn: ctx.resolution?.extraTurn ?? ''
            } : {},
            createdTurn: g.turn,
            createdStep: g.step,
            effects: node.on?.filter?.xInCost ? freezeTargetAmounts(node.effects, ctx) : bindX(freezeTargetAmounts(node.effects, ctx), ctx.x),
            targets: ctx.targets.map((list)=>list.map((t)=>t.kind === 'object' && ctx.resolution?.found?.[t.id] !== undefined ? {
                        ...t,
                        zcc: ctx.resolution.found[t.id]
                    } : t)),
            ...ctx.trigger || ctx.resolution?.created || ctx.resolution?.movedOnto ? {
                info: {
                    ...ctx.trigger,
                    ...ctx.trigger?.object && ctx.resolution?.found?.[ctx.trigger.object.id] !== undefined ? {
                        object: {
                            id: ctx.trigger.object.id,
                            zcc: ctx.resolution.found[ctx.trigger.object.id]
                        }
                    } : {},
                    ...ctx.resolution?.created ? {
                        created: ctx.resolution.created
                    } : {},
                    ...ctx.resolution?.movedOnto ? {
                        movedOnto: ctx.resolution.movedOnto
                    } : {}
                }
            } : {},
            ...node.on ? {
                on: node.on
            } : {}
        });
        return true;
    },
    airbend (node, ctx) {__u[1681]=1;
        const g = ctx.g;
        for (const o of refObjects(ctx, ref(node, 'what'))){__u[1682]=1;
            if (o.zone !== 'battlefield' && o.zone !== 'stack') continue;
            const token = o.token || o.spellCopy;
            moveObject(g, o.id, 'exile', ctx.events);
            const now = g.objects[o.id];
            if (!now || now.zone !== 'exile' || token) continue;
            (g.mayPlay ??= []).push({
                object: {
                    id: now.id,
                    zcc: now.zcc
                },
                player: now.owner,
                mode: 'cast',
                lastTurn: Number.MAX_SAFE_INTEGER,
                cost: '{2}'
            });
        }
        return true;
    },
    delayed_leave (node, ctx) {__u[1681]=1;
        const g = ctx.g;
        for (const o of refObjects(ctx, ref(node, 'what'))){__u[1683]=1;
            if (o.zone !== 'battlefield') continue;
            g.delayed.push({
                id: `d${g.nextId++}`,
                controller: ctx.controller,
                source: ctx.source ? {
                    id: ctx.source.id,
                    zcc: ctx.sourceZcc ?? ctx.source.zcc
                } : {
                    id: '',
                    zcc: 0
                },
                sourceName: sourceName(ctx),
                text: node.anyZone ? `When ${nameOf(g, o)} leaves the battlefield, …` : `When ${nameOf(g, o)} dies or is put into exile, return it to the battlefield tapped under your control.`,
                step: 'end',
                createdTurn: g.turn,
                createdStep: g.step,
                effects: node.effects,
                targets: [],
                leaves: {
                    id: o.id,
                    zcc: o.zcc
                },
                ...node.anyZone ? {
                    leavesAnyZone: true
                } : {},
                ...ctx.resolution?.movedOnto ? {
                    info: {
                        movedOnto: ctx.resolution.movedOnto
                    }
                } : {}
            });
        }
        return true;
    },
    gain_control (node, ctx) {__u[1684]=1;
        if (Object.keys(node).every((k)=>k === 'type' || k === 'what' || k === 'text')) {__u[1685]=1;
            for (const o of refObjects(ctx, ref(node, 'what')).filter((x)=>x.zone === 'stack')){__u[1686]=1;
                const entry = ctx.g.stack.find((e)=>e.kind === 'spell' && e.object === o.id);
                if (!entry) continue;
                entry.controller = ctx.controller;
                o.controller = ctx.controller;
            }
        }
        const objects = refObjects(ctx, ref(node, 'what')).filter((o)=>o.zone === 'battlefield');
        if (!objects.length) return true;
        const g = ctx.g;
        if (node.toOwners) {__u[1687]=1;
            for (const p of new Set(objects.map((o)=>o.owner))){__u[1688]=1;
                g.effects.push({
                    id: `e${g.nextId++}`,
                    timestamp: ++g.clock,
                    source: ctx.source ? {
                        id: ctx.source.id,
                        zcc: ctx.source.zcc
                    } : {
                        id: '',
                        zcc: 0
                    },
                    controller: ctx.controller,
                    objects: objects.filter((o)=>o.owner === p).map((o)=>({
                            id: o.id,
                            zcc: o.zcc
                        })),
                    control: p,
                    until: 'game'
                });
            }
            applyControlEffects(g, ctx.events);
            return true;
        }
        let to = ctx.controller;
        if (node.to) to = refPlayers(ctx, ref(node, 'to'))[0];
        if (node.toOpponent === 'each') {__u[1689]=1;
            const memo = ctx.memo;
            memo.given ??= [];
            const answer = answerOf(ctx, 'choose_option');
            const left = ()=>apnap(g).filter((p)=>p !== ctx.controller && !memo.given.includes(p));
            if (answer) {__u[1690]=1;
                if (!left().includes(answer.choice)) throw new RulesError('Choose a different opponent for each.');
                memo.given.push(answer.choice);
            }
            while(memo.given.length < objects.length && left().length){__u[1691]=1;
                if (left().length === 1) memo.given.push(left()[0]);
                else return {
                    ask: {
                        kind: 'choose_option',
                        player: ctx.controller,
                        options: left(),
                        text: `Choose an opponent to gain control of ${nameOf(g, objects[memo.given.length])}.`,
                        sourceName: sourceName(ctx)
                    }
                };
            }
            const timestamp = ++g.clock;
            memo.given.forEach((p, i)=>{__u[1692]=1;
                g.effects.push({
                    id: `e${g.nextId++}`,
                    timestamp,
                    source: ctx.source ? {
                        id: ctx.source.id,
                        zcc: ctx.source.zcc
                    } : {
                        id: '',
                        zcc: 0
                    },
                    controller: ctx.controller,
                    objects: [
                        {
                            id: objects[i].id,
                            zcc: objects[i].zcc
                        }
                    ],
                    control: p,
                    until: 'game'
                });
            });
            applyControlEffects(g, ctx.events);
            return true;
        }
        if (node.toOpponent) {__u[1693]=1;
            const opponents = livePlayers(g).filter((p)=>p !== ctx.controller);
            to = opponents[0];
            if (opponents.length > 1) {__u[1694]=1;
                const answer = answerOf(ctx, 'choose_option');
                if (!answer) return {
                    ask: {
                        kind: 'choose_option',
                        player: ctx.controller,
                        options: opponents,
                        text: `Choose an opponent to gain control of ${objects.map((o)=>nameOf(g, o)).join(', ')}.`,
                        sourceName: sourceName(ctx)
                    }
                };
                if (!opponents.includes(answer.choice)) throw new RulesError('Choose an opponent.');
                to = answer.choice;
            }
        }
        if (!to) return true;
        if (neverStarts(node, ctx.controller, ctx.source, ctx.sourceZcc)) return true;
        g.effects.push({
            id: `e${g.nextId++}`,
            timestamp: ++g.clock,
            source: ctx.source ? {
                id: ctx.source.id,
                zcc: ctx.source.zcc
            } : {
                id: '',
                zcc: 0
            },
            controller: ctx.controller,
            objects: objects.map((o)=>({
                    id: o.id,
                    zcc: o.zcc
                })),
            control: to,
            ...lasting(node, g, ctx.controller, ctx.source, 'game')
        });
        applyControlEffects(g, ctx.events);
        return true;
    },
    exchange_control (node, ctx) {__u[1695]=1;
        const pair = exchangePair(ctx, node);
        if (!pair) return true;
        const g = ctx.g;
        const [a, b] = pair;
        const spell = [
            a,
            b
        ].find((o)=>o.zone === 'stack');
        if (spell) {__u[1696]=1;
            const other = spell === a ? b : a;
            const entry = g.stack.find((e)=>e.kind === 'spell' && e.object === spell.id);
            const [was, now] = [
                spell.controller,
                other.controller
            ];
            g.effects.push({
                id: `e${g.nextId++}`,
                timestamp: ++g.clock,
                source: ctx.source ? {
                    id: ctx.source.id,
                    zcc: ctx.source.zcc
                } : {
                    id: '',
                    zcc: 0
                },
                controller: ctx.controller,
                objects: [
                    {
                        id: other.id,
                        zcc: other.zcc
                    }
                ],
                control: was,
                until: 'game'
            });
            applyControlEffects(g, ctx.events);
            if (entry) entry.controller = now;
            spell.controller = now;
            return true;
        }
        const timestamp = ++g.clock;
        const source = ctx.source ? {
            id: ctx.source.id,
            zcc: ctx.source.zcc
        } : {
            id: '',
            zcc: 0
        };
        for (const [o, to] of [
            [
                a,
                b.controller
            ],
            [
                b,
                a.controller
            ]
        ]){__u[1697]=1;
            g.effects.push({
                id: `e${g.nextId++}`,
                timestamp,
                source,
                controller: ctx.controller,
                objects: [
                    {
                        id: o.id,
                        zcc: o.zcc
                    }
                ],
                control: to,
                until: 'game'
            });
        }
        applyControlEffects(g, ctx.events);
        return true;
    },
    choose_object (node, ctx) {__u[1698]=1;
        const g = ctx.g;
        const filter = liveFilter(ctx, node.filter ?? {});
        const among = node.among ? refObjects(ctx, ref(node, 'among')).map((o)=>o.id) : null;
        const graveyards = ()=>g.order.flatMap((p)=>zoneList(g, 'graveyard', p));
        const pool = among ?? (filter.zone === 'exile' ? g.zones.exile : filter.zone === 'command' ? g.zones.command : filter.zone === 'graveyard' ? graveyards() : g.zones.battlefield);
        const chooser = node.chooser ? refPlayers(ctx, ref(node, 'chooser'))[0] : ctx.controller;
        if (chooser === undefined || g.players[chooser]?.lost) return true;
        const candidates = pool.filter((id)=>matchesFilter(g, g.objects[id], filter, {
                controller: chooser,
                source: ctx.source ?? null,
                ...filter.zone && filter.zone !== 'battlefield' || among ? {
                    anyZone: true
                } : {}
            }));
        if (!candidates.length || !ctx.resolution) return true;
        let pick = candidates.length === 1 ? candidates[0] : undefined;
        if (!pick && node.random) pick = candidates[Math.floor(nextRandom(g) * candidates.length)];
        if (!pick) {__u[1699]=1;
            const answer = answerOf(ctx, 'choose_objects');
            if (!answer) return {
                ask: {
                    kind: 'choose_objects',
                    player: chooser,
                    candidates,
                    min: 1,
                    max: 1,
                    text: 'Choose one.',
                    sourceName: sourceName(ctx)
                }
            };
            if (answer.objects.length !== 1 || !candidates.includes(answer.objects[0])) throw new RulesError('Choose one of them.');
            pick = answer.objects[0];
        }
        const o = g.objects[pick];
        ctx.resolution.chosenObject = {
            id: o.id,
            zcc: o.zcc
        };
        return true;
    },
    player_counters_lost (node, ctx) {__u[1321]=1;
        for (const p of refPlayers(ctx, ref(node, 'who'))){__u[1700]=1;
            const ps = ctx.g.players[p];
            if (ps.poison) ctx.events.push({
                type: 'player_counters',
                player: p,
                counter: 'poison',
                delta: -ps.poison
            });
            for (const [counter, n] of Object.entries(ps.counters ?? {}))if (n) ctx.events.push({
                type: 'player_counters',
                player: p,
                counter,
                delta: -n
            });
            ps.poison = 0;
            ps.counters = {};
        }
        return true;
    },
    exchange_life (node, ctx) {__u[1701]=1;
        const plan = lifeExchange(ctx, node);
        if (!plan) return true;
        const out = [];
        for (const [p, to] of plan){__u[1702]=1;
            const delta = to - ctx.g.players[p].life;
            if (delta > 0) out.push({
                type: 'gain_life',
                amount: delta,
                who: {
                    ref: 'you'
                },
                asPlayer: p
            });
            else if (delta < 0) out.push({
                type: 'lose_life',
                amount: -delta,
                who: {
                    ref: 'you'
                },
                asPlayer: p
            });
        }
        return out.length ? {
            expand: out
        } : true;
    },
    exchange_life_stat (node, ctx) {__u[1703]=1;
        const g = ctx.g;
        const [p] = refPlayers(ctx, ref(node, 'who'));
        const [o] = refObjects(ctx, ref(node, 'what')).filter((x)=>x.zone === 'battlefield');
        if (p === undefined || !o || !chars(g, o).types.includes('Creature')) return true;
        const stat = node.stat === 'power' ? 'power' : 'toughness';
        const value = stat === 'power' ? power(g, o) : toughness(g, o);
        const life = g.players[p].life;
        if (!lifeCanBecome(g, p, value)) return true;
        g.effects.push({
            id: `e${g.nextId++}`,
            timestamp: ++g.clock,
            source: ctx.source ? {
                id: ctx.source.id,
                zcc: ctx.source.zcc
            } : {
                id: '',
                zcc: 0
            },
            controller: ctx.controller,
            objects: [
                {
                    id: o.id,
                    zcc: o.zcc
                }
            ],
            ...stat === 'power' ? {
                setPower: life
            } : {
                setToughness: life
            },
            until: 'game'
        });
        const delta = value - life;
        if (delta > 0) return {
            expand: [
                {
                    type: 'gain_life',
                    amount: delta,
                    who: {
                        ref: 'you'
                    },
                    asPlayer: p
                }
            ]
        };
        if (delta < 0) return {
            expand: [
                {
                    type: 'lose_life',
                    amount: -delta,
                    who: {
                        ref: 'you'
                    },
                    asPlayer: p
                }
            ]
        };
        return true;
    },
    exile_if_dies (node, ctx) {__u[1704]=1;
        if (node.ifDealt && !ctx.resolution?.damageDealt) return true;
        if (node.ifDealt) {__u[1705]=1;
            const hit = ctx.resolution?.damagedObjects ?? [];
            for (const o of refObjects(ctx, ref(node, 'what')))if (o.zone === 'battlefield' && hit.some((r)=>r.id === o.id && r.zcc === o.zcc)) o.exileIfDiesTurn = ctx.g.turn;
            return true;
        }
        if (node.allCreatures) {__u[1706]=1;
            ctx.g.exileDyingTurn = ctx.g.turn;
            return true;
        }
        for (const o of refObjects(ctx, ref(node, 'what')))if (o.zone === 'battlefield') o.exileIfDiesTurn = ctx.g.turn;
        return true;
    },
    prevent (node, ctx) {__u[1707]=1;
        const g = ctx.g;
        const lock = (r)=>{__u[1708]=1;
            if (!r) return [
                undefined
            ];
            return refRecipients(ctx, r).map((x)=>x.kind === 'player' ? x : {
                    kind: 'object',
                    id: x.object,
                    zcc: g.objects[x.object].zcc
                });
        };
        const amount = node.amount === 'all' ? 'all' : amountOf(ctx, node.amount);
        const then = node.then ? {
            then: {
                effects: node.then,
                controller: ctx.controller,
                targets: ctx.targets,
                ...ctx.source ? {
                    source: {
                        id: ctx.source.id,
                        zcc: ctx.source.zcc
                    }
                } : {}
            }
        } : {};
        const byRef = node.by;
        const toRef = node.to;
        const filtered = amount === 'all' && (byRef?.ref === 'all' || toRef?.ref === 'all');
        if (filtered) {__u[1709]=1;
            for (const to of toRef && toRef.ref !== 'all' ? lock(toRef) : [
                undefined
            ]){__u[1710]=1;
                for (const by of byRef && byRef.ref !== 'all' ? lock(byRef) : [
                    undefined
                ]){__u[1711]=1;
                    g.prevention.push({
                        id: `p${g.nextId++}`,
                        turn: g.turn,
                        amount,
                        controller: ctx.controller,
                        ...to ? {
                            to
                        } : {},
                        ...by ? {
                            by
                        } : {},
                        ...byRef?.ref === 'all' ? {
                            byFilter: byRef.filter
                        } : {},
                        ...toRef?.ref === 'all' ? {
                            toFilter: toRef.filter
                        } : {},
                        ...node.combat ? {
                            combat: true
                        } : {},
                        ...node.until === 'your_next_turn' ? {
                            untilTurnOf: ctx.controller
                        } : {},
                        ...then
                    });
                }
            }
            return true;
        }
        for (const to of lock(node.to)){__u[1712]=1;
            for (const by of lock(node.by)){__u[1713]=1;
                g.prevention.push({
                    id: `p${g.nextId++}`,
                    turn: g.turn,
                    amount,
                    ...to ? {
                        to
                    } : {},
                    ...by ? {
                        by
                    } : {},
                    ...node.combat ? {
                        combat: true
                    } : {},
                    ...node.until === 'your_next_turn' ? {
                        untilTurnOf: ctx.controller
                    } : {},
                    ...then
                });
            }
        }
        return true;
    },
    prevent_chosen_source (node, ctx) {__u[1714]=1;
        const g = ctx.g;
        const filter = node.filter ?? {};
        const sources = [
            ...g.zones.battlefield,
            ...g.stack.flatMap((e)=>e.kind === 'spell' ? [
                    e.object
                ] : [])
        ].filter((id)=>matchesFilter(g, g.objects[id], {
                ...filter,
                zone: undefined
            }, {
                controller: ctx.controller,
                source: ctx.source ?? null,
                anyZone: true
            }));
        if (!sources.length) return true;
        const answer = answerOf(ctx, 'choose_objects');
        if (!answer) return {
            ask: {
                kind: 'choose_objects',
                player: ctx.controller,
                candidates: sources,
                min: 1,
                max: 1,
                text: 'Choose a source.'
            }
        };
        const chosen = answer.objects[0];
        if (answer.objects.length !== 1 || !chosen || !sources.includes(chosen)) throw new RulesError('Choose one of those sources.');
        const then = node.then ? {
            then: {
                effects: node.then,
                controller: ctx.controller,
                targets: ctx.targets,
                ...ctx.source ? {
                    source: {
                        id: ctx.source.id,
                        zcc: ctx.source.zcc
                    }
                } : {}
            }
        } : {};
        g.prevention.push({
            id: `p${g.nextId++}`,
            turn: g.turn,
            amount: 'all',
            once: true,
            to: {
                kind: 'player',
                player: ctx.controller
            },
            by: {
                kind: 'object',
                id: chosen,
                zcc: g.objects[chosen].zcc
            },
            ...then
        });
        return true;
    },
    tempting_offer (node, ctx) {__u[1715]=1;
        const g = ctx.g;
        const theirs = node.theirs;
        const opponents = apnap(g).filter((p)=>refPlayers(ctx, {
                ref: 'players',
                who: 'opponents'
            }).includes(p));
        const memo = ctx.memo;
        memo.i ??= 0;
        memo.yes ??= [];
        let answer = answerOf(ctx, 'may');
        for(; memo.i < opponents.length; memo.i++){__u[1716]=1;
            const p = opponents[memo.i];
            if (!theirs.every((e)=>feasible(e, {
                    ...ctx,
                    controller: p
                }, p))) continue;
            if (!answer) return {
                ask: {
                    kind: 'may',
                    player: p,
                    text: `Tempting offer: ${describeEffects(theirs)}?`,
                    sourceName: sourceName(ctx)
                }
            };
            if (answer.yes) memo.yes.push(p);
            answer = null;
        }
        const as = (p)=>theirs.map((e)=>({
                    ...plainCopy(e),
                    asPlayer: p
                }));
        return {
            expand: [
                ...memo.yes.flatMap(as),
                ...memo.yes.flatMap(()=>plainCopy(node.mine))
            ]
        };
    },
    may (node, ctx) {__u[1717]=1;
        const answer = answerOf(ctx, 'may');
        const chooser = chooserOf(node, ctx);
        if (!chooser) return true;
        if (!answer) {__u[1718]=1;
            if (nothingToTurn(node.effects, ctx)) return true;
            const text = describeEffects(node.effects);
            return {
                ask: {
                    kind: 'may',
                    player: chooser,
                    text,
                    sourceName: sourceName(ctx)
                }
            };
        }
        if (answer.yes && node.doOnce && ctx.source && ctx.resolution?.entry.kind === 'ability') (ctx.source.doneOnce ??= {})[`${ctx.source.zcc}:${ctx.resolution.entry.text}`] = ctx.g.turn;
        return {
            expand: answer.yes ? node.effects : []
        };
    }
};
function freezeTargetAmounts(list, ctx) {__u[1719]=1;
    const fix = (v)=>{__u[1720]=1;
        if (Array.isArray(v)) return v.map(fix);
        if (!v || typeof v !== 'object') return v;
        const o = v;
        if (typeof o.kind === 'string' && ![
            'spell',
            'activated',
            'triggered',
            'static'
        ].includes(o.kind) && JSON.stringify(o).includes('"ref":"target"')) {__u[1721]=1;
            return amountOf(ctx, o);
        }
        return Object.fromEntries(Object.entries(o).map(([k, x])=>[
                k,
                fix(x)
            ]));
    };
    return fix(list);
}
function bindX(list, x) {__u[1722]=1;
    const fix = (v, key)=>{__u[1723]=1;
        if (v === 'X') return x;
        if (Array.isArray(v)) return v.map((e)=>fix(e));
        if (!v || typeof v !== 'object' || key === 'token') return v;
        const e = v;
        if (e.kind === 'x') return (e.half ? e.half === 'up' ? Math.ceil(x / 2) : Math.floor(x / 2) : x) * (e.times ?? 1) + (e.plus ?? 0);
        return Object.fromEntries(Object.entries(v).map(([k, e])=>[
                k,
                k === 'text' ? e : fix(e, k)
            ]));
    };
    return fix(list);
}
function chooserOf(node, ctx) {__u[1724]=1;
    if (!node.who) return ctx.controller;
    return refPlayers(ctx, node.who)[0] ?? null;
}
function liveFilter(ctx, f0) {__u[1725]=1;
    const f = bindFilter(ctx, f0);
    const n = f.manaValue?.n;
    if (n === 'X') return {
        ...f,
        manaValue: {
            ...f.manaValue,
            n: ctx.x
        }
    };
    if (n !== undefined && typeof n === 'object') return {
        ...f,
        manaValue: {
            ...f.manaValue,
            n: amountOf(ctx, n)
        }
    };
    return f;
}
function offerFreeCast(ctx, id) {__u[1726]=1;
    const g = ctx.g;
    const answer = answerOf(ctx, 'cast_free');
    if (!answer) {__u[1727]=1;
        return {
            ask: {
                kind: 'cast_free',
                player: ctx.controller,
                object: id,
                sourceName: sourceName(ctx),
                text: `Cast ${nameOf(g, g.objects[id])} without paying its mana cost?`
            }
        };
    }
    ctx.memo.castFree = answer.cast;
    if (answer.cast) castDuringResolution(g, ctx.controller, id, answer, ctx.events, ctx.memo.exileOnLeave ? {
        exileOnLeave: true
    } : {});
    return null;
}
function revealUntilCast(ctx, qualifies, rest) {__u[1728]=1;
    const g = ctx.g;
    if (!ctx.memo.exiled) {__u[1729]=1;
        const exiled = [];
        let hit = null;
        for (const id of [
            ...zoneList(g, 'library', ctx.controller)
        ]){__u[1730]=1;
            moveObject(g, id, 'exile', ctx.events);
            exiled.push(id);
            const o = g.objects[id];
            if (!faceOf(g, o).types.includes('Land') && qualifies(o, g)) {__u[1731]=1;
                hit = id;
                break;
            }
        }
        ctx.memo.exiled = exiled;
        ctx.memo.hit = hit;
        if (hit && ctx.resolution && rest === 'hand') ctx.resolution.discoveredMv = manaValueOf(g, g.objects[hit]);
    }
    const hit = ctx.memo.hit;
    if (hit && g.objects[hit]?.zone === 'exile' && ctx.memo.castFree === undefined) {__u[1732]=1;
        const asked = offerFreeCast(ctx, hit);
        if (asked) return asked;
    }
    if (rest === 'hand' && hit && g.objects[hit]?.zone === 'exile') moveObject(g, hit, 'hand', ctx.events);
    const left = ctx.memo.exiled.filter((id)=>g.objects[id]?.zone === 'exile');
    shuffleInPlace(g, left);
    for (const id of left)moveObject(g, id, 'library', ctx.events, {
        position: 'bottom'
    });
    return true;
}
function exchangePair(ctx, node) {__u[1733]=1;
    const refs = Array.isArray(node.what) ? node.what : [
        node.what
    ];
    const objects = [
        ...new Set(refs.flatMap((r)=>refObjects(ctx, r)))
    ].filter((o)=>o.zone === 'battlefield' || o.zone === 'stack' && o.id !== ctx.source?.id);
    if (objects.length !== 2) return null;
    const [a, b] = objects;
    return a.controller !== b.controller ? [
        a,
        b
    ] : null;
}
function lifeCanBecome(g, p, to) {__u[1734]=1;
    const life = g.players[p].life;
    if (to === life) return true;
    if (playerRule(g, p, 'life_cant_change')) return false;
    return to < life || !playerRule(g, p, 'cant_gain_life');
}
function lifeExchange(ctx, node) {__u[1735]=1;
    const refs = Array.isArray(node.who) ? node.who : [
        node.who
    ];
    const players = [
        ...new Set(refs.flatMap((r)=>refPlayers(ctx, r)))
    ].filter((p)=>!ctx.g.players[p].lost);
    if (players.length !== 2) return null;
    const [a, b] = players;
    const plan = [
        [
            a,
            ctx.g.players[b].life
        ],
        [
            b,
            ctx.g.players[a].life
        ]
    ];
    return plan.every(([p, to])=>lifeCanBecome(ctx.g, p, to)) ? plan : null;
}
function processCandidates(ctx) {__u[1736]=1;
    return ctx.g.zones.exile.filter((id)=>ctx.g.objects[id].owner !== ctx.controller && ctx.g.players[ctx.g.objects[id].owner] !== undefined);
}
function feasible(e, ctx, chooser = ctx.controller) {__u[1737]=1;
    const g = ctx.g;
    if (e.type === 'if') {__u[1738]=1;
        const branch = (evalCondition(e.cond, ctx) ? e.effects : e.else) ?? [];
        return branch.length > 0 && branch.every((x)=>feasible(x, ctx, chooser));
    }
    if (e.type === 'process') return processCandidates({
        ...ctx,
        controller: chooser
    }).length >= amountOf(ctx, e.amount ?? 1);
    if (e.type === 'players_do') return refPlayers(ctx, ref(e, 'players')).every((p)=>e.effects.every((x)=>feasible(x, {
                ...ctx,
                controller: p
            }, p)));
    if (e.type === 'exchange_control') return exchangePair(ctx, e) !== null;
    if (e.type === 'exchange_life') return lifeExchange(ctx, e) !== null;
    if (e.type === 'choose_from_hand' && refPlayers(ctx, ref(e, 'who')).includes(chooser)) {__u[1739]=1;
        const filter = liveFilter(ctx, {
            ...e.filter ?? {},
            zone: 'hand'
        });
        return zoneList(g, 'hand', chooser).some((id)=>matchesFilter(g, g.objects[id], filter, {
                controller: ctx.controller,
                source: ctx.source ?? null
            }));
    }
    if (e.type === 'sacrifice_choice' && refPlayers(ctx, ref(e, 'who')).includes(chooser)) {__u[1740]=1;
        const filter = bindFilter(ctx, e.filter ?? {});
        const n = g.zones.battlefield.filter((id)=>{__u[1741]=1;
            const o = g.objects[id];
            return o.controller === chooser && matchesFilter(g, o, filter, {
                controller: ctx.controller,
                source: ctx.source ?? null
            });
        }).length;
        return n >= amountOf(ctx, e.amount);
    }
    if (e.type === 'discard') {__u[1742]=1;
        const hand = zoneList(g, 'hand', chooser).filter((id)=>!e.filter || matchesFilter(g, g.objects[id], e.filter, {
                controller: chooser,
                source: ctx.source ?? null,
                anyZone: true
            }));
        return e.all ? hand.length > 0 : hand.length >= amountOf(ctx, e.amount);
    }
    if (e.type === 'sacrifice') return refObjects(ctx, ref(e, 'what')).some((o)=>o.zone === 'battlefield' && o.controller === chooser);
    if (e.type === 'tap') return refObjects(ctx, ref(e, 'what')).some((o)=>o.zone === 'battlefield' && !o.tapped);
    if (e.type === 'choose_one' && e.feasibleOnly) return e.options.some((o)=>o.every((x)=>feasible(x, ctx, chooser)));
    if (e.type === 'reveal_top_card') return zoneList(g, 'library', chooser).length > 0;
    if (e.type === 'tap_choice' && e.amount !== undefined) {__u[1740]=1;
        const filter = bindFilter(ctx, e.filter ?? {});
        const n = g.zones.battlefield.filter((id)=>{__u[1743]=1;
            const o = g.objects[id];
            return o.controller === chooser && !o.tapped && matchesFilter(g, o, filter, {
                controller: ctx.controller,
                source: ctx.source ?? null
            });
        }).length;
        return n >= amountOf(ctx, e.amount);
    }
    if (e.type === 'move' && [
        'self',
        'target',
        'trigger_object'
    ].includes(String(e.what?.ref))) return refObjects(ctx, ref(e, 'what')).length > 0;
    if (e.type === 'move_chosen') return g.zones.battlefield.filter((id)=>matchesFilter(g, g.objects[id], e.filter ?? {}, {
            controller: chooser,
            source: ctx.source ?? null
        })).length >= amountOf(ctx, e.amount ?? 1);
    if (e.type === 'lose_life' && e.paid) return (g.players[chooser]?.life ?? 0) >= amountOf(ctx, e.amount) && !playerRule(g, chooser, 'life_cant_change');
    if (e.type === 'mill') return zoneList(g, 'library', chooser).length >= amountOf(ctx, e.amount);
    if (e.type === 'blight') return blightCandidates(g, chooser).length > 0;
    if (e.type === 'forage') return foodCandidates(g, chooser).length > 0 || zoneList(g, 'graveyard', chooser).length >= 3;
    if (e.type === 'return_chosen') {__u[1744]=1;
        const pool = e.fromExile ? g.zones.exile.filter((id)=>g.objects[id].owner === chooser && !g.objects[id].faceDown) : e.anyGraveyard ? g.order.flatMap((p)=>zoneList(g, 'graveyard', p)) : zoneList(g, 'graveyard', chooser);
        const n = pool.filter((id)=>matchesFilter(g, g.objects[id], bindFilter(ctx, e.filter ?? {}), {
                controller: chooser,
                source: ctx.source ?? null,
                anyZone: true
            })).length;
        return n >= (e.amount !== 'all' && !e.optional ? Math.max(1, amountOf(ctx, e.amount ?? 1)) : 1);
    }
    if (e.type === 'remove_counters' && e.amount !== 'all') {__u[1745]=1;
        const n = Math.max(1, amountOf(ctx, e.amount));
        return refObjects(ctx, ref(e, 'what')).some((o)=>e.counter === undefined ? Object.values(o.counters).reduce((a, b)=>a + (b ?? 0), 0) >= n : (o.counters[String(e.counter)] ?? 0) >= n);
    }
    return true;
}
function abilitiesUncounterable(g) {__u[1746]=1;
    return abilitySources(g).some((id)=>objectAbilities(g, g.objects[id]).some((a)=>a.kind === 'static' && a.effect.type === 'uncounterable' && Boolean(a.effect.abilitiesToo)));
}
function uncounterable(g, spell, by) {__u[1747]=1;
    if (spell.cast?.uncounterable) return true;
    if ((g.playerEffects ?? []).some((e)=>e.player === spell.controller && e.rule === 'spells_uncounterable' && e.lastTurn >= g.turn && (!e.filter || matchesFilter(g, spell, e.filter, {
            controller: spell.controller,
            anyZone: true
        })))) return true;
    for (const [src, a] of staticsOf(g, 'uncounterable')){__u[1748]=1;
        if (src.controller !== spell.controller && !a.effect.anyone) continue;
        if (a.effect.by && !(by && by.zone === 'stack' && matchesFilter(g, by, a.effect.by, {
            controller: src.controller,
            source: src,
            anyZone: true
        }))) continue;
        if (matchesFilter(g, spell, {
            ...a.effect.filter ?? {},
            zone: 'stack'
        }, {
            controller: src.controller,
            source: src
        })) return true;
    }
    return false;
}
function gainLife(ctx, p, n) {__u[1749]=1;
    applyLifeGain(ctx.g, p, n, ctx.events);
}
function enterAttacking(g, o, source, at) {__u[1750]=1;
    const c = g.combat;
    if (!c || !c.attackersDeclared || o.controller !== g.active || !chars(g, o).types.includes('Creature')) return;
    const fromSource = source ? c.attackers[source.id] : undefined;
    const target = at ?? fromSource?.target ?? (()=>{__u[1751]=1;
        const p = livePlayers(g).find((x)=>x !== o.controller);
        return p ? {
            kind: 'player',
            player: p
        } : undefined;
    })();
    if (!target) return;
    c.attackers[o.id] = {
        zcc: o.zcc,
        target,
        blocked: false,
        blockers: []
    };
}
function fightPair(ctx, a, d) {__u[1752]=1;
    const g = ctx.g;
    const ok = (o)=>Boolean(o && o.zone === 'battlefield' && chars(g, o).types.includes('Creature'));
    if (!ok(a) || !ok(d)) return;
    const pa = Math.max(0, power(g, a));
    const pd = Math.max(0, power(g, d));
    for (const [from, to, n] of [
        [
            a,
            d,
            pa
        ],
        [
            d,
            a,
            pd
        ]
    ]){__u[1753]=1;
        const dealt = dealDamage(g, from, {
            kind: 'permanent',
            object: to.id
        }, n, false, ctx.events);
        if (dealt > 0 && hasKeyword(g, from, 'lifelink')) gainLife(ctx, from.controller, dealt);
    }
}
function copiesNewTargetsForExtra(g, player) {__u[1754]=1;
    return abilitySources(g).some((id)=>{__u[1755]=1;
        const src = g.objects[id];
        return src.controller === player && objectAbilities(g, src).some((a)=>a.kind === 'static' && a.effect.type === 'replace_quantity' && a.effect.event === 'copies' && Boolean(a.effect.newTargetsForExtra));
    });
}
function copyEntersWith(ctx, except, face, player, original) {__u[1756]=1;
    if (!except?.entersWith?.length) return undefined;
    const out = {};
    for (const w of except.entersWith){__u[1757]=1;
        if (w.ifType && !face?.types.includes(w.ifType)) continue;
        if (w.ifControlled && original?.controller !== player) continue;
        const amount = w.amount === 'X' ? ctx.x : w.amount;
        const n = replaceQuantity(ctx.g, 'counters', amount, {
            player,
            counter: w.counter
        });
        if (n > 0) out[w.counter] = (out[w.counter] ?? 0) + n;
    }
    return out;
}
function lookAtTop(ctx, n, kind, reorder = false, owner, fateseal = false) {__u[1758]=1;
    const library = zoneList(ctx.g, 'library', owner ?? ctx.controller);
    const looked = library.slice(0, n);
    if (!looked.length) return true;
    const answer = ctx.answer?.kind === kind ? ctx.answer : null;
    if (!answer) return {
        ask: kind === 'scry' ? {
            kind,
            player: ctx.controller,
            objects: looked,
            ...reorder ? {
                reorder: true
            } : {}
        } : {
            kind,
            player: ctx.controller,
            objects: looked
        }
    };
    const top = answer.top;
    const away = answer.kind === 'scry' ? answer.bottom : answer.graveyard;
    if (reorder && away.length) throw new RulesError('Put them all back on top, in any order.');
    if (reorder) {__u[1759]=1;
        if (top.length !== looked.length || new Set(top).size !== top.length || !top.every((id)=>looked.includes(id))) throw new RulesError(`Put the ${looked.length} card(s) back on top.`);
        library.splice(0, looked.length, ...top);
        return true;
    }
    const all = [
        ...top,
        ...away
    ];
    if (all.length !== looked.length || new Set(all).size !== all.length || !all.every((id)=>looked.includes(id))) {__u[1760]=1;
        throw new RulesError(`Put each of the ${looked.length} card(s) somewhere.`);
    }
    library.splice(0, looked.length);
    library.unshift(...top);
    if (answer.kind === 'scry') library.push(...away);
    else for (const id of away)moveObject(ctx.g, id, 'graveyard', ctx.events);
    if (fateseal) return true;
    const log = ctx.g.turnLog;
    const firstSurveil = answer.kind !== 'scry' && !(log.surveilled ?? []).includes(ctx.controller);
    if (answer.kind !== 'scry' && firstSurveil) log.surveilled = [
        ...log.surveilled ?? [],
        ctx.controller
    ];
    ctx.events.push(answer.kind === 'scry' ? {
        type: 'scried',
        player: ctx.controller,
        top: top.length,
        bottom: away.length
    } : {
        type: 'surveilled',
        player: ctx.controller,
        top: top.length,
        graveyard: away.length,
        ...firstSurveil ? {
            first: true
        } : {}
    });
    return true;
}
function describeEffects(list) {__u[1761]=1;
    const one = (e)=>e.type === 'lose_life' && e.paid && typeof e.amount === 'number' ? `pay ${e.amount} life` : e.type === 'manual' ? `by hand: “${String(e.text)}”` : e.type.replace(/_/g, ' ');
    return list.map(one).join(', ');
}
function describeSearch(node, count) {__u[1762]=1;
    const to = {
        hand: 'into your hand',
        battlefield: 'onto the battlefield',
        graveyard: 'into your graveyard',
        library: 'on top',
        exile: 'into exile'
    }[String(node.to)];
    const many = count >= 999 ? 'any number of cards' : `${node.upTo ? 'up to ' : ''}${count === 1 ? 'a card' : `${count} cards`}`;
    return `Search your library for ${many} and put ${count === 1 ? 'it' : 'them'} ${to}.`;
}
function subjectMatches(check, subject, o, opts = {}) {__u[1763]=1;
    if (subject.ref === 'self') return o.id === check.source.id;
    if (subject.ref === 'target') {__u[1764]=1;
        const t = check.targets?.[subject.index]?.[0];
        return Boolean(t && t.kind === 'object' && t.id === o.id && (t.zcc === o.zcc || t.zcc === battlefieldZcc(check.g, o)));
    }
    if (subject.ref === 'attached') {__u[1765]=1;
        const last = check.g.lastKnown?.[check.source.id];
        const at = check.source.attachedTo ?? (check.sourceLeft && last && last.zcc === check.source.zcc - 1 ? last.attachedTo : undefined);
        return Boolean(at && at.id === o.id && (at.zcc === o.zcc || at.zcc === battlefieldZcc(check.g, o)));
    }
    if (subject.ref !== 'all') return false;
    const filter = {
        ...subject.filter
    };
    return matchesFilter(check.g, o, filter, {
        controller: check.controller,
        source: check.source,
        ...opts.anyZone ? {
            anyZone: true
        } : {},
        ...opts.lastController ? {
            lastController: opts.lastController
        } : {},
        ...opts.lookBack ? {
            lookBack: true
        } : {}
    });
}
const refTo = (o)=>({
        id: o.id,
        zcc: o.zcc
    });
const ofKind = (t, e)=>typeof t.combat !== 'boolean' || t.combat === Boolean(e.combat);
const triggers = {
    enters (t, check) {__u[1766]=1;
        const e = check.event;
        if (check.sourceLeft) return [];
        const id = e.type === 'created' ? e.object : e.type === 'moved' && e.to === 'battlefield' ? e.object : null;
        const o = id ? check.g.objects[id] : undefined;
        if (!o || o.zone !== 'battlefield' || !subjectMatches(check, t.subject, o)) return [];
        if (t.untapped && o.tapped) return [];
        if (t.tapped && !o.tapped) return [];
        if (t.fromZone && !(e.type === 'moved' && e.from === t.fromZone)) return [];
        if (t.notBySource && e.type === 'moved' && e.by?.id === check.source.id && e.by.zcc === check.source.zcc) return [];
        if (t.batch) {__u[1767]=1;
            const all = (check.batch ?? [
                e
            ]).filter((x)=>{__u[1768]=1;
                const xid = x.type === 'created' ? x.object : x.type === 'moved' && x.to === 'battlefield' ? x.object : null;
                const xo = xid ? check.g.objects[xid] : undefined;
                return Boolean(xo && xo.zone === 'battlefield' && subjectMatches(check, t.subject, xo));
            });
            const created = all.flatMap((x)=>{__u[1769]=1;
                const xid = x.type === 'created' ? x.object : x.type === 'moved' ? x.object : null;
                const xo = xid ? check.g.objects[xid] : undefined;
                return xo ? [
                    refTo(xo)
                ] : [];
            });
            if (t.firstEachTurn && tokensCreated(check.g, check.controller) !== all.length) return [];
            return all[0] === e ? [
                {
                    amount: all.length,
                    created
                }
            ] : [];
        }
        return [
            {
                object: refTo(o),
                player: o.controller
            }
        ];
    },
    milled (t, check) {__u[1770]=1;
        const e = check.event;
        if (e.type !== 'milled') return [];
        if (t.who === 'opponent' && e.player === check.controller) return [];
        if (t.who === 'you' && e.player !== check.controller) return [];
        const cards = e.objects.flatMap((id)=>{__u[1771]=1;
            const o = check.g.objects[id];
            return o && o.zone === 'graveyard' && (!t.filter || matchesFilter(check.g, o, t.filter, {
                controller: check.controller,
                anyZone: true
            })) ? [
                o
            ] : [];
        });
        if (!cards.length) return [];
        return t.batch ? [
            {
                player: e.player,
                amount: cards.length
            }
        ] : cards.map((o)=>({
                object: refTo(o),
                player: e.player
            }));
    },
    dies (t, check) {__u[1772]=1;
        const e = check.event;
        if (e.type !== 'moved' || e.from !== 'battlefield' || e.to !== 'graveyard' || e.meldPart) return [];
        const o = check.g.objects[e.object];
        if (!o) return [];
        const lki = {
            counters: e.counters ?? {}
        };
        if (!subjectMatches(check, t.subject, o, {
            anyZone: true,
            lastController: e.controller,
            lookBack: true
        })) return [];
        if (t.ownGraveyard && o.owner !== e.controller) return [];
        if (t.batch) {__u[1773]=1;
            const together = (check.batch ?? [
                e
            ]).filter((x)=>{__u[1774]=1;
                if (x.type !== 'moved' || x.from !== 'battlefield' || x.to !== 'graveyard' || x.meldPart) return false;
                const xo = check.g.objects[x.object];
                return Boolean(xo && subjectMatches(check, t.subject, xo, {
                    anyZone: true,
                    lastController: x.controller,
                    lookBack: true
                }));
            });
            const power = together.reduce((n, x)=>n + (x.type === 'moved' ? Math.max(0, check.g.lastKnown?.[x.object]?.power ?? 0) : 0), 0);
            return together[0] === e ? [
                {
                    power
                }
            ] : [];
        }
        return [
            {
                object: refTo(o),
                lki,
                player: e.controller,
                ...t.subject?.ref === 'attached' ? {
                    auraFind: true
                } : {}
            }
        ];
    },
    leaves (t, check) {__u[1775]=1;
        const e = check.event;
        const fits = (x)=>x.type === 'moved' && x.from === 'battlefield' && !x.meldPart && (!Array.isArray(t.toZones) || t.toZones.includes(x.to)) && !(t.withoutDying && x.to === 'graveyard');
        if (!fits(e) || e.type !== 'moved') return [];
        const o = check.g.objects[e.object];
        if (!o) return [];
        const lki = {
            counters: e.counters ?? {}
        };
        if (!subjectMatches(check, t.subject, o, {
            anyZone: true,
            lastController: e.controller,
            lookBack: true
        })) return [];
        if (t.batch) {__u[1776]=1;
            const first = (check.batch ?? [
                e
            ]).find((x)=>{__u[1777]=1;
                if (!fits(x) || x.type !== 'moved') return false;
                const xo = check.g.objects[x.object];
                return Boolean(xo && subjectMatches(check, t.subject, xo, {
                    anyZone: true,
                    lastController: x.controller,
                    lookBack: true
                }));
            });
            return first === e ? [
                {}
            ] : [];
        }
        return [
            {
                object: refTo(o),
                lki,
                player: e.controller,
                ...t.subject?.ref === 'attached' ? {
                    auraFind: true
                } : {}
            }
        ];
    },
    attacks (t, check) {__u[1778]=1;
        const e = check.event;
        if (e.type !== 'attacks_declared' || check.sourceLeft) return [];
        if (t.alone && e.attacks.length !== 1) return [];
        return e.attacks.flatMap(({ attacker, target })=>{__u[1779]=1;
            const o = check.g.objects[attacker];
            if (!o || !subjectMatches(check, t.subject, o)) return [];
            if (t.defender === 'player' && target.kind !== 'player') return [];
            if (t.defender === 'opponent' && (target.kind !== 'player' || target.player === check.controller)) return [];
            if (t.defender === 'most_life') {__u[1780]=1;
                if (target.kind !== 'player') return [];
                const most = Math.max(...livePlayers(check.g).map((p)=>check.g.players[p].life));
                if (check.g.players[target.player].life < most) return [];
            }
            if (t.withGreaterPower && !e.attacks.some((x)=>x.attacker !== o.id && check.g.objects[x.attacker] && power(check.g, check.g.objects[x.attacker]) > power(check.g, o))) return [];
            if (typeof t.withOthers === 'number' && e.attacks.length < t.withOthers + 1) return [];
            if (t.withOther && !e.attacks.some((x)=>x.attacker !== o.id && check.g.objects[x.attacker] && matchesFilter(check.g, check.g.objects[x.attacker], t.withOther, {
                    controller: check.controller,
                    source: check.source
                }))) return [];
            if (t.defender === 'you' && (target.kind === 'player' ? target.player !== check.controller : check.g.objects[target.object]?.controller !== check.controller)) return [];
            if (t.defender === 'you_only' && (target.kind !== 'player' || target.player !== check.controller)) return [];
            if (t.firstEachTurn && attacksBy(check.g, o).length !== 1) return [];
            if (t.saddled && o.saddledTurn !== check.g.turn) return [];
            if (t.defender === 'enchanted' && (target.kind !== 'player' || target.player !== check.source.attachedToPlayer)) return [];
            const player = target.kind === 'player' ? target.player : check.g.objects[target.object]?.controller;
            return [
                {
                    object: refTo(o),
                    ...player ? {
                        player
                    } : {}
                }
            ];
        });
    },
    blocks (t, check) {__u[1781]=1;
        const e = check.event;
        if (e.type !== 'blocks_declared' || check.sourceLeft) return [];
        if (t.orBlocked && t.other) {__u[1782]=1;
            const each = [];
            const fits = (id)=>Boolean(check.g.objects[id] && matchesFilter(check.g, check.g.objects[id], t.other, {
                    controller: check.controller,
                    source: check.source
                }));
            for (const { blocker, attacker } of e.blocks){__u[1783]=1;
                const b = check.g.objects[blocker];
                const a = check.g.objects[attacker];
                if (!a || !b) continue;
                if (subjectMatches(check, t.subject, b) && fits(attacker)) each.push({
                    object: refTo(a)
                });
                if (subjectMatches(check, t.subject, a) && fits(blocker)) each.push({
                    object: refTo(b),
                    player: b.controller
                });
            }
            return each;
        }
        const out = new Map();
        for (const { blocker, attacker } of e.blocks){__u[1784]=1;
            const o = check.g.objects[blocker];
            const blockedOk = !t.blocked || Boolean(check.g.objects[attacker] && matchesFilter(check.g, check.g.objects[attacker], t.blocked, {
                controller: check.controller,
                source: check.source
            }));
            if (o && blockedOk && subjectMatches(check, t.subject, o)) out.set(o.id, {
                object: refTo(t.blocked ? check.g.objects[attacker] : o)
            });
            const a = check.g.objects[attacker];
            if (t.orBlocked && a && subjectMatches(check, t.subject, a)) out.set(a.id, {
                object: refTo(a)
            });
        }
        return [
            ...out.values()
        ];
    },
    becomes_blocked (t, check) {__u[1785]=1;
        const e = check.event;
        if (e.type !== 'blocks_declared' || check.sourceLeft) return [];
        const once = new Map();
        const each = [];
        for (const { blocker, attacker } of e.blocks){__u[1786]=1;
            const a = check.g.objects[attacker];
            const b = check.g.objects[blocker];
            if (!a || !b || !subjectMatches(check, t.subject, a)) continue;
            if (t.by) {__u[1787]=1;
                if (matchesFilter(check.g, b, t.by, {
                    controller: check.controller,
                    source: check.source
                })) each.push({
                    object: refTo(b),
                    player: b.controller
                });
            } else once.set(a.id, {
                object: refTo(a),
                player: b.controller
            });
        }
        return t.by ? each : [
            ...once.values()
        ];
    },
    becomes_target (t, check) {__u[1788]=1;
        const e = check.event;
        if (e.type !== 'became_target' || check.sourceLeft) return [];
        if (t.by === 'opponent' && e.controller === check.controller) return [];
        if (t.by === 'you' && e.controller !== check.controller) return [];
        if (t.targetedBy === 'spell' && !e.spell) return [];
        if (t.targetedBy === 'ability' && !e.entry) return [];
        if (t.firstEachTurn && !e.first) return [];
        const o = check.g.objects[e.object];
        if (!o || !subjectMatches(check, t.subject, o)) return [];
        const spell = e.spell ? check.g.objects[e.spell] : undefined;
        if (Array.isArray(t.spellTypes) && !(spell && chars(check.g, spell).types.some((x)=>t.spellTypes.includes(x)))) return [];
        return [
            {
                player: e.controller,
                ...spell ? {
                    object: refTo(spell)
                } : {},
                ...e.entry ? {
                    entry: e.entry
                } : {},
                targeted: refTo(o)
            }
        ];
    },
    deals_combat_damage (t, check) {__u[1789]=1;
        const e = check.event;
        if (t.to === 'creature') {__u[1790]=1;
            if (e.type !== 'damage' || !e.combat || e.to.kind !== 'permanent' || check.sourceLeft) return [];
            const src = check.g.objects[e.source];
            const hit = check.g.objects[e.to.object];
            if (!src || !hit || !subjectMatches(check, t.subject, src, {
                anyZone: true
            })) return [];
            return chars(check.g, hit).types.includes('Creature') ? [
                {
                    object: refTo(hit),
                    amount: e.amount
                }
            ] : [];
        }
        if ((t.to === 'player_or_planeswalker' || t.to === 'player_or_battle') && e.type === 'damage' && e.combat && e.to.kind === 'permanent' && !check.sourceLeft) {__u[1791]=1;
            const src = check.g.objects[e.source];
            const hit = check.g.objects[e.to.object];
            if (!src || !hit || !subjectMatches(check, t.subject, src, {
                anyZone: true
            })) return [];
            return chars(check.g, hit).types.includes(t.to === 'player_or_battle' ? 'Battle' : 'Planeswalker') ? [
                {
                    object: refTo(src),
                    player: hit.controller,
                    amount: e.amount
                }
            ] : [];
        }
        if (e.type !== 'damage' || !e.combat || e.to.kind !== 'player' || check.sourceLeft) return [];
        if (t.to === 'enchanted' && e.to.player !== check.source.attachedToPlayer) return [];
        const hitPlayer = e.to.player;
        if (t.to === 'target' && !check.targets?.[Number(t.index ?? 0)]?.some((x)=>x.kind === 'player' && x.player === hitPlayer)) return [];
        if (t.to === 'opponent' && e.to.player === check.controller) return [];
        const o = check.g.objects[e.source];
        return o && subjectMatches(check, t.subject, o, {
            anyZone: true
        }) ? [
            {
                object: refTo(o),
                player: e.to.player,
                amount: e.amount
            }
        ] : [];
    },
    state (t, check) {__u[1792]=1;
        if (check.sourceLeft || check.event !== check.batch?.[0]) return [];
        const ctx = {
            g: check.g,
            controller: check.controller,
            source: check.source,
            events: [],
            targets: [],
            x: 0,
            memo: {}
        };
        if (!evalCondition(t.condition, ctx)) return [];
        const src = check.source;
        const waiting = check.g.triggers.some((x)=>x.source.id === src.id && x.ability.trigger === t) || check.g.stack.some((x)=>x.kind === 'ability' && x.source.id === src.id && x.trigger?.state === true);
        return waiting ? [] : [
            {
                state: true
            }
        ];
    },
    either (t, check) {__u[1793]=1;
        return (t.of ?? []).flatMap((sub)=>matchTrigger(sub, check));
    },
    becomes_tapped (t, check) {__u[1794]=1;
        const e = check.event;
        if (e.type !== 'tapped' || e.tapped === Boolean(t.untapped) || check.sourceLeft) return [];
        const o = check.g.objects[e.object];
        return o && subjectMatches(check, t.subject, o) ? [
            {
                object: refTo(o),
                player: o.controller
            }
        ] : [];
    },
    day_night_changed (t, check) {__u[1795]=1;
        const e = check.event;
        return e.type === 'day_night' && e.from && !check.sourceLeft ? [
            {}
        ] : [];
    },
    counters_removed (t, check) {__u[1796]=1;
        const e = check.event;
        if (e.type !== 'counters' || e.delta >= 0 || e.object !== check.source.id || check.sourceLeft || t.counter !== undefined && e.counter !== t.counter) return [];
        const together = (check.batch ?? [
            e
        ]).filter((x)=>x.type === 'counters' && x.delta < 0 && x.object === e.object && (t.counter === undefined || x.counter === e.counter));
        if (together[0] !== e) return [];
        return [
            {
                object: refTo(check.source),
                amount: -together.reduce((n, x)=>n + (x.type === 'counters' ? x.delta : 0), 0)
            }
        ];
    },
    last_counter_removed (t, check) {__u[1797]=1;
        const e = check.event;
        if (e.type !== 'counters' || e.delta >= 0 || e.object !== check.source.id || e.counter !== t.counter || check.sourceLeft) return [];
        return (check.source.counters[String(t.counter)] ?? 0) === 0 ? [
            {
                object: refTo(check.source)
            }
        ] : [];
    },
    turned_face_up (t, check) {__u[1798]=1;
        const e = check.event;
        if (e.type !== 'turned_face_up' || check.sourceLeft) return [];
        const o = check.g.objects[e.object];
        return o && subjectMatches(check, t.subject, o) ? [
            {
                object: refTo(o)
            }
        ] : [];
    },
    becomes_level (t, check) {__u[1799]=1;
        const e = check.event;
        if (e.type !== 'class_level' || e.object !== check.source.id || e.level !== Number(t.level) || check.sourceLeft) return [];
        return [
            {
                object: refTo(check.source)
            }
        ];
    },
    chapter (t, check) {__u[1800]=1;
        const e = check.event;
        if (e.type !== 'counters' || e.counter !== 'lore' || e.delta <= 0 || e.object !== check.source.id || check.sourceLeft) return [];
        const after = check.source.counters.lore ?? 0;
        const before = after - e.delta;
        const exact = hasReadAhead(check.g, check.source) && Boolean(check.g.turnLog.entered?.[check.source.controller]?.includes(check.source.id));
        return t.chapters.some((n)=>before < n && after >= n && (!exact || after === n)) ? [
            {
                object: refTo(check.source)
            }
        ] : [];
    },
    deals_damage (t, check) {__u[1801]=1;
        const e = check.event;
        if (e.type !== 'damage' || !ofKind(t, e) || check.sourceLeft) return [];
        if (t.to === 'creature') {__u[1802]=1;
            if (e.to.kind !== 'permanent') return [];
            const src = check.g.objects[e.source];
            const hit = check.g.objects[e.to.object];
            if (!src || !hit || !subjectMatches(check, t.subject, src, {
                anyZone: true
            }) || !chars(check.g, hit).types.includes('Creature')) return [];
            if (t.hitFilter && !matchesFilter(check.g, hit, t.hitFilter, {
                controller: check.controller,
                source: check.source
            })) return [];
            return [
                {
                    object: refTo(hit),
                    amount: e.amount
                }
            ];
        }
        if (t.to === 'creatures') {__u[1803]=1;
            const src = check.g.objects[e.source];
            if (e.to.kind !== 'permanent' || !src || !subjectMatches(check, t.subject, src, {
                anyZone: true
            })) return [];
            const hits = (check.batch ?? [
                e
            ]).filter((x)=>x.type === 'damage' && x.source === e.source && x.to.kind === 'permanent' && ofKind(t, x) && Boolean(check.g.objects[x.to.object] && chars(check.g, check.g.objects[x.to.object]).types.includes('Creature')));
            return hits[0] === e ? [
                {
                    object: refTo(src),
                    amount: hits.reduce((n, x)=>n + x.amount, 0)
                }
            ] : [];
        }
        if (t.to === 'player' || t.to === 'opponent' || t.to === 'you') {__u[1804]=1;
            if (e.to.kind !== 'player' || t.to === 'opponent' && e.to.player === check.controller || t.to === 'you' && e.to.player !== check.controller) return [];
            const to = e.to.player;
            const hits = (check.batch ?? [
                e
            ]).filter((x)=>x.type === 'damage' && x.source === e.source && x.combat === e.combat && x.to.kind === 'player' && x.to.player === to);
            if (hits[0] !== e) return [];
            const src = check.g.objects[e.source];
            const amount = hits.reduce((n, x)=>n + x.amount, 0);
            if (typeof t.atLeast === 'number' && amount < t.atLeast) return [];
            return src && subjectMatches(check, t.subject, src, {
                anyZone: true
            }) ? [
                {
                    object: refTo(src),
                    player: t.to === 'you' ? src.controller : to,
                    amount
                }
            ] : [];
        }
        const together = (check.batch ?? [
            e
        ]).filter((x)=>x.type === 'damage' && x.source === e.source && x.combat === e.combat);
        if (together[0] !== e) return [];
        const o = check.g.objects[e.source];
        const amount = together.reduce((n, x)=>n + x.amount, 0);
        return o && subjectMatches(check, t.subject, o, {
            anyZone: true
        }) ? [
            {
                object: refTo(o),
                amount
            }
        ] : [];
    },
    dealt_damage (t, check) {__u[1805]=1;
        const e = check.event;
        if (e.type !== 'damage' || e.to.kind !== 'permanent' || check.sourceLeft) return [];
        const to = e.to.object;
        const together = (check.batch ?? [
            e
        ]).filter((x)=>x.type === 'damage' && x.to.kind === 'permanent' && x.to.object === to && (!t.perSource || x.source === e.source) && ofKind(t, x));
        if (together[0] !== e) return [];
        const o = check.g.objects[to];
        const amount = together.reduce((n, x)=>n + x.amount, 0);
        const src = check.g.objects[e.source];
        const by = t.perSource && src ? {
            player: src.controller
        } : {};
        if (typeof t.atLeast === 'number' && amount < t.atLeast) return [];
        return o && subjectMatches(check, t.subject, o, {
            anyZone: true
        }) ? [
            {
                object: refTo(o),
                amount,
                ...by
            }
        ] : [];
    },
    player_dealt_damage (t, check) {__u[1806]=1;
        const e = check.event;
        if (e.type !== 'damage' || e.to.kind !== 'player' || check.sourceLeft) return [];
        if (t.who === 'opponent' ? e.to.player === check.controller : e.to.player !== (t.who === 'enchanted' ? check.source.attachedToPlayer : check.controller)) return [];
        if (!ofKind(t, e)) return [];
        const player = e.to.player;
        if (t.batch) {__u[1807]=1;
            const all = (check.batch ?? [
                e
            ]).filter((x)=>x.type === 'damage' && x.to.kind === 'player' && x.to.player !== check.controller && ofKind(t, x));
            return all[0] === e ? [
                {
                    amount: all.reduce((n, x)=>n + x.amount, 0)
                }
            ] : [];
        }
        const together = (check.batch ?? [
            e
        ]).filter((x)=>x.type === 'damage' && x.to.kind === 'player' && x.to.player === player && ofKind(t, x));
        if (together[0] !== e) return [];
        return [
            {
                player,
                amount: together.reduce((n, x)=>n + x.amount, 0)
            }
        ];
    },
    lose_life (t, check) {__u[1808]=1;
        const e = check.event;
        if (e.type !== 'life' || e.delta >= 0 || check.sourceLeft) return [];
        if (t.who === 'you' ? e.player !== check.controller : t.who !== 'any' && e.player === check.controller) return [];
        if (t.firstEachTurn && !e.firstLoss) return [];
        return [
            {
                player: e.player,
                amount: -e.delta
            }
        ];
    },
    counters_spell (t, check) {__u[1809]=1;
        const e = check.event;
        if (e.type !== 'countered' || !e.by || check.sourceLeft) return [];
        if (t.who === 'you' ? e.by !== check.controller : t.who === 'opponent' ? e.by === check.controller : false) return [];
        return [
            {
                player: e.by
            }
        ];
    },
    spell_countered (_t, check) {__u[1810]=1;
        const e = check.event;
        if (e.type !== 'countered' || !e.caster || e.caster !== check.controller || check.sourceLeft) return [];
        return [
            {
                player: e.caster
            }
        ];
    },
    phase (t, check) {__u[1811]=1;
        const e = check.event;
        if (e.type !== 'step' || e.step !== t.step || check.sourceLeft) return [];
        const active = check.g.active;
        if (t.whose === 'you' && active !== check.controller) return [];
        if (t.whose === 'opponent' && active === check.controller) return [];
        if (t.whose === 'enchanted' && active !== check.source.attachedToPlayer) return [];
        if (t.whose === 'chosen' && active !== check.source.chosen?.player) return [];
        if (t.whose === 'monarch' && active !== check.g.monarch) return [];
        if (t.whose === 'attached_controller') {__u[1812]=1;
            const r = check.source.attachedTo;
            const host = r ? check.g.objects[r.id] : undefined;
            if (!host || host.zcc !== r.zcc || host.controller !== active) return [];
        }
        return [
            {
                player: active
            }
        ];
    },
    player_attacked (t, check) {__u[1813]=1;
        const e = check.event;
        if (e.type !== 'attacks_declared' || check.sourceLeft) return [];
        const defender = check.source.attachedToPlayer;
        if (!defender || !e.attacks.some(({ target })=>target.kind === 'player' && target.player === defender)) return [];
        if (t.by === 'you' && check.g.active !== check.controller) return [];
        return [
            {
                player: check.g.active
            }
        ];
    },
    damage_prevented (_t, check) {__u[1814]=1;
        const e = check.event;
        if (e.type !== 'prevented' || check.sourceLeft || e.amount <= 0 || e.to?.kind !== 'player' || e.to.player !== check.controller) return [];
        return [
            {
                player: e.to.player,
                amount: e.amount,
                object: {
                    id: e.source,
                    zcc: check.g.objects[e.source]?.zcc ?? 0
                }
            }
        ];
    },
    gain_life (t, check) {__u[1815]=1;
        const e = check.event;
        if (e.type !== 'life' || e.delta <= 0 || check.sourceLeft || (t.who === 'opponent' ? e.player === check.controller : e.player !== check.controller)) return [];
        if (t.firstEachTurn && !e.firstGain) return [];
        return [
            {
                player: e.player,
                amount: e.delta
            }
        ];
    },
    draw (t, check) {__u[1816]=1;
        const e = check.event;
        if (e.type !== 'drew' || check.sourceLeft) return [];
        if (t.who === 'any' ? false : t.who === 'opponent' ? e.player === check.controller : e.player !== (t.who === 'enchanted' ? check.source.attachedToPlayer : check.controller)) return [];
        if (t.nth && e.nth !== t.nth) return [];
        if (t.exceptFirstInDrawStep && e.firstInDrawStep) return [];
        return [
            {
                player: e.player
            }
        ];
    },
    you_attack (t, check) {__u[1817]=1;
        const e = check.event;
        if (e.type !== 'attacks_declared' || check.sourceLeft || !e.attacks.length) return [];
        if (t.opponent) {__u[1818]=1;
            const g = check.g;
            if (g.active === check.controller) return [];
            const atYou = e.attacks.filter(({ target })=>target.kind === 'player' ? target.player === check.controller : t.atYou === 'or_planeswalkers' && g.objects[target.object]?.controller === check.controller);
            return atYou.length >= Number(t.min ?? 1) ? [
                {
                    player: g.active
                }
            ] : [];
        }
        if (!t.anyone && check.g.active !== check.controller) return [];
        if (t.other && check.g.active === check.controller) return [];
        const matching = t.filter ? e.attacks.filter(({ attacker })=>check.g.objects[attacker] && matchesFilter(check.g, check.g.objects[attacker], t.filter, {
                controller: check.controller,
                source: check.source ?? null
            })) : e.attacks;
        const attacks = t.atOpponents ? matching.filter(({ target })=>target.kind === 'player' && target.player !== check.controller) : matching;
        if (!attacks.length) return [];
        if (t.perPlayer) {__u[1819]=1;
            const count = new Map();
            for (const { target } of attacks)if (target.kind === 'player') count.set(target.player, (count.get(target.player) ?? 0) + 1);
            return [
                ...count
            ].filter(([, n])=>n >= Number(t.min ?? 1)).map(([player])=>({
                    player
                }));
        }
        if (typeof t.min === 'number' && attacks.length < t.min) return [];
        return t.anyone ? [
            {
                player: check.g.active,
                amount: attacks.length
            }
        ] : [
            {
                amount: attacks.length
            }
        ];
    },
    unblocked (t, check) {__u[1820]=1;
        const e = check.event;
        const c = check.g.combat;
        if (e.type !== 'blockers_done' || check.sourceLeft || !c) return [];
        const hits = Object.entries(c.attackers).flatMap(([id, a])=>{__u[1821]=1;
            const o = check.g.objects[id];
            if (!o || o.zcc !== a.zcc || a.blocked || !subjectMatches(check, t.subject, o)) return [];
            if (t.you) return a.target.kind === 'player' && a.target.player === check.controller ? [
                {
                    object: refTo(o),
                    player: o.controller
                }
            ] : [];
            const player = a.target.kind === 'player' ? a.target.player : check.g.objects[a.target.object]?.controller;
            return [
                {
                    object: refTo(o),
                    ...player ? {
                        player
                    } : {}
                }
            ];
        });
        if (t.batch) return hits.length ? [
            {
                player: hits[0].player
            }
        ] : [];
        return hits;
    },
    combat_damage_batch (t, check) {__u[1822]=1;
        const e = check.event;
        if (e.type !== 'damage' || !e.combat || e.to.kind !== 'player' || check.sourceLeft) return [];
        const to = e.to.player;
        if (t.to === 'opponent' && to === check.controller) return [];
        const matches = (x)=>{__u[1823]=1;
            if (x.type !== 'damage' || !x.combat || x.to.kind !== 'player' || t.to !== 'any' && x.to.player !== to) return false;
            const src = check.g.objects[x.source];
            return Boolean(src && matchesFilter(check.g, src, t.filter, {
                controller: check.controller,
                source: check.source,
                anyZone: true
            }));
        };
        if (t.to === 'you' && to !== check.controller) return [];
        const batch = (check.batch ?? [
            e
        ]).filter(matches);
        if (batch[0] !== e) return [];
        if (t.to === 'any') return [
            {}
        ];
        if (t.to === 'you') {__u[1824]=1;
            const by = new Map();
            for (const x of batch){__u[1825]=1;
                if (x.type !== 'damage') continue;
                const c = check.g.objects[x.source]?.controller;
                if (c) by.set(c, (by.get(c) ?? 0) + x.amount);
            }
            return [
                ...by
            ].map(([player, amount])=>({
                    player,
                    amount
                }));
        }
        return [
            {
                player: to,
                amount: batch.reduce((n, x)=>n + (x.type === 'damage' ? x.amount : 0), 0)
            }
        ];
    },
    leave_graveyard (t, check) {__u[1826]=1;
        const e = check.event;
        const from = t.from ?? [
            'graveyard'
        ];
        const left = (x)=>x.type === 'moved' && from.includes(x.from) && (!t.to || x.to === t.to);
        if (!left(e) || check.sourceLeft) return [];
        const mine = (x)=>{__u[1827]=1;
            if (x.type !== 'moved' || !left(x)) return false;
            const o = check.g.objects[x.object];
            return Boolean(o && o.owner === check.controller && (!t.filter || matchesFilter(check.g, o, t.filter, {
                controller: check.controller,
                anyZone: true
            })));
        };
        if (t.each) return mine(e) ? [
            {
                object: {
                    id: e.object,
                    zcc: check.g.objects[e.object].zcc
                }
            }
        ] : [];
        const batch = (check.batch ?? [
            e
        ]).filter(mine);
        return batch[0] === e ? [
            {}
        ] : [];
    },
    discard (t, check) {__u[1828]=1;
        const e = check.event;
        if (e.type !== 'discarded' || check.sourceLeft || t.other && e.object === check.source.id) return [];
        if (t.who === 'you' && e.player !== check.controller) return [];
        if (t.who === 'opponent' && e.player === check.controller) return [];
        const ok = (id)=>{__u[1829]=1;
            const x = check.g.objects[id];
            return !t.filter || Boolean(x && matchesFilter(check.g, x, t.filter, {
                controller: check.controller,
                anyZone: true
            }));
        };
        if (!ok(e.object)) return [];
        if (t.batch) {__u[1830]=1;
            const together = (check.batch ?? [
                e
            ]).filter((x)=>x.type === 'discarded' && (t.allPlayers || x.player === e.player) && ok(x.object));
            if (together[0] !== e) return [];
            const cards = together.flatMap((x)=>x.type === 'discarded' && check.g.objects[x.object] ? [
                    refTo(check.g.objects[x.object])
                ] : []);
            return [
                {
                    player: e.player,
                    amount: together.length,
                    created: cards
                }
            ];
        }
        const o = check.g.objects[e.object];
        return [
            {
                player: e.player,
                ...o ? {
                    object: refTo(o)
                } : {}
            }
        ];
    },
    unattached (t, check) {__u[1831]=1;
        const e = check.event;
        if (e.type !== 'unattached' || e.object !== check.source.id) return [];
        return [
            {
                object: {
                    id: e.from,
                    zcc: e.fromZcc
                }
            }
        ];
    },
    coin_flipped (t, check) {__u[1832]=1;
        const e = check.event;
        if (e.type !== 'coin_flip' || check.sourceLeft || !t.anyone && e.player !== check.controller) return [];
        if (t.won !== undefined && e.won !== t.won) return [];
        return [
            {
                player: e.player
            }
        ];
    },
    die_rolled (t, check) {__u[1833]=1;
        const e = check.event;
        if (e.type !== 'die_rolled' || check.sourceLeft || t.who === 'you' && e.player !== check.controller) return [];
        return [
            {
                player: e.player
            }
        ];
    },
    unlock_door (t, check) {__u[1834]=1;
        const e = check.event;
        return e.type === 'unlocked' && e.object === check.source.id && e.half === t.door && !check.sourceLeft ? [
            {
                object: refTo(check.source)
            }
        ] : [];
    },
    fully_unlocked (t, check) {__u[1835]=1;
        const e = check.event;
        if (e.type !== 'unlocked' || !e.full || e.player !== check.controller || check.sourceLeft) return [];
        if (t.self && e.object !== check.source.id) return [];
        const o = check.g.objects[e.object];
        return o ? [
            {
                object: refTo(o)
            }
        ] : [];
    },
    transforms (t, check) {__u[1836]=1;
        const e = check.event;
        return e.type === 'transformed' && e.object === check.source.id && !check.sourceLeft ? [
            {
                object: refTo(check.source)
            }
        ] : [];
    },
    crime (t, check) {__u[1837]=1;
        const e = check.event;
        if (e.type !== 'crime' || check.sourceLeft) return [];
        if (t.who === 'opponent') return e.player !== check.controller ? [
            {
                player: e.player
            }
        ] : [];
        return e.player === check.controller ? [
            {
                player: e.player
            }
        ] : [];
    },
    expend (t, check) {__u[1838]=1;
        const e = check.event;
        if (e.type !== 'cast' || e.player !== check.controller || check.sourceLeft || e.manaBefore === undefined) return [];
        const n = Number(t.n);
        return e.manaBefore < n && e.manaBefore + (e.manaSpent ?? 0) >= n ? [
            {
                player: e.player
            }
        ] : [];
    },
    dungeon_completed (t, check) {__u[1839]=1;
        const e = check.event;
        return e.type === 'dungeon_completed' && e.player === check.controller && !check.sourceLeft ? [
            {
                player: e.player
            }
        ] : [];
    },
    room () {__u[1840]=1;
        return [];
    },
    ring_tempted (t, check) {__u[1841]=1;
        const e = check.event;
        if (e.type !== 'ring_tempted' || e.player !== check.controller || check.sourceLeft) return [];
        if (t.chose && !e.object) return [];
        const o = e.object ? check.g.objects[e.object] : undefined;
        return [
            {
                player: e.player,
                ...o ? {
                    object: refTo(o)
                } : {}
            }
        ];
    },
    becomes_monstrous (t, check) {__u[1842]=1;
        const e = check.event;
        if (e.type !== 'became_monstrous' || e.object !== check.source.id || check.sourceLeft) return [];
        return [
            {
                object: refTo(check.source),
                amount: e.amount
            }
        ];
    },
    reflexive () {__u[1840]=1;
        return [];
    },
    mana_spent () {__u[1840]=1;
        return [];
    },
    tapped_for_mana () {__u[1840]=1;
        return [];
    },
    scry (t, check) {__u[1843]=1;
        const e = check.event;
        if (check.sourceLeft || e.type !== 'scried' && e.type !== 'surveilled' && e.type !== 'foraged') return [];
        if (e.player !== check.controller || !t.kinds.includes(e.type === 'scried' ? 'scry' : e.type === 'foraged' ? 'forage' : 'surveil')) return [];
        if (t.firstEachTurn && !(e.type === 'surveilled' && e.first)) return [];
        return [
            {
                player: e.player
            }
        ];
    },
    counters_put (t, check) {__u[1844]=1;
        const e = check.event;
        if (e.type === 'player_counters' && t.players && t.byYou && e.by === check.controller && e.delta > 0 && !check.sourceLeft && (t.counter === undefined || e.counter === t.counter)) {__u[1845]=1;
            const together = (check.batch ?? [
                e
            ]).filter((x)=>x.type === 'player_counters' && x.player === e.player && x.by === e.by && x.delta > 0 && (t.counter === undefined || x.counter === t.counter));
            if (together[0] !== e) return [];
            return [
                {
                    player: e.player,
                    amount: together.reduce((n, x)=>n + (x.type === 'player_counters' ? x.delta : 0), 0)
                }
            ];
        }
        if (e.type !== 'counters' || e.delta <= 0 || check.sourceLeft || t.counter !== undefined && e.counter !== t.counter) return [];
        if (t.byYou && e.by !== check.controller) return [];
        const o = check.g.objects[e.object];
        if (!o || !subjectMatches(check, t.subject, o)) return [];
        const together = (check.batch ?? [
            e
        ]).filter((x)=>x.type === 'counters' && x.delta > 0 && x.object === e.object && (t.counter === undefined || x.counter === e.counter) && (!t.byYou || x.by === check.controller));
        if (together[0] !== e) return [];
        if (t.firstEachTurn && check.g.turnLog.firstCounters?.[`${o.id}:${o.zcc}`] !== e) return [];
        const amount = together.reduce((n, x)=>n + (x.type === 'counters' ? x.delta : 0), 0);
        if (typeof t.reaches === 'number') {__u[1846]=1;
            const after = o.counters[e.counter] ?? 0;
            if (!(after - amount < t.reaches && after >= t.reaches)) return [];
        }
        if (t.each) return Array.from({
            length: amount
        }, ()=>({
                object: refTo(o),
                amount: 1
            }));
        return [
            {
                object: refTo(o),
                amount
            }
        ];
    },
    sacrificed (t, check) {__u[1847]=1;
        const e = check.event;
        if (e.type !== 'sacrificed') return [];
        if (t.who === 'opponent' ? e.player === check.controller : t.who !== 'any' && e.player !== check.controller) return [];
        const o = check.g.objects[e.object];
        if (!o) return [];
        if (t.other && o.id === check.source.id) return [];
        if (t.self && o.id !== check.source.id) return [];
        if (t.exploit && e.exploitedBy !== check.source.id) return [];
        if (t.filter && !matchesFilter(check.g, o, t.filter, {
            controller: check.controller,
            anyZone: true,
            lastController: e.player,
            lookBack: true
        })) return [];
        if (t.batch) {__u[1848]=1;
            const first = (check.batch ?? [
                e
            ]).find((x)=>{__u[1849]=1;
                if (x.type !== 'sacrificed') return false;
                if (t.who === 'opponent' ? x.player === check.controller : t.who !== 'any' && x.player !== check.controller) return false;
                const xo = check.g.objects[x.object];
                if (!xo || t.other && xo.id === check.source.id) return false;
                return !t.filter || matchesFilter(check.g, xo, t.filter, {
                    controller: check.controller,
                    anyZone: true,
                    lastController: x.player,
                    lookBack: true
                });
            });
            return first === e ? [
                {}
            ] : [];
        }
        return [
            {
                object: refTo(o),
                player: e.player
            }
        ];
    },
    exerted (t, check) {__u[1850]=1;
        const e = check.event;
        if (e.type !== 'exerted' || check.sourceLeft) return [];
        const o = check.g.objects[e.object];
        return o && subjectMatches(check, t.subject, o) ? [
            {
                object: refTo(o),
                player: e.player
            }
        ] : [];
    },
    explores (t, check) {__u[1851]=1;
        const e = check.event;
        if (e.type !== 'explored' || check.sourceLeft) return [];
        const o = check.g.objects[e.object];
        return o && subjectMatches(check, t.subject, o, {
            anyZone: true
        }) ? [
            {
                object: refTo(o)
            }
        ] : [];
    },
    proliferated (t, check) {__u[1852]=1;
        const e = check.event;
        if (e.type !== 'proliferated' || check.sourceLeft || e.player !== check.controller) return [];
        return [
            {
                player: e.player
            }
        ];
    },
    became_monarch (t, check) {__u[1853]=1;
        const e = check.event;
        if (e.type !== 'monarch' || check.sourceLeft) return [];
        if (t.who === 'you' ? e.player !== check.controller : t.who === 'opponent' ? e.player === check.controller : false) return [];
        return [
            {
                player: e.player
            }
        ];
    },
    searched (t, check) {__u[1854]=1;
        const e = check.event;
        if (e.type !== 'searched' || check.sourceLeft || e.owner !== e.player) return [];
        if (t.who === 'opponent' && e.player === check.controller) return [];
        return [
            {
                player: e.player
            }
        ];
    },
    land_played (t, check) {__u[1855]=1;
        const e = check.event;
        if (e.type !== 'land_played' || check.sourceLeft || t.other && e.object === check.source.id) return [];
        if (t.who === 'you' ? e.player !== check.controller : t.who === 'opponent' ? e.player === check.controller : false) return [];
        if (t.from && e.from !== t.from) return [];
        const o = check.g.objects[e.object];
        if (t.filter && (!o || !matchesFilter(check.g, o, t.filter, {
            controller: check.controller,
            anyZone: true
        }))) return [];
        return [
            {
                ...o ? {
                    object: refTo(o)
                } : {},
                player: e.player
            }
        ];
    },
    put_into_graveyard (t, check) {__u[1856]=1;
        const e = check.event;
        if (t.subject?.ref === 'all') {__u[1857]=1;
            if (e.type !== 'moved' || e.to !== 'graveyard' || check.sourceLeft || t.notFromBattlefield && e.from === 'battlefield' || t.fromZone && e.from !== t.fromZone) return [];
            const o = check.g.objects[e.object];
            const filter = t.subject.filter;
            if (!o || o.zone !== 'graveyard' || !matchesFilter(check.g, o, filter, {
                controller: check.controller,
                anyZone: true
            })) return [];
            if (t.batch) {__u[1858]=1;
                const matching = (check.batch ?? [
                    e
                ]).filter((x)=>{__u[1859]=1;
                    if (x.type !== 'moved' || x.to !== 'graveyard' || t.notFromBattlefield && x.from === 'battlefield' || t.fromZone && x.from !== t.fromZone) return false;
                    const xo = check.g.objects[x.object];
                    return Boolean(xo && xo.zone === 'graveyard' && matchesFilter(check.g, xo, filter, {
                        controller: check.controller,
                        anyZone: true
                    }));
                });
                if (matching[0] !== e) return [];
                if (t.firstEachTurn) {__u[1860]=1;
                    const first = putIntoGraveyard(check.g).find((x)=>(!filter.types || filter.types.some((ty)=>x.types.includes(ty))) && (filter.token === undefined || x.token === filter.token) && (!filter.owner || (filter.owner === 'you' ? x.owner === check.controller : x.owner !== check.controller)));
                    if (first?.event !== e) return [];
                }
                return [
                    t.fromZone ? {
                        created: matching.flatMap((x)=>x.type === 'moved' && check.g.objects[x.object] ? [
                                refTo(check.g.objects[x.object])
                            ] : [])
                    } : {}
                ];
            }
            return [
                {
                    object: refTo(o)
                }
            ];
        }
        if (e.type !== 'moved' || e.to !== 'graveyard' || e.object !== check.source.id || check.source.zone !== 'graveyard' || t.fromZone && e.from !== t.fromZone) return [];
        return [
            {
                object: refTo(check.source)
            }
        ];
    },
    clashed (t, check) {__u[1861]=1;
        const e = check.event;
        if (e.type !== 'clashed' || check.sourceLeft || e.player !== check.controller) return [];
        if (t.won && !e.won) return [];
        return [
            {
                player: e.player
            }
        ];
    },
    activate (t, check) {__u[1862]=1;
        const e = check.event;
        if (e.type !== 'ability_activated' || check.sourceLeft || !e.entry) return [];
        if (t.who === 'you' && e.player !== check.controller) return [];
        if (t.who === 'opponent' && e.player === check.controller) return [];
        if (t.loyalty && !e.loyalty) return [];
        if (typeof t.keyword === 'string' && !abilityOfKeyword(e.text, t.keyword)) return [];
        if (t.self && e.source !== check.source.id) return [];
        if (t.other && e.source === check.source.id) return [];
        if (t.firstEachTurn && (check.g.turnLog.cycled ?? []).find((c)=>c.player === e.player && (!t.other || c.source !== check.source.id))?.entry !== e.entry) return [];
        if (t.subject) {__u[1863]=1;
            const src = check.g.objects[e.source];
            const last = src && src.zone !== 'battlefield' ? check.g.lastKnown?.[src.id] : undefined;
            const lookBack = Boolean(last && last.zcc === src.zcc - 1);
            if (!src || !subjectMatches(check, t.subject, src, lookBack ? {
                lookBack: true,
                anyZone: true
            } : {})) return [];
        }
        return [
            {
                player: e.player,
                entry: e.entry
            }
        ];
    },
    cast (t, check) {__u[1864]=1;
        const e = check.event;
        if (e.type === 'copied' && t.orCopy && !check.sourceLeft) {__u[1865]=1;
            const copy = check.g.objects[e.object];
            if (!copy || copy.zone !== 'stack' || e.controller !== check.controller) return [];
            const filter = {
                ...t.filter,
                zone: 'stack'
            };
            return matchesFilter(check.g, copy, filter, {
                controller: check.controller,
                source: check.source
            }) ? [
                {
                    object: refTo(copy),
                    player: e.controller
                }
            ] : [];
        }
        if (e.type !== 'cast' || check.sourceLeft) return [];
        if (typeof t.nth === 'number' && t.nthOfKind) {__u[1866]=1;
            const all = casts(check.g);
            const at = all.findIndex((c)=>c.event === e);
            const earlier = at < 0 ? all.filter((c)=>c.id !== e.object) : all.slice(0, at);
            const before = earlier.filter((c)=>c.player === e.player && castMatches(check.g, c, t.filter, {
                    controller: check.controller,
                    source: check.source
                })).length;
            if (before !== t.nth - 1) return [];
        } else if (typeof t.nth === 'number' && e.nth !== t.nth) return [];
        if (typeof t.nthAtLeast === 'number' && (e.nth ?? 0) < t.nthAtLeast) return [];
        if (t.increment) {__u[1867]=1;
            const src = check.source;
            if (src.zone !== 'battlefield' || !chars(check.g, src).types.includes('Creature')) return [];
            if ((e.manaSpent ?? 0) <= Math.min(power(check.g, src), toughness(check.g, src))) return [];
        }
        if (t.noManaSpent === true && (e.manaSpent ?? 0) > 0) return [];
        if (t.noManaSpent === 'colored' && [
            'W',
            'U',
            'B',
            'R',
            'G'
        ].some((c)=>(check.g.objects[e.object]?.cast?.spent?.[c] ?? 0) > 0)) return [];
        const from = check.g.objects[e.object]?.cast?.from;
        if (typeof t.from === 'string' && from !== t.from) return [];
        if (typeof t.notFrom === 'string' && from === t.notFrom) return [];
        if (t.self) return e.object === check.source.id ? [
            {
                object: refTo(check.source),
                player: e.player
            }
        ] : [];
        if (t.who === 'you' && e.player !== check.controller) return [];
        if (t.who === 'opponent' && e.player === check.controller) return [];
        if (t.who === 'enchanted' && e.player !== check.source.attachedToPlayer) return [];
        if (t.who === 'chosen' && e.player !== check.source.chosen?.player) return [];
        const spell = check.g.objects[e.object];
        if (!spell) return [];
        if (t.kicked && !spell.cast?.kicked) return [];
        if (t.targets) {__u[1868]=1;
            const entry = check.g.stack.find((s)=>s.kind === 'spell' && s.object === e.object);
            if (!entry || !fitsTargets(check.g, t.targets, entry.targets, check.controller, check.source)) return [];
        }
        const filter = {
            ...t.filter,
            zone: 'stack'
        };
        if (!matchesFilter(check.g, spell, filter, {
            controller: check.controller,
            source: check.source
        })) return [];
        const x = check.g.stack.find((s)=>s.kind === 'spell' && s.object === e.object)?.x;
        return [
            {
                object: refTo(spell),
                player: e.player,
                ...e.manaSpent !== undefined ? {
                    manaSpent: e.manaSpent
                } : {},
                mv: manaValueOf(check.g, spell),
                ...x ? {
                    x
                } : {}
            }
        ];
    }
};
const CHARACTERISTIC_FIELDS = [
    'power',
    'keywords',
    'loseKeywords',
    'cantHave',
    'types',
    'allCreatureTypes',
    'colors',
    'addColors',
    'creatureTypes',
    'landTypes',
    'loseAbilities',
    'setPower',
    'setToughness',
    'livePower',
    'switchPT'
];
export const corePlugin = {
    id: 'core',
    effects,
    triggers,
    statics: [
        'x_color',
        'ignore_landwalk',
        'designation',
        'continuous',
        'additional_cost',
        'additional_cost_choice',
        'additional_mana',
        'top_permission',
        'graveyard_to_exile',
        'player_rule',
        'as_enters',
        'deck_rule',
        'cost_modifier',
        'replace_quantity',
        'exile_instead',
        'cast_option',
        'resolve_to_hand',
        'rebound',
        'per_target_cost',
        'graveyard_to_library',
        'exert_option',
        'begin_on_battlefield',
        'dungeon_entry',
        'gift_spell',
        'cast_restriction',
        'cast_prohibition',
        'attack_tax',
        'enter_tapped_others',
        'enter_counters_others',
        'uncounterable',
        'draw_replacement',
        'trigger_extra',
        'prevent_damage',
        'token_one_of_each',
        'grant_escape',
        'grant_retrace',
        'target_life_tax',
        'ability_cost_reduction',
        'mana_multiplier',
        'combat_limit',
        'spell_keyword',
        'enter_untapped_others',
        'unpreventable',
        'search_control',
        'search_exile',
        'redirect_damage',
        'graveyard_cast',
        'phyrexian_grant',
        'cant_enter',
        'enter_exile_uncast',
        'as_transforms',
        'flash_if',
        'special_action_discount',
        'exile_play',
        'opening_reveal',
        'as_turned_face_up',
        'spell_cost_floor',
        'lands_make_colorless',
        'mana_ability_cost',
        'encoded'
    ],
    enterReplacements: {
        enters_tapped (node, o, g) {__u[1869]=1;
            if (node.unless) {__u[1870]=1;
                const i = g.zones.battlefield.indexOf(o.id);
                if (i >= 0) g.zones.battlefield.splice(i, 1);
                try {__u[1871]=1;
                    if (evalCondition(node.unless, {
                        g,
                        controller: o.controller,
                        source: o,
                        events: [],
                        targets: [],
                        x: 0,
                        memo: {}
                    })) return null;
                } finally{__u[1872]=1;
                    if (i >= 0) g.zones.battlefield.splice(i, 0, o.id);
                }
            }
            return {
                tapped: true
            };
        },
        as_enters (node, o) {__u[1873]=1;
            if (node.choice === 'copy' && o.copyOf) return null;
            return {
                also: [
                    {
                        key: '',
                        run: (g, it)=>queueAsEnters(g, it, node)
                    }
                ]
            };
        },
        enters_day () {__u[1874]=1;
            return {
                also: [
                    {
                        key: '',
                        run: (g)=>void (g.dayNight ??= 'day')
                    }
                ]
            };
        },
        enters_prepared () {__u[1875]=1;
            return {
                also: [
                    {
                        key: '',
                        run: (g, it)=>becomePrepared(g, it, [])
                    }
                ]
            };
        },
        enters_with_counters (node, o, g) {__u[1876]=1;
            if (node.condition && !evalCondition(node.condition, {
                g,
                controller: o.controller,
                source: o,
                events: [],
                targets: [],
                x: 0,
                memo: {}
            })) return null;
            const counter = String(node.counter);
            const tapped = node.tapped ? {
                tapped: true
            } : {};
            const xAmount = node.amount && typeof node.amount === 'object' && node.amount.kind === 'x' ? node.amount : undefined;
            const doubled = typeof node.doubledIfXAtLeast === 'number' && (o.x ?? 0) >= node.doubledIfXAtLeast ? 2 : 1;
            const per = node.amount === 'X' ? (o.x ?? 0) * doubled : xAmount ? (o.x ?? 0) * (xAmount.times ?? 1) : typeof node.amount === 'number' ? node.amount : 0;
            if (node.perColor) return {
                ...tapped,
                counters: {
                    [counter]: per * (o.cast?.colors ?? 0)
                }
            };
            const perEach = node.perEach;
            const counted = perEach?.kind === 'count' ? {
                ...perEach,
                filter: {
                    ...perEach.filter,
                    other: true
                }
            } : perEach;
            const each = counted ? Math.max(0, amountOf({
                g,
                controller: o.controller,
                source: o,
                events: [],
                targets: [],
                x: 0,
                memo: {}
            }, counted)) : 1;
            const base = (node.perKick ? per * (o.cast?.kicks ?? (o.cast?.kicked ? 1 : 0)) : per) * each;
            return {
                ...tapped,
                counters: {
                    [counter]: base
                },
                ...node.removeAllCounters ? {
                    also: [
                        {
                            key: '',
                            early: true,
                            run: (game, _it, events)=>{__u[1877]=1;
                                for (const id of game.zones.battlefield){__u[1878]=1;
                                    const p = game.objects[id];
                                    for (const [k, n] of Object.entries(p.counters)){__u[1879]=1;
                                        if (!n) continue;
                                        delete p.counters[k];
                                        events.push({
                                            type: 'counters',
                                            object: p.id,
                                            counter: k,
                                            delta: -n
                                        });
                                    }
                                }
                            }
                        }
                    ]
                } : {}
            };
        }
    }
};
installPlugin(corePlugin);
export const CORE_NODE_TYPES = CORE_NODES;

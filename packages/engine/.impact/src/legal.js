import { activationProhibited } from './cast-bans.js';
import { auraTargetSpec } from './permanents.js';
import { askingWhether, planAutoTap } from './autotap.js';
import { isPermanentCard, manaAbilities, withCharsCache, withStableChars } from './characteristics.js';
import { fitsTarget } from './targets-filter.js';
import { FACE_DOWN_KEYWORDS } from './face-down.js';
import { inGame } from './kinds.js';
import { anyColorChoices, branchNow, MANA_COLORS, manaOption, parseManaCost } from './mana.js';
import { amountOf } from './resolve.js';
import { activationCost, activationTargets, activationWay, applyPowerUp, castAsksX, printedCostParts, castCost, castOptionsFor, castTargets, castWay, exileActionCost, exileActionMana, exileActionTiming, faceUpCost, flashbackCostOf, hasModeCosts, splitSecond } from './actions.js';
import { bonusManaChoices, manaAbilityWay, manaBonusAsks, xOfCards } from './payment.js';
import { activatedAbilities, flatten, spellPrograms, usedModes } from './program.js';
import { cantDivide, defaultTargets, targetCandidates, targetingAs, targetPrompts } from './targets.js';
import { targetCostModifiersInPlay } from './costs.js';
import { RulesError } from './types.js';
import { graveyardLandPermission, mayPlayFrom, permittedFace, playableFromExile, playableFromGraveyard, playableFromTop } from './permissions.js';
import { landsAllowed, ruleAllows } from './player-rules.js';
import { enteringBanned, faceOf, zoneList } from './zones.js';
function manaTypesMade(effect, choice) {__u[2333]=1;
    if (!effect) return undefined;
    const types = (list)=>list.length && list.every((c)=>MANA_COLORS.includes(c)) ? [
            ...new Set(list)
        ] : undefined;
    if (effect.combination || effect.anyColor) return typeof choice === 'string' ? types([
        ...choice
    ]) : undefined;
    const option = effect.options?.[typeof choice === 'number' ? choice : 0];
    return option ? types(option) : undefined;
}
function manaMixes(colors, n) {__u[2334]=1;
    const all = (k, from)=>k === 0 ? [
            ''
        ] : from.flatMap((c, i)=>all(k - 1, from.slice(i)).map((rest)=>c + rest));
    let count = 1;
    for(let i = 1; i <= n; i++)count = count * (colors.length - 1 + i) / i;
    return count <= 35 ? all(n, colors) : colors.map((c)=>c.repeat(n));
}
const X_LISTING_CAP = 40;
export function legalActions(g, player) {__u[2335]=1;
    return withStableChars(g, ()=>{__u[2336]=1;
        const all = askingWhether(()=>listLegalActions(g, player));
        return splitSecond(g) ? all.filter((a)=>a.type !== 'cast' && a.type !== 'activate') : all;
    });
}
function listLegalActions(g, player) {__u[2337]=1;
    if (g.over || g.pending || g.priority !== player) return [];
    const out = [
        {
            type: 'pass',
            player
        }
    ];
    const mainPhaseEmptyStack = g.active === player && (g.step === 'main1' || g.step === 'main2') && g.stack.length === 0;
    if (mainPhaseEmptyStack && g.players[player].landsPlayedThisTurn < landsAllowed(g, player)) {__u[2338]=1;
        for (const id of zoneList(g, 'graveyard', player)){__u[2339]=1;
            const def = g.cards[g.objects[id].card];
            if (def.faces[0].types.includes('Land') && (ruleAllows(g, player, 'lands_from_graveyard', g.objects[id]) || graveyardLandPermission(g, player, g.objects[id])) && !enteringBanned(g, g.objects[id], 'graveyard')) out.push({
                type: 'play_land',
                player,
                object: id
            });
        }
    }
    const commanders = g.zones.command.filter((c)=>g.objects[c]?.commander && g.objects[c].owner === player && !g.objects[c].emblem);
    for (const id of [
        ...zoneList(g, 'hand', player),
        ...playableFromExile(g, player),
        ...playableFromTop(g, player),
        ...playableFromGraveyard(g, player),
        ...commanders
    ]){__u[2340]=1;
        const o = g.objects[id];
        const def = g.cards[o.card];
        def.faces.forEach((face, faceIndex)=>{__u[2341]=1;
            if (o.prepareOf) {__u[2342]=1;
                if (faceIndex !== 1) return;
            } else {__u[2343]=1;
                if ((o.zone === 'exile' || o.zone === 'library' || o.zone === 'graveyard') && !mayPlayFrom(g, player, o, face.types.includes('Land') ? 'land' : 'spell')) return;
                if (faceIndex > 0 && ![
                    'split',
                    'modal_dfc',
                    'adventure'
                ].includes(def.layout)) return;
                const onlyFace = permittedFace(g, player, o);
                if (onlyFace !== undefined && faceIndex !== onlyFace) return;
                if (face.keywords.some((k)=>k.id === 'aftermath')) return;
            }
            if (face.types.includes('Land')) {__u[2344]=1;
                if (o.zone === 'command') return;
                if (mainPhaseEmptyStack && g.players[player].landsPlayedThisTurn < landsAllowed(g, player) && (faceIndex === 0 || def.layout === 'modal_dfc') && !((o.zone === 'graveyard' || o.zone === 'library') && enteringBanned(g, o, o.zone))) {__u[2345]=1;
                    out.push({
                        type: 'play_land',
                        player,
                        object: id,
                        ...faceIndex ? {
                            face: faceIndex
                        } : {}
                    });
                }
                return;
            }
            listCast(g, player, o, faceIndex ? {
                face: faceIndex
            } : {}, out, (x, choice, costs)=>({
                    type: 'cast',
                    player,
                    object: id,
                    autoTap: true,
                    ...faceIndex ? {
                        face: faceIndex
                    } : {},
                    ...x !== undefined ? {
                        x
                    } : {},
                    ...choice,
                    ...withCosts(costs)
                }));
        });
        out.push(...optionCasts(g, player, o, false));
    }
    for (const id of zoneList(g, 'graveyard', player))out.push(...optionCasts(g, player, g.objects[id], true));
    for (const id of zoneList(g, 'hand', player)){__u[2346]=1;
        const o = g.objects[id];
        const face = g.cards[o.card].faces[0];
        for (const kind of [
            'foretell',
            'plot',
            'suspend'
        ]){__u[2347]=1;
            const costText = exileActionCost(face, kind);
            if (!costText || !exileActionTiming(g, player, face, kind)) continue;
            if (planAutoTap(g, player, exileActionMana(g, player, costText, kind))) out.push({
                type: kind,
                player,
                object: id,
                autoTap: true
            });
        }
    }
    for (const id of g.zones.exile){__u[2348]=1;
        const o = g.objects[id];
        if (o.owner !== player || o.foretold === undefined && o.plotted === undefined) continue;
        const face = g.cards[o.card].faces[0];
        const options = castOptionsFor(g, player, o, face);
        const opt = options.find((x)=>x.id === (o.foretold !== undefined ? 'foretell' : 'plot'));
        if (!opt) continue;
        const required = options.filter((x)=>x.required);
        for (const req of required.length ? required.map((r)=>[
                r
            ]) : [
            []
        ]){__u[2349]=1;
            const from = out.length;
            listCast(g, player, o, {
                alt: opt.id,
                ...req.length ? {
                    extras: req.map((r)=>r.id)
                } : {}
            }, out, (x, choice, costs)=>({
                    type: 'cast',
                    player,
                    object: id,
                    autoTap: true,
                    ...x !== undefined ? {
                        x
                    } : {},
                    alt: opt.id,
                    ...req.length ? {
                        extras: req.map((r)=>r.id)
                    } : {},
                    ...choice,
                    ...withCosts(costs)
                }));
            if (out.length > from) break;
        }
    }
    if (mainPhaseEmptyStack) {__u[2350]=1;
        for (const id of g.zones.battlefield){__u[2351]=1;
            const o = g.objects[id];
            if (o.controller !== player || !o.unlocked) continue;
            [
                0,
                1
            ].forEach((half)=>{__u[2352]=1;
                if (o.unlocked[half]) return;
                const cost = parseManaCost(g.cards[o.card].faces[half].manaCost);
                if (!cost.unsupported.length && !cost.x && planAutoTap(g, player, cost, 0, [], {
                    kind: 'unlock'
                })) out.push({
                    type: 'unlock',
                    player,
                    object: id,
                    half,
                    autoTap: true
                });
            });
        }
    }
    for (const id of g.zones.battlefield){__u[2353]=1;
        const o = g.objects[id];
        if (!o.faceDown || o.controller !== player) continue;
        const costText = faceUpCost(g, o);
        const cost = costText ? parseManaCost(costText) : null;
        if (cost && !cost.unsupported.length && !cost.x && planAutoTap(g, player, cost, 0, [], {
            kind: 'face_up'
        })) out.push({
            type: 'turn_face_up',
            player,
            object: id,
            autoTap: true
        });
    }
    for (const id of zoneList(g, 'graveyard', player)){__u[2354]=1;
        const o = g.objects[id];
        const face = g.cards[o.card].faces[0];
        if (!flashbackCostOf(g, o, face)) continue;
        const extras = castOptionsFor(g, player, o, face).filter((x)=>x.kind === 'additional');
        const required = extras.filter((x)=>x.required);
        for (const how of [
            ...required.length ? [] : [
                {}
            ],
            ...(required.length ? required : extras).map((x)=>({
                    extras: [
                        x.id
                    ]
                }))
        ]){__u[2355]=1;
            listCast(g, player, o, how, out, (x, choice, costs)=>({
                    type: 'cast',
                    player,
                    object: id,
                    autoTap: true,
                    ...x !== undefined ? {
                        x
                    } : {},
                    ...choice,
                    ...withCosts(costs),
                    ...how
                }), (way)=>Boolean(way.flashback));
        }
    }
    for (const id of zoneList(g, 'graveyard', player)){__u[2356]=1;
        const o = g.objects[id];
        const def = g.cards[o.card];
        def.faces.forEach((face, faceIndex)=>{__u[2357]=1;
            if (!face.keywords.some((k)=>k.id === 'aftermath')) return;
            listCast(g, player, o, {
                face: faceIndex
            }, out, (x, choice, costs)=>({
                    type: 'cast',
                    player,
                    object: id,
                    autoTap: true,
                    face: faceIndex,
                    ...x !== undefined ? {
                        x
                    } : {},
                    ...choice,
                    ...withCosts(costs)
                }));
        });
    }
    for (const id of [
        ...zoneList(g, 'hand', player),
        ...zoneList(g, 'graveyard', player),
        ...g.zones.command.filter((c)=>g.objects[c]?.owner === player && !g.objects[c]?.emblem)
    ]){__u[2358]=1;
        const o = g.objects[id];
        if (activationProhibited(g, player, o, false)) continue;
        activatedAbilities(g, o).forEach((ab, ability)=>listActivation(g, player, o, ab, ability, out));
    }
    for (const id of [
        ...zoneList(g, 'hand', player),
        ...zoneList(g, 'graveyard', player)
    ]){__u[2359]=1;
        const o = g.objects[id];
        manaAbilities(g, o).forEach((ab, ability)=>listManaAbility(g, player, o, ab, ability, out));
    }
    for (const id of g.zones.battlefield){__u[2360]=1;
        const o = g.objects[id];
        const mine = o.controller === player;
        if (!mine && (!inGame(g, 'any player') || !activatedAbilities(g, o).some((a)=>a.anyPlayer))) continue;
        const banned = activationProhibited(g, player, o, false);
        if (mine) manaAbilities(g, o).forEach((ab, ability)=>listManaAbility(g, player, o, ab, ability, out));
        if (!banned) activatedAbilities(g, o).forEach((ab, ability)=>{__u[2361]=1;
            if (mine || ab.anyPlayer) listActivation(g, player, o, ab, ability, out);
        });
        if (mine) faceOf(g, o).unparsed.forEach((line, i)=>{__u[2362]=1;
            if (line.includes(': ')) out.push({
                type: 'activate_manual',
                player,
                object: id,
                line: i,
                autoTap: true
            });
        });
    }
    return out;
}
function refused(err) {__u[2363]=1;
    if (!(err instanceof RulesError)) throw err;
}
function castArgs(player, o, how, x, kicked = false) {__u[2364]=1;
    return {
        player,
        id: o.id,
        faceIndex: how.face ?? 0,
        x,
        wantsAutoTap: true,
        chosenTargets: undefined,
        modes: undefined,
        costChoices: {},
        kickedArg: kicked,
        altId: how.alt,
        extras: how.extras ?? [],
        autoCosts: true
    };
}
const NO_TARGETS = {
    splices: [],
    program: null,
    targets: []
};
function completeCast(g, a, way) {__u[2365]=1;
    for (const choice of defaultChoicesFor(g, a.player, way, a.x)){__u[2366]=1;
        const w = way.allModes ? way : {
            ...way,
            modes: choice.modes
        };
        const costsWith = (targets)=>{__u[2367]=1;
            const full = {
                ...a,
                chosenTargets: targets,
                modes: choice.modes
            };
            try {__u[2368]=1;
                return castCost(g, full, w, castTargets(g, full, w)).costChoices;
            } catch (err) {__u[2369]=1;
                refused(err);
                return null;
            }
        };
        const costs = costsWith(choice.targets);
        if (costs) return {
            choice,
            costs
        };
        for (const targets of cheaperTargets(g, a, w, choice)){__u[2370]=1;
            const others = costsWith(targets);
            if (others) return {
                choice: {
                    ...choice,
                    targets
                },
                costs: others
            };
        }
    }
    return null;
}
function cheaperTargets(g, a, way, choice) {__u[2371]=1;
    const targets = choice.targets;
    const face = way.castFace;
    if (!targets?.length) return [];
    const depends = way.needFlashTarget || face.abilities.some((x)=>x.kind === 'static' && (x.effect.type === 'per_target_cost' || x.effect.type === 'cost_modifier' && Boolean(x.effect.targets))) || targetCostModifiersInPlay(g);
    if (!depends) return [];
    let prompts;
    try {__u[2372]=1;
        const aura = isPermanentCard(face) ? auraTargetSpec(face) : undefined;
        const specs = aura ? [
            aura
        ] : flatten(spellPrograms(face) ?? [], way.modes, way.holds, way.allModes).specs;
        prompts = targetPrompts(g, a.player, specs, way.o, a.x);
    } catch (err) {__u[2373]=1;
        refused(err);
        return [];
    }
    const out = [];
    const same = (x, y)=>JSON.stringify(x) === JSON.stringify(y);
    targets.forEach((list, i)=>{__u[2374]=1;
        const pr = prompts[i];
        if (!pr) return;
        const least = pr.upTo ? pr.min ?? 0 : pr.count;
        for(let k = list.length - 1; k >= least; k--)out.push(targets.map((l, j)=>j === i ? l.slice(0, k) : l));
        if (list.length !== 1) return;
        const others = pr.candidates.filter((c)=>!same(c, list[0]));
        const fits = (t)=>t.kind === 'object' && Boolean(g.objects[t.object]) && way.flashIfTargets.some((f)=>fitsTarget(g, f, {
                    kind: 'object',
                    id: t.object,
                    zcc: g.objects[t.object].zcc
                }, a.player, way.o));
        const ordered = way.needFlashTarget ? [
            ...others.filter(fits),
            ...others.filter((c)=>!fits(c))
        ] : others;
        for (const t of ordered.slice(0, 12))out.push(targets.map((l, j)=>j === i ? [
                t
            ] : l));
    });
    return out;
}
function listCast(g, player, o, how, out, build, only) {__u[2375]=1;
    const a0 = castArgs(player, o, how, 0);
    let way;
    try {__u[2376]=1;
        way = castWay(g, a0);
    } catch (err) {__u[2377]=1;
        return refused(err);
    }
    if (only && !only(way)) return;
    if (!castAsksX(a0, way)) {__u[2378]=1;
        const done = completeCast(g, a0, way);
        if (done) out.push(build(undefined, done.choice, done.costs));
        return;
    }
    const values = xOfCards(g, player, o, printedCostParts(g, way));
    if (values) {__u[2379]=1;
        for (const x of values){__u[2380]=1;
            const a = castArgs(player, o, how, x);
            try {__u[2381]=1;
                const done = completeCast(g, a, castWay(g, a));
                if (done) out.push(build(x, done.choice, done.costs));
            } catch (err) {__u[2382]=1;
                refused(err);
            }
        }
        return;
    }
    let listed;
    let most = -1;
    for(let n = 0; n <= X_LISTING_CAP; n++){__u[2383]=1;
        const a = n ? castArgs(player, o, how, n) : a0;
        let w = way;
        try {__u[2384]=1;
            if (n) w = castWay(g, a);
            castCost(g, a, w, NO_TARGETS);
        } catch (err) {__u[2385]=1;
            refused(err);
            break;
        }
        most = n;
        if (listed) continue;
        const done = completeCast(g, a, w);
        if (done) out.push(listed = build(n, done.choice, done.costs));
    }
    if (listed && listed.type === 'cast') listed.xMax = most;
}
function optionCasts(g, player, o, fromGraveyard) {__u[2386]=1;
    const face = g.cards[o.card].faces[0];
    if (face.types.includes('Land')) return [];
    const options = castOptionsFor(g, player, o, face);
    if (!options.length) return [];
    const out = [];
    const required = options.filter((x)=>x.required);
    for (const opt of options){__u[2387]=1;
        if (required.length && !opt.required && !fromGraveyard) continue;
        if (opt.zone === 'exile' || opt.duringResolution) continue;
        if (opt.zone === 'graveyard' !== fromGraveyard || opt.kind === 'additional' && fromGraveyard) continue;
        if (FACE_DOWN_KEYWORDS.includes(opt.id) && fromGraveyard) continue;
        const ways = opt.kind === 'alternative' ? fromGraveyard && required.length ? required.map((r)=>({
                alt: opt.id,
                extras: [
                    r.id
                ]
            })) : [
            {
                alt: opt.id
            }
        ] : [
            {
                extras: [
                    opt.id
                ]
            }
        ];
        for (const how of ways)listCast(g, player, o, how, out, (x, choice, costs)=>({
                type: 'cast',
                player,
                object: o.id,
                autoTap: true,
                ...x !== undefined ? {
                    x
                } : {},
                ...choice,
                ...withCosts(costs),
                ...how
            }));
    }
    return out;
}
function listManaAbility(g, player, o, ab, ability, out) {__u[2388]=1;
    const id = o.id;
    let costs;
    let tapForCost = false;
    for (const tapping of ab.cost.mana ? [
        false,
        true
    ] : [
        false
    ]){__u[2389]=1;
        try {__u[2390]=1;
            costs = manaAbilityWay(g, player, id, ability, {}, tapping, true).costChoices;
            tapForCost = tapping;
            break;
        } catch (err) {__u[2391]=1;
            refused(err);
        }
    }
    if (!costs) return;
    const extra = {
        ...withCosts(costs),
        ...tapForCost ? {
            autoTap: true
        } : {}
    };
    const from = out.length;
    const first = ab.effects.find((e)=>e.type === 'add_mana' || e.type === 'if') ?? ab.effects[0];
    const isMana = (e)=>e.type === 'add_mana';
    const half = first?.type === 'if' ? branchNow(g, player, o, first) ?? [
        ...first.else ?? [],
        ...first.effects ?? []
    ] : null;
    const effect = half ? half.find(isMana) ?? ab.effects.find(isMana) : first;
    if (effect?.combination) {__u[2392]=1;
        const n = Math.max(0, amountOf({
            g,
            controller: player,
            source: o,
            events: [],
            targets: [],
            x: 0,
            memo: {}
        }, effect.combination.amount));
        for (const choice of manaMixes(effect.combination.colors, n))out.push({
            type: 'activate_mana',
            player,
            object: id,
            ability,
            choice,
            ...extra
        });
    } else if (effect?.anyColor) {__u[2393]=1;
        const colors = anyColorChoices(g, player, effect.identity, effect, o);
        for (const choice of colors)out.push({
            type: 'activate_mana',
            player,
            object: id,
            ability,
            choice,
            ...extra
        });
        if (!colors.length) out.push({
            type: 'activate_mana',
            player,
            object: id,
            ability,
            ...extra
        });
    } else if (effect?.options && effect.options.length > 1) {__u[2394]=1;
        effect.options.forEach((opt, choice)=>{__u[2395]=1;
            if (manaOption(opt, o)) out.push({
                type: 'activate_mana',
                player,
                object: id,
                ability,
                choice,
                ...extra
            });
        });
    } else if (!effect?.options || manaOption(effect.options[0], o)) out.push({
        type: 'activate_mana',
        player,
        object: id,
        ability,
        ...extra
    });
    if (ab.cost.tap && manaBonusAsks(g, o)) {__u[2396]=1;
        const listed = out.splice(from, out.length - from);
        for (const a of listed){__u[2397]=1;
            const bonus = bonusManaChoices(g, o, a.type === 'activate_mana' ? manaTypesMade(effect, a.choice) : undefined);
            if (bonus.length) for (const b of bonus)out.push({
                ...a,
                bonus: [
                    b
                ]
            });
            else out.push(a);
        }
    }
}
function completeActivation(g, player, o, ab, ability, x, shown) {__u[2398]=1;
    try {__u[2399]=1;
        activationWay(g, player, o.id, ability, {
            x,
            autoTap: true,
            targets: undefined,
            modes: undefined,
            costs: {},
            autoCosts: true
        });
    } catch (err) {__u[2400]=1;
        refused(err);
        return null;
    }
    const choice = targetingAs(true, ()=>defaultProgramChoice(g, player, o, [
            ab
        ], undefined, x));
    if (!choice) return null;
    const spec = ab.costReduction && JSON.stringify(ab.costReduction).includes('"ref":"target"') ? flatten([
        ab
    ], undefined).specs[0] : undefined;
    if (spec && choice.targets?.length === 1) {__u[2401]=1;
        let best;
        for (const t of targetingAs(true, ()=>targetCandidates(g, player, spec, o))){__u[2402]=1;
            const m = parseManaCost(ab.cost.mana ?? '');
            applyPowerUp(g, o, ab, m, player, [
                [
                    t.kind === 'object' ? {
                        kind: 'object',
                        id: t.object,
                        zcc: g.objects[t.object].zcc
                    } : t
                ]
            ]);
            if (!best || m.generic < best.generic) best = {
                generic: m.generic,
                target: t
            };
        }
        if (best) choice.targets = [
            [
                best.target
            ]
        ];
    }
    try {__u[2403]=1;
        const choices = {
            x,
            autoTap: true,
            targets: choice.targets,
            modes: choice.modes,
            costs: {},
            autoCosts: true
        };
        const way = activationWay(g, player, o.id, ability, choices);
        const costed = activationCost(g, player, way, activationTargets(g, player, way, choices), choices);
        return {
            type: 'activate',
            player,
            object: o.id,
            ability,
            autoTap: true,
            ...shown,
            ...choice,
            ...withCosts(costed.costs)
        };
    } catch (err) {__u[2400]=1;
        refused(err);
        return null;
    }
}
export function whyNotActivated(g, player, object, ability) {__u[2404]=1;
    if (g.over) return 'The game is over.';
    if (g.pending) return `Waiting for ${g.players[g.pending.player]?.name ?? 'a player'} to choose.`;
    if (g.priority !== player) return 'You don’t have priority.';
    if (splitSecond(g)) return 'A spell with split second is on the stack.';
    const o = g.objects[object];
    const ab = o ? activatedAbilities(g, o)[ability] : undefined;
    if (!o || !ab) return 'It has no such ability.';
    const x = ab.cost.loyaltyX ? 1 : ab.xMin ?? 0;
    return withStableChars(g, ()=>{__u[2405]=1;
        try {__u[2406]=1;
            const bare = {
                x,
                autoTap: true,
                targets: undefined,
                modes: undefined,
                costs: {},
                autoCosts: true
            };
            const way = activationWay(g, player, object, ability, bare);
            activationCost(g, player, way, {
                program: {
                    specs: [],
                    effects: []
                },
                targets: [],
                division: undefined,
                source: {
                    id: object,
                    zcc: o.zcc
                }
            }, bare);
            if (completeActivation(g, player, o, ab, ability, x, {})) return null;
            activationCost(g, player, way, activationTargets(g, player, way, bare), bare);
            return 'There is nothing this ability could be activated with right now.';
        } catch (err) {__u[2407]=1;
            refused(err);
            return err.message;
        }
    });
}
function listActivation(g, player, o, ab, ability, out) {__u[2408]=1;
    const id = o.id;
    const { cost } = ab;
    const payable = (x)=>{__u[2409]=1;
        try {__u[2410]=1;
            const choices = {
                x,
                autoTap: true,
                targets: undefined,
                modes: undefined,
                costs: {},
                autoCosts: true
            };
            const way = activationWay(g, player, id, ability, choices);
            activationCost(g, player, way, {
                program: {
                    specs: [],
                    effects: []
                },
                targets: [],
                division: undefined,
                source: {
                    id,
                    zcc: o.zcc
                }
            }, choices);
            return true;
        } catch (err) {__u[2411]=1;
            refused(err);
            return false;
        }
    };
    const complete = (x, shown)=>completeActivation(g, player, o, ab, ability, x, shown);
    const push = (a)=>{__u[2412]=1;
        if (a) out.push(a);
    };
    if (cost.loyaltyX) {__u[2413]=1;
        const most = cost.loyaltyX < 0 ? o.counters.loyalty ?? 0 : 1;
        for (const x of [
            ...new Set([
                1,
                most
            ])
        ])if (x >= 1) push(complete(x, {
            x
        }));
        return;
    }
    const values = xOfCards(g, player, o, cost.other ?? []);
    if (values) {__u[2414]=1;
        for (const x of values)push(complete(x, {
            x
        }));
        return;
    }
    const asksX = parseManaCost(cost.mana ?? '').x > 0 || Boolean(cost.other?.some((c)=>c.amount === 'X' && c.type !== 'remove_counters_self'));
    if (asksX) {__u[2415]=1;
        const least = ab.xMin ?? 0;
        if (!payable(least)) return;
        let most = least;
        while(most < X_LISTING_CAP && payable(most + 1))most++;
        push(complete(least, {
            x: least,
            xMax: most
        }));
        return;
    }
    const removeX = cost.other?.find((c)=>c.type === 'remove_counters_self' && c.xAnnounced);
    const all = removeX ? o.counters[String(removeX.counter)] ?? 0 : undefined;
    push(complete(all ?? 0, all !== undefined ? {
        x: all
    } : {}));
}
function defaultEntwined(g, player, o, face) {__u[2416]=1;
    const programs = spellPrograms(face);
    const modal = programs?.find((p)=>p.modes);
    if (!programs || !modal?.modes) return null;
    const modes = modal.modes.options.map((_, i)=>i);
    const flat = flatten(programs, modes, undefined, true);
    const targets = defaultTargets(g, player, flat.specs, o);
    return targets ? {
        modes,
        ...flat.specs.length ? {
            targets
        } : {}
    } : null;
}
const withCosts = (costs)=>costs.sacrifice || costs.discard || costs.crew || costs.exile || costs.convoke || costs.delve || costs.improvise || costs.returned || costs.reveal || costs.blighted || costs.processed || costs.forageFood || costs.waterbend || costs.removed || costs.counters !== undefined || costs.freeEquip ? {
        costs
    } : {};
function defaultProgramChoice(g, player, source, programs, holds, x = 0) {__u[2417]=1;
    return defaultProgramChoices(g, player, source, programs, holds, x, 1)[0] ?? null;
}
function modeSetsOf(options, count, repeat) {__u[2418]=1;
    if (repeat) return Array.from({
        length: options
    }, (_, i)=>Array.from({
            length: count
        }, ()=>i));
    const runs = Array.from({
        length: Math.max(0, options - count + 1)
    }, (_, i)=>Array.from({
            length: count
        }, (_, k)=>i + k));
    const others = [];
    const choose = (from, chosen)=>{__u[2419]=1;
        if (others.length >= 200) return;
        if (chosen.length === count) {__u[2420]=1;
            if (chosen.some((m, k)=>k > 0 && m !== chosen[k - 1] + 1)) others.push(chosen);
            return;
        }
        for(let i = from; i < options; i++)choose(i + 1, [
            ...chosen,
            i
        ]);
    };
    choose(0, []);
    return [
        ...runs,
        ...others
    ];
}
function defaultProgramChoices(g, player, source, programs, holds, x, limit) {__u[2421]=1;
    const found = [];
    const modal = programs.find((p)=>p.modes);
    const used = modal && 'text' in modal ? usedModes(g, source, modal) : [];
    const bonus = modal?.modes?.bonus;
    const least = modal ? bonus?.exact && holds?.(bonus.condition) ? Math.max(modal.modes.max, bonus.max) : modal.modes.min : 0;
    const modeSets = modal ? modeSetsOf(modal.modes.options.length, Math.max(1, least), Boolean(modal.modes.repeat)).filter((m)=>m.every((i)=>!used.includes(i))) : [
        undefined
    ];
    const manual = (modes)=>(modes ?? []).some((i)=>modal.modes.options[i].manual);
    modeSets.sort((a, b)=>Number(manual(a)) - Number(manual(b)));
    for (const modes of modeSets){__u[2422]=1;
        let program;
        try {__u[2423]=1;
            program = flatten(programs, modes, holds);
        } catch  {__u[2424]=1;
            continue;
        }
        const targets = defaultTargets(g, player, program.specs, source, x);
        if (targets && cantDivide(program.effects, targets, x)) continue;
        if (targets) found.push({
            ...program.specs.length ? {
                targets
            } : {},
            ...modes ? {
                modes
            } : {}
        });
        if (found.length >= limit) break;
    }
    return found;
}
export function defaultCastChoice(g, player, id) {__u[2425]=1;
    const o = g.objects[id];
    if (!o || !g.cards[o.card]?.faces[0]) return null;
    try {__u[2426]=1;
        const choice = defaultChoicesFor(g, player, castWay(g, {
            ...castArgs(player, o, {}, 0),
            during: {}
        }), 0)[0];
        return choice ? {
            ...choice.targets ? {
                targets: choice.targets
            } : {},
            ...choice.modes ? {
                modes: choice.modes
            } : {}
        } : null;
    } catch (err) {__u[2427]=1;
        refused(err);
        return null;
    }
}
export function defaultChoiceAtX(g, a, x) {__u[2428]=1;
    const o = g.objects[a.object];
    if (!o) return null;
    return withCharsCache(()=>{__u[2429]=1;
        const pack = (choice, costs)=>({
                ...choice.targets ? {
                    targets: choice.targets
                } : {},
                ...choice.modes ? {
                    modes: choice.modes
                } : {},
                ...withCosts(costs)
            });
        if (a.type === 'activate') {__u[2430]=1;
            const ab = activatedAbilities(g, o)[a.ability];
            const done = ab ? completeActivation(g, a.player, o, ab, a.ability, x, {}) : null;
            return done ? pack(done, done.costs ?? {}) : null;
        }
        const args = castArgs(a.player, o, {
            ...a.face ? {
                face: a.face
            } : {},
            ...a.alt ? {
                alt: a.alt
            } : {},
            ...a.extras ? {
                extras: a.extras
            } : {}
        }, x, a.kicked ?? false);
        try {__u[2431]=1;
            const done = completeCast(g, args, castWay(g, args));
            return done ? pack(done.choice, done.costs) : null;
        } catch (err) {__u[2432]=1;
            refused(err);
            return null;
        }
    });
}
function defaultChoicesFor(g, player, way, x) {__u[2433]=1;
    const face = way.castFace;
    const one = (c)=>c ? [
            c
        ] : [];
    if (isPermanentCard(face)) {__u[2434]=1;
        const aura = auraTargetSpec(face);
        if (!aura) return [
            {}
        ];
        const targets = defaultTargets(g, player, [
            aura
        ], way.o, x);
        return one(targets ? {
            targets
        } : null);
    }
    const programs = spellPrograms(face);
    if (!programs) return [
        {}
    ];
    if (way.allModes) return one(defaultEntwined(g, player, way.o, face));
    return defaultProgramChoices(g, player, way.o, programs, way.holds, x, hasModeCosts(face) ? 8 : 1);
}

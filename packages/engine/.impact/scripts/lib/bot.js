import { activatedAbilities, attackRestriction, attackTax, combatLimits, mustAttack, blockDeclarationProblem, blockProblem, chars, costPromptOpen, costPrompts, flatten, hasKeyword, hasRule, spellPrograms, targetCandidates, targetingAs, withCostAnswers } from '../../src/index.js';
import { defaultCastChoice } from '../../src/legal.js';
import { planAutoTap } from '../../src/autotap.js';
import { parseManaCost } from '../../src/mana.js';
import { controlledByTargetIndex, ownedByTargetIndex, relatedPick, withTargetX } from '../../src/targets.js';
export function createBot(opts) {__u[3504]=1;
    const rnd = opts.rnd;
    const pick = (xs)=>xs[Math.floor(rnd() * xs.length)];
    const shuffle = (xs)=>{__u[3505]=1;
        for(let i = xs.length - 1; i > 0; i--){__u[3506]=1;
            const j = Math.floor(rnd() * (i + 1));
            [xs[i], xs[j]] = [
                xs[j],
                xs[i]
            ];
        }
        return xs;
    };
    const C = Boolean(opts.constructive);
    const spared = ()=>opts.protect?.() ?? new Set();
    const idOf = (x)=>typeof x === 'string' ? x : x && typeof x === 'object' && x.kind === 'object' ? x.object : '';
    const coin = (p, sure)=>C ? sure : rnd() < p;
    const order = (xs)=>{__u[3507]=1;
        if (!C) return shuffle(xs);
        const s = spared();
        return s.size ? [
            ...xs.filter((x)=>!s.has(idOf(x))),
            ...xs.filter((x)=>s.has(idOf(x)))
        ] : xs;
    };
    const one = (xs)=>C ? order([
            ...xs
        ])[0] : pick(xs);
    const howMany = (min, max, want)=>C ? Math.max(min, Math.min(max, want)) : min + Math.floor(rnd() * (max - min + 1));
    const mixed = (xs)=>C ? order(xs) : xs.sort(()=>rnd() - 0.5);
    let current = null;
    const ownerOf = (t)=>t.kind === 'object' ? current?.objects[t.object]?.owner : undefined;
    function sample(all, count, upTo, min = 0, sameOwner) {__u[3508]=1;
        const owner = sameOwner && all.length ? ownerOf(one(all)) : undefined;
        const candidates = owner ? all.filter((t)=>ownerOf(t) === owner) : all;
        const most = Math.min(count, candidates.length);
        const n = upTo ? Math.min(most, howMany(min, most, 2)) : count;
        return order([
            ...candidates
        ]).slice(0, n);
    }
    function playerOfTarget(t) {__u[3509]=1;
        if (!t || t.kind === 'ability') return undefined;
        if (t.kind === 'player') return t.player;
        const o = current?.objects[t.object];
        return o ? o.zone === 'battlefield' ? o.controller : o.owner : undefined;
    }
    function dependent(candidates, index, picked) {__u[3510]=1;
        if (index === undefined) return candidates;
        const who = playerOfTarget(picked[index]?.[0]);
        return candidates.filter((t)=>who !== undefined && playerOfTarget(t) === who);
    }
    function samplePrompts(prompts) {__u[3511]=1;
        const out = [];
        prompts.forEach((pr, i)=>{__u[3512]=1;
            const later = prompts.filter((q)=>q.controlledByTarget === i && (q.upTo ? q.min ?? 0 : q.count) > 0);
            const enough = (t)=>later.every((q)=>q.candidates.filter((c)=>playerOfTarget(c) === playerOfTarget(t) && JSON.stringify(c) !== JSON.stringify(t)).length >= (q.upTo ? q.min ?? 0 : q.count));
            const own = later.length && pr.candidates.some(enough) ? pr.candidates.filter(enough) : pr.candidates;
            const attachedTo = pr.attachedToTarget !== undefined ? out[pr.attachedToTarget]?.[0] : undefined;
            const onIt = (t)=>pr.attachedToTarget === undefined || t.kind === 'object' && attachedTo?.kind === 'object' && current?.objects[t.object]?.attachedTo?.id === attachedTo.object;
            const fresh = (t)=>!pr.another || !out.flat().some((u)=>JSON.stringify(u) === JSON.stringify(t));
            out.push(samplePrompt({
                ...pr,
                candidates: dependent(own, pr.controlledByTarget, out).filter(onIt).filter(fresh)
            }));
        });
        return out;
    }
    function samplePrompt(pr) {__u[3513]=1;
        if (!pr.perPlayer) return together(pr, sample(pr.candidates, pr.count, pr.upTo, pr.min, pr.sameOwner));
        const whose = (t)=>t.kind === 'object' ? current?.objects[t.object]?.zone === 'battlefield' ? current.objects[t.object].controller : current?.objects[t.object]?.owner : undefined;
        const groups = new Map();
        for (const t of pr.candidates)groups.set(whose(t), [
            ...groups.get(whose(t)) ?? [],
            t
        ]);
        const picks = [
            ...groups.values()
        ].map((ts)=>one(ts));
        return picks.filter((_, i)=>i < (pr.min ?? 0) || coin(0.8, true));
    }
    function together(pr, picked) {__u[3514]=1;
        if (!pr.related || !current) return picked;
        const pick = relatedPick(current, pr.related, picked, picked.length);
        return pick.length >= (pr.upTo ? pr.min ?? 0 : pr.count) ? pick : relatedPick(current, pr.related, pr.candidates, pr.count);
    }
    function randomiseTargets(g, a) {__u[3515]=1;
        return targetingAs(a.type === 'activate', ()=>randomiseTargetsNow(g, a));
    }
    function randomiseTargetsNow(g, a) {__u[3516]=1;
        current = g;
        if (a.type !== 'cast' && a.type !== 'activate' || !a.targets?.length) return a;
        const o = g.objects[a.object];
        let specs;
        try {__u[3517]=1;
            if (a.type === 'cast') {__u[3518]=1;
                const face = g.cards[o.card].faces[a.face ?? 0];
                const programs = spellPrograms(face);
                if (!programs) return a;
                specs = flatten(programs, a.modes).specs;
            } else {__u[3519]=1;
                specs = flatten([
                    activatedAbilities(g, o)[a.ability]
                ], a.modes).specs;
            }
        } catch  {__u[3520]=1;
            return a;
        }
        if (specs.some((s)=>s.perPlayer)) return a;
        const x = a.x ?? 0;
        const distinct = (spec, picked)=>{__u[3521]=1;
            if (!spec.distinctManaValues && !spec.differentControllers && !spec.shareCreatureType && !spec.shareCardType && spec.maxTotalMV === undefined) return picked;
            const pick = relatedPick(g, spec, picked, picked.length);
            return pick.length >= (spec.upTo ? spec.min ?? 0 : spec.count ?? 1) ? pick : relatedPick(g, spec, targetCandidates(g, a.player, spec, o), spec.count ?? 1);
        };
        const out = [];
        let stuck = false;
        withTargetX(x, ()=>{__u[3522]=1;
            for (const spec of specs){__u[3523]=1;
                const attachedIndex = spec.filter?.attachedToRef?.ref === 'target' ? spec.filter.attachedToRef.index ?? 0 : undefined;
                const attachedTo = attachedIndex !== undefined ? out[attachedIndex]?.[0] : undefined;
                const candidates = dependent(targetCandidates(g, a.player, spec, o), controlledByTargetIndex(spec.filter) ?? ownedByTargetIndex(spec.filter), out).filter((t)=>attachedIndex === undefined || t.kind === 'object' && attachedTo?.kind === 'object' && g.objects[t.object]?.attachedTo?.id === attachedTo.object);
                if (!spec.upTo && candidates.length < (spec.count ?? 1)) stuck = true;
                out.push(distinct(spec, sample(candidates, spec.count ?? 1, Boolean(spec.upTo), spec.upTo ? spec.min ?? 0 : 0, spec.sameOwner)));
            }
        });
        return stuck ? a : {
            ...a,
            targets: out
        };
    }
    function answerFor(g) {__u[3524]=1;
        current = g;
        const p = g.pending;
        if (!p) return null;
        const me = p.player;
        const hand = ()=>[
                ...g.zones.hand[me] ?? []
            ];
        switch(p.kind){
            case 'mulligan':__u[3525]=1;
                return {
                    player: me,
                    answer: {
                        kind: 'mulligan',
                        keep: coin(0.85, true) || g.players[me].mulligans >= 2
                    }
                };
            case 'bottom_cards':__u[3526]=1;
                return {
                    player: me,
                    answer: {
                        kind: 'bottom_cards',
                        objects: order(hand()).slice(0, p.count)
                    }
                };
            case 'opening_battlefield':__u[3527]=1;
                {__u[3528]=1;
                    const objects = p.candidates.filter(()=>coin(0.8, false));
                    const needed = objects.filter((id)=>p.exileFor?.includes(id)).length;
                    const exile = order(hand().filter((id)=>!objects.includes(id))).slice(0, needed);
                    return {
                        player: me,
                        answer: {
                            kind: 'opening_battlefield',
                            objects,
                            ...needed ? {
                                exile
                            } : {}
                        }
                    };
                }
            case 'dredge':__u[3529]=1;
                return {
                    player: me,
                    answer: {
                        kind: 'dredge',
                        object: coin(0.5, false) && p.candidates.length ? one(p.candidates) : null
                    }
                };
            case 'untap_limit':__u[3530]=1;
                return {
                    player: me,
                    answer: {
                        kind: 'untap_limit',
                        objects: mixed([
                            ...p.candidates
                        ]).slice(0, p.n)
                    }
                };
            case 'keep_tapped':__u[3531]=1;
                return {
                    player: me,
                    answer: {
                        kind: 'keep_tapped',
                        objects: p.candidates.filter(()=>coin(0.5, false))
                    }
                };
            case 'discard_to_hand_size':__u[3532]=1;
                return {
                    player: me,
                    answer: {
                        kind: 'discard_to_hand_size',
                        objects: order(hand()).slice(0, p.count)
                    }
                };
            case 'discard':__u[3533]=1;
                return {
                    player: me,
                    answer: {
                        kind: 'discard',
                        objects: order(hand()).slice(0, Math.min(p.count, hand().length))
                    }
                };
            case 'legend_rule':__u[3534]=1;
                return {
                    player: me,
                    answer: {
                        kind: 'legend_rule',
                        keep: C ? p.objects.find((id)=>spared().has(id)) ?? p.objects[0] : pick(p.objects)
                    }
                };
            case 'commander_zone':__u[3535]=1;
                return {
                    player: me,
                    answer: {
                        kind: 'commander_zone',
                        move: coin(0.8, true)
                    }
                };
            case 'manual_resolution':__u[3536]=1;
                return {
                    player: me,
                    answer: {
                        kind: 'manual_resolution',
                        done: true
                    }
                };
            case 'may':__u[3537]=1;
                return {
                    player: me,
                    answer: {
                        kind: 'may',
                        yes: coin(0.7, true)
                    }
                };
            case 'cast_free':__u[3538]=1;
                {__u[3539]=1;
                    const choice = coin(0.8, true) ? defaultCastChoice(g, me, p.object) : null;
                    return {
                        player: me,
                        answer: choice ? {
                            kind: 'cast_free',
                            cast: true,
                            ...choice
                        } : {
                            kind: 'cast_free',
                            cast: false
                        }
                    };
                }
            case 'copy_targets':__u[3540]=1;
                {__u[3541]=1;
                    const fresh = [];
                    for (const pr of p.prompts){__u[3542]=1;
                        const free = pr.candidates.filter((t)=>!pr.another || !fresh.flat().some((u)=>JSON.stringify(u) === JSON.stringify(t)));
                        fresh.push((C ? order(free.reverse()) : mixed(free)).slice(0, pr.count));
                    }
                    const ok = p.prompts.every((pr, i)=>fresh[i].length === pr.count || pr.upTo && fresh[i].length <= pr.count);
                    if (p.mustChange) return {
                        player: me,
                        answer: {
                            kind: 'copy_targets',
                            targets: fresh
                        }
                    };
                    return {
                        player: me,
                        answer: {
                            kind: 'copy_targets',
                            ...ok && coin(0.5, true) ? {
                                targets: fresh
                            } : {}
                        }
                    };
                }
            case 'pay':__u[3543]=1;
                return {
                    player: me,
                    answer: {
                        kind: 'pay',
                        pay: coin(0.5, true),
                        ...p.x ? {
                            x: howMany(0, Math.min(p.x.max ?? 4, 4), 2)
                        } : {}
                    }
                };
            case 'sacrifice':__u[3544]=1;
                return {
                    player: me,
                    answer: {
                        kind: 'sacrifice',
                        objects: order([
                            ...p.candidates
                        ]).slice(0, p.count)
                    }
                };
            case 'search':__u[3545]=1;
                {__u[3546]=1;
                    const n = p.mustFind ? Math.min(p.count, p.candidates.length) : howMany(0, Math.min(p.count, p.candidates.length), p.count);
                    let pool = order([
                        ...p.candidates
                    ]);
                    if (p.sameLandType && pool.length) {__u[3547]=1;
                        const sub = (id)=>g.cards[g.objects[id].card].faces[0].subtypes;
                        pool = [
                            pool[0],
                            ...pool.slice(1).filter((id)=>sub(id).some((t)=>sub(pool[0]).includes(t)))
                        ];
                    }
                    if (p.distinctNames) {__u[3548]=1;
                        const seen = new Set();
                        pool = pool.filter((id)=>{__u[3549]=1;
                            const name = g.cards[g.objects[id].card].name;
                            return seen.has(name) ? false : (seen.add(name), true);
                        });
                    }
                    if (p.kinds) {__u[3550]=1;
                        const used = new Set();
                        pool = pool.filter((id)=>{__u[3551]=1;
                            const k = (p.kinds[id] ?? []).find((x)=>!used.has(x));
                            return k === undefined ? false : (used.add(k), true);
                        });
                    }
                    if (p.totalMV) {__u[3552]=1;
                        let left = p.totalMV.max;
                        pool = pool.filter((id)=>p.totalMV.of[id] <= left ? (left -= p.totalMV.of[id], true) : false);
                    }
                    return {
                        player: me,
                        answer: {
                            kind: 'search',
                            objects: pool.slice(0, n)
                        }
                    };
                }
            case 'scry':__u[3553]=1;
                {__u[3554]=1;
                    const xs = order([
                        ...p.objects
                    ]);
                    const k = p.reorder ? xs.length : howMany(0, xs.length, xs.length);
                    return {
                        player: me,
                        answer: {
                            kind: 'scry',
                            top: xs.slice(0, k),
                            bottom: xs.slice(k)
                        }
                    };
                }
            case 'surveil':__u[3555]=1;
                {__u[3556]=1;
                    const xs = order([
                        ...p.objects
                    ]);
                    const k = howMany(0, xs.length, xs.length);
                    return {
                        player: me,
                        answer: {
                            kind: 'surveil',
                            top: xs.slice(0, k),
                            graveyard: xs.slice(k)
                        }
                    };
                }
            case 'proliferate':__u[3557]=1;
                return {
                    player: me,
                    answer: {
                        kind: 'proliferate',
                        objects: p.objects.filter(()=>coin(0.6, true)),
                        players: p.players.filter(()=>coin(0.5, true))
                    }
                };
            case 'choose_option':__u[3558]=1;
                return {
                    player: me,
                    answer: {
                        kind: 'choose_option',
                        choice: one(p.options)
                    }
                };
            case 'choose_objects':__u[3559]=1;
                {__u[3560]=1;
                    const n = C ? Math.max(p.min, Math.min(p.max, p.candidates.length, 2)) : p.min + Math.floor(rnd() * (Math.min(p.max, p.candidates.length) - p.min + 1));
                    if (p.kinds) {__u[3561]=1;
                        const used = new Set();
                        const objects = [];
                        for (const id of order([
                            ...p.candidates
                        ])){__u[3562]=1;
                            if (objects.length >= n) break;
                            const k = (p.kinds[id] ?? []).find((x)=>!used.has(x));
                            if (k === undefined) continue;
                            used.add(k);
                            objects.push(id);
                        }
                        return {
                            player: me,
                            answer: {
                                kind: 'choose_objects',
                                objects
                            }
                        };
                    }
                    if (p.distinctNames) {__u[3563]=1;
                        const seen = new Set();
                        const objects = order([
                            ...p.candidates
                        ]).filter((id)=>{__u[3564]=1;
                            const name = g.cards[g.objects[id].card].name;
                            return seen.has(name) ? false : (seen.add(name), true);
                        });
                        return {
                            player: me,
                            answer: {
                                kind: 'choose_objects',
                                objects: objects.slice(0, Math.max(n, p.min))
                            }
                        };
                    }
                    if (p.totalMV) {__u[3565]=1;
                        let left = p.totalMV.max;
                        const objects = order([
                            ...p.candidates
                        ]).filter((id)=>p.totalMV.of[id] <= left ? (left -= p.totalMV.of[id], true) : false).slice(0, Math.max(n, p.min));
                        return {
                            player: me,
                            answer: {
                                kind: 'choose_objects',
                                objects
                            }
                        };
                    }
                    return {
                        player: me,
                        answer: {
                            kind: 'choose_objects',
                            objects: order([
                                ...p.candidates
                            ]).slice(0, n)
                        }
                    };
                }
            case 'as_enters':__u[3566]=1;
                if (p.choice === 'pay_life') return {
                    player: me,
                    answer: {
                        kind: 'as_enters',
                        pay: g.players[me].life >= (p.amount ?? 0) && coin(0.6, true)
                    }
                };
                if (p.choice === 'discard_or_leave') return {
                    player: me,
                    answer: {
                        kind: 'as_enters',
                        reveal: p.candidates?.length && coin(0.8, true) ? one(p.candidates) : null
                    }
                };
                if (p.choice === 'reveal') return {
                    player: me,
                    answer: {
                        kind: 'as_enters',
                        reveal: p.candidates?.length && coin(0.8, true) ? one(p.candidates) : null
                    }
                };
                if (p.choice === 'counter') return {
                    player: me,
                    answer: {
                        kind: 'as_enters',
                        pay: coin(0.5, true)
                    }
                };
                if (p.choice === 'sacrifice_or_leave') return {
                    player: me,
                    answer: {
                        kind: 'as_enters',
                        sacrifice: mixed([
                            ...p.candidates ?? []
                        ]).slice(0, p.amount ?? 1)
                    }
                };
                if (p.choice === 'devour') return {
                    player: me,
                    answer: {
                        kind: 'as_enters',
                        sacrifice: (p.candidates ?? []).filter(()=>coin(0.3, false))
                    }
                };
                if (p.choice === 'copy' || p.choice === 'exchange_text') return {
                    player: me,
                    answer: {
                        kind: 'as_enters',
                        copy: p.candidates?.length && coin(0.9, true) ? one(p.candidates) : null
                    }
                };
                if (p.choice === 'enchant' && p.candidates?.length) return {
                    player: me,
                    answer: {
                        kind: 'as_enters',
                        attach: one(p.candidates)
                    }
                };
                if (p.choice === 'size') return {
                    player: me,
                    answer: {
                        kind: 'as_enters',
                        size: {
                            power: howMany(0, 4, 2),
                            toughness: howMany(1, 4, 2),
                            counters: howMany(0, 2, 0)
                        }
                    }
                };
                if (p.choice === 'loyalty') return {
                    player: me,
                    answer: {
                        kind: 'as_enters',
                        loyalty: howMany(1, 5, 3)
                    }
                };
                return {
                    player: me,
                    answer: {
                        kind: 'as_enters',
                        choice: one(p.options ?? [])
                    }
                };
            case 'declare_attackers':__u[3567]=1;
                {__u[3568]=1;
                    const attacks = p.attackers.filter((id)=>mustAttack(g, g.objects[id]) || (C ? spared().has(id) : rnd() < 0.6)).flatMap((attacker)=>{__u[3569]=1;
                        const ok = p.targets.filter((t)=>!attackRestriction(g, g.objects[attacker], t));
                        return ok.length ? [
                            {
                                attacker,
                                target: one(ok)
                            }
                        ] : [];
                    });
                    const limits = combatLimits(g);
                    attacks.sort((a, b)=>Number(mustAttack(g, g.objects[b.attacker])) - Number(mustAttack(g, g.objects[a.attacker])));
                    for(let i = attacks.length - 1; i >= 0; i--){__u[3570]=1;
                        const t = attacks[i].target;
                        const atP = t.kind === 'player' ? attacks.filter((x)=>x.target.kind === 'player' && x.target.player === t.player).length : 0;
                        if (t.kind === 'player' && atP > (limits.attackPlayer[t.player] ?? Infinity)) attacks.splice(i, 1);
                    }
                    if (attacks.length > limits.attack) attacks.length = limits.attack;
                    if (attacks.length === 1 && hasRule(g, g.objects[attacks[0].attacker], 'cant_attack_alone')) {__u[3571]=1;
                        const friend = mustAttack(g, g.objects[attacks[0].attacker]) ? p.attackers.find((id)=>id !== attacks[0].attacker && p.targets.some((t)=>!attackRestriction(g, g.objects[id], t))) : undefined;
                        if (friend) attacks.push({
                            attacker: friend,
                            target: one(p.targets.filter((t)=>!attackRestriction(g, g.objects[friend], t)))
                        });
                        else attacks.length = 0;
                    }
                    const tax = attackTax(g, attacks);
                    if (tax && (coin(0.3, false) || !planAutoTap(g, me, parseManaCost(tax), 0, attacks.map((a)=>a.attacker)))) {__u[3572]=1;
                        const free = attacks.flatMap((a)=>{__u[3573]=1;
                            if (!attackTax(g, [
                                a
                            ])) return [
                                a
                            ];
                            const o = g.objects[a.attacker];
                            const alt = mustAttack(g, o) ? p.targets.find((t)=>!attackRestriction(g, o, t) && !attackTax(g, [
                                    {
                                        attacker: a.attacker,
                                        target: t
                                    }
                                ])) : undefined;
                            return alt ? [
                                {
                                    attacker: a.attacker,
                                    target: alt
                                }
                            ] : [];
                        });
                        attacks.length = 0;
                        attacks.push(...free);
                        if (attacks.length === 1 && hasRule(g, g.objects[attacks[0].attacker], 'cant_attack_alone')) {__u[3574]=1;
                            const lone = attacks[0].attacker;
                            const friend = mustAttack(g, g.objects[lone]) ? p.attackers.find((id)=>id !== lone && p.targets.some((t)=>!attackRestriction(g, g.objects[id], t) && !attackTax(g, [
                                        {
                                            attacker: id,
                                            target: t
                                        }
                                    ]))) : undefined;
                            if (friend) attacks.push({
                                attacker: friend,
                                target: one(p.targets.filter((t)=>!attackRestriction(g, g.objects[friend], t) && !attackTax(g, [
                                        {
                                            attacker: friend,
                                            target: t
                                        }
                                    ])))
                            });
                            else attacks.length = 0;
                        }
                    }
                    const exert = attacks.map((a)=>a.attacker).filter((id)=>p.exertable?.includes(id) && coin(0.6, true));
                    const home = (p.enlistable ?? []).filter((id)=>!attacks.some((a)=>a.attacker === id));
                    const enlist = attacks.filter((a)=>p.enlisters?.includes(a.attacker) && coin(0.5, true)).slice(0, home.length).map((a, i)=>({
                            attacker: a.attacker,
                            tap: home[i]
                        }));
                    return {
                        player: me,
                        answer: {
                            kind: 'declare_attackers',
                            attacks,
                            ...exert.length ? {
                                exert
                            } : {},
                            ...enlist.length ? {
                                enlist
                            } : {}
                        }
                    };
                }
            case 'declare_blockers':__u[3575]=1;
                {__u[3576]=1;
                    const random = ()=>{__u[3577]=1;
                        const blocks = [];
                        for (const blocker of p.blockers){__u[3578]=1;
                            if (coin(0.5, true)) continue;
                            const options = p.attackers.filter((a)=>!blockProblem(g, g.objects[blocker], g.objects[a]) && !hasKeyword(g, g.objects[a], 'menace'));
                            if (!options.length) continue;
                            const first = one(options);
                            blocks.push({
                                blocker,
                                attacker: first
                            });
                            const extra = chars(g, g.objects[blocker]).combat.reduce((n, r)=>n + (r.extraBlocks ?? 0), 0);
                            for (const other of order(options.filter((a)=>a !== first)).slice(0, extra))if (coin(0.5, false)) blocks.push({
                                blocker,
                                attacker: other
                            });
                        }
                        return blocks;
                    };
                    const forced = ()=>{__u[3579]=1;
                        const must = (a, kind)=>chars(g, g.objects[a]).combat.some((r)=>r.mustBeBlocked === kind);
                        const blocks = [];
                        for (const blocker of p.blockers){__u[3580]=1;
                            const lure = p.attackers.find((a)=>must(a, 'all') && !blockProblem(g, g.objects[blocker], g.objects[a]));
                            if (lure) blocks.push({
                                blocker,
                                attacker: lure
                            });
                        }
                        for (const blocker of p.blockers){__u[3581]=1;
                            if (blocks.some((x)=>x.blocker === blocker)) continue;
                            const o = g.objects[blocker];
                            const reqs = (o.mustBlock ?? []).filter((m)=>m.turn === g.turn);
                            const wanted = reqs.flatMap((m)=>m.attacker && p.attackers.includes(m.attacker.id) && !blockProblem(g, o, g.objects[m.attacker.id]) ? [
                                    m.attacker.id
                                ] : []);
                            const any = hasRule(g, o, 'blocks_each_combat') || reqs.some((m)=>!m.attacker);
                            const choice = wanted[0] ?? (any ? p.attackers.find((a)=>!blockProblem(g, o, g.objects[a]) && !hasKeyword(g, g.objects[a], 'menace')) : undefined);
                            if (choice) blocks.push({
                                blocker,
                                attacker: choice
                            });
                            else if (any) {__u[3582]=1;
                                const menace = p.attackers.find((a)=>!blockProblem(g, o, g.objects[a]));
                                const friend = menace ? p.blockers.find((x)=>x !== blocker && !blocks.some((y)=>y.blocker === x) && !blockProblem(g, g.objects[x], g.objects[menace])) : undefined;
                                if (menace && friend) blocks.push({
                                    blocker,
                                    attacker: menace
                                }, {
                                    blocker: friend,
                                    attacker: menace
                                });
                            }
                        }
                        for (const a of p.attackers.filter((x)=>must(x, 'one'))){__u[3583]=1;
                            if (blocks.some((x)=>x.attacker === a)) continue;
                            const free = p.blockers.find((b)=>!blocks.some((x)=>x.blocker === b) && !blockProblem(g, g.objects[b], g.objects[a]));
                            if (free) blocks.push({
                                blocker: free,
                                attacker: a
                            });
                        }
                        return blocks;
                    };
                    for(let k = 0; k < 12; k++){__u[3584]=1;
                        const blocks = k < 10 ? random() : k === 10 ? forced() : [];
                        if (!blockDeclarationProblem(g, me, blocks)) return {
                            player: me,
                            answer: {
                                kind: 'declare_blockers',
                                blocks
                            }
                        };
                    }
                    return {
                        player: me,
                        answer: {
                            kind: 'declare_blockers',
                            blocks: forced()
                        }
                    };
                }
            case 'assign_combat_damage':__u[3585]=1;
                return {
                    player: me,
                    answer: {
                        kind: 'assign_combat_damage',
                        assignments: Object.fromEntries(p.choices.map((c)=>[
                                c.attacker,
                                c.unblockedTarget && coin(0.5, false) ? [
                                    {
                                        to: c.unblockedTarget,
                                        amount: c.power
                                    }
                                ] : c.suggested
                            ]))
                    }
                };
            case 'trigger_targets':__u[3586]=1;
                {__u[3587]=1;
                    if (p.modes) {__u[3588]=1;
                        const legal = p.modes.options.map((o, i)=>({
                                i,
                                o
                            })).filter(({ i })=>!p.modes.used?.includes(i)).filter(({ o })=>o.prompts.every((pr)=>pr.upTo ? pr.candidates.length >= (pr.min ?? 0) : pr.candidates.length >= pr.count));
                        const n = Math.max(p.modes.min, Math.min(p.modes.max, p.modes.repeat ? p.modes.max : legal.length, C ? 1 : 1 + Math.floor(rnd() * p.modes.max)));
                        const picked = order(legal).slice(0, n);
                        while(p.modes.repeat && picked.length < n && legal.length)picked.push(one(legal));
                        const chosen = picked.sort((a, b)=>a.i - b.i);
                        const targets = chosen.flatMap(({ o })=>samplePrompts(o.prompts));
                        return {
                            player: me,
                            answer: {
                                kind: 'trigger_targets',
                                modes: chosen.map((c)=>c.i),
                                targets: [
                                    ...targets,
                                    ...samplePrompts(p.prompts)
                                ]
                            }
                        };
                    }
                    return {
                        player: me,
                        answer: {
                            kind: 'trigger_targets',
                            targets: samplePrompts(p.prompts)
                        }
                    };
                }
        default:__u[3589]=1;}
        return null;
    }
    function randomiseCosts(g, a) {__u[3590]=1;
        if (C || a.type !== 'cast' && a.type !== 'activate' && a.type !== 'activate_mana') return a;
        let prompts;
        try {__u[3591]=1;
            prompts = costPrompts(g, a);
        } catch  {__u[3592]=1;
            return a;
        }
        if (!prompts.some(costPromptOpen)) return a;
        const taken = new Set();
        const answers = prompts.map((p)=>{__u[3593]=1;
            if (!costPromptOpen(p)) return p.candidates.slice(0, p.min);
            if (p.optional && rnd() < 0.7) return p.chosen;
            const from = shuffle(p.candidates.filter((id)=>!taken.has(id)));
            let picked;
            if (p.total) {__u[3594]=1;
                picked = [];
                let sum = 0;
                for (const id of from){__u[3595]=1;
                    if (sum >= p.total.need) break;
                    picked.push(id);
                    sum += p.total.each[id] ?? 0;
                }
            } else picked = from.slice(0, p.min === p.max ? p.min : p.min + Math.floor(rnd() * (Math.min(p.max, from.length) - p.min + 1)));
            for (const id of picked)taken.add(id);
            return picked;
        });
        return withCostAnswers(a, prompts, answers);
    }
    return {
        answerFor,
        randomiseTargets,
        randomiseCosts,
        samplePrompts,
        pick,
        shuffle
    };
}
export function checkInvariants(g) {__u[3596]=1;
    const seen = new Set();
    const where = (id, zone, owner)=>{__u[3597]=1;
        const o = g.objects[id];
        if (!o) return `${zone} lists missing object ${id}`;
        if (o.zone !== zone) return `${id} is listed in ${zone} but says ${o.zone}`;
        if (owner && o.owner !== owner) return `${id} is in ${owner}'s ${zone} but owned by ${o.owner}`;
        if (seen.has(id)) return `${id} is in two places`;
        seen.add(id);
        return null;
    };
    for (const p of g.order){__u[3598]=1;
        for (const zone of [
            'library',
            'hand',
            'graveyard'
        ]){__u[3599]=1;
            for (const id of g.zones[zone][p] ?? []){__u[3600]=1;
                const err = where(id, zone, p);
                if (err) return err;
            }
        }
        const ps = g.players[p];
        if (!Number.isFinite(ps.life) || Object.values(ps.pool).some((n)=>!Number.isInteger(n) || n < 0)) return `bad numbers for ${p}`;
    }
    for (const zone of [
        'battlefield',
        'exile',
        'command'
    ]){__u[3601]=1;
        for (const id of g.zones[zone]){__u[3602]=1;
            const err = where(id, zone);
            if (err) return err;
        }
    }
    for (const id of g.phasedOut ?? []){__u[3603]=1;
        const err = where(id, 'battlefield');
        if (err) return err;
        if (!g.objects[id].phasedOut) return `${id} is listed as phased out but isn't`;
    }
    for (const e of g.stack){__u[3604]=1;
        if (e.kind === 'spell') {__u[3605]=1;
            const err = where(e.object, 'stack');
            if (err) return err;
        }
    }
    for (const o of Object.values(g.objects)){__u[3606]=1;
        if (!o.meldedInto) continue;
        const a = g.objects[o.meldedInto];
        if (!a || a.zone !== 'battlefield' || o.zone !== 'battlefield' || a.melded?.partner !== o.id) return `${o.id} is melded into ${o.meldedInto}, which isn't melded with it`;
        if (seen.has(o.id)) return `${o.id} is melded but also listed in a zone`;
        seen.add(o.id);
    }
    for (const o of Object.values(g.objects))if (!seen.has(o.id)) return `${o.id} (${o.card}) is in no zone list (${o.zone})`;
    if (!g.over && !g.pending && g.started && g.priority === null) return 'nobody has priority and nothing is pending';
    return null;
}

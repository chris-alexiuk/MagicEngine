import { isRingBearer } from './ring.js';
import { abilitiesOf, canUseTapAbilities, chars, hasKeyword, hasProtectionFrom, hasRule, hasType, matchesFilter, objectAbilities, power, staticConditionHolds, toughness, staticsOf } from './characteristics.js';
import { fitsDamage } from './damage-filter.js';
import { attacksBy } from './history.js';
import { payDuringResolution } from './payment.js';
import { planAutoTap } from './autotap.js';
import { parseManaCost } from './mana.js';
import { RulesError } from './types.js';
import { replaced } from './instead.js';
import { DAMAGE_RULES, dealtTogether, leastDamage } from './instead-damage.js';
import { damageFloor, playerRule } from './player-rules.js';
import { applyLifeGain, counterBlocked, lifeLoss, putPlayerCounters } from './quantities.js';
import { amountOf } from './resolve.js';
import { abilitySources, faceOf, livePlayers, nameOf, nextPlayer, setTapped } from './zones.js';
export function newCombat() {__u[711]=1;
    return {
        attackers: {},
        blockers: {},
        attackersDeclared: false,
        toDeclareBlockers: [],
        firstStrikers: null,
        damageStep: null
    };
}
export function defendingPlayers(g) {__u[712]=1;
    const out = [];
    for(let p = nextPlayer(g, g.active); p !== g.active; p = nextPlayer(g, p))out.push(p);
    return out.filter((p)=>livePlayers(g).includes(p));
}
function stillThere(g, id, zcc) {__u[713]=1;
    const o = g.objects[id];
    return o && o.zone === 'battlefield' && o.zcc === zcc && hasType(g, o, 'Creature') ? o : null;
}
export function attackingCreatures(g) {__u[714]=1;
    if (!g.combat) return [];
    return Object.entries(g.combat.attackers).map(([id, a])=>stillThere(g, id, a.zcc)).filter((o)=>o !== null);
}
export function blockingCreatures(g) {__u[715]=1;
    if (!g.combat) return [];
    return Object.entries(g.combat.blockers).map(([id, b])=>stillThere(g, id, b.zcc)).filter((o)=>o !== null);
}
function defenderOf(g, target) {__u[716]=1;
    if (target.kind === 'player') return target.player;
    const pw = g.objects[target.object];
    return pw && pw.zone === 'battlefield' ? pw.controller : null;
}
function canAttack(g, o) {__u[717]=1;
    return o.zone === 'battlefield' && o.controller === g.active && hasType(g, o, 'Creature') && !o.tapped && !hasType(g, o, 'Battle') && canUseTapAbilities(g, o) && (!hasKeyword(g, o, 'defender') || hasRule(g, o, 'can_attack_with_defender')) && !hasRule(g, o, 'cant_attack');
}
export function attackTargets(g) {__u[718]=1;
    const defenders = defendingPlayers(g);
    const targets = defenders.map((player)=>({
            kind: 'player',
            player
        }));
    for (const id of g.zones.battlefield){__u[719]=1;
        const o = g.objects[id];
        if (defenders.includes(o.controller) && hasType(g, o, 'Planeswalker')) targets.push({
            kind: 'planeswalker',
            object: id
        });
    }
    return targets;
}
export function promptAttackers(g) {__u[720]=1;
    const attackers = g.zones.battlefield.filter((id)=>canAttack(g, g.objects[id]));
    if (attackers.length === 0) {__u[721]=1;
        g.combat.attackersDeclared = true;
        return false;
    }
    const exertable = attackers.filter((id)=>canExert(g, g.objects[id]));
    const enlisters = attackers.filter((id)=>chars(g, g.objects[id]).keywords.some((k)=>k.id === 'enlist'));
    const enlistable = enlisters.length ? enlistCandidates(g) : [];
    g.pending = {
        kind: 'declare_attackers',
        player: g.active,
        attackers,
        targets: attackTargets(g),
        ...exertable.length ? {
            exertable
        } : {},
        ...enlisters.length && enlistable.length ? {
            enlisters,
            enlistable
        } : {}
    };
    return true;
}
function enlistCandidates(g) {__u[722]=1;
    return g.zones.battlefield.filter((id)=>{__u[723]=1;
        const o = g.objects[id];
        return o.controller === g.active && !o.tapped && hasType(g, o, 'Creature') && canUseTapAbilities(g, o);
    });
}
export function canExert(g, o) {__u[724]=1;
    return abilitiesOf(g, o).some((a)=>a.kind === 'static' && a.effect.type === 'exert_option' && !(a.effect.notExertedThisTurn && o.exertedTurn === g.turn) || a.kind === 'triggered' && a.trigger.type === 'exerted' && Boolean(a.trigger.option) && !(a.trigger.notExertedThisTurn && o.exertedTurn === g.turn));
}
function combatDamageOf(g, o) {__u[725]=1;
    if (hasRule(g, o, 'assigns_no_combat_damage')) return 0;
    return hasRule(g, o, 'damage_by_toughness') ? toughness(g, o) : power(g, o);
}
export function goaders(g, o) {__u[726]=1;
    const out = [
        ...o.goadedBy ?? []
    ];
    for (const r of chars(g, o).combat){__u[727]=1;
        const by = r.goaded && r.from ? g.objects[r.from]?.controller : undefined;
        if (by && !out.includes(by)) out.push(by);
    }
    return out;
}
export function mustAttack(g, o) {__u[728]=1;
    return hasRule(g, o, 'attacks_each_combat') || goaders(g, o).length > 0 || o.attacksPlayer?.turn === g.turn;
}
export function attackRestriction(g, o, target) {__u[729]=1;
    const goadedBy = goaders(g, o);
    if (goadedBy.length) {__u[730]=1;
        const defender = defenderOf(g, target);
        if (defender && goadedBy.includes(defender) && attackTargets(g).some((t)=>!goadedBy.includes(defenderOf(g, t) ?? '') && !otherRestriction(g, o, t))) {__u[731]=1;
            return `${nameOf(g, o)} is goaded: it attacks a player other than the one who goaded it, if able.`;
        }
    }
    const must = o.attacksPlayer?.turn === g.turn ? o.attacksPlayer.player : undefined;
    if (must && defenderOf(g, target) !== must && attackTargets(g).some((t)=>defenderOf(g, t) === must && !otherRestriction(g, o, t))) {__u[732]=1;
        return `${nameOf(g, o)} attacks ${g.players[must]?.name ?? must} this turn if able.`;
    }
    return otherRestriction(g, o, target);
}
function otherRestriction(g, o, target) {__u[733]=1;
    if (target.kind === 'player' && hasRule(g, o, 'cant_attack_same_player')) {__u[734]=1;
        if (attacksBy(g, o).some((a)=>a.target.kind === 'player' && a.target.player === target.player)) return `${nameOf(g, o)} can’t attack a player it has already attacked this turn.`;
    }
    for (const [src, a] of staticsOf(g, 'attack_tax')){__u[735]=1;
        const e = a.effect;
        if (!e.banned || !staticConditionHolds(g, e, src)) continue;
        const at = target.kind === 'player' ? target.player === src.controller : Boolean(e.planeswalkers) && g.objects[target.object]?.controller === src.controller;
        if (at && (!e.filter || matchesFilter(g, o, e.filter, {
            controller: src.controller,
            source: src
        }))) return `${nameOf(g, o)} can’t attack ${g.players[src.controller]?.name ?? src.controller}${e.planeswalkers ? ' or their planeswalkers' : ''}.`;
    }
    for (const r of chars(g, o).combat){__u[736]=1;
        if (r.cantAttackPlayer && (target.kind === 'player' ? target.player === r.cantAttackPlayer : g.objects[target.object]?.controller === r.cantAttackPlayer && hasType(g, g.objects[target.object], 'Planeswalker'))) return `${nameOf(g, o)} can’t attack ${g.players[r.cantAttackPlayer]?.name ?? r.cantAttackPlayer} or their planeswalkers.`;
    }
    for (const r of chars(g, o).combat){__u[737]=1;
        if (!r.attackOnlyIfDefenderControls) continue;
        const defender = defenderOf(g, target);
        const f = r.attackOnlyIfDefenderControls;
        const ok = defender && g.zones.battlefield.some((id)=>g.objects[id].controller === defender && matchesFilter(g, g.objects[id], f, {
                controller: defender,
                source: o
            }));
        if (!ok) return `${nameOf(g, o)} can’t attack unless that player controls a ${[
            ...f.subtypes ?? [],
            ...f.types ?? []
        ].join(' or ') || 'matching permanent'}.`;
    }
    for (const r of chars(g, o).combat){__u[738]=1;
        if (!r.attackNotIfDefenderControls) continue;
        const defender = defenderOf(g, target);
        const f = r.attackNotIfDefenderControls;
        if (defender && g.zones.battlefield.some((id)=>g.objects[id].controller === defender && matchesFilter(g, g.objects[id], f, {
                controller: defender,
                source: o
            }))) return `${nameOf(g, o)} can’t attack while that player controls a ${[
            ...f.subtypes ?? [],
            ...f.types ?? []
        ].join(' or ') || 'matching permanent'} like that.`;
    }
    return null;
}
const sameTarget = (a, b)=>a.kind === b.kind && (a.kind === 'player' ? a.player === b.player : a.object === b.object);
export function blockTax(g, blockers) {__u[739]=1;
    let out = '';
    const each = [
        ...new Set(blockers)
    ];
    for (const [src, a] of staticsOf(g, 'attack_tax')){__u[740]=1;
        const e = a.effect;
        if (!(e.blocks || e.alsoBlocks) || !staticConditionHolds(g, e, src)) continue;
        const cost = taxCost(g, e, src);
        if (cost === null) continue;
        const subject = e.subject ? taxSubject(g, e, src) : undefined;
        for (const b of each){__u[741]=1;
            const o = g.objects[b];
            if (subject !== undefined && b !== subject) continue;
            if (o && (!e.filter || matchesFilter(g, o, e.filter, {
                controller: src.controller,
                source: src
            }))) out += cost;
        }
    }
    return out;
}
function taxCost(g, e, src) {__u[742]=1;
    if (!e.x) return e.cost;
    const n = amountOf({
        g,
        controller: src.controller,
        source: src,
        events: [],
        targets: [],
        x: 0,
        memo: {}
    }, e.x);
    return n > 0 ? `{${n}}` : null;
}
function taxSubject(g, e, src) {__u[743]=1;
    if (e.subject === 'self') return src.id;
    const to = src.attachedTo && g.objects[src.attachedTo.id];
    return to && to.zcc === src.attachedTo.zcc && to.zone === 'battlefield' ? to.id : undefined;
}
export function attackTax(g, attacks) {__u[744]=1;
    let out = '';
    for (const [src, a] of staticsOf(g, 'attack_tax')){__u[745]=1;
        const e = a.effect;
        if (e.banned || e.blocks || !staticConditionHolds(g, e, src)) continue;
        const cost = taxCost(g, e, src);
        if (cost === null) continue;
        if (e.subject) {__u[746]=1;
            const subject = taxSubject(g, e, src);
            if (subject && attacks.some((x)=>x.attacker === subject)) out += cost;
            continue;
        }
        for (const { attacker, target } of attacks){__u[747]=1;
            const at = target.kind === 'player' ? target.player === src.controller : Boolean(e.planeswalkers) && g.objects[target.object]?.controller === src.controller;
            const o = g.objects[attacker];
            if (!at || !o || e.filter && !matchesFilter(g, o, e.filter, {
                controller: src.controller,
                source: src
            })) continue;
            out += cost;
        }
    }
    return out;
}
function freeAttacks(g, o, attacks) {__u[748]=1;
    if (!canAttack(g, o)) return [];
    const { attackPlayer } = combatLimits(g);
    const open = (t)=>t.kind !== 'player' || attacks.filter((a)=>a.target.kind === 'player' && a.target.player === t.player).length < (attackPlayer[t.player] ?? Infinity);
    return attackTargets(g).filter((t)=>open(t) && !attackRestriction(g, o, t) && !attackTax(g, [
            {
                attacker: o.id,
                target: t
            }
        ]));
}
function unmetAttacker(g, attacks) {__u[749]=1;
    const full = attacks.length >= combatLimits(g).attack;
    for (const id of g.zones.battlefield){__u[750]=1;
        const o = g.objects[id];
        if (attacks.some((a)=>a.attacker === id) || !canAttack(g, o) || !mustAttack(g, o) || !freeAttacks(g, o, attacks).length) continue;
        if (full && attacks.every((a)=>mustAttack(g, g.objects[a.attacker]))) continue;
        if (hasRule(g, o, 'cant_attack_alone') && !attacks.length && !g.zones.battlefield.some((x)=>x !== id && freeAttacks(g, g.objects[x], attacks).length)) continue;
        return o;
    }
    return null;
}
export function fewestAttackers(g) {__u[751]=1;
    const attacks = [];
    for(let o = unmetAttacker(g, attacks); o; o = unmetAttacker(g, attacks))attacks.push({
        attacker: o.id,
        target: freeAttacks(g, o, attacks)[0]
    });
    if (attacks.length === 1 && hasRule(g, g.objects[attacks[0].attacker], 'cant_attack_alone')) {__u[752]=1;
        for (const id of g.zones.battlefield){__u[753]=1;
            const [target] = id === attacks[0].attacker ? [] : freeAttacks(g, g.objects[id], attacks);
            if (!target) continue;
            attacks.push({
                attacker: id,
                target
            });
            break;
        }
    }
    return attacks;
}
export function combatLimits(g) {__u[754]=1;
    const out = {
        attack: Infinity,
        block: Infinity,
        attackPlayer: {}
    };
    for (const id of g.zones.battlefield){__u[755]=1;
        const o = g.objects[id];
        for (const a of objectAbilities(g, o)){__u[756]=1;
            if (a.kind !== 'static' || a.effect.type !== 'combat_limit') continue;
            const n = Number(a.effect.amount ?? 1);
            if (a.effect.what === 'block') out.block = Math.min(out.block, n);
            else if (a.effect.you) out.attackPlayer[o.controller] = Math.min(out.attackPlayer[o.controller] ?? Infinity, n);
            else out.attack = Math.min(out.attack, n);
        }
    }
    return out;
}
export function declareAttackers(g, attacks, events, exert = [], enlist = []) {__u[757]=1;
    for (const { attacker, tap } of enlist){__u[758]=1;
        const a = g.objects[attacker];
        if (!a || !attacks.some((x)=>x.attacker === attacker) || !chars(g, a).keywords.some((k)=>k.id === 'enlist')) throw new RulesError('Only an attacking creature with enlist can enlist.');
        if (attacks.some((x)=>x.attacker === tap) || !enlistCandidates(g).includes(tap)) throw new RulesError('Enlist taps an untapped creature that isn’t attacking.');
    }
    if (new Set(enlist.map((x)=>x.tap)).size !== enlist.length || new Set(enlist.map((x)=>x.attacker)).size !== enlist.length) throw new RulesError('Each creature enlists once.');
    for (const id of exert){__u[759]=1;
        const o = g.objects[id];
        if (!o || !attacks.some((a)=>a.attacker === id)) throw new RulesError('Only an attacking creature can be exerted as it attacks.');
        if (!canExert(g, o)) throw new RulesError(`${nameOf(g, o)} can’t be exerted.`);
    }
    if (new Set(exert).size !== exert.length) throw new RulesError('Each creature can be exerted once as it attacks.');
    const legalTargets = attackTargets(g);
    const seen = new Set();
    for (const { attacker, target } of attacks){__u[760]=1;
        const o = g.objects[attacker];
        if (!o || !canAttack(g, o)) throw new RulesError(`${o ? nameOf(g, o) : attacker} can’t attack.`);
        if (seen.has(attacker)) throw new RulesError(`${nameOf(g, o)} is declared twice.`);
        seen.add(attacker);
        if (!legalTargets.some((t)=>sameTarget(t, target))) throw new RulesError(`${nameOf(g, o)} can’t attack that.`);
        const problem = attackRestriction(g, o, target);
        if (problem) throw new RulesError(problem);
    }
    if (attacks.length === 1 && hasRule(g, g.objects[attacks[0].attacker], 'cant_attack_alone')) {__u[761]=1;
        throw new RulesError(`${nameOf(g, g.objects[attacks[0].attacker])} can’t attack alone.`);
    }
    const limits = combatLimits(g);
    if (attacks.length > limits.attack) throw new RulesError(`No more than ${limits.attack === 1 ? 'one creature' : `${limits.attack} creatures`} can attack each combat.`);
    const atPlayer = (p)=>attacks.filter((a)=>a.target.kind === 'player' && a.target.player === p).length;
    for (const [p, n] of Object.entries(limits.attackPlayer)){__u[762]=1;
        if (atPlayer(p) > n) throw new RulesError(`No more than ${n === 1 ? 'one creature' : `${n} creatures`} can attack ${g.players[p]?.name ?? p} each combat.`);
    }
    const missing = unmetAttacker(g, attacks);
    if (missing) throw new RulesError(`${nameOf(g, missing)} ${goaders(g, missing).length ? 'is goaded and must attack' : 'attacks each combat'} if able.`);
    for (const { attacker, target } of attacks){__u[763]=1;
        const o = g.objects[attacker];
        if (!hasKeyword(g, o, 'vigilance')) setTapped(g, attacker, true, events);
        g.combat.attackers[attacker] = {
            zcc: o.zcc,
            target,
            blocked: false,
            blockers: []
        };
    }
    const tax = attackTax(g, attacks);
    if (tax) {__u[764]=1;
        try {__u[765]=1;
            payDuringResolution(g, g.active, tax, events);
        } catch  {__u[766]=1;
            throw new RulesError(`Attacking with those creatures costs ${tax}, which can’t be paid.`);
        }
    }
    g.combat.attackersDeclared = true;
    g.combat.declared = attacks.flatMap(({ attacker })=>g.objects[attacker] ? [
            {
                id: attacker,
                zcc: g.objects[attacker].zcc
            }
        ] : []);
    g.combat.declaredPower = attacks.reduce((n, { attacker })=>n + (g.objects[attacker] ? Math.max(0, power(g, g.objects[attacker])) : 0), 0);
    for (const { attacker, tap } of enlist){__u[767]=1;
        const x = power(g, g.objects[tap]);
        setTapped(g, tap, true, events);
        const a = g.objects[attacker];
        g.triggers.push({
            id: `t${g.nextId++}`,
            controller: g.active,
            source: {
                id: a.id,
                zcc: a.zcc
            },
            sourceName: nameOf(g, a),
            ability: {
                kind: 'triggered',
                text: 'Enlist',
                trigger: {
                    type: 'enlisted'
                },
                effects: [
                    {
                        type: 'modify',
                        what: {
                            ref: 'self'
                        },
                        power: x,
                        toughness: 0,
                        until: 'eot'
                    }
                ]
            },
            info: {}
        });
    }
    for (const id of exert){__u[768]=1;
        g.objects[id].exerted = true;
        g.objects[id].exertedTurn = g.turn;
        events.push({
            type: 'exerted',
            object: id,
            player: g.active
        });
    }
    events.push({
        type: 'attacks_declared',
        attacks
    });
}
function canBlockAtAll(g, o, player) {__u[769]=1;
    return o.zone === 'battlefield' && o.controller === player && hasType(g, o, 'Creature') && !o.tapped && !hasType(g, o, 'Battle') && !hasRule(g, o, 'cant_block');
}
function colors(g, o) {__u[770]=1;
    return chars(g, o).colors;
}
export function evasionProblem(g, blocker, attacker) {__u[771]=1;
    const a = (k)=>hasKeyword(g, attacker, k);
    const b = (k)=>hasKeyword(g, blocker, k);
    const aName = nameOf(g, attacker);
    if (hasRule(g, attacker, 'cant_be_blocked')) return `${aName} can’t be blocked.`;
    if (blocker.cantBlockThis?.some((x)=>x.turn === g.turn && x.attacker.id === attacker.id && x.attacker.zcc === attacker.zcc)) return `${nameOf(g, blocker)} can’t block ${aName} this turn.`;
    if (hasProtectionFrom(g, attacker, blocker)) return `${aName} has protection from it.`;
    if (a('flying') && !b('flying') && !b('reach')) return `${aName} has flying.`;
    if (a('fear') && !hasType(g, blocker, 'Artifact') && !colors(g, blocker).includes('B')) return `${aName} has fear.`;
    if (a('intimidate') && !hasType(g, blocker, 'Artifact') && !colors(g, blocker).some((c)=>colors(g, attacker).includes(c))) {__u[772]=1;
        return `${aName} has intimidate.`;
    }
    const asShadow = a('shadow') && chars(g, blocker).combat.some((r)=>r.blocksShadow);
    if (a('shadow') !== b('shadow') && !asShadow) return a('shadow') ? `${aName} has shadow.` : `${nameOf(g, blocker)} has shadow.`;
    if (a('horsemanship') && !b('horsemanship')) return `${aName} has horsemanship.`;
    if (isRingBearer(attacker) && power(g, blocker) > power(g, attacker)) return `${aName} is a Ring-bearer.`;
    if (a('skulk') && power(g, blocker) > power(g, attacker)) return `${aName} has skulk.`;
    const ignored = new Set(abilitySources(g).flatMap((id)=>(g.objects[id].zone === 'battlefield' ? objectAbilities(g, g.objects[id]) : []).flatMap((x)=>x.kind === 'static' && x.effect.type === 'ignore_landwalk' ? [
                String(x.effect.walk)
            ] : [])));
    for (const kw of chars(g, attacker).keywords){__u[773]=1;
        if (kw.id !== 'landwalk' || !kw.text || ignored.has(kw.text) || ignored.has('all')) continue;
        const words = kw.text.split(' ');
        const defenderLands = g.zones.battlefield.map((id)=>g.objects[id]).filter((o)=>o.controller === blocker.controller && hasType(g, o, 'Land'));
        const matches = defenderLands.some((land)=>{__u[774]=1;
            const face = faceOf(g, land);
            const traits = [
                ...face.types,
                ...face.subtypes,
                ...face.supertypes
            ].map((t)=>t.toLowerCase());
            return words.every((w)=>{__u[775]=1;
                if (w === 'land') return true;
                if (w.startsWith('non')) return !traits.includes(w.slice(3));
                return traits.includes(w);
            });
        });
        if (matches) return `${aName} has ${kw.text}walk.`;
    }
    for (const r of chars(g, attacker).combat){__u[776]=1;
        const f = r.unblockableIfDefenderControls;
        if (f && g.zones.battlefield.some((id)=>g.objects[id].controller === blocker.controller && matchesFilter(g, g.objects[id], f, {
                controller: blocker.controller,
                source: attacker
            }))) return `${aName} can’t be blocked while you control that.`;
    }
    for (const r of chars(g, attacker).combat){__u[777]=1;
        const ctx = {
            controller: attacker.controller,
            source: !r.cantBeBlockedBy?.powerAboveSource && r.from && g.objects[r.from] || attacker
        };
        if (r.cantBeBlockedBy && matchesFilter(g, blocker, r.cantBeBlockedBy, ctx)) return `${aName} can’t be blocked by ${nameOf(g, blocker)}.`;
        if (r.blockableOnlyBy && !matchesFilter(g, blocker, r.blockableOnlyBy, ctx)) return `${aName} can’t be blocked by ${nameOf(g, blocker)}.`;
    }
    for (const r of chars(g, blocker).combat){__u[778]=1;
        if (r.canBlockOnly && !matchesFilter(g, attacker, r.canBlockOnly, {
            controller: blocker.controller,
            source: blocker
        })) {__u[779]=1;
            return `${nameOf(g, blocker)} can’t block ${aName}.`;
        }
        if (r.cantBlockOf) {__u[780]=1;
            const src = r.from ? g.objects[r.from] : undefined;
            if (matchesFilter(g, attacker, r.cantBlockOf, {
                controller: src?.controller ?? blocker.controller,
                source: src ?? blocker
            })) return `${nameOf(g, blocker)} can’t block ${aName}.`;
        }
    }
    return null;
}
function blockerLimits(g, attacker) {__u[781]=1;
    const c = chars(g, attacker);
    let min = c.keywords.some((k)=>k.id === 'menace') ? 2 : 1;
    let max = Infinity;
    for (const r of c.combat){__u[782]=1;
        if (r.minBlockers) min = Math.max(min, r.minBlockers);
        if (r.maxBlockers) max = Math.min(max, r.maxBlockers);
    }
    return {
        min,
        max
    };
}
export function startBlockers(g, events) {__u[783]=1;
    const attacked = new Set(attackingCreatures(g).map((o)=>defenderOf(g, g.combat.attackers[o.id].target)).filter((p)=>p !== null));
    g.combat.toDeclareBlockers = defendingPlayers(g).filter((p)=>attacked.has(p));
    promptNextBlocker(g, events);
}
export function promptNextBlocker(g, events) {__u[784]=1;
    const c = g.combat;
    while(c.toDeclareBlockers.length){__u[785]=1;
        const player = c.toDeclareBlockers[0];
        const blockers = g.zones.battlefield.filter((id)=>canBlockAtAll(g, g.objects[id], player));
        const attackers = attackingCreatures(g).filter((o)=>defenderOf(g, c.attackers[o.id].target) === player).map((o)=>o.id);
        if (blockers.length && attackers.length) {__u[786]=1;
            g.pending = {
                kind: 'declare_blockers',
                player,
                blockers,
                attackers
            };
            return;
        }
        c.toDeclareBlockers.shift();
    }
    g.pending = null;
    if (events && !c.blockersDone) {__u[787]=1;
        c.blockersDone = true;
        events.push({
            type: 'blockers_done'
        });
    }
}
function blockLimit(g, o) {__u[788]=1;
    return 1 + chars(g, o).combat.reduce((n, r)=>n + (r.extraBlocks ?? 0), 0);
}
export function blockDeclarationProblem(g, player, blocks) {__u[789]=1;
    const c = g.combat;
    const used = new Map();
    const perAttacker = new Map();
    for (const { blocker, attacker } of blocks){__u[790]=1;
        const b = g.objects[blocker];
        const a = g.objects[attacker];
        if (!b || !canBlockAtAll(g, b, player)) return `${b ? nameOf(g, b) : blocker} can’t block.`;
        const already = used.get(blocker) ?? [];
        if (already.includes(attacker)) return `${nameOf(g, b)} is already blocking that creature.`;
        if (already.length >= blockLimit(g, b)) return already.length === 1 ? `${nameOf(g, b)} can only block one creature.` : `${nameOf(g, b)} can’t block that many creatures.`;
        used.set(blocker, [
            ...already,
            attacker
        ]);
        const state = c.attackers[attacker];
        if (!a || !state || !stillThere(g, attacker, state.zcc) || defenderOf(g, state.target) !== player) {__u[791]=1;
            return `${nameOf(g, b)} can only block a creature attacking you or your planeswalkers.`;
        }
        const problem = evasionProblem(g, b, a);
        if (problem) return `${nameOf(g, b)} can’t block ${nameOf(g, a)}: ${problem}`;
        perAttacker.set(attacker, [
            ...perAttacker.get(attacker) ?? [],
            blocker
        ]);
    }
    if (used.size === 1 && hasRule(g, g.objects[blocks[0].blocker], 'cant_block_alone')) return `${nameOf(g, g.objects[blocks[0].blocker])} can’t block alone.`;
    const blockMax = combatLimits(g).block;
    const others = Object.keys(c.blockers).filter((id)=>!used.has(id)).length;
    if (used.size + others > blockMax) return `No more than ${blockMax === 1 ? 'one creature' : `${blockMax} creatures`} can block each combat.`;
    for (const [attacker, list] of perAttacker){__u[792]=1;
        const a = g.objects[attacker];
        const { min, max } = blockerLimits(g, a);
        if (list.length < min) return min === 2 && hasKeyword(g, a, 'menace') ? `${nameOf(g, a)} has menace and needs two or more blockers.` : `${nameOf(g, a)} needs ${min} or more blockers.`;
        if (list.length > max) return `${nameOf(g, a)} can’t be blocked by more than ${max === 1 ? 'one creature' : `${max} creatures`}.`;
    }
    const tax = blockTax(g, [
        ...used.keys()
    ]);
    if (tax && !planAutoTap(g, player, parseManaCost(tax))) return `Blocking with those creatures costs ${tax}, which can’t be paid.`;
    const attackers = attackingCreatures(g).filter((o)=>defenderOf(g, c.attackers[o.id].target) === player);
    const potential = g.zones.battlefield.map((id)=>g.objects[id]).filter((o)=>canBlockAtAll(g, o, player) && !blockTax(g, [
            o.id
        ]));
    const able = (b, a)=>!evasionProblem(g, b, a);
    const requirement = (a, kind)=>chars(g, a).combat.some((r)=>r.mustBeBlocked === kind);
    const reachable = (a)=>potential.filter((b)=>able(b, a)).length >= blockerLimits(g, a).min;
    const lures = attackers.filter((a)=>requirement(a, 'all') && reachable(a));
    const blocking = new Map(blocks.map((x)=>[
            x.blocker,
            x.attacker
        ]));
    for (const b of potential){__u[793]=1;
        const target = blocking.get(b.id);
        if (target && lures.some((l)=>l.id === target)) continue;
        const lure = lures.find((l)=>able(b, l) && (perAttacker.get(l.id)?.length ?? 0) < blockerLimits(g, l).max);
        if (lure) return `${nameOf(g, b)} must block ${nameOf(g, lure)} if able.`;
    }
    const room = (a)=>(perAttacker.get(a.id)?.length ?? 0) < blockerLimits(g, a).max;
    for (const b of potential){__u[794]=1;
        const target = blocking.get(b.id);
        if (target && lures.some((l)=>l.id === target)) continue;
        const reqs = (b.mustBlock ?? []).filter((m)=>m.turn === g.turn);
        for (const m of reqs){__u[795]=1;
            if (!m.attacker) continue;
            const a = attackers.find((x)=>x.id === m.attacker.id && x.zcc === m.attacker.zcc);
            if (a && target !== a.id && able(b, a) && reachable(a) && room(a)) return `${nameOf(g, b)} must block ${nameOf(g, a)} if able.`;
        }
        if ((hasRule(g, b, 'blocks_each_combat') || reqs.some((m)=>!m.attacker)) && !target && attackers.some((a)=>able(b, a) && reachable(a) && room(a))) {__u[796]=1;
            return `${nameOf(g, b)} must block if able.`;
        }
    }
    for (const a of attackers.filter((x)=>requirement(x, 'one') && reachable(x))){__u[797]=1;
        if (perAttacker.has(a.id)) continue;
        const free = potential.find((b)=>able(b, a) && !lures.some((l)=>l.id === blocking.get(b.id)));
        if (free) return `${nameOf(g, a)} must be blocked if able.`;
    }
    return null;
}
export function declareBlockers(g, player, blocks, events) {__u[798]=1;
    const c = g.combat;
    const problem = blockDeclarationProblem(g, player, blocks);
    if (problem) throw new RulesError(problem);
    const tax = blockTax(g, blocks.map((x)=>x.blocker));
    if (tax) {__u[799]=1;
        try {__u[800]=1;
            payDuringResolution(g, player, tax, events);
        } catch  {__u[801]=1;
            throw new RulesError(`Blocking with those creatures costs ${tax}, which can’t be paid.`);
        }
    }
    for (const { blocker, attacker } of blocks){__u[802]=1;
        const zcc = g.objects[blocker].zcc;
        const prior = c.blockers[blocker];
        if (prior && prior.zcc === zcc) (prior.alsoBlocking ??= []).push(attacker);
        else c.blockers[blocker] = {
            zcc,
            blocking: attacker
        };
        const state = c.attackers[attacker];
        state.blockers.push({
            id: blocker,
            zcc: g.objects[blocker].zcc
        });
        state.blocked = true;
    }
    events.push({
        type: 'blocks_declared',
        player,
        blocks
    });
    c.toDeclareBlockers.shift();
}
const hasFirstStrike = (g, o)=>hasKeyword(g, o, 'first_strike') || hasKeyword(g, o, 'double_strike');
function dealersThisStep(g) {__u[803]=1;
    const c = g.combat;
    const all = [
        ...attackingCreatures(g),
        ...blockingCreatures(g)
    ];
    if (c.firstStrikers === null) {__u[804]=1;
        const first = all.filter((o)=>hasFirstStrike(g, o));
        if (first.length) {__u[805]=1;
            c.firstStrikers = first.map((o)=>o.id);
            c.damageStep = 'first';
            return first;
        }
        c.firstStrikers = [];
    }
    c.damageStep = 'regular';
    return all.filter((o)=>!c.firstStrikers.includes(o.id) || hasKeyword(g, o, 'double_strike'));
}
function lethalFor(g, blocker, source) {__u[806]=1;
    if (hasKeyword(g, source, 'deathtouch')) return 1;
    return Math.max(0, toughness(g, blocker) - blocker.damage);
}
function targetRecipient(g, target) {__u[807]=1;
    if (target.kind === 'player') return livePlayers(g).includes(target.player) ? {
        kind: 'player',
        player: target.player
    } : null;
    const pw = g.objects[target.object];
    return pw && pw.zone === 'battlefield' && hasType(g, pw, 'Planeswalker') ? {
        kind: 'permanent',
        object: pw.id
    } : null;
}
export function startCombatDamage(g, events) {__u[808]=1;
    const dealers = dealersThisStep(g);
    const c = g.combat;
    const choices = [];
    for (const o of dealers){__u[809]=1;
        const a = c.attackers[o.id];
        if (!a) continue;
        const amount = combatDamageOf(g, o);
        if (amount <= 0) continue;
        const blockers = a.blockers.map((b)=>stillThere(g, b.id, b.zcc)).filter((b)=>b !== null);
        const trample = hasKeyword(g, o, 'trample');
        const target = targetRecipient(g, a.target);
        const asUnblocked = a.blocked && target && hasRule(g, o, 'assign_as_unblocked') ? target : undefined;
        if (a.blocked && (blockers.length > 1 || trample && blockers.length > 0 || asUnblocked)) {__u[810]=1;
            choices.push({
                attacker: o.id,
                power: amount,
                blockers: blockers.map((b)=>b.id),
                trampleTarget: trample ? target : null,
                ...asUnblocked ? {
                    unblockedTarget: asUnblocked
                } : {},
                suggested: suggestAssignment(g, o, blockers, trample ? target : null, amount)
            });
        }
    }
    const byDefender = new Map();
    for (const o of dealers){__u[811]=1;
        const b = c.blockers[o.id];
        if (!b?.alsoBlocking?.length) continue;
        const amount = combatDamageOf(g, o);
        if (amount <= 0) continue;
        const blocked = blockedAttackers(g, b);
        if (blocked.length < 2) continue;
        const list = byDefender.get(o.controller) ?? [];
        list.push({
            attacker: o.id,
            power: amount,
            blockers: blocked.map((x)=>x.id),
            trampleTarget: null,
            suggested: suggestAssignment(g, o, blocked, null, amount)
        });
        byDefender.set(o.controller, list);
    }
    const queue = [
        ...choices.length ? [
            {
                player: g.active,
                choices
            }
        ] : [],
        ...defendingPlayers(g).flatMap((p)=>byDefender.has(p) ? [
                {
                    player: p,
                    choices: byDefender.get(p)
                }
            ] : [])
    ];
    if (queue.length) {__u[812]=1;
        const [first, ...rest] = queue;
        g.pending = {
            kind: 'assign_combat_damage',
            player: first.player,
            choices: first.choices
        };
        c.damageQueue = rest;
        c.assigned = {};
        return;
    }
    dealCombatDamage(g, planDamage(g, dealers, {}), events);
}
function blockedAttackers(g, b) {__u[813]=1;
    const c = g.combat;
    return [
        b.blocking,
        ...b.alsoBlocking ?? []
    ].flatMap((id)=>{__u[814]=1;
        const state = c.attackers[id];
        const o = state ? stillThere(g, id, state.zcc) : null;
        return o ? [
            o
        ] : [];
    });
}
function suggestAssignment(g, attacker, blockers, trampleTarget, amount) {__u[815]=1;
    const out = [];
    let left = amount;
    blockers.forEach((b, i)=>{__u[816]=1;
        const give = trampleTarget || i < blockers.length - 1 ? Math.min(left, lethalFor(g, b, attacker)) : left;
        if (give > 0) out.push({
            to: {
                kind: 'permanent',
                object: b.id
            },
            amount: give
        });
        left -= give;
    });
    if (left > 0) {__u[817]=1;
        if (trampleTarget) out.push({
            to: trampleTarget,
            amount: left
        });
        else if (out.length) out[out.length - 1].amount += left;
    }
    return out;
}
const sameRecipient = (a, b)=>a.kind === b.kind && (a.kind === 'player' ? a.player === b.player : a.object === b.object);
export function assignCombatDamage(g, assignments, events) {__u[818]=1;
    const pending = g.pending;
    if (pending?.kind !== 'assign_combat_damage') throw new RulesError('No combat damage to assign.');
    for (const choice of pending.choices){__u[819]=1;
        const given = assignments[choice.attacker];
        const attacker = g.objects[choice.attacker];
        const name = nameOf(g, attacker);
        if (!given) throw new RulesError(`Assign ${name}’s damage.`);
        const total = given.reduce((n, d)=>n + d.amount, 0);
        if (total !== choice.power || given.some((d)=>!Number.isInteger(d.amount) || d.amount < 0)) {__u[820]=1;
            throw new RulesError(`${name} must assign exactly ${choice.power} damage.`);
        }
        if (choice.unblockedTarget && given.every((d)=>d.amount === 0 || sameRecipient(d.to, choice.unblockedTarget))) continue;
        const toBlocker = (id)=>given.filter((d)=>d.to.kind === 'permanent' && d.to.object === id).reduce((n, d)=>n + d.amount, 0);
        const pastBlockers = given.filter((d)=>!(d.to.kind === 'permanent' && choice.blockers.includes(d.to.object)));
        const target = choice.trampleTarget;
        if (pastBlockers.some((d)=>d.amount > 0 && !(target && sameRecipient(d.to, target)))) {__u[821]=1;
            throw new RulesError(`${name} can only assign damage to its blockers${target ? ' or what it’s attacking' : ''}.`);
        }
        if (pastBlockers.some((d)=>d.amount > 0)) {__u[822]=1;
            for (const id of choice.blockers){__u[823]=1;
                const b = g.objects[id];
                if (toBlocker(id) < lethalFor(g, b, attacker)) {__u[824]=1;
                    throw new RulesError(`${name} must assign lethal damage to ${nameOf(g, b)} before trampling over.`);
                }
            }
        }
    }
    const c = g.combat;
    c.assigned = {
        ...c.assigned ?? {},
        ...Object.fromEntries(pending.choices.map((x)=>[
                x.attacker,
                assignments[x.attacker]
            ]))
    };
    const next = c.damageQueue?.shift();
    if (next) {__u[825]=1;
        g.pending = {
            kind: 'assign_combat_damage',
            player: next.player,
            choices: next.choices
        };
        return;
    }
    g.pending = null;
    const chosen = c.assigned;
    delete c.assigned;
    delete c.damageQueue;
    const dealers = dealersForCurrentStep(g);
    dealCombatDamage(g, planDamage(g, dealers, chosen), events);
}
function dealersForCurrentStep(g) {__u[826]=1;
    const c = g.combat;
    const all = [
        ...attackingCreatures(g),
        ...blockingCreatures(g)
    ];
    if (c.damageStep === 'first') return all.filter((o)=>c.firstStrikers.includes(o.id));
    return all.filter((o)=>!c.firstStrikers.includes(o.id) || hasKeyword(g, o, 'double_strike'));
}
function planDamage(g, dealers, chosen) {__u[827]=1;
    const c = g.combat;
    const plan = [];
    for (const o of dealers){__u[828]=1;
        const amount = combatDamageOf(g, o);
        if (amount <= 0) continue;
        const a = c.attackers[o.id];
        if (a) {__u[829]=1;
            const picked = chosen[o.id];
            if (picked) {__u[830]=1;
                for (const d of picked)if (d.amount > 0) plan.push({
                    source: o.id,
                    to: d.to,
                    amount: d.amount
                });
                continue;
            }
            const blockers = a.blockers.map((b)=>stillThere(g, b.id, b.zcc)).filter((b)=>b !== null);
            const target = targetRecipient(g, a.target);
            if (!a.blocked) {__u[831]=1;
                if (target) plan.push({
                    source: o.id,
                    to: target,
                    amount
                });
            } else if (blockers.length === 1) {__u[832]=1;
                plan.push({
                    source: o.id,
                    to: {
                        kind: 'permanent',
                        object: blockers[0].id
                    },
                    amount
                });
            } else if (blockers.length === 0 && hasKeyword(g, o, 'trample') && target) {__u[833]=1;
                plan.push({
                    source: o.id,
                    to: target,
                    amount
                });
            }
            continue;
        }
        const b = c.blockers[o.id];
        if (b) {__u[834]=1;
            const picked = chosen[o.id];
            if (picked) {__u[835]=1;
                for (const d of picked)if (d.amount > 0) plan.push({
                    source: o.id,
                    to: d.to,
                    amount: d.amount
                });
                continue;
            }
            const blocked = blockedAttackers(g, b);
            if (blocked.length === 1) plan.push({
                source: o.id,
                to: {
                    kind: 'permanent',
                    object: blocked[0].id
                },
                amount
            });
        }
    }
    return plan;
}
function dealCombatDamage(g, plan, events) {__u[836]=1;
    const lifeGain = new Map();
    dealtTogether(()=>{__u[837]=1;
        for (const d of plan){__u[838]=1;
            const source = g.objects[d.source];
            const dealt = dealDamage(g, source, d.to, d.amount, true, events);
            if (dealt > 0 && hasKeyword(g, source, 'lifelink')) lifeGain.set(source.controller, (lifeGain.get(source.controller) ?? 0) + dealt);
        }
    });
    for (const [player, dealt] of lifeGain)applyLifeGain(g, player, dealt, events);
}
export function damageBeforeExcess(g, source, o) {__u[839]=1;
    const caps = [];
    if (hasType(g, o, 'Creature')) {__u[840]=1;
        const left = Math.max(0, toughness(g, o) - o.damage);
        caps.push(hasKeyword(g, source, 'deathtouch') ? Math.min(1, left) : left);
    }
    if (hasType(g, o, 'Planeswalker')) caps.push(o.counters.loyalty ?? 0);
    if (hasType(g, o, 'Battle')) caps.push(o.counters.defense ?? 0);
    return caps.length ? Math.min(...caps) : Infinity;
}
function staticUnpreventable(g, about) {__u[841]=1;
    if (about.source.zone === 'stack' && hasRule(g, about.source, 'damage_unpreventable')) return true;
    for (const id of g.zones.battlefield){__u[842]=1;
        const o = g.objects[id];
        for (const a of objectAbilities(g, o)){__u[843]=1;
            if (a.kind === 'static' && a.effect.type === 'unpreventable' && fitsDamage(g, a.effect.damage, o, about)) return true;
        }
    }
    return false;
}
export function dealDamage(g, source, to, amount, combat, events, cantBePrevented = false) {__u[844]=1;
    if (amount <= 0) return 0;
    const unpreventable = cantBePrevented || g.unpreventableTurn === g.turn || staticUnpreventable(g, {
        source,
        to,
        combat
    });
    const asked = {
        kind: 'damage',
        source,
        to,
        amount,
        combat,
        unpreventable,
        spent: 0,
        also: []
    };
    const damage = replaced(g, asked, DAMAGE_RULES, {
        prefer: leastDamage
    }) ?? asked;
    for (const more of damage.also)if (!more.late) more.run(g, source, events);
    for (const more of damage.also)if (more.late) more.run(g, source, events);
    to = damage.to;
    amount = damage.amount;
    if (amount <= 0) return 0;
    const infect = hasKeyword(g, source, 'infect');
    if (to.kind === 'player') {__u[845]=1;
        const ps = g.players[to.player];
        if (!ps || ps.lost) return 0;
        events.push({
            type: 'damage',
            source: source.id,
            sourceZcc: source.zcc,
            to,
            amount,
            combat
        });
        if (infect) {__u[846]=1;
            putPlayerCounters(g, source.controller, to.player, 'poison', amount, events);
        } else {__u[847]=1;
            if (!playerRule(g, to.player, 'life_cant_change') && !playerRule(g, to.player, 'damage_no_life_loss')) {__u[848]=1;
                const raw = lifeLoss(g, to.player, amount);
                const floor = damageFloor(g, to.player);
                const lost = floor ? Math.max(0, Math.min(raw, ps.life - floor)) : raw;
                ps.life -= lost;
                events.push({
                    type: 'life',
                    player: to.player,
                    delta: -lost,
                    life: ps.life
                });
            }
        }
        if (combat) {__u[849]=1;
            const toxic = chars(g, source).keywords.filter((k)=>k.id === 'toxic').reduce((n, k)=>n + (k.n ?? 0), 0);
            if (toxic > 0) putPlayerCounters(g, source.controller, to.player, 'poison', toxic, events);
            if (source.commander) {__u[850]=1;
                const byCommander = g.commanderDamage[to.player] ??= {};
                byCommander[source.id] = (byCommander[source.id] ?? 0) + amount;
            }
        }
        return amount;
    }
    const o = g.objects[to.object];
    if (!o || o.zone !== 'battlefield') return 0;
    events.push({
        type: 'damage',
        source: source.id,
        sourceZcc: source.zcc,
        to,
        amount,
        combat
    });
    o.damagedTurn = g.turn;
    if (hasType(g, o, 'Planeswalker') && !hasType(g, o, 'Creature')) {__u[851]=1;
        const had = o.counters.loyalty ?? 0;
        o.counters.loyalty = Math.max(0, had - amount);
        if (had > o.counters.loyalty) events.push({
            type: 'counters',
            object: o.id,
            counter: 'loyalty',
            delta: o.counters.loyalty - had
        });
        return amount;
    }
    if (hasType(g, o, 'Battle') && !hasType(g, o, 'Creature')) {__u[852]=1;
        const had = o.counters.defense ?? 0;
        o.counters.defense = Math.max(0, had - amount);
        if (had > o.counters.defense) events.push({
            type: 'counters',
            object: o.id,
            counter: 'defense',
            delta: o.counters.defense - had
        });
        return amount;
    }
    if (infect || hasKeyword(g, source, 'wither')) {__u[853]=1;
        if (!counterBlocked(g, o, '-1/-1')) o.counters['-1/-1'] = (o.counters['-1/-1'] ?? 0) + amount;
    } else {__u[854]=1;
        o.damage += amount;
        o.damagedTurn = g.turn;
    }
    if (hasKeyword(g, source, 'deathtouch')) o.deathtouched = true;
    return amount;
}
export function needsSecondDamageStep(g) {__u[855]=1;
    return g.combat?.damageStep === 'first';
}

import { activationProhibited } from './cast-bans.js';
import { evalCondition } from './conditions.js';
import { playerRule } from './player-rules.js';
import { amountOf } from './resolve.js';
import { planManaOnly, settlePhyrexian } from './autotap.js';
import { abilityOfKeyword, anyManaTriggers, canActivateTapAbilities, hasRule, hasType, isPermanentCard, lkiStats, manaAbilities, manaMultiplier, matchesFilter, power, staticsOf, toughness, triggersOf, withStableChars } from './characteristics.js';
import { anyColorChoices, manaOption, parseManaCost, payFromPool, shortfall } from './mana.js';
import { usesOf } from './program.js';
import { canPayMana, OTHER_PURPOSE, payMana, spendablePool } from './spending.js';
import { runEffect } from './registry.js';
import { RulesError } from './types.js';
import { discardCard, faceOf, manaValueOf, moveObject, nameOf, obj, setTapped, zoneList } from './zones.js';
import { cantLoseLife, lifeLoss, replaceQuantity } from './quantities.js';
import { nextRandom } from './rng.js';
export const COST_TYPES = [
    'exert_self',
    'sacrifice_self',
    'pay_life',
    'discard_self',
    'sacrifice',
    'discard',
    'exile_self',
    'pay_energy',
    'crew',
    'exile_cards',
    'remove_counters_self',
    'station',
    'return_unblocked',
    'tap_creatures',
    'craft',
    'collect_evidence',
    'return_permanents',
    'reveal_from_hand',
    'behold',
    'blight',
    'forage',
    'exile_self_hand',
    'discard_hand',
    'exile_self_battlefield',
    'put_counters_self',
    'mill',
    'return_self',
    'remove_counters',
    'process',
    'exile_top'
];
function linkedZcc(g, o) {__u[2466]=1;
    if (o.zone === 'battlefield') return o.zcc;
    return o.zcc + (o.zone === 'stack' ? 0 : 1) + (isPermanentCard(faceOf(g, o)) ? 1 : 0);
}
export function sacrificeCandidates(g, player, c, source) {__u[2467]=1;
    const filter = c.filter ?? {};
    return g.zones.battlefield.filter((id)=>{__u[2468]=1;
        const p = g.objects[id];
        return p.controller === player && matchesFilter(g, p, filter, {
            controller: player,
            source
        });
    });
}
export function unblockedAttackers(g, player) {__u[2469]=1;
    const c = g.combat;
    if (!c || !c.attackersDeclared || c.toDeclareBlockers.length || ![
        'declare_blockers',
        'combat_damage',
        'end_of_combat'
    ].includes(g.step)) return [];
    return Object.entries(c.attackers).flatMap(([id, a])=>{__u[2470]=1;
        const o = g.objects[id];
        return o && o.zone === 'battlefield' && o.zcc === a.zcc && o.controller === player && !a.blocked ? [
            id
        ] : [];
    });
}
export function tapCostCandidates(g, player, source, c) {__u[2471]=1;
    return g.zones.battlefield.filter((id)=>{__u[2472]=1;
        const o = g.objects[id];
        return id !== source.id && o.controller === player && (c.untap ? o.tapped : !o.tapped) && matchesFilter(g, o, c.filter ?? {}, {
            controller: player,
            source
        });
    });
}
export function crewPower(g, o) {__u[2473]=1;
    return power(g, o) + (hasRule(g, o, 'crews_plus_2') ? 2 : 0);
}
export function crewCandidates(g, player, vehicle) {__u[2471]=1;
    return g.zones.battlefield.filter((id)=>{__u[2474]=1;
        const o = g.objects[id];
        return id !== vehicle.id && o.controller === player && !o.tapped && hasType(g, o, 'Creature');
    });
}
export function discardCandidates(g, player, source, filter) {__u[2475]=1;
    return zoneList(g, 'hand', player).filter((id)=>id !== source.id && (!filter || matchesFilter(g, g.objects[id], {
            ...filter,
            zone: 'hand'
        }, {
            controller: player,
            source
        })));
}
export function withRandomDiscards(g, player, source, cost, choices = {}) {__u[2476]=1;
    const costs = (cost.other ?? []).filter((c)=>c.type === 'discard');
    if (!costs.some((c)=>c.random)) return choices;
    const given = choices.discard ?? [];
    const total = costs.reduce((n, c)=>n + Number(c.amount ?? 1), 0);
    const chosen = costs.filter((c)=>!c.random).reduce((n, c)=>n + Number(c.amount ?? 1), 0);
    const out = [];
    let k = 0;
    for (const c of costs){__u[2477]=1;
        const n = Number(c.amount ?? 1);
        if (!c.random) {__u[2478]=1;
            out.push(...given.slice(k, k + n));
            k += n;
            continue;
        }
        if (given.length >= total && given.length > chosen) k += n;
        const pool = discardCandidates(g, player, source, c.filter).filter((id)=>!out.includes(id) && !given.slice(k).includes(id));
        for(let i = 0; i < n && pool.length; i++)out.push(pool.splice(Math.floor(nextRandom(g) * pool.length), 1)[0]);
    }
    return {
        ...choices,
        discard: out
    };
}
export function craftCandidates(g, player, o, c) {__u[2479]=1;
    const filter = c.filter ?? {};
    const ctx = {
        controller: player,
        source: o,
        anyZone: true
    };
    return [
        ...zoneList(g, 'graveyard', player).filter((id)=>matchesFilter(g, g.objects[id], {
                ...filter,
                zone: 'graveyard'
            }, ctx)),
        ...g.zones.battlefield.filter((id)=>id !== o.id && g.objects[id].controller === player && matchesFilter(g, g.objects[id], filter, ctx))
    ];
}
export function exileCostCandidates(g, player, o, c) {__u[2480]=1;
    const filter = c?.filter;
    if (c?.from === 'battlefield') return g.zones.battlefield.filter((id)=>g.objects[id].controller === player && (!filter || matchesFilter(g, g.objects[id], filter, {
            controller: player,
            source: o
        })));
    const zone = c?.from === 'hand' ? 'hand' : 'graveyard';
    return zoneList(g, zone, player).filter((id)=>id !== o.id && (!filter || matchesFilter(g, g.objects[id], {
            ...filter,
            zone
        }, {
            controller: player,
            source: o
        })));
}
export const asksCardOfX = (c)=>c.filter?.manaValue?.n === 'X';
export const atX = (c, x)=>{__u[2481]=1;
    const part = c.amount === 'X' ? {
        ...c,
        amount: x
    } : c;
    return asksCardOfX(c) ? {
        ...part,
        filter: {
            ...c.filter,
            manaValue: {
                ...c.filter.manaValue,
                n: x
            }
        }
    } : part;
};
export function xOfCards(g, player, o, parts) {__u[2482]=1;
    const c = parts.find(asksCardOfX);
    if (!c) return null;
    const { manaValue: _x, ...filter } = c.filter;
    const any = {
        ...c,
        filter
    };
    const ids = c.type === 'sacrifice' ? sacrificeCandidates(g, player, any, o) : c.type === 'discard' ? discardCandidates(g, player, o, filter) : c.type === 'exile_cards' ? exileCostCandidates(g, player, o, any) : [];
    return [
        ...new Set(ids.map((id)=>manaValueOf(g, g.objects[id])))
    ].sort((a, b)=>a - b);
}
export function revealCostCandidates(g, player, o, c) {__u[2483]=1;
    const filter = c.filter ?? {};
    const ctx = {
        controller: player,
        source: o
    };
    const hand = zoneList(g, 'hand', player).filter((id)=>id !== o.id && matchesFilter(g, g.objects[id], {
            ...filter,
            zone: 'hand'
        }, ctx));
    if (c.type !== 'behold') return hand;
    return [
        ...hand,
        ...g.zones.battlefield.filter((id)=>id !== o.id && g.objects[id].controller === player && matchesFilter(g, g.objects[id], filter, ctx))
    ];
}
export function blightCandidates(g, player) {__u[2484]=1;
    return g.zones.battlefield.filter((id)=>g.objects[id].controller === player && hasType(g, g.objects[id], 'Creature'));
}
export function foodCandidates(g, player) {__u[2485]=1;
    return g.zones.battlefield.filter((id)=>g.objects[id].controller === player && matchesFilter(g, g.objects[id], {
            subtypes: [
                'Food'
            ]
        }, {
            controller: player,
            source: null
        }));
}
export function blight(g, player, target, n, events) {__u[2486]=1;
    const amount = replaceQuantity(g, 'counters', n, {
        player,
        object: target,
        counter: '-1/-1'
    });
    if (amount <= 0) return;
    target.counters['-1/-1'] = (target.counters['-1/-1'] ?? 0) + amount;
    events.push({
        type: 'counters',
        object: target.id,
        counter: '-1/-1',
        delta: amount,
        by: player
    });
}
export function lifeCost(g, player, source, c) {__u[2487]=1;
    if (typeof c.amount === 'number') return c.amount;
    if (c.amount && typeof c.amount === 'object') return amountOf({
        g,
        controller: player,
        source,
        events: [],
        targets: [],
        x: 0,
        memo: {}
    }, c.amount);
    return Number(c.amount);
}
export function abilityCostReductions(g, o, ability, mana, player) {__u[2488]=1;
    if (ability.cost.loyalty !== undefined) return;
    for (const [src, a] of staticsOf(g, 'ability_cost_reduction')){__u[2489]=1;
        if (a.effect.byYou ? player !== src.controller : !matchesFilter(g, o, a.effect.filter, {
            controller: src.controller,
            source: src
        })) continue;
        if (a.effect.byYou && ability.mana) continue;
        if (typeof a.effect.keyword === 'string' && !abilityOfKeyword(ability.text, a.effect.keyword)) continue;
        const others = Object.values(mana.specific).reduce((s, v)=>s + (v ?? 0), 0) + mana.hybrid.length + mana.phyrexian.length + mana.x;
        if (mana.generic + others === 0) continue;
        const floor = a.effect.minOne && others === 0 ? 1 : 0;
        mana.generic = Math.max(floor, mana.generic - Number(a.effect.amount ?? 0));
    }
}
export function counterCostCandidates(g, player, o, c) {__u[2490]=1;
    const filter = c.filter ?? {};
    const kind = c.counter;
    return g.zones.battlefield.filter((id)=>{__u[2491]=1;
        const p = g.objects[id];
        return p.controller === player && matchesFilter(g, p, filter, {
            controller: player,
            source: o
        }) && Object.entries(p.counters).some(([k, n])=>(n ?? 0) > 0 && (!kind || k === kind));
    });
}
export function returnCostCandidates(g, player, o, c) {__u[2492]=1;
    const filter = c.filter ?? {};
    return g.zones.battlefield.filter((id)=>id !== o.id && g.objects[id].controller === player && matchesFilter(g, g.objects[id], filter, {
            controller: player,
            source: o
        }));
}
const WHAT = {
    sacrifice: [
        'permanent',
        'permanents'
    ],
    discard: [
        'card',
        'cards'
    ],
    exile: [
        'card in your graveyard',
        'cards in your graveyard'
    ],
    crew: [
        'creature',
        'creatures'
    ],
    returned: [
        'permanent',
        'permanents'
    ],
    reveal: [
        'card in your hand',
        'cards in your hand'
    ],
    blighted: [
        'creature',
        'creatures'
    ],
    processed: [
        'card in exile an opponent owns',
        'cards in exile an opponent owns'
    ]
};
function nounOf(c, fallback) {__u[2493]=1;
    const f = c.filter ?? {};
    const one = f.subtypes?.length === 1 && !f.types?.length ? f.subtypes[0] : f.types?.length === 1 && !f.subtypes?.length ? f.types[0].toLowerCase() : undefined;
    if (!one || f.anyOf) return fallback;
    const other = f.other ? 'other ' : '';
    return [
        `${other}${one}`,
        `${other}${one}s`
    ];
}
export function costAsks(g, player, o, cost, choices = {}) {__u[2494]=1;
    const used = {};
    const out = [];
    const add = (part, list, min, max, candidates, verb, refusal, more = {})=>{__u[2495]=1;
        const at = used[list] ?? 0;
        used[list] = at + (min === max ? Number.isFinite(max) ? max : 0 : Math.max(0, (choices[list]?.length ?? 0) - at));
        out.push({
            part,
            list,
            at,
            min,
            max,
            candidates,
            verb,
            refusal,
            what: WHAT[list],
            ...more
        });
    };
    const discards = (cost.other ?? []).filter((c)=>c.type === 'discard');
    const everyDiscard = discards.reduce((n, c)=>n + Number(c.amount ?? 1), 0);
    const chosenDiscards = discards.filter((c)=>!c.random).reduce((n, c)=>n + Number(c.amount ?? 1), 0);
    const randomListed = (choices.discard?.length ?? 0) >= everyDiscard && (choices.discard?.length ?? 0) > chosenDiscards;
    for (const c of cost.other ?? []){__u[2496]=1;
        const n = Number(c.amount ?? 1);
        if (c.amount === 'all') continue;
        const some = c.amount === 'any';
        if (c.type === 'sacrifice') add(c, 'sacrifice', some ? 0 : n, some ? Infinity : n, sacrificeCandidates(g, player, c, o), 'sacrifice', `Choose ${n} permanent(s) to sacrifice to pay the cost.`, {
            what: nounOf(c, WHAT.sacrifice)
        });
        else if (c.type === 'discard') {__u[2497]=1;
            const candidates = discardCandidates(g, player, o, c.filter);
            if (!c.random) add(c, 'discard', n, n, candidates, 'discard', `Choose ${n} card(s) to discard to pay the cost.`);
            else {__u[2498]=1;
                const at = used.discard ?? 0;
                if (randomListed) used.discard = at + n;
                out.push({
                    part: c,
                    list: 'discard',
                    at,
                    min: n,
                    max: n,
                    candidates,
                    verb: 'discard',
                    what: WHAT.discard,
                    refusal: `Choose ${n} card(s) to discard to pay the cost.`,
                    random: true
                });
            }
        } else if (c.type === 'collect_evidence') {__u[2499]=1;
            const yard = zoneList(g, 'graveyard', player).filter((id)=>id !== o.id);
            add(c, 'exile', 0, Infinity, yard, 'exile', 'Choose cards in your graveyard to collect as evidence.', {
                total: {
                    need: n,
                    of: 'mana value',
                    short: `Collect evidence ${c.amount}: total mana value ${c.amount} or greater.`
                }
            });
        } else if (c.type === 'craft') {__u[2500]=1;
            add(c, 'exile', n, c.anyNumber ? Infinity : n, o.zone === 'battlefield' ? craftCandidates(g, player, o, c) : [], 'exile', `Choose ${c.anyNumber ? `${n} or more` : n} material(s) to craft with.`, {
                what: [
                    'material',
                    'materials'
                ]
            });
        } else if (c.type === 'exile_cards') {__u[2501]=1;
            add(c, 'exile', some ? 0 : n, some ? Infinity : n, exileCostCandidates(g, player, o, c), 'exile', c.from === 'battlefield' ? `Choose ${n} permanent(s) you control to exile.` : `Choose ${n} other card(s) in your ${c.from === 'hand' ? 'hand' : 'graveyard'} to exile.`, c.from === 'battlefield' ? {
                what: nounOf(c, WHAT.sacrifice)
            } : c.from === 'hand' ? {
                what: WHAT.reveal
            } : {});
        } else if (c.type === 'process') {__u[2502]=1;
            add(c, 'processed', n, n, processCostCandidates(g, player), "put into its owner's graveyard", `Choose ${n} card(s) an opponent owns in exile.`);
        } else if (c.type === 'blight') {__u[2503]=1;
            add(c, 'blighted', 1, 1, blightCandidates(g, player), 'blight', 'Choose a creature you control to blight.');
        } else if (c.type === 'forage') {__u[2504]=1;
            if (choices.forageFood) add(c, 'sacrifice', 1, 1, foodCandidates(g, player), 'sacrifice', 'Choose a Food you control to sacrifice.', {
                what: [
                    'Food',
                    'Foods'
                ]
            });
            else add(c, 'exile', 3, 3, zoneList(g, 'graveyard', player).filter((id)=>id !== o.id), 'exile', 'Choose three cards in your graveyard to exile (or a Food to sacrifice).');
        } else if (c.type === 'reveal_from_hand' || c.type === 'behold') {__u[2505]=1;
            add(c, 'reveal', some ? 0 : n, some ? Infinity : n, revealCostCandidates(g, player, o, c), c.type === 'behold' ? 'behold' : 'reveal', c.type === 'behold' ? `Choose ${n} card(s) in your hand or permanent(s) you control to behold.` : `Choose ${some ? 'any number of' : n} card(s) in your hand to reveal.`, c.type === 'behold' ? {
                what: [
                    'card in your hand or permanent you control',
                    'cards in your hand or permanents you control'
                ]
            } : {});
        } else if (c.type === 'return_permanents') {__u[2506]=1;
            add(c, 'returned', n, n, returnCostCandidates(g, player, o, c), 'return to your hand', `Choose ${n} permanent(s) you control to return to your hand.`, {
                what: nounOf(c, WHAT.returned)
            });
        } else if (c.type === 'return_unblocked') {__u[2507]=1;
            add(c, 'returned', 1, 1, unblockedAttackers(g, player), "return to its owner's hand", 'Choose an unblocked attacking creature you control to return.', {
                what: [
                    'unblocked attacking creature',
                    'unblocked attacking creatures'
                ]
            });
        } else if (c.type === 'tap_creatures') {__u[2508]=1;
            add(c, 'crew', c.upTo ? 0 : n, n, tapCostCandidates(g, player, o, c), c.untap ? 'untap' : 'tap', `Choose ${c.upTo ? 'up to ' : ''}${n} ${c.untap ? 'tapped' : 'untapped'} creature(s) you control to ${c.untap ? 'untap' : 'tap'}.`, c.untap ? {
                what: [
                    'tapped creature',
                    'tapped creatures'
                ]
            } : {});
        } else if (c.type === 'crew') {__u[2509]=1;
            add(c, 'crew', 0, Infinity, crewCandidates(g, player, o), 'tap', 'Choose untapped creatures you control to crew it.', {
                total: {
                    need: Number(c.power),
                    of: 'power',
                    short: `Crewing needs total power ${c.power} or greater.`
                }
            });
        } else if (c.type === 'station') {__u[2510]=1;
            add(c, 'crew', 1, 1, crewCandidates(g, player, o), 'tap', 'Choose another untapped creature you control to tap.', {
                what: [
                    'other creature',
                    'other creatures'
                ]
            });
        }
    }
    return out;
}
export function chosenFor(ask, choices) {__u[2511]=1;
    const list = choices[ask.list] ?? [];
    return ask.min === ask.max ? list.slice(ask.at, ask.at + ask.max) : list.slice(ask.at);
}
export function costWeight(g, ask, id) {__u[2512]=1;
    const o = g.objects[id];
    return !o ? 0 : ask.total?.of === 'power' ? crewPower(g, o) : manaValueOf(g, o);
}
function checkAsk(g, ask, choices) {__u[2513]=1;
    const chosen = chosenFor(ask, choices);
    if (chosen.length < ask.min || chosen.length > ask.max || !Number.isInteger(ask.min) || new Set(chosen).size !== chosen.length || !chosen.every((id)=>ask.candidates.includes(id))) throw new RulesError(ask.refusal);
    if (ask.total && chosen.reduce((n, id)=>n + costWeight(g, ask, id), 0) < ask.total.need) throw new RulesError(ask.total.short);
}
export function checkOtherCosts(g, player, o, cost, choices = {}) {__u[2514]=1;
    if (new Set(choices.sacrifice ?? []).size !== (choices.sacrifice ?? []).length) throw new RulesError('Choose a different permanent for each sacrifice.');
    if (new Set(choices.discard ?? []).size !== (choices.discard ?? []).length) throw new RulesError('Choose a different card for each discard.');
    const asks = costAsks(g, player, o, cost, choices);
    let next = 0;
    let atRandom = 0;
    for (const c of cost.other ?? []){__u[2515]=1;
        const ask = asks[next]?.part === c ? asks[next++] : undefined;
        if (ask?.random) {__u[2516]=1;
            atRandom += ask.min;
            const given = asks.filter((a)=>a.list === 'discard' && !a.random).flatMap((a)=>chosenFor(a, choices));
            if (ask.candidates.filter((id)=>!given.includes(id)).length < atRandom) throw new RulesError(ask.refusal);
            continue;
        }
        if (ask) {__u[2517]=1;
            checkAsk(g, ask, choices);
            continue;
        }
        if (c.type === 'sacrifice_self') {__u[2518]=1;
            if (o.zone !== 'battlefield' || o.controller !== player) throw new RulesError(`You can’t sacrifice ${nameOf(g, o)}.`);
        } else if (c.type === 'exert_self') {__u[2519]=1;
            if (o.zone !== 'battlefield' || o.controller !== player) throw new RulesError(`You can’t exert ${nameOf(g, o)}.`);
        } else if (c.type === 'pay_life') {__u[2520]=1;
            const life = lifeCost(g, player, o, c);
            if (life > 0 && g.players[player].life < life) throw new RulesError(`You don’t have ${life} life to pay.`);
            if (life > 0 && playerRule(g, player, 'life_cant_change')) throw new RulesError('Your life total can’t change.');
            if (life > 0 && cantLoseLife(g, player)) throw new RulesError('You can’t lose life this turn, so you can’t pay life.');
        } else if (c.type === 'discard_self') {__u[2521]=1;
            if (o.zone !== 'hand' || o.owner !== player) throw new RulesError(`${nameOf(g, o)} isn’t in your hand.`);
        } else if (c.type === 'exile_self') {__u[2522]=1;
            if (o.zone !== 'graveyard' || o.owner !== player) throw new RulesError(`${nameOf(g, o)} isn’t in your graveyard.`);
        } else if (c.type === 'exile_self_hand') {__u[2521]=1;
            if (o.zone !== 'hand' || o.owner !== player) throw new RulesError(`${nameOf(g, o)} isn’t in your hand.`);
        } else if (c.type === 'remove_counters') {__u[2523]=1;
            const n = Number(c.amount ?? 1);
            const picks = choices.removed ?? [];
            const ok = counterCostCandidates(g, player, o, c);
            const kind = c.counter;
            const total = picks.reduce((t, p)=>t + p.n, 0);
            const taken = new Map();
            for (const p of picks){__u[2524]=1;
                const key = `${p.object}|${p.counter}`;
                taken.set(key, (taken.get(key) ?? 0) + p.n);
                const have = g.objects[p.object]?.counters[p.counter] ?? 0;
                if (!ok.includes(p.object) || kind && p.counter !== kind || !Number.isInteger(p.n) || p.n < 1 || taken.get(key) > have) {__u[2525]=1;
                    throw new RulesError(`Choose ${n} ${kind ?? ''} counter(s) to remove from permanents you control.`.replace('  ', ' '));
                }
            }
            if (total !== n) throw new RulesError(`Choose ${n} counter(s) to remove.`);
        } else if (c.type === 'remove_counters_self' && c.amount === 'all') {__u[2526]=1;} else if (c.type === 'remove_counters_self') {__u[2527]=1;
            const n = c.amount === 'X' ? choices.counters ?? 0 : Number(c.amount ?? 1);
            if (!Number.isInteger(n) || n < 0) throw new RulesError('Choose how many counters to remove.');
            if ((o.counters[String(c.counter)] ?? 0) < n) throw new RulesError(`${nameOf(g, o)} doesn’t have enough ${c.counter} counters.`);
        } else if (c.type === 'pay_energy') {__u[2528]=1;
            if ((g.players[player].counters?.energy ?? 0) < Number(c.amount)) throw new RulesError(`You don’t have ${c.amount} energy.`);
        } else if (c.type === 'discard_hand') {__u[2526]=1;} else if (c.type === 'exile_self_battlefield') {__u[2529]=1;
            if (o.zone !== 'battlefield' || o.controller !== player) throw new RulesError(`You can’t exile ${nameOf(g, o)}.`);
        } else if (c.type === 'return_self') {__u[2530]=1;
            if (o.zone !== 'battlefield' || o.controller !== player) throw new RulesError(`You can’t return ${nameOf(g, o)} to its owner's hand.`);
        } else if (c.type === 'put_counters_self') {__u[2531]=1;
            if (o.zone !== 'battlefield') throw new RulesError(`${nameOf(g, o)} isn’t on the battlefield.`);
        } else if (c.type === 'mill') {__u[2532]=1;
            if (zoneList(g, 'library', player).length < Number(c.amount ?? 1)) throw new RulesError('Your library doesn’t have enough cards to mill.');
        } else if (c.type === 'exile_top') {__u[2533]=1;
            if (zoneList(g, 'library', player).length < Number(c.amount ?? 1)) throw new RulesError('Your library doesn’t have enough cards to exile.');
        } else throw new RulesError(`Paying “${c.type}” isn’t supported yet.`);
    }
    for (const list of [
        'exile',
        'processed',
        'reveal',
        'returned',
        'crew',
        'blighted'
    ]){__u[2534]=1;
        const parts = asks.filter((a)=>a.list === list);
        const last = parts[parts.length - 1];
        if (last && (choices[list]?.length ?? 0) > last.at + chosenFor(last, choices).length) throw new RulesError(last.refusal);
    }
}
export function defaultCostChoices(g, player, source, other, spare = []) {__u[2535]=1;
    const sparing = (ids)=>spare.length ? [
            ...ids.filter((id)=>!spare.includes(id)),
            ...ids.filter((id)=>spare.includes(id))
        ] : ids;
    const sacrifice = [];
    const discard = [];
    const crew = [];
    const exile = [];
    const returned = [];
    const reveal = [];
    const blighted = [];
    const processed = [];
    let forageFood = false;
    let counters;
    const removed = [];
    for (const c of other){__u[2536]=1;
        const n = Number(c.amount ?? 1);
        if (c.type === 'sacrifice') {__u[2537]=1;
            const pick = sparing(sacrificeCandidates(g, player, c, source)).filter((id)=>!sacrifice.includes(id)).slice(0, n);
            if (pick.length < n) return null;
            sacrifice.push(...pick);
        } else if (c.type === 'discard') {__u[2538]=1;
            const pick = discardCandidates(g, player, source, c.filter).filter((id)=>!discard.includes(id)).slice(0, n);
            if (pick.length < n) return null;
            discard.push(...pick);
        } else if (c.type === 'collect_evidence') {__u[2539]=1;
            const yard = zoneList(g, 'graveyard', player).filter((id)=>id !== source.id && !exile.includes(id)).sort((a, b)=>manaValueOf(g, g.objects[b]) - manaValueOf(g, g.objects[a]));
            let total = 0;
            for (const id of yard){__u[2540]=1;
                if (total >= n) break;
                exile.push(id);
                total += manaValueOf(g, g.objects[id]);
            }
            if (total < n) return null;
        } else if (c.type === 'craft') {__u[2541]=1;
            const pick = craftCandidates(g, player, source, c).filter((id)=>!exile.includes(id)).slice(0, n);
            if (pick.length < n) return null;
            exile.push(...pick);
        } else if (c.type === 'exile_cards') {__u[2542]=1;
            const pick = sparing(exileCostCandidates(g, player, source, c)).filter((id)=>!exile.includes(id)).slice(0, n);
            if (pick.length < n) return null;
            exile.push(...pick);
        } else if (c.type === 'process') {__u[2543]=1;
            const pick = processCostCandidates(g, player).filter((id)=>!processed.includes(id)).slice(0, n);
            if (pick.length < n) return null;
            processed.push(...pick);
        } else if (c.type === 'pay_life' && g.players[player].life < lifeCost(g, player, source, c)) return null;
        else if (c.type === 'pay_energy' && (g.players[player].counters?.energy ?? 0) < n) return null;
        else if ((c.type === 'mill' || c.type === 'exile_top') && zoneList(g, 'library', player).length < n) return null;
        else if (c.type === 'remove_counters') {__u[2544]=1;
            let left = n;
            const rank = (k)=>k === 'loyalty' ? 2 : k === '+1/+1' ? 1 : 0;
            for (const id of counterCostCandidates(g, player, source, c)){__u[2545]=1;
                const kinds = Object.entries(g.objects[id].counters).filter(([k, v])=>(v ?? 0) > 0 && (!c.counter || k === c.counter)).sort((a, b)=>rank(a[0]) - rank(b[0]));
                for (const [k, v] of kinds){__u[2546]=1;
                    if (left <= 0) break;
                    const used = removed.filter((r)=>r.object === id && r.counter === k).reduce((t, r)=>t + r.n, 0);
                    const take = Math.min(left, (v ?? 0) - used);
                    if (take > 0) {__u[2547]=1;
                        removed.push({
                            object: id,
                            counter: k,
                            n: take
                        });
                        left -= take;
                    }
                }
                if (left <= 0) break;
            }
            if (left > 0) return null;
        } else if (c.type === 'remove_counters_self' && c.amount === 'X') counters = source.counters[String(c.counter)] ?? 0;
        else if (c.type === 'remove_counters_self' && (source.counters[String(c.counter)] ?? 0) < n) return null;
        else if (c.type === 'return_permanents') {__u[2548]=1;
            const pick = sparing(returnCostCandidates(g, player, source, c)).filter((id)=>!returned.includes(id)).sort((a, b)=>Number(g.objects[b].tapped) - Number(g.objects[a].tapped)).slice(0, n);
            if (pick.length < n) return null;
            returned.push(...pick);
        } else if (c.type === 'blight') {__u[2549]=1;
            const options = blightCandidates(g, player).sort((a, b)=>toughness(g, g.objects[b]) - toughness(g, g.objects[a]));
            const pick = options.find((id)=>id !== source.id && !sacrifice.includes(id)) ?? options[0];
            if (!pick) return null;
            blighted.push(pick);
        } else if (c.type === 'forage') {__u[2550]=1;
            const food = foodCandidates(g, player).find((id)=>!sacrifice.includes(id) && id !== source.id);
            if (food) {__u[2551]=1;
                sacrifice.push(food);
                forageFood = true;
            } else {__u[2552]=1;
                const yard = zoneList(g, 'graveyard', player).filter((id)=>id !== source.id && !exile.includes(id)).slice(0, 3);
                if (yard.length < 3) return null;
                exile.push(...yard);
            }
        } else if (c.type === 'reveal_from_hand' || c.type === 'behold') {__u[2553]=1;
            const pick = revealCostCandidates(g, player, source, c).filter((id)=>!reveal.includes(id)).slice(0, c.amount === 'any' ? undefined : n);
            if (pick.length < n) return null;
            reveal.push(...pick);
        } else if (c.type === 'return_unblocked') {__u[2554]=1;
            const first = unblockedAttackers(g, player)[0];
            if (!first) return null;
            returned.push(first);
        } else if (c.type === 'tap_creatures') {__u[2555]=1;
            const options = tapCostCandidates(g, player, source, c).filter((id)=>!crew.includes(id));
            if (c.upTo) options.sort((a, b)=>power(g, g.objects[b]) - power(g, g.objects[a]));
            else options.sort((a, b)=>Number(manaAbilities(g, g.objects[a]).length > 0) - Number(manaAbilities(g, g.objects[b]).length > 0));
            const pick = options.slice(0, n);
            if (pick.length < n && !c.upTo) return null;
            crew.push(...pick);
        } else if (c.type === 'station') {__u[2556]=1;
            const best = crewCandidates(g, player, source).sort((a, b)=>power(g, g.objects[b]) - power(g, g.objects[a]))[0];
            if (!best) return null;
            crew.push(best);
        } else if (c.type === 'crew') {__u[2557]=1;
            const options = crewCandidates(g, player, source).sort((a, b)=>crewPower(g, g.objects[b]) - crewPower(g, g.objects[a]));
            let total = 0;
            for (const id of options){__u[2558]=1;
                if (total >= Number(c.power)) break;
                crew.push(id);
                total += crewPower(g, g.objects[id]);
            }
            if (total < Number(c.power)) return null;
        }
    }
    return {
        ...sacrifice.length ? {
            sacrifice
        } : {},
        ...discard.length ? {
            discard
        } : {},
        ...crew.length ? {
            crew
        } : {},
        ...exile.length ? {
            exile
        } : {},
        ...returned.length ? {
            returned
        } : {},
        ...reveal.length ? {
            reveal
        } : {},
        ...blighted.length ? {
            blighted
        } : {},
        ...processed.length ? {
            processed
        } : {},
        ...forageFood ? {
            forageFood
        } : {},
        ...counters !== undefined ? {
            counters
        } : {},
        ...removed.length ? {
            removed
        } : {}
    };
}
export function costLKI(g, player, source, cost, choices = {}) {__u[2559]=1;
    const stats = (id)=>lkiStats(g, g.objects[id]);
    const asks = costAsks(g, player, source, cost, choices);
    const of = (type, also = ()=>true)=>asks.filter((a)=>a.part.type === type && also(a.part)).flatMap((a)=>chosenFor(a, choices).filter((id)=>g.objects[id]));
    const sacrificed = of('sacrifice').map(stats);
    const discarded = of('discard').map(stats);
    const exiled = of('exile_cards', (c)=>c.from === 'battlefield').map(stats);
    const tapped = of('station').map(stats);
    const returned = of('return_unblocked')[0];
    const attackTarget = returned ? g.combat?.attackers[returned]?.target : undefined;
    const removeAll = (cost.other ?? []).find((c)=>c.type === 'remove_counters_self' && c.amount === 'all');
    const countersRemoved = removeAll ? source.counters[String(removeAll.counter)] ?? 0 : undefined;
    const exiledCards = of('exile_cards').map((id)=>({
            id,
            zcc: g.objects[id].zcc + 1
        }));
    if (!sacrificed.length && !discarded.length && !exiled.length && !exiledCards.length && !tapped.length && !attackTarget && countersRemoved === undefined) return undefined;
    return {
        ...countersRemoved !== undefined ? {
            countersRemoved
        } : {},
        ...exiledCards.length ? {
            exiledCards
        } : {},
        ...sacrificed.length ? {
            sacrificed
        } : {},
        ...discarded.length ? {
            discarded
        } : {},
        ...exiled.length ? {
            exiled
        } : {},
        ...tapped.length ? {
            tapped
        } : {},
        ...attackTarget ? {
            attackTarget: {
                ...attackTarget
            }
        } : {}
    };
}
export function payOtherCosts(g, player, o, cost, events, choices = {}) {__u[2560]=1;
    const asks = costAsks(g, player, o, cost, choices);
    let next = 0;
    for (const c of cost.other ?? []){__u[2561]=1;
        const ask = asks[next]?.part === c ? asks[next++] : undefined;
        const chosen = ask ? chosenFor(ask, choices) : [];
        if (c.type === 'sacrifice') {__u[2562]=1;
            for (const id of chosen){__u[2563]=1;
                events.push({
                    type: 'sacrificed',
                    object: id,
                    player
                });
                moveObject(g, id, 'graveyard', events);
            }
        } else if (c.type === 'discard') {__u[2564]=1;
            for (const id of chosen)discardCard(g, id, events);
        } else if (c.type === 'pay_life') {__u[2565]=1;
            const ps = g.players[player];
            const life = lifeLoss(g, player, lifeCost(g, player, o, c));
            ps.life -= life;
            events.push({
                type: 'life',
                player,
                delta: -life,
                life: ps.life
            });
        } else if (c.type === 'sacrifice_self') {__u[2566]=1;
            events.push({
                type: 'sacrificed',
                object: o.id,
                player
            });
            moveObject(g, o.id, 'graveyard', events);
        } else if (c.type === 'exert_self') {__u[2567]=1;
            o.exerted = true;
            o.exertedTurn = g.turn;
            events.push({
                type: 'exerted',
                object: o.id,
                player
            });
        } else if (c.type === 'mill') {__u[2568]=1;
            for (const id of zoneList(g, 'library', player).slice(0, Number(c.amount ?? 1)))moveObject(g, id, 'graveyard', events);
        } else if (c.type === 'exile_top') {__u[2569]=1;
            for (const id of zoneList(g, 'library', player).slice(0, Number(c.amount ?? 1)))moveObject(g, id, 'exile', events);
        } else if (c.type === 'put_counters_self') {__u[2570]=1;
            const counter = String(c.counter);
            const n = Number(c.amount ?? 1);
            o.counters[counter] = (o.counters[counter] ?? 0) + n;
            events.push({
                type: 'counters',
                object: o.id,
                counter,
                delta: n,
                by: player
            });
        } else if (c.type === 'exile_self' || c.type === 'exile_self_hand' || c.type === 'exile_self_battlefield') {__u[2571]=1;
            moveObject(g, o.id, 'exile', events);
        } else if (c.type === 'return_self') {__u[2572]=1;
            moveObject(g, o.id, 'hand', events);
        } else if (c.type === 'discard_hand') {__u[2573]=1;
            for (const id of [
                ...zoneList(g, 'hand', player)
            ])discardCard(g, id, events);
        } else if (c.type === 'collect_evidence') {__u[2574]=1;
            for (const id of chosen)moveObject(g, id, 'exile', events);
            events.push({
                type: 'evidence_collected',
                player
            });
        } else if (c.type === 'craft') {__u[2575]=1;
            moveObject(g, o.id, 'exile', events);
            for (const id of chosen)moveObject(g, id, 'exile', events);
        } else if (c.type === 'pay_energy') {__u[2576]=1;
            payEnergy(g, player, Number(c.amount), events);
        } else if (c.type === 'remove_counters') {__u[2577]=1;
            for (const p of choices.removed ?? []){__u[2578]=1;
                const t = g.objects[p.object];
                t.counters[p.counter] = (t.counters[p.counter] ?? 0) - p.n;
                if (t.counters[p.counter] <= 0) delete t.counters[p.counter];
                events.push({
                    type: 'counters',
                    object: t.id,
                    counter: p.counter,
                    delta: -p.n
                });
            }
        } else if (c.type === 'remove_counters_self') {__u[2579]=1;
            const counter = String(c.counter);
            const n = c.amount === 'all' ? o.counters[counter] ?? 0 : c.amount === 'X' ? choices.counters ?? 0 : Number(c.amount ?? 1);
            o.counters[counter] = (o.counters[counter] ?? 0) - n;
            if (o.counters[counter] <= 0) delete o.counters[counter];
            if (n > 0) events.push({
                type: 'counters',
                object: o.id,
                counter,
                delta: -n
            });
        } else if (c.type === 'crew' || c.type === 'station' || c.type === 'tap_creatures') {__u[2580]=1;
            for (const id of chosen)setTapped(g, id, !c.untap, events);
        } else if (c.type === 'return_unblocked' || c.type === 'return_permanents') {__u[2581]=1;
            for (const id of chosen)moveObject(g, id, 'hand', events);
        } else if (c.type === 'exile_cards') {__u[2562]=1;
            for (const id of chosen){__u[2582]=1;
                moveObject(g, id, 'exile', events);
                const x = g.objects[id];
                if (x?.zone === 'exile') x.exiledBy = {
                    id: o.id,
                    zcc: linkedZcc(g, o)
                };
            }
        } else if (c.type === 'process') {__u[2583]=1;
            for (const id of chosen)moveObject(g, id, 'graveyard', events);
        } else if (c.type === 'blight') {__u[2584]=1;
            const target = chosen[0] ? g.objects[chosen[0]] : undefined;
            if (target) blight(g, player, target, Number(c.amount ?? 1), events);
        } else if (c.type === 'forage') {__u[2585]=1;
            if (choices.forageFood) {__u[2586]=1;
                for (const id of chosen){__u[2587]=1;
                    events.push({
                        type: 'sacrificed',
                        object: id,
                        player
                    });
                    moveObject(g, id, 'graveyard', events);
                }
            } else for (const id of chosen)moveObject(g, id, 'exile', events);
            events.push({
                type: 'foraged',
                player
            });
        } else if (c.type === 'reveal_from_hand' || c.type === 'behold') {__u[2588]=1;
            const shown = chosen.filter((id)=>g.objects[id]?.zone === 'hand');
            if (shown.length) events.push({
                type: 'revealed',
                player,
                objects: shown
            });
            if (c.exile) {__u[2589]=1;
                for (const id of chosen){__u[2590]=1;
                    moveObject(g, id, 'exile', events);
                    const x = g.objects[id];
                    if (x?.zone === 'exile') x.exiledBy = {
                        id: o.id,
                        zcc: linkedZcc(g, o)
                    };
                }
            }
        } else if (c.type === 'discard_self') {__u[2591]=1;
            discardCard(g, o.id, events);
        }
    }
}
export function manaAbilityWay(g, player, id, index, costChoices = {}, tapForCost = false, auto = false) {__u[2592]=1;
    const o = obj(g, id);
    const elsewhere = (o.zone === 'hand' || o.zone === 'graveyard') && o.owner === player;
    if (!elsewhere && (o.zone !== 'battlefield' || o.controller !== player)) throw new RulesError('You don’t control that permanent.');
    const ability = manaAbilities(g, o)[index];
    if (!ability) throw new RulesError(`${nameOf(g, o)} has no such mana ability.`);
    if (activationProhibited(g, player, o, true)) throw new RulesError(`You can’t activate ${nameOf(g, o)}’s abilities now.`);
    if (ability.cost.tap) {__u[2593]=1;
        if (o.tapped) throw new RulesError(`${nameOf(g, o)} is already tapped.`);
        if (!canActivateTapAbilities(g, o)) throw new RulesError(`${nameOf(g, o)} hasn’t been under your control since your turn began.`);
    }
    if (ability.cost.untap && !o.tapped) throw new RulesError(`${nameOf(g, o)} is already untapped.`);
    if (ability.cost.untap && !canActivateTapAbilities(g, o)) throw new RulesError(`${nameOf(g, o)} hasn’t been under your control since your turn began.`);
    if (ability.activateIf && !evalCondition(ability.activateIf, {
        g,
        controller: player,
        source: o,
        events: [],
        targets: [],
        x: 0,
        memo: {}
    })) {__u[2594]=1;
        throw new RulesError(`${nameOf(g, o)}'s ability can't be activated now.`);
    }
    if (ability.timing === 'sorcery' && !(g.active === player && (g.step === 'main1' || g.step === 'main2') && g.stack.length === 0)) {__u[2595]=1;
        throw new RulesError('That ability can only be activated as a sorcery.');
    }
    const uses = usesOf(g, o, index, ability, manaAbilities(g, o));
    const onceKey = -1 - uses.key;
    if (ability.oncePerTurn && o.activations?.[onceKey]?.turn === g.turn && o.activations[onceKey].n >= uses.copies) throw new RulesError('That ability can be activated only once each turn.');
    const was = o.activations?.[onceKey];
    const used = was && was.turn === g.turn ? was.n : 0;
    if (ability.maxPerTurn && used >= ability.maxPerTurn * uses.copies) throw new RulesError(`That ability can be activated no more than ${ability.maxPerTurn} times each turn.`);
    if (auto) {__u[2596]=1;
        const picked = defaultCostChoices(g, player, o, ability.cost.other ?? []);
        if (!picked) checkOtherCosts(g, player, o, ability.cost, {});
        costChoices = picked ?? {};
    }
    checkOtherCosts(g, player, o, ability.cost, costChoices);
    const manaCost = ability.cost.mana ? parseManaCost(ability.cost.mana) : null;
    if (manaCost) abilityCostReductions(g, o, ability, manaCost, player);
    const purpose = {
        kind: 'ability',
        source: o
    };
    let payment = [];
    if (manaCost && tapForCost) {__u[2597]=1;
        const need = shortfall(spendablePool(g, player, purpose), manaCost);
        if (!need || need.specific.length || need.generic > 0) {__u[2598]=1;
            const plan = manaCost.unsupported.length ? null : planManaOnly(g, player, manaCost, 0, [
                id
            ], purpose);
            if (!plan) throw new RulesError('You don’t have enough untapped mana sources.');
            payment = plan;
        }
    } else if (manaCost && !canPayMana(g, player, manaCost, 0, purpose)) throw new RulesError('Not enough mana in your pool to activate that.');
    return {
        o,
        ability,
        onceKey,
        used,
        costChoices,
        manaCost,
        payment
    };
}
export function manaMade(g, player, id, index) {__u[2599]=1;
    const o = obj(g, id);
    const ability = manaAbilities(g, o)[index];
    const count = (a)=>a === undefined ? 1 : amountOf({
            g,
            controller: player,
            source: o,
            events: [],
            targets: [],
            x: 0,
            memo: {}
        }, a);
    let amount = 0;
    for (const e of ability.effects){__u[2600]=1;
        if (e.type !== 'add_mana') continue;
        const add = e;
        amount += add.combination ? count(add.combination.amount) : (add.anyColor ?? Math.max(0, ...(add.options ?? []).map((m)=>m.length))) * count(add.times);
    }
    const uses = ability.oncePerTurn || ability.maxPerTurn ? usesOf(g, o, index, ability, manaAbilities(g, o)) : null;
    const was = uses && o.activations?.[-1 - uses.key];
    return {
        amount,
        now: !(was && was.turn === g.turn && was.n >= (ability.maxPerTurn ?? 1) * uses.copies)
    };
}
export function runManaAbility(g, player, id, index, choice, events, costChoices = {}, bonus = [], tapForCost = false) {__u[2601]=1;
    const { o, ability, onceKey, used, manaCost, payment } = withStableChars(g, ()=>manaAbilityWay(g, player, id, index, costChoices, tapForCost));
    if (ability.oncePerTurn || ability.maxPerTurn) (o.activations ??= {})[onceKey] = {
        turn: g.turn,
        n: used + 1
    };
    const tap = ability.cost.tap ? {
        times: manaMultiplier(g, player, o),
        land: hasType(g, o, 'Land'),
        triggers: manaTriggersOf(g, o),
        turn: turnTriggersOf(g, o)
    } : null;
    runPayment(g, player, payment, events);
    if (manaCost && !payMana(g, player, manaCost, 0, {
        kind: 'ability',
        source: o
    })) {__u[2602]=1;
        throw new RulesError('Not enough mana in your pool to activate that.');
    }
    if (ability.cost.tap) setTapped(g, id, true, events);
    if (ability.cost.untap) setTapped(g, id, false, events);
    const lki = costLKI(g, player, o, ability.cost, costChoices);
    payOtherCosts(g, player, o, ability.cost, events, costChoices);
    const before = events.length;
    const counted = JSON.stringify(ability.effects).includes('"activated_times"') ? `${o.id}:${o.zcc}:${ability.text}` : undefined;
    if (counted) {__u[2603]=1;
        const counts = g.turnLog.abilityActivations ??= {};
        counts[counted] = (counts[counted] ?? 0) + 1;
    }
    const queue = [
        ...ability.effects
    ];
    const ps = g.players[player];
    const damped = Boolean(tap?.land) && staticsOf(g, 'lands_make_colorless').length > 0;
    const had = damped ? {
        pool: {
            ...ps.pool
        },
        restricted: ps.restricted
    } : null;
    const x = costChoices.counters ?? (ability.cost.other?.some((c)=>c.type === 'reveal_from_hand' && c.amount === 'any') ? costChoices.reveal?.length ?? 0 : 0);
    const times = tap?.times ?? 1;
    while(queue.length){__u[2604]=1;
        const e = queue.shift();
        const ok = runEffect(e, {
            g,
            controller: player,
            source: o,
            ...choice !== undefined ? {
                choice
            } : {},
            events,
            targets: [],
            x,
            memo: {},
            ...lki ? {
                trigger: {
                    lkiThisWay: lki
                }
            } : {},
            ...counted ? {
                manaAbilityKey: counted
            } : {}
        });
        if (ok === true && e.type === 'add_mana') for(let k = 1; k < times; k++)runEffect(e, {
            g,
            controller: player,
            source: o,
            ...choice !== undefined ? {
                choice
            } : {},
            events,
            targets: [],
            x,
            memo: {},
            ...lki ? {
                trigger: {
                    lkiThisWay: lki
                }
            } : {}
        });
        if (typeof ok === 'object' && 'expand' in ok) queue.unshift(...ok.expand);
        else if (ok !== true) throw new RulesError(e.type === 'add_mana' ? 'Choose which mana to add.' : 'That mana ability can’t be resolved automatically.');
    }
    if (had) {__u[2605]=1;
        const made = events.slice(before).flatMap((ev)=>ev.type === 'mana_added' ? ev.mana : []);
        if (made.length >= 2) {__u[2606]=1;
            const n = times > 1 && made.length / times >= 2 ? times : 1;
            ps.pool = {
                ...had.pool,
                C: had.pool.C + n
            };
            if (had.restricted) ps.restricted = had.restricted;
            else delete ps.restricted;
            events.splice(before, events.length - before, ...events.slice(before).filter((ev)=>ev.type !== 'mana_added'), {
                type: 'mana_added',
                player,
                source: o.id,
                mana: Array.from({
                    length: n
                }, ()=>'C')
            });
        }
    }
    if (tap) {__u[2607]=1;
        const produced = events.slice(before).flatMap((ev)=>ev.type === 'mana_added' ? ev.mana : []);
        if (produced.length) tappedForMana(g, o, tap, produced, events, bonus);
    }
}
function manaTriggersOf(g, tapped) {__u[2608]=1;
    const out = [];
    if (!anyManaTriggers(g)) return out;
    for (const [src, a] of triggersOf(g, 'tapped_for_mana')){__u[2609]=1;
        if (src.zone !== 'battlefield') continue;
        const during = a.trigger.while;
        if (during && !evalCondition(during, {
            g,
            controller: src.controller,
            source: src,
            events: [],
            targets: [],
            x: 0,
            memo: {}
        })) continue;
        const subject = a.trigger.subject;
        const hit = subject.ref === 'attached' ? src.attachedTo?.id === tapped.id && src.attachedTo.zcc === tapped.zcc : subject.ref === 'all' && tapped.zone === 'battlefield' && matchesFilter(g, tapped, subject.filter, {
            controller: src.controller,
            source: src
        });
        if (hit || subject.ref === 'self' && src.id === tapped.id) out.push({
            src,
            a
        });
    }
    return out;
}
const bonusChoice = (e)=>e.type === 'add_mana' && (Boolean(e.anyColor) || (e.options?.length ?? 0) > 1);
export function bonusManaChoices(g, tapped, types) {__u[2610]=1;
    for (const { src, a } of manaTriggersOf(g, tapped)){__u[2611]=1;
        if (a.trigger.producedColor) continue;
        if (a.effects.some((x)=>x.produced)) {__u[2612]=1;
            const made = [
                ...new Set(types ?? [])
            ];
            if (made.length > 1) return made;
            continue;
        }
        const e = a.effects.find((x)=>bonusChoice(x));
        if (!e) continue;
        if (e.anyColor) return anyColorChoices(g, a.trigger.its ? tapped.controller : src.controller, e.identity, e, src);
        return (e.options ?? []).map((_, i)=>i);
    }
    return [];
}
export function manaTriggered(g, tapped) {__u[2613]=1;
    return manaTriggersOf(g, tapped).some(({ a })=>a.effects.every((x)=>x.type === 'add_mana'));
}
export function manaBonusAsks(g, tapped) {__u[2614]=1;
    return manaTriggersOf(g, tapped).some(({ a })=>!a.trigger.producedColor && a.effects.some((x)=>x.produced || bonusChoice(x)));
}
export function addedAsTapped(g, tapped, produced) {__u[2615]=1;
    if (g.manaTriggers?.some((f)=>f.turn === g.turn)) return null;
    let ways = [
        {
            mana: []
        }
    ];
    const plus = (mana)=>void (ways = ways.map((w)=>({
                ...w,
                mana: [
                    ...w.mana,
                    ...mana
                ]
            })));
    for (const { src, a } of manaTriggersOf(g, tapped)){__u[2616]=1;
        const wanted = a.trigger.producedColor === 'chosen' ? src.chosen?.color : a.trigger.producedColor;
        if (a.trigger.producedColor && (!wanted || !produced.includes(wanted))) continue;
        if (!a.effects.every((x)=>x.type === 'add_mana')) continue;
        if ((a.trigger.its ? tapped.controller : src.controller) !== tapped.controller) return null;
        for (const e of a.effects){__u[2617]=1;
            if (Object.keys(e).some((k)=>![
                    'type',
                    'produced',
                    'options',
                    'anyColor',
                    'identity',
                    'text'
                ].includes(k))) return null;
            const made = [
                ...new Set(produced)
            ];
            const choices = e.produced ? made.length > 1 ? made : null : e.anyColor ? anyColorChoices(g, tapped.controller, e.identity, e, src) : null;
            if (choices) {__u[2618]=1;
                if (ways.some((w)=>w.bonus)) return null;
                ways = choices.flatMap((c)=>ways.map((w)=>({
                            mana: [
                                ...w.mana,
                                ...Array.from({
                                    length: e.anyColor ?? 1
                                }, ()=>c)
                            ],
                            bonus: [
                                c
                            ]
                        })));
            } else if (e.produced) plus(made.slice(0, 1));
            else {__u[2619]=1;
                const only = e.options?.length === 1 ? manaOption(e.options[0], src) : null;
                if (!only) return null;
                plus(only);
            }
        }
    }
    return ways;
}
function turnTriggersOf(g, tapped) {__u[2620]=1;
    return (g.manaTriggers ?? []).filter((f)=>{__u[2621]=1;
        const subject = f.ability.trigger.subject;
        return f.turn === g.turn && g.step !== 'cleanup' && subject.ref === 'all' && tapped.zone === 'battlefield' && matchesFilter(g, tapped, subject.filter, {
            controller: f.controller,
            source: null
        });
    });
}
function tappedForMana(g, tapped, on, produced, events, bonus = []) {__u[2622]=1;
    const first = events.length;
    let asked = 0;
    for (const { src, a } of on.triggers){__u[2623]=1;
        if (src.zone !== 'battlefield' || a.trigger.subject.ref === 'attached' && tapped.zone !== 'battlefield') continue;
        const wanted = a.trigger.producedColor === 'chosen' ? src.chosen?.color : a.trigger.producedColor;
        if (a.trigger.producedColor && (!wanted || !produced.includes(wanted))) continue;
        if (!a.effects.every((x)=>x.type === 'add_mana')) {__u[2624]=1;
            g.triggers.push({
                id: `t${g.nextId++}`,
                controller: src.controller,
                source: {
                    id: src.id,
                    zcc: src.zcc
                },
                sourceName: nameOf(g, src),
                ability: a,
                info: {
                    object: {
                        id: tapped.id,
                        zcc: tapped.zcc
                    },
                    player: tapped.controller
                }
            });
            continue;
        }
        const controller = a.trigger.its ? tapped.controller : src.controller;
        for (const effect of a.effects){__u[2625]=1;
            let run = effect;
            if (effect.type === 'add_mana' && effect.produced) {__u[2626]=1;
                const made = [
                    ...new Set(produced)
                ];
                const named = made.length > 1 ? bonus[asked++] : undefined;
                run = {
                    type: 'add_mana',
                    options: [
                        [
                            typeof named === 'string' && made.includes(named) ? named : made[0]
                        ]
                    ]
                };
            }
            let choice;
            if (bonusChoice(run)) {__u[2627]=1;
                const e = run;
                const named = bonus[asked++];
                if (e.anyColor) {__u[2628]=1;
                    const legal = anyColorChoices(g, controller, e.identity, e, src);
                    choice = typeof named === 'string' && legal.includes(named) ? named : legal.find((c)=>produced.includes(c)) ?? legal[0];
                    if (choice === undefined) continue;
                } else choice = typeof named === 'number' && named >= 0 && named < e.options.length ? named : 0;
            }
            runEffect(run, {
                g,
                controller,
                source: src,
                events,
                targets: [],
                x: 0,
                memo: {},
                ...choice !== undefined ? {
                    choice
                } : {}
            });
        }
    }
    for (const f of on.turn){__u[2629]=1;
        if (f.ability.trigger.producedColor && !produced.includes(f.ability.trigger.producedColor)) continue;
        const controller = f.ability.trigger.its ? tapped.controller : f.controller;
        for (const effect of f.ability.effects){__u[2630]=1;
            const run = effect.type === 'add_mana' && effect.produced ? {
                type: 'add_mana',
                options: [
                    [
                        produced[0]
                    ]
                ]
            } : effect;
            runEffect(run, {
                g,
                controller,
                events,
                targets: [],
                x: 0,
                memo: {}
            });
        }
    }
    for(let i = first; i < events.length; i++){__u[2631]=1;
        const e = events[i];
        if (e.type === 'mana_added') e.triggered = true;
    }
}
export function autoTap(g, player, cost, x, events, exclude = [], purpose = OTHER_PURPOSE) {__u[2632]=1;
    const plan = planManaOnly(g, player, cost, x, exclude, purpose);
    if (!plan) throw new RulesError('You don’t have enough untapped mana sources.');
    runPayment(g, player, plan, events);
}
export function runPayment(g, player, plan, events) {__u[2633]=1;
    for (const step of plan)runManaAbility(g, player, step.object, step.ability, step.choice, events, step.costs ?? {}, step.bonus ?? []);
}
export function payEnergy(g, player, n, events) {__u[2634]=1;
    const counters = g.players[player].counters ??= {};
    if ((counters.energy ?? 0) < n) throw new RulesError(`You don’t have ${n} energy.`);
    counters.energy = (counters.energy ?? 0) - n;
    events.push({
        type: 'player_counters',
        player,
        counter: 'energy',
        delta: -n
    });
}
export function payDuringResolution(g, player, mana, events, x = 0) {__u[2635]=1;
    if (/^(?:\{E\})+$/.test(mana)) {__u[2636]=1;
        payEnergy(g, player, mana.length / 3, events);
        return;
    }
    const cost = parseManaCost(mana);
    if (cost.unsupported.length) throw new RulesError(`Paying ${mana} isn’t supported yet.`);
    const life = cost.phyrexian.length ? settlePhyrexian(g, player, cost, undefined, x, true) : 0;
    const ps = g.players[player];
    if (life && ps.life < life) throw new RulesError(`You can’t pay ${mana}.`);
    if (!payFromPool(spendablePool(g, player, OTHER_PURPOSE), cost, x)) autoTap(g, player, cost, x, events);
    if (!payMana(g, player, cost, x, OTHER_PURPOSE)) throw new RulesError(`You can’t pay ${mana}.`);
    if (life) {__u[2637]=1;
        const lost = lifeLoss(g, player, life);
        ps.life -= lost;
        events.push({
            type: 'life',
            player,
            delta: -lost,
            life: ps.life
        });
    }
}
export function processCostCandidates(g, player) {__u[2638]=1;
    return g.zones.exile.filter((id)=>g.objects[id].owner !== player && g.players[g.objects[id].owner] !== undefined);
}

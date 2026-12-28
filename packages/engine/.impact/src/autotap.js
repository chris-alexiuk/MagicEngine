import { cloneState } from './clone.js';
import { activationProhibited } from './cast-bans.js';
import { anyManaTriggers, canActivateTapAbilities, colorsAmong, hasType, isBasicLand, manaAbilities, manaMultipliers, matchesFilter, once, SHADOW, staticsOf, triggersOf, withStableChars } from './characteristics.js';
import { evalCondition } from './conditions.js';
import { amountOf } from './resolve.js';
import { anyColorChoices, branchNow, MANA_COLORS, manaOnly, manaOption, parseManaCost, shortfall } from './mana.js';
import { addedAsTapped, bonusManaChoices, manaBonusAsks, manaTriggered, revealCostCandidates, runManaAbility } from './payment.js';
import { playerRule } from './player-rules.js';
import { cantLoseLife } from './quantities.js';
import { lookingAhead } from './instead.js';
import { RulesError } from './types.js';
import { anyColorCost, asThoughAnyColor, canSpend, OTHER_PURPOSE, spendablePool } from './spending.js';
function effectsNow(g, player, o, ab) {__u[338]=1;
    const only = ab.effects.length === 1 ? ab.effects[0] : null;
    return (only && branchNow(g, player, o, only)) ?? ab.effects;
}
function manaSources(g, player, exclude, purpose, skipped, dear = false) {__u[339]=1;
    const out = [];
    const mult = manaMultipliers(g, player);
    const damped = staticsOf(g, 'lands_make_colorless').length > 0;
    const extra = dear && addsAsTapped(g, player);
    for (const id of g.zones.battlefield){__u[340]=1;
        const o = g.objects[id];
        const times = mult.basicLand === 1 || o.controller !== player ? mult.any : mult.any * (isBasicLand(g, o) ? mult.basicLand : 1);
        const doubled = (mana)=>times === 1 ? mana : Array.from({
                length: times
            }, ()=>mana).flat();
        const many = (mana)=>!damped || doubled(mana).length < 2 || !hasType(g, o, 'Land') ? doubled(mana) : Array.from({
                length: mana.length >= 2 ? times : 1
            }, ()=>'C');
        if (o.controller !== player || exclude.includes(id) || activationProhibited(g, player, o, true)) continue;
        const taps = !o.tapped && canActivateTapAbilities(g, o);
        if (!taps && !dear) continue;
        const modes = [];
        manaAbilities(g, o).forEach((ab, ability)=>{__u[341]=1;
            const now = effectsNow(g, player, o, ab);
            if (dear) {__u[342]=1;
                const found = dearModes(g, player, o, ab, now, purpose, taps)?.map((m)=>({
                        ...m,
                        ability,
                        mana: ab.cost.tap ? many(m.mana) : m.mana
                    }));
                const whole = found && ab.cost.tap && extra ? withAdded(g, o, found) : found;
                if (whole) modes.push(...whole);
                else if (skipped) skipped.any = true;
                return;
            }
            if (!ab.cost.tap || ab.cost.mana || ab.cost.untap || ab.cost.other || now.length !== 1 || ab.oncePerTurn || ab.timing === 'sorcery') {__u[343]=1;
                if (skipped) skipped.any = true;
                return;
            }
            if (ab.activateIf && !evalCondition(ab.activateIf, {
                g,
                controller: player,
                source: o,
                events: [],
                targets: [],
                x: 0,
                memo: {}
            })) return;
            const effect = now[0];
            if (effect.type !== 'add_mana' || effect.times !== undefined || effect.eachColor) {__u[343]=1;
                if (skipped) skipped.any = true;
                return;
            }
            if (effect.spend && !canSpend(g, player, effect.spend, purpose, o)) return;
            if (effect.anyColor) {__u[344]=1;
                for (const c of anyColorChoices(g, player, effect.identity, effect, o)){__u[345]=1;
                    modes.push({
                        ability,
                        mana: many(Array.from({
                            length: effect.anyColor
                        }, ()=>c)),
                        choice: c
                    });
                }
            } else {__u[346]=1;
                const options = effect.options ?? [];
                options.forEach((opt, i)=>{__u[347]=1;
                    const mana = manaOption(opt, o);
                    if (mana) modes.push({
                        ability,
                        mana: many(mana),
                        ...options.length > 1 ? {
                            choice: i
                        } : {}
                    });
                });
            }
        });
        if (modes.length) out.push({
            object: id,
            modes
        });
    }
    return out;
}
const addsAsTapped = (g, player)=>anyManaTriggers(g) && once(g, `adds ${player}`, ()=>Boolean(g.manaTriggers?.some((f)=>f.turn === g.turn)) || g.zones.battlefield.some((id)=>g.objects[id].controller === player && manaAbilities(g, g.objects[id]).length > 0 && manaTriggered(g, g.objects[id])));
function withAdded(g, o, modes) {__u[348]=1;
    const out = [];
    for (const m of modes){__u[349]=1;
        const ways = addedAsTapped(g, o, m.mana);
        if (!ways) return null;
        out.push(...ways.map((w)=>({
                ...m,
                mana: [
                    ...m.mana,
                    ...w.mana
                ],
                ...w.bonus ? {
                    bonus: w.bonus
                } : {}
            })));
    }
    return out;
}
function dearModes(g, player, o, ab, now, purpose, taps) {__u[350]=1;
    const other = ab.cost.other ?? [];
    const [add, ...more] = now.filter((e)=>e.type === 'add_mana');
    const rest = now.filter((e)=>e.type !== 'add_mana');
    if (ab.timing === 'sorcery' || ab.cost.untap || ab.oncePerTurn || ab.maxPerTurn || ab.cost.tap && !taps || !add || add.combination) return [];
    const shows = other.some((c)=>c.type === 'reveal_from_hand' && c.amount === 'any');
    if (!other.every((c)=>c.type === 'sacrifice_self' || c.type === 'pay_life' && typeof c.amount === 'number' || c.type === 'reveal_from_hand' && c.amount === 'any')) return [];
    if (!ab.cost.tap && !other.some((c)=>c.type === 'sacrifice_self')) return [];
    if (ab.cost.mana || shows || more.length || add.produced) return null;
    const dear = other.length > 0 || rest.length > 0;
    if (dear && ab.activateIf) return null;
    let life = 0;
    for (const c of other){__u[351]=1;
        if (c.type === 'sacrifice_self') continue;
        if (cantLoseLife(g, player) || playerRule(g, player, 'life_cant_change')) return [];
        life += Number(c.amount);
    }
    for (const e of rest){__u[352]=1;
        if (!LOSES_LIFE.has(e.type) || typeof (e.amount ?? 0) !== 'number') return null;
        life += Number(e.amount ?? 0);
    }
    if (ab.activateIf && !evalCondition(ab.activateIf, {
        g,
        controller: player,
        source: o,
        events: [],
        targets: [],
        x: 0,
        memo: {}
    })) return [];
    if (add.spend && !canSpend(g, player, add.spend, purpose, o)) return ab.cost.tap && addsAsTapped(g, player) && manaTriggered(g, o) ? null : [];
    const extras = {
        ...dear ? {
            dear: true
        } : {},
        ...life ? {
            life
        } : {}
    };
    if (add.eachColor) return add.colorsAmong ? [
        {
            mana: colorsAmong(g, player, add.colorsAmong, o),
            ...extras
        }
    ].filter((m)=>m.mana.length) : null;
    let times = 1;
    if (add.times !== undefined) {__u[353]=1;
        const kind = typeof add.times === 'object' ? add.times.kind : 'number';
        if (!COUNTED.has(kind) || dear || JSON.stringify(add.times).includes('tapped') || (add.options?.length ?? 0) > 1 && !add.allOne) return null;
        times = Math.max(0, amountOf({
            g,
            controller: player,
            source: o,
            events: [],
            targets: [],
            x: 0,
            memo: {}
        }, add.times));
        if (!times) return [];
    }
    const all = (mana)=>Array.from({
            length: times
        }, ()=>mana).flat();
    if (add.anyColor) return anyColorChoices(g, player, add.identity, add, o).map((c)=>({
            mana: all(Array.from({
                length: add.anyColor
            }, ()=>c)),
            choice: c,
            ...extras
        }));
    const options = add.options ?? [];
    return options.flatMap((opt, i)=>{__u[354]=1;
        const mana = manaOption(opt, o);
        return mana?.length ? [
            {
                mana: all(mana),
                ...options.length > 1 ? {
                    choice: i
                } : {},
                ...extras
            }
        ] : [];
    });
}
const LOSES_LIFE = new Set([
    'deal_damage',
    'gain_life',
    'lose_life',
    'skip_untap'
]);
const COUNTED = new Set([
    'number',
    'count',
    'counters',
    'stat',
    'greatest',
    'cards',
    'devotion',
    'distinct_powers',
    'creature_types_among',
    'life',
    'life_this_turn',
    'drawn_this_turn'
]);
const flexibility = (s)=>new Set(s.modes.flatMap((m)=>m.mana)).size;
const toActivation = (s, m)=>({
        object: s.object,
        ability: m.ability,
        ...m.choice !== undefined ? {
            choice: m.choice
        } : {},
        ...m.bonus ? {
            bonus: m.bonus
        } : {}
    });
export function phyrexianLifeOptions(g, player, cost) {__u[355]=1;
    const n = cost.phyrexian.length;
    const ps = g.players[player];
    const most = !ps || playerRule(g, player, 'life_cant_change') || cantLoseLife(g, player) ? 0 : Math.floor(Math.max(0, ps.life) / 2);
    const out = [];
    const kinds = new Map();
    cost.phyrexian.forEach((c, i)=>kinds.set(c.join('/'), [
            ...kinds.get(c.join('/')) ?? [],
            i
        ]));
    const groups = [
        ...kinds.values()
    ];
    const walk = (k, picked)=>{__u[356]=1;
        if (picked.length > most) return;
        if (k === groups.length) {__u[357]=1;
            out.push(picked);
            return;
        }
        for(let m = 0; m <= groups[k].length; m++)walk(k + 1, [
            ...picked,
            ...groups[k].slice(0, m)
        ]);
    };
    if (n) walk(0, []);
    return out.sort((a, b)=>a.length - b.length);
}
export function withPlayerPhyrexian(g, player, cost, purpose = OTHER_PURPOSE) {__u[358]=1;
    let out = cost;
    const convert = (color, n)=>{__u[359]=1;
        const have = out.specific[color] ?? 0;
        const k = Math.min(have, n);
        if (k > 0) out = {
            ...out,
            specific: {
                ...out.specific,
                [color]: have - k
            },
            phyrexian: [
                ...out.phyrexian,
                ...Array.from({
                    length: k
                }, ()=>[
                        color
                    ])
            ]
        };
    };
    if (purpose.kind === 'spell') {__u[360]=1;
        for (const [src, a] of staticsOf(g, 'phyrexian_grant')){__u[361]=1;
            if (src.zone !== 'battlefield' || src.controller !== player) continue;
            const e = a.effect;
            if (matchesFilter(g, purpose.object, e.filter, {
                controller: player,
                source: src,
                anyZone: true
            })) convert(e.color, 1);
        }
    }
    if (playerRule(g, player, 'black_as_phyrexian')) convert('B', out.specific.B ?? 0);
    return out;
}
export function settlePhyrexian(g, player, cost, choice, x, autoTapping, exclude = [], purpose = OTHER_PURPOSE) {__u[362]=1;
    const full = withPlayerPhyrexian(g, player, cost, purpose);
    if (!full.phyrexian.length) return 0;
    let life = [];
    if (choice) {__u[363]=1;
        if (choice.length !== full.phyrexian.length) throw new RulesError(`Say how to pay each of the ${full.phyrexian.length} Phyrexian mana symbols: with mana or 2 life.`);
        life = choice.flatMap((c, i)=>c === 'life' ? [
                i
            ] : []);
    } else {__u[364]=1;
        const payable = (c)=>autoTapping ? planManaOnly(g, player, c, x, exclude, purpose) !== null : (()=>{__u[365]=1;
                const need = shortfall(spendablePool(g, player, purpose), c, x);
                return Boolean(need && !need.specific.length && !need.generic);
            })();
        life = phyrexianLifeOptions(g, player, full).find((opt)=>payable(manaOnly(full, opt))) ?? [];
    }
    Object.assign(cost, manaOnly(full, life));
    return 2 * life.length;
}
export function planAutoTap(g, player, cost, x = 0, exclude = [], purpose = OTHER_PURPOSE) {__u[366]=1;
    const phy = withPlayerPhyrexian(g, player, cost, purpose);
    if (phy.phyrexian.length) {__u[367]=1;
        for (const life of phyrexianLifeOptions(g, player, phy)){__u[368]=1;
            const plan = planManaOnly(g, player, manaOnly(phy, life), x, exclude, purpose);
            if (plan) return plan;
        }
        return null;
    }
    return planManaOnly(g, player, cost, x, exclude, purpose);
}
export function planManaOnly(g, player, cost, x, exclude, purpose) {__u[369]=1;
    const anyColor = asThoughAnyColor(g, player, purpose);
    if (anyColor) cost = anyColorCost(cost, anyColor);
    const out = exclude.filter((id, i)=>exclude.indexOf(id) === i && g.objects[id] && manaAbilities(g, g.objects[id]).length).sort();
    const key = `plan ${player} ${JSON.stringify(cost)} ${x} ${out.join()} ${spendKey(g, player, purpose)}${yesOrNo ? '?' : ''}`;
    return once(g, key, ()=>planFor(g, player, cost, x, out, purpose));
}
const RESTRICTIONS = new WeakMap();
function restrictionsIn(effects) {__u[370]=1;
    let out = RESTRICTIONS.get(effects);
    if (out) return out;
    const found = [];
    const walk = (e)=>{__u[371]=1;
        if (!e || typeof e !== 'object') return;
        for (const [k, v] of Object.entries(e)){__u[372]=1;
            if (k === 'spend') found.push(v);
            else walk(v);
        }
    };
    walk(effects);
    out = found;
    if (Object.isFrozen(effects)) RESTRICTIONS.set(effects, out);
    return out;
}
function spendKey(g, player, purpose) {__u[373]=1;
    const { limits, reveals } = once(g, `spends ${player}`, ()=>{__u[374]=1;
        const limits = (g.players[player]?.restricted ?? []).map((r)=>({
                spend: r.spend,
                source: r.source ? g.objects[r.source.id] ?? null : null
            }));
        let reveals = false;
        const note = (effects, source)=>{__u[375]=1;
            for (const spend of restrictionsIn(effects))limits.push({
                spend,
                source
            });
        };
        for (const id of g.zones.battlefield){__u[376]=1;
            const o = g.objects[id];
            if (o.controller === player) {__u[377]=1;
                for (const ab of manaAbilities(g, o)){__u[378]=1;
                    note(ab.effects, o);
                    if (ab.cost.other?.some((c)=>c.type === 'reveal_from_hand')) reveals = true;
                }
            }
        }
        for (const [o, a] of triggersOf(g, 'tapped_for_mana'))if (o.zone === 'battlefield') note(a.effects, o);
        return {
            limits,
            reveals
        };
    });
    if (!limits.length && !reveals) return '';
    return limits.map((l)=>canSpend(g, player, l.spend, purpose, l.source) ? '1' : '0').join('') + (reveals && purpose.kind === 'spell' ? ` ${purpose.object.id}` : '');
}
let yesOrNo = false;
export const onlyWhether = ()=>yesOrNo;
export function askingWhether(run) {__u[379]=1;
    const was = yesOrNo;
    yesOrNo = true;
    try {__u[380]=1;
        return run();
    } finally{__u[381]=1;
        yesOrNo = was;
    }
}
function planFor(g, player, cost, x, exclude, purpose) {__u[382]=1;
    const skipped = {
        any: false
    };
    const quick = planQuick(g, player, cost, x, exclude, purpose, skipped);
    if (cost.unsupported.length) return quick;
    const extra = addsAsTapped(g, player);
    if (quick ? yesOrNo || !(extra && quick.length > 1) : !(skipped.any || extra)) return quick;
    {__u[383]=1;
        const more = {
            any: false
        };
        const plan = planQuick(g, player, cost, x, exclude, purpose, more, true);
        if (plan || !more.any) {__u[384]=1;
            if (SHADOW) checkPlan(g, player, cost, x, exclude, purpose, plan, extra);
            return plan ?? quick;
        }
    }
    if (!quick && outOfReach(g, player, cost, x, purpose)) {__u[385]=1;
        if (SHADOW && lookingAhead(()=>planByTrying(g, player, cost, x, exclude, purpose, extra))) throw new Error('a cost said to be out of reach can be paid');
        return null;
    }
    const before = SHADOW ? JSON.stringify(g.objects) : '';
    const plan = lookingAhead(()=>planByTrying(g, player, cost, x, exclude, purpose, extra)) ?? quick;
    if (SHADOW && JSON.stringify(g.objects) !== before) throw new Error('trying mana abilities out changed the game itself');
    return plan;
}
function checkPlan(g, player, cost, x, exclude, purpose, plan, extra) {__u[386]=1;
    lookingAhead(()=>{__u[387]=1;
        if (!plan) {__u[388]=1;
            const found = planByTrying(g, player, cost, x, exclude, purpose, extra);
            if (found) throw new Error(`a cost said to be out of reach can be paid: ${JSON.stringify(cost)} with ${found.map((s)=>g.objects[s.object].card).join(', ')}`);
            return;
        }
        const { state, whole } = sandbox(g);
        whole();
        for (const s of plan)runManaAbility(state, player, s.object, s.ability, s.choice, [], s.costs ?? {}, s.bonus ?? []);
        const left = shortfall(spendablePool(state, player, purpose), cost, x);
        if (!left || left.specific.length || left.generic) throw new Error(`a plan falls short: ${JSON.stringify(cost)} with ${plan.map((s)=>g.objects[s.object].card).join(', ')}`);
    });
}
function outOfReach(g, player, cost, x, purpose) {__u[389]=1;
    const most = once(g, `most ${player}`, ()=>{__u[390]=1;
        if (staticsOf(g, 'lands_make_colorless').length) return null;
        const mult = manaMultipliers(g, player);
        const times = mult.any * mult.basicLand;
        const extra = addsAsTapped(g, player);
        const made = {
            all: 0,
            of: new Map()
        };
        for (const id of g.zones.battlefield){__u[391]=1;
            const o = g.objects[id];
            if (o.controller !== player) continue;
            for (const ab of manaAbilities(g, o)){__u[392]=1;
                if (ab.cost.tap && o.tapped) continue;
                for (const e of ab.effects){__u[393]=1;
                    if (PLAIN.has(e.type) && e.type !== 'add_counters') continue;
                    const add = e;
                    if (add.type !== 'add_mana' || add.combination || add.produced) return null;
                    let n = times;
                    if (add.times !== undefined) {__u[394]=1;
                        const by = add.times;
                        if (!STEADY.has(by.kind ?? '') || by.filter?.zone || JSON.stringify(by).includes('tapped')) return null;
                        n *= Math.max(0, amountOf({
                            g,
                            controller: player,
                            source: o,
                            events: [],
                            targets: [],
                            x: 0,
                            memo: {}
                        }, add.times));
                    }
                    const each = add.eachColor ? add.colorsAmong ? [
                        colorsAmong(g, player, add.colorsAmong, o)
                    ] : [] : add.anyColor ? MANA_COLORS.map((c)=>Array.from({
                            length: add.anyColor
                        }, ()=>c)) : (add.options ?? []).map((opt)=>manaOption(opt, o) ?? []);
                    if (!each.length) return null;
                    let ways = each.map((m)=>Array.from({
                            length: n
                        }, ()=>m).flat());
                    if (extra && ab.cost.tap) {__u[395]=1;
                        const more = ways.map((m)=>addedAsTapped(g, o, m)?.map((w)=>[
                                    ...m,
                                    ...w.mana
                                ]));
                        if (more.some((m)=>!m)) return null;
                        ways = more.flatMap((m)=>m);
                    }
                    made.all += Math.max(0, ...ways.map((m)=>m.length));
                    for (const c of MANA_COLORS){__u[396]=1;
                        const k = Math.max(0, ...ways.map((m)=>m.filter((s)=>s === c).length));
                        if (k) made.of.set(c, (made.of.get(c) ?? 0) + k);
                    }
                }
            }
        }
        return made;
    });
    if (!most || cost.hybrid.some((h)=>h.includes('2'))) return false;
    const pool = spendablePool(g, player, purpose);
    const need = shortfall(pool, cost, x);
    if (!need) return false;
    return need.specific.length + need.generic > most.all || MANA_COLORS.some((c)=>(cost.specific[c] ?? 0) - pool[c] > (most.of.get(c) ?? 0));
}
const STEADY = new Set([
    'count',
    'counters',
    'stat',
    'greatest',
    'devotion',
    'distinct_powers',
    'creature_types_among'
]);
const PLAIN = new Set([
    'deal_damage',
    'gain_life',
    'lose_life',
    'skip_untap',
    'add_counters',
    'remove_counters'
]);
function sandbox(g) {__u[397]=1;
    const { cards, objects, ...rest } = g;
    const own = {
        ...objects
    };
    const lent = [];
    for(const id in own){__u[398]=1;
        const o = own[id];
        if (o.zone === 'library' || o.zone === 'hand' || o.zone === 'graveyard' || o.zone === 'exile') lent.push(id);
        else own[id] = cloneState(o);
    }
    const state = {
        ...cloneState(rest),
        cards,
        objects: own
    };
    return {
        state,
        whole: ()=>void lent.splice(0).forEach((id)=>own[id] = cloneState(own[id]))
    };
}
function planQuick(g, player, cost, x, exclude, purpose, skipped, dear = false) {__u[399]=1;
    const need = shortfall(spendablePool(g, player, purpose), cost, x);
    if (!need) return null;
    const { sources, left, most: all } = once(g, `sources ${player} ${exclude.join()} ${spendKey(g, player, purpose)} ${dear}`, ()=>{__u[400]=1;
        const left = {
            any: false
        };
        const sources = manaSources(g, player, exclude, purpose, left, dear);
        return {
            sources,
            left: left.any,
            most: sources.reduce((n, s)=>n + Math.max(...s.modes.map((m)=>m.mana.length)), 0)
        };
    });
    if (left && skipped) skipped.any = true;
    if (need.specific.length + need.generic > all) return null;
    const used = new Set();
    const plan = [];
    let life = 0;
    const use = (s, m)=>{__u[401]=1;
        used.add(s.object);
        plan.push({
            step: toActivation(s, m),
            dear: Boolean(m.dear)
        });
        life += m.life ?? 0;
    };
    const cheap = (s)=>s.modes.some((m)=>!m.dear) ? 0 : 1;
    const cheapFor = (s, c)=>s.modes.some((m)=>!m.dear && m.mana.includes(c)) ? 0 : 1;
    let surplus = 0;
    const counts = new Map();
    for (const c of need.specific)counts.set(c, (counts.get(c) ?? 0) + 1);
    const supply = (c)=>sources.filter((s)=>s.modes.some((m)=>m.mana.includes(c))).length;
    const colors = [
        ...counts.keys()
    ].sort((a, b)=>supply(a) - supply(b));
    for (const color of colors){__u[402]=1;
        while(counts.get(color) > 0){__u[403]=1;
            const source = sources.filter((s)=>!used.has(s.object) && s.modes.some((m)=>m.mana.includes(color))).sort((a, b)=>cheapFor(a, color) - cheapFor(b, color) || flexibility(a) - flexibility(b))[0];
            if (!source) return null;
            const mode = source.modes.filter((m)=>m.mana.includes(color)).sort((a, b)=>Number(a.dear ?? false) - Number(b.dear ?? false) || b.mana.filter((c)=>c === color).length - a.mana.filter((c)=>c === color).length)[0];
            use(source, mode);
            for (const c of mode.mana){__u[404]=1;
                const still = counts.get(c) ?? 0;
                if (still > 0) counts.set(c, still - 1);
                else surplus++;
            }
        }
    }
    let generic = need.generic - surplus;
    const most = (s)=>Math.max(...s.modes.map((m)=>m.mana.length));
    const rest = sources.filter((s)=>!used.has(s.object)).sort((a, b)=>cheap(a) - cheap(b) || most(a) - most(b) || flexibility(a) - flexibility(b));
    let liked = null;
    const like = (m)=>{__u[405]=1;
        if (!liked) {__u[406]=1;
            liked = new Map();
            const held = [
                ...g.zones.hand[player] ?? [],
                ...g.zones.command.filter((id)=>g.objects[id]?.owner === player)
            ];
            for (const id of held)for (const sym of (g.cards[g.objects[id].card]?.faces[0]?.manaCost ?? '').match(/[WUBRGC]/g) ?? [])liked.set(sym, (liked.get(sym) ?? 0) + 1);
        }
        return m.mana.reduce((n, c)=>n + (liked.get(c) ?? 0), 0);
    };
    for (const source of rest){__u[407]=1;
        if (generic <= 0) break;
        const mode = [
            ...source.modes
        ].sort((a, b)=>Number(a.dear ?? false) - Number(b.dear ?? false) || b.mana.length - a.mana.length || (source.modes.length > 1 ? like(b) - like(a) : 0))[0];
        use(source, mode);
        generic -= mode.mana.length;
    }
    if (life >= (g.players[player]?.life ?? 0) && life > 0) {__u[408]=1;
        if (skipped) skipped.any = true;
        return null;
    }
    return generic <= 0 ? plan.sort((a, b)=>Number(a.dear) - Number(b.dear)).map((p)=>p.step) : null;
}
function tries(g, player, exclude, purpose, done, extra = false) {__u[409]=1;
    const out = [];
    for (const id of g.zones.battlefield){__u[410]=1;
        const o = g.objects[id];
        if (o.controller !== player || exclude.includes(id) || activationProhibited(g, player, o, true)) continue;
        manaAbilities(g, o).forEach((ab, ability)=>{__u[411]=1;
            if (done.has(`${id}:${ability}`) || ab.cost.untap || ab.oncePerTurn || ab.maxPerTurn || ab.timing === 'sorcery') return;
            const other = ab.cost.other ?? [];
            const life = other.reduce((n, c)=>n + (c.type === 'pay_life' && typeof c.amount === 'number' ? c.amount : 0), 0);
            const show = other.find((c)=>c.type === 'reveal_from_hand' && c.amount === 'any');
            const shows = show && revealCostCandidates(g, player, o, show).filter((x)=>purpose.kind !== 'spell' || x !== purpose.object.id);
            const plain = (c)=>c.type === 'sacrifice_self' || c.type === 'pay_life' && typeof c.amount === 'number' || c === show && shows.length > 0;
            if (!other.every(plain) || !(ab.cost.tap || other.some((c)=>c.type === 'sacrifice_self'))) return;
            if (life && (g.players[player].life <= life || cantLoseLife(g, player) || playerRule(g, player, 'life_cant_change'))) return;
            if (ab.cost.tap && (o.tapped || !canActivateTapAbilities(g, o))) return;
            if (ab.activateIf && !evalCondition(ab.activateIf, {
                g,
                controller: player,
                source: o,
                events: [],
                targets: [],
                x: 0,
                memo: {}
            })) return;
            const now = effectsNow(g, player, o, ab);
            const add = now.find((e)=>e.type === 'add_mana');
            if (!add || add.combination) return;
            const unspendable = Boolean(add.spend && !canSpend(g, player, add.spend, purpose, o));
            if (unspendable && !(extra && ab.cost.tap && manaTriggered(g, o))) return;
            const options = (add.options ?? []).map((opt)=>manaOption(opt, o));
            const choices = add.anyColor ? anyColorChoices(g, player, add.identity, add, o) : options.length > 1 ? options.flatMap((m, i)=>m ? [
                    i
                ] : []) : [
                undefined
            ];
            if (!choices.length || !add.anyColor && options.length === 1 && !options[0]) return;
            const colors = (choice)=>typeof choice === 'string' ? [
                    choice
                ] : options[choice ?? 0] ?? [];
            out.push({
                object: id,
                ability,
                choices,
                colors,
                ...ab.cost.mana ? {
                    mana: ab.cost.mana
                } : {},
                ...shows ? {
                    shows
                } : {},
                dear: other.length > 0 || now.length > 1,
                ...ab.effects.every((e)=>e.type === 'add_mana' || PLAIN.has(e.type)) ? {} : {
                    wide: true
                },
                ...unspendable ? {
                    onlyForBonus: true
                } : {}
            });
        });
    }
    return out;
}
function nextToTry(g, player, cost, x, exclude, purpose, extra, done, useful) {__u[412]=1;
    const need = shortfall(spendablePool(g, player, purpose), cost, x);
    if (!need) return null;
    if (!need.specific.length && need.generic <= 0) return 'enough';
    const finish = extra ? null : planQuick(g, player, cost, x, exclude, purpose);
    if (finish) return {
        kind: 'finish',
        finish
    };
    const wanted = new Set(need.specific);
    let best = null;
    for (const t of tries(g, player, exclude, purpose, done, extra)){__u[413]=1;
        for (const choice of t.choices){__u[414]=1;
            const made = t.colors(choice);
            const score = (made.some((c)=>wanted.has(c)) ? 100 : 0) + (t.dear ? 0 : 20) + (t.mana ? 0 : 10) + made.filter((c)=>useful.has(c)).length - (t.onlyForBonus ? 1000 : 0);
            if (!best || score > best.score) best = {
                t,
                choice,
                score
            };
        }
    }
    return best && {
        kind: 'try',
        need,
        best
    };
}
function planByTrying(g, player, cost, x, exclude, purpose, extra) {__u[415]=1;
    const useful = new Set([
        ...Object.keys(cost.specific).filter((c)=>(cost.specific[c] ?? 0) > 0),
        ...cost.hybrid.flat(),
        ...cost.phyrexian.flat()
    ]);
    let box = sandbox(g);
    let sim = box.state;
    const events = [];
    const plan = [];
    const done = new Set();
    const run = (step)=>{__u[416]=1;
        try {__u[417]=1;
            runManaAbility(sim, player, step.object, step.ability, step.choice, events, step.costs ?? {}, step.bonus ?? []);
            plan.push(step);
            return true;
        } catch (err) {__u[418]=1;
            if (err instanceof RulesError) return false;
            throw err;
        }
    };
    for(let guard = 0; guard < 200; guard++){__u[419]=1;
        const seen = withStableChars(sim, ()=>nextToTry(sim, player, cost, x, exclude, purpose, extra, done, useful));
        if (seen === null) return null;
        if (seen === 'enough') return plan;
        if (seen.kind === 'finish') return [
            ...plan,
            ...seen.finish
        ];
        const { need, best } = seen;
        const { t, choice } = best;
        done.add(`${t.object}:${t.ability}`);
        const undo = t.onlyForBonus ? {
            box: sandbox(sim),
            events: events.length,
            plan: plan.length,
            missing: need.specific.length + need.generic
        } : null;
        if (t.wide) box.whole();
        if (t.mana) {__u[420]=1;
            const pay = planQuick(sim, player, parseManaCost(t.mana), 0, [
                ...exclude,
                t.object
            ], {
                kind: 'ability',
                source: sim.objects[t.object]
            });
            if (!pay || !pay.every(run)) continue;
        }
        let bonus;
        const tapped = sim.objects[t.object];
        if (extra && manaBonusAsks(sim, tapped)) {__u[421]=1;
            const made = t.colors(choice);
            const still = [
                ...need.specific
            ];
            for (const c of made){__u[422]=1;
                const i = still.indexOf(c);
                if (i >= 0) still.splice(i, 1);
            }
            const options = bonusManaChoices(sim, tapped, made).filter((c)=>typeof c === 'string');
            const pick = options.find((c)=>still.includes(c)) ?? (still.length ? undefined : options.find((c)=>useful.has(c)));
            if (pick) bonus = [
                pick
            ];
        }
        const costs = t.shows ? {
            reveal: t.shows.slice(0, Math.max(1, Math.ceil((need.specific.length + Math.max(0, need.generic)) / Math.max(1, t.colors(choice).length))))
        } : undefined;
        run({
            object: t.object,
            ability: t.ability,
            ...choice !== undefined ? {
                choice
            } : {},
            ...bonus ? {
                bonus
            } : {},
            ...costs ? {
                costs
            } : {}
        });
        if (undo) {__u[423]=1;
            const now = shortfall(spendablePool(sim, player, purpose), cost, x);
            if (!now || now.specific.length + now.generic >= undo.missing) {__u[424]=1;
                box = undo.box;
                sim = box.state;
                events.length = undo.events;
                plan.length = undo.plan;
            }
        }
    }
    return null;
}

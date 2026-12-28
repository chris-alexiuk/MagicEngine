import { CREATURE_TYPES } from './creature-types.js';
import { chars, hasKeyword, hasType, matchesFilter } from './characteristics.js';
import { counterBlocked, lifeLoss, replaceQuantity } from './quantities.js';
import { attach, canAttach, canEnchantPlayer, sacrifice } from './permanents.js';
import { RulesError } from './types.js';
import { copiable, settleExcept, withExceptions } from './copies.js';
import { onEnterBattlefield } from './registry.js';
import { discardCard, faceOf, livePlayers, moveObject, nameOf, zoneList } from './zones.js';
const COLORS = [
    'W',
    'U',
    'B',
    'R',
    'G'
];
export function cardNames(g, kinds = {}) {__u[230]=1;
    const names = new Set();
    for (const def of Object.values(g.cards)){__u[231]=1;
        const face = def.faces[0];
        if (!face || def.layout === 'token' || def.layout === 'emblem') continue;
        if (kinds.notTypes?.some((t)=>face.types.includes(t)) || kinds.types && !kinds.types.some((t)=>face.types.includes(t))) continue;
        names.add(def.faces.length > 1 && (def.layout === 'split' || def.layout === 'adventure') ? def.name : face.name);
    }
    return [
        ...names
    ].sort();
}
export function queueAsEnters(g, o, node) {__u[232]=1;
    if (node.tapped) o.tapped = true;
    (g.asEnters ??= []).push({
        object: o.id,
        zcc: o.zcc,
        node
    });
}
function candidatesFor(g, o, node) {__u[233]=1;
    return zoneList(g, 'hand', o.controller).filter((id)=>matchesFilter(g, g.objects[id], node.filter ?? {}, {
            controller: o.controller,
            source: o
        }));
}
function neverEntered(g, o, events) {__u[234]=1;
    const held = g.heldEvents ?? [];
    const at = held.findIndex((e)=>e.type === 'moved' && e.object === o.id && e.to === 'battlefield');
    const came = at >= 0 ? held[at] : events.find((e)=>e.type === 'moved' && e.object === o.id && e.to === 'battlefield');
    const from = came?.type === 'moved' ? came.from : 'stack';
    if (at >= 0) held.splice(at, 1);
    else if (came) events.splice(events.indexOf(came), 1);
    const n = events.length;
    moveObject(g, o.id, 'graveyard', events);
    for (const e of events.slice(n))if (e.type === 'moved' && e.object === o.id) e.from = from;
}
function enchantAsEnters(g, o, host, player, events) {__u[235]=1;
    if (host && g.objects[host]) attach(g, o, g.objects[host], events);
    else if (player) {__u[236]=1;
        o.attachedToPlayer = player;
        events.push({
            type: 'attached',
            object: o.id,
            to: player,
            player: true
        });
    }
}
export function sizeByHand(g, o) {__u[237]=1;
    if (o.zone !== 'battlefield' || o.faceDown || o.handPT) return null;
    const face = faceOf(g, o);
    if (!face.unparsed.length && !face.manualKeywords?.length) return null;
    if (face.abilities.some((a)=>a.kind === 'static' && a.effect.type === 'as_enters' && a.effect.choice === 'copy')) return null;
    const c = chars(g, o);
    if (c.types.includes('Creature')) return c.toughness <= 0 && !(Number(face.toughness) > 0) ? 'size' : null;
    if (c.types.includes('Planeswalker')) return (o.counters.loyalty ?? 0) <= 0 && !(Number(face.loyalty) > 0) ? 'loyalty' : null;
    return null;
}
function asItself(g, o, node, events) {__u[238]=1;
    if (node.choice === 'copy' && !o.copyOf || node.choice === 'exchange_text') onEnterBattlefield(g, o, events, 'others');
}
export function promptAsEnters(g, events = []) {__u[239]=1;
    while(g.asEnters?.length && !g.pending){__u[240]=1;
        const next = g.asEnters[0];
        const o = g.objects[next.object];
        if (!o || o.zcc !== next.zcc || o.zone !== 'battlefield') {__u[241]=1;
            g.asEnters.shift();
            continue;
        }
        const { node } = next;
        if (node.choice === 'reveal' && node.unlessControl) {__u[242]=1;
            const f = node.unlessControl;
            if (g.zones.battlefield.some((id)=>id !== o.id && g.objects[id].controller === o.controller && matchesFilter(g, g.objects[id], f, {
                    controller: o.controller,
                    source: o
                }))) {__u[243]=1;
                g.asEnters.shift();
                continue;
            }
        }
        const base = {
            kind: 'as_enters',
            player: o.controller,
            object: o.id,
            sourceName: nameOf(g, o),
            choice: node.choice
        };
        switch(node.choice){
            case 'pay_life':__u[244]=1;
                g.pending = {
                    ...base,
                    text: `Pay ${node.amount} life, or ${nameOf(g, o)} enters tapped.`,
                    amount: node.amount ?? 0
                };
                break;
            case 'reveal':__u[245]=1;
                g.pending = {
                    ...base,
                    text: `Reveal a card, or ${nameOf(g, o)} enters tapped.`,
                    candidates: candidatesFor(g, o, node)
                };
                break;
            case 'discard_or_leave':__u[246]=1;
                {__u[247]=1;
                    const candidates = candidatesFor(g, o, node);
                    if (!candidates.length) {__u[248]=1;
                        g.asEnters.shift();
                        neverEntered(g, o, events);
                        continue;
                    }
                    g.pending = {
                        ...base,
                        text: `Discard a card for ${nameOf(g, o)} to enter, or put it into its owner's graveyard.`,
                        candidates
                    };
                    break;
                }
            case 'sacrifice_or_leave':__u[249]=1;
                {__u[250]=1;
                    const n = node.amount ?? 1;
                    const candidates = g.zones.battlefield.filter((id)=>id !== o.id && g.objects[id].controller === o.controller && matchesFilter(g, g.objects[id], node.filter ?? {}, {
                            controller: o.controller,
                            source: o
                        }));
                    if (candidates.length <= n) {__u[251]=1;
                        g.asEnters.shift();
                        if (candidates.length < n) neverEntered(g, o, events);
                        else for (const id of candidates)sacrifice(g, g.objects[id], o.controller, events);
                        continue;
                    }
                    g.pending = {
                        ...base,
                        text: `Sacrifice ${n} for ${nameOf(g, o)} to enter.`,
                        candidates,
                        amount: n
                    };
                    break;
                }
            case 'color':__u[252]=1;
                g.pending = {
                    ...base,
                    text: 'Choose a color.',
                    options: COLORS.filter((c)=>c !== node.except)
                };
                break;
            case 'creature_type':__u[253]=1;
                g.pending = {
                    ...base,
                    text: 'Choose a creature type.',
                    options: [
                        ...CREATURE_TYPES
                    ]
                };
                break;
            case 'player':__u[254]=1;
                g.pending = {
                    ...base,
                    text: node.opponent ? 'Choose an opponent.' : 'Choose a player.',
                    options: livePlayers(g).filter((p)=>!node.opponent || p !== o.controller)
                };
                break;
            case 'number':__u[255]=1;
                g.pending = {
                    ...base,
                    text: 'Choose a number.',
                    options: [
                        ...node.options ?? []
                    ]
                };
                break;
            case 'land_type':__u[256]=1;
                g.pending = {
                    ...base,
                    text: 'Choose a basic land type.',
                    options: [
                        'Plains',
                        'Island',
                        'Swamp',
                        'Mountain',
                        'Forest'
                    ]
                };
                break;
            case 'counter_kind':__u[257]=1;
                g.pending = {
                    ...base,
                    text: `Choose the counter ${nameOf(g, o)} enters with: ${(node.options ?? []).join(' or ')}.`,
                    options: [
                        ...node.options ?? []
                    ]
                };
                break;
            case 'word':__u[258]=1;
                g.pending = {
                    ...base,
                    text: `Choose ${(node.options ?? []).join(' or ')}.`,
                    options: [
                        ...node.options ?? []
                    ]
                };
                break;
            case 'card_type':__u[259]=1;
                g.pending = {
                    ...base,
                    text: 'Choose a card type.',
                    options: node.options ?? [
                        'Artifact',
                        'Battle',
                        'Creature',
                        'Enchantment',
                        'Instant',
                        'Kindred',
                        'Land',
                        'Planeswalker',
                        'Sorcery'
                    ]
                };
                break;
            case 'card_name':__u[260]=1;
                {__u[261]=1;
                    g.pending = {
                        ...base,
                        text: 'Choose a card name.',
                        options: cardNames(g, node.filter)
                    };
                    break;
                }
            case 'devour':__u[262]=1;
                {__u[263]=1;
                    const candidates = g.zones.battlefield.filter((id)=>id !== o.id && g.objects[id].controller === o.controller && hasType(g, g.objects[id], 'Creature'));
                    if (!candidates.length) {__u[264]=1;
                        g.asEnters.shift();
                        continue;
                    }
                    g.pending = {
                        ...base,
                        text: `Sacrifice any number of creatures as ${nameOf(g, o)} enters (devour ${node.amount}).`,
                        candidates
                    };
                    break;
                }
            case 'counter':__u[265]=1;
                g.pending = {
                    ...base,
                    text: node.elseHaste ? `Have ${nameOf(g, o)} enter with an additional +1/+1 counter? If not, it gains haste.` : `Have ${nameOf(g, o)} enter with an additional +1/+1 counter?`
                };
                break;
            case 'read_ahead':__u[266]=1;
                g.pending = {
                    ...base,
                    text: `Choose a chapter for ${nameOf(g, o)} to start on (read ahead).`,
                    options: Array.from({
                        length: node.amount ?? 1
                    }, (_, i)=>String(i + 1))
                };
                break;
            case 'tribute':__u[267]=1;
                {__u[268]=1;
                    const opponents = livePlayers(g).filter((p)=>p !== o.controller);
                    if (!opponents.length) {__u[269]=1;
                        o.tributePaid = false;
                        g.asEnters.shift();
                        continue;
                    }
                    if (!next.opponent && opponents.length === 1) next.opponent = opponents[0];
                    if (!next.opponent) g.pending = {
                        ...base,
                        text: `Choose an opponent to decide ${nameOf(g, o)}'s tribute.`,
                        options: opponents
                    };
                    else g.pending = {
                        ...base,
                        player: next.opponent,
                        text: `Put ${node.amount ?? 1} +1/+1 counters on ${nameOf(g, o)} (tribute)? If you don't, its "tribute wasn't paid" ability applies.`,
                        amount: node.amount ?? 1
                    };
                    break;
                }
            case 'enchant':__u[270]=1;
                {__u[271]=1;
                    const hosts = (next.hosts ?? []).filter((r)=>g.objects[r.id]?.zcc === r.zcc && canAttach(g, o, g.objects[r.id])).map((r)=>r.id);
                    const players = (next.players ?? []).filter((p)=>canEnchantPlayer(g, o, p));
                    if (o.attachedTo || o.attachedToPlayer || !faceOf(g, o).subtypes.includes('Aura') || hosts.length + players.length <= 1) {__u[272]=1;
                        g.asEnters.shift();
                        if (!o.attachedTo && !o.attachedToPlayer) enchantAsEnters(g, o, hosts[0], players[0], events);
                        continue;
                    }
                    g.pending = {
                        ...base,
                        text: `Choose what ${nameOf(g, o)} enchants.`,
                        ...hosts.length ? {
                            candidates: hosts
                        } : {
                            options: players
                        }
                    };
                    break;
                }
            case 'size':__u[273]=1;
            case 'loyalty':__u[274]=1;
                {__u[275]=1;
                    if (sizeByHand(g, o) !== node.choice) {__u[276]=1;
                        delete o.unsized;
                        g.asEnters.shift();
                        continue;
                    }
                    const face = faceOf(g, o);
                    const lines = [
                        ...face.unparsed,
                        ...face.manualKeywords ?? []
                    ];
                    const text = node.choice === 'size' ? `The engine can't read the line that gives ${nameOf(g, o)} its power and toughness. Set them as its text says, with any +1/+1 counters it enters with.` : `The engine can't read the line that gives ${nameOf(g, o)} its loyalty. Set the loyalty it enters with.`;
                    g.pending = {
                        ...base,
                        text,
                        lines
                    };
                    break;
                }
            case 'copy':__u[277]=1;
                {__u[278]=1;
                    const pool = node.filter?.zone === 'graveyard' ? Object.values(g.zones.graveyard).flat() : g.zones.battlefield;
                    const candidates = pool.filter((id)=>id !== o.id && matchesFilter(g, g.objects[id], node.filter ?? {}, {
                            controller: o.controller,
                            source: o
                        }));
                    if (!candidates.length) {__u[279]=1;
                        g.asEnters.shift();
                        asItself(g, o, node, events);
                        continue;
                    }
                    const byHand = node.copyByHand?.length ? ` The engine can't run this part of it, which is yours to do by hand: ${node.copyByHand.join(' ')}` : '';
                    g.pending = {
                        ...base,
                        text: `Choose what ${nameOf(g, o)} enters as a copy of, or nothing.${byHand}`,
                        candidates
                    };
                    break;
                }
            case 'exchange_text':__u[280]=1;
                {__u[281]=1;
                    const candidates = g.zones.battlefield.filter((id)=>id !== o.id && matchesFilter(g, g.objects[id], node.filter ?? {}, {
                            controller: o.controller,
                            source: o
                        }));
                    if (!candidates.length) {__u[282]=1;
                        g.asEnters.shift();
                        asItself(g, o, node, events);
                        continue;
                    }
                    g.pending = {
                        ...base,
                        text: `Choose whose text box ${nameOf(g, o)} exchanges its own for, or nothing.`,
                        candidates
                    };
                    break;
                }
        default:__u[283]=1;}
    }
    return Boolean(g.pending);
}
export function answerAsEnters(g, player, answer, events) {__u[284]=1;
    const p = g.pending;
    const next = g.asEnters?.[0];
    const o = g.objects[p.object];
    if (!next) throw new RulesError('Nothing is entering.');
    const whole = (n)=>typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 9999;
    switch(p.choice){
        case 'size':__u[285]=1;
            {__u[286]=1;
                const size = answer.size;
                if (!size || !whole(size.power) || !whole(size.toughness) || !whole(size.counters ?? 0)) throw new RulesError('Set its power and toughness (whole numbers).');
                o.handPT = {
                    power: size.power,
                    toughness: size.toughness
                };
                if (size.counters) {__u[287]=1;
                    o.counters['+1/+1'] = (o.counters['+1/+1'] ?? 0) + size.counters;
                    events.push({
                        type: 'counters',
                        object: o.id,
                        counter: '+1/+1',
                        delta: size.counters,
                        by: player
                    });
                }
                delete o.unsized;
                break;
            }
        case 'loyalty':__u[288]=1;
            {__u[289]=1;
                if (!whole(answer.loyalty)) throw new RulesError('Set the loyalty it enters with (a whole number).');
                o.counters.loyalty = answer.loyalty;
                if (answer.loyalty) events.push({
                    type: 'counters',
                    object: o.id,
                    counter: 'loyalty',
                    delta: answer.loyalty,
                    by: player
                });
                delete o.unsized;
                break;
            }
        case 'pay_life':__u[290]=1;
            {__u[291]=1;
                const amount = p.amount ?? 0;
                if (answer.pay) {__u[292]=1;
                    const ps = g.players[player];
                    if (amount > 0 && ps.life < amount) throw new RulesError(`You don’t have ${amount} life to pay.`);
                    const lost = lifeLoss(g, player, amount);
                    ps.life -= lost;
                    events.push({
                        type: 'life',
                        player,
                        delta: -lost,
                        life: ps.life
                    });
                } else o.tapped = true;
                break;
            }
        case 'devour':__u[293]=1;
            {__u[294]=1;
                const chosen = answer.sacrifice ?? [];
                if (new Set(chosen).size !== chosen.length || !chosen.every((id)=>p.candidates?.includes(id))) throw new RulesError('Choose creatures you control to sacrifice.');
                for (const id of chosen)sacrifice(g, g.objects[id], player, events);
                o.devoured = chosen.length;
                const n = Number(next.node.amount ?? 1) * chosen.length;
                if (n > 0 && !counterBlocked(g, o, '+1/+1')) o.counters['+1/+1'] = (o.counters['+1/+1'] ?? 0) + n;
                break;
            }
        case 'counter':__u[295]=1;
            {__u[296]=1;
                if (answer.pay && !counterBlocked(g, o, '+1/+1')) o.counters['+1/+1'] = (o.counters['+1/+1'] ?? 0) + 1;
                else if (next.node.elseHaste) {__u[297]=1;
                    g.effects.push({
                        id: `e${g.nextId++}`,
                        timestamp: ++g.clock,
                        source: {
                            id: o.id,
                            zcc: o.zcc
                        },
                        controller: o.controller,
                        objects: [
                            {
                                id: o.id,
                                zcc: o.zcc
                            }
                        ],
                        keywords: [
                            {
                                id: 'haste'
                            }
                        ],
                        until: 'game'
                    });
                }
                break;
            }
        case 'sacrifice_or_leave':__u[298]=1;
            {__u[299]=1;
                const chosen = answer.sacrifice ?? [];
                if (new Set(chosen).size !== chosen.length || chosen.length !== (p.amount ?? 1) || !chosen.every((id)=>p.candidates?.includes(id))) throw new RulesError(`Choose ${p.amount ?? 1} of the permanents that qualify to sacrifice.`);
                for (const id of chosen)sacrifice(g, g.objects[id], player, events);
                break;
            }
        case 'discard_or_leave':__u[300]=1;
            {__u[301]=1;
                if (answer.reveal) {__u[302]=1;
                    if (!p.candidates?.includes(answer.reveal) || g.objects[answer.reveal]?.zone !== 'hand') throw new RulesError('Discard one of the cards that qualify.');
                    discardCard(g, answer.reveal, events);
                } else neverEntered(g, o, events);
                break;
            }
        case 'reveal':__u[303]=1;
            {__u[304]=1;
                if (answer.reveal) {__u[305]=1;
                    if (!p.candidates?.includes(answer.reveal)) throw new RulesError('Reveal one of the cards that qualify.');
                    events.push({
                        type: 'revealed',
                        player,
                        objects: [
                            answer.reveal
                        ]
                    });
                } else o.tapped = true;
                break;
            }
        case 'exchange_text':__u[306]=1;
            {__u[307]=1;
                if (!answer.copy) {__u[308]=1;
                    asItself(g, o, next.node, events);
                    break;
                }
                if (!p.candidates?.includes(answer.copy)) throw new RulesError('Choose one of those creatures.');
                const other = g.objects[answer.copy];
                const box = (x)=>x.faceDown ? null : x.textBox !== undefined ? x.textBox : copiable(x);
                [o.textBox, other.textBox] = [
                    box(other),
                    box(o)
                ];
                g.clock++;
                onEnterBattlefield(g, o, events);
                break;
            }
        case 'copy':__u[309]=1;
            {__u[310]=1;
                if (answer.copy) {__u[311]=1;
                    if (!p.candidates?.includes(answer.copy)) throw new RulesError('Choose one of the permanents it can copy.');
                    const original = g.objects[answer.copy];
                    const own = next.node.copyExcept?.keepOtherAbilities ? (({ keepOtherAbilities: _k, ...rest })=>({
                            ...rest,
                            abilities: [
                                ...rest.abilities ?? [],
                                ...faceOf(g, o).abilities.filter((a)=>!(a.kind === 'static' && a.effect.type === 'as_enters'))
                            ]
                        }))(next.node.copyExcept) : next.node.copyExcept;
                    const settled = settleExcept(own, (k)=>original.zone === 'battlefield' ? hasKeyword(g, original, k) : faceOf(g, original).keywords.some((q)=>q.id === k));
                    const except = next.node.copyByHand?.length ? {
                        ...settled,
                        byHand: next.node.copyByHand
                    } : settled;
                    o.copyOf = withExceptions(g, copiable(original), except);
                    events.push({
                        type: 'became_copy',
                        object: o.id,
                        of: original.id
                    });
                    if (next.node.copyTapped) o.tapped = true;
                    if (next.node.copyUntil === 'eot') (o.copyRevert ??= []).push(null);
                    const copied = faceOf(g, o);
                    if (copied.loyalty !== undefined && /^\d+$/.test(copied.loyalty) && !o.counters.loyalty) o.counters.loyalty = Number(copied.loyalty);
                    if (copied.defense !== undefined && /^\d+$/.test(copied.defense) && !o.counters.defense) o.counters.defense = Number(copied.defense);
                    onEnterBattlefield(g, o, events);
                    for (const w of next.node.copyExcept?.entersWith ?? []){__u[312]=1;
                        if (w.ifType && !chars(g, o).types.includes(w.ifType)) continue;
                        if (w.ifControlled && original.controller !== o.controller) continue;
                        const amount = w.amount === 'X' ? o.x ?? 0 : w.amount;
                        const n = replaceQuantity(g, 'counters', amount, {
                            player: o.controller,
                            object: o,
                            counter: w.counter
                        });
                        if (n > 0) o.counters[w.counter] = (o.counters[w.counter] ?? 0) + n;
                    }
                } else asItself(g, o, next.node, events);
                break;
            }
        case 'enchant':__u[313]=1;
            {__u[314]=1;
                if (p.candidates ? !answer.attach || !p.candidates.includes(answer.attach) : !answer.choice || !p.options?.includes(answer.choice)) throw new RulesError(`Choose what ${nameOf(g, o)} enchants.`);
                enchantAsEnters(g, o, p.candidates ? answer.attach : undefined, p.candidates ? undefined : answer.choice, events);
                break;
            }
        case 'tribute':__u[315]=1;
            {__u[316]=1;
                if (!next.opponent) {__u[317]=1;
                    if (!answer.choice || !p.options?.includes(answer.choice)) throw new RulesError('Choose one of your opponents.');
                    next.opponent = answer.choice;
                    g.pending = null;
                    return;
                }
                const n = p.amount ?? 1;
                o.tributePaid = Boolean(answer.pay);
                if (answer.pay) {__u[318]=1;
                    const k = counterBlocked(g, o, '+1/+1') ? 0 : replaceQuantity(g, 'counters', n, {
                        player,
                        object: o,
                        counter: '+1/+1'
                    });
                    if (k > 0) {__u[319]=1;
                        o.counters['+1/+1'] = (o.counters['+1/+1'] ?? 0) + k;
                        events.push({
                            type: 'counters',
                            object: o.id,
                            counter: '+1/+1',
                            delta: k,
                            by: player
                        });
                    }
                }
                break;
            }
        case 'counter_kind':__u[320]=1;
            {__u[321]=1;
                const counter = answer.choice;
                if (!counter || !p.options?.includes(counter)) throw new RulesError(`Choose ${p.options?.join(' or ')}.`);
                const k = counterBlocked(g, o, counter) ? 0 : replaceQuantity(g, 'counters', 1, {
                    player,
                    object: o,
                    counter
                });
                if (k > 0) {__u[322]=1;
                    o.counters[counter] = (o.counters[counter] ?? 0) + k;
                    events.push({
                        type: 'counters',
                        object: o.id,
                        counter,
                        delta: k,
                        by: player
                    });
                }
                break;
            }
        case 'read_ahead':__u[323]=1;
            {__u[324]=1;
                const n = Number(answer.choice);
                if (!p.options?.includes(String(answer.choice))) throw new RulesError(`Choose a chapter from 1 to ${p.options?.length}.`);
                o.counters.lore = (o.counters.lore ?? 0) + n;
                events.push({
                    type: 'counters',
                    object: o.id,
                    counter: 'lore',
                    delta: n
                });
                break;
            }
        case 'color':__u[325]=1;
        case 'creature_type':__u[326]=1;
        case 'card_type':__u[327]=1;
        case 'player':__u[328]=1;
        case 'word':__u[329]=1;
        case 'land_type':__u[330]=1;
        case 'number':__u[331]=1;
        case 'card_name':__u[332]=1;
            {__u[333]=1;
                const choice = answer.choice;
                if (!choice || !p.options?.includes(choice)) throw new RulesError(`Choose one of: ${p.options?.slice(0, 6).join(', ')}…`);
                o.chosen = {
                    ...o.chosen,
                    ...p.choice === 'color' ? {
                        color: choice
                    } : p.choice === 'card_name' ? {
                        cardName: choice
                    } : p.choice === 'card_type' ? {
                        cardType: choice
                    } : p.choice === 'player' ? {
                        player: choice
                    } : p.choice === 'word' ? {
                        word: choice
                    } : p.choice === 'land_type' ? {
                        landType: choice
                    } : p.choice === 'number' ? {
                        number: Number(choice)
                    } : {
                        creatureType: choice
                    }
                };
                events.push({
                    type: 'chosen',
                    object: o.id,
                    choice
                });
                const then = next.node.thenCounters;
                if (then) {__u[334]=1;
                    const counted = g.zones.battlefield.filter((id)=>id !== o.id && matchesFilter(g, g.objects[id], then.filter, {
                            controller: o.controller,
                            source: o
                        })).length;
                    const n = replaceQuantity(g, 'counters', counted, {
                        player: o.controller,
                        object: o,
                        counter: then.counter
                    });
                    if (n > 0) {__u[335]=1;
                        o.counters[then.counter] = (o.counters[then.counter] ?? 0) + n;
                        events.push({
                            type: 'counters',
                            object: o.id,
                            counter: then.counter,
                            delta: n,
                            by: o.controller
                        });
                    }
                }
                break;
            }
    default:__u[336]=1;}
    g.asEnters.splice(g.asEnters.indexOf(next), 1);
    g.pending = null;
}
export function copyChoicePending(g) {__u[337]=1;
    return Boolean(g.asEnters?.some((e)=>(e.node.choice === 'copy' || e.node.choice === 'exchange_text' || e.node.choice === 'read_ahead' || e.node.choice === 'discard_or_leave' || e.node.choice === 'sacrifice_or_leave' || e.node.choice === 'tribute' || e.node.choice === 'counter_kind') && g.objects[e.object]?.zcc === e.zcc && g.objects[e.object]?.zone === 'battlefield'));
}

import { attackOf, chars, chosenFor, creatureTypesOf, matchesFilter, power, toughness } from './characteristics.js';
import { amountOf, bindFilter, howCast, refAsLast, refObjects, refPlayers } from './resolve.js';
import { faceOf, livePlayers, manaValueOf, meldPartners, nameOf, notePlusCounters, pairedPartner, zoneList } from './zones.js';
import { isRingBearer } from './ring.js';
import { attackers, attacksMade, castMatches, casts, combatHits, countHappened, crimes, damageDealt, descended, discards, lifeChanged, loyaltyActivated, otherCasts, searchedOwn } from './history.js';
export const CONDITION_TYPES = [
    'greatest_power',
    'kicked',
    'cast_by_you',
    'self_tapped',
    'your_turn',
    'count',
    'life',
    'hand',
    'top_card',
    'graveyard',
    'this_turn',
    'happened',
    'spells_last_turn',
    'counters',
    'is',
    'has_attached',
    'monstrous',
    'harnessed',
    'and',
    'opponents',
    'monarch',
    'class_level',
    'paid',
    'arrived_since_upkeep',
    'renowned',
    'day_night',
    'saddled',
    'max_speed',
    'solved',
    'paired',
    'has_designation',
    'compare_stats',
    'won_flip',
    'before_attackers',
    'step',
    'prepared',
    'won_clash',
    'ring_bearer',
    'chose_other_ring_bearer',
    'completed_dungeon',
    'initiative',
    'poison',
    'different_powers',
    'total_power',
    'entered_this_turn',
    'or',
    'amount',
    'combat_damage_by',
    'discarded_this_turn',
    'votes',
    'opponent_has_more',
    'attacked_with',
    'was_type',
    'was_attacking',
    'had_keyword',
    'not',
    'early_turn',
    'distinct_names',
    'unique_name',
    'greatest_mv',
    'first_combat',
    'cast_in_main_phase',
    'cast_off_sorcery_timing',
    'chosen_word',
    'most_of',
    'lki_was',
    'cast_named_before',
    'same_name',
    'ability_resolutions',
    'attacking_you',
    'controlled_it',
    'spent_colors',
    'attack_power',
    'activated_times',
    'tribute_paid',
    'meld_pair',
    'most_common_color',
    'controlled_at_cast',
    'kicked_with'
];
export function newTurnLog() {__u[856]=1;
    return {
        drawn: {}
    };
}
export const loggedUpTo = new WeakMap();
export const unrecorded = (events)=>events.slice(loggedUpTo.get(events) ?? 0);
export function logTurnEvents(g, events) {__u[857]=1;
    const log = g.turnLog;
    for (const e of events){__u[858]=1;
        switch(e.type){
            case 'moved':__u[859]=1;
                {__u[860]=1;
                    if (e.to === 'battlefield') {__u[861]=1;
                        const o = g.objects[e.object];
                        if (o) ((log.entered ??= {})[o.controller] ??= []).push(o.id);
                        if (o) recordEnteredAs(g, log, o);
                    }
                    break;
                }
            case 'created':__u[862]=1;
                {__u[863]=1;
                    const o = g.objects[e.object];
                    if (o) ((log.entered ??= {})[o.controller] ??= []).push(o.id);
                    if (o) recordEnteredAs(g, log, o);
                    break;
                }
            case 'became_target':__u[864]=1;
                {__u[865]=1;
                    const by = (log.targeted ??= {})[e.object] ??= [];
                    if (!by.includes(e.controller)) {__u[866]=1;
                        by.push(e.controller);
                        e.first = true;
                    }
                    break;
                }
            case 'counters':__u[867]=1;
                {__u[868]=1;
                    const o = g.objects[e.object];
                    if (o && e.delta > 0) (log.firstCounters ??= {})[`${o.id}:${o.zcc}`] ??= e;
                    if (o && e.delta > 0 && e.counter === '+1/+1' && o.zone === 'battlefield') notePlusCounters(g, o, e.by ?? o.controller);
                    break;
                }
            case 'cast':__u[869]=1;
                {__u[870]=1;
                    const o = g.objects[e.object];
                    if (o) ((g.castNames ??= {})[e.player] ??= []).push(nameOf(g, o));
                    break;
                }
        default:__u[871]=1;}
    }
}
const cmp = (v, c)=>(c.min === undefined || v >= Number(c.min)) && (c.max === undefined || v <= Number(c.max)) && (c.op === undefined || (c.op === 'ge' ? v >= Number(c.n) : c.op === 'le' ? v <= Number(c.n) : c.op === 'gt' ? v > Number(c.n) : c.op === 'lt' ? v < Number(c.n) : v === Number(c.n)));
export function evalCondition(cond, ctx) {__u[872]=1;
    const { g, controller } = ctx;
    const source = ctx.source;
    const asLeft = (of)=>of?.ref === 'self' || of?.ref === 'trigger_object' || of?.ref === 'attached' || of?.ref === 'chosen_object' ? refAsLast(ctx, of) : null;
    switch(cond.type){
        case 'kicked':__u[873]=1;
            return Boolean(howCast(ctx)?.kicked);
        case 'kicked_with':__u[874]=1;
            return Boolean(howCast(ctx)?.kickedWith?.includes(String(cond.cost)));
        case 'most_of':__u[875]=1;
            {__u[876]=1;
                const [p] = refPlayers(ctx, cond.of);
                if (!p) return false;
                const value = (q)=>cond.what === 'hand' ? zoneList(g, 'hand', q).length : cond.what === 'lands' ? g.zones.battlefield.filter((id)=>g.objects[id].controller === q && chars(g, g.objects[id]).types.includes('Land')).length : g.players[q].life;
                const v = value(p);
                return livePlayers(g).filter((q)=>q !== p).every((q)=>v > value(q));
            }
        case 'chosen_word':__u[877]=1;
            return chosenFor(g, source)?.word === cond.word;
        case 'cast_off_sorcery_timing':__u[878]=1;
        case 'cast_in_main_phase':__u[879]=1;
            {__u[880]=1;
                const how = howCast(ctx);
                return Boolean((cond.type === 'cast_in_main_phase' ? how?.mainPhase : how?.offSorceryTiming) && !how.copy && how.by === controller);
            }
        case 'arrived_since_upkeep':__u[881]=1;
            {__u[882]=1;
                const upkeeps = g.players[controller]?.upkeeps ?? [];
                const previous = upkeeps.length >= 2 ? upkeeps[upkeeps.length - 2] : -1;
                return Boolean(source && source.zone === 'battlefield' && (source.arrived ?? source.timestamp) > previous);
            }
        case 'completed_dungeon':__u[883]=1;
            {__u[884]=1;
                const done = g.players[controller]?.completed ?? [];
                return (cond.name ? done.includes(String(cond.name)) : done.length > 0) !== Boolean(cond.not);
            }
        case 'initiative':__u[885]=1;
            return g.initiative === controller !== Boolean(cond.not);
        case 'ring_bearer':__u[886]=1;
            {__u[887]=1;
                const yes = cond.any ? g.zones.battlefield.some((id)=>g.objects[id].controller === controller && isRingBearer(g.objects[id])) : Boolean(source && isRingBearer(source) && source.controller === controller);
                return yes !== Boolean(cond.not);
            }
        case 'chose_other_ring_bearer':__u[888]=1;
            return Boolean(ctx.trigger?.object && ctx.trigger.object.id !== source?.id);
        case 'won_clash':__u[889]=1;
            return Boolean(ctx.resolution?.clashWon) !== Boolean(cond.not);
        case 'won_flip':__u[890]=1;
            return cond.not ? ctx.resolution?.flipWon === false : ctx.resolution?.flipWon === true;
        case 'before_attackers':__u[891]=1;
            return g.active === controller && [
                'untap',
                'upkeep',
                'draw',
                'main1',
                'beginning_of_combat'
            ].includes(g.step) && !g.combat?.attackersDeclared;
        case 'step':__u[892]=1;
            {__u[893]=1;
                if (cond.yours && g.active !== controller) return false;
                if (cond.combat) return [
                    'beginning_of_combat',
                    'declare_attackers',
                    'declare_blockers',
                    'combat_damage',
                    'end_of_combat'
                ].includes(g.step);
                if (cond.main) return g.step === 'main1' || g.step === 'main2';
                return g.step === cond.step;
            }
        case 'max_speed':__u[894]=1;
            return (g.players[controller]?.speed ?? 0) >= 4 !== Boolean(cond.not);
        case 'has_designation':__u[895]=1;
            return Boolean(g.players[controller]?.designations?.[String(cond.name)]);
        case 'lki_was':__u[896]=1;
            {__u[897]=1;
                const what = cond.what;
                const list = ctx.resolution?.entry.costLKI?.[what] ?? ctx.resolution?.lkiThisWay?.[what] ?? ctx.trigger?.lkiThisWay?.[what] ?? [];
                if (!list.length) return false;
                const f = cond.filter;
                const fits = (s)=>(!f.types || f.types.some((t)=>s.types?.includes(t))) && (!f.allTypes || f.allTypes.every((t)=>s.types?.includes(t))) && (!f.notTypes || !f.notTypes.some((t)=>s.types?.includes(t))) && (!f.subtypes || f.subtypes.some((t)=>s.subtypes?.includes(t))) && (!f.notSubtypes || !f.notSubtypes.some((t)=>s.subtypes?.includes(t))) && (!f.supertypes || f.supertypes.every((t)=>s.supertypes?.includes(t))) && (!f.notSupertypes || !f.notSupertypes.some((t)=>s.supertypes?.includes(t))) && (!f.colors || f.colors.some((c)=>s.colors?.includes(c))) && (!f.notColors || !f.notColors.some((c)=>s.colors?.includes(c))) && (!f.colorless || !(s.colors?.length ?? 0)) && (!f.multicolored || (s.colors?.length ?? 0) > 1);
                return list.some(fits) !== Boolean(cond.not);
            }
        case 'cast_named_before':__u[898]=1;
            {__u[899]=1;
                const name = source ? nameOf(g, source) : '';
                return (g.castNames?.[controller] ?? []).filter((n)=>n === name).length >= 2;
            }
        case 'had_keyword':__u[900]=1;
            {__u[901]=1;
                const r = ctx.trigger?.object;
                const last = r ? g.lastKnown?.[r.id] : undefined;
                return Boolean(last && (last.zcc === r.zcc || last.zcc === r.zcc - 1) && last.keywords?.includes(String(cond.keyword)));
            }
        case 'was_attacking':__u[902]=1;
            {__u[903]=1;
                const t0 = cond.of?.ref === 'target' ? ctx.targets?.[cond.of.index]?.[0] : undefined;
                if (cond.of && t0?.kind !== 'object') return false;
                const r = t0?.kind === 'object' ? {
                    id: t0.id,
                    zcc: t0.zcc
                } : ctx.trigger?.object;
                const a = r ? cond.blocking ? g.combat?.blockers[r.id] : g.combat?.attackers[r.id] : undefined;
                const last = r ? g.lastKnown?.[r.id] : undefined;
                const zcc = t0 ? r?.zcc : r && last && (last.zcc === r.zcc || last.zcc === r.zcc - 1) ? last.zcc : r?.zcc;
                return Boolean(a && a.zcc === zcc);
            }
        case 'was_type':__u[904]=1;
            {__u[905]=1;
                const ofTarget = cond.of?.ref === 'target' ? ctx.targets?.[cond.of.index]?.[0] : undefined;
                if (cond.of) {__u[906]=1;
                    if (!ofTarget || ofTarget.kind !== 'object') return false;
                    const now = g.objects[ofTarget.id];
                    const lk = g.lastKnown?.[ofTarget.id];
                    const was = now && now.zcc === ofTarget.zcc && now.zone === 'battlefield' ? chars(g, now) : lk && lk.zcc === ofTarget.zcc ? {
                        types: lk.types ?? [],
                        subtypes: lk.subtypes ?? [],
                        supertypes: lk.supertypes ?? [],
                        colors: lk.colors ?? []
                    } : null;
                    if (!was) return false;
                    if (typeof cond.counter === 'string') {__u[907]=1;
                        const counters = now && now.zcc === ofTarget.zcc && now.zone === 'battlefield' ? now.counters : lk?.counters ?? {};
                        return (counters[cond.counter] ?? 0) > 0;
                    }
                    if (Array.isArray(cond.colors)) return cond.colors.some((c)=>was.colors.includes(c));
                    if (cond.subtype && !was.subtypes.includes(String(cond.subtype))) return false;
                    if (cond.cardType && !was.types.includes(String(cond.cardType))) return false;
                    if (cond.supertype && was.supertypes.includes(String(cond.supertype)) === Boolean(cond.notSupertype)) return false;
                    return Boolean(cond.subtype || cond.cardType || cond.supertype);
                }
                const r = ctx.trigger?.object;
                const last = r ? g.lastKnown?.[r.id] : undefined;
                if (!last || !(last.zcc === r.zcc || last.zcc === r.zcc - 1)) return false;
                if (cond.attachment) return cond.attachment === 'Aura' ? Boolean(last.enchanted) : cond.attachment === 'Equipment' ? Boolean(last.equipped) : Boolean(last.enchanted || last.equipped);
                return Boolean(cond.subtype ? last.subtypes?.includes(String(cond.subtype)) : last.types?.includes(String(cond.cardType)));
            }
        case 'attacking_you':__u[908]=1;
            {__u[909]=1;
                const n = Object.values(g.combat?.attackers ?? {}).filter((a)=>a.target.kind === 'player' && a.target.player === controller).length;
                return cmp(n, cond);
            }
        case 'attacked_with':__u[910]=1;
            {__u[911]=1;
                if (cond.withSelf) {__u[912]=1;
                    const declared = g.combat?.declared ?? [];
                    const self = source && declared.some((d)=>d.id === source.id && d.zcc === (ctx.sourceZcc ?? source.zcc));
                    return Boolean(self) && declared.filter((d)=>d.id !== source.id).length >= Number(cond.n ?? 1);
                }
                const kind = cond.subtype ? String(cond.subtype) : undefined;
                const with_ = attackers(attacksMade(g, false, unrecorded(ctx.events))).filter((a)=>(cond.anyone || a.by === controller) && (!kind || Boolean(a.was?.subtypes.includes(kind))));
                return with_.length >= Number(cond.n ?? 1);
            }
        case 'opponent_has_more':__u[913]=1;
            {__u[914]=1;
                const count = (p)=>g.zones.battlefield.filter((id)=>g.objects[id].controller === p && matchesFilter(g, g.objects[id], cond.filter, {
                            controller: p,
                            source: source ?? null
                        })).length;
                const mine = count(controller);
                const others = cond.player ? refPlayers(ctx, cond.player) : livePlayers(g);
                if (cond.youMore) return others.some((p)=>p !== controller && mine > count(p));
                return others.some((p)=>p !== controller && count(p) >= mine + Number(cond.by ?? 1));
            }
        case 'votes':__u[915]=1;
            {__u[916]=1;
                const tally = ctx.resolution?.votes ?? {};
                const mine = tally[String(cond.option)] ?? 0;
                const others = Object.entries(tally).filter(([k])=>k !== cond.option).map(([, v])=>v);
                const best = Math.max(0, ...others);
                return cond.orTied ? mine >= best : mine > best;
            }
        case 'discarded_this_turn':__u[917]=1;
            {__u[918]=1;
                const discarded = discards(g, false, unrecorded(ctx.events));
                if (cond.who) return discarded.some((d)=>cond.who === 'any' || cond.who === 'you' === (d.player === controller));
                return Boolean(source && discarded.some((d)=>d.id === source.id && d.zcc === source.zcc));
            }
        case 'combat_damage_by':__u[919]=1;
            {__u[920]=1;
                const hits = combatHits(g, false, unrecorded(ctx.events));
                if (cond.anyone) return hits.some((d)=>d.was.types.includes('Creature') && d.was.subtypes.includes(String(cond.subtype)));
                if (cond.toOpponent) return hits.some((d)=>d.player !== controller && d.was.types.includes('Creature') && (!cond.legendary || d.was.supertypes.includes('Legendary')));
                const mine = hits.filter((d)=>d.was.controller === controller);
                if (cond.sharesType) {__u[921]=1;
                    const kinds = source ? creatureTypesOf(chars(g, source)) : [];
                    return mine.some((d)=>d.was.subtypes.some((s)=>kinds.includes(s)));
                }
                return mine.some((d)=>cond.subtype !== undefined && d.was.types.includes('Creature') && d.was.subtypes.includes(String(cond.subtype)) || Boolean(cond.orCommander && d.was.commander));
            }
        case 'amount':__u[922]=1;
            return cmp(amountOf(ctx, cond.amount), typeof cond.n === 'object' && cond.n ? {
                ...cond,
                n: amountOf(ctx, cond.n)
            } : cond);
        case 'compare_stats':__u[923]=1;
            {__u[924]=1;
                const stat = (of, k)=>amountOf(ctx, {
                        kind: 'stat',
                        stat: k,
                        of
                    });
                return cond.stats.some((k)=>stat(cond.of, k) > stat(cond.than, k));
            }
        case 'day_night':__u[925]=1;
            return cond.is === 'neither' ? !g.dayNight : g.dayNight === cond.is;
        case 'paired':__u[926]=1;
            return Boolean(source && pairedPartner(g, source)) !== Boolean(cond.not);
        case 'solved':__u[927]=1;
            return Boolean(source && source.zone === 'battlefield' && source.solved) !== Boolean(cond.not);
        case 'prepared':__u[928]=1;
            return Boolean(source && source.zone === 'battlefield' && source.prepared) !== Boolean(cond.not);
        case 'saddled':__u[929]=1;
            return Boolean(source && source.zone === 'battlefield' && source.saddledTurn === g.turn);
        case 'renowned':__u[930]=1;
            return Boolean(source?.renowned && source.zone === 'battlefield') !== Boolean(cond.not);
        case 'attack_power':__u[931]=1;
            return g.active === controller && (g.combat?.declaredPower ?? 0) >= Number(cond.n);
        case 'spent_colors':__u[932]=1;
            {__u[933]=1;
                const spent = howCast(ctx)?.spent ?? {};
                if (cond.anyColor !== undefined) return [
                    'W',
                    'U',
                    'B',
                    'R',
                    'G'
                ].some((c)=>(spent[c] ?? 0) >= Number(cond.anyColor));
                return Object.entries(cond.need).every(([c, n])=>(spent[c] ?? 0) >= n);
            }
        case 'paid':__u[934]=1;
            return Boolean(howCast(ctx)?.paid?.includes(String(cond.cost))) !== Boolean(cond.not);
        case 'cast_by_you':__u[935]=1;
            {__u[936]=1;
                const how = howCast(ctx, cond.of);
                return how !== undefined && !how.copy && (cond.anyone || how.by === controller) && (!cond.fromHand || how.from === 'hand') && (!cond.from || how.from === cond.from);
            }
        case 'self_tapped':__u[937]=1;
            return ((o)=>Boolean(o && o.zone === 'battlefield' && o.tapped === cond.tapped))(source?.zone === 'battlefield' ? source : refAsLast(ctx, {
                ref: 'self'
            }));
        case 'your_turn':__u[938]=1;
            {__u[939]=1;
                const whose = cond.who ? refPlayers(ctx, cond.who)[0] : controller;
                return (whose !== undefined && g.active === whose) === Boolean(cond.value);
            }
        case 'count':__u[940]=1;
            {__u[941]=1;
                const players = cond.who === 'you' ? [
                    controller
                ] : cond.who === 'all' ? livePlayers(g) : livePlayers(g).filter((p)=>p !== controller);
                const f = cond.filter;
                const filter = f.otherThan ? bindFilter(ctx, f) : f;
                const counts = players.map((p)=>g.zones.battlefield.filter((id)=>{__u[942]=1;
                        const o = g.objects[id];
                        return o.controller === p && matchesFilter(g, o, filter, {
                            controller: p,
                            source: source ?? null
                        });
                    }).length);
                if (cond.who === 'opponents_total' || cond.who === 'all') return cmp(counts.reduce((a, b)=>a + b, 0), cond);
                return cond.who === 'any_opponent' ? counts.some((n)=>cmp(n, cond)) : counts.length > 0 && counts.every((n)=>cmp(n, cond));
            }
        case 'life':__u[943]=1;
            if (cond.who === 'any_opponent') return livePlayers(g).some((p)=>p !== controller && cmp(g.players[p].life, cond));
            if (cond.who === 'any_player') return livePlayers(g).some((p)=>cmp(g.players[p].life, cond));
            if (cond.who === 'each_player') return livePlayers(g).every((p)=>cmp(g.players[p].life, cond));
            if (cond.than) {__u[944]=1;
                const mine = g.players[controller].life;
                const theirs = livePlayers(g).filter((p)=>p !== controller).map((p)=>g.players[p].life);
                const beats = (n)=>cond.op === 'gt' ? mine > n : mine < n;
                return cond.than === 'each_opponent' ? theirs.every(beats) : theirs.some(beats);
            }
            if (cond.attackingMost) {__u[945]=1;
                const a = source ? attackOf(g, source.id, ctx.sourceZcc ?? source.zcc) : undefined;
                if (a?.target.kind !== 'player') return false;
                const p = a.target.player;
                return livePlayers(g).every((q)=>g.players[q].life <= g.players[p].life);
            }
            if (cond.mostAmongOpponents) {__u[946]=1;
                const p = refPlayers(ctx, cond.of)[0];
                return p !== undefined && livePlayers(g).every((q)=>q === controller || g.players[q].life <= g.players[p].life);
            }
            if (cond.most) return livePlayers(g).every((p)=>g.players[controller].life >= g.players[p].life);
            if (cond.halfStarting) return livePlayers(g).some((p)=>(cond.halfStarting === 'any' || cond.halfStarting === 'you' === (p === controller)) && g.players[p].life <= g.config.startingLife / 2);
            if (cond.starting) return cmp(g.players[controller].life, {
                ...cond,
                n: g.config.startingLife + Number(cond.plus ?? 0)
            });
            return cmp(g.players[controller].life, cond);
        case 'top_card':__u[947]=1;
            {__u[948]=1;
                const top = zoneList(g, 'library', controller)[0];
                return top !== undefined && matchesFilter(g, g.objects[top], cond.filter ?? {}, {
                    controller,
                    source: source ?? null,
                    anyZone: true
                });
            }
        case 'hand':__u[949]=1;
            {__u[950]=1;
                if (cond.any) return livePlayers(g).some((p)=>(cond.any === 'player' || p !== controller) && cmp(zoneList(g, 'hand', p).length, cond));
                const whose = cond.who ? refPlayers(ctx, cond.who)[0] ?? controller : controller;
                const mine = zoneList(g, 'hand', whose).length;
                if (cond.than) {__u[951]=1;
                    const theirs = livePlayers(g).filter((p)=>p !== controller).map((p)=>zoneList(g, 'hand', p).length);
                    const by = Number(cond.by ?? 1);
                    const beats = (n)=>cond.op === 'gt' ? mine - n >= by : n - mine >= by;
                    return cond.than === 'each_opponent' ? theirs.every(beats) : theirs.some(beats);
                }
                return cmp(mine, cond);
            }
        case 'same_name':__u[952]=1;
            {__u[953]=1;
                const counts = new Map();
                for (const id of g.zones.battlefield){__u[954]=1;
                    const o = g.objects[id];
                    if (o.controller !== controller || !matchesFilter(g, o, cond.filter ?? {}, {
                        controller,
                        source: source ?? null
                    })) continue;
                    const name = nameOf(g, o);
                    counts.set(name, (counts.get(name) ?? 0) + 1);
                }
                return Math.max(0, ...counts.values()) >= Number(cond.min ?? 1);
            }
        case 'graveyard':__u[955]=1;
            {__u[956]=1;
                if (cond.who === 'any_opponent') return livePlayers(g).some((p)=>p !== controller && cmp(zoneList(g, 'graveyard', p).length, cond));
                if (cond.who === 'any_player') return g.order.some((p)=>cmp(zoneList(g, 'graveyard', p).length, cond));
                const cards = zoneList(g, 'graveyard', controller).map((id)=>g.objects[id]);
                const permanentTypes = [
                    'Artifact',
                    'Battle',
                    'Creature',
                    'Enchantment',
                    'Land',
                    'Planeswalker'
                ];
                if (cond.cardTypes) return cmp(new Set(cards.flatMap((o)=>faceOf(g, o).types).filter((t)=>!cond.permanentTypes || permanentTypes.includes(t))).size, cond);
                if (cond.filter) return cmp(cards.filter((o)=>matchesFilter(g, o, cond.filter, {
                        controller,
                        anyZone: true
                    })).length, cond);
                return cmp(cards.length, cond);
            }
        case 'poison':__u[957]=1;
            {__u[958]=1;
                const players = cond.player ? refPlayers(ctx, cond.player) : cond.who === 'any_opponent' ? livePlayers(g).filter((p)=>p !== controller) : [
                    controller
                ];
                return players.some((p)=>cmp(g.players[p].poison, cond));
            }
        case 'different_powers':__u[959]=1;
            {__u[960]=1;
                const powers = g.zones.battlefield.map((id)=>g.objects[id]).filter((o)=>o.controller === controller && chars(g, o).types.includes('Creature')).map((o)=>power(g, o));
                return cmp(new Set(powers).size, cond);
            }
        case 'total_power':__u[961]=1;
            {__u[962]=1;
                const stat = cond.stat === 'toughness' ? toughness : power;
                const total = g.zones.battlefield.map((id)=>g.objects[id]).filter((o)=>o.controller === controller && chars(g, o).types.includes('Creature')).reduce((n, o)=>n + Math.max(0, stat(g, o)), 0);
                return cmp(total, cond);
            }
        case 'happened':__u[963]=1;
            {__u[964]=1;
                const [you] = cond.of ? refPlayers(ctx, cond.of) : [
                    controller
                ];
                if (!you) return false;
                const n = countHappened(g, cond, you, unrecorded(ctx.events));
                return cond.min === undefined && cond.max === undefined ? n > 0 : cmp(n, cond);
            }
        case 'controlled_it':__u[965]=1;
            return refPlayers(ctx, {
                ref: 'controller_of',
                of: cond.of
            }).includes(controller);
        case 'entered_this_turn':__u[966]=1;
            return cmp(enteredThisTurn(g, controller, cond.filter ?? {}, source ?? undefined), cond);
        case 'or':__u[967]=1;
            return cond.any.some((c)=>evalCondition(c, ctx));
        case 'first_combat':__u[968]=1;
            return (g.turnLog.combatPhases ?? 0) <= 1;
        case 'controlled_at_cast':__u[969]=1;
            return Boolean(howCast(ctx)?.controlledAtCast?.some((t)=>cond.subtypes.includes(t)));
        case 'most_common_color':__u[970]=1;
            {__u[971]=1;
                const counts = {
                    W: 0,
                    U: 0,
                    B: 0,
                    R: 0,
                    G: 0
                };
                for (const id of g.zones.battlefield)for (const c of chars(g, g.objects[id]).colors)if (c in counts) counts[c]++;
                return counts[cond.color] === Math.max(...Object.values(counts));
            }
        case 'meld_pair':__u[972]=1;
            return Boolean(source && meldPartners(g, source, {
                partner: cond.partner,
                partnerTypes: cond.partnerTypes
            }, controller).length);
        case 'tribute_paid':__u[973]=1;
            return Boolean(source?.tributePaid);
        case 'activated_times':__u[974]=1;
            {__u[975]=1;
                if (ctx.manaAbilityKey) return (g.turnLog.abilityActivations?.[ctx.manaAbilityKey] ?? 0) >= Number(cond.min ?? 1);
                const entry = g.resolving?.entry;
                if (entry?.kind !== 'ability') return false;
                return (g.turnLog.abilityActivations?.[`${entry.source.id}:${entry.source.zcc}:${entry.text}`] ?? 0) >= Number(cond.min ?? 1);
            }
        case 'ability_resolutions':__u[976]=1;
            {__u[977]=1;
                const n = g.resolving?.abilityCount ?? 0;
                return cond.max !== undefined ? n <= cond.max : n === cond.n;
            }
        case 'greatest_power':__u[978]=1;
            {__u[979]=1;
                const all = g.zones.battlefield.map((id)=>g.objects[id]).filter((o)=>matchesFilter(g, o, cond.filter, {
                        controller,
                        source: source ?? null
                    }));
                if (!all.length) return false;
                const stat = (o)=>cond.stat === 'toughness' ? toughness(g, o) : power(g, o);
                const most = Math.max(...all.map(stat));
                return all.some((o)=>o.controller === controller && stat(o) === most);
            }
        case 'greatest_mv':__u[980]=1;
            {__u[981]=1;
                const all = g.zones.battlefield.map((id)=>g.objects[id]).filter((o)=>matchesFilter(g, o, cond.filter, {
                        controller,
                        source: source ?? null
                    }));
                if (!all.length) return false;
                const most = Math.max(...all.map((o)=>manaValueOf(g, o)));
                return all.some((o)=>o.controller === controller && manaValueOf(g, o) === most);
            }
        case 'unique_name':__u[982]=1;
            {__u[983]=1;
                const o = refAsLast(ctx, cond.of);
                if (!o) return false;
                const name = nameOf(g, o);
                const others = [
                    ...g.zones.battlefield.map((id)=>g.objects[id]).filter((x)=>x.id !== o.id && x.controller === controller && !x.faceDown && chars(g, x).types.includes('Creature')),
                    ...zoneList(g, 'graveyard', controller).map((id)=>g.objects[id]).filter((x)=>faceOf(g, x).types.includes('Creature'))
                ];
                return !others.some((x)=>nameOf(g, x) === name);
            }
        case 'distinct_names':__u[984]=1;
            {__u[985]=1;
                const names = new Set(g.zones.battlefield.map((id)=>g.objects[id]).filter((o)=>o.controller === controller && !o.faceDown && matchesFilter(g, o, cond.filter, {
                        controller,
                        source: source ?? null
                    })).map((o)=>nameOf(g, o)));
                return cmp(names.size, cond);
            }
        case 'early_turn':__u[986]=1;
            return g.active === ctx.controller && (g.players[ctx.controller].turnsBegun ?? 0) <= Number(cond.max);
        case 'not':__u[987]=1;
            return !evalCondition(cond.cond, ctx);
        case 'this_turn':__u[988]=1;
            {__u[989]=1;
                const log = cond.lastTurn ? g.lastTurnLog : g.turnLog;
                if (!log) return false;
                const last = Boolean(cond.lastTurn);
                const fresh = last ? undefined : unrecorded(ctx.events);
                const cast = ()=>casts(g, last, fresh);
                const dealt = ()=>damageDealt(g, last, fresh);
                const about = {
                    controller,
                    source: source ?? null
                };
                const asSource = (zcc)=>Boolean(source && (zcc === source.zcc || source.zone !== 'battlefield' && zcc === source.zcc - 1));
                switch(cond.event){
                    case 'opponent_damaged':__u[990]=1;
                        {__u[991]=1;
                            const whose = cond.of ? refPlayers(ctx, cond.of)[0] ?? controller : controller;
                            return dealt().some((d)=>d.to.kind === 'player' && d.to.player !== whose);
                        }
                    case 'opponent_noncombat_damaged':__u[992]=1;
                        return dealt().some((d)=>d.to.kind === 'player' && d.to.player !== controller && !d.combat && d.amount > 0);
                    case 'you_attacked':__u[993]=1;
                        return attacksMade(g, last, fresh).some((a)=>a.by === controller);
                    case 'you_put_plus_counters':__u[994]=1;
                        return (log.plusCountersBy ?? []).includes(controller);
                    case 'plus_counters_on_yours':__u[995]=1;
                        return (log.plusCountersOn ?? []).includes(controller);
                    case 'anyone_attacked':__u[996]=1;
                        return attacksMade(g, last, fresh).length > 0;
                    case 'you_gained_life':__u[997]=1;
                        return lifeChanged(g, 1, last, fresh).includes(controller);
                    case 'you_activated_loyalty':__u[998]=1;
                        return loyaltyActivated(g, last).includes(controller);
                    case 'opponent_gained_life':__u[999]=1;
                        return lifeChanged(g, 1, last, fresh).some((p)=>p !== controller);
                    case 'opponent_cast':__u[1000]=1;
                        return livePlayers(g).some((p)=>p !== controller && cast().filter((c)=>c.player === p && castMatches(g, c, cond.filter, about)).length >= Number(cond.min ?? 1));
                    case 'opponent_drew':__u[1001]=1;
                        return Object.entries(log.drawn ?? {}).some(([p, n])=>p !== controller && n >= Number(cond.min ?? 1));
                    case 'opponent_lost_life':__u[1002]=1;
                        return lifeChanged(g, -1, last, fresh).some((p)=>p !== controller);
                    case 'you_cast_noncreature':__u[1003]=1;
                        return cast().some((c)=>c.player === controller && c.spell && !c.was.types.includes('Creature'));
                    case 'you_cast_spell':__u[1004]=1;
                        return cast().some((c)=>c.player === controller);
                    case 'you_cast':__u[1005]=1;
                        {__u[1006]=1;
                            const mine = (cond.other ? otherCasts(cast(), source, ctx.sourceZcc) : cast()).filter((c)=>c.player === controller);
                            return mine.filter((c)=>(!cond.from || c.from === cond.from) && castMatches(g, c, cond.filter, about)).length >= Number(cond.min ?? 1);
                        }
                    case 'you_lost_life':__u[1007]=1;
                        return lifeChanged(g, -1, last, fresh).includes(controller);
                    case 'you_cycled':__u[1008]=1;
                        return (log.cycled ?? []).filter((c)=>c.player === controller).length >= Number(cond.min ?? 1);
                    case 'you_played_land':__u[1009]=1;
                        return (g.players[controller]?.landsPlayedThisTurn ?? 0) > 0;
                    case 'entered_yours':__u[1010]=1;
                        return (cond.opponents ? livePlayers(g).filter((p)=>p !== controller).flatMap((p)=>log.entered?.[p] ?? []) : log.entered?.[controller] ?? []).some((id)=>{__u[1011]=1;
                            const o = g.objects[id];
                            const types = cond.filter?.types ?? [];
                            if (!o) return false;
                            const have = o.zone === 'battlefield' ? chars(g, o).types : faceOf(g, o).types;
                            return !types.length || types.some((t)=>have.includes(t));
                        });
                    case 'warped':__u[1012]=1;
                        return cast().some((c)=>c.warped);
                    case 'you_committed_crime':__u[1013]=1;
                        return crimes(g, last).includes(controller);
                    case 'self_dealt_damage_to_opponent':__u[1014]=1;
                        return dealt().some((d)=>d.was && d.to.kind === 'player' && d.to.player !== controller && d.source === source?.id && asSource(d.zcc));
                    case 'self_dealt_combat_damage':__u[1015]=1;
                        return dealt().some((d)=>d.was && d.combat && d.to.kind === 'player' && d.source === source?.id && asSource(d.zcc));
                    case 'opponent_searched':__u[1016]=1;
                        return searchedOwn(g, last).some((p)=>p !== controller);
                    case 'you_descended':__u[1017]=1;
                        return descended(g, controller, last) > 0;
                    default:__u[1018]=1;
                        return false;
                }
            }
        case 'spells_last_turn':__u[1019]=1;
            {__u[1020]=1;
                const cast = casts(g, true);
                if (cond.max !== undefined) return cast.length <= Number(cond.max);
                return [
                    ...new Set(cast.map((c)=>c.player))
                ].some((p)=>cast.filter((c)=>c.player === p).length >= Number(cond.perPlayerMin));
            }
        case 'counters':__u[1021]=1;
            {__u[1022]=1;
                const of = cond.of;
                const lki = of.ref === 'trigger_object' ? ctx.trigger?.lki : undefined;
                const counters = lki?.counters ?? (refObjects(ctx, cond.of)[0] ?? asLeft(cond.of))?.counters ?? {};
                const n = cond.counter === undefined ? Object.values(counters).reduce((a, b)=>a + b, 0) : counters[String(cond.counter)] ?? 0;
                return cmp(n, cond);
            }
        case 'is':__u[1023]=1;
            {__u[1024]=1;
                const [o] = refObjects(ctx, cond.of);
                if (!o && cond.was && cond.of.ref === 'trigger_object' && ctx.trigger?.object) {__u[1025]=1;
                    const lk = g.lastKnown?.[ctx.trigger.object.id];
                    const f = cond.filter;
                    const ok = (v, c)=>!c || (c.op === 'lt' ? v < Number(c.n) : c.op === 'gt' ? v > Number(c.n) : c.op === 'le' ? v <= Number(c.n) : c.op === 'ge' ? v >= Number(c.n) : v === Number(c.n));
                    return Boolean(lk && Object.keys(f).every((k)=>k === 'power' || k === 'toughness') && ok(lk.power, f.power) && ok(lk.toughness, f.toughness));
                }
                if (!o && cond.toHand && cond.of.ref === 'target') {__u[1026]=1;
                    const t = ctx.targets?.[cond.of.index]?.[0];
                    const card = t?.kind === 'object' ? g.objects[t.id] : undefined;
                    const moved = card && (ctx.resolution?.moves ?? []).some((m)=>m.id === card.id && m.to === 'hand' && card.zone === 'hand');
                    return Boolean(moved && matchesFilter(g, card, cond.filter, {
                        controller,
                        source: source ?? null,
                        anyZone: true
                    }));
                }
                const it = o ?? asLeft(cond.of);
                return Boolean(it && matchesFilter(g, it, cond.filter, {
                    controller,
                    source: source ?? null,
                    anyZone: it.zone !== 'battlefield',
                    ...cond.was ? {
                        lookBack: true
                    } : {}
                }));
            }
        case 'has_attached':__u[1027]=1;
            {__u[1028]=1;
                if (!source || source.zone !== 'battlefield') return false;
                return g.zones.battlefield.some((id)=>{__u[1029]=1;
                    const a = g.objects[id];
                    return a.attachedTo?.id === source.id && a.attachedTo.zcc === source.zcc && faceOf(g, a).subtypes.includes(String(cond.subtype));
                });
            }
        case 'monstrous':__u[1030]=1;
            return Boolean(source?.monstrous && source.zone === 'battlefield');
        case 'harnessed':__u[1031]=1;
            return Boolean(source?.harnessed && source.zone === 'battlefield');
        case 'class_level':__u[1032]=1;
            {__u[1033]=1;
                const level = source?.classLevel ?? 1;
                return cond.exactly !== undefined ? level === Number(cond.exactly) : level >= Number(cond.min ?? 1);
            }
        case 'monarch':__u[1034]=1;
            return cond.none ? !g.monarch : cond.opponent ? Boolean(g.monarch) && g.monarch !== controller : g.monarch === controller;
        case 'opponents':__u[1035]=1;
            return cmp(livePlayers(g).filter((p)=>p !== controller).length, cond);
        case 'and':__u[1036]=1;
            return cond.all.every((c)=>evalCondition(c, ctx));
        default:__u[1037]=1;
            return false;
    }
}
function recordEnteredAs(g, log, o) {__u[1038]=1;
    const c = chars(g, o);
    (log.enteredAs ??= {})[o.id] = {
        types: [
            ...c.types
        ],
        subtypes: [
            ...c.subtypes
        ],
        supertypes: [
            ...c.supertypes
        ],
        ...o.token ? {
            token: true
        } : {}
    };
}
export function enteredThisTurn(g, controller, f, source) {__u[1039]=1;
    const ids = g.turnLog.entered?.[controller] ?? [];
    return ids.filter((id)=>{__u[1040]=1;
        const o = g.objects[id];
        if (o) return matchesFilter(g, o, f, {
            controller,
            anyZone: true,
            ...source ? {
                source
            } : {}
        });
        const was = g.turnLog.enteredAs?.[id];
        const simple = Object.keys(f).every((k)=>[
                'types',
                'subtypes',
                'supertypes',
                'token',
                'notTypes',
                'other'
            ].includes(k));
        if (!was || !simple) return false;
        return (!f.other || !source || id !== source.id) && (!f.types || f.types.some((t)=>was.types.includes(t))) && (!f.subtypes || f.subtypes.some((t)=>was.subtypes.includes(t))) && (!f.supertypes || f.supertypes.every((t)=>was.supertypes.includes(t))) && (!f.notTypes || !f.notTypes.some((t)=>was.types.includes(t))) && (f.token === undefined || Boolean(was.token) === Boolean(f.token));
    }).length;
}

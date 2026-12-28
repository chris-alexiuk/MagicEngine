import { splitQualities } from "../schema/index.js";
import { evalCondition } from './conditions.js';
import { bindQualityKeywords, matchesFilter, sourceHasQuality, staticConditionHolds, staticsOf } from './characteristics.js';
import { ALSO_PLAYER, inGame } from './kinds.js';
import { faceOf } from './zones.js';
function rulesFor(who, source, player) {__u[2710]=1;
    if (who === 'each') return true;
    if (who === 'enchanted') return source.attachedToPlayer === player;
    return who === 'you' ? player === source.controller : player !== source.controller;
}
export function flashPermission(g, player, card) {__u[2711]=1;
    for (const a of faceOf(g, card).abilities){__u[2712]=1;
        if (a.kind === 'static' && a.effect.type === 'continuous') {__u[2713]=1;
            const c = a.effect;
            const self = c.affected?.ref === 'self';
            if (self && (c.keywords ?? []).some((k)=>k.id === 'flash') && (!c.condition || evalCondition(c.condition, {
                g,
                controller: player,
                source: card,
                events: [],
                targets: [],
                x: 0,
                memo: {}
            }))) return true;
            continue;
        }
        if (a.kind !== 'static' || a.effect.type !== 'flash_if') continue;
        const e = a.effect;
        if (!e.targets && e.condition && evalCondition(e.condition, {
            g,
            controller: player,
            source: card,
            events: [],
            targets: [],
            x: 0,
            memo: {}
        })) return true;
    }
    for (const n of g.nextSpell ?? []){__u[2714]=1;
        if (n.flash && n.player === player && n.turn === g.turn && matchesFilter(g, card, n.filter, {
            controller: player,
            anyZone: true
        })) return true;
    }
    for (const e of g.playerEffects ?? []){__u[2715]=1;
        if (e.player !== player || e.rule !== 'flash' || e.lastTurn < g.turn) continue;
        if (!e.filter || matchesFilter(g, card, e.filter, {
            controller: player,
            anyZone: true
        })) return true;
    }
    for (const [source, a] of staticsOf(g, 'player_rule')){__u[2716]=1;
        const e = a.effect;
        if (e.rule !== 'flash') continue;
        const applies = rulesFor(e.who, source, player);
        if (!applies || !staticConditionHolds(g, e, source)) continue;
        if (!e.filter || matchesFilter(g, card, e.filter, {
            controller: player,
            source,
            anyZone: true
        })) return true;
    }
    return false;
}
export function spendAnyColor(g, player, spell, activated) {__u[2717]=1;
    let only = [];
    for (const [source, a] of staticsOf(g, 'player_rule')){__u[2718]=1;
        const e = a.effect;
        if (e.rule !== 'spend_any_color') continue;
        const applies = rulesFor(e.who, source, player);
        if (!applies || !staticConditionHolds(g, e, source)) continue;
        if (e.abilitiesOf) {__u[2719]=1;
            const { ref, filter } = e.abilitiesOf;
            if (!activated || !(ref === 'self' ? activated.id === source.id : ref === 'all' && matchesFilter(g, activated, filter, {
                controller: player,
                source
            }))) continue;
            if (!e.colors) return true;
            only = [
                ...only,
                ...e.colors
            ];
        } else if (!e.filter || spell && matchesFilter(g, spell, e.filter, {
            controller: player,
            source,
            anyZone: true
        })) return true;
    }
    return only.length ? only : false;
}
export function keptManaColors(g, player) {__u[2720]=1;
    const out = new Set();
    if (!inGame(g, 'rule:keep_mana')) return out;
    for (const [source, a] of staticsOf(g, 'player_rule')){__u[2721]=1;
        const e = a.effect;
        if (e.rule !== 'keep_mana') continue;
        const applies = rulesFor(e.who, source, player);
        if (!applies || !staticConditionHolds(g, e, source)) continue;
        for (const c of e.colors ?? [
            'W',
            'U',
            'B',
            'R',
            'G',
            'C'
        ])out.add(c);
    }
    return out;
}
export function manaBecomes(g, player) {__u[2722]=1;
    if (!inGame(g, 'rule:mana_becomes')) return undefined;
    for (const [source, a] of staticsOf(g, 'player_rule')){__u[2723]=1;
        const e = a.effect;
        if (e.rule !== 'mana_becomes' || !rulesFor(e.who, source, player) || !staticConditionHolds(g, e, source)) continue;
        return e.colors?.[0];
    }
    return undefined;
}
export function damageFloor(g, player) {__u[2724]=1;
    let floor = 0;
    for (const e of g.playerEffects ?? [])if (e.player === player && e.rule === 'damage_floor' && e.lastTurn >= g.turn && !e.filter) floor = Math.max(floor, 1);
    for (const [source, a] of staticsOf(g, 'player_rule')){__u[2725]=1;
        const e = a.effect;
        if (e.rule !== 'damage_floor' || e.filter || !rulesFor(e.who, source, player) || !staticConditionHolds(g, e, source)) continue;
        floor = Math.max(floor, e.amount ?? 1);
    }
    return floor;
}
export function playerRule(g, player, rule) {__u[2726]=1;
    let n = 0;
    if (!g.playerEffects?.length && !inGame(g, `rule:${rule}`)) return 0;
    for (const e of g.playerEffects ?? [])if (e.player === player && e.rule === rule && e.lastTurn >= g.turn && !e.filter) n++;
    for (const [source, a] of staticsOf(g, ALSO_PLAYER)){__u[2727]=1;
        const c = a.effect;
        if (c.alsoPlayer === rule && player === source.controller && staticConditionHolds(g, c, source)) n++;
    }
    for (const [source, a] of staticsOf(g, 'player_rule')){__u[2728]=1;
        const e = a.effect;
        if (e.rule !== rule || e.filter) continue;
        if (!rulesFor(e.who, source, player) || !staticConditionHolds(g, e, source)) continue;
        n += e.amount ?? 1;
    }
    return n;
}
export function untapLimits(g, player) {__u[2729]=1;
    const out = [];
    for (const [source, a] of staticsOf(g, 'player_rule')){__u[2730]=1;
        const e = a.effect;
        if (e.rule !== 'untap_limit' || !rulesFor(e.who, source, player) || !staticConditionHolds(g, e, source)) continue;
        out.push({
            n: e.amount ?? 1,
            ...e.filter ? {
                filter: e.filter
            } : {},
            source
        });
    }
    return out.sort((a, b)=>(a.filter ? 0 : 1) - (b.filter ? 0 : 1) || a.n - b.n);
}
export function ruleAllows(g, player, rule, card) {__u[2731]=1;
    if (!g.playerEffects?.length && !inGame(g, `rule:${rule}`)) return false;
    if (playerRule(g, player, rule) > 0) return true;
    for (const [source, a] of staticsOf(g, 'player_rule')){__u[2732]=1;
        const e = a.effect;
        if (e.rule !== rule || !e.filter || e.oncePerTurn || !rulesFor(e.who, source, player) || !staticConditionHolds(g, e, source)) continue;
        if (matchesFilter(g, card, e.filter, {
            controller: player,
            source,
            anyZone: true
        })) return true;
    }
    return false;
}
export function onceFreeCastKey(g, player, card) {__u[2733]=1;
    if (!inGame(g, 'rule:free_cast')) return null;
    for (const [source, a] of staticsOf(g, 'player_rule')){__u[2734]=1;
        const e = a.effect;
        if (e.rule !== 'free_cast' || !e.oncePerTurn || !rulesFor(e.who, source, player) || !staticConditionHolds(g, e, source)) continue;
        const key = `${source.id}:${source.zcc}`;
        if ((g.turnLog.freeOnce ?? []).includes(key)) continue;
        if (e.fromZone && card.zone !== e.fromZone) continue;
        if (!e.filter || matchesFilter(g, card, e.filter, {
            controller: player,
            source,
            anyZone: true
        })) return key;
    }
    return null;
}
export function maxHandSize(g, player) {__u[2735]=1;
    if (playerRule(g, player, 'no_max_hand_size')) return null;
    const changes = [];
    for (const [source, a] of staticsOf(g, 'player_rule')){__u[2736]=1;
        const e = a.effect;
        if (e.rule !== 'max_hand_size' && e.rule !== 'hand_size_delta') continue;
        const applies = rulesFor(e.who, source, player);
        if (!applies || !staticConditionHolds(g, e, source)) continue;
        changes.push({
            t: source.timestamp,
            ...e.rule === 'max_hand_size' ? {
                set: e.amount ?? 7
            } : {
                delta: e.amount ?? 0
            }
        });
    }
    for (const e of g.playerEffects ?? []){__u[2737]=1;
        if (e.player === player && e.rule === 'hand_size_delta' && e.lastTurn >= g.turn) changes.push({
            t: e.timestamp ?? 0,
            delta: e.amount ?? 0
        });
    }
    let n = g.config.maxHandSize;
    for (const c of changes.sort((a, b)=>a.t - b.t))n = c.set !== undefined ? c.set : n + (c.delta ?? 0);
    return Math.max(0, n);
}
export function legendRuleExempt(g, o) {__u[2738]=1;
    for (const [source, a] of staticsOf(g, 'player_rule')){__u[2739]=1;
        const e = a.effect;
        if (e.rule !== 'no_legend_rule') continue;
        const applies = rulesFor(e.who, source, o.controller);
        if (!applies || !staticConditionHolds(g, e, source)) continue;
        if (!e.filter || matchesFilter(g, o, e.filter, {
            controller: source.controller,
            source
        })) return true;
    }
    return false;
}
export function landsAllowed(g, player) {__u[2740]=1;
    if (playerRule(g, player, 'cant_play_lands')) return 0;
    const extra = g.players[player]?.extraLands;
    return 1 + playerRule(g, player, 'extra_lands') + (extra?.turn === g.turn ? extra.n : 0);
}
export function playerProtectedFrom(g, player, source) {__u[2741]=1;
    if (playerRule(g, player, 'protection_everything')) return true;
    const by = (holder, text)=>splitQualities(text).some((q)=>sourceHasQuality(g, holder, source, q, player));
    for (const [holder, a] of staticsOf(g, ALSO_PLAYER)){__u[2742]=1;
        const c = a.effect;
        if (c.alsoPlayer !== 'protection' || player !== holder.controller || !staticConditionHolds(g, c, holder)) continue;
        const bound = bindQualityKeywords((c.keywords ?? []).filter((k)=>k.id === 'protection'), {
            you: holder.controller,
            grantedBy: holder.id,
            ...holder.chosen?.color ? {
                color: holder.chosen.color
            } : {},
            ...holder.chosen?.creatureType ? {
                creatureType: holder.chosen.creatureType
            } : {},
            ...holder.chosen?.cardType ? {
                chosenCardType: holder.chosen.cardType
            } : {}
        });
        const text = bound.map((k)=>k.text).filter(Boolean).join(' and from ');
        if (text && by(holder, text)) return true;
    }
    for (const [holder, a] of staticsOf(g, 'player_rule')){__u[2743]=1;
        const r = a.effect;
        if (r.rule === 'protection' && r.quality && rulesFor(r.who, holder, player) && staticConditionHolds(g, r, holder) && by(holder, r.quality)) return true;
    }
    return false;
}

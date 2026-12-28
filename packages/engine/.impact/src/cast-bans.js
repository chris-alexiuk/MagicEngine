import { matchesFilter, staticConditionHolds, staticsOf } from './characteristics.js';
import { castMatches, casts } from './history.js';
import { bindFilter } from './resolve.js';
import { nameOf } from './zones.js';
const COMBAT_STEPS = [
    'beginning_of_combat',
    'declare_attackers',
    'declare_blockers',
    'combat_damage',
    'end_of_combat'
];
function bans(g, e, source, player) {__u[427]=1;
    switch(e.who){
        case 'you':__u[428]=1;
            return player === source.controller;
        case 'opponents':__u[429]=1;
            return player !== source.controller;
        case 'each':__u[430]=1;
            return true;
        case 'enchanted_player':__u[431]=1;
            return source.attachedToPlayer === player;
        case 'enchanted_controller':__u[432]=1;
            {__u[433]=1;
                const to = source.attachedTo ? g.objects[source.attachedTo.id] : undefined;
                return Boolean(to && to.zcc === source.attachedTo.zcc && to.controller === player);
            }
        default:__u[434]=1;
            return false;
    }
}
export function castProhibition(g, player, face, spell) {__u[435]=1;
    if (!anyProhibitions(g)) return null;
    const matches = (filter, controller, source)=>!filter || matchesFilter(g, spell, filter, {
            controller,
            source,
            anyZone: true
        });
    for (const ban of g.castBans ?? []){__u[436]=1;
        if (ban.lastTurn < g.turn || !ban.players.includes(player) || ban.activateNonMana) continue;
        if (ban.fromZones && !ban.fromZones.includes(spell.zone)) continue;
        if (matches(ban.filter, ban.controller, null)) return `${face.name} can't be cast: ${g.players[player]?.name ?? player} can't cast ${ban.filter ? 'spells like it' : 'spells'} now.`;
    }
    for (const [source, a] of staticsOf(g, 'cast_prohibition')){__u[437]=1;
        const e = a.effect;
        if (e.activateOnly) continue;
        if (!bans(g, e, source, player) || !staticConditionHolds(g, e, source)) continue;
        if (e.during === 'your_turn' && g.active !== source.controller) continue;
        if (e.during === 'combat' && !COMBAT_STEPS.includes(g.step)) continue;
        if (e.during === 'others_turns' && g.active === player) continue;
        if (e.fromZones && !e.fromZones.includes(spell.zone)) continue;
        const filter = e.filter && JSON.stringify(e.filter).includes('"each_player"') ? bindFilter({
            g,
            controller: source.controller,
            source,
            events: [],
            targets: [],
            x: 0,
            memo: {},
            eachPlayer: player
        }, e.filter) : e.filter;
        if (!matches(filter, source.controller, source)) continue;
        if (e.maxPerTurn !== undefined) {__u[438]=1;
            const cast = casts(g).filter((c)=>c.player === player && castMatches(g, c, e.filter, {
                    controller: source.controller,
                    source
                })).length;
            if (cast < e.maxPerTurn) continue;
        }
        return `${face.name} can't be cast (${nameOf(g, source)}).`;
    }
    return null;
}
function anyProhibitions(g) {__u[439]=1;
    return Boolean(g.castBans?.some((b)=>b.lastTurn >= g.turn)) || staticsOf(g, 'cast_prohibition').length > 0;
}
export function activationProhibited(g, player, source, mana) {__u[440]=1;
    if (!anyProhibitions(g)) return false;
    if (!mana && (g.castBans ?? []).some((b)=>b.activateNonMana && b.lastTurn >= g.turn && b.players.includes(player))) return true;
    for (const [src, a] of staticsOf(g, 'cast_prohibition')){__u[441]=1;
        const e = a.effect;
        if (!e.activate || e.activate.loyalty || mana && e.activate.nonMana) continue;
        if (!bans(g, e, src, player) || !staticConditionHolds(g, e, src)) continue;
        if (e.during === 'your_turn' && g.active !== src.controller) continue;
        if (e.during === 'combat' && !COMBAT_STEPS.includes(g.step)) continue;
        if (e.activate.filter && !matchesFilter(g, source, e.activate.filter, {
            controller: src.controller,
            source: src,
            anyZone: true
        })) continue;
        return true;
    }
    return false;
}
export function loyaltyProhibited(g, player, source) {__u[442]=1;
    if (!anyProhibitions(g)) return false;
    for (const [src, a] of staticsOf(g, 'cast_prohibition')){__u[443]=1;
        const e = a.effect;
        if (!e.activate?.loyalty || !bans(g, e, src, player) || !staticConditionHolds(g, e, src)) continue;
        if (e.activate.filter && !matchesFilter(g, source, e.activate.filter, {
            controller: src.controller,
            source: src,
            anyZone: true
        })) continue;
        return true;
    }
    return false;
}

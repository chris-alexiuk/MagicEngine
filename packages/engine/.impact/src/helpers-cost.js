import { chars, hasType, matchesFilter, staticsOf } from './characteristics.js';
import { RulesError } from './types.js';
import { moveObject, setTapped, zoneList } from './zones.js';
const HELPERS = new Set([
    'convoke',
    'delve',
    'improvise'
]);
export function helperKeywords(g, player, spell, face) {__u[2124]=1;
    const out = new Set(face.keywords.map((k)=>k.id).filter((k)=>HELPERS.has(k)));
    for (const n of g.nextSpell ?? []){__u[2125]=1;
        if (n.keyword && HELPERS.has(n.keyword) && n.player === player && n.turn === g.turn && matchesFilter(g, spell, n.filter, {
            controller: player,
            source: g.objects[n.source.id] ?? null,
            anyZone: true
        })) out.add(n.keyword);
    }
    for (const [src, a] of staticsOf(g, 'spell_keyword')){__u[2126]=1;
        if (src.controller !== player || !HELPERS.has(String(a.effect.keyword))) continue;
        if (a.effect.from && a.effect.from !== spell.zone) continue;
        if (matchesFilter(g, spell, a.effect.filter ?? {}, {
            controller: player,
            source: src,
            anyZone: true
        })) out.add(String(a.effect.keyword));
    }
    return [
        ...out
    ];
}
export function helpWith(g, player, spell, keywords, cost, choices) {__u[2127]=1;
    const tapped = new Set();
    const take = (ids, kw, ok, onEach)=>{__u[2128]=1;
        if (!ids?.length) return;
        if (!keywords.includes(kw)) throw new RulesError(`That spell doesn’t have ${kw}.`);
        for (const id of ids){__u[2129]=1;
            const o = g.objects[id];
            if (!o || tapped.has(id) || !ok(o)) throw new RulesError(`That can’t help pay for it with ${kw}.`);
            tapped.add(id);
            onEach(o);
        }
    };
    const untappedYours = (o)=>o.zone === 'battlefield' && o.controller === player && !o.tapped;
    take(choices.convoke, 'convoke', (o)=>untappedYours(o) && hasType(g, o, 'Creature'), (o)=>{__u[2130]=1;
        const color = chars(g, o).colors.find((c)=>(cost.specific[c] ?? 0) > 0);
        if (color) cost.specific[color] = cost.specific[color] - 1;
        else if (cost.generic > 0) cost.generic--;
        else throw new RulesError('There’s no mana left for that creature to pay.');
    });
    take(choices.improvise, 'improvise', (o)=>untappedYours(o) && hasType(g, o, 'Artifact'), ()=>{__u[2131]=1;
        if (cost.generic <= 0) throw new RulesError('There’s no generic mana left for that artifact to pay.');
        cost.generic--;
    });
    const graveyard = zoneList(g, 'graveyard', player);
    take(choices.delve, 'delve', (o)=>o.id !== spell.id && graveyard.includes(o.id), ()=>{__u[2132]=1;
        if (cost.generic <= 0) throw new RulesError('There’s no generic mana left for that card to pay.');
        cost.generic--;
    });
}
export function payHelpers(g, choices, events) {__u[2133]=1;
    for (const id of [
        ...choices.convoke ?? [],
        ...choices.improvise ?? []
    ])setTapped(g, id, true, events);
    for (const id of choices.delve ?? [])moveObject(g, id, 'exile', events);
}
export function helperChoices(g, player, spell, keywords, cost) {__u[2134]=1;
    const out = {};
    const untapped = g.zones.battlefield.filter((id)=>{__u[2135]=1;
        const o = g.objects[id];
        return o.controller === player && !o.tapped;
    });
    let generic = cost.generic;
    const specific = {
        ...cost.specific
    };
    if (keywords.includes('convoke')) {__u[2136]=1;
        const picks = [];
        for (const id of untapped){__u[2137]=1;
            const o = g.objects[id];
            if (!hasType(g, o, 'Creature')) continue;
            const color = chars(g, o).colors.find((c)=>(specific[c] ?? 0) > 0);
            if (color) specific[color] = specific[color] - 1;
            else if (generic > 0) generic--;
            else continue;
            picks.push(id);
        }
        if (picks.length) out.convoke = picks;
    }
    if (keywords.includes('improvise')) {__u[2138]=1;
        const artifacts = untapped.filter((id)=>hasType(g, g.objects[id], 'Artifact') && !(out.convoke ?? []).includes(id));
        const creature = (id)=>hasType(g, g.objects[id], 'Creature');
        const picks = [
            ...artifacts.filter((id)=>!creature(id)),
            ...artifacts.filter(creature)
        ].slice(0, generic);
        generic -= picks.length;
        if (picks.length) out.improvise = picks;
    }
    if (keywords.includes('delve')) {__u[2139]=1;
        const picks = zoneList(g, 'graveyard', player).filter((id)=>id !== spell.id).slice(0, generic);
        if (picks.length) out.delve = picks;
    }
    return out;
}

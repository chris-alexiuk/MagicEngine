import { chars } from './characteristics.js';
import { destroy, removeFromCombat, removeShield } from './permanents.js';
import { faceOf, nameOf, setTapped } from './zones.js';
const saved = (h, by, run)=>({
        ...h,
        saved: by,
        also: [
            ...h.also,
            {
                key: by,
                run
            }
        ]
    });
export const DESTROY_RULES = {
    shield_counter (_g, h) {__u[2226]=1;
        const o = h.object;
        if (h.saved || (o.counters.shield ?? 0) <= 0) return [];
        return [
            {
                key: `shield_counter:${o.id}`,
                label: 'Its shield counter: remove it instead',
                apply: (d)=>saved(d, 'shield', (_game, it, events)=>void removeShield(it, events))
            }
        ];
    },
    regenerated (g, h) {__u[2227]=1;
        const o = h.object;
        if (h.saved || h.noRegen || (o.regenShields ?? 0) <= 0 || chars(g, o).rules.has('cant_be_regenerated')) return [];
        return [
            {
                key: `regenerated:${o.id}`,
                label: 'Regeneration: remove all damage from it and tap it instead',
                apply: (d)=>saved(d, 'regenerated', (game, it, events)=>{__u[2228]=1;
                        it.regenShields = (it.regenShields ?? 1) - 1;
                        it.damage = 0;
                        delete it.deathtouched;
                        setTapped(game, it.id, true, events);
                        removeFromCombat(game, it.id);
                        events.push({
                            type: 'regenerated',
                            object: it.id
                        });
                    })
            }
        ];
    },
    umbra_armor (g, h) {__u[2229]=1;
        const o = h.object;
        if (h.saved) return [];
        const out = [];
        for (const id of g.zones.battlefield){__u[2230]=1;
            const aura = g.objects[id];
            if (aura.attachedTo?.id !== o.id || aura.attachedTo.zcc !== o.zcc || !faceOf(g, aura).keywords.some((k)=>k.id === 'umbra_armor' || k.id === 'totem_armor')) continue;
            out.push({
                key: `umbra_armor:${aura.id}:${aura.zcc}`,
                label: `${nameOf(g, aura)}: umbra armor — remove all damage from it and destroy this Aura instead`,
                apply: (d)=>saved(d, `umbra:${aura.id}`, (game, it, events)=>{__u[2231]=1;
                        it.damage = 0;
                        delete it.deathtouched;
                        destroy(game, aura, events);
                    })
            });
        }
        return out;
    }
};
export function destroyQuestion(g, h) {__u[2232]=1;
    const name = h.object.faceDown ? 'A face-down permanent' : nameOf(g, h.object);
    return {
        text: `${name} would be destroyed, and more than one effect replaces that. Which applies?`,
        sourceName: name
    };
}

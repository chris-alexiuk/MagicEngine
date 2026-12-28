import { plainCopy } from './clone.js';
export function isRoom(def) {__u[3068]=1;
    return Boolean(def && def.layout === 'split' && def.faces.length === 2 && def.faces.every((f)=>f.subtypes.includes('Room')));
}
const ROOM_FACES = new WeakMap();
export function roomFace(def, unlocked) {__u[3069]=1;
    const key = `${unlocked[0] ? 1 : 0}${unlocked[1] ? 1 : 0}`;
    let cache = ROOM_FACES.get(def);
    if (!cache) ROOM_FACES.set(def, cache = new Map());
    const hit = cache.get(key);
    if (hit) return hit;
    const halves = def.faces.filter((_, i)=>unlocked[i]);
    const tagged = (a, door)=>{__u[3070]=1;
        const copy = plainCopy(a);
        if (copy.kind === 'triggered' && copy.trigger.type === 'unlock_door') copy.trigger = {
            ...copy.trigger,
            door
        };
        return copy;
    };
    const base = def.faces[0];
    const face = {
        ...base,
        name: halves.map((f)=>f.name).join(' // '),
        manaCost: halves.map((f)=>f.manaCost).join(''),
        colors: [
            ...new Set(halves.flatMap((f)=>f.colors))
        ],
        oracle: halves.map((f)=>f.oracle).join('\n'),
        keywords: halves.flatMap((f)=>plainCopy(f.keywords)),
        abilities: def.faces.flatMap((f, i)=>unlocked[i] ? f.abilities.map((a)=>tagged(a, i)) : []),
        unparsed: halves.flatMap((f)=>f.unparsed)
    };
    cache.set(key, face);
    return face;
}
export function unlockHalf(g, o, half, events) {__u[3071]=1;
    const u = o.unlocked;
    if (!u || u[half]) return;
    const next = [
        ...u
    ];
    next[half] = true;
    o.unlocked = next;
    events.push({
        type: 'unlocked',
        object: o.id,
        half,
        player: o.controller,
        full: next[0] && next[1]
    });
}

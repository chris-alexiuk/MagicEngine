import { abilitiesOf, chars, matchesFilter, objectAbilities, staticConditionHolds } from './characteristics.js';
import { runThrough } from './registry.js';
import { shuffleInPlace } from './rng.js';
import { abilitySources, battlefieldZcc, faceOf, nameOf, zoneList } from './zones.js';
function elsewhere(h, to, position, also = []) {__u[2256]=1;
    const { position: _was, ...rest } = h;
    return {
        ...rest,
        to,
        ...position ? {
            position
        } : {},
        also: [
            ...h.also,
            ...also
        ]
    };
}
const dies = (h)=>h.from === 'battlefield' && h.to === 'graveyard';
function printedStatic(g, o, tag) {__u[2257]=1;
    const face = faceOf(g, o);
    return [
        ...face.abilities,
        ...face.keywords.flatMap((k)=>k.abilities ?? [])
    ].find((a)=>a.kind === 'static' && a.effect.type === tag);
}
const hasMadness = (g, o)=>faceOf(g, o).keywords.some((k)=>k.id === 'madness' && k.cost && /^(\{[^}]+\})+$/.test(k.cost));
export const says = (g, source, text)=>`${nameOf(g, source)}: ${text.length > 260 ? `${text.slice(0, 257)}…` : text}`;
export function* statics(g, tag) {__u[2258]=1;
    for (const id of abilitySources(g)){__u[2259]=1;
        const source = g.objects[id];
        for (const [i, a] of objectAbilities(g, source).entries()){__u[2260]=1;
            if (a.kind === 'static' && a.effect.type === tag && staticConditionHolds(g, a.effect, source)) yield {
                source,
                node: a.effect,
                text: a.text,
                key: `${tag}:${source.id}:${source.zcc}:${i}`
            };
        }
    }
}
function exileInstead(g, h, node, source, key, text) {__u[2261]=1;
    const label = says(g, source, text);
    if (node.to === 'library') return {
        key,
        label,
        apply: (m)=>elsewhere(m, 'library', node.position)
    };
    const you = source.controller;
    const also = [];
    for (const [counter, n] of Object.entries(node.counters ?? {}))also.push({
        key: `counter:${counter}:${n}`,
        run: (_g, o)=>void (o.counters[counter] = n)
    });
    const linked = JSON.stringify(faceOf(g, source)).includes('exiledWith');
    also.push({
        key: linked ? `with:${source.id}` : '',
        run: (game, o)=>void (o.exiledBy = {
                id: source.id,
                zcc: battlefieldZcc(game, source)
            })
    });
    const then = node.then;
    if (then?.length) {__u[2262]=1;
        also.push({
            key: `then:${you}:${JSON.stringify(then)}`,
            run: (game, o, events)=>runThrough(then, {
                    g: game,
                    controller: you,
                    source,
                    events,
                    targets: [],
                    x: 0,
                    memo: {},
                    trigger: {
                        object: {
                            id: o.id,
                            zcc: o.zcc
                        }
                    }
                })
        });
    }
    return {
        key,
        label,
        apply: (m)=>elsewhere(m, 'exile', undefined, also)
    };
}
export const MOVE_RULES = {
    madness (g, h) {__u[2263]=1;
        const o = h.object;
        if (!h.discard || h.to !== 'graveyard' || !hasMadness(g, o)) return [];
        return [
            {
                key: `madness:${o.id}:${o.zcc}`,
                label: `${nameOf(g, o)}: madness — exile it instead`,
                apply: (m)=>elsewhere(m, 'exile', undefined, [
                        {
                            key: MADNESS,
                            run: ()=>{__u[2264]=1;}
                        }
                    ])
            }
        ];
    },
    enters_uncast (g, h) {__u[2265]=1;
        const o = h.object;
        if (h.to !== 'battlefield' || h.from === 'battlefield' || h.from === 'stack' || o.token) return [];
        const out = [];
        for (const s of statics(g, 'enter_exile_uncast')){__u[2266]=1;
            const filter = s.node.filter;
            if (filter && !matchesFilter(g, o, filter, {
                controller: s.source.controller,
                source: s.source,
                anyZone: true
            })) continue;
            out.push({
                key: s.key,
                label: says(g, s.source, s.text),
                apply: (m)=>elsewhere(m, 'exile')
            });
        }
        return out;
    },
    leaves_the_stack (_g, h) {__u[2267]=1;
        const o = h.object;
        if (h.from !== 'stack' || h.to === 'exile' || !(o.exileOnLeave === true || o.exileOnLeave === 'graveyard' && h.to === 'graveyard')) return [];
        return [
            {
                key: `leaves_the_stack:${o.id}:${o.zcc}`,
                label: 'The way it was cast: exile it instead',
                apply: (m)=>elsewhere(m, 'exile')
            }
        ];
    },
    leaves_the_battlefield (_g, h) {__u[2268]=1;
        const o = h.object;
        if (h.from !== 'battlefield' || h.to === 'exile' || h.to === 'battlefield' || !o.exileWhenLeaves) return [];
        return [
            {
                key: `leaves_the_battlefield:${o.id}:${o.zcc}`,
                label: 'The effect that put it there: exile it instead',
                apply: (m)=>elsewhere(m, 'exile')
            }
        ];
    },
    finality_counter (_g, h) {__u[2269]=1;
        const o = h.object;
        if (!dies(h) || !(o.counters.finality ?? 0)) return [];
        return [
            {
                key: `finality_counter:${o.id}:${o.zcc}`,
                label: 'Its finality counter: exile it instead',
                apply: (m)=>elsewhere(m, 'exile')
            }
        ];
    },
    dies_this_turn (g, h) {__u[2270]=1;
        const o = h.object;
        if (!dies(h) || o.exileIfDiesTurn !== g.turn) return [];
        return [
            {
                key: `dies_this_turn:${o.id}:${o.zcc}`,
                label: 'An effect on it this turn: exile it instead',
                apply: (m)=>elsewhere(m, 'exile')
            }
        ];
    },
    creatures_die_this_turn (g, h) {__u[2271]=1;
        if (!dies(h) || g.exileDyingTurn !== g.turn || !chars(g, h.object).types.includes('Creature')) return [];
        return [
            {
                key: 'creatures_die_this_turn',
                label: 'An effect this turn: exile it instead',
                apply: (m)=>elsewhere(m, 'exile')
            }
        ];
    },
    own_exile (g, h) {__u[2272]=1;
        const o = h.object;
        const own = h.to === 'graveyard' ? printedStatic(g, o, 'graveyard_to_exile') : undefined;
        return own ? [
            {
                key: `own_exile:${o.id}:${o.zcc}`,
                label: says(g, o, own.text),
                apply: (m)=>elsewhere(m, 'exile')
            }
        ] : [];
    },
    exile_instead (g, h) {__u[2273]=1;
        const o = h.object;
        if (h.to !== 'graveyard') return [];
        const out = [];
        if (h.from === 'battlefield' && o.zone === 'battlefield' && chars(g, o).keywords.some((k)=>k.id === 'ability')) {__u[2274]=1;
            for (const [i, a] of abilitiesOf(g, o).entries()){__u[2275]=1;
                if (a.kind !== 'static' || a.effect.type !== 'exile_instead') continue;
                const e = a.effect;
                if (e.dies && e.filter?.isSource) out.push(exileInstead(g, h, e, o, `exile_instead:own:${o.id}:${o.zcc}:${i}`, a.text));
            }
        }
        for (const s of statics(g, 'exile_instead')){__u[2276]=1;
            const e = s.node;
            if (e.dies && h.from !== 'battlefield') continue;
            if (e.owner === 'you' ? o.owner !== s.source.controller : e.owner === 'opponents' ? o.owner === s.source.controller : false) continue;
            if (e.filter && !matchesFilter(g, o, e.filter, {
                controller: s.source.controller,
                source: s.source,
                anyZone: true
            })) continue;
            out.push(exileInstead(g, h, e, s.source, s.key, s.text));
        }
        return out;
    },
    own_shuffle (g, h) {__u[2277]=1;
        const o = h.object;
        const own = h.to === 'graveyard' ? printedStatic(g, o, 'graveyard_to_library') : undefined;
        if (!own) return [];
        const shuffle = {
            key: 'shuffled',
            late: true,
            run: (game, it, events)=>{__u[2278]=1;
                events.push({
                    type: 'revealed',
                    player: it.owner,
                    objects: [
                        it.id
                    ]
                });
                shuffleInPlace(game, zoneList(game, 'library', it.owner));
                events.push({
                    type: 'shuffled',
                    player: it.owner
                });
            }
        };
        return [
            {
                key: `own_shuffle:${o.id}:${o.zcc}`,
                label: says(g, o, own.text),
                apply: (m)=>elsewhere(m, 'library', undefined, [
                        shuffle
                    ])
            }
        ];
    },
    commander (g, h) {__u[2279]=1;
        const o = h.object;
        if (!o.commander || o.token || !(h.to === 'hand' || h.to === 'library') || h.from === h.to || h.from === 'command' || g.players[o.owner]?.lost) return [];
        const name = o.faceDown && h.from === 'battlefield' ? 'A face-down permanent' : nameOf(g, o);
        return [
            {
                key: `commander:${o.id}:${o.zcc}:${h.to}`,
                label: 'Put it into the command zone instead',
                may: {
                    ask: `${name} would be put into its owner's ${h.to}. Put it into the command zone instead?`,
                    no: `Let it go to its owner's ${h.to}`,
                    by: o.owner
                },
                apply: (m)=>elsewhere(m, 'command')
            }
        ];
    }
};
export const MADNESS = 'madness';
export const moveChooser = (h)=>h.from === 'battlefield' || h.from === 'stack' ? h.object.controller : h.object.owner;
export function moveQuestion(g, h) {__u[2280]=1;
    const o = h.object;
    const name = o.faceDown && h.from === 'battlefield' ? 'A face-down permanent' : nameOf(g, o);
    const would = h.discard ? 'be discarded' : dies(h) ? 'die' : h.to === 'graveyard' ? 'be put into a graveyard' : h.to === 'battlefield' ? 'enter the battlefield' : h.from === 'stack' ? 'leave the stack' : h.from === 'battlefield' ? 'leave the battlefield' : `be put into ${h.to === 'exile' ? 'exile' : `its owner's ${h.to}`}`;
    return {
        text: `${name} would ${would}, and more than one effect replaces that. Which applies first?`,
        sourceName: name
    };
}

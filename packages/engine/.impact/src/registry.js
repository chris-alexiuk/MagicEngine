import { plainCopy } from './clone.js';
import { replaced } from './instead.js';
import { ENTER_RULES, untappedIfItCan } from './instead-enters.js';
import { withText } from './zones.js';
import { replaceQuantity } from './quantities.js';
const effects = new Map();
const enterReplacements = new Map();
const triggers = new Map();
const statics = new Set();
const plugins = [];
export function installPlugin(plugin) {__u[2797]=1;
    if (plugins.includes(plugin.id)) return;
    plugins.push(plugin.id);
    for (const [type, h] of Object.entries(plugin.effects ?? {}))effects.set(type, h);
    for (const [type, h] of Object.entries(plugin.enterReplacements ?? {})){__u[2798]=1;
        enterReplacements.set(type, h);
        statics.add(type);
    }
    for (const [type, h] of Object.entries(plugin.triggers ?? {}))triggers.set(type, h);
    for (const type of plugin.statics ?? [])statics.add(type);
}
export function installedPlugins() {__u[2799]=1;
    return plugins;
}
function found(table, type, value) {__u[2800]=1;
    if (value === undefined || value === false) globalThis.__miss?.(`${table}:${type}`);
    return value;
}
export function hasEffectHandler(type) {__u[2801]=1;
    return found('effects', type, effects.has(type));
}
export function hasTriggerMatcher(type) {__u[2802]=1;
    return found('triggers', type, triggers.has(type));
}
export function hasStaticHandler(type) {__u[2803]=1;
    return found('statics', type, statics.has(type));
}
export function runEffect(node, ctx) {__u[2804]=1;
    const handler = found('effects', node.type, effects.get(node.type));
    return handler ? handler(node, ctx) : false;
}
export function runThrough(effects, ctx) {__u[2805]=1;
    const list = [
        ...effects
    ];
    while(list.length){__u[2806]=1;
        const r = runEffect(plainCopy(list.shift()), ctx);
        if (typeof r === 'object' && 'expand' in r) list.unshift(...r.expand);
        ctx.memo = {};
    }
}
export function matchTrigger(trigger, check) {__u[2807]=1;
    const m = found('triggers', trigger.type, triggers.get(trigger.type));
    return m ? m(trigger, check) : [];
}
export function canAutomate(ability) {__u[2808]=1;
    return ability.effects.every((e)=>found('effects', e.type, effects.has(e.type)));
}
export function onEnterBattlefield(g, o, events, which = 'all') {__u[2809]=1;
    const before = {
        ...o.counters
    };
    applyEnterReplacements(g, o, events, which);
    for (const [counter, n] of Object.entries(o.counters)){__u[2810]=1;
        const delta = n - (before[counter] ?? 0);
        if (delta > 0) events.push({
            type: 'counters',
            object: o.id,
            counter,
            delta,
            by: o.controller
        });
    }
    if (!o.faceDown && which === 'all') {__u[2811]=1;
        const at = o.copyOf ?? o;
        const own = g.cards[at.card]?.faces[at.face] ?? g.cards[at.card]?.faces[0];
        const face = own && withText(g, own, o.textBox);
        const unread = Boolean(face && (face.unparsed.length || face.manualKeywords?.length));
        const choice = !face || !unread ? null : face.types.includes('Creature') ? 'size' : face.types.includes('Planeswalker') ? 'loyalty' : null;
        if (choice) {__u[2812]=1;
            o.unsized = true;
            (g.asEnters ??= []).push({
                object: o.id,
                zcc: o.zcc,
                node: {
                    type: 'as_enters',
                    choice
                }
            });
        }
    }
}
export function enterReplacementFor(type) {__u[2813]=1;
    return found('enterReplacements', type, enterReplacements.get(type));
}
function choosesWhatItIs(g, o) {__u[2814]=1;
    if (o.copyOf || o.faceDown || o.textBox !== undefined) return false;
    const face = g.cards[o.card]?.faces[o.face];
    return Boolean(face?.abilities.some((a)=>a.kind === 'static' && a.effect.type === 'as_enters' && [
            'copy',
            'exchange_text'
        ].includes(String(a.effect.choice))));
}
function applyEnterReplacements(g, o, events, which) {__u[2815]=1;
    if (o.faceDown) return;
    const asked = {
        kind: 'enter',
        object: o,
        tapped: o.tapped,
        counters: {},
        also: []
    };
    const waits = which === 'all' && choosesWhatItIs(g, o);
    const found = Object.entries(ENTER_RULES).flatMap(([name, rule])=>(name === 'own' || name === 'granted' ? which === 'all' : !waits) ? rule(g, asked) : []);
    const enter = found.length ? replaced(g, asked, {
        found: ()=>found
    }, {
        prefer: untappedIfItCan
    }) ?? asked : asked;
    for (const more of enter.also)if (more.early) more.run(g, o, events);
    o.tapped = enter.tapped;
    for (const [counter, base] of Object.entries(enter.counters)){__u[2816]=1;
        const n = replaceQuantity(g, 'counters', base, {
            player: o.controller,
            object: o,
            counter
        });
        if (n > 0) o.counters[counter] = (o.counters[counter] ?? 0) + n;
    }
    for (const more of enter.also)if (!more.early) more.run(g, o, events);
}

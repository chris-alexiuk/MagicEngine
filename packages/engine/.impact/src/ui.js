import { activationWay, castArgsOf, castCostParts, castWaterbend, castWay } from './actions.js';
import { hasType, isPermanentCard, manaAbilities } from './characteristics.js';
import { helperKeywords } from './helpers-cost.js';
import { auraTargetSpec } from './permanents.js';
import { chosenFor, costAsks, costWeight } from './payment.js';
import { activatedAbilities, flatten, spellPrograms, usedModes } from './program.js';
import { canChooseTargets, targetingAs, targetPrompts, withTargetKicks } from './targets.js';
import { RulesError } from './types.js';
import { nameOf, zoneList } from './zones.js';
export { defaultCastChoice, defaultChoiceAtX, whyNotActivated } from './legal.js';
export { withCharsCache } from './characteristics.js';
const duringOf = (g, a)=>g.pending?.kind === 'cast_free' && g.pending.object === a.object ? {} : undefined;
function read(g, a) {__u[3318]=1;
    const o = g.objects[a.object];
    if (!o) return null;
    if (a.type === 'activate') {__u[3319]=1;
        const ab = activatedAbilities(g, o)[a.ability];
        return ab ? {
            source: o,
            ability: true,
            kicks: 0,
            programs: [
                ab
            ],
            holds: ()=>false,
            allModes: false
        } : null;
    }
    if (!g.cards[o.card]?.faces[a.face ?? 0]) return null;
    const way = castWay(g, castArgsOf(a, duringOf(g, a)));
    const base = {
        source: o,
        ability: false,
        kicks: way.kicks,
        holds: way.holds,
        allModes: way.allModes
    };
    if (isPermanentCard(way.castFace)) {__u[3320]=1;
        const aura = auraTargetSpec(way.castFace);
        return {
            ...base,
            permanent: aura ? [
                aura
            ] : [],
            programs: [],
            allModes: false
        };
    }
    return {
        ...base,
        programs: spellPrograms(way.castFace) ?? []
    };
}
export function choiceModes(g, a) {__u[3321]=1;
    let r;
    try {__u[3322]=1;
        r = read(g, a);
    } catch (err) {__u[3323]=1;
        if (!(err instanceof RulesError)) throw err;
        return null;
    }
    if (!r || r.permanent || r.allModes) return null;
    const modal = r.programs.find((p)=>p.modes);
    if (!modal?.modes) return null;
    const m = modal.modes;
    const bonus = m.bonus && r.holds(m.bonus.condition);
    const max = bonus ? Math.max(m.max, m.bonus.max) : m.max;
    const min = bonus && m.bonus.exact ? max : m.min;
    const used = 'text' in modal ? usedModes(g, {
        id: r.source.id,
        zcc: r.source.zcc
    }, modal) : [];
    const reading = r;
    const noTargets = (targets)=>{__u[3324]=1;
        if (!targets?.length) return false;
        try {__u[3325]=1;
            return !targetingAs(reading.ability, ()=>withTargetKicks(reading.kicks, ()=>canChooseTargets(g, a.player, targets, reading.source, a.x ?? 0)));
        } catch  {__u[3326]=1;
            return false;
        }
    };
    return {
        min,
        max,
        repeat: Boolean(m.repeat),
        used,
        ...m.budget !== undefined ? {
            budget: m.budget
        } : {},
        options: m.options.map((opt)=>({
                text: opt.text.replace(/~/g, nameOf(g, reading.source)),
                manual: Boolean(opt.manual),
                ...opt.cost ? {
                    cost: opt.cost
                } : {},
                ...opt.weight ? {
                    weight: opt.weight
                } : {},
                ...noTargets(opt.targets) ? {
                    noTargets: true
                } : {}
            }))
    };
}
export function choicePrompts(g, a, modes = a.modes) {__u[3327]=1;
    const r = read(g, a);
    if (!r) return [];
    const specs = r.permanent ?? (r.programs.length ? flatten(r.programs, modes, r.holds, r.allModes).specs : []);
    if (!specs.length) return [];
    return targetingAs(r.ability, ()=>withTargetKicks(r.kicks, ()=>targetPrompts(g, a.player, specs, r.source, a.x ?? 0)));
}
const COUNT_WORDS = [
    'no',
    'a',
    'two',
    'three',
    'four',
    'five',
    'six',
    'seven',
    'eight',
    'nine',
    'ten'
];
function promptOf(g, ask, choices) {__u[3328]=1;
    const max = Number.isFinite(ask.max) ? ask.max : ask.candidates.length;
    const count = (n)=>COUNT_WORDS[n] ?? String(n);
    const [one, several] = ask.what;
    const text = ask.total ? `Choose ${several} to ${ask.verb}: total ${ask.total.of} ${ask.total.need} or greater.` : ask.min === max ? `Choose ${count(max)} ${max === 1 ? one : several} to ${ask.verb}.` : ask.min === 0 && !Number.isFinite(ask.max) ? `Choose any number of ${several} to ${ask.verb}.` : ask.min === 0 ? `Choose up to ${count(max)} ${max === 1 ? one : several} to ${ask.verb}.` : `Choose ${count(ask.min)} or more ${several} to ${ask.verb}.`;
    return {
        list: ask.list,
        at: ask.at,
        min: ask.min,
        max,
        candidates: ask.candidates,
        chosen: chosenFor(ask, choices).filter((id)=>ask.candidates.includes(id)),
        verb: ask.verb,
        text: text.replace('Choose a other', 'Choose another').replace(/^Choose a ([aeiou])/i, 'Choose an $1'),
        ...ask.total ? {
            total: {
                need: ask.total.need,
                of: ask.total.of,
                each: Object.fromEntries(ask.candidates.map((id)=>[
                        id,
                        costWeight(g, ask, id)
                    ]))
            }
        } : {}
    };
}
export function costPrompts(g, a) {__u[3329]=1;
    const o = g.objects[a.object];
    if (!o) return [];
    const choices = a.costs ?? {};
    const player = a.player;
    let cost;
    const extra = [];
    const untapped = (also)=>g.zones.battlefield.filter((id)=>g.objects[id].controller === player && !g.objects[id].tapped && also(g.objects[id]));
    const optional = (list, candidates, max, verb, text)=>{__u[3330]=1;
        if (candidates.length && max > 0) extra.push({
            list,
            at: 0,
            min: 0,
            max: Math.min(max, candidates.length),
            candidates,
            chosen: (choices[list] ?? []).filter((id)=>candidates.includes(id)),
            verb,
            text,
            optional: true
        });
    };
    if (a.type === 'cast') {__u[3331]=1;
        const during = duringOf(g, a);
        const way = castWay(g, castArgsOf(a, during));
        cost = {
            other: castCostParts(g, way, way.x)
        };
        const helpers = during ? [] : helperKeywords(g, player, o, way.face);
        if (helpers.includes('convoke')) optional('convoke', untapped((p)=>hasType(g, p, 'Creature')), Infinity, 'tap', 'Convoke: choose creatures to tap. Each pays for {1} or one mana of its color.');
        if (helpers.includes('improvise')) optional('improvise', untapped((p)=>hasType(g, p, 'Artifact')), Infinity, 'tap', 'Improvise: choose artifacts to tap. Each pays for {1}.');
        if (helpers.includes('delve')) optional('delve', zoneList(g, 'graveyard', player).filter((id)=>id !== o.id), Infinity, 'exile', 'Delve: choose cards in your graveyard to exile. Each pays for {1}.');
        const bend = castWaterbend(way, way.x);
        optional('waterbend', untapped((p)=>hasType(g, p, 'Artifact') || hasType(g, p, 'Creature')), bend, 'tap', `Waterbend: choose up to ${bend} artifacts and creatures to tap. Each pays for {1}.`);
    } else if (a.type === 'activate') {__u[3332]=1;
        const way = activationWay(g, player, a.object, a.ability, {
            x: a.x ?? 0,
            autoTap: a.autoTap ?? false,
            targets: a.targets,
            modes: a.modes,
            costs: choices
        });
        cost = way.cost;
        const bend = way.cost.waterbend ?? 0;
        optional('waterbend', untapped((p)=>p.id !== o.id && (hasType(g, p, 'Artifact') || hasType(g, p, 'Creature'))), bend, 'tap', `Waterbend: choose up to ${bend} artifacts and creatures to tap. Each pays for {1}.`);
    } else {__u[3333]=1;
        const ab = manaAbilities(g, o)[a.ability];
        if (!ab) return [];
        cost = ab.cost;
    }
    const asked = costAsks(g, player, o, cost, choices).filter((ask)=>!ask.random).map((ask)=>promptOf(g, ask, choices));
    return [
        ...asked,
        ...extra
    ].map((p)=>({
            ...p,
            text: p.text.replace(/~/g, nameOf(g, o))
        }));
}
export function costPromptOpen(p) {__u[3334]=1;
    return p.min !== p.max || p.candidates.length > p.min;
}
export function withCostAnswers(a, prompts, answers) {__u[3335]=1;
    const costs = {
        ...a.costs ?? {}
    };
    const lists = new Set(prompts.map((p)=>p.list));
    for (const list of lists){__u[3336]=1;
        const all = prompts.flatMap((p, i)=>p.list === list ? [
                ...answers[i] ?? []
            ] : []);
        if (all.length) costs[list] = all;
        else delete costs[list];
    }
    return {
        ...a,
        costs
    };
}

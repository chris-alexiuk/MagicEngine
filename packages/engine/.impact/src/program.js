import { plainCopy } from './clone.js';
import { chars, keywordAbilities, onceOf, usableAbilities } from './characteristics.js';
import { faceOf } from './zones.js';
import { canAutomate } from './registry.js';
import { RulesError } from './types.js';
export function flatten(programs, modes, holds, allModes = false) {__u[2750]=1;
    const specs = [];
    const effects = [];
    const add = (targets, list)=>{__u[2751]=1;
        const offset = specs.length;
        specs.push(...(targets ?? []).map((t)=>offset && (t.filter?.controlledBy || t.filter?.ownedBy) ? shiftTargets(t, offset) : t));
        effects.push(...list.map((e)=>shiftTargets(e, offset)));
    };
    let usedModes = false;
    let manual = false;
    for (const p of programs){__u[2752]=1;
        if (p.manual) manual = true;
        if (p.modes) {__u[2753]=1;
            const chosen = modes ?? [];
            if (usedModes) throw new RulesError('Only one modal choice is supported per spell or ability.');
            usedModes = true;
            const bonus = !allModes && p.modes.bonus && holds?.(p.modes.bonus.condition);
            const max = allModes ? p.modes.options.length : bonus ? Math.max(p.modes.max, p.modes.bonus.max) : p.modes.max;
            const min = bonus && p.modes.bonus.exact ? max : p.modes.min;
            if (chosen.length < min || chosen.length > max) {__u[2754]=1;
                throw new RulesError(`Choose ${min === max ? min : `${min}–${max}`} mode(s).`);
            }
            if (!p.modes.repeat && new Set(chosen).size !== chosen.length || chosen.some((m)=>!p.modes.options[m])) {__u[2755]=1;
                throw new RulesError('Choose each mode at most once.');
            }
            if (p.modes.budget !== undefined && chosen.reduce((n, m)=>n + (p.modes.options[m].weight ?? 1), 0) > p.modes.budget) {__u[2756]=1;
                throw new RulesError(`Choose up to ${p.modes.budget} {P} worth of modes.`);
            }
            const byHand = (m)=>Boolean(p.modes.options[m].manual);
            const step = (m)=>[
                    {
                        type: 'manual',
                        text: p.modes.options[m].text
                    }
                ];
            for (const m of [
                ...chosen
            ].sort((a, b)=>a - b))add(p.modes.options[m].targets, byHand(m) ? step(m) : p.modes.options[m].effects);
            if (chosen.some((m)=>byHand(m) && /\btarget\b/i.test(p.modes.options[m].text))) manual = true;
        }
        if (p.variant && holds?.(p.variant.condition)) add(p.variant.targets, p.variant.effects);
        else add(p.targets, p.effects);
    }
    if (modes?.length && !usedModes) throw new RulesError('That isn’t modal.');
    return {
        specs,
        effects,
        ...manual ? {
            manual: true
        } : {}
    };
}
export function usedModes(g, source, ability) {__u[2757]=1;
    const how = ability.modes?.unchosen;
    if (!how || !source) return [];
    const rec = g.modesChosen?.[`${source.id}:${source.zcc}:${ability.text}`];
    return rec && (how === 'ever' || rec.turn === g.turn) ? rec.modes : [];
}
export function checkModes(g, source, ability, modes) {__u[2758]=1;
    if (!ability.modes?.unchosen || !source || !modes?.length) return;
    if (modes.some((m)=>usedModes(g, source, ability).includes(m))) throw new RulesError('That mode has already been chosen.');
}
export function recordModes(g, source, ability, modes) {__u[2759]=1;
    if (!ability.modes?.unchosen || !source || !modes?.length) return;
    const used = usedModes(g, source, ability);
    if (modes.some((m)=>used.includes(m))) throw new RulesError('That mode has already been chosen.');
    g.modesChosen ??= {};
    g.modesChosen[`${source.id}:${source.zcc}:${ability.text}`] = {
        turn: g.turn,
        modes: [
            ...used,
            ...modes
        ]
    };
}
export function appendProgram(base, extra) {__u[2760]=1;
    const offset = base.specs.length;
    return {
        specs: [
            ...base.specs,
            ...extra.specs
        ],
        effects: [
            ...base.effects,
            ...extra.effects.map((e)=>shiftTargets(e, offset))
        ],
        ...base.manual || extra.manual ? {
            manual: true
        } : {}
    };
}
function shiftTargets(node, offset) {__u[2761]=1;
    if (offset === 0) return plainCopy(node);
    const walk = (v)=>{__u[2762]=1;
        if (Array.isArray(v)) return v.map(walk);
        if (v && typeof v === 'object') {__u[2763]=1;
            const out = {};
            for (const [k, x] of Object.entries(v))out[k] = walk(x);
            if (out.ref === 'target' && typeof out.index === 'number') out.index = out.index + offset;
            return out;
        }
        return v;
    };
    return walk(node);
}
function allEffects(p) {__u[2764]=1;
    const out = [];
    const visit = (list)=>{__u[2765]=1;
        for (const e of list){__u[2766]=1;
            out.push(e);
            if (Array.isArray(e.effects)) visit(e.effects);
        }
    };
    visit(p.effects);
    for (const m of p.modes?.options ?? [])visit(m.effects);
    if (p.variant) visit(p.variant.effects);
    return out;
}
export function programRuns(p) {__u[2767]=1;
    let v = RUNS.get(p);
    if (v === undefined) {__u[2768]=1;
        v = canAutomate({
            effects: allEffects(p)
        });
        if (Object.isFrozen(p)) RUNS.set(p, v);
    }
    return v;
}
const RUNS = new WeakMap();
export function spellPrograms(face) {__u[2769]=1;
    if (face.unparsed.length) return null;
    const last = face.keywords.filter((k)=>k.id === 'cipher');
    const programs = [
        ...keywordAbilities(face.keywords.filter((k)=>!last.includes(k))),
        ...face.abilities,
        ...keywordAbilities(last)
    ].filter((a)=>a.kind === 'spell');
    return programs.every(programRuns) ? programs : null;
}
export function activatedAbilities(g, o) {__u[2770]=1;
    return onceOf(g, o, 'activated', ()=>activatedNow(g, o));
}
export function usesOf(g, o, index, ability, all) {__u[2771]=1;
    if (faceOf(g, o).abilities.includes(ability)) return {
        key: index,
        copies: 1
    };
    const text = ability.text ?? JSON.stringify(ability);
    let h = 7;
    for(let i = 0; i < text.length; i++)h = Math.imul(h, 31) + text.charCodeAt(i) >>> 0;
    return {
        key: 1000 + h,
        copies: all.filter((a)=>(a.text ?? JSON.stringify(a)) === text).length
    };
}
function activatedNow(g, o) {__u[2772]=1;
    if (o.zone === 'battlefield') {__u[2773]=1;
        const rules = chars(g, o).rules;
        if (rules.has('cant_activate') || rules.has('cant_activate_nonmana')) return [];
    }
    return usableAbilities(g, o, programRuns);
}

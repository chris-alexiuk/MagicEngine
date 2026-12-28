export class OrderNeeded extends Error {
    player;
    text;
    sourceName;
    options;
    constructor(player, text, sourceName, options){__u[2295]=1;
        super('A player has to choose which replacement effect applies first.'), this.player = player, this.text = text, this.sourceName = sourceName, this.options = options;
    }
}
let orders = null;
export function deciding(answers, run) {__u[2296]=1;
    const was = orders;
    orders = {
        answers,
        next: 0,
        same: new Map()
    };
    try {__u[2297]=1;
        return run();
    } finally{__u[2298]=1;
        orders = was;
    }
}
export function lookingAhead(run) {__u[2299]=1;
    const was = orders;
    orders = null;
    try {__u[2300]=1;
        return run();
    } finally{__u[2301]=1;
        orders = was;
    }
}
const FIRST = [
    'self',
    'control',
    'copy'
];
function outcome(h) {__u[2302]=1;
    if (!h) return 'nothing';
    if (h.kind === 'amount') return String(h.n);
    if (h.kind === 'life') return String(h.loss ? -h.n : h.n);
    if (h.kind === 'enter') return `${h.tapped}/${JSON.stringify(h.counters)}`;
    if (h.kind === 'draw') return `${h.player}/${h.n}/${h.wins ?? ''}`;
    if (h.kind === 'damage') return `${h.to.kind === 'player' ? h.to.player : h.to.object}/${h.amount}/${h.spent}`;
    if (h.kind === 'destroy') return h.saved ?? 'destroyed';
    if (h.kind === 'tokens') return JSON.stringify(Object.entries(tokenCounts(h)).sort(([a], [b])=>a < b ? -1 : 1));
    return `${h.to}/${h.position ?? ''}/${h.also.map((a)=>a.key).filter(Boolean).sort().join(',')}`;
}
export function tokenCounts(h) {__u[2303]=1;
    const counts = {};
    for (const lot of h.lots){__u[2304]=1;
        if (lot.n <= 0) continue;
        const kind = lot.copy ? `copy:${lot.copy.card}:${lot.copy.face}` : JSON.stringify(lot.face);
        counts[kind] = (counts[kind] ?? 0) + lot.n;
    }
    return counts;
}
function candidates(g, h, rules, applied) {__u[2305]=1;
    const all = Object.values(rules).flatMap((rule)=>rule(g, h)).filter((r)=>!applied.has(r.key));
    for (const kind of FIRST){__u[2306]=1;
        const some = all.filter((r)=>r.first === kind);
        if (some.length) return some;
    }
    return all;
}
function steps(g, h, rules, applied) {__u[2307]=1;
    return candidates(g, h, rules, applied).flatMap((r)=>{__u[2308]=1;
        const applying = {
            key: r.key,
            label: r.label,
            of: r,
            apply: r.apply
        };
        return r.may ? [
            applying,
            {
                key: `${r.key}:no`,
                label: r.may.no,
                of: r,
                apply: (as)=>as
            }
        ] : [
            applying
        ];
    });
}
function outcomes(g, h, rules, applied, depth = 0) {__u[2309]=1;
    if (!h) return new Set([
        outcome(null)
    ]);
    const options = steps(g, h, rules, applied);
    if (!options.length) return new Set([
        outcome(h)
    ]);
    if (depth > 5 || options.length > 4) return new Set([
        '?',
        '??'
    ]);
    const out = new Set();
    for (const s of options)for (const end of outcomes(g, s.apply(h), rules, new Set([
        ...applied,
        s.of.key
    ]), depth + 1))out.add(end);
    return out;
}
export function replaced(g, h, rules, choice, applied = new Set()) {__u[2310]=1;
    let now = h;
    for(let guard = 0; now && guard < 64; guard++){__u[2311]=1;
        const options = steps(g, now, rules, applied);
        if (!options.length) return now;
        let pick = options[0];
        if (options.length > 1) {__u[2312]=1;
            if ('prefer' in choice) pick = best(g, now, rules, applied, options, choice.prefer);
            else {__u[2313]=1;
                const plain = choice.noWorse ? plainest(g, now, rules, applied, options, choice.noWorse) : undefined;
                if (plain) pick = plain;
                else if (orders && outcomes(g, now, rules, applied).size > 1) {__u[2314]=1;
                    const lone = options.every((s)=>s.of === options[0].of) ? options[0].of.may : undefined;
                    pick = lone ? chosen(lone.by ?? choice.by, ()=>({
                            text: lone.ask,
                            sourceName: choice.about().sourceName
                        }), options) : chosen(choice.by, choice.about, options);
                }
            }
        }
        applied.add(pick.of.key);
        now = pick.apply(now);
    }
    return now;
}
function best(g, h, rules, applied, options, prefer) {__u[2315]=1;
    if (options.length > 6) return options[0];
    const end = (at, done)=>{__u[2316]=1;
        if (!at) return null;
        const next = steps(g, at, rules, done);
        if (!next.length) return at;
        let top;
        for (const s of next.slice(0, 6)){__u[2317]=1;
            const got = end(s.apply(at), new Set([
                ...done,
                s.of.key
            ]));
            if (top === undefined || prefer(got, top) > 0) top = got;
        }
        return top ?? null;
    };
    let pick = options[0];
    let top;
    for (const s of options){__u[2318]=1;
        const got = end(s.apply(h), new Set([
            ...applied,
            s.of.key
        ]));
        if (top === undefined || prefer(got, top) > 0) {__u[2319]=1;
            top = got;
            pick = s;
        }
    }
    return pick;
}
function plainest(g, h, rules, applied, options, noWorse) {__u[2320]=1;
    if (options.length > 6) return undefined;
    const ends = (at, done, into)=>{__u[2321]=1;
        const next = at ? steps(g, at, rules, done) : [];
        if (!at || !next.length) return void into.set(outcome(at), at);
        for (const s of next.slice(0, 6))ends(s.apply(at), new Set([
            ...done,
            s.of.key
        ]), into);
    };
    const reach = options.map((s)=>{__u[2322]=1;
        const into = new Map();
        ends(s.apply(h), new Set([
            ...applied,
            s.of.key
        ]), into);
        return into;
    });
    const all = new Map();
    for (const into of reach)for (const [k, e] of into)all.set(k, e);
    const everything = [
        ...all.values()
    ];
    const i = reach.findIndex((into)=>[
            ...into.values()
        ].some((e)=>everything.every((other)=>noWorse(e, other))));
    return i < 0 ? undefined : options[i];
}
function chosen(chooser, about, options) {__u[2323]=1;
    const o = orders;
    const which = options.map((r)=>r.key).sort().join('|');
    const before = o.same.get(which);
    let key = before;
    if (key === undefined && o.next < o.answers.length) {__u[2324]=1;
        key = o.answers[o.next++];
        if (!options.some((r)=>r.key === key)) {__u[2325]=1;
            o.answers.length = o.next - 1;
            o.next = o.answers.length;
            key = undefined;
        }
    }
    const pick = options.find((r)=>r.key === key);
    if (!pick) {__u[2326]=1;
        const { text, sourceName } = about();
        throw new OrderNeeded(chooser, text, sourceName, options.map((r)=>({
                key: r.key,
                label: r.label
            })));
    }
    o.same.set(which, pick.key);
    return pick;
}

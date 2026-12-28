import { createHash } from 'node:crypto';
import { compileCard } from '@mtg/compiler';
import { activatedAbilities, apply, choiceModes, choicePrompts, cloneState, createGame, defaultChoiceAtX, forgetCards, whyNotActivated, learnCreatureTypes, legalActions, manaAbilities } from '../../src/index.js';
import { CREATURE_TYPES } from '../../src/creature-types.js';
import { createTokens } from '../../src/permanents.js';
import { createObject } from '../../src/zones.js';
import { checkInvariants, createBot } from './bot.js';
import { checkRules } from './rule-checks.js';
export function make(name, type_line, mana_cost = '', oracle_text = '', extra = {}) {__u[3617]=1;
    const symbols = [
        ...mana_cost.matchAll(/\{([^}]+)\}/g)
    ].map((m)=>m[1]);
    const cmc = symbols.reduce((n, sym)=>n + (/^\d+$/.test(sym) ? Number(sym) : 1), 0);
    const colors = [
        ...new Set(`${mana_cost}${oracle_text}`.match(/[WUBRG](?=[^{}]*\})/g) ?? [])
    ];
    const card = {
        object: 'card',
        id: `sandbox-${name}`,
        oracle_id: `sandbox-${name}`,
        layout: 'normal',
        set: 'sbx',
        rarity: 'common',
        name,
        type_line,
        mana_cost,
        oracle_text,
        cmc,
        color_identity: colors,
        legalities: {
            commander: 'legal'
        },
        ...extra
    };
    const def = compileCard(card, card.oracle_id);
    if (def.automation !== 'full') throw new Error(`sandbox card ${name} isn't fully automatic: ${def.faces[0].unparsed.join(' / ')}`);
    return def;
}
const creature = (name, cost, subtype, pt, text = '', prefix = 'Creature')=>make(name, `${prefix} — ${subtype}`, cost, text, {
        power: pt.split('/')[0],
        toughness: pt.split('/')[1]
    });
const BASICS = [
    [
        'Plains',
        'W',
        'Plains'
    ],
    [
        'Island',
        'U',
        'Island'
    ],
    [
        'Swamp',
        'B',
        'Swamp'
    ],
    [
        'Mountain',
        'R',
        'Mountain'
    ],
    [
        'Forest',
        'G',
        'Forest'
    ]
];
export function sandboxCards() {__u[3618]=1;
    const list = [
        ...BASICS.map(([name, color, type])=>make(name, `Basic Land — ${type}`, '', `({T}: Add {${color}}.)`)),
        make('Sandbox Tower', 'Land', '', '{T}: Add {C}.'),
        make('Sandbox Glacier', 'Snow Land', '', '{T}: Add {C}.'),
        creature('Sandbox Bear', '{1}{G}', 'Bear', '2/2'),
        creature('Sandbox Soldier', '{W}', 'Human Soldier', '1/1'),
        creature('Sandbox Drake', '{2}{U}', 'Drake', '2/2', 'Flying'),
        creature('Sandbox Zombie', '{1}{B}', 'Zombie', '2/2'),
        creature('Sandbox Goblin', '{R}', 'Goblin', '1/1'),
        creature('Sandbox Giant', '{4}{R}', 'Giant', '5/5'),
        creature('Sandbox Shapeshifter', '{2}', 'Shapeshifter', '1/1', 'Changeling (This card is every creature type.)'),
        creature('Sandbox Golem', '{3}', 'Golem', '3/3', '', 'Artifact Creature'),
        creature('Sandbox Commander', '{W}{U}{B}{R}{G}', 'Human', '3/3', '', 'Legendary Creature'),
        creature('Sandbox Hero', '{2}{W}', 'Human Knight', '2/2', '', 'Legendary Creature'),
        creature('Sandbox Knight', '{G}{W}', 'Human Knight', '2/2'),
        creature('Sandbox Wall', '{1}{W}', 'Wall', '0/4', 'Defender'),
        make('Sandbox Relic', 'Artifact', '{1}'),
        make('Sandbox Idol', 'Artifact', '{2}', '{T}: Sandbox Idol deals 1 damage to target player.'),
        make('Sandbox Blade', 'Artifact — Equipment', '{1}', 'Equipped creature gets +1/+0.\nEquip {1}'),
        make('Sandbox Shrine', 'Enchantment', '{1}{W}'),
        make('Sandbox Aura', 'Enchantment — Aura', '{G}', 'Enchant creature\nEnchanted creature gets +0/+1.'),
        make('Sandbox Walker', 'Legendary Planeswalker — Ajani', '{3}{W}', '+1: You gain 1 life.\n−2: Draw a card.', {
            loyalty: '4'
        }),
        make('Sandbox Bolt', 'Instant', '{R}', 'Sandbox Bolt deals 1 damage to any target.'),
        make('Sandbox Lesson', 'Sorcery', '{1}{U}', 'Draw a card.'),
        make('Sandbox Insight', 'Instant', '{1}{U}', 'Target player draws a card.'),
        make('Sandbox Omen', 'Enchantment', '{2}{W}{B}', 'Flash')
    ];
    return Object.fromEntries(list.map((c)=>[
            c.name,
            c
        ]));
}
const SOLDIER_TOKEN = make('Soldier', 'Token Creature — Soldier', '', '', {
    power: '1',
    toughness: '1',
    colors: [
        'W'
    ]
}).faces[0];
const TREASURE_TOKEN = make('Treasure', 'Token Artifact — Treasure', '', '{T}, Sacrifice this token: Add one mana of any color.').faces[0];
export const ME = 'p1';
const P2 = 'p2';
const P3 = 'p3';
const SEATS = [
    ME,
    P2,
    P3
];
export const OTHERS = [
    P2,
    P3
];
export function copyOf(g) {__u[3619]=1;
    const { cards, ...rest } = g;
    return {
        ...cloneState(rest),
        cards: {
            ...cards
        }
    };
}
function must(g, action) {__u[3620]=1;
    const r = apply(g, action);
    if (!r.ok) throw new Error(`sandbox setup: ${action.type} refused: ${r.error}`);
    return r.state;
}
let spared = new Set();
const bot = createBot({
    rnd: ()=>0,
    constructive: true,
    protect: ()=>spared
});
let seed = 1;
const dice = createBot({
    rnd: ()=>{__u[3621]=1;
        seed = seed + 0x6d2b79f5 >>> 0;
        let t = seed;
        t = Math.imul(t ^ t >>> 15, t | 1);
        t ^= t + Math.imul(t ^ t >>> 7, t | 61);
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    }
});
function advance(g, done, script = ()=>undefined) {__u[3622]=1;
    for(let i = 0; i < 400; i++){__u[3623]=1;
        if (done(g)) return g;
        if (g.pending) {__u[3624]=1;
            const p = g.pending;
            const answer = script(g) ?? (p.kind === 'declare_attackers' ? {
                kind: 'declare_attackers',
                attacks: []
            } : p.kind === 'declare_blockers' ? {
                kind: 'declare_blockers',
                blocks: []
            } : bot.answerFor(g)?.answer);
            if (!answer) throw new Error(`sandbox setup: no answer for ${p.kind}`);
            g = must(g, {
                type: 'choose',
                player: p.player,
                answer
            });
        } else if (g.priority) g = must(g, {
            type: 'pass',
            player: g.priority
        });
        else throw new Error(`sandbox setup: nobody to act in ${g.step}`);
    }
    throw new Error('sandbox setup: the board was never reached');
}
function populate(g, table) {__u[3625]=1;
    const placed = {};
    for (const p of SEATS){__u[3626]=1;
        for (const id of g.zones.hand[p] ?? []){__u[3627]=1;
            g.objects[id].zone = 'library';
            g.zones.library[p].push(id);
        }
        g.zones.hand[p] = [];
    }
    const put = (p, name, zone, label)=>{__u[3628]=1;
        if (!g.cards[name]) g.cards = {
            ...g.cards,
            [name]: table[name]
        };
        const o = createObject(g, name, p, zone);
        if (zone === 'battlefield') o.sick = false;
        if (label) placed[`${p} ${label}`] = o.id;
        return o;
    };
    const attach = (o, to)=>{__u[3629]=1;
        o.attachedTo = {
            id: to.id,
            zcc: to.zcc
        };
    };
    const field = (p, lands, rest)=>{__u[3630]=1;
        for (const name of lands)put(p, name, 'battlefield');
        for (const [name, label] of rest)put(p, name, 'battlefield', label);
    };
    field(ME, [
        ...BASICS.flatMap(([name])=>[
                name,
                name,
                name
            ]),
        'Sandbox Glacier',
        'Sandbox Tower',
        'Sandbox Tower'
    ], [
        [
            'Sandbox Bear',
            'bear'
        ],
        [
            'Sandbox Soldier',
            'soldier'
        ],
        [
            'Sandbox Drake',
            'drake'
        ],
        [
            'Sandbox Giant',
            'giant'
        ],
        [
            'Sandbox Shapeshifter',
            'shapeshifter'
        ],
        [
            'Sandbox Shapeshifter',
            'second shapeshifter'
        ],
        [
            'Sandbox Golem',
            'golem'
        ],
        [
            'Sandbox Wall',
            'wall'
        ],
        [
            'Sandbox Relic',
            'relic'
        ],
        [
            'Sandbox Blade',
            'blade'
        ],
        [
            'Sandbox Shrine',
            'shrine'
        ],
        [
            'Sandbox Aura',
            'aura'
        ],
        [
            'Sandbox Walker',
            'walker'
        ]
    ]);
    field(P2, [
        ...BASICS.flatMap(([name])=>[
                name,
                name
            ]),
        'Sandbox Tower',
        'Sandbox Tower'
    ], [
        [
            'Sandbox Bear',
            'bear'
        ],
        [
            'Sandbox Zombie',
            'zombie'
        ],
        [
            'Sandbox Wall',
            'wall'
        ],
        [
            'Sandbox Drake',
            'drake'
        ],
        [
            'Sandbox Giant',
            'giant'
        ],
        [
            'Sandbox Golem',
            'golem'
        ],
        [
            'Sandbox Hero',
            'hero'
        ],
        [
            'Sandbox Knight',
            'knight'
        ],
        [
            'Sandbox Relic',
            'relic'
        ],
        [
            'Sandbox Idol',
            'idol'
        ],
        [
            'Sandbox Blade',
            'blade'
        ],
        [
            'Sandbox Shrine',
            'shrine'
        ],
        [
            'Sandbox Aura',
            'aura'
        ],
        [
            'Sandbox Walker',
            'walker'
        ]
    ]);
    field(P3, [
        'Forest',
        'Mountain'
    ], [
        [
            'Sandbox Bear',
            'bear'
        ],
        [
            'Sandbox Goblin',
            'goblin'
        ],
        [
            'Sandbox Relic',
            'relic'
        ],
        [
            'Sandbox Shrine',
            'shrine'
        ]
    ]);
    const at = (label)=>g.objects[placed[label]];
    at('p1 soldier').tapped = true;
    at('p1 relic').tapped = true;
    at('p2 zombie').tapped = true;
    for (const p of [
        ME,
        P2
    ])Object.values(g.objects).findLast((o)=>o.zone === 'battlefield' && o.controller === p && o.card === 'Sandbox Tower').tapped = true;
    const commander = g.zones.command.map((id)=>g.objects[id]).find((o)=>o.owner === ME && o.commander);
    if (commander) {__u[3631]=1;
        g.zones.command.splice(g.zones.command.indexOf(commander.id), 1);
        g.zones.battlefield.push(commander.id);
        Object.assign(commander, {
            zone: 'battlefield',
            sick: false,
            baseController: ME
        });
        placed['p1 commander'] = commander.id;
    }
    at('p1 shapeshifter').counters['+1/+1'] = 1;
    attach(at('p1 blade'), at('p1 bear'));
    attach(at('p1 aura'), at('p1 drake'));
    attach(at('p2 aura'), at('p2 bear'));
    at('p1 walker').counters.loyalty = 4;
    at('p2 walker').counters.loyalty = 4;
    const events = [];
    for (const p of [
        ME,
        P2
    ]){__u[3632]=1;
        const [token] = createTokens(g, p, SOLDIER_TOKEN, 1, events);
        token.sick = false;
        placed[`${p} token`] = token.id;
    }
    createTokens(g, ME, TREASURE_TOKEN, 1, events)[0].sick = false;
    for (const [name, label] of [
        [
            'Forest',
            'land'
        ],
        [
            'Sandbox Bear',
            'creature'
        ],
        [
            'Sandbox Bolt',
            'instant'
        ],
        [
            'Sandbox Relic',
            'artifact'
        ]
    ])put(ME, name, 'hand', `hand ${label}`);
    for (const [name, label] of [
        [
            'Mountain',
            'land'
        ],
        [
            'Sandbox Golem',
            'creature'
        ],
        [
            'Sandbox Bolt',
            'instant'
        ],
        [
            'Sandbox Insight',
            'blue instant'
        ],
        [
            'Sandbox Omen',
            'enchantment'
        ],
        [
            'Sandbox Lesson',
            'sorcery'
        ]
    ])put(P2, name, 'hand', `hand ${label}`);
    for (const [name, label] of [
        [
            'Forest',
            'land'
        ],
        [
            'Sandbox Bear',
            'creature'
        ],
        [
            'Sandbox Bolt',
            'instant'
        ]
    ])put(P3, name, 'hand', `hand ${label}`);
    for (const p of SEATS){__u[3633]=1;
        for (const name of [
            'Sandbox Bear',
            'Sandbox Zombie',
            'Sandbox Hero',
            'Sandbox Bolt',
            'Sandbox Lesson',
            'Sandbox Relic',
            'Sandbox Shrine',
            'Forest',
            'Sandbox Walker'
        ])put(p, name, 'graveyard');
        put(p, 'Sandbox Bear', 'exile');
    }
    return placed;
}
const DECK = [
    ...BASICS.flatMap(([name])=>[
            name,
            name
        ]),
    'Sandbox Tower',
    'Sandbox Tower',
    ...Array.from({
        length: 4
    }, ()=>'Sandbox Bear'),
    ...[
        'Sandbox Soldier',
        'Sandbox Drake',
        'Sandbox Zombie',
        'Sandbox Goblin',
        'Sandbox Golem',
        'Sandbox Relic',
        'Sandbox Shrine',
        'Sandbox Aura',
        'Sandbox Bolt',
        'Sandbox Lesson'
    ].flatMap((n)=>[
            n,
            n
        ]),
    'Sandbox Giant',
    'Sandbox Shapeshifter',
    'Sandbox Blade',
    'Sandbox Idol',
    'Sandbox Walker',
    'Sandbox Hero',
    'Sandbox Bolt',
    'Sandbox Lesson',
    'Sandbox Relic',
    'Sandbox Commander'
];
const object = (id)=>({
        kind: 'object',
        object: id
    });
export function buildBoards(extra = {}) {__u[3634]=1;
    const cards = {
        ...extra,
        ...sandboxCards()
    };
    let g = createGame({
        players: SEATS.map((id)=>({
                id,
                name: id === ME ? 'You' : id === P2 ? 'Opponent' : 'Other opponent',
                deck: DECK,
                commanders: [
                    'Sandbox Commander'
                ]
            })),
        cards,
        seed: 20261114,
        format: 'commander',
        firstPlayer: ME
    }).state;
    g = advance(g, (s)=>s.turn >= 10 && s.active === ME && s.step === 'main1' && s.priority === ME && !s.pending && !s.stack.length);
    const toPlayer = (p)=>({
            kind: 'player',
            player: p
        });
    const waiting = (step)=>(s)=>s.step === step && s.priority === ME && !s.pending && !s.stack.length;
    const main = copyOf(g);
    const a = populate(main, cards);
    let mine = must(main, {
        type: 'cast',
        player: ME,
        object: a['p1 hand creature'],
        autoTap: true
    });
    mine = must(mine, {
        type: 'cast',
        player: ME,
        object: a['p1 hand instant'],
        autoTap: true,
        targets: [
            [
                object(a['p2 bear'])
            ]
        ]
    });
    if (mine.priority !== ME || mine.stack.length !== 2) throw new Error('sandbox setup: my own stack is not as built');
    const myCombat = (s)=>s.pending?.kind === 'declare_attackers' ? {
            kind: 'declare_attackers',
            attacks: [
                a['p1 bear'],
                a['p1 drake'],
                a['p1 giant']
            ].map((attacker)=>({
                    attacker,
                    target: toPlayer(P2)
                }))
        } : s.pending?.kind === 'declare_blockers' && s.pending.player === P2 ? {
            kind: 'declare_blockers',
            blocks: [
                {
                    blocker: a['p2 golem'],
                    attacker: a['p1 giant']
                }
            ]
        } : undefined;
    const charging = advance(main, waiting('declare_attackers'), myCombat);
    const attacking = advance(charging, waiting('declare_blockers'), myCombat);
    const aftermath = advance(attacking, waiting('main2'), myCombat);
    g = advance(g, (s)=>s.active === P2 && s.step === 'main1' && s.priority === P2 && !s.pending && !s.stack.length);
    const theirs = copyOf(g);
    const b = populate(theirs, cards);
    const theirCombat = (s)=>s.pending?.kind === 'declare_attackers' ? {
            kind: 'declare_attackers',
            attacks: [
                b['p2 bear'],
                b['p2 drake']
            ].map((attacker)=>({
                    attacker,
                    target: toPlayer(ME)
                }))
        } : s.pending?.kind === 'declare_blockers' && s.pending.player === ME ? {
            kind: 'declare_blockers',
            blocks: [
                {
                    blocker: b['p1 golem'],
                    attacker: b['p2 bear']
                }
            ]
        } : undefined;
    const attacked = advance(theirs, waiting('declare_attackers'), theirCombat);
    const defending = advance(attacked, waiting('declare_blockers'), theirCombat);
    let respond = copyOf(theirs);
    respond.players[P2].pool = {
        ...respond.players[P2].pool,
        W: 1,
        U: 1,
        B: 1,
        R: 1,
        C: 6
    };
    respond = must(respond, {
        type: 'cast',
        player: P2,
        object: b['p2 hand creature'],
        autoTap: true
    });
    respond = must(respond, {
        type: 'cast',
        player: P2,
        object: b['p2 hand instant'],
        autoTap: true,
        targets: [
            [
                object(b['p1 soldier'])
            ]
        ]
    });
    respond = must(respond, {
        type: 'cast',
        player: P2,
        object: b['p2 hand blue instant'],
        autoTap: true,
        targets: [
            [
                toPlayer(P2)
            ]
        ]
    });
    respond = must(respond, {
        type: 'cast',
        player: P2,
        object: b['p2 hand enchantment'],
        autoTap: true
    });
    const idol = legalActions(respond, P2).find((x)=>x.type === 'activate' && x.object === b['p2 idol']);
    if (!idol || idol.type !== 'activate') throw new Error("sandbox setup: the opponent's ability isn't offered");
    respond = must(respond, {
        ...idol,
        targets: [
            [
                toPlayer(ME)
            ]
        ]
    });
    const stack = respond.stack.length;
    respond = advance(respond, (s)=>s.priority === ME && !s.pending);
    if (respond.stack.length !== stack || stack !== 5) throw new Error('sandbox setup: the stack to respond to is not as built');
    return [
        {
            name: 'main',
            g: main,
            stack: 0
        },
        {
            name: 'respond',
            g: respond,
            stack
        },
        {
            name: 'mine',
            g: mine,
            stack: 2
        },
        {
            name: 'charging',
            g: charging,
            stack: 0
        },
        {
            name: 'attacking',
            g: attacking,
            stack: 0
        },
        {
            name: 'aftermath',
            g: aftermath,
            stack: 0
        },
        {
            name: 'attacked',
            g: attacked,
            stack: 0
        },
        {
            name: 'defending',
            g: defending,
            stack: 0
        }
    ];
}
function labels(states, self) {__u[3635]=1;
    const out = new Map();
    const groups = new Map();
    for (const g of states){__u[3636]=1;
        for (const o of Object.values(g.objects)){__u[3637]=1;
            if (out.has(o.id)) continue;
            out.set(o.id, '');
            const key = `${o.token ? 'token ' : ''}${g.cards[o.card]?.name ?? o.card}@${o.owner}`;
            groups.set(key, [
                ...groups.get(key) ?? [],
                o
            ]);
        }
    }
    for (const [key, os] of groups){__u[3638]=1;
        os.sort((x, y)=>Number(x.id.slice(1)) - Number(y.id.slice(1)));
        os.forEach((o, i)=>out.set(o.id, os.length > 1 ? `${key}#${i + 1}` : key));
    }
    if (self) out.set(self, 'self');
    return (id)=>out.get(id) ?? id;
}
const named = (text, label)=>text.replace(/\bo\d+\b/g, (id)=>label(id));
const SKIP_STATE = new Set([
    'cards',
    'players',
    'objects',
    'zones',
    'priority',
    'passed',
    'clock',
    'nextId',
    'rng',
    'stack',
    'turnLog',
    'lastTurnLog',
    'history',
    'lastHistory',
    'lastKnown',
    'resolving',
    'triggers',
    'heldEvents',
    'castNames',
    'lastTurnSpells'
]);
const SKIP_OBJECT = new Set([
    'timestamp',
    'zcc',
    'arrived',
    'counterStamps',
    'sick',
    'id',
    'cast',
    'baseController',
    'x'
]);
export function differences(before, after, label) {__u[3639]=1;
    const out = [];
    const short = (v)=>{__u[3640]=1;
        const s = v === undefined ? '∅' : named(typeof v === 'string' ? v : JSON.stringify(v), label);
        return s.length > 48 ? `${s.slice(0, 45)}…` : s;
    };
    const empty = (v)=>v === undefined || v === null || typeof v === 'object' && !Object.keys(v).length;
    const walk = (path, x, y, skip)=>{__u[3641]=1;
        if (x === y || empty(x) && empty(y)) return;
        const jx = JSON.stringify(x);
        const jy = JSON.stringify(y);
        if (jx === jy) return;
        if (Array.isArray(x) && Array.isArray(y)) {__u[3642]=1;
            if (x.length !== y.length) {__u[3643]=1;
                const kinds = (y.length > x.length ? y.slice(x.length) : x.slice(y.length)).map((e)=>e && typeof e === 'object' ? String(e.type ?? e.kind ?? '') : '').filter(Boolean);
                out.push(`${path}: ${x.length}→${y.length}${kinds.length ? ` (${[
                    ...new Set(kinds)
                ].join(', ')})` : ''}`);
                return;
            }
            x.forEach((e, i)=>walk(`${path}[${i}]`, e, y[i]));
            return;
        }
        if (x && y && typeof x === 'object' && typeof y === 'object' && !Array.isArray(x) && !Array.isArray(y)) {__u[3644]=1;
            const keys = [
                ...new Set([
                    ...Object.keys(x),
                    ...Object.keys(y)
                ])
            ].sort();
            for (const k of keys)if (!skip?.has(k)) walk(`${path}${path.endsWith(':') ? ' ' : '.'}${k}`, x[k], y[k]);
            return;
        }
        out.push(`${path} ${short(x)}→${short(y)}`);
    };
    for (const p of before.order)walk(p, before.players[p], after.players[p]);
    const ids = [
        ...new Set([
            ...Object.keys(before.objects),
            ...Object.keys(after.objects)
        ])
    ].sort((x, y)=>Number(x.slice(1)) - Number(y.slice(1)));
    for (const id of ids){__u[3645]=1;
        const x = before.objects[id];
        const y = after.objects[id];
        if (!x && y) out.push(`+${label(id)} (${y.zone}${y.tapped ? ', tapped' : ''}${Object.keys(y.counters).length ? `, ${short(y.counters)}` : ''})`);
        else if (x && !y) out.push(`-${label(id)}`);
        else walk(`${label(id)}:`, x, y, SKIP_OBJECT);
    }
    for (const p of before.order){__u[3646]=1;
        const x = before.zones.library[p] ?? [];
        const y = after.zones.library[p] ?? [];
        const kept = new Set(x.filter((id)=>y.includes(id)));
        if (x.filter((id)=>kept.has(id)).join() !== y.filter((id)=>kept.has(id)).join()) out.push(`${p}.library reordered`);
    }
    for (const k of [
        ...new Set([
            ...Object.keys(before),
            ...Object.keys(after)
        ])
    ].sort()){__u[3647]=1;
        if (!SKIP_STATE.has(k)) walk(k, before[k], after[k]);
    }
    return out;
}
const QUIET_EVENTS = new Set([
    'priority',
    'passed'
]);
const DROP_EVENT_KEYS = new Set([
    'zcc',
    'fromZcc',
    'sourceZcc',
    'manaBefore',
    'entry'
]);
function eventText(e, label) {__u[3648]=1;
    if (e.type === 'resolved' || e.type === 'fizzled') {__u[3649]=1;
        const entry = e.entry;
        return `${e.type} ${entry.kind === 'spell' ? label(entry.object) : `"${entry.text}"`}`;
    }
    return named(JSON.stringify(e, (k, v)=>DROP_EVENT_KEYS.has(k) ? undefined : v), label);
}
const sha = (text)=>createHash('sha1').update(text).digest('hex').slice(0, 12);
const ART = new Set([
    'img',
    'artist'
]);
const tokenIds = (text, g)=>text.replace(/token:[^":]+:[0-9a-z]+/g, (id)=>{__u[3650]=1;
        const def = g.cards[id];
        return def ? `token:${def.name}:${sha(JSON.stringify(def.faces, (k, v)=>ART.has(k) ? undefined : v))}` : id;
    });
const FLOOD = {
    W: 30,
    U: 30,
    B: 30,
    R: 30,
    G: 30,
    C: 30
};
function addToZone(g, card, zone) {__u[3651]=1;
    const key = g.cards[card.name] && g.cards[card.name] !== card ? `checked:${card.name}` : card.name;
    g.cards = {
        ...g.cards,
        [key]: card
    };
    return createObject(g, key, ME, zone).id;
}
const isMine = (a, id)=>'object' in a && a.object === id;
function actionLabel(a) {__u[3652]=1;
    switch(a.type){
        case 'cast':__u[3653]=1;
            return `cast${a.face ? ` face ${a.face}` : ''}${a.alt ? ` ${a.alt}` : ''}${a.kicked ? ' kicked' : ''}${a.extras?.length ? ` +${a.extras.join('+')}` : ''}`;
        case 'play_land':__u[3654]=1;
            return `play land${a.face ? ` face ${a.face}` : ''}`;
        case 'activate':__u[3655]=1;
            return `ability ${a.ability}`;
        case 'activate_mana':__u[3656]=1;
            return `mana ${a.ability}`;
        case 'activate_manual':__u[3657]=1;
            return `by hand ${a.line}`;
        case 'unlock':__u[3658]=1;
            return `unlock ${a.half}`;
        default:__u[3659]=1;
            return a.type;
    }
}
function xVariants(g, a) {__u[3660]=1;
    if (a.type !== 'cast' && a.type !== 'activate' || a.xMax === undefined) return [
        a
    ];
    const { xMax, ...rest } = a;
    const least = a.x ?? 0;
    const out = [];
    for (const x of [
        2,
        1
    ]){__u[3661]=1;
        if (x <= least || x > xMax) continue;
        const choice = defaultChoiceAtX(g, a, x);
        if (!choice) continue;
        const { targets: _targets, modes: _modes, costs: _costs, ...bare } = rest;
        out.push({
            ...bare,
            x,
            ...choice
        });
    }
    out.push(rest);
    return out;
}
function modeVariants(g, a) {__u[3662]=1;
    if (a.type !== 'cast' && a.type !== 'activate') return [];
    let menu;
    try {__u[3663]=1;
        menu = choiceModes(g, a);
    } catch  {__u[3664]=1;
        return [];
    }
    if (!menu) return [];
    const usable = menu.options.map((o, i)=>({
            o,
            i
        })).filter(({ o, i })=>!o.manual && !menu.used.includes(i)).map(({ i })=>i);
    const size = Math.max(1, menu.min);
    const sets = [];
    for(let k = 0; k + size <= usable.length; k += size)sets.push(usable.slice(k, k + size));
    const out = [];
    for (const modes of sets){__u[3665]=1;
        if (JSON.stringify(modes) === JSON.stringify(a.modes ?? [])) continue;
        try {__u[3666]=1;
            const prompts = choicePrompts(g, {
                ...a,
                modes
            }, modes);
            if (prompts.some((pr)=>pr.candidates.length < (pr.upTo ? pr.min ?? 0 : pr.count))) continue;
            const { targets: _old, ...rest } = a;
            out.push({
                ...rest,
                modes,
                ...prompts.length ? {
                    targets: bot.samplePrompts(prompts)
                } : {}
            });
        } catch  {__u[3667]=1;}
    }
    return out.slice(0, 5);
}
function retarget(g, a, how) {__u[3668]=1;
    if (a.type !== 'cast' && a.type !== 'activate' || !a.targets?.length) return null;
    try {__u[3669]=1;
        const prompts = choicePrompts(g, a, a.modes);
        if (prompts.length !== a.targets.length) return null;
        const tappedFirst = (t)=>t.kind === 'object' && g.objects[t.object]?.tapped ? 0 : 1;
        const theirsFirst = (t)=>t.kind === 'object' ? g.objects[t.object]?.controller === ME ? 1 : 0 : t.kind === 'player' ? t.player === ME ? 1 : 0 : 0;
        const by = (rank)=>(pr)=>({
                    ...pr,
                    candidates: [
                        ...pr.candidates
                    ].sort((x, y)=>rank(x) - rank(y))
                });
        const turned = how === 'tapped' ? prompts.map(by(tappedFirst)) : how === 'theirs' ? prompts.map(by(theirsFirst)) : prompts.map((pr)=>({
                ...pr,
                candidates: [
                    ...pr.candidates
                ].reverse()
            }));
        const targets = bot.samplePrompts(turned);
        return JSON.stringify(targets) === JSON.stringify(a.targets) ? null : {
            ...a,
            targets
        };
    } catch  {__u[3670]=1;
        return null;
    }
}
const ROUTINE = new Set([
    'priority',
    'passed',
    'resolved',
    'fizzled',
    'step'
]);
function play(board, start, self, action, label, offered) {__u[3671]=1;
    const issues = [];
    const warnings = [];
    const notes = [];
    const events = [];
    const run = {
        label,
        board: board.name,
        outcome: 'unfinished',
        did: [],
        fp: ''
    };
    spared = new Set([
        self
    ]);
    const fail = (outcome, issue)=>{__u[3672]=1;
        run.outcome = outcome;
        if (issue) issues.push(`${label}: ${issue}`);
        run.fp = sha(JSON.stringify([
            label,
            board.name,
            outcome,
            issue ?? ''
        ]));
        return {
            run,
            issues,
            warnings,
            notes,
            events,
            self,
            nothing: false
        };
    };
    const crash = (err)=>fail('crash', `crash: ${String(err.message ?? err).split('\n')[0]}`);
    let g;
    try {__u[3673]=1;
        const r = apply(start, action);
        if (!r.ok) {__u[3674]=1;
            if (offered) return fail('refused', `offered, then refused: ${r.error}`);
            return {
                ...fail('not tried'),
                refused: r.error
            };
        }
        g = r.state;
        events.push(...r.events);
    } catch (err) {__u[3675]=1;
        return crash(err);
    }
    const cast = g;
    const own = events.length;
    let asked = 0;
    let agreed = 0;
    let byHand = false;
    for(let step = 0;; step++){__u[3676]=1;
        const bad = checkInvariants(g) ?? checkRules(g);
        if (bad) return fail('broken state', `broken state: ${named(bad, labels([
            g
        ], self))}`);
        if (g.over) break;
        if (step > 150) return fail('never settles', 'never settles: 150 choices and passes later it is still going');
        let next;
        if (g.pending) {__u[3677]=1;
            asked++;
            if (g.pending.kind === 'manual_resolution') byHand = true;
            const answer = bot.answerFor(g);
            if (!answer) return fail('stuck', `no answer to give for the choice "${g.pending.kind}"`);
            let a = answer.answer;
            if (a.kind === 'may' && a.yes || a.kind === 'pay' && a.pay) {__u[3678]=1;
                if (++agreed > 4) a = a.kind === 'may' ? {
                    kind: 'may',
                    yes: false
                } : {
                    kind: 'pay',
                    pay: false
                };
            }
            next = {
                type: 'choose',
                player: answer.player,
                answer: a
            };
        } else if (g.stack.length > board.stack) {__u[3679]=1;
            if (!g.priority) return fail('stuck', 'something is on the stack and nobody has priority');
            next = {
                type: 'pass',
                player: g.priority
            };
        } else break;
        try {__u[3680]=1;
            let r = apply(g, next);
            if (!r.ok && next.type === 'choose') {__u[3681]=1;
                const kind = next.answer.kind;
                const no = kind === 'pay' ? {
                    kind: 'pay',
                    pay: false
                } : kind === 'cast_free' ? {
                    kind: 'cast_free',
                    cast: false
                } : kind === 'may' ? {
                    kind: 'may',
                    yes: false
                } : null;
                if (no) r = apply(g, {
                    type: 'choose',
                    player: next.player,
                    answer: no
                });
            }
            for(let k = 0; !r.ok && next.type === 'choose' && k < 16; k++){__u[3682]=1;
                const other = dice.answerFor(g);
                if (other) r = apply(g, {
                    type: 'choose',
                    player: other.player,
                    answer: other.answer
                });
            }
            if (!r.ok) return fail('stuck', next.type === 'choose' ? `the choice "${g.pending?.kind}" can't be answered: ${r.error}` : `passing is refused: ${r.error}`);
            g = r.state;
            events.push(...r.events);
        } catch (err) {__u[3683]=1;
            return crash(err);
        }
    }
    const name = labels([
        cast,
        g
    ], self);
    const o = g.objects[self];
    run.zone = o?.zone ?? 'gone';
    const mine = (e, type)=>e.type === type && (action.type === 'cast' ? e.entry.kind === 'spell' && e.entry.object === self : e.entry.kind === 'ability' && e.entry.source.id === self);
    const fizzled = events.some((e)=>mine(e, 'fizzled'));
    const resolved = events.some((e)=>mine(e, 'resolved'));
    const countered = events.some((e)=>e.type === 'countered' && e.object === self);
    const stacked = action.type === 'cast' || action.type === 'activate' || action.type === 'activate_manual';
    run.outcome = !stacked ? action.type === 'play_land' ? 'played' : 'done' : fizzled ? 'fizzled' : countered ? 'countered' : resolved ? 'resolved' : 'not resolved';
    if (g.over) run.outcome += ', game over';
    if (byHand) warnings.push(`${label}: asks to be resolved by hand`);
    const did = differences(cast, g, name).map((line)=>tokenIds(line, g));
    const told = events.filter((e)=>!QUIET_EVENTS.has(e.type)).map((e)=>tokenIds(eventText(e, name), g));
    const effects = did.filter((line)=>!line.startsWith('self: zone stack→'));
    run.did = effects.slice(0, 8).map((line)=>line.length > 90 ? `${line.slice(0, 87)}…` : line);
    if (effects.length > 8) run.did.push(`… and ${effects.length - 8} more`);
    run.fp = sha(JSON.stringify([
        label,
        board.name,
        run.outcome,
        run.zone,
        did,
        told
    ]));
    if (tracing) run.trace = [
        named(JSON.stringify(action), name),
        ...told
    ];
    const later = events.slice(own).some((e)=>!ROUTINE.has(e.type) && !(e.type === 'moved' && e.object === self && e.from === 'stack'));
    const arrived = action.type === 'cast' && events.some((e)=>e.type === 'moved' && e.object === self && e.to === 'battlefield');
    let nothing = false;
    if (action.type === 'activate_mana') {__u[3684]=1;
        if (!events.some((e)=>e.type === 'mana_added')) notes.push(`${label}: adds no mana on this board`);
    } else if (stacked && run.outcome === 'resolved' && !arrived && !effects.length && !later && !asked) nothing = true;
    return {
        run,
        issues,
        warnings,
        notes,
        end: g,
        events,
        self,
        nothing,
        action,
        start,
        own
    };
}
function attempt(board, fresh, listed, label) {__u[3685]=1;
    const s = fresh();
    const variants = xVariants(s.g, listed);
    let first = variants.at(-1);
    let p = null;
    let refusedX = '';
    for (const v of variants){__u[3686]=1;
        const t = v === variants[0] ? s : fresh();
        const q = play(board, t.g, t.id, v, label, v === variants.at(-1));
        if (q.refused !== undefined) {__u[3687]=1;
            refusedX ||= q.refused;
            continue;
        }
        first = v;
        p = q;
        break;
    }
    if (!p) throw new Error('unreachable: the listed action is always played');
    if (refusedX && first === variants.at(-1)) p.issues.push(`${label}: X can only be ${listed.x ?? 0}, though up to ${listed.xMax} is offered: ${refusedX}`);
    if (!p.nothing && p.run.outcome !== 'fizzled') return p;
    for (const how of [
        'tapped',
        'theirs',
        'last'
    ]){__u[3688]=1;
        const t = fresh();
        const again = retarget(t.g, first, how);
        if (!again) continue;
        const q = play(board, t.g, t.id, again, label, false);
        if (q.refused !== undefined) continue;
        if (q.issues.length || !q.nothing && q.run.outcome !== 'fizzled') return q;
    }
    if (p.nothing) p.warnings.push(`${label}: resolved and changed nothing`);
    else p.warnings.push(`${label}: fizzles as the engine lists it`);
    return p;
}
function leftAsItArrived(g, self, events, face) {__u[3689]=1;
    const entered = events.some((e)=>e.type === 'moved' && e.object === self && e.to === 'battlefield');
    const left = events.find((e)=>e.type === 'moved' && e.object === self && e.from === 'battlefield');
    if (!entered || !left || left.type !== 'moved') return null;
    if (events.some((e)=>e.type === 'sacrificed' && e.object === self)) return null;
    const last = g.lastKnown?.[self];
    if (!last || left.to !== 'graveyard') return null;
    const types = last.types ?? [];
    if (types.includes('Creature') && last.toughness <= 0) return `enters and dies with ${last.toughness} toughness${face.toughness !== undefined && /\*/.test(face.toughness) ? ` (printed ${face.power}/${face.toughness})` : ''}`;
    if (types.includes('Planeswalker') && !(last.counters?.loyalty ?? 0)) return 'enters with no loyalty and is put into the graveyard';
    if (types.includes('Battle') && !(last.counters?.defense ?? 0)) return 'enters with no defense and is put into the graveyard';
    if ((last.subtypes ?? []).includes('Aura') && !last.attachedTo && !last.enchantedPlayer) return 'enters attached to nothing and is put into the graveyard';
    return null;
}
let tracing = false;
const firstLine = (err)=>String(err.message ?? err).split('\n')[0];
export function prepare(pool) {__u[3690]=1;
    learnCreatureTypes(pool);
    return [
        ...CREATURE_TYPES
    ].sort();
}
export function checkCard(card, boards, opts = {}) {__u[3691]=1;
    const t0 = performance.now();
    const issues = [];
    const warnings = [];
    const notes = [];
    const runs = [];
    const limit = opts.maxRuns ?? 10;
    tracing = Boolean(opts.trace);
    forgetCards();
    learnCreatureTypes([
        card
    ]);
    const main = boards[0];
    const unread = card.faces.some((f)=>f.unparsed.length > 0 || (f.manualKeywords?.length ?? 0) > 0);
    seed = 1;
    const fresh = (board, zone, flood)=>()=>{__u[3692]=1;
            const g = copyOf(board.g);
            if (flood) g.players[ME].pool = {
                ...g.players[ME].pool,
                ...FLOOD
            };
            return {
                g,
                id: addToZone(g, card, zone)
            };
        };
    const offers = (g, id)=>legalActions(g, ME).filter((a)=>isMine(a, id) && a.type !== 'activate_manual');
    const kindsOf = (acts)=>{__u[3693]=1;
        const kinds = new Map();
        for (const a of acts)if (!kinds.has(actionLabel(a))) kinds.set(actionLabel(a), a);
        return kinds;
    };
    const keep = (p)=>{__u[3694]=1;
        warnings.push(...p.warnings);
        notes.push(...p.notes);
        if (p.refused !== undefined) {__u[3695]=1;
            warnings.push(`${p.run.label}: these choices, each listed as possible, are refused together: ${p.refused}`);
            return;
        }
        runs.push(p.run);
        if (opts.watch && p.end && p.start && p.action) opts.watch({
            label: p.run.label,
            outcome: p.run.outcome,
            action: p.action,
            self: p.self,
            start: p.start,
            end: p.end,
            events: p.events.slice(p.own ?? 0)
        });
        issues.push(...p.issues);
    };
    let found = null;
    try {__u[3696]=1;
        for (const flood of [
            false,
            true
        ]){__u[3697]=1;
            for (const board of boards){__u[3698]=1;
                const { g, id } = fresh(board, 'hand', flood)();
                const acts = offers(g, id);
                if (acts.length) {__u[3699]=1;
                    found = {
                        board,
                        flood,
                        acts
                    };
                    break;
                }
            }
            if (found) break;
        }
    } catch (err) {__u[3700]=1;
        issues.push(`crash listing what can be done with it: ${firstLine(err)}`);
    }
    let onBattlefield = null;
    if (found) {__u[3701]=1;
        const { flood } = found;
        if (flood) notes.push('costs more mana of one color than the board has lands for');
        for (const [label, listed] of kindsOf(found.acts)){__u[3702]=1;
            if (runs.length >= limit) break;
            let board = found.board;
            let p = attempt(board, fresh(board, 'hand', flood), listed, label);
            if (p.warnings.some((w)=>w.endsWith('resolved and changed nothing'))) {__u[3703]=1;
                for (const other of boards.slice(boards.indexOf(board) + 1)){__u[3704]=1;
                    try {__u[3705]=1;
                        const s = fresh(other, 'hand', flood)();
                        const same = offers(s.g, s.id).find((a)=>actionLabel(a) === label);
                        if (!same) continue;
                        const q = attempt(other, fresh(other, 'hand', flood), same, label);
                        if (q.issues.length || !q.nothing) {__u[3706]=1;
                            p = q;
                            board = other;
                            break;
                        }
                    } catch (err) {__u[3707]=1;
                        issues.push(`crash listing what can be done with it: ${firstLine(err)}`);
                    }
                }
            }
            keep(p);
            const action = listed;
            if (p.end) {__u[3708]=1;
                const face = card.faces[action.type === 'cast' || action.type === 'play_land' ? action.face ?? 0 : 0] ?? card.faces[0];
                if (action.type === 'cast' && p.run.outcome === 'resolved' && p.run.zone !== 'battlefield') {__u[3709]=1;
                    const why = leftAsItArrived(p.end, p.self, p.events, face);
                    if (why && unread) issues.push(`${label}: ${why}, and a line the engine can't read is what it would need`);
                    else if (why) warnings.push(`${label}: ${why} on this board`);
                }
                if (!onBattlefield && p.end.objects[p.self]?.zone === 'battlefield' && board.name === 'main' && !p.end.over && !p.end.pending && !p.end.stack.length && p.end.priority === ME) onBattlefield = {
                    g: p.end,
                    id: p.self
                };
            }
            if (board === found.board) {__u[3710]=1;
                const s = fresh(board, 'hand', flood)();
                for (const v of modeVariants(s.g, xVariants(s.g, listed).at(-1))){__u[3711]=1;
                    if (runs.length >= limit) break;
                    const t = fresh(board, 'hand', flood)();
                    keep(play(board, t.g, t.id, v, `${label} modes ${v.modes?.join('+')}`, false));
                }
            }
        }
    } else if (!issues.length) {__u[3712]=1;
        const { g, id } = fresh(main, 'hand', true)();
        let why = '';
        try {__u[3713]=1;
            const land = card.faces[0].types.includes('Land') && !card.faces[0].manaCost;
            const r = apply(g, land ? {
                type: 'play_land',
                player: ME,
                object: id
            } : {
                type: 'cast',
                player: ME,
                object: id,
                autoTap: true
            });
            why = r.ok ? 'the engine would take it, and never lists it' : r.error;
        } catch (err) {__u[3714]=1;
            why = `crash: ${firstLine(err)}`;
        }
        if (/has no mana cost, so it can[’']t be cast this way/.test(why)) notes.push('has no mana cost: it is not cast from a hand');
        else if (/can[’']t be cast now\.?$/.test(why)) notes.push('no board meets its condition to be cast');
        else if (/^Choose /.test(why)) notes.push(`no board has what it needs (${why})`);
        else if (/isn[’']t supported yet/.test(why)) issues.push(`can't be cast: ${why}`);
        else issues.push(`can't be played on any board: ${why}`);
    }
    if (onBattlefield) {__u[3715]=1;
        const base = copyOf(onBattlefield.g);
        const o = base.objects[onBattlefield.id];
        o.sick = false;
        o.tapped = false;
        for (const id of base.zones.battlefield){__u[3716]=1;
            const x = base.objects[id];
            if (x.controller === ME && base.cards[x.card]?.faces[x.face]?.types.includes('Land')) x.tapped = false;
        }
        if (o.counters.loyalty !== undefined) o.counters.loyalty = Math.max(o.counters.loyalty, 20);
        try {__u[3717]=1;
            const kinds = kindsOf(legalActions(base, ME).filter((a)=>(a.type === 'activate' || a.type === 'activate_mana') && a.object === o.id));
            for (const [label, listed] of kinds){__u[3718]=1;
                if (runs.length >= limit + 8) break;
                keep(attempt(main, ()=>({
                        g: base,
                        id: o.id
                    }), listed, label));
                const variants = modeVariants(base, xVariants(base, listed).at(-1));
                for (const v of variants)keep(play(main, base, o.id, v, `${label} modes ${v.modes?.join('+')}`, false));
            }
            const never = [
                ...activatedAbilities(base, o).map((_, i)=>`ability ${i}`),
                ...manaAbilities(base, o).map((_, i)=>`mana ${i}`)
            ].filter((label)=>!kinds.has(label));
            for (const label of never){__u[3719]=1;
                const index = Number(label.split(' ')[1]);
                let why = '';
                try {__u[3720]=1;
                    if (label.startsWith('mana')) {__u[3721]=1;
                        const r = apply(base, {
                            type: 'activate_mana',
                            player: ME,
                            object: o.id,
                            ability: index,
                            autoTap: true
                        });
                        why = r.ok ? 'the engine would take it, and never lists it' : r.error;
                    } else why = whyNotActivated(base, ME, o.id, index) ?? 'the engine would take it, and never lists it';
                } catch (err) {__u[3722]=1;
                    why = `crash: ${firstLine(err)}`;
                }
                notes.push(`${label}: not offered (${why})`);
            }
        } catch (err) {__u[3723]=1;
            issues.push(`crash listing its abilities: ${firstLine(err)}`);
        }
    }
    if (card.faces.some((f)=>/graveyard|flashback|escape|unearth|embalm|eternalize|disturb|jump-start|retrace|aftermath|encore|scavenge|dredge|recover/i.test(f.oracle))) {__u[3724]=1;
        try {__u[3725]=1;
            const s = fresh(main, 'graveyard', false)();
            for (const [label, listed] of [
                ...kindsOf(offers(s.g, s.id))
            ].slice(0, 4))keep(attempt(main, fresh(main, 'graveyard', false), listed, `from graveyard: ${label}`));
        } catch (err) {__u[3726]=1;
            issues.push(`crash listing what it does from the graveyard: ${firstLine(err)}`);
        }
    }
    const unique = (xs)=>[
            ...new Set(xs)
        ];
    return {
        id: card.id,
        name: card.name,
        issues: unique(issues),
        warnings: unique(warnings),
        notes: unique(notes),
        runs,
        fp: sha(JSON.stringify([
            runs.map((r)=>r.fp),
            issues,
            warnings,
            notes
        ])),
        ms: Math.round(performance.now() - t0)
    };
}

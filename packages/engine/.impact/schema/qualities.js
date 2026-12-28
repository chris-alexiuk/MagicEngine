import { SUBTYPES } from './subtypes.js';
const COLOR = {
    white: 'W',
    blue: 'U',
    black: 'B',
    red: 'R',
    green: 'G'
};
const TYPES = {
    artifact: 'Artifact',
    creature: 'Creature',
    enchantment: 'Enchantment',
    instant: 'Instant',
    sorcery: 'Sorcery',
    planeswalker: 'Planeswalker',
    land: 'Land',
    battle: 'Battle'
};
const TYPE_PLURALS = {
    artifacts: 'Artifact',
    creatures: 'Creature',
    enchantments: 'Enchantment',
    instants: 'Instant',
    sorceries: 'Sorcery',
    planeswalkers: 'Planeswalker',
    lands: 'Land',
    battles: 'Battle'
};
const SUPERTYPES = {
    legendary: 'Legendary',
    snow: 'Snow',
    basic: 'Basic'
};
const SUBTYPE_FORMS = (()=>{__u[3480]=1;
    const forms = new Map();
    for (const list of Object.values(SUBTYPES)){__u[3481]=1;
        for (const t of list){__u[3482]=1;
            const l = t.toLowerCase();
            for (const form of [
                l,
                `${l}s`,
                `${l}es`,
                l.replace(/y$/, 'ies'),
                l.replace(/f$/, 'ves')
            ])if (!forms.has(form)) forms.set(form, t);
        }
    }
    return forms;
})();
function subtypeWord(word) {__u[3483]=1;
    return SUBTYPE_FORMS.get(word) ?? null;
}
export const CARD_TYPE_PLURALS = [
    'artifacts',
    'battles',
    'creatures',
    'enchantments',
    'instants',
    'lands',
    'planeswalkers',
    'sorceries'
];
export function cardTypePlural(type) {__u[3484]=1;
    return Object.keys(TYPE_PLURALS).find((k)=>TYPE_PLURALS[k] === type);
}
export function splitQualities(text) {__u[3485]=1;
    return text.toLowerCase().split(/\s*(?:,\s*)?and from\s+|,\s*from\s+/).flatMap((q)=>{__u[3486]=1;
        const parts = q.split(/,\s*(?:and\s+)?|\s+and\s+/);
        return parts.length > 1 && parts.every((p)=>TYPE_PLURALS[p.trim()]) ? parts : [
            q
        ];
    }).map((q)=>q.trim());
}
function readObjects(q) {__u[3487]=1;
    if (TYPE_PLURALS[q]) return {
        types: [
            TYPE_PLURALS[q]
        ]
    };
    const sub = subtypeWord(q);
    if (sub) return {
        subtype: sub
    };
    if (SUPERTYPES[q]) return {
        supertype: SUPERTYPES[q]
    };
    if (q === 'creatures of the chosen type') return {
        types: [
            'Creature'
        ],
        chosenType: true
    };
    if (q === 'creatures your opponents control') return {
        types: [
            'Creature'
        ],
        opponents: true
    };
    if (q === 'ring-bearers') return {
        ringBearer: true
    };
    if (q === 'spells that are one or more colors') return {
        spell: true,
        colored: true
    };
    const counters = /^permanents with (\w+) counters on them$/.exec(q);
    if (counters) return {
        counter: counters[1]
    };
    const adj = /^(non-?)?([\w-]+) (creatures|permanents)$/.exec(q);
    if (adj) {__u[3488]=1;
        const [, non, word, noun] = adj;
        const base = noun === 'creatures' ? {
            types: [
                'Creature'
            ]
        } : {};
        const st = subtypeWord(word) ?? subtypeWord(`${word}s`);
        if (non) return st ? {
            ...base,
            notSubtype: st
        } : null;
        if (st) return {
            ...base,
            subtype: st
        };
        if (SUPERTYPES[word]) return {
            ...base,
            supertype: SUPERTYPES[word]
        };
        if (COLOR[word]) return {
            ...base,
            color: COLOR[word]
        };
        if (TYPES[word] && noun === 'creatures') return {
            types: [
                TYPES[word],
                'Creature'
            ]
        };
    }
    return null;
}
export function readQuality(q) {__u[3489]=1;
    if (q === 'everything') return {
        kind: 'everything'
    };
    if (COLOR[q]) return {
        kind: 'color',
        color: COLOR[q]
    };
    if (q === 'each color' || q === 'all colors') return {
        kind: 'colored'
    };
    if (q === 'multicolored' || q === 'monocolored' || q === 'colorless') return {
        kind: q
    };
    if (q === 'the chosen color' || q === 'that color') return {
        kind: 'chosen_color'
    };
    if (q === 'the color of your choice') return {
        kind: 'choice',
        chooser: 'you'
    };
    if (q === "the color of its controller's choice") return {
        kind: 'choice',
        chooser: 'its_controller'
    };
    if (q === 'colorless or from the color of your choice') return {
        kind: 'choice',
        chooser: 'you',
        colorless: true
    };
    if (q === 'artifacts or from the color of your choice') return {
        kind: 'choice',
        chooser: 'you',
        artifacts: true
    };
    if (q === 'the card type of your choice') return {
        kind: 'type_choice'
    };
    const mv = /^mana value (\d+)(?: or (less|greater))?$/.exec(q);
    if (mv) return {
        kind: 'mana_value',
        n: Number(mv[1]),
        cmp: mv[2] === 'less' ? 'lte' : mv[2] === 'greater' ? 'gte' : 'eq'
    };
    if (q === 'each of your opponents') return {
        kind: 'opponents'
    };
    if (q === 'activated and triggered abilities') return {
        kind: 'abilities'
    };
    if (q === 'the chosen player') return {
        kind: 'chosen_player'
    };
    if (q === 'the chosen card type') return {
        kind: 'chosen_card_type'
    };
    if (q === 'the chosen card name' || q === 'the chosen name') return {
        kind: 'chosen_name'
    };
    if (q === 'each of its colors') return {
        kind: 'its_colors'
    };
    if (q === 'each color among permanents you control') return {
        kind: 'colors_among_yours'
    };
    const among = /^each mana value among (artifacts|creatures|permanents) you control$/.exec(q);
    if (among) return {
        kind: 'mana_values_among_yours',
        type: among[1] === 'permanents' ? '' : TYPE_PLURALS[among[1]]
    };
    if (q === "each color that's not in your commander's color identity") return {
        kind: 'outside_identity'
    };
    const objects = readObjects(q);
    return objects ? {
        kind: 'objects',
        match: objects
    } : null;
}
export function qualitiesRead(text) {__u[3490]=1;
    return splitQualities(text).every((q)=>readQuality(q) !== null);
}

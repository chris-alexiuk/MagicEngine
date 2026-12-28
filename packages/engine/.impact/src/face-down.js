const WARD_2 = {
    id: 'ward',
    cost: '{2}',
    abilities: [
        {
            kind: 'triggered',
            text: 'Ward {2}',
            trigger: {
                type: 'becomes_target',
                subject: {
                    ref: 'self'
                },
                by: 'opponent'
            },
            effects: [
                {
                    type: 'unless_pays',
                    payer: {
                        ref: 'trigger_player'
                    },
                    cost: '{2}',
                    effects: [
                        {
                            type: 'counter',
                            what: {
                                ref: 'trigger_object'
                            }
                        }
                    ]
                }
            ]
        }
    ]
};
function face(ward) {__u[1951]=1;
    return {
        name: '',
        manaCost: '',
        typeLine: 'Creature',
        supertypes: [],
        types: [
            'Creature'
        ],
        subtypes: [],
        oracle: ward ? 'Ward {2}' : '',
        power: '2',
        toughness: '2',
        colors: [],
        keywords: ward ? [
            WARD_2
        ] : [],
        abilities: [],
        unparsed: []
    };
}
export const FACE_DOWN = 'face-down';
export const FACE_DOWN_WARD = 'face-down-ward';
const DEFS = Object.fromEntries([
    FACE_DOWN,
    FACE_DOWN_WARD
].map((key)=>[
        key,
        {
            id: key,
            name: '',
            layout: 'normal',
            cmc: 0,
            colorIdentity: [],
            faces: [
                face(key === FACE_DOWN_WARD)
            ],
            legal: {},
            set: '',
            rarity: '',
            automation: 'full'
        }
    ]));
export function faceDownKindOf(f) {__u[1952]=1;
    return f === DEFS[FACE_DOWN].faces[0] ? 'morph' : f === DEFS[FACE_DOWN_WARD].faces[0] ? 'disguise' : undefined;
}
export function faceDownKey(o) {__u[1953]=1;
    return o.faceDown === 'disguise' || o.faceDown === 'cloak' ? FACE_DOWN_WARD : FACE_DOWN;
}
export function faceDownFace(o) {__u[1954]=1;
    return DEFS[faceDownKey(o)].faces[0];
}
export function faceDownDef(key) {__u[1955]=1;
    return DEFS[key];
}
export function ensureFaceDownDefs(g) {__u[1956]=1;
    for (const [key, def] of Object.entries(DEFS))g.cards[key] ??= def;
}
export const FACE_DOWN_KEYWORDS = [
    'morph',
    'megamorph',
    'disguise'
];

export function rngFrom(seed) {__u[3060]=1;
    if (typeof seed === 'number') return seed | 0;
    let words;
    if (/^[0-9a-f]{32}$/i.test(seed)) words = [
        0,
        8,
        16,
        24
    ].map((i)=>parseInt(seed.slice(i, i + 8), 16) | 0);
    else {__u[3061]=1;
        words = [
            1779033703,
            3144134277,
            1013904242,
            2773480762
        ];
        for(let i = 0; i < seed.length; i++){__u[3062]=1;
            const k = seed.charCodeAt(i);
            words = [
                words[1] ^ Math.imul(words[0] ^ k, 597399067),
                words[2] ^ Math.imul(words[1] ^ k, 2869860233),
                words[3] ^ Math.imul(words[2] ^ k, 951274213),
                words[0] ^ Math.imul(words[3] ^ k, 2716044179)
            ];
        }
    }
    let state = words;
    for(let i = 0; i < 20; i++)state = sfc32(state).state;
    return state;
}
function sfc32([a, b, c, d]) {__u[3063]=1;
    const t = (a + b | 0) + d | 0;
    return {
        value: (t >>> 0) / 4294967296,
        state: [
            b ^ b >>> 9,
            c + (c << 3) | 0,
            (c << 21 | c >>> 11) + t | 0,
            d + 1 | 0
        ]
    };
}
export function nextRandom(g) {__u[3064]=1;
    if (typeof g.rng !== 'number') {__u[3065]=1;
        const { value, state } = sfc32(g.rng);
        g.rng = state;
        return value;
    }
    let t = g.rng = g.rng + 0x6d2b79f5 | 0;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
}
export function shuffleInPlace(g, items) {__u[3066]=1;
    for(let i = items.length - 1; i > 0; i--){__u[3067]=1;
        const j = Math.floor(nextRandom(g) * (i + 1));
        [items[i], items[j]] = [
            items[j],
            items[i]
        ];
    }
}

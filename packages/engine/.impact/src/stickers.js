import { nextRandom } from './rng.js';
export const nameStickersOn = (sheet)=>sheet.replace('Hot Dog', 'Hot_Dog').split(' ').map((w)=>w.replace('_', ' '));
export const uniqueVowels = (sticker)=>new Set(sticker.toLowerCase().match(/[aeiouy]/g) ?? []).size;
export const USUAL_SHEETS = [
    'Playable Delusionary Hydra',
    'Unsanctioned Ancient Juggler',
    'Unassuming Gelatinous Serpent',
    'Narrow-Minded Baloney Fireworks',
    'Eldrazi Guacamole Tightrope',
    'Phyrexian Midway Bamboozle',
    'Unglued Pea-Brained Dinosaur',
    'Ancestral Hot Dog Minotaur',
    'Misunderstood Trapeze Elf',
    'Cursed Firebreathing Yogurt'
];
export const wantsStickers = (cards)=>[
        ...cards
    ].some((c)=>c !== undefined && JSON.stringify(c.faces).includes('"name_sticker"'));
export function dealSheets(g, player, sheets) {__u[3125]=1;
    const left = [
        ...new Set(sheets)
    ];
    const got = [];
    while(got.length < 3 && left.length)got.push(...left.splice(Math.floor(nextRandom(g) * left.length), 1));
    g.players[player].stickers = got.flatMap(nameStickersOn);
}
export function freeStickers(g, player) {__u[3126]=1;
    const used = new Set(Object.values(g.objects).flatMap((o)=>o.owner === player ? o.stickers ?? [] : []));
    return (g.players[player].stickers ?? []).filter((s)=>!used.has(s)).sort((a, b)=>uniqueVowels(b) - uniqueVowels(a) || a.localeCompare(b));
}
export const stickeredName = (name, stickers)=>stickers.reduceRight((n, s)=>n.includes('_____') ? n.replace('_____', s) : `${s} ${n}`, name);

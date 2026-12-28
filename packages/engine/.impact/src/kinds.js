export const ALSO_PLAYER = 'continuous:player';
const BASIC_TYPES = [
    'Plains',
    'Island',
    'Swamp',
    'Mountain',
    'Forest'
];
const grantsMana = (kws)=>Boolean(kws?.some((k)=>k.abilities?.some((a)=>a.kind === 'activated' && a.mana)));
export const allPrinted = (face)=>[
        ...face.abilities,
        ...face.keywords.flatMap((k)=>k.abilities ?? [])
    ];
function kindsOf(a) {__u[2327]=1;
    if (a.kind === 'triggered') return [
        `when:${a.trigger.type}`,
        ...a.zone === 'graveyard' || a.zone === 'command' ? [
            `triggers from ${a.zone}`
        ] : []
    ];
    if (a.kind !== 'static') return [];
    const out = [
        a.effect.type
    ];
    if (a.effect.type === 'player_rule') out.push(`rule:${String(a.effect.rule)}`);
    if (a.effect.type !== 'continuous') return out;
    const e = a.effect;
    if (e.alsoPlayer) out.push(ALSO_PLAYER, `rule:${e.alsoPlayer}`);
    if (e.fromGraveyard) out.push('continuous:graveyard');
    if (e.addTypes?.elsewhere) out.push('continuous:elsewhere');
    if (e.addTypes?.chosenType || e.addTypes?.subtypes?.some((s)=>BASIC_TYPES.includes(s))) out.push('continuous:land types');
    if (e.loseAbilities || e.landTypes) out.push('continuous:loses');
    if (e.rules?.includes('cant_activate')) out.push('continuous:cant_activate');
    if (grantsMana(e.keywords) || e.abilitiesOf) out.push('continuous:mana');
    if (e.control) out.push('continuous:control');
    if (e.addTypes || e.setTypes || e.loseTypes) out.push('continuous:types');
    if (e.keywords?.length || e.abilitiesOf) out.push('continuous:keywords');
    return out;
}
const OF_CARD = new WeakMap();
function ofCard(def) {__u[2328]=1;
    let v = OF_CARD.get(def);
    if (!v) {__u[2329]=1;
        const kinds = new Set(def.faces.flatMap((f)=>[
                ...allPrinted(f).flatMap(kindsOf),
                ...f.keywords.map((k)=>`keyword:${k.id}`)
            ]));
        if (/"anyPlayer":true/.test(JSON.stringify(def.faces))) kinds.add('any player');
        v = kinds;
        if (Object.isFrozen(def)) OF_CARD.set(def, v);
    }
    return v;
}
const OF_GAME = new WeakMap();
let last = null;
export function inGame(g, kind) {__u[2330]=1;
    if (last?.cards !== g.cards) {__u[2331]=1;
        let kinds = OF_GAME.get(g.cards);
        if (!kinds) {__u[2332]=1;
            const all = new Set();
            for (const def of Object.values(g.cards))for (const k of ofCard(def))all.add(k);
            OF_GAME.set(g.cards, kinds = all);
        }
        last = {
            cards: g.cards,
            kinds
        };
    }
    return last.kinds.has(kind);
}

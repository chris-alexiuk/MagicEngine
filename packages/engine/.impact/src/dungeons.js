export function isDungeon(def) {__u[1932]=1;
    return Boolean(def?.faces[0]?.types.includes('Dungeon'));
}
export function isUndercity(def) {__u[1933]=1;
    return def.faces[0].subtypes.includes('Undercity');
}
export function roomsOf(def) {__u[1934]=1;
    return def.faces[0].abilities.flatMap((a)=>a.kind === 'triggered' && a.trigger.type === 'room' ? [
            {
                name: String(a.trigger.room),
                leadsTo: a.trigger.leadsTo ?? [],
                ability: a
            }
        ] : []);
}
export function dungeonChoices(g, undercity) {__u[1935]=1;
    return Object.keys(g.cards).filter((k)=>isDungeon(g.cards[k]) && isUndercity(g.cards[k]) === undercity && roomsOf(g.cards[k]).length);
}
export const dungeonSource = (player)=>`dungeon:${player}`;
export function enterDungeon(g, player, card, events) {__u[1936]=1;
    const first = roomsOf(g.cards[card])[0];
    g.players[player].dungeon = {
        card,
        room: first.name
    };
    events.push({
        type: 'room_entered',
        player,
        card,
        room: first.name
    });
}
export function moveToRoom(g, player, room, events) {__u[1937]=1;
    const d = g.players[player].dungeon;
    d.room = room;
    events.push({
        type: 'room_entered',
        player,
        card: d.card,
        room
    });
}
export function currentRoom(g, player) {__u[1938]=1;
    const d = g.players[player]?.dungeon;
    if (!d) return null;
    return roomsOf(g.cards[d.card]).find((r)=>r.name === d.room) ?? null;
}
export function completeDungeon(g, player, events) {__u[1939]=1;
    const ps = g.players[player];
    const d = ps.dungeon;
    if (!d) return;
    delete ps.dungeon;
    (ps.completed ??= []).push(g.cards[d.card].name);
    events.push({
        type: 'dungeon_completed',
        player,
        card: d.card
    });
}
export function checkDungeonDone(g, player, events) {__u[1940]=1;
    const room = currentRoom(g, player);
    if (!room || room.leadsTo.length) return false;
    const src = dungeonSource(player);
    const waiting = g.triggers.some((t)=>t.source.id === src) || g.stack.some((s)=>s.kind === 'ability' && s.source.id === src);
    if (waiting) return false;
    completeDungeon(g, player, events);
    return true;
}
export const VENTURE_UNDERCITY = {
    kind: 'triggered',
    text: 'The initiative — venture into Undercity.',
    trigger: {
        type: 'phase',
        step: 'upkeep',
        whose: 'you'
    },
    effects: [
        {
            type: 'venture',
            undercity: true
        }
    ]
};
export const TAKE_INITIATIVE = {
    kind: 'triggered',
    text: 'Whenever one or more creatures a player controls deal combat damage to the player who has the initiative, the controller of those creatures takes the initiative.',
    trigger: {
        type: 'deals_combat_damage',
        subject: {
            ref: 'all',
            filter: {
                types: [
                    'Creature'
                ]
            }
        },
        to: 'player'
    },
    effects: [
        {
            type: 'take_initiative',
            who: {
                ref: 'you'
            }
        }
    ]
};
export function collectDungeonTriggers(g, batch) {__u[1941]=1;
    const push = (controller, source, sourceName, ability)=>g.triggers.push({
            id: `t${g.nextId++}`,
            controller,
            source: {
                id: source,
                zcc: 0
            },
            sourceName,
            ability,
            info: {}
        });
    const stole = new Set();
    for (const e of batch){__u[1942]=1;
        if (e.type === 'room_entered') {__u[1943]=1;
            const def = g.cards[e.card];
            const room = def ? roomsOf(def).find((r)=>r.name === e.room) : undefined;
            if (room) push(e.player, dungeonSource(e.player), `${def.name}: ${room.name}`, room.ability);
        }
        if (!g.initiative) continue;
        if (e.type === 'step' && e.step === 'upkeep' && g.active === g.initiative) push(g.initiative, 'initiative', 'The initiative', VENTURE_UNDERCITY);
        if (e.type === 'initiative') push(e.player, 'initiative', 'The initiative', VENTURE_UNDERCITY);
        if (e.type === 'damage' && e.combat && e.to.kind === 'player' && e.to.player === g.initiative) {__u[1944]=1;
            const o = g.objects[e.source];
            if (o && o.controller !== g.initiative && !stole.has(o.controller) && g.cards[o.card]?.faces[o.face]?.types.includes('Creature')) {__u[1945]=1;
                stole.add(o.controller);
                push(o.controller, 'initiative', 'The initiative', TAKE_INITIATIVE);
            }
        }
    }
}

import { DURATIONS } from "../schema/index.js";
import { nextPlayer } from './zones.js';
export function lastTurnOf(g, player, until) {__u[1946]=1;
    if (until === 'eot') return g.turn;
    let turn = g.turn + 1;
    let p = nextPlayer(g, g.active);
    for(let i = 0; i < g.order.length && p !== player; i++){__u[1947]=1;
        p = nextPlayer(g, p);
        turn++;
    }
    return turn;
}
export function lastTurnFor(until, g, controller) {__u[1948]=1;
    if (until === 'your_next_turn') return lastTurnOf(g, controller, 'next_turn') - 1;
    if (until === 'end_of_your_next_turn') return lastTurnOf(g, controller, 'next_turn');
    if (until === 'game') return Number.MAX_SAFE_INTEGER;
    return g.turn;
}
export function lasting(node, g, controller, source, otherwise) {__u[1949]=1;
    const d = DURATIONS.includes(node.until) ? node.until : otherwise;
    const src = source ? {
        id: source.id,
        zcc: source.zcc
    } : undefined;
    const yours = d === 'source_controlled' || d === 'source_controlled_tapped';
    return {
        until: d === 'eot' || d === 'eoc' ? 'eot' : 'game',
        ...d === 'eoc' ? {
            endOfCombat: true
        } : {},
        ...(d === 'source_tapped' || d === 'source_controlled_tapped') && src ? {
            whileTapped: src
        } : {},
        ...yours && src ? {
            whilePresent: {
                ...src,
                player: controller
            }
        } : {},
        ...d === 'source_present' && src ? {
            whilePresent: src
        } : {},
        ...d === 'your_next_turn' ? {
            untilTurnOf: controller
        } : {},
        ...d === 'end_of_your_next_turn' ? {
            throughTurn: lastTurnOf(g, controller, 'next_turn')
        } : {},
        ...typeof node.whileCounter === 'string' ? {
            whileCounter: node.whileCounter
        } : {}
    };
}
export function neverStarts(node, controller, source, sourceZcc) {__u[1950]=1;
    const d = node.until;
    if (d !== 'source_tapped' && d !== 'source_controlled' && d !== 'source_present' && d !== 'source_controlled_tapped') return false;
    if (!source || source.zone !== 'battlefield' || sourceZcc !== undefined && source.zcc !== sourceZcc) return true;
    if ((d === 'source_controlled' || d === 'source_controlled_tapped') && source.controller !== controller) return true;
    return (d === 'source_tapped' || d === 'source_controlled_tapped') && !source.tapped;
}

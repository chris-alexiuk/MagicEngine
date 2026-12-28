export const PLAYER_ZONES = [
    'library',
    'hand',
    'graveyard'
];
export const STEPS = [
    'untap',
    'upkeep',
    'draw',
    'main1',
    'beginning_of_combat',
    'declare_attackers',
    'declare_blockers',
    'combat_damage',
    'end_of_combat',
    'main2',
    'end',
    'cleanup'
];
export class RulesError extends Error {
    constructor(message){__u[3317]=1;
        const E = Error;
        const limit = E.stackTraceLimit;
        if (!TRACE) E.stackTraceLimit = 0;
        super(message);
        if (!TRACE) E.stackTraceLimit = limit;
    }
}
const TRACE = globalThis.process?.env?.MTG_TRACE === '1';

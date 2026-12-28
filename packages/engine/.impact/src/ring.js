const RING_TRIGGERS = [
    {
        kind: 'triggered',
        text: 'The Ring — whenever your Ring-bearer attacks, draw a card, then discard a card.',
        trigger: {
            type: 'attacks',
            subject: {
                ref: 'self'
            }
        },
        effects: [
            {
                type: 'draw',
                amount: 1,
                who: {
                    ref: 'you'
                }
            },
            {
                type: 'discard',
                amount: 1,
                who: {
                    ref: 'you'
                }
            }
        ]
    },
    {
        kind: 'triggered',
        text: 'The Ring — whenever your Ring-bearer becomes blocked by a creature, that creature’s controller sacrifices it at end of combat.',
        trigger: {
            type: 'becomes_blocked',
            subject: {
                ref: 'self'
            },
            by: {}
        },
        effects: [
            {
                type: 'delayed',
                step: 'end_of_combat',
                effects: [
                    {
                        type: 'sacrifice',
                        what: {
                            ref: 'trigger_object'
                        },
                        byController: true
                    }
                ]
            }
        ]
    },
    {
        kind: 'triggered',
        text: 'The Ring — whenever your Ring-bearer deals combat damage to a player, each opponent loses 3 life.',
        trigger: {
            type: 'deals_combat_damage',
            subject: {
                ref: 'self'
            },
            to: 'player'
        },
        effects: [
            {
                type: 'lose_life',
                amount: 3,
                who: {
                    ref: 'players',
                    who: 'opponents'
                }
            }
        ]
    }
];
export function isRingBearer(o) {__u[3058]=1;
    return o.zone === 'battlefield' && o.ringBearer !== undefined && o.ringBearer === o.controller;
}
export function ringAbilities(g, o) {__u[3059]=1;
    if (!isRingBearer(o)) return [];
    const times = g.players[o.controller]?.ringTempted ?? 0;
    return RING_TRIGGERS.slice(0, Math.max(0, times - 1));
}

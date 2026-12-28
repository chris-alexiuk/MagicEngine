export const DURATIONS = [
    'eot',
    'eoc',
    'your_next_turn',
    'end_of_your_next_turn',
    'game',
    'source_tapped',
    'source_controlled',
    'source_present',
    'source_controlled_tapped'
];
const BY_TURN = [
    'eot',
    'your_next_turn',
    'end_of_your_next_turn',
    'game'
];
export const LASTING_EFFECTS = {
    modify: DURATIONS,
    gain_control: DURATIONS,
    player_effect: BY_TURN,
    prohibit_casting: BY_TURN,
    turn_trigger: [
        'eot',
        'your_next_turn',
        'end_of_your_next_turn'
    ],
    standing_rule: [
        'eot',
        'your_next_turn',
        'end_of_your_next_turn'
    ]
};
export const STANDING_STATICS = [
    'cost_modifier',
    'cast_prohibition',
    'player_rule',
    'graveyard_cast',
    'exile_instead',
    'uncounterable',
    'replace_quantity',
    'top_permission',
    'unpreventable',
    'grant_escape',
    'grant_retrace'
];
export const COUNTER_LASTING = [
    'modify',
    'gain_control'
];
export const COUNTED_FIELDS = {
    add_counters: [
        'amount'
    ],
    add_mana: [
        'times'
    ],
    amass: [
        'amount'
    ],
    bolster: [
        'amount'
    ],
    choose_from_hand: [
        'amount'
    ],
    connive: [
        'amount'
    ],
    copy_spell: [
        'amount'
    ],
    create_token: [
        'amount',
        'size'
    ],
    deal_damage: [
        'amount'
    ],
    dig: [
        'amount',
        'take',
        'totalMV'
    ],
    discard: [
        'amount'
    ],
    discover: [
        'n'
    ],
    draw: [
        'amount'
    ],
    exile_top: [
        'amount'
    ],
    extra_turn: [
        'count'
    ],
    gain_life: [
        'amount'
    ],
    get_counters: [
        'amount'
    ],
    incubate: [
        'amount'
    ],
    lose_life: [
        'amount'
    ],
    may_pay: [
        'maxX',
        'times',
        'xIs'
    ],
    mill: [
        'amount'
    ],
    modify: [
        'livePower',
        'liveToughness',
        'power',
        'setPower',
        'setToughness',
        'toughness'
    ],
    monstrosity: [
        'amount'
    ],
    move: [
        'beneath'
    ],
    next_spell: [
        'reduce'
    ],
    piles: [
        'amount'
    ],
    prevent: [
        'amount'
    ],
    remove_counters: [
        'amount'
    ],
    reorder_top: [
        'amount'
    ],
    repeat: [
        'times'
    ],
    sacrifice: [
        'amount'
    ],
    sacrifice_choice: [
        'amount'
    ],
    scry: [
        'amount'
    ],
    search: [
        'amount'
    ],
    set_life: [
        'amount'
    ],
    skip_next: [
        'amount'
    ],
    spell_enter_counters: [
        'amount'
    ],
    surveil: [
        'amount'
    ],
    unless_pays: [
        'costEnergy',
        'costX'
    ]
};
export const DOABLE = [
    'discard',
    'exchange_control',
    'mill',
    'move',
    'remove_counters',
    'return_chosen',
    'sacrifice',
    'sacrifice_choice',
    'tap'
];
export const CONDITIONAL_STATICS = [
    'continuous',
    'enters_with_counters',
    'cast_option',
    'cost_modifier',
    'cast_restriction',
    'prevent_damage',
    'player_rule',
    'top_permission',
    'attack_tax',
    'cast_prohibition',
    'exile_play',
    'replace_quantity',
    'redirect_damage',
    'draw_replacement',
    'grant_retrace',
    'spell_cost_floor'
];

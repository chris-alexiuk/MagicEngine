export const SCHEMA_VERSION = 2;
export { SUBTYPES } from './subtypes.js';
export * from './qualities.js';
export { CONDITIONAL_STATICS, COUNTED_FIELDS, COUNTER_LASTING, DOABLE, DURATIONS, LASTING_EFFECTS, STANDING_STATICS } from './durations.js';
export { HAPPENED_FILTER, HAPPENINGS } from './happenings.js';
export { isTokenFace, linkTokenArt, tokenArtFinder, tokenTextKey } from './token-art.js';
export { NODE_FIELDS, ONE_CARD_PARAMETERS, nodeFields, oneCardParameters, parameterUse, undeclaredFields } from './node-fields.js';
import { qualitiesRead } from './qualities.js';
export const COLORS = [
    'W',
    'U',
    'B',
    'R',
    'G'
];
export const RULE_FLAGS = [
    'untap_during_others',
    'cant_attack',
    'cant_block',
    'cant_attack_alone',
    'cant_block_alone',
    'cant_be_blocked',
    'attacks_each_combat',
    'blocks_each_combat',
    'assign_as_unblocked',
    'cant_be_countered',
    'damage_unpreventable',
    'damage_not_removed',
    'cant_be_suspected',
    'doesnt_untap',
    'can_attack_with_defender',
    'cant_activate',
    'cant_activate_nonmana',
    'may_not_untap',
    'damage_by_toughness',
    'cant_attack_same_player',
    'loyalty_instant',
    'crews_plus_2',
    'cant_be_regenerated',
    'assigns_no_combat_damage',
    'no_counters',
    'no_minus_counters',
    'no_plus_counters',
    'cant_transform'
];
export const PLAYER_RULES = [
    'no_max_hand_size',
    'extra_lands',
    'lands_from_graveyard',
    'skip_draw',
    'look_at_top',
    'top_revealed',
    'hexproof',
    'shroud',
    'cant_gain_life',
    'no_lose_for_life',
    'cant_lose',
    'opponents_cant_win',
    'flash',
    'extra_vote',
    'may_extra_vote',
    'untap_during_others',
    'protection_everything',
    'life_cant_change',
    'free_from_hand',
    'protection',
    'free_cast',
    'damage_floor',
    'cant_lose_life',
    'no_poison',
    'black_as_phyrexian',
    'max_one_draw',
    'abilities_haste',
    'spells_uncounterable',
    'hexproof_from',
    'sorcery_timing',
    'skip_extra_turns',
    'search_top_four',
    'max_hand_size',
    'hand_size_delta',
    'no_legend_rule',
    'spend_any_color',
    'keep_mana',
    'mana_becomes',
    'boast_twice',
    'equip_instant',
    'first_equip_free',
    'first_equip_free_each_turn',
    'loyalty_twice',
    'cant_search_own_library',
    'untap_limit',
    'cant_win_opponents_cant_lose',
    'gain_becomes_loss',
    'damage_no_life_loss',
    'cant_search',
    'cant_play_lands',
    'cant_draw',
    'skip_untap',
    'skip_upkeep',
    'hand_revealed',
    'draw_during_others'
];
export const CORE_NODES = {
    effects: [
        'add_mana',
        'deal_damage',
        'draw',
        'gain_life',
        'lose_life',
        'set_life',
        'exile_until',
        'tap_choice',
        'destroy',
        'move',
        'counter',
        'tap',
        'untap',
        'put_from_milled',
        'grant_play',
        'grant_graveyard_cast',
        'return_chosen',
        'add_counters',
        'modify',
        'create_token',
        'scry',
        'surveil',
        'mill',
        'discard',
        'regenerate',
        'attach',
        'sacrifice',
        'may',
        'transform',
        'incubate',
        'reveal_top_card',
        'spell_enter_counters',
        'choose_number',
        'skip_next',
        'monstrosity',
        'may_pay',
        'unless_pays',
        'search',
        'sacrifice_choice',
        'if',
        'may_do',
        'delayed',
        'gain_control',
        'exchange_control',
        'exchange_life',
        'exchange_life_stat',
        'player_counters_lost',
        'choose_object',
        'exile_if_dies',
        'prevent',
        'explore',
        'become_monarch',
        'get_counters',
        'skip_untap',
        'proliferate',
        'connive',
        'amass',
        'exile_top',
        'class_level',
        'exile_on_leave',
        'unless_does',
        'get_designation',
        'manual',
        'players_do',
        'emblem',
        'standing_rule',
        'copy_spell',
        'manifest',
        'grant_rebound',
        'radiation',
        'cast_free',
        'play_free',
        'play_exiled',
        'cast_among_free',
        'cast_copy_of',
        'look_sort',
        'name_and_dig',
        'tainted_pact',
        'repeat_may',
        'hideaway',
        'put_lki_counters',
        'cascade',
        'ripple',
        'discover',
        'suspend_tick',
        'madness_cast',
        'remove_counters',
        'choose_opponent',
        'opponents_may',
        'become_renowned',
        'day_night',
        'become_saddled',
        'fight',
        'fight_distinct',
        'scroll_rack',
        'plot',
        'move_chosen',
        'choose_from_hand',
        'bolster',
        'reorder_top',
        'dig',
        'increase_speed',
        'shuffle',
        'populate',
        'flip_coin',
        'look_at_hand',
        'tap_or_untap',
        'extra_turn',
        'choose_value',
        'goad',
        'suspect',
        'solve',
        'soulbond_pair',
        'game_result',
        'process',
        'kinship',
        'reveal_choose',
        'fateseal',
        'extirpate',
        'meld',
        'become_prepared',
        'become_unprepared',
        'end_turn',
        'reveal_random',
        'shuffle_zones',
        'extra_land',
        'clash',
        'piles',
        'mana_trigger_this_turn',
        'look_at_top',
        'put_counters',
        'ninjutsu',
        'move_counters',
        'myriad',
        'encore',
        'miracle_cast',
        'harness',
        'ring_tempts',
        'venture',
        'take_initiative',
        'reveal_until',
        'give_gift',
        'become_copy',
        'extra_combat',
        'phase_out',
        'phase_out_proliferated',
        'return_from_each_graveyard',
        'chain_copy',
        'lock_untap',
        'unlock',
        'must_block',
        'unattach',
        'remove_from_combat',
        'prevent_chosen_source',
        'cant_block_attacker',
        'untap_chosen',
        'craft_return',
        'damage_unpreventable',
        'roll_die',
        'vote',
        'repeat',
        'prohibit_casting',
        'retarget',
        'player_effect',
        'choose_one',
        'blight',
        'forage',
        'reflexive',
        'next_spell',
        'double_counters',
        'swap_graveyard',
        'sylvan_library',
        'cast_from_hand',
        'reveal_top',
        'wheel',
        'each_deals',
        'keep_choose',
        'turn_trigger',
        'cast_paid',
        'reanimate_attach',
        'sacrifice_linked',
        'delayed_leave',
        'airbend',
        'tempting_offer',
        'exchange_with_card',
        'exile_chosen',
        'control_player',
        'adapt',
        'adapt_freely',
        'end_combat',
        'secret_numbers',
        'note_mana',
        'encode',
        'name_sticker'
    ],
    conditions: [
        'greatest_power',
        'kicked',
        'cast_by_you',
        'self_tapped',
        'your_turn',
        'count',
        'life',
        'hand',
        'graveyard',
        'this_turn',
        'happened',
        'spells_last_turn',
        'counters',
        'is',
        'has_attached',
        'monstrous',
        'harnessed',
        'and',
        'opponents',
        'monarch',
        'class_level',
        'paid',
        'arrived_since_upkeep',
        'renowned',
        'day_night',
        'saddled',
        'max_speed',
        'solved',
        'paired',
        'has_designation',
        'compare_stats',
        'won_flip',
        'before_attackers',
        'step',
        'prepared',
        'won_clash',
        'ring_bearer',
        'chose_other_ring_bearer',
        'completed_dungeon',
        'initiative',
        'top_card',
        'poison',
        'different_powers',
        'total_power',
        'entered_this_turn',
        'or',
        'amount',
        'combat_damage_by',
        'discarded_this_turn',
        'votes',
        'opponent_has_more',
        'attacked_with',
        'was_type',
        'was_attacking',
        'had_keyword',
        'not',
        'early_turn',
        'distinct_names',
        'unique_name',
        'greatest_mv',
        'first_combat',
        'cast_in_main_phase',
        'cast_off_sorcery_timing',
        'chosen_word',
        'most_of',
        'lki_was',
        'cast_named_before',
        'same_name',
        'ability_resolutions',
        'attacking_you',
        'controlled_it',
        'spent_colors',
        'attack_power',
        'activated_times',
        'tribute_paid',
        'meld_pair',
        'most_common_color',
        'controlled_at_cast',
        'kicked_with'
    ],
    statics: [
        'x_color',
        'ignore_landwalk',
        'designation',
        'enters_tapped',
        'enters_with_counters',
        'continuous',
        'additional_cost',
        'additional_cost_choice',
        'additional_mana',
        'top_permission',
        'graveyard_to_exile',
        'player_rule',
        'as_enters',
        'deck_rule',
        'cost_modifier',
        'replace_quantity',
        'exile_instead',
        'cast_option',
        'resolve_to_hand',
        'rebound',
        'enters_day',
        'as_enters',
        'per_target_cost',
        'enters_prepared',
        'graveyard_to_library',
        'exert_option',
        'begin_on_battlefield',
        'dungeon_entry',
        'gift_spell',
        'cast_restriction',
        'cast_prohibition',
        'attack_tax',
        'enter_tapped_others',
        'enter_counters_others',
        'uncounterable',
        'draw_replacement',
        'trigger_extra',
        'prevent_damage',
        'token_one_of_each',
        'grant_escape',
        'grant_retrace',
        'target_life_tax',
        'ability_cost_reduction',
        'mana_multiplier',
        'combat_limit',
        'spell_keyword',
        'enter_untapped_others',
        'unpreventable',
        'search_control',
        'search_exile',
        'redirect_damage',
        'graveyard_cast',
        'phyrexian_grant',
        'cant_enter',
        'enter_exile_uncast',
        'as_transforms',
        'flash_if',
        'special_action_discount',
        'exile_play',
        'opening_reveal',
        'as_turned_face_up',
        'spell_cost_floor',
        'lands_make_colorless',
        'mana_ability_cost',
        'encoded'
    ],
    triggers: [
        'enters',
        'dies',
        'leaves',
        'attacks',
        'blocks',
        'becomes_blocked',
        'deals_combat_damage',
        'phase',
        'cast',
        'gain_life',
        'draw',
        'damage_prevented',
        'becomes_target',
        'deals_damage',
        'dealt_damage',
        'player_dealt_damage',
        'lose_life',
        'chapter',
        'becomes_level',
        'player_attacked',
        'turned_face_up',
        'last_counter_removed',
        'day_night_changed',
        'either',
        'becomes_tapped',
        'state',
        'activate',
        'exerted',
        'clashed',
        'put_into_graveyard',
        'you_attack',
        'unblocked',
        'combat_damage_batch',
        'leave_graveyard',
        'discard',
        'scry',
        'counters_put',
        'sacrificed',
        'becomes_monstrous',
        'ring_tempted',
        'room',
        'dungeon_completed',
        'crime',
        'expend',
        'transforms',
        'unlock_door',
        'fully_unlocked',
        'die_rolled',
        'reflexive',
        'mana_spent',
        'tapped_for_mana',
        'land_played',
        'searched',
        'counters_spell',
        'spell_countered',
        'proliferated',
        'explores',
        'coin_flipped',
        'unattached',
        'milled',
        'became_monarch',
        'counters_removed'
    ],
    costs: [
        'exert_self',
        'sacrifice_self',
        'pay_life',
        'discard_self',
        'sacrifice',
        'discard',
        'exile_self',
        'pay_energy',
        'crew',
        'exile_cards',
        'remove_counters_self',
        'station',
        'return_unblocked',
        'tap_creatures',
        'craft',
        'collect_evidence',
        'return_permanents',
        'reveal_from_hand',
        'behold',
        'blight',
        'forage',
        'exile_self_hand',
        'discard_hand',
        'exile_self_battlefield',
        'put_counters_self',
        'mill',
        'return_self',
        'remove_counters',
        'process',
        'exile_top'
    ],
    amounts: [
        'count',
        'happened',
        'cards',
        'stat',
        'life',
        'counters',
        'players',
        'devotion',
        'x',
        'event',
        'cast_before',
        'commander_casts',
        'kicks',
        'party',
        'life_lost',
        'opponents_attacked',
        'colors_spent',
        'cost_lki',
        'paid_times',
        'domain',
        'card_types',
        'blockers',
        'die_result',
        'votes',
        'greatest',
        'discarded_this_way',
        'spells_cast_this_turn',
        'colors_among',
        'commander_colors',
        'total_power',
        'moved_this_way',
        'damage_this_way',
        'life_this_turn',
        'excess_this_way',
        'mana_spent',
        'sum',
        'max',
        'unspent_mana',
        'attackers_this_turn',
        'distinct_mana_values',
        'drawn_this_turn',
        'tapped_this_way',
        'counters_among',
        'counters_removed',
        'attacks_this_turn',
        'convoked',
        'sacrificed_to_cast',
        'discover_shortfall',
        'source_damage_this_turn',
        'entered_this_turn',
        'discarded_this_turn',
        'distinct_names',
        'flips_won',
        'speed',
        'drawn_this_way',
        'creature_types_among',
        'distinct_powers',
        'most_sharing_type',
        'ability_resolutions',
        'countered_this_way',
        'devoured',
        'accepted_this_way',
        'highest_chosen',
        'sticker_vowels'
    ],
    keywords: [
        'flying',
        'first_strike',
        'double_strike',
        'deathtouch',
        'defender',
        'flash',
        'haste',
        'hexproof',
        'hexproof_from',
        'untargetable_by_opponents',
        'untargetable',
        'indestructible',
        'lifelink',
        'menace',
        'reach',
        'trample',
        'vigilance',
        'fear',
        'intimidate',
        'shroud',
        'skulk',
        'horsemanship',
        'protection',
        'landwalk',
        'infect',
        'wither',
        'toxic',
        'shadow',
        'enchant',
        'devoid',
        'changeling',
        'flashback',
        'convoke',
        'delve',
        'improvise',
        'morph',
        'megamorph',
        'disguise',
        'foretell',
        'plot',
        'suspend',
        'madness',
        'split_second',
        'daybound',
        'nightbound',
        'start_your_engines',
        'sunburst',
        'partner',
        'friends_forever',
        'choose_a_background',
        'doctor_s_companion',
        'kicker',
        'multikicker',
        'partner_with',
        'assist',
        'aftermath',
        'compleated',
        'bestow',
        'sneak',
        'umbra_armor',
        'totem_armor',
        'miracle',
        'emerge',
        'enlist',
        'phasing',
        'read_ahead',
        'dredge',
        'harmonize',
        'escalate',
        'splice',
        'fuse'
    ]
};
export function keywordSupported(kw) {__u[3446]=1;
    if (kw.abilities?.length) return true;
    if (!CORE_NODES.keywords.includes(kw.id)) return false;
    if (kw.id === 'partner_with') return false;
    if (kw.id === 'enchant') return Boolean(kw.filter || kw.player);
    if (kw.id === 'protection' || kw.id === 'hexproof_from') return Boolean(kw.text && qualitiesRead(kw.text));
    if (kw.id === 'flashback' && kw.costIsManaCost) return true;
    if (kw.id === 'kicker' && kw.cost && /^(\{[^}]+\})+ and\/or (\{[^}]+\})+$/.test(kw.cost)) return true;
    if ([
        'flashback',
        'kicker',
        'multikicker',
        'morph',
        'megamorph',
        'disguise',
        'foretell',
        'plot',
        'madness',
        'bestow',
        'sneak',
        'miracle',
        'emerge',
        'harmonize',
        'escalate',
        'splice'
    ].includes(kw.id)) return Boolean(kw.cost && /^(\{[^}]+\})+$/.test(kw.cost));
    if (kw.id === 'suspend') return Boolean(kw.n && kw.cost && /^(\{[^}]+\})+$/.test(kw.cost));
    return true;
}
export function manualModes(face) {__u[3447]=1;
    const modes = face.abilities.flatMap((a)=>a.kind === 'static' ? [] : (a.modes?.options ?? []).filter((m)=>m.manual).map((m)=>`• ${m.text}`));
    const tokens = [];
    const idle = [];
    const walk = (v)=>{__u[3448]=1;
        if (!v || typeof v !== 'object') return;
        if (Array.isArray(v)) return v.forEach(walk);
        for (const [k, x] of Object.entries(v)){__u[3449]=1;
            const token = k === 'token' && x && typeof x === 'object' ? x : null;
            if (token) {__u[3450]=1;
                for (const u of [
                    ...token.unparsed ?? [],
                    ...token.manualKeywords ?? []
                ])tokens.push(`${token.name ?? 'Token'}: ${u}`);
                walk(token.abilities);
                continue;
            }
            if ((k === 'keywords' || k === 'keywordsIfLacking') && Array.isArray(x)) {__u[3451]=1;
                for (const kw of x)if (kw && typeof kw === 'object' && typeof kw.id === 'string' && !keywordSupported(kw)) idle.push(`Keyword: ${kw.id.replace(/_/g, ' ')}`);
            }
            walk(x);
        }
    };
    walk(face.abilities);
    walk(face.keywords);
    return [
        ...modes,
        ...tokens,
        ...idle,
        ...byHand(face.abilities)
    ];
}
export function byHand(abilities) {__u[3452]=1;
    const out = [];
    const walk = (v)=>{__u[3453]=1;
        if (!v || typeof v !== 'object') return;
        if (Array.isArray(v)) return v.forEach(walk);
        const node = v;
        if (node.type === 'manual' && typeof node.text === 'string') out.push(node.text);
        Object.values(v).forEach(walk);
    };
    walk(abilities);
    return out;
}
export function faceAbilities(face) {__u[3454]=1;
    return [
        ...face.abilities,
        ...face.keywords.flatMap((k)=>k.abilities ?? [])
    ];
}
export function nodeTags(a) {__u[3455]=1;
    const out = {
        effects: [],
        statics: [],
        triggers: [],
        costs: [],
        conditions: [],
        amounts: []
    };
    const amounts = (e)=>{__u[3456]=1;
        for (const v of Object.values(e)){__u[3457]=1;
            if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
            const kind = v.kind;
            if (typeof kind === 'string' && ![
                'spell',
                'activated',
                'triggered',
                'static'
            ].includes(kind)) out.amounts.push(kind);
        }
    };
    const cond = (c)=>{__u[3458]=1;
        out.conditions.push(c.type);
        if (c.type === 'and') for (const part of c.all)cond(part);
    };
    const nested = (e)=>{__u[3459]=1;
        const token = e.token;
        const kws = [
            ...e.keywords ?? [],
            ...token?.keywords ?? [],
            ...(e.except ?? e.copyExcept)?.keywords ?? []
        ];
        const inner = [
            ...e.abilities ?? [],
            ...token?.abilities ?? [],
            ...kws.flatMap((k)=>k.abilities ?? []),
            ...e.spell ? [
                e.spell
            ] : []
        ];
        for (const n of inner){__u[3460]=1;
            const t = nodeTags(n);
            for (const k of Object.keys(out))out[k].push(...t[k]);
        }
    };
    const visit = (list)=>{__u[3461]=1;
        for (const e of list ?? []){__u[3462]=1;
            out.effects.push(e.type);
            amounts(e);
            nested(e);
            for (const key of [
                'effects',
                'then',
                'else',
                'action',
                'theirs',
                'mine'
            ])if (Array.isArray(e[key])) visit(e[key]);
            if (e.cond) cond(e.cond);
        }
    };
    if (a.kind === 'triggered' && a.condition) cond(a.condition);
    if (a.kind === 'triggered' && a.trigger.while) cond(a.trigger.while);
    if (a.gate) cond(a.gate);
    if (a.kind === 'activated' && a.activateIf) cond(a.activateIf);
    if (a.kind === 'static') {__u[3463]=1;
        out.statics.push(a.effect.type);
        amounts(a.effect);
        if (a.effect.condition) cond(a.effect.condition);
        if (a.effect.unless) cond(a.effect.unless);
        if (a.effect.type === 'additional_cost') out.costs.push(a.effect.cost.type);
        if (a.effect.type === 'additional_cost_choice') for (const c of a.effect.options)out.costs.push(...(c.other ?? []).map((x)=>x.type));
        nested(a.effect);
    } else {__u[3464]=1;
        visit(a.effects);
        for (const m of a.modes?.options ?? [])visit(m.effects);
        if (a.kind === 'triggered') out.triggers.push(a.trigger.type, ...(a.trigger.of ?? []).map((t)=>t.type));
        if (a.kind === 'activated') for (const c of a.cost.other ?? [])out.costs.push(c.type);
    }
    return out;
}
export const SCRYFALL_IMAGE_HOST = 'https://cards.scryfall.io';
export function imageUrl(path, size = 'normal') {__u[3465]=1;
    const fixed = size === 'png' ? path.replace(/\.jpg(\?|$)/, '.png$1') : path;
    return `${SCRYFALL_IMAGE_HOST}/${size}/${fixed}`;
}
export function stripReminder(line) {__u[3466]=1;
    return line.replace(/\s*\([^()]*\)/g, '').trim();
}
export function annotateOracle(face) {__u[3467]=1;
    const unparsed = new Set([
        ...face.unparsed,
        ...face.manualKeywords ?? []
    ]);
    const partly = new Map(face.abilities.map((a)=>[
            stripReminder(a.text),
            byHand(a)
        ]).filter(([, sentences])=>sentences.length));
    return face.oracle.split('\n').filter((line)=>line.trim() !== '').map((text)=>{__u[3468]=1;
        const core = stripReminder(text);
        const sentences = partly.get(core);
        const status = core === '' ? 'reminder' : unparsed.has(core) ? 'manual' : sentences ? 'partly' : 'auto';
        return {
            text,
            status,
            ...status === 'partly' ? {
                byHand: sentences
            } : {}
        };
    });
}
export function shortName(name) {__u[3469]=1;
    const comma = name.indexOf(',');
    return comma > 0 ? name.slice(0, comma) : name;
}

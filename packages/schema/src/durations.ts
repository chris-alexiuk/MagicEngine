/**
 * How long an effect lasts (CR 611.2a–b), said once for every effect that has a duration — whatever the effect is.
 * The grammar reads the words once (compiler grammar/effects.ts `parseLasting`) and the engine ends the effect by them
 * once (engine duration.ts), so a duration a card pairs with an effect for the first time needs nothing new.
 *
 *   'eot'                    until end of turn: the cleanup step (CR 514.2)
 *   'eoc'                    until end of combat (CR 511.3)
 *   'your_next_turn'         until your next turn: it ends as that turn begins
 *   'your_next_upkeep'       until your next upkeep: it ends as that step begins
 *   'end_of_your_next_turn'  until the end of your next turn: that turn's cleanup step
 *   'end_of_their_next_turn' until the end of the next turn of the player a rule is about (`who`): "during their next turn"
 *   'their_next_turn'        during that turn only, not from now on ("can't cast spells during their next turns")
 *   'until_their_next_turn'  until the next turn of the player it is about: it ends as that turn begins (Teferi's Reproach)
 *   'extra_turn'             during the extra turn the same spell or ability gives (Kang the Conqueror: "During that turn, …")
 *   'game'                   no duration stated: for as long as what it affects is there
 *   'source_tapped'          for as long as its source remains tapped
 *   'source_controlled'      for as long as you control its source
 *   'source_present'         for as long as its source remains on the battlefield (until it leaves the battlefield)
 *   'cast_from_exile'        until its source, a card in exile, is cast from there
 *   'next_end_step'          until the next end step, whoever's: it ends as that begins
 *   'one_rolled'             until end of turn, or until any player rolls a 1, whichever comes first (Drop Tower)
 *   'their_next_combat'      during the next combat phase of its controller, and only then (Trench Behemoth)
 *   'end_of_your_next_upkeep'  until the end of your next upkeep (Halfdane)
 *   'creature_cast'          until a player casts a creature spell (Soul Sculptor)
 *   'end_of_next_turn'       this turn and the next one, whoever's (Peace Talks)
 *   'it_stays_tapped'        for as long as the very thing it affects remains tapped (Braided Net)
 *   'source_controlled_tapped'  for as long as you control its source and it remains tapped
 *
 * One more is said with a parameter and not a name: "for as long as it has a [kind] counter on it" is `until: 'game'`
 * with `whileCounter: kind` on the node, for the kinds of effect in COUNTER_LASTING.
 */
export const DURATIONS = ['it_stays_tapped', 'eot', 'eoc', 'your_next_turn', 'your_next_upkeep', 'end_of_your_next_turn', 'end_of_their_next_turn', 'their_next_turn', 'until_their_next_turn', 'extra_turn', 'game', 'source_tapped', 'source_controlled', 'source_present', 'source_controlled_tapped', 'cast_from_exile', 'next_end_step', 'one_rolled', 'their_next_combat', 'end_of_your_next_upkeep', 'creature_cast', 'end_of_next_turn'] as const;
export type Duration = (typeof DURATIONS)[number];

/** What an effect on objects can last: about nobody, so no "their". */
const ON_OBJECTS: readonly Duration[] = DURATIONS.filter((d) => !/their_next_turn$|^extra_turn$|^it_stays/.test(d));
/** Durations counted in turns: all an effect kept by turn number can last (a rule for a player, a ban on casting). */
const BY_TURN: readonly Duration[] = ['eot', 'your_next_turn', 'end_of_your_next_turn', 'game'];

/**
 * The kinds of effect that take a duration, each with the durations it can have. The engine's handler for one of these
 * ends what it makes through duration.ts (a test holds it to that), so the grammar may give any of them to it.
 */
export const LASTING_EFFECTS: Readonly<Record<string, readonly Duration[]>> = {
  modify: [...ON_OBJECTS, 'it_stays_tapped'],
  gain_control: ON_OBJECTS,
  player_effect: [...BY_TURN, 'their_next_turn', 'until_their_next_turn', 'extra_turn', 'eoc', 'source_present', 'source_controlled'],
  prohibit_casting: [...BY_TURN, 'their_next_turn', 'until_their_next_turn'],
  // A triggered ability made for a while (CR 603.7): "Until your next turn, whenever a creature attacks you, …".
  turn_trigger: ['eot', 'eoc', 'your_next_turn', 'end_of_your_next_turn', 'source_tapped', 'game'],
  // ("This effect lasts indefinitely": Quarum Trench Gnomes.)
  standing_rule: ['eot', 'eoc', 'your_next_turn', 'your_next_upkeep', 'end_of_your_next_turn', 'end_of_their_next_turn', 'end_of_next_turn', 'game'],
};

/**
 * The kinds of static ability an effect can put in force for a while: "Until your next turn, instant and sorcery spells
 * you cast cost {1} less to cast.", "Your opponents can't cast spells this turn." — changes to the rules of the game, not
 * to what objects are, so they are about whatever comes along while they last (CR 611.2c) and are the same as the static
 * ability in those words. The grammar reads the sentence without its duration as that ability (compiler effects.ts
 * `parseStanding`), and the engine keeps it beside the emblems until its time is up (effect `standing_rule`).
 */
export const STANDING_STATICS: readonly string[] = [
  'cost_modifier', 'cast_prohibition', 'player_rule', 'graveyard_cast', 'exile_instead', 'uncounterable', 'replace_quantity', 'top_permission', 'unpreventable', 'grant_escape', 'grant_retrace', 'enter_counters_others',
  'enter_exile_uncast', 'lands_make', 'does_instead',
];

/** The kinds of effect that can last "for as long as it has a [kind] counter on it" (`whileCounter` on the node). */
export const COUNTER_LASTING: readonly string[] = ['modify', 'gain_control'];

/**
 * The parameters of an effect that may be a counted amount — "X", "the number of creatures you control" — and not only
 * a number: the engine works each of these out as the effect is applied (CR 608.2h). The grammar reads a counted amount
 * once for all of them (compiler effects.ts `parseSomeNumber`); a parameter not listed here is only ever given a number.
 * (Taken from the pool: every one of these carries a counted amount on some card.)
 */
export const COUNTED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  add_counters: ['amount'],
  add_mana: ['times'],
  amass: ['amount'],
  bolster: ['amount'],
  choose_from_hand: ['amount'],
  connive: ['amount'],
  copy_spell: ['amount'],
  create_token: ['amount', 'size'],
  deal_damage: ['amount'],
  dig: ['amount', 'take', 'totalMV'],
  discard: ['amount'],
  discover: ['n'],
  draw: ['amount'],
  exile_top: ['amount'],
  extra_turn: ['count'],
  gain_life: ['amount'],
  get_counters: ['amount'],
  incubate: ['amount'],
  lose_life: ['amount'],
  may_pay: ['maxX', 'times', 'xIs'],
  mill: ['amount'],
  modify: ['livePower', 'liveToughness', 'power', 'setPower', 'setToughness', 'toughness'],
  monstrosity: ['amount'],
  move: ['beneath'],
  next_spell: ['reduce'],
  piles: ['amount'],
  prevent: ['amount'],
  remove_counters: ['amount'],
  reorder_top: ['amount'],
  repeat: ['times'],
  sacrifice: ['amount'],
  sacrifice_choice: ['amount'],
  scry: ['amount'],
  search: ['amount'],
  set_life: ['amount'],
  skip_next: ['amount'],
  spell_enter_counters: ['amount'],
  surveil: ['amount'],
  unless_pays: ['costEnergy', 'costX', 'life'],
};

/**
 * The kinds of instruction the engine can tell were done: it knows, as the instruction is about to be followed, whether
 * it can be (there is something to sacrifice, the creature is untapped, the card is still where it was). "[Do this]. If
 * you do, [that]." is read once for all of them (compiler effects.ts, the sentence loop): that happens only if this
 * could be done (CR 608.2c). The engine's `feasible` judges each kind here (a test holds it to that); an instruction of
 * any other kind is never followed by "if you do".
 */
export const DOABLE: readonly string[] = ['discard', 'exchange_control', 'mill', 'move', 'remove_counters', 'return_chosen', 'sacrifice', 'sacrifice_choice', 'tap'];

/**
 * The kinds of static ability that can hold only while a condition does ("As long as …", "… if …", "… unless …",
 * CR 611.3a): the engine checks `effect.condition` wherever it reads one of these. The grammar reads the condition's
 * wording once for all of them (compiler lines.ts `conditionalStaticRule`); a kind not listed here is never given one.
 */
export const CONDITIONAL_STATICS: readonly string[] = [
  'continuous', 'enters_with_counters', 'cast_option', 'cost_modifier', 'cast_restriction', 'prevent_damage', 'player_rule', 'top_permission', 'attack_tax',
  'cast_prohibition', 'exile_play', 'replace_quantity', 'redirect_damage', 'draw_replacement', 'grant_retrace', 'spell_cost_floor', 'enter_counters_others', 'trigger_extra',
];

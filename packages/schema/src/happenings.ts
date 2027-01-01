/**
 * What a card can ask of the turn's history (the engine's history.ts): "if a creature died this turn", "for each
 * permanent you sacrificed this turn", "if a card left your graveyard this turn". The engine keeps every move, token
 * and sacrifice of the turn with what it was about as it then was; each kind here is a reading of those, so a new
 * question is a kind and a filter — nothing new for the engine to keep.
 *
 *   died               a permanent put into a graveyard from the battlefield (CR 700.4)
 *   left               a permanent that left the battlefield
 *   returned_to_hand   a permanent put into a hand from the battlefield
 *   put_into_graveyard a card or token put into a graveyard from anywhere
 *   exiled             a card or token put into exile from anywhere
 *   left_graveyard     a card that left a graveyard
 *   sacrificed         a permanent sacrificed
 *   created            a token created
 *   counters_put       counters put on a permanent (CR 122.6)
 *   counters_removed   counters removed from a permanent
 *   turned_face_up     a permanent turned face up (CR 708.8)
 *   tapped             a permanent became tapped (asked only of one object, `on`)
 */
export const HAPPENINGS = ['died', 'left', 'returned_to_hand', 'put_into_graveyard', 'exiled', 'left_graveyard', 'sacrificed', 'created', 'counters_put', 'counters_removed', 'turned_face_up', 'tapped'] as const;
export type HappeningKind = (typeof HAPPENINGS)[number];

/**
 * The parts of an object filter such a question can use — what the thing was, and whose: its types as it last existed
 * on the battlefield (as its card is printed, for a question about cards), `controller` who controlled it (who
 * sacrificed, created or turned it), `owner` whose graveyard or hand it went to. The grammar reads no question whose filter
 * asks for more, and the engine answers none. (`modified`, CR 700.9: only of what left the battlefield.)
 */
export const HAPPENED_FILTER: readonly string[] = ['types', 'notTypes', 'subtypes', 'notSubtypes', 'supertypes', 'notName', 'token', 'controller', 'owner', 'modified'];

/**
 * What the `did` trigger knows of: things the rules have a word for (CR 701, 702), done by a permanent or by a player, that no other
 * trigger is about. A new keyword action whose cards say "whenever … does it" is one more word here and one line where the engine does it.
 */
export const DID = [
  // A permanent (CR 702.100b, 702.112b, 701.50, 701.14, 702.170, 702.154, 702.171b, 702.122e, 702.171c, 702.122b, 702.26).
  'evolved', 'trained', 'renowned', 'connived', 'fought', 'plotted', 'enlisted', 'saddled', 'crewed', 'saddles', 'crews', 'teams_up', 'phased_in', 'phased_out', 'resolved',
  // (CR 702.134c, 702.72, 702.24, 702.30, 701.8, 714.2d, 603.2: what an entering or attacking creature had trigger, and whether that was its own.)
  'mentored', 'championed', 'paid_upkeep', 'unpaid_upkeep', 'exiled_to_craft', 'revealed_draw', 'bent', 'visited', 'rolled_to_visit', 'opened_attraction', 'claimed_prize', 'destroyed', 'final_chapter', 'final_chapter_resolved', 'entering_triggered', 'own_entering_triggered', 'own_attack_triggered',
  // A player (CR 702.174, 700.2, 119.4, 701.24, 104.3).
  'gave_gift', 'foretold', 'faced_dilemma', 'finished_voting', 'paid_life', 'by_chance', 'chose_targets', 'shuffled', 'lost_game', 'targeted', 'aimed', 'discovered', 'solved',
  // (CR 701.62a: the object is the card it put into the graveyard.)
  'manifested_dread', 'investigated',
] as const;
export type Did = (typeof DID)[number];

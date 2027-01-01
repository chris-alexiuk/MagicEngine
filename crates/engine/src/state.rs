//! The state of a game: what `packages/engine/src/types.ts` says, in Rust. build.rs writes the code that reads and
//! writes these as JSON from the field names (`lands_played` is `landsPlayed`); an `Option` that is `None` and a
//! `Flag` that is not up are left out, a `Nullable` is written as null.

use crate::*;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ModesChosen {
    pub turn: i32,
    pub modes: Vec<i32>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ManaTrigger {
    pub controller: Pid,
    pub ability: Node,
    pub turn: i32,
}

/// A reference that goes stale when the object changes zones.
#[derive(Copy, Clone, Debug, Default, PartialEq)]
pub struct ObjectRef {
    pub id: Oid,
    pub zcc: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ManaMaker {
    pub id: Oid,
    pub zcc: i32,
    pub types: Vec<Atom>,
    pub subtypes: OptVec<Atom>,
    pub snow: Flag,
    pub basic: Flag,
    /// Boreal Outrider: what color the mana was.
    pub color: Option<Atom>,
}

// js: tag=kind
#[derive(Copy, Clone, Debug, PartialEq)]
pub enum TargetRef {
    Player { player: Pid },
    Object { id: Oid, zcc: i32 },
    Ability { entry: Atom },
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct TurnTrigger {
    pub id: Atom,
    pub controller: Pid,
    pub source: ObjectRef,
    pub source_name: Atom,
    pub ability: Node,
    pub turn: i32,
    pub until_turn_of: Option<Pid>,
    pub targets: Option<Vec<Vec<TargetRef>>>,
    /// CR 603.7b: "When … this turn": it triggers only the next time.
    /// "This combat": gone as it ends.
    pub end_of_combat: Flag,
    pub once: Flag,
    /// "For as long as ~ remains tapped" (CR 611.2b).
    pub while_tapped: Flag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct GameConfig {
    pub format: Atom,
    pub starting_life: i32,
    pub starting_hand_size: i32,
    pub max_hand_size: i32,
    /// First mulligan doesn't reduce hand size (multiplayer).
    pub free_mulligan: bool,
    pub seed: Val,
    /// CR 407.1: this game is played for ante.
    pub ante: Flag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct SkipNext {
    pub turn: Option<i32>,
    pub untap: Option<i32>,
    /// Blinding Beam: "Creatures don't untap during target player's next untap step."
    pub creature_untap: Option<i32>,
    pub draw: Option<i32>,
    pub combat: Option<i32>,
    pub combat_this_turn: Option<i32>,
    pub combat_turn: Option<i32>,
    pub combat_all_turn: Option<i32>,
    /// Fatespinner: every draw step, or main phase, of the turn.
    pub draw_all_turn: Option<i32>,
    pub main_all_turn: Option<i32>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct TextWhile {
    pub source: ObjectRef,
    pub before: Option<Nullable<CardFace>>,
}

/// CR 612.2: one color (`"B"`), basic land type or creature type (`kind`) for another.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Reworded {
    pub kind: Atom,
    pub from: Atom,
    pub to: Atom,
    /// "Until end of turn": of that turn.
    pub through_turn: Option<i32>,
    /// CR 613.7: when it was.
    pub at: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ManaHaste {
    pub filter: Node,
    pub eot: Flag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct RestrictedMana {
    pub color: Atom,
    pub amount: i32,
    /// What it can be spent on (CR 106.6); anything, if absent.
    pub spend: Option<Node>,
    /// Mana that isn't lost as steps and phases end, until then (CR 500.5).
    pub keep: Option<Atom>,
    /// What made it ("a creature spell of the chosen type" is the type chosen for that permanent).
    pub source: Option<ObjectRef>,
    /// "When that mana is spent to cast …" (Path of Ancestry).
    pub on_spent: Option<Node>,
    /// "If any of that mana is spent on a creature spell, it gains haste until end of turn." (Arena of Glory)
    pub haste: Option<ManaHaste>,
    /// Opal Palace: spent to cast your commander, it enters with a +1/+1 counter for each time it's been cast from the command zone.
    pub commander_counters: Flag,
    /// "If that mana is spent on an instant or sorcery spell, that spell can't be countered.", "… that creature enters with an additional +1/+1
    /// counter on it.": for spells that fit its `filter`.
    pub rider: Option<Node>,
    /// What made it, as it was ("mana from a Treasure", "mana produced by ~"): only in a game with a card that asks.
    pub made: Option<ManaMaker>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct InDungeon {
    pub card: Atom,
    pub room: Atom,
}

#[derive(Copy, Clone, Debug, Default, PartialEq)]
pub struct TappedFor {
    pub for_: ObjectRef,
    pub object: ObjectRef,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct TurnCount {
    pub turn: i32,
    pub n: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct PlayerState {
    pub id: Pid,
    pub name: Atom,
    pub life: i32,
    pub poison: i32,
    /// CR 122.1: other counters a player can have — energy (CR 107.14), experience, rad.
    pub counters: OptMap<Atom, i32>,
    /// CR 123.2c: the name stickers they have for this game, on something or not.
    pub stickers: OptVec<Atom>,
    /// CR 614.10: "skips their next turn / untap step / draw step / combat phase" — how many are still to be skipped.
    pub skip_next: Option<SkipNext>,
    pub pool: Pool,
    /// CR 106.6: mana that can be spent only on certain things; it empties with the pool (CR 500.5).
    pub restricted: OptVec<RestrictedMana>,
    /// CR 309.3: the dungeon card this player owns in the command zone, and the room their venture marker is in.
    pub dungeon: Option<InDungeon>,
    /// CR 309.7: names of the dungeons this player has completed.
    pub completed: OptVec<Atom>,
    /// CR 701.54c: how many times the Ring has tempted this player (their emblem named The Ring).
    pub ring_tempted: Option<i32>,
    pub lands_played_this_turn: i32,
    /// "You may play an additional land this turn." (CR 305.2)
    pub extra_lands: Option<TurnCount>,
    /// Set when the player attempted to draw from an empty library since the last SBA check.
    pub drew_from_empty_library: bool,
    /// An effect said so while something else was going on (damage being dealt): the game is lost right after it.
    pub lost_by_effect: Flag,
    /// Their turns, the one before and the newest: "during your last turn".
    pub own_turns: OptVec<i32>,
    /// The turn they were last dealt combat damage.
    pub combat_hit: Option<i32>,
    /// Gollum: the names of creatures that dealt them combat damage this game, of cards that ask for it.
    pub hit_by: OptVec<Atom>,
    /// Yidaro: how often they cycled cards of a name this game, of cards that ask for it.
    pub cycled: OptMap<Atom, i32>,
    /// How many turns this player has begun ("if it's your first, second, or third turn of the game").
    pub turns_begun: Option<i32>,
    /// How many spells they have cast this game (Once Upon a Time).
    pub casts: Option<i32>,
    /// Laboratory Maniac: "you win the game instead" — the game ends as state-based actions are next checked (CR 104.2b).
    pub won_by_effect: Option<bool>,
    pub lost: bool,
    /// For simulations: this player passes without being asked — `always`, a seat nobody plays; `between_mains`, whenever it isn't their own main phase or
    /// there is nothing to answer in their own turn. The game goes on to the next thing somebody decides.
    pub passes: Option<Atom>,
    /// CR 603.3b: this player is asked for the order of their own triggered abilities that go on the stack together. (Otherwise: as they triggered.)
    pub orders_triggers: Flag,
    /// The players they attacked during their last turn.
    pub attacked_last_turn: OptVec<Pid>,
    /// Arboria: they neither cast a spell nor put a nontoken permanent onto the battlefield during their last turn.
    pub idle_last_turn: Flag,
    /// H.M.S. Bounty: they have begun an extra turn this game.
    pub had_extra_turn: Flag,
    /// How many combat phases of theirs have begun.
    pub combats: Option<i32>,
    /// CR 702.139a: the companion this player may still put into their hand.
    pub companion: Option<Atom>,
    /// CR 400.11a: the cards they own outside the game (a sideboard).
    pub outside: OptVec<Atom>,
    /// CR 717.2: their Attraction deck, from the top.
    pub attractions: OptVec<Atom>,
    /// CR 905.2b: what they noted as they drafted cards of a name: numbers, names, creature types, colors, keywords, players.
    pub drafted: OptMap<Atom, Vec<Atom>>,
    /// Worldknit: a card of their card pool started the game neither in their library nor in the command zone.
    pub left_out: Flag,
    /// How many cards were in their starting deck (CR 103.2a), commanders and all.
    pub deck_size: Option<i32>,
    pub mulligans: i32,
    /// How many cards they have put on the bottom for those already.
    pub bottomed: Option<i32>,
    pub kept_hand: bool,
    /// Clock values at the beginning of this player's last two upkeeps (CR 702.30a echo).
    pub upkeeps: OptVec<i32>,
    /// CR 702.179: speed, once a player has any (start your engines!); the turn it last increased.
    pub speed: Option<i32>,
    pub speed_turn: Option<i32>,
    /// Designations that are only markers, kept for the rest of the game: "the city's blessing" (ascend, CR 702.131c), "an enduring story" (storied, CR
    /// 702.195b) — each as the rules say it.
    pub designations: OptMap<Atom, bool>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Stands {
    /// CR 611.2a: "until end of turn", or for the rest of the game when no duration is stated.
    pub until: Atom,
    /// "This combat": it ends with the combat phase.
    pub end_of_combat: Flag,
    /// "until your next turn": it ends as this player's next turn begins.
    pub until_turn_of: Option<Pid>,
    /// Soul Echo: "until your next upkeep".
    pub until_upkeep_of: Option<Pid>,
    /// "until the end of your next turn": it ends in the cleanup step of this turn.
    pub through_turn: Option<i32>,
    /// The turn it was made in, for what only holds later.
    pub made: Option<i32>,
}

#[derive(Copy, Clone, Debug, Default, PartialEq)]
pub struct CardFace {
    pub card: Atom,
    pub face: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct UntapLock {
    pub id: Oid,
    pub zcc: i32,
    pub while_: Option<Atom>,
    pub controller: Option<Pid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct MustBlock {
    pub attacker: Option<ObjectRef>,
    pub turn: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct CantBlockThis {
    pub attacker: ObjectRef,
    pub turn: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct CastInfo {
    pub by: Pid,
    /// CR 722.3c: it is a prepared spell.
    pub prepared: Flag,
    pub from: Atom,
    pub kicked: Flag,
    pub kicks: Option<i32>,
    pub kicked_with: OptVec<Atom>,
    pub colors: Option<i32>,
    pub copy: Flag,
    /// CR 700.2: how many times a mode was chosen for it.
    pub modes: Option<i32>,
    pub paid: OptVec<Atom>,
    pub suspended: Flag,
    pub gift_to: Option<Pid>,
    /// CR 702.132a: who spent mana to help cast it.
    pub assisted: Option<Pid>,
    pub uncounterable: Flag,
    pub main_phase: Flag,
    pub mana_spent: Option<i32>,
    pub haste_until: Option<i32>,
    pub enter_counters: OptMap<Atom, i32>,
    /// "If you do, it enters tapped."
    pub enter_tapped: Flag,
    pub phyrexian_life: Option<i32>,
    pub off_sorcery_timing: Flag,
    pub convoked: OptVec<ObjectRef>,
    /// CR 702.47a: the names of the cards spliced onto it.
    pub spliced: OptVec<Atom>,
    pub sacrificed: Option<i32>,
    pub controlled_at_cast: OptVec<Atom>,
    /// Lethal Exploit: how many permanents like that its caster controlled as it was cast.
    pub counted_at_cast: OptMap<Atom, i32>,
    pub spent: OptMap<Atom, i32>,
    /// What made each mana spent on it (only in a game with a card that asks).
    pub mana_from: OptVec<ManaMaker>,
    /// CR 608.2h: what its costs took away, for the permanent it becomes.
    pub cost_lki: Option<CostLki>,
}

/// CR 702.132a: a spell that is being cast, while another player says how much of it they pay for.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct HeldCast {
    pub action: ActCast,
    pub helper: Pid,
    /// The generic mana in its cost that they can pay.
    pub most: i32,
    /// What they said.
    pub pays: Option<i32>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct HandPt {
    pub power: i32,
    pub toughness: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AttacksPlayer {
    pub player: Pid,
    /// The last turn it holds in.
    pub turn: i32,
    /// "This combat".
    pub combat: Flag,
    /// Gideon, Battle-Forged: "attacks Gideon during its controller's next turn if able" — that planeswalker, in that turn.
    pub planeswalker: Option<ObjectRef>,
}

/// What keeps a permanent phased out, while this player controls it.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct OutWhile {
    pub source: ObjectRef,
    pub player: Pid,
}

/// Whom it attacked last, and in which of that player's combats (Territorial Hellkite).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct AttackedIn {
    pub player: Pid,
    pub combat: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Chosen {
    pub color: Option<Atom>,
    pub creature_type: Option<Atom>,
    pub card_name: Option<Atom>,
    /// Null Chamber: the name an opponent chose.
    pub second_name: Option<Atom>,
    pub card_type: Option<Atom>,
    pub player: Option<Pid>,
    pub word: Option<Atom>,
    pub land_type: Option<Atom>,
    pub number: Option<i32>,
    pub noted: Option<Atom>,
    /// Ice Cauldron: "this artifact's last noted type and amount of mana", and the last card exiled with it.
    pub noted_mana: OptVec<Atom>,
    pub last_exiled: Option<ObjectRef>,
    /// Archangel of Strife: what each player chose as it entered.
    pub words: OptMap<Pid, Atom>,
    /// Sower of Discord: "choose two players".
    pub second_player: Option<Pid>,
    /// Dauntless Bodyguard: the permanent chosen as it entered.
    pub object: Option<ObjectRef>,
    /// Volo's Journal: the creature types noted for it.
    pub noted_types: OptVec<Atom>,
    /// The Toymaker's Trap: the numbers chosen for it so far.
    pub numbers: OptVec<i32>,
    /// "Secretly choose an opponent": only its controller knows, until it is revealed.
    pub secret: Flag,
}

/// The components of a merged permanent, topmost first; one of them is the object itself.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Merged {
    pub parts: Vec<MergedPart>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct MergedPart {
    pub object: Oid,
    pub is: CardFace,
    pub token: Flag,
    pub commander: Flag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Melded {
    pub own: Atom,
    pub partner: Oid,
}

/// A spell put aside, to be put back onto the stack as it was.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Meddled {
    pub entry: StackEntry,
    pub cast: Option<CastInfo>,
    pub face: i32,
    pub face_down: Option<Atom>,
}

/// Where a spell goes as it resolves, and what follows if it does.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ResolvesTo {
    pub zcc: i32,
    pub controller: Pid,
    pub source: Option<Oid>,
    /// The effect that says so.
    pub how: Node,
}
#[derive(Clone, Debug, Default, PartialEq)]
pub struct GameObject {
    /// Ojer Pakpatiq: "it gains rebound" — this incarnation of the spell (CR 702.88a).
    pub rebound_granted: Option<i32>,
    /// Feather: "exile that card instead of putting it into your graveyard as it resolves": this incarnation of the spell (CR 608.2n).
    pub resolves_to: Option<Arc<ResolvesTo>>,
    pub id: Oid,
    /// Key into GameState.cards.
    pub card: Atom,
    pub owner: Pid,
    pub controller: Pid,
    pub zone: Atom,
    /// Number of zone changes; an object that changes zones is a new object (CR 400.7).
    pub zcc: i32,
    /// Index of the face that is up / being cast.
    pub face: i32,
    pub tapped: bool,
    /// True until its controller has controlled it continuously since their most recent turn began.
    pub sick: bool,
    pub damage: i32,
    pub counters: Map<Atom, i32>,
    pub token: Flag,
    /// Designated as its owner's commander (CR 903.3). Survives zone changes.
    pub commander: Flag,
    /// Dealt damage by a deathtouch source since state-based actions were last checked (CR 704.5h).
    pub deathtouched: Flag,
    /// Loyalty abilities activated this turn (once-per-turn limit).
    pub loyalty_activated_turn: Option<i32>,
    /// Oath of Teferi: how many loyalty abilities of it were activated in `loyaltyActivatedTurn`.
    pub loyalty_activations: Option<i32>,
    /// CR 613.7d: set when it enters a zone; orders continuous effects from its static abilities.
    pub timestamp: i32,
    /// CR 613.7: when each keyword counter (CR 122.1b) was first put on it, for effects that came before.
    pub counter_stamps: OptMap<Atom, i32>,
    /// The object an Aura or Equipment is attached to (CR 701.3).
    pub attached_to: Option<ObjectRef>,
    /// CR 114.1: an emblem in the command zone (not a card or a permanent); or a conspiracy card, whose abilities work there as an emblem's do (CR 113.6p).
    pub emblem: Flag,
    /// Arcane Savant: "a card you exiled with cards named ~", before the game: the name.
    pub set_aside: Option<Atom>,
    /// Pearl Collector: keywords it "perpetually gains": it keeps them wherever it goes.
    pub perpetual: OptVec<Node>,
    /// Not an emblem but a rule in force for a while ("Until your next turn, …"), kept beside them: what ends it (duration.ts).
    pub stands: Option<Stands>,
    /// CR 701.15: the players who goaded it (until each one's next turn).
    pub goaded_by: OptVec<Pid>,
    /// Dack Fayden, Helping Hand: "goaded for the rest of the game" — by these players, whose next turn doesn't end it.
    pub goaded_for_good: OptVec<Pid>,
    /// Vislor Turlough: "it's goaded for as long as they control it": by whom, and while who does.
    pub goaded_while: OptMap<Pid, Pid>,
    /// Biomancer's Familiar: the turn it adapts, once, as though it had no +1/+1 counters on it.
    pub adapts_freely: Option<i32>,
    /// The last turn it was dealt damage ("creature that was dealt damage this turn").
    pub damaged_turn: Option<i32>,
    /// CR 702.171b: saddled this turn.
    pub saddled_turn: Option<i32>,
    /// CR 702.112b: it became renowned.
    pub renowned: Flag,
    /// It has dealt damage since it became this object.
    pub dealt_damage: Flag,
    /// Ruric Thar, Magecrusher: the same of combat damage.
    pub dealt_combat_damage: Flag,
    /// What made this token ("tokens created with this enchantment", CR 607.2).
    pub made_by: Option<ObjectRef>,
    /// CR 719.3b: a Case that became solved.
    pub solved: Flag,
    /// CR 702.95b: the creature it's paired with (soulbond), as that object.
    pub paired_with: Option<ObjectRef>,
    /// CR 701.60a: suspected (the timestamp it became so: its menace and "can't block" are layer 6 abilities, CR 701.60c).
    pub suspected: Option<i32>,
    /// CR 702.177a: abilities activated "only once" (by index).
    pub activated_once: OptMap<i64, i32>,
    /// CR 702.158b: alpha, beta or gamma.
    pub sector: Option<Atom>,
    /// Ertai's Meddling: the spell it was, to be put back onto the stack.
    pub meddled: Option<Arc<Meddled>>,
    /// CR 702.143a: foretold (exiled face down from hand) on this turn.
    pub foretold: Option<i32>,
    /// What it was foretold for, if foretell isn't its own ("its foretell cost is equal to its mana cost reduced by {2}").
    pub foretell_cost: Option<Atom>,
    /// CR 406.3a: exiled face down; only this player may look at it (hideaway, CR 702.75a) — '' for no one (Necropotence).
    pub hidden_for: Option<Pid>,
    /// CR 702.170a: plotted on this turn.
    pub plotted: Option<i32>,
    /// CR 702.62a: suspended (in exile with time counters).
    pub suspended: Flag,
    /// CR 708: face down, and how it got that way (its own card is still there to turn face up).
    pub face_down: Option<Atom>,
    /// CR 708.5: players who looked at it though it is face down ("look at target face-down creature").
    pub shown_to: OptVec<Pid>,
    /// CR 310.9: the player who protects this battle.
    pub protector: Option<Pid>,
    /// When it came under its controller's control (a clock value; CR 702.30a echo).
    pub arrived: Option<i32>,
    /// CR 123: the name stickers on it, in the order they were put there. They stay as it moves to a public zone (CR 123.5).
    pub stickers: OptVec<Atom>,
    /// Deadpool, Trading Card: the card (and face) whose rules text is in its text box instead of its own; null: none is (layer 3).
    pub text_box: Option<Nullable<CardFace>>,
    /// Exchange of Words: as long as that is there; and what was in the box before.
    pub text_while: Option<TextWhile>,
    /// Night Shift of the Living Dead: the turn it last changed the result of a roll.
    pub adjusted_on: Option<i32>,
    /// CR 612.1: words of its text that were changed to others, in that order (layer 3).
    pub reworded: OptVec<Reworded>,
    /// Only of an object as it last existed (`asItLastWas`), which is in no zone: the characteristics it had.
    pub last: Option<Arc<Chars>>,
    /// CR 707.2: the card (and face) whose copiable values this permanent has, if it's a copy.
    pub copy_of: Option<CardFace>,
    /// CR 611.2a: what it is a copy of apart from the copy effects that end (`ContinuousEffect.copy`), while there are any.
    pub copy_base: Option<Nullable<CardFace>>,
    /// CR 303.4: the player an Aura with "enchant player" is attached to.
    pub attached_to_player: Option<Pid>,
    /// CR 701.19a: regeneration shields until end of turn.
    pub regen_shields: Option<i32>,
    /// Pyramids: the next time it would be destroyed this turn, the damage on it is removed instead.
    pub spared: Option<i32>,
    /// Shields with something to come of them ("When it regenerates this way, …"): the name each trigger waits for.
    pub regen_then: OptVec<Atom>,
    /// "This ability triggers only once each turn": ability index → turn it last triggered.
    pub triggered_turn: OptMap<i32, i32>,
    /// How many times that turn.
    pub triggered_times: OptMap<i32, i32>,
    /// CR 603.2h: "Do this only once each turn." — the turn its controller took that action, by "zcc:ability text" (a new object, CR 400.7, starts over).
    pub done_once: OptMap<Atom, i32>,
    /// CR 107.3m: the X paid for the spell it was, for its enters abilities.
    pub x: Option<i32>,
    /// CR 709.5c: a Room's unlocked designations — [left half, right half].
    pub unlocked: Option<[bool; 2]>,
    /// "It doesn't untap during its controller's untap step for as long as ~ remains tapped." "… doesn't untap … for as long as ~ remains tapped" (or `while`
    /// "you control ~", "~ remains on the battlefield").
    pub untap_locks: OptVec<UntapLock>,
    /// CR 509.1c: "blocks ~ this turn if able" (an attacker) or "blocks this turn if able" (none) — for that turn.
    pub must_block: OptVec<MustBlock>,
    /// "Target creature can't block ~ this turn": the attackers it can't block, for that turn.
    pub cant_block_this: OptVec<CantBlockThis>,
    /// CR 702.26: phased out (treated as though it doesn't exist), directly or along with what it's attached to.
    pub phased_out: Option<Atom>,
    /// CR 701.54a: this is that player's Ring-bearer (until another creature is, or another player controls it).
    pub ring_bearer: Option<Pid>,
    /// CR 701.37b: monstrous until it leaves the battlefield.
    pub monstrous: Flag,
    /// CR 701.64b: harnessed (until it leaves the battlefield).
    pub harnessed: Flag,
    /// CR 702.34a: cast with flashback — exiled instead of going anywhere else when it leaves the stack. 'graveyard': only instead of a graveyard ("If that
    /// spell would be put into a graveyard, exile it instead").
    pub exile_on_leave: Option<Val>,
    /// How it was cast, kept as the spell becomes a permanent ("if it was kicked", "if you cast it"). How it was cast. `before`: how many spells had been
    /// cast this turn before it (storm, CR 702.40a). A copy of a spell wasn't cast (CR 707.10) but keeps the choices made for the original, like kicker. /
    /// `giftTo`: the opponent promised the gift (CR 702.174a). hasteUntil: the permanent it becomes has haste through this turn (Arena of Glory's mana; MAX
    /// for good).
    pub cast: Option<CastInfo>,
    /// CR 707.10: a copy of a spell (it ceases to exist off the stack, CR 704.5e).
    pub spell_copy: Flag,
    /// CR 722.3a: a permanent with a prepare spell that is prepared.
    pub prepared: Flag,
    /// CR 702.103b: cast bestowed — an Aura with enchant creature, not a creature, until it ceases to be bestowed.
    pub bestowed: Flag,
    /// Necromancy: "it becomes an Aura with "enchant creature put onto the battlefield with Necromancy"" (until it leaves).
    pub became_aura: Flag,
    /// Only this half or face of the card, as it is asked whether that could be cast (on what `as_cast` makes of a card, never in a game).
    pub half: Flag,
    /// CR 702.102: a fused split spell — both halves cast together (on the stack only).
    pub fused: Flag,
    /// CR 710: flipped, and so what its bottom half says.
    pub flipped: Flag,
    /// CR 718.3b: cast prototyped — it has the inset mana cost, power and toughness (and that cost's colors).
    pub prototyped: Flag,
    /// CR 701.43a: exerted — it won't untap during its controller's next untap step.
    pub exerted: Flag,
    /// CR 702.104b: whether tribute was paid as it entered (absent: it had no tribute).
    pub tribute_paid: Option<bool>,
    /// Its size or loyalty is in a line of its text the engine couldn't read, and its controller is being asked for it as it enters (the "size" and "loyalty"
    /// choices). Until they answer it isn't put into the graveyard for having none (CR 704.5f, 704.5i).
    pub unsized_: Flag,
    /// The power and toughness its controller gave it by hand, where its own text would set them (applied as that would be, layer 7a).
    pub hand_pt: Option<HandPt>,
    /// Encore: "attacks that opponent this turn if able" (CR 702.141a).
    pub attacks_player: Option<AttacksPlayer>,
    pub attacked_in: Option<AttackedIn>,
    /// The last turn it attacked in: "if it attacked during your last turn".
    pub attacked_on: Option<i32>,
    /// The turn it entered the battlefield in.
    pub entered_on: Option<i32>,
    /// Activations this turn of abilities with a per-turn limit, by what `usesOf` counts them under.
    pub activations: OptMap<i64, TurnCount>,
    /// CR 722.3c: the copy of a prepare spell in exile, castable while this permanent stays prepared.
    pub prepare_of: Option<ObjectRef>,
    /// CR 110.2: the player it entered the battlefield under; control effects (layer 2) apply on top.
    pub base_controller: Option<Pid>,
    /// "If that creature would die this turn, exile it instead" — the turn it applies.
    pub exile_if_dies_turn: Option<i32>,
    /// "If it would leave the battlefield, exile it instead of putting it anywhere else" (unearth, CR 702.84a).
    pub exile_when_leaves: Flag,
    /// CR 716.2: a Class's level (1 if it has none, CR 716.2d).
    pub class_level: Option<i32>,
    /// "It doesn't untap during its controller's next untap step": how many untap steps it skips.
    pub skip_untap: Option<i32>,
    /// Teferi, Timeless Voyager: phased out, and it can't phase in until this turn has ended.
    pub out_through: Option<i32>,
    /// The Phasing of Zhalfir: "It can't phase in for as long as you control this Saga."
    pub out_while: Option<OutWhile>,
    /// What has phased it out so far (Ferris Wheel: "that hasn't been phased out with this Attraction").
    pub phased_by: OptVec<ObjectRef>,
    /// Combat Celebrant: the turn it was last exerted ("if this creature hasn't been exerted this turn").
    pub exerted_turn: Option<i32>,
    /// CR 607.2a: the permanent whose ability exiled this card (for "the exiled card").
    pub exiled_by: Option<ObjectRef>,
    /// Who controlled the spell or ability that exiled it (Evelyn, the Covetous).
    pub exiled_player: Option<Pid>,
    /// When it last transformed or converted, as the number the next ability would have been given then (CR 701.27f).
    pub turned: Option<i32>,
    /// CR 702.55b: the creature this card, in exile, haunts.
    pub haunts: Option<ObjectRef>,
    /// CR 614.12: what was chosen as it entered ("As ~ enters, choose a color").
    pub chosen: Option<Chosen>,
    /// CR 702.82b: how many creatures it devoured as it entered ("for each creature it devoured").
    pub devoured: Option<i32>,
    /// … and their subtypes, one after the other (Voracious Dragon: "the number of Goblins it devoured").
    pub devoured_kinds: OptVec<Atom>,
    /// CR 712.4a: a melded permanent — one object represented by two cards. It has its combined back face (`card` is that face's key while it's melded);
    /// `own` is this object's own card and `partner` the other card's object, which is kept off every zone list (`meldedInto` this one) until the permanent
    /// leaves the battlefield (CR 712.21).
    pub melded: Option<Melded>,
    pub melded_into: Option<Oid>,
    /// CR 730.2: a merged permanent, and how often it has mutated.
    pub merged: Option<Merged>,
    pub mutated: i32,
    /// CR 730.3c: what else the merged permanent it was became as it left the battlefield.
    pub left_with: OptVec<ObjectRef>,
    /// The Fallen: the players and planeswalkers it has dealt damage to; only in a game where a card asks.
    pub hurt: OptVec<Atom>,
    /// Shape of the Wiitigo: when (by the clock) it last attacked, blocked and became blocked; only in a game where a card asks.
    pub fought: OptMap<Atom, i32>,
    /// Bell Borca: the greatest mana value noted for it, and in which turn.
    pub noted_mv: Option<TurnCount>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Zones {
    pub library: Map<Atom, Vec<Oid>>,
    pub hand: Map<Atom, Vec<Oid>>,
    pub graveyard: Map<Atom, Vec<Oid>>,
    pub battlefield: Vec<Oid>,
    pub exile: Vec<Oid>,
    pub command: Vec<Oid>,
    /// CR 407: what is played for, if anything.
    pub ante: OptVec<Oid>,
    /// CR 400.11a: the cards each player owns outside the game, in a game with cards that reach for one there (else `PlayerState::outside`).
    pub outside: OptMap<Pid, Vec<Oid>>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskMulligan {
    pub player: Pid,
    /// Cards in that hand that it may be exiled with for as many new ones (Serum Powder).
    pub powders: OptVec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskBottomCards {
    pub player: Pid,
    pub count: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskOpeningBattlefield {
    pub player: Pid,
    pub candidates: Vec<Oid>,
    pub exile_for: OptVec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskDiscardToHandSize {
    pub player: Pid,
    pub count: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskKeepTapped {
    pub player: Pid,
    pub candidates: Vec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskUntapLimit {
    pub player: Pid,
    pub candidates: Vec<Oid>,
    pub n: i32,
    pub keep: Vec<Oid>,
    pub chosen: Vec<Vec<Oid>>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskDredge {
    pub player: Pid,
    pub candidates: Vec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskLegendRule {
    pub player: Pid,
    pub name: Atom,
    pub objects: Vec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskCommanderZone {
    pub player: Pid,
    pub object: Oid,
    pub zone: Atom,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskManualResolution {
    pub player: Pid,
    pub text: Atom,
    pub source_name: Atom,
    pub step: Flag,
}

// js: tag=kind
#[derive(Copy, Clone, Debug, PartialEq)]
pub enum AttackTarget {
    Player { player: Pid },
    Planeswalker { object: Oid },
    Battle { object: Oid },
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskDeclareAttackers {
    pub player: Pid,
    pub attackers: Vec<Oid>,
    pub targets: Vec<AttackTarget>,
    pub exertable: OptVec<Oid>,
    pub enlisters: OptVec<Oid>,
    pub enlistable: OptVec<Oid>,
    /// Attackers with banding or "bands with other" (CR 702.22c): there are bands to declare only with one of these.
    pub banders: OptVec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskDeclareBlockers {
    /// Camouflage: what is put with an attacker here is a pile, and goes to one of the attackers at random.
    pub piles: Flag,
    /// Whose creatures they are, if someone else chooses how they block.
    pub defending: Option<Pid>,
    pub player: Pid,
    pub blockers: Vec<Oid>,
    pub attackers: Vec<Oid>,
}

// js: tag=kind
#[derive(Copy, Clone, Debug, PartialEq)]
pub enum DamageRecipient {
    Player { player: Pid },
    Permanent { object: Oid },
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct DamageAssignment {
    pub to: DamageRecipient,
    pub amount: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct DamageChoice {
    pub attacker: Oid,
    pub power: i32,
    /// Blockers that can be assigned damage.
    pub blockers: Vec<Oid>,
    /// With trample: the attacked player or planeswalker, which can take damage past lethal.
    pub trample_target: Nullable<DamageRecipient>,
    /// "as though it weren't blocked" (CR 510.1c): all of it may go to what it's attacking instead.
    pub unblocked_target: Option<DamageRecipient>,
    /// CR 702.19c: with trample over planeswalkers, the controller of the planeswalker it's attacking.
    pub beyond_target: Option<DamageRecipient>,
    /// Creatures it may assign its damage to instead, blocking it or not (Cunning Giant),
    pub elsewhere: OptVec<Oid>,
    /// divided among them and the defending player (Butcher Orgg).
    pub divides: Option<Pid>,
    pub suggested: Vec<DamageAssignment>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskAssignCombatDamage {
    pub player: Pid,
    pub choices: Vec<DamageChoice>,
}

/// A target prompt: the printed phrase and who or what can be chosen. How the targets chosen for one "target" must be related to each other (CR 115.3: an
/// instance of "target" is checked as a whole): "controlled by different players", "that each have a different mana value", "that share a creature type"
/// / "a card type", "with total mana value N or less" (the number it comes to).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TargetsRelation {
    pub different_controllers: Flag,
    pub distinct_mana_values: Flag,
    pub share_creature_type: Flag,
    pub share_card_type: Flag,
    pub max_total_mv: Option<i32>,
    pub distinct_names: Flag,
    pub max_total_power: Option<i32>,
    pub equal_toughness: Flag,
    pub same_controller: Flag,
}

// js: tag=kind
#[derive(Copy, Clone, Debug, PartialEq)]
pub enum Target {
    Player { player: Pid },
    Object { object: Oid },
    Ability { entry: Atom },
}

/// Which of a prompt's candidates may be chosen with each choice for an earlier one.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct GoesWith {
    pub target: i32,
    pub allowed: Map<Oid, Vec<Oid>>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct TargetPrompt {
    pub text: Atom,
    pub count: i32,
    pub up_to: bool,
    /// With `upTo`: the fewest that may be chosen.
    pub min: Option<i32>,
    /// The targets chosen must be related like this: not every set of the candidates is a legal choice (relatedPick finds one).
    pub related: Option<TargetsRelation>,
    /// "from a single graveyard": every chosen object has the same owner.
    pub same_owner: Flag,
    /// "For each opponent, … target … that player controls": each chosen object belongs to a different player.
    pub per_player: Flag,
    /// "another target creature", "up to one other target …": not one chosen for an earlier prompt (CR 115.3).
    pub another: Flag,
    /// "… and up to one target creature that player controls": controlled by the player chosen for prompt N (or by the controller of the permanent chosen for
    /// it); for cards ("target cards from their graveyard"), owned by that player.
    pub controlled_by_target: Option<i32>,
    /// Fiery Annihilation: "target Equipment attached to that creature" — only what's attached to that earlier target.
    pub attached_to_target: Option<i32>,
    /// Puca's Mischief: "with equal or lesser mana value" — than that earlier target's.
    pub goes_with: Option<GoesWith>,
    /// CR 601.2d: this much damage, or so many counters, is divided among those chosen (`divide`: how; evenly if it isn't said).
    pub divide: Option<i32>,
    /// … or less of it ("distribute up to that many").
    pub divide_less: Flag,
    pub candidates: Vec<Target>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskModesOption {
    pub text: Atom,
    pub prompts: Vec<TargetPrompt>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskModes {
    pub min: i32,
    pub max: i32,
    pub repeat: Flag,
    /// Or none at all ("you may choose two").
    pub none: Flag,
    pub used: OptVec<i32>,
    pub options: Vec<AskModesOption>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskTriggerTargets {
    pub player: Pid,
    pub trigger: Atom,
    pub source_name: Atom,
    pub text: Atom,
    pub prompts: Vec<TargetPrompt>,
    /// used: modes that can't be chosen again ("choose one that hasn't been chosen this turn").
    pub modes: Option<AskModes>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskScry {
    pub player: Pid,
    pub objects: Vec<Oid>,
    pub reorder: Flag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskSurveil {
    pub player: Pid,
    pub objects: Vec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskDiscard {
    pub player: Pid,
    pub count: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskMay {
    pub player: Pid,
    pub text: Atom,
    pub source_name: Atom,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ActPass {
    pub player: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsMulligan {
    pub keep: bool,
    pub powder: Option<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsBottomCards {
    pub objects: Vec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsOpeningBattlefield {
    pub objects: Vec<Oid>,
    pub exile: OptVec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsDiscardToHandSize {
    pub objects: Vec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsKeepTapped {
    pub objects: Vec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsUntapLimit {
    pub objects: Vec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsDredge {
    pub object: Nullable<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsLegendRule {
    pub keep: Oid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsCommanderZone {
    pub move_: bool,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsManualResolution {
    pub done: bool,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AttackDecl {
    pub attacker: Oid,
    pub target: AttackTarget,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Enlist {
    pub attacker: Oid,
    pub tap: Oid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsDeclareAttackers {
    pub attacks: Vec<AttackDecl>,
    pub exert: OptVec<Oid>,
    pub enlist: OptVec<Enlist>,
    /// CR 702.22c: the attacking bands, each its creatures.
    pub bands: OptVec<Vec<Oid>>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct BlockDecl {
    pub blocker: Oid,
    pub attacker: Oid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsDeclareBlockers {
    pub blocks: Vec<BlockDecl>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsAssignCombatDamage {
    pub assignments: Map<Oid, Vec<DamageAssignment>>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsTriggerTargets {
    pub modes: OptVec<i32>,
    pub targets: Vec<Vec<Target>>,
    pub divide: OptVec<i32>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsCopyTargets {
    pub targets: OptVec<Vec<Target>>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct RemoveCounters {
    pub object: Oid,
    pub counter: Atom,
    pub n: i32,
}

/// Choices made while paying costs that need them (CR 601.2h): what to sacrifice, what to discard.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct CostChoices {
    pub sacrifice: OptVec<Oid>,
    pub discard: OptVec<Oid>,
    /// CR 702.122a: the creatures tapped to crew a Vehicle.
    pub crew: OptVec<Oid>,
    /// Cards exiled to pay a cost ("Exile five other cards from your graveyard", escape).
    pub exile: OptVec<Oid>,
    /// CR 107.4f: how each Phyrexian mana symbol is paid, in order — with mana or with 2 life (by default: mana when it can).
    pub phyrexian: Option<Vec<Atom>>,
    /// CR 702.51a: creatures tapped to help cast a spell with convoke.
    pub convoke: OptVec<Oid>,
    /// CR 702.66a: cards exiled from your graveyard for a spell with delve.
    pub delve: OptVec<Oid>,
    /// CR 702.126a: artifacts tapped for a spell with improvise.
    pub improvise: OptVec<Oid>,
    /// CR 702.174a: the opponent chosen as the gift cost is paid (the next opponent in turn order by default).
    pub gift_to: Option<Pid>,
    /// CR 702.132a: the player asked to help pay for a spell with assist.
    pub assist: Option<Pid>,
    /// Ninjutsu, sneak: the unblocked attacking creature returned to its owner's hand (CR 702.49a, 702.190a).
    pub returned: OptVec<Oid>,
    /// "Remove any number of storage counters from ~": how many (it's X for the ability).
    pub counters: Option<i32>,
    /// CR 702.47a: cards revealed from your hand to splice onto the spell, in the order their text happens.
    pub splice: OptVec<Oid>,
    /// "Reveal a Dragon card from your hand", "behold a Dragon" (CR 701.4a): the card or permanent.
    pub reveal: OptVec<Oid>,
    /// CR 701.68a: the creature you control that gets the -1/-1 counters when you blight.
    pub blighted: OptVec<Oid>,
    /// Processors: the cards an opponent owns put from exile into their owners' graveyards.
    pub processed: OptVec<Oid>,
    /// CR 701.61a: forage by sacrificing a Food (in `sacrifice`) rather than exiling three cards (in `exile`).
    pub forage_food: Option<bool>,
    /// Forge Anew, Bruenor Battlehammer: pay {0} rather than this equip ability's cost (the first equip ability this turn).
    pub free_equip: Flag,
    /// CR 701.67a: artifacts and creatures tapped to pay a waterbend cost's generic mana.
    pub waterbend: OptVec<Oid>,
    /// "Remove a counter from a permanent you control": which counters, from which permanents.
    pub removed: OptVec<RemoveCounters>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsCastFree {
    pub cast: bool,
    pub targets: OptVec<Vec<Target>>,
    pub modes: OptVec<i32>,
    pub costs: Option<CostChoices>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsScry {
    pub top: Vec<Oid>,
    pub bottom: Vec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsSurveil {
    pub top: Vec<Oid>,
    pub graveyard: Vec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsDiscard {
    pub objects: Vec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsMay {
    pub yes: bool,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsChooseOption {
    pub choice: Atom,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsPay {
    pub pay: bool,
    pub x: Option<i32>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsSearch {
    pub objects: Vec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsSacrifice {
    pub objects: Vec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsProliferate {
    pub objects: Vec<Oid>,
    pub players: Vec<Pid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsChooseObjects {
    pub objects: Vec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsAsEntersSize {
    pub power: i32,
    pub toughness: i32,
    pub counters: Option<i32>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AnsAsEnters {
    pub pay: Option<bool>,
    pub reveal: Option<Nullable<Oid>>,
    pub choice: Option<Atom>,
    pub copy: Option<Nullable<Oid>>,
    pub sacrifice: OptVec<Oid>,
    /// amplify: the cards revealed.
    pub cards: OptVec<Oid>,
    pub attach: Option<Oid>,
    pub size: Option<AnsAsEntersSize>,
    pub loyalty: Option<i32>,
}

// js: tag=kind
#[derive(Clone, Debug, PartialEq)]
pub enum ChoiceAnswer {
    Mulligan(AnsMulligan),
    BottomCards(AnsBottomCards),
    OpeningBattlefield(AnsOpeningBattlefield),
    DiscardToHandSize(AnsDiscardToHandSize),
    KeepTapped(AnsKeepTapped),
    UntapLimit(AnsUntapLimit),
    Dredge(AnsDredge),
    LegendRule(AnsLegendRule),
    CommanderZone(AnsCommanderZone),
    ManualResolution(AnsManualResolution),
    DeclareAttackers(AnsDeclareAttackers),
    DeclareBlockers(AnsDeclareBlockers),
    AssignCombatDamage(AnsAssignCombatDamage),
    TriggerTargets(AnsTriggerTargets),
    CopyTargets(AnsCopyTargets),
    CastFree(AnsCastFree),
    Scry(AnsScry),
    Surveil(AnsSurveil),
    Discard(AnsDiscard),
    May(AnsMay),
    ChooseOption(AnsChooseOption),
    Pay(AnsPay),
    Search(AnsSearch),
    Sacrifice(AnsSacrifice),
    Proliferate(AnsProliferate),
    ChooseObjects(AnsChooseObjects),
    AsEnters(AnsAsEnters),
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ActChoose {
    pub player: Pid,
    pub answer: ChoiceAnswer,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ActPlayLand {
    pub player: Pid,
    pub object: Oid,
    pub face: Option<i32>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ActTurnFaceUp {
    pub player: Pid,
    pub object: Oid,
    /// CR 701.40c: a manifested card with morph can be turned face up for either: 1 is the second of its costs.
    pub way: Option<i32>,
    /// CR 107.3d.
    pub x: Option<i32>,
    pub x_max: Option<i32>,
    pub auto_tap: Option<bool>,
    pub costs: Option<CostChoices>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ActUnlock {
    pub player: Pid,
    pub object: Oid,
    pub half: i32,
    pub auto_tap: Option<bool>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ActCompanion {
    pub player: Pid,
    pub auto_tap: Option<bool>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ActForetell {
    pub player: Pid,
    pub object: Oid,
    pub auto_tap: Option<bool>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ActPlot {
    pub player: Pid,
    pub object: Oid,
    pub auto_tap: Option<bool>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ActSuspend {
    pub player: Pid,
    pub object: Oid,
    /// CR 107.3a: "Suspend X".
    pub x: Option<i32>,
    pub auto_tap: Option<bool>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ActActivateMana {
    pub player: Pid,
    pub object: Oid,
    pub ability: i32,
    pub choice: Option<Val>,
    pub costs: Option<CostChoices>,
    pub bonus: OptVec<Val>,
    /// The ability has a mana cost of its own (a Signet's {1}): tap other sources for it as needed (CR 605.3a).
    pub auto_tap: Option<bool>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ActCast {
    pub player: Pid,
    pub object: Oid,
    pub face: Option<i32>,
    pub x: Option<i32>,
    /// Only in what `legalActions` lists: the most X this player can pay for (the listed `x` is the least it can be cast with). A client asks for a number in
    /// between; `apply` ignores this field and checks the X it is given.
    pub x_max: Option<i32>,
    pub auto_tap: Option<bool>,
    /// CR 702.33a: pay the kicker cost too. Kicked (CR 702.33a), or how many times for multikicker (CR 702.33c); for "Kicker A and/or B", which of the two
    /// (0, 1) — `true` is both.
    pub kicked: Option<Val>,
    /// CR 118.9: an alternative cost to cast it with, by id ("evoke", "dash", "escape", "alt").
    pub alt: Option<Atom>,
    /// CR 601.2f: optional additional costs paid, by id ("buyback", "entwine").
    pub extras: OptVec<Atom>,
    /// One list per target the spell asks for (CR 601.2c).
    pub targets: OptVec<Vec<Target>>,
    /// Chosen modes of a modal spell, by index (CR 700.2a).
    pub modes: OptVec<i32>,
    /// What to sacrifice or discard for additional costs (CR 601.2f).
    pub costs: Option<CostChoices>,
    /// CR 601.2d: how to divide its damage among the targets (default: evenly).
    pub divide: OptVec<i32>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ActActivate {
    pub player: Pid,
    pub object: Oid,
    /// Index into activatedAbilities() for that permanent.
    pub ability: i32,
    pub x: Option<i32>,
    /// Only in what `legalActions` lists: the most X this player can pay for (see `cast`).
    pub x_max: Option<i32>,
    pub auto_tap: Option<bool>,
    pub targets: OptVec<Vec<Target>>,
    pub modes: OptVec<i32>,
    pub costs: Option<CostChoices>,
    pub divide: OptVec<i32>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ActActivateManual {
    pub player: Pid,
    pub object: Oid,
    pub line: i32,
    pub auto_tap: Option<bool>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct OpMove {
    pub object: Oid,
    pub to: Atom,
    pub position: Option<Atom>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct OpLife {
    pub target: Pid,
    pub delta: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct OpTap {
    pub object: Oid,
    pub tapped: bool,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct OpCounters {
    pub object: Oid,
    pub counter: Atom,
    pub delta: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct OpSize {
    pub object: Oid,
    pub power: f64,
    pub toughness: f64,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct OpDraw {
    pub count: i32,
}

// js: tag=kind
#[derive(Clone, Debug, PartialEq)]
pub enum ManualOp {
    Move(OpMove),
    Life(OpLife),
    Tap(OpTap),
    Counters(OpCounters),
    Size(OpSize),
    Draw(OpDraw),
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ActManual {
    pub player: Pid,
    pub op: ManualOp,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ActConcede {
    pub player: Pid,
}

// js: tag=type
#[derive(Clone, Debug, PartialEq)]
pub enum Action {
    Pass(ActPass),
    Choose(ActChoose),
    PlayLand(ActPlayLand),
    TurnFaceUp(ActTurnFaceUp),
    Unlock(ActUnlock),
    Companion(ActCompanion),
    Foretell(ActForetell),
    Plot(ActPlot),
    Suspend(ActSuspend),
    ActivateMana(ActActivateMana),
    Cast(ActCast),
    Activate(ActActivate),
    ActivateManual(ActActivateManual),
    Manual(ActManual),
    Concede(ActConcede),
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Resume {
    pub action: Action,
    pub keys: Vec<Atom>,
    pub answers: Vec<Atom>,
    pub pending: Option<Box<PendingChoice>>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskChooseOption {
    pub player: Pid,
    pub options: Vec<Atom>,
    pub text: Atom,
    pub source_name: Atom,
    pub resume: Option<Resume>,
    /// The answer is for this player alone to know.
    pub secret: Flag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskCastFree {
    pub player: Pid,
    pub object: Oid,
    /// CR 712.11a: cast transformed: its back face.
    pub face: Option<i32>,
    pub source_name: Atom,
    pub text: Atom,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskCopyTargets {
    pub player: Pid,
    pub object: Oid,
    pub ability: Flag,
    pub source_name: Atom,
    pub text: Atom,
    pub prompts: Vec<TargetPrompt>,
    pub current: Vec<Vec<Target>>,
    pub must_change: Flag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskPayX {
    pub max: Option<i32>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskPay {
    pub player: Pid,
    pub cost: Atom,
    pub text: Atom,
    pub source_name: Atom,
    pub x: Option<AskPayX>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct TotalMv {
    pub max: i32,
    pub of: Map<Oid, i32>,
}

/// "With four or more card types among them": what types each of them has.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TypesAmong {
    pub min: i32,
    pub of: Map<Oid, Vec<Atom>>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskSearch {
    pub player: Pid,
    pub candidates: Vec<Oid>,
    pub count: i32,
    pub must_find: bool,
    pub text: Atom,
    pub same_land_type: Flag,
    pub total_mv: Option<TotalMv>,
    pub distinct_names: Flag,
    /// Burning-Rune Demon: "for exactly two cards": as many, or none.
    pub exactly: Flag,
    pub kinds: OptMap<Oid, Vec<i32>>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskSacrifice {
    pub player: Pid,
    pub candidates: Vec<Oid>,
    pub count: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskProliferate {
    pub player: Pid,
    pub objects: Vec<Oid>,
    pub players: Vec<Pid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskChooseObjects {
    pub player: Pid,
    pub candidates: Vec<Oid>,
    pub min: i32,
    pub max: i32,
    pub text: Atom,
    pub source_name: Option<Atom>,
    pub revealed: OptVec<Oid>,
    /// Other cards the chooser looks at (the top of their library).
    pub seen: OptVec<Oid>,
    /// The answer's order matters.
    pub ordered: Flag,
    /// Sludge Titan: each chosen card stands for a different kind — the kinds each candidate can stand for.
    pub kinds: OptMap<Oid, Vec<i32>>,
    /// "… with total mana value N or less" (Lively Dirge): the chosen cards' mana values add up to `max` or less.
    pub total_mv: Option<TotalMv>,
    /// Eerie Ultimatum: "… with different names".
    pub distinct_names: Flag,
    /// Winter, Cynical Opportunist: "… with four or more card types among them" (or none at all, where `min` is 0).
    pub types_among: Option<TypesAmong>,
    /// Phyrexian Dreadnought: "… with total power 12 or greater" (or none at all): `max` is the least they must have.
    pub power_at_least: Option<TotalMv>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AskAsEnters {
    pub player: Pid,
    pub object: Oid,
    pub source_name: Atom,
    pub text: Atom,
    pub choice: Atom,
    pub amount: Option<i32>,
    pub candidates: OptVec<Oid>,
    pub options: OptVec<Atom>,
    /// size, loyalty: the lines of the card the engine couldn't read, one of which says what to set.
    pub lines: OptVec<Atom>,
}

// js: tag=kind
#[derive(Clone, Debug, PartialEq)]
pub enum PendingChoice {
    Mulligan(AskMulligan),
    BottomCards(AskBottomCards),
    OpeningBattlefield(AskOpeningBattlefield),
    DiscardToHandSize(AskDiscardToHandSize),
    KeepTapped(AskKeepTapped),
    UntapLimit(AskUntapLimit),
    Dredge(AskDredge),
    LegendRule(AskLegendRule),
    CommanderZone(AskCommanderZone),
    ManualResolution(AskManualResolution),
    DeclareAttackers(AskDeclareAttackers),
    DeclareBlockers(AskDeclareBlockers),
    AssignCombatDamage(AskAssignCombatDamage),
    TriggerTargets(AskTriggerTargets),
    Scry(AskScry),
    Surveil(AskSurveil),
    Discard(AskDiscard),
    May(AskMay),
    ChooseOption(AskChooseOption),
    CastFree(AskCastFree),
    CopyTargets(AskCopyTargets),
    Pay(AskPay),
    Search(AskSearch),
    Sacrifice(AskSacrifice),
    Proliferate(AskProliferate),
    ChooseObjects(AskChooseObjects),
    AsEnters(AskAsEnters),
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct OpeningBottom {
    pub player: Pid,
    pub count: i32,
    /// The rest of the hand is then exiled with this.
    pub powder: Option<Oid>,
}

/// Backup Plan: the hands a player drew, to keep one of.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct OpeningHands {
    pub player: Pid,
    pub hands: Vec<Vec<Oid>>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Opening {
    /// CR 702.106a: nobody has drawn a card yet: what conspiracies ask for first.
    pub before: Flag,
    pub hands: OptVec<OpeningHands>,
    /// Commanders whose color is chosen before the game begins.
    pub colors: OptVec<Oid>,
    pub undecided: Vec<Pid>,
    pub mulligans: Vec<Pid>,
    pub bottoms: Vec<OpeningBottom>,
    pub actions: OptVec<Pid>,
    /// CR 727.4: what the first player gets just before the first untap step of a game that was restarted.
    pub first: OptVec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AttackerState {
    pub zcc: i32,
    pub target: AttackTarget,
    /// CR 509.1h: stays blocked even if its blockers leave combat.
    pub blocked: bool,
    pub blockers: Vec<ObjectRef>,
    /// CR 702.22e: the band it was declared in, for the rest of combat.
    pub band: Option<i32>,
    /// CR 508.1d: it had to attack.
    pub forced: Flag,
    /// What it became blocked by this combat, still there or not; itself, by an effect alone.
    pub blocked_by: OptVec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct CombatBlocker {
    pub zcc: i32,
    pub blocking: Oid,
    pub also_blocking: OptVec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct CombatDamageQueue {
    pub player: Pid,
    pub choices: Vec<DamageChoice>,
}

/// CR 506.4c: something attacked that isn't any more, and who defended it then (CR 508.5).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct NoLongerAttacked {
    pub object: Oid,
    pub defender: Option<Pid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct CombatRemoved {
    pub zcc: i32,
    pub target: AttackTarget,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Combat {
    pub attackers: Map<Oid, AttackerState>,
    /// Blocker id → the attacker it blocks.
    pub blockers: Map<Oid, CombatBlocker>,
    /// CR 510.1: damage assignments still to be announced (defending players after the active player), and those made.
    pub damage_queue: Option<Vec<CombatDamageQueue>>,
    pub assigned: Option<Map<Oid, Vec<DamageAssignment>>>,
    pub attackers_declared: bool,
    /// Master Warcraft: the creatures somebody else chose to attack.
    pub chosen: Option<Vec<ObjectRef>>,
    /// CR 508.5: attackers since removed from combat, and what each was attacking.
    pub removed: OptMap<Oid, CombatRemoved>,
    /// CR 506.4c: planeswalkers and battles removed from combat while they were attacked.
    pub spared: OptVec<NoLongerAttacked>,
    /// Kytheon: the creatures declared as attackers this combat (CR 508.1).
    pub declared: OptVec<ObjectRef>,
    /// Aradesh: those that enlisted a creature this combat (CR 702.154a).
    pub enlisted: OptVec<ObjectRef>,
    /// Pack tactics: the attackers' total power as they were declared.
    pub declared_power: Option<i32>,
    /// Defending players still to declare blockers, in APNAP order (CR 802.4).
    pub to_declare_blockers: Vec<Pid>,
    /// Creatures that had first strike or double strike when a first-strike damage step began (CR 510.4).
    pub first_strikers: Nullable<Vec<Oid>>,
    /// CR 509: blockers have been declared (the blockers_done event was sent).
    pub blockers_done: Flag,
    /// Which damage step is current: the extra first-strike step or the regular one.
    pub damage_step: Nullable<Atom>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct LivePt {
    pub power: Val,
    pub toughness: Val,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct WhilePresent {
    pub id: Oid,
    pub zcc: i32,
    pub player: Option<Pid>,
}

/// A continuous effect from a resolved spell or ability (CR 611.2), locked to the objects it affected (CR 611.2c).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ContinuousEffect {
    pub id: Atom,
    pub timestamp: i32,
    pub source: ObjectRef,
    pub controller: Pid,
    pub objects: Vec<ObjectRef>,
    /// CR 611.2c: an effect that changes no characteristics or control ("Creatures without flying can't block this turn", Magmatic Chasm) applies to whatever
    /// matches this as it goes — creatures that enter later included. `objects` is empty.
    pub filter: Option<Node>,
    /// CR 707.2, 613.2a (layer 1): the objects are copies of this; the latest such effect is what they are (`apply_copies`).
    pub copy: Option<CardFace>,
    pub power: Option<i32>,
    pub toughness: Option<i32>,
    pub keywords: OptVec<Node>,
    pub rules: OptVec<Atom>,
    pub combat: Option<Node>,
    /// Layer 6: keywords it loses ("loses flying until end of turn").
    pub lose_keywords: OptVec<Atom>,
    /// "can't have or gain hexproof": stripped whatever grants it.
    pub cant_have: OptVec<Atom>,
    /// Layer 4: card types and subtypes it becomes; added to its own if `retainTypes` (CR 205.1b).
    pub types: Option<Vec<Atom>>,
    pub subtypes: Option<Vec<Atom>>,
    pub retain_types: Option<bool>,
    /// "… and isn't an artifact": these go, and the rest stays.
    pub lose_types: OptVec<Atom>,
    /// "becomes a legendary …": added to its own.
    pub supertypes: OptVec<Atom>,
    /// Layer 3: "… creature named Vitu-Ghazi".
    pub set_name: Option<Atom>,
    /// Layer 5: the colors it becomes.
    pub colors: Option<Vec<Atom>>,
    /// Layer 5: "in addition to its other colors" — colors it gets as well.
    pub add_colors: OptVec<Atom>,
    /// Layer 4: its creature types become these ("becomes a Bird").
    pub creature_types: Option<Vec<Atom>>,
    /// Layer 4 (CR 305.7): its land types become these; it loses its rules-text abilities.
    pub land_types: Option<Vec<Atom>>,
    /// Layer 6: "loses all abilities".
    pub lose_abilities: Flag,
    /// Layer 7b: power and toughness set to these values.
    pub set_power: Option<i32>,
    pub set_toughness: Option<i32>,
    /// Layer 7b: a granted "This creature's power and toughness are each equal to …" (Druid Class) — counted continuously for the object; granted, it isn't a
    /// characteristic-defining ability (CR 604.3a), so it applies in 7b (CR 613.4b).
    pub live_pt: Option<LivePt>,
    /// Layer 2 (CR 613.1b): this player controls the objects.
    pub control: Option<Pid>,
    /// Layer 7d (CR 613.4d): power and toughness switched.
    pub switch_pt: Flag,
    /// CR 611.2a: "until end of turn", or for the rest of the game when no duration is stated.
    pub until: Atom,
    /// CR 511.3: "until end of combat" — it ends as the end of combat step ends.
    pub end_of_combat: Flag,
    /// CR 611.2b: "for as long as ~ remains tapped" — it ends once that object isn't tapped (or is gone).
    pub while_tapped: Option<ObjectRef>,
    /// Sower of Temptation: "for as long as ~ remains on the battlefield"; `player`: "for as long as you control ~".
    pub while_present: Option<WhilePresent>,
    /// "Until this card is cast from exile".
    pub until_cast: Option<Oid>,
    /// CR 702.99c: for as long as this card remains exiled (the card encoded on the creature this is about).
    pub while_exiled: Option<ObjectRef>,
    /// "for as long as that Aura is attached to it": what is attached to the one object this is about.
    pub while_attached: Option<ObjectRef>,
    /// Promise of Loyalty: "for as long as it has a vow counter on it" — each object for as long as it has one (CR 611.2b).
    pub while_counter: Option<Atom>,
    /// Rootwater Matriarch: "for as long as that creature is enchanted" — for as long as it is like that.
    pub while_like: Option<Node>,
    /// "until your next turn": it ends as this player's next turn begins.
    pub until_turn_of: Option<Pid>,
    /// "until your next upkeep": it ends as this player's next upkeep step begins.
    pub until_upkeep_of: Option<Pid>,
    /// Halfdane: "until the end of your next upkeep": that of this player's first turn after this one (`after`).
    pub through_upkeep: Option<NextCombat>,
    /// Soul Sculptor: "until a player casts a creature spell".
    pub until_creature_cast: Flag,
    /// Glittering Lion: "this creature loses “Prevent all damage that would be dealt to this creature.”": the text of an ability.
    pub loses: Option<Atom>,
    /// "until the end of your next turn": it ends in the cleanup step of this turn.
    pub through_turn: Option<i32>,
    /// "until the next end step": it ends as that begins.
    pub until_end_step: Flag,
    /// Drop Tower: "or until any player rolls a 1, whichever comes first".
    pub until_one_rolled: Flag,
    /// Trench Behemoth: "during its controller's next combat phase", and only then.
    pub next_combat: Option<NextCombat>,
}
/// That player's combat phases, of which this many have begun already.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct NextCombat {
    pub player: Pid,
    pub after: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct TriggerInfoLki {
    pub counters: Map<Atom, i32>,
}

/// What paid costs were, for "the sacrificed creature's power" (CR 608.2h: as it last existed). CR 608.2h: what a sacrificed or discarded object was, as
/// it last existed ("the sacrificed creature's power", "if the discarded card wasn't a land card").
#[derive(Clone, Debug, Default, PartialEq)]
pub struct LkiStats {
    pub power: i32,
    pub toughness: i32,
    pub mana_value: i32,
    /// Which object it was (CR 400.7j: what moved it can find it where it went).
    pub at: Option<ObjectRef>,
    /// CR 608.2h: what a copy of it would be.
    pub copy: Option<CardFace>,
    pub types: OptVec<Atom>,
    pub subtypes: OptVec<Atom>,
    pub supertypes: OptVec<Atom>,
    pub colors: OptVec<Atom>,
    pub token: Flag,
    pub commander: Flag,
    /// CR 700.9.
    pub modified: Flag,
    pub suspected: Flag,
    /// Its creature types (every one, with changeling — CR 702.73a).
    pub creature_types: OptVec<Atom>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct CostLki {
    pub sacrificed: OptVec<LkiStats>,
    pub discarded: OptVec<LkiStats>,
    /// Food Chain: "Exile a creature you control" — what was exiled, as it last existed on the battlefield.
    pub exiled: OptVec<LkiStats>,
    /// Titan's Presence: "reveal a colorless creature card from your hand" — "the revealed card's power".
    pub revealed: OptVec<LkiStats>,
    /// CR 607.2a: the cards this payment exiled, as the objects they are in exile — "the exiled card" in the same spell or ability's text (Necropolis
    /// activated twice: each time, the card that activation exiled).
    pub exiled_cards: OptVec<ObjectRef>,
    /// CR 400.7j: the card this ability is of, as the object it became when it was discarded, exiled or sacrificed to pay for it (Kogla and Yidaro, Shifty Doppelganger).
    pub moved_self: Option<ObjectRef>,
    /// The creature tapped for a station ability.
    pub tapped: OptVec<LkiStats>,
    /// Scarlet Spider: "the mana value of the returned creature" (web-slinging, CR 702.188a).
    pub returned: OptVec<LkiStats>,
    /// Jeweled Amulet: the types of mana spent on it (only for an ability that asks).
    pub mana_types: OptVec<Atom>,
    /// Ice Cauldron, Illusionary Mask: each of them as often as it was spent.
    pub mana_paid: OptVec<Atom>,
    /// "If mana from a Treasure was spent to activate this ability": what made it (only for an ability that asks).
    pub mana_from: OptVec<ManaMaker>,
    /// What the creature returned for ninjutsu or sneak was attacking (CR 702.49c, 702.190b).
    pub attack_target: Option<AttackTarget>,
    /// Molten Hydra: "Remove all +1/+1 counters from this creature: … equal to the number of +1/+1 counters removed this way."
    pub counters_removed: Option<i32>,
}

/// What a trigger event was about, for "that creature" / "that player" (CR 603.10).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TriggerInfo {
    /// A state trigger (CR 603.8) — at most one of it waiting or on the stack.
    pub state: Flag,
    pub object: Option<ObjectRef>,
    pub player: Option<Pid>,
    /// "… deal damage to one or more of your opponents": those opponents.
    pub players: OptVec<Pid>,
    /// A stack entry the trigger is about (an ability that targeted something, for ward).
    pub entry: Option<Atom>,
    /// A "becomes the target" trigger: the permanent that became a target ("that creature").
    pub targeted: Option<ObjectRef>,
    /// "Whenever equipped creature …, it …": what the source was attached to as it triggered — "it", though that dies or the Equipment moves on.
    pub host: Option<ObjectRef>,
    /// CR 603.10a: the object as it last existed on the battlefield.
    pub lki: Option<TriggerInfoLki>,
    /// How much happened ("that much life", "that many +1/+1 counters"): damage dealt, life gained or lost.
    pub amount: Option<i32>,
    /// "The same number and kind of counters": those put on it, where something asks.
    pub kinds: OptMap<Atom, i32>,
    pub cause: Option<Cause>,
    /// Players finished voting: what each voted for.
    pub said: OptMap<Atom, Vec<Atom>>,
    /// A cast trigger: the mana spent to cast the spell (CR 601.2h), as it was cast — if it's countered, still known.
    pub mana_spent: Option<i32>,
    /// A cast trigger: the spell's mana value on the stack (X included, CR 202.3e) — if it's countered, still known.
    pub mv: Option<i32>,
    /// Zaxara: a cast trigger's "X" — the value of X chosen for that spell (CR 107.3), still known if it's countered.
    pub x: Option<i32>,
    /// CR 400.7f: a trigger on the enchanted permanent leaving — the Aura can be found in its owner's graveyard.
    pub aura_find: Flag,
    /// The Skullspore Nexus: the total power of the creatures that died together (as they last existed, CR 603.10a).
    pub power: Option<i32>,
    /// Tokens the original ability created, for a delayed trigger ("sacrifice it at the next end step").
    pub created: OptVec<ObjectRef>,
    /// What the original effect put onto the battlefield, for a delayed trigger ("Exile those creatures …").
    pub moved_onto: OptVec<ObjectRef>,
    /// CR 603.12: what the resolution that created a reflexive ability rolled, and what it sacrificed (as it last existed).
    pub die_result: Option<i32>,
    /// The result not chosen; and each of them.
    pub die_other: Option<i32>,
    pub die_results: OptVec<i32>,
    pub lki_this_way: Option<CostLki>,
}

/// A triggered ability waiting to be put on the stack (CR 603.3).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct PendingTrigger {
    pub id: Atom,
    pub controller: Pid,
    pub source: ObjectRef,
    pub source_name: Atom,
    /// The ability itself (printed, or defined by a keyword).
    pub ability: Node,
    pub info: TriggerInfo,
    /// What entered, or attacked, and had it trigger (kept only where a card of the game asks).
    pub cause: Option<Oid>,
    pub cause_attacked: Flag,
    /// Targets fixed in advance (a delayed trigger affects what its creator did, CR 603.7c).
    pub bound_targets: Option<Vec<Vec<TargetRef>>>,
    /// A delayed one: when it was made, as the number it was given then (CR 701.27f).
    pub since: Option<i32>,
    /// Its controller has said when it goes on the stack (CR 603.3b).
    pub ordered: Flag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ChosenThisWay {
    pub color: Option<Atom>,
    pub colors: OptVec<Atom>,
    pub creature_type: Option<Atom>,
    pub land_type: Option<Atom>,
    /// One of the words offered ("left or right").
    pub word: Option<Atom>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct MovedWas {
    pub id: Oid,
    pub effect: Atom,
    pub from: Atom,
    pub to: Atom,
    pub types: Vec<Atom>,
    pub subtypes: OptVec<Atom>,
    pub controller: Pid,
    pub token: Flag,
    pub mv: Option<i32>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct CountersPut {
    pub id: Oid,
    pub zcc: i32,
    pub counter: Atom,
    pub n: i32,
}

/// A spell or ability partway through resolving, waiting on a player's choice.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Resolution {
    /// The stack entry being resolved (it may have left the stack, e.g. a spell that exiles itself).
    pub entry: Arc<StackEntry>,
    /// What happens instead of a draw resolves on its own (draws.rs): what it interrupted.
    pub outer: Option<Box<Resolution>>,
    /// CR 614.5: what has already replaced the draws it is about.
    pub draws_applied: OptVec<Atom>,
    pub effects: Vec<Node>,
    pub index: i32,
    /// `note_number`, whatever has become of what noted it.
    pub noted_number: Option<i32>,
    /// Scratch space for the current effect (cleared as each effect finishes).
    pub memo: Map<Atom, Val>,
    /// Targets still legal as it began to resolve (CR 608.2b).
    pub targets: Vec<Vec<TargetRef>>,
    /// Controllers of targeted objects as resolution began, for "its controller" after it moves (CR 608.2h).
    pub lki: Map<Oid, Pid>,
    /// CR 400.7j: objects this resolution moved to a public zone, by their new zone-change count — it can still find them.
    pub found: OptMap<Oid, i32>,
    /// What the latest "create … token" effect created ("the token", "sacrifice it").
    pub created: OptVec<ObjectRef>,
    /// CR 614.1a: the "plus an additional token" replacements already applied to the token event in progress, by player.
    pub token_adds: OptMap<Atom, Vec<Atom>>,
    /// What the latest effect putting cards onto the battlefield put there ("They gain haste").
    pub moved_onto: OptVec<ObjectRef>,
    /// Permanents this resolution's proliferate put counters on (Ripples of Potential).
    pub proliferated: OptVec<ObjectRef>,
    /// How many times this ability has resolved this turn, counting this time ("if this is the second time …").
    pub ability_count: Option<i32>,
    /// Cosmium Confluence: "Put three +1/+1 counters on a Cave you control. It becomes …" — the one chosen.
    pub chosen_object: Option<ObjectRef>,
    /// "An opponent draws a card": the opponent chosen as this resolution needed one.
    /// The players this resolution had chosen, in order.
    pub chosen_before: OptVec<Pid>,
    pub chosen_opponent: Option<Pid>,
    /// CR 706.2: the result of the latest die roll this resolution made ("equal to the result").
    pub die_result: Option<i32>,
    /// The result not chosen; and each of them.
    pub die_other: Option<i32>,
    pub die_results: OptVec<i32>,
    /// CR 608.2h: what this resolution sacrificed, as it last existed ("the sacrificed creature's power").
    pub lki_this_way: Option<CostLki>,
    /// CR 701.38: the votes cast as this resolves, by option (or by object id, for a vote for objects).
    pub votes: OptMap<Atom, i32>,
    /// CR 701.38: the objects with the most votes or tied for most votes.
    pub voted: OptVec<ObjectRef>,
    /// Counters this resolution's remove-counters effects removed ("for each charge counter removed this way").
    pub counters_removed: Option<i32>,
    /// Cards each player discarded as this resolved ("the greatest number of cards a player discarded this way").
    pub discarded: OptMap<Atom, i32>,
    /// Cards each player drew as this resolved (Cut a Deal: "for each opponent who drew a card this way").
    pub drew: OptMap<Atom, i32>,
    /// The cards drawn as this resolved (Soldevi Sage: "then discard one of them").
    pub drawn_ids: OptVec<Oid>,
    /// "Repeat this process": the instructions repeated, which of `moves` are from this time round, and how often it has begun.
    pub process: Option<Node>,
    pub round: Option<i32>,
    pub rounds: Option<i32>,
    /// How many of `moves` were made by earlier effects than the one under way (Estrid: "then do the same for Aura cards").
    pub earlier: Option<i32>,
    /// The cards it revealed ("if a creature card is revealed this way").
    pub revealed: OptVec<Oid>,
    /// "the color of your choice", "the creature type of your choice" — chosen as this resolves.
    pub chosen: Option<ChosenThisWay>,
    /// Patriarch's Bidding: the creature types each player chose as this resolved ("of a type chosen this way").
    pub chosen_types: OptVec<Atom>,
    /// The name sticker this resolution put on something ("that sticker").
    pub sticker: Option<Atom>,
    /// The extra turn this resolution gave last ("that turn").
    pub extra_turn: Option<Atom>,
    /// Life lost to this resolution's effects ("the total life lost this way", CR 702.101a).
    pub life_lost: Option<i32>,
    /// … and by whom ("if you lost life this way").
    pub lost_by: OptMap<Atom, i32>,
    /// Delina: the process isn't repeated any more.
    pub process_over: Flag,
    /// Who took an offer made to several ("each player who discarded a card this way").
    pub accepted_by: OptVec<Pid>,
    /// Myr Battlesphere: how many permanents "you may tap X untapped Myr" tapped.
    pub tapped_this_way: Option<i32>,
    /// "Creatures tapped this way": which.
    pub tapped: OptVec<ObjectRef>,
    /// Damage this resolution's effects dealt ("You gain life equal to the damage dealt this way").
    pub damage_dealt: Option<i32>,
    /// The permanents this resolution dealt damage to (Underworld Fires: "a permanent dealt damage this way").
    pub damaged_objects: OptVec<ObjectRef>,
    pub damaged_players: OptVec<Pid>,
    /// Spells this resolution countered (Swift Silence: "for each spell countered this way").
    pub countered: Option<i32>,
    /// The permanents whose abilities this resolution countered (Trickbind).
    pub countered_sources: OptVec<ObjectRef>,
    /// How many players took an offer of this resolution ("the number of opponents who investigated this way").
    pub accepted: Option<i32>,
    /// Wheel of Misfortune: the numbers chosen, once they have all been revealed.
    pub numbers: OptMap<Atom, i32>,
    /// Hit the Mother Lode: the mana value of the card discovered (CR 701.57a).
    pub discovered_mv: Option<i32>,
    /// "The amount of mana that player lost this way."
    pub lost_mana: Option<i32>,
    /// CR 120.10: excess damage this resolution dealt to permanents ("the amount of excess damage dealt this way").
    pub excess: Option<i32>,
    /// What this resolution moved, by the effect that moved it ("for each creature destroyed this way"). `controller`: who controlled it as it moved ("its
    /// controller creates a 2/2 green Boar creature token"). `mv`: a spell's mana value as it left the stack, with its X (CR 202.3e) — what "that spell's
    /// mana value" is afterwards.
    pub moves: OptVec<MovedWas>,
    /// Fangs of Kalonia, Spectacular Showdown: the permanents this resolution put counters on ("each creature that had a +1/+1 counter put on it this way").
    pub counters_put: OptVec<CountersPut>,
    /// CR 705: the result of this resolution's coin flip.
    pub flip_won: Option<bool>,
    /// Ral Zarek: "for each coin that comes up heads" — the flips won (and lost) as this resolves (CR 705.2).
    pub flips_won: Option<i32>,
    pub flips_lost: Option<i32>,
    /// CR 701.30d: "If you win" after "Clash with an opponent".
    pub clash_won: Option<bool>,
    /// The cards of a library this resolution looked at or revealed ("from among them", "put the rest …").
    pub looked_at: OptVec<ObjectRef>,
    /// The spells it cast ("if you don't cast it", "each spell cast this way").
    pub cast_spells: OptVec<ObjectRef>,
    /// The copies of spells it made last.
    pub copies: OptVec<ObjectRef>,
    /// What was chosen as it resolved, by one player after another ("each permanent chosen this way", "all other …").
    pub picked: OptVec<ObjectRef>,
    /// What is in the piles that weren't chosen.
    pub unpicked: OptVec<ObjectRef>,
    /// It had players guess, or part something into piles.
    pub grouped: Flag,
    /// Whose coin came up tails.
    pub tails: OptVec<Pid>,
    /// What each player rolled.
    pub rolled: OptMap<Atom, i32>,
    /// What this resolution unattached an Equipment from ("tap that creature").
    pub was_attached: Option<ObjectRef>,
    /// The kind of counter chosen ("another counter of that kind").
    pub counter_kind: Option<Atom>,
    /// What each player said when each chose a word ("for each player who chose fame", "who voted for time").
    pub said: OptMap<Atom, Vec<Atom>>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct DelayedOn {
    pub who: Atom,
    pub filter: Node,
}

/// CR 603.7: a delayed triggered ability waiting for its moment ("at the beginning of the next end step").
#[derive(Clone, Debug, Default, PartialEq)]
pub struct DelayedTrigger {
    pub id: Atom,
    pub controller: Pid,
    pub source: ObjectRef,
    pub source_name: Atom,
    pub text: Atom,
    /// CR 511.2: "at end of combat" is the end of combat step.
    pub step: Atom,
    pub created_turn: i32,
    pub created_step: Atom,
    pub effects: Vec<Node>,
    /// CR 603.7c: it affects the same objects the original ability did.
    pub targets: Vec<Vec<TargetRef>>,
    pub info: Option<TriggerInfo>,
    /// "at the beginning of your next upkeep" (rebound): only on its controller's turn.
    pub whose: Option<Atom>,
    /// Phytotitan: "at the beginning of their next upkeep" — only on that player's turn.
    pub whose_player: Option<Pid>,
    /// Final Fortune: "At the beginning of that turn's end step" — the extra turn's (its id), no other's.
    pub in_turn: Option<Atom>,
    /// "The end step of that player's next turn": not this turn's.
    pub next_turn: Flag,
    /// "At the beginning of the next main phase this turn": gone with the turn.
    pub this_turn: Flag,
    /// Tenacious Pup: a one-time boon waits for as long as it takes.
    pub lasting: Flag,
    /// "When you next cast an instant or sorcery spell this turn": fires on that event instead of a step.
    pub on: Option<DelayedOn>,
    /// Earthbend (CR 701.66a): "When that land dies or is put into exile" — this permanent leaving for those zones.
    pub leaves: Option<ObjectRef>,
    /// Ugin, the Ineffable: "When that token leaves the battlefield" — for any zone.
    pub leaves_any_zone: Flag,
    /// Nafs Asp: "unless they pay {1} before that step" — what they can pay it for, gone if they do (CR 116.2c).
    pub unless: Option<Oid>,
    /// CR 702.50a (epic): "at the beginning of each of your upkeeps for the rest of the game", and the spell to copy then.
    pub kept: Option<Arc<KeptSpell>>,
}

/// A spell as it resolved, to be copied from then on.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct KeptSpell {
    pub entry: Arc<StackEntry>,
    pub object: Arc<GameObject>,
}

/// What a prevention effect does after it prevents damage (CR 615.5): its effects, who controls them, what made them.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct FollowUp {
    pub effects: Vec<Node>,
    pub controller: Pid,
    pub source: Option<ObjectRef>,
    /// Brace for Impact: "put a +1/+1 counter on that creature" — the targets of the spell that made the shield.
    pub targets: OptVec<Vec<TargetRef>>,
    /// Vigor: "that creature" is the permanent the damage would have been dealt to (else the source of the damage).
    pub about: Option<Atom>,
}

/// CR 615: a prevention effect from a resolved spell or ability, this turn only.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct PreventionShield {
    pub id: Atom,
    pub turn: i32,
    /// Damage to this player or object; absent means any.
    pub to: Option<TargetRef>,
    /// Damage from this object; absent means any source.
    pub by: Option<TargetRef>,
    /// "all", or how much is left of "the next N damage" (CR 615.7).
    pub amount: Val,
    pub combat: Flag,
    /// "The next time … would deal damage": used up by the first damage it prevents (CR 615.7).
    pub once: Flag,
    /// Obscuring Haze: "by creatures your opponents control" — whichever match as the damage would be dealt.
    pub by_filter: Option<Node>,
    /// "to creatures you control" — likewise for permanents dealt damage.
    pub to_filter: Option<Node>,
    /// Who "you" is for those filters.
    pub controller: Option<Pid>,
    /// "to you and/or permanents you control": to `to` or to what fits `to_filter`, not both.
    pub either: Flag,
    /// CR 614.9: "that damage is dealt to … instead" — not prevention.
    pub redirect: Option<TargetRef>,
    /// "… to that source's controller instead" (`controller`), "that creature deals that damage to itself instead" (`itself`).
    pub redirect_to: Option<Atom>,
    /// "it deals double that damage instead" — not prevention either.
    pub times: Option<i32>,
    /// Dark Sphere: "prevent half that damage, rounded down".
    pub half: Flag,
    /// Forcefield: "prevent all but 1 of that damage".
    pub all_but: Option<i32>,
    /// Blood of the Martyr: "you may have that damage dealt to you instead".
    pub optional: Flag,
    /// Silhouette: only damage that a spell or ability with that target causes.
    pub by_its_aim: Flag,
    /// Morningtide's Light: "Until your next turn, prevent all damage …" — it lasts until that player's next turn begins.
    pub until_turn_of: Option<Pid>,
    /// "For as long as this Saga remains on the battlefield."
    pub while_there: Option<ObjectRef>,
    /// "This combat."
    pub end_of_combat: Flag,
    /// CR 615.5: "For each 1 damage prevented this way, …" (Inkshield), "If damage is prevented this way, ~ deals that much damage to that source's
    /// controller" (Deflecting Palm) — done right after, with the amount prevented.
    pub then: Option<FollowUp>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct NextSpell {
    pub id: Atom,
    pub player: Pid,
    pub turn: i32,
    pub filter: Node,
    pub source: ObjectRef,
    pub uncounterable: Flag,
    pub reduce: Option<i32>,
    pub keyword: Option<Atom>,
    pub flash: Flag,
    /// World War Hulk.
    pub free: Flag,
    /// Marshland Bloodcaster: "you may pay life equal to that spell's mana value".
    pub life: Flag,
    /// Saheeli: affinity for artifacts — {1} less for each, counted as it is cast.
    pub per: Option<Node>,
    /// "… has cascade": keyword abilities it has as it is cast.
    pub gives: OptVec<Node>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct PlayerEffect {
    pub player: Pid,
    pub rule: Atom,
    pub last_turn: i32,
    /// "This combat": gone as it ends.
    pub end_of_combat: Flag,
    /// "For as long as ~ remains on the battlefield".
    pub while_there: Option<ObjectRef>,
    /// "For as long as you control ~": this player does.
    pub while_yours: Option<Pid>,
    pub filter: Option<Node>,
    pub amount: Option<i32>,
    pub timestamp: Option<i32>,
    /// Whose effect it is, where that player has something to choose.
    pub by: Option<Pid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct NextDraw {
    pub id: i32,
    pub turn: i32,
    pub player: Pid,
    /// What happens instead: whose it is, its targets and its X.
    pub entry: StackEntry,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct CastBan {
    pub players: Vec<Pid>,
    pub filter: Option<Node>,
    pub controller: Pid,
    pub last_turn: i32,
    pub from_zones: OptVec<Atom>,
    pub activate_non_mana: Flag,
    /// Irencrag Feat: only once they've cast this many spells this turn.
    pub after: Option<i32>,
    /// Azor, the Lawbringer: "during that player's next turn" — not before it.
    pub first_turn: Option<i32>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct UntilMonarch {
    pub controller: Pid,
    pub was: Nullable<Pid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ExiledUntil {
    pub source: ObjectRef,
    pub object: ObjectRef,
    pub monarch: Option<UntilMonarch>,
    pub return_to: Option<Atom>,
    /// "Phases out until …": it isn't in exile, and phases back in.
    pub phased: Flag,
    /// "Tap that creature as it phases in this way."
    pub tapped: Flag,
    /// The Pandorica: also once its source becomes untapped.
    pub while_tapped: Flag,
    /// Ferris Wheel: until this player rolls a 3 or less to visit their Attractions; and whether they have.
    pub low_roll_of: Option<Pid>,
    pub rolled_low: Flag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Reanimated {
    pub aura: ObjectRef,
    pub creature: ObjectRef,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct LastKnown {
    pub zcc: i32,
    /// What created it, of a token (Dance of Many: "when the token leaves the battlefield").
    pub made_by: Option<ObjectRef>,
    pub controller: Option<Pid>,
    pub owner: Option<Pid>,
    pub power: i32,
    pub toughness: i32,
    /// Its base power, if that was another number (CR 208.4b).
    pub base_power: Option<i32>,
    pub mv: i32,
    pub name: Option<Atom>,
    pub tapped: Flag,
    pub counters: OptMap<Atom, i32>,
    pub modified: Option<bool>,
    pub enchanted: Flag,
    pub equipped: Flag,
    pub types: OptVec<Atom>,
    pub subtypes: OptVec<Atom>,
    pub supertypes: OptVec<Atom>,
    pub colors: OptVec<Atom>,
    pub keywords: OptVec<Atom>,
    pub enchanted_player: Option<Pid>,
    pub attached_to: Option<ObjectRef>,
    /// What was attached to it.
    pub attached: OptVec<ObjectRef>,
    pub copy_of: Option<CardFace>,
    pub copy: CardFace,
    pub text_box: Option<Nullable<CardFace>>,
    pub reworded: OptVec<Reworded>,
    pub granted: OptVec<Node>,
    pub face_down: Option<Atom>,
    pub chosen: Option<Chosen>,
    pub cast: Option<CastInfo>,
    pub mutated: i32,
    /// It had lost what is printed on it (Humility).
    pub silenced: Option<bool>,
    /// It had the greatest power among its controller's creatures; only in a game where a card asks.
    pub greatest: Flag,
    /// CR 506.5: it was attacking alone, or blocking alone.
    pub alone: Flag,
    /// What it had dealt damage to.
    pub hurt: OptVec<Atom>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Ceased {
    pub card: Atom,
    pub face: i32,
    pub copy_of: Option<CardFace>,
    pub owner: Pid,
    pub controller: Pid,
    pub zcc: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct MayPlay {
    pub object: ObjectRef,
    pub player: Pid,
    pub mode: Atom,
    pub last_turn: i32,
    pub first_turn: Option<i32>,
    pub until_end_step: Flag,
    /// "Until the beginning of your next upkeep": gone once the untap step of its last turn is over.
    pub until_upkeep: Flag,
    /// "Until end of combat on your next turn."
    pub until_combat_ends: Flag,
    /// CR 702.185a: a warped card, to be cast from exile on a later turn.
    pub warped: Flag,
    pub free: Flag,
    /// "Pay life equal to its mana value rather than pay its mana cost."
    pub life: Flag,
    /// "You may play one of those cards": the cards that go together; playing one is all of it.
    pub one_of: Option<Atom>,
    /// "You may play up to two of those cards": how many of them are left to play (none said: one).
    pub left: Option<i32>,
    pub cost: Option<Atom>,
    pub any_color: Option<Val>,
    pub exile_on_leave: Flag,
    pub face: Option<i32>,
    pub more: Option<i32>,
    /// What goes with casting it this way (`cost`, `rider`, `whenPlayed`, `flash`): the same words as a `play_pass`.
    pub pass: Option<Node>,
    /// What gave it, and how long that holds: "for as long as you control ~" (`controlled`), "for as long as ~ remains on the battlefield"
    /// (`here`), "until you exile another card with ~" (`another`).
    pub by: Option<ObjectRef>,
    pub held: Atom,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct GraveyardGrant {
    pub player: Pid,
    pub filter: Node,
    pub turn: i32,
    pub key: Atom,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EnteringNow {
    pub object: Oid,
    pub zcc: i32,
    pub node: Node,
    /// What it says to do is being done.
    pub doing: Flag,
    pub opponent: Option<Pid>,
    pub hosts: OptVec<ObjectRef>,
    pub players: OptVec<Pid>,
}

/// CR 500.7: a turn to be taken after the current one, besides the players' own. `unpreventable`: damage can't be prevented during it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ExtraTurn {
    pub id: Atom,
    pub player: Pid,
    pub unpreventable: Flag,
    /// Savor the Moment: "Skip the untap step of that turn."
    pub no_untap: Flag,
    /// Kang: "During that turn, power-up abilities can't be activated."
    pub rules: OptVec<Atom>,
}

/// (`base`: whose turn in the turn order came last; `asked`: what has offered its controller to skip it.)
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TurnWaits {
    pub player: Pid,
    pub base: Pid,
    pub extra: Option<ExtraTurn>,
    pub asked: Vec<Oid>,
}

/// Word of Command: who was controlled before (by the one that has it now), and whether only lands are tapped for mana.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Told {
    pub was: Option<Controlled>,
    pub lands: Flag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Controlled {
    pub player: Pid,
    pub by: Pid,
    /// Only for this combat phase; `by` was making the player's decisions before it.
    pub combat: Flag,
    pub before: Option<Pid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ControlNext {
    pub player: Pid,
    pub by: Pid,
    pub extra_turn: Flag,
    /// "During their next combat phase."
    pub combat: Flag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvGameStarted {
    pub order: Vec<Pid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvShuffled {
    pub player: Pid,
    /// Whose spell or ability made them, if not their own.
    pub by: Option<Pid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvDrew {
    pub player: Pid,
    pub object: Oid,
    pub nth: Option<i32>,
    pub revealed: Flag,
    pub first_in_draw_step: Flag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvMulligan {
    pub player: Pid,
    pub count: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvKept {
    pub player: Pid,
    pub bottomed: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvTurnBegan {
    pub turn: i32,
    pub player: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvStep {
    pub step: Atom,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvPriority {
    pub player: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvPassed {
    pub player: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvMoved {
    pub object: Oid,
    pub from: Atom,
    pub to: Atom,
    pub controller: Pid,
    pub card: Atom,
    pub face: i32,
    pub token: Flag,
    /// Counters it had, when it left the battlefield (CR 603.10a look-back).
    pub counters: OptMap<Atom, i32>,
    /// Kodama of the East Tree: the permanent whose ability put it onto the battlefield.
    pub by: Option<ObjectRef>,
    /// CR 712.21: the second card of a melded permanent that left the battlefield — put into the zone like a card (it triggers "a card is put into a
    /// graveyard"), but it isn't another permanent leaving (nor dying).
    pub meld_part: Flag,
    /// Not every player saw which card it was: a card drawn, put into a library, exiled face down (set as the history is kept).
    pub hidden: Flag,
    pub cause: Option<Cause>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvControlChanged {
    pub object: Oid,
    pub controller: Pid,
    pub from: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvPrevented {
    pub source: Oid,
    pub amount: i32,
    pub to: Option<DamageRecipient>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvCreated {
    pub object: Oid,
    pub controller: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvCompanion {
    pub player: Pid,
    pub object: Oid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvEmblem {
    pub object: Oid,
    pub controller: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvAttached {
    pub object: Oid,
    pub to: Oid,
    pub player: Flag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvUnattached {
    pub object: Oid,
    pub from: Oid,
    pub from_zcc: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvBecameCopy {
    pub object: Oid,
    pub of: Oid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvCopied {
    pub object: Oid,
    pub of: Oid,
    pub controller: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvPrepared {
    pub object: Oid,
    pub prepared: bool,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvTurnedFaceUp {
    /// CR 702.37f: the X of its morph cost.
    pub x: Option<i32>,
    /// Who did.
    pub by: Pid,
    pub object: Oid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvDayNight {
    pub to: Atom,
    pub from: Option<Atom>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvSpeed {
    pub player: Pid,
    pub speed: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvCoinFlip {
    pub player: Pid,
    pub won: bool,
    /// CR 705.2: only heads (`won`) or tails counted, and nobody won or lost.
    pub sides: Flag,
}

/// CR 702.140d.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvMutated {
    pub object: Oid,
    pub player: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvExerted {
    pub object: Oid,
    pub player: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvClashed {
    pub player: Pid,
    pub won: bool,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvGoaded {
    pub object: Oid,
    pub by: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvStickered {
    pub object: Oid,
    pub player: Pid,
    pub sticker: Atom,
    pub kind: Atom,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvDesignation {
    pub player: Pid,
    pub name: Atom,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvDiscarded {
    pub object: Oid,
    pub player: Pid,
    pub madness: Flag,
    /// CR 701.9c: into a library instead, so nobody else knows what it was.
    pub hidden: Flag,
    /// Whose spell or ability caused it, if one did.
    pub by: Option<Pid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvTriggered {
    pub source: Oid,
    pub text: Atom,
    pub controller: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvCountered {
    pub object: Oid,
    pub by: Option<Pid>,
    pub caster: Option<Pid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvFizzled {
    pub entry: Arc<StackEntry>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvRegenerated {
    pub object: Oid,
    /// By which shield, if something is to come of it.
    pub shield: Option<Atom>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvBecameTarget {
    pub object: Oid,
    pub spell: Option<Oid>,
    pub entry: Option<Atom>,
    pub controller: Pid,
    pub first: Flag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvFlipped {
    pub object: Oid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvTransformed {
    pub object: Oid,
    pub face: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvScried {
    pub player: Pid,
    pub top: i32,
    pub bottom: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvForaged {
    pub player: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvSurveilled {
    pub player: Pid,
    pub top: i32,
    pub graveyard: i32,
    pub first: Flag,
    /// The cards put into the graveyard.
    pub objects: OptVec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvRevealed {
    pub player: Pid,
    pub objects: Vec<Oid>,
    pub cards: OptVec<Atom>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvChosen {
    pub object: Oid,
    pub choice: Atom,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvPlayerCounters {
    pub player: Pid,
    pub counter: Atom,
    pub delta: i32,
    pub by: Option<Pid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvClassLevel {
    pub object: Oid,
    pub level: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvMonarch {
    pub player: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvExplored {
    pub object: Oid,
    pub land: bool,
    /// There was no card to reveal.
    pub nothing: Flag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvTapped {
    pub object: Oid,
    pub tapped: bool,
    /// Whose spell or ability did it, if one did.
    pub by: Option<Pid>,
    /// CR 508.1f: as it was declared as an attacker.
    pub attacking: Flag,
    /// CR 502.3: as its controller untapped their permanents.
    pub untap_step: Flag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvManaAdded {
    pub player: Pid,
    pub mana: Vec<Atom>,
    pub source: Option<Oid>,
    pub spend: Option<Node>,
    pub triggered: Flag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvLandPlayed {
    pub player: Pid,
    pub object: Oid,
    pub from: Option<Atom>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvSearched {
    pub player: Pid,
    pub owner: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvProliferated {
    pub player: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvCast {
    pub player: Pid,
    pub object: Oid,
    pub nth: Option<i32>,
    pub mana_before: Option<i32>,
    pub mana_spent: Option<i32>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvCrime {
    pub player: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvSacrificed {
    pub object: Oid,
    pub player: Pid,
    pub exploited_by: Option<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvMilled {
    pub player: Pid,
    pub objects: Vec<Oid>,
    pub cards: OptVec<Atom>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvBecameMonstrous {
    pub object: Oid,
    pub amount: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvRingTempted {
    pub player: Pid,
    pub object: Option<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvRoomEntered {
    pub player: Pid,
    pub card: Atom,
    pub room: Atom,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvDungeonCompleted {
    pub player: Pid,
    pub card: Atom,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvInitiative {
    pub player: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvPhased {
    pub object: Oid,
    pub out: bool,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvVoted {
    pub player: Pid,
    pub choice: Atom,
    pub object: Option<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvDieRolled {
    pub player: Pid,
    pub sides: i32,
    pub result: i32,
    /// Before anything was added (CR 706.2).
    pub natural: i32,
    /// Which of the dice that player rolled this turn it is.
    pub nth: i32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvEvidenceCollected {
    pub player: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvUnlocked {
    pub object: Oid,
    pub half: i32,
    pub player: Pid,
    pub full: bool,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvAbilityActivated {
    pub player: Pid,
    pub source: Oid,
    pub text: Atom,
    pub entry: Atom,
    pub loyalty: Flag,
    /// Of a mana ability: how much mana it made.
    pub made: Option<i32>,
    /// How many loyalty counters were removed to activate it.
    pub removed: Option<i32>,
    /// {T} is in its cost.
    pub taps: Flag,
    /// {X} is in its cost.
    pub has_x: Flag,
    /// Where its source was, if not on the battlefield.
    pub from: Option<Atom>,
    /// How much life was paid to activate it, and whether permanents were sacrificed (told only if something in the game listens).
    pub life: Option<i32>,
    pub sacrificed: Flag,
    /// How much mana was spent on it, and what made that.
    pub paid: Option<i32>,
    pub mana_from: OptVec<ManaMaker>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvResolved {
    pub entry: Arc<StackEntry>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvLife {
    pub player: Pid,
    pub delta: i32,
    pub life: i32,
    pub first_gain: Flag,
    pub first_loss: Flag,
    /// It comes from damage (CR 120.3a).
    pub by_damage: Flag,
    pub cause: Option<Cause>,
}
/// Whose spell or ability did it: said only where a card asks (`caused`).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Cause {
    pub player: Pid,
    pub source: ObjectRef,
    pub spell: Flag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvCounters {
    pub object: Oid,
    pub counter: Atom,
    pub delta: i32,
    pub by: Option<Pid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvManual {
    pub player: Pid,
    pub op: ManualOp,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvAttacksDeclared {
    pub attacks: Vec<AttackDecl>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvBlocksDeclared {
    /// CR 509.4: put onto the battlefield blocking, so that it never "blocked"; `unblocked`: what it blocks wasn't blocked until then.
    pub put: Flag,
    pub unblocked: Flag,
    /// Balduvian Warlord: made to block it when blockers had been declared.
    pub late: Flag,
    pub player: Pid,
    pub blocks: Vec<BlockDecl>,
    /// Attackers an effect made blocked, by no creature (CR 509.1h).
    pub by_effect: OptVec<Oid>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvDamage {
    pub source: Oid,
    pub source_zcc: Option<i32>,
    pub to: DamageRecipient,
    /// CR 400.7: the object it was that was dealt it.
    pub to_zcc: Option<i32>,
    pub amount: i32,
    pub combat: bool,
    /// The source was a spell (it may be a card in a graveyard by the time anything looks).
    pub spell: Flag,
    /// CR 120.10: how much of it was excess damage.
    pub excess: Option<i32>,
    /// It was dealt by a spell to the only thing that targeted.
    pub sole_target: Flag,
}

/// Something the rules have a word for (CR 701, 702: "evolves", "becomes crewed", "faces a dilemma"), done by a player or a
/// permanent, that nothing else is recorded about.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvDid {
    pub what: Atom,
    pub player: Pid,
    pub object: Option<Oid>,
    /// What it was done to, or with: the Vehicle a creature crewed.
    pub other: Option<Oid>,
    /// CR 400.7: which objects those were.
    pub zcc: Option<i32>,
    pub other_zcc: Option<i32>,
    /// How much: the life paid.
    pub n: Option<i32>,
    /// Whose spell or ability did it to them: a player who became a target.
    pub by: Option<Pid>,
    /// The ability that did it, where it is one: on the stack.
    pub entry: Option<Atom>,
    /// The mana it was paid with: a cumulative upkeep.
    pub mana: OptMap<Atom, i32>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvPlayerLost {
    pub player: Pid,
    pub reason: Atom,
    /// The artifacts and creatures they controlled (only in a game with a card that asks).
    pub had: OptVec<ObjectRef>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EvGameOver {
    pub winner: Nullable<Pid>,
}

// js: tag=type
#[derive(Clone, Debug, PartialEq)]
pub enum GameEvent {
    GameStarted(EvGameStarted),
    Shuffled(EvShuffled),
    Drew(EvDrew),
    Mulligan(EvMulligan),
    Kept(EvKept),
    TurnBegan(EvTurnBegan),
    Step(EvStep),
    Priority(EvPriority),
    Passed(EvPassed),
    Moved(EvMoved),
    ControlChanged(EvControlChanged),
    Prevented(EvPrevented),
    Created(EvCreated),
    Emblem(EvEmblem),
    Companion(EvCompanion),
    Attached(EvAttached),
    Unattached(EvUnattached),
    BecameCopy(EvBecameCopy),
    Copied(EvCopied),
    Prepared(EvPrepared),
    TurnedFaceUp(EvTurnedFaceUp),
    DayNight(EvDayNight),
    Speed(EvSpeed),
    CoinFlip(EvCoinFlip),
    Exerted(EvExerted),
    Mutated(EvMutated),
    Did(EvDid),
    Clashed(EvClashed),
    Goaded(EvGoaded),
    Stickered(EvStickered),
    Designation(EvDesignation),
    Discarded(EvDiscarded),
    Triggered(EvTriggered),
    Countered(EvCountered),
    Fizzled(EvFizzled),
    Regenerated(EvRegenerated),
    BecameTarget(EvBecameTarget),
    Transformed(EvTransformed),
    Flipped(EvFlipped),
    Scried(EvScried),
    Foraged(EvForaged),
    Surveilled(EvSurveilled),
    Revealed(EvRevealed),
    Chosen(EvChosen),
    PlayerCounters(EvPlayerCounters),
    ClassLevel(EvClassLevel),
    Monarch(EvMonarch),
    Explored(EvExplored),
    Tapped(EvTapped),
    ManaAdded(EvManaAdded),
    LandPlayed(EvLandPlayed),
    Searched(EvSearched),
    Proliferated(EvProliferated),
    Cast(EvCast),
    Crime(EvCrime),
    Sacrificed(EvSacrificed),
    Milled(EvMilled),
    BecameMonstrous(EvBecameMonstrous),
    RingTempted(EvRingTempted),
    RoomEntered(EvRoomEntered),
    DungeonCompleted(EvDungeonCompleted),
    Initiative(EvInitiative),
    Phased(EvPhased),
    Voted(EvVoted),
    DieRolled(EvDieRolled),
    EvidenceCollected(EvEvidenceCollected),
    Unlocked(EvUnlocked),
    BlockersDone,
    AbilityActivated(EvAbilityActivated),
    Resolved(EvResolved),
    Life(EvLife),
    Counters(EvCounters),
    Manual(EvManual),
    AttacksDeclared(EvAttacksDeclared),
    BlocksDeclared(EvBlocksDeclared),
    Damage(EvDamage),
    PlayerLost(EvPlayerLost),
    GameOver(EvGameOver),
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Cycled {
    pub player: Pid,
    pub source: Oid,
    pub entry: Atom,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct EnteredAs {
    pub types: Vec<Atom>,
    pub subtypes: Vec<Atom>,
    pub supertypes: Vec<Atom>,
    pub token: Flag,
}

/// What the game keeps count of during a turn that isn't a happening to ask about: marks on objects (what entered, what was targeted, where counters were
/// put), cards drawn, and once-a-turn permissions used. (What moved, was made, was sacrificed, was discarded or was done by a player, the spells cast,
/// the life gained and lost, the damage dealt and the attacks made are asked of the turn's history instead: history.ts.)
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TurnLog {
    /// Who was the monarch as this turn began.
    pub monarch_then: Option<Pid>,
    /// Sengir, the Dark Baron: each player's life total as this turn began (only in a game with a card that asks).
    pub life_then: OptMap<Pid, i32>,
    /// Who wouldn't help, or not enough, with which spell.
    pub unhelped: OptVec<(Pid, Oid)>,
    /// The mana paid so far for what is resolving.
    pub paid_resolving: OptMap<Atom, i32>,
    /// Mindstorm Crown: how many cards were in each hand as the turn began.
    pub hand_then: OptMap<Pid, i32>,
    /// CR 701.65b, 701.66b, 701.67c, 702.189b: who bent what this turn; only in a game where a card asks.
    pub bent: OptVec<(Pid, Atom)>,
    /// CR 701.52a: which Attractions were visited, by whom.
    pub visited: OptVec<(Pid, Atom)>,
    /// Power Surge: the untapped lands each player controlled as it began.
    pub untapped_then: OptMap<Pid, i32>,
    /// Rasputin Dreamweaver: the permanents that were untapped as this turn began.
    pub untapped_objects: OptVec<ObjectRef>,
    /// How many cards each player foretold; only in a game where that changes what it costs.
    pub foretold: OptMap<Pid, i32>,
    /// Combat phases begun this turn (Genji Glove: "if it's the first combat phase of the turn").
    pub combat_phases: Option<i32>,
    /// Upkeep and end steps begun this turn ("if it's the first end step of the turn").
    pub upkeep_steps: Option<i32>,
    pub end_steps: Option<i32>,
    /// Valiant Rescuer: the cycling abilities activated this turn, in order (who, which card, the stack entry).
    pub cycled: OptVec<Cycled>,
    /// Whispering Snitch: the players who've surveilled this turn.
    pub surveilled: OptVec<Pid>,
    pub scried: OptVec<Pid>,
    /// Who activated an exhaust ability this turn (CR 702.177).
    pub exhausted: OptVec<Pid>,
    /// Who faced a dilemma, each time (they chose modes).
    pub dilemmas: OptVec<Pid>,
    pub ventured: OptVec<Pid>,
    /// Who tapped a land for mana (Desolation).
    pub mana_lands: OptVec<Pid>,
    /// What could have been declared as an attacker, where a card asks (Season of the Witch).
    pub able: OptVec<ObjectRef>,
    /// How many dice each player has rolled this turn.
    pub dice: OptMap<Atom, i32>,
    /// Eelectrocute: "as long as you've rolled a 6 this turn": what they rolled.
    pub rolled: OptMap<Atom, Vec<i32>>,
    /// Forge Anew: the players who activated an equip ability this turn.
    pub equipped: OptVec<Pid>,
    /// Moonlit Meditation: the players who have created a token this turn.
    pub made_tokens: OptVec<Pid>,
    /// Active players who have drawn in this turn's draw step ("except the first one you draw in each of your draw steps").
    pub draw_step_drew: OptVec<Pid>,
    /// Cards the active player has actually drawn in this turn's draw step (Orcish Bowmasters).
    pub draw_step_cards: Option<i32>,
    /// Cards each player has drawn this turn.
    pub drawn: OptMap<Atom, i32>,
    /// Which cards ("cards in your hand drawn this turn", Sylvan Library).
    /// What each player voted for, the last time players voted.
    pub said: OptMap<Atom, Vec<Atom>>,
    /// How many spells and abilities had players guess, or part cards into piles (only where a card asks).
    pub grouped: Option<i32>,
    pub drawn_ids: OptMap<Atom, Vec<Oid>>,
    /// The last card each player drew (only in a game with a card that asks: Jandor's Ring).
    pub last_drawn: OptMap<Atom, ObjectRef>,
    /// Permanents that entered the battlefield this turn, by controller (celebration).
    pub entered: OptMap<Atom, Vec<Oid>>,
    /// What each of them was as it entered — for a token that has since left and ceased to exist (CR 704.5d).
    pub entered_as: OptDense<Arc<EnteredAs>>,
    /// Who has targeted each object this turn (valiant: "for the first time each turn").
    pub targeted: OptMap<Oid, Vec<Pid>>,
    /// Danny Pink: the first counters event this turn for each object, keyed "id:zcc".
    pub first_counters: OptMap<Atom, Arc<GameEvent>>,
    /// Fairgrounds Trumpeter: controllers of permanents +1/+1 counters were put on this turn.
    pub plus_counters_on: OptVec<Pid>,
    /// Lurrus: the "once during each of your turns" graveyard permissions used this turn (source id:zcc).
    pub graveyard_casts: OptVec<Atom>,
    /// Storage Matrix: the type of permanents that untap in this untap step.
    pub untap_type: Option<Atom>,
    /// Fasting: whoever could skip their draw step this turn didn't.
    pub draw_step_kept: Flag,
    /// Darksteel Monolith: the once-each-turn free-cast permissions used this turn (source id:zcc).
    pub free_once: OptVec<Atom>,
    /// CR 116.2d: who ignores the effect of which permanent's static ability until end of turn.
    /// What was tapped to pay for an ability, and of what; only in a game where a card asks.
    pub tapped_for: OptVec<TappedFor>,
    /// Melira: who can't get any more poison counters this turn.
    pub poison_capped: OptVec<Pid>,
    pub ignoring: OptVec<Atom>,
    /// Alliance-style "if this is the second time this ability has resolved this turn": resolutions so far, by ability (source id:zcc:text).
    pub ability_resolutions: OptMap<Atom, i32>,
    /// Dragon Whelp: how many times each ability has been activated this turn (by source and text).
    pub ability_activations: OptMap<Atom, i32>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ExtraPhaseBegin {
    pub effects: Vec<Node>,
    pub controller: Pid,
    pub source: ObjectRef,
    pub source_name: Atom,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ExtraPhase {
    /// 'beginning': an additional beginning phase; 'upkeep_alone': one with no other step; 'upkeep', 'end': an additional step like the one just over; none of these: a combat phase.
    pub phase: Option<Atom>,
    pub main: bool,
    pub begin: Option<ExtraPhaseBegin>,
    pub only: Option<OnlyThese>,
}
/// Last Night Together: "Only the chosen creatures can attack during that combat phase."
#[derive(Clone, Debug, Default, PartialEq)]
pub struct OnlyThese {
    pub filter: Node,
    pub controller: Pid,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct InExtra {
    pub beginning: Flag,
    /// Only the one step of that phase.
    pub alone: Flag,
    pub main: bool,
    pub then: Atom,
    pub main_now: Flag,
    pub only: Option<OnlyThese>,
}

/// What happened this turn, kept once: each event a "this turn" question can be about, with what it was about as it then was (CR 603.10a: what left the
/// battlefield, as it last existed there; CR 608.2h). "If a creature died this turn", "for each permanent you sacrificed this turn", "if a card left your
/// graveyard this turn" are questions asked of this one history — a new one of their kind needs nothing recorded for it as the game goes. * So are the
/// questions about spells cast, life, damage, attacks and discards. Each cast is kept with the spell as it was cast, in the order they were cast (storm,
/// CR 702.40a: "each spell cast before it this turn"; "your second spell each turn"; "if you've cast another blue spell this turn"); each gain or loss of
/// life as it happened; each time damage was dealt, with its source as it then was (prowl, CR 702.76a: "a source that … had any of this spell's creature
/// types"); each creature declared as an attacker, with what it attacked and what it was; each card discarded. How many, how much and who are worked out
/// when asked. * (The turn log in conditions.ts keeps what isn't a happening to ask about: marks on objects — what entered, what was targeted, where
/// counters were put — cards drawn, and once-a-turn permissions used.) * Nothing here is hidden information, so every player's view of the game carries
/// it whole: a move is kept with the card it was only if all players saw that card at one end of it. A card exiled face down is kept as that and no more;
/// a move no one sees the card of — a draw, a card put back, a spell or permanent turned face down — isn't kept; a spell cast face down is kept as what
/// it showed, a 2/2 creature spell with no name. * An entry is never changed once recorded: the states of a game share them (actions.ts), each with its
/// own list. * What a question can be about — died, left, sacrificed, created … — is the schema's list (HAPPENINGS): each kind is a reading of the events
/// kept (`happened`), and a card's question is a kind and a filter on what it was about (`countHappened`). The compiler reads such a question from the
/// card's words; nothing is added here for it. / What an event was about, as it then was.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Was {
    pub id: Oid,
    /// Who controlled it: for what left the battlefield, its last controller; for a sacrifice, who sacrificed it.
    pub controller: Pid,
    /// Its owner — unknown for something that had ceased to exist before the event was recorded.
    pub owner: Option<Pid>,
    pub token: bool,
    /// Its card types as it last existed on the battlefield, for what was there; a spell's, on the stack; else as its card is printed.
    pub types: Vec<Atom>,
    pub subtypes: Vec<Atom>,
    pub supertypes: Vec<Atom>,
    /// Its colors, of what attacked or blocked ("was blocked by a blue creature").
    pub colors: Vec<Atom>,
    /// What it was called, of something that left the battlefield ("a creature not named …").
    pub name: Option<Atom>,
    /// Its card types as printed on the face it showed (a land that was a creature is still printed a Land).
    pub printed: Vec<Atom>,
    /// Which object it was (CR 400.7: one that changes zones is a new object) — kept where a question tells one from another: a spell cast, a source of
    /// damage, a creature that attacked, a card discarded (as the object it became).
    pub zcc: Option<i32>,
    /// Whether it was a commander (freerunning, CR 702.173a; "if you attacked with a commander this turn").
    pub commander: Flag,
    /// CR 700.9: whether it was modified as it left the battlefield.
    pub modified: Flag,
    /// The power it had as it left the battlefield; only in a game where a card asks.
    pub power: Option<i32>,
    /// Who controlled the permanent counters were put on (`controller` is who put them there).
    pub under: Option<Pid>,
}

/// A spell as it was cast: what a question later in the turn is told of it, whatever has become of the card since.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct SpellWas {
    pub name: Atom,
    pub colors: Vec<Atom>,
    pub power: i32,
    pub toughness: i32,
    pub has_pt: bool,
    pub keywords: Vec<Node>,
    /// Its mana value on the stack (CR 202.3e: with X as chosen).
    pub mv: i32,
    /// Where it was cast from.
    pub from: Option<Atom>,
    /// CR 702.185: cast for its warp cost.
    pub warped: Flag,
    /// The object it was on the stack, for whatever else a filter asks of it — kept for a spell cast face up, which everyone saw. (What a face-down spell is,
    /// no one is told: CR 708.4.)
    pub object: Option<Arc<GameObject>>,
    /// Its place on the stack as it was cast — its targets, its X, its modes: with the object, what there is to copy of it once it has left the stack (CR
    /// 608.2h: "copy it" after it has been countered).
    pub entry: Option<Arc<StackEntry>>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AttackWas {
    pub attacker: Oid,
    pub target: AttackTarget,
    pub by: Pid,
}

/// One thing that happened: the event, and what it was about.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Happening {
    pub e: Arc<GameEvent>,
    /// What moved, was made, was sacrificed or was discarded; the spell cast; the source of damage; the creature that attacked.
    pub was: Option<Arc<Was>>,
    /// A spell cast.
    pub spell: Option<Arc<SpellWas>>,
    /// An attack: one creature of those declared (CR 508.1), what it attacked, and who attacked with it.
    pub attack: Option<AttackWas>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct GameState {
    /// The last choice made was made in secret: only who made it is told what it was.
    pub secret_answer: Flag,
    /// "Choose one that hasn't been chosen": the modes each object's ability had chosen (keyed by object, zcc and text).
    pub modes_chosen: OptMap<Atom, ModesChosen>,
    /// High Tide: triggered mana abilities a resolved spell set up for the rest of this turn.
    pub mana_triggers: OptVec<ManaTrigger>,
    /// CR 603.7: "Whenever that creature deals combat damage to a player this turn, …" — triggered abilities a resolved spell or ability created for the rest
    /// of the turn. `targets`: the creator's targets, which the ability refers to. / Triggered abilities made for a while (CR 603.7): through turn `turn` —
    /// or until `untilTurnOf`'s next turn begins.
    pub turn_triggers: OptVec<TurnTrigger>,
    /// A spell with assist that another player is asked to help with.
    pub casting: Option<Box<HeldCast>>,
    /// Cyclopean Tomb: which lands each of them has put a mire counter on, and not removed them from since.
    pub mired: OptVec<(ObjectRef, ObjectRef)>,
    pub config: GameConfig,
    /// Definitions of every card in this game, so a game is self-contained and replayable.
    pub cards: Arc<Cards>,
    pub players: Map<Pid, PlayerState>,
    /// Seating / turn order.
    pub order: Vec<Pid>,
    /// Aeon Engine: it goes the other way round the table.
    pub reversed: Flag,
    pub objects: Objects,
    pub zones: Zones,
    /// Last entry is the top of the stack.
    pub stack: Vec<Arc<StackEntry>>,
    pub turn: i32,
    pub active: Pid,
    pub first_player: Pid,
    pub step: Atom,
    pub priority: Nullable<Pid>,
    /// Players who have passed in succession since the last action (CR 117.4).
    pub passed: Vec<Pid>,
    pub pending: Nullable<PendingChoice>,
    /// True once the opening-hand process has finished.
    pub started: bool,
    /// Progress of the London mulligan (CR 103.5) while hands are being decided. `actions`: players still to take opening-hand actions (CR 103.6), in turn
    /// order.
    pub opening: Nullable<Opening>,
    /// A cleanup step in which SBAs happened gets another cleanup step.
    pub extra_cleanup: bool,
    /// CR 723.1: a resolving "End the turn." — done once the spell or ability has finished resolving.
    pub end_turn: Option<Val>,
    /// Present during the combat phase.
    pub combat: Nullable<Combat>,
    /// Combat damage dealt to each player by each commander (CR 903.10a).
    pub commander_damage: Map<Atom, Map<Oid, i32>>,
    /// How many times each player has cast each commander from the command zone (CR 903.8).
    pub commander_casts: Map<Oid, i32>,
    /// CR 903.9: commanders that changed zones since state-based actions were last checked, whose owners may move them to the command zone.
    pub commander_returns: OptVec<ObjectRef>,
    /// Continuous effects from resolved spells and abilities (CR 611.2).
    pub effects: Long<Arc<ContinuousEffect>>,
    /// Triggered abilities waiting to go on the stack (CR 603.3).
    pub triggers: Vec<PendingTrigger>,
    /// CR 603.3b: while a player is asked for the order of theirs, those named so far: the first resolves first.
    pub trigger_order: Option<Vec<Atom>>,
    /// The spell or ability that is resolving, when it stopped for a choice.
    pub resolving: Nullable<Box<Resolution>>,
    /// CR 613.7: the timestamp clock.
    pub clock: i32,
    /// Delayed triggered abilities (CR 603.7).
    pub delayed: Long<DelayedTrigger>,
    /// Prevention shields (CR 615).
    pub prevention: Vec<PreventionShield>,
    /// CR 615.12: "Damage can't be prevented this turn" — the turn it applies to.
    pub unpreventable_turn: Option<i32>,
    /// Malicious Malfunction: "If a creature would die this turn, exile it instead." — the turn it applies to (CR 614.1a).
    pub exile_dying_turn: Option<i32>,
    /// "The next spell you cast this turn can't be countered" / "costs {1} less to cast" — used up by that spell.
    pub next_spell: OptVec<NextSpell>,
    /// Rules changes for players that last a while: "you gain protection from everything until your next turn". `filter`: a rule for some spells only
    /// (Teferi, Time Raveler: "you may cast sorcery spells as though they had flash"). The players still to draw in this draw step, in order, while one of
    /// them is asked whether to dredge instead.
    pub draw_step: OptVec<Pid>,
    /// Draws that nothing is resolving for, by player: they come before anybody gets priority (draws.rs).
    pub owed_draws: OptVec<Pid>,
    /// What a permission does to the spell cast by it ("that creature enters with a finality counter on it"), before anybody gets priority.
    pub owed_riders: OptVec<StackEntry>,
    /// "The next time you would draw a card this turn, … instead."
    pub next_draw: OptVec<NextDraw>,
    pub player_effects: OptVec<PlayerEffect>,
    /// CR 101.2: "Target player can't cast spells this turn", "Until your next turn, your opponents can't cast …".
    pub cast_bans: OptVec<CastBan>,
    /// CR 610.3: objects exiled "until ~ leaves the battlefield", and the permanent they wait on. `monarch`: Palace Jailer's "until an opponent becomes the
    /// monarch" (the monarch when it was exiled, then as it changes).
    pub exiled_until: OptVec<ExiledUntil>,
    /// Animate Dead: the creature an Aura put onto the battlefield — the only thing it can enchant now, and what it sacrifices (CR 607.2).
    pub reanimated: OptVec<Reanimated>,
    /// CR 608.2h: power and toughness of permanents as they last existed on the battlefield, by object.
    pub last_known: OptDense<Arc<LastKnown>>,
    /// CR 704.5e: copies of spells that have ceased to exist, where something they set up for later still speaks of them.
    pub ceased: OptMap<Oid, Ceased>,
    /// Cards a player may play or cast from where they are (impulse draw: "you may play that card this turn"). `firstTurn`: "During your next turn, you may
    /// play that card" starts later. `free`: "… without paying its mana cost" (Dauthi Voidwalker). `cost`: airbend (CR 701.65a) — "by paying {2} rather than
    /// paying its mana cost". anyColor: "… and you may spend mana as though it were mana of any color to cast that spell" (CR 609.4b); 'type': "… of any
    /// type". exileOnLeave: "If that spell would be put into a graveyard, exile it instead." (Dire Fleet Daredevil; CR 614.1a). face: only that face may be
    /// cast — a card on an adventure, "but not as an Adventure" (CR 715.3d).
    pub may_play: OptVec<MayPlay>,
    /// Chainer, Nightmare Adept: "You may cast a creature spell from your graveyard this turn." — one spell, this turn.
    pub graveyard_grants: OptVec<GraveyardGrant>,
    /// CR 725: the player who is the monarch, once someone has become it.
    pub monarch: Option<Nullable<Pid>>,
    /// CR 614.12: permanents that just entered and still need their "as ~ enters" choice made.
    pub as_enters: OptVec<EnteringNow>,
    /// CR 500.7: extra turns to take, the most recently created first.
    pub extra_turns: OptVec<ExtraTurn>,
    /// Time Vault: a turn that is about to begin, if its player doesn't skip it.
    pub turn_waits: Option<Box<TurnWaits>>,
    /// The extra turn being taken, if this is one (its id), and the player whose turn in the turn order this is or came last.
    pub extra_turn: Option<Atom>,
    pub in_order: Option<Pid>,
    /// CR 723.1: who controls whom this turn, and whose next turn somebody will control (`extraTurn`: "After that turn, that player takes an extra turn.").
    pub controlled: Option<Controlled>,
    /// While that is only until something finishes resolving.
    pub told: Option<Told>,
    pub control_next: OptVec<ControlNext>,
    /// CR 731.1: the game's day/night designation, once it has one.
    pub day_night: Option<Atom>,
    /// Events whose triggers wait for a copy choice (CR 707.5).
    pub held_events: OptVec<Arc<GameEvent>>,
    /// What happened this turn, and how many spells each player cast last turn.
    pub turn_log: Shared<TurnLog>,
    /// Approach of the Second Sun: the names of the spells each player has cast this game (CR 601.2i), in order.
    pub cast_names: OptMap<Atom, Vec<Atom>>,
    /// CR 726.1: the player who has the initiative.
    pub initiative: Option<Pid>,
    /// CR 702.26b: phased-out permanents — still on the battlefield, but not in its list (they're treated as though they don't exist).
    pub phased_out: OptVec<Oid>,
    /// Everything that ceases to exist where it doesn't belong: tokens, copies of spells and of prepare spells (see `fleeting`).
    pub fleeting: Option<Vec<Oid>>,
    /// CR 500.8: additional combat phases to come after the current phase (each maybe followed by a main phase).
    pub extra_phases: OptVec<ExtraPhase>,
    /// The phases being added now: whether a main phase follows this combat, and the step the turn goes back to.
    pub in_extra: Option<InExtra>,
    /// The previous turn's log ("if you lost life last turn").
    pub last_turn_log: Option<Shared<TurnLog>>,
    /// What happened this turn and the turn before: each event a question can be about, with what it was about (history.ts).
    pub history: OptLong<Arc<Happening>>,
    pub last_history: OptLong<Arc<Happening>>,
    pub winner: Nullable<Pid>,
    pub over: bool,
    /// Snap Judgment: whoever wins this game wins the match.
    pub match_rides: Flag,
    pub rng: Rng,
    pub next_id: i32,
}

/// CR 405: what is on the stack: a spell (kind `spell`: the object that is the card or copy) or an ability (kind
/// `ability`: where it is from, what it says).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct StackEntry {
    pub kind: Atom,
    pub controller: Pid,
    /// CR 603.4: an intervening "if" is checked again as the ability resolves.
    pub condition: Option<Node>,
    pub program: Option<CompiledProgram>,
    pub targets: Vec<Vec<TargetRef>>,
    pub x: i32,
    pub cost_lki: Option<CostLki>,
    /// CR 601.2d: how the damage or the counters are divided.
    pub division: Option<Vec<i32>>,
    /// The spell's object (spells only).
    pub object: Option<Oid>,
    /// The ability's own (abilities only).
    pub id: Option<Atom>,
    pub source: Option<ObjectRef>,
    pub source_name: Option<Atom>,
    pub text: Option<Atom>,
    /// A loyalty ability (CR 606.1).
    pub loyalty: Flag,
    pub manual: Flag,
    pub trigger: Option<TriggerInfo>,
    /// For a delayed triggered ability: when it was made, as the number it was given then (CR 701.27f).
    pub since: Option<i32>,
    /// Of a spell whose words were changed: what it said before, which is what a copy of it says (CR 707.2).
    pub unworded: Option<CompiledProgram>,
    /// … and the words that were changed in it.
    pub words: OptVec<Reworded>,
    /// Word of Command: who controls its controller while it resolves.
    pub told_by: Option<Pid>,
}

/// What a spell or an ability does, with its modes chosen.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct CompiledProgram {
    pub specs: Vec<Node>,
    pub effects: Vec<Node>,
    pub manual: Flag,
    /// What the modes chosen for it say (CR 601.2b: everybody hears which).
    pub modes: OptVec<Atom>,
}

// --- what a listed action lets its player choose (ui.rs) ---------------------------------------------------------------

/// The modes a modal spell or ability offers, as they can be chosen now.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ModeMenu {
    pub min: i32,
    pub max: i32,
    /// "You may choose the same mode more than once."
    pub repeat: bool,
    /// Modes that can't be chosen again ("choose one that hasn't been chosen this turn").
    pub used: Vec<i32>,
    /// CR 700.2i: the most pawprints the chosen modes may add up to.
    pub budget: Option<i32>,
    pub options: Vec<ModeOption>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ModeOption {
    pub text: Atom,
    pub manual: bool,
    pub cost: Option<Atom>,
    /// Its pawprints.
    pub weight: Option<i32>,
    /// It can't be chosen now: there is nothing legal for one of its targets (CR 700.2a).
    pub no_targets: Flag,
}
/// One thing a player decides as a cost is paid (CR 601.2h): which objects one part of it takes. `list` and `at` say where the
/// answer goes in the action's `costs`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct CostPrompt {
    pub list: Atom,
    pub at: i32,
    /// How many: exactly `min` when `max` is the same.
    pub min: i32,
    pub max: i32,
    pub candidates: Vec<Oid>,
    /// What the action has for it now.
    pub chosen: Vec<Oid>,
    /// What happens to what is chosen: "sacrifice", "discard", "tap".
    pub verb: Atom,
    pub text: Atom,
    /// A total the chosen objects must reach, with what each candidate counts for.
    pub total: Option<CostTotal>,
    /// May be left empty: convoke, improvise, delve and waterbend only pay mana another way.
    pub optional: Flag,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct CostTotal {
    pub need: i32,
    pub of: Atom,
    pub each: Map<Oid, i32>,
}

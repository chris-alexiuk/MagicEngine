import type { PlayerRule } from '@mtg/schema';
import type { AbilityNode, Amount, AsEntersNode, Did, ManaSpend, ObjectFilter, CardDef, Color, CombatRules, ConditionNode, EffectNode, KeywordInstance, RuleFlag, TargetSpec, TriggeredAbility } from '@mtg/schema';

/**
 * A game whose players mustn't be able to work it out needs a string: of 32 hexadecimal digits, taken as they are, or any
 * other. A number (32 bits: a player could try them all against the cards they have seen) is fine for a simulation.
 */
export type Seed = number | string;
/** Where the game's dice stand. */
export type RngState = number | readonly [number, number, number, number];

export type PlayerId = string;
export type ObjectId = string;

/** CR 400.1: the zones. Libraries, hands and graveyards belong to a player; the rest are shared. */
export type ZoneName = 'library' | 'hand' | 'graveyard' | 'battlefield' | 'stack' | 'exile' | 'command';
export const PLAYER_ZONES = ['library', 'hand', 'graveyard'] as const;
export type PlayerZone = (typeof PLAYER_ZONES)[number];

/** CR 500.1: five phases; steps listed in order. */
export type Step =
  | 'untap'
  | 'upkeep'
  | 'draw'
  | 'main1'
  | 'beginning_of_combat'
  | 'declare_attackers'
  | 'declare_blockers'
  | 'combat_damage'
  | 'end_of_combat'
  | 'main2'
  | 'end'
  | 'cleanup';

export const STEPS: readonly Step[] = [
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
  'cleanup',
];

export type ManaColor = 'W' | 'U' | 'B' | 'R' | 'G' | 'C';
/** Several mana colors at once, one letter each ("GGU"). */
export type ManaMix = string;
export type ManaPool = Record<ManaColor, number>;

export interface GameConfig {
  format: 'commander' | 'constructed';
  startingLife: number;
  startingHandSize: number;
  maxHandSize: number;
  /** First mulligan doesn't reduce hand size (multiplayer). */
  freeMulligan: boolean;
  seed: Seed;
  /** CR 407.1: this game is played for ante. */
  ante?: true;
}

export interface RestrictedMana {
  color: ManaColor;
  amount: number;
  /** What it can be spent on (CR 106.6); anything, if absent. */
  spend?: ManaSpend;
  /** Mana that isn't lost as steps and phases end, until then (CR 500.5). */
  keep?: 'end_of_turn' | 'end_of_combat';
  /** What made it ("a creature spell of the chosen type" is the type chosen for that permanent). */
  source?: ObjectRef;
  /** "When that mana is spent to cast …" (Path of Ancestry). */
  onSpent?: TriggeredAbility;
  /** "If any of that mana is spent on a creature spell, it gains haste until end of turn." (Arena of Glory) */
  haste?: { filter: ObjectFilter; eot?: true };
  /** Opal Palace: spent to cast your commander, it enters with a +1/+1 counter for each time it's been cast from the command zone. */
  commanderCounters?: true;
}

export interface PlayerState {
  id: PlayerId;
  name: string;
  life: number;
  poison: number;
  /** CR 122.1: other counters a player can have — energy (CR 107.14), experience, rad. */
  counters?: Record<string, number>;
  /** CR 123.2c: the stickers they have for this game, on something or not: a name sticker is its word, another its kind, sheet and place there. */
  stickers?: string[];
  /** CR 614.10: "skips their next turn / untap step / draw step / combat phase" — how many are still to be skipped. */
  skipNext?: { turn?: number; untap?: number; draw?: number; combat?: number; combatThisTurn?: number; /** False Peace: "skips all combat phases of their next turn" — turns still to come. */ combatTurn?: number; /** …the turn it applies to, once begun. */ combatAllTurn?: number };
  pool: ManaPool;
  /** CR 106.6: mana that can be spent only on certain things; it empties with the pool (CR 500.5). */
  restricted?: RestrictedMana[];
  /** CR 309.3: the dungeon card this player owns in the command zone, and the room their venture marker is in. */
  dungeon?: { card: string; room: string };
  /** CR 309.7: names of the dungeons this player has completed. */
  completed?: string[];
  /** CR 701.54c: how many times the Ring has tempted this player (their emblem named The Ring). */
  ringTempted?: number;
  /** CR 702.139a: the companion (a card key) this player may still put into their hand, for {3}. */
  companion?: string;
  /** CR 400.11a: the cards (keys) they own outside the game, their sideboard. None in a Commander game (CR 903.11). */
  outside?: string[];
  /** CR 717.2: their Attraction deck, from the top (in a view, only how many cards there are). */
  attractions?: string[];
  /** CR 905.2b: what they noted as they drafted cards of a name: numbers, names, creature types, colors, keywords, players. */
  drafted?: Record<string, string[]>;
  /** A card of their card pool started the game neither in their library nor in the command zone. */
  leftOut?: true;
  landsPlayedThisTurn: number;
  /** How many combat phases of theirs have begun. */
  combats?: number;
  /** "You may play an additional land this turn." (CR 305.2) */
  extraLands?: { turn: number; n: number };
  /** Set when the player attempted to draw from an empty library since the last SBA check. */
  drewFromEmptyLibrary: boolean;
  /** An effect said so while damage was being dealt: they lose right after it. */
  lostByEffect?: true;
  /** How many turns this player has begun ("if it's your first, second, or third turn of the game"). */
  turnsBegun?: number;
  /** The turn they were last dealt combat damage. */
  combatHit?: number;
  /** Gollum: the names of creatures that dealt them combat damage this game, of cards that ask for it. */
  hitBy?: string[];
  /** Yidaro: how often they cycled cards of a name this game, of cards that ask for it. */
  cycled?: Record<string, number>;
  /** How many spells they have cast this game. */
  casts?: number;
  /** Laboratory Maniac: "you win the game instead" — the game ends as state-based actions are next checked (CR 104.2b). */
  wonByEffect?: boolean;
  lost: boolean;
  /**
   * For simulations: this player passes without being asked — `always`, a seat nobody plays; `between_mains`, whenever it isn't
   * their own main phase or there is nothing to answer in their own turn. The game goes on to the next thing somebody decides.
   */
  passes?: 'always' | 'between_mains';
  /** CR 603.3b: this player is asked for the order of their own triggered abilities that go on the stack together. */
  ordersTriggers?: true;
  mulligans: number;
  keptHand: boolean;
  /** Clock values at the beginning of this player's last two upkeeps (CR 702.30a echo). */
  upkeeps?: number[];
  /** CR 702.179: speed, once a player has any (start your engines!); the turn it last increased. */
  speed?: number;
  speedTurn?: number;
  /**
   * Designations that are only markers, kept for the rest of the game: "the city's blessing" (ascend, CR 702.131c),
   * "an enduring story" (storied, CR 702.195b) — each as the rules say it.
   */
  designations?: Record<string, true>;
}

/** What paid costs were, for "the sacrificed creature's power" (CR 608.2h: as it last existed). */
/** CR 608.2h: what a sacrificed or discarded object was, as it last existed ("the sacrificed creature's power",
 * "if the discarded card wasn't a land card"). */
export interface LKIStats {
  power: number;
  toughness: number;
  mana_value: number;
  /** Which object it was. */
  at?: ObjectRef;
  types?: string[];
  subtypes?: string[];
  supertypes?: string[];
  colors?: string[];
  token?: true;
  /** Its creature types (every one, with changeling — CR 702.73a). */
  creatureTypes?: string[];
}

export interface CostLKI {
  sacrificed?: LKIStats[];
  discarded?: LKIStats[];
  /** Food Chain: "Exile a creature you control" — what was exiled, as it last existed on the battlefield. */
  exiled?: LKIStats[];
  /**
   * CR 607.2a: the cards this payment exiled, as the objects they are in exile — "the exiled card" in the same spell or
   * ability's text (Necropolis activated twice: each time, the card that activation exiled).
   */
  exiledCards?: ObjectRef[];
  /** The creature tapped for a station ability. */
  tapped?: LKIStats[];
  /** Jeweled Amulet: the types of mana spent on it (only for an ability that asks). */
  manaTypes?: ManaColor[];
  /** Each mana spent on it (only for an ability that asks). */
  manaPaid?: ManaColor[];
  /** What the creature returned for ninjutsu or sneak was attacking (CR 702.49c, 702.190b). */
  attackTarget?: AttackTarget;
  /** Molten Hydra: "Remove all +1/+1 counters from this creature: … equal to the number of +1/+1 counters removed this way." */
  countersRemoved?: number;
}

export interface GameObject {
  /** Ojer Pakpatiq: "it gains rebound" — this incarnation of the spell (CR 702.88a). */
  reboundGranted?: number;
  id: ObjectId;
  /** Key into GameState.cards. */
  card: string;
  owner: PlayerId;
  controller: PlayerId;
  zone: ZoneName;
  /** Number of zone changes; an object that changes zones is a new object (CR 400.7). */
  zcc: number;
  /** Index of the face that is up / being cast. */
  face: number;
  tapped: boolean;
  /** True until its controller has controlled it continuously since their most recent turn began. */
  sick: boolean;
  damage: number;
  counters: Record<string, number>;
  token?: true;
  /** Designated as its owner's commander (CR 903.3). Survives zone changes. */
  commander?: true;
  /** Dealt damage by a deathtouch source since state-based actions were last checked (CR 704.5h). */
  deathtouched?: true;
  /** Loyalty abilities activated this turn (once-per-turn limit). */
  loyaltyActivatedTurn?: number;
  /** Oath of Teferi: how many loyalty abilities of it were activated in `loyaltyActivatedTurn`. */
  loyaltyActivations?: number;
  /** CR 613.7d: set when it enters a zone; orders continuous effects from its static abilities. */
  timestamp: number;
  /** CR 613.7: when each keyword counter (CR 122.1b) was first put on it, for effects that came before. */
  counterStamps?: Record<string, number>;
  /** The object an Aura or Equipment is attached to (CR 701.3). */
  attachedTo?: ObjectRef;
  /** CR 114.1: an emblem in the command zone (not a card or a permanent). */
  emblem?: true;
  /** Exiled before the game "with cards named" this (Arcane Savant). */
  setAside?: string;
  /** Not an emblem but a rule in force for a while ("Until your next turn, …"), kept beside them: what ends it (duration.ts). */
  stands?: Pick<ContinuousEffect, 'until' | 'untilTurnOf' | 'throughTurn'>;
  /** CR 701.15: the players who goaded it (until each one's next turn). */
  goadedBy?: PlayerId[];
  /** Dack Fayden, Helping Hand: "goaded for the rest of the game" — by these players, whose next turn doesn't end it. */
  goadedForGood?: PlayerId[];
  /** By whom it is goaded for as long as who controls it (Vislor Turlough). */
  goadedWhile?: Record<PlayerId, PlayerId>;
  /** Biomancer's Familiar: the turn it adapts, once, as though it had no +1/+1 counters on it. */
  adaptsFreely?: number;
  /** The last turn it was dealt damage ("creature that was dealt damage this turn"). */
  damagedTurn?: number;
  /** CR 702.171b: saddled this turn. */
  saddledTurn?: number;
  /** CR 702.112b: it became renowned. */
  renowned?: true;
  /** It has dealt damage since it became this object. */
  dealtDamage?: true;
  dealtCombatDamage?: true;
  /** What made this token, as it then was. */
  madeBy?: ObjectRef;
  /** CR 719.3b: a Case that became solved. */
  solved?: true;
  /** CR 702.95b: the creature it's paired with (soulbond), as that object. */
  pairedWith?: { id: ObjectId; zcc: number };
  /** CR 701.60a: suspected (the timestamp it became so: its menace and "can't block" are layer 6 abilities, CR 701.60c). */
  suspected?: number;
  /** CR 702.177a: abilities activated "only once" (by index). */
  activatedOnce?: Record<number, number>;
  /** CR 702.143a: foretold (exiled face down from hand) on this turn. */
  foretold?: number;
  /** Ertai's Meddling: the spell it was, to be put back onto the stack. */
  meddled?: { entry: StackEntry; cast?: GameObject['cast']; face: number; faceDown?: string };
  /** The turn something that works once each turn was last used for it: a die rolled again. */
  adjustedOn?: number;
  /** CR 406.3a: exiled face down; only this player may look at it (hideaway, CR 702.75a) — '' for no one (Necropotence). */
  hiddenFor?: PlayerId;
  /** CR 702.170a: plotted on this turn. */
  plotted?: number;
  /** CR 702.62a: suspended (in exile with time counters). */
  suspended?: true;
  /**
   * CR 708: face down, and how it got that way (its own card is still there to turn face up). `down:` and then what the effect says it is,
   * if that is more or other than a 2/2 creature (CR 708.2): size, card types and subtypes, as in "down:2/2|Artifact Creature|Cyberman".
   */
  faceDown?: 'morph' | 'disguise' | 'manifest' | 'cloak' | `down:${string}`;
  /** CR 310.9: the player who protects this battle. */
  protector?: PlayerId;
  /** CR 708.5: players who looked at it though it is face down. */
  shownTo?: PlayerId[];
  /** When it came under its controller's control (a clock value; CR 702.30a echo). */
  arrived?: number;
  /** CR 123: the stickers on it, in the order they were put there. They stay as it moves to a public zone (CR 123.5). */
  stickers?: string[];
  /** Deadpool, Trading Card: the card (and face) whose rules text is in its text box instead of its own; null: none is (layer 3). */
  textBox?: { card: string; face: number } | null;
  /** Exchange of Words: as long as that is there; and what was in the box before. */
  textWhile?: { source: ObjectRef; before?: { card: string; face: number } | null };
  /** CR 612.1: words of its text that were changed to others, in that order; a color is its letter. */
  reworded?: { kind: 'color' | 'land_type' | 'creature_type'; from: string; to: string; throughTurn?: number; /** Since when (CR 613.7). */ at?: number }[];
  /** CR 702.158b: the sector it was put into. */
  sector?: 'alpha' | 'beta' | 'gamma';
  /** Only of an object as it last existed (`asItLastWas`), which is in no zone: the characteristics it had. */
  last?: Characteristics;
  /** CR 707.2: the card (and face) whose copiable values this permanent has, if it's a copy. */
  copyOf?: { card: string; face: number };
  /** CR 611.2a: what it is a copy of apart from the copy effects that end, while there are any. */
  copyBase?: { card: string; face: number } | null;
  /** CR 303.4: the player an Aura with "enchant player" is attached to. */
  attachedToPlayer?: PlayerId;
  /** CR 701.19a: regeneration shields until end of turn. */
  regenShields?: number;
  /** Shields with something to come of them ("When it regenerates this way, …"). */
  regenThen?: string[];
  /** "This ability triggers only once each turn": ability index → turn it last triggered. */
  triggeredTurn?: Record<number, number>;
  /** CR 603.2h: "Do this only once each turn." — the turn its controller took that action, by "zcc:ability text" (a new object, CR 400.7, starts over). */
  doneOnce?: Record<string, number>;
  /** CR 107.3m: the X paid for the spell it was, for its enters abilities. */
  x?: number;
  /** CR 709.5c: a Room's unlocked designations — [left half, right half]. */
  unlocked?: [boolean, boolean];
  /** "It doesn't untap during its controller's untap step for as long as ~ remains tapped." */
  /** "… doesn't untap … for as long as ~ remains tapped" (or `while` "you control ~", "~ remains on the battlefield"). */
  untapLocks?: (ObjectRef & { while?: 'controlled' | 'present'; controller?: PlayerId })[];
  /** CR 509.1c: "blocks ~ this turn if able" (an attacker) or "blocks this turn if able" (none) — for that turn. */
  mustBlock?: { attacker?: ObjectRef; turn: number }[];
  /** "Target creature can't block ~ this turn": the attackers it can't block, for that turn. */
  cantBlockThis?: { attacker: ObjectRef; turn: number }[];
  /** CR 702.26: phased out (treated as though it doesn't exist), directly or along with what it's attached to. */
  phasedOut?: 'directly' | 'indirectly';
  /** CR 701.54a: this is that player's Ring-bearer (until another creature is, or another player controls it). */
  ringBearer?: PlayerId;
  /** CR 701.37b: monstrous until it leaves the battlefield. */
  monstrous?: true;
  /** CR 701.64b: harnessed (until it leaves the battlefield). */
  harnessed?: true;
  /** CR 702.34a: cast with flashback — exiled instead of going anywhere else when it leaves the stack. 'graveyard': only
   * instead of a graveyard ("If that spell would be put into a graveyard, exile it instead"). */
  exileOnLeave?: true | 'graveyard';
  /** How it was cast, kept as the spell becomes a permanent ("if it was kicked", "if you cast it"). */
  /**
   * How it was cast. `before`: how many spells had been cast this turn before it (storm, CR 702.40a).
   * A copy of a spell wasn't cast (CR 707.10) but keeps the choices made for the original, like kicker.
   */
  /** `giftTo`: the opponent promised the gift (CR 702.174a). */
  /** hasteUntil: the permanent it becomes has haste through this turn (Arena of Glory's mana; MAX for good). */
  cast?: { by: PlayerId; from: ZoneName; kicked?: true; kicks?: number; /** "Kicker A and/or B": the kicker costs paid. */ kickedWith?: string[]; colors?: number; copy?: true; paid?: string[]; suspended?: true; giftTo?: PlayerId; /** CR 702.132a: who spent mana to help cast it. */ assisted?: PlayerId; uncounterable?: true; mainPhase?: true; manaSpent?: number; hasteUntil?: number; enterCounters?: Record<string, number>; phyrexianLife?: number; offSorceryTiming?: true; convoked?: ObjectRef[]; sacrificed?: number; /** Subtypes among permanents its caster controlled as it was cast (only for cards that ask). */ controlledAtCast?: string[]; /** How many permanents like that (a filter, as JSON). */ countedAtCast?: Record<string, number>; spent?: Partial<Record<'W' | 'U' | 'B' | 'R' | 'G' | 'C', number>>; /** CR 608.2h: what its costs took away, for the permanent it becomes. */ costLKI?: CostLKI };
  /** CR 707.10: a copy of a spell (it ceases to exist off the stack, CR 704.5e). */
  spellCopy?: true;
  /** CR 722.3a: a permanent with a prepare spell that is prepared. */
  prepared?: true;
  /** CR 702.103b: cast bestowed — an Aura with enchant creature, not a creature, until it ceases to be bestowed. */
  bestowed?: true;
  /** Necromancy: "it becomes an Aura with "enchant creature put onto the battlefield with Necromancy"" (until it leaves). */
  becameAura?: true;
  /** CR 702.102: a fused split spell — both halves cast together (on the stack only). */
  fused?: true;
  /** CR 718.3b: cast prototyped — it has the inset mana cost, power and toughness (and that cost's colors). */
  prototyped?: true;
  /** CR 701.43a: exerted — it won't untap during its controller's next untap step. */
  exerted?: true;
  /** CR 702.104b: whether tribute was paid as it entered (absent: it had no tribute). */
  tributePaid?: boolean;
  /**
   * Its size or loyalty is in a line of its text the engine couldn't read, and its controller is being asked for it as it
   * enters (the "size" and "loyalty" choices). Until they answer it isn't put into the graveyard for having none (CR
   * 704.5f, 704.5i).
   */
  unsized?: true;
  /** The power and toughness its controller gave it by hand, where its own text would set them (applied as that would be, layer 7a). */
  handPT?: { power: number; toughness: number };
  /** Encore: "attacks that opponent this turn if able" (CR 702.141a). `combat`: Ruhan, "this combat". */
  attacksPlayer?: { player: PlayerId; turn: number; combat?: true; /** Gideon, Battle-Forged: that planeswalker, in that turn. */ planeswalker?: ObjectRef };
  /** What keeps it from phasing in while this player controls that (The Phasing of Zhalfir). */
  outWhile?: { source: ObjectRef; player: PlayerId };
  /** Whom it was last sent at, and in which of its controller's combats. */
  attackedIn?: { player: PlayerId; combat: number };
  /** Activations this turn of abilities with a per-turn limit, by what `usesOf` counts them under. */
  activations?: Record<number, { turn: number; n: number }>;
  /** CR 722.3c: the copy of a prepare spell in exile, castable while this permanent stays prepared. */
  prepareOf?: ObjectRef;
  /** CR 110.2: the player it entered the battlefield under; control effects (layer 2) apply on top. */
  baseController?: PlayerId;
  /** "If that creature would die this turn, exile it instead" — the turn it applies. */
  exileIfDiesTurn?: number;
  /** "If it would leave the battlefield, exile it instead of putting it anywhere else" (unearth, CR 702.84a). */
  exileWhenLeaves?: true;
  /** CR 716.2: a Class's level (1 if it has none, CR 716.2d). */
  classLevel?: number;
  /** "It doesn't untap during its controller's next untap step": how many untap steps it skips. */
  skipUntap?: number;
  /** Combat Celebrant: the turn it was last exerted ("if this creature hasn't been exerted this turn"). */
  exertedTurn?: number;
  /** CR 607.2a: the permanent whose ability exiled this card (for "the exiled card"). */
  exiledBy?: ObjectRef;
  /** Who controlled what exiled it (Evelyn, the Covetous). */
  exiledPlayer?: PlayerId;
  /** When it last transformed or converted, as the number the next ability would have been given then (CR 701.27f). */
  turned?: number;
  /** CR 702.55b: the creature this card, in exile, haunts. */
  haunts?: ObjectRef;
  /** CR 614.12: what was chosen as it entered ("As ~ enters, choose a color"). */
  chosen?: { /** Results stored on it, one after the other (CR 706.8a). */ numbers?: number[]; color?: Color; creatureType?: string; cardName?: string; cardType?: string; player?: PlayerId; word?: string; landType?: string; number?: number; /** Jeweled Amulet: the type of mana it noted last. */ noted?: ManaColor; /** Ice Cauldron: the same of each mana, and the last card exiled with it. */ notedMana?: ManaColor[]; lastExiled?: ObjectRef; /** Dauntless Bodyguard: the permanent chosen as it entered. */ object?: ObjectRef; /** Volo's Journal: creature types; Map to Lorthos's Temple: objectives checked off. */ notedTypes?: string[] };
  /** CR 702.82b: how many creatures it devoured as it entered ("for each creature it devoured"). */
  devoured?: number;
  /** … and their subtypes, one after the other (Voracious Dragon: "the number of Goblins it devoured"). */
  devouredKinds?: string[];
  /**
   * CR 712.4a: a melded permanent — one object represented by two cards. It has its combined back face (`card` is that
   * face's key while it's melded); `own` is this object's own card and `partner` the other card's object, which is kept
   * off every zone list (`meldedInto` this one) until the permanent leaves the battlefield (CR 712.21).
   */
  melded?: { own: string; partner: ObjectId };
  meldedInto?: ObjectId;
  /** CR 730.2: a merged permanent's components, topmost first — itself among them; the others are off every zone list, as a melded one's partner is. */
  merged?: { parts: { object: ObjectId; is: { card: string; face: number }; token?: true; commander?: true }[] };
  /** How often it has mutated (CR 702.140d). */
  mutated?: number;
  /** CR 730.3c: what else the merged permanent it was became as it left the battlefield. */
  leftWith?: { id: ObjectId; zcc: number }[];
}

/** A reference that goes stale when the object changes zones. */
export interface ObjectRef {
  id: ObjectId;
  zcc: number;
}

/** CR 506.3: only a player, a planeswalker, or a battle can be attacked. Battles arrive later. */
export type AttackTarget = { kind: 'player'; player: PlayerId } | { kind: 'planeswalker'; object: ObjectId } | { kind: 'battle'; object: ObjectId };

export type DamageRecipient = { kind: 'player'; player: PlayerId } | { kind: 'permanent'; object: ObjectId };

export interface DamageAssignment {
  to: DamageRecipient;
  amount: number;
}

export interface AttackerState {
  zcc: number;
  target: AttackTarget;
  /** CR 509.1h: stays blocked even if its blockers leave combat. */
  blocked: boolean;
  blockers: ObjectRef[];
  /** CR 702.22e: the band it was declared in. */
  band?: number;
}

export interface CombatState {
  attackers: Record<ObjectId, AttackerState>;
  /** Blocker id → the attacker it blocks. */
  blockers: Record<ObjectId, { zcc: number; blocking: ObjectId; alsoBlocking?: ObjectId[] }>;
  /** CR 510.1: damage assignments still to be announced (defending players after the active player), and those made. */
  damageQueue?: { player: PlayerId; choices: DamageChoice[] }[];
  assigned?: Record<ObjectId, DamageAssignment[]>;
  attackersDeclared: boolean;
  /** CR 508.5: attackers since removed from combat, and what each was attacking. */
  removed?: Record<ObjectId, { zcc: number; target: AttackTarget }>;
  /** CR 506.4c: planeswalkers and battles removed from combat while they were attacked, and who defended them. */
  spared?: { object: ObjectId; defender?: PlayerId }[];
  /** Kytheon: the creatures declared as attackers this combat (CR 508.1). */
  declared?: { id: ObjectId; zcc: number }[];
  /** Pack tactics: the attackers' total power as they were declared. */
  declaredPower?: number;
  /** Defending players still to declare blockers, in APNAP order (CR 802.4). */
  toDeclareBlockers: PlayerId[];
  /** Creatures that had first strike or double strike when a first-strike damage step began (CR 510.4). */
  firstStrikers: ObjectId[] | null;
  /** CR 509: blockers have been declared (the blockers_done event was sent). */
  blockersDone?: true;
  /** Which damage step is current: the extra first-strike step or the regular one. */
  damageStep: 'first' | 'regular' | null;
}

export interface DamageChoice {
  attacker: ObjectId;
  power: number;
  /** Blockers that can be assigned damage. */
  blockers: ObjectId[];
  /** With trample: the attacked player or planeswalker, which can take damage past lethal. */
  trampleTarget: DamageRecipient | null;
  /** "as though it weren't blocked" (CR 510.1c): all of it may go to what it's attacking instead. */
  unblockedTarget?: DamageRecipient;
  /** CR 702.19c: with trample over planeswalkers, the controller of the planeswalker it's attacking. */
  beyondTarget?: DamageRecipient;
  /** Creatures it may assign its damage to instead, blocking it or not (Cunning Giant), */
  elsewhere?: ObjectId[];
  /** divided among them and this player (Butcher Orgg). */
  divides?: PlayerId;
  suggested: DamageAssignment[];
}

/** A target as a player picks it. */
/** `ability`: an activated or triggered ability on the stack, by its stack id (CR 113.1c). */
export type Target = { kind: 'player'; player: PlayerId } | { kind: 'object'; object: ObjectId } | { kind: 'ability'; entry: string };

/** A chosen target as stored: an object target goes stale if the object changes zones (CR 608.2b). */
export type TargetRef = { kind: 'player'; player: PlayerId } | { kind: 'object'; id: ObjectId; zcc: number } | { kind: 'ability'; entry: string };

/** What the engine runs for a spell or ability: target specs and effects, with modes already chosen. */
export interface CompiledProgram {
  specs: TargetSpec[];
  effects: EffectNode[];
  /** A chosen mode the compiler couldn't read: players resolve it by hand. */
  manual?: true;
  /** What the modes chosen for it say (CR 601.2b: everybody hears which); "~" is the card's name. */
  modes?: string[];
}

/** What a trigger event was about, for "that creature" / "that player" (CR 603.10). */
export interface TriggerInfo {
  /** A state trigger (CR 603.8) — at most one of it waiting or on the stack. */
  state?: true;
  object?: ObjectRef;
  player?: PlayerId;
  /** A stack entry the trigger is about (an ability that targeted something, for ward). */
  entry?: string;
  /** A "becomes the target" trigger: the permanent that became a target ("that creature"). */
  targeted?: ObjectRef;
  /** "Whenever equipped creature …, it …": what the source was attached to as it triggered — "it", though that dies or the Equipment moves on. */
  host?: ObjectRef;
  /** CR 603.10a: the object as it last existed on the battlefield. */
  lki?: { counters: Record<string, number> };
  /** How much happened ("that much life", "that many +1/+1 counters"): damage dealt, life gained or lost. */
  amount?: number;
  /** A cast trigger: the mana spent to cast the spell (CR 601.2h), as it was cast — if it's countered, still known. */
  manaSpent?: number;
  /** A cast trigger: the spell's mana value on the stack (X included, CR 202.3e) — if it's countered, still known. */
  mv?: number;
  /** Zaxara: a cast trigger's "X" — the value of X chosen for that spell (CR 107.3), still known if it's countered. */
  x?: number;
  /** CR 400.7f: a trigger on the enchanted permanent leaving — the Aura can be found in its owner's graveyard. */
  auraFind?: true;
  /** The Skullspore Nexus: the total power of the creatures that died together (as they last existed, CR 603.10a). */
  power?: number;
  /** Tokens the original ability created, for a delayed trigger ("sacrifice it at the next end step"). */
  created?: ObjectRef[];
  /** What the original effect put onto the battlefield, for a delayed trigger ("Exile those creatures …"). */
  movedOnto?: ObjectRef[];
  /** CR 603.12: what the resolution that created a reflexive ability rolled, and what it sacrificed (as it last existed). */
  dieResult?: number;
  lkiThisWay?: CostLKI;
}

interface StackBase {
  controller: PlayerId;
  /** CR 603.4: an intervening "if", checked again as it resolves. */
  condition?: ConditionNode;
  /** Absent when the players resolve it by hand. */
  program?: CompiledProgram;
  /** Chosen targets, one list per target spec. */
  targets: TargetRef[][];
  x: number;
  /** What the costs paid for it sacrificed or discarded. */
  costLKI?: CostLKI;
  /** CR 601.2d: how its divided damage is split, one amount per target chosen (in order). */
  division?: number[];
  /** Of a spell whose words were changed: what it said before, and the changes. */
  unworded?: CompiledProgram;
  words?: GameObject['reworded'];
  /** Word of Command: who controls its controller while it resolves. */
  toldBy?: PlayerId;
}

export type StackEntry =
  | (StackBase & { kind: 'spell'; object: ObjectId })
  | (StackBase & {
      kind: 'ability';
      id: string;
      source: ObjectRef;
      sourceName: string;
      text: string;
      /** A loyalty ability (CR 606.1). */
      loyalty?: true;
      /** True for abilities the engine can't run. */
      manual?: true;
      trigger?: TriggerInfo;
      /** For a delayed triggered ability: when it was made, as the number it was given then (CR 701.27f). */
      since?: number;
    });

/** A continuous effect from a resolved spell or ability (CR 611.2), locked to the objects it affected (CR 611.2c). */
export interface ContinuousEffect {
  id: string;
  timestamp: number;
  source: ObjectRef;
  controller: PlayerId;
  objects: ObjectRef[];
  /**
   * CR 611.2c: an effect that changes no characteristics or control ("Creatures without flying can't block this turn",
   * Magmatic Chasm) applies to whatever matches this as it goes — creatures that enter later included. `objects` is empty.
   */
  filter?: ObjectFilter;
  power?: number;
  toughness?: number;
  keywords?: KeywordInstance[];
  rules?: RuleFlag[];
  combat?: CombatRules;
  /** Layer 6: keywords it loses ("loses flying until end of turn"). */
  loseKeywords?: string[];
  /** "can't have or gain hexproof": stripped whatever grants it. */
  cantHave?: string[];
  /** Layer 4: card types and subtypes it becomes; added to its own if `retainTypes` (CR 205.1b). */
  types?: string[];
  subtypes?: string[];
  retainTypes?: boolean;
  /** Layer 5: the colors it becomes. */
  colors?: Color[];
  /** Layer 5: "in addition to its other colors" — colors it gets as well. */
  addColors?: Color[];
  /** Layer 4: its creature types become these ("becomes a Bird"). */
  creatureTypes?: string[];
  /** Layer 4 (CR 305.7): its land types become these; it loses its rules-text abilities. */
  landTypes?: string[];
  /** Layer 6: "loses all abilities". */
  loseAbilities?: true;
  /** Layer 7b: power and toughness set to these values. */
  setPower?: number;
  setToughness?: number;
  /** Layer 7b: a granted "This creature's power and toughness are each equal to …" (Druid Class) — counted continuously
   * for the object; granted, it isn't a characteristic-defining ability (CR 604.3a), so it applies in 7b (CR 613.4b). */
  livePT?: { power: Amount; toughness: Amount };
  /** Layer 2 (CR 613.1b): this player controls the objects. */
  control?: PlayerId;
  /** Layer 7d (CR 613.4d): power and toughness switched. */
  switchPT?: true;
  /** CR 611.2a: "until end of turn", or for the rest of the game when no duration is stated. */
  until: 'eot' | 'game';
  /** CR 511.3: "until end of combat" — it ends as the end of combat step ends. */
  endOfCombat?: true;
  /** CR 611.2b: "for as long as ~ remains tapped" — it ends once that object isn't tapped (or is gone). */
  whileTapped?: ObjectRef;
  /** Sower of Temptation: "for as long as ~ remains on the battlefield"; `player`: "for as long as you control ~". */
  whilePresent?: ObjectRef & { player?: PlayerId };
  /** CR 702.99c: for as long as this card remains exiled (the card encoded on the creature this is about). */
  whileExiled?: ObjectRef;
  /** Promise of Loyalty: "for as long as it has a vow counter on it" — each object for as long as it has one (CR 611.2b). */
  whileCounter?: string;
  /** "until your next turn": it ends as this player's next turn begins. */
  untilTurnOf?: PlayerId;
  /** "until the end of your next turn": it ends in the cleanup step of this turn. */
  throughTurn?: number;
}

/** CR 500.7: a turn to be taken after the current one, besides the players' own. `unpreventable`: damage can't be prevented during it. */
export interface ExtraTurn {
  id: string;
  player: PlayerId;
  unpreventable?: true;
  /** Rules for every player during it (Kang the Conqueror: "power-up abilities can't be activated"). */
  rules?: string[];
}
/** Whose spell or ability something was done by. */
export interface Cause {
  player: PlayerId;
  source: ObjectRef;
  spell?: true;
}

/** CR 603.7: a delayed triggered ability waiting for its moment ("at the beginning of the next end step"). */
export interface DelayedTrigger {
  id: string;
  controller: PlayerId;
  source: ObjectRef;
  sourceName: string;
  text: string;
  /** CR 511.2: "at end of combat" is the end of combat step. */
  step: 'end' | 'upkeep' | 'draw' | 'end_of_combat' | 'main' | 'main1' | 'beginning_of_combat' | 'cleanup';
  createdTurn: number;
  createdStep: Step;
  effects: EffectNode[];
  /** CR 603.7c: it affects the same objects the original ability did. */
  targets: TargetRef[][];
  info?: TriggerInfo;
  /** "at the beginning of your next upkeep" (rebound): only on its controller's turn. */
  whose?: 'you';
  /** Phytotitan: "at the beginning of their next upkeep" — only on that player's turn. */
  whosePlayer?: PlayerId;
  /** Final Fortune: "At the beginning of that turn's end step" — the extra turn's (its id), no other's. */
  inTurn?: string;
  /** "When you next cast an instant or sorcery spell this turn": fires on that event instead of a step. */
  on?: { who: 'you'; filter: ObjectFilter };
  /** Earthbend (CR 701.66a): "When that land dies or is put into exile" — this permanent leaving for those zones. */
  leaves?: ObjectRef;
  /** Ugin, the Ineffable: "When that token leaves the battlefield" — for any zone. */
  leavesAnyZone?: true;
  /** CR 702.50a (epic): the spell copied in each of its controller's upkeeps, for the rest of the game. */
  kept?: { entry: StackEntry; object: GameObject };
}

/** CR 615: a prevention effect from a resolved spell or ability, this turn only. */
export interface PreventionShield {
  id: string;
  turn: number;
  /** Damage to this player or object; absent means any. */
  to?: TargetRef;
  /** Damage from this object; absent means any source. */
  by?: TargetRef;
  /** "all", or how much is left of "the next N damage" (CR 615.7). */
  amount: number | 'all';
  combat?: true;
  /** "The next time … would deal damage": used up by the first damage it prevents (CR 615.7). */
  once?: true;
  /** Obscuring Haze: "by creatures your opponents control" — whichever match as the damage would be dealt. */
  byFilter?: ObjectFilter;
  /** "to creatures you control" — likewise for permanents dealt damage. */
  toFilter?: ObjectFilter;
  /** Who "you" is for those filters. */
  controller?: PlayerId;
  /** "to you and/or permanents you control": to `to` or to what fits `toFilter`, not both. */
  either?: true;
  /** CR 614.9: "that damage is dealt to … instead". */
  redirect?: TargetRef;
  /** "… to that source's controller instead", "that creature deals that damage to itself instead". */
  redirectTo?: 'controller' | 'itself';
  /** "it deals double that damage instead". */
  times?: number;
  /** Dark Sphere: "prevent half that damage, rounded down". */
  half?: true;
  /** Forcefield: "prevent all but 1 of that damage". */
  allBut?: number;
  /** Morningtide's Light: "Until your next turn, prevent all damage …" — it lasts until that player's next turn begins. */
  untilTurnOf?: PlayerId;
  /** "For as long as ~ remains on the battlefield." */
  whileThere?: ObjectRef;
  /** "This combat" (CR 511.3). */
  endOfCombat?: true;
  /**
   * CR 615.5: "For each 1 damage prevented this way, …" (Inkshield), "If damage is prevented this way, ~ deals that much
   * damage to that source's controller" (Deflecting Palm) — done right after, with the amount prevented.
   */
  then?: PreventionFollowUp;
}

/** What a prevention effect does after it prevents damage (CR 615.5): its effects, who controls them, what made them. */
export interface PreventionFollowUp {
  effects: EffectNode[];
  controller: PlayerId;
  source?: ObjectRef;
  /** Brace for Impact: "put a +1/+1 counter on that creature" — the targets of the spell that made the shield. */
  targets?: TargetRef[][];
  /** Vigor: "that creature" is the permanent the damage would have been dealt to (else the source of the damage). */
  about?: 'recipient';
}

/** A triggered ability waiting to be put on the stack (CR 603.3). */
export interface PendingTrigger {
  /** What entered, or attacked, and had it trigger: kept only where a card of the game asks. */
  cause?: ObjectId;
  causeAttacked?: true;
  id: string;
  controller: PlayerId;
  source: ObjectRef;
  sourceName: string;
  /** The ability itself (printed, or defined by a keyword). */
  ability: TriggeredAbility;
  info: TriggerInfo;
  /** Targets fixed in advance (a delayed trigger affects what its creator did, CR 603.7c). */
  boundTargets?: TargetRef[][];
  /** A delayed one: when it was made, as the number it was given then (CR 701.27f). */
  since?: number;
}

/** A spell or ability partway through resolving, waiting on a player's choice. */
export interface Resolution {
  /** The stack entry being resolved (it may have left the stack, e.g. a spell that exiles itself). */
  entry: StackEntry;
  effects: EffectNode[];
  index: number;
  /** Scratch space for the current effect (cleared as each effect finishes). */
  memo: Record<string, unknown>;
  /** Targets still legal as it began to resolve (CR 608.2b). */
  targets: TargetRef[][];
  /** Controllers of targeted objects as resolution began, for "its controller" after it moves (CR 608.2h). */
  lki: Record<ObjectId, PlayerId>;
  /** CR 400.7j: objects this resolution moved to a public zone, by their new zone-change count — it can still find them. */
  found?: Record<ObjectId, number>;
  /** What the latest "create … token" effect created ("the token", "sacrifice it"). */
  created?: ObjectRef[];
  /** CR 614.1a: the "plus an additional token" replacements already applied to the token event in progress, by player. */
  tokenAdds?: Record<PlayerId, string[]>;
  /** What the latest effect putting cards onto the battlefield put there ("They gain haste"). */
  movedOnto?: ObjectRef[];
  /** Permanents this resolution's proliferate put counters on (Ripples of Potential). */
  proliferated?: ObjectRef[];
  /** How many times this ability has resolved this turn, counting this time ("if this is the second time …"). */
  abilityCount?: number;
  /** Cosmium Confluence: "Put three +1/+1 counters on a Cave you control. It becomes …" — the one chosen. */
  chosenObject?: ObjectRef;
  /** "An opponent draws a card": the opponent chosen as this resolution needed one. */
  chosenOpponent?: PlayerId;
  /** CR 706.2: the result of the latest die roll this resolution made ("equal to the result"). */
  dieResult?: number;
  /** CR 608.2h: what this resolution sacrificed, as it last existed ("the sacrificed creature's power"). */
  lkiThisWay?: CostLKI;
  /** CR 701.38: the votes cast as this resolves, by option (or by object id, for a vote for objects). */
  votes?: Record<string, number>;
  /** CR 701.38: the objects with the most votes or tied for most votes. */
  voted?: ObjectRef[];
  /** Counters this resolution's remove-counters effects removed ("for each charge counter removed this way"). */
  countersRemoved?: number;
  /** Cards each player discarded as this resolved ("the greatest number of cards a player discarded this way"). */
  discarded?: Record<PlayerId, number>;
  /** Cards each player drew as this resolved (Cut a Deal: "for each opponent who drew a card this way"). */
  drew?: Record<PlayerId, number>;
  /** The cards drawn as this resolved (Soldevi Sage: "then discard one of them"). */
  drawnIds?: ObjectId[];
  /** "the color of your choice", "the creature type of your choice" — chosen as this resolves. */
  chosen?: { color?: Color; colors?: Color[]; creatureType?: string; landType?: string };
  /** Patriarch's Bidding: the creature types each player chose as this resolved ("of a type chosen this way"). */
  chosenTypes?: string[];
  /** The name sticker this resolution put on something ("that sticker"). */
  sticker?: string;
  /** The extra turn this resolution gave last ("that turn"). */
  extraTurn?: string;
  /** Life lost to this resolution's effects ("the total life lost this way", CR 702.101a). */
  lifeLost?: number;
  /** Myr Battlesphere: how many permanents "you may tap X untapped Myr" tapped. */
  tappedThisWay?: number;
  /** Damage this resolution's effects dealt ("You gain life equal to the damage dealt this way"). */
  damageDealt?: number;
  /** The permanents this resolution dealt damage to (Underworld Fires: "a permanent dealt damage this way"). */
  damagedObjects?: ObjectRef[];
  damagedPlayers?: PlayerId[];
  /** Spells this resolution countered (Swift Silence: "for each spell countered this way"). */
  countered?: number;
  /** The permanents whose abilities this resolution countered (Trickbind). */
  counteredSources?: ObjectRef[];
  /** How many players took an offer of this resolution ("the number of opponents who investigated this way"). */
  accepted?: number;
  /** Wheel of Misfortune: the numbers chosen, once they have all been revealed. */
  numbers?: Record<PlayerId, number>;
  /** Hit the Mother Lode: the mana value of the card discovered (CR 701.57a). */
  discoveredMv?: number;
  /** CR 120.10: excess damage this resolution dealt to permanents ("the amount of excess damage dealt this way"). */
  excess?: number;
  /** What this resolution moved, by the effect that moved it ("for each creature destroyed this way"). */
  /** `controller`: who controlled it as it moved ("its controller creates a 2/2 green Boar creature token"). */
  /** `mv`: a spell's mana value as it left the stack, with its X (CR 202.3e) — what "that spell's mana value" is afterwards. */
  /** `earlier`: how many of these were made by earlier effects than the one under way (Estrid: "then do the same for Aura cards"). */
  earlier?: number;
  moves?: { id: ObjectId; effect: string; from: ZoneName; to: ZoneName; types: string[]; subtypes?: string[]; controller: PlayerId; token?: true; mv?: number }[];
  /** Fangs of Kalonia, Spectacular Showdown: the permanents this resolution put counters on ("each creature that had a +1/+1
   * counter put on it this way"). */
  countersPut?: { id: ObjectId; zcc: number; counter: string; n: number }[];
  /** CR 705: the result of this resolution's coin flip. */
  flipWon?: boolean;
  /** Ral Zarek: "for each coin that comes up heads" — the flips won (and lost) as this resolves (CR 705.2). */
  flipsWon?: number;
  flipsLost?: number;
  /** CR 701.30d: "If you win" after "Clash with an opponent". */
  clashWon?: boolean;
}

/** A target prompt: the printed phrase and who or what can be chosen. */
/**
 * How the targets chosen for one "target" must be related to each other (CR 115.3: an instance of "target" is checked
 * as a whole): "controlled by different players", "that each have a different mana value", "that share a creature
 * type" / "a card type", "with total mana value N or less" (the number it comes to).
 */
export interface TargetsRelation {
  differentControllers?: true;
  sameController?: true;
  distinctManaValues?: true;
  shareCreatureType?: true;
  shareCardType?: true;
  maxTotalMV?: number;
  distinctNames?: true;
  maxTotalPower?: number;
}

export interface TargetPrompt {
  text: string;
  count: number;
  upTo: boolean;
  /** With `upTo`: the fewest that may be chosen. */
  min?: number;
  /** The targets chosen must be related like this: not every set of the candidates is a legal choice (relatedPick finds one). */
  related?: TargetsRelation;
  /** "from a single graveyard": every chosen object has the same owner. */
  sameOwner?: true;
  /** "For each opponent, … target … that player controls": each chosen object belongs to a different player. */
  perPlayer?: true;
  /** "another target creature", "up to one other target …": not one chosen for an earlier prompt (CR 115.3). */
  another?: true;
  /** "… and up to one target creature that player controls": controlled by the player chosen for prompt N (or by the controller of the permanent chosen for it); for cards ("target cards from their graveyard"), owned by that player. */
  controlledByTarget?: number;
  /** Fiery Annihilation: "target Equipment attached to that creature" — only what's attached to that earlier target. */
  attachedToTarget?: number;
  /** Puca's Mischief: "with equal or lesser mana value" — which candidates go with each choice for that earlier target. */
  goesWith?: { target: number; allowed: Record<ObjectId, ObjectId[]> };
  /** CR 601.2d: this much damage, or so many counters, is divided among those chosen (`divide` says how; evenly if it isn't said). */
  divide?: number;
  /** … or less of it ("distribute up to that many"). */
  divideLess?: true;
  candidates: Target[];
}

export type PendingChoice =
  /** `powders`: cards in that hand that it may be exiled with for as many new ones (Serum Powder). */
  | { kind: 'mulligan'; player: PlayerId; powders?: ObjectId[] }
  | { kind: 'bottom_cards'; player: PlayerId; count: number }
  /** CR 103.6a: cards in the opening hand that may begin the game on the battlefield (leylines). */
  /** `exileFor`: Gemstone Caverns — candidates that need a card from the hand exiled if chosen (CR 103.6a). */
  | { kind: 'opening_battlefield'; player: PlayerId; candidates: ObjectId[]; exileFor?: ObjectId[] }
  | { kind: 'discard_to_hand_size'; player: PlayerId; count: number }
  /** CR 502.3: permanents its controller may choose not to untap ("You may choose not to untap ~ during your untap step"). */
  | { kind: 'keep_tapped'; player: PlayerId; candidates: ObjectId[] }
  /** CR 502.3: Winter Orb — which `n` of these the active player untaps (`keep`, `chosen`: what's been chosen so far this step). */
  | { kind: 'untap_limit'; player: PlayerId; candidates: ObjectId[]; n: number; keep: ObjectId[]; chosen: ObjectId[][] }
  /** CR 702.52a: the active player may dredge instead of drawing in their draw step. */
  | { kind: 'dredge'; player: PlayerId; candidates: ObjectId[] }
  | { kind: 'legend_rule'; player: PlayerId; name: string; objects: ObjectId[] }
  /** CR 903.9a / 903.9b: a commander that went to a graveyard, exile, a hand or a library — its owner may put it into the command zone. */
  | { kind: 'commander_zone'; player: PlayerId; object: ObjectId; zone: ZoneName }
  | { kind: 'manual_resolution'; player: PlayerId; text: string; sourceName: string; /** One sentence of a spell or ability the engine is carrying out: it did what came before and does the rest after. */ step?: true }
  /** `exertable`: attackers that may be exerted as they attack (CR 701.43d). */
  /** `banders`: attackers with banding, or "bands with other" (CR 702.22c). */
  /** `enlisters`: attackers that may enlist, and `enlistable` the creatures they could tap (CR 702.154a). */
  | { kind: 'declare_attackers'; player: PlayerId; attackers: ObjectId[]; targets: AttackTarget[]; exertable?: ObjectId[]; enlisters?: ObjectId[]; enlistable?: ObjectId[]; banders?: ObjectId[] }
  | { kind: 'declare_blockers'; player: PlayerId; /** Camouflage: the blockers named with an attacker are a pile, which goes to an attacker at random. */ piles?: true; /** Whose creatures they are, if someone else chooses how they block. */ defending?: PlayerId; blockers: ObjectId[]; attackers: ObjectId[] }
  | { kind: 'assign_combat_damage'; player: PlayerId; choices: DamageChoice[] }
  /** CR 603.3c / 603.3d: modes and targets for a triggered ability as it goes on the stack. */
  | {
      kind: 'trigger_targets';
      player: PlayerId;
      trigger: string;
      sourceName: string;
      text: string;
      prompts: TargetPrompt[];
      /** used: modes that can't be chosen again ("choose one that hasn't been chosen this turn"). */
      modes?: { min: number; max: number; repeat?: true; /** Or none at all (Shadrix Silverquill: "you may choose two"). */ none?: true; used?: number[]; options: { text: string; prompts: TargetPrompt[] }[] };
    }
  /** reorder: "put them back in any order" — nothing goes to the bottom. */
  | { kind: 'scry'; player: PlayerId; objects: ObjectId[]; reorder?: true }
  | { kind: 'surveil'; player: PlayerId; objects: ObjectId[] }
  | { kind: 'discard'; player: PlayerId; count: number }
  | { kind: 'may'; player: PlayerId; text: string; sourceName: string }
  /**
   * A choice among named options as something resolves ("Choose a creature type.").
   * `resume`: the choice is which of several replacement effects applies first (CR 616.1) — the action that came to
   * need it was stopped, and with the answer it is applied again from the start (instead.ts). `keys`: the effect each
   * option stands for. `answers`: the earlier answers of the same action. `pending`: the choice that action answered.
   */
  | { kind: 'choose_option'; player: PlayerId; options: string[]; text: string; sourceName: string; resume?: { action: Action; keys: string[]; answers: string[]; pending?: PendingChoice } }
  /** CR 608.2g: cast this card now without paying its mana cost? (cascade, discover, rebound, "you may cast it …") */
  | { kind: 'cast_free'; player: PlayerId; object: ObjectId; /** Cast transformed (CR 712.11a): its back face. */ face?: number; sourceName: string; text: string }
  /** CR 707.10c: the copy's controller may choose new targets for it (or keep the current ones). */
  /** `object`: the copy — a spell's object, or the stack id of a copied ability (`ability` set). */
  /** mustChange: "change the target" — to another legal one, if there is one (CR 115.7a). */
  | { kind: 'copy_targets'; player: PlayerId; object: ObjectId; ability?: true; sourceName: string; text: string; prompts: TargetPrompt[]; current: Target[][]; mustChange?: true }
  /** CR 118.12: an optional cost paid as a spell or ability resolves ("you may pay {2}", "unless … pays {3}"). */
  /** x: the cost has {X} ("you may pay {X}"), the payer choosing it (no more than `max`, "where X is less than or equal to …"). */
  | { kind: 'pay'; player: PlayerId; cost: string; text: string; sourceName: string; x?: { max?: number } }
  /** CR 701.23a: the player looks through their library for cards matching the description. */
  /** sameLandType: the cards found must share a land type (Myriad Landscape). */
  | { kind: 'search'; player: PlayerId; candidates: ObjectId[]; count: number; mustFind: boolean; text: string; sameLandType?: true; totalMV?: { max: number; of: Record<ObjectId, number> }; distinctNames?: true; /** Burning-Rune Demon, "for exactly two cards": as many, or none. */ exactly?: true; /** Krosan Verge, Shard Convergence: one card for each description — the descriptions each candidate fits. */ kinds?: Record<ObjectId, number[]> }
  /** CR 701.21a: the player chooses permanents they control to sacrifice. */
  | { kind: 'sacrifice'; player: PlayerId; candidates: ObjectId[]; count: number }
  /** CR 701.34a: any number of permanents and players that have counters. */
  | { kind: 'proliferate'; player: PlayerId; objects: ObjectId[]; players: PlayerId[] }
  /** A choice of one or more objects ("choose an Army creature you control"). */
  /** revealed: cards every player sees while the choice is made (a revealed hand, CR 701.20a). */
  | {
      kind: 'choose_objects';
      player: PlayerId;
      candidates: ObjectId[];
      min: number;
      max: number;
      text: string;
      revealed?: ObjectId[];
      /** Other cards the chooser looks at (the top of their library). */
      seen?: ObjectId[];
      /** The answer's order matters. */
      ordered?: true;
      /** Sludge Titan: each chosen card stands for a different kind — the kinds each candidate can stand for. */
      kinds?: Record<ObjectId, number[]>;
      /** "… with total mana value N or less" (Lively Dirge): the chosen cards' mana values add up to `max` or less. */
      totalMV?: { max: number; of: Record<ObjectId, number> };
      /** Winter, Cynical Opportunist: "… with four or more card types among them" (or none at all). */
      typesAmong?: { min: number; of: Record<ObjectId, string[]> };
      /** Phyrexian Dreadnought: "… with total power 12 or greater" (or none at all): `max` is the least they must have. */
      powerAtLeast?: { max: number; of: Record<ObjectId, number> };
      /** Eerie Ultimatum: "… with different names". */
      distinctNames?: true;
    }
  /**
   * CR 614.12: a choice made as a permanent enters. pay_life / reveal: decline and it enters tapped
   * (reveal lists the cards that qualify); color / creature_type: pick one of `options`;
   * copy: one of `candidates` to enter as a copy of, or none (CR 707.5).
   * enchant: an Aura that wasn't cast enters attached to one of `candidates`, or to one of the players in `options` (CR 303.4f).
   */
  | {
      kind: 'as_enters';
      player: PlayerId;
      object: ObjectId;
      sourceName: string;
      text: string;
      choice: AsEntersNode['choice'];
      amount?: number;
      candidates?: ObjectId[];
      options?: string[];
      /** size, loyalty: the lines of the card the engine couldn't read, one of which says what to set. */
      lines?: string[];
    };

export type ChoiceAnswer =
  | { kind: 'mulligan'; keep: boolean; powder?: ObjectId }
  | { kind: 'bottom_cards'; objects: ObjectId[] }
  /** `exile`: a card from the hand for each chosen card that needs one (Gemstone Caverns), in order. */
  | { kind: 'opening_battlefield'; objects: ObjectId[]; exile?: ObjectId[] }
  | { kind: 'discard_to_hand_size'; objects: ObjectId[] }
  | { kind: 'keep_tapped'; objects: ObjectId[] }
  | { kind: 'untap_limit'; objects: ObjectId[] }
  | { kind: 'dredge'; object: ObjectId | null }
  | { kind: 'legend_rule'; keep: ObjectId }
  | { kind: 'commander_zone'; move: boolean }
  | { kind: 'manual_resolution'; done: true }
  | { kind: 'declare_attackers'; attacks: { attacker: ObjectId; target: AttackTarget }[]; exert?: ObjectId[]; enlist?: { attacker: ObjectId; tap: ObjectId }[]; /** CR 702.22c: the attacking bands, each its creatures. */ bands?: ObjectId[][] }
  | { kind: 'declare_blockers'; blocks: { blocker: ObjectId; attacker: ObjectId }[] }
  | { kind: 'assign_combat_damage'; assignments: Record<ObjectId, DamageAssignment[]> }
  | { kind: 'trigger_targets'; modes?: number[]; targets: Target[][]; divide?: number[] }
  | { kind: 'copy_targets'; targets?: Target[][] }
  | { kind: 'cast_free'; cast: boolean; targets?: Target[][]; modes?: number[]; /** What pays its additional costs (CR 601.2f, 601.2h); left out, the engine's default. */ costs?: CostChoices }
  /** CR 701.22a: cards to keep on top (first = top) and to put on the bottom. */
  | { kind: 'scry'; top: ObjectId[]; bottom: ObjectId[] }
  /** CR 701.25a: cards to keep on top (first = top) and to put into the graveyard. */
  | { kind: 'surveil'; top: ObjectId[]; graveyard: ObjectId[] }
  | { kind: 'discard'; objects: ObjectId[] }
  | { kind: 'may'; yes: boolean }
  | { kind: 'choose_option'; choice: string }
  | { kind: 'pay'; pay: boolean; x?: number }
  | { kind: 'search'; objects: ObjectId[] }
  | { kind: 'sacrifice'; objects: ObjectId[] }
  | { kind: 'proliferate'; objects: ObjectId[]; players: PlayerId[] }
  | { kind: 'choose_objects'; objects: ObjectId[] }
  /** pay_life: pay or not; reveal: the card revealed, or none; color / creature_type: the one chosen. */
  | { kind: 'as_enters'; pay?: boolean; reveal?: ObjectId | null; choice?: string; copy?: ObjectId | null; sacrifice?: ObjectId[]; /** amplify: the cards revealed. */ cards?: ObjectId[]; /** enchant: the object the Aura enters attached to (a player: `choice`). */ attach?: ObjectId; /** size: what its controller sets by hand, with any +1/+1 counters it enters with. */ size?: { power: number; toughness: number; counters?: number }; /** loyalty: the loyalty it enters with. */ loyalty?: number };

export type ManualOp =
  | { kind: 'move'; object: ObjectId; to: ZoneName; position?: 'top' | 'bottom' }
  | { kind: 'life'; target: PlayerId; delta: number }
  | { kind: 'tap'; object: ObjectId; tapped: boolean }
  | { kind: 'counters'; object: ObjectId; counter: string; delta: number }
  /** The power and toughness of a creature whose own text the engine can't read, as that text makes them now. */
  | { kind: 'size'; object: ObjectId; power: number; toughness: number }
  | { kind: 'draw'; count: number };

/** Choices made while paying costs that need them (CR 601.2h): what to sacrifice, what to discard. */
export interface CostChoices {
  sacrifice?: ObjectId[];
  discard?: ObjectId[];
  /** CR 702.122a: the creatures tapped to crew a Vehicle. */
  crew?: ObjectId[];
  /** Cards exiled to pay a cost ("Exile five other cards from your graveyard", escape). */
  exile?: ObjectId[];
  /** CR 107.4f: how each Phyrexian mana symbol is paid, in order — with mana or with 2 life (by default: mana when it can). */
  phyrexian?: ('life' | 'mana')[];
  /** CR 702.51a: creatures tapped to help cast a spell with convoke. */
  convoke?: ObjectId[];
  /** CR 702.66a: cards exiled from your graveyard for a spell with delve. */
  delve?: ObjectId[];
  /** CR 702.126a: artifacts tapped for a spell with improvise. */
  improvise?: ObjectId[];
  /** CR 702.174a: the opponent chosen as the gift cost is paid (the next opponent in turn order by default). */
  giftTo?: PlayerId;
  /** CR 702.132a: the player asked to help pay for a spell with assist. */
  assist?: PlayerId;
  /** Ninjutsu, sneak: the unblocked attacking creature returned to its owner's hand (CR 702.49a, 702.190a). */
  returned?: ObjectId[];
  /** "Remove any number of storage counters from ~": how many (it's X for the ability). */
  counters?: number;
  /** CR 702.47a: cards revealed from your hand to splice onto the spell, in the order their text happens. */
  splice?: ObjectId[];
  /** "Reveal a Dragon card from your hand", "behold a Dragon" (CR 701.4a): the card or permanent. */
  reveal?: ObjectId[];
  /** CR 701.68a: the creature you control that gets the -1/-1 counters when you blight. */
  blighted?: ObjectId[];
  /** Processors: the cards an opponent owns put from exile into their owners' graveyards. */
  processed?: ObjectId[];
  /** CR 701.61a: forage by sacrificing a Food (in `sacrifice`) rather than exiling three cards (in `exile`). */
  forageFood?: boolean;
  /** Forge Anew, Bruenor Battlehammer: pay {0} rather than this equip ability's cost (the first equip ability this turn). */
  freeEquip?: boolean;
  /** CR 701.67a: artifacts and creatures tapped to pay a waterbend cost's generic mana. */
  waterbend?: ObjectId[];
  /** "Remove a counter from a permanent you control": which counters, from which permanents. */
  removed?: { object: ObjectId; counter: string; n: number }[];
}

export type Action =
  | { type: 'pass'; player: PlayerId }
  | { type: 'choose'; player: PlayerId; answer: ChoiceAnswer }
  | { type: 'play_land'; player: PlayerId; object: ObjectId; face?: number }
  /** CR 702.37e / 116.2b: turn a face-down permanent you control face up by paying its cost (a special action). */
  /** `way`: a manifested card with morph has two costs to choose from (CR 701.40c); `x` (CR 107.3d) and `xMax` as for `cast`; `costs`: what is given up for it. */
  | { type: 'turn_face_up'; player: PlayerId; object: ObjectId; way?: number; x?: number; xMax?: number; autoTap?: boolean; costs?: CostChoices }
  /** CR 709.5e: pay a locked door's mana cost to unlock it (a special action). */
  | { type: 'unlock'; player: PlayerId; object: ObjectId; half: 0 | 1; autoTap?: boolean }
  /** CR 702.139a: pay {3} to put your companion into your hand from outside the game (a special action). */
  | { type: 'companion'; player: PlayerId; autoTap?: boolean }
  /** Special actions that exile a card from hand to cast later: foretell (CR 702.143a), plot (CR 702.170a), suspend (CR 702.62a). */
  | { type: 'foretell' | 'plot' | 'suspend'; player: PlayerId; object: ObjectId; /** "Suspend X" (CR 107.3a). */ x?: number; autoTap?: boolean }
  /** `choice`: which option or color — or, for "any combination of colors", the mix ("GGU"). */
  /** `bonus`: for "whenever … is tapped for mana, its controller adds an additional one mana of any color" (Fertile Ground), each such trigger's color (or option). */
  | {
      type: 'activate_mana';
      player: PlayerId;
      object: ObjectId;
      ability: number;
      choice?: number | ManaColor | ManaMix;
      costs?: CostChoices;
      bonus?: (number | ManaColor)[];
      /** The ability has a mana cost of its own (a Signet's {1}): tap other sources for it as needed (CR 605.3a). */
      autoTap?: boolean;
    }
  | {
      type: 'cast';
      player: PlayerId;
      object: ObjectId;
      face?: number;
      x?: number;
      /**
       * Only in what `legalActions` lists: the most X this player can pay for (the listed `x` is the least it can be cast
       * with). A client asks for a number in between; `apply` ignores this field and checks the X it is given.
       */
      xMax?: number;
      autoTap?: boolean;
      /** CR 702.33a: pay the kicker cost too. */
      /** Kicked (CR 702.33a), or how many times for multikicker (CR 702.33c); for "Kicker A and/or B", which of the two (0, 1) — `true` is both. */
      kicked?: boolean | number | number[];
      /** CR 118.9: an alternative cost to cast it with, by id ("evoke", "dash", "escape", "alt"). */
      alt?: string;
      /** CR 601.2f: optional additional costs paid, by id ("buyback", "entwine"). */
      extras?: string[];
      /** One list per target the spell asks for (CR 601.2c). */
      targets?: Target[][];
      /** Chosen modes of a modal spell, by index (CR 700.2a). */
      modes?: number[];
      /** What to sacrifice or discard for additional costs (CR 601.2f). */
      costs?: CostChoices;
      /** CR 601.2d: how to divide its damage among the targets (default: evenly). */
      divide?: number[];
    }
  | {
      type: 'activate';
      player: PlayerId;
      object: ObjectId;
      /** Index into activatedAbilities() for that permanent. */
      ability: number;
      x?: number;
      /** Only in what `legalActions` lists: the most X this player can pay for (see `cast`). */
      xMax?: number;
      autoTap?: boolean;
      targets?: Target[][];
      modes?: number[];
      costs?: CostChoices;
      divide?: number[];
    }
  | { type: 'activate_manual'; player: PlayerId; object: ObjectId; line: number; autoTap?: boolean }
  | { type: 'manual'; player: PlayerId; op: ManualOp }
  | { type: 'concede'; player: PlayerId };

export type GameEvent =
  | { type: 'game_started'; order: PlayerId[] }
  | { type: 'shuffled'; player: PlayerId }
  /** nth: which card this is that the player drew this turn. */
  /** `firstInDrawStep`: the first card the active player draws in their draw step (CR 504.1). */
  | { type: 'drew'; player: PlayerId; object: ObjectId; nth?: number; revealed?: true; firstInDrawStep?: true }
  | { type: 'mulligan'; player: PlayerId; count: number }
  | { type: 'kept'; player: PlayerId; bottomed: number }
  | { type: 'turn_began'; turn: number; player: PlayerId }
  | { type: 'step'; step: Step }
  | { type: 'priority'; player: PlayerId }
  | { type: 'passed'; player: PlayerId }
  /** `controller` is who controlled it just before it moved (for "a creature you control dies", CR 603.10a). */
  | {
      type: 'moved';
      object: ObjectId;
      from: ZoneName;
      to: ZoneName;
      controller: PlayerId;
      card: string;
      face: number;
      token?: true;
      /** Counters it had, when it left the battlefield (CR 603.10a look-back). */
      counters?: Record<string, number>;
      /** Kodama of the East Tree: the permanent whose ability put it onto the battlefield. */
      by?: ObjectRef;
      /** Whose spell or ability did it; only in a game where a card asks. */
      cause?: Cause;
      /**
       * CR 712.21: the second card of a melded permanent that left the battlefield — put into the zone like a card (it
       * triggers "a card is put into a graveyard"), but it isn't another permanent leaving (nor dying).
       */
      meldPart?: true;
      /** Not every player saw which card it was: a card drawn, put into a library, exiled face down (set as the history is kept). */
      hidden?: true;
    }
  | { type: 'control_changed'; object: ObjectId; controller: PlayerId; from: PlayerId }
  | { type: 'prevented'; source: ObjectId; amount: number; to?: DamageRecipient }
  | { type: 'created'; object: ObjectId; controller: PlayerId }
  /** CR 702.139a: a player put their companion into their hand from outside the game. */
  | { type: 'companion'; player: PlayerId; object: ObjectId }
  /** CR 114.1: a player got an emblem (which is no token and no permanent), or a rule kept beside them came into force. */
  | { type: 'emblem'; object: ObjectId; controller: PlayerId }
  | { type: 'attached'; object: ObjectId; to: ObjectId; player?: true }
  /** Grafted Exoskeleton: "Whenever this Equipment becomes unattached from a permanent" — what it was attached to. */
  | { type: 'unattached'; object: ObjectId; from: ObjectId; fromZcc: number }
  | { type: 'became_copy'; object: ObjectId; of: ObjectId }
  | { type: 'copied'; object: ObjectId; of: ObjectId; controller: PlayerId }
  /** CR 722.3: a permanent became prepared or unprepared. */
  | { type: 'prepared'; object: ObjectId; prepared: boolean }
  | { type: 'turned_face_up'; object: ObjectId }
  /** CR 731.1a: day became night or night became day (or it first became one). */
  | { type: 'day_night'; to: 'day' | 'night'; from?: 'day' | 'night' }
  /** CR 702.179: a player's speed changed; CR 702.131: a player got the city's blessing. */
  | { type: 'speed'; player: PlayerId; speed: number }
  | { type: 'coin_flip'; player: PlayerId; won: boolean; /** CR 705.2: heads (`won`) or tails, and nobody wins or loses. */ sides?: true }
  /** CR 701.43: a creature was exerted as it attacked. */
  | { type: 'exerted'; object: ObjectId; player: PlayerId }
  /** CR 702.140d: a mutating creature spell merged with this creature. */
  | { type: 'mutated'; object: ObjectId; player: PlayerId }
  /**
   * Something the rules have a word for (CR 701, 702: "evolves", "becomes crewed", "pays life"), done by a player or a permanent, that
   * nothing else is recorded about. `other`: what it was done to; `n`: how much.
   */
  | { type: 'did'; what: Did; player: PlayerId; object?: ObjectId; other?: ObjectId; n?: number; /** What a cumulative upkeep was paid with. */ mana?: Partial<Record<ManaColor, number>>; /** Whose spell or ability did it to them. */ by?: PlayerId; /** Which ability, on the stack. */ entry?: string }
  /** CR 701.30: a player clashed (and whether they won). */
  | { type: 'clashed'; player: PlayerId; won: boolean }
  | { type: 'goaded'; object: ObjectId; by: PlayerId }
  | { type: 'stickered'; object: ObjectId; player: PlayerId; sticker: string; kind: 'name' | 'art' | 'ability' | 'power_toughness' }
  | { type: 'designation'; player: PlayerId; name: string }
  /** CR 701.9a: discarded; `madness`: exiled instead (CR 702.35a); `hidden`: into the library instead, so nobody else knows what it was (CR 701.9c). */
  /** `by`: whose spell or ability caused it, if one did. */
  | { type: 'discarded'; object: ObjectId; player: PlayerId; madness?: true; hidden?: true; by?: PlayerId }
  | { type: 'triggered'; source: ObjectId; text: string; controller: PlayerId }
  /** `by`: who controls the spell or ability that countered it. */
  | { type: 'countered'; object: ObjectId; by?: PlayerId; /** Multani's Presence: who controlled the spell. */ caster?: PlayerId }
  /** CR 608.2b: every target was illegal, so it didn't resolve. */
  | { type: 'fizzled'; entry: StackEntry }
  | { type: 'regenerated'; object: ObjectId }
  /** A spell (object) or ability (entry) was put on the stack targeting this object. */
  /** `first`: the first time this turn that player targeted it (set as the turn log records it). */
  | { type: 'became_target'; object: ObjectId; spell?: ObjectId; entry?: string; controller: PlayerId; first?: true }
  | { type: 'transformed'; object: ObjectId; face: number }
  | { type: 'flipped'; object: ObjectId }
  | { type: 'scried'; player: PlayerId; top: number; bottom: number }
  /** CR 701.61a */
  | { type: 'foraged'; player: PlayerId }
  | { type: 'surveilled'; player: PlayerId; top: number; graveyard: number; /** The first time this turn. */ first?: true; /** The cards put into the graveyard. */ objects?: ObjectId[] }
  /** CR 701.20a: cards shown to every player. */
  /** `cards`: which cards they were, in a player's view of the event (view.ts). */
  | { type: 'revealed'; player: PlayerId; objects: ObjectId[]; cards?: string[] }
  /** CR 614.12: a choice made as a permanent entered. */
  | { type: 'chosen'; object: ObjectId; choice: string }
  | { type: 'player_counters'; player: PlayerId; counter: string; delta: number; by?: PlayerId }
  | { type: 'class_level'; object: ObjectId; level: number }
  /** CR 725.3: a player became the monarch. */
  | { type: 'monarch'; player: PlayerId }
  /** CR 701.44b: a permanent explored. */
  | { type: 'explored'; object: ObjectId; land: boolean }
  /** `by`: whose spell or ability did it, if one did. */
  /** `attacking`: as it was declared as an attacker (CR 508.1f). */
  | { type: 'tapped'; object: ObjectId; tapped: boolean; by?: PlayerId; attacking?: true; /** CR 502.3: as its controller untapped their permanents. */ untapStep?: true }
  /**
   * `source`: the object whose ability or effect added it (a permanent tapped for mana; Kinnan, for the mana it adds on
   * top). `spend`: what it can be spent on, when that's restricted (CR 106.6). `triggered`: added by a "whenever …
   * is tapped for mana" ability, on top of what the permanent made (CR 106.12a).
   */
  | { type: 'mana_added'; player: PlayerId; mana: ManaColor[]; source?: ObjectId; spend?: ManaSpend; triggered?: true }
  | { type: 'land_played'; player: PlayerId; object: ObjectId; from?: ZoneName }
  /** CR 701.23: a player searched a library (`owner`'s). */
  | { type: 'searched'; player: PlayerId; owner: PlayerId }
  | { type: 'proliferated'; player: PlayerId }
  /** `nth`: which spell this is for its caster this turn (1 = their first). */
  | { type: 'cast'; player: PlayerId; object: ObjectId; nth?: number; manaBefore?: number; manaSpent?: number }
  /** CR 700.13: a player committed a crime (a spell or ability of theirs targets an opponent or what they have). */
  | { type: 'crime'; player: PlayerId }
  /** CR 701.21a: a permanent was sacrificed (by its controller). */
  | { type: 'sacrificed'; object: ObjectId; player: PlayerId; exploitedBy?: ObjectId }
  /** CR 701.17a: cards a player milled at once (Mirelurk Queen, Glowing One). */
  | { type: 'milled'; player: PlayerId; objects: ObjectId[]; cards?: string[] }
  /** CR 701.37a: a permanent became monstrous; `amount` is its N (CR 701.37c). */
  | { type: 'became_monstrous'; object: ObjectId; amount: number }
  /** CR 701.54a: the Ring tempted a player, who chose `object` (if they had a creature) as their Ring-bearer. */
  | { type: 'ring_tempted'; player: PlayerId; object?: ObjectId }
  /** CR 309.4c: a player moved their venture marker into a room (the room ability triggers). */
  | { type: 'room_entered'; player: PlayerId; card: string; room: string }
  /** CR 309.7 */
  | { type: 'dungeon_completed'; player: PlayerId; card: string }
  /** CR 726.3: a player took the initiative. */
  | { type: 'initiative'; player: PlayerId }
  /** CR 702.26: a permanent phased out or in. */
  | { type: 'phased'; object: ObjectId; out: boolean }
  /** CR 701.38: a player voted. */
  | { type: 'voted'; player: PlayerId; choice: string; object?: ObjectId }
  /** CR 706: a player rolled a die (its result after modifiers). */
  | { type: 'die_rolled'; player: PlayerId; sides: number; result: number; /** Before anything was added (CR 706.2). */ natural: number; /** Which of the dice they rolled this turn. */ nth: number }
  /** CR 701.59: a player collected evidence. */
  | { type: 'evidence_collected'; player: PlayerId }
  /** CR 709.5h–i: a Room half was unlocked (`full`: now both are). */
  | { type: 'unlocked'; object: ObjectId; half: 0 | 1; player: PlayerId; full: boolean }
  /** CR 509.1: every defending player has declared blockers (or had none to declare). */
  | { type: 'blockers_done' }
  /** `entry`: the ability on the stack; `loyalty`: a loyalty ability (CR 606). Mana abilities don't use the stack and aren't reported. */
  | { type: 'ability_activated'; player: PlayerId; source: ObjectId; text: string; entry: string; loyalty?: true; /** How much mana was spent on it; told only if something in the game listens. */ paid?: number; /** How many loyalty counters were removed to activate it. */ removed?: number; /** {X} is in its cost. */ hasX?: true; /** Where its source was, if not on the battlefield. */ from?: ZoneName; /** How much life was paid to activate it, and whether permanents were sacrificed (if something listens). */ life?: number; sacrificed?: true }
  | { type: 'resolved'; entry: StackEntry }
  /** `firstGain`: the first time this player gained life this turn (set as the turn log records it). */
  | { type: 'life'; player: PlayerId; delta: number; life: number; firstGain?: true; firstLoss?: true; /** Whose spell or ability did it; only in a game where a card asks. */ cause?: Cause }
  /** `by`: the player who put them on ("Whenever you put one or more +1/+1 counters on …"). */
  | { type: 'counters'; object: ObjectId; counter: string; delta: number; by?: PlayerId }
  | { type: 'manual'; player: PlayerId; op: ManualOp }
  | { type: 'attacks_declared'; attacks: { attacker: ObjectId; target: AttackTarget }[] }
  | { type: 'blocks_declared'; player: PlayerId; blocks: { blocker: ObjectId; attacker: ObjectId }[]; /** CR 509.4: put onto the battlefield blocking. */ put?: true; unblocked?: true; /** Attackers an effect made blocked, by no creature. */ byEffect?: ObjectId[] }
  | { type: 'damage'; source: ObjectId; /** CR 400.7: the object it was as it dealt the damage. */ sourceZcc?: number; to: DamageRecipient; /** … and the one that was dealt it. */ toZcc?: number; amount: number; combat: boolean; /** The source was a spell. */ spell?: true; /** CR 120.10: how much of it was excess damage (told only in a game with something that asks). */ excess?: number }
  | { type: 'player_lost'; player: PlayerId; reason: string; /** The artifacts and creatures they controlled, where a card asks. */ had?: ObjectRef[] }
  | { type: 'game_over'; winner: PlayerId | null };

export interface GameState {
  /** "Choose one that hasn't been chosen": the modes each object's ability had chosen (keyed by object, zcc and text). */
  modesChosen?: Record<string, { turn: number; modes: number[] }>;
  /** High Tide: triggered mana abilities a resolved spell set up for the rest of this turn. */
  manaTriggers?: { controller: PlayerId; ability: TriggeredAbility; turn: number }[];
  /**
   * CR 603.7: "Whenever that creature deals combat damage to a player this turn, …" — triggered abilities a resolved spell
   * or ability created for the rest of the turn. `targets`: the creator's targets, which the ability refers to.
   */
  /** Triggered abilities made for a while (CR 603.7): through turn `turn` — or until `untilTurnOf`'s next turn begins. */
  turnTriggers?: { id: string; controller: PlayerId; source: ObjectRef; sourceName: string; ability: TriggeredAbility; turn: number; untilTurnOf?: PlayerId; targets?: TargetRef[][] }[];
  config: GameConfig;
  /** Definitions of every card in this game, so a game is self-contained and replayable. */
  cards: Record<string, CardDef>;
  players: Record<PlayerId, PlayerState>;
  /** Seating / turn order. */
  order: PlayerId[];
  /** Aeon Engine: it goes the other way round the table. */
  reversed?: true;
  objects: Record<ObjectId, GameObject>;
  zones: {
    library: Record<PlayerId, ObjectId[]>; // index 0 is the top
    hand: Record<PlayerId, ObjectId[]>;
    graveyard: Record<PlayerId, ObjectId[]>; // last is the top
    battlefield: ObjectId[];
    exile: ObjectId[];
    command: ObjectId[];
    /** CR 407: what is played for. */
    ante?: ObjectId[];
    /** CR 400.11a: the cards each player owns outside the game, in a game with cards that reach for one there. */
    outside?: Record<PlayerId, ObjectId[]>;
  };
  /** Last entry is the top of the stack. */
  stack: StackEntry[];
  turn: number;
  active: PlayerId;
  firstPlayer: PlayerId;
  step: Step;
  priority: PlayerId | null;
  /** Players who have passed in succession since the last action (CR 117.4). */
  passed: PlayerId[];
  pending: PendingChoice | null;
  /** True once the opening-hand process has finished. */
  started: boolean;
  /** Progress of the London mulligan (CR 103.5) while hands are being decided. */
  /** `actions`: players still to take opening-hand actions (CR 103.6), in turn order. */
  opening: {
    /** CR 702.106a: nobody has drawn a card yet: what conspiracies ask for first. */ before?: true;
    /** Backup Plan: the hands a player drew, to keep one of (in a view, only the viewer's). */ hands?: { player: PlayerId; hands: ObjectId[][] }[];
    /** Commanders whose color is chosen first (The Prismatic Piper). */ colors?: ObjectId[];
    undecided: PlayerId[]; mulligans: PlayerId[]; bottoms: { player: PlayerId; count: number }[]; actions?: PlayerId[];
  } | null;
  /** A cleanup step in which SBAs happened gets another cleanup step. */
  extraCleanup: boolean;
  /** CR 723.1: a resolving "End the turn." — done once the spell or ability has finished resolving. */
  endTurn?: true | 'combat';
  /** Present during the combat phase. */
  combat: CombatState | null;
  /** Combat damage dealt to each player by each commander (CR 903.10a). */
  commanderDamage: Record<PlayerId, Record<ObjectId, number>>;
  /** How many times each player has cast each commander from the command zone (CR 903.8). */
  commanderCasts: Record<ObjectId, number>;
  /** CR 903.9: commanders that changed zones since state-based actions were last checked, whose owners may move them to the command zone. */
  commanderReturns?: { id: ObjectId; zcc: number }[];
  /** Continuous effects from resolved spells and abilities (CR 611.2). */
  effects: ContinuousEffect[];
  /** Triggered abilities waiting to go on the stack (CR 603.3). */
  triggers: PendingTrigger[];
  /** The spell or ability that is resolving, when it stopped for a choice. */
  resolving: Resolution | null;
  /** CR 613.7: the timestamp clock. */
  clock: number;
  /** Delayed triggered abilities (CR 603.7). */
  delayed: DelayedTrigger[];
  /** Prevention shields (CR 615). */
  prevention: PreventionShield[];
  /** CR 615.12: "Damage can't be prevented this turn" — the turn it applies to. */
  unpreventableTurn?: number;
  /** Malicious Malfunction: "If a creature would die this turn, exile it instead." — the turn it applies to (CR 614.1a). */
  exileDyingTurn?: number;
  /** "The next spell you cast this turn can't be countered" / "costs {1} less to cast" — used up by that spell. */
  nextSpell?: { id: string; player: PlayerId; turn: number; filter: ObjectFilter; source: ObjectRef; uncounterable?: true; reduce?: number; keyword?: string; free?: true; life?: true; flash?: true }[];
  /** Rules changes for players that last a while: "you gain protection from everything until your next turn". */
  /** `filter`: a rule for some spells only (Teferi, Time Raveler: "you may cast sorcery spells as though they had flash"). */
  /** The players still to draw in this draw step, in order, while one of them is asked whether to dredge instead. */
  drawStep?: PlayerId[];
  playerEffects?: { player: PlayerId; rule: PlayerRule; lastTurn: number; filter?: ObjectFilter; amount?: number; timestamp?: number }[];
  /** CR 101.2: "Target player can't cast spells this turn", "Until your next turn, your opponents can't cast …". */
  castBans?: { players: PlayerId[]; filter?: ObjectFilter; controller: PlayerId; lastTurn: number; fromZones?: string[]; /** Abeyance: "can't activate abilities that aren't mana abilities" — activations, not casting. */ activateNonMana?: true; /** Irencrag Feat: once they've cast this many spells this turn. */ after?: number }[];
  /** CR 610.3: objects exiled "until ~ leaves the battlefield", and the permanent they wait on. */
  /** `monarch`: Palace Jailer's "until an opponent becomes the monarch" (the monarch when it was exiled, then as it changes). */
  exiledUntil?: { source: ObjectRef; object: ObjectRef; monarch?: { controller: PlayerId; was: PlayerId | null }; /** Kitesail Freebooter: back to its owner's hand (the zone it came from, CR 610.3). */ returnTo?: 'hand' }[];
  /** Animate Dead: the creature an Aura put onto the battlefield — the only thing it can enchant now, and what it sacrifices (CR 607.2). */
  reanimated?: { aura: ObjectRef; creature: ObjectRef }[];
  /** CR 608.2h: power and toughness of permanents as they last existed on the battlefield, by object. */
  lastKnown?: Record<ObjectId, { zcc: number; /** What created it, of a token. */ madeBy?: ObjectRef; controller?: PlayerId; /** Where that isn't its controller. */ owner?: PlayerId; power: number; toughness: number; mv: number; /** Unless it's its card's. */ name?: string; tapped?: true; counters?: Record<string, number>; modified?: boolean; /** Koll, the Forgemaster: "if it was enchanted or equipped". */ enchanted?: true; equipped?: true; types?: string[]; subtypes?: string[]; supertypes?: string[]; colors?: string[]; keywords?: string[]; enchantedPlayer?: PlayerId; attachedTo?: ObjectRef; copyOf?: { card: string; face: number }; /** CR 707.2: its copiable values. */ copy: { card: string; face: number }; textBox?: GameObject['textBox']; granted?: AbilityNode[]; faceDown?: GameObject['faceDown']; chosen?: GameObject['chosen']; cast?: GameObject['cast']; /** It had lost what is printed on it (Humility). */ silenced?: boolean; /** It had the greatest power among its controller's creatures; only in a game where a card asks. */ greatest?: true }>;
  /** CR 704.5e: copies of spells that have ceased to exist, where something they set up for later still speaks of them. */
  ceased?: Record<ObjectId, { card: string; face: number; copyOf?: GameObject['copyOf']; owner: PlayerId; controller: PlayerId; zcc: number }>;
  /** Cards a player may play or cast from where they are (impulse draw: "you may play that card this turn"). */
  /** `firstTurn`: "During your next turn, you may play that card" starts later. */
  /** `free`: "… without paying its mana cost" (Dauthi Voidwalker). */
  /** `cost`: airbend (CR 701.65a) — "by paying {2} rather than paying its mana cost". */
  /** anyColor: "… and you may spend mana as though it were mana of any color to cast that spell" (CR 609.4b); 'type': "… of any type". */
  /** exileOnLeave: "If that spell would be put into a graveyard, exile it instead." (Dire Fleet Daredevil; CR 614.1a). */
  /** face: only that face may be cast — a card on an adventure, "but not as an Adventure" (CR 715.3d). */
  mayPlay?: { object: ObjectRef; player: PlayerId; mode: 'play' | 'cast'; lastTurn: number; firstTurn?: number; untilEndStep?: true; free?: true; cost?: string; anyColor?: true | 'type'; exileOnLeave?: true; face?: number; /** Soul Partition: "costs {2} more to cast" this way. */ more?: number; oneOf?: string; /** How many of those that go together are left to play. */ left?: number }[];
  /** Chainer, Nightmare Adept: "You may cast a creature spell from your graveyard this turn." — one spell, this turn. */
  graveyardGrants?: { player: PlayerId; filter: ObjectFilter; turn: number; key: string }[];
  /** CR 725: the player who is the monarch, once someone has become it. */
  monarch?: PlayerId | null;
  /** CR 614.12: permanents that just entered and still need their "as ~ enters" choice made. */
  asEnters?: { object: ObjectId; zcc: number; node: AsEntersNode; /** Tribute: the opponent chosen to decide. */ opponent?: PlayerId; /** enchant (CR 303.4f): what the Aura could be attached to as it entered. */ hosts?: ObjectRef[]; players?: PlayerId[] }[];
  /** CR 500.7: extra turns to take, the most recently created first. */
  extraTurns?: ExtraTurn[];
  /** Time Vault: a turn that is about to begin, if its player doesn't skip it. */
  /** CR 702.132a: a spell with assist that another player is asked to help pay for. */
  casting?: { action: Extract<Action, { type: 'cast' }>; helper: PlayerId; most: number; pays?: number };
  /** Cyclopean Tomb: which lands each of them has put a mire counter on, and not removed them from since. */
  mired?: [ObjectRef, ObjectRef][];
  turnWaits?: { player: PlayerId; base: PlayerId; extra?: ExtraTurn; asked: ObjectId[] };
  /** The extra turn being taken, if this is one (its id), and the player whose turn in the turn order this is or came last. */
  extraTurn?: string;
  inOrder?: PlayerId;
  /** CR 723.1: who controls whom this turn, and whose next turn somebody will control (`extraTurn`: "After that turn, that player takes an extra turn."). */
  /** Word of Command: who was controlled before, while another is until something finishes resolving; and whether only lands make mana meanwhile. */
  told?: { was?: GameState['controlled']; lands?: true };
  controlled?: { player: PlayerId; by: PlayerId; /** Only for this combat phase; `before`: who decided for them until it began. */ combat?: true; before?: PlayerId };
  controlNext?: { player: PlayerId; by: PlayerId; extraTurn?: true; /** "During their next combat phase." */ combat?: true }[];
  /** CR 731.1: the game's day/night designation, once it has one. */
  dayNight?: 'day' | 'night';
  /** Events whose triggers wait for a copy choice (CR 707.5). */
  heldEvents?: GameEvent[];
  /** What happened this turn, and how many spells each player cast last turn. */
  turnLog: TurnLog;
  /** Approach of the Second Sun: the names of the spells each player has cast this game (CR 601.2i), in order. */
  castNames?: Record<PlayerId, string[]>;
  /** CR 726.1: the player who has the initiative. */
  initiative?: PlayerId;
  /** CR 702.26b: phased-out permanents — still on the battlefield, but not in its list (they're treated as though they don't exist). */
  phasedOut?: ObjectId[];
  /** Everything that ceases to exist where it doesn't belong: tokens, copies of spells and of prepare spells (see `fleeting`). */
  fleeting?: ObjectId[];
  /** CR 500.8: additional combat phases to come after the current phase (each maybe followed by a main phase). */
  extraPhases?: { main: boolean; only?: { filter: ObjectFilter; controller: PlayerId }; begin?: { effects: EffectNode[]; controller: PlayerId; source: ObjectRef; sourceName: string } }[];
  /** The phases being added now: whether a main phase follows this combat, and the step the turn goes back to. */
  inExtra?: { main: boolean; only?: { filter: ObjectFilter; controller: PlayerId }; then: Step; mainNow?: true; /** CR 500.10: only the one step of that phase. */ alone?: true };
  /** The previous turn's log ("if you lost life last turn"). */
  lastTurnLog?: TurnLog;
  /** What happened this turn and the turn before: each event a question can be about, with what it was about (history.ts). */
  history?: Happening[];
  lastHistory?: Happening[];
  winner: PlayerId | null;
  over: boolean;
  /** Snap Judgment: whoever wins this game wins the match. */
  matchRides?: boolean;
  rng: RngState;
  nextId: number;
}

export type ApplyResult = { ok: true; state: GameState; events: GameEvent[] } | { ok: false; error: string };

/**
 * An action the rules don't allow. Listing the legal actions reads each one as the engine would take it and stops where it
 * refuses, thousands of times a turn: no stack is recorded for it (MTG_TRACE=1 records them).
 */
export class RulesError extends Error {
  constructor(message?: string) {
    const E = Error as unknown as { stackTraceLimit?: number };
    const limit = E.stackTraceLimit;
    if (!TRACE) E.stackTraceLimit = 0;
    super(message);
    if (!TRACE) E.stackTraceLimit = limit;
  }
}
const TRACE = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.MTG_TRACE === '1';

// --- what is so of an object just now, and what has happened ----------------------------------------------------------------

export interface Characteristics {
  name: string;
  types: string[];
  subtypes: string[];
  supertypes: string[];
  colors: Color[];
  keywords: KeywordInstance[];
  power: number;
  toughness: number;
  /** Restrictions and requirements from continuous effects ("can't block"). */
  rules: Set<RuleFlag>;
  /** Blocking restrictions and requirements (CR 509.1b–c). */
  combat: CombatRules[];
  /** Whether it has a power and toughness at all (creatures, Vehicles…). */
  hasPT: boolean;
  /** CR 208.4b: power and toughness after layers 7a–7b only. */
  basePower?: number;
  baseToughness?: number;
}

/**
 * What the game keeps count of during a turn that isn't a happening to ask about: marks on objects (what entered, what
 * was targeted, where counters were put), cards drawn, and once-a-turn permissions used. (What moved, was made, was
 * sacrificed, was discarded or was done by a player, the spells cast, the life gained and lost, the damage dealt and
 * the attacks made are asked of the turn's history instead: history.ts.)
 */
export interface TurnLog {
  /** How many upkeep and end steps this turn has had: "if it's the first end step of the turn" (some turns have more). */
  upkeepSteps?: number;
  endSteps?: number;
  /** How many cards each player foretold; only in a game where that changes what it costs. */
  foretold?: Record<PlayerId, number>;
  /** Combat phases begun this turn (Genji Glove: "if it's the first combat phase of the turn"). */
  combatPhases?: number;
  /** Valiant Rescuer: the cycling abilities activated this turn, in order (who, which card, the stack entry). */
  cycled?: { player: PlayerId; source: ObjectId; entry: string }[];
  /** Whispering Snitch: the players who've surveilled this turn. */
  surveilled?: PlayerId[];
  scried?: PlayerId[];
  /** Who activated an exhaust ability this turn (CR 702.177). */
  exhausted?: PlayerId[];
  dice?: Record<PlayerId, number>;
  /** CR 701.52a: the Attractions visited, each with who did. */
  visited?: [PlayerId, string][];
  /** Who wouldn't help, or not enough, with which spell (assist). */
  unhelped?: [PlayerId, ObjectId][];
  /** The mana paid so far for what is resolving. */
  paidResolving?: Partial<Record<ManaColor, number>>;
  /** Forge Anew: the players who activated an equip ability this turn. */
  equipped?: PlayerId[];
  /** Active players who have drawn in this turn's draw step ("except the first one you draw in each of your draw steps"). */
  drawStepDrew?: PlayerId[];
  /** Cards the active player has actually drawn in this turn's draw step (Orcish Bowmasters). */
  drawStepCards?: number;
  /** Cards each player has drawn this turn. */
  drawn?: Record<PlayerId, number>;
  /** Which cards ("cards in your hand drawn this turn", Sylvan Library). */
  drawnIds?: Record<PlayerId, ObjectId[]>;
  /** Permanents that entered the battlefield this turn, by controller (celebration). */
  entered?: Record<PlayerId, ObjectId[]>;
  /** What each of them was as it entered — for a token that has since left and ceased to exist (CR 704.5d). */
  enteredAs?: Record<ObjectId, { types: string[]; subtypes: string[]; supertypes: string[]; token?: true }>;
  /** Who has targeted each object this turn (valiant: "for the first time each turn"). */
  targeted?: Record<ObjectId, PlayerId[]>;
  /** Danny Pink: the first counters event this turn for each object, keyed "id:zcc". */
  firstCounters?: Record<string, GameEvent>;
  /** Fairgrounds Trumpeter: controllers of permanents +1/+1 counters were put on this turn. */
  plusCountersOn?: PlayerId[];
  /** Lurrus: the "once during each of your turns" graveyard permissions used this turn (source id:zcc). */
  graveyardCasts?: string[];
  /** Darksteel Monolith: the once-each-turn free-cast permissions used this turn (source id:zcc). */
  freeOnce?: string[];
  /** CR 116.2d: who ignores the effect of which permanent's static ability until end of turn. */
  ignoring?: string[];
  /** Alliance-style "if this is the second time this ability has resolved this turn": resolutions so far, by ability (source id:zcc:text). */
  abilityResolutions?: Record<string, number>;
  /** Dragon Whelp: how many times each ability has been activated this turn (by source and text). */
  abilityActivations?: Record<string, number>;
}

/** What an event was about, as it then was. */
export interface Was {
  id: ObjectId;
  /** Who controlled it: for what left the battlefield, its last controller; for a sacrifice, who sacrificed it. */
  controller: PlayerId;
  /** Its owner — unknown for something that had ceased to exist before the event was recorded. */
  owner?: PlayerId;
  token: boolean;
  /** Its card types as it last existed on the battlefield, for what was there; a spell's, on the stack; else as its card is printed. */
  types: string[];
  subtypes: string[];
  supertypes: string[];
  /** What it was called, of something that left the battlefield. */
  name?: string;
  /** Its card types as printed on the face it showed (a land that was a creature is still printed a Land). */
  printed: string[];
  /**
   * Which object it was (CR 400.7: one that changes zones is a new object) — kept where a question tells one from
   * another: a spell cast, a source of damage, a creature that attacked, a card discarded (as the object it became).
   */
  zcc?: number;
  /** A source of damage: whether it was a commander (freerunning, CR 702.173a). */
  commander?: true;
}

/** A spell as it was cast: what a question later in the turn is told of it, whatever has become of the card since. */
export interface SpellWas {
  name: string;
  colors: string[];
  power: number;
  toughness: number;
  hasPT: boolean;
  keywords: { id: string; text?: string }[];
  /** Its mana value on the stack (CR 202.3e: with X as chosen). */
  mv: number;
  /** Where it was cast from. */
  from?: ZoneName;
  /** CR 702.185: cast for its warp cost. */
  warped?: true;
  /**
   * The object it was on the stack, for whatever else a filter asks of it — kept for a spell cast face up, which
   * everyone saw. (What a face-down spell is, no one is told: CR 708.4.)
   */
  object?: GameObject;
  /**
   * Its place on the stack as it was cast — its targets, its X, its modes: with the object, what there is to copy of
   * it once it has left the stack (CR 608.2h: "copy it" after it has been countered).
   */
  entry?: StackEntry & { kind: 'spell' };
}

/** One thing that happened: the event, and what it was about. */
export interface Happening {
  e: GameEvent;
  /** What moved, was made, was sacrificed or was discarded; the spell cast; the source of damage; the creature that attacked. */
  was?: Was;
  /** A spell cast. */
  spell?: SpellWas;
  /** An attack: one creature of those declared (CR 508.1), what it attacked, and who attacked with it. */
  attack?: { attacker: ObjectId; target: AttackTarget; by: PlayerId };
}

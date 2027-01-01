/**
 * Shared data shapes for the compiled card database and the ability AST.
 *
 * Everything here is plain JSON so it can be produced at build time, shipped to
 * the browser, stored in caches and sent over the network unchanged.
 *
 * Extensibility rule: AST nodes are discriminated by open string tags
 * (`kind`, `type`). The engine resolves them through registries, so a new
 * mechanic adds a new tag + handler without touching these core types.
 */

export const SCHEMA_VERSION = 2 as const;

export { SUBTYPES } from './subtypes.js';
export * from './qualities.js';
export { CONDITIONAL_STATICS, COUNTED_FIELDS, COUNTER_LASTING, DOABLE, DURATIONS, LASTING_EFFECTS, STANDING_STATICS, type Duration } from './durations.js';
export { DID, HAPPENED_FILTER, HAPPENINGS, type Did, type HappeningKind } from './happenings.js';
export { isTokenFace, linkTokenArt, tokenArtFinder, tokenTextKey } from './token-art.js';
export { NODE_FIELDS, ONE_CARD_PARAMETERS, nodeFields, oneCardParameters, parameterUse, undeclaredFields, UNTIL_WORDS } from './node-fields.js';
import { qualitiesRead } from './qualities.js';
import type { HappeningKind } from './happenings.js';

export type Color = 'W' | 'U' | 'B' | 'R' | 'G';
export const COLORS: readonly Color[] = ['W', 'U', 'B', 'R', 'G'];

/** How much of a card the engine can run without players resolving it by hand. */
export type Automation = 'full' | 'partial' | 'manual';

/** Legality codes, stored only for formats where the card is not "not_legal". */
export type LegalityCode = 'l' | 'r' | 'b';

export interface CardDB {
  schema: typeof SCHEMA_VERSION;
  builtAt: string;
  source: { kind: 'scryfall-oracle-cards' | 'fixture'; updatedAt?: string };
  cards: CardDef[];
  /** Tokens and emblems, looked up by name when an effect creates one. */
  tokens: CardDef[];
}

/** Small sidecar file so clients can check for a new DB without downloading it. */
export interface CardDBMeta {
  schema: typeof SCHEMA_VERSION;
  builtAt: string;
  sourceUpdatedAt?: string;
  cardCount: number;
  tokenCount: number;
  bytes: number;
  sha256: string;
  coverage: Record<Automation, number>;
  /** DB file name next to the meta file, when it isn't cards.json.gz (for hosts that serve only some extensions). */
  file?: string;
  /**
   * What else the DB was built from: the date of Scryfall's file of printings (the other names cards go by), and a hash
   * of the compiler's and the schema's source. A build that finds all three unchanged takes the last DB as it is
   * (compiler/src/cli.ts, --reuse).
   */
  printingsUpdatedAt?: string;
  compiler?: string;
}

export interface CardDef {
  /** Scryfall oracle_id — stable across printings. */
  id: string;
  name: string;
  layout: string;
  cmc: number;
  colorIdentity: Color[];
  /** Always at least one face. Single-faced cards have exactly one. */
  faces: FaceDef[];
  legal: Record<string, LegalityCode>;
  gameChanger?: true;
  /** EDHREC popularity rank, handy for sorting search results. */
  rank?: number;
  /** Set code and rarity of the printing Scryfall chose as the default. */
  set: string;
  rarity: string;
  automation: Automation;
  /**
   * What playing the card once in the sandbox found wrong for certain: it dies as it arrives, the engine offers it and
   * then refuses it, it can't be cast at all. A card with any isn't fully automatic, however much of its text was read
   * (engine/scripts/lib/sandbox.ts).
   */
  issues?: string[];
  /**
   * Other names this card is printed under in English — a Universes Beyond or Secret Lair printing's own name
   * ("Seymour Guado" is Kinnan, Bonder Prodigy; "Godzilla, King of the Monsters" is Zilortha, Strength Incarnate).
   * A deck list may call the card by any of them; rules text and the game always use `name`.
   */
  aka?: AltName[];
  /** CR 717.1: of an Attraction, the numbers lit up on the printing Scryfall chose as the default. */
  lights?: number[];
}

/** A name a card is also printed under, with the printing that carries it. */
export interface AltName {
  /** The printed name ("A // B" for a card with two named faces). */
  name: string;
  /** That printing: set code (lower case) and collector number. */
  set: string;
  number: string;
  /** Its image, as a path relative to the Scryfall image CDN (see imageUrl()); a second path for a back face. */
  img?: string;
  backImg?: string;
  /** Who illustrated that printing. */
  artist?: string;
}

export interface FaceDef {
  name: string;
  manaCost: string;
  typeLine: string;
  supertypes: string[];
  types: string[];
  subtypes: string[];
  oracle: string;
  power?: string;
  toughness?: string;
  loyalty?: string;
  defense?: string;
  colors: Color[];
  keywords: KeywordInstance[];
  abilities: AbilityNode[];
  /** Oracle lines the compiler could not turn into AST; resolved manually in play. */
  unparsed: string[];
  /** Keyword lines the engine doesn't apply yet (the keywords are still listed); resolved manually in play. */
  manualKeywords?: string[];
  /** A token whose abilities speak of what made it (`{ ref: 'granter' }`): bound by the engine as it's made. */
  granter?: true;
  /** Image path relative to the Scryfall image CDN; see imageUrl(). */
  img?: string;
  /** Who illustrated the image: shown wherever the art is used without the rest of the card. */
  artist?: string;
}

/** A keyword ability as printed, e.g. { id: 'ward', cost: '{2}' } or { id: 'bushido', n: 1 }. */
export interface KeywordInstance {
  id: string;
  n?: number;
  cost?: string;
  /** Free-form parameter, e.g. the quality in "protection from red". */
  text?: string;
  /** The parameter parsed as an object description, e.g. "Enchant creature you control" (CR 702.5a). */
  filter?: ObjectFilter;
  /** "Enchant player" / "Enchant opponent" (CR 303.4: an Aura can be attached to a player). */
  player?: 'any' | 'opponent';
  /** What the keyword means, compiled from its definition in CR 702 (prowess → a triggered ability). */
  abilities?: AbilityNode[];
  /** Given to a card: "The flashback cost is equal to its mana cost." (Snapcaster Mage) — wherever its abilities say {0}. */
  costIsManaCost?: true | /** Sliver Gravemother: "encore {X}, where X is its mana value". */ 'generic';
  /** Aminatou, Veil Piercer: "… reduced by {4}". */
  costLess?: number;
  /** Protection granted by an Aura: "This effect doesn't remove this Aura." / "… doesn't remove Auras." (CR 702.16d) */
  keeps?: 'source' | 'auras' | /** Benevolent Blessing: "Auras and Equipment you control that are already attached to it". */ 'yours';
  /** `untargetable` (Shanna, Sisay's Legacy; Dense Foliage): only by spells, or only by abilities; only those "your
   * opponents control"; `filter`: only from such sources ("red spells or abilities from red sources"). */
  by?: 'spells' | 'abilities';
  opponents?: true;
  /** Bound by the engine as a quality keyword is granted: the player "you" means, and the object that granted it. */
  you?: string;
  grantedBy?: string;
  /** Protection given "from each of that creature's colors": which object's; the engine says which colors as it's given. */
  colorsOf?: Ref;
  /** Its abilities speak of the object that gives it (`{ ref: 'granter' }`): bound by the engine as it's given. */
  granter?: true;
  /** `ability`: a static ability that an effect gives (Mordenkainen's emblem), so it holds from what was given it. */
  holds?: true;
}

// ---------------------------------------------------------------------------
// Ability AST
// ---------------------------------------------------------------------------
//
// One oracle line compiles to one ability node, or to nothing (then players
// resolve it by hand). A line is never half-compiled: every node the compiler
// emits has an engine handler (see CORE_NODES below; both packages test it).

export interface AbilityBase {
  kind: string;
  /** The oracle line this ability was compiled from (reminder text removed). */
  text: string;
  /**
   * The object has this ability only while this holds: a Class level (CR 716.2a) or a leveler's
   * striation (CR 711.2a).
   */
  gate?: ConditionNode;
}

/**
 * What a spell or ability does when it resolves: the targets it needs, then its
 * instructions in the order written (CR 608.2c). Effects point at targets by index.
 */
export interface Program {
  /** CR 115.1: chosen as the spell is cast, the ability activated, or the trigger put on the stack. */
  targets?: TargetSpec[];
  effects: EffectNode[];
  /** CR 700.2: modal — the chosen modes' targets and effects are used, in printed order. */
  modes?: ModeChoice;
  /**
   * CR 601.2c: what it does instead when this holds as it's cast. "If this spell was kicked, exile target nonland
   * permanent instead." (Tear Asunder) has other targets, chosen knowing whether it's kicked or the gift promised.
   */
  variant?: { condition: ConditionNode; targets?: TargetSpec[]; effects: EffectNode[] };
}

export interface ModeChoice {
  min: number;
  max: number;
  options: ModeOption[];
  /** "If you control a commander as you cast this spell, you may choose both instead." */
  bonus?: { condition: ConditionNode; max: number; /** Pyrrhic Strike, teamwork: "choose both instead" — not "may". */ exact?: true };
  /** CR 700.2d: "You may choose the same mode more than once." */
  repeat?: true;
  /**
   * "Choose one that hasn't been chosen this turn —" ('turn'), "… that hasn't been chosen —" ('ever': while it's the
   * same object, CR 400.7): a mode this object's ability had chosen before can't be chosen again (CR 700.2a–b).
   */
  unchosen?: 'turn' | 'ever';
  /** CR 700.2i: "Choose up to five {P} worth of modes" — the most pawprints the chosen modes may add up to. */
  budget?: number;
  /** Of a triggered ability — Cult of Skaro: "choose one at random"; Typhoid Mary: only if this holds as it's put on the stack. */
  random?: true | ConditionNode;
  /** Of a triggered ability — Bumi: "choose up to X, where X is …", counted as it's put on the stack. */
  upTo?: AmountExpr;
  /** Shadrix Silverquill: "you may choose two" — or none, and nothing goes on the stack (CR 700.2b). */
  may?: true;
}

export interface ModeOption {
  text: string;
  targets?: TargetSpec[];
  effects: EffectNode[];
  /** The compiler couldn't read this mode: choosing it means players resolve the whole thing by hand. */
  manual?: true;
  /** CR 702.172a (spree) / 702.183a (tiered): the additional cost paid for choosing this mode. */
  cost?: string;
  /** CR 700.2i, 107.18: the pawprints ({P}) this mode counts toward its spell's budget. */
  weight?: number;
}

export interface ActivatedAbility extends AbilityBase, Program {
  /** "Activate only if this Class is level 1" (CR 716.2a). */
  activateIf?: ConditionNode;
  kind: 'activated';
  cost: Cost;
  /** True for mana abilities (CR 605): they don't use the stack. */
  mana?: true;
  /** Lair of the Hydra: "X can't be 0." — the least X it can be activated with. */
  xMin?: number;
  /** CR 602.5d: "Activate only as a sorcery." */
  /** 'instant': "Activate only as an instant" — for a mana ability, only with priority (Lion's Eye Diamond). */
  timing?: 'sorcery' | 'instant';
  /** "Activate only once each turn." */
  oncePerTurn?: true;
  /** CR 702.177a (exhaust): "Activate only once." */
  oncePerGame?: true;
  /** CR 702.193a (power-up): reduced by the permanent's mana cost if it entered this turn. */
  powerUp?: true;
  /**
   * "This ability costs {1} less to activate for each legendary creature you control" (channel lands), "… if you're
   * the monarch", "… during your turn": generic mana off its cost (CR 601.2f via CR 602.2b).
   */
  /** Throne of Eldraine: "Spend only mana of the chosen color to activate this ability" — its whole mana cost in that color. */
  payOnly?: 'chosen';
  /** Crypt Rats: "Spend only black mana on X." — the X paid in that color (CR 107.3). */
  xColor?: 'W' | 'U' | 'B' | 'R' | 'G';
  costReduction?: { amount: number; per?: AmountExpr; /** "… if you control a Wizard", "… during your turn". */ condition?: ConditionNode; /** Loreseeker's Stone: "costs {1} more". */ more?: true; /** Kami of Jealous Thirst: "costs {4}{B} less" — colored mana too. */ mana?: string };
  /** "Activate no more than twice each turn." */
  maxPerTurn?: number;
  /** CR 702.142a: a boast ability (Birgi's "boast twice" raises its limit). */
  boast?: true;
  /** CR 116.2c: not an ability that uses the stack, but an action that may be taken ("You may pay {W} to end this effect"). */
  special?: true;
  /** CR 602.2: "Any player may activate this ability." */
  anyPlayer?: true | 'opponents' | /** Merseine: "Only the controller of the enchanted creature may activate this ability." */ 'host_controller' | /** Personal Incarnation. */ 'owner';
  /** Where it can be activated from, when not the battlefield (cycling: the hand, CR 702.29a; commander ninjutsu: the command zone, CR 702.49d). */
  zone?: 'hand' | 'graveyard' | 'command' | 'exile';
}

export interface TriggeredAbility extends AbilityBase, Program {
  /** CR 603.2h: "Do this only once each turn." — it triggers only if its optional action wasn't taken this turn. */
  doOnce?: true;
  kind: 'triggered';
  trigger: TriggerNode;
  /** "This ability triggers only once each turn." */
  /** Nadu, Winged Wisdom: "This ability triggers only twice each turn." */
  maxPerTurn?: number;
  oncePerTurn?: true;
  /** CR 603.4: an intervening "if" — checked as it triggers and again as it resolves. */
  condition?: ConditionNode;
  /**
   * CR 113.6m: it triggers from this zone, not the battlefield ("return ~ from your graveyard to the battlefield");
   * "When you cast this spell" works on the stack (storm, CR 702.40a). 'command': eminence — from the command zone and the
   * battlefield both ("if Edgar is in the command zone or on the battlefield").
   */
  zone?: 'graveyard' | 'stack' | 'command' | 'exile';
  /** The compiler couldn't read its effect (a dungeon's room ability, CR 309.4c): it triggers, then is resolved by hand. */
  manual?: true;
}

export interface StaticAbility extends AbilityBase {
  kind: 'static';
  effect: EffectNode;
  /** CR 113.10: given to these permanents, each of which has it ('Equipped creature has "Other commanders you control get +2/+2"'). */
  holders?: Ref;
}

export interface SpellAbility extends AbilityBase, Program {
  kind: 'spell';
}

export type AbilityNode = ActivatedAbility | TriggeredAbility | StaticAbility | SpellAbility;

export interface Cost {
  /** Mana cost in oracle notation, e.g. "{2}{G}". */
  mana?: string;
  /** Skeleton Scavengers: "Pay {1} for each +1/+1 counter on this creature" — `mana`, that many times over, as it's activated. */
  manaTimes?: AmountExpr;
  tap?: true;
  untap?: true;
  /** CR 606.4: a loyalty ability's cost, e.g. +1 or -3. */
  loyalty?: number;
  /** CR 606.4 / 107.3: "−X" — X loyalty counters removed, the X announced as it's activated (with `loyalty: 0`). */
  loyaltyX?: -1 | 1;
  /** Non-mana costs, e.g. { type: 'sacrifice_self' } or { type: 'pay_life', amount: 2 }. */
  other?: EffectNode[];
  /**
   * CR 701.67a: "Waterbend {3}" — that much of the mana cost's generic mana may be paid by tapping untapped artifacts and
   * creatures you control instead (CR 701.67b: only the waterbend cost's).
   */
  waterbend?: number | 'X';
}

/** Open node: `type` selects the handler in the engine's registries. */
export interface EffectNode {
  type: string;
  [param: string]: unknown;
}

export interface TriggerNode {
  type: string;
  [param: string]: unknown;
}

/** A condition in an "if" clause (CR 603.4 intervening "if", or "If …, …" in effect text). */
export interface ConditionNode {
  type: string;
  [param: string]: unknown;
}

// --- Targets, filters and references ----------------------------------------

/** One instance of the word "target" (CR 115.3), possibly for several objects ("two target creatures"). */
export interface TargetSpec {
  /**
   * CR 115.4: "any target" means a creature, player, planeswalker or battle.
   * 'ability': an activated or triggered ability on the stack (CR 113.1c, 602.2a) — "counter target activated ability".
   */
  what: 'any' | 'player' | 'object' | 'ability' | 'opponents_choice';
  /** CR 601.2c, "target creature of an opponent's choice they control": what the opponent chooses, once they're named (`what`: 'opponents_choice'). */
  of?: TargetSpec;
  /** … only of what they control. */
  theirs?: true;
  /** Mogg Assassin: "and that opponent chooses": who controls that other target. */
  byControllerOf?: number;
  /** For abilities: which kinds ("target activated or triggered ability"). */
  abilities?: ('activated' | 'triggered' | /** Verdant Command (CR 606.1). */ 'loyalty')[];
  /** For abilities: what their source must be ("from an artifact source", CR 113.7). */
  source?: ObjectFilter;
  /** For abilities: spells that may be chosen too ("target activated ability, triggered ability, or noncreature spell"). */
  spells?: ObjectFilter;
  /** Bolt Bend: "target spell or ability with a single target" (CR 115.10). */
  singleTarget?: true;
  /** Siren Stormtamer: "target spell or ability that targets you or a creature you control" — what it targets. */
  targeting?: { you?: true; /** Outwit: "that targets a player" — any. */ anyPlayer?: true; filter?: ObjectFilter };
  /** For objects. */
  filter?: ObjectFilter;
  /** For players: "target opponent". */
  player?: 'opponent' | 'you';
  /** Bladegriff Prototype: "of that player's choice" — who chooses it (CR 601.2c); a triggered ability's targets are then all theirs. */
  chosenBy?: Ref;
  /** The Lord of Pain: "Whenever a player casts …, choose another target player" — not the player the trigger is about. */
  notTriggerPlayer?: true;
  /** Needle Drop: "any target that was dealt damage this turn" — a player too. */
  damagedThisTurn?: true;
  /**
   * A target player who meets a condition: Rix Maadi Guildmage "target player who lost life this turn"; Fire and Brimstone
   * "who attacked this turn"; Hope of Ghirapur "who was dealt combat damage by ~ this turn"; Keeper of the Flame "who has
   * more life than you do as you activate this ability" (`more`: their life, hand size, creatures or creature cards in their
   * graveyard against yours, by at least `by`; `fewer` reverses it). `asActivated`: checked only as it's put on the stack.
   */
  who?: {
    lostLife?: true;
    attacked?: true;
    combatDamagedBySource?: true;
    /** Crown of Doom: "target player other than this artifact's owner". */
    notOwner?: true;
    /** Wicked Akuba: "target player dealt damage by this creature this turn". */
    damagedBySource?: true;
    more?: { stat: 'life' | 'hand' | 'creatures' | 'lands' | 'graveyard_creatures'; by?: number; fewer?: true; /** Oath of Druids: than whoever the ability is about has, and not than you. */ than?: 'trigger_player' };
    asActivated?: true;
  };
  /** How many; 1 unless stated. */
  count?: number;
  /** "Exile X target creatures": as many as the X announced (CR 601.2b–c). `count` is then ignored. */
  countX?: true;
  /** Rot Hulk: "up to X target Zombie cards …, where X is the number of opponents you have" — counted as targets are chosen. */
  countAmount?: AmountExpr;
  /** Comet Storm: "then choose another target for each time this spell was kicked" — `count` plus the kicks. */
  plusKicks?: true;
  /** Primitive Justice: one for each time that additional cost was paid. */
  countPaid?: string;
  /** CR 115.6: "up to N" allows fewer, including zero. */
  upTo?: true;
  /** "one, two, or three targets": at least this many. */
  min?: number;
  /** "up to two target cards from a single graveyard": all of them with the same owner. */
  sameOwner?: true;
  /** Agadeem's Awakening: "any number of target creature cards that each have a different mana value". */
  distinctManaValues?: true;
  /** V.A.T.S.: "any number of target creatures with equal toughness". */
  equalToughness?: true;
  /** Flames of Rebirth: "any number of target creature cards with total mana value 6 or less" (X: the X announced). */
  maxTotalMV?: number | 'X';
  /** Behold the Sinister Six!: "up to six target creature cards with different names". */
  distinctNames?: true;
  /** Reunion of the House: "any number of target creature cards with total power 10 or less". */
  maxTotalPower?: number;
  /** Gilded Drake: "This ability still resolves if its target becomes illegal." (no CR 608.2b check). */
  stillResolves?: true;
  /** Run Away Together: "two target creatures controlled by different players". */
  differentControllers?: true;
  /** "Two target creatures controlled by the same player". */
  sameController?: true;
  /** Secret Tunnel: "two target creatures you control that share a creature type"; Shifting Loyalties: "… a card type". */
  shareCreatureType?: true;
  /** `permanent`: "that share a permanent type" (CR 110.4: kindred isn't one). */
  shareCardType?: true | 'permanent';
  /**
   * "For each opponent, exile up to one target creature that player controls": one target for each such player,
   * each controlled by (or, off the battlefield, owned by) a different one of them. `count` is ignored.
   */
  perPlayer?: 'opponents' | 'each';
  /** The printed phrase, for prompts ("target creature you control"). */
  text: string;
}

export type ZoneWord = 'battlefield' | 'stack' | 'graveyard' | 'hand' | 'library' | 'exile' | 'command' | 'ante' | 'outside';

/** Describes a set of objects. Relative words ("you", "another") are relative to the ability's source. */
export interface ObjectFilter {
  /** CR 115.2: permanents unless the text says otherwise. */
  zone?: ZoneWord;
  /** CR 700.6: historic — legendary, an artifact, or a Saga. */
  historic?: true;
  /** Desynchronization: "that's not historic". */
  notHistoric?: true;
  /** CR 700.9: modified — equipped, enchanted by an Aura its controller controls, or with a counter on it. */
  modified?: true;
  /** "with an even mana value" (CR 202.3). */
  /** 'chosen': the one of the two that was chosen ("of the chosen quality"). */
  manaValueParity?: 'even' | 'odd' | 'chosen';
  /** "a card with the same mana value as this card" (transmute, CR 702.53a). */
  sameManaValueAs?: 'self' | /** Thought Prison: "that shares a … mana value with the exiled card". */ Ref;
  /** Any one of these card types ("artifact or enchantment"); omitted = any. */
  types?: string[];
  /** All of these card types too ("artifact creature"). */
  allTypes?: string[];
  /** Any one of these subtypes. */
  subtypes?: string[];
  /** All of these subtypes too ("Eldrazi Spawn"). */
  allSubtypes?: string[];
  /** All of these supertypes. */
  supertypes?: string[];
  notTypes?: string[];
  notSubtypes?: string[];
  notSupertypes?: string[];
  /**
   * Its combat with the source: Knight of Dusk's "creature blocking this creature" ('blocking'), Goblin Snowman's "creature
   * it's blocking" ('blocked'), "creature blocking or blocked by this creature" ('either').
   */
  combatWithSource?: 'blocking' | 'blocked' | 'either';
  /**
   * Maelstrom Nexus: "The first spell you cast each turn" — a spell that's the first its controller cast this turn
   * (Wild-Magic Sorcerer: `fromZone` 'exile', the first they cast from exile).
   */
  firstCastThisTurn?: { fromZone?: 'exile' | 'hand' | 'graveyard'; /** Rain of Riches: "that mana from a Treasure was spent to cast". */ manaFrom?: { types?: string[]; subtypes?: string[] } };
  /** Patriarch's Bidding: "creature cards of a type chosen this way" (the types chosen as this resolves). */
  subtypesChosenThisWay?: true;
  /** Talion, the Kindly Lord: "a spell with mana value, power, or toughness equal to the chosen number" (the source's). */
  statIsChosenNumber?: true | /** Squall, Gunblade Duelist: "power or toughness equal to the chosen number", not its mana value. */ 'size';
  /** Drown in the Loch: "with mana value less than or equal to the number of cards in its controller's graveyard" — each object's own. */
  manaValueAtMostControllersGraveyard?: true;
  /** Any one of these colors. */
  colors?: Color[];
  notColors?: Color[];
  colorless?: true;
  multicolored?: true;
  /** Niv-Mizzet Reborn: "a card that's exactly those colors" — these and no others. */
  exactColors?: Color[];
  /** CR 105.2b: exactly one color. */
  monocolored?: true;
  /** 'enchanted': the player the source Aura is attached to ("creatures enchanted player controls"). */
  /** defending: the player the source is attacking ("target creature defending player controls", CR 506.2). */
  controller?: 'you' | 'opponent' | 'not_you' | 'enchanted' | 'defending' | /** Taunt: the player whose turn it is. */ 'active';
  owner?: 'you' | 'opponent';
  /** "another" / "other": not the source itself. */
  other?: true;
  tapped?: boolean;
  combat?: 'attacking' | 'blocking' | 'attacking_or_blocking';
  /** Alarum: "target nonattacking creature"; "nonblocking". */
  notCombat?: 'attacking' | 'blocking' | 'attacking_or_blocking';
  /** Fight to the Death: "blocked creatures"; "unblocked creatures" — attacking creatures, blocked or not (CR 509.1h). */
  blockedState?: 'blocked' | 'unblocked';
  /** CR 506.5: "attacking alone" — the only attacking creature. */
  attackingAlone?: true;
  /** Sting, the Glinting Dagger: "blocking or blocked by a Goblin or Orc" — a creature it blocks or that blocks it matches. */
  combatPartner?: ObjectFilter | { those: Ref };
  /** "creatures attacking you" — the player whose point of view this is (not their planeswalkers). */
  attackingYou?: true;
  /** Soul Snare: "attacking you or a planeswalker you control"; Roar of Resistance: "your opponents and/or planeswalkers they control" (false). */
  attackingYouOrYours?: boolean;
  /** Oviya: "Each creature that's attacking one of your opponents" — the player attacked is an opponent. */
  attackingOpponent?: true;
  /** Rampaging Geoderm. */
  attackingBattle?: true;
  /** Canal Courier: attacking another player than the source is. */
  attacksAnotherPlayer?: true;
  token?: boolean;
  /** "with flying" (any of). */
  keywords?: string[];
  /** "without flying". */
  notKeywords?: string[];
  power?: Compare;
  toughness?: Compare;
  manaValue?: Compare;
  /** CR 702.134a (mentor): power less than the source's. */
  powerBelowSource?: true;
  /** Bedrock Tortoise: "with toughness greater than its power". */
  /** "whose power and toughness aren't equal" */
  statsDiffer?: true;
  /** Seasinger: "whose controller controls an Island". */
  controllerControls?: ObjectFilter;
  /** Sheltering Prayers: whose controller controls at most so many of them; Hooded Horror: controls the most, or as many as whoever does. */
  controllerHas?: { filter: ObjectFilter; max?: number; most?: true };
  /** Any double-faced card or permanent (CR 712.1). */
  doubleFaced?: true;
  /** Attacking the same player, planeswalker or battle as the source. */
  attackingWithSource?: true;
  /** An attacking creature in the same band as the source (CR 702.22e). */
  bandedWithSource?: true;
  toughnessAbovePower?: true;
  /** Zaxara: "a spell with {X} in its mana cost" (false: "without {X} …"). */
  /** CR 708.2: "a face-down creature you control" (as it last existed, looking back). */
  faceDown?: boolean;
  xInCost?: boolean;
  /** Tundra Fumarole: "for each {S} spent to cast this spell" — mana from a snow source (CR 107.4h). */
  snow?: true;
  /** Bane's Contingency: "if that spell targets a commander you control" — a spell with such a target (as TargetSpec's). */
  targeting?: { filter?: ObjectFilter; /** Meddle: "has only one target". */ only?: true; you?: true; anyPlayer?: true };
  /** Charix: "Spells your opponents cast that target Charix" — the source itself. */
  isSource?: true;
  /** Moonsilver Key: "an artifact card with a mana ability" (false: "without mana abilities"). */
  manaAbility?: boolean;
  /** Selvala: "its power is greater than each other creature's power" — the greatest, not tied. */
  powerAboveOthers?: true;
  /** Kraven the Hunter: "with the greatest power among creatures that player controls". */
  greatestPowerTheirs?: true;
  /** Abandoned Sarcophagus: "… and it wasn't cycled": it isn't being discarded to cycle it. */
  cycled?: false;
  /** Vizier of Many Faces: "if ~ was embalmed": it is the token its own embalm ability makes. */
  embalmed?: boolean;
  /** The Darkness Crystal: "exiled with ~" — cards its abilities exiled (CR 607.2a). */
  /** `was`: Prowl's "a card exiled with Prowl", as it is played from there. */
  /** `last`: Ice Cauldron's "the last card exiled with this artifact". */
  exiledWithSource?: true | 'was' | 'last';
  /** Set by the engine: the same, of a permission that lasts a while (what it was exiled with, as that was). */
  exiledBy?: { id: string; zcc: number };
  /** Mutate: a creature with the same owner as the spell (CR 702.140a; set by the engine). */
  sameOwner?: true;
  /** Soldevi Sage: "Draw three cards, then discard one of them." — a card drawn as this effect resolved. */
  drawnThisWay?: true;
  /** Kutzil: "with power greater than its base power" (CR 208.4b: base power is set by layers 7a–7b). */
  powerAboveBase?: true;
  /** Jason Bright: "its power was different from its base power". */
  powerNotBase?: true;
  /** Palladia-Mors, the Ruiner: "if it hasn't dealt damage yet" (since it became this object). */
  dealtDamage?: boolean | 'combat';
  /** "tokens created with this enchantment" (CR 607.2). */
  createdWithSource?: true;
  /** CR 302.6: under its controller's control since their most recent turn began (Nettling Imp, Rocket Launcher). */
  heldSinceTurnBegan?: true;
  /** Symmetry Matrix: "with power equal to its toughness". */
  powerEqualsToughness?: true;
  /** Rapid Augmenter: "with base power 1" (CR 208.4b). */
  basePower?: number;
  baseToughness?: number;
  /** Jegantha: "more than one of the same mana symbol in its mana cost". */
  repeatedSymbol?: boolean;
  /** Zirda, Magewright's Stone: "with an activated ability", "… with {T} in its cost". */
  activatedAbility?: true | 'tap' | /** Ravager Wurm: "with an activated ability that isn't a mana ability". */ 'nonmana' | /** Tazri: "another activated ability". */ 'another';
  /** Yenna: "that doesn't have the same name as another permanent you control". */
  uniqueName?: true;
  /** Eye of Singularity: "with the same name as another permanent", whoever controls it. */
  sameNameAsAnother?: true;
  /** Pompous Gadabout: "that don't have a name" (CR 708.2). */
  nameless?: true;
  /** Ironclaw Curse: "with power equal to or greater than the enchanted creature's toughness". */
  powerAtLeastToughnessOfSource?: true;
  /** Rage Extractor: "with {H} in its mana cost". */
  phyrexianMana?: true;
  /** War Historian. */
  attackedBattleThisTurn?: true;
  /** Corrosion: "with mana value less than or equal to the number of rust counters on it". */
  manaValueAtMostCounters?: string;
  /** Cryptic Gateway: "that shares a creature type with each creature tapped this way" (bound, it asks for all of those filters: `allOf`). */
  sharesCreatureTypeWithTapped?: true;
  /** Ward of Bones: of a spell or a land about to be played, by a player who controls more of these than the source's controller does. */
  whoseHasMore?: ObjectFilter;
  /** Land Equilibrium: its controller has at least as many of these, before it, as you (CR 614.12). */
  whoseHasAsMany?: ObjectFilter;
  /** Tablet of the Guilds: the first (0) or the second (1) of the two colors chosen as the source entered. */
  chosenColorAt?: 0 | 1;
  allOf?: ObjectFilter[];
  /** Garland, Royal Kidnapper: "for as long as they're the monarch" — of a control effect's `while` (bound: `whileMonarch`, that player). */
  monarch?: Ref;
  whileMonarch?: string;
  /** Firkraag: "if that creature had to attack this combat" (CR 508.1d). */
  hadToAttack?: true;
  /** Maralen: "cards exiled with ~ this turn". */
  exiledThisTurn?: true;
  /** Hiveheart Shaman: "that doesn't share a land type with a land you control". */
  landTypeNotYours?: true;
  /** Rivals' Duel: of the target before it. */
  sharesNoCreatureTypeWith?: Ref;
  /** Tallowisp: "an Aura card with enchant creature". */
  enchants?: string;
  /** Twinning Glass: "the same name as a spell that was cast this turn". */
  castNameThisTurn?: true;
  /** Sharing a permanent type with that object, as it last was. */
  sharesPermanentTypeWith?: Ref;
  /** Battlegate Mimic: "a spell that's both red and white" — all of these colors. */
  allColors?: Color[];
  /** CR 702.112b, 702.171b. */
  renowned?: true;
  saddled?: true;
  /** CR 702.78a (conspire): "that each share a color with it" — the source. */
  sharesColorWithSource?: true | /** Konda's Banner: with what the source is attached to. */ 'attached';
  /** Attached to a permanent ("if this permanent is attached to a creature", reconfigure). */
  attached?: true;
  /** Winds of Rath: "creatures that aren't enchanted" (false); "that's enchanted" (true) — by an Aura (CR 303.4). */
  enchanted?: boolean;
  /** "equipped creatures you control" — an Equipment is attached to it. */
  equipped?: true;
  /** Kassandra, Eagle Bearer: "a creature you control with a legendary Equipment attached to it". */
  withAttached?: ObjectFilter;
  /** "all creatures target player controls": controlled by the player(s) this refers to (as an effect resolves). */
  controlledBy?: Ref;
  /** "all cards from target player's graveyard": owned by the player(s) this refers to (as an effect resolves). */
  ownedBy?: Ref;
  /** The player who owns it (ownedBy, bound as a target is checked). */
  ownerPlayer?: string;
  /** The player who controls it (controlledBy, bound as a target is checked). */
  controllerPlayer?: string;
  /** Edgewall Innkeeper: "a creature spell that has an Adventure" (CR 715). */
  hasAdventure?: true;
  /** Cut Down: "with total power and toughness 5 or less". */
  totalPT?: { op: 'le' | 'ge' | 'eq'; n: number | AmountExpr };
  /** Muraganda Petroglyphs: "creatures with no abilities" (CR 113). */
  noAbilities?: true;
  /** TL;DR: "if it has any abilities other than keywords" (CR 702). */
  otherThanKeywords?: true;
  /** Second City: "your second spell in a turn": how many you have cast this turn before it. */
  spellsBefore?: number;
  /** Chea: "any creature with 'Familiar' in its name". */
  nameHas?: string;
  /** Sovereigns of Lost Alara: "an Aura card that could enchant that creature" (CR 303.4). */
  couldEnchant?: Ref;
  /** Infectious Rage: "a creature … this Aura can enchant": something that this Aura or Equipment could be attached to. */
  hostFor?: Ref;
  /** "creatures that aren't of the chosen type" (Kindred Dominance). */
  notChosenType?: true;
  /** "Aura attached to it": attached to the source (self) or to what the source is attached to (attached). */
  attachedTo?: 'self' | 'attached' | 'affected';
  /** The object `attachedTo: 'affected'` stands for, bound as a static ability's amount is counted for it. */
  attachedToObject?: { id: string; zcc: number };
  /** Sage's Reverie: "each Aura you control that's attached to a creature". */
  attachedToType?: string;
  /** CR 903.3: a commander. */
  commander?: boolean;
  /** Shaile, Dean of Radiance: it entered the battlefield under your control this turn. */
  enteredUnderYou?: true;
  /** Prehistoric Pet: "creatures with greater power" — than the source (the attacking creature, as blocks are checked). */
  powerAboveSource?: true;
  /** "with a +1/+1 counter on it" — a counter of this kind ('any': "with a counter on it"); "with three or more …": that many. */
  counter?: string | { counter: string; min: number };
  /** Wave Goodbye: "without a +1/+1 counter on it" ('any': "without counters on it"). */
  notCounter?: string;
  /** "~ or another Ally you control": the source itself matches too, whatever else it is. */
  orSource?: true;
  /** "a card named Pir, Imaginative Rascal" */
  name?: string;
  /** Tiamat: "Dragon cards not named Tiamat". */
  notName?: string;
  /** Urza's Saga: "an artifact card with mana cost {0} or {1}" — its printed mana cost is one of these (CR 202.1). */
  manaCostIs?: string[];
  /** "creature that was dealt damage this turn" */
  damagedThisTurn?: true;
  /** Any one of these ("creature or Vehicle"). */
  anyOf?: ObjectFilter[];
  /** "… except for tokens you control": what's left out. */
  except?: ObjectFilter;
  /** Power Artifact: "enchanted artifact's activated abilities" — the permanent the source is attached to. */
  sourceAttachedTo?: true;
  /** "of the chosen type" / "of the chosen color": what was chosen as the source entered (CR 614.12). */
  chosenType?: true;
  chosenColor?: true;
  /** "with the chosen name": the name chosen as the source entered (CR 201.3). */
  chosenName?: true;
  /** CR 905.2b: "a name you noted for cards named ~", "a type you noted …", "the colors chosen as you drafted cards named ~". */
  draftNoted?: { named: string; what: 'name' | 'creature_type' | 'color' };
  /** "A card you exiled with cards named ~" before the game began. */
  setAside?: string;
  /** Path of Ancestry: "a creature spell that shares a creature type with your commander". */
  sharesTypeWithCommander?: true;
  /** "that shares a creature type with a creature you control", "that shares a color with a legendary creature you control". */
  sharesTypeWithAny?: ObjectFilter;
  sharesColorWithAny?: ObjectFilter;
  /** Spreading Plague: "that share a color with it". */
  sharesColorWith?: Ref;
  /** "each permanent not chosen this way": what `choose_among` didn't mark. */
  notPicked?: true;
  /** "a spell they don't own": owned by another player than the one who controls it. */
  notOwned?: true;
  /** "a creature … that dealt combat damage to you this turn". */
  combatDamagedYou?: true;
  /** "if mana from a Treasure was spent to cast it": enough of the mana spent on it was made by such a thing. */
  manaFrom?: { types?: string[]; subtypes?: string[]; isSource?: true; snow?: true; min?: number };
  /** "Equipment attached to a creature you control": attached to such a thing. */
  host?: ObjectFilter;
  /** Braids, Arisen Nightmare: "a permanent … that shares a card type with" what was sacrificed earlier this resolution. */
  sharesCardTypeWithSacrificed?: true;
  /** Reality Scramble: "a card that shares a card type with that permanent" — as it last existed (CR 608.2h). */
  sharesCardTypeWith?: Ref;
  /** Semblance Anvil: "that share a card type with the exiled card" — a card this object exiled (CR 607.2a). */
  sharesCardTypeWithExiled?: true;
  /** Shared Animosity: "that shares a creature type with it" (CR 205.3m) — it being this object. */
  sharesCreatureTypeWith?: Ref;
  /** Winnowing: "that don't share a creature type with the chosen creature they control" — those picked; `unlike` is set by the engine. */
  unlikeTheirPicked?: true;
  unlike?: { controller: string; types: string[] }[];
  /** Kid Loki: "that you've put one or more +1/+1 counters on this turn" (CR 122.6). */
  countersPutThisTurn?: string | /** La Forge: of any kind. */ true;
  /** Zimone's Hypothesis: "with power of the chosen quality" — odd or even. */
  powerParity?: 'chosen' | 'even' | 'odd';
  /** Boxing Ring: "a creature that fought this turn" (CR 701.14). */
  foughtThisTurn?: true;
  /** Obsidian Charmaw: a land "that could produce {C}" (CR 106.7). */
  producesType?: string;
  /** Endemic Plague: "that share a creature type with the sacrificed creature" — as it was sacrificed (CR 608.2h). */
  sharesCreatureTypeWithSacrificed?: true;
  /** Mirror Box: "with the same name as that creature" — the name it has (CR 201.2); `sameName` is set by the engine. */
  sameNameAs?: Ref;
  /** City in a Bottle: with one of these names (CR 206.3, 201.2). */
  namedAnyOf?: readonly string[];
  /** Minamo's Meddling: "with the same name as a card spliced onto that spell" (CR 702.47a). */
  splicedOnto?: Ref;
  /** Admiral Beckett Brass: controlled by a player who was dealt combat damage this turn by at least `min` of these. */
  controllerHitBy?: { filter?: ObjectFilter; min?: number };
  sameName?: string;
  /**
   * Radiance (Wojek Siren): "target creature and each other creature that shares a color with it" — that object, and each
   * that shares a color with it as the effect applies; `radiance` is set by the engine.
   */
  radianceOf?: Ref;
  radiance?: { id: string; colors: string[] };
  /** Tibalt's Trickery: "a nonland card with a different name than that spell" — `differentName` is set by the engine. */
  differentNameAs?: Ref;
  differentName?: string;
  /**
   * "each other attacking creature that shares a creature type with it": other than it, not other than the source (`other`).
   * A card that can't be among the objects its text speaks of never means itself (compiler: grammar/other.ts).
   */
  otherThan?: Ref;
  /** "enchanted creature" where a filter is asked for: what the source is attached to. */
  attachedToSource?: true;
  /** Set by the engine as an effect applies: the creature types `sharesCreatureTypeWith` stands for, and `otherThan`'s ids. */
  sharesCreatureTypes?: string[];
  notObject?: string | string[];
  /** "a creature dealt damage by ~ this turn" */
  damagedBySource?: true;
  /** "… dealt damage this turn by equipped creature", "… by a Spider you controlled": as it was when it dealt it. */
  damagedBy?: 'attached' | ObjectFilter;
  /** Vengeful Ancestor: "a goaded creature" (CR 701.15). */
  goaded?: true;
  /** Trailblazer's Torch: `combatWithSource` is about what the source is attached to ("each creature blocking it"). */
  combatWithAttached?: true;
  /** Brought Back: a card in a graveyard "that was put there from the battlefield this turn" (or from a library, or anywhere). */
  /** Cut Short: "planeswalker that was activated this turn" (CR 606). */
  activatedThisTurn?: true;
  /** Storrev, Devkarin Lich: "that wasn't put there this combat". */
  notPutThereThisCombat?: true;
  putThereThisTurn?: 'battlefield' | 'library' | 'anywhere' | /** Tato Farmer: "that was milled this turn" (CR 701.17a). */ 'milled' | /** Shadow of the Grave: "that you cycled or discarded this turn". */ 'discarded' | /** Banon: "from anywhere other than the battlefield". */ 'not_battlefield';
  /** Nelly Borca: "all suspected creatures" (true); "if it's not suspected" (false) (CR 701.60). */
  suspected?: boolean;
  /** Ferris Wheel: "that hasn't been phased out with this Attraction". */
  notPhasedBySource?: true;
  /** Aradesh, the Founder: "if it enlisted a creature this combat" (CR 702.154a). */
  enlisted?: true;
  /** Codie, Ravenous Codex: a copy of a prepare spell, cast (CR 722.3). */
  preparedSpell?: true;
  /** Mana Web: could produce any type of mana that this one could (CR 106.7). */
  producesLike?: Ref;
  /** Day of the Moon: with one of the names noted for the source; Long List of the Ents: of the creature type noted last. */
  noted?: 'name' | 'last';
  /** Relentless Assault: it was declared as an attacker this turn (as this object, CR 400.7). */
  attackedThisTurn?: true | /** "this combat" */ 'combat';
  /** Giant Turtle: "if it attacked during your last turn" — its controller's. */
  attackedLastTurn?: true;
  /** CR 509.1g–h: it blocked this turn (or this combat); it was blocked. */
  blockedThisTurn?: true | 'combat';
  gotBlockedThisTurn?: true | 'combat';
  /** "that blocked or was blocked by a Zombie this turn": by one that was such then (`WAS_FILTER`). */
  blockedWith?: ObjectFilter | { those: Ref };
  /** CR 702.143a: a card in exile that was foretold. */
  foretold?: boolean;
  /** CR 702.62b: in exile, with suspend and a time counter on it. */
  /** "transformed permanents" (CR 701.27f): a double-faced one with its back face up. */
  transformed?: true;
  /** Ertai's Trickery: a spell that was kicked (CR 702.33d). */
  kicked?: true;
  /** CR 700.2: a spell with modes to choose. */
  modal?: true;
  /** Rasputin Dreamweaver: "if ~ started the turn untapped". */
  beganTurnUntapped?: true;
  /** It is the top card of its owner's graveyard (Bösium Strip). */
  onTop?: true;
  /** No permanent of this type under the same control has a greater mana value (Juxtapose). */
  greatestManaValueTheirs?: string;
  /** It has an ability with this text (Musician). */
  abilityText?: string;
  /** It attacked, blocked or became blocked since its controller's last upkeep (Wiitigo). */
  foughtSinceUpkeep?: string[];
  /** With a sticker on it, or one of that kind (CR 123.4). */
  stickered?: true | 'name' | 'art' | 'ability' | 'power_toughness';
  /** The source has dealt damage to it this game (The Fallen). */
  hurtThisGame?: true;
  /** Tapped this turn to pay for an ability of the source (Vodalian War Machine). */
  tappedToPayFor?: true;
  /** Archangel of Strife: its controller chose this word as the source entered. */
  controllerSaid?: string;
  /** Become the Pilot: attacking its owner or a permanent its owner controls. */
  attackingOwner?: true;
  suspended?: true;
  /** Wildsear, Scouring Maw: "Enchantment spells you cast from your hand" — a spell cast from that zone. */
  castFromZone?: 'hand' | 'exile' | 'graveyard';
  /** Blastfire Bolt: "all Equipment attached to that creature" — attached to what the reference names (bound as it applies). */
  attachedToRef?: Ref;
  /** Witchbane Orb: "all Curses attached to you"; Curse of Thirst: "… attached to them" — attached to that player (bound to
   * `attachedToPlayerId` as it applies). */
  attachedToPlayerRef?: Ref;
  attachedToPlayerId?: string;
  /** Wash Away: "target spell that wasn't cast from its owner's hand" — a copy, or one cast from anywhere else. */
  notCastFromHand?: true;
  /** Within Range: "creatures attacking them" — that player (bound to `attackingPlayer` as it's counted); Ordruun Mentor:
   * "target creature that's attacking that player". */
  attackingPlayerRef?: Ref;
  attackingPlayer?: string;
  /** Domri, Anarch of Bolas: "Creature spells you cast" — not a copy of a spell (CR 707.10). */
  notCopy?: true;
  /** Errant, Street Artist: a spell "that wasn't cast" — a copy put on the stack (CR 707.10). */
  uncast?: true;
  /** Uphill Battle: "creatures played by your opponents". */
  wasCast?: boolean;
  /** Avenging Arrow: "that dealt damage this turn" */
  dealtDamageThisTurn?: true;
  /** Portent Tracker: a battle an opponent protects (CR 310.9). */
  protectedBy?: 'opponent' | 'you' | Ref;
  /** Getaway Car: "target creature that crewed it this turn"; Giant Beaver: "that saddled it" (CR 702.122b, 702.171c). */
  crewedSource?: true;
  /** Balthier and Fran: the other way round, a Vehicle crewed by the source this turn. */
  crewedBySource?: true;
  /** Exterminator Magmarch: what the spell or ability meant could be aimed at instead of its targets (CR 707.10d). */
  couldTarget?: Ref;
  /** Radiate, of `copy_spell`'s `eachOther`: players too. */
  orPlayer?: true;
  /** Evolving Door: how many colors it is. */
  colorCount?: { op: 'eq' | 'ge' | 'le'; n: AmountExpr | number };
  /** Evelyn, the Covetous: whose ability exiled it. */
  exiledByPlayer?: 'you';
  /** Weftwalking: it would be the first spell of whoever casts it this turn, which is theirs. */
  firstOnOwnTurn?: true;
  /** Season of the Witch: it could have been declared as an attacker this turn. */
  couldHaveAttacked?: true;
  /** Jandor's Ring: "the last card you drew this turn". */
  lastDrawnThisTurn?: true;
  /** Jabari's Influence. */
  attackedYouThisTurn?: true;
  /** The Best of Both Worlds: control of it was gained by this object's effect. */
  takenBySource?: true;
  /** Lullmage's Domination: its controller has at least so many cards in their graveyard. */
  controllerGraveyard?: number;
  /** Goblin Artisans: an ability from another of the same name as this object is aimed at it. */
  targetedByNamesake?: true;
  /** Kaust: "a creature you control that was turned face up this turn". */
  turnedUpThisTurn?: true;
  /** Steel Hellkite: its controller was dealt combat damage by the source this turn. */
  controllerHitBySource?: true;
  /** Oran-Rief: "each green creature that entered this turn" */
  enteredThisTurn?: boolean;
  /** Premature Burial: "that entered since your last turn ended". */
  enteredSinceYourLastTurn?: true;
  /** Cycle of Life: "you cast this turn"; Second Guess: "that's the second spell cast this turn" (CR 601.2i). */
  castThisTurn?: { by?: 'you'; nth?: number };
  /** Eriette of the Charmed Apple: "enchanted by an Aura you control". */
  enchantedByYou?: true;
  /** Spear of Heliod: "that dealt damage to you this turn" ('combat': "that dealt combat damage to you this turn"). */
  dealtDamageToYou?: true | 'combat';
  /** Giant Albatross: "that dealt damage to this creature this turn". */
  dealtDamageToSource?: true;
  /** Virtual Assistant: "a spell using teamwork" — cast with that cost paid (CR 601.2b). */
  paidCost?: string;
  /** Apple of Eden: "whenever you play a land or cast a spell this way" — one of the cards this resolution exiled; Havengul Lich:
   * "when you cast it this turn" — that card (bound to `among`, their ids, as the ability is made). */
  those?: true | Ref;
  among?: string[];
}

export interface Compare {
  /** `lt` / `gt`: Fell the Mighty's "power greater than target creature's power". */
  op: 'le' | 'ge' | 'eq' | 'lt' | 'gt';
  /**
   * 'X': the spell's X ("a creature card with mana value X or less", Chord of Calling); a counted amount when the text
   * says what X is ("where X is 2 plus the sacrificed creature's mana value", Eldritch Evolution) — worked out as it
   * resolves.
   */
  n: number | 'X' | AmountExpr;
}

/**
 * Who or what an effect acts on. Pronouns ("it", "that creature", "its controller")
 * are resolved by the compiler to one of these.
 */
export type Ref =
  /** The source of the ability: the permanent, or the spell itself. */
  | { ref: 'self' }
  /** A chosen target (object or player), by index into the program's targets. */
  | { ref: 'target'; index: number }
  /** The object a trigger event was about ("Whenever a creature you control dies, … it …"). */
  | { ref: 'trigger_object' }
  /** "the spell most recently cast this turn", in a filter only. */
  | { ref: 'last_spell' }
  /** Protective Sphere: the mana this ability was activated with (for `sharesColorWith`). */
  | { ref: 'ability_mana' }
  /** Miss Highwater: the artifacts and creatures a player who lost the game had controlled. */
  | { ref: 'left_with_them' }
  /** Yume: the player who spent mana to help cast the spell a trigger is about (assist, CR 702.132a). */
  | { ref: 'assistant' }
  /** The player a trigger event was about ("deals combat damage to a player, that player …"). */
  | { ref: 'trigger_player' }
  /** Willbreaker: "Whenever a creature an opponent controls becomes the target of …, gain control of that creature" — the
   * permanent that became a target (the trigger's object is the spell or ability). */
  | { ref: 'trigger_targeted' }
  /** Hydra Omnivore, Breeches: "each of those opponents" — every player the trigger event was about. */
  | { ref: 'trigger_players' }
  /** Mystic Barrier, Aminatou: "the nearest opponent in the chosen direction", "the player to your left" (CR 802.1a, 103.1). */
  | { ref: 'beside'; of: Ref; direction?: 'left' | 'right' }
  /** What the source Aura or Equipment is attached to. */
  | { ref: 'attached' }
  /** What is attached to that permanent, or was as it left ("each Aura you controlled that was attached to it"), as it was then. */
  | { ref: 'attachments_of'; of: Ref; filter: ObjectFilter }
  /** What that Equipment or Aura is attached to, or was as it left ("If that Equipment was attached to a creature, …"). */
  | { ref: 'host_of'; of: Ref }
  /** In an ability given to an object, or a token's: what gave it ("Return Toralf's Hammer to its owner's hand"). */
  | { ref: 'granter' }
  /** CR 702.95: soulbond's "each of those creatures" — the source and the creature it's paired with (none if unpaired). */
  | { ref: 'pair' }
  /** Joint Assault: the creature that one is paired with (none if unpaired). */
  | { ref: 'paired_with'; of: Ref }
  /** Coat of Arms: "… that shares at least one creature type with it" — each object a static effect applies to, in turn. */
  | { ref: 'affected' }
  /** Archfiend of Despair: "each opponent loses life equal to the life that player lost this turn" — each of them in turn. */
  /** The player who gave it (Hellish Rebuke: "the player who cast Hellish Rebuke"). */
  | { ref: 'caster' }
  /** Cogwork Tracker: "a player you noted for cards named ~". */
  | { ref: 'noted_players'; named: string }
  /** Suffocation: the controller of the last source like that to deal damage to you this turn. */
  | { ref: 'last_to_hurt'; filter?: ObjectFilter }
  | { ref: 'each_player' }
  /** Every object matching (CR 608.2h: determined as the effect is applied). */
  | { ref: 'all'; filter: ObjectFilter }
  | { ref: 'you' }
  /** `attacking`: only those attacking that player with a creature ("each opponent attacking that player"). */
  /** `except`: Kediss's "each other opponent" — not the player the trigger was about. */
  /** `lostLife`: Papalymo Totolymo's "each opponent who lost life this turn". */
  | { ref: 'players'; who: 'each' | 'opponents' | 'teammates'; /** Gollum: "dealt combat damage this game by a creature named …". */ hitByNamed?: string; /** Creeping Dread: "who discarded a card that shares a card type with the card you discarded". */ discardedLikeYou?: true; attacking?: Ref; except?: Ref; lostLife?: true; /** Desolation: "who tapped a land for mana this turn". */ tappedLandForMana?: true; controlsNone?: ObjectFilter; opponentsOf?: Ref; discardedNone?: true; /** Mog: "each player who discarded a card this way" — who took the offer. */ accepted?: true; /** Wheel of Misfortune: by the numbers chosen this way. */ chose?: 'highest' | 'not_lowest'; /** Feed the Infection: "each opponent who has three or more poison counters". */ poisonAtLeast?: number; /** Triskaidekaphobia: "each player with exactly 13 life". */ lifeIs?: number; /** Depopulate: "each player who controls a multicolored creature". */ controlsSome?: ObjectFilter; /** "each player who chose silence": in this resolution's vote. */ said?: string; /** Erestor: "who voted for a choice you voted for", "for a choice you didn't vote for" (false). */ votedAlike?: boolean; /** Goblin Assassin: "whose coin comes up tails". */ tails?: true; /** Chaos Dragon: "who had the highest result", of what was rolled this way. */ rolledHighest?: true; /** "starting with you": in turn order from there. */ from?: 'you'; /** "The player with the most life", "the lowest life total" (`least`): of those players, ties and all. */ mostLife?: true | 'least'; /** Gor Muldrak: "each player who controls the fewest creatures" (ties all count). */ controlsMost?: { filter: ObjectFilter; fewest?: true; /** Wild Mammoth: only one who has more than each other player does. */ alone?: true } }
  | { ref: 'controller_of'; of: Ref }
  /** Blightning, Bonfire of the Damned: "that player or that planeswalker's controller" — a target player, or the controller of a
   * target permanent. */
  | { ref: 'player_or_controller'; of: Ref }
  /** Raid Bombardment: "the player or planeswalker that creature is attacking" (a damage recipient). */
  | { ref: 'attacked_by'; of: Ref }
  | { ref: 'owner_of'; of: Ref }
  /** CR 607.2a: "the exiled card", "cards exiled with ~" — what this object's linked ability exiled. */
  | { ref: 'exiled_with' }
  /** Duplicant: "the last creature card exiled with it". */
  | { ref: 'last_exiled_with'; filter?: ObjectFilter }
  /** CR 702.55b: the creature this card haunts, from exile. */
  | { ref: 'haunted' }
  /** CR 303.4: "enchanted player" — the player an Aura is attached to. */
  | { ref: 'enchanted_player' }
  /** Souls of the Faultless: "attacking player" — the player whose turn it is, who attacked (CR 506.2). */
  | { ref: 'active_player' }
  /** Blightwing Bandit: "during each opponent's turn, … that player's library": whose turn it is. */
  | { ref: 'turn_player' }
  /** "the token", "those tokens": what the effect just created. */
  | { ref: 'created' }
  /** Spectacular Showdown: "each creature that had a double strike counter put on it this way" (`counter`: of that kind). */
  | { ref: 'countered_this_way'; counter?: string }
  /** "Return all creature cards from your graveyard to the battlefield. They gain haste …" — the permanents they became. */
  | { ref: 'moved_onto' }
  /** Shallow Grave: "the top creature card of your graveyard" — the last such card put there (CR 404.2). */
  | { ref: 'graveyard_top'; filter: ObjectFilter }
  /** CR 701.38: "each permanent with the most votes or tied for most votes". */
  | { ref: 'voted'; /** Trap the Trespassers: each with one or more votes. */ any?: true }
  /** "Target player sacrifices a creature. You gain life equal to that creature's toughness." — what this effect sacrificed. */
  | { ref: 'sacrificed_this_way' }
  /** Starfall Invocation: "a creature card put into your graveyard this way" — what this resolution put into a graveyard. */
  | { ref: 'graveyard_this_way' }
  /** Worlds Within Worlds: "all cards exiled this way" — still in exile. */
  | { ref: 'exiled_this_way' }
  /** Red Sun's Twilight: "for each artifact destroyed this way … a copy of it" — as each last was (only for a copy). */
  | { ref: 'destroyed_this_way' }
  /** Suppression Ray: "creatures tapped this way". */
  | { ref: 'tapped_this_way' }
  /** Aurelia's Fury: "each creature dealt damage this way", "players dealt damage this way". */
  | { ref: 'damaged_this_way' }
  /** Tablet of Discovery: "mill a card. You may play that card this turn." — the card this resolution milled. */
  | { ref: 'milled_this_way' }
  /** "Look at the top six cards … from among them … the rest": the cards of a library this resolution looked at or revealed, where they still are. */
  | { ref: 'looked_at' }
  /** "Destroy each permanent chosen this way": what `choose_among` marked, whoever chose it (filter `notPicked`: the rest). */
  | { ref: 'picked' } | /** Raging River: what is in the other piles. */ { ref: 'unpicked' }
  /** "If the copy is a permanent spell, it gains haste": the copies of spells just made. */
  | { ref: 'spell_copies' }
  /** The objects a spell or ability targets. */
  | { ref: 'targets_of'; of: Ref }
  /** "each creature card exiled this way": those of them that are like this. */
  | { ref: 'among'; of: Ref; filter: ObjectFilter }
  /** "target creature and all other creatures its controller controls with the same name": all of these, at once. */
  | { ref: 'together'; of: Ref[] }
  /** "a copy of the sacrificed creature": what was sacrificed to pay for this, or by it, as it was (only for a copy of it). */
  | { ref: 'sacrificed' }
  /** "If you cast a creature spell this way, it gains haste": the spells this resolution cast. */
  | { ref: 'cast_this_way' }
  /** "that card's mana value" after "discards a card" — only its characteristics as it was discarded (cost_lki). */
  | { ref: 'discarded_this_way' }
  /** CR 614.12: "the chosen player" — the player chosen as the source entered ("As ~ enters, choose a player"). */
  | { ref: 'chosen_player' }
  // Baleful Mastery: "an opponent draws a card" — the opponent this resolution chose (choose_opponent).
  | { ref: 'chosen_opponent' }
  /** Territorial Hellkite: "that this creature didn't attack during your last combat" — but the player it did attack then. */
  | { ref: 'attacked_last_combat' }
  /** "Put a +1/+1 counter on a creature you control. It gains …" — the object that effect chose. */
  | { ref: 'chosen_object' }
  /** Dauntless Bodyguard: "the chosen creature", which its source goes on knowing (a `choose_object` with `scope: 'source'`). */
  | { ref: 'chosen_permanent' }
  /** Trickbind: "that permanent" — the permanents whose abilities this resolution countered. */
  | { ref: 'countered_source' }
  /** CR 702.51c: "each creature that convoked this spell" — the creatures tapped to cast it (Lethal Scheme). */
  | { ref: 'convoked' }
  /** The card milled to pay for the ability (Charmed Pendant). */
  | { ref: 'paid_with' }
  /** CR 702.99a: "the encoded card" — in what a card with cipher gives the creature it's encoded on (named as it's given). */
  | { ref: 'encoded' };

/** A number, X as paid when casting, or a number the game counts (CR 107.3, CR 608.2h). */
export type Amount = number | 'X' | AmountExpr;

/**
 * A number counted as it's needed: "the number of creatures you control", "its power",
 * "for each card in your hand". `times` and `plus` scale it ("twice", "2 plus").
 * One-shot effects count once, as they resolve (CR 608.2h); static abilities count continuously.
 */
export type AmountExpr = (
  /** Permanents on the battlefield matching a filter (from the controller's point of view). */
  // Cavern-Hoard Dragon: `most` — the greatest number any one opponent controls.
  | { kind: 'count'; filter: ObjectFilter; most?: true; /** Investigator's Journal: "the greatest number of creatures a player controls" — you too. */ anyPlayer?: true }
  /** Maester Seymour, Lux Artillery: "the number of counters among creatures you control" — every counter on them. */
  | { kind: 'counters_among'; filter: ObjectFilter; /** Toph: only counters of this kind. */ counter?: string; /** Perrie: how many different kinds. */ kinds?: true }
  // Coalition Relic: "for each charge counter removed this way" — by this resolution's remove-counters effects.
  | { kind: 'counters_removed' }
  /** CR 702.179a: "your speed" (0 before you have any). */
  | { kind: 'speed' }
  /** CR 701.54: how many times the Ring has tempted you. */
  | { kind: 'ring_tempted' }
  /** CR 705.2: the coin flips won (`lost`: lost) as this resolves — Ral Zarek's "for each coin that comes up heads". */
  | { kind: 'flips_won'; lost?: true }
  /** Moraug: "for each time it has attacked this turn" (CR 508.1: each time it's declared as an attacker). */
  | { kind: 'attacks_this_turn'; of: Ref }
  /** Cards in hands, graveyards or libraries. */
  /** `player`: "in target opponent's hand" — that player's cards (`who` is then ignored). */
  /** `least`: the fewest any one of those players has (Shelldock Isle: "a library has twenty or fewer cards in it"). */
  | { kind: 'cards'; zone: 'hand' | 'graveyard' | 'library' | 'exile'; who: 'you' | 'opponents' | 'each'; filter?: ObjectFilter; player?: Ref; least?: true; /** "the player with the most cards in hand" */ most?: true }
  /** An object's power, toughness or mana value (last known if it left, CR 608.2h). */
  | { kind: 'stat'; stat: 'power' | 'toughness' | 'mana_value' | 'colors' | /** Omnath, Locus of All (CR 107.4). */ 'colored_symbols'; of: Ref; /** "Their total power". */ all?: true }
  /** Cemetery Prowler: "for each card type they share with cards exiled with this creature". */
  | { kind: 'types_in_common'; of: Ref; with: Ref }
  /** "the amount of mana spent to cast that spell" (CR 601.2h). */
  | { kind: 'mana_spent'; of: Ref; /** Bladecoil Serpent: only what was spent of these colors. */ colors?: Color[] }
  /** Ancient Imperiosaur: "for each creature that convoked it" (CR 702.51c). */
  | { kind: 'convoked'; of: Ref }
  /** Plumb the Forbidden: "for each creature sacrificed this way" — as the spell was cast. */
  | { kind: 'sacrificed_to_cast'; of: Ref }
  /** Multani: "for each land you control and each land card in your graveyard" — counts added together. */
  | { kind: 'sum'; parts: AmountExpr[] }
  /** CR 106.4: Omnath, Locus of Mana: "for each unspent green mana you have" (any color, if absent). */
  | { kind: 'unspent_mana'; color?: string }
  /** Mathemagics: 2ˣ. */
  | { kind: 'power_of_two'; amount: AmountExpr | 'X' }
  /** "A or B, whichever is greater" (Prophet of the Scarab). */
  | { kind: 'max'; parts: AmountExpr[] }
  /** `most`: Sorin, Grim Nemesis — "the highest life total among all players" (the greatest of theirs). */
  | { kind: 'life'; who: Ref; most?: true; /** Repay in Kind: "the lowest life total among all players". */ least?: true; /** "the difference between those players' life totals". */ spread?: true }
  | { kind: 'counters'; of: Ref; counter?: string }
  /** Players: "for each opponent". */
  /**
   * `lostLife`: "for each opponent who lost life this turn" (Teysa, Opulent Oligarch); Smuggler's Share: `drew`, "who drew
   * two or more cards this turn"; `landsEntered`, "who had two or more lands enter the battlefield under their control".
   */
  /** `drewThisWay`: Cut a Deal's "for each opponent who drew a card this way". */
  | { kind: 'players'; who: 'opponents' | 'each'; /** Garruk, Veiled Butcher: "who didn't discard two nonland cards this way". */ discardedFewer?: { n: number; filter: { notTypes: string[] } }; /** Azula: "who discarded a card this turn". */ discardedThisTurn?: true; /** Undercellar Sweep: who has the initiative. */ initiative?: true; /** Shai-Hulud: "who controlled a permanent destroyed this way". */ lostThisWay?: 'destroyed'; /** Sothera: "a player controls no creatures". */ controlsNone?: ObjectFilter; /** Anya: "whose life total is less than half their starting life total". */ underHalfStarting?: true; /** Pack Attack: being attacked (CR 508.1b). */ attackedNow?: true; poisonAtLeast?: number; /** Dealt combat damage this turn by the source or by one of these. */ combatDamagedBy?: ObjectFilter; /** With `controlsMore`: by at least this many. */ controlsMoreBy?: number; /** Rampant Frogantua: players who have lost the game. */ lostGame?: true; lostLife?: true; controlsSome?: ObjectFilter; drew?: number; landsEntered?: number; drewThisWay?: true; combatDamaged?: true; /** Gnoll War Band: "each opponent who was dealt damage this turn". */ damaged?: true; discardedNone?: true; handAtMost?: number; handAtLeast?: number; handMoreThanYou?: true; /** Whose opponents, if not yours (Belbe). */ opponentsOf?: Ref; controlsMore?: ObjectFilter; /** Voice of Many: "each opponent who controls fewer creatures than you". */ controlsFewer?: ObjectFilter }
  /** CR 700.5: devotion to one or more colors. */
  /** `manaColor`: Nykthos — "your devotion to that color", the color of the mana being added. */
  | { kind: 'devotion'; colors: Color[]; manaColor?: true }
  /** X as paid (CR 107.3m), when it needs scaling ("-X/-X"). */
  /** Shatterskull Smashing: "If X is 6 or more, … twice X … instead" (`doubledAtLeast`: 6). */
  | { kind: 'x'; doubledAtLeast?: number }
  /** "that much" / "that many": the amount of the event that triggered the ability. */
  // The Skullspore Nexus: "the total power of those creatures" (stat: the creatures that died together, as they last existed).
  | { kind: 'event'; /** Of the batch: its total power, or the greatest mana value among them. */ stat?: 'power' | 'mana_value' }
  /** CR 702.40a (storm): spells cast before that spell this turn. */
  // Thousand-Year Storm: only spells you cast, and only those that match.
  | { kind: 'cast_before'; of: Ref; filter?: ObjectFilter; yours?: true }
  /** CR 903.8: times you've cast your commander from the command zone this game. */
  /** Yidaro: cards of that name you've cycled this game. */
  | { kind: 'cycled_this_game'; name: string }
  | { kind: 'commander_casts'; /** Myth Unbound: this one's. */ of?: Ref; /** This player's, if not yours. */ who?: Ref }
  /** CR 702.33c (multikicker): how many times the spell was kicked. */
  | { kind: 'kicks' }
  /** Lethal Exploit: "for each modified creature you controlled as you cast this spell". */
  | { kind: 'controlled_at_cast'; filter: ObjectFilter }
  /** Case of the Burning Masks: how many sources like that dealt damage this turn; `to`: to these players. */
  | { kind: 'damage_sources'; filter?: ObjectFilter; to?: Ref }
  /** "for each time its replicate cost was paid" (CR 702.56a, 702.157a). */
  | { kind: 'paid_times'; cost: string }
  /** Embiggen: "for each supertype, card type, and subtype it has" (CR 205). */
  | { kind: 'type_words'; of: Ref }
  /** CR 700.8: the creatures in your party (up to one each of Cleric, Rogue, Warrior and Wizard). */
  | { kind: 'party' }
  /** CR 305.6 (domain): the number of basic land types among lands you control. */
  | { kind: 'domain'; /** Allied Strategies: "among lands they control" — that player's. */ player?: Ref }
  /** Delirium: the number of card types among cards in your graveyard. */
  // Tarmogoyf: `whose` — all graveyards, or the opponents'; yours without it.
  | { kind: 'card_types'; /** Korvold, Gleeful Glutton: "among permanents you've sacrificed this turn". */ sacrificedThisTurn?: true; /** … "permanent types" (CR 110.4). */ permanentTypes?: true; /** Polluted Cistern: "among those cards". */ of?: Ref; whose?: 'all' | 'opponents'; discardedThisWay?: true; /** Loot: among permanents like this. */ filter?: ObjectFilter }
  /** Hobgoblin Bandit Lord: "the number of Goblins that entered the battlefield under your control this turn". */
  | { kind: 'entered_this_turn'; filter: ObjectFilter }
  /** CR 706.2: "equal to the result" — the result of the die roll this resolution made. */
  | { kind: 'die_result'; /** "the other result": of two dice, not the one chosen. */ other?: true; /** How many of the results are even, odd, or this; how many different ones; the highest of them. */ each?: 'even' | 'odd' | 'different' | 'highest' | number }
  /** CR 701.38: "for each death vote" — votes for that option as this resolves. */
  | { kind: 'votes'; option?: string; /** Votes for this player, or for this object. */ of?: Ref }
  /** "for each nonland card revealed this way", "their total power": how many of those (or the total of a stat of them). */
  /** The cards this resolution has revealed, wherever they are now. */
  | { kind: 'revealed'; filter?: ObjectFilter; /** "the total mana value of all cards revealed this way"; the greatest, with `max`. */ stat?: 'power' | 'toughness' | 'mana_value'; max?: true }
  | { kind: 'count_of'; of: Ref; filter?: ObjectFilter; stat?: 'power' | 'toughness' | 'mana_value'; /** The greatest, not the total. */ max?: true }
  /** "the amount of mana from Treasures that was spent to cast it". */
  | { kind: 'mana_from'; of: Ref; filter: { types?: string[]; subtypes?: string[]; isSource?: true; /** "the amount of {S} spent to cast this spell" */ snow?: true } }
  /** Faeburrow Elder: "for each color among permanents you control". */
  | { kind: 'colors_among'; filter: ObjectFilter; /** First Family: "among permanents you control and spells you've cast this turn". */ castToo?: true }
  /** Valiant Changeling: "for each creature type among creatures you control" (CR 205.3m; changeling: all of them). */
  | { kind: 'creature_types_among'; filter: ObjectFilter; /** Tam: planeswalker types among planeswalkers. */ planeswalker?: true }
  /** Aetherflux Reservoir: "for each spell you've cast this turn". */
  /** Rug of Smothering: `player` — that player's spells ("each spell they've cast this turn"). */
  /** Hit the Mother Lode: N minus the discovered card's mana value (0 if none, or if it's N or more). */
  | { kind: 'discover_shortfall'; n: number }
  | { kind: 'source_damage_this_turn' }
  /** Change of Fortune: "for each card you've discarded this turn". */
  | { kind: 'discarded_this_turn'; /** Dream Salvage: "the number of cards target opponent discarded this turn". */ player?: Ref }
  /** All-Fates Scroll: "the number of differently named lands you control". */
  | { kind: 'distinct_names'; filter: ObjectFilter }
  /** Wernog, Rider's Chaplain: "the number of opponents who investigated this way" — who took an `opponents_may` offer. */
  | { kind: 'accepted_this_way' }
  /** Wheel of Misfortune: the highest of the numbers chosen in secret. */
  | { kind: 'highest_chosen' }
  /** "the number of times this creature has mutated". */
  | { kind: 'mutations'; of: Ref }
  /** CR 123.6e: "each unique vowel on that sticker" — the name sticker this resolution put on something. */
  | { kind: 'sticker_vowels' }
  /** Soul Burn: "the amount of {B} spent on X", as much of it as could have been. */
  | { kind: 'spent_on_x'; color: string }
  /**
   * How many stickers of a kind are on it, or on what's like `filter` (CR 123): those that begin with a letter, or have so
   * many; or how often a letter is in them (CR 123.6d), or their total power or toughness (CR 123.8a).
   */
  | { kind: 'stickers'; sticker?: string; of?: Ref; filter?: ObjectFilter; stat?: 'letter' | 'power' | 'toughness'; letter?: string; begins?: string; letters?: { op: 'ge' | 'le'; n: number } }
  | { kind: 'spells_cast_this_turn'; player?: Ref; /** Rootha: the greatest mana value among them. */ greatestMv?: true; /** Impending Flux. */ notFromHand?: true; /** Call Forth the Tempest: their total mana value (`other`: but this spell's). */ totalMv?: true; other?: true; filter?: ObjectFilter; /** Thrasta: "each other spell cast this turn" — by anyone. */ anyone?: true; /** Delightful Discovery: "each spell your opponents have cast this turn". */ opponents?: true }
  /** Rowdy Research: "for each creature that attacked this turn" — anyone's (`mine`: "you attacked with"). */
  | { kind: 'attackers_this_turn'; mine?: true }
  /** Eris, Roar of the Storm: "for each different mana value among instant and sorcery cards in your graveyard". */
  | { kind: 'distinct_mana_values'; filter: ObjectFilter }
  /** Embodiment of Agonies: "for each different mana cost among nonland cards in your graveyard" (CR 202.1). */
  | { kind: 'distinct_mana_costs'; filter: ObjectFilter }
  /** Golden Ratio: "for each different power among creatures you control" (on the battlefield). */
  | { kind: 'distinct_powers'; filter: ObjectFilter }
  /** Once Upon a Time: how many spells they have cast this game. */
  | { kind: 'spells_cast_this_game'; player?: Ref }
  /** Shadow of Mortality (CR 103.4). */
  | { kind: 'starting_life' }
  /** Ellywick Tumblestrum: "each differently named dungeon you've completed" (CR 309.7). */
  | { kind: 'dungeons_completed' }
  /** Littjara Kinseekers: "three or more creatures that share a creature type" — the most of them with one type in common. */
  | { kind: 'most_sharing_type'; filter: ObjectFilter }
  /** Fists of Flame: "for each card you've drawn this turn" */
  | /** The Celestial Toymaker: the spells and abilities that had players guess, or part cards or permanents into piles, this turn. */ { kind: 'grouped_this_turn' } | /** Whtz, the Bibliophile: the cards in your starting deck. */ { kind: 'starting_deck' } | /** Volo: the creature types noted for that. */ { kind: 'noted_types'; of: Ref }
  | { kind: 'drawn_this_turn'; who?: 'opponents'; /** Thought Sponge: the most any one of them drew. */ max?: true }
  /** Bronze Cudgels: "the number of times this ability has resolved this turn" (this time included). */
  | { kind: 'ability_resolutions' }
  /** Kathril: "for each counter put on a creature this way". */
  | { kind: 'counters_put_this_way' }
  /** Iridescent Hornbeetle: counters you put this turn on permanents you controlled (CR 122.6). */
  | { kind: 'counters_you_put'; counter: string; filter?: ObjectFilter }
  /** Izzet Generatorium: the {E} you've paid or lost this turn (CR 107.14). */
  | { kind: 'energy_spent_this_turn' }
  /** Ancient Excavation: "for each card drawn this way" — what this resolution drew for you. */
  /** The cards this resolution made anyone draw (Communal Brewing: each other player who drew; Laquatus's Creativity). */
  | { kind: 'drawn_this_way' }
  /** Swift Silence: "for each spell countered this way". */
  | { kind: 'countered_this_way' }
  /** CR 702.82b: "for each creature it devoured" — as its source entered. */
  | { kind: 'devoured'; /** Voracious Dragon: "the number of Goblins it devoured". */ subtype?: string }
  /** Myr Battlesphere: "you may tap X untapped Myr you control" — how many were tapped. */
  | { kind: 'tapped_this_way' }
  /** "the number of cards discarded this way"; `max`: "the greatest number of cards a player discarded this way" (Windfall). */
  | { kind: 'discarded_this_way'; max?: true; filter?: ObjectFilter; /** Fanatic of the Harrowing: "If you discarded a card this way" — yours only. */ mine?: true }
  /** "for each creature destroyed this way", "the number of cards exiled this way": what this resolution moved (CR 608.2h). */
  // Combustible Gearhulk: `stat` — "the total mana value of those cards" rather than how many.
  | { kind: 'moved_this_way'; how: 'destroyed' | 'exiled' | 'sacrificed' | 'milled' | 'graveyard' | 'returned' | 'discarded' | 'library' | /** Chrome Courier: "put … into your hand this way" — from anywhere but the battlefield. */ 'hand' | /** Kynaios and Tiro of Meletis: "each opponent who didn't". */ 'battlefield'; /** What it is where it went: "a nonblack card", "returned to your hand". */ filter?: ObjectFilter; /** With `stat`: the greatest, not the total. */ max?: true; types?: string[]; notTypes?: string[]; subtypes?: string[]; other?: true; token?: boolean; stat?: 'mana_value' | 'power' | 'toughness'; yours?: true; /** Deadly Tempest: what that player controlled. */ controlledBy?: Ref; /** Warp World: "that many cards" — what that player owns, tokens too. */ ownedBy?: Ref }
  /** "You gain life equal to the damage dealt this way": what this resolution's damage effects dealt. */
  | { kind: 'damage_this_way' }
  /** CR 120.10: "the amount of excess damage dealt to that creature this way". */
  | { kind: 'excess_this_way' }
  /**
   * A question asked of the turn's history (happenings.ts): "for each creature that died this turn", "the number of
   * permanents you sacrificed this turn", "the number of cards put into their graveyard from anywhere this turn".
   * `card`: cards, as printed, and no tokens. `of`: the player "you" and "an opponent" are told from, in the filter.
   */
  | { kind: 'happened'; what: HappeningKind; /** Dimir Strandcatcher: "from anywhere other than the battlefield". */ notFrom?: ZoneWord; filter?: ObjectFilter; card?: true; of?: Ref; lastTurn?: true; /** To this object, not any. */ on?: Ref; /** `counters_put`: of this kind. */ counter?: string; /** Where the cards came from: "from your hand or library". */ from?: string[] }
  /** "the greatest power among creatures you control", "the greatest mana value among cards in your graveyard" (0 if none). */
  | { kind: 'greatest'; stat: 'power' | 'toughness' | 'mana_value'; filter: ObjectFilter; /** Porphyry Nodes: "the least power". */ least?: true }
  /** CR 702.23a (rampage): "for each creature blocking it beyond the first" — creatures blocking it, less `beyond`. */
  | { kind: 'blockers'; of: Ref; beyond?: number }
  /** "the total life lost this way" (extort, CR 702.101a). */
  | { kind: 'life_lost' }
  /**
   * This turn's life totals: Haliya's "you've gained 3 or more life this turn" (gained, the default); Neheb's "1 life your
   * opponents have lost this turn" (lost, summed); Spinerock Knoll's "an opponent was dealt 7 or more damage this turn"
   * (damage, the most any one opponent was dealt).
   */
  | { kind: 'life_this_turn'; who: 'you' | 'opponents' | 'an_opponent' | 'a_player'; stat?: 'gained' | 'lost' | 'damage' | 'noncombat_damage'; player?: Ref }
  /** "for each opponent you attacked with a creature this combat" (melee, CR 702.121a). */
  | { kind: 'opponents_attacked'; thisTurn?: true }
  /** Tangled Colony: "the amount of damage dealt to it this turn"; `byOthersNamed`: "by other sources named ~"; `most`: "the greatest amount of damage dealt by a source to a permanent or player". */
  | { kind: 'damage_taken'; of?: Ref; /** Reverse Polarity: dealt to you by sources like this. */ filter?: ObjectFilter; byOthersNamed?: true; most?: true; /** Grothama: "dealt to it this turn by sources they controlled". */ sourcesOf?: Ref }
  /** "the number of unlocked doors among Rooms you control" (CR 709.5). */
  | { kind: 'unlocked_doors'; /** Promising Stairs: their different names. */ names?: true }
  /** Odric, Blood-Cursed: how many of these keywords are found among them. */
  | { kind: 'keywords_among'; filter: ObjectFilter; keywords: string[] }
  /** Niv-Mizzet, Guildpact: "the number of different color pairs among permanents you control that are exactly two colors". */
  | { kind: 'color_pairs_among'; filter: ObjectFilter }
  /** "for each color of mana spent to cast it" (sunburst, converge, CR 702.44a). */
  | { kind: 'colors_spent' }
  /** Of the mana an ability was activated with: how much of it such things made (`filter`), or how many colors of it there were. */
  | { kind: 'ability_mana'; stat?: 'colors'; filter?: { types?: string[]; subtypes?: string[]; basic?: true } }
  /** Sengir, the Dark Baron: "that player's life total as the turn began" (the one the trigger is about). */
  | { kind: 'life_as_turn_began' }
  /** CR 701.52a: "the number of Attractions you've visited this turn". */
  | { kind: 'attractions_visited' }
  /** "The highest number you noted for cards named ~" as you drafted them. */
  | { kind: 'highest_noted'; named: string }
  /** CR 706.8c: the nth result stored on it, or (without `n`) how many there are of the value there are most of. */
  | { kind: 'stored_results'; n?: number }
  /** Urgent Necropsy: what the spell targets, as it is cast. */
  | { kind: 'targets_mana_value' }
  /** Snowblind: as much toughness as power, but never the last of it (for the toughness of a `continuous` effect). */
  | { kind: 'down_to_one' }
  /** Balduvian Fallen: the mana of these colors that a cumulative upkeep was paid with (to a trigger about that). */
  | { kind: 'upkeep_mana'; colors: readonly Color[] }
  /** Riku of Many Paths: "the number of times you chose a mode for that spell" (CR 700.2). */
  | { kind: 'modes_chosen'; of?: Ref }
  /** Mindstorm Crown: how many cards you had in hand at the beginning of this turn. */
  | { kind: 'hand_as_turn_began' }
  /** Avatar Aang: how many of waterbending, earthbending, firebending and airbending you've done this turn (CR 701.65b, 701.66b, 701.67c, 702.189b). */
  | { kind: 'bends_this_turn' }
  /** Power Surge: "the number of untapped lands they controlled at the beginning of this turn". */
  | { kind: 'untapped_lands_as_turn_began' }
  /** Overclocked Electromancer: the excess damage this was dealt this turn (CR 120.10). */
  | { kind: 'excess_this_turn'; of: Ref }
  /** Vault 21: how many of these have the same mana value as another of them. */
  | { kind: 'sharing_mana_value'; of: Ref }
  | { kind: 'regenerated_this_turn'; of: Ref }
  /** Captain Benjamin Sisko: "each dilemma you've faced this turn". */
  | { kind: 'dilemmas_faced' }
  /** "the sacrificed creature's power", "the discarded card's mana value" — as it was when the cost was paid. */
  | { kind: 'total_power'; filter: ObjectFilter; stat?: 'mana_value' | 'toughness' }
  | { kind: 'commander_colors' }
  | { kind: 'cost_lki'; cost: 'sacrificed' | 'discarded' | 'exiled' | 'tapped' | 'revealed' | /** Scarlet Spider: "the mana value of the returned creature". */ 'returned'; stat: 'power' | 'toughness' | 'mana_value' | /** Baba Lysaga: how many card types there were among them. */ 'types' }
  /** `half`: "half X, rounded down", "half their life, rounded up" — the count is halved, then scaled (times, plus). */
) & { times?: number; plus?: number; half?: 'up' | 'down'; /** "a third of their life, rounded up" — `half` divides by this instead. */ divisor?: number; /** Valiant Changeling: "This effect can't reduce the amount of mana this spell costs by more than {5}." */ atMost?: number };

/**
 * Rules-meaningful restrictions and requirements carried by continuous effects.
 * Kept as flags so combat and casting can check them cheaply.
 */
export const RULE_FLAGS = [
  // Bender's Waterskin: "Untap this artifact during each other player's untap step."
  'untap_during_others',
  'cant_attack',
  'cant_block',
  /** CR 506.5: "can't attack alone", "can't block alone". */
  'cant_attack_alone',
  /** Errantry, Master of Cruelties: "can only attack alone" (CR 506.5). */
  'attacks_only_alone',
  /** Loot, the Anomaly: a negative power is assigned as though it were positive. */
  'negative_power_assigned',
  /** Knight of the Holy Nimbus: "If this creature would be destroyed, regenerate it." */
  'regenerates',
  'cant_block_alone',
  'cant_be_blocked',
  'attacks_each_combat',
  'attacks_untapped',
  'damage_stays',
  'divides_freely',
  'may_hit_a_creature',
  'cant_be_beamed_up',
  /** CR 509.1c: "blocks each combat if able". */
  'blocks_each_combat',
  /** CR 510.1c: "You may have ~ assign its combat damage as though it weren't blocked." */
  'assign_as_unblocked',
  'cant_be_countered',
  /** Banefire: "the damage can't be prevented" — the spell's own damage, while it's on the stack (CR 615.12). */
  'damage_unpreventable',
  /** Ancient Adamantoise: "Damage isn't removed from this creature during cleanup steps." (CR 514.2) */
  'damage_not_removed',
  // Airtight Alibi: "can't become suspected" (CR 701.60).
  'cant_be_suspected',
  /** Sanctum Lurker (CR 704.5i). */
  'stays_without_loyalty',
  'doesnt_untap',
  /** "can attack as though it didn't have defender" (CR 702.3b). */
  'can_attack_with_defender',
  /** "its activated abilities can't be activated" (CR 602.5). */
  'cant_activate',
  /** "… can't be activated unless they're mana abilities" (CR 602.5). */
  'cant_activate_nonmana',
  /** Katabatic Winds: "their activated abilities with {T} in their costs can't be activated" (CR 602.5). */
  'cant_activate_tap',
  // "… can't … crew Vehicles" (Bound in Gold).
  'cant_crew',
  /** Viashino Bey: "If this creature attacks, all creatures you control attack if able." Ekundu Cyclops: it goes with any of them. */
  'all_attack_with',
  'attacks_with_any',
  // "… assign their combat damage this turn as though they weren't blocked": no choice, unlike `assign_as_unblocked` (Outmaneuver).
  'assigns_as_unblocked',
  /** CR 502.3: "You may choose not to untap ~ during your untap step." */
  'may_not_untap',
  /** CR 510.1a: Doran — "assigns combat damage equal to its toughness rather than its power". */
  'damage_by_toughness',
  /** Narod, the Beige Flower: "Each creature assigns combat damage equal to its mana value rather than its power." */
  'damage_by_mana_value',
  /** Port Razer: "can't attack a player it has already attacked this turn" (CR 508.1c). */
  'cant_attack_same_player',
  /** Teferi, Master of Time: "You may activate loyalty abilities of Teferi on any player's turn any time you could cast an
   * instant." (CR 606.3: an effect may change when.) */
  'loyalty_instant',
  /** Pilot tokens: "This token saddles Mounts and crews Vehicles as though its power were 2 greater." (CR 702.122a, 702.171a) */
  'crews_plus_2',
  'crews_tripled',
  /** Ogre Enforcer. */
  'lethal_by_one_source',
  /** Magnetic Web: attacks if another with this does. */
  'attacks_with_its_like',
  /** Guardian Beast: other players can't gain control of it; no new Aura, and those there stay. */
  'cant_be_gained',
  'cant_become_enchanted',
  /** Giant Ox, Interface Ace, Tapestry Warden: by its toughness rather than its power (CR 702.122a, 702.171a, 702.184a). */
  'crews_by_toughness',
  'saddles_by_toughness',
  'stations_by_toughness',
  /** Incinerate: "A creature dealt damage this way can't be regenerated this turn." (CR 701.19c) */
  'cant_be_regenerated',
  /** Ophidian: "this creature assigns no combat damage this turn" (CR 510.1). */
  'assigns_no_combat_damage',
  /** Melira's Keepers: "This creature can't have counters put on it."; Melira: "… -1/-1 counters …"; Blightbeetle: "… +1/+1 …". */
  'no_counters', 'no_minus_counters', 'no_plus_counters',
  /** Bound by Moonsilver: "Enchanted creature can't … transform." (CR 701.27) */
  'cant_transform',
  /** Karlov Watchdog: "Permanents your opponents control can't be turned face up during your turn." (CR 708.7) */
  'cant_turn_face_up',
  /** Alexios: "Alexios … can't be sacrificed" (CR 701.21a). */
  'cant_be_sacrificed',
  // Frozen in Ice: "can't become untapped", by anything (CR 701.26b).
  'cant_become_untapped',
  /** Undiscovered Paradise: "as you untap your permanents, return this land to its owner's hand". */
  'returns_as_you_untap',
  /** Dr. McCoy, Surly Surgeon: destroying it takes its +1/+1 counters and heals it instead (CR 614.1a). */
  'counters_heal',
  /** Wolverine, Fierce Fighter: "that damage is dealt, but all other damage already dealt to him is healed". */
  'heals_as_damaged',
  // Masako the Humorless: "can block as though they were untapped".
  'block_while_tapped',
  /** Pramikon's kin: "This planeswalker can't be attacked." (CR 508.1b) */
  'cant_be_attacked',
  /** "This spell can't be copied." (CR 707.10) */
  'cant_be_copied',
  /** Urza, Planeswalker: "You may activate the loyalty abilities of ~ twice each turn rather than only once." (CR 606.3) */
  /** Instill Energy: "can attack as though it had haste" (CR 508.1a). */
  'attacks_as_haste',
  /** Zilortha: "Lethal damage dealt to creatures you control is determined by their power rather than their toughness." (CR 704.5g) */
  'lethal_by_power',
  'loyalty_twice',
  /** Comet, Stellar Pup: "you may activate ~'s loyalty ability" one more time this turn, for each time it is given. */
  'loyalty_again',
  /** Lwaxana Troi: "if a triggered ability of that creature triggers, that ability triggers an additional time". */
  'triggers_again',
  /** Consecrate Land: "can't be enchanted by other Auras" (CR 303.4c); Goblin Brawler: "can't be equipped" (CR 301.5c). */
  'cant_be_enchanted',
  'cant_be_equipped',
  /** Spatial Binding: "can't phase out" (CR 702.26b). */
  'cant_phase_out',
] as const;
export type RuleFlag = (typeof RULE_FLAGS)[number];

// --- Core node shapes ---------------------------------------------------------

export interface AddManaEffect extends EffectNode {
  /** Brigid, Doun's Mind: "Add X {G} or X {W}" — all of one of the options (not a mix, as with "{B} or {G} for each"). */
  allOne?: true;
  type: 'add_mana';
  /** Mirari's Wake: "one mana of any type that land produced". */
  produced?: true;
  /** "When that mana is spent to cast a creature spell …, scry 1." — a `mana_spent` triggered ability. */
  abilities?: AbilityNode[];
  /**
   * Alternatives the player picks from; each is a list of symbols, e.g. [["R"],["G"]] or [["C","C"]].
   * "chosen" stands for the color chosen as the source entered ("one mana of the chosen color").
   */
  options?: string[][];
  /** "Add N mana of any one color" style. */
  anyColor?: number;
  /** CR 903.4: "any color in your commander's color identity" — only those colors. */
  identity?: true;
  /** CR 106.7: "any color that a land an opponent controls could produce" / "any type that a land you control could produce". */
  couldProduce?: 'opponents' | 'you' | 'sacrificed';
  /** Gond Gate: only lands like these ("a Gate you control could produce"). */
  couldProduceFilter?: ObjectFilter;
  /** With couldProduce: "any type" — colorless too. */
  anyType?: true;
  /** Mox Amber: "any color among legendary creatures and planeswalkers you control"; with `eachColor`, Bloom Tender's "For each color among permanents you control, add one mana of that color". */
  colorsAmong?: ObjectFilter;
  /** Paliano, the High City: "any color chosen as you drafted cards named ~". */
  named?: string;
  eachColor?: true;
  /** Chrome Mox: "one mana of any of the exiled card's colors" — cards exiled with the source (CR 607.2a). */
  exiledColors?: true;
  /** CR 106.6: "Spend this mana only to …" — what the mana can pay for. */
spend?: ManaSpend;
  /** Arena of Glory: "If any of that mana is spent on a creature spell, it gains haste until end of turn." (`eot`; for good without it) */
  spentHaste?: { filter: ObjectFilter; eot?: true };
  /** Boseiju: "If that mana is spent on an instant or sorcery spell, that spell can't be countered."; Biophagus: "… that creature enters with an
   * additional +1/+1 counter on it." (`counters`: how many). */
  spentRider?: { filter: ObjectFilter; uncounterable?: true; counters?: number; /** Domri, Chaos Bringer: "it gains riot". */ keywords?: KeywordInstance[] };
  /** Opal Palace: "If you spend this mana to cast your commander, it enters with a number of additional +1/+1 counters on it equal to the number of times it's been cast from the command zone this game." */
  spentCommanderCounters?: true;
  /** "Until end of turn, you don't lose this mana as steps and phases end." (CR 500.5); firebending's "until end of combat". */
  keep?: 'end_of_turn' | 'end_of_combat';
  /** "Add {G} for each Elf you control", "an amount of {G} equal to ~'s power": the option this many times. */
  times?: Amount;
  /**
   * Selvala: "Add X mana in any combination of colors, where X is the greatest power among creatures you control." — N mana,
   * each of any of `colors`. As a mana ability it's told the mix up front ("GGU"); on the stack, each mana is chosen in turn.
   */
  combination?: { amount: Amount; colors: string[]; /** Omnath, Locus of All: "of its colors". */ of?: Ref };
}

/** CR 106.6: what restricted mana can be spent on. */
export interface ManaSpend {
  /** Casting spells that match ("to cast creature spells"); {} for any spell. */
  spells?: ObjectFilter;
  /** Activating abilities of sources that match ("or activate abilities of artifacts"); {} for any. */
  abilities?: ObjectFilter;
  /** Special actions it can pay for: "unlock doors" (CR 709.5e), "turn a permanent face up" (CR 702.37e). */
  special?: ('unlock' | 'face_up' | 'foretell')[];
  /** Rosheen Meanderer: "costs that contain {X}"; Elfhame Druid: "kicked spells"; "equip abilities", "power-up abilities", "a disturb cost", "face-down spells". */
  marked?: ('x' | /** "… or pay a cost that contains {C}". */ 'C' | 'kicked' | 'equip' | 'power_up' | 'face_down' | 'disturb' | 'class_level')[];
  /** Cavern of Souls: "…, and that spell can't be countered." */
  uncounterable?: true;
  /** Powerstone: "This mana can't be spent to cast a nonartifact spell." — costs that are neither spells nor abilities too. */
  other?: true;
  /** Jegantha: "This mana can't be spent to pay generic mana costs." — anything, but only its colored and colorless mana symbols. */
  colored?: true;
}

/**
 * Which damage a static ability is about (CR 615.1a, 614.1a, 614.1b): dealt by which sources, to whom, in combat or
 * not. Every part given has to fit; a part left out fits anything. With neither `players` nor `objects` any recipient
 * fits; with either, only a recipient the one for its kind names. Read from the point of view of the permanent with
 * the ability: "you" is its controller.
 */
/**
 * What a spell targets, where an ability names it so: "a spell that targets a creature you control" (a trigger on casting
 * it), "… that target you or a permanent you control cost {2} more" (what it costs), "… as though it had flash if it
 * targets a commander". One of its targets is such a one (CR 601.2c: as chosen while it is cast).
 */
export interface TargetsFilter {
  /** An object like this; `{ isSource: true }`: the permanent with the ability (heroic). */
  objects?: ObjectFilter;
  /** Infectious Curse: the enchanted player. */
  players?: 'enchanted';
  /** The player with the ability. */
  you?: true;
  /** "… that targets only a single creature you control": nothing else is a target. */
  only?: true;
}

export interface DamageFilter {
  /**
   * The source ("a red source you control", "creatures blocking it"). `{ isSource: true }`: the permanent with the
   * ability ("damage this creature would deal"); `{ sourceAttachedTo: true }`: what it is attached to ("dealt by
   * enchanted creature").
   */
  by?: ObjectFilter;
  /**
   * The players it would be dealt to: the ability's controller, their opponents, any player; the player its Aura
   * enchants (Curse of Bloodletting); the player chosen as it entered (Sawhorn Nemesis).
   */
  players?: 'you' | 'opponents' | 'each' | 'enchanted' | 'chosen' | /** Bitter Feud: dealt by one of the two chosen players' sources to the other or their permanents. */ 'chosen_pair';
  /**
   * The permanents it would be dealt to (`{ isSource: true }`, `{ sourceAttachedTo: true }` as for `by`). 'theirs':
   * the ones the players above control ("an opponent or a permanent an opponent controls").
   */
  objects?: ObjectFilter | 'theirs';
  /** Combat damage only (true), or only damage that isn't combat damage (false). */
  combat?: boolean;
  /** "dealt to and dealt by enchanted creature": damage that fits any of these, besides what else is said here. */
  anyOf?: DamageFilter[];
}

/**
 * CR 615.1a: a static prevention effect — "Prevent all combat damage that would be dealt to attacking creatures you
 * control." (Dolmen Gate), "… to you" (Glacial Chasm), "… to and dealt by this creature" (Fog Bank).
 */
export interface StaticPreventionNode extends EffectNode {
  type: 'prevent_damage';
  /** The damage it prevents. */
  damage: DamageFilter;
  /** Vigor: "Put a +1/+1 counter on that creature for each 1 damage prevented this way." — right after (CR 615.5). */
  then?: EffectNode[];
  /** Nine Lives: "If a source would deal damage to you, prevent that damage and …" — the additional effect for each source. */
  eachSource?: true;
  /** "during your turn" (CR 611.3a: checked continuously). */
  condition?: ConditionNode;
  /** Gisela: "prevent half that damage, rounded up" — not all of it. */
  half?: 'up' | 'down';
  /** Orbs of Warding: "prevent 1 of that damage"; Shield of the Avatar: "prevent X of that damage" — that much of it. */
  amount?: number | AmountExpr;
  /** Phytohydra: "put that many +1/+1 counters on it instead" — `then` in place of the damage, which isn't prevented (CR 614.1a). */
  instead?: true;
  /** Callous Giant: "If a source would deal 3 or less damage to this creature" — only that small an amount. */
  atMost?: number;
  /** Temple Altisaur: "prevent all but 1 of that damage" — that much is still dealt. */
  allBut?: number;
}

/**
 * CR 603.2d: "If an artifact or creature entering causes a triggered ability of a permanent you control to trigger, that
 * ability triggers an additional time." (Panharmonicon); "If a triggered ability of a Shaman or another Wizard you
 * control triggers, …" (Harmonic Prodigy). With `none`: "Creatures entering don't cause abilities to trigger." (Torpor Orb)
 */
export interface TriggerExtraNode extends EffectNode {
  type: 'trigger_extra';
  /** The event that must have caused it to trigger, and the object involved ("an artifact or creature entering"). */
  cause?: { event: 'enters' | 'leaves' | 'enters_or_leaves' | 'enters_or_dies' | 'dies' | 'attacks' | 'cast_copy' | 'draw' | 'gain_life' | /** Hama Pashar (CR 309.4c). */ 'room' | 'combat_damage_player'; filter?: ObjectFilter };
  /** Whose triggered ability ("of a Shaman or another Wizard you control"), relative to this effect's source. */
  source?: ObjectFilter;
  /** "of equipped creature" */
  sourceAttached?: true;
  /** Only abilities of permanents ("of a permanent you control"). */
  permanent?: true;
  /** It doesn't trigger at all. */
  none?: true;
}

export interface EntersTappedEffect extends EffectNode {
  type: 'enters_tapped';
  /** "enters tapped unless you control a Forest" */
  unless?: ConditionNode;
}

/** Blocking restrictions and requirements (CR 509.1b–c) carried by continuous effects. */
export interface CombatRules {
  /** Heartwood Dryad: "can block creatures with shadow as though it had shadow" (CR 702.28b). */
  blocksShadow?: true;
  /** Street Savvy: "can block creatures with landwalk abilities as though they didn't have those abilities". */
  ignoresLandwalk?: true;
  /** Dragon Hunter: "can block Dragons as though it had reach". */
  blocksAsReach?: ObjectFilter;
  /** "can't be blocked by creatures with power 2 or less" */
  cantBeBlockedBy?: ObjectFilter;
  /** "can't be blocked except by creatures with flying" */
  blockableOnlyBy?: ObjectFilter;
  /** "can block only creatures with flying" */
  canBlockOnly?: ObjectFilter;
  /** Spectral Grasp: "can't block creatures you control" — "you" being the controller of what gave it this. */
  cantBlockOf?: ObjectFilter;
  /** "can't be blocked by more than one creature" */
  maxBlockers?: number;
  /** "can't be blocked except by three or more creatures" */
  /** … or all creatures the defending player controls (Tromokratis). */
  minBlockers?: number | 'all';
  /** "must be blocked if able" (one) / "All creatures able to block ~ do so" (all) */
  mustBeBlocked?: 'one' | 'all' | /** Nacatl War-Pride: "by exactly one creature if able" */ 'exactly_one' | /** Gorm: "… and must be blocked by two or more creatures if able" */ 'two';
  /** Marble Priest: "all Walls able to block ~ do so"; Slayer's Cleaver: "must be blocked by an Eldrazi if able" (CR 509.1c). */
  mustBeBlockedBy?: ObjectFilter;
  /** "can't attack unless defending player controls an Island" (CR 508.1c) */
  attackOnlyIfDefenderControls?: ObjectFilter;
  /** Goblin Mutant: "can't attack if defending player controls an untapped creature with power 3 or greater" (CR 508.1c) */
  attackNotIfDefenderControls?: ObjectFilter;
  /** Scrapdiver Serpent: "can't be blocked as long as defending player controls an artifact" (as landwalk, CR 702.14c). */
  unblockableIfDefenderControls?: ObjectFilter;
  /** Chained Throatseeker: "can't attack unless defending player is poisoned"; Nightkin Ambusher: "can't be blocked as long as defending player has a rad counter" — a condition about "that player", the one defending. */
  attackOnlyIfDefender?: ConditionNode;
  /** Okk: "can't attack unless a creature with greater power also attacks"; or blocks. */
  attackOnlyWith?: ObjectFilter;
  blockOnlyWith?: ObjectFilter;
  /** Orcish Conscripts: "at least two" of them. */
  onlyWithMin?: number;
  unblockableIfDefender?: ConditionNode;
  /** CR 509.1a: "can block an additional creature each combat" (1); "can block any number of creatures" (99). */
  extraBlocks?: number | AmountExpr;
  /** Shiny Impetus: "Enchanted creature … is goaded" — by the static ability's controller, while it applies (CR 701.15). */
  goaded?: true;
  /** Set by the engine: the object whose ability this is, for "~'s power" in the filters (Champion of Lambholt). */
  from?: string;
  /** Promise of Loyalty: "can't attack you or planeswalkers you control" — the effect's controller (set as it resolves). */
  cantAttackYou?: true | /** Fealty to the Realm: only you, not your planeswalkers. */ 'player';
  cantAttackPlayer?: string;
  /** Galactus: "attacks an opponent with the most life among your opponents each combat if able" — one of these players (CR 508.1d). */
  attacking?: Ref;
}

/** A static ability's continuous effect (CR 611.3): layer 6 abilities, layer 7c P/T, rule flags. */
/**
 * CR 118.9 / CR 601.2b, 601.2f: a cost chosen as the spell is cast. An alternative cost replaces
 * the mana cost ("You may cast this card by paying [cost] rather than paying its mana cost": evoke,
 * dash, escape); an additional one is paid on top ("You may pay an additional [cost] as you cast
 * this spell": buyback). `id` names it for "if its evoke cost was paid" (the keyword, or "alt").
 */
export interface CastOptionNode extends EffectNode {
  type: 'cast_option';
  id: string;
  kind: 'alternative' | 'additional';
  cost: Cost;
  /**
   * Where the card has to be for this cost: escape, from your graveyard (CR 702.138a); foretell, plot, madness, from
   * exile; warp, "from your hand" (CR 702.185a). Without one it applies wherever the card may be cast from (evoke on a
   * card an effect lets you cast from exile).
   */
  zone?: 'graveyard' | 'exile' | 'hand';
  /** Spectacle: "if an opponent lost life this turn" (CR 702.137a). */
  condition?: ConditionNode;
  /** Entwine: all modes are chosen (CR 702.42a). */
  allModes?: true;
  /** Retrace (CR 702.81a): a permission to cast from the graveyard; the mana cost is still paid. */
  withManaCost?: true;
  /** Disturb (CR 702.146a): cast transformed — its back face is the spell. */
  transformed?: true;
  /** Overload (CR 702.96a): the spell as it reads with "target" changed to "each". */
  spell?: SpellAbility;
  /** Replicate, squad: "you may pay [cost] any number of times" (CR 702.56a, 702.157a). */
  repeatable?: true;
  /** Sticker kicker: what is done as the spell is cast, if this was paid (CR 702.33h). */
  then?: EffectNode[];
  /** Jump-start, flashback: exiled instead of going anywhere else as it leaves the stack (CR 702.133a, 702.34a). */
  exileOnLeave?: true;
  /** Miracle: only as a triggered ability resolves (CR 702.94a), never from the hand on its own. */
  duringResolution?: true;
  /** Emerge: the total cost is reduced by the sacrificed creature's mana value (CR 702.119a). */
  reduceBySacrificed?: true;
  /** Harmonize: reduced by the tapped creature's power (CR 702.180a). */
  reduceByTappedPower?: true;
  /** CR 702.160a / 718.3b: cast prototyped — the inset power and toughness (with this mana cost and its colors). */
  prototype?: { power: string; toughness: string };
  /** One of a list of additional costs ("sacrifice a creature or pay {3}"): exactly one of them is paid (CR 118.8). */
  required?: true;
  /** "You may cast this spell as though it had flash if you pay {2} more to cast it." — any time you could cast an instant. */
  flash?: true;
  /** Squee, the Immortal: "You may cast this card from your graveyard or from exile." — from exile too. */
  alsoExile?: true;
}

/** "As an additional cost to cast this spell, sacrifice a creature, discard a card, or pay 4 life." (CR 118.8, 601.2b) */
export interface AdditionalCostChoiceNode extends EffectNode {
  type: 'additional_cost_choice';
  options: Cost[];
}

/**
 * CR 707.9: "…a copy of …, except …" — exceptions that become part of the copy's copiable values.
 * Applied in layer 1 along with the copy itself.
 */
export interface CopyExcept {
  name?: string;
  /** "it isn't legendary" */
  nonlegendary?: true;
  /** "it's legendary in addition to its other types" */
  supertypes?: string[];
  /** "it's an artifact in addition to its other types" */
  addTypes?: string[];
  /** "it's a Spirit in addition to its other types" */
  addSubtypes?: string[];
  /** "it's a 4/4 black Zombie": these replace its creature types. */
  setCreatureTypes?: string[];
  /** "it's white" / "it's black": its colors become these. */
  colors?: Color[];
  /** Ratadrabik: "it's a 2/2 black Zombie in addition to its other colors and types" — these colors as well. */
  addColors?: Color[];
  /** "it's 1/1" */
  power?: number;
  toughness?: number;
  /** Saw in Half: "their base power is half that creature's power and their base toughness is half that creature's toughness, rounded up" — as it last existed. */
  halfStats?: 'up';
  /** "it has haste" / "it has flying" */
  keywords?: KeywordInstance[];
  /**
   * Flesh Duplicate: "it has vanishing 3 if that creature doesn't have vanishing" — each of these only when the object
   * copied has no keyword of that kind.
   */
  keywordsIfLacking?: KeywordInstance[];
  /** Mirage Phalanx: "it … loses soulbond". */
  withoutKeywords?: string[];
  /** CR 707.9d: "it has no mana cost" */
  noManaCost?: true;
  /** "except it has this ability" — the ability doing the copying (the engine fills in `abilities`). */
  keepThisAbility?: true;
  /** Sakashima of a Thousand Faces: "except it has Sakashima's other abilities" — the engine fills in `abilities`. */
  keepOtherAbilities?: true;
  abilities?: AbilityNode[];
  /**
   * Spark Double: "it enters with an additional +1/+1 counter on it if it's a creature" — not a copiable value but a
   * replacement effect as it enters (CR 614.1c), checked against what it copied.
   */
  /** Altered Ego: "X additional +1/+1 counters" — the X paid for it. Undercover Operative: `ifControlled`, "if you control that creature". */
  entersWith?: { counter: string; amount: number | 'X'; ifType?: string; ifControlled?: true }[];
  /**
   * Machine God's Effigy: "it's an artifact" — its card types become these (CR 205.1a), and subtypes that don't go with
   * them are gone (CR 205.3d). Imposter Mech: "it's a Vehicle artifact … and it loses all other card types".
   */
  setTypes?: string[];
  /** Jace, Mirror Mage: "its starting loyalty is 1". */
  loyalty?: number;
  /** Lines the copy has that the engine can't run (see `AsEntersNode.copyByHand`): shown on it, resolved by hand. */
  byHand?: string[];
}

export interface ContinuousEffectNode extends EffectNode {
  type: 'continuous';
  affected: Ref;
  /** Shalai: "You, planeswalkers you control, and other creatures you control have hexproof." — its controller too. */
  /** 'protection': Serra's Emissary's "You and creatures you control have protection from …" (its protection keyword). */
  alsoPlayer?: 'hexproof' | 'shroud' | 'protection';
  /** Wonder, Anger: "As long as this card is in your graveyard …" — it works only from its owner's graveyard. */
  /** (Torrent of Lava: 'stack', as long as it is there.) */
  fromGraveyard?: true | 'stack';
  /** Witness Protection: "… named Legitimate Businessperson" — its name. */
  setName?: string;
  /** Layer 7c: "gets +1/+1", "gets +1/+1 for each other Zombie you control". */
  power?: Amount;
  toughness?: Amount;
  /**
   * Layer 7a (characteristic-defining, CR 604.3: "~'s power and toughness are each equal to …") or
   * 7b ("has base power and toughness 1/1"): power and toughness set to a value.
   */
  setPower?: Amount;
  /** PuPu UFO: "base power becomes …" — only its base power is set (layer 7b). */
  powerOnly?: true;
  setToughness?: Amount;
  setLayer?: '7a' | '7b';
  keywords?: KeywordInstance[];
  rules?: RuleFlag[];
  /** Blocking restrictions and requirements. */
  combat?: CombatRules;
  /** Layer 2: the source's controller controls the affected permanents. */
  control?: 'you' | /** Fealty to the Realm: "The monarch controls enchanted creature." */ 'monarch';
  /** Layer 6: "Creatures your opponents control lose trample" — these keywords go (CR 613.1f). */
  loseKeywords?: string[];
  /** "… and can't have or gain hexproof" (Archetype of Endurance, Arcane Lighthouse): whatever would give it to them. */
  cantHave?: string[];
  /** Layer 4: "isn't a creature" (the Theros Gods) — card types it loses. */
  loseTypes?: string[];
  /** Layer 4: "is a Wizard in addition to its other types" (CR 205.1b). */
  /** Roaming Throne: "is the chosen type in addition to its other types" (`chosenType`). */
  /** Maskwood Nexus: `allCreatureTypes` — every creature type. */
  /** `supertypes`: On Serra's Wings: "Enchanted creature is legendary" (CR 205.4). */
  addTypes?: { types: string[]; subtypes: string[]; supertypes?: string[]; chosenType?: true; allCreatureTypes?: true };
  /** Maskwood Nexus, Dune Chanter, Painter's Servant: what it says of types and colors holds off the battlefield too, for your creature
   * spells and the creature cards you own; for lands; for nonland permanent cards and spells; for all cards and spells. */
  /** `self`: Grist — "As long as Grist isn't on the battlefield, it's a 1/1 Insect creature in addition to its other types." */
  elsewhere?: 'creature' | /** Ashes of the Fallen: creature cards in your graveyard. */ 'graveyard' | /** Celestial Dawn. */ 'nonland' | 'land' | 'nonland_permanent' | /** Secret Arcade: spells only. */ 'permanent_spell' | 'all' | 'self';
  /** Layer 4: "is a Frog creature" — types and subtypes it becomes, replacing its own (CR 205.1b). */
  setTypes?: { types: string[]; subtypes: string[] };
  /** Layer 4: "is a Bird" — its creature types become these (CR 205.1b). */
  creatureTypes?: string[] | /** Duplicant: that card's, and these. */ { of: Ref; plus?: string[] };
  /** Layer 4: "Enchanted land is an Island" — CR 305.7: its land types become these, and it loses its rules-text abilities. */
  landTypes?: string[];
  /** Layer 5: "is blue", "is colorless" ([]). */
  colors?: Color[];
  /** Layer 5: "is a black Demon in addition to its other colors and types" — these colors as well. */
  addColors?: Color[];
  /** Layer 6: "loses all abilities" (CR 613.1f). */
  loseAbilities?: true | /** Blood Sun: "except mana abilities". */ 'nonmana';
  /** Layer 6: Necrotic Ooze: "has all activated abilities of all creature cards in all graveyards" (`except`: "except mana abilities"). */
  abilitiesOf?: Ref;
  /** Scheming Fence: "You may spend mana as though it were mana of any color to activate those abilities"; Grell Philosopher: blue mana. */
  anyColor?: true | 'U';
  except?: 'mana' | 'loyalty' | 'nonloyalty';
  /** "As long as [condition], …" / "During your turn, …": applies only while this is true. */
  condition?: ConditionNode;
}

/**
 * "As ~ enters, …" (CR 614.12): a choice made as the permanent enters.
 * pay_life / reveal: if the player doesn't, it enters tapped (shocklands, reveal lands).
 * color / creature_type: remembered on the permanent for "the chosen color/type".
 */
export interface AsEntersNode extends EffectNode {
  type: 'as_enters';
  /** reveal: Temple of the Dragon Queen — "… or you control a Dragon": no reveal needed then. */
  unlessControl?: ObjectFilter;
  /** copy: "You may have ~ enter as a copy of any creature on the battlefield" (CR 707.5, CR 614.1c). */
  /** counter: "You may have ~ enter with an additional +1/+1 counter on it" (riot, unleash; `elseHaste` for riot). */
  /** read_ahead: "As this Saga enters, choose a number between one and this Saga's final chapter number" (CR 702.155b). */
  /** card_name: "As ~ enters, choose a nonland card name" (CR 201.3; `filter` says what kind of card). */
  /** card_type: "As ~ enters, choose artifact, creature, enchantment, instant, or sorcery" (`options`; all card types if absent). */
  /** player: "As ~ enters, choose a player" (`opponent`: "choose an opponent"). */
  /** discard_or_leave: Mox Diamond's "If ~ would enter, you may discard a land card instead. … If you don't, put it into its owner's graveyard." */
  /** sacrifice_or_leave: Lake of the Dead's "If this land would enter, sacrifice a Swamp instead. …" (`amount` of `filter`). */
  /** do: "As this creature enters, mill three cards for each time it was kicked." — `effects`, done before anything sees it enter (CR 614.12). */
  /** word: the Sieges' "As this enchantment enters, choose Khans or Dragons." (`options`; abilities gated by `chosen_word`). */
  /** land_type: Multiversal Passage's "choose a basic land type" (`chosen.landType`; "is the chosen type" adds it). */
  /** number: Talion's "choose a number between 1 and 10" (`options`; `chosen.number`). */
  /** tribute: CR 702.104a — an opponent the controller chooses may put `amount` +1/+1 counters on it (`tributePaid`). */
  /** counter_kind: Boot Nipper — "enters with your choice of a deathtouch counter or a lifelink counter on it" (`options`). */
  /** enchant: CR 303.4f — an Aura put onto the battlefield without being cast; its controller chooses what it enchants (the engine queues this itself). */
  /**
   * size / loyalty: queued by the engine itself, never by the compiler — a creature or planeswalker whose own text would
   * give it its size or its loyalty in a line that wasn't read. Its controller sets them by hand as it enters; the
   * rules would otherwise put it into the graveyard at once (CR 704.5f, 704.5i).
   */
  choice: 'pay_life' | 'reveal' | 'behold' | 'color' | 'creature_type' | 'copy' | 'counter' | 'devour' | 'amplify' | 'read_ahead' | 'card_name' | 'card_type' | 'player' | 'discard_or_leave' | 'sacrifice_or_leave' | /** Xantcha, Captive Audience: "enters under the control of an opponent of your choice" (CR 110.2). */ 'controller' | 'word' | 'land_type' | 'number' | 'tribute' | 'counter_kind' | 'enchant' | 'exchange_text' | 'protector' | 'size' | 'loyalty';
  opponent?: true;
  options?: string[];
  /** Banner of Kinship: "… enters with a fellowship counter on it for each creature you control of the chosen type." */
  thenCounters?: { counter: string; filter: ObjectFilter };
  /** The Mimeoplasm: "you may exile two creature cards from graveyards. If you do, it enters as a copy of one of those cards with a number of
   * additional +1/+1 counters on it equal to the power of the other card." (with `copy`) */
  exile?: true;
  elseHaste?: true;
  /** For copy: how the copy differs from the original (CR 707.9). */
  copyExcept?: CopyExcept;
  /**
   * For copy: what the grammar couldn't read of how the copy differs, in the card's words (Evil Twin's quoted ability;
   * Wall of Stolen Identity's "When you do, tap the copied creature …"). The permanent still enters as a copy — a 0/0
   * that didn't would just die — and these lines are on the copy for its controller to resolve by hand; the card's own
   * line counts as unread.
   */
  copyByHand?: string[];
  amount?: number;
  /** For reveal: the kind of card in hand. */
  filter?: ObjectFilter;
  /** "choose a color other than green" */
  except?: Color;
  /** "This land enters tapped. As it enters, choose a color." */
  tapped?: true;
  /** Vesuva: "You may have this land enter tapped as a copy of …" — tapped only if it copies. */
  copyTapped?: true;
  /** Superior Spider-Man: "When you do, exile that card." — a trigger about what it copied (CR 603.12). */
  copyThen?: TriggeredAbility;
  /** Protean Raider: "If you attacked this turn, you may have this creature enter as a copy …" */
  condition?: ConditionNode;
  /** Cursed Mirror: "you may have it become a copy of any creature on the battlefield until end of turn". */
  copyUntil?: 'eot' | 'face_down';
  /** "As this is turned face up, …" (CR 708.11): only then, or as it enters too. */
  turnedUp?: 'only' | 'also';
}

/**
 * CR 601.2f: cost increases and reductions. On a permanent: "Creature spells you cast cost {1} less
 * to cast." On the spell itself (`self`): "This spell costs {1} less to cast for each artifact you control."
 */
/**
 * CR 101.2: "Your opponents can't cast spells during your turn", "You can't cast creature spells", "Each player
 * can't cast more than one spell each turn", "Players can't cast spells from graveyards or libraries".
 * who: from the source's controller's point of view; enchanted_player: the player the Aura enchants;
 * enchanted_controller: the controller of what it enchants.
 */
export interface CastProhibitionNode extends EffectNode {
  type: 'cast_prohibition';
  who: 'you' | 'opponents' | 'each' | 'enchanted_player' | 'enchanted_controller';
  /** Only spells like this ("noncreature spells", "spells with mana value 3 or less"). */
  filter?: ObjectFilter;
  /** `others_turns`: Dosan the Falling Leaf — during turns other than the caster's own. */
  during?: 'your_turn' | 'combat' | 'others_turns' | /** Angelic Arbiter: "who attacked with a creature this turn". */ 'they_attacked';
  /** Only spells cast from these zones. */
  fromZones?: ('graveyard' | 'library' | 'exile' | 'command')[];
  /** "can't cast more than one spell each turn" */
  maxPerTurn?: number;
  /** Grand Abolisher: "… or activate abilities of artifacts, creatures, or enchantments" (mana abilities too, unless `nonMana`). */
  /** The Immortal Sun: `loyalty` — only planeswalkers' loyalty abilities (CR 606). */
  activate?: { filter?: ObjectFilter; nonMana?: true; loyalty?: true };
  /** Only activating is prohibited, not casting ("Players can't activate abilities that aren't mana abilities"). */
  activateOnly?: true;
  condition?: ConditionNode;
}

/**
 * CR 508.1g–h: a cost to attack — "Creatures can't attack you unless their controller pays {2} for each creature
 * they control that's attacking you" (Ghostly Prison, Propaganda). `cost` is paid for each such attacker.
 */
export interface AttackTaxNode extends EffectNode {
  type: 'attack_tax';
  cost: string;
  /** Sphere of Safety: "pays {X} for each of those creatures, where X is the number of enchantments you control". */
  x?: AmountExpr;
  /** "you or planeswalkers you control"; a filter: only such planeswalkers (Onakke Oathkeeper; Jace, Multiverse Architect). */
  planeswalkers?: true | ObjectFilter;
  /** Only attackers like this ("Nonblack creatures"). */
  filter?: ObjectFilter;
  condition?: ConditionNode;
  /** Sandwurm Convergence: "Creatures with flying can't attack you or planeswalkers you control." — not at any price. */
  banned?: true;
  /** CR 509.1d: Archangel of Tithes' "creatures can't block unless their controller pays {1} for each of those creatures". */
  blocks?: true;
  /** Brainwash: "Enchanted creature can't attack unless its controller pays {3}"; Phyrexian Marauder: "This creature can't
   * attack unless you pay {1} for each +1/+1 counter on it." — only that creature, whoever it attacks. */
  subject?: 'self' | 'attached';
  /** Oppressive Rays: "can't attack or block unless …" — the same cost to block. */
  alsoBlocks?: true;
}

export interface CostModifierNode extends EffectNode {
  type: 'cost_modifier';
  /** The spell's own cost (works wherever it's cast from, CR 113.6e). */
  self?: true;
  /** Whose spells, from the point of view of the permanent's controller. */
  who?: 'you' | 'opponents' | 'each' | /** Curse of Silence: the enchanted player's; Will Kenrith: "spells that player casts". */ 'enchanted' | 'chosen';
  /** Which spells ("creature spells", "instant and sorcery spells"). */
  filter?: ObjectFilter;
  /** Generic mana (or one colored symbol, `color`) per unit. */
  amount: Amount;
  color?: Color;
  /** Brush Off: "{1}{U} less" — generic mana changed along with the colored symbols (`colors`). */
  generic?: number;
  change: 'less' | 'more';
  condition?: ConditionNode;
  /**
   * "This spell costs {2} less to cast if it targets a tapped creature" (CR 601.2f: targets come first); Monastery Siege:
   * "Spells your opponents cast that target you or a permanent you control …".
   */
  targets?: TargetsFilter;
  /** Battlefield Thaumaturge: "{1} less to cast for each creature it targets" — `amount` for each target like that. */
  perTarget?: true;
  /** Vine Gecko: "The first kicked spell you cast each turn"; Warbringer: "Dash costs you pay" — only a spell being cast so. */
  castAs?: ConditionNode;
  /** Emet-Selch: only spells cast from these zones ("from your graveyard"); `notFromHand`: "from anywhere other than your hand". */
  castFrom?: ('graveyard' | 'exile')[];
  notFromHand?: true;
  /** Conduit of Ruin: "The first creature spell you cast each turn costs {2} less to cast." */
  firstEachTurn?: true;
  /** Alisaie Leveilleur: "The second spell you cast each turn" (with `firstEachTurn`). */
  nthEachTurn?: number;
  /** Defense Grid: "except during its controller's turn". */
  exceptCastersTurn?: true;
  /** Morophon: "cost {W}{U}{B}{R}{G} less to cast" — one of each of these colors (`amount` each); `coloredOnly`: "This effect
   * reduces only the amount of colored mana you pay." */
  colors?: Color[];
  coloredOnly?: true;
  /** Torgaar: "This spell costs {2} less to cast for each creature sacrificed this way" (`amount` each): for each paid of the "any number" of its
   * additional cost of this kind (March of Swirling Mist: cards exiled; Hierophant Bio-Titan: counters removed). */
  perPaid?: 'sacrifice' | 'exile_cards' | 'tap_creatures' | 'remove_counters';
  /** Eminence (The Ur-Dragon): it works from the command zone as well as the battlefield. */
  eminence?: true;
}

/**
 * CR 614.1b: "All damage that would be dealt to you is dealt to enchanted creature instead." (Pariah, Pariah's Shield,
 * Palisade Giant's "you and other permanents you control", Treacherous Link's "… to enchanted creature is dealt to its
 * controller instead", Veteran Bodyguard's "by unblocked creatures").
 */
export interface RedirectDamageNode extends EffectNode {
  type: 'redirect_damage';
  /** The damage that is dealt elsewhere: "to you", "to you and other permanents you control", "to you by unblocked creatures". */
  damage: DamageFilter;
  /** Where it goes: the source, what it's attached to, or the controller of what it's attached to. */
  /** `source_controller`: "it deals that damage to its controller instead" (Harsh Judgment). */
  to: 'self' | 'attached' | 'attached_controller' | 'source_controller';
  condition?: ConditionNode;
}

/**
 * Defiler of Vigor: "As an additional cost to cast green permanent spells, you may pay 2 life. Those spells cost {G} less to
 * cast if you paid life this way." — one {G} of each such spell may be paid with 2 life, like a Phyrexian symbol (CR 107.4f).
 */
export interface PhyrexianGrantNode extends EffectNode {
  type: 'phyrexian_grant';
  filter: ObjectFilter;
  color: Color;
}

/**
 * CR 614.1a: "If a creature an opponent controls would die, exile it instead." / "If a card or token would
 * be put into your graveyard from anywhere, exile it instead." (Rest in Peace and friends.)
 */
export interface ExileInsteadNode extends EffectNode {
  type: 'exile_instead';
  /** Whose graveyard (by owner), from the source controller's point of view. */
  owner?: 'you' | 'opponents' | 'each' | 'enchanted_player';
  /** Only objects like this. */
  filter?: ObjectFilter;
  /** Only when dying (from the battlefield). */
  dies?: true;
  /** This permanent, whenever it would leave the battlefield, wherever to. */
  leaves?: true;
  /**
   * Where it goes, if not exile, as a `move` says it: "put it on top of its owner's library instead" (Gravebane Zombie),
   * "… on the bottom …" (Nissa's Chosen).
   */
  to?: 'library' | 'hand';
  position?: 'top' | 'bottom';
  /** "… with a void counter on it" (Dauthi Voidwalker) — as a `move` says it. */
  counters?: Record<string, AmountExpr>;
  /**
   * What else happens as it is exiled, done by the ability's controller: "… and you gain 2 life" (The Darkness Crystal),
   * "… and create a 2/2 black Zombie creature token" (Kalitas, Traitor of Ghet). Effects that ask nothing (CR 614.6).
   */
  then?: EffectNode[];
}

/**
 * CR 614.1a, 701.9c: a card you would discard goes elsewhere: "If a spell or ability an opponent controls causes you to discard this card, put it
 * onto the battlefield instead of putting it into your graveyard." (`filter.isSource`: this very card, in your hand); Library of Leng.
 */
export interface DiscardInsteadNode extends EffectNode {
  type: 'discard_instead';
  filter?: { isSource: true };
  /** Only for a spell or ability of an opponent; else, for any spell or ability. */
  by?: 'opponent';
  to: 'battlefield' | 'library';
  position?: 'top';
  counters?: Record<string, AmountExpr>;
  optional?: true;
}

/**
 * CR 614.1a: "If a creature you control would explore, instead you scry 1, then that creature explores.": what is done instead, by the ability's
 * controller; `trigger_object` is the creature, `trigger_player` the player, `event` how many cards. An effect gets one chance at each event.
 */
export interface DoesInsteadNode extends EffectNode {
  type: 'does_instead';
  action: 'explore' | 'connive' | 'scry' | 'draw' | 'lose_the_game' | /** Enduring Angel: "If your life total would be reduced to 0 or less". */ 'run_out_of_life';
  who?: 'you' | 'opponents' | 'each';
  filter?: ObjectFilter;
  /** Alms Collector: "would draw two or more cards". */
  min?: number;
  effects: EffectNode[];
}

/** CR 106.12b, 614.1a: "If a land is tapped for mana, it produces {B} instead of any other type and amount." */
export interface LandsMakeNode extends EffectNode {
  type: 'lands_make';
  mana?: string;
  /** Naked Singularity: "Plains produce {R}, Islands produce {G}, …". */
  byType?: Record<string, string>;
  /** "… and amount": one. */
  one?: true;
  /** Damping Sphere: "tapped for two or more mana". */
  atLeast?: number;
  filter?: ObjectFilter;
}

/**
 * CR 614.1a: replacement effects that change how much happens — "If you would gain life, you gain twice
 * that much life instead", token and counter doublers, "it deals double that damage instead".
 */
export interface QuantityReplacementNode extends EffectNode {
  type: 'replace_quantity';
  /** `mill`: The Water Crystal — "If an opponent would mill one or more cards, they mill that many cards plus four instead." */
  /** `copies`: Twinning Staff — "If you would copy a spell one or more times, instead copy it that many times plus an additional time." */
  event: 'gain_life' | 'tokens' | 'counters' | 'damage' | 'mill' | 'lose_life' | 'proliferate' | 'copies' | 'scry' | 'draw';
  /** tokens: "The first time you would create one or more tokens each turn". */
  firstEachTurn?: true;
  /** swap: "you may instead create …". */
  optional?: true;
  /** copies: "You may choose new targets for the additional copy." */
  newTargetsForExtra?: true;
  /** When it applies: "… while you have 5 or less life" (Phial of Galadriel), "… during your turn" (Bloodletter of Aclazotz). */
  condition?: ConditionNode;
  /** 'extra' (tokens): "those tokens plus an additional Food token are created instead" (Peregrin Took, Xorn); 'half':
   * "half that many …, rounded down" (Vorinclex, Monstrous Raider). */
  /** 'swap' (tokens): Divine Visitation — "that many 4/4 white Angel creature tokens … are created instead" (`extra.token`). */
  op: 'double' | 'triple' | 'plus' | 'minus' | 'extra' | 'half' | 'swap' | 'set' | 'raise';
  /** Divine Presence: "would deal 4 or more damage" — only an amount that large. */
  atLeast?: number;
  /** `plus`, `minus`, `set`, `raise`: by or to how much. */
  n?: number | AmountExpr;
  /** op 'extra': the token made as well — one, or as many as the event made ("plus that many 1/1 Squirrels"). */
  /** … swap: or tokens of a second kind (Jinnie Fay), or copies of something. */
  extra?: { token?: FaceDef; orToken?: FaceDef; copyOf?: Ref; thatMany?: true };
  /** tokens: only when tokens of these subtypes / types are created ("If you would create one or more Treasure tokens"). */
  tokenFilter?: ObjectFilter;
  /** gain_life: who gains; tokens: under whose control; counters: who puts them (from the source controller's view). */
  who?: 'you' | 'opponents' | 'each';
  /** counters: what they're put on. */
  filter?: ObjectFilter;
  /** damage: which damage — its source, who it would be dealt to, in combat or not. */
  damage?: DamageFilter;
  /** counters: which kind (any if absent). */
  counter?: string;
  /** counters: also counters put on players — 'you': on the putter themself (Lae'zel: "or on yourself"); 'any': any player
   * (Vorinclex, Monstrous Raider: "on a permanent or player"). */
  players?: 'you' | 'any';
  /** counters: only counters on players (Winding Constrictor: "If you would get one or more counters"). */
  onlyPlayers?: true;
  /** counters: "If an effect would put one or more counters …" (Doubling Season) — not counters put on as a cost. */
  effectOnly?: true;
}

/** Rules changes for players (CR 402.2, CR 305.2, CR 614.10): "You have no maximum hand size." */
/**
 * look_at_top: the player may look at their library's top card any time; top_revealed: everyone sees it;
 * hexproof / shroud: CR 702.11c / 702.18; cant_gain_life; no_lose_for_life: "You don't lose the game for
 * having 0 or less life"; cant_lose: "You can't lose the game"; flash: "You may cast spells as though they had flash";
 * extra_vote / may_extra_vote: "While voting, you get an additional vote" / "you may vote an additional time" (CR 701.38d).
 */
export const PLAYER_RULES = [
  // Piracy; North Star (one spell for each of these).
  'taps_any_land', 'any_type_once',
  // Shaman's Trance: of the others, and of its player; Camouflage; Space Beleren.
  'own_yard_shut', 'all_yards', 'blocks_in_piles', 'blocks_in_sector',
  'no_max_hand_size', 'extra_lands', 'lands_from_graveyard', 'skip_draw', 'look_at_top', 'top_revealed', 'hexproof', 'shroud', 'cant_gain_life',
  /** Lich: "If you would gain life, draw that many cards instead." */
  'gain_becomes_draw',
  'no_lose_for_life', 'cant_lose', 'opponents_cant_win', 'flash', 'power_up_again', 'extra_vote', 'may_extra_vote', 'untap_during_others', 'protection_everything', 'life_cant_change',
  /** Pixie Guide: "If you would roll one or more dice, instead roll that many dice plus one and ignore the lowest roll." (CR 706.6) */
  'extra_die',
  'one_roll_ignored',
  /** Krark's Thumb: "If you would flip a coin, instead flip two coins and ignore one." (CR 705.3) */
  'extra_coin',
  /** Keeper of the Lens: "You may look at face-down creatures you don't control any time." (CR 708.5; with a filter). */
  'look_face_down',
  /** Omniscience: "You may cast spells from your hand without paying their mana costs." */
  'free_from_hand',
  /** Absolute Virtue: "You have protection from each of your opponents." (CR 702.16b–e, with `quality`) */
  'protection',
  /** Dracogenesis: "You may cast Dragon spells without paying their mana costs." (with a filter; from any zone). */
  'free_cast',
  /** Worship, Angel's Grace: "damage that would reduce your life total to less than 1 reduces it to 1 instead." (CR 614.1a) */
  'damage_floor',
  /** War's Toll: "If a creature an opponent controls attacks, all creatures that opponent controls attack if able." (CR 508.1d) */
  'attack_together',
  'attacks_with_one',
  /** Trove of Temptation: "must attack you or a planeswalker you control with at least one creature each combat if able". */
  'attacks_you_with_one',
  /** Cosmos Charger: "foretelling … can be done on any player's turn". */
  'foretell_any_turn',
  /** Kang the Conqueror: "power-up abilities can't be activated". */
  'no_power_up',
  'exhaust_again',
  /** Celestial Dawn: "You may spend white mana as though it were mana of any color. You may spend other mana only as though it were colorless mana." (CR 609.4b) */
  'white_is_any',
  /** Ichor Elixir (CR 706.7: only a Planechase game has planar dice). */
  'extra_planar_die',
  'one_poison',
  'may_skip_draw',
  /** Defensive Formation (CR 510.1c). */
  'assigns_damage_dealt_to_them',
  /** Keen-Eared Sentry. */
  'venture_once',
  /** Terry Pin: "You may ignore the words 'Activate only as a sorcery' while activating abilities." (CR 602.5d) */
  'ignores_sorcery_words',
  /** You Compleat Me: "your maximum life total is 10" (`amount`). */
  'max_life',
  /** Rule with an Even Hand: "You can't attack with an odd number of creatures." */
  'attack_in_twos',
  /** Peace Talks: "players and permanents can't be the targets of spells or activated abilities". */
  'at_peace',
  /** False Dawn: "spells and abilities you control that would add colored mana instead add that much white mana". */
  'makes_white',
  /** Thick-Skinned Goblin: "You may pay {0} rather than pay the echo cost". */
  'free_echo',
  /** Invasion Plans: the active player chooses how creatures block. */
  'attacker_chooses_blocks',
  /** Disciple of Caelus Nin: "Permanents can't phase in." */
  'no_phasing_in',
  /** Yurlok of Scorch Thrash: "A player losing unspent mana causes that player to lose that much life." */
  'lost_mana_hurts',
  /** Crafty Cutpurse: "each token that would be created under an opponent's control this turn is created under your control instead". */
  'takes_tokens',
  /** Gather Specimens: "If a creature would enter the battlefield under an opponent's control this turn, it enters under your control instead." (CR 614.1c) */
  'takes_creatures',
  /** Master Warcraft: "You choose which creatures attack this turn." (CR 508.1) */
  'chooses_attackers',
  /** Jared Carthalion, True Heir: "You can't become the monarch this turn." */
  'cant_become_monarch',
  /** Everybody Lives!: "Players can't lose life this turn." (CR 119.7) */
  'cant_lose_life',
  /** Melira, Sylvok Outcast: "You can't get poison counters." (CR 122.1f) */
  'no_poison',
  /** K'rrik, Son of Yawgmoth: "For each {B} in a cost, you may pay 2 life rather than pay that mana." (CR 107.4f) */
  'black_as_phyrexian',
  /** Narset, Parter of Veils: "Each opponent can't draw more than one card each turn." (CR 121.2) */
  'max_one_draw',
  /** Thousand-Year Elixir: "You may activate abilities of creatures you control as though those creatures had haste." */
  'abilities_haste',
  /** Veil of Summer: "Spells you control can't be countered this turn" (an effect, optionally for some spells only). */
  'spells_uncounterable',
  /** Veil of Summer: "You … gain hexproof from blue and from black" — the effect's filter says which sources (CR 702.11d). */
  'hexproof_from',
  /** Teferi, Time Raveler: "Each opponent can cast spells only any time they could cast a sorcery." (CR 307.5) */
  'sorcery_timing',
  /** Trouble in Pairs: "If an opponent would begin an extra turn, that player skips that turn instead." (CR 614.10) */
  'skip_extra_turns',
  /** Aven Mindcensor: "If an opponent would search a library, that player searches the top four cards of that library instead." */
  'search_top_four',
  /**
   * CR 402.2: "Your maximum hand size is twenty" (max_hand_size: `amount` is the new maximum); "Each opponent's maximum
   * hand size is reduced by seven" (hand_size_delta: `amount` is added) — applied in timestamp order.
   */
  'max_hand_size', 'hand_size_delta',
  /** CR 704.5j: 'The "legend rule" doesn't apply to permanents you control' — for the permanents its `filter` names (all without one). */
  'no_legend_rule',
  /** CR 609.4b: "You may spend mana as though it were mana of any color" — to cast the spells its `filter` names (any payment without one). */
  'spend_any_color',
  /** CR 500.5: "You don't lose unspent red mana as steps and phases end" — mana of its `colors` (any, without them) stays. */
  'keep_mana',
  /** Kruphix, God of Horizons: "If you would lose unspent mana, that mana becomes colorless instead." — of its `colors[0]`. */
  'mana_becomes',
  /** Birgi, God of Storytelling: "Creatures you control can boast twice during each of your turns rather than once." */
  'boast_twice',
  /** Leonin Shikari: "You may activate equip abilities any time you could cast an instant." (Forge Anew: during your turn, a condition.) */
  'equip_instant',
  /** Forge Anew: "You may pay {0} rather than pay the equip cost of the first equip ability you activate during each of your turns." */
  'first_equip_free',
  /** Bruenor Battlehammer: "… the first equip ability you activate each turn." */
  'first_equip_free_each_turn',
  /** Oath of Teferi: "You may activate the loyalty abilities of planeswalkers you control twice each turn rather than only once." */
  'loyalty_twice',
  /** Ashiok, Dream Render: "Spells and abilities your opponents control can't cause their controller to search their library." */
  'cant_search_own_library',
  /** CR 502.3: Winter Orb: "Players can't untap more than one land during their untap steps." — at most `amount` of the permanents its `filter` names (any without one). */
  'untap_limit',
  /** Abyssal Persecutor: "You can't win the game and your opponents can't lose the game." (CR 104.3a) */
  'cant_win_opponents_cant_lose',
  /** Tainted Remedy, Plague Drone: "If an opponent would gain life, that player loses that much life instead." (CR 614.1a) */
  'gain_becomes_loss',
  'own_gain_becomes_loss',
  'shows_card',
  /** Archon of Coronation: "damage doesn't cause you to lose life" (CR 120.3a; the damage is still dealt). */
  'damage_no_life_loss',
  /** Mindlock Orb, Stranglehold: "Players can't search libraries." (CR 701.23) */
  'cant_search',
  /** Aggressive Mining: "You can't play lands." (CR 305.2) */
  'cant_play_lands',
  /** "All damage is dealt as though its source had wither." (CR 702.80a) */
  'damage_withers',
  /** Phyrexian Unlife: damage to them is dealt as though its source had infect (CR 702.90b). */
  'damage_infects',
  /** Sigarda, Host of Herons; Tamiyo, Collector of Tales: what an opponent's spells and abilities can't make them do. */
  'no_forced_sacrifice',
  /** The Master, Multiplied: your triggered abilities can't make you sacrifice or exile creature tokens. */
  'tokens_stay',
  'no_forced_discard',
  /** Averna, the Chaos Bloom (CR 702.85a). */
  'cascade_land',
  /** Keranos, God of Storms; Primitive Etchings: the first card drawn each turn is shown as it is drawn. */
  'reveals_first_draw',
  /** God-Eternal Kefnet: "You may reveal the first card you draw each turn as you draw it." */
  'may_reveal_first_draw',
  /** Guile: "If a spell or ability you control would counter a spell, instead exile that spell and you may play that card without paying its mana cost." */
  'exiles_countered',
  /** Ashiok, Wicked Manipulator: life is paid with as many cards from the top of your library, while it has them (CR 119.4). */
  'pays_life_with_library',
  /** Storage Matrix: "chooses artifact, creature, or land during their untap step. That player can untap only permanents of the chosen type this step." (CR 502.3) */
  'untaps_one_type',
  /** Fblthp, Lost on the Range: "The top card of your library has plot. The plot cost is equal to its mana cost." */
  'top_has_plot',
  /** … and "You may plot nonland cards from the top of your library." */
  'plot_from_top',
  /** Booby Trap: "The chosen player reveals each card they draw." */
  'reveals_draws',
  /** Standard Bearer: whoever casts a spell or activates an ability chooses one of these as a target, if able (CR 601.2c). */
  'target_one',
  /** Stabilizer (CR 702.29). */
  'cant_cycle',
  /** Enhanced Surveillance (CR 701.25): how many more. */
  'surveil_more',
  /** The Valeyard (CR 701.55). */
  /** Frenzied Saddlebrute: creatures can attack this player, and their planeswalkers, as though they had haste. */
  'attacked_as_haste',
  /** Edgar, King of Figaro (CR 705.3). */
  'first_flips_won',
  'faces_choice_again',
  /** Illusion of Choice (CR 701.38). */
  'chooses_votes',
  /** Carth the Lion (CR 606.5). */
  'loyalty_cost_up',
  /** Altar of the Pantheon (CR 700.5). */
  'devotion_up',
  /** Strong, the Brutish Thespian (CR 728.1). */
  'radiation_gains_life',
  /** Maralen of the Mornsong: "Players can't draw cards." (CR 121.2) */
  'cant_draw',
  /** Stasis: "Players skip their untap steps." (CR 614.10) */
  'skip_untap',
  /** Eon Hub: "Players skip their upkeep steps." (CR 614.10) */
  'skip_upkeep',
  /** Telepathy: "Your opponents play with their hands revealed." — everyone sees those hands. */
  'hand_revealed',
  /** Teferi, Who Slows the Sunset's emblem: "You draw a card during each opponent's draw step." (with the active player's own, CR 504.1) */
  'draw_during_others',
  /** Master Warcraft, Odric: "You choose which creatures block this turn and how those creatures block." (CR 509.1a) */
  'chooses_blocks',
  /** The Chain Veil: "you may activate one of its loyalty abilities … as though none of its loyalty abilities have been activated". */
  'loyalty_more',
] as const;
export type PlayerRule = (typeof PLAYER_RULES)[number];

export interface PlayerRuleNode extends EffectNode {
  type: 'player_rule';
  /** Who it applies to, from the point of view of the source's controller ('enchanted': the player an Aura enchants). */
  who: 'you' | 'each' | 'opponents' | 'enchanted';
  rule: PlayerRule;
  /** For extra_lands: how many more. */
  amount?: number;
  condition?: ConditionNode;
  /** flash: only for these spells ("You may cast Aura and Equipment spells as though they had flash"). */
  filter?: ObjectFilter;
  /** protection: what from (CR 702.16a's quality words: "each of your opponents"). */
  quality?: string;
  /** free_cast: Darksteel Monolith, As Foretold — "Once each turn, you may pay {0} rather than pay the mana cost …";
   * `fromZone`: "… for a colorless spell you cast from your hand" (Charred Foyer: "… from exile"). */
  oncePerTurn?: true;
  fromZone?: 'hand' | 'exile';
  /** spend_any_color: "… to activate abilities of creatures you control" — of these; `colors`: only mana of these ("blue mana"). */
  abilitiesOf?: Ref;
  colors?: string[];
}

/**
 * CR 701.42a / 712.4a: "exile them, then meld them into <name>" — this permanent and its counterpart (`partner`: the meld
 * card named so, which you must own and control too; `partnerTypes`: "a creature named …") are exiled and put onto the
 * battlefield combined, as one permanent with the characteristics of the combined back face (`result`, copied from the
 * back face's card when the card pool is compiled, CR 712.8g). `attacking`: Mishra, Claimed by Gix — only if both are
 * attacking, and it "enters tapped and attacking".
 */
export interface MeldNode extends EffectNode {
  type: 'meld';
  into: string;
  partner?: string;
  partnerTypes?: string[];
  result?: { face: FaceDef; cmc: number };
  attacking?: true;
  tapped?: true;
}

/** A token as created: a face definition plus a name (CR 111.4). */
export interface TokenSpec {
  face: FaceDef;
}

/**
 * Node tags the engine core handles. The compiler emits only these (or tags a
 * plugin registers), so a compiled line always runs.
 */
export const CORE_NODES = {
  effects: [
    'ante', 'own', 'mission_done', 'perpetuate', 'bury', 'copy_for_others', 'store_results', 'reroll_stored', 'store_number', 'choose_spell_cast', 'psychic_battle', 'assist_cast', 'aim_spell', 'meddle', 'unmeddle', 'return_attached', 'reincarnate', 'drain_mires', 'choose_sector', 'counter_if_destroys', 'note_all_mana', 'cast_masked', 'play_as_told', 
    'add_mana', 'deal_damage', 'draw', 'gain_life', 'lose_life', 'set_life', 'exile_until', 'tap_choice', 'destroy', 'move', 'counter', 'tap', 'untap',
    'put_from_milled', 'grant_play', 'grant_graveyard_cast', 'return_chosen', 'add_counters', 'modify', 'create_token', 'scry', 'surveil', 'mill', 'discard', 'regenerate', 'attach',
    'sacrifice', 'may', 'transform', 'incubate', 'reveal_top_card', 'spell_enter_counters', 'choose_number', 'skip_next', 'monstrosity', 'may_pay', 'unless_pays', 'join_forces', 'search', 'sacrifice_choice', 'if', 'may_do',
    'delayed', 'gain_control', 'exchange_control', 'exchange_life', 'exchange_life_stat', 'player_counters_lost', 'choose_object', 'exile_if_dies', 'prevent', 'explore', 'become_monarch', 'get_counters', 'skip_untap',
    'proliferate', 'connive', 'amass', 'exile_top', 'exchange_zones', 'turn_face_down', 'become_foretold', 'friend_or_foe', 'class_level', 'exile_on_leave', 'unless_does', 'get_designation', 'manual',
    'players_do', 'note_number', 'stop_process', 'lock_or_unlock', 'lose_mana', 'double_x', 'emblem', 'standing_rule', 'end_rule', 'learn', 'conjure', 'restart_game', 'tap_lands_for_mana', 'skip_draw_step', 'copy_named', 'copy_spell', 'manifest', 'grant_rebound', 'resolves_elsewhere', 'becomes_plotted', 'radiation', 'cast_free', 'play_free', 'play_exiled', 'cast_among_free', 'choose_among', 'for_each', 'choose_counter', 'paradigm', 'double_mana', 'cast_copy_of', 'cant_be_copied', 'look_sort', 'name_and_dig', 'tainted_pact', 'repeat_may', 'hideaway', 'put_lki_counters', 'put_same_counters', 'gain_suspend', 'reverse_turn_order', 'now_attacking', 'stop_blocking', 'block_now', 'enters_blocking', 'fight_each_other', 'end_goad', 'for_each_counter_kind', 'skip_two_untaps', 'set_x', 'add_mana_cost', 'swap_phases', 'timesift', 'cascade', 'ripple', 'discover', 'suspend_tick', 'suspend_cast', 'madness_cast',
    'reorder_graveyard', 'remove_counters', 'change_words', 'exchange_text', 'split', 'exile_piles', 'pay_any_life', 'note_type', 'divide_damage', 'guess_number', 'flip_for_life', 'choose_opponent', 'bid_life', 'opponents_may', 'become_renowned', 'day_night', 'become_saddled', 'fight', 'fight_distinct', 'scroll_rack', 'plot', 'move_chosen', 'choose_from_hand', 'redistribute_life', 'open_attraction', 'visit_attractions', 'claim_prize', 'bolster', 'reorder_top', 'dig', 'increase_speed', 'shuffle', 'populate', 'flip_coin', 'look_at_hand', 'tap_or_untap', 'extra_turn', 'choose_value', 'goad', 'attacks_player', 'suspect', 'solve', 'soulbond_pair', 'game_result', 'process', 'kinship', 'reveal_choose', 'fateseal', 'extirpate', 'meld',
    'become_prepared', 'become_unprepared', 'end_turn', 'reveal_random', 'reveal_as_drawn', 'reveal_drawn', 'shuffle_zones', 'extra_land', 'clash', 'piles', 'mana_trigger_this_turn', 'look_at_top', 'look_face_down', 'turn_face_up', 'reselect_attack', 'put_counters', 'ninjutsu', 'move_counters', 'myriad', 'encore', 'miracle_cast',
    'harness', 'haunt', 'ring_tempts', 'venture', 'take_initiative', 'reveal_until', 'give_gift', 'become_blocked', 'become_copy', 'extra_combat', 'pay_energy', 'phase_out', 'phase_out_proliferated', 'return_from_each_graveyard', 'chain_copy', 'lock_untap', 'unlock', 'must_block', 'unattach', 'end_aura', 'collect_evidence', 'planeswalk', 'ignore_this', 'remove_from_combat', 'prevent_chosen_source', 'cant_block_attacker', 'untap_chosen', 'craft_return', 'damage_unpreventable', 'roll_die', 'vote', 'wish', 'repeat', 'process_steps', 'repeat_process', 'flip', 'prohibit_casting', 'retarget', 'player_effect', 'choose_one', 'blight', 'forage', 'reflexive', 'next_spell', 'double_counters', 'swap_graveyard', 'next_draw_instead', 'sylvan_library', 'cast_from_hand', 'reveal_top', 'wheel', 'each_deals', 'keep_choose', 'turn_trigger', 'cast_paid', 'reanimate_attach', 'sacrifice_linked', 'delayed_leave', 'airbend', 'tempting_offer', 'exchange_with_card', 'exile_chosen', 'control_player', 'adapt', 'adapt_freely', 'end_combat', 'secret_numbers', 'note_mana', 'encode', 'put_sticker', 'doesnt_enter', 'spare', 'trade_blocks',
  ],
  conditions: [
    'draft_noted', 'whole_pool', 
    'made_aura', 'ignored', 'exploited',
    'extra_turn', 'greatest_power', 'kicked', 'cast_by_you', 'self_tapped', 'your_turn', 'count', 'life', 'hand', 'graveyard', 'this_turn', 'happened', 'spells_last_turn',
    'counters', 'is', 'has_attached', 'monstrous', 'harnessed', 'and', 'opponents', 'monarch', 'class_level', 'paid', 'arrived_since_upkeep', 'renowned', 'day_night', 'saddled', 'max_speed', 'extra_turn', 'solved', 'paired', 'has_designation', 'compare_stats', 'won_flip', 'cast_this_way', 'first_step', 'step', 'prepared', 'won_clash', 'ring_bearer', 'chose_other_ring_bearer', 'completed_dungeon', 'initiative',
    'top_card', 'was_starting_player', 'most_permanents', 'later_turn', 'poison', 'different_powers', 'total_power', 'entered_this_turn', 'or', 'amount', 'combat_damage_by', 'discarded_this_turn', 'votes', 'opponent_has_more', 'attacked_with', 'entry_is', 'was_type', 'was_attacking', 'had_keyword', 'not', 'early_turn', 'crewed_by', 'distinct_names', 'unique_name', 'greatest_mv', 'first_combat', 'cast_in_main_phase', 'cast_off_sorcery_timing', 'chosen_word', 'assisted', 'most_of', 'lki_was', 'cast_named_before', 'same_name', 'ability_resolutions', 'attacking_you', 'controlled_it', 'spent_colors', 'attack_power', 'activated_times', 'tribute_paid', 'meld_pair', 'most_common_color', 'controlled_at_cast', 'kicked_with',
    'as_player', 'player_is_you', 'caused', 'damaged', 'came_from', 'revealed', 'cards_above', 'alike', 'attacked_last_turn', 'just',
  ],
  statics: [
    'covers', 'color_words', 'reroll_dice', 'exchange_roll', 'colorless_sources', 'hush_graveyards', 'settles_as_cast', 'may_skip_turn', 'more_names', 'full_text_of_top', 'planar_deck', 'drafted', 'ante_only', 'min_deck_size', 'starting_hand', 'deck_without', 'extra_opening_hand', 'starting_player', 'choose_before_game', 
    'after_roll', 'spend_only', 'keeps_counters', 'host_spared', 'untap_instead', 'counter_limit', 'life_per_target', 'ability_extra_cost', 'counted_as',
    'look_exiled', 'cast_target', 'cost_ban', 'ignore_hexproof', 'attack_direction', 'mode_cost', 'starting_deck',
    'enters_copying', 'as_attached', 'commander_color', 'circled_colors',
    'x_color', 'ignore_landwalk', 'designation', 'commander_tax_life',
    'enters_tapped', 'enters_with_counters', 'continuous', 'additional_cost', 'splice_cost', 'additional_cost_choice', 'additional_mana', 'top_permission', 'graveyard_to_exile', 'player_rule', 'as_enters', 'deck_rule',
    'cost_modifier', 'attach_only', 'replace_quantity', 'exile_instead', 'discard_instead', 'does_instead', 'cast_option', 'play_pass', 'resolve_to_hand', 'rebound', 'enters_day', 'as_enters', 'as_cast', 'notes_exiled', 'swap_opening_hand', 'castable_while_searching', 'enters_then', 'assembles_two', 'spell_extra_cost', 'sticker', 'per_target_cost', 'enters_prepared', 'graveyard_to_library', 'exert_option', 'begin_on_battlefield', 'dungeon_entry', 'gift_spell', 'cast_restriction', 'cast_prohibition', 'attack_tax', 'enter_tapped_others', 'enter_counters_others', 'uncounterable', 'draw_replacement', 'trigger_extra', 'prevent_damage', 'token_one_of_each', 'grant_escape', 'grant_retrace', 'target_life_tax', 'ability_cost_reduction', 'mana_multiplier', 'combat_limit', 'spell_keyword', 'enter_untapped_others', 'unpreventable', 'search_control', 'search_exile', 'redirect_damage', 'graveyard_cast', 'phyrexian_grant', 'cant_enter', 'enter_exile_uncast', 'as_transforms', 'flash_if', 'special_action_discount', 'exile_play', 'opening_reveal', 'face_up_cost', 'spell_cost_floor', 'lands_make', 'mana_ability_cost', 'encoded', 'x_range',
  ],
  triggers: [
    'enters', 'dies', 'leaves', 'attacks', 'blocks', 'becomes_blocked', 'deals_combat_damage', 'phase', 'cast', 'gain_life', 'draw', 'damage_prevented',
    'becomes_target', 'deals_damage', 'dealt_damage', 'player_dealt_damage', 'lose_life', 'chapter', 'becomes_level',
    'player_attacked', 'mutates', 'turned_face_up', 'last_counter_removed', 'day_night_changed', 'either', 'becomes_tapped', 'state', 'activate', 'exerted', 'clashed', 'put_into_graveyard', 'graveyard_to_hand', 'put_into_command',
    'you_attack', 'unblocked', 'combat_damage_batch', 'leave_graveyard', 'discard', 'scry', 'counters_put', 'sacrificed',
    'did', 'becomes_attached',
    'control_lost', 'puts_sticker', 'becomes_monstrous', 'copies', 'ring_tempted', 'room', 'dungeon_completed', 'crime', 'expend', 'transforms', 'unlock_door', 'fully_unlocked', 'die_rolled', 'reflexive', 'mana_spent', 'tapped_for_mana', 'land_played', 'searched', 'counters_spell', 'spell_countered', 'proliferated', 'control_gained', 'explores', 'coin_flipped', 'unattached', 'milled', 'became_monarch', 'counters_removed',
  ],
  costs: ['reveal_chosen', 'exert_self', 'tap_self', 'sacrifice_self', 'pay_life', 'discard_self', 'sacrifice', 'discard', 'exile_self', 'pay_energy', 'crew', 'exile_cards', 'remove_counters_self', 'station', 'return_unblocked', 'tap_creatures', 'craft', 'collect_evidence', 'return_permanents', 'reveal_from_hand', 'behold', 'blight', 'forage', 'exile_self_hand', 'discard_hand', 'exile_self_battlefield', 'put_counters_self', 'mill', 'return_self', 'remove_counters', 'process', 'exile_top', 'unattach_self', 'gain_life_others', 'put_cards', 'put_self', 'reveal_self', 'roll_die'],
  /** Counted amounts (AmountExpr kinds). */
  amounts: ['stored_results', 'down_to_one', 'upkeep_mana', 'targets_mana_value', 'highest_noted', 'stickers', 'spent_on_x', 'modes_chosen', 'lost_mana', 'noted_this_turn', 'noted_types', 'starting_deck', 'grouped_this_turn', 'ability_mana', 'life_as_turn_began', 'hand_as_turn_began', 'bends_this_turn', 'attractions_visited', 'untapped_lands_as_turn_began', 'excess_this_turn', 'sharing_mana_value', 'regenerated_this_turn', 'dilemmas_faced', 'controlled_at_cast', 'cycled_this_game', 'damage_sources', 'dungeons_completed', 'energy_spent_this_turn', 'counters_you_put', 'chosen_number', 'dice_rolled_this_turn', 'fewest', 'least', 'mana_symbols', 'distinct_mana_costs', 'counters_put_this_way', 'spells_cast_this_game', 'starting_life', 'power_of_two', 'count', 'happened', 'cards', 'stat', 'life', 'counters', 'players', 'devotion', 'x', 'event', 'cast_before', 'commander_casts', 'kicks', 'party', 'life_lost', 'opponents_attacked', 'colors_spent', 'cost_lki', 'paid_times', 'domain', 'card_types', 'blockers', 'die_result', 'votes', 'count_of', 'mana_from', 'greatest', 'discarded_this_way', 'types_in_common', 'spells_cast_this_turn', 'colors_among', 'commander_colors', 'total_power', 'moved_this_way', 'damage_this_way', 'life_this_turn', 'excess_this_way', 'mana_spent', 'sum', 'max', 'unspent_mana', 'attackers_this_turn', 'distinct_mana_values', 'drawn_this_turn', 'tapped_this_way', 'counters_among', 'counters_removed', 'attacks_this_turn', 'convoked', 'sacrificed_to_cast', 'discover_shortfall', 'source_damage_this_turn', 'entered_this_turn', 'discarded_this_turn', 'distinct_names', 'flips_won', 'speed', 'drawn_this_way', 'creature_types_among', 'distinct_powers', 'most_sharing_type', 'ability_resolutions', 'countered_this_way', 'devoured', 'accepted_this_way', 'highest_chosen', 'sticker_vowels', 'mutations', 'revealed', 'damage_taken', 'unlocked_doors', 'keywords_among', 'color_pairs_among', 'type_words', 'ring_tempted'],
  /** Keyword abilities (CR 702) the engine applies. Others are recorded but resolved by players. */
  keywords: [
    'hidden_agenda', 'double_agenda', 'space_sculptor',
    'flying', 'first_strike', 'double_strike', 'deathtouch', 'defender', 'flash', 'haste', 'hexproof', 'hexproof_from',
    // Vines of Vastwood, Canopy Cover: "can't be the target of spells or abilities your opponents control" — `you` is the
    // granting effect's controller.
    'untargetable_by_opponents',
    // Shanna, Sisay's Legacy: "can't be the target of abilities your opponents control" (see KeywordInstance.by).
    'untargetable',
    'indestructible', 'lifelink', 'menace', 'reach', 'trample', 'trample_over_planeswalkers', 'vigilance', 'fear', 'intimidate', 'shroud', 'skulk',
    'horsemanship', 'protection', 'landwalk', 'infect', 'wither', 'toxic', 'shadow', 'enchant', 'devoid', 'changeling',
    'flashback', 'convoke', 'delve', 'improvise', 'morph', 'megamorph', 'disguise', 'foretell', 'plot', 'suspend', 'madness', 'rebound', 'split_second', 'epic', 'daybound', 'nightbound', 'start_your_engines', 'sunburst',
    // Playtest cards: a lore counter in the end step, no abilities as far as others ask, and damage that proliferates.
    'bedtime_story', 'deworded', 'proliferatelink', 'tantrum', 'hope',
    // Deck-construction rules only (CR 702.124, 702.124h–k): nothing to do during a game.
    'partner', 'friends_forever', 'choose_a_background', 'doctor_s_companion',
    'kicker', 'multikicker', 'partner_with',
    // CR 702.132a: assist lets another player help pay — never required, so casting without it is always legal.
    'assist',
    // CR 702.127a: aftermath halves are cast from the graveyard (in the engine's casting rules).
    'aftermath',
    // CR 702.150a: compleated — two fewer loyalty counters for each Phyrexian symbol paid with life (in the engine's entering).
    'compleated',
    // CR 702.103: cast bestowed as an Aura (in the engine's casting and state-based rules).
    'bestow',
    // CR 702.140, 730: cast onto a creature it merges with (in the engine's casting, resolving and leaving rules).
    'mutate',
    // CR 702.190: cast during your declare blockers step by returning an unblocked attacker.
    'sneak',
    // CR 702.89a (umbra armor, formerly totem armor): a destruction replacement, in the engine's destroy.
    'umbra_armor', 'totem_armor',
    // CR 702.94a (miracle), 702.119a (emerge), 702.154a (enlist): in the engine's drawing, casting and attacking rules.
    'miracle', 'emerge', 'enlist', 'phasing',
    // CR 702.48a: in the engine's casting rules (the filter: what may be sacrificed).
    'offering',
    // CR 702.155: read ahead, in the engine's Saga rules; CR 702.52: dredge, in its drawing rules.
    'read_ahead', 'dredge',
    // CR 702.180: harmonize, in the engine's casting rules (castOptions); CR 702.120: escalate, in its costs.
    'harmonize', 'escalate',
    // CR 702.47: splice, in the engine's casting rules.
    'splice',
    // CR 702.22: bands, in the engine's attacking, blocking and combat damage rules.
    'banding', 'bands_with_other',
    // CR 702.102: fuse — both halves of a split card cast from the hand (castOptionsFor).
    'fuse',
  ],
} as const;

/** Whether the engine applies this keyword instance (some need a parameter it understands). */
export function keywordSupported(kw: KeywordInstance): boolean {
  // Defined by abilities the compiler read from the CR (prowess, cycling, equip…).
  if (kw.abilities?.length) return true;
  if (!(CORE_NODES.keywords as readonly string[]).includes(kw.id)) return false;
  // CR 702.124j: partner with's deck rule needs nothing, but its trigger must have compiled.
  if (kw.id === 'partner_with') return false;
  // Enchant with a quality the compiler could read; flashback with a mana cost.
  if (kw.id === 'enchant') return Boolean(kw.filter || kw.player);
  // CR 702.16a / 702.11d: protection and hexproof from qualities the engine can tell apart.
  // (Eon Frolicker: "from that player", said by a filter.)
  if (kw.id === 'protection' || kw.id === 'hexproof_from') return Boolean(kw.filter || (kw.text && qualitiesRead(kw.text)));
  if (kw.costIsManaCost && ['flashback', 'madness', 'miracle', 'foretell', 'harmonize', 'sneak', 'emerge'].includes(kw.id)) return true;
  // CR 702.33c: "Kicker {1}{U} and/or {B}" — two kicker costs.
  if (kw.id === 'kicker' && kw.cost && /^(\{[^}]+\})+ and\/or (\{[^}]+\})+$/.test(kw.cost)) return true;
  if (['flashback', 'kicker', 'multikicker', 'morph', 'megamorph', 'disguise', 'foretell', 'plot', 'madness', 'bestow', 'mutate', 'sneak', 'miracle', 'emerge', 'harmonize', 'escalate', 'splice'].includes(kw.id)) return Boolean(kw.cost && /^(\{[^}]+\})+$/.test(kw.cost));
  // Suspend N—[cost]
  if (kw.id === 'suspend') return Boolean(kw.n && kw.cost && /^(\{[^}]+\})+$/.test(kw.cost));
  return true;
}

/** What `lki_was` can ask of something as it was when it was sacrificed, discarded or exiled (`lki_fits` in the engine). */
export const WAS_FILTER: readonly string[] = ['types', 'allTypes', 'notTypes', 'subtypes', 'allSubtypes', 'notSubtypes', 'supertypes', 'notSupertypes', 'colors', 'notColors', 'colorless', 'multicolored', 'token', 'commander'];

/**
 * What of a face's compiled abilities the engine wouldn't carry out, though the line was read — each counts as a line
 * players resolve by hand (the card isn't fully automatic):
 *   - a mode of a modal ability that wasn't compiled ("• text");
 *   - a token it makes with text that wasn't compiled (CR 111.4), or a keyword the engine can't run;
 *   - a keyword it gives something, or that a copy it makes has, that the engine can't run — whichever part of the
 *     grammar built it: a bare `{ id: 'banding' }` would sit in the card's data and do nothing;
 *   - a question about what something was that the engine doesn't remember (`WAS_FILTER`);
 *   - one sentence of an ability the engine otherwise carries out, left to the player (`byHand`).
 */
export function manualModes(face: FaceDef): string[] {
  const modes = face.abilities.flatMap((a) => (a.kind === 'static' ? [] : (a.modes?.options ?? []).filter((m) => m.manual).map((m) => `• ${m.text}`)));
  const tokens: string[] = [];
  const idle: string[] = [];
  const walk = (v: unknown): void => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) return v.forEach(walk);
    const { type, filter, of } = v as { type?: string; filter?: object; of?: unknown };
    if (type === 'lki_was') for (const x of [...Object.keys(filter ?? {}).filter((f) => !WAS_FILTER.includes(f) && f !== 'suspected'), ...(of ? ['of'] : [])]) idle.push(`What it was: ${x}`);
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      // (A keyword on it that the engine can't run counts too: Errand of Duty's Knight "with banding".)
      const token = k === 'token' && x && typeof x === 'object' ? (x as { name?: string; unparsed?: string[]; manualKeywords?: string[]; abilities?: unknown }) : null;
      if (token) {
        for (const u of [...(token.unparsed ?? []), ...(token.manualKeywords ?? [])]) tokens.push(`${token.name ?? 'Token'}: ${u}`);
        walk(token.abilities);
        continue;
      }
      if ((k === 'keywords' || k === 'keywordsIfLacking') && Array.isArray(x)) {
        for (const kw of x) if (kw && typeof kw === 'object' && typeof (kw as KeywordInstance).id === 'string' && !keywordSupported(kw as KeywordInstance)) idle.push(`Keyword: ${(kw as KeywordInstance).id.replace(/_/g, ' ')}`);
      }
      walk(x);
    }
  };
  walk(face.abilities);
  walk(face.keywords);
  return [...modes, ...tokens, ...idle, ...byHand(face.abilities), ...byHand(face.keywords)];
}

/**
 * The sentences in these abilities that the engine leaves to the player: each a `manual` step among the effects of an
 * ability it otherwise carries out — it does the rest, stops there, and asks for that sentence to be done by hand.
 */
export function byHand(abilities: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) return v.forEach(walk);
    const node = v as { type?: unknown; text?: unknown };
    if (node.type === 'manual' && typeof node.text === 'string') out.push(node.text);
    Object.values(v).forEach(walk);
  };
  walk(abilities);
  return out;
}

/** A face's abilities, including those its keywords stand for. */
export function faceAbilities(face: FaceDef): AbilityNode[] {
  return [...face.abilities, ...face.keywords.flatMap((k) => k.abilities ?? [])];
}

/** Every node tag used by one ability, by kind — for checking the CORE_NODES invariant. */
export function nodeTags(a: AbilityNode): { effects: string[]; statics: string[]; triggers: string[]; costs: string[]; conditions: string[]; amounts: string[] } {
  const out = { effects: [] as string[], statics: [] as string[], triggers: [] as string[], costs: [] as string[], conditions: [] as string[], amounts: [] as string[] };
  // Counted amounts sit in an effect's own fields ("amount", "power"…).
  const amounts = (e: EffectNode) => {
    for (const v of Object.values(e)) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      const kind = (v as { kind?: unknown }).kind;
      // An ability in a field (overload's spell) isn't an amount; its nodes are walked by nested().
      if (typeof kind === 'string' && !['spell', 'activated', 'triggered', 'static'].includes(kind)) out.amounts.push(kind);
    }
  };
  const cond = (c: ConditionNode) => {
    out.conditions.push(c.type);
    if (c.type === 'and') for (const part of c.all as ConditionNode[]) cond(part);
  };
  // Abilities an effect gives something: quoted ones granted ("gains "…""), an emblem's, a token's.
  const nested = (e: EffectNode) => {
    const token = e.token as FaceDef | undefined;
    const kws = [...((e.keywords as KeywordInstance[] | undefined) ?? []), ...(token?.keywords ?? []), ...(((e.except ?? e.copyExcept) as CopyExcept | undefined)?.keywords ?? [])];
    const inner = [...((e.abilities as AbilityNode[] | undefined) ?? []), ...(token?.abilities ?? []), ...kws.flatMap((k) => k.abilities ?? []), ...(e.spell ? [e.spell as AbilityNode] : [])];
    for (const n of inner) {
      const t = nodeTags(n);
      for (const k of Object.keys(out) as (keyof typeof out)[]) out[k].push(...t[k]);
    }
  };
  const visit = (list: EffectNode[] | undefined) => {
    for (const e of list ?? []) {
      out.effects.push(e.type);
      amounts(e);
      nested(e);
      for (const key of ['effects', 'then', 'else', 'action', 'theirs', 'mine']) if (Array.isArray(e[key])) visit(e[key] as EffectNode[]);
      if (e.cond) cond(e.cond as ConditionNode);
    }
  };
  if (a.kind === 'triggered' && a.condition) cond(a.condition);
  // "Whenever ~ attacks while …": a condition of the trigger itself.
  if (a.kind === 'triggered' && a.trigger.while) cond(a.trigger.while as ConditionNode);
  if (a.gate) cond(a.gate);
  if (a.kind === 'activated' && a.activateIf) cond(a.activateIf);
  if (a.kind === 'static') {
    out.statics.push(a.effect.type);
    amounts(a.effect);
    if (a.effect.condition) cond(a.effect.condition as ConditionNode);
    if (a.effect.unless) cond(a.effect.unless as ConditionNode);
    if (a.effect.type === 'additional_cost') out.costs.push((a.effect.cost as EffectNode).type);
    if (a.effect.type === 'additional_cost_choice') for (const c of a.effect.options as Cost[]) out.costs.push(...(c.other ?? []).map((x) => x.type));
    nested(a.effect);
  }
  else {
    visit(a.effects);
    for (const m of a.modes?.options ?? []) visit(m.effects);
    if (a.kind === 'triggered') out.triggers.push(a.trigger.type, ...(((a.trigger.of as TriggerNode[] | undefined) ?? []).map((t) => t.type)));
    if (a.kind === 'activated') for (const c of a.cost.other ?? []) out.costs.push(c.type);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export type ImageSize = 'small' | 'normal' | 'large' | 'png' | 'art_crop' | 'border_crop';

export const SCRYFALL_IMAGE_HOST = 'https://cards.scryfall.io';

/** Rebuilds a Scryfall image URL from the compact path stored on a face. */
export function imageUrl(path: string, size: ImageSize = 'normal'): string {
  const fixed = size === 'png' ? path.replace(/\.jpg(\?|$)/, '.png$1') : path;
  return `${SCRYFALL_IMAGE_HOST}/${size}/${fixed}`;
}

/** Removes parenthesised reminder text, which has no rules meaning. */
export function stripReminder(line: string): string {
  return line.replace(/\s*\([^()]*\)/g, '').trim();
}

/** How the engine treats one printed oracle line ('partly': it runs the line but for one sentence, done by hand). */
export type LineStatus = 'auto' | 'manual' | 'partly' | 'reminder';

/**
 * Pairs each printed oracle line with whether the engine runs it or a player resolves it — and, for a line it runs
 * but for one sentence, that sentence (`byHand`).
 */
export function annotateOracle(face: FaceDef): { text: string; status: LineStatus; byHand?: string[] }[] {
  const unparsed = new Set([...face.unparsed, ...(face.manualKeywords ?? [])]);
  const partly = new Map(face.abilities.map((a) => [stripReminder(a.text), byHand(a)] as const).filter(([, sentences]) => sentences.length));
  return face.oracle
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((text) => {
      const core = stripReminder(text);
      const sentences = partly.get(core);
      const status: LineStatus = core === '' ? 'reminder' : unparsed.has(core) ? 'manual' : sentences ? 'partly' : 'auto';
      return { text, status, ...(status === 'partly' ? { byHand: sentences! } : {}) };
    });
}

/**
 * Dungeons start outside the game (CR 309.2), Attractions in a deck of their own (CR 717.2), and sticker sheets aren't cards
 * (CR 123.2): every game knows them, besides the cards of its decks.
 */
export const startsOutside = (c: CardDef): boolean => {
  const f = c.faces[0];
  return !!f && (f.types.includes('Dungeon') || f.types.includes('Stickers') || (f.subtypes.includes('Attraction') && c.automation === 'full'));
};

/** Name used to refer to a card in its own oracle text ("Kinnan" for "Kinnan, Bonder Prodigy"). */
export function shortName(name: string): string {
  const comma = name.indexOf(',');
  return comma > 0 ? name.slice(0, comma) : name;
}

import { cardTypePlural, readQuality, splitQualities, SUBTYPES } from '@mtg/schema';
import { CREATURE_TYPES, isCreatureType } from './creature-types.js';
import { stickeredName } from './stickers.js';
import { isRingBearer } from './ring.js';
import type {
  AbilityNode,
  ActivatedAbility,
  Amount,
  AmountExpr,
  CardDef,
  Color,
  CombatRules,
  ConditionNode,
  ContinuousEffectNode,
  FaceDef,
  KeywordInstance,
  ObjectFilter,
  ZoneWord,
  Ref,
  RuleFlag,
  StaticAbility,
  TriggeredAbility,
} from '@mtg/schema';
import { evalCondition } from './conditions.js';
import { allPrinted, ALSO_PLAYER, inGame } from './kinds.js';
import { amountOf } from './resolve.js';
import { attacksBy, casts, damageDealt, dealtBy, putIntoGraveyard } from './history.js';
import type { AttackTarget, GameObject, GameState, LKIStats, ManaColor, ObjectRef, PlayerId } from './types.js';
import { abilitySources, battlefieldZcc, faceOf, manaValueOf, nameOf, pairedPartner } from './zones.js';

/**
 * CR 106.12b: Mana Reflection, Nyxbloom Ancient — "If you tap a permanent for mana, it produces three times as much of
 * that mana instead." How many times as much a player's permanents produce when tapped for mana (they multiply).
 */
export function manaMultiplier(g: GameState, player: PlayerId, tapped: GameObject): number {
  const m = manaMultipliers(g, player);
  return m.basicLand === 1 ? m.any : m.any * (isBasicLand(g, tapped) ? m.basicLand : 1);
}

/** Virtue of Strength: "If you tap a basic land for mana, …" — that factor, and the one for any permanent. */
export function manaMultipliers(g: GameState, player: PlayerId): { any: number; basicLand: number } {
  const out = { any: 1, basicLand: 1 };
  for (const [s, a] of staticsOf(g, 'mana_multiplier')) {
    if (s.zone !== 'battlefield' || s.controller !== player) continue;
    out[a.effect.basicLand ? 'basicLand' : 'any'] *= Math.max(1, Number(a.effect.factor ?? 1));
  }
  return out;
}

export function isBasicLand(g: GameState, o: GameObject): boolean {
  const c = chars(g, o);
  return c.supertypes.includes('Basic') && c.types.includes('Land');
}

/** CR 700.9: it has a counter on it, is equipped, or is enchanted by an Aura its controller controls. */
export function isModified(g: GameState, o: GameObject): boolean {
  if (Object.values(o.counters).some((n) => n > 0)) return true;
  if (o.zone !== 'battlefield') return false;
  return g.zones.battlefield.some((id) => {
    const a = g.objects[id]!;
    if (a.attachedTo?.id !== o.id || a.attachedTo.zcc !== o.zcc) return false;
    // The printed subtypes: an attachment's own characteristics may depend on what's modified (no loops).
    const sub = faceOf(g, a).subtypes;
    return sub.includes('Equipment') || (sub.includes('Aura') && a.controller === o.controller);
  });
}

// ---------------------------------------------------------------------------
// Characteristics through the layer system (CR 613)
// ---------------------------------------------------------------------------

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

/** CR 122.1b: keyword counters the engine applies (each a keyword it knows). */
const KEYWORD_COUNTERS = new Set(['flying', 'first_strike', 'double_strike', 'deathtouch', 'haste', 'hexproof', 'indestructible', 'lifelink', 'menace', 'reach', 'shadow', 'trample', 'vigilance']);
export const isKeywordCounter = (k: string): boolean => KEYWORD_COUNTERS.has(k);

/** One continuous effect that might apply, with what's needed to order and scope it. */
interface ActiveEffect {
  timestamp: number;
  /** It's about spells ("Instant and sorcery spells you control have lifelink"). */
  spells?: true;
  /** Layer 7c: how much it adds to power and toughness (counted as needed). */
  /** `o`: the object it's applied to — for amounts counted per object (Coat of Arms). */
  pt?: (o: GameObject) => [number, number];
  /** Layer 7a / 7b: what it sets power and toughness to (null: leaves that one alone). */
  set?: { layer: '7a' | '7b'; pt: (o: GameObject) => [number | null, number | null] };
  /** Layer 4: types it becomes (CR 205.1b: replacing the old ones unless retained); `lose`: types it stops having. */
  types?: { types: string[]; subtypes: string[]; retain: boolean; lose?: string[]; supertypes?: string[] };
  /** Witness Protection: the name it has instead. */
  name?: string;
  /** Layer 5: colors it becomes. */
  colors?: Color[];
  /** Layer 5: colors it gets in addition to its own. */
  addColors?: Color[];
  /** Layer 4: creature types it becomes; land types it becomes (CR 305.7). */
  creatureTypes?: string[];
  landTypes?: string[];
  /** Layer 6: "loses all abilities". */
  loseAbilities?: true;
  /** Layer 6: "loses flying" — those keywords. */
  loseKeywords?: string[];
  /** "can't have or gain hexproof": removed after every grant, whatever its timestamp. */
  cantHave?: string[];
  keywords?: KeywordInstance[];
  /** "has all activated abilities of …": worked out where it applies. */
  borrows?: () => KeywordInstance[];
  rules?: readonly RuleFlag[];
  combat?: CombatRules;
  /** Layer 7d: switch power and toughness. */
  switchPT?: true;
  /** Tetsuko Umezawa: "Creatures you control with power or toughness 1 or less can't be blocked" — which creatures is
   * decided by their power and toughness after layer 7, so these rules and keywords are applied last. */
  ptGated?: true;
  /** The objects it can apply to, where it names them (the permanent it's on, what that's attached to, the target it was locked to). */
  only?: string[];
  /** Does it apply to `o`, whose characteristics so far are `c`? */
  applies(o: GameObject, c: Characteristics): boolean;
}

/** Which card type each kind of subtype goes with (CR 205.3). */
const SUBTYPE_OF_TYPE: Record<string, keyof typeof SUBTYPES> = { Creature: 'creature', Land: 'land', Artifact: 'artifact', Enchantment: 'enchantment', Planeswalker: 'planeswalker', Instant: 'spell', Sorcery: 'spell', Kindred: 'creature' };
function subtypeKind(s: string): keyof typeof SUBTYPES | undefined {
  return (Object.keys(SUBTYPES) as (keyof typeof SUBTYPES)[]).find((k) => SUBTYPES[k].includes(s)) ?? (isCreatureType(s) ? 'creature' : undefined);
}
const LAND_TYPES: readonly string[] = SUBTYPES.land;

/**
 * Maskwood Nexus: "The same is true for creature spells you control and creature cards you own that aren't on the
 * battlefield." — every creature type, from a permanent's static ability (CR 604.1: it works in other zones' cards).
 */
let elsewhereMemo: { g: GameState; key: string; creatureTypes: Set<PlayerId>; artifacts: Set<PlayerId> } | null = null;
const NOWHERE = { creatureTypes: new Set<PlayerId>(), artifacts: new Set<PlayerId>() };
/** The players whose cards and spells everywhere have more types: every creature type (Maskwood Nexus), artifact (Encroaching Mycosynth). */
function elsewhere(g: GameState): { creatureTypes: Set<PlayerId>; artifacts: Set<PlayerId> } {
  // Rare: worked out once per state.
  if (!inGame(g, 'continuous:elsewhere')) return NOWHERE;
  const key = `${g.clock}|${g.nextId}|${g.zones.battlefield.length}`;
  if (elsewhereMemo?.g === g && elsewhereMemo.key === key) return elsewhereMemo;
  const out = { g, key, creatureTypes: new Set<PlayerId>(), artifacts: new Set<PlayerId>() };
  for (const id of g.zones.battlefield) {
    const src = g.objects[id]!;
    for (const a of printedStatics(faceOf(g, src), 'continuous')) {
      const add = (a.effect as ContinuousEffectNode).addTypes;
      if (!add?.elsewhere) continue;
      if (add.allCreatureTypes) out.creatureTypes.add(src.controller);
      if (add.types.includes('Artifact')) out.artifacts.add(src.controller);
    }
  }
  return (elsewhereMemo = out);
}

/** Off the battlefield: "permanent spells you control and nonland permanent cards you own" that are artifacts too (Encroaching Mycosynth). */
function artifactElsewhere(g: GameState, o: GameObject, types: readonly string[]): boolean {
  return !types.includes('Land') && types.some((t) => t === 'Creature' || t === 'Enchantment' || t === 'Planeswalker' || t === 'Battle') && elsewhere(g).artifacts.has(o.zone === 'stack' ? o.controller : o.owner);
}

function moreTypesElsewhere(g: GameState, o: GameObject, c: Characteristics): void {
  if (!c.types.includes('Artifact') && artifactElsewhere(g, o, c.types)) c.types = [...c.types, 'Artifact'];
  if (c.types.includes('Creature') && elsewhere(g).creatureTypes.has(o.zone === 'stack' ? o.controller : o.owner)) c.subtypes = [...new Set([...c.subtypes, ...CREATURE_TYPES])];
}

/** The characteristics printed on a face. (The lists of types and colors are the face's own: a change is a new list.) */
function printed(face: FaceDef): Characteristics {
  return {
    name: face.name,
    types: face.types,
    // CR 702.73a / CR 604.3: changeling is a characteristic-defining ability — every creature type.
    subtypes: indexOf(face).changeling ? [...new Set([...face.subtypes, ...CREATURE_TYPES])] : face.subtypes,
    supertypes: face.supertypes,
    colors: face.colors,
    keywords: [...face.keywords],
    power: Number(face.power ?? 0) || 0,
    toughness: Number(face.toughness ?? 0) || 0,
    rules: new Set(),
    combat: [],
    hasPT: face.power !== undefined,
  };
}

/**
 * A keyword a card outside the battlefield has from an effect: "target instant or sorcery card in your graveyard
 * gains flashback" (a resolved effect locked to that card, CR 611.2c) or "Each instant and sorcery card in your
 * graveyard has flashback" (a static ability of a permanent).
 */
export function grantedKeywordOff(g: GameState, o: GameObject, id: string): KeywordInstance | undefined {
  for (const e of g.effects) {
    const k = e.keywords?.find((x) => x.id === id);
    if (k && e.objects.some((r) => r.id === o.id && r.zcc === o.zcc)) return k;
  }
  if (!inGame(g, 'continuous:keywords')) return undefined;
  for (const [src, a] of staticsOf(g, 'continuous')) {
    const e = a.effect as ContinuousEffectNode;
    if (src.zone !== 'battlefield' || e.condition) continue;
    const k = e.keywords?.find((x) => x.id === id);
    if (!k || e.affected.ref !== 'all') continue;
    if (matchesFilter(g, o, (e.affected as { filter: ObjectFilter }).filter, { controller: src.controller, source: src })) return k;
  }
  return undefined;
}

/** CR 205.3m / 702.73a: its creature types (changeling: all of them). */
export function creatureTypesOf(c: Characteristics): readonly string[] {
  return c.keywords.some((k) => k.id === 'changeling') ? CREATURE_TYPES : c.subtypes.filter(isCreatureType);
}

/** CR 205.3m / 702.73a: whether it has a creature type one of this player's commanders has (changeling: all of them). */
function sharesTypeWithCommander(g: GameState, c: Characteristics, player: PlayerId | undefined): boolean {
  const kinds = (x: Characteristics) => (x.keywords.some((k) => k.id === 'changeling') ? CREATURE_TYPES : x.subtypes.filter(isCreatureType));
  const mine = kinds(c);
  if (!mine.length) return false;
  for (const o of Object.values(g.objects)) {
    if (!o.commander || o.owner !== player || o.spellCopy) continue;
    const theirs = kinds(chars(g, o));
    if (theirs.some((t) => mine.includes(t))) return true;
  }
  return false;
}

/** Abilities a keyword stands for (compiled from its CR 702 definition), e.g. prowess's trigger. */
export function keywordAbilities(keywords: KeywordInstance[]): AbilityNode[] {
  return keywords.flatMap((k) => k.abilities ?? []);
}

/** What's printed on a face, sorted once: a face never changes during a game (clone.ts), so this is kept with it. */
interface FaceIndex {
  all: readonly AbilityNode[];
  /** Its static abilities by the kind of effect they have. */
  statics: ReadonlyMap<string, readonly StaticAbility[]>;
  /** Its triggered abilities by what they trigger on. */
  triggers: ReadonlyMap<string, readonly TriggeredAbility[]>;
  gated: boolean;
  changeling: boolean;
  /** What a card with this face is away from the battlefield and the stack, if that never changes: no ability of its own says otherwise. */
  away: Characteristics | null;
  /** What a permanent with this face is while nothing changes it. */
  plain: Characteristics | null;
  /** The activated abilities (mana abilities apart) it can use from each zone, while it has just what's printed. */
  usable: Map<string, readonly ActivatedAbility[]>;
  /** And its mana abilities. */
  mana: Map<string, readonly ActivatedAbility[]>;
}
const FACE_INDEX = new WeakMap<FaceDef, FaceIndex>();
const NO_STATICS: readonly StaticAbility[] = [];
function indexOf(face: FaceDef): FaceIndex {
  const kept = FACE_INDEX.get(face);
  if (kept) return kept;
  const all = allPrinted(face);
  const statics = new Map<string, StaticAbility[]>();
  const triggers = new Map<string, TriggeredAbility[]>();
  for (const a of all) {
    if (a.kind === 'triggered') triggers.set(a.trigger.type, [...(triggers.get(a.trigger.type) ?? []), a]);
    if (a.kind !== 'static') continue;
    const list = statics.get(a.effect.type);
    if (list) list.push(a);
    else statics.set(a.effect.type, [a]);
    // Shalai: "You, planeswalkers you control, and other creatures you control have hexproof." — one about a player too.
    if (a.effect.type === 'continuous' && (a.effect as ContinuousEffectNode).alsoPlayer) statics.set(ALSO_PLAYER, [...(statics.get(ALSO_PLAYER) ?? []), a]);
  }
  const defines = (statics.get('continuous') ?? []).some((a) => {
    const e = a.effect as ContinuousEffectNode;
    return e.affected.ref === 'self' && (e.colors || e.setLayer === '7a');
  });
  const index: FaceIndex = { all, statics, triggers, gated: all.some((a) => a.gate), changeling: face.keywords.some((k) => k.id === 'changeling'), away: null, plain: null, usable: new Map(), mana: new Map() };
  if (Object.isFrozen(face)) {
    FACE_INDEX.set(face, index);
    const kept = (c: Characteristics): Characteristics => (Object.freeze(c.keywords), Object.freeze(c));
    if (!defines) index.away = kept(printed(face));
    // (An ability granted by its own text applies with it: applyGrantedStatics.)
    const c = printed(face);
    if (!c.keywords.some((k) => k.id === 'ability')) index.plain = kept({ ...c, basePower: c.power, baseToughness: c.toughness });
  }
  return index;
}

/** Printed abilities plus those of printed keywords — what static abilities come from (no granted ones, to avoid loops). */
export function printedAbilities(face: FaceDef): readonly AbilityNode[] {
  return indexOf(face).all;
}

/** Whether any triggered ability is printed on a face. */
export function hasPrintedTrigger(face: FaceDef): boolean {
  return indexOf(face).triggers.size > 0;
}

/** The static abilities printed on a face whose effect is of one kind ('player_rule', 'cost_modifier' …). */
export function printedStatics(face: FaceDef, type: string): readonly StaticAbility[] {
  return indexOf(face).statics.get(type) ?? NO_STATICS;
}

/**
 * Every static ability with one kind of effect that is working now, with the permanent (or emblem) it's on, in the order
 * their sources are in play — what "does anything say that …?" comes down to. A new kind of static ability is looked up
 * with this; most kinds are on no permanent in play, and then it costs next to nothing.
 */
export function staticsOf(g: GameState, type: string): Working<StaticAbility> {
  if (!inGame(g, type)) return NOBODYS;
  if (!stable || stable.g !== g) return onBoard(g, (face) => face.statics.get(type));
  const { statics, gated } = (stable.board ??= boardOf(g));
  // (Whether a gated ability is there depends on more than the board: it's asked each time.)
  return gated.has(type) ? onBoard(g, (face) => face.statics.get(type)) : (statics.get(type) ?? NOBODYS);
}

/** Every triggered ability of the permanents (and emblems) in play that triggers on one kind of thing, as staticsOf. */
export function triggersOf(g: GameState, on: string): Working<TriggeredAbility> {
  if (!inGame(g, `when:${on}`)) return NOBODYS;
  if (!stable || stable.g !== g) return onBoard(g, (face) => face.triggers.get(on));
  const { triggers, gated } = (stable.board ??= boardOf(g));
  return gated.has(`when:${on}`) ? onBoard(g, (face) => face.triggers.get(on)) : (triggers.get(on) ?? NOBODYS);
}

/** Abilities that are working now, each with the permanent (or emblem) it's on, in the order those are in play. */
type Working<A extends AbilityNode> = readonly (readonly [GameObject, A])[];
const NOBODYS: readonly never[] = [];

function onBoard<A extends AbilityNode>(g: GameState, of: (face: FaceIndex) => readonly A[] | undefined): Working<A> {
  const out: [GameObject, A][] = [];
  for (const id of abilitySources(g)) {
    const source = g.objects[id];
    if (!source) continue;
    const list = of(indexOf(faceOf(g, source)));
    if (!list?.length || (source.zone === 'battlefield' && lostAbilities(g).has(id))) continue;
    for (const a of list) if (gateOpen(g, source, a)) out.push([source, a]);
  }
  return out;
}

/** All the static and triggered abilities in play at once, by what they do or trigger on; and the kinds of which one is gated. */
interface Board {
  statics: Map<string, [GameObject, StaticAbility][]>;
  triggers: Map<string, [GameObject, TriggeredAbility][]>;
  gated: Set<string>;
}
function boardOf(g: GameState): Board {
  const out: Board = { statics: new Map(), triggers: new Map(), gated: new Set() };
  const add = <A extends AbilityNode>(to: Map<string, [GameObject, A][]>, source: GameObject, from: ReadonlyMap<string, readonly A[]>, prefix: string): void => {
    for (const [kind, list] of from) {
      let all = to.get(kind);
      if (!all) to.set(kind, (all = []));
      for (const a of list) {
        if (a.gate) out.gated.add(prefix + kind);
        all.push([source, a]);
      }
    }
  };
  for (const id of abilitySources(g)) {
    const source = g.objects[id];
    if (!source) continue;
    const { statics, triggers } = indexOf(faceOf(g, source));
    if ((!statics.size && !triggers.size) || (source.zone === 'battlefield' && lostAbilities(g).has(id))) continue;
    if (statics.size) add(out.statics, source, statics, '');
    if (triggers.size) add(out.triggers, source, triggers, 'when:');
  }
  return out;
}

/** Whether the object has a gated ability now: a Class level (CR 716.2a), a leveler's striation (CR 711.2a). */
export function gateOpen(g: GameState, o: GameObject, a: AbilityNode): boolean {
  if (!a.gate) return true;
  if (a.gate.type === 'class_level') return (o.classLevel ?? 1) >= Number(a.gate.min ?? 1);
  return evalCondition(a.gate, { g, controller: o.controller, source: o, events: [], targets: [], x: 0, memo: {} });
}

/** The abilities printed on an object (and its printed keywords) that it has right now. */
export function objectAbilities(g: GameState, o: GameObject): readonly AbilityNode[] {
  if (o.zone === 'battlefield' && lostAbilities(g).has(o.id)) return [];
  const { all, gated } = indexOf(faceOf(g, o));
  return gated ? all.filter((a) => gateOpen(g, o, a)) : all;
}

/** Every ability an object has now: printed, and those its current keywords stand for (granted ones too). */
export function abilitiesOf(g: GameState, o: GameObject): readonly AbilityNode[] {
  if (asPrinted(g, o)) return indexOf(faceOf(g, o)).all;
  const printedOnes = o.zone === 'battlefield' && lostAbilities(g).has(o.id) ? [] : faceOf(g, o).abilities.filter((a) => gateOpen(g, o, a));
  return [...printedOnes, ...keywordAbilities(chars(g, o).keywords)];
}

/** Whether an object has just what's printed on it: no effect applies to it, and none of its abilities is gated. */
function asPrinted(g: GameState, o: GameObject): boolean {
  const { plain, away, gated } = indexOf(faceOf(g, o));
  if (gated || o.zone === 'stack') return false;
  const c = chars(g, o);
  return o.zone === 'battlefield' ? c === plain && !lostAbilities(g).has(o.id) : c === away;
}

/**
 * The activated abilities, other than mana abilities, an object can use from where it is, of those `runs` says the engine can
 * carry out: printed ones, then those its keywords stand for.
 */
export function usableAbilities(g: GameState, o: GameObject, runs: (a: ActivatedAbility) => boolean): readonly ActivatedAbility[] {
  const pick = (all: readonly AbilityNode[]) => all.filter((a): a is ActivatedAbility => a.kind === 'activated' && !a.mana && (a.zone ?? 'battlefield') === o.zone && runs(a));
  if (!asPrinted(g, o)) return pick(abilitiesOf(g, o));
  const { all, usable } = indexOf(faceOf(g, o));
  let kept = usable.get(o.zone);
  if (!kept) usable.set(o.zone, (kept = pick(all)));
  return kept;
}

const removesAbilities = (e: { loseAbilities?: true; landTypes?: string[] }) => Boolean(e.loseAbilities || e.landTypes);
/** Whether anything in this game can remove abilities (most games: nothing, so the check is skipped). */
function mayLoseAbilities(g: GameState): boolean {
  return (g.effects.length > 0 && g.effects.some(removesAbilities)) || inGame(g, 'continuous:loses');
}

let lostMemo: { g: GameState; key: string; ids: Set<string>; retyped: Set<string> } | null = null;
const NONE = new Set<string>();
/**
 * CR 613.1f / 305.7: permanents that have lost the abilities printed on them ("loses all abilities"; a land whose
 * land types an effect sets). Worked out from the effects that remove abilities alone — without the abilities of
 * the permanents they affect — so it can be asked while the other effects are being gathered.
 */
export function lostAbilities(g: GameState): Set<string> {
  return lostSets(g).ids;
}
const NOTHING_LOST = { ids: NONE, retyped: NONE };
function lostSets(g: GameState): { ids: Set<string>; retyped: Set<string> } {
  if (stable?.g === g && stable.keep !== undefined) {
    if (stable.keep) return NOTHING_LOST;
  } else {
    const may = mayLoseAbilities(g);
    if (stable?.g === g) stable.keep = !may;
    if (!may) return NOTHING_LOST;
  }
  // Recomputed only when something that could change it has happened (objects moving, attaching, effects).
  const key = `${g.clock}|${g.nextId}|${g.effects.length}|${g.zones.battlefield.length}|${g.turn}`;
  if (lostMemo && lostMemo.g === g && lostMemo.key === key) return lostMemo;
  const ids = new Set<string>();
  const retyped = new Set<string>();
  const mark = (id: string, e: { loseAbilities?: true; landTypes?: string[] }) => {
    ids.add(id);
    if (e.landTypes && !e.loseAbilities) retyped.add(id);
  };
  for (const e of g.effects) {
    if (!removesAbilities(e)) continue;
    for (const r of e.objects) if (g.objects[r.id]?.zcc === r.zcc) mark(r.id, e);
  }
  // CR 613.1d before 613.1f: who "creatures lose all abilities" reaches is decided with types already changed — an
  // artifact March of the Machines makes a creature is a creature to Humility. The effects that add card types, read
  // from what's printed (their own conditions aside), applied once.
  const adders: { source: GameObject; e: ContinuousEffectNode }[] = [];
  for (const id of abilitySources(g)) {
    const source = g.objects[id];
    if (!source) continue;
    for (const a of printedStatics(faceOf(g, source), 'continuous')) {
      if (a.gate) continue;
      const e = a.effect as ContinuousEffectNode;
      if (e.addTypes?.types?.length && !e.condition) adders.push({ source, e });
    }
  }
  const typedMemo = new Map<string, Characteristics>();
  const typed = (o: GameObject): Characteristics => {
    let c = typedMemo.get(o.id);
    if (c) return c;
    c = printed(faceOf(g, o));
    const more = new Set<string>();
    for (const fx of g.effects) {
      const t = (fx as { types?: { types?: string[] } }).types?.types;
      if (t?.length && fx.objects.some((r) => r.id === o.id && r.zcc === o.zcc)) for (const x of t) more.add(x);
    }
    for (const { source, e } of adders) if (affectedBy(g, e.affected, source, o, c)) for (const x of e.addTypes!.types!) more.add(x);
    if ([...more].some((x) => !c!.types.includes(x))) c = { ...c, types: [...new Set([...c.types, ...more])] };
    typedMemo.set(o.id, c);
    return c;
  };
  for (const id of abilitySources(g)) {
    const source = g.objects[id];
    if (!source || ids.has(id)) continue;
    for (const a of printedStatics(faceOf(g, source), 'continuous')) {
      if (a.gate) continue;
      const e = a.effect as ContinuousEffectNode;
      if (!removesAbilities(e) || e.condition) continue;
      for (const oid of g.zones.battlefield) {
        const o = g.objects[oid]!;
        if (affectedBy(g, e.affected, source, o, typed(o))) mark(oid, e);
      }
    }
  }
  lostMemo = { g, key, ids, retyped };
  return lostMemo;
}

/**
 * Conditional static abilities being checked right now. A condition can look at
 * characteristics ("as long as you control a creature with power 4 or greater"), which
 * look at static abilities again; while its own condition is being checked, an
 * ability doesn't apply. (A simplification of dependency, CR 613.8.)
 */
const checking: [ConditionalNode, string][] = [];
/** Condition results for the duration of one outermost chars() call, so nested lookups stay linear. */
let conditionMemo: Map<ConditionalNode, Map<string, boolean>> | null = null;
/** Counted amounts of static abilities, for the same duration. */
let amountMemo: Map<object, Map<string, number>> | null = null;
/** The continuous effects that might apply, for the same duration. */
let effectsMemo: { g: GameState; layers: Layers; honed: string[]; reach: Reach } | null = null;

/** A static ability's effect that may carry a condition. */
type ConditionalNode = { condition?: ConditionNode };
let charsDepth = 0;

/** Whether a static ability's condition holds now ("As long as …", "During your turn, …"; CR 611.3a). */
export function staticConditionHolds(g: GameState, e: ConditionalNode, source: GameObject): boolean {
  if (!e.condition) return true;
  const key = `${source.id}:${source.zcc}`;
  const cached = conditionMemo?.get(e)?.get(key);
  if (cached !== undefined) return cached;
  if (checking.some(([n, k]) => n === e && k === key)) return false;
  checking.push([e, key]);
  let holds: boolean;
  try {
    holds = evalCondition(e.condition, { g, controller: source.controller, source, events: [], targets: [], x: 0, memo: {} });
  } finally {
    checking.pop();
  }
  if (conditionMemo) {
    let m = conditionMemo.get(e);
    if (!m) conditionMemo.set(e, (m = new Map()));
    m.set(key, holds);
  }
  return holds;
}

/** Amounts being counted for static abilities right now (same loop guard as conditions). */
const counting: [Amount, string][] = [];

/** A static ability's number, counted now ("+1/+1 for each other Zombie you control"); 0 inside its own count. */
function staticAmount(g: GameState, a: Amount | undefined, source: GameObject, affected?: GameObject): number {
  if (a === undefined) return 0;
  if (typeof a === 'number') return a;
  const base = `${source.id}:${source.zcc}`;
  const key = affected ? `${base}>${affected.id}:${affected.zcc}` : base;
  const cached = typeof a === 'object' ? amountMemo?.get(a)?.get(key) : undefined;
  if (cached !== undefined) return cached;
  // Inside its own count, for any object (what's counted there is types, not this number).
  if (counting.some(([n, k]) => n === a && k === base)) return 0;
  counting.push([a, base]);
  let n: number;
  try {
    n = amountOf({ g, controller: source.controller, source, events: [], targets: [], x: 0, memo: {}, ...(affected ? { affected } : {}) }, a);
  } finally {
    counting.pop();
  }
  // Counts of objects, cards and players don't depend on power and toughness, so they can be reused (Eidolon of Countless
  // Battles: a sum of two such counts too).
  if (amountMemo && typeof a === 'object' && reusableCount(a as AmountExpr)) {
    let m = amountMemo.get(a);
    if (!m) amountMemo.set(a, (m = new Map()));
    m.set(key, n);
  }
  return n;
}

const reusableCount = (a: AmountExpr): boolean => a.kind !== 'stat' && (a.kind !== 'sum' || ((a as { parts?: AmountExpr[] }).parts ?? []).every(reusableCount));

/** Whether a static ability's numbers are counted anew for each object it affects (read once from its node). */
const PER_OBJECT = new WeakMap<ContinuousEffectNode, { pt: boolean; set: boolean }>();
function countsPerObject(e: ContinuousEffectNode): { pt: boolean; set: boolean } {
  let v = PER_OBJECT.get(e);
  if (!v) {
    v = { pt: /"ref":"affected"|"attachedTo":"affected"/.test(JSON.stringify([e.power, e.toughness])), set: /"ref":"affected"/.test(JSON.stringify([e.setPower, e.setToughness])) };
    PER_OBJECT.set(e, v);
  }
  return v;
}

/** Whose abilities are being gathered for something that has them all: two that have each other's would go round for ever. */
const borrowing: string[] = [];
let borrowCuts = 0;

/** CR 602.1, 113.10: the activated abilities an object has that work on the battlefield, for something else to have. */
export function lentAbilities(g: GameState, o: GameObject, except?: 'mana' | 'loyalty'): KeywordInstance[] {
  const c = chars(g, o);
  // CR 305.6: a land's basic land types are mana abilities.
  const intrinsic = c.types.includes('Land') ? c.subtypes.flatMap((s) => (BASIC_LAND_MANA[s] ? [intrinsicManaAbility(BASIC_LAND_MANA[s]!)] : [])) : [];
  // (A card elsewhere has what's printed on it: CR 604.1.)
  const own = o.zone === 'battlefield' ? abilitiesOf(g, o) : printedAbilities(faceOf(g, o));
  return [...intrinsic, ...own]
    .filter((a): a is ActivatedAbility => a.kind === 'activated' && (a.zone ?? 'battlefield') === 'battlefield' && !(except === 'mana' && a.mana) && !(except === 'loyalty' && a.cost.loyalty !== undefined))
    .map((a) => ({ id: 'ability', text: a.text, abilities: [a] }));
}

/** The same of several objects: an ability two of them have counts once, unless how often it may be activated is limited. */
export function lentBy(g: GameState, objects: readonly GameObject[], except?: 'mana' | 'loyalty'): KeywordInstance[] {
  const had = new Set<string>();
  return objects.flatMap((o) => lentAbilities(g, o, except)).filter((k) => {
    const a = k.abilities![0] as ActivatedAbility;
    if (a.oncePerTurn || a.maxPerTurn || a.oncePerGame) return true;
    const key = JSON.stringify(a);
    return !had.has(key) && Boolean(had.add(key));
  });
}

/** Marvin, Murderous Mimic: "has all activated abilities of creatures you control that don't have the same name" (layer 6). */
function borrower(g: GameState, of: Ref, except: 'mana' | 'loyalty' | undefined, source: GameObject): () => KeywordInstance[] {
  let kept: KeywordInstance[] | null = null;
  return () => {
    if (kept) return kept;
    const key = `${source.id}:${JSON.stringify(of)}`;
    if (borrowing.includes(key)) {
      borrowCuts++;
      return [];
    }
    if (of.ref !== 'all') return [];
    const cuts = borrowCuts;
    borrowing.push(key);
    try {
      const f = of.filter as ObjectFilter;
      const filter = f.differentNameAs?.ref === 'self' ? { ...f, differentName: nameOf(g, source) } : f;
      const ids = f.zone === 'graveyard' ? g.order.flatMap((p) => g.zones.graveyard[p] ?? []) : f.zone === 'exile' ? g.zones.exile : g.zones.battlefield;
      const out = lentBy(g, ids.map((id) => g.objects[id]!).filter((o) => !o.phasedOut && matchesFilter(g, o, filter, { controller: source.controller, source })), except);
      if (cuts === borrowCuts || borrowing.length === 1) kept = out;
      return out;
    } finally {
      borrowing.pop();
    }
  };
}

/** The P/T parts of a static ability's effect. */
function ptParts(g: GameState, e: ContinuousEffectNode, source: GameObject): Pick<ActiveEffect, 'pt' | 'set'> {
  const out: Pick<ActiveEffect, 'pt' | 'set'> = {};
  // Coat of Arms: counted for each creature it applies to.
  // Bruenor Battlehammer: "for each Equipment attached to it".
  const perObject = countsPerObject(e).pt;
  if (e.power !== undefined || e.toughness !== undefined) {
    out.pt = (o) => [staticAmount(g, e.power, source, perObject ? o : undefined), staticAmount(g, e.toughness, source, perObject ? o : undefined)];
  }
  if (e.setPower !== undefined || e.setToughness !== undefined) {
    // Opalescence, March of the Machines: "each equal to its mana value" — each affected object's own.
    const perObjectSet = countsPerObject(e).set;
    out.set = {
      layer: e.setLayer ?? '7b',
      pt: (o?: GameObject) => [
        e.setPower === undefined ? null : staticAmount(g, e.setPower, source, perObjectSet ? o : undefined),
        e.setToughness === undefined ? null : staticAmount(g, e.setToughness, source, perObjectSet ? o : undefined),
      ],
    };
  }
  return out;
}

/** Cards with a static ability that works from the graveyard (Wonder). */
const YARD_STATIC = new WeakMap<CardDef, boolean>();
function hasYardStatic(g: GameState, card: string): boolean {
  const def = g.cards[card];
  if (!def) return false;
  let v = YARD_STATIC.get(def);
  if (v === undefined) YARD_STATIC.set(def, (v = def.faces.some((f) => f.abilities.some((a) => a.kind === 'static' && a.effect.type === 'continuous' && Boolean((a.effect as ContinuousEffectNode).fromGraveyard)))));
  return v;
}

/** The static abilities of permanents on the battlefield that create continuous effects (CR 611.3), and of cards
 * in graveyards that say they work there (CR 113.6b). */
function staticEffects(g: GameState): ActiveEffect[] {
  const out: ActiveEffect[] = [];
  const yard: (readonly [GameObject, StaticAbility])[] = [];
  if (inGame(g, 'continuous:graveyard')) {
    for (const p of g.order) {
      for (const id of g.zones.graveyard[p] ?? []) {
        const o = g.objects[id];
        if (o && hasYardStatic(g, o.card)) for (const a of printedStatics(faceOf(g, o), 'continuous')) if (gateOpen(g, o, a)) yard.push([o, a]);
      }
    }
  }
  const working = staticsOf(g, 'continuous');
  for (const [source, ability] of yard.length ? [...working, ...yard] : working) {
    const e = ability.effect as ContinuousEffectNode;
    if (Boolean(e.fromGraveyard) !== (source.zone === 'graveyard')) continue;
    if (!staticConditionHolds(g, e, source)) continue;
    out.push({
      // CR 613.7a: a static ability's effect has the timestamp of the object it's on.
      timestamp: source.timestamp,
      ...ptParts(g, e, source),
      // CR 702.16a: "protection from the chosen color" — what was chosen for this source; "you" is its controller.
      ...(e.keywords ? { keywords: bindQualityKeywords(e.keywords, { you: source.controller, grantedBy: source.id, ...(source.chosen?.color ? { color: source.chosen.color } : {}), ...(source.chosen?.creatureType ? { creatureType: source.chosen.creatureType } : {}), ...(source.chosen?.cardType ? { chosenCardType: source.chosen.cardType } : {}) }) } : {}),
      ...(e.abilitiesOf ? { borrows: borrower(g, e.abilitiesOf, e.except, source) } : {}),
      ...(e.rules ? { rules: e.rules } : {}),
      ...(e.combat ? { combat: { ...e.combat, from: source.id, ...(e.combat.cantAttackYou ? { cantAttackPlayer: source.controller } : {}) } } : {}),
      // CR 205.1b / 613.1d: "is a Wizard in addition to its other types" (layer 4).
      ...(e.addTypes
        ? { types: { types: e.addTypes.types, subtypes: [...e.addTypes.subtypes, ...(e.addTypes.chosenType && (source.chosen?.creatureType ?? source.chosen?.landType) ? [(source.chosen.creatureType ?? source.chosen.landType)!] : []), ...(e.addTypes.allCreatureTypes ? CREATURE_TYPES : [])], retain: true, ...(e.addTypes.supertypes ? { supertypes: e.addTypes.supertypes } : {}) } }
        : {}),
      ...(e.setTypes ? { types: { types: e.setTypes.types, subtypes: e.setTypes.subtypes, retain: false } } : {}),
      ...(e.setName ? { name: e.setName } : {}),
      // Theros Gods: "As long as your devotion to red is less than five, Purphoros isn't a creature."
      ...(e.loseTypes ? { types: { types: [], subtypes: [], retain: true, lose: e.loseTypes } } : {}),
      ...(e.creatureTypes ? { creatureTypes: e.creatureTypes } : {}),
      ...(e.landTypes ? { landTypes: e.landTypes } : {}),
      // Shimmerwilds Growth: "the chosen color" — what was chosen for this source.
      ...(e.colors ? { colors: e.colors.flatMap((c) => (c === ('chosen' as Color) ? (source.chosen?.color ? [source.chosen.color] : []) : [c])) } : {}),
      ...(e.addColors ? { addColors: e.addColors } : {}),
      ...(e.loseAbilities ? { loseAbilities: true as const } : {}),
      ...(e.loseKeywords ? { loseKeywords: e.loseKeywords } : {}),
      ...(e.cantHave ? { cantHave: e.cantHave } : {}),
      ...(ptGated(e) ? { ptGated: true as const } : {}),
      // CR 611.3a: not locked in — it applies to whatever matches at any given moment.
      applies: (o, c) => affectedBy(g, e.affected, source, o, c),
      ...(e.affected.ref === 'self' ? { only: [source.id] } : e.affected.ref === 'attached' ? { only: source.attachedTo ? [source.attachedTo.id] : [] } : {}),
      ...(e.affected.ref === 'all' && (e.affected.filter as ObjectFilter | undefined)?.zone === 'stack' ? { spells: true as const } : {}),
    });
  }
  return out;
}

/** A static ability granting only rules, combat rules or plain keywords to permanents chosen by power or toughness. */
function ptGated(e: ContinuousEffectNode): boolean {
  if (e.affected.ref !== 'all') return false;
  const f = e.affected.filter as ObjectFilter;
  const byPT = (x: ObjectFilter): boolean => Boolean(x.power || x.toughness || x.anyOf?.some(byPT));
  if (!byPT(f)) return false;
  if (e.power !== undefined || e.toughness !== undefined || e.setPower !== undefined || e.addTypes || e.setTypes || e.loseTypes || e.colors || e.addColors || e.loseAbilities || e.loseKeywords || e.cantHave || e.creatureTypes || e.landTypes) return false;
  return !(e.keywords ?? []).some((k) => k.id === 'ability' || k.abilities?.some((a) => a.kind === 'static'));
}

/** Static abilities that give spells keywords — looked up once per state. */
let spellGrantsMemo: { key: string; list: ActiveEffect[] } | null = null;
function spellGrants(g: GameState): ActiveEffect[] {
  const key = `${g.clock}:${g.nextId}:${g.zones.battlefield.length}:${g.turn}`;
  if (spellGrantsMemo?.key === key) return spellGrantsMemo.list;
  const list = staticEffects(g).filter((e) => e.keywords?.length && e.spells);
  spellGrantsMemo = { key, list };
  return list;
}

/** The continuous effects in timestamp order, sorted by the layer they work in (CR 613.1). One effect can be in several. */
interface Layers {
  types: ActiveEffect[];
  names: ActiveEffect[];
  subtypes: ActiveEffect[];
  colors: ActiveEffect[];
  abilities: ActiveEffect[];
  set: ActiveEffect[];
  pt: ActiveEffect[];
  switches: ActiveEffect[];
  gated: ActiveEffect[];
  bans: ActiveEffect[];
}
function inLayers(list: ActiveEffect[]): Layers {
  const out: Layers = { types: [], names: [], subtypes: [], colors: [], abilities: [], set: [], pt: [], switches: [], gated: [], bans: [] };
  for (const e of list) {
    if (e.types) out.types.push(e);
    if (e.name) out.names.push(e);
    if (e.creatureTypes || e.landTypes) out.subtypes.push(e);
    if (e.colors || e.addColors) out.colors.push(e);
    if (!e.ptGated && (e.keywords || e.borrows || e.rules || e.combat || e.loseAbilities || e.loseKeywords)) out.abilities.push(e);
    if (e.set) out.set.push(e);
    if (e.pt) out.pt.push(e);
    if (e.switchPT) out.switches.push(e);
    if (e.ptGated) out.gated.push(e);
    if (e.cantHave) out.bans.push(e);
  }
  return out;
}

function affectedBy(g: GameState, ref: Ref, source: GameObject, o: GameObject, c: Characteristics): boolean {
  switch (ref.ref) {
    case 'self':
      return o.id === source.id;
    case 'attached':
      return source.attachedTo?.id === o.id && source.attachedTo.zcc === o.zcc;
    case 'pair': {
      // CR 702.95: soulbond's "each of those creatures" — while it's paired.
      const partner = pairedPartner(g, source);
      return Boolean(partner) && (o.id === source.id || o.id === partner!.id);
    }
    case 'all':
      return matchesFilter(g, o, ref.filter, { controller: source.controller, source }, c);
    default:
      return false;
  }
}

function resolvedEffects(g: GameState): ActiveEffect[] {
  return g.effects.map((e) => ({
    timestamp: e.timestamp,
    ...(e.power !== undefined ? { pt: (): [number, number] => [e.power ?? 0, e.toughness ?? 0] } : {}),
    // CR 701.12g: an exchange with a life total sets just one of them.
    // Evra, Halcyon Witness: "Exchange your life total with Evra's power" — its toughness stays as it was.
    ...(e.setPower !== undefined || e.setToughness !== undefined ? { set: { layer: '7b' as const, pt: (): [number | null, number | null] => [e.setPower ?? null, e.setToughness ?? null] } } : {}),
    ...(e.livePT ? { set: { layer: '7b' as const, pt: (o: GameObject): [number, number] => [staticAmount(g, e.livePT!.power, o), staticAmount(g, e.livePT!.toughness, o)] } } : {}),
    ...(e.types ? { types: { types: e.types, subtypes: e.subtypes ?? [], retain: Boolean(e.retainTypes) } } : {}),
    ...(e.colors ? { colors: e.colors } : {}),
    ...(e.addColors ? { addColors: e.addColors } : {}),
    ...(e.creatureTypes ? { creatureTypes: e.creatureTypes } : {}),
    ...(e.landTypes ? { landTypes: e.landTypes } : {}),
    ...(e.loseAbilities ? { loseAbilities: true as const } : {}),
    ...(e.loseKeywords ? { loseKeywords: e.loseKeywords } : {}),
    ...(e.cantHave ? { cantHave: e.cantHave } : {}),
    ...(e.keywords ? { keywords: e.keywords } : {}),
    ...(e.rules ? { rules: e.rules } : {}),
    ...(e.combat ? { combat: e.combat } : {}),
    ...(e.switchPT ? { switchPT: true as const } : {}),
    // CR 611.2c: locked to the objects it affected when it was created; Promise of Loyalty: while it has a vow counter.
    applies: e.filter
      ? (o, c) => o.zone === 'battlefield' && !o.phasedOut && matchesFilter(g, o, e.filter!, { controller: e.controller, source: g.objects[e.source.id] ?? null }, c)
      : (o) => e.objects.some((r) => r.id === o.id && r.zcc === o.zcc) && (!e.whileCounter || (o.counters[e.whileCounter] ?? 0) > 0),
    ...(e.filter ? {} : { only: e.objects.map((r) => r.id) }),
  }));
}

/**
 * An object's current characteristics. Printed values, then continuous effects
 * layer by layer (CR 613.1), each layer in timestamp order (CR 613.7).
 * Implemented so far: layer 6 (abilities), 7a (characteristic-defining P/T), 7b (P/T setting),
 * 7c (P/T changes and counters). Layers 1–5, 7d and dependency (rule 613.8) arrive with the
 * effects that need them.
 */
export function chars(g: GameState, o: GameObject): Characteristics {
  // An object as it last existed (`asItLastWas`) has the characteristics it had then.
  if (o.last !== undefined) return o.last;
  // A lookup made while a condition or a count is being worked out leaves out the ability being worked on (see
  // `checking`): it isn't the object's characteristics, and isn't kept or reused.
  const kept = stable && stable.g === g && !checking.length && !counting.length && !SPELL_CONDITIONS.size ? stable.of : null;
  const hit = kept?.get(o);
  if (hit) {
    if (SHADOW) shadow(g, o, hit);
    return hit;
  }
  const cuts = borrowCuts;
  const c = withCharsCache(() => layered(g, o));
  // (What was cut short to get out of a circle of borrowed abilities isn't all it has.)
  if (cuts === borrowCuts || !borrowing.length) kept?.set(o, c);
  return c;
}

/**
 * Characteristics already worked out for a state nothing is changing: one result per object, shared by everyone who
 * asks. Nobody may modify what chars() returns. (Per object, not per id: the listing asks about a card "as it would be
 * cast face down" with a copy of the object that has the same id.)
 */
interface Stable {
  g: GameState;
  of: Map<GameObject, Characteristics>;
  board: Board | null;
  answers: Map<string, unknown>;
  perObject: Map<string, Map<GameObject, unknown>>;
  /** Nothing changes any permanent's card types. */
  settled?: boolean | undefined;
  /** Nothing takes abilities away. */
  keep?: boolean | undefined;
}
let stable: Stable | null = null;
const nothingYet = (g: GameState): Stable => ({ g, of: new Map(), board: null, answers: new Map(), perObject: new Map() });

/**
 * The same, kept from one look to the next. A state that `applyInPlace` works on changes only there, so what was worked out
 * about it holds until it changes: from the last check of state-based actions to the list of what the next player may do,
 * and on through every pass that only hands on priority (CR 117.3d). Code that changes such a state says so first (`letGo`).
 */
let held: Stable | null = null;
let latest: Stable | null = null;
/** The state is about to change: nothing worked out about it is kept. */
export function letGo(): void {
  held = latest = null;
}
/** The state won't change until `letGo`. `sinceLastLook`: nor has it since something was last worked out about it. */
export function holdOn(g: GameState, sinceLastLook: boolean): void {
  held = sinceLastLook && latest?.g === g ? latest : nothingYet(g);
}

/**
 * Runs `fn`, which only reads `g`, with each object's characteristics worked out once. Listing the legal actions asks
 * for the same permanents' characteristics hundreds of times; checking state-based actions, several times each.
 * Code in here that does change the state says so with charsChanged().
 */
export function withStableChars<T>(g: GameState, fn: () => T): T {
  if (stable?.g === g) return fn();
  const outer = stable;
  const now = held?.g === g ? held : nothingYet(g);
  stable = now;
  try {
    return withCharsCache(fn);
  } finally {
    stable = outer;
    latest = now;
  }
}

/**
 * A question about the state asked many times over while nothing changes it (inside withStableChars): worked out once for
 * each `key`, which has to name everything the answer depends on besides the state. Nobody may modify the answer.
 */
export function once<T>(g: GameState, key: string, fn: () => T): T {
  if (!stable || stable.g !== g || checking.length || counting.length || SPELL_CONDITIONS.size) return fn();
  const { answers } = stable;
  if (answers.has(key)) {
    const kept = answers.get(key) as T;
    if (SHADOW && JSON.stringify(fn()) !== JSON.stringify(kept)) throw new Error(`the answer kept for ${key} is out of date`);
    return kept;
  }
  const v = fn();
  answers.set(key, v);
  return v;
}

/** The same for a question about one object (per object, not per id: see `stable`). */
export function onceOf<T>(g: GameState, o: GameObject, key: string, fn: () => T): T {
  if (!stable || stable.g !== g || checking.length || counting.length || SPELL_CONDITIONS.size) return fn();
  let kept = stable.perObject.get(key);
  if (!kept) stable.perObject.set(key, (kept = new Map()));
  if (kept.has(o)) {
    const v = kept.get(o) as T;
    if (SHADOW && JSON.stringify(fn()) !== JSON.stringify(v)) throw new Error(`the ${key} kept for ${o.card} (${o.id}) is out of date`);
    return v;
  }
  const v = fn();
  kept.set(o, v);
  return v;
}

/** The state was changed inside withStableChars(): what was worked out before no longer holds. */
export function charsChanged(): void {
  if (!stable) return;
  stable.of.clear();
  stable.board = null;
  stable.settled = stable.keep = undefined;
  stable.answers.clear();
  stable.perObject.clear();
}

/** MTG_SHADOW_CHARS=1 (tests, fuzz): every shared result is worked out again and compared — a stale or modified one throws. */
export const SHADOW = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.MTG_SHADOW_CHARS === '1';
const charsText = (c: Characteristics): string => JSON.stringify(c, (_k, v) => (v instanceof Set ? [...v].sort() : v));
function shadow(g: GameState, o: GameObject, kept: Characteristics): void {
  const outer = stable;
  stable = null;
  let now: Characteristics;
  try {
    now = withCharsCache(() => layered(g, o));
  } finally {
    stable = outer;
  }
  if (charsText(now) !== charsText(kept)) throw new Error(`shared characteristics of ${o.card} (${o.id}) are out of date:\n  kept ${charsText(kept)}\n  now  ${charsText(now)}`);
}

/**
 * Runs `fn` with characteristics lookups sharing their intermediate results (the effects list,
 * conditions, counts). Only for code that doesn't change the state meanwhile.
 */
export function withCharsCache<T>(fn: () => T): T {
  if (charsDepth === 0) {
    conditionMemo = new Map();
    amountMemo = new Map();
  }
  charsDepth++;
  try {
    return fn();
  } finally {
    if (--charsDepth === 0) {
      conditionMemo = amountMemo = null;
      effectsMemo = null;
      // Answers about the board as it is now: an action changes the state in place, so none of them outlives the read.
      grantedManaMemo = addsLandTypesMemo = cantActivateMemo = manaTriggerMemo = null;
    }
  }
}

/** Whom the continuous effects are about: objects they name, and those that ask about everything. */
interface Reach {
  named: Set<string>;
  wide: ActiveEffect[];
}
function reachOf(list: ActiveEffect[]): Reach {
  const out: Reach = { named: new Set(), wide: [] };
  for (const e of list) {
    if (e.only) for (const id of e.only) out.named.add(id);
    else out.wide.push(e);
  }
  return out;
}

/** Nothing about the permanent itself, besides its card, that its characteristics depend on (each is read below). */
function unmarked(o: GameObject): boolean {
  return (
    noCounters(o) &&
    !(o.cast && (o.cast.suspended || o.cast.hasteUntil !== undefined)) &&
    !o.stickers?.length &&
    !o.becameAura &&
    o.ringBearer === undefined &&
    o.suspected === undefined &&
    !o.handPT
  );
}

function noCounters(o: GameObject): boolean {
  for (const k in o.counters) if (o.counters[k]) return false;
  return true;
}

function layered(g: GameState, o: GameObject): Characteristics {
  const face = faceOf(g, o);
  if (o.zone !== 'battlefield' && o.zone !== 'stack') {
    // A card in a hand, a library, a graveyard or exile: as printed, unless something says otherwise (all of it is below).
    const { away } = indexOf(face);
    if (away && !o.cast && noCounters(o) && !inGame(g, 'continuous:elsewhere')) return away;
  }
  if (o.zone === 'battlefield') {
    // The state doesn't change while characteristics are computed, so nested lookups share one list
    // (and the memoised conditions and counts belong to this state only).
    if (!effectsMemo || effectsMemo.g !== g) {
      conditionMemo?.clear();
      amountMemo?.clear();
      const all = [...staticEffects(g), ...resolvedEffects(g)].sort((a, b) => a.timestamp - b.timestamp);
      effectsMemo = {
        g,
        layers: inLayers(all),
        honed: g.zones.battlefield.filter((id) => (g.objects[id]!.counters.hone ?? 0) > 0 && g.objects[id]!.attachedTo),
        reach: reachOf(all),
      };
    }
    // Most permanents are what their card says. An effect that doesn't apply to what's printed can only come to apply through
    // another that does.
    const { plain } = indexOf(face);
    const { reach, honed } = effectsMemo;
    if (plain && !honed.length && !reach.named.has(o.id) && unmarked(o) && !(o.attachedTo && inGame(g, 'keyword:reconfigure')) && !reach.wide.some((e) => e.applies(o, plain))) return plain;
  }
  const c = printed(face);
  // CR 702.62a: cast from suspend, a creature has haste while its caster controls it.
  if (o.cast?.suspended && o.controller === o.cast.by && !c.keywords.some((k) => k.id === 'haste')) c.keywords.push({ id: 'haste' });
  // Arena of Glory, Hall of the Bandit Lord: the creature cast with that mana gains haste (until end of turn).
  if (o.cast?.hasteUntil !== undefined && o.zone === 'battlefield' && g.turn <= o.cast.hasteUntil && !c.keywords.some((k) => k.id === 'haste')) c.keywords.push({ id: 'haste' });
  if (o.zone === 'stack') {
    // A spell's own "can't be countered" works while it's on the stack.
    for (const a of printedStatics(faceOf(g, o), 'continuous')) {
      const e = a.effect as ContinuousEffectNode;
      if (e.affected.ref !== 'self' || !e.rules?.length) continue;
      // Banefire: "If X is 5 or more, this spell can't be countered …" — with the X chosen for it. (A condition that looks at
      // this spell's own characteristics isn't one of these: it's not evaluated from inside them.)
      if (e.condition) {
        if (SPELL_CONDITIONS.has(o.id)) continue;
        const entry = g.stack.find((s) => s.kind === 'spell' && s.object === o.id);
        SPELL_CONDITIONS.add(o.id);
        let holds = false;
        try {
          holds = evalCondition(e.condition, { g, controller: o.controller, source: o, events: [], targets: [], x: entry?.x ?? 0, memo: {} });
        } finally {
          SPELL_CONDITIONS.delete(o.id);
        }
        if (!holds) continue;
      }
      for (const r of e.rules) c.rules.add(r);
    }
    // Layer 4 before it: the types a permanent gives spells and cards everywhere.
    moreTypesElsewhere(g, o, c);
    // Layer 6 on spells (CR 613.1f): "Instant and sorcery spells you control have lifelink" (Heartflame Duelist).
    // A keyword that's a triggered ability (cascade, ripple, storm) triggers once for each instance (CR 702.85c): Maelstrom
    // Nexus gives a spell with cascade a second one; Zhulodok's "Cascade, cascade." is two.
    const stacks = (k: KeywordInstance) => Boolean(k.abilities?.some((a) => a.kind === 'triggered'));
    for (const e of spellGrants(g)) if (e.applies(o, c)) for (const k of e.keywords ?? []) if (stacks(k) || !c.keywords.some((x) => x.id === k.id)) c.keywords.push(k);
    applyOwnCDA(g, o, c);
    // Effects locked to this spell (CR 611.2c) — "Target spell or permanent becomes white" (Purelace):
    // colors (layer 5) and abilities (layer 6). They end when it leaves the stack (CR 400.7).
    if (g.effects.length) {
      const locked = resolvedEffects(g).filter((e) => e.applies(o, c)).sort((a, b) => a.timestamp - b.timestamp);
      for (const e of locked) if (e.colors) c.colors = [...e.colors];
      for (const e of locked) for (const k of e.keywords ?? []) if (stacks(k) || !c.keywords.some((x) => x.id === k.id)) c.keywords.push(k);
      // Vexing Shusher: "Target spell can't be countered."
      for (const e of locked) for (const r of e.rules ?? []) c.rules.add(r);
    }
    return c;
  }
  if (o.zone !== 'battlefield') {
    applyOwnCDA(g, o, c);
    moreTypesElsewhere(g, o, c);
    return withCounters(c, o);
  }

  const { layers } = effectsMemo!;
  // Necromancy: "it becomes an Aura" — its own ability's effect, from when it resolved (layer 4).
  if (o.becameAura && o.zone === 'battlefield' && !c.subtypes.includes('Aura')) c.subtypes = [...c.subtypes, 'Aura'];
  // CR 613.6: an effect that starts to apply in one layer keeps applying to the same objects in later layers (March of
  // the Machines' "noncreature artifact" is a creature by layer 7b, and still gets its P/T there).
  const started = new Set<ActiveEffect>();
  // CR 613.1d: layer 4 — type-changing effects.
  // CR 613.8: one that applies only once another has made the object what it asks for ("Vehicle creatures you control are the
  // chosen creature type", and the Vehicle was crewed later) depends on that one, and waits for it.
  const ordered = layers.types.filter((e) => e.types);
  for (let i = 0; ordered.length; ) {
    const e = ordered[i]!;
    if (!e.applies(o, c)) {
      if (++i >= ordered.length) break;
      continue;
    }
    ordered.splice(i, 1);
    i = 0;
    if (!e.types) continue;
    started.add(e);
    if (e.types.lose) {
      const lose = e.types.lose;
      c.types = c.types.filter((t) => !lose.includes(t));
      // CR 208.3: a noncreature permanent has no power or toughness (a Vehicle keeps its printed ones).
      if (!c.types.includes('Creature') && !c.subtypes.includes('Vehicle')) c.hasPT = false;
      continue;
    }
    if (e.types.retain) {
      c.types = [...new Set([...c.types, ...e.types.types])];
      c.subtypes = [...new Set([...c.subtypes, ...e.types.subtypes])];
      if (e.types.supertypes) c.supertypes = [...new Set([...c.supertypes, ...e.types.supertypes])];
    } else {
      // CR 205.1a: the new card types replace the old ones; subtypes go with the card types they belong to, and a new
      // subtype replaces only those of its own kind ("Target artifact becomes a 5/5 artifact creature" — an Equipment
      // stays an Equipment).
      const types = e.types.types;
      const given = e.types.subtypes;
      const kept = c.subtypes.filter((s) => {
        const kind = subtypeKind(s);
        if (!kind || !types.some((t) => SUBTYPE_OF_TYPE[t] === kind)) return false;
        return !given.some((n) => subtypeKind(n) === kind);
      });
      c.types = [...types];
      c.subtypes = [...new Set([...kept, ...given])];
    }
    if (c.types.includes('Creature')) c.hasPT = true;
  }
  // Witness Protection: "… named Legitimate Businessperson".
  for (const e of layers.names) if (e.name && e.applies(o, c)) c.name = e.name;
  // CR 123.6: name stickers.
  if (o.stickers?.length) c.name = stickeredName(c.name, o.stickers);
  for (const e of layers.subtypes) {
    if (!e.applies(o, c)) continue;
    // CR 205.1b: "becomes a Bird" replaces its creature types; CR 305.7: "is an Island" replaces its land types,
    // and it loses the abilities its rules text gives it (its printed keywords here; the rest in objectAbilities).
    if (e.creatureTypes) c.subtypes = [...c.subtypes.filter((s) => !isCreatureType(s)), ...e.creatureTypes];
    if (e.landTypes) {
      c.subtypes = [...c.subtypes.filter((s) => !LAND_TYPES.includes(s)), ...e.landTypes];
      c.keywords = [];
    }
  }
  // CR 702.151b: an Equipment with reconfigure that's attached to a creature stops being a creature.
  if (o.zone === 'battlefield' && o.attachedTo && c.types.includes('Creature') && c.subtypes.includes('Equipment') && c.keywords.some((k) => k.id === 'reconfigure')) {
    c.types = c.types.filter((t) => t !== 'Creature');
  }
  // CR 701.54c: "Your Ring-bearer is legendary …" (the Ring's emblem, layer 4).
  if (o.ringBearer !== undefined && o.ringBearer === o.controller && o.zone === 'battlefield' && !c.supertypes.includes('Legendary')) {
    c.supertypes = [...c.supertypes, 'Legendary'];
  }
  // CR 613.1e: layer 5 — color-changing effects.
  for (const e of layers.colors) {
    if (e.colors && e.applies(o, c)) c.colors = [...e.colors];
    else if (e.addColors && e.applies(o, c)) c.colors = (['W', 'U', 'B', 'R', 'G'] as Color[]).filter((x) => c.colors.includes(x) || e.addColors!.includes(x));
  }
  // CR 122.1b: keyword counters ("a flying counter") — it has that keyword (layer 6). A counter put on it later than an
  // effect has a later timestamp (CR 613.7): Abigale, Eloquent First-Year — "loses all abilities. Put a flying counter,
  // a first strike counter, and a lifelink counter on that creature." keeps the three.
  const keywordCounters = Object.entries(o.counters).filter(([k, n]) => n > 0 && KEYWORD_COUNTERS.has(k));
  const stampOf = (k: string) => o.counterStamps?.[k] ?? -Infinity;
  let counted = 0;
  const sortedCounters = [...keywordCounters].sort((a, b) => stampOf(a[0]) - stampOf(b[0]));
  // CR 701.60c: "A suspected permanent has menace and 'This creature can't block' for as long as it's suspected." — abilities
  // it has from when it became suspected (an earlier "loses all abilities" doesn't take them; a later one does).
  let suspect = o.zone === 'battlefield' && o.suspected !== undefined ? o.suspected : undefined;
  const countersUpTo = (t: number) => {
    while (counted < sortedCounters.length && stampOf(sortedCounters[counted]![0]) < t) c.keywords.push({ id: sortedCounters[counted++]![0] });
    if (suspect !== undefined && suspect < t) {
      c.keywords.push({ id: 'menace' }, SUSPECT_CANT_BLOCK);
      suspect = undefined;
    }
  };
  // CR 613.1f: layer 6 — ability-adding effects (and here, rule flags, which ride along with abilities).
  const inLayer6 = layers.abilities.filter((e) => e.applies(o, c));
  for (const e of inLayer6) {
    countersUpTo(e.timestamp);
    // "loses all abilities": what it has so far goes (its own static abilities aren't applying, see lostAbilities);
    // later effects can still grant it more (CR 613.7).
    if (e.loseAbilities) c.keywords = [];
    // "loses flying": in timestamp order, so a later grant gives it back.
    if (e.loseKeywords) c.keywords = c.keywords.filter((k) => !e.loseKeywords!.includes(k.id));
    if (e.keywords) c.keywords.push(...e.keywords);
    if (e.borrows) c.keywords.push(...e.borrows());
    for (const r of e.rules ?? []) c.rules.add(r);
    if (e.combat) c.combat.push(e.combat);
  }
  countersUpTo(Infinity);
  // Granted static abilities about the object itself ('gains "This creature can't block."'): their
  // effects apply along with the grant (layer 6; +N/+N in 7c).
  const grantedPT = applyGrantedStatics(c);
  // CR 613.4a / 613.4b: layer 7a (characteristic-defining abilities), then 7b (effects that set P/T).
  for (const layer of ['7a', '7b'] as const) {
    for (const e of layers.set) {
      if (e.set?.layer !== layer || !(started.has(e) || e.applies(o, c))) continue;
      const [p, t] = e.set.pt(o);
      if (p !== null) c.power = p;
      if (t !== null) c.toughness = t;
    }
    // The size its controller set by hand stands in for what its own text would work out (a characteristic-defining
    // ability, CR 604.3) — also where that ability was read but counts something an unread line sets up (Ixidron's
    // face-down creatures, Living Lore's exiled card). Effects that set power and toughness come after it, as always.
    if (layer === '7a' && o.handPT && o.zone === 'battlefield' && !o.copyOf) {
      c.power = o.handPT.power;
      c.toughness = o.handPT.toughness;
    }
  }
  c.basePower = c.power;
  c.baseToughness = c.toughness;
  // CR 613.4c: layer 7c — effects and counters that modify power and toughness.
  for (const e of layers.pt) {
    if (!e.pt || !(started.has(e) || e.applies(o, c))) continue;
    const [p, t] = e.pt(o);
    c.power += p;
    c.toughness += t;
  }
  c.power += grantedPT[0];
  c.toughness += grantedPT[1];
  const out = withCounters(c, o);
  // CR 122.1j: "A hone counter on an Equipment gives +1/+0 to any creature that Equipment is attached to."
  for (const id of effectsMemo!.honed) {
    const e = g.objects[id]!;
    if (e.attachedTo!.id === o.id && e.attachedTo!.zcc === o.zcc && faceOf(g, e).subtypes.includes('Equipment')) out.power += e.counters.hone!;
  }
  // CR 613.4d: layer 7d — switching power and toughness, after counters (each switch undoes the last).
  for (const e of layers.switches) {
    if (!e.applies(o, out)) continue;
    [out.power, out.toughness] = [out.toughness, out.power];
  }
  // Layer 6 effects for creatures chosen by their power or toughness: by the values just worked out.
  for (const e of layers.gated) {
    if (!e.applies(o, out)) continue;
    if (e.keywords) out.keywords.push(...e.keywords);
    for (const r of e.rules ?? []) out.rules.add(r);
    if (e.combat) out.combat.push(e.combat);
  }
  // "… and can't have or gain hexproof" (Archetype of Endurance): whatever would give it, at any timestamp.
  const banned = layers.bans.flatMap((e) => (e.cantHave && e.applies(o, out) ? e.cantHave : []));
  if (banned.length) out.keywords = out.keywords.filter((k) => !banned.includes(k.id));
  return out;
}

/** CR 701.60c: a suspected permanent's "This creature can't block." */
const SUSPECT_CANT_BLOCK: KeywordInstance = {
  id: 'ability',
  text: "This creature can't block.",
  abilities: [{ kind: 'static', text: "This creature can't block.", effect: { type: 'continuous', affected: { ref: 'self' }, rules: ['cant_block'] } } as AbilityNode],
};

/** Granted self-only static abilities (see grantableStatic in the compiler). Returns their +N/+N. */
function applyGrantedStatics(c: Characteristics): [number, number] {
  const pt: [number, number] = [0, 0];
  const seen = new Set<KeywordInstance>();
  for (let i = 0; i < c.keywords.length; i++) {
    const k = c.keywords[i]!;
    if (k.id !== 'ability' || seen.has(k)) continue;
    seen.add(k);
    for (const a of k.abilities ?? []) {
      if (a.kind !== 'static' || a.gate || a.effect.type !== 'continuous') continue;
      const e = a.effect as ContinuousEffectNode;
      if (e.affected.ref !== 'self' || e.condition) continue;
      for (const r of e.rules ?? []) c.rules.add(r);
      if (e.combat) c.combat.push(e.combat);
      if (e.keywords) c.keywords.push(...e.keywords);
      if (typeof e.power === 'number') pt[0] += e.power;
      if (typeof e.toughness === 'number') pt[1] += e.toughness;
    }
  }
  return pt;
}

/** CR 604.3 / CR 113.6a: a characteristic-defining ability works in every zone. */
function applyOwnCDA(g: GameState, o: GameObject, c: Characteristics): void {
  for (const a of printedStatics(faceOf(g, o), 'continuous')) {
    const e = a.effect as ContinuousEffectNode;
    // Transguild Courier: "~ is all colors" — its color in every zone (layer 5 on the battlefield).
    if (e.affected.ref === 'self' && e.colors && !e.condition && o.zone !== 'battlefield') c.colors = [...e.colors];
    if (e.setLayer !== '7a' || e.affected.ref !== 'self') continue;
    if (e.setPower !== undefined) c.power = staticAmount(g, e.setPower, o);
    if (e.setToughness !== undefined) c.toughness = staticAmount(g, e.setToughness, o);
  }
}

const PT_COUNTER = /^([+-])(\d+)\/([+-])(\d+)$/;

function withCounters(c: Characteristics, o: GameObject): Characteristics {
  // CR 122.1a / CR 613.4c: +1/+1 and -1/-1 counters — and any other +X/+Y kind (Wall of Roots' -0/-1, Fungus Elemental's
  // +2/+2).
  for (const [kind, n] of Object.entries(o.counters)) {
    const m = n ? PT_COUNTER.exec(kind) : null;
    if (!m) continue;
    c.power += n * (m[1] === '-' ? -1 : 1) * Number(m[2]);
    c.toughness += n * (m[3] === '-' ? -1 : 1) * Number(m[4]);
  }
  return c;
}

/**
 * A permanent's card types, where they can be told without working out the rest: nothing in the game changes any — no effect
 * (layer 4), and it's no reconfigured Equipment (CR 702.151b).
 */
function typesNow(g: GameState, o: GameObject): readonly string[] | null {
  return typesSettled(g) ? faceOf(g, o).types : null;
}
export function typesSettled(g: GameState): boolean {
  if (stable?.g === g && stable.settled !== undefined) return stable.settled;
  const v = !inGame(g, 'continuous:types') && !inGame(g, 'keyword:reconfigure') && !(g.effects.length > 0 && g.effects.some((e) => e.types));
  if (stable?.g === g) stable.settled = v;
  return v;
}

/** Whether it has a card type now (CR 613.1d: type-changing effects included). */
export function hasType(g: GameState, o: GameObject, type: string): boolean {
  if (o.zone !== 'battlefield') return faceOf(g, o).types.includes(type) || (type === 'Artifact' && artifactElsewhere(g, o, faceOf(g, o).types));
  return (typesNow(g, o) ?? chars(g, o).types).includes(type);
}

/**
 * Whether an activated ability is the ability of a keyword — "equip abilities", "a cycling ability", "an exhaust ability":
 * its text starts with the keyword. CR 702.29f: typecycling abilities are cycling abilities ("Swampcycling {2}");
 * CR 702.49d: commander ninjutsu is a variant of ninjutsu.
 */
export function abilityOfKeyword(text: string | undefined, keyword: string): boolean {
  const t = (text ?? '').toLowerCase();
  if (keyword === 'cycling') return /^[a-z -]*cycling\b/.test(t);
  if (keyword === 'ninjutsu') return /^(?:commander )?ninjutsu\b/.test(t);
  return t.startsWith(keyword) && !/[a-z]/.test(t[keyword.length] ?? '');
}

export function hasKeyword(g: GameState, o: GameObject, id: string): boolean {
  return chars(g, o).keywords.some((k) => k.id === id);
}

/** The colors among the permanents a filter describes ("among legendary creatures you control"), in WUBRG order. */
export function colorsAmong(g: GameState, controller: PlayerId, filter: ObjectFilter, source: GameObject | null): Color[] {
  const out = new Set<Color>();
  // The Grey Havens: "any color among legendary creature cards in your graveyard".
  const ids = filter.zone === 'graveyard' ? (filter.owner === 'you' ? (g.zones.graveyard[controller] ?? []) : g.order.flatMap((p) => g.zones.graveyard[p] ?? [])) : g.zones.battlefield;
  for (const id of ids) {
    const o = g.objects[id]!;
    if (!matchesFilter(g, o, filter, { controller, source, anyZone: filter.zone === 'graveyard' })) continue;
    for (const c of chars(g, o).colors) out.add(c);
  }
  return (['W', 'U', 'B', 'R', 'G'] as Color[]).filter((c) => out.has(c));
}

export function hasRule(g: GameState, o: GameObject, rule: RuleFlag): boolean {
  return chars(g, o).rules.has(rule);
}

export function isPermanentCard(face: FaceDef): boolean {
  return face.types.some((t) => ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'].includes(t));
}

export function power(g: GameState, o: GameObject): number {
  return chars(g, o).power;
}

export function toughness(g: GameState, o: GameObject): number {
  return chars(g, o).toughness;
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

export interface FilterContext {
  /** The player "you" refers to. */
  controller: PlayerId;
  /** The ability's source, for "another" / "other". */
  source?: GameObject | null;
  /** Ignore the zone (trigger look-back, CR 603.10a). */
  anyZone?: boolean;
  /** The object's controller at the time, if it has since left the battlefield. */
  lastController?: PlayerId;
  /** CR 603.10a: a leaves-the-battlefield trigger looks back — counters and modifications as it last existed there. */
  lookBack?: boolean;
}

// An X or a counted amount not yet worked out (only as an effect resolves) matches nothing.
const compare = (v: number, c: { op: string; n: unknown }) =>
  typeof c.n !== 'number' ? false : c.op === 'le' ? v <= c.n : c.op === 'ge' ? v >= c.n : c.op === 'lt' ? v < c.n : c.op === 'gt' ? v > c.n : v === c.n;

/**
 * The zones a filter looks in: its own, or — "target spell or permanent" (Venser, Commit) — each of its
 * alternatives' (CR 115.2: a permanent unless the text says otherwise).
 */
export function filterZones(f: ObjectFilter | undefined): ZoneWord[] {
  if (f?.zone) return [f.zone];
  if (f?.anyOf?.some((a) => a.zone)) return [...new Set(f.anyOf.map((a) => a.zone ?? 'battlefield'))];
  return ['battlefield'];
}

/** A keyword filter word: an id, or "landwalk:island" for one kind of landwalk (CR 702.14). */
function keywordIs(k: { id: string; text?: string }, word: string): boolean {
  if (k.id === word) return true;
  return word.startsWith('landwalk:') && k.id === 'landwalk' && (k.text ?? '').toLowerCase() === word.slice(9);
}

/** Whether an object matches a filter from the compiled AST. */
/** The creatures this one blocks, or that block it (CR 509.1g). */
export function combatPartners(g: GameState, id: string): string[] {
  const combat = g.combat;
  if (!combat) return [];
  const out: string[] = [];
  const blocking = combat.blockers[id];
  if (blocking) out.push(blocking.blocking, ...(blocking.alsoBlocking ?? []));
  for (const [blocker, b] of Object.entries(combat.blockers)) if (b.blocking === id || b.alsoBlocking?.includes(id)) out.push(blocker);
  return out;
}

/** A permanent's characteristics as it last existed on the battlefield (CR 608.2h), where they are kept. */
const asLastKnown = (now: Characteristics, then: NonNullable<GameState['lastKnown']>[string]): Characteristics => ({
  ...now,
  ...(then.name !== undefined ? { name: then.name } : {}),
  types: then.types ?? [],
  subtypes: then.subtypes ?? [],
  supertypes: then.supertypes ?? [],
  colors: (then.colors ?? []) as Characteristics['colors'],
  keywords: (then.keywords ?? []).map((id) => now.keywords.find((k) => k.id === id) ?? { id }),
  power: then.power,
  toughness: then.toughness,
});

/**
 * The object this was (CR 608.2h): as it is, or — once it has left the battlefield — as it last existed there: its
 * controller, counters, name and characteristics, so that a creature that has died still deals its damage with
 * lifelink. Not in any zone's list: something to ask about, never to change. Null when nothing is known of it.
 */
export function asItLastWas(g: GameState, r: ObjectRef): GameObject | null {
  const o = g.objects[r.id];
  if (o && o.zcc === r.zcc) return o;
  const lk = g.lastKnown?.[r.id];
  if (!lk || lk.zcc !== r.zcc) return null;
  // (A token has ceased to exist: its copiable values say what it was.)
  const base = o ?? { id: r.id, card: lk.copy.card, face: lk.copy.face, owner: lk.controller ?? '', controller: lk.controller ?? '', zone: 'graveyard', zcc: r.zcc, tapped: false, sick: false, damage: 0, counters: {}, timestamp: 0, token: true };
  return {
    ...(base as GameObject),
    zone: 'battlefield',
    zcc: r.zcc,
    controller: lk.controller ?? base.controller,
    counters: { ...lk.counters },
    copyOf: { ...lk.copy },
    ...(lk.faceDown ? { faceDown: lk.faceDown } : {}),
    tapped: Boolean(lk.tapped),
    attachedTo: lk.attachedTo,
    chosen: lk.chosen,
    cast: lk.cast,
    last: asLastKnown(chars(g, base as GameObject), lk),
  };
}

/**
 * What the source of an ability is attached to, and what was chosen for it as it entered — for one that has just left the
 * battlefield, as it last existed there (CR 608.2h): "Whenever equipped creature attacks, tap target creature defending
 * player controls" goes on without the Equipment.
 */
const justLeft = (g: GameState, s: GameObject) => (s.zone !== 'battlefield' && s.zone !== 'stack' && g.lastKnown?.[s.id]?.zcc === s.zcc - 1 ? g.lastKnown[s.id] : undefined);
const hostOf = (g: GameState, s: GameObject | null | undefined): ObjectRef | undefined => (s ? (s.attachedTo ?? justLeft(g, s)?.attachedTo) : undefined);
export const chosenFor = (g: GameState, s: GameObject | null | undefined): GameObject['chosen'] => (s ? (s.chosen ?? justLeft(g, s)?.chosen) : undefined);

/** What a creature is attacking — or was, before it left or was removed from combat (CR 508.5). */
export function attackOf(g: GameState, id: string, zcc?: number): { zcc: number; target: AttackTarget } | undefined {
  const a = g.combat?.attackers[id] ?? g.combat?.removed?.[id];
  return a && (zcc === undefined || a.zcc === zcc) ? a : undefined;
}

const defenderOf = (g: GameState, a: { target: AttackTarget }): PlayerId | undefined => (a.target.kind === 'player' ? a.target.player : g.objects[a.target.object]?.controller);
/**
 * "Whenever equipped creature attacks, … target creature defending player controls": the player the creature the trigger is
 * about attacks, or attacked before it left (CR 508.5) — by then the Equipment is on nothing. Else it is asked of the source.
 */
export function boundDefender(g: GameState, f: ObjectFilter, about: ObjectRef | undefined): ObjectFilter {
  const a = f.controller === 'defending' && about ? attackOf(g, about.id) : undefined;
  if (!a) return f;
  const { controller: _c, ...rest } = f;
  return { ...rest, controllerPlayer: defenderOf(g, a) ?? '\u0000none' };
}

/**
 * The source of an ability, or of a trigger set up for later: the object it is now — or, for a token or a copy of a spell
 * that has ceased to exist (CR 111.7, 704.5e), a stand-in for the object it would be now. An ability doesn't need its
 * source to be there (CR 113.7a): a Devil token's "When this token dies, it deals 1 damage" still has something to deal it.
 * The stand-in is in no zone's list, and can only be asked about.
 */
export function abilitySource(g: GameState, id: string): GameObject | undefined {
  const o = g.objects[id];
  if (o) return o;
  const lk = g.lastKnown?.[id];
  const was = lk ? { card: lk.copy.card, face: lk.copy.face, copyOf: { ...lk.copy }, owner: lk.controller ?? '', controller: lk.controller ?? '', zcc: lk.zcc } : g.ceased?.[id];
  return was ? { id, ...was, zone: 'graveyard', zcc: was.zcc + 1, tapped: false, sick: false, damage: 0, counters: {}, timestamp: 0, token: true } : undefined;
}

/**
 * A count a static ability makes of permanents by their types, once for each kind of thing it counts (see `amountMemo`);
 * null where that can't be kept.
 */
export function countedOnce(node: object, f: ObjectFilter, by: string, count: () => number): number | null {
  if (!amountMemo || !counting.length || !onlyTypes(f)) return null;
  const key = `like ${by} ${JSON.stringify(f)}`;
  let m = amountMemo.get(node);
  if (!m) amountMemo.set(node, (m = new Map()));
  let n = m.get(key);
  if (n === undefined) m.set(key, (n = count()));
  return n;
}

/** What a filter can ask that a permanent's types, and what is plain to see of it, answer. */
const ABOUT_TYPES = new Set(['zone', 'types', 'allTypes', 'notTypes', 'subtypes', 'notSubtypes', 'supertypes', 'notSupertypes', 'controller', 'controllerPlayer', 'another', 'otherThan', 'notObject', 'token', 'tapped', 'sharesCreatureTypes', 'sharesCreatureTypeWith']);
/**
 * What a card says, where that is all a filter needs: a count of creatures by their types, while nothing on the table
 * changes any types (layer 4). A count made for each creature of all the others (Coat of Arms) asks this very often.
 */
const onlyTypes = (f: ObjectFilter): boolean => {
  for (const k in f) if (!ABOUT_TYPES.has(k)) return false;
  return true;
};
function typesAsPrinted(g: GameState, o: GameObject, f: ObjectFilter): Characteristics | null {
  if (o.zone !== 'battlefield' || o.last !== undefined || effectsMemo?.g !== g) return null;
  const { types, subtypes } = effectsMemo.layers;
  if (types.length || subtypes.length || o.becameAura || o.ringBearer !== undefined || inGame(g, 'keyword:changeling') || (o.attachedTo && inGame(g, 'keyword:reconfigure'))) return null;
  if (!onlyTypes(f)) return null;
  const { plain } = indexOf(faceOf(g, o));
  if (SHADOW && plain) {
    const now = chars(g, o);
    for (const k of ['types', 'subtypes', 'supertypes'] as const) if (now[k].join() !== plain[k].join()) throw new Error(`${o.card} (${o.id}): ${k} are ${now[k].join(' ')}, not as printed`);
  }
  return plain ?? null;
}

export function matchesFilter(
  g: GameState,
  o: GameObject,
  f: ObjectFilter,
  ctx: FilterContext,
  known?: Characteristics,
): boolean {
  // "target spell or permanent": each alternative names its own zone.
  const altZones = !f.zone && Boolean(f.anyOf?.some((a) => a.zone));
  if (!ctx.anyZone && !altZones && o.zone !== (f.zone ?? 'battlefield')) return false;
  // "~ or another Ally you control": the source itself always matches.
  if (f.orSource && ctx.source && o.id === ctx.source.id) return true;
  // Charix: "that target Charix" — only the source.
  if (f.isSource && (!ctx.source || o.id !== ctx.source.id)) return false;
  const controller = ctx.lastController ?? o.controller;
  // What rules it out without its characteristics, first: most of what's asked about fails on one of these.
  if (!known) {
    if (f.controller === 'you' && controller !== ctx.controller) return false;
    if (f.controller === 'opponent' && controller === ctx.controller) return false;
    if (f.token !== undefined && Boolean(o.token) !== f.token) return false;
    if (f.tapped !== undefined && o.tapped !== f.tapped && !ctx.lookBack) return false;
    if (f.types || f.notTypes) {
      const types = o.zone === 'battlefield' ? typesNow(g, o) : null;
      if (types && ((f.types && !f.types.some((t) => types.includes(t))) || f.notTypes?.some((t) => types.includes(t)))) return false;
    }
  }
  // CR 603.10a: looking back, it's the permanent it was that is asked about: a Vehicle that was crewed died as a creature,
  // a God without the devotion didn't, a Clone died as what it had copied.
  const last = ctx.lookBack && o.zone !== 'battlefield' ? g.lastKnown?.[o.id] : undefined;
  const then = last && last.zcc === o.zcc - 1 ? last : undefined;
  const c = known ?? (then ? asLastKnown(chars(g, o), then) : ((counting.length ? typesAsPrinted(g, o, f) : null) ?? chars(g, o)));
  if (f.types && !f.types.some((t) => c.types.includes(t))) return false;
  if (f.allTypes && !f.allTypes.every((t) => c.types.includes(t))) return false;
  if (f.notTypes?.some((t) => c.types.includes(t))) return false;
  if (f.subtypes && !f.subtypes.some((t) => c.subtypes.includes(t))) return false;
  if (f.notSubtypes?.some((t) => c.subtypes.includes(t))) return false;
  if (f.supertypes && !f.supertypes.every((t) => c.supertypes.includes(t))) return false;
  if (f.notSupertypes?.some((t) => c.supertypes.includes(t))) return false;
  if (f.colors && !f.colors.some((x) => c.colors.includes(x))) return false;
  if (f.notColors?.some((x) => c.colors.includes(x))) return false;
  if (f.colorless && c.colors.length > 0) return false;
  if (f.multicolored && c.colors.length < 2) return false;
  if (f.monocolored && c.colors.length !== 1) return false;
  // Transmute: "with the same mana value as the discarded card".
  if (f.sameManaValueAs === 'self' && (!ctx.source || manaValueOf(g, o) !== manaValueOf(g, ctx.source))) return false;
  // CR 700.6: historic
  if (f.historic && !(c.types.includes('Artifact') || c.supertypes.includes('Legendary') || c.subtypes.includes('Saga'))) return false;
  if (f.notHistoric && (c.types.includes('Artifact') || c.supertypes.includes('Legendary') || c.subtypes.includes('Saga'))) return false;
  // "a creature dealt damage by ~ this turn"
  if (f.damagedBySource && !(ctx.source && damageDealt(g).some((d) => d.to.kind === 'permanent' && d.to.object === o.id && d.source === ctx.source!.id))) return false;
  // Spear of Heliod: "target creature that dealt damage to you this turn" (Witch-king: combat damage only) — as this
  // object (CR 400.7).
  if (f.dealtDamageToYou && !dealtBy(g, o).some((d) => d.to.kind === 'player' && d.to.player === ctx.controller && (f.dealtDamageToYou !== 'combat' || d.combat))) return false;
  if (f.attackedThisTurn && !attacksBy(g, o).length) return false;
  if (f.notCopy && o.spellCopy) return false;
  if (f.castFromZone && !(o.zone === 'stack' && o.cast?.from === f.castFromZone)) return false;
  if (f.notCastFromHand && o.cast?.from === 'hand') return false;
  if (f.ownerPlayer !== undefined && o.owner !== f.ownerPlayer) return false;
  // CR 715: "a creature spell that has an Adventure".
  if (f.hasAdventure && g.cards[o.card]?.layout !== 'adventure') return false;
  // "target creature that player controls" — off the battlefield, its owner (CR 108.4a).
  if (f.controllerPlayer !== undefined && (o.zone === 'battlefield' ? controller : o.owner) !== f.controllerPlayer) return false;
  // Avenging Arrow: "target creature that dealt damage this turn".
  if (f.dealtDamageThisTurn && !dealtBy(g, o).some((d) => d.amount > 0)) return false;
  // Vengeful Ancestor: "a goaded creature" (CR 701.15) — by an effect, or a static "is goaded".
  if (f.goaded && !(o.goadedBy?.length || c.combat.some((r) => r.goaded))) return false;
  // Brought Back: "that were put there from the battlefield this turn" — its latest move this turn, and it's still there.
  if (f.putThereThisTurn) {
    const last = putIntoGraveyard(g)
      .reverse()
      .find((r) => r.event.type === 'moved' && r.event.object === o.id);
    const from = last && last.event.type === 'moved' ? last.event.from : undefined;
    if (o.zone !== 'graveyard' || !from || (f.putThereThisTurn !== 'anywhere' && from !== f.putThereThisTurn)) return false;
  }
  // CR 701.60: "all suspected creatures", "if it's not suspected".
  if (f.suspected !== undefined && (o.zone === 'battlefield' && o.suspected !== undefined) !== f.suspected) return false;
  if (f.controllerHitBySource && !(ctx.source && dealtBy(g, ctx.source).some((d) => d.combat && d.to.kind === 'player' && d.to.player === (ctx.lastController ?? o.controller)))) return false;
  if (f.controller === 'you' && controller !== ctx.controller) return false;
  if ((f.controller === 'opponent' || f.controller === 'not_you') && controller === ctx.controller) return false;
  if (f.controller === 'enchanted' && (!ctx.source?.attachedToPlayer || controller !== ctx.source.attachedToPlayer)) return false;
  if (f.controller === 'defending') {
    // CR 506.2: the player the source is attacking (or whose planeswalker it's attacking).
    // Mjölnir: an Equipment's or Aura's "defending player" is the one its attacking creature attacks.
    const host = hostOf(g, ctx.source);
    const a = ctx.source ? (attackOf(g, ctx.source.id) ?? (host ? attackOf(g, host.id, host.zcc) : undefined)) : undefined;
    if (!a || controller !== defenderOf(g, a)) return false;
  }
  if (f.owner === 'you' && o.owner !== ctx.controller) return false;
  if (f.owner === 'opponent' && o.owner === ctx.controller) return false;
  if (f.other && ctx.source && ctx.source.id === o.id) return false;
  if (f.tapped !== undefined && (then ? Boolean(then.tapped) : o.tapped) !== f.tapped) return false;
  if (f.token !== undefined && Boolean(o.token) !== f.token) return false;
  if (f.commander && !o.commander) return false;
  // Slash the Ranks: "except for commanders" (CR 903.3).
  if (f.commander === false && o.commander) return false;
  if (f.anyOf && !f.anyOf.some((alt) => matchesFilter(g, o, altZones ? { zone: 'battlefield', ...alt } : alt, { ...ctx, anyZone: altZones ? ctx.anyZone : true }, c))) return false;
  // Ajani Unrelenting: "each creature except for tokens you control"; Cyclone Summoner: "… except for Giants, Wizards, and
  // lands".
  if (f.except && matchesFilter(g, o, f.except, { ...ctx, anyZone: true }, c)) return false;
  if (f.sourceAttachedTo && !(ctx.source?.attachedTo && ctx.source.attachedTo.id === o.id && ctx.source.attachedTo.zcc === o.zcc)) return false;
  if (f.notCombat && (f.notCombat !== 'blocking' && g.combat?.attackers[o.id] || (f.notCombat !== 'attacking' && g.combat?.blockers[o.id]))) return false;
  if (f.combat) {
    const attacking = Boolean(g.combat?.attackers[o.id]);
    const blocking = Boolean(g.combat?.blockers[o.id]);
    if (f.combat === 'attacking' && !attacking) return false;
    // CR 506.5: "attacking alone" — no other creature is attacking.
    if (f.attackingAlone && Object.keys(g.combat?.attackers ?? {}).length !== 1) return false;
    if (f.combat === 'blocking' && !blocking) return false;
    if (f.combat === 'attacking_or_blocking' && !attacking && !blocking) return false;
    // Neither until blockers are declared (CR 509.1h).
    if (f.blockedState && (!g.combat?.blockersDone || Boolean(g.combat.attackers[o.id]?.blocked) !== (f.blockedState === 'blocked'))) return false;
    if (f.attackingYou) {
      const t = g.combat?.attackers[o.id]?.target;
      if (t?.kind !== 'player' || t.player !== ctx.controller) return false;
    }
    if (f.attackingYouOrYours) {
      const t = g.combat?.attackers[o.id]?.target;
      const pw = t?.kind === 'planeswalker' ? g.objects[t.object] : undefined;
      if (!t || (t.kind === 'player' ? t.player !== ctx.controller : !pw || pw.controller !== ctx.controller || !chars(g, pw).types.includes('Planeswalker'))) return false;
    }
    if (f.attackingOpponent) {
      const t = g.combat?.attackers[o.id]?.target;
      if (t?.kind !== 'player' || t.player === ctx.controller) return false;
    }
    if (f.attackingPlayer !== undefined || f.attackingPlayerRef) {
      const t = g.combat?.attackers[o.id]?.target;
      if (t?.kind !== 'player' || t.player !== f.attackingPlayer) return false;
    }
  }
  // Sting, the Glinting Dagger: "blocking or blocked by a Goblin or Orc" (CR 509.1g).
  if (f.combatPartner && !combatPartners(g, o.id).some((id) => g.objects[id] && matchesFilter(g, g.objects[id]!, f.combatPartner!, { ...ctx, anyZone: false }))) return false;
  if (f.keywords && !f.keywords.some((k) => c.keywords.some((x) => keywordIs(x, k)))) return false;
  if (f.notKeywords?.some((k) => c.keywords.some((x) => keywordIs(x, k)))) return false;
  // Pollywog Prodigy: "a noncreature spell with mana value less than this creature's power" — in a trigger or static
  // ability, counted now from its source (as an effect resolves, bindFilter has counted it already).
  const counted = (k: { op: string; n: unknown }) => (typeof k.n === 'object' && k.n && ctx.source ? { op: k.op, n: staticAmount(g, k.n as Amount, ctx.source) } : k);
  // Massacre Girl, Known Killer: "if its toughness was less than 1" — looking back, as it last existed (CR 603.10a).
  if (f.power && !compare(c.power, counted(f.power))) return false;
  if (f.toughness && !compare(c.toughness, counted(f.toughness))) return false;
  if (f.manaValue && !compare(then ? then.mv : manaValueOf(g, o), counted(f.manaValue))) return false;
  if (f.firstCastThisTurn) {
    // Maelstrom Nexus: the first spell its controller cast this turn (from that zone) — this one, as a spell on the stack.
    if (o.zone !== 'stack' || !o.cast || o.cast.copy) return false;
    const from = f.firstCastThisTurn.fromZone;
    if (from && o.cast.from !== from) return false;
    const first = casts(g).find((s) => s.player === o.cast!.by && (!from || s.from === from));
    if (first && !(first.id === o.id && (first.zcc === undefined || first.zcc === o.zcc))) return false;
  }
  if (f.combatWithSource) {
    // Trailblazer's Torch: "each creature blocking it" — the equipped creature.
    const at = f.combatWithAttached ? hostOf(g, ctx.source) : undefined;
    const host = at ? g.objects[at.id] : undefined;
    const src = f.combatWithAttached ? (host && (host.zcc === at!.zcc || justLeft(g, host)?.zcc === at!.zcc) ? host : undefined) : ctx.source;
    const cb = g.combat;
    if (!src || !cb) return false;
    // Tinder Wall: "{R}, Sacrifice this creature: It deals 2 damage to target creature it's blocking." — as it last
    // existed on the battlefield, once it's gone (CR 608.2h).
    const zccOf = (x: GameObject) => (x.id === src.id && x.zone !== 'battlefield' ? (g.lastKnown?.[x.id]?.zcc ?? x.zcc) : x.zcc);
    const blocks = (b: GameObject, a: GameObject) => {
      const e = cb.blockers[b.id];
      return Boolean(e && e.zcc === zccOf(b) && (e.blocking === a.id || e.alsoBlocking?.includes(a.id)));
    };
    const blocking = blocks(o, src);
    const blocked = blocks(src, o);
    if (f.combatWithSource === 'blocking' ? !blocking : f.combatWithSource === 'blocked' ? !blocked : !blocking && !blocked) return false;
  }
  if (f.statIsChosenNumber) {
    const n = chosenFor(g, ctx.source)?.number;
    if (n === undefined || (manaValueOf(g, o) !== n && !(c.types.includes('Creature') && (c.power === n || c.toughness === n)))) return false;
  }
  if (f.manaValueAtMostControllersGraveyard && manaValueOf(g, o) > (g.zones.graveyard[o.controller]?.length ?? 0)) return false;
  if (f.manaValueParity && manaValueOf(g, o) % 2 !== (f.manaValueParity === 'even' ? 0 : 1)) return false;
  // "that was dealt damage this turn"
  if (f.damagedThisTurn && o.damagedTurn !== g.turn) return false;
  // "a card named …" (CR 201.2)
  // Witness Protection: a name an effect gave it is its only name.
  const renamed = c.name !== faceOf(g, o).name;
  if (f.name && (renamed ? c.name !== f.name : !(g.cards[o.card]?.faces.some((x) => x.name === f.name) || g.cards[o.card]?.name === f.name))) return false;
  if (f.notName && (g.cards[o.card]?.faces.some((x) => x.name === f.notName) || g.cards[o.card]?.name === f.notName)) return false;
  if (f.manaCostIs && !f.manaCostIs.includes(faceOf(g, o).manaCost)) return false;
  // "with a +1/+1 counter on it" (CR 122.1); looking back, the counters it had on the battlefield (CR 603.10a).
  const counters = then ? (then.counters ?? {}) : o.counters;
  if (f.counter && !(f.counter === 'any' ? Object.values(counters).some((n) => n > 0) : (counters[f.counter] ?? 0) > 0)) return false;
  if (f.notCounter && (f.notCounter === 'any' ? Object.values(counters).some((n) => n > 0) : (counters[f.notCounter] ?? 0) > 0)) return false;
  // CR 702.134a: "with power less than this creature's power"
  if (f.powerBelowSource && (!ctx.source || c.power >= chars(g, ctx.source).power)) return false;
  if (f.powerAboveSource && (!ctx.source || c.power <= chars(g, ctx.source).power)) return false;
  if (f.powerAboveBase && !(c.power > (c.basePower ?? c.power))) return false;
  // Bedrock Tortoise: "with toughness greater than its power".
  if (f.toughnessAbovePower && !(c.toughness > c.power)) return false;
  // Cut Down: "with total power and toughness 5 or less".
  if (f.totalPT && !(f.totalPT.op === 'le' ? c.power + c.toughness <= f.totalPT.n : c.power + c.toughness >= f.totalPT.n)) return false;
  // CR 708.2: "a face-down creature" — as it last existed on the battlefield, looking back.
  if (f.faceDown !== undefined && Boolean(then ? then.faceDown : o.faceDown) !== f.faceDown) return false;
  // CR 107.3: "with {X} in its mana cost".
  if (f.xInCost !== undefined && faceOf(g, o).manaCost.includes('{X}') !== f.xInCost) return false;
  // CR 605.1a: "with a mana ability" — the abilities it has where it is (printed ones off the battlefield).
  if (f.manaAbility !== undefined) {
    // Raggadragga: "Each creature you control with a mana ability gets +2/+2." — read from the characteristics being worked
    // out (layer 6 is done before 7c), not by working them out again.
    const abilities =
      o.zone === 'battlefield'
        ? [...(lostAbilities(g).has(o.id) ? [] : faceOf(g, o).abilities.filter((a) => gateOpen(g, o, a))), ...keywordAbilities(c.keywords)]
        : printedAbilities(faceOf(g, o));
    if (abilities.some((a) => a.kind === 'activated' && Boolean((a as { mana?: boolean }).mana)) !== f.manaAbility) return false;
  }
  // "exiled with ~" (CR 607.2a): what this object's abilities exiled while it was on the battlefield (or on its way).
  if (f.exiledWithSource && !(o.zone === 'exile' && ctx.source && o.exiledBy?.id === ctx.source.id && o.exiledBy.zcc === battlefieldZcc(g, ctx.source))) return false;
  // Semblance Anvil: "Spells you cast that share a card type with the exiled card" (imprint, CR 607.2a).
  if (f.sharesCardTypeWithExiled) {
    const src = ctx.source;
    const exiled = src ? g.zones.exile.filter((id) => g.objects[id]!.exiledBy?.id === src.id && g.objects[id]!.exiledBy!.zcc === battlefieldZcc(g, src)) : [];
    if (!exiled.some((id) => chars(g, g.objects[id]!).types.some((t) => c.types.includes(t)))) return false;
  }
  if (f.powerAboveOthers && g.zones.battlefield.some((id) => id !== o.id && chars(g, g.objects[id]!).types.includes('Creature') && chars(g, g.objects[id]!).power >= c.power)) return false;
  if (f.modified && !(then ? then.modified : isModified(g, o))) return false;
  if (f.attached && !(o.attachedTo && g.objects[o.attachedTo.id]?.zcc === o.attachedTo.zcc)) return false;
  // "creatures that aren't enchanted" — no Aura attached to it.
  if (f.enchanted !== undefined) {
    const enchanted = g.zones.battlefield.some((id) => {
      const a = g.objects[id]!;
      return a.attachedTo?.id === o.id && a.attachedTo.zcc === o.zcc && chars(g, a).subtypes.includes('Aura');
    });
    if (enchanted !== f.enchanted) return false;
  }
  if (f.equipped && !g.zones.battlefield.some((id) => {
    const a = g.objects[id]!;
    return a.attachedTo?.id === o.id && a.attachedTo.zcc === o.zcc && chars(g, a).subtypes.includes('Equipment');
  })) return false;
  if (f.withAttached && !g.zones.battlefield.some((id) => {
    const a = g.objects[id]!;
    return a.attachedTo?.id === o.id && a.attachedTo.zcc === o.zcc && matchesFilter(g, a, f.withAttached!, { ...ctx, anyZone: false });
  })) return false;
  if (f.attachedToObject && (o.attachedTo?.id !== f.attachedToObject.id || o.attachedTo.zcc !== f.attachedToObject.zcc)) return false;
  // CR 303.4: an Aura attached to a player (an unbound reference matches nothing).
  if ((f.attachedToPlayerRef || f.attachedToPlayerId !== undefined) && (f.attachedToPlayerId === undefined || o.attachedToPlayer !== f.attachedToPlayerId)) return false;
  if (f.attachedTo === 'affected') return false;
  if (f.attachedTo) {
    const host = f.attachedTo === 'self' ? ctx.source : ctx.source?.attachedTo ? g.objects[ctx.source.attachedTo.id] : undefined;
    if (!host || o.attachedTo?.id !== host.id || o.attachedTo.zcc !== host.zcc) return false;
  }
  if (f.attachedToType) {
    const host = o.attachedTo ? g.objects[o.attachedTo.id] : undefined;
    if (!host || host.zcc !== o.attachedTo!.zcc || host.zone !== 'battlefield' || !chars(g, host).types.includes(f.attachedToType)) return false;
  }
  if (f.attachedToSource && !(ctx.source?.attachedTo?.id === o.id && ctx.source.attachedTo.zcc === o.zcc)) return false;
  if (f.sharesColorWithSource) {
    const theirs = ctx.source ? chars(g, ctx.source).colors : [];
    if (!c.colors.some((x) => theirs.includes(x))) return false;
  }
  // "of the chosen type/color": what the source's controller chose as it entered (CR 614.12).
  // Cloud Key: the chosen card type (CR 205.2a), otherwise the chosen creature type.
  const chosen = f.chosenType || f.notChosenType || f.chosenColor || f.chosenName ? chosenFor(g, ctx.source) : undefined;
  if (f.chosenType && !(chosen?.cardType ? c.types.includes(chosen.cardType) : chosen?.creatureType && c.subtypes.includes(chosen.creatureType))) return false;
  if (f.notChosenType && chosen?.creatureType && c.subtypes.includes(chosen.creatureType)) return false;
  // Oran-Rief: "that entered this turn" — on the battlefield since it entered this turn.
  if (f.enteredThisTurn && !(o.zone === 'battlefield' && Object.values(g.turnLog.entered ?? {}).some((ids) => ids.includes(o.id)))) return false;
  // Let the Galaxy Burn: "each creature that didn't enter this turn".
  if (f.enteredThisTurn === false && Object.values(g.turnLog.entered ?? {}).some((ids) => ids.includes(o.id))) return false;
  // Shaile, Dean of Radiance: "each creature that entered the battlefield under your control this turn".
  if (f.enteredUnderYou && !(o.zone === 'battlefield' && (g.turnLog.entered?.[ctx.controller] ?? []).includes(o.id))) return false;
  if (f.sharesTypeWithCommander && !sharesTypeWithCommander(g, c, ctx.controller)) return false;
  // Eriette: "enchanted by an Aura you control".
  if (f.enchantedByYou && !g.zones.battlefield.some((id) => {
    const a = g.objects[id]!;
    return a.attachedTo?.id === o.id && a.attachedTo.zcc === o.zcc && a.controller === ctx.controller && chars(g, a).subtypes.includes('Aura');
  })) return false;
  // Shared Animosity: "that shares a creature type with it" — bound to that object's types as the effect applies
  // (bindFilter); unbound, it matches nothing.
  if (f.sharesCreatureTypeWith && !f.sharesCreatureTypes) {
    // Folk Hero: "a spell that shares a creature type with this creature" — the source itself needs no binding.
    if ((f.sharesCreatureTypeWith as { ref?: string }).ref !== 'self' || !ctx.source) return false;
    const theirs = creatureTypesOf(chars(g, ctx.source));
    if (!creatureTypesOf(c).some((t) => theirs.includes(t))) return false;
  }
  if (f.sharesCreatureTypes && !f.sharesCreatureTypes.some((t) => c.subtypes.includes(t)) && !creatureTypesOf(c).some((t) => f.sharesCreatureTypes!.includes(t))) return false;
  if (f.sameName !== undefined && nameOf(g, o) !== f.sameName) return false;
  if (f.sameNameAs && f.sameName === undefined) return false;
  if (f.radianceOf && !(f.radiance && (f.radiance.id === o.id || c.colors.some((x) => f.radiance!.colors.includes(x))))) return false;
  if (f.differentName !== undefined && nameOf(g, o) === f.differentName) return false;
  if (f.otherThan && f.notObject === undefined) {
    // (What a static ability compares with is there to be asked; anything else was bound as the effect applied.)
    const than = (f.otherThan as { ref?: string }).ref;
    const id = than === 'self' ? ctx.source?.id : than === 'attached' ? (hostOf(g, ctx.source)?.id ?? '') : undefined;
    if (id === undefined || id === o.id) return false;
  }
  if (f.notObject !== undefined && (typeof f.notObject === 'string' ? f.notObject === o.id : f.notObject.includes(o.id))) return false;
  if (f.among && !f.among.includes(o.id)) return false;
  if (f.chosenColor && !(chosen?.color && c.colors.includes(chosen.color))) return false;
  // (What it's called now: a copy has the name of what it copies, CR 707.2.)
  if (f.chosenName && !(chosen?.cardName && g.cards[(o.copyOf ?? o).card]?.faces.some((x) => x.name === chosen.cardName) && !o.faceDown)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Mana abilities, summoning sickness, protection
// ---------------------------------------------------------------------------

const BASIC_LAND_MANA: Record<string, ManaColor> = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };

function intrinsicManaAbility(color: ManaColor): ActivatedAbility {
  return {
    kind: 'activated',
    text: `{T}: Add {${color}}.`,
    cost: { tap: true },
    effects: [{ type: 'add_mana', options: [[color]] }],
    mana: true,
  };
}

/**
 * Mana abilities of a permanent, in a stable order: intrinsic basic-land-type
 * abilities first, then compiled ones.
 * CR 305.6: a land with a basic land type has the intrinsic ability "{T}: Add [mana symbol]."
 */
export function manaAbilities(g: GameState, o: GameObject): readonly ActivatedAbility[] {
  return onceOf(g, o, 'mana', () => {
    // (Its characteristics are worked out only where somebody else needs them too.)
    if (stable?.g !== g || !asPrinted(g, o)) return manaAbilitiesNow(g, o);
    const { mana } = indexOf(faceOf(g, o));
    let kept = mana.get(o.zone);
    if (!kept) mana.set(o.zone, (kept = manaAbilitiesNow(g, o)));
    return kept;
  });
}

function manaAbilitiesNow(g: GameState, o: GameObject): ActivatedAbility[] {
  // CR 602.5: "its activated abilities can't be activated" — mana abilities too.
  if (o.zone === 'battlefield' && anyCantActivate(g) && hasRule(g, o, 'cant_activate')) return [];
  const face = faceOf(g, o);
  const out: ActivatedAbility[] = [];
  // CR 613.1f: "loses all abilities"; CR 305.7: a land whose land types were set has only those types' mana abilities.
  const lost = o.zone === 'battlefield' ? lostSets(g) : { ids: NONE, retyped: NONE };
  const gone = lost.ids.has(o.id);
  const retyped = lost.retyped.has(o.id);
  // Ashaya: "Nontoken creatures you control are Forest lands in addition to their other types." — a land by an effect.
  const landNow = face.types.includes('Land') || (o.zone === 'battlefield' && anyAddsLandTypes(g) && chars(g, o).types.includes('Land'));
  // (CR 113.6: on the battlefield only — a Forest card in a hand has no ability to tap it with.)
  if (o.zone === 'battlefield' && (retyped || (!gone && landNow))) {
    // CR 305.6: a land has the mana ability of each basic land type it has — including ones an effect gave it
    // ("Each land is a Swamp in addition to its other land types").
    for (const sub of retyped || (o.zone === 'battlefield' && anyAddsLandTypes(g)) ? chars(g, o).subtypes : face.subtypes) {
      const color = BASIC_LAND_MANA[sub];
      if (color) out.push(intrinsicManaAbility(color));
    }
  }
  // CR 113.6: an ability works where its object is a permanent — or from the zone it says: Simian Spirit Guide's
  // "Exile this card from your hand: Add {R}." from the hand, Jack-o'-Lantern's from the graveyard.
  const here = (a: ActivatedAbility) => (a.zone ?? 'battlefield') === o.zone;
  if (!gone) for (const a of face.abilities) if (a.kind === 'activated' && a.mana && here(a) && gateOpen(g, o, a)) out.push(a);
  // Granted ones ("Creatures you control have "{T}: Add {G}."", CR 613.1f).
  if (o.zone === 'battlefield' && anyGrantedMana(g)) for (const a of keywordAbilities(chars(g, o).keywords)) if (a.kind === 'activated' && a.mana) out.push(a);
  // Thran Portal: "Mana abilities of this land cost an additional 1 life to activate." (CR 601.2f, 602.2b)
  const dearer = o.zone === 'battlefield' && !gone ? printedStatics(face, 'mana_ability_cost') : NO_STATICS;
  if (dearer.length) return out.map((a) => ({ ...a, cost: { ...a.cost, other: [...(a.cost.other ?? []), ...dearer.map((s) => ({ type: 'pay_life', amount: Number(s.effect.life) }))] } }));
  return out;
}

const grantsMana = (kws: KeywordInstance[] | undefined): boolean => Boolean(kws?.some((k) => k.abilities?.some((a) => a.kind === 'activated' && a.mana)));
let grantedManaMemo: { g: GameState; v: boolean } | null = null;

let addsLandTypesMemo: { g: GameState; v: boolean } | null = null;
const BASIC_TYPES = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];
/** Whether any effect gives permanents a basic land type in addition to their others (rare: Urborg, Yavimaya). */
function anyAddsLandTypes(g: GameState): boolean {
  if (!g.effects.length && !inGame(g, 'continuous:land types')) return false;
  if (addsLandTypesMemo?.g === g) return addsLandTypesMemo.v;
  const adds = (subs: string[] | undefined) => Boolean(subs?.some((s) => BASIC_TYPES.includes(s)));
  let v = g.effects.some((e) => {
    const t = e as { subtypes?: string[]; retainTypes?: boolean };
    return Boolean(t.retainTypes) && adds(t.subtypes);
  });
  // Thran Portal: "This land is the chosen type in addition to its other types" — a basic land type chosen as it entered.
  v ||= staticsOf(g, 'continuous').some(([o, a]) => adds((a.effect as ContinuousEffectNode).addTypes?.subtypes) || Boolean((a.effect as ContinuousEffectNode).addTypes?.chosenType && o.chosen?.landType));
  if (charsDepth > 0) addsLandTypesMemo = { g, v };
  return v;
}

let cantActivateMemo: { g: GameState; v: boolean } | null = null;
/** Whether any effect stops activated abilities right now — rare, so mana abilities usually skip the check. */
function anyCantActivate(g: GameState): boolean {
  if (!g.effects.length && !inGame(g, 'continuous:cant_activate')) return false;
  if (cantActivateMemo?.g === g) return cantActivateMemo.v;
  let v = g.effects.some((e) => e.rules?.includes('cant_activate'));
  v ||= staticsOf(g, 'continuous').some(([, a]) => Boolean((a.effect as ContinuousEffectNode).rules?.includes('cant_activate')));
  if (charsDepth > 0) cantActivateMemo = { g, v };
  return v;
}

let manaTriggerMemo: { g: GameState; v: boolean } | null = null;
/** Whether anything triggers on a permanent being tapped for mana (Kinnan, Mana Flare; High Tide this turn) — rare. */
export function anyManaTriggers(g: GameState): boolean {
  if (manaTriggerMemo?.g === g) return manaTriggerMemo.v;
  const v = Boolean(g.manaTriggers?.some((f) => f.turn === g.turn)) || triggersOf(g, 'tapped_for_mana').some(([o]) => o.zone === 'battlefield');
  if (charsDepth > 0) manaTriggerMemo = { g, v };
  return v;
}

/** Whether anything grants a mana ability right now — rare, so other objects skip computing their characteristics. */
function anyGrantedMana(g: GameState): boolean {
  if (!g.effects.length && !inGame(g, 'continuous:mana')) return false;
  if (grantedManaMemo?.g === g) return grantedManaMemo.v;
  let v = g.effects.some((e) => grantsMana(e.keywords));
  const lends = (e: ContinuousEffectNode) => grantsMana(e.keywords) || (e.abilitiesOf !== undefined && e.except !== 'mana');
  v ||= staticsOf(g, 'continuous').some(([, a]) => lends(a.effect as ContinuousEffectNode));
  if (charsDepth > 0) grantedManaMemo = { g, v };
  return v;
}

/**
 * CR 302.6: a creature's {T}/{Q} abilities need continuous control since the turn began;
 * CR 702.10c: haste lifts that restriction.
 */
export function canUseTapAbilities(g: GameState, o: GameObject): boolean {
  if (!hasType(g, o, 'Creature')) return true;
  return !o.sick || hasKeyword(g, o, 'haste');
}

/**
 * For activating {T} and {Q} abilities (not for attacking): Thousand-Year Elixir — "You may activate abilities of
 * creatures you control as though those creatures had haste."
 */
export function canActivateTapAbilities(g: GameState, o: GameObject): boolean {
  if (canUseTapAbilities(g, o)) return true;
  return staticsOf(g, 'player_rule').some(([src, a]) => a.effect.rule === 'abilities_haste' && src.controller === o.controller && src.zone === 'battlefield' && staticConditionHolds(g, a.effect as ConditionalNode, src));
}

const COLOR_NAMES: Record<Color, string> = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' };

/** CR 608.2h: an object's characteristics as it is now, remembered for after it's sacrificed or discarded. */
export function lkiStats(g: GameState, o: GameObject): LKIStats {
  const c = chars(g, o);
  const creatureTypes = c.types.includes('Creature') || c.keywords.some((k) => k.id === 'changeling') ? creatureTypesOf(c) : [];
  return { power: c.power, toughness: c.toughness, mana_value: manaValueOf(g, o), types: [...c.types], subtypes: [...c.subtypes], supertypes: [...c.supertypes], colors: [...c.colors], ...(o.token ? { token: true as const } : {}), ...(creatureTypes.length ? { creatureTypes: [...creatureTypes] } : {}) };
}

/** Spells whose conditional self-rules are being evaluated (a guard against a condition that reads the spell itself). */
const SPELL_CONDITIONS = new Set<string>();

/** CR 702.16g: "protection from A and from B" is two protection abilities. */
export function protectionQualities(g: GameState, o: GameObject): string[] {
  return chars(g, o).keywords.filter((k) => k.id === 'protection' && k.text).flatMap((k) => splitQualities(k.text!));
}

/**
 * Binds a granted protection or hexproof-from keyword to what granted it (CR 702.16a): "the chosen color" and
 * "creatures of the chosen type" become what was chosen, "you" the player who controls the effect. A choice that
 * wasn't made gives no protection.
 */
export function bindQualityKeywords(
  keywords: KeywordInstance[],
  bind: { you: PlayerId; grantedBy?: string; color?: Color | 'colorless' | 'artifacts'; creatureType?: string; cardType?: string; chosenCardType?: string },
): KeywordInstance[] {
  if (!keywords.some((k) => ((k.id === 'protection' || k.id === 'hexproof_from') && k.text) || k.id === 'untargetable_by_opponents' || (k.id === 'untargetable' && k.opponents))) return keywords;
  return keywords.flatMap((k) => {
    // Vines of Vastwood: "your opponents" are the granting effect's controller's.
    if (k.id === 'untargetable_by_opponents' || (k.id === 'untargetable' && k.opponents)) return [{ ...k, you: bind.you }];
    if ((k.id !== 'protection' && k.id !== 'hexproof_from') || !k.text) return [k];
    let ok = true;
    const parts = splitQualities(k.text).map((q) => {
      const r = readQuality(q);
      if (r?.kind === 'chosen_color' || r?.kind === 'choice') {
        if (!bind.color) ok = false;
        return bind.color === 'colorless' || bind.color === 'artifacts' ? bind.color : COLOR_NAMES[bind.color as Color] ?? q;
      }
      if (r?.kind === 'type_choice') {
        if (!bind.cardType) ok = false;
        return bind.cardType ?? q;
      }
      // Serra's Emissary: "the chosen card type" — what was chosen as the granting permanent entered.
      if (r?.kind === 'chosen_card_type') {
        const plural = bind.chosenCardType ? cardTypePlural(bind.chosenCardType) : undefined;
        if (!plural) ok = false;
        return plural ?? q;
      }
      if (r?.kind === 'objects' && r.match.chosenType) {
        if (!bind.creatureType) ok = false;
        return `${bind.creatureType ?? ''} creatures`.toLowerCase();
      }
      return q;
    });
    return ok ? [{ ...k, text: parts.join(' and from '), you: bind.you, ...(bind.grantedBy ? { grantedBy: bind.grantedBy } : {}) }] : [];
  });
}

/** CR 702.16a: whether `source` has the quality — `holder` has the keyword, `you` is who "you" means in it. */
export function sourceHasQuality(g: GameState, holder: GameObject, source: GameObject, q: string, you: PlayerId, byAbility = false): boolean {
  const r = readQuality(q);
  if (!r) return false;
  const c = chars(g, source);
  const colorIn = (colors: Iterable<Color>) => [...colors].some((x) => c.colors.includes(x));
  switch (r.kind) {
    case 'everything':
      return true;
    case 'color':
      return c.colors.includes(r.color);
    case 'colored':
      return c.colors.length > 0;
    case 'multicolored':
      return c.colors.length > 1;
    case 'monocolored':
      return c.colors.length === 1;
    case 'colorless':
      return c.colors.length === 0;
    // Not bound when granted: its own choice ("This creature has protection from the chosen color").
    case 'chosen_color':
      return Boolean(holder.chosen?.color && c.colors.includes(holder.chosen.color));
    case 'choice':
    case 'type_choice':
      return false;
    case 'mana_value': {
      const mv = manaValueOf(g, source);
      return r.cmp === 'lte' ? mv <= r.n : r.cmp === 'gte' ? mv >= r.n : mv === r.n;
    }
    case 'opponents':
      return source.controller !== you;
    // Volatile Stormdrake: "hexproof from activated and triggered abilities" — whatever they're of.
    case 'abilities':
      return byAbility;
    // CR 702.16k: protection from a player — what they control (and, off the battlefield, own).
    case 'chosen_player':
      return Boolean(holder.chosen?.player) && source.controller === holder.chosen!.player;
    // Not bound when granted: its own choice ("This creature has protection from the chosen card type").
    case 'chosen_card_type':
      return Boolean(holder.chosen?.cardType) && c.types.includes(holder.chosen!.cardType!);
    // Runed Halo: the name its controller chose (a face-down source has none, CR 708.2).
    case 'chosen_name':
    {
      const n = holder.chosen?.cardName;
      if (!n || (source.faceDown && (source.zone === 'battlefield' || source.zone === 'stack'))) return false;
      return c.name !== faceOf(g, source).name ? c.name === n : Boolean(g.cards[source.card]?.faces.some((x) => x.name === n) || g.cards[source.card]?.name === n);
    }
    case 'its_colors':
      return colorIn(chars(g, holder).colors);
    case 'colors_among_yours':
      return colorIn(new Set(g.zones.battlefield.filter((id) => g.objects[id]!.controller === you).flatMap((id) => chars(g, g.objects[id]!).colors)));
    case 'mana_values_among_yours': {
      const mvs = g.zones.battlefield.filter((id) => g.objects[id]!.controller === you && (!r.type || chars(g, g.objects[id]!).types.includes(r.type))).map((id) => manaValueOf(g, g.objects[id]!));
      return mvs.includes(manaValueOf(g, source));
    }
    case 'outside_identity': {
      // CR 903.4: the combined color identity of your commanders; with no commander, no protection (Commander's Plate ruling).
      const commanders = Object.values(g.objects).filter((o) => o.commander && o.owner === you);
      if (!commanders.length) return false;
      const identity = new Set(commanders.flatMap((o) => (g.cards[o.card]?.colorIdentity ?? []) as Color[]));
      return c.colors.some((x) => !identity.has(x));
    }
    case 'objects': {
      const m = r.match;
      if (m.types && !m.types.every((t) => c.types.includes(t))) return false;
      const creatureTypes = (x: string) => (c.keywords.some((k) => k.id === 'changeling') && isCreatureType(x)) || c.subtypes.includes(x);
      if (m.subtype && !creatureTypes(m.subtype)) return false;
      if (m.notSubtype && creatureTypes(m.notSubtype)) return false;
      if (m.chosenType && !(holder.chosen?.creatureType && creatureTypes(holder.chosen.creatureType))) return false;
      if (m.supertype && !c.supertypes.includes(m.supertype)) return false;
      if (m.color && !c.colors.includes(m.color)) return false;
      if (m.colored && !c.colors.length) return false;
      if (m.opponents && source.controller === you) return false;
      if (m.spell && source.zone !== 'stack') return false;
      if (m.counter && !(source.zone === 'battlefield' && (source.counters[m.counter] ?? 0) > 0)) return false;
      if (m.ringBearer && !isRingBearer(source)) return false;
      return true;
    }
  }
}

function hasQualityKeyword(g: GameState, o: GameObject, id: string, source: GameObject, keep?: (k: KeywordInstance) => boolean, byAbility = false): boolean {
  return chars(g, o).keywords.some(
    (k) => k.id === id && k.text && !keep?.(k) && splitQualities(k.text).some((q) => sourceHasQuality(g, o, source, q, (k.you as PlayerId | undefined) ?? o.controller, byAbility)),
  );
}

/**
 * Whether `o` has protection from `source` (CR 702.16a). CR 702.16j: "everything" covers every source. Qualities
 * chosen as they're granted ("the color of your choice") were bound then (bindQualityKeywords).
 */
export function hasProtectionFrom(g: GameState, o: GameObject, source: GameObject): boolean {
  return hasQualityKeyword(g, o, 'protection', source);
}

/**
 * CR 702.16c–d: protection means it can't be enchanted or equipped by an Aura or Equipment with that quality —
 * unless the protection says "This effect doesn't remove this Aura" (or "… Auras").
 */
export function protectedFromAttachment(g: GameState, o: GameObject, attachment: GameObject): boolean {
  const aura = faceOf(g, attachment).subtypes.includes('Aura');
  return hasQualityKeyword(g, o, 'protection', attachment, (k) => aura && (k.keeps === 'auras' || (k.keeps === 'source' && k.grantedBy === attachment.id)));
}

/** CR 702.11d: "hexproof from [quality]". */
export function hasHexproofFrom(g: GameState, o: GameObject, source: GameObject, byAbility: boolean): boolean {
  return hasQualityKeyword(g, o, 'hexproof_from', source, undefined, byAbility);
}

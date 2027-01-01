/**
 * MagicEngine rules engine.
 *
 *   - Pure and deterministic: no DOM, no clock, no Math.random. Same seed and same actions give the same game, in the browser
 *     or on the server.
 *   - createGame() sets up; apply(state, action) is the only way state changes. It returns the new state plus the events it
 *     produced.
 *   - When a player must decide, state.pending says who and what.
 *   - The rules are carried out in Rust (crates/engine), where they are cited as "CR x.y"; this is how TypeScript calls it.
 */
import type { ActivatedAbility, CardDef, Color, FaceDef, ManaSpend, ObjectFilter, RuleFlag, TargetSpec } from '@mtg/schema';
import type { Action, AttackTarget, Characteristics, ChoiceAnswer, CostChoices, GameEvent, GameObject, GameState, ManaColor, ManaPool, ObjectId, PlayerId, Seed, Target, TargetPrompt, TargetRef, ZoneName } from './types.js';
import { act, ask, become, begin, keptFor, numberIfKnown, objectsAfter, type Changes } from './core.js';

export { setStrict, useCore, type Core } from './core.js';
export * from './history.js';
export * from './players.js';
export * from './types.js';

export type Result = { ok: true; state: GameState; events: GameEvent[] } | { ok: false; error: string };

export interface PlayerSetup {
  id: PlayerId;
  name: string;
  deck: string[];
  commanders?: string[];
  /** CR 702.139a: the card from outside the game revealed as this player's companion; the game isn't made if their deck breaks its condition. */
  companion?: string;
  /** CR 400.11a: the cards they own outside the game. */
  outside?: string[];
  stickers?: string[];
  /** For simulations: when this player passes without being asked (PlayerState.passes). */
  passes?: 'always' | 'between_mains';
  /** CR 603.3b: this player is asked for the order of their own triggers that go on the stack together; otherwise they go as they triggered. */
  ordersTriggers?: true;
  /** CR 717.2: their Attraction deck, ten or more with different names; if none is said, a deck that opens Attractions has every one among `cards`. */
  attractions?: string[];
  /** CR 315.2, 905.4: the conspiracies they put into the command zone; what hidden agenda asks for is their first choice in the game. */
  conspiracies?: string[];
  /**
   * CR 905.2b: what they noted as they drafted cards of a name: `{ 'Lurking Automaton': ['7'], Regicide: ['W', 'U', 'B'] }`; for Arcane Savant and its
   * kind the cards exiled with it, for Animus of Predation the cards removed from the draft.
   */
  drafted?: Record<string, string[]>;
}
export interface NewGameOptions {
  players: PlayerSetup[];
  cards: Record<string, CardDef>;
  format?: 'commander' | 'constructed';
  seed: Seed;
  firstPlayer?: PlayerId;
  /** CR 407.1: each player's ante is a random card of their deck. Otherwise cards for such games only are left out of decks. */
  ante?: true;
}

export const createGame = ({ cards, ...options }: NewGameOptions): { state: GameState; events: GameEvent[] } => {
  const { state, answer } = begin<{ events: GameEvent[] }>('create', cards, options);
  return { state, events: answer.events };
};
export const apply = (g: GameState, a: Action): Result => act<GameEvent>('apply', g, a);
/** What an action would come to, with nothing asked on the way (which of several replacement effects applies first). */
export const foresee = (g: GameState, a: Action): Result => act<GameEvent>('foresee', g, a);
/** Changes this very state. Null: refused, and nothing has changed. */
export function applyInPlace(g: GameState, a: Action): GameEvent[] | null {
  const r = apply(g, a);
  if (!r.ok) return null;
  become(g, r.state);
  return r.events;
}

export const legalActions = (g: GameState, player: PlayerId): Action[] => ask('legal_actions', g, player);

// --- what objects are ------------------------------------------------------------------------------------------------------

const characteristics = new WeakMap<GameState, { of: number; by: Map<ObjectId, Characteristics> }>();
export function chars(g: GameState, o: GameObject): Characteristics {
  const of = keptFor(g);
  let k = characteristics.get(g);
  if (k?.of !== of) characteristics.set(g, (k = { of, by: new Map() }));
  let c = k.by.get(o.id);
  if (!c) {
    const all = ask<Record<ObjectId, Omit<Characteristics, 'rules'> & { rules: RuleFlag[] }>>('chars', g, o.id, o.zone === 'battlefield');
    for (const [id, x] of Object.entries(all)) k.by.set(id, { ...x, rules: new Set(x.rules) });
    c = k.by.get(o.id);
    if (!c) throw new Error(`no such object ${o.id}`);
  }
  return c;
}
/** (Kept for those who worked out much about one state at once: the engine now keeps what it has worked out by itself.) */
export const withStableChars = <T>(_g: GameState, fn: () => T): T => fn();
export const withCharsCache = <T>(fn: () => T): T => fn();
export const hasType = (g: GameState, o: GameObject, type: string): boolean => chars(g, o).types.includes(type);
export const hasKeyword = (g: GameState, o: GameObject, id: string): boolean => chars(g, o).keywords.some((k) => k.id === id);
export const hasRule = (g: GameState, o: GameObject, rule: RuleFlag): boolean => chars(g, o).rules.has(rule);
export const power = (g: GameState, o: GameObject): number => chars(g, o).power;
export const toughness = (g: GameState, o: GameObject): number => chars(g, o).toughness;
export const hasProtectionFrom = (g: GameState, o: GameObject, source: GameObject): boolean => ask('protected_from', g, o.id, source.id);
export const protectionQualities = (g: GameState, o: GameObject): string[] => ask('protections', g, o.id);
export const manaAbilities = (g: GameState, o: GameObject): ActivatedAbility[] => ask('mana_abilities', g, o.id);
export const activatedAbilities = (g: GameState, o: GameObject): ActivatedAbility[] => ask('activated_abilities', g, o.id);
export const faceOf = (g: GameState, o: GameObject): FaceDef => ask('face', g, o.id);
export const nameOf = (g: GameState, o: GameObject): string => ask('name', g, o.id);
export const manaValueOf = (g: GameState, o: GameObject): number => ask('mana_value', g, o.id);
export interface FilterContext {
  controller: PlayerId;
  source?: GameObject | null;
  anyZone?: boolean;
  lastController?: PlayerId;
  lookBack?: boolean;
}
export const matchesFilter = (g: GameState, o: GameObject, f: ObjectFilter, ctx: FilterContext): boolean => ask('matches', g, o.id, f, { ...ctx, source: ctx.source?.id });

// --- what an action asks for --------------------------------------------------------------------------------------------------

type Choosing = Extract<Action, { type: 'cast' | 'activate' }>;
type Paying = Extract<Action, { type: 'cast' | 'activate' | 'activate_mana' | 'turn_face_up' }>;
/** An action that can have an X in its cost (CR 107.3). */
type WithX = Extract<Action, { type: 'cast' | 'activate' | 'turn_face_up' }>;
/** The modes a modal spell or ability offers, as they can be chosen now. */
export interface ModeMenu {
  min: number;
  max: number;
  /** "You may choose the same mode more than once." */
  repeat: boolean;
  /** Modes that can't be chosen again ("choose one that hasn't been chosen this turn"). */
  used: number[];
  /** CR 700.2i: the most pawprints the chosen modes may add up to. */
  budget?: number;
  /** `noTargets`: the mode can't be chosen now — there is nothing legal for one of its targets (CR 700.2a). */
  options: { text: string; manual: boolean; cost?: string; weight?: number; noTargets?: true }[];
}
/** One thing a player decides as a cost is paid (CR 601.2h): which objects one part of it takes. */
export interface CostPrompt {
  list: 'sacrifice' | 'discard' | 'exile' | 'crew' | 'returned' | 'reveal' | 'blighted' | 'processed' | 'convoke' | 'improvise' | 'delve' | 'waterbend';
  at: number;
  min: number;
  max: number;
  candidates: ObjectId[];
  chosen: ObjectId[];
  verb: string;
  text: string;
  total?: { need: number; of: 'power' | 'mana value'; each: Record<ObjectId, number> };
  optional?: true;
}
export const choiceModes = (g: GameState, a: Choosing): ModeMenu | null => ask('choice_modes', g, a);
export const choicePrompts = (g: GameState, a: Choosing, modes: number[] | undefined = a.modes): TargetPrompt[] => ask('choice_prompts', g, a, modes);
export const costPrompts = (g: GameState, a: Paying): CostPrompt[] => ask('cost_prompts', g, a);
/** Whether a cost prompt leaves the player anything to decide: more candidates than it takes, or a number that is theirs to pick. */
export const costPromptOpen = (p: CostPrompt): boolean => p.min !== p.max || p.candidates.length > p.min;
/** The action with these answers to its cost prompts (one list of objects per prompt, in the prompts' order). */
export function withCostAnswers<T extends Paying>(a: T, prompts: readonly CostPrompt[], answers: readonly (readonly ObjectId[])[]): T {
  const costs: CostChoices = { ...(a.costs ?? {}) };
  for (const list of new Set(prompts.map((p) => p.list))) {
    const all = prompts.flatMap((p, i) => (p.list === list ? [...(answers[i] ?? [])] : []));
    if (all.length) costs[list] = all;
    else delete costs[list];
  }
  return { ...a, costs };
}
export const defaultCastChoice = (g: GameState, player: PlayerId, id: ObjectId): { targets?: Target[][]; modes?: number[] } | null => ask('default_cast', g, player, id);
export const defaultChoiceAtX = (g: GameState, a: WithX, x: number): { targets?: Target[][]; modes?: number[]; costs?: CostChoices } | null => ask('default_at_x', g, a, x);
export const whyNotActivated = (g: GameState, player: PlayerId, object: ObjectId, ability: number): string | null => ask('why_not_activated', g, player, object, ability);

// --- targets (CR 115) ------------------------------------------------------------------------------------------------------------

let byAbility = false;
/** Whose targets are asked about in there: an ability's (CR 115.1), else a spell's. */
export function targetingAs<T>(ability: boolean, fn: () => T): T {
  const before = byAbility;
  byAbility = ability;
  try {
    return fn();
  } finally {
    byAbility = before;
  }
}
const how = () => ({ ability: byAbility });
export const targetCandidates = (g: GameState, controller: PlayerId, spec: TargetSpec, source: GameObject | null): Target[] => ask('target_candidates', g, controller, spec, source?.id, null, how());
export const targetPrompts = (g: GameState, controller: PlayerId, specs: TargetSpec[], source: GameObject | null, x = 0): TargetPrompt[] => ask('target_prompts', g, controller, specs, source?.id, x, how());
export const canChooseTargets = (g: GameState, controller: PlayerId, specs: TargetSpec[], source: GameObject | null, x = 0): boolean => ask('can_choose_targets', g, controller, specs, source?.id, x, how());
export const defaultTargets = (g: GameState, controller: PlayerId, specs: TargetSpec[], source: GameObject | null, x = 0): Target[][] | null => ask('default_targets', g, controller, specs, source?.id, x, how());
export const isLegalTarget = (g: GameState, controller: PlayerId, spec: TargetSpec, t: TargetRef | Target, source: GameObject | null): boolean => ask('is_legal_target', g, controller, spec, source?.id, null, how(), t);
/** The first of these targets that may be chosen together (`related`: "with different controllers", "that share a creature type"). */
export const relatedPick = (g: GameState, related: NonNullable<TargetPrompt['related']>, candidates: readonly Target[], n: number): Target[] => ask('related_pick', g, related, candidates, n);

// --- combat (CR 508, 509) ----------------------------------------------------------------------------------------------------------

type Attack = { attacker: ObjectId; target: AttackTarget };
export const attackTargets = (g: GameState): AttackTarget[] => ask('attack_targets', g);
export const attackRestriction = (g: GameState, o: GameObject, target: AttackTarget): string | null => ask('attack_restriction', g, o.id, target);
export const attackTax = (g: GameState, attacks: readonly Attack[]): string => ask('attack_tax', g, attacks);
/** Why these attackers can't be a band, if they can't (CR 702.22c). */
export const bandProblem = (g: GameState, attacks: readonly Attack[], band: readonly ObjectId[]): string | null => ask('band_problem', g, attacks, band);
export const mustAttack = (g: GameState, o: GameObject): boolean => ask('must_attack', g, o.id);
export const fewestAttackers = (g: GameState): Attack[] => ask('fewest_attackers', g);
export const defendingPlayers = (g: GameState): PlayerId[] => ask('defending_players', g);
/** Why this creature can't block that one, if it can't. */
export const blockProblem = (g: GameState, blocker: GameObject, attacker: GameObject): string | null => ask('block_problem', g, blocker.id, attacker.id);
export const blockDeclarationProblem = (g: GameState, player: PlayerId, blocks: { blocker: ObjectId; attacker: ObjectId }[]): string | null => ask('blocks_problem', g, player, blocks);

// --- mana ------------------------------------------------------------------------------------------------------------------------------

/** A mana cost, taken apart (CR 107.4). */
export interface ManaCost {
  generic: number;
  /** Colored and colorless ({C}) symbols that need that exact type. */
  specific: Partial<Record<ManaColor, number>>;
  /** Hybrid symbols: each entry lists the ways it can be paid (a color, or "2" for two generic). */
  hybrid: string[][];
  /** Number of {X} symbols. */
  x: number;
  /** CR 107.4h: {S} symbols, each paid with one mana from a snow source. */
  snow?: number;
  /** Symbols nothing here can pay. */
  unsupported: string[];
  /** CR 107.4f: Phyrexian symbols — each paid with one mana of (one of) its color(s) or with 2 life. */
  phyrexian: ManaColor[][];
}
export const parseManaCost = (cost: string): ManaCost => ask('mana_cost', null, cost);
/** What is left of the pool once this is paid from it, or null if it can't be (CR 118.3). */
export const payFromPool = (pool: ManaPool, cost: ManaCost, x = 0): ManaPool | null => ask('pay_from_pool', null, pool, cost, x);
export const emptyPool = (): ManaPool => ({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
export interface PlannedActivation {
  object: ObjectId;
  ability: number;
  choice?: number | string;
  bonus?: (number | string)[];
  costs?: CostChoices;
}
/** Which permanents to tap to pay for this, or null if it can't be paid. */
export const planAutoTap = (g: GameState, player: PlayerId, cost: ManaCost, x = 0, exclude: readonly ObjectId[] = []): PlannedActivation[] | null => ask('plan_auto_tap', g, player, cost, x, exclude);
export const manaMade = (g: GameState, player: PlayerId, id: ObjectId, index: number): { amount: number; now: boolean } => ask('mana_made', g, player, id, index);
/** What has been chosen for the permanents, or has become of them, that their cards don't show, and how spells were cast: by their ids. */
export const marks = (g: GameState, viewer: PlayerId | null): Record<ObjectId, string[]> => ask('marks', g, viewer);
/** Null: as many as they like. */
export const maxHandSize = (g: GameState, player: PlayerId): number | null => ask('max_hand_size', g, player);
export const anyColorChoices = (g: GameState, player: PlayerId, identity = false, effect?: object, source?: GameObject | null): Color[] => ask('any_color', g, player, identity, effect, source?.id);
export type { ManaSpend };

// --- what a player sees ------------------------------------------------------------------------------------------------------------------

/** Who makes this player's decisions now: another player for the turn they control them, else the player (CR 723.5). */
export function decidesFor(g: Pick<GameState, 'controlled' | 'players'>, player: PlayerId): PlayerId {
  const c = g.controlled;
  return c && c.player === player && !g.players[c.by]?.lost ? c.by : player;
}
export interface PlayerView extends Omit<GameState, 'objects' | 'zones' | 'cards' | 'pending' | 'rng'> {
  viewer: PlayerId | null;
  objects: Record<ObjectId, GameObject>;
  cards: Record<string, CardDef>;
  zones: {
    library: Record<PlayerId, number>;
    hand: Record<PlayerId, ObjectId[] | number>;
    graveyard: Record<PlayerId, ObjectId[]>;
    battlefield: ObjectId[];
    exile: ObjectId[];
    command: ObjectId[];
  };
  /** Cards of a library the viewer sees where they are, from the top: revealed, or looked at (scry). */
  tops?: Record<PlayerId, ObjectId[]>;
  /** The viewer's own pending choice in full; someone else's only as who and what kind. */
  pending: NonNullable<GameState['pending']> | { kind: NonNullable<GameState['pending']>['kind']; player: PlayerId; hidden: true } | null;
}

const everywhere = new Map<string, CardDef>();
const cardOf = (g: GameState, key: string): CardDef => {
  let c = g.cards[key] ?? everywhere.get(key);
  if (!c) everywhere.set(key, (c = ask<CardDef>('card', null, key)));
  return c;
};
/**
 * What a player may see. `last`: the view the same player had of an earlier state of this game: what hasn't changed since is
 * the very same in both, so that it is quickly seen what has. (A view isn't changed by whoever is given it.)
 */
export function viewFor(g: GameState, viewer: PlayerId | null, last?: { view: PlayerView; of: GameState } | null): PlayerView {
  const r = ask<(PlayerView | Changes) & { cardKeys?: string[] }>('view', g, viewer, ...(last ? [numberIfKnown(last.of)] : []));
  const { cardKeys, ...v } = r;
  const cards = cardKeys ? Object.fromEntries(cardKeys.map((k) => [k, cardOf(g, k)])) : last!.view.cards;
  if (!('set' in v)) return { ...(v as PlayerView), cards };
  const now = { ...last!.view, ...v.set, objects: objectsAfter(last!.view.objects, v), cards } as PlayerView;
  for (const [k, l] of Object.entries(v.more ?? {})) Object.assign(now, { [k]: [...(last!.view as unknown as Record<string, unknown[]>)[k]!, ...l] });
  for (const k of v.unset ?? []) delete (now as unknown as Record<string, unknown>)[k];
  return now;
}
/** Choices everyone sees made. (The others — which cards are kept on top, put on the bottom — only that they were.) */
export type SeenAction = Action | { type: 'choose'; player: PlayerId; hidden: ChoiceAnswer['kind'] };
export function actionFor(action: Action, viewer: PlayerId | null, after?: GameState): SeenAction {
  if (action.player === viewer || action.type !== 'choose') return action;
  const seen = after ? ask<Action | null>('seen_action', after, action, viewer) : OPEN.has(action.answer.kind) ? action : null;
  return seen ? action : { type: 'choose', player: action.player, hidden: action.answer.kind };
}
const OPEN: ReadonlySet<ChoiceAnswer['kind']> = new Set<ChoiceAnswer['kind']>(['mulligan', 'opening_battlefield', 'keep_tapped', 'untap_limit', 'legend_rule', 'commander_zone', 'manual_resolution', 'declare_attackers', 'declare_blockers', 'assign_combat_damage', 'trigger_targets', 'copy_targets', 'may', 'choose_option', 'pay', 'sacrifice', 'proliferate']);
/** The events of an action as one player saw them. `after`: the game once the action was applied. */
export const eventsFor = (after: GameState, events: readonly GameEvent[], viewer: PlayerId | null): GameEvent[] => ask('events_for', after, events, viewer);

/** The card key of a card the viewer can't see. */
export const UNKNOWN_CARD = '?';
/** The view as a game state again, each card the viewer can't see an unknown one: for a client to ask the engine about. */
export function stateFromView(v: PlayerView): GameState {
  const { viewer: _v, tops, objects: shownObjects, zones, cards, pending, ...rest } = v;
  const objects: Record<ObjectId, GameObject> = { ...shownObjects };
  const unknown = (owner: PlayerId, zone: 'hand' | 'library', i: number): ObjectId => {
    const id = `?${zone}:${owner}:${i}`;
    objects[id] = { id, card: UNKNOWN_CARD, owner, controller: owner, zone, zcc: 0, face: 0, tapped: false, sick: false, damage: 0, counters: {}, timestamp: 0 };
    return id;
  };
  const library: Record<PlayerId, ObjectId[]> = {};
  const hand: Record<PlayerId, ObjectId[]> = {};
  for (const p of v.order) {
    const held = zones.hand[p] ?? 0;
    hand[p] = typeof held === 'number' ? Array.from({ length: held }, (_, i) => unknown(p, 'hand', i)) : [...held];
    // What is seen of a library: cards on top, where they are; others (a search, cards looked at) somewhere under them.
    const top = tops?.[p] ?? [];
    const others = Object.values(shownObjects).filter((o) => o.zone === 'library' && o.owner === p && !top.includes(o.id)).map((o) => o.id);
    const n = Math.max(0, (zones.library[p] ?? 0) - top.length - others.length);
    library[p] = [...top, ...others, ...Array.from({ length: n }, (_, i) => unknown(p, 'library', i))];
  }
  return {
    ...rest,
    cards: { ...cards, [UNKNOWN_CARD]: cardOf({ cards } as GameState, UNKNOWN_CARD) },
    objects,
    zones: { library, hand, graveyard: zones.graveyard, battlefield: zones.battlefield, exile: zones.exile, command: zones.command },
    pending: pending && 'hidden' in pending ? { kind: pending.kind, player: pending.player } : pending,
    rng: 0,
  } as GameState;
}

// --- searching ------------------------------------------------------------------------------------------------------------------------

export interface LineSearch {
  /** Turns of the deck's own the search looks at. */
  turns: number;
  /** Milliseconds to search for. */
  time: number;
  /** The most positions to look at: the same search each time, however fast the machine. */
  limit?: number;
  /** Sets of cards that win together. Those the deck has are looked for. */
  combos: readonly (readonly string[])[];
  /** Stop at the first win found, not looking for a faster one. */
  any?: boolean;
  /** Cards to have in the opening hand, by name, in place of as many of those dealt. */
  hand?: readonly string[];
  /** Positions kept at each step to begin with; more as time goes on. */
  width: number;
}
/** The fastest win the player `you` can be found to have from a shuffle, the others doing nothing (crates/engine/src/solve.rs). */
export function searchLine({ cards, ...options }: NewGameOptions, search: LineSearch): { state: GameState; turn: number | null; positions: number; log: Action[] } {
  const { state, answer } = begin<{ turn: number | null; positions: number; log: Action[] }>('find_line', cards, options, search);
  return { state, turn: answer.turn, positions: answer.positions, log: answer.log };
}

// --- by hand, for tests ----------------------------------------------------------------------------------------------------------------

export function moveObject(g: GameState, id: ObjectId, to: ZoneName, events: GameEvent[], opts: object = {}): void {
  const r = act<GameEvent>('move', g, id, to, opts);
  if (!r.ok) throw new Error(r.error);
  become(g, r.state);
  events.push(...r.events);
}
/** A new object for a card, straight into a zone, whatever the rules say of it. */
export function createObject(g: GameState, card: string, owner: PlayerId, zone: Exclude<ZoneName, 'stack'>): GameObject {
  const id = `o${g.nextId++}`;
  const here = zone === 'battlefield';
  const o: GameObject = { id, card, owner, controller: owner, zone, zcc: 0, face: 0, tapped: false, sick: here, damage: 0, counters: {}, timestamp: ++g.clock, ...(here ? { baseController: owner } : {}) };
  g.objects[id] = o;
  const z = g.zones[zone];
  (Array.isArray(z) ? z : (z[owner] ??= [])).push(id);
  return o;
}

/** What the rules make true whenever a player has priority (crates/engine/src/rule_checks.rs), by the number of the rule. */
export const ruleChecks = (): { rule: string; says: string }[] => ask('rule_checks', null);
/** The first of them this state breaks, if any: "CR 704.5f: … — what is wrong". `before`: the state one action earlier. */
export const checkRules = (g: GameState, before?: GameState): string | null => ask('check_rules', g, before?.turn);
/** What is wrong with the state whatever the rules say: an object in two places, or in none. */
export const checkInvariants = (g: GameState): string | null => ask('check_invariants', g);

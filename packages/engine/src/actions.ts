import { cloneState, freeze } from './clone.js';
import { inGame } from './kinds.js';
import { activationProhibited, castProhibition, loyaltyProhibited } from './cast-bans.js';
import { drawOrDredge } from './dredge.js';
import { unlockHalf } from './rooms.js';
import { drawStepDraws, untapStep } from './flow.js';
import { OrderNeeded, deciding, lookingAhead } from './instead.js';
import { STEPS } from './types.js';
import { abilitySources, livePlayers } from './zones.js';
import { auraTargetSpec } from './permanents.js';
import { helperChoices, helperKeywords, helpWith, payHelpers } from './helpers-cost.js';
import { ensureFaceDownDefs, faceDownFace, FACE_DOWN_KEYWORDS } from './face-down.js';
import type { ActivatedAbility, Amount, CardDef, ConditionNode, Cost, EffectNode, FaceDef, CastOptionNode, CostModifierNode, KeywordInstance, ObjectFilter, SpellAbility, StaticAbility, TargetsFilter } from '@mtg/schema';
import { fitsTargets } from './targets-filter.js';
import { amountOf } from './resolve.js';
import { assignCombatDamage, declareAttackers, declareBlockers, promptNextBlocker } from './combat.js';
import { canActivateTapAbilities, chars, hasRule, holdOn, letGo, hasType, isPermanentCard, manaAbilities, staticsOf, withStableChars } from './characteristics.js';
import { grantedKeywordOff, hasKeyword, matchesFilter, objectAbilities, power, printedAbilities, staticConditionHolds } from './characteristics.js';
import { evalCondition } from './conditions.js';
import {
  checkStateBasedActions,
  completeManualResolution,
  continueResolution,
  finishCleanup,
  givePriority,
  passPriority,
  playerLoses,
  settle,
} from './flow.js';
import { MANA_COLORS, reduceCostBy, parseManaCost, type ManaCost } from './mana.js';
import { canPayMana, lastSpentRestricted, OTHER_PURPOSE, payMana, type ManaPurpose } from './spending.js';
const UNLOCK: ManaPurpose = { kind: 'unlock' };
const FACE_UP: ManaPurpose = { kind: 'face_up' };
import { asksCardOfX, atX, abilityCostReductions, autoTap, checkOtherCosts, costAsks, costLKI, defaultCostChoices, lifeCost, payOtherCosts, runManaAbility, runPayment, sacrificeCandidates, withRandomDiscards } from './payment.js';
import { onlyWhether, planAutoTap, planManaOnly, settlePhyrexian } from './autotap.js';
import { appendProgram, activatedAbilities, checkModes, flatten, recordModes, spellPrograms, usesOf } from './program.js';
import { answerOpening } from './setup.js';
import { chooseTargets, divisionFor, targetingAs, withTargetKicks } from './targets.js';
import { announceTargets, answerTriggerTargets } from './triggers.js';
import {
  RulesError,
  type Action,
  type ApplyResult,
  type ChoiceAnswer,
  type CompiledProgram,
  type CostChoices,
  type GameEvent,
  type GameObject,
  type GameState,
  type ManaColor,
  type ManaMix,
  type ManualOp,
  type ObjectId,
  type PendingChoice,
  type PlayerId,
  type Target,
  type TargetRef,
} from './types.js';
import { flashPermission, landsAllowed, onceFreeCastKey, playerRule, ruleAllows } from './player-rules.js';
import { preparedSource, unprepare } from './prepare.js';
import { bestowedFace, fusedFace, manaValueOf } from './zones.js';
import { answerAsEnters } from './as-enters.js';
import { applyCostFloor, applyCostModifiers } from './costs.js';
import { castableForItsCosts, permissionTax, exileOnLeavePermission, freePermission, graveyardLandPermission, graveyardPermissionCosts, graveyardPermissionExiles, graveyardPermissionUsed, mayPlayFrom, permissionCost, permittedFace, topLifeOnly } from './permissions.js';
import { counterBlocked, lifeLoss, replaceQuantity } from './quantities.js';
import { drawCard, enteringBanned, faceOf, moveObject, nameOf, obj, setTapped, zoneList, discardCard } from './zones.js';

/**
 * Applies one player action. Pure: the input state is never modified.
 * CR 733.1: an illegal action is reversed entirely — here, by returning an error
 * and leaving the original state untouched.
 */
export function apply(state: GameState, action: Action): ApplyResult {
  // CR 616.1: the answer to "which of these replacement effects applies first?" — the action that came to need it is
  // applied again from the start, this answer added to the ones it had.
  const p = state.pending;
  if (p?.kind === 'choose_option' && p.resume && action.type === 'choose') {
    if (action.player !== p.player) return { ok: false, error: 'You have no choice to make.' };
    const at = action.answer.kind === 'choose_option' ? p.options.indexOf(action.answer.choice) : -1;
    if (at < 0) return { ok: false, error: 'That is not one of the options.' };
    const { pending: _asked, ...rest } = state;
    const asIt: GameState = { ...rest, pending: p.resume.pending ?? null };
    const again = attempt(asIt, p.resume.action, [...p.resume.answers, p.resume.keys[at]!]);
    // The action can't be taken any more (the player whose it was has left the game since): the question is void, and
    // the game goes on from where it is. An answer isn't refused for what became of somebody else's action.
    return again.ok ? again : { ok: true, state: asIt, events: [] };
  }
  return attempt(state, action, []);
}

/**
 * What an action would come to, for a client that shows it before it is taken — what a mana ability would add, which
 * lands a spell would tap. Applied like any action, but nothing is asked on the way: where a player would have to say
 * which replacement effect applies first, the first is taken. The game goes on from `apply`, not from this.
 */
export function foresee(state: GameState, action: Action): ApplyResult {
  return attempt(state, action, null);
}

/**
 * `apply` for a caller that has no further use for the state it hands over (a simulator playing thousands of games): the
 * action is applied to `state` itself, not to a copy. Where that doesn't come out — the action is refused, or a player has
 * to say something before it can be applied — it returns null and `state` is spoiled, to be thrown away: take the game as it
 * was from a copy made earlier, and use `apply`. packages/host does just that.
 */
export function applyInPlace(state: GameState, action: Action): GameEvent[] | null {
  if (state.pending?.kind === 'choose_option' && state.pending.resume) return null;
  const events: GameEvent[] = [];
  if (action.type !== 'pass') letGo();
  try {
    deciding([], () => settle(state, events, handle(state, action, events) === true));
    // (Where a player has priority now, the last thing worked out was that there is nothing left to check.)
    holdOn(state, !state.pending && !state.over && state.priority !== null);
    return events;
  } catch (err) {
    letGo();
    if (err instanceof RulesError || err instanceof OrderNeeded) return null;
    throw err;
  }
}

/**
 * Applies an action. `answers`: what it was told, the times it stopped to ask which replacement effect applies first —
 * null: it doesn't ask.
 */
function attempt(state: GameState, action: Action, answers: string[] | null): ApplyResult {
  // Card definitions never change during a game (a new token or copy makes a new table, see addCard), so they're
  // shared between states rather than copied each action. So is what has happened (history.ts):
  // an entry is never changed once recorded, and each state has its own list of them.
  const { cards, history, lastHistory, ...rest } = state;
  const g: GameState = { ...cloneState(rest), cards, ...(history ? { history: [...history] } : {}), ...(lastHistory ? { lastHistory } : {}) };
  const events: GameEvent[] = [];
  const run = (): void => {
    handle(g, action, events);
    settle(g, events);
  };
  try {
    if (answers) deciding(answers, run);
    else lookingAhead(run);
    return { ok: true, state: g, events };
  } catch (err) {
    if (err instanceof RulesError) return { ok: false, error: err.message };
    // A player has to say which replacement effect applies first: the game as it was, with that question.
    if (err instanceof OrderNeeded && answers) {
      const labels = uniqueLabels(err.options.map((o) => o.label));
      const pending: PendingChoice = {
        kind: 'choose_option',
        player: err.player,
        options: labels,
        text: err.text,
        sourceName: err.sourceName,
        resume: { action, keys: err.options.map((o) => o.key), answers, ...(state.pending ? { pending: state.pending } : {}) },
      };
      return { ok: true, state: { ...state, pending }, events: [] };
    }
    throw err;
  }
}

/** Two options that read the same are told apart by a number: an answer names its option. */
function uniqueLabels(labels: string[]): string[] {
  const seen = new Map<string, number>();
  return labels.map((label) => {
    const n = (seen.get(label) ?? 0) + 1;
    seen.set(label, n);
    return n > 1 || labels.filter((l) => l === label).length > 1 ? `${label} (${n})` : label;
  });
}

/** Carries out an action. True if all it did was hand on priority. */
function handle(g: GameState, a: Action, events: GameEvent[]): boolean | void {
  if (g.over) throw new RulesError('The game is over.');
  if (!g.players[a.player] || g.players[a.player]!.lost) throw new RulesError('That player is not in the game.');

  switch (a.type) {
    case 'concede':
      // CR 104.3a: a player can concede at any time.
      playerLoses(g, a.player, 'conceded', events);
      return;
    case 'choose':
      return choose(g, a.player, a.answer, events);
    case 'activate_mana':
      return activateMana(g, a.player, a.object, a.ability, a.choice, events, a.costs, a.bonus, a.autoTap);
    case 'manual':
      return manual(g, a.player, a.op, events);
  }

  if (g.pending) throw new RulesError(`Waiting for ${g.players[g.pending.player]!.name} to choose (${g.pending.kind}).`);
  if (g.priority !== a.player) throw new RulesError('You don’t have priority.');

  // CR 702.61a: while a spell with split second is on the stack, players can't cast spells or activate non-mana abilities.
  if ((a.type === 'cast' || a.type === 'activate') && splitSecond(g)) throw new RulesError('A spell with split second is on the stack.');
  switch (a.type) {
    case 'pass':
      return passPriority(g, a.player, events);
    case 'play_land':
      return playLand(g, a.player, a.object, a.face ?? 0, events);
    case 'turn_face_up':
      return turnFaceUp(g, a.player, a.object, a.autoTap ?? false, events);
    case 'unlock':
      return unlockDoor(g, a.player, a.object, a.half, a.autoTap ?? false, events);
    case 'foretell':
    case 'plot':
    case 'suspend':
      return exileToCastLater(g, a.player, a.object, a.type, a.autoTap ?? false, events);
    case 'cast':
      return cast(g, castArgsOf(a), events);
    case 'activate':
      return activate(g, a.player, a.object, a.ability, { x: a.x ?? 0, autoTap: a.autoTap ?? false, targets: a.targets, modes: a.modes, costs: a.costs ?? {}, divide: a.divide }, events);
    case 'activate_manual':
      return activateManual(g, a.player, a.object, a.line, a.autoTap ?? false, events);
    default:
      // (From outside the program: a client can send anything.)
      throw new RulesError(`There is no action “${String((a as { type?: unknown }).type)}”.`);
  }
}

// ---------------------------------------------------------------------------
// Choices
// ---------------------------------------------------------------------------

function choose(g: GameState, player: PlayerId, answer: ChoiceAnswer, events: GameEvent[]): void {
  const p = g.pending;
  if (!p || p.player !== player) throw new RulesError('You have no choice to make.');
  if (p.kind !== answer.kind) throw new RulesError(`Expected a ${p.kind} answer.`);

  switch (answer.kind) {
    case 'mulligan':
    case 'bottom_cards':
    case 'opening_battlefield':
      answerOpening(g, player, answer, events);
      return;
    case 'discard_to_hand_size': {
      const count = (p as Extract<typeof p, { kind: 'discard_to_hand_size' }>).count;
      const ids = answer.objects;
      const hand = zoneList(g, 'hand', player);
      if (ids.length !== count || new Set(ids).size !== ids.length || !ids.every((id) => hand.includes(id))) {
        throw new RulesError(`Choose exactly ${count} card(s) from your hand to discard.`);
      }
      g.pending = null;
      // CR 514.1: the active player discards down to their maximum hand size.
      for (const id of ids) discardCard(g, id, events);
      finishCleanup(g, events);
      return;
    }
    case 'dredge': {
      const candidates = (p as Extract<typeof p, { kind: 'dredge' }>).candidates;
      if (answer.object !== null && !candidates.includes(answer.object)) throw new RulesError('Choose a card with dredge in your graveyard, or draw.');
      g.pending = null;
      drawOrDredge(g, player, answer.object, events);
      if (!drawStepDraws(g, events)) givePriority(g, g.active);
      return;
    }
    case 'keep_tapped': {
      const candidates = (p as Extract<typeof p, { kind: 'keep_tapped' }>).candidates;
      if (new Set(answer.objects).size !== answer.objects.length || !answer.objects.every((id) => candidates.includes(id))) {
        throw new RulesError('Choose permanents you may leave tapped.');
      }
      g.pending = null;
      untapStep(g, events, answer.objects);
      return;
    }
    case 'untap_limit': {
      const q = p as Extract<typeof p, { kind: 'untap_limit' }>;
      if (new Set(answer.objects).size !== answer.objects.length || answer.objects.length !== q.n || !answer.objects.every((id) => q.candidates.includes(id))) {
        throw new RulesError(`Choose ${q.n} of these permanents to untap.`);
      }
      g.pending = null;
      untapStep(g, events, q.keep, [...q.chosen, answer.objects]);
      return;
    }
    case 'legend_rule': {
      const objects = (p as Extract<typeof p, { kind: 'legend_rule' }>).objects;
      if (!objects.includes(answer.keep)) throw new RulesError('Choose one of the legendary permanents to keep.');
      g.pending = null;
      // CR 704.5j: the rest go to their owners' graveyards.
      for (const id of objects) if (id !== answer.keep) moveObject(g, id, 'graveyard', events);
      if (g.step === 'cleanup' && g.priority === null) {
        checkStateBasedActions(g, events);
        if (!g.pending && !g.over) {
          g.extraCleanup = true;
          givePriority(g, g.active);
        }
      }
      return;
    }
    case 'commander_zone': {
      const q = p as Extract<typeof p, { kind: 'commander_zone' }>;
      g.pending = null;
      g.commanderReturns = (g.commanderReturns ?? []).filter((e) => e.id !== q.object);
      const o = g.objects[q.object];
      // CR 903.9: the owner may put it into the command zone (or leave it where it is).
      if (answer.move && o && o.zone === q.zone) moveObject(g, q.object, 'command', events);
      if (g.step === 'cleanup' && g.priority === null) {
        checkStateBasedActions(g, events);
        if (!g.pending && !g.over) {
          g.extraCleanup = true;
          givePriority(g, g.active);
        }
      }
      return;
    }
    case 'manual_resolution':
      // One sentence of something the engine is resolving: it carries on. A whole spell or ability by hand: it's done.
      if (g.resolving) {
        g.pending = null;
        continueResolution(g, events, answer);
      } else completeManualResolution(g, events);
      return;
    // (A declaration that names nothing is nobody attacking or blocking, not a reason for the engine to break.)
    case 'declare_attackers':
      g.pending = null;
      declareAttackers(g, answer.attacks ?? [], events, answer.exert ?? [], answer.enlist ?? []);
      // CR 508.2: then the active player gets priority.
      givePriority(g, g.active);
      return;
    case 'declare_blockers':
      declareBlockers(g, player, answer.blocks ?? [], events);
      promptNextBlocker(g, events);
      // CR 509.2: once blockers are declared, the active player gets priority.
      if (!g.pending) givePriority(g, g.active);
      return;
    case 'assign_combat_damage':
      assignCombatDamage(g, answer.assignments, events);
      // CR 510.3: then (once every player has assigned theirs) the active player gets priority.
      if (!g.pending) givePriority(g, g.active);
      return;
    case 'trigger_targets':
      answerTriggerTargets(g, player, answer.modes, answer.targets, events);
      return;
    case 'as_enters':
      answerAsEnters(g, player, answer, events);
      return;
    case 'scry':
    case 'surveil':
    case 'discard':
    case 'may':
    case 'pay':
    case 'search':
    case 'sacrifice':
    case 'proliferate':
    case 'choose_objects':
    case 'choose_option':
    case 'copy_targets':
    case 'cast_free':
      // A choice made while a spell or ability resolves: carry on resolving with it.
      if (!g.resolving) throw new RulesError('Nothing is resolving.');
      g.pending = null;
      continueResolution(g, events, answer);
      return;
  }
}

// ---------------------------------------------------------------------------
// Lands
// ---------------------------------------------------------------------------

/** CR 702.61a: whether a spell with split second is on the stack. */
export function splitSecond(g: GameState): boolean {
  return g.stack.some((e) => e.kind === 'spell' && g.objects[e.object] && hasKeyword(g, g.objects[e.object]!, 'split_second'));
}

/** The mana a special action from hand costs: foretell {2}, plot and suspend their own cost. */
export function exileActionCost(face: FaceDef, kind: 'foretell' | 'plot' | 'suspend'): string | null {
  const kw = face.keywords.find((k) => k.id === kind && k.cost && /^(\{[^}]+\})+$/.test(k.cost) && (kind !== 'suspend' || k.n));
  if (!kw) return null;
  return kind === 'foretell' ? '{2}' : kw.cost!;
}

/** Doc Aurlock: "Plotting cards from your hand costs {2} less." — off the generic part (CR 601.2f via 116.2k). */
export function exileActionMana(g: GameState, player: PlayerId, costText: string, kind: 'foretell' | 'plot' | 'suspend'): ManaCost {
  const cost = parseManaCost(costText);
  for (const id of abilitySources(g)) {
    const o = g.objects[id]!;
    if (o.controller !== player) continue;
    for (const a of objectAbilities(g, o)) {
      if (a.kind === 'static' && a.effect.type === 'special_action_discount' && a.effect.action === kind) cost.generic = Math.max(0, cost.generic - Number(a.effect.amount ?? 0));
    }
  }
  return cost;
}

/** Whether the special action is allowed now (CR 702.143a: your turn; 702.170a: main phase, empty stack; 702.62a: when you could cast it). */
export function exileActionTiming(g: GameState, player: PlayerId, face: FaceDef, kind: 'foretell' | 'plot' | 'suspend'): boolean {
  const sorcery = g.active === player && (g.step === 'main1' || g.step === 'main2') && g.stack.length === 0;
  if (kind === 'foretell') return g.active === player;
  if (kind === 'plot') return sorcery;
  const instant = face.types.includes('Instant') || face.keywords.some((k) => k.id === 'flash') || playerRule(g, player, 'flash') > 0;
  return instant || sorcery;
}

/** Foretell, plot, suspend: special actions that exile a card from your hand to cast it later (CR 116.2). */
function exileToCastLater(g: GameState, player: PlayerId, id: ObjectId, kind: 'foretell' | 'plot' | 'suspend', wantsAutoTap: boolean, events: GameEvent[]): void {
  const o = obj(g, id);
  if (o.zone !== 'hand' || o.owner !== player) throw new RulesError(`You can only ${kind} a card from your hand.`);
  const face = faceOf(g, o);
  const costText = exileActionCost(face, kind);
  if (!costText) throw new RulesError(`${face.name} can’t be ${kind === 'suspend' ? 'suspended' : `${kind}ted`.replace('tt', 't')}.`);
  if (!exileActionTiming(g, player, face, kind)) throw new RulesError(`You can’t ${kind} ${face.name} now.`);
  const cost = exileActionMana(g, player, costText, kind);
  if (wantsAutoTap) autoTap(g, player, cost, 0, events);
  if (!payMana(g, player, cost, 0, OTHER_PURPOSE)) throw new RulesError(`Not enough mana to pay ${costText}.`);
  moveObject(g, id, 'exile', events);
  if (kind === 'foretell') o.foretold = g.turn;
  if (kind === 'plot') o.plotted = g.turn;
  if (kind === 'suspend') {
    // CR 702.62a: with N time counters.
    o.suspended = true;
    o.counters.time = face.keywords.find((k) => k.id === 'suspend')!.n!;
  }
  // CR 116.3: a player who takes a special action receives priority afterward.
  givePriority(g, player);
}

/** CR 709.5e: pay the mana cost of a locked door — a special action, at sorcery timing. */
function unlockDoor(g: GameState, player: PlayerId, id: ObjectId, half: 0 | 1, wantsAutoTap: boolean, events: GameEvent[]): void {
  const o = obj(g, id);
  if (o.zone !== 'battlefield' || o.controller !== player || !o.unlocked) throw new RulesError('You can only unlock a Room you control.');
  if (o.unlocked[half]) throw new RulesError('That door is already unlocked.');
  if (g.active !== player || (g.step !== 'main1' && g.step !== 'main2') || g.stack.length > 0) throw new RulesError('Doors can be unlocked only during your main phase while the stack is empty.');
  const cost = parseManaCost(g.cards[o.card]!.faces[half]!.manaCost);
  if (cost.unsupported.length || cost.x) throw new RulesError('That unlock cost isn’t supported yet.');
  if (wantsAutoTap) autoTap(g, player, cost, 0, events, [], UNLOCK);
  if (!payMana(g, player, cost, 0, UNLOCK)) throw new RulesError('Not enough mana to unlock that door.');
  unlockHalf(g, o, half, events);
  // CR 116.3: a player who takes a special action receives priority afterward.
  givePriority(g, player);
}

/** CR 702.37e / 116.2b: turn a face-down permanent you control face up — a special action. */
function turnFaceUp(g: GameState, player: PlayerId, id: ObjectId, wantsAutoTap: boolean, events: GameEvent[]): void {
  const o = obj(g, id);
  if (!o.faceDown || o.zone !== 'battlefield' || o.controller !== player) throw new RulesError('You can only turn a face-down permanent you control face up.');
  const costText = faceUpCost(g, o);
  if (!costText) throw new RulesError('That can’t be turned face up.');
  const cost = parseManaCost(costText);
  if (cost.unsupported.length || cost.x) throw new RulesError(`Paying ${costText} isn’t supported yet.`);
  if (wantsAutoTap) autoTap(g, player, cost, 0, events, [], FACE_UP);
  if (!payMana(g, player, cost, 0, FACE_UP)) throw new RulesError(`Not enough mana to pay ${costText}.`);
  const face = g.cards[o.card]!.faces[o.face] ?? g.cards[o.card]!.faces[0]!;
  // CR 708.8: it's the same permanent, now with its own characteristics; nothing about entering happens.
  delete o.faceDown;
  // CR 702.37b: megamorph — a +1/+1 counter as it's turned face up.
  // (CR 122.6: counters put on it — "whenever one or more +1/+1 counters are put on a creature you control" sees them.)
  if (face.keywords.some((k) => k.id === 'megamorph') && !counterBlocked(g, o, '+1/+1')) {
    const n = replaceQuantity(g, 'counters', 1, { player: o.controller, object: o, counter: '+1/+1' });
    if (n > 0) {
      o.counters['+1/+1'] = (o.counters['+1/+1'] ?? 0) + n;
      events.push({ type: 'counters', object: id, counter: '+1/+1', delta: n, by: o.controller });
    }
  }
  // Hooded Hydra: "As this creature is turned face up, put five +1/+1 counters on it." (CR 708.8 — put on, CR 122.6)
  for (const a of face.abilities) {
    if (a.kind !== 'static' || a.effect.type !== 'as_turned_face_up') continue;
    const counter = String(a.effect.counter);
    if (counterBlocked(g, o, counter)) continue;
    const n = replaceQuantity(g, 'counters', Number(a.effect.amount ?? 1), { player: o.controller, object: o, counter });
    if (n > 0) {
      o.counters[counter] = (o.counters[counter] ?? 0) + n;
      events.push({ type: 'counters', object: id, counter, delta: n, by: o.controller });
    }
  }
  events.push({ type: 'turned_face_up', object: id });
  // CR 116.3: a player who takes a special action receives priority afterward.
  givePriority(g, player);
}

function playLand(g: GameState, player: PlayerId, id: ObjectId, faceIndex: number, events: GameEvent[]): void {
  const o = obj(g, id);
  const def = g.cards[o.card]!;
  const face = def.faces[faceIndex];
  if (!face) throw new RulesError('That card has no such face.');
  const fromExile = (o.zone === 'exile' || o.zone === 'library' || o.zone === 'graveyard') && mayPlayFrom(g, player, o, 'land');
  // "You may play lands from your graveyard."
  const fromGraveyard = o.zone === 'graveyard' && o.owner === player && ruleAllows(g, player, 'lands_from_graveyard', o);
  // Muldrotha: "you may play a land … from your graveyard" during each of your turns.
  const landKey = !fromExile && !fromGraveyard ? graveyardLandPermission(g, player, o) : null;
  if (!fromExile && !fromGraveyard && !landKey && (o.zone !== 'hand' || o.owner !== player)) throw new RulesError('You can only play lands from your hand.');
  if (!face.types.includes('Land')) throw new RulesError(`${face.name} isn’t a land.`);
  // Soulless Jailer: "Permanent cards in graveyards can't enter the battlefield." — nor be played from there.
  if ((o.zone === 'graveyard' || o.zone === 'library') && enteringBanned(g, o, o.zone)) throw new RulesError(`${face.name} can’t enter the battlefield from there.`);
  // CR 712.12: a modal double-faced card is played as a land with a land face up.
  if (faceIndex > 0 && def.layout !== 'modal_dfc') throw new RulesError('Only modal double-faced cards can be played back face up.');
  // CR 305.1: during your main phase, with the stack empty.
  if (g.active !== player) throw new RulesError('You can only play lands during your own turn.');
  if (g.step !== 'main1' && g.step !== 'main2') throw new RulesError('Lands can only be played during a main phase.');
  if (g.stack.length > 0) throw new RulesError('Lands can only be played while the stack is empty.');
  // CR 305.2: normally one land per turn; continuous effects may allow more (CR 305.2a).
  if (g.players[player]!.landsPlayedThisTurn >= landsAllowed(g, player)) throw new RulesError('You’ve already played a land this turn.');

  g.players[player]!.landsPlayedThisTurn++;
  if (landKey) (g.turnLog.graveyardCasts ??= []).push(landKey);
  const from = o.zone;
  // CR 116.2a: playing a land is a special action — it goes straight onto the battlefield.
  moveObject(g, id, 'battlefield', events, { controller: player, face: faceIndex });
  events.push({ type: 'land_played', player, object: id, from });
  // CR 116.3: a player who takes a special action receives priority afterward.
  givePriority(g, player);
}

// ---------------------------------------------------------------------------
// Mana abilities
// ---------------------------------------------------------------------------

function activateMana(
  g: GameState,
  player: PlayerId,
  id: ObjectId,
  index: number,
  choice: number | ManaColor | ManaMix | undefined,
  events: GameEvent[],
  costs: CostChoices = {},
  bonus: (number | ManaColor)[] = [],
  tapForCost = false,
): void {
  // CR 605.3a: mana abilities can be activated with priority, or while something asks for a mana payment.
  const paying = (g.pending?.kind === 'manual_resolution' || g.pending?.kind === 'pay') && g.pending.player === player;
  // Lion's Eye Diamond: "Activate only as an instant" — with priority, not in the middle of a payment.
  const ab = g.objects[id] ? manaAbilities(g, g.objects[id]!)[index] : undefined;
  if (paying && ab?.timing === 'instant') throw new RulesError('That ability can be activated only as an instant.');
  if (!paying) {
    if (g.pending) throw new RulesError(`Waiting for ${g.players[g.pending.player]!.name} to choose.`);
    if (g.priority !== player) throw new RulesError('You don’t have priority.');
  }
  runManaAbility(g, player, id, index, choice, events, costs, bonus, tapForCost);
  // CR 117.3c: a player who activates an ability receives priority afterward.
  if (!paying) givePriority(g, player);
}

// ---------------------------------------------------------------------------
// Casting
// ---------------------------------------------------------------------------

/** Layouts whose non-front faces can be cast. */
const CASTABLE_ALT_FACES = new Set(['split', 'modal_dfc', 'adventure']);

/**
 * What a spell will do and target. Instants and sorceries whose every line compiled run
 * automatically; an Aura targets what it can enchant (CR 303.4a). Anything else is resolved by hand.
 */
function spellProgram(face: FaceDef, modes: number[] | undefined, holds?: (c: ConditionNode) => boolean, allModes = false): CompiledProgram | null {
  if (isPermanentCard(face)) {
    const aura = auraTargetSpec(face);
    if (modes?.length) throw new RulesError(`${face.name} isn’t modal.`);
    return aura ? { specs: [aura], effects: [] } : null;
  }
  const programs = spellPrograms(face);
  if (!programs) {
    if (modes?.length) throw new RulesError(`${face.name} is resolved by hand; choose its modes as it resolves.`);
    return null;
  }
  return flatten(programs, modes, holds, allModes);
}

/** CR 701.67a: "As an additional cost to cast this spell, waterbend {5}" — the mana it adds, and how much tapping may pay. */
export function additionalMana(face: FaceDef): { mana: string; waterbend?: number | 'X' }[] {
  return face.abilities.flatMap((a) => (a.kind === 'static' && a.effect.type === 'additional_mana' ? [a.effect as unknown as { mana: string; waterbend?: number | 'X' }] : []));
}

export function addCost(into: ManaCost, extra: ManaCost): void {
  into.generic += extra.generic;
  into.x += extra.x;
  into.hybrid.push(...extra.hybrid);
  into.unsupported.push(...extra.unsupported);
  into.phyrexian.push(...extra.phyrexian);
  for (const [c, n] of Object.entries(extra.specific)) into.specific[c as ManaColor] = (into.specific[c as ManaColor] ?? 0) + (n ?? 0);
}

/** Whether casting it means choosing one of a list of additional costs (CR 118.8). */
export const hasCostChoice = (face: FaceDef) => face.abilities.some((a) => a.kind === 'static' && a.effect.type === 'additional_cost_choice');

/**
 * CR 601.2f / 107.3a: a spell's total cost includes the value chosen for X, as generic mana that a cost reduction can
 * take off too. The legal listing does the same, so what it offers is priced the way a cast is.
 */
export function foldX(face: FaceDef, cost: ManaCost, x: number): void {
  if (!cost.x) return;
  // Consume Spirit: "Spend only black mana on X." — that much mana of that color.
  const xColor = face.abilities.find((a) => a.kind === 'static' && a.effect.type === 'x_color');
  const c = xColor ? ((xColor as StaticAbility).effect.color as ManaColor) : undefined;
  if (c) cost.specific[c] = (cost.specific[c] ?? 0) + cost.x * x;
  else cost.generic += cost.x * x;
  cost.x = 0;
}

/** A face's additional costs to cast (CR 601.2f), from its "As an additional cost…" lines. */
export function additionalCosts(face: FaceDef): EffectNode[] {
  return face.abilities.flatMap((a) => (a.kind === 'static' && a.effect.type === 'additional_cost' ? [a.effect.cost as EffectNode] : []));
}

/** castOptions, plus what the player has from elsewhere: Omniscience's "without paying their mana costs" from the hand. */
/**
 * Terror of the Peaks (CR 601.2f): the life a spell's targets add to its cost — each targeted permanent an opponent of the
 * caster controls with "Spells your opponents cast that target this creature cost an additional N life to cast".
 */
export function targetLifeTax(g: GameState, player: PlayerId, targets: readonly (readonly (TargetRef | Target)[])[]): number {
  let n = 0;
  const seen = new Set<string>();
  for (const list of targets) {
    for (const t of list) {
      const id = t.kind === 'object' ? ('id' in t ? t.id : (t as { object: string }).object) : null;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const o = g.objects[id];
      if (!o || o.zone !== 'battlefield' || o.controller === player) continue;
      for (const a of objectAbilities(g, o)) if (a.kind === 'static' && a.effect.type === 'target_life_tax') n += Number(a.effect.life ?? 0);
    }
  }
  return n;
}

export function castOptionsFor(g: GameState, player: PlayerId, o: GameObject, face: FaceDef): readonly CastOptionNode[] {
  const own = castOptions(face);
  // (Most cards in most games: nothing gives them another way to be cast.)
  if (!GIVES_OPTIONS.some((k) => inGame(g, k)) && !g.playerEffects?.length && !(o.zone === 'exile' && o.plotted !== undefined) && !(o.zone === 'hand' && g.cards[o.card]?.layout === 'split')) return own;
  const base = [...own];
  // Underworld Breach: "Each nonland card in your graveyard has escape. The escape cost is equal to the card's mana cost
  // plus exile three other cards from your graveyard." (CR 702.138a)
  if (o.zone === 'graveyard' && o.owner === player && !face.types.includes('Land') && !base.some((x) => x.id === 'escape')) {
    for (const [src, grant] of staticsOf(g, 'grant_escape')) {
      if (src.controller !== player) continue;
      const filter = (grant.effect.filter ?? {}) as ObjectFilter;
      if (!matchesFilter(g, o, filter, { controller: player, source: src, anyZone: true })) continue;
      base.push({ type: 'cast_option', id: 'escape', kind: 'alternative', zone: 'graveyard', cost: { mana: face.manaCost, other: [{ type: 'exile_cards', amount: Number(grant.effect.exile ?? 0), other: true }] } });
      break;
    }
  }
  // Six: "During your turn, nonland permanent cards in your graveyard have retrace." (CR 702.81a)
  if (o.zone === 'graveyard' && o.owner === player && !face.types.includes('Land') && !base.some((x) => x.id === 'retrace')) {
    for (const [src, a] of staticsOf(g, 'grant_retrace')) {
      if (src.controller !== player || !staticConditionHolds(g, a.effect as { condition?: ConditionNode }, src) || !matchesFilter(g, o, (a.effect.filter ?? {}) as ObjectFilter, { controller: player, source: src, anyZone: true })) continue;
      base.push({ type: 'cast_option', id: 'retrace', kind: 'alternative', zone: 'graveyard', withManaCost: true, cost: { other: [{ type: 'discard', amount: 1, filter: { types: ['Land'] } }] } });
      break;
    }
  }
  // Hunting Velociraptor: "Dinosaur spells you cast have prowl {2}{R}."
  if (!face.types.includes('Land')) {
    for (const [src, a] of staticsOf(g, 'spell_keyword')) {
      const given = (a.effect.keywords as KeywordInstance[] | undefined)?.flatMap((k) => k.abilities ?? []);
      if (!given || src.controller !== player || (a.effect.from && a.effect.from !== o.zone) || !matchesFilter(g, o, (a.effect.filter ?? {}) as ObjectFilter, { controller: player, source: src, anyZone: true })) continue;
      for (const x of given) if (x.kind === 'static' && x.effect.type === 'cast_option' && !base.some((y) => y.id === x.effect.id)) base.push(x.effect as CastOptionNode);
    }
  }
  // CR 702.170d: Aven Interrupter, Jace Reawakened — a card plotted by an effect is cast the same way, plot or not.
  if (o.zone === 'exile' && o.plotted !== undefined && !face.types.includes('Land') && !base.some((x) => x.id === 'plot')) {
    base.push({ type: 'cast_option', id: 'plot', kind: 'alternative', cost: {}, zone: 'exile' });
  }
  // CR 702.102a: fuse — both halves of a split card from your hand, paying both mana costs (CR 702.102c).
  const def = g.cards[o.card];
  if (o.zone === 'hand' && def?.layout === 'split' && def.faces.length === 2 && def.faces[0] === face && def.faces.every((f) => f.keywords.some((k) => k.id === 'fuse'))) {
    base.push({ type: 'cast_option', id: 'fuse', kind: 'additional', cost: { mana: def.faces[1]!.manaCost } });
  }
  if (o.zone === 'hand' && !face.types.includes('Land') && playerRule(g, player, 'free_from_hand')) return [...base, { type: 'cast_option', id: 'free', kind: 'alternative', cost: {} }];
  // Dracogenesis, Rooftop Storm: "You may cast Dragon spells without paying their mana costs." — wherever they're cast from.
  if (!face.types.includes('Land') && ruleAllows(g, player, 'free_cast', o)) return [...base, { type: 'cast_option', id: 'free', kind: 'alternative', cost: {} }];
  // Darksteel Monolith: "Once each turn, you may pay {0} rather than pay the mana cost for a colorless spell you cast from
  // your hand." (CR 118.9)
  if (!face.types.includes('Land') && onceFreeCastKey(g, player, o)) return [...base, { type: 'cast_option', id: 'free_once', kind: 'alternative', cost: {} }];
  return base;
}

/** The kinds of static abilities that give cards other ways to be cast (castOptionsFor). */
const GIVES_OPTIONS = ['grant_escape', 'grant_retrace', 'spell_keyword', 'rule:free_from_hand', 'rule:free_cast'];

const OPTIONS = new WeakMap<FaceDef, readonly CastOptionNode[]>();
/** CR 118.9 / 601.2f: the alternative and optional additional costs a face offers as it's cast. */
export function castOptions(face: FaceDef): readonly CastOptionNode[] {
  let kept = OPTIONS.get(face);
  if (!kept) {
    kept = optionsOf(face);
    if (Object.isFrozen(face)) OPTIONS.set(face, freeze(kept));
  }
  return kept;
}

function optionsOf(face: FaceDef): CastOptionNode[] {
  const out = printedAbilities(face).flatMap((a) => (a.kind === 'static' && a.effect.type === 'cast_option' ? [a.effect as CastOptionNode] : []));
  // CR 118.8: "As an additional cost to cast this spell, sacrifice a creature or pay {3}" — one of them, announced (CR 601.2b).
  for (const a of face.abilities) {
    if (a.kind !== 'static' || a.effect.type !== 'additional_cost_choice') continue;
    (a.effect.options as Cost[]).forEach((cost, i) => out.push({ type: 'cast_option', id: `choice${i + 1}`, kind: 'additional', cost, required: true }));
  }
  // Casting from exile: foretell (its foretell cost, CR 702.143a), plot (free, CR 702.170d), madness (CR 702.35a).
  for (const kw of face.keywords) {
    const mana = kw.cost && /^(\{[^}]+\})+$/.test(kw.cost) ? kw.cost : null;
    if (!mana) continue;
    if (kw.id === 'foretell') out.push({ type: 'cast_option', id: 'foretell', kind: 'alternative', cost: { mana }, zone: 'exile' });
    if (kw.id === 'plot') out.push({ type: 'cast_option', id: 'plot', kind: 'alternative', cost: {}, zone: 'exile' });
    if (kw.id === 'madness') out.push({ type: 'cast_option', id: 'madness', kind: 'alternative', cost: { mana }, zone: 'exile' });
    // CR 702.103a: "As you cast this spell, you may choose to cast it bestowed. If you do, you pay [cost] rather than its mana cost."
    if (kw.id === 'bestow') out.push({ type: 'cast_option', id: 'bestow', kind: 'alternative', cost: { mana } });
    // CR 702.94a: miracle — only as its triggered ability resolves.
    if (kw.id === 'miracle') out.push({ type: 'cast_option', id: 'miracle', kind: 'alternative', cost: { mana }, duringResolution: true });
    // CR 702.119a: emerge — pay [cost] and sacrifice a creature; its mana value comes off the generic part.
    if (kw.id === 'emerge') out.push({ type: 'cast_option', id: 'emerge', kind: 'alternative', cost: { mana, other: [{ type: 'sacrifice', filter: { types: ['Creature'] }, amount: 1 }] }, reduceBySacrificed: true });
    // CR 702.180a: harmonize — from your graveyard, paying [cost] and tapping up to one untapped creature you control
    // (its power comes off the generic part); exiled instead of going anywhere else as it leaves the stack.
    if (kw.id === 'harmonize') {
      out.push({
        type: 'cast_option', id: 'harmonize', kind: 'alternative', zone: 'graveyard', exileOnLeave: true, reduceByTappedPower: true,
        cost: { mana, other: [{ type: 'tap_creatures', amount: 1, upTo: true, filter: { types: ['Creature'], controller: 'you' } }] },
      });
    }
    // CR 702.190a: sneak — pay [cost] and return an unblocked creature you control rather than the mana cost.
    if (kw.id === 'sneak') out.push({ type: 'cast_option', id: 'sneak', kind: 'alternative', cost: { mana, other: [{ type: 'return_unblocked' }] } });
  }
  // CR 702.37a / 702.168a: morph, megamorph and disguise cast it face down for {3}.
  for (const kw of face.keywords) {
    if ((FACE_DOWN_KEYWORDS as readonly string[]).includes(kw.id) && kw.cost && /^(\{[^}]+\})+$/.test(kw.cost)) {
      out.push({ type: 'cast_option', id: kw.id, kind: 'alternative', cost: { mana: '{3}' } });
    }
  }
  return out;
}

const mainPhaseNow = (g: GameState, player: PlayerId): boolean => g.active === player && (g.step === 'main1' || g.step === 'main2') && g.stack.length === 0;

const FAST = new WeakMap<CardDef, boolean>();
/** Whether nothing could let this card be cast at instant speed (CR 117.1a, 702.8a): it doesn't say so itself, and nothing in the game says so of others. */
function neverFast(g: GameState, def: CardDef): boolean {
  if (g.nextSpell?.length || g.playerEffects?.length || inGame(g, 'rule:flash') || inGame(g, 'spell_keyword')) return false;
  let fast = FAST.get(def);
  if (fast === undefined) {
    fast = def.faces.some((f) => f.types.includes('Instant')) || /flash|sneak/.test(JSON.stringify(def.faces.map((f) => [f.keywords, f.abilities])));
    if (Object.isFrozen(def)) FAST.set(def, fast);
  }
  return !fast;
}

/** CR 702.37e / 701.40b: the cost to turn a face-down permanent face up, or null if it can't be. */
export function faceUpCost(g: GameState, o: GameObject): string | null {
  const face = g.cards[o.card]!.faces[o.face] ?? g.cards[o.card]!.faces[0]!;
  const kw = face.keywords.find((k) => (FACE_DOWN_KEYWORDS as readonly string[]).includes(k.id) && k.cost && /^(\{[^}]+\})+$/.test(k.cost));
  if (kw) return kw.cost!;
  // A manifested or cloaked creature card: its mana cost.
  if ((o.faceDown === 'manifest' || o.faceDown === 'cloak') && face.types.includes('Creature') && face.manaCost) return face.manaCost;
  return null;
}

/** The flashback cost, if the face has flashback with a mana cost the engine can pay. */
export function flashbackCost(face: FaceDef): string | null {
  const kw = face.keywords.find((k) => k.id === 'flashback');
  return kw?.cost && /^(\{[^}]+\})+$/.test(kw.cost) ? kw.cost : null;
}

/** CR 702.34a: its flashback cost, printed or given by an effect (Snapcaster Mage, Past in Flames, Lier). */
/** CR 202.1b: a nonland card with no mana cost at all (not {0}) — its mana cost can't be paid (CR 118.6). */
export function hasNoManaCost(face: FaceDef): boolean {
  return !face.manaCost && !face.types.includes('Land');
}

export function flashbackCostOf(g: GameState, o: GameObject, face: FaceDef): string | null {
  const own = flashbackCost(face);
  if (own) return own;
  const k = grantedKeywordOff(g, o, 'flashback');
  const cost = k ? (k.costIsManaCost ? face.manaCost : k.cost) : undefined;
  return cost && /^(\{[^}]+\})+$/.test(cost) ? cost : null;
}

/** What a cast action says (CR 601.2): the card, and every choice made as it is cast. */
export interface CastArgs {
  player: PlayerId;
  id: ObjectId;
  faceIndex: number;
  x: number;
  wantsAutoTap: boolean;
  chosenTargets: Target[][] | undefined;
  modes: number[] | undefined;
  costChoices: CostChoices;
  kickedArg: boolean | number | number[];
  altId?: string | undefined;
  extras: string[];
  /** CR 608.2g: cast while an effect resolves ("you may cast it without paying its mana cost", madness). */
  during?: { free?: boolean; suspended?: true; exileOnLeave?: true } | undefined;
  divide?: number[] | undefined;
  /**
   * For the legal-action list: nothing was chosen for the costs — take the default for each part that needs objects
   * (`defaultCostChoices`), and convoke, improvise, delve or waterbend with as much as mana alone can't pay. What was
   * taken is in the reading's `costChoices`.
   */
  autoCosts?: boolean;
}

/*
 * Casting a spell is read in the order the rules ask for its choices, and only then done:
 *
 *   castWay      CR 601.2a–b  which card, which face, for which costs, from where — and whether that may be done now
 *   castTargets  CR 601.2b–d  its modes and targets
 *   castCost     CR 601.2f–h  what it costs in all, that the choices made for its costs are ones they accept, and
 *                             how the mana will be paid
 *   cast                      the three of them, then the payment and the move to the stack
 *
 * The first three only read the game. The legal-action list, the prompts a client shows and "why can't I cast this"
 * are these same functions stopped before anything is paid, so they can't disagree with what casting does.
 */

/** CR 601.2a–b: which card is cast and how. Throws what the engine says when it can't be, now, this way. */
export function castWay(g: GameState, a: CastArgs) {
  const { player, id, kickedArg, altId, extras, during } = a;
  let { faceIndex, x, modes } = a;
  // "Kicker {1}{U} and/or {B}": which of its two kicker costs (CR 702.33c).
  const which = Array.isArray(kickedArg) ? [...new Set(kickedArg)] : undefined;
  const kicks = which ? (which.length ? 1 : 0) : typeof kickedArg === 'number' ? Math.max(0, Math.floor(kickedArg)) : kickedArg ? 1 : 0;
  const kicked = kicks > 0;
  const o = obj(g, id);
  // CR 722.3c: a prepare spell's copy in exile is cast as its prepare spell, by the prepared permanent's controller.
  const prepared = o.prepareOf ? preparedSource(g, o, player) : undefined;
  if (o.prepareOf) {
    if (!prepared) throw new RulesError('That prepare spell can’t be cast now.');
    // The copy is its prepare spell and nothing else: a cast naming another face isn't one of this object.
    if (faceIndex !== 1) throw new RulesError('Only its prepare spell can be cast.');
  }
  const def = g.cards[o.card]!;
  const face = def.faces[faceIndex];
  if (!face) throw new RulesError('That card has no such face.');
  // (For the list, where no reason is asked for: most of a hand can't be cast most of the time, and that's quickly told.)
  if (!during && onlyWhether() && !mainPhaseNow(g, player) && neverFast(g, def)) throw new RulesError('Only during your main phase.');
  // CR 118.9 / 601.2b: an alternative cost and optional additional costs, announced as it's cast.
  const options = castOptionsFor(g, player, o, face);
  const alt = altId ? options.find((x) => x.kind === 'alternative' && x.id === altId) : undefined;
  if (altId && !alt) throw new RulesError(`${face.name} has no “${altId}” cost.`);
  const added = extras.map((x) => {
    const opt = options.find((y) => y.kind === 'additional' && y.id === x);
    if (!opt) throw new RulesError(`${face.name} has no optional “${x}” cost.`);
    return opt;
  });
  // CR 118.8 / 601.2b: one of a list of additional costs ("sacrifice a creature or pay {3}") must be chosen.
  if (options.some((y) => y.required) && added.filter((a) => a.required).length !== 1) throw new RulesError(`Choose which of ${face.name}’s additional costs to pay.`);
  // Replicate and squad may be paid any number of times (CR 702.56a, 702.157a); others once.
  if (extras.some((x, i) => extras.indexOf(x) !== i && !options.find((y) => y.id === x)?.repeatable)) throw new RulesError('Each optional cost can be paid once.');
  if (alt?.duringResolution && !during) throw new RulesError(`${face.name}'s ${alt.id} cost can be paid only as its ability resolves.`);
  if (alt?.condition && !evalCondition(alt.condition, { g, controller: player, source: o, events: [], targets: [], x, memo: {} })) {
    throw new RulesError(`${face.name} can’t be cast for that cost now.`);
  }
  // CR 702.37c / 702.168b: cast face down, it's a 2/2 creature spell with no text (CR 708.4).
  const faceDown = alt && (FACE_DOWN_KEYWORDS as readonly string[]).includes(alt.id) ? (alt.id === 'disguise' ? ('disguise' as const) : ('morph' as const)) : undefined;
  // CR 702.146a (disturb): cast transformed — the back face is the spell (CR 712.11a).
  if (alt?.transformed) {
    if (def.faces.length < 2) throw new RulesError(`${face.name} has no back face.`);
    faceIndex = 1;
  }
  // CR 702.102: fused — the spell is both halves.
  const fused = extras.includes('fuse');
  const castFace = faceDown
    ? faceDownFace({ ...o, faceDown })
    : fused
      ? fusedFace(def)
    : alt?.id === 'bestow'
      ? bestowedFace(face)
      : alt?.transformed
      ? def.faces[1]!
      : alt?.spell
        ? // CR 702.96b (overload): "target" becomes "each".
          { ...face, abilities: [...face.abilities.filter((a) => a.kind !== 'spell'), alt.spell] }
        : face;
  // CR 702.42a: entwine chooses every mode.
  if (added.some((a) => a.allModes)) {
    const modal = face.abilities.find((a): a is SpellAbility => a.kind === 'spell' && Boolean(a.modes));
    const n = modal?.modes?.options.length ?? 0;
    modes = Array.from({ length: n }, (_, i) => i);
  }
  // CR 903.8: a player may cast a commander they own from the command zone.
  const fromCommandZone = o.zone === 'command' && o.commander === true && o.owner === player;
  // CR 702.34a: flashback — cast from your graveyard by paying the flashback cost instead.
  // CR 702.138a: escape — likewise, with its own cost.
  const escape = o.zone === 'graveyard' && o.owner === player && alt?.zone === 'graveyard';
  // CR 702.143a: a foretold card on a later turn; CR 702.170d: a plotted card on a later turn, as a sorcery.
  const fromExileAlt =
    o.zone === 'exile' &&
    o.owner === player &&
    ((alt?.id === 'foretell' && o.foretold !== undefined && o.foretold < g.turn) ||
      (alt?.id === 'plot' && o.plotted !== undefined && o.plotted < g.turn && g.active === player && (g.step === 'main1' || g.step === 'main2') && g.stack.length === 0));
  // Emry, Lurker of the Loch: "You may cast that card this turn." — from a graveyard, for its mana cost.
  const permitted = o.zone === 'graveyard' && !escape && mayPlayFrom(g, player, o, 'spell');
  // Lurrus: a "once during each of your turns" permission is used up by this cast.
  const graveyardKey = permitted || (o.zone === 'exile' && !during && !fromExileAlt) ? graveyardPermissionUsed(g, player, o) : null;
  const freeOnceKey = alt?.id === 'free_once' ? onceFreeCastKey(g, player, o) : null;
  const flashback = o.zone === 'graveyard' && o.owner === player && !escape && !permitted ? flashbackCostOf(g, o, face) : null;
  // CR 702.127a: "You may cast this half of this split card from your graveyard."
  const aftermath = face.keywords.some((k) => k.id === 'aftermath');
  // "Until the end of your next turn, you may play that card."
  const fromExile = ((o.zone === 'exile' || o.zone === 'library') && mayPlayFrom(g, player, o, 'spell')) || permitted;
  // Bolas's Citadel: from the top of the library, life equal to its mana value instead of its mana cost (CR 118.9;
  // CR 107.3b: X is 0).
  const lifeInstead = !during && !alt && o.zone === 'library' && topLifeOnly(g, player, o);
  // "You may play it this turn without paying its mana cost" (CR 118.9; CR 107.3b: X is 0).
  const freeFromExile = !during && !alt && fromExile && o.zone === 'exile' && freePermission(g, player, o);
  // Airbend (CR 701.65a): "by paying {2} rather than paying its mana cost" (CR 118.9; CR 107.3b: X is 0).
  const airbent = !during && !alt && !freeFromExile && fromExile && o.zone === 'exile' ? permissionCost(g, player, o) : undefined;
  if (lifeInstead || freeFromExile || airbent !== undefined) x = 0;
  // Dire Fleet Daredevil: "If that spell would be put into a graveyard, exile it instead." (CR 614.1a).
  const permittedExile = !during && !alt && fromExile && exileOnLeavePermission(g, player, o);
  // CR 601.3: casting from anywhere else needs a rule or effect that allows it.
  if (!during && !fromCommandZone && !flashback && !escape && !fromExileAlt && !fromExile && !prepared && !aftermath && (o.zone !== 'hand' || o.owner !== player)) throw new RulesError('You can only cast spells from your hand.');
  if (alt?.zone === 'exile' && !fromExileAlt && !(during && o.zone === 'exile')) throw new RulesError(`That cost is for casting ${face.name} from exile.`);
  if (alt?.zone === 'graveyard' && !escape) throw new RulesError(`That cost is for casting ${face.name} from your graveyard.`);
  // CR 702.185a: warp — "You may cast this card from your hand by paying [cost]": not from the exile it comes back from.
  if (alt?.zone === 'hand' && (o.zone !== 'hand' || o.owner !== player)) throw new RulesError(`That cost is for casting ${face.name} from your hand.`);
  // CR 118.9a: only one alternative cost applies to a spell. Flashback is one — and so is what the only permission to
  // cast a card from exile or a library asks instead of its mana cost: nothing, life (Bolas's Citadel), {2} (airbend).
  if (alt && !during && !escape && !fromExileAlt) {
    if (flashback) throw new RulesError(`${face.name} is cast with flashback: no other cost can replace its mana cost.`);
    if ((o.zone === 'exile' || o.zone === 'library') && fromExile && !castableForItsCosts(g, player, o)) throw new RulesError(`${face.name} can be cast from there only the way the effect that lets you says.`);
  }
  // CR 715.3d: a card on an adventure is cast from exile as the permanent, not as an Adventure again.
  const onlyFace = !during && !alt && fromExile ? permittedFace(g, player, o) : undefined;
  if (onlyFace !== undefined && faceIndex !== onlyFace) throw new RulesError(`${face.name} can’t be cast from exile — only ${def.faces[onlyFace]?.name ?? 'the other half'} can.`);
  // CR 712.11: double-faced cards are cast front face up. CR 709.3 / CR 715.3: split and adventure cards choose a half.
  if (faceIndex > 0 && !CASTABLE_ALT_FACES.has(def.layout) && !prepared && !alt?.transformed) throw new RulesError(`${face.name} can’t be cast.`);
  // CR 702.127a: an aftermath half is cast only from its owner's graveyard; the other half not from there.
  if (aftermath && !(o.zone === 'graveyard' && o.owner === player)) throw new RulesError(`${face.name} can be cast only from your graveyard.`);
  // CR 305.9: a land can't be cast as a spell.
  if (face.types.includes('Land')) throw new RulesError(`${face.name} is a land. Play it instead.`);
  if (!Number.isInteger(x) || x < 0) throw new RulesError('X must be a whole number, 0 or more.');

  // CR 117.1a: instants any time you have priority; anything else during your main phase with an empty stack.
  // CR 702.8a: flash lets a card be cast any time you could cast an instant.
  // CR 702.190a: sneak — "any time you could cast an instant during your declare blockers step".
  if (alt?.id === 'sneak' && !(g.active === player && g.step === 'declare_blockers')) throw new RulesError(`${face.name} can be cast for its sneak cost only during your declare blockers step.`);
  // Teferi, Time Raveler: "Each opponent can cast spells only any time they could cast a sorcery." (CR 307.5)
  // Rout: "as though it had flash if you pay {2} more to cast it" — that optional cost chosen.
  const instantSpeed = !playerRule(g, player, 'sorcery_timing') && (castFace.types.includes('Instant') || castFace.keywords.some((k) => k.id === 'flash') || flashPermission(g, player, o) || alt?.id === 'sneak' || added.some((a) => a.flash));
  // CR 601.3: "Cast this spell only during combat" (and the like).
  // CR 101.2: a "can't cast" effect applies even when an effect lets it be cast as something resolves.
  const restricted = during ? castProhibition(g, player, castFace, o) : castRestrictionProblem(g, player, castFace, o);
  if (restricted) throw new RulesError(restricted);
  // CR 608.2g: casting as an effect resolves ignores timing.
  // Timely Ward: "You may cast this spell as though it had flash if it targets a commander." — checked once targets are chosen.
  const flashIfTargets = castFace.abilities.flatMap((a) => (a.kind === 'static' && a.effect.type === 'flash_if' && (a.effect as unknown as { targets?: TargetsFilter }).targets ? [(a.effect as unknown as { targets: TargetsFilter }).targets] : []));
  let needFlashTarget = false;
  if (!instantSpeed && !during) {
    if (g.active !== player || (g.step !== 'main1' && g.step !== 'main2') || g.stack.length > 0) {
      if (!flashIfTargets.length) throw new RulesError(`${faceDown ? 'A face-down creature' : face.name} can only be cast during your main phase while the stack is empty.`);
      needFlashTarget = true;
    }
  }

  // Conditions on the mode count are checked as the spell is cast (CR 601.2b).
  // A bonus that depends on a cost ("if this spell was cast using teamwork") looks at the costs being chosen now.
  const holds = (c: ConditionNode): boolean =>
    c.type === 'kicked'
      ? kicked || extras.includes('kicker')
      : c.type === 'cast_in_main_phase'
        ? g.active === player && (g.step === 'main1' || g.step === 'main2')
        : c.type === 'paid'
          ? (extras.includes(String(c.cost)) || altId === c.cost || (c.cost === 'additional' && added.some((a) => !a.required))) !== Boolean(c.not)
          : evalCondition(c, { g, controller: player, source: o, events: [], targets: [], x, memo: {} });
  // CR 702.42a: entwine chooses every mode.
  const allModes = added.some((a) => a.allModes);
  return { which, kicks, kicked, o, prepared, def, face, faceIndex, alt, added, faceDown, fused, castFace, modes, fromCommandZone, graveyardKey, freeOnceKey, flashback, aftermath, lifeInstead, freeFromExile, airbent, x, permittedExile, flashIfTargets, needFlashTarget, holds, allModes };
}

/** CR 601.2b–d: the spell's modes and targets, as chosen. */
export function castTargets(g: GameState, a: CastArgs, way: ReturnType<typeof castWay>) {
  const { player, chosenTargets, costChoices } = a;
  const { kicks, o, face, castFace, modes, x, flashIfTargets, needFlashTarget, holds, allModes } = way;
  // CR 601.2b–c: modes, then targets. Without enough legal targets the spell can't be cast.
  // CR 702.47: cards spliced onto it add their rules text (and their splice costs, below).
  const splices = spliceCards(g, player, o, castFace, costChoices.splice);
  let program = spellProgram(castFace, modes, holds, allModes);
  for (const s of splices) {
    if (!program) throw new RulesError(`${face.name} is resolved by hand; nothing can be spliced onto it here.`);
    program = appendProgram(program, s.program);
  }
  const targets = program
    ? withTargetKicks(kicks, () => chooseTargets(g, player, program!.specs, chosenTargets, o, x))
    : chosenTargets?.some((t) => t.length)
      ? (() => {
          throw new RulesError(`${face.name} is resolved by hand; it doesn’t take targets here.`);
        })()
      : [];
  if (needFlashTarget) {
    const ok = flashIfTargets.some((f) => fitsTargets(g, f, targets, player, o));
    if (!ok) throw new RulesError(`${face.name} can be cast at instant speed only if it targets ${flashIfTargets.length ? 'what its ability says' : 'that'}.`);
  }

  return { splices, program, targets };
}

/**
 * The mana a spell is cast for, before anything is added to it or taken off: its mana cost or the cost it is cast for
 * instead, with the mana of the optional and additional costs announced (CR 601.2b).
 */
function announcedCost(a: CastArgs, way: ReturnType<typeof castWay>): ManaCost {
  const { face, castFace, alt, added, flashback, lifeInstead, freeFromExile, airbent } = way;
  // CR 601.2f / CR 118.9: an alternative cost (flashback) replaces the mana cost.
  // CR 118.9: "without paying its mana cost" is an alternative cost of nothing (CR 107.3b: X is 0).
  const cost = parseManaCost(a.during?.free || alt?.id === 'plot' || lifeInstead || freeFromExile ? '' : (flashback ?? (alt ? (alt.withManaCost ? `${face.manaCost}${alt.cost.mana ?? ''}` : (alt.cost.mana ?? '')) : (airbent ?? face.manaCost))));
  for (const y of added) addCost(cost, parseManaCost(y.cost.mana ?? ''));
  // CR 701.67a: "As an additional cost to cast this spell, waterbend {5}" — that much more (X: the value chosen).
  for (const e of additionalMana(castFace)) addCost(cost, parseManaCost(e.mana));
  return cost;
}

/**
 * The parts of a spell's costs that aren't mana, as announced (CR 601.2b): its additional costs, those of the
 * alternative and optional costs it is cast for, and what a permission to cast it adds — with X as chosen.
 */
export function castCostParts(g: GameState, way: ReturnType<typeof castWay>, x: number): EffectNode[] {
  return printedCostParts(g, way).map((c) => atX(c, x));
}

/** Those parts as printed: "X" where one takes X of something ("discard X cards"). */
export function printedCostParts(g: GameState, way: ReturnType<typeof castWay>): EffectNode[] {
  const { castFace, alt, added, graveyardKey } = way;
  return [...additionalCosts(castFace), ...(alt?.cost.other ?? []), ...added.flatMap((y) => y.cost.other ?? []), ...graveyardPermissionCosts(g, graveyardKey)];
}

/** How much of each cost being paid may be waterbent, as printed (CR 701.67a): a number, or "X". */
function printedWaterbends(way: ReturnType<typeof castWay>): (number | 'X' | undefined)[] {
  const { castFace, alt, added } = way;
  return [...additionalMana(castFace).map((e) => e.waterbend), ...added.map((y) => y.cost.waterbend), alt?.cost.waterbend];
}

/** CR 701.67a: how much of a spell's cost may be waterbent, as it is cast this way. */
export function castWaterbend(way: ReturnType<typeof castWay>, x: number): number {
  return printedWaterbends(way).reduce<number>((n, w) => n + (w === 'X' ? x : (w ?? 0)), 0);
}

/** Whether casting it this way asks for a value of X (CR 601.2b): in its mana, or in what an additional cost takes. */
export function castAsksX(a: CastArgs, way: ReturnType<typeof castWay>): boolean {
  // Blazing Shoal, cast by exiling "a red card with mana value X": the X is that card's.
  return announcedCost(a, way).x > 0 || additionalCosts(way.castFace).some((c) => c.amount === 'X') || (way.alt?.cost.other ?? []).some(asksCardOfX);
}

/**
 * An optional cost that makes the spell cheaper — "you may sacrifice any number of nonland permanents. This spell costs
 * {1} less to cast for each permanent sacrificed this way", March of Swirling Mist's blue cards exiled from the hand —
 * takes nothing by default. Where the mana can't be found that way, the default is as few as it takes: otherwise the
 * list would leave out a spell the player can cast. What the spell targets is the last thing given up for it.
 */
function withDiscounts(g: GameState, player: PlayerId, o: GameObject, castFace: FaceDef, cost: ManaCost, x: number, additional: Cost, choices: CostChoices, spare: ObjectId[]): CostChoices {
  const per = (key: 'perSacrificed' | 'perExiled') => castFace.abilities.reduce((n, ab) => n + (ab.kind === 'static' && ab.effect.type === 'cost_modifier' && (ab.effect as CostModifierNode)[key] ? Number((ab.effect as CostModifierNode).amount) : 0), 0);
  const kinds = ([['sacrifice', 'sacrifice', per('perSacrificed')], ['exile_cards', 'exile', per('perExiled')]] as const).filter(([, , each]) => each > 0);
  if (!kinds.length) return choices;
  const payable = (less: number) => Boolean(planManaOnly(g, player, { ...cost, specific: { ...cost.specific }, generic: Math.max(0, cost.generic - less) }, x, choices.crew ?? [], { kind: 'spell', object: o }));
  if (payable(0)) return choices;
  for (const [type, list, each] of kinds) {
    const ask = costAsks(g, player, o, additional, choices).find((k) => k.list === list && k.part.type === type && k.part.amount === 'any');
    if (!ask) continue;
    const taken = choices[list] ?? [];
    const free = ask.candidates.filter((id) => !taken.includes(id));
    const order = [...free.filter((id) => !spare.includes(id)), ...free.filter((id) => spare.includes(id))];
    for (let k = 1; k <= order.length; k++) if (payable(each * k)) return { ...choices, [list]: [...taken, ...order.slice(0, k)] };
  }
  return choices;
}

/** CR 601.2f–h: the total cost, the choices its parts were given, and how its mana will be paid. */
export function castCost(g: GameState, a: CastArgs, way: ReturnType<typeof castWay>, chosen: ReturnType<typeof castTargets>) {
  const { player, id, extras, during, wantsAutoTap } = a;
  let { costChoices } = a;
  const { which, kicks, kicked, o, face, alt, added, castFace, modes, fromCommandZone, graveyardKey, flashback, lifeInstead, freeFromExile, airbent } = way;
  let { x } = way;
  const { splices, targets } = chosen;
  let kickedWith: string[] | undefined;
  // CR 202.1b / 118.6: a card with no mana cost has a cost that can't be paid — it's cast only for an alternative cost
  // or without paying its mana cost (suspend, cascade), never for "nothing" (Ancestral Vision, Lotus Bloom).
  const paysManaCost = !(during?.free || alt?.id === 'plot' || lifeInstead || freeFromExile) && !flashback && (alt ? Boolean(alt.withManaCost) : airbent === undefined);
  if (paysManaCost && hasNoManaCost(face)) throw new RulesError(`${face.name} has no mana cost, so it can’t be cast this way.`);
  const cost = announcedCost(a, way);
  if (during?.free) x = 0;
  const bendable = castWaterbend(way, x);
  // CR 903.8: {2} more for each previous cast from the command zone (commander tax).
  if (fromCommandZone) cost.generic += 2 * (g.commanderCasts[id] ?? 0);
  cost.generic += permissionTax(g, player, o);
  if (kicked) {
    // CR 702.33a: the kicker cost is paid in addition (CR 601.2f); CR 702.33c: multikicker, any number of times.
    const kicker = face.keywords.find((k) => (k.id === 'kicker' || k.id === 'multikicker') && k.cost && /^(\{[^}]+\})+(?: and\/or (\{[^}]+\})+)?$/.test(k.cost));
    if (!kicker) throw new RulesError(`${face.name} has no kicker cost the engine can pay.`);
    if (kicker.id === 'kicker' && kicks > 1) throw new RulesError(`${face.name} can be kicked only once.`);
    const parts = kicker.cost!.split(' and/or ');
    if (parts.length > 1) {
      // CR 702.33c: "Kicker [cost 1] and/or [cost 2]" — either, or both.
      const chosen = which ?? parts.map((_, i) => i);
      if (!chosen.every((i) => parts[i] !== undefined)) throw new RulesError(`${face.name} has kicker costs ${parts.join(' and ')}.`);
      for (const i of chosen) addCost(cost, parseManaCost(parts[i]!));
      kickedWith = chosen.map((i) => parts[i]!);
    } else {
      if (which && which.some((i) => i !== 0)) throw new RulesError(`${face.name} has one kicker cost.`);
      for (let i = 0; i < kicks; i++) addCost(cost, parseManaCost(kicker.cost!));
    }
  }
  // Strive: "costs {2}{W} more to cast for each target beyond the first" (CR 601.2f).
  addPerTargetCost(castFace, targets, cost);
  addModeCosts(castFace, modes, cost);
  for (const s of splices) addCost(cost, parseManaCost(s.cost));
  // CR 107.3b: X has a value only where a cost being paid has an X in it (the mana cost, a kicker of {X}{2}, "discard X
  // cards"). Cast for a cost that has none — evoke, a flashback cost of {2}{R}, "without paying its mana cost" — a
  // spell with {X} in its mana cost has X = 0.
  if (a.x > 0 && !cost.x && !printedCostParts(g, way).some((c) => c.amount === 'X' || asksCardOfX(c)) && !printedWaterbends(way).includes('X')) throw new RulesError(`There is no X to choose when ${face.name} is cast this way.`);
  // CR 601.2f / 107.3a: the total cost includes the value chosen for X — generic mana a reduction can take off too
  // (Goblin Electromancer and a Fireball with X=3: {2}{R}).
  foldX(castFace, cost, x);
  // For the legal-action list: what the costs' parts take, by default.
  if (a.autoCosts) {
    const parts = castCostParts(g, way, x);
    const picked = defaultCostChoices(g, player, o, parts, targets.flat().flatMap((t) => (t.kind === 'object' ? [t.id] : [])));
    if (!picked) {
      // What the part that can't be paid says ("Choose 1 permanent(s) to sacrifice to pay the cost.").
      checkOtherCosts(g, player, o, { other: parts }, {});
      throw new RulesError(`${face.name}’s costs can’t be paid now.`);
    }
    costChoices = picked;
  }
  // CR 702.119a: emerge — reduced by the sacrificed creature's mana value (generic mana only, CR 118.7).
  if (alt?.reduceBySacrificed) {
    const sac = costChoices.sacrifice?.[0] ? g.objects[costChoices.sacrifice[0]] : undefined;
    if (sac) cost.generic = Math.max(0, cost.generic - manaValueOf(g, sac));
  }
  // CR 702.180a: harmonize — reduced by the tapped creature's power.
  if (alt?.reduceByTappedPower) {
    const tapped = costChoices.crew?.[0] ? g.objects[costChoices.crew[0]] : undefined;
    if (tapped) cost.generic = Math.max(0, cost.generic - Math.max(0, power(g, tapped)));
  }
  // CR 601.2f: then increases and reductions.
  applyCostModifiers(g, player, o, castFace, cost, targets);
  applyCostFloor(g, cost);
  // CR 601.2g–h: convoke, improvise and delve pay part of it (the creatures tap, the cards are exiled, as it's paid).
  const helpers = helperKeywords(g, player, o, face);
  if (cost.unsupported.length) {
    throw new RulesError(`Paying ${cost.unsupported.map((s) => `{${s}}`).join('')} isn’t supported yet. Use manual moves for this card.`);
  }
  // CR 107.4f: each Phyrexian symbol is paid with mana of its color or with 2 life.
  const phyrexianLife = settlePhyrexian(g, player, cost, costChoices.phyrexian, x, wantsAutoTap, [...(costChoices.crew ?? [])], { kind: 'spell', object: o });
  // CR 601.2f: additional costs ("As an additional cost to cast this spell, sacrifice a creature").
  // "discard X cards", "pay X life": X is the value chosen for the spell (CR 107.3a).
  const additional: Cost = {
    other: [
      ...additionalCosts(castFace),
      ...(alt?.cost.other ?? []),
      ...added.flatMap((a) => a.cost.other ?? []),
      ...(lifeInstead && manaValueOf(g, o) > 0 ? [{ type: 'pay_life', amount: manaValueOf(g, o) }] : []),
      ...(phyrexianLife ? [{ type: 'pay_life', amount: phyrexianLife }] : []),
      // Exploration Broodship: "by sacrificing a land in addition to paying its other costs".
      ...graveyardPermissionCosts(g, graveyardKey),
      // Terror of the Peaks: "Spells your opponents cast that target this creature cost an additional 3 life to cast."
      ...(targetLifeTax(g, player, targets) > 0 ? [{ type: 'pay_life', amount: targetLifeTax(g, player, targets) }] : []),
    ].map((c) => atX(c, x)),
  };
  // Soulblast: "sacrifice all creatures you control" — every one of them; there's nothing to choose (CR 601.2b).
  const sacAll = (additional.other ?? []).find((c) => c.type === 'sacrifice' && c.amount === 'all');
  if (sacAll) {
    const all = sacrificeCandidates(g, player, sacAll, o);
    costChoices = { ...costChoices, sacrifice: [...(costChoices.sacrifice ?? []).filter((id) => !all.includes(id)), ...all] };
    additional.other = additional.other!.map((c) => (c === sacAll ? { ...c, amount: all.length } : c));
  }
  // For the legal-action list: none of them by default — or, where that leaves more mana to pay than there is, as few
  // as bring the spell within reach (Rottenmouth Viper: "{1} less to cast for each permanent sacrificed this way").
  if (a.autoCosts) costChoices = withDiscounts(g, player, o, castFace, cost, x, additional, costChoices, targets.flat().flatMap((t) => (t.kind === 'object' ? [t.id] : [])));
  // Torgaar, Plumb the Forbidden: "you may sacrifice any number of creatures" — as many as were chosen (CR 601.2b).
  const fixedSacrifices = (additional.other ?? []).filter((c) => c.type === 'sacrifice' && c.amount !== 'any').reduce((n, c) => n + Number(c.amount ?? 1), 0);
  const anySacrificed = (additional.other ?? []).some((c) => c.type === 'sacrifice' && c.amount === 'any') ? Math.max(0, (costChoices.sacrifice?.length ?? 0) - fixedSacrifices) : 0;
  additional.other = (additional.other ?? []).map((c) => (c.type === 'sacrifice' && c.amount === 'any' ? { ...c, amount: anySacrificed } : c));
  // March of Swirling Mist: "you may exile any number of blue cards from your hand".
  const fixedExiled = (additional.other ?? []).filter((c) => c.type === 'exile_cards' && c.amount !== 'any').reduce((n, c) => n + Number(c.amount ?? 1), 0);
  const anyExiled = (additional.other ?? []).some((c) => c.type === 'exile_cards' && c.amount === 'any') ? Math.max(0, (costChoices.exile?.length ?? 0) - fixedExiled) : 0;
  additional.other = (additional.other ?? []).map((c) => (c.type === 'exile_cards' && c.amount === 'any' ? { ...c, amount: anyExiled } : c));
  // "This spell costs {2} less to cast for each creature sacrificed this way." (CR 601.2f)
  for (const a of castFace.abilities) {
    if (a.kind === 'static' && a.effect.type === 'cost_modifier' && (a.effect as CostModifierNode).perSacrificed) cost.generic = Math.max(0, cost.generic - Number((a.effect as CostModifierNode).amount) * anySacrificed);
    if (a.kind === 'static' && a.effect.type === 'cost_modifier' && (a.effect as CostModifierNode).perExiled) cost.generic = Math.max(0, cost.generic - Number((a.effect as CostModifierNode).amount) * anyExiled);
  }
  if (anySacrificed || anyExiled) applyCostFloor(g, cost);
  // (A discard at random is picked as the cost is paid; here, that there are cards for it.)
  checkOtherCosts(g, player, o, additional, costChoices);
  // CR 119.4: all the life it costs at once.
  const lifeTotal = (additional.other ?? []).filter((c) => c.type === 'pay_life').reduce((n, c) => n + lifeCost(g, player, o, c), 0);
  // CR 119.4: paying 0 life is always possible (Angel's Grace: below 0 life and still playing).
  if (lifeTotal > 0 && lifeTotal > g.players[player]!.life) throw new RulesError(`You don’t have ${lifeTotal} life to pay.`);
  const purpose = { kind: 'spell' as const, object: o };
  // For the legal-action list: where mana alone can't pay, as much waterbending as it takes — or what convoke,
  // improvise and delve can cover.
  if (a.autoCosts && !planManaOnly(g, player, cost, x, costChoices.crew ?? [], purpose)) {
    if (bendable) {
      const tappable = g.zones.battlefield.filter((t) => {
        const p = g.objects[t]!;
        return p.controller === player && !p.tapped && !(costChoices.crew ?? []).includes(t) && (hasType(g, p, 'Artifact') || hasType(g, p, 'Creature'));
      });
      for (let k = 1; k <= Math.min(bendable, cost.generic, tappable.length); k++) {
        const pick = tappable.slice(0, k);
        if (!planManaOnly(g, player, { ...cost, specific: { ...cost.specific }, generic: cost.generic - k }, x, [...(costChoices.crew ?? []), ...pick], purpose)) continue;
        costChoices = { ...costChoices, waterbend: pick };
        break;
      }
    } else if (helpers.length) costChoices = { ...costChoices, ...helperChoices(g, player, o, helpers, cost) };
  }
  // CR 601.2g–h: convoke, improvise and delve pay part of it.
  const helping = Boolean(costChoices.convoke?.length || costChoices.delve?.length || costChoices.improvise?.length);
  if (helping) helpWith(g, player, o, helpers, cost, costChoices);
  // CR 701.67a: waterbend — untapped artifacts and creatures tapped for some of the waterbend cost's generic mana.
  const bent = costChoices.waterbend ?? [];
  if (bent.length) {
    if (bent.length > Math.min(bendable, cost.generic) || new Set(bent).size !== bent.length) throw new RulesError(`Tap at most ${Math.min(bendable, cost.generic)} artifacts and creatures to waterbend.`);
    const busy = [...(costChoices.crew ?? []), ...(costChoices.convoke ?? []), ...(costChoices.improvise ?? [])];
    for (const b of bent) {
      const t = g.objects[b];
      if (!t || t.zone !== 'battlefield' || t.controller !== player || t.tapped || busy.includes(b) || !(hasType(g, t, 'Artifact') || hasType(g, t, 'Creature'))) throw new RulesError('Waterbend by tapping untapped artifacts and creatures you control.');
    }
    cost.generic -= bent.length;
  }
  // CR 601.2g: the mana abilities to activate for what the pool doesn't cover. What a cost taps (teamwork, conspire,
  // harmonize, convoke, improvise, waterbend) can't also tap for mana.
  const payment = wantsAutoTap ? planManaOnly(g, player, cost, x, [...(costChoices.crew ?? []), ...(costChoices.convoke ?? []), ...(costChoices.improvise ?? []), ...bent], purpose) : [];
  if (!payment) throw new RulesError('You don’t have enough untapped mana sources.');
  if (!wantsAutoTap && !canPayMana(g, player, cost, x, purpose)) throw new RulesError(`Not enough mana to cast ${face.name}.`);
  // CR 702.174a: the gift's cost is choosing an opponent.
  const opponents = livePlayers(g).filter((p) => p !== player);
  const promised = [...(alt ? [alt.id] : []), ...extras].includes('gift');
  const giftTo = promised ? (costChoices.giftTo ?? opponents[0]) : undefined;
  if (giftTo && !opponents.includes(giftTo)) throw new RulesError('Promise the gift to an opponent.');
  return { x, cost, bendable, helpers, helping, phyrexianLife, additional, costChoices, anySacrificed, anyExiled, kickedWith, bent, payment, giftTo };
}

/** A cast action as the readings take it. `during`: cast while an effect resolves (CR 608.2g), whatever the timing. */
export function castArgsOf(a: Extract<Action, { type: 'cast' }>, during?: CastArgs['during']): CastArgs {
  return { player: a.player, id: a.object, faceIndex: a.face ?? 0, x: a.x ?? 0, wantsAutoTap: a.autoTap ?? false, chosenTargets: a.targets, modes: a.modes, costChoices: a.costs ?? {}, kickedArg: a.kicked ?? false, altId: a.alt, extras: a.extras ?? [], during, divide: a.divide };
}

function cast(g: GameState, a: CastArgs, events: GameEvent[]): void {
  const { player, id, extras, during, divide } = a;
  // Read as a whole before anything is paid or moved.
  const { way, chosen, costed } = withStableChars(g, () => {
    const way = castWay(g, a);
    const chosen = castTargets(g, a, way);
    return { way, chosen, costed: castCost(g, a, way, chosen) };
  });
  const { kicks, kicked, o, prepared, face, faceIndex, alt, added, faceDown, fused, castFace, fromCommandZone, graveyardKey, freeOnceKey, flashback, aftermath, permittedExile } = way;
  const { splices, program, targets } = chosen;
  const { x, cost, phyrexianLife, additional, anySacrificed, kickedWith, bent, payment, giftTo, helping } = costed;
  let { costChoices } = costed;
  // CR 701.9b: cards discarded at random are picked now, as the cost is paid.
  costChoices = withRandomDiscards(g, player, o, additional, costChoices);
  // CR 601.2g–h: what convoke and improvise tap, what delve exiles, what waterbend taps; then the mana abilities.
  if (helping) payHelpers(g, costChoices, events);
  for (const b of bent) setTapped(g, b, true, events);
  runPayment(g, player, payment, events);

  // CR 601.2h: pay the total cost; partial payments aren't allowed.
  const spent = payMana(g, player, cost, x, { kind: 'spell', object: o });
  if (!spent) throw new RulesError(`Not enough mana to cast ${face.name}.`);
  // "The next spell you cast this turn …": this spell uses those effects up.
  const nextUsed = (g.nextSpell ?? []).filter((n) => n.player === player && n.turn === g.turn && matchesFilter(g, o, n.filter, { controller: player, source: g.objects[n.source.id] ?? null, anyZone: true }));
  if (g.nextSpell) g.nextSpell = g.nextSpell.filter((n) => n.turn === g.turn && !nextUsed.includes(n));
  // Cavern of Souls: "Spend this mana only to cast a creature spell of the chosen type, and that spell can't be countered."
  const uncounterableCast = lastSpentRestricted.some((r) => r.spend?.uncounterable) || nextUsed.some((n) => n.uncounterable);
  // Path of Ancestry: "When that mana is spent to cast a creature spell that shares a creature type with your commander, scry 1."
  const spentTriggers = lastSpentRestricted.flatMap((r) => {
    const src = r.source ? g.objects[r.source.id] : undefined;
    const filter = (r.onSpent?.trigger.filter ?? {}) as ObjectFilter;
    return r.onSpent && matchesFilter(g, o, filter, { controller: player, source: src ?? null, anyZone: true }) ? [{ ability: r.onSpent, source: r.source!, name: src ? nameOf(g, src) : 'mana' }] : [];
  });
  // Arena of Glory: "If any of that mana is spent on a creature spell, it gains haste until end of turn."
  const hasteRider = lastSpentRestricted.find((r) => r.haste && matchesFilter(g, o, r.haste.filter, { controller: player, source: r.source ? (g.objects[r.source.id] ?? null) : null, anyZone: true }));
  const hasteUntil = hasteRider ? (hasteRider.haste!.eot ? g.turn : Number.MAX_SAFE_INTEGER) : undefined;
  // CR 702.44a / converge: the colors of mana spent to cast it.
  const colorsSpent = (['W', 'U', 'B', 'R', 'G'] as const).filter((m) => spent[m] > 0).length;
  const lki = costLKI(g, player, o, additional, costChoices);
  payOtherCosts(g, player, o, additional, events, costChoices);

  if (fromCommandZone) g.commanderCasts[id] = (g.commanderCasts[id] ?? 0) + 1;
  // Opal Palace: each of its mana spent on your commander adds a +1/+1 counter for each time it's been cast from the command
  // zone this game, this time included.
  const palace = o.commander && o.owner === player ? lastSpentRestricted.filter((r) => r.commanderCounters).length * (g.commanderCasts[id] ?? 0) : 0;
  const castFrom = o.zone;
  // CR 601.2a: the card moves to the stack and its caster becomes its controller.
  moveObject(g, id, 'stack', events, { controller: player, face: faceIndex, ...(faceDown ? { faceDown } : {}) });
  if (graveyardKey) (g.turnLog.graveyardCasts ??= []).push(graveyardKey);
  if (freeOnceKey) (g.turnLog.freeOnce ??= []).push(freeOnceKey);
  if (faceDown) ensureFaceDownDefs(g);
  // CR 702.103b: it becomes an Aura spell as it's put on the stack.
  if (alt?.id === 'bestow') o.bestowed = true;
  if (alt?.prototype) o.prototyped = true;
  if (fused) o.fused = true;
  if (splices.length) events.push({ type: 'revealed', player, objects: splices.map((s) => s.id) });
  // CR 722.3c: the permanent loses the prepared designation as the spell becomes cast; the copy is a spell copy now.
  if (prepared) {
    delete o.prepareOf;
    o.spellCopy = true;
    unprepare(g, prepared, events);
  }
  // CR 702.34a: if the flashback cost was paid, it's exiled instead of going anywhere else as it leaves the stack.
  // CR 702.127a: so is an aftermath half cast from a graveyard; jump-start too (CR 702.133a).
  if (flashback || aftermath || alt?.exileOnLeave) o.exileOnLeave = true;
  // "If that spell would be put into its owner's graveyard, exile it instead." — only a graveyard (CR 614.1a).
  else if (during?.exileOnLeave || permittedExile || (graveyardKey && graveyardPermissionExiles(g, graveyardKey))) o.exileOnLeave = 'graveyard';
  // Cinder Strike: "if this spell's additional cost was paid" — an optional additional cost, whichever it was.
  const paid = [...(alt ? [alt.id] : []), ...extras, ...(kicked ? ['kicker'] : []), ...(added.some((a) => !a.required) && !extras.includes('additional') ? ['additional'] : [])];
  // Silumgar's Scorn: "if you … controlled a Dragon as you cast this spell" — noted now, for cards that ask.
  const askedTypes = [...new Set([...JSON.stringify(g.cards[o.card]!.faces).matchAll(/"type":"controlled_at_cast","subtypes":\[([^\]]*)\]/g)].flatMap((m) => JSON.parse(`[${m[1]}]`) as string[]))];
  const controlledAtCast = askedTypes.filter((t) => g.zones.battlefield.some((id) => g.objects[id]!.controller === player && chars(g, g.objects[id]!).subtypes.includes(t)));
  o.cast = {
    ...(controlledAtCast.length ? { controlledAtCast } : {}),
    by: player,
    // Where it was cast from — a foretold or plotted card from exile too ("if this spell was cast from exile").
    from: castFrom,
    // A kicker that isn't mana ("Kicker—Sacrifice an artifact or Goblin") is paid as an optional additional cost.
    // Vodalian Mindsinger: "for each time it was kicked" — each of its two kicker costs paid counts (CR 702.33c).
    ...(kicked ? { kicked: true as const, kicks: kickedWith ? kickedWith.length : kicks } : extras.includes('kicker') ? { kicked: true as const, kicks: 1 } : {}),
    ...(kickedWith ? { kickedWith } : {}),
    ...(paid.length ? { paid } : {}),
    ...(colorsSpent ? { colors: colorsSpent } : {}),
    // Wistfulness: "if {G}{G} was spent to cast it" — how much of each color.
    ...(colorsSpent ? { spent: Object.fromEntries((['W', 'U', 'B', 'R', 'G'] as const).filter((m) => spent[m] > 0).map((m) => [m, spent[m]])) } : {}),
    // CR 702.62a: a creature spell cast this way gains haste.
    ...(during?.suspended ? { suspended: true as const } : {}),
    ...(giftTo ? { giftTo } : {}),
    ...(uncounterableCast ? { uncounterable: true as const } : {}),
    ...(hasteUntil !== undefined ? { hasteUntil } : {}),
    ...(palace ? { enterCounters: { '+1/+1': palace } } : {}),
    // Plumb the Forbidden: "copy this spell for each creature sacrificed this way".
    ...(anySacrificed ? { sacrificed: anySacrificed } : {}),
    // CR 702.51c: the creatures that convoked it.
    ...(costChoices.convoke?.length ? { convoked: costChoices.convoke.map((c) => ({ id: c, zcc: g.objects[c]!.zcc })) } : {}),
    // CR 702.150a: compleated — how many Phyrexian symbols were paid with life.
    ...(phyrexianLife ? { phyrexianLife: phyrexianLife / 2 } : {}),
    // Addendum: cast during the caster's own main phase.
    ...(g.active === player && (g.step === 'main1' || g.step === 'main2') ? { mainPhase: true as const } : {}),
    // CR 307.5: when a sorcery couldn't have been cast (it isn't on the stack yet: the stack must be empty).
    ...(!(g.active === player && (g.step === 'main1' || g.step === 'main2') && g.stack.length === 0) ? { offSorceryTiming: true as const } : {}),
  };
  for (const t of spentTriggers) g.triggers.push({ id: `t${g.nextId++}`, controller: player, source: t.source, sourceName: t.name, ability: t.ability, info: { object: { id: o.id, zcc: o.zcc } } });
  // CR 702.174b / 702.174j: an instant or sorcery whose gift was promised gives it first, as it resolves.
  const giftSpell = giftTo ? castFace.abilities.find((a) => a.kind === 'static' && a.effect.type === 'gift_spell') : undefined;
  if (program && giftSpell && giftSpell.kind === 'static') program.effects.unshift({ type: 'give_gift', effects: giftSpell.effect.effects });
  // CR 601.2d: the division of its damage among the targets.
  const counted = (a: unknown) => amountOf({ g, controller: player, source: o, events: [], targets, x, memo: {} }, a as Amount);
  const division = program ? divisionFor(program.effects, targets, x, divide, counted) : undefined;
  g.stack.push({ kind: 'spell', object: id, controller: player, x, targets, ...(program ? { program } : {}), ...(lki ? { costLKI: lki } : {}), ...(division ? { division } : {}) });
  const spentNow = Object.values(spent).reduce((a, b) => a + b, 0);
  // Liberator: "if the amount of mana spent to cast that spell is greater than ~'s power".
  if (o.cast) o.cast.manaSpent = spentNow;
  // Which of its caster's spells this turn it is (`nth`: "your second spell each turn") and the mana they had spent on
  // spells before it (`manaBefore`: "whenever you expend 4", CR 700.14) are filled in as it's recorded in the turn's
  // history, where the casts before it are.
  events.push({ type: 'cast', player, object: id, nth: 0, manaBefore: 0, manaSpent: spentNow });
  announceTargets(g.stack[g.stack.length - 1]!, events, g);
  // CR 601.2i: a player who had priority when casting gets priority afterward (not mid-resolution).
  if (!during) givePriority(g, player);
}

/** How many times this turn an ability with a per-turn limit has been activated. */
/** How many times each turn an ability may be activated: Birgi's "can boast twice during each of your turns". */
export function perTurnLimit(g: GameState, o: GameObject, ability: { maxPerTurn?: number; boast?: true }): number | undefined {
  if (ability.boast && g.active === o.controller && playerRule(g, o.controller, 'boast_twice')) return 2;
  return ability.maxPerTurn;
}

export function activationsThisTurn(g: GameState, o: GameObject, index: number): number {
  const a = o.activations?.[index];
  return a && a.turn === g.turn ? a.n : 0;
}

/**
 * CR 601.3: "Cast this spell only during combat", "… only during the declare attackers step and only if you've been
 * attacked this step", "… only if you've cast another spell this turn". Why it can't be cast now, or null.
 */
export function castRestrictionProblem(g: GameState, player: PlayerId, face: FaceDef, spell: GameObject): string | null {
  const banned = castProhibition(g, player, face, spell);
  if (banned) return banned;
  for (const a of face.abilities) {
    if (a.kind !== 'static' || a.effect.type !== 'cast_restriction') continue;
    const r = a.effect;
    const step = g.step;
    const combat = ['beginning_of_combat', 'declare_attackers', 'declare_blockers', 'combat_damage', 'end_of_combat'].includes(step);
    const ok: Record<string, boolean> = {
      combat,
      declare_attackers: step === 'declare_attackers',
      declare_blockers: step === 'declare_blockers',
      before_blockers: step === 'beginning_of_combat' || step === 'declare_attackers',
      after_blockers: step === 'declare_blockers' || step === 'combat_damage' || step === 'end_of_combat',
      before_damage: STEPS.indexOf(step) < STEPS.indexOf('combat_damage'),
      after_combat: step === 'main2' || step === 'end' || step === 'cleanup',
      before_combat: STEPS.indexOf(step) < STEPS.indexOf('beginning_of_combat') || step === 'beginning_of_combat' || step === 'declare_attackers',
      upkeep: step === 'upkeep',
      end: step === 'end',
    };
    if (r.during && !ok[String(r.during)]) return `${face.name} can't be cast now.`;
    if (r.whose === 'your' && g.active !== player) return `${face.name} can only be cast during your turn.`;
    if (r.whose === 'opponent' && g.active === player) return `${face.name} can only be cast during an opponent's turn.`;
    // "and only if you've been attacked this step"
    if (r.attacked && !Object.values(g.combat?.attackers ?? {}).some((x) => (x.target.kind === 'player' ? x.target.player : g.objects[x.target.object]?.controller) === player)) {
      return `${face.name} can only be cast if you've been attacked.`;
    }
    if (r.condition && !evalCondition(r.condition as ConditionNode, { g, controller: player, source: spell, events: [], targets: [], x: 0, memo: {} })) return `${face.name} can't be cast now.`;
  }
  return null;
}

/**
 * CR 702.47a–b: "Splice onto Arcane [cost]" — cards in your hand revealed as you cast an Arcane spell, each at most
 * once; the spell gains their rules text, and their splice costs are additional costs.
 */
function spliceCards(g: GameState, player: PlayerId, spell: GameObject, face: FaceDef, ids: ObjectId[] | undefined): { id: ObjectId; cost: string; program: CompiledProgram }[] {
  if (!ids?.length) return [];
  if (new Set(ids).size !== ids.length) throw new RulesError('Each card can be spliced onto a spell only once.');
  return ids.map((id) => {
    const card = g.objects[id];
    if (!card || card.zone !== 'hand' || card.owner !== player || id === spell.id) throw new RulesError('Splice cards come from your hand.');
    const cardFace = g.cards[card.card]!.faces[0]!;
    const kw = cardFace.keywords.find((k) => k.id === 'splice' && k.cost && /^(\{[^}]+\})+$/.test(k.cost));
    if (!kw) throw new RulesError(`${cardFace.name} has no splice cost the engine can pay.`);
    const quality = (kw.text ?? 'Arcane').toLowerCase();
    const fits = quality === 'arcane' ? face.subtypes.includes('Arcane') : face.types.includes('Instant') || face.types.includes('Sorcery');
    if (!fits) throw new RulesError(`${cardFace.name} splices only onto ${quality === 'arcane' ? 'Arcane' : 'instant or sorcery'} spells.`);
    const programs = spellPrograms(cardFace);
    if (!programs) throw new RulesError(`${cardFace.name}'s text is resolved by hand; it can't be spliced here.`);
    return { id, cost: kw.cost!, program: flatten(programs, undefined) };
  });
}

/** CR 702.193a: "If this permanent entered this turn, this ability's cost is reduced by this permanent's mana cost." */
export function applyPowerUp(g: GameState, o: GameObject, ability: ActivatedAbility, mana: ManaCost, player: PlayerId = o.controller, targets: TargetRef[][] = []): void {
  // "This ability costs {1} less to activate for each legendary creature you control." — generic mana only.
  // Dragonfire Blade: "… for each color of the creature it targets" (CR 601.2f: after targets are chosen).
  const r = ability.costReduction;
  if (r) {
    const ctx = { g, controller: player, source: o, events: [], targets, x: 0, memo: {} };
    const applies = !r.condition || evalCondition(r.condition, ctx);
    const n = applies ? r.amount * (r.per ? Math.max(0, amountOf(ctx, r.per)) : 1) : 0;
    if (n > 0) mana.generic = r.more ? mana.generic + n : Math.max(0, mana.generic - n);
    // Kami of Jealous Thirst: "costs {4}{B} less" — the colored part too (CR 601.2f).
    if (applies && r.mana) reduceCostBy(mana, parseManaCost(r.mana));
  }
  abilityCostReductions(g, o, ability, mana, player);
  // Throne of Eldraine: "Spend only mana of the chosen color to activate this ability" — generic mana must be that color
  // too (and without a chosen color it can't be paid).
  if (ability.payOnly === 'chosen') {
    const c = o.chosen?.color as ManaColor | undefined;
    if (!c) mana.unsupported.push('chosen');
    else {
      const other = Object.entries(mana.specific).some(([k, n]) => k !== c && (n ?? 0) > 0) || mana.hybrid.some((h) => !h.includes(c)) || mana.phyrexian.length > 0;
      if (other) mana.unsupported.push('chosen');
      mana.specific[c] = (mana.specific[c] ?? 0) + mana.generic + mana.hybrid.length;
      mana.generic = 0;
      mana.hybrid = [];
    }
  }
  if (!ability.powerUp) return;
  const entered = Object.values(g.turnLog.entered ?? {}).some((ids) => ids.includes(o.id));
  if (entered) reduceCostBy(mana, parseManaCost(faceOf(g, o).manaCost));
}

/** CR 702.172a / 702.183a: spree and tiered — each chosen mode's cost is an additional cost. */
export function addModeCosts(face: FaceDef, modes: readonly number[] | undefined, cost: ManaCost): void {
  // CR 702.120a: escalate — an additional [cost] for each mode chosen beyond the first.
  const escalate = face.keywords.find((k) => k.id === 'escalate' && k.cost && /^(\{[^}]+\})+$/.test(k.cost));
  if (escalate) for (let i = 1; i < (modes?.length ?? 0); i++) addCost(cost, parseManaCost(escalate.cost!));
  for (const a of face.abilities) {
    if (a.kind !== 'spell' || !a.modes) continue;
    for (const m of modes ?? []) {
      const c = a.modes.options[m]?.cost;
      if (c) addCost(cost, parseManaCost(c));
    }
  }
}
export const hasModeCosts = (face: FaceDef) => face.keywords.some((k) => k.id === 'escalate') || face.abilities.some((a) => a.kind === 'spell' && a.modes?.options.some((o) => o.cost));

/** Strive: "This spell costs {2}{W} more to cast for each target beyond the first." (CR 601.2f) */
export function addPerTargetCost(face: FaceDef, targets: readonly (readonly unknown[])[] | undefined, cost: ManaCost): void {
  const chosen = (targets ?? []).reduce((n, list) => n + list.length, 0);
  for (const a of face.abilities) {
    if (a.kind !== 'static' || a.effect.type !== 'per_target_cost') continue;
    for (let i = 1; i < chosen; i++) addCost(cost, parseManaCost(String(a.effect.cost)));
  }
}

/** CR 608.2g: cast a card as an effect resolves, without paying its mana cost. */
export function castDuringResolution(
  g: GameState,
  player: PlayerId,
  id: ObjectId,
  /** The caster's answer: targets and modes, and what pays any additional costs (left out: the engine's default). */
  choice: { targets?: Target[][] | undefined; modes?: number[] | undefined; costs?: CostChoices | undefined },
  events: GameEvent[],
  opts: { alt?: string; suspended?: true; exileOnLeave?: true; pay?: true } = {},
): void {
  // With an alternative cost (madness) it's paid, tapping for mana as needed; otherwise it's free.
  // A required choice of additional costs (CR 118.8): one that needs nothing chosen (life, mana) if there is one.
  const choices = castOptions(g.cards[g.objects[id]!.card]!.faces[0]!).filter((x) => x.required);
  const pick = choices.find((x) => (x.cost.other ?? []).every((c) => c.type === 'pay_life')) ?? choices[0];
  // Chandra, Torch of Defiance: "You may cast that card." — paying its mana cost (CR 608.2g), tapping for mana as needed.
  // CR 601.2f: a spell cast without paying its mana cost still has its additional costs paid ("sacrifice a creature").
  cast(
    g,
    {
      player,
      id,
      faceIndex: 0,
      x: 0,
      wantsAutoTap: Boolean(opts.alt) || Boolean(opts.pay) || Boolean(pick?.cost.mana),
      chosenTargets: choice.targets,
      modes: choice.modes,
      costChoices: choice.costs ?? {},
      autoCosts: !choice.costs,
      kickedArg: false,
      altId: opts.alt,
      extras: pick ? [pick.id] : [],
      during: { free: !opts.alt && !opts.pay, ...(opts.suspended ? { suspended: true } : {}), ...(opts.exileOnLeave ? { exileOnLeave: true } : {}) },
    },
    events,
  );
}

/** Whether a card could be cast right now for free: not a land (CR 305.9). */
export function castableCard(g: GameState, o: GameObject): boolean {
  const face = g.cards[o.card]?.faces[0];
  return Boolean(face && !face.types.includes('Land'));
}

// ---------------------------------------------------------------------------
// Compiled activated abilities (CR 602)
// ---------------------------------------------------------------------------

export interface ActivationChoices {
  x: number;
  autoTap: boolean;
  targets: Target[][] | undefined;
  modes: number[] | undefined;
  costs: CostChoices;
  divide?: number[] | undefined;
  /** For the legal-action list: nothing was chosen for the costs — take the defaults (as for a cast's `autoCosts`). */
  autoCosts?: boolean;
}

/** Whether a permanent's mana abilities would use it up (a Treasure's "Sacrifice this token") — it can't also pay another cost. */
export function manaUsesItUp(g: GameState, id: ObjectId): boolean {
  const o = g.objects[id];
  return Boolean(o && manaAbilities(g, o).some((a) => (a.cost.other ?? []).length > 0));
}

/** CR 606.3: one loyalty ability of a permanent each turn (Oath of Teferi: two). */
export function loyaltyAbilityAvailable(g: GameState, player: PlayerId, o: GameObject): boolean {
  const used = o.loyaltyActivatedTurn === g.turn ? (o.loyaltyActivations ?? 1) : 0;
  return used < (playerRule(g, player, 'loyalty_twice') ? 2 : 1);
}

function noteLoyaltyActivation(g: GameState, o: GameObject): void {
  o.loyaltyActivations = o.loyaltyActivatedTurn === g.turn ? (o.loyaltyActivations ?? 1) + 1 : 1;
  o.loyaltyActivatedTurn = g.turn;
}

/** CR 702.6a: an equip ability ("Equip [cost]": attach to target creature you control). */
export function isEquipAbility(a: ActivatedAbility): boolean {
  return /^Equip\b/.test(a.text) && a.effects.some((e) => e.type === 'attach');
}

/** Leonin Shikari, Forge Anew (during your turn): equip abilities any time you could cast an instant. */
export function equipAtInstantSpeed(g: GameState, player: PlayerId, a: ActivatedAbility): boolean {
  return isEquipAbility(a) && Boolean(playerRule(g, player, 'equip_instant'));
}

/** Forge Anew, Bruenor Battlehammer: {0} rather than the cost of the first equip ability this player activates this turn. */
export function freeEquipAvailable(g: GameState, player: PlayerId, a: ActivatedAbility): boolean {
  if (!isEquipAbility(a) || (g.turnLog.equipped ?? []).includes(player)) return false;
  return Boolean(playerRule(g, player, 'first_equip_free_each_turn')) || (g.active === player && Boolean(playerRule(g, player, 'first_equip_free')));
}

/*
 * Activating an ability is read in the order the rules ask for its choices (CR 602.2, following 601.2), and only then done:
 *
 *   activationWay      which ability, by whom, and whether it may be activated now
 *   activationTargets  its modes and targets
 *   activationCost     what it costs, that the choices made for its costs are ones they accept, how the mana is paid
 *   activate           the three of them, then the payment and the ability on the stack
 *
 * The first three only read the game: the legal-action list and a client's prompts are these, stopped before anything
 * is paid.
 */

/** CR 602.2a: which ability, and whether this player may activate it now. Throws what the engine says otherwise. */
export function activationWay(g: GameState, player: PlayerId, id: ObjectId, index: number, choices: ActivationChoices) {
  const o = obj(g, id);
  // CR 602.2: only an object's controller (or owner, outside the battlefield) can activate its abilities.
  const yours = o.zone === 'battlefield' ? o.controller === player : (o.zone === 'hand' || o.zone === 'graveyard' || o.zone === 'command') && o.owner === player;
  const ability: ActivatedAbility | undefined = activatedAbilities(g, o)[index];
  // "Any player may activate this ability." (CR 602.2)
  if (!yours && !(o.zone === 'battlefield' && ability?.anyPlayer)) throw new RulesError('You can’t activate abilities of that object.');
  if (!ability) throw new RulesError(`${nameOf(g, o)} has no such ability.`);
  // CR 101.2: "your opponents can't … activate abilities of artifacts, creatures, or enchantments"
  if (activationProhibited(g, player, o, false)) throw new RulesError(`You can’t activate ${nameOf(g, o)}’s abilities now.`);
  const { key, copies } = usesOf(g, o, index, ability, activatedAbilities(g, o));
  const limit = perTurnLimit(g, o, ability);
  if (limit && activationsThisTurn(g, o, key) >= limit * copies) throw new RulesError(limit === 1 ? 'That ability can be activated only once each turn.' : `That ability can be activated only ${limit} times each turn.`);
  // Lair of the Hydra: "X can't be 0."
  if (ability.xMin !== undefined && choices.x < ability.xMin) throw new RulesError(`X can't be less than ${ability.xMin}.`);
  const name = nameOf(g, o);
  const sorcerySpeed = g.active === player && (g.step === 'main1' || g.step === 'main2') && g.stack.length === 0;
  // Chatterfang: "Sacrifice X Squirrels" — X is announced as it's activated (CR 107.3a, 602.2b).
  // Kozilek, the Great Distortion: "Discard a card with mana value X" — the X announced (CR 601.2b via 602.2b).
  const cost = ability.cost.other?.some((c) => c.amount === 'X' || asksCardOfX(c)) ? { ...ability.cost, other: ability.cost.other.map((c) => atX(c, choices.x)) } : ability.cost;

  if (cost.loyalty !== undefined) {
    // CR 606.3: main phase, empty stack, and only one loyalty ability per permanent each turn (Teferi, Master of Time: any
    // time you could cast an instant).
    if (!sorcerySpeed && !hasRule(g, o, 'loyalty_instant')) throw new RulesError('Loyalty abilities can only be activated during your main phase with an empty stack.');
    if (!loyaltyAbilityAvailable(g, player, o)) throw new RulesError(`You’ve already activated a loyalty ability of ${name} this turn.`);
    if (loyaltyProhibited(g, player, o)) throw new RulesError(`Loyalty abilities can’t be activated now.`);
    // CR 606.6: a negative loyalty cost needs at least that many loyalty counters ("−X": X of them).
    if ((o.counters.loyalty ?? 0) + cost.loyalty + (cost.loyaltyX ?? 0) * choices.x < 0) throw new RulesError(`${name} doesn’t have enough loyalty.`);
  }
  // CR 602.5d: "Activate only as a sorcery." (Forge Anew: equip any time you could cast an instant during your turn.)
  if (ability.timing === 'sorcery' && !sorcerySpeed && !equipAtInstantSpeed(g, player, ability)) throw new RulesError(`That ability can only be activated as a sorcery.`);
  if (choices.costs.freeEquip && !freeEquipAvailable(g, player, ability)) throw new RulesError('Only the first equip ability you activate each turn can be free.');
  // "Activate only if this Class is level 1" (CR 716.2a) and other conditions on activating.
  if (ability.activateIf && !evalCondition(ability.activateIf, { g, controller: player, source: o, events: [], targets: [], x: 0, memo: {} })) {
    throw new RulesError('That ability can’t be activated now.');
  }
  if (ability.oncePerTurn && activationsThisTurn(g, o, key) >= copies) throw new RulesError('That ability can be activated only once each turn.');
  if (ability.oncePerGame && o.activatedOnce?.[key]) throw new RulesError('That ability can be activated only once.');
  if (cost.tap) {
    // CR 118.3 / CR 302.6
    if (o.tapped) throw new RulesError(`${name} is already tapped.`);
    if (!canActivateTapAbilities(g, o)) throw new RulesError(`${name} hasn’t been under your control since your turn began.`);
  }
  if (cost.untap && !o.tapped) throw new RulesError(`${name} is already untapped.`);
  // CR 302.6: the untap symbol too.
  if (cost.untap && !canActivateTapAbilities(g, o)) throw new RulesError(`${name} hasn’t been under your control since your turn began.`);
  return { o, ability, name, cost, key };
}

/** CR 602.2b (following CR 601.2b–d): the ability's modes and targets, as chosen. */
export function activationTargets(g: GameState, player: PlayerId, way: ReturnType<typeof activationWay>, choices: ActivationChoices) {
  const { o, ability } = way;
  // CR 602.2b (following CR 601.2b–c): modes and targets.
  const program = flatten([ability], choices.modes);
  const targets = targetingAs(true, () => chooseTargets(g, player, program.specs, choices.targets, o, choices.x));
  const division = divisionFor(program.effects, targets, choices.x, choices.divide, (a) => amountOf({ g, controller: player, source: o, events: [], targets, x: choices.x, memo: {} }, a as Amount));
  const source = { id: o.id, zcc: o.zcc };
  // "Choose one that hasn't been chosen this turn —" (Kargan Intimidator).
  checkModes(g, source, ability, choices.modes);
  return { program, targets, division, source };
}

/** CR 602.2b (following CR 601.2f–h): the cost's parts as chosen, the mana left to pay and how it will be paid. */
export function activationCost(g: GameState, player: PlayerId, way: ReturnType<typeof activationWay>, chosen: ReturnType<typeof activationTargets>, choices: ActivationChoices) {
  const { o, ability, cost } = way;
  const { targets } = chosen;
  const id = o.id;
  // For the legal-action list: what the cost's parts take, by default (with X as given: "Sacrifice X Squirrels");
  // {0} for the first equip of the turn where that is allowed.
  if (choices.autoCosts) {
    const picked = defaultCostChoices(g, player, o, cost.other ?? [], targets.flat().flatMap((t) => (t.kind === 'object' ? [t.id] : [])));
    if (!picked) {
      // What the part that can't be paid says ("You don't have 3 energy.").
      checkOtherCosts(g, player, o, cost, {});
      throw new RulesError('That cost can’t be paid now.');
    }
    choices = { ...choices, costs: freeEquipAvailable(g, player, ability) ? { ...picked, freeEquip: true } : picked };
  }
  // CR 602.2b (following CR 601.2f–h): the non-mana costs, then the mana.
  // (A discard at random is picked as the cost is paid; here, that there are cards for it.)
  checkOtherCosts(g, player, o, cost, choices.costs);
  const mana = parseManaCost(choices.costs.freeEquip ? '' : (cost.mana ?? ''));
  applyPowerUp(g, o, ability, mana, player, targets);
  if (!Number.isInteger(choices.x) || choices.x < 0) throw new RulesError('X must be a whole number, 0 or more.');
  if (mana.unsupported.length) throw new RulesError(`Paying ${mana.unsupported.map((s) => `{${s}}`).join('')} isn’t supported yet.`);
  // Permanents the cost itself taps or sacrifices can't also be tapped for mana.
  // (A permanent the cost sacrifices, returns or exiles can be tapped for mana first, CR 601.2g–h: Heart Warden's {G} pays for
  // its own "{2}, Sacrifice this creature" — unless its mana ability would use it up, like a Treasure's.)
  const leaving = [...(cost.other?.some((c) => c.type === 'sacrifice_self' || c.type === 'return_self' || c.type === 'exile_self_battlefield') ? [id] : []), ...(choices.costs.sacrifice ?? [])];
  const usesItself = [...(cost.tap ? [id] : []), ...leaving.filter((x) => manaUsesItUp(g, x)), ...(choices.costs.crew ?? [])];
  // For the legal-action list: where mana alone can't pay, as much waterbending as it takes (CR 701.67a).
  if (choices.autoCosts && cost.mana && !choices.costs.freeEquip && cost.waterbend && !planAutoTap(g, player, mana, choices.x, usesItself, { kind: 'ability', source: o })) {
    const tappable = g.zones.battlefield.filter((x) => {
      const t = g.objects[x]!;
      return t.controller === player && !t.tapped && !usesItself.includes(x) && (hasType(g, t, 'Artifact') || hasType(g, t, 'Creature'));
    });
    for (let k = 1; k <= Math.min(cost.waterbend, mana.generic, tappable.length); k++) {
      const pick = tappable.slice(0, k);
      if (!planAutoTap(g, player, { ...mana, generic: mana.generic - k }, choices.x, [...usesItself, ...pick], { kind: 'ability', source: o })) continue;
      choices = { ...choices, costs: { ...choices.costs, waterbend: pick } };
      break;
    }
  }
  // CR 701.67a: waterbend — untapped artifacts and creatures tapped for some of the generic mana.
  const bent = choices.costs.waterbend ?? [];
  if (bent.length) {
    if (!cost.waterbend) throw new RulesError('That cost has no waterbend part.');
    if (bent.length > Math.min(cost.waterbend, mana.generic) || new Set(bent).size !== bent.length) throw new RulesError(`Tap at most ${cost.waterbend} artifacts and creatures to waterbend.`);
    for (const b of bent) {
      const t = g.objects[b];
      if (!t || t.zone !== 'battlefield' || t.controller !== player || t.tapped || usesItself.includes(b) || !(hasType(g, t, 'Artifact') || hasType(g, t, 'Creature'))) throw new RulesError('Waterbend by tapping untapped artifacts and creatures you control.');
    }
    mana.generic -= bent.length;
    usesItself.push(...bent);
  }
  // CR 107.4f: Phyrexian symbols — mana of that color or 2 life each (CR 119.4: with the other life it costs).
  const phyrexianLife = settlePhyrexian(g, player, mana, choices.costs.phyrexian, choices.x, Boolean(choices.autoTap), usesItself, { kind: 'ability', source: o });
  if (phyrexianLife) {
    const other = (cost.other ?? []).filter((c) => c.type === 'pay_life').reduce((n, c) => n + lifeCost(g, player, o, c), 0);
    if (phyrexianLife + other > g.players[player]!.life) throw new RulesError(`You don’t have ${phyrexianLife + other} life to pay.`);
    if (playerRule(g, player, 'life_cant_change')) throw new RulesError('Your life total can’t change.');
  }
  // Crypt Rats: "Spend only black mana on X."
  if (ability.xColor && mana.x) {
    mana.specific[ability.xColor] = (mana.specific[ability.xColor] ?? 0) + mana.x * choices.x;
    mana.x = 0;
  }
  // CR 602.2b (601.2g): the mana abilities to activate for what the pool doesn't cover.
  const paysMana = Boolean(cost.mana) && !choices.costs.freeEquip;
  const purpose = { kind: 'ability' as const, source: o };
  const payment = paysMana && choices.autoTap ? planManaOnly(g, player, mana, choices.x, usesItself, purpose) : [];
  if (!payment) throw new RulesError('You don’t have enough untapped mana sources.');
  if (paysMana && !choices.autoTap && !canPayMana(g, player, mana, choices.x, purpose)) throw new RulesError('Not enough mana to activate that.');
  return { mana, bent, phyrexianLife, payment, paysMana, costs: choices.costs };
}

function activate(g: GameState, player: PlayerId, id: ObjectId, index: number, choices: ActivationChoices, events: GameEvent[]): void {
  const { way, chosen, costed } = withStableChars(g, () => {
    const way = activationWay(g, player, id, index, choices);
    const chosen = activationTargets(g, player, way, choices);
    return { way, chosen, costed: activationCost(g, player, way, chosen, choices) };
  });
  const { o, ability, name, cost, key } = way;
  const { program, targets, division, source } = chosen;
  const { mana, bent, phyrexianLife, payment, paysMana } = costed;
  // CR 701.9b: cards discarded at random are picked now, as the cost is paid.
  choices = { ...choices, costs: withRandomDiscards(g, player, o, cost, choices.costs) };
  recordModes(g, source, ability, choices.modes);
  if (isEquipAbility(ability)) (g.turnLog.equipped ??= []).push(player);
  runPayment(g, player, payment, events);
  const spent = paysMana ? payMana(g, player, mana, choices.x, { kind: 'ability', source: o }) : null;
  if (paysMana && !spent) throw new RulesError('Not enough mana to activate that.');
  if (phyrexianLife) {
    const ps = g.players[player]!;
    const lost = lifeLoss(g, player, phyrexianLife);
    ps.life -= lost;
    events.push({ type: 'life', player, delta: -lost, life: ps.life });
  }
  if (cost.tap) setTapped(g, id, true, events);
  if (cost.untap) setTapped(g, id, false, events);
  for (const b of bent) setTapped(g, b, true, events);
  if (cost.loyalty !== undefined) {
    // CR 606.4: the cost is putting on or removing loyalty counters.
    // CR 614.1a: a positive cost puts counters on it (Vorinclex, Lae'zel — not "an effect would put", Doubling Season).
    const paid = cost.loyalty + (cost.loyaltyX ?? 0) * choices.x;
    const delta = paid > 0 ? replaceQuantity(g, 'counters', paid, { player, object: o, counter: 'loyalty', cost: true }) : paid;
    o.counters.loyalty = (o.counters.loyalty ?? 0) + delta;
    noteLoyaltyActivation(g, o);
    events.push({ type: 'counters', object: id, counter: 'loyalty', delta, by: player });
  }
  if (ability.oncePerTurn || ability.maxPerTurn || ability.boast) (o.activations ??= {})[key] = { turn: g.turn, n: activationsThisTurn(g, o, key) + 1 };
  if (ability.oncePerGame) (o.activatedOnce ??= {})[key] = true;
  // Dragon Whelp: "If this ability has been activated four or more times this turn, …" — counted as it's activated.
  if (JSON.stringify(ability.effects ?? []).includes('"activated_times"')) {
    const key = `${o.id}:${o.zcc}:${ability.text}`;
    const counts = (g.turnLog.abilityActivations ??= {});
    counts[key] = (counts[key] ?? 0) + 1;
  }
  const notes = spent && program?.effects.some((e) => e.type === 'note_mana') ? { manaTypes: MANA_COLORS.filter((c) => spent[c] > 0) } : null;
  const lki = notes ? { ...costLKI(g, player, o, cost, choices.costs), ...notes } : costLKI(g, player, o, cost, choices.costs);
  payOtherCosts(g, player, o, cost, events, choices.costs);

  // CR 602.2: the ability goes on the stack.
  g.stack.push({
    kind: 'ability',
    id: `a${g.nextId++}`,
    source,
    sourceName: name,
    controller: player,
    text: ability.text,
    program,
    targets,
    x: choices.x,
    ...(lki ? { costLKI: lki } : {}),
    ...(division ? { division } : {}),
  });
  events.push({ type: 'ability_activated', player, source: id, text: ability.text, entry: g.stack[g.stack.length - 1]!.kind === 'ability' ? (g.stack[g.stack.length - 1] as { id: string }).id : '', ...(cost.loyalty !== undefined ? { loyalty: true as const } : {}) });
  // Valiant Rescuer: "Whenever you cycle another card for the first time each turn" — the cards cycled, in order (CR 702.29).
  if (/^[a-z -]*cycling\b/.test((ability.text ?? '').toLowerCase())) (g.turnLog.cycled ??= []).push({ player, source: id, entry: (g.stack[g.stack.length - 1] as { id?: string }).id ?? '' });
  announceTargets(g.stack[g.stack.length - 1]!, events, g);
  // CR 117.3c: the activating player receives priority afterward.
  givePriority(g, player);
}

// ---------------------------------------------------------------------------
// Activated abilities the compiler couldn't parse (resolved by hand)
// ---------------------------------------------------------------------------

const LOYALTY_COST = /^([+−-]?)(\d+|X)$/;

function activateManual(
  g: GameState,
  player: PlayerId,
  id: ObjectId,
  lineIndex: number,
  wantsAutoTap: boolean,
  events: GameEvent[],
): void {
  const o = obj(g, id);
  // CR 602.2: only an object's controller can activate its abilities.
  if (o.zone !== 'battlefield' || o.controller !== player) throw new RulesError('You don’t control that permanent.');
  const face = faceOf(g, o);
  const line = face.unparsed[lineIndex];
  const colon = line?.indexOf(': ') ?? -1;
  if (!line || colon < 0) throw new RulesError('That line isn’t an activated ability.');
  const costText = line.slice(0, colon).trim();
  const effectText = line.slice(colon + 2);
  const sorcerySpeed = () => g.active === player && (g.step === 'main1' || g.step === 'main2') && g.stack.length === 0;

  const loyalty = LOYALTY_COST.exec(costText);
  if (loyalty && face.types.includes('Planeswalker')) {
    // CR 606.3: main phase, empty stack, once per turn per permanent.
    if (!sorcerySpeed()) throw new RulesError('Loyalty abilities can only be activated during your main phase with an empty stack.');
    if (!loyaltyAbilityAvailable(g, player, o)) throw new RulesError(`You’ve already activated a loyalty ability of ${face.name} this turn.`);
    if (loyaltyProhibited(g, player, o)) throw new RulesError(`Loyalty abilities can’t be activated now.`);
    if (loyalty[2] === 'X') throw new RulesError('X loyalty costs aren’t supported yet; adjust counters manually.');
    const delta = (loyalty[1] === '−' || loyalty[1] === '-' ? -1 : 1) * Number(loyalty[2]);
    const current = o.counters.loyalty ?? 0;
    // CR 606.6: a negative loyalty cost needs at least that many loyalty counters.
    if (current + delta < 0) throw new RulesError(`${face.name} doesn’t have enough loyalty.`);
    // CR 606.4: the cost is adding or removing loyalty counters.
    const added = delta > 0 ? replaceQuantity(g, 'counters', delta, { player, object: o, counter: 'loyalty', cost: true }) : delta;
    o.counters.loyalty = current + added;
    noteLoyaltyActivation(g, o);
    events.push({ type: 'counters', object: id, counter: 'loyalty', delta: added, by: player });
  } else {
    // CR 602.5d: "Activate only as a sorcery" follows sorcery timing.
    if (/Activate only as a sorcery/i.test(effectText) && !sorcerySpeed()) {
      throw new RulesError('That ability can only be activated as a sorcery.');
    }
    let tap = false;
    let mana = '';
    for (const part of costText.split(/,\s*/)) {
      if (part === '{T}') tap = true;
      else if (/^(\{[^}]+\})+$/.test(part)) mana += part;
      // Other costs (sacrifice, discard, life…) are paid by the player with manual moves.
    }
    if (tap) {
      if (o.tapped) throw new RulesError(`${face.name} is already tapped.`);
      if (!canActivateTapAbilities(g, o)) throw new RulesError(`${face.name} hasn’t been under your control since your turn began.`);
    }
    if (mana) {
      const cost = parseManaCost(mana);
      if (wantsAutoTap) autoTap(g, player, cost, 0, events, [], { kind: 'ability', source: o });
      if (!payMana(g, player, cost, 0, { kind: 'ability', source: o })) throw new RulesError('Not enough mana to activate that.');
    }
    if (tap) setTapped(g, id, true, events);
  }

  // CR 602.2: the ability goes on the stack.
  g.stack.push({
    kind: 'ability',
    id: `a${g.nextId++}`,
    source: { id, zcc: o.zcc },
    sourceName: face.name,
    controller: player,
    text: line,
    manual: true,
    targets: [],
    x: 0,
  });
  events.push({ type: 'ability_activated', player, source: id, text: line, entry: (g.stack[g.stack.length - 1] as { id: string }).id, ...(LOYALTY_COST.test(line.split(':')[0]!.trim()) ? { loyalty: true as const } : {}) });
  // CR 117.3c: the activating player receives priority afterward.
  givePriority(g, player);
}

// ---------------------------------------------------------------------------
// Manual moves: the escape hatch for anything the engine can't run yet.
// Not rules actions — every one is logged so all players can see it.
// ---------------------------------------------------------------------------

function manual(g: GameState, player: PlayerId, op: ManualOp, events: GameEvent[]): void {
  const resolving = g.pending?.kind === 'manual_resolution' && g.pending.player === player;
  if (!resolving) {
    if (g.pending) throw new RulesError(`Waiting for ${g.players[g.pending.player]!.name} to choose.`);
    if (g.priority !== player) throw new RulesError('You need priority (or a spell resolving) to make manual moves.');
  }
  switch (op.kind) {
    case 'move': {
      const o = obj(g, op.object);
      if (op.to === 'stack') throw new RulesError('Cast spells instead of moving them to the stack.');
      if (o.zone === 'stack') throw new RulesError('Resolve or counter spells instead of moving them off the stack.');
      moveObject(g, op.object, op.to, events, op.position ? { position: op.position } : {});
      break;
    }
    case 'life': {
      const target = g.players[op.target];
      if (!target || target.lost) throw new RulesError('No such player.');
      target.life += op.delta;
      events.push({ type: 'life', player: op.target, delta: op.delta, life: target.life });
      break;
    }
    case 'tap':
      setTapped(g, op.object, op.tapped, events);
      break;
    case 'counters': {
      const o = obj(g, op.object);
      const next = (o.counters[op.counter] ?? 0) + op.delta;
      if (next < 0) throw new RulesError(`There aren’t that many ${op.counter} counters.`);
      o.counters[op.counter] = next;
      events.push({ type: 'counters', object: op.object, counter: op.counter, delta: op.delta });
      break;
    }
    case 'size': {
      const o = obj(g, op.object);
      if (o.zone !== 'battlefield') throw new RulesError('Only a permanent on the battlefield has a size to set.');
      if (![op.power, op.toughness].every((n) => Number.isInteger(n) && n >= 0 && n <= 9999)) throw new RulesError('Power and toughness are whole numbers.');
      o.handPT = { power: op.power, toughness: op.toughness };
      delete o.unsized;
      break;
    }
    case 'draw':
      for (let i = 0; i < op.count; i++) drawCard(g, player, events);
      break;
  }
  events.push({ type: 'manual', player, op });
  if (!resolving) givePriority(g, player);
}


import { isRingBearer } from './ring.js';
import type { AttackTaxNode, DamageFilter, ObjectFilter } from '@mtg/schema';
import { abilitiesOf, canUseTapAbilities, chars, hasKeyword, hasProtectionFrom, hasRule, hasType, matchesFilter, objectAbilities, power, staticConditionHolds, toughness, staticsOf, withStableChars } from './characteristics.js';
import { fitsDamage, type DamageAbout } from './damage-filter.js';
import { attacksBy } from './history.js';
import { payDuringResolution } from './payment.js';
import { planAutoTap } from './autotap.js';
import { parseManaCost } from './mana.js';
import {
  RulesError,
  type AttackTarget,
  type CombatState,
  type DamageAssignment,
  type DamageChoice,
  type DamageRecipient,
  type GameEvent,
  type GameObject,
  type GameState,
  type ObjectId,
  type PendingChoice,
  type PlayerId,
} from './types.js';
import { replaced, type Damage } from './instead.js';
import { DAMAGE_RULES, dealtTogether, leastDamage } from './instead-damage.js';
import { damageFloor, playerRule } from './player-rules.js';
import { applyLifeGain, counterBlocked, lifeLoss, putPlayerCounters } from './quantities.js';
import { amountOf } from './resolve.js';
import { abilitySources, faceOf, livePlayers, nameOf, nextPlayer, setTapped } from './zones.js';

// ---------------------------------------------------------------------------
// Who and what is in combat
// ---------------------------------------------------------------------------

export function newCombat(): CombatState {
  return { attackers: {}, blockers: {}, attackersDeclared: false, toDeclareBlockers: [], firstStrikers: null, damageStep: null };
}

/**
 * CR 506.2: in a two-player game the nonactive player defends. CR 903.2 / CR 802.2: multiplayer
 * games here use free-for-all with the attack multiple players option, so every opponent defends.
 */
export function defendingPlayers(g: GameState): PlayerId[] {
  const out: PlayerId[] = [];
  // APNAP order (CR 101.4): the players after the active player, in turn order.
  for (let p = nextPlayer(g, g.active); p !== g.active; p = nextPlayer(g, p)) out.push(p);
  return out.filter((p) => livePlayers(g).includes(p));
}

/** CR 506.4: a creature that left the battlefield (or changed zones) is no longer in combat. */
function stillThere(g: GameState, id: ObjectId, zcc: number): GameObject | null {
  const o = g.objects[id];
  return o && o.zone === 'battlefield' && o.zcc === zcc && hasType(g, o, 'Creature') ? o : null;
}

export function attackingCreatures(g: GameState): GameObject[] {
  if (!g.combat) return [];
  return Object.entries(g.combat.attackers)
    .map(([id, a]) => stillThere(g, id, a.zcc))
    .filter((o): o is GameObject => o !== null);
}

export function blockingCreatures(g: GameState): GameObject[] {
  if (!g.combat) return [];
  return Object.entries(g.combat.blockers)
    .map(([id, b]) => stillThere(g, id, b.zcc))
    .filter((o): o is GameObject => o !== null);
}

/** The player an attack is aimed at: the player, or the planeswalker's controller. */
function defenderOf(g: GameState, target: AttackTarget): PlayerId | null {
  if (target.kind === 'player') return target.player;
  const pw = g.objects[target.object];
  return pw && pw.zone === 'battlefield' ? pw.controller : null;
}

// ---------------------------------------------------------------------------
// Declare attackers (CR 508)
// ---------------------------------------------------------------------------

function canAttack(g: GameState, o: GameObject): boolean {
  return (
    o.zone === 'battlefield' &&
    o.controller === g.active &&
    hasType(g, o, 'Creature') &&
    // CR 508.1a: untapped, not a battle, and haste or under control since the turn began.
    !o.tapped &&
    !hasType(g, o, 'Battle') &&
    canUseTapAbilities(g, o) &&
    // CR 702.3b: a creature with defender can't attack (unless an effect says it can anyway).
    (!hasKeyword(g, o, 'defender') || hasRule(g, o, 'can_attack_with_defender')) &&
    !hasRule(g, o, 'cant_attack')
  );
}

export function attackTargets(g: GameState): AttackTarget[] {
  const defenders = defendingPlayers(g);
  const targets: AttackTarget[] = defenders.map((player) => ({ kind: 'player', player }));
  for (const id of g.zones.battlefield) {
    const o = g.objects[id]!;
    if (defenders.includes(o.controller) && hasType(g, o, 'Planeswalker')) targets.push({ kind: 'planeswalker', object: id });
  }
  return targets;
}

/** Called as the declare attackers step begins. */
export function promptAttackers(g: GameState): boolean {
  const asked = withStableChars(g, () => attackersToAsk(g));
  g.pending = asked ?? g.pending;
  if (!asked) g.combat!.attackersDeclared = true;
  return Boolean(asked);
}

function attackersToAsk(g: GameState): Extract<PendingChoice, { kind: 'declare_attackers' }> | null {
  const attackers = g.zones.battlefield.filter((id) => canAttack(g, g.objects[id]!));
  if (attackers.length === 0) return null;
  const exertable = attackers.filter((id) => canExert(g, g.objects[id]!));
  // CR 702.154a: enlist — tap a non-attacking creature that could attack (haste or here since the turn began).
  const enlisters = attackers.filter((id) => chars(g, g.objects[id]!).keywords.some((k) => k.id === 'enlist'));
  const enlistable = enlisters.length ? enlistCandidates(g) : [];
  return {
    kind: 'declare_attackers',
    player: g.active,
    attackers,
    targets: attackTargets(g),
    ...(exertable.length ? { exertable } : {}),
    ...(enlisters.length && enlistable.length ? { enlisters, enlistable } : {}),
  };
}

/** CR 702.154a: untapped creatures the active player controls that could be tapped to enlist. */
function enlistCandidates(g: GameState): ObjectId[] {
  return g.zones.battlefield.filter((id) => {
    const o = g.objects[id]!;
    return o.controller === g.active && !o.tapped && hasType(g, o, 'Creature') && canUseTapAbilities(g, o);
  });
}

/** CR 701.43d: "You may exert this creature as it attacks" (with or without a linked "When you do" trigger). */
export function canExert(g: GameState, o: GameObject): boolean {
  return abilitiesOf(g, o).some(
    (a) =>
      // Combat Celebrant: "If this creature hasn't been exerted this turn, …"
      ((a.kind === 'static' && a.effect.type === 'exert_option' && !(a.effect.notExertedThisTurn && o.exertedTurn === g.turn)) ||
        (a.kind === 'triggered' && a.trigger.type === 'exerted' && Boolean(a.trigger.option) && !(a.trigger.notExertedThisTurn && o.exertedTurn === g.turn))),
  );
}

/** CR 508.1c: restrictions on what a creature may attack ("can't attack unless defending player controls an Island"). */
/** CR 510.1a: the combat damage a creature assigns — its power, or its toughness (Doran, the Siege Tower). */
function combatDamageOf(g: GameState, o: GameObject): number {
  // Ophidian: "this creature assigns no combat damage this turn".
  if (hasRule(g, o, 'assigns_no_combat_damage')) return 0;
  return hasRule(g, o, 'damage_by_toughness') ? toughness(g, o) : power(g, o);
}

/** CR 701.15: the players who goaded it — by a goad effect, or a static "is goaded" (Shiny Impetus: its controller). */
export function goaders(g: GameState, o: GameObject): PlayerId[] {
  const out = [...(o.goadedBy ?? [])];
  for (const r of chars(g, o).combat) {
    const by = r.goaded && r.from ? g.objects[r.from]?.controller : undefined;
    if (by && !out.includes(by)) out.push(by);
  }
  return out;
}

/** CR 508.1d / 701.15b: it attacks each combat if able (or is goaded). */
export function mustAttack(g: GameState, o: GameObject): boolean {
  return hasRule(g, o, 'attacks_each_combat') || goaders(g, o).length > 0 || o.attacksPlayer?.turn === g.turn;
}

export function attackRestriction(g: GameState, o: GameObject, target: AttackTarget): string | null {
  // CR 701.15b: a goaded creature attacks a player other than one who goaded it, if able.
  const goadedBy = goaders(g, o);
  if (goadedBy.length) {
    const defender = defenderOf(g, target);
    if (defender && goadedBy.includes(defender) && attackTargets(g).some((t) => !goadedBy.includes(defenderOf(g, t) ?? '') && !otherRestriction(g, o, t))) {
      return `${nameOf(g, o)} is goaded: it attacks a player other than the one who goaded it, if able.`;
    }
  }
  // CR 702.141a (encore): "attacks that opponent this turn if able".
  const must = o.attacksPlayer?.turn === g.turn ? o.attacksPlayer.player : undefined;
  if (must && defenderOf(g, target) !== must && attackTargets(g).some((t) => defenderOf(g, t) === must && !otherRestriction(g, o, t))) {
    return `${nameOf(g, o)} attacks ${g.players[must]?.name ?? must} this turn if able.`;
  }
  return otherRestriction(g, o, target);
}

function otherRestriction(g: GameState, o: GameObject, target: AttackTarget): string | null {
  // Port Razer: "can't attack a player it has already attacked this turn".
  if (target.kind === 'player' && hasRule(g, o, 'cant_attack_same_player')) {
    if (attacksBy(g, o).some((a) => a.target.kind === 'player' && a.target.player === target.player)) return `${nameOf(g, o)} can’t attack a player it has already attacked this turn.`;
  }
  // Sandwurm Convergence: "Creatures with flying can't attack you or planeswalkers you control." (CR 508.1c)
  for (const [src, a] of staticsOf(g, 'attack_tax')) {
    const e = a.effect as AttackTaxNode;
    if (!e.banned || !staticConditionHolds(g, e, src)) continue;
    const at = target.kind === 'player' ? target.player === src.controller : Boolean(e.planeswalkers) && g.objects[target.object]?.controller === src.controller;
    if (at && (!e.filter || matchesFilter(g, o, e.filter, { controller: src.controller, source: src }))) return `${nameOf(g, o)} can’t attack ${g.players[src.controller]?.name ?? src.controller}${e.planeswalkers ? ' or their planeswalkers' : ''}.`;
  }
  for (const r of chars(g, o).combat) {
    // Promise of Loyalty: "can't attack you or planeswalkers you control" (CR 508.1c).
    if (r.cantAttackPlayer && (target.kind === 'player' ? target.player === r.cantAttackPlayer : g.objects[target.object]?.controller === r.cantAttackPlayer && hasType(g, g.objects[target.object]!, 'Planeswalker'))) return `${nameOf(g, o)} can’t attack ${g.players[r.cantAttackPlayer]?.name ?? r.cantAttackPlayer} or their planeswalkers.`;
  }
  for (const r of chars(g, o).combat) {
    if (!r.attackOnlyIfDefenderControls) continue;
    const defender = defenderOf(g, target);
    const f = r.attackOnlyIfDefenderControls;
    const ok = defender && g.zones.battlefield.some((id) => g.objects[id]!.controller === defender && matchesFilter(g, g.objects[id]!, f, { controller: defender, source: o }));
    if (!ok) return `${nameOf(g, o)} can’t attack unless that player controls a ${[...(f.subtypes ?? []), ...(f.types ?? [])].join(' or ') || 'matching permanent'}.`;
  }
  for (const r of chars(g, o).combat) {
    if (!r.attackNotIfDefenderControls) continue;
    const defender = defenderOf(g, target);
    const f = r.attackNotIfDefenderControls;
    if (defender && g.zones.battlefield.some((id) => g.objects[id]!.controller === defender && matchesFilter(g, g.objects[id]!, f, { controller: defender, source: o }))) return `${nameOf(g, o)} can’t attack while that player controls a ${[...(f.subtypes ?? []), ...(f.types ?? [])].join(' or ') || 'matching permanent'} like that.`;
  }
  return null;
}

const sameTarget = (a: AttackTarget, b: AttackTarget) =>
  a.kind === b.kind && (a.kind === 'player' ? a.player === (b as typeof a).player : a.object === (b as typeof a).object);

/**
 * CR 508.1g: the total cost to attack with these creatures — "Creatures can't attack you unless their controller pays
 * {2} for each creature they control that's attacking you". The mana symbols, concatenated ("" if none).
 */
/** CR 509.1d: the costs to block with these creatures ("can't block unless their controller pays {1} for each of those creatures"). */
export function blockTax(g: GameState, blockers: readonly ObjectId[]): string {
  let out = '';
  const each = [...new Set(blockers)];
  for (const [src, a] of staticsOf(g, 'attack_tax')) {
    const e = a.effect as AttackTaxNode;
    if (!(e.blocks || e.alsoBlocks) || !staticConditionHolds(g, e, src)) continue;
    const cost = taxCost(g, e, src);
    if (cost === null) continue;
    const subject = e.subject ? taxSubject(g, e, src) : undefined;
    for (const b of each) {
      const o = g.objects[b];
      if (subject !== undefined && b !== subject) continue;
      if (o && (!e.filter || matchesFilter(g, o, e.filter, { controller: src.controller, source: src }))) out += cost;
    }
  }
  return out;
}

/** An attack or block tax's cost per creature ({X} counted now), or null when it comes to nothing. */
function taxCost(g: GameState, e: AttackTaxNode, src: GameObject): string | null {
  if (!e.x) return e.cost;
  const n = amountOf({ g, controller: src.controller, source: src, events: [], targets: [], x: 0, memo: {} }, e.x);
  return n > 0 ? `{${n}}` : null;
}

/** The one creature a tax is about: the permanent itself, or the creature it's attached to. */
function taxSubject(g: GameState, e: AttackTaxNode, src: GameObject): ObjectId | undefined {
  if (e.subject === 'self') return src.id;
  const to = src.attachedTo && g.objects[src.attachedTo.id];
  return to && to.zcc === src.attachedTo!.zcc && to.zone === 'battlefield' ? to.id : undefined;
}

export function attackTax(g: GameState, attacks: readonly { attacker: ObjectId; target: AttackTarget }[]): string {
  let out = '';
  for (const [src, a] of staticsOf(g, 'attack_tax')) {
    const e = a.effect as AttackTaxNode;
    if (e.banned || e.blocks || !staticConditionHolds(g, e, src)) continue;
    // Sphere of Safety: {X} each, X counted now.
    const cost = taxCost(g, e, src);
    if (cost === null) continue;
    // Brainwash, Phyrexian Marauder: only that creature, whoever it attacks.
    if (e.subject) {
      const subject = taxSubject(g, e, src);
      if (subject && attacks.some((x) => x.attacker === subject)) out += cost;
      continue;
    }
    for (const { attacker, target } of attacks) {
      const at = target.kind === 'player' ? target.player === src.controller : Boolean(e.planeswalkers) && g.objects[target.object]?.controller === src.controller;
      const o = g.objects[attacker];
      if (!at || !o || (e.filter && !matchesFilter(g, o, e.filter, { controller: src.controller, source: src }))) continue;
      out += cost;
    }
  }
  return out;
}

type Attacks = { attacker: ObjectId; target: AttackTarget }[];

/** What a creature could be declared as attacking, on top of these attackers, at no cost. */
function freeAttacks(g: GameState, o: GameObject, attacks: Attacks): AttackTarget[] {
  if (!canAttack(g, o)) return [];
  const { attackPlayer } = combatLimits(g);
  const open = (t: AttackTarget) => t.kind !== 'player' || attacks.filter((a) => a.target.kind === 'player' && a.target.player === t.player).length < (attackPlayer[t.player] ?? Infinity);
  return attackTargets(g).filter((t) => open(t) && !attackRestriction(g, o, t) && !attackTax(g, [{ attacker: o.id, target: t }]));
}

/** CR 508.1d: a creature that has to attack ("attacks each combat if able", goaded) and isn't among these attackers, if there is one. */
function unmetAttacker(g: GameState, attacks: Attacks): GameObject | null {
  const full = attacks.length >= combatLimits(g).attack;
  for (const id of g.zones.battlefield) {
    const o = g.objects[id]!;
    // A cost to attack is never required, so a creature that would have to pay one isn't required to attack.
    if (attacks.some((a) => a.attacker === id) || !canAttack(g, o) || !mustAttack(g, o) || !freeAttacks(g, o, attacks).length) continue;
    // With a limit reached, the requirement is obeyed as far as possible: no creature without one in its place.
    if (full && attacks.every((a) => mustAttack(g, g.objects[a.attacker]!))) continue;
    // Bonded Construct: "can't attack alone" — required only if another creature could attack with it at no cost.
    if (hasRule(g, o, 'cant_attack_alone') && !attacks.length && !g.zones.battlefield.some((x) => x !== id && freeAttacks(g, g.objects[x]!, attacks).length)) continue;
    return o;
  }
  return null;
}

/** The smallest attack the rules allow: nobody, or those that have to. */
export const fewestAttackers = (g: GameState): Attacks => withStableChars(g, () => smallestAttack(g));

function smallestAttack(g: GameState): Attacks {
  const attacks: Attacks = [];
  for (let o = unmetAttacker(g, attacks); o; o = unmetAttacker(g, attacks)) attacks.push({ attacker: o.id, target: freeAttacks(g, o, attacks)[0]! });
  // One that can't attack alone takes another along.
  if (attacks.length === 1 && hasRule(g, g.objects[attacks[0]!.attacker]!, 'cant_attack_alone')) {
    for (const id of g.zones.battlefield) {
      const [target] = id === attacks[0]!.attacker ? [] : freeAttacks(g, g.objects[id]!, attacks);
      if (!target) continue;
      attacks.push({ attacker: id, target });
      break;
    }
  }
  return attacks;
}

/**
 * Silent Arbiter: "No more than one creature can attack each combat." / "… can block each combat."; Crawlspace: "No more
 * than two creatures can attack you each combat." (CR 506.4 restrictions on how many creatures attack or block)
 */
export function combatLimits(g: GameState): { attack: number; block: number; attackPlayer: Partial<Record<PlayerId, number>> } {
  const out = { attack: Infinity, block: Infinity, attackPlayer: {} as Partial<Record<PlayerId, number>> };
  for (const id of g.zones.battlefield) {
    const o = g.objects[id]!;
    for (const a of objectAbilities(g, o)) {
      if (a.kind !== 'static' || a.effect.type !== 'combat_limit') continue;
      const n = Number(a.effect.amount ?? 1);
      if (a.effect.what === 'block') out.block = Math.min(out.block, n);
      else if (a.effect.you) out.attackPlayer[o.controller] = Math.min(out.attackPlayer[o.controller] ?? Infinity, n);
      else out.attack = Math.min(out.attack, n);
    }
  }
  return out;
}

/** Throws if this isn't an attack the rules allow (CR 508.1a–d). */
function checkAttack(g: GameState, attacks: Attacks, exert: ObjectId[], enlist: { attacker: ObjectId; tap: ObjectId }[]): void {
  // CR 702.154a: each enlisting attacker taps one creature that isn't attacking (an optional cost to attack).
  for (const { attacker, tap } of enlist) {
    const a = g.objects[attacker];
    if (!a || !attacks.some((x) => x.attacker === attacker) || !chars(g, a).keywords.some((k) => k.id === 'enlist')) throw new RulesError('Only an attacking creature with enlist can enlist.');
    if (attacks.some((x) => x.attacker === tap) || !enlistCandidates(g).includes(tap)) throw new RulesError('Enlist taps an untapped creature that isn’t attacking.');
  }
  if (new Set(enlist.map((x) => x.tap)).size !== enlist.length || new Set(enlist.map((x) => x.attacker)).size !== enlist.length) throw new RulesError('Each creature enlists once.');
  // CR 701.43d / 508.1g: exerting is an optional cost to attack, chosen with the attackers.
  for (const id of exert) {
    const o = g.objects[id];
    if (!o || !attacks.some((a) => a.attacker === id)) throw new RulesError('Only an attacking creature can be exerted as it attacks.');
    if (!canExert(g, o)) throw new RulesError(`${nameOf(g, o)} can’t be exerted.`);
  }
  if (new Set(exert).size !== exert.length) throw new RulesError('Each creature can be exerted once as it attacks.');
  const legalTargets = attackTargets(g);
  const seen = new Set<ObjectId>();
  for (const { attacker, target } of attacks) {
    const o = g.objects[attacker];
    if (!o || !canAttack(g, o)) throw new RulesError(`${o ? nameOf(g, o) : attacker} can’t attack.`);
    if (seen.has(attacker)) throw new RulesError(`${nameOf(g, o)} is declared twice.`);
    seen.add(attacker);
    // CR 508.1b / CR 802.3: each attacker attacks a defending player or a planeswalker they control.
    if (!legalTargets.some((t) => sameTarget(t, target))) throw new RulesError(`${nameOf(g, o)} can’t attack that.`);
    const problem = attackRestriction(g, o, target);
    if (problem) throw new RulesError(problem);
  }

  // CR 506.5: "can't attack alone" — not as the only creature declared as an attacker.
  if (attacks.length === 1 && hasRule(g, g.objects[attacks[0]!.attacker]!, 'cant_attack_alone')) {
    throw new RulesError(`${nameOf(g, g.objects[attacks[0]!.attacker]!)} can’t attack alone.`);
  }
  // Silent Arbiter, Crawlspace: how many can attack (CR 506.4).
  const limits = combatLimits(g);
  if (attacks.length > limits.attack) throw new RulesError(`No more than ${limits.attack === 1 ? 'one creature' : `${limits.attack} creatures`} can attack each combat.`);
  const atPlayer = (p: PlayerId) => attacks.filter((a) => a.target.kind === 'player' && a.target.player === p).length;
  for (const [p, n] of Object.entries(limits.attackPlayer)) {
    if (atPlayer(p) > n!) throw new RulesError(`No more than ${n === 1 ? 'one creature' : `${n} creatures`} can attack ${g.players[p]?.name ?? p} each combat.`);
  }
  const missing = unmetAttacker(g, attacks);
  if (missing) throw new RulesError(`${nameOf(g, missing)} ${goaders(g, missing).length ? 'is goaded and must attack' : 'attacks each combat'} if able.`);
}

export function declareAttackers(
  g: GameState,
  attacks: { attacker: ObjectId; target: AttackTarget }[],
  events: GameEvent[],
  exert: ObjectId[] = [],
  enlist: { attacker: ObjectId; tap: ObjectId }[] = [],
): void {
  const stayUntapped = withStableChars(g, () => {
    checkAttack(g, attacks, exert, enlist);
    // CR 702.20b: attacking doesn't cause a creature with vigilance to tap.
    return new Set(attacks.filter(({ attacker }) => hasKeyword(g, g.objects[attacker]!, 'vigilance')).map((a) => a.attacker));
  });

  for (const { attacker, target } of attacks) {
    const o = g.objects[attacker]!;
    // CR 508.1f: attacking taps the creature; CR 702.20b: unless it has vigilance.
    if (!stayUntapped.has(attacker)) setTapped(g, attacker, true, events);
    // CR 508.1k: it becomes an attacking creature.
    g.combat!.attackers[attacker] = { zcc: o.zcc, target, blocked: false, blockers: [] };
  }
  // CR 508.1h: the costs to attack are paid (mana abilities may be activated, CR 508.1i).
  const tax = attackTax(g, attacks);
  if (tax) {
    try {
      payDuringResolution(g, g.active, tax, events);
    } catch {
      throw new RulesError(`Attacking with those creatures costs ${tax}, which can’t be paid.`);
    }
  }
  g.combat!.attackersDeclared = true;
  // CR 508.1: the creatures declared as attackers — the ones that "attacked" this combat, wherever they are now.
  g.combat!.declared = attacks.flatMap(({ attacker }) => (g.objects[attacker] ? [{ id: attacker, zcc: g.objects[attacker]!.zcc }] : []));
  // Pack tactics: "if you attacked with creatures with total power 6 or greater this combat" — as they were declared.
  g.combat!.declaredPower = withStableChars(g, () => attacks.reduce((n, { attacker }) => n + (g.objects[attacker] ? Math.max(0, power(g, g.objects[attacker]!)) : 0), 0));
  // CR 702.154a: "When you do, this creature gets +X/+0 until end of turn, where X is the tapped creature's power."
  for (const { attacker, tap } of enlist) {
    const x = power(g, g.objects[tap]!);
    setTapped(g, tap, true, events);
    const a = g.objects[attacker]!;
    g.triggers.push({
      id: `t${g.nextId++}`,
      controller: g.active,
      source: { id: a.id, zcc: a.zcc },
      sourceName: nameOf(g, a),
      ability: { kind: 'triggered', text: 'Enlist', trigger: { type: 'enlisted' }, effects: [{ type: 'modify', what: { ref: 'self' }, power: x, toughness: 0, until: 'eot' }] },
      info: {},
    });
  }
  // CR 701.43a: an exerted creature won't untap during its controller's next untap step.
  for (const id of exert) {
    g.objects[id]!.exerted = true;
    g.objects[id]!.exertedTurn = g.turn;
    events.push({ type: 'exerted', object: id, player: g.active });
  }
  events.push({ type: 'attacks_declared', attacks });
}

// ---------------------------------------------------------------------------
// Declare blockers (CR 509)
// ---------------------------------------------------------------------------

function canBlockAtAll(g: GameState, o: GameObject, player: PlayerId): boolean {
  // CR 509.1a: untapped creatures the defending player controls, not battles; and not ones that "can't block".
  return (
    o.zone === 'battlefield' &&
    o.controller === player &&
    hasType(g, o, 'Creature') &&
    !o.tapped &&
    !hasType(g, o, 'Battle') &&
    !hasRule(g, o, 'cant_block')
  );
}

function colors(g: GameState, o: GameObject): string[] {
  return chars(g, o).colors;
}

/** Evasion abilities that stop this blocker from blocking this attacker (CR 509.1b). */
export function evasionProblem(g: GameState, blocker: GameObject, attacker: GameObject): string | null {
  const a = (k: string) => hasKeyword(g, attacker, k);
  const b = (k: string) => hasKeyword(g, blocker, k);
  const aName = nameOf(g, attacker);
  if (hasRule(g, attacker, 'cant_be_blocked')) return `${aName} can’t be blocked.`;
  // "Target creature can't block ~ this turn."
  if (blocker.cantBlockThis?.some((x) => x.turn === g.turn && x.attacker.id === attacker.id && x.attacker.zcc === attacker.zcc)) return `${nameOf(g, blocker)} can’t block ${aName} this turn.`;
  // CR 702.16f: an attacker with protection can't be blocked by creatures with that quality.
  if (hasProtectionFrom(g, attacker, blocker)) return `${aName} has protection from it.`;
  // CR 702.9b / CR 702.17b: flying can be blocked only by flying or reach.
  if (a('flying') && !b('flying') && !b('reach')) return `${aName} has flying.`;
  // CR 702.36b: fear — only artifact and/or black creatures.
  if (a('fear') && !hasType(g, blocker, 'Artifact') && !colors(g, blocker).includes('B')) return `${aName} has fear.`;
  // CR 702.13b: intimidate — only artifact creatures and/or creatures sharing a color.
  if (a('intimidate') && !hasType(g, blocker, 'Artifact') && !colors(g, blocker).some((c) => colors(g, attacker).includes(c))) {
    return `${aName} has intimidate.`;
  }
  // CR 702.28b: shadow blocks and is blocked only by shadow.
  // Heartwood Dryad: "can block creatures with shadow as though it had shadow."
  const asShadow = a('shadow') && chars(g, blocker).combat.some((r) => r.blocksShadow);
  if (a('shadow') !== b('shadow') && !asShadow) return a('shadow') ? `${aName} has shadow.` : `${nameOf(g, blocker)} has shadow.`;
  // CR 702.31b: horsemanship can be blocked only by horsemanship.
  if (a('horsemanship') && !b('horsemanship')) return `${aName} has horsemanship.`;
  // CR 701.54c: "Your Ring-bearer … can't be blocked by creatures with greater power."
  if (isRingBearer(attacker) && power(g, blocker) > power(g, attacker)) return `${aName} is a Ring-bearer.`;
  // CR 702.118b: skulk can't be blocked by creatures with greater power.
  if (a('skulk') && power(g, blocker) > power(g, attacker)) return `${aName} has skulk.`;
  // CR 702.14c: landwalk — unblockable while the defending player controls such a land.
  // Great Wall: "Creatures with plainswalk can be blocked as though they didn't have plainswalk."
  const ignored = new Set(abilitySources(g).flatMap((id) => (g.objects[id]!.zone === 'battlefield' ? objectAbilities(g, g.objects[id]!) : []).flatMap((x) => (x.kind === 'static' && x.effect.type === 'ignore_landwalk' ? [String(x.effect.walk)] : []))));
  for (const kw of chars(g, attacker).keywords) {
    if (kw.id !== 'landwalk' || !kw.text || ignored.has(kw.text) || ignored.has('all')) continue;
    const words = kw.text.split(' ');
    const defenderLands = g.zones.battlefield
      .map((id) => g.objects[id]!)
      .filter((o) => o.controller === blocker.controller && hasType(g, o, 'Land'));
    const matches = defenderLands.some((land) => {
      const face = faceOf(g, land);
      const traits = [...face.types, ...face.subtypes, ...face.supertypes].map((t) => t.toLowerCase());
      return words.every((w) => {
        if (w === 'land') return true;
        if (w.startsWith('non')) return !traits.includes(w.slice(3));
        return traits.includes(w);
      });
    });
    if (matches) return `${aName} has ${kw.text}walk.`;
  }
  // Scrapdiver Serpent: "can't be blocked as long as defending player controls an artifact".
  for (const r of chars(g, attacker).combat) {
    const f = r.unblockableIfDefenderControls as ObjectFilter | undefined;
    if (f && g.zones.battlefield.some((id) => g.objects[id]!.controller === blocker.controller && matchesFilter(g, g.objects[id]!, f, { controller: blocker.controller, source: attacker }))) return `${aName} can’t be blocked while you control that.`;
  }
  // CR 509.1b: restrictions from continuous effects — on the attacker, then on the blocker.
  for (const r of chars(g, attacker).combat) {
    // "can't be blocked by creatures with power less than ~'s power": ~ is the ability's source (Champion of Lambholt).
    // Prehistoric Pet: "creatures with greater power" — than the attacker, whatever gave it the restriction.
    const ctx = { controller: attacker.controller, source: (!r.cantBeBlockedBy?.powerAboveSource && r.from && g.objects[r.from]) || attacker };
    if (r.cantBeBlockedBy && matchesFilter(g, blocker, r.cantBeBlockedBy, ctx)) return `${aName} can’t be blocked by ${nameOf(g, blocker)}.`;
    if (r.blockableOnlyBy && !matchesFilter(g, blocker, r.blockableOnlyBy, ctx)) return `${aName} can’t be blocked by ${nameOf(g, blocker)}.`;
  }
  for (const r of chars(g, blocker).combat) {
    if (r.canBlockOnly && !matchesFilter(g, attacker, r.canBlockOnly, { controller: blocker.controller, source: blocker })) {
      return `${nameOf(g, blocker)} can’t block ${aName}.`;
    }
    // Spectral Grasp: "Enchanted creature can't block creatures you control."
    if (r.cantBlockOf) {
      const src = r.from ? g.objects[r.from] : undefined;
      if (matchesFilter(g, attacker, r.cantBlockOf, { controller: src?.controller ?? blocker.controller, source: src ?? blocker })) return `${nameOf(g, blocker)} can’t block ${aName}.`;
    }
  }
  return null;
}

/** The fewest and most blockers an attacker can have: menace (CR 702.111b) and "can't be blocked except by three or more". */
function blockerLimits(g: GameState, attacker: GameObject): { min: number; max: number } {
  const c = chars(g, attacker);
  let min = c.keywords.some((k) => k.id === 'menace') ? 2 : 1;
  let max = Infinity;
  for (const r of c.combat) {
    if (r.minBlockers) min = Math.max(min, r.minBlockers);
    if (r.maxBlockers) max = Math.min(max, r.maxBlockers);
  }
  return { min, max };
}

/** Called as the declare blockers step begins: queue every attacked player who could block. */
export function startBlockers(g: GameState, events?: GameEvent[]): void {
  const attacked = new Set(
    attackingCreatures(g)
      .map((o) => defenderOf(g, g.combat!.attackers[o.id]!.target))
      .filter((p): p is PlayerId => p !== null),
  );
  // CR 802.4: each defending player, in APNAP order, declares blockers.
  g.combat!.toDeclareBlockers = defendingPlayers(g).filter((p) => attacked.has(p));
  promptNextBlocker(g, events);
}

export function promptNextBlocker(g: GameState, events?: GameEvent[]): void {
  const c = g.combat!;
  while (c.toDeclareBlockers.length) {
    const player = c.toDeclareBlockers[0]!;
    const blockers = withStableChars(g, () => g.zones.battlefield.filter((id) => canBlockAtAll(g, g.objects[id]!, player)));
    const attackers = attackingCreatures(g)
      .filter((o) => defenderOf(g, c.attackers[o.id]!.target) === player)
      .map((o) => o.id);
    if (blockers.length && attackers.length) {
      g.pending = { kind: 'declare_blockers', player, blockers, attackers };
      return;
    }
    c.toDeclareBlockers.shift();
  }
  g.pending = null;
  // CR 509.3g: once blocking is over, "attacks and isn't blocked" can trigger.
  if (events && !c.blockersDone) {
    c.blockersDone = true;
    events.push({ type: 'blockers_done' });
  }
}

/**
 * Why a block declaration isn't legal, or null (CR 509.1a–c): restrictions first, then
 * requirements ("must be blocked if able", "All creatures able to block ~ do so"), which must be
 * obeyed as far as possible without breaking a restriction.
 */
/** CR 509.1a: how many attackers this creature can block. */
function blockLimit(g: GameState, o: GameObject): number {
  return 1 + chars(g, o).combat.reduce((n, r) => n + (r.extraBlocks ?? 0), 0);
}

export const blockDeclarationProblem = (g: GameState, player: PlayerId, blocks: { blocker: ObjectId; attacker: ObjectId }[]): string | null =>
  withStableChars(g, () => blockProblems(g, player, blocks));

function blockProblems(g: GameState, player: PlayerId, blocks: { blocker: ObjectId; attacker: ObjectId }[]): string | null {
  const c = g.combat!;
  const used = new Map<ObjectId, ObjectId[]>();
  const perAttacker = new Map<ObjectId, ObjectId[]>();
  for (const { blocker, attacker } of blocks) {
    const b = g.objects[blocker];
    const a = g.objects[attacker];
    if (!b || !canBlockAtAll(g, b, player)) return `${b ? nameOf(g, b) : blocker} can’t block.`;
    // CR 509.1a: each blocker blocks one attacking creature — more if an effect says it can.
    const already = used.get(blocker) ?? [];
    if (already.includes(attacker)) return `${nameOf(g, b)} is already blocking that creature.`;
    if (already.length >= blockLimit(g, b)) return already.length === 1 ? `${nameOf(g, b)} can only block one creature.` : `${nameOf(g, b)} can’t block that many creatures.`;
    used.set(blocker, [...already, attacker]);
    const state = c.attackers[attacker];
    // CR 802.4a: only creatures attacking you or your planeswalkers.
    if (!a || !state || !stillThere(g, attacker, state.zcc) || defenderOf(g, state.target) !== player) {
      return `${nameOf(g, b)} can only block a creature attacking you or your planeswalkers.`;
    }
    const problem = evasionProblem(g, b, a);
    if (problem) return `${nameOf(g, b)} can’t block ${nameOf(g, a)}: ${problem}`;
    perAttacker.set(attacker, [...(perAttacker.get(attacker) ?? []), blocker]);
  }
  // CR 506.5: "can't block alone" — not as the only creature declared as a blocker.
  if (used.size === 1 && hasRule(g, g.objects[blocks[0]!.blocker]!, 'cant_block_alone')) return `${nameOf(g, g.objects[blocks[0]!.blocker]!)} can’t block alone.`;
  // Silent Arbiter: "No more than one creature can block each combat." — counting blockers other players declared.
  const blockMax = combatLimits(g).block;
  const others = Object.keys(c.blockers).filter((id) => !used.has(id)).length;
  if (used.size + others > blockMax) return `No more than ${blockMax === 1 ? 'one creature' : `${blockMax} creatures`} can block each combat.`;
  for (const [attacker, list] of perAttacker) {
    const a = g.objects[attacker]!;
    const { min, max } = blockerLimits(g, a);
    // CR 702.111b: menace — can't be blocked except by two or more creatures (and the like).
    if (list.length < min) return min === 2 && hasKeyword(g, a, 'menace') ? `${nameOf(g, a)} has menace and needs two or more blockers.` : `${nameOf(g, a)} needs ${min} or more blockers.`;
    if (list.length > max) return `${nameOf(g, a)} can’t be blocked by more than ${max === 1 ? 'one creature' : `${max} creatures`}.`;
  }

  // CR 509.1d: the costs to block, paid as blockers are declared — mana the player can't produce means they can't block so.
  const tax = blockTax(g, [...used.keys()]);
  if (tax && !planAutoTap(g, player, parseManaCost(tax))) return `Blocking with those creatures costs ${tax}, which can’t be paid.`;
  // CR 509.1c: requirements. A creature isn't required to block if that would mean paying a cost (CR 509.1d).
  const attackers = attackingCreatures(g).filter((o) => defenderOf(g, c.attackers[o.id]!.target) === player);
  const potential = g.zones.battlefield.map((id) => g.objects[id]!).filter((o) => canBlockAtAll(g, o, player) && !blockTax(g, [o.id]));
  const able = (b: GameObject, a: GameObject) => !evasionProblem(g, b, a);
  const requirement = (a: GameObject, kind: 'one' | 'all') => chars(g, a).combat.some((r) => r.mustBeBlocked === kind);
  // A requirement that can't be met without breaking "needs N blockers" doesn't apply.
  const reachable = (a: GameObject) => potential.filter((b) => able(b, a)).length >= blockerLimits(g, a).min;
  const lures = attackers.filter((a) => requirement(a, 'all') && reachable(a));
  const blocking = new Map(blocks.map((x) => [x.blocker, x.attacker]));
  for (const b of potential) {
    const target = blocking.get(b.id);
    if (target && lures.some((l) => l.id === target)) continue;
    const lure = lures.find((l) => able(b, l) && (perAttacker.get(l.id)?.length ?? 0) < blockerLimits(g, l).max);
    if (lure) return `${nameOf(g, b)} must block ${nameOf(g, lure)} if able.`;
  }
  // "blocks each combat if able", "blocks ~ this turn if able" (requirements on the blocker).
  const room = (a: GameObject) => (perAttacker.get(a.id)?.length ?? 0) < blockerLimits(g, a).max;
  for (const b of potential) {
    const target = blocking.get(b.id);
    if (target && lures.some((l) => l.id === target)) continue;
    const reqs = (b.mustBlock ?? []).filter((m) => m.turn === g.turn);
    for (const m of reqs) {
      if (!m.attacker) continue;
      const a = attackers.find((x) => x.id === m.attacker!.id && x.zcc === m.attacker!.zcc);
      if (a && target !== a.id && able(b, a) && reachable(a) && room(a)) return `${nameOf(g, b)} must block ${nameOf(g, a)} if able.`;
    }
    if ((hasRule(g, b, 'blocks_each_combat') || reqs.some((m) => !m.attacker)) && !target && attackers.some((a) => able(b, a) && reachable(a) && room(a))) {
      return `${nameOf(g, b)} must block if able.`;
    }
  }
  for (const a of attackers.filter((x) => requirement(x, 'one') && reachable(x))) {
    if (perAttacker.has(a.id)) continue;
    // Blocking it would obey this requirement; a creature already blocking a lure is obeying another one.
    const free = potential.find((b) => able(b, a) && !lures.some((l) => l.id === blocking.get(b.id)));
    if (free) return `${nameOf(g, a)} must be blocked if able.`;
  }
  return null;
}

export function declareBlockers(
  g: GameState,
  player: PlayerId,
  blocks: { blocker: ObjectId; attacker: ObjectId }[],
  events: GameEvent[],
): void {
  const c = g.combat!;
  const problem = blockDeclarationProblem(g, player, blocks);
  if (problem) throw new RulesError(problem);
  // CR 509.1d: the costs to block are paid (mana abilities may be activated).
  const tax = blockTax(g, blocks.map((x) => x.blocker));
  if (tax) {
    try {
      payDuringResolution(g, player, tax, events);
    } catch {
      throw new RulesError(`Blocking with those creatures costs ${tax}, which can’t be paid.`);
    }
  }
  for (const { blocker, attacker } of blocks) {
    // CR 509.1g: it becomes a blocking creature (of each attacker it blocks).
    const zcc = g.objects[blocker]!.zcc;
    const prior = c.blockers[blocker];
    if (prior && prior.zcc === zcc) (prior.alsoBlocking ??= []).push(attacker);
    else c.blockers[blocker] = { zcc, blocking: attacker };
    const state = c.attackers[attacker]!;
    state.blockers.push({ id: blocker, zcc: g.objects[blocker]!.zcc });
    // CR 509.1h: an attacker with blockers becomes blocked.
    state.blocked = true;
  }
  events.push({ type: 'blocks_declared', player, blocks });
  c.toDeclareBlockers.shift();
}

// ---------------------------------------------------------------------------
// Combat damage (CR 510)
// ---------------------------------------------------------------------------

const hasFirstStrike = (g: GameState, o: GameObject) => hasKeyword(g, o, 'first_strike') || hasKeyword(g, o, 'double_strike');

/**
 * Decides which creatures deal damage in this damage step.
 * CR 510.4: if any attacker or blocker has first strike or double strike, only those deal damage
 * in a first step; a second step follows for the rest, plus creatures with double strike.
 */
function dealersThisStep(g: GameState): GameObject[] {
  const c = g.combat!;
  const all = [...attackingCreatures(g), ...blockingCreatures(g)];
  if (c.firstStrikers === null) {
    const first = all.filter((o) => hasFirstStrike(g, o));
    if (first.length) {
      c.firstStrikers = first.map((o) => o.id);
      c.damageStep = 'first';
      return first;
    }
    c.firstStrikers = [];
  }
  c.damageStep = 'regular';
  return all.filter((o) => !c.firstStrikers!.includes(o.id) || hasKeyword(g, o, 'double_strike'));
}

/** Damage that counts as lethal for a blocker, considering damage already marked (CR 702.19b, CR 702.2c). */
function lethalFor(g: GameState, blocker: GameObject, source: GameObject): number {
  if (hasKeyword(g, source, 'deathtouch')) return 1;
  return Math.max(0, toughness(g, blocker) - blocker.damage);
}

function targetRecipient(g: GameState, target: AttackTarget): DamageRecipient | null {
  if (target.kind === 'player') return livePlayers(g).includes(target.player) ? { kind: 'player', player: target.player } : null;
  const pw = g.objects[target.object];
  return pw && pw.zone === 'battlefield' && hasType(g, pw, 'Planeswalker') ? { kind: 'permanent', object: pw.id } : null;
}

interface PlannedDamage {
  source: ObjectId;
  to: DamageRecipient;
  amount: number;
}

/**
 * Called as a combat damage step begins. Works out every creature's damage; if an attacker's
 * controller has a real choice (several blockers, or trample), asks them first.
 */
export function startCombatDamage(g: GameState, events: GameEvent[]): void {
  const { queue, plan } = withStableChars(g, () => {
    const toDivide = damageToAsk(g);
    return { queue: toDivide, plan: toDivide.length ? [] : planDamage(g, dealersForCurrentStep(g), {}) };
  });
  if (queue.length) {
    const [first, ...rest] = queue;
    g.pending = { kind: 'assign_combat_damage', player: first!.player, choices: first!.choices };
    g.combat!.damageQueue = rest;
    g.combat!.assigned = {};
    return;
  }
  dealCombatDamage(g, plan, events);
}

/** The players who have damage to divide, and what. */
function damageToAsk(g: GameState): { player: PlayerId; choices: DamageChoice[] }[] {
  const dealers = dealersThisStep(g);
  const c = g.combat!;
  const choices: DamageChoice[] = [];

  for (const o of dealers) {
    const a = c.attackers[o.id];
    if (!a) continue;
    const amount = combatDamageOf(g, o);
    // CR 510.1a: a creature with 0 or less power assigns no combat damage.
    if (amount <= 0) continue;
    const blockers = a.blockers.map((b) => stillThere(g, b.id, b.zcc)).filter((b): b is GameObject => b !== null);
    const trample = hasKeyword(g, o, 'trample');
    const target = targetRecipient(g, a.target);
    // CR 510.1c: "You may have ~ assign its combat damage as though it weren't blocked."
    const asUnblocked = a.blocked && target && hasRule(g, o, 'assign_as_unblocked') ? target : undefined;
    if (a.blocked && (blockers.length > 1 || (trample && blockers.length > 0) || asUnblocked)) {
      choices.push({
        attacker: o.id,
        power: amount,
        blockers: blockers.map((b) => b.id),
        trampleTarget: trample ? target : null,
        ...(asUnblocked ? { unblockedTarget: asUnblocked } : {}),
        suggested: suggestAssignment(g, o, blockers, trample ? target : null, amount),
      });
    }
  }

  // CR 510.1d: a creature blocking two or more attackers divides its damage among them as its controller chooses.
  const byDefender = new Map<PlayerId, DamageChoice[]>();
  for (const o of dealers) {
    const b = c.blockers[o.id];
    if (!b?.alsoBlocking?.length) continue;
    const amount = combatDamageOf(g, o);
    if (amount <= 0) continue;
    const blocked = blockedAttackers(g, b);
    if (blocked.length < 2) continue;
    const list = byDefender.get(o.controller) ?? [];
    list.push({ attacker: o.id, power: amount, blockers: blocked.map((x) => x.id), trampleTarget: null, suggested: suggestAssignment(g, o, blocked, null, amount) });
    byDefender.set(o.controller, list);
  }
  // CR 510.1 / CR 802.5: the active player announces attackers' damage first, then each defending player in turn order.
  return [
    ...(choices.length ? [{ player: g.active, choices }] : []),
    ...defendingPlayers(g).flatMap((p) => (byDefender.has(p) ? [{ player: p, choices: byDefender.get(p)! }] : [])),
  ];
}

/** The attackers a blocker is blocking that are still in combat. */
function blockedAttackers(g: GameState, b: { blocking: ObjectId; alsoBlocking?: ObjectId[] }): GameObject[] {
  const c = g.combat!;
  return [b.blocking, ...(b.alsoBlocking ?? [])].flatMap((id) => {
    const state = c.attackers[id];
    const o = state ? stillThere(g, id, state.zcc) : null;
    return o ? [o] : [];
  });
}

/** Lethal damage to each blocker in turn, the rest to the last blocker — or past them with trample. */
function suggestAssignment(
  g: GameState,
  attacker: GameObject,
  blockers: GameObject[],
  trampleTarget: DamageRecipient | null,
  amount: number,
): DamageAssignment[] {
  const out: DamageAssignment[] = [];
  let left = amount;
  blockers.forEach((b, i) => {
    const give = trampleTarget || i < blockers.length - 1 ? Math.min(left, lethalFor(g, b, attacker)) : left;
    if (give > 0) out.push({ to: { kind: 'permanent', object: b.id }, amount: give });
    left -= give;
  });
  if (left > 0) {
    if (trampleTarget) out.push({ to: trampleTarget, amount: left });
    else if (out.length) out[out.length - 1]!.amount += left;
  }
  return out;
}

const sameRecipient = (a: DamageRecipient, b: DamageRecipient) =>
  a.kind === b.kind && (a.kind === 'player' ? a.player === (b as typeof a).player : a.object === (b as typeof a).object);

/** Checks the attacking player's choices (CR 510.1e) and then deals damage. */
export function assignCombatDamage(g: GameState, assignments: Record<ObjectId, DamageAssignment[]>, events: GameEvent[]): void {
  const pending = g.pending;
  if (pending?.kind !== 'assign_combat_damage') throw new RulesError('No combat damage to assign.');
  for (const choice of pending.choices) {
    const given = assignments[choice.attacker];
    const attacker = g.objects[choice.attacker]!;
    const name = nameOf(g, attacker);
    if (!given) throw new RulesError(`Assign ${name}’s damage.`);
    const total = given.reduce((n, d) => n + d.amount, 0);
    // CR 510.1a: a creature assigns combat damage equal to its power.
    if (total !== choice.power || given.some((d) => !Number.isInteger(d.amount) || d.amount < 0)) {
      throw new RulesError(`${name} must assign exactly ${choice.power} damage.`);
    }
    // CR 510.1c: all of it to what it's attacking, as though it weren't blocked.
    if (choice.unblockedTarget && given.every((d) => d.amount === 0 || sameRecipient(d.to, choice.unblockedTarget!))) continue;
    const toBlocker = (id: ObjectId) =>
      given.filter((d) => d.to.kind === 'permanent' && d.to.object === id).reduce((n, d) => n + d.amount, 0);
    const pastBlockers = given.filter((d) => !(d.to.kind === 'permanent' && choice.blockers.includes(d.to.object)));
    const target = choice.trampleTarget;
    // CR 510.1c: a blocked creature assigns its damage among its blockers (CR 702.19b: plus, with trample, what it attacks).
    if (pastBlockers.some((d) => d.amount > 0 && !(target && sameRecipient(d.to, target)))) {
      throw new RulesError(`${name} can only assign damage to its blockers${target ? ' or what it’s attacking' : ''}.`);
    }
    if (pastBlockers.some((d) => d.amount > 0)) {
      // CR 702.19b: lethal damage to every blocker before any is assigned past them.
      for (const id of choice.blockers) {
        const b = g.objects[id]!;
        if (toBlocker(id) < lethalFor(g, b, attacker)) {
          throw new RulesError(`${name} must assign lethal damage to ${nameOf(g, b)} before trampling over.`);
        }
      }
    }
  }
  // The next player announces theirs; once everyone has, all of it is dealt at once (CR 510.2).
  const c = g.combat!;
  c.assigned = { ...(c.assigned ?? {}), ...Object.fromEntries(pending.choices.map((x) => [x.attacker, assignments[x.attacker]!])) };
  const next = c.damageQueue?.shift();
  if (next) {
    g.pending = { kind: 'assign_combat_damage', player: next.player, choices: next.choices };
    return;
  }
  g.pending = null;
  const chosen = c.assigned;
  delete c.assigned;
  delete c.damageQueue;
  dealCombatDamage(g, withStableChars(g, () => planDamage(g, dealersForCurrentStep(g), chosen)), events);
}

function dealersForCurrentStep(g: GameState): GameObject[] {
  const c = g.combat!;
  const all = [...attackingCreatures(g), ...blockingCreatures(g)];
  if (c.damageStep === 'first') return all.filter((o) => c.firstStrikers!.includes(o.id));
  return all.filter((o) => !c.firstStrikers!.includes(o.id) || hasKeyword(g, o, 'double_strike'));
}

function planDamage(g: GameState, dealers: GameObject[], chosen: Record<ObjectId, DamageAssignment[]>): PlannedDamage[] {
  const c = g.combat!;
  const plan: PlannedDamage[] = [];
  for (const o of dealers) {
    const amount = combatDamageOf(g, o);
    if (amount <= 0) continue;
    const a = c.attackers[o.id];
    if (a) {
      const picked = chosen[o.id];
      if (picked) {
        for (const d of picked) if (d.amount > 0) plan.push({ source: o.id, to: d.to, amount: d.amount });
        continue;
      }
      const blockers = a.blockers.map((b) => stillThere(g, b.id, b.zcc)).filter((b): b is GameObject => b !== null);
      const target = targetRecipient(g, a.target);
      if (!a.blocked) {
        // CR 510.1b: an unblocked creature damages what it's attacking.
        if (target) plan.push({ source: o.id, to: target, amount });
      } else if (blockers.length === 1) {
        // CR 510.1c: one blocker takes all of it.
        plan.push({ source: o.id, to: { kind: 'permanent', object: blockers[0]!.id }, amount });
      } else if (blockers.length === 0 && hasKeyword(g, o, 'trample') && target) {
        // CR 702.19d: a blocked trampler with no blockers left assigns its damage to what it's attacking.
        plan.push({ source: o.id, to: target, amount });
      }
      // CR 510.1c: blocked with no blockers left (and no trample) — no damage.
      continue;
    }
    const b = c.blockers[o.id];
    if (b) {
      // CR 510.1d: as its controller divided it among the creatures it's blocking.
      const picked = chosen[o.id];
      if (picked) {
        for (const d of picked) if (d.amount > 0) plan.push({ source: o.id, to: d.to, amount: d.amount });
        continue;
      }
      // CR 510.1d: a blocker damages the creature it's blocking, if that's still in combat.
      const blocked = blockedAttackers(g, b);
      if (blocked.length === 1) plan.push({ source: o.id, to: { kind: 'permanent', object: blocked[0]!.id }, amount });
    }
  }
  return plan;
}

/** CR 510.2: all assigned combat damage is dealt at once. */
function dealCombatDamage(g: GameState, plan: PlannedDamage[], events: GameEvent[]): void {
  const lifeGain = new Map<PlayerId, number>();
  dealtTogether(() => {
    for (const d of plan) {
      const source = g.objects[d.source]!;
      const dealt = dealDamage(g, source, d.to, d.amount, true, events);
      // CR 702.15b / CR 120.3f: lifelink — the source's controller gains the damage dealt.
      if (dealt > 0 && hasKeyword(g, source, 'lifelink')) lifeGain.set(source.controller, (lifeGain.get(source.controller) ?? 0) + dealt);
    }
  });
  for (const [player, dealt] of lifeGain) applyLifeGain(g, player, dealt, events);
}

/**
 * CR 120.4a / 120.10: how much damage this source would need to deal to a permanent before the rest is excess — lethal
 * damage for a creature (1 from a deathtouch source, CR 702.2c), loyalty for a planeswalker, defense for a battle; with
 * more than one of those types, the least (the excess is the greatest).
 */
export function damageBeforeExcess(g: GameState, source: GameObject, o: GameObject): number {
  const caps: number[] = [];
  if (hasType(g, o, 'Creature')) {
    const left = Math.max(0, toughness(g, o) - o.damage);
    caps.push(hasKeyword(g, source, 'deathtouch') ? Math.min(1, left) : left);
  }
  if (hasType(g, o, 'Planeswalker')) caps.push(o.counters.loyalty ?? 0);
  if (hasType(g, o, 'Battle')) caps.push(o.counters.defense ?? 0);
  return caps.length ? Math.min(...caps) : Infinity;
}

/** CR 615.12: a static ability saying damage (or combat damage, or damage from such sources) can't be prevented. */
function staticUnpreventable(g: GameState, about: DamageAbout): boolean {
  // Banefire: "If X is 5 or more, … the damage can't be prevented." — the spell's own damage.
  if (about.source.zone === 'stack' && hasRule(g, about.source, 'damage_unpreventable')) return true;
  for (const id of g.zones.battlefield) {
    const o = g.objects[id]!;
    for (const a of objectAbilities(g, o)) {
      // Questing Beast: "Combat damage that would be dealt by creatures you control can't be prevented."
      if (a.kind === 'static' && a.effect.type === 'unpreventable' && fitsDamage(g, a.effect.damage as DamageFilter | undefined, o, about)) return true;
    }
  }
  return false;
}

/**
 * Deals damage: what the replacement and prevention effects on it make of it, then what damage does (CR 120.3),
 * depending on the recipient and the source's abilities. Returns the damage dealt.
 */
export function dealDamage(
  g: GameState,
  source: GameObject,
  to: DamageRecipient,
  amount: number,
  combat: boolean,
  events: GameEvent[],
  /** Pinpoint Avalanche: "The damage can't be prevented." — this damage (CR 615.12). */
  cantBePrevented = false,
): number {
  if (amount <= 0) return 0;
  // CR 615.12: "Damage can't be prevented this turn."; Frenzied Baloth: "Combat damage can't be prevented." (a static).
  const unpreventable = cantBePrevented || g.unpreventableTurn === g.turn || staticUnpreventable(g, { source, to, combat });
  // What the replacement and prevention effects on it make of the damage (CR 614, 615, 616.1): who is dealt it, how
  // much is left. Each is a rule in instead-damage.ts; none is known here.
  const asked: Damage = { kind: 'damage', source, to, amount, combat, unpreventable, spent: 0, also: [] };
  const damage = replaced(g, asked, DAMAGE_RULES, { prefer: leastDamage }) ?? asked;
  // What they do besides: the record of what was prevented and a shield used up, as they applied; then (CR 615.5) what
  // a prevention effect does with the damage it prevented.
  for (const more of damage.also) if (!more.late) more.run(g, source, events);
  for (const more of damage.also) if (more.late) more.run(g, source, events);
  to = damage.to;
  amount = damage.amount;
  if (amount <= 0) return 0;
  const infect = hasKeyword(g, source, 'infect');
  if (to.kind === 'player') {
    const ps = g.players[to.player];
    if (!ps || ps.lost) return 0;
    events.push({ type: 'damage', source: source.id, sourceZcc: source.zcc, to, amount, combat });
    if (infect) {
      // CR 120.3b: damage from a source with infect gives poison counters instead — its controller puts them (Vorinclex).
      putPlayerCounters(g, source.controller, to.player, 'poison', amount, events);
    } else {
      // CR 120.3a: damage to a player makes them lose that much life (CR 119.8: unless their life total can't change).
      // Archon of Coronation: "As long as you're the monarch, damage doesn't cause you to lose life." (CR 120.3a)
      if (!playerRule(g, to.player, 'life_cant_change') && !playerRule(g, to.player, 'damage_no_life_loss')) {
        // Bloodletter of Aclazotz: the damage is the same; the life lost may be more. Worship: never below 1 from damage.
        const raw = lifeLoss(g, to.player, amount);
        const floor = damageFloor(g, to.player);
        const lost = floor ? Math.max(0, Math.min(raw, ps.life - floor)) : raw;
        ps.life -= lost;
        events.push({ type: 'life', player: to.player, delta: -lost, life: ps.life });
      }
    }
    if (combat) {
      // CR 120.3g / CR 702.164c: toxic adds poison counters on combat damage to a player.
      const toxic = chars(g, source).keywords.filter((k) => k.id === 'toxic').reduce((n, k) => n + (k.n ?? 0), 0);
      if (toxic > 0) putPlayerCounters(g, source.controller, to.player, 'poison', toxic, events);
      // CR 903.10a: track combat damage dealt to each player by each commander.
      if (source.commander) {
        const byCommander = (g.commanderDamage[to.player] ??= {});
        byCommander[source.id] = (byCommander[source.id] ?? 0) + amount;
      }
    }
    return amount;
  }
  const o = g.objects[to.object];
  if (!o || o.zone !== 'battlefield') return 0;
  events.push({ type: 'damage', source: source.id, sourceZcc: source.zcc, to, amount, combat });
  o.damagedTurn = g.turn;
  if (hasType(g, o, 'Planeswalker') && !hasType(g, o, 'Creature')) {
    // CR 120.3c: damage to a planeswalker removes that many loyalty counters.
    const had = o.counters.loyalty ?? 0;
    o.counters.loyalty = Math.max(0, had - amount);
    if (had > o.counters.loyalty) events.push({ type: 'counters', object: o.id, counter: 'loyalty', delta: o.counters.loyalty - had });
    return amount;
  }
  if (hasType(g, o, 'Battle') && !hasType(g, o, 'Creature')) {
    // CR 120.3h: damage to a battle removes that many defense counters.
    const had = o.counters.defense ?? 0;
    o.counters.defense = Math.max(0, had - amount);
    if (had > o.counters.defense) events.push({ type: 'counters', object: o.id, counter: 'defense', delta: o.counters.defense - had });
    return amount;
  }
  if (infect || hasKeyword(g, source, 'wither')) {
    // CR 120.3d: wither or infect puts -1/-1 counters instead of marking damage.
    // (Melira, Sylvok Outcast: not on a creature that can't have them — the damage is still dealt.)
    if (!counterBlocked(g, o, '-1/-1')) o.counters['-1/-1'] = (o.counters['-1/-1'] ?? 0) + amount;
  } else {
    // CR 120.3e: otherwise damage is marked on the creature.
    o.damage += amount;
    o.damagedTurn = g.turn;
  }
  // CR 702.2b: any damage from a deathtouch source makes the creature subject to destruction.
  if (hasKeyword(g, source, 'deathtouch')) o.deathtouched = true;
  return amount;
}

/** True if another combat damage step follows this one (CR 510.4). */
export function needsSecondDamageStep(g: GameState): boolean {
  return g.combat?.damageStep === 'first';
}

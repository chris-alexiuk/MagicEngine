import { plainCopy } from './clone.js';
import type { Amount, AmountExpr, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { abilitySource, asItLastWas, attackOf, boundDefender, chars, colorsAmong, countedOnce, creatureTypesOf, filterZones, hasType, matchesFilter, power, toughness } from './characteristics.js';
import { enteredThisTurn, unrecorded } from './conditions.js';
import { attackers, attacksBy, attacksMade, castMatches, castOf, casts, combatHits, countHappened, damageDealt, damageTaken, dealtBy, discards, lifeChange, otherCasts, ownCast } from './history.js';
import { runEffect, type EffectContext } from './registry.js';
import { checkingOnResolution, isLegalTarget, targetingAs, withPriorTargets, withTargetX, withTriggerInfo } from './targets.js';
import type { ChoiceAnswer, DamageRecipient, GameEvent, GameObject, GameState, ObjectId, ObjectRef, PlayerId, Resolution, StackEntry, TargetRef } from './types.js';
import { copiable, type CopyRef } from './copies.js';
import { uniqueVowels } from './stickers.js';
import { battlefieldZcc, faceOf, livePlayers, manaValueOf, nameOf, nextPlayer, zoneList } from './zones.js';

// ---------------------------------------------------------------------------
// References: who and what an effect acts on
// ---------------------------------------------------------------------------

/** Players in APNAP order (CR 101.4), starting with the active player. */

/** How many battlefield permanents player `p` controls that match `f` (Land Tax, Heidegger: "controls more … than you"). */
function controlledCount(ctx: EffectContext, p: PlayerId, f: ObjectFilter): number {
  const g = ctx.g;
  return g.zones.battlefield.filter((id) => g.objects[id]!.controller === p && matchesFilter(g, g.objects[id]!, f, { controller: p, source: sourceOf(ctx) ?? null })).length;
}

export function apnap(g: GameState): PlayerId[] {
  const live = livePlayers(g);
  const out: PlayerId[] = [];
  let p = g.active;
  for (let i = 0; i < g.order.length; i++) {
    if (live.includes(p) && !out.includes(p)) out.push(p);
    p = nextPlayer(g, p);
  }
  return out;
}

/** CR 400.7j: this resolution moved it to a public zone, so its other parts can find the new object. */
const foundNow = (ctx: EffectContext, o: GameObject) => ctx.resolution?.found?.[o.id] === o.zcc;

function sourceOf(ctx: EffectContext): GameObject | null {
  const s = ctx.source;
  // (One that has ceased to exist can be asked about — refAsLast — but not found.)
  if (!s || !ctx.g.objects[s.id]) return null;
  // CR 400.7: once it has changed zones it's a new object that "~" no longer refers to (unless 400.7j finds it).
  if (ctx.sourceZcc === undefined || s.zcc === ctx.sourceZcc || foundNow(ctx, s)) return s;
  // CR 400.7f: "When enchanted creature dies, return this card to its owner's hand" — the Aura put into its owner's
  // graveyard with the creature, or for not being attached (CR 704.5m), and not moved since.
  if (ctx.trigger?.auraFind && s.zone === 'graveyard' && s.zcc === ctx.sourceZcc + 1 && ctx.g.lastKnown?.[s.id]?.zcc === ctx.sourceZcc) return s;
  return null;
}

function targetObjects(ctx: EffectContext, index: number): GameObject[] {
  return (ctx.targets[index] ?? []).flatMap((t) => {
    if (t.kind !== 'object') return [];
    const o = ctx.g.objects[t.id];
    return o && (o.zcc === t.zcc || foundNow(ctx, o)) ? [o] : [];
  });
}

/**
 * The spells and abilities on the stack a reference means: "target activated ability", "that ability"
 * (what a trigger was about), "that spell", "target spell".
 */
export function refEntries(ctx: EffectContext, ref: Ref): StackEntry[] {
  const { g } = ctx;
  const spellEntry = (id: string, zcc?: number) =>
    g.stack.filter((s) => s.kind === 'spell' && s.object === id && (zcc === undefined || g.objects[id]?.zcc === zcc));
  const abilityEntry = (id: string) => g.stack.filter((s) => s.kind === 'ability' && s.id === id);
  switch (ref.ref) {
    case 'target':
      return (ctx.targets[ref.index] ?? []).flatMap((t) => (t.kind === 'ability' ? abilityEntry(t.entry) : t.kind === 'object' ? spellEntry(t.id, ctx.resolution?.found?.[t.id] ?? t.zcc) : []));
    case 'trigger_object': {
      if (ctx.trigger?.entry) return abilityEntry(ctx.trigger.entry);
      const r = ctx.trigger?.object;
      return r ? spellEntry(r.id, r.zcc) : [];
    }
    case 'self':
      return ctx.source?.zone === 'stack' ? spellEntry(ctx.source.id) : [];
    default:
      return [];
  }
}

/**
 * A spell a reference means that has left the stack since it was cast — countered, say, before the ability that copies
 * it resolved: the spell as it was cast, from the turn's history (CR 608.2h: last known information).
 */
export function lastKnownSpell(ctx: EffectContext, ref: Ref): { entry: StackEntry & { kind: 'spell' }; object: GameObject } | null {
  const all = casts(ctx.g);
  const about = ref.ref === 'trigger_object' && !ctx.trigger?.entry ? ctx.trigger?.object : undefined;
  const at = ref.ref === 'self' && ctx.source ? ownCast(all, ctx.source, ctx.sourceZcc ?? ctx.source.zcc) : about ? all.findIndex((c) => c.id === about.id && c.zcc === about.zcc) : -1;
  const s = at < 0 ? undefined : all[at]!.spell;
  return s?.object && s.entry ? { entry: s.entry, object: s.object } : null;
}

/** The copiable values of the object this was (CR 707.2): as it is, or as it last existed on the battlefield (CR 608.2h). */
export function copiableThen(g: GameState, r: ObjectRef): { copy: CopyRef; controller: PlayerId } | null {
  const o = g.objects[r.id];
  if (o?.zcc === r.zcc) return { copy: copiable(o), controller: o.controller };
  const lk = g.lastKnown?.[r.id];
  return lk?.zcc === r.zcc ? { copy: lk.copy, controller: lk.controller ?? '' } : null;
}

/** What an Aura or Equipment is on, or was on as it left (CR 603.10a). */
function attachedRef(ctx: EffectContext): ObjectRef | undefined {
  // Blazing Sunsteel: "Whenever equipped creature is dealt damage, it deals that much damage to any target." — the creature
  // that was dealt it, dead by now and the Equipment on nothing.
  if (ctx.trigger?.host) return ctx.trigger.host;
  const s = sourceOf(ctx);
  const src = ctx.source;
  // CR 603.10a: Oathkeeper — "When Oathkeeper is put into a graveyard from the battlefield, exile equipped creature." —
  // what it was attached to as it left.
  const lk = src ? ctx.g.lastKnown?.[src.id] : undefined;
  if (src && src.zone !== 'battlefield' && lk && (s ? lk.zcc === src.zcc - 1 : lk.zcc === ctx.sourceZcc || (ctx.trigger?.lki && lk.zcc === (ctx.sourceZcc ?? 0) - 1))) return lk.attachedTo;
  return s?.attachedTo;
}

/**
 * What an effect copies: "a token that's a copy of that creature". That takes only information about the object, so one
 * that has left the battlefield is copied as it last existed there (CR 608.2h) — moved by this very effect (Supplant
 * Form), dead (Ratadrabik), or gone in response (Miirym). `card`: "a copy of that card", what it is where it now is.
 */
export function refCopiables(ctx: EffectContext, ref: Ref, card = false): { copy: CopyRef; controller: PlayerId }[] {
  const { g } = ctx;
  const now = (): { copy: CopyRef; controller: PlayerId }[] => refObjects(ctx, ref).map((o) => ({ copy: copiable(o), controller: o.controller }));
  const then = (rs: readonly (ObjectRef | undefined)[]) => rs.flatMap((r) => (r ? (copiableThen(g, r) ?? []) : []));
  switch (ref.ref) {
    case 'self': {
      const s = ctx.source;
      if (!s) return [];
      // "this card" still means the card after a cost moved it (embalm exiles it from the graveyard).
      return [(ctx.sourceZcc === undefined ? null : copiableThen(g, { id: s.id, zcc: ctx.sourceZcc })) ?? { copy: copiable(s), controller: s.controller }];
    }
    case 'trigger_object': {
      const r = ctx.trigger?.object;
      if (!r || card) return now();
      // "Whenever a creature dies, … a copy of that creature": the trigger knows the card it has become.
      const lk = g.lastKnown?.[r.id];
      if (lk?.zcc === r.zcc - 1) return [{ copy: lk.copy, controller: lk.controller ?? '' }];
      const was = then([r]);
      return was.length ? was : now();
    }
    case 'target': {
      const ts = (ctx.targets[ref.index] ?? []).flatMap((t) => (t.kind === 'object' ? [t] : []));
      return ts.flatMap((t) => {
        const o = g.objects[t.id];
        return copiableThen(g, t) ?? (o && foundNow(ctx, o) ? { copy: copiable(o), controller: o.controller } : []);
      });
    }
    case 'attached':
      return then([attachedRef(ctx)]);
    case 'created':
      return then(ctx.resolution?.created ?? ctx.trigger?.created ?? []);
    default:
      return now();
  }
}

/** The objects a reference means right now (CR 608.2h). */
export function refObjects(ctx: EffectContext, ref: Ref): GameObject[] {
  const { g } = ctx;
  switch (ref.ref) {
    case 'self': {
      const s = sourceOf(ctx);
      return s ? [s] : [];
    }
    case 'target':
      return targetObjects(ctx, ref.index);
    case 'trigger_object': {
      const r = ctx.trigger?.object;
      const o = r ? g.objects[r.id] : undefined;
      return o && r && (o.zcc === r.zcc || foundNow(ctx, o)) ? [o] : [];
    }
    case 'trigger_targeted': {
      const r = ctx.trigger?.targeted;
      const o = r ? g.objects[r.id] : undefined;
      return o && r && (o.zcc === r.zcc || foundNow(ctx, o)) ? [o] : [];
    }
    case 'chosen_object': {
      // Currency Converter: "Put a card exiled with this artifact into its owner's graveyard. If it's a land card, …" —
      // followed to where this resolution put it (CR 400.7j).
      const r = ctx.resolution?.chosenObject;
      const o = r ? g.objects[r.id] : undefined;
      return o && (o.zcc === r!.zcc || foundNow(ctx, o)) ? [o] : [];
    }
    case 'affected':
      return ctx.affected ? [ctx.affected] : [];
    case 'attached': {
      const r = attachedRef(ctx);
      const o = r ? g.objects[r.id] : undefined;
      return o && r && o.zcc === r.zcc ? [o] : [];
    }
    case 'all': {
      const ids = filterZones(ref.filter).flatMap((zone) =>
        zone === 'battlefield'
          ? g.zones.battlefield
          : zone === 'stack'
            ? g.stack.flatMap((e) => (e.kind === 'spell' ? [e.object] : []))
            : zone === 'exile' || zone === 'command'
              ? g.zones[zone]
              : g.order.flatMap((p) => g.zones[zone][p] ?? []),
      );
      // "all creatures target player controls"
      const owners = ref.filter.controlledBy ? refPlayers(ctx, ref.filter.controlledBy as Ref) : null;
      // "all cards from target player's graveyard"
      const ownedBy = ref.filter.ownedBy ? refPlayers(ctx, ref.filter.ownedBy as Ref) : null;
      const filter = bindFilter(ctx, ref.filter);
      return ids
        .map((id) => g.objects[id]!)
        .filter((o) => o && (!owners || owners.includes(o.controller)) && (!ownedBy || ownedBy.includes(o.owner)) && matchesFilter(g, o, filter, { controller: ctx.controller, source: ctx.source ?? null }));
    }
    case 'graveyard_top': {
      // Shallow Grave: "Return the top creature card of your graveyard" — cards go on top as they are put there (CR 404.2).
      const filter = bindFilter(ctx, { ...ref.filter, zone: 'graveyard' });
      const top = [...(g.zones.graveyard[ctx.controller] ?? [])].reverse().find((id) => matchesFilter(g, g.objects[id]!, filter, { controller: ctx.controller, source: ctx.source ?? null }));
      return top ? [g.objects[top]!] : [];
    }
    case 'moved_onto': {
      // "Return all creature cards from your graveyard to the battlefield. They gain haste until end of turn."
      return (ctx.resolution?.movedOnto ?? ctx.trigger?.movedOnto ?? []).flatMap((r) => {
        const o = g.objects[r.id];
        return o && o.zcc === r.zcc ? [o] : [];
      });
    }
    case 'countered_this_way': {
      // Spectacular Showdown: "goad each creature that had a double strike counter put on it this way".
      const kind = (ref as { counter?: string }).counter;
      const seen = new Set<string>();
      return (ctx.resolution?.countersPut ?? []).flatMap((r) => {
        const o = g.objects[r.id];
        if (!o || o.zcc !== r.zcc || (kind && r.counter !== kind) || seen.has(o.id)) return [];
        seen.add(o.id);
        return [o];
      });
    }
    case 'created': {
      // "the token", "sacrifice it at the beginning of the next end step"
      const made = ctx.resolution?.created ?? ctx.trigger?.created ?? [];
      return made.flatMap((r) => {
        const o = g.objects[r.id];
        return o && o.zcc === r.zcc ? [o] : [];
      });
    }
    case 'voted': {
      // CR 701.38: "each permanent with the most votes or tied for most votes"
      return (ctx.resolution?.voted ?? []).flatMap((r) => {
        const o = g.objects[r.id];
        return o && o.zcc === r.zcc ? [o] : [];
      });
    }
    case 'milled_this_way':
      // Tablet of Discovery: "You may play that card this turn." — milled by this resolution, still in a graveyard.
      return movedThisWay(ctx, { how: 'milled' }).flatMap((m) => (g.objects[m.id]?.zone === 'graveyard' ? [g.objects[m.id]!] : []));
    case 'sacrificed_this_way':
      // What this resolution sacrificed, where it is now ("… sacrifices a creature. Return it to the battlefield").
      return movedThisWay(ctx, { how: 'sacrificed' }).flatMap((m) => (g.objects[m.id] ? [g.objects[m.id]!] : []));
    case 'graveyard_this_way':
      // Starfall Invocation: "return a creature card put into your graveyard this way" — still there.
      return movedThisWay(ctx, { how: 'graveyard' }).flatMap((m) => (g.objects[m.id]?.zone === 'graveyard' ? [g.objects[m.id]!] : []));
    case 'discarded_this_way':
      // Malcolm: "you may cast the discarded card" — what this resolution's discard effects put into a graveyard.
      return (ctx.resolution?.moves ?? [])
        .filter((m) => m.effect === 'discard' && m.from === 'hand')
        .flatMap((m) => (g.objects[m.id] && g.objects[m.id]!.zone === m.to ? [g.objects[m.id]!] : []));
    case 'countered_source':
      return (ctx.resolution?.counteredSources ?? []).flatMap((r) => (g.objects[r.id]?.zcc === r.zcc && g.objects[r.id]!.zone === 'battlefield' ? [g.objects[r.id]!] : []));
    case 'convoked': {
      // CR 702.51c: the creatures that convoked the spell (or the spell this permanent was) — as they are now.
      return (howCast(ctx)?.convoked ?? []).flatMap((r) => (g.objects[r.id]?.zcc === r.zcc && g.objects[r.id]!.zone === 'battlefield' ? [g.objects[r.id]!] : []));
    }
    case 'exiled_with': {
      // CR 607.2a: the cards this very spell or ability's cost exiled ("the exiled card") …
      const paid = ctx.resolution?.entry.costLKI?.exiledCards;
      if (paid?.length) return paid.flatMap((r) => (g.objects[r.id]?.zcc === r.zcc && g.objects[r.id]!.zone === 'exile' ? [g.objects[r.id]!] : []));
      // … or the cards in exile that this object's linked ability put there.
      const s = ctx.source;
      if (!s) return [];
      const zcc = battlefieldZcc(g, s);
      return g.zones.exile.map((id) => g.objects[id]!).filter((o) => o.exiledBy?.id === s.id && o.exiledBy.zcc === zcc);
    }
    default:
      return [];
  }
}

/** Wheel of Misfortune: whether this player chose the highest of the numbers, or one that isn't the lowest. */
function choseNumber(ctx: EffectContext, p: PlayerId, which: 'highest' | 'not_lowest'): boolean {
  const all = ctx.resolution?.numbers ?? {};
  const mine = all[p];
  return mine !== undefined && (which === 'highest' ? mine === Math.max(...Object.values(all)) : mine > Math.min(...Object.values(all)));
}

/** The players a reference means. */
export function refPlayers(ctx: EffectContext, ref: Ref): PlayerId[] {
  const { g } = ctx;
  const live = livePlayers(g);
  switch (ref.ref) {
    case 'you':
      return live.includes(ctx.controller) ? [ctx.controller] : [];
    case 'each_player':
      return ctx.eachPlayer && live.includes(ctx.eachPlayer) ? [ctx.eachPlayer] : [];
    case 'players': {
      const not = ref.except ? refPlayers(ctx, ref.except) : [];
      // Heartwood Storyteller: "each of that player's opponents".
      const of = ref.opponentsOf ? (refPlayers(ctx, ref.opponentsOf)[0] ?? '\u0000') : ctx.controller;
      const all = apnap(g).filter(
        (p) =>
          (ref.who === 'each' || p !== of) &&
          !not.includes(p) &&
          (!ref.lostLife || lifeChange(g, p, -1, false, unrecorded(ctx.events)) > 0) &&
          // Liliana, Waker of the Dead: "Each opponent who can't [discard a card] loses 3 life."
          (!ref.discardedNone || (ctx.resolution?.discarded?.[p] ?? 0) === 0) &&
          // Wheel of Misfortune: "each player who chose that number", "each player who didn't choose the lowest number".
          (!ref.chose || choseNumber(ctx, p, ref.chose)) &&
          // Thornbow Archer: "each opponent who doesn't control an Elf".
          (!ref.controlsNone || controlledCount(ctx, p, ref.controlsNone as ObjectFilter) === 0) &&
          (ref.poisonAtLeast === undefined || g.players[p]!.poison >= ref.poisonAtLeast) &&
          (!ref.controlsSome || controlledCount(ctx, p, ref.controlsSome as ObjectFilter) > 0),
      );
      // Gor Muldrak: "each player who controls the fewest creatures" — among all players (CR 101.4), ties included.
      if (ref.controlsMost) {
        const m = ref.controlsMost as { filter: ObjectFilter; fewest?: true };
        const counts = new Map(live.map((p) => [p, controlledCount(ctx, p, m.filter)] as const));
        const best = m.fewest ? Math.min(...counts.values()) : Math.max(...counts.values());
        return all.filter((p) => counts.get(p) === best);
      }
      if (!ref.attacking) return all;
      // "each opponent attacking that player": controls a creature attacking them (CR 506.2).
      const defenders = refPlayers(ctx, ref.attacking);
      const attackers = Object.entries(g.combat?.attackers ?? {}).flatMap(([id, a]) =>
        a.target.kind === 'player' && defenders.includes(a.target.player) && g.objects[id] ? [g.objects[id]!.controller] : [],
      );
      return all.filter((p) => attackers.includes(p));
    }
    case 'target':
      return (ctx.targets[ref.index] ?? []).flatMap((t) => (t.kind === 'player' && live.includes(t.player) ? [t.player] : []));
    case 'trigger_player':
      return ctx.trigger?.player && live.includes(ctx.trigger.player) ? [ctx.trigger.player] : [];
    case 'chosen_player': {
      // "the chosen player": chosen as the source entered (as it last existed, if it has left).
      const s = ctx.source;
      const p = s?.chosen?.player ?? (s ? g.lastKnown?.[s.id]?.chosen?.player : undefined);
      return p && live.includes(p) ? [p] : [];
    }
    case 'chosen_opponent': {
      const p = ctx.resolution?.chosenOpponent;
      return p && live.includes(p) ? [p] : [];
    }
    case 'active_player':
      return g.combat && live.includes(g.active) ? [g.active] : [];
    case 'enchanted_player': {
      // CR 303.4: the player the source Aura is attached to (as it last existed, if it has left).
      const s = ctx.source;
      const p = s?.attachedToPlayer ?? (s ? g.lastKnown?.[s.id]?.enchantedPlayer : undefined);
      return p && live.includes(p) ? [p] : [];
    }
    case 'player_or_controller': {
      // Blightning: the target player, or the target planeswalker's controller.
      const of = ref.of as Ref;
      const players = refPlayers(ctx, of);
      return players.length ? players : refPlayers(ctx, { ref: 'controller_of', of } as Ref);
    }
    case 'controller_of':
    case 'owner_of': {
      const out: PlayerId[] = [];
      const of = ref.of;
      // CR 608.2h: an object that has left uses its last known information.
      // Orcish Mine: "destroy enchanted land and this Aura deals 2 damage to that land's controller" — the Aura still
      // remembers what it was attached to after the land has gone.
      const attachedTo = of.ref === 'attached' ? attachedRef(ctx) : undefined;
      const objects =
        of.ref === 'target'
          ? (ctx.targets[of.index] ?? []).flatMap((t) => (t.kind === 'object' ? [t] : []))
          : attachedTo
            ? [{ kind: 'object' as const, id: attachedTo.id, zcc: attachedTo.zcc }]
            : of.ref === 'trigger_object' && ctx.trigger?.object && !ctx.trigger.entry
              ? [{ kind: 'object' as const, id: ctx.trigger.object.id, zcc: ctx.trigger.object.zcc }]
              : refObjects(ctx, of).map((o) => ({ kind: 'object' as const, id: o.id, zcc: o.zcc }));
      for (const t of objects) {
        const o = g.objects[t.id];
        const last = g.lastKnown?.[t.id];
        // "Whenever a creature dies, its controller …": the trigger points at the card in the graveyard, which nobody
        // controls — or at a token, which has ceased to exist. Whoever controlled it as it died (CR 603.10a).
        const died = ctx.trigger?.lki && t.id === (of.ref === 'trigger_object' ? ctx.trigger.object?.id : of.ref === 'self' ? ctx.source?.id : undefined) && last?.zcc === t.zcc - 1;
        const was = last?.zcc === t.zcc || died ? last : undefined;
        const p =
          ref.ref === 'owner_of'
            ? (o?.owner ?? was?.owner ?? was?.controller)
            : o && o.zcc === t.zcc && !died
              ? o.controller
              : ((o ? ctx.resolution?.lki[o.id] : undefined) ?? was?.controller ?? o?.owner);
        if (p && live.includes(p) && !out.includes(p)) out.push(p);
      }
      return out;
    }
    default:
      return [];
  }
}

/** Damage and similar effects can point at players and objects alike ("any target"). */
export function refRecipients(ctx: EffectContext, ref: Ref): DamageRecipient[] {
  // Raid Bombardment, Myr Battlesphere: "the player or planeswalker that creature is attacking".
  if (ref.ref === 'attacked_by') {
    // Scorch Spitter, gone before its ability resolves: what it was attacking (CR 508.5).
    const [r] = refRefs(ctx, ref.of as Ref);
    const a = r ? attackOf(ctx.g, r.id, r.zcc) : undefined;
    if (!a) return [];
    if (a.target.kind === 'player') return livePlayers(ctx.g).includes(a.target.player) ? [{ kind: 'player', player: a.target.player }] : [];
    const t = ctx.g.objects[a.target.object];
    return t && t.zone === 'battlefield' ? [{ kind: 'permanent', object: t.id }] : [];
  }
  if (ref.ref === 'target') {
    return (ctx.targets[ref.index] ?? []).flatMap((t): DamageRecipient[] => {
      if (t.kind === 'player') return livePlayers(ctx.g).includes(t.player) ? [{ kind: 'player' as const, player: t.player }] : [];
      if (t.kind === 'ability') return [];
      const o = ctx.g.objects[t.id];
      return o && o.zcc === t.zcc && o.zone === 'battlefield' ? [{ kind: 'permanent' as const, object: o.id }] : [];
    });
  }
  const players = refPlayers(ctx, ref).map((p) => ({ kind: 'player' as const, player: p }));
  const objects = refObjects(ctx, ref)
    .filter((o) => o.zone === 'battlefield')
    .map((o) => ({ kind: 'permanent' as const, object: o.id }));
  return [...players, ...objects];
}

/** Amount kinds the engine counts (schema CORE_NODES.amounts). */
export const AMOUNT_KINDS: readonly string[] = ['count', 'happened', 'cards', 'stat', 'life', 'counters', 'players', 'devotion', 'x', 'event', 'cast_before', 'commander_casts', 'kicks', 'party', 'life_lost', 'opponents_attacked', 'colors_spent', 'cost_lki', 'paid_times', 'domain', 'card_types', 'blockers', 'die_result', 'votes', 'greatest', 'discarded_this_way', 'spells_cast_this_turn', 'colors_among', 'commander_colors', 'total_power', 'moved_this_way', 'damage_this_way', 'life_this_turn', 'excess_this_way', 'mana_spent', 'sum', 'max', 'unspent_mana', 'attackers_this_turn', 'distinct_mana_values', 'drawn_this_turn', 'tapped_this_way', 'counters_among', 'counters_removed', 'attacks_this_turn', 'convoked', 'sacrificed_to_cast', 'discover_shortfall', 'source_damage_this_turn', 'entered_this_turn', 'discarded_this_turn', 'distinct_names', 'flips_won', 'speed', 'drawn_this_way', 'creature_types_among', 'distinct_powers', 'most_sharing_type', 'ability_resolutions', 'countered_this_way', 'devoured', 'accepted_this_way', 'highest_chosen', 'sticker_vowels'];

/** The objects a reference meant, with the zone-change count it meant them at (for last-known information). */
function refRefs(ctx: EffectContext, ref: Ref): { id: ObjectId; zcc: number }[] {
  if (ref.ref === 'target') return (ctx.targets[ref.index] ?? []).flatMap((t) => (t.kind === 'object' ? [{ id: t.id, zcc: t.zcc }] : []));
  if (ref.ref === 'trigger_object') return ctx.trigger?.object ? [ctx.trigger.object] : [];
  if (ref.ref === 'self' && ctx.source) return [{ id: ctx.source.id, zcc: ctx.sourceZcc ?? ctx.source.zcc }];
  if (ref.ref === 'chosen_object') return ctx.resolution?.chosenObject ? [ctx.resolution.chosenObject] : [];
  if (ref.ref === 'attached') {
    const r = attachedRef(ctx);
    return r ? [r] : [];
  }
  return refObjects(ctx, ref).map((o) => ({ id: o.id, zcc: o.zcc }));
}

/**
 * The one object a reference means, where only its information is needed (CR 608.2h): as it is, or as it last existed on
 * the battlefield — "Whenever a creature you control enters, it deals damage equal to its power" has a creature to deal
 * it, and a power, even if that creature is gone. Not for a target: one that has left is no longer legal (CR 608.2b).
 */
export function refAsLast(ctx: EffectContext, ref: Ref): GameObject | null {
  const [now] = refObjects(ctx, ref);
  if (now?.zone === 'battlefield' || ref.ref === 'target') return now ?? null;
  const [r] = refRefs(ctx, ref);
  if (!r) return now ?? null;
  // A leaves-the-battlefield trigger points at the new object; the one just before it was on the battlefield.
  const before = ctx.trigger?.lki && r.id === (ref.ref === 'trigger_object' ? ctx.trigger.object?.id : ctx.source?.id) ? asItLastWas(ctx.g, { id: r.id, zcc: r.zcc - 1 }) : null;
  return before ?? asItLastWas(ctx.g, r) ?? now ?? null;
}

/**
 * How the source of an ability (or what a reference means) was cast: "if it was kicked", "if you cast it", "the amount of
 * mana spent to cast it" — a permanent's too that has left since its ability triggered (CR 603.4, 608.2h), and not that of
 * the new object it may have come back as (CR 400.7).
 */
export function howCast(ctx: EffectContext, ref: Ref = { ref: 'self' }): GameObject['cast'] {
  return refAsLast(ctx, ref)?.cast;
}

/** CR 608.2h: an object's power/toughness now, or as it last existed on the battlefield. */
function statOf(ctx: EffectContext, ref: Ref, stat: 'power' | 'toughness' | 'mana_value' | 'colors'): number {
  const { g } = ctx;
  const [r] = refRefs(ctx, ref);
  if (!r) return 0;
  const o = g.objects[r.id];
  // Dovescape: "counter that spell. That player creates X … where X is the spell's mana value" — as it was on the stack.
  if (stat === 'mana_value' && ref.ref === 'trigger_object' && ctx.trigger?.mv !== undefined && (!o || o.zcc !== r.zcc)) return ctx.trigger.mv;
  // Mana Drain, Sound the Trumpets: "Counter target spell. If that spell's mana value was 2 or less, …" — the spell this
  // resolution took off the stack, as it last was there: its X counts (CR 202.3e), and a copy has ceased to exist.
  const left = stat === 'mana_value' && (!o || o.zcc !== r.zcc) ? (ctx.resolution?.moves ?? []).find((m) => m.id === r.id && m.from === 'stack' && m.mv !== undefined) : undefined;
  if (left) return left.mv!;
  const now = (x: GameObject): number =>
    // Ramos, Dragon Engine: "for each of that spell's colors" (CR 105.2).
    stat === 'mana_value' ? manaValueOf(g, x) : stat === 'colors' ? chars(g, x).colors.length : chars(g, x)[stat];
  if (o && o.zcc === r.zcc && o.zone === 'battlefield') return now(o);
  const last = g.lastKnown?.[r.id];
  // A leaves-the-battlefield trigger points at the new object; the one just before it was on the battlefield.
  if (last && (last.zcc === r.zcc || ((ref.ref === 'trigger_object' || (ref.ref === 'self' && ctx.trigger?.lki)) && last.zcc === r.zcc - 1))) return stat === 'mana_value' ? last.mv : stat === 'colors' ? (last.colors ?? []).length : last[stat];
  return o ? now(o) : 0;
}

/** CR 700.5: mana symbols of those colors among the mana costs of permanents you control (hybrid counts). */
function devotion(ctx: EffectContext, colors: string[]): number {
  let n = 0;
  for (const id of ctx.g.zones.battlefield) {
    const o = ctx.g.objects[id]!;
    if (o.controller !== ctx.controller) continue;
    for (const m of (faceOf(ctx.g, o).manaCost ?? '').matchAll(/\{([^}]+)\}/g)) {
      if (m[1]!.split('/').some((c) => colors.includes(c))) n++;
    }
  }
  return n;
}

function count(ctx: EffectContext, e: AmountExpr): number {
  const { g } = ctx;
  const source = ctx.source ?? null;
  switch (e.kind) {
    case 'count': {
      // "for each creature target player controls"
      const owners = e.filter.controlledBy ? refPlayers(ctx, e.filter.controlledBy as Ref) : null;
      // Coat of Arms: each creature counts all the others like it. Those of a kind are counted once for all of them.
      const { affected } = ctx;
      if (affected && !e.most && !owners && (e.filter.otherThan as { ref?: string } | undefined)?.ref === 'affected') {
        const { otherThan: _o, ...rest } = e.filter;
        const like = bindFilter(ctx, rest);
        const fits = (o: GameObject): boolean => matchesFilter(g, o, like, { controller: ctx.controller, source });
        const all = countedOnce(e, like, `${source?.id}:${ctx.controller}`, () => g.zones.battlefield.filter((id) => fits(g.objects[id]!)).length);
        if (all !== null) return all - (affected.zone === 'battlefield' && fits(affected) ? 1 : 0);
      }
      const filter = bindFilter(ctx, e.filter);
      const matching = g.zones.battlefield.filter((id) => (!owners || owners.includes(g.objects[id]!.controller)) && matchesFilter(g, g.objects[id]!, filter, { controller: ctx.controller, source }));
      if (e.most) return Math.max(0, ...livePlayers(g).filter((p) => e.anyPlayer || p !== ctx.controller).map((p) => matching.filter((id) => g.objects[id]!.controller === p).length));
      return matching.length;
    }
    case 'counters_among': {
      const filter = bindFilter(ctx, e.filter);
      return g.zones.battlefield
        .filter((id) => matchesFilter(g, g.objects[id]!, filter, { controller: ctx.controller, source }))
        .reduce((n, id) => n + (e.counter ? (g.objects[id]!.counters[String(e.counter)] ?? 0) : Object.values(g.objects[id]!.counters).reduce((a, b) => a + (b ?? 0), 0)), 0);
    }
    case 'cards': {
      const players = e.player ? refPlayers(ctx, e.player) : e.who === 'you' ? [ctx.controller] : livePlayers(g).filter((p) => e.who === 'each' || p !== ctx.controller);
      const zone = e.zone;
      if (e.least && zone !== 'exile') return Math.min(...players.map((p) => (g.zones[zone][p] ?? []).length));
      const ids = zone === 'exile' ? g.zones.exile : players.flatMap((p) => g.zones[zone][p] ?? []);
      return ids.filter((id) => {
        const o = g.objects[id]!;
        return e.zone !== 'exile' || players.includes(o.owner) ? !e.filter || matchesFilter(g, o, e.filter, { controller: ctx.controller, source, anyZone: true }) : false;
      }).length;
    }
    case 'stat':
      return statOf(ctx, e.of, e.stat);
    case 'mana_spent': {
      const how = howCast(ctx, e.of);
      // Grandmother Goby: the spell a cast trigger is about, after it's countered — as it was cast.
      if (!how && e.of.ref === 'trigger_object' && ctx.trigger?.manaSpent !== undefined) return ctx.trigger.manaSpent;
      return how?.manaSpent ?? 0;
    }
    case 'convoked':
      return howCast(ctx, e.of)?.convoked?.length ?? 0;
    case 'sacrificed_to_cast':
      return howCast(ctx, e.of)?.sacrificed ?? 0;
    case 'sum':
      return e.parts.reduce((n, p) => n + amountOf(ctx, p), 0);
    case 'max':
      return Math.max(...e.parts.map((p) => amountOf(ctx, p)));
    case 'unspent_mana': {
      // CR 106.4: the mana in your mana pool (of that color), restricted mana too.
      const ps = g.players[ctx.controller];
      if (!ps) return 0;
      const colors = (e.color ? [e.color] : Object.keys(ps.pool)) as (keyof typeof ps.pool)[];
      return colors.reduce((n, c) => n + (ps.pool[c] ?? 0), 0) + (ps.restricted ?? []).filter((r) => !e.color || r.color === e.color).reduce((n, r) => n + r.amount, 0);
    }
    case 'life':
      if (e.most) return Math.max(0, ...refPlayers(ctx, e.who).map((p) => g.players[p]?.life ?? 0));
      return g.players[refPlayers(ctx, e.who)[0] ?? '']?.life ?? 0;
    case 'counters': {
      // "the number of experience counters you have": counters on a player (CR 122.1).
      // Vraska, Betrayal's Sting: "… they get a number of poison counters equal to the difference" — a target player's.
      const playerTarget = e.of.ref === 'target' ? ctx.targets[e.of.index]?.[0] : undefined;
      // Phyrexian Swarmlord: "for each poison counter your opponents have"; Whispering Specter: "for each poison counter
      // they have" — the player it dealt damage to.
      if (e.of.ref === 'players' || e.of.ref === 'trigger_player') {
        return refPlayers(ctx, e.of).reduce((n, p) => {
          const ps = g.players[p];
          return n + (e.counter === 'poison' ? (ps?.poison ?? 0) : e.counter ? (ps?.counters?.[e.counter] ?? 0) : 0);
        }, 0);
      }
      if (e.of.ref === 'you' || playerTarget?.kind === 'player') {
        const ps = g.players[playerTarget?.kind === 'player' ? playerTarget.player : ctx.controller];
        const pc = ps?.counters ?? {};
        // CR 122.1f: poison counters are kept apart.
        if (e.counter === 'poison') return ps?.poison ?? 0;
        return e.counter ? (pc[e.counter] ?? 0) : Object.values(pc).reduce((a, b) => a + (b ?? 0), 0) + (ps?.poison ?? 0);
      }
      const [o] = refObjects(ctx, e.of);
      // CR 608.2h: "Sacrifice this creature: … for each counter on this creature" — as it last existed on the battlefield.
      let counters = o?.counters;
      // Destroyed or died just now (the resolution or trigger still finds it, CR 400.7j): as it was on the battlefield.
      if (o && o.zone !== 'battlefield' && !Object.keys(o.counters).length) {
        const lk = g.lastKnown?.[o.id];
        if (lk && lk.zcc + 1 === o.zcc) counters = lk.counters ?? {};
      }
      // Cleopatra: "Whenever a legendary creature with counters on it dies, draw a card for each counter on it" (CR 603.10a).
      if (!o && e.of.ref === 'trigger_object' && ctx.trigger?.lki) counters = ctx.trigger.lki.counters;
      if (!o && !counters) {
        const [was] = refRefs(ctx, e.of);
        const lk = was ? g.lastKnown?.[was.id] : undefined;
        // Modular, Hangarback Walker as a token: gone from the graveyard too by now, where the trigger points (CR 704.5d).
        if (lk && (lk.zcc === was!.zcc || (ctx.trigger?.lki && lk.zcc === was!.zcc - 1))) counters = lk.counters;
      }
      counters ??= {};
      return e.counter ? (counters[e.counter] ?? 0) : Object.values(counters).reduce((a, b) => a + b, 0);
    }
    case 'players': {
      // Rampant Frogantua: "for each player who has lost the game".
      if (e.lostGame) return g.order.filter((p) => g.players[p]?.lost).length;
      // Smuggler's Share: "… who had two or more lands enter the battlefield under their control this turn".
      const lands = (p: PlayerId) => (g.turnLog.entered?.[p] ?? []).filter((id) => g.objects[id] && (g.objects[id]!.zone === 'battlefield' ? hasType(g, g.objects[id]!, 'Land') : faceOf(g, g.objects[id]!).types.includes('Land'))).length;
      return livePlayers(g).filter(
        (p) =>
          (e.who === 'each' || p !== ctx.controller) &&
          (!e.lostLife || lifeChange(g, p, -1, false, unrecorded(ctx.events)) > 0) &&
          (e.drew === undefined || (g.turnLog.drawn?.[p] ?? 0) >= e.drew) &&
          (e.landsEntered === undefined || lands(p) >= e.landsEntered) &&
          (!e.drewThisWay || (ctx.resolution?.drew?.[p] ?? 0) > 0) &&
          // Aclazotz: "For each opponent who can't [discard a card]".
          (!e.discardedNone || (ctx.resolution?.discarded?.[p] ?? 0) === 0) &&
          // Bandit's Talent: "for each opponent who has one or fewer cards in hand".
          (e.handAtMost === undefined || zoneList(g, 'hand', p).length <= e.handAtMost) &&
          // Wolfcaller's Howl: "your opponents with four or more cards in hand"; Wojek Investigator: "more cards in hand than you".
          (e.handAtLeast === undefined || zoneList(g, 'hand', p).length >= e.handAtLeast) &&
          (!e.handMoreThanYou || zoneList(g, 'hand', p).length > zoneList(g, 'hand', ctx.controller).length) &&
          // Heidegger, Shinra Executive: "the number of opponents who control more creatures than you".
          (!e.controlsMore || controlledCount(ctx, p, e.controlsMore as ObjectFilter) > controlledCount(ctx, ctx.controller, e.controlsMore as ObjectFilter)) &&
          (!e.controlsFewer || controlledCount(ctx, p, e.controlsFewer as ObjectFilter) < controlledCount(ctx, ctx.controller, e.controlsFewer as ObjectFilter)) &&
          // Tymna the Weaver: "the number of opponents that were dealt combat damage this turn"
          (!e.combatDamaged || combatHits(g, false, unrecorded(ctx.events)).some((d) => d.player === p)) &&
          // Gnoll War Band: "each opponent who was dealt damage this turn".
          (!e.damaged || damageDealt(g, false, unrecorded(ctx.events)).some((d) => d.to.kind === 'player' && d.to.player === p)),
      ).length;
    }
    case 'devotion':
      return devotion(ctx, e.colors);
    case 'domain': {
      // CR 305.6: basic land types among lands you control (Allied Strategies: or that player controls).
      const types = new Set<string>();
      const who = e.player ? refPlayers(ctx, e.player)[0] : ctx.controller;
      for (const id of g.zones.battlefield) {
        const o = g.objects[id]!;
        if (o.controller !== who) continue;
        const c = chars(g, o);
        if (c.types.includes('Land')) for (const t of ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']) if (c.subtypes.includes(t)) types.add(t);
      }
      return types.size;
    }
    case 'colors_among':
      // Faeburrow Elder: "for each color among permanents you control"
      return colorsAmong(g, ctx.controller, e.filter, source).length;
    case 'creature_types_among': {
      // Valiant Changeling: "for each creature type among creatures you control" — a changeling has every one (CR 702.73a).
      const kinds = new Set<string>();
      const filter = bindFilter(ctx, e.filter as ObjectFilter);
      for (const id of g.zones.battlefield) {
        const o = g.objects[id]!;
        if (matchesFilter(g, o, filter, { controller: ctx.controller, source })) for (const k of creatureTypesOf(chars(g, o))) kinds.add(k);
      }
      return kinds.size;
    }
    case 'spells_cast_this_turn': {
      // Aetherflux Reservoir: including the one that triggered it; Rug of Smothering: that player's.
      const p = e.player ? refPlayers(ctx, e.player)[0] : ctx.controller;
      if (p === undefined) return 0;
      // The turn's casts, as they were cast — with any this resolution has made (CR 608.2h); "other": but this spell's own.
      const all = casts(g, false, unrecorded(ctx.events));
      const cast = e.other ? otherCasts(all, ctx.source, ctx.sourceZcc) : all;
      // Call Forth the Tempest: "the total mana value of other spells you've cast this turn" (X as chosen, CR 202.3e).
      if (e.totalMv) return cast.filter((s) => s.player === p).reduce((n, s) => n + s.mv, 0);
      // Magebane Lizard: "the number of noncreature spells they've cast this turn".
      if (e.filter) return cast.filter((s) => s.player === p && castMatches(g, s, e.filter as ObjectFilter, { controller: ctx.controller, source: ctx.source ?? null })).length;
      // Delightful Discovery: "for each spell your opponents have cast this turn".
      if (e.opponents) return cast.filter((s) => s.player !== ctx.controller).length;
      // Thrasta, Tempest's Roar: "for each other spell cast this turn" — everyone's (not this one).
      if (e.anyone) return cast.length;
      return cast.filter((s) => s.player === p).length;
    }
    case 'attackers_this_turn':
      // Rowdy Research: "each creature that attacked this turn"; Search Party Captain: "each creature you attacked with".
      return attackers(attacksMade(g, false, unrecorded(ctx.events))).filter((a) => !e.mine || a.by === ctx.controller).length;
    // A question asked of the turn's history (history.ts): "for each creature that died this turn", "the number of
    // permanents you sacrificed this turn", "the number of cards put into their graveyard from anywhere this turn".
    case 'happened': {
      const [you] = e.of ? refPlayers(ctx, e.of) : [ctx.controller];
      return you ? countHappened(g, e, you, unrecorded(ctx.events)) : 0;
    }
    case 'distinct_mana_values': {
      // Eris, Roar of the Storm: "each different mana value among instant and sorcery cards in your graveyard".
      const f = e.filter as ObjectFilter;
      const zone = f.zone ?? 'battlefield';
      const pool = zone === 'battlefield' ? g.zones.battlefield : zone === 'graveyard' || zone === 'hand' || zone === 'library' ? zoneList(g, zone, ctx.controller) : zone === 'exile' ? g.zones.exile : [];
      const mvs = new Set(pool.filter((id) => matchesFilter(g, g.objects[id]!, f, { controller: ctx.controller, source: ctx.source ?? null, anyZone: zone !== 'battlefield' })).map((id) => manaValueOf(g, g.objects[id]!)));
      return mvs.size;
    }
    case 'most_sharing_type': {
      // Littjara Kinseekers: a changeling shares every creature type (CR 702.73a).
      const counts = new Map<string, number>();
      const filter = bindFilter(ctx, e.filter as ObjectFilter);
      for (const id of g.zones.battlefield) {
        const o = g.objects[id]!;
        if (matchesFilter(g, o, filter, { controller: ctx.controller, source })) for (const k of creatureTypesOf(chars(g, o))) counts.set(k, (counts.get(k) ?? 0) + 1);
      }
      return Math.max(0, ...counts.values());
    }
    case 'distinct_powers': {
      // Golden Ratio: "each different power among creatures you control".
      const f = e.filter as ObjectFilter;
      const ids = g.zones.battlefield.filter((id) => matchesFilter(g, g.objects[id]!, f, { controller: ctx.controller, source: ctx.source ?? null }));
      return new Set(ids.map((id) => power(g, g.objects[id]!))).size;
    }
    // Change of Fortune: "draw a card for each card you've discarded this turn".
    case 'discarded_this_turn': {
      // Dream Salvage: "the number of cards target opponent discarded this turn".
      const who = e.player ? (refPlayers(ctx, e.player as Ref)[0] ?? null) : ctx.controller;
      if (!who) return 0;
      // Counting what this resolution just discarded too ("Discard your hand, then draw a card for each …").
      return discards(g, false, unrecorded(ctx.events)).filter((d) => d.player === who).length;
    }
    // Bronze Cudgels: "the number of times this ability has resolved this turn".
    case 'ability_resolutions':
      return g.resolving?.abilityCount ?? 0;
    case 'countered_this_way':
      return ctx.resolution?.countered ?? 0;
    // CR 702.82b: Skullmulcher: "draw a card for each creature it devoured".
    case 'devoured':
      return ctx.source?.devoured ?? 0;
    case 'drawn_this_way':
      // "for each card drawn this way" — by any player (Communal Brewing; Laquatus's Creativity's target player).
      return Object.values(ctx.resolution?.drew ?? {}).reduce((n, k) => n + (k ?? 0), 0);
    case 'drawn_this_turn':
      // Heliod, the Radiant Dawn: "each card your opponents have drawn this turn" — all of theirs.
      // Thought Sponge: "the greatest number of cards an opponent has drawn this turn".
      if (e.who === 'opponents' && e.max) return Math.max(0, ...livePlayers(g).filter((p) => p !== ctx.controller).map((p) => g.turnLog.drawn?.[p] ?? 0));
      if (e.who === 'opponents') return livePlayers(g).filter((p) => p !== ctx.controller).reduce((n, p) => n + (g.turnLog.drawn?.[p] ?? 0), 0);
      return g.turnLog.drawn?.[ctx.controller] ?? 0;
    case 'tapped_this_way':
      return ctx.resolution?.tappedThisWay ?? 0;
    case 'damage_this_way':
      return ctx.resolution?.damageDealt ?? 0;
    case 'source_damage_this_turn': {
      // Chandra, Fire of Kaladesh: "If Chandra has dealt 3 or more damage this turn" — counting what this ability just dealt.
      const s = ctx.source;
      if (!s) return 0;
      return dealtBy(g, { id: s.id, zcc: ctx.sourceZcc ?? s.zcc }, false, unrecorded(ctx.events)).reduce((n, d) => n + d.amount, 0);
    }
    case 'discover_shortfall': {
      // Hit the Mother Lode: "If the discovered card's mana value is less than 10, … equal to the difference."
      const mv = ctx.resolution?.discoveredMv;
      return mv === undefined ? 0 : Math.max(0, Number(e.n ?? 0) - mv);
    }
    case 'excess_this_way':
      return ctx.resolution?.excess ?? 0;
    case 'accepted_this_way':
      return ctx.resolution?.accepted ?? 0;
    case 'sticker_vowels':
      return ctx.resolution?.sticker ? uniqueVowels(ctx.resolution.sticker) : 0;
    case 'highest_chosen':
      return Math.max(0, ...Object.values(ctx.resolution?.numbers ?? {}));
    case 'distinct_names': {
      // All-Fates Scroll: "the number of differently named lands you control" (a face-down permanent has no name, CR 708.2).
      const f = e.filter as ObjectFilter;
      const names = g.zones.battlefield.map((id) => g.objects[id]!).filter((o) => !o.faceDown && matchesFilter(g, o, f, { controller: ctx.controller, source: ctx.source ?? null })).map((o) => chars(g, o).name);
      return new Set(names).size;
    }
    case 'moved_this_way': {
      const moved = movedThisWay(ctx, e);
      // Combustible Gearhulk: "the total mana value of those cards".
      if (e.stat === 'mana_value') return moved.reduce((n, m) => n + (g.objects[m.id] ? manaValueOf(g, g.objects[m.id]!) : 0), 0);
      // Foul Renewal: "the toughness of the card returned this way" — as it is now, in its new zone.
      if (e.stat === 'power' || e.stat === 'toughness') return moved.reduce((n, m) => n + (g.objects[m.id] ? Math.max(0, chars(g, g.objects[m.id]!)[e.stat as 'power' | 'toughness'] ?? 0) : 0), 0);
      return moved.length;
    }
    // Haliya: "the life you've gained this turn"; Neheb: "the life your opponents have lost this turn".
    case 'life_this_turn': {
      const damage = e.stat === 'damage' || e.stat === 'noncombat_damage';
      // Archfiend of Despair: "the life that player lost this turn".
      const players = e.player ? refPlayers(ctx, e.player) : e.who === 'you' ? [ctx.controller] : e.who === 'a_player' ? [...g.order] : g.order.filter((p) => p !== ctx.controller);
      // Counting what this resolution has just done too (CR 608.2h) — Essence Pulse: "You gain 2 life. Each creature gets
      // -X/-X until end of turn, where X is the amount of life you gained this turn."
      const fresh = unrecorded(ctx.events);
      const each = players.map((p) => (damage ? damageTaken(g, p, false, fresh, e.stat === 'noncombat_damage') : lifeChange(g, p, e.stat === 'lost' ? -1 : 1, false, fresh)));
      return e.who === 'an_opponent' || e.who === 'a_player' ? Math.max(0, ...each) : each.reduce((n, v) => n + v, 0);
    }
    case 'discarded_this_way': {
      // Seasoned Pyromancer: "For each nonland card discarded this way" — those of that kind.
      if (e.filter) {
        return (ctx.resolution?.moves ?? []).filter((m) => m.effect === 'discard' && m.from === 'hand' && g.objects[m.id] && matchesFilter(g, g.objects[m.id]!, e.filter as ObjectFilter, { controller: ctx.controller, source: ctx.source ?? null, anyZone: true })).length;
      }
      // Fanatic of the Harrowing: "If you discarded a card this way".
      if (e.mine) return ctx.resolution?.discarded?.[ctx.controller] ?? 0;
      // Windfall: "the greatest number of cards a player discarded this way"
      const counts = Object.values(ctx.resolution?.discarded ?? {});
      return e.max ? Math.max(0, ...counts) : counts.reduce((a, b) => a + b, 0);
    }
    case 'greatest': {
      // "the greatest power among creatures you control" — 0 when there are none.
      const zone = e.filter.zone ?? 'battlefield';
      const ids =
        zone === 'battlefield'
          ? g.zones.battlefield
          : zone === 'exile' || zone === 'command'
            ? g.zones[zone]
            : zone === 'stack'
              ? []
              : (e.filter.owner === 'you' ? [ctx.controller] : g.order).flatMap((p) => g.zones[zone][p] ?? []);
      let best = 0;
      for (const id of ids) {
        const o = g.objects[id]!;
        if (!matchesFilter(g, o, e.filter, { controller: ctx.controller, source, anyZone: zone !== 'battlefield' })) continue;
        const v = e.stat === 'power' ? power(g, o) : e.stat === 'toughness' ? toughness(g, o) : manaValueOf(g, o);
        if (v > best) best = v;
      }
      return best;
    }
    case 'votes':
      // CR 701.38: "for each death vote"
      return ctx.resolution?.votes?.[e.option] ?? 0;
    case 'die_result':
      // CR 706.2: the result of the roll this resolution made.
      return ctx.resolution?.dieResult ?? ctx.trigger?.dieResult ?? 0;
    case 'blockers': {
      // CR 702.23a: "for each creature blocking it beyond the first"
      const [o] = refObjects(ctx, e.of);
      const blocking = o && g.combat ? Object.entries(g.combat.blockers).filter(([id, bl]) => g.objects[id]?.zcc === bl.zcc && (bl.blocking === o.id || bl.alsoBlocking?.includes(o.id))).length : 0;
      return Math.max(0, blocking - (e.beyond ?? 0));
    }
    case 'entered_this_turn': {
      // Hobgoblin Bandit Lord: "the number of Goblins that entered the battlefield under your control this turn".
      return enteredThisTurn(g, ctx.controller, e.filter as ObjectFilter);
    }
    case 'card_types': {
      // Kefka, Court Mage: "for each card type among cards discarded this way".
      if (e.discardedThisWay) return new Set((ctx.resolution?.moves ?? []).filter((m) => m.effect === 'discard' && m.from === 'hand').flatMap((m) => m.types)).size;
      // "the number of card types among cards in your graveyard" / "in all graveyards" / "in your opponents' graveyards"
      const whose = e.whose === 'all' ? g.order : e.whose === 'opponents' ? g.order.filter((p) => p !== ctx.controller) : [ctx.controller];
      return new Set(whose.flatMap((p) => zoneList(g, 'graveyard', p)).flatMap((id) => faceOf(g, g.objects[id]!).types)).size;
    }
    case 'x':
      return e.doubledAtLeast !== undefined && ctx.x >= e.doubledAtLeast ? 2 * ctx.x : ctx.x;
    case 'event':
      // "that much", "that many": how much the trigger event was.
      return e.stat === 'power' ? (ctx.trigger?.power ?? 0) : (ctx.trigger?.amount ?? 0);
    case 'attacks_this_turn': {
      // Moraug: "for each time it has attacked this turn" — as this object (CR 400.7).
      const [o] = refObjects(ctx, e.of);
      return o ? attacksBy(g, o, unrecorded(ctx.events)).length : 0;
    }
    case 'counters_removed':
      // Coalition Relic: "for each charge counter removed this way"; Molten Hydra: those its cost removed.
      return ctx.resolution?.countersRemoved ?? ctx.resolution?.entry.costLKI?.countersRemoved ?? 0;
    case 'speed':
      // CR 702.179a: The Speed Demon: "where X is your speed".
      return g.players[ctx.controller]?.speed ?? 0;
    case 'flips_won':
      // Ral Zarek: "for each coin that comes up heads"; Goblin Traprunner: "For each flip you win, …".
      return (e.lost ? ctx.resolution?.flipsLost : ctx.resolution?.flipsWon) ?? 0;
    case 'party': {
      // CR 700.8: up to one each of Cleric, Rogue, Warrior and Wizard — the biggest such group.
      const roles = ['Cleric', 'Rogue', 'Warrior', 'Wizard'];
      const creatures = g.zones.battlefield
        .map((id) => g.objects[id]!)
        .filter((o) => o.controller === ctx.controller && chars(g, o).types.includes('Creature'))
        .map((o) => roles.filter((r) => chars(g, o).subtypes.includes(r)))
        .filter((rs) => rs.length);
      const best = (i: number, used: Set<string>): number =>
        i >= creatures.length ? 0 : Math.max(best(i + 1, used), ...creatures[i]!.filter((r) => !used.has(r)).map((r) => 1 + best(i + 1, new Set([...used, r]))));
      return Math.min(4, best(0, new Set()));
    }
    case 'life_lost':
      // CR 702.101a: the life lost so far as this resolves.
      return ctx.resolution?.lifeLost ?? 0;
    case 'opponents_attacked': {
      // Rose, Cutthroat Raider: "for each opponent you attacked" (this turn).
      if (e.thisTurn) return new Set(attacksMade(g, false, unrecorded(ctx.events)).flatMap((a) => (a.was && a.by === ctx.controller && a.target.kind === 'player' && a.target.player !== ctx.controller ? [a.target.player] : []))).size;
      // CR 702.121a: opponents (not planeswalkers or battles) you attacked with a creature this combat.
      const attacked = new Set<string>();
      for (const [id, a] of Object.entries(g.combat?.attackers ?? {})) {
        if (g.objects[id]?.controller === ctx.controller && a.target.kind === 'player' && a.target.player !== ctx.controller) attacked.add(a.target.player);
      }
      return attacked.size;
    }
    case 'cost_lki': {
      // CR 608.2h: "the sacrificed creature's power" — as it was when it was sacrificed.
      // A cost first; else what this resolution (or the one that created this reflexive ability) sacrificed.
      const lki = ctx.resolution?.entry.costLKI?.[e.cost] ?? ctx.resolution?.lkiThisWay?.[e.cost] ?? ctx.trigger?.lkiThisWay?.[e.cost];
      return lki?.reduce((n, x) => n + x[e.stat], 0) ?? 0;
    }
    case 'colors_spent':
      // CR 702.44a: colors of mana spent to cast it.
      return howCast(ctx)?.colors ?? 0;
    case 'paid_times':
      // "for each time its replicate cost was paid" (CR 702.56a), "… its squad cost was paid" (CR 702.157a)
      return (howCast(ctx)?.paid ?? []).filter((p) => p === e.cost).length;
    case 'kicks':
      // CR 702.33c: how many times the spell (or the permanent it became) was kicked.
      return howCast(ctx)?.kicks ?? (howCast(ctx)?.kicked ? 1 : 0);
    case 'total_power': {
      // Ghalta: "the total power of creatures you control"
      let n = 0;
      for (const id of g.zones.battlefield) {
        const o = g.objects[id]!;
        // Excalibur, Metalwork Colossus: "the total mana value of …".
        // Towering Titan: "the total toughness of other creatures you control".
        if (matchesFilter(g, o, e.filter, { controller: ctx.controller, source: ctx.source ?? null })) n += e.stat === 'mana_value' ? manaValueOf(g, o) : e.stat === 'toughness' ? Math.max(0, toughness(g, o)) : Math.max(0, power(g, o));
      }
      return n;
    }
    case 'commander_colors': {
      // War Room: "the number of colors in your commanders' color identity" (CR 903.4).
      const colors = new Set<string>();
      for (const o of Object.values(g.objects)) if (o.commander && o.owner === ctx.controller && !o.spellCopy) for (const c of g.cards[o.card]?.colorIdentity ?? []) colors.add(c);
      return colors.size;
    }
    case 'commander_casts':
      return Object.entries(g.commanderCasts).reduce((n, [id, k]) => n + (g.objects[id]?.owner === ctx.controller ? k : 0), 0);
    case 'cast_before': {
      // CR 702.40a (storm): the spells cast before it this turn — those ahead of its own cast in the turn's history, so
      // what was cast in response doesn't add to it, and it is still known if the spell has been countered since.
      const all = casts(g);
      const o = e.of.ref === 'self' ? ctx.source : refObjects(ctx, e.of)[0];
      // Which cast: the spell that triggered this ("Whenever you cast …, copy it for each … before it"), or this spell's.
      const spell = e.of.ref === 'trigger_object' ? ctx.trigger?.object : undefined;
      const at = spell ? castOf(all, spell) : o ? ownCast(all, o, e.of.ref === 'self' ? (ctx.sourceZcc ?? o.zcc) : o.zcc) : -1;
      if (at < 0) return 0;
      // Thousand-Year Storm: "each other instant and sorcery spell you've cast before it this turn".
      return all.slice(0, at).filter((c) => (!e.yours || c.player === ctx.controller) && castMatches(g, c, e.filter as ObjectFilter | undefined, { controller: ctx.controller, source: null })).length;
    }
    default:
      return 0;
  }
}

/**
 * Binds a filter's references to objects as an effect applies: "that shares a creature type with it" becomes those
 * creature types, "other than it" that object (CR 608.2h).
 */
export const PERMANENT_CARD_TYPES = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'];

export function bindFilter(ctx: EffectContext, f: ObjectFilter): ObjectFilter {
  if (f.controller === 'defending' && ctx.trigger?.object) f = boundDefender(ctx.g, f, ctx.trigger.object);
  // Fell the Mighty: "with power greater than target creature's power" — counted as the effect applies (CR 608.2h);
  // Day of Black Sun: "each creature with mana value X or less" — the X paid.
  const counted = (['power', 'toughness', 'manaValue'] as const).filter((k) => f[k] && (typeof f[k]!.n === 'object' || f[k]!.n === 'X'));
  if (counted.length) {
    const out: ObjectFilter = { ...f };
    for (const k of counted) out[k] = { ...f[k]!, n: f[k]!.n === 'X' ? ctx.x : amountOf(ctx, f[k]!.n) };
    return bindFilter(ctx, out);
  }
  // Bruenor Battlehammer: "for each Equipment attached to it" — the object the static ability is counting for.
  if (f.attachedTo === 'affected') {
    const { attachedTo: _a, ...rest } = f;
    const o = ctx.affected;
    return bindFilter(ctx, { ...rest, attachedToObject: o ? { id: o.id, zcc: o.zcc } : { id: '', zcc: -1 } });
  }
  // Blastfire Bolt: "all Equipment attached to that creature".
  if (f.attachedToRef) {
    const { attachedToRef, ...rest } = f;
    const o = refObjects(ctx, attachedToRef as Ref)[0];
    return bindFilter(ctx, { ...rest, attachedToObject: o && o.zone === 'battlefield' ? { id: o.id, zcc: o.zcc } : { id: '', zcc: -1 } });
  }
  // Witchbane Orb: "all Curses attached to you".
  if (f.attachedToPlayerRef) {
    const { attachedToPlayerRef, ...rest } = f;
    return bindFilter(ctx, { ...rest, attachedToPlayerId: refPlayers(ctx, attachedToPlayerRef as Ref)[0] ?? '\u0000none' });
  }
  // Within Range: "the number of creatures attacking them" — the player counted for.
  if (f.attackingPlayerRef) {
    const { attackingPlayerRef, ...rest } = f;
    return bindFilter(ctx, { ...rest, attackingPlayer: refPlayers(ctx, attackingPlayerRef as Ref)[0] ?? '\u0000none' });
  }
  // Patriarch's Bidding: "creature cards of a type chosen this way".
  if (f.subtypesChosenThisWay) {
    const { subtypesChosenThisWay: _c, ...rest } = f;
    return bindFilter(ctx, { ...rest, subtypes: [...new Set(ctx.resolution?.chosenTypes ?? [])].length ? [...new Set(ctx.resolution!.chosenTypes!)] : ['\u0000none'] });
  }
  if (f.sharesCreatureTypeWithSacrificed) {
    // Endemic Plague: the creature types of the creature sacrificed to cast it, as it last existed (CR 608.2h).
    const was = ctx.resolution?.entry.costLKI?.sacrificed?.[0] ?? ctx.resolution?.lkiThisWay?.sacrificed?.[0];
    const { sharesCreatureTypeWithSacrificed: _s, ...rest } = f;
    return bindFilter(ctx, { ...rest, sharesCreatureTypes: [...(was?.creatureTypes ?? [])] });
  }
  if (f.sharesCardTypeWithSacrificed) {
    // Braids: the card types of the permanent sacrificed first in this resolution, as it last existed (CR 608.2h).
    const was = ctx.resolution?.lkiThisWay?.sacrificed?.[0]?.types ?? [];
    const { sharesCardTypeWithSacrificed: _s, ...rest } = f;
    const types = PERMANENT_CARD_TYPES.filter((t) => was.includes(t));
    return bindFilter(ctx, { ...rest, types: rest.types ? rest.types.filter((t) => types.includes(t)) : types });
  }
  if (f.sharesCardTypeWith) {
    // Reality Scramble: "Put target permanent you own on the bottom of your library. Reveal cards … until you reveal a card
    // that shares a card type with that permanent." — the types it last had on the battlefield (CR 608.2h).
    const { sharesCardTypeWith, ...rest } = f;
    const [r] = refRefs(ctx, sharesCardTypeWith as Ref);
    const o = r ? (ctx.g.objects[r.id]?.zcc === r.zcc ? ctx.g.objects[r.id]! : asItLastWas(ctx.g, r)) : null;
    const types = o ? chars(ctx.g, o).types : [];
    return bindFilter(ctx, { ...rest, types: rest.types ? rest.types.filter((t) => types.includes(t)) : [...types] });
  }
  if (!f.sharesCreatureTypeWith && !f.otherThan && !f.sameNameAs && !f.differentNameAs && !f.radianceOf) return f;
  const out: ObjectFilter = { ...f };
  if (f.radianceOf) {
    const [o] = refObjects(ctx, f.radianceOf as Ref);
    out.radiance = o ? { id: o.id, colors: [...chars(ctx.g, o).colors] } : { id: '', colors: [] };
  }
  if (f.sameNameAs) {
    const [o] = refObjects(ctx, f.sameNameAs as Ref);
    out.sameName = o ? nameOf(ctx.g, o) : '\u0000';
  }
  if (f.differentNameAs) {
    const [o] = refObjects(ctx, f.differentNameAs as Ref);
    out.differentName = o ? nameOf(ctx.g, o) : '\u0000';
  }
  if (f.sharesCreatureTypeWith) {
    // Heirloom Blade: "a creature card that shares a creature type with it" — with the creature that died, as it was.
    const o = refAsLast(ctx, f.sharesCreatureTypeWith as Ref);
    out.sharesCreatureTypes = o ? [...creatureTypesOf(chars(ctx.g, o))] : [];
  }
  if (f.otherThan) {
    // (Martial Coup: every token it created.)
    const ids = refObjects(ctx, f.otherThan as Ref).map((o) => o.id);
    out.notObject = ids.length > 1 ? ids : (ids[0] ?? '');
  }
  return out;
}

/** "for each creature destroyed this way": what this resolution's destroy / exile / sacrifice / mill effects moved. */
export function movedThisWay(ctx: EffectContext, e: { how: string; types?: string[]; notTypes?: string[]; token?: boolean; subtypes?: string[]; other?: boolean; yours?: boolean; controlledBy?: Ref }): NonNullable<Resolution['moves']> {
  const how = e.how;
  // Thallid Omnivore: "Sacrifice another creature: … If a Saproling was sacrificed this way, …" — what the cost sacrificed.
  const paid = how === 'sacrificed' ? (ctx.resolution?.entry.costLKI?.sacrificed ?? []) : [];
  const fromCost = paid.map((s) => ({ id: '', effect: 'sacrifice', from: 'battlefield' as const, to: 'graveyard' as const, types: s.types ?? [], subtypes: s.subtypes ?? [], controller: ctx.controller, ...(s.token ? { token: true as const } : {}) }));
  return [...fromCost, ...(ctx.resolution?.moves ?? [])].filter((m) => {
    // Rise of the Witch-king: "If you sacrificed a creature this way" — only what this player sacrificed.
    if (e.yours && m.controller !== ctx.controller) return false;
    // Deadly Tempest: "the number of creatures they controlled that were destroyed this way" — each player's own.
    if (e.controlledBy && !refPlayers(ctx, e.controlledBy).includes(m.controller)) return false;
    const right =
      how === 'destroyed'
        ? m.effect === 'destroy' && m.from === 'battlefield'
        : how === 'exiled'
          ? m.to === 'exile'
          : how === 'sacrificed'
            ? /^sacrifice/.test(m.effect) && m.from === 'battlefield'
            : how === 'graveyard'
              ? m.to === 'graveyard'
              : how === 'returned'
                ? m.to === 'hand' && m.from === 'battlefield'
                : how === 'discarded'
                  ? m.effect === 'discard' && m.from === 'hand'
                  : how === 'library'
                    ? m.to === 'library'
                    : how === 'hand'
                      ? m.to === 'hand' && m.from !== 'battlefield'
                      : m.effect === 'mill' && m.from === 'library';
    // Arid Archway: "If another Desert was returned this way" — not the source itself.
    if (e.other && ctx.source && m.id === ctx.source.id) return false;
    if (e.subtypes && !e.subtypes.some((t) => (m.subtypes ?? []).includes(t))) return false;
    return right && (!e.types || e.types.some((t) => m.types.includes(t))) && !(e.notTypes ?? []).some((t) => m.types.includes(t)) && (e.token === undefined || Boolean(m.token) === e.token);
  });
}

export function amountOf(ctx: EffectContext, a: Amount | unknown): number {
  if (a === 'X') return ctx.x;
  if (typeof a === 'number') return a;
  if (a && typeof a === 'object' && 'kind' in a) {
    const e = a as AmountExpr;
    // "half X, rounded down", "half their life, rounded up" — the count is halved; "-X, where X is half …" then negates it.
    const base = count(ctx, e);
    const d = e.divisor ?? 2;
    const n = e.half ? (e.half === 'up' ? Math.ceil(base / d) : Math.floor(base / d)) : base;
    const out = n * (e.times ?? 1) + (e.plus ?? 0);
    return e.atMost !== undefined ? Math.min(out, e.atMost) : out;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

function contextFor(g: GameState, entry: StackEntry, r: Resolution, events: GameEvent[], answer?: ChoiceAnswer, node?: EffectNode): EffectContext {
  const sourceId = entry.kind === 'spell' ? entry.object : entry.source.id;
  const source = abilitySource(g, sourceId);
  const ctx: EffectContext = {
    g,
    // An effect done by another player as if they were "you" ("does the same").
    controller: (node?.asPlayer as PlayerId | undefined) ?? entry.controller,
    events,
    targets: r.targets,
    x: entry.x,
    memo: r.memo,
    resolution: r,
  };
  if (source) ctx.source = source;
  if (entry.kind === 'ability') {
    ctx.sourceZcc = entry.source.zcc;
    if (entry.trigger) ctx.trigger = entry.trigger;
  } else if (source) ctx.sourceZcc = source.zcc;
  if (answer) ctx.answer = answer;
  // Braids: "For each opponent who doesn't, that player loses 2 life" — that opponent.
  if (node?.eachPlayer) ctx.eachPlayer = node.eachPlayer as PlayerId;
  return ctx;
}

/**
 * CR 608.2b: as it starts to resolve, a spell or ability rechecks its targets.
 * Returns the targets still legal, or null if it had targets and none are legal.
 */
export function recheckTargets(g: GameState, entry: StackEntry): TargetRef[][] | null {
  const program = entry.program!;
  // Nothing targeted: keep any objects it was bound to (a delayed trigger, CR 603.7c).
  if (program.specs.length === 0) return entry.targets;
  const sourceId = entry.kind === 'spell' ? entry.object : entry.source.id;
  const source = abilitySource(g, sourceId) ?? null;
  let chosen = 0;
  let legal = 0;
  // CR 608.2b: "with mana value X or less" — the X it was cast or activated with.
  const out = checkingOnResolution(() => targetingAs(entry.kind === 'ability', () => withTriggerInfo(entry.kind === 'ability' ? entry.trigger : undefined, () =>
    withPriorTargets(entry.targets, () => withTargetX(entry.x, () =>
      program.specs.map((spec, i) =>
        (entry.targets[i] ?? []).filter((t) => {
          chosen++;
          const ok = isLegalTarget(g, entry.controller, spec, t, source);
          if (ok) legal++;
          return ok;
        }),
      ),
    )),
  )));
  // Gilded Drake: "This ability still resolves if its target becomes illegal."
  return chosen > 0 && legal === 0 && !program.specs.some((s) => s.stillResolves) ? null : out;
}

export function startResolution(g: GameState, entry: StackEntry, targets: TargetRef[][]): void {
  const lki: Record<ObjectId, PlayerId> = {};
  for (const list of targets) for (const t of list) if (t.kind === 'object' && g.objects[t.id]) lki[t.id] = g.objects[t.id]!.controller;
  // "that land's controller" after the enchanted land is destroyed mid-resolution.
  const src = entry.kind === 'spell' ? g.objects[entry.object] : g.objects[entry.source.id];
  const att = src?.attachedTo ? g.objects[src.attachedTo.id] : undefined;
  if (att && att.zcc === src!.attachedTo!.zcc && lki[att.id] === undefined) lki[att.id] = att.controller;
  g.resolving = { entry, effects: plainCopy(entry.program!.effects), index: 0, memo: {}, targets, lki };
  // "If this is the second time this ability has resolved this turn": this resolution counts (a copy is the same ability).
  if (entry.kind === 'ability' && JSON.stringify(entry.program!.effects).includes('"ability_resolutions"')) {
    const key = `${entry.source.id}:${entry.source.zcc}:${entry.text}`;
    const counts = (g.turnLog.abilityResolutions ??= {});
    g.resolving.abilityCount = counts[key] = (counts[key] ?? 0) + 1;
  }
}

/**
 * Runs the resolving entry's effects in order (CR 608.2c) until it finishes or an effect
 * needs a player's choice. Returns true when every effect has been carried out.
 */
export function runResolution(g: GameState, events: GameEvent[], answer?: ChoiceAnswer): boolean {
  const r = g.resolving!;
  const entry = r.entry;
  let pendingAnswer = answer;
  while (r.index < r.effects.length) {
    const node = r.effects[r.index]!;
    const result = runEffect(node, contextFor(g, entry, r, events, pendingAnswer, node));
    pendingAnswer = undefined;
    if (typeof result === 'object' && 'ask' in result) {
      g.pending = result.ask;
      return false;
    }
    if (typeof result === 'object' && 'expand' in result) {
      // What an effect done "as" another player expands into is done by them too.
      const as = node.asPlayer;
      const each = node.eachPlayer;
      const expanded = as ? result.expand.map((e) => (e.asPlayer ? e : { ...e, asPlayer: as })) : result.expand;
      r.effects.splice(r.index, 1, ...(each ? expanded.map((e) => (e.eachPlayer ? e : { ...e, eachPlayer: each })) : expanded));
      r.memo = {};
      continue;
    }
    r.index++;
    r.memo = {};
    if (g.over) break;
  }
  g.resolving = null;
  return true;
}

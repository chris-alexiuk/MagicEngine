import { cloneState } from './clone.js';
import { activationProhibited } from './cast-bans.js';
import type { ActivatedAbility, AddManaEffect, EffectNode, ManaSpend } from '@mtg/schema';
import { anyManaTriggers, canActivateTapAbilities, colorsAmong, hasType, isBasicLand, manaAbilities, manaMultipliers, matchesFilter, once, SHADOW, staticsOf, triggersOf, withStableChars } from './characteristics.js';
import type { ObjectFilter } from '@mtg/schema';
import { evalCondition } from './conditions.js';
import { amountOf } from './resolve.js';
import { anyColorChoices, branchNow, MANA_COLORS, type ManaCost, manaOnly, manaOption, parseManaCost, shortfall } from './mana.js';
import { addedAsTapped, bonusManaChoices, manaBonusAsks, manaTriggered, revealCostCandidates, runManaAbility } from './payment.js';
import { playerRule } from './player-rules.js';
import { cantLoseLife } from './quantities.js';
import { lookingAhead } from './instead.js';
import { RulesError } from './types.js';
import { anyColorCost, asThoughAnyColor, canSpend, OTHER_PURPOSE, spendablePool, type ManaPurpose } from './spending.js';
import type { CostChoices, GameEvent, GameObject, GameState, ManaColor, ObjectId, PlayerId } from './types.js';

export interface PlannedActivation {
  object: ObjectId;
  ability: number;
  choice?: number | ManaColor;
  /** The type of the mana a "tapped for mana" trigger adds on top, where there is a choice (Kinnan with a Signet). */
  bonus?: (number | ManaColor)[];
  /** Metalworker: the cards it reveals. */
  costs?: CostChoices;
}

interface Mode {
  ability: number;
  mana: ManaColor[];
  choice?: number | ManaColor;
  /** It costs more than a tap: used after what doesn't, and activated last (a Treasure sacrificed is one artifact fewer to count). */
  dear?: true;
  /** Life it takes, paid or lost. */
  life?: number;
  /** What a choice about mana added on top has to be for this (Kinnan). */
  bonus?: (number | ManaColor)[];
}

/** One permanent that can tap for mana, and every way it can do so. A permanent taps only once. */
interface Source {
  object: ObjectId;
  modes: Mode[];
}

/**
 * A mana ability's effects as they would run right now. "{T}: Add {C}. If you control an Urza's Mine and an Urza's
 * Power-Plant, add {C}{C}{C} instead." (and Incubation Druid's "add three mana of that type instead") is one "if": as
 * the ability resolves it becomes whichever of the two holds, so that is what a payment can count on.
 */
function effectsNow(g: GameState, player: PlayerId, o: GameObject, ab: ActivatedAbility): EffectNode[] {
  const only = ab.effects.length === 1 ? ab.effects[0]! : null;
  return (only && branchNow(g, player, o, only)) ?? ab.effects;
}

/**
 * The permanents that can make mana for this. By itself only those that do nothing but tap for it; with `dear`, those too
 * that are sacrificed for it, take life, or make an amount that is counted — as long as making some of it doesn't change
 * what the others make.
 */
function manaSources(g: GameState, player: PlayerId, exclude: readonly ObjectId[], purpose: ManaPurpose, skipped?: { any: boolean }, dear = false): Source[] {
  const out: Source[] = [];
  // CR 106.12b: Nyxbloom Ancient's "three times as much".
  const mult = manaMultipliers(g, player);
  const damped = staticsOf(g, 'lands_make_colorless').length > 0;
  const extra = dear && addsAsTapped(g, player);
  for (const id of g.zones.battlefield) {
    const o = g.objects[id]!;
    // Virtue of Strength: "If you tap a basic land for mana" — only for those.
    const times = mult.basicLand === 1 || o.controller !== player ? mult.any : mult.any * (isBasicLand(g, o) ? mult.basicLand : 1);
    const doubled = (mana: ManaColor[]) => (times === 1 ? mana : Array.from({ length: times }, () => mana).flat());
    // Damping Sphere: a land tapped for two or more mana makes {C} instead.
    const many = (mana: ManaColor[]) => (!damped || doubled(mana).length < 2 || !hasType(g, o, 'Land') ? doubled(mana) : Array.from({ length: mana.length >= 2 ? times : 1 }, () => 'C' as ManaColor));
    if (o.controller !== player || exclude.includes(id) || activationProhibited(g, player, o, true)) continue;
    const taps = !o.tapped && canActivateTapAbilities(g, o);
    if (!taps && !dear) continue;
    const modes: Mode[] = [];
    manaAbilities(g, o).forEach((ab, ability) => {
      // Only simple "{T}: Add …" abilities are planned for here; the rest are tried one at a time when these fall short
      // (planByTrying).
      // CR 602.5d: "Activate only as a sorcery" can't be activated while a spell or ability is being paid for.
      const now = effectsNow(g, player, o, ab);
      if (dear) {
        const found = dearModes(g, player, o, ab, now, purpose, taps)?.map((m) => ({ ...m, ability, mana: ab.cost.tap ? many(m.mana) : m.mana }));
        const whole = found && ab.cost.tap && extra ? withAdded(g, o, found) : found;
        if (whole) modes.push(...whole);
        else if (skipped) skipped.any = true;
        return;
      }
      if (!ab.cost.tap || ab.cost.mana || ab.cost.untap || ab.cost.other || now.length !== 1 || ab.oncePerTurn || ab.timing === 'sorcery') {
        if (skipped) skipped.any = true;
        return;
      }
      // CR 602.5b: "Activate only if you control a Swamp."
      if (ab.activateIf && !evalCondition(ab.activateIf, { g, controller: player, source: o, events: [], targets: [], x: 0, memo: {} })) return;
      const effect = now[0] as AddManaEffect;
      if (effect.type !== 'add_mana' || effect.times !== undefined || effect.eachColor) {
        if (skipped) skipped.any = true;
        return;
      }
      // CR 106.6: restricted mana only helps when it can be spent on this.
      if (effect.spend && !canSpend(g, player, effect.spend, purpose, o)) return;
      if (effect.anyColor) {
        for (const c of anyColorChoices(g, player, effect.identity, effect, o)) {
          modes.push({ ability, mana: many(Array.from({ length: effect.anyColor }, () => c)), choice: c });
        }
      } else {
        const options = effect.options ?? [];
        options.forEach((opt, i) => {
          const mana = manaOption(opt, o);
          if (mana) modes.push({ ability, mana: many(mana), ...(options.length > 1 ? { choice: i } : {}) });
        });
      }
    });
    if (modes.length) out.push({ object: id, modes });
  }
  return out;
}

/** Whether anything adds mana as this player taps their permanents (Kinnan, a Wild Growth; not somebody else's Kinnan). */
const addsAsTapped = (g: GameState, player: PlayerId): boolean =>
  anyManaTriggers(g) && once(g, `adds ${player}`, () => Boolean(g.manaTriggers?.some((f) => f.turn === g.turn)) || g.zones.battlefield.some((id) => g.objects[id]!.controller === player && manaAbilities(g, g.objects[id]!).length > 0 && manaTriggered(g, g.objects[id]!)));

/** The same with what is added on top as the permanent is tapped. */
function withAdded(g: GameState, o: GameObject, modes: readonly Mode[]): Mode[] | null {
  const out: Mode[] = [];
  for (const m of modes) {
    const ways = addedAsTapped(g, o, m.mana);
    if (!ways) return null;
    out.push(...ways.map((w) => ({ ...m, mana: [...m.mana, ...w.mana], ...(w.bonus ? { bonus: w.bonus } : {}) })));
  }
  return out;
}

/** What a mana ability would make, where that can be told from its text and the state as it is; null where it has to be tried. */
function dearModes(g: GameState, player: PlayerId, o: GameObject, ab: ActivatedAbility, now: readonly EffectNode[], purpose: ManaPurpose, taps: boolean): Omit<Mode, 'ability'>[] | null {
  const other = ab.cost.other ?? [];
  const [add, ...more] = now.filter((e) => e.type === 'add_mana') as AddManaEffect[];
  const rest = now.filter((e) => e.type !== 'add_mana');
  // What is never activated to pay for something without being asked to (`tries` leaves the same ones out): it takes a choice, or
  // could be done again and again.
  if (ab.timing === 'sorcery' || ab.cost.untap || ab.oncePerTurn || ab.maxPerTurn || (ab.cost.tap && !taps) || !add || add.combination) return [];
  const shows = other.some((c) => c.type === 'reveal_from_hand' && c.amount === 'any');
  if (!other.every((c) => c.type === 'sacrifice_self' || (c.type === 'pay_life' && typeof c.amount === 'number') || (c.type === 'reveal_from_hand' && c.amount === 'any'))) return [];
  if (!ab.cost.tap && !other.some((c) => c.type === 'sacrifice_self')) return [];
  if (ab.cost.mana || shows || more.length || add.produced) return null;
  const dear = other.length > 0 || rest.length > 0;
  if (dear && ab.activateIf) return null;
  let life = 0;
  for (const c of other) {
    if (c.type === 'sacrifice_self') continue;
    if (cantLoseLife(g, player) || playerRule(g, player, 'life_cant_change')) return [];
    life += Number(c.amount);
  }
  for (const e of rest) {
    if (!LOSES_LIFE.has(e.type) || typeof (e.amount ?? 0) !== 'number') return null;
    life += Number(e.amount ?? 0);
  }
  if (ab.activateIf && !evalCondition(ab.activateIf, { g, controller: player, source: o, events: [], targets: [], x: 0, memo: {} })) return [];
  // (Mana that can't be spent on this can still bring some that can: Kinnan again.)
  if (add.spend && !canSpend(g, player, add.spend, purpose, o)) return ab.cost.tap && addsAsTapped(g, player) && manaTriggered(g, o) ? null : [];
  const extras = { ...(dear ? { dear: true as const } : {}), ...(life ? { life } : {}) };
  if (add.eachColor) return add.colorsAmong ? [{ mana: colorsAmong(g, player, add.colorsAmong, o) as ManaColor[], ...extras }].filter((m) => m.mana.length) : null;
  let times = 1;
  if (add.times !== undefined) {
    // (What is counted may be what gets tapped, or what the ability's own cost is.)
    const kind = typeof add.times === 'object' ? add.times.kind : 'number';
    if (!COUNTED.has(kind) || dear || JSON.stringify(add.times).includes('tapped') || ((add.options?.length ?? 0) > 1 && !add.allOne)) return null;
    times = Math.max(0, amountOf({ g, controller: player, source: o, events: [], targets: [], x: 0, memo: {} }, add.times));
    if (!times) return [];
  }
  const all = (mana: ManaColor[]): ManaColor[] => Array.from({ length: times }, () => mana).flat();
  if (add.anyColor) return anyColorChoices(g, player, add.identity, add, o).map((c) => ({ mana: all(Array.from({ length: add.anyColor! }, () => c)), choice: c, ...extras }));
  const options = add.options ?? [];
  return options.flatMap((opt, i) => {
    const mana = manaOption(opt, o);
    return mana?.length ? [{ mana: all(mana), ...(options.length > 1 ? { choice: i } : {}), ...extras }] : [];
  });
}
const LOSES_LIFE: ReadonlySet<string> = new Set(['deal_damage', 'gain_life', 'lose_life', 'skip_untap']);
/** Amounts that tapping permanents for mana doesn't change. */
const COUNTED: ReadonlySet<string> = new Set(['number', 'count', 'counters', 'stat', 'greatest', 'cards', 'devotion', 'distinct_powers', 'creature_types_among', 'life', 'life_this_turn', 'drawn_this_turn']);

const flexibility = (s: Source) => new Set(s.modes.flatMap((m) => m.mana)).size;
const toActivation = (s: Source, m: Mode): PlannedActivation => ({
  object: s.object,
  ability: m.ability,
  ...(m.choice !== undefined ? { choice: m.choice } : {}),
  ...(m.bonus ? { bonus: m.bonus } : {}),
});

/**
 * Picks permanents to tap for a cost, beyond what's already in the pool.
 * Greedy: the scarcest colors first, each paid by the least flexible source,
 * then generic mana from whatever is left. Returns null if the cost can't be met.
 */
/** `exclude`: permanents that can't be tapped for mana here (their own cost taps or sacrifices them). */
/** `purpose`: what the mana is for, which decides whether restricted mana can help (CR 106.6). */
/**
 * CR 107.4f: the ways to pay a cost's Phyrexian symbols with life — the indices of those paid with 2 life each, fewest first
 * (CR 119.4: only with that much life; CR 119.8: not if the life total can't change). K'rrik, Son of Yawgmoth: "For each {B}
 * in a cost, you may pay 2 life rather than pay that mana." — its {B} symbols are Phyrexian too.
 */
export function phyrexianLifeOptions(g: GameState, player: PlayerId, cost: ManaCost): number[][] {
  const n = cost.phyrexian.length;
  const ps = g.players[player];
  const most = !ps || playerRule(g, player, 'life_cant_change') || cantLoseLife(g, player) ? 0 : Math.floor(Math.max(0, ps.life) / 2);
  const out: number[][] = [];
  // Symbols that are the same can be paid either way alike: only how many of each kind matters.
  const kinds = new Map<string, number[]>();
  cost.phyrexian.forEach((c, i) => kinds.set(c.join('/'), [...(kinds.get(c.join('/')) ?? []), i]));
  const groups = [...kinds.values()];
  const walk = (k: number, picked: number[]) => {
    if (picked.length > most) return;
    if (k === groups.length) {
      out.push(picked);
      return;
    }
    for (let m = 0; m <= groups[k]!.length; m++) walk(k + 1, [...picked, ...groups[k]!.slice(0, m)]);
  };
  if (n) walk(0, []);
  return out.sort((a, b) => a.length - b.length);
}

/**
 * K'rrik, Son of Yawgmoth: the cost with its {B} symbols Phyrexian (each payable with 2 life instead). Defiler of Vigor: one
 * {G} of a green permanent spell, for each Defiler.
 */
export function withPlayerPhyrexian(g: GameState, player: PlayerId, cost: ManaCost, purpose: ManaPurpose = OTHER_PURPOSE): ManaCost {
  let out = cost;
  const convert = (color: ManaColor, n: number) => {
    const have = out.specific[color] ?? 0;
    const k = Math.min(have, n);
    if (k > 0) out = { ...out, specific: { ...out.specific, [color]: have - k }, phyrexian: [...out.phyrexian, ...Array.from({ length: k }, () => [color])] };
  };
  if (purpose.kind === 'spell') {
    for (const [src, a] of staticsOf(g, 'phyrexian_grant')) {
      if (src.zone !== 'battlefield' || src.controller !== player) continue;
      const e = a.effect as unknown as { filter: ObjectFilter; color: ManaColor };
      if (matchesFilter(g, purpose.object, e.filter, { controller: player, source: src, anyZone: true })) convert(e.color, 1);
    }
  }
  if (playerRule(g, player, 'black_as_phyrexian')) convert('B', out.specific.B ?? 0);
  return out;
}

/**
 * CR 107.4f / 601.2h: how the player pays a cost's Phyrexian symbols — as they chose (`choice`, one entry per symbol), or
 * else mana when they can and 2 life for as few as they must. Makes `cost` the mana left to pay; returns the life to pay.
 */
export function settlePhyrexian(g: GameState, player: PlayerId, cost: ManaCost, choice: readonly ('life' | 'mana')[] | undefined, x: number, autoTapping: boolean, exclude: readonly ObjectId[] = [], purpose: ManaPurpose = OTHER_PURPOSE): number {
  const full = withPlayerPhyrexian(g, player, cost, purpose);
  if (!full.phyrexian.length) return 0;
  let life: number[] = [];
  if (choice) {
    if (choice.length !== full.phyrexian.length) throw new RulesError(`Say how to pay each of the ${full.phyrexian.length} Phyrexian mana symbols: with mana or 2 life.`);
    life = choice.flatMap((c, i) => (c === 'life' ? [i] : []));
  } else {
    const payable = (c: ManaCost) => (autoTapping ? planManaOnly(g, player, c, x, exclude, purpose) !== null : (() => { const need = shortfall(spendablePool(g, player, purpose), c, x); return Boolean(need && !need.specific.length && !need.generic); })());
    life = phyrexianLifeOptions(g, player, full).find((opt) => payable(manaOnly(full, opt))) ?? [];
  }
  Object.assign(cost, manaOnly(full, life));
  return 2 * life.length;
}

export function planAutoTap(g: GameState, player: PlayerId, cost: ManaCost, x = 0, exclude: readonly ObjectId[] = [], purpose: ManaPurpose = OTHER_PURPOSE): PlannedActivation[] | null {
  // CR 107.4f: Phyrexian symbols — mana if that's payable, else 2 life for as few of them as needed.
  const phy = withPlayerPhyrexian(g, player, cost, purpose);
  if (phy.phyrexian.length) {
    // The rest is mana only: converting it again (K'rrik, Defiler of Vigor) would never end.
    for (const life of phyrexianLifeOptions(g, player, phy)) {
      const plan = planManaOnly(g, player, manaOnly(phy, life), x, exclude, purpose);
      if (plan) return plan;
    }
    return null;
  }
  return planManaOnly(g, player, cost, x, exclude, purpose);
}

/** planAutoTap for a cost already settled to mana only (no Phyrexian symbols left to convert). */
export function planManaOnly(g: GameState, player: PlayerId, cost: ManaCost, x: number, exclude: readonly ObjectId[], purpose: ManaPurpose): PlannedActivation[] | null {
  // CR 609.4b: "as though it were mana of any color" — any mana pays its colored symbols.
  const anyColor = asThoughAnyColor(g, player, purpose);
  if (anyColor) cost = anyColorCost(cost, anyColor);
  // The same cost is planned for many times while the legal actions are listed: for each way to cast a card, each card
  // that costs the same. What it's for matters only where some mana can be spent on some things and not on others.
  const out = exclude.filter((id, i) => exclude.indexOf(id) === i && g.objects[id] && manaAbilities(g, g.objects[id]!).length).sort();
  const key = `plan ${player} ${JSON.stringify(cost)} ${x} ${out.join()} ${spendKey(g, player, purpose)}${yesOrNo ? '?' : ''}`;
  return once(g, key, () => planFor(g, player, cost, x, out, purpose));
}

const RESTRICTIONS = new WeakMap<object, ManaSpend[]>();
/** Every "Spend this mana only …" in what an ability does. */
function restrictionsIn(effects: readonly EffectNode[]): ManaSpend[] {
  let out = RESTRICTIONS.get(effects);
  if (out) return out;
  const found: ManaSpend[] = [];
  const walk = (e: unknown): void => {
    if (!e || typeof e !== 'object') return;
    for (const [k, v] of Object.entries(e)) {
      if (k === 'spend') found.push(v as ManaSpend);
      else walk(v);
    }
  };
  walk(effects);
  out = found;
  if (Object.isFrozen(effects)) RESTRICTIONS.set(effects, out);
  return out;
}

/** What this payment is for, as far as this player's mana can tell: which of the restrictions on it let it be spent here (CR 106.6). */
function spendKey(g: GameState, player: PlayerId, purpose: ManaPurpose): string {
  const { limits, reveals } = once(g, `spends ${player}`, () => {
    const limits: { spend: ManaSpend | undefined; source: GameObject | null }[] = (g.players[player]?.restricted ?? []).map((r) => ({ spend: r.spend, source: r.source ? (g.objects[r.source.id] ?? null) : null }));
    let reveals = false;
    const note = (effects: readonly EffectNode[], source: GameObject): void => {
      for (const spend of restrictionsIn(effects)) limits.push({ spend, source });
    };
    for (const id of g.zones.battlefield) {
      const o = g.objects[id]!;
      if (o.controller === player) {
        for (const ab of manaAbilities(g, o)) {
          note(ab.effects, o);
          // (Metalworker doesn't show the card being cast.)
          if (ab.cost.other?.some((c) => c.type === 'reveal_from_hand')) reveals = true;
        }
      }
    }
    for (const [o, a] of triggersOf(g, 'tapped_for_mana')) if (o.zone === 'battlefield') note(a.effects, o);
    return { limits, reveals };
  });
  if (!limits.length && !reveals) return '';
  return limits.map((l) => (canSpend(g, player, l.spend, purpose, l.source) ? '1' : '0')).join('') + (reveals && purpose.kind === 'spell' ? ` ${purpose.object.id}` : '');
}

/** While the legal actions are listed it matters only whether a cost can be paid, not how. */
let yesOrNo = false;
/** Whether nobody will read why something can't be done, only that it can't. */
export const onlyWhether = (): boolean => yesOrNo;
export function askingWhether<T>(run: () => T): T {
  const was = yesOrNo;
  yesOrNo = true;
  try {
    return run();
  } finally {
    yesOrNo = was;
  }
}

function planFor(g: GameState, player: PlayerId, cost: ManaCost, x: number, exclude: readonly ObjectId[], purpose: ManaPurpose): PlannedActivation[] | null {
  const skipped = { any: false };
  const quick = planQuick(g, player, cost, x, exclude, purpose, skipped);
  // Mana the quick plan can't count on: abilities it leaves out (Bloom Tender, a Signet, a Treasure), and mana added
  // when a permanent is tapped for mana (Kinnan). Only then is it worth trying them one at a time.
  if (cost.unsupported.length) return quick;
  // With mana being added as permanents are tapped, the quick plan would tap more than it needs: one at a time instead.
  const extra = addsAsTapped(g, player);
  if (quick ? yesOrNo || !(extra && quick.length > 1) : !(skipped.any || extra)) return quick;
  {
    const more = { any: false };
    const plan = planQuick(g, player, cost, x, exclude, purpose, more, true);
    if (plan || !more.any) {
      if (SHADOW) checkPlan(g, player, cost, x, exclude, purpose, plan, extra);
      return plan ?? quick;
    }
  }
  if (!quick && outOfReach(g, player, cost, x, purpose)) {
    if (SHADOW && lookingAhead(() => planByTrying(g, player, cost, x, exclude, purpose, extra))) throw new Error('a cost said to be out of reach can be paid');
    return null;
  }
  // (On a copy, to see what comes of it: nobody is asked anything there.)
  const before = SHADOW ? JSON.stringify(g.objects) : '';
  const plan = lookingAhead(() => planByTrying(g, player, cost, x, exclude, purpose, extra)) ?? quick;
  if (SHADOW && JSON.stringify(g.objects) !== before) throw new Error('trying mana abilities out changed the game itself');
  return plan;
}

/** (Tests, fuzz.) A plan worked out without trying it covers the cost when it is; and where there is none, trying finds none. */
function checkPlan(g: GameState, player: PlayerId, cost: ManaCost, x: number, exclude: readonly ObjectId[], purpose: ManaPurpose, plan: PlannedActivation[] | null, extra: boolean): void {
  lookingAhead(() => {
    if (!plan) {
      const found = planByTrying(g, player, cost, x, exclude, purpose, extra);
      if (found) throw new Error(`a cost said to be out of reach can be paid: ${JSON.stringify(cost)} with ${found.map((s) => g.objects[s.object]!.card).join(', ')}`);
      return;
    }
    const { state, whole } = sandbox(g);
    whole();
    for (const s of plan) runManaAbility(state, player, s.object, s.ability, s.choice, [], s.costs ?? {}, s.bonus ?? []);
    const left = shortfall(spendablePool(state, player, purpose), cost, x);
    if (!left || left.specific.length || left.generic) throw new Error(`a plan falls short: ${JSON.stringify(cost)} with ${plan.map((s) => g.objects[s.object]!.card).join(', ')}`);
  });
}

/**
 * Whether a cost takes more mana than all of a player's mana abilities make together, whatever they can be spent on and
 * in whatever order: then there is nothing to try. (Where that can't be told from their text, it isn't.)
 */
function outOfReach(g: GameState, player: PlayerId, cost: ManaCost, x: number, purpose: ManaPurpose): boolean {
  const most = once(g, `most ${player}`, () => {
    if (staticsOf(g, 'lands_make_colorless').length) return null;
    const mult = manaMultipliers(g, player);
    const times = mult.any * mult.basicLand;
    const extra = addsAsTapped(g, player);
    const made = { all: 0, of: new Map<string, number>() };
    for (const id of g.zones.battlefield) {
      const o = g.objects[id]!;
      if (o.controller !== player) continue;
      for (const ab of manaAbilities(g, o)) {
        if (ab.cost.tap && o.tapped) continue;
        for (const e of ab.effects) {
          if (PLAIN.has(e.type) && e.type !== 'add_counters') continue;
          const add = e as AddManaEffect;
          if (add.type !== 'add_mana' || add.combination || add.produced) return null;
          let n = times;
          if (add.times !== undefined) {
            // (An amount that nothing done for mana makes larger.)
            const by = add.times as { kind?: string; filter?: ObjectFilter };
            if (!STEADY.has(by.kind ?? '') || by.filter?.zone || JSON.stringify(by).includes('tapped')) return null;
            n *= Math.max(0, amountOf({ g, controller: player, source: o, events: [], targets: [], x: 0, memo: {} }, add.times));
          }
          const each: ManaColor[][] = add.eachColor
            ? add.colorsAmong ? [colorsAmong(g, player, add.colorsAmong, o) as ManaColor[]] : []
            : add.anyColor
              ? MANA_COLORS.map((c) => Array.from({ length: add.anyColor! }, () => c))
              : (add.options ?? []).map((opt) => manaOption(opt, o) ?? []);
          if (!each.length) return null;
          let ways = each.map((m) => Array.from({ length: n }, () => m).flat());
          if (extra && ab.cost.tap) {
            const more = ways.map((m) => addedAsTapped(g, o, m)?.map((w) => [...m, ...w.mana]));
            if (more.some((m) => !m)) return null;
            ways = more.flatMap((m) => m!);
          }
          made.all += Math.max(0, ...ways.map((m) => m.length));
          for (const c of MANA_COLORS) {
            const k = Math.max(0, ...ways.map((m) => m.filter((s) => s === c).length));
            if (k) made.of.set(c, (made.of.get(c) ?? 0) + k);
          }
        }
      }
    }
    return made;
  });
  if (!most || cost.hybrid.some((h) => h.includes('2'))) return false;
  const pool = spendablePool(g, player, purpose);
  const need = shortfall(pool, cost, x);
  if (!need) return false;
  return need.specific.length + need.generic > most.all || MANA_COLORS.some((c) => (cost.specific[c] ?? 0) - pool[c] > (most.of.get(c) ?? 0));
}

const STEADY: ReadonlySet<string> = new Set(['count', 'counters', 'stat', 'greatest', 'devotion', 'distinct_powers', 'creature_types_among']);

/** What else a mana ability may do that touches nothing but players and what is on the battlefield. */
const PLAIN: ReadonlySet<string> = new Set(['deal_damage', 'gain_life', 'lose_life', 'skip_untap', 'add_counters', 'remove_counters']);

/**
 * A copy of the game to try mana abilities on. The cards in libraries, hands, graveyards and exile — nearly all there are —
 * are the game's own, not copies: such an ability (PLAIN) changes none of them. One that might gets copies first (`whole`).
 */
function sandbox(g: GameState): { state: GameState; whole: () => void } {
  const { cards, objects, ...rest } = g;
  const own: Record<ObjectId, GameObject> = { ...objects };
  const lent: ObjectId[] = [];
  for (const id in own) {
    const o = own[id]!;
    if (o.zone === 'library' || o.zone === 'hand' || o.zone === 'graveyard' || o.zone === 'exile') lent.push(id);
    else own[id] = cloneState(o);
  }
  const state = { ...cloneState(rest), cards, objects: own } as GameState;
  return { state, whole: () => void lent.splice(0).forEach((id) => (own[id] = cloneState(own[id]!))) };
}

/** The quick plan: only abilities that are just "{T}: Add …", counted from their text. */
function planQuick(g: GameState, player: PlayerId, cost: ManaCost, x: number, exclude: readonly ObjectId[], purpose: ManaPurpose, skipped?: { any: boolean }, dear = false): PlannedActivation[] | null {
  const need = shortfall(spendablePool(g, player, purpose), cost, x);
  if (!need) return null;
  // (The same sources for every card that is looked at, as long as each can spend the same mana.)
  const { sources, left, most: all } = once(g, `sources ${player} ${exclude.join()} ${spendKey(g, player, purpose)} ${dear}`, () => {
    const left = { any: false };
    const sources = manaSources(g, player, exclude, purpose, left, dear);
    return { sources, left: left.any, most: sources.reduce((n, s) => n + Math.max(...s.modes.map((m) => m.mana.length)), 0) };
  });
  if (left && skipped) skipped.any = true;
  if (need.specific.length + need.generic > all) return null;
  const used = new Set<ObjectId>();
  const plan: { step: PlannedActivation; dear: boolean }[] = [];
  let life = 0;
  const use = (s: Source, m: Mode): void => {
    used.add(s.object);
    plan.push({ step: toActivation(s, m), dear: Boolean(m.dear) });
    life += m.life ?? 0;
  };
  const cheap = (s: Source): number => (s.modes.some((m) => !m.dear) ? 0 : 1);
  const cheapFor = (s: Source, c: ManaColor): number => (s.modes.some((m) => !m.dear && m.mana.includes(c)) ? 0 : 1);
  let surplus = 0; // extra mana from a source tapped for a color (e.g. the second {C} from Sol Ring)

  const counts = new Map<ManaColor, number>();
  for (const c of need.specific) counts.set(c, (counts.get(c) ?? 0) + 1);
  const supply = (c: ManaColor) => sources.filter((s) => s.modes.some((m) => m.mana.includes(c))).length;
  const colors = [...counts.keys()].sort((a, b) => supply(a) - supply(b));

  for (const color of colors) {
    while (counts.get(color)! > 0) {
      const source = sources
        .filter((s) => !used.has(s.object) && s.modes.some((m) => m.mana.includes(color)))
        .sort((a, b) => cheapFor(a, color) - cheapFor(b, color) || flexibility(a) - flexibility(b))[0];
      if (!source) return null;
      const mode = source.modes
        .filter((m) => m.mana.includes(color))
        .sort((a, b) => Number(a.dear ?? false) - Number(b.dear ?? false) || b.mana.filter((c) => c === color).length - a.mana.filter((c) => c === color).length)[0]!;
      use(source, mode);
      // What else it makes pays for other colors still needed (a Simic Growth Chamber's {G}{U}), and the rest is generic mana.
      for (const c of mode.mana) {
        const still = counts.get(c) ?? 0;
        if (still > 0) counts.set(c, still - 1);
        else surplus++;
      }
    }
  }

  let generic = need.generic - surplus;
  // Generic mana from what makes the least first (a land before a Gilded Lotus), so little is left floating.
  const most = (s: Source) => Math.max(...s.modes.map((m) => m.mana.length));
  const rest = sources
    .filter((s) => !used.has(s.object))
    .sort((a, b) => cheap(a) - cheap(b) || most(a) - most(b) || flexibility(a) - flexibility(b));
  // A source that could make any color for generic mana makes one the player has a use for (what's left floating, a
  // Gilded Lotus's third mana, is then worth something): the colors of the cards they could still cast.
  let liked: Map<ManaColor, number> | null = null;
  const like = (m: Mode) => {
    if (!liked) {
      liked = new Map();
      const held = [...(g.zones.hand[player] ?? []), ...g.zones.command.filter((id) => g.objects[id]?.owner === player)];
      for (const id of held) for (const sym of (g.cards[g.objects[id]!.card]?.faces[0]?.manaCost ?? '').match(/[WUBRGC]/g) ?? []) liked.set(sym as ManaColor, (liked.get(sym as ManaColor) ?? 0) + 1);
    }
    return m.mana.reduce((n, c) => n + (liked!.get(c) ?? 0), 0);
  };
  for (const source of rest) {
    if (generic <= 0) break;
    const mode = [...source.modes].sort((a, b) => Number(a.dear ?? false) - Number(b.dear ?? false) || b.mana.length - a.mana.length || (source.modes.length > 1 ? like(b) - like(a) : 0))[0]!;
    use(source, mode);
    generic -= mode.mana.length;
  }
  // (With that little life left, what a player can still do depends on the order: tried out.)
  if (life >= (g.players[player]?.life ?? 0) && life > 0) {
    if (skipped) skipped.any = true;
    return null;
  }
  return generic <= 0 ? plan.sort((a, b) => Number(a.dear) - Number(b.dear)).map((p) => p.step) : null;
}

/** A mana ability the engine can activate without asking anything, and the ways to (a color, or which of its options). */
interface Try {
  object: ObjectId;
  ability: number;
  choices: (number | ManaColor | undefined)[];
  /** The colors a choice makes, as far as its text says (a counted amount makes at least one of these). */
  colors: (choice: number | ManaColor | undefined) => ManaColor[];
  /** "{1}, {T}: Add {G}{U}." — mana to pay first. */
  mana?: string;
  /** Metalworker: what it could reveal. */
  shows?: ObjectId[];
  /** What it does besides adding mana may change cards that aren't on the battlefield (Chromatic Sphere draws one). */
  wide?: true;
  /** It costs more than a tap (a Treasure is sacrificed, a pain land deals damage): used after the ones that don't. */
  dear: boolean;
  /**
   * Its own mana can't be spent on this (CR 106.6), but tapping it for mana adds mana that can: Kinnan's "one mana of
   * any type that permanent produced" has no restriction of its own. Tried last, and kept only if it helped.
   */
  onlyForBonus?: true;
}

function tries(g: GameState, player: PlayerId, exclude: readonly ObjectId[], purpose: ManaPurpose, done: ReadonlySet<string>, extra = false): Try[] {
  const out: Try[] = [];
  for (const id of g.zones.battlefield) {
    const o = g.objects[id]!;
    if (o.controller !== player || exclude.includes(id) || activationProhibited(g, player, o, true)) continue;
    manaAbilities(g, o).forEach((ab, ability) => {
      if (done.has(`${id}:${ability}`) || ab.cost.untap || ab.oncePerTurn || ab.maxPerTurn || ab.timing === 'sorcery') return;
      // Its own cost must use it up — it taps, or it's sacrificed — and ask for nothing else.
      const other = ab.cost.other ?? [];
      // Mana Confluence, Horizon Canopy: "{T}, Pay 1 life: …" — while there is life to spare.
      const life = other.reduce((n, c) => n + (c.type === 'pay_life' && typeof c.amount === 'number' ? c.amount : 0), 0);
      // Metalworker: with nothing to reveal it makes nothing.
      const show = other.find((c) => c.type === 'reveal_from_hand' && c.amount === 'any');
      const shows = show && revealCostCandidates(g, player, o, show).filter((x) => purpose.kind !== 'spell' || x !== purpose.object.id);
      const plain = (c: EffectNode) => c.type === 'sacrifice_self' || (c.type === 'pay_life' && typeof c.amount === 'number') || (c === show && shows!.length > 0);
      if (!other.every(plain) || !(ab.cost.tap || other.some((c) => c.type === 'sacrifice_self'))) return;
      if (life && (g.players[player]!.life <= life || cantLoseLife(g, player) || playerRule(g, player, 'life_cant_change'))) return;
      if (ab.cost.tap && (o.tapped || !canActivateTapAbilities(g, o))) return;
      if (ab.activateIf && !evalCondition(ab.activateIf, { g, controller: player, source: o, events: [], targets: [], x: 0, memo: {} })) return;
      const now = effectsNow(g, player, o, ab);
      const add = now.find((e) => e.type === 'add_mana') as AddManaEffect | undefined;
      if (!add || add.combination) return;
      const unspendable = Boolean(add.spend && !canSpend(g, player, add.spend, purpose, o));
      if (unspendable && !(extra && ab.cost.tap && manaTriggered(g, o))) return;
      const options = (add.options ?? []).map((opt) => manaOption(opt, o));
      const choices: (number | ManaColor | undefined)[] = add.anyColor ? anyColorChoices(g, player, add.identity, add, o) : options.length > 1 ? options.flatMap((m, i) => (m ? [i] : [])) : [undefined];
      if (!choices.length || (!add.anyColor && options.length === 1 && !options[0])) return;
      const colors = (choice: number | ManaColor | undefined): ManaColor[] => (typeof choice === 'string' ? [choice] : (options[choice ?? 0] ?? []));
      out.push({ object: id, ability, choices, colors, ...(ab.cost.mana ? { mana: ab.cost.mana } : {}), ...(shows ? { shows } : {}), dear: other.length > 0 || now.length > 1, ...(ab.effects.every((e) => e.type === 'add_mana' || PLAIN.has(e.type)) ? {} : { wide: true as const }), ...(unspendable ? { onlyForBonus: true as const } : {}) });
    });
  }
  return out;
}

/** What the slower plan does next: nothing more is needed, the quick plan finishes it, or the ability to activate now (null: none is left). */
function nextToTry(g: GameState, player: PlayerId, cost: ManaCost, x: number, exclude: readonly ObjectId[], purpose: ManaPurpose, extra: boolean, done: ReadonlySet<string>, useful: ReadonlySet<string>) {
  const need = shortfall(spendablePool(g, player, purpose), cost, x);
  if (!need) return null;
  if (!need.specific.length && need.generic <= 0) return 'enough' as const;
  const finish = extra ? null : planQuick(g, player, cost, x, exclude, purpose);
  if (finish) return { kind: 'finish' as const, finish };
  // The next one to try: one that makes a color still needed, then the ones that cost only a tap, then no mana to pay.
  const wanted = new Set(need.specific);
  let best: { t: Try; choice: number | ManaColor | undefined; score: number } | null = null;
  for (const t of tries(g, player, exclude, purpose, done, extra)) {
    for (const choice of t.choices) {
      const made = t.colors(choice);
      const score = (made.some((c) => wanted.has(c)) ? 100 : 0) + (t.dear ? 0 : 20) + (t.mana ? 0 : 10) + made.filter((c) => useful.has(c)).length - (t.onlyForBonus ? 1000 : 0);
      if (!best || score > best.score) best = { t, choice, score };
    }
  }
  return best && { kind: 'try' as const, need, best };
}

/**
 * The slower plan, for mana the quick one can't count from an ability's text: activates mana abilities one at a time on
 * a copy of the game — whatever makes a color still needed first, anything that costs more than a tap last — until the
 * cost is covered or the quick plan can finish. What it returns has been done on the copy, in that order, so doing it
 * for real does the same. Null if everything was tried and the cost still isn't covered.
 */
function planByTrying(g: GameState, player: PlayerId, cost: ManaCost, x: number, exclude: readonly ObjectId[], purpose: ManaPurpose, extra: boolean): PlannedActivation[] | null {
  // The colors this cost has a use for at all (what a choice is worth beyond the color needed right now).
  const useful = new Set<string>([...Object.keys(cost.specific).filter((c) => (cost.specific[c as ManaColor] ?? 0) > 0), ...cost.hybrid.flat(), ...cost.phyrexian.flat()]);
  let box = sandbox(g);
  let sim = box.state;
  const events: GameEvent[] = [];
  const plan: PlannedActivation[] = [];
  const done = new Set<string>();
  const run = (step: PlannedActivation): boolean => {
    try {
      runManaAbility(sim, player, step.object, step.ability, step.choice, events, step.costs ?? {}, step.bonus ?? []);
      plan.push(step);
      return true;
    } catch (err) {
      if (err instanceof RulesError) return false;
      throw err;
    }
  };
  for (let guard = 0; guard < 200; guard++) {
    const seen = withStableChars(sim, () => nextToTry(sim, player, cost, x, exclude, purpose, extra, done, useful));
    if (seen === null) return null;
    if (seen === 'enough') return plan;
    // The plain sources can be counted the rest of the way — unless tapping them adds mana of its own (Kinnan).
    if (seen.kind === 'finish') return [...plan, ...seen.finish];
    const { need, best } = seen;
    const { t, choice } = best;
    done.add(`${t.object}:${t.ability}`);
    // A source tapped only for what its tapping adds: undone again if that didn't bring the cost any closer.
    const undo = t.onlyForBonus ? { box: sandbox(sim), events: events.length, plan: plan.length, missing: need.specific.length + need.generic } : null;
    if (t.wide) box.whole();
    if (t.mana) {
      // What it costs comes from the pool, or from the plain sources (never from itself).
      const pay = planQuick(sim, player, parseManaCost(t.mana), 0, [...exclude, t.object], { kind: 'ability', source: sim.objects[t.object]! });
      if (!pay || !pay.every(run)) continue;
    }
    // Mana added on top as it's tapped ("one mana of any type that permanent produced", "one mana of any color"): of
    // the type this cost still needs once the permanent's own mana is counted.
    let bonus: ManaColor[] | undefined;
    const tapped = sim.objects[t.object]!;
    if (extra && manaBonusAsks(sim, tapped)) {
      const made = t.colors(choice);
      const still = [...need.specific];
      for (const c of made) {
        const i = still.indexOf(c);
        if (i >= 0) still.splice(i, 1);
      }
      const options = bonusManaChoices(sim, tapped, made).filter((c): c is ManaColor => typeof c === 'string');
      const pick = options.find((c) => still.includes(c)) ?? (still.length ? undefined : options.find((c) => useful.has(c)));
      if (pick) bonus = [pick];
    }
    // (No more of the hand is shown than it takes.)
    const costs = t.shows ? { reveal: t.shows.slice(0, Math.max(1, Math.ceil((need.specific.length + Math.max(0, need.generic)) / Math.max(1, t.colors(choice).length)))) } : undefined;
    run({ object: t.object, ability: t.ability, ...(choice !== undefined ? { choice } : {}), ...(bonus ? { bonus } : {}), ...(costs ? { costs } : {}) });
    if (undo) {
      const now = shortfall(spendablePool(sim, player, purpose), cost, x);
      if (!now || now.specific.length + now.generic >= undo.missing) {
        box = undo.box;
        sim = box.state;
        events.length = undo.events;
        plan.length = undo.plan;
      }
    }
  }
  return null;
}

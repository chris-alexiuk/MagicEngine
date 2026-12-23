import type { AsEntersNode, Color, ObjectFilter } from '@mtg/schema';
import { CREATURE_TYPES } from './creature-types.js';
import { chars, hasKeyword, hasType, matchesFilter } from './characteristics.js';
import { counterBlocked, lifeLoss, replaceQuantity } from './quantities.js';
import { attach, canAttach, canEnchantPlayer, sacrifice } from './permanents.js';
import { RulesError, type ChoiceAnswer, type GameEvent, type GameObject, type GameState, type PlayerId } from './types.js';
import { copiable, settleExcept, withExceptions } from './copies.js';
import { onEnterBattlefield } from './registry.js';
import { discardCard, faceOf, livePlayers, moveObject, nameOf, zoneList } from './zones.js';

/**
 * Choices made as a permanent enters (CR 614.12): "As ~ enters, you may pay 2 life. If you
 * don't, it enters tapped." / "As ~ enters, choose a color."
 *
 * The permanent's "enters" replacement records the choice to make; before anyone gets
 * priority again (and before triggered abilities go on the stack), its controller is asked.
 * No player can act in between, so this is the same as choosing as it enters.
 */

const COLORS: Color[] = ['W', 'U', 'B', 'R', 'G'];

/** CR 201.3: any card name may be chosen; only the names of cards in this game can matter here ("a nonland card name": of those). */
export function cardNames(g: GameState, kinds: ObjectFilter = {}): string[] {
  const names = new Set<string>();
  for (const def of Object.values(g.cards)) {
    const face = def.faces[0];
    if (!face || def.layout === 'token' || def.layout === 'emblem') continue;
    if (kinds.notTypes?.some((t) => face.types.includes(t)) || (kinds.types && !kinds.types.some((t) => face.types.includes(t)))) continue;
    names.add(def.faces.length > 1 && (def.layout === 'split' || def.layout === 'adventure') ? def.name : face.name);
  }
  return [...names].sort();
}

/** Called as the permanent enters: "This land enters tapped. As it enters, choose a color." taps it now. */
export function queueAsEnters(g: GameState, o: GameObject, node: AsEntersNode): void {
  if (node.tapped) o.tapped = true;
  (g.asEnters ??= []).push({ object: o.id, zcc: o.zcc, node });
}

function candidatesFor(g: GameState, o: GameObject, node: AsEntersNode): string[] {
  return zoneList(g, 'hand', o.controller).filter((id) => matchesFilter(g, g.objects[id]!, node.filter ?? {}, { controller: o.controller, source: o }));
}

/**
 * Mox Diamond: "If you don't, put it into its owner's graveyard." — it never entered: the held event of its entering is
 * dropped (nothing triggers on it), and it goes to the graveyard from where it was coming from.
 */
function neverEntered(g: GameState, o: GameObject, events: GameEvent[]): void {
  const held = g.heldEvents ?? [];
  const at = held.findIndex((e) => e.type === 'moved' && e.object === o.id && e.to === 'battlefield');
  const came = at >= 0 ? held[at]! : events.find((e) => e.type === 'moved' && e.object === o.id && e.to === 'battlefield');
  const from = came?.type === 'moved' ? came.from : 'stack';
  if (at >= 0) held.splice(at, 1);
  else if (came) events.splice(events.indexOf(came), 1);
  const n = events.length;
  moveObject(g, o.id, 'graveyard', events);
  for (const e of events.slice(n)) if (e.type === 'moved' && e.object === o.id) e.from = from;
}

/** CR 303.4f: the Aura enters attached to the object or player chosen (to nothing: state-based actions take it, CR 704.5m). */
function enchantAsEnters(g: GameState, o: GameObject, host: string | undefined, player: PlayerId | undefined, events: GameEvent[]): void {
  if (host && g.objects[host]) attach(g, o, g.objects[host]!, events);
  else if (player) {
    o.attachedToPlayer = player;
    events.push({ type: 'attached', object: o.id, to: player, player: true });
  }
}

/**
 * Whether this permanent has no size (or loyalty) because the line of its text that gives it one wasn't read: nothing
 * else made it survive, and what is printed isn't a number above zero ("*", "0", "1+*"; loyalty "X").
 */
export function sizeByHand(g: GameState, o: GameObject): 'size' | 'loyalty' | null {
  if (o.zone !== 'battlefield' || o.faceDown || o.handPT) return null;
  const face = faceOf(g, o);
  if (!face.unparsed.length && !face.manualKeywords?.length) return null;
  // A clone that was read and copied nothing has no size by its own text (Evil Twin, 0/0: only its exception is unread).
  if (face.abilities.some((a) => a.kind === 'static' && a.effect.type === 'as_enters' && (a.effect as AsEntersNode).choice === 'copy')) return null;
  const c = chars(g, o);
  if (c.types.includes('Creature')) return c.toughness <= 0 && !(Number(face.toughness) > 0) ? 'size' : null;
  if (c.types.includes('Planeswalker')) return (o.counters.loyalty ?? 0) <= 0 && !(Number(face.loyalty) > 0) ? 'loyalty' : null;
  return null;
}

/** It enters as itself after all: what others' effects make of it as it enters waited for that (registry.ts). */
function asItself(g: GameState, o: GameObject, node: AsEntersNode, events: GameEvent[]): void {
  if ((node.choice === 'copy' && !o.copyOf) || node.choice === 'exchange_text') onEnterBattlefield(g, o, events, 'others');
}

/** Asks for the next pending "as enters" choice. True if a choice is now pending. */
export function promptAsEnters(g: GameState, events: GameEvent[] = []): boolean {
  while (g.asEnters?.length && !g.pending) {
    const next = g.asEnters[0]!;
    const o = g.objects[next.object];
    if (!o || o.zcc !== next.zcc || o.zone !== 'battlefield') {
      g.asEnters.shift();
      continue;
    }
    const { node } = next;
    // Temple of the Dragon Queen: "This land enters tapped unless you revealed a Dragon card this way or you control a Dragon."
    if (node.choice === 'reveal' && node.unlessControl) {
      const f = node.unlessControl;
      if (g.zones.battlefield.some((id) => id !== o.id && g.objects[id]!.controller === o.controller && matchesFilter(g, g.objects[id]!, f, { controller: o.controller, source: o }))) {
        g.asEnters.shift();
        continue;
      }
    }
    const base = { kind: 'as_enters' as const, player: o.controller, object: o.id, sourceName: nameOf(g, o), choice: node.choice };
    switch (node.choice) {
      case 'pay_life':
        g.pending = { ...base, text: `Pay ${node.amount} life, or ${nameOf(g, o)} enters tapped.`, amount: node.amount ?? 0 };
        break;
      case 'reveal':
        g.pending = { ...base, text: `Reveal a card, or ${nameOf(g, o)} enters tapped.`, candidates: candidatesFor(g, o, node) };
        break;
      case 'discard_or_leave': {
        // CR 614.1c: with nothing to discard, it can't enter.
        const candidates = candidatesFor(g, o, node);
        if (!candidates.length) {
          g.asEnters.shift();
          neverEntered(g, o, events);
          continue;
        }
        g.pending = { ...base, text: `Discard a card for ${nameOf(g, o)} to enter, or put it into its owner's graveyard.`, candidates };
        break;
      }
      case 'sacrifice_or_leave': {
        // Lake of the Dead: not optional — with too few to sacrifice it can't enter; with no choice to make, done now.
        const n = node.amount ?? 1;
        const candidates = g.zones.battlefield.filter((id) => id !== o.id && g.objects[id]!.controller === o.controller && matchesFilter(g, g.objects[id]!, node.filter ?? {}, { controller: o.controller, source: o }));
        if (candidates.length <= n) {
          g.asEnters.shift();
          if (candidates.length < n) neverEntered(g, o, events);
          else for (const id of candidates) sacrifice(g, g.objects[id]!, o.controller, events);
          continue;
        }
        g.pending = { ...base, text: `Sacrifice ${n} for ${nameOf(g, o)} to enter.`, candidates, amount: n };
        break;
      }
      case 'color':
        g.pending = { ...base, text: 'Choose a color.', options: COLORS.filter((c) => c !== node.except) };
        break;
      case 'creature_type':
        g.pending = { ...base, text: 'Choose a creature type.', options: [...CREATURE_TYPES] };
        break;
      case 'player':
        // "As ~ enters, choose a player" / "… choose an opponent" (CR 800.4a: one still in the game).
        g.pending = { ...base, text: node.opponent ? 'Choose an opponent.' : 'Choose a player.', options: livePlayers(g).filter((p) => !node.opponent || p !== o.controller) };
        break;
      case 'number':
        // Talion, the Kindly Lord: "choose a number between 1 and 10".
        g.pending = { ...base, text: 'Choose a number.', options: [...(node.options ?? [])] };
        break;
      case 'land_type':
        // Multiversal Passage: "choose a basic land type" (CR 205.3i).
        g.pending = { ...base, text: 'Choose a basic land type.', options: ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'] };
        break;
      case 'counter_kind':
        // Boot Nipper: "enters with your choice of a deathtouch counter or a lifelink counter on it" (CR 614.1c).
        g.pending = { ...base, text: `Choose the counter ${nameOf(g, o)} enters with: ${(node.options ?? []).join(' or ')}.`, options: [...(node.options ?? [])] };
        break;
      case 'word':
        // The Sieges: "choose Khans or Dragons".
        g.pending = { ...base, text: `Choose ${(node.options ?? []).join(' or ')}.`, options: [...(node.options ?? [])] };
        break;
      case 'card_type':
        // CR 205.2a: the card types.
        g.pending = { ...base, text: 'Choose a card type.', options: node.options ?? ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery'] };
        break;
      case 'card_name': {
        g.pending = { ...base, text: 'Choose a card name.', options: cardNames(g, node.filter) };
        break;
      }
      case 'devour': {
        // CR 702.82a: "As this object enters, you may sacrifice any number of creatures."
        const candidates = g.zones.battlefield.filter((id) => id !== o.id && g.objects[id]!.controller === o.controller && hasType(g, g.objects[id]!, 'Creature'));
        if (!candidates.length) {
          g.asEnters.shift();
          continue;
        }
        g.pending = { ...base, text: `Sacrifice any number of creatures as ${nameOf(g, o)} enters (devour ${node.amount}).`, candidates };
        break;
      }
      case 'counter':
        // CR 702.136a / CR 702.98a: riot and unleash.
        g.pending = { ...base, text: node.elseHaste ? `Have ${nameOf(g, o)} enter with an additional +1/+1 counter? If not, it gains haste.` : `Have ${nameOf(g, o)} enter with an additional +1/+1 counter?` };
        break;
      case 'read_ahead':
        g.pending = { ...base, text: `Choose a chapter for ${nameOf(g, o)} to start on (read ahead).`, options: Array.from({ length: node.amount ?? 1 }, (_, i) => String(i + 1)) };
        break;
      case 'tribute': {
        // CR 702.104a: "As this creature enters, choose an opponent. That player may put an additional N +1/+1 counters on it."
        const opponents = livePlayers(g).filter((p) => p !== o.controller);
        if (!opponents.length) {
          o.tributePaid = false;
          g.asEnters.shift();
          continue;
        }
        if (!next.opponent && opponents.length === 1) next.opponent = opponents[0]!;
        if (!next.opponent) g.pending = { ...base, text: `Choose an opponent to decide ${nameOf(g, o)}'s tribute.`, options: opponents };
        else g.pending = { ...base, player: next.opponent, text: `Put ${node.amount ?? 1} +1/+1 counters on ${nameOf(g, o)} (tribute)? If you don't, its "tribute wasn't paid" ability applies.`, amount: node.amount ?? 1 };
        break;
      }
      case 'enchant': {
        // CR 303.4f: an Aura that wasn't cast — its controller chooses what it enchants, of what it could as it entered.
        // An effect that says what it's attached to (Mantle of the Ancients) has attached it already.
        const hosts = (next.hosts ?? []).filter((r) => g.objects[r.id]?.zcc === r.zcc && canAttach(g, o, g.objects[r.id]!)).map((r) => r.id);
        const players = (next.players ?? []).filter((p) => canEnchantPlayer(g, o, p));
        if (o.attachedTo || o.attachedToPlayer || !faceOf(g, o).subtypes.includes('Aura') || hosts.length + players.length <= 1) {
          g.asEnters.shift();
          if (!o.attachedTo && !o.attachedToPlayer) enchantAsEnters(g, o, hosts[0], players[0], events);
          continue;
        }
        g.pending = { ...base, text: `Choose what ${nameOf(g, o)} enchants.`, ...(hosts.length ? { candidates: hosts } : { options: players }) };
        break;
      }
      case 'size':
      case 'loyalty': {
        // Not what its text gives it after all (it entered as a copy, with counters, a size of its own): nothing to ask.
        if (sizeByHand(g, o) !== node.choice) {
          delete o.unsized;
          g.asEnters.shift();
          continue;
        }
        const face = faceOf(g, o);
        const lines = [...face.unparsed, ...(face.manualKeywords ?? [])];
        const text =
          node.choice === 'size'
            ? `The engine can't read the line that gives ${nameOf(g, o)} its power and toughness. Set them as its text says, with any +1/+1 counters it enters with.`
            : `The engine can't read the line that gives ${nameOf(g, o)} its loyalty. Set the loyalty it enters with.`;
        g.pending = { ...base, text, lines };
        break;
      }
      case 'copy': {
        // CR 707.5: "You may have ~ enter as a copy of any creature on the battlefield."
        // Or "any creature card in a graveyard" (Body Double).
        const pool = node.filter?.zone === 'graveyard' ? Object.values(g.zones.graveyard).flat() : g.zones.battlefield;
        const candidates = pool.filter((id) => id !== o.id && matchesFilter(g, g.objects[id]!, node.filter ?? {}, { controller: o.controller, source: o }));
        if (!candidates.length) {
          g.asEnters.shift();
          asItself(g, o, node, events);
          continue;
        }
        // (A clone the grammar read only in part says what is left for its controller to do.)
        const byHand = node.copyByHand?.length ? ` The engine can't run this part of it, which is yours to do by hand: ${node.copyByHand.join(' ')}` : '';
        g.pending = { ...base, text: `Choose what ${nameOf(g, o)} enters as a copy of, or nothing.${byHand}`, candidates };
        break;
      }
      case 'exchange_text': {
        const candidates = g.zones.battlefield.filter((id) => id !== o.id && matchesFilter(g, g.objects[id]!, node.filter ?? {}, { controller: o.controller, source: o }));
        if (!candidates.length) {
          g.asEnters.shift();
          asItself(g, o, node, events);
          continue;
        }
        g.pending = { ...base, text: `Choose whose text box ${nameOf(g, o)} exchanges its own for, or nothing.`, candidates };
        break;
      }
    }
  }
  return Boolean(g.pending);
}

export function answerAsEnters(g: GameState, player: PlayerId, answer: Extract<ChoiceAnswer, { kind: 'as_enters' }>, events: GameEvent[]): void {
  const p = g.pending as Extract<NonNullable<GameState['pending']>, { kind: 'as_enters' }>;
  const next = g.asEnters?.[0];
  const o = g.objects[p.object]!;
  if (!next) throw new RulesError('Nothing is entering.');
  const whole = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 9999;
  switch (p.choice) {
    case 'size': {
      // By hand, as its own text would have it: its power and toughness (CR 604.3, as a characteristic-defining ability
      // sets them) and the +1/+1 counters it enters with (CR 122.6).
      const size = answer.size;
      if (!size || !whole(size.power) || !whole(size.toughness) || !whole(size.counters ?? 0)) throw new RulesError('Set its power and toughness (whole numbers).');
      o.handPT = { power: size.power, toughness: size.toughness };
      if (size.counters) {
        o.counters['+1/+1'] = (o.counters['+1/+1'] ?? 0) + size.counters;
        events.push({ type: 'counters', object: o.id, counter: '+1/+1', delta: size.counters, by: player });
      }
      delete o.unsized;
      break;
    }
    case 'loyalty': {
      if (!whole(answer.loyalty)) throw new RulesError('Set the loyalty it enters with (a whole number).');
      o.counters.loyalty = answer.loyalty;
      if (answer.loyalty) events.push({ type: 'counters', object: o.id, counter: 'loyalty', delta: answer.loyalty, by: player });
      delete o.unsized;
      break;
    }
    case 'pay_life': {
      const amount = p.amount ?? 0;
      if (answer.pay) {
        // CR 119.4: a player can pay life only if their life total is at least that much.
        const ps = g.players[player]!;
        if (amount > 0 && ps.life < amount) throw new RulesError(`You don’t have ${amount} life to pay.`);
        const lost = lifeLoss(g, player, amount);
        ps.life -= lost;
        events.push({ type: 'life', player, delta: -lost, life: ps.life });
      } else o.tapped = true;
      break;
    }
    case 'devour': {
      const chosen = answer.sacrifice ?? [];
      if (new Set(chosen).size !== chosen.length || !chosen.every((id) => p.candidates?.includes(id))) throw new RulesError('Choose creatures you control to sacrifice.');
      for (const id of chosen) sacrifice(g, g.objects[id]!, player, events);
      o.devoured = chosen.length;
      // "This permanent enters with N +1/+1 counters on it for each creature sacrificed this way."
      const n = Number(next.node.amount ?? 1) * chosen.length;
      if (n > 0 && !counterBlocked(g, o, '+1/+1')) o.counters['+1/+1'] = (o.counters['+1/+1'] ?? 0) + n;
      break;
    }
    case 'counter': {
      if (answer.pay && !counterBlocked(g, o, '+1/+1')) o.counters['+1/+1'] = (o.counters['+1/+1'] ?? 0) + 1;
      else if (next.node.elseHaste) {
        // "If you don't, it gains haste" — for as long as it's on the battlefield.
        g.effects.push({ id: `e${g.nextId++}`, timestamp: ++g.clock, source: { id: o.id, zcc: o.zcc }, controller: o.controller, objects: [{ id: o.id, zcc: o.zcc }], keywords: [{ id: 'haste' }], until: 'game' });
      }
      break;
    }
    case 'sacrifice_or_leave': {
      const chosen = answer.sacrifice ?? [];
      if (new Set(chosen).size !== chosen.length || chosen.length !== (p.amount ?? 1) || !chosen.every((id) => p.candidates?.includes(id))) throw new RulesError(`Choose ${p.amount ?? 1} of the permanents that qualify to sacrifice.`);
      for (const id of chosen) sacrifice(g, g.objects[id]!, player, events);
      break;
    }
    case 'discard_or_leave': {
      if (answer.reveal) {
        if (!p.candidates?.includes(answer.reveal) || g.objects[answer.reveal]?.zone !== 'hand') throw new RulesError('Discard one of the cards that qualify.');
        discardCard(g, answer.reveal, events);
      } else neverEntered(g, o, events);
      break;
    }
    case 'reveal': {
      if (answer.reveal) {
        if (!p.candidates?.includes(answer.reveal)) throw new RulesError('Reveal one of the cards that qualify.');
        events.push({ type: 'revealed', player, objects: [answer.reveal] });
      } else o.tapped = true;
      break;
    }
    case 'exchange_text': {
      // Deadpool, Trading Card: "As Deadpool enters, you may exchange his text box and another creature's." — for as long as
      // each of them is on the battlefield (CR 611.2a), whatever becomes of the other.
      if (!answer.copy) {
        asItself(g, o, next.node, events);
        break;
      }
      if (!p.candidates?.includes(answer.copy)) throw new RulesError('Choose one of those creatures.');
      const other = g.objects[answer.copy]!;
      const box = (x: GameObject) => (x.faceDown ? null : x.textBox !== undefined ? x.textBox : copiable(x));
      [o.textBox, other.textBox] = [box(other), box(o)];
      g.clock++;
      // CR 616.1f: what it says now of how it enters applies too.
      onEnterBattlefield(g, o, events);
      break;
    }
    case 'copy': {
      if (answer.copy) {
        if (!p.candidates?.includes(answer.copy)) throw new RulesError('Choose one of the permanents it can copy.');
        const original = g.objects[answer.copy]!;
        // CR 707.2: the copiable values of the original, with this effect's exceptions (CR 707.9).
        // Sakashima of a Thousand Faces: "except it has Sakashima's other abilities" — its own, but this one.
        const own = next.node.copyExcept?.keepOtherAbilities
          ? (({ keepOtherAbilities: _k, ...rest }) => ({ ...rest, abilities: [...(rest.abilities ?? []), ...faceOf(g, o).abilities.filter((a) => !(a.kind === 'static' && a.effect.type === 'as_enters'))] }))(next.node.copyExcept)
          : next.node.copyExcept;
        // Flesh Duplicate: "… except it has vanishing 3 if that creature doesn't have vanishing" — that creature as it
        // is now, with whatever it has been given (a card in a graveyard: what's printed on it).
        const settled = settleExcept(own, (k) => (original.zone === 'battlefield' ? hasKeyword(g, original, k) : faceOf(g, original).keywords.some((q) => q.id === k)));
        // What couldn't be read of how the copy differs goes onto it as lines to resolve by hand.
        const except = next.node.copyByHand?.length ? { ...settled, byHand: next.node.copyByHand } : settled;
        o.copyOf = withExceptions(g, copiable(original), except);
        events.push({ type: 'became_copy', object: o.id, of: original.id });
        // Vesuva: "You may have this land enter tapped as a copy of any land on the battlefield."
        if (next.node.copyTapped) o.tapped = true;
        // Cursed Mirror: "… become a copy of any creature on the battlefield until end of turn" (then it's itself again).
        if (next.node.copyUntil === 'eot') (o.copyRevert ??= []).push(null);
        // CR 306.5b / 707.5: a copy of a planeswalker enters with its loyalty (a battle, its defense).
        const copied = faceOf(g, o);
        if (copied.loyalty !== undefined && /^\d+$/.test(copied.loyalty) && !o.counters.loyalty) o.counters.loyalty = Number(copied.loyalty);
        if (copied.defense !== undefined && /^\d+$/.test(copied.defense) && !o.counters.defense) o.counters.defense = Number(copied.defense);
        // CR 707.5: the copied permanent's own "enters with" / "as ~ enters" abilities apply as it enters.
        onEnterBattlefield(g, o, events);
        // Spark Double: "… except it enters with an additional +1/+1 counter on it if it's a creature" (CR 614.1c).
        for (const w of next.node.copyExcept?.entersWith ?? []) {
          if (w.ifType && !chars(g, o).types.includes(w.ifType)) continue;
          // Undercover Operative: "… if you control that creature".
          if (w.ifControlled && original.controller !== o.controller) continue;
          const amount = w.amount === 'X' ? (o.x ?? 0) : w.amount;
          const n = replaceQuantity(g, 'counters', amount, { player: o.controller, object: o, counter: w.counter });
          if (n > 0) o.counters[w.counter] = (o.counters[w.counter] ?? 0) + n;
        }
      } else asItself(g, o, next.node, events);
      break;
    }
    case 'enchant': {
      // CR 303.4f: it isn't targeted — hexproof and shroud don't matter, protection does (CR 702.16c).
      if (p.candidates ? !answer.attach || !p.candidates.includes(answer.attach) : !answer.choice || !p.options?.includes(answer.choice)) throw new RulesError(`Choose what ${nameOf(g, o)} enchants.`);
      enchantAsEnters(g, o, p.candidates ? answer.attach : undefined, p.candidates ? undefined : answer.choice, events);
      break;
    }
    case 'tribute': {
      // Choosing the opponent first, when there are several.
      if (!next.opponent) {
        if (!answer.choice || !p.options?.includes(answer.choice)) throw new RulesError('Choose one of your opponents.');
        next.opponent = answer.choice;
        g.pending = null;
        return;
      }
      const n = p.amount ?? 1;
      o.tributePaid = Boolean(answer.pay);
      if (answer.pay) {
        const k = counterBlocked(g, o, '+1/+1') ? 0 : replaceQuantity(g, 'counters', n, { player, object: o, counter: '+1/+1' });
        if (k > 0) {
          o.counters['+1/+1'] = (o.counters['+1/+1'] ?? 0) + k;
          events.push({ type: 'counters', object: o.id, counter: '+1/+1', delta: k, by: player });
        }
      }
      break;
    }
    case 'counter_kind': {
      const counter = answer.choice;
      if (!counter || !p.options?.includes(counter)) throw new RulesError(`Choose ${p.options?.join(' or ')}.`);
      const k = counterBlocked(g, o, counter) ? 0 : replaceQuantity(g, 'counters', 1, { player, object: o, counter });
      if (k > 0) {
        o.counters[counter] = (o.counters[counter] ?? 0) + k;
        events.push({ type: 'counters', object: o.id, counter, delta: k, by: player });
      }
      break;
    }
    case 'read_ahead': {
      // CR 702.155b: it enters with the chosen number of lore counters.
      const n = Number(answer.choice);
      if (!p.options?.includes(String(answer.choice))) throw new RulesError(`Choose a chapter from 1 to ${p.options?.length}.`);
      o.counters.lore = (o.counters.lore ?? 0) + n;
      events.push({ type: 'counters', object: o.id, counter: 'lore', delta: n });
      break;
    }
    case 'color':
    case 'creature_type':
    case 'card_type':
    case 'player':
    case 'word':
    case 'land_type':
    case 'number':
    case 'card_name': {
      const choice = answer.choice;
      if (!choice || !p.options?.includes(choice)) throw new RulesError(`Choose one of: ${p.options?.slice(0, 6).join(', ')}…`);
      o.chosen = { ...o.chosen, ...(p.choice === 'color' ? { color: choice as Color } : p.choice === 'card_name' ? { cardName: choice } : p.choice === 'card_type' ? { cardType: choice } : p.choice === 'player' ? { player: choice } : p.choice === 'word' ? { word: choice } : p.choice === 'land_type' ? { landType: choice } : p.choice === 'number' ? { number: Number(choice) } : { creatureType: choice }) };
      events.push({ type: 'chosen', object: o.id, choice });
      // Banner of Kinship: counters for each permanent of the chosen type, put on it as it enters (CR 122.6).
      const then = next.node.thenCounters;
      if (then) {
        const counted = g.zones.battlefield.filter((id) => id !== o.id && matchesFilter(g, g.objects[id]!, then.filter, { controller: o.controller, source: o })).length;
        const n = replaceQuantity(g, 'counters', counted, { player: o.controller, object: o, counter: then.counter });
        if (n > 0) {
          o.counters[then.counter] = (o.counters[then.counter] ?? 0) + n;
          events.push({ type: 'counters', object: o.id, counter: then.counter, delta: n, by: o.controller });
        }
      }
      break;
    }
  }
  g.asEnters!.splice(g.asEnters!.indexOf(next), 1);
  g.pending = null;
}

/** CR 603.6d / 707.5: while a permanent is choosing what to enter as a copy of, its "enters" triggers wait. */
export function copyChoicePending(g: GameState): boolean {
  return Boolean(g.asEnters?.some((e) => (e.node.choice === 'copy' || e.node.choice === 'exchange_text' || e.node.choice === 'read_ahead' || e.node.choice === 'discard_or_leave' || e.node.choice === 'sacrifice_or_leave' || e.node.choice === 'tribute' || e.node.choice === 'counter_kind') && g.objects[e.object]?.zcc === e.zcc && g.objects[e.object]?.zone === 'battlefield'));
}

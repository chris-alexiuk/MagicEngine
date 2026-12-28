import { chars, hasType, type Action, type GameState, type ObjectId, type PlayerId } from '@mtg/engine';
import { computer, type Question, type Reply } from '@mtg/host';
import { dice, pickOne, shuffled, type Dice } from './dice.js';
import type { Asked, Policy } from './pod.js';

/** Policies that need nothing but the game: what an agent is measured against. */

const howMany = (rnd: Dice, q: Question): number => q.min + Math.floor(rnd() * (q.max - q.min + 1));

/** Anything at all, as long as it's allowed. */
export function randomPolicy(seed: string | number = 1, name = 'random'): Policy {
  const rnd = dice(seed);
  return {
    name,
    brief: true,
    answer: ({ question: q, actions }) => {
      if (q.number) return [q.min + Math.floor(rnd() * (Math.min(q.max, q.min + 6) - q.min + 1))];
      if (q.kind === 'act') {
        // (Half the time something that isn't mana, if there is anything: mana by itself does nothing.)
        const real = actions!.flatMap((a, i) => (a && a.type !== 'pass' && a.type !== 'activate_mana' ? [i] : []));
        return [real.length && rnd() < 0.7 ? pickOne(rnd, real) : 0];
      }
      const picks = shuffled(rnd, q.options.map((_, i) => i));
      const n = howMany(rnd, q);
      return q.repeat ? Array.from({ length: n }, () => pickOne(rnd, picks)) : picks.slice(0, n);
    },
  };
}

/** Never does anything it doesn't have to: a table of these is a game played alone. */
export function idlePolicy(name = 'idle'): Policy {
  return { name, brief: true, answer: ({ question: q }) => (q.number ? [q.min] : Array.from({ length: q.min }, (_, i) => (q.repeat ? 0 : i))) };
}

const manaValue = (g: GameState, id: ObjectId): number => {
  const o = g.objects[id];
  return o ? (g.cards[o.card]?.cmc ?? 0) : 0;
};
const typesOf = (g: GameState, id: ObjectId): string[] => {
  const o = g.objects[id];
  return o ? (o.zone === 'battlefield' ? chars(g, o).types : (g.cards[o.card]?.faces[0]?.types ?? [])) : [];
};
const makesMana = (g: GameState, id: ObjectId): boolean => {
  const f = g.cards[g.objects[id]?.card ?? '']?.faces[0];
  return Boolean(f?.abilities.some((a) => a.kind === 'activated' && a.mana)) && !f!.types.includes('Land');
};
const IDS = /\[(o\d+)\]/;

/**
 * Plays its cards: a land each turn, mana first, then its commander and the most expensive thing it can cast; counters
 * and removal at other players' things; attacks whoever can't block well. It knows no combos, and is there to be beaten.
 */
export function developPolicy(seed: string | number = 1, name = 'develop'): Policy {
  const rnd = dice(seed);
  const idIn = (text: string): ObjectId | null => IDS.exec(text)?.[1] ?? null;
  let activated = new Map<string, number>();
  let turn = -1;

  /** What an action is worth; nothing below 0 is done. */
  const worth = (g: GameState, me: PlayerId, a: Action): number => {
    const mine = g.active === me;
    if (a.type === 'play_land') return 100;
    if (a.type === 'cast') {
      const types = typesOf(g, a.object);
      const text = g.cards[g.objects[a.object]!.card]!.faces[a.face ?? 0]!.oracle;
      const top = g.stack[g.stack.length - 1];
      if (/^Counter target/m.test(text)) return top && top.controller !== me ? 30 + rnd() * 10 : -1;
      if (types.includes('Instant') && /[Dd]estroy target|[Ee]xile target|[Rr]eturn target/.test(text)) return !mine && rnd() < 0.3 ? 10 : -1;
      if (!mine && !(top && top.controller !== me)) return types.includes('Instant') && g.step === 'end' ? 8 : -1;
      if (makesMana(g, a.object)) return 80 - manaValue(g, a.object);
      if (g.objects[a.object]!.zone === 'command') return 60;
      if (/[Dd]raw|[Ss]earch your library/.test(text)) return 50 + manaValue(g, a.object);
      return 40 + manaValue(g, a.object) + rnd();
    }
    if (a.type === 'activate') {
      const n = activated.get(`${a.object}:${a.ability}`) ?? 0;
      return n >= 2 ? -1 : (mine || g.step === 'end' ? 20 : -1) - n * 10;
    }
    return a.type === 'foretell' || a.type === 'plot' || a.type === 'suspend' ? 15 : a.type === 'unlock' || a.type === 'turn_face_up' ? 25 : -1;
  };

  /** How much this seat likes an object to be picked (for something bad to happen to it). */
  const threat = (g: GameState, me: PlayerId, text: string): number => {
    const id = idIn(text);
    if (!id || !g.objects[id]) return text.startsWith('player ') ? (text === `player ${g.players[me]!.name}` ? -5 : 3) : 0;
    const o = g.objects[id]!;
    const value = manaValue(g, id) + (o.commander ? 3 : 0) + (hasType(g, o, 'Creature') && o.zone === 'battlefield' ? chars(g, o).power / 2 : 0);
    return (o.zone === 'battlefield' || o.zone === 'stack' ? o.controller : o.owner) === me ? -value - 1 : value + 1;
  };

  const best = (q: Question, n: number, score: (text: string, i: number) => number): Reply =>
    q.options
      .map((text, i) => ({ i, s: score(text, i) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, n)
      .map((x) => x.i);

  return {
    name,
    brief: true,
    answer: ({ question: q, state: g, seat: me, actions }: Asked): Reply => {
      if (g.turn !== turn) {
        turn = g.turn;
        activated = new Map();
      }
      if (q.number) return [q.kind === 'x' ? q.max : q.min];
      switch (q.kind) {
        case 'act': {
          let at = 0;
          let most = 0;
          actions!.forEach((a, i) => {
            const w = a ? worth(g, me, a) : -1;
            if (w > most) [at, most] = [i, w];
          });
          const a = actions![at];
          if (a?.type === 'activate') activated.set(`${a.object}:${a.ability}`, (activated.get(`${a.object}:${a.ability}`) ?? 0) + 1);
          return [at];
        }
        case 'mulligan': {
          const hand = g.zones.hand[me]!;
          const lands = hand.filter((id) => typesOf(g, id).includes('Land')).length;
          const mana = lands + hand.filter((id) => makesMana(g, id) && manaValue(g, id) <= 1).length;
          const keep = (lands >= 1 && mana >= 2 && lands <= 5) || g.players[me]!.mulligans >= 2;
          return [q.options.indexOf(keep ? 'Keep' : 'Mulligan')];
        }
        case 'bottom_cards':
        case 'discard':
        case 'discard_to_hand_size':
        case 'cost':
        case 'sacrifice':
          return best(q, q.min, (text) => -threat(g, me, text) * -1 - (typesOf(g, idIn(text) ?? '').includes('Land') ? 0 : manaValue(g, idIn(text) ?? '')));
        case 'targets':
          return best(q, q.min, (text) => threat(g, me, text) + rnd() / 10);
        case 'declare_attackers': {
          const seen = new Set<string>();
          const picks: number[] = [];
          q.options.forEach((text, i) => {
            const id = idIn(text)!;
            const o = g.objects[id];
            if (seen.has(id) || !o || chars(g, o).power <= 0) return;
            const foe = g.order.find((p) => p !== me && text.endsWith(`attacks ${g.players[p]!.name}`));
            if (!foe) return;
            const c = chars(g, o);
            const wall = g.zones.battlefield.some((b) => g.objects[b]!.controller === foe && !g.objects[b]!.tapped && hasType(g, g.objects[b]!, 'Creature') && chars(g, g.objects[b]!).power >= c.toughness);
            if (wall && !c.keywords.some((k) => k.id === 'flying')) return;
            seen.add(id);
            picks.push(i);
          });
          return picks;
        }
        case 'declare_blockers':
          return [];
        case 'search':
        case 'choose_objects':
        case 'opening_battlefield':
          return best(q, q.max, (text) => manaValue(g, idIn(text) ?? '') + rnd());
        case 'may':
          // ("You may repeat this process": Ad Nauseam is good until it kills you.)
          return [/repeat|again/i.test(q.text) && g.players[me]!.life <= 12 ? 0 : 1];
        case 'commander_zone':
        case 'cast_free':
          return [1];
        case 'pay':
          return [rnd() < 0.5 ? 1 : 0];
        case 'loop':
          return [0];
        case 'scry':
        case 'surveil':
          return q.min === q.max ? q.options.map((_, i) => i) : shuffled(rnd, q.options.map((_, i) => i)).slice(0, howMany(rnd, q));
        default:
          return Array.from({ length: Math.max(q.min, Math.min(1, q.max)) }, (_, i) => (q.repeat ? 0 : i));
      }
    },
  };
}

/** The computer opponent of the web app (packages/host/src/computer.ts): curves out, blocks, trades, answers threats. */
export function computerPolicy(seed: string | number = 1, name = 'computer'): Policy {
  const brain = computer(seed, name);
  let last: Action | null = null;
  return {
    name,
    brief: true,
    answer: ({ question: q, state, seat, actions, problem }) => {
      if (problem && last) brain.refused?.(last);
      const reply = brain.answer(q, state, seat, actions);
      if (q.kind === 'act') last = actions?.[reply[0]!] ?? null;
      return reply;
    },
  };
}

/**
 * When a triggered ability should trigger, read once more: the commonest conditions, by patterns that share nothing with
 * the grammar or the engine's trigger matching. Given what happened at a stop of the tour (tour.ts), how many times
 * "Whenever another creature you control enters" should have triggered. A condition these patterns don't know is `null`.
 */
import { chars, type GameEvent, type GameObject, type GameState } from '../../src/index.js';
import { faceOf } from '../../src/zones.js';
import { ME } from './sandbox.js';
import type { Stop } from './tour.js';

type Seen = Stop['events'][number];
/** How often something this event brings about happened: 0 for none; `batch`: only whether it did. */
type Count = (x: Seen, self: string) => number;

const TYPES = ['creature', 'artifact', 'enchantment', 'land', 'planeswalker', 'permanent', 'token', 'instant', 'sorcery'];

interface Noun {
  fits: (o: GameObject | undefined, g: GameState, self: string) => boolean;
  batch: boolean;
}

/** "another nontoken creature you control", "one or more artifacts", "a Goblin or Zombie you control" — or null. */
export function noun(text: string): Noun | null {
  let t = text.trim();
  if (t === '~') return { fits: (o, _g, self) => o?.id === self, batch: false };
  // What the Equipment or Aura is on.
  if (/^(?:equipped|enchanted) (?:creature|permanent|land|artifact)$/.test(t)) return { fits: (o, g, self) => Boolean(o) && g.objects[self]?.attachedTo?.id === o!.id, batch: false };
  if (/^~ or another /.test(t)) {
    const rest = noun(t.slice('~ or '.length));
    return rest && { fits: (o, g, self) => o?.id === self || rest.fits(o, g, self), batch: false };
  }
  let whose: 'mine' | 'theirs' | null = null;
  const c = t.match(/^(.*) (?:you control|(an opponent controls|your opponents control))$/);
  if (c) {
    whose = c[2] ? 'theirs' : 'mine';
    t = c[1]!;
  }
  const h = t.match(/^(a|an|another|one or more other|one or more|other) (.+)$/);
  if (!h) return null;
  const batch = h[1]!.startsWith('one or more');
  const other = /other/.test(h[1]!);
  let k = h[2]!;
  let token: boolean | null = null;
  if (k.startsWith('nontoken ')) {
    token = false;
    k = k.slice(9);
  }
  const kinds = k.split(/ (?:or|and\/or) /).map((w) => {
    const one = batch ? w.replace(/s$/, '') : w;
    const words = one.split(' ');
    // "Goblin", "Elf Warrior creature" no: a single type, a single subtype, "creature token", "artifact creature".
    const tests = words.map((x) => (TYPES.includes(x) ? x : /^[A-Z][a-z]+$/.test(x) ? x : null));
    return tests.some((x) => x === null) ? null : (tests as string[]);
  });
  if (kinds.some((x) => x === null)) return null;
  return {
    batch,
    fits: (o, g, self) => {
      if (!o || (other && o.id === self)) return false;
      if (token === false && o.token) return false;
      if (whose && (whose === 'mine') !== (o.controller === ME)) return false;
      const ch = chars(g, o);
      return (kinds as string[][]).some((ws) => ws.every((x) => (x === 'permanent' ? true : x === 'token' ? Boolean(o.token) : TYPES.includes(x) ? ch.types.includes(x[0]!.toUpperCase() + x.slice(1)) : ch.subtypes.includes(x))));
    },
  };
}

const at = (g: GameState, id: string): GameObject | undefined => g.objects[id];
const has = (g: GameState, self: string): boolean => g.objects[self]?.zone === 'battlefield';
const entered = (e: GameEvent): string | null => (e.type === 'created' ? e.object : e.type === 'moved' && e.to === 'battlefield' ? e.object : null);
const who = (w: string): ((p: string) => boolean) | null => (w === 'you' ? (p) => p === ME : w === 'an opponent' ? (p) => p !== ME : w === 'a player' ? () => true : null);

const STEP: Record<string, string> = { upkeep: 'upkeep', 'draw step': 'draw', 'end step': 'end', 'first main phase': 'main1', 'second main phase': 'main2' };

/** The condition's count for each event, and whether only "did it happen at all" is known. */
function reading(c: string): { count: Count; batch: boolean } | null {
  let m: RegExpMatchArray | null;
  const one = (f: (e: GameEvent, x: Seen, self: string) => boolean): { count: Count; batch: boolean } => ({ batch: false, count: (x, self) => (f(x.e, x, self) ? 1 : 0) });
  // Steps.
  if ((m = c.match(/^at the beginning of (your|each player's|each opponent's|each) (upkeep|draw step|end step|first main phase|second main phase)$/))) {
    const [, whose, step] = m;
    return one((e, x, self) => e.type === 'step' && e.step === STEP[step!] && has(x.after, self) && (whose === 'your' ? x.after.active === ME : whose === "each opponent's" ? x.after.active !== ME : true));
  }
  if (c === 'at the beginning of combat on your turn') return one((e, x, self) => e.type === 'step' && e.step === 'beginning_of_combat' && x.after.active === ME && has(x.after, self));
  // Players.
  if ((m = c.match(/^whenever (you|an opponent|a player) (gains? life|loses? life|draws? a card|discards? a card|scry|scries|surveils?|plays? a land)$/))) {
    const p = who(m[1]!)!;
    const v = m[2]!;
    return one((e, x, self) => {
      if (!has(x.before, self) && !has(x.after, self)) return false;
      if (/gain/.test(v)) return e.type === 'life' && e.delta > 0 && p(e.player);
      if (/lose/.test(v)) return e.type === 'life' && e.delta < 0 && p(e.player);
      if (/draw/.test(v)) return e.type === 'drew' && p(e.player);
      if (/discard/.test(v)) return e.type === 'discarded' && p(e.player);
      if (/scr/.test(v)) return e.type === 'scried' && p(e.player);
      if (/surveil/.test(v)) return e.type === 'surveilled' && p(e.player);
      return e.type === 'land_played' && p(e.player);
    });
  }
  if ((m = c.match(/^whenever (you|an opponent|a player) casts? (a|an)( creature| noncreature| artifact| enchantment| instant| sorcery| instant or sorcery| white| blue| black| red| green| multicolored| legendary)? spell$/))) {
    const p = who(m[1]!)!;
    const kind = m[3]?.trim();
    return one((e, x, self) => {
      if (e.type !== 'cast' || !p(e.player) || !has(x.after, self)) return false;
      const face = faceOf(x.after, at(x.after, e.object)!);
      const types = face.types;
      const color = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[kind ?? ''];
      if (color) return face.colors.includes(color as never);
      if (kind === 'multicolored') return face.colors.length > 1;
      if (kind === 'legendary') return face.supertypes.includes('Legendary' as never);
      return !kind || (kind === 'noncreature' ? !types.includes('Creature') : kind.split(' or ').some((k) => types.includes((k[0]!.toUpperCase() + k.slice(1)) as never)));
    });
  }
  if ((m = c.match(/^whenever you sacrifice (.+)$/))) {
    const n = noun(m[1]!);
    return n && { batch: n.batch, count: ({ e, before, after }, self) => (e.type === 'sacrificed' && e.player === ME && (has(before, self) || has(after, self)) && n.fits(at(before, e.object), before, self) ? 1 : 0) };
  }
  // Permanents.
  if ((m = c.match(/^when(?:ever)? (.+?) enters?(?: the battlefield)?(?: under your control)?$/))) {
    const n = noun(m[1]!);
    if (!n || (/ under your control$/.test(c) && !/~/.test(m[1]!) && false)) return null;
    const mine = / under your control$/.test(c);
    return {
      batch: n.batch,
      count: (x, self) => {
        const id = entered(x.e);
        const o = id ? at(x.after, id) : undefined;
        // (It must be there to see it: it entered at the same time, or before.)
        return id && has(x.after, self) && (!mine || o?.controller === ME) && n.fits(o, x.after, self) ? 1 : 0;
      },
    };
  }
  if ((m = c.match(/^when(?:ever)? (.+?) (dies?|leaves? the battlefield|is put into a graveyard from the battlefield|are put into a graveyard from the battlefield)$/))) {
    const n = noun(m[1]!);
    const leaves = /leave/.test(m[2]!);
    // (A creature "dies"; "dies" said of the card itself is its own line.)
    return n && { batch: n.batch, count: ({ e, before }, self) => (e.type === 'moved' && e.from === 'battlefield' && (leaves || e.to === 'graveyard') && has(before, self) && n.fits(at(before, e.object), before, self) ? 1 : 0) };
  }
  if ((m = c.match(/^when(?:ever)? (.+?) attacks?$/))) {
    const n = noun(m[1]!);
    return n && { batch: n.batch, count: ({ e, after }, self) => (e.type === 'attacks_declared' && has(after, self) ? e.attacks.filter((a) => n.fits(at(after, a.attacker), after, self)).length : 0) };
  }
  if ((m = c.match(/^whenever (.+?) attacks alone$/))) {
    const n = noun(m[1]!);
    return n && { batch: false, count: ({ e, after }, self) => (e.type === 'attacks_declared' && has(after, self) && e.attacks.length === 1 && n.fits(at(after, e.attacks[0]!.attacker), after, self) ? 1 : 0) };
  }
  if ((m = c.match(/^whenever (.+?) becomes? blocked$/))) {
    const n = noun(m[1]!);
    return n && { batch: false, count: ({ e, after }, self) => (e.type === 'blocks_declared' && has(after, self) ? new Set(e.blocks.filter((b) => n.fits(at(after, b.attacker), after, self)).map((b) => b.attacker)).size : 0) };
  }
  if ((m = c.match(/^whenever ~ and at least (one|two|three) other creatures? attack$/))) {
    const more = { one: 1, two: 2, three: 3 }[m[1]!]!;
    return one((e, x, self) => e.type === 'attacks_declared' && has(x.after, self) && e.attacks.length > more && e.attacks.some((a) => a.attacker === self));
  }
  if (c === 'whenever you attack') return one((e, x, self) => e.type === 'attacks_declared' && x.after.active === ME && e.attacks.length > 0 && has(x.after, self));
  if ((m = c.match(/^when(?:ever)? (.+?) blocks?$/))) {
    const n = noun(m[1]!);
    return n && { batch: n.batch, count: ({ e, after }, self) => (e.type === 'blocks_declared' && has(after, self) ? new Set(e.blocks.filter((b) => n.fits(at(after, b.blocker), after, self)).map((b) => b.blocker)).size : 0) };
  }
  if ((m = c.match(/^when(?:ever)? (.+?) deals? (combat )?damage to (a player|an opponent|a player or planeswalker)$/))) {
    const n = noun(m[1]!);
    const combat = Boolean(m[2]);
    const opp = m[3] === 'an opponent';
    return (
      n && {
        batch: n.batch,
        count: ({ e, before }, self) =>
          e.type === 'damage' && e.amount > 0 && (!combat || e.combat) && e.to.kind === 'player' && (!opp || e.to.player !== ME) && has(before, self) && n.fits(at(before, e.source), before, self) && at(before, e.source)!.zone === 'battlefield' ? 1 : 0,
      }
    );
  }
  if ((m = c.match(/^when(?:ever)? (.+?) (?:is|are) dealt damage$/))) {
    const n = noun(m[1]!);
    return n && { batch: true, count: ({ e, before }, self) => (e.type === 'damage' && e.amount > 0 && e.to.kind === 'permanent' && has(before, self) && n.fits(at(before, e.to.object), before, self) ? 1 : 0) };
  }
  if ((m = c.match(/^when(?:ever)? (.+?) becomes? (tapped|untapped)$/))) {
    const n = noun(m[1]!);
    const tapped = m[2] === 'tapped';
    return n && { batch: n.batch, count: ({ e, before }, self) => (e.type === 'tapped' && e.tapped === tapped && has(before, self) && n.fits(at(before, e.object), before, self) ? 1 : 0) };
  }
  if (c === 'whenever ~ becomes the target of a spell or ability' || c === 'when ~ becomes the target of a spell or ability') return one((e, x, self) => e.type === 'became_target' && e.object === self && has(x.before, self));
  if ((m = c.match(/^whenever one or more \+1\/\+1 counters are put on (.+)$/))) {
    const n = noun(m[1]!);
    return n && { batch: true, count: ({ e, before }, self) => (e.type === 'counters' && e.counter === '+1/+1' && e.delta > 0 && has(before, self) && n.fits(at(before, e.object), before, self) ? 1 : 0) };
  }
  return null;
}

/** "Whenever ~ enters or attacks", "Whenever ~ attacks or blocks": each of the two. */
function both(c: string): string[] {
  const m = c.match(/^(when(?:ever)? .+?) (enters|attacks|blocks|dies) or (attacks|blocks|dies|leaves the battlefield|becomes the target of a spell or ability|becomes tapped|deals combat damage to a player)$/);
  return m && !/ or /.test(m[1]!) ? [`${m[1]} ${m[2]}`, `${m[1]} ${m[3]}`] : [c];
}

/**
 * How often an ability with this condition should have triggered at this stop: `min` to `max`, or null where these
 * patterns can't tell. `rest` is the ability's text after the condition: an "if" there, and "only once each turn", mean
 * it may have triggered less.
 */
export function expected(condition: string, rest: string, stop: Stop, self: string): { min: number; max: number } | null {
  // "Whenever another creature dies, or a creature card is put into …"
  if (/^or /.test(rest)) return null;
  const parts = both(condition.toLowerCase() === condition ? condition : condition[0]!.toLowerCase() + condition.slice(1)).map(reading);
  if (parts.some((p) => !p)) return null;
  let n = 0;
  let batch = false;
  for (const p of parts) {
    const k = stop.events.reduce((s, x) => s + p!.count(x, self), 0);
    n += k;
    if (p!.batch && k) batch = true;
  }
  const less = /^if |only once each turn|do this only once/i.test(rest);
  return { min: n === 0 || less ? 0 : batch ? 1 : n, max: n };
}

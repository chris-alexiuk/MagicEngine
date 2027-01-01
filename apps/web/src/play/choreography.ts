import type { GameEvent, GameState, ObjectId, PlayerId, StackEntry, ZoneName } from '@mtg/engine';
import { counterWord } from '@mtg/host';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { GLASS, GLASS_LIT, reducedMotion } from '../components/glass';
import type { Playback, Speed } from './director';
import { Fx, middle, type Box, type Pt } from './fx';
import { sounds } from './sound';

/**
 * What each thing that happens looks like: a spell flies to the stack with the mana that paid for it, an attacker
 * lunges, a creature that dies breaks like a pane of glass and its card goes to the graveyard.
 *
 * It works from the page: where every card was before the last render and where it is now (each has a data-id; piles,
 * hands and plates have markers of their own), and the engine's events in between. A card is only ever shown as the
 * page itself shows it, so nothing hidden is given away: an opponent's draw is the back of a card.
 */

interface Snap {
  box: Box;
  el: HTMLElement;
  tapped: boolean;
}
type Snaps = Map<string, Snap>;

const boxOf = (r: DOMRect): Box => ({ left: r.left, top: r.top, width: r.width, height: r.height });

function snapshot(root: HTMLElement): Snaps {
  const out: Snaps = new Map();
  root.querySelectorAll<HTMLElement>('[data-id]').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (!r.width) return;
    const snap: Snap = { box: boxOf(r), el, tapped: Boolean(el.closest('.perm.tapped')) };
    out.set(el.dataset.id!, snap);
    // A pile of identical lands or tokens: each of them is there.
    for (const id of el.dataset.group?.split(' ') ?? []) if (!out.has(id)) out.set(id, snap);
  });
  return out;
}

const cardIn = (el: HTMLElement | null | undefined): HTMLElement | null => el?.querySelector<HTMLElement>('.card, .ability-card') ?? null;
const isBack = (el: HTMLElement | null): boolean => Boolean(el?.classList.contains('back'));

/** The colours of a card (of the glass it breaks into): its own, or those of the mana a land makes. */
export function colorsOf(g: GameState, cardKey: string | undefined, face = 0): string[] {
  const f = cardKey ? (g.cards[cardKey]?.faces[face] ?? g.cards[cardKey]?.faces[0]) : undefined;
  if (!f) return ['C'];
  if (f.colors.length) return [...f.colors];
  if (f.types.includes('Land')) {
    const basics: Record<string, string> = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };
    const own = f.subtypes.flatMap((t) => (basics[t] ? [basics[t]!] : []));
    if (own.length) return own;
    const made = [...new Set([...f.oracle.matchAll(/\{([WUBRG])\}/g)].map((m) => m[1]!))];
    if (made.length) return made;
  }
  return ['C'];
}

interface Scene {
  root: HTMLElement;
  fx: Fx;
  was: Snaps;
  now: Snaps;
  g0: GameState;
  g1: GameState;
  events: GameEvent[];
  /** The table has turned to another player: every seat is somewhere else. */
  turned: boolean;
}

/** The first of them that's in view (a phone shows one opponent's seat at a time, and keeps the others aside). */
const one = (root: HTMLElement, sel: string): Box | null => {
  for (const el of root.querySelectorAll<HTMLElement>(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width) return boxOf(r);
  }
  return null;
};
const q = (s: string) => CSS.escape(s);
const plateBox = (root: HTMLElement, p: PlayerId): Box | null => one(root, `[data-plate="${q(p)}"] .life`) ?? one(root, `[data-plate="${q(p)}"]`);

/** Where a zone is on the table, for cards going into or coming out of it. */
function zoneBox(root: HTMLElement, zone: ZoneName, p: PlayerId): Box | null {
  if (zone === 'hand') return one(root, `[data-hand="${q(p)}"]`) ?? plateBox(root, p);
  if (zone === 'library' || zone === 'graveyard' || zone === 'exile') return one(root, `[data-pile="${q(`${p}:${zone}`)}"]`) ?? plateBox(root, p);
  if (zone === 'stack') return one(root, '[data-stack]');
  return plateBox(root, p);
}

const entryKey = (e: StackEntry): string => (e.kind === 'spell' ? e.object : `stack:${e.id}`);
/** A small box in the middle of a wide one (a hand of cards): where one card would be. */
const cardAt = (b: Box, w = 60): Box => (b.width > b.height * 1.2 ? { left: b.left + b.width / 2 - w / 2, top: b.top + b.height / 2 - w * 0.7, width: w, height: w * 1.4 } : b);

/** Shakes the table: how hard follows how much. */
function shake(root: HTMLElement, by: number, pace: number) {
  const d = Math.min(11, by);
  root.animate(
    [0, 1, -0.75, 0.5, -0.32, 0.16, 0].map((k, i) => ({ transform: `translate(${(k * d * (i % 2 ? 1 : -0.6)).toFixed(1)}px, ${(k * d * 0.8).toFixed(1)}px)` })),
    { duration: 340 * pace, easing: 'ease-out', id: 'shake' },
  );
}

/** Before a blow lands: attackers lunge at what they hit, and a resolving spell throws its light at its targets. */
function playLead(s: Scene, ms: number) {
  const { root, fx, now, events, g0 } = s;
  const seconds = ms;
  const target = (to: Extract<GameEvent, { type: 'damage' }>['to']): Box | null => (to.kind === 'player' ? plateBox(root, to.player) : (now.get(to.object)?.box ?? null));
  const hitters = new Map<ObjectId, Box>();
  for (const e of events) {
    // (A blow that will be prevented is struck all the same.)
    const to = e.type === 'damage' && e.combat ? e.to : e.type === 'prevented' && g0.combat?.attackers[e.source] ? e.to : undefined;
    const t = to && !hitters.has((e as { source: ObjectId }).source) ? target(to) : null;
    if (t) hitters.set((e as { source: ObjectId }).source, t);
  }
  if (hitters.size) {
    for (const [id, to] of hitters) {
      const from = now.get(id);
      const el = from?.el.closest<HTMLElement>('.perm') ?? from?.el;
      if (!from || !el) continue;
      const a = middle(from.box);
      const b = middle(to);
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      // Up to the target's edge, but never right across a wide table.
      const reach = Math.min(Math.max(len - Math.min(to.width, to.height) * 0.6, 20), 260) * (g0.combat?.attackers[id] ? 1 : 0.3);
      const dx = ((b.x - a.x) / len) * reach;
      const dy = ((b.y - a.y) / len) * reach;
      el.animate(
        [
          { transform: 'none', zIndex: 40 },
          { transform: `translate(${-dx * 0.12}px,${-dy * 0.12}px) scale(1.04)`, zIndex: 40, offset: 0.35, easing: 'cubic-bezier(.6,0,.9,.4)' },
          { transform: `translate(${dx}px,${dy}px) scale(1.06)`, zIndex: 40 },
        ],
        { duration: seconds, fill: 'forwards', id: 'lunge' },
      );
    }
    return;
  }
  for (const e of events) {
    if (e.type !== 'resolved') continue;
    const at = now.get(entryKey(e.entry));
    if (!at) continue;
    const src = e.entry.kind === 'spell' ? g0.objects[e.entry.object] : g0.objects[e.entry.source.id];
    const colors = colorsOf(g0, src?.card, src?.face);
    fx.ring(at.box, GLASS_LIT[colors[0]!]!, 18, { seconds: 0.4 });
    e.entry.targets.flat().forEach((t, i) => {
      const to = t.kind === 'player' ? plateBox(root, t.player) : t.kind === 'object' ? now.get(t.id)?.box : now.get(`stack:${t.entry}`)?.box;
      if (to) void fx.bolt(middle(at.box), middle(to), GLASS_LIT[colors[i % colors.length]!]!, seconds * 0.98);
    });
  }
}

/** The table turns to somebody else as one thing, rather than every card on it crossing over. */
function turnTable(root: HTMLElement, pace: number) {
  const part = (sel: string, dy: number) =>
    root.querySelectorAll<HTMLElement>(sel).forEach((el) => el.animate([{ opacity: 0, transform: `translateY(${dy}px)` }, { opacity: 1, transform: 'none' }], { duration: 340 * pace, easing: 'cubic-bezier(.2,.7,.2,1)', id: 'slide' }));
  part('.opps', -26);
  part('.seat.me', 30);
  part('.dock', 44);
}

/** What happened, on the table as it now is. */
function playMain(s: Scene, viewer: PlayerId | null) {
  const { root, fx, was, now, events, g0, g1 } = s;
  const pace = fx.pace;
  const owner = (id: ObjectId): PlayerId => (g1.objects[id] ?? g0.objects[id])?.owner ?? viewer ?? '';
  const colors = (id: ObjectId): string[] => {
    const o = g0.objects[id] ?? g1.objects[id];
    return colorsOf(o === g0.objects[id] ? g0 : g1, o?.card, o?.face);
  };
  const flown = new Set<string>();
  let order = 0;

  // ---- cards changing zones -------------------------------------------------
  const moves = new Map<ObjectId, { from: ZoneName; to: ZoneName; token: boolean }>();
  for (const e of events) {
    if (e.type !== 'moved' || e.meldPart) continue;
    const had = moves.get(e.object);
    moves.set(e.object, { from: had?.from ?? e.from, to: e.to, token: Boolean(e.token) });
  }
  const isLand = new Set(events.flatMap((e) => (e.type === 'land_played' ? [e.object] : [])));
  const countered = new Set(events.flatMap((e) => (e.type === 'countered' ? [e.object] : [])));
  const libraryBack = (p: PlayerId) => cardIn(root.querySelector<HTMLElement>(`[data-pile="${q(`${p}:library`)}"]`)) ?? root.querySelector<HTMLElement>('.card.back');
  let flights = 0;
  let landed = 0;
  for (const [id, m] of moves) {
    if (m.from === m.to) continue;
    const before = was.get(id);
    const after = now.get(id);
    const own = owner(id);
    const from = before?.box ?? zoneBox(root, m.from, own);
    const to = after?.box ?? zoneBox(root, m.to, own);
    const cs = colors(id);
    // Leaving the battlefield is worth a moment of its own.
    if (m.from === 'battlefield' && before && m.to !== 'battlefield') {
      if (m.to === 'graveyard' || m.token) {
        fx.shatter(before.box, cs, before.box.width > 60 ? 22 : 13);
        fx.sparks(before.box, cs, 8);
        sounds.shatter(landed++);
      } else if (m.to === 'exile') {
        fx.ring(before.box, '#ffffff', 34, { seconds: 0.6 });
        fx.rise(before.box, '#eaf4ff', 20);
      } else fx.ring(before.box, GLASS_LIT.U!, 22);
    }
    if (countered.has(id) && before) {
      fx.shatter(before.box, ['U', 'C'], 26);
      sounds.shatter(0);
    }
    if (m.token && m.to !== 'battlefield') continue;
    if (!from || !to || ++flights > 14) continue;
    const faceAfter = cardIn(after?.el);
    const faceBefore = cardIn(before?.el);
    const shownAfter = faceAfter && !isBack(faceAfter) ? faceAfter : null;
    const shownBefore = faceBefore && !isBack(faceBefore) ? faceBefore : null;
    const face = shownAfter ?? shownBefore;
    const hiddenStart = !shownBefore && (m.from === 'library' || m.from === 'hand');
    const hiddenEnd = !shownAfter && (m.to === 'library' || (m.to === 'hand' && own !== viewer));
    const back = hiddenStart || hiddenEnd || !face ? libraryBack(own) : null;
    if (!face && !back) continue;
    const onto = m.to === 'battlefield';
    const delay = m.from === 'battlefield' && m.to === 'graveyard' ? 90 : order * 85;
    if (m.from === 'library' || onto) order++;
    const ms = m.to === 'stack' ? 430 : onto ? (isLand.has(id) ? 360 : 400) : m.from === 'library' ? 400 : 440;
    flown.add(id);
    // The card itself waits, unseen, until its copy arrives.
    if (after) after.el.animate([{ opacity: 0 }, { opacity: 0 }], { duration: (ms + delay) * pace });
    if (m.from === 'library' && m.to === 'hand') sounds.draw(order);
    else if (m.to === 'stack') sounds.cast();
    fx.fly({
      face,
      back,
      from: cardAt(from),
      to: cardAt(to),
      ms,
      delay,
      drop: onto,
      tuck: Boolean(hiddenEnd && !hiddenStart),
      turned: before?.tapped ? 90 : 0,
      arc: m.to === 'stack' ? -0.12 : 0.13,
      lift: m.to === 'stack' || onto ? 0.24 : 0.1,
      ...(onto && after
        ? {
            onLand: () => {
              const o = g1.objects[id];
              const power = Number(o ? g1.cards[o.card]?.faces[o.face]?.power : 0) || 0;
              fx.ring(after.box, GLASS_LIT[cs[0]!]!, isLand.has(id) ? 18 : 30, { width: isLand.has(id) ? 3 : 5 });
              fx.sparks(after.box, cs, isLand.has(id) ? 12 : 16 + power * 2, isLand.has(id) ? 0.7 : 1);
              if (power >= 5) shake(root, power * 0.7, pace);
              sounds.land(isLand.has(id) ? 1 : 1 + power);
            },
          }
        : {}),
    });
  }

  // ---- cards that only moved over -------------------------------------------
  const slid = new Set<HTMLElement>();
  if (s.turned) turnTable(root, pace);
  for (const [id, a] of s.turned ? [] : now) {
    if (flown.has(id)) continue;
    const b = was.get(id);
    // A permanent moves with its chips and whatever is attached to it.
    const el = a.el.closest<HTMLElement>('.perm') ?? a.el;
    if (!b || slid.has(el) || (el !== a.el && !a.el.classList.contains('perm-card'))) continue;
    slid.add(el);
    const dx = b.box.left + b.box.width / 2 - (a.box.left + a.box.width / 2);
    const dy = b.box.top + b.box.height / 2 - (a.box.top + a.box.height / 2);
    if (Math.abs(dx) < 3 && Math.abs(dy) < 3) continue;
    el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 280 * pace, easing: 'cubic-bezier(.2,.7,.2,1)', id: 'slide' });
  }

  // ---- everything else -------------------------------------------------------
  const cast = events.find((e) => e.type === 'cast' || e.type === 'ability_activated');
  const castAt = cast?.type === 'cast' ? now.get(cast.object)?.box : cast?.type === 'ability_activated' ? now.get(`stack:${cast.entry}`)?.box : undefined;
  let hurt = 0;
  let rays = 0;
  const said = new Map<string, number>();
  const say = (at: Pt, text: string, kind: Parameters<Fx['say']>[2], key: string) => {
    const n = said.get(key) ?? 0;
    said.set(key, n + 1);
    if (n < 4) fx.after(n * 130, () => fx.say({ x: at.x + n * 10, y: at.y }, text, kind));
  };
  for (const e of events) {
    switch (e.type) {
      case 'mana_added': {
        const src = e.source ? (now.get(e.source) ?? was.get(e.source)) : undefined;
        const to = castAt ?? plateBox(root, e.player);
        if (!src || !to || rays > 16) break;
        e.mana.slice(0, 4).forEach((c) => {
          fx.after(rays * 26, () => fx.stream(middle(src.box), middle(to), GLASS_LIT[c] ?? GLASS_LIT.C!, 5));
          rays++;
        });
        fx.ring(src.box, GLASS[e.mana[0] ?? 'C'] ?? GLASS.C!, 9, { width: 3, seconds: 0.35 });
        break;
      }
      case 'ability_activated':
      case 'triggered': {
        const src = now.get(e.source) ?? was.get(e.source);
        if (!src) break;
        const lit = GLASS_LIT[colors(e.source)[0]!]!;
        const to = e.type === 'ability_activated' ? now.get(`stack:${e.entry}`)?.box : [...now].find(([k]) => k.startsWith('stack:') && !was.has(k))?.[1].box;
        // (A permanent whose own arrival triggers it has to arrive first.)
        fx.after(flown.has(e.source) ? 410 : 0, () => {
          fx.ring(src.box, lit, 16, { seconds: 0.5 });
          src.el.closest('.perm')?.animate([{ transform: 'none' }, { transform: 'scale(1.07)', offset: 0.35 }, { transform: 'none' }], { duration: 380 * pace, easing: 'ease-out', id: 'pulse' });
          if (to) fx.stream(middle(src.box), middle(to), lit, 8, 0.36);
        });
        sounds.trigger();
        break;
      }
      case 'damage': {
        const box = e.to.kind === 'player' ? plateBox(root, e.to.player) : (now.get(e.to.object) ?? was.get(e.to.object))?.box;
        if (!box || !e.amount) break;
        const cs = colors(e.source);
        fx.ring(box, '#ff6a45', e.to.kind === 'player' ? 46 : 26, { round: e.to.kind === 'player', width: 5 });
        fx.sparks(box, ['R', ...cs], 8 + Math.min(e.amount, 12) * 2, 1 + Math.min(e.amount, 10) * 0.05);
        if (e.to.kind === 'player') {
          fx.shatter(box, ['R', ...cs], 4 + Math.min(e.amount, 14) * 2, 0.9 + Math.min(e.amount, 14) * 0.03);
          hurt += e.amount;
        } else {
          say(middle(box), `−${e.amount}`, 'dmg', e.to.object);
          hurt += e.amount * 0.35;
          const el = now.get(e.to.object)?.el.closest('.perm');
          el?.animate([{ transform: 'none' }, { transform: 'translate(4px,-2px) rotate(.8deg)' }, { transform: 'translate(-4px,2px) rotate(-.6deg)' }, { transform: 'none' }], { duration: 220 * pace, id: 'pulse' });
        }
        break;
      }
      case 'prevented': {
        const box = !e.to ? null : e.to.kind === 'player' ? plateBox(root, e.to.player) : now.get(e.to.object)?.box;
        if (!box) break;
        // It rings on clear glass, and nothing gets through.
        const round = e.to!.kind === 'player';
        for (const [i, grow] of [10, 24, 40].entries()) fx.ring(box, '#e8f4ff', grow, { round, delay: i * 70, width: 5 - i, seconds: 0.6 });
        fx.sparks(box, ['C', 'W'], 10);
        sounds.trigger();
        break;
      }
      case 'life': {
        const box = plateBox(root, e.player);
        if (box && e.delta > 0) {
          fx.rise(box, GLASS_LIT.G!, 12 + Math.min(e.delta, 12) * 2);
          fx.ring(box, GLASS_LIT.G!, 24, { round: true });
          sounds.gain();
        } else if (box && !events.some((x) => x.type === 'damage' && x.to.kind === 'player' && x.to.player === e.player)) {
          fx.shatter(box, ['B', 'R'], 8);
          fx.ring(box, GLASS.B!, 26, { round: true });
        }
        break;
      }
      case 'counters': {
        const at = now.get(e.object);
        if (!at || moves.has(e.object)) break;
        const up = e.delta > 0 && e.counter !== '-1/-1';
        const name = e.counter === '+1/+1' || e.counter === '-1/-1' ? e.counter.replace(/-/g, '−') : counterWord(e.counter);
        say(middle(at.box), `${e.delta > 0 ? '' : '−'}${Math.abs(e.delta) > 1 ? `${Math.abs(e.delta)}× ` : ''}${name}`, up ? 'up' : 'down', e.object);
        fx.rise(at.box, up ? GLASS_LIT.W! : GLASS_LIT.B!, 9);
        fx.ring(at.box, up ? GLASS_LIT.W! : GLASS.B!, 14, { width: 3 });
        break;
      }
      case 'created':
      case 'emblem': {
        const at = now.get(e.object);
        if (!at || flown.has(e.object)) break;
        flown.add(e.object);
        const cs = colors(e.object);
        fx.gather(at.box, GLASS_LIT[cs[0]!]!, 16);
        at.el.animate([{ transform: 'scale(.2) rotate(-10deg)', opacity: 0 }, { transform: 'scale(.2) rotate(-10deg)', opacity: 0, offset: 0.35 }, { transform: 'scale(1.12) rotate(2deg)', opacity: 1, offset: 0.75 }, { transform: 'none' }], { duration: 480 * pace, easing: 'ease-out', id: 'pulse' });
        fx.after(330, () => fx.ring(at.box, GLASS_LIT[cs[0]!]!, 20));
        break;
      }
      case 'transformed':
      case 'flipped':
      case 'turned_face_up': {
        const at = now.get(e.object);
        if (!at) break;
        at.el.animate([{ transform: 'perspective(900px) rotateY(180deg)' }, { transform: 'perspective(900px) rotateY(0deg)' }], { duration: 520 * pace, easing: 'cubic-bezier(.3,.1,.2,1)', id: 'pulse' });
        fx.rise(at.box, GLASS_LIT[colors(e.object)[0]!]!, 18);
        break;
      }
      case 'attacks_declared':
        e.attacks.forEach((a, i) => {
          const at = now.get(a.attacker)?.box ?? was.get(a.attacker)?.box;
          if (!at) return;
          fx.after(i * 60, () => {
            fx.ring(at, '#ff6a45', 22, { width: 4 });
            fx.sparks(at, ['R'], 9);
          });
        });
        if (e.attacks.length) sounds.attack();
        break;
      case 'blocks_declared':
        for (const b of e.blocks) {
          const at = now.get(b.blocker)?.box;
          if (at) fx.ring(at, '#ffb46a', 18, { width: 4 });
        }
        break;
      case 'monarch': {
        const at = plateBox(root, e.player);
        if (at) fx.rise(at, GLASS_LIT.W!, 24);
        break;
      }
      case 'player_lost': {
        const at = plateBox(root, e.player);
        if (at) {
          fx.shatter(at, ['R', 'B', 'C'], 60, 1.7);
          fx.ring(at, '#ff6a45', 120, { round: true, width: 8, seconds: 0.9 });
        }
        hurt += 12;
        break;
      }
      case 'turn_began':
        sounds.turn(e.player === viewer);
        break;
      default:
    }
  }
  if (hurt > 0) {
    if (hurt >= 2) shake(root, 2 + hurt * 0.75, pace);
    sounds.hit(hurt);
  }
}

/** The movements that take a card from its place (unlike a fade, or a turn on the spot). */
const MOVING = new Set(['slide', 'pulse', 'shake', 'lunge']);

/** Watches the table and plays each frame of the playback on it. */
export function useChoreography(root: React.RefObject<HTMLElement | null>, layer: React.RefObject<HTMLElement | null>, playback: Playback, shown: GameState, seat: PlayerId, speed: Speed) {
  const fx = useRef<Fx | null>(null);
  const last = useRef<Snaps>(new Map());
  const played = useRef<unknown>(null);
  const lastShown = useRef(shown);
  const lastSeat = useRef(seat);
  useEffect(() => {
    if (!layer.current) return;
    const f = new Fx(layer.current);
    fx.current = f;
    return () => {
      f.destroy();
      fx.current = null;
    };
  }, [layer]);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const frame = playback.frame;
    const f = fx.current;
    const still = speed === 'off' || reducedMotion();
    if (f && frame && played.current !== frame && !still) {
      played.current = frame;
      f.pace = Math.max(frame.pace, 0.35);
      // Everything is measured where it lies, not where the last movement has it just now.
      const back: { el: HTMLElement; at: string }[] = [];
      for (const a of el.getAnimations({ subtree: true })) {
        if (!MOVING.has(a.id)) continue;
        const t = (a.effect as KeyframeEffect | null)?.target as HTMLElement | null;
        // A lunge ends where the blow lands, and it goes back from there.
        if (a.id === 'lunge' && frame.phase === 'main' && t?.isConnected) back.push({ el: t, at: getComputedStyle(t).transform });
        a.cancel();
      }
      const now = snapshot(el);
      if (playback.skipped) f.stop();
      else {
        const scene: Scene = { root: el, fx: f, was: last.current, now, g0: frame.beat.before, g1: frame.beat.after, events: frame.beat.events, turned: lastSeat.current !== seat };
        if (frame.phase === 'lead') playLead(scene, frame.ms);
        else playMain(scene, seat);
        for (const b of back) b.el.animate([{ transform: b.at, zIndex: 40 }, { transform: 'none', zIndex: 40 }], { duration: 260 * f.pace, easing: 'cubic-bezier(.2,.8,.3,1)', id: 'slide' });
      }
      last.current = now;
    } else {
      if (!frame && f && lastShown.current !== shown) f.stop();
      // (Where nothing is ever going to move, nobody asks where it was.)
      last.current = still ? new Map() : snapshot(el);
    }
    lastShown.current = shown;
    lastSeat.current = seat;
  });

  // Where cards are changes with the window too; the next move starts from there.
  const measure = useCallback(() => {
    if (root.current && speed !== 'off' && !reducedMotion()) last.current = snapshot(root.current);
  }, [root, speed]);
  useEffect(() => {
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure]);
  return fx;
}

import { GLASS, GLASS_LIT } from '../components/glass';

/**
 * What flies, glows and breaks on the table, drawn on one canvas over it (and a few short-lived elements: cards in
 * flight and numbers). It knows nothing about the game — see choreography.ts for what happens when.
 *
 * Card scans are only ever moved, turned and scaled, whole and opaque: light and shards start at a card's edge and go
 * outward, never over its face.
 */

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}
export interface Pt {
  x: number;
  y: number;
}
export const middle = (b: Box): Pt => ({ x: b.left + b.width / 2, y: b.top + b.height / 2 });
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)]!;

/** A point on a box's edge, and the way out from there. */
function edgePoint(b: Box): Pt & { ox: number; oy: number } {
  const c = middle(b);
  const at = Math.random() * 2 * (b.width + b.height);
  let x: number;
  let y: number;
  if (at < b.width) [x, y] = [b.left + at, b.top];
  else if (at < 2 * b.width) [x, y] = [b.left + at - b.width, b.top + b.height];
  else if (at < 2 * b.width + b.height) [x, y] = [b.left, b.top + at - 2 * b.width];
  else [x, y] = [b.left + b.width, b.top + at - 2 * b.width - b.height];
  const d = Math.hypot(x - c.x, y - c.y) || 1;
  return { x, y, ox: (x - c.x) / d, oy: (y - c.y) / d };
}

interface Mote {
  t: number;
  life: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  sprite: HTMLCanvasElement;
  drag: number;
  lift: number;
  /** Travels to a point along a bend instead of drifting. */
  path?: { a: Pt; m: Pt; b: Pt };
}
interface Shard {
  t: number;
  life: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  turn: number;
  spin: number;
  tip: number;
  tipSpin: number;
  shape: Pt[];
  fill: string;
  edge: string;
}
interface Ring {
  t: number;
  life: number;
  box: Box;
  grow: number;
  color: string;
  width: number;
  round: boolean;
}
interface Bolt {
  t: number;
  life: number;
  a: Pt;
  m: Pt;
  b: Pt;
  color: string;
  size: number;
  done: () => void;
  shed: number;
}

const bend = (a: Pt, m: Pt, b: Pt, t: number): Pt => ({ x: (1 - t) ** 2 * a.x + 2 * (1 - t) * t * m.x + t * t * b.x, y: (1 - t) ** 2 * a.y + 2 * (1 - t) * t * m.y + t * t * b.y });
/** A point off to one side of the line between two others, for a path that bends. */
const beside = (a: Pt, b: Pt, k: number): Pt => ({ x: (a.x + b.x) / 2 - (b.y - a.y) * k, y: (a.y + b.y) / 2 + (b.x - a.x) * k });

const sprites = new Map<string, HTMLCanvasElement>();
function glow(color: string): HTMLCanvasElement {
  const had = sprites.get(color);
  if (had) return had;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, '#fff');
  g.addColorStop(0.14, color);
  g.addColorStop(0.42, `${color}55`);
  g.addColorStop(1, `${color}00`);
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  sprites.set(color, c);
  return c;
}

export class Fx {
  readonly layer: HTMLElement;
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D | null;
  private motes: Mote[] = [];
  private shards: Shard[] = [];
  private rings: Ring[] = [];
  private bolts: Bolt[] = [];
  private raf = 0;
  private last = 0;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  /** 1 at full speed; less makes everything shorter. */
  pace = 1;

  constructor(layer: HTMLElement) {
    this.layer = layer;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'fx-canvas';
    layer.prepend(this.canvas);
    this.g = this.canvas.getContext('2d');
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.stop();
    this.canvas.remove();
  }

  /** Ends everything in progress at once. */
  stop() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.motes = [];
    this.shards = [];
    this.rings = [];
    this.bolts = [];
    this.layer.querySelectorAll('.flight, .fx-num').forEach((n) => n.remove());
  }

  after(ms: number, f: () => void) {
    if (ms <= 0) {
      f();
      return;
    }
    const t = setTimeout(() => {
      this.timers.delete(t);
      f();
    }, ms * this.pace);
    this.timers.add(t);
  }

  private wake() {
    if (this.raf || !this.g) return;
    this.last = 0;
    this.raf = requestAnimationFrame(this.draw);
  }

  private draw = (ms: number) => {
    this.raf = 0;
    const g = this.g!;
    const dt = this.last ? Math.min(0.05, (ms - this.last) / 1000) : 0.016;
    this.last = ms;
    const ratio = Math.min(window.devicePixelRatio || 1, 1.75);
    const w = Math.round(window.innerWidth * ratio);
    const h = Math.round(window.innerHeight * ratio);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, window.innerWidth, window.innerHeight);
    const k = dt / Math.max(this.pace, 0.3);

    g.globalCompositeOperation = 'lighter';
    this.rings = this.rings.filter((r) => {
      r.t += k;
      const p = r.t / r.life;
      if (p >= 1) return false;
      if (p < 0) return true;
      const e = 1 - (1 - p) ** 3;
      const grow = r.grow * e;
      g.globalAlpha = (1 - p) ** 1.6;
      g.strokeStyle = r.color;
      g.lineWidth = r.width * (1 - p * 0.75);
      g.beginPath();
      const b = r.box;
      if (r.round) g.arc(b.left + b.width / 2, b.top + b.height / 2, Math.max(b.width, b.height) / 2 + grow, 0, 7);
      else g.roundRect(b.left - grow, b.top - grow, b.width + 2 * grow, b.height + 2 * grow, 6 + grow * 0.7);
      g.stroke();
      return true;
    });
    this.bolts = this.bolts.filter((b) => {
      b.t += k;
      const p = Math.min(1, b.t / b.life);
      if (p <= 0) return true;
      const e = p * p * (3 - 2 * p);
      const at = bend(b.a, b.m, b.b, e);
      b.shed += k * 110;
      while (b.shed > 1) {
        b.shed -= 1;
        this.motes.push({ t: 0, life: rnd(0.25, 0.55), x: at.x + rnd(-3, 3), y: at.y + rnd(-3, 3), vx: rnd(-26, 26), vy: rnd(-26, 26), size: rnd(8, 20) * b.size, sprite: glow(b.color), drag: 2, lift: 0 });
      }
      g.globalAlpha = 1;
      const s = 58 * b.size;
      g.drawImage(glow(b.color), at.x - s / 2, at.y - s / 2, s, s);
      if (p >= 1) {
        b.done();
        return false;
      }
      return true;
    });
    this.motes = this.motes.filter((m) => {
      m.t += k;
      const p = m.t / m.life;
      if (p >= 1) return false;
      if (p < 0) return true;
      if (m.path) {
        const e = p * p * (3 - 2 * p);
        const at = bend(m.path.a, m.path.m, m.path.b, e);
        m.x = at.x;
        m.y = at.y;
      } else {
        m.vx *= 1 - m.drag * k;
        m.vy = m.vy * (1 - m.drag * k) - m.lift * k;
        m.x += m.vx * k;
        m.y += m.vy * k;
      }
      const s = m.size * (m.path ? 1 : 1 - p * 0.55);
      g.globalAlpha = Math.min(1, p * 8) * (m.path ? 1 - p ** 6 : (1 - p) ** 1.2);
      g.drawImage(m.sprite, m.x - s / 2, m.y - s / 2, s, s);
      return true;
    });
    g.globalCompositeOperation = 'source-over';
    this.shards = this.shards.filter((s) => {
      s.t += k;
      const p = s.t / s.life;
      if (p >= 1) return false;
      if (p < 0) return true;
      s.vx *= 1 - 1.5 * k;
      s.vy = s.vy * (1 - 1.1 * k) + 620 * k;
      s.x += s.vx * k;
      s.y += s.vy * k;
      s.turn += s.spin * k;
      s.tip += s.tipSpin * k;
      const lean = Math.cos(s.tip);
      g.save();
      g.translate(s.x, s.y);
      g.rotate(s.turn);
      g.scale(1, Math.abs(lean) * 0.9 + 0.1);
      g.globalAlpha = Math.min(1, (1 - p) * 2.4) * (0.66 + 0.34 * Math.abs(lean));
      g.beginPath();
      s.shape.forEach((q, i) => (i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)));
      g.closePath();
      // Glass catches the light as it turns.
      g.fillStyle = Math.abs(lean) > 0.93 ? s.edge : s.fill;
      g.fill();
      g.lineWidth = 0.9;
      g.strokeStyle = s.edge;
      g.stroke();
      g.restore();
      return true;
    });
    g.globalAlpha = 1;
    if (this.motes.length || this.shards.length || this.rings.length || this.bolts.length) this.raf = requestAnimationFrame(this.draw);
    else g.clearRect(0, 0, window.innerWidth, window.innerHeight);
  };

  // ---- light ---------------------------------------------------------------

  /** Sparks off a box's edges. */
  sparks(b: Box, colors: readonly string[], n = 14, force = 1) {
    if (!b.width) return;
    for (let i = 0; i < n; i++) {
      const p = edgePoint(b);
      const v = rnd(30, 170) * force;
      this.motes.push({ t: -rnd(0, 0.06), life: rnd(0.35, 0.95), x: p.x, y: p.y, vx: p.ox * v + rnd(-20, 20), vy: p.oy * v + rnd(-20, 20), size: rnd(7, 22), sprite: glow(GLASS_LIT[pick(colors)] ?? pick(colors)), drag: 2.4, lift: 26 });
    }
    this.wake();
  }

  /** Motes rising from a box: a blessing, a gain. */
  rise(b: Box, color: string, n = 16) {
    for (let i = 0; i < n; i++) {
      const p = edgePoint(b);
      this.motes.push({ t: -rnd(0, 0.35), life: rnd(0.6, 1.2), x: p.x, y: p.y, vx: rnd(-14, 14), vy: rnd(-40, -10), size: rnd(7, 20), sprite: glow(color), drag: 0.6, lift: 70 });
    }
    this.wake();
  }

  /** Motes drawn in from around a box: something forming there. */
  gather(b: Box, color: string, n = 18) {
    const c = middle(b);
    for (let i = 0; i < n; i++) {
      const a = rnd(0, 7);
      const r = Math.max(b.width, b.height) * rnd(0.9, 1.5);
      const from = { x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r };
      const e = edgePoint(b);
      this.motes.push({ t: -rnd(0, 0.12), life: rnd(0.28, 0.42), x: from.x, y: from.y, vx: 0, vy: 0, size: rnd(8, 20), sprite: glow(color), drag: 0, lift: 0, path: { a: from, m: beside(from, e, 0.35), b: e } });
    }
    this.wake();
  }

  /** Motes streaming from one place to another (mana to a spell). */
  stream(a: Pt, b: Pt, color: string, n = 7, seconds = 0.46) {
    for (let i = 0; i < n; i++) {
      const from = { x: a.x + rnd(-14, 14), y: a.y + rnd(-14, 14) };
      const to = { x: b.x + rnd(-16, 16), y: b.y + rnd(-22, 22) };
      this.motes.push({ t: -i * 0.028, life: seconds * rnd(0.85, 1.15), x: from.x, y: from.y, vx: 0, vy: 0, size: rnd(12, 26), sprite: glow(color), drag: 0, lift: 0, path: { a: from, m: beside(from, to, rnd(-0.28, 0.28)), b: to } });
    }
    this.wake();
  }

  /** A ring of light opening from a box's edge. */
  ring(b: Box, color: string, grow = 26, o: { round?: boolean; width?: number; seconds?: number; delay?: number } = {}) {
    if (!b.width) return;
    this.rings.push({ t: -(o.delay ?? 0) / 1000, life: o.seconds ?? 0.55, box: { left: b.left, top: b.top, width: b.width, height: b.height }, grow, color, width: o.width ?? 4, round: Boolean(o.round) });
    this.wake();
  }

  /** A bolt of light from one place to another. */
  bolt(a: Pt, b: Pt, color: string, ms: number, size = 1): Promise<void> {
    return new Promise((done) => {
      this.bolts.push({ t: 0, life: ms / 1000, a, m: beside(a, b, 0.16), b, color, size, done, shed: 0 });
      this.wake();
    });
  }

  /** Breaks: glass flying from a box's edges. */
  shatter(b: Box, colors: readonly string[], n = 22, force = 1) {
    if (!b.width) return;
    const big = Math.max(5, Math.min(b.width, b.height) * 0.17);
    for (let i = 0; i < n; i++) {
      const p = edgePoint(b);
      const c = pick(colors);
      const s = rnd(0.45, 1.25) * big;
      const corners = Math.random() < 0.55 ? 3 : 4;
      const shape = Array.from({ length: corners }, (_, j) => {
        const a = (j / corners) * Math.PI * 2 + rnd(-0.45, 0.45);
        const r = s * rnd(0.55, 1.15);
        return { x: Math.cos(a) * r, y: Math.sin(a) * r };
      });
      const v = rnd(70, 330) * force;
      this.shards.push({ t: -rnd(0, 0.05), life: rnd(0.65, 1.25), x: p.x, y: p.y, vx: p.ox * v + rnd(-30, 30), vy: p.oy * v - rnd(40, 170) * force, turn: rnd(0, 7), spin: rnd(-9, 9), tip: rnd(0, 7), tipSpin: rnd(-14, 14), shape, fill: `${GLASS[c] ?? c}e0`, edge: GLASS_LIT[c] ?? '#ffffff' });
    }
    this.wake();
  }

  // ---- elements --------------------------------------------------------------

  /** A number that rises from a point: damage dealt, a counter added. */
  say(at: Pt, text: string, kind: 'dmg' | 'gain' | 'up' | 'down') {
    const el = document.createElement('span');
    el.className = `fx-num ${kind}`;
    el.textContent = text;
    el.style.left = `${at.x}px`;
    el.style.top = `${at.y}px`;
    this.layer.append(el);
    const a = el.animate(
      [
        { transform: 'translate(-50%,-50%) scale(.3)', opacity: 0 },
        { transform: 'translate(-50%,-62%) scale(1.35)', opacity: 1, offset: 0.14 },
        { transform: 'translate(-50%,-66%) scale(1)', opacity: 1, offset: 0.28 },
        { transform: 'translate(-50%,-90%) scale(1)', opacity: 1, offset: 0.72 },
        { transform: 'translate(-50%,-150%) scale(.94)', opacity: 0 },
      ],
      { duration: 1050 * Math.max(this.pace, 0.6), easing: 'ease-out' },
    );
    a.onfinish = () => el.remove();
    a.oncancel = () => el.remove();
  }

  /**
   * A card on its way from one place to another: a copy of its picture that arcs across the table. `back`: it starts
   * (or, with `tuck`, ends) face down and turns over on the way.
   */
  fly(o: { face: HTMLElement | null; back?: HTMLElement | null; from: Box; to: Box; ms: number; delay?: number; arc?: number; lift?: number; turned?: number; tuck?: boolean; drop?: boolean; onLand?: () => void }) {
    const ms = o.ms * this.pace;
    const delay = (o.delay ?? 0) * this.pace;
    const el = document.createElement('div');
    el.className = 'flight';
    // Built at the larger of its two sizes, so it's never a small picture stretched.
    const big = o.from.width > o.to.width ? o.from : o.to;
    const w = Math.max(24, Math.min(big.width, big.height * (63 / 88)));
    const h = w * (88 / 63);
    el.style.width = `${w}px`;
    el.style.height = `${h}px`;
    const inner = document.createElement('div');
    inner.className = 'flight-in';
    const side = (src: HTMLElement | null | undefined, cls: string) => {
      const d = document.createElement('div');
      d.className = `flight-side ${cls}`;
      const card = src?.cloneNode(true) as HTMLElement | undefined;
      if (card) d.append(card);
      return d;
    };
    if (o.face) inner.append(side(o.face, 'front'));
    if (o.back || !o.face) inner.append(side(o.back ?? null, o.face ? 'back' : 'front'));
    el.append(inner);
    this.layer.append(el);
    const a = middle(o.from);
    const b = middle(o.to);
    const sa = Math.min(o.from.width, o.from.height * (63 / 88)) / w;
    const sb = Math.min(o.to.width, o.to.height * (63 / 88)) / w;
    const m = beside(a, b, o.arc ?? 0.14);
    const lift = o.lift ?? 0.22;
    const N = 12;
    const frames: Keyframe[] = [];
    for (let i = 0; i <= N; i++) {
      const p = i / N;
      // Quick away, then settling; a card that drops onto the battlefield speeds up at the end instead.
      const e = o.drop ? p * p * (2.2 - 1.2 * p) : 1 - (1 - p) ** 2.4;
      const at = bend(a, m, b, e);
      const s = sa + (sb - sa) * e + Math.sin(Math.PI * Math.min(1, p * (o.drop ? 1.15 : 1))) * lift * Math.max(sa, sb);
      frames.push({ offset: p, transform: `translate(${(at.x - w / 2).toFixed(1)}px,${(at.y - h / 2).toFixed(1)}px) scale(${s.toFixed(3)}) rotate(${((o.turned ?? 0) * (1 - e)).toFixed(1)}deg)` });
    }
    const flip = Boolean(o.face && o.back);
    if (flip) {
      const [r0, r1] = o.tuck ? [0, 180] : [180, 0];
      inner.animate([{ transform: `rotateY(${r0}deg)` }, { transform: `rotateY(${r0 + (r1 - r0) * 0.12}deg)`, offset: 0.2 }, { transform: `rotateY(${r1}deg)`, offset: 0.82 }, { transform: `rotateY(${r1}deg)` }], { duration: ms, delay, fill: 'both', easing: 'linear' });
    }
    const fl = el.animate(frames, { duration: ms, delay, fill: 'both', easing: 'linear' });
    fl.onfinish = () => {
      el.remove();
      o.onLand?.();
    };
    fl.oncancel = () => el.remove();
  }
}

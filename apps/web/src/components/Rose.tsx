import type { CSSProperties, ReactNode } from 'react';
import { GLASS, GLASS_LIT, glassOf } from './glass';

/**
 * A rose window: twelve petals about an eye, with a ring of roundels outside them when there's room for the detail. It
 * is the app's mark, what turns while something loads, and (as a ring of panes) the frame of a player's life total,
 * whose panes go dark as the life runs out.
 */

const TAU = Math.PI * 2;
const xy = (r: number, a: number) => `${(r * Math.sin(a)).toFixed(2)},${(-r * Math.cos(a)).toFixed(2)}`;

/** One pane between two radii, narrow at the inner end and arched at the outer; `lead` is half the came's width. */
function petal(i: number, n: number, r0: number, r1: number, lead: number, arch: number): string {
  const mid = (i + 0.5) * (TAU / n);
  const half = TAU / n / 2;
  const a0 = half - lead / r0;
  const a1 = half - lead / r1;
  const shoulder = r1 - arch;
  return `M${xy(r0, mid - a0)} L${xy(shoulder, mid - a1)} Q${xy(r1 + arch * 0.35, mid - a1 * 0.62)} ${xy(r1, mid)} Q${xy(r1 + arch * 0.35, mid + a1 * 0.62)} ${xy(shoulder, mid + a1)} L${xy(r0, mid + a0)} A${r0},${r0} 0 0 0 ${xy(r0, mid - a0)} Z`;
}

/** Which of the colours each pane has: they alternate, with a paler pane now and then, as old glass does. */
const paneFill = (colors: string[], i: number, step = 1): string => {
  const c = colors[(i * step) % colors.length]!;
  return (i * 5 + 2) % 7 === 0 ? GLASS_LIT[c]! : GLASS[c]!;
};

export function Rose({ colors, detail = 'mark', className = '', turning = false, style }: { colors?: readonly string[]; detail?: 'mark' | 'full'; className?: string; turning?: boolean; style?: CSSProperties }) {
  const own = colors ? glassOf(colors) : ['W', 'U', 'B', 'R', 'G'];
  const full = detail === 'full';
  const k = full ? 0.5 : 1;
  return (
    <svg className={`rose${turning ? ' turning' : ''} ${className}`} viewBox="-100 -100 200 200" aria-hidden="true" style={style}>
      <circle r="99" className="rose-lead" />
      <g className="rose-petals">
        {Array.from({ length: 12 }, (_, i) => (
          <path key={i} className="pane" style={{ ['--i' as string]: i }} d={petal(i, 12, 27 * k, 94 * k, full ? 1.7 : 3.4, full ? 9 : 17)} fill={paneFill(own, i)} />
        ))}
      </g>
      <circle r={20 * k} className="pane" style={{ ['--i' as string]: 0 }} fill={GLASS_LIT[own[0]!]} />
      {full && (
        <>
          <g className="rose-ring">
            {Array.from({ length: 24 }, (_, i) => (
              <path key={i} className="pane" style={{ ['--i' as string]: i / 2 }} d={petal(i, 24, 51, 60, 1.3, 0)} fill={paneFill(own, i + 1, 2)} />
            ))}
          </g>
          {Array.from({ length: 12 }, (_, i) => {
            const a = (i + 0.5) * (TAU / 12);
            const b = i * (TAU / 12);
            return (
              <g key={i}>
                <circle className="pane" style={{ ['--i' as string]: i }} cx={73.5 * Math.sin(a)} cy={-73.5 * Math.cos(a)} r="10.6" fill={paneFill(own, i + 2, 3)} />
                <circle className="pane" style={{ ['--i' as string]: i }} cx={80 * Math.sin(b)} cy={-80 * Math.cos(b)} r="5" fill={paneFill(own, i + 4)} />
              </g>
            );
          })}
          {Array.from({ length: 36 }, (_, i) => (
            <path key={i} className="pane" style={{ ['--i' as string]: i / 3 }} d={petal(i, 36, 88.5, 97, 1.1, 0)} fill={paneFill(own, i, 3)} />
          ))}
        </>
      )}
    </svg>
  );
}

/**
 * A ring of twelve panes around whatever is inside it. `lit` (0 to 1) is how many of them still have light behind
 * them, clockwise from the top.
 */
export function Roundel({ colors, lit = 1, children }: { colors: readonly string[]; lit?: number; children?: ReactNode }) {
  const own = glassOf(colors);
  const on = Math.max(0, Math.min(12, Math.ceil(lit * 12 - 0.001)));
  return (
    <>
      <svg className="roundel" viewBox="-100 -100 200 200" aria-hidden="true">
        <circle r="99" className="rose-lead" />
        {Array.from({ length: 12 }, (_, i) => (
          <path key={i} className={i < on ? 'pane' : 'pane out'} d={petal(i, 12, 69, 95, 3, 0)} fill={paneFill(own, i)} />
        ))}
        <circle r="64" className="roundel-eye" />
      </svg>
      {children}
    </>
  );
}

/** What's on screen while something loads. */
export function Loading({ children }: { children: ReactNode }) {
  return (
    <div className="loading" role="status">
      <Rose turning detail="full" />
      <p>{children}</p>
    </div>
  );
}

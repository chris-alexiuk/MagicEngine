/**
 * The colours of the glass. Everything lit in the app (the light on the table, a seat's roundel, the shards a
 * permanent breaks into) takes its colour from here, so a red deck is the same red everywhere.
 */

export type RGB = [number, number, number];

/** Window glass for each colour of mana, and clear glass for none. */
export const GLASS: Record<string, string> = { W: '#ffe9a8', U: '#2f86f0', B: '#9a5fd0', R: '#f0452a', G: '#22b566', C: '#b9c6d2' };

/** The same glass with light behind it: highlights, small text and sparks. */
export const GLASS_LIT: Record<string, string> = { W: '#fff6d6', U: '#8cc4ff', B: '#d3a8ff', R: '#ff9a7a', G: '#86efb4', C: '#eef4f8' };

/** The colours to paint a seat, a deck or a card with: its own, or clear glass. */
export const glassOf = (colors: readonly string[] | undefined): string[] => {
  const own = (colors ?? []).filter((c) => c !== 'C' && GLASS[c]);
  return own.length ? own : ['C'];
};

export function rgb(hex: string): RGB {
  const n = Number.parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Whether to keep still: the system asks for reduced motion. */
export const reducedMotion = (): boolean => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

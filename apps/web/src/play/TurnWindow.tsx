import type { Step } from '@mtg/engine';
import { useId } from 'react';
import { GLASS, GLASS_LIT, glassOf } from '../components/glass';
import { TURN_STEPS } from './session';

/**
 * The turn as a row of lancet windows, one for each part of it. The light stands in the one the game is at, in the
 * colours of whoever's turn it is; the ones still to come are dim (and are buttons: play on to there); the ones behind
 * are dark.
 */
export const PHASES: { steps: Step[]; label: string; goto: Step }[] = [
  { steps: ['untap', 'upkeep'], label: 'Upkeep', goto: 'upkeep' },
  { steps: ['draw'], label: 'Draw', goto: 'draw' },
  { steps: ['main1'], label: 'Main 1', goto: 'main1' },
  { steps: ['beginning_of_combat', 'declare_attackers', 'declare_blockers', 'combat_damage', 'end_of_combat'], label: 'Combat', goto: 'beginning_of_combat' },
  { steps: ['main2'], label: 'Main 2', goto: 'main2' },
  { steps: ['end', 'cleanup'], label: 'End', goto: 'end' },
];

/** Combat's steps, in a word each: it's written under a narrow window. */
const IN_COMBAT: Partial<Record<Step, string>> = { declare_attackers: 'Attackers', declare_blockers: 'Blockers', combat_damage: 'Damage' };

/** How far through its day a turn is at each step, for the light on the table. */
export const sunAt = (step: Step): number => {
  const at: Partial<Record<Step, number>> = { untap: 0.06, upkeep: 0.1, draw: 0.2, main1: 0.36, beginning_of_combat: 0.48, declare_attackers: 0.5, declare_blockers: 0.53, combat_damage: 0.56, end_of_combat: 0.6, main2: 0.7, end: 0.88, cleanup: 0.94 };
  return at[step] ?? 0.4;
};

const ARCH = 'M4,58 V25 C4,14 11,6 22,1.5 C33,6 40,14 40,25 V58 Z';

function Lancet({ colors, combat }: { colors: string[]; combat: boolean }) {
  const id = useId();
  const own = combat ? ['R', 'W'] : colors;
  const a = GLASS[own[0]!]!;
  const b = GLASS[own[own.length - 1]!]!;
  const pale = GLASS_LIT[own[0]!]!;
  return (
    <svg className="lancet" viewBox="0 0 44 60" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={pale} />
          <stop offset=".4" stopColor={a} />
          <stop offset="1" stopColor={b} />
        </linearGradient>
      </defs>
      <path d={ARCH} className="lancet-lead" />
      <path d={ARCH} className="lancet-glass" fill={`url(#${id})`} />
      <path d="M22,2 V58 M5,42 L22,29 L39,42 M5,29 L22,16 L39,29 M5,55 L22,42 L39,55" className="lancet-came" />
    </svg>
  );
}

export function TurnWindow({ step, colors, mine, usual, goTo, toggleStop }: { step: Step; colors: readonly string[]; mine: boolean; /** The seat's usual stops, marked on the steps. */ usual: Step[]; /** Passes until a later step of this turn (null when the seat can't pass now). */ goTo: ((s: Step) => void) | null; /** Adds or removes a usual stop for this kind of turn (the seat's own, or another player's). */ toggleStop: ((s: Step) => void) | null }) {
  const at = TURN_STEPS.indexOf(step);
  const glass = glassOf(colors);
  const whose = mine ? 'your turns' : 'other players’ turns';
  return (
    <ol className="steps" aria-label="Steps of the turn" style={{ ['--glass' as string]: GLASS[glass[0]!] }}>
      {PHASES.map((ph) => {
        const now = ph.steps.includes(step);
        const later = TURN_STEPS.indexOf(ph.goto) > at;
        const can = later && Boolean(goTo);
        const stop = ph.steps.some((s) => usual.includes(s));
        const label = now ? (IN_COMBAT[step] ?? ph.label) : ph.label;
        return (
          <li key={ph.label} className={`step${now ? ' now' : later ? ' later' : ' past'}${stop ? ' stop' : ''}`} aria-current={now ? 'step' : undefined}>
            <button
              type="button"
              aria-disabled={!can}
              onClick={() => can && goTo?.(ph.goto)}
              onContextMenu={(e) => {
                e.preventDefault();
                toggleStop?.(ph.goto);
              }}
              title={`${can ? `Pass until ${ph.label === 'End' ? 'the end step' : ph.label.toLowerCase()} and stop there. ` : ''}${toggleStop ? `Right-click to ${stop ? 'stop' : 'start'} stopping here on ${whose}.` : ''}`}
            >
              <Lancet colors={glass} combat={ph.label === 'Combat'} />
              <span className="step-name">{label}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

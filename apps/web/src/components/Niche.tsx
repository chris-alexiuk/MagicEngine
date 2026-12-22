import type { CardDef } from '@mtg/schema';
import type { CSSProperties, ReactNode } from 'react';
import { CardView } from './Card';
import { GLASS, glassOf } from './glass';

/**
 * A commander in an arched niche, lit in its colours: how a deck looks wherever there's a choice of decks. The card is
 * whole inside the arch, never cut by it.
 */
export function Niche({ colors, cards, className = '', empty, children }: { colors: readonly string[]; cards: CardDef[]; className?: string; /** What stands there when there's no commander. */ empty?: ReactNode; children?: ReactNode }) {
  const own = glassOf(colors);
  const style = { ['--a' as string]: GLASS[own[0]!], ['--b' as string]: GLASS[own[own.length - 1]!], ['--c' as string]: GLASS[own[Math.floor(own.length / 2)]!] } as CSSProperties;
  return (
    <div className={`niche ${className}`} style={style}>
      <span className={`niche-cards n${Math.max(1, cards.length)}`}>
        {cards.length ? (
          cards.map((c) => (
            <span key={c.id} className="niche-card">
              <CardView card={c} sizes="190px" />
            </span>
          ))
        ) : (
          <span className={empty ? 'niche-card window' : 'niche-card empty'}>{empty}</span>
        )}
      </span>
      {children}
    </div>
  );
}

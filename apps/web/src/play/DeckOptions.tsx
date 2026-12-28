import { deckCount, type Deck } from '../deck/model';
import { isReady } from './ready';

/** What a list of decks to pick from holds: this person's own first, then those that come with the app. */
export function DeckOptions({ decks }: { decks: readonly Deck[] }) {
  const groups = [
    { label: 'Your decks', of: decks.filter((d) => !isReady(d)) },
    { label: 'Ready to play', of: decks.filter((d) => isReady(d) && d.group === 'starter') },
    { label: 'Tournament cEDH lists, 2026', of: decks.filter((d) => isReady(d) && d.group === 'tournament') },
  ];
  return groups
    .filter((g) => g.of.length)
    .map((g) => (
      <optgroup key={g.label} label={g.label}>
        {g.of.map((d) => (
          <option key={d.id} value={d.id}>
            {isReady(d) ? d.name : `${d.name} (${deckCount(d)})`}
          </option>
        ))}
      </optgroup>
    ));
}

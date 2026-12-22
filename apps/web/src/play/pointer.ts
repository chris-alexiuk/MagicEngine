/**
 * What the player last pointed with. A finger can't hover, and a tap both points and presses, so the table reads a
 * touch differently: the first tap on a card in hand raises it to be read, the next plays it.
 */
let last = 'mouse';
if (typeof window !== 'undefined') window.addEventListener('pointerdown', (e) => (last = e.pointerType || 'mouse'), true);

export const touching = (): boolean => last === 'touch';

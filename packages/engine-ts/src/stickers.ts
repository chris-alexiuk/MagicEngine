import type { CardDef } from '@mtg/schema';
import { nextRandom } from './rng.js';
import type { GameState, PlayerId } from './types.js';

/**
 * Name stickers (CR 123). A player who plays with stickers starts with at least ten different sheets and gets three of them at
 * random (CR 123.2a); each sheet has three name stickers, and is called by them: "Playable Delusionary Hydra".
 */

/** The three name stickers on a sheet. */
export const nameStickersOn = (sheet: string): string[] => sheet.replace('Hot Dog', 'Hot_Dog').split(' ').map((w) => w.replace('_', ' '));

/** CR 123.6e: how many different vowels a sticker has — A, E, I, O, U and Y. */
export const uniqueVowels = (sticker: string): number => new Set(sticker.toLowerCase().match(/[aeiouy]/g) ?? []).size;

/**
 * A deck list doesn't say which sheets a player brings. For one that says nothing: the ten with the most vowels on one sticker,
 * which is what the cards that count them want (Unfinity's 48 sheets, ranked by their best sticker, then their second).
 */
export const USUAL_SHEETS: readonly string[] = [
  'Playable Delusionary Hydra', 'Unsanctioned Ancient Juggler', 'Unassuming Gelatinous Serpent', 'Narrow-Minded Baloney Fireworks', 'Eldrazi Guacamole Tightrope',
  'Phyrexian Midway Bamboozle', 'Unglued Pea-Brained Dinosaur', 'Ancestral Hot Dog Minotaur', 'Misunderstood Trapeze Elf', 'Cursed Firebreathing Yogurt',
];

/** Whether a deck has a use for name stickers. */
export const wantsStickers = (cards: Iterable<CardDef | undefined>): boolean => [...cards].some((c) => c !== undefined && JSON.stringify(c.faces).includes('"name_sticker"'));

/** CR 123.2a: three of a player's sheets, at random; their stickers are what the player has all game (CR 123.2c). */
export function dealSheets(g: GameState, player: PlayerId, sheets: readonly string[]): void {
  const left = [...new Set(sheets)];
  const got: string[] = [];
  while (got.length < 3 && left.length) got.push(...left.splice(Math.floor(nextRandom(g) * left.length), 1));
  g.players[player]!.stickers = got.flatMap(nameStickersOn);
}

/** CR 123.3: a player's name stickers that aren't on anything they own, the most vowels first. */
export function freeStickers(g: GameState, player: PlayerId): string[] {
  const used = new Set(Object.values(g.objects).flatMap((o) => (o.owner === player ? (o.stickers ?? []) : [])));
  return (g.players[player]!.stickers ?? []).filter((s) => !used.has(s)).sort((a, b) => uniqueVowels(b) - uniqueVowels(a) || a.localeCompare(b));
}

/** CR 123.6: an object's name with its stickers' words in it — where the blank is, or before the rest. */
export const stickeredName = (name: string, stickers: readonly string[]): string => stickers.reduceRight((n, s) => (n.includes('_____') ? n.replace('_____', s) : `${s} ${n}`), name);

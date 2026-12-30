import type { AmountExpr, EffectNode, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { parseObjectRef } from './nouns.js';
import { parseAmount } from './words.js';
import { placed, SAID } from './repeats.js';
import { cap, cards, CREATED, effectsOf, MOVED, move, type Reader } from './whole.js';

/**
 * "Reveal cards from the top of your library until you reveal a creature card." (sets.ts), and what the text goes on to do with the card
 * looked for (`created`) and with the others: read one sentence at a time, each of whoever's cards they are.
 */

/** All that were revealed, still there; and those that aren't what was looked for. */
export const REVEALED: Ref = { ref: 'looked_at' };
export const OTHERS: Ref = { ref: 'among', of: REVEALED, filter: { otherThan: { ref: 'created' } } } as unknown as Ref;
const looking = (b: Binder): boolean => b.cards?.ref === 'looked_at' && b.card?.ref === 'created';

/** Where they go: "onto the battlefield tapped and attacking", "into their hand", "on the bottom of your library in a random order". */
function goes(what: Ref, where: string, b: Binder): EffectNode | null {
  const field = /^onto the battlefield( under your control)?( tapped)?( and attacking)?(?: attached to (.+?))?( under your control)?$/.exec(where);
  if (field) {
    const to = field[4] ? parseObjectRef(field[4], b) : null;
    if (field[4] && (!to || to.plural || to.targeted)) return null;
    // (Nobody else's cards come to you unless it says so: CR 110.2a.)
    const mine = field[1] || field[5] || !b.player || b.player.ref === 'you';
    return move(what, 'battlefield', { ...(mine ? { under: 'you' } : {}), ...(field[2] ? { tapped: true } : {}), ...(field[3] ? { attacking: true } : {}), ...(to ? { attachTo: to.ref } : {}) });
  }
  const zone = /^into (?:your|their|that player's) (hand|graveyard|library)$/.exec(where);
  if (zone) return move(what, zone[1]!, zone[1] === 'library' ? { position: 'shuffle' } : {});
  const bottom = /^on the bottom of (?:your|their|that player's) library in (a random|any) order$/.exec(where);
  return bottom ? move(what, 'library', bottom[1] === 'any' ? { position: 'bottom', order: 'any' } : { position: 'bottom_random' }) : null;
}
const PUTS = '(?:Then )?(?:[Yy]ou p|[Pp]|[Tt]hat player p|[Tt]hey p|[Tt]he player p)uts?';
const ONE = '(?:that card|it|those(?: [a-z]+)? cards|the [a-z]+ cards?(?: revealed this way)?|all [a-z]+ cards revealed this way)';
const REST = "(?:the (?:rest|others)|all (?:the )?other cards(?: (?:they|you))?(?: revealed)?(?: this way)?|the other cards(?: (?:they|you))? revealed this way)(?: of the revealed cards)?";
const WHERE = "((?:onto the battlefield|into (?:your|their|that player's)|on the bottom)[^.]*?)";

export const REVEALS: Reader[] = [
  // "Put that card onto the battlefield tapped and attacking and the rest on the bottom of your library in a random order."; "…, then shuffle the rest
  // into your library"; "That player puts all noncreature cards revealed this way into their graveyard, then you put the creature card …".
  [
    new RegExp(`^${PUTS} ${ONE} ${WHERE}(?:, then| and|, and)(?: (?:you )?(?:puts?|shuffles?))? ${REST} ${WHERE}\\.$`),
    (m, b) => {
      const [one, rest] = looking(b) ? [goes(CREATED, m[1]!, b), goes(OTHERS, m[2]!, b)] : [null, null];
      if (!one || !rest || one.to === 'library') return null;
      b.it = b.card = one.to === 'battlefield' ? MOVED : CREATED;
      if (one.to === 'battlefield') b.offLibrary = false;
      // (The rest first, so that "that creature" after this is the card looked for.)
      return [rest, one];
    },
  ],
  // … or by itself: "Put the nonland cards revealed this way into your hand", "You put that card onto the battlefield under your control".
  [
    new RegExp(`^${PUTS.replace('(?:[Yy]ou p', '(?:[Yy]ou (?:may )?p')} (?:that card|it|the [a-z]+ cards?(?: revealed this way)?|all [a-z]+ cards revealed this way) ${WHERE}\\.$`),
    (m, b) => {
      if (/ the rest | revealed cards /.test(m[0]!) || !looking(b)) return null;
      const one = goes(CREATED, m[1]!, b);
      if (!one || one.to === 'library') return null;
      if (one.to === 'battlefield') [b.it, b.offLibrary] = [MOVED, false];
      return / may /.test(m[0]!) ? [{ type: 'may', effects: [one] }] : [one];
    },
  ],
  // "Put the revealed cards on the bottom of your library in any order.", "That player puts the rest of the revealed cards into their graveyard."
  [
    new RegExp(`^${PUTS} (?:${REST}|(?:all |the )(?:revealed cards|cards revealed this way)(?: (?:not cast this way|that weren't (?:cast this way|put onto the battlefield)))?) ${WHERE}\\.$`),
    (m, b) => {
      const rest = b.cards?.ref === 'looked_at' ? goes(REVEALED, m[1]!, b) : null;
      return rest && rest.to !== 'battlefield' ? [rest] : null;
    },
  ],
  // Mirko Vosk, Destroy the Evidence: "… until they reveal four land cards, then puts those cards into their graveyard" — all of them.
  [
    /^(.+? cards from the top of (?:their|your) library until (?:they|you) reveal [^.]+? cards?), then puts? (?:those cards|all cards revealed this way) into (?:their|your) graveyard\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      return first?.length === 1 && first[0]!.type === 'exile_until' && first[0]!.reveal ? [...first, move(REVEALED, 'graveyard')] : null;
    },
  ],
  // Accumulate Wisdom: "Look at the top three cards of your library. Put those cards into your hand."
  [/^Put those cards into your hand\.$/, (_m, b) => (b.cards?.ref === 'looked_at' && b.card?.ref === 'looked_at' ? [move(REVEALED, 'hand')] : null)],
  // Jhoira: "You put that card onto the battlefield under your control and lose life equal to that permanent's mana value."
  [
    /^(You put that card onto the battlefield under your control) and (lose [^.]+)\.$/,
    (m, b) => {
      const put = effectsOf(`${m[1]}.`, b);
      const lose = put && effectsOf(`You ${m[2]}.`, b);
      return lose && [...put, ...lose];
    },
  ],
  // Telemin Performance: "That player puts all noncreature cards revealed this way into their graveyard, then you put the creature card onto …"
  [
    /^((?:That player|They) puts? all non([a-z]+) cards revealed this way into their graveyard), then (you put) the \2 card (onto [^.]+)\.$/,
    (m, b) => {
      const one = looking(b) ? goes(CREATED, m[4]!, b) : null;
      return one && [move(OTHERS, 'graveyard'), one];
    },
  ],
  // Spoils of the Vault
  [
    /^Exile all other cards revealed this way, and you lose 1 life for each of the exiled cards\.$/,
    (_m, b) => (looking(b) ? [move(OTHERS, 'exile'), { type: 'lose_life', amount: { kind: 'moved_this_way', how: 'exiled' }, who: { ref: 'you' } }] : null),
  ],
  // Spoils of the Vault, Tunnel Vision (CR 201.3)
  [
    /^Choose a card name\. (.*\bthe chosen name\b.*)$/s,
    (m, b) => {
      const rest = b.begun ? null : effectsOf(m[1], b);
      return rest && [{ type: 'choose_value', choice: 'card_name' }, ...rest];
    },
  ],
  // Sibylline Soothsayer (CR 702.62)
  [
    /^Exile that card with (\w+) time counters on it\. If it doesn't have suspend, it gains suspend\.$/,
    (m, b) => {
      const n = parseAmount(m[1]!);
      return looking(b) && typeof n === 'number' ? [move(CREATED, 'exile', { counters: { time: n }, gainSuspend: true })] : null;
    },
  ],
  // Trepanation Blade
  [
    /^The creature gets \+1\/\+0 until end of turn for each card revealed this way\.$/,
    (_m, b) => (b.revealing && /\bEquipment\b/.test(b.env.typeLine) ? [{ type: 'modify', what: { ref: 'attached' }, power: { kind: 'revealed' }, toughness: 0, until: 'eot' }] : null),
  ],
  // Erratic Mutation, Explosive Revelation: "Choose target creature. Reveal cards …. That creature gets …"
  [
    /^Choose (any target|target creature)\. (Reveal cards from the top .+)$/s,
    (m, b) => {
      const any = m[1] === 'any target';
      const to = b.addTarget({ what: any ? 'any' : 'object', filter: { types: any ? ['Creature', 'Planeswalker', 'Battle'] : ['Creature'] }, text: m[1]! });
      b.named = { ...b.named, [any ? 'that permanent or player' : 'that creature']: to };
      return effectsOf(m[2], b);
    },
  ],
  // Abundant Harvest: "Choose land or nonland. Reveal … until you reveal a card of the chosen kind. …"
  [
    /^Choose land or nonland\. (.+ of the chosen kind\..+)$/s,
    (m, b) => {
      const options = ['land', 'nonland'].map((k) => effectsOf(m[1]!.replace('a card of the chosen kind', `a ${k} card`), b.clone()));
      return options.every((o) => o) ? [{ type: 'choose_one', labels: ['Land', 'Nonland'], options: options as EffectNode[][] }] : null;
    },
  ],
  // Foster: "you may pay {1}. If you do, reveal cards …. Put that card into your hand and the rest into your graveyard.": all that is said of the cards
  // goes with revealing them.
  [
    /^((?:You may |Sacrifice (?:it|~))[^.]+)\. If you do, (reveal cards from the top of your library until .+)$/s,
    (m, b) => {
      const said = m[2]!.split(/(?<=\.) +/);
      if (b.begun || !said.slice(1).every((s) => /\b(?:that card|that creature|the rest|it|them|revealed|those)\b/.test(s))) return null;
      const does = effectsOf(`${m[1]}. If you do, ${SAID}.`, b);
      const then = does && effectsOf(cap(m[2]!), b);
      return then && placed(does!, ...then);
    },
  ],
  // Avenging Druid: "you may reveal cards from the top of your library until you reveal a land card. If you do, put that card …"
  [
    /^You may (reveal cards from the top of [^.]+)\. If you do, ([^.]+\.(?: .+)?)$/s,
    (m, b) => {
      const effects = effectsOf(`${cap(m[1]!)}. ${cap(m[2]!)}`, b);
      return effects && [{ type: 'may', effects }];
    },
  ],
];

/** "the number of nonland cards revealed this way". */
export function revealedCount(text: string, b: Binder): AmountExpr | null {
  const m = /^(?:the number of )?((?:[a-z]+ )?cards?) revealed this way$/.exec(text);
  const filter = m && b.revealing ? cards(m[1]!, b) : null;
  return filter ? ({ kind: 'revealed', ...(Object.keys(filter).length ? { filter } : {}) } as unknown as AmountExpr) : null;
}

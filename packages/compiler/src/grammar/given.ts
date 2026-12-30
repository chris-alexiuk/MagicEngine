import type { AbilityNode, EffectNode, KeywordInstance, ObjectFilter } from '@mtg/schema';
import type { OtherWords, Said } from './other-words.js';
import { parseObjectRef } from './nouns.js';
import { effectsOf, type Reader } from './whole.js';

/**
 * Keywords given to cards that aren't on the battlefield, for a cost that depends on the card: "Each creature card in your graveyard has
 * scavenge. The scavenge cost is equal to its mana cost." The line is read with {0} for the cost, which is then said to be the card's own
 * (`costIsManaCost`), less what it is reduced by (`costLess`); the engine puts it in for each card.
 */
const ITS = "(?:its|that card's|that spell's|their) mana cost";
type Given = KeywordInstance & { costIsManaCost?: true; costLess?: number };

/** Every keyword of this kind in what was read costs the card's mana cost. */
function atManaCost(node: unknown, id: string, less: number): number {
  if (!node || typeof node !== 'object') return 0;
  if (Array.isArray(node)) return node.reduce<number>((n, x) => n + atManaCost(x, id, less), 0);
  let n = 0;
  for (const [key, v] of Object.entries(node)) {
    if (key === 'keywords' && Array.isArray(v)) {
      for (const kw of v as Given[]) {
        if (kw.id !== id || kw.cost !== '{0}') continue;
        kw.costIsManaCost = true;
        if (less) kw.costLess = less;
        if (!kw.abilities) delete kw.cost;
        n++;
      }
    } else n += atManaCost(v, id, less);
  }
  return n;
}
const idOf = (words: string): string => words.replace(/[ -]/g, '_');
/** Casting it from the graveyard for its mana cost and exiling other cards (CR 702.138a). */
const escape = (others: number): Given => ({
  id: 'escape',
  costIsManaCost: true,
  abilities: [{ kind: 'static', text: '', effect: { type: 'cast_option', id: 'escape', kind: 'alternative', cost: { mana: '{0}', other: [{ type: 'exile_cards', amount: others, other: true }] }, zone: 'graveyard' } }] as unknown as AbilityNode[],
});
const COUNT: Record<string, number> = { two: 2, three: 3, four: 4, five: 5 };

export const GIVEN: Reader[] = [
  // Archmage's Newt.
  [
    /^(Target .+?) gains flashback until end of turn\. The flashback cost is equal to its mana cost\. That card gains flashback \{0\} until end of turn instead if ~ is saddled\.$/,
    (m, b) => {
      const usual = effectsOf(`${m[1]} gains flashback until end of turn. The flashback cost is equal to its mana cost.`, b);
      const [one] = usual ?? [];
      if (usual?.length !== 1 || one?.type !== 'modify') return null;
      return [{ type: 'if', cond: { type: 'is', of: { ref: 'self' }, filter: { saddled: true } }, effects: [{ ...one, keywords: [{ id: 'flashback', cost: '{0}' }] }], else: usual } as EffectNode];
    },
  ],
  // Cursecloth Wrappings, Songcrafter Mage; Confession Dial, Desdemona.
  [
    new RegExp(`^(.+?) gains ([a-z ]+?)( until end of turn)?\\. (?:The|Its) \\2 cost is equal to ${ITS}(?: plus exile (\\w+) other cards from your graveyard)?\\.$`),
    (m, b) => {
      const id = idOf(m[2]!);
      if (m[4]) {
        const what = id === 'escape' && COUNT[m[4]] ? parseObjectRef(m[1]!.replace(/^Target/, 'target'), b) : null;
        return what && [{ type: 'modify', what: what.ref, until: m[3] ? 'eot' : 'game', keywords: [escape(COUNT[m[4]]!)] } as EffectNode];
      }
      const effects = effectsOf(`${m[1]} gains ${m[2]} {0}${m[3] ?? ''}.`, b);
      return effects && atManaCost(effects, id, 0) === 1 ? effects : null;
    },
  ],
];

/** Varolz, Iroh, Aminatou, Bohn, Falkenrath Gorger: "Each … card … has KEYWORD. Its KEYWORD cost is equal to its mana cost (reduced by {4})." */
export const GIVEN_LINES: OtherWords[] = [
  [
    new RegExp(`^(.+?) (has|have) ([a-z ]+?)\\. (?:The|Its|Their) \\3 cost is equal to ${ITS}(?: reduced by \\{(\\d+)\\})?\\.$`),
    (m) => {
      const id = idOf(m[3]!);
      const anywhere = / you own that isn't on the battlefield$/.test(m[1]!);
      const said: Said = {
        line: `${m[1]!.replace(/ you own that isn't on the battlefield$/, ' in your hand')} ${m[2]} ${m[3]} {0}.`,
        add: (a) => {
          if (a.kind !== 'static' || atManaCost(a, id, Number(m[4] ?? 0)) !== 1) return false;
          const filter = (a.effect as unknown as { affected?: { filter?: ObjectFilter } }).affected?.filter;
          if (!anywhere || !filter) return undefined;
          delete filter.zone;
          filter.anyOf = (['hand', 'graveyard', 'exile', 'library', 'command'] as const).map((zone) => ({ zone }));
          return undefined;
        },
      };
      return [said];
    },
  ],
];

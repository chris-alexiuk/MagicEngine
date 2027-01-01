import type { ManaSpend, ObjectFilter } from '@mtg/schema';
import type { Binder } from './binder.js';
import { parseFilter } from './nouns.js';

/**
 * "Spend this mana only to …" (CR 106.6), one purpose at a time: "cast an Assassin spell or a spell that has freerunning, or to activate an ability of
 * an Assassin source". `parseManaSpend` (effects.ts) reads the usual ones; what it can't is put together here.
 */
const bare = (f: ObjectFilter): ObjectFilter => (({ zone: _z, ...rest }) => rest)(f);

const MARKED: [RegExp, NonNullable<ManaSpend['marked']>[number]][] = [
  [/^cast (?:a )?kicked spells?$/, 'kicked'],
  [/^cast face-down spells$/, 'face_down'],
  [/^activate (?:an equip ability|equip abilities)$/, 'equip'],
  [/^activate power-up abilities$/, 'power_up'],
  [/^pay a disturb cost$/, 'disturb'],
  [/^pay a cost that contains \{C\}$/, 'C'],
];

/** What one kind of spell is like. */
function spell(words: string, b: Binder): ObjectFilter | null {
  if (/ or an? /.test(words)) return null;
  const more: Record<string, unknown> = {};
  let said = words.replace(/^an? /, '');
  if (/^your commander$/.test(said)) return { commander: true, owner: 'you' };
  const from = / from (exile|your graveyard|a graveyard|your hand)$/.exec(said);
  if (from) {
    more.castFromZone = from[1]!.replace(/^(?:your|a) /, '');
    if (/^your /.test(from[1]!)) more.owner = 'you';
    said = said.slice(0, from.index);
  }
  const elsewhere = / from anywhere other than your hand$/.exec(said);
  if (elsewhere) {
    more.notCastFromHand = true;
    said = said.slice(0, elsewhere.index);
  }
  const x = / with \{X\} in (?:their|its) mana costs?$/.exec(said);
  if (x) {
    more.xInCost = true;
    said = said.slice(0, x.index);
  }
  const has = / (?:that has|that have|with) (freerunning|flashback|disturb|foretell|escape)$/.exec(said);
  if (has) {
    more.keywords = [has[1]];
    said = said.slice(0, has.index);
  }
  if (/^spells?$/.test(said)) return more as ObjectFilter;
  const pf = parseFilter(said, b);
  return pf && (pf.filter.zone === 'stack' || !pf.filter.zone) && !Object.keys(more).some((k) => k in pf.filter) ? ({ ...bare(pf.filter), ...more } as ObjectFilter) : null;
}
/** "creature spells with mana value 4 or greater or creature spells with {X} in their mana costs": one kind, or one of several. */
function spells(words: string, b: Binder): ObjectFilter | null {
  const one = spell(words, b);
  if (one) return one;
  for (const m of words.matchAll(/,? or (?=an? |[A-Za-z ]*spells?\b)/g)) {
    const [left, right] = [spells(words.slice(0, m.index), b), spells(words.slice(m.index + m[0].length), b)];
    if (left && right) return { anyOf: [left, ...(right.anyOf && Object.keys(right).length === 1 ? right.anyOf : [right])] };
  }
  return null;
}
function source(words: string, b: Binder): ObjectFilter | null {
  const said = words.replace(/^an? /, '').replace(/^sources?(?= of )/, 'permanent').replace(/ sources?$/, '');
  const pf = parseFilter(said, b) ?? parseFilter(`${said} permanent`, b);
  return pf && !pf.filter.zone ? pf.filter : null;
}

export function manaSpend(text: string, b: Binder): ManaSpend | null {
  if (text === 'on costs that contain {X}') return { marked: ['x'] };
  if (!/^to /.test(text)) return null;
  const out: ManaSpend = {};
  const kinds: ObjectFilter[] = [];
  for (const said of text.slice(3).split(/(?:,? (?:and|or)|,) (?:to )?(?=(?:cast|activate|unlock|turn|foretell|pay) )/)) {
    const mark = MARKED.find(([re]) => re.test(said));
    if (mark) {
      (out.marked ??= []).push(mark[1]);
      continue;
    }
    const cast = /^cast (.+)$/.exec(said);
    if (cast) {
      // Volshe Tideturner: "cast an instant or sorcery spell or a kicked spell"
      const kicked = /^(.+) or a kicked spell$/.exec(cast[1]!);
      if (kicked) (out.marked ??= []).push('kicked');
      const f = spells(kicked?.[1] ?? cast[1]!, b);
      if (!f) return null;
      kinds.push(f);
      continue;
    }
    const act = /^activate (?:abilities|an ability)(?: of (.+))?$/.exec(said);
    if (act) {
      const f = act[1] ? source(act[1], b) : {};
      if (!f || out.abilities) return null;
      out.abilities = f;
      continue;
    }
    const special = /^unlock /.test(said) ? 'unlock' : /^turn (?:a permanent|permanents|creatures) face up$/.test(said) ? 'face_up' : /^foretell (?:a card|cards)(?: from your hand)?$/.test(said) ? 'foretell' : null;
    if (!special) return null;
    (out.special ??= []).push(special);
  }
  if (kinds.length) out.spells = kinds.length === 1 ? kinds[0]! : { anyOf: kinds };
  return out;
}

import type { AbilityNode, ContinuousEffectNode, KeywordInstance } from '@mtg/schema';
import type { Binder } from './binder.js';
import { parseFilter } from './nouns.js';

/**
 * Quoted abilities (CR 113.1a: an object's abilities are defined by its rules text or by the
 * effect that created it): Creatures you control have "{T}: Add {G}.", a token "with "When this
 * token dies, …"", "gains "…" until end of turn".
 *
 * Before a line is parsed, each quoted text is set aside as QUOTED_n (so splitting sentences and
 * lists doesn't look inside it); here it's compiled like card text for the object that will have
 * it. Granted abilities ride along as a keyword instance with id "ability" and the compiled
 * abilities, the same way keywords defined in CR 702 do.
 */

const QUOTED = /^QUOTED_(\d+)$/;

/**
 * Sets each quoted text of a line aside as QUOTED_n (added to `quotes`), so sentence and list splitting don't look
 * inside it. A sentence that ends with the quote has its period inside it ('have "{T}: Add {G}."'): one is kept outside.
 */
export function setAsideQuotes(line: string, quotes: string[]): string {
  return line.replace(/"([^"]*)"|“([^”]*)”/g, (_m, a: string | undefined, b: string | undefined, at: number, all: string) => {
    let inner = (a ?? b)!;
    const after = all.slice(at + _m.length);
    // Urza's Saga: '… with 'This token gets +1/+1 for each artifact you control.'"' — a quote inside ends it too.
    const ends = /\.['’]?$/.test(inner) && (after === '' || /^\s+[A-Z]/.test(after));
    // 'has "Whenever this creature attacks, untap target creature," and is a Cleric' — the comma is the outer sentence's.
    const comma = inner.endsWith(',');
    if (comma) inner = `${inner.slice(0, -1)}.`;
    return `QUOTED_${quotes.push(inner) - 1}${ends ? '.' : comma ? ',' : ''}`;
  });
}

/** The line again with its quoted texts in it. */
export function putQuotesBack(line: string, quotes: readonly string[]): string {
  return line.replace(/QUOTED_(\d+)(\.?)/g, (_m, i: string, dot: string) => (dot && /\.['’]?$/.test(quotes[Number(i)]!) ? `"${quotes[Number(i)]}"` : `"${quotes[Number(i)]}"${dot}`));
}

/** Words inside the quotes that name the card granting the ability rather than the one that has it. */
const SOURCE_WORDS = /\bthis (?:equipment|aura|vehicle|saga|class|case|room|siege|spell|card|enchantment)\b/i;

const OWN_WORDS = /\b[Tt]his (?:Equipment|enchantment)(?='s equip abilities|\. If you do)/g;

/** What stands in a quoted ability for the object that gives it: "Sacrifice Blazing Torch", "Return this Equipment to its owner's hand". */
export const GRANTER = '§';
/** A quoted text with GRANTER for the card's own name; `name`: what stood there. Null if the name is said of other cards ("a card named …"). */
export function withGranter(said: string, b: Binder): { text: string; name?: string } | null {
  const names = [b.env.cardName, b.env.faceName].filter((n) => n && n.length > 1);
  const short = names.filter((n) => n.includes(',')).map((n) => n.split(',')[0]!);
  // Deathpact Angel: "Return a card named Deathpact Angel …", and it is said nowhere else.
  if (names.some((n) => said.includes(`named ${n}`)) && ![...names, ...short].some((n) => said.replaceAll(`named ${n}`, '').includes(n))) return { text: said };
  const name = [...names, ...short].sort((x, y) => y.length - x.length).find((n) => said.includes(n));
  const text = name ? said.replaceAll(name, GRANTER) : said;
  return new RegExp(`\\b(?:named|a|an) ${GRANTER}`).test(text) ? null : { text, ...(name ? { name } : {}) };
}
/** Its texts with the granting card's name in them again. */
export const named = <T>(x: T, name: string): T =>
  (typeof x === 'string' ? x.replaceAll(GRANTER, name) : Array.isArray(x) ? x.map((y) => named(y, name)) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, named(v, name)])) : x) as T;

export function isQuoted(item: string): boolean {
  return QUOTED.test(item.trim());
}

/** The text a QUOTED_n placeholder stands for. */
export function quotedText(item: string, b: Binder): string | null {
  const m = QUOTED.exec(item.trim());
  return m ? (b.env.quotes?.[Number(m[1])] ?? null) : null;
}

/** A quote inside a quote, as a quote. */
export const innerQuotes = (t: string): string => t.replace(/(^|\s)'((?:[^']|(?<=\w)'(?=\w))+?[.,])'(?=\s|$|[.,])/g, '$1"$2"');
/** Toggo's Rock: 'Equipped creature has '{1}, {T}, Sacrifice Rock: … any target'" — one that ends the text without its period. */
export const closedQuote = (t: string): string => t.replace(/ '([^']+[^.,:'])'$/, ` "$1."`);
/**
 * Compiles a quoted ability. `printed`: it becomes part of the object's own text (a token's, a
 * copy's), so any kind of ability is fine. Otherwise it's granted by a continuous effect: triggered and
 * activated abilities, and static abilities that only change the object itself (see grantableStatic).
 */
export function parseQuotedAbility(item: string, b: Binder, printed: boolean): KeywordInstance | null {
  const quoted = quotedText(item, b);
  if (!quoted || !b.env.parseAbilities) return null;
  // 'has "Equipped creature gets +2/+0" and equip {2}' — a quote inside a list has no period of its own.
  // Urza's Saga: a quote inside a quote ("… token with 'This token gets +1/+1 for each artifact you control.'") is a
  // quoted ability one level down.
  // Chandra, Torch of Defiance: an emblem "with 'Whenever you cast a spell, this emblem deals 5 damage to any target.'" — itself
  // (read as the object that has the ability, like "this creature").
  // CR 702.22b: "bands with other legendary creatures".
  const other = /^bands with other (.+?)\.?$/.exec(quoted);
  const band = other && parseFilter(other[1]!, b)?.filter;
  if (band) return { id: 'bands_with_other', filter: band };
  const whole = closedQuote(quoted);
  const said = innerQuotes(/[.:]["'’]?$/.test(whole) ? whole : `${whole}.`).replace(/\bthis emblem\b/g, 'this creature');
  const given = withGranter(said, b);
  if (!given) return null;
  // "This Equipment", said by what isn't one: the Equipment it's from. Razor Boomerang, Toralf's Hammer: "Unattach Razor Boomerang: It deals 1
  // damage …" — the Equipment does, whoever's ability it is.
  const text = given.text.replace(printed ? OWN_WORDS : /$^/g, (w) => (/^T/.test(w) ? 'This creature' : 'this creature')).replace(printed ? /$^/ : /\b[Tt]his (?:Equipment|Aura)\b/g, GRANTER).replace(/(\b(?:Unattach|Sacrifice) §: )It deals/, '$1§ deals');
  if (SOURCE_WORDS.test(printed ? text.replace(OWN_WORDS, '') : text)) return null;
  const granter = text.includes(GRANTER);
  // Way of the Wildspeaker: 'Planeswalkers you control have "[−4]: Create a 4/4 green Beast creature token with
  // trample."' — a loyalty ability, its cost in brackets where it isn't printed on a planeswalker (CR 606.4).
  const loyalty = /^\[([+−-]?(?:\d+|X))\]: /.exec(text);
  const r = loyalty ? b.env.parseAbilities(`${loyalty[1]}: ${text.slice(loyalty[0].length)}`, '\u0001', 'Planeswalker') : b.env.parseAbilities(text, '\u0001', 'Creature');
  if (r.unparsed.length || r.manualKeywords.length) return null;
  // 'have "Ward—Pay 2 life."': a quoted keyword is that keyword.
  if (r.keywords.length === 1 && !r.abilities.length) return r.keywords[0]!;
  if (r.keywords.length || !r.abilities.length) return null;
  // Granted: triggered and activated abilities, and static abilities about the object itself with no
  // condition ("This creature can't block.") — the engine applies those with the grant (layer 6).
  const holds = !printed && !r.abilities.every((a) => a.kind === 'triggered' || a.kind === 'activated' || grantableStatic(a));
  // What an effect gives as it resolves can be any that works from the permanent it's given to.
  if (holds && !(b.inEffect && r.abilities.every((a) => a.kind !== 'static' || (!a.gate && worksFrom(a.effect))))) return null;
  if (!granter) return { id: 'ability', text, ...(holds ? { holds: true } : {}), abilities: r.abilities };
  return { id: 'ability', text: said, granter: true, ...(holds ? { holds: true } : {}), abilities: named(r.abilities, given.name ?? b.env.faceName ?? b.env.cardName) };
}

const WORKS = new Set(['continuous', 'player_rule', 'cost_modifier', 'combat_limit', 'trigger_extra', 'attack_tax', 'enter_counters_others']);
/** One that works the same whatever has it, and doesn't change what types or abilities there are. */
const worksFrom = (e: { type: string }): boolean => WORKS.has(e.type) && !['addTypes', 'setTypes', 'loseTypes', 'abilitiesOf', 'loseAbilities', 'landTypes', 'elsewhere', 'control'].some((k) => k in e);

/** A static ability that only changes the object that has it: rule flags, keywords, combat rules, +N/+N. */
export function grantableStatic(a: AbilityNode): boolean {
  // Caduceus, Staff of Hermes: has "Prevent all damage that would be dealt to this creature." (CR 615.1a)
  if (a.kind === 'static' && !a.gate && a.effect.type === 'prevent_damage') {
    // All damage to it, or all combat damage: nothing about its source, nothing besides.
    const e = a.effect as unknown as { damage?: Record<string, unknown> };
    const d = e.damage ?? {};
    return JSON.stringify(d.objects) === '{"isSource":true}' && Object.keys(d).every((k) => k === 'objects' || k === 'combat') && Object.keys(e).every((k) => k === 'type' || k === 'damage');
  }
  // Can't Stay Away: gains "If this creature would die, exile it instead." (CR 614.1a)
  if (a.kind === 'static' && !a.gate && a.effect.type === 'exile_instead') {
    const e = a.effect as unknown as Record<string, unknown>;
    return (e.dies === true || e.leaves === true) && JSON.stringify(e.filter) === '{"isSource":true}' && Object.keys(e).every((k) => ['type', 'dies', 'leaves', 'filter', 'to', 'position', 'optional'].includes(k));
  }
  // Bewitching Leechcraft: how it untaps (CR 614.1a).
  if (a.kind === 'static' && !a.gate && a.effect.type === 'untap_instead') return (a.effect as { self?: true }).self === true;
  if (a.kind !== 'static' || a.gate || a.effect.type !== 'continuous') return false;
  const e = a.effect as ContinuousEffectNode;
  if (e.affected.ref !== 'self' || e.condition) return false;
  const keys = Object.keys(e).filter((k) => !['type', 'affected', 'rules', 'keywords', 'combat', 'power', 'toughness'].includes(k));
  return keys.length === 0 && (e.power === undefined || typeof e.power === 'number') && (e.toughness === undefined || typeof e.toughness === 'number');
}

/**
 * Druid Class: a granted "This creature's power and toughness are each equal to the number of lands you control." — its
 * amounts, for the effect that grants it to set power and toughness continuously (granted, it isn't a characteristic-defining
 * ability, CR 604.3a: it applies in layer 7b, CR 613.4b). Null for any other quote.
 */
export function quotedLivePT(item: string, b: Binder): { power: unknown; toughness: unknown } | null {
  const quoted = quotedText(item, b);
  if (!quoted || !b.env.parseAbilities || !/^This creature's power and toughness are each equal to [^."]+\.?$/.test(quoted)) return null;
  const r = b.env.parseAbilities(/\.$/.test(quoted) ? quoted : `${quoted}.`, '\u0001', 'Creature');
  const a = r.abilities[0];
  if (r.unparsed.length || r.keywords.length || r.abilities.length !== 1 || a?.kind !== 'static' || a.gate || a.effect.type !== 'continuous') return null;
  const e = a.effect as ContinuousEffectNode;
  const keys = Object.keys(e).filter((k) => !['type', 'affected', 'setLayer', 'setPower', 'setToughness', 'text'].includes(k));
  if (keys.length || e.affected.ref !== 'self' || e.setPower === undefined || e.setToughness === undefined) return null;
  return { power: e.setPower, toughness: e.setToughness };
}

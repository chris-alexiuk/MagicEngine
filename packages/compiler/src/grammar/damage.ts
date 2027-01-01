import type { AbilityNode, AmountExpr, DamageFilter, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { attempt, Binder, type GrammarEnv } from './binder.js';
import { parseCount } from './amounts.js';
import { parseCondition } from './conditions.js';
import { parseFilter, parseObjectRef, parseRecipients } from './nouns.js';
import { parseAmount } from './words.js';
import { cap, effectsOf, YOU, type Reader } from './whole.js';

/**
 * Sentences about damage that hasn't been dealt yet (CR 614, 615): what would deal it, to what, and what happens instead. Each
 * says the same few things in its own order — "The next time a red source of your choice would deal combat damage to you this
 * turn, prevent that damage", "All damage that would be dealt this turn to target creature by a source of your choice is dealt
 * to another target creature instead" — so they are read by those parts.
 */

const KIND = '(combat |noncombat )?';
const HERE = /^(?:~|this creature|this permanent|it|him|her)$/;

/** "a red source you control", "spells", "an instant or sorcery spell", "a Zombie you control", "~": what would deal it. */
function sourceOf(words: string, b: Binder): ObjectFilter | null {
  // "a red instant or sorcery spell you control or a red planeswalker you control"
  const two = /^(an? .+?) or (an? .+)$/.exec(words);
  if (two) {
    const each = [sourceOf(two[1]!, b), sourceOf(two[2]!, b)];
    return each[0] && each[1] ? ({ anyOf: each } as ObjectFilter) : null;
  }
  const w = words.replace(/^(?:an?|any|each) /, '').replace(/^(?:an)?other /, '');
  const more = /^(?:an)?other /.test(words) ? { other: true as const } : {};
  if (HERE.test(w)) return { isSource: true };
  if (/^(?:equipped|enchanted) (?:creature|permanent)$/.test(w)) return { sourceAttachedTo: true };
  const m = /^(.*?) ?\bsources?\b ?(.*)$/.exec(w);
  if (!m) {
    const pf = parseFilter(w, b);
    return pf && [undefined, 'battlefield', 'stack'].includes(pf.filter.zone) ? { ...pf.filter, ...more } : null;
  }
  const kinds = m[1] ? m[1].split(/, (?:and\/or |or |and )?| (?:and\/or|or|and) /) : [''];
  const each = kinds.map((k) => {
    const type = /^(?:instant|sorcery)$/.test(k) ? cap(k) : null;
    const pf = parseFilter(`${type ? '' : k} permanents ${m[2]}`.replace(/\s+/g, ' ').trim(), b);
    return pf && !pf.filter.zone ? { ...pf.filter, ...(type ? { types: [type] } : {}), ...more } : null;
  });
  if (each.some((f) => !f)) return null;
  return each.length === 1 ? each[0]! : ({ anyOf: each } as ObjectFilter);
}

/** "you or a creature you control", "a permanent or player", "a creature, battle, or opponent": what it would be dealt to. */
function hurtOf(words: string | undefined, b: Binder): Pick<DamageFilter, 'players' | 'objects'> | null {
  const w = words?.replace(/^(?:one or more|one or both of|each) /, '');
  if (!w || /^(?:a permanent or player|a player or permanent|a permanent or a player|any target|a player or a permanent)$/.test(w)) return {};
  if (w === 'you') return { players: 'you' };
  if (/^(?:a player|players)$/.test(w)) return { players: 'each' };
  if (/^(?:an opponent|one of your opponents|opponents)$/.test(w)) return { players: 'opponents' };
  if (w === 'enchanted player') return { players: 'enchanted' };
  if (/^an opponent or a permanent an opponent controls$/.test(w)) return { players: 'opponents', objects: 'theirs' };
  if (HERE.test(w)) return { objects: { isSource: true } };
  if (/^(?:equipped|enchanted) (?:creature|permanent)$/.test(w)) return { objects: { sourceAttachedTo: true } };
  const and = /^you(?:,| and\/or| and| or) (.+)$/.exec(w);
  const or = and ? null : /^(.+?),? or (?:an )?(opponent|player)$/.exec(w);
  const what = and?.[1] ?? or?.[1] ?? w;
  const pf = parseFilter(what.replace(/^(?:one or more|an?|an(?=other )) ?/, '').replace(/^other /, '').replace(/^(\w+), (\w+)$/, '$1 or $2'), b);
  if (!pf || pf.filter.zone) return null;
  const objects = { ...pf.filter, ...(/^(?:one or more |an)?other /.test(what) ? { other: true as const } : {}) };
  return { ...(and ? { players: 'you' as const } : or ? { players: or[2] === 'opponent' ? ('opponents' as const) : ('each' as const) } : {}), objects };
}

/** Which damage a clause is about: the words for what deals it and what it's dealt to, and whether it says "this turn". */
interface About {
  combat?: boolean;
  source?: string;
  hurt?: string;
  turn: boolean;
}
const kindOf = (k: string | undefined): { combat?: boolean } => (k ? { combat: k.trim() === 'combat' } : {});
const REST = '(?: this (?:turn|combat))?(?: to (.+?))?(?: this (?:turn|combat))?(?: by (.+?))?(?: this (?:turn|combat))?';
function about(clause: string): About | null {
  const turn = / this (?:turn|combat)\b/.test(clause);
  // "combat damage would be dealt to ~", "damage that would be dealt this turn by red sources"
  let m = new RegExp(`^${KIND}damage (?:that )?would be dealt${REST}$`).exec(clause);
  if (m) return { ...kindOf(m[1]), ...(m[2] ? { hurt: m[2] } : {}), ...(m[3] ? { source: m[3] } : {}), turn };
  // "equipped creature would be dealt damage"
  m = new RegExp(`^(.+?) would be dealt ${KIND}damage(?: this turn)?$`).exec(clause);
  if (m) return { ...kindOf(m[2]), hurt: m[1]!, turn };
  // "a red source would deal damage to a permanent or player"
  m = new RegExp(`^(.+?) would deal ${KIND}damage(?: this (?:turn|combat))?(?: to (.+?))?(?: this (?:turn|combat))?$`).exec(clause);
  if (m) return { ...kindOf(m[2]), source: m[1]!, ...(m[3] ? { hurt: m[3] } : {}), turn };
  // "damage (that) a source of your choice would deal to you this turn"
  m = new RegExp(`^${KIND}damage (?:that )?(.+?) would deal(?: this (?:turn|combat))?(?: to (.+?))?(?: this (?:turn|combat))?$`).exec(clause);
  return m && { ...kindOf(m[1]), source: m[2]!, ...(m[3] ? { hurt: m[3] } : {}), turn };
}
const damageOf = (a: About, b: Binder): DamageFilter | null => {
  const by = a.source ? sourceOf(a.source, b) : {};
  const to = hurtOf(a.hurt, b);
  if (!by || !to) return null;
  return { ...(Object.keys(by).length ? { by } : {}), ...to, ...(a.combat === undefined ? {} : { combat: a.combat }) };
};

/** "double that damage", "that much damage plus X, where X is …", "half that damage, rounded down", "3 damage": how much instead. */
function change(text: string, b: Binder): { op: string; n?: number | AmountExpr } | null {
  const t = text.replace(/^(?:an amount of )?/, '').replace(/ damage\b/, '');
  if (/^(?:double that|twice that much|twice as much)$/.test(t)) return { op: 'double' };
  if (/^(?:triple that|three times that much)$/.test(t)) return { op: 'triple' };
  if (/^half that, rounded down$/.test(t)) return { op: 'half' };
  const by = /^that much (plus|minus) (\w+)(?:, where X is (.+))?$/.exec(t);
  if (by) {
    const n = by[2] === 'X' ? (by[3] ? parseCount(by[3], b) : null) : parseAmount(by[2]!);
    return n === null || n === undefined ? null : { op: by[1]!, n: n as AmountExpr };
  }
  const flat = /^(\d+)$/.exec(t);
  return flat && { op: 'set', n: Number(flat[1]) };
}
/** The words that say again what it was dealt to ("… to that permanent or player instead"). */
const AGAIN = /,? to (?:that (?:permanent or player|player or permanent|player|permanent|creature|opponent)|you|~)(?=$|,)/;

/**
 * What a sentence says happens to the damage instead: the static ability it is ("If a source would deal damage to you, …"), read
 * from the clause that says which damage and the rest.
 */
function instead(clause: string, rest: string, more: string, b: Binder): EffectNode | null {
  let which = clause;
  const extra: Record<string, unknown> = {};
  const whilst = / while (.+)$/.exec(which);
  if (whilst) {
    const c = parseCondition(whilst[1]!, b);
    if (!c) return null;
    extra.condition = c;
    which = which.slice(0, whilst.index);
  }
  // "would deal 4 or more damage": only that much of it, or that little.
  let atLeast: number | null = null;
  which = which.replace(/ would deal (\d+) or more damage/, (_m, n: string) => { atLeast = Number(n); return ' would deal damage'; });
  const a = about(which);
  const damage = a && damageOf(a, b);
  if (!damage) return null;
  const said = Object.keys(damage).length ? { damage } : {};
  const does = rest
    .replace(/^instead,? /, '')
    .replace(/ instead$/, '')
    .replace(/^prevent (\w+) damage that (?:spell|source) would deal to that permanent or player$/, 'prevent $1 of that damage');
  if (does === rest && !/^prevent /.test(rest)) return null;
  const deals = /^(?:it|that source|that spell|that creature|the source|~) deals (.+)$/.exec(does);
  if (deals && !more) {
    if (/^that damage to its controller$/.test(deals[1]!)) return atLeast === null ? { type: 'redirect_damage', ...said, to: 'source_controller', ...extra } : null;
    const c = change(deals[1]!.replace(AGAIN, ''), b);
    return c && { type: 'replace_quantity', event: 'damage', ...c, ...said, ...(atLeast === null ? {} : { atLeast }), ...extra };
  }
  if (atLeast !== null) return null;
  if (/^that damage is dealt to ~$/.test(does) && !more) return { type: 'redirect_damage', ...said, to: 'self', ...extra };
  // What follows is about the damage and what it would have been dealt to.
  const c = b.clone();
  c.eventAmount = true;
  c.it = HERE.test(a!.hurt ?? '') ? { ref: 'self' } : { ref: 'trigger_object' };
  c.player = { ref: 'trigger_player' };
  c.named = { ...c.named, 'that player': { ref: 'trigger_player' }, "the source's controller": { ref: 'controller_of', of: { ref: 'trigger_targeted' } }, "that source's controller": { ref: 'controller_of', of: { ref: 'trigger_targeted' } } };
  const follow = (text: string): EffectNode[] | null => {
    // Phyrexian Vindicator: "When damage is prevented this way, ~ deals that much damage to any other target." — an ability of its own.
    const when = /^When damage is prevented this way, (.+)$/s.exec(text);
    const effects = effectsOf(plain(when ? cap(when[1]!) : text), c);
    if (!effects?.length || c.unsupported || (c.targets.length && !when)) return null;
    return when ? [{ type: 'reflexive', abilities: [{ kind: 'triggered', text, trigger: { type: 'reflexive' }, effects, ...(c.targets.length ? { targets: c.targets } : {}) }] }] : effects;
  };
  const prevent = /^prevent (that damage|half that damage, rounded (?:up|down)|all but (\w+) of that damage|(\w+) of that damage(?:, where X is (.+))?)(?:(?: and|, then| and then|,) (.+))?$/.exec(does);
  if (prevent) {
    const node: EffectNode = { type: 'prevent_damage', damage, ...extra };
    if (/^half/.test(prevent[1]!)) node.half = prevent[1]!.endsWith('up') ? 'up' : 'down';
    if (prevent[2]) node.allBut = parseAmount(prevent[2]);
    if (prevent[3]) node.amount = prevent[3] === 'X' ? (prevent[4] ? parseCount(prevent[4], b) : null) : parseAmount(prevent[3]);
    if ([node.allBut, node.amount].includes(null)) return null;
    // Cover of Winter: "… to you and/or one or more creatures you control, prevent X of that damage": X among them all, as you choose (CR 615.7).
    if (/\band\/or\b/.test(which) && (node.allBut !== undefined || node.amount !== undefined)) return null;
    const after = [prevent[5] ? `${cap(prevent[5])}.` : '', more].filter(Boolean).join(' ');
    if (after) {
      if (prevent[1] !== 'that damage') return null;
      const then = follow(after);
      if (!then) return null;
      node.then = then;
    }
    return node;
  }
  if (!/\bthat (?:many|much)\b/.test(does) || more) return null;
  const then = follow(`${cap(does)}.`);
  return then && { type: 'prevent_damage', damage, instead: true, then, ...extra };
}
/** "for each 1 damage prevented this way", "equal to the damage prevented this way", "removed this way": that many. */
const plain = (text: string): string =>
  text
    .replace(/\b([Pp]ut) an? (\S+) counter on ([^.]+?) for each 1 damage prevented this way\b/g, '$1 that many $2 counters on $3')
    .replace(/\b([Cc]reate|[Ee]xile) an? ([^.]+? tokens?|card from your graveyard)([^.]*?) for each 1 damage prevented this way\b/g, (_m, v: string, what: string, tail: string) => `${v} that many ${what.replace(/token$/, 'tokens').replace(/^card /, 'cards ')}${tail}`)
    .replace(/\b(gain|gains|lose|loses) life equal to the damage prevented this way\b/g, '$1 that much life')
    .replace(/\b(draws?|mills?) cards equal to the damage prevented this way\b/g, '$1 that many cards')
    .replace(/^(?:When|Whenever|If) damage is prevented this way, (\w)/, (_m, c: string) => c.toUpperCase())
    // "remove that many +1/+1 counters from ~, and create that many … tokens": one thing after another.
    .replace(/(?:,(?: and| then)?| and) (?=(?:put|create|remove|mill|exile|draw|give|that player (?:mills|draws|loses|gains)|you (?:gain|lose|draw)) )(\w)/g, (_m, c: string) => `. ${c.toUpperCase()}`);

const commas = (s: string): number[] => [...s.matchAll(/, /g)].map((x) => x.index!);

/** A line of a permanent: "If …, …", "Double all damage that …", "Prevent all damage that …", "All damage that … is dealt to … instead." */
export function damageLine(line: string, env: GrammarEnv): AbilityNode[] | null {
  // (Of an instant or sorcery it would be about this turn, and say so.)
  if (/\b(?:Instant|Sorcery)\b/.test(env.typeLine)) return null;
  const lead = /^(?:As long as ([^,"]+)|(During your turn)), (\w.*)$/s.exec(line);
  const b = new Binder(env);
  const effect = lineEffect(lead ? cap(lead[3]!) : line, b);
  if (!effect || b.targets.length || b.unsupported) return null;
  if (lead) {
    const cond = lead[2] ? { type: 'your_turn', value: true } : parseCondition(lead[1]!, b);
    if (!cond || effect.condition) return null;
    effect.condition = cond;
  }
  return [{ kind: 'static', text: '', effect } as unknown as AbilityNode];
}
function lineEffect(line: string, b: Binder): EffectNode | null {
  const end = line.indexOf('. ');
  const first = (end < 0 ? line : line.slice(0, end)).replace(/\.$/, '');
  const more = end < 0 ? '' : line.slice(end + 2);
  if (/^If /.test(first)) {
    for (const i of commas(first)) {
      const r = attempt(b, (b) => instead(first.slice(3, i), first.slice(i + 2), more, b));
      if (r) return r;
    }
    return null;
  }
  if (more) return null;
  const doubled = /^(Double|Triple) all (.+)$/.exec(first);
  const a = about((doubled?.[2] ?? /^Prevent all (.+)$/.exec(first)?.[1] ?? '').replace(/^damage (?=that )/, 'damage '));
  if (a && !a.turn) {
    const damage = damageOf(a, b);
    if (!damage) return null;
    return doubled ? { type: 'replace_quantity', event: 'damage', op: doubled[1]!.toLowerCase(), damage } : { type: 'prevent_damage', damage };
  }
  const sure = /^(Combat d|D)amage that would be dealt by (.+) can't be prevented$/.exec(first);
  if (sure) {
    const by = sourceOf(sure[2]!, b);
    return by && { type: 'unpreventable', damage: { by, ...(sure[1] === 'D' ? {} : { combat: true }) } };
  }
  const moved = /^All (.+?) is dealt to (~|equipped creature|enchanted creature|its controller) instead$/.exec(first);
  const which = moved && about(moved[1]!);
  if (which && !which.turn) {
    const damage = damageOf(which, b);
    return damage && { type: 'redirect_damage', damage, to: moved![2] === '~' ? 'self' : moved![2] === 'its controller' ? 'source_controller' : 'attached' };
  }
  return null;
}

/** What a shield of this turn is about: its `by` and `to`, or the source to be chosen. */
function aim(a: About, b: Binder): EffectNode | null {
  const node: EffectNode = { type: 'prevent', amount: 'all', ...(a.combat ? { combat: true } : {}) };
  if (a.combat === false) return null;
  if (a.hurt && !/^(?:a permanent or player|a player or permanent|any target or player)$/.test(a.hurt)) {
    const both = /^(you|~)(?: and\/or| and| or) (.+)$/.exec(a.hurt);
    if (both) {
      const pf = both[2] === 'you' ? null : parseFilter(both[2]!.replace(/^an? /, ''), b);
      if (both[2] === 'you') node.to = [{ ref: 'self' }, YOU];
      else if (pf && !pf.filter.zone) node.to = [both[1] === 'you' ? YOU : { ref: 'self' }, { ref: 'all', filter: pf.filter }];
      else return null;
    } else {
      const to = /^(?:players|a player)$/.test(a.hurt) ? null : parseRecipients(a.hurt, b);
      if (to?.length !== 1) return null;
      node.to = to[0];
    }
  }
  if (a.source) {
    const chosen = /^(?:an? )?(.*?)\bof your choice\b(.*)$/.exec(a.source);
    if (chosen) {
      const filter = sourceOf(`${chosen[1]!.trim()}${chosen[2]}`, b);
      if (!filter) return null;
      return { ...node, type: 'prevent_chosen_source', filter };
    }
    const one = attempt(b, (b) => parseObjectRef(a.source!, b));
    if (one && one.ref.ref !== 'all') node.by = one.ref;
    else {
      const filter = sourceOf(a.source, b);
      if (!filter || filter.isSource || filter.sourceAttachedTo) return null;
      node.by = { ref: 'all', filter };
    }
  }
  return node;
}
/** Where a shield sends it: "target creature you control", "that source's controller", "itself". */
function goes(words: string, b: Binder): unknown {
  if (/^(?:that source's controller|that spell's controller|its controller|the source's controller)$/.test(words)) return 'controller';
  if (words === 'itself') return 'itself';
  const to = parseRecipients(words, b);
  return to?.length === 1 && to[0]!.ref !== 'all' ? to[0] : null;
}
/** "If damage is prevented this way, …", "When …", "If damage from a red source is prevented this way, …": right after it (CR 615.5). */
function rider(text: string, b: Binder): EffectNode[] | null {
  const SOURCE: Ref = { ref: 'trigger_object' };
  const m = /^(?:(When|Whenever|If) damage (?:from (.+?) )?is prevented this way(?: this turn)?, )?(.+)$/s.exec(text);
  if (!m) return null;
  const c = b.clone();
  c.eventAmount = true;
  c.it = SOURCE;
  const whose: Ref = { ref: 'controller_of', of: SOURCE };
  c.named = { ...c.named, "that source's controller": whose, "the source's controller": whose };
  const cond = m[2] ? sourceOf(m[2], c) : {};
  const before = c.targets.length;
  const effects = cond && effectsOf(plain(cap(m[3]!)), c);
  if (!effects?.length || c.unsupported) return null;
  const own = c.targets.slice(before);
  // "If damage is prevented this way, ~ deals that much damage to any target.": a target of the spell that made the shield.
  if (own.length && !/^When/.test(m[1] ?? '')) b.targets = c.targets;
  // (Nothing to be asked as damage is dealt.)
  const SAFE = new Set(['create_token', 'deal_damage', 'gain_life', 'lose_life', 'draw', 'add_counters', 'mill']);
  if (!m[1]?.startsWith('When') && !effects.every((e) => SAFE.has(e.type) && !e.copyOf)) return null;
  const then: EffectNode[] = m[1]?.startsWith('When')
    ? [{ type: 'reflexive', abilities: [{ kind: 'triggered', text: cap(text), trigger: { type: 'reflexive' }, effects: own.length ? shift(effects, before) : effects, ...(own.length ? { targets: own } : {}) }] }]
    : effects;
  return Object.keys(cond!).length ? [{ type: 'if', cond: { type: 'is', of: SOURCE, filter: cond } as never, effects: then }] : then;
}
/** The same effects, their targets counted from the first of their own. */
const shift = (x: EffectNode[], by: number): EffectNode[] =>
  JSON.parse(JSON.stringify(x), (_k, v) => (v && typeof v === 'object' && v.ref === 'target' ? { ...v, index: v.index - by } : v)) as EffectNode[];

const RIDER = "( (?:(?:When|Whenever|If) damage (?:from [^.]+? )?is prevented this way(?: this turn)?, |You gain life equal to the damage prevented this way|(?:Put|Create) [^.]+? for each 1 damage prevented this way)[^.]*\\.)?";
const withRider = (node: EffectNode | null, text: string | undefined, b: Binder): EffectNode[] | null => {
  if (!node || !text) return node && [node];
  const then = rider(text.trim(), b);
  return then && [{ ...node, then }];
};

export const DAMAGE: Reader[] = [
  // Toralf, God of Fury (CR 120.10).
  [
    /^~ deals damage equal to the excess to any target( other than that permanent)?\.$/,
    (m, b) => {
      const filter = { types: ['Creature', 'Planeswalker', 'Battle'], ...(m[1] ? { otherThan: { ref: 'trigger_object' } } : {}) };
      return [{ type: 'deal_damage', amount: { kind: 'event' }, to: b.addTarget({ what: 'any', filter, text: 'any other target' } as never) } as unknown as EffectNode];
    },
  ],
  // Grothama, All-Devouring.
  [
    /^Each player draws cards equal to the amount of damage dealt to ~ this turn by sources they controlled\.$/,
    () => [
      { type: 'draw', who: { ref: 'players', who: 'each' }, amount: { kind: 'damage_taken', of: { ref: 'self' }, sourcesOf: { ref: 'each_player' } } } as unknown as EffectNode,
    ],
  ],
  // "The next time a source of your choice would deal damage to you this turn, prevent that damage."; "… that damage is dealt to target
  // creature instead."; "The next time target creature would deal damage this turn, it deals double that damage instead."
  [
    new RegExp(`^The next time (.+?), ((?:prevent|that damage|that source|that creature|it|that spell|~) [^.]+)\\.${RIDER}$`),
    (m, b) => {
      const a = about(m[1]!);
      const node = a?.turn ? aim(a, b) : null;
      if (!node) return null;
      node.once = true;
      if (m[2] === 'prevent that damage') return withRider(node, m[3], b);
      if (m[3]) return null;
      const part = /^prevent (half that damage, rounded down|all but (\w+) of that damage)$/.exec(m[2]!);
      if (part) return [{ ...node, ...(part[2] ? { allBut: parseAmount(part[2]) as number } : { half: true }) }];
      const times = /^(?:it|that source|that creature) deals (double|triple) that damage(?: to that permanent or player)? instead$/.exec(m[2]!);
      if (times) return [{ ...node, times: times[1] === 'double' ? 2 : 3 }];
      const c = b;
      if (a!.source && node.by) c.it = node.by as Ref;
      const to = /^(?:that damage is dealt|(?:that source|it|that creature|that spell) deals that damage) to (.+) instead$/.exec(m[2]!);
      const redirect = to && goes(to[1]!, c);
      return redirect ? [{ ...node, redirect } as EffectNode] : null;
    },
  ],
  // "The next 1 damage that would be dealt to ~ this turn is dealt to target creature you control instead."; "All damage that would be
  // dealt to you this turn by target creature is dealt to its controller instead."
  [
    /^(?:The next (\w+)|All) (.+?) is dealt to (.+?) instead\.$/,
    (m, b) => {
      const a = about(m[2]!);
      const node = a?.turn ? aim(a, b) : null;
      if (!node) return null;
      const amount = m[1] ? parseAmount(m[1]) : 'all';
      if (node.by && !node.to) b.it = node.by as Ref;
      const redirect = amount !== null && goes(m[3]!, b);
      return redirect ? [{ ...node, amount, redirect } as EffectNode] : null;
    },
  ],
  // Overblaze: "Each time target permanent would deal damage to a permanent or player this turn, it deals double that damage to that
  // permanent or player instead."
  [
    /^Each time (.+?), (?:it|that source) deals (double|triple) that damage(?: to that permanent or player)? instead\.$/,
    (m, b) => {
      const a = about(m[1]!);
      const node = a?.turn ? aim(a, b) : null;
      return node && [{ ...node, times: m[2] === 'double' ? 2 : 3 }];
    },
  ],
  // "Prevent all damage a source of your choice would deal this turn."; "Prevent the next 3 damage that would be dealt to any target this
  // turn by a source of your choice."
  [
    new RegExp(`^(Until your next turn, p|P)revent (?:the next (\\w+)|all) ([^.]+?)(?:, where X is ([^.]+))?\\.${RIDER}$`),
    (m, b) => {
      const a = about(m[3]!);
      if (!a || a.turn === /^Until/.test(m[1]!)) return null;
      const node = aim(a, b);
      const amount = m[4] ? (m[2] === 'X' ? parseCount(m[4], b) : null) : m[2] ? parseAmount(m[2]) : 'all';
      if (!node || amount === null) return null;
      return withRider({ ...node, amount, ...(a.turn ? {} : { until: 'your_next_turn' }) } as EffectNode, m[5], b);
    },
  ],
  // "If a source you control would deal damage this turn, it deals double that damage instead."; "Until your next turn, if …"
  [
    /^(?:(Until your next turn|Until end of turn), i|I)f ([^.]*\bdamage\b[^.]*)\.((?: [^.]*\bthis way\b[^.]*\.)*)$/s,
    (m, b) => {
      const body = m[2]!.replace(/ this turn\b/, '');
      if (!m[1] && body === m[2]) return null;
      const effect = lineEffect(`If ${body}.${m[3]}`, b);
      if (!effect || /"(?:isSource|sourceAttachedTo)"|"ref":"(?:self|attached)"/.test(JSON.stringify(effect))) return null;
      return [{ type: 'standing_rule', until: m[1] === 'Until your next turn' ? 'your_next_turn' : 'eot', text: m[0]!, abilities: [{ kind: 'static', text: `If ${body}.`, effect } as never] }];
    },
  ],
];

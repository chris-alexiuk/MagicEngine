import type { AbilityNode, Amount, AmountExpr, ConditionNode, CostModifierNode, EffectNode, ObjectFilter, Ref, TargetsFilter } from '@mtg/schema';
import { parseCount, parseForEach } from './amounts.js';
import { Binder, type GrammarEnv } from './binder.js';
import { parseCondition } from './conditions.js';
import { parseFilter } from './nouns.js';
import type { OtherWords, Said } from './other-words.js';
import { effectsOf, type Reader } from './whole.js';

/**
 * What spells and abilities cost more or less (CR 601.2f, 602.2b), where costModifierRule and the ability readers don't know the words: this turn's
 * spells, a spell cast in some way or for its targets, and the abilities of whole kinds of permanents. And mana that several players pay together.
 */
const cap = (s: string): string => s.replace(/^[a-z]/, (c) => c.toUpperCase());
const PAID = (cost: string): ConditionNode => ({ type: 'paid', cost }) as ConditionNode;
const YOURS: ConditionNode = { type: 'your_turn', value: true };
const statics = (effect: object): AbilityNode => ({ kind: 'static', text: '', effect }) as unknown as AbilityNode;
const isNode = (a: AbilityNode): CostModifierNode | null => (a.kind === 'static' && a.effect.type === 'cost_modifier' ? (a.effect as CostModifierNode) : null);

/** "Historic", "instant and sorcery", "non-Lemur creature": which spells. */
function spellsLike(words: string, more: string, b: Binder): ObjectFilter | null {
  const w = words.trim().replace(/ and /g, ' or ');
  if (!w && !more) return {};
  const pf = parseFilter(`${w ? `${/^[A-Z][a-z]+(?:,| or |$)/.test(w) && parseFilter(`${w} spells`, b.clone()) ? w : w.replace(/^[A-Z]/, (c) => c.toLowerCase())} ` : ''}spells${more}`, b);
  if (!pf || (pf.filter.zone && pf.filter.zone !== 'stack')) return null;
  const { zone: _z, ...filter } = pf.filter;
  return filter as ObjectFilter;
}

const SPELLS =
  /^(?:(Each|The first|The second) )?(kicked )?(?:(.*?) )?((?:face-down )?)(?:(creature) )?[Ss]pells?( with (?:the chosen name|flying))? (you|your opponents|enchanted player|that player|they) casts?( with \{X\} in (?:its|their) mana costs?| with banding| with toughness greater than its power| but don't own| that have an Adventure| from exile)?( that are [^{]+?)?( each turn| during each of your turns)? costs? \{(\d+|X)\} (less|more) to cast(?: for each (.+?)|( if it has mutate)|, where X is (.+))?$/;

/** "Historic spells you cast … cost {2} less to cast": the static, and what X is, if it says so. `b.player`: "that player". */
function spellCost(said: string, b: Binder): { effect: CostModifierNode; x: AmountExpr | null } | null {
  const m = SPELLS.exec(said);
  if (!m) return null;
  const [, which, kicked, kind, down, creature, more, who, that, are, when, n, change, each, mutate, whereX] = m;
  if ((n === 'X') !== Boolean(whereX) || (which?.startsWith('The') ?? false) !== Boolean(when)) return null;
  const filter = spellsLike([are ? are.replace(/^ that are /, '').replace(/ and\/or /g, ' or ') : '', kind ?? '', creature ?? ''].filter(Boolean).join(' '), more ?? '', b);
  if (!filter || (are && kind)) return null;
  if (that?.startsWith(' with {X}')) filter.xInCost = true;
  if (that === ' with banding') filter.keywords = ['banding'];
  if (that?.startsWith(' with toughness')) filter.toughnessAbovePower = true;
  if (down) filter.faceDown = true;
  if (that === " but don't own") filter.owner = 'opponent';
  if (that === ' that have an Adventure') filter.hasAdventure = true;
  if (mutate) filter.keywords = [...(filter.keywords ?? []), 'mutate'];
  const x = whereX ? parseCount(whereX, b) : null;
  if (whereX && !x) return null;
  let amount: Amount = n === 'X' ? 'X' : Number(n);
  if (each) {
    // Locket of Yesterdays: "for each card with the same name as that spell in your graveyard".
    const same = /^card with the same name as that spell in your graveyard$/.test(each);
    const per = same ? ({ kind: 'cards', zone: 'graveyard', who: 'you', filter: { sameNameAs: { ref: 'affected' } as Ref } } as AmountExpr) : parseForEach(each, b);
    if (!per || amount === 'X') return null;
    amount = { ...per, times: (per.times ?? 1) * amount };
  }
  const effect = {
    type: 'cost_modifier',
    who: who === 'you' ? 'you' : who === 'your opponents' ? 'opponents' : who === 'enchanted player' ? 'enchanted' : 'chosen',
    filter,
    change,
    ...(when ? { firstEachTurn: true, ...(which === 'The second' ? { nthEachTurn: 2 } : {}) } : {}),
    ...(when === ' during each of your turns' ? { condition: YOURS } : {}),
    ...(kicked ? { castAs: { type: 'kicked' } } : {}),
    ...(that === ' from exile' ? { castFrom: ['exile'] } : {}),
    amount,
  } as CostModifierNode;
  return { effect, x };
}

/** "This spell costs … less to cast" — of itself. */
function ownCost(body: string, b: Binder): AbilityNode[] | null {
  const own = (more: object, n: string, change = 'less'): AbilityNode[] => [statics({ type: 'cost_modifier', self: true, change, amount: Number(n), ...more })];
  const m = /^(?:~|This spell) costs \{(\d+)\} (less) to cast (?:if (.+)|for each (.+))$/.exec(body);
  if (!m) return null;
  const [, n, , cond, each] = m;
  if (cond === "it's bargained") return own({ condition: PAID('bargain') }, n!);
  if (cond === 'evidence was collected') return own({ condition: PAID('collect_evidence') }, n!);
  // Revoke Demise: "if it targets a creature card with mana value 3 or less" — in a graveyard, where its target is.
  const card = cond ? /^it targets an? (.+? card)( with .+)?$/.exec(cond) : null;
  if (card) {
    const pf = parseFilter(`${card[1]}${card[2] ?? ''} in a graveyard`, b) ?? parseFilter(`${card[1]} in a graveyard${card[2] ?? ''}`, b);
    return pf && !pf.plural && pf.filter.zone === 'graveyard' ? own({ targets: { objects: pf.filter } }, n!) : null;
  }
  const amount = (x: object): AbilityNode[] => own({ amount: { ...x, times: Number(n) } }, n!);
  if (each === "opponent you're attacking") return amount({ kind: 'opponents_attacked' });
  if (each === 'counter among players and permanents') return amount({ kind: 'sum', parts: [{ kind: 'counters_among', filter: {} }, { kind: 'counters', of: { ref: 'players', who: 'each' } }] });
  return null;
}

const KEYWORDS: Record<string, string> = { Boast: 'boast', 'Power-up': 'power-up', Exhaust: 'exhaust', Equip: 'equip' };
const MIN_ONE = /\. This effect can't reduce the mana in (?:that|that ability's activation) cost to less than one mana$/;
/** "Activated abilities of …", "Boast abilities you activate", "Abilities your opponents activate that target …". */
function abilityCost(said: string, b: Binder): object | null {
  const minOne = MIN_ONE.test(said);
  const m =
    /^(Activated|Abilities|Loyalty|[A-Z][a-z]+(?:-up)?)(?: abilities)?(?: (you activate|your opponents activate|of (.+?)))?(?: that target (.+?))? cost \{(\d+|X)\} (less|more) to activate(?: for each (.+?)|( unless they're mana abilities)|, where X is (.+))?$/.exec(
      said.replace(MIN_ONE, ''),
    );
  if (!m) return null;
  const [, kind, by, of, target, n, change, each, exceptMana, whereX] = m;
  const keyword = KEYWORDS[kind!];
  if (!keyword && !['Activated', 'Abilities', 'Loyalty'].includes(kind!)) return null;
  // (A mana ability that costs more isn't one the payment of costs knows how to pay for.)
  if (change === 'more' && !exceptMana && !target && !keyword && kind !== 'Loyalty') return null;
  if (kind === 'Activated' && !of && !exceptMana) return null;
  let filter: ObjectFilter | null = null;
  // Anointed Peacekeeper: sources anywhere (CR 113.7a).
  if (of === 'sources with the chosen name') filter = { chosenName: true };
  else if (of) {
    const pf = parseFilter(of.replace(/^other /, ''), b);
    if (!pf || (!pf.plural && !pf.invariant)) return null;
    filter = { ...pf.filter, ...(/^other /.test(of) ? { other: true } : {}) };
  }
  let targets: TargetsFilter | null = null;
  if (target) {
    const pf = target === '~' ? null : parseFilter(target, b);
    if (target !== '~' && (!pf || pf.plural)) return null;
    targets = { objects: pf ? pf.filter : { isSource: true } } as TargetsFilter;
  }
  const per = each ? parseForEach(each, b) : whereX ? parseCount(whereX, b) : null;
  if ((each || whereX) && !per) return null;
  if ((n === 'X') !== Boolean(whereX)) return null;
  const amount = per ? { ...per, times: (per.times ?? 1) * (n === 'X' ? 1 : Number(n)) } : Number(n);
  return {
    type: 'ability_cost_reduction',
    ...(by === 'you activate' ? { byYou: true } : by === 'your opponents activate' ? { byOpponents: true } : {}),
    ...(filter ? { filter } : {}),
    ...(keyword ? { keyword } : {}),
    ...(kind === 'Loyalty' ? { loyalty: true } : {}),
    ...(targets ? { targets } : {}),
    amount,
    ...(change === 'more' ? { more: true } : {}),
    ...(exceptMana ? { exceptMana: true } : {}),
    ...(minOne ? { minOne: true } : {}),
  };
}

export function costLine(line: string, env: GrammarEnv): (string | AbilityNode | Said)[] | null {
  const body = line.replace(/\.$/, '');
  // The Visions: "Flashback {8}{W}{W}. This spell costs {X} less to cast this way, where X is …"
  const flashback = /^(Flashback (?:\{[^}]+\})+)\. ((?:~|This spell) costs \{(?:X|\d+)\} less to cast) this way(, where X is .+)?$/.exec(body);
  if (flashback) {
    return [flashback[1]!, { line: `${flashback[2]}${flashback[3] ?? ''}.`, add: (a) => void Object.assign(isNode(a) ?? {}, { condition: PAID('flashback') }) }];
  }
  // Sailors' Bane: "for each card you own in exile and in your graveyard that's an instant card, a sorcery card, or a card that has an Adventure".
  if (/^(?:~|This spell) costs \{1\} less to cast for each card you own in exile and in your graveyard that's an instant card, a sorcery card, or a card that has an Adventure$/.test(body)) {
    return ['This spell costs {X} less to cast, where X is the number of cards you own in exile and in your graveyard that are instant cards, are sorcery cards, and/or have an Adventure.'];
  }
  // Tithe Taker: "During your turn, spells your opponents cast cost {1} more to cast and abilities your opponents activate cost {1} more to activate …"
  const both = /^(During your turn, )(spells .+? to cast|creatures you control have .+?) and ((?:equip )?abilities .+)$/.exec(body);
  if (both) return [`${both[1]}${both[2]}.`, `${both[1]}${both[3]}.`];
  // Bite Down on Crime: "As an additional cost to cast this spell, you may collect evidence 6. This spell costs {2} less to cast if evidence was collected."
  const added = /^(As an additional cost to cast (?:~|this spell), [^.]+\.) ((?:~|This spell) costs [^.]+)$/.exec(body);
  if (added) return [added[1]!, `${added[2]}.`];
  // Dash costs (CR 702.109a); Catalyst Stone: "Flashback costs your opponents pay cost {2} more."
  // (Henzie: "Blitz costs you pay cost {1} less for each time you've cast your commander from the command zone this game.")
  const way = /^(Dash|Flashback|Blitz) costs (you|your opponents) pay cost \{(\d+)\} (less|more)(?: for each (.+))?$/.exec(body);
  if (way) {
    const per = way[5] ? parseForEach(way[5], new Binder(env)) : null;
    if (way[5] && !per) return null;
    const n = Number(way[3]);
    return [statics({ type: 'cost_modifier', who: way[2] === 'you' ? 'you' : 'opponents', filter: {}, change: way[4], amount: per ? { ...per, times: (per.times ?? 1) * n } : n, castAs: PAID(way[1]!.toLowerCase()) })];
  }
  // Hinata: "Spells you cast cost {1} less to cast for each target."; Infectious Curse; The Destined.
  const eachTarget = /^Spells (you|your opponents) cast cost \{(\d+)\} (less|more) to cast for each target$/.exec(body);
  if (eachTarget) return [statics({ type: 'cost_modifier', who: eachTarget[1] === 'you' ? 'you' : 'opponents', filter: {}, change: eachTarget[3], amount: Number(eachTarget[2]), perTarget: true })];
  const curse = /^Spells you cast that target enchanted player cost \{(\d+)\} less to cast$/.exec(body);
  if (curse) return [statics({ type: 'cost_modifier', who: 'you', filter: {}, change: 'less', amount: Number(curse[1]), targets: { players: 'enchanted' } })];
  const control = /^Spells you control (that target .+)$/.exec(body);
  if (control) return [`Spells you cast ${control[1]}.`];
  // Myth Unbound: "Your commander costs {1} less to cast for each time it's been cast from the command zone this game."
  const commander = /^Your commander costs \{(\d+)\} less to cast for each time it's been cast from the command zone this game$/.exec(body);
  if (commander) return [statics({ type: 'cost_modifier', who: 'you', filter: { commander: true, owner: 'you' }, change: 'less', amount: { kind: 'commander_casts', of: { ref: 'affected' }, times: Number(commander[1]) } })];
  const b = new Binder(env);
  b.it = { ref: 'self' };
  // Battlefield Thaumaturge.
  const perTarget = /^Each instant and sorcery spell you cast costs \{(\d+)\} less to cast for each creature it targets$/.exec(body);
  if (perTarget) return [statics({ type: 'cost_modifier', who: 'you', filter: { types: ['Instant', 'Sorcery'] }, change: 'less', amount: Number(perTarget[1]), targets: { objects: { types: ['Creature'] } }, perTarget: true })];
  // Spellwild Ouphe: "Spells that target this creature cost {2} less to cast."
  const aimed = /^Spells that target ~ cost \{(\d+)\} (less|more) to cast$/.exec(body);
  if (aimed) return [statics({ type: 'cost_modifier', who: 'each', filter: {}, change: aimed[2], amount: Number(aimed[1]), targets: { objects: { isSource: true } } })];
  // Hum of the Radix: "Each artifact spell costs {1} more to cast for each artifact its controller controls."
  const hum = /^Each artifact spell costs \{1\} more to cast for each artifact its controller controls$/.test(body);
  if (hum) return [statics({ type: 'cost_modifier', who: 'each', filter: { types: ['Artifact'] }, change: 'more', amount: { kind: 'count', filter: { types: ['Artifact'], controlledBy: { ref: 'each_player' } } } })];
  // Ghostfire Blade: "This Equipment's equip ability costs {2} less to activate if it targets a colorless creature."
  const blade = /^(?:~|This Equipment)'s equip ability costs \{(\d+)\} less to activate if it targets an? (.+)$/.exec(body);
  if (blade) {
    const pf = parseFilter(blade[2]!, b);
    return pf && !pf.plural ? [statics({ type: 'ability_cost_reduction', byYou: true, keyword: 'equip', filter: { isSource: true }, targets: { objects: pf.filter }, amount: Number(blade[1]) })] : null;
  }
  const own = ownCost(body, b);
  if (own) return own;
  const lead = /^(During your turn|As long as [^,]+), (.+)$/.exec(body);
  const rest = cap(lead ? lead[2]! : body);
  const condition = !lead ? null : lead[1] === 'During your turn' ? YOURS : parseCondition(lead[1]!.replace(/^As long as /, ''), b);
  if (lead && !condition) return null;
  const spell = spellCost(rest, b);
  if (spell) {
    if (spell.effect.who === 'chosen' || (condition && spell.effect.condition)) return null;
    return [statics({ ...spell.effect, ...(spell.x ? { amount: spell.x } : {}), ...(condition ? { condition } : {}) })];
  }
  const ability = abilityCost(rest, b);
  return ability && [statics({ ...ability, ...(condition ? { condition } : {}) })];
}

/** The lines this reads, for OTHER_WORDS. */
export const COST_LINES: OtherWords = [/^[^":]*\bcosts?\b [^":]*\b(?:less|more)\b[^":]*\.$/, (m, _name, env) => env && costLine(m[0]!, env)];

export const COSTS: Reader[] = [
  // Ballad of the Black Flag: "Historic spells you cast this turn cost {2} less to cast."; Will, Rowan: "Spells you cast this turn that are white and/or
  // blue cost {X} less to cast, where X is the amount of life you gained this turn."; Will Kenrith; Academy Loremaster.
  [
    /^(Until your next turn, )?([^.]*?\b[Ss]pells(?: (?:you|that player|they) casts?(?: from exile)?))( this turn)?((?: that are [^{.]+?)? cost \{(?:\d+|X)\} (?:less|more) to cast(?:, where X is [^.]+)?)\.$/,
    (m, b) => {
      if (Boolean(m[1]) === Boolean(m[3])) return null;
      const read = spellCost(cap(`${m[2]}${m[4]}`), b);
      if (!read) return null;
      const theirs = read.effect.who === 'chosen';
      if (theirs && (!b.player || b.player.ref === 'you')) return null;
      if (read.x) b.whereX = read.x;
      return [{
        type: 'standing_rule',
        until: m[1] ? 'your_next_turn' : 'eot',
        text: cap(m[0]!),
        ...(theirs ? { who: b.player } : {}),
        ...(read.x ? { amount: read.x } : {}),
        abilities: [{ kind: 'static', text: cap(m[0]!), effect: read.effect }],
      } as unknown as EffectNode];
    },
  ],
  // Join forces: "Starting with you, each player may pay any amount of mana. Each player draws X cards, where X is the total amount of mana paid this way."
  [
    /^(?:Starting with you, each player|Each player starting with you) may pay any amount of mana\. (.+?), where X is the total amount of mana paid this way(.*)$/is,
    (m, b) => {
      const c = b.clone();
      c.xAllowed = true;
      const effects = effectsOf(cap(`${m[1]}${m[2]}`), c);
      if (!effects?.length || c.targets.length !== b.targets.length || !/"X"|"kind":"x"/.test(JSON.stringify(effects))) return null;
      return [{ type: 'join_forces', effects } as unknown as EffectNode];
    },
  ],
];

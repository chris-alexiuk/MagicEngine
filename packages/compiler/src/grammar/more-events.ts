import type { ConditionNode, Did, ObjectFilter, Ref, TriggerNode } from '@mtg/schema';
import type { Binder } from './binder.js';
import { parseCondition } from './conditions.js';
import { parseFilter } from './nouns.js';
import type { ParsedTrigger, TriggerReader } from './trigger-words.js';
import { parseAmount } from './words.js';

/**
 * More of what triggers a triggered ability, each put together from its parts: who attacks whom and with how many, whose abilities are activated,
 * what a spell or ability is aimed at, and things that had something else trigger. Asked after trigger-words.ts.
 */
const SELF: Ref = { ref: 'self' };
const ATTACHED: Ref = { ref: 'attached' };
const IT: Ref = { ref: 'trigger_object' };
const THEY: Ref = { ref: 'trigger_player' };
const YOU: Ref = { ref: 'you' };
const THOSE: Ref = { ref: 'created' };
const all = (filter: ObjectFilter): Ref => ({ ref: 'all', filter });
const make = (type: string, more: object, it: Ref | null = SELF, player: Ref | null = null): ParsedTrigger => ({ trigger: { type, ...more } as TriggerNode, it, player });
const either = (of: ParsedTrigger[], it: Ref | null, player: Ref | null, more: object = {}): ParsedTrigger => make('either', { of: of.map((p) => p.trigger), ...more }, it, player);
const did = (what: Did, more: object, it: Ref | null = SELF, player: Ref | null = null): ParsedTrigger => make('did', { what, ...more }, it, player);
const num = (w: string): number | null => {
  const n = parseAmount(w);
  return typeof n === 'number' ? n : null;
};
const who = (w: string): 'you' | 'opponent' | 'any' => (w === 'you' ? 'you' : /opponent/.test(w) ? 'opponent' : 'any');
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const SELF_IS = '(?:~|this (?!turn|combat)\\w+)';

/** A word that is its own plural ("one or more nontoken Merfolk"). */
export const ALIKE = /\b(?:Merfolk|Eldrazi|Moonfolk|Samurai|Ninja|Myr|Kithkin|Elk|Fish|Sheep|Deer|Vedalken|Kor|Phyrexian|Doctor Who)\b/;
/** "creatures you control with flying": more than one of them. */
function many(words: string, b: Binder): ObjectFilter | null {
  const pf = parseFilter(words, b);
  return pf && (pf.plural || ALIKE.test(words)) && !pf.filter.zone ? pf.filter : null;
}
/** "creature you control": one of them, on the battlefield. */
function one(words: string, b: Binder): ObjectFilter | null {
  const pf = parseFilter(words, b);
  return pf && !pf.plural && !pf.filter.zone ? pf.filter : null;
}
function within(r: ParsedTrigger | null, cond: ConditionNode | null): ParsedTrigger | null {
  if (!r || !cond || r.trigger.type === 'phase' || r.trigger.type === 'state') return null;
  const held = r.trigger.while as ConditionNode | undefined;
  return { ...r, trigger: { ...r.trigger, while: held ? { type: 'and', all: [held, cond] } : cond } as TriggerNode };
}
/** A condition about "that player", or about the permanent itself. */
const asked = (text: string, b: Binder): ConditionNode | null => {
  const c = b.clone();
  c.player = THEY;
  return parseCondition(text, c);
};
const aboutSelf = (text: string, b: Binder): ConditionNode | null => {
  const c = b.clone();
  c.it = SELF;
  return parseCondition(text, c) ?? parseCondition(text.replace(/^its /, "~'s "), c);
};
/** What a spell or ability is aimed at: "a creature or player", "an opponent or a creature an opponent controls". */
function aim(words: string, b: Binder): object | null {
  const out: { players?: string; objects?: ObjectFilter } = {};
  for (const w of words.split(/ or (?=an? |player$)/)) {
    if (/^(?:a )?player$/.test(w)) out.players = 'each';
    else if (w === 'an opponent') out.players = 'opponents';
    else {
      const f = one(w.replace(/^an? /, ''), b);
      if (!f || out.objects) return null;
      out.objects = f;
    }
  }
  return out.players || out.objects ? out : null;
}
const ATTACKERS = (b: Binder): void => {
  b.named['those creatures'] = b.named['each of those creatures'] = THOSE;
};

const ATTACKS: TriggerReader[] = [
  // Oath of Kaya, Mila; Ever-Watching Threshold (CR 508.3).
  [/^an opponent attacks (?:one or more planeswalkers you control|a planeswalker you control with one or more creatures)$/, () => make('you_attack', { opponent: true, atYou: 'planeswalkers' }, SELF, THEY)],
  [/^an opponent attacks you and\/or a planeswalker you control$/, () => make('you_attack', { opponent: true, atYou: 'or_planeswalkers' }, SELF, THEY)],
  // Gahiji: "a creature attacks one of your opponents or a planeswalker an opponent controls".
  [
    /^(an? .+?) attacks one of your opponents or a planeswalker (?:an opponent controls|they control)$/,
    (m, b) => {
      const f = one(m[1]!.replace(/^an? /, ''), b);
      return f && make('attacks', { subject: all(f), defender: 'opponents_side' }, IT, THEY);
    },
  ],
  // Frontier Warmonger: once for each player.
  [
    /^one or more (.+?) attack one of your opponents or a planeswalker they control$/,
    (m, b) => {
      const f = many(m[1]!, b);
      ATTACKERS(b);
      return f && make('you_attack', { anyone: true, atOpponents: 'opponents_side', perPlayer: true, ...(same(f, { types: ['Creature'] }) ? {} : { filter: f }) }, null, THEY);
    },
  ],
  // "you attack with exactly two creatures"; Gideon: "with two or more non-Gideon creatures".
  [
    /^you attack with (?:(exactly) (\w+)|(\w+) or more) (.+)$/,
    (m, b) => {
      const n = num((m[2] ?? m[3])!);
      const f = many(m[4]!, b);
      if (!f || n === null) return null;
      ATTACKERS(b);
      return make('you_attack', { min: n, ...(m[1] ? { exactly: true } : {}), ...(same(f, { types: ['Creature'] }) ? {} : { filter: f }) }, null, YOU);
    },
  ],
  // Flummoxed Cyclops: "two or more creatures your opponents control attack".
  [
    /^(\w+) or more (.+?) attack$/,
    (m, b) => {
      const n = num(m[1]!);
      const f = many(m[2]!, b);
      if (!f || n === null) return null;
      ATTACKERS(b);
      // Basri Ket: "create that many 1/1 white Soldier creature tokens".
      b.eventAmount = true;
      return make('you_attack', { anyone: true, min: n, filter: f }, null);
    },
  ],
  // Enkira: "~ and at least two Zombies attack".
  [
    /^~ and at least (\w+) (other )?([^ ].*?) attack$/,
    (m, b) => {
      const n = num(m[1]!);
      const f = n === 1 ? one(m[3]!, b) : many(m[3]!, b);
      return f && n !== null ? make('attacks', { subject: SELF, withOther: f, ...(n > 1 ? { withOthers: n } : {}) }) : null;
    },
  ],
  [/^(~|equipped creature|enchanted creature) attacks a battle$/, (m) => make('attacks', { subject: m[1] === '~' ? SELF : ATTACHED, defender: 'battle' }, m[1] === '~' ? SELF : ATTACHED)],
  // Ironsoul Enforcer: "this creature or a commander you control attacks alone".
  [
    new RegExp(`^${SELF_IS} or an? (.+?) attacks alone$`),
    (m, b) => {
      const f = one(m[1]!, b);
      return f && make('attacks', { subject: all({ ...f, orSource: true } as ObjectFilter), alone: true }, IT);
    },
  ],
  // Arni Metalbrow.
  [
    /^an? (.+?) attacks or enters attacking$/,
    (m, b) => {
      const f = one(m[1]!, b);
      return f && either([make('attacks', { subject: all(f) }), make('enters', { subject: all({ ...f, combat: 'attacking' } as ObjectFilter) })], IT, YOU);
    },
  ],
  // Owlbear Cub, Cartographer's Hawk, Namor, Miss Highwater: "[an event] a player who [is so]".
  [
    /^(.+ )(a player|an opponent) who (.+)$/,
    (m, b, parse) => {
      const r = parse(`${m[1]}${m[2]}`);
      if (r?.player?.ref !== 'trigger_player') return null;
      return within(r, asked(`that player ${m[3]}`, b));
    },
  ],
];
const BLOCKS: TriggerReader[] = [
  [/^~ blocks two or more creatures$/, () => make('blocks', { subject: SELF, min: 2 })],
  [
    /^~ blocks one or more (.+)$/,
    (m, b) => {
      const f = many(m[1]!, b);
      return f && make('blocks', { subject: SELF, blocked: f });
    },
  ],
  [
    /^(?:equipped|enchanted) creature blocks a creature$/,
    (_m, b) => {
      b.named['that creature'] = IT;
      return make('blocks', { subject: ATTACHED, blocked: {} }, ATTACHED);
    },
  ],
  [/^~ deals combat damage to one or more blocking creatures$/, () => make('deals_damage', { subject: SELF, to: 'creatures', combat: true, hitFilter: { combat: 'blocking' } })],
];
const ABILITIES: TriggerReader[] = [
  // Elrond, Ceaseless Searblades, Avalanche of Sector 7: any activated ability, a mana ability too (CR 602.1, 605.1a).
  [
    /^(you|an opponent|a player) activates? an ability of (an?|another) (.+?)( they control)?$/,
    (m, b) => {
      const f = m[3] === 'source with the chosen name' ? ({ chosenName: true } as ObjectFilter) : one(m[3]!, b);
      if (!f || (m[4] && m[1] !== 'an opponent')) return null;
      return make('activate', { who: who(m[1]!), manaToo: true, subject: all({ ...f, ...(m[4] ? { controller: 'opponent' as const } : {}), ...(m[2] === 'another' ? { other: true } : {}) } as ObjectFilter) }, null, THEY);
    },
  ],
  // Haunting Wind, Powerleech, Artifact Possession.
  [
    /^(an opponent|a player) activates (?:an artifact's ability|(an ability of enchanted artifact)) without \{T\} in its activation cost$/,
    (m, b) => {
      b.named["that artifact's controller"] = THEY;
      return make('activate', { who: who(m[1]!), manaToo: true, withoutTap: true, subject: m[2] ? ATTACHED : all({ types: ['Artifact'] }) }, null, THEY);
    },
  ],
  [
    /^((?:an|enchanted) artifact)( an opponent controls)? becomes tapped$/,
    (m, b) => {
      b.named["that artifact's controller"] = THEY;
      return make('becomes_tapped', { subject: /^enchanted/.test(m[1]!) ? ATTACHED : all({ types: ['Artifact'], ...(m[2] ? { controller: 'opponent' as const } : {}) }) }, null, THEY);
    },
  ],
  [/^you activate an? (?:(eternalize) or (embalm)|(power-up)) ability$/, (m) => make('activate', { who: 'you', keyword: m[3] ?? [m[1], m[2]] }, SELF, YOU)],
  // Ertha Jo: "you activate an ability that targets a creature or player".
  [
    /^you activate an ability that targets (.+)$/,
    (m, b) => {
      const targets = aim(m[1]!, b);
      b.named['that ability'] = IT;
      return targets && make('activate', { who: 'you', targets }, IT, YOU);
    },
  ],
  [
    /^you cast (an? .*?spell) that targets (an opponent or .+)$/,
    (m, b, parse) => {
      const r = parse(`you cast ${m[1]}`);
      const targets = aim(m[2]!, b);
      return r?.trigger.type === 'cast' && !r.trigger.targets && targets ? { ...r, trigger: { ...r.trigger, targets } as TriggerNode } : null;
    },
  ],
  // Strict Proctor, Aboleth Spawn, Firebender Ascension: what had an ability trigger (CR 603.2).
  [
    /^a permanent entering causes a triggered ability to trigger$/,
    (_m, b) => {
      b.named['that ability'] = IT;
      return did('entering_triggered', { subject: all({}) }, IT, THEY);
    },
  ],
  [
    /^a creature (?:(entering under an opponent's control)|you control attacking) causes a triggered ability of that creature to trigger$/,
    (m, b) => {
      b.named['that ability'] = IT;
      return did(m[1] ? 'own_entering_triggered' : 'own_attack_triggered', { subject: all({ types: ['Creature'], controller: m[1] ? 'opponent' : 'you' }) }, IT, THEY);
    },
  ],
  // CR 714.2d.
  [
    /^the final chapter ability of a Saga you control (triggers|resolves)$/,
    (m, b) => {
      b.named['that Saga'] = IT;
      return did(m[1] === 'triggers' ? 'final_chapter' : 'final_chapter_resolved', { subject: all({ subtypes: ['Saga'], controller: 'you' }) }, IT);
    },
  ],
  [
    /^you discover$/,
    (_m, b) => {
      b.eventAmount = true;
      return did('discovered', { who: 'you' }, SELF, YOU);
    },
  ],
  // CR 702.134c, 702.72a, 702.24a.
  [
    /^(equipped creature|~) mentors a creature$/,
    (m, b) => {
      b.named['that creature'] = IT;
      return did('mentored', { subject: m[1] === '~' ? SELF : ATTACHED, with: all({}) }, m[1] === '~' ? SELF : ATTACHED);
    },
  ],
  [/^an? ([A-Z]\w+) is championed with ~$/, (m) => did('championed', { subject: SELF, with: all({ subtypes: [m[1]!] }) }, SELF, null)],
  [new RegExp(`^(?:you pay ${SELF_IS}'s cumulative upkeep|${SELF_IS}'s (?:cumulative upkeep|echo cost) is paid)$`), () => did('paid_upkeep', { subject: SELF }, SELF, null)],
  // CR 701.8.
  [
    /^a spell or ability an opponent controls destroys an? (.+)$/,
    (m, b) => {
      const f = one(m[1]!, b);
      b.named['that opponent'] = THEY;
      return f && did('destroyed', { subject: all(f), by: 'opponent' }, IT, THEY);
    },
  ],
  [
    /^an? (.+?) is sacrificed or destroyed$/,
    (m, b) => {
      const f = one(m[1]!, b);
      return f && either([make('sacrificed', { who: 'any', filter: f }), did('destroyed', { subject: all(f) })], IT, THEY);
    },
  ],
];
const TARGETED: TriggerReader[] = [
  // Amulet of Safekeeping, Dormant Gomazoa: "you become the target of a spell or ability an opponent controls".
  [
    /^you become the target of a (spell or ability|spell)( an opponent controls| you control)?$/,
    (m, b) => {
      b.named['that spell or ability'] = IT;
      return did('targeted', { who: 'you', ...(m[1] === 'spell' ? { targetedBy: 'spell' } : {}), ...(m[2] ? { by: / you /.test(m[2]) ? 'you' : 'opponent' } : {}) }, IT, THEY);
    },
  ],
  // Reidane: "you or another permanent you control"; Leyline of Combustion: "you and/or at least one permanent you control" — once.
  [
    /^you (or another|and\/or at least one) (.+? you control) becomes the target of a spell or ability an opponent controls$/,
    (m, b) => {
      const f = one(m[2]!, b);
      if (!f) return null;
      b.named['that spell or ability'] = IT;
      const l = [did('targeted', { who: 'you', by: 'opponent' }), make('becomes_target', { subject: all(m[1] === 'or another' ? { ...f, other: true } : f), by: 'opponent' })];
      return either(l, IT, THEY, m[1] === 'or another' ? {} : { batch: true });
    },
  ],
  // Loki.
  [/^a player or permanent becomes the target of an ability you control$/, () => either([did('targeted', { who: 'any', by: 'you', targetedBy: 'ability' }), make('becomes_target', { subject: all({}), by: 'you', targetedBy: 'ability' })], SELF, null, { batch: true })],
];
const REST: TriggerReader[] = [
  // Pyromancer Ascension, Dragonlord Kolaghan: "… with the same name as a card in their graveyard" (CR 201.2).
  [
    /^((?:you|an opponent) casts? an? .+ spell) (?:with|that has) the same name as a card in (?:your|their) graveyard$/,
    (m, _b, parse) => {
      const r = parse(m[1]!);
      if (r?.trigger.type !== 'cast') return null;
      return within(r, { type: 'amount', amount: { kind: 'cards', zone: 'graveyard', who: 'each', player: THEY, filter: { sameNameAs: IT } }, op: 'ge', n: 1 } as ConditionNode);
    },
  ],
  // CR 505.1a, 506.1: "[an event] during combat".
  [/^(.+) during combat$/, (m, _b, parse) => within(parse(m[1]!), { type: 'step', combat: true } as ConditionNode)],
  // Nicanzil: "a creature you control explores a land card" (CR 701.44a).
  [
    /^(.+ explores) an? ((?:non)?land) card$/,
    (m, _b, parse) => {
      const r = parse(m[1]!);
      return r?.trigger.type === 'explores' ? { ...r, trigger: { ...r.trigger, filter: m[2] === 'land' ? { types: ['Land'] } : { notTypes: ['Land'] } } as TriggerNode } : null;
    },
  ],
  // "this enchantment or a legendary creature you control enters".
  [
    /^~ or an? (.+?) (enters|dies|attacks)$/,
    (m, b, parse) => {
      const f = one(m[1]!, b);
      const r = f && parse(`a creature ${m[2]}`);
      return r ? { ...r, trigger: { ...r.trigger, subject: all({ ...f, orSource: true } as ObjectFilter) } as TriggerNode } : null;
    },
  ],
  // Syr Vondam: "~ dies or is put into exile while its power is 4 or greater".
  [/^(~ dies or is put into exile) while (.+)$/, (m, b, parse) => within(parse(m[1]!), aboutSelf(m[2]!, b))],
  [
    /^one or more ((?:.+ )?cards) are put into graveyards from anywhere$/,
    (m, b) => {
      const pf = m[1] === 'cards' ? { filter: {} as ObjectFilter, plural: true } : parseFilter(`${m[1]} in your graveyard`, b);
      if (!pf?.plural) return null;
      const { zone: _z, owner: _o, ...filter } = pf.filter;
      return make('put_into_graveyard', { subject: all({ ...filter, token: false }), batch: true });
    },
  ],
  // Overburden, Thelon's Chant.
  [/^a player puts an? (.+) onto the battlefield$/, (m, _b, parse) => ((r) => r && { ...r, player: THEY })(parse(`${/^[aeiou]/i.test(m[1]!) ? 'an' : 'a'} ${m[1]} enters`))],
  // Anje: "~ and/or one or more other Vampires you control enter".
  [
    /^~ and\/or one or more other (.+?) enter$/,
    (m, b) => {
      const f = many(m[1]!, b);
      return f && make('enters', { subject: all({ ...f, orSource: true } as ObjectFilter), batch: true });
    },
  ],
  [
    /^(.+?) enters from anywhere other than your hand$/,
    (m, _b, parse) => {
      const r = parse(`${m[1]} enters`);
      return r?.trigger.type === 'enters' && !r.trigger.batch ? { ...r, trigger: { ...r.trigger, notFrom: 'hand' } as TriggerNode } : null;
    },
  ],
  // Reyhan; Syr Vondam.
  [
    /^(~|an? .+?) dies or is put into (?:the (command) zone|(exile))$/,
    (m, b) => {
      const f = m[1] === '~' ? null : one(m[1]!.replace(/^an? /, ''), b);
      if (m[1] !== '~' && !f) return null;
      return make('leaves', { subject: f ? all(f) : SELF, toZones: ['graveyard', m[2] ?? m[3]] }, f ? IT : SELF);
    },
  ],
  // The Genjus: "enchanted Forest is put into a graveyard".
  [/^enchanted (?:Forest|Island|Mountain|Plains|Swamp|land) is put into a graveyard$/, (_m, _b, parse) => parse('enchanted creature dies')],
  // One with the Kami: another than the enchanted one.
  [
    /^enchanted creature or another (.+?) dies$/,
    (m, b) => {
      const f = one(m[1]!, b);
      b.named['that creature'] = IT;
      return f && either([make('dies', { subject: ATTACHED }), make('dies', { subject: all({ ...f, otherThan: ATTACHED }) })], IT, null);
    },
  ],
  // Death Tyrant, Surrak: "[one thing] or [another] dies", "… becomes the target of …".
  [
    /^(an? (?:(?! or ).)+?) or (an? .+?) (dies|enters|attacks|becomes the target of .+)$/,
    (m, b, parse) => {
      const l = [m[1]!, m[2]!].map((w) => parse(`${w} ${m[3]}`));
      if (!l.every(Boolean)) return null;
      const [p, q] = l as [ParsedTrigger, ParsedTrigger];
      return either([p, q], same(p.it, q.it) ? p.it : null, same(p.player, q.player) ? p.player : null);
    },
  ],
  // Rory Williams.
  [new RegExp(`^you cast ${SELF_IS} from anywhere other than (exile|your hand)$`), (m) => make('cast', { who: 'you', self: true, notFrom: m[1] === 'exile' ? 'exile' : 'hand' })],
  // Ichneumon Druid; Curse of Shaken Faith.
  [
    /^(an opponent|enchanted player) casts (an? .*?spell) other than the first (?:.*?spell) (?:that player casts|they cast) each turn( or copies a spell)?$/,
    (m, b, parse) => {
      const r = parse(`an opponent casts ${m[2]}`);
      if (r?.trigger.type !== 'cast') return null;
      const by = m[1] === 'enchanted player' ? { who: 'enchanted' } : {};
      const plain = same(r.trigger.filter, {});
      const cast = { ...r, trigger: { ...r.trigger, ...by, nthAtLeast: 2, ...(plain ? {} : { nthOfKind: true }) } as TriggerNode };
      if (!m[3]) return cast;
      b.named['them'] = THEY;
      return by.who ? either([cast, make('copies', { filter: {}, ...by })], null, THEY) : null;
    },
  ],
  // Circle of Affliction.
  [
    /^a source of the chosen color deals damage to you$/,
    (_m, b) => {
      b.eventAmount = true;
      return make('deals_damage', { subject: all({ chosenColor: true } as ObjectFilter), to: 'you' }, IT, THEY);
    },
  ],
  // Flameblade Angel, Archfiend of Spite: what dealt it is who this is about.
  [
    /^(an? .+?) deals (combat |noncombat )?damage to (you or a permanent you control|~|enchanted planeswalker)$/,
    (m, b, parse) => {
      const r = parse(`${m[1]} deals ${m[2] ?? ''}damage to you`);
      if (r?.trigger.type !== 'deals_damage') return null;
      b.eventAmount = true;
      b.named['that source'] = b.named['that creature'] = IT;
      b.named["that source's controller"] = THEY;
      const { to: _to, ...rest } = r.trigger;
      const hit = m[3] === '~' ? { isSource: true } : m[3] === 'enchanted planeswalker' ? { attachedToSource: true } : { controller: 'you' };
      const permanent: ParsedTrigger = { ...r, trigger: { ...rest, to: 'permanent', hitFilter: hit, tellsSource: true } as unknown as TriggerNode, it: IT, player: THEY };
      return m[3]!.startsWith('you') ? either([{ ...r, trigger: { ...r.trigger, tellsSource: true } as TriggerNode }, permanent], IT, THEY) : permanent;
    },
  ],
  // Ob Nixilis, Captive Kingpin.
  [/^one or more opponents each lose exactly 1 life$/, () => make('lose_life', { who: 'opponent', batch: true, atMost: 1 })],
  // Ghyrson Starn: "another source you control deals exactly 1 damage to a permanent" (and the same for a player).
  [
    /^(.+?) deals exactly (\d+) damage to a (permanent|player)$/,
    (m, b, parse) => {
      const r = parse(`${m[1]} deals damage to a player`);
      const n = Number(m[2]);
      if (r?.trigger.type !== 'deals_damage') return null;
      b.eventAmount = true;
      if (m[3] === 'permanent') b.named['that permanent'] = IT;
      return { ...r, trigger: { ...r.trigger, to: m[3], atLeast: n, atMost: n } as TriggerNode, it: m[3] === 'permanent' ? IT : r.it, player: m[3] === 'permanent' ? null : THEY };
    },
  ],
  // Zidane, Tantalus Thief.
  [/^an opponent gains control of a permanent from you$/, () => make('control_gained', { who: 'opponent', from: 'you' }, IT, THEY)],
  // Myth Unbound (CR 903.9).
  [/^your commander is put into the command zone from anywhere$/, () => make('put_into_command', { filter: { commander: true, owner: 'you' } }, IT, YOU)],
  // Volo, Guide to Monsters.
  [
    /^you cast a creature spell that doesn't share a creature type with a creature you control or a creature card in your graveyard$/,
    () => {
      const kin = { anyOf: [{ types: ['Creature'], controller: 'you' }, { types: ['Creature'], zone: 'graveyard', owner: 'you' }] };
      return make('cast', { who: 'you', filter: { types: ['Creature'], except: { sharesTypeWithAny: kin } } }, IT, YOU);
    },
  ],
  // Lolth, Spider Queen: said the other way round.
  [/^an opponent is dealt combat damage by (one or more .+? you control)$/, (m, _b, parse) => parse(`${m[1]} deal combat damage to an opponent`)],
  // Neerdiv, Devious Diver.
  [
    /^you cast a spell from your graveyard or activate an ability of a card in your graveyard$/,
    () => either([make('cast', { who: 'you', filter: { owner: 'you' }, from: 'graveyard' }), make('activate', { who: 'you', from: 'graveyard' })], IT, YOU),
  ],
  [/^enchanted player loses the game$/, () => did('lost_game', { who: 'enchanted' }, SELF, { ref: 'enchanted_player' })],
  [/^(.+) becomes untapped during your untap step$/, (m, b, parse) => within(parse(`${m[1]} becomes untapped`), { type: 'and', all: [{ type: 'your_turn', value: true }, { type: 'step', step: 'untap' }] } as ConditionNode)],
  // "At the beginning of combat on each player's turn", "At the end of combat on your turn".
  [
    /^the beginning of combat on each player's turn$/,
    () => make('phase', { step: 'beginning_of_combat', whose: 'each' }, SELF, THEY),
  ],
  [/^the end of combat on your turn$/, () => make('phase', { step: 'end_of_combat', whose: 'you' }, SELF, YOU)],
];

export const MORE_EVENTS: TriggerReader[] = [...ATTACKS, ...BLOCKS, ...ABILITIES, ...TARGETED, ...REST];

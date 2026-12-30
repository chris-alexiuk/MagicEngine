import type { AbilityNode, AmountExpr, ConditionNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { Binder } from './binder.js';
import { parseCount } from './amounts.js';
import { parseCondition } from './conditions.js';
import { parseKeywordList, parseObjectRef, parsePlayerRef } from './nouns.js';
import { all, choose, each, filterOf } from './odd.js';
import type { OtherWords } from './other-words.js';
import { cap, cards, CREATED, effectsOf, move, YOU, type Reader } from './whole.js';

/** Further down the list of cards by how much they are played (after listed.ts): sentences few cards have, made of what there is. */
const node = (type: string, more: object = {}): EffectNode => ({ type, ...more }) as EffectNode;
const cond = (type: string, more: object = {}): ConditionNode => ({ type, ...more }) as unknown as ConditionNode;
const rule = (effect: object, text = ''): AbilityNode => ({ kind: 'static', text, effect }) as unknown as AbilityNode;
const playerRule = (name: string, more: object = {}): AbilityNode => rule({ type: 'player_rule', who: 'you', rule: name, ...more });
const amountIs = (amount: object, op: string, n: number | AmountExpr | 'X'): ConditionNode => cond('amount', { amount, op, n });
const EACH: Ref = { ref: 'each_player' };
const SELF: Ref = { ref: 'self' };
const TARGET: Ref = { ref: 'target', index: 0 };
const IT: Ref = { ref: 'trigger_object' };
const CREATURE: ObjectFilter = { types: ['Creature'] };
const PERMANENTS = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'];
const howMany = (how: string, more: object = {}): AmountExpr => ({ kind: 'moved_this_way', how, ...more }) as AmountExpr;
const whoseIs = (of: Ref): Ref => ({ ref: 'controller_of', of });
const together = (...of: Ref[]): Ref => ({ ref: 'together', of }) as unknown as Ref;
const lower = (s: string): string => s.replace(/^[A-Z]/, (c) => c.toLowerCase());
/** What a text says after its first part, with "it" and "that creature" being this. */
const about = (thing: Ref, text: string, b: Binder): EffectNode[] | null => {
  const c = b.clone();
  c.it = c.card = thing;
  c.named = { ...c.named, 'that creature': thing, 'that card': thing, 'that permanent': thing, 'that token': thing };
  const out = effectsOf(text, c);
  if (!out?.length) return null;
  b.adopt(c);
  return out;
};

export const PLAYED: Reader[] = [
  // Don't Make a Sound, Divert Disaster: what the one who paid sets off.
  [
    /^(Counter target [^.]+ unless its controller pays \{[^.]+\})\. If they do, (.+)$/s,
    (m, b) => {
      const first = effectsOf(`${m[1]}.`, b);
      const then = first?.length === 1 && first[0]!.type === 'unless_pays' ? effectsOf(m[2], b) : null;
      return then?.length ? [{ ...first![0]!, then } as EffectNode] : null;
    },
  ],
  // Unexplained Absence.
  [
    /^(For each player, exile up to one target .+? that player controls\.) For each permanent exiled this way, its controller (cloaks|manifests) the top card of their library\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const hidden = node('manifest', { amount: 1, who: EACH, ...(m[2] === 'cloaks' ? { cloak: true } : {}) });
      return first?.length && b.targets.length === 1 ? [...first, node('for_each', { players: whoseIs(TARGET), effects: [hidden] })] : null;
    },
  ],
  // Marvo, Deep Operative.
  [/^[Cc]lash with defending player\.$/, (_m, b) => { const who = parsePlayerRef('defending player', b); return who && [node('clash', { who })]; }],
  // Esoteric Duplicator; Colfenor's Urn (what it did is done, whatever becomes of the rest).
  [
    /^You may pay ((?:\{\w+\})+)\. If you do, (at the beginning of the next end step, .+)$/s,
    (m, b) => {
      const effects = effectsOf(m[2], b);
      return effects?.length ? [node('may_pay', { cost: m[1]!, effects })] : null;
    },
  ],
  // Ultimate Spider-Man.
  [
    /^[Dd]ouble the number of each kind of counter on each (\w+) and (\w+ creature) you control\.$/,
    (m, b) => {
      const [one, other] = [filterOf(m[1]!, b), filterOf(m[2]!, b)];
      return one && other && [node('double_counters', { what: all({ controller: 'you', anyOf: [one, other] } as ObjectFilter), counter: 'each' })];
    },
  ],
  // Mythos of Snapdax: "you choose the permanents for each player instead".
  [
    /^(Each player chooses (an artifact, .+?) from among the nonland permanents they control, then sacrifices the rest\.) (If (?:\{[WUBRG]\})+ was spent to cast (?:this spell|~)), you choose the permanents for each player instead\.$/,
    (m, b) => {
      const theirs = effectsOf(m[1], b);
      const mine = effectsOf(`For each player, you choose from among the permanents that player controls ${m[2]}. Then each player sacrifices all other nonland permanents they control.`, b);
      const spent = parseCondition(m[3]!.replace(/^If /, ''), b);
      return theirs?.length && mine?.length && spent ? [node('if', { cond: spent, effects: mine, else: theirs })] : null;
    },
  ],
  // Oversimplify.
  [
    /^(Exile all creatures\.) (Each player creates) (an? .+? creature token) and puts a number of \+1\/\+1 counters on it equal to the total power of creatures they controlled that were exiled this way\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const made = first?.length ? effectsOf(`Create ${m[3]}.`, b) : null;
      if (made?.length !== 1 || made[0]!.type !== 'create_token') return null;
      const total = howMany('exiled', { stat: 'power', types: ['Creature'], controlledBy: EACH });
      return [...first!, node('for_each', { players: each('each'), effects: [{ ...made[0]!, who: EACH } as EffectNode, node('add_counters', { what: CREATED, counter: '+1/+1', amount: total })] })];
    },
  ],
  // Sorceress's Schemes: from one of two places.
  [
    /^(Return target (.+? card)) from your graveyard or (exiled card with flashback) you own to your hand\.$/,
    (m, b) => {
      const first = effectsOf(`${m[1]} from your graveyard to your hand.`, b);
      const spec = first?.length === 1 ? b.targets.at(-1) : null;
      if (!spec?.filter) return null;
      const { zone: _z, owner: _o, ...card } = spec.filter;
      spec.filter = { anyOf: [{ zone: 'graveyard', owner: 'you', ...card }, { zone: 'exile', owner: 'you', keywords: ['flashback'] }] } as unknown as ObjectFilter;
      spec.text = `target ${m[2]} from your graveyard or ${m[3]} you own`;
      return first;
    },
  ],
  // Spider-Verse: what it's a copy of says whether it's a permanent spell.
  [
    /^You may copy it\. If you do, you may choose new targets for the copy\. If the copy is a permanent spell, it gains haste\.( Do this only once each turn\.)?$/,
    (m) => {
      const copy: Ref = { ref: 'spell_copies' };
      const haste = node('if', { cond: cond('is', { of: copy, filter: { zone: 'stack', types: PERMANENTS } }), effects: [node('modify', { what: copy, until: 'game', keywords: [{ id: 'haste' }] })] });
      return [node('may_do', { effects: [node('copy_spell', { what: IT, newTargets: true })], then: [haste], ...(m[1] ? { doOnce: true } : {}) })];
    },
  ],
  // Tovolar, Dire Overlord.
  [
    /^(?:Then )?[Tt]ransform any number of (.+? you control)\.$/,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      return filter && [choose(all(filter), { optional: true, then: [node('transform', { what: CREATED })] })];
    },
  ],
  // Waltz of Rage; Rally the Ranks-like texts with more after it.
  [
    /^(.+ to each other creature\.) (Until end of turn, whenever a creature you control dies, )(exile the top card of your library\. You may play it until the end of your next turn\.)$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const then = first?.length ? effectsOf(m[3], new Binder(b.env)) : null;
      const ability = { kind: 'triggered', text: cap(`${m[2]!.replace(/^Until end of turn, /, '')}${m[3]}`), trigger: { type: 'dies', subject: all({ controller: 'you', ...CREATURE }) }, effects: then };
      return then?.length ? [...first!, node('turn_trigger', { ability })] : null;
    },
  ],
  // Zero Point Ballad.
  [
    /^(.+\.) If X is (\d+) or more, return a creature card put into a graveyard this way to the battlefield under your control\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const back = choose({ ref: 'graveyard_this_way' } as Ref, { filter: CREATURE, amount: 1, then: [move(CREATED, 'battlefield', { under: 'you' })] });
      return first?.length ? [...first, node('if', { cond: amountIs({ kind: 'x' }, 'ge', Number(m[2])), effects: [back] })] : null;
    },
  ],
  // Change of Plans (CR 701.50).
  [
    /^Each of X (target creatures you control) connive\. You may have any number of them phase out\.$/,
    (m, b) => {
      const them = parseObjectRef(`X ${m[1]}`, b)?.ref;
      return !them ? null : [node('connive', { what: them }), choose(them, { optional: true, then: [node('phase_out', { what: CREATED })] })];
    },
  ],
  // Taskmaster, Mercenary Mimic: from one of two zones.
  [
    /^[Uu]ntil your next turn, ~ becomes a copy of up to one target creature on the battlefield or creature card in a graveyard, (except .+)\.$/s,
    (m, b) => {
      const r = effectsOf(`~ becomes a copy of up to one target creature until your next turn, ${m[1]}.`, b);
      const spec = r?.length === 1 ? b.targets.at(-1) : null;
      if (!spec) return null;
      spec.filter = { anyOf: [{ zone: 'battlefield', ...CREATURE }, { zone: 'graveyard', ...CREATURE }] } as unknown as ObjectFilter;
      return r;
    },
  ],
  // The Aesir Escape Valhalla.
  [/^Return ~ and the exiled card to their owner's hand\.$/, () => [move(together(SELF, { ref: 'exiled_with' }), 'hand')]],
  // Lily Bowen, Raging Grandma.
  [
    /^(Double the number of \+1\/\+1 counters on ~) if (?:its|her) power is (\d+) or less\. Otherwise, remove all but one \+1\/\+1 counter from (?:it|her), then you gain 1 life for each \+1\/\+1 counter removed this way\.$/i,
    (m, b) => {
      const twice = effectsOf(`${m[1]}.`, b);
      const but = { kind: 'counters', of: SELF, counter: '+1/+1', plus: -1 } as unknown as AmountExpr;
      const fewer = [node('remove_counters', { what: SELF, counter: '+1/+1', amount: but }), node('gain_life', { amount: { kind: 'counters_removed' }, who: YOU })];
      return twice?.length ? [node('if', { cond: cond('is', { of: SELF, filter: { power: { op: 'le', n: Number(m[2]) } } }), effects: twice, else: fewer })] : null;
    },
  ],
  // Jace, Architect of Thought.
  [
    /^For each player, search that player's library for a (nonland card) and exile it, then that player shuffles\. You may cast those cards without paying their mana costs\.$/,
    (m, b) => {
      const filter = cards(m[1]!, b);
      return (
        filter && [
          node('for_each', { players: each('each'), effects: [node('search', { filter: { ...filter, zone: 'library' }, amount: 1, to: 'exile', library: EACH })] }),
          node('cast_among_free', { what: { ref: 'exiled_this_way' } }),
        ]
      );
    },
  ],
  // Irencrag Feat.
  [
    /^(Add .+?\.) You can cast only one more spell this turn\.$/,
    (m, b) => {
      const mana = effectsOf(m[1], b);
      return mana?.length ? [...mana, node('prohibit_casting', { who: YOU, until: 'eot', amount: 1 })] : null;
    },
  ],
  // Polluted Cistern (CR 205.2a).
  [
    /^(Each opponent) loses 1 life for each card type among those cards\.$/i,
    () => [node('lose_life', { amount: { kind: 'card_types', of: CREATED }, who: each('opponents') })],
  ],
  // Pandemonium, Death Match, Ley Line, Curse of Inertia: what another player may do, to a target of their choice (CR 601.2c).
  [
    /^(That creature's controller|That player|That attacking player) may (have .+|put .+|tap or untap .+) of their choice\b(.*)\.$/i,
    (m, b) => {
      const who: Ref | null = /controller/.test(m[1]!) ? b.it && whoseIs(b.it) : parsePlayerRef('that player', b);
      const said = `${m[2]}${m[3]}`.replace(/^have (target .+?) get /, '$1 gets ').replace(/^have it deal /, 'it deals ');
      const before = b.targets.length;
      const done = who && !/^have /.test(said) ? effectsOf(`${said}.`, b) : null;
      if (!done?.length || b.targets.length !== before + 1) return null;
      b.targets.at(-1)!.chosenBy = who!;
      return [node('may_do', { who, effects: done[0]!.type === 'tap_or_untap' ? [node('players_do', { players: who, effects: done })] : done })];
    },
  ],
  // Smoldering Stagecoach.
  [
    /^[Tt]he next (\w+) spell and the next (\w+) spell you cast this turn each have (\w+)\.$/,
    (m, b) => {
      const each_ = [m[1], m[2]].map((w) => effectsOf(`The next ${w} spell you cast this turn has ${m[3]}.`, b));
      return each_.every((x) => x?.length) ? each_.flatMap((x) => x!) : null;
    },
  ],
  // Scriv, the Obligator's Contract.
  [
    /^(.+?) if it's attacking one of your opponents\. Otherwise, (.+)$/,
    (m, b) => {
      const it = b.it;
      const [yes, no] = [effectsOf(`${m[1]}.`, b), effectsOf(m[2], b)];
      return it && yes?.length && no?.length ? [node('if', { cond: cond('is', { of: it, filter: { attackingOpponent: true } }), effects: yes, else: no })] : null;
    },
  ],
  // Bladegriff Prototype, The Abyss, Pandemonium, Death Match, Ley Line, Curse of Inertia: another player chooses the target (CR 601.2c).
  [
    /^(.*\b(?:target [^.,"]+?|any target)) of (?:their|that player's) choice\b(.*)$/s,
    (m, b) => {
      const before = b.targets.length;
      const text = `${m[1]}${m[2]}`;
      const them: Ref | null = /\bthat creature's controller\b/.test(text) && b.it ? whoseIs(b.it) : parsePlayerRef('that player', b);
      const out = them && them.ref !== 'you' ? effectsOf(text.replace(/\bthat one of your opponents controls\b/, 'an opponent controls').replace(/\bthat attacking player\b/, 'that player'), b) : null;
      if (!out?.length || b.targets.length !== before + 1) return null;
      b.targets.at(-1)!.chosenBy = them!;
      return out;
    },
  ],
];

const THREE_COLORS = [...'WUBRG'].flatMap((a, i, all_) => all_.slice(i + 1).flatMap((c, j) => all_.slice(i + j + 2).map((e) => [a, c, e])));
/** "Elemental permanent", "red or green instant or sorcery": such a spell, whichever way it is said. */
function spellsLike(kind: string, more: string, b: Binder): ObjectFilter | null {
  const said = kind.replace(/ and (?=\w+$)/, ' or ');
  for (const words of [said, lower(said)]) {
    const card = cards(`${words} card${more}`.trim(), b);
    if (card) return card;
    const spell = filterOf(`${words} spell${more}`, b);
    if (spell && !spell.controller) {
      const { zone: _z, ...rest } = spell;
      return rest;
    }
  }
  return null;
}
const CONDITION_FIRST = (m: RegExpExecArray, who: string): string[] => m[0]!.replace(/\.$/, '').split(/,? and |, /).map((part) => { const [has, when] = part.replace(new RegExp(`^${who} has `), '').split(' if '); return `As long as ${when}, ${lower(who)} has ${has}.`; });

export const PLAYED_LINES: OtherWords[] = [
  // Multiclass Baldric.
  [/^(Equipped creature) has [a-z ]+ if you control an? \w+(?:, (?:and )?[a-z ]+ if you control an? \w+)+\.$/, (m) => CONDITION_FIRST(m, m[1]!)],
  // Keranos, God of Storms; Primitive Etchings; Rowen (CR 121.1, 603.2).
  [
    /^Reveal the first card you draw (each turn|on each of your turns)\. (Whenever you reveal .+)$/,
    (m) => {
      const yours = m[1] !== 'each turn' ? { condition: cond('your_turn', { value: true }) } : {};
      const parts = m[2]!.split(/ (?=Whenever you reveal )/).map((s) => /^Whenever you reveal an? (.+? card) this way, (.+)$/.exec(s));
      return parts.some((p) => !p)
        ? null
        : [
            playerRule('reveals_first_draw', yours),
            ...parts.map((p) => ({
              line: `Whenever you draw your first card each turn, ${p![2]}`,
              add: (a: AbilityNode) => {
                const filter = cards(p![1]!, new Binder({} as never));
                if (a.kind !== 'triggered' || !filter) return false;
                Object.assign(a.trigger, { filter, ...(m[1] !== 'each turn' ? { while: cond('your_turn', { value: true }) } : {}) });
                return undefined;
              },
            })),
          ];
    },
  ],
  // Haakon, Stromgald Scourge.
  [/^You may cast (?:this card|~) from your graveyard, but not from anywhere else\.$/, () => ['You may cast this card from your graveyard.', rule({ type: 'cast_restriction', zone: 'graveyard' })]],
  // Ebondeath, Dracolich.
  [/^(You may cast (?:this card|~) from your graveyard) if (an? .+ died this turn)\.$/, (m) => [`${m[1]} as long as ${m[2]}.`]],
  // The Blue Spirit: the first, as long as there was none.
  [
    /^You may cast the first (creature) spell you cast each turn as though it had flash\.$/,
    (m) => {
      const filter = { types: [cap(m[1]!)] };
      return [playerRule('flash', { filter, condition: amountIs({ kind: 'spells_cast_this_turn', filter, times: 1 }, 'le', 0) })];
    },
  ],
  // Dog Umbra (CR 702.89a).
  [
    /^As long as another player controls enchanted creature, it can't attack or block\. Otherwise, (?:this Aura|~) has umbra armor\.$/,
    () => {
      const theirs = cond('is', { of: { ref: 'attached' }, filter: { controller: 'not_you' } });
      return [
        rule({ type: 'continuous', affected: { ref: 'attached' }, rules: ['cant_attack', 'cant_block'], condition: theirs }),
        rule({ type: 'continuous', affected: SELF, keywords: [{ id: 'umbra_armor' }], condition: cond('not', { cond: theirs }) }),
      ];
    },
  ],
  // Interface Ace, Giant Ox; Tapestry Warden (CR 702.122, 702.171, 702.184).
  [
    /^(~|Each creature you control with toughness greater than its power) ((?:saddles Mounts and )?crews Vehicles|stations permanents) using its toughness rather than its power\.$/,
    (m) => {
      const affected = m[1] === '~' ? SELF : all({ controller: 'you', toughnessAbovePower: true, ...CREATURE } as ObjectFilter);
      const rules = [...(/saddles/.test(m[2]!) ? ['saddles_by_toughness'] : []), ...(/crews/.test(m[2]!) ? ['crews_by_toughness'] : []), ...(/stations/.test(m[2]!) ? ['stations_by_toughness'] : [])];
      return [rule({ type: 'continuous', affected, rules })];
    },
  ],
  // Averna, the Chaos Bloom (CR 702.85a).
  [/^As you cascade, you may put a land card from among the exiled cards onto the battlefield tapped\.$/, () => [playerRule('cascade_land')]],
  // Zinnia, Valley's Voice; Silverquill, the Disputant; Anhelo, the Painter; Raiding Schemes; Abaddon the Despoiler; The Twelfth Doctor.
  [
    /^(During your turn, )?(?:[Ee]ach (?:(.+?) )?spell you cast|(The first) (.+? )?spell you cast|(?:(.+?) )?[Ss]pells you cast)( [^"]+?)??( each turn)? (?:has|have|gains?) ([a-z][^"]*?)(?: as you cast them)?((?:, where X is [^"]+)?)\.$/,
    (m, _name, env) => {
      if (Boolean(m[3]) !== Boolean(m[7]) || !env) return null;
      const b = new Binder(env);
      const kind = (m[2] ?? m[4] ?? m[5] ?? '').trim();
      const where = m[6] ?? '';
      const from = / from (exile|your hand|your graveyard)$/.exec(where);
      const elsewhere = / from anywhere other than your hand$/.test(where);
      const like = where.replace(/ from (?:exile|your hand|your graveyard|anywhere other than your hand)(?= with |$)/, '').replace(/^ that's exactly three colors$/, '');
      const early = / from your hand with /.test(where);
      const filter = spellsLike(kind, like, b);
      if (!filter) return null;
      const x = m[9] ? parseCount(m[9].replace(/^, where X is /, ''), b) : null;
      if (m[9] && !x) return null;
      const spell = JSON.parse(JSON.stringify({ ...filter, ...(/exactly three colors/.test(where) ? { anyOf: THREE_COLORS.map((exactColors) => ({ exactColors })) } : {}), ...(elsewhere ? { notCastFromHand: true } : {}) }), (_k, v) => (v === 'X' && x ? x : v)) as ObjectFilter;
      const given = parseKeywordList(m[8]!, b, 'printed');
      if (given?.length !== 1 || !(given[0]!.abilities?.length || /^(?:convoke|improvise|delve)$/.test(given[0]!.id))) return null;
      const first = m[3] ? amountIs({ kind: 'spells_cast_this_turn', ...(kind ? { filter } : {}), ...(elsewhere ? { notFromHand: true } : {}) }, 'le', 0) : null;
      const yours = m[1] ? cond('your_turn', { value: true }) : null;
      const condition = first ?? yours;
      const zone = from || early ? { from: { exile: 'exile', 'your hand': 'hand', 'your graveyard': 'graveyard' }[from?.[1] ?? 'your hand'] } : {};
      return [rule({ type: 'spell_keyword', keyword: given[0]!.id, ...(given[0]!.abilities?.length ? { keywords: given } : {}), filter: spell, ...zone, ...(condition ? { condition } : {}) })];
    },
  ],
  // Cast Through Time (CR 702.88a); Lo and Li.
  [
    /^(.+?) spells you control have (rebound|lifelink)\.$/,
    (m, _name, env) => {
      const b = env && new Binder(env);
      const filter = b && cards(`${lower(m[1]!).replace(/ and /, ' or ')} card`, b);
      return filter && [rule({ type: 'continuous', affected: all({ ...filter, zone: 'stack', controller: 'you' } as ObjectFilter), keywords: [{ id: m[2]! }] })];
    },
  ],
  [/^(\w+ creatures you control) and (\w+ spells you control) (have lifelink)\.$/, (m) => [`${m[1]} ${m[3]}.`, `${m[2]} ${m[3]}.`]],
  // Homing Sliver.
  [/^(Each \w+ card) in each player's hand has (.+)\.$/, (m) => [{ line: `${m[1]} in your hand has ${m[2]}.`, add: (a) => { const f = a.kind === 'static' ? (a.effect as unknown as { affected?: { filter?: { owner?: string } } }).affected?.filter : null; if (!f) return false; delete f.owner; return undefined; } }]],
  // Desert Were-Worm.
  [/^(Whenever you attack with .+?) for the first time each turn, (.+)$/s, (m) => [{ line: `${m[1]}, ${m[2]}`, add: (a) => { if (a.kind !== 'triggered') return false; Object.assign(a, { oncePerTurn: true }); return undefined; } }]],
  // Linvala, Shield of Sea Gate.
  [/^(.+: )Choose ([a-z ]+) or ([a-z ]+)\. (Creatures you control) gain that ability until end of turn\.$/, (m) => [`${m[1]}${m[4]} gain your choice of ${m[2]} or ${m[3]} until end of turn.`]],
  // Necrogen Rotpriest.
  [/^(Whenever .+, that player gets) an additional (poison counter)\.$/, (m) => [`${m[1]} a ${m[2]}.`]],
  // Rendmaw, Creaking Nest: a card is played as a spell or as a land (CR 701.14a).
  [
    /^When ~ enters and whenever you play a card with two or more card types, (.+)$/s,
    (m) => [
      {
        line: `When ~ enters and whenever you play a land, ${m[1]}`,
        add: (a) => {
          const of = a.kind === 'triggered' ? (a.trigger as unknown as { of?: object[] }).of : null;
          if (of?.length !== 2) return false;
          const twoTypes = { while: amountIs({ kind: 'card_types', of: IT }, 'ge', 2) };
          of.splice(1, 1, { type: 'cast', who: 'you', filter: {}, ...twoTypes }, { type: 'land_played', who: 'you', ...twoTypes });
          return undefined;
        },
      },
    ],
  ],
];

/** The same thing said in the words other cards use. */
export const PLAYED_REWORDED: readonly (readonly [RegExp, string | ((...m: string[]) => string)])[] = [
  // Grolnok, the Omnivore.
  [/\b([Ee]xile (?:it|that card)) with an? (\w+) counter on it\./, '$1 and put a $2 counter on it.'],
  // Colfenor's Urn.
  [/, return those cards to the battlefield under their owner's control\./, ", return all cards exiled with ~ to the battlefield under their owner's control."],
  // Surge of Brilliance.
  [/\bfor each spell you've cast this turn from anywhere other than your hand\b/, "for each spell not cast from your hand you've cast this turn"],
];

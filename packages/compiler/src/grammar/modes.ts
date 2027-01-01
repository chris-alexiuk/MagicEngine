import { BERYL_BLOCKS } from './beryl.js';
import { CORAL_BLOCKS } from './coral.js';
import { HAZEL_BLOCKS } from './hazel.js';
import type { AbilityNode, ConditionNode, EffectNode, ModeChoice, Ref, TriggeredAbility } from '@mtg/schema';
import { Binder, type GrammarEnv } from './binder.js';
import { parseCondition } from './conditions.js';
import { parseProgram } from './lines.js';
import { aimed, apart, like, reflexive, said, stat, when } from './loose.js';
import { all, choose, each, filterOf, num } from './odd.js';
import { amountIs, cond, CREATURE, IT, node } from './rarer.js';
import { cap, CREATED, move, YOU, type Reader } from './whole.js';

/**
 * Bulleted choices (CR 700.2): the headers that say who chooses, how many, or what the bullets have in common, each rewritten as
 * "choose one —" and what is different about it; and the sentences that so far only bullets say.
 */

const ref = (x: object): Ref => x as unknown as Ref;
const last = (b: Binder): Ref => ({ ref: 'target', index: b.targets.length - 1 });
const X2 = { kind: 'x', times: 2 };
/** "Target permanent or suspended card" (CR 702.62b), perhaps only one with a time counter. */
const PERMANENT_OR_SUSPENDED = (more: object = {}) => like({ anyOf: [{ zone: 'battlefield', ...more }, { zone: 'exile', suspended: true }] });
const player = (b: Binder, word: string): Ref => aimed(b, { what: 'player', ...(word === 'opponent' ? { player: 'opponent' } : {}), text: `target ${word}` });

export const MODES: Reader[] = [
  // Verdant Command.
  [/^Counter target loyalty ability(?: of a planeswalker)?\.$/, (_m, b) => [node('counter', { what: aimed(b, { what: 'ability', abilities: ['loyalty'], text: 'target loyalty ability of a planeswalker' }) })]],
  // Getaway Glamer: ties don't save it.
  [
    /^Destroy target creature if no other creature has greater power\.$/,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      return [when(amountIs(stat(it, 'power'), 'ge', { kind: 'greatest', stat: 'power', filter: CREATURE } as never), [node('destroy', { what: it })])];
    },
  ],
  // Szat's Will: as Shadowgrange Archfiend says it.
  [/^Each opponent sacrifices a creature they control with the greatest power\.$/, (_m, b) => said('Each opponent sacrifices a creature with the greatest power among creatures they control', b)],
  // Erebos's Intervention.
  [/^Exile up to twice X target cards from graveyards\.$/, (_m, b) => [move(aimed(b, { what: 'object', filter: { zone: 'graveyard' }, countAmount: X2, upTo: true, text: 'up to twice X target cards from graveyards' }), 'exile')]],
  // Thassa's Intervention.
  [
    /^Counter target spell unless its controller pays twice \{X\}\.$/,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: { zone: 'stack' }, text: 'target spell' });
      return [node('unless_pays', { payer: { ref: 'controller_of', of: it }, cost: '', costX: X2, effects: [node('counter', { what: it })] })];
    },
  ],
  // Unbury, Raise the Draugr, Return from Extinction.
  [
    /^Return two target creature cards that share a creature type from your graveyard to your hand\.$/,
    (_m, b) => [move(aimed(b, { what: 'object', filter: { ...CREATURE, zone: 'graveyard', owner: 'you' }, count: 2, shareCreatureType: true, text: 'two target creature cards that share a creature type from your graveyard' }), 'hand')],
  ],
  // You Look Upon the Tarrasque: only their creatures have to.
  [
    /^(Target creature gets .+ until end of turn)\. All creatures your opponents control able to block that creature this turn do so\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      return first && [...first, node('modify', { what: last(b), combat: { mustBeBlocked: 'all', mustBeBlockedBy: { ...CREATURE, controller: 'opponent' } }, until: 'eot' })];
    },
  ],
  // Vannifar, Evolved Enigma.
  [
    /^Cloak a card from your hand\.$/,
    () => [choose(all({ zone: 'hand', owner: 'you' }), { amount: 1, mark: true }), node('manifest', { what: CREATED, cloak: true })],
  ],
  // What Must Be Done.
  [
    /^Return target historic permanent card from your graveyard to the battlefield\. It enters with (\w+) additional \+1\/\+1 counters on it if it's a creature\.$/,
    (m, b) => {
      const back = said('Return target historic permanent card from your graveyard to the battlefield', b);
      const n = num(m[1]!);
      return back?.length === 1 && n ? [{ ...back[0]!, counters: { '+1/+1': n }, countersIfCreature: true }] : null;
    },
  ],
  // Choreographed Sparks: the copy is a creature spell, then a token (CR 707.10f).
  [
    /^Copy target creature spell you control\. The copy gains haste and (QUOTED_\d+)\.$/,
    (m, b) => {
      const it = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'you', zone: 'stack' }, text: 'target creature spell you control' });
      const c = b.clone();
      const gains = said(`Target creature gains haste and ${m[1]} until end of turn`, c);
      const given = gains?.[0]?.keywords;
      return given ? [node('copy_spell', { what: it }), node('modify', { what: ref({ ref: 'spell_copies' }), until: 'game', keywords: given })] : null;
    },
  ],
  // Rankle and Torbran.
  [
    /^If a source would deal damage to a player or battle this turn, it deals that much damage plus (\d+) instead\.$/,
    (m) => [
      node('standing_rule', {
        until: 'eot',
        abilities: [{ kind: 'static', text: m[0]!, effect: { type: 'replace_quantity', event: 'damage', op: 'plus', n: Number(m[1]), damage: { players: 'each', objects: { types: ['Battle'] } } } }],
      }),
    ],
  ],
  // Dimir Charm.
  [
    /^Look at the top (\w+) cards of target (player|opponent)'s library\. Put one back and the rest into that player's graveyard\.$/,
    (m, b) => [node('dig', { amount: num(m[1]!), take: 1, to: 'top', rest: 'graveyard', who: player(b, m[2]!), chooser: 'you' })],
  ],
  // Fury Charm, Timecrafting, Shivan Sand-Mage, Timebender.
  [
    /^Remove (\w+) time counters from target permanent or suspended card\.$/,
    (m, b) => [node('remove_counters', { what: aimed(b, { what: 'object', filter: PERMANENT_OR_SUSPENDED(), text: 'target permanent or suspended card' }), counter: 'time', amount: num(m[1]!) ?? 'X' })],
  ],
  [
    /^Put (\w+) time counters on target permanent with a time counter on it or suspended card\.$/,
    (m, b) => [
      node('add_counters', { what: aimed(b, { what: 'object', filter: PERMANENT_OR_SUSPENDED({ counter: 'time' }), text: 'target permanent with a time counter on it or suspended card' }), counter: 'time', amount: num(m[1]!) ?? 'X' }),
    ],
  ],
  // Dust of Moments.
  [
    /^(Remove|Put) (\w+) time counters (?:from|on) each permanent(?: with a time counter on it)? and each suspended card\.$/,
    (m) => {
      const what = ref({ ref: 'together', of: [all({ counter: 'time' }), all(like({ zone: 'exile', suspended: true }))] });
      return [node(m[1] === 'Put' ? 'add_counters' : 'remove_counters', { what, counter: 'time', amount: num(m[2]!) })];
    },
  ],
  // Mishra's Command.
  [
    /^Choose target player\. They may discard up to X cards\. Then they draw a card for each card discarded this way\.$/,
    (_m, b) => [node('wheel', { who: player(b, 'player'), mode: 'up_to', upTo: 'X' })],
  ],
  // Sunder the Gateway.
  [
    /^Incubate (\d+), then transform an Incubator token you control\.$/,
    (m) => [node('incubate', { amount: Number(m[1]) }), choose(all({ controller: 'you', token: true, subtypes: ['Incubator'] }), { amount: 1, then: [node('transform', { what: CREATED })] })],
  ],
  // Grub's Command.
  [
    /^Target (player|opponent) mills (\w+) cards, then puts each (\w+) card milled this way into their hand\.$/,
    (m, b) => [node('mill', { amount: num(m[2]!), who: player(b, m[1]!) }), move(all(like({ those: { ref: 'milled_this_way' }, zone: 'graveyard', subtypes: [m[3]!] })), 'hand')],
  ],
  // Plunge into Darkness.
  [
    /^Pay any amount of life, then look at that many cards from the top of your library\. Put one of those cards into your hand and exile the rest\.$/,
    () => [node('may_pay', { cost: '', lifeX: true, effects: [node('dig', { amount: 'X', take: 1, to: 'hand', rest: 'exile' })] })],
  ],
  // Rise of the Deathbringer.
  [
    /^(Draw cards equal to .+)\. You lose life equal to the number of cards drawn this way\.$/,
    (m, b) => {
      const draws = said(m[1]!, b);
      return draws && [...draws, node('lose_life', { amount: { kind: 'drawn_this_way' }, who: YOU })];
    },
  ],
  // Survivor's Med Kit.
  [/^Target player loses all rad counters\. Sacrifice ~\.$/, (_m, b) => [node('player_counters_lost', { who: player(b, 'player'), counter: 'rad' }), node('sacrifice', { what: { ref: 'self' } })]],
  // Leeches.
  [
    /^Target player loses all (poison) counters\. ~ deals that much damage to that player\.$/,
    (m, b) => {
      const who = player(b, 'player');
      return [node('player_counters_lost', { who, counter: m[1] }), node('deal_damage', { amount: { kind: 'counters_removed' }, to: who })];
    },
  ],
  // Mister Hyde, Monster Within.
  [
    /^Remove a counter from a creature you control\. If you do, (.+)\.$/,
    (m, b) => {
      const then = said(m[1]!, b);
      return then && [node('may_do', { mandatory: true, effects: [choose(all({ ...CREATURE, controller: 'you', counter: 'any' }), { amount: 1, then: [node('remove_counters', { what: CREATED, amount: 1 })] })], then })];
    },
  ],
  // Auditore Ambush.
  [
    /^Target player searches their library and\/or graveyard for a card named (.+), reveals it, and puts it into their hand\. If they search their library this way, they shuffle\.$/,
    (m, b) => [node('search', { filter: { zone: 'library', owner: 'you', name: m[1]! }, amount: 1, to: 'hand', reveal: true, zones: ['library', 'graveyard'], who: player(b, 'player') })],
  ],
  // Sentinel of Lost Lore.
  [
    /^Put target card you don't own in exile that has an Adventure on the bottom of its owner's library\.$/,
    (_m, b) => [move(aimed(b, { what: 'object', filter: { zone: 'exile', owner: 'opponent', hasAdventure: true }, text: 'target card you don’t own in exile that has an Adventure' }), 'library', { position: 'bottom' })],
  ],
  // Blade of the Swarm.
  [
    /^Put target exiled card with warp on the bottom of its owner's library\.$/,
    (_m, b) => [move(aimed(b, { what: 'object', filter: { zone: 'exile', keywords: ['warp'] }, text: 'target exiled card with warp' }), 'library', { position: 'bottom' })],
  ],
  // Ravager Wurm.
  [
    /^Destroy target land with an activated ability that isn't a mana ability\.$/,
    (_m, b) => [node('destroy', { what: aimed(b, { what: 'object', filter: { types: ['Land'], activatedAbility: 'nonmana' }, text: 'target land with an activated ability that isn’t a mana ability' }) })],
  ],
  // Tetsuo, Imperial Champion.
  [
    /^~ deals damage equal to the greatest mana value among Equipment attached to it to any target\.$/,
    (_m, b) => [node('deal_damage', { amount: { kind: 'greatest', stat: 'mana_value', filter: { subtypes: ['Equipment'], attachedTo: 'self' } }, to: aimed(b, { what: 'any', text: 'any target' }) })],
  ],
  // Compel Brutality.
  [
    /^Target planeswalker you control deals damage equal to its loyalty to target creature or planeswalker an opponent controls\.$/,
    (_m, b) => {
      const from = aimed(b, { what: 'object', filter: { types: ['Planeswalker'], controller: 'you' }, text: 'target planeswalker you control' });
      const to = aimed(b, { what: 'object', filter: { types: ['Creature', 'Planeswalker'], controller: 'opponent' }, text: 'target creature or planeswalker an opponent controls' });
      return [node('deal_damage', { amount: { kind: 'counters', of: from, counter: 'loyalty' }, to, from })];
    },
  ],
  // Obscura Confluence, Mikey & Mona, Donnie & April: which one is theirs to say.
  [
    /^((?:[Aa]nother )?[Tt]arget (player|opponent)) returns an? (.+?) cards? from their graveyard to their hand\.$/,
    (m, b) => {
      const who = aimed(b, { what: 'player', ...(m[2] === 'opponent' ? { player: 'opponent' } : {}), text: m[1]!.toLowerCase() });
      const kinds = m[3]!.split(/,? or |, /).map((w) => cap(w.replace(/^an? /, '')));
      if (!kinds.every((k) => ['Artifact', 'Creature', 'Enchantment', 'Instant', 'Land', 'Planeswalker', 'Sorcery'].includes(k))) return null;
      return [choose(all({ zone: 'graveyard', ownedBy: who, types: kinds }), { amount: 1, chooser: who, then: [move(CREATED, 'hand')] })];
    },
  ],
  // Confront the Past.
  [
    /^Remove twice X loyalty counters from target planeswalker an opponent controls\.$/,
    (_m, b) => [node('remove_counters', { what: aimed(b, { what: 'object', filter: { types: ['Planeswalker'], controller: 'opponent' }, text: 'target planeswalker an opponent controls' }), counter: 'loyalty', amount: X2 })],
  ],
  // Pestilent Haze.
  [/^Remove (\w+) loyalty counters? from each planeswalker\.$/, (m) => [node('remove_counters', { what: all({ types: ['Planeswalker'] }), counter: 'loyalty', amount: num(m[1]!) })]],
  // Deadly Complication.
  [
    /^(Put .+ on target suspected creature you control)\. You may have it become no longer suspected\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      return first && [...first, node('may', { effects: [node('suspect', { what: last(b), off: true })] })];
    },
  ],
  // Season of Gathering.
  [
    /^Choose artifact or enchantment\. Destroy all permanents of the chosen type\.$/,
    () => [node('choose_one', { labels: ['Artifact', 'Enchantment'], options: ['Artifact', 'Enchantment'].map((t) => [node('destroy', { what: all({ types: [t] }) })]) })],
  ],
  // You Find Some Prisoners.
  [
    /^Exile the top (\w+) cards of target opponent's library\. Choose one of them\. Until the end of your next turn, you may play that card, and you may spend mana as though it were mana of any color to cast it\.$/,
    (m, b) => [
      node('exile_top', { amount: num(m[1]!), who: player(b, 'opponent') }),
      choose(CREATED, { amount: 1, then: [node('grant_play', { what: CREATED, mode: 'play', until: 'next_turn', anyColor: true })] }),
    ],
  ],
  // Cloud's Limit Break.
  [/^Destroy any number of target tapped creatures with different controllers\.$/, (_m, b) => said('Destroy any number of target tapped creatures controlled by different players', b)],
  // Aerith Rescue Mission.
  [
    /^(Tap (?:up to )?\w+ target creatures)\. Put a stun counter on one of them\.$/,
    (m, b) => {
      const first = said(m[1]!, b);
      return first && [...first, choose(last(b), { amount: 1, then: [node('add_counters', { what: CREATED, counter: 'stun', amount: 1 })] })];
    },
  ],
  // Rules of Acquisition: whoever controlled it until then.
  [
    /^(Gain control of target .+ an opponent controls)\. That opponent draws (\w+) cards?\.$/,
    (m, b) => {
      const gain = said(m[1]!, b);
      const n = num(m[2]!);
      return gain && n ? [node('for_each', { players: { ref: 'controller_of', of: last(b) }, effects: [...gain, node('draw', { amount: n, who: { ref: 'each_player' } })] })] : null;
    },
  ],
  // Brilliance Unleashed.
  [
    /^Choose target artifact card in your graveyard\. Return it to the battlefield if it's an artifact creature card\. Otherwise, return it to the battlefield and it's an? (\d+)\/(\d+) (\w+) artifact creature with (\w+)\.$/,
    (m, b) => {
      const it = aimed(b, { what: 'object', filter: { zone: 'graveyard', owner: 'you', types: ['Artifact'] }, text: 'target artifact card in your graveyard' });
      const back = move(it, 'battlefield');
      const is = node('modify', { what: { ref: 'moved_onto' }, types: ['Artifact', 'Creature'], subtypes: [], creatureTypes: [m[3]!], setPower: Number(m[1]), setToughness: Number(m[2]), keywords: [{ id: m[4]! }], retainTypes: true, until: 'game' });
      return [when(cond('is', { of: it, filter: { ...CREATURE, zone: 'graveyard' } }), [back], [back, is])];
    },
  ],
  // Splatter Technique.
  [
    /^~ deals (\d+|X) damage to each creature and planeswalker\.$/,
    (m) => [node('deal_damage', { amount: m[1] === 'X' ? 'X' : Number(m[1]), to: all({ types: ['Creature', 'Planeswalker'] }) })],
  ],
  // Triskaidekaphobia: all of them at once (CR 104.3e).
  [
    /^Each player with exactly (\d+) life loses the game, then (each player (?:gains|loses) \d+ life)\.$/,
    (m, b) => {
      const then = said(cap(m[2]!), b);
      return then && [node('game_result', { who: each('each', { lifeIs: Number(m[1]) }), result: 'lose' }), ...then];
    },
  ],
  // Thermal Flux.
  [
    /^Target (nonsnow permanent becomes|snow permanent isn't) snow until end of turn\.$/,
    (m, b) => {
      const on = m[1]!.startsWith('non');
      const it = aimed(b, { what: 'object', filter: on ? { notSupertypes: ['Snow'] } : { supertypes: ['Snow'] }, text: `target ${on ? 'nonsnow' : 'snow'} permanent` });
      return [node('modify', { what: it, ...(on ? { types: [], subtypes: [], supertypes: ['Snow'], retainTypes: true } : { loseTypes: ['Snow'] }), until: 'eot' })];
    },
  ],
  // Cemetery Desecrator: "remove X counters", of any kinds.
  [/^Remove X counters from target permanent\.$/, (_m, b) => [node('remove_counters', { what: aimed(b, { what: 'object', filter: {}, text: 'target permanent' }), amount: 'X' })]],
  // Orcus, Prince of Undeath: X is what was paid as it was cast (CR 107.3m).
  [
    /^Return up to X target creature cards with total mana value X or less from your graveyard to the battlefield\. They gain haste until end of turn\.$/,
    (_m, b) => [
      move(aimed(b, { what: 'object', filter: { ...CREATURE, zone: 'graveyard', owner: 'you' }, countAmount: { kind: 'x' }, upTo: true, maxTotalMV: 'X', text: 'up to X target creature cards with total mana value X or less from your graveyard' }), 'battlefield'),
      node('modify', { what: { ref: 'moved_onto' }, keywords: [{ id: 'haste' }], until: 'eot' }),
    ],
  ],
  // Sol'Kanar the Tainted; Zuko, Conflicted.
  [
    /^Exile ~, then return (?:it|him|her) to the battlefield under an opponent's control\.$/,
    () => [node('choose_opponent'), move({ ref: 'self' }, 'exile'), move(ref({ ref: 'moved_onto' }), 'battlefield', { under: { ref: 'chosen_opponent' } })],
  ],
  // Shadrix Silverquill.
  [
    /^Target (player|opponent) puts an? (\S+) counter on each creature they control\.$/,
    (m, b) => {
      const who = player(b, m[1]!);
      return [node('add_counters', { what: all({ ...CREATURE, controlledBy: who }), counter: m[2]!, amount: 1 })];
    },
  ],
  // Mikey & Mona, Mutant Sitters.
  [
    /^Target (player|opponent) chooses a creature they control and puts (\w+) (\S+) counters? on it\.$/,
    (m, b) => {
      const who = player(b, m[1]!);
      return [choose(all({ ...CREATURE, controlledBy: who }), { amount: 1, chooser: who, then: [node('add_counters', { what: CREATED, counter: m[3]!, amount: num(m[2]!) })] })];
    },
  ],
  // Casey & Raph, Hotheads.
  [
    /^Target player exiles the top card of their library\. Until that player's next end step, they may play that card without paying its mana cost\.$/,
    (_m, b) => {
      const who = player(b, 'player');
      return [node('exile_top', { amount: 1, who }), node('grant_play', { what: ref({ ref: 'moved_onto' }), who, mode: 'play', until: 'next_end_step', free: true })];
    },
  ],
  // SOLDIER Military Program: chosen as it resolves, not targets.
  [
    /^Put an? (\S+) counter on each of up to (\w+) (?!target )(.+ you control)\.$/,
    (m, b) => {
      const filter = filterOf(m[3]!, b);
      return filter && [choose(all(filter), { amount: num(m[2]!), optional: true, then: [node('add_counters', { what: CREATED, counter: m[1]!, amount: 1 })] })];
    },
  ],
  // Phenomenon Investigators.
  [
    /^You may return an? (.+ you (?:own|control)) to (?:your|its owner's) hand\. If you do, (.+)\.$/,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      const then = said(m[2]!, b);
      return filter && then && [node('may_do', { effects: [choose(all(filter), { amount: 1, then: [move(CREATED, 'hand')] })], then })];
    },
  ],
  // Suncleanser.
  [
    /^Remove all counters from target creature\. It can't have counters put on it for as long as ~ remains on the battlefield\.$/,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      return [node('remove_counters', { what: it, amount: 'all' }), node('modify', { what: it, rules: ['no_counters'], until: 'source_present' })];
    },
  ],
  [
    /^Target opponent loses all counters\. That player can't get counters for as long as ~ remains on the battlefield\.$/,
    (_m, b) => {
      const who = player(b, 'opponent');
      return [node('player_counters_lost', { who }), node('player_effect', { who, rule: 'no_counters', until: 'source_present' })];
    },
  ],
  // Immard, the Stormcleaver.
  [
    /^Put an? (\w+) counter on (~|it) or remove one from it\. When you remove a counter this way, (.+)\.$/,
    (m, b) => {
      const what: Ref | null = m[2] === '~' ? { ref: 'self' } : b.it;
      const then = apart(m[3]!, b);
      if (!then || !what) return null;
      const off = node('may_do', { mandatory: true, effects: [node('remove_counters', { what, counter: m[1]!, amount: 1 })], then: [reflexive(`When you remove a counter this way, ${m[3]}.`, then.effects, then.targets)] });
      return [node('choose_one', { labels: ['Put one on it', 'Remove one from it'], options: [[node('add_counters', { what, counter: m[1]!, amount: 1 })], [off]] })];
    },
  ],
  // Cemetery Desecrator: "another", as it may be there itself.
  [
    /^Exile another card from a graveyard\. When you do, (.+)\.$/,
    (m, b) => {
      const then = apart(m[1]!, b);
      const from = all({ zone: 'graveyard', other: true });
      return then && [node('may_do', { mandatory: true, effects: [choose(from, { amount: 1, then: [move(CREATED, 'exile')] })], then: [reflexive(`When you do, ${m[1]}.`, then.effects, then.targets)] })];
    },
  ],
  // The Fantastic Four: more than one of them.
  [/^~ deal (\d+ damage .+)$/, (m, b) => said(`~ deals ${m[1]}`, b)],
  // Glorfindel, Dauntless Rescuer.
  [/^~ must be blocked this turn if able\.$/, () => [node('modify', { what: { ref: 'self' }, combat: { mustBeBlocked: true }, until: 'eot' })]],
  [/^~ can't be blocked by more than one creature each combat this turn\.$/, () => [node('modify', { what: { ref: 'self' }, combat: { maxBlockers: 1 }, until: 'eot' })]],
];

/** What a rewritten block is read as, and what is to be done to the ability it becomes. */
export interface Block {
  text: string;
  add?: (a: AbilityNode) => void | false;
}
export type BlockWords = readonly [RegExp, (m: RegExpExecArray, bullets: string[], env: GrammarEnv) => Block | Block[] | null];

/** The modes of what was read, wherever they are: a trigger's own, or those of "when you do". */
const change = (more: (m: ModeChoice & Record<string, unknown>) => object | false) => (a: AbilityNode): void | false => {
  const modes = (a as { modes?: ModeChoice & Record<string, unknown> }).modes;
  const to = modes && more(modes);
  return to ? void Object.assign(modes, to) : false;
};
const block = (header: string, bullets: string[], add?: Block['add']): Block => ({ text: [header, ...bullets].join('\n'), ...(add ? { add } : {}) });
const HOW_MANY = '(one|two|three|one or both|one or more|up to one|up to two|any number)';
/** What "it" and "that creature" are in the bullets of "when you do" is what the trigger was about. */
const program = (howMany: string, bullets: string[], env: GrammarEnv) => {
  const b = new Binder(env);
  b.it = IT;
  b.xAllowed = true;
  return parseProgram([`Choose ${howMany} —`, ...bullets].join('\n'), b);
};
/** The one ability of "when you do" in this, wherever it is. */
const whenYouDo = (n: unknown): TriggeredAbility[] =>
  Array.isArray(n)
    ? n.flatMap(whenYouDo)
    : n && typeof n === 'object'
      ? (n as EffectNode).type === 'reflexive'
        ? ((n as EffectNode).abilities as TriggeredAbility[])
        : Object.values(n).flatMap(whenYouDo)
      : [];
/** "3/1 Human Warrior with trample and haste." of a list of characteristics. */
const withCharacteristics = (bullets: string[], make: (pt: string, colors: string, type: string, rest: string) => string): string[] | null => {
  const rows = bullets.map((l) => /^• (\d+\/\d+) (?:((?:white|blue|black|red|green)(?: and (?:white|blue|black|red|green))?) )?([A-Z][\w ]*?)( with .+)?$/.exec(l.replace(/(?<!")\.$/, '')));
  return rows.every(Boolean) ? rows.map((r) => `• ${make(r![1]!, r![2] ?? '', r![3]!, r![4] ?? '')}${/"$/.test(r![4] ?? '') ? '' : '.'}`) : null;
};

export const BLOCKS: BlockWords[] = [
  // Balloon Stand (CR 702.159a).
  [
    /^Visit — Choose one\.$/,
    (_m, rows) => block('When ~ enters, choose one —', rows, (a) => void Object.assign(a, { trigger: { type: 'did', what: 'visited', subject: { ref: 'self' } } })),
  ],
  // "Name Sticker" Goblin.
  [
    /^When (?:this creature|~) enters from anywhere other than a graveyard or exile, if it's on the battlefield and you control 9 or fewer creatures named (?:~|"?(?:QUOTED_\d+|Name Sticker)"? Goblin), roll a 20-sided die\.$/,
    (_m, rows) =>
      block('When ~ enters, if you control 9 or fewer creatures named ~, roll a d20.', rows, (a) => {
        const { trigger, condition } = a as unknown as { trigger: object; condition: object };
        const there = { type: 'is', of: { ref: 'self' }, filter: { zone: 'battlefield' } };
        Object.assign(a, { trigger: { ...trigger, notFrom: ['graveyard', 'exile'] }, condition: { type: 'and', all: [there, condition] } });
      }),
  ],
  // Iron Mastiff (CR 706.6).
  [
    /^(Whenever ~ attacks, roll a d20) for each player being attacked and ignore all but the highest roll\.$/,
    (m, rows) => ({
      text: [`${m[1]}.`, ...rows].join('\n'),
      add: (a) => {
        const roll = (a as { effects?: EffectNode[] }).effects?.[0];
        return roll?.type === 'roll_die' ? void Object.assign(roll, { count: { kind: 'players', who: 'each', attackedNow: true }, greatest: 'all' }) : false;
      },
    }),
  ],
  // Druid of the Emerald Grove: what was found waits for the roll.
  [
    /^When ~ enters, search your library for up to two basic land cards and reveal them, then roll a d20\.$/,
    (_m, rows) => {
      const said = ['0—9 | Put those cards into your hand, then shuffle.', '10—19 | Put one of those cards onto the battlefield tapped and the other into your hand, then shuffle.', '20+ | Put those cards onto the battlefield tapped, then shuffle.'];
      if (rows.length !== 3 || rows.some((r, i) => r !== said[i])) return null;
      const done = node('shuffle', { who: YOU });
      const both = { ref: 'picked' } as Ref;
      const rest = ref({ ref: 'among', of: both, filter: { otherThan: CREATED } });
      const table = [
        { min: -999, max: 9, effects: [move(CREATED, 'hand'), done] },
        { min: 10, max: 19, effects: [choose(CREATED, { amount: { kind: 'count_of', of: CREATED }, mark: true }), choose(both, { amount: 1 }), move(CREATED, 'battlefield', { tapped: true }), move(rest, 'hand'), done] },
        { min: 20, max: 999, effects: [move(CREATED, 'battlefield', { tapped: true }), done] },
      ];
      const find = node('search', { filter: { zone: 'library', owner: 'you', types: ['Land'], supertypes: ['Basic'] }, amount: 2, upTo: true, reveal: true, to: 'library', then: [node('roll_die', { sides: 20, table })] });
      return { text: 'When ~ enters, draw a card.', add: (a) => void Object.assign(a, { effects: [find] }) };
    },
  ],
  // Delina, Wild Mage: one, and again as long as the roll is high enough and you like.
  [
    /^Whenever ~ attacks, choose target creature you control, then roll a d20\.$/,
    (_m, rows) => {
      const made = /^1—(\d+) \| (Create a tapped and attacking token that's a copy of) that creature(, except .+)$/.exec(rows[0] ?? '');
      if (!made || rows.length !== 2 || !/^\d+—20 \| Create one of those tokens\. You may roll again\.$/.test(rows[1]!)) return null;
      return {
        text: `Whenever ~ attacks, ${made[2]!.replace('Create', 'create')} target creature you control${made[3]}`,
        add: (a) => {
          const t = a as { effects?: EffectNode[] };
          if (t.effects?.length !== 1 || t.effects[0]!.type !== 'create_token') return false;
          const low = cond('amount', { amount: { kind: 'die_result' }, op: 'le', n: Number(made[1]) });
          t.effects = [node('repeat_may', { effects: [node('roll_die', { sides: 20 }), t.effects[0]!, node('if', { cond: low, effects: [node('stop_process', {})] })] })];
        },
      };
    },
  ],
  // The Deck of Many Things: its first row is in the line itself.
  [
    /^(\{\d\}, \{T\}: )Roll a d20 and subtract the number of cards in your hand\. If the result is 0 or less, discard your hand\.$/,
    (m, rows) => ({
      text: [`${m[1]}Roll a d20.`, '0 | Discard your hand.', ...rows].join('\n'),
      add: (a) => {
        const roll = (a as { effects?: EffectNode[] }).effects?.[0] as (EffectNode & { table?: { min: number }[] }) | undefined;
        if (roll?.type !== 'roll_die' || roll.table?.length !== 4) return false;
        roll.table[0]!.min = -999;
        return void Object.assign(roll, { plus: { kind: 'cards', zone: 'hand', who: 'you', times: -1 } });
      },
    }),
  ],
  // Wand of Wonder: "1—9 | X is one."
  [
    /^(\{\d\}, \{T\}: Roll a d20\.) ([^"]*\bX\b[^"]*)$/,
    (m, rows) => {
      const read = rows.map((r) => /^([\d—]+) \| X is (\w+)\.$/.exec(r));
      return read.length && read.every(Boolean) ? { text: [m[1]!, ...read.map((r) => `${r![1]} | ${m[2]!.replace(/\bX\b/, r![2]!)}`)].join('\n'), add: () => undefined } : null;
    },
  ],
  // Wizard's Spellbook: the timing goes with the ability, not with the roll.
  [
    /^(.+ Roll a d20\.) Activate only as a sorcery\.$/,
    (m, rows) => ({ text: [m[1]!, ...rows].join('\n'), add: (a) => (a.kind === 'activated' ? void Object.assign(a, { timing: 'sorcery' }) : false) }),
  ],
  // Loathsome Troll.
  [
    /^(.+ Roll a d20\.) Activate only if (?:this card|~) is in your graveyard\.$/,
    (m, rows) => ({ text: [m[1]!, ...rows].join('\n'), add: (a) => (a.kind === 'activated' ? void Object.assign(a, { zone: 'graveyard' }) : false) }),
  ],
  // Call Damage Control.
  [
    /^Choose up to (\w+)\. Return those cards from your graveyard to your hand\.$/,
    (m, bullets) =>
      bullets.every((x) => /^• Target \w+ card\.$/.test(x))
        ? { text: [`Choose up to ${m[1]} —`, ...bullets.map((x) => x.replace(/^• Target (\w+ card)\.$/, '• Return target $1 from your graveyard to your hand.'))].join('\n') }
        : null,
  ],
  // Orzhov Pontiff: two abilities, the second in exile (CR 702.55c).
  [/^When ~ enters or the creature it haunts dies, (choose .+)$/, (m, bullets) => [block(`When ~ enters, ${m[1]}`, bullets), block(`When the creature this card haunts dies, ${m[1]}`, bullets)]],
  // The Fantastic Four.
  [
    /^When ~ enters? and whenever you cast a spell with power, toughness, or mana value (\d+), (choose .+)$/,
    (m, bullets) => {
      const n = { op: 'eq', n: Number(m[1]) };
      return block(`Whenever you cast a noncreature spell, ${m[2]}`, bullets, (a) =>
        a.kind === 'triggered'
          ? void Object.assign(a, { trigger: { type: 'either', of: [{ type: 'enters', subject: { ref: 'self' } }, { type: 'cast', who: 'you', filter: { anyOf: [{ power: n }, { toughness: n }, { manaValue: n }] } }] } })
          : false,
      );
    },
  ],
  // Cult of Skaro, Umaro, Summon: Magus Sisters; Typhoid Mary ("If you discarded a card this turn, you choose one instead").
  [
    /^(.+(?:, | — ))choose one at random(?: —|\. If (.+), you choose one instead\.)$/i,
    (m, bullets, env) => {
      const asked = m[2] ? parseCondition(m[2], new Binder(env)) : null;
      if (m[2] && !asked) return null;
      return block(`${m[1]}${/ — $/.test(m[1]!) ? 'C' : 'c'}hoose one —`, bullets, change(() => ({ random: asked ? cond('not', { cond: asked }) : true })));
    },
  ],
  // Outlaws' Merriment; Genku, Future Shaper.
  [
    /^(.+, )choose one (at random|that hasn't been chosen this turn)\. Create an? (?:((?:white|blue|black|red|green)(?: and (?:white|blue|black|red|green))?) )?creature token with those characteristics\.$/,
    (m, bullets) => {
      const made = withCharacteristics(bullets, (pt, colors, type, rest) => `Create a ${pt} ${colors || m[3]} ${type} creature token${rest}`);
      const random = m[2] === 'at random';
      return made && block(`${m[1]}choose one ${random ? '' : `${m[2]} `}—`, made, random ? change(() => ({ random: true })) : undefined);
    },
  ],
  // Wild Shape.
  [
    /^Choose one\. Until end of turn, (target creature you control) has that base power and toughness, becomes that creature type, and gains that ability\.$/,
    (m, bullets) => {
      const made = withCharacteristics(bullets, (pt, _c, type, rest) => `Until end of turn, ${m[1]} has base power and toughness ${pt}, becomes ${/^[AEIOU]/.test(type) ? 'an' : 'a'} ${type}, and gains ${rest.replace(/^ with /, '')}`);
      return made && block('Choose one —', made);
    },
  ],
  // Shadrix Silverquill, Balor, Vindictive Lich, and four pairs of Turtles (CR 700.2d): a target of each mode, all different.
  [
    new RegExp(`^(.+, )(you may )?choose ${HOW_MANY}\\. Each mode must target a different player\\.$`),
    (m, bullets) => {
      // ("Another target": the one that can't be one chosen before.)
      const others = (modes: ModeChoice): boolean =>
        modes.options.every((o) => {
          const [first] = o.targets ?? [];
          if (first?.what !== 'player' || o.manual) return false;
          return Boolean(Object.assign(first, { text: `another ${first.text}` }));
        });
      return block(`${m[1]}choose ${m[3]} —`, bullets, change((modes) => (others(modes) ? { ...(m[2] ? { may: true } : {}) } : false)));
    },
  ],
  // Bumi, Riku of Many Paths, The Ruinous Wrecking Crew: no more than there are.
  [
    /^(.+, )choose up to X(?:, where X is (.+))? —$/,
    (m, bullets, env) => {
      const b = new Binder(env);
      const n = m[2] ? (b.clone(), said(`Draw X cards, where X is ${m[2]}`, b)?.[0]?.amount) : { kind: 'x' };
      return n === undefined || n === null ? null : block(`${m[1]}choose any number —`, bullets, change(() => ({ upTo: n })));
    },
  ],
  // Tranquil Frillback, Hawkeye: "you may pay {G} up to three times. When you do, choose up to that many —".
  [
    /^(.+, )you may pay (\{[^ ]+\}) up to three times\. When you (?:do|pay this cost one or more times), choose up to that many —$/,
    (m, bullets, env) => {
      const modes = program('any number', bullets, env);
      if (!modes?.modes || modes.modes.options.some((o) => o.manual)) return null;
      const when = { kind: 'triggered', text: ['When you do, choose up to that many —', ...bullets].join('\n'), trigger: { type: 'reflexive' }, ...modes, modes: { ...modes.modes, upTo: { kind: 'x' } } };
      return block(`${m[1]}draw a card.`, [], (a) => (a.kind === 'triggered' ? void Object.assign(a, { effects: [node('may_pay', { cost: m[2], times: 'X', maxX: 3, effects: [node('reflexive', { abilities: [when], amount: 'X' })] })] }) : false));
    },
  ],
  // Caesar, Hylda, Gorbag, Voltstorm Angel, Cemetery Desecrator, Immard: "When you do, choose one —".
  [
    new RegExp(`^(.+\\. )When you (do|remove a counter this way), choose ${HOW_MANY} —$`),
    (m, bullets, env) => {
      // (Cemetery Desecrator: the card this exiled, not one before it.)
      const EXILED = ', where X is the mana value of the exiled card';
      const exiled = bullets.every((l) => l.includes(EXILED));
      const modes = program(m[3]!, exiled ? bullets.map((l) => l.replace(EXILED, '')) : bullets, env);
      if (!modes?.modes || modes.modes.options.some((o) => o.manual)) return null;
      modes.modes.options.forEach((o, i) => (o.text = bullets[i]!.slice(2)));
      return block(`${m[1]}When you ${m[2]}, draw a card.`, [], (a) => {
        const [found, ...more] = whenYouDo(a);
        if (!found || more.length) return false;
        Object.assign(found, { ...modes, text: [`When you ${m[2]}, choose ${m[3]} —`, ...bullets].join('\n') });
        if (exiled) {
          const it = JSON.stringify(a).includes('"to":"exile"');
          if (!it) return false;
          const say = (n: unknown): void => {
            if (Array.isArray(n)) n.forEach(say);
            else if (n && typeof n === 'object') {
              if ((n as EffectNode).type === 'reflexive') Object.assign(n, { amount: { kind: 'moved_this_way', how: 'exiled', stat: 'mana_value' }, anyway: true });
              else Object.values(n).forEach(say);
            }
          };
          say(a);
        }
      });
    },
  ],
  // Zuko ("… and you lose 2 life —"), Glorfindel ("choose one and ~ gets +1/+1 until end of turn."): with any of them.
  [
    /^(.+, )choose one( that hasn't been chosen)? and (.+?)(?: —|\.)$/,
    (m, bullets) => block(`${m[1]}choose one${m[2] ?? ''} —`, bullets.map((l) => `${l.replace(/\.$/, '')}. ${cap(m[3]!)}.`)),
  ],
  // Gnostro: "Choose one. X is the number of spells you've cast this turn."
  [
    /^([^"]+: )Choose one\. X is (the number of .+)\.$/,
    (m, bullets) => (bullets.every((l) => /\bX\b/.test(l)) ? block(`${m[1]}Choose one —`, bullets.map((l) => `${l.replace(/\.$/, '')}, where X is ${m[2]}.`)) : null),
  ],
  // Triassic Egg: "Choose one. Activate only if …"
  [
    /^([^"]+: )Choose one\. Activate only if (.+)\.$/,
    (m, bullets, env) => {
      const c = parseCondition(m[2]!, new Binder(env));
      return c && block(`${m[1]}Choose one —`, bullets, (a) => (a.kind === 'activated' && !a.activateIf ? void Object.assign(a, { activateIf: c }) : false));
    },
  ],
  ...CORAL_BLOCKS,
  ...BERYL_BLOCKS,
  ...HAZEL_BLOCKS,
];

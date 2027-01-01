import type { AbilityNode, EffectNode, Ref } from '@mtg/schema';
import { Binder } from './binder.js';
import { aimed, apart, both, like, PICKED, reflexive, said, some, stat, together, when } from './loose.js';
import { all, choose, each, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, LOOKED, MOVED, mv, node, rule, SELF, triggered, whoseIs } from './rarer.js';
import { cap, CREATED, move, YOU, type Reader } from './whole.js';

/** The list by how much cards are played, after fringe.ts. */

/** Tokens a card calls by name, as its reminder text has them (CR 111.10c: a token with a card's name has that card's characteristics). */
const NAMED_TOKENS: Readonly<Record<string, { cost: string; type: string; text: string; body?: [number, number]; colors?: string[] }>> = {
  'Black Lotus': { cost: '{0}', type: 'Artifact', text: '{T}, Sacrifice this token: Add three mana of any one color.' },
  "Feroz's Ban": { cost: '{6}', type: 'Artifact', text: 'Creature spells cost {2} more to cast.' },
  'Lord of the Pit': {
    cost: '{4}{B}{B}{B}',
    type: 'Creature — Demon',
    body: [7, 7],
    colors: ['B'],
    text: "Flying, trample\nAt the beginning of your upkeep, sacrifice another creature. If you can't, this creature deals 7 damage to you.",
  },
  'Akroma, Angel of Wrath': {
    cost: '{5}{W}{W}{W}',
    type: 'Legendary Creature — Angel',
    body: [6, 6],
    colors: ['W'],
    text: 'Flying, first strike, vigilance, trample, haste, protection from black, protection from red',
  },
  'Baneslayer Angel': { cost: '{3}{W}{W}', type: 'Creature — Angel', body: [5, 5], colors: ['W'], text: 'Flying, first strike, lifelink, protection from Demons, protection from Dragons' },
  'Giant Badger': { cost: '{1}{G}{G}', type: 'Creature — Badger', body: [2, 2], colors: ['G'], text: 'Whenever this creature blocks, it gets +2/+2 until end of turn.' },
  'Spellgorger Weird': { cost: '{2}{R}', type: 'Creature — Weird', body: [2, 2], colors: ['R'], text: 'Whenever you cast a noncreature spell, put a +1/+1 counter on this creature.' },
};
export const namedToken = (name: string, b: Binder, more: object = {}): EffectNode | null => {
  const t = NAMED_TOKENS[name];
  const read = t && b.env.parseAbilities?.(t.text, name, t.type);
  if (!t || !read) return null;
  const legendary = t.type.startsWith('Legendary ');
  const [types, subtypes = ''] = t.type.replace('Legendary ', '').split(' — ');
  const token = {
    name,
    manaCost: t.cost,
    typeLine: `Token ${t.type}`,
    supertypes: legendary ? ['Legendary'] : [],
    types: types!.split(' '),
    subtypes: subtypes.split(' ').filter(Boolean),
    oracle: t.text,
    colors: t.colors ?? [],
    ...(t.body ? { power: String(t.body[0]), toughness: String(t.body[1]) } : {}),
    keywords: read.keywords ?? [],
    abilities: read.abilities,
    unparsed: [],
  };
  return node('create_token', { amount: 1, token, who: YOU, ...more });
};
/** The opponents of someone who isn't "you" (CR 102.3). */
const othersThan = (p: Ref): Ref => ({ ref: 'players', who: 'each', except: p }) as unknown as Ref;
/** "Each player chooses a number of … equal to the number … by the player who controls the fewest, then sacrifices the rest": one kind of thing. */
const evened = (what: string): EffectNode | null => {
  const types = { lands: { types: ['Land'] }, creatures: { types: ['Creature'] }, permanents: {} }[what];
  if (what === 'cards') return node('for_each', { players: each('each'), effects: [node('discard', { who: EACH, amount: { kind: 'sum', parts: [{ kind: 'cards', zone: 'hand', who: 'you', player: EACH }, { kind: 'cards', zone: 'hand', who: 'each', least: true, times: -1 }] } })] });
  return types ? node('keep_choose', { who: each('each'), pool: types, count: { kind: 'fewest', filter: types } }) : null;
};

export const BRIM: Reader[] = [
  // Thomil, Feroz, Arzakon; Ral and the Implicit Maze.
  [/^Create an? ([A-Z][^.]+) token\.$/, (m, b) => { const t = namedToken(m[1]!, b); return t && [t]; }],
  // Balance, Restore Balance, Magus of the Balance, Balancing Act.
  [
    /^Each player chooses a number of (lands|permanents) they control equal to the number of \1 controlled by the player who controls the fewest, then sacrifices the rest\. (?:Players|Each player) (sacrifice creatures and discard cards|discard cards and sacrifice creatures|discards cards) the same way\.$/i,
    (m) => {
      const rest = [...m[2]!.matchAll(/creatures|cards/g)].map((x) => evened(x[0]));
      const out = [evened(m[1]!.toLowerCase()), ...rest];
      return out.every((x) => x) ? (out as EffectNode[]) : null;
    },
  ],
  // Cherished Hatchling.
  [
    /^(You may cast (\w+) spells this turn as though they had flash), and whenever you cast an? \2 spell this turn, it gains (QUOTED_\d+)\.?$/i,
    (m, b) => {
      const flash = [node('player_effect', { who: YOU, rule: 'flash', until: 'eot', filter: { subtypes: [m[2]!] } })];
      const grant = said(`It gains ${m[3]} until end of turn`, Object.assign(b.clone(), { it: IT }));
      if (grant?.length !== 1) return null;
      const ability = triggered(`Whenever you cast a ${m[2]} spell this turn, it gains the ability.`, { type: 'cast', who: 'you', filter: { subtypes: [m[2]!] } }, [{ ...grant[0]!, until: 'game' } as EffectNode]);
      return [...flash, node('turn_trigger', { ability })];
    },
  ],
  // Magmablood Archaic.
  [
    /^(Creatures you control get) \+1\/\+0 until end of turn for each color of mana spent to cast that spell\.$/i,
    (m, b) => {
      const up = said(`${m[1]} +1/+0 until end of turn`, b);
      return up?.length === 1 ? [{ ...up[0]!, power: some({ kind: 'colors_spent', of: IT }) } as EffectNode] : null;
    },
  ],
  // Loxodon Lifechanter.
  [
    /^You may have your life total become the total toughness of creatures you control\.$/i,
    () => [node('may', { effects: [node('set_life', { who: YOU, amount: { kind: 'total_power', filter: { ...CREATURE, controller: 'you' }, stat: 'toughness' } })] })],
  ],
  // Binding Negotiation.
  [
    /^(Target opponent reveals their hand)\. You may choose a nonland card from it\. If you do, they discard it\. Otherwise, you may put a face-up exiled card they own into their graveyard\.$/i,
    (m, b) => {
      const at = b.targets.length;
      const look = said(m[1]!, b);
      const who: Ref = { ref: 'target', index: at };
      if (!look?.length || b.targets.length !== at + 1) return null;
      const pick = choose(all(like({ zone: 'hand', ownedBy: who, notTypes: ['Land'] })), { amount: 1, optional: true, then: [node('discard', { who, what: CREATED })] });
      const other = choose(all(like({ zone: 'exile', ownedBy: who, faceDown: false })), { amount: 1, optional: true, then: [move(CREATED, 'graveyard')] });
      return [...look, pick, when(amountIs({ kind: 'moved_this_way', how: 'discarded' }, 'eq', 0), [other])];
    },
  ],
  // Wreck Hunter.
  [
    /^Choose target player\. (You create a tapped Powerstone token) for each nonland card in that player's graveyard that was put there from the battlefield this turn\.$/i,
    (m, b) => {
      const who = aimed(b, { what: 'player', text: 'target player' });
      const made = said(m[1]!.replace(/^You create/, 'Create'), b);
      const n = { kind: 'count_of', of: all(like({ zone: 'graveyard', ownedBy: who, notTypes: ['Land'], putThereThisTurn: 'battlefield' })) };
      return made?.length === 1 ? [{ ...made[0]!, amount: n } as EffectNode] : null;
    },
  ],
  // Decimator Beetle.
  [
    /^(Remove a -1\/-1 counter from target creature you control) and (put a -1\/-1 counter on up to one target creature defending player controls)\.$/i,
    (m, b) => both(m[1]!, m[2]!, b),
  ],
  // Reincarnation.
  [
    /^Choose target creature\. When that creature dies this turn, return a creature card from its owner's graveyard to the battlefield under the control of that creature's owner\.$/i,
    (m, b) => {
      const what = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      const owner = { ref: 'owner_of', of: IT } as unknown as Ref;
      const back = choose(all(like({ ...CREATURE, zone: 'graveyard', ownedBy: owner })), { amount: 1, then: [move(CREATED, 'battlefield')] });
      return [node('turn_trigger', { ability: triggered(m[0]!, { type: 'dies', subject: what }, [back]) })];
    },
  ],
  // Spoils of Evil.
  [
    /^For each artifact or creature card in target opponent's graveyard, add \{C\} and you gain 1 life\.$/i,
    (_m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: "target opponent's graveyard" });
      const n = { kind: 'count_of', of: all(like({ types: ['Artifact', 'Creature'], zone: 'graveyard', ownedBy: who })) };
      return [node('add_mana', { options: [['C']], times: n }), node('gain_life', { amount: n, who: YOU })];
    },
  ],
  // Gomazoa.
  [
    /^Put ~ and each creature it's blocking on top of their owners' libraries, then those players shuffle\.$/i,
    () => [move(together(SELF, all(like({ ...CREATURE, combatWithSource: 'blocked' }))), 'library', { position: 'shuffle' })],
  ],
  // Love on the Battlefield.
  [
    /^(Those creatures gain first strike until end of turn, then draw a card)\. Whenever either of those creatures deals combat damage to a player this combat, put a \+1\/\+1 counter on it\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const ability = triggered('Whenever either of those creatures deals combat damage to a player this combat, put a +1/+1 counter on it.', { type: 'deals_combat_damage', subject: all(like({ those: CREATED })), to: 'player' }, [
        node('add_counters', { what: IT, counter: '+1/+1', amount: 1 }),
      ]);
      return first?.length ? [node('turn_trigger', { ability, until: 'eoc' }), ...first] : null;
    },
  ],
  // Sarkhan the Mad.
  [
    /^(Reveal the top card of your library and put it into your hand)\. ~ deals damage to (?:himself|herself|itself) equal to that card's mana value\.$/i,
    (m, b) => {
      const top = said(m[1]!, b);
      return top?.length ? [...top, node('deal_damage', { amount: mv(CREATED), to: SELF })] : null;
    },
  ],
  // Harness Infinity.
  [/^Exchange your hand and graveyard\.$/i, () => [node('exchange_zones', { zones: ['hand', 'graveyard'] })]],
  // Unleash the Inferno.
  [
    /^(~ deals \d+ damage to target creature or planeswalker)\. When it deals excess damage this way, destroy target artifact or enchantment an opponent controls with mana value less than or equal to that amount of excess damage\.$/i,
    (m, b) => {
      const hit = said(m[1]!, b);
      const filter = { types: ['Artifact', 'Enchantment'], controller: 'opponent', manaValue: { op: 'le', n: 'X' } };
      const spec = { what: 'object', filter, text: 'target artifact or enchantment an opponent controls with mana value less than or equal to that amount' } as unknown as Binder['targets'][number];
      const then = reflexive('When it deals excess damage this way, destroy target artifact or enchantment.', [node('destroy', { what: { ref: 'target', index: 0 } })], [spec], { amount: { kind: 'excess_this_way' } });
      return hit?.length ? [...hit, then] : null;
    },
  ],
  // Tears of Rage.
  [
    /^(Attacking creatures you control) get \+X\/\+0 until end of turn, where X is the number of attacking creatures\. Sacrifice those creatures at the beginning of the next end step\.$/i,
    (m, b) => {
      const up = said(`${m[1]} get +1/+0 until end of turn`, b);
      const what = up?.[0]?.what as Ref | undefined;
      if (up?.length !== 1 || !what) return null;
      const n = some({ kind: 'count', filter: { ...CREATURE, combat: 'attacking' } });
      return [node('for_each', { objects: what, effects: [node('delayed', { step: 'end', effects: [node('sacrifice', { what: { ref: 'affected' } })] })] }), { ...up[0]!, power: n } as EffectNode];
    },
  ],
  // Sea Gate Stormcaller.
  [
    /^Copy the next (instant or sorcery spell with mana value \d+ or less) you cast this turn when you cast it\. If ~ was kicked, copy that spell twice instead\. You may choose new targets for the copies\.$/i,
    (m, b) => {
      const one = said(`When you next cast an ${m[1]} this turn, copy that spell. You may choose new targets for the copy`, b);
      const two = said(`When you next cast an ${m[1]} this turn, copy that spell twice. You may choose new targets for the copies`, b);
      return one?.length && two?.length ? [when(cond('kicked'), two, one)] : null;
    },
  ],
  // Tandem Takedown.
  [
    /^(Up to two target creatures you control each get \+1\/\+0 until end of turn)\. They each deal damage equal to their power to another target creature, planeswalker, or battle\.$/i,
    (m, b) => {
      const at = b.targets.length;
      const up = said(m[1]!, b);
      if (!up?.length || b.targets.length !== at + 1) return null;
      const them: Ref = { ref: 'target', index: at };
      const to = aimed(b, { what: 'object', filter: { types: ['Creature', 'Planeswalker', 'Battle'] }, text: 'another target creature, planeswalker, or battle' });
      return [...up, node('each_deals', { from: them, stat: 'power', to })];
    },
  ],
  // Vraska, Regal Gorgon.
  [
    /^For each creature card in your graveyard, (put) a \+1\/\+1 counter (on each creature you control)\.$/i,
    (m, b) => {
      const put = said(`${m[1]} a +1/+1 counter ${m[2]}`, b);
      return put?.length === 1 ? [{ ...put[0]!, amount: some({ kind: 'cards', zone: 'graveyard', who: 'you', filter: CREATURE }) } as EffectNode] : null;
    },
  ],
  // Seeds of Innocence.
  [
    /^(Destroy all artifacts)\. They can't be regenerated\. The controller of each of those artifacts gains life equal to its mana value\.$/i,
    (m, b) => {
      const all_ = said(`${m[1]}. They can't be regenerated`, b);
      const n = { kind: 'moved_this_way', how: 'destroyed', stat: 'mana_value', controlledBy: EACH };
      return all_?.length ? [...all_, node('for_each', { players: each('each'), effects: [node('gain_life', { amount: n, who: EACH })] })] : null;
    },
  ],
  // Pako, Arcane Retriever.
  [
    /^Exile the top card of each player's library and put a (\w+) counter on each of them\. Put a \+1\/\+1 counter on ~ for each noncreature card exiled this way\.$/i,
    (m) => [
      node('exile_top', { amount: 1, who: each('each') }),
      node('add_counters', { what: MOVED, counter: m[1]!, amount: 1 }),
      node('add_counters', { what: SELF, counter: '+1/+1', amount: { kind: 'moved_this_way', how: 'exiled', filter: { notTypes: ['Creature'] } } }),
    ],
  ],
  // Wand of Denial.
  [
    /^(Look at the top card of target player's library)\. If it's a nonland card, you may pay 2 life\. If you do, put it into that player's graveyard\.$/i,
    (m, b) => {
      const look = said(m[1]!, b);
      const pay = node('may_pay', { cost: '', life: 2, effects: [move(LOOKED, 'graveyard')] });
      return look?.length ? [...look, when(cond('is', { of: LOOKED, filter: { notTypes: ['Land'] } }), [pay])] : null;
    },
  ],
  // The Ever-Changing 'Dane.
  [
    /^(~ becomes a copy of) the sacrificed creature(, except it has this ability)\.$/i,
    (m, b) => {
      const c = b.clone();
      const copy = said(`${m[1]} target creature${m[2]}`, c);
      return copy?.length === 1 ? [{ ...copy[0]!, of: { ref: 'sacrificed' } } as unknown as EffectNode] : null;
    },
  ],
  // Obscura Interceptor.
  [
    /^(It connives)\. When it connives this way, (return up to one target spell to its owner's hand)\.$/i,
    (m, b) => {
      const con = said(m[1]!, b);
      const then = apart(m[2]!, b);
      return con?.length && then ? [...con, reflexive(`When it connives this way, ${m[2]}.`, then.effects, then.targets)] : null;
    },
  ],
  // Koya, Death from Above.
  [
    /^(Exile up to one other target creature)\. At the beginning of the next end step, you may pay ((?:\{[^}]+\})+)\. If you don't, return that card to the battlefield under its owner's control\.$/i,
    (m, b) => {
      const go = said(m[1]!, b);
      const pay = node('may_pay', { cost: m[2]!, effects: [], else: [move(MOVED, 'battlefield')] });
      return go?.length ? [...go, when(amountIs({ kind: 'moved_this_way', how: 'exiled' }, 'ge', 1), [node('delayed', { step: 'end', effects: [pay] })])] : null;
    },
  ],
  // Lightning Coils.
  [
    /^Remove all of them from it and (create) that many (.+? creature tokens .+?)\. (Exile them at the beginning of the next end step)\.$/i,
    (m, b) => {
      const c = b.env.printed?.match(/(\w+) counters on it, remove all of them/)?.[1];
      const made = c ? said(`${m[1]} two ${m[2]}. ${m[3]}`, b) : null;
      if (made?.[0]?.type !== 'create_token') return null;
      const gone = node('remove_counters', { what: SELF, counter: c!, amount: 'all' });
      return [gone, { ...made[0], amount: { kind: 'counters_removed' } } as unknown as EffectNode, ...made.slice(1)];
    },
  ],
  // Lim-Dûl the Necromancer.
  [
    /^(You may pay (?:\{[^}]+\})+)\. If you do, (return that card to the battlefield under your control)\. If it's a creature, it's a (\w+) in addition to its other creature types\.$/i,
    (m, b) => {
      const first = said(`${m[1]}. If you do, ${m[2]}`, b);
      const pay = first?.length === 1 && first[0]!.type === 'may_pay' ? (first[0] as EffectNode & { effects: EffectNode[] }) : null;
      const too = node('modify', { what: MOVED, creatureTypes: [m[3]!], retainTypes: true, until: 'game' });
      return pay ? [{ ...pay, effects: [...pay.effects, when(cond('is', { of: MOVED, filter: CREATURE }), [too])] } as EffectNode] : null;
    },
  ],
  // Nivix, Aerie of the Firemind.
  [
    /^Exile the top card of your library\. Until your next turn, you may cast it if it's an instant or sorcery spell\.$/i,
    () => [node('exile_top', { amount: 1, who: YOU }), node('grant_play', { what: MOVED, mode: 'cast', until: 'your_next_turn', filter: { types: ['Instant', 'Sorcery'] } })],
  ],
  // Gandalf, Wandering Wizard.
  [
    /^~'s owner shuffles (?:him|her|it) into their library and draws (\w+) cards\.$/i,
    (m) => {
      const owner = { ref: 'owner_of', of: SELF } as unknown as Ref;
      return [move(SELF, 'library', { position: 'shuffle' }), node('draw', { amount: num(m[1]!) ?? 0, who: owner })];
    },
  ],
  // Grim Contest.
  [
    /^Choose target creature you control and target creature an opponent controls\. Each of those creatures deals damage equal to its toughness to the other\.$/i,
    (_m, b) => {
      const one = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'you' }, text: 'target creature you control' });
      const two = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'opponent' }, text: 'target creature an opponent controls' });
      const hit = (from: Ref, to: Ref) => node('deal_damage', { amount: stat(from, 'toughness'), from, to });
      return [hit(one, two), hit(two, one)];
    },
  ],
  // Fog Patch.
  [/^Attacking creatures become blocked\.$/i, () => [node('become_blocked', { what: all(like({ ...CREATURE, combat: 'attacking' })) })]],
  // S.S. Botany Bay.
  [/^Return each creature card you own exiled with it to the battlefield\.$/i, () => [move(all(like({ ...CREATURE, zone: 'exile', exiledWithSource: true, owner: 'you' })), 'battlefield')]],
  // Elektra, Femme Fatale.
  [
    /^You may have (?:her|him|it|~) deal (\d+) damage to you\. When you do, (?:she|he|it|~) (deals \d+ damage to target creature)\.$/i,
    (m, b) => {
      const then = apart(`~ ${m[2]}`, b);
      return then && [node('may', { effects: [node('deal_damage', { amount: Number(m[1]), to: YOU }), reflexive(`When you do, she ${m[2]}.`, then.effects, then.targets)] })];
    },
  ],
  // Fortunate Few.
  [
    /^Choose a nonland permanent you don't control, then each other player chooses a nonland permanent they don't control that hasn't been chosen this way\. Destroy all other nonland permanents\.$/i,
    () => {
      const land = { notTypes: ['Land'] };
      const free = (more: object) => all(like({ ...land, ...more, notPicked: true }));
      const theirs = choose(free({ controlledBy: othersThan(EACH) }), { amount: 1, chooser: EACH, mark: true });
      return [
        choose(all(like({ ...land, controller: 'not_you' })), { amount: 1, mark: true }),
        node('for_each', { players: each('opponents'), effects: [theirs] }),
        node('destroy', { what: free({}) }),
      ];
    },
  ],
  // Rootwater Thief.
  [/^(Search that player's library for a card and exile it, then) the player shuffles\.$/i, (m, b) => said(`${m[1]} that player shuffles`, b)],
  // Saproling Burst.
  [/^Destroy all tokens created with ~\. They can't be regenerated\.$/i, () => [node('destroy', { what: all(like({ token: true, createdWithSource: true })), noRegen: true })]],
  // Pollen Lullaby.
  [
    /^(Clash with an opponent)\. If you win, creatures that player controls don't untap during the player's next untap step\.$/i,
    (m, b) => {
      const clash = said(m[1]!, b);
      const who = { ref: 'chosen_opponent' } as Ref;
      return clash?.length ? [...clash, when(cond('won_clash'), [node('skip_untap', { what: all(like({ ...CREATURE, controlledBy: who })) })])] : null;
    },
  ],
  // Balefang the Unslayable.
  [
    /^Target opponent creates a tapped ([A-Z][\w ]+) token\. The token is goaded for the rest of the game\.$/i,
    (m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      const made = namedToken(m[1]!, b, { who, tapped: true });
      return made && [made, node('goad', { what: CREATED, until: 'game' })];
    },
  ],
  // Soul of Emancipation.
  [
    /^(Destroy up to three other target nonland permanents)\. For each of those permanents, its controller (creates? a .+ token(?: with \w+)?)\.$/i,
    (m, b) => {
      const at = b.targets.length;
      const gone = said(m[1]!, b);
      const made = said(m[2]!.replace(/^creates /, 'Create '), b);
      if (!gone?.length || made?.length !== 1) return null;
      const it: Ref = { ref: 'affected' };
      return [...gone, node('for_each', { objects: { ref: 'target', index: at }, effects: [{ ...made[0]!, who: whoseIs(it) } as unknown as EffectNode] })];
    },
  ],
  // Chainer's Torment.
  [
    /^(Create an) X\/X (black Nightmare Horror creature token), where X is half your life total, rounded up\. It deals X damage to you\.$/i,
    (m, b) => {
      const made = said(`${m[1]!.replace(/n$/, '')} 1/1 ${m[2]}`, b);
      const token = made?.[0]?.token as object | undefined;
      if (made?.length !== 1 || !token) return null;
      const n = { kind: 'life', who: YOU, half: 'up' };
      return [{ ...made[0]!, token: { ...token, power: 'X', toughness: 'X' }, size: n } as unknown as EffectNode, node('deal_damage', { amount: stat(CREATED, 'power'), from: CREATED, to: YOU })];
    },
  ],
  // Revival Experiment.
  [
    /^For each permanent type, return up to one card of that type from your graveyard to the battlefield\. You lose (\d+) life for each card returned this way\.$/i,
    (m) => {
      const one = (type: string) => choose(all(like({ types: [type], zone: 'graveyard', owner: 'you', notPicked: true })), { amount: 1, optional: true, mark: true });
      const lost = node('lose_life', { amount: { kind: 'moved_this_way', how: 'battlefield', times: Number(m[1]) }, who: YOU });
      return [...['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'].map(one), move(PICKED, 'battlefield'), lost];
    },
  ],
  // Gruesome Menagerie.
  [
    /^Choose a creature card with mana value 1 in your graveyard, then do the same for creature cards with mana value 2 and 3\. Return those cards to the battlefield\.$/i,
    () => {
      const one = (n: number) => choose(all(like({ ...CREATURE, zone: 'graveyard', owner: 'you', manaValue: { op: 'eq', n } })), { amount: 1, mark: true });
      return [one(1), one(2), one(3), move(PICKED, 'battlefield')];
    },
  ],
  // Cabal Conditioning.
  [
    /^(Any number of target players each discard) a number of cards equal to the greatest mana value among permanents you control\.$/i,
    (m, b) => {
      const drop = said(`${m[1]} two cards`, b);
      return drop?.length === 1 ? [{ ...drop[0]!, amount: { kind: 'greatest', stat: 'mana_value', filter: { controller: 'you' } } } as unknown as EffectNode] : null;
    },
  ],
  // Simic Guildmage.
  [
    /^Move a \+1\/\+1 counter from target creature onto another target creature with the same controller\.$/i,
    (_m, b) => {
      const from = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      const to = aimed(b, { what: 'object', filter: { ...CREATURE, controlledBy: whoseIs(from) }, text: 'another target creature with the same controller' });
      return [node('move_counters', { from, to, counter: '+1/+1', amount: 1 })];
    },
  ],
  // Bloodline Shaman.
  [
    /^(Choose a creature type)\. Reveal the top card of your library\. If that card is a creature card of the chosen type, put it into your hand\. Otherwise, put it into your graveyard\.$/i,
    (m, b) => {
      const pick = said(m[1]!, b);
      const is = cond('is', { of: LOOKED, filter: { ...CREATURE, chosenType: true } });
      return pick?.length ? [...pick, node('look_at_top', { amount: 1, who: YOU, reveal: true }), when(is, [move(LOOKED, 'hand')], [move(LOOKED, 'graveyard')])] : null;
    },
  ],
  // Write into Being.
  [
    /^(Look at the top two cards of your library)\. Manifest one of those cards, then put the other on the top or bottom of your library\.$/i,
    (m, b) => {
      const look = said(m[1]!, b);
      const rest = all(like({ zone: 'library', those: LOOKED }));
      const where = node('choose_one', { labels: ['Top', 'Bottom'], options: [[move(rest, 'library', { position: 'top' })], [move(rest, 'library', { position: 'bottom' })]] });
      return look?.length ? [...look, choose(LOOKED, { amount: 1, then: [node('manifest', { what: CREATED })] }), where] : null;
    },
  ],
  // Ambassador K'Ehleyr.
  [
    /^Each player reveals the top card of their library, then draws a card\. For each nonland card revealed this way, put a \+1\/\+1 counter on ~\.$/i,
    () => [
      node('look_at_top', { amount: 1, who: each('each'), reveal: true }),
      node('add_counters', { what: SELF, counter: '+1/+1', amount: { kind: 'count_of', of: LOOKED, filter: { notTypes: ['Land'] } } }),
      node('draw', { amount: 1, who: each('each') }),
    ],
  ],
  // Ultimate Nullification.
  [
    /^(Exile all creatures) and graveyards\. Put ~ on the bottom of its owner's library\.$/i,
    (m, b) => {
      const go = said(m[1]!, b);
      const what = go?.[0]?.what as Ref | undefined;
      return go?.length === 1 && what ? [{ ...go[0]!, what: together(what, all(like({ zone: 'graveyard' }))) } as unknown as EffectNode, move(SELF, 'library', { position: 'bottom' })] : null;
    },
  ],
  // Spawnbroker.
  [
    /^(You may exchange control of target creature you control and target creature) with power less than or equal to that creature's power (an opponent controls)\.$/i,
    (m, b) => {
      const at = b.targets.length;
      const swap = said(`${m[1]} ${m[2]}`, b);
      const spec = b.targets[at + 1] as unknown as { filter: object; text: string } | undefined;
      if (!swap?.length || !spec) return null;
      Object.assign(spec, { filter: { ...spec.filter, power: { op: 'le', n: stat({ ref: 'target', index: at }, 'power') } }, text: "target creature with power less than or equal to that creature's power an opponent controls" });
      return swap;
    },
  ],
  // Parallax Tide.
  [/^Each player returns to the battlefield all cards they own exiled with (?:it|~)\.$/i, () => [move({ ref: 'exiled_with' } as unknown as Ref, 'battlefield')]],
  // Invoke the Ancients.
  [
    /^(Create two .+? tokens(?: with \w+)?)\. For each of them, (put your choice of a \w+ counter, a \w+ counter, or a \w+ counter on it)\.$/i,
    (m, b) => {
      const made = said(m[1]!, b);
      const put = said(m[2]!, Object.assign(b.clone(), { it: { ref: 'affected' } }));
      return made?.length && put?.length ? [...made, node('for_each', { objects: CREATED, effects: put })] : null;
    },
  ],
  // Padishah Emperor Shaddam IV.
  [
    /^Destroy target creature with the greatest power among creatures your opponents control\.$/i,
    (_m, b) => [node('destroy', { what: aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'opponent', power: { op: 'ge', n: { kind: 'greatest', stat: 'power', filter: { ...CREATURE, controller: 'opponent' } } } }, text: 'target creature with the greatest power among creatures your opponents control' }) })],
  ],
  // Loyal Sentry.
  [/^Destroy that creature and ~\.$/i, (_m, b) => { const it = b.named?.['that creature'] ?? b.it; return it ? [node('destroy', { what: together(it, SELF) })] : null; }],
  // All Hallow's Eve.
  [/^Exile ~ with (\w+) (\w+) counters on it\.$/i, (m) => { const n = num(m[1]!); return n ? [move(SELF, 'exile', { counters: { [m[2]!]: n } })] : null; }],
  // Due Respect.
  [
    /^Permanents enter tapped this turn\.$/i,
    (m) => [node('standing_rule', { until: 'eot', abilities: [rule({ type: 'enter_tapped_others', filter: {} }, m[0]!)] })],
  ],
  // Dromar, the Banisher.
  [/^Choose a color, then (return all creatures) of that color (to their owners' hands)\.$/i, (m, b) => both('Choose a color', `${m[1]} of the chosen color ${m[2]}`, b)],
  // Cautery Sliver.
  [
    /^Prevent the next (\d+) damage that would be dealt to target player, planeswalker, or Sliver creature this turn\.$/i,
    (m, b) => {
      const to = aimed(b, { what: 'any', filter: { anyOf: [{ types: ['Planeswalker'] }, { ...CREATURE, subtypes: ['Sliver'] }] }, player: 'any', text: 'target player, planeswalker, or Sliver creature' });
      return [node('prevent', { amount: Number(m[1]), to })];
    },
  ],
  // Hemlock Vial.
  [
    /^Each equipped creature and Equipment you control gains deathtouch until end of turn\.$/i,
    () => [node('modify', { what: all(like({ controller: 'you', anyOf: [{ ...CREATURE, equipped: true }, { subtypes: ['Equipment'] }] })), keywords: [{ id: 'deathtouch' }], until: 'eot' })],
  ],
  // Goblin Tinkerer.
  [
    /^(Destroy target artifact)\. That artifact deals damage equal to its mana value to ~\.$/i,
    (m, b) => {
      const it: Ref = { ref: 'target', index: b.targets.length };
      const gone = said(m[1]!, b);
      return gone?.length ? [...gone, node('deal_damage', { amount: mv(it), from: it, to: SELF })] : null;
    },
  ],
  // Sudden Reclamation.
  [
    /^(Mill \w+ cards), then return a creature card and a land card from your graveyard to your hand\.$/i,
    (m, b) => {
      const mill = said(m[1]!, b);
      const one = (type: string) => choose(all(like({ types: [type], zone: 'graveyard', owner: 'you', notPicked: true })), { amount: 1, mark: true });
      return mill?.length ? [...mill, one('Creature'), one('Land'), move(PICKED, 'hand')] : null;
    },
  ],
  // Corpse Appraiser.
  [
    /^(Exile up to one target creature card from a graveyard)\. If a card is put into exile this way, (look at the top \w+ cards of your library), then (put one of (?:those cards|them) into your hand and the rest into your graveyard)\.$/i,
    (m, b) => {
      const go = said(m[1]!, b);
      const look = said(`${cap(m[2]!)}. ${cap(m[3]!.replace('those cards', 'them'))}`, b);
      return go?.length && look?.length ? [...go, when(amountIs({ kind: 'moved_this_way', how: 'exiled' }, 'ge', 1), look)] : null;
    },
  ],
  // Seasinger.
  [
    /^(Gain control of target creature) whose controller controls an? (\w+) (for as long as you control ~ and ~ remains tapped)\.$/i,
    (m, b) => {
      const at = b.targets.length;
      const take = said(`${m[1]} ${m[3]}`, b);
      const spec = b.targets[at] as unknown as { filter: object; text: string } | undefined;
      if (!take?.length || !spec) return null;
      Object.assign(spec, { filter: { ...spec.filter, controllerControls: { subtypes: [m[2]!] } }, text: `target creature whose controller controls an ${m[2]}` });
      return take;
    },
  ],
  // Nix.
  [
    /^Counter target spell if no mana was spent to cast it\.$/i,
    (_m, b) => {
      const it: Ref = { ref: 'target', index: b.targets.length };
      const counter = said('Counter target spell', b);
      return counter?.length ? [when(amountIs({ kind: 'mana_spent', of: it }, 'eq', 0), counter)] : null;
    },
  ],
  // Winterthorn Blessing.
  [/^(Tap up to one target creature you don't control), and (that creature doesn't untap during its controller's next untap step)\.$/i, (m, b) => both(m[1]!, m[2]!, b)],
  // Magmatic Sprinter.
  [
    /^(Return ~ to its owner's hand) unless you remove (\w+) (\w+) counters from (?:it|~)\.$/i,
    (m, b) => {
      const back = said(m[1]!, b);
      const pay = node('remove_counters', { what: SELF, counter: m[3]!, amount: num(m[2]!) ?? 1 });
      return back?.length ? [node('unless_does', { payer: YOU, action: [pay], effects: back })] : null;
    },
  ],
  // Meletis Charlatan.
  [
    /^The controller of target instant or sorcery spell copies it\. That player may choose new targets for the copy\.$/i,
    (_m, b) => {
      const what = aimed(b, { what: 'object', filter: { zone: 'stack', types: ['Instant', 'Sorcery'] }, text: 'target instant or sorcery spell' });
      return [node('copy_spell', { what, who: whoseIs(what), newTargets: true })];
    },
  ],
  // Waiting in the Weeds.
  [
    /^Each player (creates a .+ token) for each untapped Forest they control\.$/i,
    (m, b) => {
      const made = said(m[1]!.replace(/^creates /, 'Create '), b);
      const n = { kind: 'count', filter: { subtypes: ['Forest'], tapped: false, controlledBy: EACH } };
      return made?.length === 1 ? [node('for_each', { players: each('each'), effects: [{ ...made[0]!, amount: n, who: EACH } as unknown as EffectNode] })] : null;
    },
  ],
  // Bob, Reluctant HYDRA Agent.
  [
    /^(Return (?:him|her|it|~) to (?:his|her|its) owner's hand)\. If you do, (each opponent loses \d+ life and you gain \d+ life)\.$/i,
    (m, b) => {
      const then = said(m[2]!, b);
      return then?.length ? [move(SELF, 'hand'), when(amountIs({ kind: 'moved_this_way', how: 'returned' }, 'ge', 1), then)] : null;
    },
  ],
  // Time to Feed.
  [
    /^Choose target creature an opponent controls\. When that creature dies this turn, (you gain \d+ life)\. Target creature you control fights that creature\.$/i,
    (m, b) => {
      const what = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'opponent' }, text: 'target creature an opponent controls' });
      const who = aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'you' }, text: 'target creature you control' });
      const gain = said(m[1]!, b);
      return gain?.length ? [node('turn_trigger', { ability: triggered(`When that creature dies this turn, ${m[1]}.`, { type: 'dies', subject: what }, gain) }), node('fight', { a: who, b: what })] : null;
    },
  ],
  // Thrull Wizard.
  [
    /^(Counter target black spell) unless that spell's controller pays (\{\w\}) or (\{\d+\})\.$/i,
    (m, b) => {
      const it: Ref = { ref: 'target', index: b.targets.length };
      const counter = said(m[1]!, b);
      const unless = (cost: string, effects: EffectNode[]) => [node('unless_pays', { payer: whoseIs(it), cost, effects })];
      return counter?.length ? unless(m[2]!, unless(m[3]!, counter)) : null;
    },
  ],
  // Time Reaper.
  [
    /^Put target face-up card they own in exile on the bottom of their library\. If you do, (you gain \d+ life)\.$/i,
    (m, b) => {
      const who = b.player;
      const gain = said(m[1]!, b);
      if (!who || !gain?.length) return null;
      const what = aimed(b, { what: 'object', filter: { zone: 'exile', ownedBy: who, faceDown: false }, text: 'target face-up card they own in exile' });
      return [move(what, 'library', { position: 'bottom' }), when(amountIs({ kind: 'moved_this_way', how: 'library' }, 'ge', 1), gain)];
    },
  ],
  // Parasitic Implant.
  [
    /^(Enchanted creature's controller sacrifices it) and you (create a .+ token)\.$/i,
    (m, b) => both(m[1]!, m[2]!, b),
  ],
  // Torchling.
  [
    /^Change the target of target spell that targets only ~\.$/i,
    (_m, b) => {
      const what = aimed(b, { what: 'object', filter: { zone: 'stack' }, singleTarget: true, targeting: { filter: { isSource: true } }, text: 'target spell that targets only this creature' });
      return [node('retarget', { what, change: true })];
    },
  ],
];

/** Lines said in other words, for OTHER_WORDS. */
export const BRIM_LINES: OtherWords[] = [
  // Golgari Brownscale.
  [
    /^When (?:~|this card) is put into your hand from your graveyard, (.+)$/,
    (m) => [{ line: `Whenever you gain life, ${m[1]}`, add: (a: AbilityNode) => (a.kind === 'triggered' ? void Object.assign(a, { zone: 'hand', trigger: { type: 'graveyard_to_hand' }, text: m[0]! }) : false) }],
  ],
  // Woolly Razorback.
  [/^(As long as ~ has an? \w+ counter on it), prevent all combat damage it would deal and it has (\w+)\.$/, (m) => [`${m[1]}, prevent all combat damage that would be dealt by ~.`, `${m[1]}, it has ${m[2]}.`]],
  // Errantry, Master of Cruelties.
  [/^(Enchanted creature gets [+-]\d\/[+-]\d) and can only attack alone\.$/, (m) => [`${m[1]}.`, rule({ type: 'continuous', affected: { ref: 'attached' }, rules: ['attacks_only_alone'] }, m[0]!)]],
  [/^~ can only attack alone\.$/, (m) => [rule({ type: 'continuous', affected: SELF, rules: ['attacks_only_alone'] }, m[0]!)]],
  // Shifting Sky.
  [/^All nonland permanents are the chosen color\.$/, (m) => [rule({ type: 'continuous', affected: all(like({ notTypes: ['Land'] })), colors: ['chosen'] }, m[0]!)]],
  // Teferi's Moat.
  [
    /^Creatures of the chosen color without (\w+) can't attack you\.$/,
    (m) => [rule({ type: 'attack_tax', banned: true, filter: { ...CREATURE, chosenColor: true, notKeywords: [m[1]!] } }, m[0]!)],
  ],
  // Torrent Elemental.
  [
    /^((?:\{[^}]+\})+): Put ~ from exile onto the battlefield tapped\. Activate only as a sorcery\.$/,
    (m) => [
      {
        line: `${m[1]}: Return ~ from your graveyard to the battlefield tapped. Activate only as a sorcery.`,
        add: (a: AbilityNode) => (a.kind === 'activated' && (a as { zone?: string }).zone === 'graveyard' ? void Object.assign(a, { zone: 'exile', text: m[0]! }) : false),
      },
    ],
  ],
  // Indrik Umbra.
  [/^(Enchanted creature gets \+\d\/\+\d and has [\w ]+), and all creatures able to block it do so\.$/, (m) => [`${m[1]}.`, 'All creatures able to block enchanted creature do so.']],
  // Corruption of Towashi.
  [
    /^Whenever a permanent you control transforms or a permanent you control enters transformed, (.+)$/,
    (m) => [
      {
        line: `Whenever a permanent you control enters, ${m[1]}`,
        add: (a: AbilityNode) => {
          if (a.kind !== 'triggered' || a.trigger.type !== 'enters') return false;
          const mine = { controller: 'you' };
          const of = [{ type: 'transforms', subject: all(like(mine)) }, { type: 'enters', subject: all(like({ ...mine, transformed: true })) }];
          return void Object.assign(a, { trigger: { type: 'either', of }, text: m[0]! });
        },
      },
    ],
  ],
  // Nyota Uhura, Communications.
  [
    /^(Whenever an opponent casts a spell) with mana value equal to the chosen number, (.+)$/,
    (m) => [{ line: `${m[1]}, ${m[2]}`, add: (a: AbilityNode) => (a.kind === 'triggered' ? void Object.assign(a, { trigger: { ...a.trigger, filter: { manaValue: { op: 'eq', n: { kind: 'chosen_number' } } } }, text: m[0]! }) : false) }],
  ],
  // Gruul Spellbreaker.
  [/^During your turn, you and ~ have (\w+)\.$/, (m) => [`During your turn, you have ${m[1]}.`, `During your turn, ~ has ${m[1]}.`]],
  // Master's Councillors.
  [
    /^(~ gets) \+(\d)\/\+(\d) for each graveyard with (\w+) or more cards in it\.$/,
    (m) => {
      const n = (k: string) => (Number(k) ? { kind: 'players', who: 'each', graveyardAtLeast: num(m[4]!) ?? 7, times: Number(k) } : 0);
      return [{ line: `${m[1]} +1/+1.`, add: (a: AbilityNode) => (a.kind === 'static' ? void Object.assign(a, { effect: { ...a.effect, power: n(m[2]!), toughness: n(m[3]!) }, text: m[0]! }) : false) }];
    },
  ],
  // Adamaro, First to Desire.
  [
    /^~'s power and toughness are each equal to the number of cards in the hand of the opponent with the most cards in hand\.$/,
    (m) => {
      const n = { kind: 'cards', zone: 'hand', who: 'opponents', most: true };
      return [rule({ type: 'continuous', affected: SELF, setLayer: '7a', setPower: n, setToughness: n }, m[0]!)];
    },
  ],
  // Palladia-Mors, the Ruiner; Ruric Thar, Magecrusher.
  [
    /^(~ has \w+) as long as (?:it hasn't|they haven't|he hasn't|she hasn't) dealt (combat )?damage yet\.$/,
    (m) => [rule({ type: 'continuous', affected: SELF, keywords: [{ id: /has (\w+)$/.exec(m[1]!)![1]! }], condition: cond('not', { cond: cond('is', { of: SELF, filter: { dealtDamage: m[2] ? 'combat' : true } }) }) }, m[0]!)],
  ],
  // Valley Rannet, Jhessian Zombies, Igneous Pouncer, Pale Recluse, Sanctum Plowbeast.
  [/^((?:Plains|Island|Swamp|Mountain|Forest)cycling (?:\{[^}]+\})+), ((?:plains|island|swamp|mountain|forest)cycling (?:\{[^}]+\})+)$/i, (m) => [m[1]!, cap(m[2]!)]],
  // Resolute Veggiesaur.
  [
    /^(Whenever you roll) your third die each turn, (.+)$/,
    (m) => [{ line: `${m[1]} one or more dice, ${m[2]}`, add: (a: AbilityNode) => (a.kind === 'triggered' && a.trigger.type === 'die_rolled' ? void Object.assign(a, { trigger: { type: 'die_rolled', who: 'you', nth: 3 }, text: m[0]! }) : false) }],
  ],
  // Knight of the Holy Nimbus.
  [/^If ~ would be destroyed, regenerate it\.$/, (m) => [rule({ type: 'continuous', affected: SELF, rules: ['regenerates'] }, m[0]!)]],
  // Dual Nature.
  [
    /^(When ~ leaves the battlefield), exile all tokens created with ~\.$/,
    (m) => [{ line: `${m[1]}, exile all tokens.`, add: (a: AbilityNode) => (a.kind === 'triggered' ? void Object.assign(a, { effects: [move(all(like({ token: true, createdWithSource: true })), 'exile')], text: m[0]! }) : false) }],
  ],
  // Sevinne, the Chronoclasm.
  [
    /^(Whenever you cast your first instant or sorcery spell) from your graveyard each turn, (.+)$/,
    (m) => [{ line: `Whenever you cast an instant or sorcery spell from your graveyard, ${m[2]}`, add: (a: AbilityNode) => (a.kind === 'triggered' ? void Object.assign(a, { trigger: { ...a.trigger, nth: 1, nthOfKind: true }, text: m[0]! }) : false) }],
  ],
  // Rose Noble.
  [
    /^Whenever you cast a Doctor spell or creature spell with doctor's companion, (.+)$/,
    (m) => [
      {
        line: `Whenever you cast a creature spell, ${m[1]}`,
        add: (a: AbilityNode) => (a.kind === 'triggered' ? void Object.assign(a, { trigger: { ...a.trigger, filter: { anyOf: [{ subtypes: ['Doctor'] }, { ...CREATURE, keywords: ['doctor_s_companion'] }] } }, text: m[0]! }) : false),
      },
    ],
  ],
  // Ensign Harry Kim, Operations.
  [
    /^(Whenever .+?), if it has greater power than ~, (.+)$/,
    (m) => [
      {
        line: `${m[1]}, ${m[2]}`,
        add: (a: AbilityNode) => (a.kind === 'triggered' ? void Object.assign(a, { condition: cond('is', { of: IT, filter: { power: { op: 'gt', n: stat(SELF, 'power') } } }), text: m[0]! }) : false),
      },
    ],
  ],
  // Shauku, Endbringer.
  [/^~ can't attack if there's another creature on the battlefield\.$/, (m) => [rule({ type: 'continuous', affected: SELF, rules: ['cant_attack'], condition: cond('count', { who: 'all', filter: { ...CREATURE, other: true }, min: 1 }) }, m[0]!)]],
  // Aether Web.
  [
    /^(Enchanted creature gets [+-]\d\/[+-]\d), has (\w+), and can block creatures with shadow as though they didn't have shadow\.$/,
    (m) => [`${m[1]} and has ${m[2]}.`, 'Enchanted creature can block creatures with shadow as though they didn\'t have shadow.'],
  ],
  // Awaken the Ancient.
  [/^Enchanted (?:Mountain|Forest|Island|Swamp|Plains) (is an? .+)$/, (m) => [`Enchanted land ${m[1]}`]],
  // Animate Wall.
  [/^Enchanted Wall (can attack as though it didn't have defender\.)$/, (m) => [`Enchanted creature ${m[1]}`]],
  // Evolved Spinoderm.
  [
    /^~ has (\w+) as long as it has two or fewer (\w+) counters on it\. Otherwise, it has (\w+)\.$/,
    (m) => {
      const many = cond('counters', { of: SELF, counter: m[2]!, min: 3 });
      const has = (id: string, condition: object) => rule({ type: 'continuous', affected: SELF, keywords: [{ id }], condition }, m[0]!);
      return [has(m[1]!, cond('not', { cond: many })), has(m[3]!, many)];
    },
  ],
  // Loot, the Anomaly.
  [/^If ~'s power is negative, (?:he|she|it) assigns combat damage as though (?:his|her|its) power were positive\.$/, (m) => [rule({ type: 'continuous', affected: SELF, rules: ['negative_power_assigned'] }, m[0]!)]],
];

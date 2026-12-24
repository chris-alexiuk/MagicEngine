import { describe, expect, it } from 'vitest';
import { chars, type ChoiceAnswer, type GameState, type Target } from '../src/index.js';
import { act, give, illegal, makeCard, passRound, start, toStep } from './helpers.js';

// Cards graded fully automatic that played wrong, found in December 2026 by reading them a second time
// (scripts/second-reader.ts) and by going through every "it" and "that creature" the compiler had resolved.

const CARDS = [
  makeCard({ name: "Supplant Form", type_line: "Instant", mana_cost: "{4}{U}{U}", cmc: 6, oracle_text: "Return target creature to its owner's hand. You create a token that's a copy of that creature." }),
  makeCard({ name: "Ratadrabik of Urborg", type_line: "Legendary Creature — Zombie Wizard", mana_cost: "{2}{W}{B}", cmc: 4, power: "3", toughness: "3", oracle_text: "Vigilance, ward {2}\nOther Zombies you control have vigilance.\nWhenever another legendary creature you control dies, create a token that's a copy of that creature, except it's not legendary and it's a 2/2 black Zombie in addition to its other colors and types." }),
  makeCard({ name: "Miirym, Sentinel Wyrm", type_line: "Legendary Creature — Dragon Spirit", mana_cost: "{3}{G}{U}{R}", cmc: 6, power: "6", toughness: "6", oracle_text: "Flying, ward {2}\nWhenever another nontoken Dragon you control enters, create a token that's a copy of it, except the token isn't legendary." }),
  makeCard({ name: "Myrkul, Lord of Bones", type_line: "Legendary Creature — God", mana_cost: "{4}{W}{B}{G}", cmc: 7, power: "7", toughness: "5", oracle_text: "As long as your life total is less than or equal to half your starting life total, Myrkul has indestructible.\nWhenever another nontoken creature you control dies, you may exile it. If you do, create a token that's a copy of that card, except it's an enchantment and loses all other card types." }),
  makeCard({ name: "Monstrous Rage", type_line: "Instant", mana_cost: "{R}", cmc: 1, oracle_text: "Target creature gets +2/+0 until end of turn. Create a Monster Role token attached to it. (If you control another Role on it, put that one into the graveyard. Enchanted creature gets +1/+1 and has trample.)" }),
  makeCard({ name: "Cursed Courtier", type_line: "Creature — Human Noble", mana_cost: "{2}{W}", cmc: 3, power: "3", toughness: "3", oracle_text: "Lifelink\nWhen this creature enters, create a Cursed Role token attached to it. (Enchanted creature is 1/1.)" }),
  makeCard({ name: "Nanogene Conversion", type_line: "Sorcery", mana_cost: "{3}{U}", cmc: 4, oracle_text: "Choose target creature you control. Each other creature becomes a copy of that creature until end of turn, except it isn't legendary." }),
  makeCard({ name: "Sarkhan, Soul Aflame", type_line: "Legendary Creature — Human Shaman", mana_cost: "{1}{U}{R}", cmc: 3, power: "2", toughness: "4", oracle_text: "Dragon spells you cast cost {1} less to cast.\nWhenever a Dragon you control enters, you may have Sarkhan become a copy of it until end of turn, except its name is Sarkhan, Soul Aflame and it's legendary in addition to its other types." }),
  makeCard({ name: "Narcolepsy", type_line: "Enchantment — Aura", mana_cost: "{1}{U}", cmc: 2, oracle_text: "Enchant creature\nAt the beginning of each upkeep, if enchanted creature is untapped, tap it." }),
  makeCard({ name: "Avatar Kyoshi, Earthbender", type_line: "Legendary Creature — Human Avatar", mana_cost: "{5}{G}{G}{G}", cmc: 8, power: "6", toughness: "6", oracle_text: "During your turn, Avatar Kyoshi has hexproof.\nAt the beginning of combat on your turn, earthbend 8, then untap that land. (Target land you control becomes a 0/0 creature with haste that's still a land. Put eight +1/+1 counters on it. When it dies or is exiled, return it to the battlefield tapped.)" }),
  makeCard({ name: "First Responder", type_line: "Creature — Ogre Citizen", mana_cost: "{3}{G}", cmc: 4, power: "3", toughness: "3", oracle_text: "Vigilance\nAt the beginning of your end step, you may return another creature you control to its owner's hand, then put a number of +1/+1 counters equal to that creature's power on this creature." }),
  makeCard({ name: "Puresight Merrow", type_line: "Creature — Merfolk Wizard", mana_cost: "{W/U}{W/U}", cmc: 2, power: "2", toughness: "2", oracle_text: "{W/U}, {Q}: Look at the top card of your library. You may exile that card. ({Q} is the untap symbol.)" }),
  makeCard({ name: "Might of the Nephilim", type_line: "Instant", mana_cost: "{1}{G}", cmc: 2, oracle_text: "Target creature gets +2/+2 until end of turn for each of its colors." }),
  makeCard({ name: "Contraband Livestock", type_line: "Instant", mana_cost: "{1}{W}", cmc: 2, oracle_text: "Exile target creature, then roll a d20.\n1—9 | Its controller creates a 4/4 green Ox creature token.\n10—19 | Its controller creates a 2/2 green Boar creature token.\n20 | Its controller creates a 0/1 white Goat creature token." }),
  makeCard({ name: "Drakuseth, Maw of Flames", type_line: "Legendary Creature — Dragon", mana_cost: "{4}{R}{R}{R}", cmc: 7, power: "7", toughness: "7", oracle_text: "Flying\nWhenever Drakuseth attacks, Drakuseth deals 4 damage to any target and 3 damage to each of up to two other targets." }),
  makeCard({ name: "Warstorm Surge", type_line: "Enchantment", mana_cost: "{5}{R}", cmc: 6, oracle_text: "Whenever a creature you control enters, it deals damage equal to its power to any target." }),
  makeCard({ name: "Guardian Project", type_line: "Enchantment", mana_cost: "{3}{G}", cmc: 4, oracle_text: "Whenever a nontoken creature you control enters, if it doesn't have the same name as another creature you control or a creature card in your graveyard, draw a card." }),
  makeCard({ name: "Fathom Mage", type_line: "Creature — Human Wizard", mana_cost: "{2}{G}{U}", cmc: 4, power: "1", toughness: "1", oracle_text: "Evolve (Whenever a creature you control enters, if that creature has greater power or toughness than this creature, put a +1/+1 counter on this creature.)\nWhenever a +1/+1 counter is put on this creature, you may draw a card." }),
  makeCard({ name: "Aria of Flame", type_line: "Enchantment", mana_cost: "{2}{R}", cmc: 3, oracle_text: "When this enchantment enters, each opponent gains 10 life.\nWhenever you cast an instant or sorcery spell, put a verse counter on this enchantment, then it deals damage equal to the number of verse counters on it to target player or planeswalker." }),
  makeCard({ name: "Selfless Exorcist", type_line: "Creature — Human Cleric", mana_cost: "{3}{W}{W}", cmc: 5, power: "3", toughness: "4", oracle_text: "{T}: Exile target creature card from a graveyard. That card deals damage equal to its power to this creature." }),
  makeCard({ name: "Timothar, Baron of Bats", type_line: "Legendary Creature — Vampire Noble", mana_cost: "{4}{B}{B}", cmc: 6, power: "4", toughness: "4", oracle_text: "Ward—Discard a card.\nWhenever another nontoken Vampire you control dies, you may pay {1} and exile it. If you do, create a 1/1 black Bat creature token with flying. It gains \"When this token deals combat damage to a player, sacrifice it and return the exiled card to the battlefield tapped.\"" }),
  makeCard({ name: "Nexus of Becoming", type_line: "Artifact", mana_cost: "{6}", cmc: 6, oracle_text: "At the beginning of combat on your turn, draw a card. Then you may exile an artifact or creature card from your hand. If you do, create a token that's a copy of the exiled card, except it's a 3/3 Golem artifact creature in addition to its other types." }),
  makeCard({ name: "Tezzeret the Seeker", type_line: "Legendary Planeswalker — Tezzeret", mana_cost: "{3}{U}{U}", cmc: 5, loyalty: "4", oracle_text: "+1: Untap up to two target artifacts.\n−X: Search your library for an artifact card with mana value X or less, put it onto the battlefield, then shuffle.\n−5: Artifacts you control become artifact creatures with base power and toughness 5/5 until end of turn." }),
  makeCard({ name: "Majestic Metamorphosis", type_line: "Instant", mana_cost: "{2}{U}", cmc: 3, oracle_text: "Until end of turn, target artifact or creature becomes a 4/4 Angel artifact creature and gains flying.\nDraw a card." }),
  // --- helpers ---
  makeCard({ name: 'Bear', type_line: 'Creature — Bear', mana_cost: '{1}{G}', cmc: 2, power: '2', toughness: '2', colors: ['G'] }),
  makeCard({ name: 'Ogre', type_line: 'Creature — Ogre', mana_cost: '{3}{R}{G}', cmc: 5, power: '5', toughness: '5', colors: ['R', 'G'] }),
  makeCard({ name: 'Whelp', type_line: 'Creature — Dragon', mana_cost: '{0}', cmc: 0, power: '1', toughness: '1' }),
  makeCard({ name: 'Hero', type_line: 'Legendary Creature — Human', mana_cost: '{0}', cmc: 0, power: '3', toughness: '4' }),
  makeCard({ name: 'Leech Lite', type_line: 'Creature — Leech', mana_cost: '{0}', cmc: 0, power: '4', toughness: '4', oracle_text: 'Lifelink' }),
  makeCard({ name: 'Mimic Lite', type_line: 'Creature — Shapeshifter', mana_cost: '{0}', cmc: 0, power: '0', toughness: '0', oracle_text: 'You may have this creature enter as a copy of any creature on the battlefield.' }),
  makeCard({ name: 'Mourner Lite', type_line: 'Enchantment', mana_cost: '{0}', cmc: 0, oracle_text: 'Whenever a creature you control dies, you gain 1 life.' }),
  makeCard({ name: 'Goblin Mourner', type_line: 'Enchantment', mana_cost: '{0}', cmc: 0, oracle_text: 'Whenever a Goblin you control dies, you gain 1 life.' }),
  makeCard({ name: 'Manland Lite', type_line: 'Land', mana_cost: '', cmc: 0, oracle_text: "{R}: This land becomes a 2/1 red Goblin creature until end of turn. It's still a land." }),
  makeCard({ name: 'God Lite', type_line: 'Legendary Enchantment Creature — God', mana_cost: '{0}', cmc: 0, power: '5', toughness: '6', oracle_text: "As long as your devotion to white is less than five, God Lite isn't a creature." }),
  makeCard({ name: 'Vampire Lite', type_line: 'Creature — Vampire', mana_cost: '{0}', cmc: 0, power: '3', toughness: '3' }),
  makeCard({ name: 'Foundry Lite', type_line: 'Artifact Land', mana_cost: '', cmc: 0, oracle_text: '{T}: Add {R}.' }),
  makeCard({ name: 'Sword Lite', type_line: 'Legendary Artifact — Equipment', mana_cost: '{0}', cmc: 0, oracle_text: 'Equipped creature gets +1/+1.\nEquip {1}' }),
  makeCard({ name: 'Ruin Lite', type_line: 'Instant', mana_cost: '{0}', cmc: 0, oracle_text: 'Destroy target permanent.' }),
  makeCard({ name: 'Exile Lite', type_line: 'Instant', mana_cost: '{0}', cmc: 0, oracle_text: 'Exile target creature.' }),
  makeCard({ name: 'Doom Lite', type_line: 'Instant', mana_cost: '{0}', cmc: 0, oracle_text: 'Destroy target creature.' }),
  makeCard({ name: 'Toll Lite', type_line: 'Instant', mana_cost: '{0}', cmc: 0, oracle_text: "Destroy target creature. You gain life equal to its mana value." }),
];

const size = (g: GameState, id: string): number => chars(g, g.objects[id]!).power + chars(g, g.objects[id]!).toughness;
type Answer = (g: GameState) => ChoiceAnswer | undefined;
const yes: Answer = (g) => {
  const p = g.pending!;
  if (p.kind === 'may') return { kind: 'may', yes: true };
  if (p.kind === 'pay') return { kind: 'pay', pay: true };
  if (p.kind === 'choose_objects') return { kind: 'choose_objects', objects: p.candidates.slice(0, Math.max(1, p.min)) };
  // What enters as a copy copies the biggest creature there is.
  if (p.kind === 'as_enters') return { kind: 'as_enters', copy: [...p.candidates!].sort((a, b) => size(g, b) - size(g, a))[0]! };
  return undefined;
};

/** Everyone passes until the stack is empty; choices are answered by `answer`, or with yes. */
function settle(g: GameState, answer: Answer = yes): GameState {
  for (let i = 0; i < 80 && (g.stack.length || g.pending); i++) {
    if (g.pending) {
      const a = answer(g) ?? yes(g);
      if (!a) throw new Error(`no answer for ${g.pending.kind}`);
      g = act(g, { type: 'choose', player: g.pending.player, answer: a });
    } else g = act(g, { type: 'pass', player: g.priority! });
  }
  return g;
}
const obj = (object: string): Target => ({ kind: 'object', object });
const setup = (): GameState => {
  const g = toStep(start({ extra: CARDS }), 'main1', 'alice');
  for (const p of ['alice', 'bob']) g.players[p]!.pool = { W: 20, U: 20, B: 20, R: 20, G: 20, C: 20 };
  return g;
};
const cast = (g: GameState, name: string, ...targets: string[]): GameState =>
  act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', name, 'hand'), autoTap: true, ...(targets.length ? { targets: targets.map((t) => [obj(t)]) } : {}) });
const inPlay = (g: GameState, name: string): string[] => g.zones.battlefield.filter((id) => chars(g, g.objects[id]!).name === name);
const pt = (g: GameState, id: string): string => `${chars(g, g.objects[id]!).power}/${chars(g, g.objects[id]!).toughness}`;

describe('what a copy copies when the original has left (CR 608.2h, 707.2)', () => {
  it('Supplant Form: the creature it returned to a hand, as it last existed', () => {
    let g = setup();
    const ogre = give(g, 'bob', 'Ogre', 'battlefield');
    g = settle(cast(g, 'Supplant Form', ogre));
    expect(g.objects[ogre]!.zone).toBe('hand');
    const [token] = inPlay(g, 'Ogre');
    expect(g.objects[token!]).toMatchObject({ token: true, controller: 'alice' });
    expect(pt(g, token!)).toBe('5/5');
  });

  it('Supplant Form on a creature that had copied another: a copy of what it was, not of its card', () => {
    let g = setup();
    give(g, 'bob', 'Ogre', 'battlefield');
    g = settle(cast(g, 'Mimic Lite'));
    const mimic = inPlay(g, 'Ogre').find((id) => g.objects[id]!.controller === 'alice')!;
    g = settle(cast(g, 'Supplant Form', mimic));
    expect(g.cards[g.objects[mimic]!.card]!.name).toBe('Mimic Lite');
    expect(g.objects[mimic]!.zone).toBe('hand');
    expect(inPlay(g, 'Ogre').filter((id) => g.objects[id]!.token)).toHaveLength(1);
  });

  it('Ratadrabik: a legendary creature that died as a copy comes back as what it was', () => {
    let g = setup();
    give(g, 'alice', 'Ratadrabik of Urborg', 'battlefield');
    give(g, 'bob', 'Hero', 'battlefield');
    g = settle(cast(g, 'Mimic Lite'));
    const mimic = inPlay(g, 'Hero').find((id) => g.objects[id]!.controller === 'alice')!;
    expect(mimic).toBeDefined();
    g = settle(cast(g, 'Doom Lite', mimic));
    const token = inPlay(g, 'Hero').find((id) => g.objects[id]!.token)!;
    expect(chars(g, g.objects[token]!)).toMatchObject({ power: 2, toughness: 2, supertypes: [] });
  });

  it('Myrkul: "a copy of that card" is the card in exile, whatever it had been on the battlefield', () => {
    let g = setup();
    give(g, 'bob', 'Ogre', 'battlefield');
    g = settle(cast(g, 'Mimic Lite'));
    give(g, 'alice', 'Myrkul, Lord of Bones', 'battlefield');
    const mimic = inPlay(g, 'Ogre').find((id) => g.objects[id]!.controller === 'alice')!;
    // (The token could enter as a copy in its turn: it doesn't.)
    g = settle(cast(g, 'Doom Lite', mimic), (s) => (s.pending?.kind === 'as_enters' ? { kind: 'as_enters', copy: null } : undefined));
    expect(g.objects[mimic]!.zone).toBe('exile');
    const token = g.zones.battlefield.map((id) => g.objects[id]!).find((o) => o.token)!;
    expect(chars(g, token)).toMatchObject({ name: 'Mimic Lite', types: ['Enchantment'] });
  });

  it('Miirym: the Dragon was destroyed in response — its copy is made all the same', () => {
    let g = setup();
    give(g, 'alice', 'Miirym, Sentinel Wyrm', 'battlefield');
    g = cast(g, 'Whelp');
    g = passRound(g);
    const whelp = inPlay(g, 'Whelp')[0]!;
    expect(g.stack).toHaveLength(1);
    g = cast(g, 'Doom Lite', whelp);
    g = settle(g);
    expect(g.objects[whelp]!.zone).toBe('graveyard');
    expect(inPlay(g, 'Whelp').map((id) => Boolean(g.objects[id]!.token))).toEqual([true]);
  });

  it('the mana value of a creature that died as a copy is that of what it copied (CR 202.3)', () => {
    let g = setup();
    give(g, 'bob', 'Ogre', 'battlefield');
    g = settle(cast(g, 'Mimic Lite'));
    const mimic = inPlay(g, 'Ogre').find((id) => g.objects[id]!.controller === 'alice')!;
    const life = g.players.alice!.life;
    g = settle(cast(g, 'Toll Lite', mimic));
    expect(g.players.alice!.life).toBe(life + 5);
  });
});

describe('the creature a trigger is about has gone before it resolves (CR 608.2h)', () => {
  /** A creature enters, and is destroyed or exiled with what triggered still on the stack. */
  const gone = (watcher: string, creature: string, by = 'Doom Lite'): { g: GameState; watcher: string; before: GameState } => {
    const g = setup();
    const w = give(g, 'alice', watcher, 'battlefield');
    let s = passRound(cast(g, creature));
    for (let i = 0; s.pending && i < 5; i++) s = act(s, { type: 'choose', player: s.pending.player, answer: { kind: 'trigger_targets', targets: [[{ kind: 'player', player: 'bob' }]] } });
    expect(s.stack).toHaveLength(1);
    const before = s;
    s = settle(cast(s, by, inPlay(s, creature)[0]!));
    return { g: s, watcher: w, before };
  };

  it('Warstorm Surge: it deals its damage all the same, with the power and the lifelink it had', () => {
    const { g, before } = gone('Warstorm Surge', 'Leech Lite');
    expect(before.players.bob!.life - g.players.bob!.life).toBe(4);
    expect(g.players.alice!.life - before.players.alice!.life).toBe(4);
  });

  it('evolve compares with the power it had', () => {
    const { g, watcher } = gone('Fathom Mage', 'Leech Lite');
    expect(g.objects[watcher]!.counters['+1/+1']).toBe(1);
  });

  it('Guardian Project: the name it had is still no other creature of yours, unless it is in your graveyard', () => {
    const drew = (g: GameState): number => g.turnLog.drawn?.alice ?? 0;
    const quiet = drew(setup());
    expect(drew(gone('Guardian Project', 'Leech Lite', 'Exile Lite').g) - quiet).toBe(1);
    expect(drew(gone('Guardian Project', 'Leech Lite').g) - quiet).toBe(0);
  });
});

describe('"whenever a creature dies" asks what it was on the battlefield (CR 603.10a)', () => {
  const dies = (name: string, before: (g: GameState, id: string) => GameState = (g) => g): number => {
    let g = setup();
    give(g, 'alice', 'Mourner Lite', 'battlefield');
    const id = give(g, 'alice', name, 'battlefield');
    g = before(g, id);
    const life = g.players.alice!.life;
    g = settle(cast(g, 'Ruin Lite', id));
    expect(g.objects[id]!.zone).toBe('graveyard');
    return g.players.alice!.life - life;
  };
  const animate = (g: GameState, id: string): GameState => settle(act(g, { type: 'activate', player: 'alice', object: id, ability: 0, autoTap: true }));

  it('a land that had become a creature did, and one that had not did not', () => {
    expect(dies('Manland Lite', animate)).toBe(1);
    expect(dies('Manland Lite')).toBe(0);
  });

  it('a God without the devotion to be a creature did not', () => {
    expect(dies('God Lite')).toBe(0);
  });

  it('and of the kind it was: an animated land that was a Goblin is a Goblin that died', () => {
    let g = setup();
    give(g, 'alice', 'Goblin Mourner', 'battlefield');
    const land = give(g, 'alice', 'Manland Lite', 'battlefield');
    g = animate(g, land);
    const life = g.players.alice!.life;
    g = settle(cast(g, 'Ruin Lite', land));
    expect(g.players.alice!.life - life).toBe(1);
  });
});

describe('what "it" and "that creature" mean', () => {
  it('Monstrous Rage: the Role goes on the creature it was about, not on itself', () => {
    let g = setup();
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    g = settle(cast(g, 'Monstrous Rage', bear));
    const [role] = inPlay(g, 'Monster');
    expect(g.objects[role!]!.attachedTo?.id).toBe(bear);
    expect(pt(g, bear)).toBe('5/3');
  });

  it('Cursed Courtier enters and is cursed: a 1/1 with lifelink', () => {
    let g = setup();
    g = settle(cast(g, 'Cursed Courtier'));
    const [courtier] = inPlay(g, 'Cursed Courtier');
    expect(pt(g, courtier!)).toBe('1/1');
  });

  it('Nanogene Conversion: each other creature becomes the target, which stays legendary itself', () => {
    let g = setup();
    const hero = give(g, 'alice', 'Hero', 'battlefield');
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const ogre = give(g, 'bob', 'Ogre', 'battlefield');
    g = settle(cast(g, 'Nanogene Conversion', hero));
    for (const id of [bear, ogre]) expect(chars(g, g.objects[id]!)).toMatchObject({ name: 'Hero', power: 3, toughness: 4, supertypes: [] });
    expect(chars(g, g.objects[hero]!).supertypes).toEqual(['Legendary']);
    expect(g.objects[hero]!.zone).toBe('battlefield');
  });

  it('Sarkhan, Soul Aflame becomes a copy of the Dragon that entered, with his own name', () => {
    let g = setup();
    const sarkhan = give(g, 'alice', 'Sarkhan, Soul Aflame', 'battlefield');
    g = settle(cast(g, 'Whelp'));
    expect(chars(g, g.objects[sarkhan]!)).toMatchObject({ name: 'Sarkhan, Soul Aflame', power: 1, toughness: 1, subtypes: ['Dragon'], supertypes: ['Legendary'] });
  });

  it('Narcolepsy taps the enchanted creature, not itself', () => {
    let g = setup();
    const bear = give(g, 'bob', 'Bear', 'battlefield');
    const aura = give(g, 'alice', 'Narcolepsy', 'battlefield');
    g.objects[aura]!.attachedTo = { id: bear, zcc: g.objects[bear]!.zcc };
    g = settle(toStep(g, 'upkeep', 'bob'));
    expect(g.objects[bear]!.tapped).toBe(true);
    expect(g.objects[aura]!.tapped).toBe(false);
  });

  it('Avatar Kyoshi untaps the land she earthbent', () => {
    let g = setup();
    const kyoshi = give(g, 'alice', 'Avatar Kyoshi, Earthbender', 'battlefield');
    const land = give(g, 'alice', 'Forest', 'battlefield');
    g.objects[land]!.tapped = true;
    g.objects[kyoshi]!.tapped = true;
    while (g.step !== 'beginning_of_combat' || !g.stack.length) {
      if (g.pending?.kind === 'trigger_targets') g = act(g, { type: 'choose', player: 'alice', answer: { kind: 'trigger_targets', targets: [[obj(land)]] } });
      else g = act(g, { type: 'pass', player: g.priority! });
    }
    g = settle(g);
    expect(pt(g, land)).toBe('8/8');
    expect(g.objects[land]!.tapped).toBe(false);
    expect(g.objects[kyoshi]!.tapped).toBe(true);
  });

  it('First Responder counts the power of the creature it returned, as it was', () => {
    let g = setup();
    const responder = give(g, 'alice', 'First Responder', 'battlefield');
    const ogre = give(g, 'alice', 'Ogre', 'battlefield');
    g.objects[ogre]!.counters['+1/+1'] = 1;
    g = settle(toStep(g, 'end', 'alice'));
    expect(g.objects[ogre]!.zone).toBe('hand');
    expect(g.objects[responder]!.counters['+1/+1']).toBe(6);
  });

  it('Puresight Merrow may exile the card it looked at, not itself', () => {
    let g = setup();
    const merrow = give(g, 'alice', 'Puresight Merrow', 'battlefield');
    g.objects[merrow]!.tapped = true;
    const top = g.zones.library.alice![0]!;
    g = act(g, { type: 'activate', player: 'alice', object: merrow, ability: 0, autoTap: true });
    g = settle(g, (s) => (s.pending?.kind === 'choose_objects' ? { kind: 'choose_objects', objects: s.pending.candidates.slice(0, s.pending.max) } : undefined));
    expect(g.objects[top]!.zone).toBe('exile');
    expect(g.objects[merrow]!.zone).toBe('battlefield');
  });

  it("Might of the Nephilim counts the creature's colors, not its own", () => {
    let g = setup();
    const ogre = give(g, 'alice', 'Ogre', 'battlefield');
    g = settle(cast(g, 'Might of the Nephilim', ogre));
    expect(pt(g, ogre)).toBe('9/9');
  });

  it("Contraband Livestock: whatever the roll, it is the exiled creature's controller who creates the token", () => {
    const table = CARDS.find((c) => c.name === 'Contraband Livestock')!.faces[0]!.abilities[0]! as unknown as { effects: { table?: { effects: { who: unknown }[] }[] }[] };
    const rows = table.effects.at(-1)!.table!;
    expect(rows.map((r) => r.effects[0]!.who)).toEqual(Array(3).fill({ ref: 'controller_of', of: { ref: 'target', index: 0 } }));
  });

  it('Drakuseth: the two other targets are other targets (CR 115.3)', () => {
    let g = setup();
    const drakuseth = give(g, 'alice', 'Drakuseth, Maw of Flames', 'battlefield');
    const ogre = give(g, 'bob', 'Ogre', 'battlefield');
    const bear = give(g, 'bob', 'Bear', 'battlefield');
    g = passRound(toStep(g, 'beginning_of_combat'));
    g = act(g, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: drakuseth, target: { kind: 'player', player: 'bob' } }] } });
    expect(g.pending?.kind).toBe('trigger_targets');
    const aim = (...others: string[]) => ({ type: 'choose' as const, player: 'alice', answer: { kind: 'trigger_targets' as const, targets: [[obj(ogre)], others.map(obj)] } });
    expect(illegal(g, aim(ogre, bear))).toMatch(/different/);
    g = settle(act(g, aim(bear)));
    expect([g.objects[ogre]!.zone, g.objects[bear]!.zone]).toEqual(['battlefield', 'graveyard']);
    expect(g.objects[ogre]!.damage).toBe(4);
  });

  it('Aria of Flame deals as much as it has verse counters, not as many as the spell has', () => {
    let g = setup();
    const aria = give(g, 'alice', 'Aria of Flame', 'battlefield');
    g.objects[aria]!.counters.verse = 2;
    const bear = give(g, 'bob', 'Bear', 'battlefield');
    g = settle(cast(g, 'Doom Lite', bear), (s) => (s.pending?.kind === 'trigger_targets' ? { kind: 'trigger_targets', targets: [[{ kind: 'player', player: 'bob' }]] } : undefined));
    expect(g.objects[aria]!.counters.verse).toBe(3);
    expect(g.players.bob!.life).toBe(17);
  });

  it('Selfless Exorcist is dealt the damage by the card it exiled (CR 400.7j)', () => {
    let g = setup();
    const exorcist = give(g, 'alice', 'Selfless Exorcist', 'battlefield');
    const bear = give(g, 'bob', 'Bear', 'graveyard');
    g = settle(act(g, { type: 'activate', player: 'alice', object: exorcist, ability: 0, targets: [[obj(bear)]] }));
    expect(g.objects[bear]!.zone).toBe('exile');
    expect(g.objects[exorcist]!.damage).toBe(2);
  });

  it('Nexus of Becoming copies the card it has just exiled, each time', () => {
    let g = setup();
    give(g, 'alice', 'Nexus of Becoming', 'battlefield');
    const pick = (id: string): Answer => (s) => (s.pending?.kind === 'choose_objects' ? { kind: 'choose_objects', objects: [id] } : undefined);
    const combat = (s: GameState, id: string): GameState => {
      while (s.step !== 'beginning_of_combat' || !s.stack.length) s = act(s, { type: 'pass', player: s.priority! });
      return settle(s, pick(id));
    };
    g = combat(g, give(g, 'alice', 'Bear', 'hand'));
    g = toStep(toStep(g, 'main1', 'bob'), 'main1', 'alice');
    g = combat(g, give(g, 'alice', 'Ogre', 'hand'));
    expect(g.zones.battlefield.filter((id) => g.objects[id]!.token).map((id) => `${chars(g, g.objects[id]!).name} ${pt(g, id)}`)).toEqual(['Bear 3/3', 'Ogre 3/3']);
  });

  it('Timothar: the Bat brings back the Vampire it stands for', () => {
    let g = setup();
    give(g, 'alice', 'Timothar, Baron of Bats', 'battlefield');
    const vampire = give(g, 'alice', 'Vampire Lite', 'battlefield');
    g = settle(cast(g, 'Doom Lite', vampire));
    expect(g.objects[vampire]!.zone).toBe('exile');
    const bat = g.zones.battlefield.find((id) => g.objects[id]!.token)!;
    g.objects[bat]!.sick = false;
    g = passRound(toStep(g, 'beginning_of_combat'));
    g = act(g, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: bat, target: { kind: 'player', player: 'bob' } }] } });
    g = settle(toStep(g, 'main2'));
    expect(g.objects[vampire]!.zone).toBe('battlefield');
    expect(g.objects[vampire]!.tapped).toBe(true);
  });
});

describe('what becomes an artifact creature is still what it was (CR 205.1b)', () => {
  it('Tezzeret the Seeker: an artifact land stays a land, an Equipment an Equipment', () => {
    let g = setup();
    const tezzeret = give(g, 'alice', 'Tezzeret the Seeker', 'battlefield');
    g.objects[tezzeret]!.counters.loyalty = 5;
    const [land, sword] = [give(g, 'alice', 'Foundry Lite', 'battlefield'), give(g, 'alice', 'Sword Lite', 'battlefield')];
    g = settle(act(g, { type: 'activate', player: 'alice', object: tezzeret, ability: 2 }));
    expect(chars(g, g.objects[land]!).types.sort()).toEqual(['Artifact', 'Creature', 'Land']);
    expect(pt(g, land)).toBe('5/5');
    expect(chars(g, g.objects[sword]!)).toMatchObject({ subtypes: ['Equipment'], supertypes: ['Legendary'] });
  });

  it('Majestic Metamorphosis: a Bear becomes an Angel and stops being a Bear', () => {
    let g = setup();
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    g = settle(cast(g, 'Majestic Metamorphosis', bear));
    expect(chars(g, g.objects[bear]!).subtypes).toEqual(['Angel']);
    expect(pt(g, bear)).toBe('4/4');
  });
});

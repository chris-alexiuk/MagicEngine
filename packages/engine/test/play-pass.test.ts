import { describe, expect, it } from 'vitest';
import { legalActions, power, type Action, type GameState } from '../src/index.js';
import { act, give, illegal, toStep } from './helpers.js';
import { on, settle, vanilla, type Reply } from './cedh.js';
import { cast, DISCARD, free, game, hit, lands, no, onTop, pickNamed, tokens, use, yes, zone, type Kinds } from './printed.js';

/** Cards that let you play others from where they usually can't be played, and what they say of what is cast that way (CR 601.3), as printed. */
const at = (player: string) => ({ kind: 'player', player }) as never;
const life = (g: GameState, p = 'bob') => g.players[p as 'bob']!.life;
const mana = (g: GameState, n = 9, p = 'alice') => Object.assign(g.players[p as 'alice']!.pool, { W: n, U: n, B: n, R: n, G: n, C: n });
const pool = (g: GameState, p = 'alice') => Object.values(g.players[p as 'alice']!.pool).reduce((a, b) => a + b, 0);
const land = (g: GameState, object: string, player = 'alice') => act(g, { type: 'play_land', player, object } as Action);
const cant = (g: GameState, a: object) => expect(illegal(g, { player: 'alice', ...a } as Action)).toBeTruthy();
const bury = (g: GameState, ...names: string[]) => names.map((n) => give(g, 'alice', n, 'graveyard'));
const calm: Kinds = { ...DISCARD, declare_attackers: { kind: 'declare_attackers', attacks: [] }, declare_blockers: { kind: 'declare_blockers', blocks: [] } };
const turnOf = (g: GameState, player: string, step = 'main1', replies: Kinds = {}): GameState => {
  const turn = g.turn;
  return settle(g, { ...calm, ...replies }, (x) => x.turn > turn && x.active === player && x.step === step && !x.pending && !x.stack.length);
};
const offered = (g: GameState, object: string, player = 'alice') => legalActions(g, player as 'alice').some((a) => 'object' in a && a.object === object && (a.type === 'cast' || a.type === 'play_land'));
const SNOWY = vanilla('Snowy Peak', 'Snow Land — Mountain', '', '({T}: Add {R}.)');
const MILL = vanilla('Mill Two', 'Sorcery', '{0}', 'Each player mills two cards.');
const DEATH = vanilla('Death', 'Instant', '{0}', 'Destroy target permanent.');

describe('a card of a kind, from a zone', () => {
  it('One with the Multiverse: one spell each turn for nothing, from the hand or the top of the library', () => {
    let g = game(['One with the Multiverse']);
    give(g, 'alice', 'One with the Multiverse', 'battlefield');
    const [ogre] = onTop(g, 'alice', 'Ogre');
    const giant = give(g, 'alice', 'Giant', 'hand');
    cant(g, { type: 'cast', object: giant });
    g = settle(cast(g, 'alice', giant, { alt: 'pass' }));
    expect(zone(g, giant)).toBe('battlefield');
    // The top card may still be cast, for its cost.
    cant(g, { type: 'cast', object: ogre! });
    mana(g);
    g = settle(cast(g, 'alice', ogre!));
    expect([zone(g, ogre!), pool(g)]).toEqual(['battlefield', 54 - 3]);
    // On another player's turn there's no free one.
    g = turnOf(g, 'bob');
    cant(g, { type: 'cast', object: give(g, 'alice', 'Shock', 'hand'), alt: 'pass', targets: [[at('bob')]] });
    g = turnOf(g, 'alice');
    const [elf] = onTop(g, 'alice', 'Elf');
    g = settle(cast(g, 'alice', elf!, { alt: 'pass' }));
    expect(zone(g, elf!)).toBe('battlefield');
  });

  it('Omnipresence and Demon of Fate’s Design: another way to pay', () => {
    let g = game(['Omnipresence', "Demon of Fate's Design"]);
    give(g, 'alice', 'Omnipresence', 'battlefield');
    const demon = give(g, 'alice', "Demon of Fate's Design", 'battlefield');
    const [shrine, second, elf] = ['Shrine', 'Shrine', 'Elf'].map((x) => give(g, 'alice', x, 'hand'));
    // One creature: spells with mana value 1 or less are free.
    g = settle(cast(g, 'alice', elf!, { alt: 'pass' }));
    expect(zone(g, elf!)).toBe('battlefield');
    // Two creatures now, and the Shrine's mana value is 2: free as well, so nothing is paid.
    g = settle(cast(g, 'alice', shrine!, { alt: 'pass' }));
    expect(life(g, 'alice')).toBe(20);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Free Draw', 'hand')));
    g = settle(cast(g, 'alice', give(g, 'alice', 'Free Draw', 'hand')));
    void demon;
    expect(zone(g, second!)).toBe('hand');
  });

  it('Demon of Fate’s Design: an enchantment for life, once', () => {
    let g = game(["Demon of Fate's Design"]);
    give(g, 'alice', "Demon of Fate's Design", 'battlefield');
    const [one, two] = [give(g, 'alice', 'Shrine', 'hand'), give(g, 'alice', 'Shrine', 'hand')];
    cant(g, { type: 'cast', object: give(g, 'alice', 'Bear', 'hand'), alt: 'pass' });
    g = settle(cast(g, 'alice', one, { alt: 'pass' }));
    expect([zone(g, one), life(g, 'alice')]).toEqual(['battlefield', 18]);
    cant(g, { type: 'cast', object: two, alt: 'pass' });
  });

  it('Serra Paragon: a land or a small permanent, which is exiled when it dies', () => {
    let g = game(['Serra Paragon', DEATH]);
    give(g, 'alice', 'Serra Paragon', 'battlefield');
    const [forest, bear, giant] = bury(g, 'Forest', 'Bear', 'Giant');
    mana(g);
    cant(g, { type: 'cast', object: giant! });
    let h = settle(land(g, forest!));
    expect(zone(h, forest!)).toBe('battlefield');
    // One or the other, not both.
    cant(h, { type: 'cast', object: bear! });
    h = settle(cast(h, 'alice', give(h, 'alice', 'Death', 'hand'), { targets: [[on(forest!)]] }));
    expect([zone(h, forest!), life(h, 'alice')]).toEqual(['exile', 22]);
    // The ability goes with the spell to the permanent it becomes (CR 400.7a).
    h = settle(cast(g, 'alice', bear!));
    expect(zone(h, bear!)).toBe('battlefield');
    cant(h, { type: 'play_land', object: forest! });
    h = settle(cast(h, 'alice', give(h, 'alice', 'Death', 'hand'), { targets: [[on(bear!)]] }));
    expect([zone(h, bear!), life(h, 'alice')]).toEqual(['exile', 22]);
  });

  it('Coram: a land and a spell, of the cards milled this turn, whoever’s they are', () => {
    let g = game(['Coram, the Undertaker', MILL, 'Raul, Trouble Shooter']);
    give(g, 'alice', 'Coram, the Undertaker', 'battlefield');
    const [old] = bury(g, 'Bear');
    const [peak, elf] = onTop(g, 'bob', 'Mountain', 'Elf');
    const [bear, rock] = onTop(g, 'alice', 'Bear', 'Rock');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Mill Two', 'hand')));
    mana(g);
    expect([old!, peak!, elf!, bear!, rock!].map((x) => offered(g, x))).toEqual([false, true, true, true, true]);
    g = settle(land(g, peak!));
    expect(g.objects[peak!]!.controller).toBe('alice');
    g = settle(cast(g, 'alice', elf!));
    expect([zone(g, elf!), g.objects[elf!]!.controller]).toEqual(['battlefield', 'alice']);
    expect([bear!, rock!].map((x) => offered(g, x))).toEqual([false, false]);
    // Raul: one more, but only of your own.
    give(g, 'alice', 'Raul, Trouble Shooter', 'battlefield');
    expect([old!, bear!, rock!].map((x) => offered(g, x))).toEqual([false, true, true]);
    g = settle(cast(g, 'alice', rock!));
    expect(offered(g, bear!)).toBe(false);
  });

  it('Kagha: put there from the library, not from the battlefield', () => {
    let g = game(['Kagha, Shadow Archdruid', MILL, DEATH]);
    give(g, 'alice', 'Kagha, Shadow Archdruid', 'battlefield');
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const [shock, elf] = onTop(g, 'alice', 'Shock', 'Elf');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Mill Two', 'hand')));
    g = settle(cast(g, 'alice', give(g, 'alice', 'Death', 'hand'), { targets: [[on(bear)]] }));
    mana(g);
    expect([bear, shock!, elf!].map((x) => offered(g, x))).toEqual([false, false, true]);
  });

  it('Tinybones: cards an opponent owns, on your turn, with any mana', () => {
    let g = game(['Tinybones, Bauble Burglar']);
    give(g, 'alice', 'Tinybones, Bauble Burglar', 'battlefield');
    const [ogre, peak] = [give(g, 'bob', 'Ogre', 'exile'), give(g, 'bob', 'Mountain', 'exile')];
    const other = give(g, 'bob', 'Bear', 'exile');
    const mine = give(g, 'alice', 'Bear', 'exile');
    for (const x of [ogre, peak, mine]) g.objects[x]!.counters = { stash: 1 };
    Object.assign(g.players.alice!.pool, { G: 3 });
    expect([ogre, peak, other, mine].map((x) => offered(g, x))).toEqual([true, true, false, false]);
    g = settle(cast(g, 'alice', ogre));
    g = settle(land(g, peak));
    expect([zone(g, ogre), zone(g, peak)]).toEqual(['battlefield', 'battlefield']);
    const shock = give(g, 'bob', 'Shock', 'exile');
    g.objects[shock]!.counters = { stash: 1 };
    g = turnOf(g, 'bob');
    mana(g);
    expect(offered(g, shock)).toBe(false);
  });

  it('Into the Pit and Thundermane Dragon: the top card, at a price, and with haste', () => {
    let g = game(['Into the Pit', 'Thundermane Dragon']);
    const pit = give(g, 'alice', 'Into the Pit', 'battlefield');
    const rock = give(g, 'alice', 'Rock', 'battlefield');
    let [giant] = onTop(g, 'alice', 'Giant');
    mana(g);
    g = settle(cast(g, 'alice', giant!, { costs: { sacrifice: [rock] } }));
    expect([zone(g, giant!), zone(g, rock)]).toEqual(['battlefield', 'graveyard']);
    expect(g.effects.some((e) => JSON.stringify(e).includes('haste'))).toBe(false);
    g = game(['Into the Pit', 'Thundermane Dragon']);
    void pit;
    give(g, 'alice', 'Thundermane Dragon', 'battlefield');
    [giant] = onTop(g, 'alice', 'Ogre');
    mana(g);
    // Its power isn't 4 or greater.
    cant(g, { type: 'cast', object: giant! });
    [giant] = onTop(g, 'alice', 'Giant');
    g = settle(cast(g, 'alice', giant!));
    expect(zone(g, giant!)).toBe('battlefield');
    // CR 702.10: it can attack this turn.
    const s = settle(g, {}, (x) => x.pending?.kind === 'declare_attackers');
    expect((s.pending as { candidates?: string[] }).candidates ?? JSON.stringify(s.pending)).toContain(giant!);
  });
});

describe('the card itself, from the graveyard', () => {
  it('Tenacious Underdog: only for its blitz cost', () => {
    let g = game(['Tenacious Underdog']);
    const [dog] = bury(g, 'Tenacious Underdog');
    mana(g);
    cant(g, { type: 'cast', object: dog! });
    g = settle(cast(g, 'alice', dog!, { alt: 'blitz' }));
    expect([zone(g, dog!), life(g, 'alice'), pool(g)]).toEqual(['battlefield', 18, 54 - 4]);
    g = settle(g, calm, (x) => x.step === 'cleanup' || x.active === 'bob');
    expect(zone(g, dog!)).toBe('graveyard');
  });

  it('Worldheart Phoenix: for {W}{U}{B}{R}{G}, with two counters', () => {
    let g = game(['Worldheart Phoenix']);
    const [bird] = bury(g, 'Worldheart Phoenix');
    Object.assign(g.players.alice!.pool, { R: 9 });
    cant(g, { type: 'cast', object: bird! });
    mana(g, 1);
    g = settle(cast(g, 'alice', bird!));
    expect([zone(g, bird!), power(g, g.objects[bird!]!), g.players.alice!.pool.C, pool(g)]).toEqual(['battlefield', 4, 1, 1]);
    // From the hand it is cast as any card is, and without them.
    const other = give(g, 'alice', 'Worldheart Phoenix', 'hand');
    mana(g);
    g = settle(cast(g, 'alice', other));
    expect([power(g, g.objects[other]!), pool(g)]).toEqual([2, 54 - 4]);
  });
});

describe('leave for a while', () => {
  it('Urianger: what is exiled with him, for 2 less', () => {
    let g = game(['Urianger Augurelt']);
    const him = give(g, 'alice', 'Urianger Augurelt', 'battlefield');
    const [ogre, peak] = onTop(g, 'alice', 'Ogre', 'Mountain');
    const other = give(g, 'alice', 'Bear', 'exile');
    const untap = (x: GameState) => (x.objects[him]!.tapped = false);
    for (const card of [ogre!, peak!]) {
      g = settle(use(g, 'alice', him, /^Draw Arcanum/), { ...yes, choose_objects: pickNamed('Ogre', 'Mountain') });
      expect(zone(g, card)).toBe('exile');
      untap(g);
    }
    expect(offered(g, ogre!)).toBe(false);
    g = settle(use(g, 'alice', him, /^Play Arcanum/));
    Object.assign(g.players.alice!.pool, { R: 1 });
    expect([ogre!, peak!, other].map((x) => offered(g, x))).toEqual([true, true, false]);
    g = settle(cast(g, 'alice', ogre!));
    g = settle(land(g, peak!));
    expect([zone(g, ogre!), zone(g, peak!), life(g, 'alice')]).toEqual(['battlefield', 'battlefield', 24]);
  });

  it('Tarrian’s Journal: one creature, a Vampire with a finality counter', () => {
    let g = game(["Tarrian's Journal // The Tomb of Aclazotz", DEATH]);
    const book = give(g, 'alice', "Tarrian's Journal // The Tomb of Aclazotz", 'battlefield');
    g.objects[book]!.face = 1;
    const [bear, ogre] = bury(g, 'Bear', 'Ogre');
    mana(g);
    cant(g, { type: 'cast', object: bear! });
    g = settle(use(g, 'alice', book, /You may cast a creature spell/));
    g = settle(cast(g, 'alice', bear!));
    expect(g.objects[bear!]!.counters).toEqual({ finality: 1 });
    cant(g, { type: 'cast', object: ogre! });
    const [lord] = [give(g, 'alice', 'Death', 'hand')];
    g = settle(cast(g, 'alice', lord!, { targets: [[on(bear!)]] }));
    expect(zone(g, bear!)).toBe('exile');
  });

  it('Gwen Stacy: as long as you control her; Furious Rise: until the next', () => {
    let g = game(['Gwen Stacy // Ghost-Spider', 'Furious Rise', DEATH]);
    const [ogre] = onTop(g, 'alice', 'Ogre');
    mana(g);
    const gwen = give(g, 'alice', 'Gwen Stacy // Ghost-Spider', 'hand');
    g = settle(cast(g, 'alice', gwen));
    expect([zone(g, ogre!), offered(g, ogre!)]).toEqual(['exile', true]);
    // CR 611.2b: once she's gone, that is over, though she may come back.
    const h = settle(cast(g, 'alice', give(g, 'alice', 'Death', 'hand'), { targets: [[on(gwen)]] }));
    expect(offered(h, ogre!)).toBe(false);

    g = game(['Furious Rise']);
    give(g, 'alice', 'Furious Rise', 'battlefield');
    give(g, 'alice', 'Giant', 'battlefield');
    const [first, second] = onTop(g, 'alice', 'Bear', 'Elf');
    g = settle(g, calm, (x) => x.step === 'end' && !x.stack.length && zone(x, first!) === 'exile');
    g = turnOf(g, 'alice');
    mana(g);
    expect(offered(g, first!)).toBe(true);
    onTop(g, 'alice', 'Elf');
    g = settle(g, calm, (x) => x.active === 'bob');
    g = turnOf(g, 'alice');
    mana(g);
    expect(offered(g, first!)).toBe(false);
    void second;
  });

  it('Possibility Technician: only while you control a Kavu', () => {
    let g = game(['Possibility Technician', DEATH]);
    const [ogre] = onTop(g, 'alice', 'Ogre');
    mana(g);
    const kavu = give(g, 'alice', 'Possibility Technician', 'hand');
    g = settle(cast(g, 'alice', kavu));
    mana(g);
    expect(offered(g, ogre!)).toBe(true);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Death', 'hand'), { targets: [[on(kavu)]] }));
    mana(g);
    expect(offered(g, ogre!)).toBe(false);
    onTop(g, 'alice', 'Elf');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Possibility Technician', 'hand')));
    mana(g);
    expect(offered(g, ogre!)).toBe(true);
  });

  it('Elite Spellbinder: its owner may, for 2 more', () => {
    let g = game([free('Elite Spellbinder')]);
    g.zones.hand.bob = [];
    const bear = give(g, 'bob', 'Bear', 'hand');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Elite Spellbinder', 'hand')), { choose_objects: pickNamed('Bear') });
    expect(zone(g, bear)).toBe('exile');
    g = turnOf(g, 'bob');
    Object.assign(g.players.bob!.pool, { G: 3 });
    cant(g, { type: 'cast', object: bear, player: 'bob' });
    Object.assign(g.players.bob!.pool, { G: 4 });
    g = settle(cast(g, 'bob', bear));
    expect([zone(g, bear), pool(g, 'bob')]).toEqual(['battlefield', 0]);
  });

  it('The Ruinous Powers and Fires of Mount Doom: when you play one of them', () => {
    let g = game(['The Ruinous Powers', 'Fires of Mount Doom']);
    give(g, 'alice', 'The Ruinous Powers', 'battlefield');
    const [ogre] = onTop(g, 'bob', 'Forest', 'Ogre').slice(1);
    g = turnOf(g, 'alice', 'upkeep');
    expect(zone(g, ogre!)).toBe('exile');
    g = toStep(g, 'main1', 'alice');
    Object.assign(g.players.alice!.pool, { G: 3 });
    g = settle(cast(g, 'alice', ogre!));
    expect([zone(g, ogre!), life(g), life(g, 'alice')]).toEqual(['battlefield', 17, 20]);
    const fires = give(g, 'alice', 'Fires of Mount Doom', 'battlefield');
    const [peak] = onTop(g, 'alice', 'Mountain');
    mana(g);
    g = settle(use(g, 'alice', fires, /Exile the top card/));
    g = settle(land(g, peak!));
    expect([life(g), life(g, 'alice')]).toEqual([15, 18]);
  });

  it('Whispersteel Dagger: one creature card of that player’s, though it dies later', () => {
    let g = game(['Whispersteel Dagger', DEATH]);
    const [bear, dagger] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Whispersteel Dagger', 'battlefield')];
    g.objects[dagger]!.attachedTo = { id: bear, zcc: g.objects[bear]!.zcc };
    const [ogre, giant] = [give(g, 'bob', 'Ogre', 'graveyard'), give(g, 'bob', 'Giant', 'battlefield')];
    give(g, 'alice', 'Elf', 'graveyard');
    g = hit(g, 'bob', [bear]);
    expect(life(g)).toBe(16);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Death', 'hand'), { targets: [[on(giant)]] }));
    g = settle(g, calm, (x) => x.step === 'main2' && !x.pending && !x.stack.length);
    Object.assign(g.players.alice!.pool, { W: 9 });
    expect([ogre, giant].map((x) => offered(g, x))).toEqual([true, true]);
    g = settle(cast(g, 'alice', giant));
    expect([g.objects[giant]!.controller, offered(g, ogre)]).toEqual(['alice', false]);
  });

  it('Jorn’s back and Edgar: it enters tapped', () => {
    let g = game(['Jorn, God of Winter // Kaldring, the Rimestaff', 'Edgar, Master Machinist', SNOWY]);
    const staff = give(g, 'alice', 'Jorn, God of Winter // Kaldring, the Rimestaff', 'battlefield');
    g.objects[staff]!.face = 1;
    const [peak, rock] = bury(g, 'Snowy Peak', 'Rock');
    g = settle(use(g, 'alice', staff, /snow permanent card/, { targets: [[on(peak!)]] }));
    g = settle(land(g, peak!));
    expect([zone(g, peak!), g.objects[peak!]!.tapped]).toEqual(['battlefield', true]);
    give(g, 'alice', 'Edgar, Master Machinist', 'battlefield');
    mana(g);
    g = settle(cast(g, 'alice', rock!));
    expect([zone(g, rock!), g.objects[rock!]!.tapped]).toEqual(['battlefield', true]);
  });
});

describe('there and then', () => {
  it('Chandra: paying its costs, and it is exiled', () => {
    let g = game(['Chandra, Acolyte of Flame']);
    const her = give(g, 'alice', 'Chandra, Acolyte of Flame', 'battlefield');
    g.objects[her]!.counters = { loyalty: 4 };
    const [shock] = bury(g, 'Shock');
    Object.assign(g.players.alice!.pool, { R: 1 });
    g = settle(use(g, 'alice', her, /You may cast target instant/, { targets: [[on(shock!)]] }), { cast_free: { kind: 'cast_free', cast: true, targets: [[at('bob')]] } as Reply });
    expect([zone(g, shock!), life(g), pool(g)]).toEqual(['exile', 18, 0]);
  });

  it('Bilbo: an instant is exiled, an artifact that is countered isn’t', () => {
    const start = () => {
      const g = game(['Bilbo, Thief in the Night']);
      return { g, him: give(g, 'alice', 'Bilbo, Thief in the Night', 'battlefield') };
    };
    let { g, him } = start();
    const [shock] = bury(g, 'Shock', 'Bear');
    lands(g, 'alice', 1, 'Mountain');
    g = hit(g, 'bob', [him], { cast_free: { kind: 'cast_free', cast: true, targets: [[at('bob')]] } as Reply, choose_objects: pickNamed('Shock') });
    expect(zone(g, shock!)).toBe('exile');
    ({ g, him } = start());
    const [rock] = bury(g, 'Rock');
    lands(g, 'alice', 2);
    lands(g, 'bob', 2, 'Island');
    const no2 = give(g, 'bob', 'Counterspell', 'hand');
    let s = settle(g, {}, (x) => x.pending?.kind === 'declare_attackers');
    s = act(s, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: him, target: { kind: 'player', player: 'bob' } }] } } as Action);
    s = settle(s, { ...yes, choose_objects: pickNamed('Rock') }, (x) => x.stack.some((e) => (e as { object?: string }).object === rock) && x.priority === 'bob' && !x.pending);
    s = settle(cast(s, 'bob', no2, { targets: [[on(rock!)]] }), calm);
    expect(zone(s, rock!)).toBe('graveyard');
  });

  it('The Infamous Cruelclaw: a card is discarded, and no mana paid', () => {
    let g = game(['The Infamous Cruelclaw']);
    const him = give(g, 'alice', 'The Infamous Cruelclaw', 'battlefield');
    const [, giant] = onTop(g, 'alice', 'Forest', 'Giant');
    g.zones.hand.alice = [];
    const bear = give(g, 'alice', 'Bear', 'hand');
    g = hit(g, 'bob', [him], { ...yes, discard: (_p, x) => ({ kind: 'discard', objects: x.zones.hand.alice!.slice(0, 1) }) });
    expect([zone(g, giant!), zone(g, bear)]).toEqual(['battlefield', 'graveyard']);
  });

  it('Strago and Relm: a creature gains haste, and goes at the end of the turn', () => {
    let g = game(['Strago and Relm']);
    const them = give(g, 'alice', 'Strago and Relm', 'battlefield');
    const [, ogre] = onTop(g, 'bob', 'Forest', 'Ogre');
    mana(g);
    g = settle(use(g, 'alice', them, /Sketch and Lore/, { targets: [[at('bob')]] }), yes);
    expect([zone(g, ogre!), g.objects[ogre!]!.controller]).toEqual(['battlefield', 'alice']);
    g = hit(g, 'bob', [ogre!]);
    expect(life(g)).toBe(17);
    g = settle(g, calm, (x) => x.active === 'bob');
    expect(zone(g, ogre!)).toBe('graveyard');
  });

  it('Emet-Selch: once each turn, for all who lose life at a time', () => {
    let g = game(['Emet-Selch of the Third Seat', vanilla('Drain All', 'Instant', '{0}', 'Each opponent loses 1 life.')], { players: 3 });
    give(g, 'alice', 'Emet-Selch of the Third Seat', 'battlefield');
    const [shock, again] = bury(g, 'Shock', 'Shock');
    mana(g);
    const aim: Kinds = { trigger_targets: { kind: 'trigger_targets', targets: [[on(shock!)]] } as Reply };
    g = cast(g, 'alice', give(g, 'alice', 'Drain All', 'hand'));
    g = settle(g, { ...aim, ...no });
    // Not taken: it triggers again.
    g = settle(cast(g, 'alice', give(g, 'alice', 'Drain All', 'hand')), { ...aim, cast_free: { kind: 'cast_free', cast: true, targets: [[at('bob')]] } as Reply });
    expect([zone(g, shock!), life(g), life(g, 'carol')]).toEqual(['exile', 16, 18]);
    // Taken: not again this turn.
    g = settle(cast(g, 'alice', give(g, 'alice', 'Drain All', 'hand')));
    expect(zone(g, again!)).toBe('graveyard');
  });

  it('Scarlet Witch: one of the cards exiled face down with her', () => {
    let g = game(['Scarlet Witch, Chaotic Avenger']);
    const her = give(g, 'alice', 'Scarlet Witch, Chaotic Avenger', 'battlefield');
    const [rock, bear] = onTop(g, 'alice', 'Big Rock', 'Bear');
    g = hit(g, 'bob', [her], { ...yes, choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) });
    expect([zone(g, rock!), zone(g, bear!), g.objects[bear!]!.hiddenFor]).toEqual(['battlefield', 'exile', 'alice']);
  });

  it('Blightwing Bandit: the player whose turn it is', () => {
    let g = game(['Blightwing Bandit']);
    give(g, 'alice', 'Blightwing Bandit', 'battlefield');
    g = turnOf(g, 'bob');
    const [ogre] = onTop(g, 'bob', 'Ogre');
    g.priority = 'alice';
    const bolt = give(g, 'alice', 'Free Draw', 'hand');
    g = settle(cast(g, 'alice', bolt));
    expect([zone(g, ogre!), g.objects[ogre!]!.owner]).toEqual(['exile', 'bob']);
    g = turnOf(g, 'alice');
    Object.assign(g.players.alice!.pool, { G: 3 });
    g = settle(cast(g, 'alice', ogre!));
    expect(g.objects[ogre!]!.controller).toBe('alice');
  });

  it('Spelljack: the spell it countered, for nothing', () => {
    let g = game(['Spelljack']);
    mana(g, 9, 'alice');
    const giant = give(g, 'bob', 'Giant', 'hand');
    g = turnOf(g, 'bob');
    mana(g, 9, 'bob');
    g = cast(g, 'bob', giant);
    g = act(g, { type: 'pass', player: 'bob' } as Action);
    mana(g, 9, 'alice');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Spelljack', 'hand'), { targets: [[on(giant)]] }));
    expect(zone(g, giant)).toBe('exile');
    g = turnOf(g, 'alice');
    g = settle(cast(g, 'alice', giant));
    expect([zone(g, giant), g.objects[giant]!.controller]).toEqual(['battlefield', 'alice']);
  });
  void tokens;

  it('Storied Veteran: offered from the graveyard with nothing else giving leave, and it comes with a finality counter', () => {
    let g = game([free('Storied Veteran')]);
    const it = give(g, 'alice', 'Storied Veteran', 'graveyard');
    expect(offered(g, it)).toBe(true);
    g = settle(cast(g, 'alice', it));
    expect([zone(g, it), g.objects[it]!.counters.finality]).toEqual(['battlefield', 1]);
  });
});

import { describe, expect, it } from 'vitest';
import { chars, legalActions, power, toughness, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { on, settle, vanilla } from './cedh.js';
import { cast, DISCARD, game, hit, onTop, pickNamed, tap, tokens, use, yes, zone, type Kinds } from './printed.js';

/** Things done any number of times and as many after, libraries searched, mana for some costs only, what is done as something enters: cards as printed. */
const mana = (g: GameState, player = 'alice', n = 9) => Object.assign(g.players[player]!.pool, { W: n, U: n, B: n, R: n, G: n, C: n });
const n = (g: GameState, id: string, counter = '+1/+1') => g.objects[id]!.counters[counter] ?? 0;
const size = (g: GameState, id: string) => [power(g, g.objects[id]!), toughness(g, g.objects[id]!)];
const life = (g: GameState, player = 'alice') => g.players[player]!.life;
const field = (g: GameState, name: string, player = 'alice') => give(g, player, name, 'battlefield');
const has = (g: GameState, id: string, k: string) => chars(g, g.objects[id]!).keywords.some((x) => x.id === k);
const at = (...targets: object[][]): Kinds => ({ trigger_targets: { kind: 'trigger_targets', targets } as never });
const pay = (x: number): Kinds => ({ pay: { kind: 'pay', pay: x > 0, x } });
const spell = (g: GameState, name: string, more: object = {}, replies: Kinds = {}, by = 'alice') => settle(cast(g, by, give(g, by, name, 'hand'), more), replies);
const find = (...names: string[]): Kinds => ({
  search: (p, g) => ({ kind: 'search', objects: names.map((x) => (p as { candidates: string[] }).candidates.findLast((id) => g.cards[g.objects[id]!.card]!.name === x)!).filter(Boolean) }),
});
const offered = (g: GameState, object: string) => legalActions(g, 'alice').filter((a) => (a as { object?: string }).object === object);
const ISLANDS = vanilla('Island', 'Basic Land — Island', '', '({T}: Add {U}.)');

describe('any number of times, and then that many (CR 107.3, 603.12)', () => {
  it('the Adversaries: paid for as many times as you like, and nothing at none', () => {
    let g = game(['Intrepid Adversary', 'Spectral Adversary']);
    mana(g);
    g = spell(g, 'Intrepid Adversary', {}, pay(3));
    const [intrepid] = g.zones.battlefield.filter((x) => g.cards[g.objects[x]!.card]!.name === 'Intrepid Adversary');
    expect(n(g, intrepid!, 'valor')).toBe(3);
    // nine of each, less {1}{W} and three times {1}{W}
    expect(Object.values(g.players.alice!.pool).reduce((a, b) => a + b, 0)).toBe(54 - 8);
    const [bear, giant, ogre] = ['Bear', 'Giant', 'Ogre'].map((x) => field(g, x, 'bob'));
    let seen = 0;
    g = spell(g, 'Spectral Adversary', {}, { ...pay(2), trigger_targets: (p) => ((seen = (p as { prompts: { count: number }[] }).prompts[0]!.count), { kind: 'trigger_targets', targets: [[on(bear!), on(giant!)]] }) as never });
    expect([seen, g.objects[bear!]!.phasedOut, g.objects[giant!]!.phasedOut, g.objects[ogre!]!.phasedOut]).toEqual([2, expect.anything(), expect.anything(), undefined]);
    const before = g.zones.battlefield.length;
    g = spell(g, 'Spectral Adversary', {}, pay(0));
    expect(g.zones.battlefield.length).toBe(before + 1);
  });

  it('Ravenous Rotbelly: up to three Zombies, and each opponent as many creatures', () => {
    const zombie = vanilla('Zombie', 'Creature — Zombie', '{B}', '', { power: '2', toughness: '2' });
    let g = game(['Ravenous Rotbelly', zombie], { players: 3 });
    mana(g);
    for (let i = 0; i < 4; i++) field(g, 'Zombie');
    for (const p of ['bob', 'carol']) for (let i = 0; i < 3; i++) field(g, 'Bear', p);
    let most = 0;
    g = spell(g, 'Ravenous Rotbelly', {}, {
      choose_objects: (p) => ((most = (p as { max: number }).max), { kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 2) }),
      sacrifice: (p) => ({ kind: 'sacrifice', objects: (p as { candidates: string[] }).candidates.slice(0, (p as { count: number }).count) }),
    });
    const bears = (p: string) => g.zones.battlefield.filter((x) => g.objects[x]!.controller === p).length;
    expect([most, bears('bob'), bears('carol')]).toEqual([3, 1, 1]);
  });

  it('Swashbuckler Extraordinaire: up to as many targets as Treasures sacrificed; none, no ability', () => {
    let g = game(['Swashbuckler Extraordinaire']);
    const pirate = field(g, 'Swashbuckler Extraordinaire');
    for (let i = 0; i < 2; i++) g = spell(g, 'Treasure Maker');
    const [cat, bear] = [field(g, 'Cat'), field(g, 'Bear')];
    for (const x of [pirate, cat, bear]) Object.assign(g.objects[x]!, { sick: false });
    const all: Kinds = { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates }) };
    g = hit(g, 'bob', [cat, bear], { ...all, ...at([on(cat), on(bear)]) });
    g = settle(g, all, (x) => x.step === 'main2' && !x.pending && !x.stack.length);
    // 1 and 2 with double strike
    expect([life(g, 'bob'), tokens(g, 'alice', 'Treasure').length]).toEqual([14, 0]);
  });

  it('Galloping Lizrog: from any of your creatures, twice as many on it', () => {
    let g = game(['Galloping Lizrog']);
    mana(g);
    const [bear, cat] = [field(g, 'Bear'), field(g, 'Cat')];
    Object.assign(g.objects[bear]!.counters, { '+1/+1': 3 });
    Object.assign(g.objects[cat]!.counters, { '+1/+1': 1 });
    g = spell(g, 'Galloping Lizrog', {}, { choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options.includes('2') ? '2' : '1' }) });
    const [frog] = g.zones.battlefield.filter((x) => g.cards[g.objects[x]!.card]!.name === 'Galloping Lizrog');
    expect([n(g, bear), n(g, cat), n(g, frog!)]).toEqual([1, 0, 6]);
  });

  it('counters as a cost: Geistflame Reservoir says how many; Rasputin takes one or more', () => {
    let g = game(['Geistflame Reservoir', 'Rasputin, the Oneiromancer']);
    mana(g);
    const reservoir = field(g, 'Geistflame Reservoir');
    Object.assign(g.objects[reservoir]!.counters, { charge: 4 });
    g = settle(use(g, 'alice', reservoir, /that much damage/, { x: 3, targets: [[{ kind: 'player', player: 'bob' }]] }));
    expect([life(g, 'bob'), n(g, reservoir, 'charge')]).toEqual([17, 1]);
    const rasputin = field(g, 'Rasputin, the Oneiromancer');
    Object.assign(g.objects[rasputin]!, { sick: false, counters: { dream: 2 } });
    const pool = g.players.alice!.pool.C;
    expect(() => tap(g, 'alice', rasputin, { costs: { counters: 0 } })).toThrow();
    g = tap(g, 'alice', rasputin, { costs: { counters: 2 } });
    expect([g.players.alice!.pool.C - pool, n(g, rasputin, 'dream')]).toEqual([2, 0]);
  });

  it('Neheb: as many cards and as much {R}, which stays until the turn ends (CR 500.5)', () => {
    let g = game(['Neheb, Dreadhorde Champion']);
    const neheb = field(g, 'Neheb, Dreadhorde Champion');
    Object.assign(g.objects[neheb]!, { sick: false });
    const held = g.zones.hand.alice!.length;
    let count = 0;
    g = hit(g, 'bob', [neheb], { ...yes, choose_objects: (p) => { const l = (p as { candidates: string[] }).candidates.slice(0, 3); count = l.length; return { kind: 'choose_objects', objects: l }; } });
    expect(count).toBe(3);
    const later = settle(g, DISCARD, (x) => x.step === 'main2' && !x.pending && !x.stack.length);
    expect([later.zones.hand.alice!.length, later.players.alice!.restricted?.reduce((a, r) => a + (r.color === 'R' ? r.amount : 0), 0) ?? later.players.alice!.pool.R]).toEqual([held, 3]);
  });

  it('Landslide counts what was sacrificed; Territorial Aetherkite deals nothing for nothing', () => {
    let g = game(['Landslide', 'Territorial Aetherkite']);
    mana(g);
    for (let i = 0; i < 3; i++) field(g, 'Mountain');
    g = spell(g, 'Landslide', { targets: [[{ kind: 'player', player: 'bob' }]] }, { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 2) }) });
    expect(life(g, 'bob')).toBe(18);
    const [bear, giant] = [field(g, 'Bear', 'bob'), field(g, 'Giant')];
    g = spell(g, 'Territorial Aetherkite', {}, pay(2));
    expect([zone(g, bear), g.objects[giant]!.damage, g.players.alice!.counters?.energy ?? 0]).toEqual(['graveyard', 2, 0]);
  });

  it('Seasoned Cryomancer: only the nonland cards discarded count', () => {
    let g = game(['Seasoned Cryomancer']);
    mana(g);
    for (const x of ['Bear', 'Forest']) give(g, 'alice', x, 'hand');
    const [bear, giant] = [field(g, 'Bear', 'bob'), field(g, 'Giant', 'bob')];
    let most = 0;
    g = spell(g, 'Seasoned Cryomancer', {}, {
      discard: (p, s) => ({ kind: 'discard', objects: ['Bear', 'Forest'].map((x) => s.zones.hand[p.player as string]!.find((id) => s.cards[s.objects[id]!.card]!.name === x)!) }),
      trigger_targets: (p) => ((most = (p as { prompts: { count: number }[] }).prompts[0]!.count), { kind: 'trigger_targets', targets: [[on(giant)]] }) as never,
    });
    expect([most, g.objects[giant]!.tapped, n(g, giant, 'stun'), g.objects[bear]!.tapped]).toEqual([1, true, 1, false]);
  });

  it('Madame Null: life equal to its power, and as many counters', () => {
    let g = game(['Madame Null, Power Broker']);
    mana(g);
    field(g, 'Madame Null, Power Broker');
    g = spell(g, 'Ogre', {}, pay(1));
    const [ogre] = g.zones.battlefield.filter((x) => g.cards[g.objects[x]!.card]!.name === 'Ogre');
    expect([life(g), n(g, ogre!)]).toEqual([17, 3]);
  });
});

describe('searching a library (CR 701.23), and what then becomes of the card', () => {
  const lib = (g: GameState, ...names: string[]) => names.map((x) => give(g, 'alice', x, 'library'));

  it('Loyal Inventor: into the hand with an Assassin, otherwise it stays on top', () => {
    const assassin = vanilla('Killer', 'Creature — Assassin', '{B}');
    for (const with_ of [true, false]) {
      let g = game(['Loyal Inventor', assassin]);
      mana(g);
      if (with_) field(g, 'Killer');
      const [sword] = lib(g, 'Sword');
      g = spell(g, 'Loyal Inventor', {}, { ...yes, ...find('Sword') });
      expect(zone(g, sword!)).toBe(with_ ? 'hand' : 'library');
      if (!with_) expect(g.zones.library.alice![0]).toBe(sword);
    }
  });

  it('Guidelight Pathmaker: onto the battlefield if it costs 2 or less, or into the hand', () => {
    for (const [name, to] of [['Sword', 'battlefield'], ['Colossus', 'hand']] as const) {
      let g = game(['Guidelight Pathmaker', vanilla('Colossus', 'Artifact', '{7}')]);
      mana(g);
      const [card] = lib(g, name);
      g = spell(g, 'Guidelight Pathmaker', {}, { ...yes, ...find(name) });
      expect(zone(g, card!)).toBe(to);
    }
  });

  it('Secret Salvage: cards named as the exiled one is; Frostpyre Arcanist: as any in your graveyard', () => {
    let g = game(['Secret Salvage', 'Frostpyre Arcanist']);
    mana(g);
    const bear = give(g, 'alice', 'Bear', 'graveyard');
    const [a, b, giant] = lib(g, 'Bear', 'Bear', 'Giant');
    let offers: string[] = [];
    const all: Kinds = { search: (p) => ({ kind: 'search', objects: (offers = (p as { candidates: string[] }).candidates) }) };
    g = spell(g, 'Secret Salvage', { targets: [[on(bear)]] }, all);
    expect([zone(g, bear), zone(g, a!), zone(g, b!), zone(g, giant!)]).toEqual(['exile', 'hand', 'hand', 'library']);
    give(g, 'alice', 'Pain', 'graveyard');
    give(g, 'alice', 'Edict', 'graveyard');
    const [pain, edict, draw] = lib(g, 'Pain', 'Edict', 'Free Draw');
    g = spell(g, 'Frostpyre Arcanist', {}, { search: (p) => ({ kind: 'search', objects: (offers = (p as { candidates: string[] }).candidates).slice(0, 1) }) });
    expect(offers).toEqual(expect.arrayContaining([pain, edict]));
    expect(offers).not.toContain(draw);
  });

  it('Wild Pair: the same total power and toughness, of a creature cast from the hand', () => {
    const wall = vanilla('Low Wall', 'Creature — Wall', '{W}', '', { power: '0', toughness: '6' });
    let g = game(['Wild Pair', wall]);
    mana(g);
    field(g, 'Wild Pair');
    const [low, giant] = lib(g, 'Low Wall', 'Giant');
    g = spell(g, 'Ogre', {}, { ...yes, ...find('Low Wall') });
    expect([zone(g, low!), zone(g, giant!)]).toEqual(['battlefield', 'library']);
  });

  it('Sovereigns of Lost Alara: only an Aura that could enchant the attacker, attached to it', () => {
    const [wings, moat] = [vanilla('Wings', 'Enchantment — Aura', '{W}', 'Enchant creature\nEnchanted creature gets +2/+2.'), vanilla('Moat Ward', 'Enchantment — Aura', '{W}', 'Enchant land')];
    let g = game(['Sovereigns of Lost Alara', wings, moat]);
    field(g, 'Sovereigns of Lost Alara');
    const bear = field(g, 'Bear');
    Object.assign(g.objects[bear]!, { sick: false });
    const [aura, other] = lib(g, 'Wings', 'Moat Ward');
    let offers: string[] = [];
    g = hit(g, 'bob', [bear], { ...yes, search: (p) => ({ kind: 'search', objects: (offers = (p as { candidates: string[] }).candidates).slice(-1) }) });
    expect([offers.includes(aura!), offers.includes(other!)]).toEqual([true, false]);
    expect([g.objects[aura!]!.attachedTo?.id, zone(g, other!)]).toEqual([bear, 'library']);
    // exalted, and the Aura
    expect(life(g, 'bob')).toBe(20 - 5);
  });

  it('Embermouth Sentinel: on top, or onto the battlefield tapped with a Dragon', () => {
    for (const dragon of [false, true]) {
      let g = game(['Embermouth Sentinel', vanilla('Wyrm', 'Creature — Dragon', '{R}')]);
      mana(g);
      if (dragon) field(g, 'Wyrm');
      const [land] = lib(g, 'Mountain');
      g = spell(g, 'Embermouth Sentinel', {}, { ...yes, ...find('Mountain') });
      expect([zone(g, land!), g.objects[land!]!.tapped]).toEqual(dragon ? ['battlefield', true] : ['library', false]);
      if (!dragon) expect(g.zones.library.alice![0]).toBe(land);
    }
  });

  it('Conflux: one card for each color', () => {
    const five = ['White', 'Blue', 'Black', 'Red', 'Green'].map((x, i) => vanilla(x, 'Sorcery', `{${'WUBRG'[i]}}`));
    let g = game(['Conflux', ...five]);
    mana(g);
    const ids = lib(g, 'White', 'Blue', 'Black', 'Red', 'Green');
    g = spell(g, 'Conflux', {}, find('White', 'Blue', 'Black', 'Red', 'Green'));
    expect(ids.map((x) => zone(g, x))).toEqual(Array(5).fill('hand'));
  });

  it('Pyre of Heroes: a creature type of the one sacrificed, and one more mana value', () => {
    const [two, three] = [vanilla('Scout', 'Creature — Bear Scout', '{2}{G}'), vanilla('Grunt', 'Creature — Orc', '{2}{G}')];
    let g = game(['Pyre of Heroes', two, three]);
    mana(g);
    const pyre = field(g, 'Pyre of Heroes');
    const bear = field(g, 'Bear');
    const [scout, grunt] = lib(g, 'Scout', 'Grunt');
    let offers: string[] = [];
    g = settle(use(g, 'alice', pyre, /Search your library/, { costs: { sacrifice: [bear] } }), { search: (p) => ({ kind: 'search', objects: (offers = (p as { candidates: string[] }).candidates).slice(-1) }) });
    expect([offers.includes(grunt!), zone(g, scout!), zone(g, grunt!)]).toEqual([false, 'battlefield', 'library']);
  });

  it('Bitterheart Witch: a Curse attached to the player targeted', () => {
    const curse = vanilla('Hex', 'Enchantment — Aura Curse', '{B}', 'Enchant player\nAt the beginning of enchanted player\'s upkeep, that player loses 1 life.');
    let g = game(['Bitterheart Witch', curse]);
    const witch = field(g, 'Bitterheart Witch');
    const [hex] = lib(g, 'Hex');
    g = spell(g, 'Pain', { targets: [[on(witch)]] }, { ...yes, ...find('Hex'), ...at([{ kind: 'player', player: 'bob' }]) });
    expect([zone(g, hex!), g.objects[hex!]!.attachedToPlayer]).toEqual(['battlefield', 'bob']);
  });

  it('Muraganda Petroglyphs: creatures with no abilities, while they have none (CR 113)', () => {
    let g = game(['Muraganda Petroglyphs', vanilla('Flier', 'Creature — Bird', '{W}', 'Flying', { power: '1', toughness: '1' }), vanilla('Lift', 'Instant', '{0}', 'Target creature gains flying until end of turn.')]);
    field(g, 'Muraganda Petroglyphs');
    const [bear, bird] = [field(g, 'Bear'), field(g, 'Flier')];
    expect([size(g, bear), size(g, bird)]).toEqual([[4, 4], [1, 1]]);
    g = spell(g, 'Lift', { targets: [[on(bear)]] });
    expect([size(g, bear), has(g, bear, 'flying')]).toEqual([[2, 2], true]);
  });
});

describe('mana that can be spent on some things only (CR 106.6)', () => {
  it('Interdimensional Web Watch: spells from exile; Lord of the Forsaken: from your graveyard', () => {
    let g = game(['Interdimensional Web Watch', 'Lord of the Forsaken', vanilla('Back', 'Sorcery', '{2}', 'You gain 2 life.\nFlashback {C}')]);
    const lord = field(g, 'Lord of the Forsaken');
    const [hand, yard] = [give(g, 'alice', 'Back', 'hand'), give(g, 'alice', 'Back', 'graveyard')];
    g = tap(g, 'alice', lord);
    g = tap(g, 'alice', lord);
    g = tap(g, 'alice', lord);
    expect([offered(g, hand).some((a) => a.type === 'cast'), offered(g, yard).some((a) => a.type === 'cast')]).toEqual([false, true]);
    g = settle(cast(g, 'alice', yard, offered(g, yard).find((a) => a.type === 'cast')!));
    expect([life(g), g.players.alice!.restricted!.reduce((a, r) => a + r.amount, 0)]).toEqual([20 - 3 + 2, 2]);
  });

  it('Rosheen Meanderer: costs with {X} in them, of spells and of abilities', () => {
    const [blaze, hydra] = [vanilla('Blaze', 'Sorcery', '{X}{R}', 'Blaze deals X damage to any target.'), vanilla('Engine', 'Artifact', '{1}', '{X}: You gain X life.\n{1}: You lose 1 life.')];
    let g = game(['Rosheen Meanderer', blaze, hydra]);
    const rosheen = field(g, 'Rosheen Meanderer');
    Object.assign(g.objects[rosheen]!, { sick: false });
    const engine = field(g, 'Engine');
    const plain = give(g, 'alice', 'Sword', 'hand');
    g = tap(g, 'alice', rosheen);
    expect([offered(g, plain).length, offered(g, engine).map((a) => (a as { ability?: number }).ability)]).toEqual([0, [0]]);
    g = settle(act(g, { type: 'activate', player: 'alice', object: engine, ability: 0, x: 4 } as Action));
    expect([life(g), g.players.alice!.restricted?.length ?? 0]).toEqual([24, 0]);
  });

  it('Elfhame Druid: a spell as it is kicked; Freya Crescent: an equip ability', () => {
    const kick = vanilla('Boot', 'Sorcery', '{0}', 'Kicker {G}\nYou gain 1 life. If this spell was kicked, you gain 5 life instead.');
    let g = game(['Elfhame Druid', 'Freya Crescent', kick, vanilla('Plain Growth', 'Sorcery', '{G}', 'You gain 3 life.')]);
    const [druid, freya] = [field(g, 'Elfhame Druid'), field(g, 'Freya Crescent')];
    for (const x of [druid, freya]) Object.assign(g.objects[x]!, { sick: false });
    const [boot, growth] = [give(g, 'alice', 'Boot', 'hand'), give(g, 'alice', 'Plain Growth', 'hand')];
    const makes = (o: string) => g.cards[g.objects[o]!.card]!.faces[0]!.abilities.filter((a) => a.kind === 'activated' && a.mana).findIndex((a) => /kicked|equip/.test(a.text ?? ''));
    g = tap(g, 'alice', druid, { ability: makes(druid) });
    expect(offered(g, growth)).toEqual([]);
    const kicked = offered(g, boot).find((a) => (a as { extras?: string[] }).extras?.includes('kicker'));
    expect(kicked).toBeDefined();
    g = settle(act(g, kicked!));
    expect(life(g)).toBe(25);
    const [sword, bear] = [field(g, 'Sword'), field(g, 'Bear')];
    g.players.alice!.restricted = [];
    g = tap(g, 'alice', freya, { ability: makes(freya) });
    g = settle(act(g, offered(g, sword).find((a) => a.type === 'activate' && a.targets?.[0]?.some((t) => t.kind === 'object' && t.object === bear)) ?? ({ ...offered(g, sword)[0]!, targets: [[on(bear)]] } as Action)));
    expect(g.objects[sword]!.attachedTo?.id).toBe(bear);
  });

  it('Karfell Harbinger: to foretell a card', () => {
    let g = game(['Karfell Harbinger', vanilla('Omen', 'Creature — Bird', '{4}{U}', 'Foretell {U}')]);
    const [a, b] = [field(g, 'Karfell Harbinger'), field(g, 'Karfell Harbinger')];
    for (const x of [a, b]) Object.assign(g.objects[x]!, { sick: false });
    const omen = give(g, 'alice', 'Omen', 'hand');
    g = tap(tap(g, 'alice', a), 'alice', b);
    g = act(g, offered(g, omen).find((x) => x.type === 'foretell')!);
    expect(zone(g, omen)).toBe('exile');
  });
});

describe('done as it enters, before anything sees it (CR 614.12)', () => {
  it('Phylactery Lich: a counter on an artifact, or it is sacrificed at once', () => {
    let g = game(['Phylactery Lich']);
    mana(g);
    const sword = field(g, 'Sword');
    g = spell(g, 'Phylactery Lich', {}, { choose_objects: pickNamed('Sword') });
    const lich = () => g.zones.battlefield.filter((x) => g.cards[g.objects[x]!.card]!.name === 'Phylactery Lich').length;
    expect([n(g, sword, 'phylactery'), lich()]).toEqual([1, 1]);
    g = game(['Phylactery Lich']);
    mana(g);
    g = spell(g, 'Phylactery Lich');
    expect(lich()).toBe(0);
  });

  it('Neverwinter Hydra: X dice, and as many counters as they show', () => {
    let g = game(['Neverwinter Hydra']);
    mana(g);
    g = spell(g, 'Neverwinter Hydra', { x: 3 });
    const [hydra] = g.zones.battlefield.filter((x) => g.cards[g.objects[x]!.card]!.name === 'Neverwinter Hydra');
    expect(n(g, hydra!)).toBeGreaterThanOrEqual(3);
    expect(n(g, hydra!)).toBeLessThanOrEqual(18);
  });

  it("Rescuer Sphinx may return a permanent for a counter; Dragon's Disciple reveals a Dragon or has one", () => {
    let g = game(['Rescuer Sphinx', "Dragon's Disciple", vanilla('Wyrm', 'Creature — Dragon', '{R}')]);
    mana(g);
    const sword = field(g, 'Sword');
    g = spell(g, 'Rescuer Sphinx', {}, { ...yes, choose_objects: pickNamed('Sword') });
    const named = (name: string) => g.zones.battlefield.filter((x) => g.cards[g.objects[x]!.card]!.name === name);
    expect([zone(g, sword), n(g, named('Rescuer Sphinx')[0]!)]).toEqual(['hand', 1]);
    g = spell(g, "Dragon's Disciple", {}, yes);
    expect(n(g, named("Dragon's Disciple")[0]!)).toBe(0);
    field(g, 'Wyrm');
    g = spell(g, "Dragon's Disciple", {}, yes);
    expect(named("Dragon's Disciple").map((x) => n(g, x)).sort()).toEqual([0, 1]);
  });

  it('Urborg Lhurgoyf: three cards milled for each kick, so it lives', () => {
    let g = game(['Urborg Lhurgoyf']);
    mana(g);
    onTop(g, 'alice', 'Bear', 'Bear', 'Giant', 'Ogre', 'Cat', 'Bear');
    const card = give(g, 'alice', 'Urborg Lhurgoyf', 'hand');
    g = settle(cast(g, 'alice', card, { kicked: true }));
    const [lhurgoyf] = g.zones.battlefield.filter((x) => g.cards[g.objects[x]!.card]!.name === 'Urborg Lhurgoyf');
    expect(g.zones.graveyard.alice!.length).toBe(6);
    expect(size(g, lhurgoyf!)).toEqual([6, 7]);
  });

  it('Living Lore is as big as the card exiled costs; Overlaid Terrain takes your lands', () => {
    let g = game(['Living Lore', 'Overlaid Terrain', ISLANDS]);
    mana(g);
    give(g, 'alice', 'Costly', 'graveyard');
    g = spell(g, 'Living Lore', {}, { choose_objects: pickNamed('Costly') });
    const [lore] = g.zones.battlefield.filter((x) => g.cards[g.objects[x]!.card]!.name === 'Living Lore');
    expect(size(g, lore!)).toEqual([3, 3]);
    for (let i = 0; i < 2; i++) field(g, 'Forest');
    g = spell(g, 'Overlaid Terrain');
    expect(g.zones.battlefield.filter((x) => g.objects[x]!.controller === 'alice' && chars(g, g.objects[x]!).types.includes('Land'))).toEqual([]);
  });
});

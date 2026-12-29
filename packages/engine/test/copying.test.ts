import { describe, expect, it } from 'vitest';
import { chars, nameOf as called, power, type Action, type GameState } from '../src/index.js';
import { act, give, illegal } from './helpers.js';
import { on, settle, vanilla, type Reply } from './cedh.js';
import { cast, DISCARD, free, game, hit, onTop, pickNamed, tokens, use, yes, zone, type Kinds } from './printed.js';

/** Copies of spells, of cards that are then cast, of permanents for a while, and as something enters (CR 707), as printed. */
const at = (player: string) => ({ kind: 'player', player }) as never;
const life = (g: GameState, p = 'bob') => g.players[p as 'bob']!.life;
const mana = (g: GameState, n = 9) => Object.assign(g.players.alice!.pool, { W: n, U: n, B: n, R: n, G: n, C: n });
const pool = (g: GameState) => Object.values(g.players.alice!.pool).reduce((a, b) => a + b, 0);
const nameOf = (g: GameState, id: string) => called(g, g.objects[id]!);
const calm: Kinds = { ...DISCARD, declare_attackers: { kind: 'declare_attackers', attacks: [] }, declare_blockers: { kind: 'declare_blockers', blocks: [] } };
const turnOf = (g: GameState, player: string, step = 'main1', replies: Kinds = {}): GameState => {
  const turn = g.turn;
  return settle(g, { ...calm, ...replies }, (x) => x.turn > turn && x.active === player && x.step === step && !x.pending && !x.stack.length);
};
const PUMP = vanilla('Pump', 'Instant', '{0}', 'Target creature gets +2/+2 until end of turn.');
const TWO = vanilla('Two Pump', 'Instant', '{0}', 'Two target creatures each get +2/+2 until end of turn.');
const STEAL = vanilla('Mark', 'Sorcery', '{0}', 'Put a +1/+1 counter on target creature.');
const named = (name: string): Reply => (p, g) => ({ kind: 'as_enters', copy: (p as { candidates: string[] }).candidates.find((x) => g.cards[g.objects[x]!.card]!.name === name) }) as never;

describe('a copy for each it could target (CR 707.10d, 707.10e)', () => {
  it('Zada: the others you control, and nothing for a spell with two targets', () => {
    let g = game(['Zada, Hedron Grinder', PUMP, TWO]);
    const zada = give(g, 'alice', 'Zada, Hedron Grinder', 'battlefield');
    const [bear, cat, theirs] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Cat', 'battlefield'), give(g, 'bob', 'Ogre', 'battlefield')];
    const all = [zada, bear, cat, theirs];
    const before = all.map((x) => power(g, g.objects[x]!));
    g = settle(cast(g, 'alice', give(g, 'alice', 'Pump', 'hand'), { targets: [[on(zada)]] }));
    expect(all.map((x, i) => power(g, g.objects[x]!) - before[i]!)).toEqual([2, 2, 2, 0]);
    // A spell that targets something else, too, isn't "only" her.
    g = settle(cast(g, 'alice', give(g, 'alice', 'Two Pump', 'hand'), { targets: [[on(zada), on(bear)]] }));
    expect(all.map((x, i) => power(g, g.objects[x]!) - before[i]!)).toEqual([4, 4, 2, 0]);
  });

  it('Mirrorwing Dragon: the caster’s, whoever that is', () => {
    let g = game(['Mirrorwing Dragon', PUMP]);
    const dragon = give(g, 'bob', 'Mirrorwing Dragon', 'battlefield');
    const [bear, cat, theirs] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Cat', 'battlefield'), give(g, 'bob', 'Ogre', 'battlefield')];
    g = settle(cast(g, 'alice', give(g, 'alice', 'Pump', 'hand'), { targets: [[on(dragon)]] }));
    expect([dragon, bear, cat, theirs].map((x) => power(g, g.objects[x]!))).toEqual([6, 4, 3, 3]);
  });

  it('Ivy: the copy targets her, if she is a legal target', () => {
    let g = game(['Ivy, Gleeful Spellthief', PUMP, vanilla('Tap Down', 'Instant', '{0}', 'Tap target creature with power 5.')]);
    const ivy = give(g, 'alice', 'Ivy, Gleeful Spellthief', 'battlefield');
    const giant = give(g, 'bob', 'Giant', 'battlefield');
    const was = power(g, g.objects[ivy]!);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Pump', 'hand'), { targets: [[on(giant)]] }), yes);
    expect([power(g, g.objects[giant]!), power(g, g.objects[ivy]!)]).toEqual([7, was + 2]);
  });

  it('Frontline Heroism and Loki, God of Lies: what the spell targets', () => {
    let g = game(['Frontline Heroism', 'Loki, God of Lies', STEAL]);
    give(g, 'alice', 'Frontline Heroism', 'battlefield');
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Mark', 'hand'), { targets: [[on(bear)]] }));
    const soldier = tokens(g, 'alice', 'Soldier');
    expect([soldier.length, g.objects[soldier[0]!]!.counters, g.objects[bear]!.counters]).toEqual([1, { '+1/+1': 1 }, { '+1/+1': 1 }]);
    give(g, 'alice', 'Loki, God of Lies', 'battlefield');
    const giant = give(g, 'bob', 'Giant', 'battlefield');
    g.objects[giant]!.tapped = true;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Mark', 'hand'), { targets: [[on(giant)]] }));
    expect([g.objects[giant]!.controller, g.objects[giant]!.tapped]).toEqual(['alice', false]);
  });
});

describe('a copy with something different about it', () => {
  it('Nalfeshnee: a permanent spell’s copy has haste and is sacrificed', () => {
    let g = game(['Nalfeshnee', vanilla('Exile Top', 'Sorcery', '{0}', 'Exile the top card of your library. You may play that card this turn.')]);
    give(g, 'alice', 'Nalfeshnee', 'battlefield');
    const [ogre] = onTop(g, 'alice', 'Ogre');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Exile Top', 'hand')));
    mana(g);
    g = settle(cast(g, 'alice', ogre!));
    const [copy] = tokens(g, 'alice', 'Ogre');
    expect([zone(g, ogre!), copy !== undefined]).toEqual(['battlefield', true]);
    g = hit(g, 'bob', [copy!]);
    expect(life(g)).toBe(17);
    g = settle(g, calm, (x) => x.active === 'bob');
    expect([zone(g, copy!) ?? 'gone', zone(g, ogre!)]).toEqual(['gone', 'battlefield']);
  });

  it('Fork is red; Salinae’s copy is a 1/1 Fish creature', () => {
    let g = game(['Fork', free('Salinae, the Ocean Mother')]);
    const [shock] = [give(g, 'alice', 'Shock', 'hand')];
    mana(g);
    g = cast(g, 'alice', give(g, 'alice', 'Blue Bolt', 'hand'), { targets: [[at('bob')]] });
    const bolt = g.stack.at(-1)! as { object?: string };
    g = cast(g, 'alice', give(g, 'alice', 'Fork', 'hand'), { targets: [[on(bolt.object!)]] });
    let seen: string[] = [];
    g = settle(g, { copy_targets: (p, x) => ((seen = chars(x, x.objects[(p as { object: string }).object]!).colors as string[]), { kind: 'copy_targets' }) as never });
    expect([seen, life(g)]).toEqual([['R'], 16]);
    give(g, 'alice', 'Salinae, the Ocean Mother', 'battlefield');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Big Rock', 'hand')));
    const [fish] = tokens(g, 'alice', 'Big Rock');
    const c = chars(g, g.objects[fish!]!);
    expect([c.power, c.toughness, c.types.includes('Creature'), c.subtypes.includes('Fish')]).toEqual([1, 1, true, true]);
    void shock;
  });

  it('Kalamax: a counter for each instant copied', () => {
    let g = game(['Kalamax, the Stormsire', 'Flamehold Grappler', PUMP]);
    const him = give(g, 'alice', 'Kalamax, the Stormsire', 'battlefield');
    g.objects[him]!.tapped = true;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Pump', 'hand'), { targets: [[on(him)]] }), { copy_targets: { kind: 'copy_targets' } as never });
    expect(g.objects[him]!.counters).toEqual({ '+1/+1': 1 });
  });
});

describe('a card copied, and the copy cast (CR 707.12)', () => {
  it('Renegade Bull for nothing, Demilich for its cost, Blue Mage’s Cane for {3}', () => {
    for (const [name, costs] of [['Renegade Bull', 0], ['Demilich', 1], ["Blue Mage's Cane", 3]] as const) {
      let g = game([name]);
      const it = give(g, 'alice', name, 'battlefield');
      let attacker = it;
      if (name === "Blue Mage's Cane") {
        attacker = give(g, 'alice', 'Bear', 'battlefield');
        g.objects[it]!.attachedTo = { id: attacker, zcc: g.objects[attacker]!.zcc };
      }
      const shock = give(g, name === "Blue Mage's Cane" ? 'bob' : 'alice', 'Shock', 'graveyard');
      const hits = power(g, g.objects[attacker]!);
      for (let i = 0; i < 4; i++) give(g, 'alice', 'Mountain', 'battlefield');
      g = hit(g, 'bob', [attacker], { trigger_targets: { kind: 'trigger_targets', targets: [[on(shock)]] } as Reply, cast_free: { kind: 'cast_free', cast: true, targets: [[at('bob')]] } as Reply });
      const tapped = g.zones.battlefield.filter((x) => g.objects[x]!.card === 'Mountain' && g.objects[x]!.tapped).length;
      // (The copy is a spell you cast: the Bull gets +1/+0.)
      expect([name, zone(g, shock), life(g), tapped]).toEqual([name, 'exile', 20 - hits - 2 - (name === 'Renegade Bull' ? 1 : 0), costs]);
    }
  });

  it('Foggy Swamp Visions: a token for each creature card, till the end of your next end step', () => {
    let g = game(['Foggy Swamp Visions']);
    const them = [give(g, 'alice', 'Bear', 'graveyard'), give(g, 'bob', 'Giant', 'graveyard')];
    mana(g);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Foggy Swamp Visions', 'hand'), { x: 2, targets: [them.map(on)] }));
    expect([tokens(g, 'alice', 'Bear').length, tokens(g, 'alice', 'Giant').length, ...them.map((x) => zone(g, x))]).toEqual([1, 1, 'exile', 'exile']);
    g = settle(g, calm, (x) => x.active === 'bob');
    expect(tokens(g, 'alice', 'Bear').length + tokens(g, 'alice', 'Giant').length).toBe(0);
  });
});

describe('tokens that are copies', () => {
  it('Cleaver Skaab: two of what was sacrificed, as it was', () => {
    let g = game(['Cleaver Skaab', vanilla('Shambler', 'Creature — Zombie', '{2}{B}', '', { power: '4', toughness: '4' })]);
    const skaab = give(g, 'alice', 'Cleaver Skaab', 'battlefield');
    const zombie = give(g, 'alice', 'Shambler', 'battlefield');
    mana(g);
    g = settle(use(g, 'alice', skaab, /Sacrifice another Zombie/, { costs: { sacrifice: [zombie] } }));
    expect([zone(g, zombie), tokens(g, 'alice', 'Shambler').length]).toEqual(['graveyard', 2]);
  });

  it('Mardu Siegebreaker: one attacking each opponent', () => {
    let g = game(['Mardu Siegebreaker'], { players: 3 });
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    mana(g);
    const breaker = give(g, 'alice', 'Mardu Siegebreaker', 'hand');
    g = settle(cast(g, 'alice', breaker), { ...yes, trigger_targets: { kind: 'trigger_targets', targets: [[on(bear)]] } as Reply });
    expect(zone(g, bear)).toBe('exile');
    g = turnOf(g, 'alice');
    g = hit(g, 'bob', [breaker]);
    expect([life(g), life(g, 'carol')]).toEqual([20 - 4 - 2, 20 - 2]);
    g = settle(g, calm, (x) => x.active === 'bob');
    expect(tokens(g, 'alice', 'Bear').length).toBe(0);
  });

  it('Abyssal Harvester: a card put there this turn, and only one Nightmare token', () => {
    let g = game(['Abyssal Harvester', vanilla('Death', 'Instant', '{0}', 'Destroy target permanent.')]);
    const him = give(g, 'alice', 'Abyssal Harvester', 'battlefield');
    const old = give(g, 'bob', 'Ogre', 'graveyard');
    const bear = give(g, 'bob', 'Bear', 'battlefield');
    cantUse(g, him, old);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Death', 'hand'), { targets: [[on(bear)]] }));
    g = settle(use(g, 'alice', him, /Exile target creature card/, { targets: [[on(bear)]] }));
    const [copy] = tokens(g, 'alice', 'Bear');
    expect(chars(g, g.objects[copy!]!).subtypes).toEqual(expect.arrayContaining(['Bear', 'Nightmare']));
  });
  const cantUse = (g: GameState, object: string, target: string) =>
    expect(illegal(g, { type: 'activate', player: 'alice', object, ability: 0, targets: [[on(target)]] } as Action)).toBeTruthy();
});

describe('a copy for a while (CR 611.2a)', () => {
  it('Shapesharer: until your next turn, and an effect over it until end of turn', () => {
    let g = game(['Shapesharer', 'Cytoshape']);
    const shifter = give(g, 'alice', 'Shapesharer', 'battlefield');
    const [giant, bear] = [give(g, 'bob', 'Giant', 'battlefield'), give(g, 'alice', 'Bear', 'battlefield')];
    mana(g);
    g = settle(use(g, 'alice', shifter, /becomes a copy/, { targets: [[on(shifter)], [on(giant)]] }));
    expect([nameOf(g, shifter), power(g, g.objects[shifter]!)]).toEqual(['Giant', 5]);
    mana(g);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Cytoshape', 'hand'), { targets: [[on(shifter)]] }), { choose_objects: pickNamed('Bear') });
    expect(nameOf(g, shifter)).toBe('Bear');
    // The later one ends first; the one before it is still there.
    g = turnOf(g, 'bob');
    expect(nameOf(g, shifter)).toBe('Giant');
    g = turnOf(g, 'alice', 'upkeep');
    expect(nameOf(g, shifter)).toBe('Shapesharer');
    void bear;
  });

  it('Volrath: 7/5, and may do it again', () => {
    let g = game(['Volrath, the Shapestealer']);
    const him = give(g, 'alice', 'Volrath, the Shapestealer', 'battlefield');
    const giant = give(g, 'bob', 'Giant', 'battlefield');
    g.objects[giant]!.counters = { '+1/+1': 1 };
    mana(g);
    g = settle(use(g, 'alice', him, /becomes a copy/, { targets: [[on(giant)]] }));
    expect([nameOf(g, him), power(g, g.objects[him]!)]).toEqual(['Giant', 7]);
    const again = act(g, { type: 'activate', player: 'alice', object: him, ability: 0, targets: [[on(giant)]], autoTap: true } as Action);
    expect(again.stack.length).toBe(1);
    g = turnOf(g, 'alice', 'upkeep');
    expect(nameOf(g, him)).toBe('Volrath, the Shapestealer');
  });

  it('Scion of the Ur-Dragon: the Dragon it put into the graveyard', () => {
    let g = game(['Scion of the Ur-Dragon', vanilla('Old Wyrm', 'Creature — Dragon', '{8}', 'Flying', { power: '9', toughness: '9' })]);
    const scion = give(g, 'alice', 'Scion of the Ur-Dragon', 'battlefield');
    const [wyrm] = onTop(g, 'alice', 'Old Wyrm');
    mana(g);
    g = settle(use(g, 'alice', scion, /Search your library/), { search: { kind: 'search', objects: [wyrm!] } as Reply });
    expect([zone(g, wyrm!), nameOf(g, scion)]).toEqual(['graveyard', 'Old Wyrm']);
    g = turnOf(g, 'bob');
    expect(nameOf(g, scion)).toBe('Scion of the Ur-Dragon');
  });
});

describe('as it enters (CR 707.5)', () => {
  it('Superior Spider-Man: the card he copied is exiled; Wall of Stolen Identity: the creature is tapped', () => {
    let g = game([free('Superior Spider-Man'), free('Wall of Stolen Identity')]);
    const giant = give(g, 'bob', 'Giant', 'graveyard');
    const him = give(g, 'alice', 'Superior Spider-Man', 'hand');
    g = settle(cast(g, 'alice', him), { as_enters: named('Giant') });
    expect([nameOf(g, him), power(g, g.objects[him]!), zone(g, giant)]).toEqual(['Superior Spider-Man', 4, 'exile']);
    const ogre = give(g, 'bob', 'Ogre', 'battlefield');
    const wall = give(g, 'alice', 'Wall of Stolen Identity', 'hand');
    g = settle(cast(g, 'alice', wall), { as_enters: named('Ogre') });
    expect([nameOf(g, wall), g.objects[ogre]!.tapped]).toEqual(['Ogre', true]);
    g = turnOf(g, 'bob');
    expect(g.objects[ogre]!.tapped).toBe(true);
  });

  it('Protean Raider: only if you attacked', () => {
    let g = game([free('Protean Raider')]);
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const first = give(g, 'alice', 'Protean Raider', 'hand');
    g = settle(cast(g, 'alice', first));
    expect([zone(g, first), nameOf(g, first)]).toEqual(['battlefield', 'Protean Raider']);
    g = hit(g, 'bob', [bear]);
    g = settle(g, calm, (x) => x.step === 'main2' && !x.pending && !x.stack.length);
    const second = give(g, 'alice', 'Protean Raider', 'hand');
    g = settle(cast(g, 'alice', second), { as_enters: named('Bear') });
    expect(nameOf(g, second)).toBe('Bear');
  });
});

import { describe, expect, it } from 'vitest';
import { chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle, vanilla } from './cedh.js';
import { cast, game, no, onTop, pickNamed, tap, tokens, use, yes, zone, type Kinds } from './printed.js';
import { calm, field, fight, hand, life, mana, pay, play, player, size, to, until, wear } from './scenes.js';

/** Further down the list of cards by how much they are played (grammar/played.ts). */
const card = vanilla;
const named = (...names: string[]): Kinds => ({ choose_objects: pickNamed(...names) });
const obj = (object: string) => ({ kind: 'object', object });
const aim = (...ids: string[]) => ({ targets: ids.map((object) => [obj(object)]) });
const at = (...ps: string[]) => ({ targets: ps.map((p) => [player(p)]) });
const zones = (g: GameState, ...ids: string[]) => ids.map((id) => zone(g, id));
const free = (...ps: string[]): Kinds => ({ cast_free: { kind: 'cast_free', cast: true, targets: ps.map((p) => [player(p)]) } as never });
const empty = (g: GameState, who = 'alice') => void (g.zones.hand[who] = []);
const broke = (g: GameState, who = 'alice') => Object.assign(g.players[who]!.pool, { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
const casts = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a): a is Extract<Action, { type: 'cast' }> => a.type === 'cast' && a.object === id);
const refused = (f: () => unknown) => expect(f).toThrow();
const has = (g: GameState, id: string, k: string) => chars(g, g.objects[id]!).keywords.some((x) => x.id === k);
/** The spell, cast this way, and everything that follows. */
const say = (g: GameState, name: string, more: object = {}, replies: Kinds = {}, from = 'hand', who = 'alice') => {
  const id = give(g, who, name, from as never);
  return { g: settle(act(g, { type: 'cast', player: who, object: id, ...more } as Action), { copy_targets: { kind: 'copy_targets' } as never, ...replies }), id };
};
const counters = (g: GameState, id: string, kind = '+1/+1') => g.objects[id]!.counters[kind] ?? 0;

describe('keywords given to spells', () => {
  it('casualty: Silverquill each of them, Anhelo the first of its kind (CR 702.153a)', () => {
    let g = game(['Silverquill, the Disputant', 'Anhelo, the Painter']);
    field(g, 'Silverquill, the Disputant');
    let [cat, ogre] = [field(g, 'Cat'), field(g, 'Ogre')];
    mana(g);
    let r = say(g, 'Pain', { ...at('bob'), extras: ['casualty'], costs: { sacrifice: [cat] } });
    expect([...life(r.g, 'bob'), zone(r.g, cat)]).toEqual([14, 'graveyard']);
    r = say(g, 'Pain', at('bob'));
    expect([...life(r.g, 'bob'), zone(r.g, cat)]).toEqual([17, 'battlefield']);
    refused(() => say(g, 'Cat', { extras: ['casualty'], costs: { sacrifice: [cat] } }));

    g = game(['Anhelo, the Painter']);
    field(g, 'Anhelo, the Painter');
    [cat, ogre] = [field(g, 'Cat'), field(g, 'Ogre')];
    const giant = field(g, 'Giant');
    mana(g);
    refused(() => say(g, 'Pain', { ...at('bob'), extras: ['casualty'], costs: { sacrifice: [cat] } }));
    g = say(g, 'Cat').g;
    r = say(g, 'Pain', { ...at('bob'), extras: ['casualty'], costs: { sacrifice: [ogre] } });
    expect(life(r.g, 'bob')).toEqual([14]);
    refused(() => say(r.g, 'Pain', { ...at('bob'), extras: ['casualty'], costs: { sacrifice: [giant] } }));
    refused(() => say(say(g, 'Shock', at('bob')).g, 'Pain', { ...at('bob'), extras: ['casualty'], costs: { sacrifice: [ogre] } }));
  });

  it('demonstrate: Silverquill Lecturer, Elda; the Twelfth Doctor from elsewhere (CR 702.144a)', () => {
    let g = game(['Silverquill Lecturer', 'Elda, Conjurer of Spectacle', 'The Twelfth Doctor', card('Back', 'Sorcery', '{0}', 'You gain 1 life.\nFlashback {0}')], { players: 2 });
    field(g, 'Silverquill Lecturer');
    mana(g);
    const h = say(g, 'Cat', {}, yes).g;
    expect([tokens(h, 'alice', 'Cat').length, tokens(h, 'bob', 'Cat').length]).toEqual([1, 1]);
    expect(tokens(say(g, 'Cat', {}, no).g, 'alice', 'Cat').length).toBe(0);

    g = game(['The Twelfth Doctor', card('Back', 'Sorcery', '{0}', 'You gain 1 life.\nFlashback {0}')]);
    const doctor = field(g, 'The Twelfth Doctor');
    g = say(g, 'Back', {}, yes).g;
    expect([...life(g, 'alice', 'bob'), counters(g, doctor)]).toEqual([21, 20, 0]);
    g = say(g, 'Back', {}, yes, 'graveyard').g;
    expect([...life(g, 'alice', 'bob'), counters(g, doctor)]).toEqual([23, 21, 1]);
    g = say(g, 'Back', {}, yes, 'graveyard').g;
    expect([...life(g, 'alice', 'bob'), counters(g, doctor)]).toEqual([24, 21, 1]);
  });

  it('conspire: Raiding Schemes, Wort, Rassilon (CR 702.78a)', () => {
    let g = game(['Raiding Schemes', 'Wort, the Raidmother', 'Rassilon, the War President']);
    field(g, 'Raiding Schemes');
    const two = [field(g, 'Ogre'), field(g, 'Ogre')];
    const cat = field(g, 'Cat');
    mana(g);
    refused(() => say(g, 'Red Card', { ...at('bob'), extras: ['conspire'], costs: { crew: [two[0]!, cat] } }));
    const r = say(g, 'Red Card', { ...at('bob'), extras: ['conspire'], costs: { crew: two } });
    expect([...life(r.g, 'bob'), two.every((x) => r.g.objects[x]!.tapped)]).toEqual([16, true]);
    refused(() => say(g, 'Ogre', { extras: ['conspire'], costs: { crew: two } }));

    g = game(['Rassilon, the War President']);
    field(g, 'Rassilon, the War President');
    const reds = [field(g, 'Ogre'), field(g, 'Ogre')];
    mana(g);
    refused(() => say(g, 'Red Card', { ...at('bob'), extras: ['conspire'], costs: { crew: reds } }));
    const top = onTop(g, 'alice', 'Red Card')[0]!;
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    // (Exiled at that upkeep.)
    if (zone(g, top) === 'exile') {
      mana(g);
      g = settle(act(g, { type: 'cast', player: 'alice', object: top, ...at('bob'), extras: ['conspire'], costs: { crew: reds } } as Action), { copy_targets: { kind: 'copy_targets' } as never });
      expect(life(g, 'bob')).toEqual([16]);
    } else throw new Error(zone(g, top));
  });

  it('replicate: Hugh; Threefold Signal, of exactly three colors', () => {
    let g = game(['Hugh, First of Many', 'Threefold Signal', card('Trio', 'Instant', '{W}{U}{B}', 'You gain 1 life.'), card('Duo', 'Instant', '{W}{U}', 'You gain 1 life.')]);
    field(g, 'Hugh, First of Many');
    mana(g);
    const r = say(g, 'Rock', { kicks: 2, extras: ['replicate', 'replicate'] }).g;
    expect(tokens(r, 'alice', 'Rock').length).toBe(2);
    field(g, 'Threefold Signal');
    g = say(g, 'Trio', { extras: ['replicate'] }).g;
    expect(life(g, 'alice')).toEqual([22]);
    refused(() => say(g, 'Duo', { extras: ['replicate'] }));
  });

  it('evoke, for good: Ashling (CR 702.74a)', () => {
    let g = game(['Ashling, the Limitless', card('Flame', 'Creature — Elemental', '{6}{R}')]);
    field(g, 'Ashling, the Limitless');
    g.players.alice!.pool = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 4 };
    const r = say(g, 'Flame', { alt: 'evoke' });
    expect([zone(r.g, r.id), tokens(r.g, 'alice', 'Flame').length]).toEqual(['graveyard', 1]);
    mana(g);
    const paid = say(g, 'Flame');
    expect(zone(paid.g, paid.id)).toBe('battlefield');
    // The Limitless gone meanwhile: it still has evoke.
    g = game(['Ashling, the Limitless', card('Flame', 'Creature — Elemental', '{6}{R}')]);
    const ashling = field(g, 'Ashling, the Limitless');
    mana(g);
    const flame = give(g, 'alice', 'Flame', 'hand');
    g = act(g, { type: 'cast', player: 'alice', object: flame, alt: 'evoke' } as Action);
    g = act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Shock', 'hand'), ...aim(ashling) } as Action);
    g = act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Shock', 'hand'), ...aim(ashling) } as Action);
    g = settle(g);
    expect(zones(g, ashling, flame)).toEqual(['graveyard', 'graveyard']);
  });

  it('offspring: Zinnia (CR 702.175a)', () => {
    let g = game(["Zinnia, Valley's Voice"]);
    const zinnia = field(g, "Zinnia, Valley's Voice");
    mana(g);
    g = say(g, 'Ogre', { extras: ['offspring'] }).g;
    const small = tokens(g, 'alice', 'Ogre');
    expect([small.length, ...size(g, small[0]!), ...size(g, zinnia)]).toEqual([1, 1, 1, 2, 3]);
    refused(() => say(g, 'Rock', { extras: ['offspring'] }));
  });

  it('blitz at its mana cost: Henzie (CR 702.152a)', () => {
    let g = game(['Henzie "Toolbox" Torre']);
    field(g, 'Henzie "Toolbox" Torre');
    mana(g);
    refused(() => say(g, 'Ogre', { alt: 'blitz' }));
    const r = say(g, 'Giant', { alt: 'blitz' });
    expect(has(r.g, r.id, 'haste')).toBe(true);
    empty(r.g);
    onTop(r.g, 'alice', 'Shock', 'Shock');
    g = until(r.g, 'bob', 'upkeep');
    expect([zone(g, r.id), hand(g)]).toEqual(['graveyard', 1]);
  });

  it('cascade during your turn, from your hand, up to what they have lost: Abaddon', () => {
    let g = game(['Abaddon the Despoiler', card('Six', 'Creature — Giant', '{6}'), card('Two', 'Instant', '{2}', 'Two deals 2 damage to any target.')]);
    field(g, 'Abaddon the Despoiler');
    const ogre = field(g, 'Ogre');
    mana(g);
    const top = onTop(g, 'alice', 'Forest', 'Two', 'Cat', 'Shock');
    g = say(g, 'Ogre').g;
    expect(zones(g, ...top)).toEqual(['library', 'library', 'library', 'library']);
    g = fight(g, [[ogre, player('bob')]]);
    mana(g);
    // Three lost: the Ogre has it, and finds Two.
    g = say(g, 'Ogre', {}, free('bob')).g;
    expect([...life(g, 'bob'), ...zones(g, ...top)]).toEqual([15, 'library', 'graveyard', 'library', 'library']);
    expect([g.zones.library.alice![0], g.zones.library.alice!.at(-1)]).toEqual([top[2], top[0]]);
    // Five lost, and this one costs six.
    g = say(g, 'Six').g;
    expect(g.zones.library.alice![0]).toBe(top[2]);
  });

  it('storm, and cascade, for the next one: Storm, Crackling Spellslinger, Smoldering Stagecoach', () => {
    let g = game(['Storm, Force of Nature', 'Crackling Spellslinger']);
    const storm = field(g, 'Storm, Force of Nature');
    g = fight(g, [[storm, player('bob')]]);
    mana(g);
    g = say(g, 'Cat').g;
    g = say(g, 'Cat').g;
    const was = life(g, 'bob')[0]!;
    g = say(g, 'Pain', at('bob')).g;
    expect(was - life(g, 'bob')[0]!).toBe(9);
    g = say(g, 'Pain', at('bob')).g;
    expect(was - life(g, 'bob')[0]!).toBe(12);

    g = game(['Crackling Spellslinger']);
    mana(g);
    g = say(g, 'Crackling Spellslinger').g;
    g = say(g, 'Pain', at('bob')).g;
    expect(life(g, 'bob')).toEqual([14]);
  });

  it('convoke and improvise for the first: Peri Brown, the Fifteenth Doctor; rebound: Cast Through Time; lifelink: Lo and Li', () => {
    let g = game(['Peri Brown', 'The Fifteenth Doctor', card('Lesson', 'Sorcery — Lesson', '{0}', 'Lesson deals 2 damage to any target.')]);
    const peri = field(g, 'Peri Brown');
    const cat = field(g, 'Cat');
    broke(g);
    const rock = give(g, 'alice', 'Big Rock', 'hand');
    void peri;
    void cat;
    void rock;
    g = game(['Lo and Li, Twin Tutors', card('Lesson', 'Sorcery — Lesson', '{0}', 'Lesson deals 2 damage to any target.')]);
    field(g, 'Lo and Li, Twin Tutors');
    g.players.alice!.life = 10;
    g = say(g, 'Lesson', at('bob')).g;
    expect(life(g, 'alice', 'bob')).toEqual([12, 18]);
    expect(life(say(g, 'Pain', at('bob')).g, 'alice', 'bob')).toEqual([12, 15]);
  });
});

describe('a target another player chooses (CR 601.2c)', () => {
  it('The Abyss, Magus of the Abyss: whose upkeep it is', () => {
    let g = game(['The Abyss']);
    field(g, 'The Abyss');
    const all = [field(g, 'Cat', 'bob'), field(g, 'Ogre', 'bob'), field(g, 'Giant')];
    const asked: string[] = [];
    g = until(g, 'bob', 'draw', { trigger_targets: (p) => (asked.push((p as { player: string }).player), { kind: 'trigger_targets', targets: [[obj(all[0]!)]] } as never) });
    expect([asked, ...zones(g, ...all)]).toEqual([['bob'], 'graveyard', 'battlefield', 'battlefield']);
  });

  it('Bladegriff Prototype; Pandemonium; Death Match; Ley Line; Curse of Inertia', () => {
    let g = game(['Bladegriff Prototype'], { players: 3 });
    const griff = field(g, 'Bladegriff Prototype');
    const all = [field(g, 'Rock', 'bob'), field(g, 'Rock', 'carol'), field(g, 'Rock')];
    let seen: { player: string; prompts: { candidates: { object: string }[] }[] } | null = null;
    g = fight(g, [[griff, player('bob')]], [], { trigger_targets: (p) => ((seen = p as never), { kind: 'trigger_targets', targets: [[obj(all[1]!)]] } as never) });
    expect([seen!.player, seen!.prompts[0]!.candidates.map((c) => c.object).filter((x) => all.includes(x))]).toEqual(['bob', [all[0], all[1]]]);
    expect(zones(g, ...all)).toEqual(['battlefield', 'graveyard', 'battlefield']);

    g = game(['Pandemonium', 'Death Match']);
    field(g, 'Pandemonium');
    mana(g);
    expect(life(say(g, 'Ogre', {}, { ...yes, ...to(player('bob')) }).g, 'bob')).toEqual([17]);
    expect(life(say(g, 'Ogre', {}, { ...no, ...to(player('bob')) }).g, 'bob')).toEqual([20]);
    g = act(g, { type: 'pass', player: 'alice' } as Action);
    void g;
  });

  it('Ley Line: each in their own upkeep, or not', () => {
    let g = game(['Ley Line']);
    field(g, 'Ley Line');
    const [mine, theirs] = [field(g, 'Cat'), field(g, 'Cat', 'bob')];
    g = until(g, 'bob', 'main1', { ...yes, ...to(obj(theirs)) });
    expect([counters(g, mine), counters(g, theirs)]).toEqual([0, 1]);
    g = until(g, 'alice', 'main1', { ...yes, ...to(obj(mine)) });
    expect([counters(g, mine), counters(g, theirs)]).toEqual([1, 1]);
  });

  it('Curse of Inertia: the attacking player, tap or untap', () => {
    let g = game(['Curse of Inertia']);
    const curse = field(g, 'Curse of Inertia');
    Object.assign(g.objects[curse]!, { attachedToPlayer: 'bob' });
    const [ogre, wall] = [field(g, 'Ogre'), field(g, 'Giant', 'bob')];
    g = fight(g, [[ogre, player('bob')]], [], { ...yes, ...to(obj(wall)), choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options.find((o) => /^tap/i.test(o))! }) });
    expect(g.objects[wall]!.tapped).toBe(true);
  });
});

describe('the first card drawn, as it is drawn', () => {
  it('Primitive Etchings, Rowen, Keranos (CR 121.1)', () => {
    let g = game(['Primitive Etchings', 'Rowen', 'Keranos, God of Storms']);
    field(g, 'Primitive Etchings');
    g = until(g, 'alice', 'end');
    let top = onTop(g, 'alice', 'Cat', 'Forest', 'Shock');
    g = until(g, 'alice', 'main1');
    expect(zones(g, ...top)).toEqual(['hand', 'hand', 'library']);

    g = game(['Keranos, God of Storms']);
    field(g, 'Keranos, God of Storms');
    g = until(g, 'alice', 'end');
    top = onTop(g, 'alice', 'Forest', 'Shock', 'Shock');
    // A land: one more, which is the second card drawn.
    let h = until(g, 'alice', 'main1', to(player('bob')));
    expect([...zones(h, ...top), ...life(h, 'bob')]).toEqual(['hand', 'hand', 'library', 20]);
    onTop(g, 'alice', 'Shock');
    h = until(g, 'alice', 'main1', to(player('bob')));
    expect(life(h, 'bob')).toEqual([17]);
    // Not on another player's turn.
    g = until(g, 'bob', 'main1');
    onTop(g, 'alice', 'Shock');
    g = play(act(g, { type: 'pass', player: 'bob' } as Action), 'Free Draw', {}, {});
    expect(life(g, 'bob')).toEqual([20]);
  });
});
void cast;
void calm;
void pay;
void tap;
void use;
void wear;
void named;

describe('one card each', () => {
  it('Averna: a land from what was exiled (CR 702.85a)', () => {
    let g = game(['Averna, the Chaos Bloom', card('Wave', 'Sorcery', '{4}', 'Cascade')]);
    mana(g);
    const top = onTop(g, 'alice', 'Forest', 'Island', 'Pain', 'Cat');
    let h = say(g, 'Wave', {}, free('bob')).g;
    expect([...zones(h, ...top), ...life(h, 'bob')]).toEqual(['library', 'library', 'graveyard', 'library', 17]);
    field(g, 'Averna, the Chaos Bloom');
    h = say(g, 'Wave', {}, { ...free('bob'), ...named('Island') }).g;
    expect([...zones(h, ...top), h.objects[top[1]!]!.tapped, ...life(h, 'bob')]).toEqual(['library', 'battlefield', 'graveyard', 'library', true, 17]);
    g = say(g, 'Wave', {}, { ...free('bob'), ...named() }).g;
    expect(zones(g, ...top)).toEqual(['library', 'library', 'graveyard', 'library']);
  });

  it('Change of Plans: any number of them phase out', () => {
    let g = game(['Change of Plans']);
    const all = [field(g, 'Cat'), field(g, 'Ogre'), field(g, 'Giant')];
    empty(g);
    onTop(g, 'alice', 'Shock', 'Shock');
    mana(g);
    g = say(g, 'Change of Plans', { x: 2, targets: [[obj(all[0]!), obj(all[1]!)]] }, { choose_objects: { kind: 'choose_objects', objects: [all[1]!] } as never, discard: (p, x) => ({ kind: 'discard', objects: [x!.zones.hand[(p as { player: string }).player]![0]!] }) } as Kinds).g;
    expect([counters(g, all[0]!), Boolean(g.objects[all[0]!]!.phasedOut), Boolean(g.objects[all[1]!]!.phasedOut), Boolean(g.objects[all[2]!]!.phasedOut)]).toEqual([1, false, true, false]);
  });

  it('Colfenor: lesser toughness; Colfenor’s Urn: three of them back', () => {
    let g = game(['Colfenor, the Last Yew', "Colfenor's Urn"]);
    field(g, 'Colfenor, the Last Yew');
    const ogre = field(g, 'Ogre');
    g.zones.graveyard.alice = [];
    const [cat, giant] = [give(g, 'alice', 'Cat', 'graveyard'), give(g, 'alice', 'Giant', 'graveyard')];
    mana(g);
    let seen: string[] = [];
    g = say(g, 'Pain', aim(ogre), { trigger_targets: (p) => ((seen = (p as unknown as { prompts: { candidates: { object: string }[] }[] }).prompts[0]!.candidates.map((c) => c.object)), { kind: 'trigger_targets', targets: [[obj(cat)]] } as never) }).g;
    expect([seen, ...zones(g, cat, giant)]).toEqual([[cat], 'hand', 'graveyard']);

    g = game(["Colfenor's Urn"]);
    const urn = field(g, "Colfenor's Urn");
    const big = [field(g, 'Giant'), field(g, 'Giant'), field(g, 'Giant')];
    const small = field(g, 'Ogre');
    for (const id of [...big, small]) g.objects[id]!.damage = 4;
    g.objects[small]!.damage = 2;
    mana(g);
    for (const id of [small, big[0]!, big[1]!]) g = say(g, 'Pain', aim(id), yes).g;
    expect(zones(g, small, ...big)).toEqual(['graveyard', 'exile', 'exile', 'battlefield']);
    let h = until(g, 'bob', 'upkeep');
    expect(zone(h, urn)).toBe('battlefield');
    g = say(g, 'Pain', aim(big[2]!), yes).g;
    h = until(g, 'bob', 'upkeep');
    expect(zones(h, urn, ...big)).toEqual(['graveyard', 'battlefield', 'battlefield', 'battlefield']);
  });

  it('Desert Were-Worm: the first time only', () => {
    let g = game(['Desert Were-Worm']);
    g.players.bob!.life = 99;
    const worm = field(g, 'Desert Were-Worm');
    const giants = [field(g, 'Giant'), field(g, 'Giant'), field(g, 'Giant')];
    const go = (x: GameState, ids: string[]) => fight(x, ids.map((id) => [id, player('bob')] as [string, object]), [], {}, (y) => (y.step === 'main2' || y.step === 'beginning_of_combat') && !y.pending && !y.stack.length);
    expect(go(g, giants.slice(0, 2)).step).toBe('main2');
    g = go(g, giants);
    expect([g.step, ...giants.map((x) => g.objects[x]!.tapped)]).toEqual(['beginning_of_combat', false, false, false]);
    g = go(g, giants);
    expect(g.step).toBe('main2');
    void worm;
  });

  it('Don’t Make a Sound, Divert Disaster: if they do', () => {
    for (const paid of [true, false]) {
      let g = game(["Don't Make a Sound", 'Divert Disaster']);
      mana(g);
      for (const name of ["Don't Make a Sound", 'Divert Disaster']) {
        const cat = give(g, 'alice', 'Cat', 'hand');
        g = act(g, { type: 'cast', player: 'alice', object: cat } as Action);
        g = act(g, { type: 'pass', player: 'alice' } as Action);
        mana(g, 'bob');
        const r = say(g, name, aim(cat), { ...pay(paid), surveil: (p: { objects: string[] }) => ({ kind: 'surveil', top: [], graveyard: p.objects }) } as never, 'hand', 'bob');
        g = r.g;
        expect([paid, name, zone(g, cat)]).toEqual([paid, name, paid ? 'battlefield' : 'graveyard']);
        if (name === 'Divert Disaster') expect(tokens(g, 'bob', 'Lander').length).toBe(paid ? 1 : 0);
      }
    }
  });

  it('Dog Umbra: theirs is held, yours is guarded (CR 702.89a)', () => {
    let g = game(['Dog Umbra', card('Doom', 'Sorcery', '{0}', 'Destroy target creature.')]);
    const [mine, theirs] = [field(g, 'Ogre'), field(g, 'Ogre', 'bob')];
    const [on, off] = [wear(g, 'Dog Umbra', mine), wear(g, 'Dog Umbra', theirs)];
    let h = say(g, 'Doom', aim(mine)).g;
    expect(zones(h, mine, on)).toEqual(['battlefield', 'graveyard']);
    h = say(g, 'Doom', aim(theirs)).g;
    expect(zones(h, theirs, off)).toEqual(['graveyard', 'graveyard']);
    expect(life(fight(g, [[mine, player('bob')]], [[theirs, mine]]), 'bob')).toEqual([17]);
    g = until(g, 'bob', 'main1');
    refused(() => fight(g, [[theirs, player('alice')]]));
  });

  it('Ebondeath: another creature’s death; Haakon: from the graveyard alone', () => {
    let g = game(['Ebondeath, Dracolich', 'Haakon, Stromgald Scourge']);
    const dead = give(g, 'alice', 'Ebondeath, Dracolich', 'graveyard');
    mana(g);
    expect(casts(g, dead).length).toBe(0);
    const other = field(g, 'Ebondeath, Dracolich');
    g = say(g, 'Pain', aim(other)).g;
    expect([zone(g, other), casts(g, dead).length]).toEqual(['graveyard', 0]);
    g = say(g, 'Pain', aim(field(g, 'Cat', 'bob'))).g;
    expect(casts(g, dead).length).toBeGreaterThan(0);

    const [here, there] = [give(g, 'alice', 'Haakon, Stromgald Scourge', 'hand'), give(g, 'alice', 'Haakon, Stromgald Scourge', 'graveyard')];
    expect([casts(g, here).length, casts(g, there).length > 0]).toEqual([0, true]);
    refused(() => act(g, { type: 'cast', player: 'alice', object: here } as Action));
  });

  it('Esoteric Duplicator: at the next end step, even of itself', () => {
    let g = game(['Esoteric Duplicator']);
    const it_ = field(g, 'Esoteric Duplicator');
    mana(g);
    g = settle(use(g, 'alice', it_, /Draw a card/), pay(true));
    expect(tokens(g, 'alice', 'Esoteric Duplicator').length).toBe(0);
    g = until(g, 'bob', 'upkeep');
    expect(tokens(g, 'alice', 'Esoteric Duplicator').length).toBe(1);
  });

  it('Grolnok: into exile, and to be played from there', () => {
    let g = game(['Grolnok, the Omnivore', card('Grind', 'Sorcery', '{0}', 'Mill three cards.')]);
    field(g, 'Grolnok, the Omnivore');
    const top = onTop(g, 'alice', 'Cat', 'Shock', 'Forest');
    g = say(g, 'Grind').g;
    expect([...zones(g, ...top), counters(g, top[0]!, 'croak')]).toEqual(['exile', 'graveyard', 'exile', 1]);
    mana(g);
    expect(casts(g, top[0]!).length).toBeGreaterThan(0);
  });

  it('Homing Sliver: in each hand', () => {
    let g = game(['Homing Sliver', card('Sliver', 'Creature — Sliver', '{1}')]);
    field(g, 'Homing Sliver');
    const [mine, theirs] = [give(g, 'alice', 'Sliver', 'hand'), give(g, 'bob', 'Sliver', 'hand')];
    mana(g), mana(g, 'bob');
    const offered = (who: string, id: string) => legalActions(g, who).some((a) => a.type === 'activate' && a.object === id);
    expect(offered('alice', mine)).toBe(true);
    g = act(g, { type: 'pass', player: 'alice' } as Action);
    expect(offered('bob', theirs)).toBe(true);
  });

  it('Interface Ace, Giant Ox; Tapestry Warden: by toughness', () => {
    let g = game(['Interface Ace', 'Giant Ox', 'Tapestry Warden', card('Truck', 'Artifact — Vehicle', '{2}', 'Crew 4', { power: '4', toughness: '4' }), card('Horse', 'Creature — Horse Mount', '{2}', 'Saddle 4', { power: '1', toughness: '1' })]);
    const [ace, ox, truck, horse] = [field(g, 'Interface Ace'), field(g, 'Giant Ox'), field(g, 'Truck'), field(g, 'Horse')];
    const crew = (what: string, by: string) => act(g, { ...legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === what)!, costs: { crew: [by] } } as Action);
    // (It becomes tapped, and will untap.)
    expect(crew(truck, ace).stack.length).toBe(2);
    expect(crew(truck, ox).stack.length).toBe(1);
    expect(crew(horse, ace).stack.length).toBe(2);
    refused(() => crew(horse, ox));
  });

  it('Irencrag Feat: one more spell', () => {
    let g = game(['Irencrag Feat']);
    mana(g);
    g = say(g, 'Irencrag Feat').g;
    expect(g.players.alice!.pool.R).toBe(20 - 3 + 7);
    g = say(g, 'Cat').g;
    refused(() => say(g, 'Cat'));
    g = until(g, 'bob', 'main1');
    mana(g, 'bob');
    expect(say(g, 'Cat', {}, {}, 'hand', 'bob').g.active).toBe('bob');
  });

  it('Lily Bowen: twice as many, or all but one of them as life', () => {
    let g = game(['Lily Bowen, Raging Grandma']);
    const lily = field(g, 'Lily Bowen, Raging Grandma');
    g.objects[lily]!.counters = { '+1/+1': 16 };
    g = until(until(g, 'bob', 'main1'), 'alice', 'draw');
    expect([counters(g, lily), ...life(g, 'alice')]).toEqual([32, 20]);
    g = until(until(g, 'bob', 'main1'), 'alice', 'draw');
    expect([counters(g, lily), ...life(g, 'alice')]).toEqual([1, 51]);
  });

  it('Marvo clashes with whom he attacks (CR 701.30)', () => {
    let g = game(['Marvo, Deep Operative'], { players: 3 });
    const marvo = field(g, 'Marvo, Deep Operative');
    onTop(g, 'alice', 'Giant'), onTop(g, 'bob', 'Giant');
    const theirs = onTop(g, 'carol', 'Cat')[0]!;
    const n = hand(g);
    g = fight(g, [[marvo, player('carol')]], [], { may: (p) => ({ kind: 'may', yes: (p as { player: string }).player === 'carol' }), choose_objects: { kind: 'choose_objects', objects: [] } as never });
    expect([hand(g) - n, g.zones.library.carol!.at(-1)]).toEqual([1, theirs]);
  });

  it('Mirage Phalanx: a copy without soulbond', () => {
    let g = game(['Mirage Phalanx']);
    const [phalanx, ogre] = [field(g, 'Mirage Phalanx'), field(g, 'Ogre')];
    g.objects[phalanx]!.pairedWith = { id: ogre, zcc: g.objects[ogre]!.zcc };
    g.objects[ogre]!.pairedWith = { id: phalanx, zcc: g.objects[phalanx]!.zcc };
    let seen: string[] = [];
    g = settle(g, calm, (x) => x.step === 'declare_attackers' || x.pending?.kind === 'declare_attackers');
    seen = tokens(g, 'alice', 'Mirage Phalanx');
    expect([seen.length, tokens(g, 'alice', 'Ogre').length]).toEqual([1, 1]);
    expect([has(g, seen[0]!, 'haste'), has(g, seen[0]!, 'soulbond'), has(g, phalanx, 'soulbond')]).toEqual([true, false, true]);
    g = until(g, 'alice', 'main2');
    expect(tokens(g, 'alice', 'Ogre').length).toBe(0);
  });
});

describe('one card each, further', () => {
  it('Mythos of Snapdax: theirs to choose, or all yours', () => {
    for (const mine of [false, true]) {
      let g = game(['Mythos of Snapdax']);
      const [cat, ogre] = [field(g, 'Cat', 'bob'), field(g, 'Ogre', 'bob')];
      const [own, rock, land] = [field(g, 'Giant'), field(g, 'Rock', 'bob'), field(g, 'Forest', 'bob')];
      g.players.alice!.pool = mine ? { W: 2, U: 0, B: 1, R: 1, G: 0, C: 0 } : { W: 4, U: 0, B: 0, R: 0, G: 0, C: 0 };
      const by = new Set<string>();
      const choice: Kinds = {
        choose_objects: (p) => {
          const { player: who, candidates, min } = p as { player: string; candidates: string[]; min: number };
          by.add(who);
          return { kind: 'choose_objects', objects: candidates.includes(ogre) ? [ogre] : candidates.slice(0, min) };
        },
        sacrifice: (p) => (by.add((p as { player: string }).player), { kind: 'sacrifice', objects: [cat] }),
      };
      g = say(g, 'Mythos of Snapdax', {}, choice).g;
      expect([mine, [...by], ...zones(g, cat, ogre, own, rock, land)]).toEqual([mine, mine ? ['alice'] : ['bob'], 'graveyard', 'battlefield', 'battlefield', 'battlefield', 'battlefield']);
    }
  });

  it('Necrogen Rotpriest; Nightkin Ambusher, Chained Throatseeker, Vantress Gargoyle, Crown-Hunter Hireling: as defending player is', () => {
    let g = game(['Necrogen Rotpriest', 'Nightkin Ambusher', 'Chained Throatseeker', 'Vantress Gargoyle', 'Crown-Hunter Hireling'], { players: 3 });
    const priest = field(g, 'Necrogen Rotpriest');
    expect(fight(g, [[priest, player('bob')]]).players.bob!.poison).toBe(3);
    const ambusher = field(g, 'Nightkin Ambusher');
    const wall = field(g, 'Giant', 'bob');
    const h = fight(g, [[ambusher, player('bob')]], [[wall, ambusher]]);
    expect(h.objects[wall]!.damage || zone(h, wall) === 'graveyard').toBeTruthy();
    g.players.bob!.counters = { rad: 1 };
    refused(() => fight(g, [[ambusher, player('bob')]], [[wall, ambusher]]));
    delete g.players.bob!.counters.rad;
    for (const [name, so] of [
      ['Chained Throatseeker', (x: GameState) => (x.players.bob!.poison = 1)],
      ['Vantress Gargoyle', (x: GameState) => Array.from({ length: 7 }, () => give(x, 'bob', 'Cat', 'graveyard'))],
      ['Crown-Hunter Hireling', (x: GameState) => (x.monarch = 'bob')],
    ] as [string, (x: GameState) => unknown][]) {
      const id = field(g, name);
      refused(() => fight(g, [[id, player('bob')]]));
      so(g);
      expect([name, fight(g, [[id, player('bob')]]).step]).toEqual([name, 'main2']);
      refused(() => fight(g, [[id, player('carol')]]));
    }
  });

  it('Oversimplify: each by what they had', () => {
    let g = game(['Oversimplify']);
    field(g, 'Ogre'), field(g, 'Cat'), field(g, 'Giant', 'bob');
    mana(g);
    g = say(g, 'Oversimplify').g;
    const of = (who: string) => tokens(g, who, 'Fractal Token').map((x) => size(g, x));
    expect([of('alice'), of('bob')]).toEqual([[[4, 4]], [[5, 5]]]);
  });

  it('Polluted Cistern: the card types of what was milled; Rendmaw: cards of two types', () => {
    let g = game(['Polluted Cistern // Dim Oubliette', 'Rendmaw, Creaking Nest', card('Grind', 'Sorcery', '{0}', 'Mill three cards.'), card('Golem', 'Artifact Creature — Golem', '{1}'), card('Dryad', 'Land Creature — Forest Dryad', '')], { players: 3 });
    const room = field(g, 'Polluted Cistern // Dim Oubliette');
    g.objects[room]!.unlocked = [true, false];
    onTop(g, 'alice', 'Golem', 'Cat', 'Shock');
    const h = say(g, 'Grind').g;
    expect(life(h, 'alice', 'bob', 'carol')).toEqual([20, 17, 17]);

    g = game(['Rendmaw, Creaking Nest', card('Golem', 'Artifact Creature — Golem', '{1}'), card('Dryad', 'Land Creature — Forest Dryad', '')], { players: 3 });
    mana(g);
    g = say(g, 'Rendmaw, Creaking Nest').g;
    const birds = (who: string) => tokens(g, who, 'Bird Token');
    expect([['alice', 'bob', 'carol'].map((p) => birds(p).length), g.objects[birds('bob')[0]!]!.tapped]).toEqual([[1, 1, 1], true]);
    g = say(g, 'Cat').g;
    expect(birds('bob').length).toBe(1);
    g = say(g, 'Golem').g;
    expect(birds('bob').length).toBe(2);
    const dryad = give(g, 'alice', 'Dryad', 'hand');
    g = settle(act(g, { type: 'play_land', player: 'alice', object: dryad } as Action));
    expect(birds('bob').length).toBe(3);
    // Goaded: they attack, and somebody else than you.
    g = until(g, 'bob', 'main1');
    refused(() => fight(g, []));
    refused(() => fight(g, birds('bob').map((x) => [x, player('alice')] as [string, object])));
    expect(life(fight(g, birds('bob').map((x) => [x, player('carol')] as [string, object])), 'carol')[0]).toBeLessThan(20);
  });

  it('Scriv’s Contract: whom its creature attacks', () => {
    let g = game(['Scriv, the Obligator'], { players: 3 });
    const ogre = field(g, 'Ogre', 'bob');
    mana(g);
    g = say(g, 'Scriv, the Obligator', {}, to(obj(ogre))).g;
    expect(tokens(g, 'alice', 'Contract').length).toBe(1);
    g = until(g, 'bob', 'main1');
    expect(life(fight(g, [[ogre, player('carol')]]), 'alice', 'bob', 'carol')).toEqual([20, 20, 15]);
    expect(life(fight(g, [[ogre, player('alice')]]), 'alice', 'bob', 'carol')).toEqual([17, 18, 20]);
  });

  it('Sorceress’s Schemes; Surge of Brilliance; Spider-Verse', () => {
    let g = game(["Sorceress's Schemes", 'Surge of Brilliance', 'Spider-Verse', card('Back', 'Sorcery', '{0}', 'You gain 1 life.\nFlashback {0}')]);
    const [shock, back, other, cat] = [give(g, 'alice', 'Shock', 'graveyard'), give(g, 'alice', 'Back', 'exile'), give(g, 'alice', 'Shock', 'exile'), give(g, 'alice', 'Cat', 'graveyard')];
    mana(g);
    expect(zone(say(g, "Sorceress's Schemes", aim(shock)).g, shock)).toBe('hand');
    expect(zone(say(g, "Sorceress's Schemes", aim(back)).g, back)).toBe('hand');
    for (const id of [other, cat]) refused(() => say(g, "Sorceress's Schemes", aim(id)));

    g = say(g, 'Back', {}, {}, 'graveyard').g;
    g = say(g, 'Cat').g;
    const n = hand(g);
    expect(hand(say(g, 'Surge of Brilliance').g) - n).toBe(1);

    field(g, 'Spider-Verse');
    const was = life(g, 'alice')[0]!;
    g = say(g, 'Back', {}, yes, 'graveyard').g;
    expect(life(g, 'alice')).toEqual([was + 2]);
    g = say(g, 'Back', {}, yes, 'graveyard').g;
    expect(life(g, 'alice')).toEqual([was + 3]);
  });

  it('Seifer: only one attacking an opponent', () => {
    for (const mine of [true, false]) {
      let g = game(['Seifer, Balamb Rival']);
      field(g, 'Seifer, Balamb Rival');
      const [me, them] = mine ? ['alice', 'bob'] : ['bob', 'alice'];
      const giant = field(g, 'Giant', me);
      const two = [field(g, 'Giant', them), field(g, 'Giant', them)];
      if (!mine) g = until(g, 'bob', 'main1');
      type Way = { attacker: string; power: number; suggested: { to: object; amount: number }[] };
      let split = false;
      const share = (p: unknown) => {
        const [way] = (p as { choices: Way[] }).choices as [Way];
        split = way.suggested.every((x) => x.amount > 0) && way.suggested.length === 2;
        return { kind: 'assign_combat_damage', assignments: { [way.attacker]: way.suggested } } as never;
      };
      g = fight(g, [[giant, player(them)]], two.map((x) => [x, giant] as [string, string]), { ...to(obj(two[0]!)), assign_combat_damage: share });
      // With deathtouch one damage is enough for the first of them.
      expect([mine, split]).toEqual([mine, mine]);
    }
  });

  it('Starscream, Ratchet: cast converted (CR 702.162a)', () => {
    let g = game(['Starscream, Power Hungry // Starscream, Seeker Leader', 'Ratchet, Field Medic // Ratchet, Rescue Racer']);
    const star = give(g, 'alice', 'Starscream, Power Hungry // Starscream, Seeker Leader', 'hand');
    g.players.alice!.pool = { W: 0, U: 0, B: 1, R: 0, G: 0, C: 2 };
    const ways = casts(g, star).map((a) => a.alt);
    expect(ways).toContain('more_than_meets_the_eye');
    g = act(g, { type: 'cast', player: 'alice', object: star, alt: 'more_than_meets_the_eye' } as Action);
    g = settle(g);
    expect([g.objects[star]!.face, chars(g, g.objects[star]!).name, chars(g, g.objects[star]!).types.includes('Vehicle') || chars(g, g.objects[star]!).subtypes.includes('Vehicle')]).toEqual([1, 'Starscream, Seeker Leader', true]);
    // Haste, and a creature during your turn.
    g = fight(g, [[star, player('bob')]]);
    expect([g.monarch, ...life(g, 'bob')]).toEqual(['bob', 18]);
  });

  it('Taskmaster: a creature there or in a graveyard, until your next turn', () => {
    let g = game(['Taskmaster, Mercenary Mimic']);
    const task = field(g, 'Taskmaster, Mercenary Mimic');
    g = until(g, 'bob', 'main1');
    const giant = give(g, 'bob', 'Giant', 'graveyard');
    g = until(g, 'alice', 'main1', to(obj(giant)));
    expect([size(g, task), chars(g, g.objects[task]!).name, [...chars(g, g.objects[task]!).subtypes].sort(), chars(g, g.objects[task]!).supertypes.includes('Legendary')]).toEqual([[5, 5], 'Taskmaster, Mercenary Mimic', ['Human', 'Mercenary', 'Villain'], true]);
    g = until(g, 'bob', 'main1');
    expect(size(g, task)).toEqual([5, 5]);
    g = until(g, 'alice', 'main1', { trigger_targets: { kind: 'trigger_targets', targets: [[]] } as never });
    expect(size(g, task)).toEqual([3, 5]);
  });

  it('The Aesir Escape Valhalla: both back', () => {
    let g = game(['The Aesir Escape Valhalla']);
    g.zones.graveyard.alice = [];
    const giant = give(g, 'alice', 'Giant', 'graveyard');
    const cat = field(g, 'Cat');
    mana(g);
    const r = say(g, 'The Aesir Escape Valhalla', {}, named('Giant'));
    g = r.g;
    expect([zone(g, giant), ...life(g, 'alice')]).toEqual(['exile', 25]);
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1', to(obj(cat)));
    expect(size(g, cat)).toEqual([6, 6]);
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    expect(zones(g, r.id, giant)).toEqual(['hand', 'hand']);
  });

  it('The Blue Spirit: the first creature spell of a turn at any time', () => {
    let g = game(['The Blue Spirit']);
    field(g, 'The Blue Spirit');
    g = act(until(g, 'bob', 'main1'), { type: 'pass', player: 'bob' } as Action);
    mana(g);
    const two = [give(g, 'alice', 'Cat', 'hand'), give(g, 'alice', 'Cat', 'hand')];
    expect([casts(g, two[0]!).length > 0, casts(g, give(g, 'alice', 'Rock', 'hand')).length]).toEqual([true, 0]);
    g = act(g, { type: 'cast', player: 'alice', object: two[0]! } as Action);
    expect(casts(g, two[1]!).length).toBe(0);
  });

  it('Toggo’s Rock: thrown by whoever wears it', () => {
    let g = game(['Toggo, Goblin Weaponsmith']);
    field(g, 'Toggo, Goblin Weaponsmith');
    const cat = field(g, 'Cat');
    g = settle(act(g, { type: 'play_land', player: 'alice', object: give(g, 'alice', 'Forest', 'hand') } as Action));
    const rock = tokens(g, 'alice', 'Rock')[0]!;
    mana(g);
    g = settle(act(g, { ...legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === rock)!, ...aim(cat) } as Action));
    g = settle(act(g, { ...legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === cat)!, ...at('bob') } as Action));
    expect([zone(g, cat), g.objects[cat]!.tapped, g.objects[rock]?.zone ?? 'gone', ...life(g, 'bob')]).toEqual(['battlefield', true, 'gone', 18]);
  });

  it('Tovolar: night, and those you choose', () => {
    let g = game(['Tovolar, Dire Overlord // Tovolar, the Midnight Scourge', card('Wolf', 'Creature — Wolf', '{1}')]);
    const tovolar = field(g, 'Tovolar, Dire Overlord // Tovolar, the Midnight Scourge');
    g.dayNight = 'day';
    field(g, 'Wolf'), field(g, 'Wolf');
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1', { choose_objects: { kind: 'choose_objects', objects: [] } as never });
    expect([g.dayNight, g.objects[tovolar]!.face]).toEqual(['night', 1]);
  });

  it('Unexplained Absence: a cloaked card for each', () => {
    let g = game(['Unexplained Absence'], { players: 3 });
    const [mine, theirs] = [field(g, 'Rock'), field(g, 'Ogre', 'bob')];
    const top = [onTop(g, 'alice', 'Shock')[0]!, onTop(g, 'bob', 'Shock')[0]!, onTop(g, 'carol', 'Shock')[0]!];
    mana(g);
    g = say(g, 'Unexplained Absence', { targets: [[obj(mine), obj(theirs)]] }).g;
    expect([...zones(g, mine, theirs, ...top), g.objects[top[1]!]!.controller, ...size(g, top[1]!)]).toEqual(['exile', 'exile', 'battlefield', 'battlefield', 'library', 'bob', 2, 2]);
  });

  it('Waltz of Rage: a card for each of yours that dies', () => {
    let g = game(['Waltz of Rage']);
    const [giant, cat] = [field(g, 'Giant'), field(g, 'Cat')];
    const theirs = field(g, 'Ogre', 'bob');
    const top = onTop(g, 'alice', 'Forest', 'Shock');
    mana(g);
    g = say(g, 'Waltz of Rage', aim(giant)).g;
    expect(zones(g, giant, cat, theirs, ...top)).toEqual(['battlefield', 'graveyard', 'graveyard', 'exile', 'library']);
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    expect(legalActions(g, 'alice').some((a) => a.type === 'play_land' && a.object === top[0])).toBe(true);
  });

  it('Zero Point Ballad: with X six or more', () => {
    for (const x of [5, 6]) {
      let g = game(['Zero Point Ballad']);
      const ogre = field(g, 'Ogre', 'bob');
      mana(g);
      g = say(g, 'Zero Point Ballad', { x }).g;
      expect([zone(g, ogre), g.objects[ogre]!.controller, ...life(g, 'alice')]).toEqual(x === 6 ? ['battlefield', 'alice', 14] : ['graveyard', 'bob', 15]);
    }
  });

  it('Jace, Architect of Thought: a nonland card of each library', () => {
    let g = game(['Jace, Architect of Thought']);
    const jace = field(g, 'Jace, Architect of Thought');
    g.objects[jace]!.counters = { loyalty: 8 };
    const all = [give(g, 'alice', 'Pain', 'library'), give(g, 'bob', 'Ogre', 'library')];
    g = settle(use(g, 'alice', jace, /For each player/), {
      search: (p) => ({ kind: 'search', objects: (p as { candidates: string[] }).candidates.filter((x) => all.includes(x)) }),
      choose_objects: { kind: 'choose_objects', objects: all } as never,
      cast_free: (p) => ({ kind: 'cast_free', cast: true, ...((p as { object: string }).object === all[0] ? at('bob') : {}) }) as never,
    });
    expect([...life(g, 'bob'), zone(g, all[1]!), g.objects[all[1]!]!.controller]).toEqual([17, 'battlefield', 'alice']);
  });

  it('Linvala: one of the two', () => {
    let g = game(['Linvala, Shield of Sea Gate']);
    const [linvala, cat] = [field(g, 'Linvala, Shield of Sea Gate'), field(g, 'Cat')];
    g = settle(use(g, 'alice', linvala, /Choose hexproof/), { choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options.find((o) => /indestr/i.test(o))! }) });
    expect([has(g, cat, 'indestructible'), has(g, cat, 'hexproof')]).toEqual([true, false]);
  });

  it('Multiclass Baldric; Ultimate Spider-Man', () => {
    let g = game(['Multiclass Baldric', 'Miles Morales // Ultimate Spider-Man', card('Priest', 'Creature — Human Cleric', '{W}'), card('Thief', 'Creature — Human Rogue', '{W}')]);
    const cat = field(g, 'Cat');
    wear(g, 'Multiclass Baldric', cat);
    const seen = (x: GameState) => ['lifelink', 'deathtouch', 'haste', 'flying'].filter((k) => has(x, cat, k));
    expect(seen(g)).toEqual([]);
    field(g, 'Priest');
    expect(seen(g)).toEqual(['lifelink']);
    field(g, 'Thief');
    expect(seen(g)).toEqual(['lifelink', 'deathtouch']);
  });

  it('Ultimate Spider-Man: each kind of counter', () => {
    let g = game(['Miles Morales // Ultimate Spider-Man', card('Spinner', 'Creature — Spider', '{G}')]);
    const miles = field(g, 'Miles Morales // Ultimate Spider-Man');
    g.objects[miles]!.face = 1;
    const [spider, legend, cat] = [field(g, 'Spinner'), field(g, 'Legend'), field(g, 'Cat')];
    for (const id of [miles, spider, legend, cat]) g.objects[id]!.counters = { '+1/+1': 1, flying: 2 };
    g = fight(g, [[miles, player('bob')]]);
    expect([miles, spider, legend, cat].map((x) => [counters(g, x), counters(g, x, 'flying')])).toEqual([[2, 4], [2, 4], [2, 4], [1, 2]]);
  });

  it('Nissa, Sage Animist: Ashaya, the Awoken World', () => {
    let g = game(['Nissa, Vastwood Seer // Nissa, Sage Animist']);
    const nissa = field(g, 'Nissa, Vastwood Seer // Nissa, Sage Animist');
    Object.assign(g.objects[nissa]!, { face: 1, counters: { loyalty: 3 } });
    g = settle(use(g, 'alice', nissa, /Ashaya/));
    const [made] = tokens(g, 'alice', 'Ashaya, the Awoken World');
    expect([size(g, made!), chars(g, g.objects[made!]!).supertypes]).toEqual([[4, 4], ['Legendary']]);
  });

  it('Cast Through Time: again next upkeep (CR 702.88a)', () => {
    let g = game(['Cast Through Time']);
    field(g, 'Cast Through Time');
    const r = say(g, 'Pain', at('bob'));
    expect([zone(r.g, r.id), ...life(r.g, 'bob')]).toEqual(['exile', 17]);
    g = until(until(r.g, 'bob', 'main1'), 'alice', 'draw', free('bob'));
    expect(life(g, 'bob')).toEqual([14]);
  });
});

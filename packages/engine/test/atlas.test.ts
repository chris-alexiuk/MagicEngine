import { describe, expect, it } from 'vitest';
import { legalActions, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give } from './helpers.js';
import { lands, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at as at_, card, counters, dies, game, has, obj, option, owner, refused, say, zones } from './saying.js';
import { attacking, beast, blocking, bob, casts, ending, first, free, later, mine, now, onto, picks, plus, these, upkeep, useIts, uses, yard } from './turns.js';
import { calm, field, hand, life, mana, pay, player, size, to, until, wear } from './scenes.js';

const alice = player('alice');
const carol = player('carol');
const BEAR = beast('Bear', 'Bear');
const TITAN = beast('Titan', 'Giant', '{0}', { power: '7', toughness: '7' });
const ZIP = free('Zip', 'Instant', 'You gain 1 life.');
const GROW = free('Grow', 'Instant', 'Put a +1/+1 counter on target creature.');
const deck = (g: GameState, who = 'alice') => g.zones.library[who]!;
const again = (x: string): Kinds => ({ copy_targets: { kind: 'copy_targets', targets: [[obj(x)]] } as never });
const KEEP: Kinds = { copy_targets: { kind: 'copy_targets' } as never };
const bin: Kinds = { discard: ((p: { player: string; count: number }, g: GameState) => ({ kind: 'discard', objects: g.zones.hand[p.player]!.slice(0, p.count) })) as never };
const find = (...ids: string[]): Kinds => ({ search: ((p: { candidates: string[] }) => ({ kind: 'search', objects: ids.filter((x) => p.candidates.includes(x)) })) as never });
/** With a turn or two gone by. */
const spent = (g: GameState, who = 'alice') => Object.values(g.players[who]!.pool).reduce((a, b) => a + (b as number), 0);
/** Bob attacks with these, and nobody blocks. */
const raid = (g: GameState, ids: string[], target: object = alice, replies: Kinds = {}) => {
  const t = settle(until(g, 'bob', 'main1'), {}, (x) => x.pending?.kind === 'declare_attackers');
  return settle(act(t, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: ids.map((attacker) => ({ attacker, target })) } } as never), { ...calm, ...replies }, (x) => x.step === 'main2');
};

/** The most played cards that were left: grammar/atlas.ts. */
describe('what is counted, and what is changed', () => {
  it('Ojer Axonil: small burns are as big as its power; Temple of Power turns back', () => {
    const g = game(['Ojer Axonil, Deepest Might // Temple of Power', card('Spark', 'Instant', '{R}', 'Spark deals 1 damage to target player.'), card('Drip', 'Instant', '{U}', 'Drip deals 1 damage to target player.'), card('Blast', 'Instant', '{R}', 'Blast deals 6 damage to target player.')]);
    mana(g);
    const god = field(g, 'Ojer Axonil, Deepest Might // Temple of Power');
    expect([life(say(structuredClone(g), 'Spark', at_('bob')).g, 'bob'), life(say(structuredClone(g), 'Spark', at_('alice')).g, 'alice')]).toEqual([[16], [19]]);
    expect([life(say(structuredClone(g), 'Drip', at_('bob')).g, 'bob'), life(say(structuredClone(g), 'Blast', at_('bob')).g, 'bob')]).toEqual([[19], [14]]);
    const s = dies(g, god);
    expect([zone(s, god), s.objects[god]!.face]).toEqual(['battlefield', 1]);
    s.objects[god]!.tapped = false;
    mana(s);
    expect(uses(s, god).length).toBe(0);
    const three = say(say(say(s, 'Spark', at_('bob')).g, 'Spark', at_('bob')).g, 'Drip', at_('bob')).g;
    expect(uses(three, god).length).toBe(0);
    const five = say(say(three, 'Spark', at_('bob')).g, 'Spark', at_('bob')).g;
    expect(activate(five, god, /Transform/).objects[god]!.face).toBe(0);
  });

  it('Lifestream’s Blessing: as they were when it was cast', () => {
    const g = game(["Lifestream's Blessing", TITAN, BEAR]);
    mana(g);
    field(g, 'Bear');
    const titan = field(g, 'Titan');
    const n = hand(g);
    const cast = act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', "Lifestream's Blessing", 'hand') } as never);
    const s = settle(dies(act(cast, { type: 'pass', player: 'alice' } as never), titan));
    expect([hand(settle(s)), life(settle(s), 'alice')]).toEqual([n + 7, [20]]);
  });

  it('Duplicant: the last creature it exiled', () => {
    const g = game(['Duplicant', TITAN, beast('Imp', 'Imp Rogue', '{0}', { power: '1', toughness: '3' })]);
    mana(g);
    const titan = field(g, 'Titan', 'bob');
    const { g: s, id } = say(g, 'Duplicant', {}, { ...yes, ...onto(titan) });
    expect([zone(s, titan), size(s, id), [...now(s, id).subtypes].sort()]).toEqual(['exile', [7, 7], ['Giant', 'Shapeshifter']]);
    const none = say(structuredClone(g), 'Duplicant', {}, { may: { kind: 'may', yes: false }, ...onto(titan) });
    expect(size(none.g, none.id)).toEqual([2, 4]);
  });

  it('Unbound Flourishing: twice X, or twice the spell', () => {
    const g = game(['Unbound Flourishing', card('Hydra', 'Creature — Hydra', '{X}', 'This creature enters with X +1/+1 counters on it.', { power: '0', toughness: '0' }), card('Gain', 'Sorcery', '{X}', 'You gain X life.'), card('Font', 'Artifact', '{0}', '{X}: You gain X life.\n{1}: You gain 5 life.')]);
    mana(g);
    field(g, 'Unbound Flourishing');
    const font = field(g, 'Font');
    const { g: s, id } = say(structuredClone(g), 'Hydra', { x: 3 });
    expect(size(s, id)).toEqual([6, 6]);
    expect(life(say(structuredClone(g), 'Gain', { x: 3 }, KEEP).g, 'alice')).toEqual([26]);
    expect(life(activate(structuredClone(g), font, /\{X\}/, { x: 2 }, KEEP), 'alice')).toEqual([24]);
    expect(life(activate(structuredClone(g), font, /gain 5/, {}, KEEP), 'alice')).toEqual([25]);
  });

  it('Magus Lucea Kane, Gogo, Master of Mimicry: again', () => {
    const g = game(['Magus Lucea Kane', 'Gogo, Master of Mimicry', card('Gain', 'Sorcery', '{X}', 'You gain X life.'), card('Font', 'Artifact', '{0}', '{1}: You gain 5 life.'), BEAR]);
    mana(g);
    const [kane, font] = [field(g, 'Magus Lucea Kane'), field(g, 'Font')];
    const s = settle(act(g, legalActions(g, 'alice').find((a) => a.type === 'activate_mana' && a.object === kane)!));
    const once = say(say(s, 'Gain', { x: 2 }, KEEP).g, 'Gain', { x: 2 }, KEEP).g;
    expect(life(once, 'alice')).toEqual([26]);
    const gogo = field(g, 'Gogo, Master of Mimicry');
    let t = act(g, { type: 'activate', player: 'alice', object: font, ability: 0 } as never);
    const entry = (t.stack[0] as unknown as { id: string }).id;
    refused(() => act(structuredClone(t), { type: 'activate', player: 'alice', object: gogo, ability: 0, x: 0, targets: [[{ kind: 'ability', entry }]] } as never));
    t = act(t, { type: 'activate', player: 'alice', object: gogo, ability: 0, x: 3, targets: [[{ kind: 'ability', entry }]] } as never);
    expect(life(settle(t, KEEP), 'alice')).toEqual([40]);
  });

  it('Bloatfly Swarm: a rad counter for each it loses', () => {
    const g = game(['Bloatfly Swarm', free('Sting', 'Instant', 'Sting deals 2 damage to target creature.')]);
    mana(g);
    const { g: s, id } = say(g, 'Bloatfly Swarm');
    const t = say(s, 'Sting', aim(id)).g;
    const rad = (x: GameState, p: string) => x.players[p]!.counters?.rad ?? 0;
    expect([size(t, id), t.objects[id]!.damage, rad(t, 'alice'), rad(t, 'bob')]).toEqual([[3, 3], 0, 2, 2]);
  });

  it('Jubilant Skybonder: dearer for each it is aimed at', () => {
    const g = game(['Jubilant Skybonder', beast('Bird', 'Bird', '{0}', { oracle_text: 'Flying', keywords: ['Flying'] }), BEAR, card('Zap', 'Instant', '{1}', 'Zap deals 1 damage to target creature.')]);
    const [bird, bear] = [field(g, 'Bird'), field(g, 'Bear')];
    field(g, 'Jubilant Skybonder');
    const t = until(g, 'bob', 'main1');
    const zap = give(t, 'bob', 'Zap', 'hand');
    const with_ = (n: number, x: string) => { const s = structuredClone(t); mana(s, 'bob', 0); s.players.bob!.pool.C = n; return act(s, { type: 'cast', player: 'bob', object: zap, ...aim(x) } as never); };
    refused(() => with_(2, bird));
    with_(3, bird);
    with_(1, bear);
  });
});

describe('gifts, copies and what is owed for them', () => {
  it('Mari, the Killing Quill: a card for a hit', () => {
    const g = game(['Mari, the Killing Quill', beast('Knave', 'Rogue'), BEAR]);
    const [mari, knave, prey, bear] = [field(g, 'Mari, the Killing Quill'), field(g, 'Knave'), field(g, 'Bear', 'bob'), field(g, 'Bear')];
    const marked = dies(g, prey);
    expect([zone(marked, prey), counters(marked, prey, 'hit'), has(marked, knave, 'deathtouch'), has(marked, bear, 'deathtouch')]).toEqual(['exile', 1, true, false]);
    const n = hand(marked);
    const s = until(attacking(marked, [knave]), 'alice', 'main2', { ...yes, ...first });
    expect([hand(s) - n, tokens(s, 'alice', 'Treasure').length, counters(s, prey, 'hit')]).toEqual([1, 2, 0]);
    const t = until(attacking(mine(s), [knave, bear]), 'alice', 'main2', { ...yes, ...first });
    expect(tokens(t, 'alice', 'Treasure').length).toBe(2);
    expect(zone(t, mari)).toBe('battlefield');
  });

  it('Ensnared by the Mara: a spell for you, or damage for them', () => {
    const g = game(['Ensnared by the Mara', ZIP, 'Forest', card('Four', 'Sorcery', '{4}', 'Draw a card.')].filter((x) => x !== 'Forest'), { players: 3 });
    mana(g);
    onTop(g, 'bob', 'Forest', 'Zip');
    onTop(g, 'carol', 'Four', 'Forest', 'Four', 'Zip');
    const s = say(g, 'Ensnared by the Mara', {}, { ...yes, ...option((p) => p.options[p.player === 'bob' ? 0 : 1]!) }).g;
    expect(life(s, 'alice', 'bob', 'carol')).toEqual([21, 20, 12]);
  });

  it('Benthic Anomaly: as big as all of them', () => {
    const g = game(['Benthic Anomaly', TITAN, BEAR], { players: 3 });
    mana(g);
    const [titan, bear] = [field(g, 'Titan', 'bob'), field(g, 'Bear', 'carol')];
    const s = say(g, 'Benthic Anomaly', {}, picks((p) => [p.candidates.find((x) => x === bear) ?? p.candidates[0]!])).g;
    const [token] = tokens(s, 'alice', 'Bear');
    expect([size(s, token!), [...now(s, token!).subtypes], [...now(s, token!).colors], zone(s, titan)]).toEqual([[9, 9], ['Eldrazi'], [], 'battlefield']);
  });

  it('Tempt with Mayhem: for each who takes it', () => {
    const g = game(['Tempt with Mayhem', ZIP], { players: 3 });
    mana(g);
    const cast = act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Zip', 'hand') } as never);
    const spell = (cast.stack[0] as { object: string }).object;
    const s = say(cast, 'Tempt with Mayhem', aim(spell), { ...KEEP, may: ((p: { player: string }) => ({ kind: 'may', yes: p.player !== 'carol' })) as never }).g;
    expect(life(s, 'alice', 'bob', 'carol')).toEqual([23, 21, 20]);
  });

  it('Terra, Magical Adept: another of an enchantment, for a turn', () => {
    const g = game(['Terra, Magical Adept // Esper Terra', free('Oath', 'Enchantment', 'At the beginning of your upkeep, you gain 1 life.')]);
    const terra = field(g, 'Terra, Magical Adept // Esper Terra');
    const oath = field(g, 'Oath');
    mana(g);
    g.objects[terra]!.sick = false;
    const s = activate(g, terra, /Trance/, {}, { ...onto(oath), ...bin });
    expect([s.objects[terra]!.face, tokens(s, 'alice', 'Oath').length, has(s, tokens(s, 'alice', 'Oath')[0]!, 'haste')]).toEqual([1, 1, true]);
    expect(tokens(later(s), 'alice', 'Oath').length).toBe(0);
    s.objects[terra]!.counters.lore = 3;
    const back = mine(s, onto(oath));
    expect([back.objects[terra]!.face, zone(back, terra), spent(back)]).toEqual([0, 'battlefield', 10]);
  });

  it('Bigger on the Inside: it is for whoever you say', () => {
    const g = game(['Bigger on the Inside', card('Two', 'Instant', '{2}', 'You gain 2 life.'), ZIP]);
    const [land] = lands(g, 'alice', 1);
    wear(g, 'Bigger on the Inside', land!);
    onTop(g, 'bob', 'Zip');
    const s = useIts(g, land!, at_('bob'), option((p) => p.options[0]!));
    expect([spent(s, 'bob'), spent(s)]).toEqual([2, 0]);
    const two = give(s, 'bob', 'Two', 'hand');
    const t = settle(act(act(s, { type: 'pass', player: 'alice' } as never), { type: 'cast', player: 'bob', object: two, autoTap: true } as never), yes);
    expect(life(t, 'bob')).toEqual([23]);
  });

  it('The Tenth Doctor: it comes along in time', () => {
    const g = game(['The Tenth Doctor', ZIP, BEAR]);
    const [doctor, bear] = [field(g, 'The Tenth Doctor'), field(g, 'Bear')];
    const [land, zip] = onTop(g, 'alice', 'Forest', 'Zip');
    const s = attacking(g, [bear]);
    expect([zones(s, land!, zip!, doctor), counters(s, zip!, 'time'), !!s.objects[zip!]!.suspended]).toEqual([['exile', 'exile', 'battlefield'], 3, true]);
  });

  it('Emergent Ultimatum: they choose what goes back', () => {
    const g = game(['Emergent Ultimatum', ZIP, card('Red', 'Instant', '{R}', 'You gain 3 life.'), card('Blue', 'Instant', '{U}', 'You gain 5 life.'), card('White', 'Instant', '{W}', 'You gain 9 life.')]);
    mana(g);
    const those = onTop(g, 'alice', 'Red', 'Blue', 'White');
    const asked: string[] = [];
    const s = say(g, 'Emergent Ultimatum', {}, {
      ...find(...those), ...yes,
      choose_objects: ((p: { player: string; candidates: string[]; max: number }) => (asked.push(p.player), { kind: 'choose_objects', objects: p.candidates.includes(those[2]!) ? [those[2]] : p.candidates.slice(0, p.max) })) as never,
    });
    expect([life(s.g, 'alice'), asked[0], zones(s.g, those[2]!, s.id)]).toEqual([[28], 'bob', ['library', 'exile']]);
  });
});

describe('what cards remember', () => {
  it('The Great Synthesis: no limit while it is yours', () => {
    const g = game(['Jin-Gitaxias // The Great Synthesis', ZIP, card('Take', 'Sorcery', '{0}', 'Gain control of target enchantment.')]);
    const jin = field(g, 'Jin-Gitaxias // The Great Synthesis');
    mana(g);
    while (hand(g) < 8) give(g, 'alice', 'Zip', 'hand');
    const n = hand(g);
    const s = activate(g, jin, /Exile Jin-Gitaxias/);
    expect([s.objects[jin]!.face, hand(s)]).toEqual([1, 2 * n]);
    expect(hand(later(s))).toBe(2 * n);
    const taken = say(later(s), 'Take', aim(jin), {}, 'hand', 'bob').g;
    expect(owner(taken, jin)).toEqual(['bob']);
    expect(hand(later(mine(taken)))).toBe(7);
  });

  it('Sorcerer Class: mana for spells, or for its levels', () => {
    const g = game(['Sorcerer Class', BEAR, ZIP, card('Pay', 'Sorcery', '{U}', 'You gain 1 life.'), beast('Cub', 'Bear', '{R}')]);
    const cls = field(g, 'Sorcerer Class');
    mana(g);
    const two = activate(g, cls, /Level 2/);
    mana(two, 'alice', 0);
    const bears = Array.from({ length: 5 }, () => field(two, 'Bear'));
    const tap = (s: GameState, x: string, o: number) => act(s, { type: 'activate_mana', player: 'alice', object: x, ability: 0, choice: o } as never);
    const wet = tap(structuredClone(two), bears[0]!, 0);
    const red = tap(structuredClone(two), bears[0]!, 1);
    expect([casts(wet, give(wet, 'alice', 'Pay', 'hand')).length, casts(red, give(red, 'alice', 'Cub', 'hand')).length]).toEqual([1, 0]);
    let all = structuredClone(two);
    bears.forEach((x, i) => { all = tap(all, x, i % 2); });
    const three = activate(all, cls, /Level 3/);
    expect(three.objects[cls]!.classLevel).toBe(3);
    const shot = say(say(three, 'Zip').g, 'Zip').g;
    expect(life(shot, 'alice', 'bob')).toEqual([22, 17]);
  });

  it('Shinryu; Ramses, Assassin Lord: when somebody loses', () => {
    const g = game(['Zenos yae Galvus // Shinryu, Transcendent Rival', free('End', 'Sorcery', 'Target player loses the game.'), BEAR], { players: 3 });
    mana(g);
    const bear = field(g, 'Bear', 'bob');
    const { g: s, id } = say(g, 'Zenos yae Galvus // Shinryu, Transcendent Rival', {}, { ...these(bear), ...option((p) => p.options.find((o) => /bob/i.test(o)) ?? p.options[0]!) });
    const t = dies(s, bear, option((p) => p.options.find((o) => /bob/i.test(o)) ?? p.options[0]!));
    expect(t.objects[id]!.face).toBe(1);
    expect(say(structuredClone(t), 'End', at_('carol')).g.winner ?? null).toBe(null);
    expect(say(structuredClone(t), 'End', at_('bob')).g.winner).toBe('alice');
    const h = game(['Ramses, Assassin Lord', beast('Killer', 'Assassin'), free('End', 'Sorcery', 'Target player loses the game.'), BEAR], { players: 3 });
    const [, killer, cub] = [field(h, 'Ramses, Assassin Lord'), field(h, 'Killer'), field(h, 'Bear')];
    const hit = until(attacking(h, [killer]), 'alice', 'main2');
    expect(say(structuredClone(hit), 'End', at_('carol')).g.winner ?? null).toBe(null);
    expect(say(hit, 'End', at_('bob')).g.winner).toBe('alice');
    expect(say(until(attacking(h, [cub]), 'alice', 'main2'), 'End', at_('bob')).g.winner ?? null).toBe(null);
  });

  it('Professor Hojo: the first of your turn', () => {
    const g = game(['Professor Hojo', BEAR, card('Wand', 'Artifact', '{0}', '{3}: Target creature gets +1/+1 until end of turn.')]);
    const [, bear, foe, wand] = [field(g, 'Professor Hojo'), field(g, 'Bear'), field(g, 'Bear', 'bob'), field(g, 'Wand')];
    mana(g);
    const n = hand(g);
    const one = activate(g, wand, /\+1\/\+1/, aim(bear));
    expect([120 - spent(one), hand(one) - n]).toEqual([1, 1]);
    const two = activate(one, wand, /\+1\/\+1/, aim(bear));
    expect([spent(one) - spent(two), hand(two) - n]).toEqual([3, 1]);
    const other = activate(structuredClone(g), wand, /\+1\/\+1/, aim(foe));
    expect([120 - spent(other), hand(other) - n]).toEqual([3, 0]);
  });

  it('Faramir, Prince of Ithilien: did they come?', () => {
    const g = game(['Faramir, Prince of Ithilien', BEAR]);
    field(g, 'Faramir, Prince of Ithilien');
    const foe = field(g, 'Bear', 'bob');
    const peace = mine(g);
    expect(tokens(peace, 'alice', 'Human Soldier').length).toBe(0);
    const n = hand(until(g, 'bob', 'main1'));
    expect(hand(until(g, 'alice', 'upkeep')) - n).toBe(1);
    expect(tokens(until(raid(g, [foe]), 'alice', 'main1'), 'alice', 'Human Soldier').length).toBe(3);
  });

  it('Maralen, Fae Ascendant: one of this turn’s cards', () => {
    const g = game(['Maralen, Fae Ascendant', card('One', 'Instant', '{1}', 'You gain 1 life.'), card('Two', 'Instant', '{2}', 'You gain 2 life.'), beast('Elf', 'Elf')]);
    mana(g);
    onTop(g, 'bob', 'One', 'Two');
    const { g: s } = say(g, 'Maralen, Fae Ascendant', {}, to(bob));
    mana(s, 'alice', 0);
    const [one, two] = ['One', 'Two'].map((n) => s.zones.exile.find((x) => s.cards[s.objects[x]!.card]!.name === n)!);
    expect([casts(s, one!).length, casts(s, two!).length]).toEqual([1, 0]);
    const t = say(s, 'Elf', {}, to(bob)).g;
    expect(casts(t, two!).length).toBe(1);
    const cast = settle(act(t, { type: 'cast', player: 'alice', object: two } as never));
    expect([life(cast, 'alice'), casts(cast, one!).length]).toEqual([[22], 0]);
    expect(casts(mine(s), one!).length).toBe(0);
  });

  it('Shelob, Dread Weaver: her larder', () => {
    const g = game(['Shelob, Dread Weaver', beast('Fly', 'Insect', '{2}'), beast('Moth', 'Insect', '{3}')]);
    mana(g);
    const [shelob, fly, moth] = [field(g, 'Shelob, Dread Weaver'), field(g, 'Fly', 'bob'), field(g, 'Moth', 'bob')];
    const s = dies(dies(g, fly), moth);
    expect(zones(s, fly, moth)).toEqual(['exile', 'exile']);
    const t = activate(s, shelob, /Put two/, { costs: { returned: [fly] } });
    expect([zone(t, fly), counters(t, shelob)]).toEqual(['graveyard', 2]);
    refused(() => activate(structuredClone(t), shelob, /mana value X/, { x: 2, ...aim(moth) }));
    const u = activate(t, shelob, /mana value X/, { x: 3, ...aim(moth) });
    expect([zone(u, moth), owner(u, moth), u.objects[moth]!.tapped]).toEqual(['battlefield', ['alice'], true]);
  });

  it('River Song’s Diary: four of them, and one is told again', () => {
    const g = game(["River Song's Diary", ZIP]);
    const diary = field(g, "River Song's Diary");
    let s = g;
    for (let i = 0; i < 3; i++) s = say(s, 'Zip').g;
    expect([s.zones.exile.length, life(upkeep(s, yes), 'alice')]).toEqual([3, [23]]);
    s = say(s, 'Zip').g;
    expect(s.zones.graveyard.alice!.length).toBe(0);
    expect([life(upkeep(s, yes), 'alice'), zone(s, diary)]).toEqual([[25], 'battlefield']);
  });

  it('Marchesa, Resolute Monarch: while nobody has reached you', () => {
    const g = game(['Invasion of Fiora // Marchesa, Resolute Monarch', BEAR]);
    const id = field(g, 'Invasion of Fiora // Marchesa, Resolute Monarch');
    g.objects[id]!.face = 1;
    const foe = field(g, 'Bear', 'bob');
    const quiet = until(g, 'alice', 'main1');
    void quiet;
    expect(life(upkeep(g), 'alice')).toEqual([19]);
    expect(life(until(raid(g, [foe]), 'alice', 'draw'), 'alice')).toEqual([18]);
  });

  it('Spider-Man 2099: not in your first three turns; from anywhere else', () => {
    const g = game(['Spider-Man 2099', ZIP, BEAR]);
    mana(g);
    const id = give(g, 'alice', 'Spider-Man 2099', 'hand');
    expect(casts(g, id).length).toBe(0);
    g.players.alice!.turnsBegun = 4;
    expect(casts(g, id).length).toBe(1);
    const h = game(['Spider-Man 2099', ZIP, card('Back', 'Sorcery', '{0}', 'You gain 1 life.\nFlashback {0}')]);
    field(h, 'Spider-Man 2099');
    expect(life(later(say(structuredClone(h), 'Zip').g), 'bob')).toEqual([20]);
    const again_ = yard(h, 'Back');
    const s = settle(act(h, { type: 'cast', player: 'alice', object: again_ } as never));
    expect(life(later(s, to(bob)), 'alice', 'bob')).toEqual([21, 18]);
    expect(zone(s, again_)).toBe('exile');
  });

  it('Desert Warfare: Deserts come back, and make men', () => {
    const g = game(['Desert Warfare', card('Dune', 'Land — Desert', '', '{T}: Add {C}.'), free('Give', 'Instant', 'Sacrifice a land.'), free('Toss', 'Instant', 'Discard a card.')]);
    field(g, 'Desert Warfare');
    const dunes = Array.from({ length: 5 }, () => field(g, 'Dune'));
    const s = until(g, 'alice', 'beginning_of_combat');
    void s;
    const fought = until(g, 'alice', 'main2');
    expect(tokens(fought, 'alice', 'Sand Warrior').length).toBe(5);
    const gone = say(g, 'Give', {}, { sacrifice: { kind: 'sacrifice', objects: [dunes[0]] } } as never).g;
    expect([zone(gone, dunes[0]!), zone(until(gone, 'bob', 'upkeep'), dunes[0]!)]).toEqual(['graveyard', 'battlefield']);
  });

  it('Oscorp Industries: played if it was thrown away', () => {
    const g = game(['Oscorp Industries', free('Toss', 'Instant', 'Discard a card.')]);
    const id = give(g, 'alice', 'Oscorp Industries', 'hand');
    const s = say(g, 'Toss', {}, { discard: { kind: 'discard', objects: [id] } } as never).g;
    expect([zone(s, id), casts(s, id).length, casts(mine(s), id).length]).toEqual(['graveyard', 1, 0]);
    const t = settle(act(s, { type: 'play_land', player: 'alice', object: id } as never));
    expect([zone(t, id), t.objects[id]!.tapped, life(t, 'alice')]).toEqual(['battlefield', true, [18]]);
  });

  it('Green Sun’s Twilight, Nissa, Steward of Elements: off the top', () => {
    const g = game(["Green Sun's Twilight", 'Nissa, Steward of Elements', BEAR, ZIP, beast('Big', 'Beast', '{5}')]);
    mana(g);
    const top = onTop(g, 'alice', 'Zip', 'Bear', 'Forest', 'Zip', 'Zip', 'Zip');
    const [, bear, wood] = top;
    const take = picks((p) => p.candidates.filter((x) => x === bear || x === wood).slice(0, p.max));
    const small = say(structuredClone(g), "Green Sun's Twilight", { x: 2 }, take).g;
    expect([zones(small, bear!, wood!), deck(small)[0], deck(small).at(-1)]).toEqual([['hand', 'hand'], top[3], top[0]]);
    const large = say(structuredClone(g), "Green Sun's Twilight", { x: 5 }, { ...take, ...option((p) => p.options.find((o) => /battlefield/.test(o)) ?? p.options[0]!) }).g;
    expect(zones(large, bear!, wood!)).toEqual(['battlefield', 'battlefield']);
    const { g: s, id } = say(g, 'Nissa, Steward of Elements', { x: 4 });
    const go = (name: string) => { const t = structuredClone(s); const [x] = onTop(t, 'alice', name); return zone(activate(t, id, /Look at the top/, {}, { ...yes, ...picks((p) => p.candidates) }), x!); };
    expect([go('Forest'), go('Bear'), go('Big'), go('Zip')]).toEqual(['battlefield', 'battlefield', 'library', 'library']);
  });

  it('Neyith of the Dire Hunt, Mighty Servant of Leuk-o, Blitzball Stadium', () => {
    const g = game(['Neyith of the Dire Hunt', BEAR, TITAN, free('Brawl', 'Instant', 'Target creature you control fights target creature you don\'t control.')]);
    const [, bear, cub, foe] = [field(g, 'Neyith of the Dire Hunt'), field(g, 'Bear'), field(g, 'Bear'), field(g, 'Bear', 'bob')];
    const n = hand(g);
    expect(hand(say(structuredClone(g), 'Brawl', aim(bear, foe)).g) - n).toBe(1);
    lands(g, 'alice', 3, 'Mountain');
    const foe2 = field(g, 'Titan', 'bob');
    const met = blocking(g, [bear, cub], [[foe, bear], [foe2, cub]], { ...pay(true), ...onto(bear) });
    expect([size(met, bear)[0], hand(met) - n]).toEqual([4, 1]);
    refused(() => blocking(g, [bear, cub], [[foe2, cub]], { ...pay(true), ...onto(bear) }));
    const h = game(['Mighty Servant of Leuk-o', TITAN, BEAR]);
    const servant = field(h, 'Mighty Servant of Leuk-o');
    const crew = [field(h, 'Titan'), field(h, 'Titan'), field(h, 'Bear')];
    const ride = (...ids: string[]) => attacking(useIts(structuredClone(h), servant, { costs: { crew: ids } }), [servant]);
    const drew = (s: GameState) => hand(until(s, 'alice', 'main2')) - hand(s);
    expect([drew(ride(crew[0]!)), drew(ride(crew[0]!, crew[2]!)), drew(ride(...crew))]).toEqual([0, 2, 0]);
    const k = game(['Blitzball Stadium', BEAR]);
    mana(k);
    const [a, b] = [field(k, 'Bear'), field(k, 'Bear')];
    const { g: s, id } = say(k, 'Blitzball Stadium', { x: 2 }, { trigger_targets: { kind: 'trigger_targets', targets: [[obj(a), obj(b)]] } } as never);
    expect([counters(s, a), counters(s, b)]).toEqual([1, 1]);
    plus(s, a, 1, 'flying');
    s.objects[id]!.tapped = false;
    mana(s);
    const kick = attacking(activate(s, id, /Go for the Goal/, aim(a)), [a]);
    expect(hand(until(kick, 'alice', 'main2')) - hand(kick)).toBe(2);
  });
});

/** Rolls until it comes out like this. */
const rolled = (g: GameState, go: (x: GameState) => GameState, want: (x: GameState) => boolean) => {
  for (let seed = 1; seed < 400; seed++) {
    const x = structuredClone(g);
    (x as unknown as { rng: number }).rng = seed * 7919;
    const s = go(x);
    if (want(s)) return s;
  }
  throw new Error('never');
};

describe('one of a kind', () => {
  it('Wand of Wonder: so many spells of theirs', () => {
    const g = game(['Wand of Wonder', ZIP, BEAR], { players: 3 });
    mana(g);
    const wand = field(g, 'Wand of Wonder');
    const theirs = ['bob', 'carol'].flatMap((p) => onTop(g, p, 'Bear', 'Zip'));
    const n = deck(g, 'bob').length;
    const go = (x: GameState) => activate(x, wand, /Roll/, {}, { ...yes, ...picks((p) => p.candidates.slice(0, p.max)) });
    const two = rolled(g, go, (s) => life(s, 'alice')[0] === 22);
    expect([zones(two, theirs[0]!, theirs[1]!, theirs[3]!), deck(two, 'bob').length]).toEqual([['library', 'graveyard', 'graveyard'], n - 1]);
    const one = rolled(g, go, (s) => life(s, 'alice')[0] === 21);
    expect(one.zones.exile.length).toBe(1);
  });

  it('The Deck of Many Things: every row of it', () => {
    const g = game(['The Deck of Many Things', TITAN, free('Kill', 'Instant', 'Destroy target creature.')], { players: 3 });
    mana(g);
    const id = field(g, 'The Deck of Many Things');
    const dead = yard(g, 'Titan', 'bob');
    for (const x of g.zones.hand.alice!.splice(0)) { g.zones.library.alice!.push(x); g.objects[x]!.zone = 'library'; }
    const go = (x: GameState) => activate(x, id, /Roll/, {}, picks((p) => p.candidates));
    const s = rolled(g, go, (x) => zone(x, dead) === 'battlefield');
    expect(owner(s, dead)).toEqual(['alice']);
    const done = say(s, 'Kill', aim(dead)).g;
    expect([done.players.bob!.lost, done.players.carol!.lost ?? false]).toEqual([true, false]);
    expect(hand(rolled(g, go, (x) => hand(x) > 0))).toBe(2);
    while (hand(g) < 20) give(g, 'alice', 'Kill', 'hand');
    expect(hand(go(g))).toBe(0);
  });

  it('Selective Obliteration: what isn’t only that color', () => {
    const g = game(['Selective Obliteration', beast('Red', 'Goblin', '{R}'), beast('Green', 'Elf', '{G}'), beast('Gold', 'Ogre', '{R}{G}'), beast('Grey', 'Golem', '{1}')]);
    mana(g);
    const mine_ = ['Red', 'Green', 'Gold', 'Grey'].map((n) => field(g, n));
    const his = ['Red', 'Green', 'Gold', 'Grey'].map((n) => field(g, n, 'bob'));
    const s = say(g, 'Selective Obliteration', {}, option((p) => (p.player === 'alice' ? 'R' : 'G'))).g;
    expect([zones(s, ...mine_), zones(s, ...his)]).toEqual([['battlefield', 'exile', 'exile', 'battlefield'], ['exile', 'battlefield', 'exile', 'battlefield']]);
  });

  it('Sokrates, Athenian Teacher: cards for both of them', () => {
    const g = game(['Sokrates, Athenian Teacher', beast('Five', 'Beast', '{0}', { power: '5', toughness: '5' })]);
    const [sokrates, five] = [field(g, 'Sokrates, Athenian Teacher'), field(g, 'Five')];
    const s = activate(g, sokrates, /Until end of turn/, aim(five));
    const [a, b] = [hand(s), hand(s, 'bob')];
    const t = until(attacking(s, [five]), 'alice', 'main2');
    expect([life(t, 'bob'), hand(t) - a, hand(t, 'bob') - b]).toEqual([[20], 2, 2]);
  });

  it('Sin, Unending Cataclysm: twice what it takes off', () => {
    const g = game(['Sin, Unending Cataclysm', BEAR, free('Jar', 'Artifact')]);
    mana(g);
    const [bear, jar, his] = [field(g, 'Bear'), field(g, 'Jar'), field(g, 'Bear', 'bob')];
    plus(g, bear, 2);
    plus(g, jar, 3, 'charge');
    plus(g, his, 1);
    const { g: s, id } = say(g, 'Sin, Unending Cataclysm', {}, these(bear, jar));
    expect([counters(s, id), counters(s, bear), counters(s, jar, 'charge'), counters(s, his)]).toEqual([10, 0, 0, 1]);
    const none = say(structuredClone(g), 'Sin, Unending Cataclysm', {}, picks(() => []));
    expect(counters(none.g, none.id)).toBe(0);
  });

  it('Mechtitan Core: all of them back', () => {
    const g = game(['Mechtitan Core', card('Bot', 'Artifact Creature — Construct', '{0}', '', { power: '1', toughness: '1' }), card('Cart', 'Artifact — Vehicle', '{0}', 'Crew 1', { power: '3', toughness: '3' }), BEAR]);
    mana(g);
    const core = field(g, 'Mechtitan Core');
    const parts = [field(g, 'Bot'), field(g, 'Bot'), field(g, 'Cart')];
    field(g, 'Bear');
    expect(uses(g, core).filter((a) => (a as { ability: number }).ability === 0).length).toBe(0);
    parts.push(field(g, 'Bot'));
    const s = activate(g, core, /Create Mechtitan/);
    const [titan] = tokens(s, 'alice', 'Mechtitan');
    expect([size(s, titan!), [...now(s, titan!).supertypes], [...now(s, titan!).colors].length, zones(s, core, ...parts)]).toEqual([[10, 10], ['Legendary'], 5, ['exile', 'exile', 'exile', 'exile', 'exile']]);
    const t = dies(s, titan!);
    expect([zones(t, core, ...parts), parts.every((x) => t.objects[x]!.tapped)]).toEqual([['exile', 'battlefield', 'battlefield', 'battlefield', 'battlefield'], true]);
  });

  it('Jin Sakai, Ghost of Tsushima; Firkraag, Cunning Instigator', () => {
    const g = game(['Jin Sakai, Ghost of Tsushima', BEAR], { players: 3 });
    const [, bear, cub] = [field(g, 'Jin Sakai, Ghost of Tsushima'), field(g, 'Bear'), field(g, 'Bear')];
    const alone: Kinds = { trigger_targets: { kind: 'trigger_targets', modes: [0], targets: [] } as never };
    expect(has(attacking(structuredClone(g), [bear], alone), bear, 'double_strike')).toBe(true);
    expect(has(attacking(structuredClone(g), [bear, cub], alone), bear, 'double_strike')).toBe(false);
    const h = game(['Firkraag, Cunning Instigator', BEAR], { players: 3 });
    const [firkraag, foe] = [field(h, 'Firkraag, Cunning Instigator'), field(h, 'Bear', 'bob')];
    const hit = attacking(h, [firkraag], onto(foe));
    const n = deck(hit).length;
    const t = raid(hit, [foe], carol);
    expect([life(t, 'carol'), counters(t, firkraag), n - deck(t).length]).toEqual([[18], 1, 1]);
    const free_ = raid(h, [foe], carol);
    expect(counters(free_, firkraag)).toBe(0);
  });

  it('Dragon’s Fire, Soul Immolation: what was shown, or given', () => {
    const g = game(["Dragon's Fire", TITAN, beast('Wyrm', 'Dragon', '{0}', { power: '6', toughness: '6' })]);
    mana(g);
    const titan = field(g, 'Titan', 'bob');
    expect(say(structuredClone(g), "Dragon's Fire", aim(titan)).g.objects[titan]!.damage).toBe(3);
    const wyrm = give(g, 'alice', 'Wyrm', 'hand');
    expect(say(g, "Dragon's Fire", { ...aim(titan), extras: ['behold'], costs: { reveal: [wyrm] } }).g.objects[titan]!.damage).toBe(6);
    const h = game(['Soul Immolation', TITAN, BEAR]);
    mana(h);
    const [bear, foe] = [field(h, 'Bear'), field(h, 'Titan', 'bob')];
    refused(() => say(structuredClone(h), 'Soul Immolation', { x: 3, costs: { blighted: [bear] } }));
    const s = say(h, 'Soul Immolation', { x: 2, costs: { blighted: [bear] } }).g;
    expect([zone(s, bear), s.objects[foe]!.damage, life(s, 'bob')]).toEqual(['graveyard', 2, [18]]);
  });

  it('Angelic Arbiter: a spell or an attack', () => {
    const g = game(['Angelic Arbiter', ZIP, BEAR]);
    field(g, 'Angelic Arbiter');
    const foe = field(g, 'Bear', 'bob');
    const zip = give(g, 'bob', 'Zip', 'hand');
    const t = until(g, 'bob', 'main1');
    expect(casts(t, zip, 'bob').length).toBe(1);
    const said_ = settle(act(t, { type: 'cast', player: 'bob', object: zip } as never));
    refused(() => settle(act(settle(said_, {}, (x) => x.pending?.kind === 'declare_attackers'), { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [{ attacker: foe, target: alice }] } } as never)));
    const after = raid(g, [foe]);
    expect(casts(after, zip, 'bob').length).toBe(0);
  });

  it('Goldberry, River-Daughter: a counter of each kind, and back', () => {
    const g = game(['Goldberry, River-Daughter', BEAR]);
    mana(g);
    const [gold, bear] = [field(g, 'Goldberry, River-Daughter'), field(g, 'Bear')];
    plus(g, bear, 3);
    plus(g, bear, 2, 'charge');
    plus(g, gold, 1);
    const s = activate(g, gold, /each kind/, aim(bear));
    expect([counters(s, gold), counters(s, gold, 'charge'), counters(s, bear), counters(s, bear, 'charge')]).toEqual([1, 1, 3, 1]);
    s.objects[gold]!.tapped = false;
    const n = hand(s);
    const t = activate(s, gold, /one or more/, aim(bear), option((p) => (p.options.includes('done') ? 'done' : p.options.find((o) => /charge/.test(o))!)));
    expect([counters(t, gold, 'charge'), counters(t, gold), counters(t, bear, 'charge'), hand(t) - n]).toEqual([0, 1, 2, 1]);
  });

  it('The Master, Multiplied: his copies stay', () => {
    const g = game(['The Master, Multiplied', free('Men', 'Sorcery', 'Create two 1/1 white Soldier creature tokens.'), free('Rite', 'Enchantment', 'At the beginning of your upkeep, sacrifice a creature.'), free('Offer', 'Sorcery', 'Sacrifice a creature.'), BEAR], { players: 3 });
    const master = field(g, 'The Master, Multiplied');
    const s = until(attacking(g, [master], { ...yes, ...first }), 'alice', 'end');
    expect(s.zones.battlefield.filter((x) => s.objects[x]!.token).length).toBe(1);
    const h = say(g, 'Men').g;
    field(h, 'Rite');
    const kept = upkeep(h, { sacrifice: ((p: { candidates: string[]; count: number }) => ({ kind: 'sacrifice', objects: p.candidates.slice(0, p.count) })) as never });
    expect([zone(kept, master), tokens(kept, 'alice', 'Soldier').length]).toEqual(['graveyard', 2]);
    const own = say(h, 'Offer', {}, { sacrifice: ((p: { candidates: string[] }) => ({ kind: 'sacrifice', objects: [p.candidates.find((x) => x !== master)] })) as never }).g;
    expect(tokens(own, 'alice', 'Soldier').length).toBe(1);
  });

  it('Perplexing Chimera: theirs for yours', () => {
    const g = game(['Perplexing Chimera', beast('Bull', 'Ox', '{0}', { power: '4', toughness: '4' }), free('Bolt', 'Instant', 'Bolt deals 3 damage to any target.')]);
    const chimera = field(g, 'Perplexing Chimera');
    const t = until(g, 'bob', 'main1');
    const bull = give(t, 'bob', 'Bull', 'hand');
    const s = settle(act(structuredClone(t), { type: 'cast', player: 'bob', object: bull } as never), { ...yes, ...KEEP });
    expect(owner(s, chimera, bull)).toEqual(['bob', 'alice']);
    const bolt = give(t, 'bob', 'Bolt', 'hand');
    const back = settle(act(t, { type: 'cast', player: 'bob', object: bolt, targets: [[alice]] } as never), { ...yes, copy_targets: { kind: 'copy_targets', targets: [[bob]] } as never });
    expect([life(back, 'alice', 'bob'), owner(back, chimera)]).toEqual([[20, 17], ['bob']]);
  });

  it('Hot Pursuit: they all come to you', () => {
    const g = game(['Hot Pursuit', BEAR, free('Smash It', 'Instant', 'Destroy target enchantment.')], { players: 4 });
    mana(g);
    const foe = field(g, 'Bear', 'bob');
    const { g: s, id } = say(g, 'Hot Pursuit', {}, onto(foe));
    const goaded = (x: GameState) => (now(x, foe).combat as { goaded?: boolean }[]).some((c) => c.goaded);
    expect([Boolean(s.objects[foe]!.suspected), goaded(s), goaded(say(structuredClone(s), 'Smash It', aim(id)).g)]).toEqual([true, true, false]);
    const early = until(structuredClone(s), 'alice', 'beginning_of_combat');
    expect(owner(early, foe)).toEqual(['bob']);
    s.players.carol!.lost = true;
    s.players.dave!.lost = true;
    s.objects[foe]!.tapped = true;
    const t = until(attacking(s, [foe]), 'alice', 'main2');
    expect([owner(t, foe), life(t, 'bob'), has(t, foe, 'haste'), owner(until(t, 'bob', 'upkeep'), foe)]).toEqual([['alice'], [18], true, ['bob']]);
  });

  it('Primordial Mist, Altar of the Wretched', () => {
    const g = game(['Primordial Mist', BEAR]);
    const mist = field(g, 'Primordial Mist');
    const [bear] = onTop(g, 'alice', 'Bear');
    const s = mine(until(g, 'alice', 'end', yes), yes);
    void s;
    const t = until(g, 'bob', 'upkeep', yes);
    const hidden = t.zones.battlefield.find((x) => t.objects[x]!.faceDown)!;
    expect(hidden).toBe(bear);
    const back = mine(t, { may: { kind: 'may', yes: false } });
    const out = activate(back, mist, /Exile a face-down/, { costs: { exile: [hidden] } });
    expect([zone(out, hidden), casts(out, hidden).length, casts(until(out, 'bob', 'main1', { may: { kind: 'may', yes: false } }), hidden).length]).toEqual(['exile', 1, 0]);
    const h = game(['Altar of the Wretched // Wretched Bonemass', beast('Bat', 'Bat', '{0}', { oracle_text: 'Flying, lifelink', keywords: ['Flying', 'Lifelink'] }), beast('Ward', 'Knight', '{0}', { oracle_text: 'Protection from red', keywords: ['Protection'] })]);
    mana(h);
    const altar = field(h, 'Altar of the Wretched // Wretched Bonemass');
    const [bat, knight] = [field(h, 'Bat'), yard(h, 'Ward')];
    const made = useIts(h, altar, { costs: { exile: [bat, knight] } });
    expect([made.objects[altar]!.face, size(made, altar), ['flying', 'lifelink', 'protection', 'trample'].map((k) => has(made, altar, k))]).toEqual([1, [4, 4], [true, true, true, false]]);
  });

  it('Yidaro, Wandering Monster; Gollum, Obsessed Stalker: all game long', () => {
    const g = game(['Yidaro, Wandering Monster', ZIP]);
    let s = g;
    const at: (string | undefined)[] = [];
    for (let i = 0; i < 4; i++) {
      const id = give(s, 'alice', 'Yidaro, Wandering Monster', 'hand');
      mana(s);
      s = settle(act(s, legalActions(s, 'alice').find((a) => a.type === 'activate' && a.object === id)!));
      at.push(zone(s, id));
      if (i === 1) s = mine(s);
    }
    expect(at).toEqual(['library', 'library', 'library', 'battlefield']);
    const h = game(['Gollum, Obsessed Stalker', ZIP], { players: 3 });
    const gollum = field(h, 'Gollum, Obsessed Stalker');
    const hit = mine(until(attacking(h, [gollum]), 'alice', 'main2'));
    const two = say(say(hit, 'Zip').g, 'Zip').g;
    expect(life(until(two, 'bob', 'upkeep'), 'alice', 'bob', 'carol')).toEqual([22, 17, 20]);
  });
});
void [ending, dies, carol, GROW, again, legalActions];

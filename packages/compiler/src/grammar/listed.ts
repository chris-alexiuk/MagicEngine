import type { AbilityNode, AmountExpr, ConditionNode, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import { Binder } from './binder.js';
import { parseCount } from './amounts.js';
import { parseFilter, parseKeywordList, parsePlayerRef } from './nouns.js';
import { all, choose, each, filterOf, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { cap, cards, CHOSEN, CREATED, effectsOf, manaValue, MOVED, move, YOU, type Reader } from './whole.js';

/**
 * The list of cards by how much they are played, from 150 on (after by-rank.ts and further.ts): sentences few cards have, made of the
 * effects everything else is made of.
 */
const node = (type: string, more: object = {}): EffectNode => ({ type, ...more }) as EffectNode;
const cond = (type: string, more: object = {}): ConditionNode => ({ type, ...more }) as unknown as ConditionNode;
const rule = (effect: object, text = ''): AbilityNode => ({ kind: 'static', text, effect }) as unknown as AbilityNode;
const playerRule = (name: string, more: object = {}): AbilityNode => rule({ type: 'player_rule', who: 'you', rule: name, ...more });
const amountIs = (amount: object, op: string, n: number | AmountExpr): ConditionNode => cond('amount', { amount, op, n });
const EACH: Ref = { ref: 'each_player' };
const SELF: Ref = { ref: 'self' };
const IT: Ref = { ref: 'affected' };
const PICKED: Ref = { ref: 'picked' };
const TARGET: Ref = { ref: 'target', index: 0 };
const CREATURE: ObjectFilter = { types: ['Creature'] };
const YOURS: ObjectFilter = { controller: 'you', ...CREATURE };
const EVENT: AmountExpr = { kind: 'event' };
const howMany = (how: string, more: object = {}): AmountExpr => ({ kind: 'moved_this_way', how, ...more }) as AmountExpr;
const power = (of: Ref): AmountExpr => ({ kind: 'stat', stat: 'power', of });
const mark = (what: Ref): EffectNode => choose(what, { amount: 1, mark: true });
const controllerOf = (of: Ref): Ref => ({ ref: 'controller_of', of });
/** What a text says after its first part, with "it" and "that creature" being this. */
const about = (thing: Ref, text: string, b: Binder): EffectNode[] | null => {
  const c = b.clone();
  c.it = c.card = thing;
  c.named = { ...c.named, 'that creature': thing, 'that card': thing, 'that permanent': thing, 'that land': thing };
  const out = effectsOf(text, c);
  if (!out?.length) return null;
  b.adopt(c);
  return out;
};

export const LISTED: Reader[] = [
  // Ward, for something other than mana (CR 702.21a): Auntie Ool, Cursewretch; The Serpent Society; Raubahn, Bull of Ala Mhigo.
  [
    /^(Counter that spell or ability) unless that player (?:blights (\d+)|gets (\w+) poison counters|pays life equal to (.+))\.$/,
    (m, b) => {
      const effects = effectsOf(`${m[1]}.`, b);
      const them = effects && parsePlayerRef('that player', b);
      if (!effects?.length || !them) return null;
      const life = m[4] ? parseCount(m[4], b) : null;
      const action = m[2]
        ? node('blight', { amount: Number(m[2]), who: them })
        : m[3]
          ? node('get_counters', { counter: 'poison', amount: num(m[3]), who: them })
          : life && node('lose_life', { amount: life, who: them, paid: true });
      return action && [node('unless_does', { payer: them, action: [action], effects })];
    },
  ],
  // Radiant Lotus.
  [
    /^Choose a color\. (Target player) adds (\w+) mana of the chosen color for each artifact sacrificed this way\.$/,
    (m, b) => {
      const them = parsePlayerRef(m[1]!, b);
      const n = num(m[2]!);
      return them && n
        ? [node('choose_value', { choice: 'color' }), node('players_do', { players: them, effects: [node('add_mana', { options: [['chosen']], times: { ...howMany('sacrificed'), times: n } })] })]
        : null;
    },
  ],
  // Omnath, Locus of All.
  [
    /^Look at the top card of your library\. You may reveal that card if it has three or more colored mana symbols in its mana cost\. If you do, add three mana in any combination of its colors and put it into your hand\. If you don't reveal it, put it into your hand\.$/,
    () => {
      const it: Ref = { ref: 'looked_at' };
      const hand = move(it, 'hand');
      const mana = node('may', { effects: [node('look_at_top', { amount: 1, who: YOU, reveal: true }), node('add_mana', { combination: { amount: 3, colors: [], of: it } })] });
      return [node('look_at_top', { amount: 1, who: YOU }), node('if', { cond: amountIs({ kind: 'stat', stat: 'colored_symbols', of: it }, 'ge', 3), effects: [mana] }), hand];
    },
  ],
  // Grimoire of the Dead; Vraska, the Silencer.
  [
    /^(Put all creature cards from all graveyards onto the battlefield under your control\.) They're (black Zombies) in addition to their other colors and types\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      return first?.length === 1 ? [...first, node('modify', { what: MOVED, addColors: ['B'], subtypes: ['Zombie'], retainTypes: true, until: 'game' })] : null;
    },
  ],
  [
    /^You may pay ((?:\{\w+\})+)\. If you do, return (?:it|that card) to the battlefield tapped under your control\. It's a (\w+) artifact with (QUOTED_\d+),? and it loses all other card types\.$/i,
    (m, b) => {
      const back = about(b.it ?? { ref: 'trigger_object' }, 'Return it to the battlefield tapped under your control.', b);
      const gains = back && about(MOVED, `It gains ${m[3]}.`, b);
      if (gains?.length !== 1 || gains[0]!.type !== 'modify') return null;
      return [node('may_pay', { cost: m[1]!, effects: [...back!, { ...gains[0]!, types: ['Artifact'], subtypes: [m[2]!], until: 'game' } as EffectNode] })];
    },
  ],
  // Nahiri, Forged in Fury: of the two ways to cast it, one is for nothing.
  [
    /^(Exile the top card of your library\. You may play that card this turn\.) You may cast (\w+) spells this way without paying their mana costs\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const filter = filterOf(m[2]!, b);
      return first?.length && filter ? [...first, node('if', { cond: cond('is', { of: { ref: 'exiled_this_way' }, filter }), effects: [node('grant_play', { what: { ref: 'exiled_this_way' }, mode: 'cast', until: 'eot', free: true })] })] : null;
    },
  ],
  // Lantern of Insight.
  // Thieving Amalgam.
  [
    /^(?:You m|M)anifest the top card of that player's library\.$/,
    (_m, b) => {
      const them = parsePlayerRef('that player', b);
      return them && [node('manifest', { amount: 1, from: them, who: YOU })];
    },
  ],
  // Vastwood Hydra.
  [
    /^You may distribute a number of \+1\/\+1 counters equal to the number of \+1\/\+1 counters on ~ among any number of creatures you control\.$/,
    () => [node('may', { effects: [node('add_counters', { choose: YOURS, counter: '+1/+1', amount: { kind: 'counters', of: SELF, counter: '+1/+1' }, divided: true })] })],
  ],
  // Roar of Resistance.
  [
    /^Creatures attacking your opponents and\/or planeswalkers they control get \+(\d+)\/\+(\d+) until end of turn\.$/,
    (m) => [node('modify', { what: all({ ...CREATURE, combat: 'attacking', attackingYouOrYours: false }), power: Number(m[1]), toughness: Number(m[2]), until: 'eot' })],
  ],
  // Kratos, God of War.
  [
    /^~ deals damage to that player equal to the number of creatures that player controls that didn't attack this turn\.$/,
    (_m, b) => {
      const them = parsePlayerRef('that player', b);
      return them && [node('deal_damage', { amount: { kind: 'count', filter: { ...CREATURE, controlledBy: them, except: { attackedThisTurn: true } } }, to: them })];
    },
  ],
  // Jace, Multiverse Architect.
  [
    /^(They|That player) may pay ((?:\{[^}]+\})+)\. If they don't, creatures they control can't attack (\w+)s you control this turn\.$/,
    (m, b) => {
      const them = parsePlayerRef('that player', b);
      const theirs = { ...CREATURE, controlledBy: { ref: 'chosen_player' } } as ObjectFilter;
      const banned = rule({ type: 'attack_tax', banned: true, cost: '', filter: theirs, planeswalkers: { controller: 'you', subtypes: [m[3]!], types: ['Planeswalker'] } });
      return them && [node('may_pay', { payer: them, cost: m[2]!, effects: [], else: [node('standing_rule', { until: 'eot', who: them, text: m[0]!, abilities: [banned] })] })];
    },
  ],
  // Apothecary White: a Food for each of them.
  [
    /^(You c|C)reate (an? .+? token) for each player being attacked\.$/,
    (m, b) => {
      const made = effectsOf(`Create ${m[2]}.`, b);
      return made?.length === 1 && made[0]!.type === 'create_token' ? [{ ...made[0]!, amount: { kind: 'players', who: 'each', attackedNow: true, times: 1 } } as EffectNode] : null;
    },
  ],
  // Sadistic Shell Game.
  [
    /^Starting with the next opponent in turn order, each player chooses a creature you don't control\. Destroy the chosen creatures\.$/,
    () => {
      const one = (chooser: Ref) => choose(all({ ...CREATURE, controller: 'not_you' }), { chooser, amount: 1, mark: true });
      return [node('for_each', { players: each('opponents', { from: 'you' }), effects: [one(EACH)] }), one(YOU), node('destroy', { what: PICKED })];
    },
  ],
  // World War Hulk.
  [
    /^The next (.+? spell) you cast this turn can be cast without paying its mana cost\.$/,
    (m, b) => {
      const filter = cards(m[1]!.replace(/ spell$/, ' card'), b);
      return filter && [node('next_spell', { filter, free: true })];
    },
  ],
  // Acererak the Archlich.
  [
    /^For each opponent, (?:you )?(create .+? token) unless that player sacrifices (an? .+?)(?: of their choice)?\.$/,
    (m, b) => {
      const made = effectsOf(cap(`${m[1]}.`), b);
      const filter = filterOf(m[2]!.replace(/^an? /, ''), b);
      return made?.length && filter
        ? [node('for_each', { players: each('opponents'), effects: [node('unless_does', { payer: EACH, action: [node('sacrifice_choice', { who: EACH, filter, amount: 1 })], effects: made })] })]
        : null;
    },
  ],
  // Shriekwood Devourer.
  [
    /^Untap up to X (lands), where X is the greatest power among those creatures\.$/,
    () => [node('untap_chosen', { filter: { types: ['Land'] }, amount: { kind: 'greatest', stat: 'power', filter: { ...YOURS, combat: 'attacking' } } })],
  ],
  // Killing Wave: everybody has said so before anything is sacrificed.
  [
    /^For each creature, its controller sacrifices it unless they pay X life\.$/,
    (_m, b) => {
      if (!b.xAllowed) return null;
      const theirs = node('for_each', { objects: all({ ...CREATURE, controlledBy: EACH }), effects: [node('unless_does', { payer: EACH, action: [node('lose_life', { amount: 'X', who: EACH, paid: true })], effects: [mark(IT)] })] });
      return [node('for_each', { players: each('each'), effects: [theirs] }), node('sacrifice', { what: PICKED, byController: true })];
    },
  ],
  // Elven Passage; Sarkhan, Dragon Ascendant (CR 701.4a).
  [
    /^(.*?)You may behold an? (\w+)\. If you do, (.+)$/s,
    (m, b) => {
      const first = m[1] ? effectsOf(m[1], b) : [];
      const filter = first && filterOf(m[2]!, b);
      // Elven Passage: "that land" is the one found, whatever is beheld since.
      let then = filter && (first.length ? about(CREATED, cap(m[3]!), b) : effectsOf(m[3], b));
      if (!then?.length) return null;
      if (JSON.stringify(then[0]).includes('{"ref":"created"}')) {
        first!.push(mark(CREATED));
        then = JSON.parse(JSON.stringify(then).replaceAll('{"ref":"created"}', '{"ref":"picked"}')) as EffectNode[];
      }
      const where = [{ controller: 'you', ...filter }, { zone: 'hand', owner: 'you', ...filter }] as ObjectFilter[];
      return [...first!, choose(all({ anyOf: where } as ObjectFilter), { amount: 1, optional: true, reveal: true }), node('if', { cond: amountIs({ kind: 'count_of', of: CREATED }, 'ge', 1), effects: then })];
    },
  ],
  // Campfire.
  [
    /^Put all commanders you own from the command zone and from your graveyard into your hand\.$/,
    () => [move(all({ commander: true, owner: 'you', anyOf: [{ zone: 'command' }, { zone: 'graveyard' }] } as ObjectFilter), 'hand')],
  ],
  // Obeka, Splitter of Seconds.
  [
    /^You get that many additional upkeep steps after this phase\.$/,
    (_m, b) => (b.eventAmount ? [node('repeat', { times: EVENT, effects: [node('extra_combat', { phase: 'upkeep_alone' })] })] : null),
  ],
  // Chandra, Legacy of Fire.
  [
    /^Remove a loyalty counter from each of any number of permanents you control\. Exile that many cards from the top of your library\. (You may play them this turn\.)$/,
    (m, b) => {
      const exile = effectsOf(`Exile the top two cards of your library. ${m[1]}`, b);
      return exile?.[0]?.type === 'exile_top'
        ? [choose(all({ controller: 'you', counter: 'loyalty' } as ObjectFilter), { optional: true, then: [node('remove_counters', { what: CREATED, counter: 'loyalty', amount: 1 })] }), { ...exile[0], amount: { kind: 'counters_removed' } } as EffectNode, ...exile.slice(1)]
        : null;
    },
  ],
  // They Came from the Pipes.
  [/^Manifest dread twice\.$/, (_m, b) => { const once = effectsOf('Manifest dread.', b); return once?.length ? [...once, ...structuredClone(once)] : null; }],
  // Combustion Man: "his power".
  [
    /^(Destroy target .+?) unless its controller has ~ deal damage to them equal to (?:his|her|its) power\.$/,
    (m, b) => {
      const effects = effectsOf(`${m[1]}.`, b);
      const what = effects?.length === 1 ? (effects[0]!.what as Ref | undefined) : undefined;
      if (what?.ref !== 'target') return null;
      const payer = controllerOf(what);
      return [node('unless_does', { payer, actions: [[node('deal_damage', { amount: power(SELF), to: payer })]], effects })];
    },
  ],
  // Havengul Lich.
  [
    /^(You may cast target creature card in a graveyard this turn\.) When you cast it this turn, ~ gains all activated abilities of that card until end of turn\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      if (first?.length !== 1 || first[0]!.type !== 'grant_play') return null;
      const spell: Ref = { ref: 'trigger_object' };
      const ability = {
        kind: 'triggered',
        text: 'When you cast it this turn, this creature gains all activated abilities of that card until end of turn.',
        trigger: { type: 'cast', who: 'you', filter: { those: first[0]!.what } as ObjectFilter },
        effects: [node('modify', { what: SELF, abilitiesOf: spell, until: 'eot' })],
      };
      return [...first, node('turn_trigger', { until: 'eot', once: true, ability })];
    },
  ],
  // Self-Destruct.
  [
    /^(Target creature you control) deals X damage to any other target and X damage to itself, where X is its power\.$/,
    (_m, b) => {
      const from = b.addTarget({ what: 'object', filter: YOURS, text: 'target creature you control' });
      const other = b.addTarget({ what: 'any', filter: { types: ['Creature', 'Planeswalker', 'Battle'] }, otherThan: 0, text: 'any other target' } as never);
      return [node('deal_damage', { amount: power(from), to: { ref: 'together', of: [other, from] }, from })];
    },
  ],
  // Froghemoth.
  [
    /^Exile up to that many target cards from their graveyard\. Put a \+1\/\+1 counter on ~ for each creature card exiled this way\. You gain 1 life for each noncreature card exiled this way\.$/,
    (_m, b) => {
      const them = parsePlayerRef('that player', b);
      if (!them || !b.eventAmount) return null;
      const what = b.addTarget({ what: 'object', filter: { zone: 'graveyard', ownedBy: them } as ObjectFilter, countAmount: EVENT, upTo: true, text: 'up to that many target cards from their graveyard' } as never);
      return [move(what, 'exile'), node('add_counters', { what: SELF, counter: '+1/+1', amount: howMany('exiled', { types: ['Creature'] }) }), node('gain_life', { amount: howMany('exiled', { notTypes: ['Creature'] }), who: YOU })];
    },
  ],
  // Mighty Servant of Leuk-o: the ability it gains.
  // Reconstruct History: one of each.
  [
    /^Return (up to one target \w+ card(?:, up to one target \w+ card)+,? and up to one target \w+ card) from your graveyard to your hand\.$/,
    (m, b) => {
      const kinds = [...m[1]!.matchAll(/up to one target (\w+) card/g)].map((x) => x[1]!);
      const what = kinds.map((k) => {
        const filter = cards(`${k} card`, b);
        return filter && b.addTarget({ what: 'object', filter: { zone: 'graveyard', owner: 'you', ...filter } as ObjectFilter, upTo: true, text: `up to one target ${k} card from your graveyard` } as never);
      });
      return what.every(Boolean) ? [move({ ref: 'together', of: what } as Ref, 'hand')] : null;
    },
  ],
  // Rogue Class.
  [
    /^(Exile the top card of (?:that player|target opponent)'s library face down\.) You may look at (?:it|that card) for as long as it remains exiled\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      return first?.length === 1 && first[0]!.type === 'exile_top' ? [{ ...first[0]!, lookAt: true } as EffectNode] : null;
    },
  ],
  // Monstrosity of the Lake.
  [
    /^Tap all (.+?), then put an? (\w+) counter on each of those creatures\.$/,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      return filter && [node('tap', { what: all(filter) }), node('add_counters', { what: all(filter), counter: m[2]!, amount: 1 })];
    },
  ],
  // Ravenloft Adventurer.
  [
    /^(Defending player|That player) loses (\d+) life for each card they own in exile with an? (\w+) counter on it\.$/,
    (m, b) => {
      const them = parsePlayerRef(m[1]!.toLowerCase(), b);
      return them && [node('lose_life', { amount: { kind: 'count', filter: { zone: 'exile', ownedBy: them, counter: m[3]! }, times: Number(m[2]) }, who: them })];
    },
  ],
  // Lost in the Maze.
  [
    /^Tap X target creatures\. Put a stun counter on each of those creatures you don't control\.$/,
    (_m, b) => {
      const tap = effectsOf('Tap X target creatures.', b);
      const what = tap?.length === 1 ? (tap[0]!.what as Ref | undefined) : undefined;
      return what ? [...tap!, node('add_counters', { what: { ref: 'among', of: what, filter: { controller: 'not_you' } } as Ref, counter: 'stun', amount: 1 })] : null;
    },
  ],
  // The Master of Lake-town.
  [/^Draw a card for each graveyard with seven or more cards in it\.$/, () => [node('for_each', { players: each('each'), effects: [node('if', { cond: amountIs({ kind: 'cards', zone: 'graveyard', who: 'each', player: EACH }, 'ge', 7), effects: [node('draw', { amount: 1, who: YOU })] })] })]],

  // Espers to Magicite: what was exiled is what may be aimed at.
  // Rakdos, the Showstopper: every coin first, and then all of them at once.
  [
    /^Flip a coin for each (creature that isn't .+?)\. Destroy each creature whose coin comes up tails\.$/,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      return filter && [node('for_each', { objects: all(filter), effects: [node('flip_coin'), node('if', { cond: cond('won_flip', { not: true }), effects: [mark(IT)] })] }), node('destroy', { what: PICKED })];
    },
  ],
  // Chaos Defiler.
  [
    /^For each opponent, choose an? (.+?) that player controls\. Destroy one of them chosen at random\.$/,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      const one = filter && choose(all({ ...filter, controlledBy: EACH } as ObjectFilter), { amount: 1, mark: true });
      return one && [node('for_each', { players: each('opponents'), effects: [one] }), node('choose_object', { filter: {}, among: PICKED, random: true }), node('destroy', { what: CHOSEN })];
    },
  ],
  // Asmodeus the Archfiend.
  [
    /^Return all cards exiled with ~ to their owner's hand and you lose that much life\.$/,
    () => [move({ ref: 'exiled_with' } as Ref, 'hand'), node('lose_life', { amount: howMany('hand'), who: YOU })],
  ],
  // Earthshape: the land it was.
  [
    /^(Earthbend \d+\.) Then each creature you control with power less than or equal to that land's power gains hexproof and indestructible until end of turn\. (You gain hexproof until end of turn\.)$/,
    (m, b) => {
      const at = b.targets.length;
      const first = effectsOf(m[1], b);
      const last = first?.length && b.targets.length === at + 1 ? effectsOf(m[2], b) : null;
      const what = all({ ...YOURS, power: { op: 'le', n: power({ ref: 'target', index: at }) } } as ObjectFilter);
      return last?.length ? [...first!, node('modify', { what, keywords: [{ id: 'hexproof' }, { id: 'indestructible' }], until: 'eot' }), ...last] : null;
    },
  ],
  // Glen Elendra's Answer; Kadena's Silencer; Summary Dismissal.
  [/^Counter all abilities( your opponents control)?\.$/, (m) => [node('counter', { what: { ref: 'stack_abilities', ...(m[1] ? { who: 'opponents' } : {}) } })]],
  [
    /^Counter all spells your opponents control and all abilities your opponents control\. (Create an? .+?) for each spell and ability countered this way\.$/,
    (m, b) => {
      const made = effectsOf(`${m[1]}.`, b);
      return made?.length === 1 && made[0]!.type === 'create_token'
        ? [node('counter', { what: all({ zone: 'stack', controller: 'opponent' }) }), node('counter', { what: { ref: 'stack_abilities', who: 'opponents' } }), { ...made[0]!, amount: { kind: 'countered_this_way' } } as EffectNode]
        : null;
    },
  ],
  [/^Exile all other spells and counter all abilities\.$/, () => [move(all({ zone: 'stack', other: true }), 'exile'), node('counter', { what: { ref: 'stack_abilities' } })]],
  // Inferno of the Star Mounts (CR 603.12).
  [
    /^(~ gets \+1\/\+0 until end of turn\.) When (?:its|his|her) power becomes (\d+) this way, (it deals \d+ damage to any target\.)$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const own = b.clone();
      Object.assign(own, { targets: [], it: SELF });
      const effects = first && effectsOf(m[3], own);
      if (!effects?.length) return null;
      const ability = { kind: 'triggered', text: `When its power becomes ${m[2]} this way, ${m[3]}`, trigger: { type: 'reflexive' }, targets: own.targets, effects };
      return [...first!, node('if', { cond: amountIs(power(SELF), 'eq', Number(m[2])), effects: [node('reflexive', { abilities: [ability] })] })];
    },
  ],
  // Knowledge Pool.
  [
    /^That player exiles it\. If the player does, they may cast a spell from among other cards exiled with ~ without paying its mana cost\.$/,
    (_m, b) => {
      const them = parsePlayerRef('that player', b);
      const it: Ref = { ref: 'trigger_object' };
      const others = { ref: 'among', of: { ref: 'exiled_with' }, filter: { otherThan: MOVED } } as unknown as Ref;
      return them && [move(it, 'exile'), node('if', { cond: amountIs(howMany('exiled'), 'ge', 1), effects: [node('players_do', { players: them, effects: [node('cast_among_free', { what: others, amount: 1 })] })] })];
    },
  ],
  // Crystalline Giant.
  [
    /^Choose a kind of counter at random that ~ doesn't have on it from among ([^.]+?)\. Put a counter of that kind on ~\.$/,
    (m) => {
      const kinds = m[1]!.split(/, (?:and )?/);
      const options = kinds.map((kind) => kind.replace(' ', '_')).map((counter) => [node('if', { cond: cond('not', { cond: cond('counters', { of: SELF, counter, min: 1 }) }), effects: [node('add_counters', { what: SELF, counter, amount: 1 })] })]);
      return [node('choose_one', { labels: kinds, options, random: true, feasibleOnly: true })];
    },
  ],
  // Baron Strucker, HYDRA Overlord.
  [/^You may have it connive\.$/, (_m, b) => (b.it ? [node('may', { effects: [node('connive', { what: b.it, amount: 1 })] })] : null)],
  // Long River Lurker.
  [
    /^(.+\.) Whenever that creature deals combat damage this turn, (you may exile it\. If you do, return it to the battlefield under its owner's control\.)$/,
    (m, b) => {
      const first = effectsOf(`${m[1]} Whenever that creature deals combat damage this turn, draw a card.`, b);
      const last = first?.at(-1);
      const own = b.clone();
      own.it = { ref: 'trigger_object' };
      const then = last?.type === 'turn_trigger' ? effectsOf(cap(m[2]!), own) : null;
      return then?.length ? [...first!.slice(0, -1), { ...last!, ability: { ...(last!.ability as object), effects: then } } as EffectNode] : null;
    },
  ],
  // Glorious Protector.
  [/^You may (exile any number of .+? you control until ~ leaves the battlefield\.)$/, (m, b) => effectsOf(m[1], b)],
  // Chandra, Dressed to Kill.
  [
    /^((?:.+\. )?~ deals \w+ damage to )up to one (target player or planeswalker\.)$/,
    (m, b) => {
      const read = effectsOf(m[1]! + m[2]!, b);
      const last = b.targets.at(-1) as { upTo?: true } | undefined;
      if (!read?.length || !last) return null;
      last.upTo = true;
      return read;
    },
  ],
  // Shaman of Forgotten Ways.
  [
    /^Each player's life total becomes the number of (.+?) they control\.$/,
    (m, b) => {
      const filter = filterOf(m[1]!, b);
      return filter && [node('for_each', { players: each('each'), effects: [node('set_life', { who: EACH, amount: { kind: 'count', filter: { ...filter, controlledBy: EACH } } })] })];
    },
  ],
  // Jolted Awake.
  [
    /^Choose (up to one target .+? card in your graveyard)\. (You get (?:\{E\})+\.) Then you may pay an amount of \{E\} equal to that card's mana value\. If you do, return it from your graveyard to the battlefield\.$/,
    (m, b) => {
      const back = effectsOf(`Return ${m[1]!.replace(' in your', ' from your')} to the battlefield.`, b);
      const what = back?.length === 1 ? (back[0]!.what as Ref | undefined) : undefined;
      const get = what && effectsOf(m[2], b);
      return get?.length ? [...get, node('if', { cond: amountIs({ kind: 'count_of', of: what }, 'ge', 1), effects: [node('may_pay', { cost: '', energyX: true, xIs: manaValue(what!), effects: back })] })] : null;
    },
  ],
  // Yusri, Fortune's Flame.
  [
    /^Choose a number between 1 and 5\. Flip that many coins\. For each flip you win, draw a card\. For each flip you lose, ~ deals 2 damage to you\. If you won five flips this way, you may cast spells from your hand this turn without paying their mana costs\.$/,
    () => {
      const free = node('if', { cond: amountIs({ kind: 'flips_won' }, 'ge', 5), effects: [node('player_effect', { who: YOU, rule: 'free_from_hand', until: 'eot' })] });
      const flips = [node('flip_coin', { times: 'X' }), node('draw', { amount: { kind: 'flips_won' }, who: YOU }), node('deal_damage', { amount: { kind: 'flips_won', lost: true, times: 2 }, to: YOU }), free];
      return [node('choose_number', { min: 1, max: 5, effects: flips })];
    },
  ],
  // Jhoira of the Ghitu: of the card this cost exiled.
  [
    /^Put (\w+) time counters on the exiled card\. If it doesn't have suspend, it gains suspend\.$/,
    (m) => [node('add_counters', { what: { ref: 'exiled_with' }, counter: 'time', amount: num(m[1]!), gainSuspend: true })],
  ],
  // Drana, the Last Bloodchief.
  [
    /^Defending player chooses an? (.+? card) in your graveyard\. You return that card to the battlefield with an additional \+1\/\+1 counter on it\. The creature is an? (\w+) in addition to its other types\.$/,
    (m, b) => {
      const them = parsePlayerRef('defending player', b);
      const filter = cards(m[1]!, b);
      const back = [move(CREATED, 'battlefield', { counters: { '+1/+1': 1 } }), node('modify', { what: MOVED, subtypes: [m[2]!], retainTypes: true, until: 'game' })];
      return them && filter && [choose(all({ zone: 'graveyard', owner: 'you' }), { chooser: them, filter, amount: 1, then: back })];
    },
  ],
  // Kaervek, the Punisher.
  [
    /^(.+ copy it\. You may cast the copy\.) If you do, (you lose \d+ life\.)$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const then = first?.at(-1)?.type === 'cast_copy_of' ? effectsOf(cap(m[2]!), b) : null;
      return then?.length ? [...first!, node('if', { cond: cond('cast_this_way'), effects: then })] : null;
    },
  ],
  // Chandra, Chill of Compliance.
  [
    /^(Surveil \d+\.) If you put an? (.+? card) into your graveyard this way, put that card into your hand\.$/,
    (m, b) => {
      const first = effectsOf(m[1], b);
      const filter = first && cards(m[2]!, b);
      return filter ? [...first!, move({ ref: 'among', of: { ref: 'graveyard_this_way' }, filter } as unknown as Ref, 'hand')] : null;
    },
  ],
  // Caustic Bronco.
  [
    /^Reveal the top card of your library and put it into your hand\. You lose life equal to that card's mana value if ~ isn't saddled\. Otherwise, each opponent loses that much life\.$/,
    () => {
      const it: Ref = { ref: 'looked_at' };
      const lose = (who: Ref) => [node('lose_life', { amount: manaValue(it), who })];
      return [node('look_at_top', { amount: 1, who: YOU, reveal: true }), node('if', { cond: cond('is', { of: SELF, filter: { saddled: true } }), effects: lose(each('opponents')), else: lose(YOU) }), move(it, 'hand')];
    },
  ],
  // Fatespinner.
  [
    /^That player chooses draw step, main phase, or combat phase\. The player skips each instance of the chosen step or phase this turn\.$/,
    (_m, b) => {
      const them = parsePlayerRef('that player', b);
      const skip = (what: string) => [node('skip_next', { who: them, what, thisTurn: true })];
      return them && [node('choose_one', { chooser: them, labels: ['Draw step', 'Main phase', 'Combat phase'], options: [skip('draw'), skip('main'), skip('every_combat')] })];
    },
  ],
  // Industrial Advancement.
  [
    /^You may sacrifice a creature\. If you do, look at the top X cards of your library, where X is that creature's mana value\. (You may put .+)$/,
    (m, b) => {
      const does = effectsOf("You may sacrifice a creature. If you do, look at the top X cards of your library, where X is that creature's mana value.", b);
      const then = does?.length === 1 ? (does[0]!.then as EffectNode[] | undefined) : undefined;
      const dig = then?.[0]?.type === 'look_at_top' ? effectsOf(`Look at the top five cards of your library. ${m[1]}`, b) : null;
      return dig?.length === 1 && dig[0]!.type === 'dig' ? [{ ...does![0]!, then: [{ ...dig[0], amount: then![0]!.amount }] } as EffectNode] : null;
    },
  ],
  // Rocco, Street Chef.
  [
    /^Each player exiles the top card of their library\. Until your next end step, each player may play the card they exiled this way\.$/,
    () => [node('for_each', { players: each('each'), effects: [node('exile_top', { amount: 1, who: EACH }), node('grant_play', { what: MOVED, who: EACH, mode: 'play', until: 'next_end_step' })] })],
  ],
];

export const LISTED_LINES: OtherWords[] = [
  // Lantern of Insight.
  [/^Players play with the top card of their libraries revealed\.$/, () => [playerRule('top_revealed', { who: 'each' })]],
  // Mindblade Render: once for all of it (CR 603.2c).
  [/^Whenever your opponents are dealt combat damage, if any of that damage was dealt by an? (\w+), (.+)$/, (m) => [`Whenever one or more ${m[1]}s deal combat damage to your opponents, ${m[2]}`]],
  // Enhanced Surveillance (CR 701.25).
  [/^You may look at an additional two cards each time you surveil\.$/, () => [playerRule('surveil_more', { amount: 2 })]],
  // Cemetery Prowler.
  [
    /^Spells you cast cost \{1\} less to cast for each card type they share with cards exiled with ~\.$/,
    () => [rule({ type: 'cost_modifier', who: 'you', filter: {}, change: 'less', amount: { kind: 'types_in_common', of: IT, with: { ref: 'exiled_with' } } })],
  ],
  // Shadow the Hedgehog.
  [
    /^Each spell you cast has split second if mana from an? (artifact) was spent to cast it\.$/,
    () => [rule({ type: 'continuous', affected: all({ controller: 'you', zone: 'stack', manaFrom: { types: ['Artifact'] } } as ObjectFilter), keywords: [{ id: 'split_second' }] })],
  ],
  // Radiant Destiny.
  [/^(.+? you control(?: of the chosen type)?) (get \S+)\. (As long as .+?), they also have ([a-z ]+)\.$/, (m) => [`${m[1]} ${m[2]}.`, `${m[3]}, ${m[1]!.replace(/^C/, 'c')} have ${m[4]}.`]],
  // Onakke Oathkeeper.
  [
    /^Creatures can't attack planeswalkers you control unless their controller pays ((?:\{[^}]+\})+) for each creature they control that's attacking a planeswalker you control\.$/,
    (m) => [rule({ type: 'attack_tax', cost: m[1], planeswalkers: { controller: 'you', types: ['Planeswalker'] } })],
  ],
  // Arcades, the Strategist.
  [
    /^Each creature you control with defender assigns combat damage equal to its toughness rather than its power and can attack as though it didn't have defender\.$/,
    () => ['Each creature you control with defender assigns combat damage equal to its toughness rather than its power.', "Creatures you control with defender can attack as though they didn't have defender."],
  ],
  // Varchild, Betrayer of Kjeldor.
  [
    /^([A-Z]\w+s your opponents control) can't block, and they can't attack you or planeswalkers you control\.$/,
    (m, _name, env) => {
      const filter = env && parseFilter(m[1]!, new Binder(env))?.filter;
      return filter ? [`${m[1]} can't block.`, rule({ type: 'attack_tax', banned: true, planeswalkers: true, cost: '', filter })] : null;
    },
  ],
  // Gemcutter Buccaneer.
  [
    /^(\w+ you control are Equipment in addition to their other types) and have (QUOTED_\d+),? equip (\w+) ((?:\{[^}]+\})+), and (equip (?:\{[^}]+\})+)\.$/,
    (m) => [`${m[1]}.`, `${m[1]!.split(' are ')[0]} have ${m[2]!}.`, `${m[1]!.split(' are ')[0]} have ${m[5]}.`, `${m[1]!.split(' are ')[0]} have "${m[4]}: Attach this artifact to target ${m[3]} creature you control. Activate only as a sorcery."`],
  ],
  // Medomai the Ageless.
  [/^~ can't attack during extra turns\.$/, () => [rule({ type: 'continuous', affected: SELF, rules: ['cant_attack'], condition: cond('extra_turn') })]],
  // Katilda's Rising Dawn.
  [
    /^(Enchanted creature) has (.+), and it (gets \+X\/\+X, where X is .+)\.$/,
    (m) => [`${m[1]} has ${m[2]}.`, `${m[1]} ${m[3]}.`],
  ],
  // Sigarda, Host of Herons; Tamiyo, Collector of Tales; Tajuru Preserver (CR 701.21a).
  [/^Spells and abilities your opponents control can't cause you to (sacrifice permanents|discard cards|discard cards or sacrifice permanents)\.$/, (m) => [...(/sacrifice/.test(m[1]!) ? [playerRule('no_forced_sacrifice')] : []), ...(/discard/.test(m[1]!) ? [playerRule('no_forced_discard')] : [])]],
  // Liesa, Shroud of Dusk (CR 903.8).
  [/^Rather than pay \{2\} for each previous time you've cast (?:this spell|~) from the command zone this game, pay 2 life that many times\.$/, () => [rule({ type: 'commander_tax_life' })]],
  // Carth the Lion (CR 606.5).
  [/^Planeswalkers' loyalty abilities you activate cost an additional \[\+1\] to activate\.$/, () => [playerRule('loyalty_cost_up')]],
  // Altar of the Pantheon (CR 700.5).
  [/^Your devotion to each color and each combination of colors is increased by one\.$/, () => [playerRule('devotion_up')]],
  // Strong, the Brutish Thespian (CR 728.1).
  [/^You gain life rather than lose life from radiation\.$/, () => [playerRule('radiation_gains_life')]],
  // Sanctum Lurker (CR 704.5i).
  [/^Planeswalkers you control aren't put into their owners' graveyards for having 0 loyalty\.$/, () => [rule({ type: 'continuous', affected: all({ controller: 'you', types: ['Planeswalker'] }), rules: ['stays_without_loyalty'] })]],
  // Phyrexian Unlife (CR 702.90b).
  [/^As long as you have 0 or less life, all damage is dealt to you as though its source had infect\.$/, () => [playerRule('damage_infects', { condition: cond('life', { op: 'le', n: 0 }) })]],

  // Sliver Gravemother: said as its mana cost would be, and then in generic mana.
  [
    /^(Each .+? card in your graveyard has encore) \{X\}, where X is its mana value\.$/,
    (m) => [
      {
        line: `${m[1]}. The encore cost is equal to its mana cost.`,
        add: (a) => {
          const given = a.kind === 'static' ? ((a.effect as unknown as { keywords?: { costIsManaCost?: unknown }[] }).keywords ?? []) : [];
          for (const k of given) k.costIsManaCost = 'generic';
          return given.length ? undefined : false;
        },
      },
    ],
  ],
  // Zariel, Archduke of Avernus: said by an emblem.
  [/^At the end of the first combat phase on your turn, (.+)$/, (m) => [`At end of combat on your turn, if it's the first combat phase of the turn, ${m[1]}`]],
  // Hatchery Sliver, Djinn Illuminatus, Ian Chesterton; Peter Parker (CR 702.56a, 702.188a).
  [
    /^Each (.+?) spell you cast(?: that's (one or more colors))? has (replicate|web-slinging)(?: ((?:\{[^}]+\})+)\.|\. The \3 cost is equal to its mana cost\.)$/,
    (m, _name, env) => {
      const b = env && new Binder(env);
      const filter = b && cards(`${m[1]!.replace(/ and /, ' or ')} card`, b);
      const given = b && parseKeywordList(`${m[3]} ${m[4] ?? '{0}'}`, b, 'printed');
      if (!filter || given?.length !== 1) return null;
      const keywords = m[4] ? given : [{ ...given[0]!, costIsManaCost: true }];
      return [rule({ type: 'spell_keyword', keyword: given[0]!.id, keywords, filter: { ...filter, ...(m[2] ? { colors: ['W', 'U', 'B', 'R', 'G'] } : {}) } })];
    },
  ],
];

/** The same thing said in the words other cards use. */
export const LISTED_REWORDED: readonly (readonly [RegExp, string | ((...m: string[]) => string)])[] = [
  // Red Death, Shipwrecker.
  [/\. You add ((?:\{[WUBRGC]\})+)\./, '. Add $1.'],
  // Virulent Sliver (CR 702.70a).
  [/\bgets (\d+) poison counters\b/, (_all, n) => `gets ${n === '1' ? 'a poison counter' : `${['two', 'three', 'four', 'five'][Number(n) - 2] ?? n} poison counters`}`],
];

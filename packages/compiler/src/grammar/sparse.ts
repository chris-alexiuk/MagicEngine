import type { AbilityNode, AmountExpr, EffectNode, ObjectFilter, Ref } from '@mtg/schema';
import type { Binder } from './binder.js';
import { all, choose, each, filterOf, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { about, amountIs, cond, CREATURE, EACH, IT, node, rule, SELF, target, triggered, whoseIs } from './rarer.js';
import { cap, CREATED, effectsOf, move, type Reader } from './whole.js';

/** The list by how much cards are played, further down still (after scarce.ts). */
const when = (c: object, effects: EffectNode[], otherwise?: EffectNode[]): EffectNode => node('if', { cond: c, effects, ...(otherwise ? { else: otherwise } : {}) });
const reflexive = (text: string, effects: EffectNode[], targets?: Binder['targets'], more: object = {}): EffectNode =>
  node('reflexive', { abilities: [triggered(text, { type: 'reflexive' }, effects, targets?.length ? { targets } : {})], ...more });
/** These words as a sentence of their own. */
const said = (words: string, b: Binder): EffectNode[] | null => effectsOf(cap(/[."]$/.test(words) ? words : `${words}.`), b);
/** The creatures it dealt damage to (rather than players or other permanents). */
const HURT = { ref: 'among', of: { ref: 'damaged_this_way' }, filter: { types: ['Creature'] } } as unknown as Ref;
export const SPARSE: Reader[] = [
  // Play with Fire.
  [
    /^(~ deals \d+ damage to any target)\. If a player is dealt damage this way, (.+)$/i,
    (m, b) => {
      const hit = said(m[1]!, b);
      const then = hit && said(m[2]!, b);
      return hit?.length && then?.length ? [...hit, when(cond('damaged', { by: SELF, to: each('each') }), then)] : null;
    },
  ],
  // Dispersal.
  [
    /^Each opponent returns a nonland permanent they control with the greatest mana value among permanents they control to its owner's hand, then discards a card\.$/i,
    () => {
      const most = { kind: 'greatest', stat: 'mana_value', filter: { controlledBy: EACH } } as unknown as AmountExpr;
      const one = all({ notTypes: ['Land'], controlledBy: EACH, manaValue: { op: 'ge', n: most } } as unknown as ObjectFilter);
      return [node('for_each', { players: each('opponents'), effects: [choose(one, { chooser: EACH, amount: 1, then: [move(CREATED, 'hand')] }), node('discard', { amount: 1, who: EACH })] })];
    },
  ],
  // Fertile Thicket.
  [
    /^You may (look at the top \w+ cards of your library)\. If you do, reveal up to one (.+? card) from among them, then put that card on top of your library and the rest on the bottom in any order\.$/i,
    (m, b) => {
      const dig = said(`${m[1]}. You may reveal a ${m[2]} from among them and put it on top of your library. Put the rest on the bottom of your library in any order`, b);
      return dig?.length ? [node('may', { effects: dig })] : null;
    },
  ],
  // Smuggler's Buggy.
  [
    /^You may cast the exiled card without paying its mana cost\. If you do, (.+)$/i,
    (m, b) => {
      const then = said(m[1]!, b);
      return then?.length ? [node('cast_free', { what: { ref: 'exiled_with' } }), when(cond('cast_this_way'), then)] : null;
    },
  ],
  // Tuktuk Scrapper.
  [
    /^You may destroy (target \w+)\. If that \w+ is put into a graveyard this way, (.+)$/i,
    (m, b) => {
      const what = target(m[1]!, b);
      const then = what && about(what, m[2]!.replace(/\bthat \w+'s controller\b/, 'its controller'), b);
      return what && then?.length ? [node('may', { effects: [node('destroy', { what })] }), when(amountIs({ kind: 'moved_this_way', how: 'graveyard' }, 'ge', 1), then)] : null;
    },
  ],
  // Rhys, the Evermore.
  [
    /^Remove any number of counters from (target .+)\.$/i,
    (m, b) => {
      const what = target(m[1]!, b);
      return what && [node('remove_counters', { what, amount: { kind: 'counters', of: what }, upTo: true })];
    },
  ],
  // Robber of the Rich (whether you attacked with one is asked as it's cast).
  [
    /^Exile the top card of their library\. During any turn you attacked with an? ([A-Z]\w+), you may cast that card and you may spend mana as though it were mana of any color to cast that spell\.$/i,
    (m) => [
      node('exile_top', { amount: 1, who: { ref: 'trigger_player' } }),
      node('grant_play', { what: { ref: 'moved_onto' }, mode: 'cast', until: 'exiled', anyColor: true, pass: { condition: cond('attacked_with', { n: 1, subtype: m[1]! }) } }),
    ],
  ],
  // Ride Down (CR 509.1h).
  [
    /^Destroy target blocking creature\. Creatures that were blocked by that creature this combat gain (trample|first strike) until end of turn\.$/i,
    (m, b) => {
      const what = target('target blocking creature', b);
      const those = all({ ...CREATURE, combatPartner: { those: what }, combat: 'attacking' } as unknown as ObjectFilter);
      return what && [node('modify', { what: those, keywords: [{ id: m[1]!.replace(' ', '_') }], until: 'eot' }), node('destroy', { what })];
    },
  ],
  // Teferi, Akosa of Zhalfir.
  [
    /^Tap any number of untapped creatures you control\. When you do, (shuffle target .+)$/i,
    (m, b) => {
      const c = b.clone();
      c.targets = [];
      const x = /^(.+?) with mana value X or less into its owner's library, where X is the number of creatures tapped this way\.$/.exec(m[1]!);
      const what = x && target(x[1]!.replace(/^shuffle /i, ''), c);
      if (!what) return null;
      Object.assign((c.targets[0]!.filter ??= {}), { manaValue: { op: 'le', n: 'X' } });
      const away = [move(what, 'library', { position: 'shuffle' })];
      return [node('tap_choice', { filter: { ...CREATURE, controller: 'you' } }), reflexive(`When you do, ${m[1]}`, away, c.targets, { amount: { kind: 'tapped_this_way' } })];
    },
  ],
  // Obzedat, Ghost Council; Otherworldly Escort.
  [
    /^You may exile ~\. If you do, return it to the battlefield under its owner's control at the beginning of your next upkeep\. It gains haste\.$/i,
    () => [
      node('may_do', {
        effects: [move(SELF, 'exile')],
        then: [node('delayed', { step: 'upkeep', whose: 'you', effects: [move(SELF, 'battlefield'), node('modify', { what: SELF, keywords: [{ id: 'haste' }], until: 'game' })] })],
      }),
    ],
  ],
  // Iridian Maelstrom.
  [/^Destroy each creature that isn't all colors\.$/i, () => [node('destroy', { what: all({ ...CREATURE, except: { allColors: ['W', 'U', 'B', 'R', 'G'] } } as unknown as ObjectFilter) })]],
  // Ultimecia, Time Sorceress.
  [
    /^You may pay ((?:\{[^}]+\})+) and exile (\w+) cards from your graveyard\. If you do, (.+)$/i,
    (m, b) => {
      const n = num(m[2]!);
      const then = said(m[3]!, b);
      const gone = choose(all({ zone: 'graveyard', owner: 'you' }), { amount: n!, then: [move(CREATED, 'exile')] });
      const enough = amountIs({ kind: 'cards', zone: 'graveyard', who: 'you' }, 'ge', n ?? 0);
      return n && then?.length ? [when(enough, [node('may_pay', { cost: m[1]!, effects: [gone, ...then] })])] : null;
    },
  ],
  // Friendly Rivalry.
  [
    /^(Target creature you control) and up to one other (target .+? you control) each deal damage equal to their power to (target creature you don't control)\.$/i,
    (m, b) => {
      const one = target(m[1]!, b);
      const two = one && target(`up to one other ${m[2]}`, b);
      const to = two && target(m[3]!, b);
      return one && two && to && [node('each_deals', { from: { ref: 'together', of: [one, two] }, stat: 'power', to })];
    },
  ],
  // The Fifth Doctor.
  [
    /^Put an? (\S+) counter on each creature you control that didn't attack or enter this turn\. Untap those creatures\.$/i,
    (m) => {
      const those = all({ ...CREATURE, controller: 'you', enteredThisTurn: false, except: { attackedThisTurn: true } } as unknown as ObjectFilter);
      return [node('add_counters', { what: those, counter: m[1]!, amount: 1 }), node('untap', { what: those })];
    },
  ],
  // Vildin-Pack Alpha.
  [/^(You may )?transform it\.$/i, (m, b) => (b.it?.ref === 'trigger_object' ? (m[1] ? [node('may', { effects: [node('transform', { what: IT })] })] : [node('transform', { what: IT })]) : null)],
  // Galadriel, Elven-Queen.
  [
    /^(The Ring tempts you), then you put an? (\S+) counter on your Ring-bearer\.$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      return first?.length ? [...first, node('add_counters', { what: { ref: 'ring_bearer' }, counter: m[2]!, amount: 1 })] : null;
    },
  ],
  // Martyr's Bond.
  [
    /^Each opponent sacrifices a permanent of their choice that shares a card type with it\.$/i,
    (_m, b) => (b.it?.ref === 'trigger_object' ? [node('sacrifice_choice', { who: each('opponents'), filter: { sharesCardTypeWith: IT }, amount: 1 })] : null),
  ],
  // Brazen Bluff.
  [
    /^Choose (target .+? spell an opponent controls)\. That player may exile it\. If they don't, (you may cast .+)$/i,
    (m, b) => {
      const spell = target(m[1]!, b);
      const then = spell && said(m[2]!, b);
      return spell && then?.length ? [node('unless_does', { payer: whoseIs(spell), action: [move(spell, 'exile')], effects: then })] : null;
    },
  ],
  // Winter Soldier, Reborn Avenger.
  [
    /^(Return target .+? to the battlefield)\. If an? ([A-Z]\w+) enters this way, it enters with an additional (\S+) counter on it\.$/i,
    (m, b) => {
      const back = said(m[1]!, b);
      const one = back?.length === 1 && back[0]!.type === 'move' ? back[0]! : null;
      const what = one && (one.what as Ref);
      return one ? [when(cond('is', { of: what, filter: { subtypes: [m[2]!] } }), [node('move', { ...one, counters: { [m[3]!]: 1 } })], [one])] : null;
    },
  ],
  // Riftsweeper.
  [
    /^Choose target face-up exiled card\. Its owner shuffles it into their library\.$/i,
    (_m, b) => {
      b.targets.push({ what: 'object', filter: { zone: 'exile', faceDown: false }, text: 'target face-up exiled card' } as unknown as Binder['targets'][number]);
      return [move({ ref: 'target', index: b.targets.length - 1 }, 'library', { position: 'shuffle' })];
    },
  ],
  // Azor, the Lawbringer; Sphinx's Decree.
  [
    /^Each opponent can't cast (instant or sorcery) spells during that player's next turn\.$/i,
    (m, b) => {
      const filter = filterOf(`${m[1]} spells`, b);
      if (!filter) return null;
      const { zone: _z, ...like } = filter;
      return [node('prohibit_casting', { who: each('opponents'), until: 'their_next_turn', filter: like })];
    },
  ],
  // Aggravate; Ballista Wielder; Huatli, Warrior Poet: what the damage was dealt to, not who was meant to have it.
  [
    /^(~ deals .+?)\. (?:Each creature|Creatures|A creature) dealt damage this way (attacks? this turn if able|can't block this turn)\.$/i,
    (m, b) => {
      const hit = said(m[1]!, b);
      const rules = [/^attack/.test(m[2]!) ? 'attacks_each_combat' : 'cant_block'];
      return hit?.length ? [...hit, node('modify', { what: HURT, rules, until: 'eot' })] : null;
    },
  ],
  // Reckless Blaze; Skeletonize (CR 603.10a).
  [
    /^(~ deals .+?)\. When(ever)? a creature (you control )?dealt damage this way dies this turn, (.+)$/i,
    (m, b) => {
      const hit = said(m[1]!, b);
      const c = b.clone();
      c.targets = [];
      const then = hit?.length && said(m[4]!, c);
      if (!hit || !then || !then.length) return null;
      const those = all({ ...(m[3] ? { controller: 'you' } : {}), those: { ref: 'damaged_this_way' } } as unknown as ObjectFilter);
      return [...hit, node('turn_trigger', { ability: triggered(cap(m[0]!.slice(m[1]!.length + 2)), { type: 'dies', subject: those }, then, c.targets.length ? { targets: c.targets } : {}) })];
    },
  ],
  // Serpentine Spike.
  [
    /^~ deals (\d+) damage to target creature, (\d+) damage to another target creature, and (\d+) damage to a third target creature\. If a creature dealt damage this way would die this turn, exile it instead\.$/i,
    (m, b) => {
      const first = said(`~ deals ${m[1]} damage to target creature and ${m[2]} damage to another target creature`, b);
      const third = first && target('another target creature', b);
      if (!first || !third) return null;
      return [...first, node('deal_damage', { amount: Number(m[3]), to: third }), node('exile_if_dies', { what: HURT })];
    },
  ],
  // Chandra, Roaring Flame.
  [
    /^(~ deals \d+ damage to each opponent)\. Each player dealt damage this way (gets an emblem with .+?)\.?$/i,
    (m, b) => {
      const hit = said(m[1]!, b);
      const then = hit && said(`Each opponent ${m[2]}`, b);
      return hit && then?.length === 1 && then[0]!.type === 'players_do' ? [...hit, node('players_do', { ...then[0]!, players: { ref: 'damaged_this_way' } })] : null;
    },
  ],
  // Gisa's Favorite Shovel.
  [
    /^(defending player) (sacrifices an? .+? of their choice)\. If they do, (.+)$/i,
    (m, b) => {
      const c = b.clone();
      c.player = { ref: 'trigger_player' };
      const gone = said(`That player ${m[2]}`, c);
      const then = gone?.length && said(m[3]!, b);
      return gone && then && then.length ? [node('may_do', { effects: gone, then, who: { ref: 'trigger_player' }, mandatory: true })] : null;
    },
  ],
  // Leonardo da Vinci.
  [
    /^(Draw a card, then discard a card\. If the discarded card was an? \w+ card, )exile it from your graveyard\. If you do, (.+)$/i,
    (m, b) => {
      const first = said(`${m[1]}draw a card.`, b);
      const last = first?.at(-1);
      const card: Ref = { ref: 'discarded_this_way' };
      const then = last?.type === 'if' && about({ ref: 'moved_onto' }, m[2]!, b);
      return first && last && then && then.length ? [...first.slice(0, -1), node('if', { ...last, effects: [move(card, 'exile'), ...then] })] : null;
    },
  ],
  // Maeve, Insidious Singer.
  [
    /^(Goad target creature\. Whenever that creature attacks )one of your opponents( this turn, .+)$/i,
    (m, b) => {
      const out = said(`${m[1]}an opponent${m[2]}`, b);
      const later = out?.at(-1);
      const at = later?.type === 'turn_trigger' ? (later.ability as AbilityNode) : null;
      if (at?.kind !== 'triggered') return null;
      Object.assign(at.trigger, { defender: 'opponent' });
      return out;
    },
  ],
  // Kang, Suspicious Captain.
  [
    /^Choose (target creature an opponent controls)\. ~ and that creature are goaded for as long as you control ~\.$/i,
    (m, b) => {
      const other = target(m[1]!, b);
      return other && [node('modify', { what: { ref: 'together', of: [SELF, other] }, combat: { goaded: true }, until: 'source_controlled' })];
    },
  ],
  // Nahiri, the Unforgiving.
  [
    /^Until your next turn, (up to one target creature) attacks a player each combat if able\.$/i,
    (m, b) => {
      const what = target(m[1]!, b);
      return what && [node('modify', { what, combat: { attacking: each('each') }, until: 'your_next_turn' })];
    },
  ],
  // The Brothers' War (CR 611.2c: also those they come to control later).
  [
    /^Choose two target players\. Until your next turn, each creature they control attacks the other chosen player each combat if able\.$/i,
    (_m, b) => {
      const n = b.targets.length;
      b.targets.push({ what: 'player', text: 'target player' } as Binder['targets'][number], { what: 'player', text: 'another target player' } as Binder['targets'][number]);
      const one: Ref = { ref: 'target', index: n };
      const two: Ref = { ref: 'target', index: n + 1 };
      const sent = (from: Ref, at: Ref) => node('modify', { what: all({ ...CREATURE, controlledBy: from } as unknown as ObjectFilter), combat: { attacking: at }, until: 'your_next_turn' });
      return [sent(one, two), sent(two, one)];
    },
  ],
  // Fell Beast's Shriek.
  [
    /^Each opponent chooses a creature they control\. Tap and goad the chosen creatures\.$/i,
    () => {
      const one = choose(all({ ...CREATURE, controlledBy: EACH } as unknown as ObjectFilter), { chooser: EACH, amount: 1, mark: true });
      const those: Ref = { ref: 'picked' } as unknown as Ref;
      return [node('for_each', { players: each('opponents'), effects: [one] }), node('tap', { what: those }), node('goad', { what: those })];
    },
  ],
  // Axebane Ferox (CR 701.59b, 702.21a).
  [
    /^Counter that spell or ability unless that player collects evidence (\d+)\.$/i,
    (m) => [node('unless_does', { payer: { ref: 'trigger_player' }, action: [node('collect_evidence', { amount: Number(m[1]) })], effects: [node('counter', { what: IT })] })],
  ],
  // Jon Irenicus, Shattered One (CR 611.2c, 701.15a).
  [
    /^(Target opponent gains control of up to one target creature you control\. .+?\.) It's goaded for the rest of the game and it gains (.+?)\.?$/i,
    (m, b) => {
      const first = said(m[1]!, b);
      const it: Ref = { ref: 'target', index: b.targets.length - 1 };
      const then = first?.length && about(it, `It gains ${m[2]}.`, b);
      return first && then && then.length ? [...first, node('goad', { what: it, until: 'game' }), ...then] : null;
    },
  ],
  // Nahiri, the Unforgiving (CR 306.5c).
  [
    /^(Exile target .+? card) with mana value less than ~'s loyalty (from your graveyard\..+)$/i,
    (m, b) => {
      const n = b.targets.length;
      const out = said(`${m[1]} ${m[2]}`, b);
      if (!out?.length || b.targets.length !== n + 1) return null;
      Object.assign((b.targets[n]!.filter ??= {}), { manaValue: { op: 'lt', n: { kind: 'counters', of: SELF, counter: 'loyalty' } } });
      return out;
    },
  ],
  // Time to Reflect; You Cannot Pass!
  [
    /^(Destroy|Exile) target creature that blocked or was blocked by (an? .+?) this turn\.$/i,
    (m, b) => {
      const by = filterOf(m[2]!.replace(/^an? /, ''), b);
      const what = by && !('colors' in by) && target('target creature', b);
      if (!what) return null;
      Object.assign((b.targets.at(-1)!.filter ??= {}), { blockedWith: by });
      return [/^E/i.test(m[1]!) ? move(what, 'exile') : node('destroy', { what })];
    },
  ],
];

export const SPARSE_LINES: OtherWords[] = [
  // The Lunar Whale.
  [/^(As long as .+?), you may play the top card of your library\.$/, (m) => [`${m[1]}, you may play lands and cast spells from the top of your library.`]],
  // Storm Cauldron.
  [/^Each player may play an additional land during each of their turns\.$/, () => ['Each player may play an additional land on each of their turns.']],
  // Archon of the Wild Rose.
  [
    /^((?:Other )?[Cc]reatures you control that are enchanted) by Auras you control (.+)$/,
    (m) => [
      {
        line: `${m[1]} ${m[2]}`,
        add: (a: AbilityNode) => {
          const f = a.kind === 'static' ? ((a.effect.affected as { filter?: Record<string, unknown> } | undefined)?.filter ?? null) : null;
          if (!f?.enchanted) return false;
          delete f.enchanted;
          Object.assign(f, { withAttached: { subtypes: ['Aura'], controller: 'you' } });
        },
      },
    ],
  ],
  // Cid, Timeless Artificer.
  [
    /^Artifact creatures and ([A-Z]\w+?)e?s you control (get \+\d+\/\+\d+ for each .+)$/,
    (m) => [
      {
        line: `Creatures you control ${m[2]}`,
        add: (a: AbilityNode) =>
          a.kind === 'static' ? void Object.assign(a.effect, { affected: all({ ...CREATURE, controller: 'you', anyOf: [{ types: ['Artifact'] }, { subtypes: [m[1]!] }] } as unknown as ObjectFilter) }) : false,
      },
    ],
  ],
  // Kasmina, Enigma Sage.
  [
    /^Each other planeswalker you control has the loyalty abilities of ~\.$/,
    (m) => [rule({ type: 'continuous', affected: all({ types: ['Planeswalker'], controller: 'you', other: true }), abilitiesOf: SELF, except: 'nonloyalty' }, m[0]!)],
  ],
  // Tamiyo, Upriser Crowned.
  [
    /^(Whenever one or more creatures deal combat damage to you(?: while .+?)?), tap those creatures and put an? (\w+) counter on each of them\.$/,
    (m) => [
      {
        line: `${m[1]}, draw a card.`,
        add: (a: AbilityNode) => (a.kind === 'triggered' ? void Object.assign(a, { effects: [node('tap', { what: CREATED }), node('add_counters', { what: CREATED, counter: m[2]!, amount: 1 })] }) : false),
      },
    ],
  ],
  // Donna Noble (CR 702.95).
  [
    /^Whenever ~ or a creature it's paired with is dealt damage, (.+)$/,
    (m) => [
      {
        line: `Whenever ~ is dealt damage, ${m[1]}`,
        add: (a: AbilityNode) => (a.kind === 'triggered' ? void Object.assign(a.trigger, { subject: { ref: 'pair' } }) : false),
      },
    ],
  ],
  // Skeletal Swarming.
  [
    /^(Each ([A-Z]\w+) you control) has (\w+), attacks each combat if able, and gets \+X\/\+0, where X is the number of other \2s you control\.$/,
    (m) => {
      const those = { controller: 'you', subtypes: [m[2]!] };
      const others = { kind: 'count', filter: { ...those, otherThan: { ref: 'affected' } } };
      return [`${m[1]} attacks each combat if able.`, rule({ type: 'continuous', affected: all(those as unknown as ObjectFilter), keywords: [{ id: m[3]!.toLowerCase() }], power: others, toughness: 0 }, m[0]!)];
    },
  ],
  // Jon Irenicus, Shattered One.
  [
    /^Whenever a creature you own but don't control attacks, (.+)$/,
    (m) => [
      {
        line: `Whenever a creature you own attacks, ${m[1]}`,
        add: (a: AbilityNode) => {
          const f = a.kind === 'triggered' ? (a.trigger as { subject?: { filter?: Record<string, unknown> } }).subject?.filter : null;
          return f?.owner === 'you' ? void Object.assign(f, { controller: 'not_you' }) : false;
        },
      },
    ],
  ],
  // Public Enemy (CR 508.1d).
  [
    /^All creatures attack enchanted creature's controller each combat if able\.$/,
    (m) => [rule({ type: 'continuous', affected: all(CREATURE), combat: { attacking: whoseIs({ ref: 'attached' }) } }, m[0]!)],
  ],
  // Nacatl War-Pride (CR 509.1c).
  [/^~ must be blocked by exactly one creature if able\.$/, (m) => [rule({ type: 'continuous', affected: SELF, combat: { mustBeBlocked: 'exactly_one' } }, m[0]!)]],
  // Azure Fleet Admiral.
  [/^~ can't be blocked by creatures the monarch controls\.$/, (m) => [rule({ type: 'continuous', affected: SELF, combat: { cantBeBlockedBy: { ...CREATURE, controlledBy: { ref: 'players', who: 'each', monarch: true } } } }, m[0]!)]],
];

export const SPARSE_REWORDED: readonly (readonly [RegExp, string | ((...m: string[]) => string)])[] = [
  // Inversion Behemoth.
  [/^Switch the power and toughness of each of (any number of target creatures) until end of turn\./i, "Switch each of $1' power and toughness until end of turn."],
  // Oskar, Rubbish Reclaimer.
  [/^You may cast (?:it|that card) from your graveyard\.$/i, 'You may cast it.'],
  // Tolsimir, Midnight's Light.
  [/^(target creature an opponent controls blocks) that [A-Z]\w+ (this combat if able)\./i, '$1 it $2.'],
  // Smoldering Egg.
  [/, remove them and transform (it|this creature|~)\./gi, ', remove all of them and transform $1.'],
  // Shiko, Paragon of the Way.
  [/\bCopy it, then you may cast the copy\b/g, 'Copy it. You may cast the copy'],
  // Augmenter Pugilist's Echoing Equation.
  [/, except those creatures aren't legendary\./g, ", except it isn't legendary."],
  // Trial of a Time Lord.
  [/\bthe owner of each card exiled with (?:~|this Saga) puts that card on the bottom of their library\b/g, "put all cards exiled with ~ on the bottom of their owners' libraries"],
];

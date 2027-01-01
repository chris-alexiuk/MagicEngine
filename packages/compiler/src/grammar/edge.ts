import type { AbilityNode, Ref } from '@mtg/schema';
import { Binder } from './binder.js';
import { aimed, like, PICKED, said, stat, together, when } from './loose.js';
import { all, choose, each, num } from './odd.js';
import type { OtherWords } from './other-words.js';
import { amountIs, cond, CREATURE, EACH, IT, LOOKED, MOVED, mv, node, rule, SELF, triggered } from './rarer.js';
import { CREATED, move, YOU, type Reader } from './whole.js';

/** The list by how much cards are played: what rim.ts left of the entries 1401 to 1700. */

const ref = (x: object): Ref => x as unknown as Ref;
const MINE = { zone: 'graveyard', owner: 'you' };
const at = (b: Binder): Ref => ({ ref: 'target', index: b.targets.length - 1 });
/** "… with two more X": what the line reads as, with something of it changed. */
const as = (line: string, change: (a: AbilityNode & Record<string, unknown>) => object | false, text: string) => ({
  line,
  add: (a: AbilityNode): void | false => {
    const more = change(a as AbilityNode & Record<string, unknown>);
    return more ? void Object.assign(a, more, { text }) : false;
  },
});
const X_LESS = { kind: 'x', times: -1 };

/** CR 601.2c: a target of an opponent's choice, whom the one announcing it names. */
const OF_THEIRS = /\b(any target|target (?:(?!\btarget\b)[^.,])*?) of an opponent's choice( they control)?/i;

export const EDGE: Reader[] = [
  // Arena, Cuombajj Witches, Diaochan, Echo Chamber, Evangelize, Mausoleum Turnkey, Preacher, Volcanic Offering.
  [
    /^(?=.*\bof an opponent's choice\b)(.+)$/i,
    (m, b) => {
      const text = m[1]!.replace(/(target \w+) of your choice\b/i, '$1');
      const it = OF_THEIRS.exec(text);
      if (!it) return null;
      const plain = `${it[1]}${it[2] ? ' an opponent controls' : ''}`;
      const from = b.targets.length;
      const out = said(text.replace(it[0], plain), b);
      if (!out?.length) return null;
      const specs = b.targets as unknown as ({ text: string } & Record<string, unknown>)[];
      const i = specs.findLastIndex((s, n) => n >= from && s.text.toLowerCase().startsWith(plain.toLowerCase()));
      if (i < 0) return null;
      specs[i] = { what: 'opponents_choice', of: { ...specs[i]!, text: it[0] }, ...(it[2] ? { theirs: true } : {}), text: `an opponent, who chooses ${it[0].replace(/ of an opponent's choice/i, '')}` };
      return out;
    },
  ],
  // What those are read by: the same with "target creature an opponent controls".
  [
    /^For as long as ~ remains tapped, gain control of (target .+)\.$/i,
    (m, b) => {
      const out = said(`Gain control of ${m[1]}`, b);
      return out?.length === 1 && out[0]!.type === 'gain_control' ? [node('gain_control', { ...out[0]!, until: 'source_tapped' })] : null;
    },
  ],
  [
    /^Tap (target creature you control) and (target creature an opponent controls)\. Those creatures fight each other\.$/i,
    (m, b) => {
      const [mine, theirs] = [aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'you' }, text: m[1]! }), aimed(b, { what: 'object', filter: { ...CREATURE, controller: 'opponent' }, text: m[2]! })];
      return [node('tap', { what: together(mine, theirs) }), node('fight', { a: mine, b: theirs })];
    },
  ],
  [
    /^(~ deals \d+ damage to )((?:any )?target.*?) and (\d+ damage to (?:any )?target.+)\.$/i,
    (m, b) => {
      const one = said(`${m[1]}${m[2]}`, b);
      const two = one?.length ? said(`~ deals ${m[3]}`, b) : null;
      return one && two?.length ? [...one, ...two] : null;
    },
  ],
  [
    /^Destroy (target (?:(?! and ).)+) and (target .+)\.$/i,
    (m, b) => {
      const one = said(`Destroy ${m[1]}`, b);
      const two = one?.length === 1 ? said(`Destroy ${m[2]}`, b) : null;
      return one && two?.length === 1 ? [node('destroy', { what: together(one[0]!.what as Ref, two[0]!.what as Ref) })] : null;
    },
  ],
  [
    /^An opponent chooses target creature they control\. Create a token that's a copy of that creature\. (.+)$/i,
    (m, b) => said(`Create a token that's a copy of target creature of an opponent's choice they control. ${m[1]}`, b),
  ],
  // B'Elanna Torres, Scrapper.
  [
    /^(Surveil \d+), then you may reveal the top card of your library\. If an artifact card is revealed this way, draw a card\. If you don't draw a card this way, (put \w+ \+1\/\+1 counters on ~)\.$/i,
    (m, b) => {
      const [first, draw, grow] = [said(m[1]!, b), said('Draw a card', b), said(m[2]!, b)];
      if (!first?.length || !draw || !grow?.length) return null;
      const seen = node('look_at_top', { amount: 1, who: YOU, reveal: true });
      return [...first, node('may_do', { effects: [seen], then: [when(cond('is', { of: LOOKED, filter: { types: ['Artifact'] } }), draw, grow)], else: grow })];
    },
  ],
  // Bamboozle.
  [
    /^Target player reveals the top (\w+) cards of their library\. You choose (\w+) of those cards and put them into that player's graveyard\. Put the rest on top of their library in any order\.$/i,
    (m, b) => [node('dig', { amount: num(m[1]!), take: num(m[2]!), to: 'graveyard', rest: 'top', order: 'any', reveal: true, who: aimed(b, { what: 'player', text: 'target player' }), chooser: 'you' })],
  ],
  // Bound // Determined.
  [
    /^(Sacrifice a creature)\. Return up to X cards from your graveyard to your hand, where X is the number of colors that creature was\. Exile (?:this card|~)\.$/i,
    (m, b) => {
      const gone = said(m[1]!, b);
      return gone?.length ? [...gone, choose(all(like(MINE)), { amount: stat({ ref: 'sacrificed_this_way' }, 'colors'), optional: true, then: [move(CREATED, 'hand')] }), move(SELF, 'exile')] : null;
    },
  ],
  [/^Other (spells you control can't be countered this turn)\.$/i, (m, b) => said(m[1]!, b)],
  // Cleansing.
  [
    /^For each land, destroy that land unless any player pays (\d+) life\.$/i,
    (m) => [
      node('for_each', {
        objects: all(like({ types: ['Land'] })),
        effects: [node('unless_pays', { payer: each('each'), anyPlayer: true, cost: '', life: Number(m[1]), effects: [node('destroy', { what: { ref: 'affected' } })] })],
      }),
    ],
  ],
  // Defiant Vanguard.
  [
    /^At end of combat, destroy it and all creatures it blocked this turn\.$/i,
    () => [node('delayed', { step: 'end_of_combat', effects: [node('destroy', { what: together(SELF, all(like({ ...CREATURE, blockedWith: { those: SELF } }))) })] })],
  ],
  // Descent into Madness.
  [
    /^(Put an? \w+ counter on ~), then each player exiles X permanents they control and\/or cards from their hand, where X is the number of (\w+) counters on ~\.$/i,
    (m, b) => [
      ...(said(m[1]!, b) ?? []),
      node('for_each', {
        players: each('each'),
        effects: [
          choose(together(all(like({ controlledBy: EACH })), all(like({ zone: 'hand', ownedBy: EACH }))), { amount: { kind: 'counters', of: SELF, counter: m[2]! }, chooser: EACH, mark: true }),
        ],
      }),
      move(PICKED, 'exile'),
    ],
  ],
  // Die Young.
  [
    /^Choose target creature\. (You get (?:\{E\})+), then you may pay any amount of \{E\}\. The creature gets -1\/-1 until end of turn for each \{E\} paid this way\.$/i,
    (m, b) => {
      const it = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      const got = said(m[1]!, b);
      return got?.length ? [...got, node('may_pay', { cost: '', energyX: true, effects: [node('modify', { what: it, power: X_LESS, toughness: X_LESS, until: 'eot' })] })] : null;
    },
  ],
  // Eliminate the Impossible.
  [
    /^(Investigate)\. (Creatures your opponents control get -\d\/-0 until end of turn)\. If any of them are suspected, they're no longer suspected\.$/i,
    (m, b) => {
      const [clue, weak] = [said(m[1]!, b), said(m[2]!, b)];
      return clue?.length && weak?.length ? [...clue, ...weak, node('suspect', { what: all(like({ ...CREATURE, controller: 'opponent', suspected: true })), off: true })] : null;
    },
  ],
  // Equipoise.
  [
    /^For each land target player controls in excess of the number you control, choose a land that player controls, then the chosen permanents phase out\. Repeat this process for artifacts and creatures\.$/i,
    (_m, b) => {
      const who = aimed(b, { what: 'player', text: 'target player' });
      return ['Land', 'Artifact', 'Creature'].map((type) => {
        const mine = { kind: 'count', filter: { types: [type], controller: 'you' }, times: -1 };
        const theirs = { kind: 'count', filter: { types: [type], controlledBy: who } };
        return choose(all(like({ types: [type], controlledBy: who })), { amount: { kind: 'sum', parts: [theirs, mine] }, then: [node('phase_out', { what: CREATED })] });
      });
    },
  ],
  // Flameskull.
  [
    /^Exile (?:it|~)\. If you do, exile the top card of your library\. Until the end of your next turn, you may play one of those cards\.$/i,
    () => {
      const both = [node('exile_top', { amount: 1, who: YOU }), node('grant_play', { what: { ref: 'exiled_this_way' }, mode: 'play', one: true, until: 'your_next_turn' })];
      return [move(SELF, 'exile'), when(cond('is', { of: { ref: 'exiled_this_way' }, filter: {} }), both)];
    },
  ],
  // Gaze of Pain: like Laccolith Whelp and its kin.
  [
    /^Until end of turn, whenever a creature you control attacks and isn't blocked, you may choose to have it deal damage equal to its power to a target creature\. If you do, it assigns no combat damage this turn\.$/i,
    () => {
      const it: Ref = { ref: 'target', index: 0 };
      const hit = node('may_do', { effects: [node('deal_damage', { amount: stat(IT, 'power'), to: it, from: IT })], then: [node('modify', { what: IT, rules: ['assigns_no_combat_damage'], until: 'eot' })] });
      const words = "Whenever a creature you control attacks and isn't blocked, you may choose to have it deal damage equal to its power to a target creature. If you do, it assigns no combat damage this turn.";
      return [
        node('turn_trigger', {
          ability: triggered(words, { type: 'unblocked', subject: all(like({ ...CREATURE, controller: 'you' })) }, [hit], { targets: [{ what: 'object', filter: CREATURE, text: 'target creature' }] }),
        }),
      ];
    },
  ],
  // Gaze of the Gorgon.
  [
    /^(Regenerate target creature)\. At this turn's next end of combat, destroy all creatures that blocked or were blocked by it this turn\.$/i,
    (m, b) => {
      const safe = said(m[1]!, b);
      return safe?.length ? [...safe, node('delayed', { step: 'end_of_combat', until: 'eot', effects: [node('destroy', { what: all(like({ ...CREATURE, blockedWith: { those: at(b) } })) })] })] : null;
    },
  ],
  // Glyph of Life.
  [
    /^Choose target Wall creature\. Whenever that creature is dealt damage by an attacking creature this turn, you gain that much life\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: { ...CREATURE, subtypes: ['Wall'] }, text: 'target Wall creature' });
      const words = 'Whenever that creature is dealt damage by an attacking creature this turn, you gain that much life.';
      const trigger = { type: 'deals_damage', subject: all(like({ ...CREATURE, combat: 'attacking' })), to: 'creature', hitFilter: { those: it } };
      return [node('turn_trigger', { ability: triggered(words, trigger, [node('gain_life', { amount: { kind: 'event' }, who: YOU })]) })];
    },
  ],
  // Grisly Sigil.
  [
    /^Choose target creature or planeswalker\. If it was dealt noncombat damage this turn, ~ deals (\d) damage to it and you gain (\d) life\. Otherwise, ~ deals (\d) damage to it and you gain (\d) life\.$/i,
    (m, b) => {
      const it = aimed(b, { what: 'object', filter: { types: ['Creature', 'Planeswalker'] }, text: 'target creature or planeswalker' });
      const hit = (n: string, life: string) => [node('deal_damage', { amount: Number(n), to: it }), node('gain_life', { amount: Number(life), who: YOU })];
      return [when(cond('is', { of: it, filter: { damagedThisTurn: 'noncombat' } }), hit(m[1]!, m[2]!), hit(m[3]!, m[4]!))];
    },
  ],
  // Hazezon Tamar.
  [
    /^Create X (\d+\/\d+) (.+? creature tokens) that are (.+?) at the beginning of your next upkeep, (where X is the number of lands you control) at that time\.$/i,
    (m, b) => {
      const made = said(`Create X ${m[1]} ${m[3]} ${m[2]}, ${m[4]}`, b);
      return made?.length ? [node('delayed', { step: 'upkeep', whose: 'you', effects: made })] : null;
    },
  ],
  // Holistic Wisdom.
  [
    /^(Return target card from your graveyard to your hand) if it shares a card type with the card exiled this way\.$/i,
    (m, b) => {
      const back = said(m[1]!, b);
      return back?.length ? [when(cond('is', { of: at(b), filter: { zone: 'graveyard', sharesCardTypeWith: { ref: 'exiled_with' } } }), back)] : null;
    },
  ],
  // Herald of Leshrac, Karplusan Minotaur: their cumulative upkeep (CR 702.24a).
  [
    /^(Put an age counter on ~)\. Then you may (gain control of a land you don't control|flip a coin) for each age counter on (?:it|~)\. If you don't, (sacrifice (?:it|~|this permanent))\.$/i,
    (m, b) => {
      const older = said(m[1]!, b);
      const times = { kind: 'counters', of: SELF, counter: 'age' };
      const lands = choose(all(like({ types: ['Land'], controller: 'opponent' })), { amount: times, then: [node('gain_control', { what: CREATED, until: 'game' })] });
      const pay = /^flip/i.test(m[2]!) ? node('repeat', { times, effects: [node('flip_coin')] }) : lands;
      return older?.length ? [...older, node('may_do', { effects: [pay], else: [node('sacrifice', { what: SELF })] })] : null;
    },
  ],
  [
    /^Each player gains control of each land they own that you control\.$/i,
    () => [node('gain_control', { what: all(like({ types: ['Land'], ownedBy: EACH, controller: 'you' })), to: each('each') })],
  ],
  // Hollow Specter.
  [
    /^You may pay \{X\}\. If you do, that player reveals X cards from their hand and you choose one of them\. That player discards that card\.$/i,
    (_m, b) => {
      const who = b.player ?? ref({ ref: 'trigger_player' });
      return [
        node('may_pay', {
          cost: '{X}',
          effects: [
            choose(all(like({ zone: 'hand', ownedBy: who })), { chooser: who, amount: 'X', reveal: true }),
            choose(CREATED, { amount: 1, then: [node('discard', { who, what: CREATED })] }),
          ],
        }),
      ];
    },
  ],
  // Infinite Diversity.
  [
    /^(Exile target instant or sorcery card from your graveyard)\. Copy that card X times, where X is the number of creature types among non-(\w+) creatures you control\. You may cast the copies without paying their mana costs\. Exile ~\.$/i,
    (m, b) => {
      const gone = said(m[1]!, b);
      const times = { kind: 'creature_types_among', filter: { ...CREATURE, controller: 'you', notSubtypes: [m[2]!] } };
      return gone?.length ? [...gone, node('repeat', { times, effects: [node('cast_copy_of', { what: MOVED })] }), move(SELF, 'exile')] : null;
    },
  ],
  // Interdict.
  [
    /^Counter target activated ability from an artifact, creature, enchantment, or land\. That permanent's activated abilities can't be activated this turn\.$/i,
    (_m, b) => [
      node('counter', { what: aimed(b, { what: 'ability', abilities: ['activated'], source: { types: ['Artifact', 'Creature', 'Enchantment', 'Land'] }, text: 'target activated ability from an artifact, creature, enchantment, or land' }) }),
      node('modify', { what: { ref: 'countered_source' }, until: 'eot', rules: ['cant_activate'] }),
    ],
  ],
  // Kianne, Dean of Substance.
  [
    /^(Exile the top X cards of your library) and put a (\w+) counter on each of them\. Then you may put a card you own in exile with a \2 counter on it into your hand\.$/i,
    (m, b) => {
      const gone = said(m[1]!, b);
      const mine = all(like({ zone: 'exile', owner: 'you', counter: m[2]! }));
      return gone?.length ? [...gone, node('add_counters', { what: { ref: 'exiled_this_way' }, counter: m[2]!, amount: 1 }), choose(mine, { amount: 1, optional: true, then: [move(CREATED, 'hand')] })] : null;
    },
  ],
  // Maddening Imp.
  [
    /^Non-Wall creatures the active player controls attack this turn if able\. At the beginning of the next end step, destroy each of those creatures that didn't attack this turn\.$/i,
    () => {
      const those = like({ ...CREATURE, notSubtypes: ['Wall'], controlledBy: { ref: 'turn_player' } });
      return [
        choose(all(those), {
          // (All there are.)
          amount: 999,
          then: [
            node('modify', { what: CREATED, rules: ['attacks_each_combat'], until: 'eot' }),
            node('delayed', { step: 'end', effects: [node('destroy', { what: all(like({ those: CREATED, except: { attackedThisTurn: true } })) })] }),
          ],
        }),
      ];
    },
  ],
  // Nettling Imp, Norritt.
  [
    /^Choose target non-Wall creature the active player has controlled continuously since the beginning of the turn\. That creature attacks this turn if able\. Destroy it at the beginning of the next end step if it didn't attack this turn\.$/i,
    (_m, b) => {
      const filter = { ...CREATURE, notSubtypes: ['Wall'], controlledBy: { ref: 'turn_player' }, heldSinceTurnBegan: true };
      const it = aimed(b, { what: 'object', filter, text: 'target non-Wall creature the active player has controlled continuously since the beginning of the turn' });
      const idle = cond('is', { of: it, filter: { except: { attackedThisTurn: true } } });
      return [node('modify', { what: it, rules: ['attacks_each_combat'], until: 'eot' }), node('delayed', { step: 'end', effects: [when(idle, [node('destroy', { what: it })])] })];
    },
  ],
  // Magnanimous Magistrate.
  [
    /^You may remove that many (\w+) counters from ~\. If you do, return that card to the battlefield under its owner's control\.$/i,
    (m) => [node('may_do', { effects: [node('remove_counters', { what: SELF, counter: m[1]!, amount: mv(IT) })], then: [move(IT, 'battlefield')] })],
  ],
  // Magus of the Mind.
  [
    /^Shuffle your library, then exile the top X cards, where X is one plus the number of spells cast this turn\. Until end of turn, you may play lands and cast spells from among cards exiled this way without paying their mana costs\.$/i,
    () => [
      node('shuffle', { who: YOU }),
      node('exile_top', { amount: { kind: 'spells_cast_this_turn', anyone: true, plus: 1 }, who: YOU }),
      node('grant_play', { what: MOVED, mode: 'play', free: true }),
    ],
  ],
  // Mythos of Vadrok.
  [
    /^(~ deals \d+ damage divided as you choose among any number of target creatures and\/or planeswalkers)\. If \{(\w)\}\{(\w)\} was spent to cast (?:this spell|~), until your next turn, those permanents can't attack or block and their activated abilities can't be activated\.$/i,
    (m, b) => {
      const hit = said(m[1]!, b);
      const still = node('modify', { what: at(b), rules: ['cant_attack', 'cant_block', 'cant_activate'], until: 'your_next_turn' });
      return hit?.length ? [...hit, when(cond('spent_colors', { need: { [m[2]!]: 1, [m[3]!]: 1 } }), [still])] : null;
    },
  ],
  // Naya Soulbeast.
  [
    /^Each player reveals the top card of their library\. ~ enters with X \+1\/\+1 counters on it, where X is the total mana value of all cards revealed this way\.$/i,
    () => [
      node('look_at_top', { amount: 1, who: each('each'), reveal: true }),
      node('spell_enter_counters', { what: SELF, counter: '+1/+1', amount: { kind: 'count_of', of: LOOKED, stat: 'mana_value' } }),
    ],
  ],
  // Rocket Launcher.
  [
    /^(~ deals \d+ damage to any target)\. Destroy ~ at the beginning of the next end step\.$/i,
    (m, b) => {
      const hit = said(m[1]!, b);
      return hit?.length ? [...hit, node('delayed', { step: 'end', effects: [node('destroy', { what: SELF })] })] : null;
    },
  ],
  // Sarek, Federation Ambassador.
  [
    /^Draw a card for every five creature types among non-(\w+) creatures you control\. If you draw (\w+) or more cards this way, (.+)$/i,
    (m, b) => {
      const kinds = { kind: 'creature_types_among', filter: { ...CREATURE, controller: 'you', notSubtypes: [m[1]!] }, half: 'down', divisor: 5 };
      const then = said(m[3]!, b);
      return then?.length ? [node('draw', { amount: kinds, who: YOU }), when(amountIs({ kind: 'drawn_this_way' }, 'ge', num(m[2]!) ?? 0), then)] : null;
    },
  ],
  // Selective Snare: they have one type in common, which is the one chosen.
  [
    /^Return X target creatures of the creature type of your choice to their owner's hand\.$/i,
    (_m, b) => [move(aimed(b, { what: 'object', filter: CREATURE, countX: true, shareCreatureType: true, text: 'X target creatures of the creature type of your choice' }), 'hand')],
  ],
  // Serene Remembrance.
  [
    /^Shuffle ~ and up to (\w+) target cards from a single graveyard into their owners' libraries\.$/i,
    (m, b) => [
      move(together(SELF, aimed(b, { what: 'object', filter: { zone: 'graveyard' }, count: num(m[1]!), upTo: true, sameOwner: true, text: `up to ${m[1]} target cards from a single graveyard` })), 'library', { position: 'shuffle' }),
    ],
  ],
  // Speedball, New Warrior.
  [
    /^(?:He|She|It|They) gets? \+(\d)\/\+(\d) until end of turn\. You may choose new targets for that spell\.$/i,
    (m) => [node('modify', { what: SELF, power: Number(m[1]), toughness: Number(m[2]), until: 'eot' }), node('may', { effects: [node('retarget', { what: IT })] })],
  ],
  // Stadium Vendors.
  [
    /^Choose a player\. That player (adds .+) they choose\.$/i,
    (m, b) => {
      const mana = said(m[1]!.replace(/^adds/i, 'Add'), b);
      return mana?.length ? [node('choose_opponent', { anyPlayer: true }), node('players_do', { players: { ref: 'chosen_opponent' }, effects: mana })] : null;
    },
  ],
  // Stronghold Gambit.
  [
    /^Each player chooses a card in their hand\. Then each player reveals their chosen card\. The owner of each creature card revealed this way with the lowest mana value puts it onto the battlefield\.$/i,
    () => {
      const shown = like({ ...CREATURE, those: PICKED, zone: 'hand' });
      return [
        node('for_each', { players: each('each'), effects: [choose(all(like({ zone: 'hand', ownedBy: EACH })), { amount: 1, chooser: EACH, mark: true })] }),
        node('for_each', { players: each('each'), effects: [choose(all(like({ those: PICKED, zone: 'hand', ownedBy: EACH })), { amount: 1, chooser: EACH, reveal: true })] }),
        move(all(like({ ...shown, manaValue: { op: 'le', n: { kind: 'greatest', stat: 'mana_value', least: true, filter: shown } } })), 'battlefield'),
      ];
    },
  ],
  // Swindler's Scheme.
  [
    /^You may reveal the top card of your library\. If it shares a card type with that spell, counter that spell and that opponent may cast the revealed card without paying its mana cost\.$/i,
    () => {
      const then = [node('counter', { what: IT }), node('players_do', { players: { ref: 'trigger_player' }, effects: [node('cast_free', { what: LOOKED })] })];
      return [node('may_do', { effects: [node('look_at_top', { amount: 1, who: YOU, reveal: true })], then: [when(cond('is', { of: LOOKED, filter: { zone: 'library', sharesCardTypeWith: IT } }), then)] })];
    },
  ],
  // Teferi's Response.
  [
    /^Counter target spell or ability an opponent controls that targets a land you control\. If a permanent's ability is countered this way, destroy that permanent\.$/i,
    (_m, b) => {
      const spec = { what: 'ability', abilities: ['activated', 'triggered'], spells: { controller: 'opponent' }, player: 'opponent', targeting: { filter: { types: ['Land'], controller: 'you' } }, text: 'target spell or ability an opponent controls that targets a land you control' };
      return [node('counter', { what: aimed(b, spec) }), node('destroy', { what: { ref: 'countered_source' } })];
    },
  ],
  // Tezzeret, Cruel Machinist.
  [
    /^Put any number of cards from your hand onto the battlefield face down\. They're (\d+)\/(\d+) artifact creatures\.$/i,
    (m) => {
      const faceDown = { power: Number(m[1]), toughness: Number(m[2]), types: ['Artifact', 'Creature'] };
      return [choose(all(like({ zone: 'hand', owner: 'you' })), { then: [move(CREATED, 'battlefield', { faceDown })] })];
    },
  ],
  // The Wrath of Khan.
  [
    /^(~ deals \d+ damage to target creature an opponent controls)\. At the beginning of the next combat this turn, gain control of that creature until end of turn\. Untap it\. It gains haste until end of turn\.$/i,
    (m, b) => {
      const hit = said(m[1]!, b);
      const it = at(b);
      const mine = [node('gain_control', { what: it, until: 'eot' }), node('untap', { what: it }), node('modify', { what: it, keywords: [{ id: 'haste' }], until: 'eot' })];
      return hit?.length ? [...hit, node('delayed', { step: 'beginning_of_combat', until: 'eot', effects: mine })] : null;
    },
  ],
  // Tresserhorn's Lord, Returned.
  [
    /^Sacrifice (?:him|her|it|them|~) unless you sacrifice (\w+) creatures, pay (\d+) life, and have target opponent draw (\w+) cards\.$/i,
    (m, b) => {
      const who = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      const action = [
        node('sacrifice_choice', { who: YOU, filter: CREATURE, amount: num(m[1]!) }),
        node('lose_life', { amount: Number(m[2]), who: YOU }),
        node('draw', { amount: num(m[3]!), who }),
      ];
      return [node('unless_does', { payer: YOU, action, effects: [node('sacrifice', { what: SELF })] })];
    },
  ],
  // Tsabo's Assassin.
  [
    /^Destroy target creature if it shares a color with the most common color among all permanents or a color tied for most common\. A creature destroyed this way can't be regenerated\.$/i,
    (_m, b) => {
      const it = aimed(b, { what: 'object', filter: CREATURE, text: 'target creature' });
      const shares = ['W', 'U', 'B', 'R', 'G'].map((color) => cond('and', { all: [cond('is', { of: it, filter: { colors: [color] } }), cond('most_common_color', { color })] }));
      return [when(cond('or', { any: shares }), [node('destroy', { what: it, noRegen: true })])];
    },
  ],
  // Void.
  [
    /^Choose a number\. Destroy all artifacts and creatures with mana value equal to that number\. Then target player reveals their hand and discards all nonland cards with mana value equal to the number\.$/i,
    (_m, b) => {
      const who = aimed(b, { what: 'player', text: 'target player' });
      const such = { op: 'eq', n: 'X' };
      return [
        node('choose_number', {
          min: 0,
          max: 20,
          effects: [
            node('destroy', { what: all(like({ types: ['Artifact', 'Creature'], manaValue: such })) }),
            node('look_at_hand', { who, reveal: true }),
            node('discard', { who, what: all(like({ zone: 'hand', ownedBy: who, notTypes: ['Land'], manaValue: such })) }),
          ],
        }),
      ];
    },
  ],
];

/** Lines said in other words, for OTHER_WORDS. */
export const EDGE_LINES: OtherWords[] = [
  // Acrobatic Cheerleader.
  [/^(At the beginning of .+\.) This ability triggers only once\.$/, (m) => [as(m[1]!, (a) => a.kind === 'triggered' && { oncePerGame: true }, m[0]!)]],
  // Bronze Horse.
  [
    /^As long as you control another creature, prevent all damage that would be dealt to ~ by spells that target it\.$/,
    (m) => [rule({ type: 'prevent_damage', damage: { objects: { isSource: true }, by: { zone: 'stack', targeting: { filter: { isSource: true } } } }, condition: cond('count', { who: 'you', filter: { ...CREATURE, other: true }, min: 1 }) }, m[0]!)],
  ],
  // Codespell Cleric.
  [
    /^(When ~ enters), if it was the second spell you cast this turn, (.+)$/,
    (m) => [as(`${m[1]}, ${m[2]}`, (a) => a.kind === 'triggered' && { condition: amountIs({ kind: 'cast_before', of: SELF, yours: true }, 'eq', 1) }, m[0]!)],
  ],
  // Dyfed, the Guiding Hand.
  [/^[−-]X: (Untap X target .+\.)$/, (m) => [as(`{X}: ${m[1]}`, (a) => a.kind === 'activated' && { cost: { loyalty: 0, loyaltyX: -1 } }, m[0]!)]],
  // Magnanimous Magistrate.
  [
    /^(Whenever another nontoken creature you control dies), if its mana value was (\d+) or greater, (.+)$/,
    (m) => [as(`${m[1]}, ${m[3]}`, (a) => a.kind === 'triggered' && { condition: amountIs(mv(IT), 'ge', Number(m[2])) }, m[0]!)],
  ],
  // Mob Mentality.
  [
    /^Whenever all non-Wall creatures you control attack, (.+)$/,
    (m) => {
      const idle = { ...CREATURE, notSubtypes: ['Wall'], except: { combat: 'attacking' } };
      const every = cond('not', { cond: cond('count', { who: 'you', filter: idle, min: 1 }) });
      const some = cond('count', { who: 'you', filter: { ...CREATURE, notSubtypes: ['Wall'], combat: 'attacking' }, min: 1 });
      return [as(`Whenever you attack, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: { ...(a.trigger as object), while: cond('and', { all: [every, some] }) } }, m[0]!)];
    },
  ],
  // Nether Shadow.
  [
    /^(At the beginning of your upkeep, if (this card|~) is in your graveyard) with (\w+) or more creature cards above it, you may put \2 onto the battlefield\.$/,
    (m) => [as(`${m[1]}, you may return ${m[2]} to the battlefield.`, (a) => a.kind === 'triggered' && { condition: cond('cards_above', { filter: CREATURE, min: num(m[3]!) }) }, m[0]!)],
  ],
  // Pharika's Spawn.
  [/^(~ escapes with .+ counters on it\.) When it enters this way, (.+)$/, (m) => [m[1]!, `When ~ enters, if it escaped, ${m[2]}`]],
  // Proft, Sinister Mastermind.
  [
    /^You can't cast (?:this spell|~) unless there are (\w+) or more cards in your graveyard\.$/,
    (m) => [rule({ type: 'cast_restriction', condition: cond('graveyard', { op: 'ge', n: num(m[1]!) }) }, m[0]!)],
  ],
  // Rocket Launcher.
  [
    /^(\{.+?: .+\.) Activate only if you've controlled ~ continuously since the beginning of your most recent turn\.$/,
    (m) => [as(m[1]!, (a) => a.kind === 'activated' && !(a as { activateIf?: unknown }).activateIf && { activateIf: cond('is', { of: SELF, filter: { heldSinceTurnBegan: true } }) }, m[0]!)],
  ],
  // Speedball, New Warrior.
  [
    /^Whenever a player casts a spell that targets ~, (.+)$/,
    (m) => [as(`Whenever a player casts a spell, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: { ...(a.trigger as object), targets: { objects: { isSource: true } } } }, m[0]!)],
  ],
  // Venser, Visionary Traveler.
  [
    /^(Each nontoken creature you control) that wasn't cast from your hand (enters with .+ on it\.)$/,
    (m) => [
      as(
        `${m[1]} ${m[2]}`,
        (a) => {
          const e = a.effect as { filter?: object; affected?: { filter?: object } } | undefined;
          return a.kind === 'static' && !!e && { effect: { ...e, ...(e.filter ? { filter: { ...e.filter, notCastFromHand: true } } : { affected: { ...e.affected, filter: { ...e.affected?.filter, notCastFromHand: true } } }) } };
        },
        m[0]!,
      ),
    ],
  ],
];

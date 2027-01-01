import type { EffectNode, Ref } from '@mtg/schema';
import { Binder } from './binder.js';
import { as } from './brink.js';
import { aimed, like, PICKED, said, together } from './loose.js';
import { all, choose } from './odd.js';
import type { OtherWords } from './other-words.js';
import { cond, CREATURE, node, rule, SELF, triggered } from './rarer.js';
import { CREATED, move, YOU, type Reader } from './whole.js';

/** Attractions (CR 717, 701.51, 701.52, 702.159), and the cards that open and visit them. */

const ref = (x: object): Ref => x as unknown as Ref;
const VISITED = { kind: 'attractions_visited' };
const YOURS = { ...CREATURE, controller: 'you' };
/** What somebody chose for this, and nobody else. */
const chosen = (chooser: object, filter: object) => choose(all(like(filter)), { amount: 1, mark: true, chooser });

export const RIDES: Reader[] = [
  // CR 701.51b.
  [/^[Oo]pen an Attraction\.$/, () => [node('open_attraction', {})]],
  [/^[Oo]pen two Attractions\.$/, () => [node('open_attraction', { amount: 2 })]],
  // CR 701.52a.
  [/^[Rr]oll to visit your Attractions\.$/, () => [node('visit_attractions', {})]],
  // Bounce Chamber.
  [
    /^[Rr]eturn a creature you don't control with the lowest toughness among creatures you don't control to its owner's hand\.$/,
    () => {
      const theirs = { ...CREATURE, controller: 'opponent' };
      const least = { ...theirs, toughness: { op: 'eq', n: { kind: 'greatest', stat: 'toughness', least: true, filter: theirs } } };
      return [choose(all(like(least)), { amount: 1, then: [move(CREATED, 'hand')] })];
    },
  ],
  // Drop Tower.
  [
    /^([Tt]arget creature gains flying until end of turn), or until any player rolls a 1, whichever comes first\.$/,
    (m, b) => said(`${m[1]!.replace(/^t/, 'T')}.`, b)?.map((e) => (e.type === 'modify' ? { ...e, until: 'one_rolled' } : e)) as EffectNode[] | undefined ?? null,
  ],
  // Ferris Wheel.
  [
    /^[Cc]hoose target creature that hasn't been phased out with (?:~|this Attraction)\. That creature phases out until you roll a 3 or less while rolling to visit your Attractions\.$/,
    (_, b) => {
      const it = aimed(b, { what: 'object', filter: { zone: 'battlefield', ...CREATURE, notPhasedBySource: true }, text: "target creature that hasn't been phased out with this Attraction" });
      return [node('phase_out', { what: it, until: 'low_visit_roll' })];
    },
  ],
  // Storybook Ride.
  [
    /^[Ee]xile the top X cards of your library, where X is the number of Attractions you've visited this turn(?: \(including this one\))?\. You may play those cards this turn\. At the beginning of the next end step, if any of those cards remain exiled, put them on the bottom of your library in any order\.$/,
    () => {
      const those = ref({ ref: 'moved_onto' });
      return [
        node('exile_top', { amount: VISITED, who: YOU }),
        node('grant_play', { what: those, mode: 'play' }),
        node('delayed', { step: 'end', effects: [move(ref({ ref: 'among', of: those, filter: { zone: 'exile' } }), 'library', { position: 'bottom' })] }),
      ];
    },
  ],
  // Swinging Ship.
  [
    /^[Aa]fter the first combat phase this turn, there's an additional combat phase\. At the beginning of that combat, untap all creatures that attacked this turn\.$/,
    () => [node('extra_combat', { phase: 'after_combat', begin: [node('untap', { what: all(like({ ...CREATURE, attackedThisTurn: true })) })] })],
  ],
  // Tunnel of Love.
  [
    /^[Cc]hoose an opponent\. They choose a creature they control, then you choose a creature you control\. You may exile the chosen creatures\. If you do, return them to the battlefield under their owners' control at the beginning of the next end step\. Otherwise, the chosen creatures fight each other\.$/,
    () => {
      const them = { ref: 'chosen_opponent' };
      const back = node('delayed', { step: 'end', effects: [move(ref({ ref: 'moved_onto' }), 'battlefield')] });
      return [
        node('choose_opponent', {}),
        chosen(them, { ...CREATURE, controlledBy: them }),
        chosen(YOU, YOURS),
        node('may_do', { effects: [move(PICKED, 'exile')], then: [back], else: [node('fight_each_other', { what: PICKED })] }),
      ];
    },
  ],
  // Black Hole.
  [
    /^[Dd]estroy target creature and up to X other target creatures, where X is the number of Attractions you've visited this turn\.$/,
    (_, b) => {
      const one = aimed(b, { what: 'object', filter: { zone: 'battlefield', ...CREATURE }, text: 'target creature' });
      const more = aimed(b, { what: 'object', filter: { zone: 'battlefield', ...CREATURE }, distinct: true, countAmount: VISITED, upTo: true, text: 'up to X other target creatures' });
      return [node('destroy', { what: together(one, more) })];
    },
  ],
];

export const RIDE_LINES: OtherWords[] = [
  // CR 702.159a, 702.159b: Pick-a-Beeble's prize is in the line after it.
  [
    /^Visit — (Roll a six-sided die\. Put a number of luck counters on ~ equal to the result and create a Treasure token)\. Then if there are six or more luck counters on ~, claim the prize! Prize — (Create two Treasure tokens, then sacrifice ~) and open an Attraction\.$/,
    (m, _name, env) => {
      const first = env && said(m[2]!, new Binder(env));
      if (!first) return null;
      const prize = [...first, node('open_attraction', {})];
      const enough = cond('is', { of: SELF, filter: { counter: { counter: 'luck', min: 6 } } });
      const claim = node('if', { cond: enough, effects: [node('claim_prize', { effects: prize })] });
      return [as(`When ~ enters, ${m[1]!.replace(/^R/, 'r')}.`, (a) => a.kind === 'triggered' && { trigger: { type: 'did', what: 'visited', subject: SELF } as never, effects: [...a.effects, claim] }, m[0]!)];
    },
  ],
  [
    /^Visit — (.+)$/,
    (m) => [as(`When ~ enters, ${m[1]!.replace(/^[A-Z]/, (c) => c.toLowerCase())}`, (a) => a.kind === 'triggered' && { trigger: { type: 'did', what: 'visited', subject: SELF } as never }, m[0]!)],
  ],
  // Motion Sickness; The Most Dangerous Gamer.
  [
    /^Whenever you visit an Attraction, (.+)$/,
    (m) => [as(`Whenever you gain life, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: { type: 'did', what: 'visited', who: 'you' } as never }, m[0]!)],
  ],
  [
    /^Whenever you open an Attraction, (.+)$/,
    (m) => [as(`Whenever you gain life, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: { type: 'did', what: 'opened_attraction', who: 'you' } as never }, m[0]!)],
  ],
  [
    /^Whenever you claim the prize of an Attraction, (.+)$/,
    (m) => [as(`Whenever you gain life, ${m[1]}`, (a) => a.kind === 'triggered' && { trigger: { type: 'did', what: 'claimed_prize', who: 'you' } as never }, m[0]!)],
  ],
  // "Lifetime" Pass Holder.
  [
    /^Whenever you roll to visit your Attractions, if you roll a (\d), you may return ~ from your graveyard to the battlefield\.$/,
    (m) => {
      const six = cond('amount', { amount: { kind: 'event' }, op: 'eq', n: Number(m[1]) });
      return [triggered(m[0]!, { type: 'did', what: 'rolled_to_visit', who: 'you' }, [node('may', { effects: [move(SELF, 'battlefield')] })], { condition: six, zone: 'graveyard' })];
    },
  ],
  // Soul Swindler.
  [
    /^As long as you've visited an Attraction this turn, ~ has indestructible\.$/,
    (m) => {
      const been = cond('amount', { amount: VISITED, op: 'ge', n: 1 });
      return [rule({ type: 'continuous', affected: SELF, keywords: [{ id: 'indestructible' }], condition: been }, m[0]!)];
    },
  ],
];

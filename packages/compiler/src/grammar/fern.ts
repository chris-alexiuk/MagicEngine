import { as } from './brink.js';
import { aimed, PICKED } from './loose.js';
import type { OtherWords } from './other-words.js';
import { node, rule, SELF } from './rarer.js';
import { YOU, type Reader } from './whole.js';

/** The last nine cards of Commander that weren't read whole. */

const own = (line: RegExp) => new RegExp(line.source.replace(/[Tt]his (?:artifact|enchantment)/g, '(?:$&|~)'), line.flags);
const players = (who: 'each' | 'opponents') => ({ ref: 'players', who }) as never;
const thisTurn = (who: object, rule: string) => node('player_effect', { who, rule, until: 'eot' });

export const FERN: Reader[] = [
  // Shaman's Trance.
  [
    /^Other players can't play lands or cast spells from their graveyards this turn\. You may play lands and cast spells from other players' graveyards this turn as though those cards were in your graveyard\.$/,
    () => [thisTurn(players('opponents'), 'own_yard_shut'), thisTurn(YOU, 'all_yards')],
  ],
  // Camouflage.
  [
    /^This turn, instead of declaring blockers, each defending player chooses any number of creatures they control and divides them into a number of piles equal to the number of attacking creatures for whom that player is the defending player\. Creatures those players control that can block additional creatures may likewise be put into additional piles\. Assign each pile to a different one of those attacking creatures at random\. Each creature in a pile that can block the creature that pile is assigned to does so\.(?: \(Piles can be empty\.\))?$/,
    () => [thisTurn(players('each'), 'blocks_in_piles')],
  ],
  // Space Beleren (CR 702.158).
  [/^Creatures in each sector can be blocked this turn only by creatures in the same sector\.$/, () => [thisTurn(players('each'), 'blocks_in_sector')]],
  [/^Put a \+1\/\+1 counter on each creature in the sector of your choice\.$/, () => [node('choose_sector', {}), node('add_counters', { what: PICKED, counter: '+1/+1', amount: 1 })]],
  [/^Destroy all creatures in the sector of your choice\.$/, () => [node('choose_sector', {}), node('destroy', { what: PICKED })]],
  // Equinox.
  [/^Counter target spell if it would destroy a land you control\.$/, (_, b) => [node('counter_if_destroys', { what: aimed(b, { what: 'object', filter: { zone: 'stack' }, text: 'target spell' }) })]],
  // Ice Cauldron.
  [
    own(/^Put a charge counter on this artifact and note the type and amount of mana spent to pay this activation cost\.$/),
    () => [node('add_counters', { what: SELF, counter: 'charge', amount: 1 }), node('note_all_mana', {})],
  ],
  // Word of Command.
  [
    /^Look at target opponent's hand and choose a card from it\. You control that player until ~ finishes resolving\. The player plays that card if able\. While doing so, the player can activate mana abilities only if they're from lands that player controls and only if mana they produce is spent to activate other mana abilities of lands the player controls and\/or to play that card\. If the chosen card is cast as a spell, you control the player while that spell is resolving\.$/,
    (_, b) => {
      const they = aimed(b, { what: 'player', player: 'opponent', text: 'target opponent' });
      return [node('choose_from_hand', { who: they, filter: {}, amount: 1, lookHand: true, then: 'mark' }), node('play_as_told', { who: they, what: PICKED })];
    },
  ],
];

export const FERN_LINES: OtherWords[] = [
  // Cover of Winter.
  [
    own(/^If a creature would deal combat damage to you and\/or one or more creatures you control, prevent X of that damage, where X is the number of age counters on this enchantment\.$/),
    (m) => [rule({ type: 'covers', amount: { kind: 'counters', of: SELF, counter: 'age' } }, m[0]!)],
  ],
  // Swirl the Mists.
  [own(/^As this enchantment enters, choose a color word\.$/), (m) => [rule({ type: 'as_enters', choice: 'color' }, m[0]!)]],
  [/^All instances of color words in the text of spells and permanents are changed to the chosen color word\.$/, (m) => [rule({ type: 'color_words' }, m[0]!)]],
  // Ice Cauldron.
  [
    own(/^(\{T\}, Remove a charge counter from this artifact): Add this artifact's last noted type and amount of mana\. Spend this mana only to cast the last card exiled with this artifact\.$/),
    (m) => [
      as(
        `${m[1]!.replace('this artifact', '~')}: Add {C}.`,
        () => ({ effects: [node('add_mana', { options: [['all_noted']], spend: { spells: { exiledWithSource: 'last' } } })] }),
        m[0]!,
      ),
    ],
  ],
  // Illusionary Mask.
  [
    /^\{X\}: You may choose a creature card in your hand whose mana cost could be paid by some amount of, or all of, the mana you spent on \{X\}\. If you do, you may cast that card face down as a 2\/2 creature spell without paying its mana cost\. If the creature that spell becomes as it resolves has not been turned face up and would assign or deal damage, be dealt damage, or become tapped, instead it's turned face up and assigns or deals damage, is dealt damage, or becomes tapped\. Activate only as a sorcery\.$/,
    (m) => [as('{X}: You gain 1 life. Activate only as a sorcery.', () => ({ effects: [node('cast_masked', {})] }), m[0]!)],
  ],
];

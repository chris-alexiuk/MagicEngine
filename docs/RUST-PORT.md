# The rules engine in Rust

The rules engine was written in TypeScript until December 2026. It is in Rust now (`crates/engine`), and everything uses it: the web app, the game server, the simulator, the tests and the card checks. The TypeScript engine is gone; the last commit that has it is `07555fd`.

## Why

People playing, and models that take seconds to decide, didn't need it. Bots did: a game took one core 1.2 to 2.1 s, so a million games was over 300 hours of one core. No function stood out: the time went into many small lookups of characteristics, filters and costs, and into copies of the state.

## How it is put together

- **One engine.** Built for Node as an addon (`crates/node`), and for the browser as WebAssembly (`crates/wasm`), which runs at about half the speed.
- **The compiler stays in TypeScript.** What it makes of a card is data, and the engine reads that. Adding a card that needs no new mechanic is what it was.
- **The same outside.** `packages/engine` has the functions it had, with the state as the same plain data. The engine's tests run through it as they were written.
- **A new mechanic** is a node in `packages/schema`, the grammar that writes it, and the Rust that carries it out. `pnpm core` builds the engine for the tests.

## What it gained

On two cores of a cloud machine, as the port was finished:

| | TypeScript | Rust |
|---|---|---|
| A game between a mix of the built-in players, with cEDH decks | 2.1 s | 0.07 s |
| Listing what a player may do | 0.43 ms | 0.04 ms |
| Random games, an action checked | 0.7 to 1 ms | 0.03 to 0.06 ms |
| Positions a second in the search for lines | 800 to 1,000 | 10,700 to 18,500 |
| Every card of the pool played once | 22 minutes on four cores | under a minute on two |

(This table said until 28 December 2026 that the first line was of four `computer` seats. It was measured with the mix, which is shorter. The machine was a faster one that day too: the same build took 0.09 to 0.1 s on the one the next table is from.)

## Made faster since

Measured on 28 December 2026, old and new turn about on one core of one machine:

| | Before | After |
|---|---|---|
| A game of four `computer` seats with cEDH decks | 251 ms | 87 ms |
| A game between a mix of the built-in players | 100 ms | 41 ms |
| The app: a click carried out, up to the next decision | 3.5 ms | 0.5 ms |
| The app: a computer opponent's move carried out | 3.3 ms | 0.6 ms |
| The server: an action, and telling four screens of it | 6.6 ms | 1.5 ms |
| An outside agent: everything around a question | 11.4 ms | 3.7 ms |
| Positions a second in the search for lines (three decks) | 13,200 to 17,700 | 18,700 to 30,200 |
| Every card of the pool played once, on two cores | 27 s | 20 s |

"Before" had been made slower by a mistake: from `5e27bb6` on, the plainest answer to a choice was worked out at every choice, whether it was needed or not. Four `computer` seats took 191 ms before that commit.

One change is of the player and not of the engine: `computer` had gone on repeating Ad Nauseam to below 0 life, for thousands of actions, in 10 of 80 games. It stops at 12 life now. That took some 20 ms off the first line.

A loop repeated a thousand times (`packages/host`, `loops.ts`) had every action take longer than the one before it, because all that had happened in the turn was sent with each. Of a list that has only grown, what is new is sent now; and of a thousand effects that are each about one permanent, only those near a permanent are looked at for it:

| A thousand times round | Actions | Before | After |
|---|---|---|---|
| Food Chain and Squee | 6,000 | 18.1 s | 1.5 s |
| Isochron Scepter with Dramatic Reversal | 12,000 | 9.1 s | 0.9 s |
| Dualcaster Mage and Twinflame (a thousand tokens) | 9,000 | 7.4 s | 3.4 s |
| Kiki-Jiki and Zealous Conscripts (a thousand tokens, two thousand effects) | 10,000 | 20.6 s | 9.5 s |

In the browser, with a processor slowed six times to stand for a slow phone: a click shows something after 0.13 to 0.34 s (0.49 to 0.70 s before), and a saved game is open after 6 to 7 s (8 to 13 s).

What did most:

- **Only what changed crosses over.** The state is some 80 KB as JSON, nearly all of it objects, and an action touches a few of them. An action is answered with what is another than before (`Changes` in `packages/engine/src/core.ts`), and a view with what is another than in the same seat's last one. The new state shares with the old one whatever is as it was, so neither may be changed by hand. Tests do that, and are sent all of it (`setStrict`). `changes.test.ts` holds the two against each other to the letter.
- **What can't be paid for is dropped first.** The most mana a player could have is worked out once for a state; most of a hand costs more.
- **Less is copied.** Objects are kept in blocks of 32 that copies of a game share.
- **Characteristics are worked out where something could have changed them.** A permanent that nothing at work gives abilities, or takes them from, has those printed on it.

`pnpm speed` plays the same games every time and times all of these. Run it before and after a change that could matter, on the same machine.

## How it was checked

Each part was held against the TypeScript engine on the same input before the next was written:

- **The engine's tests:** 65,922 moves with the same state and the same events after each, but for one that a test had malformed. The tests themselves pass.
- **Every card of the pool:** 32,979 cards played 45,562 ways, every event compared. One card differed, Custodi Squire: a vote for cards in a graveyard found none. It is fixed, with a test.
- **The tour:** what commonly happens in a game, made to happen around the 2,622 most-played permanents with triggers, 118,679 times in all. Six cards differed, and there the TypeScript engine was wrong: it missed the abilities of a card added to a game under way.
- **Random games:** 2,670 of them, 3.5 million actions, with decks from the whole pool. The engines never differed.
- **Whole games between the built-in players:** 184 games of cEDH decks, 384,398 actions, played from the first shuffle by each engine on its own.
- **The second reader and the in-response check** say the same about the 1,500 most-played cards.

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

On two cores of a cloud machine:

| | TypeScript | Rust |
|---|---|---|
| A game of four `computer` seats with cEDH decks | 2.1 s | 0.07 s |
| Listing what a player may do | 0.43 ms | 0.04 ms |
| Random games, an action checked | 0.7 to 1 ms | 0.03 to 0.06 ms |
| Positions a second in the search for lines | 800 to 1,000 | 10,700 to 18,500 |
| Every card of the pool played once | 22 minutes on four cores | under a minute on two |

## How it was checked

Each part was held against the TypeScript engine on the same input before the next was written:

- **The engine's tests:** 65,922 moves with the same state and the same events after each, but for one that a test had malformed. The tests themselves pass.
- **Every card of the pool:** 32,979 cards played 45,562 ways, every event compared. One card differed, Custodi Squire: a vote for cards in a graveyard found none. It is fixed, with a test.
- **The tour:** what commonly happens in a game, made to happen around the 2,622 most-played permanents with triggers, 118,679 times in all. Six cards differed, and there the TypeScript engine was wrong: it missed the abilities of a card added to a game under way.
- **Random games:** 2,670 of them, 3.5 million actions, with decks from the whole pool. The engines never differed.
- **Whole games between the built-in players:** 184 games of cEDH decks, 384,398 actions, played from the first shuffle by each engine on its own.
- **The second reader and the in-response check** say the same about the 1,500 most-played cards.

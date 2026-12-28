# The rules engine in Rust: audit and plan

Measured December 28, 2026, on two cores of a cloud machine.

## Why

People playing, and models that take seconds to decide, don't need it. Bots do: a game takes one core about 1.2 s with `develop` and 1.7 s with `computer`. A million `computer` games is some 460 hours of one core.

## Where a bot's game goes

| | `develop` | `computer` |
|---|---|---|
| Listing what a seat may do when there is nothing | 36% | 11% |
| Listing what it may do when there is something | 8% | 22% |
| Carrying actions out | 34% | 17% |
| Making the seat's view | 6% | 18% |

- No function stands out. The time is in many small lookups of characteristics, filters and costs.
- **88% of listings come out as they did for that seat the last time.** That is waste of ours, not the language's: it would be ported along if the design stayed as it is.
- Words for bots that don't read them, and copies made anew for every view, are gone since this audit: 6% (`develop`) and 15% (`computer`) less time, with the same 80 games action for action.

## What Rust gains

The layers (CR 613) and filters, written in Rust the way they are here and run on 572 positions from 40 games (184 more had something the trial leaves out):

| For one position | TypeScript | Rust | |
|---|---|---|---|
| Characteristics of everything in play | 61 µs | 2.9 µs | 21 times |
| 174 of the cards' filters, for each seat, over the board | 8.2 ms | 0.26 ms | 31 times |
| A copy of the game | 400 µs | 9 to 160 µs | 2.5 to 46 times |

- **The same answers:** 13,178 permanents (4 had two abilities in another order) and 99,528 filter counts.
- The copy depends on how much of the state is typed: 160 µs with the rare parts left as JSON, 9 µs without them.
- These are the parts that suit Rust best. For whole games the plan reckons with 10 times. That is an estimate: only stage 5 measures it.

## How

1. **One engine.** Built for the server and simulator as it is, and as WebAssembly for the browser. When it is done the TypeScript engine goes.
2. **The compiler stays in TypeScript.** Its output, `cards.json`, is what the Rust engine reads. Nothing about adding cards changes.
3. **The same outside:** `createGame`, `apply`, `legalActions`, `viewFor`, with the state as the same JSON. So the 2,950 engine tests run against it as they are; 27 of the 215 test files also use parts inside the engine, and need a look.
4. **Inside, what the audit asks for:** numbers for ids, bit sets for types and colours, filters worked out ahead, and listings that are only made again when something they depend on has changed.

## Stages, each checked against the TypeScript engine

| | What | Done when |
|---|---|---|
| 1 | State, card language, characteristics, filters, conditions, amounts | The same answers on every position of the saved games |
| 2 | Costs, payment, targets, the list of legal actions | The same lists. **Stop here if listing isn't at least 8 times faster** |
| 3 | Turns, stack, combat, triggers, replacements | The saved games play through, move by move |
| 4 | The 194 kinds of effect, those of the 20 cEDH decks first (104) | All engine tests, and random games on both engines side by side |
| 5 | Views, questions and bots, so that a whole game stays in Rust | The simulator's games come out the same |
| 6 | Server and browser move over; the TypeScript engine is removed | A week of random games without a difference |

**Where it stands** (`crates/engine`):

- **Stage 1 is done:** on 5,508 positions from the engine's tests, 106,689 objects' characteristics and 138,431 questions of filters, conditions and amounts have the same answers.
- **Stage 2 is done:** 54,117 listings are the same, action for action: 40,469 positions from the tests and 13,648 from 20 games of the 20 cEDH decks.
- **Listing is about 10 times as fast:** 0.042 ms against 0.43 ms on 1,120 positions of those games, both warmed up. That passes the mark of 8.
- **Stages 3 and 4 are done:** turns, the stack, combat, triggers, replacements and all 194 kinds of effect.
  - The engine's tests make 65,922 moves. The state and the events after them are the same for all but one, which had a malformed target in the test.
  - 510 games of random decks from the whole card pool, two to four players: 683,318 moves, no difference.
- **Stage 5, the views, questions and bots, is written:** what each seat sees, the prompts for modes, targets and costs, and what a seat makes of its own view are the same at 5,903 points of 24 games.
- **Whole games come out the same:** 184 games of the 20 cEDH decks, 384,398 actions, played from the first shuffle by each engine on its own, bots included, are the same action for action. (`src/bin/sim.rs`)
- **A bot's game is about 30 times as fast:** 68 ms on one processor instead of 2.1 s, over 120 games of the 20 cEDH decks. Two processors play 26 games a second. Half of what was left after the port went into copying the game for every action and every view; that is gone.

To check again: record with `MTG_RECORD`, run with both engines, compare (`src/bin/applies.rs`, `src/bin/listings.rs`, `src/bin/check.rs`).

While stages 1 to 5 last, new mechanics wait: each would have to be written twice. New cards that need none don't.

## The tests

- The engine's tests started afresh for each of 213 files. In one process they take 60 s instead of 200, in any order.
- The lab's tests (111 s, nearly all in ten searches) run beside the others on GitHub instead of after them.

# Simulator

Games of Commander played by programs: agents at a table of four, and one deck by itself, as fast as it can win.

```sh
pnpm cards:build                    # the card database, once
pnpm core                           # the rules engine for Node (it takes Rust), once and after changes to it
pnpm --filter @mtg/sim build
alias sim="node packages/sim/dist/sim.mjs"
sim decks                           # the twenty decks, and whether every card in them plays by itself (they do)
```

`decks/cedh-2026.json` holds the decks that won three or more of the 211 tournaments with 64 or more players held from
2025-12-20 to 2026-12-12, each as the list that won the largest of them.

## Agents against each other

```sh
sim bench --agents "mine=python my_agent.py,develop,random" --rounds 10 --out results.jsonl
```

An agent is anything that can read a question and pick from a list: [PROTOCOL.md](PROTOCOL.md). `python/examples` has a first
one and one that asks a language model. It sees what its seat can see and is offered only what is legal.

Who wins a game is decided by the deck, the seat and the draw as much as by the player. So a *round* is four games from one
deal, in which each of four players has each of the four decks once; ratings of agents, decks and seats are fitted together, with
the range each is in (`src/bench.ts`). A results file can be gone on with, and `sim replay FILE GAME` tells a game in words.

`develop` plays its cards and knows no combos; it is there to be beaten. `computer` is the opponent of the web app: it also
blocks, weighs attacks and aims its removal, and at a table with three of `develop`, with the creature decks of
`decks/starters.json` (`--pool`), it won 86 games of 200 (36–50% at 95%; 25% is par). These, `random` and `idle` are part of the
engine (`crates/engine/src/bots.rs`). A table with nobody else at it is played in the engine from beginning to end: some 0.15 s
a game of cEDH decks on one core.

## Lines

```sh
sim lines --deck kraum-tymna --hands 10 --time 60
sim lines --deck kraum-tymna --hand "Underworld Breach; Lion's Eye Diamond; Brain Freeze; Volcanic Island"
```

How fast a deck wins from a shuffle with nobody stopping it, and how, in words. The search (`crates/engine/src/solve.rs`) carries on every
promising position by everything worth doing, turn by turn; the engine plays each action, so a line that is found works.

What to make of it:

- It plays one shuffle over and over, so in effect it knows what it will draw. A turn it finds is a ceiling on what a player
  could do with that hand, not what one would.
- It finds more with more time. "No win found" is about the search as much as about the hand.
- The hand dealt is kept: no mulligans.
- `decks/combos.json` says which cards win together, so that it knows what to look for. A combo that isn't there is found
  only by luck. Nothing in it is taken on trust: a combo that doesn't work wins nothing.
- The three other players do nothing. They have 40 life and a library each.

## How fast

`pnpm speed` plays the same games every time and says how long each part took: bot games, a person's click in the app, an action on
the server, a question to an outside agent. Compare two runs on one machine, one after the other.

## In code

`playPod` plays one game between policies, `findLine` looks for a line, `serveEnvironment` lets another program start the games
(`python/magic_sim`). Everything goes through `Match` (`packages/host`), so a game is its setup and its actions, and plays
again the same.

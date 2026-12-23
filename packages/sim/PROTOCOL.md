# Writing a player

A player is anything that can read a question and pick from a list. It doesn't need to know this engine, only Magic: every
decision comes as a text and a list of options that are all legal, made from what its seat can see.

Three ways to plug one in:

- **A command**: `--agents "mine=python my_agent.py"`. It gets a line of JSON for each message on stdin, and writes a line back for each question on stdout. One process plays all its games, several at once with `--parallel`, so answers may go out in any order: `id` says which question they are for. Anything else it prints is ignored; stderr is shown.
- **A URL**: `--agents "mine=http://localhost:8000/play"`. Each message is a POST with JSON; the response to an `ask` is the answer.
- **The other way round**: `sim env`, where your program starts the games (`python/magic_sim`, `src/environment.ts`).

## Messages

```jsonc
{"type":"hello","protocol":1}                                   // a command only
{"type":"begin","game":"r1g1","seat":"p2","deck":["Sol Ring", …], "players":[{"id":"p1","name":"Player 1","commanders":["Kinnan, Bonder Prodigy"]}, …]}
{"type":"ask","id":17,"game":"r1g1","seat":"p2",
 "question":{"kind":"act","text":"You have priority. What do you do?","options":["Pass priority …","Sol Ring [o104]: Cast", …],"min":1,"max":1},
 "table":"Turn 3, Player 2 (you)'s turn, Main 1. …",            // the whole table as this seat sees it
 "news":["Player 1 casts Rhystic Study.", …],                    // since this seat was last asked
 "cards":{"Rhystic Study":"Rhystic Study {2}{U} — Enchantment. Whenever an opponent casts a spell, …"}}   // each card once a game, when it is first seen
{"type":"end","game":"r1g1","seat":"p2","result":{"won":false,"life":0,"lostOnTurn":9, …}}
```

The answer to an `ask`: `{"id":17,"picks":[1]}` — the numbers of the options picked, from 0, no fewer than `min` and no more
than `max`. With `"ordered":true` the order counts (the first on top); with `"repeat":true` an option may be picked twice.
With `"number":true` there are no options: answer with one number from `min` to `max` (what X is).

One decision can take several questions: cast what, then with which mode, aimed at what, paid with what. Mana is tapped for
you as a spell is cast; tapping something yourself first is among the options when you want it otherwise.

## What a player may count on

- Everything offered can be done, as far as one question can tell. A few things depend on several answers together (which
  creatures attack at once); if the rules refuse the whole, the decision is asked again from its first question, with
  `problem` saying why. After three tries it is made for you: a pass, or the least that is allowed. The results count both.
- You aren't asked where you could only pass or make mana (`--ask-always` changes that), and you can pass for the rest of a
  turn, or until your own next turn, in one answer: you are asked again if something is aimed at you or yours.
- When you have gone round the same loop twice you are offered to do it again any number of times. The engine plays every
  round of it, so a loop that doesn't work wins nothing. A player who could have answered it is asked first.
- Nothing hidden is in a message: not the order of your library, not another hand, not what a face-down card is. Object ids
  (`[o104]`) say nothing either.
- The same seed, decks and answers give the same game.

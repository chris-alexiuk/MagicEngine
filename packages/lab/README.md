# The lab: how likely is that, and which cards make it so

Counts what a deck can do in its first turns: how often it has one card at work by a given turn, from every size of hand,
through how much disruption, against which table — and what each card adds to that. The first study is Sam Black's Rograkh /
Silas list with Griselbrand (`studies/polyrog.json`).

A new deck is a new study file: commanders, list, the card it is all about (`star`), by which turn, other plans (`backups`),
cards a swap may bring in (`candidates`). Nothing in the code names a card, but for a dozen whose early use isn't in their words
alone (`SITUATIONAL` in `src/sheets.ts`).

## How it is put together

| Step | Where | What it does |
| --- | --- | --- |
| Sheets | `src/sheets.ts` | What a card is for in the first turns, read from its compiled rules text: mana, tutor, enabler, protection … Tags are for people; the solver never looks at them. |
| Judge | `src/judge.ts`, `survey.ts` | Asks the engine: which of the field's cards stop which key spell, which protection beats which answer, what an unread spell does to the star. Kept in `studies/NAME.survey.json`. |
| Solver | `solver/solver.c` | Expectimax over the first turns of a hand: the player's choices are searched, the library's are averaged, nobody peeks. C, for the long runs and as WebAssembly. |
| Pods | `src/pods.ts` | Opponents dealt from real lists (`packages/sim/decks/cedh-2026.json`), with the turns their seat has given them: what they could answer with, and how they'd pay. |
| Referee | `src/referee.ts` | Plays the solver's lines again in the engine, card by card, each protection against an answer it is meant to beat. |
| Runs | `src/run.ts`, `setup.ts` | The questions of a study, resumable, the same hands for every list so that swaps are compared fairly. |

## What counts

- **At work**: the star on the battlefield, or something of yours that can do what it does, by the end of that turn of yours.
- **A layer of protection**: a separate card, still castable with what is left while the key spell is on the stack, that beats at
  least half of the answers the field has to it. A Daze used for mana is no protection.
- **No peeking**: a line may not know what will be drawn. A value is the average over draws of the best play.
- Cards that nothing in the model has a use for early do nothing here but be there.

## Running it

```
pnpm --filter @mtg/lab build          # the solver, with the machine's C compiler
pnpm --filter @mtg/lab test           # sheets, judge, solver, and lines replayed by the engine
```

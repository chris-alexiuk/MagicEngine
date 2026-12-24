# The lab: how likely is that, and which cards make it so

Counts what a deck can do in its first turns: how often it has one card at work by a given turn, from every size of hand,
through how much disruption, against which table — and what each card adds to that. The first study is Sam Black's Rograkh /
Silas list with Griselbrand (`studies/polyrog.json`).

A new deck is a new study file: commanders, list, the card it is all about (`star`), by which turn, other plans (`backups`),
cards a swap may bring in (`candidates`). The star is a creature to be put onto the battlefield, or a spell to resolve; the second
study is Ad Nauseam in a tournament list of the same commanders (`studies/rogsi-ad-nauseam.json`). The
counting names no card, but for a dozen whose early use isn't in their words alone (`SITUATIONAL` in `src/sheets.ts`); the
report knows a few more by name, to say things about them.

## How it is put together

| Step | Where | What it does |
| --- | --- | --- |
| Sheets | `src/sheets.ts` | What a card is for in the first turns, read from its compiled rules text: mana, tutor, enabler, protection … Tags are for people; the solver never looks at them. |
| Judge | `src/judge.ts`, `survey.ts` | Asks the engine: which of the field's cards stop which key spell, which protection beats which answer, what an unread spell does to the star. Kept in `studies/NAME.survey.json`. |
| Solver | `solver/solver.c` | Expectimax over the first turns of a hand: the player's choices are searched, the library's are averaged, nobody peeks. C, for the long runs and as WebAssembly. |
| Pods | `src/pods.ts` | Opponents dealt from real lists (`packages/sim/decks/cedh-2026.json`), with the turns their seat has given them: what they could answer with, and how they'd pay. |
| Referee | `src/referee.ts` | Plays the solver's lines again in the engine, card by card, each protection against an answer it is meant to beat. |
| Runs | `src/run.ts`, `setup.ts`, `suite.ts` | The questions of a study, resumable, the same hands for every list so that swaps are compared fairly. |
| Report | `src/analysis.ts`, `families.ts`, `report.ts` | Mulligans played as well as can be, each card's fair share, points, pairs, the lines sorted into a tree. |
| Page | `src/page.ts`, `page/page.html` | All of it on one page, with the solver along to try hands. |

## What counts

- **At work**: the star on the battlefield, or something of yours that can do what it does, by the end of that turn of yours.
- **A layer of protection**: a separate card, still castable with what is left while the key spell is on the stack, that beats at
  least half of the answers the field has to it. A Daze used for mana is no protection.
- **No peeking**: a line may not know what will be drawn. A value is the average over draws of the best play.
- **Mulligans**: the first one free, then six, five, four (CR 103.5, 103.5c). A hand goes back if the next one is worth more. What
  a hand is worth is judged on eight first draws, and a judgement on some draws is kind to the hands those draws suit; how much
  is measured by judging on half of them and counting on the other half, and taken off (`policyFair`).
- Cards that nothing in the model has a use for early do nothing here but be there.

## What a card is worth

One number can't say it, so there are four, all in percentage points of the chance (`src/run.ts`, `analysis.ts`):

- **In hand**: the card in the opening seven against a blank, the other six the same. How strong it is when you have it.
- **Slot**: what the list loses with a blank in its place, drawn or not. How much the deck would miss it; this is what swaps go by.
- **Share**: its Shapley value: averaged over every order in which a hand's seven cards could be handed out, what it adds. The
  shares of the whole list add up to the chance of an average seven, so nothing is counted twice.
- **Points**: the first of these, one point per three (per one where even the best cards add little). For counting a hand at the
  table; the report says how many points to keep, and how much of the best mulligans' odds that rule of thumb gets. It isn't all
  (30 of 37% in the first study), but little more is to be had from which cards there are: weights fitted to every card, every
  pair of kinds and every card beside every kind get one or two percentage points more. The rest is in the lines.

A pair's *synergy* is what two cards in one hand are worth beyond what each adds by itself.

## Running it

Needs a C compiler; the page also needs clang with wasm-ld. `CARDS` is a built card pool (`pnpm cards:build`).

```
pnpm lab prepare polyrog --cards CARDS      # the engine's answers about the study's cards, once per study or engine change
pnpm lab run polyrog --cards CARDS --scale 0.05     # a first look, a few minutes; without --scale some hours on two cores
pnpm lab run polyrog --cards CARDS swaps    # one job (they are listed in src/suite.ts); what is done already is left alone
pnpm lab page polyrog --cards CARDS --to page.html
pnpm lab hand polyrog --cards CARDS "Dark Ritual; Mox Amber; Transmogrify; Badlands"
pnpm --filter @mtg/lab test                 # sheets, judge, solver, and lines replayed by the engine
```

## A new deck

1. `studies/NAME.json`: `commanders`, `main` (99 cards, or 98 with two commanders), `star`, `turns`. Optional: `backups`,
   `candidates`, `keep` (never cut), `not` (never brought in), and the words for the page.
2. `pnpm lab prepare NAME`. It ends with what every card was read as, and which it has no use for early. Look that over: where it
   is wrong, the reader needs a line for that wording (`src/sheets.ts`), or the solver a new kind of move.
3. A run with `--scale 0.05`, then the referee's list of lines that didn't go through. Each is a mistake in a sheet or in the
   solver. Only then the long runs.

## What it can't do yet

- Decks of four or five colours (`NCOL` in `solver/solver.c`), a commander as the star, two cards together as the goal.
- Opponents answer the key spell, not what leads up to it, and don't win first.
- Some cards aren't read, though they'd do something early: Demonic Consultation, Intuition, Birgi, High Tide and Bubbling Muck.

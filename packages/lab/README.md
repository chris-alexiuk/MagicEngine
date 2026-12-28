# The lab: how likely is that, and which cards make it so

Counts what a deck can do in its first turns: how often it has a win by a given turn, from every size of hand, through how much
disruption, against which table — and what each card adds to that. The first study is Sam Black's Rograkh / Silas list with
Griselbrand (`studies/polyrog.json`).

A new deck is a new study file: commanders, list, the card it is all about (`star`), by which turn, other plans (`backups`), which
of those are as good as a win (`wins`), which one is for a longer game (`slow`), cards a swap may bring in (`candidates`). The star is a creature to be put onto the battlefield, or a spell to resolve; the second
study is Ad Nauseam in a tournament list of the same commanders (`studies/rogsi-ad-nauseam.json`). The
counting names no card, but for a dozen whose early use isn't in their words alone (`SITUATIONAL` in `src/sheets.ts`); the
report knows a few more by name, to say things about them.

## How it is put together

| Step | Where | What it does |
| --- | --- | --- |
| Sheets | `src/sheets.ts` | What a card is for in the first turns, read from its compiled rules text: mana, tutor, enabler, protection … Tags are for people; the solver never looks at them. |
| Judge | `src/judge.ts`, `survey.ts` | Asks the engine: which of the field's cards stop which key spell, which protection beats which answer, what an unread spell does to the star. Kept in `studies/NAME.survey.json`. |
| Solver | `solver/solver.c` | Expectimax over the first turns of a hand: the player's choices are searched, the library's are averaged, nobody peeks. C, for the long runs and as WebAssembly. |
| Pods | `src/pods.ts` | Opponents dealt from real lists (`packages/sim/decks/cedh-2026.json`), with the turns their seat has given them: what they could answer with, how they'd pay, and how many spells they cast into a Rhystic Study. |
| Rivals | `src/rivals.ts` | Opponents who go for it too: what their decks win with (`studies/cedh-2026.plays.json`), when they can, what they hold to protect it, and what of it gets past the other two. |
| Race | `src/race.ts` | Whole lists, mulliganed and played on against those: how often each wins first, and what one card does for that. |
| Referee | `src/referee.ts` | Plays the solver's lines again in the engine, card by card, each protection against an answer it is meant to beat: lines of two turns, and longer games up to the first attempt. |
| Runs | `src/run.ts`, `setup.ts`, `suite.ts` | The questions of a study, resumable, the same hands for every list so that swaps are compared fairly. |
| Report | `src/analysis.ts`, `scores.ts`, `strength.ts`, `families.ts`, `report.ts` | Mulligans played as well as can be, three scores for each card, hands sorted into wins, keeps and mulligans, pairs, the lines sorted into a tree. |
| Page | `src/page.ts`, `page/page.html` | All of it on one page, with the solver along to try hands. |

## What counts

- **A win**: the star at work — on the battlefield, or something of yours that can do what it does — or a plan resolved that is as
  good (`wins`: Necropotence, Ad Nauseam), by the end of that turn of yours. How the game is closed from there isn't counted; the
  cards that close it are never cut (`keep`).
- **A layer of protection**: a separate card, still castable with what is left while the key spell is on the stack, that beats at
  least half of the answers the field has to it. A Daze used for mana is no protection.
- **No peeking**: a line may not know what will be drawn. A value is the average over draws of the best play.
- **Mulligans**: the first one free, then six, five, four (CR 103.5, 103.5c). A hand goes back if the next one is worth more. What
  a hand is worth is judged on eight first draws, and a judgement on some draws is kind to the hands those draws suit; how much
  is measured by judging on half of them and counting on the other half, and taken off (`policyFair`).
- Cards that nothing in the model has a use for early do nothing here but be there.

## What a hand is

- **A win**: a protected win by turn two is likelier than not.
- **Good enough to keep**: it isn't, but the hand is stronger than what the next one would come to.
- **A mulligan**: everything else.

A hand's **strength** is how often it has won by turn six at a table of three decks from the field, a win counting for less the later
it comes: a round after turn two is taken to go by without anyone else winning three times in four. What the others do to win isn't
in it, so the page shows the same for one time in two and for nine in ten, table by table; and how fast a table of three such decks
would be, from how often this one wins at a table of its own kind (`pace` in `src/strength.ts`).

The longer game (`playOn` in `solver.c`) plays a hand on with the library as it lies, each turn for the best chance by the end of the
next one, against what the table can answer with by then. Rhystic Study and Mystic Remora draw what the pod casts into them; it pays
with mana it has to spare. If a win is stopped, the game goes on without the key spell and what was cast for it. That takes too long
to do for any hand on the page, so `src/strength.ts` tells a hand's strength from what it can do by turn two and from what its cards
bring besides, fitted to the thousands that were played on.

## When the others go for it too

The odds and the strength of a hand ask how fast the deck is; a card that stops *others* does nothing there. The job `race` counts it.
Three opponents from real lists play their turns (`src/rivals.ts`): lands, mana, their commander, a tutor for what is missing. As
soon as one has the cards and the mana for a play of its deck, it goes off, with whatever it holds to protect it. The two others
answer with what they have. What gets past them has to be stopped with what I still hold (`raid` in `solver.c`), each card paid for as
it can be on somebody else's turn — Force of Negation for a blue card, Mindbreak Trap for nothing once they have cast three spells,
Mental Misstep on a one-mana ritual, tutor or guard that the attempt rests on — or the game is over. If I stop it, those cards are
gone and the game goes on. Opponents use a Mental Misstep on my one-mana spells as well (half of the time that somebody holds one).

- `studies/cedh-2026.plays.json` says what each deck of the field wins with, two dozen plays in all. It is written by
  hand; the slower decks have many more ways than are listed. What stops each key spell, and which guard beats that, is the engine's
  answer (`studies/cedh-2026.survey.json`, made by `survey()`).
- How to see that the others are neither too slow nor too fast: in the mirror, a deck should win about as often as each of the
  three copies of it that this makes play. Sam Black's list wins 23% of those games, the three others 21% each.
- Some wins have to wait: a Necropotence only brings cards, at the end step (`after` in the study, `later` in the plays of the
  field). With Borne Upon a Wind or Final Fortune among them, and mana left over, the game is won there. If not, the turn is over:
  seven cards are kept (five with Necrodominance), three of them to win with, one more to get rid of a Necrodominance, the others
  answers, as many as there are. What the others try in the round after has to be stopped with those, and the next turn's attempt
  has to get past what they have by then (`followed` in `pods.ts`: the same table, sat once to my turn and once for a turn more).
  Opponents' own work the same way: one that isn't stopped brings one more attempt, on their next turn. How the game is won with
  the cards isn't looked at; a win that fails there isn't tried again. What such a card comes to on average (`waits()` in `race.ts`)
  is what the solver and the choice of hands go by.
- A race says which list wins more often, not how often a player would win: a win is the star or a plan as good as it, as
  everywhere here; deals, politics and attacks aren't in it.
- A study names the lists to be raced (`race` in `studies/NAME.json`).
- `pnpm lab swap NAME --cards … --out DIR "Firestorm > Ad Nauseam; Deadly Rollick > Necrodominance"` is a first look at a swap: three
  minutes on two cores, ten more the first time (the opponents that were dealt are kept in `DIR`, some 300 MB). Each hand plays at one
  table instead of all six, and is chosen by a lighter search. The same hands at more tables say little more: the error is a quarter
  larger, for a sixth of the games.

## What a card is worth

A card has four jobs, each measured in percentage points against a card that does nothing: a win by turn two that nobody answers,
the same through answers, a win by turn six at a real table, the slow plan with protection by turn two. The best card of the list
at a job is a 10 there (`src/scores.ts`).

- **Power**: the job it does best.
- **Flexibility**: the average over all four.
- **Opener**: what it adds to the strength of an opening seven. The openers of a hand can be added up; the report says how many to
  keep, and how far that rule of thumb gets.

Beside the scores stands what the list loses if a card is **cut** for one that does nothing (the `slots` run): what it does in an
opening hand, as often as it is there, and what it does as a card to be drawn or looked for. That is the number to go by for a swap
of one's own; the packages the report proposes are counted whole.

A pair's *synergy* is what two cards in one hand are worth beyond what each adds by itself.

## How it is kept right

- **Every line it tells is a line**: the referee plays them in the engine (`referee`).
- **It is neither too hopeful nor too glum**: with few samples of what may come, a line can look good for suiting just those, and the
  best one can be missed. Odds that are told as they are (`LEVEL` in `src/study.ts`) are therefore counted twice: by the samples the
  choices were made on, a little too high, and by others, a little too low; the middle is what is told. How far off that is shows
  when the same hands are counted with many times the samples (`sure`) and when they are dealt out and played, one card after the
  other (`dealt`). Where one count is set against another (what a card adds, what a swap brings) the first of the two will do.
- **Nothing is known before its time**: a card looked for on turn one has to be named before the next draw. To see that a kind of
  step holds to that, deal what comes next many times over and compare: on average it must be worth what was expected of it.
- **It misses little**: the referee can't show that. Switch one shortcut of `solver.c` off in a copy, count the same few hundred
  hands with both, and look at the hands that do better without it. A shortcut may cost time, never a line that a player would find.
  A tutor for a tutor (with Lion's Eye Diamond cracked in response), a Mox held back for the card to put under it, and Gitaxian
  Probe kept as the blue card for Force of Will were all found that way. What a card can do that its sheet doesn't say is not: for
  that, go through the list (`how` of each sheet) with someone who plays it.

`LAB_PARTS=DIR` keeps the parts of a long run as they are done, so that one that was cut short can be taken up again.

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

1. `studies/NAME.json`: `commanders`, `main` (99 cards, or 98 with two commanders), `star`, `turns`. Optional: `backups`, `wins`,
   `slow`, `candidates`, `keep` (never cut), `not` (never brought in), and the words for the page.
2. `pnpm lab prepare NAME`. It ends with what every card was read as, and which it has no use for early. Look that over: where it
   is wrong, the reader needs a line for that wording (`src/sheets.ts`), or the solver a new kind of move.
3. A run with `--scale 0.05`, then the referee's list of lines that didn't go through (`referee-0.json`, `lost`). Each is a mistake
   in a sheet, in the solver, or a way to pay that the referee didn't think of; which one takes a look at the line. Only then the
   long runs. The second study needed this: a spell as the star was given up on too early, a land that enters tapped was fetched
   and tapped at once, and Simian Spirit Guide lay in the graveyard.

## What it can't do yet

- Decks of four or five colours (`NCOL` in `solver/solver.c`), a commander as the star, two cards together as the goal.
- In the odds, opponents answer the key spell, not what leads up to it, and don't win first (the race is for that).
- In the race, opponents who hold an answer don't choose what to spend it on, and what they spend on each other isn't missing when it is my turn.
- In the odds, a Necropotence is a win as it resolves; only the race plays out what comes after it.
- After turn two only samples: the search is too big to look three turns ahead at once.
- Some cards aren't read, though they'd do something early: Demonic Consultation, Intuition, Birgi, High Tide and Bubbling Muck.

# Growing card coverage: the slice loop

Coverage grows one "slice" at a time: a handful of cards, the grammar and engine support they need,
tests, and a fuzz run. These scripts are that loop.

**You need a compiled card pool** (`cards.json.gz`). The `Reference data` workflow publishes the
current one to the `reports` branch after every engine or compiler change:

```
git fetch origin reports && git show FETCH_HEAD:cards.json.gz > /tmp/pool.json.gz
```

## One slice

1. **Pick cards.** `tools/dev/pool.py nonfull POOL 1 3000` lists the most-played cards that aren't
   fully automatic, with the lines the compiler couldn't read. `pool.py templates POOL` shows the
   most common unread openings; `pool.py grep POOL 'regex'` finds every card with a wording.
2. **See what the compiler makes of the text.** `tools/dev/probe.sh --card POOL "Card Name"`, or
   `probe.sh "Creature — Elf" "Some rules text."` for a line you're working on.
3. **Teach it.** Grammar in `packages/compiler/src/grammar`, node types in `packages/schema`,
   behaviour in `crates/engine/src` (then `pnpm core`, which builds it for the tests). A node the engine has no handler for fails the tests.
4. **Test with the real text.** `packages/engine/test/helpers.ts` compiles cards from Oracle text
   (`makeCard`), so a test plays the card as written.
5. **Reparse the pool and compare.**
   ```
   (cd packages/compiler && npx tsx scripts/reparse.ts POOL --save /tmp/new.json.gz)
   tools/dev/pool.py gained POOL /tmp/new.json.gz     # what became full — and what stopped being
   tools/dev/pool.py astdiff POOL /tmp/new.json.gz    # full cards whose reading changed: check each
   tools/dev/pool.py lines POOL /tmp/new.json.gz "Card A" "Card B"   # how the new lines were read
   python3 tools/dev/shapes.py /tmp/new.json.gz       # values of an unusual shape for their parameter
   python3 tools/dev/missing.py /tmp/new.json.gz      # nodes without a part nearly all of their kind have
   python3 tools/dev/engine-words.py /tmp/new.json.gz # words the rules engine names nowhere (it would let everything through)
   python3 tools/dev/fresh-words.py /tmp/old.json.gz /tmp/new.json.gz # words no older card has at that place
   ```
   Every card in `gained` that you didn't write a test for needs its new lines read by eye. A card
   whose text the engine would play wrongly must stay unread — grading is honest. (A reparse keeps what
   the sandbox found on a card, so the two pools compare like for like; the next sandbox run starts fresh.)
6. **Play the cards.** The sandbox plays every card once on a standard board, the ways the engine offers, and
   says what changed since the pool you started from:
   ```
   git show FETCH_HEAD:checks.json.gz > /tmp/checks.json.gz      # the last run's results (reports branch)
   (cd packages/checks && npx tsx src/cards.ts /tmp/new.json.gz \
      --out /tmp/new-checks.json.gz --baseline /tmp/checks.json.gz --report /tmp/changes.md)
   ```
   Half a minute for the whole pool on two cores. `--top 3000` or `--card "Name" --trace` for less.
   Read `/tmp/changes.md`: **played differently** should be the cards you meant to change and no others; **a
   certain problem that is new** is a bug; **no longer fully automatic** needs a `Regrades: N` line in the commit
   message, or CI fails. A card you made full should show its runs doing what its text says
   (`--card "Name"` prints what each run changed). After the push, read `status.txt` and `changes.md` on the
   `reports` branch: a failed check is an alarm raised once — the next run compares with what that one published.
7. **Random games.** `pool.py focus POOL /tmp/new.json.gz /tmp/focus.txt` then
   `tools/dev/fuzz-all.sh /tmp/new.json.gz SEED /tmp/focus.txt` — the pool you just reparsed. Three runs: two-player games, four-player Commander games, and three-player Commander
   games with decks built from the focus cards. Zero crashes, refused moves, invariants (a state
   that is structurally broken, or that breaks a rule stated in `crates/engine/src/rule_checks.rs`) and
   unlisted moves (something the engine accepts that it didn't list); the script exits non-zero
   otherwise. A failure says which game and step it was in: `games.ts POOL --seed S --game N --at STEP` goes back there, and
   `--dump FILE` writes the state and the action. An unlisted move is either a legal move
   no table offers (fix the list's enumeration or its default choice) or an illegal one the engine
   takes (fix the reading); `--probe 4` looks in every fourth state instead of every fortieth when
   you want to sweep for them. CI's own games print unlisted moves in `fuzz.log` on the `reports`
   branch without failing — they turn up old gaps by chance: read that log after a push and fix
   what it lists in the next change.
8. `pnpm typecheck && pnpm test && pnpm rules:trace` (not `pnpm -s typecheck`: `-s` hides the
   compiler's errors — go by the exit code), add a line to `docs/ARCHITECTURE.md`, commit.

**A replacement effect is a rule in the table for what it replaces**, never a line in the function that does
the thing: a function that finds the effects of its sort applying to the happening as it stands and returns what
each makes of it. Which of several goes first is not the rule's business (`instead.rs`: the affected player is
asked, or the order best for them is taken).

| What is about to happen | Rules | Done by |
|---|---|---|
| a card changes zones | `move_rules` in `moves.rs` | `move_object`, `move_together` |
| a player draws | `draw_rules` in `moves.rs` | `draw_card` |
| a permanent enters | `own_rules` in `moves.rs` | `onEnterBattlefield` |
| damage is dealt | `damage_rules` in `damage.rs`; which damage an ability is about: `DamageFilter`, read by `fits_damage` | `deal_damage` |
| a permanent is destroyed | `destroy_rules` in `permanents.rs` | `destroy`, `destroy_together` |
| tokens are created | `token_rules` in `permanents.rs` | `create_tokens`, `create_token_copies` |
| life is gained or lost | `quantities.rs` | `gain_life`, `life_loss` |
| an amount of counters, cards milled, copies | a `replace_quantity` static with its `op` | `replace_quantity` |

What goes with a replacement — a counter, life, a token, "put that many counters" — is an `also` on the result,
run once the happening is settled; a rule changes nothing itself. An effect its player may leave unapplied has
`may` (the question, and what leaving it is called). An effect that moves, sacrifices or destroys several
permanents does it through `move_together`, `sacrifice_together` or `destroy_together`, never in a loop of single
moves. Test a new rule alone and with another effect on the same thing (`test/instead.test.ts`).

**A rule about when or how something may be cast or activated goes in the reading** (`cast_way`,
`cast_cost`, `activation_way`, `mana_ability_way`…), never in `legal.rs`: the list only enumerates what a
player could try and asks the reading.

**A keyword something is to have is built by `parseKeywordList(text, b, 'granted' | 'printed')`** (grammar) or
`keywordsOf` (a keyword line), never as a bare `{ id }`: a keyword the engine knows only by its CR definition
does nothing without that definition's abilities. Keywords that are only named — lost, banned, filtered by —
are `keywordIds`.

A new parameter on a node (`reparse` says "parameters outside NODE_FIELDS") has to be declared in
`packages/schema/src/node-fields.ts`. Before declaring one that a single card uses, ask whether a filter, an
amount or a condition already says it: those work for every kind of node at once. The build holds to that: a
parameter that only one card in the pool uses fails the contract step (`reparse`) unless it is one of the ones
there already were — `ONE_CARD_PARAMETERS` in the same file, a list that only gets shorter (a test pins its
length). Fold one away and take it off the list.

The shared parts to reach for first, and the one function that reads each:

| It says | Part | Read by |
|---|---|---|
| which objects | `ObjectFilter` (`filter`, `subject`) | `matches_filter` |
| how many | `Amount` (`amount`) | `amount_of` |
| when it applies | `ConditionNode`: `condition` on a static ability, `while` on a trigger ("during an opponent's turn") | `eval_condition`, `static_condition_holds` |
| which damage | `DamageFilter` (`damage`) | `fits_damage` |
| what a spell targets | `TargetsFilter` (`targets`) | `fits_targets` |
| what else a replacement or prevention effect does | `then`, a list of effects that ask nothing | `run_through` |
| the abilities of a keyword ("cycling abilities") | `keyword` | `ability_of_keyword` |
| where a card goes, with what counters | `to`, `position`, `counters`, as on `move` | the mover |

One name for one idea: "for the first time each turn" is `firstEachTurn`, "one or more" is `batch`, combat or noncombat
damage is `combat: true` / `combat: false`.

## When a set drops

`tools/dev/pool.py set <cards.json.gz> <code>[,<code>…] [<older pool>]` is the set's intake: how many of its cards read
in full with nobody having looked at them, and what blocks the rest — keyword lines the grammar doesn't know, words it
has never read (a new mechanic), phrases that recur in the unread lines, and lines made only of words it knows. With an
older pool it looks only at the cards that weren't in it (a set being previewed). Work a cause, not a card: a set's own
mechanic usually blocks a tenth to a third of its unread cards on its own. For the sentence a line stops at, the
diagnostics in `packages/compiler/scripts` (`culprit-diag`, `fragments`, `trigger-diag`, `quotes-diag`).

## The grammar's instruments

Two instruments say how the grammar itself is doing, beyond the cards it reads. Both are in `packages/compiler`, and
both are held to `packages/compiler/instruments.json`:

- `tsx scripts/patterns.ts <pool>`: for every pattern in the grammar, the number of cards it ever matches. A pattern
  for one card is that card's text spelled out; the count is the grammar's debt, and a ratchet: it may fall and may
  not rise.
- `tsx scripts/mutate.ts <pool>`: takes lines the grammar reads, changes one thing that shouldn't matter (a number, a
  color, a type, how long an effect lasts) and counts how many still read. No kind of change may read more than 1.5
  points worse than on record.

After a change to the grammar's patterns, `pnpm grammar:update` writes the file again; commit it with the change. It
wants the full card pool in `apps/web/public` (`pnpm cards:build`, or `cards.json.gz` from the `reports` branch) and
takes two minutes. It refuses a higher count of one-card patterns and lists the new ones: fold them into a reader other
cards use. Taking the debt on knowingly is `tsx scripts/patterns.ts <pool> --update --allow-more`
(`mutate.ts … --update --allow-worse` for a score); the file's diff then shows it.

CI holds both: the test workflow fails if the patterns aren't the ones the file was written for (`pnpm grammar:check`,
no pool needed), and the data workflow runs the wording test against the file's scores (`pnpm grammar:wording`).

## Checking the grades

A card is fully automatic when every line was read **and** the sandbox found no certain problem playing it
(`crates/engine/src/checks/sandbox.rs`; after each change the data workflow plays every card and corrects the grades,
`CardDef.issues`). The sandbox sees what is grossly wrong — a crash, an action offered and
refused, a card that can't be cast, a spell that does nothing — and, through its fingerprints, any change in
how a card plays. It does not see a card that does something plausible and wrong; that still takes reading:

`pool.py sample POOL 60 SEED [LO HI]` draws random full cards (optionally by rank) with their
compiled abilities, for a reviewer to compare against the Oracle text and test the doubtful ones.
The November 2026 audit did this for 120 cards and found 8 played wrongly; its cases are
`packages/engine/test/audit-a.test.ts` and `audit-b.test.ts`. A card found wrong is fixed or its
line goes back to unread — never left full.

Some scripts read and compare without a reviewer (what they do: `docs/ARCHITECTURE.md`, "Checks"). Run them after a change
to how something common works — triggers, zone changes, last-known information, pronouns — on a pool compiled by this checkout:

```
cd packages/checks
npx tsx src/second-reader.ts /tmp/new.json.gz           # half a minute: spells, abilities, static bonuses
npx tsx src/second-reader.ts /tmp/new.json.gz --tour    # some minutes: what triggers, how often, and what it does
npx tsx src/in-response.ts /tmp/new.json.gz             # some minutes: every ability with its source gone
npx tsx src/reworded.ts /tmp/new.json.gz                # two minutes: a word changed in the text, or in the compiled card (CR 612)
```

What they print is a card to read, not a bug. A disagreement read and found right goes on record with `--accept`
(`second-reader.known.txt`, `reworded.known.txt`); `--card "Name"` looks at one card, `--text REGEX` at the cards that say something. With `--tour`, `--never`
lists the abilities no stop set off and `--silent` those that triggered and changed nothing; `in-response.ts --token` makes the
source a token, so that nothing of it is left to ask.

A third opinion, for what a card says rather than how it plays: [`compare/`](compare/README.md) holds the compiled pool against
Forge's hand-written card scripts, read from a clone outside this repository. Worth a run on each new set.

# The hosted copy

`tools/dev/hosted-build.sh OUT DB_DIR ART_DIR` builds the app as the hosted copy is laid out (relative paths; the card
data and the art packs under a file type the host serves). The card data is the `reports` branch, the art the `art`
branch. Default printings change as sets come out: when popular cards start showing as drawn stand-ins there, bump
`build` in `tools/art/request.json`, wait for the **Card art bundle** workflow, and build again. Check it under the
host's security policy with `node tools/dev/serve-hosted.cjs OUT`.

## Opening the app in a browser

Tests run the app's parts in Node. Whether Chrome takes the engine, and whether the buttons are on the screen, only a browser
says. CI does this on every push, and it takes half a minute here:

```
pnpm cards:some POOL ../../apps/web/public ../sim/decks/starters.json   # the cards of the ready-made decks
pnpm --filter @mtg/web build
node tools/dev/open-app.mjs apps/web/dist --shots /tmp/shots
```

It plays nine turns against the computer with the mouse, at a desktop's size and a phone's, and fails on any error the page
reports, on a button that is off the screen or under something, and when nothing happens any more.

# MagicEngine

A browser-based Magic: The Gathering rules engine for 2–4 player games, Commander first. Cards are compiled from Scryfall data without hand-scripting; anything the engine can't run yet is still playable by resolving it manually.

Status: playable, on one screen and online. The engine runs whole Commander games for one to four players (turns, priority, the stack, mana, casting, combat, the layer system, state-based actions, triggers and choices), and about 80% of the 33,000 cards it knows are fully automatic; the rest are playable with some lines resolved by hand. Players on separate devices share a table through [a game server](apps/server/README.md), and [a simulator](packages/sim/README.md) has programs play: agents against each other with tournament decks, and one deck by itself, looking for its fastest win. [A lab](packages/lab/README.md) counts what a deck does in its first turns: how often it has a given card at work by a given turn, through how much disruption, and what each card adds to that. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and the [rules trace](docs/rules/TRACE.md).

## Quick start

Requires Node 22+, pnpm 10 and [Rust](https://rustup.rs) 1.88+ (the rules engine is written in it).

```sh
pnpm install
rustup target add wasm32-unknown-unknown && pnpm core:wasm   # the rules engine for the browser
pnpm core                                                    # … and for Node: tests, the simulator, the server
pnpm cards:fixture   # ~30-card sample DB, works offline
# or
pnpm cards:build     # downloads Scryfall's Oracle Cards file (~150 MB) and compiles every card
pnpm dev             # http://localhost:5173
```

`pnpm cards:build` also writes `apps/web/public/coverage.md`: which cards the engine fully understands, and the most common rules-text templates it doesn't yet.

## Try it

```sh
git clone https://github.com/chris-alexiuk/magicengine.git
cd magicengine
pnpm install
rustup target add wasm32-unknown-unknown && pnpm core:wasm
pnpm cards:build     # downloads Scryfall's Oracle Cards file and compiles the full card DB (a few minutes)
pnpm dev             # then open http://localhost:5173
```

- **Cards**: search every card and see which rules lines the engine runs and which you resolve by hand.
- **Decks**: build a Commander deck (search with type, colour, mana value and engine-coverage filters; add cards; choose a commander or a partner/Background pair), or **Import** a list pasted from Moxfield, Archidekt, MTGO, Arena or plain text. Unmatched lines are listed, never dropped; a card may be named by any name it is printed under ("Seymour Guado" is Kinnan, Bonder Prodigy), and the deck keeps that printing's art. The deck shows as columns of overlapping cards by type (or a list), with its commander, mana curve, coloured mana symbols, count, colour-identity and singleton problems, and how many cards are automatic, partial or manual. Moxfield/Archidekt links are tried straight from the browser, which those sites usually block; the dialog then says how to copy the list as text. **Export** gives the list back as text. **Playtest** starts a solo game with the deck.
- **Play**, in several ways: **against the computer** (one to three opponents that curve out, attack, block and use removal, but know no combos; five decks come with the app, so it can be played without one of your own), a **solo playtest** against a practice dummy that never acts (with undo), **open hands** (you play every seat, every hand face up), or **pass the device** (2–4 players, each sees only their own hand). Only actions the engine lists as legal are lit: click a card with one thing to do and it's done (a land is played, a spell is cast with mana tapped for you); with several, a small menu opens at the card — a permanent with more than one activated ability always opens it, listing every ability, with the ones that can't be used right now greyed out and why; drag a card from your hand to play it; right-click for every option and a large view. Targets, attackers (or **Attack with all**; click a player's life total to choose who) and blockers (a creature, then the attacker) are chosen on the table, with arrows. So is what pays a cost: the creature a spell or ability sacrifices, the cards it discards or exiles, the creatures that crew a Vehicle or convoke a spell — you are asked, and nothing is sacrificed or discarded that you didn't click. A turn never goes by on its own: the game waits for you at your main phases whether or not there is anything you could do there, at combat choices, and for anything you could answer; in a solo playtest it also waits as the dummy's turn begins and at its end step. Everywhere else priority passes for you; **Stops** changes where. It also passes once you cast a spell or activate an ability, so that it resolves — to respond to your own spell instead, hold priority: the **Hold priority** switch beside the pass button (H), the **Hold priority after this** box while you choose that spell's targets, or Shift+click the card. The steps of the turn are buttons: click a later one to pass until then (right-click sets a stop there), or use **To end step** and **End turn**. Keys: Space or Enter for the main button, F2 pass, F4 to the end step, F6 end the turn, H hold priority, Z undo, Esc cancel. Cards the engine can't run pause on the stack so you can resolve them by hand. The game is saved in the browser and can be resumed.

Card images come from Scryfall's CDN on demand and are cached by a service worker (images of cards in saved decks are pinned). A host that blocks the CDN can ship the most-played cards' images with the app (`tools/art`). Without either (offline, or a card that isn't in the bundle) a card is drawn as a proxy: its frame colour, name, mana cost and type, the rules text where there's room, and a compact face on the battlefield. Mana symbols are drawn with the [Mana font](https://mana.andrewgioia.com) (SIL OFL 1.1), bundled with the app. `pnpm cards:fixture` builds a 30-card sample DB offline, too small for a Commander deck.

## Layout

| Path | What it is |
|---|---|
| `packages/schema` | Compiled card format and ability AST, shared by everything |
| `packages/compiler` | Scryfall JSON → compiled card DB + coverage report |
| `packages/rules` | Comprehensive Rules parser and the rule-citation trace |
| `crates/engine` | Rules engine, in Rust; `crates/node` and `crates/wasm` are how Node and a browser load it |
| `packages/engine` | The rules engine as TypeScript calls it, and its tests |
| `packages/checks` | What tries the engine out: every card played once, random games, a second reader of the cards' texts |
| `packages/host` | One game held in one place: seats, views, questions in words, loops. What the server, the simulator and the web app play on |
| `packages/sim` | [Simulator](packages/sim/README.md): agents at a table of four, tournament decks, a search for winning lines |
| `packages/lab` | [Lab](packages/lab/README.md): the odds of a deck's first turns, what each card is worth to them, better lists, real tables |
| `apps/web` | Browser client: card browser, deck builder, game table on one screen or online |
| `apps/server` | [Game server](apps/server/README.md): tables online, games that survive a restart |

## Scripts

`pnpm test` · `pnpm typecheck` · `pnpm build` · `pnpm rules:trace` (regenerates the rules trace) · `pnpm rules:check` · `pnpm rules:subtypes` / `pnpm rules:keywords` (regenerate the subtype lists, and the keyword and keyword-action definitions, the compiler reads from the Comprehensive Rules) · `pnpm cards:reparse` (re-runs the grammar over the built card DB and checks the compiler/engine contract) · `pnpm cards:check` (plays every card of the built card DB once in a sandbox and says what it did; half a minute) · `pnpm cards:read` (reads the cards' plainest sentences once more and holds them against what happened) · `pnpm fuzz` (random games with the built card DB)

The **Reference data** workflow refreshes the Comprehensive Rules and rebuilds the full card DB weekly, on demand, and whenever the parsers or the engine change. It plays every card in the sandbox, corrects the grades by what it saw, and fails if a card left the pool or stopped working without the commit saying so. The card DB, the coverage report and the sandbox's results land on the `reports` branch.

## Data

Card data and images come from [Scryfall](https://scryfall.com/docs/api). This is unofficial fan content permitted under the Wizards of the Coast Fan Content Policy; it is not approved or endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.

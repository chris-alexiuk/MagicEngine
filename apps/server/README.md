# Game server

It serves the web app, opens tables, and holds every game. Players each see only what their seat can see.

The server is a Rust program (`src/`): requests, connections, tables, limits, and the files games are kept in. It plays its
games in a few Node processes (`games/`) that it starts, watches and replaces: what goes on at a table around the rules engine
(stops, views, what each seat is told) is the web app's own code, in TypeScript. The rules engine is in Rust, loaded there as an
addon. It takes [Rust](https://rustup.rs) 1.88 and Node 22.

```sh
pnpm cards:build                                      # the card database, once
pnpm core && pnpm core:wasm                           # the rules engine, for Node and for the browser
pnpm --filter @mtg/web build && pnpm --filter @mtg/server build
WEB_DIR=apps/web/dist CARDS=apps/web/public/cards.json.gz DATA_DIR=./data apps/server/target/release/server
```

or `docker build -t magicengine . && docker run -p 8787:8787 -v magic-games:/data magicengine`. Then open
http://localhost:8787, choose Play, Online, Open a table, and send the others the link. Behind a proxy that ends TLS, pass
WebSocket upgrades of `/play` on, and set `TRUST_PROXY=1` so that limits count people and not the proxy.

## What it stands up to

- **Being killed at any moment.** Each action is written to the room's file before anyone is told of it; on starting again a
  room is taken up from its file when somebody asks for it. A line cut off in the middle is one nobody was told of, and is
  dropped. A picture of the game every 300 actions keeps that quick, and if the picture can't be used the actions can.
- **An engine that breaks, or never comes back.** Games run in processes of their own. One that throws leaves the game where it
  was. One that dies, or takes more than `ACTION_TIME_MS`, is replaced, and the games it held go on from their files.
- **A new version under a game.** A room keeps the definitions of its cards as they were when it began.
- **People coming and going.** Clients come back by themselves and are sent the game as it is. A seat is its token. When
  someone has been away for a minute the others can play on without them; if they return, they decide for themselves again.
- **Too much of anything.** Message, request, connection and table limits; a client that can't keep up is let go and gets the
  whole view when it returns.

`test/server.test.ts` does all of that to a real process (`pnpm --filter @mtg/server test`, after the Rust unit tests).
`scripts/load.ts URL --tables 50` plays that many tables at once.

## Settings

| Variable | | Default |
|---|---|---|
| `PORT`, `HOST` | where it listens | 8787, 0.0.0.0 |
| `DATA_DIR` | where rooms are kept: back this up | ./data |
| `CARDS` | the card database | ../web/public/cards.json.gz |
| `WEB_DIR` | the built web app | none |
| `WORKERS` | game processes | one fewer than there are cores |
| `GAMES`, `NODE` | what a game process runs, and what runs it | `games.mjs` beside the server (with `magicengine.node`), or `dist/games.mjs`; `node` |
| `ACTION_TIME_MS` | how long one action may take | 15000 |
| `MAX_ROOMS`, `ROOMS_PER_HOUR` | in all; opened from one address | 2000, 30 |
| `MAX_CONNECTIONS`, `CONNECTIONS_PER_ADDRESS`, `REQUESTS_PER_SECOND` | | 5000, 40, 5 |
| `KEEP_HOURS` | how long an untouched room is kept | 336 |
| `TRUST_PROXY` | 1 behind a proxy that sets `X-Forwarded-For` | off |

`GET /healthz` says how it is. `SIGTERM` tells the players, writes everything out and ends.

## Talking to it

`POST /api/rooms` `{name, deck: {name, commanders, cards}, settings: {clock, watch, manual}}` opens a table and gives
`{code, seat, token}`; `POST /api/rooms/CODE/join`, `/start` and `/leave`; `GET /api/rooms/CODE`. Then a WebSocket at `/play`:

| Client | |
|---|---|
| `{t:'enter', room, token?}` | first; without a token, to watch |
| `{t:'act', id, action, holding?}` | an action (`@mtg/engine`'s `Action`); answered with `done` or `refused` and the same `id` |
| `{t:'stops', stops}`, `{t:'until', until}` | when priority is passed for this seat (`@mtg/host`, stops.ts) |
| `{t:'loop', id, times?, back?, let?}` | CR 732.2: goes round what this player has just gone round so many times more, once the others have said `let: true`; `let: false` stops it where they first have priority; `back` takes it back; with nothing said, looks for a loop. Whoever hasn't answered when the time is up lets it happen |
| `{t:'absent', seat}` | play on without someone who has been away |

| Server | |
|---|---|
| `welcome`, `room` | who is at the table |
| `sync` | the whole view of this seat |
| `steps` | what happened: each action as this seat saw it, its events, and what changed in the view (`patchView`); a loop gone round is one of these, with what came of it |
| `standing` | whose decision it is, and the loop there is to go round or that somebody proposes to (`loop`; `sync` and `steps` carry it too) |
| `done`, `refused`, `error` | what became of a message |

There is no database: one machine holds its tables. To run several, send each room's requests to the
machine that has it (by code), or give each its own address.

## Between the server and its games

`src/pool.rs` and `games/main.ts` talk over the process's standard input and output: four bytes of length (lowest first), then
JSON, `{n, id, request}` one way and `{n, reply}` the other (`games/games.ts` has the types). The server reads of an answer
only what it needs itself; views, patches and actions go on to the players and the files as they came. Rooms are tasks that do
one thing at a time (`src/room.rs`), so nothing in a room is locked.

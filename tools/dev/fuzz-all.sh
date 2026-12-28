#!/bin/bash
# The games a slice must pass before it is committed: random games played only with moves the engine lists as legal, checking
# for crashes, refused moves, broken invariants and leaks — and, the other way round, for moves the engine would take that it
# never listed.
#
#   tools/dev/fuzz-all.sh POOL SEED [FOCUS_FILE]
#
#   POOL          a card pool compiled by this checkout (the `--save` of a reparse)
#   SEED          any number; note it in the commit so a failure can be replayed
#   FOCUS_FILE    a file holding a regex of card names (tools/dev/pool.py focus …): a third run builds its decks from those
#                 cards, so the slice's new cards actually get played
#
# Three runs: two-player games, four-player Commander games (commanders, the tax, the command zone), and three-player Commander
# games with decks built from the focus cards. About two minutes. Exits non-zero on any failure.
set -u
POOL=$(realpath "$1")
SEED=${2:-1}
FOCUS=${3:+$(cat "$3")}
cd "$(dirname "$0")/../../packages/checks" || exit 1
failed=0
run() { node --import tsx src/games.ts "$POOL" "$@" || failed=1; }
run --games 600 --seed "${SEED}1" --players 2
run --games 300 --seed "${SEED}2" --players 4 --format commander
if [ -n "$FOCUS" ]; then run --games 400 --seed "${SEED}3" --players 3 --format commander --focus "$FOCUS"; fi
exit $failed

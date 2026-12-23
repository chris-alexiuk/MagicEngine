"""Games your program starts: ``with Games("dist/sim.mjs", cards="cards.json.gz") as g: …``"""

from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass
from typing import Any, Dict, Iterator, List, Optional, Sequence, Union

from .agent import Question


@dataclass
class Ask:
    """A question for one of your seats; answer it with ``Games.answer``."""

    id: int
    question: Question

    @property
    def game(self) -> str:
        return self.question.game

    @property
    def seat(self) -> str:
        return self.question.seat


@dataclass
class Done:
    """A game that has ended. ``seats`` has a result for each player, in turn order."""

    game: str
    winner: Optional[int]
    turns: int
    seats: List[Dict[str, Any]]
    error: Optional[str] = None


class Games:
    """Any number of games at once.

    >>> with Games("packages/sim/dist/sim.mjs", cards="cards.json.gz") as games:
    ...     games.new("g1", [("kinnan", "me"), ("sisay", "develop"), ("tivit", "develop"), ("magda", "random")])
    ...     for event in games:
    ...         if isinstance(event, Ask):
    ...             games.answer(event, event.question.least())
    ...         else:
    ...             print(event.winner)
    ...             break
    """

    def __init__(self, sim: str, cards: Optional[str] = None, node: str = "node", extra: Sequence[str] = ()) -> None:
        args = [node, sim, "env", *(["--cards", cards] if cards else []), *extra]
        self._p = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1)
        self._going = 0
        ready = self._read()
        if ready is None or ready.get("type") != "ready":
            raise RuntimeError(f"the simulator didn't start: {ready}")

    def _say(self, m: Dict[str, Any]) -> None:
        assert self._p.stdin
        self._p.stdin.write(json.dumps(m) + "\n")
        self._p.stdin.flush()

    def _read(self) -> Optional[Dict[str, Any]]:
        assert self._p.stdout
        line = self._p.stdout.readline()
        return json.loads(line) if line else None

    def decks(self) -> List[Dict[str, Any]]:
        """The decks there are. Ask before any game is going."""
        self._say({"type": "decks"})
        m = self._read()
        return m["decks"] if m else []

    def new(self, game: str, seats: Sequence[Sequence[str]], seed: Union[int, str] = 1, turns: int = 40) -> None:
        """Starts a game: four (deck, agent) pairs in turn order. An agent that isn't random, develop or idle is you."""
        self._say({"type": "new", "game": game, "seed": str(seed), "turns": turns, "seats": [{"deck": d, "agent": a} for d, a in seats]})
        self._going += 1

    def answer(self, ask: Union[Ask, int], picks: List[int]) -> None:
        self._say({"type": "answer", "id": ask.id if isinstance(ask, Ask) else ask, "picks": picks})

    def stop(self, game: str) -> None:
        """Gives a game up; it ends with an error."""
        self._say({"type": "stop", "game": game})

    def __iter__(self) -> Iterator[Union[Ask, Done]]:
        """Questions and results as they come, until no game is going."""
        while self._going:
            m = self._read()
            if m is None:
                raise RuntimeError("the simulator ended")
            if m["type"] == "ask":
                yield Ask(m["id"], Question.read(m))
            elif m["type"] == "done":
                self._going -= 1
                seats = m.get("seats", [])
                yield Done(m["game"], next((i for i, s in enumerate(seats) if s["won"]), None), m.get("turns", 0), seats, m.get("error"))
            elif m["type"] == "error":
                raise RuntimeError(m["error"])

    def close(self) -> None:
        if self._p.stdin:
            self._p.stdin.close()
        try:
            self._p.wait(5)
        except subprocess.TimeoutExpired:
            self._p.kill()

    def __enter__(self) -> "Games":
        return self

    def __exit__(self, *_: Any) -> None:
        self.close()

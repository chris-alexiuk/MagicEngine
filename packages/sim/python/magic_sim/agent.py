"""A player that ``sim`` starts: ``--agents "mine=python my_agent.py"``."""

from __future__ import annotations

import json
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, TextIO


@dataclass
class Question:
    """One question, with what the seat knows (PROTOCOL.md)."""

    game: str
    seat: str
    kind: str
    text: str
    options: List[str]
    min: int
    max: int
    ordered: bool = False
    repeat: bool = False
    number: bool = False
    table: str = ""
    news: List[str] = field(default_factory=list)
    cards: Dict[str, str] = field(default_factory=dict)
    problem: Optional[str] = None

    @classmethod
    def read(cls, m: Dict[str, Any]) -> "Question":
        q = m["question"]
        return cls(
            game=m["game"], seat=m["seat"], kind=q["kind"], text=q["text"], options=q["options"], min=q["min"], max=q["max"],
            ordered=bool(q.get("ordered")), repeat=bool(q.get("repeat")), number=bool(q.get("number")),
            table=m.get("table", ""), news=m.get("news", []), cards=m.get("cards", {}), problem=m.get("problem"),
        )

    def fits(self, picks: Any) -> bool:
        """Whether these picks are an answer to the question at all."""
        if not isinstance(picks, list) or not all(isinstance(p, int) and not isinstance(p, bool) for p in picks):
            return False
        if self.number:
            return len(picks) == 1 and self.min <= picks[0] <= self.max
        if not self.min <= len(picks) <= self.max or any(p < 0 or p >= len(self.options) for p in picks):
            return False
        return self.repeat or len(set(picks)) == len(picks)

    def least(self) -> List[int]:
        """The answer that does the least: pass, decline, the first that will do."""
        if self.number:
            return [self.min]
        return [0] * self.min if self.repeat else list(range(self.min))


class Agent:
    """Write ``answer``. ``begin`` and ``end`` are told of each game; several games go on at once with ``--parallel``."""

    #: How many questions are thought about at the same time.
    threads = 32

    def begin(self, game: str, seat: str, deck: List[str], players: List[Dict[str, Any]]) -> None:
        pass

    def answer(self, q: Question) -> List[int]:
        raise NotImplementedError

    def end(self, game: str, seat: str, result: Dict[str, Any]) -> None:
        pass

    def run(self, source: TextIO = sys.stdin, sink: Optional[TextIO] = None) -> None:
        # What the agent prints goes to stderr: stdout is for answers.
        out = sink or sys.stdout
        if sink is None:
            sys.stdout = sys.stderr
        lock = threading.Lock()

        def reply(m: Dict[str, Any]) -> None:
            q = Question.read(m)
            try:
                picks = self.answer(q)
            except Exception as err:  # noqa: BLE001 - one bad answer mustn't end every game
                print(f"{q.game} {q.seat}: {type(err).__name__}: {err}", file=sys.stderr)
                picks = q.least()
            with lock:
                out.write(json.dumps({"id": m["id"], "picks": picks}) + "\n")
                out.flush()

        with ThreadPoolExecutor(self.threads) as pool:
            for line in source:
                if not line.strip():
                    continue
                m = json.loads(line)
                if m["type"] == "begin":
                    self.begin(m["game"], m["seat"], m["deck"], m["players"])
                elif m["type"] == "ask":
                    pool.submit(reply, m)
                elif m["type"] == "end":
                    self.end(m["game"], m["seat"], m["result"])

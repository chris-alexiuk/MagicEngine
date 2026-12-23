"""The smallest player there is: a land if it can, else the first thing it can cast, else pass."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from magic_sim import Agent, Question  # noqa: E402


class First(Agent):
    def answer(self, q: Question):
        if q.kind == "act":
            for wanted in (": Play ", ": Cast"):
                for i, option in enumerate(q.options):
                    if wanted in option:
                        return [i]
        return q.least()


if __name__ == "__main__":
    First().run()

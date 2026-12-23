"""Play Commander games with the engine from Python.

Two ways round:

* ``Agent``: a player started by ``sim bench`` or ``sim games``. Subclass it, write ``answer``, call ``run()``.
* ``Games``: your program starts the games and plays the seats it likes (training, notebooks).

Nothing to install: the standard library and Node.
"""

from .agent import Agent, Question
from .games import Games, Ask, Done

__all__ = ["Agent", "Question", "Games", "Ask", "Done"]

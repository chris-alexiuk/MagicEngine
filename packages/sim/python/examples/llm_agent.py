"""A language model at the table, over any API that speaks OpenAI's chat completions.

    export LLM_BASE_URL=http://localhost:8000/v1  LLM_MODEL=my-model  LLM_API_KEY=…
    sim bench --agents "model=python python/examples/llm_agent.py,develop" --parallel 16 --rounds 5 --out results.jsonl

Each question is a prompt of its own: the rules of answering, the player's own notes, what the cards on the table say, the
table, what just happened, and the options. The model ends its answer with a line of JSON.
"""

import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from magic_sim import Agent, Question  # noqa: E402

BASE = os.environ.get("LLM_BASE_URL", "http://localhost:8000/v1").rstrip("/")
MODEL = os.environ.get("LLM_MODEL", "default")
KEY = os.environ.get("LLM_API_KEY", "")
MAX_TOKENS = int(os.environ.get("LLM_MAX_TOKENS", "4096"))
TEMPERATURE = float(os.environ.get("LLM_TEMPERATURE", "0.6"))

SYSTEM = """You are playing a four-player game of competitive Commander (cEDH) and want to win it. The rules engine asks you \
one question at a time and gives you every option you have; it taps lands for you when you cast something.
Think about what wins, what the others threaten to do, and what to hold back for. Then end your answer with one line of JSON:
{"picks": [numbers of the options you pick], "note": "what you want to remember for later, in a sentence or two"}
"note" replaces your last note: keep your plan in it."""


class Model(Agent):
    threads = int(os.environ.get("LLM_THREADS", "64"))

    def __init__(self) -> None:
        self.texts = defaultdict(dict)  # what each card says, by game and seat
        self.notes = {}
        self.decks = {}
        self.news = defaultdict(list)

    def begin(self, game, seat, deck, players):
        self.decks[game, seat] = deck

    def end(self, game, seat, result):
        for kept in (self.texts, self.notes, self.decks, self.news):
            kept.pop((game, seat), None)

    def prompt(self, q: Question) -> str:
        me = (q.game, q.seat)
        self.texts[me].update(q.cards)
        self.news[me] = (self.news[me] + q.news)[-40:]
        # The text of the cards this question is about or that are on the table; the rest of the deck by name.
        shown = q.table + " ".join(q.options)
        cards = [t for name, t in sorted(self.texts[me].items()) if name.split(" // ")[0] in shown]
        if q.number:
            options = f"Answer with one number from {q.min} to {q.max}."
        else:
            many = f"Pick {q.min}" if q.min == q.max else f"Pick from {q.min} to {q.max}"
            options = "\n".join(f"{i}: {o}" for i, o in enumerate(q.options)) + f"\n({many}.{' The order counts: first is on top.' if q.ordered else ''})"
        parts = [
            "Your deck: " + ", ".join(self.decks.get(me, [])),
            "What the cards in view say:\n" + "\n".join(cards),
            "Your note to yourself: " + self.notes.get(me, "(none yet)"),
            "What happened lately:\n" + "\n".join(self.news[me]),
            "The table:\n" + q.table,
            ("Your last answer didn't work: " + q.problem + "\n" if q.problem else "") + q.text + "\n" + options,
        ]
        return "\n\n".join(parts)

    def ask(self, prompt: str) -> str:
        body = json.dumps({"model": MODEL, "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt}], "max_tokens": MAX_TOKENS, "temperature": TEMPERATURE}).encode()
        headers = {"content-type": "application/json", **({"authorization": f"Bearer {KEY}"} if KEY else {})}
        for attempt in range(6):
            try:
                with urllib.request.urlopen(urllib.request.Request(f"{BASE}/chat/completions", body, headers), timeout=600) as r:
                    return json.load(r)["choices"][0]["message"].get("content") or ""
            except urllib.error.HTTPError as err:
                if err.code not in (408, 409, 429) and err.code < 500:
                    raise
            except (urllib.error.URLError, TimeoutError):
                pass
            time.sleep(min(60, 2**attempt))
        raise RuntimeError("the model can't be reached")

    def answer(self, q: Question):
        text = self.ask(self.prompt(q))
        for found in reversed(re.findall(r"\{[^{}]*\"picks\"[^{}]*\}", text)):
            try:
                m = json.loads(found)
            except json.JSONDecodeError:
                continue
            if m.get("note"):
                self.notes[q.game, q.seat] = str(m["note"])[:600]
            return m["picks"] if isinstance(m["picks"], list) else [m["picks"]]
        # No answer in it: said as none, so that it is counted, and asked again.
        return []


if __name__ == "__main__":
    Model().run()

# A second opinion on every card

These scripts compare the compiled card pool with [Forge](https://github.com/Card-Forge/forge)'s card scripts, which people
wrote by hand: what a card does and how much, whom it can target, what it waits for, what it sweeps, counts, searches for
and costs. The two were made independently, so where they agree the reading is almost certainly right, and where they differ
one of the two is wrong — or says the same in other words. The printed text decides.

**Nothing of Forge is in this repository, and nothing should be.** Its scripts are GPL-3.0. They are read from a clone kept
outside the repository, to compare with and nothing else: no card is compiled from them, and none of their text is copied.

```
git clone --depth 1 --filter=blob:none --sparse https://github.com/Card-Forge/forge ~/forge
git -C ~/forge sparse-checkout set forge-gui/res/cardsfolder
export FORGE=~/forge
cd tools/dev/compare
python3 effects.py  POOL.json.gz [draw,damage,…]   # 10 seconds each
python3 targets.py  POOL.json.gz words             # or num
python3 triggers.py POOL.json.gz
python3 statics.py  POOL.json.gz
python3 filters.py  POOL.json.gz sweep             # or search, dig, sac, count
python3 costs.py    POOL.json.gz cost              # or act, cond, until
python3 zones.py    POOL.json.gz move              # or token
```

`POOL.json.gz` is what `pnpm cards:build` writes. Each script prints how many faces it compared and how many agree, then the
differences grouped by what differs, the commonest first: `ref …` is Forge's word, `ours …` this engine's. A large group is
one idea put in two ways. The groups of one or two cards are where to look.

First run, December 2026, on all 26,589 fully automatic cards: the differences were read against the printed text. Two
mistakes were this engine's ("any number of targets" had to be at least one; "Urza's" and "C'tan" were spelled with the
rulebook's curly apostrophe). The others were the same thing in other words, or Forge's.

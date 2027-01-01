"""Words the card grammar writes and the rules engine names nowhere. A filter's key it doesn't know is no question at all
and lets everything through; a condition or an amount it doesn't know is false or nothing.

python3 tools/dev/engine-words.py POOL.json.gz   (a card pool, as `pnpm cards:build` makes it)
"""
import collections, glob, gzip, json, re, sys

source = ''.join(open(p).read() for p in glob.glob('crates/engine/src/**/*.rs', recursive=True))
known = set(re.findall(r'\bk::(\w+)', source)) | set(re.findall(r'"([a-z_]\w*)"', source)) | set(open('crates/engine/src/effects.txt').read().split())
# Keys whose value is one of the engine's own words.
WORDS = {
    'type', 'kind', 'ref', 'rule', 'rules', 'until', 'how', 'who', 'whose', 'stat', 'during', 'op', 'step', 'choice', 'scope', 'position', 'from', 'to', 'zone',
    'fromZone', 'controller', 'owner', 'combat', 'event', 'by', 'mode', 'anchor', 'side', 'player', 'targetedBy', 'order', 'chooser', 'asker',
}
# Known by being the other choice (`_ =>`), or read by the app's deck check; and there is no planar die to roll one more of (CR 901.3a), nor anything
# that assembles a Contraption (CR 701.45a);
# the names of conjured cards are the compiler's to look up (`linkNamed`), the engine is given the cards themselves.
FINE = {"conjure's named", "copy_named's named", 'rule: extra_planar_die', "deck_rule's allows", 'amount type_words', 'combat: attacking_or_blocking', 'order: same', 'stat: graveyard_creatures', 'type: deck_rule',
        'type: assembles_two', 'type: planar_deck'}
AMOUNTS = set(re.findall(r'^    "(\w+)",', open('crates/engine/src/amounts.rs').read(), re.M))
ABILITIES = {'spell', 'static', 'triggered', 'activated', 'modal', 'keyword', 'alternative', 'additional'}
seen = collections.defaultdict(set)


def look(x, name):
    if isinstance(x, list):
        for y in x:
            look(y, name)
    elif isinstance(x, dict):
        kind = x.get('kind')
        if isinstance(kind, str) and 'effects' not in x and 'effect' not in x and 'text' not in x and kind not in AMOUNTS | ABILITIES:
            seen[f'amount {kind}'].add(name)
        # (What a card reads as is a node; what a token is made of, and what the app shows, aren't all the engine's to read.)
        for k, v in x.items():
            if k == 'filter' and isinstance(v, dict):
                filter_words(v, name)
            elif k not in known and f'{k}_' not in known and ('kind' in x or 'ref' in x or 'type' in x):
                seen[f"{x.get('type') or x.get('kind') or x.get('ref')}'s {k}"].add(name)
            for w in v if isinstance(v, list) else [v]:
                if k in WORDS and isinstance(w, str) and re.fullmatch(r'[a-z]\w*', w) and w not in known and w.rstrip('_') + '_' not in known:
                    seen[f'{k}: {w}'].add(name)
            look(v, name)


def filter_words(f, name):
    for k, v in f.items():
        if k not in known:
            seen[f'filter key {k}'].add(name)
        if k in ('anyOf', 'except'):
            for y in v if isinstance(v, list) else [v]:
                if isinstance(y, dict):
                    filter_words(y, name)


pool = json.load(gzip.open(sys.argv[1]))
for card in pool['cards']:
    if card['automation'] == 'full':
        look(card['faces'], card['name'])
seen = {k: v for k, v in seen.items() if k not in FINE}
for k, names in sorted(seen.items(), key=lambda x: -len(x[1])):
    print(f"{k}: {len(names)} ({', '.join(sorted(names)[:4])})")
sys.exit(bool(seen))

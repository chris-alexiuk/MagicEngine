"""fresh-words.py OLD NEW: values and parameters that no full card of the OLD pool has at that place, each a word to check in the engine."""
import gzip, json, collections, sys
def load(p):
    d=json.load(gzip.open(p)); return d['cards'] if isinstance(d,dict) else d
SKIP={'text','name','labels','label','title','mana','cost','landTypes','subtypes','creatureTypes','notSubtypes','addTypes','sourceName','id','colors','notColors','notName','setName','options','supertypes'}
def combos(cards):
    out=collections.defaultdict(set)
    def walk(n,where,name):
        if isinstance(n,list):
            for x in n: walk(x,where,name)
            return
        if not isinstance(n,dict): return
        tag=n.get('type') or n.get('kind') or n.get('ref') or n.get('what') if not isinstance(n.get('what'),dict) else (n.get('type') or n.get('kind') or n.get('ref'))
        tag=str(tag) if isinstance(tag,str) else where
        for k,v in n.items():
            if k in('text','name','oracle'): continue
            t='{}' if isinstance(v,dict) else '[]' if isinstance(v,list) else v if isinstance(v,(str,bool)) and k not in SKIP else 'n' if isinstance(v,(int,float)) else '…'
            out[(tag,k,str(t))].add(name)
            if isinstance(v,list) and k not in SKIP:
                for x in v:
                    if isinstance(x,str): out[(tag,k,'['+x+']')].add(name)
            walk(v,k,name)
    for c in cards:
        if c['automation']!='full': continue
        for f in c['faces']: walk(f['abilities'],'face',c['name']); walk(f['keywords'],'face',c['name'])
    return out
a=combos(load(sys.argv[1])); b=combos(load(sys.argv[2]))
for k in sorted(b):
    if k not in a: print(f"{k[0]}.{k[1]} = {k[2]}  ({', '.join(sorted(b[k])[:3])})")

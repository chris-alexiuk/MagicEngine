"""shapes.py POOL: values of an unusual shape for their parameter (a reference where everything else has a word, …)."""
import gzip,json,sys,collections
op=gzip.open if sys.argv[1].endswith('gz') else open
d=json.load(op(sys.argv[1]))
S=collections.defaultdict(lambda: collections.defaultdict(list))
def shape(v):
    if isinstance(v,bool): return 'bool'
    if isinstance(v,(int,float)): return 'number'
    if isinstance(v,str): return 'word'
    if isinstance(v,list): return 'list'
    for k in('type','ref','kind'):
        if k in v: return k
    return 'object'
def walk(x,name):
    if isinstance(x,list):
        for y in x: walk(y,name)
    elif isinstance(x,dict):
        tag=x.get('type') or (('ref:'+str(x['ref'])) if 'ref' in x else None) or (('kind:'+str(x['kind'])) if 'kind' in x and isinstance(x['kind'],str) else None)
        for k,v in x.items():
            if tag and isinstance(tag,str) and k not in('type','ref','kind','text'): S[(tag,k)][shape(v)].append(name)
            walk(v,name)
for c in d['cards']:
    if c['automation']!='full': continue
    for f in c['faces']: walk(f['abilities'],c['name']); walk(f['keywords'],c['name'])
for key,by in sorted(S.items()):
    n=sum(map(len,by.values()))
    if len(by)<2: continue
    for sh,l in by.items():
        if len(l)<=3 and len(l)*4<n: print(key[0],key[1],sh,'of',{k:len(v) for k,v in by.items()},'|',', '.join(sorted(set(l))[:4]))

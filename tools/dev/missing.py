"""missing.py POOL [ONLY_NAMES]: nodes that lack a part nearly all of their kind have."""
import gzip,json,sys,collections
op=gzip.open if sys.argv[1].endswith('gz') else open
d=json.load(op(sys.argv[1]))
only=set(open(sys.argv[2]).read().split('\n')) if len(sys.argv)>2 else None
N=collections.Counter(); H=collections.defaultdict(collections.Counter); I=collections.defaultdict(list)
def walk(x,name,path):
    if isinstance(x,list):
        for y in x: walk(y,name,path)
    elif isinstance(x,dict):
        tag=next((k+':'+x[k] for k in('type','ref','kind') if isinstance(x.get(k),str)),None) or path
        if tag:
            N[tag]+=1; ks=frozenset(k for k in x if k not in('type','ref','kind','text')); I[tag].append((name,ks))
            for k in ks: H[tag][k]+=1
        for k,v in x.items(): walk(v,name,(tag or '?')+'.'+k)
for c in d['cards']:
    if c['automation']!='full': continue
    for f in c['faces']: walk(f['abilities'],c['name'],'')
for tag,n in sorted(N.items()):
    if n<12: continue
    for k,m in H[tag].items():
        if m<n and m>=n*0.9:
            l=sorted({a for a,ks in I[tag] if k not in ks})
            if only: l=[a for a in l if a in only]
            if l and (only or len(l)<=6): print(tag,'without',k,f'{n-m} of {n}','|',', '.join(l[:6]))

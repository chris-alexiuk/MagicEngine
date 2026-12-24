"""Static bonuses: who is affected, by how much, with which keywords."""
import sys,json,gzip,re,collections,os
import forge
from targets import fval,tidy,our,num
from triggers import subj,osub
F=forge.cards(); d=json.load(gzip.open(sys.argv[1]))
def kwn(k):
    k=k.strip(); a=k.split(':')[0].lower().replace(' ','_').replace("'",''); 
    if k.lower().startswith('protection'): return 'protection'
    if a.startswith('hexproof'): return 'hexproof'
    return a
def rs(f,s):
    if s.get('Mode')!='Continuous': return []
    if not any(k in s for k in('AddPower','AddToughness','AddKeyword','SetPower','SetToughness')): return []
    w=subj(f,s.get('Affected')); D=s.get('AffectedDefined')
    if D: w=frozenset({'attached'} if D in('Equipped','Enchanted','Fortified') else {'self'} if D=='Self' else {'D:'+D})
    if s.get('EffectZone') not in(None,'Battlefield','Command','All','Battlefield,Command'): return []
    CDA='CharacteristicDefining' in s
    o=[]
    if 'AddPower' in s or 'AddToughness' in s:
        P=lambda k: ('-' if s.get(k,'').startswith('-') and num(f,s.get(k))=='var' else '')+num(f,s.get(k),'0')
        o.append(('pt',P('AddPower')+'/'+P('AddToughness'),w))
    if 'SetPower' in s: o.append(('set',num(f,s.get('SetPower'))+'/'+num(f,s.get('SetToughness'),'0'),w))
    for k in (s.get('AddKeyword') or '').split(' & '):
        if k: 
            n=kwn(k)
            if len(n)<24: o.append(('kw',n,w))
    return o
def os_(a):
    e=a.get('effect',{}); 
    if e.get('type')!='continuous': return []
    w=osub(e.get('affected')); o=[]
    N=lambda v: str(v) if isinstance(v,int) else ('-' if isinstance(v,dict) and v.get('negative') else '')+'var'
    if e.get('power') is not None or e.get('toughness') is not None: o.append(('pt',N(e.get('power',0))+'/'+N(e.get('toughness',0)),w))
    if e.get('setPower') is not None: o.append(('set',N(e['setPower'])+'/'+N(e.get('setToughness',0)),w))
    for k in e.get('keywords') or []:
        if k['id']!='ability': o.append(('kw','hexproof' if k['id'].startswith('hexproof') else k['id'],w))
    return o
G=collections.defaultdict(list); n=same=0
for c in d['cards']:
    if c['automation']!='full': continue
    for face in c['faces']:
        g=F.get(face['name'])
        if not g: continue
        f=g[0]; n+=1; A=set(); B=set()
        for s in f.S: A|=set(rs(f,s))
        for a in face.get('abilities',[]):
            if a.get('kind')=='static': B|=set(os_(a))
        A={x for x in A}
        def nz(x):
            a,b,w=x; w=set(w)
            if a=='pt': b=b.replace('-0','0').replace('+','').replace('-var','var')
            if 'Creature' in w and w&{'self','attached'}: w.discard('Creature')
            if 'orSource' in w: w.discard('orSource'); w|={'self','other'}
            w={y.replace('ctr:ANY','ctr:any') for y in w}
            if 'self' in w and 'you' in w: w.add('other')
            if b.startswith('untargetable') or b.startswith('untapadjust'): return None
            if a=='set' and b=='var/0' and w=={'self'}: b='var/var'
            if any(y.startswith('sub:') for y in w): w.discard('Creature')
            return (a,b,frozenset(w))
        A={nz(x) for x in A if 'protection' not in x[1]}; B={nz(x) for x in B if 'protection' not in x[1]}
        A.discard(None); B.discard(None)
        if A==B: same+=1; continue
        a,b=A-B,B-A
        S=lambda s:' ; '.join(sorted(f"{x[0]} {x[1]} [{' '.join(sorted(x[2]))}]" for x in s))
        # by what differs only
        G['ref '+S(a)+' | ours '+S(b)].append((face['name'],face.get('oracle','').replace('\n',' // ')))
print(n,same)
only=[k for k in G]
for k,v in sorted(G.items(),key=lambda x:-len(x[1])): print(len(v),k,'::',' ; '.join(x[0] for x in v[:4]),'|',v[0][1][:200] if len(v)<3 else '')

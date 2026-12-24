"""Filters that are not targets: sweep, search, dig, sac, count."""
import sys,json,gzip,re,collections,os
import forge
from targets import fval,tidy,our
F=forge.cards(); d=json.load(gzip.open(sys.argv[1])); MODE=sys.argv[2]
KEYS={'sweep':('ValidCards',),'search':('ChangeType','ChangeValid'),'sac':('SacValid',),'count':()}
API=lambda p:p.get('SP') or p.get('AB') or p.get('DB') or p.get('ST')
def cz(s): return s
def refs(f,q):
    a=API(q); o=[]
    if MODE=='sweep' and a in('DestroyAll','DamageAll','PumpAll','ChangeZoneAll','TapAll','UntapAll','PutCounterAll','SacrificeAll','AnimateAll','GainControl','CopyPermanentAll'):
        v=q.get('ValidCards') or q.get('AllValid') or (q.get('ChangeType') if a=='ChangeZoneAll' else None)
        if v:
            s=fval(f,v)
            if a=='ChangeZoneAll' and q.get('Origin') not in('Battlefield',None): s.add('z:'+q['Origin'].lower())
            o.append(tidy(s))
    if MODE=='search':
        if a=='ChangeZone' and 'Library' in q.get('Origin','') and q.get('ChangeType'): o.append(tidy(fval(f,q['ChangeType'])))
    if MODE=='dig' and a in('Dig','DigUntil','DigMultiple'):
        v=q.get('ChangeValid') or q.get('Valid')
        if v and v!='Card': o.append(tidy(fval(f,v)))
    if MODE=='sac' and a in('Sacrifice',) and q.get('SacValid'): 
        if q['SacValid']!='Self': o.append(tidy(fval(f,q['SacValid'])))
    return o
def rcount(f):
    o=[]
    for src in f.A+f.T+f.S+f.R+[forge.params(x) for x in f.svar.values() if '$ ' in x]:
        for i in('','2'):
            v=src.get('IsPresent'+i) or (src.get('ConditionPresent') if not i else None)
            if v:
                z=src.get('PresentZone'+i) or src.get('ConditionZone'); s=fval(f,v)
                if z and z!='Battlefield': s.add('z:'+z.lower())
                o.append(tidy(s))
    for n,x in f.svar.items():
        m=re.match(r'(?:PlayerCount\w*\$\w+ ?|Count\$|SVar\$)?(?:Count\$)?Valid(Graveyard|Hand|Exile|Library|Stack|All)? ([^/$]+)',x)
        if x.startswith('Count$Valid') and m:
            s=fval(f,m.group(2)); z=m.group(1)
            if z and z!='All': s.add('z:'+z.lower())
            o.append(tidy(s))
    return o
def ours(n,o,ctx=None):
    if isinstance(n,list): [ours(x,o,ctx) for x in n]
    elif isinstance(n,dict):
        if n.get('id') and 'abilities' in n and n['id'] not in('ability',): return
        t=n.get('type')
        if MODE=='sweep' and t in('destroy','deal_damage','modify','move','tap','untap','add_counters','sacrifice','gain_control'):
            for k in('what','to'):
                v=n.get(k)
                if isinstance(v,dict) and v.get('ref')=='all': o.append(tidy(our(v.get('filter'))))
                if isinstance(v,dict) and v.get('ref')=='several': 
                    for w in v.get('of',[]):
                        if isinstance(w,dict) and w.get('ref')=='all': o.append(tidy(our(w.get('filter'))))
                if isinstance(v,list):
                    for w in v:
                        if isinstance(w,dict) and w.get('ref')=='all': o.append(tidy(our(w.get('filter'))))
        if MODE=='search' and t=='search':
            o.append(tidy({x for x in our(n.get('filter')) if x not in('own','z:library')}))
            for g in n.get('filters',[]) or []: o.append(tidy({x for x in our(g) if x not in('own','z:library')}))
        if MODE=='dig' and t in('dig','reveal_until','put_from_milled'):
            if n.get('filter'): o.append(tidy({x for x in our(n.get('filter')) if x not in('own','z:library')}))
        if MODE=='sac' and t=='sacrifice_choice': o.append(tidy(our(n.get('filter'))))
        if MODE=='count' and n.get('kind')=='count': 
            s=our(n.get('filter'))
            if n.get('who')=='you' : s.add('you')
            o.append(tidy(s))
        if MODE=='count' and n.get('kind')=='cards':
            s=our(n.get('filter')); s.add('z:'+str(n.get('zone')))
            w=n.get('who'); p=n.get('player')
            s.add('own' if w=='you' and not p else 'ctl:x' if p else {'opponents':'opp','each_opponent':'opp'}.get(w,'')); s.discard('')
            o.append(tidy(s))
        if MODE=='count' and t=='graveyard' :
            for x in [n.get('filter')]: s=our(x); s.add('z:graveyard'); o.append(tidy(s))
        if MODE=='count' and t in('hand','library','cards'): o.append(tidy({'z:'+t,'own'}|our(n.get('filter'))))
        if MODE=='count' and t=='count':
            w=n.get('who'); s=our(n.get('filter')); 
            if w=='you': s.add('you')
            elif w in('opponent','any_opponent','opponents'): s.add('opp')
            o.append(tidy(s))
        for k,v in n.items():
            if k in('token',): continue
            if MODE!='count' and k in('trigger','cost','targets','condition','cond'): continue
            ours(v,o,k)
G=collections.defaultdict(list); n=same=0
for c in d['cards']:
    if c['automation']!='full': continue
    for face in c['faces']:
        g=F.get(face['name'])
        if not g: continue
        f=g[0]; n+=1; A=[]; seen=set()
        if MODE=='count': A=rcount(f)
        else:
            for p in f.A+f.T+f.R+f.S+[{'K':k} for k in f.K]:
                for q in forge.chain(f,p,0,seen): A+=refs(f,q)
        B=[]; ours(face.get('abilities',[]),B)
        def nz(s):
            s=set(s)
            if 'own' in s and 'z:graveyard' in s: s.discard('own')
            if 'you' in s and 'z:graveyard' in s: s.discard('you')
            if s>={'Artifact','Battle','Creature','Enchantment','Land','Planeswalker'}: s-={'Artifact','Battle','Creature','Enchantment','Land','Planeswalker'}
            if 'sub:Basic' in s: s.discard('sub:Basic'); s.add('sup:Basic')
            s={x.replace('ctr:ANY','ctr:any') for x in s}
            if MODE=='count':
                if any(x.startswith('z:') for x in s): s-={'you','own'}
                s={'ctl:x' if x in('sub:TargetedPlayerCtrl','sub:RememberedPlayerCtrl','sub:ChosenCtrl','ownby','sub:RememberedPlayerOwn','sub:TargetedPlayerOwn') else x for x in s}
                s={'named' if x.startswith('named') or x=='name' else x for x in s}
                if any(x.startswith('sub:') for x in s): s-={'Creature','Artifact','Land'}
                if 'ctl:x' in s: s-={'Creature','Land'}
                if any(x in s for x in('sub:Self','sub:EnchantedBy','sub:EquippedBy','sub:AttachedBy')): return None
            if MODE in('search','dig','sac'): s-={'you','own','Land'} if any(x.startswith('sub:') for x in s) else {'you','own'}
            return frozenset(s)
        A={nz(x) for x in A}-{None}; B={nz(x) for x in B}-{None}
        if A==B: same+=1; continue
        a,b=A-B,B-A
        S=lambda s:' ; '.join(sorted('['+' '.join(sorted(x))+']' for x in s))
        G[(S(a) or '-')+' | ours '+(S(b) or '-')].append((face['name'],face.get('oracle','').replace('\n',' // ')))
print(n,same,'groups',len(G))
T=int(os.environ.get('W','170'))
for k,v in sorted(G.items(),key=lambda x:-len(x[1])): print(len(v),k,'::',' ; '.join(x[0] for x in v[:3]),'|',v[0][1][:T] if len(v)<3 else '')

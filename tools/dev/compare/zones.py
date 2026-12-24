"""Where cards are moved ("move") and which tokens are made ("token")."""
import sys,json,gzip,re,collections,os
import forge
from targets import num
F=forge.cards(); d=json.load(gzip.open(sys.argv[1])); MODE=sys.argv[2]
API=lambda p:p.get('SP') or p.get('AB') or p.get('DB') or p.get('ST')
Z={'Battlefield':'bf','Hand':'hand','Graveyard':'gy','Library':'lib','Exile':'ex','Stack':'stack','Command':'command'}
def ref(f,q):
    a=API(q); o=[]
    if MODE=='move' and a in('ChangeZone','ChangeZoneAll'):
        org=q.get('Origin','Battlefield'); dst=Z.get(q.get('Destination'),q.get('Destination'))
        if 'Library' in org and 'Defined' not in q: k='search'
        else: k='move'
        s=k+'>'+str(dst)
        if dst=='lib': s+={'0':'top','-1':'bottom'}.get(q.get('LibraryPosition','0' if a=='ChangeZone' and q.get('Shuffle')!='True' else '?'),'?') if q.get('Shuffle')!='True' else 'shuffle'
        if q.get('Tapped')=='True': s+=' tapped'
        if q.get('GainControl') in('True','You'): s+=' mine'
        if q.get('Attacking'): s+=' attacking'
        o.append(s)
    if MODE=='move' and a=='Destroy': pass
    if MODE=='token' and a=='Token':
        for t in q.get('TokenScript','').split(','):
            t=t.strip()
            m=re.match(r'^([wubrgc]+)_(\d+|x)_(\d+|x)_(.+)$',t)
            if m: o.append(('' .join(sorted(m.group(1).replace('c',''))),m.group(2),m.group(3)))
            else: o.append(t)
    return o
def walk(n,o):
    if isinstance(n,list): [walk(x,o) for x in n]
    elif isinstance(n,dict):
        if n.get('id') and 'abilities' in n and n['id']!='ability': return
        t=n.get('type')
        if MODE=='move':
            P={'hand':'hand','battlefield':'bf','graveyard':'gy','exile':'ex','library':'lib','command':'command'}
            if t in('move','return_chosen','move_chosen','put_from_milled'):
                to=n.get('to'); s='move>'+P.get(to,str(to))
                if to=='library': s+={'top':'top','bottom':'bottom','shuffle':'shuffle'}.get(n.get('position'),str(n.get('position') or 'top'))
                if n.get('tapped'): s+=' tapped'
                if n.get('under')=='you' or n.get('under')=={'ref':'you'}: s+=' mine'
                if n.get('attacking'): s+=' attacking'
                o.append(s)
            if t=='search':
                to=n.get('to'); s='search>'+P.get(to,str(to)); 
                if n.get('tapped'): s+=' tapped'
                o.append(s)
        if MODE=='token' and t=='create_token' and isinstance(n.get('token'),dict):
            k=n['token']; 
            if 'Creature' in k.get('types',[]): o.append((''.join(sorted(k.get('colors',[]))).lower(),str(k.get('power')).replace('*','x').lower(),str(k.get('toughness')).replace('*','x').lower()))
        for k,v in n.items():
            if k in('token','cond','condition','cost'): continue
            walk(v,o)
G=collections.defaultdict(list); n=same=0
for c in d['cards']:
    if c['automation']!='full': continue
    for face in c['faces']:
        g=F.get(face['name'])
        if not g: continue
        f=g[0]; n+=1; seen=set(); A=set(); B=[]
        for p in f.A+f.T+f.R+f.S+[{'K':k} for k in f.K]:
            for q in forge.chain(f,p,0,seen): A|=set(ref(f,q))
        walk(face.get('abilities',[]),B); B=set(B)
        if MODE=='token':
            A={x for x in A if isinstance(x,tuple)}
            fix=lambda x:(x[0],) + tuple('x' if not str(y).isdigit() else y for y in x[1:])
            A={fix(x) for x in A}; B={fix(x) for x in B}
        if A==B: same+=1; continue
        a,b=A-B,B-A
        G['ref '+' ; '.join(sorted(map(str,a)))+' | ours '+' ; '.join(sorted(map(str,b)))].append((face['name'],face.get('oracle','').replace('\n',' // ')))
print(n,same,'groups',len(G))
T=int(os.environ.get('W','170'))
for k,v in sorted(G.items(),key=lambda x:-len(x[1])): print(len(v),k,'::',' ; '.join(x[0] for x in v[:int(os.environ.get('N','3'))]),'|',v[0][1][:T] if len(v)<3 else '')

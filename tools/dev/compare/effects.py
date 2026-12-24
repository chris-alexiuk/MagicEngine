"""What a card does, and how much: cards drawn, damage, life, counters, tokens, size changes …"""
import sys,json,gzip,re,collections
import forge
POOL=sys.argv[1]; WANT=sys.argv[2] if len(sys.argv)>2 else ''
if __name__=='__main__': db=json.load(gzip.open(POOL)); F=forge.cards()
else: db={'cards':[]}; F={}
API=lambda p:p.get('SP') or p.get('AB') or p.get('DB') or p.get('ST')
def num(f,v,d='1'):
    if v is None: v=d
    v=v.lstrip('+')
    if re.fullmatch(r'-?\d+',v): return v.lstrip('-') if False else v
    x=f.svar.get(v.lstrip('-'))
    if x:
        m=re.fullmatch(r'Number\$(\d+)',x.strip())
        if m: return m.group(1)
        # "Count$Kicked.3.2", "Count$Compare Y GE1.3.2": one number or the other
        m=re.search(r'\.(\d+)\.(\d+)$',x.strip())
        if m: return '|'.join(sorted({m.group(1),m.group(2)}))
    return 'var'
def who(p,d='You'):
    if 'ValidTgts' in p and 'Defined' not in p: return 'target'
    v=p.get('Defined',d)
    if v=='You': return 'you'
    if v in('Player.Opponent','Opponent','Player.Other'): return 'opps'
    if v=='Player': return 'all'
    if v in('TargetedAndYou',): return 'you+target'
    if v in('Targeted','ParentTarget','TargetedPlayer','ThisTargetedPlayer','ThisTargetedCard','TargetedCard'): return 'target'
    return 'else'
COSTS={'Draw':'draw','Discard':'discard','Mill':'mill','AddCounter':'counter','LoseLifeEach':'lose','DamageYou':'damage','GainLife':'gain','tapXType':None,'untapYType':None}
def cost_feats(f,p):
    o=[]
    for key in('UnlessCost','Cost'):
        v=p.get(key,'')
        if key=='Cost' and ('AB' not in p and 'DB' not in p or 'AB' in p and not p.get('_inner')): continue
        for m in re.finditer(r'(\w+)<([^>]*)>',v):
            k=COSTS.get(m.group(1)); a=m.group(2).split('/')
            if k=='counter': o.append((k,num(f,a[0]),a[1].upper()))
            elif k: o.append((k,'all' if len(a)>1 and a[1]=='Hand' else num(f,a[0]),'else' if k not in('damage',) else '-'))
    return o
def forge_feats(f,p):
    a=API(p); o=cost_feats(f,p)
    if a=='Draw': o.append(('draw',num(f,p.get('NumCards')),who(p)))
    elif a=='GainLife': o.append(('gain',num(f,p.get('LifeAmount')),who(p)))
    elif a=='LoseLife': o.append(('lose',num(f,p.get('LifeAmount')),who(p)))
    elif a=='Mill': o.append(('mill',num(f,p.get('NumCards')),who(p)))
    elif a=='Scry': o.append(('scry',num(f,p.get('ScryNum')),'you'))
    elif a=='Surveil': o.append(('surveil',num(f,p.get('Amount')),'you'))
    elif a in('DealDamage','DamageAll','EachDamage'): o.append(('damage',num(f,p.get('NumDmg')),'-'))
    elif a in('PutCounter','PutCounterAll'): o.append(('counter',num(f,p.get('CounterNum')),p.get('CounterType','P1P1').upper()))
    elif a=='Token': 
        for t in p.get('TokenScript','').split(','): o.append(('token',num(f,p.get('TokenAmount')),'-'))
    elif a=='Discard' : o.append(('discard',num(f,p.get('NumCards')),who(p)) if p.get('Mode','TgtChoose')!='Hand' else ('discard','all',who(p)))
    elif a in('Destroy','DestroyAll'): o.append(('destroy','-','-'))
    elif a in('Tap','TapAll') and p.get('ETB')!='True': o.append(('tap','-','-'))
    elif a in('Untap','UntapAll'): o.append(('untap','-','-'))
    elif a=='Counter': o.append(('countersp','-','-'))
    elif a=='Fight': o.append(('fight','-','-'))
    elif a=='Proliferate': o.append(('proliferate','-','-'))
    elif a=='GainControl' and p.get('Untap')=='True': o.append(('untap','-','-'))
    elif a in('Pump','PumpAll') and ('NumAtt' in p or 'NumDef' in p):
        A=num(f,p.get('NumAtt'),'0').split('|'); D=num(f,p.get('NumDef'),'0').split('|'); neg=lambda v,k:('-' if p.get(k,'').startswith('-') and v!='var' and v!='0' and not v.startswith('-') else '')+v
        for i in range(max(len(A),len(D))): o.append(('pump',neg(A[i%len(A)],'NumAtt')+'/'+neg(D[i%len(D)],'NumDef'),'-'))
    return o
def onum(a):
    if a is None: return '1'
    if isinstance(a,int): return str(a)
    return 'var'
def owho(r):
    if not isinstance(r,dict): return 'you'
    k=r.get('ref')
    if k=='you': return 'you'
    if k=='target': return 'target'
    if k=='each_player': return 'all'
    if k=='players': return {'opponents':'opps','each_opponent':'opps','each':'all','all':'all'}.get(r.get('who') or r.get('which'),'?'+json.dumps(r))
    return 'else'
CT={'+1/+1':'P1P1','-1/-1':'M1M1','+2/+2':'P2P2','-0/-1':'M0M1','+0/+1':'P0P1','+1/+0':'P1P0','-1/-0':'M1M0','-2/-1':'M2M1','-0/-2':'M0M2','+1/+2':'P1P2'}
def our_feats(n):
    t=n.get('type'); o=[]
    if t=='wheel': return [('draw','var','else'),('discard','all','else')]
    if t=='draw': o.append(('draw',onum(n.get('amount')),owho(n.get('who'))))
    elif t=='gain_life': o.append(('gain',onum(n.get('amount')),owho(n.get('who'))))
    elif t=='lose_life': o.append(('lose',onum(n.get('amount')),owho(n.get('who'))))
    elif t=='mill': o.append(('mill',onum(n.get('amount')),owho(n.get('who'))))
    elif t=='scry': o.append(('scry',onum(n.get('amount')),'you'))
    elif t=='surveil': o.append(('surveil',onum(n.get('amount')),'you'))
    elif t=='deal_damage': o.append(('damage',onum(n.get('amount')),'-'))
    elif t=='add_counters': o.append(('counter',onum(n.get('amount')),CT.get(n.get('counter'),str(n.get('counter')).upper().replace(' ',''))))
    elif t=='create_token': o.append(('token',onum(n.get('amount')),'-'))
    elif t=='discard': o.append(('discard','all' if n.get('all') else onum(n.get('amount')),owho(n.get('who'))))
    elif t=='destroy': o.append(('destroy','-','-'))
    elif t in('double_power','double_pt','double'): o.append(('pump','var/0','-'))
    elif t=='tap': o.append(('tap','-','-'))
    elif t=='untap': o.append(('untap','-','-'))
    elif t=='counter': o.append(('countersp','-','-'))
    elif t=='fight': o.append(('fight','-','-'))
    elif t=='proliferate': o.append(('proliferate','-','-'))
    elif t=='modify' and ('power' in n or 'toughness' in n): o.append(('pump',onum(n.get('power',0))+'/'+onum(n.get('toughness',0)),'-'))
    return o
def walk(n,o):
    if isinstance(n,list):
        for x in n: walk(x,o)
    elif isinstance(n,dict):
        o+=our_feats(n)
        for k,v in n.items():
            if k in('cond','condition','trigger'): continue
            if k=='token' and n.get('type')=='create_token': continue
            if k=='abilities' and 'id' in n and n['id'] not in('granted','quoted','ability'): continue
            walk(v,o)
tally=collections.Counter(); rows=[]; same=0; n=0; miss=[]
for c in db['cards']:
    if c['automation']!='full': continue
    for face in c['faces']:
        g=F.get(face['name'])
        if not g: miss.append(face['name']); continue
        f=g[0]; n+=1
        fe=[]
        seen=set()
        for p in f.A+f.T+f.R+f.S+[{'K':k} for k in f.K]:
            for q in forge.chain(f,p,0,seen): fe+=forge_feats(f,q)
        ou=[]
        walk([a for a in face.get('abilities',[])],ou)
        for k in face.get('keywords',[]): pass
        x=[]
        ex=[]
        for e in fe: ex+=[(e[0],v,e[2]) for v in str(e[1]).split('|')]
        for e in ex: x+= [(e[0],e[1],'you'),(e[0],e[1],'target')] if e[2]=='you+target' else [e]
        A,B=set(x),set(ou)
        near=lambda e,S: e in S or any(e[0]==q[0] and e[1]==q[1] and ('else' in(e[2],q[2])) for q in S)
        dA={e for e in A if not near(e,B)}; dB={e for e in B if not near(e,A)}
        if not dA and not dB: same+=1; continue
        kinds=sorted({x[0] for x in dA|dB})
        for k in kinds: tally[k]+=1
        rows.append((face['name'],sorted(dA,key=str),sorted(dB,key=str),face.get('oracle','')))
if __name__=='__main__':
    print(n,'faces;',same,'the same;',len(miss),'not in the reference'); print(tally.most_common())
    for r in rows:
        W=WANT.split(',') if WANT else []
        if W and not any(x[0] in W for x in r[1]+r[2]): continue
        P=lambda l:' '.join(':'.join(x) for x in l if not W or x[0] in W) or '-'
        print(r[0],'| ref',P(r[1]),'| ours',P(r[2]),'|',r[3].replace('\n',' // ')[:400])

"""Activation costs ("cost") and restrictions ("act"), thresholds ("cond"), durations ("until")."""
import sys,json,gzip,re,collections,os
import forge
from targets import num
F=forge.cards(); d=json.load(gzip.open(sys.argv[1])); MODE=sys.argv[2]
API=lambda p:p.get('SP') or p.get('AB') or p.get('DB') or p.get('ST')
def cmpn(op,n):
    n=int(n)
    if op=='GT': return ('GE',n+1)
    if op=='LT': return ('LE',n-1)
    if op=='EQ' and n==0: return ('LE',0)
    if op=='NE' and n==0: return ('GE',1)
    return (op,n)
def ref(f,ps):
    o=set()
    if MODE=='cond':
        for q in ps:
            for k,v in q.items():
                if k in('PresentCompare','PresentCompare2','ConditionCompare','SVarCompare','ConditionSVarCompare','LifeAmount','ActivatorThisTurnCast','ConditionLifeAmount'):
                    m=re.fullmatch(r'(GE|LE|GT|LT|EQ|NE)(\w+)',v)
                    if m:
                        n=m.group(2)
                        if not n.isdigit():
                            n=num(f,n)
                        if n.isdigit(): o.add(cmpn(m.group(1),n))
    if MODE=='until':
        for q in ps:
            a=API(q)
            if a in('Pump','PumpAll','Animate','AnimateAll','Effect','GainControl','Protection','Debuff','PermanentState','ProtectionAll','Clone','DebuffAll','MustBlock','MustAttack','Goad','Fog','PreventDamage'):
                v=q.get('Duration') or q.get('LoseControl')
                if a=='Goad': continue
                o.add({'UntilYourNextTurn':'your_next_turn','UntilEndOfCombat':'end_of_combat','Permanent':'permanent',None:'eot' if a not in('GainControl',) else 'permanent','EOT':'eot','UntilUntaps':'untaps','UntilYourNextUpkeep':'your_next_upkeep','UntilHostLeavesPlay':'source','UntilLeavesPlay':'source','AsLongAsControl':'source','AsLongAsInPlay':'source','LeavesPlay':'source','UntilTheEndOfYourNextTurn':'end_of_your_next_turn','UntilLoseControlOfHost':'source','LoseControl':'source','Untap':'tapped','UntilHostLeavesPlayOrEOT':'eot'}.get(v,v))
    if MODE=='act':
        for q in f.A:
            if 'AB' not in q: continue
            s=set()
            if q.get('SorcerySpeed')=='True': s.add('sorcery')
            if q.get('ActivationLimit'): s.add('limit'+q['ActivationLimit'])
            if q.get('GameActivationLimit'): s.add('once')
            if q.get('PlayerTurn')=='True': s.add('yourturn')
            if q.get('ActivationPhases'): s.add('phase')
            if q.get('Exhaust'): s.add('once')
            if q.get('PowerUp'): s.add('once')
            if q.get('Activator'): s.add('any')
            if q.get('IsPresent') or q.get('CheckSVar') or q.get('Activation'): s.add('cond')
            if q.get('ActivationZone') and q['ActivationZone']!='Battlefield': s.add('z:'+q['ActivationZone'].lower())
            if q.get('Planeswalker')=='True': continue
            o.add(' '.join(sorted(s)))
    if MODE=='cost':
        for q in f.A:
            if 'AB' not in q or q.get('Planeswalker')=='True': continue
            o.add(costr(f,q.get('Cost','')))
    return o
def costr(f,c):
    out=[]; m=re.findall(r'\w+<[^>]*>|\S+',c)
    for t in m:
        if t in('T',): out.append('T')
        elif t in('Q',): out.append('Q')
        elif t=='0': pass
        elif re.fullmatch(r'\d+',t): out.append('{'+t+'}')
        elif re.fullmatch(r'[WUBRGCSXP2/]+',t): out.append('{'+(t if len(t)==1 else '/'.join(t) if '/' not in t else t)+'}')
        elif '<' in t:
            k,a=t[:-1].split('<'); a=a.split('/')
            n=num(f,a[0])
            K={'Sac':'sac','PayLife':'life','Discard':'discard','SubCounter':'uncounter','AddCounter':'addcounter','ExileFromGrave':'exgy','ExileFromHand':'exhand','Exile':'exbf','Return':'return','tapXType':'tapother','untapYType':'untapother','Mill':'mill','Reveal':'reveal','PayEnergy':'energy','Draw':'draw','ExileFromTop':'extop','RemoveAnyCounter':'uncounter','Unattach':'unattach','CollectEvidence':'evidence','Forage':'forage','Exert':'exert','PutCardToLibFromGrave':'togylib','Behold':'behold','Blight':'blight','ExileSameGrave':'exgy','ExileAnyGrave':'exgy'}.get(k,k)
            tgt=a[1] if len(a)>1 else ''
            if K in('sac','exgy','exbf','discard','return') and tgt.split(';')[0]=='CARDNAME': out.append(K+':self')
            else: out.append(K+':'+n)
        else: out.append(t.lower())
    return ' '.join(sorted(out))
def ourcost(a):
    c=a.get('cost',{}); out=[]
    if c.get('tap'): out.append('T')
    if c.get('untap'): out.append('Q')
    for x in re.findall(r'\{[^}]*\}',c.get('mana','')):
        if x!='{0}': out.append(x)
    for o in c.get('other',[]):
        t=o['type']; n=o.get('amount',1); n=str(n) if isinstance(n,int) else 'var'
        K={'sacrifice_self':'sac:self','sacrifice':'sac:'+n,'pay_life':'life:'+n,'discard':'discard:'+n,'remove_counters_self':'uncounter:'+n,'remove_counters':'uncounter:'+n,'exile_self':'exgy:self' if a.get('zone')=='graveyard' else 'exbf:self','exile_cards':('exhand:' if o.get('from')=='hand' else 'exgy:')+n,'discard_self':'discard:self','return':'return:'+n,'tap_creatures':'tapother:'+n,'return_permanents':'return:'+n,'exile_self_battlefield':'exbf:self','put_counters_self':'addcounter:'+n,'exert_self':'exert:'+n,'collect_evidence':'evidence:'+n,'exile_self_hand':'exhand:1','return_self':'return:self','tap_others':'tapother:'+n,'tap':'tapother:'+n,'add_counters_self':'addcounter:'+n,'mill':'mill:'+n,'energy':'energy:'+n,'pay_energy':'energy:'+n}.get(t,t+':'+n)
        out.append(K)
    return ' '.join(sorted(out))
def walk(n,o):
    if isinstance(n,list): [walk(x,o) for x in n]
    elif isinstance(n,dict):
        if n.get('id') and 'abilities' in n and n['id']!='ability': return
        if MODE=='cond':
            if n.get('type') in('count','graveyard','this_turn','life','counters','hand','library','amount','event_amount','entered_this_turn','opponents','class_level','dies_this_turn','happened','domain','devotion','mana_spent','attacked_this_turn') or 'min' in n or 'max' in n:
                if n.get('type') not in('dig',) and 'options' not in n:
                    for k,op in(('min','GE'),('max','LE'),('exactly','EQ')):
                        if isinstance(n.get(k),int): o.add(cmpn(op,n[k]))
            if n.get('type')=='amount' and isinstance(n.get('n'),int): o.add(cmpn(n['op'].upper(),n['n']))
            if n.get('type')=='graveyard' and isinstance(n.get('n'),int): o.add(cmpn(n.get('op','ge').upper(),n['n']))
            if isinstance(n.get('nth'),int): o.add(('EQ',n['nth']))
        if MODE=='until':
            t=n.get('type')
            if t in('modify','gain_control','become_copy','player_effect','prevent','turn_trigger'):
                u=n.get('until'); o.add({None:'permanent' if t=='gain_control' or t=='become_copy' else 'eot','source_controlled':'source','source_leaves':'source','while_source':'source'}.get(u,u) if not isinstance(u,dict) else 'source')
        for k,v in n.items():
            if k=='token': continue
            walk(v,o)
G=collections.defaultdict(list); n=same=0
for c in d['cards']:
    if c['automation']!='full': continue
    for face in c['faces']:
        g=F.get(face['name'])
        if not g: continue
        f=g[0]; n+=1; seen=set(); ps=[]
        for p in f.A+f.T+f.R+f.S+[{'K':k} for k in f.K]: ps+= [p]+forge.chain(f,p,0,seen)
        A=ref(f,ps); B=set()
        if MODE in('cond','until'): walk(face.get('abilities',[]),B)
        elif MODE=='cost': 
            for a in face.get('abilities',[]):
                if a.get('kind')=='activated' and 'loyalty' not in a and not any(o.get('type')=='loyalty' for o in a.get('cost',{}).get('other',[])): B.add(ourcost(a))
        elif MODE=='act':
            for a in face.get('abilities',[]):
                if a.get('kind')!='activated' or a.get('loyalty') is not None or any(o.get('type')=='loyalty' for o in a.get('cost',{}).get('other',[])): continue
                s=set()
                if a.get('timing')=='sorcery': s.add('sorcery')
                if a.get('oncePerTurn') or a.get('limit'): s.add('limit'+str(a.get('limit',1)))
                if a.get('once') or a.get('exhaust'): s.add('once')
                if a.get('activateIf'): s.add('cond')
                if a.get('zone') and a['zone']!='battlefield': s.add('z:'+a['zone'])
                if a.get('who') or a.get('anyPlayer'): s.add('any')
                for k in a:
                    if k not in('kind','text','cost','effects','targets','mana','timing','oncePerTurn','limit','once','exhaust','activateIf','zone','modes','costModifier','condition','who','anyPlayer','gate'): s.add('?'+k)
                B.add(' '.join(sorted(s)))
        if A==B: same+=1; continue
        a,b=A-B,B-A
        G['ref '+' ; '.join(sorted(map(str,a)))+' | ours '+' ; '.join(sorted(map(str,b)))].append((face['name'],face.get('oracle','').replace('\n',' // ')))
print(n,same,'groups',len(G))
T=int(os.environ.get('W','170'))
for k,v in sorted(G.items(),key=lambda x:-len(x[1])): print(len(v),k,'::',' ; '.join(x[0] for x in v[:3]),'|',v[0][1][:T] if len(v)<3 else '')

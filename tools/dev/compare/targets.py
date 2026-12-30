"""Whom a card can target: every word of every target ("words"), and how many ("num")."""
import sys,json,gzip,re,collections
import forge
from effects import num
if __name__=='__main__': F=forge.cards(); db=json.load(gzip.open(sys.argv[1]))
MAIN={'Creature','Artifact','Permanent','Planeswalker','Enchantment','Land','Instant','Sorcery','Battle','Card','Player','Opponent','Any','Emblem','Kindred'}
COL={'White':'W','Blue':'U','Black':'B','Red':'R','Green':'G'}
SUPER={'Legendary','Basic','Snow','World'}
def fq(f,x):
    neg=False
    if x.startswith('!'): neg=True; x=x[1:]
    if x.startswith('non') and x[3:4].isupper(): neg=True; x=x[3:]
    n='!' if neg else ''
    if x in COL: return n+'col:'+COL[x]
    if x=='YouCtrl': return n+'you'
    if x=='OppCtrl': return n+'opp'
    if x=='YouDontCtrl': return 'notyou'
    if x=='YouOwn': return n+'own'
    if x=='OppOwn': return n+'oppown'
    if x=='YouDontOwn': return '!own'
    if x in('Other','StrictlyOther'): return 'other'
    if x in('attacking','blocking','tapped','untapped','token'): 
        if x=='untapped': return ('' if neg else '!')+'tapped'
        return n+x
    m=re.fullmatch(r'(cmc|power|toughness)(LE|GE|LT|GT|EQ|NE)(.*)',x)
    if m:
        v=num(f,m.group(3)); op=m.group(2)
        if v.lstrip('-').isdigit():
            if op=='LT': op,v='LE',str(int(v)-1)
            if op=='GT': op,v='GE',str(int(v)+1)
        return f'{m.group(1)}{op if v!="var" else op[0]+"?" if op in("LT","GT") else op}{v}'
    m=re.fullmatch(r'with(out)?(.*)',x)
    if m and m.group(2)[:1].isupper(): return ('!' if m.group(1) else n)+'kw:'+m.group(2).lower().replace(' ','_')
    if x in SUPER: return n+'sup:'+x
    if x in MAIN: return n+x
    if x=='MultiColor': return n+'multi'
    if x=='Colorless': return n+'colorless'
    if x=='MonoColor': return n+'mono'
    if x=='Historic': return n+'historic'
    if x=='IsCommander': return n+'commander'
    if x.startswith('counters_GE'): 
        a=x.split('_'); return n+'ctr:'+a[2]
    if x=='HasCounters': return n+'ctr:any'
    if x in('wasDealtDamageThisTurn',): return n+'damaged'
    if x=='ThisTurnEntered': return n+'entered'
    if x.startswith('ControlledBy') : 
        return 'ctl:'+('def' if 'Defending' in x else 'x')
    if x in('DefenderCtrl','DefendingPlayerCtrl'): return 'ctl:def'
    if x.startswith('OwnedBy'): return 'ownby'
    if x=='inZoneStack': return 'z:stack'
    if x=='inZoneBattlefield': return ''
    if x in('blockingSource','blockedBySource','blockingSourceLKI','blockedBySourceLKI'): return 'vs-src'
    if x=='ChosenType': return n+'chosenType'
    if re.fullmatch(r'[A-Z][A-Za-z\'-]+',x) : return n+'sub:'+x
    return n+x
def fval(f,v):
    """Every word of every alternative; the base types."""
    out=set()
    for alt in v.split(','):
        b,_,r=alt.partition('.')
        b=b.strip()
        if b in MAIN: out.add(b)
        else: out.add('sub:'+b)
        for x in r.split('+'):
            if x: out.add(fq(f,x))
    out.discard('')
    return out
def tidy(s):
    s=set(s)
    if 'Card' in s: s.discard('Card')
    if s&{'opp','you','notyou'} and 'x' in s: pass
    # "target creature" and a subtype: the type is implied
    if any(x.startswith('sub:') for x in s): s-={'Creature','Permanent','Artifact','Land','Enchantment'}
    s.discard('Permanent')
    if 'Opponent' in s: s.discard('Player')
    if 'Any' in s: s={'Any'}|(s-{'Creature','Planeswalker','Player','Battle'})
    return frozenset(s)
OPS={'le':'LE','ge':'GE','lt':'LT','gt':'GT','eq':'EQ'}
def our(flt):
    o=set()
    for k,v in (flt or {}).items():
        if k=='types' or k=='allTypes': o|=set(v) if isinstance(v,list) else {str(v)}
        elif k=='notTypes': o|={'!'+x for x in v}
        elif k=='subtypes' or k=='allSubtypes': o|={'sub:'+x for x in v}
        elif k=='notSubtypes': o|={'!sub:'+x for x in v}
        elif k=='supertypes': o|={'sup:'+x for x in v}
        elif k=='notSupertypes': o|={'!sup:'+x for x in v}
        elif k=='colors' or k=='allColors': o|={'col:'+x for x in v}
        elif k=='notColors': o|={'!col:'+x for x in v}
        elif k=='controller': o.add({'you':'you','opponent':'opp','not_you':'notyou','defending':'ctl:def'}.get(v,str(v)))
        elif k=='owner': o.add({'you':'own','opponent':'oppown'}.get(v,str(v)))
        elif k=='other': o.add('other') if v else None
        elif k=='combat': o|={'attacking','blocking'} if v in('attacking_or_blocking','either','any') else {str(v)}
        elif k in('manaValue','power','toughness') and isinstance(v,dict) and 'n' in v:
            n=v['n']; op=OPS[v['op']]; key={'manaValue':'cmc'}.get(k,k)
            if isinstance(n,int):
                if op=='LT': op,n='LE',n-1
                if op=='GT': op,n='GE',n+1
                o.add(f'{key}{op}{n}')
            else: o.add(f'{key}{op if op not in("LT","GT") else op[0]+"?"}var')
        elif k=='keywords': o|={'kw:'+x.split(':')[0] for x in v}
        elif k=='notKeywords': o|={'!kw:'+x.split(':')[0] for x in v}
        elif k=='tapped': o.add('tapped' if v else '!tapped')
        elif k=='token': o.add('token' if v else '!token')
        elif k=='zone': 
            if v=='stack': o.add('z:stack')
            elif v!='battlefield': o.add('z:'+str(v))
        elif k=='anyOf':
            for x in v: o|=our(x)
        elif k=='counter':
            if isinstance(v,dict): v=v.get('counter')  # {counter, min}
            o.add('ctr:'+{'+1/+1':'P1P1','-1/-1':'M1M1'}.get(v,str(v).upper()))
        elif k=='controlledBy': o.add('ctl:x')
        elif k=='ownedBy': o.add('ownby')
        elif k=='powerBelowSource': o.add('powerL?var')
        elif k=='damagedThisTurn': o.add('damaged')
        elif k=='enteredThisTurn': o.add('entered')
        elif k=='historic': o.add('historic' if v else '!historic')
        elif k=='multicolored': o.add('multi' if v else '!multi')
        elif k=='monocolored': o.add('mono')
        elif k=='colorless': o.add('colorless' if v else '!colorless')
        elif k=='commander': o.add('commander' if v else '!commander')
        elif k=='combatWithSource': o.add('vs-src')
        elif k=='chosenType': o.add('chosenType')
        else: o.add(k)
    return o
def ftargets(f,q):
    v=q.get('ValidTgts')
    if not v: return []
    s=fval(f,v)
    z=q.get('TgtZone') or (q.get('Origin') if (q.get('SP') or q.get('AB') or q.get('DB'))in('ChangeZone','ChangeZoneAll') else None)
    if z=='Graveyard': s.add('z:graveyard')
    elif z=='Exile': s.add('z:exile')
    elif z=='Stack' or q.get('TargetType') or (q.get('SP') or q.get('AB') or q.get('DB'))in('Counter','CopySpellAbility','ChangeTargets'): s.add('z:stack')
    lo=q.get('TargetMin'); hi=q.get('TargetMax')
    lo=num(f,lo) if lo else '1'; hi=num(f,hi) if hi else '1'
    return [(tidy(s),lo+'-'+hi)]
def otargets(t):
    w=t.get('what'); s=our(t.get('filter'))
    if w=='player': s.add('Opponent' if t.get('player')=='opponent' else 'Player')
    elif w=='any': s.add('Any')
    elif w not in('object',): s.add('Creature' if w=='creature' else 'w:'+str(w))
    if t.get('player') and w!='player': s.add('Opponent' if t['player']=='opponent' else 'Player')
    if w in('spell','ability'): s.add('z:stack')
    n=t.get('count',1); hi=str(n) if isinstance(n,int) else 'var'
    if t.get('countX') or t.get('countAmount') : hi='var'
    lo='0' if t.get('upTo') else hi
    if t.get('min') is not None: lo=str(t['min'])
    return (tidy(s),lo+'-'+hi)
def owalk(n,o):
    if isinstance(n,list): [owalk(x,o) for x in n]
    elif isinstance(n,dict):
        if n.get('id') and 'abilities' in n and n['id'] not in('ability',): return
        if isinstance(n.get('targets'),list):
            for t in n['targets']:
                if isinstance(t,dict): o.append(otargets(t))
        for k,v in n.items():
            if k=='token' : continue
            owalk(v,o)
if __name__=='__main__':
    MODE=sys.argv[2] if len(sys.argv)>2 else 'words'
    G=collections.defaultdict(list); n=same=0
    for c in db['cards']:
        if c['automation']!='full': continue
        for face in c['faces']:
            g=F.get(face['name'])
            if not g: continue
            f=g[0]; n+=1; fe=[]; seen=set()
            for p in f.A+f.T+f.R+f.S+[{'K':k} for k in f.K]:
                for q in forge.chain(f,p,0,seen): fe+=ftargets(f,q)
            ou=[]; owalk(face.get('abilities',[]),ou)
            if MODE=='words': A={x[0] for x in fe}; B={x[0] for x in ou}
            else: A={x[1] for x in fe}; B={x[1] for x in ou}
            if A==B: same+=1; continue
            a,b=A-B,B-A
            if MODE=='words':
                sa=set().union(*a) if a else set(); sb=set().union(*b) if b else set()
                key='ref+ '+' '.join(sorted(sa-sb))+' | ours+ '+' '.join(sorted(sb-sa))
                if not (a and b): key=('only ref: ' if a else 'only ours: ')+' ; '.join(' '.join(sorted(x)) for x in (a or b))
            else: key=f'{sorted(a)} {sorted(b)}'
            G[key].append((face['name'],face.get('oracle','').replace('\n',' // ')))
    print(n,same)
    for k,v in sorted(G.items(),key=lambda x:-len(x[1])): print(len(v),k,'::',' ; '.join(x[0] for x in v[:4]))
    if len(sys.argv)>3:
        print('=====')
        for pat in sys.argv[3:]:
            for k,v in G.items():
                if pat==k:
                    print('##',k)
                    for x in v: print('  ',x[0],'|',x[1][:int(__import__('os').environ.get('W','260'))])

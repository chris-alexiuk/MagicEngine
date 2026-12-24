"""What a card's triggers wait for."""
import sys,json,gzip,re,collections,os
import forge
from targets import fval,tidy,our,num
if __name__=='__main__': F=forge.cards(); db=json.load(gzip.open(sys.argv[1]))
STEP={'Upkeep':'upkeep','Draw':'draw','Main1':'main1','Main2':'main2','BeginCombat':'beginning_of_combat','EndCombat':'end_of_combat','End of Turn':'end','Declare Attackers':'declare_attackers','Declare Blockers':'declare_blockers','Untap':'untap','Cleanup':'cleanup','Main':'main1','Main1,Main2':'main'}
def subj(f,v):
    if v is None: return frozenset({'*'})
    s=set(fval(f,v))
    t=set()
    for x in s:
        if x in('sub:Self','sub:StrictlySelf'): t.add('self')
        elif x in('sub:EnchantedBy','sub:EquippedBy','sub:AttachedBy','AttachedBy','sub:FortifiedBy'): t.add('attached')
        elif x=='notyou' : t.add('opp')
        else: t.add(x)
    if 'self' in t or 'attached' in t:
        # "Creature.Self,Creature.Other+YouCtrl"
        pass
    t=set(tidy(t)); 
    if t&{'self','attached'} and not (t&{'other','you','opp'}): t&={'self','attached'}
    return frozenset(t) or frozenset({'*'})
def P(v): return {'You':'you','Player.You':'you','Opponent':'opp','Player.Opponent':'opp','Player':'any','Player.Other':'opp',None:'any','Player.EnchantedBy':'enchanted','Player.EnchantedController':'encctl','Player.Chosen':'chosen','Player.Active':'active','Player.NonActive':'nonactive'}.get(v,v)
def ref(f,t):
    m=t.get('Mode'); o=t.get('Origin'); d=t.get('Destination'); v=t.get('ValidCard') or t.get('ValidCards')
    e=None; who=None
    if m in('ChangesZone','ChangesZoneAll'):
        if d=='Battlefield': e='enters'
        elif o=='Battlefield' and d=='Graveyard': e='dies'
        elif o=='Battlefield': e='leaves'
        elif d=='Graveyard': e='to_gy'
        elif o=='Graveyard': e='from_gy'
        else: e=f'{o}>{d}'
        s=subj(f,v)
        return [(e,s)]
    if m=='Attacks':
        s=subj(f,v); a=t.get('Attacked')
        return [('attacks',s|({'alone'} if t.get('Alone') else set())|({'@'+P(a)} if a and a not in('Player,Planeswalker','Player,Planeswalker,Battle') else set()))]
    if m=='Phase':
        out=[]
        for p in (t.get('Phase') or '').split(','): out.append(('phase',frozenset({STEP.get(p,p),P(t.get('ValidPlayer'))})))
        return out
    if m in('SpellCast','SpellCastOrCopy'):
        s=set(subj(f,v)); w=P(t.get('ValidActivatingPlayer'))
        s-={'*','you','z:stack'}; s.add('by:'+str(w))
        if 'opp' in s: s.discard('opp'); s.discard('by:any'); s.add('by:opp')
        n=t.get('ActivatorThisTurnCast'); 
        if n: s.add('nth'+n)
        if t.get('TargetsValid'): s.add('targets')
        return [('cast',frozenset(s))]
    if m in('DamageDone',):
        a=set(subj(f,t.get('ValidSource'))); b=t.get('ValidTarget')
        if b and 'Self' in b: return [('dealt_damage',frozenset({'self'}))]
        s={'src:'+x for x in a}
        if b: s|={'to:'+x for x in subj(f,b)}
        return [('combat_damage' if t.get('CombatDamage')=='True' else 'damage',frozenset(s))]
    if m in('AttackersDeclared','AttackersDeclaredOneTarget'): return [('you_attack',frozenset({P(t.get('AttackingPlayer'))}))]
    if m=='Drawn': 
        return [('draw',frozenset({'nth'+t['Number']} if t.get('Number') else set())|frozenset(subj(f,v) if v else {P(t.get('ValidPlayer'))}))]
    if m=='Blocks': return [('blocks',subj(f,v))]
    if m in('AttackerBlocked','AttackerBlockedByCreature'): return [('blocked',subj(f,v))]
    if m=='AttackerUnblocked': return [('unblocked',subj(f,v))]
    if m=='TurnFaceUp': return [('faceup',subj(f,v))]
    if m=='BecomesTarget': return [('target',subj(f,t.get('ValidTarget')))]
    if m=='Sacrificed': return [('sacrificed',frozenset(set(subj(f,v))|({P(t.get('ValidPlayer'))} if t.get('ValidPlayer') else set())))]
    if m=='Taps': return [('taps',subj(f,v))]
    if m=='Untaps': return [('untaps',subj(f,v))]
    if m=='LifeGained': return [('gain',frozenset({P(t.get('ValidPlayer'))}))]
    if m in('LifeLost','LifeLostAll'): return [('lose',frozenset({P(t.get('ValidPlayer'))}))]
    if m in('Discarded','DiscardedAll'): return [('discard',subj(f,v) if v else frozenset({P(t.get('ValidPlayer'))}))]
    if m=='Cycled': return [('cycle',frozenset({'*'}))]
    return []
def osub(s):
    if not isinstance(s,dict): return frozenset({'*'})
    r=s.get('ref')
    if r=='self': return frozenset({'self'})
    if r=='attached': return frozenset({'attached'})
    if r=='all': 
        t=our(s.get('filter'))
        if 'notyou' in t: t.discard('notyou'); t.add('opp')
        return tidy(t) or frozenset({'*'})
    return frozenset({'r:'+str(r)})
W={'you':'you','opponent':'opp','each_opponent':'opp','any':'any','each':'any','each_player':'any','opponents':'opp','enchanted_player':'enchanted','enchanted':'enchanted','each_other':'opp'}
def ours(t):
    k=t['type']
    if k=='either': return [x for y in t['of'] for x in ours(y)]
    if k in('enters',): return [('enters',osub(t.get('subject')))]
    if k in('dies',): return [('dies',osub(t.get('subject')))]
    if k=='leaves': return [('leaves',osub(t.get('subject')))]
    if k=='put_into_graveyard': return [('to_gy',osub(t.get('subject')))]
    if k=='attacks': return [('attacks',osub(t.get('subject'))|({'alone'} if t.get('alone') else set())|({'@you'} if t.get('defender')=='you' else {'@opp'} if t.get('defender')=='opponent' else {'@'+json.dumps(t['defender'])} if t.get('defender') else set()))]
    if k=='phase': return [('phase',frozenset({t['step'],W.get(t['whose'],t['whose'])}))]
    if k=='cast':
        s=set() if not t.get('self') else {'self'}
        s|=our(t.get('filter')) ; s=set(tidy(s)); w=t['who']; s.add('by:'+(W.get(w,str(w)) if isinstance(w,str) else 'r'))
        if t.get('nth'): s.add('nthEQ'+str(t['nth']))
        if t.get('targets'): s.add('targets')
        s-={'*','z:stack'}
        return [('cast',frozenset(s))]
    if k in('deals_combat_damage','deals_damage'):
        s={'src:'+x for x in osub(t.get('subject'))}; to=t.get('to')
        if to:
            if isinstance(to,str): s.add('to:'+to)
            elif isinstance(to,dict): s|={'to:'+x for x in (osub(to) if to.get('ref') in('all','self','attached') else {json.dumps(to)})}
        return [('combat_damage' if k=='deals_combat_damage' or t.get('combat') else 'damage',frozenset(s))]
    if k=='combat_damage_batch': return [('combat_damage',frozenset({'src:'+x for x in tidy(our(t['filter']))}|{'to:'+json.dumps(t.get('to'))}))]
    if k=='dealt_damage': return [('dealt_damage',osub(t.get('subject')))]
    if k=='you_attack': return [('you_attack',frozenset({'opp' if t.get('opponent') else 'any' if t.get('anyone') else 'you'}))]
    if k=='draw': 
        w=t['who']; return [('draw',frozenset({W.get(w,str(w))}|({'nth'+str(t['nth'])} if t.get('nth') else set())))]
    if k=='blocks': return [('blocks',osub(t.get('subject')))]+([('blocked',osub(t.get('subject')))] if t.get('orBlocked') else [])
    if k=='becomes_blocked': return [('blocked',osub(t.get('subject')))]
    if k=='unblocked': return [('unblocked',osub(t.get('subject')))]
    if k=='turned_face_up': return [('faceup',osub(t.get('subject')))]
    if k=='becomes_target': return [('target',osub(t.get('subject')))]
    if k=='sacrificed':
        s=set(tidy(our(t.get('filter')))) or {'*'}; 
        if t.get('self'): s={'self'}
        if t.get('other'): s.add('other')
        s.add({'opponent':'opp','any':'any'}.get(t.get('who'),'you') if not t.get('self') else 'self')
        return [('sacrificed',frozenset(s))]
    if k=='becomes_tapped': return [('untaps' if t.get('untapped') else 'taps',osub(t.get('subject')))]
    if k=='gain_life': return [('gain',frozenset({W.get(t['who'],str(t['who']))}))]
    if k=='lose_life': return [('lose',frozenset({W.get(t['who'],str(t['who']))}))]
    if k=='discard': return [('discard',tidy(our(t.get('filter')))|{'own' if t['who']=='you' else 'oppown' if t['who']=='opponent' else str(t['who'])})]
    return []
if __name__=='__main__':
    G=collections.defaultdict(list); n=same=0; per=collections.Counter()
    for c in db['cards']:
        if c['automation']!='full': continue
        for face in c['faces']:
            g=F.get(face['name'])
            if not g: continue
            f=g[0]; n+=1
            A=set(); 
            for t in f.T: A|=set(ref(f,t))
            B=set()
            for a in face.get('abilities',[]):
                if a.get('kind')=='triggered': B|=set(ours(a['trigger']))
            if A==B: same+=1; continue
            def nz(x):
                e,w=x; w=set(w)
                if 'orSource' in w: w.discard('orSource'); w|={'self','other'}
                if 'self' in w and 'you' in w and e in('enters','dies','attacks','leaves','to_gy'): w.add('other')
                w={y.replace('wasCastFrom','from').replace('ctr:ANY','ctr:any') for y in w}
                M={'to:Player':'to:player','to:Opponent':'to:opp','to:opponent':'to:opp','to:Creature':'to:creature','to:sub:You':'to:you','src:Emblem':None,'xInCost':'hasXCost','sub:ChosenColor':'chosenColor','sub:AdventureCard':'hasAdventure','to:Planeswalker':None,'to:Battle':None,'to:player_or_planeswalker':'to:player','to:player_or_battle':'to:player','Permanent':None,'encctl':'attached_controller','You.descended':'you'}
                w={M.get(y,y) for y in w}-{None}
                if e=='sacrificed': w-={'*'}; w-={'you','any'}; 
                if e in('discard','draw'): w={ {'oppown':'opp','own':'you'}.get(y,y) for y in w}
                if e=='you_attack': w=set()
                if e=='cast' and 'self' in w: w={'self'}
                if e in('combat_damage','damage'): e='dmg'
                w={y for y in w if 'null' not in y} 
                return (e,frozenset(w))
            A={nz(x) for x in A if x[0] not in('cycle','from_gy')}; B={nz(x) for x in B}
            if A==B: same+=1; continue
            for e in {x[0] for x in A|B}:
                a={x[1] for x in A if x[0]==e}; b={x[1] for x in B if x[0]==e}
                if a==b: continue
                per[e]+=1
                a,b=a-b,b-a
                key=e+' ref '+' ; '.join(sorted(' '.join(sorted(x)) for x in a))+' | ours '+' ; '.join(sorted(' '.join(sorted(x)) for x in b))
                G[key].append((face['name'],face.get('oracle','').replace('\n',' // ')))
    print(n,same,per.most_common())
    for k,v in sorted(G.items(),key=lambda x:-len(x[1])): print(len(v),k,'::',' ; '.join(x[0] for x in v[:4]))
    if len(sys.argv)>2:
        print('=====')
        for pat in sys.argv[2:]:
            for k,v in G.items():
                if pat==k or pat.endswith('*') and k.startswith(pat[:-1]):
                    print('##',k)
                    for x in v[:int(os.environ.get('N','30'))]: print('  ',x[0],'|',x[1][:int(os.environ.get('W','260'))])

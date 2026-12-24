"""Reads Forge's card scripts into plain dicts. Data only: nothing from them is run, and nothing of them is kept here."""
import re,glob,os
# A clone of https://github.com/Card-Forge/forge (only forge-gui/res/cardsfolder is read).
ROOT=os.path.join(os.environ.get('FORGE','forge'),'forge-gui/res/cardsfolder')
def params(s):
    out={}
    for part in s.split(' | '):
        m=re.match(r'\s*([A-Za-z0-9]+)\$ ?(.*)$',part,re.S)
        if m: out[m.group(1)]=m.group(2).strip()
    return out
class Face:
    def __init__(s): s.name='';s.types='';s.pt='';s.mana='';s.A=[];s.T=[];s.S=[];s.R=[];s.K=[];s.svar={};s.oracle='';s.loyalty=''
def load(path):
    faces=[Face()]
    for line in open(path,encoding='utf8').read().split('\n'):
        if line.strip()=='ALTERNATE' or line.startswith('SPECIALIZE'): faces.append(Face()); continue
        if ':' not in line: continue
        k,v=line.split(':',1); f=faces[-1]
        if k=='Name': f.name=v.strip()
        elif k=='Types': f.types=v
        elif k=='PT': f.pt=v
        elif k=='ManaCost': f.mana=v
        elif k=='Loyalty': f.loyalty=v
        elif k in('A','T','S','R'): getattr(f,k).append(params(v))
        elif k=='K': f.K.append(v)
        elif k=='SVar':
            n,_,x=v.partition(':'); f.svar[n]=x
        elif k=='Oracle': f.oracle=v
    return faces
def cards():
    by={}
    for p in glob.glob(ROOT+'/*/*.txt'):
        fs=load(p)
        for f in fs: by.setdefault(f.name,(f,fs,p))
    return by
LINKS=('SubAbility','Execute','ReplaceWith','TrueSubAbility','FalseSubAbility','RepeatSubAbility','Choices','AddTrigger','AddAbility','AddSVar','Triggers','Abilities','AddReplacementEffects','ReplacementEffects','StaticAbilities','AddStaticAbility','UnlessSwitched','WinSubAbility','LoseSubAbility','HeadsSubAbility','TailsSubAbility','OtherwiseSubAbility','AdditionalAbility','ResultSubAbilities','VoteSubAbility','ChosenPile','UnchosenPile','DamageSubAbility','PreventionSubAbility','ImprintSub','AbilityX','Heads','Tails','AfterChooseAbility','ChangeAbility','SubAbilityName','DoubleAbility','DefaultAbility','FallbackAbility','UnlessResolveSubs')
def chain(f,p,depth=0,seen=None):
    """Every effect an ability leads to, itself first."""
    seen=set() if seen is None else seen
    out=[]
    if any(k in p for k in('SP','AB','DB','ST')): out.append(p)
    if depth>18: return out
    for k,v in p.items():
        if k in('SpellDescription','TriggerDescription','Description','StackDescription','TgtPrompt','ValidDescription','AILogic','UnlessCost','Cost'): continue
        for name in re.split(r'[,&+ :]+',v):
            x=f.svar.get(name)
            if x and (name not in seen) and re.match(r'(SP|AB|DB|ST|Mode|Event)\$ ',x):
                if k in('AddSVar',): continue
                seen.add(name); q=params(x); q['_inner']='1'; out+=chain(f,q,depth+1,seen)
    return out

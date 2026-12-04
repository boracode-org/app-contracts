import json, os, re, sys, urllib.request
from gepa.optimize_anything import GEPAConfig, EngineConfig, ReflectionConfig, optimize_anything

base=open(sys.argv[1]).read().strip()
assert re.fullmatch(r"http://127\.0\.0\.1:\d+",base)
def local(prompt, kind):
    data=json.dumps(dict(prompt=prompt[:5900],kind=kind)).encode()
    req=urllib.request.Request(base+"/eval",data=data,headers={'Content-Type':'application/json'})
    with urllib.request.urlopen(req,timeout=43) as got:
        return json.load(got)['output']
def model_reflect(p):
    if not isinstance(p,str):p=json.dumps(p)
    text=local("Improve only the candidate instruction below. Remove examples that get copied. Preserve exact names, actions, direction and capitalization from the brief. Reply with a single short paragraph between triple backticks. "+p[-2300:],"reflection")
    return text if '```' in text else '```\n'+text.strip()[:520]+'\n```'
def spec(name,description,initial,edges,terminal):
    return dict(kind="spec",name=name,brief=description,expected=dict(schema="pac.machine/v1",id=name,initial=initial,states=sorted(set([x[0] for x in edges]+[x[2] for x in edges])),edges=edges,terminal=terminal))
def view(name,title,label,action):
    return dict(kind="view",name=name,brief=f'Create a screen titled "{title}" with a button labeled "{label}" mapped to action {action}.',expected=dict(title=title,label=label,action=action))
train=[spec("invite","Machine invite starts pending. accept takes pending to accepted, which is terminal.","pending",[["pending","accept","accepted"]],["accepted"]),view("save","Draft editor","Save Draft","save_draft")]
validation=[spec("upload","Build upload, starting queued. Event complete goes from queued to saved; saved is terminal.","queued",[["queued","complete","saved"]],["saved"]),view("renew","Library card","Renew Book","renew_book")]
holdout=[spec("badge","A badge starts locked. Once grant happens, it transitions to issued and the flow ends.","locked",[["locked","grant","issued"]],["issued"]),spec("meeting","For meeting start in scheduled, wait for begin, then run in live. End takes live to closed and nothing follows closed.","scheduled",[["scheduled","begin","live"],["live","end","closed"]],["closed"]),view("filter","Activity log","Apply Filter","apply_filter"),view("registration","Workshop","Reserve Seat","reserve_seat")]
seed="Turn the requirements into a JSON object. Use concise names and follow the given format."
def normalized(x):
    if x is None:return None
    y=dict(x)
    for k in ('states','terminal','edges'):
        if isinstance(y.get(k),list): y[k]=sorted(y[k], key=lambda x:json.dumps(x,sort_keys=True))
    return y
def evaluate(candidate,example):
    if not isinstance(candidate,str):candidate=next(iter(candidate.values()))
    format = ('Return JSON only. Keys: schema:"pac.machine/v1", id, initial, states, terminal, edges. Each edge is [from,event,to]. Include initial and every endpoint in states. Do not add unrequested transitions.' if example['kind']=='spec' else 'Return JSON only with title, label, action. Preserve the requested title and button wording exactly. Action is its exact lower_snake_case identifier.')
    raw=local(candidate[:780]+"\n"+format+"\nRequirements: "+example["brief"],example["kind"])
    try: actual=json.loads(raw)
    except ValueError: actual=None
    exact=normalized(actual)==normalized(example['expected'])
    if isinstance(actual,dict):
        got,want=normalized(actual),normalized(example['expected'])
        partial=sum(got.get(k)==v for k,v in want.items())/len(want)
    else: partial=0
    return (1.0 if exact else 0.65*partial),dict(case=example['name'],exact=exact,actual=actual,expected=example['expected'])
def score(prompt,items):
    return [evaluate(prompt,w)[1] for w in items]
attempted=[]
res=optimize_anything(seed,evaluator=evaluate,dataset=train,valset=validation,objective="Maximize unmodified tiny model exact task fidelity. Reuse only constrained JSON. Never hardcode any sample's identifiers or visible text.",config=GEPAConfig(engine=EngineConfig(max_workers=1,max_metric_calls=10,max_candidate_proposals=2,seed=42),reflection=ReflectionConfig(reflection_lm=model_reflect,reflection_minibatch_size=1)))
best=res.best_candidate
if isinstance(best,dict):best=next(iter(best.values()))
data=dict(optimizer="GEPA 0.1.4",seed=seed,best=best,train=[x["name"] for x in train],validation=[x["name"] for x in validation],held_out_source="not available to optimizer",metricBudget=10,totalMetricCalls=getattr(res,"total_metric_calls",None),samePrompt=seed==best,baseline=score(seed,holdout))
data['optimized']=score(best,holdout) if seed!=best else data['baseline']
open(sys.argv[2],'x').write(json.dumps(data,indent=2)+'\n')
print(json.dumps({k:sum(x['exact'] for x in data[k]) for k in ['baseline','optimized']}))

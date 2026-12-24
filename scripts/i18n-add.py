# Adds translations to ru.ts and uz.ts, skipping keys they already have.
#   python3 scripts/i18n-add.py "section title" new.json      new.json: {"English": ["Russian", "Uzbek"]}
import json,sys,re,subprocess,os
R=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../web/src/lib/i18n/')
T=json.load(open(sys.argv[2])); title=sys.argv[1]
q=lambda s:"'"+s.replace('\\','\\\\').replace("'","\\'")+"'" if "'" not in s else '"'+s.replace('\\','\\\\').replace('"','\\"')+'"'
for i,l in enumerate(('ru','uz')):
    p=R+f'{l}.ts'; s=open(p).read().rstrip()
    have=set()
    for m in re.finditer(r"^\s*(?:'((?:[^'\\]|\\.)*)'|\"((?:[^\"\\]|\\.)*)\")\s*:",s,re.M): have.add((m[1] if m[1] is not None else m[2]).replace("\\'","'").replace('\\"','"'))
    add=[f"  {q(k)}: {q(v[i])}," for k,v in T.items() if k not in have]
    if not add: continue
    assert s.endswith('}')
    s=s[:-1].rstrip()+f"\n\n  // {title}\n"+"\n".join(add)+"\n}\n"
    open(p,'w').write(s); print(l,len(add))

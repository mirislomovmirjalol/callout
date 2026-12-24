# Strings in t('...') without a Russian or Uzbek translation, and keys listed twice. Prints nothing when all is well.
#   python3 scripts/i18n-check.py [file regex]
import re,glob,os,sys
R=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../web/src/')
def keys(l):
    s=open(R+f'lib/i18n/{l}.ts').read(); out=[]
    for m in re.finditer(r"^\s*(?:'((?:[^'\\]|\\.)*)'|\"((?:[^\"\\]|\\.)*)\")\s*:",s,re.M): out.append((m[1] if m[1] is not None else m[2]).replace("\\'","'").replace('\\"','"'))
    for m in re.finditer(r"^\s*([A-Za-z_]\w*)\s*:",s,re.M): out.append(m[1])
    return out
ru,uz=keys('ru'),keys('uz')
for l,k in(('ru',ru),('uz',uz)):
    d={x for x in k if k.count(x)>1}
    if d: print('DUP',l,d)
miss={}
for f in glob.glob(R+'**/*.ts*',recursive=True):
    s=open(f).read()
    for m in re.finditer(r"\bt\(\s*(?:'((?:[^'\\]|\\.)*)'|\"((?:[^\"\\]|\\.)*)\")",s):
        k=(m[1] if m[1] is not None else m[2]).replace("\\'","'").replace('\\"','"')
        for l,d in(('ru',ru),('uz',uz)):
            if k not in d: miss.setdefault(os.path.relpath(f,R),{}).setdefault(k,[]).append(l)
for f in sorted(miss):
    if len(sys.argv)>1 and not re.search(sys.argv[1],f): continue
    print('##',f)
    for k,l in miss[f].items(): print('  ',','.join(sorted(set(l))),repr(k))

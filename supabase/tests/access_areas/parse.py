import json,re,sys
raw=open(sys.argv[1],encoding='utf-8').read()
s=json.loads(raw)['result']
m=re.search(r'<untrusted-data-[0-9a-f-]+>\n(.*)\n</untrusted-data-',s,re.S)
rows=json.loads(m.group(1))
json.dump(rows,open(sys.argv[2],'w',encoding='utf-8'),ensure_ascii=False)
from collections import Counter
print(len(rows),Counter(r['k'] for r in rows))

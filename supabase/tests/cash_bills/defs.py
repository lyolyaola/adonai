# Прежние функции кассы из файлов миграций, вместе с правками: чтобы проверить накладные без копии рабочей базы. Вывод — SQL
import re,sys
import os
D=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../migrations/')
files=['20261224_cash_split.sql','20261226_cash_split_contracts.sql','20261224_cash_fast.sql','20261228_cash_split_exact.sql','20261228_cash_wait.sql','20261229_cash_1c_once.sql','20261229_cash_day.sql','20261230_cash_table.sql','20261230_cash_z_point_1c.sql','20261227_cash_rows.sql','20261227_cash_rows_own.sql']
files=sorted(set(files))
want=['cash_split_contracts','cash_split_fresh','cash_split_name','cash_split_access','cash_draft_clean','cash_fast_fn','cash_wait_add','cash_wait_fn','cash_wait_row','cash_wait_check','cash_wait_cands','cash_wait_who','cash_wait_nm','cash_day_fn']
F={}
for f in files:
    s=open(D+f,encoding='utf-8').read()
    ev=[]
    for m in re.finditer(r"create or replace function app_private\.(\w+)\(",s):
        if m[1] in want:
            q=re.compile(r'\bas (\$\w*\$)').search(s,m.start()); e=s.index(q[1],q.end())+len(q[1]); ev.append((m.start(),'def',m[1],s[m.start():e]))
    for m in re.finditer(r"\((?:\d+, )?'app_private\.(\w+)\([^']*\)',\s*(?:\d+,\s*)?(\$\w*\$)(.*?)\2,\s*(\$\w*\$)(.*?)\4",s,re.S):
        if m[1] in want: ev.append((m.start(),'patch',m[1],(m[3],m[5])))
    for _,k,n,v in sorted(ev,key=lambda x:x[0]):
        if k=='def': F[n]=v
        else:
            c=F.get(n,'').count(v[0])
            if c==1 and v[1] not in F[n]: F[n]=F[n].replace(v[0],v[1])
order=['cash_wait_nm','cash_wait_who','cash_wait_cands']+[w for w in want if w not in('cash_wait_nm','cash_wait_who','cash_wait_cands')]
sys.stdout.write(''.join(F[n]+';\n' for n in order if n in F))

# Проверки v133: receipt_doc с правами по журналам (ветка claude/access-areas). Любая ошибка -> код выхода 1.
import json, subprocess, sys
M=json.load(open('./seed_meta.json')); A=json.load(open('./access_meta.json'))
KIND={'Документ.ПоступлениеТоваровУслуг':'main','Документ.ПоступлениеТоваровУслугВНТТ':'ntt','Документ.ПоступлениеИзПереработки':'proc','Документ.РеализацияТоваровУслуг':'sale',
 'Документ.ВозвратТоваровОтПокупателя':'ret','Документ.ВозвратТоваровПоставщику':'retsup','Документ.ВозвратТоваровПоставщикуИзНТТ':'retntt'}
DOCS={k:v for k,v in M['docs'].items() if v['meta'] in KIND}; DOCS.update(A['extra'])
def call(fn, user, kind, id):
    sql=f"""set role authenticated; select set_config('request.jwt.claims', '{{"sub":"{A['users'][user]}","role":"authenticated"}}', false);
select coalesce({fn}('{{"kind":"{kind}","id":"{id}"}}'::jsonb)::text, 'NULL');"""
    r=subprocess.run(['su','postgres','-c',"psql -At -q -v ON_ERROR_STOP=1 -d ada"],input=sql,capture_output=True,text=True)
    if r.returncode: return ('ERR', (r.stderr.strip().splitlines() or ['?'])[0])
    out=r.stdout.strip().splitlines()[-1] if r.stdout.strip() else ''
    return ('OK', None if out=='NULL' else json.loads(out))
res=[]
def ok(c, name, info=''): res.append(('✓' if c else '✗', name, info))
def doc(key, user): d=DOCS[key]; return call('public.receipt_doc', user, KIND[d['meta']], d['id'])
def v132(key, user): d=DOCS[key]; return call('public.receipt_doc_v132', user, KIND[d['meta']], d['id'])
FREE=('comment','got','addr')
def strip_free(o):
    o=json.loads(json.dumps(o)); 
    for f in FREE: o[f]=None
    for t,rows in o['tabs'].items():
        for r in rows:
            if 'Содержание' in r: r['Содержание']=None
    return o
def diff(a,b): return [f for f in set(a)|set(b) if a.get(f)!=b.get(f)]
# 1. Полные права (все виды, все организации и склады, «Банк», «комментарии»): ответ совпадает с v132 по каждому документу
for key in DOCS:
    s1,new=doc(key,'full'); s2,old=v132(key,'full')
    ok(s1=='OK' and s2=='OK' and new and not diff(new,old), f'{key}: полные права — ответ тот же, что у v132', ', '.join(diff(new or {},old or {})) if s1=='OK' else str(new))
# 2. Без «комментариев»: свободный текст пустой, остальное как у v132
for key in DOCS:
    _,new=doc(key,'nofree'); _,old=v132(key,'full')
    ok(not diff(new, strip_free(old)), f'{key}: без права «комментарии» — комментарий, «Получил», адрес, «Содержание» пустые, остальное то же', ', '.join(diff(new, strip_free(old))))
_,o=doc('masks','nofree'); t=json.dumps(o,ensure_ascii=False)
ok(o['comment'] is None and o['got'] is None and o['addr'] is None and all(r.get('Содержание') is None for r in o['tabs'].get('Услуги',[])), 'masks без права «комментарии»: текста нет совсем', f"{o['comment']} | {o['got']} | {o['addr']}")
_,o=doc('masks','full')
ok(o['comment'] and '…' in o['comment'] and '5168-7573' not in o['comment'], 'masks с правом «комментарии»: текст есть, номера скрыты', o['comment'])
# 3. Банковские счета в шапке — только с «Банк»
for u,exp in [('full',True),('nofree',True),('nobank',False),('owner',True),('director',True)]:
    _,o=doc('sale',u); keys=[e['k'] for e in o['extra']]
    ok(('БанковскийСчетОрганизации' in keys)==exp, f'банковский счёт в реализации: {u} {"видит" if exp else "не видит"}')
_,o=doc('main','full'); v=[e['v'] for e in o['extra'] if e['k']=='БанковскийСчетКонтрагента']
ok(v==['UA АТ КБ ПриватБанк …1234'], 'IBAN контрагента без права «полный номер» — подпись и 4 цифры', str(v))
_,o=doc('main','iban'); v=[e['v'] for e in o['extra'] if e['k']=='БанковскийСчетКонтрагента']
ok(v==['UA213052990000026006035001234 АТ КБ ПриватБанк'], 'IBAN контрагента с правом «полный номер» — целиком', str(v))
# 4. Себестоимость — только с правом
for u,exp in [('full',False),('director',False),('cost',True),('owner',True)]:
    _,o=doc('ret',u); t=json.dumps(o['tabs'],ensure_ascii=False)
    ok(('Себестоимость' in t)==exp, f'себестоимость на вкладках возврата: {u} {"видит" if exp else "не видит"}')
    t=json.dumps(o['goods'],ensure_ascii=False); ok('Себестоим' not in t and '33.3' not in t, f'себестоимости в строках товаров нет ({u})')
# 5. Документ по ID: чужая организация — отказ; своя без вида документа или склада — строка без сумм
# main_ord: склад только в «Склад (ордер)», как у 6 поступлений и 9 поступлений из переработки в рабочей базе — человек со своим складом должен открыть документ
def st(key,u):
    s,o=doc(key,u)
    if s!='OK': return 'not_allowed' if 'not_allowed' in str(o) else str(o)
    if o is None: return 'null'
    return 'row' if o.get('locked') else 'full'
CASES=[('sale','org1','full'),('sale_org2','org1','not_allowed'),('sale_org2','full','full'),('sale_org2','owner','full'),
       ('sale','wh1','full'),('ntt','wh1','row'),('retntt','wh1','row'),
       ('sale','saleonly','full'),('main','saleonly','row'),('ret','saleonly','row'),('sale_org2','saleonly','full'),
       ('sale','none','not_allowed'),('sale','blocked','not_allowed'),('main','blocked','not_allowed'),('sale','director','full'),
       ('main_ord','wh1','full'),('main_ord','full','full')]
for key,u,exp in CASES:
    g=st(key,u); ok(g==exp, f'доступ по ID: {key} у «{u}» — {exp}', g)
for key,u in [('ntt','wh1'),('main','saleonly')]:
    _,o=doc(key,u)
    ok(set(o)=={'id','kind','no','at','locked'}, f'строка без доступа ({key}, {u}): только вид, номер, дата — без сумм, контрагента, строк', ', '.join(sorted(o)))
s,o=call('public.receipt_doc','full','sale','00000000-0000-0000-0000-000000000000'); ok(s=='OK' and o is None, 'несуществующий ID: пустой ответ')
s,o=call('public.receipt_doc','full','main',DOCS['sale']['id']); ok(s=='OK' and o is None, 'ID реализации как поступление: не открывается')
# 6. Нигде без права «полный номер» не остаётся полного номера карты или счёта
SECRET=['516875730000','5168-7573','322313000002600723356600','4149499912345678','4149-4999-1234-5678','3052990000026006','305299000002600603500']
dig=lambda t: ''.join(c for c in t if c.isdigit())
for u in ['full','nofree','nobank','cost','director','org1','wh1','saleonly']:
    for key in DOCS:
        s,o=doc(key,u)
        if s!='OK' or not o: continue
        t=json.dumps(o,ensure_ascii=False); leak=[x for x in SECRET if x in t or dig(x) in dig(t)]
        if leak: ok(False, f'{key}/{u}: полный номер в ответе', ', '.join(leak))
ok(True,'полных номеров карт и счетов нет ни у одного человека без права «полный номер» (8 наборов прав × все документы)')
bad=[r for r in res if r[0]=='✗']
print(f'Всего проверок: {len(res)}, не прошло: {len(bad)}')
for r in res: print(r[0], r[1], ('— '+r[2]) if r[2] else '')
sys.exit(1 if bad else 0)

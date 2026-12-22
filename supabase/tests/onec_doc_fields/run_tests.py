# Проверки v132 на отдельной тестовой базе (PostgreSQL 16): прежняя функция (точная копия рабочей) против новой, тестовые роли.
import json, subprocess
M=json.load(open('./seed_meta.json'))
KIND={'Документ.ПоступлениеТоваровУслуг':'main','Документ.ПоступлениеТоваровУслугВНТТ':'ntt','Документ.ПоступлениеИзПереработки':'proc','Документ.РеализацияТоваровУслуг':'sale',
 'Документ.ВозвратТоваровОтПокупателя':'ret','Документ.ВозвратТоваровПоставщику':'retsup','Документ.ВозвратТоваровПоставщикуИзНТТ':'retntt'}
def call(fn, user, kind, id):
    sql=f"""set role authenticated; select set_config('request.jwt.claims', '{{"sub":"{M['users'][user]}","role":"authenticated"}}', false);
select coalesce({fn}('{{"kind":"{kind}","id":"{id}"}}'::jsonb)::text, 'NULL');"""
    r=subprocess.run(['su','postgres','-c',"psql -At -q -v ON_ERROR_STOP=1 -d adt"],input=sql,capture_output=True,text=True)
    if r.returncode: return ('ERR', (r.stderr.strip().splitlines() or ['?'])[0])
    out=r.stdout.strip().splitlines()[-1] if r.stdout.strip() else ''
    return ('OK', None if out=='NULL' else json.loads(out))
res=[]
def ok(c, name, info=''): res.append(('✓' if c else '✗', name, info))
outs={}
for key,doc in M['docs'].items():
    k=KIND.get(doc['meta'])
    if not k: continue
    d=doc['data']
    st,new=call('public.receipt_doc','owner',k,doc['id']); _,old=call('public.receipt_doc_old','owner',k,doc['id'])
    outs[key]=new
    ok(st=='OK' and new, f'{key}: документ открывается у владельца')
    src=d.get('ТЧ.Товары',[])
    ok(abs(new['sum']-d['СуммаДокумента'])<0.005, f'{key}: сумма документа = исходной', f"{new['sum']}")
    ok([g['qty'] for g in new['goods']]==[l['Количество'] for l in src] and [g['sum'] for g in new['goods']]==[l['Сумма'] for l in src], f'{key}: количество и суммы строк = исходным')
    vat=sum(l.get('СуммаНДС',0) for t,ls in d.items() if t.startswith('ТЧ.') for l in ls) or None
    ok(new['vat']==vat, f'{key}: НДС = исходному', f"{new['vat']}")
    strip=lambda g: [{a:b for a,b in r.items() if a not in ('x','ngroup')} for r in g]
    notcost=lambda tb: {t:[{a:b for a,b in r.items() if not a.startswith('Себестоим')} for r in rows] for t,rows in tb.items()}
    diff=[f for f in old if f not in ('wh','goods','tabs') and old[f]!=new.get(f)] + (['goods'] if strip(new['goods'])!=old['goods'] else []) + (['tabs'] if notcost(old['tabs'])!=new['tabs'] else [])
    if 'Себестоим' in json.dumps(old['tabs'],ensure_ascii=False): ok('Себестоим' not in json.dumps(new['tabs'],ensure_ascii=False), f'{key}: прежняя функция показывала себестоимость на вкладке, новая — нет')
    ok(not diff, f'{key}: все прежние поля (суммы, строки, вкладки, оплаты, долг) совпадают с прежней функцией', ', '.join(diff))
    if old['wh']!=new['wh']: ok(old['wh'] is None and new['wh'], f'{key}: склад теперь виден (раньше пусто)', f"{old['wh']} → {new['wh']}")
    for u in ['owner','bank','stock','director']:
        t=json.dumps(call('public.receipt_doc',u,k,doc['id'])[1],ensure_ascii=False)
        ok(not any(s in t for s in ['Себестоим','777.77','555.55','33.3','44.4']), f'{key}/{u}: себестоимости в ответе нет')
        ok(not any(s in t for s in ['4149 4999 1234','3052990000026006','41494999']), f'{key}/{u}: полного номера счёта или карты в ответе нет')
# банк: кто видит
sale=M['docs']['sale']
for u,exp in [('owner',True),('bank',True),('stock',False),('prod',False),('director',True)]:
    _,o=call('public.receipt_doc',u,'sale',sale['id'])
    keys=[e['k'] for e in o['extra']]
    ok(('БанковскийСчетОрганизации' in keys)==exp, f'банковский счёт в реализации: {u} {"видит" if exp else "не видит"}', '; '.join(f"{e['k']}={e['v']}" for e in o['extra'] if e['k'].startswith('Банк')))
_,o=call('public.receipt_doc','owner','main',M['docs']['main']['id'])
ok([e['v'] for e in o['extra'] if e['k']=='БанковскийСчетКонтрагента']==['UA АТ КБ ПриватБанк …1234'], 'IBAN контрагента показан с маской', str([e['v'] for e in o['extra'] if e['k']=='БанковскийСчетКонтрагента']))
# маршрут
ok(outs['sale']['route']=='Самовивоз МИРГОРОД', 'маршрут реализации из PRO1C_Регион', outs['sale']['route'])
ok(outs['sale2']['route']=='маршрут Н. Аврамівка', 'маршрут при пустом PRO1C_Регион и заполненном Регион', str(outs['sale2']['route']))
ok(outs['ret']['route']=='маршрут Н. Аврамівка', 'маршрут возврата от покупателя из Регион', str(outs['ret']['route']))
ok(outs['saledel']['route'] is None, 'нет маршрута — пусто, без ошибки')
# пометки удаления
ok(outs['saledel']['deleted'] is True and outs['saledel']['cp_del'] is False, 'документ помечен на удаление, контрагент нет')
ok(outs['salecpdel']['deleted'] is False and outs['salecpdel']['cp_del'] is True, 'контрагент помечен на удаление, документ нет')
ok(outs['sale']['deleted'] is False and outs['sale']['cp_del'] is False, 'обычный документ: обе пометки ложны')
# строки: только разрешённые колонки
allowed={'Качество','ЗаказПокупателя','ЗаказПоставщику','Заказ','ДокументПартии','ПроцентРозничнойНаценки','СуммаВРознице','ПроцентАвтоматическихСкидок','УсловиеАвтоматическойСкидки','СпособСписанияОстаткаТоваров','СхемаРеализации'}
xs=set(x for v in outs.values() for g in v['goods'] for x in (g.get('x') or {}))
ok(xs<=allowed, 'в строках только колонки из списка', ', '.join(sorted(xs)))
ok(outs['sale']['goods'][0]['ngroup']==',МАСЛО', 'номенклатурная группа из карточки товара', str(outs['sale']['goods'][0]['ngroup']))
hk=set(e['k'] for v in outs.values() for e in v['extra'])
ok(hk<={'ВидПередачи','PRO1C_ВидВзаиморасчетов','УсловиеПродаж','МестоСоставленияДокумента','ПредставительОрганизации','Проект','ТипЦенЗаМолоко','БанковскийСчетОрганизации','БанковскийСчетКонтрагента'}, 'в шапке только реквизиты из списка', ', '.join(sorted(hk)))
# доступ
for u,exp in [('none','not_allowed'),('blocked','not_allowed'),('prod','OK'),('stock','OK')]:
    st,o=call('public.receipt_doc',u,'sale',sale['id'])
    got='OK' if st=='OK' else ('not_allowed' if 'not_allowed' in str(o) else str(o))
    ok(got==exp, f'доступ по ID: пользователь «{u}» — {"открывает" if exp=="OK" else "отказ"}', got)
st,o=call('public.receipt_doc','stock','sale','00000000-0000-0000-0000-000000000000')
ok(st=='OK' and o is None, 'несуществующий ID: пустой ответ, без ошибки')
st,o=call('public.receipt_doc','stock','main',sale['id'])
ok(st=='OK' and o is None, 'ID реализации, запрошенный как поступление: не открывается (вид проверяется)')
json.dump(outs,open('./new_outputs.json','w'),ensure_ascii=False)
bad=[r for r in res if r[0]=='✗']
print(f'Всего проверок: {len(res)}, не прошло: {len(bad)}')
for r in res: print(r[0], r[1], ('— '+r[2]) if r[2] else '')

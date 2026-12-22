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
    if key=='masks':
        ok(set(diff)=={'got','addr','in_no','comment','tabs'} and '5168-7573' in json.dumps(old,ensure_ascii=False), 'masks: прежняя функция отдавала номера карт полностью, новая — только маской (отличаются только эти поля)', ', '.join(diff))
    else:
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
# маска номеров счетов и карт (ревью Дота: дефисы, точки, тире, одиночные цифры)
SECRET=['516875730000','5168-7573','322313000002600723356600','3223 1300','41494999123487','4149.4999','537541410000','5375 4141','444111445566','4441–1144',
  '305299000002600603500','4149/4999/1234','4149499912349901','4-1-4-9-4-9','4149499912345678','4149-4999-1234-5678','3052990000026006']
digits=lambda t: ''.join(ch for ch in t if ch.isdigit())
for u in ['owner','bank','stock','director']:
    _,o=call('public.receipt_doc',u,'sale',M['docs']['masks']['id']); t=json.dumps(o,ensure_ascii=False)
    leak=[x for x in SECRET if x in t or (digits(x) and len(digits(x))>=12 and digits(x) in digits(t))]
    ok(not leak, f'маска: у «{u}» в ответе нет полных номеров карт и счетов (комментарий, адрес, «Получил», входящий номер, услуги, банковский счёт)', ', '.join(leak))
_,o=call('public.receipt_doc','owner','sale',M['docs']['masks']['id'])
ok(o['comment']=='Оплата на …4321, інший р/р UA…6001 та …8765; тел 0671234567', 'маска в комментарии: последние 4 цифры, остальной текст и телефон на месте', o['comment'])
ok([e['v'] for e in o['extra'] if e['k']=='БанковскийСчетОрганизации']==['Картка Моно …9901'], 'банковский счёт с цифрами через дефис: подпись и последние 4', str([e['v'] for e in o['extra'] if e['k']=='БанковскийСчетОрганизации']))
ok(o['tabs']['Услуги'][0]['Содержание']=='оплата на картку …1357', 'маска в строках услуг', o['tabs']['Услуги'][0]['Содержание'])
ok(o['in_no']=='UA…7777' and o['addr']=='вул. Миру 1, картка …2468' and o['got']=='Іванов, картка …7788', 'маска во входящем номере, адресе, «Получил»', f"{o['in_no']} | {o['addr']} | {o['got']}")
# маска — отдельные случаи (функция app_private.mask_acc_text)
CASES=[
 ('1234  5678  9012  3456', '…3456'),
 ('UA12 345678 9012345678901234567', 'UA…4567'),
 ('ABC1234567890123456', 'ABC1234567890123456'),
 ('Карта 4149-4999-1234-5678', 'Карта …5678'),
 ('4-1-4-9-4-9-9-9-1-2-3-4-5-6-7-8', '…5678'),
 ('4149.4999.1234.5678', '…5678'),
 ('4149/4999/1234/5678', '…5678'),
 ('4149\u00a04999\u00a01234\u00a05678', '…5678'),
 ('4149–4999–1234–5678', '…5678'),
 ('UA21 3052 9900 0002 6006 0350 0123 4', 'UA…1234'),
 ('UA21-3052-9900-0002-6006-0350-0123-4', 'UA…1234'),
 ('UA213052990000026006035001234 1 500 грн', 'UA…1234 1 500 грн'),
 ('рахунокUA213052990000026006035001234', 'рахунокUA…1234'),
 ('р/р UA213052990000026006035001234, МФО 305299', 'р/р UA…1234, МФО 305299'),
 ('ua21 3052 9900 0002 6006 0350 0123 4', 'UA…1234'),
 ('12 345678 9012345678901234567', '…4567'),
 ('№123456 4149 4999 1234 5678', '№123456 …5678'),
 ('карта4149499912345678', 'карта…5678'),
 ('ABC4149 4999 1234 5678', 'ABC…5678'),
 ('1234567890123456ABC', '1234567890123456ABC'),
 ('SN-1234567890123456', 'SN-…3456'),
 ('частина накл від 12.12.2026 123 456,78 приход', 'частина накл від 12.12.2026 123 456,78 приход'),
 ('електроенергія № 123456 12.12.2026', 'електроенергія № 123456 12.12.2026'),
 ('Рахунок №12345 від 01/12/2026', 'Рахунок №12345 від 01/12/2026'),
 ('тел 067 123 45 67, ЄДРПОУ 45672673', 'тел 067 123 45 67, ЄДРПОУ 45672673'),
 ('ЄДРПОУ 45672673 1500 50', 'ЄДРПОУ 45672673 1500 50'),
 ('МК000009522 від 22.12.2026', 'МК000009522 від 22.12.2026'),
]
for src,exp in CASES:
    r=subprocess.run(['su','postgres','-c',"psql -At -q -d adt"],input="select app_private.mask_acc_text(E'"+src.replace("'","''")+"');",capture_output=True,text=True)
    got=r.stdout.strip()
    ok(got==exp.replace('\\u00a0','\u00a0'), f'маска: «{src}»', got)
json.dump(outs,open('./new_outputs.json','w'),ensure_ascii=False)
bad=[r for r in res if r[0]=='✗']
print(f'Всего проверок: {len(res)}, не прошло: {len(bad)}')
for r in res: print(r[0], r[1], ('— '+r[2]) if r[2] else '')
import sys
sys.exit(1 if bad else 0)

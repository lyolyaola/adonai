#!/usr/bin/env python3
"""Статья и показатели из договора в кассовом ордере. python3 run.py <база с cash_to_1c/seed.sql и миграцией cash_z_contract_fields>. Данные выдуманные."""
import json, subprocess, sys
DB = sys.argv[1]; bad = cnt = 0; U = lambda x: '00000000-0000-0000-0000-0000000000' + x; D = '00000000-0000-0000-0000-00000000d001'
def sql(q, u=None):
    pre = f"set role authenticated; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': 'authenticated'})}', false), set_config('request.jwt.claim.sub', '{U(u)}', false);" if u else ''
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', DB], input=pre + q, text=True, capture_output=True)
    return 'ERR ' + r.stderr.strip().split('\n')[0].split('ERROR:')[-1].strip() if r.returncode else r.stdout.rstrip('\n').split('\n')[-1]
def rpc(fn, p, u='a3'):
    o = sql(f"select public.{fn}($j${json.dumps(p, ensure_ascii=False)}$j$)", u); return o if o.startswith('ERR') or not o else json.loads(o)
def T(n, got, want):
    global bad, cnt; cnt += 1; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f' | {got!r}, ждали {want!r}'), flush=True)
ART = lambda k: 'Справочник.СтатьиДвиженияДенежныхСредств:' + k
sql("""insert into public.onec_raw(meta, id, kind, data) values ('Справочник.Регионы','rg1','ref','{"Наименование":"Маршрут Тест"}'),('Справочник.СтатьиДвиженияДенежныхСредств','grp','ref','{"Наименование":"Група","ЭтоГруппа":"true"}'),
 ('Справочник.СтатьиДвиженияДенежныхСредств','del','ref','{"Наименование":"Видалена","ПометкаУдаления":"true"}') on conflict do nothing;
update public.onec_raw set data = data || '{"ОсновнаяСтатьяДвиженияДенежныхСредств":"Справочник.СтатьиДвиженияДенежныхСредств:i2","Агент":"Справочник.ФизическиеЛица:f2","Регион":"Справочник.Регионы:rg1","ФормаРасчетов":"Готівка","КонтролироватьСуммуЗадолженности":"true","ДопустимаяСуммаЗадолженности":"5000","КонтролироватьЧислоДнейЗадолженности":"false","ДопустимоеЧислоДнейЗадолженности":"14","СрокДействия":"2027-03-31T00:00:00","Комментарий":""}' where meta = 'Справочник.ДоговорыКонтрагентов' and id = 'c1';
update public.onec_raw set data = data || '{"ОсновнаяСтатьяДвиженияДенежныхСредств":"Справочник.СтатьиДвиженияДенежныхСредств:del","СрокДействия":"0001-01-01T00:00:00","Агент":""}' where meta = 'Справочник.ДоговорыКонтрагентов' and id = 'c1b';
update public.onec_raw set data = data || '{"ОсновнаяСтатьяДвиженияДенежныхСредств":"Справочник.СтатьиДвиженияДенежныхСредств:grp"}' where meta = 'Справочник.ДоговорыКонтрагентов' and id = 'c5';""")
refs = lambda cp, kind='supplier', u='a3': rpc('cash_1c', dict(action='refs', desk=D, kind=kind, cp=cp, company=None), u)
R = refs(9001); I = {c['id']: c.get('info') for c in R['contracts']}
T('показатели договора: статья, ответственный, маршрут, форма, лимит, срок', I['c1'], dict(item=ART('i2'), agent='Інший Петро', region='Маршрут Тест', form='Готівка', limit=5000, till='2027-03-31'))
T('пустое, помеченное на удаление и нулевая дата не показываются', I['c1b'], {})
T('статья-группа не подставляется', {c['id']: c['info'] for c in refs(9005)['contracts']}['c5'], {})
T('список статей один-эс без групп и удалённых', sorted(i['id'][-2:] for i in R['items']), ['i1', 'i2', 'i3'])
T('у вида без договора статей договора нет', (refs(None, 'accountable') or {}).get('items'), None)
def save(**k):
    d = dict(id=None, desk_id=D, direction='out', kind='supplier', amount=31, counterparty_id=9001, company_id=None, purpose='Оплата', bills={}, contract_1c='c1'); d.update(k); return rpc('cash_op_save', d)
col = lambda i: sql(f"select coalesce(item_1c, '') from public.cash_ops where id = {i}"); doc = lambda i: json.loads(sql(f"select app_private.cash_1c_doc({i})"))
row = lambda i: next(r for r in rpc('cash_journal', dict(desk=D))['rows'] if r['id'] == i)
a = save(item_1c=ART('i2')); T('статья записана в ордер', col(a), ART('i2')); T('в журнале и карточке — статья ордера', (row(a)['item_name'], row(a)['item_1c']), ('Пальне', ART('i2'))); T('в документ для один-эс уходит она же', doc(a)['f']['item'], ART('i2'))
T('правка без поля статьи её не стирает', (save(id=a, amount=32), col(a)), (a, ART('i2'))); T('статью в ордере можно сменить', (save(id=a, item_1c=ART('i3')), col(a), doc(a)['f']['item']), (a, ART('i3'), ART('i3')))
T('несуществующую статью не принимает', 'bad_item' in str(save(id=a, item_1c=ART('grp'))), True); T('после отказа статья прежняя', col(a), ART('i3'))
b = save(); T('статью не прислали: в один-эс уходит статья договора', (col(b), doc(b)['f']['item']), ('', ART('i2')))
T('сменили вид на без договора: статья договора убрана', (save(id=a, kind='other_out', counterparty_id=None, contract_1c=None), col(a)), (a, ''))
T('без права на кассу показателей не видно', str(refs(9001, u='a9')).startswith('ERR'), True)
T('напрямую функция показателей закрыта', 'permission denied' in sql("select app_private.cash_contract_info('c1')", 'a3'), True)
print(f'Итог: {cnt - bad} из {cnt}'); sys.exit(1 if bad else 0)

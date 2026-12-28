#!/usr/bin/env python3
"""Помощник и кассы: чтение по правам, прежний расчёт ожидаемого, набор cash_plan. python3 run.py <база копии>. Данные выдуманные."""
import json, subprocess, sys
DB = sys.argv[1]; U = lambda n: f'00000000-0000-0000-0000-0000000000a{n}'; D = lambda n: f'00000000-0000-0000-0000-00000000d00{n}'; bad = 0
def sql(q, u=None, role='authenticated'):
    pre = f"set role {role}; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': role}) if u else '{}'}', false);" if role else ''
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=pre + q, text=True, capture_output=True, cwd='/')
    return 'ERR ' + r.stderr.strip().split('\n')[0] if r.returncode else r.stdout.strip().split('\n')[-1]
def T(n, ok, got=''):
    global bad; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f': {str(got)[:600]}'))
def Q(u, **q):
    o = sql(f"select public.app_chart_query($j${json.dumps(q, ensure_ascii=False)}$j$)", u); return o if o.startswith('ERR') else json.loads(o)
one = lambda q: sql(q, None, None)
rows = lambda r: {x['k']: x['v'] for x in r['rows']} if isinstance(r, dict) else r
# --- фактические деньги
a = Q(1, dataset='cash', x='desk', measures=['income', 'expense'], period='30d', top=50); T('владелец: кассы читаются', isinstance(a, dict) and len(a['rows']) == 4, a)
want = one("select sum(amount) from public.cash_ops o join public.cash_desks k on k.id=o.desk_id where k.name='Каса Північ' and direction='in' and cancelled_at is null and o.kind not in ('from_bank','from_desk') and app_private.kyiv_day(op_at) > app_private.kyiv_day(now()) - 30")
T('приход без внутренних перемещений и отменённых', abs(float(rows(a)['Каса Північ'][0]) - float(want)) < 0.01, (rows(a), want))
i = Q(1, dataset='cash', measures=['income'], period='30d', filters={'internal': 'only'}); T('внутренние — только когда просят', i['rows'][0]['v'] == [7000000], i)
c = Q(2, dataset='cash', x='desk', measures=['income'], period='90d', top=50); T('кассир: только своя касса', list(rows(c)) == ['Каса Північ'], c)
T('кассир: чужая касса фильтром — пусто', Q(2, dataset='cash', x='desk', measures=['income'], period='90d', filters={'desk': 'Південь'})['rows'] in ([], None))
n5 = Q(5, dataset='cash', measures=['count'], period='all')['rows'][0]['v'][0]; w5 = one("select count(*) from public.cash_ops where cancelled_at is null and kind<>'from_bank' and company_id is distinct from '00000000-0000-0000-0000-00000000c002'")
T('бухгалтер одной организации: чужой организации нет', int(n5) == int(w5), (n5, w5))
for u, who in ((3, 'кладовщик'), (4, 'отключённый'), (7, 'только кассовая книга')):
    for ds in ('cash', 'cash_plan'): r = Q(u, dataset=ds, x='day'); T(f'{who}: {ds} — отказ', 'not_allowed' in str(r), r)
T('аноним — отказ', 'permission denied' in str(sql("select public.app_chart_query('{\"dataset\":\"cash\"}')", None, 'anon')))
for t in ('public.cash_ops', 'app_private.cash_expect_days(\'%s\', current_date, current_date)' % D(1)): r = sql(f'select count(*) from {t}', 1); T('напрямую закрыто: ' + t[:32], 'permission denied' in r, r)
for f in ('cash_chart_rows', 'cash_plan_rows'): r = sql(f"select count(*) from app_private.{f}(current_date - 5, current_date, null)", 3); T(f'{f} сама проверяет права', 'not_allowed' in r, r)
p = lambda u, q: Q(u, dataset='cash', measures=['count'], period='all', filters={'purpose': q})['rows'][0]['v'][0]
T('текст назначения: видит тот, кому открыт', p(2, 'оплата') > 0 and p(5, '26007233566') > 0, (p(2, 'оплата'), p(5, '26007233566'))); T('текст назначения закрыт: поиском не угадать', p(6, 'ТАЄМНО') == 0, p(6, 'ТАЄМНО'))
for x in ('day', 'week', 'month', 'weekday', 'counterparty', 'person', 'direction', 'internal'): r = Q(1, dataset='cash', x=x, measures=['income', 'net', 'avg'], period='90d'); T('группировка кассы: ' + x, isinstance(r, dict) and r['rows'], r)
r = Q(1, dataset='cash', x='week', split='desk', measures=['income'], period='90d'); T('разбивка по кассам', isinstance(r, dict) and len(r['series']) == 4, r)
r = Q(1, dataset='cash', x='counterparty', measures=['income'], period='30d', compare=True); T('сравнение с прошлым периодом', isinstance(r, dict) and r['prev'], r)
# --- расчёт ожидаемого не изменился: прежняя функция рядом, каждый день и каждая касса
# итоги — сумма дробных чисел: порядок сложения может дать разницу в 12-м знаке, поэтому их сравниваем до копейки, остальное точно
SAME = "(o - 'total' - 'left') is distinct from (n - 'total' - 'left') or round((o->>'total')::numeric, 2) <> round((n->>'total')::numeric, 2) or round((o->>'left')::numeric, 2) <> round((n->>'left')::numeric, 2)"
diff = sql(f"""select coalesce(json_agg(json_build_object('desk', k, 'day', g, 'old', o, 'new', n)), '[]') from (select k, g, app_private.cash_expect_old(j) o, app_private.cash_expect_fn(j) n from unnest(array['{D(1)}','{D(2)}','{D(3)}']) k, generate_series(-20, 7) g,
  lateral (select jsonb_build_object('desk', k, 'day', app_private.kyiv_day(now()) + g) j) z) y where {SAME}""", 1); T('ожидаемое: 84 дня-кассы совпали с прежним расчётом до копейки', diff == '[]', diff)
diff = sql(f"""select coalesce(json_agg(json_build_object('day', g, 'old', o - 'rows', 'new', n - 'rows', 'rows_same', o->'rows' = n->'rows')), '[]') from (select g, app_private.cash_expect_old(j) o, app_private.cash_expect_fn(j) n from generate_series(-20, 7) g, lateral (select jsonb_build_object('desk', '{D(1)}', 'day', app_private.kyiv_day(now()) + g) j) z) y where {SAME}""", 5); T('и для человека с одной организацией', diff == '[]', diff)
nz = one(f"select set_config('request.jwt.claims', '{{\"sub\":\"{U(1)}\"}}', false); select count(*) from generate_series(-20, 7) g, unnest(array['{D(1)}','{D(2)}']) k where (app_private.cash_expect_old(jsonb_build_object('desk', k, 'day', app_private.kyiv_day(now()) + g))->>'n')::int > 0"); T('данные не пустые', int(nz) > 40, nz)
# --- план в графиках
g = Q(1, dataset='cash_plan', x='day', measures=['plan', 'came']); T('план: неделя назад и неделя вперёд', isinstance(g, dict) and len(g['rows']) == 15, g)
E = lambda u, k, n: json.loads(sql(f"select public.cash_expect(jsonb_build_object('desk','{D(k)}','day',app_private.kyiv_day(now()) + ({n})))", u))
ok = all(abs(g['rows'][n + 7]['v'][0] - sum(float(E(1, k, n)['total']) for k in (1, 2))) < 1 and abs(g['rows'][n + 7]['v'][1] - sum(float(E(1, k, n)['came']) for k in (1, 2))) < 0.01 for n in (-6, -1, 0, 1, 7)); T('план и пришло равны тому, что в кассе', ok, g['rows'])
T('вперёд пришедшего нет', all(r['v'][1] == 0 for r in g['rows'][8:]), g['rows']); l = Q(1, dataset='cash_plan', measures=['left'], period='today')['rows'][0]['v'][0]; T('осталось на сегодня', abs(l - sum(float(E(1, k, 0)['left']) for k in (1, 2))) < 1, l)
T('кассир: план только своей кассы', list(rows(Q(2, dataset='cash_plan', x='desk', measures=['plan'], period='next_7d'))) == ['Каса Північ']); T('инкассатора и закрытой кассы в плане нет', set(rows(Q(1, dataset='cash_plan', x='desk', measures=['plan', 'came'], top=50))) == {'Каса Північ', 'Каса Південь'})
T('слишком длинный период — понятная ошибка', 'too many days' in str(Q(1, dataset='cash_plan', x='day', period='90d'))); r = Q(1, dataset='cash_plan', x='day', split='desk', measures=['plan'], period='next_7d'); T('план по кассам столбцами', isinstance(r, dict) and len(r['series']) == 2, r)
r = Q(1, dataset='cash_plan', x='counterparty', measures=['plan'], period='next_7d', top=5); T('кого ждём больше всего', isinstance(r, dict) and len(r['rows']) == 5, r)
T('график с планом сохранить можно', one("""select app_private.chart_ok('{"id":"c123","title":"x","type":"bar","q":{"dataset":"cash_plan"}}')""") == 't'); T('чужой набор — нет', one("""select app_private.chart_ok('{"id":"c123","title":"x","type":"bar","q":{"dataset":"users"}}')""") == 'f')
print('ИТОГО', f'FAIL {bad}' if bad else 'PASS'); sys.exit(1 if bad else 0)

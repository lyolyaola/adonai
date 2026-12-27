#!/usr/bin/env python3
"""«Касса на день» на объёме года: 62 тыс. ордеров, 13 тыс. расходных документов один-эс, 900 выдач под отчёт, 500 физлиц, 300 ордеров и 250 чеков с сайта. python3 volume.py <база с миграцией и сидом cash_to_1c>.
Пороги с запасом: ловят запрос, который на объёме перестал открываться (первый вид отчёта искал каждого водителя заново по всему журналу)."""
import json, subprocess, sys, time
DB = sys.argv[1]; U = '00000000-0000-0000-0000-0000000000a3'; D = '00000000-0000-0000-0000-00000000d002'; bad = 0
def sql(q, u=False):
    c = json.dumps({'sub': U, 'role': 'authenticated'}); pre = f"set role authenticated; select set_config('request.jwt.claims','{c}',false), set_config('request.jwt.claim.sub','{U}',false);" if u else ''
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=pre + q, text=True, capture_output=True, cwd='/')
    if r.returncode: print('FAIL | запрос:', r.stderr[:500]); sys.exit(1)
    return r.stdout.strip().split('\n')[-1]
sql(f"""begin; set session_replication_role = replica;
create temp table n as select g n, now() - interval '330 days' * (1 - g / 62000.0) - interval '26 hours' as at, case when g % 5 < 3 then '{D}' else '00000000-0000-0000-0000-00000000d001' end::uuid as desk from generate_series(1, 62000) g;
insert into public.onec_raw(meta, id, kind, data) select 'Справочник.Подразделения', 'vt' || g, 'ref', jsonb_build_object('Наименование', 'тт Точка ' || g) from generate_series(1, 60) g on conflict do nothing;
insert into public.onec_persons(code_1c, name) select 'vf' || g, 'Людина Номер ' || g from generate_series(1, 500) g on conflict do nothing;
insert into public.cash_ops(desk_id, op_at, direction, kind, amount, counterparty_name, purpose, onec_id, onec_no, onec, entered_by_name)
 select desk, at, case when n % 5 = 0 then 'out' else 'in' end, case when n % 70 = 0 then 'accountable' when n % 5 = 0 then (array['supplier', 'salary', 'other_out'])[1 + n % 3] else 'retail' end, 100 + n % 900,
  case when n % 70 = 0 then 'Людина Номер ' || (1 + n / 70 % 90) when n % 5 = 0 then 'Отримувач ' || (n % 140) else 'ТТ Точка ' || (1 + n % 60) end, case when n % 15 = 0 then 'Затраты подразделения' else '' end, 'v' || n, 'v' || n, jsonb_build_object('dept', 'тт Точка ' || (1 + n % 60)), 'x' from n;
insert into public.onec_raw(meta, id, kind, data, doc_at) select 'Документ.РасходныйКассовыйОрдер', 'v' || n, 'doc', jsonb_build_object('Контрагент', case when n % 70 = 0 then 'Справочник.ФизическиеЛица:vf' || (1 + n / 70 % 90) when n % 3 = 0 then 'Справочник.ФизическиеЛица:vf' || (100 + n % 300) else 'Справочник.Контрагенты:q' || n end, 'Сума', repeat(md5(n::text), 60)), at from n where n % 5 = 0;
insert into public.fleet_drivers(id, name, active, removed_1c) overriding system value select 5000 + g, 'Водій Без Картки ' || g, true, false from generate_series(1, 16) g;
insert into app_private.cash_wait(draft_id, desk_id, op_at, direction, kind, amount, counterparty_name, purpose, via_name, entered_by_name) select gen_random_uuid(), '{D}', now() - interval '1 day' * (g % 30) - interval '2 hours', 'out', case when g % 2 = 0 then 'accountable' else 'supplier' end, 500 + g, case when g % 2 = 0 then 'Водій Без Картки ' || (1 + g % 16) else 'Постачальник ' || g end, '', case when g % 2 = 1 then 'Водій Без Картки ' || (1 + g % 16) end, 'x' from generate_series(1, 300) g;
insert into app_private.cash_person_costs(key, person, desk_id, day, wait_id, kind, amount, note, no_receipt) select gen_random_uuid(), counterparty_name, desk_id, app_private.kyiv_day(op_at), id, 'fuel', 50, 'x', true from app_private.cash_wait where kind = 'accountable';
insert into app_private.cash_person_costs(key, person, desk_id, day, wait_id, kind, amount, note, no_receipt) select gen_random_uuid(), counterparty_name, desk_id, app_private.kyiv_day(now()), id, 'wash', 5, 'x', true from app_private.cash_wait where kind = 'accountable' order by id limit 100;
commit; analyze;""")
def T(name, lim, **p):
    global bad; q = f"select length(public.cash_day($j${json.dumps(p, ensure_ascii=False)}$j$)::text)"; best = 99
    for _ in range(2): t = time.time(); n = sql(q, True); best = min(best, time.time() - t)
    ok = best < lim and int(n) > 50; bad += not ok; print(('PASS' if ok else 'FAIL') + f' | {name}: {best:.2f} с, порог {lim} с, ответ {int(n) // 1024} КБ')
T('день открывается', 2.5, action='load', desk=D); T('отчёт по всем за год', 3, action='report', **{'from': sql("select (app_private.kyiv_day(now()) - 360)::text"), 'to': sql('select app_private.kyiv_day(now())::text')})
T('один человек за год', 3, action='report', key='f:vf5', **{'from': sql("select (app_private.kyiv_day(now()) - 360)::text"), 'to': sql('select app_private.kyiv_day(now())::text')}); T('договоры для окна ордера', 1, action='contracts', desk=D, kind='supplier', cp='9001')
print('ИТОГО', 'FAIL' if bad else 'PASS'); sys.exit(1 if bad else 0)

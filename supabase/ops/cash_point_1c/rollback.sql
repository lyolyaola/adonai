-- Откат 20261230_cash_z_point_1c.sql: отправка кассы как в 20261229_cash_1c_once.sql. Повторять можно.
-- Столбцы uid2 и req и соответствия расходов остаются: в них ключи документов, которые уже лежат в один-эс, и ответы людей.
begin;
do $do$
declare e record; d text; n int; M constant text := $m$('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер', 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств')$m$;
  M2 constant text := $m$('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер', 'Документ.ВыплатаЗарплатыВРознице', 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств')$m$;
begin
  if to_regprocedure('app_private.cash_1c_point(bigint)') is null then return; end if;
  for e in select * from (values
    (1, 'public.exchange_cash_queue(text,integer)', $a$sent_ver = coalesce(sent_ver, r.ver), req = coalesce(d->'f'->>'osn', req) where$a$, $b$sent_ver = coalesce(sent_ver, r.ver) where$b$, 1),
    (2, 'public.exchange_cash_queue(text,integer)', $a$ if r.uid2 is not null and not (d->'f') ? 'vn' then s := s || 'vn_off=' || r.uid2 || E'\n'; end if;
      for x in select key, value from jsonb_each_text(d->'f')$a$, $b$ for x in select key, value from jsonb_each_text(d->'f')$b$, 1),
    (3, 'public.exchange_cash_queue(text,integer)', $a$      d := null; continue when not app_private.cash_1c_sendable(r.op_id);$a$, $b$      continue when not app_private.cash_1c_sendable(r.op_id);$b$, 1),
    (4, 'public.exchange_cash_queue(text,integer)', $a$|| coalesce(E'\nvn=' || r.uid2, '') || E'\ndel=1\nend=\n';$a$, $b$|| E'\ndel=1\nend=\n';$b$, 1),
    (5, 'app_private.onec_cash_sync(integer)', $a$select o, m.desk_id, m.t0, (m.t1 is null or o.doc_at < m.t1), 'pay', o.id$a$, $b$select o, m.desk_id, m.t0, true, 'pay', o.id$b$, 1),
    (6, 'app_private.cash_1c_fn(jsonb)', $a$when 'shop' then o.counterparty_id::text when 'cost' then nullif(app_private.cash_1c_words(o.purpose), '') end;
    if not exists (select 1 from jsonb_array_elements(case when p->>'kind' = 'cost' then app_private.cash_1c_cost_options(o.id) else app_private.cash_1c_options(p->>'kind') end) e$a$, $b$when 'shop' then o.counterparty_id::text end;
    if not exists (select 1 from jsonb_array_elements(app_private.cash_1c_options(p->>'kind')) e$b$, 1),
    (7, 'app_private.cash_1c_fn(jsonb)', $a$    if p->>'kind' = 'cost' then
      if not exists (select 1 from public.cash_ops q where q.id = nullif(p->>'op', '')::bigint and app_private.cash_ok(q.desk_id, q.company_id)) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
      return app_private.cash_1c_cost_options((p->>'op')::bigint); end if;
    if p->>'kind' not in ('item', 'shop', 'person') then$a$, $b$    if p->>'kind' not in ('item', 'shop', 'person') then$b$, 1),
    (8, 'app_private.cash_1c_fn(jsonb)', $a$no_1c = r.data->>'Номер', req = case when o.kind = 'salary' then r.data->>'ДокументОснование' else z.req end,
          uid2 = case when app_private.cash_1c_point(o.id) and r.data->'ТЧ.РасшифровкаПлатежа'->0->>'ДокументРасчетовСКонтрагентом' like 'Документ.ПоступлениеТоваровУслугВНТТ:%' and not exists (select 1 from app_private.cash_1c y where y.uid2 = split_part(r.data->'ТЧ.РасшифровкаПлатежа'->0->>'ДокументРасчетовСКонтрагентом', ':', 2))
            then split_part(r.data->'ТЧ.РасшифровкаПлатежа'->0->>'ДокументРасчетовСКонтрагентом', ':', 2) else z.uid2 end, sent_at = now(),$a$, $b$no_1c = r.data->>'Номер', sent_at = now(),$b$, 1),
    (9, 'app_private.cash_1c_fn(jsonb)', $a$coalesce(r.data->>'Касса', r.data->>'БанковскийСчетКасса') is distinct from app_private.cash_1c_kassa(o.desk_id)$a$, $b$r.data->>'Касса' is distinct from app_private.cash_1c_kassa(o.desk_id)$b$, 1),
    (10, 'app_private.cash_1c_fn(jsonb)', $a$where m.kassa_1c in (r.data->>'Касса', r.data->>'КассаПолучатель', r.data->>'БанковскийСчетКасса')$a$, $b$where m.kassa_1c in (r.data->>'Касса', r.data->>'КассаПолучатель')$b$, 1),
    (11, 'app_private.cash_1c_fn(jsonb)', $a$e.data->>'ПринятоОт', e.data->>'Выдать', e.data->>'КраткийСоставДокумента')$a$, $b$e.data->>'ПринятоОт', e.data->>'Выдать')$b$, 1),
    (12, 'app_private.cash_1c_fn(jsonb)', $a$m on m.kassa_1c = coalesce(x.data->>'Касса', x.data->>'БанковскийСчетКасса')$a$, $b$m on m.kassa_1c = x.data->>'Касса'$b$, 1),
    (13, 'app_private.cash_1c_fn(jsonb)', $a$app_private.cash_1c_kassa(q.desk_id) = coalesce(e.data->>'Касса', e.data->>'БанковскийСчетКасса')$a$, $b$app_private.cash_1c_kassa(q.desk_id) = e.data->>'Касса'$b$, 1),
    (14, 'app_private.cash_1c_fn(jsonb)', $a$from app_private.cash_1c z where z.acked <> z.ver or exists (select 1 from public.onec_raw e where e.meta = 'Документ.ПоступлениеТоваровУслугВНТТ' and e.id = z.uid2 and e.at > z.acked_at) or exists ($a$, $b$from app_private.cash_1c z where z.acked <> z.ver or exists ($b$, 1),
    (15, 'app_private.cash_1c_fn(jsonb)', M2, M, 3),
    (16, 'app_private.cash_1c_seen(integer)', M2, M, 1),
    (17, 'public.exchange_cash_queue(text,integer)', $a$  perform app_private.cash_1c_adopt();
  perform app_private.cash_1c_costs_pull();$a$, $b$  perform app_private.cash_1c_adopt();$b$, 1),
    (18, 'app_private.cash_1c_fn(jsonb)', $a$  elsif act = 'list' then
    if exists (select 1 from app_private.cash_1c z where z.uid2 is not null and z.acked <> z.ver) then perform app_private.cash_1c_costs_pull(); end if;
    perform$a$, $b$  elsif act = 'list' then
    perform$b$, 1),
    (19, 'app_private.cash_1c_state(app_private.cash_1c,public.cash_ops)', $a$app_private.cash_1c_ct_diff(o, r.data) then k := 'ct'; end if;
    end if;
    if k is null and z.uid2 is not null and o.cancelled_at is null and app_private.cash_1c_point(o.id) and exists (select 1 from public.onec_raw e where e.meta = 'Документ.ПоступлениеТоваровУслугВНТТ' and e.id = z.uid2 and e.at > z.acked_at
        and (e.removed or (e.data->>'СуммаДокумента')::numeric is distinct from o.amount)) then k := 'vn'; end if;
    if k is null and r.id is not null and o.cancelled_at is null and o.kind <> 'salary' and exists (select 1 from app_private.cash_op_day y where y.op_id = o.id and y.project_1c is not null and position('Справочник.Проекты:' || y.project_1c in coalesce(r.data->>'Проект', '') || coalesce(r.data->>'ТЧ.РасшифровкаПлатежа', '')) = 0
        and position('Проект: ' in coalesce(r.data->>'Комментарий', '')) = 0) then k := 'project'; end if;$a$, $b$app_private.cash_1c_ct_diff(o, r.data) then k := 'ct'; end if;
    end if;$b$, 1),
    (20, 'app_private.cash_1c_twins(bigint)', $a$     and not (k.who = 'seller' and (r.data->>'Подразделение' <> 'Справочник.Подразделения:' || o.dept_1c or app_private.cash_1c_words(r.data->>'КраткийСоставДокумента') <> app_private.cash_1c_words(o.counterparty_name)))
     and not (app_private.cash_1c_point(o.id) and (r.data->>'Подразделение' is distinct from 'Справочник.Подразделения:' || o.dept_1c or r.data->>'ВидОперации' not like '%:ОплатаПоставщику'))
     and not (k.who = 'shop' and$a$, $b$     and not (k.who = 'shop' and$b$, 1),
    (21, 'app_private.cash_1c_twins(bigint)', $a$     and coalesce(r.data->>'Касса', r.data->>'БанковскийСчетКасса') = app_private$a$, $b$     and r.data->>'Касса' = app_private$b$, 1),
    (22, 'app_private.cash_1c_skip(text,text,jsonb,timestamptz)', $a$'Документ.РасходныйКассовыйОрдер') and not exists (select 1 from app_private.cash_1c z where z.uid = p_id and app_private.cash_1c_point(z.op_id)) and ($a$, $b$'Документ.РасходныйКассовыйОрдер') and ($b$, 1),
    (23, 'app_private.cash_1c_touch(bigint)', $a$from app_private.cash_split s where s.op_id = p_op and s.off_at is null), '')
      || coalesce((select concat_ws('/', '|', y.point, y.via_name, y.project_1c) from app_private.cash_op_day y where y.op_id = p_op and (y.point or y.via_name is not null or y.project_1c is not null)), '') || coalesce('|c' || nullif(btrim(to_jsonb(o)->>'comment'), ''), ''));$a$, $b$from app_private.cash_split s where s.op_id = p_op and s.off_at is null), ''));$b$, 1),
    (24, 'app_private.cash_1c_touch(bigint)', $a$  if z.op_id is not null then
    if z.uid2 is null and app_private.cash_1c_point(p_op) then update app_private.cash_1c set uid2 = gen_random_uuid()::text where op_id = p_op returning * into z; end if;
    if z.uid2 is not null then perform app_private.cash_1c_costs_pull(); end if;
    h := md5($a$, $b$  if z.op_id is not null then
    h := md5($b$, 1),
    (25, 'app_private.cash_1c_touch(bigint)', $a$o.cancelled_at is null and app_private.cash_1c_paired$a$, $b$o.cancelled_at is null and o.kind <> 'salary' and app_private.cash_1c_paired$b$, 1),
    (26, 'app_private.cash_1c_doc(bigint)', $a$    -- и ту, что внесли на сайте сегодня: из один-эс она ещё не вернулась
    select 'Документ.РасходныйКассовыйОрдер:' || q.id into v from (select r.id, r.doc_at at from public.onec_raw r where r.meta = 'Документ.РасходныйКассовыйОрдер' and r.kind = 'doc' and not r.removed
       and r.doc_at <= o.op_at and r.data->>'Контрагент' = w and split_part(r.data->>'ВидОперации', ':', 2) = 'ВыдачаДенежныхСредствПодотчетнику'
      union all select y.uid, i.op_at from public.cash_ops i join app_private.cash_1c y on y.op_id = i.id where i.kind = 'accountable' and i.cancelled_at is null and i.op_at <= o.op_at and i.op_at > o.op_at - interval '60 days'
       and app_private.cash_1c_person_key(i) = app_private.cash_1c_person_key(o)) q order by q.at desc limit 1;$a$, $b$    select 'Документ.РасходныйКассовыйОрдер:' || r.id into v from public.onec_raw r where r.meta = 'Документ.РасходныйКассовыйОрдер' and r.kind = 'doc' and not r.removed
       and r.doc_at <= o.op_at and r.data->>'Контрагент' = w and split_part(r.data->>'ВидОперации', ':', 2) = 'ВыдачаДенежныхСредствПодотчетнику' order by r.doc_at desc limit 1;$b$, 1),
    (27, 'app_private.cash_1c_doc(bigint)', $a$'cp', w, 'name', coalesce(case when k.who = 'contract' then (select nullif(btrim(y.via_name), '') from app_private.cash_op_day y where y.op_id = o.id) end, o.counterparty_name),$a$, $b$'cp', w, 'name', o.counterparty_name,$b$, 1),
    (28, 'app_private.cash_1c_doc(bigint)', $a$  if app_private.cash_1c_point(o.id) then return case when o.kind = 'other_out' then app_private.cash_1c_point_doc(o.id, f) else jsonb_build_object('err', 'kind') end; end if;
  if k.who = 'seller' then return app_private.cash_1c_salary_doc(o.id, f); end if;
  if k.who = 'desk' then
    select$a$, $b$  if k.who = 'desk' then
    select$b$, 1),
    (29, 'app_private.cash_1c_kind(text)', $a$    ('salary', 'Документ.ВыплатаЗарплатыВРознице', '', 0, 'seller'),
    ('to_desk', 'Документ.Внутр$a$, $b$    ('to_desk', 'Документ.Внутр$b$, 1),
    (30, 'app_private.cash_1c_doc(bigint)', $a$coalesce(o.doc_no::text, 'банк') || coalesce(', ' || o.entered_by_name, '') || coalesce('; ' || nullif(nullif(btrim(to_jsonb(o)->>'comment'), ''), btrim(o.purpose)), ''))
    || jsonb_strip_nulls(jsonb_build_object('project', (select 'Справочник.Проекты:' || y.project_1c from app_private.cash_op_day y where y.op_id = o.id)));$a$, $b$coalesce(o.doc_no::text, 'банк') || coalesce(', ' || o.entered_by_name, ''));$b$, 1),
    (31, 'app_private.onec_cash_sync(integer)', $a$(m.t1 is null or o.doc_at < m.t1 or app_private.cash_1c_salary(o.meta, o.data) and not app_private.cash_1c_pay_same(m.desk_id, o.data, o.doc_at)) ours$a$, $b$(m.t1 is null or o.doc_at < m.t1 or app_private.cash_1c_salary(o.meta, o.data)) ours$b$, 1),
    (32, 'app_private.cash_1c_fn(jsonb)', $a$and (not app_private.cash_1c_salary(x.meta, x.data) or app_private.cash_1c_pay_same(m.desk_id, x.data, x.doc_at))
$a$, $b$and not app_private.cash_1c_salary(x.meta, x.data)
$b$, 1)
  ) v(i, fn, a, b, cnt) order by i loop
    d := pg_get_functiondef(e.fn::regprocedure);
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> e.cnt then raise exception '%: место для отката найдено % раз вместо %: %', e.fn, n, e.cnt, left(e.a, 70); end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;
create or replace function app_private.cash_1c_guard(p_desk uuid, p_at timestamptz, p_kind text) returns void language plpgsql stable security definer set search_path to '' as $f$
begin
  if app_private.cash_1c_kassa(p_desk) is null then return; end if;
  if app_private.desk_ledger(p_desk, app_private.kyiv_day(p_at)) = '1c' then raise exception using errcode = '22023', message = 'desk_1c'; end if;
  if p_kind = 'salary' then raise exception using errcode = '22023', message = 'salary_1c'; end if;
end $f$;
create or replace function app_private.cash_1c_salary(p_meta text, p_data jsonb) returns boolean language sql immutable set search_path to '' as $f$
  select p_meta = 'Документ.ВыплатаЗарплатыВРознице' or (p_meta = 'Документ.РасходныйКассовыйОрдер' and p_data->>'ВидОперации' ~ 'ЗаработнойПлат|Зарплат') $f$;
-- черновики в журнале стоят: зарплата снова ждёт ведомость из один-эс, как в 20261230_cash_table.sql
do $do$ declare e record; d text; begin
  if to_regprocedure('app_private.cash_shop_1c(text)') is null then return; end if;
  for e in select * from (values
    ('app_private.cash_fast_fn(jsonb)', $a$else td end) = '1c' then continue$a$, $b$else td end) = '1c' or r.data->>'kind' = 'salary' and app_private.cash_1c_kassa(v_desk) is not null then continue$b$),
    ('app_private.cash_fast_fn(jsonb)', $a$app_private.desk_ledger(v_desk, v_dt) = '1c' then$a$, $b$app_private.desk_ledger(v_desk, v_dt) = '1c' or x->>'kind' = 'salary' and app_private.cash_1c_kassa(v_desk) is not null then$b$),
    ('app_private.cash_wait_add(uuid,jsonb)', $a$app_private.desk_ledger(v_desk, app_private.kyiv_day(v_at)) <> '1c' then raise$a$, $b$app_private.desk_ledger(v_desk, app_private.kyiv_day(v_at)) <> '1c' and not (v_kind is not distinct from 'salary' and app_private.cash_1c_kassa(v_desk) is not null) then raise$b$)
  ) v(fn, a, b) loop
    d := pg_get_functiondef(e.fn::regprocedure); if position(e.b in d) > 0 then continue; end if;
    if position(e.a in d) = 0 then raise exception 'откат: % — место не найдено', e.fn; end if; execute replace(d, e.a, e.b);
  end loop; end $do$;
drop index if exists app_private.cash_1c_uid2;
drop function if exists app_private.cash_1c_pay_same(uuid, jsonb, timestamptz);
drop function if exists app_private.cash_1c_cost_options(bigint);
drop function if exists app_private.cash_1c_point_doc(bigint, jsonb);
drop function if exists app_private.cash_1c_salary_doc(bigint, jsonb);
drop function if exists app_private.cash_1c_costs(uuid);
drop function if exists app_private.cash_1c_costs_pull();
drop table if exists app_private.cash_1c_cost;  -- только выжимка из документов обмена, соберётся заново
alter table app_private.cash_1c_cfg drop column if exists cost_at;
drop function if exists app_private.cash_1c_point(bigint);
drop function if exists app_private.cash_1c_words(text);
-- таблицу признаков завела касса; если её заводила только эта миграция и она пустая, убираем
do $$ begin
  if to_regclass('app_private.cash_op_day') is null then return; end if;
  if not exists (select 1 from app_private.cash_op_day) and not exists (select 1 from pg_trigger t where t.tgrelid = 'app_private.cash_op_day'::regclass and not t.tgisinternal) then drop table app_private.cash_op_day; end if;
end $$;
commit;

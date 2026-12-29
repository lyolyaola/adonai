-- LEDGER-SEQ-001: «Восстановить последовательность» запускается, пересчитывает кусками и не оставляет дублей. Сам пересчёт миграция НЕ запускает.
-- 1) update gl_state без условия сайту запрещён (safeupdate, SQLSTATE 21000): добавлено where one; два нажатия сразу запускают один пересчёт;
-- 2) дата обязательна и не в будущем (bad_from): запуск «за всё время» случайно больше не получится;
-- 3) документы раньше выбранной даты не трогаются совсем, в том числе касса (раньше касса переписывалась вся, за все годы);
-- 4) каждый кусок записывается отдельно: человек, который правит документ во время пересчёта, ждёт один кусок, а не весь заход до 20 секунд;
--    правка документа и пересчёт ждут друг друга, поэтому двойных проводок не бывает;
-- 5) сменились правила посреди пересчёта: он начинается с начала, а не заканчивается наполовину по старым правилам;
-- 6) gl_seq_status отдаёт, сколько пройдено (pct), в журнал пишется, сколько документов изменилось (n).
-- Откат: supabase/ops/gl_seq_safe/rollback.sql
begin;
alter table app_private.gl_state add column if not exists op_pos bigint, add column if not exists run_n int not null default 0;

-- пишет проводки: общий замок; пересчёт берёт его один на весь кусок
create or replace function app_private.gl_lock() returns void language sql set search_path to '' as $$ select pg_advisory_xact_lock_shared(hashtextextended('adonai-gl-lines', 0)) $$;

CREATE OR REPLACE FUNCTION app_private.gl_lines_tx(p_ids uuid[])
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select app_private.gl_lock();
  delete from app_private.gl_lines where tx_id = any (p_ids);
  insert into app_private.gl_lines (tx_id, company_id, d, dt, ct, amount, note)
  select t.id, c.id, app_private.dmy(t.source_dat_od), l.dt, l.ct, l.amount, l.note
  from public.bank_transactions t join public.bank_companies c on c.tax_id = t.owner_tax_id
  cross join lateral app_private.gl_tx_lines(t) l
  where t.id = any (p_ids) and t.acc = 'both' and l.dt is not null and l.ct is not null and l.amount is not null;
$function$;

CREATE OR REPLACE FUNCTION app_private.gl_lines_op(p_ids bigint[])
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select app_private.gl_lock();
  delete from app_private.gl_lines where op_id = any (p_ids);
  insert into app_private.gl_lines (op_id, company_id, d, dt, ct, amount, note)
  select o.id, o.company_id, (o.op_at at time zone 'Europe/Kyiv')::date, l.dt, l.ct, l.amount, l.note
  from public.cash_ops o cross join lateral app_private.gl_op_lines(o) l
  where o.id = any (p_ids) and o.acc = 'both' and l.dt is not null and l.ct is not null and l.amount is not null;
$function$;

-- сверяет проводки с документами и переписывает только разошедшиеся; документы раньше p_from не смотрит. Возвращает, сколько документов исправлено
create or replace function app_private.gl_fix_tx(p_ids uuid[], p_from date) returns int
language plpgsql security definer set search_path to 'public', 'app_private', 'pg_temp' as $f$
declare r int;
begin
  perform app_private.gl_lock();
  with doc as (select t.id from public.bank_transactions t where t.id = any (p_ids) and (p_from is null or app_private.dmy(t.source_dat_od) >= p_from)),
  n as (
    select t.id tx_id, c.id company_id, app_private.dmy(t.source_dat_od) d, l.dt, l.ct, l.amount, l.note
    from public.bank_transactions t join doc on doc.id = t.id join public.bank_companies c on c.tax_id = t.owner_tax_id
    cross join lateral app_private.gl_tx_lines(t) l
    where t.acc = 'both' and l.dt is not null and l.ct is not null and l.amount is not null),
  nh as (select tx_id, md5(string_agg(concat_ws('|', company_id, d, dt, ct, amount, note), ',' order by dt, ct, amount, note)) h from n group by tx_id),
  ch0 as (select g.tx_id, md5(string_agg(concat_ws('|', g.company_id, g.d, g.dt, g.ct, g.amount, g.note), ',' order by g.dt, g.ct, g.amount, g.note)) h
          from app_private.gl_lines g join doc on doc.id = g.tx_id group by g.tx_id),
  ch as (select coalesce(nh.tx_id, ch0.tx_id) tx_id from nh full join ch0 on ch0.tx_id = nh.tx_id where nh.h is distinct from ch0.h),
  del as (delete from app_private.gl_lines where tx_id in (select tx_id from ch) returning 1),
  ins as (insert into app_private.gl_lines (tx_id, company_id, d, dt, ct, amount, note)
          select tx_id, company_id, d, dt, ct, amount, note from n where tx_id in (select tx_id from ch) returning 1)
  select count(*) into r from ch;
  return r;
end $f$;

create or replace function app_private.gl_fix_op(p_ids bigint[], p_from date) returns int
language plpgsql security definer set search_path to 'public', 'app_private', 'pg_temp' as $f$
declare r int;
begin
  perform app_private.gl_lock();
  with doc as (select o.id from public.cash_ops o where o.id = any (p_ids) and (p_from is null or (o.op_at at time zone 'Europe/Kyiv')::date >= p_from)),
  n as (
    select o.id op_id, o.company_id, (o.op_at at time zone 'Europe/Kyiv')::date d, l.dt, l.ct, l.amount, l.note
    from public.cash_ops o join doc on doc.id = o.id cross join lateral app_private.gl_op_lines(o) l
    where o.acc = 'both' and l.dt is not null and l.ct is not null and l.amount is not null),
  nh as (select op_id, md5(string_agg(concat_ws('|', company_id, d, dt, ct, amount, note), ',' order by dt, ct, amount, note)) h from n group by op_id),
  ch0 as (select g.op_id, md5(string_agg(concat_ws('|', g.company_id, g.d, g.dt, g.ct, g.amount, g.note), ',' order by g.dt, g.ct, g.amount, g.note)) h
          from app_private.gl_lines g join doc on doc.id = g.op_id group by g.op_id),
  ch as (select coalesce(nh.op_id, ch0.op_id) op_id from nh full join ch0 on ch0.op_id = nh.op_id where nh.h is distinct from ch0.h),
  del as (delete from app_private.gl_lines where op_id in (select op_id from ch) returning 1),
  ins as (insert into app_private.gl_lines (op_id, company_id, d, dt, ct, amount, note)
          select op_id, company_id, d, dt, ct, amount, note from n where op_id in (select op_id from ch) returning 1)
  select count(*) into r from ch;
  return r;
end $f$;

CREATE OR REPLACE FUNCTION app_private.gl_lines_tx_diff(p_ids uuid[], p_from date)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private', 'pg_temp'
AS $function$ select app_private.gl_fix_tx(p_ids, p_from) $function$;

-- один кусок пересчёта. idle: не запущен; busy: кто-то сейчас пишет проводки, повторить; more: есть ещё; done: закончен
create or replace function app_private.gl_seq_step() returns text
language plpgsql security definer set search_path to 'public', 'app_private', 'pg_temp' as $f$
declare s app_private.gl_state; ids uuid[]; ops bigint[]; k int;
begin
  if (select g.pos from app_private.gl_state g where g.one) is null then return 'idle'; end if;
  if not pg_try_advisory_xact_lock(hashtextextended('adonai-gl-lines', 0)) then return 'busy'; end if;
  select * into s from app_private.gl_state g where g.one for update skip locked;
  if not found then return 'busy'; end if;
  if s.pos is null then return 'idle'; end if;
  if s.op_pos is null then
    select array_agg(x.id order by x.id) into ids from (select t.id from public.bank_transactions t where t.id > s.pos order by t.id limit 500) x;
    if ids is not null then
      k := app_private.gl_fix_tx(ids, s.run_from);
      update app_private.gl_state set pos = ids[array_length(ids, 1)], run_n = run_n + k where one;
    else update app_private.gl_state set op_pos = -9223372036854775808 where one; end if;
    return 'more';
  end if;
  select array_agg(x.id order by x.id) into ops from (select o.id from public.cash_ops o where o.id > s.op_pos order by o.id limit 5000) x;
  if ops is not null then
    k := app_private.gl_fix_op(ops, s.run_from);
    update app_private.gl_state set op_pos = ops[array_length(ops, 1)], run_n = run_n + k where one;
    return 'more';
  end if;
  delete from app_private.gl_lines l where l.tx_id is not null and (s.run_from is null or l.d >= s.run_from)
    and not exists (select 1 from public.bank_transactions t where t.id = l.tx_id);
  delete from app_private.gl_lines l where l.op_id is not null and (s.run_from is null or l.d >= s.run_from)
    and not exists (select 1 from public.cash_ops o where o.id = l.op_id);
  update app_private.gl_state
     set pos = null, op_pos = null, built_at = now(), run_from = null, run_by = null,
         seq_from = case when s.run_from is null or s.run_from <= seq_from then null else seq_from end where one;
  insert into public.audit_log (section, tbl, row_id, action, new_data)
  values ('system', null, 'gl', 'seq_done', jsonb_build_object('from', to_char(s.run_from, 'DD.MM.YYYY'), 'n', s.run_n));
  return 'done';
end $f$;

-- заход по расписанию: куски подряд, каждый записан отдельно
create or replace procedure app_private.gl_seq_run(p_sec int default 20) language plpgsql as $f$
declare t0 timestamptz := clock_timestamp(); r text;
begin
  loop
    r := app_private.gl_seq_step(); commit;
    exit when r in ('idle', 'done') or clock_timestamp() - t0 > make_interval(secs => p_sec);
    if r = 'busy' then perform pg_sleep(0.3); end if;
  end loop;
end $f$;

CREATE OR REPLACE FUNCTION app_private.gl_lines_cron()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private', 'pg_temp'
AS $function$ select app_private.gl_seq_step() $function$;

CREATE OR REPLACE FUNCTION app_private.gl_seq_restore(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private', 'pg_temp'
AS $function$
declare v_from date := nullif(p->>'from', '')::date;
begin
  if not app_private.acc_edit('acc.rules') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_from is null or v_from > (now() at time zone 'Europe/Kyiv')::date then raise exception 'bad_from' using errcode = '22023'; end if;
  update app_private.gl_state set pos = '00000000-0000-0000-0000-000000000000', op_pos = null, run_n = 0, run_from = v_from, run_by = app_private.my_name() where one and pos is null;
  if not found then raise exception 'seq_busy' using errcode = 'P0001'; end if;
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, new_data)
  values (auth.uid(), app_private.my_name(), 'system', null, 'gl', 'seq_start', jsonb_build_object('from', to_char(v_from, 'DD.MM.YYYY')));
  return app_private.gl_seq_status();
end $function$;

CREATE OR REPLACE FUNCTION app_private.gl_seq_status()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app_private', 'pg_temp'
AS $function$
  select jsonb_build_object(
    'broken_from', s.seq_from, 'running', s.pos is not null, 'run_from', s.run_from, 'run_by', s.run_by,
    'pct', case when s.pos is null then null when s.op_pos is not null then 96
      else (95 * ('x' || left(s.pos::text, 8))::bit(32)::bigint / 4294967296)::int end,   -- номера платежей случайные, поэтому место в списке и есть доля пройденного
    'can', app_private.acc_view('acc.rules'))
  from app_private.gl_state s;
$function$;

CREATE OR REPLACE FUNCTION app_private.gl_dirty_trg()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private', 'pg_temp'
AS $function$
begin
  update app_private.gl_state
     set seq_from = least(coalesce(seq_from, 'infinity'::date), coalesce((select min(d) from app_private.gl_lines), current_date)),
         pos = case when pos is not null then '00000000-0000-0000-0000-000000000000'::uuid end, op_pos = null where one;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION app_private.gl_lines_rebuild()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private', 'pg_temp'
AS $function$
  update app_private.gl_state
     set seq_from = least(coalesce(seq_from, 'infinity'::date), coalesce((select min(d) from app_private.gl_lines), current_date)) where one;
$function$;

-- удаление документа тоже берёт общий замок до правки проводок
do $do$
declare e record; d text; n int; fn regprocedure;
begin
  for e in select * from (values
    ('app_private.gl_op_trg()', E'declare v uuid[];\nbegin\n', E'declare v uuid[];\nbegin\n  perform app_private.gl_lock();\n'),
    ('app_private.gl_tx_trg()', E'declare paired uuid[];\nbegin\n', E'declare paired uuid[];\nbegin\n  perform app_private.gl_lock();\n')) v(f, a, b) loop
    fn := to_regprocedure(e.f);
    if fn is null then raise exception 'нет функции %', e.f; end if;
    d := pg_get_functiondef(fn);
    continue when position(e.b in d) > 0;
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> 1 then raise exception '%: место для правки найдено % раз', fn, n; end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;

revoke all on function app_private.gl_lock(), app_private.gl_fix_tx(uuid[], date), app_private.gl_fix_op(bigint[], date), app_private.gl_seq_step() from public, anon, authenticated;
revoke all on procedure app_private.gl_seq_run(int) from public, anon, authenticated;
select cron.alter_job(job_id := j.jobid, command := 'call app_private.gl_seq_run()') from cron.job j where j.jobname = 'adonai-gl-rebuild';
commit;

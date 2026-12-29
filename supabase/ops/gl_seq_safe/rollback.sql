-- Откат 20261229100000_gl_seq_safe.sql: Главная книга как в v266. Проводки и журнал остаются. Идущий пересчёт останавливается, отметка «нарушена с» сохраняется. Повторять можно.
begin;
select cron.alter_job(job_id := j.jobid, command := $c$set statement_timeout = '90s'; select app_private.gl_lines_cron()$c$) from cron.job j where j.jobname = 'adonai-gl-rebuild';
CREATE OR REPLACE FUNCTION app_private.gl_dirty_trg()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private', 'pg_temp'
AS $function$
begin
  update app_private.gl_state
     set seq_from = least(coalesce(seq_from, 'infinity'::date), coalesce((select min(d) from app_private.gl_lines), current_date));
  return null;
end $function$
;

CREATE OR REPLACE FUNCTION app_private.gl_lines_cron()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private', 'pg_temp'
AS $function$
declare
  s record; ids uuid[]; t0 timestamptz := clock_timestamp();
begin
  select * into s from app_private.gl_state for update skip locked;
  if not found or s.pos is null then return; end if;
  loop
    select array_agg(id order by id) into ids
      from (select id from public.bank_transactions where id > s.pos order by id limit 500) x;
    if ids is null then
      delete from app_private.gl_lines l where l.tx_id is not null
        and not exists (select 1 from public.bank_transactions t where t.id = l.tx_id);
      delete from app_private.gl_lines l where l.op_id is not null
        and not exists (select 1 from public.cash_ops o where o.id = l.op_id);
      perform app_private.gl_lines_op(coalesce(array_agg(id), '{}')) from public.cash_ops;
      update app_private.gl_state
         set pos = null, built_at = now(), run_from = null, run_by = null,
             seq_from = case when s.run_from is null or s.run_from <= seq_from then null else seq_from end;
      insert into public.audit_log (section, tbl, row_id, action, new_data)
      values ('system', null, 'gl', 'seq_done', jsonb_build_object('from', to_char(s.run_from, 'DD.MM.YYYY')));
      return;
    end if;
    perform app_private.gl_lines_tx_diff(ids, s.run_from);
    s.pos := ids[array_length(ids, 1)];
    update app_private.gl_state set pos = s.pos;
    exit when clock_timestamp() - t0 > interval '20 seconds';
  end loop;
end $function$
;

CREATE OR REPLACE FUNCTION app_private.gl_lines_op(p_ids bigint[])
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from app_private.gl_lines where op_id = any (p_ids);
  insert into app_private.gl_lines (op_id, company_id, d, dt, ct, amount, note)
  select o.id, o.company_id, (o.op_at at time zone 'Europe/Kyiv')::date, l.dt, l.ct, l.amount, l.note
  from public.cash_ops o cross join lateral app_private.gl_op_lines(o) l
  where o.id = any (p_ids) and o.acc = 'both' and l.dt is not null and l.ct is not null and l.amount is not null;
$function$
;

CREATE OR REPLACE FUNCTION app_private.gl_lines_rebuild()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private', 'pg_temp'
AS $function$
  update app_private.gl_state
     set seq_from = least(coalesce(seq_from, 'infinity'::date), coalesce((select min(d) from app_private.gl_lines), current_date));
$function$
;

CREATE OR REPLACE FUNCTION app_private.gl_lines_tx(p_ids uuid[])
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from app_private.gl_lines where tx_id = any (p_ids);
  insert into app_private.gl_lines (tx_id, company_id, d, dt, ct, amount, note)
  select t.id, c.id, app_private.dmy(t.source_dat_od), l.dt, l.ct, l.amount, l.note
  from public.bank_transactions t join public.bank_companies c on c.tax_id = t.owner_tax_id
  cross join lateral app_private.gl_tx_lines(t) l
  where t.id = any (p_ids) and t.acc = 'both' and l.dt is not null and l.ct is not null and l.amount is not null;
$function$
;

CREATE OR REPLACE FUNCTION app_private.gl_lines_tx_diff(p_ids uuid[], p_from date)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private', 'pg_temp'
AS $function$
  with n as (
    select t.id tx_id, c.id company_id, app_private.dmy(t.source_dat_od) d, l.dt, l.ct, l.amount, l.note
    from public.bank_transactions t join public.bank_companies c on c.tax_id = t.owner_tax_id
    cross join lateral app_private.gl_tx_lines(t) l
    where t.id = any (p_ids) and t.acc = 'both' and l.dt is not null and l.ct is not null and l.amount is not null
      and (p_from is null or app_private.dmy(t.source_dat_od) >= p_from)),
  nh as (select tx_id, md5(string_agg(concat_ws('|', company_id, d, dt, ct, amount, note), ',' order by dt, ct, amount, note)) h from n group by tx_id),
  ch0 as (select tx_id, md5(string_agg(concat_ws('|', company_id, d, dt, ct, amount, note), ',' order by dt, ct, amount, note)) h
          from app_private.gl_lines where tx_id = any (p_ids) and (p_from is null or d >= p_from) group by tx_id),
  ch as (select coalesce(nh.tx_id, ch0.tx_id) tx_id from nh full join ch0 on ch0.tx_id = nh.tx_id where nh.h is distinct from ch0.h),
  del as (delete from app_private.gl_lines where tx_id in (select tx_id from ch) returning 1)
  insert into app_private.gl_lines (tx_id, company_id, d, dt, ct, amount, note)
  select tx_id, company_id, d, dt, ct, amount, note from n where tx_id in (select tx_id from ch);
$function$
;

CREATE OR REPLACE FUNCTION app_private.gl_op_trg()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v uuid[];
begin
  if tg_op = 'DELETE' then delete from app_private.gl_lines where op_id = old.id; v := array_remove(array[old.bank_tx_id], null);
  else
    perform app_private.gl_lines_op(array[new.id]);
    v := array_remove(array[new.bank_tx_id, case when tg_op = 'UPDATE' then old.bank_tx_id end], null);
  end if;
  if cardinality(v) > 0 then perform app_private.gl_lines_tx(v); end if;
  return null;
end $function$
;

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
  if (select pos from app_private.gl_state) is not null then raise exception 'seq_busy' using errcode = 'P0001'; end if;
  update app_private.gl_state set pos = '00000000-0000-0000-0000-000000000000', run_from = v_from, run_by = app_private.my_name();
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, new_data)
  values (auth.uid(), app_private.my_name(), 'system', null, 'gl', 'seq_start', jsonb_build_object('from', to_char(v_from, 'DD.MM.YYYY')));
  return app_private.gl_seq_status();
end $function$
;

CREATE OR REPLACE FUNCTION app_private.gl_seq_status()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app_private', 'pg_temp'
AS $function$
  select jsonb_build_object(
    'broken_from', s.seq_from, 'running', s.pos is not null, 'run_from', s.run_from, 'run_by', s.run_by,
    'can', app_private.acc_view('acc.rules'))
  from app_private.gl_state s;
$function$
;

CREATE OR REPLACE FUNCTION app_private.gl_tx_trg()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare paired uuid[];
begin
  if tg_op = 'DELETE' then delete from app_private.gl_lines g using old_rows o where g.tx_id = o.id;
  else perform app_private.gl_lines_tx(coalesce((select array_agg(id) from new_rows), '{}')); end if;
  if tg_op='DELETE' then
    if exists(select from old_rows where direction='C' and substring(account,16,4)='3570') then
      select array_agg(distinct t.id) into paired from old_rows y join public.bank_connections c on c.account=y.source_aut_cntr_acc and c.owner_tax_id=y.owner_tax_id join public.bank_transactions t on t.connection_id=c.id and t.account=c.account and t.currency=y.currency and t.bank_ref=y.bank_ref and t.source_aut_cntr_acc=y.account where y.direction='C' and substring(y.account,16,4)='3570' and t.direction='D' and t.source_aut_cntr_crf='14360570';
    end if;
  elsif exists(select from new_rows where direction='C' and substring(account,16,4)='3570') then
    select array_agg(distinct t.id) into paired from new_rows y join public.bank_connections c on c.account=y.source_aut_cntr_acc and c.owner_tax_id=y.owner_tax_id join public.bank_transactions t on t.connection_id=c.id and t.account=c.account and t.currency=y.currency and t.bank_ref=y.bank_ref and t.source_aut_cntr_acc=y.account where y.direction='C' and substring(y.account,16,4)='3570' and t.direction='D' and t.source_aut_cntr_crf='14360570';
  end if;
  if cardinality(paired)>0 then
    perform app_private.gl_lines_tx_diff(paired,null::date);
  end if;
  return null;
end $function$
;

drop procedure if exists app_private.gl_seq_run(int);
drop function if exists app_private.gl_seq_step(), app_private.gl_fix_tx(uuid[], date), app_private.gl_fix_op(bigint[], date), app_private.gl_lock();
update app_private.gl_state set pos = null, run_from = null, run_by = null where one and pos is not null;
alter table app_private.gl_state drop column if exists op_pos, drop column if exists run_n;
commit;

-- Прежние комментарии кассы для подсказки в черновиках дня (Оля, 28.12.2026: «в комментарии, чтобы подтягивало похожие комментарии, чтобы их не вводить 100 раз»).
-- Только читает. Только ордера этой кассы, которые человеку и так видны в журнале (касса, организации), и только с правом на тексты.
-- Комментарий сайта берётся как есть; в один-эс это слова после « · » в назначении («Договір: … · текст»), договоры и накладные не отдаём.
create or replace function app_private.cash_comments_fn(p jsonb) returns jsonb
language plpgsql stable security definer set search_path to '' set jit to 'off' as $$
declare v_desk uuid := nullif(p->>'desk', '')::uuid; D constant text := 'Справочник.Подразделения:';
begin
  if auth.uid() is null or not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_desk is null or not app_private.desk_ok(v_desk) or not exists (select 1 from public.cash_desks k where k.id = v_desk and k.active) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not app_private.acc_view('data.free_text') then return jsonb_build_object('desk', v_desk, 'rows', '[]'::jsonb); end if;
  return (with ok as materialized (select k.company_id from app_private.cash_ok_set() k where k.desk_id = v_desk),
    q as (select coalesce(nullif(btrim(o.comment), ''), case when position(' · ' in o.purpose) > 0 then substr(o.purpose, position(' · ' in o.purpose) + 3)
              when o.kind in ('other_out', 'other_in', 'accountable') and o.purpose !~* '^(договір|остаток «|перемещение|платіжна)' then o.purpose end) t,
            o.direction dir, o.kind, coalesce(o.purpose, '') ~* '(затрат|расход|витрат)' pt, coalesce(o.onec->>'dept', app_private.onec_ref_name(D || o.dept_1c)) dn, coalesce(o.counterparty_id::text, 'n:' || o.counterparty_name) key, o.op_at
          from public.cash_ops o where o.desk_id = v_desk and o.op_at > now() - interval '365 days' and o.cancelled_at is null and o.kind not in ('from_bank', 'to_bank', 'from_desk', 'to_desk')
            and (coalesce(o.comment, '') <> '' or o.kind <> 'retail' and coalesce(o.purpose, '') <> '') and exists (select 1 from ok where ok.company_id is not distinct from o.company_id)
        union all
        select coalesce(nullif(btrim(w.comment), ''), case when w.point then w.purpose end), w.direction, w.kind, w.point, app_private.onec_ref_name(D || w.dept_1c), coalesce(w.counterparty_id::text, 'n:' || w.counterparty_name), w.op_at
          from app_private.cash_wait w where w.desk_id = v_desk and w.op_at > now() - interval '365 days' and w.cancelled_at is null and exists (select 1 from ok where ok.company_id is not distinct from w.company_id)),
    c as (select regexp_replace(btrim(q.t), '\s+', ' ', 'g') t, q.dir, case when q.kind = 'salary' then 'salary' when q.pt and (q.kind = 'other_out' or q.dn like 'тт %') then 'point' else q.kind end k, coalesce(q.dn, '') dn, coalesce(q.key, '') key, q.op_at from q where coalesce(q.t, '') <> ''),
    -- одни цифры — не комментарий; номера карт, счетов и телефонов в подсказку не идут
    g as (select (array_agg(c.t order by c.op_at desc))[1] t, c.dir, c.k, c.dn, c.key, count(*) n, max(c.op_at) last from c
          where c.t ~ '[[:alpha:]]{2}' and length(c.t) <= 200 and c.t !~ '([0-9][[:space:]().\-/]*){9}' and app_private.mask_acc_text(c.t) = c.t group by lower(c.t), c.dir, c.k, c.dn, c.key order by max(c.op_at) desc limit 1000)
    select jsonb_build_object('desk', v_desk, 'rows', coalesce(jsonb_agg(jsonb_build_object('comment', g.t, 'dir', g.dir, 'k', g.k, 'dept', g.dn, 'key', g.key, 'n', g.n, 'last', app_private.kyiv_day(g.last)) order by g.last desc), '[]'::jsonb)) from g);
end $$;
create or replace function public.cash_comments(p jsonb) returns jsonb language sql stable set search_path to '' as $$ select app_private.out_mask(app_private.cash_comments_fn(p)) $$;
do $$
declare f text;
begin
  foreach f in array array['app_private.cash_comments_fn(jsonb)', 'public.cash_comments(jsonb)'] loop
    execute format('revoke all on function %s from public, anon', f); execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
notify pgrst, 'reload schema';

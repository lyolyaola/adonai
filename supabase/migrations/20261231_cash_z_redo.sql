-- Исправить или убрать ордера, внесённые на сайте (Оля, 28.12.2026: «ввели не туда, изменить уже не можем», «нужна доработка исправление и правок документов»).
-- Прежние ордера зачёркиваются, а новые записываются одним действием: не прошло новое — прежние остаются как были.
-- Только ордера сайта, которые ещё ждут один-эс. Пришедшие оттуда и уже слитые не меняются. Права те же, что у внесения и удаления.
-- Повтор безопасен. Откат: supabase/ops/cash_redo/rollback.sql (столбцы с данными остаются).
begin;
alter table app_private.cash_wait add column if not exists redo_of bigint[], add column if not exists redo_to bigint[];  -- вместо каких ордеров записан; какими заменён

create or replace function app_private.cash_redo_fn(p jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_old bigint[]; v_rows jsonb := coalesce(nullif(p->'rows', 'null'::jsonb), '[]'::jsonb); v_new bigint[]; v_desk uuid[] := '{}'; w app_private.cash_wait; i bigint; res jsonb; e jsonb;
begin
  if auth.uid() is null or not app_private.acc_edit('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if jsonb_typeof(p->'cancel') is distinct from 'array' or jsonb_array_length(p->'cancel') not between 1 and 50 or jsonb_typeof(v_rows) <> 'array' or jsonb_array_length(v_rows) > 50
     or exists (select 1 from jsonb_array_elements_text(p->'cancel') x where x !~ '^\d{1,18}$') then raise exception using errcode = '22023', message = 'bad_lines'; end if;
  v_old := array(select distinct x::bigint from jsonb_array_elements_text(p->'cancel') x order by 1);
  perform pg_advisory_xact_lock(hashtext('app_private.cash_wait'));

  -- то же нажатие ещё раз (ответ не дошёл): новые уже записаны, прежние уже зачёркнуты
  if v_rows <> '[]' and not exists (select 1 from unnest(v_old) x left join app_private.cash_wait q on q.id = x where q.cancelled_at is null or q.redo_to is null)
     and not exists (select 1 from jsonb_array_elements(v_rows) r where not exists (select 1 from app_private.cash_wait q where q.draft_id::text = r->>'id' and q.entered_by = auth.uid() and q.redo_of = v_old)) then
    return app_private.cash_fast_fn(jsonb_build_object('action', 'post', 'rows', v_rows)); end if;

  foreach i in array v_old loop
    select * into w from app_private.cash_wait where id = i for update;
    if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
    if not app_private.cash_ok(w.desk_id, w.company_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    if w.op_id is not null then raise exception using errcode = '22023', message = 'wait_paired'; end if;
    if w.cancelled_at is not null then
      if v_rows = '[]' then continue; end if; raise exception using errcode = '22023', message = 'cancelled'; end if;
    if exists (select 1 from app_private.cash_person_costs c where c.wait_id = w.id and c.cancelled_at is null) then raise exception using errcode = '22023', message = 'wait_costs'; end if;
    update app_private.cash_wait set cancelled_at = now(), cancelled_by_name = app_private.my_name(), updated_at = now() where id = w.id;
    v_desk := v_desk || w.desk_id;
  end loop;
  if v_rows = '[]' then return jsonb_build_object('ok', true); end if;

  if exists (select 1 from jsonb_array_elements(v_rows) r where (r->'data'->>'desk') is null or not (r->'data'->>'desk')::uuid = any(v_desk)) then raise exception using errcode = '22023', message = 'bad_desk'; end if;
  res := app_private.cash_fast_fn(jsonb_build_object('action', 'post', 'rows', v_rows));
  for e in select x from jsonb_array_elements(res->'rows') x loop
    if e ? 'err' then raise exception using errcode = '22023', message = e->>'err', detail = coalesce(e->>'id', ''); end if;
    if e->>'wait' is null or coalesce((e->>'again')::boolean, false) then raise exception using errcode = '22023', message = 'bad_lines'; end if;
  end loop;
  if res ? 'low' or jsonb_array_length(res->'rows') <> jsonb_array_length(v_rows) then raise exception using errcode = '22023', message = 'bad_lines'; end if;
  v_new := array(select (x->>'wait')::bigint from jsonb_array_elements(res->'rows') x order by 1);
  update app_private.cash_wait set redo_to = v_new where id = any(v_old);
  update app_private.cash_wait set redo_of = v_old where id = any(v_new);
  return res;
end $$;
create or replace function public.cash_redo(p jsonb) returns jsonb language sql set search_path to '' as $$ select app_private.out_mask(app_private.cash_redo_fn(p)) $$;
revoke all on function app_private.cash_redo_fn(jsonb), public.cash_redo(jsonb) from public, anon, authenticated;
grant execute on function app_private.cash_redo_fn(jsonb), public.cash_redo(jsonb) to authenticated;

-- карточка ордера: проект ссылкой (вернуть в поле) и чем заменён
do $do$
declare f constant regprocedure := 'app_private.cash_wait_row(app_private.cash_wait)'::regprocedure; d text := pg_get_functiondef(f); n int;
  a constant text := $a$'matched_by', w.matched_by_name,$a$; b constant text := $b$'project_1c', w.project_1c, 'redo_of', to_jsonb(w.redo_of), 'redo_to', to_jsonb(w.redo_to), 'matched_by', w.matched_by_name,$b$;
begin
  if position(b in d) > 0 then return; end if;
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'cash_redo: место для правки найдено % раз', n; end if;
  execute replace(d, a, b);
end $do$;
commit;
notify pgrst, 'reload schema';

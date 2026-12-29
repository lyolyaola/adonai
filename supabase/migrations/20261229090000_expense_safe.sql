-- Проверка Дота за 28.12.2026: «Универсальный расход» (EXPDOC-001) пишет в кассу по правилам кассы, Главная книга снова восстанавливает порядок.
-- 1) РКО датой документа, а не сегодняшней; 2) повтор того же нажатия (key) второго документа и второго РКО не создаёт;
-- 3) касса только своя, открытая и не та, что ведётся в один-эс: ордер идёт через обычную запись и отмену кассы;
-- 4) проводит тот, кто меняет журнал кассы (не «смотрит» и не «только заявки»); 5) отменённый заново не проводится;
-- 6) разница сумм без согласия человека (diff_ok) не проводится; 7) update gl_state без условия сайту запрещён (safeupdate): добавлено where one.
-- Данные не меняются, повторять можно. Откат: supabase/ops/expense_safe/rollback.sql
begin;
create table if not exists app_private.expense_doc_key (
  key uuid primary key, user_id uuid not null, doc_id bigint, body text not null, at timestamptz not null default now());
alter table app_private.expense_doc_key enable row level security;
revoke all on app_private.expense_doc_key from public, anon, authenticated;

create or replace function app_private.expdoc_can_edit() returns boolean
language sql stable security definer set search_path to '' as $$ select app_private.acc_edit('cash.journal') $$;

do $do$
declare e record; d text; n int; fn regprocedure;
begin
  for e in select * from (values
    ('public.expense_doc_refs()', $a$from public.cash_desks where active), '[]'::jsonb)$a$, $b$from public.cash_desks where active and app_private.desk_ok(id)), '[]'::jsonb)$b$),
    ('public.expense_doc_save(jsonb)', $a$  v_old_op bigint;
begin$a$, $b$  v_old_op bigint;
  v_today date := (now() at time zone 'Europe/Kyiv')::date;
  v_at timestamptz;
  v_key uuid := nullif(p ->> 'key', '')::uuid;
  v_body text := md5((p - 'key')::text);
  v_was app_private.expense_doc_key;
begin$b$),
    ('public.expense_doc_save(jsonb)', $a$  -- Нормализация и подсчёт всех 6 вкладок
$a$, $b$  -- Повтор того же нажатия: второй документ и второй РКО не создаём
  if v_id is null then
    if v_key is null then raise exception 'need_key' using errcode = '22023'; end if;
    insert into app_private.expense_doc_key (key, user_id, body) values (v_key, v_uid, v_body) on conflict (key) do nothing;
    if not found then
      select * into v_was from app_private.expense_doc_key k where k.key = v_key and k.user_id = v_uid;
      if v_was.doc_id is null then raise exception 'not_found' using errcode = '22023'; end if;
      if v_was.body = v_body then
        select * into v_doc from public.expense_docs where id = v_was.doc_id;
        return jsonb_build_object('ok', true, 'id', v_doc.id, 'doc_no', v_doc.doc_no, 'doc', to_jsonb(v_doc), 'repeat', true);
      end if;
      v_id := v_was.doc_id;
      update app_private.expense_doc_key set body = v_body where key = v_key;
    end if;
  end if;
  if v_status = 'posted' and (v_day > v_today or v_day < date '2020-01-01') then raise exception 'bad_time' using errcode = '22023'; end if;
  v_at := case when v_day = v_today then now() else (v_day + time '12:00') at time zone 'Europe/Kyiv' end;

  -- Нормализация и подсчёт 6 вкладок
$b$),
    ('public.expense_doc_save(jsonb)', $a$    raise exception 'empty_doc';
  end if;
$a$, $b$    raise exception 'empty_doc' using errcode = '22023';
  end if;
  if v_status = 'posted' and v_rko_sum <> v_debit_sum and not coalesce((p ->> 'diff_ok')::boolean, false) then raise exception 'diff' using errcode = '22023'; end if;
$b$),
    ('public.expense_doc_save(jsonb)', $a$    if v_prev.id is null then raise exception 'not_found'; end if;
$a$, $b$    if v_prev.id is null then raise exception 'not_found' using errcode = '22023'; end if;
    if v_prev.status = 'cancelled' then raise exception 'cancelled' using errcode = '22023'; end if;
$b$),
    ('public.expense_doc_save(jsonb)', $a$      update public.cash_ops
         set cancelled_at = now(), cancelled_by_name = v_who, cancel_reason = 'Перепроведение ' || v_prev.doc_no
       where id = v_old_op and cancelled_at is null;
$a$, $b$      perform app_private.cash_op_cancel_gl(v_old_op, 'Перепроведение ' || v_prev.doc_no);
$b$),
    ('public.expense_doc_save(jsonb)', $a$where id = v_doc.id returning * into v_doc;
  else$a$, $b$where id = v_doc.id returning * into v_doc;
    update app_private.expense_doc_key set doc_id = v_doc.id where key = v_key;
  else$b$),
    ('public.expense_doc_save(jsonb)', $a$      insert into public.cash_ops (
        desk_id, op_at, direction, kind, amount,
        counterparty_name, purpose, comment, acc,
        entered_by, entered_by_name
      ) values (
        v_desk_id, now(), 'out', v_op_kind, v_amt,
        left(coalesce(nullif(v_line ->> 'receiver', ''), nullif(v_dept, ''), 'Прямой расход ' || v_doc.doc_no), 180),
        left(v_purpose, 300),
        left('Расходный документ ' || v_doc.doc_no, 200),
        'mgmt', v_uid, v_who
      ) returning id into v_op_id;
$a$, $b$      v_op_id := app_private.cash_op_save_gl(jsonb_build_object(
        'desk_id', v_desk_id, 'op_at', v_at, 'direction', 'out', 'kind', v_op_kind, 'amount', v_amt, 'acc', 'mgmt',
        'counterparty_name', left(coalesce(nullif(v_line ->> 'receiver', ''), nullif(v_dept, ''), 'Прямой расход ' || v_doc.doc_no), 180),
        'purpose', left(v_purpose, 300)));
      update public.cash_ops set comment = left('Расходный документ ' || v_doc.doc_no, 200) where id = v_op_id;
$b$),
    ('public.expense_doc_cancel(jsonb)', $a$  if v_doc.id is null then raise exception 'not_found'; end if;
$a$, $b$  if v_doc.id is null then raise exception 'not_found' using errcode = '22023'; end if;
  if v_doc.status = 'cancelled' then return jsonb_build_object('ok', true); end if;
$b$),
    ('public.expense_doc_cancel(jsonb)', $a$    update public.cash_ops
       set cancelled_at = now(), cancelled_by_name = v_who, cancel_reason = 'Отмена ' || v_doc.doc_no
     where id = v_old_op and cancelled_at is null;
$a$, $b$    perform app_private.cash_op_cancel_gl(v_old_op, 'Отмена ' || v_doc.doc_no);
$b$),
    ('app_private.gl_seq_restore(jsonb)', $a$run_by = app_private.my_name();$a$, $b$run_by = app_private.my_name() where one;$b$),
    ('app_private.gl_dirty_trg()', $a$from app_private.gl_lines), current_date));$a$, $b$from app_private.gl_lines), current_date)) where one;$b$),
    ('app_private.gl_lines_rebuild()', $a$from app_private.gl_lines), current_date));$a$, $b$from app_private.gl_lines), current_date)) where one;$b$)
  ) v(f, a, b) loop
    fn := to_regprocedure(e.f);
    if fn is null then raise exception 'нет функции %', e.f; end if;
    d := pg_get_functiondef(fn);
    continue when position(e.b in d) > 0;
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> 1 then raise exception '%: место для правки найдено % раз: %', fn, n, left(e.a, 60); end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;
commit;

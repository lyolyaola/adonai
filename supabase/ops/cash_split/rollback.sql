-- Откат 20261224_cash_split.sql: сначала сайт назад, потом этот файл. Ордера и деньги остаются как есть.
-- Если расшифровки уже вносили, их таблица остаётся (для истории), а долги этих ордеров снова считаются по старшинству накладных одного договора.
-- Ордер с несколькими договорами после отката относится целиком к договору, где было больше денег: такие ордера сначала проверить (запрос внизу файла).
begin;
do $do$
declare d text; e text[][]; i int; f text;
begin
  -- расчёт договора: строка расшифровки закрывает только названную накладную; остальное — аванс, его возьмёт следующая отгрузка. Два пересчёта одного договора не идут разом
  f := 'app_private.settle_contract(text)'; d := pg_get_functiondef(f::regprocedure);
  if position('Касса:%' in d) > 0 then
    e := array[array[E'begin\n  delete from app_private.settle_link where contract = c;', E'begin\n  perform pg_advisory_xact_lock(hashtextextended(''settle:'' || c, 0));\n  delete from app_private.settle_link where contract = c;'],
               array[E'        continue when pass = 2 and', E'        continue when pass = 3 and mv.ref is not null and mv.doc like ''Касса:%'';\n        continue when pass = 2 and']];
    for i in reverse array_length(e, 1) .. 1 loop
      if (length(d) - length(replace(d, e[i][2], ''))) / length(e[i][2]) <> 1 then raise exception 'cash_split: % изменилась (место %)', f, i; end if; d := replace(d, e[i][2], e[i][1]); end loop;
    execute d;
  end if;
  -- изменилась расшифровка — документ для один-эс новый (ордеров без расшифровки не касается)
  f := 'app_private.cash_1c_touch(bigint)'; d := pg_get_functiondef(f::regprocedure);
  if position('cash_split' in d) > 0 then
    e := array[array['o.cancelled_at is not null)::text);', 'o.cancelled_at is not null)::text || coalesce((select string_agg(concat_ws(''/'', s.line, s.contract, s.doc, s.amt), '';'' order by s.line) from app_private.cash_split s where s.op_id = p_op and s.off_at is null), ''''));']];
    if (length(d) - length(replace(d, e[1][2], ''))) / length(e[1][2]) <> 1 then raise exception 'cash_split: % изменилась', f; end if;
    execute replace(d, e[1][2], e[1][1]);
  end if;
  -- какие накладные уходят в один-эс: из расшифровки. Несколько договоров в одном ордере обработка один-эс пока не умеет — такой ордер не отправляем, а говорим об этом
  f := 'app_private.cash_1c_doc(bigint)'; d := pg_get_functiondef(f::regprocedure);
  if position('cash_split' in d) > 0 then
    e := array[array['    rest := o.amount;', E'    if exists (select 1 from app_private.cash_split s where s.op_id = o.id and s.off_at is null) then\n      if (select count(distinct s.contract) from app_private.cash_split s where s.op_id = o.id and s.off_at is null) > 1 then return jsonb_build_object(''err'', ''split''); end if;\n      select jsonb_agg(jsonb_build_object(''sum'', y.amt::text, ''doc'', y.doc) order by y.doc = '''', y.doc) into l from (select sum(s.amt) amt, case when ct.by_doc and s.doc like ''Документ.%'' and s.doc !~ ''Ордер|Поручение|Корректировка'' then s.doc else '''' end doc\n        from app_private.cash_split s where s.op_id = o.id and s.off_at is null group by 2) y;\n      return jsonb_build_object(''f'', f, ''lines'', l);\n    end if;\n    rest := o.amount;']];
    if (length(d) - length(replace(d, e[1][2], ''))) / length(e[1][2]) <> 1 then raise exception 'cash_split: % изменилась', f; end if;
    execute replace(d, e[1][2], e[1][1]);
  end if;
  -- запись ордера: расшифровка сохраняется вместе с ним, одной операцией
  f := 'app_private.cash_op_save_ho(jsonb)'; d := pg_get_functiondef(f::regprocedure);
  if position('cash_split_apply' in d) > 0 then
    e := array[array[E'  return v_id;\nend', E'  perform app_private.cash_split_apply(v_id, p);\n  return v_id;\nend']];
    if (length(d) - length(replace(d, e[1][2], ''))) / length(e[1][2]) <> 1 then raise exception 'cash_split: % изменилась', f; end if;
    execute replace(d, e[1][2], e[1][1]);
  end if;
  f := 'app_private.cash_op_save_gl(jsonb)'; d := pg_get_functiondef(f::regprocedure);
  if position('cash_save_key' in d) > 0 then
    e := array[array[E'begin\n  if v_acc is not null and v_acc not in', E'begin\n  if v_id is null and nullif(p->>''key'', '''') is not null then  -- повтор той же формы: второй ордер не создаём\n    insert into app_private.cash_save_key(key, user_id) values ((p->>''key'')::uuid, auth.uid()) on conflict (key) do nothing;\n    if not found then\n      select z.op_id into v_res from app_private.cash_save_key z where z.key = (p->>''key'')::uuid and z.user_id = auth.uid();\n      if v_res is null then raise exception using errcode = ''22023'', message = ''not_found''; end if;\n      return v_res;\n    end if;\n  end if;\n  if v_acc is not null and v_acc not in'],
               array[E'  return v_res;\nend $function$', E'  if v_id is null and nullif(p->>''key'', '''') is not null then update app_private.cash_save_key set op_id = v_res where key = (p->>''key'')::uuid; end if;\n  return v_res;\nend $function$']];
    for i in reverse array_length(e, 1) .. 1 loop
      if (length(d) - length(replace(d, e[i][2], ''))) / length(e[i][2]) <> 1 then raise exception 'cash_split: % изменилась (место %)', f, i; end if; d := replace(d, e[i][2], e[i][1]); end loop;
    execute d;
  end if;
end $do$;
create or replace function app_private.cash_1c_settle(p_op bigint) returns void language plpgsql security definer set search_path to '' as $f$
declare o public.cash_ops; k record; d text := 'Касса:' || p_op; n record; m record; own boolean;
begin
  select * into o from public.cash_ops where id = p_op;
  select * into k from app_private.cash_1c_kind(o.kind);
  own := exists (select 1 from app_private.cash_1c z where z.op_id = p_op) or not exists (select 1 from app_private.onec_cash_desks x where x.desk_id = o.desk_id);
  select o.op_at at, c.partner_1c cp, c.code_1c contract, c.org_1c org, k.s * o.amount amt into n from public.onec_contracts c
   where c.code_1c = o.contract_1c and own and o.onec_id is null and o.cancelled_at is null and coalesce(k.s, 0) <> 0;
  select x.at, x.cp, x.contract, x.org, x.amt into m from app_private.settle_mov x where x.doc = d and x.line = 0;
  if n is not distinct from m then return; end if;
  insert into app_private.settle_dirty(contract) select z from unnest(array[m.contract, n.contract]) z where z is not null on conflict do nothing;
  if n.contract is null then delete from app_private.settle_mov x where x.doc = d;
  else insert into app_private.settle_mov(doc, line, at, cp, contract, org, amt) values (d, 0, n.at, n.cp, n.contract, n.org, n.amt)
    on conflict (doc, line) do update set at = excluded.at, cp = excluded.cp, contract = excluded.contract, org = excluded.org, amt = excluded.amt;
  end if;
end $f$;
create or replace function app_private.settle_reset_op(p bigint) returns void language plpgsql set search_path to '' as $f$
begin
  insert into app_private.settle_dirty(contract) select distinct x.contract from app_private.settle_mov x where x.doc = 'Касса:' || p on conflict do nothing;
  delete from app_private.settle_mov x where x.doc = 'Касса:' || p; perform app_private.cash_1c_settle(p);
end $f$;
-- движения ордеров с расшифровкой построить заново, по-старому
do $$ declare r record; begin
  if to_regclass('app_private.cash_split') is not null then
    for r in select distinct op_id from app_private.cash_split loop perform app_private.settle_reset_op(r.op_id); end loop;
  end if;
end $$;
drop function app_private.settle_reset_op(bigint);
drop function if exists public.cash_split(jsonb);
drop function if exists app_private.cash_split_fn(jsonb);
drop function if exists app_private.cash_split_apply(bigint, jsonb);
drop function if exists app_private.cash_split_name(text);
drop function if exists app_private.cash_split_access(text);
drop function if exists app_private.cash_split_debt(text, text, bigint);
drop function if exists app_private.cash_split_contracts(bigint, text);
drop function if exists app_private.cash_split_fresh(text[]);
do $$ begin
  if exists (select 1 from app_private.cash_split) then raise notice 'cash_split оставлена: в ней есть строки'; else drop table app_private.cash_split; end if;
end $$;
drop table if exists app_private.cash_save_key;
notify pgrst, 'reload schema';
commit;
-- проверить до отката: select op_id, count(distinct contract) from app_private.cash_split where off_at is null group by 1 having count(distinct contract) > 1;

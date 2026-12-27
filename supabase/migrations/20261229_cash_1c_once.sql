-- Оля, 27.12.2026: «когда выгрузилось, чтобы помечались, что они уже выгружены, чтобы их не брала обработка второй раз» — «Из Адоная в 1С».
-- Отправленный ордер и раньше второй раз не брался (acked = ver), а исправленный менял тот же документ (uid). Здесь то, чего не хватало:
-- 1) такой же ордер уже набрали в один-эс руками — сайт свой не отправляет, а спрашивает: «Это он» или «Это другой»;
-- 2) ордер, слитый с документом один-эс, в очередь не попадает (cash_1c_paired — сюда же дописывается слияние двойников в журнале);
-- 3) ответ потерялся, а человек документ уже провёл — ордер считается выгруженным, а не «не ушёл».
-- 4) у договора ещё не было своего ордера — счета и НДС чужого договора не берём, ордер ждёт «Это он» (как у оплаты по нескольким договорам).
-- Отправку не включает, строк в очереди не создаёт. Ставится после 20261228_cash_split_exact. Откат: supabase/ops/cash_1c_once/rollback.sql
begin;
do $$ begin if to_regprocedure('app_private.cash_1c_ct_diff(public.cash_ops, jsonb)') is null then raise exception 'сначала миграции кассы до 20261228_cash_split_exact'; end if; end $$;

alter table app_private.cash_1c add column if not exists apart boolean not null default false,  -- человек сказал: похожий в один-эс — другой ордер
  add column if not exists sent_ver int;  -- какая версия ордера ушла в один-эс первой

-- Ключ документа один-эс, с которым ордер сайта уже слит; нет пары — null.
create or replace function app_private.cash_1c_paired(p_op bigint) returns text language sql stable security definer set search_path to '' as $f$
  select coalesce((select o.onec_id from public.cash_ops o where o.id = p_op), (select z.uid from app_private.cash_1c z where z.op_id = p_op and z.linked)) $f$;

-- Слитый ордер уходит в один-эс только правкой того же документа и только пока касса ведётся на сайте.
create or replace function app_private.cash_1c_sendable(p_op bigint) returns boolean language sql stable security definer set search_path to '' as $f$
  select app_private.cash_1c_paired(p_op) is null or exists (select 1 from app_private.cash_1c z join public.cash_ops o on o.id = z.op_id left join public.cash_ops p on p.id = o.pair_id
    where z.op_id = p_op and z.linked and (app_private.desk_ledger(o.desk_id, app_private.kyiv_day(o.op_at)) = 'adonai' or (p.id is not null and app_private.desk_ledger(p.desk_id, app_private.kyiv_day(o.op_at)) = 'adonai'))) $f$;

-- Документы один-эс, похожие на ордер, которого в один-эс ещё нет: та же касса, вид, день по Киеву и сумма, и не заведомо другой контрагент.
-- Перемещений здесь нет: их двойник находит cash_1c_adopt. taken — документ уже стоит в кассе отдельной строкой.
create or replace function app_private.cash_1c_twins(p_op bigint) returns table(id text, no text, at timestamptz, taken boolean) language sql stable security definer set search_path to '' as $f$
  select r.id, r.data->>'Номер', r.doc_at, exists (select 1 from public.cash_ops q where q.onec_id = r.id)
    from app_private.cash_1c z join public.cash_ops o on o.id = z.op_id cross join lateral app_private.cash_1c_kind(o.kind) k
    join public.onec_raw r on r.meta = k.meta and r.kind = 'doc' and r.doc_at >= (app_private.kyiv_day(o.op_at)::timestamp at time zone 'Europe/Kyiv') and r.doc_at < ((app_private.kyiv_day(o.op_at) + 1)::timestamp at time zone 'Europe/Kyiv')
   where z.op_id = p_op and (z.sent_at is null or (z.err = '1c' and z.acked = 0)) and not z.apart and o.cancelled_at is null and k.who <> 'desk' and not r.removed
     and r.data->>'Касса' = app_private.cash_1c_kassa(o.desk_id) and (r.data->>'СуммаДокумента')::numeric = o.amount and not app_private.cash_1c_salary(r.meta, r.data)
     and not exists (select 1 from app_private.cash_1c y where y.uid = r.id)
     and not exists (select 1 from app_private.cash_1c_map t where t.kind = 'take' and t.src = r.id and t.at > z.made_at)  -- «Принять в кассу»: человек видел оба и сказал, что это второй
     and not (k.who = 'contract' and o.counterparty_id is not null and coalesce((select p.counterparty_id from public.onec_partners p where r.data->>'Контрагент' = 'Справочник.Контрагенты:' || p.code_1c), o.counterparty_id) <> o.counterparty_id)
     and not (k.who = 'shop' and r.data->>'Контрагент' <> 'Справочник.Склады:' || coalesce(o.shop_1c, (select m.dst from app_private.cash_1c_map m where m.kind = 'shop' and m.src = o.counterparty_id::text)))
     and not (k.who = 'person' and r.data->>'Контрагент' <> 'Справочник.ФизическиеЛица:' || (select m.dst from app_private.cash_1c_map m where m.kind = 'person' and m.src = app_private.cash_1c_person_key(o)))
   order by abs(extract(epoch from r.doc_at - o.op_at)), r.id limit 5 $f$;

-- Документ для один-эс, если ему можно уходить
create or replace function app_private.cash_1c_ready(p_op bigint) returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare d jsonb;
begin
  if not app_private.cash_1c_sendable(p_op) then return jsonb_build_object('err', 'paired'); end if;
  if exists (select 1 from app_private.cash_1c_twins(p_op)) then return jsonb_build_object('err', 'twin'); end if;
  d := app_private.cash_1c_doc(p_op);
  if not d ? 'err' and exists (select 1 from app_private.cash_1c z where z.op_id = p_op and z.apart) then d := jsonb_set(d, '{f,other}', '"1"'); end if;
  return d;
end $f$;

do $$ declare f text; begin
  foreach f in array array['cash_1c_paired(bigint)', 'cash_1c_sendable(bigint)', 'cash_1c_twins(bigint)', 'cash_1c_ready(bigint)'] loop execute 'revoke all on function app_private.' || f || ' from public, anon, authenticated'; end loop; end $$;

-- Точечные правки: каждое место обязано найтись ровно один раз, иначе миграция останавливается целиком.
do $do$
declare e record; d text; n int;
begin
  for e in select * from (values
    -- образец — только ордер этого же договора (его первая строка — заготовка), сам отправленный ордер — последним
    ('app_private.cash_1c_doc(bigint)', $a$select r.id, r.data, case when k.who = 'contract' and q.contract_1c = o.contract_1c then 3 when$a$, $b$select r.id, r.data, case when k.who = 'contract' and r.data->'ТЧ.РасшифровкаПлатежа'->0->>'ДоговорКонтрагента' = 'Справочник.ДоговорыКонтрагентов:' || o.contract_1c then 3 when$b$),
    ('app_private.cash_1c_doc(bigint)', $a$from (select coalesce(q0.onec_id, z.uid) rid,$a$, $b$from (select q0.id = o.id own, coalesce(q0.onec_id, z.uid) rid,$b$),
    ('app_private.cash_1c_doc(bigint)', $a$and q0.cancelled_at is null and q0.id <> o.id and ($a$, $b$and q0.cancelled_at is null and (q0.id <> o.id or z.op_id is not null) and ($b$),
    ('app_private.cash_1c_doc(bigint)', $a$order by q0.op_at desc limit case when k.who = 'contract' then 200$a$, $b$order by coalesce(k.who = 'contract' and coalesce(q0.contract_1c, q0.onec->'pays'->0->>'contract') = o.contract_1c, false) desc, q0.op_at desc limit case when k.who = 'contract' then 200$b$),
    ('app_private.cash_1c_doc(bigint)', $a$order by lv desc, (k.who = '' and$a$, $b$order by lv desc, q.own, (k.who = '' and$b$),
    ('app_private.cash_1c_doc(bigint)', $a$  if smp.id is null then return jsonb_build_object('err', 'sample'); end if;
  if k.who = 'shop' and$a$, $b$  if smp.id is null then return jsonb_build_object('err', 'sample'); end if;
  if k.who = 'contract' and smp.lv < 3 and not exists (select 1 from app_private.cash_split s where s.op_id = o.id and s.off_at is null) then return jsonb_build_object('err', 'sample'); end if;
  if k.who = 'shop' and$b$),
    ('app_private.cash_1c_touch(bigint)', $a$o.kind <> 'salary' then$a$, $b$o.kind <> 'salary' and app_private.cash_1c_paired(p_op) is null then$b$),
    ('app_private.cash_1c_touch(bigint)', $a$then app_private.cash_1c_doc(p_op) end;$a$, $b$then app_private.cash_1c_ready(p_op) end;$b$),
    -- форма знает время до минуты: открыли и записали без изменений — второй раз не уходит
    ('app_private.cash_1c_touch(bigint)', $a$pr.desk_id, o.op_at, o.kind,$a$, $b$pr.desk_id, date_trunc('minute', o.op_at), o.kind,$b$),
    ('app_private.cash_1c_recheck()', $a$app_private.cash_1c_doc(x.op_id)$a$, $b$app_private.cash_1c_ready(x.op_id)$b$),
    ('public.exchange_cash_queue(text,integer)', $a$    if r.cancelled_at is not null then
$a$, $b$    if r.cancelled_at is not null then
      continue when not app_private.cash_1c_sendable(r.op_id);
$b$),
    ('public.exchange_cash_queue(text,integer)', $a$d := app_private.cash_1c_doc(r.op_id);$a$, $b$d := app_private.cash_1c_ready(r.op_id);$b$),
    ('public.exchange_cash_queue(text,integer)', $a$set sent_at = coalesce(sent_at, now()) where$a$, $b$set sent_at = coalesce(sent_at, now()), sent_ver = coalesce(sent_ver, r.ver) where$b$),
    -- posted: документ человек уже провёл, черновиком его не меняют. Уходила только эта версия — значит, в один-эс лежит она.
    -- twin: в самой один-эс нашёлся такой же, с сайта документ не создан
    ('public.exchange_cash_ack(text)', $a$    if a[3] in ('ok', 'draft') then$a$, $b$    if a[3] = 'posted' then
      a[3] := case when exists (select 1 from app_private.cash_1c z where z.uid = a[1] and z.acked = 0 and z.sent_ver = a[2]::int) then 'ok' else 'err' end;
      if a[3] = 'err' then a := a[1:3] || ('документ ' || coalesce(btrim(a[4]), '') || ' там уже проведён, исправьте его в один-эс'); end if;
    elsif a[3] = 'twin' then a := a[1:3] || ('twin:' || coalesce(btrim(a[4]), ''));
    end if;
    if a[3] in ('ok', 'draft') then$b$),
    ('app_private.cash_1c_state(app_private.cash_1c,public.cash_ops)', $a$'at', z.acked_at, 'why', k,$a$, $b$'at', z.acked_at, 'linked', case when z.linked and z.sent_ver is null then true end, 'why', k,$b$),
    ('app_private.cash_1c_state(app_private.cash_1c,public.cash_ops)', $a$'why', z.err, 'info', z.err_info,$a$, $b$'why', case when z.err = '1c' and z.err_info like 'twin:%' then 'twin' else z.err end,
    'info', case when z.err = 'twin' then (select string_agg(t.no, ', ') from app_private.cash_1c_twins(z.op_id) t) when z.err_info like 'twin:%' then substr(z.err_info, 6) else z.err_info end,$b$),
    ('app_private.cash_1c_fn(jsonb)', $a$'purpose', q.purpose) || s.j order by$a$, $b$'purpose', q.purpose) || s.j
        || case when s.j->>'why' = 'twin' then jsonb_build_object('twins', coalesce((select jsonb_agg(to_jsonb(t)) from app_private.cash_1c_twins(q.id) t), '[]')) else '{}' end order by$b$),
    ('app_private.cash_1c_fn(jsonb)', $a$  if act in ('map', 'link', 'again') then$a$, $b$  if act in ('map', 'link', 'again', 'apart') then$b$),
    ('app_private.cash_1c_fn(jsonb)', $a$  elsif act = 'again' then$a$, $b$  elsif act = 'apart' then  -- похожий в один-эс — другой ордер, наш отправить
    update app_private.cash_1c set apart = true, err = null, err_info = null, err_ver = null where op_id = o.id and acked = 0;
    if not found then raise exception using errcode = '22023', message = 'already_sent'; end if;
    perform app_private.cash_1c_recheck();
  elsif act = 'again' then$b$)
  ) v(fn, a, b) loop
    d := pg_get_functiondef(e.fn::regprocedure);
    continue when position(e.b in d) > 0;
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> 1 then raise exception '%: место для правки найдено % раз: %', e.fn, n, left(e.a, 60); end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;
commit;

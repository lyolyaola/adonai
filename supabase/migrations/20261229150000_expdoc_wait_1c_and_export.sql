-- Универсальный расход: режим «Ждёт 1С» (cash_wait) + автоматическая раскладка в пакет стандартных документов 1С (Способ 2).
-- Оля, 29.12.2026: «Сразу подключаем режим ждёт один С и способ 2».
-- 1) Пока касса ведётся в 1С, при проведении «Универсального расхода» строка РКО автоматически ставится в app_private.cash_wait («Ждёт 1С»)
--    и сразу проверяет пару в 1С (app_private.cash_wait_check). Остаток 1С-кассы не задваивается.
-- 2) Когда касса переведена в Адонай, РКО проводится напрямую через app_private.cash_op_save_gl.
-- 3) Для каждого проведённого документа автоматически формируется пакет стандартных документов 1С (app_private.expdoc_1c_outbox):
--    РКО + Поступление товаров/услуг + Оплата поставщику + Поступление оборудования + Принятие к учёту ОС (амортизация) + Выдачи физлицам.
--    Человек на сайте создаёт ТОЛЬКО ОДИН документ.
-- 4) Отправка пакетов в 1С (app_private.expdoc_1c_cfg.send) по умолчанию ВЫКЛЮЧЕНА и стоит режим черновиков (as_draft = true).
-- Безопасность: все проверки прав, чужих касс, idempotency key, bad_time, diff_ok, cancelled и safeupdate сохранены.

begin;

-- 1. Настройки и очередь автоматической выгрузки пакетов «Универсального расхода» в 1С
create table if not exists app_private.expdoc_1c_cfg (
  id int primary key default 1 check (id = 1),
  send boolean not null default false,
  base text not null default '',
  as_draft boolean not null default true,
  asked_at timestamptz,
  updated_at timestamptz not null default now()
);
insert into app_private.expdoc_1c_cfg (id) values (1) on conflict (id) do nothing;

create table if not exists app_private.expdoc_1c_outbox (
  doc_id bigint primary key references public.expense_docs(id) on delete cascade,
  uid uuid not null unique default gen_random_uuid(),
  ver int not null default 1,
  acked_ver int not null default 0,
  del boolean not null default false,
  status text not null default 'ready' check (status in ('ready', 'sent', 'draft', 'ok', 'err', 'cancelled')),
  packet jsonb not null default '[]'::jsonb,
  onec_nos jsonb not null default '[]'::jsonb,
  err text not null default '',
  sent_at timestamptz,
  acked_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists idx_expdoc_1c_outbox_todo
  on app_private.expdoc_1c_outbox (doc_id)
  where acked_ver <> ver;

alter table app_private.expdoc_1c_cfg enable row level security;
alter table app_private.expdoc_1c_outbox enable row level security;
revoke all on app_private.expdoc_1c_cfg, app_private.expdoc_1c_outbox from public, anon, authenticated;

drop trigger if exists director_ro on app_private.expdoc_1c_cfg;
create trigger director_ro after insert or update or delete on app_private.expdoc_1c_cfg
  for each statement execute function app_private.director_ro();
drop trigger if exists director_ro on app_private.expdoc_1c_outbox;
create trigger director_ro after insert or update or delete on app_private.expdoc_1c_outbox
  for each statement execute function app_private.director_ro();

-- 2. Автоматическая раскладка одного «Универсального расхода» в пакет стандартных документов 1С
create or replace function app_private.expdoc_build_1c_packet(d public.expense_docs)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_pkt jsonb := '[]'::jsonb;
  v_seq int := 0;
  v_line jsonb;
  v_desk uuid;
  v_kassa text;
  v_vid text;
  v_mode text;
  v_c_cnt int := coalesce(jsonb_array_length(d.cost_lines), 0);
  v_g_cnt int := coalesce(jsonb_array_length(d.goods_lines), 0);
  v_s_cnt int := coalesce(jsonb_array_length(d.supplier_lines), 0);
  v_a_cnt int := coalesce(jsonb_array_length(d.asset_lines), 0);
  v_p_cnt int := coalesce(jsonb_array_length(d.person_lines), 0);
  v_partner_1c text;
  v_contract_1c text;
begin
  -- 2.1. Строки РКО / Касса -> Документ.РасходныйКассовыйОрдер
  for v_line in select * from jsonb_array_elements(coalesce(d.rko_lines, '[]'::jsonb))
  loop
    v_seq := v_seq + 1;
    v_desk := nullif(v_line ->> 'desk_id', '')::uuid;
    v_kassa := case when v_desk is not null then app_private.cash_1c_kassa(v_desk) else null end;
    v_mode := coalesce(nullif(v_line ->> 'cash_mode', ''), case when v_line ? 'cash_wait_id' then 'wait_1c' when v_line ? 'cash_op_id' then 'adonai' else 'draft' end);
    v_vid := case coalesce(v_line ->> 'op_kind', 'other_out')
      when 'supplier' then 'ОплатаПоставщику'
      when 'salary' then 'ВыдачаДенежныхСредствПодотчетнику'
      else 'РасходДенежныхСредствПрочее'
    end;
    v_pkt := v_pkt || jsonb_build_array(jsonb_build_object(
      'seq', v_seq,
      'kind_code', 'rko',
      'meta', 'Документ.РасходныйКассовыйОрдер',
      'op_vid', v_vid,
      'title', 'Расходный кассовый ордер (РКО)',
      'amount', coalesce((v_line ->> 'amount')::numeric, 0),
      'lines_count', 1,
      'summary', concat_ws(' · ',
        nullif(v_line ->> 'desk_name', ''),
        nullif(v_line ->> 'receiver', ''),
        case when v_mode = 'wait_1c' then 'Ждёт 1С' when v_mode = 'adonai' then 'Касса Адоная' else null end
      ),
      'data', jsonb_build_object(
        'doc_no', d.doc_no,
        'doc_day', d.doc_day,
        'org_name', d.org_name,
        'desk_id', v_desk,
        'desk_name', v_line ->> 'desk_name',
        'kassa_1c', v_kassa,
        'cash_mode', v_mode,
        'cash_op_id', v_line -> 'cash_op_id',
        'cash_wait_id', v_line -> 'cash_wait_id',
        'op_kind', coalesce(v_line ->> 'op_kind', 'other_out'),
        'receiver', v_line ->> 'receiver',
        'note', v_line ->> 'note',
        'amount', coalesce((v_line ->> 'amount')::numeric, 0)
      )
    ));
  end loop;

  -- 2.2. Затраты/услуги и/или Товары -> единый Документ.ПоступлениеТоваровУслуг
  if v_c_cnt > 0 or v_g_cnt > 0 then
    v_seq := v_seq + 1;
    v_pkt := v_pkt || jsonb_build_array(jsonb_build_object(
      'seq', v_seq,
      'kind_code', 'receipt_services_goods',
      'meta', 'Документ.ПоступлениеТоваровУслуг',
      'op_vid', 'ПокупкаКомиссия',
      'title', case
        when v_c_cnt > 0 and v_g_cnt > 0 then 'Поступление товаров и услуг'
        when v_g_cnt > 0 then 'Поступление товаров'
        else 'Поступление услуг и затрат'
      end,
      'amount', coalesce(d.cost_total, 0) + coalesce(d.goods_total, 0),
      'lines_count', v_c_cnt + v_g_cnt,
      'summary', concat_ws(' · ',
        case when v_c_cnt > 0 then 'услуг/затрат: ' || v_c_cnt::text end,
        case when v_g_cnt > 0 then 'товаров: ' || v_g_cnt::text end,
        nullif(d.default_dept, ''),
        nullif(d.default_project, '')
      ),
      'data', jsonb_build_object(
        'doc_no', d.doc_no,
        'doc_day', d.doc_day,
        'org_name', d.org_name,
        'default_dept', d.default_dept,
        'default_warehouse', d.default_warehouse,
        'default_project', d.default_project,
        'services', coalesce(d.cost_lines, '[]'::jsonb),
        'goods', coalesce(d.goods_lines, '[]'::jsonb)
      )
    ));
  end if;

  -- 2.3. Оплата поставщику -> Документ.РасходныйКассовыйОрдер (ОплатаПоставщику) по каждому поставщику
  if v_s_cnt > 0 then
    for v_line in select * from jsonb_array_elements(coalesce(d.supplier_lines, '[]'::jsonb))
    loop
      v_seq := v_seq + 1;
      select p.code_1c into v_partner_1c
      from public.onec_partners p
      where not p.deleted and lower(btrim(p.name)) = lower(btrim(coalesce(v_line ->> 'supplier', '')))
      limit 1;

      v_contract_1c := null;
      if v_partner_1c is not null and coalesce(v_line ->> 'contract', '') <> '' then
        select c.code_1c into v_contract_1c
        from public.onec_contracts c
        where c.partner_1c = v_partner_1c and not c.deleted
          and lower(btrim(c.name)) = lower(btrim(v_line ->> 'contract'))
        limit 1;
      end if;

      v_pkt := v_pkt || jsonb_build_array(jsonb_build_object(
        'seq', v_seq,
        'kind_code', 'supplier_pay',
        'meta', 'Документ.РасходныйКассовыйОрдер',
        'op_vid', 'ОплатаПоставщику',
        'title', 'Оплата поставщику (закрытие долга)',
        'amount', coalesce((v_line ->> 'amount')::numeric, 0),
        'lines_count', 1,
        'summary', concat_ws(' · ',
          nullif(v_line ->> 'supplier', ''),
          nullif(v_line ->> 'contract', ''),
          nullif(v_line ->> 'doc_ref', '')
        ),
        'data', v_line || jsonb_build_object(
          'doc_no', d.doc_no,
          'doc_day', d.doc_day,
          'org_name', d.org_name,
          'partner_1c', v_partner_1c,
          'contract_1c', v_contract_1c
        )
      ));
    end loop;
  end if;

  -- 2.4. Оборудование / ОС -> Поступление оборудования + Принятие к учёту ОС (амортизация)
  if v_a_cnt > 0 then
    v_seq := v_seq + 1;
    v_pkt := v_pkt || jsonb_build_array(jsonb_build_object(
      'seq', v_seq,
      'kind_code', 'asset_receipt',
      'meta', 'Документ.ПоступлениеТоваровУслуг',
      'op_vid', 'Оборудование',
      'title', 'Поступление оборудования',
      'amount', coalesce(d.asset_total, 0),
      'lines_count', v_a_cnt,
      'summary', concat_ws(' · ', 'позиций: ' || v_a_cnt::text, nullif(d.default_dept, '')),
      'data', jsonb_build_object(
        'doc_no', d.doc_no,
        'doc_day', d.doc_day,
        'org_name', d.org_name,
        'assets', coalesce(d.asset_lines, '[]'::jsonb)
      )
    ));

    v_seq := v_seq + 1;
    v_pkt := v_pkt || jsonb_build_array(jsonb_build_object(
      'seq', v_seq,
      'kind_code', 'asset_put_in_use',
      'meta', 'Документ.ПринятиеКУчетуОС',
      'op_vid', 'Оборудование',
      'title', 'Ввод в эксплуатацию ОС (амортизация)',
      'amount', coalesce(d.asset_total, 0),
      'lines_count', v_a_cnt,
      'summary', 'Линейная амортизация по ' || v_a_cnt::text || ' поз.',
      'data', jsonb_build_object(
        'doc_no', d.doc_no,
        'doc_day', d.doc_day,
        'org_name', d.org_name,
        'assets', coalesce(d.asset_lines, '[]'::jsonb)
      )
    ));
  end if;

  -- 2.5. Физлица -> Выдача физлицу / подотчётнику
  if v_p_cnt > 0 then
    v_seq := v_seq + 1;
    v_pkt := v_pkt || jsonb_build_array(jsonb_build_object(
      'seq', v_seq,
      'kind_code', 'person_payout',
      'meta', 'Документ.РасходныйКассовыйОрдер',
      'op_vid', 'ВыдачаДенежныхСредствПодотчетнику',
      'title', 'Выдачи физлицам',
      'amount', coalesce(d.person_total, 0),
      'lines_count', v_p_cnt,
      'summary', 'получателей: ' || v_p_cnt::text,
      'data', jsonb_build_object(
        'doc_no', d.doc_no,
        'doc_day', d.doc_day,
        'org_name', d.org_name,
        'people', coalesce(d.person_lines, '[]'::jsonb)
      )
    ));
  end if;

  return v_pkt;
end;
$$;

-- 3. Живое обогащение документа статусами «Ждёт 1С» (слияние пар) и статусом пакета 1С
create or replace function app_private.expdoc_enrich_doc(d public.expense_docs)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_rko_enriched jsonb := '[]'::jsonb;
  v_line jsonb;
  v_wid bigint;
  v_oid bigint;
  v_w record;
  v_wait_cnt int := 0;
  v_paired_cnt int := 0;
  v_adonai_cnt int := 0;
  v_out app_private.expdoc_1c_outbox;
  v_pkt jsonb;
  v_cfg app_private.expdoc_1c_cfg;
begin
  for v_line in select * from jsonb_array_elements(coalesce(d.rko_lines, '[]'::jsonb))
  loop
    v_wid := nullif(v_line ->> 'cash_wait_id', '')::bigint;
    v_oid := nullif(v_line ->> 'cash_op_id', '')::bigint;
    if v_wid is not null then
      select w.id, w.op_id, w.matched_at, w.matched_by_name, w.cancelled_at, o.onec_no
        into v_w
      from app_private.cash_wait w
      left join public.cash_ops o on o.id = w.op_id
      where w.id = v_wid;

      if v_w.id is not null then
        if v_w.cancelled_at is not null then
          v_line := v_line || jsonb_build_object('cash_mode', 'wait_1c', 'wait_status', 'cancelled');
        elsif v_w.op_id is not null then
          v_paired_cnt := v_paired_cnt + 1;
          v_line := v_line || jsonb_build_object(
            'cash_mode', 'wait_1c',
            'wait_status', 'paired',
            'wait_op_id', v_w.op_id,
            'wait_onec_no', coalesce(v_w.onec_no, ''),
            'wait_matched_at', v_w.matched_at
          );
        else
          v_wait_cnt := v_wait_cnt + 1;
          v_line := v_line || jsonb_build_object('cash_mode', 'wait_1c', 'wait_status', 'waiting');
        end if;
      end if;
    elsif v_oid is not null then
      v_adonai_cnt := v_adonai_cnt + 1;
      v_line := v_line || jsonb_build_object('cash_mode', 'adonai');
    end if;
    v_rko_enriched := v_rko_enriched || jsonb_build_array(v_line);
  end loop;

  select * into v_out from app_private.expdoc_1c_outbox where doc_id = d.id;
  select * into v_cfg from app_private.expdoc_1c_cfg where id = 1;
  v_pkt := case when v_out.doc_id is not null then v_out.packet else app_private.expdoc_build_1c_packet(d) end;

  return to_jsonb(d) || jsonb_build_object(
    'rko_lines', v_rko_enriched,
    'onec_1c', jsonb_build_object(
      'wait_cnt', v_wait_cnt,
      'paired_cnt', v_paired_cnt,
      'adonai_cnt', v_adonai_cnt,
      'cash_mode', case
        when v_paired_cnt > 0 and v_wait_cnt = 0 then 'paired'
        when v_wait_cnt > 0 then 'wait_1c'
        when v_adonai_cnt > 0 then 'adonai'
        else 'no_rko'
      end,
      'send_enabled', coalesce(v_cfg.send, false),
      'as_draft', coalesce(v_cfg.as_draft, true),
      'outbox_status', coalesce(v_out.status, case when d.status = 'cancelled' then 'cancelled' else 'draft' end),
      'onec_nos', coalesce(v_out.onec_nos, '[]'::jsonb),
      'err', coalesce(v_out.err, ''),
      'sent_at', v_out.sent_at,
      'acked_at', v_out.acked_at,
      'packet', coalesce(v_pkt, '[]'::jsonb),
      'packet_count', coalesce(jsonb_array_length(v_pkt), 0)
    )
  );
end;
$$;

revoke all on function app_private.expdoc_build_1c_packet(public.expense_docs), app_private.expdoc_enrich_doc(public.expense_docs) from public, anon, authenticated;

-- 4. Обновляем public.expense_doc_save: «Ждёт 1С» для 1С-касс + прямое списание для Адонай-касс + пакет 1С
create or replace function public.expense_doc_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_uid uuid := auth.uid();
  v_who text;
  v_id bigint := nullif(p ->> 'id', '')::bigint;
  v_day date := coalesce(nullif(p ->> 'doc_day', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  v_org text := left(btrim(coalesce(p ->> 'org_name', '')), 160);
  v_dept text := left(btrim(coalesce(p ->> 'default_dept', '')), 160);
  v_wh text := left(btrim(coalesce(p ->> 'default_warehouse', '')), 160);
  v_proj text := left(btrim(coalesce(p ->> 'default_project', '')), 160);
  v_comm text := left(btrim(coalesce(p ->> 'comment', '')), 500);
  v_status text := case when (p ->> 'status') = 'posted' then 'posted' else 'draft' end;

  v_rko jsonb := '[]'::jsonb;
  v_cost jsonb := '[]'::jsonb;
  v_goods jsonb := '[]'::jsonb;
  v_sup jsonb := '[]'::jsonb;
  v_assets jsonb := '[]'::jsonb;
  v_pers jsonb := '[]'::jsonb;

  v_rko_sum numeric(14,2) := 0;
  v_cost_sum numeric(14,2) := 0;
  v_goods_sum numeric(14,2) := 0;
  v_sup_sum numeric(14,2) := 0;
  v_asset_sum numeric(14,2) := 0;
  v_pers_sum numeric(14,2) := 0;
  v_debit_sum numeric(14,2) := 0;

  v_doc public.expense_docs;
  v_prev public.expense_docs;
  v_rko_final jsonb := '[]'::jsonb;
  v_assets_final jsonb := '[]'::jsonb;
  v_line jsonb;
  v_desk_id uuid;
  v_desk_name text;
  v_amt numeric(14,2);
  v_op_id bigint;
  v_wait_id bigint;
  v_op_kind text;
  v_purpose text;
  v_a_id bigint;
  v_a_months int;
  v_a_monthly numeric(14,2);
  v_a_start date;
  v_a_mode text;
  v_old_op bigint;
  v_old_wait bigint;
  v_w app_private.cash_wait;
  v_today date := (now() at time zone 'Europe/Kyiv')::date;
  v_at timestamptz;
  v_key uuid := nullif(p ->> 'key', '')::uuid;
  v_body text := md5((p - 'key')::text);
  v_was app_private.expense_doc_key;
  v_has_wait boolean := false;
  v_ledger text;
  v_cp_name text;
  v_cp_id bigint;
  v_dept_1c text;
  v_pkt jsonb;
begin
  perform app_private.sec_gate();
  if v_uid is null or not app_private.expdoc_can_edit() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  select coalesce(nullif(btrim(full_name), ''), 'Сотрудник') into v_who from public.app_users where user_id = v_uid;

  -- Повтор того же нажатия: второй документ и второй РКО не создаём
  if v_id is null then
    if v_key is null then raise exception 'need_key' using errcode = '22023'; end if;
    insert into app_private.expense_doc_key (key, user_id, body) values (v_key, v_uid, v_body) on conflict (key) do nothing;
    if not found then
      select * into v_was from app_private.expense_doc_key k where k.key = v_key and k.user_id = v_uid;
      if v_was.doc_id is null then raise exception 'not_found' using errcode = '22023'; end if;
      if v_was.body = v_body then
        select * into v_doc from public.expense_docs where id = v_was.doc_id;
        return jsonb_build_object('ok', true, 'id', v_doc.id, 'doc_no', v_doc.doc_no, 'doc', app_private.expdoc_enrich_doc(v_doc), 'repeat', true);
      end if;
      v_id := v_was.doc_id;
      update app_private.expense_doc_key set body = v_body where key = v_key;
    end if;
  end if;
  if v_status = 'posted' and (v_day > v_today or v_day < date '2020-01-01') then
    raise exception 'bad_time' using errcode = '22023';
  end if;
  v_at := case when v_day = v_today then now() else (v_day + time '12:00') at time zone 'Europe/Kyiv' end;

  -- Нормализация и подсчёт 6 вкладок
  if jsonb_typeof(p -> 'rko_lines') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'desk_id', nullif(btrim(coalesce(x ->> 'desk_id', '')), ''),
      'desk_name', left(btrim(coalesce(x ->> 'desk_name', '')), 120),
      'amount', round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2),
      'op_kind', case when (x ->> 'op_kind') in ('other_out', 'supplier', 'salary') then (x ->> 'op_kind') else 'other_out' end,
      'receiver', left(btrim(coalesce(x ->> 'receiver', '')), 160),
      'note', left(btrim(coalesce(x ->> 'note', '')), 240)
    )), '[]'::jsonb),
    coalesce(sum(round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)), 0)
    into v_rko, v_rko_sum
    from jsonb_array_elements(p -> 'rko_lines') x
    where coalesce((x ->> 'amount')::numeric, 0) > 0;
  end if;

  if jsonb_typeof(p -> 'cost_lines') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'dept', left(btrim(coalesce(nullif(x ->> 'dept', ''), v_dept)), 160),
      'item', left(btrim(coalesce(x ->> 'item', '')), 160),
      'nature', left(btrim(coalesce(x ->> 'nature', '')), 100),
      'analytics', left(btrim(coalesce(x ->> 'analytics', '')), 160),
      'project', left(btrim(coalesce(nullif(x ->> 'project', ''), v_proj)), 160),
      'content', left(btrim(coalesce(x ->> 'content', '')), 240),
      'counterparty', left(btrim(coalesce(x ->> 'counterparty', '')), 160),
      'doc_ref', left(btrim(coalesce(x ->> 'doc_ref', '')), 100),
      'amount', round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)
    )), '[]'::jsonb),
    coalesce(sum(round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)), 0)
    into v_cost, v_cost_sum
    from jsonb_array_elements(p -> 'cost_lines') x
    where coalesce((x ->> 'amount')::numeric, 0) > 0;
  end if;

  if jsonb_typeof(p -> 'goods_lines') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'item', left(btrim(coalesce(x ->> 'item', '')), 200),
      'warehouse', left(btrim(coalesce(nullif(x ->> 'warehouse', ''), v_wh)), 160),
      'qty', round(greatest(0, coalesce((x ->> 'qty')::numeric, 1)), 3),
      'unit', left(btrim(coalesce(x ->> 'unit', 'шт')), 30),
      'price', round(greatest(0, coalesce((x ->> 'price')::numeric, 0)), 2),
      'amount', round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2),
      'supplier', left(btrim(coalesce(x ->> 'supplier', '')), 160)
    )), '[]'::jsonb),
    coalesce(sum(round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)), 0)
    into v_goods, v_goods_sum
    from jsonb_array_elements(p -> 'goods_lines') x
    where coalesce((x ->> 'amount')::numeric, 0) > 0;
  end if;

  if jsonb_typeof(p -> 'supplier_lines') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'supplier', left(btrim(coalesce(x ->> 'supplier', '')), 180),
      'contract', left(btrim(coalesce(x ->> 'contract', '')), 160),
      'doc_ref', left(btrim(coalesce(x ->> 'doc_ref', '')), 160),
      'project', left(btrim(coalesce(nullif(x ->> 'project', ''), v_proj)), 160),
      'content', left(btrim(coalesce(x ->> 'content', '')), 240),
      'amount', round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)
    )), '[]'::jsonb),
    coalesce(sum(round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)), 0)
    into v_sup, v_sup_sum
    from jsonb_array_elements(p -> 'supplier_lines') x
    where coalesce((x ->> 'amount')::numeric, 0) > 0;
  end if;

  if jsonb_typeof(p -> 'asset_lines') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'name', left(btrim(coalesce(x ->> 'name', '')), 200),
      'dept', left(btrim(coalesce(nullif(x ->> 'dept', ''), v_dept)), 160),
      'project', left(btrim(coalesce(nullif(x ->> 'project', ''), v_proj)), 160),
      'cost', round(greatest(0, coalesce((x ->> 'cost')::numeric, 0)), 2),
      'useful_months', greatest(1, least(600, coalesce((x ->> 'useful_months')::int, 36))),
      'start_date', coalesce(nullif(x ->> 'start_date', '')::date, v_day),
      'start_mode', case when (x ->> 'start_mode') = 'same_month' then 'same_month' else 'next_month' end,
      'monthly_amt', round(greatest(0, coalesce((x ->> 'cost')::numeric, 0)) / greatest(1, least(600, coalesce((x ->> 'useful_months')::int, 36))), 2),
      'note', left(btrim(coalesce(x ->> 'note', '')), 240)
    )), '[]'::jsonb),
    coalesce(sum(round(greatest(0, coalesce((x ->> 'cost')::numeric, 0)), 2)), 0)
    into v_assets, v_asset_sum
    from jsonb_array_elements(p -> 'asset_lines') x
    where coalesce((x ->> 'cost')::numeric, 0) > 0;
  end if;

  if jsonb_typeof(p -> 'person_lines') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'person_name', left(btrim(coalesce(x ->> 'person_name', '')), 160),
      'dept', left(btrim(coalesce(nullif(x ->> 'dept', ''), v_dept)), 160),
      'route', left(btrim(coalesce(x ->> 'route', '')), 140),
      'item', left(btrim(coalesce(x ->> 'item', '')), 160),
      'note', left(btrim(coalesce(x ->> 'note', '')), 240),
      'amount', round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)
    )), '[]'::jsonb),
    coalesce(sum(round(greatest(0, coalesce((x ->> 'amount')::numeric, 0)), 2)), 0)
    into v_pers, v_pers_sum
    from jsonb_array_elements(p -> 'person_lines') x
    where coalesce((x ->> 'amount')::numeric, 0) > 0;
  end if;

  v_debit_sum := v_cost_sum + v_goods_sum + v_sup_sum + v_asset_sum + v_pers_sum;
  if v_status = 'posted' and v_debit_sum <= 0 and v_rko_sum <= 0 then
    raise exception 'empty_doc' using errcode = '22023';
  end if;
  if v_status = 'posted' and v_rko_sum <> v_debit_sum and not coalesce((p ->> 'diff_ok')::boolean, false) then
    raise exception 'diff' using errcode = '22023';
  end if;

  -- Если перепроводим существующий документ — сначала отменяем старые РКО, строки «Ждёт 1С» и ОС
  if v_id is not null then
    select * into v_prev from public.expense_docs where id = v_id for update;
    if v_prev.id is null then raise exception 'not_found' using errcode = '22023'; end if;
    if v_prev.status = 'cancelled' then raise exception 'cancelled' using errcode = '22023'; end if;

    for v_old_op in
      select nullif(x ->> 'cash_op_id', '')::bigint
      from jsonb_array_elements(coalesce(v_prev.rko_lines, '[]'::jsonb)) x
      where nullif(x ->> 'cash_op_id', '') is not null
    loop
      perform app_private.cash_op_cancel_gl(v_old_op, 'Перепроведение ' || v_prev.doc_no);
    end loop;

    for v_old_wait in
      select nullif(x ->> 'cash_wait_id', '')::bigint
      from jsonb_array_elements(coalesce(v_prev.rko_lines, '[]'::jsonb)) x
      where nullif(x ->> 'cash_wait_id', '') is not null
    loop
      select * into v_w from app_private.cash_wait where id = v_old_wait for update;
      if v_w.id is not null then
        if not app_private.desk_ok(v_w.desk_id) then
          raise exception 'not_allowed' using errcode = '42501';
        end if;
        if v_w.cancelled_at is null then
          update app_private.cash_wait
             set op_id = null,
                 matched_at = null,
                 matched_by_name = null,
                 hold = true,
                 cancelled_at = now(),
                 cancelled_by_name = v_who,
                 updated_at = now()
           where id = v_w.id;
        end if;
      end if;
    end loop;

    delete from public.fixed_assets where expense_doc_id = v_id;
  end if;

  if v_id is null then
    insert into public.expense_docs (
      doc_day, doc_at, org_name, default_dept, default_warehouse, default_project, comment, status,
      rko_lines, cost_lines, goods_lines, supplier_lines, asset_lines, person_lines,
      rko_total, cost_total, goods_total, supplier_total, asset_total, person_total, debit_total, diff_total,
      created_by, created_by_name, updated_by, updated_by_name
    ) values (
      v_day, now(), v_org, v_dept, v_wh, v_proj, v_comm, v_status,
      v_rko, v_cost, v_goods, v_sup, v_assets, v_pers,
      v_rko_sum, v_cost_sum, v_goods_sum, v_sup_sum, v_asset_sum, v_pers_sum, v_debit_sum, v_rko_sum - v_debit_sum,
      v_uid, v_who, v_uid, v_who
    ) returning * into v_doc;

    update public.expense_docs set doc_no = 'РД-' || lpad(v_doc.id::text, 5, '0') where id = v_doc.id returning * into v_doc;
    update app_private.expense_doc_key set doc_id = v_doc.id where key = v_key;
  else
    update public.expense_docs
       set doc_day = v_day,
           org_name = v_org,
           default_dept = v_dept,
           default_warehouse = v_wh,
           default_project = v_proj,
           comment = v_comm,
           status = v_status,
           rko_lines = v_rko,
           cost_lines = v_cost,
           goods_lines = v_goods,
           supplier_lines = v_sup,
           asset_lines = v_assets,
           person_lines = v_pers,
           rko_total = v_rko_sum,
           cost_total = v_cost_sum,
           goods_total = v_goods_sum,
           supplier_total = v_sup_sum,
           asset_total = v_asset_sum,
           person_total = v_pers_sum,
           debit_total = v_debit_sum,
           diff_total = v_rko_sum - v_debit_sum,
           updated_by = v_uid,
           updated_by_name = v_who,
           updated_at = now(),
           cancelled_at = null,
           cancelled_by_name = ''
     where id = v_id
     returning * into v_doc;
  end if;

  -- Подразделение 1С по названию (если есть) — для точного слияния в «Ждёт 1С»
  v_dept_1c := null;
  if v_dept <> '' then
    select r.id into v_dept_1c
    from public.onec_raw r
    where r.meta = 'Справочник.Подразделения'
      and not r.removed
      and lower(btrim(coalesce(r.data ->> 'Наименование', ''))) = lower(btrim(v_dept))
    limit 1;
  end if;

  if v_status = 'posted' then
    for v_line in select * from jsonb_array_elements(v_rko)
    loop
      v_desk_id := nullif(v_line ->> 'desk_id', '')::uuid;
      v_amt := coalesce((v_line ->> 'amount')::numeric, 0);
      if v_desk_id is null or not exists (select 1 from public.cash_desks where id = v_desk_id and active) then
        raise exception 'bad_desk' using errcode = '22023';
      end if;
      if not app_private.desk_ok(v_desk_id) then
        raise exception 'not_allowed' using errcode = '42501';
      end if;

      select name into v_desk_name from public.cash_desks where id = v_desk_id;
      v_op_kind := coalesce(nullif(v_line ->> 'op_kind', ''), 'other_out');
      v_purpose := v_doc.doc_no || ' (' || to_char(v_day, 'DD.MM.YYYY') || ')'
        || case when v_dept <> '' then ' · ' || v_dept else '' end
        || case when coalesce(v_line ->> 'note', '') <> '' then ' · ' || (v_line ->> 'note')
                when v_comm <> '' then ' · ' || v_comm else '' end;
      v_cp_name := left(coalesce(
        nullif(v_line ->> 'receiver', ''),
        nullif(v_sup -> 0 ->> 'supplier', ''),
        nullif(v_pers -> 0 ->> 'person_name', ''),
        nullif(v_dept, ''),
        'Прямой расход ' || v_doc.doc_no
      ), 180);

      v_ledger := app_private.desk_ledger(v_desk_id, v_day);

      if v_ledger = '1c' then
        -- Касса сейчас ведётся в 1С: ставим РКО в «Ждёт 1С» (без задвоения остатка!)
        v_cp_id := null;
        select min(c.id) into v_cp_id
        from public.counterparties c
        where lower(btrim(c.name)) = lower(btrim(v_cp_name))
        having count(*) = 1;

        v_wait_id := app_private.cash_wait_add(
          gen_random_uuid(),
          jsonb_build_object(
            'desk_id', v_desk_id,
            'op_at', v_at,
            'direction', 'out',
            'kind', v_op_kind,
            'amount', v_amt,
            'counterparty_id', v_cp_id,
            'counterparty_name', v_cp_name,
            'dept', v_dept_1c,
            'purpose', left(v_purpose, 300),
            'comment', left('Расходный документ ' || v_doc.doc_no, 200)
          )
        );
        v_has_wait := true;
        v_rko_final := v_rko_final || jsonb_build_array(v_line || jsonb_build_object(
          'desk_name', v_desk_name,
          'cash_wait_id', v_wait_id,
          'cash_mode', 'wait_1c'
        ));
      else
        -- Касса ведётся в Адонае: проводим РКО сразу в кассу
        v_op_id := app_private.cash_op_save_gl(jsonb_build_object(
          'desk_id', v_desk_id, 'op_at', v_at, 'direction', 'out', 'kind', v_op_kind, 'amount', v_amt, 'acc', 'mgmt',
          'counterparty_name', v_cp_name,
          'purpose', left(v_purpose, 300)));
        update public.cash_ops set comment = left('Расходный документ ' || v_doc.doc_no, 200) where id = v_op_id;

        v_rko_final := v_rko_final || jsonb_build_array(v_line || jsonb_build_object(
          'desk_name', v_desk_name,
          'cash_op_id', v_op_id,
          'cash_mode', 'adonai'
        ));
      end if;
    end loop;

    if v_has_wait then
      perform app_private.cash_wait_check();
    end if;

    for v_line in select * from jsonb_array_elements(v_assets)
    loop
      v_a_months := greatest(1, least(600, coalesce((v_line ->> 'useful_months')::int, 36)));
      v_amt := coalesce((v_line ->> 'cost')::numeric, 0);
      v_a_monthly := round(v_amt / v_a_months, 2);
      v_a_start := coalesce(nullif(v_line ->> 'start_date', '')::date, v_day);
      v_a_mode := case when (v_line ->> 'start_mode') = 'same_month' then 'same_month' else 'next_month' end;

      insert into public.fixed_assets (
        expense_doc_id, name, dept, project, initial_cost, useful_months, monthly_depr,
        start_date, start_mode, note, active, created_by, created_by_name
      ) values (
        v_doc.id,
        coalesce(nullif(btrim(v_line ->> 'name'), ''), 'Оборудование (' || v_doc.doc_no || ')'),
        coalesce(v_line ->> 'dept', ''),
        coalesce(v_line ->> 'project', ''),
        v_amt, v_a_months, v_a_monthly, v_a_start, v_a_mode,
        coalesce(v_line ->> 'note', ''), true, v_uid, v_who
      ) returning id into v_a_id;

      v_assets_final := v_assets_final || jsonb_build_array(v_line || jsonb_build_object('asset_id', v_a_id, 'monthly_amt', v_a_monthly));
    end loop;

    update public.expense_docs
       set rko_lines = v_rko_final,
           asset_lines = v_assets_final
     where id = v_doc.id
     returning * into v_doc;

    -- Автоматически формируем пакет стандартных документов 1С (Способ 2)
    v_pkt := app_private.expdoc_build_1c_packet(v_doc);
    insert into app_private.expdoc_1c_outbox (doc_id, ver, del, status, packet, err, updated_at)
    values (v_doc.id, 1, false, 'ready', v_pkt, '', now())
    on conflict (doc_id) do update
      set ver = app_private.expdoc_1c_outbox.ver + 1,
          del = false,
          status = 'ready',
          packet = excluded.packet,
          err = '',
          updated_at = now();
  else
    -- Черновик: если раньше был в очереди 1С, помечаем отменённым
    update app_private.expdoc_1c_outbox
       set ver = ver + 1, del = true, status = 'cancelled', updated_at = now()
     where doc_id = v_doc.id and not del;
  end if;

  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (v_uid, v_who, 'cash', 'expense_docs', v_doc.id::text, v_status,
          left(v_doc.doc_no || ': РКО ' || v_rko_sum::text || ' ₴ / Дебет ' || v_debit_sum::text || ' ₴'
               || case when v_has_wait then ' (Ждёт 1С)' else '' end, 160));

  return jsonb_build_object('ok', true, 'id', v_doc.id, 'doc_no', v_doc.doc_no, 'doc', app_private.expdoc_enrich_doc(v_doc));
end;
$$;

-- 5. Обновляем public.expense_doc_cancel: отменяем и cash_ops, и cash_wait, и пакет 1С
create or replace function public.expense_doc_cancel(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id bigint := nullif(p ->> 'id', '')::bigint;
  v_doc public.expense_docs;
  v_who text;
  v_old_op bigint;
  v_old_wait bigint;
  v_w app_private.cash_wait;
begin
  perform app_private.sec_gate();
  if v_uid is null or v_id is null or not app_private.expdoc_can_edit() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  select * into v_doc from public.expense_docs where id = v_id for update;
  if v_doc.id is null then raise exception 'not_found' using errcode = '22023'; end if;
  if v_doc.status = 'cancelled' then return jsonb_build_object('ok', true); end if;

  select coalesce(nullif(btrim(full_name), ''), 'Сотрудник') into v_who from public.app_users where user_id = v_uid;

  for v_old_op in
    select nullif(x ->> 'cash_op_id', '')::bigint
    from jsonb_array_elements(coalesce(v_doc.rko_lines, '[]'::jsonb)) x
    where nullif(x ->> 'cash_op_id', '') is not null
  loop
    perform app_private.cash_op_cancel_gl(v_old_op, 'Отмена ' || v_doc.doc_no);
  end loop;

  for v_old_wait in
    select nullif(x ->> 'cash_wait_id', '')::bigint
    from jsonb_array_elements(coalesce(v_doc.rko_lines, '[]'::jsonb)) x
    where nullif(x ->> 'cash_wait_id', '') is not null
  loop
    select * into v_w from app_private.cash_wait where id = v_old_wait for update;
    if v_w.id is not null then
      if not app_private.desk_ok(v_w.desk_id) then
        raise exception 'not_allowed' using errcode = '42501';
      end if;
      if v_w.cancelled_at is null then
        update app_private.cash_wait
           set op_id = null,
               matched_at = null,
               matched_by_name = null,
               hold = true,
               cancelled_at = now(),
               cancelled_by_name = v_who,
               updated_at = now()
         where id = v_w.id;
      end if;
    end if;
  end loop;

  update public.fixed_assets set active = false, updated_at = now() where expense_doc_id = v_id;

  update app_private.expdoc_1c_outbox
     set ver = ver + 1, del = true, status = 'cancelled', updated_at = now()
   where doc_id = v_id;

  update public.expense_docs
     set status = 'cancelled', cancelled_at = now(), cancelled_by_name = v_who, updated_at = now()
   where id = v_id;

  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (v_uid, v_who, 'cash', 'expense_docs', v_id::text, 'cancel', 'Отмена ' || v_doc.doc_no);

  return jsonb_build_object('ok', true);
end;
$$;

-- 6. Обновляем expense_doc_get и expense_docs_list — отдаём живые статусы «Ждёт 1С» и пакета 1С
create or replace function public.expense_doc_get(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_id bigint := nullif(p ->> 'id', '')::bigint;
  v_d public.expense_docs;
begin
  perform app_private.sec_gate();
  if not app_private.expdoc_can_view() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if v_id is null then return null; end if;
  select * into v_d from public.expense_docs where id = v_id;
  if v_d.id is null then return null; end if;
  return app_private.expdoc_enrich_doc(v_d);
end;
$$;

create or replace function public.expense_docs_list(p jsonb DEFAULT '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_mon date := date_trunc('month', coalesce(nullif(p ->> 'month', '')::date, (now() at time zone 'Europe/Kyiv')::date))::date;
  v_next date := (v_mon + interval '1 month')::date;
  v_all boolean := coalesce((p ->> 'all')::boolean, false);
begin
  perform app_private.sec_gate();
  if not app_private.expdoc_can_view() then raise exception 'not_allowed' using errcode = '42501'; end if;

  return jsonb_build_object(
    'month', v_mon,
    'can_edit', app_private.expdoc_can_edit(),
    'is_owner', app_private.is_owner(),
    'totals', (
      select jsonb_build_object(
        'count', count(*)::int,
        'rko_total', coalesce(sum(rko_total), 0),
        'debit_total', coalesce(sum(debit_total), 0),
        'cost_total', coalesce(sum(cost_total), 0),
        'goods_total', coalesce(sum(goods_total), 0),
        'supplier_total', coalesce(sum(supplier_total), 0),
        'asset_total', coalesce(sum(asset_total), 0),
        'person_total', coalesce(sum(person_total), 0)
      )
      from public.expense_docs
      where status = 'posted' and (v_all or (doc_day >= v_mon and doc_day < v_next))
    ),
    'docs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'doc_no', d.doc_no, 'doc_day', d.doc_day, 'doc_at', d.doc_at,
        'org_name', d.org_name, 'default_dept', d.default_dept, 'default_project', d.default_project,
        'comment', d.comment, 'status', d.status,
        'rko_cnt', jsonb_array_length(d.rko_lines),
        'cost_cnt', jsonb_array_length(d.cost_lines),
        'goods_cnt', jsonb_array_length(d.goods_lines),
        'supplier_cnt', jsonb_array_length(d.supplier_lines),
        'asset_cnt', jsonb_array_length(d.asset_lines),
        'person_cnt', jsonb_array_length(d.person_lines),
        'rko_total', d.rko_total, 'debit_total', d.debit_total, 'diff_total', d.diff_total,
        'created_by_name', d.created_by_name, 'updated_at', d.updated_at,
        'wait_cnt', (
          select count(*)::int
          from jsonb_array_elements(d.rko_lines) x
          join app_private.cash_wait w on w.id = nullif(x ->> 'cash_wait_id', '')::bigint
          where w.cancelled_at is null and w.op_id is null
        ),
        'paired_cnt', (
          select count(*)::int
          from jsonb_array_elements(d.rko_lines) x
          join app_private.cash_wait w on w.id = nullif(x ->> 'cash_wait_id', '')::bigint
          where w.cancelled_at is null and w.op_id is not null
        ),
        'adonai_cnt', (
          select count(*)::int
          from jsonb_array_elements(d.rko_lines) x
          where nullif(x ->> 'cash_op_id', '') is not null
        ),
        'outbox_status', coalesce(o.status, case when d.status = 'cancelled' then 'cancelled' else 'draft' end),
        'packet_count', coalesce(jsonb_array_length(o.packet), 0),
        'onec_nos', coalesce(o.onec_nos, '[]'::jsonb),
        'outbox_err', coalesce(o.err, '')
      ) order by d.doc_day desc, d.id desc)
      from public.expense_docs d
      left join app_private.expdoc_1c_outbox o on o.doc_id = d.id
      where v_all or (d.doc_day >= v_mon and d.doc_day < v_next)
    ), '[]'::jsonb)
  );
end;
$$;

-- 7. Настройки выгрузки пакетов 1С для владельца прямо из «Универсального расхода»
create or replace function public.expense_doc_1c_cfg(p jsonb DEFAULT '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_act text := coalesce(nullif(p ->> 'action', ''), 'get');
  v_cfg app_private.expdoc_1c_cfg;
  v_uid uuid := auth.uid();
  v_who text;
  v_send boolean;
  v_base text;
  v_draft boolean;
begin
  perform app_private.sec_gate();
  if v_uid is null or not app_private.expdoc_can_view() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if v_act = 'set' then
    if not app_private.is_owner() then
      raise exception 'not_allowed' using errcode = '42501';
    end if;
    select * into v_cfg from app_private.expdoc_1c_cfg where id = 1;
    v_send := coalesce((p ->> 'send')::boolean, v_cfg.send);
    v_base := left(btrim(coalesce(p ->> 'base', v_cfg.base, '')), 200);
    v_draft := coalesce((p ->> 'as_draft')::boolean, v_cfg.as_draft);
    update app_private.expdoc_1c_cfg
       set send = v_send,
           base = v_base,
           as_draft = v_draft,
           updated_at = now()
     where id = 1;

    select coalesce(nullif(btrim(full_name), ''), 'Владелец') into v_who from public.app_users where user_id = v_uid;
    insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
    values (v_uid, v_who, 'cash', 'expdoc_1c_cfg', '1', 'update',
            'Выгрузка Универсального расхода в 1С: ' || case when v_send then 'ВКЛ' else 'ВЫКЛ' end
            || ', режим: ' || case when v_draft then 'черновики' else 'проведённые' end);
  end if;

  select * into v_cfg from app_private.expdoc_1c_cfg where id = 1;
  return jsonb_build_object(
    'is_owner', app_private.is_owner(),
    'send', v_cfg.send,
    'base', v_cfg.base,
    'as_draft', v_cfg.as_draft,
    'asked_at', v_cfg.asked_at,
    'stats', jsonb_build_object(
      'ready', (select count(*)::int from app_private.expdoc_1c_outbox where acked_ver <> ver and not del and status in ('ready', 'sent')),
      'ok', (select count(*)::int from app_private.expdoc_1c_outbox where status in ('ok', 'draft') and not del),
      'err', (select count(*)::int from app_private.expdoc_1c_outbox where status = 'err' and not del),
      'wait_1c', (
        select count(*)::int
        from public.expense_docs d
        cross join lateral jsonb_array_elements(d.rko_lines) x
        join app_private.cash_wait w on w.id = nullif(x ->> 'cash_wait_id', '')::bigint
        where d.status = 'posted' and w.cancelled_at is null and w.op_id is null
      ),
      'paired_1c', (
        select count(*)::int
        from public.expense_docs d
        cross join lateral jsonb_array_elements(d.rko_lines) x
        join app_private.cash_wait w on w.id = nullif(x ->> 'cash_wait_id', '')::bigint
        where d.status = 'posted' and w.cancelled_at is null and w.op_id is not null
      )
    )
  );
end;
$$;

revoke all on function public.expense_doc_1c_cfg(jsonb) from public, anon;
grant execute on function public.expense_doc_1c_cfg(jsonb) to authenticated;

-- 8. Очередь и подтверждение для обработки 1С (только service_role, через exchange-1c?type=expdoc)
create or replace function public.exchange_expdoc_queue(p_base text, p_limit int default 20)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_cfg app_private.expdoc_1c_cfg;
  v_lim int := greatest(1, least(coalesce(p_limit, 20), 50));
  v_items jsonb := '[]'::jsonb;
  v_ids bigint[];
begin
  select * into v_cfg from app_private.expdoc_1c_cfg where id = 1;
  if not coalesce(v_cfg.send, false) then
    return jsonb_build_object('status', 'off', 'items', '[]'::jsonb);
  end if;
  if btrim(coalesce(v_cfg.base, '')) = '' or lower(btrim(coalesce(p_base, ''))) <> lower(btrim(v_cfg.base)) then
    return jsonb_build_object('status', 'base_no', 'items', '[]'::jsonb);
  end if;

  update app_private.expdoc_1c_cfg set asked_at = now() where id = 1;

  with todo as (
    select o.doc_id, o.uid, o.ver, o.del, o.packet, d.doc_no, d.doc_day, d.org_name, d.comment
    from app_private.expdoc_1c_outbox o
    join public.expense_docs d on d.id = o.doc_id
    where o.acked_ver <> o.ver
      and (o.sent_at is null or o.sent_at < now() - interval '2 minutes' or o.status = 'ready')
    order by o.updated_at asc, o.doc_id asc
    limit v_lim
    for update of o skip locked
  )
  select
    coalesce(array_agg(doc_id), '{}'),
    coalesce(jsonb_agg(jsonb_build_object(
      'uid', uid,
      'doc_id', doc_id,
      'doc_no', doc_no,
      'doc_day', doc_day,
      'org_name', org_name,
      'comment', comment,
      'ver', ver,
      'del', del,
      'as_draft', v_cfg.as_draft,
      'packet', packet
    ) order by doc_id), '[]'::jsonb)
  into v_ids, v_items
  from todo;

  if cardinality(v_ids) > 0 then
    update app_private.expdoc_1c_outbox
       set sent_at = now(),
           status = case when del then 'cancelled' else 'sent' end,
           updated_at = now()
     where doc_id = any(v_ids);
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'as_draft', v_cfg.as_draft,
    'count', coalesce(jsonb_array_length(v_items), 0),
    'items', v_items
  );
end;
$$;

create or replace function public.exchange_expdoc_ack(p_text text)
returns int
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_arr jsonb;
  v_item jsonb;
  v_uid uuid;
  v_ver int;
  v_st text;
  v_nos jsonb;
  v_err text;
  v_n int := 0;
begin
  if btrim(coalesce(p_text, '')) = '' then return 0; end if;
  v_arr := p_text::jsonb;
  if jsonb_typeof(v_arr) <> 'array' then
    v_arr := jsonb_build_array(v_arr);
  end if;

  for v_item in select * from jsonb_array_elements(v_arr)
  loop
    v_uid := nullif(v_item ->> 'uid', '')::uuid;
    v_ver := coalesce((v_item ->> 'ver')::int, 0);
    v_st := case lower(coalesce(v_item ->> 'status', ''))
      when 'ok' then 'ok'
      when 'draft' then 'draft'
      when 'cancelled' then 'cancelled'
      else 'err'
    end;
    v_nos := case when jsonb_typeof(v_item -> 'nos') = 'array' then v_item -> 'nos' else '[]'::jsonb end;
    v_err := left(btrim(coalesce(v_item ->> 'err', '')), 400);

    if v_uid is null then continue; end if;

    update app_private.expdoc_1c_outbox
       set acked_ver = case when v_st in ('ok', 'draft', 'cancelled') and ver = v_ver then v_ver else acked_ver end,
           status = case when ver = v_ver then v_st else status end,
           onec_nos = case when jsonb_array_length(v_nos) > 0 then v_nos else onec_nos end,
           err = case when v_st = 'err' then v_err else '' end,
           acked_at = now(),
           updated_at = now()
     where uid = v_uid;

    if found then v_n := v_n + 1; end if;
  end loop;

  return v_n;
end;
$$;

revoke all on function public.exchange_expdoc_queue(text, int), public.exchange_expdoc_ack(text) from public, anon, authenticated;
grant execute on function public.exchange_expdoc_queue(text, int), public.exchange_expdoc_ack(text) to service_role;

commit;

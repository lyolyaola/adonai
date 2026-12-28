-- FIRM-MAIL-005: автосоздание заказов из писем (Форма 1 -> 2026 Адонай, Форма 2 -> МК), заметки и реакции сотрудников, показ ответов из «Отправленных».
begin;

alter table public.sales_orders
  add column if not exists source_mail_id bigint references app_private.mail_msgs(id) on delete set null,
  add column if not exists source_key text,
  add column if not exists org_label text;

create unique index if not exists sales_orders_source_key
  on public.sales_orders (source_key) where source_key is not null;

create table if not exists app_private.mail_item_map (
  counterparty_id bigint not null references public.counterparties(id) on delete cascade,
  ext_code text not null,
  ext_name text not null default '',
  goods_id bigint not null references public.goods(id) on delete cascade,
  updated_at timestamptz not null default now(),
  primary key (counterparty_id, ext_code)
);
alter table app_private.mail_item_map enable row level security;
revoke all on app_private.mail_item_map from public, anon, authenticated;

-- Базовое соответствие проверенных кодов товаров клиента (без зашитых ID — ищем по ЄДРПОУ и коду 1С)
insert into app_private.mail_item_map (counterparty_id, ext_code, ext_name, goods_id)
select c.id, v.ext_code, v.ext_name, g.id
from public.counterparties c
join (values
  ('00-00000646', 'Кефір знежириний п/е 900г', '530df754-cb71-11e7-0b81-fcaa14c6f79a'),
  ('00-00000650', 'Молоко пастеризоване жирність 2.5% п/е 900г', '7f0c8e06-cb71-11e7-0b81-fcaa14c6f79a')
) as v(ext_code, ext_name, g1c) on true
join public.goods g on g.code_1c = v.g1c
where c.code = '34987756'
on conflict (counterparty_id, ext_code) do nothing;

-- Безопасный разбор числа из ячейки Excel
create or replace function app_private.mail_num(p text) returns numeric language plpgsql immutable set search_path to '' as $$
declare s text;
begin
  s := regexp_replace(replace(coalesce(p, ''), ',', '.'), '[^0-9.\-]', '', 'g');
  if s = '' or s = '-' or s = '.' then return null; end if;
  return s::numeric;
exception when others then return null;
end $$;

-- Поиск типа цен контрагента (например, «МІДАС-АВТО» по названию контрагента)
create or replace function app_private.mail_cp_price_type(p_cp bigint) returns bigint language sql stable set search_path to '' as $$
  with c as (
    select lower(coalesce(name, '')) as nm from public.counterparties where id = p_cp
  )
  select pt.id
  from public.price_types pt, c
  where (c.nm like '%мідас%' or c.nm like '%мидас%') and lower(pt.name) = 'мідас-авто'
  limit 1 $$;

-- Подбор нашего товара по коду и названию из файла клиента
create or replace function app_private.mail_match_goods(p_cp bigint, p_code text, p_name text, p_price numeric default null)
returns bigint language plpgsql set search_path to '' as $$
declare
  v_code text := lower(btrim(coalesce(p_code, '')));
  v_nm text := lower(translate(coalesce(p_name, ''), '.iIё', ',іІе'));
  v_gid bigint;
  v_pt bigint := app_private.mail_cp_price_type(p_cp);
  v_kind text;
  v_wt text;
  v_fat text;
  v_flav text;
begin
  if v_code <> '' then
    select goods_id into v_gid from app_private.mail_item_map
     where counterparty_id = p_cp and lower(ext_code) = v_code;
    if v_gid is not null then return v_gid; end if;
  end if;

  if v_nm = '' then return null; end if;

  v_kind := case
    when v_nm ~ '(молок)' then 'молок'
    when v_nm ~ '(кефір|кефир)' then 'кефір'
    when v_nm ~ '(йогурт)' then 'йогурт'
    when v_nm ~ '(сметан)' then 'сметан'
    when v_nm ~ '(масл)' then 'масл'
    when v_nm ~ '(ряжанк)' then 'ряжанк'
    when v_nm ~ '(сир|творог)' then 'сир'
    else null end;
  v_wt := (regexp_match(v_nm, '(\d{3,4})\s*г'))[1];
  v_fat := case
    when v_nm ~ '(знежир|нежир|обезжир)' then 'нежир'
    else (regexp_match(v_nm, '(\d+(?:,\d+)?)\s*%'))[1]
  end;
  v_flav := case
    when v_nm ~ '(чорниц|черник)' then 'чорниц'
    when v_nm ~ '(персик)' then 'персик'
    when v_nm ~ '(полуниц|клубник)' then 'полуниц'
    when v_nm ~ '(вишн)' then 'вишн'
    when v_nm ~ '(малин)' then 'малин'
    else null end;

  if v_kind is not null then
    select g.id into v_gid
    from public.goods g
    left join public.goods_prices gp on gp.goods_id = g.id and gp.price_type_id = v_pt
    where g.active
      and lower(translate(g.name, '.iIё', ',іІе')) like '%' || v_kind || '%'
      and (v_wt is null or lower(g.name) like '%' || v_wt || 'г%')
      and (v_fat is null or (v_fat = 'нежир' and lower(g.name) ~ '(нежир|знежир)') or (v_fat <> 'нежир' and lower(translate(g.name, '.', ',')) like '%' || v_fat || '%'))
      and (v_flav is null or lower(g.name) like '%' || v_flav || '%')
    order by
      (gp.price is not null) desc,
      case when p_price is not null and gp.price is not null and abs(gp.price - p_price) < 0.05 then 0 else 1 end,
      length(g.name)
    limit 1;
  end if;

  if v_gid is not null and v_code <> '' then
    insert into app_private.mail_item_map (counterparty_id, ext_code, ext_name, goods_id)
    values (p_cp, v_code, left(btrim(p_name), 200), v_gid)
    on conflict (counterparty_id, ext_code) do nothing;
  end if;
  return v_gid;
end $$;

-- Создание заказов в Адонае из распарсенных Excel-таблиц письма (идемпотентно, без дублей)
create or replace function app_private.mail_create_orders(p_msg_id bigint, p_auto boolean default false)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  m app_private.mail_msgs;
  v_pt bigint;
  v_order_date date;
  v_ship_date date;
  v_dm text[];
  v_dd int; v_mm int; v_yy int;
  v_f jsonb; v_fidx int := 0;
  v_file text; v_rows jsonb;
  v_row jsonb; v_ridx int;
  v_hdr_idx int;
  v_c_code int; v_c_name int; v_c_qty int; v_c_price int;
  v_cell text; v_ci int;
  v_hdr_text text;
  v_doc_no text;
  v_org_label text; v_form_key text; v_src_key text;
  v_ext_code text; v_ext_name text; v_qty numeric; v_doc_price numeric; v_price numeric;
  v_gid bigint;
  v_lines jsonb;
  v_oid bigint; v_ono text; v_otot numeric;
  v_created jsonb := '[]'::jsonb;
  v_new_ids bigint[] := '{}';
  v_warns text[] := '{}';
  v_unmatched text[] := '{}';
  v_comment text;
  v_who text;
  v_note_body text;
  v_ln jsonb; v_sort int;
begin
  select * into m from app_private.mail_msgs where id = p_msg_id for update;
  if m.id is null or m.is_out or m.kind <> 'order' or m.counterparty_id is null then
    return jsonb_build_object('ok', false, 'reason', 'not_order');
  end if;
  if m.parsed_sheets is null or jsonb_typeof(m.parsed_sheets) <> 'array' or jsonb_array_length(m.parsed_sheets) = 0 then
    return jsonb_build_object('ok', false, 'reason', 'no_sheets');
  end if;

  v_order_date := (m.at at time zone 'Europe/Kyiv')::date;
  v_ship_date := v_order_date + 1;
  -- Дата отгрузки из темы письма или названия файла (например «на 29.12» или «25.12.2026»)
  v_dm := regexp_match(coalesce(m.subject, '') || ' ' || app_private.mail_names(m.files), '(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?');
  if v_dm is not null then
    v_dd := v_dm[1]::int; v_mm := v_dm[2]::int;
    v_yy := case when v_dm[3] is null then extract(year from v_order_date)::int
                 when length(v_dm[3]) = 2 then 2000 + v_dm[3]::int
                 else v_dm[3]::int end;
    if v_dm[3] is null and v_mm = 1 and extract(month from v_order_date)::int = 12 then v_yy := v_yy + 1; end if;
    begin
      v_ship_date := make_date(v_yy, v_mm, v_dd);
    exception when others then v_ship_date := v_order_date + 1;
    end;
  end if;

  v_pt := app_private.mail_cp_price_type(m.counterparty_id);

  for v_f in select * from jsonb_array_elements(m.parsed_sheets) loop
    v_fidx := v_fidx + 1;
    v_file := coalesce(v_f ->> 'file', '');
    v_rows := v_f -> 'sheets' -> 0 -> 'rows';
    if v_rows is null or jsonb_typeof(v_rows) <> 'array' or jsonb_array_length(v_rows) < 3 then
      continue;
    end if;

    v_hdr_idx := null; v_c_code := null; v_c_name := null; v_c_qty := null; v_c_price := null;
    v_hdr_text := ''; v_doc_no := null;

    for v_ridx in 0 .. least(jsonb_array_length(v_rows) - 1, 25) loop
      v_row := v_rows -> v_ridx;
      for v_ci in 0 .. jsonb_array_length(v_row) - 1 loop
        v_cell := btrim(coalesce(v_row ->> v_ci, ''));
        if v_cell = '' then continue; end if;
        if v_hdr_idx is null then
          v_hdr_text := v_hdr_text || ' ' || v_cell;
          if v_doc_no is null and v_cell ~* '(замовлен|заказ).{0,25}№\s*([0-9A-Za-zА-Яа-яІіЇїЄє/-]+)' then
            v_doc_no := (regexp_match(v_cell, '№\s*([0-9A-Za-zА-Яа-яІіЇїЄє/-]+)'))[1];
          end if;
        end if;
        if v_cell ~* '^(товар|номенклатур)' then v_c_name := v_ci;
        elsif v_cell ~* '^код$' then v_c_code := v_ci;
        elsif v_cell ~* '^(кільк|колич|кол-?во)' then v_c_qty := v_ci;
        elsif v_cell ~* '^(ціна|цена)' then v_c_price := v_ci;
        end if;
      end loop;
      if v_c_name is not null and v_c_qty is not null then
        v_hdr_idx := v_ridx;
        exit;
      end if;
      v_c_code := null; v_c_name := null; v_c_qty := null; v_c_price := null;
    end loop;

    if v_hdr_idx is null then continue; end if;

    -- Определяем Форму 1 («2026 Адонай») vs Форму 2 («МК»)
    if v_hdr_text ~* 'адонай' or v_file ~* '(^|[^0-9])1\s*форм|форм\w*\s*1([^0-9]|$)' then
      v_org_label := 'Форма 1 · 2026 Адонай'; v_form_key := 'f1';
    elsif v_hdr_text ~* 'миргородськ' or v_file ~* '(^|[^0-9])2\s*форм|форм\w*\s*2([^0-9]|$)' then
      v_org_label := 'Форма 2 · МК'; v_form_key := 'f2';
    else
      v_org_label := left(coalesce(nullif(v_file, ''), 'Заказ'), 40); v_form_key := 's' || v_fidx;
    end if;

    v_src_key := 'mail:' || m.id || ':' || v_form_key;
    -- Если уже создан — просто фиксируем его в ответе, дубль не делаем
    select id, no, total into v_oid, v_ono, v_otot from public.sales_orders where source_key = v_src_key;
    if v_oid is not null then
      if not (v_oid = any(m.order_ids)) then v_new_ids := v_new_ids || v_oid; end if;
      v_created := v_created || jsonb_build_object('id', v_oid, 'no', v_ono, 'org', v_org_label, 'total', v_otot, 'existed', true);
      continue;
    end if;

    v_lines := '[]'::jsonb;
    for v_ridx in (v_hdr_idx + 1) .. jsonb_array_length(v_rows) - 1 loop
      v_row := v_rows -> v_ridx;
      exit when v_row::text ~* '(разом|итого|всього|всего|менеджер)';
      v_ext_name := btrim(coalesce(v_row ->> v_c_name, ''));
      v_qty := app_private.mail_num(v_row ->> v_c_qty);
      if v_ext_name = '' or v_qty is null or v_qty <= 0 then continue; end if;
      v_ext_code := case when v_c_code is not null then btrim(coalesce(v_row ->> v_c_code, '')) else '' end;
      v_doc_price := case when v_c_price is not null then app_private.mail_num(v_row ->> v_c_price) else null end;

      v_gid := app_private.mail_match_goods(m.counterparty_id, v_ext_code, v_ext_name, v_doc_price);
      if v_gid is null then
        v_unmatched := array_append(v_unmatched, left(v_ext_name, 70) || ' (' || v_qty || ')');
        continue;
      end if;

      v_price := null;
      if v_pt is not null then
        select gp.price into v_price from public.goods_prices gp where gp.goods_id = v_gid and gp.price_type_id = v_pt and gp.price > 0;
      end if;
      if v_price is null or v_price <= 0 then
        v_price := coalesce(v_doc_price, (select g.price from public.goods g where g.id = v_gid), 0);
      elsif v_doc_price is not null and v_doc_price > 0 and abs(v_price - v_doc_price) > 0.02 then
        v_warns := array_append(v_warns, left(v_ext_name, 35) || ': в файле ' || v_doc_price || ' ₴, по прайсу ' || v_price || ' ₴');
      end if;

      v_lines := v_lines || jsonb_build_object('goods_id', v_gid, 'qty', v_qty, 'price', round(v_price, 2));
    end loop;

    if jsonb_array_length(v_lines) = 0 then continue; end if;

    v_comment := v_org_label || case when v_doc_no is not null then ' · № ' || v_doc_no else '' end || ' (из почты)';
    if coalesce(array_length(v_warns, 1), 0) > 0 then
      v_comment := left(v_comment || ' · ! ' || array_to_string(v_warns, '; '), 300);
    end if;

    insert into public.sales_orders (order_date, ship_date, counterparty_id, status, comment, total, created_by, source_mail_id, source_key, org_label)
    values (v_order_date, v_ship_date, m.counterparty_id, 'new', v_comment, 0, case when p_auto then null else auth.uid() end, m.id, v_src_key, v_org_label)
    returning id, no into v_oid, v_ono;

    v_sort := 0;
    for v_ln in select * from jsonb_array_elements(v_lines) loop
      v_sort := v_sort + 1;
      insert into public.sales_order_lines (order_id, goods_id, qty, price, sort)
      values (v_oid, (v_ln ->> 'goods_id')::bigint, (v_ln ->> 'qty')::numeric, (v_ln ->> 'price')::numeric, v_sort);
    end loop;

    select coalesce(sum(sum), 0) into v_otot from public.sales_order_lines where order_id = v_oid;
    update public.sales_orders set total = v_otot where id = v_oid;

    v_new_ids := v_new_ids || v_oid;
    v_created := v_created || jsonb_build_object('id', v_oid, 'no', v_ono, 'org', v_org_label, 'total', v_otot, 'existed', false);
  end loop;

  if coalesce(array_length(v_new_ids, 1), 0) > 0 then
    update app_private.mail_msgs
       set order_ids = (select array_agg(distinct x order by x) from unnest(coalesce(order_ids, '{}') || v_new_ids) x),
           status = 'ordered',
           status_at = now(),
           status_by = case when p_auto then null else auth.uid() end
     where id = m.id;

    v_who := case when p_auto then 'Адонай (авто)' else coalesce((select nullif(btrim(full_name), '') from public.app_users where user_id = auth.uid()), 'Пользователь') end;
    v_note_body := 'Заказ создан в Адонай (на ' || to_char(v_ship_date, 'DD.MM') || '): ' ||
      (select string_agg((x ->> 'no') || ' — ' || (x ->> 'org') || ' (' || replace(to_char((x ->> 'total')::numeric, 'FM999G999G990D00'), ',', ' ') || ' ₴)', '; ')
       from jsonb_array_elements(v_created) x where not coalesce((x ->> 'existed')::boolean, false));
    if coalesce(array_length(v_unmatched, 1), 0) > 0 then
      v_note_body := v_note_body || '. Не распознано: ' || array_to_string(v_unmatched, ', ');
    end if;
    if coalesce(array_length(v_warns, 1), 0) > 0 then
      v_note_body := v_note_body || '. Цены: ' || array_to_string(v_warns, '; ');
    end if;

    insert into app_private.mail_notes (msg_id, user_id, user_name, kind, body)
    values (m.id, case when p_auto then null else auth.uid() end, v_who, 'auto_order', left(v_note_body, 2000));
  elsif coalesce(array_length(v_unmatched, 1), 0) > 0 and not exists (
    select 1 from app_private.mail_notes where msg_id = m.id and kind = 'auto_order'
  ) then
    insert into app_private.mail_notes (msg_id, user_id, user_name, kind, body)
    values (m.id, null, 'Адонай (авто)', 'auto_order', left('Не удалось создать заказ автоматически — проверьте товары: ' || array_to_string(v_unmatched, ', '), 2000));
  end if;

  return jsonb_build_object('ok', true, 'created', v_created, 'unmatched', v_unmatched, 'warns', v_warns);
end $$;

-- При сохранении распарсенных таблиц: для новых заказов (с 28.12.2026 и далее) сразу создаём заказы автоматически!
create or replace function public.mail_sync_put_sheets(p jsonb) returns void language plpgsql security definer set search_path to '' as $$
declare v_id bigint := (p ->> 'id')::bigint; m app_private.mail_msgs;
begin
  if v_id is null then return; end if;
  update app_private.mail_msgs
     set parsed_sheets = coalesce(p -> 'sheets', '[]'::jsonb)
   where id = v_id
   returning * into m;
  if m.id is not null and not m.is_out and m.kind = 'order'
     and m.at >= timestamptz '2026-12-28 00:00:00+02'
     and coalesce(array_length(m.order_ids, 1), 0) = 0 then
    perform app_private.mail_create_orders(m.id, true);
  end if;
end $$;

-- Строка письма для списка и карточки: добавляем статус, кто отреагировал, связанные заказы, число заметок и признак исходящего
create or replace function app_private.mail_row(m app_private.mail_msgs) returns jsonb language sql stable set search_path to '' as $$
  select jsonb_build_object(
    'id', m.id, 'at', m.at, 'out', m.is_out, 'from', m.from_addr, 'name', m.from_name, 'to', m.to_addrs,
    'subject', m.subject, 'kind', m.kind, 'warn', m.warn,
    'new', not m.is_out and m.seen_at is null and not m.gm_read, 'seen', m.seen_at is not null,
    'status', m.status, 'status_at', m.status_at,
    'status_by', case when m.status = 'ordered' and m.status_by is null then 'Адонай (авто)'
                      when m.status_by is not null then (select coalesce(nullif(btrim(u.full_name), ''), 'Сотрудник') from public.app_users u where u.user_id = m.status_by)
                      else null end,
    'notes_cnt', (select count(*)::int from app_private.mail_notes n where n.msg_id = m.id),
    'orders', coalesce((
      select jsonb_agg(jsonb_build_object('id', o.id, 'no', o.no, 'org', o.org_label, 'total', o.total, 'ship', o.ship_date, 'status', o.status) order by o.id)
      from public.sales_orders o where o.id = any(m.order_ids)
    ), '[]'::jsonb),
    'text', app_private.mail_snip(m.body),
    'files', (select coalesce(jsonb_agg(jsonb_build_object('n', x ->> 'n', 't', x ->> 't', 's', x -> 's') order by o), '[]') from jsonb_array_elements(m.files) with ordinality y(x, o)),
    'cp', (select jsonb_build_object('id', c.id, 'name', c.name) from public.counterparties c where c.id = m.counterparty_id)
  ) $$;

create or replace function public.mail_get(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare m app_private.mail_msgs;
begin
  perform app_private.mail_me();
  update app_private.mail_msgs set seen_at = coalesce(seen_at, now()) where id = (p ->> 'id')::bigint returning * into m;
  if m.id is null then return null; end if;
  return app_private.mail_row(m) || jsonb_build_object(
    'body', m.body, 'to', m.to_addrs, 'reply', m.reply_to,
    'force', (app_private.mail_rule(m.from_addr)).force,
    'has_sheets', (m.parsed_sheets is not null and jsonb_typeof(m.parsed_sheets) = 'array' and jsonb_array_length(m.parsed_sheets) > 0),
    'notes', coalesce((
      select jsonb_agg(jsonb_build_object('id', n.id, 'by', n.user_name, 'kind', n.kind, 'body', n.body, 'at', n.created_at) order by n.created_at desc, n.id desc)
      from app_private.mail_notes n where n.msg_id = m.id
    ), '[]'::jsonb),
    'replies', case when m.is_out then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'at', r.at, 'subject', r.subject, 'text', app_private.mail_snip(r.body),
        'files', (select coalesce(jsonb_agg(x ->> 'n' order by o), '[]') from jsonb_array_elements(r.files) with ordinality y(x, o))) order by r.at desc)
      from (
        select r.* from app_private.mail_msgs r
        where r.is_out
          and r.at between m.at - interval '1 day' and m.at + interval '7 days'
          and ((m.counterparty_id is not null and r.counterparty_id = m.counterparty_id) or (m.from_addr <> '' and m.from_addr = any(r.to_addrs)))
        order by r.at desc limit 5
      ) r
    ), '[]'::jsonb) end
  );
end $$;

-- Добавить заметку и/или изменить статус реакции на письмо (с фиксацией пользователя и записью в журнал активности)
create or replace function public.mail_note_add(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_id bigint := (p ->> 'id')::bigint;
  v_body text := btrim(coalesce(p ->> 'body', ''));
  v_st text := nullif(btrim(coalesce(p ->> 'status', '')), '');
  v_who text;
  v_st_label text;
begin
  perform app_private.sec_gate();
  perform app_private.mail_me();
  if v_id is null or not exists (select 1 from app_private.mail_msgs where id = v_id) then return null; end if;
  if v_st is not null and v_st not in ('new', 'in_progress', 'ordered', 'replied', 'done') then raise exception 'bad_status'; end if;
  if v_body = '' and v_st is null then raise exception 'empty_note'; end if;

  select coalesce(nullif(btrim(full_name), ''), 'Пользователь') into v_who from public.app_users where user_id = auth.uid();

  if v_st is not null then
    update app_private.mail_msgs set status = v_st, status_by = auth.uid(), status_at = now() where id = v_id;
    if v_body = '' then
      v_st_label := case v_st
        when 'in_progress' then 'Взято в работу'
        when 'ordered' then 'Заказ создан в Адонай'
        when 'replied' then 'Ответили клиенту'
        when 'done' then 'Вопрос закрыт'
        else 'Сброшено в «Новое»'
      end;
      insert into app_private.mail_notes (msg_id, user_id, user_name, kind, body)
      values (v_id, auth.uid(), coalesce(v_who, 'Пользователь'), 'status', v_st_label);
    end if;
  end if;

  if v_body <> '' then
    insert into app_private.mail_notes (msg_id, user_id, user_name, kind, body)
    values (v_id, auth.uid(), coalesce(v_who, 'Пользователь'), 'note', left(v_body, 2000));
  end if;

  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (auth.uid(), coalesce(v_who, ''), 'mail', 'mail_msgs', v_id::text, case when v_body <> '' then 'note' else 'status' end,
    left(coalesce(nullif(v_body, ''), v_st_label, v_st), 200));

  return public.mail_get(jsonb_build_object('id', v_id));
end $$;

-- Запустить создание заказов из конкретного письма вручную (кнопкой в карточке письма)
create or replace function public.mail_make_orders(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_id bigint := (p ->> 'id')::bigint;
  v_res jsonb;
begin
  perform app_private.sec_gate();
  perform app_private.mail_me();
  if v_id is null then return null; end if;
  v_res := app_private.mail_create_orders(v_id, false);
  return jsonb_build_object('res', v_res, 'msg', public.mail_get(jsonb_build_object('id', v_id)));
end $$;

revoke all on function app_private.mail_num(text), app_private.mail_cp_price_type(bigint), app_private.mail_match_goods(bigint, text, text, numeric), app_private.mail_create_orders(bigint, boolean), app_private.mail_row(app_private.mail_msgs) from public, anon, authenticated;
revoke all on function public.mail_sync_put_sheets(jsonb), public.mail_note_add(jsonb), public.mail_make_orders(jsonb) from public, anon, authenticated;
grant execute on function public.mail_sync_put_sheets(jsonb) to service_role;
grant execute on function public.mail_note_add(jsonb), public.mail_make_orders(jsonb) to authenticated;

commit;

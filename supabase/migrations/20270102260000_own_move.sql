-- Перевод между своими счетами и кассами это не затрата. Берём только пары: ушло здесь, столько же пришло там.
-- Какая статья стоит у переводов, записано только в базе. Ордера, операции банка и статьи человека не меняются.
create table app_private.own_move_item (one boolean primary key default true check (one), item_id smallint not null references public.expense_items(id));
create table app_private.own_move (src text not null check (src in ('cash', 'bank')), out_id text not null, in_op bigint not null unique, at timestamptz not null default now(), primary key (src, out_id));
alter table app_private.own_move_item enable row level security;
alter table app_private.own_move enable row level security;
revoke all on app_private.own_move_item, app_private.own_move from public, anon, authenticated;

-- Фамилии в банке украинские, в кассе бывают русские: сравниваем без разницы в буквах.
create function app_private.own_move_key(v text) returns text
language sql immutable set search_path to '' as $f$ select translate(lower(coalesce(v, '')), 'іїєґыэёъь’''', 'ииегиее') $f$;
revoke all on function app_private.own_move_key(text) from public, anon, authenticated;

create function app_private.own_move_refresh(p_days integer default 45) returns integer
language plpgsql security definer set search_path to '' as $f$
declare v_item smallint := (select m.item_id from app_private.own_move_item m join public.expense_items i on i.id = m.item_id and i.active);
  v_today date := (now() at time zone 'Europe/Kyiv')::date; v_from date := v_today - p_days; r record; v_in bigint; n integer := 0;
begin
  if v_item is null then return 0; end if;
  -- вторую сторону отменили или исправили сумму: статья уходит, если её не сменил человек
  for r in
    delete from app_private.own_move p where not exists (
      select 1 from public.cash_ops i where i.id = p.in_op and i.cancelled_at is null and i.direction = 'in' and case p.src
        when 'cash' then exists (select 1 from public.cash_ops o where o.id::text = p.out_id and o.cancelled_at is null and o.amount = i.amount and o.desk_id <> i.desk_id)
        else exists (select 1 from public.bank_transactions t where t.id::text = p.out_id and i.amount between coalesce(t.amount_uah, t.amount) * 0.995 and coalesce(t.amount_uah, t.amount)) end)
    returning p.src, p.out_id
  loop
    if r.src = 'cash' then delete from app_private.cash_onec_item where op_id = r.out_id::bigint and item_id = v_item;
    else delete from public.bank_tx_items where tx_id = r.out_id::uuid and item_id = v_item and not manual and set_by_name = 'Перевод между своими'; end if;
    n := n + 1;
  end loop;

  -- касса → касса: прочий расход и прочий приход на ту же сумму в другой кассе за три дня, с общим словом в пометке, и пара одна
  for r in
    with c as (
      select o.id o_id, i.id i_id, count(*) over (partition by o.id) no, count(*) over (partition by i.id) ni
      from public.cash_ops o join public.cash_ops i on i.direction = 'in' and i.kind = 'other_in' and i.cancelled_at is null and i.counterparty_id is null and i.amount = o.amount and i.desk_id <> o.desk_id
        and (i.op_at at time zone 'Europe/Kyiv')::date between (o.op_at at time zone 'Europe/Kyiv')::date and (o.op_at at time zone 'Europe/Kyiv')::date + 3
      where o.direction = 'out' and o.kind = 'other_out' and o.cancelled_at is null and o.counterparty_id is null and o.amount >= 1000 and (o.op_at at time zone 'Europe/Kyiv')::date >= v_from
        and exists (select 1 from regexp_split_to_table(app_private.own_move_key(o.purpose), '[^[:alnum:]]+') w where length(w) >= 2 and w !~ '^(за|на|из|до|от|по|пко|рко|оплат.*|кас.*|кор.*)$'
          and w = any (regexp_split_to_array(app_private.own_move_key(i.purpose), '[^[:alnum:]]+')))
    )
    select c.o_id, c.i_id from c join public.cash_ops o on o.id = c.o_id where c.no = 1 and c.ni = 1 and o.item_id is null
      and not exists (select 1 from app_private.own_move p where p.in_op = c.i_id or (p.src = 'cash' and p.out_id = c.o_id::text))
      and not exists (select 1 from app_private.cash_onec_item h where h.op_id = c.o_id and h.manual)
  loop
    insert into app_private.own_move(src, out_id, in_op) values ('cash', r.o_id::text, r.i_id);
    insert into app_private.cash_onec_item as h (op_id, item_id, manual) values (r.o_id, v_item, true)
      on conflict (op_id) do update set item_id = excluded.item_id, manual = true, mark = false, at = now() where not h.manual;
    n := n + 1;
  end loop;

  -- счёт ФОП → касса: «переказ власних коштів» и приход с его фамилией на ту же сумму (банк мог удержать комиссию)
  for r in
    select t.id, x.d, coalesce(t.amount_uah, t.amount) a, app_private.own_move_key(split_part(y.nm, ' ', 1)) sur, left(app_private.own_move_key(split_part(y.nm, ' ', 2)), 1) ini
    from public.bank_transactions t cross join lateral (select app_private.dmy(t.source_dat_od) d) x
    join public.bank_connections b on b.id = t.connection_id join public.bank_companies co on co.id = b.company_id and co.tax_group is not null
    cross join lateral (select btrim(regexp_replace(co.name, '^\s*ФОП\s+', '', 'i')) nm) y
    where t.direction = 'D' and t.source_osnd ~* '^\s*переказ\s+власних' and x.d between v_from and v_today and coalesce(t.amount_uah, t.amount) >= 1000 and app_private.bank_cash_kind(t) is null
      and not exists (select 1 from public.bank_tx_items k where k.tx_id = t.id) and not exists (select 1 from public.item_rules q where q.key = app_private.tx_item_key(t.source_osnd, t.counterparty_id))
      and not exists (select 1 from app_private.own_move p where p.src = 'bank' and p.out_id = t.id::text)
    order by x.d, t.id
  loop
    continue when length(r.sur) < 3;
    select i.id into v_in from public.cash_ops i cross join lateral (select ' ' || app_private.own_move_key(concat_ws(' ', i.counterparty_name, i.purpose)) k) z
      where i.direction = 'in' and i.cancelled_at is null and i.op_at >= (r.d - 2)::timestamp at time zone 'Europe/Kyiv' and i.op_at < (r.d + 5)::timestamp at time zone 'Europe/Kyiv'
        and (i.op_at at time zone 'Europe/Kyiv')::date between r.d - 1 and r.d + 3 and i.amount between r.a * 0.995 and r.a
        and z.k ~ 'внутреннее перемещение|между организациями' and position(' ' || r.sur in z.k) > 0
        and coalesce(nullif(substring(z.k from r.sur || '\s+([[:alpha:]])'), ''), r.ini) = r.ini
        and not exists (select 1 from app_private.own_move p where p.in_op = i.id)
      order by abs((i.op_at at time zone 'Europe/Kyiv')::date - r.d), i.id limit 1;
    continue when v_in is null;
    insert into app_private.own_move(src, out_id, in_op) values ('bank', r.id::text, v_in);
    insert into public.bank_tx_items(tx_id, item_id, manual, set_by_name) values (r.id, v_item, false, 'Перевод между своими') on conflict (tx_id) do nothing;
    n := n + 1;
  end loop;
  return n;
end $f$;
revoke all on function app_private.own_move_refresh(integer) from public, anon, authenticated;

select cron.schedule('adonai-own-move', '8-59/10 * * * *', $c$set statement_timeout = '30s'; select app_private.own_move_refresh()$c$);

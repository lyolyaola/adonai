-- COSTS-ACQ: комиссия банка за оплату картой в отчёте «Затраты» и в блоке «Затраты фирмы» (Оля, 29.12.2026: «Да, прибавлять»).
-- Банк зачисляет оплаты картой уже за вычетом комиссии, отдельного платежа нет, поэтому раньше отчёт её не видел.
-- Берётся только написанное банком в назначении («Ком бан 15.94грн.»), как в app_private.fop_fee; процентом ничего не прикидывается.
-- Не задваивается: списания банка («Комісія за обслуговування…», «Фіксована комісія з еквайрингу») остаются в «Банковских услугах», это другие деньги.
-- Банк, проводки, оборот и лимиты ФОП не меняются: добавляется только строка отчёта. Статья выключена для выбора руками (active = false), отчёт ставит её сам.
-- Требует 20261231_costs_fop. Откат: supabase/ops/cost_acq/rollback.sql.
begin;

create table if not exists app_private.acq_item (one boolean primary key default true check (one), item_id smallint not null references public.expense_items(id));
alter table app_private.acq_item enable row level security;
revoke all on app_private.acq_item from public, anon, authenticated;

do $do$ declare v smallint; begin
  if exists (select 1 from app_private.acq_item) then return; end if;
  select id into v from public.expense_items where name_ru = 'Комиссия за оплату картой';
  if v is null then
    insert into public.expense_items(name_ru, name_uk, name_en, sort, grp, in_costs, active) values ('Комиссия за оплату картой', 'Комісія за оплату карткою', 'Card payment fees', 131, 'Прочие расходы', true, false) returning id into v;
  end if;
  insert into app_private.acq_item(item_id) values (v);
end $do$;

do $do$
declare fn regprocedure := 'app_private.report_costs(jsonb)'::regprocedure; d text; a text := $q$(select array_agg(k.id) from public.counterparties k where k.kind = 'own')::bigint[])) is not true;
  end if;
$q$; b text := $q$(select array_agg(k.id) from public.counterparties k where k.kind = 'own')::bigint[])) is not true;
    -- COSTS-ACQ: банк зачисляет оплаты картой уже без своей комиссии; сумма берётся из назначения каждого зачисления, строка на организацию и месяц
    insert into pg_temp.rc_docs(src, id, d, at, who, company, purpose, amount, item_id)
    select 'fee', 'fee:' || coalesce(c.company_id::text, '') || ':' || to_char(x.d, 'YYYY-MM'), max(x.d), (max(x.d) + time '12:00') at time zone 'Europe/Kyiv',
      'Банк удержал с оплат картой', max(co.name), 'Зачислений: ' || count(*), sum(z.k), (select a.item_id from app_private.acq_item a)
    from public.bank_transactions t
    cross join lateral (select app_private.dmy(t.source_dat_od) d) x
    cross join lateral (select replace((regexp_match(t.source_osnd, 'Ком\s*бан\S*\s+(\d+(?:[.,]\d+)?)\s*грн', 'i'))[1], ',', '.')::numeric k) z
    left join public.bank_connections c on c.id = t.connection_id
    left join public.bank_companies co on co.id = c.company_id
    where t.direction = 'C' and x.d between v_from and v_to and (t.source_osnd ~* '^cmps' or t.source_aut_cntr_nam ilike 'розрахунки з еквайринг%') and z.k > 0
      and (v_acc is null or t.acc = v_acc) and (v_co is null or c.company_id = v_co) and ((select app_private.is_owner()) or c.company_id = any ((select app_private.my_companies())::uuid[]))
    group by c.company_id, to_char(x.d, 'YYYY-MM');
  end if;
$q$;
begin
  if (select md5(prosrc) from pg_proc where oid = fn) = 'e3b03208a33b33d1c6de7fd07110dd32' then return; end if;
  if (select md5(prosrc) from pg_proc where oid = fn) <> '4ceb91943315d87ccc2eded5570c2117' then raise exception 'costs_acq: живой текст report_costs не тот, что ждали'; end if;
  d := pg_get_functiondef(fn);
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'costs_acq: место не найдено'; end if;
  execute replace(d, a, b);
  if (select md5(prosrc) from pg_proc where oid = fn) <> 'e3b03208a33b33d1c6de7fd07110dd32' then raise exception 'costs_acq: получился не тот текст: %', (select md5(prosrc) from pg_proc where oid = fn); end if;
end $do$;

notify pgrst, 'reload schema';
commit;

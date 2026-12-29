-- Откат 20261231_costs_fop_acq.sql. Сначала вернуть файлы сайта, потом это. Прежний текст отчёта слово в слово; права (GRANT) не меняются.
begin;

do $do$
declare fn regprocedure := 'app_private.report_costs(jsonb)'::regprocedure; d text; a text := $q$(select array_agg(k.id) from public.counterparties k where k.kind = 'own')::bigint[])) is not true;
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
$q$; b text := $q$(select array_agg(k.id) from public.counterparties k where k.kind = 'own')::bigint[])) is not true;
  end if;
$q$;
begin
  if (select md5(prosrc) from pg_proc where oid = fn) = '4ceb91943315d87ccc2eded5570c2117' then return; end if;
  if (select md5(prosrc) from pg_proc where oid = fn) <> 'e3b03208a33b33d1c6de7fd07110dd32' then raise exception 'costs_acq: живой текст report_costs не тот, что ждали'; end if;
  d := pg_get_functiondef(fn);
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'costs_acq: место не найдено'; end if;
  execute replace(d, a, b);
  if (select md5(prosrc) from pg_proc where oid = fn) <> '4ceb91943315d87ccc2eded5570c2117' then raise exception 'costs_acq: получился не тот текст: %', (select md5(prosrc) from pg_proc where oid = fn); end if;
end $do$;

do $do$ declare v smallint; begin
  if to_regclass('app_private.acq_item') is null then return; end if;
  select item_id into v from app_private.acq_item;
  drop table app_private.acq_item;
  begin
    delete from public.expense_items where id = v;
  exception when foreign_key_violation then null; end;   -- статью кто-то успел поставить: остаётся выключенной
end $do$;

notify pgrst, 'reload schema';
commit;

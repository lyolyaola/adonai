do $outer$
declare out jsonb := '[]'; r jsonb; e text; nosec uuid;
begin
execute $mig$
create or replace function public.report_debts(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $f$
declare
  d_at   date := coalesce(nullif(p->>'at', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  d_end  timestamptz;
  v_org  text := nullif(p->>'org', '');
  v_q    text := nullif(btrim(coalesce(p->>'q', '')), '');
  v_side text := coalesce(nullif(p->>'side', ''), 'all');           -- all | deb | cred
  v_hide boolean := coalesce((p->>'hide_own')::boolean, false);      -- скрыть свои организации, банк и бюджет
  v_lim  int := least(greatest(coalesce((p->>'limit')::int, 3000), 1), 5000);
  v_snap text;
  res    jsonb;
begin
  if not app_private.receipts_ok() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if d_at < date '2025-12-31' then raise exception using errcode = '22023', message = 'bad_date'; end if;
  if v_side not in ('all', 'deb', 'cred') then v_side := 'all'; end if;
  d_end := ((d_at + 1)::timestamp at time zone 'Europe/Kyiv');
  v_snap := 'РегистрНакопления.ВзаиморасчетыСКонтрагентами@' || to_char(d_at + 1, 'YYYY-MM-DD');
  if not exists (select 1 from public.onec_raw where meta = v_snap and kind = 'reg') then v_snap := null; end if;

  with bal as (
    select m.contract, sum(m.amt) b, max(m.at) last
      from app_private.settle_mov m
     where m.at < d_end
     group by m.contract
  ), onec as (
    select split_part(r.data->>'ДоговорКонтрагента', ':', 2) contract,
           sum(coalesce((r.data->>'СуммаВзаиморасчетов')::numeric, (r.data->>'СуммаУпр')::numeric, 0)) b
      from public.onec_raw r
     where v_snap is not null and r.meta = v_snap and r.kind = 'reg' and r.data->>'ДоговорКонтрагента' is not null
     group by 1
  ), j as (
    select coalesce(b.contract, o.contract) contract, round(coalesce(b.b, 0), 2) b, b.last, round(o.b, 2) x
      from bal b full join onec o on o.contract = b.contract
  ), r as (
    select j.*, c.name cn, c.code cc, c.org_1c o, coalesce(nullif(g.our_name, ''), g.name) org_name,
           pt.code_1c pkey, pt.code pc, pt.name pn, pt.counterparty_id cp, coalesce(k.kind, '') kind
      from j
      left join public.onec_contracts c on c.code_1c = j.contract
      left join public.onec_orgs g on g.code_1c = c.org_1c
      left join public.onec_partners pt on pt.code_1c = c.partner_1c
      left join public.counterparties k on k.id = pt.counterparty_id
     where (j.b <> 0 or coalesce(j.x, 0) <> 0)
  ), ol as (
    select jsonb_agg(jsonb_build_object('o', o, 'name', name) order by name) l
      from (select o, max(org_name) name from r where r.b <> 0 group by o) z
  ), f as (
    select * from r
     where (v_org is null or r.o = v_org)
       and (not v_hide or r.kind not in ('own', 'bank', 'budget', 'shop'))
       and (v_q is null or r.pn ilike '%' || v_q || '%' or r.pc = v_q or ltrim(r.pc, '0') = ltrim(v_q, '0')
            or r.cn ilike '%' || v_q || '%' or r.cc = v_q)
       and (v_side = 'all' or (v_side = 'deb' and r.b > 0) or (v_side = 'cred' and r.b < 0))
  )
  select jsonb_build_object(
    'at', d_at,
    'snapshot', v_snap is not null,
    'totals', jsonb_build_object(
        'deb', coalesce(sum(b) filter (where b > 0), 0), 'cred', coalesce(-sum(b) filter (where b < 0), 0),
        'contracts', count(*) filter (where b <> 0), 'partners', count(distinct pkey) filter (where b <> 0),
        'diff', count(*) filter (where v_snap is not null and b <> coalesce(x, 0)),
        'onec_deb', case when v_snap is not null then coalesce(sum(x) filter (where x > 0), 0) end,
        'onec_cred', case when v_snap is not null then coalesce(-sum(x) filter (where x < 0), 0) end),
    'orgs', (select coalesce(jsonb_agg(jsonb_build_object('o', o, 'name', name, 'deb', deb, 'cred', cred, 'n', n) order by name), '[]')
               from (select o, max(org_name) name, coalesce(sum(b) filter (where b > 0), 0) deb, coalesce(-sum(b) filter (where b < 0), 0) cred,
                            count(*) filter (where b <> 0) n
                       from f group by o) z),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('c', contract, 'cn', cn, 'cc', cc, 'o', o, 'p', pkey, 'pc', pc, 'pn', pn,
                       'cp', cp, 'k', kind, 'b', b, 'l', last, 'x', case when v_snap is not null then coalesce(x, 0) end)
                       order by abs(b) desc, pn, cn), '[]')
               from (select * from f order by abs(b) desc, pn, cn limit v_lim) y),
    'more', greatest(count(*) - v_lim, 0),
    'org_list', (select coalesce(l, '[]') from ol)
  ) into res
  from f;
  return res;
end $f$;

revoke all on function public.report_debts(jsonb) from public, anon;
grant execute on function public.report_debts(jsonb) to authenticated;
comment on function public.report_debts(jsonb) is 'Задолженность контрагентов на дату (дебиторка/кредиторка по договорам), только чтение; v130';
$mig$;
select user_id into nosec from public.app_users where status='active' and role<>'owner' and not is_admin and not is_director and not (sections && array['bank','cash','stock','payments','reports','production']) limit 1;
perform set_config('role','authenticated',true);
perform set_config('request.jwt.claims','{"sub":"DIRECTOR_USER_ID","role":"authenticated","aal":"aal2"}',true);
r := public.report_debts('{"at":"2026-01-01","q":"ПОИСК"}');
out := out || jsonb_build_object('t','director_kovba_0101','tot',r->'totals','orgs',jsonb_array_length(r->'org_list'));
r := public.report_debts('{}');
out := out || jsonb_build_object('t','director_today','tot',r->'totals','org_list',jsonb_array_length(r->'org_list'),'orgs',jsonb_array_length(r->'orgs'));
r := public.report_debts('{"at":"2025-12-31","hide_own":true}');
out := out || jsonb_build_object('t','hide_2025','tot',r->'totals');
begin r := public.report_debts('{"at":"2025-01-01"}'); exception when others then out := out || jsonb_build_object('t','bad_date','err',sqlerrm); end;
perform set_config('request.jwt.claims', json_build_object('sub',nosec,'role','authenticated','aal','aal2')::text, true);
begin r := public.report_debts('{}'); out := out || jsonb_build_object('t','nosec','LEAK',true); exception when others then out := out || jsonb_build_object('t','nosec '||coalesce(nosec::text,'none'),'err',sqlerrm); end;
perform set_config('role','anon',true);
perform set_config('request.jwt.claims','{"role":"anon"}',true);
begin r := public.report_debts('{}'); out := out || jsonb_build_object('t','anon','LEAK',true); exception when others then out := out || jsonb_build_object('t','anon','err',sqlerrm); end;
raise exception 'RESULT %', out;
end $outer$;
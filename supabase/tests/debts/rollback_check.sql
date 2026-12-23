do $outer$
declare out jsonb := '[]'; r jsonb; k text; a jsonb; u text; t0 timestamptz; own uuid;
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
  v_view text := coalesce(nullif(p->>'view', ''), case when (p->>'hide_own') = 'false' then 'onec' else 'main' end);  -- main | onec
  v_lim  int := least(greatest(coalesce((p->>'limit')::int, 3000), 1), 5000);
  v_snap text;
  v_all  boolean := app_private.co_ok(null);   -- владелец: все организации, и не связанные с нашими
  v_cos  uuid[] := app_private.my_companies();
  res    jsonb;
begin
  if not (app_private.acc_view('acc.reports') and app_private.acc_view('ref.cps')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if d_at < date '2025-12-31' then raise exception using errcode = '22023', message = 'bad_date'; end if;
  if v_side not in ('all', 'deb', 'cred') then v_side := 'all'; end if;
  if v_view not in ('main', 'onec') then v_view := 'main'; end if;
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
           pt.code_1c pkey, pt.code pc, pt.name pn, pt.counterparty_id cp, coalesce(k.kind, '') kind,
           (g.company_id is not null) our_org,
           coalesce(btrim(pt.name) ilike any (array['Відомість на виплату%', 'Ведомость на выплату%', 'Внутреннее перемещение%', 'Внутрішнє переміщення%']), false) tech
      from j
      left join public.onec_contracts c on c.code_1c = j.contract
      left join public.onec_orgs g on g.code_1c = c.org_1c
      left join public.onec_partners pt on pt.code_1c = c.partner_1c
      left join public.counterparties k on k.id = pt.counterparty_id
     where (j.b <> 0 or coalesce(j.x, 0) <> 0)
       and (v_all or g.company_id = any(v_cos))
  ), ol as (
    select jsonb_agg(jsonb_build_object('o', o, 'name', name) order by name) l
      from (select o, max(org_name) name from r where r.b <> 0 and (v_view = 'onec' or r.our_org) group by o) z
  ), f0 as (
    select * from r
     where (v_org is null or r.o = v_org)
       and (v_view = 'onec' or (r.kind not in ('own', 'bank', 'budget', 'shop') and r.our_org and not r.tech))
       and (v_q is null or r.pn ilike '%' || v_q || '%' or r.pc = v_q or ltrim(r.pc, '0') = ltrim(v_q, '0')
            or r.cn ilike '%' || v_q || '%' or r.cc = v_q)
  ), np as (  -- сумма по контрагенту (основной вид сворачивает договоры)
    select pkey, round(sum(b), 2) s from f0 group by pkey
  ), f as (
    select f0.*, np.s ps from f0 join np on np.pkey is not distinct from f0.pkey
     where v_side = 'all'
        or (v_view = 'onec' and ((v_side = 'deb' and f0.b > 0) or (v_side = 'cred' and f0.b < 0)))
        or (v_view = 'main' and ((v_side = 'deb' and np.s > 0) or (v_side = 'cred' and np.s < 0)))
  ), fp as (
    select distinct pkey, ps from f
  )
  select jsonb_build_object(
    'at', d_at,
    'view', v_view,
    'snapshot', v_snap is not null,
    'totals', jsonb_build_object(
        'deb', case when v_view = 'main' then (select coalesce(sum(ps) filter (where ps > 0), 0) from fp) else coalesce(sum(b) filter (where b > 0), 0) end,
        'cred', case when v_view = 'main' then (select coalesce(-sum(ps) filter (where ps < 0), 0) from fp) else coalesce(-sum(b) filter (where b < 0), 0) end,
        'deb_contracts', coalesce(sum(b) filter (where b > 0), 0), 'cred_contracts', coalesce(-sum(b) filter (where b < 0), 0),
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
comment on function public.report_debts(jsonb) is 'Задолженность контрагентов на дату (дебиторка/кредиторка по договорам), только чтение; v134';
$mig$;
select user_id into own from public.app_users where role='owner' and status='active' limit 1;
perform set_config('role','authenticated',true);
for u, k, a in select * from (values ('dir','main','{}'::jsonb),('dir','onec','{"view":"onec"}'),('dir','onec_2025','{"at":"2025-12-31","view":"onec"}'),('own','onec','{"view":"onec"}'),('own','onec_2025','{"at":"2025-12-31","view":"onec"}'),('own','main','{}')) v loop
  perform set_config('request.jwt.claims', json_build_object('sub', case when u='dir' then 'DIRECTOR_USER_ID' else own::text end,'role','authenticated','aal','aal2')::text, true);
  t0 := clock_timestamp(); r := public.report_debts(a);
  out := out || jsonb_build_object('u',u,'k',k,'ms',round(extract(epoch from clock_timestamp()-t0)*1000),'tot',r->'totals','orgs',jsonb_array_length(r->'org_list'));
end loop;
perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
begin r := public.report_debts('{}'); out := out || jsonb_build_object('u','nobody','LEAK',true); exception when others then out := out || jsonb_build_object('u','nobody','err',sqlerrm); end;
perform set_config('role','anon',true);
begin r := public.report_debts('{}'); out := out || jsonb_build_object('u','anon','LEAK',true); exception when others then out := out || jsonb_build_object('u','anon','err',sqlerrm); end;
raise exception 'RESULT %', out;
end $outer$;
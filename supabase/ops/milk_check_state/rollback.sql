-- Откат 20261223_milk_check_state.sql: вернуть функции как в рабочей базе 23.12 и убрать состояние.
create or replace function app_private.milk_check_refresh() returns integer
language plpgsql security definer set search_path to 'public', 'app_private' as $function$
declare arch date; n int;
begin
  select max(day) into arch from app_private.milk_source where tab=0;
  create temp table _mc on commit drop as
  with c as (
    select split_part(r.data->>'Контрагент',':',2) as p, (r.data->>'Дата')::date as d,
      string_agg(distinct r.data->>'Номер', ', ') as docs,
      min(split_part(r.data->>'ДоговорКонтрагента',':',2)) as contract,
      round(sum((l->>'НатКГ')::numeric),3) as kg, round(sum((l->>'СуммаМолоко')::numeric),2) as sm
    from public.onec_raw r, jsonb_array_elements(r.data->'ТЧ.Молоко') l
    where r.meta='Документ.ПоступлениеТоваровУслуг' and not r.removed
      and coalesce((r.data->>'Проведен')::boolean,false) and not coalesce((r.data->>'ПометкаУдаления')::boolean,false)
      and (r.data->>'Дата')::date >= '2026-01-01'
    group by 1,2),
  ta as (
    select coalesce(m.partner_1c, 'nm:'||btrim(s.cells->>2)) as p, s.day as d,
      round(sum(nullif(s.cells->>5,'')::numeric),3) as kg, round(sum(nullif(s.cells->>15,'')::numeric),2) as sm, 'таблица' as src,
      min(btrim(s.cells->>2)) as nm
    from app_private.milk_source s left join app_private.milk_name_map m on m.name=btrim(s.cells->>2)
    where s.tab=0 and s.day>='2026-01-01' and coalesce(btrim(s.cells->>2),'')<>''
    group by 1,2),
  ts as (
    select coalesce(md.partner_1c, m.partner_1c, 'nm:'||btrim(e.cells->>2)) as p, e.day as d,
      round(sum((e.cells->>5)::numeric),3) as kg, round(sum((e.cells->>15)::numeric),2) as sm, 'сайт' as src,
      min(coalesce(md.partner_name, btrim(e.cells->>2))) as nm
    from app_private.milk_entry e
      left join app_private.milk_doc md on md.id=e.doc_id
      left join app_private.milk_name_map m on m.name=btrim(e.cells->>2)
    where e.tab=0 and e.void_at is null and e.day>='2026-01-01'
    group by 1,2),
  t as (
    select p, d, sum(kg) kg, sum(sm) sm, string_agg(distinct src, '+') src, min(nm) nm
    from (select * from ta union all select * from ts) u group by 1,2),
  j as (
    select coalesce(c.p,t.p) p, coalesce(c.d,t.d) d, c.docs, c.contract, c.kg c_kg, c.sm c_sum, t.kg t_kg, t.sm t_sum, coalesce(t.src,'') src, t.nm
    from c full join t on t.p=c.p and t.d=c.d)
  select j.*,
    case
      when j.c_kg is null then 'нет в один-эс'
      when j.t_kg is null then case when j.d>arch then 'нет на сайте' else 'нет в таблице' end
      when abs(j.c_kg-j.t_kg)>0.5 then 'вес'
      when abs(j.c_sum-j.t_sum)>1 then 'цена'
    end kind
  from j;

  delete from _mc where kind is null or (kind='нет в один-эс' and d > current_date-2);

  insert into app_private.milk_check as k(key,partner_1c,partner_name,day,docs,contract_1c,c_kg,c_sum,t_kg,t_sum,t_src,kind,sig)
  select x.p||'|'||x.d, case when x.p like 'nm:%' then null else x.p end,
    coalesce(op.name, x.nm, substr(x.p,4)), x.d, coalesce(x.docs,''),
    coalesce(x.contract, op.main_contract_1c), x.c_kg, x.c_sum, x.t_kg, x.t_sum, x.src, x.kind,
    md5(concat_ws('|',x.kind,x.c_kg,x.c_sum,x.t_kg,x.t_sum))
  from _mc x left join public.onec_partners op on op.code_1c=x.p
  on conflict (key) do update set
    partner_name=excluded.partner_name, docs=excluded.docs, contract_1c=excluded.contract_1c,
    c_kg=excluded.c_kg, c_sum=excluded.c_sum, t_kg=excluded.t_kg, t_sum=excluded.t_sum, t_src=excluded.t_src,
    kind=excluded.kind, sig=excluded.sig, updated_at=now(),
    status=case when k.sig<>excluded.sig or k.status='gone' then 'open' else k.status end,
    verdict=case when k.sig<>excluded.sig or k.status='gone' then null else k.verdict end,
    resolved_by=case when k.sig<>excluded.sig or k.status='gone' then null else k.resolved_by end,
    resolved_at=case when k.sig<>excluded.sig or k.status='gone' then null else k.resolved_at end
  where k.sig<>excluded.sig or k.status='gone' or k.docs<>excluded.docs;

  update app_private.milk_check k set status='gone', updated_at=now()
  where k.status<>'gone' and not exists (select 1 from _mc x where x.p||'|'||x.d=k.key);

  select count(*) into n from app_private.milk_check where status='open';
  return n;
end $function$;

create or replace function app_private.milk_check_fn(p jsonb) returns jsonb
language plpgsql security definer set search_path to 'public', 'app_private' as $function$
declare uid uuid := auth.uid(); a text := coalesce(p->>'action','list'); r app_private.milk_check; resp uuid;
begin
  if uid is null or not app_private.has_section('production') then raise exception 'forbidden'; end if;
  if a='count' then
    return jsonb_build_object('open',(select count(*) from app_private.milk_check where status='open'),
      'mine',(select count(*) from app_private.milk_check k left join app_private.recon_eff e on e.contract=k.contract_1c
              where k.status='open' and e.resp=uid));
  elsif a='list' then
    return jsonb_build_object('rows', coalesce((select jsonb_agg(jsonb_build_object(
        'key',k.key,'day',k.day,'partner',k.partner_name,'docs',k.docs,'c_kg',k.c_kg,'c_sum',k.c_sum,
        't_kg',k.t_kg,'t_sum',k.t_sum,'src',k.t_src,'kind',k.kind,'status',k.status,'verdict',k.verdict,'note',k.note,
        'resolved_at',k.resolved_at,'mine',coalesce(e.resp=uid,false),
        'resp',case when app_private.is_owner() then (select u.full_name from public.app_users u where u.user_id=e.resp) end,
        'can',(app_private.milk_can_edit() and (e.resp is null or e.resp=uid or app_private.is_owner())))
        order by (k.status='open') desc, k.day desc, k.partner_name)
      from app_private.milk_check k left join app_private.recon_eff e on e.contract=k.contract_1c
      where k.status<>'gone' and (coalesce((p->>'all')::boolean,false) or k.status='open')), '[]'::jsonb),
      'checked_at',(select max(updated_at) from app_private.milk_check));
  elsif a='resolve' then
    if not app_private.milk_can_edit() then raise exception 'forbidden'; end if;
    select * into r from app_private.milk_check where key=p->>'key' and status='open' for update;
    if not found then raise exception 'not_found'; end if;
    select e.resp into resp from app_private.recon_eff e where e.contract=r.contract_1c;
    if resp is not null and resp<>uid and not app_private.is_owner() then raise exception 'not_responsible'; end if;
    if coalesce(p->>'verdict','') not in ('Верно в один-эс','Верно в таблице','Исправлено') then raise exception 'bad_verdict'; end if;
    if length(btrim(coalesce(p->>'note','')))<3 then raise exception 'note_required'; end if;
    update app_private.milk_check set status='ok', verdict=p->>'verdict', note=btrim(p->>'note'),
      resolved_by=uid, resolved_at=now() where key=r.key;
    return jsonb_build_object('ok',true);
  end if;
  raise exception 'unknown_action';
end $function$;
drop function if exists app_private.milk_check_health();
drop table if exists app_private.milk_check_state;

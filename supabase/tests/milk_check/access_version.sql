-- milk_check_fn из 20261223_access_areas.sql (claude/access-areas bf95b30), строки 1524–1561, без изменений.
CREATE OR REPLACE FUNCTION app_private.milk_check_fn(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private'
AS $function$
declare uid uuid := auth.uid(); a text := coalesce(p->>'action','list'); r app_private.milk_check; resp uuid;
begin
  if uid is null or not app_private.acc_view('milk.check') then raise exception 'forbidden'; end if;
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

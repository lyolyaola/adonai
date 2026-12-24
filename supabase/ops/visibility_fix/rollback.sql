-- Откат 20261224_visibility_fix.sql: сначала сайт назад, потом этот файл. Данные не затрагиваются.
do $do$
declare d text;
begin
  -- ключи маски убираем, только если их не ставил и другой выпуск (milk_docs_journal)
  if to_regprocedure('app_private.milk_docs_fn(jsonb)') is null then
    d := pg_get_functiondef('app_private.out_mask_keys(text)'::regprocedure);
    execute replace(d, '''bank_error'',''void_note'',''void'']', '''bank_error'']');
  end if;
end $do$;
CREATE OR REPLACE FUNCTION app_private.milk_doc_fn(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=auth.uid(); act text:=p->>'action'; q text:=btrim(coalesce(p->>'q','')); d app_private.milk_doc; pr record; ct record;
  l jsonb; tar text; f jsonb; rid bigint; n int:=0; tot numeric:=0; a date; b date; tok uuid:=(p->>'token')::uuid; at timestamptz;
begin
  if uid is null or not app_private.acc_view('milk.docs') then raise exception 'not_allowed' using errcode='42501'; end if;
  if act='partners' then
    return coalesce((select jsonb_agg(x) from (
      select o.code_1c, o.code, o.name,
        (select coalesce(jsonb_agg(jsonb_build_object('id',c.code_1c,'name',c.name,'kind',c.kind) order by c.kind<>'С поставщиком', c.name),'[]') from public.onec_contracts c where c.partner_1c=o.code_1c and not c.deleted) contracts,
        o.main_contract_1c main
      from public.onec_partners o
      where not o.deleted and (q='' or o.name ilike '%'||q||'%' or o.code like '%'||q||'%')
      order by (exists(select from app_private.milk_doc m where m.partner_1c=o.code_1c)) desc,
               (o.parent_1c in ('5aef12e8-698b-11e7-728a-fcaa14c6f79a','9741269e-1a54-11e8-4d93-fcaa14c6f79a')) desc, o.name
      limit 12) x),'[]');
  end if;
  if act='last' then
    return (select to_jsonb(m)-'author'-'token' || jsonb_build_object('price',(select (e.fields->>'price')::numeric from app_private.milk_entry e where e.doc_id=m.id order by e.id desc limit 1))
      from app_private.milk_doc m where m.partner_1c=p->>'partner' and m.void_at is null order by m.at desc limit 1);
  end if;
  if act='list' then
    a:=coalesce((p->>'a')::date,(now() at time zone 'Europe/Kyiv')::date - 10); b:=coalesce((p->>'b')::date,(now() at time zone 'Europe/Kyiv')::date);
    return coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'no',m.no,'at',m.at,'partner',m.partner_name,'contract',m.contract_name,'tariff',m.tariff,'total',m.total,'void',m.void_note,
        'kg',(select sum((e.fields->>'kg')::numeric) from app_private.milk_entry e where e.doc_id=m.id)) order by m.at desc)
      from app_private.milk_doc m where m.day between a and b and (q='' or m.partner_name ilike '%'||q||'%' or m.no ilike '%'||q||'%')),'[]');
  end if;
  if act='get' then
    select * into d from app_private.milk_doc where id=(p->>'id')::bigint; if not found then raise exception 'not_found'; end if;
    return to_jsonb(d)-'token'||jsonb_build_object('lines',(select coalesce(jsonb_agg(jsonb_build_object('kg',e.cells->5,'fat',e.cells->6,'protein',e.cells->7,'basis',e.cells->13,'price',e.cells->14,'sum',e.cells->15) order by e.id),'[]') from app_private.milk_entry e where e.doc_id=d.id),
      'author_name',(select coalesce(u.full_name,u.email) from public.app_users u where u.user_id=d.author));
  end if;
  if act='void' then
    if not app_private.milk_can_edit() then raise exception 'read_only' using errcode='42501'; end if;
    if coalesce(length(btrim(p->>'reason')),0) not between 1 and 500 then raise exception 'milk_invalid'; end if;
    update app_private.milk_doc set void_at=now(),void_by=uid,void_note=btrim(p->>'reason') where id=(p->>'id')::bigint and void_at is null and (author=uid or app_private.is_owner()) returning id into rid;
    if not found then raise exception 'not_found'; end if;
    update app_private.milk_entry set void_at=now(),void_by=uid,void_note=btrim(p->>'reason') where doc_id=rid and void_at is null;
    return to_jsonb(rid);
  end if;
  if act='save' then
    if not app_private.milk_can_edit() then raise exception 'read_only' using errcode='42501'; end if;
    if tok is null then raise exception 'milk_invalid'; end if;
    select id into rid from app_private.milk_doc where token=tok; if found then return (select jsonb_build_object('id',id,'no',no) from app_private.milk_doc where id=rid); end if;
    at:=(p->>'at')::timestamptz;
    if at is null or at>now()+interval '10 minutes' or at<'2023-01-01' then raise exception 'milk_invalid'; end if;
    select * into pr from public.onec_partners where code_1c=p->>'partner' and not deleted; if not found then raise exception 'milk_partner'; end if;
    select * into ct from public.onec_contracts where code_1c=p->>'contract' and partner_1c=pr.code_1c and not deleted;
    tar:=case p->>'tariff' when 'ЗаБасис' then 'По жиру' when 'ЗаНатуру' then 'За натуру' when 'ЗаЖирБелок' then 'По ж\б' end;
    if tar is null or coalesce(p->>'grade','') not in ('Населення','I сорт','II сорт','Вищий сорт','Екстра') or coalesce(p->>'form','') not in ('Первая','Вторая')
       or jsonb_typeof(p->'lines')<>'array' or jsonb_array_length(p->'lines') not between 1 and 30 or length(coalesce(p->>'comment',''))>500 then raise exception 'milk_invalid'; end if;
    perform pg_advisory_xact_lock(hashtextextended('milk_doc_no',0));
    insert into app_private.milk_doc(no,at,day,partner_1c,partner_name,contract_1c,contract_name,warehouse,tariff,grade,form,comment,author,token)
    values('ПМ-'||lpad(((select count(*) from app_private.milk_doc)+1)::text,6,'0'),at,(at at time zone 'Europe/Kyiv')::date,pr.code_1c,pr.name,ct.code_1c,coalesce(ct.name,''),
      left(coalesce(nullif(btrim(p->>'warehouse'),''),'Білики'),100),p->>'tariff',p->>'grade',p->>'form',btrim(coalesce(p->>'comment','')),uid,tok) returning * into d;
    for l in select * from jsonb_array_elements(p->'lines') loop
      f:=jsonb_build_object('who',pr.name,'grade',d.grade,'form',d.form,'kg',l->>'kg','fat',l->>'fat','protein',l->>'protein','price',l->>'price','tariff',tar,'note',d.comment);
      insert into app_private.milk_entry(tab,day,author,fields,cells,doc,token,doc_id)
      values(0,d.day,uid,f,app_private.milk_calc(0,f),d.no||case when n>0 then '/'||(n+1) else '' end,gen_random_uuid(),d.id);
      n:=n+1;
    end loop;
    update app_private.milk_doc set total=(select round(sum((cells->>15)::numeric),2) from app_private.milk_entry where doc_id=d.id) where id=d.id returning total into tot;
    return jsonb_build_object('id',d.id,'no',d.no,'total',tot);
  end if;
  raise exception 'unknown_action';
end $function$
;

CREATE OR REPLACE FUNCTION app_private.milk_register(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=auth.uid();act text:=p->>'action'; t int:=(p->>'tab')::int; d date:=(p->>'day')::date; j jsonb; rid bigint; payload jsonb:=p->'fields'; ref text:=btrim(p->>'doc'); tok uuid:=(p->>'token')::uuid; a date; b date; offs int:=greatest(coalesce((p->>'offset')::int,0),0);
begin
 if uid is null or not app_private.acc_view('milk.docs') then raise exception 'not_allowed' using errcode='42501';end if;
 if act='init' then
 return jsonb_build_object('last',(select max(day) from app_private.milk_source where tab=0),'tabs',(select jsonb_agg(jsonb_build_object('name',title,'id',tab,'n',expected,'gid',source_gid,'ready',verified,'headers',(select jsonb_agg(cells order by rn) from app_private.milk_source s where s.tab=m.tab and rn<=case m.tab when 3 then 2 when 4 then 2 when 6 then 3 else 1 end)) order by tab) from app_private.milk_sheet m),
 'names',(select jsonb_object_agg(x.tab,x.names) from (select tab,jsonb_agg(distinct cells->>(case tab when 1 then 3 when 3 then 9 else 2 end)) names from app_private.milk_source where day is not null and tab<4 group by tab)x));
 end if;
 if act='save' then
 if not app_private.milk_can_edit() then raise exception 'read_only' using errcode='42501';end if;
 if t is null or t not between 0 and 5 or d is null or d> (now() at time zone 'Europe/Kyiv')::date or d<date '2023-01-01' or tok is null or coalesce(ref,'')='' or length(ref)>100 or length(payload::text)>5000 or jsonb_typeof(payload)<>'object' then raise exception 'milk_invalid';end if;
 perform pg_advisory_xact_lock(hashtextextended('milk.'||t||'.'||d,0));
 select id into rid from app_private.milk_entry where token=tok and author=uid and fields=payload and day=d and tab=t and doc=ref;
 if found then return to_jsonb(rid);end if;
 j:=app_private.milk_calc(t,payload);
 if exists(select from app_private.milk_entry where day=d and tab=t and void_at is null and (t>=4 or (lower(doc)=lower(ref) and lower(fields->>'who')=lower(payload->>'who'))))
 or (t>=4 and exists(select from app_private.milk_source where day=d and tab=t and cells->>2 is not null and not (fx?'2'))) then raise exception 'milk_duplicate';end if;
 if coalesce(p->>'confirm','')<>'yes' and (exists(select from app_private.milk_source where day=d and tab=t and (t>=4 or (lower(cells->>(case t when 1 then 3 when 3 then 9 else 2 end))=lower(j->>(case t when 1 then 3 when 3 then 9 else 2 end)) and cells->(case t when 2 then 6 when 3 then 8 else 5 end)=j->(case t when 2 then 6 when 3 then 8 else 5 end)))) or exists(select from app_private.milk_entry where tab=t and day=d and void_at is null and cells=j)) then raise exception 'milk_similar';end if;
 insert into app_private.milk_entry(tab,day,author,fields,cells,doc,token) values(t,d,uid,payload,j,ref,tok) returning id into rid;
 return to_jsonb(rid);
 end if;
 if act='void' then
 if not app_private.milk_can_edit() then raise exception 'read_only' using errcode='42501';end if;
 if coalesce(length(btrim(p->>'reason')),0) not between 1 and 500 then raise exception 'milk_invalid';end if;
 update app_private.milk_entry set void_at=now(),void_by=uid,void_note=btrim(p->>'reason') where id=(p->>'id')::bigint and (author=uid or app_private.is_owner()) and void_at is null returning id into rid;
 if not found then raise exception 'not_found';end if;return to_jsonb(rid);end if;
 if act='page' and t between 0 and 9 then
 a:=(p->>'a')::date;b:=(p->>'b')::date;
 return (with z as (
 select rn as id,day,false as fresh from app_private.milk_source s where tab=t and (a is null or day>=a) and (b is null or day<=b)
 and (coalesce(p->>'flags','')<>'yes' or exists(select from app_private.milk_flags fl where fl.tab=t and fl.rn=s.rn))
 and (coalesce(p->>'q','')='' or strpos(lower(cells::text),lower(p->>'q'))>0)
 union all select id,day,true from app_private.milk_entry where tab=t and (a is null or day>=a) and (b is null or day<=b) and coalesce(p->>'flags','')<>'yes' and (coalesce(p->>'q','')='' or strpos(lower(doc||' '||cells::text),lower(p->>'q'))>0)
 ),pg as (select * from z order by day desc nulls last,fresh desc,id desc limit 50 offset offs)
 select jsonb_build_object('total',(select count(*) from z),'rows',coalesce(jsonb_agg(jsonb_build_object('id',pg.id,'day',pg.day,'fresh',pg.fresh,'doc',e.doc,'void',e.void_note,'note',e.fields->>'note','cells',coalesce(e.cells,s.cells),
 'fx',(select jsonb_object_agg(x.key,m.formulas->(x.value::int)) from jsonb_each_text(s.fx)x),
 'flags',(select jsonb_agg(jsonb_build_array(col,reason,calc)) from app_private.milk_flags fl where fl.tab=t and fl.rn=s.rn)) order by pg.day desc nulls last,pg.fresh desc,pg.id desc),'[]'::jsonb))
 from pg join app_private.milk_sheet m on m.tab=t left join app_private.milk_source s on not pg.fresh and s.rn=pg.id and s.tab=t left join app_private.milk_entry e on pg.fresh and e.id=pg.id);
 end if;
 if act='day' and d is not null then
 return (select coalesce(jsonb_agg(jsonb_build_object('tab',tab,'cells',cells,'day',day,'derived',derived,'fresh',fresh,'nflags',nflags)),'[]'::jsonb) from (
 select tab,cells,day,fx?'2' derived,false fresh,(select count(*) from app_private.milk_flags fl where fl.tab=s.tab and fl.rn=s.rn) nflags from app_private.milk_source s where (day=d and tab<=5) or(day=d+1 and tab in(4,5))
 union all select tab,cells,day,false,true,0 from app_private.milk_entry where void_at is null and (day=d or(day=d+1 and tab in(4,5))))v);
 end if;
 raise exception 'unknown_action';end $function$
;

CREATE OR REPLACE FUNCTION app_private.fleet_pack_map()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_object_agg(g, jsonb_build_object('k', k, 'name', name)) filter (where k is not null), '{}') from (
    select split_part(x.data->>'Владелец', ':', 2) g,
           case when min(nullif(x.data->>'Коэффициент', '')::numeric) = max(nullif(x.data->>'Коэффициент', '')::numeric)
                then min(nullif(x.data->>'Коэффициент', '')::numeric) end k,
           min(x.data->>'Наименование') name
      from public.onec_raw x
     where x.meta = 'Справочник.ЕдиницыИзмерения' and not x.removed
       and x.data->>'Владелец' like 'Справочник.Номенклатура:%'
       and nullif(x.data->>'Коэффициент', '')::numeric > 1
       and btrim(x.data->>'Наименование') !~* '^(кг|г|гр|л|литр|літр|мл|шт|т)\.?$'
     group by 1) z
$function$
;

CREATE OR REPLACE FUNCTION app_private.fleet_load_rows(p_data jsonb, p_pack jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
      'g', split_part(t->>'Номенклатура', ':', 2),
      'code', n.data->>'Код',
      'name', coalesce(n.data->>'Наименование', '?'),
      'qty', (t->>'Количество')::numeric,
      'unit', u.data->>'Наименование',
      'pl_unit', coalesce(case when coalesce((t->>'КоличествоМест')::numeric, 0) > 0 then ur.data->>'Наименование' end, un.data->>'Наименование', pk.name),
      'places', case
          when coalesce((t->>'КоличествоМест')::numeric, 0) > 0 then (t->>'КоличествоМест')::numeric
          when nullif(un.data->>'Коэффициент', '')::numeric > 0 and coalesce(nullif(u.data->>'Коэффициент', '')::numeric, 0) > 0
            then round((t->>'Количество')::numeric * (u.data->>'Коэффициент')::numeric / (un.data->>'Коэффициент')::numeric, 3)
          when pk.k > 0 and coalesce(nullif(u.data->>'Коэффициент', '')::numeric, 0) > 0
            then round((t->>'Количество')::numeric * (u.data->>'Коэффициент')::numeric / pk.k, 3)
        end,
      'pl_k', case when coalesce((t->>'КоличествоМест')::numeric, 0) > 0 then null
                   else coalesce(nullif(un.data->>'Коэффициент', '')::numeric, pk.k) end,
      'pl_src', case when coalesce((t->>'КоличествоМест')::numeric, 0) > 0 then 'row'
                     when nullif(un.data->>'Коэффициент', '')::numeric > 0 then 'coef'
                     when pk.k > 0 then 'pack' end,
      'w_src', case
          when nullif(u.data->>'Вес', '')::numeric > 0 then 'unit'
          when (n.data->>'Весовой') = 'true' and coalesce(nullif(u.data->>'Коэффициент', '')::numeric, 0) > 0 then 'kg'
        end,
      'weight', case
          when nullif(u.data->>'Вес', '')::numeric > 0 then round((t->>'Количество')::numeric * (u.data->>'Вес')::numeric, 3)
          when (n.data->>'Весовой') = 'true' and coalesce(nullif(u.data->>'Коэффициент', '')::numeric, 0) > 0
            then round((t->>'Количество')::numeric * (u.data->>'Коэффициент')::numeric, 3)
        end,
      'sum', case when t ? 'Сумма' then round((t->>'Сумма')::numeric
               + case when coalesce(p_data->>'СуммаВключаетНДС', 'true') = 'false' then coalesce((t->>'СуммаНДС')::numeric, 0) else 0 end, 2) end
    ) order by (t->>'НомерСтроки')::int), '[]')
  from jsonb_array_elements(coalesce(p_data->'ТЧ.Товары', '[]')) t
  left join public.onec_raw n on n.meta = 'Справочник.Номенклатура' and n.id = split_part(t->>'Номенклатура', ':', 2)
  left join public.onec_raw u on u.meta = 'Справочник.ЕдиницыИзмерения' and u.id = split_part(app_private.onec_ref(t->>'ЕдиницаИзмерения'), ':', 2)
  left join public.onec_raw ur on ur.meta = 'Справочник.ЕдиницыИзмерения' and ur.id = split_part(app_private.onec_ref(t->>'ЕдиницаИзмеренияМест'), ':', 2)
  left join public.onec_raw un on un.meta = 'Справочник.ЕдиницыИзмерения' and un.id = split_part(app_private.onec_ref(n.data->>'ЕдиницаИзмеренияМест'), ':', 2)
  left join lateral (
    select (p_pack->n.id->>'k')::numeric k, p_pack->n.id->>'name' name
     where un.id is null and coalesce((t->>'КоличествоМест')::numeric, 0) = 0
  ) pk on true
$function$
;

CREATE OR REPLACE FUNCTION app_private.fleet_load_sheet__raw(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rid bigint := (p->>'route_id')::bigint;
  dy date := coalesce(nullif(p->>'day', '')::date, (now() at time zone 'Europe/Kyiv')::date);
  d0 timestamptz := dy::timestamp at time zone 'Europe/Kyiv';
  r public.fleet_routes;
  me bigint := app_private.fleet_me();
  drv boolean;
  last_sale timestamptz; last_recv timestamptz;
  docs jsonb;
  pack jsonb := app_private.fleet_pack_map();
begin
  select * into r from public.fleet_routes where id = rid;
  if r.id is null then raise exception using message = 'not_found'; end if;
  if app_private.fleet_viewer() and app_private.acc_view('fleet') then
    drv := false;
  elsif me is not null and exists (select 1 from public.fleet_shifts s where s.driver_id = me and s.route_id = rid and s.day = dy) then
    drv := true;
  else
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  select max(doc_at), max(at) into last_sale, last_recv from public.onec_raw where meta = 'Документ.РеализацияТоваровУслуг' and kind = 'doc' and doc_at > now() - interval '30 days';

  with d as (
    select o.meta, o.id, o.doc_at, o.data,
           case o.meta when 'Документ.РеализацияТоваровУслуг' then 'sale' when 'Документ.ПеремещениеТоваров' then 'move' else 'ret' end kind,
           case when drv then 'row' else app_private.onec_raw_access(o.meta, o.data) end acc
      from public.onec_raw o
     where o.meta in ('Документ.РеализацияТоваровУслуг', 'Документ.ПеремещениеТоваров', 'Документ.ВозвратТоваровОтПокупателя')
       and o.kind = 'doc' and o.doc_at >= d0 and o.doc_at < d0 + interval '1 day' and not o.removed
       and coalesce(o.data->>'ПометкаУдаления', 'false') <> 'true'
       and split_part(coalesce(app_private.onec_ref(o.data->>'PRO1C_Регион'), app_private.onec_ref(o.data->>'Регион')), ':', 2) = r.code_1c
  )
  select coalesce(jsonb_agg(x order by x->>'kind' desc, x->>'at'), '[]') into docs from (
    select jsonb_build_object(
      'ref', d.meta || ':' || d.id, 'kind', d.kind, 'no', d.data->>'Номер', 'at', d.doc_at,
      'posted', coalesce(d.data->>'Проведен', 'true') = 'true',
      'org', app_private.onec_name(d.data->>'Организация'),
      'org_1c', split_part(d.data->>'Организация', ':', 2),
      'cp', case when d.kind = 'move' then app_private.onec_name(d.data->>'СкладПолучатель') else app_private.onec_name(d.data->>'Контрагент') end,
      'contract', app_private.onec_name(app_private.onec_ref(d.data->>'ДоговорКонтрагента')),
      'addr', nullif(btrim(concat_ws(' ', d.data->>'АдресДоставки', d.data->>'ДополнениеКАдресуДоставки')), ''),
      'wh', app_private.onec_name(app_private.onec_ref(coalesce(d.data->>'Склад', d.data->>'СкладОтправитель', d.data->'ТЧ.Товары'->0->>'Склад'))),
      'dept', app_private.onec_name(app_private.onec_ref(d.data->>'Подразделение')),
      'who', app_private.onec_name(app_private.onec_ref(d.data->>'Ответственный')),
      'sum_mode', case when d.kind = 'move' then 'none' when d.acc = 'full' then 'ok' else 'hidden' end,
      'sum_doc', case when d.kind <> 'move' and d.acc = 'full' then (d.data->>'СуммаДокумента')::numeric end,
      'rows', case when d.acc = 'full' then app_private.fleet_load_rows(d.data, pack)
                   else (select coalesce(jsonb_agg(e - 'sum'), '[]') from jsonb_array_elements(app_private.fleet_load_rows(d.data, pack)) e) end
    ) x
    from d where d.acc <> 'none'
  ) q;

  return jsonb_build_object(
    'route', jsonb_build_object('id', r.id, 'name', r.name, 'code', r.code),
    'day', dy, 'driver_view', drv, 'docs', docs,
    'hidden_docs', (select count(*) from public.onec_raw o
        where not drv and o.meta in ('Документ.РеализацияТоваровУслуг', 'Документ.ПеремещениеТоваров', 'Документ.ВозвратТоваровОтПокупателя')
          and o.kind = 'doc' and o.doc_at >= d0 and o.doc_at < d0 + interval '1 day' and not o.removed
          and split_part(coalesce(app_private.onec_ref(o.data->>'PRO1C_Регион'), app_private.onec_ref(o.data->>'Регион')), ':', 2) = r.code_1c
          and app_private.onec_raw_access(o.meta, o.data) = 'none'),
    'last_sale', last_sale, 'last_recv', last_recv,
    'fresh', last_sale >= d0);
end $function$
;

do $do$
declare d text;
begin
  d := pg_get_functiondef('app_private.fleet_shift_start__raw(jsonb)'::regprocedure);
  execute replace(d, 'case when count(*) = count(app_private.onec_num(o.data->>''СуммаДокумента'')) then sum(app_private.onec_num(o.data->>''СуммаДокумента'')) end', 'sum((o.data->>''СуммаДокумента'')::numeric)');
  d := pg_get_functiondef('app_private.fleet_shift_docs_sync(bigint,boolean,boolean)'::regprocedure);
  execute replace(replace(d, 'app_private.onec_num(f.data->>''СуммаДокумента'')', '(f.data->>''СуммаДокумента'')::numeric'), 'case when count(*) = count(x.sum_doc) then sum(x.sum_doc) end', 'sum(x.sum_doc)');
end $do$;
CREATE OR REPLACE FUNCTION app_private.cash_who(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v text := btrim(coalesce(p->>'q', '')); v_only text := nullif(p->>'only', ''); v_like text;
begin
  if not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  v_like := '%' || replace(replace(v, '%', ''), '_', '') || '%';
  return coalesce((select json_agg(z) from (
    (select 'cp' t, c.id::text id, c.name, c.code sub from public.counterparties c
      where c.kind <> 'bank' and (v = '' or c.name ilike v_like or c.code like v_like or exists (select 1 from unnest(c.names) n where n ilike v_like))
        and (v_only is null or v_only = 'cp')
        and (v_only <> 'head' or v_only is null or true)
      order by (c.name ilike v || '%') desc, c.last_op desc nulls last limit 15)
    union all
    (select 'cp' t, c.id::text, c.name, c.code from public.counterparties c
      where v_only = 'head' and c.kind <> 'bank' and (v = '' or c.name ilike v_like or c.code like v_like)
        and (exists (select 1 from public.counterparties ch where ch.parent_id = c.id) or v <> '')
      order by (c.name ilike v || '%') desc, c.last_op desc nulls last limit 15)
    union all
    (select 'user', u.user_id::text, u.full_name, null from public.app_users u
      where v_only is null and u.status = 'approved' and coalesce(u.full_name, '') <> '' and (v = '' or u.full_name ilike v_like)
      order by u.full_name limit 10)
    union all
    (select 'point', pt.id::text, pt.name, pt.city from public.cash_points pt
      where v_only is null and pt.active and (v = '' or pt.name ilike v_like or pt.city ilike v_like or pt.terminal like v_like)
      order by pt.city, pt.name limit case when v = '' then 60 else 15 end)
    union all
    (select 'name', null, n.counterparty_name, null from (select distinct o.counterparty_name from public.cash_ops o
       where o.counterparty_id is null and coalesce(o.counterparty_name, '') <> '') n
      where v_only is null and (v = '' or n.counterparty_name ilike v_like) order by 3 limit 10)
  ) z), '[]'::json);
end $function$;

drop function if exists app_private.onec_num(text);
notify pgrst, 'reload schema';

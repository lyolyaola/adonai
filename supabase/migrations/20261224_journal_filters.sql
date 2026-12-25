-- JOURNALS-FILTER-001 (24.12.2026). Отбор и сортировка, как в один-эс: несколько условий сразу, порядок по нескольким полям, история отборов.
-- Общая часть (jr_*) не знает про кассу: журнал описывает свои поля, а условия и порядок считает сервер по всему доступному
-- человеку набору, до ограничения в 500 строк. Первый журнал — касса (и кассовая книга), остальные подключаются так же.
-- Отбор только сужает то, что человек и так видит. По скрытым данным (комментарии, полные номера счетов) отбирать нельзя,
-- в том числе через строку поиска: раньше поиск находил ордер по назначению платежа, которое человеку закрыто.
-- История отборов у каждого своя, лежит на сервере, а не в браузере; если права изменились, старые отборы не показываются.
-- Откат: supabase/ops/journal_filters/rollback.sql

/* ---------- общая часть ---------- */
-- spec: поле -> вид (id | text | num | date). Неизвестное поле или сравнение — ошибка, а не молча «без отбора».
create or replace function app_private.jr_conds(p jsonb, spec jsonb) returns jsonb language plpgsql immutable set search_path to '' as $f$
declare c jsonb; k text; op text; ty text; v jsonb; a text; b text; r jsonb := '[]';
begin
  if p is null or jsonb_typeof(p) = 'null' then return null; end if;
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 30 then raise exception using errcode = '22023', message = 'bad_filter'; end if;
  for c in select e from jsonb_array_elements(p) e loop
    k := c->>'f'; op := c->>'op'; ty := spec->>coalesce(k, '');
    if ty is null or op is null then raise exception using errcode = '22023', message = 'bad_filter'; end if;
    if op in ('empty', 'filled') then r := r || jsonb_build_object('f', k, 'op', op); continue; end if;
    if op in ('in', 'nin') and ty in ('id', 'text') then
      if jsonb_typeof(c->'v') is distinct from 'array' or jsonb_array_length(c->'v') not between 1 and 200 then raise exception using errcode = '22023', message = 'bad_filter'; end if;
      select jsonb_agg(to_jsonb(left(x, 4000))) into v from jsonb_array_elements_text(c->'v') x where x is not null;
      if v is null then raise exception using errcode = '22023', message = 'bad_filter'; end if;
      r := r || jsonb_build_object('f', k, 'op', op, 'v', v);
    elsif op in ('has', 'nhas') and (ty = 'text' or spec ? (k || '_t')) then
      a := btrim(coalesce(c->>'a', ''));
      if a = '' or length(a) > 200 then raise exception using errcode = '22023', message = 'bad_filter'; end if;
      r := r || jsonb_build_object('f', k, 'op', op, 'a', a);
    elsif op in ('btw', 'nbtw') and ty in ('num', 'date') then
      a := nullif(btrim(c->>'a'), ''); b := nullif(btrim(c->>'b'), '');
      if a is null and b is null then raise exception using errcode = '22023', message = 'bad_filter'; end if;
      begin
        r := r || jsonb_strip_nulls(case when ty = 'num' then jsonb_build_object('f', k, 'op', op, 'a', a::numeric, 'b', b::numeric)
                                         else jsonb_build_object('f', k, 'op', op, 'a', a::date::text, 'b', b::date::text) end);
      exception when others then raise exception using errcode = '22023', message = 'bad_filter'; end;
    else raise exception using errcode = '22023', message = 'bad_filter'; end if;
  end loop;
  return case when jsonb_array_length(r) = 0 then null else r end;
end $f$;

-- строка журнала r: поле -> значение; поле_t — его название (для «содержит» и порядка), поле_o — ключ порядка
create or replace function app_private.jr_match(r jsonb, conds jsonb) returns boolean language plpgsql immutable set search_path to '' as $f$
declare c jsonb; k text; x text; n boolean; t text;
begin
  for c in select e from jsonb_array_elements(conds) e loop
    k := c->>'f'; x := nullif(r->>k, '');
    case c->>'op'
      when 'empty' then if x is not null then return false; end if;
      when 'filled' then if x is null then return false; end if;
      when 'in' then if x is null or not (c->'v') ? x then return false; end if;
      when 'nin' then if x is not null and (c->'v') ? x then return false; end if;
      when 'has', 'nhas' then
        t := coalesce(r->>(k || '_t'), x); n := coalesce(position(lower(c->>'a') in lower(t)) > 0, false);
        if n <> (c->>'op' = 'has') then return false; end if;
      else
        if x is null then n := false;
        elsif jsonb_typeof(r->k) = 'number' then n := (c->'a' is null or (c->>'a')::numeric <= x::numeric) and (c->'b' is null or x::numeric <= (c->>'b')::numeric);
        else n := (c->'a' is null or (c->>'a')::date <= x::date) and (c->'b' is null or x::date <= (c->>'b')::date); end if;
        if n <> (c->>'op' = 'btw') then return false; end if;
    end case;
  end loop;
  return true;
end $f$;

create or replace function app_private.jr_sort(p jsonb, spec jsonb) returns jsonb language plpgsql immutable set search_path to '' as $f$
declare r jsonb := '[]'; e jsonb;
begin
  if p is null or jsonb_typeof(p) = 'null' then return null; end if;
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 3 then raise exception using errcode = '22023', message = 'bad_sort'; end if;
  for e in select x from jsonb_array_elements(p) x loop
    if spec->>coalesce(e->>'f', '') is null or coalesce(e->>'d', 'a') not in ('a', 'd') then raise exception using errcode = '22023', message = 'bad_sort'; end if;
    r := r || jsonb_build_object('f', e->>'f', 'd', coalesce(e->>'d', 'a'));
  end loop;
  return case when jsonb_array_length(r) = 0 then null else r end;
end $f$;

-- ключи порядка одной строки: до трёх полей, у каждого число (со знаком направления), текст по возрастанию, текст по убыванию. Пустое всегда в конце.
create or replace function app_private.jr_keys(r jsonb, sort jsonb, out n1 numeric, out a1 text, out d1 text, out n2 numeric, out a2 text, out d2 text, out n3 numeric, out a3 text, out d3 text)
language plpgsql immutable set search_path to '' as $f$
declare v jsonb; i int; k text; dn boolean; n numeric; t text;
begin
  for i in 0 .. least(jsonb_array_length(sort), 3) - 1 loop
    k := sort->i->>'f'; dn := sort->i->>'d' = 'd';
    v := coalesce(r->(k || '_o'), r->(k || '_t'), r->k); n := null; t := null;
    if jsonb_typeof(v) = 'number' then n := (v #>> '{}')::numeric; if dn then n := -n; end if; else t := nullif(v #>> '{}', ''); end if;
    if i = 0 then n1 := n; if dn then d1 := t; else a1 := t; end if;
    elsif i = 1 then n2 := n; if dn then d2 := t; else a2 := t; end if;
    else n3 := n; if dn then d3 := t; else a3 := t; end if; end if;
  end loop;
end $f$;

-- отпечаток прав человека: изменились права — прежние отборы не предлагаем
create or replace function app_private.jr_rights() returns text language sql stable security definer set search_path to '' as $f$
  select md5(concat_ws('|', (select concat_ws(',', u.role, u.is_director, u.status) from public.app_users u where u.user_id = auth.uid()),
    (select string_agg(concat_ws(':', a.area, a.can_view, a.can_edit), ',' order by a.area) from public.user_access a where a.user_id = auth.uid()),
    (select string_agg(concat_ws(':', s.kind, s.ref), ',' order by s.kind, s.ref) from public.user_scope s where s.user_id = auth.uid()))) $f$;

create table if not exists app_private.jr_hist (
  id bigserial primary key, user_id uuid not null, journal text not null, data jsonb not null, hash text not null, rights text not null,
  used_at timestamptz not null default now(), unique (user_id, journal, hash));
alter table app_private.jr_hist enable row level security;
revoke all on app_private.jr_hist from public, anon, authenticated;
revoke all on sequence app_private.jr_hist_id_seq from public, anon, authenticated;
comment on table app_private.jr_hist is 'История отборов журналов: у каждого человека своя, последние 12 на журнал.';

create or replace function app_private.jr_hist_fn(p_journal text, p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $f$
declare u uuid := auth.uid(); v jsonb := p->'data'; rt text := app_private.jr_rights();
begin
  if p->>'action' = 'hist_save' then
    if jsonb_typeof(v) is distinct from 'object' or length(v::text) > 6000 then raise exception using errcode = '22023', message = 'bad_filter'; end if;
    insert into app_private.jr_hist(user_id, journal, data, hash, rights) values (u, p_journal, v, md5(v::text), rt)
      on conflict (user_id, journal, hash) do update set used_at = clock_timestamp(), rights = excluded.rights;
    delete from app_private.jr_hist h where h.user_id = u and h.journal = p_journal and (h.rights <> rt or h.id not in
      (select x.id from app_private.jr_hist x where x.user_id = u and x.journal = p_journal and x.rights = rt order by x.used_at desc, x.id desc limit 12));
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'data', h.data) order by h.used_at desc, h.id desc)
    from app_private.jr_hist h where h.user_id = u and h.journal = p_journal and h.rights = rt), '[]'::jsonb);
end $f$;

/* ---------- касса ---------- */
create or replace function app_private.cash_jr_spec() returns jsonb language sql immutable set search_path to '' as $f$
  select '{"tm":"date","no":"text","doc":"id","kind":"id","desk":"id","cur":"id","sum":"num","who":"id","who_t":"text","pers":"text","contract":"id","link":"id","purpose":"text",
           "co":"id","item":"text","dept":"text","whos":"text","b":"id","src":"id","st":"id"}'::jsonb $f$;

create or replace function app_private.cash_jr(p_id bigint, p_doc bigint, p_at timestamptz, p_dir text, p_kind text, p_desk uuid, p_desk_n text, p_cur text, p_sum numeric, p_cp bigint, p_cp_n text,
  p_pers text, p_contract text, p_purpose text, p_co uuid, p_co_n text, p_item text, p_dept text, p_whos text, p_acc text, p_onec text, p_tx uuid, p_bank text, p_off boolean, p_free boolean, p_iban boolean)
returns jsonb language sql stable set search_path to '' as $f$
  select jsonb_build_object('id', p_id::text, 'tm', ((p_at at time zone 'Europe/Kyiv')::date)::text, 'tm_o', extract(epoch from p_at),
    'no', case when p_doc is not null then case p_dir when 'in' then 'ПКО-' else 'РКО-' end || p_doc else coalesce(p_onec, p_bank) end,
    'no_o', case when p_doc is not null then case p_dir when 'in' then 'ПКО-' else 'РКО-' end || lpad(p_doc::text, 12, '0') else coalesce(p_onec, p_bank) end,
    'doc', p_dir, 'kind', p_kind,
    'kind_o', array_position(array['retail','buyer','accountable_return','supplier_return','from_bank','loan_in','loan_return','other_in','supplier','salary','accountable','buyer_refund','to_bank','loan_out','other_out','from_desk','to_desk'], p_kind),
    'desk', p_desk::text, 'desk_t', p_desk_n, 'cur', p_cur, 'sum', p_sum,
    'who', coalesce(p_cp::text, 'n:' || nullif(btrim(p_cp_n), '')), 'who_t', p_cp_n, 'pers', nullif(btrim(p_pers), ''), 'contract', p_contract,
    'purpose', case when p_free then nullif(btrim(case when p_iban then p_purpose else app_private.mask_acc_text(p_purpose) end), '') end,
    'co', coalesce(p_co::text, 'none'), 'co_t', coalesce(p_co_n, 'МК'), 'item', p_item, 'dept', p_dept, 'whos', p_whos, 'b', p_acc,
    'src', case when p_onec is not null then '1c' when p_tx is not null and p_doc is null then 'bank' else 'site' end, 'st', case when p_off then 'off' else 'ok' end) $f$;

-- условия и порядок из запроса: проверенные; «связанные документы» разворачиваются в список ордеров, доступных человеку
create or replace function app_private.cash_conds(p jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare r jsonb := app_private.jr_conds(p->'conds', app_private.cash_jr_spec()); c jsonb; o jsonb := '[]'; ids jsonb; dk uuid[]; ck uuid[];
begin
  if r is null then return null; end if;
  if r @> '[{"f":"purpose"}]' and not app_private.acc_view('data.free_text') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  for c in select e from jsonb_array_elements(r) e loop
    if c->>'f' = 'who_t' then raise exception using errcode = '22023', message = 'bad_filter'; end if;
    if c->>'f' = 'no' and c ? 'a' then  -- номера в других языках: ВКО и CP — это РКО, CR — ПКО
      c := c || jsonb_build_object('a', regexp_replace(regexp_replace(c->>'a', '^\s*(ВКО|CP)(?=\W|$)', 'РКО', 'i'), '^\s*CR(?=\W|$)', 'ПКО', 'i')); end if;
    if c->>'f' = 'link' then
      if c->>'op' <> 'in' or exists (select 1 from jsonb_array_elements_text(c->'v') x where x !~ '^\d{1,18}$') then raise exception using errcode = '22023', message = 'bad_filter'; end if;
      dk := array(select k.id from public.cash_desks k where app_private.desk_ok(k.id)); ck := array(select z.id from public.bank_companies z where app_private.co_ok(z.id));
      with b as (select q.id, q.pair_id, q.onec from public.cash_ops q where q.id in (select x::bigint from jsonb_array_elements_text(c->'v') x)
                   and q.desk_id = any(dk) and (q.company_id is null or q.company_id = any(ck))),
           bd as (select distinct e->>'doc' doc from b, jsonb_array_elements(case when jsonb_typeof(b.onec->'pays') = 'array' then b.onec->'pays' else '[]' end) e where e->>'doc' is not null)
      select jsonb_agg(distinct q.id::text) into ids from public.cash_ops q
       where q.id in (select id from b) or q.id in (select pair_id from b) or q.pair_id in (select id from b)
          or (exists (select 1 from bd) and q.onec ? 'pays' and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(q.onec->'pays') = 'array' then q.onec->'pays' else '[]' end) e where e->>'doc' in (select doc from bd)));
      c := jsonb_build_object('f', 'id', 'op', 'in', 'v', coalesce(ids, '[]'));
    end if;
    o := o || jsonb_build_array(c);
  end loop;
  return o;
end $f$;

create or replace function app_private.cash_sort(p jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare r jsonb := app_private.jr_sort(p->'sort', app_private.cash_jr_spec() - 'link' - 'who_t');
begin
  if r @> '[{"f":"purpose"}]' and not app_private.acc_view('data.free_text') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return r;
end $f$;

-- журнал: условия, порядок, поиск без скрытого
do $do$
declare d text; o text; x text[]; i int;
  jr constant text := $q$app_private.cash_jr(x.id, x.doc_no, x.op_at, x.direction, x.kind, x.desk_id, x.desk_name, (select k9.currency from public.cash_desks k9 where k9.id = x.desk_id), x.amount, x.counterparty_id, case when x.kind in ('from_desk','to_desk') then coalesce(x.peer_desk, x.counterparty) else x.counterparty end,
          x.onec_who, x.contract_1c, x.purpose, x.company_id, x.company, x.item_name, x.onec_dept, x.entered_by_name, x.acc, x.onec_no, x.bank_tx_id, x.bank_doc, x.cancelled_at is not null, v_free, v_iban)$q$;
  e text[][];
begin
  d := pg_get_functiondef('app_private.cash_journal(jsonb)'::regprocedure);
  if position('v_conds' in d) = 0 then
    e := array[
      array['  v_dk uuid[]; v_ck uuid[];', E'  v_dk uuid[]; v_ck uuid[];\n  v_conds jsonb; v_sort jsonb; v_free boolean := app_private.acc_view(''data.free_text''); v_iban boolean := app_private.see_iban();'],
      array['  v_filtered := v_who <> ''''', E'  v_conds := app_private.cash_conds(p); v_sort := app_private.cash_sort(p);\n  v_filtered := v_conds is not null or v_who <> '''''],
      array[E'      select x.* from x\n      where (t_from', E'      select x.*, j.jr from x left join lateral (select case when v_conds is not null or v_sort is not null then ' || jr || E' end jr) j on true\n      where (v_conds is null or app_private.jr_match(j.jr, v_conds)) and (t_from'],
      array['x.purpose ilike ''%'' || v_q || ''%''', 'v_free and (case when v_iban then x.purpose else app_private.mask_acc_text(x.purpose) end) ilike ''%'' || v_q || ''%'''],
      array['x.bank_account ilike ''%'' || v_q || ''%''', 'v_iban and x.bank_account ilike ''%'' || v_q || ''%'' or right(x.bank_account, 4) = v_q'],
      array['(to_jsonb(r) - ''onec'' - ''bank_osnd'')', '(to_jsonb(r) - ''onec'' - ''bank_osnd'' - ''jr'' - ''rn'')'],
      array['order by r.op_at desc, r.id desc) from (select * from f order by f.op_at desc, f.id desc limit 500) r)',
        E'order by r.rn) from (select f.*, row_number() over (order by s.n1 nulls last, s.a1 collate "uk-x-icu" nulls last, s.d1 collate "uk-x-icu" desc nulls last,\n            s.n2 nulls last, s.a2 collate "uk-x-icu" nulls last, s.d2 collate "uk-x-icu" desc nulls last, s.n3 nulls last, s.a3 collate "uk-x-icu" nulls last, s.d3 collate "uk-x-icu" desc nulls last,\n            f.op_at desc, f.id desc) rn from f left join lateral app_private.jr_keys(f.jr, v_sort) s on v_sort is not null order by rn limit 500) r)']];
    for i in 1 .. array_length(e, 1) loop
      if (length(d) - length(replace(d, e[i][1], ''))) / length(e[i][1]) <> 1 then raise exception 'journal_filters: cash_journal изменилась (место %)', i; end if;
      d := replace(d, e[i][1], e[i][2]);
    end loop;
    execute d;
  end if;

  -- кассовая книга: те же условия; заодно отбор «Статья», который книга раньше молча не применяла
  d := pg_get_functiondef('app_private.cash_book(jsonb)'::regprocedure);
  if position('conds' in d) = 0 then
    e := array[
      array[E'jsonb_typeof(p->''whos'') = ''array'' then p->''whos'' else ''[]''::jsonb end) > 0;', E'jsonb_typeof(p->''whos'') = ''array'' then p->''whos'' else ''[]''::jsonb end) > 0\n                    or jsonb_array_length(case when jsonb_typeof(p->''items'') = ''array'' then p->''items'' else ''[]''::jsonb end) > 0;'],
      array[E'  v_byco := cardinality(v_cos) > 0;', E'  p := p || jsonb_build_object(''conds'', app_private.cash_conds(p), ''_free'', app_private.acc_view(''data.free_text''), ''_iban'', app_private.see_iban()); v_more := v_more or jsonb_typeof(p->''conds'') = ''array'';\n  v_byco := cardinality(v_cos) > 0;']];
    for i in 1 .. array_length(e, 1) loop
      if (length(d) - length(replace(d, e[i][1], ''))) / length(e[i][1]) <> 1 then raise exception 'journal_filters: cash_book изменилась (место %)', i; end if;
      d := replace(d, e[i][1], e[i][2]);
    end loop;
    execute d;
  end if;

  d := pg_get_functiondef('app_private.cash_op_match(bigint,jsonb)'::regprocedure);
  if position('conds' in d) = 0 then
    e := array[
      array['  v_whos text[] := coalesce(', E'  v_items text[] := coalesce((select array_agg(e) from jsonb_array_elements_text(case when jsonb_typeof(p->''items'') = ''array'' then p->''items'' else ''[]''::jsonb end) e), ''{}'');\n  v_free boolean := coalesce((p->>''_free'')::boolean, false); v_iban boolean := coalesce((p->>''_iban'')::boolean, false);  -- права считает cash_book, один раз\n  v_whos text[] := coalesce('],
      array['  if v_q <> '''' then', E'  if cardinality(v_items) > 0 and (coalesce(x.onec->>''item'', (select i.name_ru from public.expense_items i where i.id = x.item_id)) = any(v_items)\n       or exists (select 1 from jsonb_array_elements(coalesce(x.onec->''pays'', ''[]''::jsonb)) z where z->>''item'' = any(v_items))) is not true then return false; end if;\n  if jsonb_typeof(p->''conds'') = ''array'' and not app_private.jr_match(app_private.cash_jr_row(x.id, v_free, v_iban), p->''conds'') then return false; end if;\n  if v_q <> '''' then'],
      array['x.purpose ilike ''%'' || v_q || ''%''', '(v_free and (case when v_iban then x.purpose else app_private.mask_acc_text(x.purpose) end) ilike ''%'' || v_q || ''%'')'],
      array['x.bank_account ilike ''%'' || v_q || ''%''', '(v_iban and x.bank_account ilike ''%'' || v_q || ''%'') or right(x.bank_account, 4) = v_q']];
    for i in 1 .. array_length(e, 1) loop
      if (length(d) - length(replace(d, e[i][1], ''))) / length(e[i][1]) <> 1 then raise exception 'journal_filters: cash_op_match изменилась (место %)', i; end if;
      d := replace(d, e[i][1], e[i][2]);
    end loop;
    execute d;
  end if;
end $do$;

create or replace function app_private.cash_jr_row(p_id bigint, p_free boolean, p_iban boolean) returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare r jsonb;
begin
  select app_private.cash_jr(o.id, o.doc_no, o.op_at, o.direction, o.kind, o.desk_id, k.name, k.currency, o.amount, o.counterparty_id, case when o.kind in ('from_desk','to_desk') then coalesce((select k2.name from public.cash_ops o2 join public.cash_desks k2 on k2.id = o2.desk_id where o2.id = o.pair_id), c.name, o.counterparty_name) else coalesce(c.name, o.counterparty_name) end, o.onec->>'who', o.contract_1c, o.purpose, o.company_id, b.name,
           coalesce(o.onec->>'item', i.name_ru), coalesce(o.onec->>'dept', case when to_jsonb(o)->>'dept_1c' is not null then app_private.onec_ref_name('Справочник.Подразделения:' || (to_jsonb(o)->>'dept_1c')) end),
           o.entered_by_name, o.acc, o.onec_no, o.bank_tx_id, t.source_num_doc, o.cancelled_at is not null, p_free, p_iban) into r
    from public.cash_ops o join public.cash_desks k on k.id = o.desk_id left join public.counterparties c on c.id = o.counterparty_id left join public.bank_companies b on b.id = o.company_id
    left join public.expense_items i on i.id = o.item_id left join public.bank_transactions t on t.id = o.bank_tx_id where o.id = p_id;
  return r;
end $f$;

-- значения для окна «Отбор» (только из касс и организаций, которые человек видит) и история отборов
create or replace function app_private.cash_flt_fn(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $f$
declare a text := p->>'action'; k text := p->>'field'; q text := left(btrim(coalesce(p->>'q', '')), 80); lk text; dk uuid[]; ck uuid[];
begin
  if not app_private.acc_view_any(array['cash.journal', 'cash.book']) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if a in ('hist', 'hist_save') then return app_private.jr_hist_fn('cash', p); end if;
  if a is distinct from 'values' or k is null or k not in ('who', 'contract', 'dept', 'item', 'whos', 'pers') then raise exception using errcode = '22023', message = 'bad_action'; end if;
  dk := array(select z.id from public.cash_desks z where app_private.desk_ok(z.id)); ck := array(select z.id from public.bank_companies z where app_private.co_ok(z.id));
  lk := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return coalesce((with o as (select w.*, case k when 'who' then coalesce(w.counterparty_id::text, 'n:' || nullif(btrim(coalesce(  -- у перемещения «контрагент» — вторая касса, как в самом журнале
            case when w.kind in ('from_desk','to_desk') then (select k2.name from public.cash_ops o2 join public.cash_desks k2 on k2.id = o2.desk_id where o2.id = w.pair_id) end, w.counterparty_name)), '')) when 'contract' then w.contract_1c
        when 'dept' then coalesce(w.onec->>'dept', case when to_jsonb(w)->>'dept_1c' is not null then app_private.onec_ref_name('Справочник.Подразделения:' || (to_jsonb(w)->>'dept_1c')) end)
        when 'item' then coalesce(w.onec->>'item', (select i.name_ru from public.expense_items i where i.id = w.item_id)) when 'whos' then w.entered_by_name else nullif(btrim(w.onec->>'who'), '') end v
      from public.cash_ops w where w.desk_id = any(dk) and (w.company_id is null or w.company_id = any(ck))),
    g as (select v, max(op_at) last, max(counterparty_name) nm from o where v is not null group by v),
    n as (select g.v, g.last, case k when 'who' then coalesce(c.name, case when g.v like 'n:%' then substr(g.v, 3) end, g.nm) when 'contract' then coalesce(concat_ws(' · ', ct.code, ct.name), g.v) else g.v end nm,
            case k when 'who' then c.code when 'contract' then pt.name end sub
          from g left join public.counterparties c on k = 'who' and c.id = case when g.v ~ '^\d{1,18}$' then g.v::bigint end
          left join public.onec_contracts ct on k = 'contract' and ct.code_1c = g.v left join public.onec_partners pt on k = 'contract' and pt.code_1c = to_jsonb(ct)->>'partner_1c')
    select jsonb_agg(jsonb_build_object('v', z.v, 'n', z.nm, 'sub', z.sub) order by z.p, z.last desc) from (
      select n.*, not coalesce(n.nm ilike substr(lk, 2), false) p from n where q = '' or n.nm ilike lk or n.sub ilike lk order by 5, n.last desc limit 60) z), '[]'::jsonb);
end $f$;
create or replace function public.cash_flt(p jsonb) returns jsonb language sql security definer set search_path to '' as $f$ select app_private.out_mask(app_private.cash_flt_fn(p)) $f$;

revoke all on function app_private.jr_conds(jsonb, jsonb), app_private.jr_match(jsonb, jsonb), app_private.jr_sort(jsonb, jsonb), app_private.jr_keys(jsonb, jsonb), app_private.jr_rights(), app_private.jr_hist_fn(text, jsonb),
  app_private.cash_jr_spec(), app_private.cash_jr(bigint, bigint, timestamptz, text, text, uuid, text, text, numeric, bigint, text, text, text, text, uuid, text, text, text, text, text, text, uuid, text, boolean, boolean, boolean),
  app_private.cash_conds(jsonb), app_private.cash_sort(jsonb), app_private.cash_jr_row(bigint, boolean, boolean), app_private.cash_flt_fn(jsonb) from public, anon, authenticated;
revoke all on function public.cash_flt(jsonb) from public, anon;
grant execute on function public.cash_flt(jsonb) to authenticated;
notify pgrst, 'reload schema';

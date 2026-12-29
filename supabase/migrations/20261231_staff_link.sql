-- DONAI-001, часть 3: подбор человека для логина один-эс или входа на сайт. Источник — справочник один-эс «Физические лица» (без папок и помеченных на удаление)
-- вместе с карточками сотрудников сайта. Одна функция: ищет, показывает, что изменится, и связывает только по нажатию человека.
-- Физлицо, трудоустройство, карточка и логин — разные вещи и так и показаны. Сама ничего не связывает, карточек не создаёт, ставки, табель и доступы не трогает.
-- Смотреть: кто ведёт «Фотографию дня» И кому открыты «Сотрудники» или «Физлица». Вход на сайт связывает тот, кто меняет пользователей. Права людей не меняются.
-- Откат: supabase/ops/staff_link/rollback.sql.
begin;

-- Люди: физлицо один-эс со всеми его работами и карточкой сайта + карточки, у которых физлица один-эс нет.
create or replace function app_private.staff_people() returns table (key text, src text, name text, code text, person_id bigint, nkey text, jobs jsonb, works boolean, fired date, card jsonb, card_open boolean, card_hidden boolean, maybe jsonb)
language sql stable security definer set search_path to '' as $$
  with today as (select (now() at time zone 'Europe/Kyiv')::date d),
  e as materialized (select e.id, e.full_name, e.position, e.person_id, e.fired_on, e.company_id, app_private.person_key(e.full_name) k, (e.fired_on is null or e.fired_on >= (select d from today)) open,
      app_private.emp_ok(e.id) ok, coalesce((select c.name from public.bank_companies c where c.id = e.company_id), 'МК') org from public.employees e),
  j as materialized (select s.person_1c, jsonb_agg(jsonb_build_object('org', coalesce(o.our_name, o.name, '—'), 'position', s.position, 'dept', s.dept, 'hired', s.hired, 'fired', s.fired, 'works', s.fired is null or s.fired >= (select d from today))
        order by (s.fired is null or s.fired >= (select d from today)) desc, s.hired desc nulls last, s.code_1c) jobs, bool_or(s.fired is null or s.fired >= (select d from today)) works, max(s.fired) fired
      from public.onec_staff s left join public.onec_orgs o on o.code_1c = s.org_1c where not s.deleted group by 1),
  o as materialized (select o.code_1c, o.code, o.name, o.person_id, app_private.person_key(o.name) k, j.jobs, j.works, j.fired from public.onec_persons o left join j on j.person_1c = o.code_1c where not o.is_group and not o.deleted),
  cj as (select e.*, jsonb_build_object('id', e.id, 'name', e.full_name, 'position', e.position, 'org', e.org, 'fired', case when not e.open then e.fired_on end) js from e)
  select 'o:' || o.code_1c, '1c', o.name, o.code, o.person_id, o.k, coalesce(o.jobs, '[]'), coalesce(o.works, false), case when not coalesce(o.works, false) then o.fired end,
    c.js, coalesce(c.open, false), h.id is not null and c.id is null,
    -- та же фамилия и имя, но карточка с физлицом не связана: только подсказка, не решение
    case when c.id is null and h.id is null then (select jsonb_agg(m.js order by m.id) from cj m where m.k = o.k and m.person_id is null and m.ok) end
  from o left join lateral (select * from cj c where c.person_id = o.person_id and c.ok order by c.open desc, c.id limit 1) c on true
    left join lateral (select c.id from cj c where c.person_id = o.person_id and not c.ok limit 1) h on true
  union all
  select 'e:' || c.id, 'site', c.full_name, null, c.person_id, c.k, '[]', c.open, case when not c.open then c.fired_on end, c.js, c.open, false, null
  from cj c where c.ok and not exists (select 1 from o where o.person_id = c.person_id) $$;
revoke all on function app_private.staff_people() from public, anon, authenticated;

create or replace function public.staff_link(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  me uuid := auth.uid(); op text := p ->> 'op'; v_1c text := nullif(btrim(coalesce(p ->> 'login', '')), ''); v_uid uuid := nullif(p ->> 'user', '')::uuid; v_to text := p ->> 'to';
  q text[]; d text; s jsonb; r record; v_emp bigint; v_pid bigint; c jsonb; warn jsonb := '[]'; block text; tok text; same int; n int; v_cur bigint; v_other text; v_name text;
begin
  perform app_private.sec_gate();
  if me is null or not app_private.me_active() or not app_private.wd_can_manage() or not (app_private.acc_view('ref.staff') or app_private.acc_view('ref.persons')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;

  -- Кого привязываем: логины один-эс и входы на сайт, с нынешней связью.
  if op = 'subjects' then
    q := app_private.nm_tokens(p ->> 'q');
    return jsonb_build_object(
      'logins', coalesce((select jsonb_agg(jsonb_build_object('login', x.id, 'name', x.name, 'linked', x.linked) order by (x.linked is not null), x.name) from (
          select u.id, coalesce(u.data ->> 'Наименование', l.onec_user_name, '1С') name, (select e.full_name from public.employees e where e.id = l.employee_id) linked
          from public.onec_raw u left join public.employee_1c_links l on l.onec_user_id = u.id where u.meta = 'Справочник.Пользователи' and not u.removed) x
        where cardinality(q) = 0 or not exists (select 1 from unnest(q) t where position(t in array_to_string(app_private.nm_tokens(x.name), ' ')) = 0)), '[]'),
      'users', case when app_private.acc_edit('sys.users') then coalesce((select jsonb_agg(jsonb_build_object('user', u.user_id, 'name', u.full_name, 'linked', (select e.full_name from public.employees e where e.person_id = u.person_id order by (e.fired_on is null) desc, e.id limit 1)) order by u.full_name)
        from public.app_users u where u.status = 'active' and (cardinality(q) = 0 or not exists (select 1 from unnest(q) t where position(t in array_to_string(app_private.nm_tokens(u.full_name), ' ')) = 0))), '[]') else '[]' end);
  end if;

  -- Найти человека: все слова запроса есть в имени (Елена и Олена — одно имя), либо код из один-эс. Без запроса — похожие на имя логина.
  if op = 'find' then
    q := app_private.nm_tokens(p ->> 'q'); d := regexp_replace(coalesce(p ->> 'q', ''), '\D', '', 'g');
    if cardinality(q) = 0 and length(d) < 2 then raise exception using errcode = '22023', message = 'short'; end if;
    return (with a as materialized (select x.*, app_private.nm_tokens(x.name) t from app_private.staff_people() x),
      f as (select a.*, case when cardinality(q) > 0 and not exists (select 1 from unnest(q) w where not exists (select 1 from unnest(a.t) y where y like w || '%') and not (length(w) > 3 and app_private.nm_key(a.t[2]) = app_private.nm_key(w))) then 1
          when cardinality(q) > 0 and coalesce((p ->> 'near')::boolean, false) and exists (select 1 from unnest(q) w, unnest(a.t[1:2]) y where length(w) >= 3 and (y like w || '%' or (length(y) > 4 and length(w) > 4 and app_private.nm_key(y) = app_private.nm_key(w) and left(y, 4) = left(w, 4)))) then 2
          when length(d) >= 2 and a.code like '%' || d then 1 end hit from a)
      select jsonb_build_object('total', (select count(*) from f where hit is not null), 'rows', coalesce((select jsonb_agg(z.j order by z.hit, z.works desc, z.name) from (
        select f.hit, f.works, f.name, jsonb_strip_nulls(jsonb_build_object('key', f.key, 'src', f.src, 'name', f.name, 'code', f.code, 'works', f.works, 'fired', f.fired, 'card', f.card, 'maybe', f.maybe))
          || jsonb_build_object('jobs', f.jobs, 'why', case when f.card_open then 'in_list' when f.card is not null then 'card_fired' when f.card_hidden then 'card_hidden' when f.maybe is not null then 'card_not_joined' else 'no_card' end,
            'same', (select count(*) - 1 from a where a.nkey = f.nkey and a.src = f.src),
            'twins', coalesce((select jsonb_agg(a.code order by a.code) from a where a.person_id = f.person_id and a.key <> f.key and a.src = '1c'), '[]')) j
        from f where f.hit is not null order by f.hit, f.works desc, f.name limit least(greatest(coalesce((p ->> 'limit')::int, 20), 1), 50)) z), '[]')));
  end if;

  if op not in ('preview', 'link') then raise exception using errcode = '22023', message = 'bad'; end if;
  if (v_1c is null) = (v_uid is null) then raise exception using errcode = '22023', message = 'subject'; end if;

  -- Что связываем и с кем это связано сейчас. При записи строка держится до конца, чтобы двое не связали одно и то же по-разному.
  if v_1c is not null then
    if op = 'link' then perform pg_advisory_xact_lock(hashtextextended('staff_link:' || v_1c, 0)); end if;
    select coalesce(u.data ->> 'Наименование', '1С') into v_name from public.onec_raw u where u.meta = 'Справочник.Пользователи' and u.id = v_1c;
    if v_name is null then raise exception using errcode = 'P0002', message = 'no_login'; end if;
    select l.employee_id into v_cur from public.employee_1c_links l where l.onec_user_id = v_1c;
    s := jsonb_build_object('kind', 'login', 'login', v_1c, 'name', v_name, 'now', (select jsonb_build_object('id', e.id, 'name', e.full_name) from public.employees e where e.id = v_cur));
  else
    if op = 'link' then perform 1 from public.app_users u where u.user_id = v_uid for update; end if;
    select u.full_name, u.person_id into v_name, v_pid from public.app_users u where u.user_id = v_uid;
    if not found then raise exception using errcode = 'P0002', message = 'no_user'; end if;
    v_cur := v_pid;
    s := jsonb_build_object('kind', 'user', 'user', v_uid, 'name', v_name, 'now', (select jsonb_build_object('id', x.id, 'name', x.full_name) from public.persons x where x.id = v_cur));
  end if;

  select x.* into r from app_private.staff_people() x where x.key = v_to;
  if not found then raise exception using errcode = 'P0002', message = 'no_person'; end if;
  c := r.card; v_pid := r.person_id;
  -- карточка с той же фамилией, но без физлица: только если человек сам её выбрал
  if c is null and r.maybe is not null then
    select m into c from jsonb_array_elements(r.maybe) m where m ->> 'id' = p ->> 'card';
    if c is null then block := 'pick_card'; else warn := warn || '["by_name"]'; end if;
  elsif c is null then block := case when r.card_hidden then 'card_hidden' else 'no_card' end;
  end if;
  v_emp := (c ->> 'id')::bigint;
  select count(*) into same from app_private.staff_people() x where x.nkey = r.nkey and x.src = r.src and x.key <> r.key and (x.person_id is null or x.person_id is distinct from r.person_id);
  if same > 0 then warn := warn || '["same_name"]'; end if;
  if not r.works and r.src = '1c' then warn := warn || jsonb_build_array(case when r.fired is not null then 'fired' else 'no_job' end); end if;
  if c ->> 'fired' is not null then warn := warn || '["card_fired"]'; end if;
  if (select count(*) from jsonb_array_elements(r.jobs) z where (z ->> 'works')::boolean) > 1 then warn := warn || '["many_jobs"]'; end if;
  if s ->> 'kind' = 'login' then
    if v_cur is not null and v_cur = v_emp then block := 'already'; elsif v_cur is not null then warn := warn || '["relink"]'; end if;
  else
    -- вход на сайт: человек увидит в «Моём кабинете» данные этой карточки
    if not app_private.acc_edit('sys.users') then block := 'no_right'; end if;
    if v_cur is not null and v_cur = v_pid then block := 'already'; elsif v_cur is not null then warn := warn || '["relink"]'; end if;
    select string_agg(u.full_name, ', ' order by u.full_name) into v_other from public.app_users u where v_pid is not null and u.person_id = v_pid and u.user_id <> v_uid and u.status = 'active';
    if v_other is not null then warn := warn || '["other_user"]'; end if;
    if block is null then warn := warn || '["cabinet"]'; end if;
  end if;
  if app_private.is_director() then block := 'read_only'; end if;
  tok := md5(jsonb_build_array(s, r.key, r.name, r.jobs, c, v_pid, warn, block, v_other)::text);

  if op = 'preview' then
    return jsonb_strip_nulls(jsonb_build_object('subject', s, 'key', r.key, 'src', r.src, 'name', r.name, 'code', r.code, 'fired', r.fired, 'card', c, 'maybe', r.maybe, 'block', block, 'other_user', v_other))
      || jsonb_build_object('jobs', r.jobs, 'warn', warn, 'can', block is null, 'token', tok);
  end if;

  -- Связать: только то, что человек видел. Если с тех пор что-то поменялось, пусть посмотрит ещё раз.
  if block is not null then raise exception using errcode = '42501', message = block; end if;
  if coalesce(p ->> 'token', '') <> tok then raise exception using errcode = '40001', message = 'changed'; end if;
  if warn ? 'relink' and not coalesce((p ->> 'replace')::boolean, false) then raise exception using errcode = '23505', message = 'already_linked'; end if;
  if s ->> 'kind' = 'login' then
    insert into public.employee_1c_links as l (onec_user_id, onec_user_name, employee_id, user_id, linked_by, linked_at)
      values (v_1c, v_name, v_emp, (select u.user_id from public.app_users u join public.employees e on e.person_id = u.person_id where e.id = v_emp and u.status = 'active' order by u.user_id limit 1), me, now())
      on conflict (onec_user_id) do update set employee_id = excluded.employee_id, user_id = excluded.user_id, linked_by = excluded.linked_by, linked_at = excluded.linked_at;
  else
    if v_pid is null then
      insert into public.persons(full_name) select e.full_name from public.employees e where e.id = v_emp returning id into v_pid;
    end if;
    -- вход и карточка держатся за одно физлицо; у карточки, выбранной по имени, его ещё нет
    update public.employees e set person_id = v_pid where e.id = v_emp and e.person_id is null; get diagnostics n = row_count;
    if n = 0 and not exists (select 1 from public.employees e where e.id = v_emp and e.person_id = v_pid) then raise exception using errcode = '40001', message = 'changed'; end if;
    update public.app_users u set person_id = v_pid where u.user_id = v_uid;
  end if;
  insert into public.audit_log(user_id, user_name, section, tbl, row_id, action, old_data, new_data, note)
    values (me, (select u.full_name from public.app_users u where u.user_id = me), 'staff', case when v_1c is not null then 'employee_1c_links' else 'app_users' end, coalesce(v_1c, v_uid::text), 'link',
      jsonb_build_object('связан', s #>> '{now,name}'), jsonb_build_object('связан', c ->> 'name'), (case when v_1c is not null then 'Логин 1С «' else 'Вход на сайт «' end) || v_name || '» связан с карточкой сотрудника');
  return jsonb_build_object('ok', true, 'employee', v_emp, 'name', c ->> 'name');
end $$;
comment on function public.staff_link(jsonb) is 'Подбор человека из один-эс для логина или входа. Связывает только после просмотра: token из preview.';
revoke all on function public.staff_link(jsonb) from public, anon;
grant execute on function public.staff_link(jsonb) to authenticated;

-- Старая кнопка «Привязать» больше не перепривязывает молча: чужую связь сначала снимают или меняют через новое окно.
do $m$
declare d text := pg_get_functiondef('public.workday_link_1c(jsonb)'::regprocedure);
  a text := $q$  -- Вариант А: привязать пользователя сайта$q$;
  b text := $q$  if v_emp is not null and ((v_1c <> '' and exists (select 1 from public.employee_1c_links l where l.onec_user_id = v_1c and l.employee_id is distinct from v_emp and l.employee_id is not null))
      or (v_target_uid is not null and exists (select 1 from public.app_users u where u.user_id = v_target_uid and u.person_id is not null and not exists (select 1 from public.employees e where e.id = v_emp and e.person_id = u.person_id)))) then
    raise exception 'already_linked' using errcode = '23505';
  end if;

$q$;
begin
  if position('already_linked' in d) > 0 then return; end if;
  if (length(d) - length(replace(d, a, ''))) <> length(a) then raise exception 'workday_link_1c: текст не тот, ничего не меняю'; end if;
  execute replace(d, a, b || a);
end $m$;
commit;

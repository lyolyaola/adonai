-- WORKDAY-004: Добавляем в workday_facts профиль должности, GPS-точки за день и сохранённые внесайтовые часы,
-- чтобы ИИ-помощник Donai выстраивал единую логическую цепочку: должность/обязанности → смена/GPS → сайт/1С → вне сайта → отчёт.
-- Все прежние поля ответа сохранены без изменений (полная обратная совместимость).

create or replace function public.workday_facts(p jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_emp bigint;
  v_today date := (now() at time zone 'Europe/Kyiv')::date;
  v_day date := coalesce(nullif(p ->> 'day', '')::date, v_today);
  v_from timestamptz := (v_day::timestamp at time zone 'Europe/Kyiv');
  v_to timestamptz := ((v_day + 1)::timestamp at time zone 'Europe/Kyiv');
  v_1c text[];
  v_acts jsonb; v_cash jsonb; v_onec jsonb; v_done jsonb; v_open jsonb; v_shift jsonb; v_site jsonb;
  v_prof jsonb := null;
  v_gps jsonb := '[]'::jsonb;
  v_off jsonb := null;
begin
  perform app_private.sec_gate();
  if v_uid is null or not app_private.me_active() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if v_day > v_today or v_day < v_today - 7 then raise exception 'bad_day'; end if;
  v_emp := app_private.wd_my_employee_id();

  if v_emp is not null then
    select jsonb_build_object(
      'purpose', wp.purpose,
      'duties', wp.duties,
      'work_mode', wp.work_mode,
      'offsite_cats', to_jsonb(wp.offsite_cats),
      'route_plan', wp.route_plan,
      'track_gps', wp.track_gps
    ) into v_prof
    from public.employee_work_profiles wp
    where wp.employee_id = v_emp;
  end if;

  -- Действия на сайте: свои строки журнала, одна запись считается один раз
  select coalesce(jsonb_agg(jsonb_build_object('what', w, 'n', n) order by n desc, w), '[]'::jsonb) into v_acts from (
    select app_private.wd_act_label(a.tbl, a.action) w, count(distinct a.tbl || ':' || coalesce(a.row_id, a.id::text))::int n
    from public.audit_log a
    where a.user_id = v_uid and a.at >= v_from and a.at < v_to and a.tbl is not null
      and app_private.wd_act_label(a.tbl, a.action) is not null
      and not (a.tbl = 'app_users' and a.row_id = v_uid::text) and a.action not like 'sec\_%'
      and app_private.audit_entry_ok(a.tbl, a.section, a.user_id, a.new_data, a.old_data)
    group by 1) x;

  -- Кассовые ордера, которые человек сам внёс на сайте; пара из один-эс второй раз не считается
  if app_private.acc_view('cash.journal') then
    select coalesce(jsonb_agg(jsonb_build_object('desk', name, 'in', i, 'out', o) order by i + o desc, name), '[]'::jsonb) into v_cash from (
      select d.name, count(*) filter (where e.direction = 'in')::int i, count(*) filter (where e.direction = 'out')::int o
      from (select w.desk_id, w.direction from app_private.cash_wait w
             where w.entered_by = v_uid and w.entered_at >= v_from and w.entered_at < v_to and w.cancelled_at is null
            union all
            select c.desk_id, c.direction from public.cash_ops c
             where c.entered_by = v_uid and c.entered_at >= v_from and c.entered_at < v_to and c.cancelled_at is null and not coalesce(c.auto, false)
               and not exists (select 1 from app_private.cash_wait w where w.op_id = c.id)) e
      join public.cash_desks d on d.id = e.desk_id
      where app_private.desk_ok(e.desk_id) group by d.name) x;
  end if;

  -- Документы один-эс под своим входом
  select coalesce(array_agg(onec_user_id), '{}') into v_1c from public.employee_1c_links where user_id = v_uid or (v_emp is not null and employee_id = v_emp);
  if cardinality(v_1c) > 0 then
    select coalesce(jsonb_agg(jsonb_build_object('what', k, 'n', n) order by n desc, k), '[]'::jsonb) into v_onec from (
      select case when m.ok then app_private.wd_doc_label(m.meta) else 'Прочее' end k, sum(m.n)::int n
      from (select d.meta, count(*)::int n, coalesce(app_private.acc_view(app_private.wd_doc_area(d.meta)), false) ok
              from public.onec_raw d
             where d.kind = 'doc' and not d.removed and d.doc_at >= v_from and d.doc_at < v_to
               and split_part(d.data ->> 'Ответственный', ':', 2) = any(v_1c)
             group by d.meta) m
      group by 1) x;
  end if;

  -- Свои задания: сделанные в этот день и открытые со сроком до завтра
  select coalesce(jsonb_agg(jsonb_build_object('title', left(t.title, 200), 'note', left(t.done_note, 200)) order by t.done_at), '[]'::jsonb) into v_done
    from (select * from public.tasks where assignee = v_uid and status = 'done' and done_at >= v_from and done_at < v_to order by done_at limit 20) t;
  select coalesce(jsonb_agg(jsonb_build_object('title', left(t.title, 200), 'due', t.due) order by t.due), '[]'::jsonb) into v_open
    from (select * from public.tasks where assignee = v_uid and status = 'open' and due <= v_day + 1 and created_at < v_to order by due limit 10) t;

  -- Свои смены: офис и торговая точка
  select coalesce(jsonb_agg(jsonb_build_object('from', to_char(s.a at time zone 'Europe/Kyiv', 'HH24:MI'), 'to', to_char(s.b at time zone 'Europe/Kyiv', 'HH24:MI')) order by s.a), '[]'::jsonb) into v_shift
    from (select started_at a, ended_at b from public.office_shifts where user_id = v_uid and started_at >= v_from and started_at < v_to and not lost
          union all select started_at, ended_at from public.shop_shifts where user_id = v_uid and started_at >= v_from and started_at < v_to and not lost) s;

  -- Свои GPS-точки за день (старт, отметки маршрута, завершение — без точных координат, только статус/офис/дистанция/заметка)
  select coalesce(jsonb_agg(jsonb_build_object('at', to_char(g.ts at time zone 'Europe/Kyiv', 'HH24:MI'), 'kind', g.kind, 'status', g.st, 'loc', g.loc, 'dist_m', g.dist, 'note', g.note) order by g.ts), '[]'::jsonb)
    into v_gps
    from (
      select s.started_at ts, 'start'::text kind, s.start_geo_status st, s.start_loc_name loc, s.start_dist_m dist, ''::text note
        from public.office_shifts s where s.user_id = v_uid and s.started_at >= v_from and s.started_at < v_to and not s.lost
      union all
      select sp.at ts, sp.kind, sp.geo_status st, sp.loc_name loc, sp.dist_m dist, sp.note
        from public.office_shift_pings sp join public.office_shifts s on s.id = sp.shift_id
       where sp.user_id = v_uid and s.started_at >= v_from and s.started_at < v_to and not s.lost
      union all
      select s.ended_at ts, 'end'::text kind, s.end_geo_status st, s.end_loc_name loc, s.end_dist_m dist, ''::text note
        from public.office_shifts s where s.user_id = v_uid and s.started_at >= v_from and s.started_at < v_to and not s.lost and s.ended_at is not null
    ) g;

  -- Время на сайте и разделы, где человек был (просмотр, а не дело)
  select jsonb_build_object('min', u.minutes, 'from', to_char(u.first_at at time zone 'Europe/Kyiv', 'HH24:MI'), 'to', to_char(u.last_at at time zone 'Europe/Kyiv', 'HH24:MI'),
           'viewed', coalesce((select jsonb_object_agg(r.key, r.value) from (select key, value from jsonb_each(coalesce(u.routes, '{}'::jsonb)) where jsonb_typeof(value) = 'number' and value::text::numeric >= 2 order by value::text::numeric desc limit 8) r), '{}'::jsonb))
    into v_site from public.user_activity u where u.user_id = v_uid and u.day = v_day;

  select jsonb_build_object('mins', r.offsite_minutes, 'items', r.offsite_items)
    into v_off
    from public.workday_reports r where r.user_id = v_uid and r.day = v_day;

  return jsonb_build_object(
    'day', v_day, 'today', v_today, 'linked', exists (select 1 from public.app_users u where u.user_id = v_uid and u.person_id is not null),
    'profile', v_prof, 'gps_points', v_gps, 'offsite_saved', v_off,
    'done_on_site', v_acts, 'cash_entered', coalesce(v_cash, '[]'::jsonb), 'docs_1c', coalesce(v_onec, '[]'::jsonb),
    'tasks_done', v_done, 'tasks_open', v_open, 'shifts', v_shift, 'site', coalesce(v_site, '{}'::jsonb),
    'found', jsonb_array_length(v_acts) + jsonb_array_length(coalesce(v_cash, '[]'::jsonb)) + jsonb_array_length(coalesce(v_onec, '[]'::jsonb)) + jsonb_array_length(v_done) > 0,
    'planned_before', (select jsonb_build_object('day', r.day, 'next', r.next_text) from public.workday_reports r
                        where r.user_id = v_uid and r.day < v_day and r.day >= v_day - 7 and r.next_text <> '' order by r.day desc limit 1),
    'saved', (select jsonb_build_object('done', r.done_text, 'next', r.next_text, 'help', r.help_text) from public.workday_reports r where r.user_id = v_uid and r.day = v_day));
end $$;

revoke all on function public.workday_facts(jsonb) from public, anon, authenticated;
grant execute on function public.workday_facts(jsonb) to authenticated;

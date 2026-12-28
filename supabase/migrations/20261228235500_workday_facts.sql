-- WORKDAY-HELP (Оля, 28.12.2026: «Подключи и помощника, научи его, чтобы он помогал пользователям… сдавать итоги дня»; «пускай подготовленное вставляет в эти ячейки, но не отправляет»).
-- Что человек сам сделал за день: для помощника Donai и вкладки «Мой день». Только чтение и только о том, кто спрашивает: чужого человека в параметрах нет.
-- Права никому не добавляются: строки журнала проходят ту же проверку audit_entry_ok, что и «Журнал регистрации», касса — acc_view и desk_ok, виды документов один-эс — строку прав этого вида.
-- Отдаёт счётчики и собственные задания человека: ни сумм, ни имён контрагентов. Откат: supabase/ops/workday_facts/rollback.sql

-- Строка прав для вида документа один-эс; null — вид никому отдельно не открыт, такие документы идут одним числом
create or replace function app_private.wd_doc_area(p_meta text) returns text language sql immutable set search_path to '' as $$
  select coalesce(app_private.onec_doc_area(p_meta), case p_meta
    when 'Документ.ЗаказПокупателя' then 'sales.orders'
    when 'Документ.СчетНаОплатуПокупателю' then 'doc.invoice'
    when 'Документ.ТТН' then 'doc.sale'
    when 'Документ.ПриходныйКассовыйОрдер' then 'cash.journal'
    when 'Документ.РасходныйКассовыйОрдер' then 'cash.journal'
    when 'Документ.ПеремещениеТоваров' then 'doc.move'
    when 'Документ.ИнвентаризацияТоваровНаСкладе' then 'doc.count'
    when 'Документ.СписаниеТоваров' then 'doc.writeoff'
    when 'Документ.ЗаявкаНаРасходованиеСредств' then 'doc.spend'
    when 'Документ.АвансовыйОтчет' then 'doc.advance'
    when 'Документ.ПлатежноеПоручениеВходящее' then 'bank.journal'
    when 'Документ.ПлатежноеПоручениеИсходящее' then 'bank.journal'
    when 'Документ.НачислениеЗарплатыВРознице' then 'salary.sheet'
    when 'Документ.АктСверкиВзаиморасчетов' then 'bank.recon' end) $$;

-- Как назвать действие на сайте; null — в итог дня не идёт (вход, свой профиль, сам отчёт, служебное)
create or replace function app_private.wd_act_label(p_tbl text, p_action text) returns text language sql immutable set search_path to '' as $$
  select case
    when p_tbl = 'cash_ops' and p_action = 'update' then 'Касса: исправлены или отменены ордера'
    when p_tbl = 'cash_counts' then 'Касса: пересчитаны деньги'
    when p_tbl = 'cash_handovers' then 'Сдача выручки'
    when p_tbl = 'cash_advance_lines' then 'Касса: авансовые отчёты'
    when p_tbl in ('cash_desks', 'cash_points', 'pos_terminals') then 'Справочник касс и точек: правки'
    when p_tbl = 'spend_requests' and p_action = 'insert' then 'Заявки на расходы: созданы'
    when p_tbl = 'spend_requests' then 'Заявки на расходы: обработаны'
    when p_tbl in ('counterparties', 'counterparty_accounts', 'partner_contracts') then 'Контрагенты: правки в карточках'
    when p_tbl in ('employees', 'employee_rates') then 'Сотрудники: правки в карточках'
    when p_tbl = 'timesheet' then 'Табель: проставлены часы'
    when p_tbl = 'payroll_lines' then 'Зарплата: заполнены строки ведомости'
    when p_tbl = 'payroll_sheets' and p_action = 'approve' then 'Зарплата: утверждены ведомости'
    when p_tbl like 'payroll%' then 'Зарплата: ведомость'
    when p_tbl = 'reconciliation_acts' then 'Акты сверок'
    when p_tbl = 'bank_companies' then 'Организации: правки'
    when p_tbl like 'bank\_%' then 'Банк: разнесены платежи'
    when p_tbl in ('user_access', 'user_scope', 'app_users') then 'Пользователи: настроены права доступа'
    when p_tbl in ('persons', 'person_contacts') then 'Физлица: правки'
    when p_tbl like 'milk%' then 'Молоко: накладные и учёт'
    when p_tbl = 'fleet_shift_stops' then 'Рейс: отмечены доставки'
    when p_tbl = 'fleet_shifts' then 'Рейс: путевой лист'
    when p_tbl like 'fleet%' then 'Автопарк: правки'
    when p_tbl like 'goods%' or p_tbl = 'price_types' then 'Номенклатура и цены: правки'
    when p_tbl like 'sales_order%' then 'Заказы покупателей'
    when p_tbl like 'sales%' or p_tbl = 'route_clients' then 'Торговые и маршруты: правки'
    when p_tbl = 'expense_items' then 'Статьи расходов: правки'
    when p_tbl = 'mail_msgs' then 'Почта фирмы: обработаны письма'
    when p_tbl = 'fop_cash' then 'Наличные чеки ФОП: загрузка'
    when p_tbl = 'feedback' and p_action = 'insert' then 'Замечания по сайту: записаны'
    when p_tbl = 'feedback' then 'Замечания по сайту: разобраны' end $$;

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
begin
  perform app_private.sec_gate();
  if v_uid is null or not app_private.me_active() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if v_day > v_today or v_day < v_today - 7 then raise exception 'bad_day'; end if;   -- те же 7 дней назад, что у «Сдать итог дня»
  v_emp := app_private.wd_my_employee_id();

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

  -- Документы один-эс под своим входом: вид — где он открыт, остальное одним числом (общее число человек и так видит в «Моём дне»)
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

  -- Время на сайте и разделы, где человек был (просмотр, а не дело)
  select jsonb_build_object('min', u.minutes, 'from', to_char(u.first_at at time zone 'Europe/Kyiv', 'HH24:MI'), 'to', to_char(u.last_at at time zone 'Europe/Kyiv', 'HH24:MI'),
           'viewed', coalesce((select jsonb_object_agg(r.key, r.value) from (select key, value from jsonb_each(coalesce(u.routes, '{}'::jsonb)) where jsonb_typeof(value) = 'number' and value::text::numeric >= 2 order by value::text::numeric desc limit 8) r), '{}'::jsonb))
    into v_site from public.user_activity u where u.user_id = v_uid and u.day = v_day;

  return jsonb_build_object(
    'day', v_day, 'today', v_today, 'linked', exists (select 1 from public.app_users u where u.user_id = v_uid and u.person_id is not null),
    'done_on_site', v_acts, 'cash_entered', coalesce(v_cash, '[]'::jsonb), 'docs_1c', coalesce(v_onec, '[]'::jsonb),
    'tasks_done', v_done, 'tasks_open', v_open, 'shifts', v_shift, 'site', coalesce(v_site, '{}'::jsonb),
    'found', jsonb_array_length(v_acts) + jsonb_array_length(coalesce(v_cash, '[]'::jsonb)) + jsonb_array_length(coalesce(v_onec, '[]'::jsonb)) + jsonb_array_length(v_done) > 0,
    'planned_before', (select jsonb_build_object('day', r.day, 'next', r.next_text) from public.workday_reports r
                        where r.user_id = v_uid and r.day < v_day and r.day >= v_day - 7 and r.next_text <> '' order by r.day desc limit 1),
    'saved', (select jsonb_build_object('done', r.done_text, 'next', r.next_text, 'help', r.help_text) from public.workday_reports r where r.user_id = v_uid and r.day = v_day));
end $$;

revoke all on function app_private.wd_doc_area(text), app_private.wd_act_label(text, text) from public, anon, authenticated;
revoke all on function public.workday_facts(jsonb) from public, anon, authenticated;
grant execute on function public.workday_facts(jsonb) to authenticated;

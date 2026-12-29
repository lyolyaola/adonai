// Выдуманные люди и данные для «Кто сколько работает». Возвращает SQL; годится и для пустого шаблона, и для базы стенда (люди уже есть).
export const u = (x) => `00000000-0000-0000-0000-0000000000${x}`;
export const EMP = { dima: 9501, plant: 9502, off: 9503, sheet: 9504 };
export const seed = ({ today, d }) => {   // d — рабочий день внутри месяца, за который заносим
  const at = (day, t) => `'${day} ${t}'::timestamp at time zone 'Europe/Kyiv'`;
  let n = 0; const doc = (day, t, uid, meta = "РеализацияТоваровУслуг", removed = false) => `insert into public.onec_raw(meta, id, kind, data, doc_at, removed, at) values ('Документ.${meta}', 'wb-${++n}', 'doc', '{"Ответственный":"Справочник.Пользователи:${uid}"}'::jsonb, ${at(day, t)}, ${removed}, now());`;
  return `set session_replication_role = replica;
insert into public.persons(id, full_name, created_at, updated_at) overriding system value values (9501, 'Гаврило Тестовий', now(), now()), (9503, 'Офіс Тестовий', now(), now());
insert into public.employees(id, full_name, person_id, position) overriding system value values (9501, 'Гаврило Тестовий', 9501, 'Оператор'), (9502, 'Завод Тестовий', null, 'Апаратник'), (9503, 'Офіс Тестовий', 9503, ''), (9504, 'Табель Тестовий', null, 'Комірник');
update public.app_users set person_id = 9501 where user_id = '${u("c1")}'; update public.app_users set person_id = 9503 where user_id = '${u("b1")}';
${[["l-own", "Гаврило Т."], ["l-other", "Оксана Т."], ["l-emp", "Завод Т."], ["l-free", "Без карточки"], ["l-owner", "Хозяйка"]].map(([i, nm]) => `insert into public.onec_raw(meta, id, kind, data, removed, at) values ('Справочник.Пользователи', '${i}', 'ref', '{"Наименование":"${nm}"}'::jsonb, false, now());`).join("\n")}
insert into public.employee_1c_links(onec_user_id, onec_user_name, employee_id, user_id) values ('l-own', 'Гаврило Т.', 9501, '${u("c1")}'), ('l-other', 'Оксана Т.', 9501, '${u("c1")}'), ('l-emp', 'Завод Т.', 9502, null), ('l-free', 'Без карточки', null, null), ('l-owner', 'Хозяйка', null, '${u("a1")}');
${[doc(d, "08:10", "l-own"), doc(d, "08:50", "l-other"), doc(d, "09:05", "l-other", "ПриходныйКассовыйОрдер"), doc(d, "02:00", "l-other"), doc(d, "09:30", "l-other", "ТТН", true), doc(d, "10:00", "l-emp"), ...Array.from({ length: 9 }, (_, i) => doc(d, `1${i % 3}:1${i}`, "l-free")), doc(d, "23:30", "l-owner")].join("\n")}
insert into public.user_activity(user_id, day, minutes, first_at, last_at, routes) values ('${u("c1")}', '${d}', 42, ${at(d, "08:00")}, ${at(d, "12:00")}, '{}'), ('${u("a1")}', '${d}', 125, ${at(d, "09:00")}, ${at(d, "18:00")}, '{}');
insert into public.audit_log(at, user_id, action, section) values (${at(d, "10:00")}, '${u("c1")}', 'insert', 'cash'), (${at(d, "11:00")}, '${u("c1")}', 'update', 'cash'), (${at(d, "11:00")}, '${u("a1")}', 'login', 'login');
insert into public.timesheet(employee_id, day, hours, night) values (9502, '${d}', 8, 4), (9504, '${d}', 7.5, 0);
insert into public.office_shifts(user_id, employee_id, started_at, ended_at, ended_by) values ('${u("b1")}', 9503, ${at(d, "09:00")}, ${at(d, "17:30")}, 'self');
insert into public.exchange_1c_log(at, kind, mode, filename, bytes, ok, note) values (${at(d, "19:05")}, 'catalog', 'json', 'тест', 1, true, 'Итог (doc): видов с данными 5, снято 0');
insert into public.workday_reports(day, user_id, employee_id, done_text, offsite_items, offsite_minutes) values
 ('${d}', '${u("c1")}', 9501, 'готово', '[{"cat":"calls","mins":40,"note":"секретна нотатка"},{"cat":"trips","mins":60,"note":""},{"cat":"calls","mins":20,"note":""}]', 120),
 ('${d}', '${u("b1")}', null, 'готово', '[{"cat":"other_apps","mins":45,"note":""}]', 45), ('${d}', '${u("a1")}', null, 'готово', '[]', 0);
set session_replication_role = origin;`; };

// Выдуманные люди для «Подразделений». Возвращает SQL; d — день внутри месяца, prev — день прошлого месяца.
export const u = (x) => `00000000-0000-0000-0000-0000000000${x}`;
export const seed = ({ d, prev }) => {
  const m = d.slice(0, 8) + "01", day = Number(d.slice(8)), marks = (o) => Array.from({ length: new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0)).getUTCDate() }, (_, i) => o[i + 1] || ".").join("");
  const rows = [["Офис", "accounting", "Бухгалтер Тестова", "Бухгалтер", "none", ""], ["Маршрут А", "retail", "Водій Тестовий", "Экспедитор", "h", marks({ [day]: "8", 1: day === 1 ? "8" : "A" })],
    ["Маршрут А", "retail", "Подвійний Тест", "Экспедитор", "h", marks({ [day]: "8" })], ["Маршрут А", "retail", "Подвійний Тест", "грузчик", "h", marks({ [day]: "8" })],
    ["Маршрут Б", "retail", "Ще не вийшов", "Экспедитор", "h", marks({})], ["Офис", "retail", "Офісна Роздріб", "Бухгалтер", "none", ""],
    ["склад", "sales", "Складська Тест", "Кладовщик", "shift", marks({ [day]: "1" })], ["Офис", "admin", "Стара Назва", "Кассир", "none", "", 9604]];
  const pd = (n, who, wh, a, b, posted = true, removed = false) => `insert into public.onec_raw(meta, id, kind, data, doc_at, removed, at) values ('Документ.НачислениеЗарплатыВРознице', 'wf-${n}', 'doc', '{"Сотрудник":"Справочник.ФизическиеЛица:${who}","Склад":"${wh && "Справочник.Склады:" + wh}","ДатаНачала":"${a}T00:00:00","ДатаОкончания":"${b}T00:00:00","Проведен":${posted},"СуммаНачислено":98765}', '${b} 12:00'::timestamp at time zone 'Europe/Kyiv', ${removed}, now());`;
  return `set session_replication_role = replica;
insert into public.employees(id, full_name, position, dept, in_timesheet) overriding system value values (9601, 'Заводська Тест', 'Фасувальник', 'Производство', true), (9602, 'Нічна Тест', null, 'Производство', true), (9603, 'Продавець Арт''єм', null, 'Производство', false), (9604, 'Нова Назва', null, 'Офис', false);
insert into public.timesheet(employee_id, day, hours, night) values (9601, '${prev}', 8, 0), (9602, '${prev}', 4, 8);
insert into public.onec_raw(meta, id, kind, data, removed, at) values ('Справочник.ФизическиеЛица', 'wp1', 'cat', '{"Наименование":"Продавець Арт\`єм"}', false, now()), ('Справочник.ФизическиеЛица', 'wp2', 'cat', '{"Наименование":"Продавець Друга"}', false, now()),
 ('Справочник.Склады', 'wg', 'cat', '{"Наименование":"Напрямок Тест","Родитель":null}', false, now()), ('Справочник.Склады', 'ws1', 'cat', '{"Наименование":"Точка 1","Родитель":"Справочник.Склады:wg"}', false, now()), ('Справочник.Склады', 'ws2', 'cat', '{"Наименование":"Точка 2","Родитель":"Справочник.Склады:wg"}', false, now());
${[pd(1, "wp1", "ws1", d, d), pd(2, "wp1", "ws2", d, d), pd(3, "wp2", "ws1", prev, d), pd(4, "wp2", "ws1", d, d, false), pd(5, "wp2", "ws1", d, d, true, true), pd(6, "wp1", "", prev, d)].join("\n")}
select app_private.staff_sheet_put('${JSON.stringify({ month: m, read_at: d + "T10:00:00Z", rows }).replace(/'/g, "''")}');
set session_replication_role = origin;`; };

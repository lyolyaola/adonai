// Выдуманные данные: подразделение «Тест-цех», поступления и авансовый отчёт. cur и prev — месяцы ГГГГ-ММ.
export const u = (x) => `00000000-0000-0000-0000-0000000000${x}`;
const ref = (k, i) => `Справочник.${k}:${i}`; export const DEPT = ref("Подразделения", "d-1"), OTHER = ref("Подразделения", "d-2");
const ln = (s, p, t, nds) => ({ Сумма: s, СуммаНДС: nds || 0, Подразделение: p, Содержание: t });
// id, вид, день, месяц, шапка, поставщик, таблицы, прочее
const R = "Документ.ПоступлениеТоваровУслуг", A = "Документ.АвансовыйОтчет";
export const DOCS = (cur, prev) => [
  ["r1", R, prev + "-02", DEPT, "c-1", { "ТЧ.Услуги": [ln("1000", DEPT, "насос"), ln("500", DEPT, "монтаж")] }],
  ["r2", R, prev + "-05", OTHER, "c-2", { "ТЧ.Услуги": [ln("200", DEPT, "доставка"), ln("7777", OTHER, "чужая строка")] }],
  ["r3", R, prev + "-06", DEPT, "c-2", { "ТЧ.Услуги": [ln("50", null, "строка без подразделения"), ln("9999", OTHER, "чужая строка")] }],
  ["r4", R, cur + "-01", DEPT, "c-1", { "ТЧ.Товары": [ln("100", null, "товар", "20")] }, { СуммаВключаетНДС: "false" }],
  ["r5", R, cur + "-01", DEPT, "c-1", { "ТЧ.Услуги": [ln("60", DEPT, "налог внутри", "10")] }, { СуммаВключаетНДС: "true" }],
  ["a1", A, prev + "-07", null, null, { "ТЧ.Прочее": [ln("30", DEPT, "топливо")], "ТЧ.ОплатаПоставщикам": [ln("5000", DEPT, "оплата поставщику, не затрата")] }, { ФизЛицо: ref("ФизическиеЛица", "f-1") }],
  ["x1", R, prev + "-08", DEPT, "c-1", { "ТЧ.Услуги": [ln("400", DEPT, "не проведён")] }, { Проведен: false }],
  ["x2", R, prev + "-08", DEPT, "c-1", { "ТЧ.Услуги": [ln("400", DEPT, "удалён")] }, { ПометкаУдаления: true }],
  ["x3", R, prev + "-08", DEPT, "c-1", { "ТЧ.Услуги": [ln("400", DEPT, "убран из один-эс")] }, { _rem: true }],
  ["x4", R, "2024-12-31", DEPT, "c-1", { "ТЧ.Услуги": [ln("400", DEPT, "раньше начала")] }],
  ["x5", "Документ.ЗаявкаНаРасходованиеСредств", prev + "-01", DEPT, "c-1", { "ТЧ.РасшифровкаПлатежа": [ln("1500", DEPT, "заявка на r1")] }],
  ["x6", "Документ.РасходныйКассовыйОрдер", prev + "-03", DEPT, "c-1", { "ТЧ.РасшифровкаПлатежа": [ln("1500", DEPT, "оплата r1")] }]];
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
export const seed = ({ cur, prev, main = "total", title = "Затраты: Тест-цех" }) => `set session_replication_role = replica;
delete from public.onec_raw where id ~ '^(r|a|x|c|d|f)-?[0-9]$'; delete from app_private.dept_home;
delete from public.onec_orgs where code_1c = 'DHORG';
insert into public.onec_orgs(code_1c, company_id, name, deleted) select 'DHORG', id, 'ТОВ Тест', false from public.bank_companies order by id limit 1;
insert into app_private.dept_home(id, dept, title, since, main) values (1, ${q(DEPT)}, ${q(title)}, '2025-01-01', ${q(main)});
${[["Контрагенты", "c-1", "ТОВ Приклад"], ["Контрагенты", "c-2", "ФОП Зразок <b>"], ["ФизическиеЛица", "f-1", "Людина Тест"]].map(([k, i, n]) => `insert into public.onec_raw(meta, id, kind, data, removed) values (${q("Справочник." + k)}, ${q(i)}, 'ref', ${q(JSON.stringify({ Наименование: n }))}, false);`).join("\n")}
${DOCS(cur, prev).map(([id, m, d, hd, cp, tabs, x = {}]) => { const { _rem, ...e } = x; return `insert into public.onec_raw(meta, id, kind, data, doc_at, removed) values (${q(m)}, ${q(id)}, 'doc', ${q(JSON.stringify({ Номер: "Т-" + id, Дата: d + "T10:00:00", Проведен: true, ПометкаУдаления: false, Подразделение: hd, Контрагент: cp && ref("Контрагенты", cp), Организация: ref("Организации", "DHORG"), СуммаВключаетНДС: "true", Комментарий: "", ...tabs, ...e }))}, timestamp '${d} 10:00' at time zone 'Europe/Kyiv', ${!!_rem});`; }).join("\n")}
set session_replication_role = origin;`;
// прошлый месяц: 1500 + 200 + 50 + 30; текущий: 120 + 60
export const WANT = { sum: 1960, n: 6, prev: 1780, cur: 180 };

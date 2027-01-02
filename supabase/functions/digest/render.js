// Утренняя сводка: счётчики -> письмо (тема, HTML, текст). Чистая функция: без сети, без ключей, без базы.
// В письме только то, что пришло в data: счётчики, статусы, названия юрлиц и короткий текст выпусков.
const L = {
  ru: { loc: "ru-RU", subj: "Адонай: сводка за {d}", hi: "Сводка за {d}", a: "Требует внимания", y: "Вчера", n: "Что нового", none: "Новых событий нет.", calm: "Срочных дел нет.",
    fix: "нужно восстановить", part: "данные неполные", nodata: "нет данных: источник ещё не обновился", foot: "Письмо собрал и отправил автоматически агент (программа) сайта Адонай. Подробности видны после входа.", off: "Отключить письма", open: "Открыть Адонай",
    warn: "Часть данных за вчера ещё не дошла, такие строки помечены.", fop: "все ФОП", late: "просрочено {n}", cash: "приход {in}, расход {out}, перемещения {move}" },
  uk: { loc: "uk-UA", subj: "Адонай: зведення за {d}", hi: "Зведення за {d}", a: "Потребує уваги", y: "Учора", n: "Що нового", none: "Нових подій немає.", calm: "Термінових справ немає.",
    fix: "потрібно відновити", part: "дані неповні", nodata: "немає даних: джерело ще не оновилося", foot: "Лист зібрав і надіслав автоматично агент (програма) сайту Адонай. Подробиці видно після входу.", off: "Вимкнути листи", open: "Відкрити Адонай",
    warn: "Частина даних за вчора ще не надійшла, такі рядки позначено.", fop: "усі ФОП", late: "прострочено {n}", cash: "прихід {in}, витрата {out}, переміщення {move}" },
  en: { loc: "en-GB", subj: "Adonai: summary for {d}", hi: "Summary for {d}", a: "Needs attention", y: "Yesterday", n: "What's new", none: "No new events.", calm: "Nothing urgent.",
    fix: "needs restoring", part: "data incomplete", nodata: "no data: the source has not updated yet", foot: "This email was put together and sent automatically by the Adonai site agent (a program). Details open after sign-in.", off: "Turn off these emails", open: "Open Adonai",
    warn: "Some of yesterday's data has not arrived yet; those lines are marked.", fop: "all FOPs", late: "{n} overdue", cash: "in {in}, out {out}, transfers {move}" }
};
// строка: [раздел сайта (null — журнала на сайте нет, строка без ссылки), есть ли там отбор за день, ru, uk, en]
const K = {
  bank: ["bank/all", 1, "Банк, операций", "Банк, операцій", "Bank operations"], cash: ["cash", 1, "Касса", "Каса", "Cash desk"], handover: ["handover", 0, "Сдачи выручки", "Здачі виручки", "Cash handovers"],
  "doc.receipt": ["receipts", 1, "Поступление товаров и услуг", "Надходження товарів і послуг", "Goods receipts", "main"], "doc.receipt_ntt": ["receipts", 1, "Поступление в НТТ", "Надходження в НТТ", "Receipts at shops", "ntt"],
  "doc.receipt_proc": ["receipts", 1, "Поступление из переработки", "Надходження з переробки", "Receipts from processing", "proc"], "doc.sale": ["sales", 1, "Реализация", "Реалізація", "Sales documents", "sale"],
  "doc.ret": ["sales", 1, "Возврат от покупателя", "Повернення від покупця", "Customer returns", "ret"], "doc.retsup": ["receipts", 1, "Возврат поставщику", "Повернення постачальнику", "Returns to suppliers", "retsup"],
  "doc.retntt": ["receipts", 1, "Возврат поставщику из НТТ", "Повернення постачальнику з НТТ", "Shop returns to suppliers", "retntt"], milk: ["milk", 0, "Накладные на молоко", "Накладні на молоко", "Milk waybills"],
  doc_wait: [null, 0, "Ещё не пришли из один-эс, видов документов", "Ще не надійшли з один-ес, видів документів", "Not yet received from 1C, document types"],
  trips: ["trips", 1, "Путевые листы", "Шляхові листи", "Trip sheets"], trips_my: ["trips", 0, "Мои рейсы", "Мої рейси", "My trips"], orders: ["sales", 1, "Заказы", "Замовлення", "Orders", "order"],
  spend_new: ["spend", 0, "Новые заявки на расходы", "Нові заявки на витрати", "New spend requests"], spend_my_ok: ["spend", 0, "Моих заявок одобрено", "Моїх заявок схвалено", "My requests approved"],
  spend_my_no: ["spend", 0, "Моих заявок отклонено", "Моїх заявок відхилено", "My requests declined"], tasks_new: ["tasks", 0, "Новые задания мне", "Нові завдання мені", "New tasks for me"],
  bank_stale: ["bank", 0, "Выписки не обновились, организаций", "Виписки не оновилися, організацій", "Statements not updated, companies"], token: ["bank", 0, "Нужен токен банка", "Потрібен токен банку", "Bank token needed"],
  limit: ["bank", 0, "ФОП у лимита (95% и выше)", "ФОП біля ліміту (95% і вище)", "FOPs near the limit (95%+)"], recon: ["reconcile", 0, "Несогласованные акты сверок", "Непогоджені акти звірок", "Unagreed reconciliation acts"],
  ledger: ["ledger", 0, "Расхождения утренней сверки, организаций", "Розбіжності ранкової звірки, організацій", "Morning check: companies with discrepancies"], seq: ["ledger", 0, "Проводки: порядок нарушен", "Проводки: порядок порушено", "Ledger entries: out of sequence"], cash_auto: ["cash", 0, "Непроверенные автооперации кассы", "Неперевірені автооперації каси", "Unchecked automatic cash entries"],
  handover_wait: ["handover", 0, "Непринятые сдачи выручки", "Неприйняті здачі виручки", "Handovers not received yet"], milk_check: ["milk", 0, "Молоко: расхождения с один-эс", "Молоко: розбіжності з один-ес", "Milk: mismatches with 1C"],
  trips_open: ["trips", 0, "Незакрытые путевые листы", "Незакриті шляхові листи", "Trip sheets still open"], trips_wait: ["trips", 0, "Путевые листы ждут приёмки", "Шляхові листи чекають приймання", "Trip sheets to accept"],
  advance_my: ["trips", 0, "Мой подотчёт: открытых выдач", "Мій підзвіт: відкритих видач", "My open cash advances"],
  spend_wait: ["spend", 0, "Заявки ждут решения", "Заявки чекають рішення", "Requests awaiting a decision"], spend_pay: ["spend", 0, "Одобренные заявки к оплате", "Схвалені заявки до оплати", "Approved requests to pay"],
  tasks: ["tasks", 0, "Мои открытые задания", "Мої відкриті завдання", "My open tasks"], feedback: ["feedback", 0, "Непрочитанные «Замечания»", "Непрочитані «Зауваження»", "Unread feedback"], users: ["users", 0, "Запросы доступа и паролей", "Запити доступу й паролів", "Access and password requests"]
};
export const KEYS = Object.keys(K);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fill = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]);
const line1 = (s) => String(s).replace(/[\u0000-\u001f\u2028\u2029]+/g, " ").trim();

// Мелко справа внизу: ссылка на сайт и, у кого Telegram не подключён (решает база, только сотрудники), напоминание о нём
const SIDE = { ru: ["Сайт Адонай", "Фото служебных и чеков прикрепляйте на сайте, в Telegram пока только текстовые сообщения. Подключить Telegram: «Профиль»"], uk: ["Сайт Адонай", "Фото службових і чеків прикріплюйте на сайті, у Telegram поки лише текстові повідомлення. Підключити Telegram: «Профіль»"], en: ["Adonai site", "Attach photos of notes and receipts on the site, Telegram takes only text for now. Connect Telegram: Profile"] };
export function side(lang, site, tip, link = true) {
  const w = SIDE[lang] || SIDE.ru, base = String(site).replace(/\/+$/, "") + "/", a = [...(link ? [[w[0], base]] : []), ...(tip ? [[w[1], base + "#/profile"]] : [])];
  return a.length ? { html: `<p style="margin:14px 0 0;text-align:right;font-size:11px;line-height:1.5;color:#5b6675">${a.map(([t, u]) => `<a href="${esc(u)}" style="color:#5b6675">${esc(t)}</a>`).join("<br>")}</p>`, text: "\n\n" + a.map(([t, u]) => `${t}: ${u}`).join("\n") } : { html: "", text: "" };
}

export function render(data, lang, site, tip = false) {
  const l = L[lang] ? lang : "ru", w = L[l], at = { ru: 2, uk: 3, en: 4 }[l];
  const day = new Date(data.day + "T12:00:00Z").toLocaleDateString(w.loc, { day: "numeric", month: "long", timeZone: "UTC" });
  const base = String(site).replace(/\/+$/, "") + "/";
  const href = (k) => base + "#/" + K[k][0] + (K[k][1] ? "?d=" + data.day + (K[k][5] ? "&k=" + K[k][5] : "") : "");
  const val = (x) => {
    if (x.k === "seq") return [w.fix, true];
    if (x.k === "doc_wait") return [String(x.n), true];
    if (x.stale && !x.n) return [w.nodata, true];
    let v = String(x.n);
    if (x.k === "cash") v = fill(w.cash, x);
    if (x.k === "bank" && Array.isArray(x.by) && x.by.length > 1) v += " (" + x.by.map((b) => (b.fop ? w.fop : line1(b.name)) + " " + b.n).join(", ") + ")";
    if (x.late) v += ", " + fill(w.late, { n: x.late });
    return [v + (x.stale ? ", " + w.part : ""), !!x.stale];
  };
  const known = (a) => (a || []).filter((x) => K[x.k]);        // незнакомая строка не попадёт в письмо
  const ys = known(data.y), as = known(data.a), ns = (data.n || []).map((x) => line1(x[l] || x.ru || "")).filter(Boolean);
  const stale = ys.concat(as).some((x) => x.stale), empty = !ys.length && !as.length && !ns.length;
  const row = (x) => { const [v, s] = val(x); return `<tr><td style="padding:5px 12px 5px 0;border-bottom:1px solid #eceff3">${K[x.k][0] ? `<a href="${esc(href(x.k))}" style="color:#1f4fd8;text-decoration:none">${esc(K[x.k][at])}</a>` : esc(K[x.k][at])}</td><td align="right" style="padding:5px 0;border-bottom:1px solid #eceff3;${v.length < 24 ? "white-space:nowrap;" : ""}color:${s ? "#9a5b00" : "#17202e"}">${esc(v)}</td></tr>`; };
  const box = (t, inner) => `<h2 style="margin:16px 0 4px;font-size:14px;color:#17202e">${esc(t)}</h2>${inner}`;
  const tbl = (r) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px;line-height:1.35">${r.map(row).join("")}</table>`;
  const p = (t, c) => `<p style="margin:4px 0;font-size:14px;color:${c || "#5b6675"}">${esc(t)}</p>`;
  const html = `<!doctype html><html lang="${l}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(fill(w.subj, { d: day }))}</title></head>` +
    `<body style="margin:0;background:#f4f6f9;font-family:Arial,Helvetica,sans-serif"><div style="max-width:560px;margin:0 auto;padding:14px 16px;background:#ffffff">` +
    `<h1 style="margin:0;font-size:17px;color:#17202e">${esc(fill(w.hi, { d: day }))}</h1>` + (stale ? p(w.warn, "#9a5b00") : "") + (empty ? p(w.none) : "") +
    (as.length ? box(w.a, tbl(as)) : empty ? "" : box(w.a, p(w.calm))) + (ys.length ? box(w.y, tbl(ys)) : "") + (ns.length ? box(w.n, ns.map((x) => p(x, "#17202e")).join("")) : "") +
    `<p style="margin:16px 0 0;font-size:12px;color:#5b6675">${esc(w.foot)} <a href="${esc(base)}" style="color:#1f4fd8">${esc(w.open)}</a> · <a href="${esc(base)}#/profile" style="color:#1f4fd8">${esc(w.off)}</a></p>${side(l, site, tip, false).html}</div></body></html>`;
  const tl = (x) => `- ${K[x.k][at]}: ${val(x)[0]}`;
  const text = [fill(w.hi, { d: day }), stale ? w.warn : "", empty ? w.none : "", as.length ? `\n${w.a}\n${as.map(tl).join("\n")}` : empty ? "" : `\n${w.a}\n${w.calm}`, ys.length ? `\n${w.y}\n${ys.map(tl).join("\n")}` : "",
    ns.length ? `\n${w.n}\n${ns.map((x) => "- " + x).join("\n")}` : "", `\n${w.foot}\n${w.open}: ${base}\n${w.off}: ${base}#/profile`].filter(Boolean).join("\n") + side(l, site, tip, false).text;
  return { subject: fill(w.subj, { d: day }), html, text };
}

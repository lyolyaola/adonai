// Личный кабинет сотрудника (assets/cabinet.js):
// зарплата и прозрачная расшифровка «откуда что берётся» (включая черновик, полную раскладку налогов и ЕСВ под раскрывающимся пунктом),
// календарный табель и путевые листы, личные документы (просмотр + загрузка фото/PDF с телефона), подотчёт и вопросы по расчёту.
// Строгий CSP: в разметке нет inline style="" и inline onclick="".
(function () {
  const BUCKET = "employee-docs";
  const DOC_KINDS = [
    ["passport", "Паспорт / ID-карта", "Паспорт / ID-картка", "Passport / ID card"],
    ["inn", "РНОКПП (ИНН)", "РНОКПП (ІПН)", "Tax ID (RNOKPP)"],
    ["medbook", "Медкнижка", "Медкнижка", "Medical book"],
    ["driver_license", "Водительское удостоверение", "Посвідчення водія", "Driver license"],
    ["contract", "Трудовой договор", "Трудовий договір", "Employment contract"],
    ["fop_reg", "Документы ФОП", "Документи ФОП", "FOP documents"],
    ["order", "Приказ", "Наказ", "HR order"],
    ["certificate", "Справка", "Довідка", "Certificate"],
    ["other", "Другой документ", "Інший документ", "Other document"]
  ];
  const CASH_LABEL = {
    salary: ["Выплата зарплаты", "Виплата зарплати", "Salary payout"],
    accountable: ["Выдача под отчёт", "Видача під звіт", "Cash advance"],
    accountable_return: ["Возврат подотчёта", "Повернення підзвіту", "Advance return"],
    loan_out: ["Выдача займа", "Видача позики", "Loan issued"],
    loan_return: ["Возврат займа", "Повернення позики", "Loan repayment"]
  };
  const SPEND_STATUS = {
    draft: ["Черновик", "Чернетка", "Draft", "idle"],
    pending: ["На одобрении", "На погодженні", "Pending", "wait"],
    approved: ["Одобрена", "Погоджена", "Approved", "ok"],
    sent: ["Отправлена в банк", "Відправлена в банк", "Sent to bank", "info"],
    paid: ["Оплачена", "Оплачена", "Paid", "ok"],
    rejected: ["Отклонена", "Відхилена", "Rejected", "bad"],
    cancelled: ["Отменена", "Скасована", "Cancelled", "idle"]
  };
  const Q_TOPICS = [
    ["salary", "Зарплата и начисления", "Зарплата та нарахування", "Salary & accruals"],
    ["timesheet", "Табель и смены", "Табель та зміни", "Timesheet & shifts"],
    ["documents", "Документы", "Документи", "Documents"],
    ["advance", "Подотчёт и авансы", "Підзвіт та аванси", "Advances"],
    ["other", "Другое", "Інше", "Other"]
  ];

  const UA_M = ["січня", "лютого", "березня", "квітня", "травня", "червня", "липня", "серпня", "вересня", "жовтня", "листопада", "грудня"];
  const UA_MN = ["січень", "лютий", "березень", "квітень", "травень", "червень", "липень", "серпень", "вересень", "жовтень", "листопад", "грудень"];

  function uaWords(sum) {
    const ones = [["", "один", "два", "три", "чотири", "п'ять", "шість", "сім", "вісім", "дев'ять"],
                  ["", "одна", "дві", "три", "чотири", "п'ять", "шість", "сім", "вісім", "дев'ять"]];
    const teens = ["десять", "одинадцять", "дванадцять", "тринадцять", "чотирнадцять", "п'ятнадцять", "шістнадцять", "сімнадцять", "вісімнадцять", "дев'ятнадцять"];
    const tens = ["", "", "двадцять", "тридцять", "сорок", "п'ятдесят", "шістдесят", "сімдесят", "вісімдесят", "дев'яносто"];
    const hund = ["", "сто", "двісті", "триста", "чотириста", "п'ятсот", "шістсот", "сімсот", "вісімсот", "дев'ятсот"];
    const form = (n, f) => { const a = n % 100, b = n % 10; return a >= 11 && a <= 19 ? f[2] : b === 1 ? f[0] : b >= 2 && b <= 4 ? f[1] : f[2]; };
    const tri = (n, fem) => { const w = [hund[Math.floor(n / 100)]], r = n % 100; if (r >= 10 && r < 20) w.push(teens[r - 10]); else { w.push(tens[Math.floor(r / 10)]); w.push(ones[fem ? 1 : 0][r % 10]); } return w.filter(Boolean).join(" "); };
    const cents = Math.round(Number(sum || 0) * 100), g = Math.floor(cents / 100), k = cents % 100;
    const parts = [], mil = Math.floor(g / 1e6), th = Math.floor(g / 1000) % 1000, rest = g % 1000;
    if (mil) parts.push(tri(mil, false), form(mil, ["мільйон", "мільйони", "мільйонів"]));
    if (th) parts.push(tri(th, true), form(th, ["тисяча", "тисячі", "тисяч"]));
    if (rest || !g) parts.push(rest ? tri(rest, true) : "нуль");
    const txt = parts.join(" ") + " " + form(g, ["гривня", "гривні", "гривень"]) + " " + String(k).padStart(2, "0") + " " + form(k, ["копійка", "копійки", "копійок"]);
    return txt.charAt(0).toUpperCase() + txt.slice(1);
  }
  const uaMoney = (v) => (Math.round(Number(v || 0) * 100) / 100).toLocaleString("uk-UA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const uaDate = (iso) => { if (!iso) return ""; const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number); return `${d} ${UA_M[m - 1]} ${y} р.`; };
  const uaHrs = (v) => String(Math.round(Number(v || 0) * 100) / 100).replace(".", ",");

  function makeT(lang) {
    const idx = lang === "uk" ? 1 : lang === "en" ? 2 : 0;
    const loc = lang === "uk" ? "uk-UA" : lang === "en" ? "en-GB" : "ru-RU";
    const dec = lang === "en" ? "." : ",";
    const tr = (ru, uk, en, vars) => {
      let s = idx === 1 ? (uk || ru) : idx === 2 ? (en || ru) : ru;
      if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll("{" + k + "}", String(v));
      return s;
    };
    const kindLabel = (k) => {
      const f = DOC_KINDS.find((x) => x[0] === k);
      return f ? f[idx + 1] : k;
    };
    const topicLabel = (k) => {
      const f = Q_TOPICS.find((x) => x[0] === k);
      return f ? f[idx + 1] : k;
    };
    const cashLabel = (k) => {
      const f = CASH_LABEL[k];
      return f ? f[idx] : k;
    };
    const spendSt = (k) => {
      const f = SPEND_STATUS[k];
      return f ? [f[idx], f[3]] : [k || "", "idle"];
    };
    return { tr, idx, loc, dec, kindLabel, topicLabel, cashLabel, spendSt };
  }

  function ymNow() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  }
  function shiftMonth(m, delta) {
    const [y, mo] = m.split("-").map(Number);
    const d = new Date(y, mo - 1 + delta, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  }
  function fmtMonth(m, loc) {
    const [y, mo] = m.split("-").map(Number);
    const s = new Date(y, mo - 1, 1).toLocaleDateString(loc, { month: "long", year: "numeric" });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  function fmtShortMonth(m, loc) {
    const [y, mo] = m.split("-").map(Number);
    const s = new Date(y, mo - 1, 1).toLocaleDateString(loc, { month: "short" }).replace(/\.$/, "");
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  function fmtDate(iso) {
    if (!iso) return "";
    const p = String(iso).slice(0, 10).split("-");
    return p.length === 3 ? `${p[2]}.${p[1]}.${p[0]}` : String(iso);
  }
  function fmtDateTime(iso, loc) {
    if (!iso) return "";
    return new Date(iso).toLocaleString(loc, { timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  function fmtHrs(v, dec) {
    const n = Number(v) || 0;
    return n ? String(Math.round(n * 100) / 100).replace(".", dec) : "0";
  }
  function initials(name) {
    const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    return (parts.slice(0, 2).map((x) => x[0]).join("") || "?").toUpperCase();
  }
  function safeFileName(name) {
    const clean = String(name || "document").replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
    return (clean || "document").slice(0, 80);
  }
  function daysUntil(iso) {
    if (!iso) return null;
    const t = new Date(String(iso).slice(0, 10) + "T12:00:00");
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0);
    return Math.round((t - today) / 86400000);
  }

  function printActWindow(act, esc, toast, tr) {
    const w = window.open("", "_blank");
    if (!w) { toast(tr("Разрешите всплывающие окна, чтобы напечатать.", "Дозвольте спливаючі вікна, щоб надрукувати.", "Allow pop-ups to print.")); return; }
    const mm = Number(String(act.month).slice(5, 7)), yy = String(act.month).slice(0, 4);
    const no = `${String(mm).padStart(2, "0")}${yy.slice(2)}-${act.e}`;
    const cu = act.customer;
    const line = (px) => `<span class="line" style="min-width:${px || 150}px">&nbsp;</span>`;
    const svc = (act.service || "Послуги згідно з договором") + (act.position ? ` (${act.position})` : "");
    const nk = Number(act.night_k) || 1.2, rows = [];
    if (act.split) rows.push([`${svc} за ${UA_MN[mm - 1]} ${yy} р.`, "послуга", "1", uaMoney(act.sum), uaMoney(act.sum)]);
    else {
      if (Number(act.hours)) rows.push([`${svc}, денні години`, "год", uaHrs(act.hours), uaMoney(act.rate), uaMoney(act.base)]);
      if (Number(act.night)) rows.push([`${svc}, нічні години (×${String(nk).replace(".", ",")})`, "год", uaHrs(act.night), uaMoney(Number(act.rate) * nk), uaMoney(act.night_pay)]);
      const ex = Number(act.bonus || 0) + Number(act.vacation || 0);
      if (ex) rows.push(["Додаткова винагорода згідно з договором", "послуга", "1", uaMoney(ex), uaMoney(ex)]);
      const diff = Math.round((Number(act.sum) - Number(act.base || 0) - Number(act.night_pay || 0) - ex) * 100) / 100;
      if (Math.abs(diff) >= 0.01) rows.push(["Інше згідно з договором", "послуга", "1", uaMoney(diff), uaMoney(diff)]);
    }
    const ctr = act.contract_no ? `№ ${esc(act.contract_no)}${act.contract_on ? ` від ${esc(uaDate(act.contract_on))}` : ""}` : `№ ${line(60)} від ${line(110)}`;
    w.document.write(`<!doctype html><html lang="uk"><head><meta charset="utf-8"><title>Акт № ${esc(no)}</title><style>
      body{font:12px/1.45 Arial,sans-serif;color:#000;margin:20px;max-width:760px}h1{font-size:15px;margin:0 0 10px;text-align:center}p{margin:6px 0}
      table{border-collapse:collapse;width:100%;margin:8px 0}td,th{border:1px solid #000;padding:4px 6px;vertical-align:top}th{background:#eee}
      .r{text-align:right;white-space:nowrap}.b{font-weight:700}.line{display:inline-block;border-bottom:1px solid #000}
    </style></head><body>
      <h1>АКТ № ${esc(no)}<br>наданих послуг</h1>
      <p style="display:flex;justify-content:space-between"><span>м. ${line(110)}</span><span>${esc(uaDate(act.act_date))}</span></p>
      <p><b>Виконавець:</b> фізична особа-підприємець ${esc(act.full_name)}, РНОКПП ${act.tax_id ? esc(act.tax_id) : line(110)}, IBAN ${act.iban ? esc(act.iban) : line(220)}, платник єдиного податку.</p>
      <p><b>Замовник:</b> ${cu ? `${esc(cu.name)}, код ${esc(cu.tax_id || "")}${cu.iban ? `, IBAN ${esc(cu.iban)}` : ""}` : line(380)}.</p>
      <p>Сторони склали цей акт про те, що Виконавець надав, а Замовник прийняв послуги за договором ${ctr} за період з 1 по ${Number(String(act.act_date).slice(8, 10))} ${UA_M[mm - 1]} ${yy} р.:</p>
      <table><thead><tr><th>№</th><th>Найменування послуги</th><th>Од.</th><th>Кількість</th><th>Ціна, грн</th><th>Сума, грн</th></tr></thead>
      <tbody>${rows.map((r, i) => `<tr><td class="r">${i + 1}</td><td>${esc(r[0])}</td><td>${r[1]}</td><td class="r">${r[2]}</td><td class="r">${r[3]}</td><td class="r">${r[4]}</td></tr>`).join("")}
      <tr><td colspan="5" class="r b">Разом, без ПДВ:</td><td class="r b">${uaMoney(act.sum)}</td></tr></tbody></table>
      <p>Загальна вартість наданих послуг: <b>${esc(uaWords(act.sum))}</b>, без ПДВ (Виконавець не є платником ПДВ).</p>
      <p>Послуги надані в повному обсязі, якісно та вчасно. Сторони претензій одна до одної не мають.</p>
      <table style="margin-top:18px"><tr><td style="width:50%;border:0"><b>Від Виконавця</b><br>ФОП ${esc(act.full_name)}<br><br>${line(140)} / підпис</td>
        <td style="border:0"><b>Від Замовника</b><br>${cu ? esc(cu.name) : line(200)}<br><br>${line(140)} / підпис, М.П. (за наявності)</td></tr></table>
      <script>setTimeout(function(){window.print()},300)<\/script></body></html>`);
    w.document.close();
  }

  function printPayslipWindow(ov, md, esc, money, T, toast) {
    const w = window.open("", "_blank");
    if (!w) { toast(T.tr("Разрешите всплывающие окна, чтобы напечатать.", "Дозвольте спливаючі вікна, щоб надрукувати.", "Allow pop-ups to print.")); return; }
    const mStr = fmtMonth(String(md.month).slice(0, 7), T.loc);
    const st = (md.sheet && md.sheet.status) || "draft";
    const stTxt = st === "approved" ? T.tr("Утверждена", "Затверджена", "Approved")
      : st === "pending" ? T.tr("На утверждении", "На затвердженні", "Pending approval")
      : T.tr("Предварительный расчёт (черновик)", "Попередній розрахунок (чернетка)", "Preliminary (draft)");
    const isLaw = md.calc === "law";
    const lines = md.payroll || [];
    const person = ov.person || {};
    const blocks = lines.map((s) => {
      const rateNet = Number(s.rate || 0), rateGross = Number(s.rate_gross || 0);
      const baseTot = Number(s.base || 0) + Number(s.topup || 0);
      const netEarned = isLaw ? Number(s.accrued || 0) - Number(s.pdfo || 0) - Number(s.vs || 0) : Number(s.accrued || 0) - Number(s.tax || 0);
      return `<section class="blk">
        <h2>${esc(s.full_name)}${s.position ? ` — ${esc(s.position)}` : ""}</h2>
        <table>
          <tr><th>${esc(T.tr("Показатель", "Показник", "Item"))}</th><th class="r">${esc(T.tr("Сумма, ₴", "Сума, ₴", "Amount, ₴"))}</th></tr>
          <tr><td>${esc(T.tr("Отработано часов (днём / ночью)", "Відпрацьовано годин (вдень / вночі)", "Hours worked (day / night)"))}</td><td class="r">${esc(fmtHrs(s.hours, T.dec))} / ${esc(fmtHrs(s.night, T.dec))}</td></tr>
          <tr><td>${esc(T.tr("Ставка за час на руки", "Ставка за годину на руки", "Hourly rate (net)"))}</td><td class="r">${rateNet ? esc(money(rateNet)) : "—"}</td></tr>
          <tr><td>${esc(T.tr("Основная оплата", "Основна оплата", "Base pay"))}${Number(s.topup) ? ` (${esc(T.tr("в т.ч. доплата до мин.", "в т.ч. доплата до мін.", "incl. min wage top-up"))} ${esc(money(s.topup))})` : ""}</td><td class="r">${esc(money(baseTot))}</td></tr>
          ${Number(s.night_pay) ? `<tr><td>${esc(T.tr("Ночные (×1,2)", "Нічні (×1,2)", "Night shift (×1.2)"))}</td><td class="r">${esc(money(s.night_pay))}</td></tr>` : ""}
          ${Number(s.bonus) ? `<tr><td>${esc(T.tr("Премия", "Премія", "Bonus"))}</td><td class="r">${esc(money(isLaw ? (s.bonus_net ?? s.bonus) : s.bonus))}</td></tr>` : ""}
          ${Number(s.vacation) ? `<tr><td>${esc(T.tr("Отпускные", "Відпускні", "Vacation"))}</td><td class="r">${esc(money(isLaw ? (s.vacation_net ?? s.vacation) : s.vacation))}</td></tr>` : ""}
          <tr class="b"><td>${esc(T.tr("Начислено всего (брутто)", "Нараховано всього (брутто)", "Total gross accrued"))}</td><td class="r">${esc(money(s.accrued || 0))}</td></tr>
          <tr><td>${esc(T.tr("ПДФО", "ПДФО", "Income tax (PDFO)"))}</td><td class="r">−${esc(money(s.pdfo || 0))}</td></tr>
          <tr><td>${esc(T.tr("Военный сбор", "Військовий збір", "Military levy"))}</td><td class="r">−${esc(money(s.vs || 0))}</td></tr>
          <tr class="b"><td>${esc(T.tr("Чистыми на руки за месяц", "Чистими на руки за місяць", "Net earned"))}</td><td class="r">${esc(money(netEarned))}</td></tr>
          ${Number(s.adv) ? `<tr><td>${esc(T.tr("Аванс", "Аванс", "Advance"))}</td><td class="r">−${esc(money(s.adv))}</td></tr>` : ""}
          ${Number(s.card) && !isLaw ? `<tr><td>${esc(T.tr("На карту", "На картку", "To card"))}</td><td class="r">−${esc(money(s.card))}</td></tr>` : ""}
          ${Number(s.fine) ? `<tr><td>${esc(T.tr("Штраф / удержание", "Штраф / утримання", "Deduction"))}</td><td class="r">−${esc(money(s.fine))}</td></tr>` : ""}
          ${Number(s.paid_req) ? `<tr><td>${esc(T.tr("Выплачено по заявке", "Виплачено за заявкою", "Paid by request"))}</td><td class="r">−${esc(money(s.paid_req))}</td></tr>` : ""}
          <tr class="big"><td>${esc(T.tr("К выплате", "До виплати", "Remaining to pay"))}</td><td class="r">${esc(money(s.rest || 0))} ₴</td></tr>
          ${isLaw ? `<tr><td>${esc(T.tr("ЕСВ 22% (справочно, платит предприятие сверху)", "ЄСВ 22% (довідково, сплачує підприємство зверху)", "Unified Social Tax 22% (paid by employer)"))}</td><td class="r">${esc(money(s.esv || 0))}</td></tr>
          <tr><td>${esc(T.tr("Ставка брутто / Общая стоимость для фирмы", "Ставка брутто / Загальна вартість для фірми", "Gross rate / Total employer cost"))}</td><td class="r">${rateGross ? esc(money(rateGross)) + " ₴/ч · " : ""}${esc(money(s.cost || 0))} ₴</td></tr>` : ""}
        </table>
      </section>`;
    }).join("");
    const bankRows = (md.bank_payouts || []).map((b) =>
      `<tr><td>${esc(fmtDateTime(b.at, T.loc))}</td><td>${esc(b.company || "")}</td><td>${esc(b.name || b.comment || "")}</td><td>${esc(b.card || "")}</td><td class="r">${esc(money(b.amount || 0))}</td></tr>`
    ).join("");
    w.document.write(`<!doctype html><html lang="${esc(T.loc.slice(0, 2))}"><head><meta charset="utf-8"><title>${esc(T.tr("Расчётный листок", "Розрахунковий лист", "Payslip"))} · ${esc(mStr)}</title><style>
      body{font:13px/1.45 Arial,sans-serif;color:#111;margin:22px;max-width:760px}
      h1{font-size:18px;margin:0 0 4px}h2{font-size:14px;margin:16px 0 6px}
      .meta{color:#555;margin-bottom:14px;font-size:12px}
      table{border-collapse:collapse;width:100%;margin:6px 0 12px}
      td,th{border:1px solid #ccc;padding:5px 8px;text-align:left}th{background:#f3f3f3}
      .r{text-align:right;white-space:nowrap}.b td{font-weight:700;background:#fafafa}.big td{font-weight:700;font-size:15px;background:#eef2ff}
    </style></head><body>
      <h1>${esc(T.tr("Расчётный листок", "Розрахунковий лист", "Payslip"))} · ${esc(mStr)}</h1>
      <div class="meta">${esc(person.full_name || "")}${person.tax_id ? ` · РНОКПП ${esc(person.tax_id)}` : ""} · ${esc(stTxt)}</div>
      ${blocks || `<p>${esc(T.tr("Строк ведомости за этот месяц нет.", "Рядків відомості за цей місяць немає.", "No payroll sheet lines for this month."))}</p>`}
      ${bankRows ? `<h2>${esc(T.tr("Выплаты через ПриватБанк", "Виплати через ПриватБанк", "PrivatBank payouts"))}</h2>
        <table><thead><tr><th>${esc(T.tr("Дата", "Дата", "Date"))}</th><th>${esc(T.tr("Организация", "Організація", "Company"))}</th><th>${esc(T.tr("Ведомость", "Відомість", "Sheet"))}</th><th>${esc(T.tr("Карта", "Картка", "Card"))}</th><th class="r">${esc(T.tr("Сумма, ₴", "Сума, ₴", "Amount, ₴"))}</th></tr></thead><tbody>${bankRows}</tbody></table>` : ""}
      <script>setTimeout(function(){window.print()},300)<\/script></body></html>`);
    w.document.close();
  }

  /* ================= ДОКУМЕНТЫ: общий помощник просмотра и загрузки ================= */
  async function openDocViewer(doc, ctx, T) {
    const { Api, esc, openDrawer, toast } = ctx;
    openDrawer(`<h2 class="d-title">${esc(doc.title)}</h2><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div></div>`);
    try {
      const blob = await Api.download(BUCKET, doc.file_path);
      const url = URL.createObjectURL(blob);
      const isImg = /^image\//i.test(doc.file_mime || blob.type || "") || /\.(jpe?g|png|webp|gif)$/i.test(doc.file_name || "");
      const body = document.getElementById("drawerBody");
      if (!body) { URL.revokeObjectURL(url); return; }
      body.innerHTML = `<h2 class="d-title">${esc(doc.title)}</h2>
        <div class="cab-img-wrap">
          <div class="muted">${esc(T.kindLabel(doc.kind))}${doc.doc_number ? ` · № ${esc(doc.doc_number)}` : ""}${doc.expires_on ? ` · ${esc(T.tr("действует до", "дійсний до", "valid until"))} ${esc(fmtDate(doc.expires_on))}` : ""}</div>
          ${doc.note ? `<div class="muted">${esc(doc.note)}</div>` : ""}
          ${isImg ? `<img class="cab-img-preview" id="cabDocImg" alt="${esc(doc.title)}">`
            : `<div class="card empty"><p>${esc(doc.file_name || "PDF")}</p></div>`}
          <div class="cab-acts">
            <a class="btn btn-primary" id="cabDocDl" download="${esc(doc.file_name || "document")}">${esc(T.tr("Скачать файл", "Завантажити файл", "Download file"))}</a>
            ${!isImg ? `<a class="btn" id="cabDocOpen" target="_blank" rel="noopener">${esc(T.tr("Открыть в новой вкладке", "Відкрити в новій вкладці", "Open in new tab"))}</a>` : ""}
          </div>
        </div>`;
      const img = document.getElementById("cabDocImg"); if (img) img.src = url;
      const dl = document.getElementById("cabDocDl"); if (dl) dl.href = url;
      const op = document.getElementById("cabDocOpen"); if (op) op.href = url;
    } catch (e) {
      const body = document.getElementById("drawerBody");
      if (body) body.innerHTML = `<h2 class="d-title">${esc(doc.title)}</h2><div class="card empty"><p>${esc(T.tr("Не удалось загрузить файл", "Не вдалося завантажити файл", "Could not load file"))}</p></div>`;
      toast(e && e.message ? e.message : "error");
    }
  }

  function openUploadDrawer(personId, ctx, T, onSaved) {
    const { Api, esc, openDrawer, closeDrawer, toast, takePhoto, pickFile, shrink } = ctx;
    let chosenFile = null;
    openDrawer(`<h2 class="d-title">${esc(T.tr("Добавить документ", "Додати документ", "Add document"))}</h2>
      <form class="card desk cab-form" id="cabUpForm">
        <div class="field"><label>${esc(T.tr("Тип документа", "Тип документа", "Document type"))}</label>
          <select class="select input" name="kind" id="cabUpKind">${DOC_KINDS.map((k) => `<option value="${esc(k[0])}">${esc(k[T.idx + 1])}</option>`).join("")}</select></div>
        <div class="field"><label>${esc(T.tr("Название", "Назва", "Title"))}</label>
          <input class="input" name="title" id="cabUpTitle" maxlength="160" placeholder="${esc(T.tr("Например: Паспорт стр. 1–2", "Наприклад: Паспорт стор. 1–2", "e.g. Passport page 1"))}"></div>
        <div class="field"><label>${esc(T.tr("Номер документа (необязательно)", "Номер документа (необов'язково)", "Document number (optional)"))}</label>
          <input class="input" name="doc_number" maxlength="80"></div>
        <div class="field two">
          <div><label>${esc(T.tr("Дата выдачи", "Дата видачі", "Issued on"))}</label><input class="input" type="date" name="issued_on"></div>
          <div><label>${esc(T.tr("Действует до", "Дійсний до", "Valid until"))}</label><input class="input" type="date" name="expires_on"></div>
        </div>
        <div class="field"><label>${esc(T.tr("Комментарий", "Коментар", "Note"))}</label>
          <input class="input" name="note" maxlength="500" placeholder="${esc(T.tr("Если нужно что-то пояснить", "Якщо потрібно щось пояснити", "Optional note"))}"></div>
        <div class="field"><label>${esc(T.tr("Фото или скан (JPG, PNG, PDF)", "Фото або скан (JPG, PNG, PDF)", "Photo or scan (JPG, PNG, PDF)"))}</label>
          <div class="cab-file-pick">
            ${takePhoto ? `<button type="button" class="btn btn-sm" id="cabShot">${esc(T.tr("Сфотографировать", "Сфотографувати", "Take photo"))}</button>` : ""}
            <button type="button" class="btn btn-sm" id="cabPick">${esc(T.tr("Выбрать файл", "Обрати файл", "Choose file"))}</button>
            <span class="cab-file-name" id="cabFname"></span>
          </div>
          <div class="field-note">${esc(T.tr("Фото сожмётся автоматически. Файл виден только вам и бухгалтерии / руководителю.", "Фото стиснеться автоматично. Файл бачите лише ви та бухгалтерія / керівник.", "Photos are compressed automatically. Only you and HR / owner can view it."))}</div>
        </div>
        <button class="btn btn-primary" type="submit" id="cabUpSubmit">${esc(T.tr("Загрузить документ", "Завантажити документ", "Upload document"))}</button>
      </form>`);

    const kindEl = document.getElementById("cabUpKind");
    const titleEl = document.getElementById("cabUpTitle");
    const fnameEl = document.getElementById("cabFname");
    const setFile = (f) => {
      if (!f) return;
      chosenFile = f;
      if (fnameEl) fnameEl.textContent = f.name || "photo.jpg";
      if (titleEl && !titleEl.value.trim()) titleEl.value = T.kindLabel(kindEl.value);
    };
    const shotBtn = document.getElementById("cabShot");
    if (shotBtn && takePhoto) shotBtn.onclick = async () => setFile(await takePhoto("environment"));
    const pickBtn = document.getElementById("cabPick");
    if (pickBtn) {
      pickBtn.onclick = async () => {
        if (pickFile) { setFile(await pickFile("image/*,application/pdf")); return; }
        const inp = document.createElement("input");
        inp.type = "file"; inp.accept = "image/*,application/pdf";
        inp.onchange = () => setFile(inp.files && inp.files[0]);
        inp.click();
      };
    }

    const form = document.getElementById("cabUpForm");
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!chosenFile) { toast(T.tr("Сначала сделайте фото или выберите файл", "Спочатку зробіть фото або оберіть файл", "Please take a photo or choose a file first")); return; }
      const title = (titleEl.value || "").trim() || T.kindLabel(kindEl.value);
      const sub = document.getElementById("cabUpSubmit");
      sub.disabled = true;
      try {
        let blob = chosenFile;
        let mime = chosenFile.type || "application/octet-stream";
        let fname = chosenFile.name || "document";
        if (/^image\//i.test(mime) && shrink) {
          blob = await shrink(chosenFile);
          mime = blob.type || "image/jpeg";
          if (!/\.(jpe?g|png|webp)$/i.test(fname)) fname += ".jpg";
        }
        const path = `${personId}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${safeFileName(fname)}`;
        await Api.upload(BUCKET, path, blob);
        try {
          await Api.rpc("cabinet_doc_save", {
            p: {
              person_id: personId,
              kind: kindEl.value,
              title,
              doc_number: form.elements.doc_number.value || null,
              issued_on: form.elements.issued_on.value || null,
              expires_on: form.elements.expires_on.value || null,
              note: form.elements.note.value || null,
              file_path: path,
              file_name: fname,
              file_size: blob.size || null,
              file_mime: mime
            }
          });
        } catch (dbErr) {
          Api.removeFile(BUCKET, path).catch(() => {});
          throw dbErr;
        }
        toast(T.tr("Документ загружен", "Документ завантажено", "Document uploaded"));
        closeDrawer();
        if (onSaved) onSaved();
      } catch (ex) {
        sub.disabled = false;
        toast(T.tr("Не удалось загрузить: {e}", "Не вдалося завантажити: {e}", "Upload failed: {e}", { e: (ex && ex.message) || "error" }));
      }
    };
  }

  /* ================= ГЛАВНЫЙ МОДУЛЬ: ЛИЧНЫЙ КАБИНЕТ ================= */
  window.adonaiCabinet = async function adonaiCabinet(main, ctx) {
    const { Api, esc, money, toast, openDrawer, closeDrawer } = ctx;
    const T = makeT(ctx.lang || "ru");

    const hashMatch = (location.hash || "").match(/^#\/cabinet\/(\d+)/);
    let asPerson = hashMatch ? Number(hashMatch[1]) : null;
    const go = !asPerson && window.donaiGo ? window.donaiGo("cabinet") : null;   // Donai: «Открыть «Мой день»»
    let tab = go && go.tab === "myday" ? "myday" : "salary";
    let month = ymNow();
    let selDay = null;
    let ov = null, md = null, salesMot = null, docsData = null, advData = null, qData = null, inboxData = null;
    let reqSeq = 0;
    // Фото в кружочке (Оля, 27.12.2026). В просмотре чужого кабинета — фото того человека, своё там не показываем.
    let faceId = null;
    async function findFace() {
      if (!ov.preview) return (ov.user && ov.user.id) || null;
      try {
        const { data } = await Api.select("app_users", [["select", "user_id"], ["person_id", "eq." + asPerson], ["status", "eq.active"]]);
        return data && data.length === 1 ? data[0].user_id : null;
      } catch (_) { return null; }
    }
    const face = (name) => ctx.ava ? ctx.ava(faceId, name, "cab-ava", initials(name)) : `<div class="cab-ava">${esc(initials(name))}</div>`;

    const asArg = () => (asPerson ? { p_as_person: asPerson } : {});

    function renderSkeleton() {
      main.innerHTML = `<div class="cab-wrap fade-in">
        <div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div>
      </div>`;
    }

    main.adFresh = { run: loadAll };
    async function loadAll() {
      const seq = ++reqSeq;
      renderSkeleton();
      try {
        ov = await Api.rpc("cabinet_overview", asArg());
        if (seq !== reqSeq) return;
        faceId = ov ? await findFace() : null;
        if (seq !== reqSeq) return;
      } catch (e) {
        main.innerHTML = `<div class="cab-wrap"><div class="card empty"><p>${esc(T.tr("Не удалось открыть личный кабинет", "Не вдалося відкрити особистий кабінет", "Could not open personal cabinet"))}</p><p class="muted">${esc((e && e.message) || "")}</p></div></div>`;
        return;
      }
      if (!ov || !ov.linked) {
        renderUnlinked();
        return;
      }
      await loadTabData(seq);
    }

    async function loadTabData(seq) {
      try {
        if (tab === "salary" || tab === "timesheet") {
          const [mRes, smRes] = await Promise.all([
            Api.rpc("cabinet_month", Object.assign({ p_month: month + "-01" }, asArg())),
            tab === "salary" ? Api.rpc("sales_motivation_my", { p: { month, person_id: asPerson || "" } }).catch(() => null) : Promise.resolve(salesMot)
          ]);
          md = mRes;
          if (tab === "salary") salesMot = smRes;
        } else if (tab === "docs") {
          docsData = await Api.rpc("cabinet_docs", asArg());
          if (!md) md = await Api.rpc("cabinet_month", Object.assign({ p_month: month + "-01" }, asArg()));
        } else if (tab === "more") {
          const [adv, qs] = await Promise.all([
            Api.rpc("cabinet_advances", asArg()),
            Api.rpc("cabinet_questions", asArg())
          ]);
          advData = adv; qData = qs;
        } else if (tab === "inbox") {
          inboxData = await Api.rpc("cabinet_inbox");
        }
        if (seq !== undefined && seq !== reqSeq) return;
      } catch (e) {
        toast((e && e.message) || "error");
      }
      draw();
    }

    function renderUnlinked() {
      const u = (ov && ov.user) || {};
      const name = u.full_name || u.email || "";
      main.innerHTML = `<div class="cab-wrap fade-in">
        <div class="cab-hero">
          <div class="cab-hero-main">
            ${face(name)}
            <div class="cab-hero-info">
              <h1 class="cab-hero-name">${esc(name)}</h1>
              <div class="cab-hero-sub">${esc(u.email || "")}</div>
            </div>
          </div>
          <div class="cab-hero-acts">
            ${ctx.openProfile ? `<button type="button" class="btn btn-sm" id="cabProfBtn">${esc(T.tr("Настройки и пароль", "Налаштування і пароль", "Settings & password"))}</button>` : ""}
          </div>
        </div>
        <div class="card empty">
          <h3>${esc(T.tr("Карточка сотрудника ещё не привязана", "Картку співробітника ще не прив'язано", "Employee profile not linked yet"))}</h3>
          <p class="muted">${esc(T.tr("Руководитель привяжет ваш аккаунт к карточке физлица в разделе «Пользователи» — сразу после этого здесь появятся ваши начисления, табель, выплаты и документы.", "Керівник прив'яже ваш акаунт до картки фізособи у розділі «Користувачі» — одразу після цього тут з'являться ваші нарахування, табель, виплати та документи.", "Once the owner links your account to your person card under Users, your payslips, timesheet, payouts, and documents will appear here."))}</p>
        </div>
      </div>`;
      const pb = document.getElementById("cabProfBtn");
      if (pb && ctx.openProfile) pb.onclick = ctx.openProfile;
    }

    function draw() {
      const p = ov.person || {};
      const emps = ov.employees || [];
      const primary = emps[0] || null;
      const dc = ov.doc_counts || {};
      const docAlert = (dc.expired || 0) + (dc.expiring_soon || 0) + (dc.rejected || 0);
      const posParts = [primary && primary.position, primary && primary.company_name].filter(Boolean);
      const empBadge = primary
        ? (primary.is_fop || (!primary.company_id && !primary.company_name)
          ? `<span class="flag idle">${esc(T.tr("ФОП", "ФОП", "FOP"))}</span>`
          : Number(primary.card_net) > 0
            ? `<span class="flag info">${esc(T.tr("Офиц. + ФОП", "Офіц. + ФОП", "Official + FOP"))}</span>`
            : `<span class="flag ok">${esc(T.tr("Официально", "Офіційно", "Official"))}</span>`)
        : "";

      const previewBar = ov.preview ? `<div class="cab-preview-bar">
        <span>${esc(T.tr("Просмотр глазами сотрудника: {n}", "Перегляд очима співробітника: {n}", "Viewing as employee: {n}", { n: p.full_name || "" }))}</span>
        <button type="button" class="btn btn-sm" id="cabExitPreview">${esc(T.tr("Вернуться в мой кабинет", "Повернутися в мій кабінет", "Back to my cabinet"))}</button>
      </div>` : "";

      const tabs = [
        ["salary", T.tr("Зарплата", "Зарплата", "Salary"), 0, ""],
        ["timesheet", T.tr("Табель и смены", "Табель і зміни", "Timesheet"), 0, ""],
        ...(!ov.preview ? [["myday", T.tr("Мой день", "Мій день", "My day"), 0, ""]] : []),
        ["docs", T.tr("Мои документы", "Мої документи", "Documents"), docAlert || dc.pending || 0, (dc.expired || dc.rejected) ? "bad" : docAlert ? "warn" : ""],
        ["more", T.tr("Подотчёт и вопросы", "Підзвіт і питання", "Advances & Q&A"), ov.open_questions || 0, ""]
      ];
      if ((ov.is_owner || ov.can_verify_docs) && !ov.preview) {
        tabs.push(["inbox", T.tr("На проверку", "На перевірку", "Inbox"), 0, ""]);
      }

      main.innerHTML = `<div class="cab-wrap fade-in">
        ${previewBar}
        <div class="cab-hero">
          <div class="cab-hero-main">
            ${face(p.full_name || (!ov.preview && ov.user && ov.user.full_name) || "")}
            <div class="cab-hero-info">
              <h1 class="cab-hero-name">${esc(p.full_name || "")}</h1>
              <div class="cab-hero-sub">
                <span>${esc(posParts.join(" · ") || T.tr("Личный кабинет сотрудника", "Особистий кабінет співробітника", "Employee cabinet"))}</span>
                ${empBadge}
              </div>
            </div>
          </div>
          <div class="cab-hero-acts">
            ${primary && primary.rate != null ? `<span class="cab-rate-pill num">${esc(money(primary.rate))} ${esc(T.tr("₴/ч", "₴/год", "₴/h"))}</span>` : ""}
            ${primary && primary.km_rate ? `<span class="cab-rate-pill num">${esc(money(primary.km_rate))} ${esc(T.tr("₴/км", "₴/км", "₴/km"))}</span>` : ""}
            ${!ov.preview && ctx.openProfile ? `<button type="button" class="btn btn-sm" id="cabOpenProf">${esc(T.tr("Профиль", "Профіль", "Profile"))}</button>` : ""}
          </div>
        </div>

        <div class="cab-tabs" role="tablist">
          ${tabs.map(([id, label, cnt, cls]) => `<button type="button" role="tab" aria-selected="${tab === id}" class="cab-tab${tab === id ? " active" : ""}" data-tab="${id}">${esc(label)}${cnt ? `<span class="cab-badge${cls ? " " + cls : ""}">${cnt}</span>` : ""}</button>`).join("")}
        </div>

        <div id="cabBody">${renderTab()}</div>
      </div>`;

      // Заполнение высот столбцов графика без inline style="" в HTML (соблюдение строгого CSP)
      main.querySelectorAll("[data-bar-h]").forEach((el) => { el.style.height = el.dataset.barH + "%"; });
      if (tab === "myday" && window.adonaiMyWorkday) window.adonaiMyWorkday(main.querySelector("#cabMyDayBox"), { Api, esc, toast, lang: ctx.lang });

      bindEvents();
    }

    function renderMonthBar() {
      return `<div class="cab-mon-bar">
        <div class="cab-mon-nav">
          <button type="button" id="cabPrevMon" aria-label="${esc(T.tr("Прошлый месяц", "Минулий місяць", "Previous month"))}">‹</button>
          <span class="cab-mon-title">${esc(fmtMonth(month, T.loc))}</span>
          <button type="button" id="cabNextMon" aria-label="${esc(T.tr("Следующий месяц", "Наступний місяць", "Next month"))}">›</button>
        </div>
        ${!ov.preview ? `<button type="button" class="btn btn-sm" id="cabAskBtn">${esc(T.tr("Есть вопрос по этому месяцу", "Є питання по цьому місяцю", "Ask about this month"))}</button>` : ""}
      </div>`;
    }

    function renderChart() {
      const ms = (ov.months || []).slice().reverse();
      if (!ms.length) return "";
      const vals = ms.map((x) => {
        const primary = Number(x.net || 0) > 0 ? Number(x.net) : Number(x.bank_paid || 0);
        return Math.max(0, primary);
      });
      const max = Math.max(...vals, 1);
      if (vals.every((v) => v === 0)) return "";
      return `<div class="cab-chart-card">
        <div class="cab-chart-head">
          <h3>${esc(T.tr("Динамика за 6 месяцев (на руки / выплаты)", "Динаміка за 6 місяців (на руки / виплати)", "6-month history (net / payouts)"))}</h3>
          <span class="muted">${esc(T.tr("Нажмите на столбец, чтобы открыть месяц", "Натисніть на стовпець, щоб відкрити місяць", "Tap a bar to open that month"))}</span>
        </div>
        <div class="cab-bars">
          ${ms.map((x, idx) => {
            const ym = String(x.month).slice(0, 7);
            const v = vals[idx];
            const pct = Math.max(6, Math.round((v / max) * 100));
            const shortVal = v >= 1000 ? `${(v / 1000).toFixed(1).replace(".", T.dec)}к` : v ? String(Math.round(v)) : "—";
            return `<button type="button" class="cab-bar-col${ym === month ? " active" : ""}" data-pick-mon="${esc(ym)}" title="${esc(fmtMonth(ym, T.loc))}: ${esc(money(v))} ₴">
              <span class="cab-bar-val num">${esc(shortVal)}</span>
              <span class="cab-bar-track"><span class="cab-bar-fill" data-bar-h="${pct}"></span></span>
              <span class="cab-bar-lbl">${esc(fmtShortMonth(ym, T.loc))}</span>
            </button>`;
          }).join("")}
        </div>
      </div>`;
    }

    function renderSalaryTab() {
      if (!md) return `<div class="card"><div class="sk sk-line"></div></div>`;
      const st = (md.sheet && md.sheet.status) || "draft";
      const isLaw = md.calc === "law";
      const rules = md.rules || {};
      const lines = md.payroll || [];
      const bankP = md.bank_payouts || [];
      const cashP = md.cash_payouts || [];
      const acts = md.acts || [];
      const kmMap = md.km || {};

      const banner = st === "approved"
        ? `<div class="cab-draft-banner ok"><span class="cab-draft-dot"></span><div><b>${esc(T.tr("Ведомость утверждена", "Відомість затверджена", "Payroll approved"))}</b><span>${md.sheet && md.sheet.approved_at ? esc(fmtDateTime(md.sheet.approved_at, T.loc)) : ""}</span></div></div>`
        : st === "pending"
          ? `<div class="cab-draft-banner info"><span class="cab-draft-dot"></span><div><b>${esc(T.tr("Ведомость на утверждении", "Відомість на затвердженні", "Payroll pending approval"))}</b><span>${esc(T.tr("Табель закрыт, ожидается финальное подтверждение руководителя.", "Табель закрито, очікується фінальне підтвердження керівника.", "Timesheet is locked; waiting for final approval."))}</span></div></div>`
          : `<div class="cab-draft-banner"><span class="cab-draft-dot"></span><div><b>${esc(T.tr("Предварительный расчёт · ведомость не утверждена", "Попередній розрахунок · відомість не затверджена", "Preliminary calculation · payroll not approved yet"))}</b><span>${esc(T.tr("Вы видите текущий черновик по внесённым часам и ставке. Итоговая сумма может уточняться до утверждения.", "Ви бачите поточну чернетку за внесеними годинами і ставкою. Підсумкова сума може уточнюватись до затвердження.", "This is a live draft from entered hours and rate. Final numbers may change until approved."))}</span></div></div>`;

      const bankTotal = bankP.filter((b) => !b.error).reduce((a, b) => a + Number(b.amount || 0), 0);

      // Если человек есть в ведомости (табель/зарплата)
      let kpisHtml = "", breakdownHtml = "";
      if (lines.length) {
        const totNet = lines.reduce((a, s) => a + (isLaw ? (Number(s.accrued || 0) - Number(s.pdfo || 0) - Number(s.vs || 0)) : (Number(s.accrued || 0) - Number(s.tax || 0))), 0);
        const totDeduct = lines.reduce((a, s) => a + Number(s.adv || 0) + Number(s.fine || 0) + Number(s.paid_req || 0) + (!isLaw ? Number(s.card || 0) : 0), 0);
        const totRest = lines.reduce((a, s) => a + Number(s.rest || 0), 0);
        const totHrs = lines.reduce((a, s) => a + Number(s.hours || 0) + Number(s.night || 0), 0);

        kpisHtml = `<div class="cab-kpis">
          <div class="cab-kpi">
            <div class="cab-kpi-lbl">${esc(T.tr("Заработано на руки", "Зароблено на руки", "Earned (net)"))}</div>
            <div class="cab-kpi-val num">${esc(money(totNet))} ₴</div>
            <div class="cab-kpi-note">${esc(T.tr("Часов: {h}", "Годин: {h}", "Hours: {h}", { h: fmtHrs(totHrs, T.dec) }))}</div>
          </div>
          <div class="cab-kpi">
            <div class="cab-kpi-lbl">${esc(T.tr("Авансы и удержания", "Аванси та утримання", "Advances & deductions"))}</div>
            <div class="cab-kpi-val num">${totDeduct ? "−" + esc(money(totDeduct)) + " ₴" : "0 ₴"}</div>
            <div class="cab-kpi-note">${bankTotal ? esc(T.tr("Через Приват: {s} ₴", "Через Приват: {s} ₴", "PrivatBank: {s} ₴", { s: money(bankTotal) })) : esc(T.tr("За выбранный месяц", "За обраний місяць", "For selected month"))}</div>
          </div>
          <div class="cab-kpi accent">
            <div class="cab-kpi-lbl">${esc(T.tr("К выплате", "До виплати", "Remaining to pay"))}</div>
            <div class="cab-kpi-val num ${totRest < 0 ? "out" : "in"}">${esc(money(totRest))} ₴</div>
            <div class="cab-kpi-note">${st === "approved" ? esc(T.tr("По утверждённой ведомости", "За затвердженою відомістю", "Per approved sheet")) : esc(T.tr("Предварительно", "Попередньо", "Preliminary"))}</div>
          </div>
        </div>`;

        breakdownHtml = lines.map((s) => renderPayrollCard(s, isLaw, rules, kmMap[String(s.e)], acts.find((a) => Number(a.e) === Number(s.e)))).join("");
      } else {
        // Сотрудник не в производственном табеле (например, офис/торговая точка — выплаты через Приват)
        kpisHtml = `<div class="cab-kpis">
          <div class="cab-kpi accent">
            <div class="cab-kpi-lbl">${esc(T.tr("Выплачено через ПриватБанк", "Виплачено через ПриватБанк", "Paid via PrivatBank"))}</div>
            <div class="cab-kpi-val num in">${esc(money(bankTotal))} ₴</div>
            <div class="cab-kpi-note">${esc(T.tr("Перечислений: {n}", "Перерахувань: {n}", "Transfers: {n}", { n: bankP.length }))}</div>
          </div>
          <div class="cab-kpi">
            <div class="cab-kpi-lbl">${esc(T.tr("Выплаты из кассы", "Виплати з каси", "Cash payouts"))}</div>
            <div class="cab-kpi-val num">${esc(money(cashP.filter((c) => c.direction === "out").reduce((a, c) => a + Number(c.amount || 0), 0)))} ₴</div>
            <div class="cab-kpi-note">${esc(T.tr("Операций: {n}", "Операцій: {n}", "Operations: {n}", { n: cashP.length }))}</div>
          </div>
          <div class="cab-kpi">
            <div class="cab-kpi-lbl">${esc(T.tr("Табель производства", "Табель виробництва", "Production timesheet"))}</div>
            <div class="cab-kpi-val num">—</div>
            <div class="cab-kpi-note">${esc(T.tr("В этот табель не входите", "До цього табеля не входите", "Not in production timesheet"))}</div>
          </div>
        </div>`;
      }

      const motHtml = window.adonaiCabinetMotivationHtml ? window.adonaiCabinetMotivationHtml(salesMot, { esc, money, lang: ctx.lang || "ru" }) : "";
      const payoutsHtml = renderPayoutsCard(bankP, cashP);
      const actionsHtml = `<div class="cab-acts">
        <button type="button" class="btn btn-sm" id="cabPrintSlip">${esc(T.tr("Печать расчётного листка", "Друк розрахункового листа", "Print payslip"))}</button>
        ${acts.map((a, idx) => `<button type="button" class="btn btn-sm" data-print-act="${idx}">${esc(T.tr("Акт ФОП", "Акт ФОП", "FOP Act"))} (${esc(money(a.sum))} ₴)</button>`).join("")}
        <button type="button" class="btn btn-sm" data-go-tab="timesheet">${esc(T.tr("Посмотреть часы по дням", "Переглянути години по днях", "View daily hours"))}</button>
      </div>`;

      return `${renderMonthBar()}${banner}${kpisHtml}${breakdownHtml}${motHtml}${payoutsHtml}${actionsHtml}${renderChart()}`;
    }

    function renderPayrollCard(s, isLaw, rules, km, act) {
      const rate = Number(s.rate || 0);
      const rateGross = Number(s.rate_gross || 0);
      const h = Number(s.hours || 0), n = Number(s.night || 0);
      const nk = Number(rules.night_k || 1.2);
      const baseNet = Math.round(h * rate * 100) / 100;
      const nightNet = Math.round(n * rate * nk * 100) / 100;
      const bonusNet = Number(isLaw ? (s.bonus_net ?? s.bonus) : s.bonus) || 0;
      const vacNet = Number(isLaw ? (s.vacation_net ?? s.vacation) : s.vacation) || 0;
      const topup = Number(s.topup || 0);
      const netEarned = isLaw ? (Number(s.accrued || 0) - Number(s.pdfo || 0) - Number(s.vs || 0)) : (Number(s.accrued || 0) - Number(s.tax || 0));
      const pdfoRate = Number(rules.pdfo || 18), vzRate = Number(rules.vz || 5), esvRate = Number(rules.esv || 22);
      const taxSum = Number(s.pdfo || 0) + Number(s.vs || 0);

      const kmLine = km && Number(km.km) > 0
        ? `<div class="cab-line-formula">${esc(T.tr("По путевым листам: {km} км ({n} рейсов) → {s} ₴", "За подорожніми листами: {km} км ({n} рейсів) → {s} ₴", "From waybills: {km} km ({n} trips) → {s} ₴", { km: km.km, n: km.trips, s: money(km.sum) }))}</div>`
        : "";

      const splitBlock = isLaw && s.split ? `<div class="cab-split">
        <div class="cab-split-box">
          <small>${esc(T.tr("Официальная часть (на карту)", "Офіційна частина (на картку)", "Official part (to card)"))}</small>
          <b class="num">${esc(money(s.card || 0))} ₴</b>
          <span>${esc(T.tr("Начислено брутто: {g} ₴", "Нараховано брутто: {g} ₴", "Gross accrued: {g} ₴", { g: money(s.card_gross || 0) }))}</span>
        </div>
        <div class="cab-split-box">
          <small>${esc(T.tr("Часть ФОП (по акту услуг)", "Частина ФОП (за актом послуг)", "FOP part (by service act)"))}</small>
          <b class="num">${esc(money(s.fop_sum || 0))} ₴</b>
          <span>${act ? esc(T.tr("Акт доступен для печати ниже", "Акт доступний для друку нижче", "Act ready to print below")) : esc(T.tr("Без удержания ПДФО и ВС", "Без утримання ПДФО та ВЗ", "No PDFO/VZ withheld"))}</span>
        </div>
      </div>` : "";

      const fopNote = isLaw && s.fop
        ? `<div class="cab-tax-note">${esc(T.tr("Работа по договору ФОП: налоги и ЕСВ предприниматель уплачивает самостоятельно, из суммы начислений они не удерживаются.", "Робота за договором ФОП: податки та ЄСВ підприємець сплачує самостійно, із суми нарахувань вони не утримуються.", "FOP service contract: taxes and ESV are paid directly by the contractor, not withheld here."))}</div>`
        : "";

      // Требования 2 и 3: полная раскладка налогов вместе с ЕСВ, спрятана под раскрывающийся пункт <details>
      const taxDetails = `<details class="cab-tax-details">
        <summary>
          <span>${esc(T.tr("Подробнее о налогах, ставке и ЕСВ", "Детальніше про податки, ставку та ЄСВ", "Tax, rate & ESV breakdown"))}</span>
          <span class="muted num">${isLaw && s.fop ? esc(T.tr("ФОП · 0 ₴", "ФОП · 0 ₴", "FOP · 0 ₴")) : `${esc(T.tr("ПДФО+ВС", "ПДФО+ВЗ", "Taxes"))} ${esc(money(taxSum))} ₴ · ${esc(T.tr("ЕСВ", "ЄСВ", "ESV"))} ${esc(money(s.esv || 0))} ₴`}</span>
        </summary>
        <div class="cab-tax-body">
          ${fopNote}
          <div class="cab-tax-row">
            <span>${esc(T.tr("Ваша ставка на руки", "Ваша ставка на руки", "Your net hourly rate"))}</span>
            <b class="num">${rate ? esc(money(rate)) + " " + esc(T.tr("₴/ч", "₴/год", "₴/h")) : "—"}</b>
          </div>
          ${isLaw && rateGross ? `<div class="cab-tax-row">
            <span>${esc(T.tr("Ставка брутто (с налогами сверху)", "Ставка брутто (з податками зверху)", "Gross hourly rate (before taxes)"))}</span>
            <b class="num">${esc(money(rateGross))} ${esc(T.tr("₴/ч", "₴/год", "₴/h"))}</b>
          </div>` : ""}
          <div class="cab-tax-row">
            <span>${esc(T.tr("Начислено всего (брутто, до налогов)", "Нараховано всього (брутто, до податків)", "Total gross accrued"))}</span>
            <b class="num">${esc(money(s.accrued || 0))} ₴</b>
          </div>
          <div class="cab-tax-row">
            <span>${esc(T.tr("ПДФО ({p}%)", "ПДФО ({p}%)", "Income tax PDFO ({p}%)", { p: String(pdfoRate).replace(".", T.dec) }))}</span>
            <b class="num">−${esc(money(s.pdfo || 0))} ₴</b>
          </div>
          <div class="cab-tax-row">
            <span>${esc(T.tr("Военный сбор ({p}%)", "Військовий збір ({p}%)", "Military levy ({p}%)", { p: String(vzRate).replace(".", T.dec) }))}</span>
            <b class="num">−${esc(money(s.vs || 0))} ₴</b>
          </div>
          <div class="cab-tax-row">
            <span>${esc(T.tr("Итого чистыми на руки", "Разом чистими на руки", "Total net take-home"))}</span>
            <b class="num">${esc(money(netEarned))} ₴</b>
          </div>
          <div class="cab-tax-row esv">
            <span><b>${esc(T.tr("ЕСВ ({p}%) — платит фирма сверху", "ЄСВ ({p}%) — сплачує фірма зверху", "ESV ({p}%) — paid by employer", { p: String(esvRate).replace(".", T.dec) }))}</b><br>
              <small class="muted">${s.esv_min ? esc(T.tr("Начислен с минимальной зарплаты. Из вашей зарплаты НЕ вычитается.", "Нарахований з мінімальної зарплати. З вашої зарплати НЕ вираховується.", "Calculated from minimum wage. NOT deducted from your pay.")) : esc(T.tr("Идёт в ваш страховой и пенсионный стаж. Из вашей зарплаты НЕ вычитается.", "Йде у ваш страховий та пенсійний стаж. З вашої зарплати НЕ вираховується.", "Counts toward your social/pension record. NOT deducted from your pay."))}</small></span>
            <b class="num">${esc(money(s.esv || 0))} ₴</b>
          </div>
          ${isLaw && Number(s.cost) ? `<div class="cab-tax-row">
            <span>${esc(T.tr("Общая стоимость для предприятия (брутто + ЕСВ)", "Загальна вартість для підприємства (брутто + ЄСВ)", "Total employer cost (gross + ESV)"))}</span>
            <b class="num">${esc(money(s.cost))} ₴</b>
          </div>` : ""}
          ${rules.source ? `<div class="cab-tax-note">${esc(T.tr("Правила расчёта:", "Правила розрахунку:", "Tax rules:"))} ${esc(rules.source)}${rules.mzp ? ` · ${esc(T.tr("МЗП", "МЗП", "Min wage"))} ${esc(money(rules.mzp))} ₴` : ""}</div>` : ""}
        </div>
      </details>`;

      return `<div class="cab-card">
        <div class="cab-card-head">
          <h3>${esc(T.tr("Откуда взялась сумма", "Звідки взялася сума", "How your pay is calculated"))}</h3>
          <span class="muted">${esc(s.position || s.full_name || "")}</span>
        </div>
        <div class="cab-lines">
          <div class="cab-line">
            <div class="cab-line-main">
              <div class="cab-line-title">${esc(T.tr("Дневные часы", "Денні години", "Day hours"))}</div>
              <div class="cab-line-formula">${esc(fmtHrs(h, T.dec))} ${esc(T.tr("ч", "год", "h"))} × ${esc(money(rate))} ₴${topup > 0 ? ` · ${esc(T.tr("плюс доплата до минимальной", "плюс доплата до мінімальної", "plus min wage top-up"))} ${esc(money(topup))} ₴` : ""}</div>
            </div>
            <div class="cab-line-sum num in">+${esc(money(baseNet + (isLaw ? 0 : topup)))} ₴</div>
          </div>
          ${n > 0 || Number(s.night_pay) > 0 ? `<div class="cab-line">
            <div class="cab-line-main">
              <div class="cab-line-title">${esc(T.tr("Ночные часы (×1,2)", "Нічні години (×1,2)", "Night hours (×1.2)"))}</div>
              <div class="cab-line-formula">${esc(fmtHrs(n, T.dec))} ${esc(T.tr("ч", "год", "h"))} × ${esc(money(rate))} ₴ × ${String(nk).replace(".", T.dec)} ${esc(T.tr("(КЗпП ст. 108)", "(КЗпП ст. 108)", "(Labor Code art. 108)"))}</div>
            </div>
            <div class="cab-line-sum num in">+${esc(money(nightNet))} ₴</div>
          </div>` : ""}
          ${bonusNet > 0 || kmLine ? `<div class="cab-line">
            <div class="cab-line-main">
              <div class="cab-line-title">${esc(T.tr("Премия / доплата", "Премія / доплата", "Bonus"))}</div>
              ${kmLine || `<div class="cab-line-formula">${esc(T.tr("На руки", "На руки", "Net amount"))}</div>`}
            </div>
            <div class="cab-line-sum num in">+${esc(money(bonusNet))} ₴</div>
          </div>` : ""}
          ${vacNet > 0 ? `<div class="cab-line">
            <div class="cab-line-main">
              <div class="cab-line-title">${esc(T.tr("Отпускные", "Відпускні", "Vacation pay"))}</div>
              <div class="cab-line-formula">${esc(T.tr("На руки", "На руки", "Net amount"))}</div>
            </div>
            <div class="cab-line-sum num in">+${esc(money(vacNet))} ₴</div>
          </div>` : ""}
          ${Number(s.adv) > 0 ? `<div class="cab-line">
            <div class="cab-line-main">
              <div class="cab-line-title">${esc(T.tr("Аванс", "Аванс", "Advance"))}</div>
              <div class="cab-line-formula">${isLaw && !s.adv_set ? esc(T.tr("Посчитан автоматически по табелю за 1–15 число", "Порахований автоматично за табелем за 1–15 число", "Calculated automatically from days 1–15")) : esc(T.tr("Выданный / указанный аванс", "Виданий / вказаний аванс", "Entered advance"))}</div>
            </div>
            <div class="cab-line-sum num out">−${esc(money(s.adv))} ₴</div>
          </div>` : ""}
          ${!isLaw && Number(s.card) > 0 ? `<div class="cab-line">
            <div class="cab-line-main">
              <div class="cab-line-title">${esc(T.tr("Выплачено на карту", "Виплачено на картку", "Paid to card"))}</div>
            </div>
            <div class="cab-line-sum num out">−${esc(money(s.card))} ₴</div>
          </div>` : ""}
          ${Number(s.fine) > 0 ? `<div class="cab-line">
            <div class="cab-line-main">
              <div class="cab-line-title">${esc(T.tr("Удержание / штраф", "Утримання / штраф", "Deduction"))}</div>
            </div>
            <div class="cab-line-sum num out">−${esc(money(s.fine))} ₴</div>
          </div>` : ""}
          ${Number(s.paid_req) > 0 ? `<div class="cab-line">
            <div class="cab-line-main">
              <div class="cab-line-title">${esc(T.tr("Выплачено по заявке", "Виплачено за заявкою", "Paid by request"))}</div>
            </div>
            <div class="cab-line-sum num out">−${esc(money(s.paid_req))} ₴</div>
          </div>` : ""}
          <div class="cab-line total">
            <div class="cab-line-main">
              <div class="cab-line-title">${esc(T.tr("Итого к выплате", "Разом до виплати", "Total to pay"))}</div>
              <div class="cab-line-formula">${esc(T.tr("На руки после всех авансов и удержаний", "На руки після всіх авансів і утримань", "Net remaining after advances and deductions"))}</div>
            </div>
            <div class="cab-line-sum num">${esc(money(s.rest || 0))} ₴</div>
          </div>
        </div>
        ${splitBlock}
        ${taxDetails}
      </div>`;
    }

    function renderPayoutsCard(bankP, cashP) {
      if (!bankP.length && !cashP.length) {
        return `<div class="cab-card">
          <div class="cab-card-head"><h3>${esc(T.tr("Фактические выплаты за месяц", "Фактичні виплати за місяць", "Actual payouts this month"))}</h3></div>
          <div class="muted">${esc(T.tr("За выбранный месяц перечислений через ПриватБанк и кассу пока нет.", "За обраний місяць перерахувань через ПриватБанк і касу поки немає.", "No PrivatBank or cash payouts recorded for this month yet."))}</div>
        </div>`;
      }
      const bItems = bankP.map((b) => {
        const fl = b.error
          ? `<span class="flag bad">${esc(T.tr("не дошли", "не дійшли", "failed"))}</span>`
          : b.status === "F"
            ? `<span class="flag ok">${esc(T.tr("дошли", "дійшли", "received"))}</span>`
            : `<span class="flag wait">${esc(T.tr("в обработке", "в обробці", "processing"))}</span>`;
        return `<div class="cab-pay-item">
          <div class="cab-pay-left">
            <b>${esc(T.tr("ПриватБанк", "ПриватБанк", "PrivatBank"))} · ${esc(b.company || "")}</b>
            <span>${esc(fmtDateTime(b.at, T.loc))}${b.card ? ` · ${esc(b.card)}` : ""}${b.name ? ` · ${esc(b.name)}` : ""}</span>
          </div>
          <div class="cab-pay-right"><b class="num">${esc(money(b.amount || 0))} ₴</b>${fl}</div>
        </div>`;
      }).join("");
      const cItems = cashP.map((c) => `<div class="cab-pay-item">
        <div class="cab-pay-left">
          <b>${esc(T.cashLabel(c.kind))}${c.doc_no ? ` №${esc(c.doc_no)}` : ""}</b>
          <span>${esc(fmtDateTime(c.at, T.loc))}${c.desk ? ` · ${esc(c.desk)}` : ""}${c.purpose ? ` · ${esc(c.purpose)}` : ""}</span>
        </div>
        <div class="cab-pay-right"><b class="num">${c.direction === "in" ? "+" : ""}${esc(money(c.amount || 0))} ₴</b></div>
      </div>`).join("");
      return `<div class="cab-card">
        <div class="cab-card-head"><h3>${esc(T.tr("Фактические выплаты за месяц", "Фактичні виплати за місяць", "Actual payouts this month"))}</h3></div>
        <div class="cab-pay-list">${bItems}${cItems}</div>
      </div>`;
    }

    function renderTimesheetTab() {
      if (!md) return `<div class="card"><div class="sk sk-line"></div></div>`;
      const tsList = md.timesheet || [];
      const ts = tsList[0] || { cells: {}, hours: 0, night: 0, rate: null };
      const cells = ts.cells || {};
      const trips = md.fleet_trips || {};
      const days = md.days || 30;
      const [y, mo] = month.split("-").map(Number);
      const firstDow = (new Date(y, mo - 1, 1).getDay() + 6) % 7; // Пн = 0
      const wdNames = T.idx === 1 ? ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Нд"]
        : T.idx === 2 ? ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]
        : ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
      const todayIso = new Date().toISOString().slice(0, 10);
      const workedDays = Object.keys(cells).filter((k) => {
        const c = cells[k]; return c && (Number(c[0]) > 0 || Number(c[1]) > 0);
      }).length;

      const blanks = Array.from({ length: firstDow }, () => `<div class="cab-day empty"></div>`).join("");
      const dayCells = Array.from({ length: days }, (_, i) => {
        const d = i + 1;
        const iso = `${month}-${String(d).padStart(2, "0")}`;
        const wd = new Date(y, mo - 1, d).getDay();
        const off = wd === 0 || wd === 6;
        const c = cells[String(d)] || cells[d] || [0, 0];
        const h = Number(c[0] || 0), n = Number(c[1] || 0);
        const trDay = trips[String(d)] || trips[d];
        return `<button type="button" class="cab-day${off ? " off" : ""}${h || n ? " worked" : ""}${iso === todayIso ? " today" : ""}${selDay === d ? " sel" : ""}" data-day="${d}">
          <span class="cab-day-num">${d}</span>
          ${h ? `<span class="cab-day-h num">${esc(fmtHrs(h, T.dec))}</span>` : ""}
          ${n ? `<span class="cab-day-n num">☾${esc(fmtHrs(n, T.dec))}</span>` : ""}
          ${trDay ? `<span class="cab-day-trip" title="${esc(T.tr("Есть путевой лист", "Є подорожній лист", "Has waybill"))}"></span>` : ""}
        </button>`;
      }).join("");

      let detailHtml = "";
      if (selDay) {
        const c = cells[String(selDay)] || cells[selDay] || [0, 0];
        const h = Number(c[0] || 0), n = Number(c[1] || 0);
        const rate = Number(ts.rate || 0), nk = Number((md.rules && md.rules.night_k) || 1.2);
        const dayPay = Math.round((h * rate + n * rate * nk) * 100) / 100;
        const trDay = trips[String(selDay)] || trips[selDay] || [];
        const dIso = `${month}-${String(selDay).padStart(2, "0")}`;
        detailHtml = `<div class="cab-day-detail">
          <b>${esc(fmtDate(dIso))}</b>
          <div>${h || n
            ? esc(T.tr("Днём: {h} ч · Ночью: {n} ч", "Вдень: {h} год · Вночі: {n} год", "Day: {h} h · Night: {n} h", { h: fmtHrs(h, T.dec), n: fmtHrs(n, T.dec) })) + (rate ? ` · ${esc(T.tr("≈ {s} ₴ на руки", "≈ {s} ₴ на руки", "≈ {s} ₴ net", { s: money(dayPay) }))}` : "")
            : esc(T.tr("Часы в табеле не проставлены (выходной или ещё не внесены).", "Години в табелі не проставлені (вихідний або ще не внесені).", "No hours entered for this day."))}</div>
          ${trDay.map((x) => `<div class="cab-trip-row">${esc(T.tr("Путевой лист №{no}", "Подорожній лист №{no}", "Waybill #{no}", { no: x.no || "" }))}: ${esc(x.from || "")}${x.open ? ` (${esc(T.tr("смена открыта", "зміна відкрита", "shift open"))})` : `–${esc(x.to || "")}`}${x.km != null ? ` · ${x.km} км` : ""}${x.stops ? ` · ${esc(T.tr("точек: {n}", "точок: {n}", "stops: {n}", { n: x.stops }))}` : ""}</div>`).join("")}
        </div>`;
      }

      const emp = (ov.employees || [])[0];
      const ratesHtml = emp && (emp.rates || []).length
        ? `<div class="cab-card">
            <div class="cab-card-head"><h3>${esc(T.tr("История моей ставки", "Історія моєї ставки", "My rate history"))}</h3></div>
            <div class="cab-lines">${emp.rates.map((r) => `<div class="cab-line">
              <div class="cab-line-main"><div class="cab-line-title">${esc(T.tr("С {m}", "З {m}", "From {m}", { m: fmtMonth(String(r.from).slice(0, 7), T.loc) }))}</div></div>
              <div class="cab-line-sum num">${esc(money(r.rate))} ${esc(T.tr("₴/ч", "₴/год", "₴/h"))}</div>
            </div>`).join("")}</div>
          </div>`
        : "";

      return `${renderMonthBar()}
        <div class="cab-kpis">
          <div class="cab-kpi"><div class="cab-kpi-lbl">${esc(T.tr("Рабочих дней", "Робочих днів", "Worked days"))}</div><div class="cab-kpi-val num">${workedDays}</div></div>
          <div class="cab-kpi"><div class="cab-kpi-lbl">${esc(T.tr("Часов днём / ночью", "Годин вдень / вночі", "Day / night hours"))}</div><div class="cab-kpi-val num">${esc(fmtHrs(ts.hours, T.dec))} / ${esc(fmtHrs(ts.night, T.dec))}</div></div>
          <div class="cab-kpi"><div class="cab-kpi-lbl">${esc(T.tr("Ставка в этом месяце", "Ставка в цьому місяці", "Rate this month"))}</div><div class="cab-kpi-val num">${ts.rate != null ? esc(money(ts.rate)) + " ₴" : "—"}</div></div>
        </div>
        <div class="cab-card">
          <div class="cab-card-head">
            <h3>${esc(T.tr("Календарь смен", "Календар змін", "Shift calendar"))}</h3>
            <span class="muted">${esc(T.tr("Нажмите на день для подробностей", "Натисніть на день для подробиць", "Tap any day for details"))}</span>
          </div>
          <div class="cab-cal-head">${wdNames.map((w) => `<span>${w}</span>`).join("")}</div>
          <div class="cab-cal-grid">${blanks}${dayCells}</div>
          ${detailHtml}
        </div>
        ${ratesHtml}`;
    }

    function renderDocRow(d, canVerify) {
      const stFlag = d.status === "verified"
        ? `<span class="flag ok">${esc(T.tr("Проверен", "Перевірений", "Verified"))}</span>`
        : d.status === "rejected"
          ? `<span class="flag bad">${esc(T.tr("Отклонён", "Відхилений", "Rejected"))}</span>`
          : `<span class="flag wait">${esc(T.tr("На проверке", "На перевірці", "Pending check"))}</span>`;
      let expFlag = "";
      if (d.expires_on) {
        const left = daysUntil(d.expires_on);
        if (left !== null && left < 0) expFlag = `<span class="flag bad">${esc(T.tr("Просрочен", "Прострочений", "Expired"))}</span>`;
        else if (left !== null && left <= 30) expFlag = `<span class="flag wait">${esc(T.tr("Истекает через {n} дн.", "Закінчується через {n} дн.", "Expires in {n}d", { n: left }))}</span>`;
      }
      return `<div class="cab-doc-item">
        <div class="cab-doc-left">
          <div class="cab-doc-top"><b>${esc(d.title)}</b>${stFlag}${expFlag}</div>
          <div class="cab-doc-meta">
            <span>${esc(T.kindLabel(d.kind))}</span>
            ${d.doc_number ? `<span>№ ${esc(d.doc_number)}</span>` : ""}
            ${d.issued_on ? `<span>${esc(T.tr("выдан", "виданий", "issued"))} ${esc(fmtDate(d.issued_on))}</span>` : ""}
            ${d.expires_on ? `<span>${esc(T.tr("до", "до", "until"))} ${esc(fmtDate(d.expires_on))}</span>` : ""}
            <span>${esc(fmtDate(d.created_at))}</span>
          </div>
          ${d.note ? `<div class="muted">${esc(d.note)}</div>` : ""}
          ${d.status_note ? `<div class="out-text">${esc(T.tr("Комментарий проверки:", "Коментар перевірки:", "Review note:"))} ${esc(d.status_note)}</div>` : ""}
        </div>
        <div class="cab-doc-acts">
          <button type="button" class="btn btn-sm" data-doc-view="${d.id}">${esc(T.tr("Открыть", "Відкрити", "Open"))}</button>
          ${canVerify && d.status !== "verified" ? `<button type="button" class="btn btn-sm" data-doc-ok="${d.id}">${esc(T.tr("Подтвердить", "Підтвердити", "Verify"))}</button>` : ""}
          ${canVerify && d.status !== "rejected" ? `<button type="button" class="btn btn-sm" data-doc-rej="${d.id}">${esc(T.tr("Отклонить", "Відхилити", "Reject"))}</button>` : ""}
          ${d.can_delete ? `<button type="button" class="btn btn-sm" data-doc-del="${d.id}">${esc(T.tr("Удалить", "Видалити", "Delete"))}</button>` : ""}
        </div>
      </div>`;
    }

    function renderDocsTab() {
      const dd = docsData || { docs: [], can_upload: false, can_verify: false };
      const docs = dd.docs || [];
      const p = ov.person || {};
      const emp = (ov.employees || [])[0] || {};
      const acts = (md && md.acts) || [];

      return `<div class="cab-card">
          <div class="cab-card-head">
            <h3>${esc(T.tr("Мои загруженные документы", "Мої завантажені документи", "My uploaded documents"))}</h3>
            ${dd.can_upload ? `<button type="button" class="btn btn-sm btn-primary" id="cabAddDoc">+ ${esc(T.tr("Добавить фото / документ", "Додати фото / документ", "Add photo / document"))}</button>` : ""}
          </div>
          <div class="muted">${esc(T.tr("Сюда можно прикрепить фото паспорта, ИНН, медкнижки, водительских прав, договора и любых справок — прямо с камеры телефона или файлом.", "Сюди можна прикріпити фото паспорта, ІПН, медкнижки, водійських прав, договору та будь-яких довідок — прямо з камери телефону або файлом.", "Upload photos or PDFs of your passport, tax ID, medical book, driver license, contracts, and certificates."))}</div>
          ${docs.length
            ? `<div class="cab-doc-list">${docs.map((d) => renderDocRow(d, dd.can_verify)).join("")}</div>`
            : `<div class="card empty"><p class="muted">${esc(T.tr("Документов пока нет. Нажмите «Добавить фото / документ», чтобы загрузить первый.", "Документів поки немає. Натисніть «Додати фото / документ», щоб завантажити перший.", "No documents yet. Tap «Add photo / document» to upload."))}</p></div>`}
        </div>

        <div class="cab-card">
          <div class="cab-card-head"><h3>${esc(T.tr("Мои реквизиты и данные трудоустройства", "Мої реквізити та дані працевлаштування", "Employment & personal details"))}</h3></div>
          <div class="cab-kv">
            <div class="cab-kv-item"><small>${esc(T.tr("ФИО", "ПІБ", "Full name"))}</small><b>${esc(p.full_name || "—")}</b></div>
            <div class="cab-kv-item"><small>${esc(T.tr("РНОКПП (ИНН)", "РНОКПП (ІПН)", "Tax ID"))}</small><b class="num">${esc(p.tax_id || emp.tax_id || "—")}</b></div>
            <div class="cab-kv-item"><small>${esc(T.tr("Должность", "Посада", "Position"))}</small><b>${esc(emp.position || "—")}</b></div>
            <div class="cab-kv-item"><small>${esc(T.tr("Организация", "Організація", "Company"))}</small><b>${esc(emp.company_name || (emp.is_fop ? "ФОП / МК" : "—"))}</b></div>
            <div class="cab-kv-item"><small>${esc(T.tr("Дата приёма", "Дата прийому", "Hired on"))}</small><b>${esc(fmtDate(emp.hired_on) || "—")}</b></div>
            <div class="cab-kv-item"><small>${esc(T.tr("Договор", "Договір", "Contract"))}</small><b>${emp.contract_no ? `№ ${esc(emp.contract_no)}${emp.contract_on ? ` · ${esc(fmtDate(emp.contract_on))}` : ""}` : "—"}</b></div>
            <div class="cab-kv-item"><small>IBAN</small><b class="num">${esc(emp.iban || "—")}</b></div>
            <div class="cab-kv-item"><small>${esc(T.tr("Контакты", "Контакти", "Contacts"))}</small><b>${esc(((p.contacts || []).map((c) => c.value).join(", ")) || (ov.user && ov.user.email) || "—")}</b></div>
          </div>
          <div class="cab-acts">
            <button type="button" class="btn btn-sm" id="cabPrintSlip">${esc(T.tr("Расчётный листок за {m}", "Розрахунковий лист за {m}", "Payslip for {m}", { m: fmtMonth(month, T.loc) }))}</button>
            ${acts.map((a, idx) => `<button type="button" class="btn btn-sm" data-print-act="${idx}">${esc(T.tr("Акт ФОП за {m}", "Акт ФОП за {m}", "FOP Act for {m}", { m: fmtMonth(month, T.loc) }))}</button>`).join("")}
          </div>
        </div>`;
    }

    function renderMoreTab() {
      const ad = advData || { fleet: [], cash: [], spend: [] };
      const qd = qData || { items: [], can_reply: false };
      const fleetBlocks = (ad.fleet || []).map((f) => {
        const tot = (f.data && f.data.total) || {};
        const ops = (f.data && f.data.ops) || [];
        return `<div class="cab-card">
          <div class="cab-card-head"><h3>${esc(T.tr("Мой подотчёт (водитель)", "Мій підзвіт (водій)", "My driver advances"))}</h3><span class="muted">${esc(f.driver || "")}</span></div>
          <div class="cab-kpis">
            <div class="cab-kpi accent"><div class="cab-kpi-lbl">${esc(T.tr("Остаток на руках", "Залишок на руках", "Open balance"))}</div><div class="cab-kpi-val num">${esc(money(tot.open || 0))} ₴</div></div>
            <div class="cab-kpi"><div class="cab-kpi-lbl">${esc(T.tr("Выдано под отчёт", "Видано під звіт", "Issued"))}</div><div class="cab-kpi-val num">${esc(money(tot.issued || 0))} ₴</div></div>
            <div class="cab-kpi"><div class="cab-kpi-lbl">${esc(T.tr("Отчитался / вернул", "Відзвітував / повернув", "Reported / returned"))}</div><div class="cab-kpi-val num">${esc(money(Number(tot.reported || 0) + Number(tot.returned || 0)))} ₴</div></div>
          </div>
          ${ops.length ? `<div class="cab-pay-list">${ops.map((o) => `<div class="cab-pay-item">
            <div class="cab-pay-left"><b>${esc(T.tr("Выдача", "Видача", "Advance"))}${o.doc ? ` №${esc(o.doc)}` : ""}</b><span>${esc(fmtDateTime(o.at, T.loc))} · ${esc(T.tr("выдано {a}, закрыто {c}", "видано {a}, закрито {c}", "issued {a}, closed {c}", { a: money(o.amount), c: money(o.closed) }))}</span></div>
            <div class="cab-pay-right"><b class="num">${esc(money(o.open))} ₴</b></div>
          </div>`).join("")}</div>` : `<div class="muted">${esc(T.tr("Открытых выдач под отчёт нет.", "Відкритих видач під звіт немає.", "No open advances."))}</div>`}
        </div>`;
      }).join("");

      const cashAdv = (ad.cash || []).length ? `<div class="cab-card">
        <div class="cab-card-head"><h3>${esc(T.tr("Кассовые выдачи и возвраты подотчёта", "Касові видачі та повернення підзвіту", "Cash advances & returns"))}</h3></div>
        <div class="cab-pay-list">${ad.cash.map((c) => `<div class="cab-pay-item">
          <div class="cab-pay-left"><b>${esc(T.cashLabel(c.kind))}${c.doc_no ? ` №${esc(c.doc_no)}` : ""}</b><span>${esc(fmtDateTime(c.at, T.loc))}${c.desk ? ` · ${esc(c.desk)}` : ""}${c.purpose ? ` · ${esc(c.purpose)}` : ""}</span></div>
          <div class="cab-pay-right"><b class="num">${esc(money(c.amount || 0))} ₴</b></div>
        </div>`).join("")}</div>
      </div>` : "";

      const spendCard = (ad.spend || []).length ? `<div class="cab-card">
        <div class="cab-card-head"><h3>${esc(T.tr("Мои заявки на расходы", "Мої заявки на витрати", "My expense requests"))}</h3></div>
        <div class="cab-pay-list">${ad.spend.map((r) => {
          const [stLbl, stCls] = T.spendSt(r.status);
          return `<div class="cab-pay-item">
            <div class="cab-pay-left"><b>${esc(r.recipient_name || "")}</b><span>${esc(fmtDate(r.created_at))}${r.purpose ? ` · ${esc(r.purpose)}` : ""}</span></div>
            <div class="cab-pay-right"><b class="num">${esc(money(r.amount || 0))} ${esc(r.currency || "₴")}</b><span class="flag ${stCls}">${esc(stLbl)}</span></div>
          </div>`;
        }).join("")}</div>
      </div>` : "";

      const qsCard = `<div class="cab-card">
        <div class="cab-card-head">
          <h3>${esc(T.tr("Мои вопросы по расчёту и документам", "Мої питання по розрахунку та документах", "My questions"))}</h3>
          ${!ov.preview && !ov.is_director ? `<button type="button" class="btn btn-sm btn-primary" id="cabAskBtn">+ ${esc(T.tr("Задать вопрос", "Поставити питання", "Ask a question"))}</button>` : ""}
        </div>
        ${(qd.items || []).length ? `<div class="cab-q-list">${qd.items.map((q) => `<div class="cab-q-item">
          <div class="cab-doc-top">
            <b>${esc(T.topicLabel(q.topic))}${q.month ? ` · ${esc(fmtMonth(String(q.month).slice(0, 7), T.loc))}` : ""}</b>
            <span class="flag ${q.status === "open" ? "wait" : "ok"}">${esc(q.status === "open" ? T.tr("Ждёт ответа", "Чекає відповіді", "Open") : T.tr("Есть ответ", "Є відповідь", "Answered"))}</span>
            <span class="muted">${esc(fmtDateTime(q.created_at, T.loc))}</span>
          </div>
          <div>${esc(q.message)}</div>
          ${q.reply ? `<div class="cab-q-reply"><b>${esc(q.replied_by_name || T.tr("Ответ", "Відповідь", "Reply"))}:</b> ${esc(q.reply)}</div>` : ""}
          ${qd.can_reply && q.status === "open" ? `<div class="cab-acts"><button type="button" class="btn btn-sm" data-q-reply="${q.id}">${esc(T.tr("Ответить", "Відповісти", "Reply"))}</button></div>` : ""}
        </div>`).join("")}</div>` : `<div class="muted">${esc(T.tr("Вопросов пока нет. Если в табеле или расчёте что-то непонятно — напишите прямо отсюда.", "Питань поки немає. Якщо в табелі або розрахунку щось незрозуміло — напишіть прямо звідси.", "No questions yet. Ask directly if anything in your payslip or timesheet looks unclear."))}</div>`}
      </div>`;

      return `${fleetBlocks}${cashAdv}${spendCard}${qsCard}`;
    }

    function renderInboxTab() {
      const ib = inboxData || { pending_docs: [], open_questions: [] };
      const docs = ib.pending_docs || [];
      const qs = ib.open_questions || [];
      return `<div class="cab-card">
          <div class="cab-card-head"><h3>${esc(T.tr("Документы сотрудников на проверке ({n})", "Документи співробітників на перевірці ({n})", "Employee documents to review ({n})", { n: docs.length }))}</h3></div>
          ${docs.length ? `<div class="cab-doc-list">${docs.map((d) => `<div class="cab-doc-item">
            <div class="cab-doc-left">
              <div class="cab-doc-top"><b>${esc(d.person_name)}</b> · <span>${esc(d.title)}</span></div>
              <div class="cab-doc-meta"><span>${esc(T.kindLabel(d.kind))}</span>${d.expires_on ? `<span>${esc(T.tr("до", "до", "until"))} ${esc(fmtDate(d.expires_on))}</span>` : ""}<span>${esc(fmtDateTime(d.created_at, T.loc))}</span></div>
            </div>
            <div class="cab-doc-acts">
              <button type="button" class="btn btn-sm" data-ib-view="${d.id}">${esc(T.tr("Открыть", "Відкрити", "Open"))}</button>
              <button type="button" class="btn btn-sm" data-doc-ok="${d.id}">${esc(T.tr("Подтвердить", "Підтвердити", "Verify"))}</button>
              <button type="button" class="btn btn-sm" data-doc-rej="${d.id}">${esc(T.tr("Отклонить", "Відхилити", "Reject"))}</button>
              ${ov.is_owner ? `<a class="btn btn-sm" href="#/cabinet/${d.person_id}">${esc(T.tr("Кабинет", "Кабінет", "Cabinet"))}</a>` : ""}
            </div>
          </div>`).join("")}</div>` : `<div class="muted">${esc(T.tr("Нет документов, ожидающих проверки.", "Немає документів, що очікують перевірки.", "No documents waiting for review."))}</div>`}
        </div>
        <div class="cab-card">
          <div class="cab-card-head"><h3>${esc(T.tr("Открытые вопросы сотрудников ({n})", "Відкриті питання співробітників ({n})", "Open employee questions ({n})", { n: qs.length }))}</h3></div>
          ${qs.length ? `<div class="cab-q-list">${qs.map((q) => `<div class="cab-q-item">
            <div class="cab-doc-top"><b>${esc(q.person_name)}</b> · <span>${esc(T.topicLabel(q.topic))}${q.month ? ` · ${esc(fmtMonth(String(q.month).slice(0, 7), T.loc))}` : ""}</span></div>
            <div>${esc(q.message)}</div>
            <div class="cab-acts">
              <button type="button" class="btn btn-sm btn-primary" data-q-reply="${q.id}">${esc(T.tr("Ответить", "Відповісти", "Reply"))}</button>
              ${ov.is_owner ? `<a class="btn btn-sm" href="#/cabinet/${q.person_id}">${esc(T.tr("Открыть кабинет", "Відкрити кабінет", "Open cabinet"))}</a>` : ""}
            </div>
          </div>`).join("")}</div>` : `<div class="muted">${esc(T.tr("Открытых вопросов нет.", "Відкритих питань немає.", "No open questions."))}</div>`}
        </div>`;
    }

    function renderTab() {
      if (tab === "salary") return renderSalaryTab();
      if (tab === "timesheet") return renderTimesheetTab();
      if (tab === "myday") return `<div id="cabMyDayBox"></div>`;
      if (tab === "docs") return renderDocsTab();
      if (tab === "more") return renderMoreTab();
      if (tab === "inbox") return renderInboxTab();
      return "";
    }

    function openQuestionDrawer() {
      openDrawer(`<h2 class="d-title">${esc(T.tr("Задать вопрос по расчёту", "Поставити питання по розрахунку", "Ask a question"))}</h2>
        <form class="card desk cab-form" id="cabQForm">
          <div class="field"><label>${esc(T.tr("Тема", "Тема", "Topic"))}</label>
            <select class="select input" name="topic">${Q_TOPICS.map((x) => `<option value="${esc(x[0])}"${(tab === "timesheet" && x[0] === "timesheet") || (tab === "docs" && x[0] === "documents") ? " selected" : ""}>${esc(x[T.idx + 1])}</option>`).join("")}</select></div>
          <div class="field"><label>${esc(T.tr("Месяц", "Місяць", "Month"))}</label>
            <input class="input" type="month" name="month" value="${esc(month)}"></div>
          <div class="field"><label>${esc(T.tr("Ваш вопрос", "Ваше питання", "Your question"))}</label>
            <textarea class="cab-textarea" name="message" maxlength="1000" placeholder="${esc(T.tr("Например: 14 декабря был на смене 12 часов, но в табеле пусто", "Наприклад: 14 грудня був на зміні 12 годин, але в табелі порожньо", "Describe your question"))}"></textarea></div>
          <button class="btn btn-primary" type="submit" id="cabQSend">${esc(T.tr("Отправить вопрос", "Надіслати питання", "Send question"))}</button>
        </form>`);
      const form = document.getElementById("cabQForm");
      form.onsubmit = async (e) => {
        e.preventDefault();
        const msg = form.elements.message.value.trim();
        if (msg.length < 2) { toast(T.tr("Напишите текст вопроса", "Напишіть текст питання", "Enter your question")); return; }
        const btn = document.getElementById("cabQSend"); btn.disabled = true;
        try {
          const mv = form.elements.month.value;
          await Api.rpc("cabinet_question_add", { p: { topic: form.elements.topic.value, month: mv ? mv + "-01" : null, message: msg } });
          toast(T.tr("Вопрос отправлен", "Питання надіслано", "Question sent"));
          closeDrawer();
          ov = await Api.rpc("cabinet_overview", asArg());
          if (tab === "more") qData = await Api.rpc("cabinet_questions", asArg());
          draw();
        } catch (ex) { btn.disabled = false; toast((ex && ex.message) || "error"); }
      };
    }

    function openReplyDrawer(qId) {
      openDrawer(`<h2 class="d-title">${esc(T.tr("Ответить сотруднику", "Відповісти співробітнику", "Reply to employee"))}</h2>
        <form class="card desk cab-form" id="cabRForm">
          <div class="field"><label>${esc(T.tr("Ответ", "Відповідь", "Reply"))}</label>
            <textarea class="cab-textarea" name="reply" maxlength="1000"></textarea></div>
          <button class="btn btn-primary" type="submit" id="cabRSend">${esc(T.tr("Отправить ответ", "Надіслати відповідь", "Send reply"))}</button>
        </form>`);
      const form = document.getElementById("cabRForm");
      form.onsubmit = async (e) => {
        e.preventDefault();
        const r = form.elements.reply.value.trim();
        if (!r) { toast(T.tr("Введите ответ", "Введіть відповідь", "Enter a reply")); return; }
        const btn = document.getElementById("cabRSend"); btn.disabled = true;
        try {
          await Api.rpc("cabinet_question_reply", { p: { id: qId, reply: r, status: "answered" } });
          toast(T.tr("Ответ сохранён", "Відповідь збережено", "Reply saved"));
          closeDrawer();
          await loadTabData();
        } catch (ex) { btn.disabled = false; toast((ex && ex.message) || "error"); }
      };
    }

    function openRejectDrawer(docId) {
      openDrawer(`<h2 class="d-title">${esc(T.tr("Отклонить документ", "Відхилити документ", "Reject document"))}</h2>
        <form class="card desk cab-form" id="cabRejForm">
          <div class="field"><label>${esc(T.tr("Что нужно исправить (увидит сотрудник)", "Що потрібно виправити (побачить співробітник)", "Reason (visible to employee)"))}</label>
            <input class="input" name="note" maxlength="300" placeholder="${esc(T.tr("Например: фото размытое, переснимите при свете", "Наприклад: фото розмите, перезніміть при світлі", "e.g. Blurry photo, please retake"))}"></div>
          <button class="btn btn-primary" type="submit" id="cabRejSend">${esc(T.tr("Отклонить", "Відхилити", "Reject"))}</button>
        </form>`);
      const form = document.getElementById("cabRejForm");
      form.onsubmit = async (e) => {
        e.preventDefault();
        const btn = document.getElementById("cabRejSend"); btn.disabled = true;
        try {
          await Api.rpc("cabinet_doc_verify", { p: { id: docId, status: "rejected", status_note: form.elements.note.value } });
          toast(T.tr("Документ отклонён", "Документ відхилено", "Document rejected"));
          closeDrawer();
          ov = await Api.rpc("cabinet_overview", asArg());
          await loadTabData();
        } catch (ex) { btn.disabled = false; toast((ex && ex.message) || "error"); }
      };
    }

    function bindEvents() {
      const ex = document.getElementById("cabExitPreview");
      if (ex) ex.onclick = () => { location.hash = "#/cabinet"; };
      const op = document.getElementById("cabOpenProf");
      if (op && ctx.openProfile) op.onclick = ctx.openProfile;

      main.querySelectorAll("[data-tab]").forEach((b) => {
        b.onclick = () => {
          const next = b.dataset.tab;
          if (next === tab) return;
          tab = next;
          loadTabData();
        };
      });
      main.querySelectorAll("[data-go-tab]").forEach((b) => {
        b.onclick = () => { tab = b.dataset.goTab; loadTabData(); };
      });
      const prev = document.getElementById("cabPrevMon");
      if (prev) prev.onclick = () => { month = shiftMonth(month, -1); selDay = null; loadTabData(); };
      const next = document.getElementById("cabNextMon");
      if (next) next.onclick = () => { month = shiftMonth(month, 1); selDay = null; loadTabData(); };
      main.querySelectorAll("[data-pick-mon]").forEach((b) => {
        b.onclick = () => { month = b.dataset.pickMon; selDay = null; loadTabData(); };
      });
      main.querySelectorAll("[data-day]").forEach((b) => {
        b.onclick = () => { const d = Number(b.dataset.day); selDay = selDay === d ? null : d; draw(); };
      });
      const slipBtn = document.getElementById("cabPrintSlip");
      if (slipBtn && md) slipBtn.onclick = () => printPayslipWindow(ov, md, esc, money, T, toast);
      main.querySelectorAll("[data-print-act]").forEach((b) => {
        b.onclick = () => {
          const act = (md && md.acts || [])[Number(b.dataset.printAct)];
          if (act) printActWindow(act, esc, toast, T.tr);
        };
      });
      const ask = document.getElementById("cabAskBtn");
      if (ask) ask.onclick = openQuestionDrawer;

      const addDoc = document.getElementById("cabAddDoc");
      if (addDoc && ov.person) {
        addDoc.onclick = () => openUploadDrawer(ov.person.id, ctx, T, async () => {
          ov = await Api.rpc("cabinet_overview", asArg());
          await loadTabData();
        });
      }
      main.querySelectorAll("[data-doc-view]").forEach((b) => {
        b.onclick = () => {
          const doc = ((docsData && docsData.docs) || []).find((x) => x.id === Number(b.dataset.docView));
          if (doc) openDocViewer(doc, ctx, T);
        };
      });
      main.querySelectorAll("[data-ib-view]").forEach((b) => {
        b.onclick = () => {
          const doc = ((inboxData && inboxData.pending_docs) || []).find((x) => x.id === Number(b.dataset.ibView));
          if (doc) openDocViewer(doc, ctx, T);
        };
      });
      main.querySelectorAll("[data-doc-ok]").forEach((b) => {
        b.onclick = async () => {
          b.disabled = true;
          try {
            await Api.rpc("cabinet_doc_verify", { p: { id: Number(b.dataset.docOk), status: "verified" } });
            toast(T.tr("Документ подтверждён", "Документ підтверджено", "Document verified"));
            ov = await Api.rpc("cabinet_overview", asArg());
            await loadTabData();
          } catch (ex) { b.disabled = false; toast((ex && ex.message) || "error"); }
        };
      });
      main.querySelectorAll("[data-doc-rej]").forEach((b) => {
        b.onclick = () => openRejectDrawer(Number(b.dataset.docRej));
      });
      main.querySelectorAll("[data-doc-del]").forEach((b) => {
        b.onclick = async () => {
          if (!confirm(T.tr("Удалить этот документ?", "Видалити цей документ?", "Delete this document?"))) return;
          b.disabled = true;
          try {
            const path = await Api.rpc("cabinet_doc_delete", { p_id: Number(b.dataset.docDel) });
            if (path) Api.removeFile(BUCKET, path).catch(() => {});
            toast(T.tr("Документ удалён", "Документ видалено", "Document deleted"));
            ov = await Api.rpc("cabinet_overview", asArg());
            await loadTabData();
          } catch (ex) { b.disabled = false; toast((ex && ex.message) || "error"); }
        };
      });
      main.querySelectorAll("[data-q-reply]").forEach((b) => {
        b.onclick = () => openReplyDrawer(Number(b.dataset.qReply));
      });
    }

    await loadAll();
  };

  /* ================= ВСТРОЕННЫЙ БЛОК В КАРТОЧКУ СОТРУДНИКА (Pay.openCard) ================= */
  window.adonaiStaffDocs = async function adonaiStaffDocs(box, employeeId, ctx) {
    if (!box || !employeeId) return;
    const { Api, esc, toast, closeDrawer } = ctx;
    const T = makeT(ctx.lang || "ru");
    let data = null;

    async function reload() {
      try { data = await Api.rpc("cabinet_staff_docs", { p_employee: employeeId }); } catch (_) { box.innerHTML = ""; return; }
      if (!data || !data.person_id) {
        box.innerHTML = `<div class="card"><div class="muted">${esc(T.tr("Чтобы хранить документы сотрудника и открыть личный кабинет, укажите РНОКПП или привяжите физлицо.", "Щоб зберігати документи співробітника та відкрити особистий кабінет, вкажіть РНОКПП або прив'яжіть фізособу.", "Link a person card or enter tax ID to manage documents and preview cabinet."))}</div></div>`;
        return;
      }
      const docs = data.docs || [];
      box.innerHTML = `<div class="card cab-staff-box">
        <div class="cab-card-head">
          <h3>${esc(T.tr("Документы и личный кабинет", "Документи та особистий кабінет", "Documents & personal cabinet"))}</h3>
          <div class="cab-acts">
            ${data.can_preview ? `<a class="btn btn-sm" id="cabStPrev" href="#/cabinet/${data.person_id}">${esc(T.tr("Открыть кабинет", "Відкрити кабінет", "Open cabinet"))}</a>` : ""}
            ${data.can_upload ? `<button type="button" class="btn btn-sm" id="cabStAdd">+ ${esc(T.tr("Документ", "Документ", "Document"))}</button>` : ""}
          </div>
        </div>
        ${docs.length ? `<div class="cab-doc-list">${docs.map((d) => `<div class="cab-doc-item">
          <div class="cab-doc-left">
            <div class="cab-doc-top"><b>${esc(d.title)}</b>
              <span class="flag ${d.status === "verified" ? "ok" : d.status === "rejected" ? "bad" : "wait"}">${esc(d.status === "verified" ? T.tr("Проверен", "Перевірений", "Verified") : d.status === "rejected" ? T.tr("Отклонён", "Відхилений", "Rejected") : T.tr("На проверке", "На перевірці", "Pending"))}</span>
            </div>
            <div class="cab-doc-meta"><span>${esc(T.kindLabel(d.kind))}</span>${d.expires_on ? `<span>${esc(T.tr("до", "до", "until"))} ${esc(fmtDate(d.expires_on))}</span>` : ""}</div>
          </div>
          <div class="cab-doc-acts">
            <button type="button" class="btn btn-sm" data-sdoc-view="${d.id}">${esc(T.tr("Открыть", "Відкрити", "Open"))}</button>
            ${data.can_verify && d.status !== "verified" ? `<button type="button" class="btn btn-sm" data-sdoc-ok="${d.id}">✓</button>` : ""}
            ${d.can_delete ? `<button type="button" class="btn btn-sm" data-sdoc-del="${d.id}">×</button>` : ""}
          </div>
        </div>`).join("")}</div>` : `<div class="muted">${esc(T.tr("Загруженных документов пока нет.", "Завантажених документів поки немає.", "No uploaded documents yet."))}</div>`}
      </div>`;

      const prevLink = document.getElementById("cabStPrev");
      if (prevLink) prevLink.onclick = () => { if (closeDrawer) closeDrawer(); };
      const addBtn = document.getElementById("cabStAdd");
      if (addBtn) addBtn.onclick = () => openUploadDrawer(data.person_id, ctx, T, reload);
      box.querySelectorAll("[data-sdoc-view]").forEach((b) => {
        b.onclick = () => {
          const doc = docs.find((x) => x.id === Number(b.dataset.sdocView));
          if (doc) openDocViewer(doc, ctx, T);
        };
      });
      box.querySelectorAll("[data-sdoc-ok]").forEach((b) => {
        b.onclick = async () => {
          b.disabled = true;
          try { await Api.rpc("cabinet_doc_verify", { p: { id: Number(b.dataset.sdocOk), status: "verified" } }); toast(T.tr("Подтверждено", "Підтверджено", "Verified")); reload(); }
          catch (ex) { b.disabled = false; toast((ex && ex.message) || "error"); }
        };
      });
      box.querySelectorAll("[data-sdoc-del]").forEach((b) => {
        b.onclick = async () => {
          if (!confirm(T.tr("Удалить документ?", "Видалити документ?", "Delete document?"))) return;
          b.disabled = true;
          try {
            const path = await Api.rpc("cabinet_doc_delete", { p_id: Number(b.dataset.sdocDel) });
            if (path) Api.removeFile(BUCKET, path).catch(() => {});
            toast(T.tr("Удалено", "Видалено", "Deleted"));
            reload();
          } catch (ex) { b.disabled = false; toast((ex && ex.message) || "error"); }
        };
      });
    }

    await reload();
  };
})();

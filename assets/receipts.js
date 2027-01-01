/* «Поступление товаров и услуг» — журнал и документ как в один-эс (Оля, 22.12.2026), оплаты по договору.
   Документы приходят из один-эс; здесь только просмотр. */
(() => {
  const KINDS = [["main", "Поступление товаров и услуг"], ["ntt", "Поступление в НТТ"], ["proc", "Поступление из переработки"]];
  const DOCS = {
    "Документ.ПоступлениеТоваровУслуг": "Поступление", "Документ.ПоступлениеТоваровУслугВНТТ": "Поступление в НТТ", "Документ.ПоступлениеИзПереработки": "Поступление из переработки",
    "Документ.РеализацияТоваровУслуг": "Реализация", "Документ.ВозвратТоваровОтПокупателя": "Возврат от покупателя", "Документ.ВозвратТоваровПоставщику": "Возврат поставщику",
    "Документ.ВозвратТоваровПоставщикуИзНТТ": "Возврат поставщику из НТТ", "Документ.РеализацияУслугПоПереработке": "Реализация услуг по переработке",
    "Документ.ПриходныйКассовыйОрдер": "ПКО", "Документ.РасходныйКассовыйОрдер": "РКО", "Документ.ПлатежноеПоручениеИсходящее": "Платёжка исходящая",
    "Документ.ПлатежноеПоручениеВходящее": "Платёжка входящая", "Документ.ПлатежныйОрдерСписаниеДенежныхСредств": "Платёжный ордер (списание)",
    "Документ.КорректировкаДолга": "Корректировка долга", "Остаток": "Долг на 1 января"
  };
  const RECEIPT_KIND = { "Документ.ПоступлениеТоваровУслуг": "main", "Документ.ПоступлениеТоваровУслугВНТТ": "ntt", "Документ.ПоступлениеИзПереработки": "proc" };
  /* документы, которые открываются из ордера кассы, из оплат и из долгов контрагента (Оля, 22.12.2026: «проваливаться», как в один-эс) */
  const DOC_KIND = Object.assign({ "Документ.РеализацияТоваровУслуг": "sale", "Документ.ВозвратТоваровОтПокупателя": "ret",
    "Документ.ВозвратТоваровПоставщику": "retsup", "Документ.ВозвратТоваровПоставщикуИзНТТ": "retntt" }, RECEIPT_KIND);
  const TITLES = Object.assign(Object.fromEntries(KINDS), { sale: "Реализация товаров и услуг", ret: "Возврат товаров от покупателя",
    retsup: "Возврат товаров поставщику", retntt: "Возврат товаров поставщику из НТТ", order: "Заказ покупателя", move: "Перемещение товаров", writeoff: "Списание товаров", gain: "Оприходование товаров", count: "Инвентаризация товаров", prod: "Выпуск продукции за смену", invoice: "Счёт на оплату покупателю",
    spend: "Заявка на расходование", advance: "Авансовый отчёт" });
  const SALE = { sale: 1, ret: 1, order: 1 };
  const NODEBT = { order: 1, move: 1, writeoff: 1, gain: 1, count: 1, prod: 1, invoice: 1, spend: 1, advance: 1 }, STOCK = { move: 1, writeoff: 1, gain: 1, count: 1, prod: 1 }, MONEY = { spend: 1, advance: 1 }, NOPOST = { count: 1, invoice: 1 }, NOSUM = { count: 1, prod: 1 };  // долга не создают: блок расчётов и оплаты не показываем
  const nf = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const nq = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
  const m2 = (x) => x == null || x === "" ? "" : nf.format(Number(x));
  const q3 = (x) => x == null || x === "" ? "" : nq.format(Number(x));
  const kyiv = (iso, time) => {
    if (!iso) return "";
    const d = new Date(iso); if (isNaN(d)) return String(iso).slice(0, 10).split("-").reverse().join(".");
    return d.toLocaleString("ru-RU", Object.assign({ timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit", year: "numeric" }, time ? { hour: "2-digit", minute: "2-digit", second: "2-digit" } : {})).replace(",", "");
  };
  const dateOnly = (s) => s ? String(s).slice(0, 10).split("-").reverse().join(".") : "";
  /* подписи реквизитов один-эс по-человечески; остальные — имя реквизита с пробелами */
  const LABELS = { "УсловиеПродаж": "Условие продаж", "ВидПередачи": "Вид передачи", "PRO1C_ВидВзаиморасчетов": "Вид взаиморасчётов",
    "ПредставительОрганизации": "Представитель организации", "БанковскийСчетОрганизации": "Банковский счёт организации",
    "БанковскийСчетКонтрагента": "Банковский счёт контрагента", "МестоСоставленияДокумента": "Место составления", "ТипЦенЗаМолоко": "Тип цен за молоко",
    "СпособСписанияОстаткаТоваров": "Способ списания остатка", "ЗаказПокупателя": "Заказ покупателя", "ЗаказПоставщику": "Заказ поставщику",
    "ПроцентРозничнойНаценки": "% наценки", "СуммаВРознице": "Сумма в рознице", "СхемаРеализации": "Схема реализации",
    "ПроцентАвтоматическихСкидок": "% автоскидки", "УсловиеАвтоматическойСкидки": "Условие автоскидки", "ДокументПартии": "Документ партии",
    "НоменклатурнаяГруппа": "Номенклатурная группа", "ПодразделениеОрганизации": "Подразделение организации", "СтатьяЗатрат": "Статья затрат" };
  const label = (k) => LABELS[k] || String(k).replace(/^PRO1C_/, "").replace(/([а-яё])([А-ЯЁ])/g, "$1 $2").replace(/(\S) (\S)/g, (m, a, b) => a + " " + b.toLowerCase());
  /* прочие реквизиты шапки: сервер отдаёт список {k, v} по порядку и только разрешённые (банк — по правам) */
  const extraList = (x) => Array.isArray(x) ? x.filter((e) => e && e.k && e.v != null && e.v !== "") : Object.keys(x || {}).map((k) => ({ k, v: x[k] }));
  /* колонки строк товаров из один-эс — в постоянном порядке */
  const XCOLS = ["Качество", "ЗаказПокупателя", "ЗаказПоставщику", "Заказ", "ДокументПартии", "ПроцентРозничнойНаценки", "СуммаВРознице",
    "ПроцентАвтоматическихСкидок", "УсловиеАвтоматическойСкидки", "СпособСписанияОстаткаТоваров", "СхемаРеализации"];
  const docName = (k) => DOCS[k] || DOCS[String(k).split(":")[0]] || String(k || "").replace("Документ.", "");

  /* Долг по договору словами: + контрагент должен нам, − мы должны ему */
  function debtText(b) {
    const v = Number(b) || 0;
    if (Math.abs(v) < 0.005) return { t: "Долгов нет", c: "ok" };
    return v > 0 ? { t: "Контрагент должен нам " + m2(v) + " грн", c: "in" } : { t: "Мы должны контрагенту " + m2(-v) + " грн", c: "out" };
  }
  function payState(r) {
    if (!r.settle) return { t: "—", c: "" };
    const open = Math.abs(Number(r.open) || 0), sum = Math.abs(Number(r.sum) || 0);
    if (open < 0.005) return { t: "Оплачено", c: "ok" };
    if (open >= sum - 0.005) return { t: "Не оплачено", c: "out" };
    return { t: "Осталось " + m2(open), c: "warn" };
  }
  const openingNote = (s, esc) => s.opening_act === "один-эс"
    ? `<div class="od-note">Долг на 1 января 2026 взят из один-эс (${esc(debtText(s.opening).t.toLowerCase())}), дальше по документам.</div>`
    : s.opening != null
    ? `<div class="od-note">Долг на 1 января взят из акта сверки ${esc(s.opening_act || "")}${s.opening_from ? " с " + esc(dateOnly(s.opening_from)) : ""}.</div>`
    : `<div class="od-note">Долг считается по документам с 1 января 2026: долга на 1 января из один-эс ещё нет.</div>`;

  /* ================= документ ================= */
  async function openDoc(ctx, kind, id, opts = {}) {
    const { Api, esc, openDrawer, pushDrawer, toast } = ctx;
    const show = (html) => (opts.push && pushDrawer ? pushDrawer : openDrawer)(html);
    show(`<div class="od-doc"><p class="od-muted">Открываю документ…</p></div>`);
    let d;
    try { d = await Api.rpc("receipt_doc", { p: id ? { kind, id } : { kind, no: opts.no, at: opts.at || null } }); }
    catch (e) {
      const denied = /not_allowed/.test(String((e && (e.message || e.code)) || e));
      document.querySelector("#drawerBody").innerHTML = `<div class="od-doc"><p>${denied ? "Нет доступа к этому документу." : "Не получилось открыть документ. Проверьте интернет и попробуйте ещё раз."}</p></div>`; return; }
    if (!d) { document.querySelector("#drawerBody").innerHTML = `<div class="od-doc"><p>Документ не найден: возможно, его ещё не прислал один-эс.</p></div>`; return; }
    // своя организация, но нет права на этот вид документа или склад: только вид, номер и дата (v133)
    if (d.locked) { document.querySelector("#drawerBody").innerHTML = `<div class="od-doc"><h2 class="od-title">${esc(TITLES[d.kind] || "Документ")} <span class="num">${esc(d.no || "")}</span> от <span class="num">${esc(kyiv(d.at, true))}</span></h2><p class="od-muted">Нет доступа к этому документу.</p></div>`; return; }
    const s = d.settle || {}, debt = debtText(s.balance), pays = s.links || [];
    const tabs = [];
    const tabsData = d.tabs || {};
    if ((d.goods || []).length || !(MONEY[d.kind] || d.kind === "prod")) tabs.push(["goods", `Товары (${(d.goods || []).length} поз.)`]);
    if (d.kind === "main") tabs.push(["milk", `Молоко (${(tabsData["Молоко"] || []).length} поз.)`]);
    if (!(MONEY[d.kind] || STOCK[d.kind] || d.kind === "invoice") || (tabsData["Услуги"] || []).length) tabs.push(["serv", `Услуги (${(tabsData["Услуги"] || []).length} поз.)`]);
    if (d.kind === "main" || (tabsData["ВозвратнаяТара"] || []).length) tabs.push(["tara", `Тара (${(tabsData["ВозвратнаяТара"] || []).length} поз.)`]);
    Object.keys(tabsData).filter((k) => !["Молоко", "Услуги", "ВозвратнаяТара", "ДокументыРасчетовСКонтрагентом"].includes(k) && (tabsData[k] || []).length).sort((a, b) => (b === "Продукция") - (a === "Продукция"))
      .forEach((k) => tabs.push(["x:" + k, k.replace(/([а-яё])([А-ЯЁ])/g, "$1 $2") + ` (${tabsData[k].length})`]));
    if (!MONEY[d.kind] || !tabs.length || extraList(d.extra).length) tabs.push(["more", "Дополнительно"]);
    if (!NODEBT[d.kind]) { tabs.push(["pre", "Предоплата"]); tabs.push(["pay", `Оплата (${pays.length})`]); }
    /* Шапка как в один-эс (Оля, 22.12.2026: «точно такой же, как в 1С»): пары «Подпись: [поле]» в две колонки,
       на узком экране в одну; под шапкой вкладки и таблица строк, внизу итоги справа, комментарий и ответственный. */
    const val = (v) => `<div class="od-v">${v || ""}</div>`;
    const field = (label, v) => `<span class="od-l">${esc(label)}:</span>${val(v)}`;
    const pairs = (list) => `<div class="od-form">${list.filter(Boolean).map((p) => `<div class="od-p">${p}</div>`).join("")}</div>`;
    const link = (txt, attr) => txt ? `<button type="button" class="od-link" ${attr}>${esc(txt)}</button>` : "";
    const code = (c) => c ? ` <span class="od-code num">${esc(c)}</span>` : "";
    const sd = s.doc;
    const status = !sd || sd.amt == null ? "" : Math.abs(Number(sd.open)) < 0.005 ? `<span class="od-tag ok">Оплачено</span>` : `<span class="od-tag ${Math.abs(Number(sd.open)) >= Math.abs(Number(sd.amt)) - 0.005 ? "out" : "warn"}">Не оплачено ${m2(Math.abs(sd.open))}</span>`;
    const cpVal = (d.cp_id ? link(d.cp, `data-cp="${d.cp_id}"`) : esc(d.cp)) + code(d.cp_code)
      + (d.cp_del ? ` <span class="od-tag out" title="Контрагент помечен на удаление в один-эс">удалён в один-эс</span>` : "");
    // пометка удаления самого документа — отдельно от пометки контрагента
    const delTag = d.deleted ? `<span class="od-tag out" title="Документ помечен на удаление в один-эс">Помечен на удаление</span>` : "";
    document.querySelector("#drawerBody").innerHTML = `<div class="od-doc${d.cp_del || d.deleted ? " od-doc-del" : ""}">
      <div class="od-top"><h2 class="od-title">${esc(TITLES[d.kind] || "Документ")}: ${esc([d.op, d.vp, NOPOST[d.kind] ? "" : d.posted ? "Проведен" : "Не проведен", d.state].filter(Boolean).join(". "))}</h2>${delTag}${status}</div>
      ${pairs([
        field("Номер", `<span class="num od-b">${esc(d.no)}</span><span class="od-code">от</span><span class="num">${esc(kyiv(d.at, true))}</span>`),
        !NOPOST[d.kind] && d.kind !== "spend" && `<span class="od-l">Отразить в:</span><div class="od-v od-chks"><label class="od-chk"><input type="checkbox" disabled ${d.u ? "checked" : ""}> упр. учёте</label><label class="od-chk"><input type="checkbox" disabled ${d.b ? "checked" : ""}> бух. учёте</label></div>`,
        field("Организация", d.org_id ? link(d.org, `data-co="${esc(d.org_id)}"`) : esc(d.org)),
        !STOCK[d.kind] && (d.kind !== "advance" || d.cp) && field("Контрагент", cpVal),
        MONEY[d.kind] && field(d.kind === "spend" ? "Получатель" : "Подотчётное лицо", esc(d.person || "")),
        d.kind === "spend" && field("Дата расхода", `<span class="num">${esc(d.due ? d.due.split("-").reverse().join(".") : "не указана")}</span>`),
        d.kind === "spend" && field("Откуда платить", esc([d.payform, d.from].filter(Boolean).join(", "))),
        (!MONEY[d.kind] || d.wh) && field(d.kind === "move" ? "Склад-отправитель" : d.vp === "На склад" || !d.vp ? "Склад" : d.vp, esc(d.wh || "")),
        d.kind === "move" ? field("Склад-получатель", esc(d.wh_to || "")) : !STOCK[d.kind] && (!MONEY[d.kind] || d.contract) && field("Договор", esc(d.contract || "") + code(d.contract_code)),
        !NODEBT[d.kind] && field(SALE[d.kind] ? "Заказ покупателя" : "Заказ поставщику", esc(d.order || "")),
        field("Подразделение", esc(d.dept || "")),
        (d.kind === "sale" || d.kind === "ret" || d.route) && field("Маршрут", esc(d.route || ""))
      ])}
      ${s.locked || NODEBT[d.kind] ? "" : `<div class="od-debt"><b class="od-debt-v ${debt.c}">Расчёты по договору: ${esc(debt.t)}</b>${openingNote(s, esc)}</div>`}
      <div class="od-tabs" role="tablist">${tabs.map(([k, n], i) => `<button type="button" role="tab" class="od-tab${i ? "" : " on"}" data-tab="${esc(k)}">${esc(n)}</button>`).join("")}</div>
      <div class="od-pane" id="rcPane"></div>
      <div class="od-foot">
        <div class="od-p od-pt">${MONEY[d.kind] || NOSUM[d.kind] ? "" : field("Тип цен", esc(d.price_type || "не заполнен"))}</div>
        <div class="od-tot">
          ${d.sum == null || NOSUM[d.kind] ? "" : `<span class="od-l">Всего (${esc(d.cur)}):</span><b class="od-v od-sum num">${m2(d.sum)}</b>`}
          ${d.vat_on ? `<span class="od-l">НДС${d.vat_in ? " (в т. ч.)" : " (сверху)"}:</span><b class="od-v od-sum num">${m2(d.vat)}</b>` : ""}
        </div>
      </div>
      ${pairs([field("Комментарий", esc(d.comment || "")), field("Ответственный", esc(d.resp || ""))])}
      <p class="od-muted od-src">Документ из один-эс, здесь только просмотр. Изменения вносятся в один-эс.</p>
    </div>`;
    if (ctx.askRec) ctx.askRec("doc", { kind: d.kind, no: d.no, at: d.at, cp: d.cp });
    const pane = document.querySelector("#rcPane");
    const table = (heads, rows) => rows.length ? `<div class="od-tw"><table class="od-t"><thead><tr>${heads.map((h) => `<th class="${h[2] || ""}">${esc(h[0])}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((r) => `<tr>${heads.map((h) => `<td class="${h[2] || ""}">${h[1](r)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : `<p class="od-muted">Строк нет.</p>`;
    const gen = (rows) => {
      if (!rows.length) return `<p class="od-muted">Строк нет.</p>`;
      const keys = []; rows.forEach((r) => Object.keys(r).forEach((k) => { if (!keys.includes(k)) keys.push(k); }));
      const ord = keys.filter((k) => k !== "НомерСтроки");
      return table([["№", (r) => esc(r["НомерСтроки"] || ""), "n"]].concat(ord.map((k) => [k.replace(/([а-яё])([А-ЯЁ])/g, "$1 $2"), (r) => typeof r[k] === "number" ? `<span class="num">${esc(q3(r[k]))}</span>` : esc(r[k] == null ? "" : r[k] === true ? "да" : String(r[k])), typeof rows[0][k] === "number" ? "n" : ""])), rows);
    };
    const pick = (rows, first) => rows.map((r) => { const o = {}; first.forEach((k) => { if (r[k] != null) o[k] = r[k]; }); Object.keys(r).forEach((k) => { if (!(k in o)) o[k] = r[k]; }); return o; });
    const draw = (k) => {
      if (k === "goods") {
        const ntt = d.kind === "ntt";
        // все остальные заполненные колонки строки из один-эс (качество, заказ, наценка…)
        const xKeys = [], xNum = {};
        (d.goods || []).forEach((r) => Object.keys(r.x || {}).forEach((x) => { if (!xKeys.includes(x)) xKeys.push(x); if (typeof r.x[x] === "number") xNum[x] = 1; }));
        xKeys.sort((a, b) => (XCOLS.indexOf(a) + 1 || 99) - (XCOLS.indexOf(b) + 1 || 99));
        pane.innerHTML = table([
          ["№", (r) => r.n, "n"], ["Артикул", (r) => esc(r.article || "")], ["Код", (r) => `<span class="num">${esc(r.code || "")}</span>`],
          ["Номенклатура", (r) => r.goods_id && ctx.openGoods ? `<button type="button" class="od-link" data-goods="${r.goods_id}">${esc(r.name || "")}</button>` : esc(r.name || "")]]
          .concat((d.goods || []).some((r) => r.ngroup) ? [["Номенклатурная группа", (r) => esc(r.ngroup || "")]] : []).concat([
          ["Ед. мест", (r) => esc(r.unit_pl || "")], ["Мест", (r) => q3(r.places), "n"], ["Количество", (r) => q3(r.qty), "n"], ["Ед.", (r) => esc(r.unit || "") + (r.coef && Number(r.coef) !== 1 ? ` <span class="od-muted">×${q3(r.coef)}</span>` : "")],
          ["Цена", (r) => m2(r.price), "n"]])
        .concat((d.goods || []).some((r) => r.disc) ? [["% скидки", (r) => r.disc ? q3(r.disc) : "", "n"]] : []).concat([["Сумма", (r) => m2(r.sum), "n"]]).concat(ntt ? [["Цена в рознице", (r) => m2(r.retail), "n"]] : [])
         .concat((d.goods || []).some((r) => r.vat) ? [["% НДС", (r) => esc(r.vat_rate || "")], ["НДС", (r) => m2(r.vat), "n"]] : [])
         .concat((d.goods || []).some((r) => r.wh && r.wh !== d.wh) ? [["Склад", (r) => esc(r.wh || "")]] : [])
         .concat(xKeys.map((k) => [label(k), (r) => { const v = (r.x || {})[k]; return typeof v === "number" ? q3(v) : esc(v == null ? "" : v === true ? "да" : v); }, xNum[k] ? "n" : ""])), d.goods || []);
      } else if (k === "milk") pane.innerHTML = gen(pick(tabsData["Молоко"] || [], ["НомерСтроки", "Сорт", "НатКГ", "Жирность", "Белок", "БазКГ", "Цена", "СуммаМолоко"]));
      else if (k === "serv") pane.innerHTML = gen(pick(tabsData["Услуги"] || [], ["НомерСтроки", "Номенклатура", "Содержание", "Количество", "Цена", "Сумма", "СтатьяЗатрат", "Подразделение"]));
      else if (k === "tara") pane.innerHTML = gen(tabsData["ВозвратнаяТара"] || []);
      else if (k.startsWith("x:")) pane.innerHTML = gen(pick(tabsData[k.slice(2)] || [], ["НомерСтроки", "Номенклатура", "Содержание", "ЕдиницаИзмерения", "Количество", "Цена", "Сумма"]));
      else if (k === "pre") pane.innerHTML = (tabsData["ДокументыРасчетовСКонтрагентом"] || []).length ? gen(tabsData["ДокументыРасчетовСКонтрагентом"]) : `<p class="od-muted">Предоплата не зачитывалась.</p>`;
      else if (k === "more") pane.innerHTML = pairs([
          field("Входящий номер", esc(d.in_no || "")), field("Входящая дата", esc(dateOnly(d.in_at))),
          !MONEY[d.kind] && !STOCK[d.kind] && field("Грузоотправитель", esc(d.shipper || "")), !MONEY[d.kind] && !STOCK[d.kind] && field("Грузополучатель", esc(d.consignee || "")),
          SALE[d.kind] && field("Торговый агент", esc(d.agent || "")), SALE[d.kind] && field("Получил", esc(d.got || "")),
          SALE[d.kind] && field("Адрес доставки", esc(d.addr || ""))]
          .concat(extraList(d.extra).map((e) => field(label(e.k), esc(e.v === true ? "да" : e.v)))));
      else if (k === "pay") pane.innerHTML = pays.length ? table([
          ["Документ", (x) => esc(docName(x.kind))], ["Номер", (x) => `<span class="num">${esc(x.no || "")}</span>`], ["Дата", (x) => `<span class="num">${esc(kyiv(x.at))}</span>`],
          ["Касса / счёт", (x) => esc(x.desk || "")], ["Как зачтено", (x) => x.locked ? `<span class="od-muted">нет доступа</span>` : esc(x.how === "doc" ? "в один-эс указан этот документ" : "по очереди: самый старый долг")],
          ["Сумма", (x) => x.locked ? "" : m2(x.amt), "n"],
          ["", (x) => { const rk = !x.locked && DOC_KIND[x.kind]; return rk ? `<button type="button" class="od-link" data-open="${esc(rk)}" data-id="${esc(String(x.doc).split(":")[1])}">открыть</button>` : ""; }]
        ], pays) : `<p class="od-muted">Оплат по этому документу ещё нет.</p>`;
      pane.querySelectorAll("[data-goods]").forEach((b) => b.onclick = () => ctx.openGoods && ctx.openGoods(Number(b.dataset.goods)));
      pane.querySelectorAll("[data-open]").forEach((b) => b.onclick = () => openDoc(ctx, b.dataset.open, b.dataset.id, { push: true }));
    };
    const box = document.querySelector("#drawerBody .od-doc");
    box.querySelectorAll(".od-tab").forEach((b) => b.onclick = () => { box.querySelectorAll(".od-tab").forEach((x) => x.classList.toggle("on", x === b)); draw(b.dataset.tab); });
    box.querySelectorAll("[data-cp]").forEach((b) => b.onclick = () => ctx.cpPeek && ctx.cpPeek(Number(b.dataset.cp)));
    box.querySelectorAll("[data-co]").forEach((b) => b.onclick = () => ctx.coPeek && ctx.coPeek(b.dataset.co));
    draw(opts.tab && tabs.some(([k]) => k === opts.tab) ? opts.tab : tabs[0][0]);
    if (opts.tab) box.querySelectorAll(".od-tab").forEach((x) => x.classList.toggle("on", x.dataset.tab === opts.tab));
  }

  /* ================= взаиморасчёты в карточке контрагента ================= */
  async function settleBox(el, cpId, ctx) {
    if (!el) return;
    const { Api, esc } = ctx;
    el.innerHTML = `<div class="d-section">Взаиморасчёты по договорам</div><p class="od-muted">Считаю…</p>`;
    let res;
    try { res = await Api.rpc("cp_settle", { p: { cp: cpId } }); } catch (e) { el.innerHTML = ""; return; }
    const list = (res && res.contracts) || [], acts = (res && res.acts) || [];
    if (!list.length && !acts.length) { el.innerHTML = ""; return; }
    const same = (a, b) => Math.abs(Number(a || 0) - Number(b || 0)) < 0.01;
    // последний сверенный акт по договору (или по всем договорам организации)
    const lastAgreed = (c) => acts.find((a) => a.agreed && (a.contract === c.contract || (!a.contract && a.org === c.org)));
    const actRow = (a) => {
      const old = a.ours == null, ok = !old && same(a.end, a.ours);
      return `<div class="od-act${ok || old ? "" : " bad"}" data-act="${esc(a.id)}"><span><b>Акт ${esc(a.no || "")}</b> на ${esc(dateOnly(a.to))}
          <small>${esc(a.contract_name || "все договоры") + (a.org ? " · " + esc(a.org) : "") + (a.upr ? "" : " · по бух. учёту")}</small></span>
        <span class="od-tag ${a.agreed ? "ok" : "warn"}">${a.agreed ? "Сверен с контрагентом" : "Не сверен"}</span>
        <span class="od-actsum">По акту: ${esc(debtText(a.end).t)}<small>${old ? "Акт за 2025 год: документов до 2026 года на сайте нет, сравнить не с чем" : ok ? "У нас столько же" : "У нас: " + esc(debtText(a.ours).t) + " · разница " + m2(Math.abs(Number(a.end) - Number(a.ours)))}</small></span></div>`;
    };
    const total = list.reduce((a, c) => a + Number(c.balance || 0), 0), dt = debtText(total);
    if (!list.length) { el.innerHTML = `<div class="d-section">Акты сверки из один-эс · ${acts.length}</div><div class="od-acts">${acts.slice(0, 6).map(actRow).join("")}</div>`; return; }
    el.innerHTML = `<div class="d-section">Взаиморасчёты по договорам · <span class="od-debt ${dt.c}">${esc(dt.t)}</span></div>
      <div class="od-cons">${list.map((c, i) => {
        const b = debtText(c.balance), open = c.open || [];
        const la = lastAgreed(c);
        return `<details class="od-con"${i === 0 && open.length ? " open" : ""}><summary><span><b>${esc(c.name || "Договор")}</b> <span class="od-muted num">${esc(c.code || "")}</span><small>${esc([c.kind, c.org].filter(Boolean).join(" · "))}${la ? " · сверен актом " + esc(la.no || "") + " на " + esc(dateOnly(la.to)) : ""}</small></span>
          <span class="od-debt ${b.c}">${esc(b.t)}</span></summary>
          ${open.length ? `<div class="od-open">${open.map((x) => {
            const rk = DOC_KIND[x.kind];
            return `<button type="button" class="od-orow"${rk ? ` data-open="${rk}" data-id="${esc(x.id)}"` : " disabled"}><span>${esc(docName(x.kind))} <b class="num">${esc(x.no || "")}</b><small>${esc(kyiv(x.at))}${x.comment ? " · " + esc(x.comment) : ""}</small></span>
              <span class="num">${m2(Math.abs(x.amt))}<small class="${Number(x.open) < 0 ? "out" : "in"}">${Number(x.open) < 0 ? "не оплачено" : "не закрыто"} ${m2(Math.abs(x.open))}</small></span></button>`;
          }).join("")}</div>` : `<p class="od-muted">Все документы по договору закрыты.</p>`}
          ${openingNote(c, esc)}
        </details>`;
      }).join("")}</div>
      ${acts.length ? `<div class="d-section">Акты сверки из один-эс · ${acts.length}</div><div class="od-acts">${acts.slice(0, 6).map(actRow).join("")}</div>
        ${acts.length > 6 ? `<details class="od-more-acts"><summary>Ещё ${acts.length - 6}</summary><div class="od-acts">${acts.slice(6).map(actRow).join("")}</div></details>` : ""}` : ""}
      <a class="btn od-go" href="#/receipts" data-cpgo="${cpId}">Поступления этого контрагента</a>`;
    el.querySelectorAll("[data-open]").forEach((b) => b.onclick = () => openDoc(ctx, b.dataset.open, b.dataset.id, { push: true }));
    const go = el.querySelector("[data-cpgo]"); if (go) go.onclick = () => { try { sessionStorage.setItem("adonai.receipts.cp", String(cpId)); } catch (_) { /* private mode */ } ctx.closeDrawer && ctx.closeDrawer(); };
  }

  // журнал этих документов — assets/docs-journal.js
  window.adonaiReceipts = {};
  window.adonaiReceipts.openDoc = openDoc;
  window.adonaiReceipts.DOC_KIND = DOC_KIND;
  window.adonaiReceipts.settleBox = settleBox;
})();

// Адонай: инструменты помощника по кассе, складским документам, молоку и контрагентам (v14, 24.12.2026, замечание № 4, Оля «Научи помощника»).
// Только чтение. Каждый запрос идёт входом самого человека через те же функции базы, что и страницы сайта:
// права «смотрит», кассы, организации, склады и скрытые реквизиты проверяет база. Проверка прав здесь (areas) — вторая, чтобы не предлагать закрытое.
// В чате сотрудников этих инструментов нет: ответ там читают все, а у читателей могут быть разные кассы и склады.
type Row = Record<string, unknown>;
type Db = { rpc: (fn: string, args?: Row) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>; from: (t: string) => any };
export type SiteCtx = { db: Db; areas: Record<string, string>; today: string };
export type SiteTool = {
  areas: string[];
  tool: { name: string; description: string; input_schema: { type: "object"; properties: Row; required?: string[] } };
  run: (c: SiteCtx, i: Row) => Promise<unknown>;
};

const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const clean = (s: unknown, n = 60) => String(s ?? "").replace(/[^\p{L}\p{N} .\-_'’/№]/gu, " ").replace(/\s+/g, " ").trim().slice(0, n);
const cut = (v: unknown, n = 90) => { const t = String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, n); return t || undefined; };
const num = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const r2 = (v: unknown) => Math.round(num(v) * 100) / 100;
const lim = (n: unknown, d: number, max: number) => Math.max(1, Math.min(max, Number.isFinite(Number(n)) && n != null ? Math.floor(Number(n)) : d));
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const same = (a: unknown, b: string) => String(a ?? "").toLowerCase().includes(b.toLowerCase());
const KD = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit" });
const KT = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
const kday = (v: unknown) => (v ? KD.format(new Date(String(v))) : undefined);
const ktime = (v: unknown) => (v ? KT.format(new Date(String(v))) : undefined);
export const can = (c: { areas: Record<string, string> }, ...a: string[]) => a.some((x) => Object.hasOwn(c.areas, x));

// Отказ базы — это либо «закрыто человеку», либо сбой самого сайта («permission denied for table …»: функция читает закрытую таблицу). Человек со всеми правами не должен слышать «нет доступа» (замечание № 5).
export const dbFail = (e: { message: string; code?: string; hint?: string; details?: string }): string =>
  /permission denied for/.test(e.message) ? "technical failure on the site, not a matter of this person's access and not missing data: say that this report does not open now because of a fault on the site and that it has to be fixed there; offer what other tools give; never advise to change access or tables"
    : /not_allowed|forbidden|42501/.test(e.message + (e.code || "")) ? (e.details === "purpose" ? "no access: search by payment purpose is closed to this person; the same query without filters.purpose works" : "no access: this data is closed to this person")
    : /57014|statement timeout/.test(e.message + (e.code || "")) ? "the query was too slow and was stopped, this is not missing data: take a shorter period or a simpler grouping"
    : e.message + (e.hint ? ` (${e.hint})` : "");
async function rpc<T>(c: SiteCtx, fn: string, args?: Row): Promise<T> {
  const { data, error } = await c.db.rpc(fn, args);
  if (error) throw new Error(dbFail(error));
  return data as T;
}
// Период: по умолчанию с начала месяца по сегодня.
function period(c: SiteCtx, i: Row, max: number): { from: string; to: string } | { error: string } {
  const to = isDate(i.to) ? i.to : isDate(i.from) && i.from > c.today ? i.from : c.today;
  const from = isDate(i.from) ? i.from : to.slice(0, 8) + "01";
  if (from > to) return { error: "from is later than to" };
  if (daysBetween(from, to) >= max) return { error: `period too long: at most ${max} days per call, ask for a part or split it` };
  return { from, to };
}
const dates = {
  from: { type: "string", description: "Start date YYYY-MM-DD (Kyiv), inclusive; default: the 1st of this month" },
  to: { type: "string", description: "End date YYYY-MM-DD (Kyiv), inclusive; default: today" },
};

// ---------- Касса ----------
type Desk = { id: string; name: string; mine?: boolean; active?: boolean };
async function desk(c: SiteCtx, name: unknown): Promise<{ id?: string } | { error: string }> {
  const q = clean(name); if (!q) return {};
  const all = ((await rpc<Desk[]>(c, "cash_desks_list")) || []).filter((d) => d.mine);
  const hit = all.filter((d) => same(d.name, q));
  const one = hit.length === 1 ? hit[0] : hit.find((d) => d.name.toLowerCase() === q.toLowerCase());
  return one ? { id: one.id } : { error: `cash desk not found or not open to this person. Open desks: ${all.map((d) => d.name).join(", ") || "none"}` };
}

// ---------- Складские документы ----------
const KINDS: Record<string, { k: string; area: string; ru: string; step: number }> = {
  receipt: { k: "main", area: "doc.receipt", ru: "Поступление товаров и услуг", step: 31 },
  receipt_shops: { k: "ntt", area: "doc.receipt_ntt", ru: "Поступление в НТТ", step: 31 },
  receipt_processing: { k: "proc", area: "doc.receipt_proc", ru: "Поступление из переработки", step: 93 },
  sale: { k: "sale", area: "doc.sale", ru: "Реализация товаров и услуг", step: 10 }, // тысячи документов в месяц: берём частями
  return_from_customer: { k: "ret", area: "doc.ret", ru: "Возврат от покупателя", step: 31 },
  return_to_supplier: { k: "retsup", area: "doc.retsup", ru: "Возврат поставщику", step: 93 },
  return_from_shops: { k: "retntt", area: "doc.retntt", ru: "Возврат поставщику из НТТ", step: 93 },
};
const DOC_AREAS = Object.values(KINDS).map((x) => x.area);
const KIND_PROP = { type: "string", enum: Object.keys(KINDS), description: Object.entries(KINDS).map(([k, v]) => `${k} = ${v.ru}`).join("; ") };
type JDoc = { id: string; no: string; at: string; op?: string; sum?: number; cur?: string; cp?: string; cp_code?: string; contract?: string; wh?: string; org?: string; dept?: string; settle?: boolean; open?: number; comment?: string };
type J = { total: { n: number; sum: number; open: number }; rows: JDoc[]; has_more: boolean };
const GROUP: Record<string, ((r: JDoc) => string) | undefined> = {
  counterparty: (r) => (r.cp || "—") + (r.cp_code ? ` (${r.cp_code})` : ""), warehouse: (r) => r.wh || "без склада", organization: (r) => r.org || "—",
  department: (r) => r.dept || "Не распределено", day: (r) => kday(r.at) || "—",
};

// ---------- Молоко ----------
type MPage = { total: number; rows: { day?: string; fresh?: boolean; void?: string | null; over?: string | null; cells?: unknown[] }[] };
const REPEAT = "some deliveries may be written twice, in the table and on the site; both are counted, so the total is not final. Say so; to decide: Молочное сырьё → Сверка с один-эс";
const cellNum = (v: unknown) => (typeof v === "number" ? v : null);

// ---------- Контрагенты ----------
type Cp = { id: number; name: string; code?: string; no_1c?: string; kind?: string; parent_name?: string; ops?: number; income?: number; expense?: number; last_op?: string };
async function findCp(c: SiteCtx, q: string, n: number): Promise<Cp[]> {
  const s = clean(q); if (!s) return [];
  const { data, error } = await c.db.from("site_counterparties").select("id,name,code,no_1c,kind,parent_name,ops,income,expense,last_op")
    .or(`name.ilike.*${s}*,code.ilike.*${s}*,no_1c.ilike.*${s}*`).order("last_op", { ascending: false, nullsFirst: false }).limit(n);
  if (error) throw new Error(error.message);
  return data || [];
}
const cpShort = (r: Cp) => ({ id: r.id, name: cut(r.name), code_1c: r.no_1c || undefined, tax_code: r.code || undefined });

export const SITE_TOOLS: SiteTool[] = [
  {
    areas: ["cash.journal"],
    tool: {
      name: "cash_operations",
      description: "Cash desk entries (касса: ПКО and РКО), newest first: when, which desk, how much, from or to whom, what for; plus totals for the period and per desk with opening and closing balance. " +
        "Moves between desks and to or from the bank are given apart (moves), they are not income or expense. For groupings by month, item or person use query_data with dataset cash if you have it.",
      input_schema: { type: "object", properties: { ...dates, desk: { type: "string", description: "Part of the cash desk's name" }, direction: { type: "string", enum: ["in", "out"] },
        counterparty: { type: "string", description: "Part of the name" }, q: { type: "string", description: "Text in the name, purpose or document number" },
        min_amount: { type: "number" }, max_amount: { type: "number" }, limit: { type: "integer", description: "Entries to list, default 15, max 40; 0 = totals only" } } },
    },
    run: async (c, i) => {
      const p = period(c, i, 92); if ("error" in p) return p;
      const d = await desk(c, i.desk); if ("error" in d) return d;
      const a: Row = { ...p, desk: d.id, dir: i.direction === "in" || i.direction === "out" ? i.direction : undefined, cp: clean(i.counterparty) || undefined, q: clean(i.q) || undefined };
      if (Number.isFinite(Number(i.min_amount)) && i.min_amount != null) a.amin = Number(i.min_amount);
      if (Number.isFinite(Number(i.max_amount)) && i.max_amount != null) a.amax = Number(i.max_amount);
      const j = await rpc<{ totals: Row; by_desk: Row[]; rows: Row[]; filtered: boolean; pending?: { n: number; sum: number } }>(c, "cash_journal", { p: a });
      const n = i.limit === 0 ? 0 : lim(i.limit, 15, 40), rows = (j.rows || []).filter((r) => !r.cancelled_at);
      return {
        period: p, totals: { income: r2(j.totals?.income), expense: r2(j.totals?.expense), moves_in: r2(j.totals?.moves_in), moves_out: r2(j.totals?.moves_out), entries: num(j.totals?.count) },
        desks: (j.by_desk || []).map((k) => ({ desk: k.name, currency: k.currency, ...(j.filtered && !d.id ? {} : { opening: r2(k.opening), closing: r2(k.closing) }),
          income: r2(k.income), expense: r2(k.expense), last_entry: ktime(k.last_op_at) })),
        handed_not_received: j.pending?.n ? { n: j.pending.n, sum: r2(j.pending.sum) } : undefined,
        entries: rows.slice(0, n).map((r) => ({ no: r.onec_no || r.doc_no, at: ktime(r.op_at), desk: r.desk_name, type: r.direction === "in" ? "ПКО" : "РКО", amount: r2(r.amount), internal: r.internal || undefined,
          who: cut(r.counterparty) || cut(r.onec_who) || cut(r.peer_desk), item: cut(r.item_name, 60), purpose: cut(r.purpose, 120), org: cut(r.company, 60), dept: cut(r.onec_dept, 40), by: cut(r.entered_by_name, 40) })),
        more: Math.max(0, num(j.totals?.count) - Math.min(n, rows.length)), page: "Финансы → Касса",
      };
    },
  },
  {
    areas: ["cash.journal"],
    tool: {
      name: "cash_expected",
      description: "Expected cash receipts for one day (ожидаемые, плановые поступления в кассу): who usually pays that day, how much, and what has already come. An estimate from shipments and the last 6 weeks, not a promise. Today, a past day of this year or up to 7 days ahead; one day per call.",
      input_schema: { type: "object", properties: { day: { type: "string", description: "YYYY-MM-DD (Kyiv), default today" }, desk: { type: "string", description: "Part of the cash desk's name; default: all desks open to the person" }, limit: { type: "integer", description: "Payers to list per desk, default 15, max 40" } } },
    },
    run: async (c, i) => {
      const day = isDate(i.day) ? i.day : c.today; if (daysBetween(c.today, day) > 7) return { error: "at most 7 days ahead" };
      const d = await desk(c, i.desk); if ("error" in d) return d;
      const all = ((await rpc<(Desk & { currency?: string })[]>(c, "cash_desks_list")) || []).filter((k) => k.mine && k.active !== false && (!d.id || k.id === d.id));
      if (!all.length) return { error: "no cash desk is open to this person" };
      type E = { total: number; n: number; came: number; left: number; left_n: number; rows: Row[] };
      const out = await Promise.all(all.slice(0, 8).map(async (k) => {
        const e = await rpc<E>(c, "cash_expect", { p: { desk: k.id, day } }), rows = [...(e.rows || [])].sort((a, b) => num(b.amount) - num(a.amount)), n = lim(i.limit, 15, 40);
        return { desk: k.name, currency: k.currency, expected: r2(e.total), payers: num(e.n), already_came: r2(e.came), still_expected: r2(e.left), still_payers: num(e.left_n),
          list: rows.slice(0, n).map((r) => ({ who: cut(r.counterparty), kind: r.kind === "retail" ? "shop takings" : "buyer", expected: r2(r.amount), basis: r.why === "ship" ? "shipment of that day" : "usual for this weekday", paid: r.paid == null ? undefined : r2(r.paid) })), more: Math.max(0, rows.length - n) };
      }));
      return { day, estimate: true, desks: out, page: "Финансы → Касса → черновики дня" };
    },
  },
  {
    areas: ["cash.journal", "sales.handover"],
    tool: {
      name: "cash_handovers",
      description: "Takings handed over by the shops and points (сдача выручки): who handed over how much and for which day, and whether the cash desk received it. status: pending = handed over, not received yet; received; diff = the desk received another amount.",
      input_schema: { type: "object", properties: { ...dates, status: { type: "string", enum: ["pending", "received", "diff"] }, point: { type: "string", description: "Part of the point's name" }, limit: { type: "integer" } } },
    },
    run: async (c, i) => {
      const p = period(c, i, 92); if ("error" in p) return p;
      let rows = ((await rpc<Row[]>(c, "handover_list", { p: { ...p, status: ["pending", "received", "diff"].includes(String(i.status)) ? i.status : undefined } })) || []).filter((r) => !r.cancelled_at);
      const cutOff = rows.length >= 500, q = clean(i.point); if (q) rows = rows.filter((r) => same(r.point, q));
      const by = new Map<string, { n: number; sum: number }>();
      for (const r of rows) { const g = by.get(String(r.point)) || { n: 0, sum: 0 }; g.n++; g.sum += num(r.amount); by.set(String(r.point), g); }
      return { period: p, n: rows.length, sum: r2(rows.reduce((s, r) => s + num(r.amount), 0)), incomplete: cutOff || undefined,
        by_point: [...by].map(([point, g]) => ({ point, n: g.n, sum: r2(g.sum) })).sort((a, b) => b.sum - a.sum).slice(0, 30),
        rows: rows.slice(0, lim(i.limit, 10, 30)).map((r) => ({ day: r.day, point: cut(r.point), amount: r2(r.amount), desk: r.desk, received: r.cash_op_id ? ktime(r.op_at) || true : false, received_amount: r.cash_op_id ? r2(r.op_amount) : undefined })),
        page: "Продажи → Сдача выручки" };
    },
  },
  {
    areas: DOC_AREAS,
    tool: {
      name: "goods_docs",
      description: "Warehouse documents that came from 1C (один-эс): receipts, sales, returns. Gives how many, the total sum, what is still unpaid, the newest documents, and totals by counterparty, warehouse, organization, department or day (group_by). " +
        "Raw milk receipts are among kind receipt. There are no stock balances here and no totals by product: only documents with their sums. Longest period 93 days, 31 for sale.",
      input_schema: { type: "object", properties: { kind: KIND_PROP, ...dates, q: { type: "string", description: "Counterparty's name, 1C code or tax code, document number, or text of the comment" },
        organization: { type: "string", description: "Part of the own organization's name" }, unpaid: { type: "boolean", description: "Only documents not fully paid" },
        group_by: { type: "string", enum: Object.keys(GROUP) }, limit: { type: "integer", description: "Documents or groups to list, default 10, max 40" } }, required: ["kind"] },
    },
    run: async (c, i) => {
      const k = KINDS[String(i.kind)]; if (!k) return { error: "unknown kind" };
      if (!can(c, k.area)) return { error: `no access: «${k.ru}» is closed to this person` };
      const p = period(c, i, k.k === "sale" ? 31 : 93); if ("error" in p) return p;
      let org: string | undefined; const oq = clean(i.organization);
      if (oq) {
        const list = ((await rpc<{ orgs?: { id: string; name: string }[] }>(c, "receipt_filters", { p: { kind: k.k } }))?.orgs || []).filter((o) => same(o.name, oq));
        const one = list.length === 1 ? list[0] : list.find((o) => o.name.toLowerCase() === oq.toLowerCase());
        if (!one) return { error: list.length ? `several organizations match, ask which: ${list.slice(0, 10).map((o) => o.name).join("; ")}` : "no such organization among those open to this person" };
        org = one.id;
      }
      const group = GROUP[String(i.group_by)], n = lim(i.limit, 10, 40), step = group && k.k === "sale" ? 3 : k.step;
      const parts: { from: string; to: string }[] = [];
      for (let b = p.to; b >= p.from; b = addDays(b, -step)) { const a = addDays(b, 1 - step); parts.push({ from: a < p.from ? p.from : a, to: b }); }
      const got: J[] = [];
      let incomplete = false;
      const one = async (x: { from: string; to: string }) => {
        const j = await rpc<J>(c, "receipt_journal", { p: { kind: k.k, ...x, q: clean(i.q) || undefined, org, unpaid: i.unpaid === true, off: 0, lim: group ? 1000 : n } });
        if (group && j.has_more) incomplete = true;
        return j;
      };
      for (let s = 0; s < parts.length; s += 3) got.push(...(await Promise.all(parts.slice(s, s + 3).map(one)))); // новые части первыми
      const rows = got.flatMap((j) => j.rows || []);
      const out: Row = { kind: k.ru, period: p, documents: got.reduce((s, j) => s + num(j.total?.n), 0), sum: r2(got.reduce((s, j) => s + num(j.total?.sum), 0)),
        unpaid: r2(Math.abs(got.reduce((s, j) => s + num(j.total?.open), 0))), newest_document: ktime(rows[0]?.at), page: k.k === "main" || k.k === "ntt" || k.k === "proc" ? "Склад → Поступление товаров и услуг" : undefined };
      if (group) {
        const by = new Map<string, { n: number; sum: number }>();
        for (const r of rows) { const g = group(r), x = by.get(g) || { n: 0, sum: 0 }; x.n++; x.sum += num(r.sum); by.set(g, x); }
        const l = [...by].map(([key, g]) => ({ key: cut(key), n: g.n, sum: r2(g.sum) }));
        l.sort(i.group_by === "day" ? (a, b) => String(a.key).localeCompare(String(b.key)) : (a, b) => b.sum - a.sum);
        const show = i.group_by === "day" ? l : l.slice(0, n);
        return { ...out, groups: show, more_groups: l.length - show.length, ...(incomplete ? { warning: "the groups do not cover all documents; ask for a shorter period" } : {}) };
      }
      return { ...out, rows: rows.slice(0, n).map((r) => ({ no: r.no, at: ktime(r.at), counterparty: cut(r.cp), code: r.cp_code, sum: r2(r.sum), currency: r.cur && r.cur !== "грн" ? r.cur : undefined, unpaid: r.settle ? r2(Math.abs(num(r.open))) : undefined,
        warehouse: cut(r.wh, 60), org: cut(r.org, 60), dept: cut(r.dept, 40), op: cut(r.op, 40), comment: cut(r.comment, 80) })) };
    },
  },
  {
    areas: DOC_AREAS,
    tool: {
      name: "goods_doc",
      description: "One warehouse document from 1C with its lines: goods, quantity, price, sum (for raw milk: kilograms, fat). Give the kind and the number, and the date if you know it (numbers repeat).",
      input_schema: { type: "object", properties: { kind: KIND_PROP, no: { type: "string", description: "Document number exactly as in 1C" }, date: { type: "string", description: "YYYY-MM-DD" } }, required: ["kind", "no"] },
    },
    run: async (c, i) => {
      const k = KINDS[String(i.kind)]; if (!k) return { error: "unknown kind" };
      if (!can(c, k.area)) return { error: `no access: «${k.ru}» is closed to this person` };
      const no = String(i.no ?? "").trim().slice(0, 40); if (!no) return { error: "give the document number" };
      const d = await rpc<Row & { goods?: Row[]; tabs?: Record<string, Row[]>; settle?: { locked?: boolean; doc?: { amt?: number; open?: number } } }>(c, "receipt_doc", { p: { kind: k.k, no, at: isDate(i.date) ? i.date : null } });
      if (!d) return { error: "no such document on the site; it may not have come from 1C yet" };
      if (d.locked) return { error: "no access: this document is closed to this person" };
      const goods = d.goods || [], tabs: Row = {};
      for (const t of ["Молоко", "Услуги"]) if (d.tabs?.[t]?.length) tabs[t] = d.tabs[t].slice(0, 15);
      return { kind: k.ru, no: d.no, at: ktime(d.at), posted: d.posted, deleted: d.deleted || undefined, org: cut(d.org), counterparty: cut(d.cp), code: d.cp_code, contract: cut(d.contract), warehouse: cut(d.wh), dept: cut(d.dept), responsible: cut(d.resp),
        sum: r2(d.sum), currency: d.cur, vat: d.vat == null ? undefined : r2(d.vat), unpaid: d.settle && !d.settle.locked && d.settle.doc?.open != null ? r2(Math.abs(num(d.settle.doc.open))) : undefined, comment: cut(d.comment, 200),
        goods: goods.slice(0, 40).map((g) => ({ name: cut(g.name), code: g.code, qty: num(g.qty), unit: g.unit, price: r2(g.price), sum: r2(g.sum) })), more_lines: Math.max(0, goods.length - 40), ...tabs };
    },
  },
  {
    areas: ["sales.orders"],
    tool: {
      name: "goods",
      description: "The product catalogue (номенклатура) from 1C: find products by name, 1C code or article, with group, unit and price; one product found = also its packing units and all its price types. No stock balances.",
      input_schema: { type: "object", properties: { q: { type: "string" }, limit: { type: "integer" } }, required: ["q"] },
    },
    run: async (c, i) => {
      const words = clean(i.q).toLowerCase().split(" ").filter(Boolean); if (!words.length) return { error: "give a part of the name or a code" };
      type G = { id: number; no?: string; name: string; article?: string; unit?: string; price?: number; group?: string; active?: boolean };
      const all = (await rpc<G[] | null>(c, "sales_catalog", { p: { all: true } })) || [];
      let hit = all.filter((g) => g.no === String(i.q).trim() || g.article === String(i.q).trim());
      const by = (f: (g: G) => string) => all.filter((g) => { const s = f(g).toLowerCase(); return words.every((w) => s.includes(w)); });
      if (!hit.length) hit = by((g) => `${g.name} ${g.no || ""} ${g.article || ""}`);
      if (!hit.length) hit = by((g) => `${g.name} ${g.group || ""}`); // по группе — когда в названиях не нашлось
      hit.sort((a, b) => Number(b.active !== false) - Number(a.active !== false));
      const n = lim(i.limit, 15, 40), short = (g: G) => ({ name: cut(g.name), code: g.no, article: g.article || undefined, unit: g.unit, price: g.price == null ? undefined : r2(g.price), group: cut(g.group, 60), inactive: g.active === false || undefined });
      if (hit.length !== 1) return { found: hit.length, goods: hit.slice(0, n).map(short), more: Math.max(0, hit.length - n), page: "Справочники → Номенклатура" };
      const d = await rpc<{ units?: Row[]; prices?: Row[]; vat?: string } | null>(c, "goods_card", { p: { id: hit[0].id } });
      return { found: 1, ...short(hit[0]), vat: d?.vat, units: (d?.units || []).slice(0, 8).map((u) => ({ name: u.name, coef: u.coef, weight: u.weight ?? undefined })),
        prices: (d?.prices || []).slice(0, 30).map((x) => ({ type: cut(x.type, 60), price: r2(x.price), at: kday(x.at) })), more_prices: Math.max(0, (d?.prices || []).length - 30), page: "Справочники → Номенклатура" };
    },
  },
  {
    areas: ["milk.docs"],
    tool: {
      name: "milk_intake",
      description: "Raw milk received (поступление молока) by day and supplier from the milk register on the site (the staff's table «Молоко» and entries made on the site): kilograms, average fat, sum, average price. last_day = the last day with data: later days are not loaded yet, which is not zero.",
      input_schema: { type: "object", properties: { ...dates, supplier: { type: "string", description: "Part of the supplier's or route's name" }, group_by: { type: "string", enum: ["supplier", "day"], description: "Default supplier" }, limit: { type: "integer" } } },
    },
    run: async (c, i) => {
      const p = period(c, i, 62); if ("error" in p) return p;
      const q = clean(i.supplier), page = (off: number) => rpc<MPage>(c, "milk_register", { p: { action: "page", tab: 0, a: p.from, b: p.to, q, offset: off } });
      const [first, newest] = await Promise.all([page(0), rpc<MPage>(c, "milk_register", { p: { action: "page", tab: 0, a: null, b: c.today, q: "", offset: 0 } })]);
      const rows = [...(first.rows || [])], MAX = 2000;
      for (let off = 50; off < Math.min(first.total, MAX); off += 200) (await Promise.all([0, 50, 100, 150].filter((x) => off + x < Math.min(first.total, MAX)).map((x) => page(off + x)))).forEach((x) => rows.push(...(x.rows || [])));
      const by = new Map<string, { kg: number; units: number; fatKg: number; sum: number; n: number }>(), all = { kg: 0, units: 0, fatKg: 0, sum: 0, n: 0 };
      let noWeight = 0, maybe = 0;
      for (const r of rows) {
        const x = r.cells || []; if (r.void || r.over === "same" || r.over === "diff" || (q && !same(x[2], q))) continue;   // та же поставка есть накладной сайта: считаем её один раз
        if (r.over) maybe++;
        const kg = cellNum(x[5]), fat = cellNum(x[6]), sum = cellNum(x[15]); if (kg == null) { noWeight++; continue; }
        const key = i.group_by === "day" ? String(r.day) : cut(x[2]) || "—", g = by.get(key) || { kg: 0, units: 0, fatKg: 0, sum: 0, n: 0 };
        for (const t of [g, all]) { t.kg += kg; t.sum += sum || 0; t.n++; if (fat != null) { t.units += kg * fat; t.fatKg += kg; } }
        by.set(key, g);
      }
      const fmt = (g: typeof all) => ({ kg: Math.round(g.kg), fat: g.fatKg ? r2(g.units / g.fatKg) : undefined, sum: r2(g.sum), price: g.kg ? r2(g.sum / g.kg) : undefined, receipts: g.n });
      const l = [...by].map(([k, g]) => ({ ...(i.group_by === "day" ? { day: k } : { supplier: k }), ...fmt(g) })) as (Row & { kg: number })[];
      if (i.group_by === "day") l.sort((a, b) => String(b.day).localeCompare(String(a.day))); else l.sort((a, b) => b.kg - a.kg);
      const n = lim(i.limit, i.group_by === "day" ? 31 : 15, 62), last = (newest.rows || []).find((r) => !r.void)?.day;
      return { period: p, last_day: last, ...(last && last < p.to ? { warning: `data only up to ${last}; later days are not loaded yet` } : {}), total: all.n ? fmt(all) : "no receipts in this period in the register",
        no_weight: noWeight || undefined, possible_repeat: maybe ? REPEAT : undefined, incomplete: first.total > MAX || undefined, rows: l.slice(0, n), more: Math.max(0, l.length - n), page: "Производство → Молочное сырьё" };
    },
  },
  {
    areas: ["milk.report"],
    tool: {
      name: "milk_report",
      description: "Milk by month and by year since 2023: received kg, sum and fat, sold raw, used in production, finished product, fat loss; by year the products made and the suppliers. For questions about months, years, trends and what was produced. The table goes up to archive_to.",
      input_schema: { type: "object", properties: { show: { type: "string", enum: ["months", "products", "suppliers"], description: "Default months" }, year: { type: "integer", description: "Default this year" }, limit: { type: "integer" } } },
    },
    run: async (c, i) => {
      const d = (await rpc<{ months?: Row[]; products?: Row[]; suppliers?: Row[]; archive_to?: string; maybe?: Row[] } | null>(c, "milk_report", { p: {} })) || {};
      const y = lim(i.year, Number(c.today.slice(0, 4)), 2100), n = lim(i.limit, 15, 40), base = { year: y, table_up_to: d.archive_to, page: "Производство → Молочное сырьё", ...((d.maybe || []).some((r) => String(r.m).startsWith(String(y))) ? { possible_repeat: REPEAT } : {}) };
      if (i.show === "products" || i.show === "suppliers") {
        const l = ((i.show === "products" ? d.products : d.suppliers) || []).filter((r) => num(r.y) === y);
        return { ...base, [i.show]: l.slice(0, n).map((r) => ({ name: cut(r.p ?? r.w), kg: r.kg, sum: r.sum })), more: Math.max(0, l.length - n), total_kg: Math.round(l.reduce((s, r) => s + num(r.kg), 0)) };
      }
      const m = (d.months || []).filter((r) => String(r.m).startsWith(String(y)));
      const s = (k: string) => Math.round(m.reduce((a, r) => a + num(r[k]), 0));
      return { ...base, keys: "in = received, sold = sold raw, used = used in production, out = finished product, loss = fat loss %", months: m.map((r) => ({ month: String(r.m).slice(0, 7), in_kg: r.in_kg, in_sum: r.in_sum, fat: r.fat, sold_kg: r.sold_kg, used_kg: r.used_kg, out_kg: r.out_kg, loss: r.loss })),
        year_total: { in_kg: s("in_kg"), in_sum: s("in_sum"), sold_kg: s("sold_kg"), used_kg: s("used_kg"), out_kg: s("out_kg") } };
    },
  },
  {
    areas: ["milk.check"],
    tool: {
      name: "milk_check",
      description: "Differences between 1C and the milk table or site entries (сверка молока): the open ones, with kilograms and sums on both sides, and whether the check itself is fresh (state ok / stale and reasons).",
      input_schema: { type: "object", properties: { supplier: { type: "string" }, limit: { type: "integer" } } },
    },
    run: async (c, i) => {
      const d = await rpc<{ rows?: Row[]; checked_at?: string; health?: { state?: string; reasons?: string[]; onec_last_day?: string; data_last_day?: string } }>(c, "milk_check", { p: { action: "list", all: false } });
      const q = clean(i.supplier), rows = (d.rows || []).filter((r) => r.status === "open" && (!q || same(r.partner, q))), n = lim(i.limit, 10, 30);
      return { open: rows.length, checked_at: ktime(d.checked_at), state: d.health?.state, reasons: d.health?.reasons, last_day_1c: d.health?.onec_last_day, last_day_table: d.health?.data_last_day,
        rows: rows.slice(0, n).map((r) => ({ day: r.day, supplier: cut(r.partner), kg_1c: r.c_kg, sum_1c: r.c_sum, kg_table: r.t_kg, sum_table: r.t_sum })), more: Math.max(0, rows.length - n), page: "Производство → Молочное сырьё" };
    },
  },
  {
    areas: ["ref.cps"],
    tool: {
      name: "counterparty_card",
      description: "One counterparty: its contracts from 1C, the debt on each (balance > 0: they owe us, < 0: we owe them), the last movement and the unpaid documents. Give the name, the 1C code or the tax code. If several match, you get the list: ask which one.",
      input_schema: { type: "object", properties: { q: { type: "string" }, id: { type: "integer", description: "The id from an earlier result" } } },
    },
    run: async (c, i) => {
      let cp: Cp | undefined; const id = Number(i.id);
      if (Number.isInteger(id) && id > 0) {
        const r = await c.db.from("site_counterparties").select("id,name,code,no_1c,kind,parent_name,ops,income,expense,last_op").eq("id", id).maybeSingle();
        if (r.error) throw new Error(r.error.message); cp = r.data || undefined;
      } else {
        const l = await findCp(c, String(i.q ?? ""), 12), q = String(i.q ?? "").trim().toLowerCase();
        const ex = l.filter((x) => [x.name, x.code, x.no_1c].some((v) => String(v ?? "").toLowerCase() === q));
        if (ex.length === 1) cp = ex[0]; else if (l.length === 1) cp = l[0]; else if (l.length) return { several: l.map(cpShort) };
      }
      if (!cp) return { error: "no such counterparty" };
      type Ct = { name?: string; code?: string; org?: string; balance?: number; last?: string; open?: { kind?: string; no?: string; at?: string; amt?: number; open?: number }[] };
      const d = await rpc<{ contracts?: Ct[] }>(c, "cp_settle", { p: { cp: cp.id } }), ct = d?.contracts || [];
      const live = ct.filter((x) => Math.abs(num(x.balance)) >= 0.01), total = r2(ct.reduce((s, x) => s + num(x.balance), 0));
      return { ...cpShort(cp), parent: cut(cp.parent_name), ...(can(c, "bank.journal") && cp.ops ? { bank: { operations: cp.ops, income: r2(cp.income), expense: r2(cp.expense), last: kday(cp.last_op) } } : {}),
        debt: ct.length ? { total, meaning: total > 0 ? "they owe us" : total < 0 ? "we owe them" : "no debt", basis: "1C documents, only the organizations open to this person" } : "no movements in 1C open to this person",
        contracts: live.sort((a, b) => Math.abs(num(b.balance)) - Math.abs(num(a.balance))).slice(0, 12).map((x) => ({ contract: cut(x.name), code: x.code, org: cut(x.org, 60), balance: r2(x.balance), last: kday(x.last), unpaid_docs: (x.open || []).length,
          oldest: (x.open || []).slice(0, 5).map((o) => ({ doc: String(o.kind || "").replace("Документ.", ""), no: o.no, at: kday(o.at), sum: r2(o.amt), left: r2(o.open) })) })),
        contracts_without_debt: ct.length - live.length, more: Math.max(0, live.length - 12), page: "Справочники → Контрагенты" };
    },
  },
];

// Что рассказать модели об этих данных. Общая часть одинакова для всех (кешируется), закрытое — отдельной строкой.
export const SITE_PROMPT = `
Cash, warehouses, milk, counterparties (you have only the tools open to this person)
- cash_operations: single cash entries (ПКО, РКО), balances of the desks at the start and end of a period. cash_handovers: takings handed over by the points.
- cash_expected: expected receipts of a day («кто сегодня должен заплатить», «плановые поступления»). Always say it is an estimate, and never add it to the money that has come.
- goods_docs, goods_doc: receipts, sales and returns from 1C, by document. goods: the product catalogue and prices.
- milk_intake: raw milk by day and supplier. milk_report: by month and year, products made. milk_check: differences with 1C.
- counterparty_card: contracts, debt and unpaid documents of one counterparty. For «who owes us most» use debts if you have it.
  «что пришло на склад вчера» → goods_docs receipt for that day, group_by warehouse; «сколько продали за неделю» → goods_docs sale, group_by day; «что в накладной 123» → goods_doc;
  «кто сдал больше всего молока» → milk_intake; «сколько молока в октябре» → milk_report; «сколько в кассе» → cash_desks; «кому выдали из кассы вчера» → cash_operations direction out.
- Sales documents are goods shipped, not money received: money is the bank and the cash desks. Returns are separate documents: when asked for net sales, take them away and say so.

What the site does not have yet: say it in one line, never estimate it
- Stock balances (остатки товаров на складах), moves between warehouses, and totals of one product across documents. Offer the documents instead.
- 1C is still used next to this site, so a figure is as fresh as the last exchange. When a result has last_day, newest_document, last_entry, table_up_to, warning, incomplete or state stale, and the question touches later days, say up to which date the data goes. Missing data is not zero.
- If a tool says «no access» or a topic is closed to this person, say that they have no access and that Оля gives it; don't hint at what is there, and don't try another tool to get around it.`;

const TOPICS: [string, string[]][] = [
  ["bank", ["bank.journal"]], ["cash desk journal", ["cash.journal"]], ["warehouse documents", DOC_AREAS], ["product catalogue", ["sales.orders"]], ["milk register", ["milk.docs"]],
  ["milk by month and year", ["milk.report"]], ["milk check", ["milk.check"]], ["counterparties and their contracts", ["ref.cps"]], ["reports and debts", ["acc.reports"]],
];
export const closedNote = (c: { areas: Record<string, string> }) => {
  const l = TOPICS.filter(([, a]) => !can(c, ...a)).map(([t]) => t);
  return l.length ? ` Closed to this person: ${l.join(", ")}.` : "";
};

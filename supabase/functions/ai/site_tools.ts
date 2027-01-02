// Адонай: инструменты помощника по кассе, складским документам, молоку и контрагентам (v14, 24.12.2026, замечание № 4, Оля «Научи помощника»; cash_expected — v16, 28.12.2026, замечание № 5; cost_report — 28.12.2026, DONAI-REPORTS-001).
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

export const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
export const clean = (s: unknown, n = 60) => String(s ?? "").replace(/[^\p{L}\p{N} .\-_'’/№]/gu, " ").replace(/\s+/g, " ").trim().slice(0, n);
export const cut = (v: unknown, n = 90) => { const t = String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, n); return t || undefined; };
export const num = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
export const r2 = (v: unknown) => Math.round(num(v) * 100) / 100;
export const lim = (n: unknown, d: number, max: number) => Math.max(1, Math.min(max, Number.isFinite(Number(n)) && n != null ? Math.floor(Number(n)) : d));
export const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
export const same = (a: unknown, b: string) => String(a ?? "").toLowerCase().includes(b.toLowerCase());
const KD = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit" });
const KT = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
export const kday = (v: unknown) => (v ? KD.format(new Date(String(v))) : undefined);
export const ktime = (v: unknown) => (v ? KT.format(new Date(String(v))) : undefined);
export const can = (c: { areas: Record<string, string> }, ...a: string[]) => a.some((x) => Object.hasOwn(c.areas, x));

export async function rpc<T>(c: SiteCtx, fn: string, args?: Row): Promise<T> {
  const { data, error } = await c.db.rpc(fn, args);
  if (error) throw new Error(/not_allowed|forbidden|42501/.test(error.message + (error.code || "")) ? "no access: this data is closed to this person" : error.message);
  return data as T;
}
// Период: по умолчанию с начала месяца по сегодня.
export function period(c: SiteCtx, i: Row, max: number): { from: string; to: string } | { error: string } {
  const to = isDate(i.to) ? i.to : isDate(i.from) && i.from > c.today ? i.from : c.today;
  const from = isDate(i.from) ? i.from : to.slice(0, 8) + "01";
  if (from > to) return { error: "from is later than to" };
  if (daysBetween(from, to) >= max) return { error: `period too long: at most ${max} days per call, ask for a part or split it` };
  return { from, to };
}
export const dates = {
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
export type MPage = { total: number; rows: { day?: string; fresh?: boolean; void?: string | null; over?: string | null; cells?: unknown[] }[] };
export const REPEAT = "some deliveries may be written twice, in the table and on the site; both are counted, so the total is not final. Say so; to decide: Молочное сырьё → Сверка с один-эс";
// Как сайт сейчас получает таблицу «Молоко». Нет права на сверку или сбой — молчим, цифры важнее.
export const milkTable = async (c: SiteCtx) => {
  if (!can(c, "milk.check")) return undefined;
  try {
    const h = (await rpc<{ health?: Row } | null>(c, "milk_sync", { p: { action: "state" } }))?.health; if (!h) return undefined;
    return { how: h.mode === "manual" ? "NOT connected yet: the site has only an old copy, new rows of the staff's table don't come by themselves. To connect: Молочное сырьё → Сверка с один-эс → «Настроить» (the owner)"
      : h.mode === "closed" ? "the staff's table is no longer kept, only entries of the site count" : h.fresh ? "connected and fresh" : "connected, but the copy lags behind the table", copied_up_to: h.day ?? undefined, last_load: ktime(h.ok_at), last_check: ktime(h.seen_at) };
  } catch { return undefined; }
};
const cellNum = (v: unknown) => { if (typeof v === "number") return v; const t = typeof v === "string" ? v.replace(/\s/g, "").replace(",", ".") : ""; return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null; }; // число бывает записано текстом, «500,5»

// ---------- Затраты ----------
type Cost = { from: string; to: string; cells: { item: number | null; mon: string; sum: number; n: number }[]; items: { id: number; name: string; grp: string; in_costs: boolean }[]; companies: { id: string; name: string }[]; desks: { id: string; name: string }[] };
const SRC: Record<string, string> = { bank: "Банк", cash: "Касса", adv: "Подотчёт" };
const costs = async <T>(c: SiteCtx, p: Row): Promise<T> => {
  try { return await rpc<T>(c, "report_costs", { p }); }
  catch (e) { throw /timeout|57014|canceling statement/i.test(String((e as Error).message)) ? new Error("the report took too long: ask for a shorter period, for example a month or a quarter") : e; }
};
// Часть названия → одна запись; точное совпадение главнее. Не нашлось или нашлось несколько — называем, что есть.
export function pick<T extends { name: string }>(l: T[], q: string, what: string): T | { error: string } {
  const h = l.filter((x) => same(x.name, q)), one = h.length === 1 ? h[0] : h.find((x) => x.name.toLowerCase() === q.toLowerCase());
  return one || { error: `${what}: ${h.length ? "several match, ask which one" : "not found or not open to this person"}: ${(h.length ? h : l).slice(0, 40).map((x) => x.name).join(", ") || "none"}` };
}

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
      description: "Cash desk entries (касса: ПКО and РКО), newest first or, with sort: amount, the largest first: when, which desk, how much, from or to whom, what for; plus totals for the period and per desk with opening and closing balance. " +
        "Moves between desks and to or from the bank are given apart (moves), they are not income or expense; where they went is in moves_list. For groupings by month, item or person use query_data with dataset cash if you have it.",
      input_schema: { type: "object", properties: { ...dates, desk: { type: "string", description: "Part of the cash desk's name" }, direction: { type: "string", enum: ["in", "out"] },
        counterparty: { type: "string", description: "Part of the name" }, q: { type: "string", description: "Text in the name, purpose or document number" },
        min_amount: { type: "number" }, max_amount: { type: "number" }, sort: { type: "string", enum: ["newest", "amount"], description: "amount = the largest first, without moves" }, limit: { type: "integer", description: "Entries to list, default 15, max 40; 0 = totals only" } } },
    },
    run: async (c, i) => {
      const p = period(c, i, 92); if ("error" in p) return p;
      const d = await desk(c, i.desk); if ("error" in d) return d;
      const a: Row = { ...p, desk: d.id, dir: i.direction === "in" || i.direction === "out" ? i.direction : undefined, cp: clean(i.counterparty) || undefined, q: clean(i.q) || undefined };
      if (Number.isFinite(Number(i.min_amount)) && i.min_amount != null) a.amin = Number(i.min_amount);
      if (Number.isFinite(Number(i.max_amount)) && i.max_amount != null) a.amax = Number(i.max_amount);
      type CJ = { totals: Row; by_desk: Row[]; rows: Row[]; filtered: boolean; pending?: { n: number; sum: number } };
      const j = await rpc<CJ>(c, "cash_journal", { p: a }), live = (x: CJ) => (x.rows || []).filter((r) => !r.cancelled_at), big = i.sort === "amount";
      const part = [a.dir && `direction ${a.dir}`, a.cp && `name «${a.cp}»`, a.q && `text «${a.q}»`, a.amin != null && `from ${a.amin}`, a.amax != null && `up to ${a.amax}`].filter(Boolean).join(", "); // с отбором остальное не «0», а не спрошено
      const n = i.limit === 0 ? 0 : lim(i.limit, 15, 40), all = live(j), full = all.length >= num(j.totals?.count), moves = all.filter((r) => r.internal);
      let rows = all;
      if (big) { // журнал отдаёт не больше 500 строк: если их больше, ищем крупные по порогу суммы, пока не наберётся сколько просили
        rows = all.filter((r) => !r.internal);
        if (!full) for (const amin of [1_000_000, 300_000, 100_000, 30_000, 10_000, 3_000, 1_000]) {
          if (amin <= num(a.amin)) break;
          const x = await rpc<CJ>(c, "cash_journal", { p: { ...a, amin } }), got = live(x);
          if (got.length < num(x.totals?.count)) break; // порог слишком низкий, прежний набор полный
          rows = got.filter((r) => !r.internal); if (rows.length >= n) break;
        }
        rows = [...rows].sort((x, y) => num(y.amount) - num(x.amount));
      }
      return {
        period: p,
        ...(part ? { counted: `totals, sums per desk and entries cover only what was asked for (${part}). The rest of the desk's income, expenses and moves is not here: that is not zero, ask again without the filter to see it` } : {}),
        totals: { ...(a.dir === "out" ? {} : { income: r2(j.totals?.income), moves_in: r2(j.totals?.moves_in) }), ...(a.dir === "in" ? {} : { expense: r2(j.totals?.expense), moves_out: r2(j.totals?.moves_out) }), entries: num(j.totals?.count) },
        desks: (j.by_desk || []).map((k) => ({ desk: k.name, currency: k.currency, ...(j.filtered && !d.id ? {} : { opening: r2(k.opening), closing: r2(k.closing) }),
          ...(a.dir === "out" ? {} : { income: r2(k.income) }), ...(a.dir === "in" ? {} : { expense: r2(k.expense) }), last_entry: ktime(k.last_op_at) })),
        handed_not_received: j.pending?.n ? { n: j.pending.n, sum: r2(j.pending.sum) } : undefined,
        moves_list: moves.length ? moves.slice(0, 10).map((r) => ({ at: ktime(r.op_at), desk: r.desk_name, type: r.direction === "in" ? "in" : "out", amount: r2(r.amount), what: cut(r.purpose, 120) || cut(r.peer_desk) || "not written" })) : undefined,
        order: big ? "largest first" : "newest first, not by size",
        entries: rows.slice(0, n).map((r) => ({ no: r.onec_no || r.doc_no, at: ktime(r.op_at), desk: r.desk_name, type: r.direction === "in" ? "ПКО" : "РКО", amount: r2(r.amount), internal: r.internal || undefined,
          who: cut(r.counterparty) || cut(r.onec_who) || cut(r.peer_desk), item: cut(r.item_name, 60), purpose: cut(r.purpose, 120), org: cut(r.company, 60), dept: cut(r.onec_dept, 40), by: cut(r.entered_by_name, 40) })),
        more: Math.max(0, num(j.totals?.count) - (big ? moves.length : 0) - Math.min(n, rows.length)), page: "Финансы → Касса",
      };
    },
  },
  {
    areas: ["cash.journal"],
    tool: {
      name: "cash_expected",
      description: "Money expected at the cash desks on one day (ожидаемые, плановые поступления), past or future, at most 7 days ahead: for each open desk how much is expected, already received and still to come, and who pays (customers, points). " +
        "An estimate: a customer = the day's shipment or what they usually pay on that weekday, a point = its usual takings on that weekday. For several days, totals or a chart use query_data or add_chart with dataset cash_plan.",
      input_schema: { type: "object", properties: { day: { type: "string", description: "YYYY-MM-DD, default today, at most 7 days ahead" }, desk: { type: "string", description: "Part of the cash desk's name" }, only_left: { type: "boolean", description: "Only those who have not paid yet" }, limit: { type: "integer", description: "Payers to list per desk, default 15, max 40" } } },
    },
    run: async (c, i) => {
      const day = isDate(i.day) ? i.day : c.today;
      if (day > addDays(c.today, 7)) return { error: `expected money is known at most 7 days ahead, up to ${addDays(c.today, 7)}` };
      const d = await desk(c, i.desk); if ("error" in d) return d;
      const desks = ((await rpc<(Desk & { kind?: string })[]>(c, "cash_desks_list")) || []).filter((k) => k.mine && k.active !== false && k.kind !== "collector" && (!d.id || k.id === d.id)), n = lim(i.limit, 15, 40);
      if (!desks.length) return { error: "no expected money for this desk: it is counted for the main cash desks only" };
      type E = { by_ship?: boolean; total?: number; came?: number; left?: number; n?: number; rows?: { counterparty?: string; kind?: string; amount?: number; why?: string; paid?: number | null }[] };
      const out = await Promise.all(desks.map(async (k) => {
        const e = await rpc<E>(c, "cash_expect", { p: { desk: k.id, day } }), rows = (e?.rows || []).filter((r) => i.only_left !== true || r.paid == null).sort((a, b) => num(b.amount) - num(a.amount));
        return { desk: k.name, expected: r2(e?.total), received: r2(e?.came), still_expected: r2(e?.left), payers: num(e?.n), based_on: e?.by_ship ? "shipments of the day" : "usual payments on this weekday",
          rows: rows.slice(0, n).map((r) => ({ who: cut(r.counterparty), type: r.kind === "retail" ? "point" : "customer", expected: r2(r.amount), received: r.paid == null ? undefined : r2(r.paid) })), more: Math.max(0, rows.length - n) };
      }));
      return { day, estimate: true, expected: r2(out.reduce((s, x) => s + x.expected, 0)), received: r2(out.reduce((s, x) => s + x.received, 0)), still_expected: r2(out.reduce((s, x) => s + x.still_expected, 0)), desks: out, page: "Финансы → Касса, черновики дня" };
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
    areas: ["cash.journal", "cash.book"],
    tool: {
      name: "cash_closing_status",
      description: "Cash desk closing & physical bill-by-bill count (закрытие кассы, факт пересчёта, недостача или излишек) for a day: book balance, whether the cashier closed the desk on that day, counted fact, difference at close, live difference if backdated edits happened later, who counted and when. Use when asked whether a cash desk was closed, what the actual cash count/shortage/surplus is, or why a cash balance does not match.",
      input_schema: { type: "object", properties: { day: { type: "string", description: "Date YYYY-MM-DD (Kyiv); default today" }, desk: { type: "string", description: "Part of the cash desk's name" } } },
    },
    run: async (c, i) => {
      const p_day = isDate(i.day) ? i.day : c.today;
      if (p_day > c.today) return { error: `day ${p_day} has not come yet; today is ${c.today}` };
      const res = await rpc<{ day?: string; today?: string; desks?: Row[] }>(c, "cash_closing_status", { p_day });
      const q = clean(i.desk);
      let desks = Array.isArray(res?.desks) ? res.desks : [];
      if (q) {
        const hit = desks.filter((x) => same(x.name, q));
        if (!hit.length) return { error: `cash desk not found or not open to this person. Open desks: ${desks.map((x) => x.name).join(", ") || "none"}` };
        desks = hit;
      }
      const fmt = (x: unknown) => {
        if (!x || typeof x !== "object") return undefined;
        const o = x as Row;
        return {
          day: o.day, at: ktime(o.at), counted_fact: r2(o.counted), book_at_close: r2(o.book),
          diff_at_close: r2(o.diff), live_diff: r2(o.live_diff), by_bills: o.has_bills === true,
          who: cut(o.who, 60), note: cut(o.note, 160),
        };
      };
      return {
        day: res?.day || p_day,
        source: "Касса Адонай (фиксированный факт пересчёта и учётный остаток 1С/кассы)",
        meaning: "diff < 0 = недостача (shortage), diff > 0 = излишек (surplus); live_diff !== diff_at_close means entries were added or changed backdated after closing",
        desks: desks.map((d) => ({
          desk: cut(d.name, 60), currency: d.currency, book_balance: r2(d.book), closed_on_day: d.closed === true,
          day_count: fmt(d.day_count),
          last_count: d.closed ? undefined : fmt(d.last_count),
        })),
        page: "Финансы → Касса",
      };
    },
  },
  {
    areas: ["cash.journal", "cash.book"],
    tool: {
      name: "cash_closed_alerts",
      description: "«Сторож закрытой кассы» alerts: documents added, edited, cancelled or moved backdated into an already closed cash period (from 1C or site). Use when asked why a cash balance changed after closing, who edited a closed day, or whether there are open cash guard alerts.",
      input_schema: { type: "object", properties: { desk: { type: "string", description: "Part of the cash desk's name" }, include_resolved: { type: "boolean", description: "Include already resolved alerts; default false (open only)" }, limit: { type: "integer", description: "Alerts to list, default 20, max 40" } } },
    },
    run: async (c, i) => {
      const d = await desk(c, i.desk); if ("error" in d) return d;
      const res = await rpc<{ open_count?: number; rows?: Row[] }>(c, "cash_closed_alerts_list", {
        p_desk: d.id || null,
        p_include_resolved: i.include_resolved === true,
      });
      const rows = Array.isArray(res?.rows) ? res.rows : [];
      const n = lim(i.limit, 20, 40);
      const EV: Record<string, string> = {
        backdated_insert: "добавлен задним числом",
        amount_changed: "изменена сумма",
        cancelled: "удалён или отменён",
        date_moved: "перенесена дата",
        direction_changed: "изменён вид (ПКО/РКО)",
      };
      return {
        source: "Сторож закрытой кассы (контроль правок задним числом после закрытия кассы)",
        open_count: num(res?.open_count),
        include_resolved: i.include_resolved === true,
        rows: rows.slice(0, n).map((a) => ({
          id: a.id, desk: cut(a.desk_name, 60), currency: a.currency,
          event: EV[String(a.event_kind)] || cut(a.event_kind, 40),
          doc_no: cut(a.doc_no, 40), doc_at: ktime(a.doc_at), closed_at: ktime(a.closed_at),
          type: a.direction === "in" ? "ПКО" : "РКО",
          old_amount: a.old_amount == null ? undefined : r2(a.old_amount),
          new_amount: a.new_amount == null ? undefined : r2(a.new_amount),
          delta: a.delta == null ? undefined : r2(a.delta),
          who: cut(a.counterparty, 70), responsible: cut(a.responsible, 60),
          detected_at: ktime(a.detected_at),
          resolved: !!a.resolved_at, resolved_by: cut(a.resolved_by_name, 60), resolve_note: cut(a.resolve_note, 140),
        })),
        more: Math.max(0, rows.length - n),
        page: "Финансы → Касса",
      };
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
        group_by: { type: "string", enum: Object.keys(GROUP) }, sort: { type: "string", enum: ["newest", "amount"], description: "Order of the documents: amount = the largest first" }, limit: { type: "integer", description: "Documents or groups to list, default 10, max 40" } }, required: ["kind"] },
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
      const group = GROUP[String(i.group_by)], n = lim(i.limit, 10, 40), big = !group && i.sort === "amount", step = (group || big) && k.k === "sale" ? 3 : k.step;
      const parts: { from: string; to: string }[] = [];
      for (let b = p.to; b >= p.from; b = addDays(b, -step)) { const a = addDays(b, 1 - step); parts.push({ from: a < p.from ? p.from : a, to: b }); }
      const got: J[] = [];
      let incomplete = false;
      const one = async (x: { from: string; to: string }) => {
        const j = await rpc<J>(c, "receipt_journal", { p: { kind: k.k, ...x, q: clean(i.q) || undefined, org, unpaid: i.unpaid === true, off: 0, lim: group || big ? 1000 : n } });
        if ((group || big) && j.has_more) incomplete = true;
        return j;
      };
      for (let s = 0; s < parts.length; s += 3) got.push(...(await Promise.all(parts.slice(s, s + 3).map(one)))); // новые части первыми
      const rows = got.flatMap((j) => j.rows || []);
      const out: Row = { kind: k.ru, period: p, documents: got.reduce((s, j) => s + num(j.total?.n), 0), sum: r2(got.reduce((s, j) => s + num(j.total?.sum), 0)),
        unpaid: r2(Math.abs(got.reduce((s, j) => s + num(j.total?.open), 0))), newest_document: ktime(big ? rows.map((r) => r.at).sort().pop() : rows[0]?.at), page: k.k === "main" || k.k === "ntt" || k.k === "proc" ? "Склад → Поступление товаров и услуг" : undefined };
      if (group) {
        const by = new Map<string, { n: number; sum: number }>();
        for (const r of rows) { const g = group(r), x = by.get(g) || { n: 0, sum: 0 }; x.n++; x.sum += num(r.sum); by.set(g, x); }
        const l = [...by].map(([key, g]) => ({ key: cut(key), n: g.n, sum: r2(g.sum) }));
        l.sort(i.group_by === "day" ? (a, b) => String(a.key).localeCompare(String(b.key)) : (a, b) => b.sum - a.sum);
        const show = i.group_by === "day" ? l : l.slice(0, n);
        return { ...out, groups: show, more_groups: l.length - show.length, ...(incomplete ? { warning: "the groups do not cover all documents; ask for a shorter period" } : {}) };
      }
      if (big) rows.sort((a, b) => num(b.sum) - num(a.sum));
      return { ...out, order: big ? "largest first" : "newest first, not by size", ...(big && incomplete ? { warning: "not all documents were compared; ask for a shorter period" } : {}), rows: rows.slice(0, n).map((r) => ({ no: r.no, at: ktime(r.at), counterparty: cut(r.cp), code: r.cp_code, sum: r2(r.sum), currency: r.cur && r.cur !== "грн" ? r.cur : undefined, unpaid: r.settle ? r2(Math.abs(num(r.open))) : undefined,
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
      const [first, newest, table] = await Promise.all([page(0), rpc<MPage>(c, "milk_register", { p: { action: "page", tab: 0, a: null, b: c.today, q: "", offset: 0 } }), milkTable(c)]);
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
      return { period: p, last_day: last, ...(last && last < p.to ? { warning: `data only up to ${last}; later days are not loaded yet`, table } : {}), total: all.n ? fmt(all) : "no receipts in this period in the register",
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
    areas: ["acc.reports"],
    tool: {
      name: "cost_report",
      description: "Costs by item (отчёт «Затраты», расходы по статьям), the same figures as the page Отчёты → Затраты: bank payments without transfers between own accounts, cash paid out, advance reports; groups and items, by month when the period covers several. " +
        "Goods, raw materials, refunds and money taken by the owner are not costs and come apart (not_costs). Give item to get one item or group and its documents. There is no split by department.",
      input_schema: { type: "object", properties: { from: dates.from, to: dates.to, company: { type: "string", description: "Part of the organization's name" }, desk: { type: "string", description: "Part of a cash desk's name: only this desk, no bank" },
        item: { type: "string", description: "Part of the name of a cost item or group, for example Аренда, Топливо, Транспорт" }, without_item: { type: "boolean", description: "Only payments with no cost item yet" },
        biggest: { type: "boolean", description: "Documents by amount; default newest first" }, limit: { type: "integer", description: "Documents to list with item or without_item, default 15, max 40; 0 = totals only" } } },
    },
    run: async (c, i) => {
      const p = period(c, i, 366); if ("error" in p) return p;
      const a: Row = { ...p }, qc = clean(i.company), qd = clean(i.desk), f: Row = {};
      if (qc || qd) { // списки открытых человеку организаций и касс отдаёт сам отчёт; один день — быстро
        const l = await costs<Cost>(c, { from: p.to, to: p.to });
        if (qc) { const x = pick(l.companies || [], qc, "organization"); if ("error" in x) return x; a.company = x.id; f.organization = x.name; }
        if (qd) { const x = pick(l.desks || [], qd, "cash desk"); if ("error" in x) return x; a.desk = x.id; f.desk = x.name; }
      }
      const d = await costs<Cost>(c, a), by = new Map(d.items.map((x) => [x.id, x])), isCost = (x: Cost["cells"][0]) => x.item == null || by.get(x.item)?.in_costs !== false;
      const add = (l: Cost["cells"]) => ({ sum: r2(l.reduce((s, x) => s + num(x.sum), 0)), docs: l.reduce((s, x) => s + num(x.n), 0) });
      const items = (l: Cost["cells"]) => [...new Set(l.map((x) => x.item))].map((id) => ({ item: cut(id == null ? "Без статьи" : by.get(id)?.name, 60), ...add(l.filter((x) => x.item === id)) })).sort((x, y) => y.sum - x.sum);
      const months = (l: Cost["cells"]) => { const m = [...new Set(d.cells.map((x) => x.mon))].sort(); return m.length > 1 ? m.map((k) => ({ month: k, sum: add(l.filter((x) => x.mon === k)).sum })) : undefined; };
      const all = d.cells.filter(isCost), none = all.filter((x) => x.item == null), nn = add(none).sum, tot = add(all).sum, page = "Бухгалтерия и отчёты → Отчёты → Затраты";
      // Без статьи — часто оплата товара поставщикам: пока статья не выбрана, итог затрат завышен
      const head = { period: p, ...f, total_costs: tot, warning: nn > tot * 0.2 ? `${Math.round(nn / tot * 100)}% of total_costs has no cost item yet and may be goods, not costs: give the sum with items (${r2(tot - nn)}) and the sum without an item (${nn}) apart, don't call the total the costs` : undefined };
      const q = clean(i.item);
      if (q || i.without_item === true) {
        let key = "none", name = "Без статьи", cells = none;
        if (i.without_item !== true) {
          const groups = [...new Set(d.items.filter((x) => x.in_costs).map((x) => x.grp))].map((g) => ({ name: g, key: "g:" + g })), L = [...groups, ...d.items.map((x) => ({ name: x.name, key: String(x.id) }))];
          const x = pick(L, q, "cost item or group"); if ("error" in x) return x;
          key = x.key; name = x.name; cells = d.cells.filter((k) => k.item != null && (key.startsWith("g:") ? by.get(k.item)?.in_costs && by.get(k.item)?.grp === name : String(k.item) === key));
        }
        const n = i.limit === 0 ? 0 : lim(i.limit, 15, 40), t = add(cells), group = key.startsWith("g:");
        const rows = n && t.docs ? (await costs<Row[]>(c, { ...a, item: key })) || [] : [];
        if (i.biggest === true) rows.sort((x, y) => num(y.amount) - num(x.amount));
        return { ...head, [group ? "group" : "item"]: cut(name, 60), ...t, is_cost: key === "none" || group || by.get(Number(key))?.in_costs !== false, items: group ? items(cells) : undefined, by_month: months(cells),
          documents: rows.slice(0, n).map((x) => ({ day: kday(x.at), from: SRC[String(x.src)], no: x.onec_no || x.doc || undefined, who: cut(x.who), org: cut(x.company, 60), desk: x.src === "bank" ? undefined : cut(x.place, 60), purpose: cut(x.purpose, 120), amount: r2(x.amount) })),
          more: Math.max(0, t.docs - Math.min(n, rows.length)), incomplete: i.biggest === true && rows.length >= 500 ? "only the newest 500 documents were compared" : undefined, page };
      }
      const grp = [...new Set(all.filter((x) => x.item != null).map((x) => by.get(x.item!)?.grp || "—"))].map((g) => { const l = all.filter((x) => x.item != null && (by.get(x.item)?.grp || "—") === g); return { group: cut(g, 60), ...add(l), items: items(l) }; }).sort((x, y) => y.sum - x.sum);
      const nc = d.cells.filter((x) => !isCost(x));
      return { ...head, docs: add(all).docs, groups: grp, without_item: none.length ? add(none) : undefined, by_month: months(all), not_costs: nc.length ? { ...add(nc), items: items(nc) } : undefined, page };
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
Cash, warehouses, milk, costs, counterparties (you have only the tools open to this person)
- cash_operations: single cash entries (ПКО, РКО), balances of the desks at the start and end of a period. cash_handovers: takings handed over by the points. cash_expected: who is expected to pay on a day and how much («кого ждём сегодня в кассе», «кто ещё не заплатил»).
- cash_closing_status: whether each cash desk was closed for the day by bill-by-bill count, the fixed physical fact, book balance, shortage or surplus, and live_diff if backdated edits happened later. cash_closed_alerts: «Сторож закрытой кассы» alerts for backdated inserts, edits or cancellations after closing. When asked why a cash desk does not match, what the shortage/surplus is, or whether a cashier closed the day, call cash_closing_status and cash_closed_alerts first instead of guessing.
- goods_docs, goods_doc: receipts, sales and returns from 1C, by document. goods: the product catalogue and prices.
- milk_intake: raw milk by day and supplier. milk_day: «Баланс дня», one day in whole: received, sold, used, made, left. milk_journal: skim milk (обрат), milk sold raw, production by product for days. milk_report: by month and year, products made. milk_check: differences with 1C.
  The staff's table «Молоко» is one source, entries on the site the other. If a result says the table is NOT connected, tell the person that this is why later days are missing.
- cost_report: costs by item («Затраты», «сколько потратили на топливо», «на что уходят деньги»). total_costs includes without_item: name that part apart, its items are not set yet. not_costs is never a cost: don't add it to the total. If the person asks for one department (ГП, Сбыт), say that the report has no split by department and give what there is.
- counterparty_card: contracts, debt and unpaid documents of one counterparty. For «who owes us most» use debts if you have it.
  «что пришло на склад вчера» → goods_docs receipt for that day, group_by warehouse; «сколько продали за неделю» → goods_docs sale, group_by day; «что в накладной 123» → goods_doc;
  «кто сдал больше всего молока» → milk_intake; «сколько молока в октябре» → milk_report; «сколько в кассе» → cash_desks; «кому выдали из кассы вчера» → cash_operations direction out.
- Sales documents are goods shipped, not money received: money is the bank and the cash desks. Returns are separate documents: when asked for net sales, take them away and say so.

What the site does not have yet: say it in one line, never estimate it
- Stock balances (остатки товаров на складах) and totals of one product across documents. Offer the documents instead. Movement of goods by warehouse for 30 days is on the page Остатки и цены: you can't read it, send the person there. Moves between warehouses, write-offs and counts: stock_docs.
- 1C is still used next to this site, so a figure is as fresh as the last exchange. When a result has last_day, newest_document, last_entry, table_up_to, warning, incomplete or state stale, and the question touches later days, say up to which date the data goes. Missing data is not zero.
- If a tool says «no access» or a topic is closed to this person, say that they have no access and that Оля gives it; don't hint at what is there, and don't try another tool to get around it.`;

const TOPICS: [string, string[]][] = [
  ["bank", ["bank.journal"]], ["cash desk journal", ["cash.journal"]], ["warehouse documents", DOC_AREAS], ["product catalogue", ["sales.orders"]], ["milk register", ["milk.docs"]],
  ["milk by month and year", ["milk.report"]], ["milk check", ["milk.check"]], ["counterparties and their contracts", ["ref.cps"]], ["reports and debts", ["acc.reports"]],
  ["payment calendar", ["spend.all"]], ["ledger and trial balance", ["acc.ledger"]], ["timesheet and pay sheet", ["salary.sheet"]], ["PrivatBank salary payouts", ["salary.bank"]], ["driver trips", ["fleet"]], ["reconciliation acts", ["bank.recon"]], ["milk lab", ["milk.lab"]],
];
export const closedNote = (c: { areas: Record<string, string> }) => {
  const l = TOPICS.filter(([, a]) => !can(c, ...a)).map(([t]) => t);
  return l.length ? ` Closed to this person: ${l.join(", ")}.` : "";
};

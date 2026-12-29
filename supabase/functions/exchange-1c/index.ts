// Адонай — приём обмена из один-эс (Оля, 19.12.2026).
// Один-эс («Обмен с WEB-сайтом», CommerceML 2, протокол 1С-Битрикс) сам присылает сюда товары, цены и остатки.
// Обратно в один-эс заказы не отдаём (отвечаем пустым списком). Кассовые ордера кассы, которая ведётся в Адонае, отдаём отдельной
// обработке «АдонайОрдера» (type=cash, 24.12.2026) — только если владелец включил отправку и имя базы один-эс совпало.
// Логин и пароль задаёт владелец на сайте (хранится только хеш). Адрес для один-эс:
//   https://vfsjrwdxrcvdwgfvktla.supabase.co/functions/v1/exchange-1c
// Любой путь после exchange-1c тоже работает (например .../bitrix/admin/1c_exchange.php).
import { createClient } from "npm:@supabase/supabase-js@2";
import { XMLParser } from "npm:fast-xml-parser@4";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const COOKIE = "ADONAI1C";
const FILE_LIMIT = 2_000_000; // байт за один кусок файла

const text = (s: string, status = 200) => new Response(s, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
const log = (kind: string, mode: string, file: string | null, bytes: number | null, ok: boolean, note: string) =>
  db.rpc("exchange_1c_log_add", { p_kind: kind, p_mode: mode, p_file: file, p_bytes: bytes, p_ok: ok, p_note: note }).then(() => {}, () => {});

function basic(req: Request): [string, string] | null {
  const h = req.headers.get("authorization") || "";
  const m = h.match(/^Basic\s+(.+)$/i);
  if (!m) return null;
  let raw: string;
  try { const bin = atob(m[1].trim()); raw = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))); } catch { return null; }
  const i = raw.indexOf(":");
  return i < 0 ? null : [raw.slice(0, i), raw.slice(i + 1)];
}
function token(req: Request, url: URL): string {
  const c = req.headers.get("cookie") || "";
  const m = c.match(new RegExp(COOKIE + "=([a-f0-9]{48})"));
  return m ? m[1] : (url.searchParams.get(COOKIE) || "");
}
const safeName = (s: string) => (s || "").replace(/\\/g, "/").split("/").pop()!.replace(/[^\w.\-]/g, "_").slice(0, 120);

// ---- CommerceML ----
const arr = <T>(x: T | T[] | undefined | null): T[] => x == null ? [] : Array.isArray(x) ? x : [x];
const str = (x: unknown): string => x == null ? "" : typeof x === "object" ? String((x as Record<string, unknown>)["#text"] ?? "") : String(x);
const num = (x: unknown): string => str(x).replace(/\s/g, "").replace(",", ".");
const baseId = (id: string) => id.split("#")[0];

export function parseCml(xml: string) {
  const p = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", trimValues: true, parseTagValue: false });
  const doc = p.parse(xml.replace(/^\uFEFF/, ""));
  const root = doc["КоммерческаяИнформация"] || {};
  const out: Record<string, unknown> = { groups: [], goods: [], price_types: [], offers: [], full: false };
  // Группы (Классификатор), рекурсивно: родитель раньше детей.
  const groups: Record<string, string | number>[] = [];
  const walk = (list: unknown, parent: string) => arr(list as never).forEach((g: Record<string, unknown>, i: number) => {
    const id = str(g["Ид"]); if (!id) return;
    groups.push({ id, name: str(g["Наименование"]) || id, parent, sort: i });
    walk((g["Группы"] as Record<string, unknown> | undefined)?.["Группа"], id);
  });
  const cls = root["Классификатор"];
  if (cls) walk(cls["Группы"]?.["Группа"], "");
  out.groups = groups;
  // Товары (Каталог)
  const cat = root["Каталог"];
  if (cat) {
    out.full = String(cat["@СодержитТолькоИзменения"] ?? root["@СодержитТолькоИзменения"] ?? "").toLowerCase() === "false";
    out.goods = arr(cat["Товары"]?.["Товар"]).map((t: Record<string, unknown>) => {
      const unit = t["БазоваяЕдиница"] as Record<string, unknown> | string | undefined;
      const unitName = typeof unit === "object" && unit ? str(unit["@НаименованиеКраткое"] ?? unit["#text"] ?? unit["@НаименованиеПолное"]) : str(unit);
      const grp = arr((t["Группы"] as Record<string, unknown> | undefined)?.["Ид"])[0];
      const del = str(t["ПометкаУдаления"]).toLowerCase() === "true" || str(t["@Статус"]) === "Удален";
      return { id: baseId(str(t["Ид"])), article: str(t["Артикул"]), name: str(t["Наименование"]), unit: unitName, group: str(grp), deleted: del };
    }).filter((g) => g.id && g.name);
  }
  // Предложения: типы цен, цены, остатки
  const pk = root["ПакетПредложений"];
  if (pk) {
    out.price_types = arr(pk["ТипыЦен"]?.["ТипЦены"]).map((t: Record<string, unknown>) => ({ id: str(t["Ид"]), name: str(t["Наименование"]) || str(t["Ид"]) })).filter((t) => t.id);
    out.offers = arr(pk["Предложения"]?.["Предложение"]).map((o: Record<string, unknown>) => {
      let qty = num(o["Количество"]);
      if (!qty) { const st = arr((o["Остатки"] as Record<string, unknown> | undefined)?.["Остаток"]); if (st.length) qty = String(st.reduce((s: number, x: Record<string, unknown>) => s + (Number(num(x["Количество"] ?? (x["Склад"] as Record<string, unknown>)?.["Количество"])) || 0), 0)); }
      return {
        id: baseId(str(o["Ид"])), qty,
        prices: arr((o["Цены"] as Record<string, unknown> | undefined)?.["Цена"]).map((c: Record<string, unknown>) => ({ type: str(c["ИдТипаЦены"]), price: num(c["ЦенаЗаЕдиницу"]) }))
      };
    }).filter((o) => o.id);
  }
  return out;
}

const EMPTY_ORDERS = `<?xml version="1.0" encoding="UTF-8"?>\n<КоммерческаяИнформация ВерсияСхемы="2.05" ДатаФормирования="${new Date().toISOString().slice(0, 19)}"></КоммерческаяИнформация>`;

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const type = (url.searchParams.get("type") || "").toLowerCase();
  const mode = (url.searchParams.get("mode") || "").toLowerCase();
  const kind = type === "sale" ? "sale" : "catalog";
  if (!mode) return text("failure\nНет параметра mode");

  if (mode === "checkauth") {
    const cred = basic(req);
    if (!cred) { await log(kind, mode, null, null, false, "Один-эс не прислал логин и пароль"); return text("failure\nНужны логин и пароль"); }
    const { data: tok, error } = await db.rpc("exchange_1c_auth", { p_login: cred[0], p_password: cred[1] });
    if (error || !tok) return text("failure\nНеверный логин или пароль");
    await log(kind, mode, null, null, true, "Вход один-эс");
    return new Response(`success\n${COOKIE}\n${tok}`, { headers: { "Content-Type": "text/plain; charset=utf-8", "Set-Cookie": `${COOKIE}=${tok}; Path=/; Secure; HttpOnly`, "Cache-Control": "no-store" } });
  }

  const tok = token(req, url);
  const { data: ok } = tok ? await db.rpc("exchange_1c_session_ok", { p_token: tok }) : { data: false };
  if (!ok) { await log(kind, mode, null, null, false, "Нет входа (сессия устарела)"); return text("failure\nНужно войти заново"); }

  if (mode === "init") {
    if (kind === "catalog") await db.rpc("exchange_1c_init", { p_token: tok });
    return text(`zip=no\nfile_limit=${FILE_LIMIT}`);
  }

  // Что брать из один-эс как есть (Оля, 21.12): с какой даты документы, регистры, проводки, какие файлы прислать.
  if (mode === "config") {
    const { data: cfg, error } = await db.rpc("exchange_1c_config");
    if (error) { await log(kind, mode, null, null, false, "Не отдалась настройка: " + error.message.slice(0, 200)); return text("failure\nНет настройки"); }
    return text(String(cfg || ""));
  }

  // Кассовые ордера сайта -> один-эс. query: в теле имя базы один-эс, в ответ очередь простым текстом. ack: по строке на документ.
  if (type === "cash") {
    const body = new TextDecoder("utf-8").decode(new Uint8Array(await req.arrayBuffer())).replace(/^\uFEFF/, "");
    if (body.length > 1_000_000) return text("failure\nСлишком длинный запрос");
    if (mode === "query") {
      const { data: q, error } = await db.rpc("exchange_cash_queue", { p_base: body.trim(), p_limit: 50 });
      if (error) { await log("cash", mode, null, null, false, "Очередь ордеров не отдалась: " + error.message.slice(0, 200)); return text("failure\nНет очереди ордеров"); }
      const n = Number((String(q).match(/done=(\d+)$/) || [])[1] || 0);
      if (n || q === "base=no") await log("cash", mode, null, null, q !== "base=no", n ? `Кассовые ордера отданы в один-эс: ${n}` : "Ордера запросила другая база один-эс, не отданы");
      return text("success\n" + String(q));
    }
    if (mode === "ack") {
      const { data: n, error } = await db.rpc("exchange_cash_ack", { p_text: body });
      if (error) { await log("cash", mode, null, body.length, false, "Ответ по ордерам не записался: " + error.message.slice(0, 200)); return text("failure\nОтвет не записан"); }
      const lines = body.split("\n").filter((x) => x.includes("|")), bad = lines.filter((x) => x.split("|")[2] === "err").length;
      await log("cash", mode, null, body.length, !bad, `Один-эс ответила по ордерам: ${lines.length}, записано ${n}${bad ? `, отказов ${bad}` : ""}`);
      return text("success");
    }
    return text("failure\nНеизвестный режим " + mode);
  }

  // Универсальный расход -> пакет стандартных документов 1С (Способ 2, Оля, 29.12.2026).
  if (type === "expdoc") {
    const body = new TextDecoder("utf-8").decode(new Uint8Array(await req.arrayBuffer())).replace(/^\uFEFF/, "");
    if (body.length > 1_000_000) return text("failure\nСлишком длинный запрос");
    if (mode === "query") {
      const { data: q, error } = await db.rpc("exchange_expdoc_queue", { p_base: body.trim(), p_limit: 20 });
      if (error) { await log("expdoc", mode, null, null, false, "Очередь универсальных расходов не отдалась: " + error.message.slice(0, 200)); return text("failure\nНет очереди"); }
      const st = String((q as Record<string, unknown>)?.status || "off");
      const n = Number((q as Record<string, unknown>)?.count || 0);
      if (n || st === "base_no") await log("expdoc", mode, null, null, st !== "base_no", n ? `Пакеты Универсального расхода отданы в один-эс: ${n}` : "Пакеты запросила другая база один-эс, не отданы");
      return new Response(JSON.stringify(q ?? { status: "off", items: [] }), { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
    }
    if (mode === "ack") {
      const { data: n, error } = await db.rpc("exchange_expdoc_ack", { p_text: body });
      if (error) { await log("expdoc", mode, null, body.length, false, "Ответ по пакетам не записался: " + error.message.slice(0, 200)); return text("failure\nОтвет не записан"); }
      await log("expdoc", mode, null, body.length, true, `Один-эс подтвердила пакеты Универсального расхода: ${n}`);
      return text("success");
    }
    return text("failure\nНеизвестный режим " + mode);
  }

  if (kind === "sale") {
    // Обратно в один-эс ничего не уходит (Оля, 19.12.2026).
    if (mode === "query") { await log(kind, mode, null, null, true, "Заказы в один-эс не отдаём"); return new Response(EMPTY_ORDERS, { headers: { "Content-Type": "application/xml; charset=utf-8" } }); }
    if (mode === "file") { const b = await req.arrayBuffer(); await log(kind, mode, safeName(url.searchParams.get("filename") || ""), b.byteLength, true, "Заказы из один-эс не принимаем"); return text("success"); }
    return text("success");
  }

  // Своя обработка один-эс (Оля, 19.12 и 21.12): присылает товары, цены, организации, контрагентов, договоры и всё остальное как есть сразу в JSON.
  if (mode === "json") {
    const raw = new TextDecoder("utf-8").decode(new Uint8Array(await req.arrayBuffer())).replace(/^\uFEFF/, "");
    let data;
    try { data = JSON.parse(raw); } catch (e) { await log(kind, mode, null, raw.length, false, "Не удалось разобрать данные: " + String(e).slice(0, 200)); return text("failure\nНе удалось разобрать данные"); }
    // Файл или картинка-документ из один-эс: в закрытое хранилище onec-files, в базу только запись о нём.
    if (typeof data?.raw_file === "string") {
      const id = String(data.raw_file).replace(/[^0-9a-fA-F-]/g, "").slice(0, 36);
      let path = "", size = 0, mime = "";
      const status = data.b64 ? "ok" : data.too_big ? "too_big" : "empty";
      if (id && data.b64) {
        const bytes = Uint8Array.from(atob(String(data.b64).replace(/\s/g, "")), (c) => c.charCodeAt(0));
        size = bytes.length;
        const h = Array.from(bytes.slice(0, 4)).map((b) => b.toString(16).padStart(2, "0")).join("");
        const [ext, mt] = h.startsWith("89504e47") ? ["png", "image/png"] : h.startsWith("ffd8") ? ["jpg", "image/jpeg"] : h.startsWith("25504446") ? ["pdf", "application/pdf"]
          : h.startsWith("47494638") ? ["gif", "image/gif"] : h.startsWith("424d") ? ["bmp", "image/bmp"] : h.startsWith("504b") ? ["zip", "application/zip"] : ["bin", "application/octet-stream"];
        path = `${id}.${ext}`; mime = mt;
        const { error: upErr } = await db.storage.from("onec-files").upload(path, bytes, { contentType: mime, upsert: true });
        if (upErr) { await log(kind, mode, null, raw.length, false, "Файл не сохранился: " + upErr.message.slice(0, 200)); return text("failure\nФайл не сохранился"); }
      }
      if (!id) return text("failure\nНет кода файла");
      const { data: fr, error: fe } = await db.rpc("exchange_1c_apply", { p: { raw_file_done: { id, path, size, mime, name: String(data.name || "").slice(0, 200), status } } });
      if (fe) { await log(kind, mode, null, raw.length, false, "Ошибка записи файла: " + fe.message.slice(0, 200)); return text("failure\nОшибка записи в базу"); }
      await log(kind, mode, "обработка Адонай", raw.length, true, String((fr as Record<string, unknown>)?.note || "Файл"));
      return text("success");
    }
    // Большая пачка документов (у некоторых видов огромные табличные части): пишем частями по ~2 МБ,
    // каждая часть — отдельный запрос, чтобы не упереться в ограничение времени базы (21.12: 17 МБ не записались).
    if (typeof data?.raw === "string" && Array.isArray(data.rows) && raw.length > 3_000_000) {
      const parts: unknown[][] = []; let cur: unknown[] = []; let size = 0;
      for (const row of data.rows) {
        const n = JSON.stringify(row).length;
        if (cur.length && size + n > 2_000_000) { parts.push(cur); cur = []; size = 0; }
        cur.push(row); size += n;
      }
      if (cur.length) parts.push(cur);
      let changed = 0, held = 0;
      for (const rows of parts) {
        const { data: pr, error: pe } = await db.rpc("exchange_1c_apply", { p: { ...data, rows } });
        if (pe) { await log(kind, mode, null, raw.length, false, `Ошибка записи (${String(data.raw).slice(0, 80)}, частями): ` + pe.message.slice(0, 200)); return text("failure\nОшибка записи в базу"); }
        changed += Number((pr as Record<string, number>)?.changed || 0); held += Number((pr as Record<string, number>)?.held || 0);
      }
      await log(kind, mode, "обработка Адонай", raw.length, true, `${String(data.raw).slice(0, 80)}: ${data.rows.length}, изменено ${changed}, частей ${parts.length}${held ? `, отложено ${held}` : ""}`);
      return text("success");
    }
    const { data: res, error } = await db.rpc("exchange_1c_apply", { p: data });
    if (error) { await log(kind, mode, null, raw.length, false, "Ошибка записи: " + error.message.slice(0, 200)); return text("failure\nОшибка записи в базу"); }
    const r = res as Record<string, number>;
    const parts: string[] = [];
    if (data.orgs) parts.push(`Организации ${r.orgs} (сошлись с нашими ${r.orgs_matched})`);
    if (data.partners) parts.push(`Контрагенты ${r.partners} (сошлись с нашими ${r.partners_matched})`);
    if (data.contracts) parts.push(`Договоры ${r.contracts}`);
    if (data.warehouses) parts.push(`Склады ${r.orgs}`);
    const note = typeof (res as Record<string, unknown>)?.note === "string" ? String((res as Record<string, unknown>).note).slice(0, 300)
      : data.docs_kind ? `${String(data.docs_kind).slice(0, 60)}: ${data.ids ? `проверено за период, снято ${r.removed}, всего ${r.kind_total}` : `документов ${r.docs}, строк ${r.lines}`}`
      : data.doc_stats ? `Сводка документов за 3 месяца: видов с документами ${r.doc_kinds}, документов ${r.docs}`
      : r.partners !== undefined ? parts.join(", ") : `Группы ${r.groups}, товары изменено ${r.goods}, цены ${r.prices}`;
    await log(kind, mode, "обработка Адонай", raw.length, true, note);
    return text("success");
  }

  const name = safeName(url.searchParams.get("filename") || "");
  if (mode === "file") {
    if (!name) return text("failure\nНет имени файла");
    const buf = new Uint8Array(await req.arrayBuffer());
    if (!/\.xml$/i.test(name)) { await log(kind, mode, name, buf.byteLength, true, "Картинки и прочие файлы пропускаем"); return text("success"); }
    // Файл приходит частями; храним как base64 и склеиваем перед разбором.
    let bin = ""; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    const { error } = await db.rpc("exchange_1c_file_put", { p_token: tok, p_name: name, p_data: btoa(bin) + "|" });
    if (error) { await log(kind, mode, name, buf.byteLength, false, "Не сохранился кусок файла"); return text("failure\nНе удалось сохранить файл"); }
    return text("success");
  }

  if (mode === "import") {
    if (!name) return text("success");
    const { data: b64 } = await db.rpc("exchange_1c_file_get", { p_token: tok, p_name: name });
    if (!b64) { await log(kind, mode, name, 0, false, "Файл не пришёл"); return text("failure\nФайл не найден"); }
    const parts = String(b64).split("|").filter(Boolean).map((s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
    const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let off = 0; parts.forEach((p) => { all.set(p, off); off += p.length; });
    let xml = new TextDecoder("utf-8").decode(all);
    if (/encoding="windows-1251"/i.test(xml.slice(0, 200))) xml = new TextDecoder("windows-1251").decode(all);
    let data;
    try { data = parseCml(xml); } catch (e) { await log(kind, mode, name, all.length, false, "Не удалось разобрать файл: " + String(e).slice(0, 200)); return text("failure\nНе удалось разобрать файл"); }
    const { data: res, error } = await db.rpc("exchange_1c_apply", { p: data });
    if (error) { await log(kind, mode, name, all.length, false, "Ошибка записи: " + error.message.slice(0, 200)); return text("failure\nОшибка записи в базу"); }
    const r = res as Record<string, number>;
    await log(kind, mode, name, all.length, true, `Группы ${r.groups}, товары изменено ${r.goods}, цены ${r.prices}, остатки ${r.stocks}`);
    return text("success");
  }

  if (mode === "complete" || mode === "deactivate" || mode === "success") return text("success");
  return text("failure\nНеизвестный режим " + mode);
});

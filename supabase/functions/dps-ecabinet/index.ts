// Адонай — защищённый коннектор к безопасным сервисам аудита (СТРОГО НА ЧТЕНИЕ)
// Поддерживаемые источники:
// 1) НБУ (bank.gov.ua) — официальные курсы валют, бесплатно, без ключа
// 2) OpenDataBot API (1 ключ) — налоги, долг, ЕН, ПДВ, ЕГР, суды по всем компаниям и контрагентам (без прямых запросов в ДПС)
// 3) YouControl / YouScore API (1 ключ) — ЕГР, ПДВ, ЕН, ExpressAnalysis (400+ риск-факторов), исполнительные (без прямых запросов в ДПС)
// 4) ДПС открытые реестры (1 бесплатный токен) — ПДВ, постановка на учёт, РРО/ПРРО, зупинені ПН/РК
// 5) Приватний ЕК ДПС (файл .p7s по отдельной компании) — Стан розрахунків, квитанции №2, входящие письма ДПС (без приватного ключа КЭП)

const ALLOWED_ORIGINS = ["https://lyolyaola.github.io"];
const DPS_PRIVATE_BASE = "https://cabinet.tax.gov.ua/ws/public_api";
const DPS_OPEN_BASE = "https://cabinet.tax.gov.ua/ws/api/public/registers";
const ODB_BASE = "https://opendatabot.com/api/v3";
const YOUSCORE_BASE = "https://api.youscore.com.ua/v1";
const NBU_RATES_URL = "https://bank.gov.ua/NBUStatService/v1/statdirectory/exchangenew?json";
const MAX_SIG_B64 = 120_000;

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Cache-Control": "no-store",
    "Vary": "Origin",
    "Content-Type": "application/json; charset=utf-8"
  };
}

function reply(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(req) });
}

interface AuthResult {
  ok: boolean;
  status?: number;
  error?: string;
  userId?: string;
  userName?: string;
  canManage?: boolean;
}

interface CompanyRow {
  id: string;
  name: string;
  tax_id: string;
  tax_group: number | null;
  vat_payer: boolean;
  active: boolean;
}

async function verifyAccess(req: Request): Promise<AuthResult> {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || req.headers.get("apikey") || "";
  const authHeader = req.headers.get("authorization") || "";
  const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!supabaseUrl || !anonKey || !jwt) return { ok: false, status: 401, error: "auth" };

  const headers = { apikey: anonKey, Authorization: `Bearer ${jwt}`, Accept: "application/json" };
  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, { headers });
  if (!userRes.ok) return { ok: false, status: 401, error: "auth" };
  const user = await userRes.json().catch(() => null);
  if (!user || !user.id) return { ok: false, status: 401, error: "auth" };

  const accRes = await fetch(`${supabaseUrl}/rest/v1/rpc/app_my_access`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: "{}"
  });
  if (!accRes.ok) return { ok: false, status: 403, error: "not_allowed" };
  const rawAcc = await accRes.json().catch(() => null);
  const acc = Array.isArray(rawAcc) ? rawAcc[0] : rawAcc;
  const areas = acc && acc.areas && typeof acc.areas === "object" ? acc.areas : {};
  const isOwner = acc && acc.role === "owner";
  const isDir = Boolean(acc && acc.director);
  const canView = Boolean(isOwner || areas["acc.ledger"] || areas["acc.rules"] || areas["acc.reports"] || areas["bank.journal"]);
  const canManage = Boolean(!isDir && (isOwner || areas["acc.rules"] === "e" || areas["bank.journal"] === "e"));
  if (!canView) return { ok: false, status: 403, error: "not_allowed" };

  return {
    ok: true,
    userId: String(user.id),
    userName: String(acc?.full_name || user.email || "Владелец"),
    canManage
  };
}

async function srvRpc(name: string, payload: Record<string, unknown> = {}) {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const srvKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const res = await fetch(`${supabaseUrl}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: srvKey,
      Authorization: `Bearer ${srvKey}`,
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify(payload)
  });
  const txt = await res.text();
  let json: unknown = null;
  try { json = JSON.parse(txt); } catch { json = txt; }
  if (!res.ok) {
    throw new Error(
      typeof json === "object" && json && "message" in json
        ? String((json as Record<string, unknown>).message)
        : `rpc_${name}_${res.status}`
    );
  }
  return json;
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 12000
): Promise<{ ok: boolean; status: number; data?: unknown; raw: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const raw = await res.text();
    let data: unknown = null;
    try { data = JSON.parse(raw); } catch { data = null; }
    return { ok: res.ok, status: res.status, data, raw };
  } catch (e) {
    return { ok: false, status: 0, raw: String(e) };
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================================
// 1. NBU OFFICIAL EXCHANGE RATES (FREE, ZERO KEY, ZERO COMPANY DATA SENT)
// ============================================================================

async function syncNbuRates() {
  const r = await fetchJsonWithTimeout(NBU_RATES_URL, { method: "GET", headers: { Accept: "application/json" } }, 10000);
  if (!r.ok || !Array.isArray(r.data)) {
    return { ok: false, error: `Не удалось получить курсы НБУ (код ${r.status}).` };
  }
  const want = new Set(["USD", "EUR", "PLN", "GBP"]);
  const rates = (r.data as Array<Record<string, unknown>>)
    .filter((x) => want.has(String(x.cc || "").toUpperCase()))
    .map((x) => ({
      cc: String(x.cc || "").toUpperCase(),
      txt: String(x.txt || ""),
      rate: Math.round(Number(x.rate || 0) * 10000) / 10000,
      rate_date: String(x.exchangedate || "")
    }));
  if (!rates.length) return { ok: false, error: "НБУ вернул пустой список курсов." };
  await srvRpc("dps_srv_nbu_save", { p: { rates } });
  return { ok: true, rates };
}

// ============================================================================
// 1B. LIVE SERVICE PRICING (YOUSCORE & OPENDATABOT OFFICIAL PAGES + DPS FREE)
// ============================================================================

const YOUSCORE_PRICING_URL = "https://youscore.com.ua/pricing/";
const ODB_PRICES_URL = "https://opendatabot.ua/open/prices";

function htmlToPlainText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&euro;|&#8364;/gi, "€")
    .replace(/&#8372;/gi, "₴")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseSpacedInt(s: string | undefined): number | null {
  if (!s) return null;
  const digits = s.replace(/[^\d]/g, "");
  if (!digits) return null;
  const n = Number(digits);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function fmtSpaceNum(n: number): string {
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

async function fetchTextPage(url: string, timeoutMs = 10000): Promise<{ ok: boolean; status: number; text: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "uk,ru;q=0.9,en;q=0.8",
        "User-Agent": "Mozilla/5.0 (compatible; AdonaiPricingCheck/1.0)"
      },
      signal: ctrl.signal
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } catch {
    return { ok: false, status: 0, text: "" };
  } finally {
    clearTimeout(timer);
  }
}

async function syncServicePrices() {
  const [ysPage, odbPage] = await Promise.all([
    fetchTextPage(YOUSCORE_PRICING_URL, 10000),
    fetchTextPage(ODB_PRICES_URL, 10000)
  ]);

  // 1) YouControl (YouScore API)
  let ysAmount = 4500;
  let ysTx = 4000;
  let ysTrial = 100;
  let ysLive = false;
  if (ysPage.ok && ysPage.text.length > 500) {
    const plain = htmlToPlainText(ysPage.text);
    const mPrice = plain.match(/(\d[\d\s,]{1,8})\s*€\s*\/\s*(?:рік|год|year)/i);
    const parsedPrice = parseSpacedInt(mPrice?.[1]);
    if (parsedPrice && parsedPrice >= 500 && parsedPrice <= 100000) {
      ysAmount = parsedPrice;
      ysLive = true;
    }
    const mTx = plain.match(/(\d[\d\s]{2,7})\s*транзакц/i);
    const parsedTx = parseSpacedInt(mTx?.[1]);
    if (parsedTx && parsedTx >= 500 && parsedTx <= 1000000) ysTx = parsedTx;
    const mTrial = plain.match(/(\d{2,4})\s*(?:перевірок|API\s*запитів|запитів)/i);
    const parsedTrial = parseSpacedInt(mTrial?.[1]);
    if (parsedTrial && parsedTrial >= 10 && parsedTrial <= 10000) ysTrial = parsedTrial;
  }

  // 2) OpenDataBot (API on request + public web plans)
  let odbInd = 399;
  let odbCorp = 18600;
  let odbMax = 37200;
  let odbLive = false;
  if (odbPage.ok && odbPage.text.length > 500 && !/just a moment|cloudflare/i.test(odbPage.text)) {
    const plain = htmlToPlainText(odbPage.text);
    const mInd = plain.match(/(?:індивідуальн|индивидуальн|професійн)[\s\S]{0,120}?(\d[\d\s]{1,5})\s*(?:₴|грн)/i);
    const mCorp = plain.match(/корпоративн(?!\s*max)[\s\S]{0,120}?(\d[\d\s]{3,7})\s*(?:₴|грн)/i);
    const mMax = plain.match(/корпоративн\w*\s*max[\s\S]{0,120}?(\d[\d\s]{3,7})\s*(?:₴|грн)/i);
    const pInd = parseSpacedInt(mInd?.[1]);
    const pCorp = parseSpacedInt(mCorp?.[1]);
    const pMax = parseSpacedInt(mMax?.[1]);
    if (pInd && pInd >= 100 && pInd <= 5000) { odbInd = pInd; odbLive = true; }
    if (pCorp && pCorp >= 3000 && pCorp <= 200000) { odbCorp = pCorp; odbLive = true; }
    if (pMax && pMax >= 5000 && pMax <= 400000) { odbMax = pMax; odbLive = true; }
  }

  const prices = [
    {
      provider: "opendatabot",
      api_price_label: "API: по запросу (тест 1 день бесплатно)",
      api_amount: null,
      api_currency: "UAH",
      api_period: null,
      api_details: "Цена API рассчитывается менеджером под объём запросов; ниже — актуальные тарифы сайта OpenDataBot.",
      web_plans: [
        { name: "Бесплатно (сайт/бот)", price: "0 ₴", note: "до 5 компаний в день" },
        { name: "Индивидуальный (сайт)", price: `${fmtSpaceNum(odbInd)} ₴ / мес.`, note: "100 проверок" },
        { name: "Корпоративный (сайт)", price: `${fmtSpaceNum(odbCorp)} ₴ / год`, note: "800 компаний/мес. с НДС" },
        { name: "Корпоративный Max", price: `${fmtSpaceNum(odbMax)} ₴ / год`, note: "800 компаний + 800 физлиц/мес." }
      ],
      pricing_url: ODB_PRICES_URL,
      source_live: odbLive
    },
    {
      provider: "youscore",
      api_price_label: `${fmtSpaceNum(ysAmount)} € / год`,
      api_amount: ysAmount,
      api_currency: "EUR",
      api_period: "year",
      api_details: `Тариф «Старт»: ${fmtSpaceNum(ysTx)} запросов в год. Бесплатный тест — ${ysTrial} запросов.`,
      web_plans: [
        { name: "Тестовый доступ API", price: "0 ₴", note: `${ysTrial} запросов бесплатно` },
        { name: "API Старт", price: `${fmtSpaceNum(ysAmount)} € / год`, note: `${fmtSpaceNum(ysTx)} запросов в год` },
        { name: "API Премиум", price: "Индивидуально", note: "от 10 000 запросов" }
      ],
      pricing_url: YOUSCORE_PRICING_URL,
      source_live: ysLive
    },
    {
      provider: "dps_open",
      api_price_label: "Бесплатно — 0 ₴",
      api_amount: 0,
      api_currency: "UAH",
      api_period: "year",
      api_details: "Бесплатный токен открытой части ЕК ДПС (до 1 000 проверок в день).",
      web_plans: [
        { name: "Открытые реестры ДПС", price: "0 ₴", note: "до 1 000 проверок в день" }
      ],
      pricing_url: "https://cabinet.tax.gov.ua/user/settings",
      source_live: true
    }
  ];

  await srvRpc("dps_srv_prices_save", { p: { prices } });
  return {
    ok: true,
    prices: prices.map((p) => ({ ...p, checked_at: new Date().toISOString() })),
    live: { youscore: ysLive, opendatabot: odbLive, dps_open: true }
  };
}

// ============================================================================
// 2. OFFICIAL DPS OPEN REGISTERS (1 FREE TOKEN)
// ============================================================================

async function dpsOpenPost(path: string, payload: Record<string, unknown>, timeoutMs = 12000) {
  const r = await fetchJsonWithTimeout(
    `${DPS_OPEN_BASE}${path}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload)
    },
    timeoutMs
  );
  if (!r.ok) return r;
  if (r.data && typeof r.data === "object" && !Array.isArray(r.data)) {
    const o = r.data as Record<string, unknown>;
    if ("error" in o || "errorMessage" in o || (typeof o.message === "string" && /токен|token|ліміт|авториз/i.test(o.message))) {
      return { ok: false, status: 401, data: r.data, raw: r.raw };
    }
  }
  return r;
}

function diagnoseDpsOpenError(status: number, raw: string): string {
  const low = raw.toLowerCase();
  if (low.includes("токен") || low.includes("token") || status === 401 || status === 403) {
    return "ДПС отклонила токен открытых реестров. Проверьте, что скопировали токен целиком из cabinet.tax.gov.ua → Налаштування → «Токени відкритої частини» (и не превышен лимит 1000 запросов в день).";
  }
  if (status === 0 || status >= 500) {
    return `Сервер відкритих реєстрів ДПС временно не отвечает (код ${status}). Попробуйте повторить через пару минут.`;
  }
  return `Ответ ДПС (код ${status}): ${raw.slice(0, 220)}`;
}

async function checkPartnerViaDpsOpen(code: string, nameHint: string, token: string) {
  const [vatRes, regRes, rroRes] = await Promise.all([
    dpsOpenPost("/pdv_act/list", { kodPdvList: null, tinList: code, name: null, token }, 10000),
    dpsOpenPost("/registration", { tins: code, name: null, token }, 10000),
    dpsOpenPost("/rro", { tins: code, name: null, nFis: null, token }, 10000)
  ]);
  if (!regRes.ok && (regRes.status === 401 || regRes.status === 403)) {
    return { ok: false, error: diagnoseDpsOpenError(regRes.status, regRes.raw) };
  }
  const regObj = regRes.ok ? ((Array.isArray(regRes.data) ? regRes.data[0] : regRes.data) as Record<string, unknown> | null) : null;
  const closedDate = regObj && regObj.D_ZAKR_STI ? String(regObj.D_ZAKR_STI).trim() : "";
  const fullName = String(regObj?.FULL_NAME || nameHint || "").trim();
  const regStatus = closedDate ? `⚠ Знято з обліку (${closedDate})` : regObj?.TIN_S ? "На обліку в ДПС (діючий)" : "Не знайдено в реєстрі обліку";

  let vatStatus = "Не платник ПДВ";
  let vatCancelled = false;
  if (vatRes.ok && Array.isArray(vatRes.data) && vatRes.data.length) {
    const activeRec = (vatRes.data as Array<Record<string, unknown>>).find((x) => !x.datAnul);
    if (activeRec) {
      vatStatus = `Платник ПДВ (${String(activeRec.kodPdvs || activeRec.kodPdv || "")})`;
    } else {
      const last = vatRes.data[vatRes.data.length - 1] as Record<string, unknown>;
      vatStatus = `⚠ ПДВ анульовано (${String(last.datAnul || "").slice(0, 10)})`;
      vatCancelled = true;
    }
  }
  const rroArr = rroRes.ok ? (Array.isArray(rroRes.data) ? rroRes.data : []) : [];
  const riskLevel = closedDate ? "crit" : vatCancelled ? "warn" : "ok";
  const note = [
    "Перевірено через відкриті реєстри ДПС",
    regObj?.C_STI_MAIN_NAME ? `ДПІ: ${String(regObj.C_STI_MAIN_NAME).slice(0, 80)}` : "",
    rroArr.length ? `РРО/ПРРО: ${rroArr.length} шт.` : ""
  ].filter(Boolean).join(" · ");

  return {
    ok: true,
    item: {
      code, name: fullName, provider: "dps_open", risk_level: riskLevel,
      reg_status: regStatus, vat_status: vatStatus, ep_status: "",
      tax_debt_uah: 0, courts_cnt: 0, enforcement_cnt: 0, risk_score: "", note
    }
  };
}

async function runGlobalDpsOpenSync(
  token: string,
  companies: CompanyRow[],
  userId: string,
  userName: string,
  validateOnlyFirst = false
) {
  if (!companies.length) return { ok: false, error: "В базе нет активных организаций с ЄДРПОУ/ІПН." };
  const probe = await dpsOpenPost("/registration", { tins: companies[0].tax_id, name: null, token }, 12000);
  if (!probe.ok) return { ok: false, error: diagnoseDpsOpenError(probe.status, probe.raw) };
  if (validateOnlyFirst) return { ok: true };

  const vatMap = new Map<string, { status: string; ipn: string; cancelled: boolean }>();
  for (let i = 0; i < companies.length; i += 10) {
    const chunk = companies.slice(i, i + 10);
    const vRes = await dpsOpenPost("/pdv_act/list", { kodPdvList: null, tinList: chunk.map((c) => c.tax_id).join(" "), name: null, token }, 14000);
    if (vRes.ok && Array.isArray(vRes.data)) {
      for (const row of vRes.data as Array<Record<string, unknown>>) {
        const t = String(row.tin || "").trim();
        if (!t) continue;
        const datAnul = row.datAnul ? String(row.datAnul).slice(0, 10) : "";
        const kodPdvs = String(row.kodPdvs || row.kodPdv || "").trim();
        const prev = vatMap.get(t);
        if (!datAnul) vatMap.set(t, { status: kodPdvs ? `Платник ПДВ (${kodPdvs})` : "Платник ПДВ", ipn: kodPdvs, cancelled: false });
        else if (!prev || prev.cancelled) vatMap.set(t, { status: `ПДВ анульовано (${datAnul})`, ipn: kodPdvs, cancelled: true });
      }
    }
  }

  const items: Array<Record<string, unknown>> = [];
  for (let i = 0; i < companies.length; i += 6) {
    const chunk = companies.slice(i, i + 6);
    const chunkResults = await Promise.all(
      chunk.map(async (co) => {
        const [regRes, rroRes] = await Promise.all([
          dpsOpenPost("/registration", { tins: co.tax_id, name: null, token }, 10000),
          dpsOpenPost("/rro", { tins: co.tax_id, name: null, nFis: null, token }, 10000)
        ]);
        const regObj = regRes.ok ? ((Array.isArray(regRes.data) ? regRes.data[0] : regRes.data) as Record<string, unknown> | null) : null;
        const closedDate = regObj && regObj.D_ZAKR_STI ? String(regObj.D_ZAKR_STI).trim() : "";
        const dpiName = regObj && regObj.C_STI_MAIN_NAME ? String(regObj.C_STI_MAIN_NAME).trim() : "";
        const regDate = regObj && regObj.D_REG_STI ? String(regObj.D_REG_STI).trim() : "";
        const epStatus = closedDate
          ? `⚠ Знято з обліку (${closedDate})`
          : regObj && regObj.TIN_S
            ? (co.tax_group ? `Облік ДПС: діючий (гр. ${co.tax_group})` : "Облік ДПС: діючий")
            : "";

        const vatInfo = vatMap.get(co.tax_id);
        const vatStatus = vatInfo ? vatInfo.status : "Не платник ПДВ";
        let stoppedNote = "";
        if (vatInfo && !vatInfo.cancelled && vatInfo.ipn) {
          const stRes = await dpsOpenPost("/inv-stopped", { ipn: vatInfo.ipn, num: null, crtDate: null, token }, 8000);
          const stArr = stRes.ok && Array.isArray(stRes.data) ? stRes.data : [];
          if (stArr.length > 0) stoppedNote = `⚠ Зупинені ПН/РК: ${stArr.length} шт.`;
        }
        const rroArr = rroRes.ok
          ? (Array.isArray(rroRes.data) ? rroRes.data : (rroRes.data && typeof rroRes.data === "object" && Object.keys(rroRes.data as Record<string, unknown>).length ? [rroRes.data] : []))
          : [];
        const rroStatus = rroArr.length > 0 ? `РРО/ПРРО: ${rroArr.length} шт.` : "Без РРО";
        const note = ["Перевірено через 1 токен відкритих реєстрів ДПС", dpiName ? `ДПІ: ${dpiName.slice(0, 90)}` : "", regDate ? `на обліку з ${regDate}` : "", stoppedNote].filter(Boolean).join(" · ");

        return { company_id: co.id, tax_id: co.tax_id, has_debt_data: false, tax_debt_uah: 0, ep_status: epStatus, vat_status: vatStatus, rro_status: rroStatus, note };
      })
    );
    items.push(...chunkResults);
  }

  const saved = (await srvRpc("dps_srv_global_sync_save", { p: { provider: "dps_open", status: "ok", user_id: userId, user_name: userName, items } })) as Record<string, unknown>;
  return { ok: true, provider: "dps_open", synced: Number(saved?.synced || items.length), debts: 0 };
}

// ============================================================================
// 3. OPENDATABOT API (1 KEY — ZERO DIRECT CALLS TO DPS)
// ============================================================================

function parseOpenDataBotPayload(raw: unknown, code: string, nameHint: string) {
  const root = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const data = (root.data && typeof root.data === "object" ? root.data : root) as Record<string, unknown>;
  const reg = (data.registry && typeof data.registry === "object" ? data.registry : data) as Record<string, unknown>;
  const tax = (data.tax && typeof data.tax === "object" ? data.tax : data) as Record<string, unknown>;
  const factors = Array.isArray(data.factors) ? (data.factors as Array<Record<string, unknown>>) : [];

  let debt = 0;
  const directDebt = tax.taxDebt ?? data.taxDebt ?? tax.debt ?? data.debt;
  if (typeof directDebt === "number" && !Number.isNaN(directDebt)) debt = Math.max(0, directDebt);
  else if (directDebt && typeof directDebt === "object") {
    const o = directDebt as Record<string, unknown>;
    debt = Math.max(0, Number(o.total || o.sum || o.amount || o.value || 0) || 0);
  }
  for (const f of factors) {
    const fType = String(f.type || f.factorGroup || f.name || "").toLowerCase();
    if (fType.includes("taxdebt") || fType.includes("податков") || fType.includes("борг")) {
      const fSum = Number(f.sum || f.amount || f.debt || 0);
      if (fSum > debt) debt = fSum;
    }
  }
  debt = Math.round(debt * 100) / 100;

  const fullName = String(reg.fullName || reg.shortName || reg.name || data.fullName || nameHint || "").trim();
  const regStatus = String(reg.status || data.status || "").trim();
  const isClosed = /припин|ліквід|банкрут/i.test(regStatus);

  const st = (tax.singleTax || data.singleTax || reg.singleTax) as Record<string, unknown> | string | null | undefined;
  let epStatus = "";
  if (typeof st === "string" && st.trim()) epStatus = st.trim();
  else if (st && typeof st === "object") {
    const grp = st.group || st.taxGroup || st.rate;
    const stText = st.status || st.text || "";
    epStatus = [grp ? `ЄП гр. ${grp}` : "", stText ? String(stText) : ""].filter(Boolean).join(" · ");
  }
  if (!epStatus && regStatus) epStatus = `ЄДР: ${regStatus}`;
  if (isClosed) epStatus = `⚠ ${regStatus}`;

  const vatObj = (tax.vat || data.vat || reg.vat) as Record<string, unknown> | boolean | string | null | undefined;
  let vatStatus = "Не платник ПДВ";
  let vatCancelled = false;
  if (vatObj === true) vatStatus = "Платник ПДВ";
  else if (typeof vatObj === "string" && vatObj.trim()) vatStatus = vatObj.trim();
  else if (vatObj && typeof vatObj === "object") {
    const active = vatObj.active ?? vatObj.isActive ?? (!vatObj.dateCancel && !vatObj.datAnul);
    const num = vatObj.number || vatObj.code || vatObj.kodPdvs || "";
    vatStatus = active ? (num ? `Платник ПДВ (${num})` : "Платник ПДВ") : "⚠ ПДВ анульовано";
    if (!active) vatCancelled = true;
  }

  const courts = Array.isArray(data.courtCases) ? data.courtCases.length : Number(data.courtCasesCount || 0);
  const enf = Array.isArray(data.enforcement) ? data.enforcement.length : Number(data.enforcementCount || 0);
  const riskLevel = (isClosed || debt > 0 || enf > 0) ? "crit" : (vatCancelled || courts > 0) ? "warn" : "ok";

  const riskNotes: string[] = ["Перевірено через OpenDataBot API"];
  if (regStatus) riskNotes.push(`ЄДР: ${regStatus}`);
  if (courts > 0) riskNotes.push(`Судові справи: ${courts}`);
  if (enf > 0) riskNotes.push(`⚠ Виконавчі провадження: ${enf}`);

  return {
    code, name: fullName, provider: "opendatabot", risk_level: riskLevel,
    reg_status: regStatus || "Діючий", vat_status: vatStatus, ep_status: epStatus,
    tax_debt_uah: debt, courts_cnt: courts, enforcement_cnt: enf, risk_score: "",
    note: riskNotes.join(" · ")
  };
}

async function fetchOpenDataBotOne(code: string, apiKey: string) {
  const clean = code.replace(/\D+/g, "");
  const keyQ = `apiKey=${encodeURIComponent(apiKey)}`;
  const primary = clean.length === 10 ? `${ODB_BASE}/fop/${clean}?${keyQ}` : `${ODB_BASE}/full-company/${clean}?${keyQ}`;
  let res = await fetchJsonWithTimeout(primary, { method: "GET", headers: { Accept: "application/json" } }, 12000);
  if (!res.ok && clean.length === 8 && (res.status === 403 || res.status === 404)) {
    res = await fetchJsonWithTimeout(`${ODB_BASE}/company/${clean}?${keyQ}`, { method: "GET", headers: { Accept: "application/json" } }, 12000);
  }
  return res;
}

async function runGlobalOpenDataBotSync(
  apiKey: string,
  companies: CompanyRow[],
  userId: string,
  userName: string,
  validateOnlyFirst = false
) {
  if (!companies.length) return { ok: false, error: "В базе нет активных организаций с ЄДРПОУ/ІПН." };
  const probe = await fetchOpenDataBotOne(companies[0].tax_id, apiKey);
  if (!probe.ok) {
    if (probe.status === 401 || probe.status === 402 || probe.status === 403) {
      return { ok: false, error: `OpenDataBot отклонил ключ (код ${probe.status}). Проверьте правильность API-ключа и активность тарифа.` };
    }
    return { ok: false, error: `Ошибка связи с OpenDataBot (код ${probe.status}): ${probe.raw.slice(0, 180)}` };
  }
  if (validateOnlyFirst) return { ok: true };

  const items: Array<Record<string, unknown>> = [];
  for (let i = 0; i < companies.length; i += 5) {
    const chunk = companies.slice(i, i + 5);
    const results = await Promise.all(
      chunk.map(async (co) => {
        const r = await fetchOpenDataBotOne(co.tax_id, apiKey);
        if (!r.ok || !r.data) return null;
        const p = parseOpenDataBotPayload(r.data, co.tax_id, co.name);
        return { company_id: co.id, tax_id: co.tax_id, has_debt_data: true, tax_debt_uah: p.tax_debt_uah, ep_status: p.ep_status, vat_status: p.vat_status, rro_status: "", note: p.note };
      })
    );
    for (const item of results) if (item) items.push(item);
  }
  const saved = (await srvRpc("dps_srv_global_sync_save", { p: { provider: "opendatabot", status: "ok", user_id: userId, user_name: userName, items } })) as Record<string, unknown>;
  return { ok: true, provider: "opendatabot", synced: Number(saved?.synced || items.length), debts: Number(saved?.debts || 0) };
}

// ============================================================================
// 4. YOUCONTROL / YOUSCORE API (1 KEY — ZERO DIRECT CALLS TO DPS)
// ============================================================================

async function ysGet(path: string, apiKey: string, timeoutMs = 12000) {
  const sep = path.includes("?") ? "&" : "?";
  return await fetchJsonWithTimeout(
    `${YOUSCORE_BASE}${path}${sep}apiKey=${encodeURIComponent(apiKey)}`,
    { method: "GET", headers: { Accept: "application/json" } },
    timeoutMs
  );
}

async function fetchYouScoreEntity(code: string, nameHint: string, apiKey: string) {
  const clean = code.replace(/\D+/g, "");
  const [usrRes, vatRes, stRes, expRes, enfRes] = await Promise.all([
    ysGet(`/usr/${clean}`, apiKey, 12000),
    ysGet(`/vat/${clean}`, apiKey, 10000),
    ysGet(`/singleTax/${clean}`, apiKey, 10000),
    ysGet(`/expressAnalysis/${clean}`, apiKey, 10000),
    ysGet(`/enforcement/${clean}`, apiKey, 10000)
  ]);

  if (!usrRes.ok && (usrRes.status === 401 || usrRes.status === 402 || usrRes.status === 403)) {
    return { ok: false, status: usrRes.status, error: `YouControl (YouScore) отклонил ключ (код ${usrRes.status}). Проверьте API-ключ и активный пакет YouScore.` };
  }

  const usr = (usrRes.ok && usrRes.data && typeof usrRes.data === "object" ? usrRes.data : {}) as Record<string, unknown>;
  const fullName = String(usr.name || usr.fullName || usr.shortName || nameHint || "").trim();
  const regStatus = String(usr.status || usr.state || "").trim();
  const isClosed = /припин|ліквід|банкрут|закрит/i.test(regStatus);

  // VAT
  let vatStatus = "Не платник ПДВ";
  let vatCancelled = false;
  if (vatRes.ok && vatRes.data && typeof vatRes.data === "object") {
    const v = vatRes.data as Record<string, unknown>;
    const vActive = v.isActive ?? v.active ?? Boolean(v.code || v.number || v.registrationDate);
    const vCode = String(v.code || v.number || v.vatNumber || "").trim();
    const cancelDate = String(v.cancellationDate || v.annulmentDate || "").trim();
    if (cancelDate) {
      vatStatus = `⚠ ПДВ анульовано (${cancelDate.slice(0, 10)})`;
      vatCancelled = true;
    } else if (vActive) {
      vatStatus = vCode ? `Платник ПДВ (${vCode})` : "Платник ПДВ";
    }
  }

  // Single tax (EP)
  let epStatus = "";
  if (stRes.ok && stRes.data && typeof stRes.data === "object") {
    const s = stRes.data as Record<string, unknown>;
    const grp = s.group || s.taxGroup || "";
    const rate = s.rate ? `${s.rate}%` : "";
    const excl = s.exclusionDate ? `викл. ${String(s.exclusionDate).slice(0, 10)}` : "";
    if (excl) epStatus = `⚠ ЄП ${excl}`;
    else if (grp) epStatus = [`ЄП гр. ${grp}`, rate].filter(Boolean).join(" · ");
  }
  if (!epStatus && regStatus) epStatus = `ЄДР: ${regStatus}`;
  if (isClosed) epStatus = `⚠ ${regStatus}`;

  // ExpressAnalysis risk factors + Enforcement
  let riskScore = "";
  let riskFactorsCnt = 0;
  let hasCritFactor = false;
  if (expRes.ok && expRes.data && typeof expRes.data === "object") {
    const ex = expRes.data as Record<string, unknown>;
    const arr = Array.isArray(ex.factors) ? ex.factors : Array.isArray(ex.results) ? ex.results : [];
    const triggered = (arr as Array<Record<string, unknown>>).filter((f) => f.isTriggered !== false && f.severity !== "none");
    riskFactorsCnt = triggered.length;
    hasCritFactor = triggered.some((f) => /high|crit|red|danger/i.test(String(f.severity || f.level || "")));
    if (ex.index || ex.score || ex.riskLevel) riskScore = String(ex.index || ex.score || ex.riskLevel);
    else if (riskFactorsCnt > 0) riskScore = `Факторів ризику: ${riskFactorsCnt}`;
    else riskScore = "Низький ризик";
  }

  let enfCnt = 0;
  if (enfRes.ok && enfRes.data) {
    if (Array.isArray(enfRes.data)) enfCnt = enfRes.data.length;
    else if (typeof enfRes.data === "object") {
      const eo = enfRes.data as Record<string, unknown>;
      enfCnt = Array.isArray(eo.proceedings) ? eo.proceedings.length : Number(eo.totalCount || eo.count || 0);
    }
  }

  const riskLevel = (isClosed || enfCnt > 0 || hasCritFactor) ? "crit" : (vatCancelled || riskFactorsCnt > 0) ? "warn" : "ok";
  const notes = [
    "Перевірено через YouControl (YouScore)",
    regStatus ? `ЄДР: ${regStatus}` : "",
    riskScore ? `ExpressAnalysis: ${riskScore}` : "",
    enfCnt > 0 ? `⚠ Виконавчі провадження: ${enfCnt}` : ""
  ].filter(Boolean);

  return {
    ok: true,
    item: {
      code: clean, name: fullName, provider: "youscore", risk_level: riskLevel,
      reg_status: regStatus || "Діючий", vat_status: vatStatus, ep_status: epStatus,
      tax_debt_uah: 0, courts_cnt: 0, enforcement_cnt: enfCnt, risk_score: riskScore,
      note: notes.join(" · ")
    }
  };
}

async function runGlobalYouScoreSync(
  apiKey: string,
  companies: CompanyRow[],
  userId: string,
  userName: string,
  validateOnlyFirst = false
) {
  if (!companies.length) return { ok: false, error: "В базе нет активных организаций с ЄДРПОУ/ІПН." };
  const probe = await ysGet(`/usr/${companies[0].tax_id}`, apiKey, 12000);
  if (!probe.ok && (probe.status === 401 || probe.status === 402 || probe.status === 403)) {
    return { ok: false, error: `YouControl (YouScore) отклонил ключ (код ${probe.status}). Проверьте API-ключ в личном кабинете YouScore.` };
  }
  if (!probe.ok && probe.status === 0) {
    return { ok: false, error: "Не удалось соединиться с сервером YouScore. Попробуйте позже." };
  }
  if (validateOnlyFirst) return { ok: true };

  const items: Array<Record<string, unknown>> = [];
  for (let i = 0; i < companies.length; i += 4) {
    const chunk = companies.slice(i, i + 4);
    const results = await Promise.all(
      chunk.map(async (co) => {
        const r = await fetchYouScoreEntity(co.tax_id, co.name, apiKey);
        if (!r.ok || !r.item) return null;
        return { company_id: co.id, tax_id: co.tax_id, has_debt_data: false, tax_debt_uah: 0, ep_status: r.item.ep_status, vat_status: r.item.vat_status, rro_status: "", note: r.item.note };
      })
    );
    for (const item of results) if (item) items.push(item);
  }
  const saved = (await srvRpc("dps_srv_global_sync_save", { p: { provider: "youscore", status: "ok", user_id: userId, user_name: userName, items } })) as Record<string, unknown>;
  return { ok: true, provider: "youscore", synced: Number(saved?.synced || items.length), debts: 0 };
}

// ============================================================================
// 5. PRIVATE E-CABINET PER COMPANY (READ-ONLY GET VIA .p7s)
// ============================================================================

function validateReadOnlySig(rawInput: string): { ok: true; b64: string } | { ok: false; code: string; error: string } {
  const cleaned = rawInput.replace(/-----BEGIN[^-]+-----/g, "").replace(/-----END[^-]+-----/g, "").replace(/\s+/g, "").trim();
  if (!cleaned || cleaned.length < 120 || cleaned.length > MAX_SIG_B64) {
    return { ok: false, code: "bad_size", error: "Файл подписи слишком короткий или слишком большой. Нужен файл .p7s (внутренняя подпись кода компании)." };
  }
  if (!/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
    return { ok: false, code: "bad_base64", error: "Некорректный формат файла. Выберите подписанный файл .p7s (или чистую строку Base64)." };
  }
  let headBytes: Uint8Array;
  try {
    const bin = atob(cleaned.slice(0, 64));
    headBytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) headBytes[i] = bin.charCodeAt(i);
  } catch {
    return { ok: false, code: "bad_base64", error: "Не удалось прочитать файл подписи." };
  }
  if (headBytes.length >= 4 && headBytes[0] === 0xfe && headBytes[1] === 0xed && headBytes[2] === 0xfe && headBytes[3] === 0xed) {
    return { ok: false, code: "private_key_rejected", error: "Вы выбрали файл самого приватного ключа (.jks)! Его НЕ нужно загружать в Адонай. Подпишите файл кода на czo.gov.ua/sign и загрузите файл .p7s." };
  }
  const asciiHead = new TextDecoder("latin1").decode(headBytes.slice(0, 16));
  if (/UA1_SIGN/i.test(asciiHead)) {
    return { ok: false, code: "transport_wrapper", error: "Файл обёрнут в транспортный заголовок UA1_SIGN. На czo.gov.ua/sign выберите стандартную CMS-подпись (.p7s, данные и подпись в одном файле)." };
  }
  if (headBytes[0] !== 0x30) {
    return { ok: false, code: "not_cms_p7s", error: "Это не подпись .p7s (возможно, выбран сам файл ключа Key-6.dat). Приватный ключ загружать НЕ нужно — подпишите файл с кодом компании на czo.gov.ua/sign и загрузите получившийся .p7s." };
  }
  return { ok: true, b64: cleaned };
}

function diagnoseDpsError(status: number, rawText: string): string {
  const low = rawText.toLowerCase();
  if (low.includes("хибний підписант") || low.includes("не має права підпису")) {
    return "ДПС ответила: «хибний підписант». Нужен ключ КЭП именно этого ФОП или руководителя ТОВ.";
  }
  if (low.includes("хибний підпис") || low.includes("помилка перевірки підпису")) {
    return "ДПС ответила: «хибний підпис». Проверьте, что подписан именно скачанный файл с кодом компании в режиме «Дані та підпис в одному файлі (.p7s)».";
  }
  if (low.includes("сертифікат") && (low.includes("скасовано") || low.includes("нечин") || low.includes("строк"))) {
    return "ДПС сообщила, что сертификат КЭП истёк или отозван.";
  }
  if (status === 401 || status === 403) return `ДПС отклонила подпись (код ${status}).`;
  if (status >= 500 || status === 0) return `Сервер ЕК ДПС временно не отвечает (код ${status}).`;
  return `Ответ ДПС (код ${status}): ${rawText.slice(0, 220)}`;
}

async function dpsGet(path: string, sigB64: string, timeoutMs = 15000) {
  const r = await fetchJsonWithTimeout(`${DPS_PRIVATE_BASE}${path}`, {
    method: "GET",
    headers: { Authorization: sigB64, Accept: "application/json", "Content-Type": "application/json" }
  }, timeoutMs);
  if (!r.ok) return r;
  if (r.data && typeof r.data === "object" && !Array.isArray(r.data) && ("error" in r.data || "error_description" in r.data)) {
    return { ok: false, status: 400, data: r.data, raw: r.raw };
  }
  return r;
}

function summarizePayerCard(blocks: unknown) {
  let ep_text = "", vat_text = "", rro_text = "", esv_text = "", bank_accounts_cnt = 0;
  if (!Array.isArray(blocks)) return { ep_text, vat_text, rro_text, esv_text, bank_accounts_cnt, raw_blocks: [] };
  for (const b of blocks) {
    if (!b || typeof b !== "object") continue;
    const obj = b as Record<string, unknown>;
    const id = Number(obj.idGroup);
    const vals = obj.values && typeof obj.values === "object" ? obj.values as Record<string, unknown> : null;
    const list = Array.isArray(obj.listValues) ? obj.listValues : [];
    const pickText = () => vals ? Object.values(vals).filter((v) => v !== null && v !== undefined && String(v).trim() !== "").slice(0, 3).map(String).join(" · ") : (list.length ? `записей: ${list.length}` : "");
    if (id === 5) vat_text = pickText() || "Не платник ПДВ";
    if (id === 6) ep_text = pickText();
    if (id === 7) esv_text = pickText();
    if (id === 9 || id === 11) {
      const cnt = list.length || (vals ? 1 : 0);
      if (cnt > 0) rro_text = rro_text ? `${rro_text}; ${obj.title || "РРО"}: ${cnt}` : `${obj.title || "РРО/ПРРО"}: ${cnt}`;
    }
    if (id === 14) bank_accounts_cnt = list.length || (vals ? 1 : 0);
  }
  return { ep_text, vat_text, rro_text, esv_text, bank_accounts_cnt, raw_blocks: blocks.slice(0, 16) };
}

async function runReadOnlySync(companyId: string, sigB64: string, userId: string, userName: string) {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  const prevDate = new Date(Date.UTC(year, month - 2, 1));
  const splatp = await dpsGet(`/ta/splatp?year=${year}`, sigB64);
  if (!splatp.ok) return { ok: false, status: splatp.status, error: diagnoseDpsError(splatp.status, splatp.raw || "") };
  const budget = Array.isArray(splatp.data) ? splatp.data : [];

  const [debtRes, cardRes, repCur, repPrev, incRes] = await Promise.all([
    dpsGet(`/ta/debt`, sigB64, 12000),
    dpsGet(`/payer_card`, sigB64, 12000),
    dpsGet(`/reg_doc/list?periodYear=${year}&periodMonth=${month}`, sigB64, 12000),
    dpsGet(`/reg_doc/list?periodYear=${prevDate.getUTCFullYear()}&periodMonth=${prevDate.getUTCMonth() + 1}`, sigB64, 12000),
    dpsGet(`/post/incoming?page=0`, sigB64, 12000)
  ]);

  const budgetDebt = budget.reduce((s, r) => s + Math.max(0, Number((r as Record<string, unknown>).nedoim0 || 0)) + Math.max(0, Number((r as Record<string, unknown>).penia0 || 0)), 0);
  const directDebt = debtRes.ok && Array.isArray(debtRes.data) ? debtRes.data.reduce((s, r) => s + Math.max(0, Number((r as Record<string, unknown>).zaborg0 || 0)), 0) : 0;
  const debt_uah = Math.round(Math.max(budgetDebt, directDebt) * 100) / 100;
  const cardInfo = cardRes.ok ? summarizePayerCard(cardRes.data) : { ep_text: "", vat_text: "", rro_text: "", esv_text: "", bank_accounts_cnt: 0, raw_blocks: [] };
  const repContent = (r: { ok: boolean; data?: unknown }) => r.ok && r.data && typeof r.data === "object" && Array.isArray((r.data as Record<string, unknown>).content) ? ((r.data as Record<string, unknown>).content as unknown[]) : [];
  const reports = [...repContent(repCur), ...repContent(repPrev)];
  const incoming = incRes.ok && incRes.data && typeof incRes.data === "object" && Array.isArray((incRes.data as Record<string, unknown>).content) ? ((incRes.data as Record<string, unknown>).content as unknown[]) : [];

  await srvRpc("dps_srv_sync_save", {
    p: { company_id: companyId, year, status: "ok", user_id: userId, user_name: userName, debt_uah, budget, reports, incoming, ...cardInfo }
  });
  return { ok: true, debt_uah, budget_cnt: budget.length, reports_cnt: reports.length, incoming_cnt: incoming.length, ep_text: cardInfo.ep_text, vat_text: cardInfo.vat_text };
}

// ============================================================================
// HTTP ENTRYPOINT
// ============================================================================

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (req.method !== "POST") return reply(req, { error: "method" }, 405);

  const auth = await verifyAccess(req);
  if (!auth.ok) return reply(req, { error: auth.error || "auth" }, auth.status || 401);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply(req, { error: "bad_body" }, 400); }
  const mode = String(body.mode || "");

  if (mode === "ping") return reply(req, { ok: true, readonly: true, can_manage: auth.canManage });

  // NBU official exchange rates — free, read-only, available to any audit viewer!
  if (mode === "nbu_rates") {
    const res = await syncNbuRates();
    return reply(req, res, 200);
  }

  // Live service tariffs (YouScore & OpenDataBot official pages + DPS free) — available to any audit viewer!
  if (mode === "service_prices") {
    const res = await syncServicePrices();
    return reply(req, res, 200);
  }

  if (!auth.canManage) {
    return reply(req, { error: "Подключать сервисы и запускать проверки может только владелец или главный бухгалтер." }, 403);
  }

  // --- GLOBAL 1-KEY CONNECT (opendatabot | youscore | dps_open) ---
  if (mode === "global_connect") {
    const provider = String(body.provider || "").trim().toLowerCase();
    const apiKey = String(body.api_key || "").trim();
    if (!["dps_open", "opendatabot", "youscore"].includes(provider)) {
      return reply(req, { ok: false, error: "Неизвестный источник подключения." }, 400);
    }
    if (apiKey.length < 8) {
      return reply(req, { ok: false, error: "Вставьте ключ/токен полностью (слишком короткая строка)." }, 400);
    }

    const companies = (await srvRpc("dps_srv_companies_list")) as CompanyRow[];
    const check = provider === "dps_open"
      ? await runGlobalDpsOpenSync(apiKey, companies, auth.userId || "", auth.userName || "", true)
      : provider === "youscore"
        ? await runGlobalYouScoreSync(apiKey, companies, auth.userId || "", auth.userName || "", true)
        : await runGlobalOpenDataBotSync(apiKey, companies, auth.userId || "", auth.userName || "", true);
    if (!check.ok) return reply(req, { ok: false, error: check.error }, 200);

    await srvRpc("dps_srv_global_key_save", { p: { provider, api_key: apiKey, user_id: auth.userId || "", user_name: auth.userName || "" } });

    const syncRes = provider === "dps_open"
      ? await runGlobalDpsOpenSync(apiKey, companies, auth.userId || "", auth.userName || "", false)
      : provider === "youscore"
        ? await runGlobalYouScoreSync(apiKey, companies, auth.userId || "", auth.userName || "", false)
        : await runGlobalOpenDataBotSync(apiKey, companies, auth.userId || "", auth.userName || "", false);
    return reply(req, syncRes, 200);
  }

  // --- GLOBAL 1-KEY SYNC ALL COMPANIES ---
  if (mode === "global_sync") {
    const provider = String(body.provider || "").trim().toLowerCase() || null;
    const keys = (await srvRpc("dps_srv_global_key_get", { p_provider: provider })) as Array<{ provider: string; api_key: string }>;
    if (!Array.isArray(keys) || !keys.length) {
      return reply(req, { ok: false, error: "Сначала подключите один общий ключ (OpenDataBot, YouControl или 1 токен ДПС)." }, 200);
    }
    const companies = (await srvRpc("dps_srv_companies_list")) as CompanyRow[];
    const chosen = keys[0];
    const syncRes = chosen.provider === "dps_open"
      ? await runGlobalDpsOpenSync(chosen.api_key, companies, auth.userId || "", auth.userName || "", false)
      : chosen.provider === "youscore"
        ? await runGlobalYouScoreSync(chosen.api_key, companies, auth.userId || "", auth.userName || "", false)
        : await runGlobalOpenDataBotSync(chosen.api_key, companies, auth.userId || "", auth.userName || "", false);
    if (!syncRes.ok) {
      await srvRpc("dps_srv_global_sync_save", {
        p: { provider: chosen.provider, status: "error", error: syncRes.error, user_id: auth.userId || "", user_name: auth.userName || "" }
      }).catch(() => {});
    }
    return reply(req, syncRes, 200);
  }

  // --- GLOBAL 1-KEY DISCONNECT ---
  if (mode === "global_disconnect") {
    const provider = String(body.provider || "").trim().toLowerCase();
    if (!["dps_open", "opendatabot", "youscore"].includes(provider)) {
      return reply(req, { ok: false, error: "Неизвестный источник." }, 400);
    }
    await srvRpc("dps_srv_global_key_delete", { p_provider: provider, p_user_id: auth.userId || null, p_user_name: auth.userName || "" });
    return reply(req, { ok: true });
  }

  // --- PARTNER / COUNTERPARTY RISK SCREENING BY EDRPOU OR INN ---
  if (mode === "partner_check") {
    const code = String(body.code || "").replace(/\D+/g, "");
    const nameHint = String(body.name || "").trim();
    const prefProv = String(body.provider || "").trim().toLowerCase() || null;
    if (code.length !== 8 && code.length !== 10) {
      return reply(req, { ok: false, error: "Введите корректный 8-значный ЄДРПОУ (ТОВ) или 10-значный ІПН (ФОП)." }, 200);
    }

    const keys = (await srvRpc("dps_srv_global_key_get", { p_provider: null })) as Array<{ provider: string; api_key: string }>;
    if (!Array.isArray(keys) || !keys.length) {
      return reply(req, { ok: false, need_key: true, error: "Чтобы проверить контрагента прямо внутри Адоная, подключите 1 ключ OpenDataBot, YouControl или бесплатный токен ДПС на вкладке «Налоговая и сервисы»." }, 200);
    }

    const order = prefProv ? [prefProv, "youscore", "opendatabot", "dps_open"] : ["youscore", "opendatabot", "dps_open"];
    let chosen: { provider: string; api_key: string } | undefined;
    for (const p of order) {
      chosen = keys.find((k) => k.provider === p);
      if (chosen) break;
    }
    if (!chosen) chosen = keys[0];

    let checkRes: { ok: boolean; error?: string; item?: Record<string, unknown> };
    if (chosen.provider === "youscore") {
      checkRes = await fetchYouScoreEntity(code, nameHint, chosen.api_key);
    } else if (chosen.provider === "opendatabot") {
      const r = await fetchOpenDataBotOne(code, chosen.api_key);
      if (!r.ok || !r.data) checkRes = { ok: false, error: `OpenDataBot не вернул данные (код ${r.status}).` };
      else checkRes = { ok: true, item: parseOpenDataBotPayload(r.data, code, nameHint) };
    } else {
      checkRes = await checkPartnerViaDpsOpen(code, nameHint, chosen.api_key);
    }

    if (!checkRes.ok || !checkRes.item) return reply(req, { ok: false, error: checkRes.error || "Проверка не удалась." }, 200);

    await srvRpc("dps_srv_partner_save", {
      p: { ...checkRes.item, user_id: auth.userId || "", user_name: auth.userName || "" }
    });
    return reply(req, { ok: true, partner: checkRes.item }, 200);
  }

  // --- PRIVATE E-CABINET PER-COMPANY CONNECT (.p7s) ---
  if (mode === "connect") {
    const companyId = String(body.company_id || "").trim();
    const sigInput = String(body.sig_b64 || "");
    if (!companyId) return reply(req, { error: "Не выбрана организация" }, 400);
    const check = validateReadOnlySig(sigInput);
    if (!check.ok) return reply(req, { ok: false, code: check.code, error: check.error }, 400);
    const syncRes = await runReadOnlySync(companyId, check.b64, auth.userId || "", auth.userName || "");
    if (!syncRes.ok) return reply(req, { ok: false, error: syncRes.error }, 200);
    await srvRpc("dps_srv_token_save", { p: { company_id: companyId, auth_sig_b64: check.b64, user_id: auth.userId || "", user_name: auth.userName || "" } });
    return reply(req, { ok: true, summary: syncRes });
  }

  if (mode === "sync") {
    const companyId = String(body.company_id || "").trim() || null;
    const list = (await srvRpc("dps_srv_token_list", { p_company_id: companyId })) as Array<{ company_id: string; tax_id: string; company_name: string; auth_sig_b64: string }>;
    if (!Array.isArray(list) || !list.length) return reply(req, { ok: false, error: "Нет подключённых личных кабинетов ДПС." }, 200);
    const results = [];
    for (const item of list) {
      const r = await runReadOnlySync(item.company_id, item.auth_sig_b64, auth.userId || "", auth.userName || "");
      if (!r.ok) {
        await srvRpc("dps_srv_sync_save", { p: { company_id: item.company_id, status: "error", error: r.error, user_id: auth.userId || "", user_name: auth.userName || "" } }).catch(() => {});
      }
      results.push({ company_id: item.company_id, company_name: item.company_name, ...r });
    }
    return reply(req, { ok: true, synced: results.filter((x) => x.ok).length, total: results.length, results });
  }

  if (mode === "disconnect") {
    const companyId = String(body.company_id || "").trim();
    if (!companyId) return reply(req, { error: "Не выбрана организация" }, 400);
    await srvRpc("dps_srv_token_delete", { p_company_id: companyId, p_user_id: auth.userId || null, p_user_name: auth.userName || "" });
    return reply(req, { ok: true });
  }

  return reply(req, { error: "bad_mode" }, 400);
});

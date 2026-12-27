// Адонай — защищённый коннектор к ДПС и госреестрам (СТРОГО НА ЧТЕНИЕ)
// Поддерживает 2 безопасных режима:
// 1) Единый ключ на ВСЕ компании (100% без КЭП):
//    - dps_open: бесплатный токен открытых реестров ДПС (cabinet.tax.gov.ua/user/settings -> «Токени відкритої частини»)
//    - opendatabot: 1 API-ключ OpenDataBot (долг ДПС, группа ЕН, ПДВ, ЕГР, суды)
// 2) Приватний Електронний кабінет ДПС по отдельной компании (только GET по подписи .p7s кода ЄДРПОУ/ІПН; приватные ключи КЭП НИКОГДА не принимаются и не хранятся).

const ALLOWED_ORIGINS = ["https://lyolyaola.github.io"];
const DPS_PRIVATE_BASE = "https://cabinet.tax.gov.ua/ws/public_api";
const DPS_OPEN_BASE = "https://cabinet.tax.gov.ua/ws/api/public/registers";
const ODB_BASE = "https://opendatabot.com/api/v3";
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
  companies?: string[];
  allCompanies?: boolean;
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
  if (!acc || !acc.role) return { ok: false, status: 403, error: "not_allowed" };

  // BUH-AUDIT-001: кому и по каким организациям можно подключать и обновлять ДПС, решает база (замок раздела, право, организации).
  // Нет ответа базы — нет доступа. Смотреть раздел можно и без этого, данные отдаёт dps_ecabinet_data.
  const canRes = await fetch(`${supabaseUrl}/rest/v1/rpc/dps_ecabinet_access`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: "{}"
  });
  const can = canRes.ok ? await canRes.json().catch(() => null) : null;
  const companies = can && Array.isArray(can.companies) ? can.companies.map(String) : [];
  const canManage = companies.length > 0;
  if (!canManage) return { ok: false, status: 403, error: "not_allowed" };

  return {
    ok: true,
    userId: String(user.id),
    userName: String(acc?.full_name || user.email || "Владелец"),
    canManage,
    companies,
    allCompanies: can.all === true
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

// ============================================================================
// MODE A: 1 SINGLE KEY FOR ALL 26 COMPANIES (dps_open & opendatabot)
// ============================================================================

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

async function runGlobalDpsOpenSync(
  token: string,
  companies: CompanyRow[],
  userId: string,
  userName: string,
  validateOnlyFirst = false
) {
  if (!companies.length) {
    return { ok: false, error: "В базе нет активных организаций с ЄДРПОУ/ІПН." };
  }

  // Probe first company to verify the token immediately before full batch
  const probe = await dpsOpenPost("/registration", { tins: companies[0].tax_id, name: null, token }, 12000);
  if (!probe.ok) {
    return { ok: false, error: diagnoseDpsOpenError(probe.status, probe.raw) };
  }
  if (validateOnlyFirst) return { ok: true };

  // 1. VAT registry (batch up to 10 TINs per call — only 3 requests for all 23–26 companies!)
  const vatMap = new Map<string, { status: string; ipn: string; cancelled: boolean }>();
  for (let i = 0; i < companies.length; i += 10) {
    const chunk = companies.slice(i, i + 10);
    const tinList = chunk.map((c) => c.tax_id).join(" ");
    const vRes = await dpsOpenPost("/pdv_act/list", { kodPdvList: null, tinList, name: null, token }, 14000);
    if (vRes.ok && Array.isArray(vRes.data)) {
      for (const row of vRes.data as Array<Record<string, unknown>>) {
        const t = String(row.tin || "").trim();
        if (!t) continue;
        const datAnul = row.datAnul ? String(row.datAnul).slice(0, 10) : "";
        const kodPdvs = String(row.kodPdvs || row.kodPdv || "").trim();
        const prev = vatMap.get(t);
        if (!datAnul) {
          vatMap.set(t, { status: kodPdvs ? `Платник ПДВ (${kodPdvs})` : "Платник ПДВ", ipn: kodPdvs, cancelled: false });
        } else if (!prev || prev.cancelled) {
          vatMap.set(t, { status: `ПДВ анульовано (${datAnul})`, ipn: kodPdvs, cancelled: true });
        }
      }
    }
  }

  // 2. Tax registration + RRO/PRRO in parallel chunks of 6 companies
  const items: Array<Record<string, unknown>> = [];
  let vatIssues = 0;
  let regIssues = 0;

  for (let i = 0; i < companies.length; i += 6) {
    const chunk = companies.slice(i, i + 6);
    const chunkResults = await Promise.all(
      chunk.map(async (co) => {
        const [regRes, rroRes] = await Promise.all([
          dpsOpenPost("/registration", { tins: co.tax_id, name: null, token }, 10000),
          dpsOpenPost("/rro", { tins: co.tax_id, name: null, nFis: null, token }, 10000)
        ]);

        const regObj = regRes.ok
          ? ((Array.isArray(regRes.data) ? regRes.data[0] : regRes.data) as Record<string, unknown> | null)
          : null;
        const closedDate = regObj && regObj.D_ZAKR_STI ? String(regObj.D_ZAKR_STI).trim() : "";
        const dpiName = regObj && regObj.C_STI_MAIN_NAME ? String(regObj.C_STI_MAIN_NAME).trim() : "";
        const regDate = regObj && regObj.D_REG_STI ? String(regObj.D_REG_STI).trim() : "";
        const epStatus = closedDate
          ? `⚠ Знято з обліку (${closedDate})`
          : regObj && regObj.TIN_S
            ? (co.tax_group ? `Облік ДПС: діючий (гр. ${co.tax_group})` : "Облік ДПС: діючий")
            : "";
        if (closedDate) regIssues += 1;

        const vatInfo = vatMap.get(co.tax_id);
        let vatStatus = vatInfo ? vatInfo.status : "Не платник ПДВ";
        let stoppedNote = "";
        if (vatInfo && vatInfo.cancelled) vatIssues += 1;

        if (vatInfo && !vatInfo.cancelled && vatInfo.ipn) {
          const stRes = await dpsOpenPost("/inv-stopped", { ipn: vatInfo.ipn, num: null, crtDate: null, token }, 8000);
          const stArr = stRes.ok && Array.isArray(stRes.data) ? stRes.data : [];
          if (stArr.length > 0) {
            stoppedNote = `⚠ Зупинені ПН/РК: ${stArr.length} шт.`;
            vatIssues += 1;
          }
        }

        const rroArr = rroRes.ok
          ? (Array.isArray(rroRes.data) ? rroRes.data : (rroRes.data && typeof rroRes.data === "object" && Object.keys(rroRes.data as Record<string, unknown>).length ? [rroRes.data] : []))
          : [];
        const rroStatus = rroArr.length > 0 ? `РРО/ПРРО: ${rroArr.length} шт.` : "Без РРО";

        const noteParts = [
          "Перевірено через 1 токен відкритих реєстрів ДПС",
          dpiName ? `ДПІ: ${dpiName.slice(0, 90)}` : "",
          regDate ? `на обліку з ${regDate}` : "",
          stoppedNote
        ].filter(Boolean);

        return {
          company_id: co.id,
          tax_id: co.tax_id,
          has_debt_data: false,
          tax_debt_uah: 0,
          ep_status: epStatus,
          vat_status: vatStatus,
          rro_status: rroStatus,
          note: noteParts.join(" · ")
        };
      })
    );
    items.push(...chunkResults);
  }

  const saved = (await srvRpc("dps_srv_global_sync_save", {
    p: {
      provider: "dps_open",
      status: "ok",
      user_id: userId,
      user_name: userName,
      items
    }
  })) as Record<string, unknown>;

  return {
    ok: true,
    provider: "dps_open",
    synced: Number(saved?.synced || items.length),
    debts: 0,
    vat_issues: vatIssues,
    reg_issues: regIssues
  };
}

function parseOpenDataBotCompany(raw: unknown, co: CompanyRow) {
  const root = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const data = (root.data && typeof root.data === "object" ? root.data : root) as Record<string, unknown>;
  const reg = (data.registry && typeof data.registry === "object" ? data.registry : data) as Record<string, unknown>;
  const tax = (data.tax && typeof data.tax === "object" ? data.tax : data) as Record<string, unknown>;
  const factors = Array.isArray(data.factors) ? (data.factors as Array<Record<string, unknown>>) : [];

  // 1. Tax debt (UAH)
  let debt = 0;
  const directDebt = tax.taxDebt ?? data.taxDebt ?? tax.debt ?? data.debt;
  if (typeof directDebt === "number" && !Number.isNaN(directDebt)) {
    debt = Math.max(0, directDebt);
  } else if (directDebt && typeof directDebt === "object") {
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

  // 2. Single Tax (EP) & Registry status
  const regStatus = String(reg.status || data.status || "").trim();
  const st = (tax.singleTax || data.singleTax || reg.singleTax) as Record<string, unknown> | string | null | undefined;
  let epStatus = "";
  if (typeof st === "string" && st.trim()) {
    epStatus = st.trim();
  } else if (st && typeof st === "object") {
    const grp = st.group || st.taxGroup || st.rate;
    const stText = st.status || st.text || "";
    epStatus = [grp ? `ЄП гр. ${grp}` : "", stText ? String(stText) : ""].filter(Boolean).join(" · ");
  }
  if (!epStatus && regStatus) epStatus = `ЄДР: ${regStatus}`;
  if (regStatus && /припин|ліквід|банкрут/i.test(regStatus)) {
    epStatus = `⚠ ${regStatus}`;
  }

  // 3. VAT status
  const vatObj = (tax.vat || data.vat || reg.vat) as Record<string, unknown> | boolean | string | null | undefined;
  let vatStatus = "Не платник ПДВ";
  if (vatObj === true) {
    vatStatus = "Платник ПДВ";
  } else if (typeof vatObj === "string" && vatObj.trim()) {
    vatStatus = vatObj.trim();
  } else if (vatObj && typeof vatObj === "object") {
    const active = vatObj.active ?? vatObj.isActive ?? (!vatObj.dateCancel && !vatObj.datAnul);
    const num = vatObj.number || vatObj.code || vatObj.kodPdvs || "";
    vatStatus = active ? (num ? `Платник ПДВ (${num})` : "Платник ПДВ") : "ПДВ анульовано";
  }

  // 4. Risk factors / courts / enforcement
  const riskNotes: string[] = ["Перевірено через OpenDataBot API"];
  if (regStatus) riskNotes.push(`ЄДР: ${regStatus}`);
  const courts = Array.isArray(data.courtCases) ? data.courtCases.length : Number(data.courtCasesCount || 0);
  if (courts > 0) riskNotes.push(`Судові справи: ${courts}`);
  const enf = Array.isArray(data.enforcement) ? data.enforcement.length : Number(data.enforcementCount || 0);
  if (enf > 0) riskNotes.push(`⚠ Виконавчі провадження: ${enf}`);

  return {
    company_id: co.id,
    tax_id: co.tax_id,
    has_debt_data: true,
    tax_debt_uah: debt,
    ep_status: epStatus,
    vat_status: vatStatus,
    rro_status: "",
    note: riskNotes.join(" · ")
  };
}

async function fetchOpenDataBotOne(code: string, apiKey: string) {
  const clean = code.replace(/\D+/g, "");
  const keyQ = `apiKey=${encodeURIComponent(apiKey)}`;
  const primary = clean.length === 10
    ? `${ODB_BASE}/fop/${clean}?${keyQ}`
    : `${ODB_BASE}/full-company/${clean}?${keyQ}`;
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
  if (!companies.length) {
    return { ok: false, error: "В базе нет активных организаций с ЄДРПОУ/ІПН." };
  }

  const probe = await fetchOpenDataBotOne(companies[0].tax_id, apiKey);
  if (!probe.ok) {
    if (probe.status === 401 || probe.status === 402 || probe.status === 403) {
      return {
        ok: false,
        error: `OpenDataBot отклонил ключ (код ${probe.status}). Проверьте правильность API-ключа и активность тарифа в кабинете OpenDataBot.`
      };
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
        return parseOpenDataBotCompany(r.data, co);
      })
    );
    for (const item of results) {
      if (item) items.push(item);
    }
  }

  const saved = (await srvRpc("dps_srv_global_sync_save", {
    p: {
      provider: "opendatabot",
      status: "ok",
      user_id: userId,
      user_name: userName,
      items
    }
  })) as Record<string, unknown>;

  return {
    ok: true,
    provider: "opendatabot",
    synced: Number(saved?.synced || items.length),
    debts: Number(saved?.debts || 0)
  };
}

// ============================================================================
// MODE B: PRIVATE E-CABINET PER COMPANY (READ-ONLY GET VIA .p7s)
// ============================================================================

function validateReadOnlySig(rawInput: string): { ok: true; b64: string } | { ok: false; code: string; error: string } {
  const cleaned = rawInput
    .replace(/-----BEGIN[^-]+-----/g, "")
    .replace(/-----END[^-]+-----/g, "")
    .replace(/\s+/g, "")
    .trim();
  if (!cleaned || cleaned.length < 120 || cleaned.length > MAX_SIG_B64) {
    return {
      ok: false,
      code: "bad_size",
      error: "Файл подписи слишком короткий или слишком большой. Нужен файл .p7s (внутренняя подпись кода компании)."
    };
  }
  if (!/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
    return {
      ok: false,
      code: "bad_base64",
      error: "Некорректный формат файла. Выберите подписанный файл .p7s (или чистую строку Base64)."
    };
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
    return {
      ok: false,
      code: "private_key_rejected",
      error: "Вы выбрали файл самого приватного ключа (.jks)! Его НЕ нужно загружать в Адонай. Подпишите файл кода на czo.gov.ua/sign и загрузите файл .p7s."
    };
  }
  const asciiHead = new TextDecoder("latin1").decode(headBytes.slice(0, 16));
  if (/UA1_SIGN/i.test(asciiHead)) {
    return {
      ok: false,
      code: "transport_wrapper",
      error: "Файл обёрнут в транспортный заголовок UA1_SIGN. На czo.gov.ua/sign выберите стандартную CMS-подпись (.p7s, данные и подпись в одном файле)."
    };
  }
  if (headBytes[0] !== 0x30) {
    return {
      ok: false,
      code: "not_cms_p7s",
      error: "Это не подпись .p7s (возможно, выбран сам файл ключа Key-6.dat). Приватный ключ загружать НЕ нужно — подпишите файл с кодом компании на czo.gov.ua/sign и загрузите получившийся .p7s."
    };
  }
  return { ok: true, b64: cleaned };
}

// Какой текст подписан внутри .p7s (CMS: ContentInfo → SignedData → encapContentInfo → eContent). null — прочитать не удалось.
function signedText(b64: string): string | null {
  try {
    const bin = atob(b64), u = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    type Node = { tag: number; from: number; to: number; next: number };
    const at = (i: number, end: number, depth = 0): Node => {
      if (depth > 40 || i + 2 > end) throw new Error("der");
      const tag = u[i];
      let len = u[i + 1], from = i + 2;
      if (len === 0x80) {                       // длина не указана: до пары нулей
        let j = from;
        while (!(u[j] === 0 && u[j + 1] === 0)) { if (j >= end) throw new Error("der"); j = at(j, end, depth + 1).next; }
        return { tag, from, to: j, next: j + 2 };
      }
      if (len & 0x80) { const k = len & 0x7f; if (k > 4) throw new Error("der"); len = 0; for (let j = 0; j < k; j++) len = len * 256 + u[from++]; }
      if (from + len > end) throw new Error("der");
      return { tag, from, to: from + len, next: from + len };
    };
    const kids = (n: Node) => { const out: Node[] = []; for (let i = n.from; i < n.to;) { const k = at(i, n.to); out.push(k); i = k.next; } return out; };
    const text = (n: Node): string => n.tag & 0x20 ? kids(n).map(text).join("") : String.fromCharCode(...u.slice(n.from, n.to));
    const root = kids(at(0, u.length));         // [OID signedData, [0]]
    if (root[0].tag !== 0x06 || root[1].tag !== 0xa0) return null;
    const signed = kids(kids(root[1])[0]);      // [version, digestAlgorithms, encapContentInfo, …]
    const encap = kids(signed[2]);              // [OID data, [0] eContent]
    if (signed[2].tag !== 0x30 || !encap[1] || encap[1].tag !== 0xa0) return null;
    const content = kids(encap[1])[0];
    return (content.tag & 0x1f) === 0x04 && content.to - content.from < 4096 ? text(content) : null;
  } catch { return null; }
}

function diagnoseDpsError(status: number, rawText: string): string {
  const low = rawText.toLowerCase();
  if (low.includes("хибний підписант") || low.includes("не має права підпису")) {
    return "ДПС ответила: «хибний підписант». Нужен ключ КЭП именно этого ФОП или руководителя ТОВ (личный ключ физлица или печать ДПС не принимает для этой операции).";
  }
  if (low.includes("хибний підпис") || low.includes("помилка перевірки підпису")) {
    return "ДПС ответила: «хибний підпис». Проверьте, что подписан именно скачанный файл с кодом компании (без пробелов и переносов) в режиме «Дані та підпис в одному файлі (внутрішній підпис, .p7s)» с сертификатом.";
  }
  if (low.includes("сертифікат") && (low.includes("скасовано") || low.includes("нечин") || low.includes("строк"))) {
    return "ДПС сообщила, что сертификат КЭП истёк или отозван. Подпишите файл действующим ключом КЭП.";
  }
  if (status === 401 || status === 403) {
    return `ДПС отклонила подпись (код ${status}). Проверьте, что ключ КЭП принадлежит этой организации и выбран внутренний формат .p7s.`;
  }
  if (status >= 500 || status === 0) {
    return `Сервер Електронного кабінету ДПС временно не отвечает (код ${status}). Попробуйте повторить через пару минут.`;
  }
  return `Ответ ДПС (код ${status}): ${rawText.slice(0, 220)}`;
}

async function dpsGet(path: string, sigB64: string, timeoutMs = 15000): Promise<{ ok: boolean; status: number; data?: unknown; raw?: string }> {
  const r = await fetchJsonWithTimeout(
    `${DPS_PRIVATE_BASE}${path}`,
    {
      method: "GET",
      headers: {
        Authorization: sigB64,
        Accept: "application/json",
        "Content-Type": "application/json"
      }
    },
    timeoutMs
  );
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
    const pickText = () => {
      if (vals) {
        return Object.values(vals).filter((v) => v !== null && v !== undefined && String(v).trim() !== "").slice(0, 3).map(String).join(" · ");
      }
      if (list.length) return `записей: ${list.length}`;
      return "";
    };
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
  const prevYear = prevDate.getUTCFullYear();
  const prevMonth = prevDate.getUTCMonth() + 1;

  const splatp = await dpsGet(`/ta/splatp?year=${year}`, sigB64);
  if (!splatp.ok) {
    return { ok: false, status: splatp.status, error: diagnoseDpsError(splatp.status, splatp.raw || "") };
  }
  const budget = Array.isArray(splatp.data) ? splatp.data : [];

  const [debtRes, cardRes, repCur, repPrev, incRes] = await Promise.all([
    dpsGet(`/ta/debt`, sigB64, 12000),
    dpsGet(`/payer_card`, sigB64, 12000),
    dpsGet(`/reg_doc/list?periodYear=${year}&periodMonth=${month}`, sigB64, 12000),
    dpsGet(`/reg_doc/list?periodYear=${prevYear}&periodMonth=${prevMonth}`, sigB64, 12000),
    dpsGet(`/post/incoming?page=0`, sigB64, 12000)
  ]);

  const budgetDebt = budget.reduce((s, r) => {
    const o = r as Record<string, unknown>;
    return s + Math.max(0, Number(o.nedoim0 || 0)) + Math.max(0, Number(o.penia0 || 0));
  }, 0);
  const directDebt = debtRes.ok && Array.isArray(debtRes.data)
    ? debtRes.data.reduce((s, r) => s + Math.max(0, Number((r as Record<string, unknown>).zaborg0 || 0)), 0)
    : 0;
  const debt_uah = Math.round(Math.max(budgetDebt, directDebt) * 100) / 100;

  const cardInfo = cardRes.ok ? summarizePayerCard(cardRes.data) : { ep_text: "", vat_text: "", rro_text: "", esv_text: "", bank_accounts_cnt: 0, raw_blocks: [] };

  const repContent = (r: { ok: boolean; data?: unknown }) =>
    r.ok && r.data && typeof r.data === "object" && Array.isArray((r.data as Record<string, unknown>).content)
      ? ((r.data as Record<string, unknown>).content as unknown[])
      : [];
  const reports = [...repContent(repCur), ...repContent(repPrev)];
  const incoming = incRes.ok && incRes.data && typeof incRes.data === "object" && Array.isArray((incRes.data as Record<string, unknown>).content)
    ? ((incRes.data as Record<string, unknown>).content as unknown[])
    : [];

  await srvRpc("dps_srv_sync_save", {
    p: {
      company_id: companyId,
      year,
      status: "ok",
      user_id: userId,
      user_name: userName,
      debt_uah,
      budget,
      reports,
      incoming,
      ...cardInfo
    }
  });

  return {
    ok: true,
    debt_uah,
    budget_cnt: budget.length,
    reports_cnt: reports.length,
    incoming_cnt: incoming.length,
    ep_text: cardInfo.ep_text,
    vat_text: cardInfo.vat_text
  };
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

  if (mode === "ping") {
    return reply(req, { ok: true, readonly: true, can_manage: auth.canManage });
  }

  if (!auth.canManage) {
    return reply(req, { error: "Подключать и обновлять проверки ДПС может только владелец или главный бухгалтер." }, 403);
  }

  const mine = new Set(auth.companies || []);
  const askedCompany = String(body.company_id || "").trim();
  if (askedCompany && !mine.has(askedCompany)) {
    return reply(req, { error: "Нет доступа к этой организации." }, 403);
  }

  // Общий ключ проверяет сразу все организации, поэтому и доступ к нему нужен по всем
  if (mode.startsWith("global_") && !auth.allCompanies) {
    return reply(req, { error: "Общий ключ ДПС доступен тому, кому открыты все организации." }, 403);
  }

  // --- GLOBAL 1-KEY CONNECT (dps_open OR opendatabot) ---
  if (mode === "global_connect") {
    const provider = String(body.provider || "").trim().toLowerCase();
    const apiKey = String(body.api_key || "").trim();
    if (provider !== "dps_open" && provider !== "opendatabot") {
      return reply(req, { ok: false, error: "Неизвестный источник подключения." }, 400);
    }
    if (apiKey.length < 8) {
      return reply(req, { ok: false, error: "Вставьте ключ/токен полностью (слишком короткая строка)." }, 400);
    }

    const companies = (await srvRpc("dps_srv_companies_list")) as CompanyRow[];
    // 1. Live probe before saving
    const check = provider === "dps_open"
      ? await runGlobalDpsOpenSync(apiKey, companies, auth.userId || "", auth.userName || "", true)
      : await runGlobalOpenDataBotSync(apiKey, companies, auth.userId || "", auth.userName || "", true);
    if (!check.ok) {
      return reply(req, { ok: false, error: check.error }, 200);
    }

    // 2. Save verified key securely in app_private
    await srvRpc("dps_srv_global_key_save", {
      p: { provider, api_key: apiKey, user_id: auth.userId || "", user_name: auth.userName || "" }
    });

    // 3. Immediately check ALL active companies!
    const syncRes = provider === "dps_open"
      ? await runGlobalDpsOpenSync(apiKey, companies, auth.userId || "", auth.userName || "", false)
      : await runGlobalOpenDataBotSync(apiKey, companies, auth.userId || "", auth.userName || "", false);

    return reply(req, syncRes, 200);
  }

  // --- GLOBAL 1-KEY SYNC ALL COMPANIES ---
  if (mode === "global_sync") {
    const provider = String(body.provider || "").trim().toLowerCase() || null;
    const keys = (await srvRpc("dps_srv_global_key_get", { p_provider: provider })) as Array<{ provider: string; api_key: string }>;
    if (!Array.isArray(keys) || !keys.length) {
      return reply(req, { ok: false, error: "Сначала подключите общий ключ (бесплатный токен ДПС или OpenDataBot)." }, 200);
    }
    const companies = (await srvRpc("dps_srv_companies_list")) as CompanyRow[];
    const chosen = keys[0];
    const syncRes = chosen.provider === "dps_open"
      ? await runGlobalDpsOpenSync(chosen.api_key, companies, auth.userId || "", auth.userName || "", false)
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
    if (provider !== "dps_open" && provider !== "opendatabot") {
      return reply(req, { ok: false, error: "Неизвестный источник." }, 400);
    }
    await srvRpc("dps_srv_global_key_delete", {
      p_provider: provider,
      p_user_id: auth.userId || null,
      p_user_name: auth.userName || ""
    });
    return reply(req, { ok: true });
  }

  // --- PRIVATE E-CABINET PER-COMPANY CONNECT (.p7s) ---
  if (mode === "connect") {
    const companyId = String(body.company_id || "").trim();
    const sigInput = String(body.sig_b64 || "");
    if (!companyId) return reply(req, { error: "Не выбрана организация" }, 400);

    const check = validateReadOnlySig(sigInput);
    if (!check.ok) return reply(req, { ok: false, code: check.code, error: check.error }, 400);

    // Подписан должен быть код именно этой организации: иначе под ней сохранились бы данные другой. Чья сама подпись, проверяет ДПС.
    const co = ((await srvRpc("dps_srv_companies_list")) as CompanyRow[]).find((x) => String(x.id) === companyId);
    if (!co) return reply(req, { error: "Организация не активна." }, 400);
    const signed = signedText(check.b64);
    if (signed === null) {
      return reply(req, { ok: false, code: "no_signed_code", error: "В файле не видно, какой код подписан. На czo.gov.ua/sign выберите «Дані та підпис в одному файлі»." }, 400);
    }
    if (signed.replace(/[\u0000\s]|^\u00ff\u00fe|^\u00ef\u00bb\u00bf/g, "") !== String(co.tax_id).trim()) {
      return reply(req, { ok: false, code: "other_company", error: "В файле подписан код другой организации. Скачайте файл с кодом этой организации и подпишите его." }, 400);
    }

    const syncRes = await runReadOnlySync(companyId, check.b64, auth.userId || "", auth.userName || "");
    if (!syncRes.ok) {
      return reply(req, { ok: false, error: syncRes.error }, 200);
    }

    await srvRpc("dps_srv_token_save", {
      p: {
        company_id: companyId,
        auth_sig_b64: check.b64,
        user_id: auth.userId || "",
        user_name: auth.userName || ""
      }
    });

    return reply(req, { ok: true, summary: syncRes });
  }

  // --- PRIVATE E-CABINET SYNC ---
  if (mode === "sync") {
    const companyId = String(body.company_id || "").trim() || null;
    const all = (await srvRpc("dps_srv_token_list", { p_company_id: companyId })) as Array<{
      company_id: string; tax_id: string; company_name: string; auth_sig_b64: string;
    }>;
    const list = Array.isArray(all) ? all.filter((x) => mine.has(String(x.company_id))) : [];
    if (!list.length) {
      return reply(req, { ok: false, error: "Нет подключённых кабинетов ДПС. Сначала подключите организацию файлом .p7s." }, 200);
    }
    const results = [];
    for (const item of list) {
      const r = await runReadOnlySync(item.company_id, item.auth_sig_b64, auth.userId || "", auth.userName || "");
      if (!r.ok) {
        await srvRpc("dps_srv_sync_save", {
          p: { company_id: item.company_id, status: "error", error: r.error, user_id: auth.userId || "", user_name: auth.userName || "" }
        }).catch(() => {});
      }
      results.push({ company_id: item.company_id, company_name: item.company_name, ...r });
    }
    return reply(req, { ok: true, synced: results.filter((x) => x.ok).length, total: results.length, results });
  }

  // --- PRIVATE E-CABINET DISCONNECT ---
  if (mode === "disconnect") {
    const companyId = String(body.company_id || "").trim();
    if (!companyId) return reply(req, { error: "Не выбрана организация" }, 400);
    await srvRpc("dps_srv_token_delete", {
      p_company_id: companyId,
      p_user_id: auth.userId || null,
      p_user_name: auth.userName || ""
    });
    return reply(req, { ok: true });
  }

  return reply(req, { error: "bad_mode" }, 400);
});

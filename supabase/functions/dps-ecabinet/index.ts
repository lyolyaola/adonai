// Адонай — защищённый коннектор к Приватній частині Електронного кабінету ДПС (https://cabinet.tax.gov.ua/ws/public_api/)
// ВАЖНО: работает СТРОГО НА ЧТЕНИЕ (только GET-запросы) и НИКОГДА не принимает/не хранит приватные ключи КЭП.
// Авторизация по официальной документации ДПС: в заголовке Authorization передаётся подпись (.p7s в Base64) только 8/10-значного кода ЄДРПОУ/ІПН.

const ALLOWED_ORIGINS = ["https://lyolyaola.github.io"];
const DPS_BASE = "https://cabinet.tax.gov.ua/ws/public_api";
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

  // BUH-AUDIT-001: право «меняет» действует только на организации этого человека. Нет ответа базы — нет доступа.
  let companies: string[] = [];
  if (canManage) {
    const canRes = await fetch(`${supabaseUrl}/rest/v1/rpc/dps_ecabinet_can`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: "{}"
    });
    const list = canRes.ok ? await canRes.json().catch(() => null) : null;
    companies = Array.isArray(list) ? list.map(String) : [];
  }

  return {
    ok: true,
    userId: String(user.id),
    userName: String(acc?.full_name || user.email || "Владелец"),
    canManage: canManage && companies.length > 0,
    companies
  };
}

async function srvRpc(name: string, payload: Record<string, unknown>) {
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
  if (!res.ok) throw new Error(typeof json === "object" && json && "message" in json ? String((json as Record<string, unknown>).message) : `rpc_${name}_${res.status}`);
  return json;
}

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
  // Reject JKS private keystore magic (0xFE 0xED 0xFE 0xED)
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
  // CMS / PKCS#7 SignedData MUST start with ASN.1 SEQUENCE tag 0x30 (Base64 starts with 'M')
  if (headBytes[0] !== 0x30) {
    return {
      ok: false,
      code: "not_cms_p7s",
      error: "Это не подпись .p7s (возможно, выбран сам файл ключа Key-6.dat). Приватный ключ загружать НЕ нужно — подпишите файл с кодом компании на czo.gov.ua/sign и загрузите получившийся .p7s."
    };
  }
  return { ok: true, b64: cleaned };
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
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${DPS_BASE}${path}`, {
      method: "GET",
      headers: {
        Authorization: sigB64,
        Accept: "application/json",
        "Content-Type": "application/json"
      },
      signal: ctrl.signal
    });
    const raw = await res.text();
    let data: unknown = null;
    try { data = JSON.parse(raw); } catch { data = null; }
    if (!res.ok) return { ok: false, status: res.status, data, raw };
    // Some DPS errors arrive as HTTP 200 with { error: ... }
    if (data && typeof data === "object" && !Array.isArray(data) && ("error" in data || "error_description" in data)) {
      return { ok: false, status: 400, data, raw };
    }
    return { ok: true, status: res.status, data };
  } catch (e) {
    return { ok: false, status: 0, raw: String(e) };
  } finally {
    clearTimeout(timer);
  }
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

  // 1. Primary probe: Budget accounts ("Стан розрахунків з бюджетом")
  const splatp = await dpsGet(`/ta/splatp?year=${year}`, sigB64);
  if (!splatp.ok) {
    return {
      ok: false,
      status: splatp.status,
      error: diagnoseDpsError(splatp.status, splatp.raw || "")
    };
  }
  const budget = Array.isArray(splatp.data) ? splatp.data : [];

  // 2. Fetch remaining 4 read-only endpoints in parallel (best-effort so one slow endpoint never fails the whole sync)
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
    return reply(req, { error: "Подключать и обновлять ЕК ДПС может только владелец или главный бухгалтер." }, 403);
  }

  const mine = new Set(auth.companies || []);
  const askedCompany = String(body.company_id || "").trim();
  if (askedCompany && !mine.has(askedCompany)) {
    return reply(req, { error: "Нет доступа к этой организации." }, 403);
  }

  // --- CONNECT: validate .p7s read-only signature live against DPS, save if accepted, and pull data ---
  if (mode === "connect") {
    const companyId = String(body.company_id || "").trim();
    const sigInput = String(body.sig_b64 || "");
    if (!companyId) return reply(req, { error: "Не выбрана организация" }, 400);

    const check = validateReadOnlySig(sigInput);
    if (!check.ok) return reply(req, { ok: false, code: check.code, error: check.error }, 400);

    // Test LIVE against DPS read-only endpoint before storing!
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

  // --- SYNC: pull fresh read-only data for one company or all connected companies ---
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

  // --- DISCONNECT: remove stored read-only .p7s token ---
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

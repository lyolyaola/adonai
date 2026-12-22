// А-Банк Open API — только просмотр: список счетов (EXAPI0002) и выписка (EXAPI0003).
// Получение токена (EXAPI0001) — только владелец, только две утверждённые ТОВ. Платежных методов здесь нет.
// Адрес банка зашит в код и не подменяется ни переменной, ни базой (для тестовой копии собирается отдельный вариант файла).
// Ключ, System ID и токены не пишутся в журналы; сайту новый токен отдаётся один раз — владельцу, для письма в банк.
const OWNER_ID = "202798ff-cf9a-4ca4-892a-9980a44dc9dd";
const BANK = "https://open-api.a-bank.com.ua";
const ALLOWED_PATHS = new Set(["/legal-entity/link/get", "/legal-entity/accounts-list", "/legal-entity/payments-list"]);
const CALLBACK_URL = "https://lyolyaola.github.io/adonai/"; // банк: «вкажіть будь-який урл, він умовний»
const ORIGINS = ["https://lyolyaola.github.io"];
const MAX_DAYS_PER_ACCOUNT = 7;       // за один запуск по одному счёту не больше 7 дней, чтобы не голодали другие
const TRUNCATE_SIZES = new Set([50, 100, 200, 250, 500, 1000, 2000, 5000]); // «круглый» размер ответа — возможно обрезано

// Коды, которые можно показывать и хранить. Всё прочее — bank_other (текст и статус банка не храним).
const KNOWN = new Set(["network", "internal", "time_limit", "path_not_allowed", "bad_token_from_bank", "no_payments_list",
  "no_accounts_list", "no_own_accounts", "foreign_accounts", "incomplete_rows", "maybe_truncated", "new_token_not_active",
  "busy", "disabled", "bank_other", "system_error", "token_not_active", "no_accounts", "new_token_check_failed"]);
export const safeCode = (s: unknown) => typeof s === "string" && (KNOWN.has(s) || /^http_[0-9]{3}(_not_json)?$/.test(s)) ? s : "bank_other";

function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.includes(o) ? o : ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin",
  };
}
const reply = (req: Request, status: number, data: unknown) => new Response(JSON.stringify(data), {
  status, headers: { ...cors(req), "content-type": "application/json", "cache-control": "no-store", "pragma": "no-cache", "x-content-type-options": "nosniff" },
});

// ---------- подпись SHA1withRSA, HEX ----------
function derLen(n: number): number[] {
  if (n < 0x80) return [n];
  const b: number[] = []; while (n > 0) { b.unshift(n & 0xff); n >>= 8; }
  return [0x80 | b.length, ...b];
}
function der(tag: number, body: Uint8Array): Uint8Array { return Uint8Array.from([tag, ...derLen(body.length), ...body]); }
function pemToPkcs8(pem: string): Uint8Array {
  const pkcs1 = /-----BEGIN RSA PRIVATE KEY-----/.test(pem);
  const b64 = pem.replace(/-----(BEGIN|END)[^-]+-----/g, "").replace(/\s+/g, "");
  const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  if (!pkcs1) return raw;
  // PKCS#1 → PKCS#8: SEQUENCE { INTEGER 0, SEQUENCE { rsaEncryption, NULL }, OCTET STRING { pkcs1 } }
  const ver = Uint8Array.from([0x02, 0x01, 0x00]);
  const alg = Uint8Array.from([0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]);
  return der(0x30, Uint8Array.from([...ver, ...alg, ...der(0x04, raw)]));
}
const ALG = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-1" };
export async function importKey(pem: string): Promise<CryptoKey> {
  return await crypto.subtle.importKey("pkcs8", pemToPkcs8(pem), ALG, false, ["sign"]);
}
export async function signHex(key: CryptoKey, body: string): Promise<string> {
  const sig = new Uint8Array(await crypto.subtle.sign(ALG.name, key, new TextEncoder().encode(body)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- вызов банка ----------
class BankError extends Error { code: string; constructor(c: string) { super(c); this.code = c; } }
export class OffError extends Error { constructor() { super("abank_off"); } }
let lastCall = 0;
export async function bankCall(base: string, systemId: string, key: CryptoKey, path: string, payload: Record<string, unknown>) {
  if (!ALLOWED_PATHS.has(path)) throw new BankError("path_not_allowed");
  const wait = 1100 - (Date.now() - lastCall); if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
  const body = JSON.stringify({ request_ref: crypto.randomUUID(), ...payload });
  let res: Response;
  try {
    res = await fetch(base + path, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
      headers: { "content-type": "application/json", "accept": "application/json", "system": systemId, "signature": await signHex(key, body) },
      body,
    });
  } catch { throw new BankError("network"); }
  let data: any = null;
  try { data = await res.json(); } catch { throw new BankError(`http_${res.status}_not_json`); }
  if (data?.result !== "ok") throw new BankError(data?.error?.status ? safeCode(String(data.error.status).toLowerCase()) : `http_${res.status}`);
  return data;
}

// ---------- база ----------
type Rpc = (fn: string, args: Record<string, unknown>, userAuth?: string) => Promise<any>;
const rpc: Rpc = async (fn, args, userAuth) => {
  const url = Deno.env.get("SUPABASE_URL")!, sk = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const r = await fetch(new URL(`/rest/v1/rpc/${fn}`, url), {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
    headers: { "content-type": "application/json", apikey: userAuth ? anon : sk, authorization: userAuth ?? `Bearer ${sk}` }, body: JSON.stringify(args),
  });
  if (!r.ok) {
    let m = ""; try { m = String((await r.json())?.message ?? ""); } catch { /* */ }
    if (m === "abank_off") throw new OffError();   // общий выключатель: дальше ничего не пишем
    throw new Error(`db_${fn}_${r.status}`);
  }
  const t = await r.text(); return t ? JSON.parse(t) : null;
};

// ---------- даты по Киеву ----------
export function kyivToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
export function addDays(d: string, n: number): string {
  const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10);
}

// ---------- загрузка ----------
// Итог честный: complete=true только если все счета и все дни окна загружены без карантина и обрыва.
// Итог честный: complete=true только если на этапе 2 окно пилота загружено полностью (все дни, без карантина и обрыва).
// state по организации: token_ok / no_accounts / no_own_accounts / foreign_accounts (этап 1 — только проверка токена),
// no_pilot / pilot_done / loading (этап 2). Если базу выключили посреди запуска — остановка без записи (disabled).
export async function sync(deps: { rpc: Rpc; base: string }, maxMs = 110000, onlyTax?: string) {
  const t0 = Date.now(), holder = crypto.randomUUID();
  try {
    if (!await deps.rpc("abank_lease_take", { p_holder: holder, p_seconds: Math.ceil(maxMs / 1000) + 30 })) return { ok: false, error: "busy" };
  } catch (e) { if (e instanceof OffError) return { ok: false, error: "disabled" }; throw e; }
  try {
    const job = await deps.rpc("abank_job", { p_tax_id: onlyTax ?? null });
    if (!job?.system_id || !job?.key) return { ok: false, error: "not_configured" };
    const stage = Number(job.stage ?? 0);
    if (stage < 1 || !job.tokens?.length) return { ok: false, error: "disabled" };
    const key = await importKey(job.key);
    const out: any[] = [];
    let complete = stage >= 2;
    for (const t of job.tokens as { tax_id: string; token: string; new_token?: string; new_token_ver?: string }[]) {
      const rep: any = { tax_id: t.tax_id, state: "", accounts: 0, days: 0, received: 0, saved: 0, rejected: 0, complete: stage >= 2, errors: [] as string[] };
      out.push(rep);
      let token = t.token;
      // замена: новый токен включается, только если банк с ним отдал свои счета этой организации и версия та же
      if (t.new_token) {
        try {
          const d = await bankCall(deps.base, job.system_id, key, "/legal-entity/accounts-list", { token: t.new_token });
          const list = Array.isArray(d.companies) ? d.companies.flatMap((c: any) => Array.isArray(c?.accounts) ? c.accounts : []) : null;
          const p = await deps.rpc("abank_promote_token", { p_tax_id: t.tax_id, p_ver: t.new_token_ver ?? null, p_accounts: list });
          if (p?.ok) token = t.new_token; else rep.errors.push("new_token_check_failed");
        } catch (e) {
          if (e instanceof OffError) throw e;
          const c = e instanceof BankError ? e.code : "internal";
          rep.errors.push("new_token_not_active");
          await deps.rpc("abank_log_error", { p_tax_id: t.tax_id, p_connection: null, p_kind: "promote", p_code: c === "token_not_active" ? "new_token_not_active" : c }).catch(() => {});
        }
      }
      let accs: any[] = [];
      try {
        const d = await bankCall(deps.base, job.system_id, key, "/legal-entity/accounts-list", { token });
        if (!Array.isArray(d.companies)) throw new BankError("no_accounts_list");
        const list = d.companies.flatMap((c: any) => Array.isArray(c?.accounts) ? c.accounts : []);
        rep.accounts = list.length;
        if (stage === 1) {
          const st = String(await deps.rpc("abank_token_check", { p_tax_id: t.tax_id, p_accounts: list }));
          rep.state = st === "ok" ? "token_ok" : (st === "no_own_accounts" && list.length === 0 ? "no_accounts" : st);
          rep.complete = false;
          continue;   // этап 1: счета, остатки и операции не пишутся
        }
        const r = await deps.rpc("abank_save_accounts", { p_tax_id: t.tax_id, p_accounts: list });
        rep.state = String(r?.state ?? "");
        accs = Array.isArray(r?.accounts) ? r.accounts : [];
        if (rep.state !== "loading" && rep.state !== "pilot_done") { rep.complete = false; complete = false; }
      } catch (e) {
        if (e instanceof OffError) throw e;
        const c = e instanceof BankError ? e.code : "internal";
        rep.errors.push(c); rep.complete = false; complete = false;
        await deps.rpc("abank_log_error", { p_tax_id: t.tax_id, p_connection: null, p_kind: "accounts", p_code: c }).catch(() => {});
        continue;
      }
      for (const a of accs) {
        let day = a.from as string, n = 0;
        while (day <= a.to) {
          if (Date.now() - t0 > maxMs || n >= MAX_DAYS_PER_ACCOUNT) { rep.errors.push("time_limit"); rep.complete = false; complete = false; break; }
          try {
            const d = await bankCall(deps.base, job.system_id, key, "/legal-entity/payments-list",
              { token, iban: a.iban, date_from: `${day} 00:00:00`, date_to: `${addDays(day, 1)} 00:00:00` });
            if (!Array.isArray(d.payments)) throw new BankError("no_payments_list");
            const s = await deps.rpc("abank_save_payments", { p_connection: a.connection_id, p_from: day, p_to: day, p_items: d.payments,
              p_truncated: TRUNCATE_SIZES.has(d.payments.length) });
            rep.days++; rep.received += s.received; rep.saved += s.saved; rep.rejected += s.rejected;
            if (!s.complete) { rep.complete = false; complete = false; const c = s.rejected ? "incomplete_rows" : "maybe_truncated"; if (!rep.errors.includes(c)) rep.errors.push(c); }
          } catch (e) {
            if (e instanceof OffError) throw e;
            const c = e instanceof BankError ? e.code : "internal";
            rep.errors.push(c); rep.complete = false; complete = false;
            await deps.rpc("abank_log_error", { p_tax_id: t.tax_id, p_connection: a.connection_id, p_kind: "payments", p_code: c, p_from: day, p_to: day }).catch(() => {});
            break; // этот день остаётся незагруженным, следующий запуск начнёт с него
          }
          day = addDays(day, 1); n++;
        }
      }
    }
    return { ok: true, stage, complete, companies: out };
  } catch (e) {
    if (e instanceof OffError) return { ok: false, error: "disabled" };
    throw e;
  } finally {
    await deps.rpc("abank_lease_free", { p_holder: holder }).catch(() => {});
  }
}

export async function link(deps: { rpc: Rpc; base: string }, taxId: string) {
  if (!/^[0-9]{8,10}$/.test(taxId)) return { ok: false, error: "bad_tax_id" };
  const cfg = await deps.rpc("abank_link_config", { p_tax_id: taxId });
  if (!cfg?.company) return { ok: false, error: "not_allowed" };
  if (cfg.disabled) return { ok: false, error: "disabled" };
  if (!cfg.system_id || !cfg.key || !/^\+380[0-9]{9}$/.test(cfg.phone ?? "")) return { ok: false, error: "not_configured" };
  const key = await importKey(cfg.key);
  let d: any;
  try {
    d = await bankCall(deps.base, cfg.system_id, key, "/legal-entity/link/get", { phone: cfg.phone, client_id: taxId, callback_url: CALLBACK_URL });
  } catch (e) {
    const c = e instanceof BankError ? e.code : "internal";
    await deps.rpc("abank_log_error", { p_tax_id: taxId, p_connection: null, p_kind: "link", p_code: c }).catch(() => {});
    return { ok: false, error: c };
  }
  const token = String(d.token ?? ""), deeplink = String(d.link ?? "");
  if (!/^[A-Za-z0-9._~+/=-]{8,4096}$/.test(token)) return { ok: false, error: "bad_token_from_bank" };
  const linkOk = (() => { try { const u = new URL(deeplink); return u.protocol === "https:" && (u.hostname === "a-bank.com.ua" || u.hostname.endsWith(".a-bank.com.ua")); } catch { return false; } })();
  let st: any;
  try { st = await deps.rpc("abank_store_token", { p_tax_id: taxId, p_token: token }); }
  catch (e) { if (e instanceof OffError) return { ok: false, error: "disabled" }; throw e; }  // выключили, пока ждали банк: токен не сохраняем и не показываем
  return { ok: true, company: cfg.company, link: linkOk ? deeplink : null, token, stored: st?.stored };
}

// владелец: тот самый пользователь И сейчас владелец по базе (роль могли снять)
export async function isOwner(deps: { rpc: Rpc }, auth: string): Promise<boolean> {
  if (!/^Bearer [A-Za-z0-9._-]{40,8192}$/.test(auth)) return false;
  const url = Deno.env.get("SUPABASE_URL"), anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !anon) return false;
  try {
    const r = await fetch(new URL("/auth/v1/user", url), { headers: { authorization: auth, apikey: anon }, redirect: "error", signal: AbortSignal.timeout(5000) });
    if (!r.ok) return false;
    const u = await r.json();
    if (!(u?.id === OWNER_ID && u?.role === "authenticated" && u?.is_anonymous !== true)) return false;
    return (await deps.rpc("abank_owner_ok", {}, auth)) === true;
  } catch { return false; }
}

export async function handle(req: Request, deps: { rpc: Rpc; base: string }) {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return reply(req, 405, { ok: false });
  let body: any = {};
  try { body = await req.json(); } catch { return reply(req, 400, { ok: false }); }
  const cron = req.headers.get("x-abank-cron") ?? "";
  try {
    if (body.action === "sync") {
      const owner = await isOwner(deps, req.headers.get("authorization") ?? "");
      if (!owner && !(cron && await deps.rpc("abank_cron_ok", { p_secret: cron }))) return reply(req, 403, { ok: false });
      return reply(req, 200, await sync(deps, 110000, owner && typeof body.tax_id === "string" ? body.tax_id : undefined));
    }
    if (body.action === "link") {
      if (!await isOwner(deps, req.headers.get("authorization") ?? "")) return reply(req, 403, { ok: false });
      return reply(req, 200, await link(deps, String(body.tax_id ?? "")));
    }
    return reply(req, 400, { ok: false, error: "bad_action" });
  } catch { return reply(req, 500, { ok: false, error: "internal" }); }
}

if (typeof Deno.serve === "function") Deno.serve((req) => handle(req, { rpc, base: BANK }));

// А-Банк Open API — только просмотр: список счетов (EXAPI0002) и выписка (EXAPI0003).
// Получение токена (EXAPI0001) — только по кнопке владельца. Платежных методов здесь нет.
// Ключ, System ID и токены не пишутся в журналы и не отдаются сайту (кроме нового токена владельцу для письма в банк).
const OWNER_ID = "202798ff-cf9a-4ca4-892a-9980a44dc9dd";
const BANK_DEFAULT = "https://open-api.a-bank.com.ua";
const ALLOWED_PATHS = new Set(["/legal-entity/link/get", "/legal-entity/accounts-list", "/legal-entity/payments-list"]);
const CALLBACK_URL = "https://lyolyaola.github.io/adonai/"; // банк: «вкажіть будь-який урл, він умовний»

const reply = (status: number, data: unknown) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" },
});

// Адрес банка. Подменить можно только на мок-функцию тестовой копии (*.supabase.co/functions/v1/abank-mock).
export function bankBase(env: string | undefined): string {
  if (!env) return BANK_DEFAULT;
  const u = new URL(env);
  if (u.protocol === "https:" && /^[a-z0-9]{20}\.supabase\.co$/.test(u.hostname) && u.pathname === "/functions/v1/abank-mock") return u.toString();
  if (u.protocol === "http:" && u.hostname === "127.0.0.1" && Deno.env.get("ABANK_LOCAL_TEST") === "1") return u.toString().replace(/\/$/, "");
  throw new Error("bad_bank_base");
}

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
  const oct = der(0x04, raw);
  return der(0x30, Uint8Array.from([...ver, ...alg, ...oct]));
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
const code = (s: unknown) => (typeof s === "string" && /^[a-z0-9_]{1,40}$/i.test(s) ? s.toLowerCase() : "other");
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
  if (data?.result !== "ok") throw new BankError(data?.error?.status ? code(data.error.status) : `http_${res.status}`);
  return data;
}

// ---------- база (PostgREST, ключ service_role) ----------
async function rpc(fn: string, args: Record<string, unknown>) {
  const url = Deno.env.get("SUPABASE_URL")!, sk = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const r = await fetch(new URL(`/rest/v1/rpc/${fn}`, url), {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
    headers: { "content-type": "application/json", apikey: sk, authorization: `Bearer ${sk}` }, body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`db_${fn}_${r.status}`);
  const t = await r.text(); return t ? JSON.parse(t) : null;
}

// ---------- даты по Киеву ----------
export function kyivToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
export function addDays(d: string, n: number): string {
  const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10);
}
// куски по 10 дней: [from, to] включительно; банку отдаём to+1 00:00:00
export function chunks(from: string, to: string, size = 10): [string, string][] {
  const out: [string, string][] = [];
  for (let a = from; a <= to; a = addDays(a, size)) { const b = addDays(a, size - 1); out.push([a, b < to ? b : to]); }
  return out;
}

// ---------- загрузка ----------
export async function sync(deps: { rpc: typeof rpc; base?: string }, maxMs = 120000, onlyTax?: string) {
  const t0 = Date.now();
  const job = await deps.rpc("abank_job", { p_tax_id: onlyTax ?? null });
  if (!job?.system_id || !job?.key) return { ok: false, error: "not_configured" };
  const base = deps.base ?? bankBase(job.mock_base ?? undefined);
  const key = await importKey(job.key);
  const today = kyivToday();
  const out: any[] = [];
  for (const t of job.tokens as { tax_id: string; token: string }[]) {
    const rep: any = { tax_id: t.tax_id, accounts: 0, received: 0, saved: 0, errors: [] as string[] };
    out.push(rep);
    let accs: any[];
    try {
      const d = await bankCall(base, job.system_id, key, "/legal-entity/accounts-list", { token: t.token });
      const list = (d.companies ?? []).flatMap((c: any) => c.accounts ?? []);
      accs = await deps.rpc("abank_save_accounts", { p_tax_id: t.tax_id, p_accounts: list });
      rep.accounts = accs.length;
    } catch (e) {
      const c = e instanceof BankError ? e.code : "internal";
      rep.errors.push(c);
      await deps.rpc("abank_log_error", { p_tax_id: t.tax_id, p_connection: null, p_kind: "accounts", p_code: c }).catch(() => {});
      continue;
    }
    for (const a of accs) {
      for (const [f, to] of chunks(a.from, today)) {
        if (Date.now() - t0 > maxMs) { rep.errors.push("time_limit"); return { ok: true, partial: true, companies: out }; }
        try {
          const d = await bankCall(base, job.system_id, key, "/legal-entity/payments-list",
            { token: t.token, iban: a.iban, date_from: `${f} 00:00:00`, date_to: `${addDays(to, 1)} 00:00:00` });
          if (!Array.isArray(d.payments)) throw new BankError("no_payments_list");
          const s = await deps.rpc("abank_save_payments", { p_connection: a.connection_id, p_from: f, p_to: to, p_items: d.payments });
          rep.received += s.received; rep.saved += s.saved;
        } catch (e) {
          const c = e instanceof BankError ? e.code : "internal";
          rep.errors.push(c);
          await deps.rpc("abank_log_error", { p_tax_id: t.tax_id, p_connection: a.connection_id, p_kind: "payments", p_code: c, p_from: f, p_to: to }).catch(() => {});
          break; // следующий раз продолжим с этого куска
        }
      }
    }
  }
  return { ok: true, companies: out };
}

// токен (EXAPI0001): только владелец, только для организации из bank_companies
export async function link(deps: { rpc: typeof rpc; base?: string }, taxId: string) {
  if (!/^[0-9]{8,10}$/.test(taxId)) return { ok: false, error: "bad_tax_id" };
  const cfg = await deps.rpc("abank_link_config", { p_tax_id: taxId });
  if (!cfg?.company) return { ok: false, error: "no_company" };
  if (!cfg.system_id || !cfg.key || !/^\+380[0-9]{9}$/.test(cfg.phone ?? "")) return { ok: false, error: "not_configured" };
  const base = deps.base ?? bankBase(cfg.mock_base ?? undefined);
  const key = await importKey(cfg.key);
  let d: any;
  try {
    d = await bankCall(base, cfg.system_id, key, "/legal-entity/link/get",
      { phone: cfg.phone, client_id: taxId, callback_url: CALLBACK_URL });
  } catch (e) {
    const c = e instanceof BankError ? e.code : "internal";
    await deps.rpc("abank_log_error", { p_tax_id: taxId, p_connection: null, p_kind: "link", p_code: c }).catch(() => {});
    return { ok: false, error: c };
  }
  const token = String(d.token ?? ""), deeplink = String(d.link ?? "");
  if (!/^[A-Za-z0-9._~+/=-]{8,4096}$/.test(token)) return { ok: false, error: "bad_token_from_bank" };
  const linkOk = (() => { try { const u = new URL(deeplink); return u.protocol === "https:" && (u.hostname === "a-bank.com.ua" || u.hostname.endsWith(".a-bank.com.ua")); } catch { return false; } })();
  await deps.rpc("abank_store_token", { p_tax_id: taxId, p_token: token });
  return { ok: true, company: cfg.company, link: linkOk ? deeplink : null, token, replaced: !!cfg.has_token };
}

async function isOwner(auth: string): Promise<boolean> {
  if (!/^Bearer [A-Za-z0-9._-]{40,8192}$/.test(auth)) return false;
  const url = Deno.env.get("SUPABASE_URL"), anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !anon) return false;
  try {
    const r = await fetch(new URL("/auth/v1/user", url), { headers: { authorization: auth, apikey: anon }, redirect: "error", signal: AbortSignal.timeout(5000) });
    if (!r.ok) return false;
    const u = await r.json();
    return u?.id === OWNER_ID && u?.role === "authenticated" && u?.is_anonymous !== true;
  } catch { return false; }
}

if (typeof Deno.serve === "function") Deno.serve(async (req) => {
  if (req.method !== "POST") return reply(405, { ok: false });
  let body: any = {};
  try { body = await req.json(); } catch { return reply(400, { ok: false }); }
  let base: string | undefined;
  try { base = Deno.env.get("ABANK_BASE") ? bankBase(Deno.env.get("ABANK_BASE")) : undefined; } catch { return reply(503, { ok: false, error: "bad_bank_base" }); }
  const deps = { rpc, base };
  const cron = req.headers.get("x-abank-cron") ?? "";
  const owner = await isOwner(req.headers.get("authorization") ?? "");
  try {
    if (body.action === "sync") {
      if (!owner && !(cron && await rpc("abank_cron_ok", { p_secret: cron }))) return reply(403, { ok: false });
      return reply(200, await sync(deps, 120000, owner && typeof body.tax_id === "string" ? body.tax_id : undefined));
    }
    if (body.action === "link") {
      if (!owner) return reply(403, { ok: false });
      return reply(200, await link(deps, String(body.tax_id ?? "")));
    }
    return reply(400, { ok: false, error: "bad_action" });
  } catch { return reply(500, { ok: false, error: "internal" }); }
});

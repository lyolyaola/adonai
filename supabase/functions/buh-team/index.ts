// Адонай — приглашение ответственных бухгалтеров на сайт и отправка утренней сводки аудита
import tls from "node:tls";
import { Buffer } from "node:buffer";

const ALLOWED_ORIGINS = ["https://lyolyaola.github.io"];
const REDIRECT_URL = "https://lyolyaola.github.io/adonai/";
class Lost extends Error {}   // текст письма отдан, ответа почты нет: могло уйти
const WHY: Record<string, string> = {
  off: "Утренняя рассылка выключена, письмо не отправлено.", not_active: "Письмо не отправлено: у бухгалтера ещё нет входа на сайт.", email_unconfirmed: "Письмо не отправлено: почта бухгалтера не подтверждена.",
  email_mismatch: "Письмо не отправлено: почта назначения не совпадает с почтой входа.", fired: "Письмо не отправлено: сотрудник уволен.", unsubscribed: "Письмо не отправлено: рассылка этому бухгалтеру отключена.",
  bounced: "Письмо не отправлено: письма на этот адрес возвращаются.", not_in_pilot: "Письмо не отправлено: бухгалтера ещё не добавили в рассылку.", no_rights: "Письмо не отправлено: у бухгалтера нет доступа к этому разделу.",
  empty: "Открытых вопросов для этого бухгалтера нет, письмо не нужно.", already: "Сегодня письмо уже отправляли, второе не ушло.", address_changed: "Почта бухгалтера изменилась, письмо уйдёт завтра.",
  login: "Почта не приняла пароль приложения, письмо не ушло.", unknown: "Почта не ответила, ушло ли письмо, неизвестно. Второй раз сегодня не отправим.", perm: "Почта отклонила адрес, письмо не ушло.",
  temp: "Почта сейчас не отвечает, письмо пока не ушло.", error: "Письмо не отправлено: сбой при подготовке."
};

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

async function verifyOwnerOrAdmin(req: Request) {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || req.headers.get("apikey") || "";
  const authHeader = req.headers.get("authorization") || "";
  const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!supabaseUrl || !anonKey || !jwt) return { ok: false, status: 401, error: "auth" };

  // Also allow internal service_role call (e.g. initial owner-requested invite)
  const srvKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (srvKey && jwt === srvKey) return { ok: true, userName: "Владелец" };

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
  const isOwner = Boolean(acc && acc.role === "owner");
  const isAdmin = Boolean(acc && acc.admin);
  const isDir = Boolean(acc && acc.director);
  if (isDir || (!isOwner && !isAdmin)) return { ok: false, status: 403, error: "Только владелец или администратор может приглашать бухгалтеров и запускать рассылку." };

  return { ok: true, userId: String(user.id), userName: String(acc?.full_name || user.email || "Владелец") };
}

async function srvRpc(name: string, payload: Record<string, unknown> = {}) {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const srvKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const res = await fetch(`${supabaseUrl}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: srvKey, Authorization: `Bearer ${srvKey}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(payload)
  });
  const txt = await res.text();
  let json: unknown = null;
  try { json = JSON.parse(txt); } catch { json = txt; }
  if (!res.ok) throw new Error(typeof json === "object" && json && "message" in json ? String((json as Record<string, unknown>).message) : `rpc_${name}_${res.status}`);
  return json;
}

async function sendSmtpGmail(opts: { user: string; pass: string; to: string; key: string; subject: string; text: string }) {
  const host = Deno.env.get("DIGEST_SMTP_HOST") || "smtp.gmail.com";
  const port = Number(Deno.env.get("DIGEST_SMTP_PORT") || 465);
  const pass = opts.pass.replace(/\s+/g, "");
  const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
  const lines = (s: string) => b64(s).replace(/.{76}(?=.)/g, "$&\r\n");
  const word = (s: string) => `=?UTF-8?B?${b64(s.replace(/[\r\n]+/g, " "))}?=`;
  const escHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] || c));
  const html = `<!doctype html><html><head><meta charset="utf-8"></head><body style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#17202e"><div style="max-width:640px;white-space:pre-line">${escHtml(opts.text).replace(/(https:\/\/[^\s<]+)/g, '<a href="$1" style="color:#4f46e5;font-weight:700">$1</a>')}</div></body></html>`;
  const key = opts.key;   // номер строки очереди: одно письмо — один номер
  const br = `=_${key}`;
  const part = (ct: string, body: string) => `--${br}\r\nContent-Type: text/${ct}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${lines(body)}\r\n`;
  const raw = `From: ${word("Адонай · Аудит")} <${opts.user}>\r\nTo: <${opts.to}>\r\nSubject: ${word(opts.subject)}\r\nDate: ${new Date().toUTCString().replace("GMT", "+0000")}\r\nMessage-ID: <${key}@lyolyaola.github.io>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary="${br}"\r\n\r\n${part("plain", opts.text)}${part("html", html)}--${br}--\r\n`;

  let buf = "";
  let wait: { ok: (n: number) => void; no: (e: Error) => void; t: ReturnType<typeof setTimeout> } | null = null;
  const s = tls.connect({ host, port, servername: host });
  s.setEncoding("utf8");
  const answer = () => new Promise<number>((ok, no) => {
    const t = setTimeout(() => { s.destroy(); no(new Error("timeout")); }, 15000);
    wait = { ok, no, t };
  });
  s.on("data", (d: string) => {
    buf += d;
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const l = buf.slice(0, i).replace(/\r$/, "");
      buf = buf.slice(i + 1);
      if (/^\d{3}( |$)/.test(l) && wait) {
        const w = wait; wait = null; clearTimeout(w.t); w.ok(Number(l.slice(0, 3)));
      }
    }
  });
  s.on("error", (e: Error) => { if (wait) { const w = wait; wait = null; clearTimeout(w.t); w.no(e); } });
  const say = (cmd: string) => { const p = answer(); s.write(cmd + "\r\n"); return p; };

  try {
    if (await answer() !== 220) throw new Error("smtp_greeting");
    if (await say("EHLO adonai") !== 250) throw new Error("smtp_ehlo");
    if (await say("AUTH PLAIN " + b64(`\0${opts.user}\0${pass}`)) !== 235) throw new Error("smtp_auth_failed");
    if (await say(`MAIL FROM:<${opts.user}>`) !== 250) throw new Error("smtp_mail_from");
    const rcpt = await say(`RCPT TO:<${opts.to}>`);
    if (rcpt !== 250 && rcpt !== 251) throw new Error("smtp_rcpt");
    if (await say("DATA") !== 354) throw new Error("smtp_data");
    let done: number;
    try { done = await say(raw + "."); } catch { throw new Lost("no_answer"); }
    if (done !== 250) throw new Error("smtp_send");
    s.end("QUIT\r\n");
  } finally {
    try { s.destroy(); } catch { /* ignore */ }
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (req.method !== "POST") return reply(req, { error: "method" }, 405);

  const auth = await verifyOwnerOrAdmin(req);
  if (!auth.ok) return reply(req, { error: auth.error || "auth" }, auth.status || 401);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply(req, { error: "bad_body" }, 400); }
  const mode = String(body.mode || "");

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const srvKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

  // --- 1. INVITE ACCOUNTANT TO SITE (uses already-configured Supabase Auth Gmail SMTP!) ---
  if (mode === "invite_accountant") {
    const email = String(body.email || "").trim().toLowerCase();
    const fullName = String(body.full_name || "").trim() || email.split("@")[0];
    const scopeLabel = String(body.scope_label || "").trim();
    const personId = body.person_id ? Number(body.person_id) : null;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return reply(req, { ok: false, error: "Некорректный адрес электронной почты." }, 200);
    }

    const adminHeaders = {
      apikey: srvKey,
      Authorization: `Bearer ${srvKey}`,
      "Content-Type": "application/json",
      Accept: "application/json"
    };

    const invRes = await fetch(`${supabaseUrl}/auth/v1/invite?redirect_to=${encodeURIComponent(REDIRECT_URL)}`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ email, data: { full_name: fullName } })
    });
    const invText = await invRes.text();
    let invJson: Record<string, unknown> = {};
    try { invJson = JSON.parse(invText); } catch { /* ignore */ }

    let userId = String(invJson.id || (invJson.user as Record<string, unknown> | undefined)?.id || "");
    let method = "invited";

    if (!invRes.ok) {
      // Maybe already exists in auth.users -> find user & send login/recovery link
      const listRes = await fetch(`${supabaseUrl}/auth/v1/admin/users?page=1&per_page=100`, { headers: adminHeaders });
      const listJson = await listRes.json().catch(() => ({ users: [] }));
      const usersArr = Array.isArray(listJson?.users) ? listJson.users : [];
      const found = usersArr.find((u: Record<string, unknown>) => String(u.email || "").toLowerCase() === email);
      if (found && found.id) {
        userId = String(found.id);
        method = "resent_login_link";
        await fetch(`${supabaseUrl}/auth/v1/recover?redirect_to=${encodeURIComponent(REDIRECT_URL)}`, {
          method: "POST",
          headers: adminHeaders,
          body: JSON.stringify({ email })
        });
      } else {
        return reply(req, { ok: false, error: `Не удалось отправить приглашение (${invRes.status}): ${String(invJson.msg || invJson.message || invText).slice(0, 180)}` }, 200);
      }
    }

    if (userId) {
      await srvRpc("buh_srv_accountant_activate", {
        p: { user_id: userId, email, full_name: fullName, scope_label: scopeLabel, person_id: personId }
      });
    }

    return reply(req, { ok: true, email, full_name: fullName, user_id: userId, method }, 200);
  }

  // --- 2. SEND MORNING AUDIT DIGEST NOW ---
  if (mode === "send_digest_now") {
    const email = String(body.email || "").trim().toLowerCase();
    const smtpPass = Deno.env.get("DIGEST_SMTP_PASS") || "";
    if (!smtpPass) {
      return reply(req, {
        ok: false,
        need_smtp_pass: true,
        error: "Чтобы отправлять утренние сводки с почты adonaytov@gmail.com, нужно один раз сохранить пароль приложения Gmail (DIGEST_SMTP_PASS). Приглашения на сайт уже работают!"
      }, 200);
    }

    let targets: string[] = [];
    if (email) {
      targets = [email];
    } else {
      const dbTargets = await srvRpc("buh_srv_digest_targets", {});
      if (Array.isArray(dbTargets)) {
        targets = dbTargets.map((x) => String(x || "").trim().toLowerCase()).filter(Boolean);
      }
    }
    // Письмо выдаёт база: та же очередь, что у утренней рассылки. Вход, права и адрес проверяются там же, второго письма за день не будет
    const sent: string[] = [];
    let why = "";
    for (const to of targets) {
      const b = (await srvRpc("buh_srv_digest_claim", { p_email: to })) as { id?: number; key?: string; to?: string; skip?: string; mail?: { subject: string; text: string } } | null;
      if (!b || !b.id || !b.to || !b.mail) { why = (b && b.skip) || "error"; continue; }
      let how = "sent", code: string | null = null;
      try {
        await sendSmtpGmail({ user: "adonaytov@gmail.com", pass: smtpPass, to: b.to, key: String(b.key), subject: String(b.mail.subject), text: String(b.mail.text) });
      } catch (e) {
        code = e instanceof Error ? e.message.replace(/[^a-z_]/g, "").slice(0, 40) : "error";
        // письмо отдано, ответа нет: второй раз не слать; пароль не подошёл: попытку не тратить; адрес отклонён: не повторять
        how = e instanceof Lost ? "unknown" : code === "smtp_auth_failed" ? "wait" : code === "smtp_rcpt" ? "perm" : "temp";
      }
      await srvRpc("digest_send_result", { p_id: b.id, p_result: how, p_provider_id: how === "sent" ? String(b.key) : null, p_code: code });
      if (how === "sent") sent.push(b.to);
      else { why = how === "wait" ? "login" : how; if (how === "wait") break; }
    }
    if (!sent.length) return reply(req, { ok: false, sent_count: 0, why, error: WHY[why] || WHY.error }, 200);
    return reply(req, { ok: true, sent_count: sent.length, sent }, 200);
  }

  return reply(req, { error: "bad_mode" }, 400);
});

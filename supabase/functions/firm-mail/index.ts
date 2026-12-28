// Адонай — «Почта» фирмы: чтение ящика. Новые письма просит сама база (app_private.mail_tick) своим ключом из Vault; вложение — владелец своим входом,
// право проверяет база (mail_file_open). Пароль приложения почты — тот же секрет, что у отправителя писем (DIGEST_SMTP_PASS): в коде, базе, ответах и журнале его нет.
import { handle } from "./handler.js";
const env = (k: string) => Deno.env.get(k) || "";
const ORIGINS = ["https://lyolyaola.github.io"];
const call = async (fn: string, args: unknown, apikey: string, auth: string) => {
  const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/rpc/${fn}`, { method: "POST", headers: { "Content-Type": "application/json", apikey, Authorization: "Bearer " + auth }, body: JSON.stringify(args) });
  if (!r.ok) throw new Error(`rpc ${fn} ${r.status}`);
  const t = await r.text(); return t ? JSON.parse(t) : null;
};
const rpc = (fn: string, args: unknown) => call(fn, args, env("SUPABASE_SERVICE_ROLE_KEY"), env("SUPABASE_SERVICE_ROLE_KEY"));
const asUser = (jwt: string, fn: string, args: unknown) => call(fn, args, env("SUPABASE_ANON_KEY"), jwt).catch(() => null);
const mail = env("MAIL_IMAP_HOST") ? { host: env("MAIL_IMAP_HOST"), port: Number(env("MAIL_IMAP_PORT") || 993) } : {};
Deno.serve(async (req) => {
  const o = req.headers.get("origin") || "", cors = { "Access-Control-Allow-Origin": ORIGINS.includes(o) ? o : ORIGINS[0], "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" };
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let a: [number, unknown];
  try {
    const key = req.headers.get("x-adonai-digest"), jwt = key == null ? (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "") : "", body = key == null ? await req.json().catch(() => null) : null;
    a = await handle({ method: req.method, key, jwt, body }, { rpc, asUser, pass: env("DIGEST_SMTP_PASS"), mail }) as [number, unknown];
  } catch (_) { a = [500, { error: "failed" }]; }
  return new Response(JSON.stringify(a[1]), { status: a[0], headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
});

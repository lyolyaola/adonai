// Адонай — отправитель утренней сводки (DIGEST-001). НЕ выпущено.
// Вызывает только сама база (app_private.digest_tick) своим ключом из Vault; ключ сверяет база (digest_send_open).
// Пароль приложения почты фирмы — только в секрете DIGEST_SMTP_PASS: его нет ни в коде, ни в базе, ни в ответах, ни в журнале.
import { handle } from "./handler.js";
const env = (k: string) => Deno.env.get(k) || "";
const rpc = async (fn: string, args: unknown) => {
  const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/rpc/${fn}`, { method: "POST", headers: { "Content-Type": "application/json", apikey: env("SUPABASE_SERVICE_ROLE_KEY"), Authorization: "Bearer " + env("SUPABASE_SERVICE_ROLE_KEY") }, body: JSON.stringify(args) });
  if (!r.ok) throw new Error(`rpc ${fn} ${r.status}`);
  const t = await r.text(); return t ? JSON.parse(t) : null;
};
const mail = env("DIGEST_SMTP_HOST") ? { host: env("DIGEST_SMTP_HOST"), port: Number(env("DIGEST_SMTP_PORT") || 465) } : {};
Deno.serve(async (req) => {
  let a: [number, unknown];
  try { a = await handle({ method: req.method, key: req.headers.get("x-adonai-digest") }, { rpc, pass: env("DIGEST_SMTP_PASS"), mail }) as [number, unknown]; }
  catch (_) { a = [500, { error: "failed" }]; }
  return new Response(JSON.stringify(a[1]), { status: a[0], headers: { "Content-Type": "application/json" } });
});

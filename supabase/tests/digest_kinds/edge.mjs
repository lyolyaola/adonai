// Кнопка «Отправить на почту сейчас» (functions/buh-team) целиком: настоящий код функции, база стенда, выдуманная почта. node edge.mjs <база>
import { execFileSync, spawnSync, spawn } from "node:child_process"; import { fileURLToPath } from "node:url";
const db = process.argv[2], lit = (s) => s == null ? "null" : `'${String(typeof s === "object" ? JSON.stringify(s) : s).replace(/'/g, "''")}'`;
const q = (sql) => execFileSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", db, "-c", sql], { encoding: "utf8" }).trim();
if (process.env.EDGE_CHILD) {   // сама функция: Deno и сеть подменены, вход владельца выдуман
  let h; const env = { SUPABASE_URL: "http://x.invalid", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "srv", DIGEST_SMTP_HOST: "localhost", DIGEST_SMTP_PORT: process.env.PORT, DIGEST_SMTP_PASS: process.env.SPASS };
  globalThis.Deno = { env: { get: (k) => env[k] }, serve: (f) => { h = f; } };
  const J = (x, s = 200) => new Response(JSON.stringify(x), { status: s });
  globalThis.fetch = async (u, o) => { u = String(u);
    if (u.endsWith("/auth/v1/user")) return J({ id: "o" });
    const n = u.split("/rpc/")[1], p = JSON.parse(o.body || "{}"); if (n === "app_my_access") return J({ role: process.env.ROLE });
    if (o.headers.apikey !== "srv") return J({ message: "no" }, 401);
    try { return J(JSON.parse(q(`set role service_role; select to_json(public.${n}(${Object.entries(p).map(([k, v]) => `${k} => ${lit(v)}`).join(", ")}))`) || "null")); } catch (e) { return J({ message: "sql" }, 400); } };
  await import("../../functions/buh-team/index.ts");
  const r = await h(new Request("http://x.invalid/f", { method: "POST", headers: { authorization: "Bearer j" }, body: JSON.stringify({ mode: "send_digest_now", ...(process.env.EMAIL ? { email: process.env.EMAIL } : {}) }) }));
  console.log(JSON.stringify({ status: r.status, ...(await r.json()) })); process.exit(0);
}
const { fakemail, parse, PASS } = await import("../digest/fakemail.mjs");
let bad = 0; const T = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"} | ${n}${ok ? "" : ` | ${JSON.stringify(got)}, ждали ${JSON.stringify(want)}`}`); };
const go = async (EMAIL, plan = {}, x = {}) => { const f = await fakemail(plan, "adonaytov@gmail.com"); try {
  const out = await new Promise((ok, no) => { let o = "", e = ""; const c = spawn(process.execPath, ["--no-warnings", "--experimental-strip-types", fileURLToPath(import.meta.url), db], { env: { ...process.env, EDGE_CHILD: "1", NODE_EXTRA_CA_CERTS: f.certFile, PORT: f.mail.port, SPASS: PASS, ROLE: "owner", EMAIL: EMAIL || "", ...x } });
    c.stdout.on("data", (d) => o += d); c.stderr.on("data", (d) => e += d); c.on("close", () => { try { ok(JSON.parse(o)); } catch { no(new Error(e.slice(-500))); } }); });
  return { out, box: f.box.map((b) => ({ to: b.to.join(), ...parse(b.raw) })) }; } finally { f.close(); } };
const clean = () => q("truncate app_private.digest_outbox cascade; update app_private.digest_settings set enabled = true, only_users = null"), st = () => q("select coalesce(string_agg(right(user_id::text, 2) || status || tries, ' ' order by user_id), '') from app_private.digest_outbox");
clean(); let r = await go("b1@test.invalid"); T("кнопка: письмо ушло одному получателю, строка очереди закрыта", [r.out.ok, r.out.sent, r.box.map((b) => b.to), r.box[0]?.h["message-id"].startsWith("<buh-audit-"), st()], [true, ["b1@test.invalid"], ["b1@test.invalid"], true, "b1sent1"]);
r = await go("b1@test.invalid"); T("кнопка второй раз: писем нет, сказано почему", [r.out.ok, r.out.why, r.box.length], [false, "already", 0]);
r = await go("nologin@test.invalid"); T("нет входа на сайт: писем нет, сказано почему", [r.out.ok, r.out.why, /входа/.test(r.out.error), r.box.length], [false, "not_active", true, 0]);
clean(); r = await go(""); T("всем сразу: только те, кому можно", [r.box.map((b) => b.to).sort(), st()], [["b1@test.invalid", "b2@test.invalid"], "b1sent1 b2sent1"]);
clean(); r = await go("b2@test.invalid", {}, { SPASS: "nonono" }); T("неверный пароль: письмо не ушло, попытка не потрачена", [r.out.ok, r.out.why, r.box.length, st()], [false, "login", 0, "b2queued0"]);
clean(); r = await go("b2@test.invalid", { done: () => "drop" }); T("связь оборвалась после письма: «неизвестно»", [r.out.why, st()], ["unknown", "b2unknown1"]);
r = await go("b2@test.invalid"); T("и второй раз не шлём", [r.out.why, r.box.length], ["already", 0]);
clean(); r = await go("b2@test.invalid", { rcpt: () => "550 5.1.1 no" }); T("адрес отклонён: без повторов", [r.out.why, st()], ["perm", "b2failed1"]);
clean(); r = await go("b2@test.invalid", {}, { ROLE: "member" }); T("не владелец и не администратор: закрыто", [r.out.status, r.box.length, st()], [403, 0, ""]);
process.exit(bad ? 1 : 0);

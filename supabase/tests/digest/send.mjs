// Прогон очереди: node send.mjs <база> <время> [режим]. Письма уходят только в память и в stdout теста.
// Режим mail:<что> — настоящий отправитель целиком против выдуманного почтового сервера, остальное — заглушка.
import { execFileSync } from "node:child_process";
import { run, stub, Perm } from "../../functions/digest/run.js";
const [db, now, mode = ""] = process.argv.slice(2), lit = (s) => s == null ? "null" : `'${String(s).replace(/'/g, "''")}'`;
const q = (sql) => execFileSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", db, "-c", sql], { encoding: "utf8" }).trim();
const next = async () => JSON.parse(q(`select app_private.digest_next(${lit(now)})`) || "null");
const result = async (id, r, pid, code) => q(`select app_private.digest_result(${Number(id)}, ${lit(r)}, ${lit(pid)}, ${lit(code)}, ${lit(now)})`);
if (mode.startsWith("mail:")) {
  const { fakemail, parse, PASS } = await import("./fakemail.mjs"), { handle } = await import("../../functions/digest/handler.js"), how = mode.slice(5);
  const f = await fakemail({ drop: { done: (to, n) => n === 1 ? "drop" : null }, limit: { done: (to, n) => n === 2 ? "550 5.4.5 limit" : null } }[how]);
  const rpc = async (n, p) => n === "digest_send_next" ? next() : n === "digest_send_result" ? result(p.p_id, p.p_result, p.p_provider_id, p.p_code)
    : JSON.parse(q(`select to_json(public.${n}(${lit(n === "digest_send_open" ? p.p_key : p.p_stop)}))`) || "null");
  const [status, out] = await handle({ method: "POST", key: how === "alien" ? "0".repeat(64) : q("select decrypted_secret from vault.decrypted_secrets where name = 'adonai_digest_key'") }, { rpc, pass: how === "login" ? "nonono" : PASS, mail: f.mail });
  f.close(); console.log(JSON.stringify({ status, out, box: f.box.map((b) => { const m = parse(b.raw); return { to: b.to.join(), from: m.h.from, id: m.h["message-id"], subject: m.h.subject, text: m.text }; }) })); process.exit(0);
}
const err = (code) => Object.assign(new Error("адрес e1@test.invalid недоступен"), { code });
const fail = { temp: () => err("ETIMEDOUT"), perm: () => Object.assign(new Perm("e1@test.invalid"), { code: "bad_address" }), second: (m, n) => n === 1 ? err("429") : null }[mode];
const box = stub(fail);
const out = await run({ site: "https://site.invalid/adonai/", send: mode === "crash" ? async () => { process.exit(9); } : box.send,
  next, result });
console.log(JSON.stringify({ out, box: box.box }));

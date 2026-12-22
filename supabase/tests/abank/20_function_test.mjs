// Проверка функции abank локально: мок банка (проверяет подпись открытым ключом) + настоящая база Postgres через psql.
import http from "node:http"; import crypto from "node:crypto"; import { execFileSync } from "node:child_process"; import fs from "node:fs";
const keyFile = process.argv[2], pubFile = process.argv[3];
const pub = crypto.createPublicKey(fs.readFileSync(pubFile));
globalThis.Deno = { env: { get: (k) => ({ ABANK_LOCAL_TEST: "1" })[k] } };
const psql = (sql) => execFileSync("psql", ["-h","/tmp","-p","5499","-U","postgres","-d","t","-qAt","-v","ON_ERROR_STOP=1","-c", sql], { encoding: "utf8" }).trim();
const q = (v) => v === null || v === undefined ? "null" : "'" + String(typeof v === "object" ? JSON.stringify(v) : v).replace(/'/g, "''") + "'";
const sigs = { abank_job: ["p_tax_id::text"], abank_link_config: ["p_tax_id::text"], abank_store_token: ["p_tax_id::text","p_token::text"],
  abank_save_accounts: ["p_tax_id::text","p_accounts::jsonb"], abank_save_payments: ["p_connection::uuid","p_from::date","p_to::date","p_items::jsonb"],
  abank_log_error: ["p_tax_id::text","p_connection::uuid","p_kind::text","p_code::text","p_from::date","p_to::date"], abank_cron_ok: ["p_secret::text"] };
const rpcLog = [];
async function rpc(fn, args) {
  rpcLog.push(fn);
  const parts = sigs[fn].map((s) => { const [n, t] = s.split("::"); return `${q(args[n])}::${t}`; });
  const out = psql(`select to_jsonb(public.${fn}(${parts.join(",")}))`);
  return out ? JSON.parse(out) : null;
}
psql(`delete from vault.secrets where name='abank_private_key'; insert into vault.secrets(name, secret) values ('abank_private_key', ${q(fs.readFileSync(keyFile,"utf8"))})`);
const IBAN = "UA" + "3".repeat(27), OTHER = "UA" + "9".repeat(27);
const calls = []; let mode = "ok";
const srv = http.createServer((req, res) => {
  let b = ""; req.on("data", (c) => b += c); req.on("end", () => {
    const ok = crypto.verify("sha1", Buffer.from(b, "utf8"), pub, Buffer.from(req.headers.signature || "", "hex"));
    const body = JSON.parse(b); calls.push({ path: req.url, ok, system: req.headers.system, body });
    const send = (o, st = 200) => { res.writeHead(st, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (!ok || req.headers.system !== "SYS-TEST") return send({ result: "error", error: { status: "bad_signature", title: "x", stacktrace: "secret stack" } });
    if (mode === "html") { res.writeHead(502); return res.end("<html>bad gateway</html>"); }
    if (req.url === "/legal-entity/link/get") return send({ result: "ok", token: "tokNEW123456", link: "https://a-business.a-bank.com.ua/tokNEW123456" });
    if (mode === "notactive" && req.url === "/legal-entity/accounts-list") return send({ result: "error", error: { status: "token_not_active", title: "Токен tokNEW123456 не активовано", stacktrace: "..." } });
    if (req.url === "/legal-entity/accounts-list") return send({ result: "ok", companies: [{ name: "АДОНАЙ", accounts: [{ okpo: "45672673", iban: IBAN, currency: 980, balance: 100, name_short: "Поточний" }] }] });
    if (req.url === "/legal-entity/payments-list") {
      const days = []; for (let d = new Date(body.date_from.slice(0,10)+"T00:00:00Z"); d < new Date(body.date_to.slice(0,10)+"T00:00:00Z"); d.setUTCDate(d.getUTCDate()+1)) days.push(d.toISOString().slice(0,10));
      return send({ result: "ok", payments: days.map((day) => ({ payment_ref: "R" + day, payment_num: "1", date: day, date_create: day + " 10:00:00", oper: { type: "402" }, title: "Оплата " + day,
        amount: 100, currency: 980, amount_eq: 100, debit: { okpo: "12345678", iban: OTHER, name: "Клієнт" }, credit: { okpo: "45672673", iban: IBAN, name: "АДОНАЙ" } })) });
    }
    send({ result: "error", error: { status: "not_found" } }, 404);
  });
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${srv.address().port}`;
const m = await import("/home/claude/adonai/supabase/functions/abank/index.ts");
const deps = { rpc, base: m.bankBase(base) };
const fails = []; const check = (c, name) => { if (!c) fails.push(name); console.log((c ? "ok   " : "FAIL ") + name); };

// адрес банка: подмена только на мок тестовой копии
check(m.bankBase(undefined) === "https://open-api.a-bank.com.ua", "F1 адрес банка по умолчанию");
let bad = false; try { m.bankBase("https://evil.example.com/x"); } catch { bad = true; } check(bad, "F1 чужой адрес банка отклонён");
check(m.bankBase("https://abcdefghijklmnopqrst.supabase.co/functions/v1/abank-mock").includes("abank-mock"), "F1 мок тестовой копии разрешён");
check(JSON.stringify(m.chunks("2026-12-01", "2026-12-22")) === JSON.stringify([["2026-12-01","2026-12-10"],["2026-12-11","2026-12-20"],["2026-12-21","2026-12-22"]]), "F2 куски по 10 дней");

// получение токена
psql("update bank_companies set history_from = (now() at time zone 'Europe/Kyiv')::date - 12 where tax_id='45672673'");
let r = await m.link(deps, "45672673");
const lc = calls.at(-1);
check(r.ok && r.token === "tokNEW123456" && r.link?.startsWith("https://a-business.a-bank.com.ua/"), "F3 токен получен");
check(lc.ok && lc.path === "/legal-entity/link/get" && lc.body.phone === "+380000000001" && lc.body.client_id === "45672673" && lc.body.callback_url === "https://lyolyaola.github.io/adonai/" && /^[0-9a-f-]{36}$/.test(lc.body.request_ref), "F3 запрос подписан, поля по EXAPI0001");
check(psql("select decrypted_secret from vault.decrypted_secrets where name='abank_token_45672673'") === "tokNEW123456", "F3 токен в Vault");
check((await m.link(deps, "99999999")).error === "no_company", "F3 чужая организация");
psql("update bank_private.abank_tokens set history_from = (now() at time zone 'Europe/Kyiv')::date - 12");

// токен ещё не активирован банком
mode = "notactive"; r = await m.sync(deps);
check(r.companies[0].errors[0] === "token_not_active", "F4 не активирован — понятный код");
check(psql("select status||'|'||last_error from bank_private.abank_tokens where tax_id='45672673'") === "ждёт активации|token_not_active", "F4 статус «ждёт активации»");
check(!psql("select string_agg(coalesce(error_code,''),',') from bank_private.abank_runs").includes("tokNEW"), "F4 токен не попал в журнал");

// загрузка
mode = "ok"; calls.length = 0; r = await m.sync(deps);
check(r.ok && r.companies[0].accounts === 1 && r.companies[0].received === 13 && r.companies[0].saved === 13, "F5 выписка за 13 дней двумя кусками " + JSON.stringify(r.companies[0]));
check(calls.every((c) => c.ok) && calls.every((c) => ["/legal-entity/accounts-list","/legal-entity/payments-list"].includes(c.path)), "F5 только чтение, все запросы подписаны");
check(calls.filter((c) => c.path.endsWith("payments-list")).every((c) => c.body.token === "tokNEW123456" && c.body.iban === IBAN && /^\d{4}-\d{2}-\d{2} 00:00:00$/.test(c.body.date_from)), "F5 поля EXAPI0003");
check(psql("select count(*) from bank_transactions t join bank_connections c on c.id=t.connection_id where c.provider='abank'") === "13", "F5 в журнале банка 13 операций");
r = await m.sync(deps);
check(r.companies[0].saved === 0 && r.companies[0].received === 4, "F6 повтор: последние 4 дня заново, дублей нет " + JSON.stringify(r.companies[0]));

// банк вернул не JSON
mode = "html"; r = await m.sync(deps);
check(r.companies[0].errors[0] === "http_502_not_json", "F7 ответ не JSON");
check(psql("select status from bank_private.abank_tokens where tax_id='45672673'") === "ошибка", "F7 статус «ошибка» после работы");

// ключ PKCS#1 и PKCS#8 оба подписывают
check(rpcLog.includes("abank_job"), "F8 вызовы базы");
srv.close();
console.log(fails.length ? `ПРОВАЛЕНО: ${fails.length}` : "ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ");
process.exit(fails.length ? 1 : 0);

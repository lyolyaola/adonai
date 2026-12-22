// Проверка функции abank v2 локально: мок банка (проверяет подпись открытым ключом), мок входа Supabase, настоящая база Postgres через psql.
// Запуск: node --experimental-strip-types 20_function_test.mjs <закрытый_ключ.pem> <открытый.pub>
import http from "node:http"; import crypto from "node:crypto"; import { execFileSync } from "node:child_process"; import fs from "node:fs";
const [keyFile, pubFile] = process.argv.slice(2);
const pub = crypto.createPublicKey(fs.readFileSync(pubFile));
const OWNER = "202798ff-cf9a-4ca4-892a-9980a44dc9dd";
const psql = (sql) => execFileSync("psql", ["-h","/tmp","-p","5499","-U","postgres","-d","t","-qAt","-v","ON_ERROR_STOP=1","-c", sql], { encoding: "utf8" }).trim();
const q = (v) => v === null || v === undefined ? "null" : "'" + String(typeof v === "object" ? JSON.stringify(v) : v).replace(/'/g, "''") + "'";
const sigs = { abank_job: ["p_tax_id::text"], abank_link_config: ["p_tax_id::text"], abank_store_token: ["p_tax_id::text","p_token::text"],
  abank_promote_token: ["p_tax_id::text"], abank_save_accounts: ["p_tax_id::text","p_accounts::jsonb"],
  abank_save_payments: ["p_connection::uuid","p_from::date","p_to::date","p_items::jsonb","p_truncated::boolean"],
  abank_log_error: ["p_tax_id::text","p_connection::uuid","p_kind::text","p_code::text","p_from::date","p_to::date"], abank_cron_ok: ["p_secret::text"],
  abank_lease_take: ["p_holder::uuid","p_seconds::int"], abank_lease_free: ["p_holder::uuid"], abank_owner_ok: [] };
async function rpc(fn, args) {
  const parts = sigs[fn].map((s) => { const [n, t] = s.split("::"); return `${q(args[n])}::${t}`; });
  const out = psql(`select to_jsonb(public.${fn}(${parts.join(",")}))`);
  return out ? JSON.parse(out) : null;
}
psql(`insert into vault.secrets(name, secret) values ('abank_private_key', ${q(fs.readFileSync(keyFile,"utf8"))})`);
const IBAN = "UA" + "3".repeat(27), OTHER = "UA" + "9".repeat(27);
const calls = []; const active = new Set(["tokMAIN12345"]); let mode = "ok"; let issue = "tokMAIN12345";
const days = (a, b) => { const r = []; for (let d = new Date(a + "T00:00:00Z"); d < new Date(b + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1)) r.push(d.toISOString().slice(0, 10)); return r; };
const srv = http.createServer((req, res) => {
  let b = ""; req.on("data", (c) => b += c); req.on("end", () => {
    const send = (o, st = 200) => { res.writeHead(st, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (req.url === "/auth/v1/user") { const a = req.headers.authorization || ""; return a.includes("OWNERJWT") ? send({ id: OWNER, role: "authenticated" }) : a.includes("USERJWT") ? send({ id: crypto.randomUUID(), role: "authenticated" }) : send({}, 401); }
    const ok = crypto.verify("sha1", Buffer.from(b, "utf8"), pub, Buffer.from(req.headers.signature || "", "hex"));
    const body = JSON.parse(b); calls.push({ path: req.url, ok, system: req.headers.system, body });
    if (!ok || req.headers.system !== "SYS-TEST") return send({ result: "error", error: { status: "bad_signature" } });
    if (mode === "html") { res.writeHead(502); return res.end("<html>bad gateway</html>"); }
    if (req.url === "/legal-entity/link/get") return send({ result: "ok", token: issue, link: "https://a-business.a-bank.com.ua/" + issue });
    if (!active.has(body.token)) return send({ result: "error", error: { status: "SecretToken123", title: "Токен " + body.token + " не активовано" } });
    if (req.url === "/legal-entity/accounts-list") return send({ result: "ok", companies: [{ name: "АДОНАЙ", accounts: [{ okpo: "45672673", iban: IBAN, currency: 980, balance: 100 }] }] });
    if (req.url === "/legal-entity/payments-list") {
      const ds = days(body.date_from.slice(0, 10), body.date_to.slice(0, 10));
      const n = mode === "trunc" ? 100 : 1;
      return send({ result: "ok", payments: ds.flatMap((day) => Array.from({ length: n }, (_, i) => ({ payment_ref: "R" + day + "-" + i, payment_num: "1", date: day, date_create: day + " 10:00:00",
        oper: { type: "402" }, title: "Оплата " + day, amount: 100, currency: 980, amount_eq: 100, process_flag: "3",
        debit: { okpo: "12345678", iban: OTHER, name: "Клієнт" }, credit: { okpo: "45672673", iban: IBAN, name: "АДОНАЙ" } }))) });
    }
    send({ result: "error", error: { status: "not_found" } }, 404);
  });
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${srv.address().port}`;
globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: base, SUPABASE_ANON_KEY: "anon" })[k] } };
const m = await import("/home/claude/adonai/supabase/functions/abank/index.ts");
const deps = { rpc, base };
const fails = []; const check = (c, name) => { if (!c) fails.push(name); console.log((c ? "ok   " : "FAIL ") + name); };
const req = (body, headers = {}, method = "POST") => new Request("https://x.supabase.co/functions/v1/abank", { method, headers: { "content-type": "application/json", origin: "https://lyolyaola.github.io", ...headers }, body: method === "POST" ? JSON.stringify(body) : undefined });
const J = async (r) => ({ status: r.status, h: r.headers, body: await r.json().catch(() => null) });
const today = m.kyivToday();

// F1 адрес банка не подменяется; строгие коды
const src = fs.readFileSync("/home/claude/adonai/supabase/functions/abank/index.ts", "utf8");
check(!/ABANK_BASE|mock_base|abank-mock/.test(src) && src.includes('const BANK = "https://open-api.a-bank.com.ua"'), "F1 адрес банка только в коде, подмены нет");
check(m.safeCode("SecretToken123") === "bank_other" && m.safeCode("token_not_active") === "token_not_active" && m.safeCode("http_403") === "http_403", "F1 строгий список кодов");

// F2 CORS
let r = await m.handle(req(null, {}, "OPTIONS"), deps);
check(r.status === 204 && r.headers.get("access-control-allow-origin") === "https://lyolyaola.github.io" && /POST/.test(r.headers.get("access-control-allow-methods")) && /authorization/.test(r.headers.get("access-control-allow-headers")), "F2 OPTIONS 204 с CORS");
r = await m.handle(new Request("https://x/abank", { method: "OPTIONS", headers: { origin: "https://evil.example" } }), deps);
check(r.headers.get("access-control-allow-origin") === "https://lyolyaola.github.io", "F2 чужой origin не отражается");
let x = await J(await m.handle(req({ action: "sync" }), deps));
check(x.status === 403 && x.h.get("cache-control") === "no-store" && x.h.get("access-control-allow-origin"), "F2 403 без секрета, no-store, CORS");

// F3 владелец: только тот пользователь и сейчас владелец по базе
psql("update app_private.test_user set owner = true");
x = await J(await m.handle(req({ action: "link", tax_id: "45672673" }, { authorization: "Bearer USERJWT" + "x".repeat(40) }), deps));
check(x.status === 403, "F3 обычный пользователь — отказ");
psql("update app_private.test_user set owner = false");
x = await J(await m.handle(req({ action: "link", tax_id: "45672673" }, { authorization: "Bearer OWNERJWT" + "x".repeat(40) }), deps));
check(x.status === 403, "F3 владелец, у которого роль сняли в базе, — отказ");
psql("update app_private.test_user set owner = true");
const OWN = { authorization: "Bearer OWNERJWT" + "x".repeat(40) };

// F4 токен
x = await J(await m.handle(req({ action: "link", tax_id: "12345678" }, OWN), deps));
check(x.body.ok === false && x.body.error === "not_allowed", "F4 только две ТОВ");
x = await J(await m.handle(req({ action: "link", tax_id: "45672673" }, OWN), deps));
const lc = calls.at(-1);
check(x.body.ok && x.body.stored === "main" && x.body.link.startsWith("https://a-business.a-bank.com.ua/"), "F4 первый токен — рабочий");
check(lc.ok && lc.body.phone === "+380000000001" && lc.body.client_id === "45672673" && lc.body.callback_url === "https://lyolyaola.github.io/adonai/", "F4 запрос EXAPI0001 подписан");

// F5 без пилота выписки не запрашиваются
const S = { "x-abank-cron": "x".repeat(40) };
calls.length = 0;
x = await J(await m.handle(req({ action: "sync" }, S), deps));
check(x.body.ok && x.body.companies[0].window === false && !calls.some((c) => c.path.endsWith("payments-list")), "F5 без окна пилота — только список счетов");
// аренда занята — второй запуск не идёт
psql("update bank_private.abank_lease set holder = gen_random_uuid(), until = clock_timestamp() + interval '1 minute'");
x = await J(await m.handle(req({ action: "sync" }, S), deps));
check(x.body.ok === false && x.body.error === "busy", "F5 параллельный запуск отклонён");
psql("update bank_private.abank_lease set holder = null, until = null");

// F6 пилот 3 дня; статусы не утверждены — всё в карантин, загрузка неполная
const d0 = (() => { const z = new Date(today + "T00:00:00Z"); z.setUTCDate(z.getUTCDate() - 12); return z.toISOString().slice(0, 10); })();
const add = (d, n) => m.addDays(d, n);
psql(`update bank_private.abank_tokens set pilot_iban = '${IBAN}', load_from = '${d0}', load_to = '${add(d0, 2)}'`);
calls.length = 0;
x = await J(await m.handle(req({ action: "sync" }, S), deps));
let c0 = x.body.companies[0];
check(x.body.complete === false && c0.saved === 0 && c0.rejected === 3 && c0.errors.includes("incomplete_rows"), "F6 неутверждённый статус: 0 в учёт, честно «неполно» " + JSON.stringify(c0));
check(calls.filter((c) => c.path.endsWith("payments-list")).every((c) => c.body.date_to === `${add(c.body.date_from.slice(0,10),1)} 00:00:00`), "F6 по одному дню");
psql("insert into bank_private.abank_flags values ('3','ТЕСТ: проведено', true)");
x = await J(await m.handle(req({ action: "sync" }, S), deps)); c0 = x.body.companies[0];
check(x.body.complete === true && c0.saved === 3 && c0.days === 3, "F6 после подтверждения статуса — 3 дня полностью " + JSON.stringify(c0));
x = await J(await m.handle(req({ action: "sync" }, S), deps)); c0 = x.body.companies[0];
check(c0.window === false && c0.saved === 0, "F6 окно загружено — повторно не запрашивается");

// F7 лимит дней за запуск, без голодания: следующий запуск продолжает
psql(`update bank_private.abank_tokens set load_to = '${add(d0, 11)}'`);
x = await J(await m.handle(req({ action: "sync" }, S), deps)); c0 = x.body.companies[0];
check(c0.days === 7 && x.body.complete === false && c0.errors.includes("time_limit"), "F7 не больше 7 дней за запуск, итог «неполно» " + JSON.stringify(c0));
x = await J(await m.handle(req({ action: "sync" }, S), deps)); c0 = x.body.companies[0];
check(c0.days === 3 && x.body.complete === true, "F7 второй запуск догрузил остаток " + JSON.stringify(c0));
check(psql(`select count(*) from public.abank_coverage() where kind = 'день не загружен полностью'`) === "0", "F7 после двух запусков пропусков нет");

// F8 «круглый» ответ банка — день не считается загруженным
psql(`update bank_private.abank_tokens set load_to = '${add(d0, 12)}'`); mode = "trunc";
x = await J(await m.handle(req({ action: "sync" }, S), deps)); c0 = x.body.companies[0];
check(x.body.complete === false && c0.errors.includes("maybe_truncated"), "F8 возможный обрыв — неполно " + JSON.stringify(c0));
mode = "ok";

// F9 замена токена: новый не включён — работаем старым; включили — стал рабочим
issue = "tokNEW67890";
x = await J(await m.handle(req({ action: "link", tax_id: "45672673" }, OWN), deps));
check(x.body.stored === "new" && psql("select decrypted_secret from vault.decrypted_secrets where name='abank_token_45672673'") === "tokMAIN12345", "F9 новый токен лёг рядом, рабочий цел");
x = await J(await m.handle(req({ action: "sync" }, S), deps)); c0 = x.body.companies[0];
check(c0.errors.includes("new_token_not_active") && c0.accounts === 1, "F9 новый не включён — загрузка старым продолжается");
active.add("tokNEW67890"); active.delete("tokMAIN12345");
x = await J(await m.handle(req({ action: "sync" }, S), deps)); c0 = x.body.companies[0];
check(!c0.errors.includes("new_token_not_active") && psql("select decrypted_secret from vault.decrypted_secrets where name='abank_token_45672673'") === "tokNEW67890", "F9 новый включён — стал рабочим");

// F10 ошибки банка: текст и статус банка не хранятся
active.clear();
x = await J(await m.handle(req({ action: "sync" }, S), deps)); c0 = x.body.companies[0];
check(c0.errors[0] === "bank_other" && !/tokMAIN|tokNEW/.test(JSON.stringify(x.body)) , "F10 статус банка → bank_other, без токена");
mode = "html"; active.add("tokNEW67890");
x = await J(await m.handle(req({ action: "sync" }, S), deps));
check(x.body.companies[0].errors[0] === "http_502_not_json", "F10 не JSON");
mode = "ok";
check(psql("select count(*) from bank_private.abank_runs where error_code ~* 'tokmain|toknew|secret'") === "0" && psql("select count(*) from bank_private.abank_codes where code ~* 'tokmain|toknew|secret'") === "0" && psql("select count(*) from public.audit_log where coalesce(new_data::text,'') ~ 'tokMAIN|tokNEW'") === "0", "F10 в журнале нет токенов");
check(calls.every((c) => c.ok) && calls.every((c) => ["/legal-entity/link/get","/legal-entity/accounts-list","/legal-entity/payments-list"].includes(c.path)), "F11 все запросы подписаны, только три адреса");

// F12 выключено (откат) — ни загрузки, ни токена
psql("update bank_private.abank_tokens set disabled = true");
x = await J(await m.handle(req({ action: "sync" }, S), deps));
check(x.body.ok === false && x.body.error === "disabled", "F12 выключено: загрузки нет");
x = await J(await m.handle(req({ action: "link", tax_id: "45672673" }, OWN), deps));
check(x.body.ok === false && x.body.error === "disabled", "F12 выключено: токен не запрашивается");

srv.close();
console.log(fails.length ? `ПРОВАЛЕНО: ${fails.length}` : "ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ");
process.exit(fails.length ? 1 : 0);

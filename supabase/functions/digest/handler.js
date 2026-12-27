// Один вызов отправителя: ключ -> настройки -> вход в почту -> до max писем -> итог в базу. rpc(имя, параметры) — функции базы под служебным ключом.
// В ответе и в журнале только числа и короткий код, без адресов.
import { run } from "./run.js";
import { smtp } from "./smtp.js";
export async function handle({ method, key }, { rpc, pass, mail = {}, max = 10 }) {
  if (method !== "POST") return [405, { error: "method" }];
  if (!/^[a-f0-9]{64}$/.test(key || "")) return [401, { error: "no_access" }];
  const o = await rpc("digest_send_open", { p_key: key });   // null — чужой ключ
  if (!o) return [401, { error: "no_access" }];
  if (!o.enabled) return [200, { stop: "off", mail: await smtp({ ...mail, user: "", pass: "", site: o.site || "https://site.invalid/" }).probe() }];   // выключено: только видна ли почта с сервера
  let out;
  if (!pass || !o.user || !o.site) out = { stop: "not_configured" };   // очередь не тронута
  else {
    const m = smtp({ ...mail, user: o.user, pass, site: o.site });
    try { out = await run({ next: () => rpc("digest_send_next", {}), result: (id, how, pid, c) => rpc("digest_send_result", { p_id: id, p_result: how, p_provider_id: pid, p_code: c }), open: m.open, send: m.send, site: o.site, max }); }
    finally { m.close(); }
  }
  await rpc("digest_send_done", { p_stop: out.stop });
  return [200, out];
}

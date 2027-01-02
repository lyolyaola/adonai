// Акт сверки контрагенту. Два вызова, оба входом владельца (право проверяет база):
// file — показать: тот самый файл Excel, что уйдёт, и письмо по умолчанию; send — отправить после нажатия «Отправить».
// Порядок отправки: право -> вход в почту -> строка «отправляется» в базе -> письмо -> итог. Второй раз тот же ключ письма не даёт. ver — метка показанного акта: если в один-эс он уже другой, база не даёт строки и письма нет. В журнал адреса и тексты не идут.
import { smtp } from "../digest/smtp.js";
import { Perm, Wait, Unknown } from "../digest/run.js";
import { book, rows, fileName, letter } from "./act.js";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const html = (t) => `<!doctype html><html><head><meta charset="utf-8"></head><body style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.45;color:#17202e"><div style="max-width:640px;white-space:pre-line">${String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])}</div></body></html>`;

export async function handle({ method, jwt, body: b }, { rpc, asUser, pass, mail = {}, site }) {
  if (method !== "POST") return [405, { error: "method" }];
  if (!jwt || !b || !Number.isSafeInteger(b.cp) || typeof b.act !== "string" || !/^[\w-]{1,64}$/.test(b.act)) return [400, { error: "bad_request" }];
  let d; try { d = await asUser(jwt, "cp_act_doc", { p: { cp: b.cp, act: b.act } }); } catch (_) { return [403, { error: "no_access" }]; }
  if (!d) return [200, { error: "no_act" }];
  if (b.action === "file") return [200, { name: fileName(d), b64: book(d).toString("base64"), rows: rows(d), ver: d.ver, ...letter(d) }];
  if (b.action !== "send" || !UUID.test(b.key || "")) return [400, { error: "bad_request" }];
  const o = await rpc("act_mail_from", {});
  if (!pass || !o || !o.user) return [200, { error: "not_configured" }];
  const m = smtp({ ...mail, user: o.user, pass, site, name: d.org });
  try {
    try { await m.open(); } catch (e) { return [200, { error: e.code === "login" ? "login" : "busy" }]; }   // строки ещё нет: ничего не отправлялось
    let t; try { t = await asUser(jwt, "cp_act_take", { p: { key: b.key, cp: b.cp, act: b.act, to: b.to, subject: b.subject, body: b.body, file: fileName(d), ver: typeof b.ver === "string" ? b.ver : null } }); } catch (e) { return [200, { error: /bad_email/.test(e.message) ? "bad_email" : /bad_text/.test(e.message) ? "bad_text" : /act_changed/.test(e.message) ? "act_changed" : /no_act/.test(e.message) ? "no_act" : "failed" }]; }
    if (!t) return [200, { error: "failed" }]; if (t.again) return [200, { send: t }];
    let status = "sent", code = null, id = null;
    try { id = (await m.send({ key: "act-" + t.key, to: t.to, subject: t.subject, text: t.body, html: html(t.body), person: true, files: [{ name: fileName(t.doc), type: XLSX, data: book(t.doc) }] })).id; }
    catch (e) { status = e instanceof Unknown ? "unknown" : "failed"; code = e instanceof Perm ? "address" : e instanceof Wait ? "busy" : e instanceof Unknown ? "no_answer" : "temp"; }
    return [200, { send: await rpc("cp_act_done", { p: { id: t.id, status, code, message_id: id } }) }];
  } finally { m.close(); }
}

// Отправка очереди по одному письму. Почтовая служба — это send(letter) -> { id } и, если нужен вход, open(). Для проверок есть заглушка stub.
// next() и result() — функции базы digest_send_next / digest_send_result. Письмо нигде не сохраняется и не пишется в журнал.
import { render, side } from "./render.js";
export class Perm extends Error {}          // отказ навсегда (неверный адрес): не повторять
export class Wait extends Error {}          // не работает сама почта (пароль, лимит): остановить всех, попытку не тратить
export class Unknown extends Error {}       // письмо отдано, ответа нет: второй раз не слать
// Готовое письмо обычным текстом: текст собирает база. Сотруднику (mail.side) справа внизу мелко сайт и Telegram; заводу и другим людям этого нет
const plain = ({ subject, text, side: on }, c = on && side(...on)) => ({ subject, text: text + (c ? c.text : ""), html: `<!doctype html><html><head><meta charset="utf-8"></head><body style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.45;color:#17202e"><div style="max-width:640px;white-space:pre-line">${String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])}</div>${c ? `<div style="max-width:640px">${c.html}</div>` : ""}</body></html>` });
const code = (e) => String((e && e.code) || (e && e.name) || "error");   // текст ошибки не сохраняем: в нём может быть адрес

export async function run({ next, result, send, open, site, max = 50 }) {
  const out = { sent: 0, retry: 0, failed: 0, unknown: 0, stop: null };
  for (let i = 0; i < max; i++) {
    if (open) { try { await open(); } catch (e) { out.stop = code(e); break; } }   // сначала вход, потом письмо из очереди
    const b = await next();
    if (!b) break;
    if (b.stop) { out.stop = b.stop; break; }
    let id = null, how = "sent", c = null;
    try {
      const m = b.mail ? plain({ ...b.mail, side: b.mail.side ? [b.lang, site, b.tip] : null }) : render(b.data, b.lang, site, b.tip);
      const r = await send({ to: b.to, subject: m.subject, html: m.html, text: m.text, key: b.key });   // один получатель, без копий; key — номер письма, одинаковый при повторе
      id = r && r.id ? String(r.id) : null;
    } catch (e) { how = e instanceof Perm ? "perm" : e instanceof Wait ? "wait" : e instanceof Unknown ? "unknown" : "temp"; c = code(e); }
    const st = await result(b.id, how, id, c);
    if (how === "wait") { out.stop = c; break; }
    if (st === "sent") out.sent++; else if (st === "queued") out.retry++; else if (st === "unknown") out.unknown++; else out.failed++;
  }
  return out;
}

// Заглушка: ничего не отправляет, складывает письма в память. fail(letter, n) может вернуть ошибку.
export function stub(fail) {
  const box = [], seen = new Set(); let n = 0;
  return { box, send: async (m) => { const e = fail && fail(m, ++n); if (e) throw e; if (seen.has(m.key)) return { id: "stub-" + m.key }; seen.add(m.key); box.push(m); return { id: "stub-" + m.key }; } };
}

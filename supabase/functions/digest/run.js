// Отправка очереди по одному письму. Почтовая служба — это функция send(letter) -> { id } ; пока есть только заглушка.
// next() и result() — функции базы digest_send_next / digest_send_result. Письмо нигде не сохраняется и не пишется в журнал.
import { render } from "./render.js";
export class Perm extends Error {}          // служба отказала навсегда (неверный адрес): не повторять

export async function run({ next, result, send, site, max = 50 }) {
  const out = { sent: 0, retry: 0, failed: 0, stop: null };
  for (let i = 0; i < max; i++) {
    const b = await next();
    if (!b) break;
    if (b.stop) { out.stop = b.stop; break; }
    let id = null, how = "sent", code = null;
    try {
      const m = render(b.data, b.lang, site);
      const r = await send({ to: b.to, subject: m.subject, html: m.html, text: m.text, key: b.key });   // один получатель, без копий; key — защита от второй отправки у самой службы
      id = r && r.id ? String(r.id) : null;
    } catch (e) { how = e instanceof Perm ? "perm" : "temp"; code = String((e && e.code) || (e && e.name) || "error"); }   // текст ошибки не сохраняем: в нём может быть адрес
    const st = await result(b.id, how, id, code);
    if (st === "sent") out.sent++; else if (st === "queued") out.retry++; else out.failed++;
  }
  return out;
}

// Заглушка: ничего не отправляет, складывает письма в память. fail(letter, n) может вернуть ошибку.
export function stub(fail) {
  const box = [], seen = new Set(); let n = 0;
  return { box, send: async (m) => { const e = fail && fail(m, ++n); if (e) throw e; if (seen.has(m.key)) return { id: "stub-" + m.key }; seen.add(m.key); box.push(m); return { id: "stub-" + m.key }; } };
}

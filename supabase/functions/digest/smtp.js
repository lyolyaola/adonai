// Почта фирмы по SMTP (сразу защищённое соединение, порт 465: порты 25 и 587 у Supabase закрыты). Без сторонних библиотек.
// Виды отказа: Perm — этому адресу писать нельзя; Wait — почта сама не может (пароль, лимит, занята): остановить всех, попытку не тратить;
// Unknown — письмо отдано, ответа нет: второй раз не слать; обычная ошибка — повторить позже. Текст ответа почты наружу не отдаётся: в нём бывает адрес.
import tls from "node:tls";
import { Buffer } from "node:buffer";
import { Perm, Wait, Unknown } from "./run.js";
const ADDR = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9.-]{1,253}$/;
const mk = (C, code) => Object.assign(new C(code), { code });
const b64 = (s) => Buffer.from(s, "utf8").toString("base64"), lines = (s) => b64(s).replace(/.{76}(?=.)/g, "$&\r\n");
const word = (s) => { const a = []; let x = ""; for (const c of String(s).replace(/[\r\n]+/g, " ")) { if (Buffer.byteLength(x + c) > 42) { a.push(x); x = ""; } x += c; } if (x) a.push(x); return a.map((w) => `=?UTF-8?B?${b64(w)}?=`).join("\r\n "); };

// вложение: имя кириллицей — по RFC 2231, запасное латиницей для старых почт; байты — base64
const pct = (s) => [...Buffer.from(String(s), "utf8")].map((c) => /[A-Za-z0-9._-]/.test(String.fromCharCode(c)) ? String.fromCharCode(c) : "%" + c.toString(16).toUpperCase().padStart(2, "0")).join("");
const long = (k, s) => { const a = pct(s).match(/(?:%[0-9A-F]{2}|[^%]){1,18}/g) || []; return a.map((x, i) => `;\r\n ${k}*${i}*=${i ? "" : "UTF-8''"}${x}`).join(""); };
const attach = (f, br) => `--${br}\r\nContent-Type: ${f.type}${long("name", f.name)}\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment${long("filename", f.name)}\r\n\r\n${Buffer.from(f.data).toString("base64").replace(/.{76}(?=.)/g, "$&\r\n")}\r\n`;

// m.files — вложения [{ name, type, data }]; m.person — письмо отправил человек кнопкой, без пометки «автоматическое»
export function message(m, { user, name, host }, now = new Date()) {   // один получатель, без Cc и Bcc
  const id = `<${m.key}@${host}>`, br = `=_${m.key}`, part = (t, s) => `--${br}\r\nContent-Type: text/${t}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${lines(s)}\r\n`;
  const alt = `Content-Type: multipart/alternative; boundary="${br}"\r\n\r\n${part("plain", m.text)}${part("html", m.html)}--${br}--\r\n`, mx = `=_m${m.key}`;
  const all = m.files && m.files.length ? `Content-Type: multipart/mixed; boundary="${mx}"\r\n\r\n--${mx}\r\n${alt}${m.files.map((f) => attach(f, mx)).join("")}--${mx}--\r\n` : alt;
  return { id, raw: `From: ${word(name)} <${user}>\r\nTo: <${m.to}>\r\nSubject: ${word(m.subject)}\r\nDate: ${now.toUTCString().replace("GMT", "+0000")}\r\nMessage-ID: ${id}\r\n${m.person ? "" : "Auto-Submitted: auto-generated\r\n"}MIME-Version: 1.0\r\n${all}` };
}

export function smtp({ host = "smtp.gmail.com", port = 465, user, pass, name = "Адонай", site, timeout = 20000, ca }) {
  pass = String(pass).replace(/\s+/g, "");   // Google показывает пароль группами с пробелами
  const me = { user, name, host: new URL(site).hostname };
  let s = null, buf = "", got = [], wait = null, dead = true;
  const drop = (code) => { dead = true; if (s) s.destroy(); if (wait) { const w = wait; wait = null; clearTimeout(w.t); w.no(mk(Error, code)); } };
  const feed = (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i).replace(/\r$/, ""); buf = buf.slice(i + 1); got.push(l); if (/^\d{3}( |$)/.test(l)) { const r = { n: +l.slice(0, 3), x: (l.match(/^\d{3} (\d\.\d{1,3}\.\d{1,3})/) || [])[1] || "" }; got = []; if (wait) { const w = wait; wait = null; clearTimeout(w.t); w.ok(r); } } } };
  const answer = () => new Promise((ok, no) => { wait = { ok, no, t: setTimeout(() => drop("timeout"), timeout) }; });
  const say = (line) => { if (dead) return Promise.reject(mk(Error, "closed")); const a = answer(); s.write(line + "\r\n"); return a; };
  const code = (r) => r.x ? `${r.n}_${r.x}` : String(r.n);
  const quit = () => { if (!dead) { dead = true; s.end("QUIT\r\n"); } };
  // отказ самой почты, а не адреса: лимит (5.4.5), правила и блокировка (x.7.x), «закрываюсь» (421)
  const ours = (r) => r.n === 421 || r.x === "5.4.5" || /^\d\.7\./.test(r.x);

  const hello = async () => {
    buf = ""; got = [];
    const hi = answer(); dead = false;
    s = tls.connect({ host, port, servername: host, ...(ca ? { ca } : {}) }); s.setEncoding("utf8");
    const mine = s; s.on("data", (d) => { if (s === mine) feed(d); }); for (const e of ["error", "close"]) s.on(e, () => { if (s === mine) drop("connect"); });
    let r = await hi; if (r.n !== 220) throw mk(Error, code(r));
    r = await say("EHLO adonai"); if (r.n !== 250) throw mk(Error, code(r));
  };
  // видна ли почта отсюда: только поздороваться, без адреса и пароля
  const probe = async () => { try { await hello(); quit(); return "ok"; } catch (e) { const c = e.code || "connect"; drop(c); return c; } };
  async function open() {   // вход проверяется до того, как из очереди взято письмо
    if (!dead) { try { if ((await say("RSET")).n === 250) return; } catch (_) { /* соединение закрылось: входим заново */ } drop("closed"); }
    let r;
    try {
      await hello();
      r = await say("AUTH PLAIN " + b64(`\0${user}\0${pass}`));
    } catch (e) { const c = e.code || "connect"; drop(c); throw mk(Wait, c === "timeout" ? "timeout" : /^\d/.test(c) ? "busy" : "connect"); }
    if (r.n !== 235) { quit(); throw mk(Wait, r.n >= 500 ? "login" : "busy"); }   // неверный или отозванный пароль
  }

  async function send(m) {
    if (!ADDR.test(m.to)) throw mk(Perm, "bad_address");
    const bad = (r, C) => { if (ours(r)) { quit(); throw mk(Wait, r.x === "5.4.5" ? "limit" : r.n === 421 ? "busy" : "refused"); } throw mk(C, code(r)); };
    const { id, raw } = message(m, me); let r;
    r = await say(`MAIL FROM:<${user}>`); if (r.n !== 250) { if (r.n >= 500 && !ours(r)) { quit(); throw mk(Wait, "refused"); } bad(r, Error); }
    r = await say(`RCPT TO:<${m.to}>`); if (r.n !== 250 && r.n !== 251) bad(r, r.n >= 500 ? Perm : Error);
    r = await say("DATA"); if (r.n !== 354) bad(r, Error);
    try { r = await say(raw + "."); } catch (_) { throw mk(Unknown, "no_answer"); }   // строк с точки нет: тело в base64
    if (r.n !== 250) bad(r, r.n >= 500 ? Perm : Error);
    return { id };
  }
  return { open, send, probe, close: quit };
}

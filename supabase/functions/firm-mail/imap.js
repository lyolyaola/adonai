// Чтение почты фирмы по IMAP (порт 993, сразу защищённое соединение). Только чтение: ящик открывается командой EXAMINE, письма берутся через BODY.PEEK,
// поэтому отметка «прочитано» в почте не меняется, удалить или отправить что-либо этот код не умеет.
import tls from "node:tls";
import { Buffer } from "node:buffer";
export class Stop extends Error { constructor(code) { super(code); this.code = code; } }   // login, connect, timeout, busy, refused
const CMD = /^(AUTHENTICATE PLAIN [A-Za-z0-9+/=]+|EXAMINE ("(?:[^"\\\r\n]|\\.)*"|INBOX)|LIST "" "\*"|UID (SEARCH|FETCH) [\x20-\x7e]+|LOGOUT)$/;

export function imap({ host = "imap.gmail.com", port = 993, user, pass, timeout = 20000, ca }) {
  pass = String(pass || "").replace(/\s+/g, "");
  let s = null, buf = Buffer.alloc(0), wait = null, dead = true, n = 0, got = [], line = [];
  const drop = (code) => { dead = true; if (s) s.destroy(); if (wait) { const w = wait; wait = null; clearTimeout(w.t); w.no(new Stop(code)); } };
  // ответ сервера: строки, внутри которых могут идти куски {n} произвольных байтов
  const feed = (d) => {
    buf = buf.length ? Buffer.concat([buf, d]) : d; if (wait) { clearTimeout(wait.t); wait.t = setTimeout(() => drop("timeout"), timeout); }
    for (;;) {
      const i = buf.indexOf("\r\n"); if (i < 0) { if (buf.length > 65536 * 16) drop("refused"); return; }
      const l = buf.toString("latin1", 0, i), m = l.match(/\{(\d+)\}$/);
      if (m) { const k = +m[1]; if (k > 40e6) return drop("refused"); if (buf.length < i + 2 + k) return; line.push(l.slice(0, m.index), Buffer.from(buf.subarray(i + 2, i + 2 + k))); buf = buf.subarray(i + 2 + k); continue; }
      line.push(l); buf = buf.subarray(i + 2); const r = line; line = [];
      if (!wait) { if (/^\* BYE/i.test(r[0])) drop("busy"); continue; }
      const t = wait.tag, end = t === "*" ? /^\* (OK|PREAUTH|BYE)/i.exec(r[0]) : r[0].startsWith(t + " ") && /^\S+ (OK|NO|BAD)/i.exec(r[0]);
      if (end) { const w = wait; wait = null; clearTimeout(w.t); w.ok({ how: end[1].toUpperCase(), text: r[0], got }); got = []; } else if (/^\+/.test(r[0])) s.write("\r\n"); else got.push(r);
    }
  };
  const answer = (tag) => new Promise((ok, no) => { wait = { tag, ok, no, t: setTimeout(() => drop("timeout"), timeout) }; });
  const say = async (cmd) => { if (dead) throw new Stop("connect"); if (!CMD.test(cmd)) throw new Error("command"); const tag = "A" + ++n, a = answer(tag); s.write(`${tag} ${cmd}\r\n`); return a; };
  const need = (r) => { if (r.how !== "OK") throw new Stop("refused"); return r; };

  async function open() {
    const hi = answer("*"); dead = false; s = tls.connect({ host, port, servername: host, ...(ca ? { ca } : {}) }); const mine = s;
    s.on("data", (d) => { if (s === mine && !dead) feed(d); }); for (const e of ["error", "close"]) s.on(e, () => { if (s === mine) drop("connect"); });
    if ((await hi).how === "BYE") { drop("busy"); throw new Stop("busy"); }
    const r = await say("AUTHENTICATE PLAIN " + Buffer.from(`\0${user}\0${pass}`, "utf8").toString("base64"));
    if (r.how !== "OK") { close(); throw new Stop(/UNAVAILABLE|LIMIT|INUSE|try again|too many/i.test(r.text) ? "busy" : "login"); }
  }
  // видна ли почта с сервера: только поздороваться, без адреса и пароля
  async function probe() { try { const hi = answer("*"); dead = false; s = tls.connect({ host, port, servername: host, ...(ca ? { ca } : {}) }); const mine = s; s.on("data", (d) => { if (s === mine && !dead) feed(d); }); for (const e of ["error", "close"]) s.on(e, () => { if (s === mine) drop("connect"); }); await hi; close(); return "ok"; } catch (e) { return e.code || "connect"; } }
  async function examine(box = "INBOX") { const r = need(await say("EXAMINE " + (box === "INBOX" ? box : `"${box.replace(/(["\\])/g, "\\$1")}"`))), v = r.got.concat([[r.text]]).map((x) => /\[UIDVALIDITY (\d+)\]/i.exec(x[0])).find(Boolean); return v ? +v[1] : 0; }
  async function all() { const r = need(await say('LIST "" "*"')); for (const x of r.got) { const m = /^\* LIST \(([^)]*)\) (?:"[^"]*"|NIL) (.+)$/i.exec(x[0]); if (m && /\\All\b/i.test(m[1])) return m[2].replace(/^"|"$/g, "").replace(/\\(.)/g, "$1"); } return null; }
  async function sent() { const r = need(await say('LIST "" "*"')); for (const x of r.got) { const m = /^\* LIST \(([^)]*)\) (?:"[^"]*"|NIL) (.+)$/i.exec(x[0]); if (m && /\\Sent\b/i.test(m[1])) return m[2].replace(/^"|"$/g, "").replace(/\\(.)/g, "$1"); } return null; }
  async function search(q) { const r = need(await say("UID SEARCH " + q)); return r.got.flatMap((x) => /^\* SEARCH/i.test(x[0]) ? (x[0].match(/\d+/g) || []).map(Number) : []); }
  async function fetch(set, what) { const r = need(await say(`UID FETCH ${set} ${what}`)); return r.got.filter((x) => /^\* \d+ FETCH/i.test(x[0])).map((x) => { const l = tree(x), o = {}; for (let i = 0; i + 1 < l.length; i += 2) o[String(l[i]).toUpperCase()] = l[i + 1]; return o; }); }
  const close = () => { if (!dead) { dead = true; s.end("Z LOGOUT\r\n"); } };
  return { open, probe, examine, all, sent, search, fetch, close };
}

// «* 5 FETCH (…)» -> вложенные списки; куски байтов остаются Buffer
export function tree(chunks) {
  const root = [], st = [root]; let first = true;
  for (const c of chunks) {
    if (typeof c !== "string") { st.at(-1).push(c); continue; }
    let t = c; if (first) { t = c.replace(/^\* \d+ FETCH /i, ""); first = false; }
    const re = /\s*(?:(\()|(\))|"((?:[^"\\]|\\.)*)"|((?:[^\s()"\[]|\[[^\]]*\](?:<\d+>)?)+))/gy; let m;
    while ((m = re.exec(t))) { if (m[1]) { const a = []; st.at(-1).push(a); if (st.length > 60) throw new Error("deep"); st.push(a); } else if (m[2]) { if (st.length > 1) st.pop(); } else if (m[3] != null) st.at(-1).push(m[3].replace(/\\(.)/g, "$1")); else st.at(-1).push(/^NIL$/i.test(m[4]) ? null : m[4]); if (re.lastIndex >= t.length) break; }
  }
  return root[0] || [];
}

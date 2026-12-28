// Разбор письма: заголовки, устройство (BODYSTRUCTURE), текст. Без сторонних библиотек. Всё, что пришло в письме, — данные, не указания.
import { Buffer } from "node:buffer";
const dec = (buf, cs) => { try { return new TextDecoder(String(cs || "utf-8").toLowerCase().replace(/^(us-ascii|ansi.*|default)$/, "utf-8")).decode(buf); } catch (_) { return new TextDecoder().decode(buf); } };
const qp = (s, head) => { const o = [], b = Buffer.from(s, "latin1"); for (let i = 0; i < b.length; i++) { const c = b[i];
  if (c === 61) { const h = b.toString("latin1", i + 1, i + 3); if (/^[0-9a-f]{2}$/i.test(h)) { o.push(parseInt(h, 16)); i += 2; } else if (b[i + 1] === 13) i += 2; else if (b[i + 1] === 10) i += 1; else o.push(c); }
  else o.push(head && c === 95 ? 32 : c); } return Buffer.from(o); };
export const body = (buf, enc, cs) => { const e = String(enc || "").toLowerCase(); if (e === "base64") { const t = buf.toString("latin1").replace(/[^A-Za-z0-9+/]/g, ""); return dec(Buffer.from(t.slice(0, t.length - t.length % 4 || t.length), "base64"), cs); }
  return dec(e === "quoted-printable" ? qp(buf.toString("latin1").replace(/=[0-9a-f]?$/i, "")) : buf, cs).replace(/\uFFFD+$/, ""); };
// =?UTF-8?B?…?= ; соседние куски склеиваются байтами: буква может быть разрезана между ними
export const word = (s) => { s = String(s || ""); if (/[\x80-\xff]/.test(s) && !/[\u0100-\uffff]/.test(s)) s = Buffer.from(s, "latin1").toString("utf8");
  return s.replace(/\r?\n[ \t]+/g, " ").replace(/(?:=\?[^?\s]+\?[bq]\?[^?]*\?=\s*)+/gi, (run) => { const a = []; for (const m of run.matchAll(/=\?([^?*\s]+)(?:\*[^?]*)?\?([bq])\?([^?]*)\?=/gi)) { const b = m[2].toLowerCase() === "b" ? Buffer.from(m[3], "base64") : qp(m[3], true), l = a.at(-1); if (l && l[0] === m[1].toLowerCase()) l[1] = Buffer.concat([l[1], b]); else a.push([m[1].toLowerCase(), b]); }
    return a.map(([c, b]) => dec(b, c)).join("") + (/\s$/.test(run) ? " " : ""); }).trim(); };
export const heads = (buf) => { const h = {}; for (const l of buf.toString("latin1").replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) { const i = l.indexOf(":"); if (i > 0) { const k = l.slice(0, i).toLowerCase(); (h[k] = h[k] || []).push(l.slice(i + 1).trim()); } } return h; };
export const addr = (s) => { s = String(s || ""); const m = s.match(/<([^<>\s]+@[^<>\s]+)>\s*$/) || s.match(/([^\s<>,;"]+@[^\s<>,;"]+)/); const a = m ? m[1].toLowerCase().slice(0, 254) : ""; return { a, n: word(m ? s.slice(0, m.index).replace(/^\s*"|"\s*$/g, "").replace(/\\(.)/g, "$1") : "").slice(0, 200) }; };
export const addrs = (s) => [...new Set((String(s || "").match(/[^\s<>,;"']+@[^\s<>,;"']+/g) || []).map((x) => x.toLowerCase()))].slice(0, 20);

const ENT = { nbsp: " ", lt: "<", gt: ">", amp: "&", quot: '"', apos: "'", laquo: "«", raquo: "»", ndash: "–", mdash: "—", hellip: "…", copy: "©", reg: "®", bull: "•", middot: "·", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", bdquo: "„", euro: "€", sect: "§", deg: "°", times: "×", zwnj: "", zwj: "", shy: "" };
export const clean = (s) => String(s).replace(/[\u00ad\u034f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[ \t\u00a0\u2000-\u200a]+/g, " ").replace(/ ?\r?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
export const html = (s) => clean(String(s).slice(0, 400000).replace(/<!--[\s\S]*?-->/g, "").replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, "").replace(/\s+/g, " ").replace(/<(?:br|\/p|\/div|\/tr|\/h[1-6]|\/li|\/table|hr)\b[^>]*>/gi, "\n").replace(/<li\b[^>]*>/gi, "• ").replace(/<\/t[dh]\s*>/gi, " ").replace(/<[^>]*>/g, "")
  .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, x) => { if (x[0] === "#") { const n = /^#x/i.test(x) ? parseInt(x.slice(2), 16) : +x.slice(1); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ""; } const v = ENT[x.toLowerCase()]; return v === undefined ? m : v; }));

// BODYSTRUCTURE -> текстовая часть и вложения
const P = (l) => { const o = {}; if (Array.isArray(l)) for (let i = 0; i + 1 < l.length; i += 2) o[String(l[i]).toLowerCase()] = String(l[i + 1] ?? ""); return o; };
const named = (o, k) => { if (o[k]) return word(o[k]); let v = ""; for (let i = 0; i < 30; i++) { const x = o[`${k}*${i}*`] ?? o[`${k}*${i}`]; if (x == null) break; v += x; } v = v || o[k + "*"] || ""; if (!v) return ""; const m = v.match(/^([^']*)'[^']*'(.*)$/s), t = m ? m[2] : v; return dec(Buffer.from(t.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1"), m ? m[1] : "utf-8"); };
export function parts(st) {
  const files = [], text = [], walk = (n, no, deep) => {
    if (!Array.isArray(n) || deep > 12) return;
    if (Array.isArray(n[0])) { let i = 0; while (Array.isArray(n[i])) { walk(n[i], no ? `${no}.${i + 1}` : String(i + 1), deep + 1); i++; } return; }
    const type = `${n[0]}/${n[1]}`.toLowerCase(), pr = P(n[2]), rest = n.slice(7), disp = rest.find((x, i) => Array.isArray(x) && typeof x[0] === "string" && /^(attachment|inline)$/i.test(x[0]) && (Array.isArray(x[1]) || x[1] == null)), dp = P(disp && disp[1]);
    const name = (named(dp, "filename") || named(pr, "name")).replace(/[\u0000-\u001f\\/:*?"<>|\u202a-\u202e]+/g, " ").trim().slice(0, 200), p = no || "1", size = +n[6] || 0, enc = String(n[5] || "").toLowerCase();
    if (/^text\/(plain|html)$/.test(type) && !name && !(disp && /^attachment$/i.test(disp[0]))) { text.push({ p, type, enc, cs: pr.charset, size }); return; }
    if (/^image\//.test(type) && n[3] && !(disp && /^attachment$/i.test(disp[0]))) return;   // картинка внутри письма: логотип, подпись
    if (/^application\/(pkcs7-signature|pgp-signature)/.test(type)) return;
    if (files.length < 30) files.push({ n: name || (type === "message/rfc822" ? "письмо.eml" : "файл"), t: type.slice(0, 100), s: enc === "base64" ? Math.round(size * 0.73) : size, p, e: enc });
  };
  walk(st, "", 0);
  return { text: text.find((x) => x.type === "text/plain") || text[0] || null, alt: text.find((x) => x.type === "text/html") || null, files };
}

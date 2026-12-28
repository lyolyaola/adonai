// «Почта» фирмы. Два вызова: sync — база своим ключом просит забрать новые письма; file — владелец открывает вложение.
// Наружу и в журнал идут только числа и короткие коды: без адресов, тем и текста писем.
import { Buffer } from "node:buffer";
import { imap, Stop } from "./imap.js";
import { body, word, heads, addr, addrs, html, clean, parts } from "./parse.js";
import { readSheet } from "./sheet.js";
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], since = (d) => `${d.getUTCDate()}-${MON[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
const HEAD = "BODY.PEEK[HEADER.FIELDS (FROM TO CC SUBJECT DATE LIST-UNSUBSCRIBE LIST-ID PRECEDENCE AUTO-SUBMITTED REPLY-TO AUTHENTICATION-RESULTS)]";
const key = (o, re) => { const k = Object.keys(o).find((x) => re.test(x)); return k ? o[k] : null; }, bytes = (v) => v == null ? Buffer.alloc(0) : Buffer.isBuffer(v) ? v : Buffer.from(String(v), "latin1");
const isTab = (f) => /\.xlsx?$/i.test(f && f.n || "") || /ms-excel|spreadsheetml/.test(f && f.t || "");
const decodePart = (raw, enc) => {
  if (enc === "base64") return Buffer.from(raw.toString("latin1").replace(/[^A-Za-z0-9+/=]/g, ""), "base64");
  if (enc === "quoted-printable") return Buffer.from(raw.toString("latin1").replace(/=\r?\n/g, "").replace(/=([0-9a-f]{2})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))), "latin1");
  return raw;
};
export const MAXF = 12e6;

export function letter(m, text) {
  const h = heads(bytes(key(m, /^BODY\[HEADER/))), one = (k) => (h[k] || [""])[0], f = addr(one("from")), r = addr(one("reply-to")), when = new Date(String(m.INTERNALDATE || "").trim().replace(/^(\d{1,2})-(\w{3})-(\d{4}) /, "$1 $2 $3 ")), p = parts(m.BODYSTRUCTURE), au = (h["authentication-results"] || []).find((x) => /^mx\.google\.com;/i.test(x)) || "";
  return { gm: String(m["X-GM-MSGID"] || ""), uid: +m.UID, at: isNaN(when) ? null : when.toISOString(), from: f.a, name: f.n, to: addrs([...(h.to || []), ...(h.cc || [])].map(word).join(", ")), reply: r.a && r.a !== f.a ? r.a : null, subject: clean(word(one("subject"))).slice(0, 500), body: text, files: p.files,
    bulk: !!(h["list-unsubscribe"] || h["list-id"] || /bulk|list|junk/i.test(one("precedence"))), auto: /^auto-/i.test(one("auto-submitted")) || /^(no-?reply|noreply|robot|mailer-daemon|newsletters?)[@.+-]/i.test(f.a), forged: /\bdmarc=fail\b/i.test(au), read: (m.FLAGS || []).some((x) => /^\\Seen$/i.test(x)) };
}

async function sync(o, { rpc, box, now = new Date(), max = 150, ms = 80000 }) {
  const t0 = Date.now(), out = { new: 0, stop: null }, extra = "sent_last_uid" in o;
  await box.open(); const v = await box.examine(), fresh = v !== o.uidvalidity, last = fresh ? 0 : o.last_uid || 0, from = since(new Date(now - (o.days || 30) * 864e5));
  let ids = (await box.search(last ? `UID ${last + 1}:* SINCE ${from}` : `SINCE ${from}`)).filter((x) => x > last).sort((a, b) => a - b); out.left = Math.max(0, ids.length - max); ids = ids.slice(0, max);
  let ads = new Set(); if (ids.length) try { ads = new Set(await box.search('X-GM-RAW "category:promotions newer_than:' + ((o.days || 30) + 1) + 'd"')); } catch (e) { if (e.code !== "refused") throw e; }
  for (let i = 0; i < ids.length; i += 10) {
    if (Date.now() - t0 > ms) { out.left += ids.length - i; break; }
    const pack = ids.slice(i, i + 10), list = [];
    for (const m of await box.fetch(pack.join(","), `(UID X-GM-MSGID FLAGS INTERNALDATE BODYSTRUCTURE ${HEAD})`)) {
      if (!m.UID || !m["X-GM-MSGID"]) continue;
      const p = parts(m.BODYSTRUCTURE); let text = "";
      for (const x of [p.text, p.alt]) if (x && !text) { const r = (await box.fetch(m.UID, `(UID BODY.PEEK[${x.p}]<0.${x.type === "text/html" ? 200000 : 40000}>)`)).find((y) => +y.UID === +m.UID); const s = body(bytes(r && key(r, /^BODY\[/)), x.enc, x.cs); text = x.type === "text/html" ? html(s) : clean(s); }
      list.push({ ...letter(m, text.slice(0, 12000)), promo: ads.has(+m.UID) });
    }
    out.new += +(await rpc("mail_sync_put", { p: { uidvalidity: v, last_uid: pack.at(-1), items: list } })) || 0;   // сначала письма, потом закладка: обрыв ничего не теряет
  }
  if (!ids.length && fresh) await rpc("mail_sync_put", { p: { uidvalidity: v, last_uid: 0, items: [] } });
  await rpc("mail_sync_flags", { p: { unseen: await box.search(`UNSEEN SINCE ${from}`), days: o.days || 30 } });   // что уже открыли в самой почте

  // Папка «Отправленные» (только чтение): чтобы видеть ответы клиентам прямо в почте фирмы
  if (extra && typeof box.sent === "function" && Date.now() - t0 < ms - 12000) {
    try {
      const sentBox = await box.sent();
      if (sentBox) {
        const sv = await box.examine(sentBox), sfresh = sv !== o.sent_uidvalidity, slast = sfresh ? 0 : o.sent_last_uid || 0;
        let sids = (await box.search(slast ? `UID ${slast + 1}:* SINCE ${from}` : `SINCE ${from}`)).filter((x) => x > slast).sort((a, b) => a - b);
        sids = sids.slice(0, Math.min(max, 80));
        for (let i = 0; i < sids.length; i += 10) {
          if (Date.now() - t0 > ms - 10000) break;
          const pack = sids.slice(i, i + 10), list = [];
          for (const m of await box.fetch(pack.join(","), `(UID X-GM-MSGID FLAGS INTERNALDATE BODYSTRUCTURE ${HEAD})`)) {
            if (!m.UID || !m["X-GM-MSGID"]) continue;
            const p = parts(m.BODYSTRUCTURE); let text = "";
            for (const x of [p.text, p.alt]) if (x && !text) { const r = (await box.fetch(m.UID, `(UID BODY.PEEK[${x.p}]<0.${x.type === "text/html" ? 120000 : 40000}>)`)).find((y) => +y.UID === +m.UID); const s = body(bytes(r && key(r, /^BODY\[/)), x.enc, x.cs); text = x.type === "text/html" ? html(s) : clean(s); }
            list.push({ ...letter(m, text.slice(0, 12000)), out: true, read: true });
          }
          const added = +(await rpc("mail_sync_put", { p: { sent_uidvalidity: sv, sent_last_uid: pack.at(-1), items: list } })) || 0;
          if (added) out.sent = (out.sent || 0) + added;
        }
        if (!sids.length && sfresh) await rpc("mail_sync_put", { p: { sent_uidvalidity: sv, sent_last_uid: 0, items: [] } });
      }
    } catch (_) { /* если папка «Отправленные» недоступна, входящие уже сохранены */ }
  }

  // Разбор Excel-вложений в заказах и возвратах (только значения ячеек) для автосоздания заказов
  if (extra && Date.now() - t0 < ms - 8000) {
    try {
      const need = await rpc("mail_sync_need_sheets", { p_lim: 10 }).catch(() => null);
      if (Array.isArray(need) && need.length) {
        let inBox = "INBOX"; await box.examine("INBOX");
        let allBox = null;
        for (const item of need) {
          if (Date.now() - t0 > ms - 5000) break;
          let uid = item.uid, m = uid && inBox === "INBOX" ? (await box.fetch(uid, "(UID X-GM-MSGID)")).find((x) => String(x["X-GM-MSGID"]) === item.gm) : null;
          if (!m) {
            if (inBox !== "INBOX") { await box.examine("INBOX"); inBox = "INBOX"; }
            uid = (await box.search("X-GM-MSGID " + item.gm))[0];
          }
          if (!uid) {
            if (allBox === null) allBox = (await box.all().catch(() => "")) || "";
            if (allBox) { if (inBox !== allBox) { await box.examine(allBox); inBox = allBox; } uid = (await box.search("X-GM-MSGID " + item.gm))[0]; }
          }
          const parsed = [];
          if (uid) {
            const files = (Array.isArray(item.files) ? item.files : []).filter((f) => isTab(f) && (f.s || 0) < 3e6).slice(0, 4);
            for (const f of files) {
              try {
                if (!/^\d+(\.\d+)*$/.test(String(f.p || ""))) continue;
                const r = (await box.fetch(uid, `(UID BODY.PEEK[${f.p}])`))[0], raw = bytes(r && key(r, /^BODY\[/));
                if (!raw.length) continue;
                const u8 = new Uint8Array(decodePart(raw, String(f.e || "").toLowerCase()));
                const sh = await readSheet(u8);
                parsed.push({ file: f.n, sheets: sh.slice(0, 3).map((x) => ({ name: x.name, rows: x.rows.slice(0, 150).map((row) => row.slice(0, 30)) })) });
              } catch (e) { parsed.push({ file: f.n, error: String(e && e.message || "parse").slice(0, 60) }); }
            }
          }
          await rpc("mail_sync_put_sheets", { p: { id: item.id, sheets: parsed } });
          out.parsed = (out.parsed || 0) + 1;
        }
      }
    } catch (_) { /* разбор таблиц не должен ронять основной синк */ }
  }
  return out;
}

async function file(o, { box }) {
  await box.open(); await box.examine(); let uid = o.uid, m = uid ? (await box.fetch(uid, "(UID X-GM-MSGID)")).find((x) => String(x["X-GM-MSGID"]) === o.gm) : null;
  if (!m) { uid = (await box.search("X-GM-MSGID " + o.gm))[0]; }
  if (!m && !uid) { const a = await box.all(); if (a) { await box.examine(a); uid = (await box.search("X-GM-MSGID " + o.gm))[0]; } }   // письмо убрали из входящих в архив
  if (!uid) return { error: "gone" };
  let part = o.part, enc = o.enc; if (!part) { const st = (await box.fetch(uid, "(UID BODYSTRUCTURE)"))[0], f = parts(st && st.BODYSTRUCTURE).files, x = f.find((y) => y.n === o.name) || f[o.n]; if (!x) return { error: "gone" }; if (x.s > MAXF) return { error: "too_big" }; part = x.p; enc = x.e; }
  if (!/^\d+(\.\d+)*$/.test(part)) return { error: "gone" };
  const r = (await box.fetch(uid, `(UID BODY.PEEK[${part}])`))[0], raw = bytes(r && key(r, /^BODY\[/)); if (!raw.length) return { error: "gone" };
  const data = enc === "base64" ? raw.toString("latin1").replace(/[^A-Za-z0-9+/=]/g, "") : enc === "quoted-printable" ? Buffer.from(raw.toString("latin1").replace(/=\r?\n/g, "").replace(/=([0-9a-f]{2})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))), "latin1").toString("base64") : raw.toString("base64");
  return { b64: data };
}

export async function handle({ method, key: k, jwt, body: b }, { rpc, asUser, pass, mail = {} }) {
  if (method !== "POST") return [405, { error: "method" }];
  if (k != null) {
    if (!/^[a-f0-9]{64}$/.test(k)) return [401, { error: "no_access" }];
    const o = await rpc("mail_sync_open", { p_key: k }); if (!o) return [401, { error: "no_access" }];
    if (!o.enabled) return [200, { stop: "off", mail: await imap({ ...mail, user: "", pass: "" }).probe() }];
    let out; if (!pass || !o.user) out = { stop: "not_configured" };
    else { const box = imap({ ...mail, user: o.user, pass }); try { out = await sync(o, { rpc, box }); } catch (e) { if (!(e instanceof Stop)) { await rpc("mail_sync_done", { p_stop: "failed" }); throw e; } out = { stop: e.code }; } finally { box.close(); } }
    await rpc("mail_sync_done", { p_stop: out.stop }); return [200, out];
  }
  if (!jwt || !b || !Number.isSafeInteger(b.id) || !Number.isSafeInteger(b.n) || b.id < 1 || b.n < 0) return [400, { error: "bad_request" }];
  const o = await asUser(jwt, "mail_file_open", { p: { id: b.id, n: b.n } }); if (!o || !o.gm) return [403, { error: "no_access" }];
  if (o.size > MAXF) return [200, { error: "too_big" }]; if (!pass || !o.user) return [200, { error: "not_configured" }];
  const box = imap({ ...mail, user: o.user, pass }); try { return [200, await file(o, { box })]; } catch (e) { if (e instanceof Stop) return [200, { error: e.code }]; throw e; } finally { box.close(); }
}

// Выдуманный почтовый ящик на этой же машине (IMAP с расширениями Gmail). Письма вымышленные. plan.<шаг>: 'drop' — оборвать, 'hang' — молчать, иначе строка ответа.
import tls from "node:tls"; import { execFileSync } from "node:child_process"; import { readFileSync, writeFileSync, mkdtempSync } from "node:fs"; import { tmpdir } from "node:os";
export const USER = "firma@test.invalid", PASS = "abcdefghijklmnop";
const d = mkdtempSync(tmpdir() + "/fi-"), ssl = (...a) => execFileSync("openssl", a, { cwd: d, stdio: "ignore" }), EC = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"];
ssl("req", "-x509", ...EC, "-days", "2", "-subj", "/CN=stand", "-keyout", "ck", "-out", "ca"); ssl("req", ...EC, "-subj", "/CN=localhost", "-keyout", "k", "-out", "r"); writeFileSync(d + "/e", "subjectAltName=DNS:localhost\nbasicConstraints=CA:FALSE\n");
ssl("x509", "-req", "-in", "r", "-CA", "ca", "-CAkey", "ck", "-CAcreateserial", "-days", "2", "-extfile", "e", "-out", "c"); const key = readFileSync(d + "/k"), cert = readFileSync(d + "/c"), ca = readFileSync(d + "/ca");
export const certFile = d + "/ca";
const lit = (b) => Buffer.concat([Buffer.from(`{${b.length}}\r\n`), b]), L1 = (s) => Buffer.from(s, "utf8");
// m: { uid, gm, seen, promo, archived, date: "28-Dec-2026 12:59:04 +0000", head, st, parts: { "1": Buffer } }
export async function fakeimap(msgs, plan = {}, validity = 7) {
  const log = [], conns = new Set(); let logins = 0; const st = { msgs, validity };
  const srv = tls.createServer({ key, cert }, (c) => {
    conns.add(c); c.on("close", () => conns.delete(c)); c.on("error", () => {}); let buf = "", authed = false, box = null, tag = "";
    const put = (step, def) => { const a = plan[step] ?? def; if (a === "drop") return c.destroy(); if (a !== "hang") c.write(a.replace(/^@/, tag) + "\r\n"); };
    put("hello", "* OK Gimap ready"); const list = () => st.msgs.filter((m) => box === "INBOX" ? !m.archived : true);
    c.on("data", (x) => { buf += x.toString("latin1"); let i; while ((i = buf.indexOf("\r\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2); if (!l) { put("cont", "@ NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)"); continue; }
      const [, t, cmd] = l.match(/^(\S+) (.*)$/); tag = t; log.push(cmd.replace(/^(AUTHENTICATE PLAIN ).*/, "$1***")); let r;
      if ((r = cmd.match(/^AUTHENTICATE PLAIN (.+)$/))) { logins++; authed = Buffer.from(r[1], "base64").toString() === `\0${USER}\0${PASS}`; if (authed) put("auth", "* CAPABILITY IMAP4rev1 X-GM-EXT-1\r\n@ OK authenticated".replace("@", t)); else c.write("+ eyJzdGF0dXMiOiI0MDAifQ==\r\n"); }
      else if (/^LOGOUT/.test(cmd)) c.end("* BYE\r\n" + t + " OK\r\n"); else if (!authed) c.write(t + " BAD not authenticated\r\n");
      else if (/^LIST/.test(cmd)) c.write(`* LIST (\\HasNoChildren) "/" "INBOX"\r\n* LIST (\\All \\HasNoChildren) "/" "[Gmail]/&BBIEQQRP- \\"x\\""\r\n${t} OK Success\r\n`);
      else if ((r = cmd.match(/^EXAMINE (.+)$/))) { box = r[1] === "INBOX" ? "INBOX" : "ALL"; if (box === "ALL" && r[1] !== '"[Gmail]/&BBIEQQRP- \\"x\\""') { c.write(t + " NO no such box\r\n"); continue; } put("examine", `* FLAGS (\\Seen)\r\n* OK [UIDVALIDITY ${st.validity}] UIDs valid.\r\n* ${list().length} EXISTS\r\n${t} OK [READ-ONLY] ${r[1]} selected. (Success)`); }
      else if ((r = cmd.match(/^UID SEARCH (.+)$/))) { const q = r[1]; let a = list(), k;
        if (/^UNSEEN/.test(q)) a = a.filter((m) => !m.seen); if (/^X-GM-RAW/.test(q)) { if (plan.raw) { c.write(t + " BAD no\r\n"); continue; } a = a.filter((m) => m.promo); } if ((k = q.match(/^X-GM-MSGID (\d+)/))) a = a.filter((m) => m.gm === k[1]);
        if ((k = q.match(/^UID (\d+):\*/))) { const mx = Math.max(...a.map((m) => m.uid)); a = a.filter((m) => m.uid >= +k[1] || m.uid === mx); }   // «N:*» всегда отдаёт последнее письмо
        c.write(`* SEARCH${a.map((m) => " " + (box === "ALL" ? m.uid + 1000 : m.uid)).join("")}\r\n${t} OK SEARCH completed (Success)\r\n`); }
      else if ((r = cmd.match(/^UID FETCH ([\d,]+) \((.+)\)$/))) { const ids = r[1].split(",").map(Number), out = []; if (plan.fetch && !/HEADER/.test(r[2])) { put("fetch"); continue; }
        for (const m of list()) { const u = box === "ALL" ? m.uid + 1000 : m.uid; if (!ids.includes(u)) continue; if (/BODY\.PEEK\[HEADER/.test(r[2]) && plan.lose === m.uid) continue; out.push(L1(`* ${u} FETCH (`)); const w = []; let k;
          if (/X-GM-MSGID/.test(r[2])) w.push([L1("X-GM-MSGID " + m.gm)]); w.push([L1("UID " + u)]); if (/FLAGS/.test(r[2])) w.push([L1(`FLAGS (${m.seen ? "\\Seen" : ""})`)]); if (/INTERNALDATE/.test(r[2])) w.push([L1(`INTERNALDATE "${m.date}"`)]); if (/BODYSTRUCTURE/.test(r[2])) w.push([L1("BODYSTRUCTURE "), m.st]);
          if ((k = r[2].match(/BODY\.PEEK(\[HEADER[^\]]+\])/))) w.push([L1("BODY" + k[1] + " "), lit(m.head)]); else if ((k = r[2].match(/BODY\.PEEK\[([\d.]+)\](?:<0\.(\d+)>)?/))) { const b = m.parts[k[1]]; w.push(b ? [L1(`BODY[${k[1]}]${k[2] ? "<0>" : ""} `), lit(k[2] ? b.subarray(0, +k[2]) : b)] : [L1(`BODY[${k[1]}] NIL`)]); }
          w.forEach((x, j) => { if (j) out.push(L1(" ")); out.push(...x); }); out.push(L1(")\r\n")); }
        const all = Buffer.concat([...out, L1(t + " OK Success\r\n")]); for (let p = 0; p < all.length; p += 777) c.write(all.subarray(p, p + 777)); }   // ответ приходит рваными кусками
      else c.write(t + " BAD Unknown command\r\n"); } });
  });
  srv.on("tlsClientError", () => {}); await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  // сервер обязан ответить сам себе: иначе видно, чем плоха машина, а не код раздела
  const why = await new Promise((r) => { const t = tls.connect({ host: "localhost", port: srv.address().port, servername: "localhost", ca }, () => { t.destroy(); r(""); }); t.on("error", (e) => r([e.code, e.message, ...(e.errors || []).map((x) => x.message), JSON.stringify(srv.address())].join(" | "))); });
  if (why) throw Error("выдуманная почта не отвечает: " + why);
  return { mail: { host: "localhost", port: srv.address().port, ca, timeout: 700 }, port: srv.address().port, log, st, logins: () => logins, close: () => { conns.forEach((c) => c.destroy()); srv.close(); } };
}

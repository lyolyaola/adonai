// Выдуманный почтовый сервер на этой же машине: защищённое соединение, вход по паролю, письма остаются в памяти. Настоящих писем нет.
// plan.<шаг>(адрес, номер письма) возвращает строку ответа вместо обычной; 'drop' — оборвать связь, 'hang' — молчать.
import tls from "node:tls"; import { execFileSync } from "node:child_process"; import { readFileSync, writeFileSync, mkdtempSync } from "node:fs"; import { tmpdir } from "node:os";
export const USER = "firma@test.invalid", PASS = "abcdefghijklmnop";
export async function fakemail(plan = {}, USER_ = USER) {
  const d = mkdtempSync(tmpdir() + "/fm-");
  const ssl = (...a) => execFileSync("openssl", a, { cwd: d, stdio: "ignore" });   // свой центр и сертификат сервера, как у настоящей почты
  ssl("req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=stand", "-keyout", "ck", "-out", "ca");
  ssl("req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-subj", "/CN=localhost", "-keyout", "k", "-out", "r"); writeFileSync(d + "/e", "subjectAltName=DNS:localhost\nbasicConstraints=CA:FALSE\n");
  ssl("x509", "-req", "-in", "r", "-CA", "ca", "-CAkey", "ck", "-CAcreateserial", "-days", "2", "-extfile", "e", "-out", "c");
  const key = readFileSync(d + "/k"), cert = readFileSync(d + "/c"), ca = readFileSync(d + "/ca"), box = [], log = [], conns = new Set(); let n = 0, logins = 0;
  const srv = tls.createServer({ key, cert }, (c) => {
    conns.add(c); c.on("close", () => conns.delete(c)); c.on("error", () => {});
    let buf = "", data = false, to = [], from = "", authed = false;
    const put = (step, def) => { const p = plan[step], a = (typeof p === "function" ? p(to.at(-1), n) : p) ?? def; if (a === "drop") { c.destroy(); return a; } if (a !== "hang") c.write(a + "\r\n"); if (/^421/.test(a)) c.end(); return a; };
    put("hello", "220-почта стенда\r\n220 готова");
    c.setEncoding("utf8"); c.on("data", (x) => { buf += x; let i;
      while ((i = buf.indexOf(data ? "\r\n.\r\n" : "\r\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + (data ? 5 : 2));
        if (data) { data = false; const m = { from, to, raw: l }; const a = put("done", "250 2.0.0 OK"); if (a === "drop" || a === "hang" || /^250/.test(a)) box.push(m); continue; }   // письмо принято, даже если ответ потерялся
        log.push(l.replace(/^(AUTH PLAIN ).*/, "$1***"));
        if (/^EHLO/.test(l)) c.write("250-localhost\r\n250-AUTH PLAIN\r\n250 8BITMIME\r\n");
        else if (/^AUTH PLAIN /.test(l)) { logins++; authed = Buffer.from(l.slice(11), "base64").toString() === `\0${USER_}\0${PASS}`; put("auth", authed ? "235 2.7.0 Accepted" : "535-5.7.8 Username and Password not accepted\r\n535 5.7.8 BadCredentials"); }
        else if (/^QUIT/.test(l)) c.end("221 2.0.0 bye\r\n");
        else if (/^RSET/.test(l)) { to = []; c.write("250 2.0.0 OK\r\n"); }
        else if (!authed) c.write("530 5.7.0 Authentication Required\r\n");
        else if (/^MAIL/.test(l)) { n++; from = l; to = []; put("mail", "250 2.1.0 OK"); }
        else if (/^RCPT/.test(l)) { to.push(l.match(/<(.*)>/)[1]); put("rcpt", "250 2.1.5 OK"); }
        else if (/^DATA/.test(l)) { if (/^354/.test(put("data", "354 Go ahead"))) data = true; }
        else c.write("502 5.5.1 Unrecognized\r\n"); } });
  });
  srv.on("tlsClientError", () => {}); await new Promise((r) => srv.listen(0, "localhost", r));
  return { mail: { host: "localhost", port: srv.address().port, ca, timeout: 700 }, certFile: d + "/ca", box, log, logins: () => logins, cut: () => conns.forEach((c) => c.destroy()), close: () => { conns.forEach((c) => c.destroy()); srv.close(); } };
}
// разбор письма так, как его увидит почтовая программа
export function parse(raw) {
  const [head, ...rest] = raw.split("\r\n\r\n"), un = (s) => Buffer.from(s.replace(/\s/g, ""), "base64").toString("utf8"), h = {};
  for (const l of head.replace(/\r\n[ \t]+/g, " ").split("\r\n")) { const i = l.indexOf(": "); h[l.slice(0, i).toLowerCase()] = l.slice(i + 2).replace(/\?= =\?/g, "?==?").replace(/=\?UTF-8\?B\?(.*?)\?=/g, (_, b) => un(b)); }
  const br = h["content-type"].match(/boundary="(.*)"/)[1], parts = rest.join("\r\n\r\n").split("--" + br).slice(1, -1).map((p) => { const j = p.indexOf("\r\n\r\n"); return un(p.slice(j)); });
  return { h, text: parts[0], html: parts[1] };
}

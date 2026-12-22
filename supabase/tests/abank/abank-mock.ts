// ТОЛЬКО ДЛЯ ТЕСТОВОЙ КОПИИ: мок А-Банка. Проверяет подпись тестовым открытым ключом (пара только для теста, банку не отправлялась) и заголовок system.
const PUB = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxlyQwC4gNh9tg4b2f/ci7NxHZQLPcKzSW6a8MSpb5Akb3QJzm1Rb2NzOqCnLjv8aidj1OphkMS/w7Cup68XaLrCBghwNPpOC/OUg083JTE6P6eu53h5bOwpZp7/IlkCZFjHLaH3h7yVQ9jAJ/BNnj++ugUXhNGcpHIDe7HXQjB0sZKZkU0TcLqIXyOZOJw2VgSVSaqFZP+Knhg6tNSd+yRZ8M7rsq+v364uY0WMWLZadjykeVfwEeQ41XfbQ/bmg180h4d3KQEIKsVwZNJA/lMXIAsc8w2ZK5Ypp8RM3+QIUCxr0wRnT1CclV336dnT33H02sSkaya/b8j0hlU/QSQIDAQAB";
const IBAN = "UA" + "3".repeat(27), OTHER = "UA" + "9".repeat(27);
const ACTIVE = new Set(["tokCOPY0001"]);
const key = await crypto.subtle.importKey("spki", Uint8Array.from(atob(PUB), (c) => c.charCodeAt(0)), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-1" }, false, ["verify"]);
const j = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });
Deno.serve(async (req) => {
  const path = new URL(req.url).pathname.replace(/^.*\/abank-mock/, "");
  const b = await req.text();
  const sig = new Uint8Array(((req.headers.get("signature") ?? "").match(/../g) ?? []).map((h) => parseInt(h, 16)));
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sig, new TextEncoder().encode(b));
  let body: any = {}; try { body = JSON.parse(b); } catch { /* */ }
  if (!ok || req.headers.get("system") !== "SYS-TEST") return j({ result: "error", error: { status: "bad_signature" } });
  if (path === "/legal-entity/link/get") return j({ result: "ok", token: "tokCOPY0001", link: "https://a-business.a-bank.com.ua/tokCOPY0001" });
  if (!ACTIVE.has(body.token)) return j({ result: "error", error: { status: "SecretToken123", title: "Токен " + body.token + " не активовано" } });
  if (path === "/legal-entity/accounts-list") return j({ result: "ok", companies: [{ name: "АДОНАЙ", accounts: [{ okpo: "45672673", iban: IBAN, currency: 980, balance: 100 }] }] });
  if (path === "/legal-entity/payments-list") {
    const days: string[] = [];
    for (let d = new Date(body.date_from.slice(0, 10) + "T00:00:00Z"); d < new Date(body.date_to.slice(0, 10) + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1)) days.push(d.toISOString().slice(0, 10));
    return j({ result: "ok", payments: days.map((day) => ({ payment_ref: "R" + day, payment_num: "1", date: day, date_create: day + " 10:00:00", oper: { type: "402" },
      title: "Оплата " + day, amount: 100, currency: 980, amount_eq: 100, process_flag: "3",
      debit: { okpo: "12345678", iban: OTHER, name: "Клієнт" }, credit: { okpo: "45672673", iban: IBAN, name: "АДОНАЙ" } })) });
  }
  return j({ result: "error", error: { status: "not_found" } }, 404);
});

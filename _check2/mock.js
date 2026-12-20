// Test page only: fake data in memory, nothing is sent anywhere and nothing is kept in this browser.
(function () {
  const mem = {};
  const fake = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; }, clear: () => { for (const k in mem) delete mem[k]; }, key: (i) => Object.keys(mem)[i] || null, get length() { return Object.keys(mem).length; } };
  Object.defineProperty(window, "localStorage", { value: fake, configurable: true });
  Object.defineProperty(window, "sessionStorage", { value: fake, configurable: true });
  mem["adonai.session.v1"] = JSON.stringify({ access_token: "x", refresh_token: "y", expires_at: 4102444800, user: { id: "00000000-0000-0000-0000-000000000001", email: "test@example.com" } });
  mem["adonai.login"] = "1";
  const now = Date.now();
  const cos = [
    { code: "45123456", name: "ТОВ «АДОНАЙ 2026»", token_status: "работает", accounts: 3, last_success_at: new Date(now - 5 * 60e3).toISOString(), id: "a1", tax_group: null, tax_group_confirmed: false, vat_payer: true, active: true, history_from: "2020-01-01", token_checked_at: new Date(now - 3600e3).toISOString() },
    { code: "3012345678", name: "ФОП Коровніченко Ольга Анатоліївна", token_status: "работает", accounts: 2, last_success_at: new Date(now - 2 * 3600e3).toISOString(), id: "a2", tax_group: 2, tax_group_confirmed: true, vat_payer: null, active: true, history_from: "2020-01-01" },
    { code: "41234567", name: "ТОВ «Дуже довга назва організації для перевірки»", token_status: "не проверен", accounts: 1, last_success_at: null, id: "a3", tax_group: 3, tax_group_confirmed: false, vat_payer: false, active: true },
    { code: "2987654321", name: "ФОП Іваненко Петро", token_status: "нет токена", accounts: 0, last_success_at: null, id: "a4", tax_group: 2, tax_group_confirmed: false, vat_payer: null, active: false },
    { code: "40111222", name: "ТОВ «Склад»", token_status: "неверный", accounts: 4, last_success_at: new Date(now - 3 * 86400e3).toISOString(), id: "a5", tax_group: null, tax_group_confirmed: true, vat_payer: null, active: true }
  ];
  const ok = (d) => new Response(d === undefined ? "null" : JSON.stringify(d), { status: 200, headers: { "Content-Type": "application/json" } });
  window.fetch = async (u) => {
    const s = String(u);
    if (s.includes("/rpc/app_my_access")) return ok({ role: "owner", sections: ["bank", "spend", "pay", "sales", "cash", "shops", "stock", "prod", "fleet", "reports"], title: "Адонай" });
    if (s.includes("/rest/v1/site_companies")) return ok(cos);
    if (s.includes("/rest/v1/site_balances")) return ok([
      { account: "UA213052990000026001234567890", account_name: "Основний", company_code: "45123456", currency: "UAH", balance: 152340.5 },
      { account: "UA213052990000026001234567891", account_name: "Валютний", company_code: "45123456", currency: "USD", balance: 1200 },
      { account: "UA213052990000026001234567892", account_name: "Картка ФОП", company_code: "3012345678", currency: "UAH", balance: 8700 }]);
    if (s.includes("/rpc/")) return ok(null);
    if (s.includes("/rest/v1/")) return ok([]);
    return ok({});
  };
})();

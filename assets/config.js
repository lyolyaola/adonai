// Public settings only. The key below is Supabase's publishable key: it is meant to be in the browser.
// Data is protected by row-level security in the database: nothing opens without a login that the owner has allowed.
window.ADONAI_CONFIG = {
  supabaseUrl: "https://vfsjrwdxrcvdwgfvktla.supabase.co",
  supabaseKey: "sb_publishable_GXkMwojryAjfuWcLAeVbzg_sRmLbALh",
  // Включить только после проверки и согласования рабочего Google OAuth клиента.
  googleAuth: true,
  googlePilot: false,
  googleRedirect: "https://lyolyaola.github.io/adonai/",
  // Подключённые модули компании (конструктор для будущей продажи: выключенный модуль скрыт из меню и прав)
  modules: ["finance", "hr", "wholesale", "retail", "warehouse", "fleet", "production", "accounting"]
};

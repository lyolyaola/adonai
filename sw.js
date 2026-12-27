/* Адонай — уведомления чата и тревоги «Безопасности» на телефон. Этот файл только показывает уведомления и открывает чат по нажатию;
   страницы сайта он не сохраняет и не подменяет. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : "" }; }
  const room = Number(d.room) || 0;
  e.waitUntil(self.registration.showNotification(String(d.title || "Адонай").slice(0, 80), {
    body: String(d.body || "").slice(0, 200),
    tag: String(d.tag || "chat"),
    renotify: d.silent !== true,
    silent: d.silent === true,
    icon: "assets/icon-192.png",
    badge: "assets/icon-192.png",
    data: { room, page: d.url === "#/security" ? "security" : "" }
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const room = Number(e.notification.data && e.notification.data.room) || 0;
  const sec = e.notification.data && e.notification.data.page === "security";
  const url = new URL(sec ? "./#/security" : "./#/chat" + (room ? "/" + room : ""), self.registration.scope).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) { if (c.url.startsWith(self.registration.scope)) { await c.focus(); try { await c.navigate(url); } catch (_) {} return; } }
    await self.clients.openWindow(url);
  })());
});

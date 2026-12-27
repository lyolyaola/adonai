/* Плавающая кнопка ИИ-помощника (Оля, 27.12.2026: «помощник должен быть тоже плавающим… не могу найти»).
   Одна на всех экранах, перетаскивается пальцем, мышкой или стрелками; место помнит это устройство для этого человека.
   Кнопку чата, «Новую заявку», «Колонки» кассы и строку сообщения в чате не закрывает: сама встаёт рядом. */
window.adonaiAiFloat = function (btn, user, open) {
  "use strict";
  const KEY = "adonai.aiFloat." + (user || "anon"), EDGE = 12, GAP = 12, OTHERS = "#chFloat, .fab, .ch-bar, .ch-ro, #cCols";
  let saved = null, drag = null, dropped = false;
  try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) saved = v; } catch (_) { /* private mode */ }
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const area = () => {
    const v = window.visualViewport, l = (v ? v.offsetLeft : 0) + EDGE, t = (v ? v.offsetTop : 0) + EDGE;
    return { l, t, r: Math.max(l, l + (v ? v.width : innerWidth) - btn.offsetWidth - 2 * EDGE), b: Math.max(t, t + (v ? v.height : innerHeight) - btn.offsetHeight - 2 * EDGE) };
  };
  const put = (x, y) => Object.assign(btn.style, { left: x + "px", top: y + "px", right: "auto", bottom: "auto" });
  const rects = () => [...document.querySelectorAll(OTHERS)].map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.height);
  // ближайшее свободное место: сверху, снизу, слева или справа от того, что мешает
  function free(x, y, a) {
    const w = btn.offsetWidth, h = btn.offsetHeight, all = rects();
    const hit = (p) => all.some((r) => p[0] < r.right + GAP && p[0] + w > r.left - GAP && p[1] < r.bottom + GAP && p[1] + h > r.top - GAP);
    if (!hit([x, y])) return [x, y];
    const xs = [x], ys = [y];
    all.forEach((r) => { xs.push(r.left - GAP - w, r.right + GAP); ys.push(r.top - GAP - h, r.bottom + GAP); });
    const near = xs.flatMap((i) => ys.map((j) => [i, j])).filter((p) => p[0] >= a.l && p[0] <= a.r && p[1] >= a.t && p[1] <= a.b && !hit(p));
    return near.sort((p, q) => Math.hypot(p[0] - x, p[1] - y) - Math.hypot(q[0] - x, q[1] - y))[0] || [x, y];
  }
  function layout() {
    if (drag || !btn.isConnected || !btn.offsetWidth) return;
    const a = area();
    put(...free(saved ? a.l + (a.r - a.l) * clamp(saved.x, 0, 1) : a.r, saved ? a.t + (a.b - a.t) * clamp(saved.y, 0, 1) : a.b, a));
  }
  function keep(x, y) {
    const a = area(); x = clamp(x, a.l, a.r); y = clamp(y, a.t, a.b);
    saved = { x: a.r > a.l ? (x - a.l) / (a.r - a.l) : 1, y: a.b > a.t ? (y - a.t) / (a.b - a.t) : 1 };
    try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (_) { /* private mode */ }
    layout();
  }
  btn.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary || e.button) return;
    const r = btn.getBoundingClientRect(); dropped = false;
    drag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top, x: e.clientX, y: e.clientY, moved: false };
    try { btn.setPointerCapture(e.pointerId); } catch (_) { /* old browser */ }
  });
  btn.addEventListener("pointermove", (e) => {
    if (!drag || drag.id !== e.pointerId || (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 7)) return;
    drag.moved = true; btn.classList.add("dragging");
    const a = area(); put(clamp(e.clientX - drag.dx, a.l, a.r), clamp(e.clientY - drag.dy, a.t, a.b));
  });
  const end = (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    dropped = drag.moved; drag = null; btn.classList.remove("dragging");
    if (dropped) { const r = btn.getBoundingClientRect(); keep(r.left, r.top); }
  };
  ["pointerup", "pointercancel", "lostpointercapture"].forEach((n) => btn.addEventListener(n, end));
  // перетащили — не открываем
  btn.addEventListener("click", (e) => { e.stopPropagation(); if (dropped && e.detail) { dropped = false; return; } dropped = false; open(); });
  btn.addEventListener("keydown", (e) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!d) return;
    e.preventDefault(); const r = btn.getBoundingClientRect(), n = e.shiftKey ? 48 : 16; keep(r.left + d[0] * n, r.top + d[1] * n);
  });
  // соседние кнопки появляются, уходят и двигаются сами: проверяем место после этого
  let tm = 0; const soon = () => { if (!tm) tm = setTimeout(() => { tm = 0; layout(); }, 60); };
  const seen = new MutationObserver((l) => { if (l.some((m) => m.target !== btn)) soon(); });
  seen.observe(document.body, { childList: true, attributes: true, attributeFilter: ["class"] });
  ["root", "main"].forEach((id) => { const n = document.getElementById(id); if (n) seen.observe(n, { childList: true, subtree: id === "main" }); });
  addEventListener("resize", soon); addEventListener("hashchange", soon); document.addEventListener("pointerup", soon, true);
  if (window.visualViewport) visualViewport.addEventListener("resize", soon);
  layout();
};

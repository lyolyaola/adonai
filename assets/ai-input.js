/* Голос и снимки в вопросе к помощнику (Оля, 27.12.2026: «в кнопку ИИ нужно добавить полноценный голосовой ввод и прикрепление скрина»).
   Голос: текст появляется в поле по мере речи, отправляет человек сам. Речь в текст превращает браузер (Chrome через Google, Safari через Apple),
   звук на сайт и в ИИ не попадает. Снимки: кнопка, вставка (Ctrl/⌘+V), перетаскивание; уходят в ИИ только вместе с вопросом, на сайте не хранятся. */
"use strict";
window.adonaiAiVoice = ({ t, $, esc, lang, touch, field, grew, note, fallback }) => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition, KEY = "adonai.aiMic";
  const LANGS = { ru: ["ru-RU", "RU"], uk: ["uk-UA", "UA"], en: ["en-US", "EN"] };
  // Chrome на Android в непрерывном режиме повторяет слова: там слушаем по фразе и включаем снова сами
  const android = /Android/i.test(navigator.userAgent), FATAL = ["not-allowed", "service-not-allowed", "audio-capture", "network", "language-not-supported"];
  // Сайт с экрана «Домой» на iPhone (Оля, 30.12.2026: «никакие кнопки не отвечали»): там Apple распознавание речи сайту не даёт,
  // запуск молчит без ответа и ошибки (WebKit 225298, 321436). Поэтому его там не запускаем, говорить можно через микрофон клавиатуры.
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const homeApp = () => ios && (navigator.standalone === true || matchMedia("(display-mode: standalone)").matches);
  const WAIT = 12000, DEAF = 25000; // сколько ждём включения микрофона и первых слов, потом отменяем сами
  let s = null;
  const saved = () => { let v = ""; try { v = localStorage.getItem(KEY); } catch (_) { /* private mode */ } return LANGS[v] ? v : LANGS[lang()] ? lang() : "ru"; };
  const join = (a, b) => (a.trim() + " " + b.trim()).trim();
  function paint() {
    const el = $("#aiMic"), b = $('.ai-form [data-ai="mic"]'); if (!el) return;
    el.classList.toggle("hidden", !s); if (b) { b.classList.toggle("on", !!s); b.setAttribute("aria-pressed", String(!!s)); }
    if (!s) { el.innerHTML = ""; return; }
    const show = lang() === "en" ? ["ru", "uk", "en"] : ["ru", "uk"]; if (!show.includes(s.lang)) show.push(s.lang);
    el.innerHTML = `<i class="${s.live ? "live" : ""}"></i><span role="status">${esc(s.live ? t("Слушаю… говорите") : t("Включаю микрофон…"))}</span>
      <span class="ai-mic-l" role="group" aria-label="${esc(t("Язык речи"))}">${show.map((k) => `<button type="button" data-ai-lang="${k}" aria-pressed="${k === s.lang}">${LANGS[k][1]}</button>`).join("")}</span>
      <button type="button" class="ai-mic-ok" data-ai="mic">${esc(t("Готово"))}</button>`;
  }
  const put = (v) => { const i = field(); if (i) { i.value = v; grew(); i.scrollTop = i.scrollHeight; } };
  function drop() { // отпустить микрофон; набранное остаётся в поле
    const x = s; s = null; if (!x) return; clearTimeout(x.tm); clearTimeout(x.dog);
    paint(); // сначала экран, потом распознаватель: его сбой не мешает закрыть панель
    const r = x.rec; if (!r) return;
    const off = () => { try { r.abort(); } catch (_) { /* already off */ } };
    r.onend = r.onresult = r.onerror = null; r.onstart = off; // включился уже после отмены: сразу выключаем
    off();
  }
  function finish(err) {
    const got = s && s.got; drop();
    if (got) { note(t("Проверьте текст и нажмите «Отправить».")); const i = field(); if (i && !touch()) i.focus({ preventScroll: true }); return; }
    if (err === "not-allowed") fallback(t("Сайту не разрешён микрофон. Разрешите его в настройках браузера."));
    else if (err === "service-not-allowed") fallback(t("Голосовой ввод на этом устройстве выключен."));
    else if (err === "language-not-supported") fallback(t("Этот язык браузер на слух не понимает."));
    else if (err === "network") fallback(t("Нет связи с распознаванием речи."));
    else if (err === "cancel") note("");
    else if (err === "audio-capture" || err === "start") fallback(t("Микрофон не включился."));
    else fallback(t("Не расслышал."));
  }
  function run() {
    const me = s; let r, text = "", err = "";
    try { r = new SR(); } catch (_) { finish("start"); return; }
    me.rec = r; r.lang = LANGS[me.lang][0]; r.interimResults = true; r.continuous = !android; r.maxAlternatives = 1;
    r.onstart = () => { if (s !== me) return; me.up = true; watch(me, DEAF); if (!me.live) { me.live = true; clearTimeout(me.tm); note(""); paint(); } };
    // весь текст этой записи каждый раз заново: так фразы не задваиваются, как бы браузер их ни делил
    r.onresult = (e) => { if (s !== me || me.rec !== r) return; text = [...e.results].map((x) => x[0].transcript).reduce(join, ""); if (text) { me.got = true; me.quiet = 0; put(join(me.base, text)); } };
    r.onerror = (e) => { err = e.error || "error"; };
    r.onend = () => {
      if (s !== me || me.rec !== r) return;
      if (text) me.base = join(me.base, text); else me.quiet++;
      // пауза в речи: браузер замолчал сам, слушаем дальше, пока человек не нажал «Готово»
      if (me.end || FATAL.includes(err) || me.quiet > 1 || document.hidden) finish(err); else me.tm = setTimeout(() => { if (s === me) run(); }, 120);
    };
    me.up = false; watch(me, WAIT);
    try { r.start(); } catch (_) { finish("start"); }
  }
  // Браузер может не ответить вовсе: ни «включился», ни ошибки, или слушать и ничего не слышать. Тогда отменяем сами.
  function watch(me, ms) { clearTimeout(me.dog); me.dog = setTimeout(() => { if (s !== me) return; if (!me.up) finish("start"); else if (!me.got) finish(); }, ms); }
  function start(keep) {
    if (!SR) { fallback(t("Этот браузер не распознаёт голос.")); return; }
    if (homeApp()) { fallback(t("С экрана «Домой» iPhone не даёт сайту слушать голос.")); return; }
    const i = field(); if (!i) return; if (touch()) i.blur();
    s = { base: i.value.trim(), lang: keep || saved(), got: false, live: false, up: false, quiet: 0, end: false, rec: null, tm: 0, dog: 0 };
    s.tm = setTimeout(() => { if (s && !s.live) note(t("Разрешите сайту микрофон, если браузер спрашивает.")); }, 4000);
    note(""); paint(); run();
  }
  function toggle() {
    if (!s) { start(); return; }
    const me = s; if (!me.live || me.end) { finish("cancel"); return; } // ещё не включился или нажали второй раз: закрываем сразу
    me.end = true; clearTimeout(me.tm); try { me.rec.stop(); } catch (_) { /* already off */ }
    me.tm = setTimeout(() => { if (s === me) finish(); }, 1500); // Safari иногда не говорит, что закончил
  }
  function setLang(k) { if (!LANGS[k]) return; try { localStorage.setItem(KEY, k); } catch (_) { /* private mode */ } const got = s && s.got; drop(); start(k); if (s) s.got = !!got; }
  return { toggle, setLang, drop, on: () => !!s };
};

window.adonaiAiPics = ({ t, $, esc, I, shrink, b64, note }) => {
  const MAX = 4, SIDE = 2400, BIG = 3e6; // длинная сторона: мелкий текст на снимке экрана должен читаться
  let list = [], work = 0;
  function paint() {
    const el = $("#aiPics"); if (!el) return; el.classList.toggle("hidden", !list.length && !work);
    el.innerHTML = list.map((p, n) => `<span class="fb-thumb"><img src="${p.url}" alt="${esc(t("Снимок {n}", { n: n + 1 }))}"><button type="button" data-ai-nopic="${n}" aria-label="${esc(t("Убрать фото"))}">${I.x}</button></span>`).join("")
      + (work ? `<span class="fb-thumb ai-wait"></span>` : "") + `<small>${esc(t("Снимок увидит внешний ИИ. Без паролей, токенов и личных документов."))}</small>`;
  }
  async function add(files) {
    for (const f of files) {
      if (!f) continue;
      if (!/^image\//.test(f.type || "image/")) { note(t("Нужна фотография или картинка"), true); continue; }
      if (list.length + work >= MAX) { note(t("Можно приложить до {n} снимков", { n: MAX }), true); break; }
      work++; paint();
      try {
        let b = await shrink(f, SIDE, 0.85); if (b.size > BIG) b = await shrink(f, 1600, 0.75);
        const data = await b64(b); list.push({ url: URL.createObjectURL(b), data }); note("");
      } catch (_) { note(t("Не получилось прочитать фото"), true); }
      work--; paint();
    }
  }
  function wire(box) { // перетащить картинку на помощника
    const has = (e) => e.dataTransfer && [...e.dataTransfer.types].includes("Files");
    box.addEventListener("dragover", (e) => { if (!has(e)) return; e.preventDefault(); box.classList.add("drop"); });
    box.addEventListener("dragleave", (e) => { if (!box.contains(e.relatedTarget)) box.classList.remove("drop"); });
    box.addEventListener("drop", (e) => { if (!has(e)) return; e.preventDefault(); box.classList.remove("drop"); add([...e.dataTransfer.files]); });
  }
  return { add, wire, paint, busy: () => work > 0, count: () => list.length, drop: (n) => { list.splice(n, 1).forEach((p) => URL.revokeObjectURL(p.url)); paint(); }, clear: () => { list = []; paint(); }, take: () => { const l = list; list = []; paint(); return l; }, back: (l) => { if (!list.length) { list = l; paint(); } } };
};

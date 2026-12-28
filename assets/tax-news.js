/* Accounting — verified tax legislation; append-only completion journal. */
window.adonaiTaxNews = async function (main, { Api, esc, lang, toast, active }) {
  const t = (ru, uk, en) => lang === "uk" ? uk : lang === "en" ? en : ru;
  const e = v => esc(String(v ?? ""));
  const kyiv = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date()).filter(p => ["year","month","day"].includes(p.type)).reduce((o,p) => (o[p.type]=p.value,o),{});
  const d = kyiv(), today = d.year + "-" + d.month + "-" + d.day;
  const date = v => /^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v.split("-").reverse().join(".") : "—";
  const stamp = v => v ? new Intl.DateTimeFormat(lang === "en" ? "en-GB" : lang === "uk" ? "uk-UA" : "ru-RU", { timeZone: "Europe/Kyiv", dateStyle: "short", timeStyle: "short" }).format(new Date(v)) : "—";
  const officialUrl = value => {
    try {
      const u = new URL(value);
      return u.protocol === "https:" && !u.username && !u.password && !u.port &&
        /^(?:zakon\.rada\.gov\.ua|(?:[a-z0-9-]+\.)?(?:kmu\.gov\.ua|mof\.gov\.ua|tax\.gov\.ua|golos\.com\.ua|ukurier\.gov\.ua))$/.test(u.hostname) ? u.href : "";
    } catch (_) { return ""; }
  };
  const text = {
    title:t("Налоговые изменения","Податкові зміни","Tax legislation"),
    pending:t("К исполнению","До виконання","To do"),
    done:t("Исполнено","Виконано","Completed"),
    reopened:t("Возвращено к исполнению","Повернено до виконання","Reopened"),
    all:t("Все","Усі","All"),
    urgent:t("Срочно","Терміново","Urgent"),
    important:t("Важно","Важливо","Important")
  };
  let mode = "pending", news = [], events = new Map(), busy = false, loadNo = 0;
  const root = document.createElement("section");
  root.className = "tn-page";
  main.replaceChildren(root);
  const live = () => root.isConnected && active();
  const label = (title,value) => '<div class="tn-field"><dt>'+e(title)+'</dt><dd>'+e(value || "—")+'</dd></div>';
  const latest = n => (events.get(n.id) || [])[0];
  const isDone = n => latest(n)?.status === "done";
  const next = n => n.effective_on > today;
  const dueText = n => n.action_due_on ? date(n.action_due_on) : t("См. действие","Див. дію","See action");
  function card(n) {
    const history = events.get(n.id) || [], last = history[0], done = isDone(n), link = officialUrl(n.source_url);
    const status = done ? text.done : text.pending;
    const overdue = !done && n.action_due_on && n.action_due_on < today;
    return '<article class="tn-card"><div class="tn-card-head"><div class="tn-tags"><span class="tn-tag '+(n.priority === "urgent" ? "tn-urgent" : "tn-important")+'">'+e(n.priority === "urgent" ? text.urgent : text.important)+'</span><span class="tn-tag '+(next(n) ? "tn-future" : "tn-current")+'">'+e(next(n) ? t("Принято, ещё не действует","Ухвалено, ще не діє","Adopted, not yet in force") : t("Действует","Діє","In force"))+'</span><span class="tn-tag '+(done ? "tn-done" : overdue ? "tn-urgent" : "tn-open")+'">'+e(overdue ? t("Срок прошёл","Строк минув","Overdue") : status)+'</span></div><span class="muted">'+e(stamp(n.published_at))+'</span></div>'+
      '<h2>'+e(n.title)+'</h2><p class="tn-act muted">'+e(n.act_number)+' · '+e(t("принят","ухвалено","adopted"))+' '+e(date(n.adopted_on))+' · '+e(t("опубликован","опубліковано","published"))+' '+e(date(n.published_on))+'</p>'+
      '<div class="tn-comparison"><div><span class="tn-label">'+e(t("Было","Було","Before"))+'</span><p>'+e(n.previous_rule)+'</p></div><div><span class="tn-label">'+e(t("Стало","Стало","After"))+'</span><p>'+e(n.new_rule)+'</p></div></div>'+
      '<dl class="tn-details">'+label(t("Кого касается","Кого стосується","Applies to"),n.affected)+label(t("Вступление в силу","Набрання чинності","Effective date"),date(n.effective_on))+label(t("Что сделать","Що зробити","Required action"),n.action_required)+label(t("Срок исполнения","Строк виконання","Action deadline"),dueText(n))+'</dl>'+
      (last ? '<div class="tn-last"><strong>'+e(last.status === "done" ? text.done : text.reopened)+'</strong> · '+e(last.actor_name)+' · '+e(stamp(last.created_at))+'<p>'+e(last.note)+'</p></div>' : '')+
      (history.length > 1 ? '<details class="tn-history"><summary>'+e(t("История исполнения","Історія виконання","Action history"))+' ('+history.length+')</summary>'+history.slice(1).map(h => '<p><strong>'+e(h.status === "done" ? text.done : text.reopened)+'</strong> · '+e(h.actor_name)+' · '+e(stamp(h.created_at))+'<br>'+e(h.note)+'</p>').join("")+'</details>' : '')+
      '<div class="tn-actions">'+(link ? '<a class="btn btn-sm" href="'+e(link)+'" target="_blank" rel="noopener noreferrer">'+e(t("Официальный документ ↗","Офіційний документ ↗","Official document ↗"))+'</a>' : '')+
      '<button class="btn btn-sm '+(done ? "" : "btn-primary")+'" type="button" data-tn-change="'+e(n.id)+'">'+e(done ? t("Вернуть к исполнению","Повернути до виконання","Reopen") : t("Отметить исполнение","Позначити виконання","Mark complete"))+'</button></div>'+
      '<form class="tn-form" data-tn-form="'+e(n.id)+'" hidden><label>'+e(done ? t("Причина возврата","Причина повернення","Reason to reopen") : t("Укажите, что исполнено и по каким компаниям","Зазначте, що виконано й за якими компаніями","Describe what was completed and which companies"))+'<textarea class="input" rows="3" minlength="8" maxlength="2000" required></textarea></label><span class="muted">'+e(t("Отметка попадёт в общий журнал бухгалтерии.","Позначка потрапить до спільного журналу бухгалтерії.","This entry is kept in the shared accounting history."))+'</span><div class="tn-actions"><button class="btn btn-sm btn-primary" type="submit">'+e(t("Сохранить","Зберегти","Save"))+'</button><button class="btn btn-sm" type="button" data-tn-cancel>'+e(t("Отмена","Скасувати","Cancel"))+'</button></div></form></article>';
  }
  function render() {
    if (!live()) return;
    const done = news.filter(isDone).length, pending = news.length-done, urgent = news.filter(n => !isDone(n) && n.priority === "urgent").length;
    const rows = news.filter(n => mode === "all" || (mode === "done") === isDone(n)).sort((a,b) => {
      if (mode !== "done" && isDone(a) !== isDone(b)) return Number(isDone(a))-Number(isDone(b));
      if (a.priority !== b.priority) return a.priority === "urgent" ? -1 : 1;
      return String(b.published_at).localeCompare(String(a.published_at));
    });
    root.innerHTML = '<header class="tn-header"><div><h1>'+e(text.title)+'</h1><p class="muted">'+e(t("Принятые нормы Украины · только существенные изменения для работы бухгалтерии","Ухвалені норми України · лише суттєві зміни для роботи бухгалтерії","Adopted Ukrainian legislation · actionable accounting changes"))+'</p></div><button class="btn btn-sm" data-tn-refresh type="button">'+e(t("Обновить","Оновити","Refresh"))+'</button></header>'+
      '<div class="tn-stats"><div><span>'+e(text.pending)+'</span><strong>'+pending+'</strong></div><div><span>'+e(text.urgent)+'</span><strong>'+urgent+'</strong></div><div><span>'+e(text.done)+'</span><strong>'+done+'</strong></div></div>'+
      '<nav class="tn-filters" aria-label="'+e(t("Фильтр","Фільтр","Filter"))+'">'+[["pending",text.pending,pending],["all",text.all,news.length],["done",text.done,done]].map(([key,title,c])=>'<button class="btn btn-sm '+(mode === key ? "btn-primary" : "")+'" aria-pressed="'+(mode===key)+'" type="button" data-tn-filter="'+key+'">'+e(title)+' ('+c+')</button>').join("")+'</nav>'+
      '<div class="tn-list">'+(rows.length ? rows.map(card).join("") : '<div class="tn-empty">'+e(news.length ? t("В этой категории нет изменений.","У цій категорії немає змін.","No changes in this category.") : t("Пока нет опубликованных уведомлений.","Поки немає опублікованих сповіщень.","No published notices yet."))+'</div>')+'</div>';
  }
  async function load() {
    const id = ++loadNo;
    if (!live()) return;
    root.setAttribute("aria-busy","true");
    try {
      // Api.all pages results; action history is not silently truncated.
      const result = await Promise.all([
        Api.all("tax_legislation_news", "id,priority,title,act_number,adopted_on,published_on,effective_on,previous_rule,new_rule,affected,action_required,action_due_on,source_url,published_at"),
        Api.all("tax_legislation_actions", "id,news_id,status,note,actor_name,created_at")
      ]);
      if (!live() || id !== loadNo) return;
      if (!Array.isArray(result[0]) || !Array.isArray(result[1])) throw new Error("bad_result");
      news = result[0]; events = new Map();
      result[1].sort((a,b) => String(b.created_at).localeCompare(String(a.created_at)) || String(b.id).localeCompare(String(a.id))).forEach(a => { if (!events.has(a.news_id)) events.set(a.news_id,[]); events.get(a.news_id).push(a); });
      root.removeAttribute("aria-busy"); render();
    } catch (_) {
      if (!live() || id !== loadNo) return;
      root.removeAttribute("aria-busy");
      root.innerHTML = '<h1>'+e(text.title)+'</h1><p class="muted">'+e(t("Не удалось загрузить новости. Проверьте подключение и права доступа.","Не вдалося завантажити новини. Перевірте підключення та права доступу.","Unable to load notices. Check connection and access rights."))+'</p><button class="btn btn-sm" type="button" data-tn-refresh>'+e(t("Повторить","Повторити","Retry"))+'</button>';
    }
  }
  root.addEventListener("click", ev => {
    const b = ev.target.closest("button");
    if (!b || busy) return;
    if (b.hasAttribute("data-tn-refresh")) return load();
    if (b.dataset.tnFilter) { mode=b.dataset.tnFilter; return render(); }
    if (b.dataset.tnChange) {
      const form = b.closest("article").querySelector("form");
      form.hidden = false; form.querySelector("textarea").focus(); return;
    }
    if (b.hasAttribute("data-tn-cancel")) b.closest("form").hidden = true;
  });
  root.addEventListener("submit", async ev => {
    const form = ev.target.closest("[data-tn-form]");
    if (!form) return;
    ev.preventDefault();
    if (busy || !live()) return;
    const n = news.find(x => x.id === form.dataset.tnForm);
    const note = form.querySelector("textarea").value.trim();
    if (!n || note.length < 8 || note.length > 2000) return toast(t("Введите пояснение (не менее 8 символов).","Введіть пояснення (щонайменше 8 символів).","Enter an explanation (at least 8 characters)."));
    busy = true; form.querySelector("button[type=submit]").disabled = true;
    try {
      await Api.insert("tax_legislation_actions",{news_id:n.id,status:isDone(n)?"reopened":"done",note});
      if (live()) { toast(t("Отметка сохранена","Позначку збережено","Saved")); await load(); }
    } catch (_) {
      if (live()) { form.querySelector("button[type=submit]").disabled = false; toast(t("Не удалось сохранить отметку.","Не вдалося зберегти позначку.","Could not save the entry.")); }
    } finally { busy=false; }
  });
  root.innerHTML = '<h1>'+e(text.title)+'</h1><p class="muted">'+e(t("Загрузка…","Завантаження…","Loading…"))+'</p>';
  await load();
};

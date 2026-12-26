# Личный кабинет сотрудника (Personal Cabinet)
Base: `main` v146 (`d774b3f`). Ветка: `claude/personal-cabinet`. В рабочую базу пока не применено.

## Состав изменений
- **SQL-установка:** `supabase/ops/personal_cabinet/install.sql` (откат: `supabase/ops/personal_cabinet/rollback.sql`).
  - Закрытый bucket `employee-docs` (JPG/PNG/WebP/HEIC/PDF до 15 МБ) с RLS-политиками по `person_id` и проверкой `aal_ok()` (MFA).
  - Таблицы `public.employee_documents` и `public.cabinet_questions` (без прямого доступа из браузера; всё через `security definer` RPC).
  - Функции `cabinet_overview`, `cabinet_month`, `cabinet_docs`, `cabinet_staff_docs`, `cabinet_doc_save`, `cabinet_doc_verify`, `cabinet_doc_delete`, `cabinet_advances`, `cabinet_questions`, `cabinet_question_add`, `cabinet_question_reply`, `cabinet_inbox`.
- **Интерфейс:** `assets/cabinet.js`, `assets/cabinet.css`, подключение в `index.html` и `assets/app.js` (пункт меню «Мой кабинет» `#/cabinet`, переход из профиля, блок документов и предпросмотр «глазами сотрудника» в карточке сотрудника).

## Поведение по согласованным правилам
1. **Черновик показывается:** текущий месяц отображается с явным предупреждением «Предварительный расчёт · ведомость не утверждена».
2. **Полная раскладка налогов и ЕСВ:** внутри раскрывающегося пункта «Подробнее о налогах, ставке и ЕСВ» (свёрнут по умолчанию) показаны ставка на руки, ставка брутто, начислено брутто, ПДФО, военный сбор, ЕСВ 22% (с пометкой, что платит фирма сверху и из зарплаты не вычитается) и общая стоимость для предприятия.
3. **Личные документы:** сотрудник сам может прикрепить фото (с камеры или файла) паспорта, ИНН, медкнижки, водительского удостоверения, договора и любых других документов. Загруженные сотрудником файлы получают статус «На проверке» и могут быть подтверждены/отклонены владельцем или HR (с правом `ref.staff`). Подтверждённый документ сотрудник удалить не может.
4. **Безопасность:** личность всегда определяется на сервере через `auth.uid() -> app_users.person_id`. Передача чужого `p_as_person` разрешена только владельцу (режим предпросмотра). Директор строго read-only.

## Порядок выкладки
1. Применить `supabase/ops/personal_cabinet/install.sql` на базе Supabase.
2. Слить ветку `claude/personal-cabinet` в `main` (обновятся `index.html`, `assets/app.js`, `assets/cabinet.js`, `assets/cabinet.css`).
3. Проверить через кнопку «Открыть кабинет» в карточке любого привязанного сотрудника.

## Автотесты
Запуск локально (без доступа к рабочей базе и сети):
- `node supabase/tests/personal_cabinet/test.mjs` (PGlite: права, изоляция, MFA, директор, документы, вопросы, откат)
- `CHROMIUM_PATH=/usr/bin/google-chrome node supabase/tests/personal_cabinet/ui.cjs` (Playwright: мобильный и десктопный UI, черновик, раскрытие налогов+ЕСВ, табель, загрузка документов, XSS, CSP)

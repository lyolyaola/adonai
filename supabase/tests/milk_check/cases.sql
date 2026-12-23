-- Проверки. Каждая печатает PASS/FAIL; итог считает run.sh. :phase = before (как в рабочей базе) или after (исправление).
create temp table res(n serial, name text, ok boolean);
create or replace function pg_temp.chk(nm text, ok boolean) returns void language sql as $$ insert into res(name, ok) values (nm, coalesce(ok,false)) $$;
select set_config('test.uid', '00000000-0000-0000-0000-000000000001', false), set_config('test.sec', 'on', false), set_config('test.owner', 'on', false);

-- Данные: поставщик P1, расхождения по весу 20.12 (один-эс 100 кг, таблица 90 кг)
create or replace function pg_temp.seed(p_full boolean) returns void language plpgsql as $$ begin
  truncate public.onec_raw, app_private.milk_source, app_private.milk_entry, app_private.milk_name_map;
  insert into public.onec_raw(meta, id, data, at) values ('Документ.ПоступлениеТоваровУслуг', 'd1',
    jsonb_build_object('Контрагент','Справочник:P1','Дата',to_char(current_date-3,'YYYY-MM-DD'),'Номер','N1','Проведен',true,'ПометкаУдаления',false,
      'ДоговорКонтрагента','Договор:K1','ТЧ.Молоко', jsonb_build_array(jsonb_build_object('НатКГ',100,'СуммаМолоко',1000))), now());
  if p_full then
    insert into app_private.milk_source(tab, rn, day, cells) values (0, 1, current_date-3,
      jsonb_build_array(null, null, 'Поставщик 1', null, null, '90', null, null, null, null, null, null, null, null, null, '900'));
    insert into app_private.milk_name_map values ('Поставщик 1', 'P1');
  end if;
end $$;

-- 1. Нормальные данные: расхождение видно
select pg_temp.seed(true); select app_private.milk_check_refresh();
select pg_temp.chk('1. есть расхождение по весу — строка в списке', jsonb_array_length(app_private.milk_check_fn('{}')->'rows') = 1);

-- 2. Таблица «Молоко» пропала (пустой источник): расхождение не должно исчезать молча
select pg_temp.seed(false); delete from app_private.milk_name_map; select app_private.milk_check_refresh();
select pg_temp.chk('2. пустая таблица: открытое расхождение не закрыто',
  (select count(*) from app_private.milk_check where status='open') = 1);
select pg_temp.chk('2. пустая таблица: ответ говорит, что сверка не выполнена',
  app_private.milk_check_fn('{}')->'health'->>'state' = 'empty');

-- 2б. Обмен с один-эс пустой (документы не пришли): открытое расхождение не закрыто молча
select pg_temp.seed(true); select app_private.milk_check_refresh(); truncate public.onec_raw; select app_private.milk_check_refresh();
select pg_temp.chk('2б. пустой один-эс: открытые расхождения остаются', (select count(*) from app_private.milk_check where status='open') >= 1);
select pg_temp.chk('2б. пустой один-эс: health = empty', app_private.milk_check_fn('{}')->'health'->>'state' = 'empty');

-- 3. Полностью пустые данные с нуля: не «нет расхождений»
truncate app_private.milk_check; select pg_temp.seed(false); truncate public.onec_raw;
do $$ begin if to_regclass('app_private.milk_check_state') is not null then delete from app_private.milk_check_state; end if; end $$;
select pg_temp.chk('3. без данных и без запуска: health = never', app_private.milk_check_fn('{}')->'health'->>'state' = 'never');
select app_private.milk_check_refresh();
select pg_temp.chk('3. без данных: health = empty', app_private.milk_check_fn('{}')->'health'->>'state' = 'empty');
select pg_temp.chk('3. без данных: count тоже отдаёт health', app_private.milk_check_fn('{"action":"count"}')->'health'->>'state' = 'empty');

-- 4. Устаревшие данные: один-эс не присылал 5 дней
select pg_temp.seed(true); update public.onec_raw set at = now() - interval '5 days'; select app_private.milk_check_refresh();
select pg_temp.chk('4. один-эс старше 2 дней: health = stale', app_private.milk_check_fn('{}')->'health'->>'state' = 'stale');
select pg_temp.chk('4. причина названа', app_private.milk_check_fn('{}')->'health'->'reasons' ? 'один-эс не присылал документы больше 2 дней');

-- 5. Сверка давно не запускалась (cron стоит)
select pg_temp.seed(true); select app_private.milk_check_refresh();
do $$ begin if to_regclass('app_private.milk_check_state') is not null then execute 'update app_private.milk_check_state set ran_at = now() - interval ''3 hours'''; end if; end $$;
select pg_temp.chk('5. запуск старше 2 часов: health = stale', app_private.milk_check_fn('{}')->'health'->>'state' = 'stale');

-- 6. Свежие данные без расхождений: health = ok, и «проверено» = время запуска
update public.onec_raw set data = jsonb_set(data, '{ТЧ.Молоко,0,НатКГ}', '90') ; update public.onec_raw set data = jsonb_set(data, '{ТЧ.Молоко,0,СуммаМолоко}', '900');
update app_private.milk_source set day = current_date-1; update public.onec_raw set data = jsonb_set(data,'{Дата}', to_jsonb(to_char(current_date-1,'YYYY-MM-DD')));
select app_private.milk_check_refresh();
select pg_temp.chk('6. свежие совпадающие данные: health = ok', app_private.milk_check_fn('{}')->'health'->>'state' = 'ok');
select pg_temp.chk('6. совпадающие данные: список пуст', jsonb_array_length(app_private.milk_check_fn('{}')->'rows') = 0);
select pg_temp.chk('6. checked_at = время последнего запуска',
  (app_private.milk_check_fn('{}')->>'checked_at')::timestamptz >= now() - interval '1 minute');

-- 7. Права не изменились: без раздела «Производство» — отказ
select set_config('test.sec', 'off', false);
do $$ begin perform app_private.milk_check_fn('{}'); insert into res(name, ok) values ('7. без раздела производства — forbidden', false);
exception when others then insert into res(name, ok) values ('7. без раздела производства — forbidden', sqlerrm = 'forbidden'); end $$;
select set_config('test.sec', 'on', false);

-- 8. Отметка «проверено» работает как раньше
select pg_temp.seed(true); update public.onec_raw set data = jsonb_set(data,'{Дата}', to_jsonb(to_char(current_date-1,'YYYY-MM-DD'))); update app_private.milk_source set day=current_date-1;
select app_private.milk_check_refresh();
select pg_temp.chk('8. resolve закрывает строку', (app_private.milk_check_fn(jsonb_build_object('action','resolve','key',(select key from app_private.milk_check where status='open' limit 1),'verdict','Исправлено','note','тест'))->>'ok')::boolean);

-- ===== Ревью Дота 23.12 =====
create or replace function pg_temp.refresh() returns void language plpgsql as $$ begin perform app_private.milk_check_refresh();
exception when others then insert into res(name, ok) values ('сверка упала с ошибкой: ' || left(sqlerrm, 80), false); end $$;
-- 9. Свежая загрузка старого документа один-эс (дата документа 10 дней назад) + новая запись сайта вчера
truncate app_private.milk_check; select pg_temp.seed(false);
update public.onec_raw set at = now(), data = jsonb_set(data,'{Дата}', to_jsonb(to_char(current_date-10,'YYYY-MM-DD')));
insert into app_private.milk_entry(tab, day, cells) values (0, current_date-1,
  jsonb_build_array(null, null, 'Поставщик 2', null, null, '50', null, null, null, null, null, null, null, null, null, '500'));
select pg_temp.refresh();
select pg_temp.chk('9. старые документы один-эс при свежей загрузке: health не ok', app_private.milk_check_fn('{}')->'health'->>'state' <> 'ok');
select pg_temp.chk('9. причина: дата документа один-эс', app_private.milk_check_fn('{}')->'health'->'reasons' ? 'последний документ один-эс старше 3 дней');
select pg_temp.chk('9. причина: стороны по разные даты', app_private.milk_check_fn('{}')->'health'->'reasons' ? 'один-эс и таблица/сайт заполнены по разные даты');
-- 10. Вес совпадает, сумм нет ни у одной стороны
truncate app_private.milk_check, app_private.milk_entry; select pg_temp.seed(true);
update public.onec_raw set data = jsonb_set(jsonb_set(jsonb_set(data,'{Дата}', to_jsonb(to_char(current_date-1,'YYYY-MM-DD'))), '{ТЧ.Молоко,0,НатКГ}', '90'), '{ТЧ.Молоко,0,СуммаМолоко}', '""');
update app_private.milk_source set day = current_date-1, cells = jsonb_set(cells, '{15}', '""');
select pg_temp.refresh();
select pg_temp.chk('10. нет сумм у обеих сторон: строка «неполные данные»', (select kind from app_private.milk_check where status='open' limit 1) = 'неполные данные');
select pg_temp.chk('10. нет сумм у обеих сторон: health не ok', app_private.milk_check_fn('{}')->'health'->>'state' = 'stale');
-- 11. У таблицы одна из двух строк без суммы (частичный итог не принимается за полный)
truncate app_private.milk_check; update public.onec_raw set data = jsonb_set(data, '{ТЧ.Молоко,0,СуммаМолоко}', '900');
update app_private.milk_source set cells = jsonb_set(cells, '{15}', '"900"');
insert into app_private.milk_source(tab, rn, day, cells) values (0, 2, current_date-1,
  jsonb_build_array(null, null, 'Поставщик 1', null, null, '0', null, null, null, null, null, null, null, null, null, ''));
select pg_temp.refresh();
select pg_temp.chk('11. пустая сумма в одной строке таблицы: «неполные данные»', (select kind from app_private.milk_check where status='open' limit 1) = 'неполные данные');
-- 12. Открытое расхождение не закрывается, когда данные стали неполными
truncate app_private.milk_check; delete from app_private.milk_source where rn = 2;
update public.onec_raw set data = jsonb_set(data, '{ТЧ.Молоко,0,НатКГ}', '100'); select pg_temp.refresh();
update app_private.milk_source set cells = jsonb_set(cells, '{15}', '""'); select pg_temp.refresh();
select pg_temp.chk('12. расхождение по весу при пропавшей сумме остаётся открытым', (select count(*) from app_private.milk_check where status='open') = 1);
-- 13. Полные свежие данные снова ok
update app_private.milk_source set cells = jsonb_set(cells, '{15}', '"900"'); update public.onec_raw set data = jsonb_set(data, '{ТЧ.Молоко,0,НатКГ}', '90');
select pg_temp.refresh();
select pg_temp.chk('13. полные свежие данные: ok и пустой список', app_private.milk_check_fn('{}')->'health'->>'state' = 'ok' and jsonb_array_length(app_private.milk_check_fn('{}')->'rows') = 0);

-- 14. Право на сверку — из миграции прав (acc_view('milk.check')), а не старая проверка раздела
select set_config('test.acc', 'off', false);
do $$ begin perform app_private.milk_check_fn('{}'); insert into res(name, ok) values ('14. есть раздел, нет права «Сверка молока» — forbidden', false);
exception when others then insert into res(name, ok) values ('14. есть раздел, нет права «Сверка молока» — forbidden', sqlerrm = 'forbidden'); end $$;
select set_config('test.acc', '', false);

select n, case when ok then 'PASS' else 'FAIL' end r, name from res order by n;
select count(*) filter (where ok) || '/' || count(*) as total from res;

-- Проверки на выдуманных данных. Вывод: PASS | имя  или  FAIL | имя | что вышло
\set ON_ERROR_STOP 1
create or replace function pg_temp.ok(n text, got text, want text) returns text language sql as
  $$ select case when got is not distinct from want then 'PASS | ' || n else 'FAIL | ' || n || ' | ' || coalesce(got, 'null') || ' вместо ' || coalesce(want, 'null') end $$;
create or replace function pg_temp.ts(e bigint) returns text language sql as
  $$ select coalesce(string_agg(to_char(day, 'DD') || ':' || hours::numeric(5,2) || '/' || night::numeric(5,2) || ':' || coalesce(src, 'руч'), ' ' order by day), 'пусто')
     from public.timesheet where employee_id = e $$;
create or replace function pg_temp.as_user(u uuid) returns void language sql as
  $$ select set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, false) $$;

-- люди и места (без триггеров заполнения: это только данные для проверки)
set session_replication_role = replica;
insert into auth.users(id, email) values ('00000000-0000-0000-0000-00000000aa01', 'seller1@test.invalid'), ('00000000-0000-0000-0000-00000000aa02', 'seller2@test.invalid'),
  ('00000000-0000-0000-0000-00000000aa03', 'acc@test.invalid'), ('00000000-0000-0000-0000-00000000aa04', 'nopoint@test.invalid');
insert into public.persons(id, full_name) overriding system value values (900001, 'Тест Продавчиня Перша');
insert into public.cash_points(id, name, active) values ('00000000-0000-0000-0000-0000000000c1', 'Тест Точка 1', true);
insert into public.app_users(user_id, role, full_name, status, email, sections, is_director, point_id, person_id) values
  ('00000000-0000-0000-0000-00000000aa01', 'member', 'Тест Продавчиня Перша', 'active', 'seller1@test.invalid', '{}', false, '00000000-0000-0000-0000-0000000000c1', 900001),
  ('00000000-0000-0000-0000-00000000aa02', 'member', 'Тест Продавець Другий', 'active', 'seller2@test.invalid', '{}', false, '00000000-0000-0000-0000-0000000000c1', null),
  ('00000000-0000-0000-0000-00000000aa03', 'owner', 'Тест Власниця', 'active', 'acc@test.invalid', '{}', false, null, null),
  ('00000000-0000-0000-0000-00000000aa04', 'member', 'Тест Без Точки', 'active', 'nopoint@test.invalid', '{}', false, null, null)
  on conflict (user_id) do update set role = excluded.role, full_name = excluded.full_name, status = excluded.status, point_id = excluded.point_id, person_id = excluded.person_id, is_director = false;
insert into public.employees(id, full_name, dept, person_id) overriding system value values (900101, 'Тест Продавчиня Перша', 'Магазины', 900001), (900102, 'Тест Водій', 'Производство', null);
insert into public.fleet_drivers(id, name, employee_id) overriding system value values (900201, 'Тест Водій', 900102), (900202, 'Тест Водій без карточки', null);
set session_replication_role = origin;

-- 1. Продавец: начать и закончить смену
select pg_temp.as_user('00000000-0000-0000-0000-00000000aa01');
select pg_temp.ok('продавец видит свою точку', public.shop_shift_state()->'point'->>'name', 'Тест Точка 1');
select pg_temp.ok('смена начинается', ((public.shop_shift_start()->'open'->>'id') is not null)::text, 'true');
do $$ begin perform public.shop_shift_start(); raise exception 'no error'; exception when others then
  if sqlerrm <> 'shift_open' then raise; end if; end $$;
select 'PASS | вторую смену подряд начать нельзя';
select pg_temp.ok('смена записана на свою карточку сотрудника', (select employee_id::text from public.shop_shifts where user_id = '00000000-0000-0000-0000-00000000aa01'), '900101');
-- смена 08:00–20:00 по Киеву: сдвигаем начало назад и закрываем
reset request.jwt.claims;
update public.shop_shifts set started_at = '2026-12-10 08:00+02' where user_id = '00000000-0000-0000-0000-00000000aa01' and ended_at is null;
update public.shop_shifts set ended_at = '2026-12-10 20:00+02', ended_by = 'self' where user_id = '00000000-0000-0000-0000-00000000aa01' and ended_at is null;
select pg_temp.ok('закрытая смена сама встала в табель: 12 часов днём', pg_temp.ts(900101), '10:12.00/0.00:auto');

-- 2. Через полночь и ночные: 20:00–04:00
insert into public.shop_shifts(user_id, employee_id, point_id, started_at, ended_at, ended_by) values
  ('00000000-0000-0000-0000-00000000aa01', 900101, '00000000-0000-0000-0000-0000000000c1', '2026-12-11 20:00+02', '2026-12-12 04:00+02', 'self');
select pg_temp.ok('смена через полночь делится по дням, ночь 22:00–06:00', pg_temp.ts(900101), '10:12.00/0.00:auto 11:2.00/2.00:auto 12:0.00/4.00:auto');

-- 3. Ручная запись не затирается, ручная правка делает клетку ручной
insert into public.timesheet(employee_id, day, hours, night) values (900101, '2026-12-14', 5, 0);
insert into public.shop_shifts(user_id, employee_id, point_id, started_at, ended_at, ended_by) values
  ('00000000-0000-0000-0000-00000000aa01', 900101, '00000000-0000-0000-0000-0000000000c1', '2026-12-14 09:00+02', '2026-12-14 18:00+02', 'self');
select pg_temp.ok('день, записанный вручную, смена не трогает', (select hours::numeric(5,2)::text || coalesce(src, 'руч') from public.timesheet where employee_id = 900101 and day = '2026-12-14'), '5.00руч');
select pg_temp.as_user('00000000-0000-0000-0000-00000000aa03');
select public.timesheet_set('{"cells":[{"e":900101,"d":"2026-12-10","h":11,"n":0}]}'::jsonb);
reset request.jwt.claims;
select pg_temp.ok('бухгалтер поправил клетку: она стала ручной', (select hours::numeric(5,2)::text || coalesce(src, 'руч') from public.timesheet where employee_id = 900101 and day = '2026-12-10'), '11.00руч');
update public.shop_shifts set ended_at = '2026-12-10 21:00+02' where employee_id = 900101 and started_at = '2026-12-10 08:00+02';
select pg_temp.ok('после ручной правки смена клетку не меняет', (select hours::numeric(5,2)::text from public.timesheet where employee_id = 900101 and day = '2026-12-10'), '11.00');

-- 4. Незакрытая смена видна в табеле, бухгалтер ставит конец
insert into public.shop_shifts(user_id, employee_id, point_id, started_at) values ('00000000-0000-0000-0000-00000000aa01', 900101, '00000000-0000-0000-0000-0000000000c1', '2026-12-20 08:00+02');
select pg_temp.as_user('00000000-0000-0000-0000-00000000aa03');
select pg_temp.ok('незакрытая смена видна в табеле', (public.timesheet_month('2026-12-01')->'shops'->'900101'->'20'->>'from'), '08:00');
select pg_temp.ok('в табеле видно, какие клетки поставлены сами', (select (s->'auto')::text from jsonb_array_elements(public.timesheet_month('2026-12-01')->'staff') s where (s->>'id')::bigint = 900101), '[11, 12]');
do $$ begin perform public.shop_shift_fix((select id from public.shop_shifts where employee_id = 900101 and ended_at is null), '2026-12-22 08:00+02'); raise exception 'no error';
  exception when others then if sqlerrm <> 'bad_end' then raise; end if; end $$;
select 'PASS | конец позже чем через сутки бухгалтер поставить не может';
select public.shop_shift_fix((select id from public.shop_shifts where employee_id = 900101 and ended_at is null), '2026-12-20 19:30+02');
reset request.jwt.claims;
select pg_temp.ok('после правки бухгалтера часы встали в табель', (select hours::numeric(5,2)::text || src from public.timesheet where employee_id = 900101 and day = '2026-12-20'), '11.50auto');
select pg_temp.as_user('00000000-0000-0000-0000-00000000aa01');
do $$ begin perform public.shop_shift_fix(1, now()); raise exception 'no error'; exception when others then if sqlerrm <> 'not_allowed' then raise; end if; end $$;
select 'PASS | продавец сам не правит смены в табеле';
reset request.jwt.claims;

-- 5. Новый продавец без карточки: карточка и физлицо создаются сами
select pg_temp.as_user('00000000-0000-0000-0000-00000000aa02');
select public.shop_shift_start();
reset request.jwt.claims;
select pg_temp.ok('новому продавцу карточка сотрудника создана сама', (select e.full_name || '|' || e.position || '|' || e.dept || '|' || e.in_timesheet from public.employees e join public.app_users u on u.person_id = e.person_id where u.user_id = '00000000-0000-0000-0000-00000000aa02'), 'Тест Продавець Другий|Продавець|Магазины|true');

-- 5б. Забытая смена: через 16 часов продавец сам её не закрывает, а новая начинается
reset request.jwt.claims;
update public.shop_shifts set started_at = now() - interval '20 hours' where user_id = '00000000-0000-0000-0000-00000000aa02' and ended_at is null;
select pg_temp.as_user('00000000-0000-0000-0000-00000000aa02');
select public.shop_shift_end() is not null;
select pg_temp.ok('смену старше 16 часов продавец не закрывает, она ждёт бухгалтера', ((public.shop_shift_state()->'lost'->>'id') is not null and jsonb_typeof(public.shop_shift_state()->'open') = 'null')::text, 'true');
select pg_temp.ok('забытая смена осталась без конца', (select count(*)::text from public.shop_shifts where user_id = '00000000-0000-0000-0000-00000000aa02' and lost and ended_at is null), '1');
select pg_temp.ok('после забытой смены можно начать новую', ((public.shop_shift_start()->'open'->>'id') is not null)::text, 'true');
reset request.jwt.claims;
select pg_temp.ok('у забытой смены часов в табеле нет', (select count(*)::text from public.timesheet t join public.shop_shifts s on s.employee_id = t.employee_id where s.user_id = '00000000-0000-0000-0000-00000000aa02'), '0');

-- 6. Без точки смену не начать
select pg_temp.as_user('00000000-0000-0000-0000-00000000aa04');
do $$ begin perform public.shop_shift_start(); raise exception 'no error'; exception when others then if sqlerrm <> 'no_point' then raise; end if; end $$;
select 'PASS | без точки продавца смену начать нельзя';
select pg_temp.ok('без точки кнопки смены не видно', (public.shop_shift_state()->'point')::text, 'null');
reset request.jwt.claims;

-- 7. Водитель: свой рейс сам в табель, наёмный и без карточки — нет, отмена убирает часы
insert into public.fleet_shifts(id, no, day, driver_id, status, own, started_at) overriding system value values
  (900301, 'ПЛ-T1', '2026-12-15', 900201, 'open', true, '2026-12-15 05:30+02');
select pg_temp.ok('открытый рейс в табель не идёт', pg_temp.ts(900102), 'пусто');
update public.fleet_shifts set ended_at = '2026-12-15 14:00+02', status = 'closed' where id = 900301;
insert into public.fleet_shifts(id, no, day, driver_id, status, own, started_at, ended_at) overriding system value values
  (900302, 'ПЛ-T2', '2026-12-16', 900201, 'closed', false, '2026-12-16 06:00+02', '2026-12-16 15:00+02'),
  (900303, 'ПЛ-T3', '2026-12-16', 900202, 'closed', true, '2026-12-16 06:00+02', '2026-12-16 15:00+02');
select pg_temp.ok('свой закрытый рейс сам в табеле, ночные с 5:30 до 6:00', pg_temp.ts(900102), '15:8.00/0.50:auto');
update public.fleet_shifts set status = 'cancelled' where id = 900301;
select pg_temp.ok('отменённый рейс убирает свои часы', pg_temp.ts(900102), 'пусто');
update public.fleet_shifts set status = 'closed' where id = 900301;
update public.fleet_drivers set employee_id = 900102 where id = 900202;
select pg_temp.ok('водителя связали с карточкой: его рейсы сами встали в табель', pg_temp.ts(900102), '15:8.00/0.50:auto 16:9.00/0.00:auto');

-- 8. Утверждённый месяц не трогается
insert into public.payroll_sheets(month, status) values ('2026-11-01', 'approved');
insert into public.shop_shifts(user_id, employee_id, point_id, started_at, ended_at, ended_by) values
  ('00000000-0000-0000-0000-00000000aa01', 900101, '00000000-0000-0000-0000-0000000000c1', '2026-11-20 08:00+02', '2026-11-20 16:00+02', 'self');
select pg_temp.ok('в утверждённый месяц смена часы не ставит', (select count(*)::text from public.timesheet where employee_id = 900101 and day = '2026-11-20'), '0');

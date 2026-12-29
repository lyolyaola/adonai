-- Офисные часы и Табель. psql -d <копия> -v fixed=0|1 -f base.sql; всё откатывается. Люди выдуманные.
\set ON_ERROR_STOP 1
begin;
set local session_replication_role = replica;
create temp table res(n serial, name text, ok boolean, got text); grant all on res, res_n_seq to public;
insert into auth.users(id, email) select ('00000000-0000-0000-0000-0000000000' || x)::uuid, x || '@test.invalid' from unnest(array['b1','b2','b3']) x on conflict do nothing;
insert into public.persons(id, full_name, tax_id) overriding system value values (9001,'Лісова Марія Петрівна','1111111111'),(9002,'Дубова Олена Іванівна','2222222222');
insert into public.app_users(user_id, role, full_name, status, email, sections, person_id) values
 ('00000000-0000-0000-0000-0000000000b1','owner','Власниця','active','b1@test.invalid','{}',null),
 ('00000000-0000-0000-0000-0000000000b2','member','Офіс','active','b2@test.invalid','{}',9001),
 ('00000000-0000-0000-0000-0000000000b3','member','Завод','active','b3@test.invalid','{}',9002)
 on conflict (user_id) do update set role = excluded.role, status = excluded.status, person_id = excluded.person_id;
insert into auth.sessions(id, user_id, aal, created_at, updated_at, refreshed_at) select ('00000000-0000-0000-0000-0000000000' || x)::uuid, ('00000000-0000-0000-0000-0000000000' || x)::uuid, 'aal1', now(), now(), now() from unnest(array['b1','b2','b3']) x on conflict do nothing;
delete from app_private.sec_state where key = 'code_required';
create function pg_temp.me(u text) returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-0000000000' || u, 'role', 'authenticated', 'session_id', '00000000-0000-0000-0000-0000000000' || u, 'aal', 'aal1', 'amr', json_build_array(json_build_object('method','password','timestamp', extract(epoch from now())::bigint)))::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000' || u, true); end $$;
create function pg_temp.t(name text, got text, want text) returns void language sql as $$ insert into res(name, ok, got) values (name, got is not distinct from want, got) $$;
create function pg_temp.ts() returns text language sql security definer as $$ select coalesce(string_agg(employee_id || ':' || hours + night, ',' order by employee_id), '-') from public.timesheet $$;
create function pg_temp.sheet() returns text language sql as $$ select coalesce(string_agg(x->>'id', ',' order by x->>'id'), '-') from jsonb_array_elements(app_private.timesheet_month__raw((now() at time zone 'Europe/Kyiv')::date)->'staff') x $$;
grant execute on all functions in schema pg_temp to public;
select pg_temp.me('b1');
create temp table m0 as select date_trunc('month', now() at time zone 'Europe/Kyiv')::date d; grant all on m0 to public;
create function pg_temp.ved() returns text language sql as $$ with v as (select app_private.payroll_rows_file((select d from m0)) j) select coalesce(string_agg(x, ',' order by x), '-') from (select distinct r->>'e' x from v, jsonb_array_elements(case jsonb_typeof(j) when 'array' then j else j->'rows' end) r) q $$;
select pg_temp.t('до карточек: табель пуст', pg_temp.sheet() || pg_temp.ved(), '--');
insert into public.employees(id, full_name, dept, person_id, in_timesheet) overriding system value values (8001,'Лісова Марія Петрівна','Офис',9001,false),(8002,'Дубова Олена Іванівна','Производство',9002,true);
select pg_temp.t('карточка вне Табеля сама в Табель и Ведомость не входит', pg_temp.sheet() || '/' || pg_temp.ved(), '8002/8002');
-- смена началась до карточки (без employee_id), закрывается после
insert into public.office_shifts(user_id, employee_id, started_at) values ('00000000-0000-0000-0000-0000000000b2', null, now() - interval '3 hours'),('00000000-0000-0000-0000-0000000000b3', 8002, now() - interval '3 hours');
select pg_temp.me('b2'); select pg_temp.t('офис закончил день', public.office_shift_end('{}')->>'ok', 'true');
select pg_temp.me('b3'); select pg_temp.t('завод закончил день', public.office_shift_end('{}')->>'ok', 'true');
select pg_temp.me('b1');
select pg_temp.t('офис вне Табеля: часов в Табеле нет', pg_temp.sheet() || '/' || pg_temp.ved(), '8002/8002');
select pg_temp.t('завод: часы в Табеле есть', (select round(sum(hours + night))::text from public.timesheet where employee_id = 8002), '3');
select pg_temp.t('часы офиса видны в «Фотографии дня»', (select string_agg(round((x->>'h_min')::numeric / 60)::text, ',') from jsonb_array_elements(public.workday_board('{"period":"month"}')->'rows') x where x->>'emp_id' = '8001'), '3');
-- руководитель правит конец смены
insert into public.office_shifts(user_id, employee_id, started_at, lost) values ('00000000-0000-0000-0000-0000000000b2', 8001, (date_trunc('day', now() at time zone 'Europe/Kyiv') - interval '14 hours') at time zone 'Europe/Kyiv', true);
select pg_temp.t('правка смены руководителем', public.office_shift_fix(jsonb_build_object('id', (select max(id) from public.office_shifts where employee_id = 8001 and lost), 'end_time', '15:00'))->>'ok', 'true');
select pg_temp.t('после правки офиса в Табеле нет', (select count(*)::text from public.timesheet where employee_id = 8001), '0');
select (case when ok then 'PASS ' else 'FAIL ' end) || name || case when ok then '' else ' → ' || coalesce(got, 'null') end from res order by n;
select 'ИТОГО ' || count(*) filter (where ok) || ' из ' || count(*) from res;
rollback;

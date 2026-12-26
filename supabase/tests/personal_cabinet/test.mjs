import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const uid = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const [uOwner, uEmpA, uEmpB, uDir, uUnlinked, uBlocked, uHr] = [1, 2, 3, 4, 5, 6, 7].map(uid);
const co1 = '11111111-1111-1111-1111-111111111111';

let pass = 0, fail = 0;
const assert = (name, ok) => {
  if (ok) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name); }
};
const exec = (s) => db.exec(s);
const rows = async (s) => (await db.query(s)).rows;
const one = async (s) => (await rows(s))[0].x;
const acting = async (role, id, aal = 'true') => {
  await exec(`reset role; set test.uid='${id ?? ''}'; set test.aal='${aal}'; set role ${role}`);
};
const stop = async () => exec('reset role');
async function denied(name, fn, code = '42501') {
  try { await fn(); assert(name, false); }
  catch (e) { assert(name, e.code === code || String(e.message || '').includes('not_allowed') || String(e.message || '').includes('permission denied')); }
}

// Минимальная копия схемы Адоная (только для изолированного теста, без боевой базы)
await exec(`
create role anon;
create role authenticated;
create schema auth;
create schema app_private;
create schema storage;
grant usage on schema public, auth, app_private, storage to authenticated, anon;

create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.uid', true), '')::uuid
$$;

create table storage.buckets (
  id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]
);
create table storage.objects (
  id serial primary key, bucket_id text, name text
);
alter table storage.objects enable row level security;
create function storage.foldername(p text) returns text[] language sql immutable as $$
  select string_to_array(p, '/')
$$;

create table public.persons (
  id bigint primary key, full_name text not null, tax_id text unique
);
create table public.person_contacts (
  id bigserial primary key, person_id bigint, kind text, value text, created_at timestamptz default now()
);
create table public.app_users (
  user_id uuid primary key, status text, role text, full_name text, email text, phone text,
  person_id bigint references public.persons(id), is_director boolean default false
);
create table public.bank_companies (
  id uuid primary key, name text, tax_id text, tax_group text, active boolean default true
);
create table public.bank_connections (
  id serial primary key, company_id uuid, account text, created_at timestamptz default now()
);
create table public.counterparties (
  id bigint primary key, name text, code text, person_id bigint
);
create table public.counterparty_accounts (
  id serial primary key, counterparty_id bigint, iban text, main_manual boolean default false, ops int default 0
);
create table public.employees (
  id bigint primary key, full_name text, position text, company_id uuid, person_id bigint,
  tax_id text, iban text, contract_no text, contract_on date, counterparty_id bigint,
  hired_on date, fired_on date, is_fop boolean default false, card_net numeric default 0,
  in_timesheet boolean default true, esv_no_min boolean default false, sort int default 0
);
create table public.employee_rates (
  id serial primary key, employee_id bigint, from_month date, rate numeric
);
create table public.timesheet (
  employee_id bigint, day date, hours numeric default 0, night numeric default 0, primary key (employee_id, day)
);
create table public.payroll_sheets (
  id bigint primary key, month date unique, status text, sent_at timestamptz, approved_at timestamptz
);
create table public.payroll_settings (
  id int primary key, customer_id uuid, service text
);
create table public.bank_payroll_packets (
  reference text primary key, created_at timestamptz, finished_at timestamptz, status text, name text, company_id uuid
);
create table public.bank_payroll_records (
  id serial primary key, reference text, fio text, inn text, card_mask text, comment text,
  amount numeric, status text, error_code text, employee_id bigint, person_id bigint
);
create table public.cash_desks (id uuid primary key, name text);
create table public.cash_ops (
  id bigserial primary key, desk_id uuid, op_at timestamptz, doc_no int, onec_no text,
  direction text, kind text, amount numeric, counterparty_id bigint, purpose text, cancelled_at timestamptz
);
create table public.fleet_drivers (
  id bigint primary key, name text, employee_id bigint, km_rate numeric
);
create table public.fleet_shifts (
  id bigint primary key, no text, day date, status text, own boolean, driver_id bigint,
  started_at timestamptz, ended_at timestamptz, start_odo numeric, end_odo numeric
);
create table public.fleet_shift_stops (
  id serial primary key, shift_id bigint, done_at timestamptz
);
create table public.spend_requests (
  id bigserial primary key, created_by uuid, created_at timestamptz default now(), pay_by date,
  source_kind text, amount numeric, currency text, recipient_name text, purpose text, status text
);

-- Заглушки стандартных функций доступа и расчёта зарплаты Адоная
create function app_private.aal_ok() returns boolean language sql stable as $$
  select coalesce(current_setting('test.aal', true), 'true') = 'true'
$$;
create function app_private.me_active() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active') and app_private.aal_ok()
$$;
create function app_private.is_owner() returns boolean language sql stable security definer set search_path = '' as $$
  select app_private.me_active() and exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner')
$$;
create function app_private.is_director() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.is_director)
$$;
create function app_private.acc_view(p text) returns boolean language sql stable security definer set search_path = '' as $$
  select app_private.is_owner() or (auth.uid() = '${uHr}'::uuid and p in ('ref.staff', 'salary.sheet'))
$$;
create function app_private.acc_edit(p text) returns boolean language sql stable security definer set search_path = '' as $$
  select not coalesce(app_private.is_director(), false) and (app_private.is_owner() or (auth.uid() = '${uHr}'::uuid and p = 'ref.staff'))
$$;
create function app_private.emp_ok(p_emp bigint) returns boolean language sql stable security definer set search_path = '' as $$
  select app_private.is_owner() or (auth.uid() = '${uHr}'::uuid and p_emp = 101)
$$;
create function app_private.emp_rate(p_emp bigint, p_day date) returns numeric language sql stable security definer set search_path = '' as $$
  select r.rate from public.employee_rates r where r.employee_id = p_emp and r.from_month <= date_trunc('month', p_day)::date order by r.from_month desc limit 1
$$;
create function app_private.payroll_calc_of(m date) returns text language sql immutable as $$ select 'law'::text $$;
create function app_private.payroll_rules_of(m date) returns jsonb language sql immutable as $$
  select '{"pdfo":18,"vz":5,"esv":22,"night_k":1.2,"mzp":8000,"mzp_hour":48,"source":"ПКУ 2026"}'::jsonb
$$;
create function app_private.payroll_rows(m date) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when m = date '2026-12-01' then '[
    {"e":101,"full_name":"Иваненко Иван","position":"Водитель","hours":160,"night":16,"rate":120,"rate_gross":155.84,"base":24935.06,"night_pay":2992.21,"topup":0,"bonus":2597.40,"bonus_net":2000,"vacation":0,"vacation_net":0,"accrued":30524.67,"pdfo":5494.44,"vs":1526.23,"tax":7020.67,"esv":6715.43,"esv_min":false,"adv":8000,"adv_set":false,"fine":0,"paid_req":0,"rest":15504,"cost":37240.10,"fop":false,"split":true,"card":10000,"card_gross":12987.01,"fop_sum":13504},
    {"e":102,"full_name":"Петренко Пётр","position":"Оператор","hours":150,"night":0,"rate":100,"rate_gross":129.87,"base":19480.52,"night_pay":0,"topup":0,"bonus":0,"bonus_net":0,"vacation":0,"vacation_net":0,"accrued":19480.52,"pdfo":3506.49,"vs":974.03,"tax":4480.52,"esv":4285.71,"esv_min":false,"adv":7000,"adv_set":true,"fine":0,"paid_req":0,"rest":8000,"cost":23766.23,"fop":false,"split":false,"card":0,"card_gross":0,"fop_sum":0}
  ]'::jsonb else '[]'::jsonb end
$$;
create function app_private.fleet_balance(p_drv bigint) returns jsonb language sql stable as $$
  select case when p_drv = 501 then '{"issued":5000,"returned":1000,"reported":2500,"open":1500}'::jsonb else '{"open":0}'::jsonb end
$$;
create function app_private.fleet_advances_json(p_drv bigint) returns jsonb language sql stable as $$
  select jsonb_build_object('total', app_private.fleet_balance(p_drv), 'ops', '[{"id":1,"at":"2026-12-10T10:00:00Z","doc":"42","amount":5000,"closed":3500,"open":1500}]'::jsonb)
$$;

-- Тестовые данные (выдуманные)
insert into public.bank_companies values ('${co1}', 'ТОВ Адонай Тест', '12345678', '3', true);
insert into public.bank_connections (company_id, account) values ('${co1}', 'UA111111111111111111111111111');
insert into public.payroll_settings values (1, '${co1}', 'Послуги з перевезення');
insert into public.persons values (10, 'Иваненко Иван', '1111111111'), (20, 'Петренко Пётр', '2222222222'), (30, 'Оля Владелец', '3333333333');
insert into public.person_contacts (person_id, kind, value) values (10, 'phone', '+380501111111');
insert into public.app_users values
  ('${uOwner}', 'active', 'owner', 'Оля', 'owner@test', null, 30, false),
  ('${uEmpA}', 'active', 'member', 'Иван', 'ivan@test', null, 10, false),
  ('${uEmpB}', 'active', 'member', 'Пётр', 'petr@test', null, 20, false),
  ('${uDir}', 'active', 'member', 'Директор', 'dir@test', null, 10, true),
  ('${uUnlinked}', 'active', 'member', 'Новый', 'new@test', null, null, false),
  ('${uBlocked}', 'blocked', 'member', 'Заблокирован', 'blk@test', null, 10, false),
  ('${uHr}', 'active', 'member', 'Бухгалтер', 'hr@test', null, null, false);
insert into public.counterparties values (301, 'Иваненко Иван', '1111111111', 10);
insert into public.employees values
  (101, 'Иваненко Иван', 'Водитель', '${co1}', 10, '1111111111', 'UA222222222222222222222222222', '12/2026', '2026-01-15', 301, '2025-05-01', null, false, 10000, true, false, 1),
  (102, 'Петренко Пётр', 'Оператор', '${co1}', 20, '2222222222', null, null, null, null, '2025-06-01', null, false, 0, true, false, 2);
insert into public.employee_rates (employee_id, from_month, rate) values (101, '2026-01-01', 100), (101, '2026-10-01', 120), (102, '2026-01-01', 100);
insert into public.timesheet values (101, '2026-12-10', 10, 2), (102, '2026-12-10', 8, 0);
insert into public.payroll_sheets values (7, '2026-12-01', 'draft', null, null);
insert into public.fleet_drivers values (501, 'Иваненко', 101, 2.5);
insert into public.fleet_shifts values (901, 'ПЛ-10', '2026-12-10', 'accepted', true, 501, '2026-12-10 08:00+02', '2026-12-10 23:00+02', 10000, 10200);
insert into public.fleet_shift_stops (shift_id, done_at) values (901, '2026-12-10 12:00+02');
insert into public.bank_payroll_packets values ('PKT1', '2026-12-16 10:00+02', '2026-12-16 10:05+02', 'F', 'Аванс грудень', '${co1}');
insert into public.bank_payroll_records (reference, fio, inn, card_mask, comment, amount, status, error_code, employee_id, person_id) values
  ('PKT1', 'Иваненко И.', '1111111111', '4149****1111', 'Аванс', 8000, 'OK', null, 101, 10),
  ('PKT1', 'Петренко П.', '2222222222', '4149****2222', 'Аванс', 7000, 'OK', null, 102, 20);
insert into public.cash_desks values ('22222222-2222-2222-2222-222222222222', 'Главная касса');
insert into public.cash_ops (desk_id, op_at, doc_no, direction, kind, amount, counterparty_id, purpose) values
  ('22222222-2222-2222-2222-222222222222', '2026-12-12 14:00+02', 55, 'out', 'accountable', 5000, 301, 'На топливо');
insert into public.spend_requests (created_by, source_kind, amount, currency, recipient_name, purpose, status) values
  ('${uEmpA}', 'cash', 1200, 'UAH', 'АЗС', 'Топливо', 'pending'),
  ('${uEmpB}', 'cash', 9999, 'UAH', 'Чужая', 'Секрет', 'pending');
`);

// Установка миграции Личного кабинета
await exec(await readFile(new URL('../../ops/personal_cabinet/install.sql', import.meta.url), 'utf8'));

// 1. Сотрудник А видит только свои данные (черновик, налоги+ЕСВ, табель, рейсы, Приват, акты ФОП, подотчёт)
await acting('authenticated', uEmpA);
const ovA = await one('select public.cabinet_overview() as x');
assert('Employee A linked & not preview', ovA.linked === true && ovA.preview === false && ovA.person.id === 10);
assert('Employee A has rate history & fleet advance open', ovA.employees.length === 1 && ovA.employees[0].rates.length === 2 && Number(ovA.advance_open) === 1500);
assert('Employee A spend_open counts only own requests', ovA.spend_open === 1);

const mA = await one(`select public.cabinet_month('2026-12-01') as x`);
assert('Draft sheet visible to employee with status=draft', mA.sheet.status === 'draft' && mA.payroll.length === 1 && mA.payroll[0].e === 101);
assert('Payroll includes PDFO, VZ, ESV & employer cost', Number(mA.payroll[0].pdfo) > 0 && Number(mA.payroll[0].vs) > 0 && Number(mA.payroll[0].esv) > 0 && Number(mA.payroll[0].cost) > 0);
assert('Timesheet has only Employee A hours', mA.timesheet.length === 1 && Number(mA.timesheet[0].hours) === 10 && Number(mA.timesheet[0].night) === 2);
assert('Fleet km pay & trips calculated for driver', Number(mA.km['101'].km) === 200 && Number(mA.km['101'].sum) === 500 && mA.fleet_trips['10'].length === 1);
assert('PrivatBank payouts filtered strictly to Employee A', mA.bank_payouts.length === 1 && Number(mA.bank_payouts[0].amount) === 8000);
assert('FOP Act generated for split employee', mA.acts.length === 1 && Number(mA.acts[0].sum) === 13504 && mA.acts[0].split === true);

const advA = await one('select public.cabinet_advances() as x');
assert('Advances show fleet + cash + own spend only', advA.fleet.length === 1 && advA.cash.length === 1 && advA.spend.length === 1 && advA.spend[0].recipient_name === 'АЗС');

// 2. Изоляция: Сотрудник А НЕ может смотреть чужой кабинет (p_as_person) или inbox или сырые таблицы
await denied('Employee A cannot preview Employee B', () => one('select public.cabinet_overview(20) as x'));
await denied('Employee A cannot call cabinet_month for Employee B', () => one(`select public.cabinet_month('2026-12-01', 20) as x`));
await denied('Employee A cannot call cabinet_inbox', () => one('select public.cabinet_inbox() as x'));
await denied('Employee A cannot read employee_documents directly', () => rows('select * from public.employee_documents'));
await denied('Employee A cannot read cabinet_questions directly', () => rows('select * from public.cabinet_questions'));

// 3. Загрузка документов сотрудником + защита пути + проверка и запрет удаления проверенного
const savedDoc = await one(`select public.cabinet_doc_save('{"kind":"passport","title":"Паспорт стр 1","file_path":"10/123_pass.jpg","file_name":"pass.jpg","file_size":1024,"file_mime":"image/jpeg"}'::jsonb) as x`);
assert('Employee A uploads own passport -> pending', savedDoc.id > 0 && savedDoc.status === 'pending');

await denied('Employee A cannot attach path from another person folder', () =>
  one(`select public.cabinet_doc_save('{"kind":"passport","title":"Чужой","file_path":"20/999.jpg","file_name":"x.jpg"}'::jsonb) as x`), '22023');
await denied('Employee A cannot upload for Employee B', () =>
  one(`select public.cabinet_doc_save('{"person_id":20,"kind":"passport","title":"Чужой","file_path":"20/999.jpg","file_name":"x.jpg"}'::jsonb) as x`));
await denied('Employee A cannot self-verify own doc', () =>
  one(`select public.cabinet_doc_verify('{"id":${savedDoc.id},"status":"verified"}'::jsonb) as x`));

// Storage helpers
assert('Storage allows A to read/upload folder 10, denies folder 20',
  (await one('select app_private.cabinet_doc_can_read(10) as x')) === true &&
  (await one('select app_private.cabinet_doc_can_read(20) as x')) === false &&
  (await one('select app_private.cabinet_doc_can_upload(10) as x')) === true &&
  (await one('select app_private.cabinet_doc_can_upload(20) as x')) === false);

// Сотрудник Б не видит документы А и не может их удалить
await acting('authenticated', uEmpB);
const docsB = await one('select public.cabinet_docs() as x');
assert('Employee B sees zero docs of Employee A', docsB.docs.length === 0);
await denied('Employee B cannot delete Employee A doc', () => one(`select public.cabinet_doc_delete(${savedDoc.id}) as x`));
const mB = await one(`select public.cabinet_month('2026-12-01') as x`);
assert('Employee B sees only own payroll & PrivatBank row', mB.payroll.length === 1 && mB.payroll[0].e === 102 && mB.bank_payouts.length === 1 && Number(mB.bank_payouts[0].amount) === 7000);

// 4. HR / владелец подтверждает документ -> сотрудник больше не может его удалить
await acting('authenticated', uHr);
const hrDocs = await one('select public.cabinet_staff_docs(101) as x');
assert('HR sees pending doc of allowed employee 101', hrDocs.docs.length === 1 && hrDocs.can_verify === true && hrDocs.can_preview === false);
await denied('HR cannot access docs of disallowed employee 102', () => one('select public.cabinet_staff_docs(102) as x'));
const verRes = await one(`select public.cabinet_doc_verify('{"id":${savedDoc.id},"status":"verified"}'::jsonb) as x`);
assert('HR verifies Employee A doc', verRes.status === 'verified');

await acting('authenticated', uEmpA);
await denied('Employee A cannot delete verified doc', () => one(`select public.cabinet_doc_delete(${savedDoc.id}) as x`));
assert('Storage denies A deleting verified doc path', (await one(`select app_private.cabinet_doc_can_delete('10/123_pass.jpg') as x`)) === false);

// А второй (pending) документ сотрудник может удалить сам
const doc2 = await one(`select public.cabinet_doc_save('{"kind":"medbook","title":"Медкнижка","expires_on":"2026-12-30","file_path":"10/456_med.jpg","file_name":"med.jpg"}'::jsonb) as x`);
const delPath = await one(`select public.cabinet_doc_delete(${doc2.id}) as x`);
assert('Employee A can delete own pending doc', delPath === '10/456_med.jpg');

// 5. Вопросы по расчёту и ответ владельца + режим предпросмотра владельца
const q1 = await one(`select public.cabinet_question_add('{"topic":"timesheet","month":"2026-12-01","message":"Проверьте 10 декабря, было 12 часов"}'::jsonb) as x`);
assert('Employee A submits question', q1.id > 0 && q1.status === 'open');

await acting('authenticated', uOwner);
const ib = await one('select public.cabinet_inbox() as x');
assert('Owner inbox shows open question', ib.open_questions.length === 1 && ib.open_questions[0].person_id === 10);
const rep = await one(`select public.cabinet_question_reply('{"id":${q1.id},"reply":"Исправили в табеле, проверьте"}'::jsonb) as x`);
assert('Owner replies to question', rep.status === 'answered');
const prevA = await one('select public.cabinet_overview(10) as x');
assert('Owner can preview Employee A cabinet', prevA.preview === true && prevA.person.id === 10);

await acting('authenticated', uEmpA);
const qListA = await one('select public.cabinet_questions() as x');
assert('Employee A sees owner reply', qListA.items.length === 1 && qListA.items[0].reply.includes('Исправили'));

// 6. Директор (read-only), непривязанный, заблокированный, без MFA, anon
await acting('authenticated', uDir);
const dirOv = await one('select public.cabinet_overview() as x');
assert('Director can view own cabinet', dirOv.linked === true && dirOv.is_director === true);
await denied('Director cannot upload doc (read-only)', () =>
  one(`select public.cabinet_doc_save('{"kind":"other","title":"Test","file_path":"10/dir.jpg","file_name":"d.jpg"}'::jsonb) as x`));
await denied('Director cannot submit question (read-only)', () =>
  one(`select public.cabinet_question_add('{"topic":"other","message":"Тест директора"}'::jsonb) as x`));

await acting('authenticated', uUnlinked);
const unl = await one('select public.cabinet_overview() as x');
assert('Unlinked user gets linked=false cleanly', unl.linked === false && unl.person === null);

await acting('authenticated', uEmpA, 'false');
await denied('MFA gate blocks user when aal_ok=false', () => one('select public.cabinet_overview() as x'));

await acting('authenticated', uBlocked);
await denied('Blocked user denied', () => one('select public.cabinet_overview() as x'));

await acting('anon', null);
await denied('Anonymous user denied', () => one('select public.cabinet_overview() as x'));

// 7. Откат удаляет только объекты Личного кабинета
await stop();
await exec(await readFile(new URL('../../ops/personal_cabinet/rollback.sql', import.meta.url), 'utf8'));
const rb = (await rows(`select
  to_regclass('public.employee_documents') is null as docs_gone,
  to_regclass('public.cabinet_questions') is null as q_gone,
  to_regclass('public.employees') is not null as emp_ok,
  (select count(*)::int from public.employees) as emp_cnt`))[0];
assert('Rollback removes only cabinet tables and keeps employees intact', rb.docs_gone && rb.q_gone && rb.emp_ok && rb.emp_cnt === 2);

console.log(`${pass}/${pass + fail} PASS`);
await db.close();
process.exitCode = fail ? 1 : 0;

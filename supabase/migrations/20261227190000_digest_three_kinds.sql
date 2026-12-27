-- Три вида утренних писем в одной очереди: сводка (digest), замечания заводу (milk), «Аудит бухгалтерии» (buh_audit). Замечание Дота 27.12.2026.
-- Было: очередь не принимала buh_audit, и из-за одной этой ошибки не готовились и остальные два вида.
-- Стало: свой вид и человек у каждой строки; письмо аудита только тому, у кого есть подтверждённый вход и права, права проверяются ещё раз перед отправкой;
-- сбой одного вида записывается и другим не мешает. Права людей не меняются, рассылка не включается, писем миграция не создаёт.
-- Откат: supabase/ops/digest_kinds/rollback.sql
begin;
insert into app_private.fn_snapshot(tag, fn, def)
select 'digest_kinds_20261227', p.oid::regprocedure, pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where not exists (select 1 from app_private.fn_snapshot where tag = 'digest_kinds_20261227') and (n.nspname, p.proname) in (('app_private','digest_prepare'),('app_private','digest_next'),('app_private','digest_result'),('app_private','digest_delivery'),('public','digest_status'),
   ('app_private','buh_audit_digest_prepare'),('app_private','buh_audit_digest_next'),('app_private','buh_audit_mail_build'),('public','buh_srv_mail_build'),('public','buh_srv_digest_targets'))
on conflict (tag, fn) do nothing;

-- 1. Очередь: вид письма и человек. Один человек, один день, один вид — одно письмо
alter table app_private.digest_outbox drop constraint if exists digest_outbox_kind;
alter table app_private.digest_outbox add constraint digest_outbox_kind check (kind in ('digest', 'buh_audit') and user_id is not null or kind = 'milk' and user_id is null);
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'app_private.digest_outbox'::regclass and conname = 'digest_outbox_kind_user_day_key') then
    alter table app_private.digest_outbox add constraint digest_outbox_kind_user_day_key unique (kind, user_id, day); end if;
end $$;
alter table app_private.digest_outbox drop constraint if exists digest_outbox_user_id_day_key;   -- сводка за вчера и аудит за сегодня одному человеку не должны вытеснять друг друга

-- 2. Сбои по видам: только вид, шаг и код, без адресов и текста
create table if not exists app_private.digest_faults (day date not null, kind text not null, step text not null, code text not null, n integer not null default 1, last_at timestamptz not null default now(), primary key (day, kind, step, code));
alter table app_private.digest_faults enable row level security;
revoke all on app_private.digest_faults from public, anon, authenticated, service_role;
create or replace function app_private.digest_fault(p_kind text, p_step text, p_code text, p_now timestamptz) returns void language sql security definer set search_path = '' as $$
  insert into app_private.digest_faults(day, kind, step, code, last_at) values ((p_now at time zone 'Europe/Kyiv')::date, p_kind, p_step, left(regexp_replace(coalesce(p_code, ''), '[^a-zA-Z0-9_.-]', '', 'g'), 40), p_now)
  on conflict (day, kind, step, code) do update set n = app_private.digest_faults.n + 1, last_at = excluded.last_at $$;

-- 3. Кому можно письмо аудита и что в нём показать
create or replace function app_private.buh_audit_block(u uuid) returns text language plpgsql stable security definer set search_path = '' as $$
declare why text;
begin
  if u is null then return 'not_active'; end if;                        -- адрес назначен, но входа на сайт у человека нет
  why := app_private.digest_block(u);                                   -- вход включён, почта подтверждена и та же, не уволен, не отписан, адрес не возвращал, рассылка ему разрешена
  if why is not null then return why; end if;
  if not exists (select 1 from public.buh_accountants b join public.app_users a on a.user_id = b.user_id and lower(btrim(a.email)) = lower(btrim(b.email)) where b.user_id = u) then return 'email_mismatch'; end if;
  if not exists (select 1 from public.buh_accountants b where b.user_id = u and b.digest_enabled) then return 'unsubscribed'; end if;
  if not (app_private.dg_view(u, 'acc.ledger') or app_private.dg_view(u, 'acc.rules') or app_private.dg_view(u, 'acc.reports') or app_private.dg_view(u, 'bank.journal')) then return 'no_rights'; end if;   -- как вход в «Задачи и решения»
  return null;
end $$;
create or replace function app_private.buh_audit_user(p_email text) returns uuid language sql stable security definer set search_path = '' as $$
  select b.user_id from public.buh_accountants b join public.app_users a on a.user_id = b.user_id and lower(btrim(a.email)) = lower(btrim(b.email)) where lower(btrim(b.email)) = lower(btrim(p_email)) limit 1 $$;
-- вопрос аудита в письме: организация человека и раздел, из которого взята цифра. Общие вопросы считаются по всем организациям сразу, поэтому только тем, у кого открыты все
create or replace function app_private.buh_issue_ok(u uuid, p_key text, p_company uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select app_private.dg_owner(u) or (
    case when p_company is not null then p_company = any (app_private.dg_cos(u))
         else exists (select 1 from public.app_users a join public.user_scope s on s.user_id = a.user_id where a.user_id = u and a.status = 'active' and s.kind = 'company' and s.ref = '*') end
    and case split_part(p_key, ':', 1)
      when 'fop_limit' then app_private.dg_view(u, 'bank.journal') when 'fop_tax' then app_private.dg_view(u, 'bank.journal') when 'bank_token' then app_private.dg_view(u, 'bank.journal')
      when 'recon_diff' then app_private.dg_view(u, 'bank.recon') when 'payroll_4df' then app_private.dg_view(u, 'salary.sheet') when 'gl_seq' then app_private.dg_view(u, 'acc.ledger')
      when 'bank_cash' then app_private.dg_view(u, 'bank.journal') and app_private.dg_view(u, 'cash.journal') and exists (select 1 from public.user_scope s where s.user_id = u and s.kind = 'desk' and s.ref = '*')
      else app_private.dg_view(u, 'acc.ledger') or app_private.dg_view(u, 'acc.rules') or app_private.dg_view(u, 'acc.reports') end) $$;

-- Текст письма прежний (v210), добавлен только отбор по человеку. u = null — предпросмотр на сайте, как раньше
create or replace function app_private.buh_audit_mail_make(p_email text, p_now timestamptz, u uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_today date := (p_now at time zone 'Europe/Kyiv')::date;
  v_acc record;
  v_lines text[] := array[]::text[];
  v_cnt integer := 0;
  v_crit integer := 0;
  v_overdue integer := 0;
  v_no_answer integer := 0;
  r record;
begin
  perform app_private.buh_audit_issues_sync(to_char(v_today, 'YYYY-MM'));

  select * into v_acc from public.buh_accountants where lower(email) = v_email;
  if v_acc.email is null then return null; end if;

  v_lines := array_append(v_lines, 'Доброе утро, ' || v_acc.full_name || '!');
  v_lines := array_append(v_lines, 'Утренняя сводка аудита бухгалтерии «Адонай» за ' || to_char(v_today, 'DD.MM.YYYY') || ' (' || v_acc.scope_label || ').');
  v_lines := array_append(v_lines, '');

  for r in
    select *
    from public.buh_audit_issues
    where lower(assignee_email) = v_email
      and is_active
      and status <> 'verified'
      and (u is null or app_private.buh_issue_ok(u, issue_key, company_id))   -- письмо человеку: только то, что ему открыто
    order by
      case sev when 'crit' then 0 else 1 end,
      case when due_date is not null and due_date < v_today then 0 when due_date is null then 1 else 2 end,
      id
  loop
    v_cnt := v_cnt + 1;
    if r.sev = 'crit' then v_crit := v_crit + 1; end if;
    if r.due_date is not null and r.due_date < v_today and r.status <> 'resolved' then v_overdue := v_overdue + 1; end if;
    if coalesce(btrim(r.solution_text), '') = '' or r.due_date is null then v_no_answer := v_no_answer + 1; end if;

    v_lines := array_append(
      v_lines,
      (case when r.sev = 'crit' then '🔴 [СРОЧНО] ' else '🟡 [ПРОВЕРИТЬ] ' end) || r.title
    );
    if r.detail <> '' then
      v_lines := array_append(v_lines, '   Что найдено: ' || r.detail);
    end if;
    if coalesce(btrim(r.solution_text), '') <> '' then
      v_lines := array_append(v_lines, '   Ваше решение: ' || r.solution_text || coalesce(' · Срок: ' || to_char(r.due_date, 'DD.MM.YYYY'), ' · Срок не указан'));
    else
      v_lines := array_append(v_lines, '   ⚠ Ждём ваш ответ: зайдите на сайт, напишите решение и поставьте срок исправления.');
    end if;
    v_lines := array_append(v_lines, '');
  end loop;

  if v_cnt = 0 then
    v_lines := array_append(v_lines, '🟢 На сегодня открытых замечаний по вашим организациям нет — всё под контролем!');
    v_lines := array_append(v_lines, '');
  end if;

  v_lines := array_append(v_lines, '👉 Открыть раздел «Аудит бухгалтерии → Задачи и решения», написать решение и указать сроки:');
  v_lines := array_append(v_lines, 'https://lyolyaola.github.io/adonai/#/buhaudit/team');
  v_lines := array_append(v_lines, '');
  v_lines := array_append(v_lines, '— Автоматический аудит бухгалтерии Адонай');

  return jsonb_build_object(
    'to', v_acc.email,
    'name', v_acc.full_name,
    'n', v_cnt,
    'crit', v_crit,
    'overdue', v_overdue,
    'no_answer', v_no_answer,
    'subject', 'Адонай · Утренний аудит (' || v_acc.scope_label || ') ' || to_char(v_today, 'DD.MM') || ': ' || v_cnt || ' вопросов' || (case when v_crit > 0 then ' (срочных: ' || v_crit || ')' else '' end),
    'text', array_to_string(v_lines, E'\n')
  );
end $$;
create or replace function app_private.buh_audit_mail_build(p_email text, p_now timestamptz default now()) returns jsonb language sql security definer set search_path = '' as $$ select app_private.buh_audit_mail_make(p_email, p_now, null) $$;

-- 4. Письма аудита: подготовка и выдача отправителю
create or replace function app_private.buh_audit_digest_prepare(p_now timestamptz default now()) returns integer language plpgsql security definer set search_path = '' as $$
declare s app_private.digest_settings; k date := (p_now at time zone 'Europe/Kyiv')::date; tm time := (p_now at time zone 'Europe/Kyiv')::time; n int;
begin
  select * into s from app_private.digest_settings where id = 1;
  if not s.enabled or tm < s.send_from or tm >= s.send_to or not exists (select 1 from public.buh_accountants b where app_private.buh_audit_block(b.user_id) is null) then return 0; end if;
  perform app_private.buh_audit_issues_sync(to_char(k, 'YYYY-MM'));
  with x as (insert into app_private.digest_outbox(kind, user_id, day, addr_hash, rights_hash, next_try_at)
    select distinct 'buh_audit', b.user_id, k, app_private.dg_addr_hash(b.user_id), app_private.dg_rights_hash(b.user_id), p_now from public.buh_accountants b
     where app_private.buh_audit_block(b.user_id) is null
       and exists (select 1 from public.buh_audit_issues i where lower(i.assignee_email) = lower(b.email) and i.is_active and i.status <> 'verified' and app_private.buh_issue_ok(b.user_id, i.issue_key, i.company_id))
    on conflict do nothing returning id)
  select count(app_private.digest_ev(id, 'queued')) into n from x;
  return n;
end $$;
-- одна строка очереди -> письмо или причина, почему его нет. Права, адрес и вопросы берутся заново в эту минуту
create or replace function app_private.buh_audit_take(p_id bigint, p_now timestamptz) returns jsonb language plpgsql security definer set search_path = '' as $$
declare b app_private.digest_outbox; why text; m jsonb; rh text; v_to text;
begin
  select * into b from app_private.digest_outbox where id = p_id and kind = 'buh_audit' for update;
  why := app_private.buh_audit_block(b.user_id);
  if why is null and app_private.dg_addr_hash(b.user_id) is distinct from b.addr_hash then why := 'address_changed'; end if;
  if why is null then
    rh := app_private.dg_rights_hash(b.user_id);
    if rh is distinct from b.rights_hash then perform app_private.digest_ev(b.id, 'rights_changed'); end if;
    select lower(btrim(a.email)) into v_to from public.app_users a where a.user_id = b.user_id;
    begin
      m := app_private.buh_audit_mail_make(v_to, p_now, b.user_id);
      if coalesce((m->>'n')::int, 0) = 0 then why := 'empty'; end if;
    exception when others then why := 'error'; perform app_private.digest_fault('buh_audit', 'letter', sqlstate, p_now); end;
  end if;
  if why is not null then
    update app_private.digest_outbox set status = 'skipped', reason = why, updated_at = p_now where id = b.id;
    perform app_private.digest_ev(b.id, 'skipped', why);
    return jsonb_build_object('skip', why);
  end if;
  update app_private.digest_outbox set status = 'sending', reason = null, tries = tries + 1, lease_until = p_now + interval '10 minutes', rights_hash = rh, lang = 'ru', items = (m->>'n')::int, updated_at = p_now where id = b.id;
  insert into app_private.digest_events(outbox_id, at, ev) values (b.id, p_now, 'sending');
  update public.buh_accountants set last_digest_at = p_now, last_digest_status = 'sending' where user_id = b.user_id;
  return jsonb_build_object('id', b.id, 'key', 'buh-audit-' || b.id, 'to', v_to, 'lang', 'ru', 'mail', jsonb_build_object('subject', m->>'subject', 'text', m->>'text'));
end $$;
create or replace function app_private.buh_audit_digest_next(p_now timestamptz default now()) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s app_private.digest_settings; k date := (p_now at time zone 'Europe/Kyiv')::date; tm time := (p_now at time zone 'Europe/Kyiv')::time; r jsonb; v_id bigint; n int;
begin
  select * into s from app_private.digest_settings where id = 1;
  with x as (update app_private.digest_outbox set status = case when tries > 0 then 'failed' else 'skipped' end, reason = 'too_late', updated_at = p_now
              where kind = 'buh_audit' and status = 'queued' and (day < k or tm >= s.send_to) returning id)
  select count(app_private.digest_ev(id, 'stopped', 'too_late')) into n from x;
  if not s.enabled or tm < s.send_from or tm >= s.send_to
     or (select count(*) from app_private.digest_events e where e.ev = 'sending' and e.at >= k::timestamp at time zone 'Europe/Kyiv') >= s.daily_limit then return null; end if;
  loop
    select id into v_id from app_private.digest_outbox where kind = 'buh_audit' and status = 'queued' and next_try_at <= p_now and day = k order by next_try_at, id limit 1 for update skip locked;
    if v_id is null then return null; end if;
    r := app_private.buh_audit_take(v_id, p_now);
    if r ? 'id' then return r; end if;
  end loop;
end $$;

-- 5. Кнопка «Отправить на почту сейчас»: та же строка очереди и те же проверки, поэтому второго письма за день не будет
create or replace function public.buh_srv_digest_claim(p_email text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app_private.buh_audit_user(p_email); k date := (now() at time zone 'Europe/Kyiv')::date; why text; b app_private.digest_outbox; r jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('adonai_digest'));
  if not (select enabled from app_private.digest_settings where id = 1) then return jsonb_build_object('skip', 'off'); end if;
  why := app_private.buh_audit_block(u);
  if why is not null then return jsonb_build_object('skip', why); end if;
  select * into b from app_private.digest_outbox where kind = 'buh_audit' and user_id = u and day = k for update;
  if b.status in ('sending', 'sent', 'delivered', 'bounced', 'unknown') then return jsonb_build_object('skip', 'already'); end if;
  if b.id is null then
    insert into app_private.digest_outbox(kind, user_id, day, addr_hash, rights_hash) values ('buh_audit', u, k, app_private.dg_addr_hash(u), app_private.dg_rights_hash(u)) returning * into b;
    perform app_private.digest_ev(b.id, 'queued', 'button');
  else update app_private.digest_outbox set status = 'queued', reason = null, addr_hash = app_private.dg_addr_hash(u), updated_at = now() where id = b.id; end if;
  return app_private.buh_audit_take(b.id, now());
end $$;
create or replace function public.buh_srv_digest_targets() returns jsonb language sql security definer set search_path = '' as $$
  select coalesce(jsonb_agg(lower(btrim(b.email)) order by b.email), '[]'::jsonb) from public.buh_accountants b where app_private.buh_audit_user(b.email) = b.user_id and app_private.buh_audit_block(b.user_id) is null $$;
-- прежняя выдача текста для этой кнопки: до выкладки новой функции buh-team письмо без входа и прав тоже не соберётся
create or replace function public.buh_srv_mail_build(p_email text) returns jsonb language sql security definer set search_path = '' as $$
  select app_private.buh_audit_mail_make(p_email, now(), app_private.buh_audit_user(p_email)) where app_private.buh_audit_block(app_private.buh_audit_user(p_email)) is null and (select enabled from app_private.digest_settings where id = 1) $$;

-- 6. Общая подготовка и выдача: каждый вид отдельно
create or replace function app_private.digest_prepare(p_now timestamptz default now()) returns integer language plpgsql security definer set search_path = '' as $$
declare s app_private.digest_settings; tm time := (p_now at time zone 'Europe/Kyiv')::time; n int := 0; n2 int := 0;
begin
  begin perform app_private.milk_note_prepare(p_now); exception when others then perform app_private.digest_fault('milk', 'prepare', sqlstate, p_now); end;
  begin n2 := app_private.buh_audit_digest_prepare(p_now); exception when others then n2 := 0; perform app_private.digest_fault('buh_audit', 'prepare', sqlstate, p_now); end;
  select * into s from app_private.digest_settings where id = 1;
  if not s.enabled or tm < s.send_from or tm >= s.send_to then return coalesce(n2, 0); end if;
  begin
    with x as (insert into app_private.digest_outbox(user_id, day, addr_hash, rights_hash, next_try_at)
      select a.user_id, (p_now at time zone 'Europe/Kyiv')::date - 1, app_private.dg_addr_hash(a.user_id), app_private.dg_rights_hash(a.user_id), p_now
        from public.app_users a where a.status = 'active' and app_private.digest_block(a.user_id) is null
      on conflict (kind, user_id, day) do nothing returning id)
    select count(app_private.digest_ev(id, 'queued')) into n from x;
  exception when others then n := 0; perform app_private.digest_fault('digest', 'prepare', sqlstate, p_now); end;
  return coalesce(n, 0) + coalesce(n2, 0);
end $$;
CREATE OR REPLACE FUNCTION app_private.digest_next(p_now timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s app_private.digest_settings; b app_private.digest_outbox; k date := (p_now at time zone 'Europe/Kyiv')::date; tm time := (p_now at time zone 'Europe/Kyiv')::time; why text; d jsonb; v_lang text; v_mail text; rh text; n int;
begin
  perform pg_advisory_xact_lock(hashtext('adonai_digest'));
  select * into s from app_private.digest_settings where id = 1;
  with x as (update app_private.digest_outbox set status = 'unknown', reason = 'no_answer', updated_at = p_now where status = 'sending' and lease_until < p_now returning id)
  select count(app_private.digest_ev(id, 'unknown', 'no_answer')) into n from x;
  begin if app_private.milk_note_on() then d := app_private.milk_note_next(p_now); end if;
  exception when others then d := null; perform app_private.digest_fault('milk', 'letter', sqlstate, p_now); end;
  if d is not null then return d; end if;
  begin d := app_private.buh_audit_digest_next(p_now);
  exception when others then d := null; perform app_private.digest_fault('buh_audit', 'letter', sqlstate, p_now); end;
  if d is not null then return d; end if;
  if not s.enabled then return null; end if;
  with x as (update app_private.digest_outbox set status = case when tries > 0 then 'failed' else 'skipped' end, reason = 'too_late', updated_at = p_now
              where kind = 'digest' and status = 'queued' and (day < k - 1 or tm >= s.send_to) returning id)
  select count(app_private.digest_ev(id, 'stopped', 'too_late')) into n from x;
  if tm < s.send_from or tm >= s.send_to then return null; end if;
  if (select count(*) from app_private.digest_events e where e.ev = 'sending' and e.at >= k::timestamp at time zone 'Europe/Kyiv') >= s.daily_limit then return jsonb_build_object('stop', 'daily_limit'); end if;
  loop
    select * into b from app_private.digest_outbox where kind = 'digest' and status = 'queued' and next_try_at <= p_now and day = k - 1 order by next_try_at, id limit 1 for update skip locked;
    if b.id is null then return null; end if;
    why := app_private.digest_block(b.user_id);
    if why is null and app_private.dg_addr_hash(b.user_id) is distinct from b.addr_hash then why := 'address_changed'; end if;
    if why is null then
      rh := app_private.dg_rights_hash(b.user_id);
      if rh is distinct from b.rights_hash then perform app_private.digest_ev(b.id, 'rights_changed'); end if;
      begin d := app_private.digest_data(b.user_id, b.day, p_now);
      exception when others then why := 'error'; perform app_private.digest_fault('digest', 'letter', sqlstate, p_now); end;   -- сбой у одного человека не держит остальных
      if why is not null then null;
      elsif d is null then why := 'not_active';
      elsif jsonb_array_length(d->'y') + jsonb_array_length(d->'a') + jsonb_array_length(d->'n') = 0 and not s.send_empty then why := 'empty'; end if;
    end if;
    if why is not null then
      update app_private.digest_outbox set status = 'skipped', reason = why, updated_at = p_now where id = b.id;
      perform app_private.digest_ev(b.id, 'skipped', why); continue;
    end if;
    select coalesce(nullif(a.lang, ''), 'ru'), btrim(a.email) into v_lang, v_mail from public.app_users a where a.user_id = b.user_id;
    if v_lang not in ('ru', 'uk', 'en') then v_lang := 'ru'; end if;
    update app_private.digest_outbox set status = 'sending', tries = tries + 1, lease_until = p_now + interval '10 minutes', rights_hash = rh, lang = v_lang,
      items = jsonb_array_length(d->'y') + jsonb_array_length(d->'a') + jsonb_array_length(d->'n'), updated_at = p_now where id = b.id;
    insert into app_private.digest_events(outbox_id, at, ev) values (b.id, p_now, 'sending');
    return jsonb_build_object('id', b.id, 'key', 'digest-' || b.id, 'to', v_mail, 'lang', v_lang, 'data', d);
  end loop;
end $function$;
CREATE OR REPLACE FUNCTION app_private.digest_result(p_id bigint, p_result text, p_provider_id text DEFAULT NULL::text, p_code text DEFAULT NULL::text, p_now timestamp with time zone DEFAULT now())
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b app_private.digest_outbox; mx int := (select max_tries from app_private.digest_settings where id = 1); st text;
begin
  select * into b from app_private.digest_outbox where id = p_id for update;
  if b.id is null or p_result not in ('sent', 'temp', 'perm', 'wait', 'unknown') then raise exception using errcode = '22023', message = 'bad_result'; end if;
  if not (b.status = 'sending' or b.status = 'unknown' and p_result = 'sent') then return b.status; end if;   -- повторный или поздний ответ ничего не портит
  st := case p_result when 'sent' then 'sent' when 'perm' then 'failed' when 'wait' then 'queued' when 'unknown' then 'unknown' else case when b.tries < mx then 'queued' else 'failed' end end;
  update app_private.digest_outbox set status = st, provider_id = coalesce(left(p_provider_id, 120), provider_id), lease_until = null, updated_at = p_now,
    reason = case st when 'sent' then null when 'unknown' then 'no_answer' else 'provider' end, tries = case when p_result = 'wait' then b.tries - 1 else b.tries end, sent_at = case when st = 'sent' then p_now end,
    next_try_at = case when p_result = 'wait' then p_now + interval '1 hour' when st = 'queued' then p_now + make_interval(mins => 10 * b.tries) else next_try_at end where id = p_id;
  perform app_private.digest_ev(p_id, case when p_result = 'wait' then 'wait' when st = 'queued' then 'retry' else st end, p_code);
  if b.kind = 'buh_audit' then update public.buh_accountants set last_digest_at = p_now, last_digest_status = st where user_id = b.user_id; end if;
  return st;
end $function$;
CREATE OR REPLACE FUNCTION app_private.digest_delivery(p_provider_id text, p_event text, p_now timestamp with time zone DEFAULT now())
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b app_private.digest_outbox;
begin
  if p_event not in ('delivered', 'bounced', 'complaint') then raise exception using errcode = '22023', message = 'bad_event'; end if;
  select * into b from app_private.digest_outbox where provider_id = p_provider_id for update;
  if b.id is null then return null; end if;
  if p_event = 'delivered' and b.status <> 'sent' then return b.status; end if;
  update app_private.digest_outbox set status = case p_event when 'bounced' then 'bounced' else 'delivered' end, updated_at = p_now where id = b.id;
  perform app_private.digest_ev(b.id, p_event);
  if b.kind = 'buh_audit' then update public.buh_accountants set last_digest_status = p_event where user_id = b.user_id; end if;
  if b.kind = 'milk' then
    if p_event <> 'delivered' then update app_private.milk_note_settings set enabled = false, last_err = p_event where id = 1; end if;
  elsif p_event = 'bounced' then     -- на этот адрес больше не пишем, пока он не сменится
    insert into app_private.digest_prefs(user_id, bad_addr) values (b.user_id, b.addr_hash) on conflict (user_id) do update set bad_addr = excluded.bad_addr, updated_at = now();
  elsif p_event = 'complaint' then
    insert into app_private.digest_prefs(user_id, enabled) values (b.user_id, false) on conflict (user_id) do update set enabled = false, updated_at = now();
  end if;
  return p_event;
end $function$;
CREATE OR REPLACE FUNCTION public.digest_status()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (app_private.is_owner() or app_private.acc_edit('sys.users')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return (select jsonb_build_object('live', enabled, 'run', last_run_at, 'stop', last_stop) from app_private.digest_settings where id = 1) || jsonb_build_object(
    'rows', coalesce((select jsonb_agg(jsonb_build_object('id', a.user_id, 'name', coalesce(nullif(a.full_name, ''), a.email), 'why', app_private.digest_block(a.user_id),
      'day', b.day, 'status', b.status, 'reason', b.reason, 'tries', b.tries, 'at', b.updated_at) order by coalesce(nullif(a.full_name, ''), a.email))
      from public.app_users a left join lateral (select * from app_private.digest_outbox o where o.user_id = a.user_id and o.kind = 'digest' order by o.day desc limit 1) b on true where a.status = 'active'), '[]'),
    'faults', coalesce((select jsonb_agg(distinct f.kind) from app_private.digest_faults f where f.day = (now() at time zone 'Europe/Kyiv')::date), '[]'));
end $function$;

revoke all on function app_private.digest_fault(text, text, text, timestamptz), app_private.buh_audit_block(uuid), app_private.buh_audit_user(text), app_private.buh_issue_ok(uuid, text, uuid), app_private.buh_audit_mail_make(text, timestamptz, uuid),
  app_private.buh_audit_mail_build(text, timestamptz), app_private.buh_audit_digest_prepare(timestamptz), app_private.buh_audit_digest_next(timestamptz), app_private.buh_audit_issues_sync(text), app_private.buh_audit_take(bigint, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.buh_srv_digest_claim(text), public.buh_srv_digest_targets(), public.buh_srv_mail_build(text) from public, anon, authenticated;
grant execute on function public.buh_srv_digest_claim(text), public.buh_srv_digest_targets(), public.buh_srv_mail_build(text) to service_role;
commit;

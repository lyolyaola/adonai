-- 20261227124500: Service-role-only SQL helpers for dps-ecabinet Edge Function

create or replace function public.dps_srv_token_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cid uuid := (p->>'company_id')::uuid;
  v_tax_id text;
  v_sig text := btrim(coalesce(p->>'auth_sig_b64', ''));
  v_uid uuid := nullif(btrim(coalesce(p->>'user_id', '')), '')::uuid;
  v_uname text := left(btrim(coalesce(p->>'user_name', '')), 120);
begin
  select tax_id into v_tax_id from public.bank_companies where id = v_cid;
  if v_tax_id is null then raise exception using errcode = '22023', message = 'bad_company'; end if;
  if length(v_sig) < 100 then raise exception using errcode = '22023', message = 'bad_sig'; end if;

  insert into app_private.dps_ecabinet_tokens (company_id, tax_id, auth_sig_b64, status, last_error, connected_at, connected_by, connected_by_name, last_sync_at)
  values (v_cid, v_tax_id, v_sig, 'ok', null, now(), v_uid, v_uname, now())
  on conflict (company_id) do update set
    auth_sig_b64 = excluded.auth_sig_b64,
    status = 'ok',
    last_error = null,
    connected_at = now(),
    connected_by = excluded.connected_by,
    connected_by_name = excluded.connected_by_name,
    last_sync_at = now();

  return jsonb_build_object('ok', true, 'tax_id', v_tax_id);
end $$;

create or replace function public.dps_srv_token_list(p_company_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'company_id', t.company_id,
    'tax_id', t.tax_id,
    'company_name', c.name,
    'auth_sig_b64', t.auth_sig_b64
  ) order by c.name), '[]'::jsonb)
  from app_private.dps_ecabinet_tokens t
  join public.bank_companies c on c.id = t.company_id
  where p_company_id is null or t.company_id = p_company_id
$$;

create or replace function public.dps_srv_token_delete(p_company_id uuid, p_user_id uuid default null, p_user_name text default '')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cname text;
begin
  select name into v_cname from public.bank_companies where id = p_company_id;
  delete from app_private.dps_ecabinet_tokens where company_id = p_company_id;
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, note)
  values (p_user_id, coalesce(nullif(p_user_name, ''), 'Владелец'), 'accounting', 'dps_ecabinet_tokens', p_company_id::text, 'delete', 'Отключён ЕК ДПС: ' || coalesce(v_cname, ''));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.dps_srv_sync_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cid uuid := (p->>'company_id')::uuid;
  v_year integer := coalesce((p->>'year')::int, extract(year from (now() at time zone 'Europe/Kyiv'))::int);
  v_status text := coalesce(nullif(btrim(p->>'status'), ''), 'ok');
  v_err text := nullif(btrim(coalesce(p->>'error', '')), '');
  v_uid uuid := nullif(btrim(coalesce(p->>'user_id', '')), '')::uuid;
  v_uname text := left(btrim(coalesce(p->>'user_name', '')), 120);
  v_tax_id text;
  v_cname text;
  v_debt numeric := greatest(coalesce((p->>'debt_uah')::numeric, 0), 0);
  v_ep text := left(btrim(coalesce(p->>'ep_text', '')), 120);
  v_vat text := left(btrim(coalesce(p->>'vat_text', '')), 120);
  v_rro text := left(btrim(coalesce(p->>'rro_text', '')), 120);
  v_esv text := left(btrim(coalesce(p->>'esv_text', '')), 120);
  v_bank_cnt integer := coalesce((p->>'bank_accounts_cnt')::int, 0);
  x jsonb;
begin
  select tax_id, name into v_tax_id, v_cname from public.bank_companies where id = v_cid;
  if v_tax_id is null then raise exception using errcode = '22023', message = 'bad_company'; end if;

  update app_private.dps_ecabinet_tokens
     set status = v_status,
         last_error = v_err,
         last_sync_at = case when v_status = 'ok' then now() else last_sync_at end
   where company_id = v_cid;

  if v_status <> 'ok' then
    return jsonb_build_object('ok', false, 'error', v_err);
  end if;

  -- Budget accounts (replace for this company & year)
  if jsonb_typeof(p->'budget') = 'array' then
    delete from public.dps_budget_accounts where company_id = v_cid and year = v_year;
    for x in select * from jsonb_array_elements(p->'budget') loop
      insert into public.dps_budget_accounts (
        company_id, year, idpmnt, name_plt, plat1, name_sti, budget_iban,
        narah, splbd, nedoim, penia, perepl, debt_all, synced_at
      ) values (
        v_cid, v_year,
        coalesce(nullif(btrim(x->>'idpmnt'), ''), md5(coalesce(x->>'namePlt', '') || coalesce(x->>'plat1', ''))),
        left(coalesce(x->>'namePlt', ''), 200),
        left(coalesce(x->>'plat1', ''), 60),
        left(coalesce(x->>'nameSti', ''), 200),
        left(coalesce(x->>'budgetAccountIban', ''), 50),
        coalesce((x->>'narah0')::numeric, 0),
        coalesce((x->>'splbd0')::numeric, 0),
        coalesce((x->>'nedoim0')::numeric, 0),
        coalesce((x->>'penia0')::numeric, 0),
        coalesce((x->>'perepl0')::numeric, 0),
        coalesce((x->>'debtAll')::numeric, 0),
        now()
      ) on conflict (company_id, year, idpmnt) do update set
        name_plt = excluded.name_plt,
        budget_iban = excluded.budget_iban,
        narah = excluded.narah,
        splbd = excluded.splbd,
        nedoim = excluded.nedoim,
        penia = excluded.penia,
        perepl = excluded.perepl,
        debt_all = excluded.debt_all,
        synced_at = now();
    end loop;
  end if;

  -- Submitted reports
  if jsonb_typeof(p->'reports') = 'array' then
    for x in select * from jsonb_array_elements(p->'reports') loop
      if coalesce(x->>'codRegdoc', '') ~ '^\d+$' then
        insert into public.dps_reports (
          company_id, cod_regdoc, doc_code, doc_name, period, period_year, period_month, dget, nreg, flag_name, synced_at
        ) values (
          v_cid, (x->>'codRegdoc')::bigint,
          left(coalesce(x->>'doc', ''), 40),
          left(coalesce(x->>'docName', ''), 300),
          left(coalesce(x->>'period', ''), 80),
          nullif(x->>'periodYear', '')::int,
          nullif(x->>'periodMonth', '')::int,
          left(coalesce(x->>'dget', ''), 40),
          left(coalesce(x->>'nreg', ''), 60),
          left(coalesce(x->>'flagName', ''), 200),
          now()
        ) on conflict (company_id, cod_regdoc) do update set
          flag_name = excluded.flag_name,
          dget = excluded.dget,
          synced_at = now();
      end if;
    end loop;
  end if;

  -- Incoming letters from DPS
  if jsonb_typeof(p->'incoming') = 'array' then
    for x in select * from jsonb_array_elements(p->'incoming') loop
      if coalesce(x->>'id', '') ~ '^\d+$' then
        insert into public.dps_incoming (
          company_id, doc_id, cdoc, name, date_in, is_read, status, period_year, synced_at
        ) values (
          v_cid, (x->>'id')::bigint,
          left(coalesce(x->>'cdoc', ''), 40),
          left(coalesce(x->>'name', ''), 300),
          left(coalesce(x->>'dateIn', ''), 40),
          coalesce((x->>'isRead')::int, 0),
          coalesce((x->>'status')::int, 0),
          nullif(x->>'periodYear', '')::int,
          now()
        ) on conflict (company_id, doc_id) do update set
          is_read = excluded.is_read,
          status = excluded.status,
          synced_at = now();
      end if;
    end loop;
  end if;

  -- Payer registration card
  insert into public.dps_payer_cards (company_id, ep_text, vat_text, rro_text, esv_text, bank_accounts_cnt, raw_blocks, synced_at)
  values (v_cid, v_ep, v_vat, v_rro, v_esv, v_bank_cnt, coalesce(p->'raw_blocks', '[]'::jsonb), now())
  on conflict (company_id) do update set
    ep_text = excluded.ep_text,
    vat_text = excluded.vat_text,
    rro_text = excluded.rro_text,
    esv_text = excluded.esv_text,
    bank_accounts_cnt = excluded.bank_accounts_cnt,
    raw_blocks = excluded.raw_blocks,
    synced_at = now();

  -- Sync summary directly into public.tax_dps_checks so main Audit Score updates live!
  insert into public.tax_dps_checks (company_id, tax_id, source, tax_debt_uah, ep_status, vat_status, rro_status, note, checked_at, checked_by, checked_by_name)
  values (
    v_cid, v_tax_id, 'ecabinet', v_debt, v_ep, v_vat, v_rro,
    'Автосверка с Електронним кабінетом ДПС (только чтение)',
    now(), v_uid, coalesce(nullif(v_uname, ''), 'ЕК ДПС (авто)')
  )
  on conflict (company_id) do update set
    source = 'ecabinet',
    tax_debt_uah = excluded.tax_debt_uah,
    ep_status = case when excluded.ep_status <> '' then excluded.ep_status else public.tax_dps_checks.ep_status end,
    vat_status = case when excluded.vat_status <> '' then excluded.vat_status else public.tax_dps_checks.vat_status end,
    rro_status = case when excluded.rro_status <> '' then excluded.rro_status else public.tax_dps_checks.rro_status end,
    note = excluded.note,
    checked_at = now(),
    checked_by = excluded.checked_by,
    checked_by_name = excluded.checked_by_name;

  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, new_data, note)
  values (
    v_uid, coalesce(nullif(v_uname, ''), 'ЕК ДПС'), 'accounting', 'dps_ecabinet', v_tax_id, 'update',
    jsonb_build_object('company', v_cname, 'debt_uah', v_debt, 'ep', v_ep, 'vat', v_vat),
    'Обновлены данные из ЕК ДПС: ' || v_cname || ' (долг: ' || v_debt || ' ₴)'
  );

  return jsonb_build_object('ok', true, 'debt_uah', v_debt);
end $$;

revoke all on function public.dps_srv_token_save(jsonb) from public, anon, authenticated;
grant execute on function public.dps_srv_token_save(jsonb) to service_role;
revoke all on function public.dps_srv_token_list(uuid) from public, anon, authenticated;
grant execute on function public.dps_srv_token_list(uuid) to service_role;
revoke all on function public.dps_srv_token_delete(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.dps_srv_token_delete(uuid, uuid, text) to service_role;
revoke all on function public.dps_srv_sync_save(jsonb) from public, anon, authenticated;
grant execute on function public.dps_srv_sync_save(jsonb) to service_role;

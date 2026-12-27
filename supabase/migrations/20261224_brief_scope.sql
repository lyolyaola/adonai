-- Утренний экран: числа только по своим организациям, кассам и точкам (найдено при разборе DIGEST-001, 24.12.2026).
-- Было: morning_brief проверяла раздел, но не организацию: остатки и обороты банка, лимиты ФОП, проблемы токенов, сверка проводок,
-- заявки и акты сверок считались по всем организациям, сдачи выручки — по всем точкам.
-- Стало: те же условия, что у самих журналов (RLS bank_*, spend_requests, reconciliation_acts, app_private.handover_list, cash_ok).
-- Акты сверок теперь по праву «Акты сверок», а не «Банк». У владельца ничего не меняется.
-- Применять только после «да» Оли. Откат: supabase/ops/brief_scope/rollback.sql
CREATE OR REPLACE FUNCTION app_private.morning_brief()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_admin boolean;
  v_director boolean;
  v_sections text[];
  v_boss boolean;
  v_all boolean;
  v_bank boolean;
  v_cash boolean;
  v_pay boolean;
  v_reports boolean;
  v_crm boolean;
  v_shops boolean;
  v_today date := (now() at time zone 'Europe/Kyiv')::date;
  v_yesterday date := ((now() at time zone 'Europe/Kyiv')::date - 1);
  v_year int := extract(year from (now() at time zone 'Europe/Kyiv'))::int;

  v_bank_uah numeric := null;
  v_bank_accounts int := 0;
  v_bank_companies int := 0;
  v_other_cur jsonb := '[]'::jsonb;
  v_cash_uah numeric := null;
  v_cash_desks int := 0;

  v_y_in numeric := 0;
  v_y_out numeric := 0;
  v_y_ops int := 0;

  v_last_sync timestamptz := null;
  v_token_problems int := 0;
  v_ledger_at timestamptz := null;
  v_ledger_issues int := 0;

  v_spend_pending_n int := 0;
  v_spend_pending_sum numeric := 0;
  v_spend_approved_n int := 0;
  v_spend_approved_sum numeric := 0;
  v_users_pending_n int := 0;
  v_pw_resets_n int := 0;
  v_cash_unchecked_n int := 0;
  v_handovers_pending_n int := 0;
  v_recon_mismatch_n int := 0;
  v_tax_limits jsonb := '[]'::jsonb;
  v_tasks_my_n int := 0;
  v_fb_unread_n int := 0;
  v_crm_due_n int := 0;
  v_cos uuid[];      -- организации человека
  v_taxes text[];    -- их коды
  v_recon boolean;
  v_my_point uuid;
begin
  if v_uid is null then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  select u.role, u.is_admin, u.is_director, u.sections
    into v_role, v_admin, v_director, v_sections
    from public.app_users u
   where u.user_id = v_uid and u.status = 'active';

  if v_role is null then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  v_boss := app_private.is_owner() or app_private.acc_edit('sys.users');
  v_all := app_private.is_owner();
  v_bank := app_private.acc_view('bank.journal');
  v_cash := app_private.acc_view_any(array['cash.journal','cash.book']);
  v_pay := app_private.acc_view('spend.all');
  v_reports := app_private.acc_view_any(array['acc.ledger','acc.reports']);
  v_crm := app_private.acc_view('sales.crm');
  v_shops := app_private.acc_view('sales.handover');
  v_recon := app_private.acc_view('bank.recon');
  v_cos := app_private.my_companies();
  v_taxes := app_private.my_tax_ids();

  if v_bank then
    with latest_bal as (
      select distinct on (c.account)
        c.company_id,
        coalesce(b.currency, 'UAH') as currency,
        coalesce((nullif(b.source_balanceout, ''))::numeric, 0) as bal,
        coalesce(b.source_state, 'a') as st
      from public.bank_connections c
      join public.bank_companies co on co.id = c.company_id and co.active
      left join public.bank_balances b on b.account = c.account
      where v_all or c.company_id = any (v_cos)
      order by c.account, b.period_end desc nulls last, b.fetched_at desc nulls last
    ),
    active_bal as (
      select * from latest_bal where st = 'a'
    )
    select
      round(coalesce(sum(bal) filter (where currency = 'UAH'), 0), 2),
      count(*)::int,
      count(distinct company_id)::int,
      coalesce(
        (select jsonb_agg(jsonb_build_object('cur', currency, 'amount', round(s, 2)) order by currency)
           from (select currency, sum(bal) as s from active_bal where currency <> 'UAH' group by currency having sum(bal) <> 0) x),
        '[]'::jsonb
      )
      into v_bank_uah, v_bank_accounts, v_bank_companies, v_other_cur
      from active_bal;

    select
      round(coalesce(sum(d.amount) filter (where d.direction = 'C' and coalesce(d.internal_kind, '') not in ('self', 'cash_own') and not d.refund), 0), 2),
      round(coalesce(sum(d.amount) filter (where d.direction = 'D' and coalesce(d.internal_kind, '') not in ('self', 'cash_own')), 0), 2),
      coalesce(sum(d.n) filter (where coalesce(d.internal_kind, '') not in ('self', 'cash_own')), 0)::int
      into v_y_in, v_y_out, v_y_ops
      from public.bank_daily d
     where d.day = v_yesterday and (v_all or d.owner_tax_id = any (v_taxes));

    select s.last_finished_at into v_last_sync from bank_private.sync_state s where s.id = 1;

    select count(*)::int into v_token_problems
      from public.bank_companies c
     where c.active and c.token_status in ('нужен новый токен', 'нет токена')
       and (v_all or c.id = any (v_cos));

    if v_reports then
      select max(l.run_at) into v_ledger_at from app_private.ledger_checks l;  -- время сверки общее для всех организаций
      if v_ledger_at is not null then
        select count(*)::int into v_ledger_issues
          from app_private.ledger_checks l
         where l.run_at = v_ledger_at
           and (l.diffs > 0 or l.missing > 0 or l.gaps > 0 or l.duplicates > 0 or l.unposted > 0 or l.sync_issue or l.seq_issue)
           and (v_all or l.company = any (v_cos));
      end if;
    end if;

    with inc as (
      select d.owner_tax_id as code, sum(d.amount) as v
        from public.bank_daily d
       where d.day between make_date(v_year, 1, 1) and v_today
         and d.direction = 'C'
         and coalesce(d.internal_kind, '') not in ('self', 'cash_own')
         and not d.refund
         and (v_all or d.owner_tax_id = any (v_taxes))
       group by 1
    ),
    lim as (
      select c.id, c.name, c.tax_group, l.limit_uah,
             round(coalesce(i.v, 0), 2) as ytd,
             round(100.0 * coalesce(i.v, 0) / l.limit_uah, 1) as pct,
             round(l.limit_uah - coalesce(i.v, 0), 2) as left_uah
        from public.bank_companies c
        join public.tax_limits l on l.year = v_year and l.grp = c.tax_group and l.limit_uah > 0
        left join inc i on i.code = c.tax_id
       where c.active and (v_all or c.id = any (v_cos))
         and (100.0 * coalesce(i.v, 0) / l.limit_uah) >= 85.0
       order by pct desc, c.name
       limit 8
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', id, 'name', name, 'grp', tax_group, 'pct', pct, 'ytd', ytd, 'lim', limit_uah, 'left', left_uah
    )), '[]'::jsonb)
      into v_tax_limits
      from lim;
  end if;

  if v_recon then
    select count(*)::int into v_recon_mismatch_n
      from public.reconciliation_acts a
     where not a.agreed and a.mismatch_count > 0
       and (v_all or a.company_code = any (v_taxes));
  end if;

  if v_cash then
    select
      round(coalesce(sum(app_private.cash_balance(d.id)) filter (where coalesce(d.currency, 'UAH') = 'UAH'), 0), 2),
      count(*)::int
      into v_cash_uah, v_cash_desks
      from public.cash_desks d
     where d.active and app_private.desk_ok(d.id);

    select count(*)::int into v_cash_unchecked_n
      from public.cash_ops o
     where o.auto and o.checked_at is null and o.cancelled_at is null
       and app_private.cash_ok(o.desk_id, o.company_id);
  end if;

  if v_cash or v_shops then
    v_my_point := app_private.my_point();
    select count(*)::int into v_handovers_pending_n
      from public.cash_handovers h
      join public.cash_points pt on pt.id = h.point_id
     where h.cash_op_id is null and h.cancelled_at is null
       and (app_private.acc_view('cash.journal') and (pt.desk_id is null or app_private.desk_ok(pt.desk_id))
            or v_shops and h.point_id = v_my_point);
  end if;

  if v_pay then
    select
      count(*) filter (where status = 'pending')::int,
      round(coalesce(sum(amount) filter (where status = 'pending'), 0), 2),
      count(*) filter (where status = 'approved')::int,
      round(coalesce(sum(amount) filter (where status = 'approved'), 0), 2)
      into v_spend_pending_n, v_spend_pending_sum, v_spend_approved_n, v_spend_approved_sum
      from public.spend_requests
     where status in ('pending', 'approved')
       and (v_all or company_id = any (v_cos));
  end if;

  if v_boss then
    select count(*)::int into v_users_pending_n from public.app_users where status = 'pending';
    select count(*)::int into v_pw_resets_n from public.password_reset_requests where status = 'pending';
  end if;

  if v_crm then
    select count(*)::int into v_crm_due_n
      from (
        select distinct on (e.cp) e.due
          from app_private.crm_events e
          join public.counterparties c on c.id = e.cp
         where c.kind in ('buyer', 'external')
         order by e.cp, e.id desc
      ) q
     where q.due <= v_today;
  end if;

  v_tasks_my_n := coalesce(app_private.task_my_open(), 0);
  v_fb_unread_n := coalesce(app_private.feedback_unread(), 0);

  return jsonb_build_object(
    'day', v_today,
    'yesterday', v_yesterday,
    'can', jsonb_build_object(
      'bank', v_bank, 'cash', v_cash, 'pay', v_pay,
      'reports', v_reports, 'boss', v_boss, 'crm', v_crm
    ),
    'liquidity', case when v_bank or v_cash then jsonb_build_object(
      'bank_uah', v_bank_uah,
      'bank_accounts', v_bank_accounts,
      'bank_companies', v_bank_companies,
      'cash_uah', v_cash_uah,
      'cash_desks', v_cash_desks,
      'total_uah', round(coalesce(v_bank_uah, 0) + coalesce(v_cash_uah, 0), 2),
      'other', v_other_cur
    ) else null end,
    'yesterday_flow', case when v_bank then jsonb_build_object(
      'in_uah', v_y_in,
      'out_uah', v_y_out,
      'ops', v_y_ops
    ) else null end,
    'health', case when v_bank then jsonb_build_object(
      'last_sync_at', v_last_sync,
      'token_problems', v_token_problems,
      'ledger_at', v_ledger_at,
      'ledger_issues', v_ledger_issues
    ) else null end,
    'attention', jsonb_build_object(
      'spend_pending_n', v_spend_pending_n,
      'spend_pending_sum', v_spend_pending_sum,
      'spend_approved_n', v_spend_approved_n,
      'spend_approved_sum', v_spend_approved_sum,
      'users_pending_n', v_users_pending_n,
      'pw_resets_n', v_pw_resets_n,
      'token_problems', v_token_problems,
      'ledger_issues', v_ledger_issues,
      'cash_unchecked_n', v_cash_unchecked_n,
      'handovers_pending_n', v_handovers_pending_n,
      'recon_mismatch_n', v_recon_mismatch_n,
      'tasks_my_n', v_tasks_my_n,
      'feedback_unread_n', v_fb_unread_n,
      'crm_due_n', v_crm_due_n,
      'tax_limits', v_tax_limits
    )
  );
end $function$;

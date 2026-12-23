"""Точечные правки функций: организация, касса, склад, вид документа, маска. Каждая правка — точная замена,
которая должна найтись ровно столько раз, сколько указано (по умолчанию 1). Пробелы сравниваются гибко."""
import re, subprocess, sys

NA = "raise exception using errcode = '42501', message = 'not_allowed'"
OWN = "(select app_private.is_owner())"
MYCO = "(select app_private.my_companies())::uuid[]"

def co_filter(alias):
    return f"({OWN} or {alias}.company_id = any ({MYCO}))"

P = {}
def add(fn, old, new, n=1, regex=False):
    P.setdefault(fn, []).append((old, new, n, regex))

# --- Банк: операции только своих организаций, по ID тоже
for fn, var in [('app_private.bank_acq_bind', 'v_tx'), ('app_private.bank_item_rule', 'v_tx'), ('app_private.bank_tx_item_set', 'v_tx')]:
    add(fn, "if not app_private.acc_edit('bank.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;",
        f"if not app_private.acc_edit('bank.journal') then {NA}; end if;\n  if not app_private.tx_ok({var}) then {NA}; end if;")
add('app_private.bank_tx_item', "message = 'not_allowed'; end if;", f"message = 'not_allowed'; end if;\n  if not app_private.tx_ok(v_tx) then {NA}; end if;")
for fn in ['app_private.bank_acq_info', 'app_private.bank_tx_items_of']:
    add(fn, "limit 500) s;", "limit 500) s;\n  v_ids := app_private.tx_filter(v_ids);")
add('app_private.bank_journal', "if not app_private.acc_view('bank.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;",
    f"if not app_private.acc_view('bank.journal') then {NA}; end if;\n"
    "  if not app_private.is_owner() then\n"
    "    v_cos := case when v_cos is null then app_private.my_tax_ids() else array(select x from unnest(v_cos) x where x = any (app_private.my_tax_ids())) end;\n"
    "  end if;")
add('app_private.bank_journal_cps', "declare v_q text :=", "declare v_all boolean := app_private.is_owner(); v_my text[] := app_private.my_tax_ids(); v_q text :=")
add('app_private.bank_journal_cps', "where t.source_aut_cntr_nam is not null", "where t.source_aut_cntr_nam is not null and (v_all or t.owner_tax_id = any (v_my))")

# --- Касса: касса и организация документа одновременно
for fn in ['app_private.cash_advance_save', 'app_private.cash_auto_move', 'app_private.cash_op_cancel', 'app_private.cash_op_check',
           'app_private.cash_op_photo', 'app_private.cash_op_photos', 'app_private.cash_op_sign', 'app_private.cash_op_signs',
           'app_private.doc_acc_set', 'app_private.doc_postings', 'app_private.ledger_review', 'app_private.report_gl_docs']:
    add(fn, "app_private.desk_ok(o.desk_id)", "app_private.cash_ok(o.desk_id, o.company_id)", n=0)
add('app_private.cash_journal', "or o.desk_id = v_desk) and (t_from", "or o.desk_id = v_desk) and app_private.cash_ok(o.desk_id, o.company_id) and (t_from")
add('app_private.cash_book', "where x.desk_id = v_desk and x.cancelled_at is null", "where x.desk_id = v_desk and x.cancelled_at is null and (x.company_id is null or app_private.co_ok(x.company_id))", n=0)
add('app_private.cash_op_save', "if v_cp is not null then v_cpn :=", f"if v_co is not null and not app_private.co_ok(v_co) then {NA}; end if;\n  if v_id is not null and not exists (select 1 from public.cash_ops x where x.id = v_id and (x.company_id is null or app_private.co_ok(x.company_id))) then {NA}; end if;\n  if v_cp is not null then v_cpn :=")
add('app_private.cost_assign', "desk_ok((select desk_id from public.cash_ops where id = v_op))", "cash_ok((select desk_id from public.cash_ops where id = v_op), (select company_id from public.cash_ops where id = v_op))")

# --- Заявки: организация заявки
for fn, own in [('app_private.spend_cancel', True), ('app_private.spend_set_file', True), ('app_private.spend_mark_paid', False),
                ('app_private.spend_send_to_bank', False), ('app_private.spend_decide', False), ('app_private.spend_bank_status', False)]:
    cond = "not app_private.co_ok(r.company_id)" + (" and r.created_by is distinct from auth.uid()" if own else "")
    add(fn, r"select \* into r from public\.spend_requests where id = p_id( for update)?;",
        lambda m, c=cond: m.group(0) + f"\n  if found and {c} then {NA}; end if;", regex=True)
add('app_private.spend_save', "v_status := case when v_submit", f"if not app_private.co_ok(v_company) then {NA}; end if;\n  v_status := case when v_submit")
# замаскированный счёт получателя с сайта — берём полный из прежней заявки или из счетов контрагента (по коду и последним 4 цифрам)
add('app_private.spend_save', "if v_iban is not null and not app_private.iban_ok(v_iban)",
    "if v_iban is not null and v_iban !~ '^UA[0-9]{27}$' and right(regexp_replace(v_iban, '[^0-9]', '', 'g'), 4) ~ '^[0-9]{4}$' and v_iban ~ '[^A-Z0-9]' then\n"
    "    v_iban := coalesce(case when v_id is not null and right(old.recipient_iban, 4) = right(v_iban, 4) then old.recipient_iban end,\n"
    "      (select a.iban from public.counterparty_accounts a join public.counterparties c on c.id = a.counterparty_id\n"
    "        where c.code = v_code and right(a.iban, 4) = right(v_iban, 4) order by a.iban limit 1));\n"
    "    if v_iban is null then raise exception using errcode = '22023', message = 'bad_iban'; end if;\n"
    "  end if;\n  if v_iban is not null and not app_private.iban_ok(v_iban)")
add('app_private.spend_overview', "from public.cash_desks d left join req r", "from public.cash_desks d left join req r", n=1)
add('app_private.spend_sources', "'is_owner', app_private.is_boss()", "'is_owner', app_private.acc_edit('spend.approve')")

# --- Документы один-эс: вид документа, организация, склад
add('public.receipt_journal', "if not app_private.receipts_ok() then", "if not app_private.acc_view(coalesce(app_private.onec_doc_area(m), '-')) then")
add('public.receipt_journal', "and (org is null or split_part(r.data->>'Организация', ':', 2) = org)",
    "and (org is null or split_part(r.data->>'Организация', ':', 2) = org)\n"
    "     and split_part(r.data->>'Организация', ':', 2) = any (app_private.my_orgs_1c())\n"
    "     and app_private.onec_wh_all_ok(r.data)")
add('public.receipt_filters', "if not app_private.receipts_ok() then", "if not app_private.acc_view(coalesce(app_private.onec_doc_area(m), '-')) then")
add('public.receipt_filters', "from public.onec_orgs o where not o.deleted", "from public.onec_orgs o where not o.deleted and app_private.co_ok(o.company_id)")
add('public.cp_settle', "if not app_private.receipts_ok() then", "if not app_private.acc_view('ref.cps') then")
add('public.cp_settle', "where c.partner_1c = any(cps)", "where c.partner_1c = any(cps) and app_private.co_ok_1c(c.org_1c)")

# --- Отчёты: только свои организации
add('app_private.ledger_review', r"\(co is null or ((?:\w+\.)?company(?:_id)?)=co\)", lambda m: f"(co is null or {m.group(1)}=co) and ({OWN} or {m.group(1)} = any ({MYCO}))", n=0, regex=True)
add('app_private.report_accountable', "o.cancelled_at is null", "o.cancelled_at is null and app_private.cash_ok(o.desk_id, o.company_id)", n=0)
for fn in ['app_private.report_gl', 'app_private.report_gl_docs', 'app_private.report_costs']:
    add(fn, r"\(v_co is null or (\w+)\.company_id = v_co\)", lambda m: f"(v_co is null or {m.group(1)}.company_id = v_co) and {co_filter(m.group(1))}", n=0, regex=True)
add('app_private.report_gl', "from public.bank_companies c where c.active", "from public.bank_companies c where c.active and app_private.co_ok(c.id)")
add('app_private.report_costs', "from public.bank_companies c where c.active", "from public.bank_companies c where c.active and app_private.co_ok(c.id)")

# --- Утренняя сводка: по строкам карточки
add('app_private.morning_brief', "v_boss := (v_role = 'owner' or coalesce(v_admin, false));", "v_boss := app_private.is_owner() or app_private.acc_edit('sys.users');")
add('app_private.morning_brief', "v_all := (v_boss or coalesce(v_director, false));", "v_all := app_private.is_owner();")
add('app_private.morning_brief', "v_bank := v_all or ('bank' = any(coalesce(v_sections, '{}')));", "v_bank := app_private.acc_view('bank.journal');")
add('app_private.morning_brief', "v_cash := v_all or ('cash' = any(coalesce(v_sections, '{}')));", "v_cash := app_private.acc_view_any(array['cash.journal','cash.book']);")
add('app_private.morning_brief', "v_pay := v_all or ('payments' = any(coalesce(v_sections, '{}')));", "v_pay := app_private.acc_view('spend.all');")
add('app_private.morning_brief', "v_reports := v_all or ('reports' = any(coalesce(v_sections, '{}')));", "v_reports := app_private.acc_view_any(array['acc.ledger','acc.reports']);")
add('app_private.morning_brief', "v_crm := (v_role = 'owner' or coalesce(v_director, false));", "v_crm := app_private.acc_view('sales.crm');")
add('app_private.morning_brief', "v_shops := v_all or ('shops' = any(coalesce(v_sections, '{}')));", "v_shops := app_private.acc_view('sales.handover');")

# --- Помощник в чате: что можно показывать всем читателям комнаты — по строкам карточки
add('public.chat_ai_scope', "select case when u.role = 'owner' or u.is_admin or u.is_director then null else coalesce(u.sections, '{}') end s from readers u",
    "select case when u.role = 'owner' then null else coalesce((select array_agg(distinct r2.section) from public.user_access x join public.access_areas r2 on r2.code = x.area\n"
    "       where x.user_id = u.user_id and r2.section is not null and (x.can_view or x.can_edit)), '{}') end s from readers u")

# --- Графики «Главной» (выполняются от имени пользователя): заявки через представление с проверками
for fn in ['public.app_chart_data', 'public.app_chart_query']:
    add(fn, r"(?<![\w.])(public\.)?spend_requests\b", lambda m: (m.group(1) or '') + "site_spend_requests", n=0, regex=True)

# --- Прочее
add('app_private.crm_clients', "not (app_private.is_owner() or app_private.is_director())", "not app_private.acc_view('sales.crm')")
add('app_private.milk_camera', "viewer boolean:=boss or app_private.is_director();", "viewer boolean:=boss or app_private.acc_view('milk.lab');")
for fn in ['app_private.gl_rule_set', 'app_private.gl_seq_restore', 'app_private.gl_seq_status']:
    add(fn, r"exists\s+\(select 1 from public\.app_users u\s+where u\.user_id = auth\.uid\(\)\s+and u\.status = 'active'\s+and \(u\.role = 'owner' or coalesce\(u\.is_admin, false\) or coalesce\(u\.is_accountant, false\)\)\)",
        "app_private.acc_edit('acc.rules')" if fn != 'app_private.gl_seq_status' else "app_private.acc_view('acc.rules')", regex=True)
# охрана безопасности: список «старших» = владелец, старые админы и все, кому Оля дала «Пользователи → меняет» (не уже, чем было)
add('app_private.sec_nightly', "where status = 'active' and (role = 'owner' or is_admin)",
    "where status = 'active' and (role = 'owner' or is_admin or exists (select 1 from public.user_access a where a.user_id = app_users.user_id and a.area = 'sys.users' and a.can_edit))")

# списки для выбора: только разрешённые организации и кассы (условие 2 Дота)
add('app_private.cash_journal', "'companies', coalesce((select json_agg(json_build_object('id', c.id, 'name', c.name) order by c.name) from public.bank_companies c), '[]'::json)",
    "'companies', coalesce((select json_agg(json_build_object('id', c.id, 'name', c.name) order by c.name) from public.bank_companies c where app_private.co_ok(c.id)), '[]'::json)")
add('app_private.spend_sources', "from public.bank_companies co where co.active), '[]'::json)", "from public.bank_companies co where co.active and app_private.co_ok(co.id)), '[]'::json)")
add('app_private.spend_sources', "where coalesce(a.st, 'a') = 'a'), '[]'::json)", "where coalesce(a.st, 'a') = 'a' and app_private.co_ok(a.company_id)), '[]'::json)")
add('app_private.spend_sources', "from public.cash_desks d where d.active), '[]'::json)", "from public.cash_desks d where d.active and app_private.cash_ok(d.id, d.company_id)), '[]'::json)")
add('app_private.cash_bank_info', "from public.bank_connections b where b.company_id is not null and b.account is not null), '[]'::json)",
    "from public.bank_connections b where b.company_id is not null and b.account is not null and app_private.co_ok(b.company_id)), '[]'::json)")
add('app_private.cash_bank_info', "where app_private.dmy(t.source_dat_od) >= app_private.cash_bank_from() and app_private.bank_cash_kind(t) is not null",
    "where app_private.dmy(t.source_dat_od) >= app_private.cash_bank_from() and app_private.bank_cash_kind(t) is not null and app_private.co_ok(c.id)")

# основной счёт контрагента: только «Контрагенты → меняет»; счёт с сайта может прийти маской (…1234) — находим по последним 4 цифрам
add('app_private.cp_set_main', "if not (app_private.acc_edit('ref.cps') or exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active' and u.is_accountant)) then",
    "if not app_private.acc_edit('ref.cps') then")
add('app_private.cp_set_main', "if v_iban is not null and not exists (select 1 from public.counterparty_accounts where counterparty_id = p_cp and iban = v_iban) then",
    "if v_iban is not null and v_iban !~ '^(UA[0-9]{27}|[0-9]{14,})$' then\n    v_iban := (select min(a.iban) from public.counterparty_accounts a where a.counterparty_id = p_cp\n                and right(a.iban, 4) = right(regexp_replace(p_iban, '[^0-9]', '', 'g'), 4) having count(*) = 1);\n    if v_iban is null then raise exception using errcode = '22023', message = 'not_found'; end if;\n  end if;\n  if v_iban is not null and not exists (select 1 from public.counterparty_accounts where counterparty_id = p_cp and iban = v_iban) then")

# сотрудники, табель, ведомости — только своих организаций (аудит Дота 06efaf2, п. 2)
add('public.staff_list', "from public.employees e), '[]'::jsonb)", "from public.employees e where app_private.emp_ok(e.id)), '[]'::jsonb)")
add('public.timesheet_month', "where e.in_timesheet and (e.hired_on is null or e.hired_on <= m1)", "where app_private.emp_ok(e.id) and (e.in_timesheet and (e.hired_on is null or e.hired_on <= m1)")
add('public.timesheet_month', "or exists (select 1 from public.timesheet t where t.employee_id = e.id and t.day between m0 and m1)) s)", "or exists (select 1 from public.timesheet t where t.employee_id = e.id and t.day between m0 and m1))) s)")
add('public.payroll_acts', "join public.employees e on e.id = (r->>'e')::bigint", "join public.employees e on e.id = (r->>'e')::bigint and app_private.emp_ok(e.id)")
add('public.payroll_get', "r := app_private.payroll_rows(m0);", "r := (select coalesce(jsonb_agg(l), '[]'::jsonb) from jsonb_array_elements(app_private.payroll_rows(m0)) l where app_private.emp_ok((l->>'e')::bigint));")
add('public.payroll_bank', "where (k.created_at at time zone 'Europe/Kiev')::date >= m0", "where app_private.co_ok(k.company_id) and (k.created_at at time zone 'Europe/Kiev')::date >= m0")

# журнал: чужие строки — только с правом на сами данные (аудит Дота 06efaf2, п. 4)
add('app_private.audit_list', "where (v_all or a.user_id = auth.uid())", "where (v_all or a.user_id = auth.uid()) and app_private.audit_entry_ok(a.tbl, a.section, a.user_id, a.new_data, a.old_data)")
add('app_private.audit_list', "a.row_id, a.action, a.old_data, a.new_data, a.note,", "a.row_id, a.action, app_private.audit_entry_data(a.tbl, a.section, a.old_data) old_data, app_private.audit_entry_data(a.tbl, a.section, a.new_data) new_data, a.note,")

def defs(names):
    lst = ",".join(f"'{n}'::regproc" for n in names)
    sql = f"select p.oid::regproc::text, pg_get_functiondef(p.oid) from pg_proc p where p.oid in ({lst})"
    out = subprocess.run(['su', 'postgres', '-c', f'psql -d adcopy -At -F "\x1f" -R "\x1e" -c "{sql}"'], capture_output=True, text=True, check=True).stdout
    res = {}
    for rec in out.split('\x1e'):
        if rec.strip():
            k, d = rec.split('\x1f', 1); k = k.strip()
            if not k.startswith(('app_private.', 'public.')): k = 'public.' + k
            res[k] = d
    return res

def flex(s):
    return re.sub(r'\\\s+|(\\ )+', r'\\s+', re.escape(s)).replace(r'\s+\s+', r'\s+')

def main():
    D = defs(list(P)); out = []; bad = []
    for fn, lst in P.items():
        if fn not in D: bad.append(f'нет {fn}'); continue
        d = D[fn]
        for old, new, n, rx in lst:
            pat = re.compile(old if rx else flex(old))
            repl = new if callable(new) else (lambda m, v=new: v)
            d, k = pat.subn(repl, d)
            if (n and k != n) or (n == 0 and k == 0): bad.append(f'{fn}: {k} замен вместо {n or ">0"}: {old[:70]}')
        out.append(d.rstrip() + ';\n')
    hdr = "-- Точечные правки (сгенерировано patches.py из текстов после 20_rewrite)\nset check_function_bodies = off;\n"
    open('/home/claude/acc/mig/40_patches.sql', 'w').write(hdr + '\n'.join(out))
    print(len(out), 'функций', *(bad or ['ошибок нет']), sep='\n')

main()

"""Механическая замена проверок разделов на проверки строк карточки (права по журналам).
Берёт текущие тексты функций из копии (adcopy), пишет новые тексты в mig/20_rewrite.sql.
Каждая замена задана явно: функция -> раздел -> выражение. Ничего не угадывается."""
import json, re, subprocess, sys

V = lambda a: f"app_private.acc_view('{a}')"
E = lambda a: f"app_private.acc_edit('{a}')"
ANY = lambda *a: "app_private.acc_view_any(array[" + ",".join(f"'{x}'" for x in a) + "])"

M = {
 'app_private.bank_acq_bind': {'bank': E('bank.journal')},
 'app_private.bank_acq_info': {'bank': V('bank.journal')},
 'app_private.bank_item_rule': {'bank': E('bank.journal')},
 'app_private.bank_journal': {'bank': V('bank.journal')},
 'app_private.bank_journal_cps': {'bank': V('bank.journal')},
 'app_private.bank_refresh_now': {'bank': E('bank.journal')},
 'app_private.bank_sync_state': {'bank': V('bank.journal')},
 'app_private.bank_tx_item': {'bank': V('bank.journal'), 'reports': V('acc.reports')},
 'app_private.bank_tx_item_set': {'bank': E('bank.journal')},
 'app_private.bank_tx_items_of': {'bank': V('bank.journal')},
 'app_private.cash_advance_save': {'cash': E('cash.journal')},
 'app_private.cash_auto_move': {'cash': E('cash.journal')},
 'app_private.cash_auto_rule_drop': {'cash': E('cash.journal')},
 'app_private.cash_bank_info': {'cash': V('cash.journal')},
 'app_private.cash_bank_link': {'cash': E('cash.journal')},
 'app_private.cash_book': {'cash': V('cash.book')},
 'app_private.cash_count_save': {'cash': E('cash.book')},
 'app_private.cash_counts_list': {'cash': V('cash.book')},
 'app_private.cash_period': {'cash': V('cash.book')},
 'app_private.cash_desk_save': {'cash': E('ref.desks'), 'payments': E('ref.desks')},
 'app_private.cash_desks_list': {'cash': ANY('cash.journal', 'cash.book', 'cash.transfer', 'ref.desks', 'sales.handover'),
                                 'payments': ANY('spend.all', 'spend.own')},
 'app_private.cash_journal': {'cash': V('cash.journal')},
 'app_private.cash_op_cancel': {'cash': E('cash.journal')},
 'app_private.cash_op_check': {'cash': E('cash.journal')},
 'app_private.cash_op_photo': {'cash': E('cash.journal')},
 'app_private.cash_op_photos': {'cash': V('cash.journal')},
 'app_private.cash_op_save': {'cash': E('cash.journal')},
 'app_private.cash_op_sign': {'cash': E('cash.journal')},
 'app_private.cash_op_signs': {'cash': V('cash.journal')},
 'app_private.cash_people': {'cash': V('cash.journal')},
 'app_private.cash_point_save': {'cash': E('ref.desks')},
 'app_private.cash_points_list': {'cash': ANY('ref.desks', 'cash.journal', 'sales.handover'), 'shops': V('sales.handover')},
 'app_private.cash_transfer_save': {'cash': E('cash.transfer')},
 'app_private.cash_who': {'cash': V('cash.journal')},
 'app_private.cost_assign': {'bank': E('bank.journal'), 'cash': E('cash.journal')},
 'app_private.counterparty_save': {'bank': E('ref.cps')},
 'app_private.doc_acc_set': {'bank': E('bank.journal'), 'cash': E('cash.journal')},
 'app_private.doc_postings': {'bank': V('bank.journal'), 'cash': V('cash.journal'), 'reports': V('acc.ledger')},
 'app_private.expense_item_add': {'bank': E('bank.journal'), 'cash': E('cash.journal'), 'reports': E('acc.reports'), 'spend': E('spend.own')},
 'app_private.fleet_me': {'fleet': V('fleet')},
 'app_private.gl_rules_get': {'bank': V('bank.journal'), 'cash': V('cash.journal')},
 'app_private.handover_list': {'cash': V('cash.journal'), 'shops': V('sales.handover')},
 'app_private.ledger_review': {'bank': V('bank.journal'), 'cash': V('cash.journal'), 'reports': V('acc.ledger')},
 'app_private.milk_check_fn': {'production': V('milk.check')},
 'app_private.milk_doc_fn': {'production': V('milk.docs')},
 'app_private.milk_register': {'production': V('milk.docs')},
 'app_private.milk_report_fn': {'production': V('milk.report')},
 'app_private.pos_name_set': {'bank': E('bank.journal'), 'cash': E('ref.desks')},
 'app_private.pos_terminal_save': {'cash': E('ref.desks')},
 'app_private.pos_terminals_list': {'bank': V('bank.journal'), 'cash': V('ref.desks')},
 'app_private.report_accountable': {'reports': V('acc.reports')},
 'app_private.report_costs': {'reports': V('acc.reports')},
 'app_private.report_gl': {'reports': V('acc.ledger')},
 'app_private.report_gl_docs': {'reports': V('acc.ledger')},
 'app_private.spend_bank_status': {'payments': V('spend.all')},
 'app_private.spend_cancel': {'payments': E('spend.all'), 'requests': E('spend.own')},
 'app_private.spend_mark_paid': {'payments': E('spend.all')},
 'app_private.spend_overview': {'payments': V('spend.all')},
 'app_private.spend_recipients': {'cash': V('cash.journal'), 'payments': V('spend.all'), 'requests': V('spend.own')},
 'app_private.spend_save': {'payments': E('spend.all'), 'requests': E('spend.own')},
 'app_private.spend_send_to_bank': {'payments': E('spend.bank')},
 'app_private.spend_set_file': {'payments': E('spend.all')},
 'app_private.spend_sources': {'payments': V('spend.all'), 'requests': V('spend.own')},
 'public.abank_status': {'bank': V('bank.journal')},
 'public.cash_item_names': {'cash': V('cash.journal')},
 'public.fleet_ref': {'fleet': V('fleet')},
 'public.fleet_route_points': {'fleet': V('fleet')},
 'public.fleet_shift_get': {'fleet': V('fleet')},
 'public.fleet_shifts_list': {'fleet': V('fleet')},
 'public.goods_card': {'sales': ANY('ref.goods', 'sales.orders')},
 'public.payroll_acts': {'salary': V('salary.sheet')},
 'public.payroll_acts_setup': {'salary': E('salary.sheet')},
 'public.payroll_bank': {'salary': V('salary.bank')},
 'public.payroll_get': {'salary': V('salary.sheet')},
 'public.payroll_set': {'salary': E('salary.sheet')},
 'public.payroll_set_calc': {'salary': E('salary.sheet')},
 'public.payroll_status': {'salary': E('salary.sheet')},
 'public.person_card': {'bank': V('ref.persons'), 'payments': V('ref.persons'), 'salary': V('ref.staff')},
 'public.sales_catalog': {'sales': V('sales.orders')},
 'public.sales_clients': {'sales': V('sales.orders')},
 'public.sales_order_get': {'sales': V('sales.orders')},
 'public.sales_order_save': {'sales': E('sales.orders')},
 'public.sales_order_status': {'sales': E('sales.orders')},
 'public.sales_orders_list': {'sales': V('sales.orders')},
 'public.staff_list': {'salary': V('ref.staff')},
 'public.staff_save': {'salary': E('ref.staff')},
 'public.timesheet_month': {'salary': V('salary.sheet')},
 'public.timesheet_set': {'salary': E('salary.sheet')},
}

# Замены других старых проверок внутри конкретных функций (функция -> [(старое, новое)])
X = {
 'app_private.spend_decide': [("app_private.is_boss()", E('spend.approve'))],
 'public.exchange_1c_match': [("app_private.is_boss()", V('sys.exchange'))],
 'public.exchange_1c_status': [("app_private.is_boss()", V('sys.exchange'))],
 'public.person_find': [("app_private.is_boss()", V('ref.persons'))],
 'public.person_link': [("app_private.is_boss()", E('ref.persons'))],
 'public.person_link_cp': [("app_private.is_boss()", E('ref.persons'))],
 'public.person_link_emp': [("app_private.is_boss()", E('ref.persons'))],
 'public.person_link_user': [("app_private.is_boss()", E('sys.users'))],
 'public.person_skip': [("app_private.is_boss()", E('ref.persons'))],
 'public.person_suggest_cp': [("app_private.is_boss()", V('ref.persons'))],
 'public.person_suggest_users': [("app_private.is_boss()", V('sys.users'))],
 'public.person_users': [("app_private.is_boss()", V('sys.users'))],
 'app_private.cp_set_main': [("app_private.is_boss()", E('ref.cps'))],
}

def defs():
    sql = """select n.nspname||'.'||p.proname, pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
             where n.nspname in ('public','app_private') and p.prokind='f'"""
    out = subprocess.run(['su', 'postgres', '-c', f'psql -d adcopy -At -F "\x1f" -R "\x1e" -c "{sql}"'], capture_output=True, text=True, check=True).stdout
    res = {}
    for rec in out.split('\x1e'):
        if not rec.strip(): continue
        k, d = rec.split('\x1f', 1)
        res.setdefault(k.strip(), []).append(d)
    return res

def main():
    D = defs()
    out, report, bad = [], [], []
    for fn in sorted(set(M) | set(X)):
        if fn not in D: bad.append(f'нет функции {fn}'); continue
        if len(D[fn]) != 1: bad.append(f'перегрузка {fn}'); continue
        d = D[fn][0]; n0 = d
        for sec, expr in M.get(fn, {}).items():
            pat = re.compile(r"app_private\.has_section\('" + sec + r"'(::text)?\)")
            d, k = pat.subn(expr, d)
            if k == 0: bad.append(f'{fn}: не найден раздел {sec}')
            report.append(f'{fn}\t{sec}\t{k}\t{expr}')
        for old, new in X.get(fn, []):
            k = d.count(old)
            if k == 0: bad.append(f'{fn}: не найдено {old}')
            d = d.replace(old, new); report.append(f'{fn}\t{old}\t{k}\t{new}')
        left = re.findall(r"has_section\('[a-z]+'", d)
        if left: bad.append(f'{fn}: осталось {left}')
        out.append(d.rstrip() + ';\n')
    open('/home/claude/acc/mig/20_rewrite.sql', 'w').write('-- Проверки разделов заменены на проверки строк карточки (сгенерировано rewrite.py из текстов рабочей базы)\nset check_function_bodies = off;\n' + '\n'.join(out))
    open('/home/claude/acc/rewrite_report.tsv', 'w').write('\n'.join(report))
    print(len(out), 'функций;', 'ошибки:' if bad else 'ошибок нет', *bad, sep='\n')

main()

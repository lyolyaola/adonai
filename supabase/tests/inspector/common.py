"""Общее: что обязано быть в ответе и чего в нём быть не может."""
import json, re
FIELDS = '''version made_at complete overall problems[] unchecked[] access_until
bank.last_run_at bank.last_load_at bank.orgs bank.orgs_token_problem bank.accounts bank.loads_waiting bank.loads_stuck_over_day bank.load_errors_24h
bank.gaps.{missing_statements,missing_balances,balances_not_final,attempts_exhausted,no_balance_data,account_search_broken,other_gaps}.{n,days,from,to} bank.gaps.duplicates.n
ledger.{last_run_at,from,to,accounts,accounts_not_matching,diffs,balances_not_final,missing,gaps,duplicates,unposted,sync_issue,sequence_issue}
onec.{last_exchange_at,last_document_received_at,errors_24h} onec.last_day.{sales,receipts,returns,moves,cash_in,cash_out}
milk.{state,last_run_at,onec_last_day,site_last_day,incomplete} milk.mismatches.{open,weight,price,not_in_onec,not_on_site,not_in_table,no_weight_or_sum}
cash.{onec_orders_not_loaded,oldest_not_loaded_at,transfers_without_pair} recon.{with_difference,open,saved_acts_with_difference}
backup.{last_at,status,failed_step,problems,last_ok_at}
security.{last_check_at,passed,red_alerts_7d,yellow_alerts_7d,red_alerts_unread} security.items.{rls,anon_tables,anon_fn,anon_schema,buckets,orphans,jobs,github}
jobs.{total,off,silent_26h,failures_26h,last_failure_at} jobs.failed.adonai-*'''
def expand(s):
    m = re.search(r'\{([^}]*)\}', s)
    return [s] if not m else [x for a in m[1].split(',') for x in expand(s[:m.start()] + a + s[m.end():])]
ALLOWED = {x for s in FIELDS.split() for x in expand(s)}
def paths(j, p=''):
    if isinstance(j, dict): return {x for k, v in j.items() for x in paths(v, f'{p}.{k}' if p else k)} or ({p} if p != 'jobs.failed' else set())
    if isinstance(j, list): return {p + '[]'}
    return {re.sub(r'^jobs\.failed\.adonai-[a-z0-9-]+$', 'jobs.failed.adonai-*', p)}
SECRET = re.compile(r"аємн|АЄМН|UA\d|777[1-3]\b|(\d)\1{7}|\d+\.\d|ТОВ|ФОП|test\.invalid|d-2026|00000000-|777777|10\.9\.8|http_500|[А-Яа-яІіЇїЄє]")
def leaks(j): return [m[0] for m in SECRET.finditer(j if isinstance(j, str) else json.dumps(j, ensure_ascii=False))]

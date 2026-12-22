-- Шаг 3 выката (после миграции): вернуть в работу организации, которые старое правило заблокировало
-- за 403 на одном счёте 22.12.2026 около 01:05 UTC. Токены в хранилище не трогаются.
-- Дубли невозможны: операции пишутся по уникальному ключу (счёт, валюта, номер операции, строка).
with fixed as (
  update public.bank_companies c
     set token_status = 'не проверен', token_problem_at = null, last_error = null, discover_attempts = 0, discover_next_at = null
   where c.token_status = 'нужен новый токен' and c.last_error = 'BANK_HTTP_403'
     and c.token_problem_at between '2026-12-22 01:00:00+00' and '2026-12-22 01:10:00+00'
  returning c.id)
update public.bank_import_runs r
   set status = case when r.status = 'exhausted' then 'failed' else r.status end, attempts = 0, next_try_at = null
  from public.bank_connections bc
 where bc.id = r.connection_id and bc.company_id in (select id from fixed) and r.status <> 'complete';

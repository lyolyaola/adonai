-- Проверка после переноса (только чтение): на переписке запрета нет, на остальном есть.
select c.relname,
       exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'director_ro') as director_ro
from pg_class c join pg_namespace s on s.oid = c.relnamespace
where s.nspname = 'public' and c.relkind in ('r','p') and not c.relispartition
order by 2, 1;

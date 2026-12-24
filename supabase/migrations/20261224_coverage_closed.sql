-- Проверка письма Дота за 23.12 (п. 3 и 7в). Только ветка; в рабочую базу — после «да» Оли.
-- Счёт, который банк закрыл, после дня закрытия остатков не отдаёт, а проверка полноты каждый день писала «пропуск остатков».
-- Остатки ждём только до дня закрытия включительно, и только если последний полученный остаток: счёт закрыт, дата закрытия есть, на счёте 0.
-- Если банк снова отдаст счёт открытым, проверка вернётся сама. Выписки по закрытому счёту проверяются как раньше.
do $m$
declare d text := pg_get_functiondef('bank_private.coverage_check()'::regprocedure);
  a text := E'  bday as (\n    select a.*, g::date d from acc a join bfirst f on f.id = a.id, y, generate_series(f.f, y.d, interval ''1 day'') g),';
  b text := E'  blast as (\n    select distinct on (b.connection_id) b.connection_id id, b.source_state s, b.source_balanceout o, to_date(split_part(b.source_date_close_acc, '' '', 1), ''DD.MM.YYYY'') c\n'
    '      from acc a join public.bank_balances b on b.connection_id = a.id and b.period_start = b.period_end\n     order by b.connection_id, b.period_end desc, b.fetched_at desc),\n'
    '  bclosed as (select id, c from blast where s = ''c'' and c > date ''1900-01-01'' and o::numeric = 0),\n'
    '  bday as (\n    select a.*, g::date d from acc a join bfirst f on f.id = a.id left join bclosed z on z.id = a.id, y,\n'
    '           generate_series(f.f, least(y.d, coalesce(z.c, y.d)), interval ''1 day'') g),';
begin
  if position('bclosed as' in d) > 0 then return; end if;
  if position(a in d) = 0 then raise exception 'coverage_check изменилась, правка не применена'; end if;
  execute replace(d, a, b);
end $m$;

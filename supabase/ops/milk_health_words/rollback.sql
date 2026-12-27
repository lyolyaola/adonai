-- Откат 20261227140000_milk_health_words.sql: прежние слова. Сайт не затрагивает.
do $$ declare d text; begin
  for d in select def from app_private.fn_snapshot where tag = 'milk_health_words_20261227' loop execute d; end loop;
end $$;
delete from app_private.fn_snapshot where tag = 'milk_health_words_20261227';

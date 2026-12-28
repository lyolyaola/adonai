-- Подразделения в кассе по группам, как в один-эс (Оля, 28.12.2026: «подразделения хочу чтоб подтягивались как проэкты (они там в иерархии)»):
-- справочник для ввода (cash_fast, action «refs») отдаёт и группу подразделения — up. Повтор безопасен. Откат: убрать «, 'up', …» тем же replace.
begin;
do $do$
declare f constant regprocedure := 'app_private.cash_fast_fn(jsonb)'::regprocedure; d text := pg_get_functiondef(f); n int;
  a constant text := $a$jsonb_build_object('id', q.id, 'name', q.data->>'Наименование') order by$a$;
  b constant text := $b$jsonb_build_object('id', q.id, 'name', q.data->>'Наименование', 'up', nullif(split_part(q.data->>'Родитель', ':', 2), '')) order by$b$;
begin
  if position(b in d) > 0 then return; end if;
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'cash_depts: место для правки найдено % раз', n; end if;
  execute replace(d, a, b);
end $do$;
commit;
notify pgrst, 'reload schema';

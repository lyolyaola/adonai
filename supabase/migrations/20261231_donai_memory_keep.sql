-- Память Donai, исправление v276: разговор, который лежал в другом браузере человека, не теряется, а ложится отдельным разговором.
-- Было: перенос только пока на сервере пусто, второе устройство свой старый разговор стирало.
-- load теперь требует v=2: страница, открытая до исправления, работает по-старому, в своём браузере, и ничего не стирает.
-- Таблицы и права людей не меняются. Откат: supabase/ops/donai_memory/rollback.sql.
begin;
do $m$
declare
  d text := pg_get_functiondef('public.donai_mem(jsonb)'::regprocedure);
  a1 text := $q$      if exists (select 1 from app_private.donai_msgs m where m.user_id = me) then return jsonb_build_object('conv', c, 'ids', '[]'::jsonb, 'had', true); end if;
$q$;
  b1 text := $q$      select z.conv into n from (select m.conv, array_agg(m.body order by m.id) b from app_private.donai_msgs m where m.user_id = me group by m.conv) z
        where z.b[1:jsonb_array_length(p -> 'msgs')] = (select array_agg(app_private.donai_clean(e.value ->> 'text', 8000) order by e.ordinality) from jsonb_array_elements(p -> 'msgs') with ordinality e) order by z.conv desc limit 1;
      c := coalesce(n, (select max(m.conv) from app_private.donai_msgs m where m.user_id = me) + 1, 1);
      insert into app_private.donai_conv as d values (me, c) on conflict (user_id) do update set conv = excluded.conv;
      if n is not null then return jsonb_build_object('conv', c, 'ids', '[]'::jsonb, 'had', true); end if;
$q$;
  a2 text := $q$    -- перенос разговора из браузера: только пока на сервере пусто
$q$;
  b2 text := $q$    -- перенос разговора из браузера: отдельным разговором; такой уже перенесён (вторая вкладка) — открыть его
$q$;
  a3 text := $q$  if op = 'load' then
$q$;
  b3 text := $q$  if op = 'load' then
    if coalesce(p ->> 'v', '') <> '2' then raise exception using errcode = '22023', message = 'old_page'; end if;
$q$;
begin
  if position('old_page' in d) > 0 then return; end if;
  if (length(d) - length(replace(d, a1, ''))) <> length(a1) or (length(d) - length(replace(d, a2, ''))) <> length(a2) or (length(d) - length(replace(d, a3, ''))) <> length(a3) then raise exception 'donai_mem: текст не тот, ничего не меняю'; end if;
  execute replace(replace(replace(d, a1, b1), a2, b2), a3, b3);
end $m$;
grant execute on function public.donai_mem(jsonb) to authenticated;
commit;

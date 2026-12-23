-- Простой осмотр машины (Оля 23.12: «слишком сложно, очень много шагов, водители не смогут… максимально упростить»;
-- запрет выезда при опасной неисправности сохранить). Вместо пяти строк — один вопрос «Машина в порядке?» и одно нажатие:
-- «Да, всё в порядке», «Есть замечание» или «Опасно, ехать нельзя». При замечании и «опасно» — фото, что не так; заметка по желанию.
-- «Опасно» по-прежнему не даёт начать смену, пока ответственный не нажмёт «Исправлено» с пояснением.
-- Меняется только проверка осмотра внутри начала смены; таблицы и данные не трогаются.

do $$
declare d text; o text; n text;
begin
  d := pg_get_functiondef('app_private.fleet_shift_start__raw(jsonb)'::regprocedure);
  o := '    if jsonb_typeof(v_it) <> ''object'' then raise exception using message = ''no_check''; end if;
    foreach k in array array[''tires'', ''lights'', ''brakes'', ''leaks'', ''body''] loop
      if coalesce(v_it->''items''->>k, '''') not in (''ok'', ''warn'', ''danger'') then raise exception using message = ''no_check''; end if;
    end loop;
    v_st := case when exists (select 1 from jsonb_each_text(v_it->''items'') e where e.value = ''danger'') then ''danger''
                 when exists (select 1 from jsonb_each_text(v_it->''items'') e where e.value = ''warn'') then ''service'' else ''ok'' end;
    if v_st <> ''ok'' and coalesce(v_it->>''photo'', '''') = '''' then raise exception using message = ''no_check_photo''; end if;
    insert into public.fleet_checks (vehicle_id, driver_id, items, status, note, photo)
    values (v.id, me, jsonb_build_object(''tires'', v_it->''items''->>''tires'', ''lights'', v_it->''items''->>''lights'', ''brakes'', v_it->''items''->>''brakes'',
              ''leaks'', v_it->''items''->>''leaks'', ''body'', v_it->''items''->>''body''), v_st, left(nullif(btrim(v_it->>''note''), ''''), 500), nullif(v_it->>''photo'', ''''))
    returning id into v_chk;';
  n := '    if jsonb_typeof(v_it) <> ''object'' or coalesce(v_it->>''status'', '''') not in (''ok'', ''warn'', ''danger'') then raise exception using message = ''no_check''; end if;
    v_st := case v_it->>''status'' when ''warn'' then ''service'' else v_it->>''status'' end;
    if v_st <> ''ok'' and coalesce(v_it->>''photo'', '''') = '''' then raise exception using message = ''no_check_photo''; end if;
    insert into public.fleet_checks (vehicle_id, driver_id, items, status, note, photo)
    values (v.id, me, ''{}''::jsonb, v_st, left(nullif(btrim(v_it->>''note''), ''''), 500), nullif(v_it->>''photo'', ''''))
    returning id into v_chk;';
  if position(n in d) > 0 then return; end if;
  if position(o in d) = 0 then raise exception 'fleet_shift_start__raw: anchor not found'; end if;
  execute replace(d, o, n);
end $$;

-- Маршрут, водитель и машина — отдельные карточки (Оля 24.12: «маршрут, это не означает, что именно эта машина поедет…
-- машина может поменяться. Водитель может перейти на другой маршрут… по умолчанию связаны, но это должно меняться»).
-- Водителю на старте смены: сначала его маршруты (где он водитель по умолчанию), у каждого маршрута — машина по умолчанию:
-- указанная в карточке маршрута, а если её нет — та, что чаще всего ездит с этим маршрутом в ТТН один-эс (Оля 24.12).
-- Сайт подставляет их, водитель может выбрать другой маршрут и другую машину; в путевой лист пишется то, что выбрали.
-- Меняется только то, что отдаёт экран водителя; таблицы и данные не трогаются.
do $$
declare d text;
begin
  d := pg_get_functiondef('app_private.fleet_my_day__raw()'::regprocedure);
  if position('''mine''' in d) = 0 then
    d := replace(d, '''routes'', coalesce((select jsonb_agg(jsonb_build_object(''id'', r.id, ''code'', r.code, ''name'', r.name,',
                    '''routes'', coalesce((select jsonb_agg(jsonb_build_object(''id'', r.id, ''code'', r.code, ''name'', r.name, ''mine'', r.driver_id is not distinct from me, ''vehicle_id'', coalesce(r.vehicle_id, r.ttn_vehicle_id),');
    d := replace(d, 'order by r.name) from public.fleet_routes r where r.active', 'order by (r.driver_id is not distinct from me) desc, r.name) from public.fleet_routes r where r.active');
    if position('''mine''' in d) = 0 or position('is not distinct from me) desc' in d) = 0 then raise exception 'fleet_my_day__raw: anchor not found'; end if;
    execute d;
  end if;
end $$;

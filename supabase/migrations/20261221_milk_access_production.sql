-- Оля 21.12.2026: «чтобы девочки смогли не с таблицей работать, а уже тут».
-- «Молочное сырьё» видят все с разделом «Производство»; вносят владелец и «Производство» (директор только смотрит).
create or replace function app_private.milk_can_edit() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.is_owner() or (app_private.has_section('production') and not app_private.is_director())
$$;
grant execute on function app_private.milk_can_edit() to authenticated;
-- В app_private.milk_register: чтение — has_section('production'); save/void — milk_can_edit(); аннулировать может автор или владелец.
-- (применено заменой строк в теле функции, см. журнал миграций Supabase milk_access_production)

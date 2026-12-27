-- SEC-003: та же проверка входа, но быстрая. После v155 app_private.aal_ok() стоила около 0,5 мс за вызов (вложенные SQL-функции
-- заново разбираются при каждом вызове). Отчёты вызывают её для каждой строки через desk_ok, и «Затраты» не укладывались в 8 секунд.
-- Правила не меняются: тот же порядок причин и те же ответы. plpgsql держит готовый план до конца соединения.
do $$ begin if to_regprocedure('app_private.sec_why()') is null then raise exception 'Сначала миграция 20261224_security_control.sql'; end if; end $$;

create or replace function app_private.sec_why() returns text language plpgsql stable security definer set search_path to '' as $f$
declare u uuid := auth.uid(); s text; v uuid;
begin
  if u is null then return null; end if;
  if exists (select 1 from app_private.sec_blocks b where b.user_id = u) then return 'blocked'; end if;
  if exists (select 1 from app_private.sec_lock l where l.on_at is not null)
    and not exists (select 1 from public.app_users a where a.user_id = u and a.role = 'owner' and a.status = 'active') then return 'lock'; end if;
  s := auth.jwt() ->> 'session_id';
  if s is null or s = '' then return null; end if;
  if s !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return 'ended'; end if;
  v := s::uuid;
  if not exists (select 1 from auth.sessions x where x.id = v and x.user_id = u and (x.not_after is null or x.not_after > now())) then return 'ended'; end if;
  return null;
end $f$;
create or replace function app_private.sec_live() returns boolean language plpgsql stable security definer set search_path to '' as $f$ begin return app_private.sec_why() is null; end $f$;

create or replace function app_private.aal_ok() returns boolean language plpgsql stable security definer set search_path to '' as $f$
begin
  if auth.uid() is null then return true; end if;
  if not app_private.sec_live() then return false; end if;
  if not app_private.sec_code_required() then return true; end if;
  return app_private.sec_session_mailed() or exists (select 1 from app_private.sec_trusted_sessions t
    where t.session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid and t.user_id = auth.uid());
end $f$;
notify pgrst, 'reload schema';

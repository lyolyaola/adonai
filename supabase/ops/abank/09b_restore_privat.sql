-- Вернуть функции ПриватБанка в точности как до А-Банка (тексты сохранены 22.12.2026 в app_private.abank_privat_backup перед этапом 1).
-- Сначала 09_rollback.sql (выключить А-Банк). Ничего не удаляет.
begin;
do $$ declare r record; begin
  for r in select * from app_private.abank_privat_backup where k like 'bank_private.%' loop execute r.def; end loop;
  -- ограничение provider возвращаем, только если счетов А-Банка нет
  if not exists (select 1 from public.bank_connections where provider = 'abank') then
    alter table public.bank_connections drop constraint bank_connections_provider_check;
    execute 'alter table public.bank_connections add constraint bank_connections_provider_check ' ||
            (select def from app_private.abank_privat_backup where k = 'bank_connections_provider_check');
  end if;
end $$;
commit;
select k, md5 = md5(pg_get_functiondef(k::regprocedure)) same from app_private.abank_privat_backup where k like 'bank_private.%';

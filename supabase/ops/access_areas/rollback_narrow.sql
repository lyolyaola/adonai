-- 1) Сузить старые галочки до того, что выдано по новой карточке (кроме владельца).
-- Старый раздел даёт и смотреть, и менять, и по всем организациям, поэтому он остаётся,
-- только если сейчас по всем строкам раздела есть «смотрит», по изменяемым — «меняет», и организации — «все», а для «Склада» и склады — «все»
-- (старая схема не умеет ограничивать организацию и склад; аудит Дота 06efaf2, п. 6). Кассы старая схема ограничивает сама (cash_desks).
-- Иначе раздел снимается (человек теряет доступ, а не получает лишний).
set local app.access_rpc = 'on';
with x as (
  select u.user_id,
    coalesce(array(select s from unnest(u.sections) s
      where not exists (select 1 from public.access_areas ar where ar.section = s
                          and not exists (select 1 from public.user_access a where a.user_id = u.user_id and a.area = ar.code
                                            and a.can_view and (a.can_edit or not ar.editable)))
        and exists (select 1 from public.access_areas ar where ar.section = s)
        and exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'company' and sc.ref = '*')
        and (s <> 'stock' or exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'warehouse' and sc.ref = '*'))), '{}') sections,
    not exists (select 1 from public.access_areas ar where not exists (select 1 from public.user_access a where a.user_id = u.user_id and a.area = ar.code
                  and a.can_view and (a.can_edit or not ar.editable)))
      and exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'company' and sc.ref = '*')
      and exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'desk' and sc.ref = '*')
      and exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'warehouse' and sc.ref = '*') all_edit,
    not exists (select 1 from public.access_areas ar where not exists (select 1 from public.user_access a where a.user_id = u.user_id and a.area = ar.code and a.can_view))
      and exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'company' and sc.ref = '*')
      and exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'desk' and sc.ref = '*')
      and exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'warehouse' and sc.ref = '*') all_view,
    exists (select 1 from public.user_access a where a.user_id = u.user_id and a.area = 'sys.journal' and a.can_view) j,
    exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'company' and sc.ref = '*')
      and exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'warehouse' and sc.ref = '*') co_star,
    exists (select 1 from public.user_access a where a.user_id = u.user_id and a.area = 'acc.rules' and a.can_edit) acct,
    exists (select 1 from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'desk' and sc.ref = '*') desk_all,
    array(select sc.ref::uuid from public.user_scope sc where sc.user_id = u.user_id and sc.kind = 'desk' and sc.ref <> '*') desks
  from public.app_users u where u.role <> 'owner')
update public.app_users u set
  sections = case when u.is_director then '{}' else x.sections end,
  is_admin = u.is_admin and x.all_edit,
  is_director = u.is_director and x.all_view,
  -- старый «весь журнал» показывает все строки без фильтра по правам — оставляем, только если человек и так видит всё
  journal_all = u.journal_all and x.j and x.all_view,
  is_accountant = u.is_accountant and x.acct and x.co_star,
  cash_desks = case when x.desk_all then u.cash_desks
                    when u.cash_desks is null then x.desks
                    else array(select d from unnest(u.cash_desks) d where d = any(x.desks)) end
from x where x.user_id = u.user_id;
set local app.access_rpc = '';

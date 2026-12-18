-- «Организации»: VAT payer mark (empty until someone sets it), and the view the page and its card read.
alter table public.bank_companies add column if not exists vat_payer boolean;
comment on column public.bank_companies.vat_payer is 'Платник ПДВ: true / false, null — не вказано. Ставить вручну за реєстром платників ПДВ (ДПС), не вгадувати.';

create or replace view public.site_companies with (security_invoker = true) as
select id,
    name,
    tax_id as code,
    token_status,
    last_success_at,
    (select count(*) from public.bank_connections c where c.company_id = co.id) as accounts,
    tax_group,
    tax_group_confirmed,
    vat_payer,
    active,
    history_from,
    token_checked_at,
    token_problem_at,
    created_at
from public.bank_companies co;

create or replace function public.app_company_vat_set(p_company uuid, p_vat boolean)
returns json language plpgsql security definer set search_path to '' as $function$
begin
  if not app_private.can_tax_group() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  update public.bank_companies set vat_payer = p_vat where id = p_company;
  if not found then raise exception using errcode = '22023', message = 'no_company'; end if;
  return json_build_object('ok', true);
end $function$;
revoke all on function public.app_company_vat_set(uuid, boolean) from public, anon;
grant execute on function public.app_company_vat_set(uuid, boolean) to authenticated;

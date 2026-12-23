-- Маска ответа сервера по названиям полей (не угадывая по содержимому, Дот 22.12.2026):
-- поля счетов и карт -> app_private.acc_num (подпись + последние 4 цифры, полный номер только с правом);
-- поля свободного текста -> app_private.acc_free (без права — null). Остальные поля не трогаются.
create or replace function app_private.out_mask_keys(kind text) returns text[] language sql immutable set search_path to '' as $$
  select case kind
    when 'acc' then array['iban','recipient_iban','counterparty_account','card','card_net','card_gross','bank_card','card_mask',
                          'AUT_CNTR_ACC','payer_account','recipient_account','source_aut_cntr_acc','other_iban']
    when 'free' then array['purpose','comment','note','osnd','OSND','source_osnd','Комментарий','paid_note','decision_note',
                           'cancel_reason','owner_note','bank_error'] end $$;

create or replace function app_private.out_mask_walk(j jsonb, p_iban boolean, p_free boolean) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare k text; v jsonb; r jsonb; acc text[] := app_private.out_mask_keys('acc'); fr text[] := app_private.out_mask_keys('free');
begin
  if j is null then return null; end if;
  case jsonb_typeof(j)
    when 'object' then
      r := '{}'::jsonb;
      for k, v in select * from jsonb_each(j) loop
        if jsonb_typeof(v) = 'string' and not p_iban and k = any (acc) then
          r := r || jsonb_build_object(k, app_private.mask_acc_label(v #>> '{}'));
        elsif jsonb_typeof(v) = 'string' and k = any (fr) then
          r := r || jsonb_build_object(k, case when not p_free then null when p_iban then v #>> '{}' else app_private.mask_acc_text(v #>> '{}') end);
        elsif jsonb_typeof(v) in ('object', 'array') then
          r := r || jsonb_build_object(k, app_private.out_mask_walk(v, p_iban, p_free));
        else
          r := r || jsonb_build_object(k, v);
        end if;
      end loop;
      return r;
    when 'array' then
      return coalesce((select jsonb_agg(app_private.out_mask_walk(e, p_iban, p_free) order by n) from jsonb_array_elements(j) with ordinality t(e, n)), '[]'::jsonb);
    else return j;
  end case;
end $$;

create or replace function app_private.out_mask(j jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_iban boolean := app_private.see_iban(); v_free boolean := app_private.acc_view('data.free_text');
begin
  if j is null or (v_iban and v_free) then return j; end if;
  return app_private.out_mask_walk(j, v_iban, v_free);
end $$;
revoke all on function app_private.out_mask(jsonb), app_private.out_mask_walk(jsonb, boolean, boolean), app_private.out_mask_keys(text) from public, anon;
grant execute on function app_private.out_mask(jsonb) to authenticated;

-- А-Банк, пробный день (ABANK-002): если при повторном чтении дня ранее записанной операции нет в ответе банка,
-- день не засчитывается (код missing_rows). Операция не удаляется — решает человек.
-- Правка точечная: меняет только abank_save_payments; если её текст не тот, что ожидается, падает и ничего не меняет.
-- Повторное применение ничего не делает. Этап (abank_switch), справочник статусов и права не трогает.
insert into bank_private.abank_codes values ('missing_rows', 'ранее загруженной операции нет в новом ответе банка') on conflict do nothing;
do $$
declare d text := pg_get_functiondef('public.abank_save_payments(uuid,date,date,jsonb,boolean)'::regprocedure); n text;
begin
  if position('v_missing' in d) > 0 then return; end if;
  n := replace(d, 'v_ok boolean; v_code text;', 'v_ok boolean; v_code text; v_missing int := 0;');
  n := replace(n, 'v_ok := bad = 0 and not p_truncated;',
    $x$select count(*) into v_missing from public.bank_transactions t where t.connection_id = conn.id
     and to_date(t.source_dat_od, 'DD.MM.YYYY') between p_from and p_to and not (t.bank_ref = any(refs));
  v_ok := bad = 0 and not p_truncated and v_missing = 0;$x$);
  n := replace(n, $x$when bad > 0 then 'incomplete_rows' end;$x$, $x$when v_missing > 0 then 'missing_rows' when bad > 0 then 'incomplete_rows' end;$x$);
  n := replace(n, $x$'rejected', bad, 'complete', v_ok)$x$, $x$'rejected', bad, 'missing', v_missing, 'complete', v_ok)$x$);
  if length(n) - length(d) < 300 or n !~ 'v_missing int := 0' or n !~ 'and v_missing = 0' or n !~ 'when v_missing > 0' or n !~ '''missing'', v_missing' then
    raise exception 'abank_save_payments изменилась, правка не применена';
  end if;
  execute n;
end $$;

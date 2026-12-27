-- Метки счетов в назначении: каждая правка в один знак на каждом месте (около 2300 вариантов). Пишет «испорчено/видно/вариантов/отказов». Данные выдуманные.
-- Запускает run.py под человеком без права на полные номера; :op — номер ордера, данные после проверки возвращаются.
begin;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a3', true), set_config('t.op', :'op', true) \g /dev/null
create temp table res(bad int, seen int, n int, ref int) on commit drop;
do $$
declare olds text[] := array['З UA213223130000026007233561111 за сир', 'Картка 4149499312345678', 'Картка 4149 4993 1234 5678 до 25.12', 'UA213223130000026007233561111; UA903052992990004149123452222', 'р/р UA21 3223 1300 0002 6007 2335 6111 1, картка 4149-4993-1234-5678'];
  nums text[] := array['UA213223130000026007233561111', 'UA903052992990004149123452222', '4149499312345678', 'UA21 3223 1300 0002 6007 2335 6111 1', '4149 4993 1234 5678', '4149-4993-1234-5678'];
  o bigint := current_setting('t.op')::bigint; ol text; m text; t text; r text; c text; p text; v text; i int; k int; bad int := 0; seen int := 0; n int := 0; ref int := 0;
begin
  if app_private.see_iban() or not app_private.acc_view('data.free_text') then raise exception 'проверка не под тем человеком'; end if;
  foreach ol in array olds loop
    update public.cash_ops set purpose = ol where id = o; m := app_private.mask_acc_text(ol);
    for i in 1 .. length(m) + 1 loop foreach c in array array['', 'a', 'Z', 'і', '7', '1', ' ', '.', '-', '…', '/', '(', E'\n'] loop for k in 0 .. 1 loop
      t := left(m, i - 1) || c || substr(m, i + k); continue when t = m; n := n + 1;
      begin r := app_private.cash_pur_text(o, t); exception when sqlstate '22023' then ref := ref + 1; continue; end;
      v := regexp_replace(app_private.mask_acc_text(r), '[^0-9]', '', 'g');
      foreach p in array nums loop
        if position(regexp_replace(p, '[^0-9]', '', 'g') in v) > 0 then seen := seen + 1; end if;                                -- номер стал виден
        if position(left(p, 12) in r) > 0 and r !~ ('(^|[^0-9A-Za-z])' || p || '($|[^0-9A-Za-z])') then bad := bad + 1; end if;  -- к номеру что-то приросло или он неполный
      end loop;
      if r ~ '(UA…|UA[0-9]{0,4}($|[^0-9 ]))' then bad := bad + 1; end if;                                                        -- в базу попал обрывок метки
    end loop; end loop; end loop;
  end loop;
  insert into res values (bad, seen, n, ref);
end $$;
select bad || '/' || seen || '/' || (n > 2000) || '/' || (ref > 500) from res;
rollback;

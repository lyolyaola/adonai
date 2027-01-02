-- Убрать статью у переводов между своими. Ордера, банк и статьи людей остаются; переводы снова видны «Без статьи».
begin;
select cron.unschedule('adonai-own-move');
delete from app_private.cash_onec_item h using app_private.own_move p, app_private.own_move_item m where p.src = 'cash' and h.op_id::text = p.out_id and h.item_id = m.item_id;
delete from public.bank_tx_items where not manual and set_by_name = 'Перевод между своими';
update public.expense_items i set active = false from app_private.own_move_item m where i.id = m.item_id;
drop function app_private.own_move_refresh(integer);
drop function app_private.own_move_key(text);
drop table app_private.own_move, app_private.own_move_item;
commit;

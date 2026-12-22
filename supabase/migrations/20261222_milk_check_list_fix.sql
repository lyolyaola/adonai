-- v127 (Dec 22, Оля «Исправь молоко»): список «Сверка с один-эс» падал с ошибкой «column u.id does not exist».
-- Применено через apply_migration «milk_check_list_fix»: в app_private.milk_check_fn(jsonb) поле
-- public.app_users ищется по user_id (было u.id). Больше ничего не менялось.
do $$ declare d text; begin
 d := pg_get_functiondef('app_private.milk_check_fn(jsonb)'::regprocedure);
 if position('where u.id=e.resp' in d)=0 then raise exception 'pattern_not_found'; end if;
 execute replace(d,'where u.id=e.resp','where u.user_id=e.resp');
end $$;

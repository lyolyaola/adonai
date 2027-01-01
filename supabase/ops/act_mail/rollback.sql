-- Откат отправки актов сверки. Сначала вернуть прежний сайт и удалить функцию act-mail. Контакты и отметки об отправке удаляются: при нужде сначала сохранить cp_contacts и cp_act_sends.
begin;
do $m$
declare r record; src text; neu text;
begin
  for r in select * from (values
    ('app_private.mail_row(app_private.mail_msgs)', $a$ 'site', app_private.mail_site(m),$a$),
    ('app_private.mail_cp(text, text, boolean)', $a$
  select min(k.counterparty_id), count(distinct k.counterparty_id) into c, n from app_private.cp_contacts k where k.kind = 'email' and k.value = lower(p_from); if n = 1 then return c; end if; c := null;$a$)) v(f, a) loop
    src := pg_get_functiondef(r.f::regprocedure); neu := replace(src, r.a, ''); if neu = src then raise exception 'act_mail rollback: в % нет правки', r.f; end if; execute neu;
  end loop;
end $m$;
drop function public.cp_mail_card(jsonb), public.cp_contact_save(jsonb), public.cp_contact_del(jsonb), public.cp_act_doc(jsonb), public.cp_act_take(jsonb), public.cp_act_done(jsonb), public.act_mail_from();
drop function app_private.mail_site(app_private.mail_msgs), app_private.cp_act_json(bigint, text), app_private.cp_act_rows(jsonb), app_private.cp_contact_hints(bigint), app_private.cp_contact_json(app_private.cp_contacts), app_private.cp_act_send_json(app_private.cp_act_sends), app_private.cp_phone(text), app_private.onec_loaded_at();
drop table app_private.cp_act_sends, app_private.cp_contacts;
commit;

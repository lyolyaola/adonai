-- FIRM-MAIL-002: сортировка писем уточнена по первому настоящему заходу (28.12.2026): подборки тендеров по подписке — рассылка, «рах …» и «звiтнiсть» с латинской i — документы.
begin;
create or replace function app_private.mail_kind(p_from text, p_subject text, p_files text, p_body text, p_bulk boolean, p_auto boolean, p_promo boolean, p_force text, p_cp boolean) returns text language sql immutable set search_path to '' as $$
  with x as (select translate(coalesce(p_subject, '') || ' ' || coalesce(p_files, ''), 'iI', 'іІ') as s, translate(coalesce(p_subject, ''), 'iI', 'іІ') as t, p_force is not distinct from 'keep' or p_cp as known)   -- латинская i внутри украинских слов: «звiтнiсть»
  select case
    when p_force in ('news', 'auto', 'doc', 'tender') then p_force
    when p_from in ('no-reply@accounts.google.com', 'google-noreply@google.com') then 'safe'
    when t ~* '\d+ нов\w+ тендер' then 'news'   -- подборка по подписке, не приглашение
    when (p_bulk or p_promo) and t ~* '(запрошен|приглаш).{0,40}(участ|закуп|торг|тендер)' then 'tender'
    when (p_bulk or p_promo) and not known then 'news'
    when not known and t ~* '(веб[іи]нар|сем[іи]нар|знижк|скидк|розпродаж|распродаж|промокод|кешб[еэ]к|передплат|дайджест|(з|із|с) (різдв|рождеств|нов)|новини)' then 'news'
    when s ~* '(повернен|возврат)' then 'ret'
    when s ~* '(замовлен|\mзаказ|\mзаявк)' then 'order'
    when t ~* '(тендер|\mторг(и|ах|ів|ов)\M|(запрошен|приглаш).{0,40}(участ|закуп)|закупівл|закупк)' then 'tender'
    when s ~* '(рахун[ок]|\mрах\M|\mсч[её]т|\mакт(и|у|а|ів|ом|ы|ов|ів)?\M|зв[іи]р|сверк|догов[оі]р|\mугод|накладн|дов[іе]рен|тариф|специф[іи]кац|\mдодат(ок|к)|реквізит|реквизит|\mзв[іи]т|податков|налогов|л[іи]ценз|обсяг|(організаційно|организационно)-прав)' then 'doc'
    when t ~* '(ком\.?ерц|коммерч)\w* *(проп|предл)' then 'offer'
    when coalesce(p_body, '') ~* '(рахунок на оплату|счет на оплату|акт звір|акт свер|видаткова накладна|расходная накладная)' then 'doc'
    when p_auto and not known then 'auto'
    when (p_bulk or p_promo) and not coalesce(p_force = 'keep', false) then 'news'
    else 'letter' end from x $$;
revoke all on function app_private.mail_kind(text, text, text, text, boolean, boolean, boolean, text, boolean) from public, anon, authenticated;
select app_private.mail_sort(array(select id from app_private.mail_msgs));
commit;

-- Маска номеров счетов и карт отдельно (просьба треда ответа Доту, 23.12): ровно три функции из миграции ветки claude/onec-doc-form, коммит 43db6d3,
-- без receipt_doc (расширение полей Дот пока не пускает). Нужна миграции прав (20261223_access_areas.sql): на них стоят acc_num, acc_text, acc_free и out_mask.
-- Идёт по имени перед ней. Откат: supabase/ops/access_mask/rollback.sql (после отката прав).
-- v132: маска номеров счетов и карт (ревью Дота 22.12, третья проверка).
-- 1) IBAN: две латинские буквы, две цифры и дальше цифры/буквы с пробелами или дефисами (у UA ровно 25 знаков после контрольных цифр,
--    сумма или номер после IBAN не захватываются). Вместо номера — код страны, «…» и последние 4 цифры: UA…4567.
-- 2) Цепочки цифр через пробелы (до 3 подряд), неразрывный пробел, табуляцию, дефис, тире, подчёркивание; точка и косая — только между группами по 4.
--    Если в куске 13+ цифр и в нём есть группа из 13+ цифр или все группы не длиннее 4 (карта, IBAN без кода) — скрывается весь кусок.
--    Иначе скрываются только ряды коротких групп, где всего 13+ цифр. Короче 13 цифр (телефоны, ЄДРПОУ, даты, суммы) не трогается.
-- 3) Слитный код с латинскими буквами без разделителей (ABC1234567890123456, артикул, серийный номер) — не номер счёта, не трогается.
create or replace function app_private.mask_acc_text(t text) returns text
  language plpgsql immutable set search_path to '' as $f$
declare
  ire constant text := '[A-Za-z]{2}[0-9]{2}(?:[ \t\u00a0-]{0,3}[0-9A-Za-z]){11,34}';
  cre constant text := '[0-9]+(?:(?:[ \t\u00a0]{1,3}|[./_\u2013\u2014-])[0-9]+)*';
  r text; gaps text[]; ch text[]; outp text; m text; tail text; dig text;
  i int; j int; k int; cut int; n int;
  dgs text[]; sps text[]; s0 int; s1 int; sd text; mx int; run text; rundig text; segout text; q int;
begin
  if t is null or t !~ '[0-9]' then return t; end if;
  r := t;
  -- 1. IBAN
  if r ~ ire then
    gaps := regexp_split_to_array(r, ire);
    select array_agg(y.x[1] order by y.o) into ch from regexp_matches(r, '(' || ire || ')', 'g') with ordinality y(x, o);
    outp := gaps[1];
    for i in 1 .. coalesce(array_length(ch, 1), 0) loop
      m := ch[i]; tail := '';
      if upper(left(m, 2)) = 'UA' then
        k := 0; cut := length(m);
        for j in 5 .. length(m) loop
          if substr(m, j, 1) ~ '[0-9A-Za-z]' then k := k + 1; if k = 25 then cut := j; exit; end if; end if;
        end loop;
        tail := substr(m, cut + 1); m := left(m, cut);
      else
        tail := coalesce(substring(m from '((?:[ \t\u00a0-]+[A-Za-z]+)+)$'), '');
        m := left(m, length(m) - length(tail));
      end if;
      dig := regexp_replace(m, '[^0-9]', '', 'g');
      if right(gaps[i], 1) ~ '[0-9A-Za-z]' or length(dig) < 12 then outp := outp || ch[i];
      else outp := outp || upper(left(m, 2)) || '…' || right(dig, 4) || tail; end if;
      outp := outp || gaps[i + 1];
    end loop;
    r := outp;
  end if;
  -- 2. Цепочки цифр
  gaps := regexp_split_to_array(r, cre);
  select array_agg(y.x[1] order by y.o) into ch from regexp_matches(r, '(' || cre || ')', 'g') with ordinality y(x, o);
  outp := gaps[1];
  for i in 1 .. coalesce(array_length(ch, 1), 0) loop
    m := ch[i];
    if length(regexp_replace(m, '[^0-9]', '', 'g')) < 13
       or (m ~ '^[0-9]+$' and (right(gaps[i], 1) ~ '[A-Za-z]' or left(gaps[i + 1], 1) ~ '[A-Za-z]')) then
      outp := outp || m;
    else
      select array_agg(y.x[1] order by y.o), array_agg(y.x[2] order by y.o) into dgs, sps
        from regexp_matches(m, '([0-9]+)([^0-9]*)', 'g') with ordinality y(x, o);
      n := array_length(dgs, 1); s0 := 1;
      for s1 in 1 .. n loop
        -- конец куска: последняя группа или точка/косая не между двумя группами по 4
        continue when s1 < n and not (sps[s1] in ('.', '/') and not (length(dgs[s1]) = 4 and length(dgs[s1 + 1]) = 4));
        sd := ''; mx := 0;
        for q in s0 .. s1 loop sd := sd || dgs[q]; mx := greatest(mx, length(dgs[q])); end loop;
        if length(sd) >= 13 and (mx >= 13 or mx <= 4) then
          outp := outp || '…' || right(sd, 4) || sps[s1];
        else
          segout := ''; run := ''; rundig := '';
          for q in s0 .. s1 loop
            if length(dgs[q]) <= 4 then
              run := run || dgs[q] || sps[q]; rundig := rundig || dgs[q];
            else
              segout := segout || case when length(rundig) >= 13 then '…' || right(rundig, 4) || coalesce(substring(run from '[^0-9]+$'), '') else run end;
              run := ''; rundig := '';
              segout := segout || dgs[q] || sps[q];
            end if;
          end loop;
          segout := segout || case when length(rundig) >= 13 then '…' || right(rundig, 4) || coalesce(substring(run from '[^0-9]+$'), '') else run end;
          outp := outp || segout;
        end if;
        s0 := s1 + 1;
      end loop;
    end if;
    outp := outp || gaps[i + 1];
  end loop;
  return outp;
end $f$;
-- Название банковского счёта: если в нём 6+ цифр — только буквенная подпись и последние 4 цифры, исходные цифры не остаются.
create or replace function app_private.mask_acc_label(t text) returns text
  language sql immutable set search_path to '' as $f$
  select case when t is null then null
    when length(regexp_replace(t, '[^0-9]', '', 'g')) >= 6
      then concat_ws(' ', nullif(btrim(regexp_replace(regexp_replace(t, '[0-9]', '', 'g'), '[^[:alpha:]]+', ' ', 'g')), ''), '…' || right(regexp_replace(t, '[^0-9]', '', 'g'), 4))
    else app_private.mask_acc_text(t) end
$f$;
-- Строковые значения объекта (строка табличной части) — через mask_acc_text.
create or replace function app_private.mask_acc_json(j jsonb) returns jsonb
  language sql immutable set search_path to '' as $f$
  select coalesce(jsonb_object_agg(k, case when jsonb_typeof(v) = 'string' then to_jsonb(app_private.mask_acc_text(v #>> '{}')) else v end), '{}')
  from jsonb_each(j) x(k, v)
$f$;
revoke all on function app_private.mask_acc_text(text), app_private.mask_acc_label(text), app_private.mask_acc_json(jsonb) from public, anon, authenticated;


-- Файл для пробы ОДНОГО черновика в один-эс: режим обработки «Проба: один черновик из файла, не проводить, без интернета».
-- Только чтение. Берёт последнюю выручку точки указанной кассы как образец и делает из неё приход на 1 грн с новым ключом.
-- Ни отправка на сайте, ни функция обмена, ни день перехода для этой пробы не нужны. Результат положить в .txt (UTF-8), в репозиторий не класть.
with s as (select r.meta, r.id, r.data from public.cash_ops o join public.cash_desks d on d.id = o.desk_id join public.onec_raw r on r.id = o.onec_id and r.kind = 'doc' and r.meta = 'Документ.ПриходныйКассовыйОрдер' and not r.removed
    where d.name = 'Кременчук' and o.kind = 'retail' and o.cancelled_at is null and r.data->>'Подразделение' is not null order by o.op_at desc limit 1)
select concat_ws(E'\n', 'doc=' || gen_random_uuid(), 'ver=1', 'del=0', 'meta=' || s.meta, 'vid=' || split_part(s.data->>'ВидОперации', ':', 2), 'date=' || to_char(now() at time zone 'Europe/Kyiv', 'YYYYMMDDHH24MISS'), 'sum=1.00',
  'kassa=' || (s.data->>'Касса'), 'org=' || (s.data->>'Организация'), 'cp=' || (s.data->>'Контрагент'), 'dept=' || (s.data->>'Подразделение'),
  'item=' || coalesce(s.data->'ТЧ.РасшифровкаПлатежа'->0->>'СтатьяДвиженияДенежныхСредств', s.data->>'СтатьяДвиженияДенежныхСредств'), 'name=' || coalesce(s.data->>'ПринятоОт', ''),
  'basis=ПРОБА АДОНАЙ, пометить на удаление', 'comment=Адонай ПРОБА, пометить на удаление', 'bux=' || case when (s.data->>'ОтражатьВБухгалтерскомУчете')::boolean then '1' else '0' end, 'sample=' || s.meta || ':' || s.id, 'end=', 'done=1') proba from s;

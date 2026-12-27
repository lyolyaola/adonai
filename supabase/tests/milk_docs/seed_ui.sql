-- одна накладная сайта рядом с накладной один-эс Т-1 (для проверки в браузере)
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', false);
select public.milk_doc('{"action":"save","token":"00000000-0000-0000-0000-00000000f001","at":"2026-12-15T09:30:00+02:00","partner":"P1","contract":"K1","warehouse":"Склад 1","tariff":"ЗаНатуру","grade":"I сорт","form":"Первая","comment":"","lines":[{"kg":400,"fat":3.7,"protein":3,"price":12.5}]}');

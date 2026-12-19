-- Акты сверок не сохранялись: построчный триггер director_ro возвращал NULL и молча отменял каждую запись.
-- Защита «Директор только смотрит» остаётся: её держит триггер director_ro на уровне всей команды.
DROP TRIGGER IF EXISTS reconciliation_acts_director_ro_trg ON public.reconciliation_acts;

-- Физлица из один-эс с папками (Продавцы, Виробництво…): parent_1c и is_group. Помеченные на удаление обработка не шлёт.
alter table public.onec_persons add column if not exists parent_1c text, add column if not exists is_group boolean not null default false;
create index if not exists onec_persons_parent on public.onec_persons (parent_1c);
-- exchange_1c_apply_persons дописан заменой текста (parent/group из присланных данных); см. применённую миграцию onec_persons_folders.

-- Взаиморасчёты с контрагентами по документам один-эс (22.12.2026, Оля: «журнал поступлений… привязать оплаты»).
-- Как регистр один-эс ВзаиморасчетыСКонтрагентами: amt + = контрагент должен нам (Дебет в акте сверки), − = мы должны ему (Кредит).
-- Применено в базе миграциями settle_movements, settle_pull, settle_rows_korr_sign, settle_contract_fifo, settle_openings.
-- Проверка: движения документов сверены со строками актов сверки один-эс (2026): совпадают все виды, кроме единичных строк;
-- «Изменение задолженности» в Корректировке долга создаёт долг строки (49 из 49 строк актов), взаимозачёт и списание закрывают.
--
-- Таблицы (app_private):
--   settle_mov(doc, line, at, cp, contract, org, amt, ref)  — движения по договорам; ref = ДокументРасчетовСКонтрагентом / Сделка
--   settle_state(wm_at, wm_key)                             — до какой записи onec_raw (по полю at) уже разобрано
--   settle_dirty(contract)                                  — договоры, которые надо пересчитать
--   settle_link(contract, a, b, amt, how)                   — документ a закрыт документом b: how = 'doc' (указано в один-эс) | 'fifo' (по очереди, самый старый долг)
--   settle_doc(doc, contract, at, amt, open)                — сумма документа по договору и сколько не закрыто
--   settle_opening(contract, amt, act, act_no, act_from)    — долг на 01.01.2026 из самого раннего акта сверки за 2026 (остаток на начало − движения до даты акта)
--
-- Функции (app_private): settle_rows(meta, data) — движения одного документа; settle_metas(); settle_pull(lim) — новые и изменённые документы;
--   settle_openings(); settle_contract(contract) — разнесение оплат; settle_run(lim_docs, lim_contracts) — всё вместе.
-- Крон: adonai-settle '3-59/10 * * * *' → settle_run(20000, 2000).
-- Индекс onec_raw_at (at, meta, id) where kind = 'doc'.
--
-- Договоры один-эс все «по договору в целом», поэтому оплата без указанного документа закрывает самый старый долг по договору.
-- Без акта сверки долг считается только по документам с 01.01.2026 (раньше документы из один-эс не грузились).

create table if not exists app_private.settle_mov (doc text not null, line int not null, at timestamptz not null, cp text, contract text not null, org text, amt numeric not null, ref text, primary key (doc, line));
create index if not exists settle_mov_contract on app_private.settle_mov (contract, at);
create index if not exists settle_mov_cp on app_private.settle_mov (cp);
create table if not exists app_private.settle_state (id int primary key default 1, wm_at timestamptz not null default '-infinity', wm_key text not null default '');
create table if not exists app_private.settle_dirty (contract text primary key, at timestamptz not null default now());
create table if not exists app_private.settle_link (contract text not null, a text not null, b text not null, amt numeric not null, how text not null);
create index if not exists settle_link_c on app_private.settle_link (contract);
create index if not exists settle_link_a on app_private.settle_link (a);
create index if not exists settle_link_b on app_private.settle_link (b);
create table if not exists app_private.settle_doc (doc text not null, contract text not null, at timestamptz not null, amt numeric not null, open numeric not null, primary key (doc, contract));
create index if not exists settle_doc_c on app_private.settle_doc (contract, at);
create table if not exists app_private.settle_opening (contract text primary key, amt numeric not null, act text not null, act_no text, act_from date);
create index if not exists onec_raw_at on public.onec_raw (at, meta, id) where kind = 'doc';

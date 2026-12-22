#!/bin/sh
# Копия: рабочая структура (adbase) + миграция прав + тестовые данные.
# 40_patches.sql собирается из текста функций после шагов 05–30 (patches.py), поэтому сначала они.
set -e
cd /home/claude/acc
./reset.sh mig/05_onec_doc_fields_from_other_thread.sql mig/10_core.sql mig/20_rewrite.sql mig/30_helpers.sql
python3 patches.py | tail -3
run() { out=$(su postgres -c "psql -q -v ON_ERROR_STOP=1 -d adcopy -f $1" 2>&1) || { echo "[$(basename $1)] ОШИБКА"; echo "$out" | tail -5; exit 1; }; }
for f in mig/40_patches.sql mig/45_storage_stub_copy_only.sql mig/50_views_policies.sql mig/60_access_rpc.sql mig/65_out_mask.sql; do run $f; done
# 70_mask_out.sql собирается из текста функций после 40–65 (mask_gen.py), иначе он вернул бы старые тексты
python3 mask_gen.py | tail -1
run mig/70_mask_out.sql
su postgres -c "psql -q -d postgres -c 'drop database if exists adnew with (force)' -c 'create database adnew template adcopy'"
./seed_only.sh

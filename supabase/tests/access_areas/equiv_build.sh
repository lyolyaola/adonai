#!/bin/sh
# Базы для сравнения «было/станет»: adeq_old — как рабочая сейчас, adeq_new — после миграций и переноса прав.
set -e
cd /home/claude/acc
p() { su postgres -c "psql -q -v ON_ERROR_STOP=1 -d $1 -f $2" > /dev/null; }
su postgres -c "psql -q -d postgres -c 'drop database if exists adeq_old with (force)' -c 'create database adeq_old template adbase' -c 'drop database if exists adeq_new with (force)' -c 'create database adeq_new template adnew'"
p adeq_old tests/seed.sql; p adeq_old tests/real_users.sql
p adeq_new tests/seed.sql; p adeq_new tests/real_users.sql
[ -f tests/onec_doc_access_latest.sql ] && p adeq_new tests/onec_doc_access_latest.sql
p adeq_new fill_users.sql; p adeq_new tests/equiv_prepare.sql
echo готово

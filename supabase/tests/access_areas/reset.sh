#!/bin/sh
su postgres -c "psql -q -d postgres -c 'drop database if exists adcopy with (force)' -c 'create database adcopy template adbase'"
for f in "$@"; do su postgres -c "psql -q -v ON_ERROR_STOP=1 -d adcopy -f $f" 2>&1 | sed "s|^|[$(basename $f)] |" | tail -5; done

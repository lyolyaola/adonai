#!/bin/sh
su postgres -c "psql -q -d postgres -c 'drop database if exists adcopy with (force)' -c 'create database adcopy template adnew'"
su postgres -c "psql -q -v ON_ERROR_STOP=1 -d adcopy -f tests/seed.sql" 2>&1 | tail -5

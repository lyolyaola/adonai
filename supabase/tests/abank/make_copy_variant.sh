#!/bin/sh
# Вариант функции abank ТОЛЬКО для тестовой копии: меняются ровно две строки — адрес банка (на мок копии) и OWNER_ID (тестовый владелец копии).
# usage: make_copy_variant.sh <project_ref копии> <uuid тестового владельца> > index.copy.ts
set -e
src="$(dirname "$0")/../../functions/abank/index.ts"
sed -e "s|^const BANK = \"https://open-api.a-bank.com.ua\";|const BANK = \"https://$1.supabase.co/functions/v1/abank-mock\"; // ТЕСТОВАЯ КОПИЯ|" \
    -e "s|^const OWNER_ID = \"202798ff-cf9a-4ca4-892a-9980a44dc9dd\";|const OWNER_ID = \"$2\"; // ТЕСТОВАЯ КОПИЯ|" "$src"

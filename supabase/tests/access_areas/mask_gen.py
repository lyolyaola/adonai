"""Маска во всех ответах сервера: каждая функция сайта, отдающая json/jsonb, оборачивается.
Оригинал переносится в app_private.<имя>__raw без изменений, а public.<имя> отдаёт его ответ через app_private.out_mask.
Поля счетов/карт -> подпись и последние 4 цифры (без права «полный номер счёта»);
поля свободного текста -> null (без права «комментарии и назначения»), иначе маска номеров в тексте."""
import subprocess

SKIP = {  # свои проверки и маски, служебные, переписка людей
 'access_catalog', 'access_get', 'access_set', 'app_my_access', 'app_home_charts_save', 'app_home_save', 'app_home_usage',
 'chat_list', 'chat_people', 'chat_send', 'chat_thread', 'feedback_add', 'feedback_list', 'feedback_msg_add', 'feedback_thread',
 'security_device_state', 'security_device_trust', 'security_devices_list', 'security_overview', 'abank_scope_set',
 'task_list', 'task_save', 'task_set_status', 'receipt_doc',  # receipt_doc — функция треда «Документы», маску делает он
 'milk_camera',
}

def q(sql):
    return subprocess.run(['su', 'postgres', '-c', f'psql -d adcopy -At -F "\x1f" -R "\x1e" -c "{sql}"'], capture_output=True, text=True, check=True).stdout

rows = q("""select p.proname, pg_get_functiondef(p.oid), pg_get_function_arguments(p.oid), pg_get_function_identity_arguments(p.oid),
  pg_get_function_result(p.oid), p.provolatile, p.prosecdef, (select coalesce(string_agg(quote_ident(n), ', '), '') from unnest(p.proargnames) n)
  from pg_proc p where p.pronamespace='public'::regnamespace and p.prokind='f' and has_function_privilege('authenticated', p.oid, 'execute')
  and pg_get_function_result(p.oid) in ('json','jsonb') order by 1""")
out = ["-- Маска в ответах сервера (сгенерировано mask_gen.py). Оригиналы — app_private.<имя>__raw, без изменений.",
       "set check_function_bodies = off;"]
done = []
for rec in rows.split('\x1e'):
    if not rec.strip(): continue
    name, d, args, ident, res, vol, sd, names = rec.split('\x1f')
    name = name.strip()
    if name in SKIP: continue
    head = f"CREATE OR REPLACE FUNCTION public.{name}("
    assert head in d, name
    raw = d.replace(head, f"CREATE OR REPLACE FUNCTION app_private.{name}__raw(", 1)
    vol_kw = {'s': 'stable', 'v': 'volatile', 'i': 'immutable'}[vol]
    call = f"app_private.{name}__raw({names})"
    out.append(raw.rstrip() + ';')
    # app_private не открыта через REST; право нужно, когда обёртка выполняется от имени пользователя (как оригинал)
    out.append(f"revoke all on function app_private.{name}__raw({ident}) from public, anon; grant execute on function app_private.{name}__raw({ident}) to authenticated;")
    sec = 'SECURITY DEFINER' if sd == 't' else 'SECURITY INVOKER'
    out.append(f"CREATE OR REPLACE FUNCTION public.{name}({args}) RETURNS {res} LANGUAGE sql {vol_kw} {sec} SET search_path TO ''\n"
               f"AS $function$ select app_private.out_mask({call}::jsonb)::{res} $function$;")
    done.append(name)
open('/home/claude/acc/mig/70_mask_out.sql', 'w').write('\n'.join(out) + '\n')
print(len(done), 'функций обёрнуто:', ' '.join(done))

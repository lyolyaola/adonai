-- Уже стоит в рабочей базе (поставил Дот 27.12.2026, 16:17): повторно не запускать, файл нужен для копий и стенда.
-- Temporary owner-only protection explicitly approved 27.12.2026. No grants or data changes.
DO $guard$
DECLARE r record; v_oid regprocedure; v_def text;
BEGIN
 FOR r IN SELECT * FROM (VALUES ('sales_motivation_board', 'b47fd6c87f0ae7461322daf838f2cc13'),('sales_motivation_my', 'd4356813285193376bacdeb709d12cd5'),('sales_motivation_rule_save', '120a2fc8a59240ff595739a7cebab9bf')) AS t(name,expected_hash) LOOP
   v_oid := to_regprocedure('public.' || r.name || '(jsonb)');
   IF v_oid IS NULL THEN RAISE EXCEPTION 'Missing function %', r.name; END IF;
   v_def := pg_get_functiondef(v_oid);
   IF md5(v_def) <> r.expected_hash THEN RAISE EXCEPTION 'Function changed: %', r.name; END IF;
   INSERT INTO app_private.fn_snapshot(tag,fn,def) VALUES ('dot_sales_motivation_owner_guard_20261227',v_oid,v_def) ON CONFLICT (tag,fn) DO NOTHING;
   IF (length(v_def)-length(replace(v_def,E'\nbegin\n','')))/length(E'\nbegin\n') <> 1 THEN RAISE EXCEPTION 'Unexpected body: %',r.name; END IF;
   EXECUTE replace(v_def, E'\nbegin\n', E'\nbegin\n  if not app_private.is_owner() then\n    raise exception using errcode = ''42501'', message = ''not_allowed'';\n  end if;\n');
 END LOOP;
END $guard$;

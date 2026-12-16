-- Адонай — Журнал актов сверок взаиморасчётов и банковских выписок (в формате 1С).
-- Полностью изолированная новая таблица + приватное хранилище сканов подписанных актов.
-- Существующие таблицы бухгалтерского учёта не затрагиваются.

CREATE SEQUENCE IF NOT EXISTS public.reconciliation_acts_seq START 1;

CREATE TABLE IF NOT EXISTS public.reconciliation_acts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_number text NOT NULL DEFAULT '',
  doc_date date NOT NULL DEFAULT current_date,
  mode text NOT NULL DEFAULT 'bank' CHECK (mode IN ('bank', 'counterparty')),
  company_code text NOT NULL DEFAULT '',
  company_name text NOT NULL DEFAULT '',
  account text NOT NULL DEFAULT '',
  account_label text NOT NULL DEFAULT '',
  counterparty_id bigint,
  counterparty_name text NOT NULL DEFAULT '',
  contract_name text NOT NULL DEFAULT 'Основной договор',
  currency text NOT NULL DEFAULT 'UAH',
  period_from date NOT NULL,
  period_to date NOT NULL,
  opening_our_kop bigint NOT NULL DEFAULT 0,
  opening_ext_kop bigint NOT NULL DEFAULT 0,
  our_rows jsonb NOT NULL DEFAULT '[]'::jsonb,
  ext_rows jsonb NOT NULL DEFAULT '[]'::jsonb,
  our_debit_kop bigint NOT NULL DEFAULT 0,
  our_credit_kop bigint NOT NULL DEFAULT 0,
  ext_debit_kop bigint NOT NULL DEFAULT 0,
  ext_credit_kop bigint NOT NULL DEFAULT 0,
  closing_our_kop bigint NOT NULL DEFAULT 0,
  closing_ext_kop bigint NOT NULL DEFAULT 0,
  diff_kop bigint NOT NULL DEFAULT 0,
  matched_count integer NOT NULL DEFAULT 0,
  mismatch_count integer NOT NULL DEFAULT 0,
  agreed boolean NOT NULL DEFAULT false,
  agreed_at timestamptz,
  agreed_by uuid,
  agreed_by_name text NOT NULL DEFAULT '',
  file_name text NOT NULL DEFAULT '',
  signed_file_path text NOT NULL DEFAULT '',
  signed_file_name text NOT NULL DEFAULT '',
  comment text NOT NULL DEFAULT '',
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS reconciliation_acts_doc_date_idx
  ON public.reconciliation_acts (doc_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS reconciliation_acts_company_idx
  ON public.reconciliation_acts (company_code, period_from DESC);

CREATE OR REPLACE FUNCTION app_private.reconciliation_acts_stamp()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_who text;
  v_seq bigint;
BEGIN
  v_who := COALESCE(app_private.my_name(), '');
  IF TG_OP = 'INSERT' THEN
    IF NEW.created_by IS NULL THEN
      NEW.created_by := auth.uid();
    END IF;
    NEW.created_by_name := v_who;
    IF btrim(COALESCE(NEW.doc_number, '')) = '' THEN
      v_seq := nextval('public.reconciliation_acts_seq');
      NEW.doc_number := 'АС-' || to_char(COALESCE(NEW.doc_date, current_date), 'YYYY') || '-' || lpad(v_seq::text, 4, '0');
    END IF;
    NEW.created_at := now();
  ELSE
    NEW.created_by := OLD.created_by;
    NEW.created_by_name := OLD.created_by_name;
    NEW.created_at := OLD.created_at;
    IF btrim(COALESCE(NEW.doc_number, '')) = '' THEN
      NEW.doc_number := OLD.doc_number;
    END IF;
  END IF;

  NEW.updated_at := now();

  IF NEW.agreed THEN
    IF TG_OP = 'INSERT' OR NOT COALESCE(OLD.agreed, false) THEN
      NEW.agreed_at := now();
      NEW.agreed_by := auth.uid();
      NEW.agreed_by_name := v_who;
    ELSE
      NEW.agreed_at := OLD.agreed_at;
      NEW.agreed_by := OLD.agreed_by;
      NEW.agreed_by_name := OLD.agreed_by_name;
    END IF;
  ELSE
    NEW.agreed_at := NULL;
    NEW.agreed_by := NULL;
    NEW.agreed_by_name := '';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS reconciliation_acts_stamp_trg ON public.reconciliation_acts;
CREATE TRIGGER reconciliation_acts_stamp_trg
  BEFORE INSERT OR UPDATE ON public.reconciliation_acts
  FOR EACH ROW EXECUTE FUNCTION app_private.reconciliation_acts_stamp();

DROP TRIGGER IF EXISTS reconciliation_acts_director_ro_trg ON public.reconciliation_acts;
CREATE TRIGGER reconciliation_acts_director_ro_trg
  BEFORE INSERT OR UPDATE OR DELETE ON public.reconciliation_acts
  FOR EACH ROW EXECUTE FUNCTION app_private.director_ro();

ALTER TABLE public.reconciliation_acts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reconciliation_acts FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.reconciliation_acts FROM anon, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.reconciliation_acts TO authenticated;
REVOKE ALL ON SEQUENCE public.reconciliation_acts_seq FROM anon, public;

DROP POLICY IF EXISTS reconciliation_acts_read ON public.reconciliation_acts;
CREATE POLICY reconciliation_acts_read ON public.reconciliation_acts
  FOR SELECT TO authenticated
  USING ((SELECT app_private.has_section('bank'::text)));

DROP POLICY IF EXISTS reconciliation_acts_insert ON public.reconciliation_acts;
CREATE POLICY reconciliation_acts_insert ON public.reconciliation_acts
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT app_private.has_section('bank'::text) AND NOT app_private.is_director()));

DROP POLICY IF EXISTS reconciliation_acts_update ON public.reconciliation_acts;
CREATE POLICY reconciliation_acts_update ON public.reconciliation_acts
  FOR UPDATE TO authenticated
  USING ((SELECT app_private.has_section('bank'::text) AND NOT app_private.is_director()))
  WITH CHECK ((SELECT app_private.has_section('bank'::text) AND NOT app_private.is_director()));

DROP POLICY IF EXISTS reconciliation_acts_delete ON public.reconciliation_acts;
CREATE POLICY reconciliation_acts_delete ON public.reconciliation_acts
  FOR DELETE TO authenticated
  USING ((SELECT app_private.has_section('bank'::text) AND NOT app_private.is_director()) AND agreed = false);

-- Приватное хранилище для сканов/PDF подписанных актов сверок
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'reconcile-files',
  'reconcile-files',
  false,
  10485760,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "reconcile files read" ON storage.objects;
CREATE POLICY "reconcile files read" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'reconcile-files' AND (SELECT app_private.has_section('bank'::text)));

DROP POLICY IF EXISTS "reconcile files add" ON storage.objects;
CREATE POLICY "reconcile files add" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'reconcile-files' AND (SELECT app_private.has_section('bank'::text) AND NOT app_private.is_director()));

DROP POLICY IF EXISTS "reconcile files remove" ON storage.objects;
CREATE POLICY "reconcile files remove" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'reconcile-files' AND (SELECT app_private.has_section('bank'::text) AND NOT app_private.is_director()));

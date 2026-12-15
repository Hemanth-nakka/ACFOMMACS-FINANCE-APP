/*
# Lock down the database: role-aware RLS, invite-only roles, transactional workflow RPCs

1. Purpose
   The first migration let the public anon key read, insert and update every
   invoice, bank line and audit entry, and let anyone sign up with any role.
   This migration makes the database the source of truth for who can do what.

2. Roles
   - New `Pending` role: every new signup lands here and can see nothing but
     its own profile until the President assigns a committee role.
   - The signup trigger ignores any role sent in user metadata.
   - `set_member_role` fails closed when the caller has no profile, refuses to
     remove the last President, and writes an audit entry.
   - Clients can no longer INSERT into `profiles` (the trigger does it).
   - Existing auth users without a profile are backfilled as `Pending`.

3. Table access
   - `anon` loses every privilege on `invoices`, `bank_transactions`,
     `audit_log`.
   - `authenticated` keeps SELECT only, and only when the caller holds a
     committee role. All writes go through the SECURITY DEFINER functions
     below, so INSERT / UPDATE / DELETE grants are removed.
   - `audit_log` becomes append-only and is written only by those functions.

4. Workflow functions (each one transaction, each writes its audit row)
   - `create_invoice`        Estate Manager            -> 'Pending L1'
   - `approve_invoice_l1`    Secretary, Pending L1     -> 'Pending L2'
   - `approve_invoice_l2`    President, Pending L2     -> 'Ready for Payment'
   - `reject_invoice`        Secretary (L1) / President (L2), remark required
   - `record_payment`        Treasurer, Ready for Payment or Paid - Pending Recon
   - `import_bank_transactions` Treasurer, de-duplicated on UTR by the DB
   - `reconcile_invoice`     Treasurer, Paid - Pending Recon, exact amount match
   Every function checks the caller's role from `profiles` (not from the
   client), checks the invoice's current status under a row lock, and records
   the actor's user id. Segregation of duties: the uploader cannot approve,
   and the L1 approver cannot also give L2.

5. Integrity constraints
   - CHECK on status, payment mode, non-negative amounts, net = total - TDS.
     Added NOT VALID so existing rows are not re-checked; new and updated
     rows are.
   - Unique invoice per (vendor, invoice number), case- and space-insensitive.
   - Unique bank UTR; a bank line can close at most one invoice.
   These unique indexes fail the migration if duplicates already exist
   (run it in a transaction, as the Supabase CLI does, so it rolls back). Pre-check queries are in the PR description.

6. Not in this migration
   - Seed/demo rows from the first migration are left in place; removing them
     from production is a separate, reviewed step.
   - Documents stay in the base64 columns; moving them to Storage is separate.
*/

-- ---------------------------------------------------------------------------
-- Profiles: Pending role, role constraint, fail-closed helpers
-- ---------------------------------------------------------------------------

ALTER TABLE public.profiles ALTER COLUMN role SET DEFAULT 'Pending';

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check
  CHECK (role IN ('Pending', 'Estate Manager', 'Secretary', 'President', 'Treasurer'));

-- Backfill profiles for users created before the profiles migration.
INSERT INTO public.profiles (id, email, full_name, role)
SELECT u.id, coalesce(u.email, ''), coalesce(u.raw_user_meta_data ->> 'name', ''), 'Pending'
FROM auth.users u
LEFT JOIN public.profiles p ON p.id = u.id
WHERE p.id IS NULL;

-- New signups always start as Pending, whatever metadata they send.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    coalesce(NEW.email, ''),
    left(coalesce(NEW.raw_user_meta_data ->> 'name', ''), 120),
    'Pending'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

-- Clients may no longer create profile rows (they could pick their own role).
REVOKE INSERT ON public.profiles FROM authenticated, anon;
DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;

-- Caller's role; NULL when not signed in or no profile.
CREATE OR REPLACE FUNCTION public.current_app_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid()
$$;

CREATE OR REPLACE FUNCTION public.is_committee_member()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(public.current_app_role() IN ('Estate Manager', 'Secretary', 'President', 'Treasurer'), false)
$$;

REVOKE EXECUTE ON FUNCTION public.current_app_role() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.is_committee_member() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_app_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_committee_member() TO authenticated;

-- Pending users see only themselves; committee members see the member list.
DROP POLICY IF EXISTS "profiles_select" ON public.profiles;
CREATE POLICY "profiles_select" ON public.profiles
FOR SELECT TO authenticated
USING (id = auth.uid() OR public.is_committee_member());

-- ---------------------------------------------------------------------------
-- Audit log: actor id, append-only, written by functions only
-- ---------------------------------------------------------------------------

ALTER TABLE public.audit_log ADD COLUMN IF NOT EXISTS actor_id uuid REFERENCES auth.users(id);

-- Internal helper; not callable by clients.
CREATE OR REPLACE FUNCTION public._write_audit(p_invoice_id uuid, p_action text, p_detail text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text;
  v_role text;
BEGIN
  SELECT coalesce(nullif(full_name, ''), email), role INTO v_name, v_role
  FROM public.profiles WHERE id = auth.uid();
  INSERT INTO public.audit_log (invoice_id, action, actor, role, detail, actor_id)
  VALUES (p_invoice_id, p_action, coalesce(v_name, 'unknown'), v_role, p_detail, auth.uid());
END;
$$;
REVOKE EXECUTE ON FUNCTION public._write_audit(uuid, text, text) FROM PUBLIC, anon, authenticated;

-- Role guard used by every workflow function.
CREATE OR REPLACE FUNCTION public._require_role(p_roles text[])
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text := public.current_app_role();
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not signed in' USING ERRCODE = '42501';
  END IF;
  IF v_role IS NULL OR NOT (v_role = ANY (p_roles)) THEN
    RAISE EXCEPTION 'This action requires the % role', array_to_string(p_roles, ' or ')
      USING ERRCODE = '42501';
  END IF;
  RETURN v_role;
END;
$$;
REVOKE EXECUTE ON FUNCTION public._require_role(text[]) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Fixed role management
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_member_role(target_id uuid, new_role text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old text;
  v_target text;
BEGIN
  PERFORM public._require_role(ARRAY['President']);
  IF new_role NOT IN ('Pending', 'Estate Manager', 'Secretary', 'President', 'Treasurer') THEN
    RAISE EXCEPTION 'Invalid role';
  END IF;

  -- Serialise role changes so two Presidents cannot demote each other at once.
  LOCK TABLE public.profiles IN SHARE ROW EXCLUSIVE MODE;

  SELECT role, coalesce(nullif(full_name, ''), email) INTO v_old, v_target
  FROM public.profiles WHERE id = target_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Member not found';
  END IF;
  IF v_old = new_role THEN
    RETURN;
  END IF;
  IF v_old = 'President' AND new_role <> 'President'
     AND (SELECT count(*) FROM public.profiles WHERE role = 'President') <= 1 THEN
    RAISE EXCEPTION 'Cannot remove the last President. Promote another member first.';
  END IF;

  UPDATE public.profiles SET role = new_role WHERE id = target_id;
  PERFORM public._write_audit(NULL, 'Role Changed', format('%s: %s -> %s', v_target, v_old, new_role));
END;
$$;

REVOKE EXECUTE ON FUNCTION public.set_member_role(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_member_role(uuid, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Invoices & bank lines: actor ids and integrity constraints
-- ---------------------------------------------------------------------------

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS uploaded_by_id uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS l1_approver_id uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS l2_approver_id uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS rejected_by_id uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS paid_by_id uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS closed_by_id uuid REFERENCES auth.users(id);

ALTER TABLE public.invoices DROP CONSTRAINT IF EXISTS invoices_status_check;
ALTER TABLE public.invoices ADD CONSTRAINT invoices_status_check
  CHECK (status IN ('Pending L1', 'Pending L2', 'Ready for Payment', 'Paid - Pending Recon', 'Closed', 'Rejected')) NOT VALID;

ALTER TABLE public.invoices DROP CONSTRAINT IF EXISTS invoices_amounts_check;
ALTER TABLE public.invoices ADD CONSTRAINT invoices_amounts_check
  CHECK (
    base_amount >= 0 AND gst_amount >= 0 AND total_amount > 0
    AND tds_amount >= 0 AND tds_amount <= total_amount
    AND net_payable = total_amount - tds_amount
    AND (paid_amount IS NULL OR paid_amount > 0)
  ) NOT VALID;

ALTER TABLE public.invoices DROP CONSTRAINT IF EXISTS invoices_payment_mode_check;
ALTER TABLE public.invoices ADD CONSTRAINT invoices_payment_mode_check
  CHECK (payment_mode IS NULL OR payment_mode IN ('NEFT/RTGS', 'IMPS', 'UPI', 'Cheque')) NOT VALID;

CREATE UNIQUE INDEX IF NOT EXISTS invoices_vendor_invoice_unique
  ON public.invoices (lower(btrim(vendor_name)), lower(btrim(invoice_number)));

ALTER TABLE public.bank_transactions DROP CONSTRAINT IF EXISTS bank_transactions_amount_check;
ALTER TABLE public.bank_transactions ADD CONSTRAINT bank_transactions_amount_check
  CHECK (debit_amount > 0) NOT VALID;

CREATE UNIQUE INDEX IF NOT EXISTS bank_transactions_utr_unique
  ON public.bank_transactions (utr_ref);
CREATE UNIQUE INDEX IF NOT EXISTS bank_transactions_invoice_unique
  ON public.bank_transactions (invoice_id) WHERE invoice_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Grants and RLS: read-only for committee members, nothing for anon
-- ---------------------------------------------------------------------------

REVOKE ALL ON public.invoices FROM anon, authenticated;
REVOKE ALL ON public.bank_transactions FROM anon, authenticated;
REVOKE ALL ON public.audit_log FROM anon, authenticated;

GRANT SELECT ON public.invoices TO authenticated;
GRANT SELECT ON public.bank_transactions TO authenticated;
GRANT SELECT ON public.audit_log TO authenticated;

DROP POLICY IF EXISTS "invoices_select" ON public.invoices;
DROP POLICY IF EXISTS "invoices_insert" ON public.invoices;
DROP POLICY IF EXISTS "invoices_update" ON public.invoices;
CREATE POLICY "invoices_select" ON public.invoices FOR SELECT
TO authenticated USING (public.is_committee_member());

DROP POLICY IF EXISTS "bank_txns_select" ON public.bank_transactions;
DROP POLICY IF EXISTS "bank_txns_insert" ON public.bank_transactions;
DROP POLICY IF EXISTS "bank_txns_update" ON public.bank_transactions;
CREATE POLICY "bank_txns_select" ON public.bank_transactions FOR SELECT
TO authenticated USING (public.is_committee_member());

DROP POLICY IF EXISTS "audit_select" ON public.audit_log;
DROP POLICY IF EXISTS "audit_insert" ON public.audit_log;
CREATE POLICY "audit_select" ON public.audit_log FOR SELECT
TO authenticated USING (public.is_committee_member());

-- ---------------------------------------------------------------------------
-- Workflow functions
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_invoice(
  p_vendor_name text,
  p_vendor_gstin text,
  p_invoice_number text,
  p_invoice_date date,
  p_due_date date,
  p_category text,
  p_base_amount numeric,
  p_gst_amount numeric,
  p_total_amount numeric,
  p_tds_amount numeric,
  p_file_name text,
  p_file_type text,
  p_file_data text,
  p_extraction jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
  v_name text;
  v_existing text;
BEGIN
  PERFORM public._require_role(ARRAY['Estate Manager']);

  IF coalesce(btrim(p_vendor_name), '') = '' OR coalesce(btrim(p_invoice_number), '') = ''
     OR p_invoice_date IS NULL OR coalesce(p_category, '') = '' THEN
    RAISE EXCEPTION 'Vendor name, invoice number, invoice date and category are required.';
  END IF;
  IF p_category NOT IN ('Housekeeping', 'Security Services', 'Water Tanker', 'DG Diesel',
      'Electricity & BESCOM/TSSPDCL', 'Repairs & Maintenance', 'Lift & STP AMC',
      'Festival & Events', 'Admin & Other') THEN
    RAISE EXCEPTION 'Unknown expense category: %', p_category;
  END IF;
  IF nullif(btrim(p_vendor_gstin), '') IS NOT NULL
     AND upper(btrim(p_vendor_gstin)) !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$' THEN
    RAISE EXCEPTION 'Vendor GSTIN must be a valid 15-character GSTIN.';
  END IF;
  IF p_file_type IS NOT NULL AND p_file_type NOT IN ('application/pdf', 'image/jpeg', 'image/png') THEN
    RAISE EXCEPTION 'Unsupported document type: %', p_file_type;
  END IF;
  -- ~10 MB of binary is ~13.4 MB of base64.
  IF p_file_data IS NOT NULL AND length(p_file_data) > 14000000 THEN
    RAISE EXCEPTION 'Document is too large (max 10 MB).';
  END IF;

  SELECT status INTO v_existing FROM public.invoices
  WHERE lower(btrim(vendor_name)) = lower(btrim(p_vendor_name))
    AND lower(btrim(invoice_number)) = lower(btrim(p_invoice_number));
  IF FOUND THEN
    RAISE EXCEPTION 'Duplicate blocked: invoice "%" from % already exists (%).',
      btrim(p_invoice_number), btrim(p_vendor_name), v_existing;
  END IF;

  SELECT coalesce(nullif(full_name, ''), email) INTO v_name FROM public.profiles WHERE id = auth.uid();

  INSERT INTO public.invoices (
    vendor_name, vendor_gstin, invoice_number, invoice_date, due_date, category,
    base_amount, gst_amount, total_amount, tds_amount, net_payable, status,
    file_name, file_type, file_data, extraction, uploaded_by, uploaded_by_id
  ) VALUES (
    btrim(p_vendor_name), nullif(upper(btrim(p_vendor_gstin)), ''), btrim(p_invoice_number),
    p_invoice_date, p_due_date, p_category,
    round(coalesce(p_base_amount, 0), 2), round(coalesce(p_gst_amount, 0), 2),
    round(p_total_amount, 2), round(coalesce(p_tds_amount, 0), 2),
    round(p_total_amount, 2) - round(coalesce(p_tds_amount, 0), 2), 'Pending L1',
    p_file_name, p_file_type, p_file_data, p_extraction, v_name, auth.uid()
  )
  RETURNING id INTO v_id;

  PERFORM public._write_audit(v_id, 'Uploaded',
    format('Invoice %s from %s', btrim(p_invoice_number), btrim(p_vendor_name)));
  RETURN v_id;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'Duplicate blocked: invoice "%" from % already exists.',
      btrim(p_invoice_number), btrim(p_vendor_name);
  WHEN check_violation THEN
    RAISE EXCEPTION 'Amounts are invalid: total must be above zero and TDS cannot exceed the total.';
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_invoice_l1(p_invoice_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv public.invoices%ROWTYPE;
BEGIN
  PERFORM public._require_role(ARRAY['Secretary']);
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found'; END IF;
  IF v_inv.status <> 'Pending L1' THEN
    RAISE EXCEPTION 'Invoice is % and cannot be approved at L1.', v_inv.status;
  END IF;
  IF v_inv.uploaded_by_id = auth.uid() THEN
    RAISE EXCEPTION 'You uploaded this invoice, so you cannot approve it.';
  END IF;

  UPDATE public.invoices
  SET status = 'Pending L2',
      l1_approver = (SELECT coalesce(nullif(full_name, ''), email) FROM public.profiles WHERE id = auth.uid()),
      l1_approver_id = auth.uid(),
      l1_at = now()
  WHERE id = p_invoice_id;

  PERFORM public._write_audit(p_invoice_id, 'Approved L1', 'Advanced to Pending L2');
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_invoice_l2(p_invoice_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv public.invoices%ROWTYPE;
BEGIN
  PERFORM public._require_role(ARRAY['President']);
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found'; END IF;
  IF v_inv.status <> 'Pending L2' THEN
    RAISE EXCEPTION 'Invoice is % and cannot be approved at L2.', v_inv.status;
  END IF;
  IF v_inv.uploaded_by_id = auth.uid() OR v_inv.l1_approver_id = auth.uid() THEN
    RAISE EXCEPTION 'You already uploaded or approved this invoice; L2 needs a different person.';
  END IF;

  UPDATE public.invoices
  SET status = 'Ready for Payment',
      l2_approver = (SELECT coalesce(nullif(full_name, ''), email) FROM public.profiles WHERE id = auth.uid()),
      l2_approver_id = auth.uid(),
      l2_at = now()
  WHERE id = p_invoice_id;

  PERFORM public._write_audit(p_invoice_id, 'Approved L2', 'Final sign-off - Ready for Payment');
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_invoice(p_invoice_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv public.invoices%ROWTYPE;
  v_role text;
BEGIN
  v_role := public._require_role(ARRAY['Secretary', 'President']);
  IF coalesce(btrim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'A rejection remark is mandatory.';
  END IF;
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found'; END IF;
  IF NOT ((v_inv.status = 'Pending L1' AND v_role = 'Secretary')
          OR (v_inv.status = 'Pending L2' AND v_role = 'President')) THEN
    RAISE EXCEPTION 'A % cannot reject an invoice that is %.', v_role, v_inv.status;
  END IF;

  UPDATE public.invoices
  SET status = 'Rejected',
      rejected_by = (SELECT coalesce(nullif(full_name, ''), email) FROM public.profiles WHERE id = auth.uid()),
      rejected_by_id = auth.uid(),
      rejected_at = now(),
      rejection_reason = left(btrim(p_reason), 2000)
  WHERE id = p_invoice_id;

  PERFORM public._write_audit(p_invoice_id, 'Rejected', left(btrim(p_reason), 2000));
END;
$$;

CREATE OR REPLACE FUNCTION public.record_payment(
  p_invoice_id uuid,
  p_payment_mode text,
  p_payment_utr text,
  p_payment_date date,
  p_paid_amount numeric,
  p_proof_name text,
  p_proof_type text,
  p_proof_data text,
  p_notes text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv public.invoices%ROWTYPE;
BEGIN
  PERFORM public._require_role(ARRAY['Treasurer']);
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found'; END IF;
  IF v_inv.status NOT IN ('Ready for Payment', 'Paid - Pending Recon') THEN
    RAISE EXCEPTION 'Invoice is % and cannot be paid.', v_inv.status;
  END IF;
  IF p_payment_mode NOT IN ('NEFT/RTGS', 'IMPS', 'UPI', 'Cheque') THEN
    RAISE EXCEPTION 'Unknown payment mode: %', p_payment_mode;
  END IF;
  IF coalesce(btrim(p_payment_utr), '') = '' THEN
    RAISE EXCEPTION 'UTR / transaction / cheque reference number is required.';
  END IF;
  IF p_payment_date IS NULL THEN
    RAISE EXCEPTION 'Payment date is required.';
  END IF;
  IF p_paid_amount IS NULL OR p_paid_amount <= 0 THEN
    RAISE EXCEPTION 'Paid amount must be greater than zero.';
  END IF;
  IF p_proof_type IS NOT NULL AND p_proof_type NOT IN ('application/pdf', 'image/jpeg', 'image/png') THEN
    RAISE EXCEPTION 'Unsupported proof type: %', p_proof_type;
  END IF;
  IF p_proof_data IS NOT NULL AND length(p_proof_data) > 14000000 THEN
    RAISE EXCEPTION 'Payment proof is too large (max 10 MB).';
  END IF;

  UPDATE public.invoices
  SET status = 'Paid - Pending Recon',
      payment_mode = p_payment_mode,
      payment_utr = btrim(p_payment_utr),
      payment_date = p_payment_date,
      paid_amount = round(p_paid_amount, 2),
      payment_proof_name = p_proof_name,
      payment_proof_type = p_proof_type,
      payment_proof_data = p_proof_data,
      payment_notes = nullif(btrim(p_notes), ''),
      paid_at = now(),
      paid_by_id = auth.uid()
  WHERE id = p_invoice_id;

  PERFORM public._write_audit(
    p_invoice_id,
    CASE WHEN v_inv.status = 'Paid - Pending Recon' THEN 'Payment Updated' ELSE 'Payment Recorded' END,
    format('%s UTR %s - Rs %s', p_payment_mode, btrim(p_payment_utr), to_char(round(p_paid_amount, 2), 'FM99,99,99,99,990.00'))
  );
END;
$$;

-- p_rows: [{"txn_date":"YYYY-MM-DD","narration":"...","utr_ref":"...","debit_amount":123.45}, ...]
CREATE OR REPLACE FUNCTION public.import_bank_transactions(p_rows jsonb)
RETURNS TABLE (imported integer, duplicates integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total integer;
  v_inserted integer;
BEGIN
  PERFORM public._require_role(ARRAY['Treasurer']);
  IF jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'Expected an array of bank rows.';
  END IF;
  v_total := jsonb_array_length(p_rows);
  IF v_total > 5000 THEN
    RAISE EXCEPTION 'Too many rows in one import (max 5000).';
  END IF;

  WITH src AS (
    SELECT (r ->> 'txn_date')::date AS txn_date,
           left(btrim(r ->> 'narration'), 500) AS narration,
           btrim(r ->> 'utr_ref') AS utr_ref,
           round((r ->> 'debit_amount')::numeric, 2) AS debit_amount
    FROM jsonb_array_elements(p_rows) AS r
  ), ins AS (
    INSERT INTO public.bank_transactions (txn_date, narration, utr_ref, debit_amount)
    SELECT txn_date, coalesce(narration, ''), utr_ref, debit_amount FROM src
    WHERE coalesce(utr_ref, '') <> ''
    ON CONFLICT (utr_ref) DO NOTHING
    RETURNING 1
  )
  SELECT count(*) INTO v_inserted FROM ins;

  PERFORM public._write_audit(NULL, 'Bank Statement Imported',
    format('%s new row(s), %s skipped', v_inserted, v_total - v_inserted));

  imported := v_inserted;
  duplicates := v_total - v_inserted;
  RETURN NEXT;
EXCEPTION
  WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation THEN
    RAISE EXCEPTION 'A row has an invalid date (use YYYY-MM-DD) or amount.';
  WHEN check_violation THEN
    RAISE EXCEPTION 'Every imported row needs a debit amount above zero.';
END;
$$;

CREATE OR REPLACE FUNCTION public.reconcile_invoice(p_invoice_id uuid, p_bank_txn_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv public.invoices%ROWTYPE;
  v_txn public.bank_transactions%ROWTYPE;
BEGIN
  PERFORM public._require_role(ARRAY['Treasurer']);
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found'; END IF;
  SELECT * INTO v_txn FROM public.bank_transactions WHERE id = p_bank_txn_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bank transaction not found'; END IF;

  IF v_inv.status <> 'Paid - Pending Recon' THEN
    RAISE EXCEPTION 'Only paid invoices can be reconciled (this one is %).', v_inv.status;
  END IF;
  IF v_txn.reconciled OR v_txn.invoice_id IS NOT NULL THEN
    RAISE EXCEPTION 'Bank debit % is already reconciled.', v_txn.utr_ref;
  END IF;
  IF v_txn.debit_amount <> coalesce(v_inv.paid_amount, v_inv.net_payable) THEN
    RAISE EXCEPTION 'Amount mismatch: bank debit % vs paid amount %.',
      v_txn.debit_amount, coalesce(v_inv.paid_amount, v_inv.net_payable);
  END IF;

  UPDATE public.invoices
  SET status = 'Closed',
      bank_utr = v_txn.utr_ref,
      bank_debit_date = v_txn.txn_date,
      bank_debit_amount = v_txn.debit_amount,
      closed_at = now(),
      closed_by_id = auth.uid()
  WHERE id = p_invoice_id;

  UPDATE public.bank_transactions
  SET reconciled = true, invoice_id = p_invoice_id
  WHERE id = p_bank_txn_id;

  PERFORM public._write_audit(p_invoice_id, 'Reconciled & Closed',
    format('Matched to bank debit %s', v_txn.utr_ref));
END;
$$;

DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.create_invoice(text, text, text, date, date, text, numeric, numeric, numeric, numeric, text, text, text, jsonb)',
    'public.approve_invoice_l1(uuid)',
    'public.approve_invoice_l2(uuid)',
    'public.reject_invoice(uuid, text)',
    'public.record_payment(uuid, text, text, date, numeric, text, text, text, text)',
    'public.import_bank_transactions(jsonb)',
    'public.reconcile_invoice(uuid, uuid)'
  ] LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', fn);
  END LOOP;
END;
$$;


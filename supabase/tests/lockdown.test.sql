-- Security and workflow tests for 20261215120000_lockdown_rls_and_workflow_rpcs.sql.
-- Run with scripts/test-db.sh. Every check raises on failure, so psql stops.

\set ON_ERROR_STOP 1

-- Helpers (session-local) ----------------------------------------------------

CREATE FUNCTION pg_temp.act_as(p_uid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), false);
  IF p_uid IS NULL THEN SET ROLE anon; ELSE SET ROLE authenticated; END IF;
END $$;

CREATE FUNCTION pg_temp.expect_error(p_sql text, p_like text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM ILIKE p_like THEN RETURN; END IF;
    RAISE EXCEPTION 'Expected error like "%" from [%], got: %', p_like, p_sql, SQLERRM;
  END;
  RAISE EXCEPTION 'Expected error like "%" but [%] succeeded', p_like, p_sql;
END $$;

CREATE FUNCTION pg_temp.expect(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %', p_what; END IF;
END $$;


-- Fixtures (as superuser) -----------------------------------------------------

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'em@example.test',   '{"name":"Estate Mgr","role":"Estate Manager"}'),
  ('a0000000-0000-4000-8000-000000000002', 'sec@example.test',  '{"name":"Secretary"}'),
  ('a0000000-0000-4000-8000-000000000003', 'pres@example.test', '{"name":"President"}'),
  ('a0000000-0000-4000-8000-000000000004', 'tre@example.test',  '{"name":"Treasurer"}'),
  ('a0000000-0000-4000-8000-000000000005', 'evil@example.test', '{"name":"Attacker","role":"President"}');

SELECT pg_temp.expect(
  (SELECT bool_and(role = 'Pending') FROM profiles),
  'signup trigger ignores metadata role; everyone starts Pending');

-- Bootstrap roles the way the runbook does (service role / SQL editor).
UPDATE profiles SET role = 'Estate Manager' WHERE email = 'em@example.test';
UPDATE profiles SET role = 'Secretary'      WHERE email = 'sec@example.test';
UPDATE profiles SET role = 'President'      WHERE email = 'pres@example.test';
UPDATE profiles SET role = 'Treasurer'      WHERE email = 'tre@example.test';

\set em   '''a0000000-0000-4000-8000-000000000001'''
\set sec  '''a0000000-0000-4000-8000-000000000002'''
\set pres '''a0000000-0000-4000-8000-000000000003'''
\set tre  '''a0000000-0000-4000-8000-000000000004'''
\set evil '''a0000000-0000-4000-8000-000000000005'''

-- Anonymous access ------------------------------------------------------------

SELECT pg_temp.act_as(NULL);
SELECT pg_temp.expect_error('SELECT * FROM invoices', '%permission denied%');
SELECT pg_temp.expect_error('SELECT * FROM bank_transactions', '%permission denied%');
SELECT pg_temp.expect_error('SELECT * FROM audit_log', '%permission denied%');
SELECT pg_temp.expect_error($$UPDATE invoices SET status = 'Closed'$$, '%permission denied%');
SELECT pg_temp.expect_error($$SELECT approve_invoice_l1('11111111-1111-4111-8111-111111111101')$$, '%permission denied%');
RESET ROLE;

-- Pending user sees nothing and can do nothing ------------------------------

SELECT pg_temp.act_as(:evil);
SELECT pg_temp.expect((SELECT count(*) FROM invoices) = 0, 'pending user sees no invoices');
SELECT pg_temp.expect((SELECT count(*) FROM audit_log) = 0, 'pending user sees no audit log');
SELECT pg_temp.expect((SELECT count(*) FROM profiles) = 1, 'pending user sees only own profile');
SELECT pg_temp.expect_error($$INSERT INTO profiles (id, email, role) VALUES (gen_random_uuid(), 'x', 'President')$$, '%permission denied%');
SELECT pg_temp.expect_error($$UPDATE profiles SET role = 'President' WHERE id = auth.uid()$$, '%permission denied%');
SELECT pg_temp.expect_error($$SELECT set_member_role(auth.uid(), 'President')$$, '%requires the President role%');
SELECT pg_temp.expect_error(
  $$SELECT create_invoice('V', null, 'X1', current_date, null, 'Housekeeping', 100, 0, 100, 0, null, null, null, null)$$,
  '%requires the Estate Manager role%');
RESET ROLE;

-- A caller with no profile row at all (pre-migration user) is refused ----------

INSERT INTO auth.users (id, email) VALUES ('a0000000-0000-4000-8000-000000000009', 'ghost@example.test');
DELETE FROM profiles WHERE id = 'a0000000-0000-4000-8000-000000000009';
SELECT pg_temp.act_as('a0000000-0000-4000-8000-000000000009');
SELECT pg_temp.expect_error(format($$SELECT set_member_role(%L, 'Treasurer')$$, 'a0000000-0000-4000-8000-000000000005'), '%requires the President role%');
RESET ROLE;

-- Committee members cannot bypass the functions --------------------------------

SELECT pg_temp.act_as(:pres);
SELECT pg_temp.expect((SELECT count(*) FROM invoices) = 9, 'committee member reads invoices');
SELECT pg_temp.expect_error($$UPDATE invoices SET status = 'Ready for Payment'$$, '%permission denied%');
SELECT pg_temp.expect_error($$INSERT INTO audit_log (action, actor) VALUES ('Fake', 'someone')$$, '%permission denied%');
SELECT pg_temp.expect_error($$DELETE FROM invoices$$, '%permission denied%');
SELECT pg_temp.expect_error($$SELECT _write_audit(null, 'Fake', 'x')$$, '%permission denied%');
-- Last President cannot be removed.
SELECT pg_temp.expect_error(format($$SELECT set_member_role(%L, 'Secretary')$$, 'a0000000-0000-4000-8000-000000000003'), '%last President%');
SELECT pg_temp.expect_error(format($$SELECT set_member_role(%L, 'Admin')$$, 'a0000000-0000-4000-8000-000000000005'), '%Invalid role%');
RESET ROLE;

-- Happy path: upload -> L1 -> L2 -> pay -> import -> reconcile ---------------

SELECT pg_temp.act_as(:em);
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, id uuid);
GRANT ALL ON t_ids TO authenticated;
INSERT INTO t_ids SELECT 'inv', create_invoice(
  '  Acme Security Pvt Ltd ', '29aabcs1429b1z5', 'ACME-001', current_date, null, 'Security Services',
  1000, 180, 1180, 20, 'bill.pdf', 'application/pdf', 'JVBERi0=', '{"is_readable":true}');
SELECT pg_temp.expect(
  (SELECT status = 'Pending L1' AND net_payable = 1160 AND vendor_name = 'Acme Security Pvt Ltd'
          AND vendor_gstin = '29AABCS1429B1Z5' AND uploaded_by = 'Estate Mgr' AND uploaded_by_id = auth.uid()
   FROM invoices WHERE id = (SELECT id FROM t_ids WHERE k = 'inv')),
  'invoice created with server-computed net payable and actor');
SELECT pg_temp.expect_error(
  $$SELECT create_invoice('acme security pvt ltd', null, 'acme-001', current_date, null, 'Security Services', 1, 0, 1, 0, null, null, null, null)$$,
  'Duplicate blocked%');
SELECT pg_temp.expect_error(
  $$SELECT create_invoice('Other', null, 'O-1', current_date, null, 'Housekeeping', 100, 0, 100, 150, null, null, null, null)$$,
  'Amounts are invalid%');
SELECT pg_temp.expect_error(
  $$SELECT create_invoice('Other', 'BADGSTIN', 'O-1', current_date, null, 'Housekeeping', 100, 0, 100, 0, null, null, null, null)$$,
  '%GSTIN%');
SELECT pg_temp.expect_error(
  $$SELECT create_invoice('Other', null, 'O-1', current_date, null, 'Housekeeping', 100, 0, 100, 0, 'x.exe', 'application/x-msdownload', 'AA', null)$$,
  'Unsupported document type%');
SELECT pg_temp.expect_error(format($$SELECT approve_invoice_l1(%L)$$, (SELECT id FROM t_ids WHERE k = 'inv')), '%requires the Secretary role%');
RESET ROLE;

SELECT pg_temp.act_as(:pres);
SELECT pg_temp.expect_error(format($$SELECT approve_invoice_l2(%L)$$, (SELECT id FROM t_ids WHERE k = 'inv')), 'Invoice is Pending L1 and cannot be approved at L2%');
RESET ROLE;

SELECT pg_temp.act_as(:sec);
SELECT pg_temp.expect_error(format($$SELECT reject_invoice(%L, '   ')$$, (SELECT id FROM t_ids WHERE k = 'inv')), '%remark is mandatory%');
SELECT approve_invoice_l1((SELECT id FROM t_ids WHERE k = 'inv'));
SELECT pg_temp.expect_error(format($$SELECT approve_invoice_l1(%L)$$, (SELECT id FROM t_ids WHERE k = 'inv')), 'Invoice is Pending L2%');
SELECT pg_temp.expect_error(format($$SELECT reject_invoice(%L, 'late')$$, (SELECT id FROM t_ids WHERE k = 'inv')), 'A Secretary cannot reject an invoice that is Pending L2%');
RESET ROLE;

-- Segregation of duties: the L1 approver, later promoted, cannot give L2.
SELECT pg_temp.act_as(:pres);
SELECT set_member_role('a0000000-0000-4000-8000-000000000002', 'President');
RESET ROLE;
SELECT pg_temp.act_as(:sec);
SELECT pg_temp.expect_error(format($$SELECT approve_invoice_l2(%L)$$, (SELECT id FROM t_ids WHERE k = 'inv')), '%L2 needs a different person%');
SELECT set_member_role('a0000000-0000-4000-8000-000000000002', 'Secretary');
RESET ROLE;

SELECT pg_temp.act_as(:tre);
SELECT pg_temp.expect_error(format($$SELECT record_payment(%L, 'UPI', 'U1', current_date, 1160, null, null, null, null)$$, (SELECT id FROM t_ids WHERE k = 'inv')), 'Invoice is Pending L2 and cannot be paid%');
RESET ROLE;

SELECT pg_temp.act_as(:pres);
SELECT approve_invoice_l2((SELECT id FROM t_ids WHERE k = 'inv'));
RESET ROLE;

SELECT pg_temp.act_as(:tre);
SELECT pg_temp.expect_error(format($$SELECT record_payment(%L, 'Cash', 'U1', current_date, 1160, null, null, null, null)$$, (SELECT id FROM t_ids WHERE k = 'inv')), 'Unknown payment mode%');
SELECT pg_temp.expect_error(format($$SELECT record_payment(%L, 'UPI', '  ', current_date, 1160, null, null, null, null)$$, (SELECT id FROM t_ids WHERE k = 'inv')), 'UTR%required%');
SELECT record_payment((SELECT id FROM t_ids WHERE k = 'inv'), 'NEFT/RTGS', ' UTRTEST0001 ', current_date, 1160, null, null, null, 'first');
SELECT pg_temp.expect((SELECT status = 'Paid - Pending Recon' AND payment_utr = 'UTRTEST0001' AND paid_by_id = auth.uid()
  FROM invoices WHERE id = (SELECT id FROM t_ids WHERE k = 'inv')), 'payment recorded');

-- Import: one new, one duplicate of a seeded UTR, one short debit.
SELECT pg_temp.expect(
  (SELECT imported = 2 AND duplicates = 1 FROM import_bank_transactions(
    '[{"txn_date":"2026-12-14","narration":"NEFT DR ACME","utr_ref":"UTRTEST0001","debit_amount":1160},
      {"txn_date":"2026-12-14","narration":"NEFT DR ACME PART","utr_ref":"UTRTEST0002","debit_amount":500},
      {"txn_date":"2026-12-14","narration":"dup","utr_ref":"UTRNR20261201045","debit_amount":21750}]'::jsonb)),
  'bank import de-duplicates on UTR');
SELECT pg_temp.expect_error($$SELECT * FROM import_bank_transactions('[{"txn_date":"14/12/2026","narration":"x","utr_ref":"U9","debit_amount":1}]')$$, '%invalid date%');

INSERT INTO t_ids SELECT 'full', id FROM bank_transactions WHERE utr_ref = 'UTRTEST0001';
INSERT INTO t_ids SELECT 'part', id FROM bank_transactions WHERE utr_ref = 'UTRTEST0002';

-- Unpaid (Ready for Payment) seed invoice cannot be closed.
SELECT pg_temp.expect_error(format($$SELECT reconcile_invoice(%L, %L)$$, '11111111-1111-4111-8111-111111111105', (SELECT id FROM t_ids WHERE k = 'part')), 'Only paid invoices can be reconciled%');
-- Short debit cannot close a bill.
SELECT pg_temp.expect_error(format($$SELECT reconcile_invoice(%L, %L)$$, (SELECT id FROM t_ids WHERE k = 'inv'), (SELECT id FROM t_ids WHERE k = 'part')), 'Amount mismatch%');
-- Already-reconciled seeded bank line cannot be reused.
SELECT pg_temp.expect_error(format($$SELECT reconcile_invoice(%L, %L)$$, (SELECT id FROM t_ids WHERE k = 'inv'), '22222222-2222-4222-8222-222222222201'), '%already reconciled%');

SELECT reconcile_invoice((SELECT id FROM t_ids WHERE k = 'inv'), (SELECT id FROM t_ids WHERE k = 'full'));
SELECT pg_temp.expect((SELECT status = 'Closed' AND bank_utr = 'UTRTEST0001' AND bank_debit_amount = 1160 AND closed_by_id = auth.uid()
  FROM invoices WHERE id = (SELECT id FROM t_ids WHERE k = 'inv')), 'invoice closed');
SELECT pg_temp.expect((SELECT reconciled AND invoice_id = (SELECT id FROM t_ids WHERE k = 'inv')
  FROM bank_transactions WHERE id = (SELECT id FROM t_ids WHERE k = 'full')), 'bank line linked');
SELECT pg_temp.expect_error(format($$SELECT record_payment(%L, 'UPI', 'U2', current_date, 1160, null, null, null, null)$$, (SELECT id FROM t_ids WHERE k = 'inv')), 'Invoice is Closed and cannot be paid%');
RESET ROLE;

-- Audit trail is complete and attributed ------------------------------------

SELECT pg_temp.expect(
  (SELECT array_agg(action ORDER BY created_at, action) FROM audit_log
   WHERE invoice_id = (SELECT id FROM t_ids WHERE k = 'inv'))
  = ARRAY['Uploaded', 'Approved L1', 'Approved L2', 'Payment Recorded', 'Reconciled & Closed'],
  'audit trail has every step: ' || (SELECT array_agg(action ORDER BY created_at)::text FROM audit_log WHERE invoice_id = (SELECT id FROM t_ids WHERE k = 'inv')));
SELECT pg_temp.expect(
  (SELECT bool_and(actor_id IS NOT NULL) FROM audit_log WHERE created_at > now() - interval '1 hour' AND actor <> 'Rakesh Sharma' AND id::text NOT LIKE '33333333%'),
  'every new audit row has an actor id');
SELECT pg_temp.expect(
  (SELECT count(*) FROM audit_log WHERE action = 'Role Changed') = 2,
  'role changes are audited');

\echo 'lockdown.test.sql: all checks passed'

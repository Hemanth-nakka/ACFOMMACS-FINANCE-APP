/*
# RWA Finance: invoices, bank transactions, audit log (with seed data)

1. Purpose
   Backend for an RWA (Residential Welfare Association) finance app that manages
   vendor invoices through a 2-level approval workflow, Treasurer payment
   execution, and bank statement reconciliation.

2. New Tables
   - `invoices`: one row per vendor bill. Holds the extracted financials
     (base / GST / total / TDS / net payable), the uploaded document (stored as
     base64 data in `file_data`), the workflow status
     ('Pending L1' -> 'Pending L2' -> 'Ready for Payment' -> 'Paid - Pending Recon' -> 'Closed',
     plus 'Rejected'), approval signatures, Treasurer payment details (mode,
     UTR, proof), and the matched bank debit (UTR, date, amount) at closure.
   - `bank_transactions`: imported bank statement debit lines
     (date, narration, UTR/reference, debit amount) and whether they have been
     reconciled to an invoice.
   - `audit_log`: timestamped activity feed (upload, approvals, rejections,
     payouts, closures) shown on the dashboard.

3. Modified Tables
   - None. This is the initial schema.

4. Security
   - RLS enabled on all three tables.
   - This app has no sign-in screen (roles are enforced in the UI), so data is
     intentionally shared: SELECT / INSERT / UPDATE policies scoped to
     `anon, authenticated` allow the anon-key frontend to operate. No DELETE
     policy: records are immutable once created (workflow only ever updates).
   - Grants limited to the privileges the app uses (no DELETE).

5. Seed Data
   - 9 realistic Indian RWA invoices distributed across every workflow status
     (2 Pending L1, 2 Pending L2, 2 Ready for Payment, 1 Paid - Pending Recon,
     1 Closed/reconciled, 1 Rejected) using explicit UUIDs so re-runs are safe.
   - 4 bank statement lines: 1 already reconciled to the closed invoice,
     3 unmatched debits (one UTR match, one amount/vendor match, one unrelated)
     so the reconciliation workspace has content on first load.
   - Matching audit-log entries for the activity feed.
*/

CREATE TABLE IF NOT EXISTS invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_name text NOT NULL,
  vendor_gstin text,
  invoice_number text NOT NULL,
  invoice_date date NOT NULL,
  due_date date,
  category text NOT NULL,
  base_amount numeric(14,2) NOT NULL DEFAULT 0,
  gst_amount numeric(14,2) NOT NULL DEFAULT 0,
  total_amount numeric(14,2) NOT NULL DEFAULT 0,
  tds_amount numeric(14,2) NOT NULL DEFAULT 0,
  net_payable numeric(14,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'Pending L1',
  file_name text,
  file_type text,
  file_data text,
  extraction jsonb,
  uploaded_by text NOT NULL DEFAULT 'Estate Manager',
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  l1_approver text,
  l1_at timestamptz,
  l2_approver text,
  l2_at timestamptz,
  rejected_by text,
  rejected_at timestamptz,
  rejection_reason text,
  payment_mode text,
  payment_utr text,
  payment_date date,
  paid_amount numeric(14,2),
  payment_proof_name text,
  payment_proof_type text,
  payment_proof_data text,
  payment_notes text,
  paid_at timestamptz,
  bank_utr text,
  bank_debit_date date,
  bank_debit_amount numeric(14,2),
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bank_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  txn_date date NOT NULL,
  narration text NOT NULL,
  utr_ref text NOT NULL,
  debit_amount numeric(14,2) NOT NULL,
  reconciled boolean NOT NULL DEFAULT false,
  invoice_id uuid REFERENCES invoices(id),
  imported_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid REFERENCES invoices(id) ON DELETE SET NULL,
  action text NOT NULL,
  actor text NOT NULL,
  role text,
  detail text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices (status);
CREATE INDEX IF NOT EXISTS idx_bank_txn_utr ON bank_transactions (utr_ref);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log (created_at DESC);

ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON invoices TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON bank_transactions TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON audit_log TO anon, authenticated;

DROP POLICY IF EXISTS "invoices_select" ON invoices;
CREATE POLICY "invoices_select" ON invoices FOR SELECT
TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "invoices_insert" ON invoices;
CREATE POLICY "invoices_insert" ON invoices FOR INSERT
TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "invoices_update" ON invoices;
CREATE POLICY "invoices_update" ON invoices FOR UPDATE
TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "bank_txns_select" ON bank_transactions;
CREATE POLICY "bank_txns_select" ON bank_transactions FOR SELECT
TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "bank_txns_insert" ON bank_transactions;
CREATE POLICY "bank_txns_insert" ON bank_transactions FOR INSERT
TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "bank_txns_update" ON bank_transactions;
CREATE POLICY "bank_txns_update" ON bank_transactions FOR UPDATE
TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "audit_select" ON audit_log;
CREATE POLICY "audit_select" ON audit_log FOR SELECT
TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "audit_insert" ON audit_log;
CREATE POLICY "audit_insert" ON audit_log FOR INSERT
TO anon, authenticated WITH CHECK (true);

-- Seed invoices: base rows first, then workflow fields via targeted updates
-- (explicit UUIDs so replaying the migration is idempotent).
INSERT INTO invoices (id, vendor_name, vendor_gstin, invoice_number, invoice_date, due_date, category, base_amount, gst_amount, total_amount, tds_amount, net_payable, status, uploaded_by, uploaded_at) VALUES
('11111111-1111-4111-8111-111111111101','SecureGuard Facilities Pvt Ltd','29AABCS1429B1Z5','SG/2026/0142', current_date - 4, current_date + 11,'Security Services',85000.00,15300.00,100300.00,1700.00,98600.00,'Pending L1','Rakesh Sharma', now() - interval '2 days'),
('11111111-1111-4111-8111-111111111102','Sri Balaji Water Tankers','36AADCS4821K1ZQ','WT-7789', current_date - 2, current_date + 12,'Water Tanker',24000.00,4320.00,28320.00,0.00,28320.00,'Pending L1','Rakesh Sharma', now() - interval '1 day'),
('11111111-1111-4111-8111-111111111103','Kone Elevator India Pvt Ltd','27AAACK4321M1ZP','KONE/AMC/26-27/08', current_date - 9, current_date + 6,'Lift & STP AMC',42500.00,7650.00,50150.00,850.00,49300.00,'Pending L2','Rakesh Sharma', now() - interval '4 days'),
('11111111-1111-4111-8111-111111111104','BESCOM (Bangalore Electricity)','29BESC0138G1Z2','29245167', current_date - 6, current_date + 9,'Electricity & BESCOM/TSSPDCL',61840.00,0.00,61840.00,0.00,61840.00,'Pending L2','Rakesh Sharma', now() - interval '3 days'),
('11111111-1111-4111-8111-111111111105','Shree Ganesh Diesel','29AAFCD5678L1Z2','SGD-3345', current_date - 8, current_date + 4,'DG Diesel',31500.00,5670.00,37170.00,630.00,36540.00,'Ready for Payment','Rakesh Sharma', now() - interval '6 days'),
('11111111-1111-4111-8111-111111111106','SparkleClean Housekeeping Services','29AAGCS9012J1ZB','SCH/26/118', current_date - 12, current_date + 3,'Housekeeping',128000.00,23040.00,151040.00,2560.00,148480.00,'Ready for Payment','Rakesh Sharma', now() - interval '8 days'),
('11111111-1111-4111-8111-111111111107','Sri Venkateshwara Repairs & Plumbing','29AAJCS2345N1ZD','RMP-556', current_date - 18, current_date - 3,'Repairs & Maintenance',18750.00,3375.00,22125.00,375.00,21750.00,'Paid - Pending Recon','Rakesh Sharma', now() - interval '16 days'),
('11111111-1111-4111-8111-111111111108','Rangoli Decor & Events','29AAGCR7788P1ZH','RDE/126', current_date - 24, current_date - 10,'Festival & Events',65000.00,11700.00,76700.00,1300.00,75400.00,'Closed','Rakesh Sharma', now() - interval '22 days'),
('11111111-1111-4111-8111-111111111109','QuickFix Plumbing Works','29AAKCQ5566R1ZK','QF-889', current_date - 5, NULL,'Repairs & Maintenance',5200.00,936.00,6136.00,0.00,6136.00,'Rejected','Rakesh Sharma', now() - interval '4 days')
ON CONFLICT (id) DO NOTHING;

UPDATE invoices SET l1_approver = 'Meena Iyer', l1_at = now() - interval '3 days'
WHERE id = '11111111-1111-4111-8111-111111111103';
UPDATE invoices SET l1_approver = 'Meena Iyer', l1_at = now() - interval '2 days'
WHERE id = '11111111-1111-4111-8111-111111111104';
UPDATE invoices SET l1_approver = 'Meena Iyer', l1_at = now() - interval '5 days',
  l2_approver = 'Anil Kapoor', l2_at = now() - interval '4 days'
WHERE id = '11111111-1111-4111-8111-111111111105';
UPDATE invoices SET l1_approver = 'Meena Iyer', l1_at = now() - interval '7 days',
  l2_approver = 'Anil Kapoor', l2_at = now() - interval '6 days'
WHERE id = '11111111-1111-4111-8111-111111111106';
UPDATE invoices SET l1_approver = 'Meena Iyer', l1_at = now() - interval '15 days',
  l2_approver = 'Anil Kapoor', l2_at = now() - interval '14 days',
  payment_mode = 'NEFT/RTGS', payment_utr = 'UTRNR20261201045', payment_date = current_date - 3,
  paid_amount = 21750.00, payment_notes = 'Paid via HDFC corporate a/c',
  paid_at = now() - interval '3 days'
WHERE id = '11111111-1111-4111-8111-111111111107';
UPDATE invoices SET l1_approver = 'Meena Iyer', l1_at = now() - interval '20 days',
  l2_approver = 'Anil Kapoor', l2_at = now() - interval '19 days',
  payment_mode = 'NEFT/RTGS', payment_utr = 'UTRNR20261205098', payment_date = current_date - 7,
  paid_amount = 75400.00, payment_notes = 'Diwali decoration final payment',
  paid_at = now() - interval '7 days',
  bank_utr = 'UTRNR20261205098', bank_debit_date = current_date - 7,
  bank_debit_amount = 75400.00, closed_at = now() - interval '6 days'
WHERE id = '11111111-1111-4111-8111-111111111108';
UPDATE invoices SET rejected_by = 'Meena Iyer', rejected_at = now() - interval '3 days',
  rejection_reason = 'Invoice amount does not match the approved work order. Kindly revise and resubmit.'
WHERE id = '11111111-1111-4111-8111-111111111109';

-- Seed bank statement lines
INSERT INTO bank_transactions (id, txn_date, narration, utr_ref, debit_amount, reconciled, invoice_id) VALUES
('22222222-2222-4222-8222-222222222201', current_date - 7, 'NEFT DR- RANGOLI DECOR & EVENTS INV RDE/126', 'UTRNR20261205098', 75400.00, true, '11111111-1111-4111-8111-111111111108'),
('22222222-2222-4222-8222-222222222202', current_date - 3, 'NEFT DR- SRI VENKATESHWARA REPAIRS & PLUMBING', 'UTRNR20261201045', 21750.00, false, NULL),
('22222222-2222-4222-8222-222222222203', current_date - 1, 'NEFT DR- KONE ELEVATOR INDIA PVT LTD', 'UTRNR20261212033', 25000.00, false, NULL),
('22222222-2222-4222-8222-222222222204', current_date - 2, 'NEFT DR- BHARAT PETROLEUM FUEL SURCHARGE', 'UTRNR20261208112', 8940.50, false, NULL)
ON CONFLICT (id) DO NOTHING;

-- Seed audit feed
INSERT INTO audit_log (id, invoice_id, action, actor, role, detail, created_at) VALUES
('33333333-3333-4333-8333-333333333301','11111111-1111-4111-8111-111111111101','Uploaded','Rakesh Sharma','Estate Manager','Invoice SG/2026/0142 from SecureGuard Facilities Pvt Ltd', now() - interval '2 days'),
('33333333-3333-4333-8333-333333333302','11111111-1111-4111-8111-111111111102','Uploaded','Rakesh Sharma','Estate Manager','Invoice WT-7789 from Sri Balaji Water Tankers', now() - interval '1 day'),
('33333333-3333-4333-8333-333333333303','11111111-1111-4111-8111-111111111103','Uploaded','Rakesh Sharma','Estate Manager','Invoice KONE/AMC/26-27/08 from Kone Elevator India Pvt Ltd', now() - interval '4 days'),
('33333333-3333-4333-8333-333333333304','11111111-1111-4111-8111-111111111103','Approved L1','Meena Iyer','Secretary','Advanced to Pending L2', now() - interval '3 days'),
('33333333-3333-4333-8333-333333333305','11111111-1111-4111-8111-111111111104','Approved L1','Meena Iyer','Secretary','Advanced to Pending L2', now() - interval '2 days'),
('33333333-3333-4333-8333-333333333306','11111111-1111-4111-8111-111111111105','Approved L2','Anil Kapoor','President','Final sign-off - Ready for Payment', now() - interval '4 days'),
('33333333-3333-4333-8333-333333333307','11111111-1111-4111-8111-111111111106','Approved L2','Anil Kapoor','President','Final sign-off - Ready for Payment', now() - interval '6 days'),
('33333333-3333-4333-8333-333333333308','11111111-1111-4111-8111-111111111107','Payment Recorded','Priya Nair','Treasurer','NEFT UTR UTRNR20261201045 - Rs 21,750.00', now() - interval '3 days'),
('33333333-3333-4333-8333-333333333309','11111111-1111-4111-8111-111111111108','Payment Recorded','Priya Nair','Treasurer','NEFT UTR UTRNR20261205098 - Rs 75,400.00', now() - interval '7 days'),
('33333333-3333-4333-8333-333333333310','11111111-1111-4111-8111-111111111108','Reconciled & Closed','Priya Nair','Treasurer','Matched to bank debit UTRNR20261205098', now() - interval '6 days'),
('33333333-3333-4333-8333-333333333311','11111111-1111-4111-8111-111111111109','Rejected','Meena Iyer','Secretary','Invoice amount does not match the approved work order', now() - interval '3 days')
ON CONFLICT (id) DO NOTHING;

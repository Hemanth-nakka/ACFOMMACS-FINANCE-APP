# Database

Schema and security for the finance portal live in `migrations/`. The browser
only ever holds the public anon key, so **every rule that matters is enforced
here**, not in React.

## Access model

| Role | Can read | Can do (via functions only) |
| --- | --- | --- |
| `anon` (not signed in) | nothing | nothing |
| `Pending` (new signup) | own profile | nothing |
| Estate Manager | invoices, bank lines, audit log, members | `create_invoice` |
| Secretary | same | `approve_invoice_l1`, `reject_invoice` (Pending L1) |
| President | same | `approve_invoice_l2`, `reject_invoice` (Pending L2), `set_member_role` |
| Treasurer | same | `record_payment`, `import_bank_transactions`, `reconcile_invoice` |

There are no INSERT/UPDATE/DELETE grants on the finance tables. Each function
checks the caller's role from `profiles`, the invoice's current status (row
locked), segregation of duties (uploader cannot approve; L1 approver cannot
give L2), and writes the audit row in the same transaction.

## Applying `20261215120000_lockdown_rls_and_workflow_rpcs.sql` to production

1. **Check for duplicates** (the new unique indexes fail on them). Each query must return 0 rows:
   ```sql
   SELECT lower(btrim(vendor_name)), lower(btrim(invoice_number)), count(*)
   FROM invoices GROUP BY 1, 2 HAVING count(*) > 1;
   SELECT utr_ref, count(*) FROM bank_transactions GROUP BY 1 HAVING count(*) > 1;
   SELECT invoice_id, count(*) FROM bank_transactions WHERE invoice_id IS NOT NULL GROUP BY 1 HAVING count(*) > 1;
   ```
2. **Apply** with `supabase db push` (runs the file in a transaction) or paste it
   into the SQL editor wrapped in `BEGIN; … COMMIT;`.
3. **Deploy the app** from the same commit. The old frontend's direct table writes
   stop working the moment the migration lands, so apply and deploy together.
4. **Review roles.** Before this migration anyone could sign up as any role. List members
   and reset anyone you do not recognise to `Pending`:
   ```sql
   SELECT id, email, full_name, role, created_at FROM profiles ORDER BY created_at;
   UPDATE profiles SET role = 'Pending' WHERE email = 'unknown@example.com';
   ```
   If no legitimate President exists, set one here (SQL editor only):
   `UPDATE profiles SET role = 'President' WHERE email = '<president email>';`
5. **Close signups** in Supabase Dashboard → Authentication → Sign In / Providers:
   turn off "Allow new users to sign up" and invite the committee instead, or at
   minimum keep "Confirm email" on. New signups land as `Pending` either way.

## Tests

`scripts/test-db.sh` starts a throwaway local Postgres (16+), applies every
migration on top of `tests/auth_stub.sql` (a stand-in for Supabase's `auth`
schema and roles) and runs `tests/*.test.sql`. Never run the stub against a
Supabase project.

```bash
PG_BIN=/usr/lib/postgresql/16/bin scripts/test-db.sh
```

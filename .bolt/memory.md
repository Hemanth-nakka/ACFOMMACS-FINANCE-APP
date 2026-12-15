# Project memory

## Product intent & audience

- RWA (Resident Welfare Association) finance portal: end-to-end vendor bill workflow — upload/verify invoices, 2-level approvals, Treasurer payouts, bank reconciliation closure, audit export for CA/AGM.
- Roles: Estate Manager (sole submitter), Secretary (Approver L1), President (Approver L2, final sign-off), Treasurer (payouts, bank recon, reports). Rejections require mandatory remarks. Invoice data is shared across all committee members.
- Committee of four; production-ready direction for real financial data.

## Brand personality & voice

- Formal, audit-oriented, trust-building tone; precise status language (`Pending L1` → `Pending L2` → `Ready for Payment` → `Paid - Pending Recon` → `Closed`).
- Indian RWA context: ₹ currency, GSTIN, TDS Sec 194C (1%/2%), BESCOM/TSSPDCL utilities.

## Visual design & UX direction

- React + Vite, Tailwind CSS, Lucide icons; dark sidebar shell, responsive layout.
- Views: Dashboard (KPI cards, 5-stage pipeline tracker, audit feed), split-screen Upload & Verify (doc viewer + smart form), Approvals queue with slide-over audit drawer, Treasurer Payment Desk, side-by-side Bank Reconciliation, Master Ledger with 4-point audit packet modal + CSV export, and President-only **Admin Settings** (sidebar entry hidden from other roles) listing accounts with a role dropdown.
- Auth screen: sign-in + Create Account (email, password, name, role as starting value) + "Forgot password?" link → email reset flow. Signed-in user's name/role shown in top bar; demo role-switcher removed.
- AI extraction UX: green "High Confidence" badge when Base+GST==Total (±₹2); amber "verify manually" banner focusing inputs on low confidence/mismatch.
- Duplicate guard blocks same Vendor Name + Invoice Number; Closed records lock from edits.

## Decisions, constraints & rationale

- **Hosting target: Vercel.** Deployment path: GitHub repo (secrets/.env excluded via ignore rules) → Vercel import (auto-detected build settings) → env vars set in Vercel dashboard → auto-redeploys on push. Required env vars on Vercel: Supabase URL and anon key (values live only in `.env`/Vercel dashboard, never in code or memory); optional Gemini key for AI extraction.
- Real Supabase backend connected (env-configured): auth, Postgres profiles table, Storage. Roles enforced at DB level (only President can change roles); signup role is a starting point, changeable via Admin Settings.
- Sign-in bug fixed: native form submit/reload was wiping sign-in attempts. DB starts with zero accounts — first user registers via Create Account, then a President assigns others.
- Forgot-password uses Supabase's built-in mailer (rate-limited, acceptable for four users). After Vercel hosting, the reset-email redirect URL must be updated to the live `*.vercel.app` domain (currently points to local preview).
- Gemini extraction via `@google/genai` (`gemini-2.5-flash`) with strict `responseSchema`, env-keyed; degrades to manual-entry mode without a key.
- Storage isolated in `services/storageService.ts` async repository functions. Credentials/secrets live only in env vars — never in code, memory, or prompt files.
- Auto-reconcile tiers: exact UTR → exact amount within ±15 days → partial vendor-name match. Bank CSV import dedupes on UTR.
- Seed data: ~9 realistic Indian vendor invoices across all statuses plus sample bank statement lines.
- Client-side image compression for uploads; previewer supports zoom/rotate.

## Open questions & assumptions

- Supabase redirect/allow-list may need the production Vercel domain for auth emails to work correctly.
- Row-level security for invoice data still needs hardening before real financial data.
- Email delivery depends on Supabase project settings; reset flow untested end-to-end, especially on the hosted domain.
- Payment proof upload marked optional/recommended; audit export format (PDF vs CSV) undecided.
- Session refresh cadence for role-change propagation may need tuning.
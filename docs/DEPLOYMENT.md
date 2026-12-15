# Deployment

Releases are automated. You open a pull request, CI checks it, Vercel builds a
Preview, and once you merge to `main` and approve, GitHub Actions applies the
Supabase migrations and deploys the app to Vercel production, in that order.

```
feature branch ──PR──► CI (lint, type-check, build, DB tests)
                  └──► Vercel Preview (Vercel Git integration, production Supabase)
merge to main ──► CI ──► Plan (pending migrations in the run summary)
              ──► YOU APPROVE "production" ──► build ──► supabase db push ──► vercel deploy --prod ──► smoke test
```

| File | What it does |
| --- | --- |
| `.github/workflows/ci.yml` | Lint, type-check and build on every PR; replays all migrations and runs `supabase/tests` on a throwaway Postgres. |
| `.github/workflows/deploy-production.yml` | The only path to production. Runs on push to `main` or manually. |
| `vercel.json` | Turns off Vercel's own deploys from `main` (Previews stay on) and sets security headers. |
| `vite.config.ts` | Fails a build that has no `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`. |

## One-time setup (do this before merging the PR that adds these files)

Merging that PR to `main` is itself the first automated release, and it fails
at "Check required secrets" if anything below is missing.

### 1. Create tokens and collect IDs

| Secret | Where to get it |
| --- | --- |
| `SUPABASE_ACCESS_TOKEN` | Supabase Dashboard > Account > Access Tokens > Generate new token |
| `SUPABASE_PROJECT_REF` | The 20-letter id in your project URL, `https://supabase.com/dashboard/project/<ref>` |
| `SUPABASE_DB_PASSWORD` | Project > Settings > Database. Reset it there if you do not know it. |
| `VERCEL_TOKEN` | vercel.com > Account Settings > Tokens > Create (scope it to the team that owns the project) |
| `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | Run `npx vercel link` in the repo, then read `.vercel/project.json` (`orgId`, `projectId`). Or Project > Settings > General > Project ID, and Team Settings for the team id. |

### 2. Add them to GitHub

Repo > Settings > Secrets and variables > Actions:

- **Secrets** tab: add the six values above.
- **Variables** tab: add `PRODUCTION_URL` = your live URL (for example `https://acfommacs.vercel.app`). It enables the post-deploy smoke test.

Repository secrets are not exposed to pull requests from forks.

### 3. Create the approval gate

Repo > Settings > Environments > New environment `production`:

- **Required reviewers**: add yourself.
- **Deployment branches and tags**: "Selected branches" > `main`.

Nothing reaches production until you click **Review deployments > Approve** on the run.
Read the "Production database plan" in the run summary before approving.

### 4. Baseline the production migration history (once)

The first migration (`20261214170808`, invoices / bank lines / audit log) is
already live in production, applied by Bolt outside the CLI. The second
(`20261215043948`, `profiles`) is **not**: on 2026-12-15 production answered
`404` for `/rest/v1/profiles`. So mark only the first as applied, and let the
pipeline apply the second:

```bash
npx supabase@3.6.0 migration repair --status applied 20261214170808 \
  --remote=<project-ref> --password '<db password>'
```

Check the Plan job first: if the `Remote` column already lists a version, skip it.
After the run, `profiles` exists but has no rows for existing users; PR #1's
migration backfills them as `Pending`, then follow `supabase/README.md` step 4 to
make yourself President.

Then re-run the workflow (Actions > Deploy production > Run workflow).

### 5. Give Previews the Supabase settings

Previews use the **same Supabase project as production** (decided 2026-12-15).
In Vercel > Project > Settings > Environment Variables, edit `VITE_SUPABASE_URL`
and `VITE_SUPABASE_ANON_KEY` and tick **Preview** as well as Production. Without
them, Preview builds fail on purpose (see `vite.config.ts`).

What this means in practice:
- Anything you do in a Preview (sign in, upload, approve, pay) changes **real data**.
  Use Previews to look, not to test workflows end to end.
- Migrations only run on production after merge and approval. A Preview of a PR
  that adds a migration runs the new frontend against the **old** schema, so
  features that need the migration will not work in that Preview.
- If you later want safe end-to-end testing, add a second Supabase project for
  Preview and point these two variables at it.

### 6. Protect `main` (recommended)

Repo > Settings > Branches > Add rule for `main`: require a pull request and the
`Lint and build` and `Migrations and DB tests` checks. This stops a direct push
(including from Bolt) from starting a release that skipped review.

### 7. Member invitations (Admin Settings > Invite)

`api/invite-member.ts` runs as a Vercel Function and needs one server-only secret.

1. Supabase > Project Settings > API Keys: copy the **service_role** key.
2. Vercel > Project > Settings > Environment Variables: add `SUPABASE_SERVICE_ROLE_KEY`
   for **Production only**. Never prefix it with `VITE_` (that would put it in the
   browser bundle). Leaving it off Preview means Preview deployments, which share the
   production database, cannot create real users; they answer "Invitations are not
   configured on this deployment".
3. Optional: `APP_URL` = `https://acfommacs-finance-app-v2.vercel.app`. Without it, invite
   links land on the Supabase **Site URL** (step 4). They never use the address the President
   happens to be on, because team and deployment URLs (`…-nakkahemanth-9803.vercel.app`)
   sit behind Vercel's login wall.
4. Supabase > Authentication > URL Configuration: **Site URL** = the production URL,
   and add it under **Redirect URLs**, otherwise invite links land on the default Site URL.
5. Supabase > Authentication > Sign In / Providers: turn **off** "Allow new users to sign up".
   Admin invites keep working; the database also rejects uninvited sign-ups on its own.
6. Email delivery: Supabase's built-in mailer only delivers to members of your Supabase
   team and is limited to a few emails per hour. Until you set up custom SMTP
   (Authentication > Emails > SMTP Settings, e.g. Brevo, Resend, Amazon SES), use
   **Create invite link** and send the link to the member yourself. This also applies to
   "Forgot password?" emails.

Locally, `npm run dev` does not serve `/api`. Use `npx vercel dev` to try invites end to end.

## Everyday flow

1. Work on a branch, open a PR. Wait for CI and check the Vercel Preview link.
2. New database change: add a file to `supabase/migrations/` named
   `YYYYMMDDHHMMSS_description.sql`. Migrations must be forward-only and safe to
   run while the previous app version is live for a minute.
3. Merge. Open Actions > Deploy production, read the plan, approve.

## When something goes wrong

| Symptom | Action |
| --- | --- |
| Fails at "Check required secrets" | Add the secret it names, re-run. |
| Plan shows old migrations as pending | Do step 4 (baseline), re-run. |
| Fails at "Build" | Nothing changed in production. Fix forward on a new PR. |
| Fails at "Apply Supabase migrations" | Each migration runs in its own transaction, so the failing one rolled back; earlier ones in the same run stay applied. The app was not deployed. Fix forward. |
| Fails after migrations, at "Deploy" or "Smoke test" | The database is ahead of the live app. Re-run the job (applied migrations are skipped) or fix forward fast. |
| Bad frontend release | Vercel > Deployments > previous production deployment > **Instant Rollback**. This does not undo migrations. |
| Bad migration | Write a new migration that reverses it. Never edit an applied migration. |

The workflows pin Supabase CLI 3.6.0 and Vercel CLI 69.2.0. Bump them deliberately.

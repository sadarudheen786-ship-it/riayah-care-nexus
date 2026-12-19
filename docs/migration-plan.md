# Migrating RiayahOS off Lovable (Option A: Cloudflare + Supabase)

Goal: run RiayahOS at `https://crm.riayahcare.com` without paying Lovable every month, keeping all patient data, staff logins and private reports. Lovable stays live and untouched until the new setup has been checked; cancelling Lovable is the very last step.

## Target setup and cost

| Part                                                                      | Where                                                                           | Monthly cost |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------ |
| RiayahOS app (pages + server: WhatsApp webhook, intake, server functions) | Cloudflare Workers, free plan (100,000 requests/day)                            | ₹0           |
| Database, staff logins, private `patient-intake` reports                  | Supabase, free plan (500 MB database, 1 GB files), region Mumbai (`ap-south-1`) | ₹0           |
| Reports beyond 1 GB (later, around 200–400 leads with files)              | Cloudflare R2 (10 GB free, then ~₹1.3/GB) or Supabase Pro (~₹2,200)             | ₹0–15        |
| Nightly encrypted backup                                                  | Cloudflare R2                                                                   | ₹0           |
| AI briefs (optional)                                                      | Own AI provider key, pay per use                                                | ~₹100–500    |
| Domain + DNS                                                              | Hostinger (already paid)                                                        | existing     |

## What depends on Lovable today

| Item                                                                              | Where                                                                                   | Change needed                                                             |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Database, auth, storage (Lovable Cloud = Supabase project `ilwusalvywzkmbxgeryk`) | everywhere                                                                              | Move to own Supabase project (steps 2–4)                                  |
| AI briefs via `https://ai.gateway.lovable.dev` and `LOVABLE_API_KEY`              | `src/lib/intake/ai.server.ts`                                                           | Done: Claude (`ANTHROPIC_API_KEY`) and OpenAI voice (`OPENAI_API_KEY`)   |
| Hard-coded n8n URL `https://riayah-care-nexus.lovable.app/...`                    | `src/routes/integrations.tsx`                                                           | Use the new domain (step 5)                                               |
| Hosting and build                                                                 | Lovable                                                                                 | Build already targets Cloudflare; deploy with Wrangler (step 6)           |
| `@lovable.dev/vite-tanstack-config` build helper                                  | `vite.config.ts`                                                                        | Keep: it is a normal npm package and works without a Lovable subscription |
| Lovable error reporting and preview-auth helpers                                  | `src/lib/lovable-error-reporting.ts`, `src/integrations/supabase/previewAuthStorage.ts` | Keep: they do nothing outside Lovable                                     |

### Server secrets (names only, never paste values into chat or commit them)

`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (all three change to the new project),
`META_APP_SECRET`, `META_VERIFY_TOKEN`, `META_PAGE_ACCESS_TOKEN`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `LEAD_INTAKE_SECRET`, `RIAYAH_INTAKE_KEY`, plus `ANTHROPIC_API_KEY` and `OPENAI_API_KEY`, which replace `LOVABLE_API_KEY`. See CLAUDE.md for the full list.

The browser also needs `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` and `VITE_SUPABASE_PROJECT_ID`. These are public keys (safe in the browser, protected by RLS) and are set at build time.

## Steps

Legend: **You** = the owner does this in a dashboard. **Claude** = done in code here.

### 1. Accounts (You)

- [x] Create a free Supabase account and a new project named `riayahos`, region **Mumbai (ap-south-1)**, with a strong database password stored in a password manager.
- [x] Create a free Cloudflare account.
- [x] In Lovable, look for a way to export the database (a database connection string, a backup download, or per-table CSV export) and tell Claude what is offered. This decides how step 3 is done. Done: Lovable offers a full PostgreSQL 17 export (emailed link); downloaded and inspected 2026-12-19.

### 2. Build the empty database (Claude, with You running the commands)

- [x] Apply `supabase/migrations/*` in date order, then `drizzle/migrations/0000`–`0008` in order, to the new project.
- [x] Create the private `patient-intake` storage bucket (not public).
- [x] Compare the new project's structure with `src/integrations/supabase/types.ts`. Any difference means Lovable made a change that is not in the migration files; write it up as a new migration before going further. Done 2026-12-19: 46 tables, 35 enums and all API functions match (`scripts/migration` compare-schema). Project ref `pjxslqnjnpghyxwwbsus`.

### 3. Copy the data (Claude writes the tool, You run it)

> **Not needed: decided 2026-12-19.** Lovable's database export (`riayah-care-nexus_261219.backup`, PostgreSQL 17, kept outside the repo) was inspected without reading any rows. Across all 89 tables it holds no leads, patients, messages, report files or reference data: only one login with its profile and role, plus Supabase's internal bookkeeping. The owner chose to start fresh: the schema is already built (step 2) and the login is recreated in step 4. The rules below are kept in case data is ever copied later.

- Preferred: a full database dump from Lovable Cloud (if a connection string or backup is available), restored into the new project.
- Fallback: an export script that signs in as the admin user, reads every table through the API, and downloads every file in `patient-intake` through short-lived signed links. It writes to an encrypted local folder and never logs patient data.
- **Keep everything real, drop only demo data** (owner's decision, 2026-12-18):
  - Every table is recreated, including empty ones and lookup tables (countries, currencies, specialties, hospitals, doctors, workflow templates and so on).
  - Every real row is copied. Nothing real is skipped, merged or cleaned up.
  - Demo rows are left out: rows with `is_demo = true` in `cases`, `persons` and `lead_intake_events`, plus every row and report file that belongs to a demo case or demo person (messages, follow-ups, tasks, AI briefs, attachments, documents, opinions, quotations, finance entries and so on), so no orphaned records are left behind.
  - Before copying, the tool prints a per-table count of rows to copy and rows skipped as demo, for the owner to approve.
- [x] ~~ Demo-exclusion counts reviewed and approved by the owner.~~ Not needed (no data to copy, see note above).
- [x] ~~ Data copied; for every table, new row count = old row count − approved demo rows.~~ Not needed (no data to copy, see note above).
- [x] ~~ Report files copied; file count and total size match (minus approved demo files).~~ Not needed (no data to copy, see note above).

### 4. Staff logins (You + Claude)

- [x] Recreate each staff login in the new project (passwords can't be copied between projects; each person sets a new password from an invite email). Done 2026-12-19: owner login `sadarudheen786@gmail.com` created in the new project (the only login in Lovable).
- [x] Re-link `public.users.auth_user_id` and `public.user_roles.user_id` to the new login IDs, and give the owner the `admin` role. Done: `admin` role and `public.users` staff profile created by SQL.

### 5. Code changes (Claude, on branch `claude/build`)

- [ ] AI briefs: replace the Lovable AI gateway with the chosen provider's API key (or leave AI off until a key is added).
- [x] Integration Hub: replace the hard-coded `lovable.app` URL with the app's own address.
- [ ] Keep-alive: a free Cloudflare scheduled trigger that touches the database daily so the free Supabase project never pauses.
- [ ] Update `AGENTS.md` and the README to describe the new setup instead of Lovable.
- [ ] Type check, build, tests and lint green.

### 6. Deploy to Cloudflare (Claude + You)

- [x] Deploy the Worker with Wrangler and add the secrets in the Cloudflare dashboard (You enter the values; Claude never sees them). Done 2026-12-19: Worker `riayahos` live at `https://riayahos.sadarudheen786.workers.dev`; 6 secrets set (SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY, META_APP_SECRET, WHATSAPP_VERIFY_TOKEN, WHATSAPP_PHONE_NUMBER_ID). Deploy: `npm run build` then `npx wrangler deploy --config .output/server/wrangler.json --name riayahos`. The custom domain needs riayahcare.com DNS moved to Cloudflare first, so WhatsApp is connected to the workers.dev address in the meantime.
- [ ] Add `crm.riayahcare.com` as a custom domain on the Worker; add the DNS record Cloudflare asks for in Hostinger's DNS settings.
- [ ] Sign in at `https://crm.riayahcare.com` and check Dashboard, Leads, a lead's reports and the Integration Hub.

### 7. Switch the lead sources (You, with Claude's checklist)

- [ ] Meta WhatsApp webhook → `https://crm.riayahcare.com/api/public/webhooks/whatsapp` (same verify token).
- [ ] Meta Messenger/Instagram/lead-ad webhook → `https://crm.riayahcare.com/api/public/webhooks/meta`.
- [ ] n8n and the website form → `https://crm.riayahcare.com/api/public/intake/...`.
- [ ] Send one test WhatsApp message and confirm the lead appears.
- [x] ~~ Copy any leads that reached Lovable between step 3 and this switch (a short catch-up export).~~ Not needed (Lovable never received leads).

### 8. Backups (Claude + You)

- [ ] Nightly encrypted database backup to Cloudflare R2, kept 30 days; one test restore.

### 9. Turn off Lovable (You, last)

- [ ] Use only the new setup for at least one week with no problems.
- [ ] Take one final export from Lovable Cloud and keep it safely offline.
- [ ] Cancel the Lovable subscription.
- [ ] Add a "Staff login" link on the riayahcare.com website pointing to `https://crm.riayahcare.com`.

## Later, when needed

- Move report files to Cloudflare R2 when Supabase file storage nears 1 GB (around 200–400 leads with reports), or upgrade to Supabase Pro.
- Resume the RiayahOS build plan (`docs/riayahos-build-plan.md`, Phase 2 onwards) on the new setup.

## Safety rules during migration

- Lovable keeps running unchanged until step 9; nothing is deleted from it.
- Secrets go straight into the Cloudflare and Supabase dashboards, never into chat, `.env` or git.
- No patient names, phone numbers, messages or medical content in logs or commits.
- Exported data stays on this computer in an encrypted folder and is deleted after the migration is confirmed.

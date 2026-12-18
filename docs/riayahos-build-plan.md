# RiayahOS build plan

Working brief for building out RiayahOS, the internal CRM for RiayahCare (medical tourism: GCC patients → partner hospitals in Kerala). Tick each task as it is finished so a later session can pick up where the last one stopped.

## Ground rules

- Work one phase at a time. At the end of each phase, report what changed, how to test it on http://localhost:8080, and anything needed from the owner. Wait for "next" before starting the next phase.
- Git: work on branch `claude/build` and commit after each phase. Never push, merge to main, force-push or rebase without explicit permission. Pushing to main publishes to the live Lovable site.
- The local app uses the LIVE database with real patient data. Don't create, edit or delete data while testing unless asked. Any test records get `is_demo = true` where that column exists, are reported, and are deleted afterwards.
- Database: reuse existing tables (`cases`, `persons`, `follow_ups`, `tasks`, `hospital_opinions`, `hospitals`, `doctors`, `quotations`, `finance`, `documents`, `communications`, `lead_messages`, `lead_ai_briefs`, `user_roles`, …; see `src/integrations/supabase/types.ts`). Don't create parallel tables. If a schema change is unavoidable, write the SQL as a new file in `supabase/migrations/`, don't run it, and stop so the owner can apply it through Lovable. Check RLS policies before relying on a table from the browser.
- Patterns: server functions in `src/lib/*.functions.ts` using `createServerFn` + zod + `requireSupabaseAuth` (style of `src/lib/leads.functions.ts`); TanStack Query in pages; shadcn/ui + `src/components/common/*`; Tailwind design tokens only; light and dark mode; file-based routes in `src/routes/`. Keep the existing premium look.
- Never touch: Meta/WhatsApp settings, webhooks, credentials or IDs; intake endpoint security; generated files (`routeTree.gen.ts`, `types.ts`); `.lovable/`. Never put secrets in `.env` (tracked by git). Never log patient names, phones, messages or medical content.
- AI features use `LOVABLE_API_KEY`, which exists only on Lovable Cloud. They don't run locally, and that's expected.
- Before finishing each phase: `npx tsc --noEmit`, `npm run build`, unit tests (`npx tsx --test src/lib/auth-access.test.ts src/lib/intake/n8n.test.ts` plus any new ones), and lint the changed files. Add focused `node:test` tests for new pure logic.
- If the brief conflicts with the code, stop and ask.

## Business goal

Follow-through is the real problem: a recent ad test brought 68 patients who sent medical reports, but only 1 converted because follow-ups were manual. RiayahOS must make sure no enquiry is ever forgotten. Every lead gets captured, briefed, followed up on, and moved through opinion → proposal → payment. The spine is **Leads → Patients/Cases → Hospital Opinions → Proposals → Finance**, with **Follow-ups** running across all of them.

---

## Phase 1: Clean up and make the app honest

- [x] Sidebar shows only Dashboard, Lead Management, Patients, Hospital Opinions, Proposal Center, Follow-ups, Finance, and under System: Integration Hub and Settings. The other modules are hidden (not deleted) by a single config flag in `Sidebar.tsx`, and their routes stay reachable by URL.
- [x] Dashboard (`src/routes/index.tsx`): remove all hard-coded sample numbers, patients, activity and the fake "System Health" panel. Show real counts (active leads, active cases, opinions pending, follow-ups due today/overdue), with clean empty states where there is no data.
- [x] Remove the hard-coded greeting/name and other fake header/notification data; use the signed-in user's profile and real notifications (or an empty state).
- [x] Fix the lint error in `src/components/workflow/WorkflowEngine.tsx` (`no-unused-expressions`) and the `react-hooks/exhaustive-deps` warning in `src/routes/leads.tsx`.
- [x] Separate commit: run `npm run format` and confirm `npm run lint` is clean.

## Phase 2: Lead intake health check (read-only plus docs)

- [ ] `docs/intake-setup.md`: each endpoint, its purpose, required header/secret, exact payload, and the Lovable Cloud secrets needed per channel (WhatsApp direct webhook, Messenger/Instagram/lead-ad webhook, website form, n8n).
- [ ] `docs/n8n/riayahos-intake.json`: importable n8n workflow posting to `/api/public/intake/n8n-lead` with header `x-riayah-intake-key`, matching `n8nLeadSchema` exactly, with a website-form branch with a honeypot, and secrets read from n8n environment variables.
- [ ] Configuration checklist (secrets, Meta webhook URLs for `/api/public/webhooks/whatsapp` and `/api/public/webhooks/meta`) and a recommendation: direct Meta webhooks or n8n in between. No Meta settings changed.
- [ ] `docs/website-form.md`: a website enquiry form snippet posting to `/api/public/intake/lead` through a small server-side relay, so the secret never reaches the browser.

## Phase 3: Follow-ups (the most important module)

- [ ] `/follow-ups` on `follow_ups` and `tasks`, with views Overdue, Due today, Upcoming and Completed. Rows show name, country flag, case stage, purpose, channel, due time, assignee, and the latest AI brief seriousness/temperature chip.
- [ ] Actions: create a follow-up from the Leads list, the lead detail panel and the follow-ups page; mark done with an outcome (reached / no answer / asked for time / sent reports / not interested / converted) and a note; reschedule; reassign.
- [ ] After marking done on an open lead, prompt for the next follow-up (no answer → tomorrow, asked for time → +3 days).
- [ ] Rule: every open lead always has a next follow-up. "No follow-up set" warning on Leads, a count on the Dashboard, and an overdue-count badge on the Follow-ups sidebar item.
- [ ] Default sort: overdue first, then AI seriousness (critical → low), then temperature (hot → cold).
- [ ] "Send on WhatsApp" opens `https://wa.me/<number>` with a short prefilled Arabic/English greeting. Nothing is sent through the API.

## Phase 4: Patients / Cases

- [ ] `/patients` on `cases` + `persons`: search (name, phone, case number), filters (workflow stage, status, country, coordinator, hospital, urgency), columns (case number, patient, country, condition/specialty, hospital, stage, next follow-up, last contact, coordinator).
- [ ] `/patients/$caseId` detail with real data: patient details, workflow stage with a stage-change control (`src/lib/workflow.ts`), AI brief history, message history, reports (signed URLs only), follow-ups, opinions, quotations and finance entries.
- [ ] "Convert to active case" on a lead, recording who did it and when.
- [ ] Inline editing of diagnosis, specialty, hospital and expected arrival with validation. Passport/identity fields stay behind a "show" click and never appear in lists.

## Phase 5: Hospital Opinions

- [ ] From a case, "Request opinion": choose one or more hospitals (Aster Medcity, Amrita, VPS Lakeshore, KIMS Health) and optionally a doctor, choose which reports to include, and record requested_at.
- [ ] If `hospitals` is empty, show the exact rows for the four partners and wait for approval before inserting.
- [ ] Track status (requested → received → declined), 48-hour SLA flag, treatment recommendation, surgery yes/no, estimated days, and opinion document upload to the private `patient-intake` bucket (signed URLs only).
- [ ] Opinions page: pending (oldest first, overdue highlighted), received this week, per-hospital average response time.
- [ ] Creating an opinion request auto-creates a follow-up task to chase the hospital in 48 hours.

## Phase 6: Proposal Center

- [ ] `/proposals` on `quotations`: create from a received opinion with cost lines (treatment, room, accommodation, flights, visa, transport, translator, misc), discount, Riayah service fee, currency (AED/SAR/KWD/OMR/QAR/BHD/USD/INR) with an FX rate to INR; auto-calculate total, total_inr, gross/net profit and expected net revenue.
- [ ] Versioning (`quotation_version`): editing a sent quotation creates a new version and keeps old ones.
- [ ] Status: draft → sent → accepted / rejected / expired (from `valid_until`).
- [ ] Printable patient-facing proposal page (RiayahCare branding, English with an Arabic option) with no internal fields. Browser print to PDF looks good.
- [ ] Marking a proposal as sent creates a follow-up for the patient's decision in 2 days.

## Phase 7: Finance

- [ ] `/finance` on `finance` (and `quotations` for expected revenue): per-case entries for patient payments, hospital commission receivable, referral payouts and expenses, using `entry_type`/`status`/`party`, in original currency plus INR.
- [ ] Views: receivables (outstanding, overdue by `due_date`), received this month, commissions owed per hospital, and a monthly INR summary (revenue, expenses, net).
- [ ] Only `admin` users see profit and commission figures (`hasAdminRole`, enforced in the server function).

## Phase 8: Dashboard and final check

- [ ] Dashboard (real numbers only): new leads (today/7/30 days by source), leads without a follow-up, overdue follow-ups, funnel (lead → case → opinion → proposal → accepted → completed), pending opinions, proposals awaiting decision, receivables, and the north-star metric: cases marked Case Completed this month.
- [ ] Final pass: type check, build, tests and lint green; every page works in light/dark and on a phone-sized screen; no mock data left on any visible page; this plan fully ticked.
- [ ] Final summary and exact steps to review and merge `claude/build` into main.

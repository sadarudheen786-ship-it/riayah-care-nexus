# CLAUDE.md

Standing rules from the owner for every session. Read [AGENTS.md](AGENTS.md) too.

## Project

- The company name is written "Riayahcare", and "رعاية" in Arabic, in every text.
- RiayahOS is the CRM of Riayahcare: medical tourism, GCC patients to Kerala hospitals.
- Stack: TanStack Start, React, shadcn + Lucide, Supabase (RLS), Resend email, and the
  Cloudflare Worker `riayahos` (Workers AI, `*/15` cron and an every-minute cron for night
  alerts, the health check and the backup, `BROWSER` binding). It has its own Supabase project
  and no longer runs on Lovable.
- WhatsApp Cloud API runs in coexistence with the WhatsApp Business phone app. Never migrate
  or deregister the number.
- The patient journey has 17 locked steps. Stages move only through the proof rules
  (`move_case_stage` / `advance_case`). Never write stages directly.

## Always

- **Branch:** work on `claude/whatsapp-ai` only. Never push to `main`.
- **Reuse:** read the existing code first and reuse it. Do not build a second way of doing
  the same thing.
- **Test data:** made-up data only. Never put real patient data in the repo, tests or logs.
- **Database:** a change is a new numbered migration file in `drizzle/migrations`. NEVER apply
  migrations to Supabase yourself, and never run `apply-schema`. Stop and report the file
  name; the owner applies and records it.
- **Access:** staff see leads, patients and follow-ups. Only admins see Finance, costs, ad
  spend and Settings.
- **Secrets:** never handle or print secrets, API keys or passwords. The owner sets Worker
  secrets himself.
- **AI:** never diagnoses, never states or changes prices beyond the quotation, never promises
  outcomes. Never send passport or ID numbers to the AI.
- **Messages to patients:** everything waits for a person's approval, except these fixed texts
  (never AI text): the first reply (approved by an admin in Settings > Agents), the answers
  when a patient picks a call time, the reminder 1 hour before a call or doctor video call, and
  the emergency text at night to a patient in India (call 112 or go to the hospital's emergency
  department, we are calling you now; approved by an admin in Settings > Agents).
- **Instagram and Facebook:** the same rules as WhatsApp, in the same conversation
  (`src/lib/social`). There is no automatic text at all there until the owner approves one. A
  reply is possible for 24 hours after the patient's last message; the Human Agent tag (7 days)
  only after Meta approved it (Settings > Instagram and Facebook), and only for what a person
  writes by hand, never for a prepared message. Two leads of one person are joined only by staff,
  never by RiayahOS itself.
- **Greetings and offers:** never to a patient with an open complaint or a low rating, one who
  asked not to be contacted, or one who passed away. "Stop" from a patient means no greetings
  and no family offers, for good. Never contact a family member who did not write to us.
  Special days are entered by the admin in Settings > Greetings, never calculated. The Meta
  templates live in `src/lib/retention.ts`: a changed text needs a new template name.
- **Money:** everything about money is admin only, also in the timeline, the chat and the saved
  daily brief (`src/lib/finance.ts`). Invoices, commission emails and payment reminders go out
  only after the admin approves. An invoice is cancelled with a reason, never deleted or
  changed, and its number is never used again.
- **Serious complication:** the hospital decides about the treatment. The protocol
  (`src/lib/complication.ts`) only records who did what and when.
- **Past patients:** the similar cases (`src/lib/past-cases.ts`) are for staff only. Never send
  them to a patient or give them to the AI, and never show our fee, commission or profit there.
- **Assistant:** the "Assistant numbers" are kept in `app_settings` only, never in the repo. A
  message from one of them is a question to the CRM, never a lead. The assistant only reads: no
  stage change, no message to a patient, no approval, no diagnosis, and money only for a number
  marked admin. The weekly review only suggests.
- **Backups:** in a private R2 bucket (binding `BACKUPS`), kept 30 days, never public. Every new
  table needs a primary key, or it is not in the backup (`backup_tables()`).
- **Brand:** the brand check (`src/lib/brand.ts`) only warns; it never blocks or changes a text,
  does nothing while Settings > Brand is empty, and is not shown for the fixed texts above. The
  files of the brand kit are in the private bucket `brand-kit` and reach staff through the server
  only. Never put photos from hospital websites into it.
- **Training:** the lessons (`src/lib/training.ts`) are built from the steps, the proof rules, the
  fixed texts and the Approve rules in use. When a rule here changes, change `APPROVE_RULES` too.
  A practice case shows only country, type of condition, hospital and step of a past case; the
  person is made up. Staff see only their own scores.
- **Negotiation pack and clinic partners:** admin only. The list of clinics has numbers of
  patients, never anything about a patient. Each message to a clinic waits for the admin's
  approval, one at a time, never in bulk, without prices, promises of results or patient names.
- **Language:** Arabic for patients in Gulf dialect, with the English meaning shown to staff.
- **After each task:** run all tests, deploy, and report in plain words: what changed, URLs to
  check, any migration file name, and how to test with a made-up patient.

## Environment

Server secrets are Cloudflare Worker secrets in production (`npx wrangler secret put NAME
--name riayahos`) and `.env.local` for local development. Never put secrets in `.env`: it is
tracked by git. Never log patient names, phones, messages or medical content.

| Name                                                                                    | Used for                                                                                             | Required                                                            |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `SUPABASE_URL`                                                                          | Supabase project URL (server)                                                                        | Yes                                                                 |
| `SUPABASE_PUBLISHABLE_KEY`                                                              | Supabase publishable key (server-side auth checks)                                                   | Yes                                                                 |
| `SUPABASE_SERVICE_ROLE_KEY`                                                             | Service-role client for intake and webhooks                                                          | Yes                                                                 |
| `VITE_SUPABASE_URL`                                                                     | Supabase URL for the browser (build time, public)                                                    | Yes                                                                 |
| `VITE_SUPABASE_PUBLISHABLE_KEY`                                                         | Publishable key for the browser (build time, public)                                                 | Yes                                                                 |
| `META_APP_SECRET`                                                                       | Meta webhook signatures and the Embedded Signup code exchange                                        | Yes, for WhatsApp/Meta                                              |
| `WHATSAPP_VERIFY_TOKEN`                                                                 | WhatsApp webhook verification                                                                        | Yes, for WhatsApp                                                   |
| `WHATSAPP_PHONE_NUMBER_ID`                                                              | Which business number the webhook accepts                                                            | Yes, for WhatsApp                                                   |
| `WHATSAPP_ACCESS_TOKEN`                                                                 | Downloading WhatsApp media and sending automatic replies                                             | For media and replies; without it media waits as "download pending" |
| `WHATSAPP_AUTO_REPLY`                                                                   | `on` sends the welcome and report-received replies (`src/lib/whatsapp-replies.ts`)                   | No; default off                                                     |
| `META_SYSTEM_USER_TOKEN`                                                                | Instagram and Facebook messages and lead ads: the Worker gets the Page token with it, in memory only | For those messages; else `META_PAGE_ACCESS_TOKEN` is used           |
| `META_VERIFY_TOKEN`, `META_PAGE_ACCESS_TOKEN`                                           | Instagram and Facebook messages (Page token of "Riayah Care") and lead ads                           | For those messages; else `WHATSAPP_VERIFY_TOKEN`                    |
| `RIAYAH_INTAKE_KEY`, `LEAD_INTAKE_SECRET`                                               | n8n and public intake endpoints                                                                      | For those endpoints                                                 |
| `AI_PROVIDER`                                                                           | `workers` (Cloudflare Workers AI) or `anthropic` (Claude) reads messages, reports and photos         | No; default `workers`                                               |
| `WORKERS_AI_MODEL`                                                                      | Workers AI vision/JSON model                                                                         | No; default `@cf/meta/llama-4-scout-17b-16e-instruct`               |
| `TURNSTILE_SITE_KEY`                                                                    | Cloudflare Turnstile widget of the public form on `/opinion` (public value)                          | For the form; without it only the WhatsApp button shows             |
| `TURNSTILE_SECRET_KEY`                                                                  | Checks the Turnstile answer on the server. The owner sets it as a Worker secret                      | For the form, like the site key                                     |
| `ANTHROPIC_API_KEY`                                                                     | Claude, when `AI_PROVIDER=anthropic`; also reads photos and PDFs with the `workers` provider         | For that provider; without it leads are stored unread               |
| `AI_MODEL`                                                                              | Claude model ID, for `AI_PROVIDER=anthropic` and for photos and PDFs                                 | No; default `claude-haiku-5-5`                                      |
| `AI_FILES_PROVIDER`                                                                     | `workers` keeps photos and PDFs on Workers AI even when `ANTHROPIC_API_KEY` is set                   | No; by default Claude reads files when the key is set               |
| `OWNER_PHONE`                                                                           | The owner's own phone with country code, for the emergency alert at night                            | For calls and WhatsApp alerts; without it only email                |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`                         | Rings the owner's phone through Twilio at night                                                      | No; without a call provider the alert goes by WhatsApp and email    |
| `EXOTEL_SID`, `EXOTEL_API_KEY`, `EXOTEL_API_TOKEN`, `EXOTEL_CALLER_ID`, `EXOTEL_APP_ID` | The same through Exotel, with a call flow made there; `EXOTEL_SUBDOMAIN` for another region          | No; Twilio is used first when both are set                          |
| `OPENAI_API_KEY`                                                                        | Voice-note transcription when `AI_PROVIDER=anthropic` (else Whisper on Workers AI)                   | No; falls back to Workers AI Whisper                                |
| `OPENAI_TRANSCRIBE_MODEL`                                                               | OpenAI transcription model                                                                           | No; default `gpt-4o-transcribe`                                     |

Workers AI needs no secret: `wrangler.json` (merged by Nitro into the generated Worker config)
declares the `AI` binding and two cron triggers: every minute (the emergency alerts at night,
21:00 to 08:00 India time; the hourly health check; the backup in small steps from 02:00 India
time) and every 3 minutes one of the five parts of everything else, so each part runs every 15 minutes
(`src/lib/timer.server.ts`): one run may make only 50 requests, the database included, on
Cloudflare's free plan. Keep every part well below that. The latter
(`src/server-plugins/scheduled-jobs.ts`, registered in `nitro.config.ts`) retries one WhatsApp
file or message whose AI reading is still pending, e.g. after the daily free Workers AI limit
(10,000 neurons, resets 00:00 UTC). The local dev server has no `AI` binding, so with the
default provider AI reading stays "pending" locally.

AI output is internal only and is never sent to patients. Every AI helper returns `null`
when its provider is not configured or fails, and the intake still records the enquiry.

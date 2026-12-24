# CLAUDE.md

Project rules live in [AGENTS.md](AGENTS.md); read it first. RiayahOS runs on Cloudflare
Workers (Worker `riayahos`) with its own Supabase project. It no longer runs on Lovable.

## Environment

Server secrets are Cloudflare Worker secrets in production (`npx wrangler secret put NAME
--name riayahos`) and `.env.local` for local development. Never put secrets in `.env`: it is
tracked by git. Never log patient names, phones, messages or medical content.

| Name                                          | Used for                                                                                     | Required                                                            |
| --------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `SUPABASE_URL`                                | Supabase project URL (server)                                                                | Yes                                                                 |
| `SUPABASE_PUBLISHABLE_KEY`                    | Supabase publishable key (server-side auth checks)                                           | Yes                                                                 |
| `SUPABASE_SERVICE_ROLE_KEY`                   | Service-role client for intake and webhooks                                                  | Yes                                                                 |
| `VITE_SUPABASE_URL`                           | Supabase URL for the browser (build time, public)                                            | Yes                                                                 |
| `VITE_SUPABASE_PUBLISHABLE_KEY`               | Publishable key for the browser (build time, public)                                         | Yes                                                                 |
| `META_APP_SECRET`                             | Meta webhook signatures and the Embedded Signup code exchange                                | Yes, for WhatsApp/Meta                                              |
| `WHATSAPP_VERIFY_TOKEN`                       | WhatsApp webhook verification                                                                | Yes, for WhatsApp                                                   |
| `WHATSAPP_PHONE_NUMBER_ID`                    | Which business number the webhook accepts                                                    | Yes, for WhatsApp                                                   |
| `WHATSAPP_ACCESS_TOKEN`                       | Downloading WhatsApp media and sending automatic replies                                     | For media and replies; without it media waits as "download pending" |
| `WHATSAPP_AUTO_REPLY`                         | `on` sends the welcome and report-received replies (`src/lib/whatsapp-replies.ts`)           | No; default off                                                     |
| `META_VERIFY_TOKEN`, `META_PAGE_ACCESS_TOKEN` | Messenger/Instagram/lead-ad webhook                                                          | For the Meta webhook                                                |
| `RIAYAH_INTAKE_KEY`, `LEAD_INTAKE_SECRET`     | n8n and public intake endpoints                                                              | For those endpoints                                                 |
| `AI_PROVIDER`                                 | `workers` (Cloudflare Workers AI) or `anthropic` (Claude) reads messages, reports and photos | No; default `workers`                                               |
| `WORKERS_AI_MODEL`                            | Workers AI vision/JSON model                                                                 | No; default `@cf/meta/llama-4-scout-17b-16e-instruct`               |
| `ANTHROPIC_API_KEY`                           | Claude, when `AI_PROVIDER=anthropic`; also reads photos and PDFs with the `workers` provider | For that provider; without it leads are stored unread               |
| `AI_MODEL`                                    | Claude model ID, for `AI_PROVIDER=anthropic` and for photos and PDFs                         | No; default `claude-haiku-5-5`                                      |
| `AI_FILES_PROVIDER`                           | `workers` keeps photos and PDFs on Workers AI even when `ANTHROPIC_API_KEY` is set           | No; by default Claude reads files when the key is set               |
| `OPENAI_API_KEY`                              | Voice-note transcription when `AI_PROVIDER=anthropic` (else Whisper on Workers AI)           | No; falls back to Workers AI Whisper                                |
| `OPENAI_TRANSCRIBE_MODEL`                     | OpenAI transcription model                                                                   | No; default `gpt-4o-transcribe`                                     |

Workers AI needs no secret: `wrangler.json` (merged by Nitro into the generated Worker config)
declares the `AI` binding and a cron trigger every 15 minutes. The cron
(`src/server-plugins/scheduled-jobs.ts`, registered in `nitro.config.ts`) retries one WhatsApp
file or message whose AI reading is still pending, e.g. after the daily free Workers AI limit
(10,000 neurons, resets 00:00 UTC). The local dev server has no `AI` binding, so with the
default provider AI reading stays "pending" locally.

AI output is internal only and is never sent to patients. Every AI helper returns `null`
when its provider is not configured or fails, and the intake still records the enquiry.

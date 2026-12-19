# CLAUDE.md

Project rules live in [AGENTS.md](AGENTS.md); read it first. RiayahOS runs on Cloudflare
Workers (Worker `riayahos`) with its own Supabase project. It no longer runs on Lovable.

## Environment

Server secrets are Cloudflare Worker secrets in production (`npx wrangler secret put NAME
--name riayahos`) and `.env.local` for local development. Never put secrets in `.env`: it is
tracked by git. Never log patient names, phones, messages or medical content.

| Name                                          | Used for                                                                           | Required                                                            |
| --------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `SUPABASE_URL`                                | Supabase project URL (server)                                                      | Yes                                                                 |
| `SUPABASE_PUBLISHABLE_KEY`                    | Supabase publishable key (server-side auth checks)                                 | Yes                                                                 |
| `SUPABASE_SERVICE_ROLE_KEY`                   | Service-role client for intake and webhooks                                        | Yes                                                                 |
| `VITE_SUPABASE_URL`                           | Supabase URL for the browser (build time, public)                                  | Yes                                                                 |
| `VITE_SUPABASE_PUBLISHABLE_KEY`               | Publishable key for the browser (build time, public)                               | Yes                                                                 |
| `META_APP_SECRET`                             | Meta webhook signatures and the Embedded Signup code exchange                      | Yes, for WhatsApp/Meta                                              |
| `WHATSAPP_VERIFY_TOKEN`                       | WhatsApp webhook verification                                                      | Yes, for WhatsApp                                                   |
| `WHATSAPP_PHONE_NUMBER_ID`                    | Which business number the webhook accepts                                          | Yes, for WhatsApp                                                   |
| `WHATSAPP_ACCESS_TOKEN`                       | Downloading WhatsApp media and sending automatic replies                           | For media and replies; without it media waits as "download pending" |
| `WHATSAPP_AUTO_REPLY`                         | `on` sends the welcome and report-received replies (`src/lib/whatsapp-replies.ts`) | No; default off                                                     |
| `META_VERIFY_TOKEN`, `META_PAGE_ACCESS_TOKEN` | Messenger/Instagram/lead-ad webhook                                                | For the Meta webhook                                                |
| `RIAYAH_INTAKE_KEY`, `LEAD_INTAKE_SECRET`     | n8n and public intake endpoints                                                    | For those endpoints                                                 |
| `ANTHROPIC_API_KEY`                           | Claude reads messages, reports and photos (AI extraction, triage, briefs)          | For AI; without it leads are stored unread                          |
| `AI_MODEL`                                    | Claude model ID                                                                    | No; default `claude-opus-5-5`                                       |
| `OPENAI_API_KEY`                              | Voice-note transcription                                                           | For voice notes; without it they wait as "transcription pending"    |
| `OPENAI_TRANSCRIBE_MODEL`                     | OpenAI transcription model                                                         | No; default `gpt-4o-transcribe`                                     |

AI output is internal only and is never sent to patients. Every AI helper returns `null`
when its key is missing or the provider fails, and the intake still records the enquiry.

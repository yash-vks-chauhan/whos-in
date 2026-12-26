# Who’s In? Backend release checks

This is the local, headless build. The video uses captured results from fictional chats and an isolated HTTP demonstration. No private group content is needed to replay it.

| Phase | Implemented and checked | Remaining external work |
| --- | --- | --- |
| 1. Traced planning agent | Confirmed two model calls, six tool executions and the root in Sentry for [the hotel example](../examples/hinglish.json). | Keep model coverage and cost claims scoped to the measured runs. |
| 2. Long conversations | Offline replay of the saved proposals matched 36 main, six further and five long cases. The long suite contains 1,800 synthetic messages. | Validate a consented, anonymized export with independently labeled expected outcomes. |
| 3. Imports | Local WhatsApp, Telegram, Meta JSON, pasted text, reviewed aliases, selections, duplicates and real macOS Vision OCR on a synthetic image. Cloud crop consent and metadata filtering exercised with a test provider. | Actual cloud vision was left off. Check more layouts and language combinations before relying on OCR. |
| 4. Planning | Evidence-based RSVP suggestions, grounded answers, dates, availability, preferences, tasks and conflict review. | Wording coverage is bounded. Unresolved choices require a person. |
| 5–6. Costs and previews | Integer shares, unequal allocation, receipts, adjustments, refunds, what-if questions, preview dependencies, selective requests, repricing and atomic increases. | The ledger records transfers. It does not move money. |
| 7–8. Database and collaboration | Local PGlite persistence, separate organizer sessions, excerpt removal, historical reads, scoped links, passwordless codes, declined and revised splits. The independent PostgreSQL 17.12 run verified distinct backend sessions and one final split revision. | Actual email delivery and hosted deployment still need an approved test environment. |
| 9. Interface | Deferred by request. No browser UI, mobile layout or accessibility work. | Device and browser tests follow interface implementation. |
| 10. Submission materials | [Demo](evidence/whos-in.mp4), [English DEV draft](submission.md), four hosted screenshots and [benchmark evidence](benchmark.md). | Unpublished. Confirm permission and eligibility, upload media, replace relative links and review the draft before publication. |

## WhatsApp QR connector, 25 December 2026

The [headless connector](whatsapp-sync.md) starts with no selected groups. A clean npm install passed TypeScript checks, 374 tests in 32 files including Mac Vision OCR, and the Goa demo. The 67 connector tests cover selection, event routing, storage, session changes, terminal commands and local analysis. The dependency audit reported zero known vulnerabilities. All 47 prior synthetic planning cases still passed offline replay.

The isolation test sent 10,000 fictional group messages across 100 groups with identical names. It switched one selection halfway through and restarted the worker later. Exactly 200 selected messages were stored. The connector ignored 9,800 unselected messages, 100 direct messages and 200 duplicates. A separate run through the installed library's Message class also checked the SQLite file for the excluded text. The local Qwen test found one confirmed and one tentative response in the three selected cab messages. The six-span local Sentry trace passed validation.

The signed-out browser check reached a real WhatsApp Web QR code and closed the disposable profile. Pairing, receiving live messages, restarting a linked session and unlinking on a phone remain unverified. The terminal integration test used a simulated transport. No personal account was linked.

## Reproduce offline

Run `npm ci` then `npm run check`. On a Mac with Swift, `npm run verify` includes actual Vision OCR. `npm run demo` starts an isolated server and checks the trip with a simulated inbox. To exercise a separate PostgreSQL server, place `initdb`, `pg_ctl` and `postgres` from a local PostgreSQL installation on PATH and run `npm run test:postgres` as an unprivileged user. It creates and removes a temporary database on a private Unix socket.

For offline rechecking of [the short](benchmark.md) and [long](whatsapp.md) comparisons, restore the saved synthetic reports into the ignored `.runs/bench` directory as described in those notes. The normal tests and demo work without these reports.

```sh
npm run replay -- --all fixed
npm run replay -- --unseen blind-fixed
npm run replay -- --long wa-release
```

## One bounded live check

The separate five-message smoke case used one Claude Haiku 5.5 run, two requests, 2,473 input and 580 output tokens. Its [captured CLI output](evidence/agent.txt) identifies the trace. The hosted timeline showed nine spans, 5.56 seconds and zero issues. The local Qwen 3.5 4B run passed the same assertions in 35.972 seconds with 950 input and 211 output tokens. These are individual observations. No accuracy or overall speed ranking follows from one example.

Only the first model turn requests the evidence lookup. Deterministic code runs the supporting tools, validates the model’s proposals and calculates who must approve. The model cannot issue invitations or edit the ledger. A separate [HTTP run](evidence/goa.txt) checks two fresh approvals at INR 2,250 and a duplicate retry.

## Build and publication boundaries

The backend uses Node HTTP, a private PostgreSQL schema with JSONB state and versioned snapshots, server-issued one-time codes and an optional TLS SMTP sender. The optional Supabase sign-in adapter and Vercel entry point have offline contract tests only. No hosted project is connected. The Next.js interface is deferred. This is a tested local delivery path. Configure a dedicated hosted database and sender before any real pilot. See the [backend contract](backend.md).

The 100-second silent video is a timed replay, including the original Sentry screenshots and actual captured CLI lines. To reproduce it on macOS with Swift and FFmpeg, run `swift scripts/record.swift` from the repository root and use the printed encoding command. No online inference is involved.

Before submitting, check [the official challenge](https://dev.to/challenges/sentry-2026-12-02) and [contest rules](https://dev.to/page/sentry-2026-12-02-contest-rules), add uploaded media links to the DEV draft, retain the required tags and AI disclosure, and verify the public demo and article while signed out. Publishing and any remote release require the organizer’s approval.

## Follow-up integration checks, 25 December 2026

A clean install without a project `.env` passed 270 tests in 24 files, including native OCR. The HTTP demo, server startup and participant link check passed in that same copy. Offline replay matched all 47 saved synthetic cases. Run `npm run import-cases` with Ollama and `qwen3.5:4b` installed to replay the fictional identity and payment journeys. The command uses a temporary local database and real model inference. Add `-- --hosted-trace` only when you want span delivery to Sentry. The [three recorded runs](evidence/import-cases.txt) received successful SDK delivery responses. These trace IDs were recorded locally. Dashboard verification for the earlier Haiku hotel run is documented above.

| Scenario | Observed result |
| --- | --- |
| What-if question | The organizer’s Saturday arrival and Friday check-in question returned the same preview as the structured request. A roster edit blocked reuse of the preview. The full HTTP flow passed again against a temporary PostgreSQL server using both the standalone and web handlers. |
| New hotel quote | Replacing a pending quote invalidated old votes and codes, even when a single person's amount was unchanged. A lower bill that raised a share still required that participant's verification. When no share rose, the organizer explicitly approved the reduction. |
| Two Amans and a new Instagram handle | Both stays remained unchanged. After an explicit match, analysis proposed Friday only. A separate organizer decision applied it. Saturday and the original split stayed intact. |
| WhatsApp and a reviewed OCR line | One pending INR 1,200 report retained two sources. Retrying the write and attempting to reuse the evidence left the balance unchanged. This test used a synthetic OCR transcription. Native image recognition has a separate test. |
| Email transport | A real Nodemailer client delivered organizer and participant codes over STARTTLS to an isolated loopback SMTP server. The test rejected a certificate without local trust, a wrong amount and a vote without verification. External delivery remains untested. |
| Web runtime | The Vercel Node builder produced a function package. Node 24.24.0 ran it locally against PostgreSQL 17.12 through the full Goa scenario, with one final split revision. This does not verify a hosted URL, remote rewrites or production credentials. |

Run `npm run test:serverless` with local PostgreSQL tools on PATH to test the Web Request handler against PostgreSQL. Set `WHOS_FUNCTION_FILE` to a trusted absolute path to the compiled API entry point to run the packaged function instead. The test server listens only on loopback and the database is disposable.

# Who’s In? Backend release record

**26 December 2026** · [Public DEV entry](https://dev.to/yash_chauhan_777/sentry-showed-zero-issues-why-did-my-agent-count-raj-twice-5ach) · [Judge API](https://whos-in-seven.vercel.app/api/replay) · [Video](https://whos-in-seven.vercel.app/evidence/whos-in.mp4) · [Transcript](evidence/demo-transcript.txt)

This is a headless challenge release. The repository is private. The public API only supports fictional examples. Real messaging accounts, production email, private uploads and a user interface are outside the deployment.

## Reproduce the two failures

1. Open [pottery](https://whos-in-seven.vercel.app/api/replay/pottery). The original model omitted Raj’s Saturday cancellation. Replaying that proposal with the corrected rules leaves an extra seat. The revised proposal handles both days.
2. Open [clinic](https://whos-in-seven.vercel.app/api/replay/clinic). The original proposal contained the correction. Replaying it with the revised conflict rules repairs the roster. Use `rulesAloneFixOriginal` to see the difference between the two examples.
3. Compare the room at [INR 4,500](https://whos-in-seven.vercel.app/api/replay/hotel?room=4500) and [INR 4,501](https://whos-in-seven.vercel.app/api/replay/hotel?room=4501). One extra rupee changes the required approvals from the organizer to all three people paying more. Amounts in the API are in paise.

These links recalculate results using recorded Claude proposals. They perform no paid inference, send no mail and change no plan. The [video](evidence/whos-in.mp4) uses timestamped output from an actual Haiku run, Sentry screenshots and a separate PostgreSQL demonstration. The [captured agent run](evidence/agent-recording.json) has two model calls, six tools, nine spans including the root, 2,539 input tokens and 501 output tokens. The root took 3.939 seconds. The earlier [hotel smoke test](evidence/agent.txt) was a separate recording.

## What was verified

The [post-release investigation](resilience.md) documents four additional failures found in fresh synthetic runs. Run `npm test -- tests/regressions.test.ts --reporter=verbose` in the private checkout to replay all four saved proposals against the current code. The public demo continues to replay the examples shown in the submitted entry.

| Area | Evidence | Limit |
| --- | --- | --- |
| Agent and tracing | In Sentry, inspected the original and repaired pottery and clinic traces. [Two live Haiku passes](accuracy.md) each matched 197 fictional chats. The [ledger](evidence/accuracy.csv) includes 494 distinct traces across those passes and an earlier 100-case baseline. | Only selected traces were inspected in the dashboard. The synthetic score does not describe private chats. |
| Imports | [WhatsApp, Telegram, Meta JSON, paste and screenshots](imports.md). Native macOS Vision ran on a synthetic image. A separate opt-in Haiku test read both lines of a synthetic crop and retained the review step. | OCR must be reviewed. A text export can lose quote links and reliable identity. |
| Local history | [Whole-history analysis](history.md) checks each source against the local model input, validates local Sentry traces and resumes from owner-only receipts. A separate blind sample can be graded after an independent review. | Processing every eligible message does not prove the decisions are right. No independent accuracy estimate exists for private conversations. |
| Decisions and expenses | [Grounded answers](planning.md), proposed changes, prerequisites, accepted tasks, decline, revised prices, stale versions, one-time verification and concurrent approvals. The [Goa run](evidence/goa.txt) committed one revised split. | A verified code still requires a separate decision. The [ledger](money.md) records transfers and cannot move funds. |
| Persistence and access | Local PGlite and PostgreSQL 17.12 checks covered separate sessions, history, scoped links, excerpt removal, reset isolation and duplicate writes. The compiled Vercel function ran locally against the dedicated Neon database with two independent test visitors. Exactly one final revision committed. Both disposable trips were removed. | The public browser check covered the read-only routes. The database write test ran the compiled handler locally. No physical second-device check was made. |
| Email | The test harness checked TLS, sender and recipient restrictions, single-use login, rejected wrong amounts and explicit approval. Two test codes were relayed manually from the isolated outbox to the designated inbox and matched on receipt. Transient sessions and test data were removed. | This checks inbox receipt through a manual relay. Automated outbound delivery is disabled. Configure a verified sender separately for any production service. The hosted demo always simulates delivery. |
| Interface | Deferred at the organizer’s request. The command-line and HTTP clients exercise the workflows. | Phone, browser layout, accessibility and cross-device interface checks remain deferred. |

## Selected-group sync

The [WhatsApp connector](whatsapp-sync.md) starts with an empty selection. The isolation test generated 10,000 fictional messages across 100 groups with identical names, switched one selection and restarted the worker. Exactly 200 eligible messages were stored. The worker ignored 9,800 unselected messages, 100 direct messages and 200 duplicates. A separate run through the installed library’s Message class also checked the SQLite file for excluded text. In the three selected cab messages, local Qwen found one confirmed and one tentative response.

A disposable browser reached a real QR and was closed without pairing. The terminal tests used a simulated transport. Live event reception, reconnect and phone unlinking remain unverified. An unofficial linked browser can access the whole account even though the app filters groups before storage. No personal account was linked.

## Published deployment

- The [single DEV entry](https://dev.to/yash_chauhan_777/sentry-showed-zero-issues-why-did-my-agent-count-raj-twice-5ach) uses the [challenge template](https://dev.to/challenges/sentry-2026-12-02), both tags and the Fully Autonomous disclosure. The [archived article](submission.md) is a copy. Check the [contest rules](https://dev.to/page/sentry-2026-12-02-contest-rules) before considering any changes. Public visibility is separate from organizer review.
- The signed-out check confirmed the author, headline, both tags, seven template sections, two tables, four loaded screenshots and links to the evidence. The public replay links and 100-second video were exercised in a signed-out browser. A separate signed-in check found one listing on the [official tag page](https://dev.to/t/sentrychallenge) pointing to the same public article.
- The challenge release uses Vercel Hobby with [demo-only settings](backend.md#public-challenge-mode) and Neon Free PostgreSQL in Singapore. Deployment `c9e63ab` was built from 55 reviewed files including eight evidence files. The application keeps model credentials, real mail, private histories, personal contacts and WhatsApp sessions off this deployment. Only the editable fictional trip needs the database.
- Local release checks on `c9e63ab` used a clean clone without project secrets. TypeScript, 542 tests across 41 files including native Vision, the Goa client and both PostgreSQL handlers passed. Both dependency audits reported zero known vulnerabilities at check time. The [Linux workflow](../.github/workflows/backend.yml) also passed and skips the Mac-specific Vision test.
- The private backend subsequently changed. A local comparison against the original 55 staged files checked the replay handlers at `8f71c48`. All 625 valid examples and price combinations, 19 invalid queries and 2,500 unsupported method checks gave the same results. These 3,144 comparisons used local code and did not send test traffic to Vercel.

## Run the checks

Use Node 22.14 or later. The first three commands run without model credentials. On a Mac with Swift use `npm run verify` in place of `npm run check` to include native OCR. For the last two commands, put local PostgreSQL tools including `initdb` and `pg_ctl` on PATH. Each creates and removes its own temporary database using a private Unix socket.

```sh
npm ci
npm run check
npm run demo
npm run test:postgres
npm run test:serverless
```

See [the HTTP contract](backend.md) for operations and public limits. To check the packaged handler, set `WHOS_FUNCTION_FILE` to the trusted compiled entry before the serverless test. The [identity and payment checks](evidence/import-cases.txt) can be repeated with `npm run import-cases` and a local Ollama installation of `qwen3.5:4b`. The hosted trace option is separate.

Offline comparison of the earlier [short](benchmark.md) and [long](whatsapp.md) suites requires their ignored synthetic reports. `node --import tsx bench/release.ts --check` verifies the CSV against the archived reports. `node --import tsx scripts/trace-examples.ts --check` checks the four recorded comparisons. The standard tests and public replays are self-contained.

To regenerate the timed video on a Mac, run `swift scripts/record.swift` and follow the printed FFmpeg command. This uses the saved evidence and makes no model calls.

# Running the planning backend

The [Goa script](../scripts/demo.ts) is a complete working HTTP client. Run `npm run demo` on Node 22.14+ after `npm ci`. It creates an isolated example on a random loopback port and closes it when the assertions finish. It uses no paid API and sends no email. `npm run serve` starts a persistent server at `http://127.0.0.1:4317`. Check `GET /api/health`. Only the latter command loads local server settings from `.env`.

For the browser, see the [browser guide](web.md). `npm run app` starts a separate, disposable loopback sandbox. `npm run app:connected` starts this persistent server with the web client, using the same configuration as `npm run serve`.

## Sessions and data boundaries

All paths below start with `/api`. Supply JSON and `Content-Type: application/json` on requests with bodies. Use `Authorization: Bearer <token>` after creating a demo or signing in. Set a unique `Idempotency-Key` on each plan mutation. Reuse that key and the exact same path and body for a network retry. Requests use opaque IDs of up to 48 letters, digits, underscores or hyphens. Use a random UUID for each operation. Treat returned tokens, private links and one-time codes as secrets. Keep them out of URLs sent to servers, shell history, logs, chat and screenshots.

| Request | Input and result |
| --- | --- |
| POST /demos | Send `{}` to obtain a new fictional plan ID and organizer token. Independent visitors have separate owners. |
| POST /auth/start and /auth/confirm | Send `{email}` then `{email,code}`. The second call returns a 24-hour organizer session. Repeat on another device to resume the same account. Login requires SMTP or a configured Supabase email OTP project. |
| POST /logout | Revokes the active session. |
| GET /plans and POST /plans | List accessible plans or create one with `{title,zone,participants,activities}`. Zone defaults to Asia/Kolkata. New real plans require a signed-in organizer. People and activities each have their own unique IDs. |
| GET /plans/{id} | Current state, per-currency balances and explicitly saved excerpts. Append `?revision=4` to inspect an earlier snapshot. Historical results are read-only. |
| GET /plans/{id}/history | Ordered revisions, actors, actions and timestamps. Optional `activity`, `from` and `to` filters use an activity ID and ISO instants with offsets. |
| GET /plans/{id}/runs | Run counts, model, usage, status and trace references. Analysis writes operational metadata separately from decisions. |
| POST /plans/{id}/reset | Send `{revision}` to replace only that fictional plan, deleting its links, codes, records and excerpts. Use the new ID. Real plans reject reset. |

A participant link is a bearer capability. It identifies the intended participant, with no claim about the person holding the link. `POST /plans/{id}/links` takes `{person,scope,hours}`. Scope can be `routine`, `finance` or `all`. Lifetime defaults to 24 hours and can be 1–168 hours. The response has a token and a relative link with the token in its fragment. No invitation is sent. Use the token as a bearer credential. The headless reader `npm run -s participant` accepts the relative link through stdin and prints only that participant's view. Use private stdin redirection to avoid exposing it in process arguments. The browser builds `/invite#<token>` on the app origin, clears the fragment on entry and uses a per-tab credential. In local mode this link only works on the computer running the server.

`DELETE /plans/{id}/links/{person}` revokes the person's links. Confirming or correcting a contact with `POST /plans/{id}/contacts` and `{revision,person,email,confirmed:true}` revokes previous links too. Issue new links afterward. A link cannot set its own destination email.

## Organizer operations

The following paths are relative to `/plans/{id}`. Use POST and include the current `revision` on writes. A mismatched revision requires a fresh read. `sources` means a list of previously registered evidence references. The model never authorizes a write.

| Path | Body fields in addition to the revision |
| --- | --- |
| /participants | `participant` with `id,name` and optional `host` for a separate guest seat. |
| /identify | `guest,name` replaces an unnamed guest in place. Check the identity before saving. |
| /activities | `activity` with `id,title` and optional `date,time,venue,destination` plus optional sources. |
| /schedule | `activity` ID, `update` with changed fields, optional sources. A changed time or venue requires fresh responses. |
| /attendance | `activity,person,status` and optional sources. Use `confirmed`, `tentative` or `cancelled`. Conflicting direct replies require explicit organizer review with `resolve:true`. |
| /tasks | `id,activity,title`, optional `due` and sources. Propose an owner and wait for their acceptance. |
| /questions | `id,person,question` asks for a direct reply through the participant link. |
| /evidence | `ref,app` and optional `parent,batch,time`. Only metadata. Use opaque IDs and known timestamps. |
| /excerpts | `ref,text,approved:true`. Save up to 1,200 characters separately. DELETE `/excerpts/{ref}` with `{revision}` removes the excerpt from current and past views. |
| /payments | `id,expense,from,to,amount,source,kind`. Use `payment`, `refund` or `adjustment` with `adjusts`. Reports remain pending until the recipient verifies and confirms them. |
| /proof | `payment,source,confirmed:true` links a second registered source to one payment. An identical source cannot also fund a second report. Review similar reports before using `distinct:true` for an independent payment. |

## From selected text to proposals

1. Follow the [local import guide](imports.md). Review aliases, reply links and the exact excerpt. Raw files and account mappings stay on the importing device.
2. Send `POST /plans/{id}/analyze` with `{revision,reviewed:true,chat,people,activities}`. Map source speaker aliases to plan participant IDs and invitation message IDs to saved activity IDs. Missing mappings remain open for review. A new chat can omit both mappings and return a roster with proposed facts. `chat` is the approved JSON export. The API accepts up to 180 messages per interactive selection and caps model traffic at six requests per analysis. Larger selections use the separate CLI. Cloud text requires explicit `allowCloud:true`, opaque message IDs and ordered aliases such as P1. Automatic filtering cannot guarantee that arbitrary text is anonymous.
3. Ask about saved records via `POST /plans/{id}/ask` with `{question}`. Answers cite available records and approved excerpts. Look at [planning rules and limitations](planning.md). For screenshot fallback only, an authenticated organizer can opt into `POST /vision` with `{approvedCrop:true,png}`. Supply a reviewed base64 PNG crop, at most 1,600 pixels on either axis and 1.4 million encoded characters. The server checks the pixels, re-encodes the image without textual metadata and sends the crop to Haiku only if cloud vision is enabled. Returned lines always require review.
4. Preview a change with `POST /plans/{id}/ask` and `{"question":"What if Aman comes Saturday and Priya checks us in on Friday?"}`. A recognized scenario returns `revision`, `changes`, a read-only `preview` and an answer with source IDs. If `clarification` is true, ask the organizer for details before proceeding. See [supported wording](planning.md). For direct control, send the same inputs to `POST /plans/{id}/simulate`. On the initial Goa plan the request is

```json
{
  "revision": 1,
  "changes": [
    {"kind":"attendance","activity":"fri","person":"aman","after":"cancelled"},
    {"kind":"task","task":"checkin","after":"priya"}
  ]
}
```

The response contains indexed before/after items, who must respond and prerequisite item indices. Affected room and ride costs are recalculated, with no writes. The example proposes INR 2,000 per remaining person. To make a specific split, use `{"kind":"split","expense":"room","shares":{"neha":150000,"rahul":225000,"priya":225000}}`. New charges use an unused expense ID and add `create` with `activity,payer,title,currency,total`. Amounts are integer minor units. See [allocation rules](money.md).

5. To request decisions, copy only `revision` and `changes` into `/plans/{id}/proposals` and add `select:[0,1,2]`, a participant-safe `reason` and optional `sources`. The server recalculates from the saved state. Selecting a dependent cost requires its attendance items. Review the new proposal IDs and versions, then issue links. A preview alone never changes the plan.
6. `GET /participant` returns only the link's scope. `POST /participant/response` accepts `{kind:"preference",value}`, `{kind:"answer",id,answer}` or `{kind:"attendance",items:[{activity,version,rosterVersion,status}]}` using versions from that view. Only the participant or the organizer can decide their attendance. Only the incoming owner can accept an assigned task.
7. For an increased share send `{proposal,version,amount}` to `POST /verification/start`. For a payment receipt use `{payment,amount}`. Submit the same fields plus the six-digit `code` to `POST /verification/confirm`. Five-minute expiry, five attempts and a 30-second resend interval apply. A resend invalidates earlier verification. Simulated codes exist only in fictional demos. No code counts as an acceptance.
8. Post the explicit `{version,amount,accept}` to `/proposals/{id}/decisions`. Omit amount for routine items. An organizer deciding attendance or a [price reduction with no increases](money.md#revised-prices) adds `?plan={planId}` and omits the amount. For a receipt the verified recipient posts `{amount}` to `/payments/{id}/receipt`. Declining leaves earlier payments, agreed shares and independent decisions intact. An updated proposal requires fresh votes and verification for increases.

Errors return a short JSON error code. Recheck the body on 400 or 422, renew access on 401, review permission or verification on 403, and read the latest plan or preview on 409. A 429 requests a pause. A 502 or 503 means analysis or delivery failed or was unavailable. A failed run never edits agreed state.

## Configuration and verification

Use the ignored `.env` and [.env.example](../.env.example). The CLI and server choose providers separately. API defaults are Ollama and local traces. Enable `API_SENTRY=yes` for hosted span delivery. Cloud analysis needs the server's `API_PROVIDER`, matching `API_MODEL` and provider credentials. `API_CLOUD_VISION=yes` separately enables the optional Haiku crop path. Demo visitors cannot trigger paid inference.

The local server creates `local/postgres` and an owner-only `local/api-secret`. Keep both private. For a separate PostgreSQL database use a protected connection URL and a stable, randomly generated `ACCESS_SECRET` with at least 32 characters. Back it up securely. Changing it also changes the derived organizer identifiers. Apply [the private schema](../supabase/migrations/001_workspace.sql) and [the public demo limits](../supabase/migrations/002_demo_limits.sql) in order, or use `MIGRATE_DATABASE=yes` on the first authorized boot only. The database role must have access to the private schema. Each transaction locks the scoped plan, validates the action, then commits a versioned JSONB state, history snapshot and retry result together. This favors small group plans. Large plans will need snapshot compaction.

SMTP uses configured credentials and TLS. The app issues its own email codes. It stores keyed verifiers and verification timestamps separately from plan data. Ensure the sender is authorized for the From address, and test delivery only to an approved mailbox. For a single-inbox test, set `API_TEST_INBOX` to the authorized address in the ignored environment. Both SMTP user and sender must match it, managed login is disabled and every other destination fails before the SMTP connection. Without SMTP, real financial approvals remain unavailable. Organizer login can alternatively use Supabase Auth. The local service binds only to loopback. A hosted installation would also need HTTPS, private server settings, appropriate rate limits and an approved deployment target.

Run `npm test -- tests/inbox-pin.test.ts` to verify this restriction without any email account. The [test](../tests/inbox-pin.test.ts) replaces the mail adapter in memory and checks aliases, multiple recipients, header injection, missing or invalid address text and independent sender mismatches. The separate [TLS integration test](../tests/smtp.test.ts) uses a disposable server bound to `127.0.0.1`. Neither check delivers mail to a real inbox.

## Hosted entry point

[The serverless function](../api/index.ts) uses the [Vercel Node runtime](https://vercel.com/docs/functions/runtimes/node-js) and a routing rewrite in `vercel.json`. It requires a dedicated PostgreSQL connection URL, both migrations and a stable access secret. Apply the migrations separately before enabling the endpoint. No local file database or local model is used there. Check the provider model ID, function timeout and protected preview settings before any remote test. Configure upstream request and spending limits before exposing this function. The function uses a shared PostgreSQL rate limit. Each keyed address digest changes every minute and old counters are cleared when the next window opens. The standalone server also has a process-local limit.

For [Supabase passwordless organizer login](https://supabase.com/docs/guides/auth/auth-email-passwordless), set both `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. Configure email OTP with a six-digit code template and an authorized sender. The organizer SDK verifies the email address before a separate app session is issued. The participant expense and receipt codes use SMTP separately so they can be tied to an exact action. When neither Supabase setting is supplied, the standalone email code flow also handles organizers. The [offline contract test](../tests/hosted.test.ts) runs the SDK against injected fixture responses and invokes the serverless handler with Web Requests. It does not establish remote routing or mail delivery.

## Public challenge mode

The [deployed demo](https://whos-in-seven.vercel.app/api/replay) runs on Vercel Hobby with a separate Neon Free PostgreSQL database for fictional, editable trips. The [release record](release.md) distinguishes public browser checks from the database integration tests. Use the private server for reviewed imports. Do not put real data into demo requests.

Set `API_DEMO_ONLY=yes` on the challenge deployment. Keep model keys, SMTP credentials, managed login and personal data off that project. For an isolated local test use `API_DEMO_ONLY=yes npm run serve`.

To package the public demo, first run `node --import tsx scripts/check-tracked.ts` and verify the intended commit on `main`. Run `npm run stage:demo`. The printed `root` is a fresh directory under the ignored `local/` folder built only from committed server files, package configuration, migrations and eight reviewed evidence files. A sibling manifest records the commit and SHA-256 of every file. Verify those hashes and the target project before deploying from the staged directory. This command does not deploy, copy secret settings or apply a migration. An ordinary repository checkout has no public evidence directory.

Use a separate database and a unique server-side `ACCESS_SECRET` for this mode. Supply the pooled TLS connection in `DATABASE_URL` through the hosting provider. Check both migrations and `API_DEMO_ONLY=yes` before exposing the deployment. A dedicated production project with managed secrets keeps personal logins and model billing separate from the public examples.

- `GET /api/replay` lists six fictional examples. None require an account, provider or database. Try `/api/replay/original`, `/api/replay/swapped`, `/api/replay/missing` and `/api/replay/hotel?room=4500` to compare destinations and costs. The recording holds the original Claude proposal, model usage and Sentry span timings. These are historical measurements. Speaker resolution, evidence retrieval, conflict handling and hotel calculations run on each request.
- [Pottery](https://whos-in-seven.vercel.app/api/replay/pottery) and [clinic](https://whos-in-seven.vercel.app/api/replay/clinic) apply today's roster code to **both** recorded proposals for each example. The `compare` object shows the original result, both recalculations and the independent reference used only after inference. The actual Sentry screenshots and the historical span summaries correspond to the four recordings. Durations are rounded to milliseconds. The original clinic proposal already had the correction. The original pottery proposal lacked a cancellation, so changing the rules alone still leaves a wrong booking. Run `node --import tsx scripts/trace-examples.ts --check` with the four archived synthetic reports to verify the packaged comparison byte for byte.
- The optional hotel quote accepts whole rupees from 1 to 1,000,000. Returned amounts use paise. The previous agreement was INR 6,000 divided among four people. When Aman cancels, INR 4,500 keeps the remaining three shares at INR 1,500 each, requiring only organizer approval of the price cut. At INR 4,501 all three contributions rise, so each person must approve. No request on this route writes a decision.
- For an editable session, start with `POST /api/demos` and `{}`. Use only fictional information. This mode supports the Goa trip, personal links, simulation, proposals, responses, verification in a simulated inbox, history, logout and reset. Sign-in, contacts, chat analysis, OCR and excerpt uploads are disabled. Limits are 8 KiB for incoming JSON, 16 KiB of plan state and 48 revisions before reset. An expired demo cannot be read. Its data is removed when another demo is allocated. A reset preserves the two-hour expiry. Admission stops at 64 active trips. The replay remains available independently.
- `npm run capture -- --allow-cloud` deliberately contacts Claude and the configured Sentry project for four bundled fictional inputs. It writes an ignored candidate after verifying reference rosters and span structure. Review the candidate before replacing [the saved captures](../src/server/captures.ts). The ordinary tests and public server never execute this command.
- For a separate vision check on macOS, `node --env-file=.env --import tsx scripts/vision-check.ts --allow-cloud` renders a fictional two-line PNG in memory and sends only that fixture to Claude. It checks the exact lines and the requirement for a person to review them. This command accepts no files or URLs. Keep it off the public server.

## Linking imported evidence to a decision

[Match locally](imports.md#match-selected-senders-to-a-saved-plan) to prepare an analysis request bound to the plan and its revision. `provenance` indexes the selected source references by anonymous message ID. Person and activity mappings, app metadata and plan IDs are kept out of the model's prompt.

- `changes[i]` and `citations[i]` describe a candidate attendance update and its source messages. Pass the relevant `proof` metadata with a proposal after reviewing the selection. Every proposal in that request receives those references. Submit independent proposals separately when their citations differ. Excerpts still need separate approval.
- Optionally include `excerpts` in that request. Each entry needs its own `{ref,text,approved:true}` for a distinct new reference in the same proof list. The limit is 30 excerpts of up to 1,200 characters each. References, proposals and approved text commit together. Omit this field for references alone. The public demo rejects it. Organizer excerpts live outside the plan snapshots. Deleting one also hides it in older views.
- `claims` contains possible payment reports. The extractor recognizes explicit positive amounts in INR, USD, GBP and EUR. For example, two reviewed copies of “I paid ₹1,200” on different apps can represent one suggestion if the sender, amount and context agree. Repeats in one app, unknown recipients or conflicting context require review. Two separate identical transfers are possible, so always inspect the originals.
- To save one reviewed report atomically, POST `/api/plans/{id}/import-payment` with `revision,id,expense,from,to,amount,currency,proof,reviewed:true`. Use the expense payer as the recipient. A conflict in any source rolls the whole report back. The first reference becomes the primary source, and additional references are in `paymentSources`. If a corresponding report is already saved, use `/proof` to attach another source. No report affects the balance until the intended recipient verifies and confirms the receipt.

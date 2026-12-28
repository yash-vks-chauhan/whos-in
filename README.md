# Who’s In?

Who needs a cab and who’s coming to dinner? Neha and Aman each reply “Me”. Change only the reply links and the headcounts stay the same, but the **people switch places**. Remove the links and neither answer is enough to book a seat.

Who’s In? turns a selected conversation into a **plan for human review**. The organizer can check who changed their mind, inspect a reply, ask a follow-up or try a different split. Participants get individual links. The bill stays unchanged until everyone paying more approves their own increase.

**Publication on hold.** The original DEV article was deleted. [Watch the 100-second backend video](https://whos-in-seven.vercel.app/evidence/whos-in.mp4) · [Try the public API](https://whos-in-seven.vercel.app/api/replay)

Open the [pottery case](https://whos-in-seven.vercel.app/api/replay/pottery) and the [clinic case](https://whos-in-seven.vercel.app/api/replay/clinic) in a browser. Look at `compare` in each JSON response. Replaying the old model proposal through today's rules fixes the clinic booking. Pottery needs a corrected proposal too. The public demo uses recorded model responses and reruns the planning rules on fictional data. It cannot send mail or process a personal chat.

## Start with the Goa trip

Use Node.js 22.14 or later. Open the [local planner](http://127.0.0.1:4321/) after running these commands.

```sh
npm ci
npm run app
```

Choose **Open the sample trip** and click **Review changes** on the fictional Goa trip. Aman's Friday cancellation raises the other guests' proposed shares from ₹1,500 to ₹2,000. Review the source message, change the room total and check who needs to approve. Use **Invite** to try the experience from a participant's phone-sized view. Open [Trace lab](http://127.0.0.1:4321/trace) for the recorded Sentry examples and interactive comparisons.

The default app binds to this computer, uses a disposable database and simulates verification. It ignores the project's `.env`. The sample needs no API key. Analyzing your own selection separately requires local Ollama with `qwen3.5:4b`. Read the [browser guide](docs/web.md) before importing messages, enabling accounts or using persistent storage. The hosted API linked above runs separately and does not serve this frontend.

## Run the backend checks

For a full group export, follow the [private history workflow](docs/history.md). It covers up to 20,000 records per draft, reuses verified local model results across retries, and prepares reviewed proposals for the backend.

After installing dependencies, run these commands from the repository root. The last command reads local server settings.

```sh
npm run check
npm run demo
npm run serve
```

The demo asks “What if Aman comes Saturday and Priya checks us in on Friday?” It compares the answer with a structured preview and checks that the plan stays unchanged. It then tests a cancellation, an accepted task, a decline, fresh verification, concurrent final votes and an identical retry. The demo uses disposable PGlite and a simulated inbox. No messages are sent. The separate server listens on the loopback interface and keeps its own database across restarts.

- Local copies of the [video](docs/evidence/whos-in.mp4), [text transcript](docs/evidence/demo-transcript.txt) and [archived draft](docs/submission.md) are included.
- [Sync selected WhatsApp groups](docs/whatsapp-sync.md) with `npm run whatsapp:sync` or `WhatsApp Sync.command` on Mac. Pair a test account locally and type `select CODE` for each group. New text is collected while the command runs. Review the account access and unofficial client risks before pairing.
- [Add selected WhatsApp messages on a Mac](docs/imports.md#add-whatsapp-messages-without-re-exporting). Copy a block with sender names and timestamps, open `Import WhatsApp.command` and reuse a group code for later replies.
- [Prepare and anonymize a chat locally](docs/imports.md) from WhatsApp, Telegram, Instagram, Messenger, pasted messages or a screenshot.
- [Run the backend and inspect the HTTP contract](docs/backend.md). See [grounded answers](docs/planning.md) and [money rules](docs/money.md).
- [Check the release evidence and outstanding external checks](docs/release.md).

The fictional [five-message hotel chat](examples/hinglish.json) exercises all six tools when mapped to the Goa plan. With Ollama installed, use `npm run smoke -- --provider ollama --model qwen3.5:4b --local-trace`. This checks the proposed split without writing to the plan.

## What the traces caught

Try `npm test -- tests/regressions.test.ts --reporter=verbose` after installation. It replays [four archived agent failures](docs/resilience.md) locally. One dorm booking moved to a different day after 640 unrelated messages. The total was still two beds, but the original roster had both people on Friday. The test checks the corrected night for each person. It needs no credentials.

The [original release evaluation](docs/accuracy.md) covers 197 fictional conversations. Claude Haiku 5.5 matched all 197 on two passes. Five mismatches in a preceding 100-case run had each left the total seat count unchanged. The [494-trace ledger](docs/evidence/accuracy.csv) includes both complete runs and that earlier baseline. The [follow-up ledger](docs/evidence/resilience.csv) adds 36 stress cases and includes the failures that led to further changes. Private history coverage is measured separately and does not establish accuracy.

The [long WhatsApp benchmark](docs/whatsapp.md) adds 1,800 synthetic messages in five group conversations. The original app rejected them at import. Lifting only the size limits yielded two exact matches and one failed extraction. The revised agent passed all five chats twice in live runs, including a 607-message relay group.

Raj moved from Saturday pottery to Sunday. The original agent counted him on both days, marked the plan resolved and finished with zero SDK errors. The benchmark recorded one extra seat on the root span. The revised agent uses the same message to cancel Saturday and confirm Sunday.

With Claude Haiku 5.5, the original agent matched **11/36** reference rosters and **12/36** on a repeat. The revised agent matched **36/36 twice**. Six additional chats exposed ten unnecessary follow-ups in the original version. See the [Sentry comparison, caveats and reproduction steps](docs/benchmark.md) and [per-case results](docs/benchmark-results.csv). All 42 chats were synthetic.

## Run locally

Use Node.js 22.14 or newer and npm. The model-free checks exercise the provider protocols with mocked responses and the real Sentry SDK with local transports.

```sh
npm ci
npm run check
```

Start [Ollama](https://ollama.com/download) locally on port 11434 and pull the model once. The built-in examples are synthetic.

```sh
ollama pull qwen3.5:4b
npm run plan -- original --provider ollama --model qwen3.5:4b --local-trace
npm run plan -- swapped --provider ollama --model qwen3.5:4b --local-trace
npm run plan -- missing --provider ollama --model qwen3.5:4b --local-trace
npm run evaluate -- --provider ollama --model qwen3.5:4b --local-trace
```

Add `--json` and use `npm run -s` for machine-readable output. To evaluate one case, put its name after the first `--` in the evaluation command. The evaluator checks names, statuses, guest counts, totals and review reasons alongside the trace structure and token totals. It exits nonzero on a mismatch. See [hosted Sentry verification, local results and debugging notes](docs/phase-1.md).

## Run with Claude

If you have no `.env`, make a copy with `cp -n .env.example .env`. Put a direct [Anthropic API key](https://platform.claude.com/settings/keys) in `ANTHROPIC_API_KEY` in that file. The same key can select either [Claude model](https://platform.claude.com/docs/en/models/overview) if your account has access. Start with Haiku and compare Sonnet on the same example. Each successful short plan makes two model requests. A full six-case evaluation makes twelve. Cloud usage can incur charges.

```sh
npm run plan -- missing --provider anthropic --model claude-haiku-5-5 --local-trace
npm run plan -- missing --provider anthropic --model claude-sonnet-5-6 --local-trace
```

Set `PROVIDER=anthropic` to use Haiku by default. For OpenAI, set `OPENAI_API_KEY` and use `--provider openai`. A configured `MODEL` applies across providers, so leave it unset when switching between defaults. Shell environment variables take precedence over `.env`. The CLI flags override both.

## Read a WhatsApp text export

Save a selected, reviewed text export without media in the ignored `local/` folder. Exports from Android and iPhone in the main phone languages can be read. An example for local inference is below.

```sh
npm run plan -- local/chat.txt --provider ollama --model qwen3.5:4b --local-trace
```

For the included synthetic relay with hosted tracing, configure Claude and Sentry, then run `npm run bench -- --long --live --run my-relay --only relay`. This makes paid requests. Use a fresh run name on each attempt. Run `npm run bench -- --long` without `--live` to validate the five cases offline.

For longer chats each extraction call gets the whole selected text with an assigned range of messages. Several calls, retries and focused checks may be required. Local runs use a fixed 8,192-token context and refuse a chat that does not fit. For a hosted model, check the context size and cost before using a long file. The parser preserves order and multiline text. It cannot recover missing reply links or separate identical display names in plain text. Use JSON when you have this context.

## Use your own excerpt

Save chronological messages in the ignored `local/` directory, for example `local/chat.json`.

```json
{
  "messages": [
    { "id": "q1", "author": "Rahul", "text": "Who needs a cab?" },
    { "id": "r1", "author": "Neha", "participantId": "n1", "text": "Me", "replyTo": "q1" }
  ]
}
```

```sh
npm run plan -- local/chat.json --provider ollama --model qwen3.5:4b --local-trace
```

- Select 1–1,000 messages, up to 1,200 characters each and 80,000 total. Use unique message IDs and preserve the original order. IDs use letters, digits, underscores or hyphens, up to 48 characters.
- Keep `replyTo` when available. An absent parent triggers review. Self-references and forward links are invalid. A display name is the identity fallback. Supply stable, distinct `participantId` values consistently when names overlap.
- For Claude or OpenAI, a custom file requires `--allow-cloud`. Only use excerpts you have permission to share. Author fields become aliases, but the model receives message text, message IDs and quoted parent text. Remove identifying content yourself. Keep CLI output private because it includes names.
- `--local-trace` controls Sentry only. For private local inference, use a locally installed Ollama model. Keep personal data out of the tracked `examples/` directory.

## Read the trace

Without a DSN, the real Sentry Node SDK serializes spans into a local transport and the CLI prints the trace summary. Local trace IDs have no corresponding Sentry dashboard entry.

For hosted tracing, add the dedicated project’s [public DSN](https://docs.sentry.io/concepts/key-terms/dsn-explainer/) to `SENTRY_DSN` in `.env`. Run `npm run evaluate -- missing --provider anthropic --model claude-haiku-5-5` with a Claude API key, or `npm run evaluate -- missing --provider ollama --model qwen3.5:4b` with the local model installed. Look up the printed trace ID in the project’s [Agents view](https://docs.sentry.io/product/agents/getting-started/). Verify the spans in Sentry before using them as submission evidence. A successful transport response alone does not establish dashboard visibility.

Each successful short run produces a parent `gen_ai.invoke_agent` span and five children using [manual instrumentation](https://docs.sentry.io/platforms/javascript/guides/node/agent-tracing/manual-instrumentation/). Longer runs include one model span per extraction, retry and focused review.

| Step | What to inspect |
| --- | --- |
| Model call 1 | The model requests the single permitted evidence lookup. |
| `resolve_identity` | Local speaker aliases keep names out of the author fields sent to the model. |
| `retrieve_evidence` | Compare `plan.messages` with `plan.linked`. |
| Model call 2 | The model proposes activities and RSVP changes. Both calls record duration and actual input/output token usage. |
| `detect_conflicts` | Compare `plan.model_claims`, `plan.missing_link`, `plan.tentative` and `plan.confirmed`. |

The root reports the outcome and counts of activities and questions. The SDK configuration excludes model inputs, outputs, tool payloads and exception events. The trace includes operational metadata such as model names and counters. A failed trace flush gives the plan command exit code 2.

## Limits

The agent can miss activities or misinterpret free text. A missing link can only be flagged when ambiguity is detectable. Guest counts depend on the model’s interpretation. The CLI checks the source order and references, then leaves decisions with the organizer. The synthetic cases measure specific regressions. Accuracy on real groups remains unknown. Use selected files and excerpts or opt in to the separate [WhatsApp QR command](docs/whatsapp-sync.md). The ledger records payment reports and confirmed receipts. Neither the planner nor the sync worker sends messages or transfers money.

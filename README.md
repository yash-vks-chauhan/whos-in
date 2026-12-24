# Who’s In?

Who needs a cab and who’s coming to dinner? Neha and Aman each reply “Me”. Change only the reply links and the headcounts stay the same, but the **people switch places**. Remove the links and neither answer is enough to book a seat.

Who’s In? is a command-line planning agent that reconstructs attendance from a selected conversation. It returns a **preview for human review** with source message IDs, changes of mind, unnamed guests and clarification questions. This first phase covers the agent and Sentry tracing. It has no frontend, messaging account access, persistent bookings or outbound messages.

## Run locally

Use Node.js 22.14 or newer and npm. The model-free checks exercise the provider protocols with mocked responses and the real Sentry SDK with local transports.

```sh
npm ci
npm run check
```

Start [Ollama](https://ollama.com/download) locally on port 11434 and pull the model once. The built-in examples are synthetic.

```sh
ollama pull qwen3.5:4b
npm run plan -- original --local-trace
npm run plan -- swapped --local-trace
npm run plan -- missing --local-trace
npm run evaluate -- --local-trace
```

Use `npm run -s plan -- goa --json --local-trace` for machine-readable output. Run a single evaluation with `npm run evaluate -- maybe --local-trace`. The evaluator checks names, statuses, guest counts, totals and review reasons alongside the trace structure and token totals. It exits nonzero on a mismatch. See [local results and debugging notes](docs/phase-1.md).

## Run with Claude

If you have no `.env`, make a copy with `cp -n .env.example .env`. Put a direct [Anthropic API key](https://platform.claude.com/settings/keys) in `ANTHROPIC_API_KEY` in that file. The same key can select either [Claude model](https://platform.claude.com/docs/en/models/overview) if your account has access. Start with Haiku and compare Sonnet on the same example. Each successful plan makes two model requests. A full six-case evaluation makes twelve. Cloud usage can incur charges.

```sh
npm run plan -- missing --provider anthropic --model claude-haiku-5-5 --local-trace
npm run plan -- missing --provider anthropic --model claude-sonnet-5-6 --local-trace
```

Set `PROVIDER=anthropic` to use Haiku by default. For OpenAI, set `OPENAI_API_KEY` and use `--provider openai`. A configured `MODEL` applies across providers, so leave it unset when switching between defaults. Shell environment variables take precedence over `.env`. The CLI flags override both.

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

- Select 1–80 messages, up to 1,200 characters each and 12,000 total. Use unique message IDs and preserve the original order. IDs use letters, digits, underscores or hyphens, up to 48 characters.
- Keep `replyTo` when available. An absent parent triggers review. Self-references and forward links are invalid. A display name is the identity fallback. Supply stable, distinct `participantId` values consistently when names overlap.
- For Claude or OpenAI, a custom file requires `--allow-cloud`. Only use excerpts you have permission to share. Author fields become aliases, but the model receives message text, message IDs and quoted parent text. Remove identifying content yourself. Keep CLI output private because it includes names.
- `--local-trace` controls Sentry only. For private local inference, use a locally installed Ollama model. Keep personal data out of the tracked `examples/` directory.

## Read the trace

Without a DSN, the real Sentry Node SDK serializes spans into a local transport and the CLI prints the trace summary. Local trace IDs have no corresponding Sentry dashboard entry.

For hosted tracing, add the dedicated project’s [public DSN](https://docs.sentry.io/concepts/key-terms/dsn-explainer/) to `SENTRY_DSN` in `.env`. Run `npm run plan -- missing --provider ollama` with the local model installed. Look up the printed trace ID in the project’s [Agents view](https://docs.sentry.io/product/agents/getting-started/). Verify the spans in Sentry before using them as submission evidence. A successful transport response alone does not establish dashboard visibility.

Each successful run produces a parent `gen_ai.invoke_agent` span and five children using [manual instrumentation](https://docs.sentry.io/platforms/javascript/guides/node/agent-tracing/manual-instrumentation/).

| Step | What to inspect |
| --- | --- |
| Model call 1 | The model requests the single permitted evidence lookup. |
| `resolve_identity` | Local speaker aliases keep names out of the author fields sent to the model. |
| `retrieve_evidence` | Compare `plan.messages` with `plan.linked`. |
| Model call 2 | The model proposes activities and RSVP changes. Both calls record duration and actual input/output token usage. |
| `detect_conflicts` | Compare `plan.model_claims`, `plan.missing_link`, `plan.tentative` and `plan.confirmed`. |

The root reports the outcome and counts of activities and questions. The SDK configuration excludes model inputs, outputs, tool payloads and exception events. The trace includes operational metadata such as model names and counters. A failed trace flush gives the plan command exit code 2.

## Limits

The agent can miss activities or misinterpret free text. A missing link can only be flagged when ambiguity is detectable. Guest counts depend on the model’s interpretation. The CLI checks the source order and references, then leaves decisions with the organizer. The six examples are regression checks, not a general accuracy estimate. Native chat exports, screenshots, approvals and payments are outside this phase.

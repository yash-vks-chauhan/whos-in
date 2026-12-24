# Phase 1 evaluation

The [42-chat benchmark](benchmark.md) compares the original and revised agent using the same hosted model. This page records the earlier setup checks.

## Hosted Sentry verification with Claude Haiku 5.5

On 24 December 2026, a live run of [missing](../examples/missing.json) with Claude Haiku 5.5 passed the roster and trace checks. We matched the CLI trace ID to the hosted trace in Sentry’s Agents view, then checked Agent Activity and the tool attributes. The `evaluation` environment showed six spans, zero issues and a root duration of 4.08 seconds. Sentry estimated $0.000412 for this run. That estimate is separate from a provider invoice.

| Step | Input tokens | Output tokens | Duration |
| --- | ---: | ---: | ---: |
| Request the evidence lookup | 941 | 11 | 1.67 s |
| Interpret the four messages | 1,466 | 331 | 2.40 s |
| **Both Haiku calls** | **2,407** | **342** | **4.07 s** |

The other three children were `resolve_identity`, `retrieve_evidence` and `detect_conflicts`. The last tool recorded two missing links, two unclear model responses and zero confirmations. The agent asked two clarification questions. Haiku recognized the ambiguity itself in this run. The incorrect guesses described below came from a different, local model.

To reproduce with a configured project DSN and Anthropic key, run `npm run evaluate -- missing --provider anthropic --model claude-haiku-5-5`. This sends two paid model requests on a successful run. Open the resulting trace in Sentry and select **Agent Activity → Timeline → detect_conflicts → Attributes**. Search for `plan` to see the counters. The project keeps the DSN, local run reports and original dashboard screenshots out of Git.

## Local Ollama evaluation

Six synthetic cases ran sequentially with Ollama `qwen3.5:4b`, Node 22.24.0 and `@sentry/node` 11.29.0. The first roster check passed five cases. After the tentative reply fix, two consecutive full evaluations passed all six cases and their trace checks. This is a small regression suite, with no claim about general accuracy.

## Two ways an organizer can get the wrong answer

**The right headcount can hide the wrong passenger.** [Original](../examples/original.json) and [swapped](../examples/swapped.json) use the same messages. Only the two reply links move. Both runs give one cab rider and one dinner attendee. The [evaluator](../src/score.ts) checks who went where, so reversing those two names fails the case.

**Removing context made the model guess.** In [missing](../examples/missing.json), the lookup span recorded four messages and zero reply links. The model still proposed two confirmations. The conflict check recorded `plan.model_claims=2`, `plan.missing_link=2` and `plan.confirmed=0`. An organizer sees two questions before booking anything. The check also considers earlier question marks in the conversation in case the model overlooked an invitation.

## What changed after the first run

In [maybe](../examples/maybe.json), Aman answered the bowling invitation with “Maybe, will let you know”. The model identified the invitation but marked his answer unclear. The first implementation asked which activity he meant. That was the wrong question.

The [roster check](../src/roster.ts) now recognizes expressions of uncertainty at the start of a reply when its original link matches the proposed invitation. On the rerun the model still returned one unclear answer. The tool recorded one tentative attendee and one confirmed attendee. The agent kept Aman on the list without adding him to the headcount or asking for the activity again. See the [regression cases](../tests/roster.test.ts).

## Last full local evaluation

Run `npm run -s evaluate -- --provider ollama --model qwen3.5:4b --local-trace --json` from the project root. The numbers below are from one complete run. Duration is the root agent span, excluding CLI startup and the final flush.

| Example | Result | Input tokens | Output tokens | Duration (ms) |
| --- | --- | ---: | ---: | ---: |
| original | Neha in cab, Aman at dinner | 958 | 167 | 14,499 |
| swapped | Aman in cab, Neha at dinner | 958 | 167 | 10,299 |
| missing | Neither assigned, two questions | 925 | 167 | 10,081 |
| goa | Cab cancelled, dinner for two, guest name pending | 1,001 | 250 | 14,234 |
| maybe | Aman tentative, Neha confirmed | 950 | 146 | 9,288 |
| hinglish | Friday cancelled, Saturday confirmed | 1,017 | 207 | 12,275 |
| **Total** | **6/6 passed** | **5,809** | **1,104** | **70,676** |

The SDK captured six root spans, twelve model calls and eighteen tool executions. Each trace check verifies the parent links, tool names, statuses, token totals and transport completion. The model ran locally, so this run incurred no hosted inference fee. Hardware and electricity costs were not measured.

## Scope of the evidence

All six Ollama traces used the local transport. The separate hosted Haiku run verified end-to-end tracing on one synthetic case. The subsequent [hosted comparison](benchmark.md) used Haiku throughout and evaluated the roster, evidence and clarification requests for each chat.

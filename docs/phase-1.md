# Phase 1 local evaluation

Six synthetic cases ran sequentially with Ollama `qwen3.5:4b`, Node 22.24.0 and `@sentry/node` 11.29.0. The first roster check passed five cases. After the tentative reply fix, two consecutive full evaluations passed all six cases and their trace checks. This is a small regression suite, with no claim about general accuracy.

## Two ways an organizer can get the wrong answer

**The right headcount can hide the wrong passenger.** [Original](../examples/original.json) and [swapped](../examples/swapped.json) use the same messages. Only the two reply links move. Both runs give one cab rider and one dinner attendee. The [evaluator](../src/score.ts) checks who went where, so reversing those two names fails the case.

**Removing context made the model guess.** In [missing](../examples/missing.json), the lookup span recorded four messages and zero reply links. The model still proposed two confirmations. The conflict check recorded `plan.model_claims=2`, `plan.missing_link=2` and `plan.confirmed=0`. An organizer sees two questions before booking anything. The check also considers earlier question marks in the conversation in case the model overlooked an invitation.

## What changed after the first run

In [maybe](../examples/maybe.json), Aman answered the bowling invitation with “Maybe, will let you know”. The model identified the invitation but marked his answer unclear. The first implementation asked which activity he meant. That was the wrong question.

The [roster check](../src/roster.ts) now recognizes expressions of uncertainty at the start of a reply when its original link matches the proposed invitation. On the rerun the model still returned one unclear answer. The tool recorded one tentative attendee and one confirmed attendee. The agent kept Aman on the list without adding him to the headcount or asking for the activity again. See the [regression cases](../tests/roster.test.ts).

## Last full evaluation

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

## Verification still needed

All six traces used the local transport. To collect hosted evidence, configure a project DSN, repeat the synthetic cases without `--local-trace` and confirm their trace IDs and usage in Sentry. Save screenshots from the hosted project. Keep any future model comparisons separate from this local run. The Claude and OpenAI adapters have automated tests with simulated API responses.

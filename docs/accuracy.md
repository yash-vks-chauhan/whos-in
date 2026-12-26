# How accurate is Who’s In?

On 26 December 2026, two live Claude Haiku 5.5 evaluations each matched all **197 fictional conversations** (2,850 messages per pass). These are repeated tests of the same cases. We have no independently labelled accuracy figure for private chats or for OCR.

[Download the run ledger](evidence/accuracy.csv) · [See the original pottery and clinic investigation](benchmark.md) · [See the 607-message failure](whatsapp.md)

Later repetitions exposed mistakes in a citation and an empty activity. The [follow-up](resilience.md) keeps these results separate, adds 36 difficult conversations and shows how to replay four saved failures without API credentials.

## One wrong booking can hide in a correct total

For each invitation we check the exact responding person through the decisive message ID, final status, additional guests, total seats, and the source and reason behind each request for clarification. We also check that the activity actually exists. Getting the total right does not earn a pass if a different person took the seat. Wording and invitation labels are outside this metric. A score of one in the CSV means the whole conversation matched.

The first 100-case run added or lost **zero seats**, yet five conversations failed. Four had a wrong clarification decision. In the fifth the model dropped the tent reservation after the sole respondent cancelled. The reference had a real invitation with zero remaining seats, while the predicted roster omitted it.

| Case | What failed | What changed |
| --- | --- | --- |
| `revision-tent` | Neither invitation nor cancellation survived. | Treat shared equipment as reservable. Recheck an empty result if linked replies indicate a reservation. Keep an empty activity after the final cancellation. |
| `revision-board`, `revision-sprint` | A sign-off or a future wish opened a needless question. | Keep the existing decision when the later message simply closes the exchange. |
| `list-bullet`, `list-redact` | A pasted list disappeared without prompting a person to check it. | Recognize the list format independently of the model. Request clarification and never give every name to the sender as a guest. |

In the baseline, 19 of 21 required questions were retained and two extra ones were asked. The revised development pass kept all 21 and asked no extras. The automation prepares suggestions. A matching answer does not give the model authority to confirm a person or increase an expense.

## How the test was split

The 150 short cases and answer keys were committed in `0edf010` before the first model evaluation. Of these, 100 were available for debugging and 50 were kept out of tuning until the fixes were made. All are authored examples, including Hinglish, uncertain replies, shared lists, polls and non-planning conversation. They are not a random sample of real groups. The original 36, six follow-up examples and five long histories are regression suites.

The 50 reserved chats contained 44 invitations, 53 confirmed decisions, 26 cancellations, 11 tentative decisions, 10 extra guests and 17 required questions. The first evaluation of those 50 matched all 90 decisive sources and all 17 questions. Later repeats are regression checks.

| Suite | Chats | Messages | Earlier baseline | Revised | Release repeat | Repeat median / p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Development | 100 | 349 | 95 | 100 | 100 | 2.702 / 4.245 s |
| Reserved | 50 | 202 | — | 50 | 50 | 2.726 / 3.540 s |
| Original | 36 | 420 | — | 36 | 36 | 4.154 / 9.095 s |
| Follow-up | 6 | 79 | — | 6 | 6 | 4.422 / 5.826 s |
| Long | 5 | 1,800 | — | 5 | 5 | 18.570 / 37.134 s |

A dash means that suite was not part of the 100-case baseline. The [earlier 36-case baseline](benchmark.md) predates these experiments. Median and p95 use nearest rank on the root span duration. The p95 of five long chats is the maximum of those five. Startup and final trace delivery are outside the root span.

| Checkpoint | Exact | Traces | Model calls | Tool calls | Spans | Input | Output | Estimated model cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `0edf010` | 95/100 | 100 | 200 | 300 | 600 | 236,273 | 27,913 | $0.037584 |
| `60a2bf4` | 197/197 | 197 | 401 | 591 | 1,189 | 631,267 | 119,407 | $0.122830 |
| `3dde26c` | 197/197 | 197 | 401 | 591 | 1,189 | 631,511 | 115,875 | $0.121089 |

The last repeat used one worker. The earlier runs included concurrent workers. The timing difference cannot be attributed to a single code change. These checkpoints identify the evaluated code. Later changes to the local Ollama transport, demo and documentation are outside this experiment.

The [published Haiku 5.5 rates](https://platform.claude.com/docs/en/about-claude/pricing) used here are $0.10 per million input tokens and $0.50 per million output tokens. Each individual prompt stayed within 100,000 tokens. Reported cache reads were zero. The estimates exclude hosting, Sentry, retries outside the listed experiments and all other project activity. They are not billing statements.

## Audit and reproduce

The archived 494 unique traces passed the SDK transport and structural checks. Sentry accepted the span requests. The audit checks parentage, tool counts, status, token sums, scenario and result against the saved report. Selected examples were inspected in Sentry. There was no individual dashboard review of every trace.

Run the following from the repository root. The first two commands validate the case sets without inference. The third verifies the frozen CSV offline when the original ignored reports are available. A fresh clone includes the CSV and its tests, without private machine state.

```sh
npm run bench -- --field --split development
npm run bench -- --field --split holdout
node --import tsx bench/release.ts --check
```

Field suite SHA-256 for the combined 150 cases including labels is `0b12943fc49303baecb55615e3b9125eb94373b5901386244d281d0700d80bb5`. The per-case audit verifies the version, scenario hash, and expected source evidence. It accepts only the fixed fictional suites. The CSV omits chat text, model replies and credentials.

A new live evaluation uses paid model calls and the configured Sentry project. Pick unused run labels. Use `--local` instead of `--live` to evaluate a local Ollama installation with a local SDK transport and give those runs separate names.

```sh
npm run bench -- --live --field --split development --run check-dev
npm run accuracy -- check-dev --split development --brief --failures
npm run bench -- --live --field --split holdout --run check-reserved
npm run accuracy -- check-reserved --split holdout --brief --failures
npm run bench -- --live --run check-main
npm run accuracy -- check-main --classic --brief --failures
npm run bench -- --live --unseen --run check-extra
npm run accuracy -- check-extra --unseen --brief --failures
npm run bench -- --live --long --run check-long
npm run accuracy -- check-long --long --brief --failures
```

Never send an actual export to a benchmark service. Use [private source review](history.md) to check a different group, keep the labels independent and report abstentions separately.

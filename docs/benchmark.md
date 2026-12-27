# Who’s In? A booking error that looked successful

**24 December 2026 · Claude Haiku 5.5 · Sentry Agent Tracing**

Raj signed up for Saturday pottery, then asked to switch to Sunday. The original run finished with six successful spans, zero issues and no questions for the organizer. It still gave Raj two seats. Adding a check against a reference roster made that error visible inside the trace.

The original agent matched **11 of 36** chats on one run and **12 of 36** on another. The final agent matched **36 of 36 on each run**. Across those two passes it eliminated seven extra seats, 30 missing seats and 122 unnecessary questions while retaining all 56 required questions. These totals are repeated observations on 36 chats. The [case results](benchmark-results.csv) include six additional chats evaluated separately.

## What changed in Sentry

Open **Agent Activity → Timeline** in a benchmark trace. Select the root or the indicated tool, open **Attributes** and search for `plan`. The benchmark adds the case, stage and scores to the root after the agent returns. The regular CLI has no answer key. A successful SDK span means the operation completed. A benchmark mismatch records a wrong answer even when every operation completed.

| Chat and span | Original observation | Diagnosis and change | Final observation |
| --- | --- | --- | --- |
| [Pottery switch](../scenarios/changes.json), root | `result=mismatch`, `extra_seats=1`, seven updates | Extraction supplied only the new booking. Both the prompt and the validator now allow one source to affect two distinct invitations. Two different answers for one invitation become a question. | `pass`, zero extra seats, eight updates. Saturday and Sunday each have one person. |
| Adoption clinic, `detect_conflicts` | Two confirmation claims became one confirmed seat and three tentative people. | The model understood “Maybe was my answer this morning. It's a definite yes now.” Local code overrode the correction and a separate cancellation. Narrowing the uncertainty rule preserved both decisions. | Two confirmed, one tentative, one cancelled. |
| [Interleaved threads](../scenarios/threads.json), conflict check | Short nested sign-ups got lost. A reply about equipment could trigger a follow-up. | Process messages in source order. An accepted RSVP can anchor a nested “me too”. Side discussions and a switch involving several invites cannot supply a single reliable target. Never copy another speaker’s party size. | All ten thread cases matched in each final pass. |
| [Race weekend](../scenarios/changes.json), first revision | “We're both out for brunch” still left two reserved seats and a guest-name question. | Recognize a direct whole-party withdrawal on the speaker’s existing linked party. Exclude conditional or quoted statements from this fallback. | The brunch booking and its guest question disappeared. |
| [Hinglish hotel](../examples/hinglish.json), first revision | The model returned zero invitations for a two-night hotel conversation. | Make short multilingual invitations explicit in extraction. Flag clear linked opt-ins for review if their invitation is absent. | Both nights were recovered. Friday was cancelled and Saturday retained its original confirmation. |

The Sentry dashboard was checked for the pottery and clinic pairs and for the two first-revision misses. The detailed explanation combines the hosted counters with local synthetic proposals and source messages. Input text, participant names, prompts and model responses stay out of Sentry. Claude receives the synthetic chat text with aliased author fields.

## Test design

The first suite had 420 messages, 69 invitations, 181 final decisions and 28 required clarifications. It included six existing examples and 30 new chats with 10–26 messages each. They cover shared display names, partial exports, opposite airport trips, withdrawals, uncertain answers, changing guest counts, mixed languages, emoji legends and [pasted instructions or historical chats](../scenarios/noisy.json). The last two cases in each file of ten were reserved for the first full revision. They became regression tests once their results informed the final fix.

Each exact match requires the same invitation IDs and counts, final participants, statuses, guest counts, decisive source message IDs, and the same clarification reasons tied to the right messages. Labels, question wording and earlier evidence history are outside the score. A wrong participant can create both a lost and an extra seat. An old source alone fails the exact check without changing the seat metric. The reference answers and focus descriptions are never passed to the agent.

| Stage | Exact | All invitation counts correct | Extra seats | Lost seats | Extra questions | Required questions missed | Median | p95 | Tokens |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Original · `before` | 11/36 | 21/36 | 3 | 16 | 62 | 0 | 4.765 s | 8.766 s | 142,974 |
| Original · `repeat-before` | 12/36 | 23/36 | 4 | 14 | 60 | 0 | 4.739 s | 8.843 s | 143,809 |
| First revision · `after` | 34/36 | 34/36 | 2 | 1 | 1 | 0 | 4.425 s | 9.776 s | 132,255 |
| Final · `fixed` | 36/36 | 36/36 | 0 | 0 | 0 | 0 | 4.225 s | 8.058 s | 133,078 |
| Final · `repeat-fixed` | 36/36 | 36/36 | 0 | 0 | 0 | 0 | 4.655 s | 7.691 s | 133,093 |

The original passed all six small controls both times. On the 30 complex chats alone the result was 5/30 and 6/30, then 30/30 twice. The first revision fixed 24 earlier failures and introduced one regression on the hotel case. It passed five of the six initially reserved cases. The final revision fixed all 25 initial failures with no regressions against the first baseline.

An offline replay reused the original proposals on the 24 development cases and six controls. Changing only the roster logic improved 11/30 to 27/30. The remaining pottery, airport and rehearsal failures required better extraction. Moving the detailed extraction instructions to the second model call also reduced repeated input. Pooled across two passes, token usage fell from 286,783 to 266,171 and median root duration fell from 4.756 s to 4.472 s. The p95 fell from 8.766 s to 7.691 s. Network conditions and model variability affect these measurements.

## Six fresh chats after the code freeze

The [additional suite](../scenarios/unseen.json) has 79 messages. Both frozen builds saw the same new ferry, house move, kiln, choir, football and birdwatching chats once each. No production changes followed this test.

| Stage | Exact | Correct invitation counts | Correct seats | Extra questions | Required questions kept | Median | Tokens |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `blind-before` | 0/6 | 5/6 | 6/6 | 10 | 5/5 | 4.277 s | 24,291 |
| `blind-fixed` | 6/6 | 6/6 | 6/6 | 0 | 5/5 | 4.718 s | 23,456 |

Both versions already got the people and seats right. The original asked unnecessary questions in every chat and added an empty activity for a historical owl walk. The final version avoided those errors and took 441 ms longer at the median. Six examples provide limited evidence about new groups. All 42 conversations are synthetic. Longer chats, inconsistent identities, indirect cancellations and unseen languages still need human review.

## Verification and cost

The complete comparisons contain 192 evaluations. Two diagnostic batches of 24 and nine cases brought the total to 225 live evaluations, 450 model calls and 1,350 spans. Every run had a distinct trace ID, successful Sentry transport, one root, two model calls and three linked tools. We checked token sums against the provider responses. Dashboard inspection covered selected traces. Counts and timings for the full set come from local SDK records, with startup and flush excluded. Diagnostic batches do not enter the headline rates.

Across all 225 evaluations, the provider reported 661,785 input and 194,928 output tokens. Applying [Anthropic’s listed Haiku 5.5 rates](https://platform.claude.com/docs/en/about-claude/pricing) of $0.10 and $0.50 per million respectively gives an estimated **$0.164** in model usage. Each request was below 100,000 input tokens. This estimate excludes Sentry charges and any account-specific billing adjustments.

## Reproduce

Run from the project root after `npm ci`. These commands validate the two sets and run the automated tests without paid calls.

```sh
npm run check
npm run bench
npm run bench -- --unseen
```

For a fresh live run, configure `ANTHROPIC_API_KEY` and `SENTRY_DSN` in the environment or ignored `.env`. A full main pass makes 72 paid requests and an additional pass on the six new cases makes 12. The runner refuses to overwrite existing reports. Use fresh, non-sensitive run names because they appear in Sentry. A mismatch returns exit code 1 after saving the results. A setup error returns 2.

```sh
npm run bench -- --live --run trial-one
npm run bench -- --live --run trial-two
npm run compare -- trial-one trial-two
npm run bench -- --unseen --live --run new-one
npm run bench -- --unseen --live --run new-two
npm run compare -- --unseen new-one new-two
```

The commands above measure repeatability of the current code. To compare versions, use the same harness and dependency versions for each build. The current harness needs source files that the old versions do not have. Take the harness from `9a1cc74` instead and replace only `src/`. Use `b2bd785` for the baseline, `6a36350` for the first revision and `767b1d5` for the final agent, each in its own disposable copy. Run these commands from the root of a checkout with the full Git history.

```sh
rev=b2bd785
mkdir ../whos-in-$rev
git archive 9a1cc74 | tar -xf - -C ../whos-in-$rev
rm -r ../whos-in-$rev/src
git archive $rev src | tar -xf - -C ../whos-in-$rev
cd ../whos-in-$rev
npm ci
npm run bench
```

The last command is free and must print `36 cases, 420 messages`. Add `-- --live --run old-before` for a paid run, and `--unseen` for the six fresh chats. To compare the stages, copy their folders from `.runs/bench/` into one of the copies and run `npm run compare` there. Run each stage in a fresh Node process. The recorded comparisons used three processes with `--part 1/3`, `--part 2/3` and `--part 3/3` sharing a stage name, with sequential calls per process.

The following offline commands use the saved reports in `.runs/bench/<stage>/`. For a fresh checkout, restore the evidence archive’s `reports/` contents there. The comparator checks case fingerprints, consistent builds within each stage, the same evaluator within a suite, distinct traces, root scores and observed answers. The separate six-case run added a suite selection flag, so its evaluator fingerprint differs from the original suite. Both pairs use identical agent versions across suites.

```sh
npm run compare -- before repeat-before after fixed repeat-fixed
npm run compare -- --unseen blind-before blind-fixed
npm run replay -- before
```

Use `npm run -s compare -- before fixed --json` for the per-case comparison with trace IDs. Keep local reports and dashboard screenshots private.

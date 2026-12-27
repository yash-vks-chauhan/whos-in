# What broke in a 607-message WhatsApp group

**24 December 2026 · Who’s In? · Claude Haiku 5.5 and Sentry**

A running club was coordinating a bus, a water station and breakfast alongside eleven days of training logs. The original app rejected the file before starting a trace. With just the input limits raised, the first model call succeeded but the second failed after 28.13 seconds. A diagnostic repeat reported `max_tokens` at 8,192 output tokens. No roster was available.

The revised agent processed all 607 messages and returned **17 bus passengers, 19 water volunteers and 28 breakfast places** twice. Those are separate lists with overlapping participants. It kept one question about an unnamed guest.

## Results

All five group histories were created for this test. The two text exports use Android-style and bracketed iPhone-style timestamps. The three JSON conversations preserve quote relationships that ordinary exports can omit. No private messages or real messaging accounts were used.

| Chat | Messages | Reference decisions | Necessary questions | Original with raised limits | Release | Repeat |
| --- | ---: | ---: | ---: | --- | --- | --- |
| [Hinglish wedding](../scenarios/long/wedding.json) | 236 | 29 | 2 | One unnecessary question | Pass | Pass |
| [Club outing](../scenarios/long/outing.json) | 280 | 29 | 1 | Pass | Pass | Pass |
| [Apartment residents](../scenarios/long/apartments.txt) | 317 | 27 | 5 | Pass | Pass | Pass |
| [School parents](../scenarios/long/parents.json) | 360 | 29 | 4 | 32 unnecessary questions | Pass | Pass |
| [Running club](../scenarios/long/relay.txt) | 607 | 76 | 1 | Extraction failed | Pass | Pass |
| **Total** | **1,800** | **190** | **13** | **2/5 exact** | **5/5** | **5/5** |

[Download the per-chat data](whatsapp-results.csv). A pass requires matching every invitation and count, final speaker, status, guest total, source message ID, and each clarification’s reason and source. It does not grade wording. The baseline got the seats right for its four completed chats. Its 33 surplus questions refer only to those chats. Failed extractions stay in the denominator with no seat or token totals attributed to the missing result.

The two release passes had median root durations of 19.60 s and 19.05 s. The relay took 34.35 s and 37.68 s. The five chats together used 185,024 and 187,623 reported tokens. Repeating context costs more input tokens. For instance the apartment export used 13,534 input tokens with the original agent and 21,642 in each release run.

## What the traces revealed

- **An invisible import failure.** Revision `56004aa` rejected 81 messages and all five full histories. The CLI validated before Sentry initialized. Revision `1563a94` enabled the larger inputs and text parser without changing extraction or roster logic. The fifth chat was added using the same baseline code.
- **Output exhaustion.** The original relay trace ended at the second model call, with five spans and no conflict check. A later hosted trace captured `plan.stop_reason=max_tokens` on a 202-message range. The new path discards unfinished JSON, records the failed call’s tokens and splits the affected range. After two levels of splitting, persistent clipping stops the preview.
- **Missing responses despite a successful call.** One intermediate run skipped a block of 29 breakfast replies. That lost 20 final seats. The agent now looks for replies from at least four different speakers who quote the same invitation or repeat a shared term in an unprocessed stretch immediately after it. It rereads the affected batch once. If the gap persists, the result stays and each person who was passed over becomes a question for the organizer. A live intermediate relay run recorded a reread and recovered the correct roster.
- **Ordinary conversation mistaken for RSVPs.** The parent group originally received 36 questions. Replies to homework, weather and logistics accounted for most excess questions. The revised agent suppresses weak unthreaded acknowledgements to side questions when extraction finds no RSVP, while keeping genuine ambiguous opt-ins for review. Hosted Sentry confirmed four necessary questions and zero excess or missed questions. The wedding case also included an ambiguous joke about writing a name.
- **Changes of mind.** Batches retain speaker aliases, original source IDs, reply references and short excerpts from self-quotes. A second look at selected messages checks overlooked commitments, mixed decisions and sign-offs. It cannot reassign unrelated sources. The final roster is rebuilt in chronological order. A later clarification or apology should not displace an explicit cancellation as evidence.

For a trace, open **Agent Activity → Timeline → Attributes** and search for `plan`. Check `result`, `extra_reviews`, `lost_seats` and `extra_seats` on the benchmark root. The batch and audit counts, split count, rereads and recovered updates help locate problems. The live dashboard was inspected for selected failures and corrections. The SDK transport and span summaries were checked for the full run set. Prompts, message text and model output were excluded from Sentry. The model received only synthetic conversations with aliased author fields.

## Run history and limitations

The first four conversations were frozen together. The fifth deliberately tested short acknowledgements. The outing was reserved through the first round of changes, then became a regression case. All five eventually informed development. Treat these as targeted regression results. Accuracy on real groups and other languages remains unmeasured.

The complete long-run scores in development order were 2, 3, 4, 4, 3, 3, 3, 2, 4, 5, 5 and 5 out of five. The evidence archive retains every intermediate run. Including diagnostics, 67 long evaluations and three rounds of 42 short cases produced 193 distinct traces and 479 model calls. The two failed calls occurred on the original relay and its diagnostic repeat. Their incomplete usage records prevent an exact total cost calculation.

The release runs used `92e3001`. A separate short ferry test exposed a redundant question when a model repeated a prior cancellation on a new booking message. Revision `27fd627` ignores an unchanged secondary action when the primary change is supported. Replaying all ten saved long results with this revision reproduced the same source rows and questions. The final fresh short run passed all 42 cases.

## Reproduce

Run the offline checks from the repository root after installing dependencies with `npm ci`.

```sh
npm run check
npm run bench -- --long
```

For paid live runs, configure `ANTHROPIC_API_KEY` and `SENTRY_DSN` locally. The benchmark runs only the checked-in synthetic files. Each stage needs a fresh non-sensitive label. Each invocation below runs sequentially.

```sh
npm run bench -- --long --live --run trial-a
npm run bench -- --long --live --run trial-b
npm run compare -- --long trial-a trial-b
```

To repeat the original comparison offline, put the evidence archive’s `reports/` contents under `.runs/bench/` in a separate checkout. The comparator checks the input and answer fingerprint, regrades saved results, verifies trace IDs and allows an explicitly failed long model call to remain visible. The evaluator changed to support variable span counts. Each stage must use a single agent build.

```sh
npm run compare -- --long
npm run replay -- --long wa-release
npm run replay -- --long wa-release-repeat
npm run replay -- --unseen wa-check-unseen
```

The importer accepts up to 1,000 messages, 1,200 characters each and 80,000 characters total. The largest live test was 607 messages. A batch owns at most 210 source messages but sees the entire selected conversation for context. Up to two extraction calls run at once. Model context limits still apply. Local runs use an 8,192-token context and at most 1,536 tokens per answer. A chat that does not fit is refused with a message, never cut. Human review remains necessary for unclear references, lost quotes, inconsistent identities and implicit changes.

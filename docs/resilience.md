# The headcount was right. The night was wrong.

A dorm had two Friday reservations. After 640 unrelated messages, one person asked to move their own bed to Saturday. The first version still reported two beds. It had both people on Friday.

This is a follow-up to the [published experiment](accuracy.md). All inputs here are fictional. The [32 short chats](../scenarios/stress.json) and [four longer variants](../bench/cases.ts) were fixed at `7045598` before the first pass. The longer variants insert 130, 240, 410 or 640 ordinary messages before the last decision. They share their answer keys with the short versions. The variants are paired tests. Their scores are correlated.

## What a successful trace missed

| Example | First result | Correction at `0c3dbcf` |
| --- | --- | --- |
| `stress-two-days-long` | The initial extraction proposed both changes. A focused reread retained the Saturday booking but dropped Friday's withdrawal. Without a thread, the distance check then rejected Saturday. The counts were 2 and 0. | Check the request against the sender's existing reservation and both original offers. Accept a verified move as one change. Preserve the other person's booking. The counts are 1 and 1. |
| `stress-copy-list` | A cyclist pasted a three-person roster. The model produced no signups, which was correct. The app also missed the required attribution question. | Identify role-based signup lists near an invitation or in a direct reply. Ask who confirmed individually. A shopping list or an equipment list for cyclists stays out of the roster. |

The model can lose one half of a move. The app completes it only with a clear first-person instruction, a named resource, a confirmed solo booking and one matching offer per weekday from the same host in the current conversation. An elliptical offer such as “Who needs one?” must immediately follow the equivalent offer naming the resource. If the model returns both halves and they fit the days of their invitations, everyday wording such as “Move me from Friday to Saturday” is enough. If it returns one half, the wrong way round or nothing at all, the app asks which booking should change. Weekdays alone remain insufficient to link old messages.

### When the app asks instead of counting

The planner compares the words of a message with the answer of the model. Apart from a short yes in reply to the invitation, a reminder or another yes, it counts nobody whom the model did not read as coming. When the two disagree, or when the answer format has no room for what was said, the organizer gets a question.

| Message | What happens |
| --- | --- |
| Three or more numbered or bulleted names, under any title | Nobody on the list is counted. The app asks who signed up personally. When a list goes round and grows, it asks about the latest copy only from the third copy on. A list of things stays out of the roster, and so do bullet points in a personal answer. |
| “Dinner is cancelled guys, rain” from the person who invited | All answers stay as they are, and the app asks “Is Dinner still happening?” So does “Let’s postpone” when the host has only one open event. “I have to cancel” still gives up one seat. |
| One message that invites to a movie and a brunch | Replies to it are not counted. The app asks who is coming to which one. |
| “Priya can’t make it, she has fever” from somebody else | The answer of the writer stays. The app asks about Priya, or who is meant if the name is not in the chat. |
| “No” read as a yes | The app asks the sender. In reply to “Who can’t make it?”, a short “Me” means no. |
| “Me and my wife” read as one seat, or “Yes” to “Are you bringing Karl?” | The sender is counted, and the app asks how many places they need. |
| “Yes I am in” after “Me +1” | The guest stays until the sender says otherwise. |
| “We’re out, reaching in 10 mins” from a party of two | Both seats stay. |
| “Out” that the model missed, also after a pause of more than three hours | The app asks the sender. |
| “I’m in” in reply to “Last call for dinner” or to one’s own “Maybe” | The answer counts if there is only one open event that it can mean. |
| “Yes” or 👍 after ten other people said yes | The answer counts. After other talk, a short “ok” needs a check. From somebody who is coming already it changes nothing. |
| “Can’t, sorry” right after “Ada, can you bring your speaker?” | It is about the speaker. Ada’s seat stays. If the model reads it as a no to the event, the app asks Ada. |
| “Anyone else?” or “Reminder: dinner on Friday, who else is coming?” | It asks about the same event again. “Who wants to watch the match after?” may be a second event, so a “me” after it needs a check. |
| “In for both” or “Cab and dinner please”, read as one answer | The app asks which events are meant. |
| “Is Ada coming?” read as a yes, or “I can’t find the place” read as a no | The answers stay as they are, and the app asks the sender. |
| “Sorry, can’t come anymore” that the model passed over | The seat stays, and the app asks the sender. |

These rules know common English and Hinglish wording. They cannot notice every unusual sentence that the model misreads.

A slip in one row of the model's answer no longer costs everybody else's reply. A repeated row is dropped, an event name longer than 100 characters is shortened, and two different answers for the same message and event become a question.

### Reading the trace

Search the Sentry project by the trace IDs below. The [ledger](evidence/resilience.csv) lists case and revision identifiers, counts and timings. The root span carries the evaluation result. `detect_conflicts` records the number of paired decisions, restored withdrawals and shared lists sent to review.

| Trace | What to look for |
| --- | --- |
| `460c843f0a2d4562a1f946ed79daaf92` | First dorm run. Four batches and a focused check. One extra and one missing seat, despite a successful agent call. |
| `76bd58b7905b4e23a41838fae1ad6161` | Corrected dorm run. One source lost an action in the reread. One paired change and one restored withdrawal. |
| `97036f63418349daa8bdddeccb5e043d` | Repeat dorm run. The model kept both actions. The roster is the same and the restored count is zero. |
| `b29c6bc0a6ed4861be15101d5a84d0b2` | First copied list. Zero seats and one missing question. |
| `cb33cc0bb1974b8eb719a66ff4e4bdcc` | Corrected copied list. Zero seats and one attribution review. |

An audit reduction counts a source with fewer proposed actions after a focused reread. Some reductions remove false positives. Compare the counter with the final decisions and the reference answer before treating a reduction as a mistake.

## Results

The first three 36-case stress passes each used one worker with Claude Haiku 5.5, 1,539 messages, 36 agent traces, 78 model calls and 108 tool calls. Timing uses the nearest-rank 50th and 95th percentiles of root span durations. Machine load and provider latency varied.

| Run | Exact chats | p50 | p95 |
| --- | ---: | ---: | ---: |
| First live pass | 34 / 36 | 3.123 s | 7.026 s |
| Original saved proposals, new roster code | 36 / 36 | — | — |
| Fresh requests after correction | 36 / 36 | 3.913 s | 8.469 s |
| Second fresh pass | 36 / 36 | 2.997 s | 7.346 s |

The offline row uses the original model output, so a different Claude answer cannot explain the improvement. The original 197 saved release proposals also retained their exact results. A fresh pass of those 197 cases at `0c3dbcf` got all headcounts right and matched every field on 196. Trace `eade3eb6de9c417a89be3ce16740b61c` in the 360-message parents’ group recorded one split after an output limit, one extra decision and one missed decision. The withdrawal was at `m163`. Someone asked why. The same speaker quoted the withdrawal to explain the scheduling conflict at `m165`. The model repeated the withdrawal on that explanation. The planner kept the right attendance status but cited the explanation as its source.

The citation fix checks whether an acknowledgement quotes the same person's latest withdrawal. An intervening question no longer hides the link. A new decision, including a fresh cancellation after rejoining, still changes the evidence. Replaying the same 197 saved outputs after this fix matched all 197 references.

## One meal, two invitations

In the 280-message outing, the host said a noodle restaurant had space and then asked who wanted a seat at dinner. The next live evaluation, at `64e5251`, matched 232 of 233 conversations. It got the parents’ withdrawal right (`21cc551acf0f4a99b9b3120e989389c9`), yet the outing trace `fb6d18a450d746009956537399e19593` recorded four invitations where the group had three. Nobody lost a seat. The extra dinner was empty.

The planner can now treat a venue availability note as background when the same identified speaker immediately follows it with an explicit meal signup. Both entries stay when a reply refers to the first one. The planner also looks for signs of independent offers, such as a weekday or another meal in the first post, or “elsewhere” in the second. The `venue_introductions` counter on `detect_conflicts` records removals. This rule is deliberately narrow and works on familiar English phrasing.

The older saved proposals changed from 232 to 233 exact matches when replayed with the new code. A fresh outing request (`c1fdab48ee804003b24257e87bff60af`) also passed, but this time the model supplied three activities itself. The counter stayed at zero. The replay isolates the effect of the change.

The last two passes used the same 233 conversations and 4,389 messages. Each had 699 tool calls. Their [ledger](evidence/resilience.csv) also includes all 305 earlier attempts in this study.

| Revision | Exact chats | Model calls | Spans | p50 | p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `64e5251` | 232 / 233 | 479 | 1,411 | 2.986 s | 6.736 s |
| `8f71c48` | 233 / 233 | 480 | 1,412 | 3.043 s | 7.218 s |

The final pass matched 100 development chats, 50 formerly held-out chats, 36 original examples, six additional examples, five long histories and the 36 stress cases. Its score checks the invitation, decisive source, responding person, status, guests, total and required reviews. Wording is outside the score.

An additional offline check mapped the 233 conversations to private import records and partitioned the saved proposals by source window. All 232 unblocked imports matched the answer keys. One reply in `two-sams-at-the-cinema` had a matching name but no reliable ID. The importer held it for review before creating a plan. This checks ID mapping and reconciliation using saved proposals. It cannot measure the accuracy of a new model extraction on each window.

## Recheck all four failures without a key

Install dependencies with `npm ci` in the repository, then run the following.

```sh
npm test -- tests/regressions.test.ts --reporter=verbose
```

The [test](../tests/regressions.test.ts) finds each saved trace in the ledger, verifies the fictional conversation fingerprint, and confirms that the old roster really failed. It reruns the conflict rules with the [same structured proposals](evidence/regressions.json) and checks the new roster against the same references. The second set of four checks sends each saved result through the local history importer and verifies the same reference. These checks need no Claude or Sentry credentials and no real chat. They do not test a new extraction from the local language model.

These are regression tests. All 36 extra cases became development data after the first pass. Coverage of a private export and accuracy on a human-labelled sample are separate measurements. See [local history checks](history.md) for those limits.

## Run a new evaluation

Use a fresh run name for each paid experiment. Live mode requires a configured Claude API key and Sentry project. The standalone preview lists the synthetic workload without making any calls.

```sh
npm run bench -- --stress
npm run bench -- --stress --live --run new-stress
npm run accuracy -- new-stress --stress --brief --failures
npm run replay -- --stress new-stress
```

Use `npm run replay -- --field --split development RUN_NAME` or `--split holdout` for the corresponding field reports. A replay checks the source fingerprint before using a saved proposal. The [release ledger verifier](../bench/release.ts) needs the original local reports. Run `node --import tsx bench/release.ts --check --followup` to recheck every row against the answer keys, recorded implementation and evaluator, trace structure, token sums and recorded metrics. Empty metric cells mean that the run did not record that counter.

For a separate short-chat experiment with Ollama, run `npm run bench -- --field --split development --local --cpu --run local-dev`. This uses three CPU threads and local trace storage. Omit `--cpu` to allow acceleration. Compare the resulting scores with `npm run accuracy -- local-dev --split development --brief`. Use the [history workflow](history.md) for exports that exceed the local context window.

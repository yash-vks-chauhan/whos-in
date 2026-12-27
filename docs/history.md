# Reviewing a whole WhatsApp history

Use one consented conversation per review. The headless worker uses local Ollama with `qwen3.5:4b` and the local Sentry SDK transport. It does not load the project environment, send chat text to a provider, contact participants, or update a plan. Redaction can miss names or other details inside free text. Keep every file private.

## From a text export

1. Use the [import guide](imports.md) to prepare one local JSON draft. A snapshot from the [selected-group connector](whatsapp-sync.md) works too. The draft contains the private original. This guide calls it `local/trip-draft.json`.
2. Create a private preview and inspect the file. Resolve any blocked rows in the original draft or explicitly exclude them and preview again. Check the sender, parent, omissions and group. Keep the review fingerprint for exactly that version.
3. Approve that fingerprint to run local analysis. The output path must be new. The CLI accepts owner-only files and writes directly under `local/`.

```sh
npm run history -- preview local/trip-draft.json --group trip --out local/trip-preview.json
npm run history -- analyze local/trip-draft.json --group trip --approve REVIEW_HASH --out local/report.json
```

On machines with limited graphics memory, append `--cpu` to the analyze command. This requests three CPU threads, no GPU layers and a 15-minute timeout per model turn. It keeps the 8,192-token context, output cap and evidence checks. A resumed job can reuse successful windows for the same model and inputs.

For a private timing and failure record, add `--diagnostics` to `analyze`. Each new attempt creates a separate owner-only JSON file under `local/history/trip/diagnostics/` for this example. Compare each successful `trace` with the report’s `traces`. An unsuccessful attempt keeps its own trace and cause even if the worker retries it. Cache hits create no new traces. A revoked review stops further recording.

The files include the local SDK trace ID, attempt type, number of target rows, operation, duration, status, token usage when present and selected counters. They omit message text, prompt, model response, names, provider error strings and source IDs. A successful attempt can include overlapping context. Use the final verified report for unique message counts. The local transport never uploads these diagnostics to Sentry.

Only the confirmed review is eligible. Changing the source, redactions, group or sender mapping invalidates approval. The worker stops if the file changes during inference. Retry the same approved command after an interruption. Checkpoints under `local/history/trip/` are private. They retain identifiers from the local inference windows, status proposals, usage and digests. They never store message text, prompts, names, invitation titles or the model's raw response. Access depends on operating-system permissions and disk encryption. Remove the job directory and separately saved reviews and reports when finished. Independent snapshots do not track later edits or deletions.

For WhatsApp sync, `preview-all CODE` and then `analyze-all CODE` reuse complete windows in memory. These commands work only on one currently selected group. Pausing, editing or receiving a new message invalidates an outstanding approval. The connector has access to stored history only. Missed messages cannot be reconstructed. A truncated snapshot blocks full-history analysis.

## Inspect local Sentry timings

After a run with `--diagnostics`, the first command summarizes recorded attempts, including failures. The second verifies the completed report against the approved draft and matches its saved receipts to the diagnostics. Both commands run offline and print only counters, fixed categories and timings.

```sh
npm run -s history:traces -- local/history/trip/diagnostics
npm run -s history:traces -- local/history/trip/diagnostics \
  --draft local/trip-draft.json --report local/report.json --group trip
```

Use `report.verifiedMessages` for coverage. A reread of the same reply adds work but no new messages. A successful inference can also precede an interrupted save. `successfulAttemptsOutsideReport` includes successes absent from the supplied report, such as a previous attempt or another selection. `withoutDiagnostics` counts receipts that have no matching timing file. Earlier cached results can still be verified from the report. With no report supplied, the summary leaves coverage unset.

The median and p95 use the nearest rank among measured spans. Model time is cumulative and can include queueing and overlapping calls. Counters describe successful attempts and can include the same evidence more than once. The sample count distinguishes an unrecorded metric from a measured zero. These counts cannot establish that every decision was correct.

## Coverage and recovery

Each draft has at most 20,000 records. For a longer chat, delete the oldest messages from the text file first. The worker preserves one ID per message, including long local export posts up to 8,192 characters with at most 8,192 encoded JSON bytes after masking. Longer inputs require review. Single letters and answer words in a saved contact name stay readable, so “Ravi T” does not change “can’t”. The short cloud API keeps its 1,200-character limit and 180-message cap. System, deleted and media-only rows are excluded. A malformed header stays unresolved.

The worker partitions targets by size and time. Every eligible source is a target once. Short overlaps and earlier quoted parents can supply context without earning additional coverage. The SDK trace and the evidence actually passed to inference are checked for each successful window. Unusable outputs and timeouts are retried with more context or smaller windows. Distant quotes keep the original source ID. Contradictory second readings, incomplete threads, long-post claims and unverified guests stay in review. A proposed guest never becomes a committed participant.

A message that the model still cannot read is listed under `questions` with the reason `unread`, and the rest of the report is finished. The command also prints its row ID. Nothing is saved for this message. To let the model try it again, run the same command with a new output name. The other results are reused. The worker stops without a report if the model does not answer or fails on many messages in a row. It then names the rows. If it stops at the same rows every time, set them to `"status": "exclude"` in the draft and preview the group again.

A cancellation typed days later without a reply is read without its invitation, so the model can miss it. After the last window, a local check looks for clear cancellation words from people who have said yes or maybe, such as “Can’t make it on Saturday” or “Main nahi aa paunga”. It knows English and Hinglish only. A message that no window used becomes a question with the reason `possible_cancellation`. The answer in the report stays the same until you decide.

If the host writes “The van on Saturday is cancelled”, all answers stay as they are too. The message becomes a question with the reason `event_called_off`, and `activity` names the invitation. A yes or maybe for this event cannot be proposed until you have read the message and listed it under `reviewed`. Names are hidden in this workflow, so nobody can tell whose answer “[name] can’t make it” takes back. Such a message gets the reason `about_somebody_else`. It does not hold back its writer. A yes or maybe that somebody gave in the three days before waits until you have read the message and listed it under `reviewed`. Reports from older versions have none of these questions. Run `analyze` again with a new output name to add them.

A count of processed sources does not measure decision accuracy. Use independent organizer labels for that. The supplied synthetic benchmark covers errors that can be checked without sharing a real group.

## See whether background conversation changes the answer

Run the five [fictional control conversations](../bench/history-controls.ts) on their own first. The second command needs a reviewed local draft and its own approval hash. Both commands use the same local Ollama model and local Sentry transport as full-history analysis. Add `--cpu` if needed.

```sh
node --import tsx scripts/history-controls.ts --synthetic
node --import tsx scripts/history-controls.ts local/trip-draft.json --group trip --approve REVIEW_HASH
```

The second command chooses the same bounded excerpt for all five tests. Each test appends a fictional exchange in memory with separate speakers and no timestamps. Changing only two reply links must swap the people. Removing the links must prompt clarification. The other cases check a revised booking, a guest, a cancellation, a tentative response and a copied roster. The source transcript, saved history and plan stay unchanged.

`missed` and `extra` list the invitation row, decisive response row, status and extra guest count. Row numbers start at 1 in the fictional exchange. `reviews` lists fictional rows flagged for a person to check. `crossed` counts decisions that combined a real and fictional thread. A mismatch exits with status 2. An incomplete run exits with 1. No personal labels, background IDs, message text or model output are printed. A pass measures the controlled examples only. It cannot establish that the real messages in the background were understood.

## Check accuracy without seeing the predictions

Before opening a report, have an authorized reader make a sheet for the same approved export. It draws up to ten rows uniformly per group and up to eight additional rows with conversation cues such as replies, questions or sign-ups. Rows cannot appear twice. The private sheet has no chat text, names or model output.

```sh
npm run review:history -- sample local/trip-draft.json --group trip --approve REVIEW_HASH --out local/labels.json
npm run review:history -- inspect local/trip-draft.json --labels local/labels.json --row r4 --show-local-context
```

Use an actual sampled row ID. Only inspect in a private terminal. Inspection shows a bounded excerpt with nearby rows, parent references and subsequent messages that may revise the decision. Review the full original locally when needed. Masking can leave private details in the text.

Replace only each `answer` in the owner-only file. Mark an invitation if the row opens an activity. Set `review` if human clarification is necessary. A decision belongs on the row that supplies that speaker’s **final** answer to an earlier invitation. Superseded answers get an empty decisions array. Status is `confirmed`, `tentative` or `cancelled`. Count additional guests only for a confirmation. A final cancellation of an invitation from row 1 looks like this.

```json
{"invitation":false,"review":false,"decisions":[{"invitation":"r1","status":"cancelled","extraGuests":0}]}
```

For ordinary chatter use `{"invitation":false,"review":false,"decisions":[]}`. Use the string `"insufficient_context"` when the evidence cannot be judged independently. A blank answer prevents scoring. Do not use predictions as labels.

```sh
npm run review:history -- grade local/trip-draft.json --labels local/labels.json --report local/report.json
```

The scorer checks the source, sample order, report and evidence before comparing. It counts abstentions separately. Keep uniform and cue results separate because the latter deliberately overrepresent possible decisions. A per-group sample cannot estimate accuracy across all messages without accounting for the group sizes. Exit status 2 means one or more disagreements or no scorable rows. Exit status 1 indicates invalid input.

## Creating an empty plan or proposing a change

Unresolved evidence, including a quoted parent, blocks a proposal. A question about the same speaker from a separate conversation before a gap of more than three hours can be left for later if the timeline is reliable. Identity and ordering doubts still block the proposal. A later question about the same speaker also blocks it, and so does an unread message in the same conversation or thread.

The following choices are local examples. Use the report fingerprint, group alias, selected invitation row and actual sender ID from your own review. Keep the choice files owner-only. You choose the display names and titles that may be shared.

```json
{
  "group": "trip", "report": "REPORT_HASH", "title": "Weekend trip",
  "participants": {"u2": {"id": "guest", "name": "Guest"}},
  "activities": {"r1": {"id": "ride", "title": "Station ride"}}
}
```

```sh
npm run history -- plan local/trip-draft.json --report local/report.json --choice local/plan-choice.json --out local/trip-plan.json
```

The result can be sent to `POST /api/plans` by an authenticated organizer. It has no attendance, expenses or contact addresses. For an existing plan, supply its current organizer snapshot and approve one proposed change at a time.

```json
{
  "group": "trip", "report": "REPORT_HASH", "planId": "PLAN_ID", "revision": 1,
  "invitation": "r1", "speaker": "u2", "last": "r5", "after": "cancelled",
  "activity": "ride", "person": "guest", "approve": true
}
```

```sh
npm run history -- propose local/trip-draft.json --report local/report.json --choice local/decision.json --plan local/current.json --out local/change.json
```

If a question blocks the change, the command names the rows. Read them. When a message does not change this decision, list its row in the choice file, for example `"reviewed": ["r9", "r12"]`. An unrelated “Me” from a later conversation then no longer holds back a clear earlier answer. When a message does change the decision, do not propose it. Enter the right answer in the plan yourself. The list cannot settle unverified guests, a missing quoted message, or doubts about the sender or the order. The choice file for `plan` accepts the same list, but an empty plan has no attendance to check.

The file contains `planId`, an idempotency key in `operation` and the `request` for the [proposal endpoint](backend.md). Only source metadata accompanies a proposal. It includes the app, pseudonymous references, timestamps if available, and the parent chain. Review those fields before sharing. The original message and mapping stay local. Submitting the request opens a proposal for the participant. The server rejects stale revisions. Financial changes require separate review and each increased share requires individual verification and approval.

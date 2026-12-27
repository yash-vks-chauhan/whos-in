# Review chat excerpts locally

The import command prepares a private review, previews the redacted selection and exports a plain chat file for the agent. It makes no network requests, reads no model keys and sends no telemetry. Keep private copies on a trusted device. Files written by the CLI use owner-only permissions and the CLI refuses to replace an existing file. This repository ignores `local/`.

## Add WhatsApp messages without re-exporting

After installing the project dependencies, copy the selected messages from a consented conversation on your Mac. Include the group invitation and enough replies to understand it. Look for lines like `[9:41 AM, 24/12/2026] P1: Who needs a cab?`, `[24/12/26, 9:41 AM] P1: Who needs a cab?` or, from an Android phone, `[24/12, 9:41 am] P1: Who needs a cab?`. When the year is missing, the importer adds the most likely one and a note. Some apps omit headers when copying just one message. Select a larger block that includes the headers. Plain text without a date and sender can still use the pasted-text workflow below.

Open [Import WhatsApp.command](../Import%20WhatsApp.command) in Finder, type a short group code such as `trip1` and press Return. A blank code cancels. Reuse that code for the same conversation only. The copied text does not identify the group. Only the explicit command reads the clipboard, once. There is no background listener, account login or automatic plan update. The command can also be run from the project directory.

```sh
npm run whatsapp -- trip1 --clipboard
npm run -s import -- preview local/phase11/whatsapp/trip1/review.json --local-only
```

The group code must start with a lowercase letter and contain up to 40 lowercase letters, digits, hyphens or underscores. One date such as `12/28/26` shows the date order of the whole copy. When no date shows it, the importer reads the day first, or the month if only that keeps the messages in time order. A note says which one. For month-first dates, add `--date-order mdy` to the first import. The order is saved per group. To start from a text export instead, use `npm run whatsapp -- trip1 --stdin < local/phase11/group.txt`. Later copies can use the same group code.

Each import adds to one private review file. It preserves manual exclusions, redaction rules and existing reply references. The same sender, minute and text count as overlap, also when only one of the copies has seconds. Without native message IDs, identical messages from one speaker in the same minute can be indistinguishable. Repeated occurrences in the same copy are retained. Different text from the same sender in a previously seen minute needs review. Verify shared display names and edits manually. Review ordering for equal timestamps and malformed entries. No missing reply link is inferred.

The review contains original messages. The terminal import summary contains counts and the path. Inspect the preview privately, resolve any blockers and confirm the selection **before** running a model. For the first [Phase 11 test](#phase-11-private-attendance-test), use this group's review path in the export step. The approved JSON is a snapshot. Adding new copies leaves earlier approved input, reference labels and decisions unchanged.

## Try it with a fictional chat

From the repository root, run the following commands with Node 22.14+ and dependencies installed.

```sh
mkdir -p local
printf 'Ayla: Who wants lunch?\nRui: Me!\n' | npm run -s import -- prepare - --format paste --out local/review.json
npm run -s import -- preview local/review.json
npm run -s import -- export local/review.json --approve --out local/chat.json
```

Open the private review and read the preview before approving real text. Export writes only `messages` with generated message IDs, names such as `P1`, matching participant IDs, redacted text and available reply links. No raw names, attachments, timestamps, OCR scores, native IDs or account mappings are **added as metadata**. Free text still needs human review.

To run the exported file locally with an installed Ollama model, use `npm run plan -- local/chat.json --provider ollama --model qwen3.5:4b --local-trace`. Choosing a hosted model for a custom file requires separate permission with `--allow-cloud`. Approving export alone never starts inference.

## Pick a source

```sh
npm run import -- prepare local/group.txt --date-order dmy --out local/wa-review.json
npm run import -- prepare local/result.json --thread 2 --out local/tg-review.json
npm run import -- prepare local/message_1.json local/message_2.json --format instagram --out local/ig-review.json
npm run import -- prepare local/group.txt local/result.json local/crop.png --out local/mixed-review.json
```

| Input | What the importer can recover | What to inspect |
| --- | --- | --- |
| Android or iOS WhatsApp TXT without media | Dates and times in the forms of the main phone languages, multiline text, edits and author labels. Group notices, calls, deleted messages and removed media are left out. | Exports lack reliable reply links. A file has one date order, and one date such as `12/28/26` shows it. When no date shows it, the day is read first, or the month if only that keeps the messages in time order. A note gives an example. Use `--date-order mdy` for US exports. |
| Telegram Desktop JSON | Message IDs, text entities, poll questions, sender IDs, dates and available parent references | For a file with several chats, choose `--thread N`, starting at 1. Forwarded and incomplete entries need review. A note counts reactions, places and contact cards that were left out. |
| Instagram or Facebook Messenger JSON | Meta message arrays with `sender_name`, `content` and `timestamp_ms`, or with `senderName`, `text` and `timestamp`. Common encoding problems are repaired when reversible. Notices, likes, calls and attachments are left out. | Use `--format instagram` or `--format messenger` for known exports. Auto-detection labels generic Meta files as Messenger. Many files lack reply IDs. |
| Pasted text | Messages copied from WhatsApp or Telegram Desktop, or one `Author: text` per line with indented continuations | Use `--format paste` for `Author: text` lines and provide a text file or standard input via `-`. Unattributed lines and notes such as `Venue: Olive` or `15 Jan: beach day` require review. So does a typed name that is also an ordinary word in the chat, such as `Bowling: 6 pm` after “Who is in for bowling?”, and a copied message with a line that starts with the name of another sender. |
| Local screenshot | macOS Vision reads a single-frame PNG, JPEG or HEIC image on-device. The importer [selects the CPU](https://developer.apple.com/documentation/vision/vnrequest/setcomputedevice(_:for:)) where supported so recognition can run alongside local inference. | Requires macOS and Swift tools. Each detected line needs review. OCR cannot reliably infer a speaker from bubble position or recover text outside the image. |

For ongoing updates from selected WhatsApp groups, use the separate [QR connector](whatsapp-sync.md). For file imports, use UTF-8 or UTF-16 text, extracted JSON or image files up to 20 MiB each. A draft can contain up to 30 sources and 20,000 records. For a longer chat, delete the oldest messages from the text file, or export a shorter period from Telegram, Instagram or Messenger. A screenshot must be at most 32 megapixels. Unsupported formats may require manual transcription. When mixing platforms, auto-detect files or use the library to pass separate options.

A WhatsApp text does not show where a message ends. If somebody quotes the line `14/01/27, 9:07 pm - Rahul: I am in` inside a message, it looks like a message from Rahul. The importer marks such lines for a check when their time does not fit between the other messages. It cannot see a quoted line with a fitting time, so compare important answers with the chat. In text copied in two goes, the later part can stand first. Two or more copied messages that are older than everything before them count as the earlier part and need no check. One older message alone still needs it. If more than 50 lines run backwards, the file is unusual. Then all messages are sorted by time and a note asks you to check their order.

A line with a date inside a message, such as `15 Jan 2027 Goa: reach by 11`, stays in that message. The importer keeps a line apart as a damaged header only if it looks like one: it has the date and the time in the form of the other headers, a date and the name of somebody who writes in the chat, or a time that the app cannot read in front of a name. If you edited an export by hand, check the messages around your changes. Messages pasted from a second phone can have another form of header. They count as messages if their time fits between the others. Still, import two exports as two files.

In text without dates, a line such as `Bowling: 6 pm` can be a note or a person. It needs a check if another message uses that word in small letters, or if the word is a day or a month and no answer follows. The same goes for answers that somebody typed below the last copied message.

WhatsApp exports and older Telegram files have no time zone. Add the zone of the phone, for example `--zone Asia/Kolkata`, so that their messages stand in the right order with other files. The web app uses the zone of the plan. Without a zone the times are read as UTC, and a note appears when the order with other files can be wrong.

If accurate recognition times out after 90 seconds, the importer makes one faster local attempt with a 20-second limit. Check for `fast-ocr-after-timeout` in the draft. This mode has reduced language support. Compare every line with the original and verify who wrote it. A damaged image or invalid transcript stops the import immediately. Neither path uploads the image.

## Edit the private review

The review file **contains original messages and participant labels**. Do not upload it as the reviewed chat.

An export can contain two people named Sam and a third message signed Sam with no sender ID. If a label matches any identified speaker in that file, the importer leaves an unidentified row unassigned for review, even when it comes first. Verify its author or leave the row out. If one identified person changes names, the private draft keeps the other names in `otherLabels` so that the preview can mask them too.

1. Review `sources[].warnings`, `sources[].notes` and the message order. Records are sorted by time. A record without a time stays behind the record before it in the same file. Timestamps without offsets are read in the zone given with `--zone`, or as UTC. Correct dates in `at` using ISO UTC timestamps such as `2026-12-25T10:30:00.000Z`, then rearrange the message array if necessary.
2. Confirm `participants`. A name reused across files stays separate. For a verified match, set the second participant’s `aliasOf` to the first participant’s ID, for example `"u1"`. Keep distinct people separate. After checking all matches, set `aliasesReviewed` to `true` for a combined selection or any alias. A repeated display name inside a source without stable IDs may represent multiple people. Add a participant and reassign affected rows if needed.
3. Correct `messages[].text` and `sender`. For a cropped author, choose an existing sender ID or add a participant such as `{"id":"u7","source":"s1","label":"Kai","aliasOf":null}`. Group split OCR lines manually, exclude timestamps or repeated fragments, and assign parent row IDs only when the original context supports them. An absent parent stays `"missing"`. The importer never manufactures a link from proximity.
4. Resolve each `status: "review"` with `"include"` or `"exclude"`. This applies to every OCR line, even confident ones. Check possible duplicates. These are messages with the same sender, minute and text in two files. Repeated complete inputs and matching records with a common native ID, conversation, sender, time, text and parent remain in the draft as excluded copies. Review conflicting edits. To combine a manually confirmed duplicate, mark it excluded and set `duplicateOf` to the retained row ID. Excluded system or attachment records retain their reason. Check all exclusions before continuing.
5. Add sensitive phrases such as locations or names outside the participant list to `redact`, for example `["Blue Cottage","North entrance"]`. Each phrase is hidden exactly as written, in capital or small letters. A short word is only hidden as a whole word, so `May` does not change “Maybe”. The preview masks the names of people who write in the selection, email-like addresses, links with or without `https`, handles, phone and account numbers, and common codes. It can miss unfamiliar names, street addresses or obfuscated identifiers, and it can still hide a number you need. Edit the source text until the preview is safe to share.

What the preview does with names and numbers:

- A full name, or a first name that only one person has, becomes the alias of its writer. “I paid Rahul ₹1500” becomes “I paid P2 ₹1500”. A name that could mean two people becomes `[name]`. Lists of names also use `[name]`.
- Single letters and everyday words in a saved name stay readable. “Rahul Cab” hides “Rahul”, not “cab”. A name such as “Will” or “Rose” is only hidden where it is written like a name.
- Everybody else who writes in the chat becomes `[name]`, also outside the selection. People who are only mentioned are unknown to the importer. Add them to `redact`.
- `visibleNames` lists names from the file that are still readable: ordinary words such as May, and senders that only have notices, media or unclear lines, because they may be no person. Add such a name to `redact` if it means a person.
- A typed “P2”, such as a parking level, becomes `P-2`, because P1 and P2 stand for people. In a chat that names its senders P1, P2 and so on, it still means a person. This includes chats from the [WhatsApp sync](whatsapp-sync.md).
- Dates, years, times and amounts stay readable, for example `25/12/2026`, `10.00-11.00`, `at 1830`, `₹12000.50`, `total 4500`, `2x1500`, `1500km` or `flight AI2134`. A long number without such a hint is hidden. `98765-43210` is a phone number, not a price range. Digits of other scripts are changed to `0-9` first.
- Two choices behind a full stop without a space stay readable, as in “Count me in.sat/sun”. If the word behind the full stop is also the ending of a website, they look like a link and are hidden, for example in “Ask Rahul.menu/drinks”.

## Select the evidence

```sh
npm run -s import -- preview local/tg-review.json --from 2026-12-24 --to 2026-12-25 --rows r5,r9
npm run -s import -- export local/tg-review.json --from 2026-12-24 --to 2026-12-25 --rows r5,r9 --approve --out local/selected.json
```

Use the same filters in both commands. IDs refer to rows of the private review. Day filters are inclusive UTC days, and combine with any supplied row list. An undated row in scope needs an explicit date or exclusion when filtering by date. Earlier linked parents outside the filter are included recursively and listed under `context`. Explicit exclusions always win. An unresolved parent produces a warning and a missing reference for the agent. Invalid chronological links block export.

The preview’s `reference` table links local row and sender IDs to exported IDs. Use it privately to verify participant mapping. It is absent from the exported chat. A blocked preview exits with status 2 and omits the chat. Errors exit with status 1. An approved export defaults to 180 messages including parents. For larger local runs, use `--local-only` on preview and export, up to 1,000 messages. The model on your computer reads up to 8,192 tokens at once and refuses a longer chat, so a selection above about 200 messages can be too long. For a whole group history, use the [history workflow](history.md). The limit is 1,200 characters per message and 80,000 overall. The JSON itself does not enforce downstream choices.

## Phase 11 full WhatsApp history check

Use one agreed, reviewed WhatsApp **text export** per group. Keep originals outside the project. Prepare an import draft as below, then inspect the draft privately. Check dates, speakers and text inclusion. This path takes every row marked `include` and leaves review and excluded rows out. Do not combine exports or use quoted-message JSON here.

```sh
umask 077
mkdir -p local/phase11/history
npm run -s import -- prepare local/phase11/group.txt --out local/phase11/history/W01.json
# After inspecting W01.json, select the reviewed groups explicitly.
npm run -s phase11:full -- local/phase11/history --prepare W01
npm run -s phase11:full -- local/phase11/history --screen
npm run -s phase11:full -- local/phase11/history
npm run -s phase11:full -- local/phase11/history --focus
npm run -s phase11:full -- local/phase11/history --audit
```

- Pass further aliases such as `W02` to the same prepare call for additional reviewed groups. Preparation freezes an ordered manifest and makes a masked local working copy. The mask cannot remove every personal detail. Keep the entire folder private. For a different selection use a fresh directory.
- The optional screen runs a small classifier trained only on fictional examples. It flags possible invitations and replies. It can miss real invitations, cannot resolve a conversation and never replaces the full model. The screen is written once.
- The optional focus pass uses Qwen to reread short unthreaded exchanges with independently authored opt-ins. It saves separate results under `focused-local`, with zero additional coverage. Inspect differences before accepting any change. If there are competing questions, the main result still needs human review.
- The full run uses local Ollama with `qwen3.5:4b` and the Sentry SDK's local transport. Neither step requires cloud credentials. Rerun the same command without flags to resume. Keep laptops plugged in. On macOS, new inference pauses at or below 15% on battery. Interrupted calls retry before a split. Invalid citations, missing rows, duplicate targets and clipped generations cannot earn coverage.
- The audit checks local trace structure, input digests, source references, identities and seat totals. It replays recorded proposals with the current conflict rules. An incomplete run exits with code 2. Only one writer may use a directory at a time. Counts refer to final evidence within each window. They are unsuitable as a single attendance list across weeks of conversations. A 100% input count says nothing about semantic accuracy. Use separately reviewed examples below to check that.
- Keep the private drafts and `work.json` only as long as needed. Removing the working copy ends resumability and the ability to replay it. The per-attempt files contain IDs, proposed statuses, counts and trace summaries. Keep those private too.

## Phase 11 private attendance test

Choose one planning conversation that participants agreed to use. Keep the original export outside the repository. Extract the text file, remove unrelated conversations and sensitive details, and save the reviewed copy in `local/phase11/group.txt`. Keep timestamps and consistent speaker aliases. These files are excluded from Git and Vercel packaging.

```sh
umask 077
mkdir -p local/phase11
npm run -s import -- prepare local/phase11/group.txt --out local/phase11/review.json
npm run -s import -- preview local/phase11/review.json --local-only
```

For Facebook Messenger, request Messages in JSON from Meta Accounts Center and extract the ZIP outside this project. It can contain many unrelated conversations. Copy only the approved group's `message_1.json` and any other numbered parts into `local/phase11/messenger/`. For the first two parts, use these commands in place of the text import above. Omit the second file for a single part. Use a fresh review filename for a new trial.

```sh
npm run -s import -- prepare local/phase11/messenger/message_1.json local/phase11/messenger/message_2.json --format messenger --out local/phase11/review.json
npm run -s import -- preview local/phase11/review.json --local-only
```

For multiple files, confirm the participant mapping described above and set `aliasesReviewed` after review. Encrypted chat backups can use a different format. Check that the draft contains the intended text, timestamps and speakers before relying on it.

Inspect the preview privately. Resolve flagged rows, verify date order and remove any remaining sensitive information. After review run the export below with the same selection filters as the preview.

```sh
npm run -s import -- export local/phase11/review.json --local-only --approve --out local/phase11/approved.json
```

Before running the model, record the correct attendance in `local/phase11/expected.json` using the approved message IDs. For example, suppose the first message invited people to share a cab, the second confirmed one seat, and the third was tentative.

```json
{
  "counts": {"m001": 1},
  "people": ["m001 m002 confirmed", "m001 m003 tentative"],
  "review": []
}
```

Include every invitation in `counts`, even if nobody joined. Each person's final decision uses the invitation ID, final supporting message ID and `confirmed`, `tentative` or `cancelled`. For a guest, use `confirmed +1`, add the extra seat and include a review entry such as `m002 guest_name`. Other supported reasons are `unclear`, `missing_parent`, `identity`, `missing_link`, `conflicting_link` and `invalid_reference`. Treat ambiguous replies as review cases. Exported WhatsApp text can lose the quoted parent.

Run `npm run phase11` with local Ollama and `qwen3.5:4b`. The grader uses local Sentry transport and a fixed local provider. It keeps reference answers out of the model input. The owner-only result file contains differences by message ID and a trace summary. Keep it private. Exit 0 means an exact match and passing trace checks, 2 means review, and 1 means input or execution failed. Compare the same independently labelled excerpt before and after any fix, then test another unseen conversation. This check measures attendance and clarification requests only.

## Library and tests

```ts
import { prepare, readImport, parseSource, preview, exportChat } from './src/client/imports/index.js';

const draft = prepare([
  readImport('local/part-1.txt', { format: 'whatsapp', dateOrder: 'dmy', zone: 'Asia/Kolkata' }),
  parseSource('Kai: Saturday pickup?', { format: 'paste' }),
]);
const report = preview(draft);
// Resolve reported blockers in the local draft and preview the changes.
// Only after explicit human approval, call exportChat(draft, { approve: true }).
```

A Telegram file with several chats throws `ChatChoice` when `thread` is missing. Its `chats` list has the `thread` number, the `name` and the number of `messages` of each chat, so that the caller can offer a choice.

For pre-transcribed lines, `prepareOCR([{text, confidence, cropped}])` starts the same review. Confidence ranges from zero to one. A separate, explicitly authorized transcription service can pass its own lines here. The importer never invokes one.

Run `npm test -- tests/imports.test.ts tests/imports-cli.test.ts`. On macOS, prefix the command with `RUN_VISION_TEST=1` to include a native recognition test using an image of two fictional chat lines generated in a temporary directory.

## Match selected senders to a saved plan

Save the organizer's current `GET /api/plans/{id}` JSON response privately as `local/plan.json`. Use a new opaque batch ID for each new draft. Reuse the same batch ID when making a narrower selection within that draft. The examples below use `batch1`.

```sh
npm run match -- local/review.json local/plan.json --batch batch1 --out local/check
```

Inspect `local/check.local.json` privately. A matching name suggests candidates only. An unlinked handle or shared name leaves the speaker unresolved. After identifying the sender, a local `local/choices.json` might contain the following.

```json
{"approved":{"u2":"aman"},"activities":{"m001":"fri","m002":"sat"}}
```

Only enter matches you have verified. Use local sender IDs such as `u2` for identity approvals. Use invitation message IDs from the selected preview for activities. If the selection changes, review the renumbered invitation IDs again. Resolve cross-platform aliases in the draft first.

```sh
npm run match -- local/review.json local/plan.json --batch batch1 --mapping local/check.local.json --choices local/choices.json --approve --out local/reviewed
```

The new `.local.json` contains private identity decisions. Reuse it with `--mapping` only on the same plan and draft. Changing the draft requires fresh matches. The `.request.json` contains the selected, redacted chat, approved IDs, source platform, batch references and any known parent or time metadata. The names of everyone in the plan are hidden in its text too. A matched sender keeps the alias, everybody else becomes `[name]`. Inspect it before sending it to the organizer's `/analyze` endpoint. Unresolved speakers can appear in the roster preview but have no saved-person mapping. The command never calls the network or grants cloud permission.

A single unthreaded follow-up such as “Only staying Saturday night now” can yield a Friday cancellation suggestion when the mapped participant has exactly two unambiguous, confirmed hotel stays. Uncertain nights, missing reply context and unresolved identities stay open. Matching alone changes no booking.

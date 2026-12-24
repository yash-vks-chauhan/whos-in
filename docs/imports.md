# Review chat excerpts locally

The import command prepares a private review, previews the redacted selection and exports a plain chat file for the agent. It makes no network requests, reads no model keys and sends no telemetry. Keep private copies on a trusted device. Files written by the CLI use owner-only permissions and the CLI refuses to replace an existing file. This repository ignores `local/`.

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
| Android or iOS WhatsApp TXT without media | Numeric dates, times, multiline text, edits and author labels | Exports lack reliable reply links. Ambiguous dates default to day-first with a warning. Use `--date-order mdy` for US exports. |
| Telegram Desktop JSON | Message IDs, text entities, sender IDs, dates and available parent references | For a multi-chat export, choose a one-based `--thread N`. Forwarded and incomplete entries need review. |
| Instagram or Facebook Messenger JSON | Meta message arrays with `sender_name`, `content` and `timestamp_ms`. Common encoding problems are repaired when reversible. | Use `--format instagram` or `--format messenger` for known exports. Auto-detection labels generic Meta files as Messenger. Many files lack reply IDs. |
| Pasted text | One `Author: text` per line with indented continuations | Use `--format paste` and provide a text file or standard input via `-`. Unattributed lines require review. |
| Local screenshot | macOS Vision reads a single-frame PNG, JPEG or HEIC image on-device. | Requires macOS and Swift tools. Each detected line needs review. OCR cannot reliably infer a speaker from bubble position or recover text outside the image. |

There is no live account synchronization. Use UTF-8 text, extracted JSON or image files up to 20 MiB each. A draft can contain up to 30 sources and 20,000 records. A screenshot must be at most 32 megapixels. Unsupported formats may require manual transcription. When mixing platforms, auto-detect files or use the library to pass separate options.

## Edit the private review

The review file **contains original messages and participant labels**. Do not upload it as the reviewed chat.

1. Review `sources[].warnings` and the message order. Fully dated records sort chronologically. Missing dates preserve input order across files. Timestamps without offsets are treated as UTC. Correct dates in `at` using ISO UTC timestamps such as `2026-12-25T10:30:00.000Z`, then rearrange the message array if necessary.
2. Confirm `participants`. A name reused across files stays separate. For a verified match, set the second participant’s `aliasOf` to the first participant’s ID, for example `"u1"`. Keep distinct people separate. After checking all matches, set `aliasesReviewed` to `true` for a combined selection or any alias. A repeated display name inside a source without stable IDs may represent multiple people. Add a participant and reassign affected rows if needed.
3. Correct `messages[].text` and `sender`. For a cropped author, choose an existing sender ID or add a participant such as `{"id":"u7","source":"s1","label":"Kai","aliasOf":null}`. Group split OCR lines manually, exclude timestamps or repeated fragments, and assign parent row IDs only when the original context supports them. An absent parent stays `"missing"`. The importer never manufactures a link from proximity.
4. Resolve each `status: "review"` with `"include"` or `"exclude"`. This applies to every OCR line, even confident ones. Check possible duplicates. Repeated complete inputs and matching records with a common native ID, conversation, sender, time, text and parent remain in the draft as excluded copies. Review conflicting edits. To combine a manually confirmed duplicate, mark it excluded and set `duplicateOf` to the retained row ID. Excluded system or attachment records retain their reason. Check all exclusions before continuing.
5. Add sensitive phrases such as locations or names outside the participant list to `redact`, for example `["Blue Cottage","North entrance"]`. The preview masks known speaker words, email-like addresses, URLs, handles, phone-like digit sequences and common numeric codes. This can obscure event dates or ordinary words, and it can miss unfamiliar names, addresses or obfuscated identifiers. Edit the source text until the preview is safe to share.

## Select the evidence

```sh
npm run -s import -- preview local/tg-review.json --from 2026-12-24 --to 2026-12-25 --rows r5,r9
npm run -s import -- export local/tg-review.json --from 2026-12-24 --to 2026-12-25 --rows r5,r9 --approve --out local/selected.json
```

Use the same filters in both commands. IDs refer to rows of the private review. Day filters are inclusive UTC days, and combine with any supplied row list. An undated row in scope needs an explicit date or exclusion when filtering by date. Earlier linked parents outside the filter are included recursively and listed under `context`. Explicit exclusions always win. An unresolved parent produces a warning and a missing reference for the agent. Invalid chronological links block export.

The preview’s `reference` table links local row and sender IDs to exported IDs. Use it privately to verify participant mapping. It is absent from the exported chat. A blocked preview exits with status 2 and omits the chat. Errors exit with status 1. An approved export defaults to 180 messages including parents. For larger local runs, use `--local-only` on preview and export, up to 1,000 messages. The limit is 1,200 characters per message and 80,000 overall. The JSON itself does not enforce downstream choices.

## Library and tests

```ts
import { prepare, readImport, parseSource, preview, exportChat } from './src/client/imports/index.js';

const draft = prepare([
  readImport('local/part-1.txt', { format: 'whatsapp', dateOrder: 'dmy' }),
  parseSource('Kai: Saturday pickup?', { format: 'paste' }),
]);
const report = preview(draft);
// Resolve reported blockers in the local draft and preview the changes.
// Only after explicit human approval, call exportChat(draft, { approve: true }).
```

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

The new `.local.json` contains private identity decisions. Reuse it with `--mapping` only on the same plan and draft. Changing the draft requires fresh matches. The `.request.json` contains the selected, redacted chat, approved IDs, source platform, batch references and any known parent or time metadata. Inspect it before sending it to the organizer's `/analyze` endpoint. Unresolved speakers can appear in the roster preview but have no saved-person mapping. The command never calls the network or grants cloud permission.

A single unthreaded follow-up such as “Only staying Saturday night now” can yield a Friday cancellation suggestion when the mapped participant has exactly two unambiguous, confirmed hotel stays. Uncertain nights, missing reply context and unresolved identities stay open. Matching alone changes no booking.

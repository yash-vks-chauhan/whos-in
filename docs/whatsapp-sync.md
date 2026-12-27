# WhatsApp group sync

Who’s In? can collect new text from **groups you explicitly select** while a local terminal process runs. There is no web interface, hosted listener, automatic plan edit or outgoing messaging feature.

## Before you pair

Use a separate test account and groups whose members agreed to the test. [whatsapp-web.js](https://docs.wwebjs.dev/) is an unofficial client. WhatsApp warns of [account restrictions for unsupported clients](https://faq.whatsapp.com/1848531392146538?helpref=rr). Keep the QR code and session directory private.

**The selection filter belongs to Who’s In?.** Pairing authorizes a WhatsApp Web session for the account. The linked browser can receive and cache other chats, and the library can construct a chat’s last message during group discovery. The connector retains a group catalog in memory, excludes direct chats, and checks exact group IDs before it accesses message bodies for sync. If account-wide browser access is unacceptable, use the [selected-copy importer](imports.md#add-whatsapp-messages-without-re-exporting).

## Run locally

Install Node.js 22.14+ and Chrome or Chromium. Run `npm ci` in the project, including development dependencies. The project skips Puppeteer’s automatic browser download. Set `WHOS_CHROME_PATH` in the terminal environment if Chrome is outside its usual location.

1. Run `npm run whatsapp:sync -- --doctor` for a disposable, signed-out connection test. This verifies QR generation without printing the QR value, linking an account or reusing a profile.
2. Open [WhatsApp Sync.command](../WhatsApp%20Sync.command) on macOS, or run `npm run whatsapp:sync` in a private terminal. Use a large terminal window so the QR fits. Redirected input or output is refused.
3. On your test phone, open WhatsApp and use **Linked devices → Link a device**. Scan from your own screen. Never paste the QR or browser files into chat.
4. Find the intended group in the list. Type `select CODE`, replacing `CODE` with its 12-character code. Repeat for each group. Names are display labels only. There is no wildcard selection.
5. Type `status` to see which groups are active. Leave the process running to collect new messages. The app starts with zero permissions on a new pairing.

| Terminal command | Effect |
| --- | --- |
| `groups`, `refresh`, `status` | List group codes, reload the group catalog, or show selected groups and stored counts. `groups` also lists groups that are gone from your list but still have saved messages. |
| `select CODE` | Start collecting new text from that group. Repeating this is safe. It does not import prior history. |
| `history CODE 50` | Also request up to 50 recent messages from this selected group. Choose 1–500. This can include messages from before selection or while paused. |
| `pause CODE`, `pause-all` | Stop collection immediately. Keep existing local rows. A new selection starts a new time window. |
| `forget CODE` | Pause collection and erase the group's rows and deletion markers from the sync database. This also works after you left the group. Separately saved snapshots and WhatsApp’s own profile are unaffected. |
| `preview CODE 30` | Show the last 30 eligible messages, with pseudonyms, basic redaction and available quote context. Use 1–180. Keep terminal scrollback private. |
| `analyze CODE` | Run the latest unchanged preview once through local Ollama with `qwen3.5:4b`. Inspect attendance, outstanding questions, usage and a local Sentry trace check. If the preview is too long for the local model, preview fewer messages or use `analyze-all`. |
| `preview-all CODE` | Review the entire locally stored text for one selected group. An incomplete or truncated snapshot blocks this action. |
| `analyze-all CODE` | Run the [full history worker](history.md) with that one-time approval. Only unchanged local windows can be reused. Interruptions, edits and revocations require a fresh preview. |
| `snapshot CODE` | Write a separate owner-only review containing original text under `local/wa-reviews/`. Use the [private import guide](imports.md) to inspect and approve a selection. |
| `quit` | Stop the worker and close Chrome. Retain local auth and the current selections for restart. |
| `logout` | Clear selections and request unlinking. Check Linked devices on the phone if the command cannot confirm logout. Stored rows remain. |
| `help` | Print supported commands. |

## Boundaries and recovery

- One worker owns the profile at a time. On reconnect, only previously selected groups that still appear for the same account resume. Each gets a bounded, best-effort catch-up of 100 recent messages filtered by its selection time. There are up to three connection retries with backoff. A new QR, changed account or logout clears prior selections. A selected group stops when you leave it, when its chat is deleted, or when it is missing from the group list. The terminal then prints one line with the reason. The group does not start again by itself. Select it again if it comes back. When somebody leaves a group and WhatsApp does not say clearly who it was, the group list is loaded again. Collection goes on if the group is still there and you are still a member. A stale history request cannot write after a pause, logout or grant change.
- [Linked-device history](https://faq.whatsapp.com/653480766448040?helpref=faq_content) may be incomplete. Edits and revocations apply when the corresponding event arrives. A deletion marker prevents an old history copy from restoring removed text. An edit that was missed while offline or paused replaces the saved text when `history` or the catch-up returns the message again. An older copy never replaces a later edit. Other missed changes might not be reflected. There is no guarantee of a complete archive.
- The worker accepts regular text from selected groups, including your own replies. It skips polls, private chats, statuses, broadcasts, attachments and messages flagged as ephemeral or view-once. The first skipped poll of a session is mentioned in the terminal, because replies to it have a missing parent. It makes no calls to send messages, mark chats read, fetch contacts or download media. It only resolves quoted IDs present in the same group's stored messages. No quoted text is fetched. Missing parents require review.
- Original text stays in a private SQLite file under `~/.whos-in/whatsapp/`. Account, sender, group and message keys are pseudonymous in the sync store. Message bodies and the browser profile are sensitive local data. Filesystem permissions restrict access, but the database is not independently encrypted. Use disk encryption. The profile is separate from your regular Chrome profile. Do not back it up to a shared folder.
- A private snapshot includes at most the latest 20,000 messages or 32 MiB of escaped message text. A snapshot is independent of later edits or revocations. To fully remove local data, log out, unlink on the phone, stop the worker, and remove the dedicated `~/.whos-in/whatsapp/` directory and any snapshots you created. This removes every locally retained connector account.
- Sync runs without a model. Optional analysis is local and only runs on the reviewed selection. Confirm the preview carefully because names and personal details can remain inside free text. A new message, edit, deletion or pause invalidates the preview. Re-run `preview` if this happens. No Claude request, hosted Sentry event or plan mutation is part of this workflow. Node 22 may print its experimental SQLite warning.

## Verification

Run `RUN_VISION_TEST=1 npm test -- --maxWorkers=2` on a Mac with Swift for the full suite. Run `npm test -- tests/wa-sync-*.test.ts` for the isolated connector tests. Tests use fixtures and temporary directories. The networked doctor is separate. Pinned browser and archive dependency overrides are covered by a clean install, npm audit and the browser smoke check. When updating those dependencies, retest both browser shutdown and unlinking because the browser connection API changed between Puppeteer releases.

For a live check, use two consenting test groups. Select only the first. Have group members post fictional attendance messages in both groups and send one private message. Verify only the first group's count increases. Pause it, send a new test reply and verify the count stays fixed. Re-select it, check an edit and deletion, restart with `quit`, then use `logout` and verify the linked session disappears. Check the phone directly. Keep real conversation text, QR codes and identifiers out of shared evidence.

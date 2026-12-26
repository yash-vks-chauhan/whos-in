# The Who’s In? planner

## Run it on this computer

From the repository root, use Node.js 22.14 or later and npm.

```sh
npm ci
npm run app
```

Open [the planner](http://127.0.0.1:4321/). The first tab gets a fictional Goa weekend and an organizer session. Refreshing the tab keeps the session while it is valid. A new tab without that session starts a separate workspace. **Stopping the server destroys the local sandbox.** Use example data for the walkthrough.

The default server listens on loopback, ignores the repository's `.env`, uses in-memory PGlite, serves the local fonts and artwork, and simulates mail. It cannot start a WhatsApp session or send a real invitation. Set `WHOS_WEB_PORT` before starting to use another port. The npm build writes static files to `dist/web`. Rebuild after changing browser code and restart after changing server code.

## Try the approval flow

1. Open **View chat**. The highlighted reply changes one person's stay. Inspect the recorded Sentry trace. This example replays fictional messages and a recorded proposal.
2. Open **Review changes**. The Friday room costs ₹6,000. Four shares of ₹1,500 become three shares of ₹2,000. Enter ₹4,500 and then ₹4,501 to see how a single rupee changes the approval list. Return to ₹6,000.
3. Select a new check-in owner. The task needs their acceptance. Remove the attendance change and check which dependent suggestions disappear. Restore the changes you want and create proposals.
4. In **Decisions**, confirm the RSVP as the organizer. A participant can also confirm their own attendance. Conflicting replies show up in **People** for explicit resolution.
5. Select **Invite**, choose the person and access scope, create a link and choose **Try as…**. Routine access covers replies and tasks. Finance access shows personal shares and decisions. Full access combines them.
6. Review the amount, request a simulated code and verify it. The final approve or decline button records the decision. An increase takes effect only after every affected payer accepts. A decline leaves the old amount in place. No money moves.
7. Return to the organizer to check **Expenses**, **Decisions** and **History**. Use workspace settings to reset the sample. Resetting replaces the example and revokes its links. It leaves other plans alone.

Start another plan from **My plans** or the plan title. The itinerary supports dates, venues, tasks and participant replies. **Ask planner** answers questions from the current plan. A what-if preview can lead to proposals. Check the proposed changes and the participant-visible reason before saving.

## Bring a selected conversation

Use only material you have permission to process. The organizer decides which messages to include, how to resolve identities and whether any masked text should be kept.

1. For local analysis, run Ollama with `qwen3.5:4b` installed on this computer. The sandbox uses its loopback endpoint, one CPU-bound run at a time. Model inference can take several minutes, particularly on a low-memory machine. The example trip and Trace lab work without it.
2. Choose **Import chat**. Paste text, select a WhatsApp TXT or ZIP containing one transcript, or select JSON exported by Telegram, Instagram or Messenger. Up to ten files and 20 MB of combined input can be read in the browser. Export without media. For long conversations use the [checkpointed history workflow](history.md).
3. On macOS the local sandbox can also read one PNG up to 6 MB with Apple Vision. This requires the Swift command line tools. Approve the image transfer to the local process first. Check every recognized speaker and line before using it.
4. Review dates, uncertain rows, reply links, aliases and the exact selection. A plan needs matching people and activities for the agent to suggest changes. Add them before importing. Map a sender only if you know who they are.
5. Inspect the masked text. Add private phrases that the automatic pass missed. A single analysis accepts at most 180 selected messages. A large selection may still exceed a model's context or call budget. Choose a shorter exchange including the invitation and relevant replies.
6. Approve the selection and run the analysis. In local mode these messages go to the process on this computer. A connected server configured for cloud inference asks for separate approval before sending the reviewed selection. Never assume free text is anonymous.
7. Check supporting messages, unresolved questions and the trace. Preview changes and check the references. By default only source references are attached. Check specific excerpts only if the organizer should keep their masked text. Changing the selection clears those approvals. Excerpts can be removed under **History → Sources & agent runs**, including from historical views. Removing a quote leaves the decision and its reference in place.

The browser imports files and pasted messages. The separate [unofficial linked-device connector](whatsapp-sync.md) remains opt-in. A selection limits which groups the worker processes. Linking the browser still grants WhatsApp account access.

## Private links and connected mode

Treat a personal link like a password. The app reads the credential from the fragment, clears it from the address bar and uses per-tab session storage. Do not share it in a screenshot, chat log or issue. Anyone holding a routine link can act within that scope until it expires or the organizer revokes it. Links from a loopback server only work on that same computer. Opening a second browser profile is a convenient way to test them.

`npm run app:connected` starts the [persistent backend](backend.md) with this client on port 4317 by default. This mode loads `.env`. Check database, provider, mail and telemetry settings first. A configured email service enables sign-in. Authorized devices signing in to the same server see the same plans, decisions and approved excerpts. Real financial verification needs a registered contact and a working delivery channel. The server still binds to loopback. Cross-device deployment needs a separately configured private origin, HTTPS and an explicit release decision.

To exercise the restricted example locally, build once and run `npm run preview -- --public-demo`. It uses fictional data, temporary sessions, simulated verification and recorded examples. Live analysis, private uploads, stored chat text and real mail are unavailable. This is independent of the already deployed replay API.

## Verify the browser

```sh
npm run typecheck
npm run test:web
npm run test:web -- --screenshots
```

The browser test launches a fresh installed Chrome or Chromium. Set `WHOS_CHROME_PATH` if necessary. It uses a test provider, an in-memory mailbox, temporary data and local links. Optional screenshots of fictional screens go under the ignored `output/playwright` directory. A separate `npm run test:web -- --local-model` exercises the actual local model on the fictional WhatsApp excerpt. No cloud credential is needed.

Open [Trace lab](http://127.0.0.1:4321/trace) for the recorded before and after examples. The saved screenshots and span summaries illustrate earlier synthetic runs. Replaying them does not contact Sentry or create another model run. Automated accessibility checks cover selected screens. Real phone hardware, screen readers and live services need separate verification before a release.

# The Who’s In? planner

## Run it on this computer

From the repository root, use Node.js 22.14 or later and npm.

```sh
npm ci
npm run app
```

Open [the website](http://127.0.0.1:4321/) and choose **Open the sample trip**, or go straight to [the plan](http://127.0.0.1:4321/plan). The first tab gets a fictional Goa weekend and an organizer session. The bar at the top leads to **Plan**, **Costs**, **Decisions** and **Ask**. On a phone it is at the bottom. The round button at the right of the top bar switches between the light, dark and sea glass colors. On a phone they are in the menu. The browser remembers the choice. In this mode **Sign in** shows a sample code. It sends no email and opens the sample trip. Refreshing the tab keeps the session while it is valid. A new tab without that session starts a separate workspace. **Stopping the server destroys the local sandbox.** Use example data for the walkthrough.

The default server listens on loopback, ignores the repository's `.env`, uses in-memory PGlite, serves the local fonts and artwork, and simulates mail. It cannot start a WhatsApp session or send a real invitation. Set `WHOS_WEB_PORT` before starting to use another port. The npm build writes static files to `dist/web`. Rebuild after changing browser code and restart after changing server code.

## Try the approval flow

1. Open **View chat**. The highlighted reply changes one person's stay. Inspect the recorded Sentry trace. This example replays fictional messages and a recorded proposal.
2. Open **Review changes**. The Friday room costs ₹6,000. Four shares of ₹1,500 become three shares of ₹2,000. Enter ₹4,500 and then ₹4,501 to see how a single rupee changes the approval list. Return to ₹6,000.
3. Select a new check-in owner. The task needs their acceptance. Remove the attendance change and check which dependent suggestions disappear. Restore the changes you want and create proposals.
4. In **Decisions**, confirm the RSVP as the organizer. A participant can also confirm their own attendance. Conflicting replies show up in **People** for explicit resolution.
5. Select **Invite**, choose the person and access scope, create a link and choose **Try as…**. Routine access covers replies and tasks. Finance access shows personal shares and decisions. Full access combines them.
6. Choose **Answer** and enter the simulated code, or press **Use it**. Then press **Yes** or **No**. Only that press records the decision. An increase takes effect only after every affected payer accepts. A decline leaves the old amount in place. No money moves.
7. Return to the organizer to check **Expenses**, **Decisions** and **History**. Use workspace settings to reset the sample. Resetting replaces the example and revokes its links. It leaves other plans alone.

Start another plan from **My plans** or the plan title. The itinerary supports dates, venues, tasks and participant replies. **Ask planner** answers questions from the current plan. A what-if preview can lead to proposals. Check the proposed changes and the participant-visible reason before saving.

**Overview** lists every open point under **To check**: conflicting replies, answers that a changed date made invalid, requests that somebody declined, shares of people who are not going, tasks without an owner, open questions, payments without a receipt and missing replies. Select a line to go to the place where you can settle it. **Up to date** appears only when nothing is open. The bell shows the same list. It gets a red dot for everything except missing replies.

Escape, the X, a click outside and the Back button of a phone close a window. If you have typed something, the app asks before it closes. An import is a page of its own. It keeps your messages and findings while you look at another page, until you reload or close the tab. If the connection breaks while something is saved, press the button again. The app repeats the same request, so nothing is added twice. The pages turn off the automatic translation of browsers, because it changes the page and can stop the app.

## Bring a selected conversation

Use only material you have permission to process. The organizer decides which messages to include, how to resolve identities and whether any masked text should be kept.

1. For local analysis, run Ollama with `qwen3.5:4b` installed on this computer. The sandbox uses its loopback endpoint, one CPU-bound run at a time. Model inference can take several minutes, particularly on a low-memory machine. The example trip and Trace lab work without it.
2. Choose **Import chat**, or open `/import`. The page has five steps, and you can go back to any of them. Paste text, select a WhatsApp TXT or ZIP containing one transcript, or select JSON exported by Telegram, Instagram or Messenger. Up to ten files and 20 MB of combined input can be read in the browser. Export without media. If a Telegram file holds several chats, the app lists them and reads only the one you choose. For long conversations use the [checkpointed history workflow](history.md).
3. On macOS the local sandbox can also read one PNG up to 6 MB with Apple Vision. This requires the Swift command line tools. Approve the image transfer to the local process first. Check every recognized speaker and line before using it.
4. Review dates, uncertain rows, reply links, aliases and the exact selection. The list opens at the newest messages and shows the day and time of each one. Times without a time zone are read on the clock of the plan. When a date such as 05/06/27 can be read in two ways, the app says how it read it, and one button under **Choose many, or correct a line** switches to the other order. Search for a word and use **See it in the chat** to see the messages around it. A plan needs matching people and activities for the agent to suggest changes. Add them before importing. Map a sender only if you know who they are. Chats with names only show two people with the same name as one sender.
5. Inspect the masked text. Names of the senders and of all people in the plan are hidden. If a name is also an ordinary word, such as May, the app asks whether to hide it. Under **Hide more words**, add what the automatic pass missed, with commas between the phrases. A single analysis accepts at most 180 selected messages. A large selection may still exceed a model's context or call budget. Choose a shorter exchange including the invitation and relevant replies.
6. Approve the selection and run the analysis. **Stop** ends it and keeps your selection. If a run fails, the page says why and your selection stays too. Leaving the page, or closing or reloading the tab, stops the run. If somebody changes the plan in the meantime, the app loads the change and goes on. In local mode these messages go to the process on this computer. A connected server configured for cloud inference asks for separate approval before sending the reviewed selection. Never assume free text is anonymous.
7. Check supporting messages, unresolved questions and the trace. The findings show the original messages. Only the model gets the masked text. **Back** opens the earlier steps again and keeps the findings until you change something there. A message about a payment shows who seems to have paid whom. Correct the details if needed, choose the bill and request the confirmation, or skip it. It stays a report until the recipient confirms the receipt. Choose **See what it changes** and check the references. One step holds up to 30 messages. If a big group answered, the window shows the next changes after you have saved the first ones. Answers that already have an open request are left out. By default only source references are attached. Check specific excerpts only if the organizer should keep their masked text. Changing the selection clears those approvals. A message that you corrected before the analysis is saved as edited by you, not as the original message. Excerpts can be removed under **History → Sources & agent runs**, including from historical views. Removing a quote leaves the decision and its reference in place.

The browser imports files and pasted messages. The separate [unofficial linked-device connector](whatsapp-sync.md) remains opt-in. A selection limits which groups the worker processes. Linking the browser still grants WhatsApp account access.

## Private links and connected mode

Treat a personal link like a password. The app reads the credential from the fragment, clears it from the address bar and uses per-tab session storage. Do not share it in a screenshot, chat log or issue. Anyone holding a routine link can act within that scope until it expires or the organizer revokes it. Links from a loopback server only work on that same computer. Opening a second browser profile is a convenient way to test them.

`npm run app:connected` starts the [persistent backend](backend.md) with this client on port 4317 by default. This mode loads `.env`. Check database, provider, mail and telemetry settings first. A configured email service enables sign-in at `/signin`. The page sends the code by itself after the sixth digit. Authorized devices signing in to the same server see the same plans, decisions and approved excerpts. Sign-in ends after about 24 hours without use. Without email settings only the sample trip opens. Only one server at a time can use the saved data. Real financial verification needs a registered contact and a working delivery channel. The server still binds to loopback. Cross-device deployment needs a separately configured private origin, HTTPS and an explicit release decision.

To exercise the restricted example locally, build once and run `npm run preview -- --public-demo`. It uses fictional data, temporary sessions, simulated verification and recorded examples. Live analysis, private uploads, stored chat text and real mail are unavailable. The import page still reads a chat inside the browser, and for the sample message it shows a saved answer. This is independent of the already deployed replay API.

## Verify the browser

```sh
npm run typecheck
npm run test:web
npm run test:web -- --screenshots
```

The browser test launches a fresh installed Chrome or Chromium. Set `WHOS_CHROME_PATH` if necessary. It uses a test provider, an in-memory mailbox, temporary data and local links. Optional screenshots of fictional screens go under the ignored `output/playwright` directory. A separate `npm run test:web -- --local-model` exercises the actual local model on the fictional WhatsApp excerpt. No cloud credential is needed.

Open [How it was tested](http://127.0.0.1:4321/tests) for the recorded before and after examples. The saved screenshots and span summaries illustrate earlier synthetic runs. Replaying them does not contact Sentry or create another model run. Automated accessibility checks cover selected screens. Real phone hardware, screen readers and live services need separate verification before a release.

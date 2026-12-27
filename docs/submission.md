---
title: "Sentry showed zero issues. Why did my agent count Raj twice?"
published: false
tags: devchallenge, sentrychallenge
---

*This is a submission for the [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02)*

## What I Built

Raj was on the Saturday pottery list. Then he wrote this.

> Messed up the dates. Take me off Saturday pottery and put me down for Sunday pottery instead.

My agent put him on **both lists**. Sentry showed six successful spans, zero issues and a response in 4.44 seconds. The agent had no questions for the organizer.

![Sentry pottery trace with a resolved outcome, a mismatch and one extra seat](https://whos-in-seven.vercel.app/evidence/pottery-before.jpg)

Which step lost half a sentence?

**Who’s In?** is for the person scrolling back through a group chat before booking a room, a cab or a class. It builds a roster for each invitation, links decisions to messages and asks for clarification when evidence is missing. It can preview a shared bill, but everyone paying more must approve their own increase.

Claude Haiku 5.5 reads the chat and proposes who’s in and who’s out. My TypeScript code checks that proposal and counts the seats. You can reach the agent through a web app, a command line or a Node.js API. None of them can make bookings or move money.

## Demo

[Watch the 100-second demo](https://whos-in-seven.vercel.app/evidence/whos-in.mp4) · [Read the transcript](https://whos-in-seven.vercel.app/evidence/demo-transcript.txt)

The video is silent and older than the web app. At 0:08 you see a fictional Goa chat. Aman agrees to two hotel nights, then says “Friday nahi, Saturday hi aaunga” (“I’ll only come on Saturday”). At 0:15 the agent reads it, replayed from the timestamped output of a real command-line run. It drops Friday and keeps Saturday. The last 20 seconds show a separate database demo with simulated mail.

**Try the agent’s logic without an account.** These links return JSON. Claude’s answers are recorded, so they stay the same. The server reruns my code on them each time.

- Compare [pottery](https://whos-in-seven.vercel.app/api/replay/pottery) with [the clinic](https://whos-in-seven.vercel.app/api/replay/clinic), another fictional chat. `rulesAloneFixOriginal` says whether my new code can fix Claude’s old answer. It’s false for pottery and true for the clinic. I explain why below.
- Compare a [₹4,500](https://whos-in-seven.vercel.app/api/replay/hotel?room=4500) room with a [₹4,501](https://whos-in-seven.vercel.app/api/replay/hotel?room=4501) one. Look at `preview.expenseApprovals`. Split three ways, ₹4,500 is still the ₹1,500 each person agreed to. One extra rupee means all three must approve.

**There’s also a web app, which runs on my computer and isn’t hosted.** The organizer sees Aman’s message and what it does to the bill. A ₹6,000 room goes from four shares of ₹1,500 to three of ₹2,000.

![Review changes screen with Aman’s message, his Friday cancellation and three shares rising from 1,500 to 2,000 rupees](evidence/app-review.jpg)

Neha, Priya and Rahul each get a private link. Neha checks her own amount, confirms it with a one-time code, then votes. If anyone declines, the old shares stay.

![Neha’s page on a phone-sized screen, showing her share rising from 1,500 to 2,000 rupees with buttons to decline or review the increase](evidence/app-approval.jpg)

This sample trip starts from a recorded suggestion, simulates the codes and sends no email. If you import a new chat, the app reads it with a small local model, Qwen 3.5 4B, by default. The traces and scores in this article all come from Haiku.

## Code

The repository is private. This is the check that caught Raj’s extra seat. Every test chat has a labeled answer. When the agent finishes, the check compares its roster with that answer and writes the result on the trace’s root span.

```ts
const observed = observe(chat, result.roster)
const score = assess(c, observed)
t.annotate({
  'plan.result': score.exact ? 'pass' : 'mismatch',
  'plan.extra_seats': score.extraSeats,
  'plan.lost_seats': score.lostSeats,
})
```

Claude never sees the labeled answers. The agent writes its own `plan.outcome` on the same span. `resolved` means it has no questions left. `mismatch` means the roster disagrees with the label. **Both can be true on the same trace.**

A real chat has no label, so it gets no score. Its trace still records how many confirmations Claude proposed and how many seats my code kept. A gap isn’t always a bug, but it tells me where to look.

## How I Traced My Agent with Sentry

I used `@sentry/node` and `Sentry.startSpan`. In Sentry’s Agent Activity timeline, a short roster trace has one `gen_ai.invoke_agent` root and five children.

| Child span | What happens |
| --- | --- |
| `gen_ai.chat` | Haiku requests evidence. |
| `resolve_identity` | Local code assigns stable speaker aliases. |
| `retrieve_evidence` | The tool returns messages and reply links. |
| `gen_ai.chat` | Haiku proposes invitations and attendance changes. |
| `detect_conflicts` | The tool processes changes in order and counts seats. |

Claude can ask for only one tool, `retrieve_evidence`. My code runs the others in a fixed order. Every tool gets a `gen_ai.execute_tool` span. Chat spans record the provider’s token counts.

The [Goa trace in the video](https://whos-in-seven.vercel.app/evidence/agent-recording.json) adds `simulate_change`, `calculate_expenses` and `request_approval` to work out who needs to agree. The root took **3.939 seconds** for two model calls and six tools, with 2,539 input and 501 output tokens.

I kept messages, names, prompts and model responses out of Sentry. For each fictional test, the trace ID lets me find the corresponding proposal saved locally.

I also drop error events, so exception text can’t leak. That means an exception in this agent shows up as a failed span, never as an issue. Pottery had six successful spans and still got the answer wrong.

## What the Traces Showed

### Pottery lost an instruction

The root had `outcome=resolved`, `result=mismatch` and `extra_seats=1`. Raj’s message `a6` appeared once in the proposed updates. It confirmed Sunday. The Saturday cancellation was missing.

Even if Claude had returned both changes, my code would have rejected them. It let each message change only one invitation. I changed that check and Claude’s instructions. Now one message can update several invitations, **once each**.

The new trace went from seven updates to eight. `reused_sources` counts messages used more than once, and it went from zero to one. That was `a6`, which now cancelled Saturday and confirmed Sunday. The pottery link above has both recordings.

### The clinic lost a correction

An adoption clinic needed Sunday volunteers. Min first answered “Maybe”, then wrote this.

> Maybe was my answer this morning. It's a definite yes now. Put me on the list.

`detect_conflicts` received two confirmations from Claude and returned one confirmed seat. Haiku understood the correction. My code saw “Maybe” at the start and overrode it. It also treated “Not sure how to say this but I can't make it” as tentative.

I narrowed the rule to uncertainty about the current decision. Running Claude’s **original** answer through the new code fixed the clinic roster. Pottery still failed because the answer had no cancellation in it.

That’s what the two replay links test. Sometimes the fastest way to debug an agent is to stop calling the model.

### The dorm had the right total and the wrong night

> Please move my reservation from Friday to Saturday. I need only the Saturday bed.

Two people had Friday beds. This message came after 640 unrelated ones. The agent counted two beds, which was correct. It had both of them on Friday.

All ten spans succeeded, with `extra_seats=1` and `lost_seats=1`. Claude’s first read had found both changes. In long chats, my agent sends tricky messages back to Claude for a second look. That second look kept Saturday but dropped the Friday cancellation. Then my code set Saturday aside too, because the message was far from the invitation and had no reply link. The agent did ask the organizer which night was meant, but its list was still wrong.

The new code checks the person’s booking and both offers, then treats the move as one change. Running the saved answer through it fixed the roster without calling Claude again.

That rule was still too narrow. I widened it, so a plain “Please move my booking from Friday to Saturday” now works while both offers are recent. Further back in the chat, it needs a reply link. Without one, the person stays on Friday and the organizer gets a question.

### Did the fixes hold up?

| Fictional chats | Before | After |
| --- | ---: | ---: |
| First 36, tested twice | 11/36 and 12/36 | 36/36 twice |
| Next 100, after the pottery and clinic fixes | 95/100 | 100/100 |
| 50 held back until those 100 passed | Not run | 50/50 |
| 36 harder chats, including the dorm | 34/36 | 36/36 |

An exact match needs the right invitations, people, final statuses, guests, counts, decisive message IDs and clarification reasons. The 95/100 run added or lost **zero seats**. It missed two necessary questions, asked two needless ones and dropped a tent reservation after the last person cancelled. An empty list still matters if somebody has to return the tent.

The first three groups, six more short chats and five long ones make 197. All 197 ran five times as the code changed. The scores were **197, 197, 196, 196 and 197**. Neither miss changed a headcount. One cited the wrong message for a cancellation. The other listed an extra dinner with nobody in it.

With the 36 harder chats included, the latest pass matched all **233**. The median trace took **3.043 seconds**, with 7.218 seconds at p95. Most of these chats are tiny, with 187 at five messages or fewer. The five long group chats, with 236 to 607 messages, took 14 to 32 seconds each. The whole pass made 480 model calls with 814,655 input and 136,486 output tokens. That’s about **$0.150** at [Haiku 5.5 rates](https://platform.claude.com/docs/en/about-claude/pricing), excluding hosting and Sentry.

The public [run ledger](https://whos-in-seven.vercel.app/evidence/accuracy.csv) stops before that pass. Its 494 runs are the 95/100 baseline and the first two passes over the 197 chats. The dorm and later results are in my private repository.

These are regression tests. Accuracy on private conversations remains unmeasured.

## Traces and Screenshots

The first pottery trace is at the top of this post. Its second model call took 3.59 of the 4.44 seconds, and the root shows the extra seat.

**Pottery after.** Six operations, 4.11 seconds, zero extra seats.

![Revised Sentry pottery trace showing a pass and no extra seats](https://whos-in-seven.vercel.app/evidence/pottery-fixed.jpg)

**Clinic before.** The last tool took 0.27 milliseconds to turn two confirmations into one confirmed seat.

![Sentry conflict check with two confirmation claims, one confirmed seat and three tentative replies](https://whos-in-seven.vercel.app/evidence/clinic-before.jpg)

**Clinic after.** Both confirmations survived. One tentative reply remained.

![Revised Sentry conflict check with two confirmed seats and one tentative reply](https://whos-in-seven.vercel.app/evidence/clinic-fixed.jpg)

## Bonus

The first model call only had to request evidence, but I was sending it all the roster rules too. Moving them to the second call cut the first pottery call from **952 to 571 tokens**. The second call grew, so total input fell by only 88. Fewer output tokens did the rest, taking the whole trace from 3,836 to 3,614.

The trace also shows a saving I haven’t made. That first call has no real choice to make, yet it took 0.99 of the 4.11 seconds. My code could load the messages itself.

A 607-message running club chat revealed a different problem. A short trace has six spans. This one stopped at five, so the roster tool never ran. A repeat run hit the 8,192-token output limit. Splitting the history into batches, keeping reply context and rechecking ambiguous sign-ups recovered 17 bus passengers, 19 water volunteers and 28 breakfast places.

*AI disclosure. I chose the product scope, approval rules and test goals. OpenAI Codex helped build the backend, created fictional tests, ran the evaluations and wrote the first version of this article. Claude Code checked it against the results, updated it and fixed bugs in the code. **[CONFIRM BEFORE PUBLISHING: which AI tool helped build the web app?]** Claude Haiku 5.5 was the model being tested.*

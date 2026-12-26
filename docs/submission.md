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

Which step lost half a sentence?

**Who’s In?** is for the person scrolling back through a group chat before booking a room, a cab or a class. It builds a roster for each invitation, links decisions to messages and asks for clarification when evidence is missing. It can preview a shared bill, but everyone paying more must approve their own increase.

One TypeScript agent runs a custom tool loop with Claude Haiku 5.5. It works through a CLI and a Node.js API. It can’t make bookings or move money.

## Demo

[Watch the 100-second demo](https://whos-in-seven.vercel.app/evidence/whos-in.mp4) · [Read the transcript](https://whos-in-seven.vercel.app/evidence/demo-transcript.txt)

At 0:15, the agent reads a fictional Goa chat. Aman initially agrees to two hotel nights, then says “Friday nahi, Saturday hi aaunga” (“I’ll only come on Saturday”). The agent drops Friday, keeps Saturday and previews a ₹6,000 room going from four shares of ₹1,500 to three of ₹2,000.

**Try it without an account.** These links return JSON. The server reruns the decision logic on recorded Claude proposals, so you can hold the model output constant.

- Compare [pottery](https://whos-in-seven.vercel.app/api/replay/pottery) with [the clinic](https://whos-in-seven.vercel.app/api/replay/clinic). Why does `rulesAloneFixOriginal` change from false to true?
- Compare [₹4,500](https://whos-in-seven.vercel.app/api/replay/hotel?room=4500) with [₹4,501](https://whos-in-seven.vercel.app/api/replay/hotel?room=4501). Look at `preview.expenseApprovals`. One extra rupee pushes three people above their agreed ₹1,500 each.

In the final 20 seconds, Neha declines. Her original share holds. A revised split goes through only after fresh approvals. That separate database demo uses simulated mail.

## Code

I added a check inside the open agent span. Here’s the core of the benchmark.

```ts
const observed = observe(chat, result.roster)
const score = assess(c, observed)
t.annotate({
  'plan.result': score.exact ? 'pass' : 'mismatch',
  'plan.extra_seats': score.extraSeats,
  'plan.lost_seats': score.lostSeats,
})
```

The model never sees the reference answers. `resolved` means the agent has no questions left. `mismatch` means the answer disagrees with the labeled test. **Both can be true on the same trace.**

## How I Traced My Agent with Sentry

I used `@sentry/node` and `Sentry.startSpan`. In Sentry’s Agent Activity timeline, a short roster trace has one `gen_ai.invoke_agent` root and five children.

| Child span | What happens |
| --- | --- |
| `gen_ai.chat` | Haiku requests evidence. |
| `resolve_identity` | Local code assigns stable speaker aliases. |
| `retrieve_evidence` | The tool returns messages and reply links. |
| `gen_ai.chat` | Haiku proposes invitations and attendance changes. |
| `detect_conflicts` | The tool processes changes in order and counts seats. |

Tools use `gen_ai.execute_tool`. Chat spans record the provider’s token counts. The [Goa trace in the video](https://whos-in-seven.vercel.app/evidence/agent-recording.json) adds `simulate_change`, `calculate_expenses` and `request_approval` to work out who needs to agree. The root took **3.939 seconds** for two model calls and six tools, with 2,539 input and 501 output tokens.

I kept messages, names, prompts and model responses out of Sentry. For each fictional test, the trace ID lets me find the corresponding proposal saved locally.

## What the Traces Showed

### Pottery lost an instruction

The root had `outcome=resolved`, `result=mismatch` and `extra_seats=1`. Raj’s message `a6` appeared once in the proposed updates. It confirmed Sunday. The Saturday cancellation was missing.

Even if Claude had returned both changes, the validator would have rejected the repeated source ID. I changed the extraction instructions and validator to allow one update **per message and invitation pair**.

The revised trace went from seven updates to eight. `reused_sources` went from zero to one. The same `a6` now cancelled Saturday and confirmed Sunday.

### The clinic lost a correction

> Maybe was my answer this morning. It's a definite yes now. Put me on the list.

The final tool received two confirmation claims and returned one confirmed seat. Haiku understood the correction. My code saw “Maybe” at the start and overrode it. It also treated “Not sure how to say this but I can't make it” as tentative.

I narrowed the rule to uncertainty about the current decision. Running the **original** model output through the new code fixed the clinic roster. Pottery still failed because the proposal lacked a cancellation.

That’s what the two replay links test. Sometimes the fastest way to debug an agent is to stop calling the model.

### Did the fixes hold up?

| Fictional chats | Before | After |
| --- | ---: | ---: |
| First 36, tested twice | 11/36 and 12/36 | 36/36 twice |
| Next 100, later baseline | 95/100 | 100/100 |
| 50 held back until the later fixes | Unseen | 50/50 |

I checked invitations, people, final statuses, guests, counts, decisive message IDs and clarification reasons. The 95/100 run added or lost **zero seats**. It missed two necessary questions, asked two needless ones and dropped a tent reservation after the last person cancelled. An empty list still matters if somebody has to return the tent.

Two complete passes each matched **197/197** cases covering 2,850 messages, including six more short chats and five long ones. The [run ledger](https://whos-in-seven.vercel.app/evidence/accuracy.csv) shows the release repeat took a median **2.915 seconds** per trace and 6.613 seconds at p95. Its 401 model calls used 631,511 input and 115,875 output tokens, about **$0.121** at [Haiku 5.5 rates](https://platform.claude.com/docs/en/about-claude/pricing), excluding hosting and Sentry. These are regression tests. Accuracy on private conversations remains unmeasured.

## Traces and Screenshots

**Pottery before.** The second model call took 3.59 of the 4.44 seconds. The root shows the extra seat.

![Sentry pottery trace with a resolved outcome, a mismatch and one extra seat](https://whos-in-seven.vercel.app/evidence/pottery-before.jpg)

**Pottery after.** Six operations, 4.11 seconds, zero extra seats.

![Revised Sentry pottery trace showing a pass and no extra seats](https://whos-in-seven.vercel.app/evidence/pottery-fixed.jpg)

**Clinic before.** The last tool took 0.27 milliseconds to turn two confirmation claims into one confirmed seat.

![Sentry conflict check with two confirmation claims, one confirmed seat and three tentative replies](https://whos-in-seven.vercel.app/evidence/clinic-before.jpg)

**Clinic after.** Both confirmations survived. One tentative reply remained.

![Revised Sentry conflict check with two confirmed seats and one tentative reply](https://whos-in-seven.vercel.app/evidence/clinic-fixed.jpg)

## Bonus

The first model call only had to request evidence. Moving the extraction rules to the second call cut the first pottery call from **952 to 571 tokens**. The whole trace fell from 3,836 to 3,614.

A 607-message running club chat revealed a different problem. There was **no sixth span**. The roster tool had never run. A diagnostic repeat hit the 8,192-token output limit. Splitting the history into batches, keeping reply context and rechecking ambiguous sign-ups recovered 17 bus passengers, 19 water volunteers and 28 breakfast places.

*AI disclosure. I chose the product scope, approval rules and test goals. OpenAI Codex helped build the backend, created fictional tests, ran the evaluations and generated this article from the results. Claude Haiku 5.5 was the model being tested.*

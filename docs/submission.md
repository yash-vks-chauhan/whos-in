---
title: "Six spans, zero issues and one double booking. Debugging Who’s In? with Sentry"
published: false
tags: devchallenge, sentrychallenge
---

*This is a submission for the [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02)*

## What I Built

Raj had already signed up for Saturday pottery when he sent this message.

> Messed up the dates. Take me off Saturday pottery and put me down for Sunday pottery instead.

My agent gave him a seat on **both days**. Sentry showed six completed spans, zero issues and a response in 4.44 seconds. The agent had no questions for the organizer.

That's a bad time to tell someone it's safe to book.

**Who’s In?** helps the person who ends up scrolling back through a group chat to work out who’s actually coming. It makes a separate list for each invitation, tracks guests and changes of mind, and points back to the messages behind each decision. When it can't tell which invitation “me too” belongs to, the organizer gets a question.

I built the agent in TypeScript on Node.js with a custom tool loop and Claude Haiku 5.5. It can also preview how a cancellation would change a shared bill. Anyone whose share increases has to approve the new amount.

## Demo

[Watch the 100-second demo](evidence/whos-in.mp4)

Here's the entire fictional Hinglish chat from the Goa test. Aman’s first two replies both mean “yes, me.” Only their reply links tell us which night he meant.

| Speaker | Message | In reply to |
| --- | --- | --- |
| Neha | Friday ko hotel mein kaun rukega? | |
| Neha | Saturday night hotel stay? | |
| Aman | Haan, main | Friday |
| Aman | Haan, main | Saturday |
| Aman | Friday nahi, Saturday hi aaunga | Friday |

Aman is coming only on Saturday. The live run dropped him from Friday’s preview, kept Saturday and calculated what that would mean for a ₹6,000 room. Three people would pay ₹2,000 each instead of four paying ₹1,500. Nothing was written to the plan.

In a separate end-to-end backend run with a simulated inbox, Aman confirmed his cancellation. Neha declined the increase, so the original split stayed in place. Rahul and Priya then each approved ₹2,250, keeping Neha at ₹1,500. Retrying an approval applied the split only once. No email or payment went out.

## Code

I made the double booking visible by comparing the finished roster with a reference answer while the Sentry root span was still open. Here's part of the evaluator.

```ts
const score = assess(c, observed);
t.annotate({
  'plan.result': score.exact ? 'pass' : 'mismatch',
  'plan.extra_seats': score.extraSeats,
  'plan.lost_seats': score.lostSeats,
});
```

The model never sees the answer key. On a regular chat the agent can report that it finished without questions, but only a labeled test can tell me whether it got the roster right.

## How I Traced My Agent with Sentry

I used `@sentry/node` and `Sentry.startSpan` to give each short roster benchmark one `gen_ai.invoke_agent` root with five children, visible in **Agent Activity → Timeline**.

| Span | What happens here |
| --- | --- |
| `gen_ai.chat` | Haiku requests the conversation. |
| `resolve_identity` | Local code assigns stable speaker aliases. |
| `retrieve_evidence` | The tool retrieves the messages and available reply links. |
| `gen_ai.chat` | Haiku proposes invitations and attendance changes. |
| `detect_conflicts` | Local code processes the changes in order and counts confirmed seats. |

The tools use `gen_ai.execute_tool`. The separate Goa preview added `simulate_change`, `calculate_expenses` and `request_approval` to identify who needed to agree. That trace took **5.561 seconds** across two model calls and six tools. The model spans recorded 2,473 input and 580 output tokens.

Every test used synthetic chats with aliased authors. I kept prompts, names, messages and model replies out of Sentry. To explain mistakes, I paired trace counters with proposals saved locally.

## What the Traces Showed

### A message can do two things

On the pottery trace, filtering the root’s **Attributes** by `plan` showed `outcome=resolved` alongside `result=mismatch` and `extra_seats=1`. The saved proposal contained Raj’s Sunday confirmation. His Saturday cancellation was missing.

My validator had treated each message ID as unique across all updates. Even if the model had proposed both changes, the validator would have rejected them. I changed the instructions and the validator to allow one update **per message and invitation pair**. The same source could now cancel Saturday and confirm Sunday. The revised proposal had eight updates instead of seven. Meera got Saturday. Raj got Sunday.

### The model was right about the clinic

> Maybe was my answer this morning. It's a definite yes now. Put me on the list.

The `detect_conflicts` span showed two proposed confirmations and only one confirmed seat. In this chat nobody brought a guest or withdrew a confirmed place, so the difference was worth investigating.

Haiku understood the correction. My code saw “Maybe” at the start and overrode it. The same rule turned “Not sure how to say this but I can't make it” into a tentative RSVP. I narrowed the rule to uncertainty about the current decision. The clinic ended up with two confirmed volunteers, one tentative and one cancellation.

I replayed the original model proposals offline on 30 development and control chats. Changing the local roster logic alone took the score from **11/30 to 27/30**. That left three cases where I needed to change extraction.

### How often did it work?

The main suite had 36 chats, 420 messages and 69 invitations. An exact match required the right people, statuses, guest counts, invitation totals, decisive message IDs and clarification reasons tied to the right messages. I didn't grade wording.

| Two runs of the same 36 chats | Original | Revised |
| --- | ---: | ---: |
| Exact matches per run | 11/36, 12/36 | 36/36, 36/36 |
| Extra / missing seats combined | 7 / 30 | 0 / 0 |
| Unnecessary questions combined | 122 | 0 |
| Required questions retained | 56/56 | 56/56 |
| Median root duration | 4.756 s | 4.472 s |
| 95th percentile | 8.766 s | 7.691 s |
| Total tokens | 286,783 | 266,171 |

These are regression results. Even the six initially reserved examples informed the fixes. I froze both versions and tried **six fresh chats**. Both got the seats right. The original asked ten extra questions and invented an empty activity. The revised agent passed all six, but its median response took 441 ms longer. Real-world accuracy remains unmeasured.

Including diagnostics, the short roster benchmarks produced 225 traces, 450 model calls and 1,350 spans. I checked selected traces in Sentry and used local SDK summaries for totals. Root durations exclude startup and the final flush. At [Anthropic’s Haiku 5.5 rates](https://platform.claude.com/docs/en/about-claude/pricing), 661,785 input and 194,928 output tokens cost an estimated **$0.164** in model usage, excluding Sentry charges and the separate Goa preview.

## Traces and Screenshots

**Pottery, before.** The root shows zero issues and one extra seat. The second model call took 3.59 of the 4.44 seconds.

![Sentry pottery trace before the change, with resolved outcome, mismatch and one extra seat](evidence/pottery-before.jpg)

**Pottery, after.** The same six operations finished in 4.11 seconds. The evaluator recorded a pass and zero extra seats.

![Sentry pottery trace after the change, with a pass and zero extra seats](evidence/pottery-fixed.jpg)

**Clinic, before.** Select the last tool. It took just 0.27 ms to turn two model confirmation claims into one confirmed seat.

![Sentry conflict check showing two claims, one confirmed and three tentative](evidence/clinic-before.jpg)

**Clinic, after.** The model still proposed two confirmations. Both now reached the roster.

![Sentry conflict check showing two claims, two confirmed and one tentative](evidence/clinic-fixed.jpg)

## Bonus

The first model call only had to request the evidence. I was paying to send the full extraction rules before it even had the messages. Moving those rules to the second call cut the first call in the pottery traces from **952 to 571 tokens**. Across the two main passes, total usage fell 7.2% alongside the other changes.

Then I tried five longer group histories totaling 1,800 messages. The original agent rejected them before tracing even started. With only the input limits raised, it passed two of five. A 607-message running club test stopped on the second model call after 28.13 seconds. The missing sixth span told me the roster check never ran. A diagnostic repeat hit `max_tokens` at 8,192 output tokens.

I split extraction into ranges of up to 210 messages, keeping the whole selected chat available as context. If the output cuts off, the agent discards it and retries smaller ranges. After this and further fixes, all five regression cases passed twice. The running club runs took 34.35 and 37.68 seconds and recovered 17 bus passengers, 19 water volunteers and 28 breakfast places, with one guest name still to ask for. Repeating context costs extra input tokens. The long tests are separate from the cost estimate above.

The most useful trace for me was still the 0.27 ms clinic tool. Sorting by duration would have sent me straight past the code that lost a volunteer.

*AI disclosure — I used OpenAI Codex to help implement the agent, create synthetic tests, analyze results and draft this post. Claude Haiku 5.5 ran the traced planning tasks.*

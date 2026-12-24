# Planning facts and questions

[Planning](../src/domain/planning.ts) is a local, read-only layer. It can work with the approved conversation, with saved plan records, or with both. It makes no model calls, sends no notifications and changes no bookings.

## Reading messages

Pass a validated, approved `Chat` to `extractFacts`. Each candidate has a kind, value, speaker alias and source message IDs. `resolveIdentity` assigns the aliases. Two people with the same display name need distinct, stable participant IDs.

| Example text | Result to review |
| --- | --- |
| Meet on Friday, 4 June 2027 at Central Station at 17:00 | One date, a venue and a time |
| Kal shaam 7 baje India Gate pe milte hain | India Gate, 7 baje and the literal day reference Kal |
| Goa ya Manali chalein? | Two destination options and a clarification |
| I am free after 7pm | Speaker availability, separate from the group's schedule |
| Mujhe veg food pasand hai | Speaker preference |
| Can someone book the minibus by Friday? | Unassigned task with a Friday deadline |
| I'll do it! as a direct reply to that request | Proposed owner is the reply author. Evidence includes the request and reply. |

For a task, `participant` identifies the source speaker and `owner` identifies the proposed responsible person. A single quoted request can be claimed explicitly. A duplicate name or a quote referring to several requests needs review. A deadline belongs to the task. Relative days, ambiguous numeric dates and informal times retain their wording. Always confirm the calendar date, clock time and time zone before making reservations.

## Asking a question

`askPlan(question, context)` returns `answer`, a deduplicated list of `sources`, and a `clarification` flag. The caller controls the evidence boundary and must provide only records and excerpts the person asking may see. Use the same participant IDs in `names`, `actor`, task ownership, attendance, shares and balances. Supply `actor` for first-person questions. Keep alias-to-person mappings consistent when combining records with chat extractions.

| Question | Evidence used |
| --- | --- |
| Who is confirmed for the cab? | Current activity roster, confirmed places including guests, and RSVP history |
| Why did Mei cancel? | Current status and the final approved excerpt if available. If only references remain, the reason stays unknown. |
| Where is the Sunday hike? | Agreed activity details first. A chat suggestion remains pending confirmation. |
| Who is responsible for the driver? | Recorded task owner and deadline, or a clearly labelled chat proposal |
| What is my share of the cab? | The selected expense and the asking person's allocated share |
| How much does Mei owe? | Net posted ledger per currency across the plan. If missing, the answer asks about payments. |
| What was decided? | Supplied decisions and agreed facts |
| What still needs review? | Open questions, unresolved attendance replies, unassigned tasks and conflicting schedule suggestions |

Supply amounts as integer minor units. The caller calculates `balances` using the validated ledger and supplies `balanceSources`. A positive balance means money is owed to that participant. Each currency is shown independently. The layer never converts currency, infers payment from a message or authorizes a cost increase.

## Limits and checks

These rules recognize common English and Romanized Hindi forms. They can miss indirect wording, sarcasm, spelling variants, multi-part assignments or changes that depend on unstated context. Competing chat suggestions may belong to separate activities. Use `activity` on saved facts for activity-specific answers. The extractor has no calendar, routing or live venue lookup. Treat excerpts as quoted data and escape them when displaying them in a client.

Run `npm test -- tests/planning.test.ts` for the [offline cases](../tests/planning.test.ts). They cover provenance, task claims, ambiguous names, agreement precedence, independent activities, approved excerpts and ledger precision.

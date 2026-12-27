# Shared expenses

[The money module](../src/domain/money.ts) computes shares, identifies who must approve a higher contribution and reconciles confirmed transfers against the current expense versions. It runs in memory. A balance does not initiate a transfer or verify a bank transaction.

## Amounts and rounding

Enter whole minor units such as 1,250 paise for ₹12.50. Every individual amount must be a safe integer. The currency field accepts a three-letter uppercase code. The caller chooses the correct minor unit for the currency. Different currencies have separate ledgers, with no conversion.

```ts
import { split, increases, validateShares } from './src/domain/money.js';

const equal = split(100, ['c', 'a', 'b']);                  // { a: 34, b: 33, c: 33 }
const weighted = split(100, ['a', 'b', 'c'], { a: 2, b: 1, c: 1 });
validateShares(100, weighted);                              // { a: 50, b: 25, c: 25 } is valid
const needApproval = increases(equal, weighted);            // ['a']
```

- `split` starts with each person's exact proportional allocation rounded down. Give remaining units to the largest fractional remainders first. Ties go to ascending participant IDs, using code-unit order so language settings and input order cannot change the result.
- Participants must be unique. A weight map must cover exactly those participants. A zero weight is allowed if another participant has positive weight. Omit weights for an equal split.
- `validateShares` requires a nonempty map of nonnegative amounts adding up exactly to the total. A preview can total zero. Stored expenses require a positive total and version.
- `increases` treats an absent contributor as having a previous share of zero. It returns sorted IDs, including any new positive contributors. Every person in that list must approve an increase before the caller applies it. The function itself records no approvals.

Arithmetic uses `bigint` internally to preserve exact products, sums and remainders. API values stay JSON numbers. An unsafe final balance raises a range error.

## Reading balances

Call `balances(expenses, payments)` for **one plan at a time**. Supply one current record per expense and one current record per receipt in ledger order. Each stored expense includes the payer, activity, currency, total, shares, ID and version. The strict schemas reject unknown fields. Strip plan-specific metadata such as titles and source lists before passing expenses.

Positive balances mean a person should receive money. Negative balances mean a person owes money. Each expense credits the person who paid the full bill and debits each contributor for their share. Each confirmed transfer credits its sender and debits its recipient. Balances add up to zero within each currency.

For example, B paid ₹12 and the agreed shares are ₹5 for A, ₹4 for B and ₹3 for C. The table uses paise.

| State of the plan | A | B | C |
| --- | ---: | ---: | ---: |
| Initial expense | −500 | +800 | −300 |
| A reports paying B 200 | −500 | +800 | −300 |
| B confirms that receipt | −300 | +600 | −300 |
| A withdraws and B approves an increase to 900 | +200 | +100 | −300 |
| B refunds A 200 and the refund is confirmed | 0 | +300 | −300 |

Historical payments still count when a share is reduced to zero or removed. That allows an overpayment to appear as credit due back to the former contributor. A payer can cover a bill even when they have no personal share.

## Revised prices

To preview a revised quote for an existing bill, include `{"kind":"split","expense":"room","newTotal":620000}` in `changes`. The preview returns both `previousTotal` and `total` for a price change. Omit `shares` for equal shares or supply the exact allocation. Keep the original payer and currency.

Without `shares`, a request for a new price splits the bill equally among everybody who is going. That includes a person who must confirm a changed date again. The preview warns if this replaces unequal shares or leaves out somebody who has not said yes. To keep a different split, send `shares`.

A changed reply follows another rule, because nobody asked for a new price. The people who already share the bill keep sharing it until they say no. If the organizer previews a “maybe” for somebody, the preview offers a split without that person, and the organizer can leave it unselected. People who joined the activity in the same preview share it too. Somebody who only confirmed the activity, and never shared this bill, is not added silently. The preview and the list of open points name that person. A bill with unequal shares is never replaced with equal ones. Its new shares have to be entered.

Each proposed price replaces any pending offer for the same expense. Its votes and one-time codes stay bound to the old version, even for a participant whose proposed amount is identical. The agreed price, shares and confirmed transfers stay in place until approval.

A smaller bill can still increase an individual share. For example, a ₹6,000 room split four ways costs ₹1,500 each. A new quote of ₹5,400 split three ways costs ₹1,800 each. All three need to verify and approve. If nobody pays more, the organizer must explicitly accept the lower price using the authenticated organizer session. No participant code is required in that case.

## Receipts and corrections

Each receipt includes a unique ID, its expense ID, `from`, `to`, positive `amount`, `kind`, `status` and a unique opaque `source` reference. Receipt IDs and sources are unique across the plan, including pending reports. Reuse the same receipt record when its status changes. Keep personal payment credentials out of source references.

| Kind | Direction and effect when confirmed |
| --- | --- |
| `payment` | Contributor reimburses the expense payer. |
| `refund` | Expense payer sends money back to another participant. |
| `adjustment` | Reverse part or all of an earlier confirmed payment or refund on the same expense. Set `adjusts` to that receipt's ID and swap the endpoints. |

The API asks before it saves an unusual report. `review_overpayment` means a payment is higher than the share that is still open, and `review_refund` means more is returned than was paid. Send `excess:true` after checking. A correction above the original amount is refused with `correction_too_large`. Corrections that still wait for confirmation count too. A wrong report that nobody has confirmed yet can be withdrawn with `DELETE /plans/{id}/payments/{payment}`. Confirmed money needs a correction instead.

A reported transfer changes no balances. Confirmed corrections preserve the original record. Cumulative reversals cannot exceed its amount, and an adjustment cannot reverse another adjustment. For a mistaken 500-unit payment that was actually 450, record one confirmed 50-unit adjustment in the opposite direction. Use a refund for money actually returned, so the same return is not counted twice.

The caller verifies membership, who reported or confirmed the receipt, approval state and authorization. The calculator checks amounts, reference integrity and direction. A receipt inherits the currency and payer of the referenced bill. Preserve both when revising its shares.

## Verification

The [ledger tests](../tests/ledger-invariants.test.ts) exercise 10,000 reproducible allocations and 3,000 hotel quote scenarios. They compare fractional remainders, total minor units and the set of people paying more, then check vote order, refusal, stale proposals and the final balance. No real payments, contacts or email are involved.

Run `npm test -- tests/money.test.ts` for offline examples covering rounding, invalid records, approvals, pending transfers, reversals, refunds after roster changes, currency isolation and safe integer boundaries.

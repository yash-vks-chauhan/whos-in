import { z } from 'zod';

// Compare opaque IDs by code unit, independent of the device's locale.
const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const reserved = (key: string) => key === 'prototype' || Object.hasOwn(Object.prototype, key);
const id = z
  .string()
  .regex(/^[A-Za-z0-9_.:-]{1,128}$/)
  .refine((key) => !reserved(key), 'Reserved ID');
const units = z.int().nonnegative();
const max = BigInt(Number.MAX_SAFE_INTEGER);

// z.record silently omits __proto__. Check the input before it can lose a key.
const amounts = z
  .custom<Record<string, number>>((value) => {
    if (!value || typeof value !== 'object') return false;
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return false;
    return Reflect.ownKeys(value).every((key) => {
      const field = Object.getOwnPropertyDescriptor(value, key);
      return typeof key === 'string' && !reserved(key) && field?.enumerable && 'value' in field;
    });
  }, 'Expected a plain map of participant amounts')
  .pipe(z.record(id, units));

const sum = (values: Record<string, number>) =>
  Object.values(values).reduce((n, value) => n + BigInt(value), 0n);
const sharesMap = amounts.refine((map) => sum(map) <= max, 'Total shares exceed the safe integer range');
const allocation = z
  .strictObject({ total: units, shares: sharesMap })
  .refine((v) => Object.keys(v.shares).length > 0 && sum(v.shares) === BigInt(v.total), {
    path: ['shares'],
    message: 'Shares must be nonempty and add up to the total',
  });

export function validateShares(total: number, shares: Record<string, number>): void {
  allocation.parse({ total, shares });
}

/** Allocate integer minor units by largest remainder, breaking ties by ID. */
export function split(
  total: number,
  participants: string[],
  weights?: Record<string, number>,
): Record<string, number> {
  const cost = BigInt(units.parse(total));
  const people = z.array(id).min(1).parse(participants).sort(byId);
  if (new Set(people).size !== people.length) throw Error('Duplicate participant');
  const factors =
    weights === undefined ? Object.fromEntries(people.map((key) => [key, 1])) : amounts.parse(weights);
  if (Object.keys(factors).length !== people.length || people.some((key) => !Object.hasOwn(factors, key)))
    throw Error('Weights must cover exactly the selected participants');
  const denominator = sum(factors);
  if (denominator === 0n) throw Error('At least one weight must be positive');

  let remaining = cost;
  const parts = people.map((key) => {
    const product = cost * BigInt(factors[key]!);
    const floor = product / denominator;
    remaining -= floor;
    return { key, floor, remainder: product % denominator };
  });
  const ranked = parts
    .slice()
    .sort((a, b) => (a.remainder === b.remainder ? byId(a.key, b.key) : a.remainder > b.remainder ? -1 : 1));
  // The sum of n fractional pieces leaves fewer than n units to distribute.
  for (let i = 0; i < Number(remaining); i++) ranked[i]!.floor++;
  return Object.fromEntries(parts.map((p) => [p.key, Number(p.floor)]));
}

/** Everyone whose share rises, including people added with a positive share. */
export function increases(old: Record<string, number>, next: Record<string, number>): string[] {
  const before = sharesMap.parse(old);
  const after = sharesMap.parse(next);
  return Object.keys(after)
    .filter((key) => after[key]! > (before[key] ?? 0))
    .sort(byId);
}

export const expenseSchema = allocation.safeExtend({
  id,
  activity: id,
  payer: id,
  currency: z.string().regex(/^[A-Z]{3}$/),
  total: z.int().positive(),
  version: z.int().positive(),
});
export type Expense = z.infer<typeof expenseSchema>;

export const paymentSchema = z
  .strictObject({
    id,
    expense: id,
    from: id,
    to: id,
    amount: z.int().positive(),
    status: z.enum(['reported', 'confirmed']),
    source: z
      .string()
      .min(1)
      .max(256)
      .refine(
        (s) => s.trim() === s && !/[\u0000-\u001f\u007f]/u.test(s) && !reserved(s),
        'Expected an opaque receipt reference',
      ),
    kind: z.enum(['payment', 'refund', 'adjustment']),
    adjusts: id.optional(),
  })
  .refine((p) => p.from !== p.to, 'A transfer needs two distinct participants')
  .refine(
    (p) => (p.kind === 'adjustment') === (p.adjusts !== undefined) && p.adjusts !== p.id,
    'Only an adjustment must reference another receipt',
  );
export type Payment = z.infer<typeof paymentSchema>;

/**
 * Net position per currency and participant. Positive means money is owed
 * to that participant. Supply one current version per expense, then receipts
 * in ledger order. Membership and authorization are checked by the caller.
 */
export function balances(expenses: Expense[], payments: Payment[]): Record<string, Record<string, number>> {
  const accounts = new Map<string, Map<string, bigint>>();
  const current = new Map<string, Expense>();
  const receipts = new Map<string, Payment>();
  const sources = new Set<string>();
  const reversed = new Map<string, bigint>();

  function post(currency: string, person: string, amount: bigint) {
    const ledger = accounts.get(currency) ?? new Map<string, bigint>();
    ledger.set(person, (ledger.get(person) ?? 0n) + amount);
    accounts.set(currency, ledger);
  }

  for (const bill of z.array(expenseSchema).parse(expenses)) {
    if (current.has(bill.id)) throw Error('Duplicate expense ID');
    current.set(bill.id, bill);
    post(bill.currency, bill.payer, BigInt(bill.total));
    for (const [person, amount] of Object.entries(bill.shares)) post(bill.currency, person, -BigInt(amount));
  }

  for (const p of z.array(paymentSchema).parse(payments)) {
    if (receipts.has(p.id)) throw Error('Duplicate payment ID');
    if (sources.has(p.source)) throw Error('Duplicate receipt source');
    const bill = current.get(p.expense);
    if (!bill) throw Error('Unknown expense');
    const amount = BigInt(p.amount);
    if (p.kind === 'adjustment') {
      const prior = receipts.get(p.adjusts!);
      if (
        !prior ||
        prior.status !== 'confirmed' ||
        prior.kind === 'adjustment' ||
        prior.expense !== p.expense ||
        prior.from !== p.to ||
        prior.to !== p.from
      )
        throw Error('Adjustment must reverse a prior confirmed payment or refund on the same expense');
      const total = (reversed.get(prior.id) ?? 0n) + amount;
      if (total > BigInt(prior.amount)) throw Error('Adjustment exceeds the original receipt');
      if (p.status === 'confirmed') reversed.set(prior.id, total);
    } else if (p.kind === 'payment' ? p.to !== bill.payer : p.from !== bill.payer) {
      throw Error('Payments go to the expense payer and refunds come from the payer');
    }
    receipts.set(p.id, p);
    sources.add(p.source);
    if (p.status === 'confirmed') {
      post(bill.currency, p.from, amount);
      post(bill.currency, p.to, -amount);
    }
  }

  // Combine all exact entries first so transient intermediate amounts never
  // introduce rounding errors or make validity depend on expense order.
  return Object.fromEntries(
    [...accounts].map(([currency, ledger]) => [
      currency,
      Object.fromEntries(
        [...ledger].map(([person, net]) => {
          if (net > max || net < -max) throw RangeError('Balance exceeds the safe integer range');
          return [person, Number(net)];
        }),
      ),
    ]),
  );
}

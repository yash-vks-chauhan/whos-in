import { describe, expect, it } from 'vitest';
import {
  balances,
  expenseSchema,
  increases,
  paymentSchema,
  split,
  validateShares,
  type Expense,
  type Payment,
} from '../src/domain/money.js';

const max = Number.MAX_SAFE_INTEGER;

function bill(overrides: Partial<Expense> = {}): Expense {
  return {
    id: 'stay',
    activity: 'fri',
    payer: 'b',
    currency: 'INR',
    total: 1200,
    version: 1,
    shares: { a: 500, b: 400, c: 300 },
    ...overrides,
  };
}

function receipt(id: string, overrides: Partial<Payment> = {}): Payment {
  return {
    id,
    expense: 'stay',
    from: 'a',
    to: 'b',
    amount: 200,
    kind: 'payment',
    status: 'confirmed',
    source: 'proof-' + id,
    ...overrides,
  };
}

function reversal(id: string, amount: number, overrides: Partial<Payment> = {}) {
  return receipt(id, { from: 'b', to: 'a', kind: 'adjustment', adjusts: 'original', amount, ...overrides });
}

describe('minor-unit split', () => {
  it('breaks equal remainders by sorted ID without mutating inputs', () => {
    const people = ['c', 'a', 'b'];
    const weights = { c: 1, a: 1, b: 1 };
    Object.freeze(people);
    Object.freeze(weights);
    expect(split(100, people)).toEqual({ a: 34, b: 33, c: 33 });
    expect(split(2, people, weights)).toEqual({ a: 1, b: 1, c: 0 });
    expect(split(0, people)).toEqual({ a: 0, b: 0, c: 0 });
    expect(split(1, ['a', 'Z'])).toEqual({ Z: 1, a: 0 });
  });

  it('distributes by largest fractional remainder, respecting zero weight', () => {
    expect(split(7, ['a', 'b', 'c'], { a: 1, b: 2, c: 3 })).toEqual({ a: 1, b: 2, c: 4 });
    expect(split(17, ['c', 'b', 'a'], { a: 0, b: 4, c: 1 })).toEqual({ a: 0, b: 14, c: 3 });
    expect(split(2, ['c', 'a', 'b'], { a: 1, b: 1, c: 2 })).toEqual({ a: 1, b: 0, c: 1 });
  });

  it('preserves exact products and weight totals above the safe integer boundary', () => {
    const lowerHalf = 4503599627370495;
    // The slightly heavier participant wins even though their ID sorts second.
    expect(split(max, ['a', 'z'], { a: max - 1, z: max })).toEqual({ a: lowerHalf, z: lowerHalf + 1 });
    expect(split(max, ['z'], { z: max })).toEqual({ z: max });
  });

  it('conserves every unit under reordered inputs and a range of totals', () => {
    const weights = { a: 2, b: 7, c: 5, d: 0 };
    for (let total = 0; total < 100; total++) {
      const result = split(total, ['d', 'b', 'a', 'c'], weights);
      expect(result).toEqual(split(total, ['c', 'a', 'd', 'b'], weights));
      expect(Object.values(result).reduce((n, v) => n + v, 0)).toBe(total);
      for (const [key, weight] of Object.entries(weights)) {
        const fraction = (total * weight) / 14;
        expect([Math.floor(fraction), Math.ceil(fraction)]).toContain(result[key]);
      }
      validateShares(total, result);
    }
  });

  it('refuses missing, extra, duplicate and empty participation', () => {
    expect(() => split(10, [])).toThrow();
    expect(() => split(10, ['a', 'a'])).toThrow('Duplicate');
    expect(() => split(10, ['a', 'b'], { a: 1 })).toThrow('exactly');
    expect(() => split(10, ['a', 'b'], { a: 1, c: 1 })).toThrow('exactly');
    expect(() => split(10, ['a'], { a: 1, b: 1 })).toThrow('exactly');
    expect(() => split(10, ['a'], { a: 0 })).toThrow('positive');
  });

  it.each([-1, 0.5, NaN, Infinity, max + 1])('rejects an invalid numeric amount (%s)', (value) => {
    expect(() => split(value, ['a'])).toThrow();
    expect(() => split(15, ['a'], { a: value })).toThrow();
    expect(() => validateShares(1, { a: value })).toThrow();
    expect(() => increases({}, { a: value })).toThrow();
    expect(expenseSchema.safeParse(bill({ total: value })).success).toBe(false);
    expect(paymentSchema.safeParse(receipt('x', { amount: value })).success).toBe(false);
  });

  it('requires an exact nonempty allocation even for free previews', () => {
    validateShares(0, { a: 0 });
    validateShares(1, { a: 1, b: 0 });
    expect(() => validateShares(0, {})).toThrow();
    expect(() => validateShares(3, { a: 1, b: 1 })).toThrow();
    expect(() => validateShares(2, { a: 1, b: 2 })).toThrow();
    expect(() => validateShares(max, { a: max, b: 1 })).toThrow();
    expect(() => increases({ a: max, b: 1 }, {})).toThrow();
  });

  it('finds every increase including added participants and ignores unchanged, released and zero shares', () => {
    expect(increases({ b: 10, c: 20, d: 30, f: 2 }, { z: 1, a: 0, d: 29, b: 11, f: 2, e: 19 })).toEqual([
      'b',
      'e',
      'z',
    ]);
    expect(increases({}, { a: 1 })).toEqual(['a']);
    expect(increases({ a: 1 }, {})).toEqual([]);
  });
});

describe('strict ledger boundaries', () => {
  it.each([
    '',
    'blank space',
    '__proto__',
    'prototype',
    'constructor',
    'valueOf',
    'hasOwnProperty',
    'toString',
  ])('rejects unsafe participant and record IDs (%s)', (key) => {
    expect(() => split(1, [key])).toThrow();
    expect(() => validateShares(1, { [key]: 0, a: 1 })).toThrow();
    expect(() => split(1, ['a'], { [key]: 0, a: 1 })).toThrow();
    expect(expenseSchema.safeParse(bill({ id: key })).success).toBe(false);
    expect(paymentSchema.safeParse(receipt('p', { to: key })).success).toBe(false);
  });

  it('checks maps before parsing and does not silently ignore inherited, hidden or prototype keys', () => {
    const maps = [
      JSON.parse('{"__proto__":0,"a":1}'),
      Object.assign(Object.create({ inherited: 9 }), { a: 1 }),
      Object.defineProperty({ a: 1 }, 'hidden', { value: 9 }),
      { a: 1, [Symbol('b')]: 9 },
      {
        get a() {
          throw Error('Should never read an accessor');
        },
      },
    ];
    for (const shares of maps)
      expect(expenseSchema.safeParse(bill({ total: 1, shares })).success).toBe(false);
    validateShares(1, Object.assign(Object.create(null), { a: 1 }));
  });

  it('requires positive stored totals and versions, currency shape, exact shares and known fields', () => {
    expect(expenseSchema.parse(bill())).toEqual(bill());
    for (const bad of [
      { total: 0, shares: { a: 0 } },
      { version: 0 },
      { version: 1.5 },
      { total: '1200' },
      { currency: 'inr' },
      { currency: 'AB' },
      { currency: 'EUR ' },
      { total: 1199 },
      { tip: 100 },
    ])
      expect(expenseSchema.safeParse({ ...bill(), ...bad }).success).toBe(false);
  });

  it('rejects invalid receipts before posting, even when supplied to balances directly', () => {
    expect(paymentSchema.parse(receipt('p'))).toEqual(receipt('p'));
    for (const bad of [
      { status: 'paid' },
      { kind: 'transfer' },
      { amount: 0 },
      { amount: '20' },
      { from: 'b' },
      { source: '' },
      { source: ' ' },
      { source: 'rx\ny' },
      { source: ' rx' },
      { currency: 'INR' },
      { kind: 'adjustment' },
      { kind: 'adjustment', adjusts: 'p' },
      { adjusts: 'other' },
    ]) {
      const candidate = { ...receipt('p'), ...bad };
      expect(paymentSchema.safeParse(candidate).success).toBe(false);
      expect(() => balances([bill()], [candidate as Payment])).toThrow();
    }
  });
});

describe('net balances', () => {
  it('nets the payer share and conserves balances independently per currency', () => {
    expect(balances([], [])).toEqual({});
    const expenses = [
      bill(),
      bill({ id: 'food', total: 100, payer: 'a', shares: { b: 100 } }),
      bill({ id: 'cab', total: 80, payer: 'c', currency: 'USD', shares: { a: 40, b: 40 } }),
    ];
    const movements = [receipt('p'), receipt('q', { expense: 'cab', to: 'c', amount: 30 })];
    const result = balances(expenses, movements);
    expect(result).toEqual({ INR: { a: -200, b: 500, c: -300 }, USD: { a: -10, b: -40, c: 50 } });
    for (const net of Object.values(result)) expect(Object.values(net).reduce((n, v) => n + v, 0)).toBe(0);
  });

  it('never moves money on a report, including an unconfirmed reversal', () => {
    const pending = receipt('p', { status: 'reported' });
    expect(balances([bill()], [pending])).toEqual(balances([bill()], []));
    const prior = receipt('original');
    const correction = reversal('r', 200, { status: 'reported' });
    expect(balances([bill()], [prior, correction])).toEqual(balances([bill()], [prior]));
    expect(balances([bill()], [prior, correction, reversal('r2', 200)])).toEqual(balances([bill()], []));
  });

  it('preserves overpayment when shares change, including a removed contributor and a refund', () => {
    const revised = bill({ version: 2, shares: { b: 900, c: 300 } });
    const prior = receipt('paid');
    const refund = receipt('money-back', { kind: 'refund', from: 'b', to: 'a', amount: 125 });
    expect(balances([revised], [prior])).toEqual({ INR: { a: 200, b: 100, c: -300 } });
    expect(balances([revised], [prior, refund])).toEqual({ INR: { a: 75, b: 225, c: -300 } });
    expect(balances([revised], [prior, { ...refund, amount: 200 }])).toEqual({
      INR: { a: 0, b: 300, c: -300 },
    });
  });

  it('can reverse a payment in pieces or reverse a refund without rewriting either receipt', () => {
    const p = Object.freeze(receipt('original'));
    const partial = reversal('short', 50);
    expect(balances([bill()], [p, partial])).toEqual({ INR: { a: -350, b: 650, c: -300 } });
    expect(balances([bill()], [p, partial, reversal('rest', 150)])).toEqual(balances([bill()], []));
    const refund = receipt('back', { kind: 'refund', from: 'b', to: 'a', amount: 70 });
    const undo = reversal('fix', 70, { adjusts: 'back', from: 'a', to: 'b' });
    expect(balances([bill()], [p, refund, undo])).toEqual(balances([bill()], [p]));
  });

  it('rejects duplicates, orphan receipts, misdirected transfers and reuse of source across expenses', () => {
    const p = receipt('p');
    expect(() => balances([bill(), bill({ version: 2 })], [])).toThrow('Duplicate expense');
    expect(() => balances([], [p])).toThrow('Unknown expense');
    expect(() => balances([bill()], [p, { ...p, source: 'different' }])).toThrow('Duplicate payment');
    expect(() =>
      balances(
        [bill(), bill({ id: 'cab' })],
        [p, receipt('q', { expense: 'cab', source: p.source, status: 'reported' })],
      ),
    ).toThrow('Duplicate receipt source');
    expect(() => balances([bill()], [{ ...p, to: 'c' }])).toThrow('payer');
    expect(() => balances([bill()], [{ ...p, kind: 'refund' }])).toThrow('payer');
  });

  it('rejects forward, unconfirmed, wrong-direction, cross-expense or excess adjustments', () => {
    const p = receipt('original');
    const correction = reversal('fix', 101);
    const bills = [bill(), bill({ id: 'other' })];
    for (const payments of [
      [correction, p],
      [{ ...p, status: 'reported' as const }, correction],
      [p, { ...correction, from: 'a', to: 'b' }],
      [p, { ...correction, to: 'c' }],
      [p, { ...correction, expense: 'other' }],
      [p, reversal('fix', 201)],
      [p, correction, reversal('again', 100)],
      [p, correction, reversal('again', 1, { from: 'a', to: 'b', adjusts: 'fix' })],
    ])
      expect(() => balances(bills, payments)).toThrow(/Adjustment/);
  });

  it('uses exact intermediate balances and refuses unsafe final balances', () => {
    const big = bill({ total: max, shares: { a: max } });
    const increment = bill({ id: 'one', total: 1, shares: { a: 1 } });
    expect(() => balances([big, increment], [])).toThrow(RangeError);
    const restore = receipt('restore', { amount: 1 });
    expect(balances([big, increment], [restore])).toEqual({ INR: { a: -max, b: max } });
    const opposite = bill({ id: 'undo', payer: 'a', total: 1, shares: { b: 1 } });
    expect(balances([big, increment, opposite], [])).toEqual(balances([opposite, big, increment], []));
  });
});

import assert from 'node:assert/strict';
import { test } from 'vitest';
import { split } from '../src/domain/money.js';
import { goa, Problem, recordAttendance } from '../src/domain/plan.js';
import { simulate, prepare, selection, decide, invalidate, openProposal } from '../src/domain/proposals.js';
import { ledger } from '../src/server/workspace.js';

// A fixed sequence keeps failing examples reproducible under any test order.
function sequence(seed: number) {
  return (bound: number) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * bound);
  };
}
function totalUnits(shares: Record<string, number>) {
  return Object.values(shares).reduce((sum, amount) => sum + BigInt(amount), 0n);
}

test('ten thousand uneven allocations conserve every unit and respect the remainder ranking', () => {
  const pick = sequence(2654435769);
  const names = ['Z', 'q', '14', '3', 'Y', 'A', 'x', 'k', 's', 't', 'n', 'v', 'm', 'l'];
  for (let i = 0; i < 10_000; i++) {
    const people = names.slice(0, 1 + pick(names.length));
    const total =
      i % 4 === 0 ? Number.MAX_SAFE_INTEGER - pick(100) : i % 3 === 0 ? pick(14) : pick(1_000_000_000);
    const weights = Object.fromEntries(
      people.map((id, index) => [
        id,
        i % 5 === 0 ? 1 : index === 0 && i % 7 === 0 ? Number.MAX_SAFE_INTEGER : pick(9),
      ]),
    );
    if (!totalUnits(weights)) weights.Z = 1;
    const actual = split(total, people, weights);
    assert.equal(totalUnits(actual), BigInt(total));
    assert.deepEqual(actual, split(total, people.slice().reverse(), weights));
    const denominator = totalUnits(weights);
    const ranks = people.map((key) => {
      const numerator = BigInt(total) * BigInt(weights[key]!);
      const extra = BigInt(actual[key]!) - numerator / denominator;
      assert(extra === 0n || extra === 1n);
      if (numerator % denominator === 0n) assert.equal(extra, 0n);
      return { key, remainder: numerator % denominator, extra };
    });
    // Compare every winner with every non-winner independently of the allocation sort.
    for (const a of ranks.filter((r) => r.extra))
      for (const b of ranks.filter((r) => !r.extra))
        assert(
          a.remainder > b.remainder || (a.remainder === b.remainder && a.key < b.key),
          'Incorrect rounding in allocation ' + i,
        );
  }
}, 30_000);

const problem = (status: number, code: string) => (err: unknown) =>
  err instanceof Problem && err.status === status && err.code === code;

test('three thousand price and vote sequences preserve the old agreement until the last required approval', () => {
  const pick = sequence(2128898687);
  const base = goa('trip');
  const participants = Object.keys(base.participants);
  const t = '2026-12-26T00:00:00Z';
  const observed = new Set<string>();
  for (let i = 0; i < 3000; i++) {
    const plan = structuredClone(base);
    const total = i % 11 === 0 ? 600000 : i % 7 === 0 ? 600000 - pick(3) : 1 + pick(1_300_000);
    const weights = Object.fromEntries(participants.map((id) => [id, i % 11 === 0 ? 1 : pick(9)]));
    if (!totalUnits(weights)) weights.aman = 1;
    const shares = split(total, participants, weights);
    const input = selection.parse({
      revision: plan.revision,
      changes: [{ kind: 'split', expense: 'room', newTotal: total, shares }],
      select: [0],
      reason: 'New hotel quote',
    });
    const preview = simulate(plan, input);
    assert.deepEqual(plan, base);
    if (!preview.items.length) {
      assert.deepEqual(shares, base.expenses.room!.shares);
      observed.add('unchanged');
      continue;
    }
    const payingMore = participants.filter((id) => shares[id]! > base.expenses.room!.shares[id]!).sort();
    if (total < base.expenses.room!.total && payingMore.length) observed.add('lower bill, higher share');
    const required = payingMore.length ? payingMore : ['organizer'];
    assert.deepEqual(preview.items[0]!.item.required, required);
    const proposal = prepare(plan, input, () => 'quote')[0]!;
    const key = proposal.id;
    assert.equal(proposal.state, 'pending');
    const wrong = payingMore.length ? 'organizer' : 'aman';
    assert.throws(() => openProposal(plan, key, 1, wrong), problem(403, 'wrong_person'));
    if (i % 6 === 0) {
      recordAttendance(plan, 'fri', 'aman', 'cancelled', 'organizer', []);
      invalidate(plan);
      assert.equal(plan.proposals[0]!.state, 'stale');
      assert.throws(() => openProposal(plan, key, 1, required[0]!), problem(409, 'proposal_closed'));
      assert.deepEqual(plan.expenses, base.expenses);
      observed.add('stale');
      continue;
    }
    const order = required.map((person) => ({ person, rank: pick(999) })).sort((a, b) => a.rank - b.rank);
    const rejection = i % 5 === 0 ? pick(order.length) : -1;
    for (const [index, { person }] of order.entries()) {
      assert.deepEqual(plan.expenses, base.expenses);
      const amount = person === 'organizer' ? undefined : shares[person]!;
      if (amount !== undefined) {
        assert.throws(
          () => decide(plan, key, 1, person, true, t, amount),
          problem(403, 'verification_required'),
        );
        assert.throws(
          () => decide(plan, key, 1, person, true, t, amount + 1, t),
          problem(409, 'changed_amount'),
        );
      }
      const state = decide(
        plan,
        key,
        1,
        person,
        index !== rejection,
        t,
        amount,
        amount === undefined ? undefined : t,
      );
      assert.throws(
        () => openProposal(plan, key, 1, person, amount),
        problem(409, state === 'pending' ? 'already_decided' : 'proposal_closed'),
      );
      observed.add(state);
      if (index === rejection) {
        assert.equal(state, 'declined');
        assert.deepEqual(plan.expenses, base.expenses);
        break;
      }
      if (index === order.length - 1) {
        assert.equal(state, 'applied');
        assert.deepEqual(plan.expenses.room!.shares, shares);
        assert.equal(plan.expenses.room!.version, 2);
        if (!payingMore.length) observed.add('organizer reduction');
      } else {
        assert.equal(state, 'pending');
        assert.deepEqual(plan.expenses, base.expenses);
      }
    }
    assert.deepEqual(plan.payments, base.payments);
    assert.deepEqual(plan.expenses.taxi, base.expenses.taxi);
    assert.equal(totalUnits(ledger(plan).INR!), 0n);
  }
  assert.deepEqual(
    observed,
    new Set([
      'lower bill, higher share',
      'organizer reduction',
      'unchanged',
      'stale',
      'declined',
      'applied',
      'pending',
    ]),
  );
}, 30_000);

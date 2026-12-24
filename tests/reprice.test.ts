import { expect, test } from 'vitest';
import { goa, type Plan, type Proposal } from '../src/domain/plan.js';
import { createApi } from '../src/server/api.js';
import { database } from '../src/server/db.js';
import {
  decide,
  prepare,
  requiresVerification,
  selection,
  simulate,
  simulation,
  type Preview,
} from '../src/domain/proposals.js';

type Change = Preview['changes'][number];
const at = '2026-12-24T14:00:00Z';
const proof = '2026-12-24T13:59:30Z';
const price = (newTotal: number, shares?: Record<string, number>) => ({
  kind: 'split' as const,
  expense: 'room',
  newTotal,
  shares,
});
const leaving: Change = { kind: 'attendance', activity: 'fri', person: 'aman', after: 'cancelled' };

function trip() {
  const plan = goa('goa');
  let serial = 0;
  const preview = (...changes: Change[]) => simulate(plan, simulation.parse({ revision: 1, changes }));
  const propose = (...changes: Change[]) => {
    const input = selection.parse({
      revision: 1,
      changes,
      select: changes.map((_, i) => i),
      reason: 'Hotel sent a revised quote',
      sources: ['quote'],
    });
    const saved = prepare(plan, input, () => 'p' + ++serial);
    return saved.map((p) => plan.proposals.find((row) => row.id === p.id)!);
  };
  const vote = (p: Proposal, actor: string, amount?: number, verifiedAt?: string, accept = true) =>
    decide(plan, p.id, p.version, actor, accept, at, amount, verifiedAt);
  return { plan, preview, propose, vote };
}

test('a two-paise increase needs exactly the two rounded-up shares, without changing the expense early', () => {
  const { plan, preview, propose, vote } = trip();
  const initial = structuredClone(plan);
  const item = preview(price(600002)).items[0]!.item;
  const shares = { aman: 150001, neha: 150001, priya: 150000, rahul: 150000 };
  expect(item).toMatchObject({
    previousTotal: 600000,
    total: 600002,
    before: initial.expenses.room!.shares,
    after: shares,
    expenseVersion: 1,
    required: ['aman', 'neha'],
  });
  expect(requiresVerification(item)).toBe(true);
  expect(plan).toEqual(initial);
  const proposal = propose(price(600002))[0]!;
  expect(() => vote(proposal, 'organizer')).toThrow('wrong_person');
  expect(() => vote(proposal, 'priya', 150000, proof)).toThrow('wrong_person');
  expect(() => vote(proposal, 'aman', 150000, proof)).toThrow('changed_amount');
  expect(() => vote(proposal, 'aman', 150001)).toThrow('verification_required');
  expect(proposal.votes).toEqual([]);
  expect(vote(proposal, 'aman', 150001, proof)).toBe('pending');
  expect(plan.expenses).toEqual(initial.expenses);
  expect(vote(proposal, 'neha', 150001, proof)).toBe('applied');
  expect(plan.expenses.room).toEqual({
    ...initial.expenses.room,
    total: 600002,
    shares,
    version: 2,
    sources: ['quote'],
  });
  expect(() => vote(proposal, 'neha', 150001, proof)).toThrow('proposal_closed');
  expect(plan.expenses.taxi).toEqual(initial.expenses.taxi);
  expect(plan.payments).toEqual(initial.payments);
  expect(plan.paymentSources).toEqual(initial.paymentSources);
  expect(preview(price(600003)).items[0]!.item).toMatchObject({
    expenseVersion: 2,
    previousTotal: 600002,
    required: ['priya'],
    before: shares,
  });
});

test.each([true, false])('a pure reduction waits for an explicit organizer decision, accept=%s', (accept) => {
  const { plan, propose, vote } = trip();
  plan.demo = false;
  plan.payments.push({
    id: 'refund',
    expense: 'room',
    from: 'rahul',
    to: 'aman',
    source: 'paid-back',
    status: 'confirmed',
    amount: 10000,
    kind: 'refund',
  });
  plan.paymentSources.refund = ['proof2'];
  const before = structuredClone(plan);
  const proposal = propose(price(480000))[0]!;
  expect(proposal).toMatchObject({
    state: 'pending',
    votes: [],
    item: { required: ['organizer'], previousTotal: 600000, total: 480000 },
  });
  expect(requiresVerification(proposal.item)).toBe(false);
  expect(() => vote(proposal, 'rahul', 120000, proof)).toThrow('wrong_person');
  expect(() => vote(proposal, 'organizer', 480000)).toThrow('changed_amount');
  expect(plan.expenses).toEqual(before.expenses);
  expect(vote(proposal, 'organizer', undefined, undefined, accept)).toBe(accept ? 'applied' : 'declined');
  expect(proposal.votes).toEqual([{ person: 'organizer', at, accept }]);
  if (accept)
    expect(plan.expenses.room).toMatchObject({
      version: 2,
      total: 480000,
      shares: { aman: 120000, neha: 120000, priya: 120000, rahul: 120000 },
    });
  else expect(plan.expenses).toEqual(before.expenses);
  expect(plan.payments).toEqual(before.payments);
  expect(plan.paymentSources).toEqual(before.paymentSources);
  expect(() => vote(proposal, 'organizer')).toThrow('proposal_closed');
});

test('a lower quote with higher individual shares still needs every affected person’s verification', () => {
  const { plan, propose, vote } = trip();
  const original = structuredClone(plan.expenses.room);
  const shares = { aman: 0, neha: 170000, priya: 150000, rahul: 179999 };
  const proposal = propose(price(499999, shares))[0]!;
  expect(proposal.item.required).toEqual(['neha', 'rahul']);
  expect(requiresVerification(proposal.item)).toBe(true);
  expect(() => vote(proposal, 'organizer')).toThrow('wrong_person');
  expect(vote(proposal, 'neha', 170000, proof)).toBe('pending');
  expect(() => vote(proposal, 'rahul', 179999, undefined, false)).toThrow('verification_required');
  expect(vote(proposal, 'rahul', 179999, proof, false)).toBe('declined');
  expect(plan.expenses.room).toEqual(original);
  const retry = propose(price(499999, shares))[0]!;
  expect(vote(retry, 'rahul', 179999, proof)).toBe('pending');
  expect(vote(retry, 'neha', 170000, proof)).toBe('applied');
  expect(plan.expenses.room).toMatchObject({ version: 2, total: 499999, shares });
});

test('superseding the price discards approvals even when one individual share is identical', () => {
  const { plan, propose, vote } = trip();
  const earlier = propose(price(640000))[0]!;
  vote(earlier, 'aman', 160000, proof);
  const newer = propose(price(620000, { aman: 160000, neha: 160000, priya: 150000, rahul: 150000 }))[0]!;
  expect(earlier).toMatchObject({ state: 'stale', version: 1 });
  expect(newer).toMatchObject({ state: 'pending', version: 2, votes: [], item: { previousTotal: 600000 } });
  expect(() => vote(earlier, 'neha', 160000, proof)).toThrow('proposal_closed');
  expect(() => decide(plan, newer.id, earlier.version, 'neha', true, at, 160000, proof)).toThrow(
    'proposal_closed',
  );
  expect(vote(newer, 'neha', 160000, proof)).toBe('pending');
  expect(plan.expenses.room).toMatchObject({ total: 600000, version: 1 });
  expect(vote(newer, 'aman', 160000, proof)).toBe('applied');
  expect(plan.expenses.room).toMatchObject({ total: 620000, version: 2 });
  expect(earlier.votes).toHaveLength(1);
});

test('replaces an organizer-only reduction when a later price calls for participant approvals', () => {
  const { plan, propose, vote } = trip();
  const earlier = propose(price(400000))[0]!;
  const increase = propose(price(600001))[0]!;
  expect(() => vote(earlier, 'organizer')).toThrow('proposal_closed');
  expect(increase.item.required).toEqual(['aman']);
  expect(vote(increase, 'aman', 150001, proof)).toBe('applied');
  expect(plan.expenses.room).toMatchObject({ total: 600001, version: 2 });
});

test('a drop tied to a departure waits for that departure, even when remaining shares stay unchanged', () => {
  const { plan, propose, vote } = trip();
  const [seat, cost] = propose(leaving, price(450000)) as [Proposal, Proposal];
  expect(cost).toMatchObject({
    dependencies: [seat.id],
    item: {
      required: ['organizer'],
      after: { neha: 150000, priya: 150000, rahul: 150000 },
    },
  });
  expect(() => vote(cost, 'organizer')).toThrow('waiting_for_attendance');
  expect(vote(seat, 'aman')).toBe('applied');
  expect(plan.expenses.room!.total).toBe(600000);
  expect(vote(cost, 'organizer')).toBe('applied');
  expect(plan.expenses.room!.shares).toEqual({ neha: 150000, priya: 150000, rahul: 150000 });
});

test('an outdated agreed price or expense version closes a pending discount', () => {
  for (const field of ['total', 'version'] as const) {
    const { plan, propose, vote } = trip();
    const discount = propose(price(480000))[0]!;
    plan.expenses.room![field]++;
    const changed = structuredClone(plan.expenses.room);
    expect(() => vote(discount, 'organizer')).toThrow('proposal_closed');
    expect(discount.state).toBe('stale');
    expect(discount.votes).toEqual([]);
    expect(plan.expenses.room).toEqual(changed);
  }
});

test('rejects invalid prices, missing contributors and mismatched allocations before replacing a pending offer', () => {
  const { plan, propose, preview } = trip();
  propose(price(550000));
  const initial = structuredClone(plan);
  for (const newTotal of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
    expect(() => propose(price(newTotal))).toThrow();
  for (const shares of [
    {},
    { missing: 5 },
    { aman: 4 },
    { organizer: 5 },
    { aman: 5.5 },
    JSON.parse('{"aman":5,"__proto__":0}'),
  ])
    expect(() => propose(price(5, shares))).toThrow();
  expect(() => propose({ ...price(5), expense: 'other' })).toThrow('unknown_or_existing_expense');
  expect(() =>
    propose({
      ...price(5),
      expense: 'other',
      create: {
        activity: 'fri',
        payer: 'aman',
        currency: 'INR',
        title: 'Other',
        total: 5,
      },
    }),
  ).toThrow();
  expect(() => propose(price(20), price(10))).toThrow('duplicate_change');
  expect(plan).toEqual(initial);
  plan.activities.fri!.attendance = {};
  expect(() => preview(price(480000))).toThrow('empty_contributors');
});

test('a same-price split or initial charge omits previousTotal and preserves normal verification', () => {
  const { preview } = trip();
  expect(preview(price(600000)).items).toHaveLength(0);
  const updated = preview(price(600000, { aman: 300000, rahul: 300000 })).items[0]!.item;
  const created = preview({
    kind: 'split',
    expense: 'breakfast',
    create: {
      activity: 'fri',
      payer: 'aman',
      title: 'Breakfast',
      currency: 'INR',
      total: 100,
    },
  }).items[0]!.item;
  for (const item of [updated, created]) {
    expect(item).not.toHaveProperty('previousTotal');
    expect(requiresVerification(item)).toBe(true);
  }
  expect(updated.required).toEqual(['aman', 'rahul']);
  expect(created.required).toEqual(['aman', 'neha', 'priya', 'rahul']);
});

test('demo API accepts an organizer discount and binds higher-share approvals to each revised quote', async () => {
  const db = await database();
  try {
    const api = createApi(db, { secret: 'offline-reprice-test'.repeat(2), now: () => Date.parse(at) });
    let serial = 0;
    const send = (bearer: string, path: string, body?: unknown) =>
      api({ method: body === undefined ? 'GET' : 'POST', path, bearer, body, operation: 'r' + ++serial });
    type Call = ReturnType<typeof send>;
    const ok = async <T = unknown>(call: Call) => {
      const result = await call;
      expect(result.status).toBe(200);
      return result.data as T;
    };
    const denied = async (call: Call, status: number, error: string) =>
      expect(await call).toEqual({ status, data: { error } });
    const { token: host, id } = await ok<{ token: string; id: string }>(send('', '/api/demos', {}));
    const path = '/api/plans/' + id;
    const link = async (person: string) =>
      (await ok<{ token: string }>(send(host, path + '/links', { person, scope: 'finance' }))).token;
    const aman = await link('aman'),
      neha = await link('neha');
    const read = async () => (await ok<{ plan: Plan }>(send(host, path))).plan;
    type Ref = Pick<Proposal, 'id' | 'version'>;
    const propose = async (total: number) => {
      const result = await ok<{ proposals: Ref[] }>(
        send(host, path + '/proposals', {
          revision: (await read()).revision,
          changes: [price(total)],
          select: [0],
          reason: 'Updated hotel price',
        }),
      );
      return result.proposals[0]!;
    };
    const approve = (actor: string, p: Ref, amount?: number) =>
      send(actor, '/api/proposals/' + p.id + '/decisions' + (actor === host ? '?plan=' + id : ''), {
        version: p.version,
        accept: true,
        ...(amount !== undefined ? { amount } : {}),
      });
    const target = (p: Ref, amount: number) => ({ proposal: p.id, version: p.version, amount });
    const verify = async (actor: string, p: Ref) => {
      const body = target(p, 120001);
      const { code } = await ok<{ code: string }>(send(actor, '/api/verification/start', body));
      expect(await ok(send(actor, '/api/verification/confirm', { ...body, code }))).toEqual({
        verified: true,
        decided: false,
      });
    };

    const lower = await propose(480000);
    expect((await read()).expenses.room!.total).toBe(600000);
    await denied(approve(aman, lower), 403, 'wrong_person');
    expect(await ok(approve(host, lower))).toMatchObject({ state: 'applied' });
    const discounted = await read();
    expect(discounted.expenses.room).toMatchObject({ total: 480000, version: 2 });
    expect(discounted.proposals[0]!.votes).toEqual([
      { person: 'organizer', accept: true, at: new Date(at).toISOString() },
    ]);

    const first = await propose(480001);
    await verify(aman, first);
    const revised = await propose(480002);
    expect(revised.version).toBe(first.version + 1);
    await denied(approve(host, revised), 403, 'wrong_person');
    await denied(approve(aman, first, 120001), 409, 'proposal_closed');
    // Aman's amount is unchanged, but his earlier proof belongs to a superseded quote.
    await denied(approve(aman, revised, 120001), 403, 'verification_required');
    await denied(send(aman, '/api/verification/start', target(revised, 120000)), 409, 'changed_amount');
    await verify(aman, revised);
    await denied(approve(aman, revised, 120002), 409, 'changed_amount');
    expect(await ok(approve(aman, revised, 120001))).toMatchObject({ state: 'pending' });
    expect((await read()).expenses).toEqual(discounted.expenses);
    await verify(neha, revised);
    expect(await ok(approve(neha, revised, 120001))).toMatchObject({ state: 'applied' });

    const final = await read();
    expect(final.expenses.room).toMatchObject({
      total: 480002,
      version: 3,
      shares: { aman: 120001, neha: 120001, priya: 120000, rahul: 120000 },
    });
    expect(final.proposals.map((p) => p.state)).toEqual(['applied', 'stale', 'applied']);
    expect(final.proposals[2]!.votes).toMatchObject([
      { person: 'aman', amount: 120001, verification: 'simulated' },
      { person: 'neha', amount: 120001, verification: 'simulated' },
    ]);
    expect(final.payments).toEqual(discounted.payments);
    expect(final.revision).toBe(discounted.revision + 4);
  } finally {
    await db.close();
  }
}, 30000);

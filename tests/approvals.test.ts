import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Plan } from '../src/domain/plan.js';
import { createApi } from '../src/server/api.js';
import { database, type Store } from '../src/server/db.js';

// Only the simulated inbox, a controllable clock and an in-memory database.
let db: Store;
beforeAll(async () => {
  db = await database();
}, 30000);
afterAll(async () => {
  await db?.close();
});

type Call = ReturnType<ReturnType<typeof createApi>>;
type Split = { proposal: string; version: number; amount: number };
type Target = Split | { payment: string; amount: number };
type Challenge = { code: string; expires: number; resendAt: number; mode: string };
const updated = { aman: 50000, neha: 200000, priya: 200000, rahul: 150000 };
async function ok<T = unknown>(call: Call) {
  const result = await call;
  expect(result.status, JSON.stringify(result.status === 200 ? null : result.data)).toBe(200);
  return result.data as T;
}
async function error(call: Call, status: number, reason: string) {
  expect(await call).toMatchObject({ status, data: { error: reason } });
}

async function demo() {
  let now = Date.parse('2026-12-24T12:00:00Z');
  const api = createApi(db, { now: () => now, secret: 'in-memory-tests-only'.repeat(2) });
  const { id, token } = await ok<{ id: string; token: string }>(api({ method: 'POST', path: '/api/demos' }));
  const path = '/api/plans/' + id;
  let serial = 0;
  const post = (bearer: string, path: string, body: unknown, operation = 'op-' + ++serial) =>
    api({ method: 'POST', bearer, path, body, operation });
  const get = (bearer: string, path = '/api/participant') => api({ method: 'GET', path, bearer });
  const read = () => ok<{ plan: Plan; balances: Record<string, Record<string, number>> }>(get(token, path));
  const edit = async (verb: string, body: object) =>
    post(token, path + '/' + verb, { revision: (await read()).plan.revision, ...body });
  const link = async (person: string, scope = 'all') =>
    (await ok<{ token: string }>(post(token, path + '/links', { person, scope, hours: 1 }))).token;
  const propose = async (): Promise<Split> => {
    const data = await ok<{ proposals: { id: string; version: number }[] }>(
      edit('proposals', {
        changes: [{ kind: 'split', expense: 'room', shares: updated }],
        select: [0],
        reason: 'Aman leaves early',
      }),
    );
    const p = data.proposals[0]!;
    return { proposal: p.id, version: p.version, amount: updated.neha };
  };
  const start = (actor: string, target: Target) => post(actor, '/api/verification/start', target);
  const inbox = (actor: string, target: Target) => ok<Challenge>(start(actor, target));
  const confirm = (actor: string, target: Target, code: string) =>
    post(actor, '/api/verification/confirm', { ...target, code });
  const verify = async (actor: string, target: Target) => {
    const { code } = await inbox(actor, target);
    expect(await ok(confirm(actor, target, code))).toEqual({ verified: true, decided: false });
  };
  const vote = (actor: string, { proposal, version, amount }: Split, accept = true, op?: string) =>
    post(actor, '/api/proposals/' + proposal + '/decisions', { version, amount, accept }, op);
  return {
    api,
    path,
    token,
    post,
    get,
    read,
    edit,
    link,
    propose,
    start,
    inbox,
    confirm,
    verify,
    vote,
    now: () => now,
    tick: (ms: number) => {
      now += ms;
    },
  };
}

describe('demo approval codes', () => {
  it('enforces the resend boundary, replaces the old code and clears any earlier verification', async () => {
    const d = await demo(),
      neha = await d.link('neha'),
      deal = await d.propose();
    const original = await d.inbox(neha, deal);
    expect(original).toMatchObject({
      code: expect.stringMatching(/^\d{6}$/),
      mode: expect.stringMatching(/simulated/i),
      expires: d.now() + 300000,
      resendAt: d.now() + 30000,
    });
    await ok(d.confirm(neha, deal, original.code));
    d.tick(29999);
    await error(d.start(neha, deal), 429, 'wait_before_resend');
    d.tick(1);
    let replacement = await d.inbox(neha, deal);
    // Random six-digit codes may coincide. Compare distinct simulated deliveries.
    if (replacement.code === original.code) {
      d.tick(30000);
      replacement = await d.inbox(neha, deal);
    }
    await error(d.vote(neha, deal), 403, 'verification_required');
    await error(d.confirm(neha, deal, original.code), 403, 'invalid_or_expired_code');
    await ok(d.confirm(neha, deal, replacement.code));
    await error(d.confirm(neha, deal, replacement.code), 403, 'invalid_or_expired_code');
    expect(await ok(d.vote(neha, deal))).toEqual({ state: 'pending' });
  });

  it('persists failed attempts, locks on the fifth and resets the counter on a new delivery', async () => {
    const d = await demo(),
      neha = await d.link('neha'),
      deal = await d.propose();
    const wrong = (code: string) => (code === '000000' ? '111111' : '000000');
    const first = await d.inbox(neha, deal);
    for (let n = 0; n < 5; n++)
      await error(d.confirm(neha, deal, wrong(first.code)), 403, 'invalid_or_expired_code');
    await error(d.confirm(neha, deal, first.code), 403, 'invalid_or_expired_code');
    await error(d.vote(neha, deal), 403, 'verification_required');
    d.tick(30000);
    const next = await d.inbox(neha, deal);
    for (let n = 0; n < 4; n++)
      await error(d.confirm(neha, deal, wrong(next.code)), 403, 'invalid_or_expired_code');
    await ok(d.confirm(neha, deal, next.code));
    expect(await ok(d.vote(neha, deal, false))).toEqual({ state: 'declined' });
    expect((await d.read()).plan.expenses.room!.version).toBe(1);
  });

  it('adds up the wrong codes for one person across new links and codes, without blocking others', async () => {
    const d = await demo(),
      deal = await d.propose();
    for (let round = 0; round < 2; round++) {
      const neha = await d.link('neha'),
        { code } = await d.inbox(neha, deal);
      for (let n = 0; n < 5; n++)
        await error(d.confirm(neha, deal, code === '000000' ? '111111' : '000000'), 403, 'invalid_or_expired_code');
    }
    await error(d.start(await d.link('neha'), deal), 429, 'too_many_wrong_codes');
    await d.verify(await d.link('priya'), { ...deal, amount: updated.priya });
    d.tick(3600000);
    await d.verify(await d.link('neha'), deal);
  });

  it('expires both the delivered code and unconsumed proof at the original five-minute deadline', async () => {
    const d = await demo(),
      actor = await d.link('neha'),
      deal = await d.propose();
    const first = await d.inbox(actor, deal);
    d.tick(300000);
    await error(d.confirm(actor, deal, first.code), 403, 'invalid_or_expired_code');
    const second = await d.inbox(actor, deal);
    d.tick(299999);
    await ok(d.confirm(actor, deal, second.code));
    d.tick(1);
    await error(d.vote(actor, deal), 403, 'verification_expired');
    expect((await d.read()).plan.proposals[0]!.votes).toEqual([]);
  });

  it('binds approval to the exact amount, version, proposal and personal link', async () => {
    const d = await demo(),
      first = await d.link('neha'),
      other = await d.link('neha');
    const old = await d.propose();
    await error(d.start(first, { ...old, amount: old.amount - 1 }), 409, 'changed_amount');
    await error(d.start(first, { ...old, version: 2 }), 409, 'proposal_closed');
    const sent = await d.inbox(first, old);
    await error(d.confirm(other, old, sent.code), 403, 'invalid_or_expired_code');
    await ok(d.confirm(first, old, sent.code));
    await error(d.vote(other, old), 403, 'verification_required');
    await error(d.vote(first, { ...old, amount: old.amount + 1 }), 409, 'changed_amount');
    const current = await d.propose();
    expect(current.version).toBe(old.version + 1);
    await error(d.confirm(first, old, sent.code), 409, 'proposal_closed');
    await error(d.vote(first, old), 409, 'proposal_closed');
    await error(d.confirm(first, current, sent.code), 403, 'invalid_or_expired_code');
    await error(d.vote(first, current), 403, 'verification_required');
    expect((await d.read()).plan.proposals.map((p) => p.state)).toEqual(['stale', 'pending']);
  });

  it('waits for every increased share and records a retried decision exactly once', async () => {
    const d = await demo(),
      neha = await d.link('neha'),
      priya = await d.link('priya', 'finance');
    const deal = await d.propose(),
      before = await d.read();
    await d.verify(neha, deal);
    expect(await d.read()).toEqual(before);
    await error(d.vote(priya, deal), 403, 'verification_required');
    const first = () => d.vote(neha, deal, true, 'neha-vote');
    expect(await ok(first())).toEqual({ state: 'pending' });
    expect(await ok(first())).toEqual({ state: 'pending' });
    await error(d.vote(neha, deal, false, 'neha-vote'), 409, 'operation_reused');
    await error(d.vote(neha, deal), 409, 'already_decided');
    const mid = (await d.read()).plan;
    expect(mid.revision).toBe(before.plan.revision + 1);
    expect(mid.expenses).toEqual(before.plan.expenses);
    expect(mid.proposals[0]!.votes).toMatchObject([
      {
        person: 'neha',
        verification: 'simulated',
        amount: updated.neha,
        verifiedAt: new Date(d.now()).toISOString(),
      },
    ]);
    await d.verify(priya, deal);
    expect(await ok(d.vote(priya, deal))).toEqual({ state: 'applied' });
    const after = (await d.read()).plan;
    expect(after.expenses.room).toMatchObject({ shares: updated, version: 2 });
    expect(after.proposals[0]!.votes.map((v) => v.person)).toEqual(['neha', 'priya']);
    expect(after.revision).toBe(mid.revision + 1);
  });
});

describe('personal links and financial actions', () => {
  it('presents only the recipient’s own details within the issued scope', async () => {
    const d = await demo(),
      routine = await d.link('neha', 'routine'),
      finance = await d.link('neha', 'finance');
    const aman = await d.link('aman');
    await ok(d.edit('activities', { activity: { id: 'train', title: 'Night train', date: '2027-01-14' } }));
    await ok(d.edit('questions', { id: 'q1', person: 'aman', question: 'Who has the keys?' }));
    await ok(d.edit('questions', { id: 'q2', person: 'neha', question: 'What time is your flight?' }));
    const deal = await d.propose();
    const itinerary = await ok(d.get(routine));
    expect(itinerary).toMatchObject({
      person: 'Neha',
      proposals: [],
      tasks: [],
      questions: [{ id: 'q2' }],
      activities: expect.arrayContaining([expect.objectContaining({ id: 'fri', status: 'confirmed' })]),
    });
    for (const key of ['payments', 'charges', 'balances', 'participants'])
      expect(itinerary).not.toHaveProperty(key);
    const { activities } = itinerary as { activities: { id: string }[] };
    expect(activities.map((row) => row.id)).toEqual(['train', 'fri', 'sat', 'ride']);
    const bills = await ok(d.get(finance));
    expect(bills).toMatchObject({
      person: 'Neha',
      payments: [],
      charges: expect.arrayContaining([
        { title: 'Friday hotel', amount: 150000, currency: 'INR', total: 600000, sharing: 4, payer: 'Rahul' },
      ]),
      proposals: [
        { id: deal.proposal, amount: 200000, was: 150000, increase: 50000, total: 600000, payer: 'Rahul' },
      ],
    });
    for (const key of ['tasks', 'questions', 'activities', 'participants', 'preference'])
      expect(bills).not.toHaveProperty(key);
    expect(await ok(d.get(aman))).toMatchObject({
      person: 'Aman',
      tasks: [{ title: 'Check-in' }],
      proposals: [],
      questions: [{ id: 'q1' }],
      payments: [{ id: 'deposit', incoming: false, person: 'Rahul' }],
    });
    await error(d.get(aman, d.path), 403, 'not_permitted');
    await error(d.start(routine, deal), 403, 'not_permitted');
    await error(d.vote(routine, deal), 403, 'not_permitted');
    await error(d.start(aman, deal), 403, 'wrong_person');
    const reply = (actor: string, id: string) =>
      d.post(actor, '/api/participant/response', { kind: 'answer', id, answer: 'Around noon' });
    await error(reply(finance, 'q2'), 403, 'not_permitted');
    await error(reply(routine, 'q1'), 409, 'question_unavailable');
    await ok(reply(routine, 'q2'));
    await error(reply(routine, 'q2'), 409, 'question_unavailable');
    expect((await d.read()).plan.questions.map((q) => q.answer)).toEqual([undefined, 'Around noon']);
  });

  it('requires the recipient to confirm the exact receipt separately, even for identical amounts', async () => {
    const d = await demo(),
      rahul = await d.link('rahul', 'finance'),
      neha = await d.link('neha');
    const before = await d.read(),
      amount = 15000;
    for (const from of ['neha', 'priya'])
      await ok(
        d.edit('payments', {
          id: 'paid-' + from,
          expense: 'room',
          from,
          to: 'rahul',
          amount,
          source: 'ref-' + from,
          kind: 'payment',
        }),
      );
    const target = { payment: 'paid-neha', amount };
    const receive = (payment = target.payment, value = amount) =>
      d.post(rahul, '/api/payments/' + payment + '/receipt', { amount: value });
    await error(d.start(neha, target), 409, 'receipt_unavailable');
    await error(d.start(rahul, { ...target, amount: amount + 1 }), 409, 'receipt_unavailable');
    await error(receive(), 403, 'verification_required');
    await d.verify(rahul, target);
    await error(receive('paid-priya'), 403, 'verification_required');
    await error(receive('paid-neha', amount + 1), 409, 'receipt_unavailable');
    expect((await d.read()).balances).toEqual(before.balances);
    expect(await ok(receive())).toEqual({ status: 'confirmed' });
    await error(receive(), 409, 'receipt_unavailable');
    const final = await d.read();
    expect(final.plan.payments.map((p) => p.status)).toEqual(['confirmed', 'confirmed', 'reported']);
    expect(final.balances.INR).toEqual({
      ...before.balances.INR,
      neha: before.balances.INR!.neha! + amount,
      rahul: before.balances.INR!.rahul! - amount,
    });
  });

  it('retires personal links on revocation or expiry without affecting other participants', async () => {
    const d = await demo(),
      neha = await d.link('neha'),
      second = await d.link('neha', 'finance');
    const priya = await d.link('priya'),
      deal = await d.propose();
    await d.verify(neha, deal);
    await ok(d.api({ method: 'DELETE', path: d.path + '/links/neha', operation: 'retire', bearer: d.token }));
    await error(d.vote(neha, deal), 401, 'access_unavailable');
    await error(d.get(second), 401, 'access_unavailable');
    const fresh = await d.link('neha');
    await error(d.vote(fresh, deal), 403, 'verification_required');
    d.tick(3600000 - 1);
    await ok(d.get(priya));
    d.tick(1);
    await error(d.get(priya), 401, 'access_unavailable');
    expect((await d.read()).plan.proposals[0]!.votes).toEqual([]);
  });

  it('accepts a fresh response after rescheduling and rolls back mixed stale and current replies', async () => {
    const d = await demo(),
      aman = await d.link('aman', 'routine'),
      neha = await d.link('neha', 'routine');
    const deal = await d.propose(),
      finance = await d.link('neha', 'finance');
    await d.verify(finance, deal);
    await ok(d.edit('schedule', { activity: 'fri', update: { date: '2027-01-08' } }));
    await error(d.vote(finance, deal), 409, 'proposal_closed');
    const rescheduled = (await d.read()).plan;
    expect(rescheduled.activities.fri!.attendance.aman).toMatchObject({
      status: 'tentative',
      reconfirm: true,
    });
    expect(rescheduled.activities.sat!.attendance.aman).toMatchObject({ status: 'confirmed' });
    const respond = (actor: string, items: object[]) =>
      d.post(actor, '/api/participant/response', { kind: 'attendance', items });
    const friday = { activity: 'fri', status: 'confirmed', version: 2, rosterVersion: 2 };
    await error(
      respond(aman, [friday, { activity: 'sat', status: 'cancelled', version: 1, rosterVersion: 0 }]),
      409,
      'review_activity',
    );
    expect((await d.read()).plan).toEqual(rescheduled);
    await ok(respond(aman, [friday]));
    await error(respond(neha, [friday]), 409, 'review_activity');
    await ok(respond(neha, [{ ...friday, status: 'cancelled', rosterVersion: 3 }]));
    const final = (await d.read()).plan;
    expect(final.activities.fri!.attendance.aman).toEqual({
      actor: 'aman',
      status: 'confirmed',
      sources: [],
    });
    expect(final.activities.fri!.attendance.neha).toEqual({
      actor: 'neha',
      status: 'cancelled',
      sources: [],
    });
    expect(final.activities.sat).toEqual(rescheduled.activities.sat);
    expect(final.expenses).toEqual(rescheduled.expenses);
  });
});

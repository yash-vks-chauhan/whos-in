import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attention } from '../src/domain/attention.js';
import { createApi } from '../src/server/api.js';
import { token } from '../src/server/auth.js';
import { database, type Store } from '../src/server/db.js';

let db: Store, api: ReturnType<typeof createApi>;
beforeAll(async () => {
  db = await database();
  api = createApi(db, { secret: token(), localSandbox: true });
}, 30000);
afterAll(() => db.close());

/** The fictional Goa plan: Rahul paid the Friday hotel, four people share it. */
async function goa() {
  const call = async (method: string, path: string, bearer: string, body?: unknown) => {
    const r = await api({ method, path: '/api/' + path, bearer, body, operation: token() });
    return { status: r.status, data: r.data as any };
  };
  const { id, token: host } = (await call('POST', 'demos', '', {})).data;
  const read = async () => (await call('GET', 'plans/' + id, host)).data.plan;
  const send = async (verb: string, body: object, method = 'POST') =>
    call(method, 'plans/' + id + '/' + verb, host, { revision: (await read()).revision, ...body });
  const link = async (person: string, scope = 'all') =>
    (await call('POST', 'plans/' + id + '/links', host, { person, scope })).data.token as string;
  const page = async (guest: string) => (await call('GET', 'participant', guest)).data;
  const answer = async (guest: string, activity: string, status: string) => {
    const a = (await page(guest)).activities.find((x: any) => x.id === activity);
    return call('POST', 'participant/response', guest, {
      kind: 'attendance',
      items: [{ activity, version: a.version, rosterVersion: a.rosterVersion, status }],
    });
  };
  const receive = async (guest: string, payment: string, amount: number) => {
    const target = { payment, amount };
    const { code } = (await call('POST', 'verification/start', guest, target)).data;
    await call('POST', 'verification/confirm', guest, { ...target, code });
    return call('POST', 'payments/' + payment + '/receipt', guest, { amount });
  };
  const propose = async (changes: object[], select: number[]) =>
    (await send('proposals', { changes, select, reason: 'Test' })).data.proposals as {
      id: string;
      version: number;
    }[];
  const decide = (p: { id: string; version: number }, body: object, guest?: string) =>
    call('POST', 'proposals/' + p.id + '/decisions' + (guest ? '' : '?plan=' + id), guest ?? host, {
      version: p.version,
      ...body,
    });
  return { id, host, call, read, send, link, page, answer, receive, propose, decide };
}
const pay = (id: string, from: string, amount: number, more: object = {}) => ({
  id,
  expense: 'room',
  from,
  to: 'rahul',
  amount,
  source: 'src-' + id,
  kind: 'payment',
  ...more,
});

describe('editing an activity', () => {
  it('keeps messages, replies and open approvals when only the title is corrected', async () => {
    const g = await goa();
    await g.send('evidence', { ref: 'm1', app: 'whatsapp' });
    await g.send('schedule', { activity: 'fri', update: { time: '15:00' }, sources: ['m1'] });
    const [p] = await g.propose([{ kind: 'split', expense: 'room', newTotal: 640000 }], [0]);
    const before = (await g.read()).activities.fri;
    // The form sends every field again.
    const { title, date, time, venue, destination } = before;
    const update = { title: 'Friday beach hotel', date, time, venue, destination };
    expect((await g.send('schedule', { activity: 'fri', update })).status).toBe(200);
    const plan = await g.read();
    expect(title).toBe('Friday hotel');
    expect(plan.activities.fri).toEqual({ ...before, title: 'Friday beach hotel' });
    expect(before.sources).toEqual(['m1']);
    expect(plan.proposals.find((x: any) => x.id === p!.id).state).toBe('pending');
  });

  it('clears a date, time or place, and refuses only dates and times that do not exist', async () => {
    const g = await goa();
    const cleared = await g.send('schedule', { activity: 'fri', update: { date: null, venue: null } });
    expect(cleared.status).toBe(200);
    const { fri } = (await g.read()).activities;
    expect(fri).not.toHaveProperty('date');
    expect(fri).not.toHaveProperty('venue');
    expect(fri.time).toBe('14:00');
    expect(fri.attendance.neha).toMatchObject({ status: 'tentative', reconfirm: true });
    for (const update of [
      { date: '2027-02-30' },
      { date: '2027-13-01' },
      { time: '25:00' },
      { time: '12:75' },
      { title: null },
    ])
      expect((await g.send('schedule', { activity: 'fri', update })).status).toBe(400);
    for (const update of [{ date: 'the first Friday in May' }, { time: 'around noon' }, { date: '2028-02-29' }])
      expect((await g.send('schedule', { activity: 'fri', update })).status).toBe(200);
  });

  it('asks both sides of a conflict again after the date changed', async () => {
    const g = await goa();
    const aman = await g.link('aman');
    await g.answer(aman, 'fri', 'cancelled');
    expect((await g.read()).activities.fri.attendance.aman.disputed).toBe('cancelled');
    await g.send('schedule', { activity: 'fri', update: { date: '2027-01-22' } });
    const row = (await g.read()).activities.fri.attendance.aman;
    expect(row).toMatchObject({ status: 'tentative', reconfirm: true });
    expect(row).not.toHaveProperty('disputed');
    expect((await g.page(aman)).activities.find((a: any) => a.id === 'fri')).toMatchObject({ reconfirm: true });
    expect((await g.answer(aman, 'fri', 'cancelled')).status).toBe(200);
    const settled = (await g.read()).activities.fri.attendance.aman;
    expect(settled).toMatchObject({ status: 'cancelled', actor: 'aman' });
    expect(settled).not.toHaveProperty('reconfirm');

    // The same when the organizer recorded a no and the person says yes.
    const change = { kind: 'attendance', activity: 'sat', person: 'neha', after: 'cancelled' };
    const [p] = await g.propose([change], [0]);
    await g.decide(p!, { accept: true });
    await g.answer(await g.link('neha'), 'sat', 'confirmed');
    const reply = async () => (await g.read()).activities.sat.attendance.neha;
    expect(await reply()).toMatchObject({ status: 'cancelled', disputed: 'confirmed' });
    await g.send('schedule', { activity: 'sat', update: { date: '2027-01-23' } });
    expect(await reply()).toMatchObject({ status: 'tentative', reconfirm: true });
    expect(await reply()).not.toHaveProperty('disputed');
  });
});

describe('payments', () => {
  it('refuses a second correction that could never be confirmed', async () => {
    const g = await goa();
    // The sample has a confirmed deposit of 50000 from Aman.
    const fix = (id: string, amount: number) => ({
      ...pay(id, 'rahul', amount, { kind: 'adjustment', adjusts: 'deposit' }),
      to: 'aman',
    });
    expect((await g.send('payments', fix('one', 30000))).status).toBe(200);
    expect(await g.send('payments', fix('two', 30000))).toMatchObject({
      status: 409,
      data: { error: 'correction_too_large' },
    });
    expect((await g.send('payments', { ...fix('three', 20000) })).status).toBe(200);
    const aman = await g.link('aman');
    expect((await g.receive(aman, 'one', 30000)).status).toBe(200);
  });

  it('takes back a wrong report, but never confirmed money', async () => {
    const g = await goa();
    const rahul = await g.link('rahul');
    await g.send('payments', pay('typo', 'neha', 150000));
    expect((await g.page(rahul)).payments).toContainEqual(
      expect.objectContaining({ id: 'typo', incoming: true, person: 'Neha' }),
    );
    expect((await g.send('payments/typo', {}, 'DELETE')).status).toBe(200);
    expect((await g.read()).payments.map((p: any) => p.id)).toEqual(['deposit']);
    expect((await g.receive(rahul, 'typo', 150000)).status).toBe(409);
    // The same receipt can be reported again with the right amount.
    expect((await g.send('payments', pay('right', 'neha', 15000, { source: 'src-typo' }))).status).toBe(200);
    expect((await g.receive(rahul, 'right', 15000)).status).toBe(200);
    expect(await g.send('payments/right', {}, 'DELETE')).toMatchObject({
      status: 409,
      data: { error: 'payment_confirmed' },
    });
    expect((await g.send('payments/none', {}, 'DELETE')).status).toBe(404);
    expect((await g.call('DELETE', 'plans/' + g.id + '/payments/right', rahul, { revision: 1 })).status).toBe(403);
  });

  it('asks before more is paid than owed or more is returned than was paid', async () => {
    const g = await goa();
    const code = async (body: object) => {
      const r = await g.send('payments', body);
      return r.status === 200 ? 'saved' : r.data.error;
    };
    // Neha owes 150000. Aman already paid 50000 of his 150000.
    expect(await code(pay('a', 'neha', 1500000))).toBe('review_overpayment');
    expect(await code(pay('b', 'aman', 100001))).toBe('review_overpayment');
    expect(await code(pay('c', 'aman', 100000))).toBe('saved');
    expect(await code(pay('d', 'aman', 1))).toBe('review_overpayment');
    expect(await code(pay('d', 'aman', 1, { excess: true }))).toBe('saved');
    const back = (id: string, amount: number, more = {}) => ({
      ...pay(id, 'rahul', amount, { kind: 'refund', ...more }),
      to: 'neha',
    });
    expect(await code(back('e', 100))).toBe('review_refund');
    expect(await code(back('e', 100, { excess: true }))).toBe('saved');
    const imported = {
      id: 'f',
      expense: 'room',
      from: 'priya',
      to: 'rahul',
      amount: 150001,
      currency: 'INR',
      proof: [{ ref: 'chat-1', app: 'whatsapp' }],
      reviewed: true,
    };
    expect((await g.send('import-payment', imported)).data.error).toBe('review_overpayment');
    expect((await g.send('import-payment', { ...imported, excess: true })).status).toBe(200);
    // Money that was returned is owed again.
    expect(await code(pay('g', 'neha', 150100))).toBe('saved');
    expect(await code(pay('h', 'neha', 50000))).toBe('review_overpayment');
    expect(await code(back('i', 50000))).toBe('saved');
    expect(await code(pay('h', 'neha', 50000))).toBe('saved');
  });
});

it('shows a person their own answer in a conflict and what each bill is about', async () => {
  const g = await goa();
  const priya = await g.link('priya');
  await g.answer(priya, 'sat', 'cancelled');
  const page = await g.page(priya);
  expect(page.activities.find((a: any) => a.id === 'sat')).toMatchObject({
    status: 'confirmed',
    disputed: true,
    answer: 'cancelled',
  });
  expect(page.activities.find((a: any) => a.id === 'fri')).toMatchObject({ disputed: false, reconfirm: false });
  expect(page.activities.find((a: any) => a.id === 'fri')).not.toHaveProperty('answer');
  expect(page.charges).toContainEqual({
    title: 'Friday hotel',
    amount: 150000,
    currency: 'INR',
    total: 600000,
    sharing: 4,
    payer: 'Rahul',
  });
  // Two different replies are a conflict to settle first, not a share to review.
  const [p] = await g.propose([{ kind: 'attendance', activity: 'fri', person: 'priya', after: 'cancelled' }], [0]);
  await g.decide(p!, { accept: true });
  const points = async () => attention(await g.read(), String).filter((x) => x.activity === 'fri').map((x) => x.kind);
  expect(await points()).toEqual(['share']);
  await g.answer(priya, 'fri', 'confirmed');
  expect(await points()).toEqual(['conflict']);
});

it('an organizer replaces a person’s own answer only after saying so', async () => {
  const g = await goa();
  const neha = await g.link('neha');
  await g.send('schedule', { activity: 'fri', update: { time: '16:00' } });
  await g.answer(neha, 'fri', 'cancelled');
  const [p] = await g.propose([{ kind: 'attendance', person: 'neha', activity: 'fri', after: 'confirmed' }], [0]);
  expect(await g.decide(p!, { accept: true })).toMatchObject({
    status: 409,
    data: { error: 'review_direct_reply' },
  });
  expect((await g.read()).activities.fri.attendance.neha.status).toBe('cancelled');
  expect((await g.decide(p!, { accept: true, resolve: true })).status).toBe(200);
  expect((await g.read()).activities.fri.attendance.neha).toMatchObject({
    status: 'confirmed',
    actor: 'organizer',
  });
});

it('the two steps of the web app replace an own answer while a request for it is open', async () => {
  const g = await goa();
  const neha = await g.link('neha');
  await g.send('schedule', { activity: 'sat', update: { time: '16:00' } });
  await g.answer(neha, 'sat', 'cancelled');
  await g.propose([{ kind: 'attendance', person: 'neha', activity: 'sat', after: 'confirmed' }], [0]);
  const save = (more: object = {}) =>
    g.send('attendance', { activity: 'sat', person: 'neha', status: 'confirmed', ...more });
  expect((await save()).status).toBe(200);
  expect((await g.read()).activities.sat.attendance.neha.disputed).toBeTruthy();
  expect((await save({ resolve: true })).status).toBe(200);
  expect((await g.read()).activities.sat.attendance.neha).toMatchObject({ status: 'confirmed', actor: 'organizer' });
  expect((await g.read()).activities.sat.attendance.neha.disputed).toBeUndefined();
});

it('counts a direct reply as the answer to the same request', async () => {
  const g = await goa();
  await g.propose(
    [
      { kind: 'attendance', person: 'aman', activity: 'fri', after: 'cancelled' },
      { kind: 'split', expense: 'room' },
    ],
    [0, 1],
  );
  const aman = await g.link('aman');
  expect((await g.answer(aman, 'fri', 'cancelled')).status).toBe(200);
  const plan = await g.read();
  // The new split waits for the others. It must not expire because Aman used the other button.
  expect(plan.proposals.map((p: any) => p.state)).toEqual(['applied', 'pending']);
  expect(plan.proposals[0].votes).toMatchObject([{ person: 'aman', accept: true }]);
  expect(plan.activities.fri.attendance.aman).toMatchObject({ status: 'cancelled', actor: 'aman' });
});

it('counts a reply that the organizer saves directly as the answer to the same request', async () => {
  const g = await goa();
  await g.send('participants', { participant: { id: 'zoya', name: 'Zoya' } });
  await g.propose([{ kind: 'attendance', person: 'zoya', activity: 'fri', after: 'confirmed' }], [0, 1]);
  expect((await g.send('attendance', { activity: 'fri', person: 'zoya', status: 'confirmed' })).status).toBe(200);
  const plan = await g.read();
  expect(plan.activities.fri.attendance.zoya).toMatchObject({ status: 'confirmed', actor: 'organizer' });
  // The cost request stays open. It must not expire without a word.
  expect(plan.proposals.map((p: any) => p.item.kind + ' ' + p.state)).toEqual(['attendance applied', 'split pending']);
});

it('points out who is going without a share, until the organizer has seen it', async () => {
  const g = await goa();
  await g.send('participants', { participant: { id: 'zoya', name: 'Zoya' } });
  await g.answer(await g.link('zoya'), 'fri', 'confirmed');
  const open = async () => attention(await g.read(), String).map((x) => x.text);
  const text = 'Zoya is going to Friday hotel but has no share.';
  expect(await open()).toContain(text);
  expect((await g.call('POST', 'plans/' + g.id + '/ask', g.host, { question: 'What needs review?' })).data.answer).toContain(text);
  expect((await g.send('dismiss', { expense: 'none' })).status).toBe(404);
  expect((await g.send('dismiss', { expense: 'room' })).status).toBe(200);
  expect(await open()).not.toContain(text);
  // The next person who joins is pointed out again.
  await g.send('participants', { participant: { id: 'kabir', name: 'Kabir' } });
  await g.send('attendance', { activity: 'fri', person: 'kabir', status: 'confirmed' });
  expect(await open()).toContain('Kabir is going to Friday hotel but has no share.');
});

it('lets the organizer dismiss a request that ended', async () => {
  const g = await goa();
  const [p] = await g.propose([{ kind: 'split', expense: 'room', newTotal: 640000 }], [0]);
  expect((await g.send('dismiss', { proposal: p!.id })).status).toBe(404);
  await g.send('schedule', { activity: 'fri', update: { date: '2027-01-22' } });
  expect((await g.read()).proposals[0]).toMatchObject({ id: p!.id, state: 'stale' });
  expect((await g.send('dismiss', { proposal: p!.id })).status).toBe(200);
  expect((await g.read()).proposals[0]).toMatchObject({ state: 'stale', seen: true });
  expect((await g.send('dismiss', { proposal: 'none' })).status).toBe(404);
});

it('saves text that contains half an emoji or a zero character', async () => {
  const g = await goa();
  const saved = await g.send('tasks', { id: 'cake', title: 'Cake 🎂'.slice(0, -1) + ' for\0 Neha', activity: 'fri' });
  expect(saved.status).toBe(200);
  expect((await g.read()).tasks.cake.title).toBe('Cake  for Neha');
  expect((await g.send('tasks', { id: 'empty', title: '\0', activity: 'fri' })).status).toBe(400);
});

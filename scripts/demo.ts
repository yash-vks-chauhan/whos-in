import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { database } from '../src/server/db.js';
import { token } from '../src/server/auth.js';
import { createApi } from '../src/server/api.js';
import { httpServer } from '../src/server/http.js';

export async function demo(base: string, show: (s: string) => void) {
  async function request(
    path: string,
    bearer?: string,
    body?: unknown,
    operation = randomUUID(),
    status = 200,
  ) {
    const response = await fetch(base + '/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': operation,
        ...(bearer ? { authorization: 'Bearer ' + bearer } : {}),
      },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, path.split('/')[0] + ' ' + (data.error ?? 'unexpected_result'));
    return data;
  }
  const { token: host, id } = await request('demos', undefined, {});
  const path = 'plans/' + id;
  const links: Record<string, string> = {};
  for (const person of ['aman', 'rahul', 'priya', 'neha'])
    links[person] = (await request(path + '/links', host, { person })).token;
  const read = () => request(path, host);
  const before = await read();
  const scenario = await request(path + '/ask', host, {
    question: 'What if Aman comes Saturday and Priya checks us in on Friday?',
  });
  assert.equal(scenario.clarification, false);
  assert.equal(scenario.revision, before.plan.revision);
  assert.deepEqual(scenario.changes, [
    { kind: 'attendance', activity: 'fri', person: 'aman', after: 'cancelled' },
    { kind: 'task', task: 'checkin', after: 'priya' },
  ]);
  const first = { revision: scenario.revision, changes: scenario.changes };
  const preview = await request(path + '/simulate', host, first);
  assert.deepEqual(scenario.preview, preview);
  assert.deepEqual(before, await read());
  assert.deepEqual(preview.items[2].item.after, { neha: 200000, priya: 200000, rahul: 200000 });
  show('Goa, fictional trip   |   Simulated inbox, no email sent');
  show('Friday room INR 6,000. Four agreed shares of INR 1,500.');
  show('Preview only. Aman skips Friday. Three new shares of INR 2,000.');
  const {
    proposals: [attendance, task, room],
  } = await request(path + '/proposals', host, {
    ...first,
    select: [0, 1, 2],
    reason: 'Aman arrives Saturday',
  });
  const act = (
    who: string,
    p: { id: string; version: number },
    amount?: number,
    accept = true,
    op = randomUUID(),
    status = 200,
  ) =>
    request(
      'proposals/' + p.id + '/decisions',
      links[who],
      { version: p.version, accept, amount },
      op,
      status,
    );
  const verify = async (who: string, p: { id: string; version: number }, amount: number) => {
    const target = { proposal: p.id, version: p.version, amount };
    const { code } = await request('verification/start', links[who], target);
    const result = await request('verification/confirm', links[who], { ...target, code });
    assert.equal(result.decided, false);
  };
  await act('aman', attendance);
  await act('priya', task);
  for (const who of ['rahul', 'priya', 'neha']) {
    await verify(who, room, 200000);
    const outcome = await act(who, room, 200000, who !== 'neha');
    assert.equal(outcome.state, who === 'neha' ? 'declined' : 'pending');
  }
  const declined = await read();
  assert.deepEqual(before.plan.expenses, declined.plan.expenses);
  assert.equal(declined.plan.activities.fri.attendance.aman.status, 'cancelled');
  assert.equal(declined.plan.tasks.checkin.owner, 'priya');
  assert.deepEqual(before.balances, declined.balances);
  show('Aman confirmed Friday cancellation. Priya accepted check-in.');
  show('Rahul and Priya accepted INR 2,000. Neha declined.');
  show('Original shares and deposit unchanged. Saturday and cab intact.');
  const revised = {
    revision: declined.plan.revision,
    changes: [{ kind: 'split', expense: 'room', shares: { neha: 150000, priya: 225000, rahul: 225000 } }],
  };
  const {
    proposals: [next],
  } = await request(path + '/proposals', host, {
    ...revised,
    select: [0],
    reason: 'Keep Neha at the original share',
  });
  await act('rahul', next, 225000, true, randomUUID(), 403);
  await act('priya', room, 200000, true, randomUUID(), 409);
  await Promise.all(['rahul', 'priya'].map((who) => verify(who, next, 225000)));
  assert.deepEqual((await read()).plan.expenses, before.plan.expenses);
  const retry = randomUUID();
  const results = await Promise.all([act('rahul', next, 225000, true, retry), act('priya', next, 225000)]);
  assert.deepEqual(results.map((r) => r.state).sort(), ['applied', 'pending']);
  assert.deepEqual(await act('rahul', next, 225000, true, retry), results[0]);
  const end = await read();
  assert.deepEqual(end.plan.expenses.room.shares, revised.changes[0]!.shares);
  assert.equal(end.plan.expenses.room.version, 2);
  assert.deepEqual(end.plan.payments, before.plan.payments);
  assert.deepEqual(end.plan.activities.sat, before.plan.activities.sat);
  assert.deepEqual(end.plan.activities.ride, before.plan.activities.ride);
  assert.deepEqual(end.plan.expenses.taxi, before.plan.expenses.taxi);
  show('Fresh approvals from Rahul and Priya. The split applied once.');
  show('Final INR   Rahul 2,250   Priya 2,250   Neha 1,500   Aman 0');
  return { path, host, links, end };
}

async function main() {
  const db = await database();
  const server = httpServer(createApi(db, { secret: token() }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  try {
    await demo('http://127.0.0.1:' + address.port, console.log);
  } finally {
    server.close();
    await db.close();
  }
}
if (process.argv[1]?.endsWith('/demo.ts')) await main();

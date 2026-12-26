import { afterAll, beforeAll, expect, test } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { demo } from '../scripts/demo.js';
import { createApi } from '../src/server/api.js';
import { token } from '../src/server/auth.js';
import { database, type Store } from '../src/server/db.js';
import { httpServer } from '../src/server/http.js';
import type { Provider } from '../src/contracts.js';
import { exportChat, parseSource, prepare } from '../src/client/imports/index.js';

let dir: string, db: Store, api: ReturnType<typeof createApi>;
let now = Date.now();
const secret = token();
const mailbox = new Map<string, string>();
let calls = 0;
const provider: Provider = {
  name: 'anthropic',
  model: 'fixture',
  async complete(req) {
    calls++;
    const base = { model: 'fixture', usage: { input: 10, output: 2 } };
    if (!req.history.length)
      return { ...base, calls: [{ name: 'retrieve_evidence', id: 'lookup', args: {} }], text: '' };
    return {
      ...base,
      calls: [],
      text: JSON.stringify({
        activities: [{ id: 'm001', label: 'Dinner' }],
        updates: [{ id: 'm002', activityId: 'm001', status: 'confirmed', guests: 0 }],
      }),
    };
  },
};
async function connect() {
  db = await database({ dir });
  api = createApi(db, {
    secret,
    now: () => now,
    provider,
    sender: async (to, code) => {
      mailbox.set(to, code);
    },
  });
}
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wi-'));
  await connect();
}, 30000);
afterAll(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});
async function call(
  path: string,
  bearer = '',
  body?: unknown,
  status = 200,
  method = body ? 'POST' : 'GET',
  operation = token(),
) {
  const r = await api({ method, path: '/api/' + path, bearer, body, operation });
  expect(r.status, JSON.stringify(r.data)).toBe(status);
  return r.data as any;
}
async function login(email = 'owner@example.invalid') {
  await call('auth/start', '', { email });
  return (await call('auth/confirm', '', { email, code: mailbox.get(email) })).token;
}

test('Goa full HTTP journey including simultaneous votes, retries and isolated reset', async () => {
  const server = httpServer(api);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const a = server.address();
  if (!a || typeof a === 'string') throw Error();
  try {
    const base = 'http://127.0.0.1:' + a.port;
    const { path, host, links, end } = await demo(base, () => {});
    const other = await call('demos', '', {});
    await call(path, other.token, undefined, 404);
    await call(path + '/reset', host, { revision: end.plan.revision });
    await call(path, host, undefined, 404);
    await call('participant', links.neha, undefined, 401);
    expect((await call('plans/' + other.id, other.token)).plan.revision).toBe(1);
    const response = await fetch(base + '/api/demos', { method: 'POST', body: '{}' });
    expect(response.status).toBe(415);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(
      (
        await fetch(base + '/api/plans', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{"__proto__":1}',
        })
      ).status,
    ).toBe(400);
  } finally {
    server.close();
  }
}, 20000);

test('only explicitly approved proposal excerpts reach organizer history, atomically and once', async () => {
  const host = await login('organizer@example.invalid');
  const created = await call('plans', host, {
    title:'Supper',participants:[{id:'n',name:'Nia'}],activities:[{id:'a',title:'Dinner'}],
  });
  const path='plans/'+created.id;
  const input={
    revision:1,changes:[{kind:'attendance',person:'n',activity:'a',after:'confirmed'}],
    select:[0],reason:'Reviewed response',
    proof:[{ref:'anchor',app:'whatsapp'},{ref:'response',app:'whatsapp',parent:'anchor'}],
  };
  const excerpt={ref:'response',text:'Example only · private excerpt marker',approved:true};
  for(const excerpts of [[{...excerpt,approved:false}],[{...excerpt,approved:undefined}],[{...excerpt,text:'a'.repeat(1201)}]]){
    await call(path+'/proposals',host,{...input,excerpts},400);
  }
  for(const excerpts of [[{...excerpt,ref:'other'}],[excerpt,excerpt]]){
    await call(path+'/proposals',host,{...input,excerpts},422);
  }
  await call(path+'/proposals',host,{...input,excerpts:[excerpt],select:[9]},422);
  const before=await call(path,host);
  expect(before.plan).toMatchObject({revision:1,proposals:[],evidence:{}});
  expect(before.excerpts).toEqual({});
  const body={...input,excerpts:[excerpt]};
  const op=token();
  const first=await call(path+'/proposals',host,body,200,'POST',op);
  expect(await call(path+'/proposals',host,body,200,'POST',op)).toEqual(first);
  expect(JSON.stringify(first)).not.toContain(excerpt.text);
  const second=await login('organizer@example.invalid');
  const view=await call(path,second);
  expect(view.excerpts).toEqual({anchor:null,response:excerpt.text});
  expect(JSON.stringify(view.plan)).not.toContain(excerpt.text);
  expect(view.plan.proposals).toHaveLength(1);
  expect((await call(path+'?revision=1',second)).excerpts).toEqual({});
  await call(path+'/proposals',host,{...body,revision:2},422);
  const guest=await call(path+'/links',host,{person:'n'});
  expect(JSON.stringify(await call('participant',guest.token))).not.toContain(excerpt.text);
  await call(path+'/excerpts/response',host,{revision:3},200,'DELETE');
  for(const endpoint of [path,path+'?revision=2']){
    const erased=await call(endpoint,second);
    expect(erased.excerpts).toEqual({anchor:null,response:null});
    expect(erased.plan.proposals[0].sources).toEqual(['anchor','response']);
  }
});

test('second session can resume after a database restart. Erasure also covers historical reads', async () => {
  const host = await login(),
    op = token();
  const setup = {
    title: 'Trip',
    participants: [{ id: 'n', name: 'Nia' }],
    activities: [{ id: 'a', title: 'Dinner' }],
  };
  const first = await call('plans', host, setup, 200, 'POST', op);
  expect(await call('plans', host, setup, 200, 'POST', op)).toEqual(first);
  const path = 'plans/' + first.id;
  await call(path + '/evidence', host, { revision: 1, ref: 'm2', app: 'whatsapp' });
  const excerpt = 'Need vegetarian food. Private-marker-38';
  await call(path + '/excerpts', host, { revision: 2, ref: 'm2', text: excerpt, approved: true });
  await call(path + '/attendance', host, {
    revision: 3,
    activity: 'a',
    person: 'n',
    status: 'confirmed',
    sources: ['m2'],
  });
  const link = await call(path + '/links', host, { person: 'n' });
  expect(JSON.stringify(await call('participant', link.token))).not.toContain(excerpt);
  await db.close();
  await connect();
  const phone = await login();
  expect((await call('plans', phone)).some((p: any) => p.id === first.id)).toBe(true);
  expect((await call(path, phone)).excerpts.m2).toBe(excerpt);
  const other = await login('other@example.invalid');
  await call(path, other, undefined, 404);
  await call(path + '/excerpts/m2', phone, { revision: 5 }, 200, 'DELETE');
  for (const target of [path, path + '?revision=4']) {
    const read = await call(target, host);
    expect(read.excerpts.m2).toBeNull();
    expect(read.plan.activities.a.attendance.n.sources).toEqual(['m2']);
  }
  const snapshots = await db.transaction((sql) =>
    sql.rows('select snapshot from whos.decisions where plan_id=$1', [first.id]),
  );
  expect(JSON.stringify(snapshots)).not.toContain(excerpt);
  expect((await call(path + '/history', phone)).map((r: any) => r.revision)).toEqual([1, 2, 3, 4, 5, 6]);
  await call(path + '/tasks', host, { revision: 4, id: 't', activity: 'a', title: 'Buy tickets' }, 409);
}, 30000);

test('approved import gives an alias-only preview with all six tools and no automatic excerpt', async () => {
  const owner = await login(),
    { id } = await call('plans', owner, {
      title: 'Food',
      participants: [{ id: 'n', name: 'Nia' }],
      activities: [{ id: 'd', title: 'Dinner' }],
    });
  const chat = exportChat(
    prepare([parseSource('Priya: Who is coming to dinner?\nNia: I am in for dinner', { format: 'paste' })]),
    { approve: true },
  );
  const path = 'plans/' + id;
  const v = { revision: 1, reviewed: true, chat, activities: { m001: 'd' }, people: { P2: 'n' } };
  await call(path + '/analyze', owner, v, 403);
  expect(calls).toBe(0);
  const out = await call(path + '/analyze', owner, { ...v, allowCloud: true });
  expect(out.preview.items[0].item).toMatchObject({ person: 'n', after: 'confirmed', activity: 'd' });
  expect(out.trace.spans.filter((x: any) => x.op === 'gen_ai.execute_tool')).toHaveLength(6);
  expect(calls).toBe(2);
  expect((await call(path, owner)).plan.revision).toBe(1);
  const runs=await call(path+'/runs',owner);
  expect(JSON.stringify(runs)).not.toContain('coming to dinner');
  expect(runs[0].summary).toMatchObject({mode:'local',trace:out.trace.traceId,calls:2,status:'review'});
  expect(runs[0].summary.spans).toHaveLength(out.trace.spans.length);
  expect(JSON.stringify(runs)).not.toContain('P2');
  await call(path + '/proposals', owner, { revision: 1, changes: out.changes, select: [0], reason: 'RSVP' });
  const prop = (await call(path, owner)).plan.proposals[0];
  await call('proposals/' + prop.id + '/decisions?plan=' + id, owner, { version: 1, accept: true });
  expect((await call(path + '/ask', owner, { question: 'Who is coming to dinner?' })).answer).toContain(
    'Nia',
  );
});

test('real plan requires separate email code, amount-specific vote and verified recipient', async () => {
  const owner = await login();
  const { id } = await call('plans', owner, {
    title: 'Dinner',
    participants: [
      { id: 'a', name: 'Al' },
      { id: 'b', name: 'Bee' },
    ],
    activities: [{ id: 'd', title: 'Dinner' }],
  });
  const path = 'plans/' + id;
  const targets: Record<string, string> = {};
  let revision = 1;
  for (const person of ['a', 'b']) {
    await call(path + '/contacts', owner, {
      revision: revision++,
      person,
      email: person + '@example.invalid',
      confirmed: true,
    });
    targets[person] = (await call(path + '/links', owner, { person })).token;
    revision++;
  }
  const {
    proposals: [p],
  } = await call(path + '/proposals', owner, {
    revision: revision++,
    changes: [
      {
        kind: 'split',
        expense: 'bill',
        create: { payer: 'a', activity: 'd', total: 1101, currency: 'INR', title: 'Dinner' },
        shares: { a: 550, b: 551 },
      },
    ],
    select: [0],
    reason: 'Meal',
  });
  const verify = async (person: string, body: object) => {
    const result = await call('verification/start', targets[person], body);
    expect(result.code).toBeUndefined();
    expect(result.mode).toEqual('email');
    expect(
      await call('verification/confirm', targets[person], {
        ...body,
        code: mailbox.get(person + '@example.invalid'),
      }),
    ).toEqual({ verified: true, decided: false });
  };
  for (const person of ['a', 'b']) {
    const amount = person === 'a' ? 550 : 551;
    await verify(person, { proposal: p.id, version: 1, amount });
    await call('proposals/' + p.id + '/decisions', targets[person], { version: 1, accept: true, amount });
    revision++;
  }
  const transfer = {
    id: 'r',
    expense: 'bill',
    from: 'b',
    to: 'a',
    source: 'ref',
    amount: 551,
    kind: 'payment',
  };
  await call(path + '/payments', owner, { ...transfer, revision: revision++ });
  await call(path + '/payments', owner, { ...transfer, id: 'r2', revision }, 409);
  expect((await call(path, owner)).balances.INR).toEqual({ a: 551, b: -551 });
  await call('payments/r/receipt', targets.b, { amount: 551 }, 409);
  await call('payments/r/receipt', targets.a, { amount: 551 }, 403);
  await verify('a', { payment: 'r', amount: 551 });
  await call('payments/r/receipt', targets.a, { amount: 551 });
  expect((await call(path, owner)).balances.INR).toEqual({ a: 0, b: 0 });
});
test('disabled mail or delivery error never opens a session', async () => {
  for (const sender of [
    undefined,
    async () => {
      throw Error('sensitive SMTP diagnostics');
    },
  ]) {
    const client = createApi(db, { secret, sender });
    const result = await client({
      method: 'POST',
      path: '/api/auth/start',
      body: { email: 'error@example.invalid' },
    });
    expect(result).toEqual({ status: 503, data: { error: 'delivery_unavailable' } });
  }
});

test('link, evidence and activity-filtered history agree after retry and second-source review', async () => {
  const { id, token: host } = await call('demos', '', {});
  const path = 'plans/' + id;
  const link = await call(path + '/links', host, { person: 'aman' });
  expect(link.href).toEqual('/api/participant#' + link.token);
  await call(path + '/evidence', host, { revision: 2, app: 'screenshot', ref: 'overlap' });
  await call(path + '/proof', host, { revision: 3, source: 'overlap', payment: 'deposit', confirmed: true });
  await call(
    path + '/payments',
    host,
    {
      revision: 4,
      id: 'new',
      source: 'overlap',
      expense: 'room',
      amount: 50000,
      from: 'aman',
      to: 'rahul',
      kind: 'payment',
      distinct: true,
    },
    409,
  );
  const final = await call(path, host);
  expect(final.plan.paymentSources.deposit).toEqual(['overlap']);
  expect(final.plan.payments).toHaveLength(1);
  expect((await call(path + '/history?activity=fri', host)).map((r: any) => r.revision)).toEqual([1, 4]);
  expect(await call(path + '/history?activity=sat', host)).toHaveLength(1);
  expect(await call(path + '/history?from=2099-01-01T00:00:00Z', host)).toHaveLength(0);
  const op = token();
  const response = await call(path + '/reset', host, { revision: 4 }, 200, 'POST', op);
  expect(await call(path + '/reset', host, { revision: 4 }, 200, 'POST', op)).toEqual(response);
});

test('missing verified contacts block real approval. Demo accounts cannot create real plans', async () => {
  const owner = await login();
  const id = (
    await call('plans', owner, {
      title: 'Trip',
      participants: [{ id: 'p', name: 'Pat' }],
      activities: [{ id: 'a', title: 'Train' }],
    })
  ).id;
  const path = 'plans/' + id;
  const link = await call(path + '/links', owner, { person: 'p' });
  const {
    proposals: [p],
  } = await call(path + '/proposals', owner, {
    revision: 2,
    changes: [
      {
        kind: 'split',
        expense: 'one',
        create: { payer: 'p', activity: 'a', total: 15, currency: 'INR', title: 'Train' },
        shares: { p: 15 },
      },
    ],
    select: [0],
    reason: 'Trip',
  });
  await call('verification/start', link.token, { proposal: p.id, version: p.version, amount: 15 }, 503);
  expect((await call(path, owner)).plan.expenses).toEqual({});
  const guest = await call('demos', '', {});
  await call('plans', guest.token, { title: 'test' }, 403);
});

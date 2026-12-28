import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { route } from '../api/index.js';
import { loadChat } from '../src/runtime.js';
import { captures } from '../src/server/captures.js';
import { showcase } from '../src/server/showcase.js';
import { roomPreview } from '../src/server/room.js';
import { checkTrace, score } from '../src/score.js';
import { suite, assess } from '../bench/cases.js';
import { Access, token } from '../src/server/auth.js';
import { database, type Store } from '../src/server/db.js';
import { admit, demoLifetime, demoOnly } from '../src/server/public-demo.js';
import { createApi } from '../src/server/api.js';

const base = 'https://example.invalid';
const get = (p: string) => route(new Request(base + p));
const json = async (path: string) => {
  const res = await get(path);
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  return res.json();
};

test('zero configuration replay works with no database or API credentials and matches four recorded runs', async () => {
  const home = await json('/');
  expect(home).toEqual(await json('/api/index?route=replay'));
  for (const [name, record] of Object.entries(captures)) {
    const key = name === 'hinglish' ? 'hotel' : name;
    const replay = await json(home.examples[key]);
    expect(replay).toEqual(await json('/api/index?route=replay%2F' + key));
    expect(replay.messages).toEqual(loadChat(name).messages);
    expect(score(name, replay.roster).correct).toBe(true);
    expect(replay.recording.proposal).toEqual(record.proposal);
    expect(replay.recording.traceId).toMatch(/^[a-f0-9]{32}$/);
    expect(replay.recording.spans).toHaveLength(key === 'hotel' ? 9 : 6);
    expect(replay.recording.spans.filter((s: any) => s.op === 'gen_ai.chat')).toHaveLength(2);
    for (const field of ['input', 'output'])
      expect(replay.recording.spans.reduce((sum: number, s: any) => sum + (s.usage?.[field] ?? 0), 0)).toBe(
        replay.recording.usage[field],
      );
    expect(replay.mode).toContain('Recorded');
  }
  expect(showcase('GET', '/api/plans')).toBeUndefined();
});
test.each([
  ['pottery', 'pottery-slot-swap', false, '8149e035', '8214e239'],
  ['clinic', 'clinic-volunteer-wording', true, '0f2acac8', 'c45f1035'],
] as const)(
  'debug %s against the two screenshot traces without rerunning the model',
  async (key, name, localFix, first, second) => {
    const home = await json('/');
    const path = home.examples[key];
    const data = await json(path);
    expect(data).toEqual(await json('/api/index?route=replay%2F' + key));
    const scenario = suite().find((s) => s.name === name)!;
    expect(data.messages).toEqual(scenario.messages);
    expect(data.rulesAloneFixOriginal).toBe(localFix);
    expect(data.compare.originalResult.exact).toBe(false);
    expect(data.compare.originalProposalWithCurrentRules.exact).toBe(localFix);
    expect(data.compare.revisedProposalWithCurrentRules).toEqual({ exact: true, ...data.compare.expected });
    expect(assess(scenario, data.compare.expected).exact).toBe(true);
    for (const [stage, prefix] of [
      ['before', first],
      ['fixed', second],
    ] as const) {
      const run = data.recordings[stage];
      expect(run.traceId.startsWith(prefix)).toBe(true);
      expect(run.screenshot).toBe('/evidence/' + key + '-' + stage + '.jpg');
      expect(run.spans).toHaveLength(6);
      expect(
        checkTrace({ traceId: run.traceId, spans: run.spans, mode: 'sentry', flushed: true }, run.tokens),
      ).toBe(true);
      expect(assess(scenario, run.observed).exact).toBe(stage === 'fixed');
      expect(run.spans[0].checks).toMatchObject({
        case: name,
        stage,
        result: stage === 'fixed' ? 'pass' : 'mismatch',
      });
    }
    expect((await get(path + '?room=300')).status).toBe(400);
    expect((await get(path + '?message=abc')).status).toBe(400);
    expect((await route(new Request(base + path, { method: 'POST' }))).status).toBe(405);
  },
);
test('offer a cheaper room after a cancellation and verify exactly who must approve', async () => {
  const initial = await json('/api/replay/hotel');
  expect(initial.preview.proposed).toEqual({ rahul: 200000, priya: 200000, neha: 200000 });
  expect(initial.preview.evidence).toContain('r3');
  const reduced = await json('/api/replay/hotel?room=4500');
  expect(reduced.preview.expenseApprovals).toEqual(['organizer']);
  expect(reduced.preview.applied).toBe(false);
  expect(reduced.recording).toEqual(initial.recording);
  for (const amount of [1, 4499, 4500, 4501, 5999, 6000, 6034, 1000000]) {
    const { preview: p } = await json('/api/replay/hotel?room=' + amount);
    expect(p.total).toBe(amount * 100);
    expect(Object.values<number>(p.proposed).reduce((a, b) => a + b, 0)).toBe(amount * 100);
    expect(p.expenseApprovals).toEqual(amount > 4500 ? ['neha', 'priya', 'rahul'] : ['organizer']);
  }
  const missing = await json('/api/replay/missing');
  expect(() => roomPreview(missing.roster)).toThrow(/review_hotel_evidence/);
});
test('no arbitrary chat, public writes or unexpected quote fields in replay', async () => {
  for (const path of [
    '?text=no',
    '/hotel?room=1&room=1',
    '/hotel?room=01',
    '/hotel?room=-4',
    '/hotel?room=1.4',
    '/hotel?room=1000001',
    '/hotel?room=12e2',
    '/original?room=3000',
  ]) {
    expect((await get('/api/replay' + path)).status).toBe(400);
  }
  expect((await get('/api/replay/constructor')).status).toBe(404);
  expect((await get('/api/index?route=replay&route=plans')).status).toBe(400);
  expect((await get('/api/index?route=..%2Fplans')).status).toBe(400);
  expect((await get('/api/replay?' + 'a'.repeat(2080))).status).toBe(414);
  expect((await route(new Request(base + '/api/replay', { method: 'POST' }))).status).toBe(405);
});
test('reject oversized streams before reading the rest, corrupted JSON and wrong content types', async () => {
  let cancelled = false,
    pulls = 0;
  const body = new ReadableStream({
    pull(c) {
      pulls++;
      c.enqueue(new Uint8Array(200000));
    },
    cancel() {
      cancelled = true;
    },
  });
  const post = (body: BodyInit, type = 'application/json') =>
    route(
      new Request(base + '/api/demos', {
        method: 'POST',
        headers: { 'content-type': type },
        body,
        duplex: 'half',
      } as RequestInit),
    );
  expect((await post(body)).status).toBe(413);
  expect(cancelled).toBe(true);
  expect(pulls).toBeLessThan(5);
  expect((await post(new Uint8Array([123, 34, 255, 34, 58, 49, 125]))).status).toBe(400);
  expect((await post('{"__proto__":{}}')).status).toBe(400);
  expect((await post('{}', 'text/plain')).status).toBe(415);
});
test('HEAD gives the status and headers of GET without the content', async () => {
  for (const path of ['/', '/api/replay', '/api/replay/pottery', '/api/replay/hotel?room=1.4', '/api/replay/other']) {
    const [full, short] = [await get(path), await route(new Request(base + path, { method: 'HEAD' }))];
    expect(short.status).toBe(full.status);
    expect([...short.headers]).toEqual([...full.headers]);
    expect(await short.text()).toBe('');
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
test('the hosted function opens only with a clear yes or no', async () => {
  for (const value of ['yes', ' Yes', 'YES\n', 'true', 'True ']) expect(demoOnly(value)).toBe(true);
  for (const value of ['no', 'NO\r\n', 'false']) expect(demoOnly(value)).toBe(false);
  for (const value of [undefined, '', ' ', 'y', '1', 'yes please', '"yes"', 'on']) expect(demoOnly(value)).toBeUndefined();
  // Nothing listens here. Only the private API tries to reach its database for a sign-in.
  vi.stubEnv('DATABASE_URL', 'postgres://planner@127.0.0.1:1/plans');
  vi.stubEnv('ACCESS_SECRET', token());
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const ask = async (value: string | undefined, path = '/api/auth/start') => {
    vi.stubEnv('API_DEMO_ONLY', value);
    vi.resetModules();
    const { default: hosted } = await import('../api/index.js');
    const request = path.includes('auth')
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"email":"a@example.invalid"}' }
      : {};
    const response = await hosted.fetch(new Request(base + path, request));
    return [response.status, (await response.json()).error];
  };
  for (const value of ['yes', 'YES\n', 'true']) expect(await ask(value)).toEqual([404, 'demo_operation_unavailable']);
  expect(await ask('no')).toEqual([503, 'service_unavailable']);
  log.mockClear();
  for (const value of [undefined, 'yes please']) {
    expect(await ask(value)).toEqual([503, 'configure_demo_only']);
    expect(await ask(value, '/api/health')).toEqual([503, 'configure_demo_only']);
    expect(await ask(value, '/api/replay')).toEqual([200, undefined]);
  }
  expect(log.mock.calls).toEqual(Array(4).fill(['Set API_DEMO_ONLY to yes or no. The API stays closed until then.']));
}, 30000);

let db: Store;
beforeAll(async () => {
  db = await database();
}, 30000);
afterAll(async () => {
  await db?.close();
});
test('rate limits are shared across workers, rotate without storing addresses and do not block ordinary reads', async () => {
  let now = 0;
  const secret = token();
  const agents = [new Access(secret, () => now), new Access(secret, () => now)];
  const address = '192.0.2.123';
  for (let i = 0; i < 8; i++) expect(await admit(db, agents[i % 2]!, address, '/api/demos')).toBe(i < 6);
  expect(await admit(db, agents[0]!, address, '/api/plans')).toBe(true);
  const all = () => db.transaction((s) => s.rows('select * from whos.request_budget'));
  expect(JSON.stringify(await all())).not.toContain(address);
  now = 60000;
  expect(await admit(db, agents[0]!, address, '/api/demos')).toBe(true);
  expect(await all()).toHaveLength(1);
});
test('isolate two public visitors, reset one, expire all its links and remove only expired demo data', async () => {
  let now = 300000;
  const secret = token();
  const config = { secret, now: () => now };
  const normal = createApi(db, config);
  const api = createApi(db, {
    ...config,
    publicDemo: true,
    sender: async () => {
      throw Error('unexpected email');
    },
  });
  const send = async (
    method: string,
    path: string,
    bearer?: string,
    body?: unknown,
    operation: string = randomUUID(),
  ) => api({ method, path: '/api/' + path, bearer, body, operation });
  const start = async () =>
    (await send('POST', 'demos')).data as { id: string; token: string; expires: number };
  const privateDemo = (await normal({ method: 'POST', path: '/api/demos' })).data as {
    id: string;
    token: string;
  };
  const a = await start();
  expect(a.expires).toBe(now + demoLifetime);
  const page = 'plans/' + a.id;
  const link = (await send('POST', page + '/links', a.token, { person: 'rahul', hours: 168 })).data as {
    token: string;
  };
  expect((await send('GET', 'participant', link.token)).status).toBe(200);
  now += 5000;
  const b = await start();
  expect((await send('GET', page, b.token)).status).toBe(404);
  expect((await send('GET', 'plans/' + privateDemo.id, privateDemo.token)).status).toBe(404);
  expect((await normal({ method: 'GET', path: '/api/' + page, bearer: a.token })).status).toBe(404);
  for (const path of [
    'auth/start',
    'auth/confirm',
    'vision',
    'plans',
    ...['analyze', 'excerpts', 'contacts', 'evidence', 'participants'].map((v) => page + '/' + v),
  ])
    expect((await send('POST', path, a.token)).status).toBe(404);
  expect((await send('POST',page+'/proposals',a.token,{
    revision:2,changes:[{kind:'attendance',person:'aman',activity:'fri',after:'cancelled'}],
    select:[0],reason:'Reviewed',proof:[{ref:'r1',app:'whatsapp'}],
    excerpts:[{ref:'r1',text:'Private',approved:true}],
  })).status).toBe(404);
  expect((await send('POST', page + '/ask', a.token, { question: 'a'.repeat(8192) })).status).toBe(413);
  const op = randomUUID();
  const reset = await send('POST', page + '/reset', a.token, { revision: 2 }, op);
  expect(reset.status).toBe(200);
  expect(await send('POST', page + '/reset', a.token, { revision: 2 }, op)).toEqual(reset);
  expect((await send('GET', 'participant', link.token)).status).toBe(401);
  const next = 'plans/' + (reset.data as { id: string }).id;
  const link2 = (await send('POST', next + '/links', a.token, { person: 'rahul' })).data as { token: string };
  now = a.expires;
  expect((await send('GET', next, a.token)).status).toBe(401);
  expect((await send('GET', 'participant', link2.token)).status).toBe(404);
  await start();
  expect((await send('GET', 'participant', link2.token)).status).toBe(401);
  expect((await send('GET', 'plans/' + b.id, b.token)).status).toBe(200);
  expect(
    (await normal({ method: 'GET', path: '/api/plans/' + privateDemo.id, bearer: privateDemo.token })).status,
  ).toBe(200);
});
test('the organizer of a public trip can settle two different replies', async () => {
  const api = createApi(db, { secret: token(), publicDemo: true });
  const send = async (path: string, bearer?: string, body?: unknown) =>
    (await api({ method: body ? 'POST' : 'GET', path: '/api/' + path, bearer, body, operation: randomUUID() })) as {
      status: number;
      data: any;
    };
  const trip = (await send('demos', undefined, {})).data;
  const page = 'plans/' + trip.id;
  const link = (await send(page + '/links', trip.token, { person: 'neha' })).data.token;
  const friday = (await send('participant', link)).data.activities.find((a: any) => a.id === 'fri');
  const { version, rosterVersion } = friday;
  const items = [{ activity: 'fri', version, rosterVersion, status: 'cancelled' }];
  expect((await send('participant/response', link, { kind: 'attendance', items })).status).toBe(200);
  const preview = async () => {
    const { plan } = (await send(page, trip.token)).data;
    return send(page + '/simulate', trip.token, {
      revision: plan.revision,
      changes: [{ kind: 'attendance', activity: 'fri', person: 'aman', after: 'cancelled' }],
    });
  };
  expect(await preview()).toEqual({ status: 409, data: { error: 'resolve_attendance_first' } });
  const settle = { activity: 'fri', person: 'neha', status: 'cancelled', revision: 3 };
  expect((await send(page + '/attendance', trip.token, settle)).status).toBe(409);
  expect((await send(page + '/attendance', trip.token, { ...settle, resolve: true })).status).toBe(200);
  const { neha } = (await send(page, trip.token)).data.plan.activities.fri.attendance;
  expect(neha.status).toBe('cancelled');
  expect(neha).not.toHaveProperty('disputed');
  expect((await preview()).status).toBe(200);
  // Another visitor cannot use this action on the trip.
  const other = (await send('demos', undefined, {})).data;
  expect((await send(page + '/attendance', other.token, { ...settle, revision: 4, resolve: true })).status).toBe(404);
});
test('one visitor gets thirty open trips, an IPv6 network counts once, and logging out frees a place', async () => {
  const store = await database();
  try {
    let now = 300000;
    const api = createApi(store, { secret: token(), now: () => now, publicDemo: true });
    const send = async (path: string, address: string, bearer?: string, method = 'GET', body?: unknown) =>
      (await api({ method, path: '/api/' + path, bearer, body, operation: randomUUID(), address })) as {
        status: number;
        data: any;
      };
    const open = (address: string) => {
      // Stay below the limit of six new trips a minute.
      now += 15000;
      return send('demos', address, undefined, 'POST');
    };
    const full = { status: 429, data: { error: 'too_many_demos' } };
    const home = '198.51.100.20';
    const trips = [];
    for (let n = 0; n < 30; n++) trips.push((await open(home)).data);
    expect(await open(home)).toEqual(full);
    expect(await open('::ffff:' + home)).toEqual(full);
    const network = [':ffff::3', ':a:b:c:d', ...Array.from({ length: 28 }, (_, n) => '::' + (n + 1).toString(16))];
    for (const end of network) expect((await open('2001:db8:1:2' + end)).status).toBe(200);
    expect(await open('2001:db8:1:2::ff')).toEqual(full);
    expect((await open('2001:db8:1:3::1')).status).toBe(200);
    const owners = await store.transaction((sql) => sql.rows<{ owner_id: string }>('select owner_id from whos.plans'));
    expect(owners).toHaveLength(61);
    expect(JSON.stringify(owners)).not.toMatch(/198\.51|2001/);

    const page = 'plans/' + trips[0].id;
    const link = (await send(page + '/links', home, trips[0].token, 'POST', { person: 'neha' })).data.token;
    expect((await send('participant', home, link)).status).toBe(200);
    // Leaving through a personal link only closes that link.
    const second = (await send(page + '/links', home, trips[0].token, 'POST', { person: 'priya' })).data.token;
    expect((await send('logout', home, second, 'POST')).status).toBe(200);
    expect(await open(home)).toEqual(full);
    expect((await send('logout', home, trips[0].token, 'POST')).status).toBe(200);
    expect((await send('participant', home, link)).status).toBe(401);
    expect((await send('plans/' + trips[1].id, home, trips[1].token)).status).toBe(200);
    expect((await open(home)).status).toBe(200);
    expect(await open(home)).toEqual(full);
    now += demoLifetime;
    expect((await open(home)).status).toBe(200);
  } finally {
    await store.close();
  }
}, 30000);
test('the public demo stops at 200 open trips for everybody', async () => {
  const store = await database();
  try {
    const api = createApi(store, { secret: token(), publicDemo: true });
    const open = (n: number) => api({ method: 'POST', path: '/api/demos', address: '203.0.113.' + n });
    for (let n = 0; n < 200; n++) expect((await open(n)).status).toBe(200);
    expect(await open(200)).toEqual({ status: 429, data: { error: 'demo_busy_use_replay' } });
  } finally {
    await store.close();
  }
}, 30000);
test('next to real accounts a hosted sample trip ends after two hours, and an account keeps its trips', async () => {
  const store = await database();
  try {
    let now = 300000,
      code = '';
    const api = createApi(store, {
      secret: token(),
      now: () => now,
      rateLimit: true,
      sender: async (_, sent) => {
        code = sent;
      },
    });
    const send = async (method: string, path: string, bearer?: string, body?: unknown, address = '198.51.100.7') =>
      (await api({ method, path: '/api/' + path, bearer, body, operation: randomUUID(), address })) as {
        status: number;
        data: any;
      };
    const email = 'organizer@example.invalid';
    const signIn = async () => {
      expect((await send('POST', 'auth/start', undefined, { email })).status).toBe(200);
      return (await send('POST', 'auth/confirm', undefined, { email, code })).data.token as string;
    };
    let own = await signIn();
    const trip = { title: 'Hills', participants: [{ id: 'a', name: 'A' }], activities: [{ id: 'walk', title: 'Walk' }] };
    const saved = await send('POST', 'plans', own, trip);
    expect(saved.status).toBe(200);
    const sample = (await send('POST', 'demos')).data;
    expect(sample.expires).toBe(now + demoLifetime);
    expect((await send('GET', 'plans/' + sample.id, sample.token)).status).toBe(200);
    expect((await send('GET', 'plans', sample.token)).data).toHaveLength(1);
    // Neither side sees the other, and a sample cannot hold real trips.
    expect((await send('GET', 'plans/' + saved.data.id, sample.token)).status).toBe(404);
    expect((await send('GET', 'plans/' + sample.id, own)).status).toBe(404);
    expect((await send('POST', 'plans', sample.token, trip)).status).toBe(403);
    const link = (await send('POST', 'plans/' + sample.id + '/links', sample.token, { person: 'neha', hours: 168 })).data.token;
    expect((await send('GET', 'participant', link)).status).toBe(200);
    now += demoLifetime;
    expect((await send('GET', 'participant', link)).status).toBe(404);
    expect((await send('GET', 'plans/' + sample.id, sample.token)).status).toBe(401);
    // Ending a sample deletes it. Signing out of an account deletes nothing.
    const second = (await send('POST', 'demos')).data;
    expect((await send('POST', 'logout', second.token)).status).toBe(200);
    expect((await send('POST', 'logout', own)).status).toBe(200);
    own = await signIn();
    expect((await send('GET', 'plans', own)).data.map((p: any) => p.title)).toEqual(['Hills']);
    const left = await store.transaction((sql) => sql.rows<{ demo: boolean }>('select demo from whos.plans'));
    expect(left).toEqual([{ demo: false }]);
  } finally {
    await store.close();
  }
}, 30000);
test('an account and the whole site stop at their number of analyses in a day', async () => {
  const store = await database();
  try {
    let calls = 0,
      code = '';
    const api = createApi(store, {
      secret: token(),
      daily: { own: 2, all: 3 },
      sender: async (_, sent) => {
        code = sent;
      },
      provider: {
        name: 'anthropic',
        model: 'fixture',
        run: async () => {
          calls++;
          throw Error('The reading itself is not part of this test.');
        },
      } as any,
    });
    const send = async (path: string, bearer?: string, body?: unknown) =>
      (await api({ method: 'POST', path: '/api/' + path, bearer, body, operation: randomUUID() })) as { status: number; data: any };
    const account = async (email: string) => {
      await send('auth/start', undefined, { email });
      const bearer = (await send('auth/confirm', undefined, { email, code })).data.token as string;
      const { id } = (
        await send('plans', bearer, { title: 'Hills', participants: [{ id: 'a', name: 'A' }], activities: [{ id: 'walk', title: 'Walk' }] })
      ).data;
      return { bearer, id };
    };
    const [one, two] = [await account('one@example.invalid'), await account('two@example.invalid')];
    const read = (who: { bearer: string; id: string }) => send('plans/' + who.id + '/analyze', who.bearer, {});
    const past = (who: { id: string }, hours: number, n = 1) =>
      store.transaction(async (sql) => {
        for (let i = 0; i < n; i++)
          await sql.rows(
            "insert into whos.runs(plan_id,id,revision,created,summary) values ($1,$2,1,now()-$3*interval '1 hour','{}'::jsonb)",
            [who.id, token(), hours],
          );
      });
    const used = { status: 429, data: { error: 'daily_analyses_used' } };
    // An empty request passes the limit and fails at its content.
    expect((await read(one)).status).toBe(400);
    await past(one, 25, 5);
    expect((await read(one)).status).toBe(400);
    await past(one, 1, 2);
    expect(await read(one)).toEqual(used);
    expect((await read(two)).status).toBe(400);
    await past(two, 1);
    expect(await read(two)).toEqual(used);
    expect(calls).toBe(0);
  } finally {
    await store.close();
  }
}, 30000);

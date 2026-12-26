import { afterAll, beforeAll, expect, test } from 'vitest';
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
import { admit, demoLifetime } from '../src/server/public-demo.js';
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

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { request } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Provider } from '../src/contracts.js';
import { createApi } from '../src/server/api.js';
import { token, visitor } from '../src/server/auth.js';
import { database, type Store } from '../src/server/db.js';
import { httpServer } from '../src/server/http.js';

// An in-memory database, an invented mailbox and a clock that only the tests move.
let db: Store;
let now: number;
let mail: { to: string; code: string }[];
const second = 1000,
  hour = 3600 * second;
const owner = 'owner@example.invalid',
  home = '198.51.100.20',
  stranger = '203.0.113.5';
beforeAll(async () => {
  db = await database();
}, 30000);
afterAll(async () => {
  await db?.close();
});
beforeEach(() => {
  now = Date.parse('2026-12-26T09:00:00Z');
  mail = [];
});

type Options = { bearer?: string; body?: unknown; address?: string; method?: string };
function planner(config: Partial<Parameters<typeof createApi>[1]> = {}, store = db) {
  const api = createApi(store, {
    secret: token(),
    now: () => now,
    sender: async (to, code) => {
      mail.push({ to, code });
    },
    ...config,
  });
  const call = async (path: string, { bearer, body, address = home, method }: Options = {}) =>
    (await api({
      method: method ?? (body ? 'POST' : 'GET'),
      path: '/api/' + path,
      bearer,
      body,
      address,
      operation: token(),
    })) as { status: number; data: any };
  const ok = async (path: string, options?: Options) => {
    const result = await call(path, options);
    expect(result.status, JSON.stringify(result.data)).toBe(200);
    return result.data;
  };
  const start = (address = home, email = owner) => call('auth/start', { body: { email }, address });
  const confirm = (code: string, address = home, email = owner) =>
    call('auth/confirm', { body: { email, code }, address });
  const login = async (email = owner) => {
    expect((await start(home, email)).status).toBe(200);
    return (await confirm(mail.at(-1)!.code, home, email)).data.token as string;
  };
  const plan = async (bearer: string, title = 'Supper') =>
    (await ok('plans', {
      bearer,
      body: {
        title,
        participants: [
          { id: 'olly', name: 'Olly' },
          { id: 'bee', name: 'Bee' },
        ],
        activities: [{ id: 'dinner', title: 'Dinner' }],
      },
    })) as { id: string; revision: number };
  return { api, call, ok, start, confirm, login, plan };
}
const wrong = (code: string) => (code === '000000' ? '111111' : '000000');
const refused = (code: string, status = 403) => ({ status, data: { error: code } });

describe('sign-in codes', () => {
  test('wrong codes add up across new codes, and refuse the stranger before the owner', async () => {
    const { start, confirm } = planner();
    for (let round = 0; round < 2; round++) {
      expect((await start(stranger)).status).toBe(200);
      for (let n = 0; n < 5; n++)
        expect(await confirm(wrong(mail.at(-1)!.code), stranger)).toEqual(refused('invalid_or_expired_code'));
      now += 30 * second;
    }
    expect(await start(stranger)).toEqual(refused('too_many_wrong_codes', 429));
    // The owner is on another connection and can still sign in.
    expect((await start()).status).toBe(200);
    expect(mail).toHaveLength(3);
    expect(await confirm(mail.at(-1)!.code, stranger)).toEqual(refused('too_many_wrong_codes', 429));
    expect((await confirm(mail.at(-1)!.code)).status).toBe(200);
    now += hour;
    expect((await start(stranger)).status).toBe(200);
  });

  test('guesses from many connections stop too', async () => {
    const { start, confirm } = planner();
    let guesses = 0;
    for (let round = 0; round < 20; round++) {
      const address = '203.0.113.' + round;
      if ((await start(address)).status !== 200) break;
      for (let n = 0; n < 5; n++)
        if ((await confirm(wrong(mail.at(-1)!.code), address)).status === 403) guesses++;
      now += 30 * second;
    }
    expect(guesses).toBe(30);
    expect(await start()).toEqual(refused('too_many_wrong_codes', 429));
    expect((await start(home, 'somebody.else@example.invalid')).status).toBe(200);
  });

  test('a new request sends the same code again while it works, so nobody can cancel it', async () => {
    const { start, confirm } = planner();
    const first = await start();
    expect(first.data).toMatchObject({ expires: now + 300 * second, resendAt: now + 30 * second });
    now += 29 * second;
    // No second mail within 30 seconds, and no reason to stop the person who has the code.
    expect(await start(stranger)).toEqual(first);
    expect(mail).toHaveLength(1);
    for (let n = 0; n < 3; n++) await confirm(wrong(mail[0]!.code), stranger);
    now += second;
    expect((await start(stranger)).data.expires).toBe(now + 300 * second);
    expect(mail).toHaveLength(2);
    expect(mail[1]).toEqual(mail[0]);
    now += 300 * second - 1;
    expect((await confirm(mail[0]!.code)).status).toBe(200);
    expect(await confirm(mail[0]!.code)).toEqual(refused('invalid_or_expired_code'));
  });

  test('five wrong guesses lock a code even when it is sent twice, and then a different one follows', async () => {
    const { start, confirm } = planner();
    await start();
    const { code } = mail[0]!;
    for (let n = 0; n < 3; n++) await confirm(wrong(code));
    now += 30 * second;
    await start();
    for (let n = 0; n < 2; n++) await confirm(wrong(code));
    expect(await confirm(code)).toEqual(refused('invalid_or_expired_code'));
    expect(await start()).toEqual(refused('wait_before_resend', 429));
    now += 30 * second;
    await start();
    expect(mail).toHaveLength(3);
    // One time in a million the new digits are the same.
    expect((await confirm(mail[2]!.code)).status).toBe(200);
  });

  test('a failed second mail does not cancel the code in the first one', async () => {
    let fail = false;
    const { start, confirm } = planner({
      sender: async (to, code) => {
        if (fail) throw Error('no connection');
        mail.push({ to, code });
      },
    });
    await start();
    now += 30 * second;
    fail = true;
    expect(await start()).toEqual(refused('delivery_unavailable', 503));
    expect((await confirm(mail[0]!.code)).status).toBe(200);
  });

  test('wrong codes add up with managed sign-in as well', async () => {
    const asked: string[] = [];
    const { start, confirm } = planner({
      login: {
        start: async (email) => void asked.push(email),
        confirm: async (_, code) => code === '123456',
      },
    });
    for (let n = 0; n < 10; n++)
      expect(await confirm('000000', stranger)).toEqual(refused('invalid_or_expired_code'));
    expect(await confirm('123456', stranger)).toEqual(refused('too_many_wrong_codes', 429));
    expect(await start(stranger)).toEqual(refused('too_many_wrong_codes', 429));
    expect(asked).toEqual([]);
    expect((await confirm('123456')).status).toBe(200);
  });

  test('an IPv6 network counts as one visitor', () => {
    for (const address of ['2001:db8:1:2::1', '2001:DB8:1:2:ffff:0:0:9', '2001:db8:1:2:3:4:5:6', '2001:db8:1:2::'])
      expect(visitor(address)).toBe('2001:db8:1:2');
    expect(visitor('2001:db8:1:3::1')).toBe('2001:db8:1:3');
    expect(visitor('2001:db8::1')).toBe('2001:db8:0:0');
    expect(visitor('::1')).toBe('0:0:0:0');
    expect(visitor('fe80::1%en0')).toBe('fe80:0:0:0');
    expect(visitor('::ffff:192.0.2.1')).toBe('192.0.2.1');
    expect(visitor('192.0.2.1')).toBe('192.0.2.1');
    expect(visitor()).toBe('unknown');
  });
});

describe('sessions', () => {
  test('organizers stay signed in while they use the planner, links and sample trips end on time', async () => {
    const { call, ok, login, plan } = planner();
    const bearer = await login();
    const { id } = await plan(bearer);
    const { token: link } = await ok('plans/' + id + '/links', { bearer, body: { person: 'bee', hours: 24 } });
    const { token: sample } = await ok('demos', { method: 'POST' });
    for (let day = 1; day <= 3; day++) {
      now += 23 * hour;
      expect((await call('plans', { bearer })).status).toBe(200);
      expect((await call('participant', { bearer: link })).status).toBe(day === 1 ? 200 : 401);
      expect((await call('plans', { bearer: sample })).status).toBe(day === 1 ? 200 : 401);
    }
    now += 24 * hour - 1;
    expect((await call('plans', { bearer })).status).toBe(200);
    now += 24 * hour;
    expect(await call('plans', { bearer })).toEqual(refused('access_unavailable', 401));
  });

  test('what has ended is removed at sign-in and while a session is in use', async () => {
    const store = await database();
    try {
      const { ok, start, login, plan } = planner({}, store);
      const rows = async () => {
        const found: Record<string, number> = {};
        for (const table of ['sessions', 'challenges', 'requests', 'request_budget', 'plans'])
          found[table] = (await store.transaction((sql) => sql.rows('select 1 from whos.' + table))).length;
        return found;
      };
      const { id } = await plan(await login());
      for (let day = 0; day < 5; day++) {
        const bearer = await login();
        await ok('plans/' + id + '/links', { bearer, body: { person: 'bee', hours: 1 } });
        await start(home, 'never.finished@example.invalid');
        now += 25 * hour;
      }
      const bearer = await login();
      expect(await rows()).toEqual({ sessions: 1, challenges: 0, requests: 0, request_budget: 0, plans: 1 });
      await ok('plans/' + id + '/links', { bearer, body: { person: 'bee', hours: 1 } });
      now += 2 * hour;
      await ok('plans', { bearer });
      // The link has ended. The organizer can still repeat the request that made it.
      expect(await rows()).toMatchObject({ sessions: 1, requests: 1, plans: 1 });
    } finally {
      await store.close();
    }
  }, 30000);
});

describe('plans', () => {
  test('the answer names who has a saved address, and one address belongs to one person', async () => {
    const { call, ok, login, plan } = planner();
    const bearer = await login();
    const { id } = await plan(bearer);
    const page = 'plans/' + id;
    expect(await ok(page, { bearer })).toMatchObject({ contacts: [] });
    let { revision } = await ok(page, { bearer }).then((data) => data.plan);
    const save = (person: string, email: string) =>
      call(page + '/contacts', { bearer, body: { revision, person, email, confirmed: true } });
    expect((await save('bee', 'bee@example.invalid')).status).toBe(200);
    revision++;
    const saved = await ok(page, { bearer });
    expect(saved.contacts).toEqual(['bee']);
    expect(saved.organizerContact).toBeUndefined();
    expect(JSON.stringify(saved)).not.toContain('bee@');
    expect(await save('olly', ' Bee@Example.invalid ')).toEqual(refused('contact_in_use', 409));
    // The same person can confirm the same address again.
    expect((await save('bee', 'bee@example.invalid')).status).toBe(200);
    revision++;
    // The organizer may take part, but the plan says that these codes reach the organizer.
    expect((await save('olly', 'OWNER@example.invalid')).status).toBe(200);
    expect(await ok(page, { bearer })).toMatchObject({ contacts: ['bee', 'olly'], organizerContact: 'olly' });
    const sample = await ok('demos', { method: 'POST' });
    expect((await ok('plans/' + sample.id, { bearer: sample.token })).contacts).toEqual([]);
  });

  test('the last changed plan comes first in the list', async () => {
    const { ok, login, plan } = planner();
    const bearer = await login();
    const ids: Record<string, string> = {};
    // The clock of the test database counts whole milliseconds.
    const tick = () => new Promise((done) => setTimeout(done, 3));
    for (const title of ['A dinner', 'B trip', 'C party']) {
      ids[title] = (await plan(bearer, title)).id;
      await tick();
    }
    const titles = async () => (await ok('plans', { bearer })).map((row: { title: string }) => row.title);
    expect(await titles()).toEqual(['C party', 'B trip', 'A dinner']);
    await ok('plans/' + ids['A dinner'] + '/questions', {
      bearer,
      body: { revision: 1, id: 'q', person: 'bee', question: 'Any allergies?' },
    });
    expect(await titles()).toEqual(['A dinner', 'C party', 'B trip']);
  });

  test('text that the database cannot store is refused as input, not as a server error', async () => {
    const { login, plan } = planner();
    for (const value of ['Din\u0000ner', 'Party \ud83c', '\udf89 Party'])
      expect((await plan(await login(), value)).revision).toBe(1);
    // A field that is not cleaned first.
    for (const [query, value] of [
      ['select $1::jsonb', JSON.stringify('Din\u0000ner')],
      ['select $1::jsonb', JSON.stringify('Party \ud83c')],
      ['select $1::text', 'Din\u0000ner'],
    ] as const) {
      const strict = planner({}, {
        ...db,
        transaction: (run) =>
          db.transaction(async (sql) => {
            await sql.rows(query, [value]);
            return run(sql);
          }),
      });
      expect(await strict.start()).toEqual(refused('invalid_input', 400));
    }
  });
});

test('the terminal reader accepts a personal link from the web app and from the API', async () => {
  const { api, ok, login, plan } = planner();
  const server = httpServer(api);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('no port');
  try {
    const bearer = await login();
    const { id } = await plan(bearer);
    const { token: link } = await ok('plans/' + id + '/links', { bearer, body: { person: 'bee' } });
    const origin = 'http://127.0.0.1:' + address.port;
    const read = async (text: string) => {
      const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/participant.ts'], {
        env: { ...process.env, API_ORIGIN: origin },
      });
      let output = '';
      child.stdout.on('data', (part) => (output += part));
      child.stdin.end(text + '\n');
      const [code] = await once(child, 'close');
      return code === 0 ? JSON.parse(output).person : code;
    };
    expect(
      await Promise.all([
        read(origin + '/invite#' + link),
        read('/invite#' + link),
        read('/api/participant#' + link),
        read('/plans#' + link),
        read('https://example.invalid/invite#' + link),
      ]),
    ).toEqual(['Bee', 'Bee', 'Bee', 1, 1]);
  } finally {
    server.close();
  }
}, 60000);

describe('analysis', () => {
  const messages = [
    { id: 'm001', author: 'P1', participantId: 'P1', text: 'Who is coming to dinner?' },
    { id: 'm002', author: 'P2', participantId: 'P2', text: 'I am in for dinner', replyTo: 'm001' },
  ];
  const body = { revision: 1, reviewed: true, chat: { messages }, activities: { m001: 'dinner' }, people: { P2: 'bee' } };
  const answer: Provider['complete'] = async ({ history }) => ({
    model: 'fixture',
    usage: { input: 10, output: 2 },
    calls: history.length ? [] : [{ name: 'retrieve_evidence', id: 'one', args: {} }],
    text: history.length ? '{"activities":[],"updates":[]}' : '',
  });

  test('a wrong Sentry address is named once and never breaks an analysis', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { ok, login, plan } = planner({
        dsn: 'https://not-a-dsn',
        provider: { name: 'ollama', model: 'fixture', complete: answer },
      });
      expect(log.mock.calls).toEqual([
        ['SENTRY_DSN is not a valid Sentry address. Analyses run without Sentry until it is corrected.'],
      ]);
      const bearer = await login();
      const page = 'plans/' + (await plan(bearer)).id;
      expect((await ok(page + '/analyze', { bearer, body })).trace.mode).toBe('local');
      expect((await ok(page + '/runs', { bearer })).map((run: any) => run.summary.status)).toEqual(['review']);
      expect(log).toHaveBeenCalledTimes(1);
    } finally {
      log.mockRestore();
    }
  });

  test('closing the browser ends the model call, and the next analysis can start', async () => {
    let called = () => {};
    let quick = false;
    const { api, ok, login, plan } = planner({
      provider: {
        name: 'ollama',
        model: 'fixture',
        complete: (req) =>
          quick
            ? answer(req)
            : new Promise((_, fail) => {
                req.signal?.addEventListener('abort', () => fail(req.signal!.reason));
                called();
              }),
      },
    });
    const server = httpServer(api);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('no port');
    try {
      const bearer = await login();
      const page = 'plans/' + (await plan(bearer)).id;
      const running = new Promise<void>((done) => (called = done));
      const tab = request({
        port: address.port,
        host: '127.0.0.1',
        path: '/api/' + page + '/analyze',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + bearer, 'Idempotency-Key': token() },
      });
      tab.on('error', () => {});
      tab.end(JSON.stringify(body));
      await running;
      tab.destroy();
      quick = true;
      const analyze = () =>
        fetch('http://127.0.0.1:' + address.port + '/api/' + page + '/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + bearer },
          body: JSON.stringify(body),
        }).then((res) => res.status);
      await vi.waitFor(async () => expect(await analyze()).toBe(200), { timeout: 5000, interval: 100 });
      const runs = (await ok(page + '/runs', { bearer })).map((run: any) => [run.summary.status, run.summary.reason]);
      expect(runs).toEqual([
        ['failed', 'stopped'],
        ['review', undefined],
      ]);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  }, 15000);
});

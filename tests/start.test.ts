import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createApi } from '../src/server/api.js';
import { token } from '../src/server/auth.js';
import { database } from '../src/server/db.js';

const root = resolve(import.meta.dirname, '..');
const settings = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) => !/^(?:SMTP_|SUPABASE_|API_|SENTRY_|ANTHROPIC_|OPENAI_|DATABASE_|ACCESS_|MIGRATE_|PORT$)/.test(key),
  ),
);
type Running = {
  child: ChildProcess;
  /** Its address, or 'ended' when it stopped before it was ready. */
  ready: Promise<string>;
  ended: Promise<number | null>;
  output: () => string;
};
let folder: string;
let ports: number[];
let running: Running[] = [];
beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'planner-start-'));
  const free = Array.from({ length: 6 }, () => createServer().listen(0, '127.0.0.1'));
  await Promise.all(free.map((server) => once(server, 'listening')));
  ports = free.map((server) => (server.address() as AddressInfo).port);
  await Promise.all(free.map((server) => new Promise((done) => server.close(done))));
});
afterEach(async () => {
  for (const server of running) server.child.kill('SIGKILL');
  await Promise.all(running.map((server) => server.ended));
  running = [];
  rmSync(folder, { recursive: true, force: true });
});

// The real command in an empty folder, so it cannot read a private .env file or saved plans.
function start(env: Record<string, string> = {}, args: string[] = []): Running {
  const child = spawn(
    process.execPath,
    ['--import', join(root, 'node_modules/tsx/dist/loader.mjs'), join(root, 'src/server/start.ts'), ...args],
    { cwd: folder, env: { ...settings, API_PROVIDER: 'off', PORT: String(ports.pop()), ...env } },
  );
  let output = '';
  const ended = once(child, 'close').then(([code]) => code as number | null);
  const ready = new Promise<string>((done) => {
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', (part: Buffer) => {
        output += part;
        const address = output.match(/listening on (http:\/\/127\.0\.0\.1:\d+)\//)?.[1];
        if (address) done(address);
      });
    void ended.then(() => done('ended'));
  });
  running.push({ child, ready, ended, output: () => output });
  return running.at(-1)!;
}
async function trip(address: string) {
  const response = await fetch(address + '/api/demos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  expect(response.status).toBe(200);
  return (await response.json()) as { id: string; token: string };
}
async function saved(address: string, trips: { id: string; token: string }[]) {
  const found = await Promise.all(
    trips.map(({ id, token }) =>
      fetch(address + '/api/plans/' + id, { headers: { Authorization: 'Bearer ' + token } }),
    ),
  );
  return found.map((response) => response.status);
}

test('only one server uses a data folder, and nothing is lost when it stops or crashes', async () => {
  const first = start();
  const trips = [await trip(await first.ready)];
  const second = start();
  expect(await second.ready).toBe('ended');
  expect(await second.ended).toBe(1);
  expect(second.output()).toMatch(/^Another Who’s In\? server already uses the data in .*local\/postgres\./);
  trips.push(await trip(await first.ready));

  // A closed terminal window.
  first.child.kill('SIGHUP');
  expect(await first.ended).toBe(0);
  const third = start();
  expect(await saved(await third.ready, trips)).toEqual([200, 200]);
  trips.push(await trip(await third.ready));

  // A crash leaves the lock file behind. Of several new servers exactly one may continue.
  third.child.kill('SIGKILL');
  await third.ended;
  expect(readdirSync(join(folder, 'local'))).toContain('postgres.lock');
  const next = [start(), start(), start()];
  const ready = (await Promise.all(next.map((server) => server.ready))).filter((address) => address !== 'ended');
  expect(ready).toHaveLength(1);
  expect(await saved(ready[0]!, trips)).toEqual([200, 200, 200]);
}, 120000);

test('a port that is taken is named in one line, and the data folder is free again', async () => {
  const other = createServer().listen(0, '127.0.0.1');
  await once(other, 'listening');
  try {
    const { port } = other.address() as AddressInfo;
    const server = start({ PORT: String(port) });
    expect(await server.ended).toBe(1);
    expect(server.output()).toBe(
      'Port ' + port + ' is already in use. Stop the program that uses it, or set PORT to another number.\n',
    );
    const db = await database({ dir: join(folder, 'local/postgres') });
    await db.close();
  } finally {
    other.close();
  }
}, 120000);

test('a database connection that drops fails only the request that used it', async () => {
  // Speaks just enough of the PostgreSQL protocol to accept a login and simple statements.
  const message = (type: string, body: string) => {
    const head = Buffer.alloc(5, type);
    head.writeInt32BE(4 + body.length, 1);
    return Buffer.concat([head, Buffer.from(body)]);
  };
  const sockets: Socket[] = [];
  let cut = true;
  const server = createServer((socket) => {
    sockets.push(socket);
    socket.once('data', () => {
      socket.write(Buffer.concat([message('R', '\0\0\0\0'), message('Z', 'I')]));
      socket.on('data', (data) => {
        if (cut && !data.includes('begin')) return socket.destroy();
        socket.write(Buffer.concat([message('C', 'OK\0'), message('Z', 'T')]));
      });
    });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const db = await database({ url: 'postgres://planner@127.0.0.1:' + port + '/plans' });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const lost = { status: 503, code: 'service_unavailable' };
  try {
    const api = createApi(db, { secret: token() });
    expect(await api({ method: 'GET', path: '/api/plans', bearer: token() })).toEqual({
      status: 503,
      data: { error: 'service_unavailable' },
    });
    cut = false;
    expect(await db.transaction((sql) => sql.rows('select 1'))).toEqual([]);
    // Between two statements of one request.
    const quiet = db.transaction(async () => {
      sockets.at(-1)!.destroy();
      await new Promise((done) => setTimeout(done, 100));
    });
    await expect(quiet).rejects.toMatchObject(lost);
    expect(await db.transaction((sql) => sql.rows('select 1'))).toEqual([]);
    // The database cannot be reached at all.
    server.close();
    for (const socket of sockets) socket.destroy();
    await new Promise((done) => setTimeout(done, 100));
    await expect(db.transaction((sql) => sql.rows('select 1'))).rejects.toMatchObject(lost);
  } finally {
    server.close();
    await db.close();
    log.mockRestore();
  }
});

test('settings that are missing or wrong are named when the server starts', async () => {
  const email = 'Email is not set up. The sample trip works, but real plans need email settings. See docs/backend.md.';
  const sentry = 'SENTRY_DSN is not a valid Sentry address. Analyses run without Sentry until it is corrected.';
  const plain = start({ API_SENTRY: 'yes', SENTRY_DSN: 'https://not-a-dsn' });
  const address = await plain.ready;
  await vi.waitFor(() => expect(plain.output()).toContain(email));
  expect(plain.output()).toContain(sentry);
  expect(plain.output()).not.toContain('not-a-dsn');
  expect((await fetch(address + '/api/health')).status).toBe(200);
  plain.child.kill('SIGTERM');
  expect(await plain.ended).toBe(0);

  const unclear = start({ API_DEMO_ONLY: 'yes please' });
  expect(await unclear.ended).toBe(1);
  expect(unclear.output()).toBe('API_DEMO_ONLY must be yes or no. Correct it in .env or in the command.\n');

  // Capitals and a line break copied from a settings page. The public demo needs no email.
  const demo = start({ API_DEMO_ONLY: 'Yes\n' });
  const body = JSON.stringify({ email: 'pat@example.invalid' });
  const signIn = await fetch((await demo.ready) + '/api/auth/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  expect(await signIn.json()).toEqual({ error: 'demo_operation_unavailable' });
  expect(demo.output()).not.toContain('Email');
}, 120000);

test('a wrong setting is named, ends the program and leaves no lock', async () => {
  const wrong = (names: string) =>
    'A setting is missing or wrong. Check ' + names + ' in .env or in the command. See docs/backend.md.\n';
  const cases: [Record<string, string>, string][] = [
    [{ API_PROVIDER: 'gemini' }, wrong('API_PROVIDER, API_MODEL and the key of this provider')],
    [{ API_PROVIDER: 'anthropic' }, wrong('API_PROVIDER, API_MODEL and the key of this provider')],
    [{ PORT: 'web' }, wrong('PORT')],
    [{ ACCESS_SECRET: 'private-value' }, wrong('ACCESS_SECRET (at least 32 characters)')],
  ];
  for (const [env, message] of cases) {
    const server = start(env);
    expect(await server.ended).toBe(1);
    expect(server.output()).toBe(message);
  }
  const next = start();
  expect(await next.ready).toMatch(/^http/u);
}, 120000);

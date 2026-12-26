// Execute the Web-standard function against a fresh database, using the same
// HTTP client as the standalone demo. No deployment, real messages or models.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { buffer } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { database } from '../src/server/db.js';
import { token } from '../src/server/auth.js';
import { demo } from './demo.js';

const socket = process.env.WHOS_TEST_SOCKET;
assert(socket && /^\/tmp\/whos-pg\.[\w]+$/.test(socket));
const url = 'postgresql://planner@localhost/postgres?host=' + encodeURIComponent(socket);
for (const key of Object.keys(process.env)) {
  if (/^(SMTP_|SUPABASE_|API_|SENTRY_|ANTHROPIC_|OPENAI_)/.test(key)) delete process.env[key];
}
process.env.DATABASE_URL = url;
process.env.ACCESS_SECRET = token();
process.env.API_DEMO_ONLY = 'yes';
const db = await database({ url, migrate: true });
const file = process.env.WHOS_FUNCTION_FILE;
const handler = file
  ? (await import(pathToFileURL(file).href)).default
  : (await import('../api/index.js')).default;
const server = createServer(async (req, res) => {
  const path = new URL(req.url!, 'http://localhost');
  assert(path.pathname.startsWith('/api/'));
  path.searchParams.set('route', path.pathname.slice(5));
  path.pathname = '/api/index';
  const request = new Request(path, {
    method: req.method,
    headers: new Headers(req.headers as Record<string, string>),
    body: req.method === 'GET' ? undefined : new Uint8Array(await buffer(req)),
  });
  const response = await handler.fetch(request);
  res.statusCode = response.status;
  res.end(await response.text());
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
assert(address && typeof address !== 'string');
try {
  const preview = await handler.fetch(
    new Request('https://example.invalid/api/index?route=replay/hotel&room=4500'),
  );
  assert.equal(preview.status, 200);
  assert.deepEqual((await preview.json()).preview.expenseApprovals, ['organizer']);
  const unavailable = await handler.fetch(
    new Request('https://example.invalid/api/index?route=auth/start', { method: 'POST' }),
  );
  assert.equal(unavailable.status, 404);
  await demo('http://127.0.0.1:' + address.port, console.log);
  const { count } = (await db.transaction((s) =>
    s.one<{ count: string }>(
      "select count(*) from whos.decisions where action='decision_split' and snapshot->'expenses'->'room'->>'version'='2'",
    ),
  ))!;
  assert.equal(Number(count), 1);
  console.log(
    process.version + '   ' + (file ? 'Packaged' : 'Source') + ' web handler passed with one final split.',
  );
} finally {
  server.close();
  await db.close();
}

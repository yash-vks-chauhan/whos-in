// Execute the Web-standard function against a fresh database, using the same
// HTTP client as the standalone demo. No deployment, real messages or models.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { buffer } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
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
const config = file && resolve(dirname(file), '../../../../config.json');
type Rewrite = { src: string; dest: string };
const routes: Rewrite[] =
  config && existsSync(config)
    ? JSON.parse(readFileSync(config, 'utf8')).routes.filter(
        (row: Partial<Rewrite>) => row.src && row.dest?.startsWith('/api/index?'),
      )
    : [
        { src: '^/$', dest: '/api/index?route=replay' },
        { src: '^/api/(.*)$', dest: '/api/index?route=$1' },
      ];
// Test the built rewrites, including all query parameters emitted by the builder.
function rewritten(url: URL) {
  const rule = routes.find((row) => new RegExp(row.src).test(url.pathname));
  assert(rule, 'Missing web rewrite');
  const target = new URL(url.pathname.replace(new RegExp(rule.src), rule.dest), url);
  for (const [key, value] of url.searchParams) target.searchParams.append(key, value);
  return target;
}
const handler = file
  ? (await import(pathToFileURL(file).href)).default
  : (await import('../api/index.js')).default;
const server = createServer(async (req, res) => {
  const path = new URL(req.url!, 'http://localhost');
  assert(path.pathname.startsWith('/api/'));
  const request = new Request(rewritten(path), {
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
  const sample = (path: string) =>
    handler.fetch(new Request(rewritten(new URL(path, 'https://example.invalid'))));
  assert.equal((await sample('/')).status, 200);
  for (const key of ['pottery', 'clinic']) {
    const replay = await (await sample('/api/replay/' + key)).json();
    assert.equal(replay.rulesAloneFixOriginal, key === 'clinic');
    assert.equal(replay.compare.revisedProposalWithCurrentRules.exact, true);
    assert.equal(replay.recordings.before.spans.length, 6);
    assert.equal(replay.recordings.fixed.spans.length, 6);
  }
  const preview = await sample('/api/replay/hotel?room=4500');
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

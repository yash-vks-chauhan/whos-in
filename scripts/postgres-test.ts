import assert from 'node:assert/strict';
import { once } from 'node:events';
import { database } from '../src/server/db.js';
import { httpServer } from '../src/server/http.js';
import { token } from '../src/server/auth.js';
import { createApi } from '../src/server/api.js';
import { demo } from './demo.js';
const sock = process.env.WHOS_TEST_SOCKET;
assert(sock && /^\/tmp\/whos-pg\.[\w]+$/.test(sock));
const url = 'postgresql://planner@localhost/postgres?host=' + encodeURIComponent(sock);
const db = await database({ url, migrate: true });
const server = httpServer(createApi(db, { secret: token() }));
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const a = server.address();
assert(a && typeof a !== 'string');
try {
  const rows = await Promise.all(
    [0, 1].map(() =>
      db.transaction((s) => s.one<{ pid: number }>('select pg_backend_pid() pid,pg_sleep(0.05)')),
    ),
  );
  assert.notEqual(rows[0]!.pid, rows[1]!.pid);
  console.log('Two distinct PostgreSQL backend sessions verified.');
  await demo('http://127.0.0.1:' + a.port, console.log);
  const applied = await db.transaction((s) =>
    s.rows(
      "select revision from whos.decisions where action='decision_split' and snapshot->'expenses'->'room'->>'version'='2'",
    ),
  );
  assert.equal(applied.length, 1);
  console.log('Exactly one committed split revision.');
} finally {
  server.close();
  await db.close();
}

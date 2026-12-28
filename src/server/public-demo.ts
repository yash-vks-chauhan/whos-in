import type { SQL, Store } from './db.js';
import { visitor, type Access } from './auth.js';
import { requireThat } from '../domain/plan.js';

export const demoLifetime = 2 * 60 * 60 * 1000;

/** Reads the API_DEMO_ONLY setting. Anything but a clear yes or no is undefined and must keep a public site closed. */
export function demoOnly(value: string | undefined) {
  const word = value?.trim().toLowerCase();
  return word === 'yes' || word === 'true' ? true : word === 'no' || word === 'false' ? false : undefined;
}

// Only an isolated trip, its participants and their approvals. A public deployment
// cannot sign in, store chat excerpts, resolve contacts, upload files or call AI.
export function publicOperation(method: string, path: string) {
  if (method === 'GET') return /^\/api\/(?:plans(?:\/[\w-]+(?:\/history)?)?|participant)$/.test(path);
  if (method === 'DELETE') return /^\/api\/plans\/[\w-]+\/links\/[\w-]+$/.test(path);
  return (
    method === 'POST' &&
    /^\/api\/(?:demos|logout|plans\/[\w-]+\/(?:ask|simulate|proposals|dismiss|attendance|links|reset)|verification\/(?:start|confirm)|proposals\/[\w-]+\/decisions|participant\/response)$/.test(
      path,
    )
  );
}

export async function admit(db: Store, auth: Access, address: string, path: string) {
  const now = auth.now();
  const end = (Math.floor(now / 60000) + 1) * 60000;
  const cost = path === '/api/demos' ? 'new' : /\/(?:start|analyze|vision)$/.test(path) ? 'slow' : 'normal';
  // Rotate even the keyed digest every minute. Commit failed attempts too.
  const bucket = auth.digest('rate', end, cost, visitor(address));
  const maximum = cost === 'new' ? 6 : cost === 'slow' ? 20 : 240;
  return db.transaction(async (sql) => {
    const count = await sql.one<{ hits: number }>(
      `
      insert into whos.request_budget(bucket,window_end,hits) values ($1,$2,1)
      on conflict (bucket) do update set hits=whos.request_budget.hits+1
      where whos.request_budget.hits<$3 returning hits`,
      [bucket, end, maximum],
    );
    if (count?.hits === 1) await sql.rows('delete from whos.request_budget where window_end<=$1', [now]);
    return !!count;
  });
}

/** The owner of a new public trip starts with this keyed digest, so that a visitor's open trips can be counted. */
export async function reserveDemo(sql: SQL, now: number, guest: string) {
  // Serialize admission and cleanup across function instances, not ordinary reads.
  await sql.rows('select pg_advisory_xact_lock(1521310789)');
  await sql.rows(
    `with expired as (
    delete from whos.plans where demo and demo_ends<=$1 returning owner_id
  ) delete from whos.sessions where owner_id in (select owner_id from expired)`,
    [now],
  );
  const open = await sql.one<{ all: string; own: string }>(
    `select count(*) as all, count(*) filter (where starts_with(owner_id,$1)) as own
    from whos.plans where demo_ends is not null`,
    [guest],
  );
  // Every new tab opens a trip, and an office or a phone network can share one address.
  requireThat(open && Number(open.own) < 30, 'too_many_demos', 429);
  requireThat(Number(open.all) < 200, 'demo_busy_use_replay', 429);
  return now + demoLifetime;
}

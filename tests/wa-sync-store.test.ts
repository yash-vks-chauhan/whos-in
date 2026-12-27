import {
  chmodSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { exportChat, preview } from '../src/client/imports/index.js';
import { SyncStore, type Entry } from '../src/client/wa-sync/store.js';

let dir: string;
let file: string;
let store: SyncStore;
const group = 'private_group';
const poll: Entry = {
  id: 'private_poll',
  author: 'private_organizer',
  timestamp: 1_800_000_001,
  text: 'Cab to the station?',
};
const reply: Entry = {
  id: 'private_reply',
  author: 'private_member',
  timestamp: 1_800_000_002,
  text: 'Definitely!',
  parent: poll.id,
};
const reopen = () => {
  store.close();
  store = new SyncStore(dir);
};
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'who-sync-store-'));
  file = join(dir, 'messages.sqlite');
  store = new SyncStore(dir);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

test('persists per-account, per-group rows privately while suppressing repeated live and history deliveries', () => {
  expect(store.draft(group)).toBeUndefined();
  expect(store.latest(group)).toBeUndefined();
  expect(store.has(group, poll.id)).toBe(false);
  expect(store.put(group, poll, 'create')).toBe(true);
  expect(store.put(group, poll, 'create')).toBe(false);
  expect(store.put(group, poll, 'history')).toBe(false);
  expect(store.put(group, { ...poll, id: 'another' }, 'create')).toBe(true);
  expect(store.put('other', { ...poll, text: 'Other group' }, 'history')).toBe(true);
  expect(store.count(group)).toBe(2);
  expect(store.count('other')).toBe(1);
  expect(store.has(group, poll.id)).toBe(true);
  if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
  chmodSync(file, 0o644);
  reopen();
  expect(store.draft('other')?.messages[0]!.text).toBe('Other group');
  const draft = store.draft(group)!;
  expect(draft.messages.map((r) => r.text)).toEqual([poll.text, poll.text]);
  expect(JSON.stringify(draft)).not.toMatch(/private_|Other group/);
  expect(draft.participants.map((p) => p.label)).toEqual(['P1']);
  if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
});

test('a late invitation resolves an orphan only in the same group and survives reviewed export', () => {
  store.put(group, reply, 'create');
  store.put('other', poll, 'history');
  expect(store.draft(group)?.messages[0]?.replyTo).toBe('missing');
  store.put(group, poll, 'history');
  expect(store.latest(group)).toBe(reply.timestamp);
  const draft = store.draft(group)!;
  expect(draft.messages.map((r) => r.text)).toEqual([poll.text, reply.text]);
  expect(draft.messages[1]?.replyTo).toBe('r1');
  expect(() => exportChat(draft, {})).toThrow();
  expect(exportChat(draft, { approve: true })).toEqual({
    messages: [
      { id: 'm001', author: 'P1', participantId: 'P1', text: poll.text },
      { id: 'm002', author: 'P2', participantId: 'P2', text: reply.text, replyTo: 'm001' },
    ],
  });
  expect(JSON.stringify(draft)).not.toContain('private_');
});

test('same-second quote chains are sorted before their replies, including reversed history delivery', () => {
  store.put(group, { ...reply, id: 'third', parent: reply.id, text: 'Me too' }, 'create');
  store.put(group, reply, 'history');
  store.put(group, { ...poll, timestamp: reply.timestamp }, 'history');
  const draft = store.draft(group)!;
  expect(draft.messages.map((m) => m.replyTo)).toEqual([null, 'r1', 'r2']);
  expect(draft.messages.map((m) => m.sender)).toEqual(['u1', 'u2', 'u2']);
  expect(preview(draft).blocked).toEqual([]);
});

test('a broken or cyclic parent cannot produce a forward link', () => {
  store.put(group, { ...poll, id: 'earlier', parent: 'later' }, 'create');
  store.put(group, { ...reply, id: 'later', parent: 'linked' }, 'create');
  store.put(group, { ...reply, id: 'linked', parent: 'later' }, 'create');
  const draft = store.draft(group)!;
  expect(draft.messages.map((m) => m.replyTo)).toEqual(['missing', 'missing', 'r2']);
  expect(preview(draft).blocked).toEqual([]);
});

test('an edit is idempotent, keeps the original parent and cannot rewrite identity or timestamp', () => {
  store.put(group, poll, 'history');
  store.put(group, reply, 'create');
  const changed = { ...reply, text: 'No cab after all', parent: undefined };
  expect(store.put(group, changed, 'edit')).toBe(true);
  expect(store.put(group, changed, 'edit')).toBe(false);
  expect(store.put(group, { ...reply, author: 'someoneElse' }, 'edit')).toBe(false);
  expect(store.put(group, { ...reply, timestamp: reply.timestamp + 1 }, 'edit')).toBe(false);
  reopen();
  expect(store.put(group, reply, 'history')).toBe(false);
  expect(store.put(group, reply, 'create')).toBe(false);
  expect(store.draft(group)?.messages[1]).toMatchObject({ text: changed.text, replyTo: 'r1' });
  expect(store.count(group)).toBe(2);
});

test('an early edit survives the late original while revocations beat every delivery type', () => {
  expect(store.put(group, { ...poll, text: 'Updated plan' }, 'edit')).toBe(true);
  expect(store.put(group, poll, 'create')).toBe(false);
  expect(store.draft(group)?.messages[0]!.text).toBe('Updated plan');
  expect(store.remove(group, poll.id)).toBe(true);
  expect(store.remove(group, poll.id)).toBe(false);
  expect(store.remove(group, reply.id)).toBe(true);
  reopen();
  for (const event of ['create', 'history', 'edit'] as const) {
    expect(store.put(group, poll, event)).toBe(false);
    expect(store.put(group, reply, event)).toBe(false);
  }
  expect(store.latest(group)).toBeUndefined();
  expect(store.count(group)).toBe(0);
  expect(store.has(group, poll.id)).toBe(false);
  expect(store.draft(group)).toBeUndefined();
  expect(store.put('other', poll, 'create')).toBe(true);
});

test('history replaces a saved text with an edited one, but not a later edit, another author or a deletion', () => {
  const text = () => store.draft(group)?.messages[0]?.text;
  const put = (text: string, more: Partial<Entry> = {}) => store.put(group, { ...poll, text, ...more }, 'history');
  store.put(group, poll, 'create');
  expect(put(poll.text)).toBe(false);
  expect(put('Bus to the station?')).toBe(true);
  expect(put('Spam', { author: 'someoneElse' })).toBe(false);
  expect(put('Spam', { timestamp: poll.timestamp + 1 })).toBe(false);
  store.put(group, { ...poll, text: 'Train?', edited: 2000 }, 'edit');
  reopen();
  expect(put('Bus to the station?')).toBe(false);
  expect(put('Taxi?', { edited: 1999 })).toBe(false);
  expect(text()).toBe('Train?');
  expect(put('Taxi?', { edited: 2001 })).toBe(true);
  expect(store.put(group, { ...poll, text: 'Duplicate', edited: 9000 }, 'create')).toBe(false);
  expect(text()).toBe('Taxi?');
  store.remove(group, poll.id);
  expect(put('Taxi?', { edited: 9000 })).toBe(false);
  expect(store.count(group)).toBe(0);
  const inspection = new DatabaseSync(file, { readOnly: true });
  try {
    expect(inspection.prepare('SELECT edited FROM messages').all()).toEqual([{ edited: null }]);
  } finally {
    inspection.close();
  }
});

test('a database of an older version keeps its messages', () => {
  store.close();
  rmSync(file);
  const old = new DatabaseSync(file);
  try {
    old.exec(`CREATE TABLE messages (seq INTEGER PRIMARY KEY, grp TEXT NOT NULL, id TEXT NOT NULL, author TEXT,
        timestamp INTEGER, body TEXT, quoted TEXT, UNIQUE (grp, id)) STRICT;
      INSERT INTO messages(grp,id,author,timestamp,body) VALUES ('private_group','x','someone',1800000000,'Older')`);
  } finally {
    old.close();
  }
  chmodSync(file, 0o600);
  store = new SyncStore(dir);
  reopen();
  expect(store.put(group, poll, 'create')).toBe(true);
  expect(store.draft(group)?.messages.map((m) => m.text)).toEqual(['Older', poll.text]);
});

test('lists every group with saved rows', () => {
  expect(store.groups()).toEqual([]);
  store.put(group, poll, 'create');
  store.put(group, reply, 'create');
  store.put('other', poll, 'create');
  store.remove('third', poll.id);
  expect(store.groups().sort()).toEqual(['other', group, 'third']);
  store.purge(group);
  expect(store.groups().sort()).toEqual(['other', 'third']);
});

test('revocation clears the body and author, preserves a missing link and purge stays within the selected group', () => {
  const marker = 'only-this-message-945399';
  store.put(group, { ...poll, text: marker.repeat(250) }, 'history');
  store.put(group, reply, 'create');
  store.put('other', { ...poll, text: 'Another conversation' }, 'history');
  store.remove(group, poll.id);
  expect(store.draft(group)?.messages[0]).toMatchObject({ text: reply.text, replyTo: 'missing' });
  expect(readFileSync(file).includes(Buffer.from(marker))).toBe(false);
  const inspection = new DatabaseSync(file, { readOnly: true });
  try {
    expect(
      inspection
        .prepare('SELECT author, timestamp, body, quoted FROM messages WHERE grp=? AND id=?')
        .get(group, poll.id),
    ).toMatchObject({ author: null, timestamp: null, body: null, quoted: null });
  } finally {
    inspection.close();
  }
  store.purge(group);
  reopen();
  expect(store.draft(group)).toBeUndefined();
  expect(readFileSync(file).includes(Buffer.from(reply.text))).toBe(false);
  expect(store.draft('other')?.messages[0]?.text).toBe('Another conversation');
  expect(readdirSync(dir)).toEqual(['messages.sqlite']);
});

test('rejects non-opaque keys and invalid dates without reflecting values or changing the snapshot', () => {
  expect(() => store.put('1234@g.us', poll, 'create')).toThrow('Invalid sync key.');
  expect(() => store.put(group, { ...poll, author: 'name with spaces' }, 'create')).toThrow(
    'Invalid sync key.',
  );
  expect(() => store.put(group, { ...poll, parent: '123@lid' }, 'create')).toThrow('Invalid sync key.');
  for (const timestamp of [NaN, -1, Infinity, 0.2, 253402300800]) {
    expect(() => store.put(group, { ...poll, timestamp }, 'create')).toThrow('Invalid sync message.');
  }
  for (const text of [' ', 'abc\u0000def', 'a'.repeat(65537)]) {
    expect(() => store.put(group, { ...poll, text }, 'create')).toThrow('Invalid sync message.');
  }
  expect(store.count(group)).toBe(0);
});

test.runIf(process.platform !== 'win32')(
  'a linked database cannot redirect private messages to other files',
  () => {
    const elsewhere = mkdtempSync(join(tmpdir(), 'who-sync-protect-'));
    try {
      const target = join(dir, 'unrelated');
      const path = join(elsewhere, 'messages.sqlite');
      writeFileSync(target, 'unrelated data');
      symlinkSync(target, path);
      expect(() => new SyncStore(elsewhere)).toThrow();
      rmSync(path);
      linkSync(target, path);
      expect(() => new SyncStore(elsewhere)).toThrow();
      expect(readFileSync(target, 'utf8')).toBe('unrelated data');
    } finally {
      rmSync(elsewhere, { recursive: true, force: true });
    }
  },
);

test('the private review is bounded to the latest 20,000 rows and does not discard earlier stored messages', () => {
  const seed = new DatabaseSync(file);
  try {
    seed.exec(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<20001)
      INSERT INTO messages(grp,id,author,timestamp,body) SELECT 'private_group',n,'single',n,'example '||n FROM seq`);
  } finally {
    seed.close();
  }
  const draft = store.draft(group)!;
  expect(draft.messages).toHaveLength(20000);
  expect(draft.sources[0]?.warnings).toContain('latest-messages-only');
  expect(draft.messages.at(0)?.text).toBe('example 2');
  expect(draft.messages.at(-1)?.text).toBe('example 20001');
  expect(store.count(group)).toBe(20001);
  expect(store.has(group, '1')).toBe(true);
  store.remove(group, '20001');
  expect(store.latest(group)).toBe(20000);
}, 15000);

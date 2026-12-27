import { closeSync, constants, fchmodSync, fstatSync, lstatSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { checkDraft, type Draft } from '../imports/index.js';

export type Entry = {
  id: string;
  author: string;
  timestamp: number;
  text: string;
  parent?: string;
  /** When the text was edited, in milliseconds, if it was. */
  edited?: number;
};

const reviewLimit = 20_000;

function key(value: string) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(value)) throw Error('Invalid sync key.');
  return value;
}

function openStore(dir: string) {
  if (!lstatSync(dir).isDirectory()) throw Error('Expected a private account directory.');
  const file = join(dir, 'messages.sqlite');
  const fd = openSync(file, constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) throw Error('Expected a private message database.');
    fchmodSync(fd, 0o600);
  } finally {
    closeSync(fd);
  }
  const db = new DatabaseSync(file);
  try {
    db.exec(`
      PRAGMA trusted_schema = OFF;
      PRAGMA secure_delete = ON;
      PRAGMA journal_mode = DELETE;
      PRAGMA temp_store = MEMORY;
      CREATE TABLE IF NOT EXISTS messages (
        seq INTEGER PRIMARY KEY,
        grp TEXT NOT NULL,
        id TEXT NOT NULL,
        author TEXT,
        timestamp INTEGER,
        body TEXT,
        quoted TEXT,
        UNIQUE (grp, id),
        CHECK (
          (body IS NOT NULL AND author IS NOT NULL AND timestamp IS NOT NULL)
          OR (body IS NULL AND author IS NULL AND timestamp IS NULL AND quoted IS NULL)
        )
      ) STRICT;
      CREATE INDEX IF NOT EXISTS timeline ON messages(grp, timestamp, seq) WHERE body IS NOT NULL;
    `);
    // Added later. Databases from before keep their messages.
    const columns = db.prepare('PRAGMA table_info(messages)').all();
    if (!columns.some((column) => column.name === 'edited'))
      db.exec('ALTER TABLE messages ADD COLUMN edited INTEGER');
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

function queries(db: DatabaseSync) {
  const insert = 'INSERT INTO messages (grp,id,author,timestamp,body,quoted,edited) VALUES (?,?,?,?,?,?,?)';
  const live = 'FROM messages WHERE grp = ? AND body IS NOT NULL';
  const update = (when: string) =>
    db.prepare(`${insert}
      ON CONFLICT(grp,id) DO UPDATE SET
        body=excluded.body, edited=excluded.edited, quoted=coalesce(messages.quoted,excluded.quoted)
      WHERE messages.body IS NOT NULL AND messages.author=excluded.author
        AND messages.timestamp=excluded.timestamp AND ${when}`);
  return {
    // A duplicate create changes nothing. History can bring a text that was edited while the group
    // was paused, but it never overwrites a later live edit or a tombstone.
    create: db.prepare(insert + ' ON CONFLICT(grp,id) DO NOTHING'),
    edit: update('(messages.body<>excluded.body OR (messages.quoted IS NULL AND excluded.quoted IS NOT NULL))'),
    history: update('messages.body<>excluded.body AND coalesce(excluded.edited,0)>=coalesce(messages.edited,0)'),
    revoke: db.prepare(`
      INSERT INTO messages(grp,id) VALUES (?,?)
      ON CONFLICT(grp,id) DO UPDATE SET author=NULL,timestamp=NULL,body=NULL,quoted=NULL,edited=NULL
      WHERE messages.body IS NOT NULL`),
    groups: db.prepare('SELECT DISTINCT grp FROM messages'),
    count: db.prepare('SELECT count(*) AS total ' + live),
    latest: db.prepare('SELECT timestamp ' + live + ' ORDER BY timestamp DESC LIMIT 1'),
    exists: db.prepare('SELECT 1 ' + live + ' AND id=?'),
    draft: db.prepare(
      'SELECT id,author,timestamp,body AS text,quoted AS parent ' +
        live +
        ' ORDER BY timestamp DESC,seq DESC LIMIT ?',
    ),
    purge: db.prepare('DELETE FROM messages WHERE grp=?'),
  };
}

// A quoted poll and its replies can share a second and arrive out of order.
// Walk same-second parent chains first. Missing, cyclic or future parents are
// left unresolved rather than binding a reply to an unrelated adjacent row.
function chronological(rows: Entry[]) {
  const remaining = new Map(rows.map((row) => [row.id, row]));
  const result: Entry[] = [];
  for (const row of rows) {
    let next: Entry | undefined = row;
    const chain: Entry[] = [];
    while (next && next.timestamp === row.timestamp && remaining.delete(next.id)) {
      chain.push(next);
      next = next.parent ? remaining.get(next.parent) : undefined;
    }
    while (chain.length) result.push(chain.pop()!);
  }
  return result;
}

/** One private database per linked account. Its caller checks group selection before every operation. */
export class SyncStore {
  private readonly db: DatabaseSync;
  private readonly sql: ReturnType<typeof queries>;

  constructor(dir: string) {
    this.db = openStore(dir);
    try {
      this.sql = queries(this.db);
    } catch (e) {
      this.db.close();
      throw e;
    }
  }

  put(group: string, entry: Entry, mode: 'create' | 'edit' | 'history'): boolean {
    if (
      !Number.isSafeInteger(entry.timestamp) ||
      entry.timestamp < 0 ||
      entry.timestamp > 253402300799 ||
      typeof entry.text !== 'string' ||
      !entry.text.trim() ||
      entry.text.includes('\0') ||
      entry.text.length > 65_536
    )
      throw Error('Invalid sync message.');
    return (
      this.sql[mode].run(
        key(group),
        key(entry.id),
        key(entry.author),
        entry.timestamp,
        entry.text,
        entry.parent === undefined ? null : key(entry.parent),
        entry.edited ?? (mode === 'edit' ? Date.now() : null),
      ).changes === 1
    );
  }

  remove(group: string, id: string): boolean {
    return this.sql.revoke.run(key(group), key(id)).changes === 1;
  }

  has(group: string, id: string): boolean {
    return !!this.sql.exists.get(key(group), key(id));
  }

  /** All groups with saved messages or deletion markers. */
  groups(): string[] {
    return this.sql.groups.all().map((row) => row.grp as string);
  }

  count(group: string): number {
    return Number(this.sql.count.get(key(group))!.total);
  }

  latest(group: string): number | undefined {
    return this.sql.latest.get(key(group))?.timestamp as number | undefined;
  }

  draft(group: string): Draft | undefined {
    const rows: Entry[] = [];
    let size = 0;
    const warnings = ['review-private-text'];
    for (const row of this.sql.draft.iterate(key(group), reviewLimit + 1)) {
      // Keep the JSON review readable by the importer's 64 MiB reader even for
      // unusually long messages. This limits the snapshot only, never storage.
      size += Buffer.byteLength(JSON.stringify(row.text));
      if (rows.length >= reviewLimit || size > 32 * 1024 * 1024) {
        warnings.push('latest-messages-only');
        break;
      }
      rows.push({
        id: row.id as string,
        author: row.author as string,
        timestamp: row.timestamp as number,
        text: row.text as string,
        parent: (row.parent as string | null) ?? undefined,
      });
    }
    if (!rows.length) return;
    const speakers = new Map<string, string>();
    const refs = new Map<string, string>();
    const participants: Draft['participants'] = [];
    const messages = chronological(rows.reverse()).map((row, i) => {
      let sender = speakers.get(row.author);
      if (!sender) {
        sender = 'u' + (speakers.size + 1);
        speakers.set(row.author, sender);
        participants.push({ id: sender, source: 's1', label: 'P' + speakers.size, aliasOf: null });
      }
      const id = 'r' + (i + 1);
      const replyTo = row.parent ? (refs.get(row.parent) ?? 'missing') : null;
      refs.set(row.id, id);
      return {
        id,
        source: 's1',
        sender,
        replyTo,
        at: new Date(row.timestamp * 1000).toISOString(),
        text: row.text,
        status: 'include',
      };
    });
    return checkDraft({
      version: 1,
      sources: [{ id: 's1', platform: 'whatsapp', warnings }],
      participants,
      messages,
      aliasesReviewed: false,
      redact: [],
    });
  }

  purge(group: string): void {
    this.sql.purge.run(key(group));
  }

  close(): void {
    this.db.close();
  }
}

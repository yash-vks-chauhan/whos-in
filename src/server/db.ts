import { readFile } from 'node:fs/promises';
import pg from 'pg';

export interface SQL {
  rows<T>(query: string, args?: unknown[]): Promise<T[]>;
  one<T>(query: string, args?: unknown[]): Promise<T | undefined>;
}
export interface Store {
  transaction<T>(run: (sql: SQL) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
function adapter(rows: SQL['rows']): SQL {
  return {
    rows,
    async one<T>(query: string, args?: unknown[]) {
      return (await rows<T>(query, args))[0];
    },
  };
}
export async function database(
  options: { dir?: string; url?: string; migrate?: boolean } = {},
): Promise<Store> {
  const migration = async () =>
    (
      await Promise.all([
        readFile(new URL('../../supabase/migrations/001_workspace.sql', import.meta.url), 'utf8'),
        readFile(new URL('../../supabase/migrations/002_demo_limits.sql', import.meta.url), 'utf8'),
      ])
    ).join('\n');
  if (options.url) {
    const url = new URL(options.url);
    if (url.hostname.endsWith('.neon.tech')) url.searchParams.set('sslmode', 'verify-full');
    const pool = new pg.Pool({ connectionString: url.href, max: 4, connectionTimeoutMillis: 10000 });
    // pg removes the failed idle client. Never log its error object or URL.
    pool.on('error', () => console.error('Database idle connection closed unexpectedly.'));
    if (options.migrate) {
      try {
        await pool.query(await migration());
      } catch (error) {
        await pool.end();
        throw error;
      }
    }
    return {
      transaction: async (run) => {
        const client = await pool.connect();
        try {
          await client.query('begin');
          const result = await run(adapter(async (q, args) => (await client.query(q, args)).rows));
          await client.query('commit');
          return result;
        } catch (error) {
          await client.query('rollback');
          throw error;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const local = await PGlite.create(options.dir);
  await local.exec(await migration());
  return {
    transaction: (run) =>
      local.transaction((tx) =>
        run(adapter(async <T>(q: string, args?: unknown[]) => (await tx.query<T>(q, args)).rows)),
      ),
    close: () => local.close(),
  };
}

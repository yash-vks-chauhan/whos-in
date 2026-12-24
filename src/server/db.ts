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
  const migration = () =>
    readFile(new URL('../../supabase/migrations/001_workspace.sql', import.meta.url), 'utf8');
  if (options.url) {
    const pool = new pg.Pool({ connectionString: options.url, max: 4, connectionTimeoutMillis: 5000 });
    if (options.migrate) await pool.query(await migration());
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

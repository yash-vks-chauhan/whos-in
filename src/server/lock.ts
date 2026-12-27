import { mkdirSync, realpathSync } from 'node:fs';
import { Problem } from '../domain/plan.js';

// Two servers on one data folder destroy it. The operating system holds this lock and frees it
// when the process ends, also after a crash, so an old lock never has to be removed.
export function lockFolder(dir: string) {
  mkdirSync(dir, { recursive: true });
  // Node announces SQLite as experimental in the terminal. Only its file lock is used here.
  const { emitWarning } = process;
  process.emitWarning = () => {};
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  process.emitWarning = emitWarning;
  const lock = new DatabaseSync(realpathSync(dir) + '.lock');
  try {
    lock.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE');
  } catch (error) {
    lock.close();
    // SQLITE_BUSY
    if ((error as { errcode?: number }).errcode === 5) throw new Problem(409, 'data_folder_in_use');
    throw error;
  }
  return () => lock.close();
}

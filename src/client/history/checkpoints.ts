import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { proposalSchema } from '../../interpret.js';
import { digest } from '../../history/windows.js';
import { privateDir } from '../wa-sync/account.js';

const key = z.string().regex(/^[a-f0-9]{64}$/);
const index = z.string().regex(/^m\d{3}$/);
const quantity = z.int().nonnegative();
export const completed = z.strictObject({
  kind: z.literal('done'),
  activities: z.array(index),
  updates: z.array(proposalSchema.shape.updates.element.extend({ id: index, activityId: index.nullable() })),
  trace: z.string().regex(/^[a-f0-9]{32}$/),
  spans: quantity.min(6),
  input: quantity.positive(),
  output: quantity.positive(),
});
const value = z.discriminatedUnion('kind', [
  completed,
  z.strictObject({ kind: z.literal('split') }),
  z.strictObject({ kind: z.literal('widen') }),
]);
const entry = z.strictObject({ id: key, checksum: key, value });
export type Completed = z.infer<typeof completed>;
export type Checkpoint = z.infer<typeof value>;
export type Cache = { read(id: string): unknown; write(id: string, checkpoint: Checkpoint): void };

export function safeRead(file: string, limit = 16 * 1024 * 1024) {
  const descriptor = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(descriptor);
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      info.mode & 0o077 ||
      info.size > limit ||
      (process.getuid && info.uid !== process.getuid())
    )
      throw Error('Expected an owner-only regular file.');
    return JSON.parse(readFileSync(descriptor, 'utf8'));
  } finally {
    closeSync(descriptor);
  }
}

export function privateWrite(file: string, data: unknown) {
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true });
}

// The disk cache contains opaque keys, integer counters, validated model source
// indices and decisions. No invitation label, quote, personal name or free text.
// The checksum detects torn or corrupted files. Access control is filesystem based.
export function checkpoints(dir: string): Cache {
  privateDir(dir);
  const path = (id: string) => join(dir, key.parse(id) + '.json');
  return {
    read(id) {
      const file = path(id);
      if (!lstatSync(file, { throwIfNoEntry: false })) return;
      let parsed;
      try {
        parsed = entry.parse(safeRead(file, 2 * 1024 * 1024));
      } catch {
        throw Error('Invalid private checkpoint. Remove the damaged checkpoint to reanalyze.');
      }
      if (parsed.id !== id || parsed.checksum !== digest({ id, value: parsed.value }))
        throw Error('Checkpoint integrity check failed. Reanalyze in a new directory.');
      return parsed.value;
    },
    write(id, checkpoint) {
      const data = { id: key.parse(id), value: value.parse(checkpoint) };
      const file = path(id);
      const temporary = file + '.' + randomUUID() + '.tmp';
      try {
        privateWrite(temporary, { ...data, checksum: digest(data) });
        renameSync(temporary, file);
      } finally {
        rmSync(temporary, { force: true });
      }
    },
  };
}

export function memoryCheckpoints(): Cache {
  const cache = new Map<string, Checkpoint>();
  return {
    read: (id) => cache.get(id),
    write: (id, data) => {
      cache.set(id, value.parse(data));
    },
  };
}

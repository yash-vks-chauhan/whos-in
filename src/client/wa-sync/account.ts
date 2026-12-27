import { createHmac, randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';

export function privateDir(path: string) {
  if (!existsSync(path)) mkdirSync(path, { mode: 0o700 });
  const st = lstatSync(path);
  if (!st.isDirectory() || (process.getuid && st.uid !== process.getuid()))
    throw Error('Invalid private directory.');
  if (st.mode & 0o077) chmodSync(path, 0o700);
  return path;
}

function checkFile(path: string) {
  if (!existsSync(path)) return;
  const st = lstatSync(path);
  if (!st.isFile() || st.nlink !== 1 || st.mode & 0o077) throw Error('Expected an owner-only file.');
}

// A process lock releases on crash too. Never run two browsers or writers on one profile.
export function lockProfile(dir: string) {
  const file = join(dir, 'worker.sqlite');
  checkFile(file);
  if (!existsSync(file)) writeFileSync(file, '', { flag: 'wx', mode: 0o600 });
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE');
  } catch {
    db.close();
    throw Error('Connector already running.');
  }
  return () => db.close();
}

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const schema = z.strictObject({
  version: z.literal(1),
  secret: digest,
  owner: digest.nullable(),
  allowed: z.record(digest, z.int().positive()),
});
type State = z.infer<typeof schema>;
export class Consent {
  private ticket = Symbol();
  private state: State;
  private readonly file: string;
  constructor(readonly root: string) {
    privateDir(root);
    this.file = join(root, 'selection.json');
    checkFile(this.file);
    this.state = existsSync(this.file)
      ? schema.parse(JSON.parse(readFileSync(this.file, 'utf8')))
      : { version: 1, secret: randomBytes(32).toString('hex'), owner: null, allowed: {} };
    if (!existsSync(this.file)) this.save(this.state);
  }
  private save(next: State) {
    const tmp = this.file + '.' + randomBytes(8).toString('hex');
    writeFileSync(tmp, JSON.stringify(schema.parse(next)), { mode: 0o600, flag: 'wx', flush: true });
    renameSync(tmp, this.file);
    this.state = next;
  }
  key(...parts: string[]) {
    return createHmac('sha256', this.state.secret).update(JSON.stringify(parts)).digest('hex');
  }
  bind(account: string) {
    const owner = this.key('account', account);
    if (this.state.owner !== owner) this.save({ ...this.state, owner, allowed: {} });
    const ticket = (this.ticket = Symbol());
    return {
      owner,
      dir: privateDir(join(this.root, owner)),
      allowed: new Map(Object.entries(this.state.allowed)),
      current: () => this.ticket === ticket && this.state.owner === owner,
    };
  }
  replace(owner: string, groups: Map<string, number>) {
    if (this.state.owner !== owner) throw Error('Account changed.');
    this.save({ ...this.state, allowed: Object.fromEntries(groups) });
  }
  /** Returns whether a group was selected before. */
  reset() {
    const selected = Object.keys(this.state.allowed).length > 0;
    this.ticket = Symbol();
    this.save({ ...this.state, owner: null, allowed: {} });
    return selected;
  }
}

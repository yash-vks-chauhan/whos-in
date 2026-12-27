import { execFileSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { ImportError, readLocal } from '../src/client/imports/sources.js';
import { appendWhatsApp } from '../src/client/imports/whatsapp.js';

const usage = [
  'npm run whatsapp -- <group-code> --clipboard [--date-order dmy|mdy]',
  'npm run whatsapp -- <group-code> --stdin [--date-order dmy|mdy]',
  'Use a separate, non-identifying group code for each chat. The date order is detected. Day first is used when it stays unclear.',
  'Copy only consented messages including dates, times and senders. No background monitoring.',
  'The local review contains original text. No messages are sent or added to an agreed plan.',
].join('\n');

function clipboard() {
  if (process.platform !== 'darwin') throw new ImportError('On this system use --stdin.');
  try {
    const content = execFileSync('/usr/bin/pbpaste', ['-Prefer', 'txt'], {
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 20 * 1024 * 1024,
      timeout: 5000,
    });
    return new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    throw new ImportError('Could not read the selected text from the Mac clipboard.');
  }
}

function directory(group: string) {
  let path = '';
  for (const part of ['local', 'phase11', 'whatsapp', group]) {
    path = join(path, part);
    if (!existsSync(path)) mkdirSync(path, { mode: 0o700 });
    if (!lstatSync(path).isDirectory())
      throw new ImportError('Use a private local directory without symbolic links.');
  }
  return path;
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      clipboard: { type: 'boolean' },
      stdin: { type: 'boolean' },
      'date-order': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || !process.argv.slice(2).length) return console.log(usage);
  const [group] = positionals;
  const order = values['date-order'];
  if (
    positionals.length !== 1 ||
    !group ||
    !/^[a-z][a-z0-9_-]{0,39}$/.test(group) ||
    Boolean(values.clipboard) === Boolean(values.stdin) ||
    (order !== undefined && order !== 'dmy' && order !== 'mdy')
  )
    throw new ImportError(usage);

  const text = values.clipboard ? clipboard() : readLocal('-');
  const dir = directory(group);
  const path = join(dir, 'review.json');
  const temp = join(dir, '.pending');
  let fd: number;
  try {
    fd = openSync(temp, 'wx', 0o600);
  } catch {
    throw new ImportError(
      'Could not start the local write. Check for another import or an interrupted .pending file.',
    );
  }
  let saved = false;
  try {
    if (existsSync(path) && !lstatSync(path).isFile())
      throw new ImportError('Expected a regular review file.');
    const before = existsSync(path) ? readLocal(path, 64 * 1024 * 1024) : undefined;
    const result = appendWhatsApp(before === undefined ? undefined : JSON.parse(before), text, order);
    const { draft, added, overlap, dateOrder, notes } = result;
    if (added) {
      const json = JSON.stringify(draft, null, 2) + '\n';
      if (Buffer.byteLength(json) > 64 * 1024 * 1024)
        throw new ImportError('Review is too large. Choose a new group code for another period.');
      writeFileSync(fd, json);
      fsyncSync(fd);
      if (
        before === undefined
          ? existsSync(path)
          : !existsSync(path) || readLocal(path, 64 * 1024 * 1024) !== before
      )
        throw new ImportError('Review changed during import. Check the existing review before trying again.');
      renameSync(temp, path);
      saved = true;
    }
    const count = (status: string) => draft.messages.filter((m) => m.status === status).length;
    console.log(
      JSON.stringify({
        path,
        added,
        overlap,
        dateOrder,
        ...(notes.length ? { notes } : {}),
        records: draft.messages.length,
        needsReview: count('review'),
        excluded: count('exclude'),
      }),
    );
  } finally {
    closeSync(fd);
    if (!saved) unlinkSync(temp);
  }
}
try {
  main();
} catch (error) {
  console.error(
    error instanceof ImportError
      ? error.message
      : 'Could not import this selection. Check the command and the private review file.',
  );
  process.exitCode = 1;
}

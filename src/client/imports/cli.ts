import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { exportChat, prepare, preview } from './index.js';
import { formats, ImportError, readImport, readLocal, type ImportOptions } from './sources.js';

const help = [
  'npm run import -- prepare <files...> --out local/review.json',
  '  --format ' + formats.join('|') + '  --thread N  --date-order dmy|mdy  --zone Asia/Kolkata',
  '  Use - for standard input. The private review contains original messages.',
  'npm run import -- preview local/review.json [filters]',
  'npm run import -- export local/review.json [filters] --approve --out local/chat.json',
  '  --from YYYY-MM-DD  --to YYYY-MM-DD  --rows r1,r3,r8  --local-only',
  'Dates are inclusive UTC days. Selection includes available parent messages.',
  'No network requests. Review redactions before authorizing any subsequent sharing.',
].join('\n');

function save(path: string | undefined, value: unknown) {
  if (!path) throw new ImportError('Choose a new file with --out in a private local directory.');
  try {
    writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  } catch {
    throw new ImportError('Could not create output. Check the directory and use a new file name.');
  }
}

function main() {
  const [verb, ...args] = process.argv.slice(2);
  const { values: v, positionals: files } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      out: { type: 'string' },
      format: { type: 'string' },
      thread: { type: 'string' },
      'date-order': { type: 'string' },
      zone: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      rows: { type: 'string' },
      'local-only': { type: 'boolean' },
      approve: { type: 'boolean' },
    },
  });
  if (!verb || verb === '--help' || verb === '-h' || v.help) {
    console.log(help);
    return;
  }
  if (verb === 'prepare') {
    const format = formats.find((f) => f === (v.format ?? 'auto'));
    const dateOrder = v['date-order'];
    const thread = v.thread === undefined ? undefined : Number(v.thread);
    if (
      !format ||
      (dateOrder !== undefined && dateOrder !== 'dmy' && dateOrder !== 'mdy') ||
      (thread !== undefined && (!Number.isSafeInteger(thread) || thread < 1)) ||
      !files.length ||
      files.length > 30 ||
      files.filter((f) => f === '-').length > 1 ||
      v.from !== undefined ||
      v.to !== undefined ||
      v.rows !== undefined ||
      v['local-only'] ||
      v.approve
    )
      throw new ImportError('Check prepare inputs. Apply selection filters at preview and export.');
    const options: ImportOptions = { format, dateOrder, thread, zone: v.zone };
    const draft = prepare(files.map((file) => readImport(file, options)));
    save(v.out, draft);
    const n = (state: string) => draft.messages.filter((m) => m.status === state).length;
    console.log(
      'Private review saved. ' +
        draft.messages.length +
        ' records, ' +
        n('review') +
        ' need review, ' +
        n('exclude') +
        ' excluded.',
    );
    for (const [i, source] of draft.sources.entries())
      for (const note of source.notes ?? []) console.log((files.length > 1 ? `File ${i + 1}: ` : '') + note);
    return;
  }
  if (
    (verb !== 'preview' && verb !== 'export') ||
    files.length !== 1 ||
    v.format ||
    v.thread ||
    v['date-order'] ||
    v.zone ||
    (verb === 'preview' && (v.out || v.approve))
  )
    throw new ImportError('Check the command with npm run import -- --help.');
  let draft: unknown;
  try {
    draft = JSON.parse(readLocal(files[0]!, 64 * 1024 * 1024));
  } catch {
    throw new ImportError('Cannot read the local review. Use valid UTF-8 review JSON.');
  }
  const selection = { from: v.from, to: v.to, rows: v.rows?.split(','), localOnly: v['local-only'] };
  if (verb === 'preview') {
    const result = preview(draft, selection);
    console.log(JSON.stringify(result, null, 2));
    if (result.blocked.length) process.exitCode = 2;
  } else {
    const chat = exportChat(draft, { ...selection, approve: v.approve });
    save(v.out, chat);
    console.log('Reviewed chat saved. ' + chat.messages.length + ' messages.');
  }
}
try {
  main();
} catch (e) {
  console.error(
    e instanceof ImportError ? e.message : 'Import failed. Check the local data and command with --help.',
  );
  process.exitCode = 1;
}

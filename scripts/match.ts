import { readLocal, ImportError } from '../src/client/imports/sources.js';
import { buildRequest } from '../src/client/imports/request.js';
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const load = (file: string) => JSON.parse(readLocal(file, 64 * 1024 * 1024));
function save(file: string, value: unknown) {
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
}
try {
  const { values: v, positionals: files } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      batch: { type: 'string' },
      rows: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      choices: { type: 'string' },
      mapping: { type: 'string' },
      approve: { type: 'boolean' },
    },
  });
  if (!v.out || !v.batch || files.length !== 2)
    throw new ImportError(
      'Usage: npm run match -- review.json plan.json --batch ID --out private-prefix [--choices choices.json --approve]',
    );
  const choices = v.choices ? load(v.choices) : {};
  const result = buildRequest(load(files[0]!), load(files[1]!), {
    batch: v.batch,
    rows: v.rows?.split(','),
    from: v.from,
    to: v.to,
    approved: choices.approved,
    activities: choices.activities,
    saved: v.mapping ? load(v.mapping).mapping : undefined,
    approve: !!v.approve,
  });
  save(v.out + '.local.json', result.local);
  if (result.request) save(v.out + '.request.json', result.request);
  console.log(
    result.local.review.length +
      ' local sender reviews. ' +
      (result.request ? 'Analysis request prepared.' : 'No analysis request exported.') +
      ' No network activity.',
  );
} catch (e) {
  console.error(
    e instanceof ImportError
      ? e.message
      : 'Review input files, assignments and output paths. Use a new output prefix.',
  );
  process.exitCode = 1;
}

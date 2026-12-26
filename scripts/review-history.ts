import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { historyContext, historyGrade, historySample } from '../bench/history-review.js';
import { privateDir } from '../src/client/wa-sync/account.js';
import { privateWrite, safeRead } from '../src/client/history/checkpoints.js';

process.umask(0o077);
const usage = [
  'npm run review:history -- sample DRAFT --group GROUP --approve REVIEW_HASH --out local/labels.json',
  'npm run review:history -- inspect DRAFT --labels local/labels.json --row r1 --show-local-context',
  'npm run review:history -- grade DRAFT --labels local/labels.json --report local/report.json',
  'Work offline. Inspect can print private text. Only run it in a private terminal.',
].join('\n');

function main() {
  const { values: v, positionals: args } = parseArgs({
    allowPositionals: true,
    options: {
      group: { type: 'string' },
      approve: { type: 'string' },
      out: { type: 'string' },
      labels: { type: 'string' },
      row: { type: 'string' },
      report: { type: 'string' },
      'show-local-context': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (v.help) return console.log(usage);
  const [mode, file] = args;
  if (args.length !== 2 || !file) throw Error();
  const draft = safeRead(file, 64 * 1024 * 1024);
  if (
    mode === 'sample' &&
    v.out &&
    v.group &&
    v.approve &&
    !v.labels &&
    !v.report &&
    !v.row &&
    !v['show-local-context']
  ) {
    const out = resolve(v.out);
    if (dirname(out) !== resolve(privateDir('local')) || !out.endsWith('.json')) throw Error();
    const sheet = historySample(draft, v.group, v.approve);
    privateWrite(out, sheet);
    return console.log(JSON.stringify({ sampled: sheet.targets.length, labels: 0 }));
  }
  if (!v.labels || v.group || v.approve || v.out) throw Error();
  const labels = safeRead(v.labels);
  if (mode === 'inspect' && v.row && v['show-local-context'] && !v.report) {
    const view = historyContext(draft, labels, v.row);
    return console.log(JSON.stringify(view, null, 2));
  }
  if (mode === 'grade' && v.report && !v.row && !v['show-local-context']) {
    const score = historyGrade(draft, labels, safeRead(v.report, 64 * 1024 * 1024));
    console.log(JSON.stringify(score, null, 2));
    if (!score.some((s) => s.scored) || score.some((s) => s.mismatch.length)) process.exitCode = 2;
    return;
  }
  throw Error();
}
try {
  main();
} catch {
  console.error(
    'Check file permissions, review hash, complete labels and report. No labels were inferred or replaced.\n' +
      usage,
  );
  process.exitCode = 1;
}

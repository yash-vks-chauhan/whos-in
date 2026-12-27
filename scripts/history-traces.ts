import { parseArgs } from 'node:util';
import { readHistoryTraces, summarizeHistoryTraces } from '../bench/history-traces.js';
import { safeRead } from '../src/client/history/checkpoints.js';
import { groupKey } from '../src/client/history/input.js';
import { verifyHistory } from '../src/client/history/plan.js';

const help = 'npm run -s history:traces -- DIAGNOSTICS [--draft DRAFT --report REPORT --group GROUP]';

function main() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      draft: { type: 'string' },
      report: { type: 'string' },
      group: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (v.help) return console.log(help);
  if (positionals.length !== 1) throw Error();
  const supplied = [v.draft, v.report, v.group].some((x) => x !== undefined);
  if (supplied && !(v.draft && v.report && v.group)) throw Error();
  const report = supplied
    ? verifyHistory(safeRead(v.draft!, 64 * 1024 * 1024), safeRead(v.report!), groupKey.parse(v.group)).body
    : undefined;
  // Messages that the model could not read have no finished run.
  const unread = report?.questions.filter((q) => q.reason === 'unread').length ?? 0;
  const receipts = report && { ...report, selected: report.selected - unread };
  const result = summarizeHistoryTraces(readHistoryTraces(positionals[0]!), receipts);
  console.log(JSON.stringify(result, null, 2));
}

try {
  main();
} catch {
  console.error('Cannot verify local diagnostics. Check the inputs, file permissions and receipt set.');
  console.error(help);
  process.exitCode = 1;
}

import { existsSync, lstatSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { lockProfile, privateDir } from '../src/client/wa-sync/account.js';
import { checkpoints, privateWrite, safeRead } from '../src/client/history/checkpoints.js';
import { checkDraft } from '../src/client/imports/index.js';
import { diagnosticWriter } from '../src/client/history/diagnostics.js';
import { groupKey, HistoryError, previewHistory, stageHistory } from '../src/client/history/input.js';
import { analyzeHistory } from '../src/client/history/run.js';
import { ollamaProvider } from '../src/providers.js';
import { historyPlan, historyProposal } from '../src/client/history/plan.js';

process.umask(0o077);
const usage = [
  'npm run history -- preview DRAFT --group G --out local/trip-preview.json',
  'npm run history -- analyze DRAFT --group G --approve REVIEW_HASH --out local/report.json [--cpu] [--diagnostics]',
  'npm run history -- plan DRAFT --report REPORT --choice MAPPING --out local/trip-plan.json',
  'npm run history -- propose DRAFT --report REPORT --choice DECISION --plan SNAPSHOT --out local/change.json',
  'Inputs must be owner-only regular JSON files. Output is a new file under local/. No networked writes.',
].join('\n');

async function main() {
  const { values: v, positionals: args } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      cpu: { type: 'boolean' },
      diagnostics: { type: 'boolean' },
      group: { type: 'string' },
      approve: { type: 'string' },
      out: { type: 'string' },
      report: { type: 'string' },
      choice: { type: 'string' },
      plan: { type: 'string' },
    },
  });
  if (v.help) return console.log(usage);
  const [mode, file] = args;
  if ((v.cpu || v.diagnostics) && mode !== 'analyze') throw Error();
  if (args.length !== 2 || !mode || !file || !v.out) throw Error();
  const out = resolve(v.out);
  const root = resolve(privateDir('local'));
  if (dirname(out) !== root || !/\.json$/i.test(out))
    throw new HistoryError('Write the result to a .json file in the folder local, for example local/trip-report.json.');
  if (existsSync(out)) throw new HistoryError(v.out + ' already exists. Choose a new name.');
  const read = () => safeRead(file, 64 * 1024 * 1024);
  if (!existsSync(file)) throw new HistoryError('There is no file ' + file + '.');
  const d = read();
  try {
    checkDraft(d);
  } catch {
    throw new HistoryError(file + ' is not an import draft. Use the private file that npm run import -- prepare wrote.');
  }
  if (mode === 'preview' || mode === 'analyze') {
    if (v.report || v.plan || v.choice) throw Error();
    const group = groupKey.parse(v.group);
    const review = previewHistory(d, group);
    if (mode === 'preview') {
      if (v.approve) throw Error();
      privateWrite(out, review);
      console.log(
        JSON.stringify({
          review: review.review,
          selected: review.selected,
          skipped: review.skipped,
          blocked: review.blocked.length,
          truncated: review.truncated,
          batches: review.batches,
        }),
      );
      return;
    }
    if (
      !v.approve ||
      v.approve !== review.review ||
      review.blocked.length ||
      review.truncated ||
      !review.selected
    )
      throw Error();
    const signature = () => {
      const s = lstatSync(file, { bigint: true });
      return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':');
    };
    const initial = signature();
    const current = () => {
      try {
        return signature() === initial;
      } catch {
        return false;
      }
    };
    if (stageHistory(read(), group).review !== v.approve) throw Error();
    const cacheDir = privateDir(join(privateDir(join(root, 'history')), group));
    const unlock = lockProfile(cacheDir);
    try {
      const result = await analyzeHistory(d, {
        group,
        approval: v.approve,
        provider: v.cpu ? ollamaProvider('qwen3.5:4b', true, 'cpu') : undefined,
        cache: checkpoints(cacheDir),
        diagnostic: v.diagnostics ? diagnosticWriter(cacheDir) : undefined,
        current,
        progress: (p) =>
          console.error(
            'Processed ' +
              p.processed +
              '/' +
              p.selected +
              ', reused ' +
              p.reused +
              ', retries needed ' +
              p.failures +
              (p.unread ? ', could not read ' + p.unread : ''),
          ),
      });
      if (!current() || stageHistory(read(), group).review !== result.review) throw Error();
      privateWrite(out, result);
      const unread = result.questions.filter((q) => q.reason === 'unread').map((q) => q.row);
      console.log(
        JSON.stringify({
          report: result.fingerprint,
          activities: result.activities.length,
          questions: result.questions.length,
          unread,
          progress: result.progress,
        }),
      );
      if (unread.length)
        console.error(
          'The local model could not read ' +
            unread.join(', ') +
            '. The report marks these messages as unread. Read them yourself before you propose a change. ' +
            'To let the model try them again, run the same command with a new output name. The other results are reused.',
        );
    } finally {
      unlock();
    }
    return;
  }
  if (!v.report || !v.choice || v.approve || v.group) throw Error();
  const report = safeRead(v.report),
    choice = safeRead(v.choice);
  if (mode === 'plan' && !v.plan) privateWrite(out, historyPlan(d, report, choice));
  else if (mode === 'propose' && v.plan)
    privateWrite(out, historyProposal(d, report, safeRead(v.plan), choice));
  else throw Error();
  console.log('Private request prepared. No plan was modified.');
}
main().catch((error) => {
  if (error instanceof HistoryError) console.error(error.message);
  else {
    console.error(
      'History command stopped. Check review, permissions, approval, Ollama and unused output name. Completed batches remain local.',
    );
    console.error(usage);
  }
  process.exitCode = 1;
});

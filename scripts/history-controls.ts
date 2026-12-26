import { parseArgs } from 'node:util';
import { lstatSync } from 'node:fs';
import { checkControls } from '../bench/history-controls.js';
import { safeRead } from '../src/client/history/checkpoints.js';
import { ollamaProvider } from '../src/providers.js';

const help = [
  'node --import tsx scripts/history-controls.ts --synthetic [--cpu]',
  'node --import tsx scripts/history-controls.ts DRAFT --group GROUP --approve REVIEW_HASH [--cpu]',
  'This local-only comparison scores fictional RSVPs. No real message is labelled, written or printed.',
].join('\n');

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      synthetic: { type: 'boolean' },
      cpu: { type: 'boolean' },
      group: { type: 'string' },
      approve: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return console.log(help);
  const [file] = positionals;
  const { group, approve } = values;
  const model = ollamaProvider('qwen3.5:4b', true, values.cpu ? 'cpu' : 'auto');
  let source;
  if (values.synthetic) {
    if (positionals.length || group !== undefined || approve !== undefined) throw Error();
  } else {
    if (positionals.length !== 1 || !file || !group || !approve) throw Error();
    const stamp = () => {
      const s = lstatSync(file, { bigint: true });
      return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':');
    };
    const initial = stamp();
    const draft = safeRead(file, 64 * 1024 * 1024);
    source = { draft, group, approval: approve, current: () => stamp() === initial };
  }
  const result = await checkControls(model, source);
  console.log(JSON.stringify(result, null, 2));
  if (result.exact !== result.checks.length) process.exitCode = 2;
}

main().catch(() => {
  console.error(
    'Check local model access, owner-only file permissions and review approval. Comparison incomplete.\n' +
      help,
  );
  process.exitCode = 1;
});

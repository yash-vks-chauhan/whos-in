import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { gradePrivate, privateCase } from '../bench/private.js';
import { ollamaProvider } from '../src/providers.js';

const dir = 'local/phase11/';
const read = (name: string): unknown => JSON.parse(readFileSync(dir + name, 'utf8'));

async function main() {
  if (process.argv.length !== 2) throw Error();
  const c = privateCase(read('approved.json'), read('expected.json'));
  const result = await gradePrivate(c, ollamaProvider('qwen3.5:4b'));
  const path = dir + 'result-' + randomUUID() + '.json';
  writeFileSync(path, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  const score = result.score;
  console.log(
    JSON.stringify({
      status: result.status,
      messages: c.messages.length,
      localReport: path,
      exact: score?.exact,
      lostSeats: score?.lostSeats,
      extraSeats: score?.extraSeats,
      missedReviews: score?.missedReview.length,
      extraReviews: score?.extraReview.length,
      traceMode: result.trace.mode,
      spans: result.trace.spans.length,
      traceVerified: result.traced,
    }),
  );
  if (result.status !== 'pass') process.exitCode = result.status === 'review' ? 2 : 1;
}

main().catch(() => {
  // Never print a validation error, model response or raw file path from a private run.
  console.error(
    'Check local/phase11/approved.json, expected.json and local write permissions. See docs/imports.md.',
  );
  process.exitCode = 1;
});

// Recompute the public, text-free CSV from the archived fictional reports.
// Never accept an import directory, report-supplied name or arbitrary file path.
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { assess, fieldSuite, suite } from './cases.js';
import { checkTrace } from '../src/score.js';

const field = fieldSuite();
const sets = {
  development: field.filter((c) => c.split === 'development'),
  holdout: field.filter((c) => c.split === 'holdout'),
  main: suite(),
  unseen: suite(true),
  long: suite(false, true),
};
const versions = {
  '0edf010': ['910548e48fd9', '4d179717d359'],
  '60a2bf4': ['8651e42fcf87', '4d179717d359'],
  '3dde26c': ['c64aeec0b04e', '750687f902d5'],
} as const;
const batches = [
  ['field-base', 'development', '0edf010'],
  ['field-revised', 'development', '60a2bf4'],
  ['field-holdout', 'holdout', '60a2bf4'],
  ['regression-revised', 'main', '60a2bf4'],
  ['unseen-revised', 'unseen', '60a2bf4'],
  ['long-revised', 'long', '60a2bf4'],
  ['rc-development', 'development', '3dde26c'],
  ['rc-holdout', 'holdout', '3dde26c'],
  ['rc-main', 'main', '3dde26c'],
  ['rc-unseen', 'unseen', '3dde26c'],
  ['rc-long', 'long', '3dde26c'],
] as const;

const csv = [
  'revision,run,suite,case,messages,trace_id,spans,model_calls,tool_calls,root_ms,input_tokens,output_tokens,exact,extra_seats,lost_seats,extra_questions,missed_questions',
];
const traces = new Set<string>();
for (const [label, set, rev] of batches) {
  const dir = '.runs/bench/' + label + '/';
  const files = readdirSync(dir)
    .filter((n) => n.endsWith('.json'))
    .sort();
  assert.deepEqual(files, sets[set].map((c) => c.name + '.json').sort());
  const versionsSeen = new Set<string>();
  for (const c of sets[set]) {
    assert(/^[a-z][a-z0-9-]+$/.test(c.name));
    const r = JSON.parse(readFileSync(dir + c.name + '.json', 'utf8'));
    assert.equal(r.name, c.name);
    assert.equal(r.stage, label);
    assert.equal(r.model, 'claude-haiku-5-5');
    assert.equal(r.fingerprint, createHash('sha256').update(JSON.stringify(c)).digest('hex'));
    assert.equal(r.trace.mode, 'sentry');
    assert(r.traced && checkTrace(r.trace, r.usage) && r.usage.cached === 0);
    const trace = r.trace.traceId;
    assert(/^[0-9a-f]{32}$/.test(trace) && !traces.has(trace));
    traces.add(trace);
    for (const [i, k] of ['implementation', 'evaluator'].entries()) {
      assert(/^[0-9a-f]{64}$/.test(r[k]) && r[k].startsWith(versions[rev][i]));
    }
    versionsSeen.add(r.implementation + r.evaluator);
    const result = assess(c, r.observed);
    assert.deepEqual(r.score, result);
    const root = r.trace.spans[0];
    assert.equal(root.checks.case, c.name);
    assert.equal(root.checks.stage, label);
    assert.equal(root.checks.result, result.exact ? 'pass' : 'mismatch');
    const calls = r.trace.spans.filter((s: { op: string }) => s.op === 'gen_ai.chat');
    assert(calls.every((s: { usage: { input: number } }) => s.usage.input <= 100000));
    const metrics = [
      r.trace.spans.length,
      calls.length,
      3,
      root.durationMs,
      r.usage.input,
      r.usage.output,
      Number(result.exact),
      result.extraSeats,
      result.lostSeats,
      result.extraReview.length,
      result.missedReview.length,
    ];
    assert(metrics.every((n) => Number.isSafeInteger(n) && n >= 0));
    csv.push([rev, label, set, c.name, c.messages.length, trace, ...metrics].join(','));
  }
  assert.equal(versionsSeen.size, 1);
}
assert.equal(traces.size, 494);
const text = csv.join('\n') + '\n';
if (process.argv[2] === '--check') assert.equal(readFileSync('docs/evidence/accuracy.csv', 'utf8'), text);
else writeFileSync('local/accuracy.candidate.csv', text, { flag: 'wx', mode: 0o600 });
console.log('Verified ' + traces.size + ' unique traces for ' + batches.length + ' archived runs.');

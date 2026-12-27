// Recompute the public, text-free CSV from the archived fictional reports.
// Never accept an import directory, report-supplied name or arbitrary file path.
import '../scripts/plain-errors.js';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { assess, fieldSuite, stressSuite, suite } from './cases.js';
import { proposalSchema } from '../src/interpret.js';
import { checkTrace } from '../src/score.js';

const { values } = parseArgs({ options: { check: { type: 'boolean' }, followup: { type: 'boolean' } } });
const target = values.followup ? 'resilience' : 'accuracy';
const field = fieldSuite();
const sets = {
  development: field.filter((c) => c.split === 'development'),
  holdout: field.filter((c) => c.split === 'holdout'),
  main: suite(),
  unseen: suite(true),
  long: suite(false, true),
  stress: stressSuite(),
};
const versions = {
  '0edf010': ['910548e48fd9', '4d179717d359'],
  '60a2bf4': ['8651e42fcf87', '4d179717d359'],
  '3dde26c': ['c64aeec0b04e', '750687f902d5'],
  '7045598': ['1e7655fc9bfb', '2513a45a5632'],
  '0c3dbcf': ['45d13cfeac81', '2513a45a5632'],
  '64e5251': ['d9043143d164', '2513a45a5632'],
  '8f71c48': ['76094a3cad9f', 'ef4e61d6c38a'],
} as const;
const original = [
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
const followup = [
  ['stress-original', 'stress', '7045598'],
  ['stress-corrected', 'stress', '0c3dbcf'],
  ['stress-verification', 'stress', '0c3dbcf'],
  ['postfix-development', 'development', '0c3dbcf'],
  ['postfix-holdout', 'holdout', '0c3dbcf'],
  ['postfix-main', 'main', '0c3dbcf'],
  ['postfix-unseen', 'unseen', '0c3dbcf'],
  ['postfix-long', 'long', '0c3dbcf'],
  ['verified-long', 'long', '64e5251'],
  ['verified-stress', 'stress', '64e5251'],
  ['verified-development', 'development', '64e5251'],
  ['verified-holdout', 'holdout', '64e5251'],
  ['verified-main', 'main', '64e5251'],
  ['verified-unseen', 'unseen', '64e5251'],
  ['release2-long', 'long', '8f71c48'],
  ['release2-stress', 'stress', '8f71c48'],
  ['release2-development', 'development', '8f71c48'],
  ['release2-holdout', 'holdout', '8f71c48'],
  ['release2-main', 'main', '8f71c48'],
  ['release2-unseen', 'unseen', '8f71c48'],
] as const;
const batches = values.followup ? followup : original;

// Keep four exact failed proposals reproducible on a clean clone. Pin the
// original report bytes so no replacement or private run can enter the bundle.
const pinned = new Map([
  ['b29c6bc0a6ed4861be15101d5a84d0b2', '4690d4987ffb6edd2f7a0634d7a413715061494b6308e7c7aa5a6223e052ea19'],
  ['460c843f0a2d4562a1f946ed79daaf92', '46a9a34139d035eb2440ee57ba4289601086b5b16967ff5decb11b935bada767'],
  ['eade3eb6de9c417a89be3ce16740b61c', 'bc501ccec9c197b18718f2c154522c7fa10910d736f8f25ee08890644b311754'],
  ['fb6d18a450d746009956537399e19593', 'fafd495ff48e1a766025dfe75c4adf2b7240a50d29b881c71fbbd07c9ea16497'],
]);
const failures = [];
const extra = [
  'audit_reductions',
  'paired_changes',
  'restored_withdrawals',
  'shared_list_reviews',
  'venue_introductions',
];
const csv = [
  'revision,run,suite,case,messages,trace_id,spans,model_calls,tool_calls,root_ms,input_tokens,output_tokens,exact,extra_seats,lost_seats,extra_questions,missed_questions' +
    (values.followup ? ',' + extra.join(',') : ''),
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
    const raw = readFileSync(dir + c.name + '.json', 'utf8');
    const r = JSON.parse(raw);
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
    if (values.followup && pinned.has(trace)) {
      assert.equal(createHash('sha256').update(raw).digest('hex'), pinned.get(trace));
      assert.equal(result.exact, false);
      failures.push({
        name: c.name,
        fingerprint: r.fingerprint,
        trace,
        observed: r.observed,
        proposal: proposalSchema.parse(r.proposed),
      });
    }
    const root = r.trace.spans[0];
    assert.equal(root.checks.case, c.name);
    assert.equal(root.checks.stage, label);
    assert.equal(root.checks.result, result.exact ? 'pass' : 'mismatch');
    const calls = r.trace.spans.filter((s: { op: string }) => s.op === 'gen_ai.chat');
    assert(calls.every((s: { usage: { input: number } }) => s.usage.input <= 100000));
    const tools = r.trace.spans.filter((s: { op: string }) => s.op === 'gen_ai.execute_tool');
    assert.equal(tools.length, 3);
    const metrics = [
      r.trace.spans.length,
      calls.length,
      tools.length,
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
    const diagnostics = [];
    if (values.followup) {
      const conflict = tools.find((s: { name: string }) => s.name === 'execute_tool detect_conflicts');
      assert(conflict);
      for (const key of extra) {
        const value = (key === 'audit_reductions' ? root : conflict).checks?.[key];
        // A blank means this run did not record the metric. Only a measured
        // zero should appear as a zero in the ledger.
        if (value === undefined) {
          assert(
            rev === '7045598' ||
              (key === 'audit_reductions' && root.checks.batches === undefined) ||
              (key === 'venue_introductions' && ['0c3dbcf', '64e5251'].includes(rev)),
          );
          diagnostics.push('');
        } else {
          assert(Number.isSafeInteger(value) && value >= 0);
          diagnostics.push(value);
        }
      }
    }
    csv.push([rev, label, set, c.name, c.messages.length, trace, ...metrics, ...diagnostics].join(','));
  }
  assert.equal(versionsSeen.size, 1);
}
assert.equal(traces.size, values.followup ? 771 : 494);
const text = csv.join('\n') + '\n';
if (values.followup) {
  assert.equal(failures.length, pinned.size);
  const examples = JSON.stringify(failures, null, 2) + '\n';
  if (values.check) assert.equal(readFileSync('docs/evidence/regressions.json', 'utf8'), examples);
  else writeFileSync('local/regressions.candidate.json', examples, { flag: 'wx', mode: 0o600 });
}
if (values.check) assert.equal(readFileSync('docs/evidence/' + target + '.csv', 'utf8'), text);
else writeFileSync('local/' + target + '.candidate.csv', text, { flag: 'wx', mode: 0o600 });
console.log('Verified ' + traces.size + ' unique traces for ' + batches.length + ' archived runs.');

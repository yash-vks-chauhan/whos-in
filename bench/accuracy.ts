// Offline audit of a single immutable run. Only the built-in fictional suites
// are accepted. A partial directory is never presented as a complete result.
import '../scripts/plain-errors.js';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { checkTrace } from '../src/score.js';
import type { TraceSummary } from '../src/telemetry.js';
import { assess, fieldSuite, stressSuite, suite, type Scenario } from './cases.js';
import { aggregate, percentile, type Prediction } from './metrics.js';

const { values: v, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    split: { type: 'string' },
    classic: { type: 'boolean' },
    unseen: { type: 'boolean' },
    long: { type: 'boolean' },
    stress: { type: 'boolean' },
    brief: { type: 'boolean' },
    failures: { type: 'boolean' },
  },
});
const stage = positionals[0];
if (
  !stage ||
  positionals.length !== 1 ||
  !/^[a-z][a-z0-9-]{0,31}$/.test(stage) ||
  [v.classic, v.long, v.unseen, v.stress].filter(Boolean).length > 1
)
  throw Error(
    'Usage: npm run accuracy -- RUN [--split development|holdout] [--classic|--unseen|--long|--stress] [--brief] [--failures]',
  );
const dir = '.runs/bench/' + stage;
const all = v.stress ? stressSuite() : v.classic || v.unseen || v.long ? suite(v.unseen, v.long) : fieldSuite();
const cases = all.filter((c) => !v.split || c.split === v.split);
const files = new Set(readdirSync(dir).filter((name) => name.endsWith('.json')));
if (!cases.length || files.size !== cases.length || cases.some((c) => !files.has(c.name + '.json')))
  throw Error(
    'Expected exactly ' +
      cases.length +
      ' matching reports. Found ' +
      files.size +
      '. Check --split and suite.',
  );
const traces = new Set<string>(),
  versions = new Set<string>();
const rows: Prediction[] = [];
const durations: number[] = [];
const groups: Record<string, Prediction[]> = Object.create(null);
let input = 0,
  output = 0,
  cached = 0,
  spans = 0,
  verified = 0,
  delivered = 0;
let maxInput = 0;
let model = '',
  mode = '';
for (const c of cases) {
  const r: {
    name: string;
    stage: string;
    model: string;
    fingerprint: string;
    implementation: string;
    evaluator: string;
    observed?: Scenario['expected'];
    score?: ReturnType<typeof assess>;
    error?: string;
    trace: TraceSummary;
    usage: { input: number; output: number; cached: number };
    traced: boolean;
  } = JSON.parse(readFileSync(dir + '/' + c.name + '.json', 'utf8'));
  if (
    r.name !== c.name ||
    r.stage !== stage ||
    r.fingerprint !== createHash('sha256').update(JSON.stringify(c)).digest('hex') ||
    !/^[a-f0-9]{32}$/.test(r.trace.traceId) ||
    traces.has(r.trace.traceId) ||
    ![r.implementation, r.evaluator].every((s) => /^[a-f0-9]{64}$/.test(s)) ||
    Boolean(r.observed) === Boolean(r.error) ||
    !isDeepStrictEqual(r.score, r.observed ? assess(c, r.observed) : undefined)
  )
    throw Error('Inconsistent report for ' + c.name);
  model = r.model;
  mode = r.trace.mode;
  versions.add([model, mode, r.implementation, r.evaluator].join(' '));
  traces.add(r.trace.traceId);
  if (r.trace.flushed) delivered++;
  if (checkTrace(r.trace, r.usage) && r.traced) verified++;
  const root = r.trace.spans.find((s) => s.op === 'gen_ai.invoke_agent');
  if (!root || root.checks?.case !== c.name || root.checks?.stage !== stage || root.checks?.split !== c.split)
    throw Error('Trace does not match case ' + c.name);
  durations.push(root.durationMs);
  spans += r.trace.spans.length;
  input += r.usage.input;
  output += r.usage.output;
  cached += r.usage.cached;
  for (const s of r.trace.spans) maxInput = Math.max(maxInput, s.usage?.input ?? 0);
  const item = { scenario: c, observed: r.observed };
  rows.push(item);
  (groups[c.focus] ??= []).push(item);
  if (v.failures && !r.score?.exact)
    console.error(c.name, r.error ? 'execution error' : JSON.stringify(r.score));
}
if (versions.size !== 1) throw Error('Mixed provider, implementation or evaluator versions.');
const result = aggregate(rows);
const byFocus = Object.fromEntries(
  Object.entries(groups).map(([k, g]) => {
    const { total, exact, extraSeats, lostSeats } = aggregate(g);
    return [k, { total, exact, extraSeats, lostSeats }];
  }),
);
const estimatedUSD =
  model === 'claude-haiku-5-5' && maxInput <= 100000 && !cached
    ? Number(((input * 0.1 + output * 0.5) / 1e6).toFixed(6))
    : undefined;
console.log(
  JSON.stringify(
    {
      stage,
      mode,
      model,
      split: v.split ?? 'all',
      version: [...versions][0],
      traces: traces.size,
      delivered,
      verified,
      spans,
      input,
      output,
      cached,
      estimatedUSD,
      medianMs: percentile(durations, 0.5),
      p95Ms: percentile(durations, 0.95),
      ...result,
      byFocus: v.brief ? undefined : byFocus,
    },
    null,
    v.brief ? undefined : 2,
  ),
);
if (verified !== cases.length || result.errors) process.exitCode = 1;

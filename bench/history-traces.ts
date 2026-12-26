import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { safeRead } from '../src/client/history/checkpoints.js';

// The reader may see a partial cache from an interrupted run. Report only
// fixed categories and numbers, never file names, IDs or input fields.
const integer = z.int().nonnegative();
const traceId = z.string().regex(/^[a-f0-9]{32}$/);
const record = z.strictObject({
  version: z.literal(1),
  trace: traceId.nullable(),
  flushed: z.boolean(),
  outcome: z.enum([
    'ok',
    'context',
    'generation',
    'timeout',
    'provider',
    'lookup',
    'activity',
    'evidence',
    'reference',
    'schema',
    'missed_burst',
    'trace',
    'agent',
    'unknown_ref',
    'unknown',
  ]),
  targets: integer.positive(),
  depth: integer,
  pass: z.enum(['initial', 'split', 'expanded', 'focused']),
  retry: z.boolean(),
  spans: z.array(
    z.strictObject({
      operation: z.enum([
        'agent',
        'model',
        'resolve_identity',
        'retrieve_evidence',
        'detect_conflicts',
        'other',
      ]),
      status: z.enum(['ok', 'error']),
      directChild: z.boolean(),
      durationMs: integer.optional(),
      input: integer.optional(),
      output: integer.optional(),
      counts: z.record(z.string(), integer),
    }),
  ),
});

export function* readHistoryTraces(dir: string) {
  const info = lstatSync(dir);
  if (!info.isDirectory() || info.mode & 0o077 || (process.getuid && info.uid !== process.getuid()))
    throw Error('Expected a private diagnostics directory.');
  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith('.json')) continue;
    if (!/^[0-9a-f-]{36}\.json$/u.test(file)) throw Error('Unexpected diagnostic file.');
    yield safeRead(join(dir, file), 1024 * 1024);
  }
}

function durationsMs(values: number[]) {
  values.sort((a, b) => a - b);
  const rank = (p: number) => values[Math.ceil(values.length * p) - 1] ?? null;
  return { samples: values.length, median: rank(0.5), p95: rank(0.95), total: values.reduce(add, 0) };
}

function add(a: number, b: number) {
  if (!Number.isSafeInteger(a + b)) throw Error('Invalid metric total.');
  return a + b;
}

const counters = [
  'aggregate_polls',
  'poll_updates_rejected',
  'shared_list_updates',
  'shared_list_reviews',
  'missing_link',
  'conflicting_link',
  'invalid_reference',
  'paired_changes',
  'venue_introductions',
  'restored_withdrawals',
] as const;

type Receipts = { selected: number; traces: readonly string[] };

// Only entries in a verified report can attest to inclusion. A model trace
// may have succeeded before a disk write failed. Reruns can overlap as well.
export function summarizeHistoryTraces(files: Iterable<unknown>, report?: Receipts) {
  const wanted = new Set(report?.traces);
  if (
    report &&
    (!Number.isSafeInteger(report.selected) ||
      report.selected < 1 ||
      !wanted.size ||
      wanted.size !== report.traces.length ||
      report.traces.some((t) => !traceId.safeParse(t).success))
  )
    throw Error('Invalid receipt set.');
  const seen = new Set<string>();
  const outcomes: Record<string, number> = {};
  const passes: Record<string, number> = {};
  const conflicts = Object.fromEntries(counters.map((k) => [k, { samples: 0, total: 0 }]));
  const roots: number[] = [],
    calls: number[] = [];
  let attempts = 0,
    successful = 0,
    retries = 0,
    spans = 0,
    missingUsage = 0,
    input = 0,
    output = 0,
    modelCalls = 0;
  let matched = 0,
    covered = 0;
  for (const raw of files) {
    const r = record.parse(raw);
    if (r.trace) {
      if (seen.has(r.trace)) throw Error('Repeated diagnostic trace.');
      seen.add(r.trace);
    }
    attempts++;
    retries += Number(r.retry);
    passes[r.pass] = (passes[r.pass] ?? 0) + 1;
    outcomes[r.outcome] = (outcomes[r.outcome] ?? 0) + 1;
    spans += r.spans.length;
    for (const s of r.spans) {
      if (s.operation === 'agent' && s.durationMs !== undefined) roots.push(s.durationMs);
      if (s.operation !== 'model') continue;
      modelCalls++;
      if (s.durationMs !== undefined) calls.push(s.durationMs);
      if (s.input === undefined || s.output === undefined) missingUsage++;
      else {
        input = add(input, s.input);
        output = add(output, s.output);
      }
    }
    const included = !!r.trace && wanted.has(r.trace);
    if (r.outcome !== 'ok') {
      if (included) throw Error('A failed attempt cannot be a completed receipt.');
      continue;
    }
    const one = (op: string) => {
      const found = r.spans.filter((s) => s.operation === op);
      if (found.length !== 1 || found[0]!.status !== 'ok') throw Error('Incomplete successful trace.');
      return found[0]!.counts;
    };
    const root = one('agent'),
      evidence = one('retrieve_evidence'),
      conflict = one('detect_conflicts');
    one('resolve_identity');
    if (
      !r.trace ||
      !r.flushed ||
      root.coverage_targets !== r.targets ||
      evidence.messages === undefined ||
      root.coverage_input !== evidence.messages ||
      evidence.messages < r.targets ||
      r.spans.some((s) => s.operation === 'other' || s.directChild !== (s.operation !== 'agent')) ||
      r.spans.filter((s) => s.operation === 'model').length < 2
    )
      throw Error('Incomplete successful trace.');
    successful++;
    for (const key of counters) {
      const n = conflict[key];
      if (n !== undefined) {
        const m = conflicts[key]!;
        m.total = add(m.total, n);
        m.samples++;
      }
    }
    if (included) {
      matched++;
      if (r.pass !== 'focused') covered = add(covered, r.targets);
    }
  }
  if (report && (covered > report.selected || (wanted.size === matched && covered !== report.selected)))
    throw Error('Report and diagnostic coverage disagree.');
  return {
    attempts,
    successful,
    retries,
    outcomes,
    passes,
    spans,
    modelCalls,
    timingsMs: { agent: durationsMs(roots), model: durationsMs(calls) },
    recordedTokens: { input, output, callsWithoutUsage: missingUsage },
    successfulAttemptCounters: conflicts,
    report: report
      ? {
          verifiedMessages: report.selected,
          receipts: wanted.size,
          withDiagnostics: matched,
          withoutDiagnostics: wanted.size - matched,
          messagesWithDiagnostics: covered,
          successfulAttemptsOutsideReport: successful - matched,
        }
      : null,
  };
}

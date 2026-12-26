import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { SpanSummary, TraceSummary } from '../../telemetry.js';
import { privateDir } from '../wa-sync/account.js';
import { privateWrite } from './checkpoints.js';

// Only fixed names and whole-number metrics can leave the local SDK. Never
// persist a model identifier, error message, free-form attribute or row ID.
const causes = new Set([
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
]);
const metrics = [
  'coverage_targets',
  'coverage_input',
  'messages',
  'linked',
  'batch_size',
  'recheck',
  'audit',
  'audit_reductions',
  'paired_changes',
  'venue_introductions',
  'restored_withdrawals',
  'aggregate_polls',
  'shared_list_updates',
  'shared_list_reviews',
  'poll_updates_rejected',
  'model_guests',
  'roster_guests',
  'missing_link',
  'conflicting_link',
  'invalid_reference',
  'model_claims',
  'model_unclear',
  'tentative',
  'confirmed',
];
const number = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

function operation(span: SpanSummary) {
  if (span.op === 'gen_ai.invoke_agent') return 'agent';
  if (span.op === 'gen_ai.chat') return 'model';
  if (span.op === 'gen_ai.execute_tool') {
    for (const name of ['resolve_identity', 'retrieve_evidence', 'detect_conflicts'])
      if (span.name === 'execute_tool ' + name) return name;
  }
  return 'other';
}

export function historyDiagnostic(
  trace: TraceSummary,
  issue: string | undefined,
  window: { size: number; depth: number; retry: boolean; narrow: boolean; widened: boolean },
) {
  if (trace.mode !== 'local') throw Error('Only local traces can be saved here.');
  const root = trace.spans.find((s) => s.op === 'gen_ai.invoke_agent');
  return {
    version: 1,
    trace: typeof trace.traceId === 'string' && /^[a-f0-9]{32}$/.test(trace.traceId) ? trace.traceId : null,
    flushed: trace.flushed === true,
    outcome: issue === undefined ? 'ok' : causes.has(issue) ? issue : 'unknown',
    targets: number(window.size),
    depth: number(window.depth),
    pass: window.narrow ? 'focused' : window.widened ? 'expanded' : window.depth ? 'split' : 'initial',
    retry: window.retry === true,
    spans: trace.spans.map((s) => ({
      operation: operation(s),
      status: s.status === 'ok' ? 'ok' : 'error',
      directChild: !!root && s.parentSpanId === root.spanId,
      durationMs: number(s.durationMs),
      input: number(s.usage?.input),
      output: number(s.usage?.output),
      counts: Object.fromEntries(
        metrics.flatMap((k) => {
          const value = number(s.checks?.[k]);
          return value === undefined ? [] : [[k, value]];
        }),
      ),
    })),
  };
}
export type HistoryDiagnostic = ReturnType<typeof historyDiagnostic>;

// Exclusive creation preserves the failure that motivated each retry.
// The trace ID is a field only. No name from a chat becomes a file path.
export function diagnosticWriter(cacheDir: string) {
  const location = privateDir(join(cacheDir, 'diagnostics'));
  return (record: HistoryDiagnostic) => privateWrite(join(location, randomUUID() + '.json'), record);
}

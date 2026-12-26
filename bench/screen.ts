import { trainIntent, evaluateIntent } from './intent.js';
import type { Row } from './full.js';
import { createTelemetry } from '../src/telemetry.js';

// A review queue only. It must not write attendance decisions or teach the
// classifier from private exports. Receipt positions match the input manifest.
export async function screen(groups: Map<string, Row[]>) {
  const classify = trainIntent();
  const seen = new Set<string>(),
    traces = new Set<string>();
  const results = [];
  for (const [id, rows] of groups) {
    if (!/^W[0-9]{2,4}$/.test(id) || !rows.length) throw Error('Invalid group.');
    const telemetry = createTelemetry();
    const counts = { invitation: 0, response: 0, uncertain: 0, other: 0 };
    const closed: { trace?: Awaited<ReturnType<typeof telemetry.finish>> } = {};
    const labels = await telemetry
      .run(async () =>
        telemetry.tool('screen_intent', () => {
          const labels = rows.map((r) => {
            const key = id + '-' + r.id;
            if (seen.has(key)) throw Error('Repeated source.');
            seen.add(key);
            const label = classify(r.text);
            counts[label]++;
            return label;
          });
          telemetry.annotate({
            'plan.messages': labels.length,
            'plan.invitation': counts.invitation,
            'plan.response': counts.response,
            'plan.uncertain': counts.uncertain,
            'plan.other': counts.other,
          });
          return labels;
        }),
      )
      .finally(async () => {
        closed.trace = await telemetry.finish();
      });
    const trace = closed.trace;
    if (!trace) throw Error('Trace missing.');
    const span = trace.spans.find((s) => s.name === 'execute_tool screen_intent');
    if (
      trace.mode !== 'local' ||
      !trace.flushed ||
      !trace.traceId ||
      traces.has(trace.traceId) ||
      trace.spans.length !== 2 ||
      trace.spans.some((s) => s.status !== 'ok') ||
      span?.checks?.messages !== rows.length ||
      Object.values(counts).reduce((sum, n) => sum + n, 0) !== rows.length
    )
      throw Error('Screen trace incomplete.');
    traces.add(trace.traceId);
    results.push({ id, counts, labels, trace });
  }
  return { total: seen.size, results, synthetic: evaluateIntent(classify) };
}

import * as Sentry from '@sentry/node';
import { OutputLimit, type ModelReply } from './contracts.js';

type Usage = ModelReply['usage'];
export type SpanSummary = {
  op: string;
  name: string;
  durationMs: number;
  status: 'ok' | 'error';
  spanId: string;
  parentSpanId?: string;
  usage?: Usage;
  checks?: Record<string, number | string>;
};
export type TraceSummary = {
  mode: 'local' | 'sentry';
  traceId: string;
  flushed: boolean;
  spans: SpanSummary[];
};
export interface Telemetry {
  annotate(data: Record<string, number | boolean | string>): void;
  run<T>(work: () => Promise<T>): Promise<T>;
  chat<T extends Pick<ModelReply, 'model' | 'usage'>>(
    provider: string, model: string, work: () => Promise<T>,
  ): Promise<T>;
  tool<T>(name: string, work: () => T): T;
  finish(): Promise<TraceSummary>;
}

const agent = 'whos-in';
export const validDsn = (dsn: string) =>
  URL.canParse(dsn) && /^https?:\/\/\w+@(?:[\w.-]+|\[[\w:.%]+\])(?::\d+)?\/(?:[^?#\s]*\/)?\d+$/.test(dsn);

// One trace per CLI run. A local transport still exercises the real SDK and its
// envelope serialization, without opening a connection or requiring a project.
export function createTelemetry(dsn?: string): Telemetry {
  // The SDK prints malformed DSNs verbatim. Reject bad configuration before init.
  if (dsn && !validDsn(dsn)) throw new Error('Invalid SENTRY_DSN. Use the project DSN from Sentry.');
  const spans: SpanSummary[] = [];
  let traceId = '';
  let sent = 0;
  let failed = false;
  const client = Sentry.init({
    dsn: dsn || 'https://local@whos-in.invalid/1',
    environment: dsn ? 'evaluation' : 'local',
    defaultIntegrations: false,
    enableRuntimeChannelInjection: false,
    tracesSampleRate: 1,
    traceLifecycle: 'stream',
    sendClientReports: false,
    dataCollection: { genAI: { inputs: false, outputs: false } },
    beforeSend: () => null,
    transport(options) {
      const remote = dsn ? Sentry.makeNodeTransport(options) : undefined;
      return {
        async send(envelope) {
          // Only transmit span envelopes. Never forward exception messages or payloads.
          if (envelope[1].some(([header]) => header.type !== 'span')) return {};
          try {
            const response = remote ? await remote.send(envelope) : { statusCode: 200 };
            const code = response.statusCode ?? 0;
            sent++;
            if (code < 200 || code >= 300) failed = true;
            return response;
          } catch {
            failed = true;
            return {};
          }
        },
        async flush(timeout) {
          return remote ? remote.flush(timeout) : true;
        },
      };
    },
    beforeSendSpan(span) {
      const attrs = span.attributes;
      const input = attrs['gen_ai.usage.input_tokens'];
      const output = attrs['gen_ai.usage.output_tokens'];
      const cached = attrs['gen_ai.usage.cache_read.input_tokens'];
      const summary: SpanSummary = {
        op: String(attrs['sentry.op']), name: span.name, status: span.status,
        spanId: span.span_id, parentSpanId: span.parent_span_id,
        durationMs: Math.round(1000 * ((span.end_timestamp ?? span.start_timestamp) - span.start_timestamp)),
      };
      if (typeof input === 'number' && typeof output === 'number') {
        summary.usage = { input, output, ...(typeof cached === 'number' ? { cached } : {}) };
      }
      const checks: Record<string, number | string> = {};
      for (const [key, value] of Object.entries(attrs)) {
        if (key.startsWith('plan.') && (typeof value === 'number' || typeof value === 'string'))
          checks[key.slice(5)] = value;
      }
      if (Object.keys(checks).length) summary.checks = checks;
      if (span.is_segment) spans.unshift(summary);
      else spans.push(summary);
      return span;
    },
  });
  if (!client?.getDsn()) throw new Error('Unable to initialize Sentry. Check SENTRY_DSN.');

  return {
    annotate(data) {
      // Callers supply only safe counters and fixed result categories.
      Sentry.getActiveSpan()?.setAttributes(data);
    },
    run(work) {
      return Sentry.startNewTrace(() => Sentry.startSpan({
        op: 'gen_ai.invoke_agent', name: 'invoke_agent ' + agent,
        attributes: { 'gen_ai.operation.name': 'invoke_agent', 'gen_ai.agent.name': agent },
      }, span => {
        traceId = span.spanContext().traceId;
        return work();
      }));
    },
    chat(provider, model, work) {
      return Sentry.startSpan({
        op: 'gen_ai.chat', name: 'chat ' + model,
        attributes: {
          'gen_ai.operation.name': 'chat', 'gen_ai.agent.name': agent,
          'gen_ai.provider.name': provider, 'gen_ai.request.model': model,
        },
      }, async span => {
        const record = (result: Pick<ModelReply, 'usage' | 'model'>) => span.setAttributes({
          'gen_ai.response.model': result.model,
          'gen_ai.usage.input_tokens': result.usage.input,
          'gen_ai.usage.output_tokens': result.usage.output,
          'gen_ai.usage.cache_read.input_tokens': result.usage.cached,
        });
        try {
          const result = await work();
          record(result);
          return result;
        } catch (error) {
          if (error instanceof OutputLimit) {
            record(error);
            span.setAttribute('plan.stop_reason', 'max_tokens');
          }
          throw error;
        }
      });
    },
    tool(name, work) {
      return Sentry.startSpan({
        op: 'gen_ai.execute_tool', name: 'execute_tool ' + name,
        attributes: {
          'gen_ai.operation.name': 'execute_tool', 'gen_ai.agent.name': agent, 'gen_ai.tool.name': name,
        },
      }, work);
    },
    async finish() {
      const closed = await client.close(5000);
      return { mode: dsn ? 'sentry' : 'local', traceId, flushed: closed && sent > 0 && !failed, spans };
    },
  };
}

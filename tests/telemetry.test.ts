import { createServer } from 'node:http';
import { once } from 'node:events';
import * as Sentry from '@sentry/node';
import { expect, test } from 'vitest';
import { createTelemetry, validDsn } from '../src/telemetry.js';

const privateText = 'CANARY_PRIVATE_CHAT_624';
const usage = { input: 58, output: 9, cached: 14 };

function captureEnvelopes() {
  const envelopes: unknown[] = [];
  Sentry.getClient()!.on('beforeEnvelope', envelope => envelopes.push(envelope));
  return envelopes;
}

test('emits an SDK agent envelope with sibling model/tool calls, usage and no message bodies', async () => {
  const telemetry = createTelemetry();
  const envelopes = captureEnvelopes();
  const reply = { text: privateText, model: 'test-v1', usage };
  const result = await telemetry.run(async () => {
    telemetry.annotate({ 'plan.message_count': 4 });
    await telemetry.chat('openai', 'test', async () => reply);
    telemetry.tool('retrieve_evidence', () => {
      telemetry.annotate({ 'plan.result': 'resolved' });
      return { message: privateText };
    });
    return telemetry.chat('openai', 'test', async () => reply);
  });
  const report = await telemetry.finish();
  expect(result).toBe(reply);
  expect(report).toMatchObject({ mode: 'local', flushed: true });
  expect(report.traceId).toMatch(/^[0-9a-f]{32}$/);
  const [root, first, lookup, second] = report.spans;
  expect(report.spans.map(s => s.op)).toEqual([
    'gen_ai.invoke_agent', 'gen_ai.chat', 'gen_ai.execute_tool', 'gen_ai.chat',
  ]);
  for (const child of [first, lookup, second]) expect(child?.parentSpanId).toBe(root?.spanId);
  expect(first?.usage).toEqual(usage);
  expect(second?.usage).toEqual(usage);
  const wire = JSON.stringify(envelopes);
  expect(wire).not.toContain(privateText);
  expect(wire).toContain(report.traceId);
  expect(wire).toContain('"plan.message_count":{"value":4');
  expect(wire).toContain('"plan.result":{"value":"resolved"');
  expect(wire).toContain('"gen_ai.operation.name":{"value":"execute_tool"');
  expect(wire).toContain('"gen_ai.tool.name":{"value":"retrieve_evidence"');
  expect(wire).toContain('"gen_ai.response.model":{"value":"test-v1"');
  expect(wire).toContain('"gen_ai.usage.input_tokens":{"value":58');
  expect(wire).toContain('"gen_ai.usage.output_tokens":{"value":9');
  expect(wire).toContain('"gen_ai.usage.cache_read.input_tokens":{"value":14');
});

test('errors remain visible without capturing provider error text and each run has a fresh trace ID', async () => {
  const ids = new Set<string>();
  for (let i = 0; i < 2; i++) {
    const telemetry = createTelemetry();
    const envelopes = captureEnvelopes();
    await expect(telemetry.run(() => telemetry.chat('ollama', 'test', async () => {
      throw new Error(privateText);
    }))).rejects.toThrow(privateText);
    const report = await telemetry.finish();
    ids.add(report.traceId);
    expect(report.spans.map(s => s.status)).toEqual(['error', 'error']);
    expect(JSON.stringify(envelopes)).not.toContain(privateText);
  }
  expect(ids.size).toBe(2);
});

test.each([200, 403])('reports HTTP transport status %d accurately via a local collector', async status => {
  let requests = 0;
  const server = createServer((req, res) => {
    requests++;
    req.resume();
    res.writeHead(status).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No collector port');
    const telemetry = createTelemetry('http://local@127.0.0.1:' + address.port + '/1');
    await telemetry.run(async () => telemetry.tool('retrieve_evidence', () => true));
    const report = await telemetry.finish();
    expect(report).toMatchObject({ mode: 'sentry', flushed: status === 200 });
    expect(requests).toBeGreaterThan(0);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

test('malformed DSNs produce a generic configuration error', () => {
  expect(() => createTelemetry(privateText)).toThrow(/^Invalid SENTRY_DSN. Use the project DSN from Sentry\.$/);
});

test('a DSN can be checked before the first run', () => {
  for (const dsn of [
    'https://abc123@o1.ingest.example.invalid/42',
    'https://abc123@sentry.example.invalid:9000/path/42',
    'http://local@127.0.0.1:9000/1',
    'http://local@[::1]:9000/1',
  ])
    expect(validDsn(dsn)).toBe(true);
  for (const dsn of ['', 'abc123', 'https://not-a-dsn', 'https://abc123@example.invalid', 'https://example.invalid/42'])
    expect(validDsn(dsn)).toBe(false);
});

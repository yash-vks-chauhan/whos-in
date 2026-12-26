import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { TraceSummary } from '../src/telemetry.js';

test('the demo uses an ordered capture of the real hotel trace and the recorded token counts', () => {
  const data = readFileSync(new URL('../docs/evidence/agent-recording.json', import.meta.url), 'utf8');
  expect(data).not.toMatch(/https?:|data:image|@|sk-ant-|[a-z]+:\/\/|Bearer |smtp|cookie|pass(word|code)/i);
  const { lines, trace, usage } = JSON.parse(data) as {
    lines: { ms: number; line: string }[];
    trace: TraceSummary;
    usage: { input: number; output: number; cached: number };
  };
  expect(lines).toHaveLength(14);
  expect(lines[0]!.ms).toBe(0);
  expect(lines.map((l) => l.ms)).toEqual(lines.map((l) => l.ms).sort((a, b) => a - b));
  expect(lines.at(-1)!.ms).toBeLessThan(11000);
  expect(trace.traceId).toMatch(/^[0-9a-f]{32}$/);
  expect(lines.at(-1)!.line).toContain(trace.traceId);
  expect(trace.mode).toEqual('sentry');
  expect(trace.flushed).toBe(true);
  expect(trace.spans).toHaveLength(9);
  const root = trace.spans[0]!;
  expect(root.checks?.result).toBe('pass');
  expect(root.durationMs).toBeLessThanOrEqual(lines.at(-1)!.ms);
  expect(trace.spans.every((s) => s.status === 'ok')).toBe(true);
  expect(trace.spans.slice(1).every((s) => s.parentSpanId === root.spanId)).toBe(true);
  const tools = trace.spans.filter((s) => s.op === 'gen_ai.execute_tool').map((s) => s.name.split(' ')[1]);
  expect(tools).toEqual([
    'resolve_identity',
    'retrieve_evidence',
    'detect_conflicts',
    'simulate_change',
    'calculate_expenses',
    'request_approval',
  ]);
  expect(
    lines.filter((l) => l.line.startsWith('Tool completed')).map((l) => l.line.split('/').pop()?.trim()),
  ).toEqual(tools);
  const chat = trace.spans.filter((s) => s.op === 'gen_ai.chat');
  const costs = lines.filter((l) => l.line.startsWith('Tokens'));
  expect(chat).toHaveLength(2);
  for (const [i, c] of chat.entries()) {
    expect(c.usage!.input).toBeGreaterThan(0);
    expect(c.usage!.output).toBeGreaterThan(0);
    expect(costs[i]!.line).toContain(c.usage!.input + ' input   ' + c.usage!.output + ' output');
  }
  for (const k of ['input', 'output'] as const)
    expect(usage[k]).toEqual(chat.reduce((sum, c) => sum + c.usage![k], 0));
});

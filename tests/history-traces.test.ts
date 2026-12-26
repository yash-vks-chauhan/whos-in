import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { readHistoryTraces, summarizeHistoryTraces } from '../bench/history-traces.js';
import { diagnosticWriter, type HistoryDiagnostic } from '../src/client/history/diagnostics.js';

const trace = (id: number) => id.toString(16).padStart(32, '0');
const secret = 'DO_NOT_PRINT_SECRET';
const span = (operation: string, durationMs: number, counts: Record<string, number> = {}) => ({
  operation,
  durationMs,
  counts,
  directChild: operation !== 'agent',
  status: 'ok' as const,
  ...(operation === 'model' ? { input: 100, output: 4 } : {}),
});
const record = (id: number) => ({
  version: 1,
  trace: trace(id),
  flushed: true,
  pass: 'initial',
  targets: 3,
  retry: false,
  depth: 0,
  outcome: 'ok',
  spans: [
    span('agent', 90, { coverage_targets: 3, coverage_input: 5 }),
    span('model', 20),
    span('resolve_identity', 1),
    span('retrieve_evidence', 1, { messages: 5 }),
    span('model', 60),
    span('detect_conflicts', 1, { poll_updates_rejected: 2, [secret]: 20 }),
  ],
});

test('success before a failed save and focused reads cannot inflate the verified message count', () => {
  const failed = {
    ...record(1),
    outcome: 'timeout',
    spans: [span('agent', 500), { ...span('model', 499), input: undefined, status: 'error' }],
  };
  const focused = { ...record(4), pass: 'focused' };
  const rows = [failed, record(2), { ...record(3), retry: true, pass: 'expanded' }, focused];
  const summary = summarizeHistoryTraces(rows, { selected: 3, traces: [trace(3), trace(4)] });
  expect(summary).toMatchObject({
    attempts: 4,
    successful: 3,
    retries: 1,
    outcomes: { ok: 3, timeout: 1 },
    passes: { initial: 2, expanded: 1, focused: 1 },
    modelCalls: 7,
    recordedTokens: { input: 600, output: 24, callsWithoutUsage: 1 },
    timingsMs: { agent: { samples: 4, median: 90, p95: 500, total: 770 } },
    successfulAttemptCounters: {
      poll_updates_rejected: { samples: 3, total: 6 },
      shared_list_reviews: { samples: 0, total: 0 },
    },
    report: {
      verifiedMessages: 3,
      receipts: 2,
      withDiagnostics: 2,
      withoutDiagnostics: 0,
      messagesWithDiagnostics: 3,
      successfulAttemptsOutsideReport: 1,
    },
  });
  const serial = JSON.stringify(summary);
  expect(serial).not.toContain(secret);
  expect(serial).not.toContain(trace(2));
  expect(summarizeHistoryTraces(rows).report).toBeNull();
});

test('a completed report can predate diagnostics, and missing timing samples stay unknown', () => {
  expect(summarizeHistoryTraces([], { selected: 100, traces: [trace(1)] })).toMatchObject({
    attempts: 0,
    timingsMs: { agent: { median: null, p95: null } },
    report: { verifiedMessages: 100, messagesWithDiagnostics: 0, withoutDiagnostics: 1 },
  });
  expect(
    summarizeHistoryTraces([record(1)], { selected: 7, traces: [trace(1), trace(2)] }).report,
  ).toMatchObject({ withDiagnostics: 1, withoutDiagnostics: 1, messagesWithDiagnostics: 3 });
});

test('reject inconsistent trace counts, missing operations, duplicated IDs and failed receipts', () => {
  const r = record(1),
    report = { selected: 3, traces: [trace(1)] };
  expect(() => summarizeHistoryTraces([r, r])).toThrow(/Repeated/);
  expect(() => summarizeHistoryTraces([r], { selected: 4, traces: [trace(1)] })).toThrow(/coverage/);
  expect(() => summarizeHistoryTraces([r], { selected: 4, traces: [trace(1), trace(1)] })).toThrow(/receipt/);
  expect(() => summarizeHistoryTraces([{ ...r, outcome: 'trace' }], report)).toThrow(/failed/);
  for (const patch of [
    { trace: null },
    { flushed: false },
    { targets: 4 },
    { version: 2 },
    { outcome: secret },
    { pass: secret },
    { spans: r.spans.slice(1) },
    { spans: r.spans.slice(0, 5) },
    { spans: r.spans.map((s) => (s.operation === 'model' ? { ...s, directChild: false } : s)) },
    {
      spans: r.spans.map((s) =>
        s.operation === 'retrieve_evidence' ? span(s.operation, 10, { messages: 4 }) : s,
      ),
    },
  ])
    expect(() => summarizeHistoryTraces([{ ...r, ...patch }])).toThrow();
});

test('the CLI reads private diagnostics without opening a link or exposing invalid input', () => {
  const dir = mkdtempSync(join(tmpdir(), 'diagnostic-'));
  const location = join(dir, 'diagnostics');
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['--import', 'tsx', 'scripts/history-traces.ts', location, ...args], {
      env: { PATH: process.env.PATH },
      encoding: 'utf8',
    });
  try {
    const write = diagnosticWriter(dir);
    write(record(1) as HistoryDiagnostic);
    const good = run();
    expect(good.status).toBe(0);
    expect(JSON.parse(good.stdout)).toMatchObject({ successful: 1, report: null });
    expect(good.stdout + good.stderr).not.toContain(secret);
    const incomplete = run('--group', secret);
    expect(incomplete.status).toBe(1);
    expect(incomplete.stdout + incomplete.stderr).not.toContain(secret);
    chmodSync(location, 0o755);
    expect(() => [...readHistoryTraces(location)]).toThrow(/private/);
    chmodSync(location, 0o700);
    symlinkSync(join(dir, secret), join(location, '00000000-0000-0000-0000-000000000000.json'));
    const bad = run();
    expect(bad.status).toBe(1);
    expect(bad.stdout).toBe('');
    expect(bad.stderr).not.toContain(dir);
    expect(bad.stderr).not.toContain(secret);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);

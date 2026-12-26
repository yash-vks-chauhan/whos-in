import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { fieldSuite, suite } from '../bench/cases.js';
import { percentile } from '../bench/metrics.js';

test('the published evidence covers only fictional cases and reproduces the release totals', () => {
  const data = readFileSync(new URL('../docs/evidence/accuracy.csv', import.meta.url), 'utf8')
    .trim()
    .split('\n');
  const header = data.shift()!.split(',');
  expect(header).toEqual([
    'revision',
    'run',
    'suite',
    'case',
    'messages',
    'trace_id',
    'spans',
    'model_calls',
    'tool_calls',
    'root_ms',
    'input_tokens',
    'output_tokens',
    'exact',
    'extra_seats',
    'lost_seats',
    'extra_questions',
    'missed_questions',
  ]);
  const records = data.map((row) => {
    const fields = row.split(',');
    expect(fields).toHaveLength(header.length);
    const [rev, run, set, name, length, trace, ...counts] = fields;
    expect(trace).toMatch(/^[a-f0-9]{32}$/);
    expect(run).toMatch(/^[a-z][a-z-]*$/);
    expect(length).toMatch(/^\d+$/);
    expect(counts.every((v) => /^\d+$/.test(v))).toBe(true);
    const [spans, model, tools, ms, input, output, exact, extra, lost, more, fewer] = counts.map(Number);
    expect(spans).toBe(1 + model! + tools!);
    expect(tools).toBe(3);
    expect([0, 1]).toContain(exact);
    expect(Math.min(ms!, input!, output!)).toBeGreaterThan(0);
    if (exact) expect(extra! + lost! + more! + fewer!).toBe(0);
    return {
      rev,
      run,
      set,
      name,
      length: Number(length),
      trace,
      spans: spans!,
      model: model!,
      tools: tools!,
      ms: ms!,
      input: input!,
      output: output!,
      exact: exact!,
    };
  });
  expect(records).toHaveLength(494);
  expect(new Set(records.map((r) => r.trace)).size).toBe(records.length);
  const field = fieldSuite();
  const sets = [
    ['development', field.filter((c) => c.split === 'development')],
    ['holdout', field.filter((c) => c.split === 'holdout')],
    ['main', suite()],
    ['unseen', suite(true)],
    ['long', suite(false, true)],
  ] as const;
  for (const [rev, n, correct, spans, calls, input, output, median, p95] of [
    ['0edf010', 100, 95, 600, 200, 236273, 27913, 2972, 4606],
    ['60a2bf4', 197, 197, 1189, 401, 631267, 119407, 2877, 6646],
    ['3dde26c', 197, 197, 1189, 401, 631511, 115875, 2915, 6613],
  ] as const) {
    const pass = records.filter((row) => row.rev === rev);
    expect(pass.length).toBe(n);
    for (const [set, cases] of sets) {
      const rows = pass.filter((r) => r.set === set);
      if (rev === '0edf010' && set !== 'development') {
        expect(rows.length).toBe(0);
        continue;
      }
      expect(rows.map((r) => [r.name, r.length])).toEqual(cases.map((c) => [c.name, c.messages.length]));
      expect(new Set(rows.map((r) => r.run)).size).toBe(1);
    }
    const sum = (k: 'exact' | 'spans' | 'model' | 'input' | 'output' | 'length') =>
      pass.reduce((s, r) => s + r[k], 0);
    expect([sum('exact'), sum('spans'), sum('model'), sum('input'), sum('output')]).toEqual([
      correct,
      spans,
      calls,
      input,
      output,
    ]);
    expect(sum('length')).toBe(rev === '0edf010' ? 349 : 2850);
    const durations = pass.map((r) => r.ms);
    expect([percentile(durations, 0.5), percentile(durations, 0.95)]).toEqual([median, p95]);
  }
  expect(
    records
      .filter((r) => !r.exact)
      .map((r) => r.name)
      .sort(),
  ).toEqual(['list-bullet', 'list-redact', 'revision-board', 'revision-sprint', 'revision-tent']);
});

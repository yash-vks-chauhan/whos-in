import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { digest } from '../src/history/windows.js';
import { expect, test } from 'vitest';
import { prepare } from '../src/client/imports/index.js';
import { stageHistory } from '../src/client/history/input.js';
import { reconcile } from '../src/client/history/reconcile.js';
import { historyContext, historyGrade, historySample, type ReviewSheet } from '../bench/history-review.js';
const group = 'sample';
function setup(size = 4) {
  const records = Array.from({ length: size }, (_, i) => ({
    nativeId: String(i),
    at: new Date(Date.UTC(2026, 11, 24, 7, i)).toISOString(),
    author: i % 2 ? 'Member' : 'Host',
    text: i === 0 ? 'Who wants a van?' : i === 1 ? 'Me' : i === 3 ? 'Cancel mine' : 'What time is it?',
    parent: i === 1 || i === 3 ? '0' : undefined,
  }));
  const draft = prepare([{ platform: 'whatsapp', records, warnings: [] }]);
  const src = stageHistory(draft, group);
  const sheet = historySample(draft, group, src.review);
  const raw = reconcile(
    src,
    [
      {
        targets: src.rows.map((m) => m.id),
        uncertain: [],
        activities: ['r1'],
        trace: '2'.repeat(32),
        updates: [
          { id: 'r2', activityId: 'r1', status: 'confirmed', guests: 0 },
          { id: 'r4', activityId: 'r1', status: 'cancelled', guests: 0 },
        ],
      },
    ],
    [],
  );
  const report = { ...raw, mode: 'local', progress: { selected: size, processed: size } };
  return { draft, src, sheet, report };
}
function mark(sheet: ReviewSheet) {
  for (const item of sheet.targets)
    item.answer = {
      invitation: item.row === 'r1',
      review: false,
      decisions: item.row === 'r4' ? [{ invitation: 'r1', status: 'cancelled', extraGuests: 0 }] : [],
    };
}
test('blind sampling is stable, covers two distinct cohorts and contains no private text or model fields', () => {
  const { sheet, draft, src } = setup(80);
  expect(historySample(draft, group, src.review)).toEqual(sheet);
  expect(sheet.targets.filter((r) => r.sample === 'uniform')).toHaveLength(10);
  expect(sheet.targets.filter((r) => r.sample === 'cue')).toHaveLength(8);
  expect(new Set(sheet.targets.map((r) => r.row)).size).toBe(18);
  expect(sheet.targets.every((r) => r.answer === null)).toBe(true);
  expect(JSON.stringify(sheet)).not.toMatch(/Host|Member|van|Cancel|time|status|evidence|trace|activity/);
  expect(() => historySample(draft, 'other', src.review)).toThrow('review changed');
});
test('the sampled row needs a final grounded decision, not a superseded response', () => {
  const { draft, sheet, report } = setup();
  expect(() => historyGrade(draft, sheet, report)).toThrow('Complete');
  const text = historyContext(draft, sheet, 'r2');
  expect(text.context.map((r) => r.id)).toContain('r1');
  expect(text.later.map((r) => r.id)).toContain('r4');
  mark(sheet);
  const [initial, empty] = historyGrade(draft, sheet, report);
  expect(initial).toMatchObject({
    exact: 4,
    scored: 4,
    rate: 1,
    expectedDecisions: 1,
    actualDecisions: 1,
    decisionsCorrect: 1,
  });
  expect(empty).toMatchObject({ sampled: 0, rate: null });
  sheet.targets.find((t) => t.row === 'r4')!.answer = {
    invitation: false,
    review: true,
    decisions: [{ invitation: 'r1', status: 'confirmed', extraGuests: 2 }],
  };
  sheet.targets.find((t) => t.row === 'r2')!.answer = 'insufficient_context';
  expect(historyGrade(draft, sheet, report)[0]).toMatchObject({
    sampled: 4,
    abstained: 1,
    scored: 3,
    exact: 2,
    mismatch: ['r4'],
    missedReview: 1,
    decisionsCorrect: 0,
  });
});
test('no fabricated accuracy if all targets lack context, and an incorrect assignment cannot be hidden', () => {
  const { draft, sheet, report } = setup();
  for (const t of sheet.targets) t.answer = 'insufficient_context';
  expect(historyGrade(draft, sheet, report)[0]).toMatchObject({ scored: 0, rate: null });
  mark(sheet);
  const wrong = structuredClone(sheet);
  wrong.targets.reverse();
  expect(() => historyGrade(draft, wrong, report)).toThrow('sample');
  expect(() => historyContext(draft, sheet, 'r9')).toThrow('sampled');
  sheet.targets.find((t) => t.row === 'r4')!.answer = {
    invitation: false,
    review: false,
    decisions: [{ invitation: 'r4', status: 'confirmed', extraGuests: 0 }],
  };
  expect(() => historyGrade(draft, sheet, report)).toThrow('earlier');
  mark(sheet);
  expect(() => historyGrade(draft, sheet, { ...report, progress: { selected: 4, processed: 3 } })).toThrow(
    'incomplete',
  );
  expect(() => historyGrade(draft, sheet, { ...report, fingerprint: '0'.repeat(64) })).toThrow('changed');
});

test('structurally invalid receipts fail even after rehashing', () => {
  const { draft, sheet, report } = setup();
  mark(sheet);
  const resign = (r: typeof report) => {
    const { mode, progress, fingerprint: _, ...body } = r;
    return { ...body, mode, progress, fingerprint: digest(body) };
  };
  const duplicates = structuredClone(report);
  duplicates.traces.push(duplicates.traces[0]!);
  expect(() => historyGrade(draft, sheet, resign(duplicates))).toThrow('incomplete');
  const question = structuredClone(report);
  question.questions.push({ row: 'r2', speaker: 'u1', reason: 'identity' });
  expect(() => historyGrade(draft, sheet, resign(question))).toThrow('speaker');
  question.questions[0]!.speaker = 'u2';
  question.questions.push({ ...question.questions[0]! });
  expect(() => historyGrade(draft, sheet, resign(question))).toThrow('speaker');
  const guest = structuredClone(report);
  guest.activities[0]!.pendingGuests = guest.activities[0]!.people[0]!.pendingGuests = 1;
  expect(() => historyGrade(draft, sheet, resign(guest))).toThrow('guest');
});

test('the review CLI requires explicit inspection and never prints chat text while sampling or grading', () => {
  const { draft, report, src } = setup();
  const cwd = mkdtempSync(join(tmpdir(), 'whos-in-sheet-'));
  const write = (path: string, data: unknown) =>
    writeFileSync(join(cwd, path), JSON.stringify(data), { mode: 0o600 });
  const script = resolve('scripts/review-history.ts');
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['--no-warnings', '--import', import.meta.resolve('tsx'), script, ...args], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH },
      cwd,
    });
  try {
    write('draft.json', draft);
    write('report.json', report);
    const labels = 'local/sheet.json';
    const sampled = run('sample', 'draft.json', '--group', group, '--approve', src.review, '--out', labels);
    expect(sampled.status, sampled.stderr).toBe(0);
    expect(JSON.parse(sampled.stdout)).toEqual({ sampled: 4, labels: 0 });
    const path = join(cwd, labels);
    expect(statSync(path).mode & 0o077).toBe(0);
    const sheet = JSON.parse(readFileSync(path, 'utf8')) as ReviewSheet;
    expect(sheet.targets.every((t) => t.answer === null)).toBe(true);
    const inspect = ['inspect', 'draft.json', '--labels', labels, '--row', 'r2'];
    const refused = run(...inspect);
    expect(refused.status).toBe(1);
    expect(refused.stdout).toBe('');
    const printed = run(...inspect, '--show-local-context');
    expect(printed.status).toBe(0);
    expect(JSON.parse(printed.stdout).target).toBe('r2');
    expect(printed.stdout).toContain('Cancel mine');
    const args = ['grade', 'draft.json', '--labels', labels, '--report', 'report.json'];
    const pending = run(...args);
    expect(pending.status).toBe(1);
    mark(sheet);
    write(labels, sheet);
    const grade = run(...args);
    expect(grade.status).toBe(0);
    expect(JSON.parse(grade.stdout)[0]).toMatchObject({ exact: 4, scored: 4 });
    sheet.targets[0]!.answer = { invitation: true, review: true, decisions: [] };
    write(labels, sheet);
    const mismatch = run(...args);
    expect(mismatch.status).toBe(2);
    for (const result of [sampled, refused, pending, grade, mismatch])
      expect(result.stderr + result.stdout).not.toMatch(/Cancel mine|Who wants a van|Member|Host/);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30000);

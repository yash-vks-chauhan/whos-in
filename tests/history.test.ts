import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
  symlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test, expect } from 'vitest';
import { summarizeHistoryTraces } from '../bench/history-traces.js';
import { prepare, parseSource, preview, type Draft } from '../src/client/imports/index.js';
import { analyzeHistory } from '../src/client/history/run.js';
import { checkpoints, memoryCheckpoints, safeRead } from '../src/client/history/checkpoints.js';
import {
  diagnosticWriter,
  historyDiagnostic,
  type HistoryDiagnostic,
} from '../src/client/history/diagnostics.js';
import { previewHistory, segment, stageHistory } from '../src/client/history/input.js';
import { reconcile } from '../src/client/history/reconcile.js';
import type { ModelRequest, Provider } from '../src/contracts.js';
import type { Proposal } from '../src/interpret.js';
import { LocalModelLimit } from '../src/providers.js';
import { historyPlan, historyProposal, verifyHistory } from '../src/client/history/plan.js';
import { makePlan, recordAttendance } from '../src/domain/plan.js';
import { prepare as createProposals } from '../src/domain/proposals.js';

function lines(count: number) {
  const records = Array.from({ length: count }, (_, i) => ({
    author: i % 2 ? 'Speaker' : 'Host',
    text: 'Nothing to report.',
    nativeId: String(i),
    at: new Date(Date.UTC(2026, 6, 1, 9, i, 0)).toISOString(),
    parent: undefined as string | undefined,
  }));
  records[0]!.text = 'Who needs a van?';
  Object.assign(records[1]!, { text: 'Count me in', parent: '0', author: 'Speaker' });
  Object.assign(records.at(-1)!, { text: 'Cancel mine', parent: '0', author: 'Speaker' });
  return prepare([{ platform: 'whatsapp', records, warnings: [] }]);
}
type Input = Array<{ id: string; text: string; parent?: string }>;
const group = 'test-group';
const approve = (value: Draft) => ({ group, approval: previewHistory(value, group).review });
function model(fn?: (data: Input, req: ModelRequest) => Proposal | void) {
  const calls: Input[] = [];
  const provider: Provider = {
    name: 'ollama',
    model: 'fixture',
    async complete(req) {
      const usage = { input: 10, output: 5 },
        model = 'fixture';
      if (!req.history.length)
        return { text: '', model, usage, calls: [{ id: 'call', name: 'retrieve_evidence', args: {} }] };
      const data = JSON.parse(req.history[0]!.outputs[0]!);
      const rows: Input = Array.isArray(data)
        ? data.map((r) => ({ id: r.id, text: r.text, parent: r.replyTo?.id }))
        : (data.target ?? []).map((r: string[]) => ({ id: r[0], text: r[3], parent: r[2] }));
      calls.push(rows);
      const reply = fn?.(rows, req);
      const activities = rows
        .filter((r) => r.text.includes('needs a van'))
        .map((r) => ({ id: r.id, label: 'Very sensitive title' }));
      const updates = rows
        .filter((r) => r.parent && r.parent !== '?' && /^(Cancel mine|Count me in)$/.test(r.text))
        .map((r) => ({
          id: r.id,
          activityId: r.parent,
          status: r.text === 'Cancel mine' ? 'cancelled' : 'confirmed',
          guests: 0,
        }));
      return { text: JSON.stringify(reply ?? { activities, updates }), calls: [], model, usage };
    },
  };
  return { provider, calls };
}
const empty = { activities: [], updates: [] };

test.each([true, false])(
  'anonymous poll totals cannot invalidate or contaminate a checkpoint (poll is an invitation: %s)',
  async (invitation) => {
    const draft = prepare([
      {
        platform: 'whatsapp',
        warnings: [],
        records: [
          { author: 'Host', text: 'Who wants to cycle on Friday?', nativeId: 'a' },
          {
            author: 'Host',
            text: 'POLL:\nSunday ride\nOPTION: Going (3 votes)\nOPTION: Maybe (1 vote)',
            nativeId: 'b',
          },
          { author: 'Rider', text: 'Count me in', nativeId: 'c', parent: invitation ? 'b' : 'a' },
        ],
      },
    ]);
    const runner = model(([friday, sunday, reply]) => ({
      activities: (invitation ? [friday!, sunday!] : [friday!]).map(({ id }) => ({ id, label: 'Ride' })),
      updates: [
        { id: sunday!.id, activityId: friday!.id, status: 'confirmed', guests: 3 },
        { id: sunday!.id, activityId: invitation ? sunday!.id : friday!.id, status: 'confirmed', guests: 1 },
        { id: reply!.id, activityId: reply!.parent!, status: 'confirmed', guests: 0 },
      ],
    }));
    const cache = memoryCheckpoints();
    const write = cache.write;
    cache.write = (id, value) => {
      if (value.kind === 'done') {
        const poll = value.updates.filter((u) => u.id === 'm002');
        expect(poll).toEqual(
          invitation ? [] : [{ id: 'm002', activityId: null, status: 'unclear', guests: 0 }],
        );
      }
      write(id, value);
    };
    const log: HistoryDiagnostic[] = [];
    const opts = {
      ...approve(draft),
      provider: runner.provider,
      cache,
      diagnostic: (d: HistoryDiagnostic) => log.push(d),
    };
    const result = await analyzeHistory(draft, opts);
    expect(result.progress.processed).toBe(3);
    expect(result.activities.map((a) => a.confirmedSpeakers)).toEqual(invitation ? [0, 1] : [1]);
    expect(result.activities.flatMap((a) => a.people)).toMatchObject([{ speaker: 'u2', pendingGuests: 0 }]);
    expect(result.questions).toEqual([{ row: 'r2', speaker: 'u1', reason: 'missing_link' }]);
    expect(log[0]!.spans.find((s) => s.operation === 'detect_conflicts')!.counts.poll_updates_rejected).toBe(
      2,
    );
    const replay = await analyzeHistory(draft, opts);
    expect(replay.fingerprint).toBe(result.fingerprint);
    expect(replay.progress).toMatchObject({ attempts: 0, reused: 1 });
    expect(runner.calls).toHaveLength(1);
  },
);

test('a valid long export post keeps the sender and all lines without expanding the public API', async () => {
  const post = Array.from({ length: 151 }, (_, i) => 'Row ' + i + ' for the outing').join('\n');
  const source = parseSource('26/12/26, 10:00 - Celia: Who needs a van?\n26/12/26, 10:02 - Jules: ' + post);
  const draft = prepare([source]);
  expect(draft.messages).toHaveLength(2);
  expect(draft.messages[1]).toMatchObject({ sender: 'u2', text: post, status: 'include' });
  expect(preview(draft).blocked.join(' ')).toContain('1,200');
  const runner = model(() => ({
    activities: [{ id: 'm001', label: 'Van' }],
    updates: [{ id: 'm002', activityId: 'm001', status: 'confirmed', guests: 40 }],
  }));
  const replay = await analyzeHistory(draft, { ...approve(draft), provider: runner.provider });
  expect(runner.calls[0]?.[1]?.text).toBe(post);
  expect(replay.selected).toBe(2);
  expect(replay.activities[0]?.people).toEqual([]);
  expect(replay.questions).toContainEqual({ row: 'r2', speaker: 'u2', reason: 'long_post' });
});

test('a record over the byte limit is explicitly held for review, with no silent clipping', () => {
  const d = lines(3);
  d.messages[1]!.text = 'मंगलवार '.repeat(560);
  expect(previewHistory(d, group).blocked).toEqual(['r2']);
});

test.each([17708, 20000])(
  'the application actually sends all %d targets to the bounded model and reconciles a distant cancellation',
  async (count) => {
    const draft = lines(count);
    const runner = model();
    const result = await analyzeHistory(draft, { ...approve(draft), provider: runner.provider });
    expect(result.progress.processed).toBe(count);
    expect(result.progress.batches).toBeGreaterThan(90);
    expect(result.progress.spans).toBeGreaterThanOrEqual(result.progress.batches * 6);
    expect(result.traces).toHaveLength(result.progress.batches);
    expect(new Set(result.traces).size).toBe(result.traces.length);
    expect(result.activities).toEqual([
      {
        id: 'r1',
        confirmedSpeakers: 0,
        pendingGuests: 0,
        people: [
          { speaker: 'u2', status: 'cancelled', pendingGuests: 0, evidence: ['r1', 'r2', 'r' + count] },
        ],
      },
    ]);
    expect(result.questions).toEqual([]);
    expect(runner.calls.flat().some((r) => r.text === 'Cancel mine' && r.parent)).toBe(true);
    expect(Math.max(...runner.calls.map((rows) => rows.length))).toBeLessThanOrEqual(200);
    expect(JSON.stringify(result)).not.toMatch(/sensitive title|Cancel mine|Who needs|Nothing to report/i);
  },
  40000,
);

test('the local preview hides identities, links and long numbers, preserves source IDs, and excludes omitted rows', () => {
  const d = lines(7);
  d.messages[2]!.text =
    'Speaker with Host, call +91 90000 00000 or email sam@example.org see example.org/abc';
  d.messages[3]!.status = 'exclude';
  const view = previewHistory(d, group);
  expect(view).toMatchObject({ selected: 6, skipped: 1, blocked: [] });
  expect(JSON.stringify(view.rows)).not.toMatch(/Host|Speaker with|90000|example\.org|r4"/);
  expect(view.rows[2]?.text).toContain('[name]');
  expect(view.rows.at(-1)).toMatchObject({ id: 'r7', parent: 'r1' });
});

test('an unchecked, stale, cross-group or cloud selection never calls the model', async () => {
  const d = lines(5),
    runner = model(),
    opts = { ...approve(d), provider: runner.provider };
  await expect(analyzeHistory(d, { ...opts, approval: '' })).rejects.toThrow(/changed/);
  await expect(analyzeHistory(d, { ...opts, group: 'another' })).rejects.toThrow(/changed/);
  await expect(
    analyzeHistory(d, { ...opts, provider: { ...runner.provider, name: 'anthropic' } }),
  ).rejects.toThrow(/local/);
  d.messages[2]!.text = 'edited';
  await expect(analyzeHistory(d, opts)).rejects.toThrow(/changed/);
  d.messages[2]!.status = 'review';
  await expect(analyzeHistory(d, { ...opts, ...approve(d) })).rejects.toThrow(/blocked/);
  d.messages[2]!.status = 'exclude';
  d.sources[0]!.warnings.push('latest-messages-only');
  await expect(analyzeHistory(d, { ...opts, ...approve(d) })).rejects.toThrow(/omits/);
  d.sources.push({ id: 's2', platform: 'telegram', warnings: [] });
  expect(() => previewHistory(d, group)).toThrow(/one group/);
  expect(runner.calls).toEqual([]);
});

test('cached history resumes safely and keeps the same IDs after a transport failure', async () => {
  const d = lines(515),
    cache = memoryCheckpoints();
  let calls = 0;
  const offline = model(() => {
    if (++calls > 1) throw Error('Ollama request failed. Secret diagnostic');
    return;
  });
  await expect(analyzeHistory(d, { ...approve(d), provider: offline.provider, cache })).rejects.toThrow(
    /incomplete/,
  );
  const live = model();
  const result = await analyzeHistory(d, { ...approve(d), provider: live.provider, cache });
  expect(result.progress.reused).toBe(1);
  expect(result.progress.processed).toBe(515);
  const replay = await analyzeHistory(d, { ...approve(d), provider: live.provider, cache });
  expect(replay.fingerprint).toBe(result.fingerprint);
  expect(replay.progress.attempts).toBe(0);
  d.messages[260]!.text = 'A change in the middle';
  const edit = await analyzeHistory(d, { ...approve(d), provider: live.provider, cache });
  expect(edit.progress.attempts).toBe(1);
  expect(edit.fingerprint).not.toBe(result.fingerprint);
  const cross = await analyzeHistory(d, {
    group: 'next',
    approval: previewHistory(d, 'next').review,
    provider: live.provider,
    cache,
  });
  expect(cross.progress.reused).toBe(0);
});

test('appending a message preserves whole earlier chunks while refreshing the tail and its parents', async () => {
  const d = lines(410),
    cache = memoryCheckpoints(),
    provider = model().provider;
  const original = await analyzeHistory(d, { ...approve(d), provider, cache });
  d.messages.push({ ...d.messages.at(-1)!, id: 'r411', text: 'Count me in' });
  const next = await analyzeHistory(d, { ...approve(d), provider, cache });
  expect(next.progress.reused).toBe(original.progress.batches - 1);
  expect(next.activities[0]?.people[0]).toMatchObject({
    status: 'confirmed',
    evidence: ['r1', 'r2', 'r410', 'r411'],
  });
});

test('clipped results are split, fully rechecked and reused with no duplicate coverage', async () => {
  const log: HistoryDiagnostic[] = [];
  const diagnostic = (attempt: HistoryDiagnostic) => log.push(attempt);
  const d = lines(150),
    cache = memoryCheckpoints(),
    runner = model((rows) => {
      if (rows.length > 48) throw new LocalModelLimit('context');
      return;
    });
  const out = await analyzeHistory(d, { ...approve(d), provider: runner.provider, cache, diagnostic });
  expect(out.progress).toMatchObject({ processed: 150, failures: 3, batches: 4, issues: { context: 3 } });
  expect(out.activities[0]?.people[0]?.status).toBe('cancelled');
  expect(log.map((r) => r.outcome)).toEqual(['context', 'context', 'ok', 'ok', 'context', 'ok', 'ok']);
  expect(log.filter((r) => r.outcome === 'ok').map((r) => r.trace)).toEqual(out.traces);
  expect(log.filter((r) => r.pass === 'split')).toHaveLength(6);
  const repeat = await analyzeHistory(d, { ...approve(d), provider: runner.provider, cache, diagnostic });
  expect(repeat.progress).toMatchObject({ attempts: 0, reused: 4, processed: 150 });
  expect(log).toHaveLength(7);
});

test('private diagnostics retain failure and recovery timings without storing a prompt or an error string', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'history-diagnostics-'));
  try {
    const path = join(dir, 'diagnostics');
    const d = lines(6);
    const diagnostic = diagnosticWriter(dir);
    const failing = model(() => {
      throw Error('Ollama request failed. PRIVATE-CANARY');
    });
    await expect(
      analyzeHistory(d, { ...approve(d), provider: failing.provider, diagnostic }),
    ).rejects.toThrow(/incomplete/);
    const result = await analyzeHistory(d, { ...approve(d), provider: model().provider, diagnostic });
    expect(statSync(path).mode & 0o777).toBe(0o700);
    const files = readdirSync(path).map((f) => join(path, f));
    expect(files).toHaveLength(3);
    const records = files.map((file) => {
      expect(statSync(file).mode & 0o777).toBe(0o600);
      return safeRead(file) as HistoryDiagnostic;
    });
    expect(JSON.stringify(records)).not.toMatch(
      /PRIVATE-CANARY|Nothing to report|sensitive title|needs a van|Speaker|Ollama|fixture/,
    );
    expect(new Set(records.map((d) => d.trace)).size).toBe(3);
    const failures = records.filter((d) => d.outcome === 'provider');
    expect(failures.map((d) => d.retry).sort()).toEqual([false, true]);
    expect(failures.every((d) => d.spans.some((s) => s.operation === 'model' && s.status === 'error'))).toBe(
      true,
    );
    const record = records.find((d) => d.trace === result.traces[0]);
    expect(record).toMatchObject({ pass: 'initial', outcome: 'ok', targets: 6, flushed: true });
    expect(record?.spans).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          operation: 'agent',
          directChild: false,
          counts: expect.objectContaining({ coverage_input: 6, coverage_targets: 6 }),
        }),
        expect.objectContaining({
          operation: 'model',
          directChild: true,
          input: 10,
          output: 5,
          durationMs: expect.any(Number),
        }),
        expect.objectContaining({
          operation: 'retrieve_evidence',
          directChild: true,
          counts: { messages: 6, linked: 2 },
        }),
      ]),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('diagnostic serialization drops even unexpected free-form attributes, tools and trace identifiers', () => {
  const secret = 'PRIVATE-CANARY';
  const trace = {
    mode: 'local' as const,
    flushed: false,
    traceId: secret,
    spans: [
      {
        op: 'gen_ai.execute_tool',
        name: 'execute_tool ' + secret,
        status: 'ok' as const,
        durationMs: 12,
        spanId: 's',
        checks: { messages: secret, [secret]: 17, model_guests: 3, linked: -1, attempted: 5 },
      },
    ],
  };
  const options = { size: 6, depth: 0, retry: false, narrow: true, widened: false };
  const record = historyDiagnostic(trace, secret, options);
  expect(record).toMatchObject({
    pass: 'focused',
    trace: null,
    outcome: 'unknown',
    spans: [{ operation: 'other' }],
  });
  expect(record.spans[0]?.counts).toEqual({ model_guests: 3 });
  expect(JSON.stringify(record)).not.toContain(secret);
  expect(() => historyDiagnostic({ ...trace, mode: 'sentry' }, secret, options)).toThrow(/local/);
});

test('a timed-out attempt and the successful retry produce two trace receipts but only one target interval', async () => {
  const log: HistoryDiagnostic[] = [];
  const d = lines(6);
  let first = true;
  const runner = model(() => {
    if (first) {
      first = false;
      throw Error('Ollama timed out.');
    }
    return;
  });
  const out = await analyzeHistory(d, {
    ...approve(d),
    provider: runner.provider,
    diagnostic: (r) => log.push(r),
  });
  expect(out.progress).toMatchObject({ processed: 6, attempts: 2, failures: 1, issues: { timeout: 1 } });
  expect(log.map(({ outcome, retry }) => [outcome, retry])).toEqual([
    ['timeout', false],
    ['ok', true],
  ]);
  expect(out.traces).toEqual([log[1]!.trace]);
  expect(log[0]!.trace).not.toBe(log[1]!.trace);
  const report = verifyHistory(d, out, group).body;
  expect(summarizeHistoryTraces(log, report)).toMatchObject({
    attempts: 2,
    successful: 1,
    retries: 1,
    outcomes: { timeout: 1, ok: 1 },
    report: { verifiedMessages: 6, receipts: 1, withDiagnostics: 1, messagesWithDiagnostics: 6 },
  });
});

test('a stale grant aborts after inference, before saving the result or sending another batch', async () => {
  const d = lines(400),
    cache = memoryCheckpoints();
  let valid = true;
  const log: HistoryDiagnostic[] = [];
  const runner = model(() => {
    valid = false;
    return empty;
  });
  await expect(
    analyzeHistory(d, {
      ...approve(d),
      provider: runner.provider,
      cache,
      current: () => valid,
      diagnostic: (r) => log.push(r),
    }),
  ).rejects.toThrow(/expired/);
  expect(log).toHaveLength(0);
  expect(runner.calls).toHaveLength(1);
  const again = await analyzeHistory(d, { ...approve(d), provider: model().provider, cache });
  expect(again.progress.reused).toBe(0);
});

test('an independent reread recovers an omitted signup, while an incompatible answer is never silently applied', async () => {
  const d = lines(41);
  Object.assign(d.messages[0]!, { text: 'Who is joining tennis?' });
  Object.assign(d.messages[1]!, { text: 'In', replyTo: null });
  Object.assign(d.messages[2]!, { text: 'Out', replyTo: null });
  d.messages.at(-1)!.text = 'Thanks';
  d.messages.at(-1)!.replyTo = null;
  const reread: Proposal = {
    activities: [{ id: 'm001', label: 'Tennis' }],
    updates: [{ id: 'm002', activityId: 'm001', status: 'confirmed', guests: 0 }],
  };
  const out = await analyzeHistory(d, {
    ...approve(d),
    provider: model((rows) => (rows.length === 2 ? reread : empty)).provider,
  });
  expect(out.progress.focused).toBe(1);
  expect(out.activities[0]).toMatchObject({ id: 'r1', confirmedSpeakers: 1 });
  const conflicting = await analyzeHistory(d, {
    ...approve(d),
    provider: model((rows) =>
      rows.length === 2
        ? reread
        : {
            activities: [],
            updates: [{ id: 'm002', activityId: 'm001', status: 'cancelled', guests: 0 }],
          },
    ).provider,
  });
  expect(conflicting.questions).toContainEqual({ row: 'r2', speaker: 'u2', reason: 'conflicting_reread' });
});

test('a private checkpoint rejects tampering and never persists chat text, authors, prompts or model labels', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'history-test-'));
  try {
    const d = lines(6),
      cache = checkpoints(dir),
      provider = model().provider;
    await analyzeHistory(d, { ...approve(d), provider, cache });
    const names = readdirSync(dir);
    expect(names).toHaveLength(1);
    const file = join(dir, names[0]!);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const s = readFileSync(file, 'utf8');
    expect(s).not.toMatch(/Count me in|Speaker|Host|sensitive title|needs a van|Cancel mine/);
    expect((await analyzeHistory(d, { ...approve(d), provider, cache })).progress.attempts).toBe(0);
    writeFileSync(file, s.replace('cancelled', 'confirmed'));
    await expect(analyzeHistory(d, { ...approve(d), provider, cache })).rejects.toThrow(/integrity/);
    const link = join(dir, 'link');
    symlinkSync(file, link);
    expect(() => safeRead(link)).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a quote whose parent was deleted stays missing and no context row can cast a second vote', () => {
  const d = lines(380);
  d.messages[0]!.status = 'exclude';
  const src = stageHistory(d, group),
    part = segment(src, src.ranges.at(-1)!);
  expect(part.chat.messages.at(-1)?.replyTo).toBe('missing');
  expect(() => reconcile(src, [], [])).toThrow(/coverage/);
  const one = { targets: ['r2'], uncertain: [], activities: ['r3'], updates: [], trace: 'one' };
  expect(() => reconcile(src, [one], [])).toThrow(/context/);
  expect(() =>
    reconcile(
      src,
      [
        { ...one, activities: [] },
        { ...one, activities: [] },
      ],
      [],
    ),
  ).toThrow(/receipt/);
});

test('missing context across an oversized chain is visible in review, never silently joined to a closer thread', () => {
  const d = lines(250);
  for (let i = 1; i < 249; i++) d.messages[i]!.replyTo = 'r' + i;
  const src = stageHistory(d, group);
  const part = segment(src, src.ranges.at(-1)!);
  expect(part.uncertain.has('r249')).toBe(true);
  expect(part.chat.messages.length).toBeLessThanOrEqual(200);
});

test('local evidence yields a review-only plan draft, then a single attributed proposal for an existing plan', async () => {
  const draft = lines(5);
  const result = await analyzeHistory(draft, { ...approve(draft), provider: model().provider });
  const input = historyPlan(draft, result, {
    group,
    report: result.fingerprint,
    title: 'Evening plan',
    participants: { u2: { id: 'guest', name: 'Chosen display name' } },
    activities: { r1: { id: 'ride', title: 'Van' } },
  });
  expect(JSON.stringify(input)).not.toMatch(/Speaker|Host|Count me in|cancelled|trace|email/);
  const state = makePlan('trip', input);
  expect(state.activities.ride?.attendance).toEqual({});
  recordAttendance(state, 'ride', 'guest', 'confirmed', 'organizer', []);
  const decision = {
    group,
    report: result.fingerprint,
    planId: state.id,
    revision: state.revision,
    invitation: 'r1',
    speaker: 'u2',
    last: 'r5',
    after: 'cancelled',
    activity: 'ride',
    person: 'guest',
    approve: true,
  };
  const build = (overrides: object = {}) =>
    historyProposal(draft, result, { plan: state }, { ...decision, ...overrides });
  const first = build(),
    retry = build();
  expect(first).toEqual(retry);
  expect(first.request.changes).toEqual([
    { kind: 'attendance', activity: 'ride', person: 'guest', after: 'cancelled' },
  ]);
  expect(first.request.proof).toHaveLength(3);
  expect(first.request.proof[1]?.parent).toEqual(first.request.proof[0]?.ref);
  expect(JSON.stringify(first)).not.toMatch(/Speaker|Host|Count me in|Cancel mine|sensitive title/);
  expect(state.proposals).toEqual([]);
  for (const change of [
    { revision: 9 },
    { approve: false },
    { planId: 'other' },
    { last: 'r2' },
    { after: 'confirmed' },
    { speaker: 'u1' },
    { group: 'other' },
  ])
    expect(() => build(change)).toThrow();
  createProposals(state, first.request, () => 'pending');
  expect(state.activities.ride?.attendance.guest?.status).toBe('confirmed');
  expect(state.proposals[0]?.state).toBe('pending');
  const tampered = structuredClone(result);
  tampered.activities[0]!.people[0]!.status = 'confirmed';
  expect(() => historyProposal(draft, tampered, state, decision)).toThrow();
  draft.messages[4]!.text = 'Changed after review';
  expect(() => build()).toThrow();
});

test('higher guest counts are pending and cannot become automatic seats or a share increase', async () => {
  const d = lines(3);
  d.messages[1]!.text = 'I am in with two friends';
  d.messages[2]!.text = 'Thanks';
  const runner = model(() => ({
    activities: [{ id: 'm001', label: 'Van' }],
    updates: [{ id: 'm002', activityId: 'm001', status: 'confirmed', guests: 2 }],
  }));
  const report = await analyzeHistory(d, { ...approve(d), provider: runner.provider });
  expect(report.activities[0]).toMatchObject({ confirmedSpeakers: 1, pendingGuests: 2 });
  const state = makePlan('trip', {
    title: 'Test',
    participants: [{ id: 'guest', name: 'G' }],
    activities: [{ id: 'ride', title: 'Van' }],
  });
  expect(() =>
    historyProposal(d, report, state, {
      group,
      report: report.fingerprint,
      planId: 'trip',
      revision: 1,
      invitation: 'r1',
      speaker: 'u2',
      last: 'r2',
      after: 'confirmed',
      activity: 'ride',
      person: 'guest',
      approve: true,
    }),
  ).toThrow(/unverified/);
  expect(state.proposals).toEqual([]);
});

test('an old unrelated question does not veto a new thread, while open evidence and bad timestamps still block it', () => {
  function build(gap: number, parent: boolean, sameSpeaker: boolean, reversed = false) {
    const old = Date.UTC(2026, 6, 1);
    const draft = prepare([
      {
        platform: 'whatsapp',
        warnings: [],
        records: [
          {
            nativeId: '1',
            author: sameSpeaker ? 'Guest' : 'Third',
            text: 'Please review this',
            at: new Date(old).toISOString(),
          },
          {
            nativeId: '2',
            author: 'Host',
            text: 'Off topic',
            at: new Date(old + 2 * 60000).toISOString(),
          },
          {
            nativeId: '3',
            author: 'Host',
            text: 'Who needs a ride?',
            at: new Date(old + gap * 60000).toISOString(),
            ...(parent ? { parent: '1' } : {}),
          },
          {
            nativeId: '4',
            author: 'Guest',
            text: 'Yes',
            at: new Date(old + (gap + 1) * 60000).toISOString(),
            parent: '3',
          },
        ],
      },
    ]);
    // prepare sorts fully dated sources. Simulate a correction after import.
    if (reversed) draft.messages[1]!.at = new Date(old - 60000).toISOString();
    const src = stageHistory(draft, group);
    if (reversed) expect(src.rows[1]!.gap).toBe(-1);
    const raw = reconcile(
      src,
      [
        {
          targets: src.rows.map((m) => m.id),
          uncertain: ['r1'],
          activities: ['r3'],
          trace: 'a'.repeat(32),
          updates: [{ id: 'r4', activityId: 'r3', status: 'confirmed', guests: 0 }],
        },
      ],
      [],
    );
    expect(raw.questions).toContainEqual(expect.objectContaining({ row: 'r1' }));
    const report = {
      ...raw,
      mode: 'local',
      progress: { selected: 4, processed: 4 },
    };
    const state = makePlan('trip', {
      title: 'Test',
      participants: [{ id: 'guest', name: 'G' }],
      activities: [{ id: 'ride', title: 'Ride' }],
    });
    return historyProposal(draft, report, state, {
      group,
      report: report.fingerprint,
      planId: 'trip',
      revision: 1,
      invitation: 'r3',
      speaker: src.rows[3]!.speaker,
      last: 'r4',
      after: 'confirmed',
      activity: 'ride',
      person: 'guest',
      approve: true,
    });
  }
  expect(build(300, false, true).request.proof).toHaveLength(2);
  expect(() => build(40, false, true)).toThrow(/question/);
  expect(() => build(300, true, true)).toThrow(/question/);
  expect(() => build(300, true, false)).toThrow(/question/);
  expect(() => build(300, false, true, true)).toThrow(/question/);
});

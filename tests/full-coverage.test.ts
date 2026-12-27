import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { screen } from '../bench/screen.js';
import { signalChat } from '../bench/signals.js';
import { stageGroups } from '../bench/full-input.js';
import { prepare, parseSource } from '../src/client/imports/index.js';
import { audit, inventory, replay, keyFor } from '../bench/full-report.js';
import {
  attempt,
  attemptSignals,
  breaksFor,
  digest,
  makeChat,
  partition,
  plansFor,
  retryWindow,
  validReceipt,
  windowFor,
  type Receipt,
  type Row,
  type Window,
} from '../bench/full.js';
import type { ModelRequest, Provider } from '../src/contracts.js';
import { LocalModelLimit } from '../src/providers.js';
import { checkTrace } from '../src/score.js';

function rows(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    id: 'r' + (i * 3 + 1),
    speaker: 'private-actor-' + (i % 3),
    text: 'private-message-' + i,
    gap: i ? 1 : 0,
  }));
}

const bytes = (slice: Row[]) =>
  slice.reduce((sum, row) => sum + Buffer.byteLength(JSON.stringify(row.text)) + 24, 0);

test('the target intervals cover each source row once despite shared context and gaps in row IDs', () => {
  expect(partition([])).toEqual([]);
  expect(partition(rows(1))).toEqual([{ left: 0, start: 0, end: 1, right: 1 }]);
  const source = rows(712);
  for (const [i, row] of source.entries()) {
    if (i % 17 === 0) row.text = '📚'.repeat(300);
    if (i % 79 === 0) row.gap = 720;
  }
  const windows = partition(source);
  expect(windows.length).toBeGreaterThan(4);
  expect(windows.flatMap((w) => source.slice(w.start, w.end))).toEqual(source);
  for (const { left, start, end, right } of windows) {
    expect(start).toBeGreaterThanOrEqual(left);
    expect(end).toBeLessThanOrEqual(right);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(source.length);
    expect(end - start).toBeGreaterThan(0);
    expect(end - start).toBeLessThanOrEqual(180);
    expect(start - left).toBeLessThanOrEqual(5);
    expect(right - end).toBeLessThanOrEqual(2);
    expect(bytes(source.slice(start, end))).toBeLessThanOrEqual(9200);
    expect(bytes(source.slice(left, start)) + bytes(source.slice(end, right))).toBeLessThanOrEqual(600);
  }
});

test('partition prefers a large late gap, and context stops at the gap on both sides', () => {
  const source = rows(300);
  expect(partition(source)[0]?.end).toBe(180);
  source[9]!.gap = 4000;
  source[147]!.gap = 120;
  source[151]!.gap = 600;
  expect(partition(source)).toEqual([
    { left: 0, start: 0, end: 151, right: 151 },
    { left: 151, start: 151, end: 300, right: 300 },
  ]);
  expect(windowFor(source, 30, 41)).toEqual({ left: 25, start: 30, end: 41, right: 43 });
  expect(windowFor(source, 30, 41, false)).toEqual({ left: 30, start: 30, end: 41, right: 41 });
});

test('split retries retain all target IDs even if the child windows include each other as context', () => {
  const source = rows(19);
  const first = windowFor(source, 0, 9);
  const second = windowFor(source, 9, source.length);
  expect(first.right).toBeGreaterThan(second.left);
  const targets = [first, second].flatMap((w) => {
    const chat = makeChat(source, w);
    return chat.messages.slice(w.start - w.left, w.end - w.left).map((m) => m.text);
  });
  expect(targets).toEqual(source.map((r) => r.text));
});

test('makeChat pseudonymizes consistently per window and omits raw identifiers and timing', () => {
  const source = rows(10);
  const chat = makeChat(source, windowFor(source, 2, 6, false));
  expect(chat.messages).toEqual(
    ['P1', 'P2', 'P3', 'P1'].map((author, i) => ({
      id: 'm00' + (i + 1),
      author,
      participantId: author,
      text: source[i + 2]!.text,
    })),
  );
  expect(digest(chat)).toBe(digest(JSON.parse(JSON.stringify(chat))));
  const before = digest(chat);
  source[3]!.text = 'changed';
  expect(digest(makeChat(source, windowFor(source, 2, 6, false)))).not.toBe(before);
  expect(() => makeChat(source, windowFor(source, 4, 4, false))).toThrow();
});

const activity = { id: 'm001', label: 'private-activity' };
const update = { id: 'm002', activityId: 'm001', status: 'confirmed', guests: 0 };
const blank = { activities: [], updates: [] };
function fixture(reply: unknown = blank, inspect?: (req: ModelRequest) => void): Provider {
  return {
    name: 'ollama',
    model: 'fixture',
    async complete(req) {
      const result = { model: 'fixture', usage: { input: 11, output: 3 } };
      if (!req.history.length) {
        return { ...result, text: '', calls: [{ id: 'lookup', name: 'retrieve_evidence', args: {} }] };
      }
      inspect?.(req);
      if (reply instanceof Error) throw reply;
      return { ...result, text: typeof reply === 'string' ? reply : JSON.stringify(reply), calls: [] };
    },
  };
}
const sample = () => makeChat(rows(3), windowFor(rows(3), 0, 3));

test('a local attempt checks the exact short evidence, counts context separately and strips private labels', async () => {
  const chat = sample();
  const sent: unknown[] = [];
  const provider = fixture({ activities: [activity], updates: [update] }, (req) => {
    sent.push(JSON.parse(req.history[0]!.outputs[0]!));
  });
  const run = await attempt(chat, provider, 2);
  expect(sent).toEqual([chat.messages.map((m) => ({ id: m.id, text: m.text, speaker: m.author }))]);
  expect(run.ok).toBe(true);
  if (!run.ok) throw Error('Expected an accepted attempt');
  expect(run.proposal).toEqual({ activities: ['m001'], updates: [update] });
  expect(run.observed).toEqual({ counts: { m001: 1 }, people: ['m001 m002 confirmed'], review: [] });
  expect(run.trace).toMatchObject({ mode: 'local', flushed: true });
  expect(run.trace.spans.find((s) => s.op === 'gen_ai.invoke_agent')?.checks).toMatchObject({
    coverage_targets: 2,
    coverage_input: 3,
  });
  expect(run.trace.spans.find((s) => s.name === 'execute_tool retrieve_evidence')?.checks).toMatchObject({
    messages: 3,
  });
  expect(checkTrace(run.trace, run.usage)).toBe(true);
  expect(checkTrace(run.trace, { ...run.usage, output: 0 })).toBe(false);
  expect(JSON.stringify(run)).not.toContain('private-');
});

test('the long branch sends every compact evidence tuple including both context edges', async () => {
  const source = rows(110);
  const chat = makeChat(source, windowFor(source, 10, 106));
  const calls: unknown[] = [];
  const run = await attempt(
    chat,
    fixture(blank, (req) => calls.push(JSON.parse(req.history[0]!.outputs[0]!))),
    96,
  );
  expect(calls).toEqual([
    {
      before: [],
      after: [],
      target: chat.messages.map((m) => [m.id, m.author, null, m.text]),
    },
  ]);
  expect(run.ok).toBe(true);
  expect(run.trace.spans.find((s) => s.op === 'gen_ai.invoke_agent')?.checks).toMatchObject({
    coverage_targets: 96,
    coverage_input: 103,
    batches: 1,
  });
});

test.each(['text', 'speaker', 'id', 'omission', 'reorder', 'repeat'])(
  'a provider-side evidence mismatch (%s) cannot count as coverage',
  async (field) => {
    const provider = fixture(blank, (req) => {
      const outputs = req.history[0]!.outputs;
      const payload = JSON.parse(outputs[0]!);
      if (field === 'omission') payload.pop();
      else if (field === 'reorder') payload.reverse();
      else if (field === 'repeat') payload.push(payload[0]);
      else payload[1][field] = 'private-corrupt';
      outputs[0] = JSON.stringify(payload);
    });
    const run = await attempt(sample(), provider, 3);
    expect(run.ok).toBe(false);
    expect(JSON.stringify(run)).not.toContain('private-');
  },
);

test.each([
  ['schema', 'private-malformed-json'],
  ['activity', { activities: [{ ...activity, id: 'invented' }], updates: [] }],
  ['evidence', { activities: [activity], updates: [{ ...update, id: 'invented' }] }],
  ['unknown_ref', { activities: [activity], updates: [{ ...update, activityId: 'invented' }] }],
] as const)('rejects invalid model output with a sanitized %s issue', async (issue, response) => {
  const run = await attempt(sample(), fixture(response), 3);
  expect(run).toMatchObject({ ok: false, issue, trace: { mode: 'local', flushed: true } });
  expect(run).not.toHaveProperty('proposal');
  expect(JSON.stringify(run)).not.toMatch(/private-|invented/);
});

test('a row that the model repeats counts once', async () => {
  const run = await attempt(sample(), fixture({ activities: [activity], updates: [update, update] }), 3);
  const once = await attempt(sample(), fixture({ activities: [activity], updates: [update] }), 3);
  expect(run.ok && once.ok && run.proposal.updates).toEqual(once.ok && once.proposal.updates);
});

test.each([
  ['provider', new Error('Ollama private-error')],
  ['timeout', new Error('private-error timed out')],
  ['generation', new LocalModelLimit('generation')],
  ['context', new LocalModelLimit('context')],
] as const)(
  'a %s failure retains its local error trace and does not poison the next run',
  async (issue, error) => {
    const run = await attempt(sample(), fixture(error), 3);
    expect(run).toMatchObject({ ok: false, issue, trace: { mode: 'local', flushed: true } });
    expect(run.trace.spans.some((s) => s.op === 'gen_ai.chat' && s.status === 'error')).toBe(true);
    expect(JSON.stringify(run)).not.toContain('private-');
    const retry = await attempt(sample(), fixture(), 3);
    expect(retry.ok).toBe(true);
    expect(retry.trace.traceId).not.toBe(run.trace.traceId);
  },
);

test('nonlocal providers are rejected before model invocation', async () => {
  let called = false;
  const cloud: Provider = {
    ...fixture(),
    name: 'anthropic',
    async complete() {
      called = true;
      throw Error('Must not reach the model');
    },
  };
  await expect(attempt(sample(), cloud, 3)).rejects.toThrow('Local model required');
  expect(called).toBe(false);
});

const manifestFor = (source: Row[]) => ({
  id: 'W01',
  total: source.length,
  sourceIds: source.map((row) => row.id),
  inputDigest: digest(source),
});

test('an inventory must cover unique groups and ordered, unique source IDs, with a matching content digest', () => {
  const source = rows(3);
  const group = manifestFor(source);
  const work = { W01: source };
  expect(plansFor(work, [group])[0]?.rows).toEqual(source);
  expect(() => plansFor(work, [{ ...group, sourceIds: group.sourceIds.slice().reverse() }])).toThrow();
  expect(() => plansFor(work, [{ ...group, sourceIds: [...group.sourceIds, 'r55'] }])).toThrow();
  expect(() => plansFor({ W01: source.slice().reverse() }, [group])).toThrow();
  expect(() => plansFor({ ...work, W02: source }, [group])).toThrow();
  expect(() => plansFor({ ...work, W02: source }, [group, group])).toThrow();
  const repeated = [...source, source[0]!];
  expect(() => plansFor({ W01: repeated }, [manifestFor(repeated)])).toThrow();
  const edited = source.map((row) => ({ ...row, text: 'altered' }));
  expect(() => plansFor({ W01: edited }, [group])).toThrow();
});

test('retry context respects time gaps, reach and a shared UTF-8 budget on both sides', () => {
  const source = rows(13);
  expect(retryWindow(source, 5, 6, 0)).toEqual({ start: 5, end: 6, left: 5, right: 6 });
  expect(retryWindow(source, 5, 6, 2)).toEqual({ start: 5, end: 6, left: 3, right: 8 });
  source[3]!.gap = 181;
  source[9]!.gap = 181;
  expect(retryWindow(source, 5, 6, 15)).toEqual({ start: 5, end: 6, left: 3, right: 9 });
  source[4]!.text = '📚'.repeat(760);
  expect(retryWindow(source, 5, 6, 5)).toEqual({ start: 5, end: 6, left: 5, right: 9 });
  for (const row of source) row.text = '📚'.repeat(320);
  const w = retryWindow(source, 5, 6, 15);
  expect(bytes(source.slice(w.left, w.start)) + bytes(source.slice(w.end, w.right))).toBeLessThanOrEqual(
    3000,
  );
  expect(w).toEqual({ start: 5, end: 6, left: 4, right: 7 });
});

// Inventory validates the recorded model name. The provider is entirely scripted.
const model = 'qwen3.5:4b';
async function receipt(source: Row[], w: Window, response: unknown = blank): Promise<Receipt> {
  const chat = makeChat(source, w);
  const result = await attempt(chat, { ...fixture(response), model }, w.end - w.start);
  return { ...w, id: 'W01', sha: digest(chat), ...result };
}

test('a successful checkpoint is tied to its group, model, source digest, window, target counts and trace', async () => {
  const source = rows(6);
  const w = retryWindow(source, 2, 4, 1);
  const r = await receipt(source, w);
  if (!r.ok) throw Error('Expected a synthetic success');
  const valid = (candidate: Receipt) => validReceipt(candidate, model, 'W01', w, r.sha);
  expect(valid(r)).toBe(true);
  expect(validReceipt(r, 'other-model', 'W01', w, r.sha)).toBe(false);
  expect(valid({ ...r, id: 'W02' })).toBe(false);
  expect(valid({ ...r, sha: digest('edited') })).toBe(false);
  for (const key of ['left', 'right', 'start', 'end'] as const) {
    expect(valid({ ...r, [key]: r[key] + 1 })).toBe(false);
  }
  expect(valid({ ...r, trace: { ...r.trace, mode: 'sentry' } })).toBe(false);
  expect(valid({ ...r, trace: { ...r.trace, flushed: false } })).toBe(false);
  expect(valid({ ...r, usage: { ...r.usage, output: r.usage.output + 1 } })).toBe(false);
  for (const key of ['coverage_targets', 'coverage_input', 'messages']) {
    const bad = structuredClone(r);
    const checks = bad.trace.spans.find((s) => s.checks?.[key] !== undefined)!.checks!;
    checks[key] = 999;
    expect(valid(bad)).toBe(false);
  }
  const clipped = structuredClone(r);
  const usage = clipped.trace.spans.find((s) => s.op === 'gen_ai.chat')!.usage!;
  clipped.usage.input += 6656 - usage.input;
  usage.input = 6656;
  expect(valid(clipped)).toBe(false);
});

async function withInventory(
  work: (dir: string, source: Row[], save: (key: string, r: Receipt) => void) => Promise<void>,
) {
  const dir = mkdtempSync(join(tmpdir(), 'whos-in-synthetic-coverage-'));
  try {
    const source = rows(3);
    const write = (key: string, value: unknown) =>
      writeFileSync(join(dir, key + '.json'), JSON.stringify(value), { flag: 'wx', mode: 0o600 });
    mkdirSync(join(dir, 'attempts'), { mode: 0o700 });
    write('work', { W01: source });
    write('inventory', [manifestFor(source)]);
    await work(dir, source, (key, r) => write('attempts/' + keyFor(r.id, r) + '-try' + key.charCodeAt(0), r));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('a failed singleton remains missing until its own retry succeeds, even if it appears as context', async () => {
  await withInventory(async (dir, source, save) => {
    save('a', await receipt(source, windowFor(source, 0, 1)));
    save('b', await receipt(source, windowFor(source, 2, 3)));
    save('c', await receipt(source, windowFor(source, 1, 2, false), new LocalModelLimit('context')));
    const partial = inventory(dir);
    expect(partial.summary).toMatchObject({ covered: 2, total: 3, failures: { context: 1 }, traces: 3 });
    expect(partial.singles).toMatchObject([{ id: 'W01', index: 1 }]);
    const restored = await receipt(source, retryWindow(source, 1, 2, 3), {
      activities: [activity],
      updates: [update],
    });
    save('d', restored);
    const done = inventory(dir);
    expect(done.singles).toEqual([]);
    expect(done.summary).toMatchObject({
      totals: [{ id: 'W01', covered: 3, total: 3 }],
      covered: 3,
      total: 3,
      failures: { context: 1 },
      traces: 4,
    });
    expect(done.successes).toHaveLength(3);
    const retry = done.successes.find((r) => r.start === 1)!;
    expect(replay(source, retry)).toEqual(retry.observed);
    expect(retry.observed.people).toEqual(['m001 m002 confirmed']);
    expect(audit(done)).toMatchObject({
      covered: 3,
      total: 3,
      after: { confirmed: 1, guests: 0 },
      changes: 0,
    });
  });
});

test('independent successful traces cannot both claim a target row', async () => {
  await withInventory(async (dir, source, save) => {
    save('a', await receipt(source, windowFor(source, 0, 2)));
    save('b', await receipt(source, windowFor(source, 1, 3)));
    expect(() => inventory(dir)).toThrow('Duplicate target');
  });
});

test('the audit accepts a host who answers in the invitation, and a message about somebody else', async () => {
  const source: Row[] = [
    { id: 'r1', speaker: 'asha', text: 'I am going to the movie on Saturday, who wants to join?', gap: 0 },
    { id: 'r2', speaker: 'dev', text: 'I am in', gap: 1 },
    { id: 'r3', speaker: 'asha', text: "P2 can't make it, he has fever", gap: 60 },
  ];
  const dir = mkdtempSync(join(tmpdir(), 'whos-in-synthetic-coverage-'));
  try {
    const write = (key: string, value: unknown) =>
      writeFileSync(join(dir, key + '.json'), JSON.stringify(value), { flag: 'wx', mode: 0o600 });
    mkdirSync(join(dir, 'attempts'), { mode: 0o700 });
    write('work', { W01: source });
    write('inventory', [manifestFor(source)]);
    const yes = (id: string) => ({ id, activityId: 'm001', status: 'confirmed', guests: 0 });
    const r = await receipt(source, windowFor(source, 0, 3), { activities: [activity], updates: [yes('m001'), yes('m002')] });
    if (!r.ok) throw Error('Expected a synthetic success');
    expect(r.observed.people).toContain('m001 m001 confirmed');
    expect(r.observed.review.join()).not.toContain('wrong-speaker');
    write('attempts/' + keyFor(r.id, r) + '-try1', r);
    expect(audit(inventory(dir)).before).toMatchObject({ activities: 1, confirmed: 2 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a trace cannot be reused to claim disjoint intervals, even with identical input windows', async () => {
  await withInventory(async (dir, source, save) => {
    const first = await receipt(source, windowFor(source, 0, 1));
    save('a', first);
    save('b', { ...first, start: 1, end: 2 });
    expect(() => inventory(dir)).toThrow('Invalid checkpoint');
  });
});

test('category diagnostics rebuild identifiers and never expose original text, including on follow-up reads', async () => {
  const chat = {
    messages: [
      {
        id: 'marker123',
        participantId: 'sensitive-1',
        author: 'sensitive-2',
        text: 'SENSITIVE-3 1234567890 https://example.org Who wants to join a game?',
      },
      { id: 'marker456', participantId: 'sensitive-4', author: 'sensitive-5', text: "I'm in" },
    ],
  };
  const seen: string[] = [];
  const provider = {
    ...fixture(blank, (req) => {
      seen.push(JSON.stringify(req));
    }),
    name: 'anthropic' as const,
  };
  const result = await attemptSignals(chat, provider, 2);
  expect(result.ok).toBe(true);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.join(' ')).not.toMatch(
    /sensitive-|marker123|marker456|1234567890|example\.org|Who wants to join a game/i,
  );
  expect(signalChat(chat).messages.map((m) => m.text)).toEqual([
    'ask ask-group attend want game',
    'opt-in self',
  ]);
  expect(JSON.stringify(result)).not.toMatch(/sensitive-|1234567890|example\.org/i);
});
test('the local screen counts repeated text once per unique source, never in another group by mistake', async () => {
  const source = rows(4);
  const res = await screen(
    new Map([
      ['W01', source],
      ['W02', source],
    ]),
  );
  expect(res.total).toBe(8);
  expect(new Set(res.results.map((r) => r.trace.traceId)).size).toBe(2);
  expect(res.results.map((r) => r.labels.length)).toEqual([4, 4]);
  expect(JSON.stringify(res)).not.toContain(source[0]!.text);
  await expect(screen(new Map([['W01', [source[0]!, source[0]!]]]))).rejects.toThrow('Repeated source');
});
test('staging a single group retains repeated sources but removes contact details and exact dates', () => {
  const raw =
    '25/12/26, 9:30 am - Alex: Come to dinner? Call 1234567890\n25/12/26, 9:31 am - Sam: In\n25/12/26, 9:32 am - Sam: In';
  const draft = prepare([parseSource(raw, { format: 'whatsapp', dateOrder: 'dmy' })]);
  const { groups, manifest } = stageGroups({ W01: draft });
  expect(groups.W01!.map((r) => r.gap)).toEqual([0, 1, 1]);
  expect(JSON.stringify(groups)).not.toMatch(/Alex|Sam|1234567890|25\/12|2026/);
  expect(plansFor(groups, manifest)[0]?.rows.length).toBe(3);
  expect(() => stageGroups({ bad: draft })).toThrow('group alias');
});

test.each([-2, 181, 1599])(
  'a break of %d minutes blocks unthreaded guesses even on adjacent rows',
  async (gap) => {
    const source = rows(4);
    source[1]!.text = 'Who needs the cab?';
    source[2]!.text = 'In';
    source[2]!.gap = gap;
    const w = windowFor(source, 1, 4, false);
    const chat = makeChat(source, w);
    const breaks = breaksFor(source, w);
    expect([...breaks]).toEqual(['m002']);
    const provider = fixture({ activities: [activity], updates: [update] }, (req) => {
      expect(JSON.stringify(req.history)).not.toContain('"gap"');
    });
    const response = await attempt(chat, provider, 3, breaks);
    if (!response.ok) throw Error('expected a successful attempt');
    expect(response.observed.people).toEqual([]);
    expect(response.observed.review).toContain('m002 missing_link');
    expect(response.trace.spans[0]?.checks?.temporal_breaks).toBe(1);
    source[2]!.text = 'I am in for the cab';
    const named = await receipt(source, w, { activities: [activity], updates: [update] });
    if (!named.ok) throw Error('expected a successful attempt');
    expect(replay(source, named).people).toEqual(['m001 m002 confirmed']);
  },
);

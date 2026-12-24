import { test, expect, vi } from 'vitest';
import type { Provider } from '../src/contracts.js';
import { importCases } from '../scripts/import-cases.js';
import { changeOfStay } from '../src/domain/changes.js';
import { analyze } from '../src/server/analysis.js';
import { goa, addActivity } from '../src/domain/plan.js';
import { buildRequest } from '../src/client/imports/request.js';
import { prepare, parseSource } from '../src/client/imports/index.js';
import { createApi } from '../src/server/api.js';
import { database } from '../src/server/db.js';
import { token } from '../src/server/auth.js';

function offline(): Provider {
  return {
    name: 'ollama',
    model: 'fixture',
    complete: vi.fn(async (req) => ({
      usage: { input: 10, output: 20 },
      model: 'fixture',
      text: req.history.length ? JSON.stringify({ activities: [], updates: [] }) : '',
      calls: req.history.length ? [] : [{ name: 'retrieve_evidence', id: 'tool1', args: {} }],
    })),
  };
}
test('reviewed Instagram follow-up and WhatsApp/OCR overlap reach the database once', async () => {
  const model = offline();
  await importCases(model);
  expect(model.complete).toHaveBeenCalledTimes(6);
}, 30000);

test('a standalone correction must identify two existing stays and no other activity', () => {
  const plan = goa('trip');
  const check = (text: string, replyTo?: string) =>
    changeOfStay(plan, { messages: [{ id: 'a', author: 'P1', text, replyTo }] }, { P1: 'aman' });
  const output = check('Friday nahi, Saturday aaunga');
  expect(output.changes).toEqual([
    { kind: 'attendance', activity: 'fri', person: 'aman', after: 'cancelled' },
  ]);
  expect(output.sources).toEqual(['a']);
  for (const statement of [
    'If Friday nahi, Saturday aaunga',
    'Friday nahi, Saturday aaunga?',
    'Someone said Friday nahi, Saturday aaunga',
    'Only staying Friday night now?',
    'Monday nahi, Saturday aaunga',
    'Friday nahi, Friday aaunga',
  ])
    expect(check(statement).changes).toEqual([]);
  expect(check('Only staying Saturday night now', 'partial').changes).toEqual([]);
  addActivity(plan, { id: 'confusing', title: 'Friday hotel at the station' });
  plan.activities.confusing!.attendance.aman = { actor: 'organizer', status: 'confirmed', sources: [] };
  expect(check('Only staying Saturday night now')).toMatchObject({ changes: [], review: ['a'] });
});

test('the analysis request carries only selected source data, never a sender label or private mapping', async () => {
  const plan = goa('trip'),
    model = offline();
  const draft = prepare([
    parseSource('PrivateSurname: Friday nahi, Saturday aaunga\nOtherName: EXCLUDED_CONTENT', {
      format: 'paste',
    }),
  ]);
  const options = { batch: 'test', rows: ['r1'], approved: { u1: 'aman' } };
  expect(buildRequest(draft, plan, { ...options, approve: false }).request).toBeUndefined();
  const { request } = buildRequest(draft, plan, { ...options, approve: true });
  expect(JSON.stringify(request)).not.toMatch(/PrivateSurname|OtherName|EXCLUDED_CONTENT|draftId|u1/);
  expect(() => analyze(goa('other'), request, model)).toThrow('wrong_plan');
  expect(() => analyze(plan, { ...request, people: { P2: 'aman' } }, model)).toThrow('review_source_mapping');
  expect(model.complete).not.toHaveBeenCalled();
  const out = await analyze(plan, request, model);
  expect(out.citations).toEqual([
    { sources: ['m001'], proof: [{ ref: 'test_r1', app: 'paste', batch: 'test' }] },
  ]);
  expect(out.preview?.items).toHaveLength(2);
  expect(JSON.stringify(vi.mocked(model.complete).mock.calls)).not.toMatch(
    /PrivateSurname|OtherName|EXCLUDED_CONTENT|test_r1|aman|instagram/,
  );
});
test('duplicate and changed proof, currency and rollback checks preserve pending receipts', async () => {
  const db = await database();
  try {
    const api = createApi(db, { secret: token() });
    const data = (await api({ method: 'POST', path: '/api/demos' })).data as { id: string; token: string };
    const req = (path: string, body?: object) =>
      api({
        method: body ? 'POST' : 'GET',
        path: '/api/plans/' + data.id + path,
        bearer: data.token,
        operation: token(),
        body,
      });
    const input = {
      revision: 1,
      id: 'x',
      expense: 'room',
      from: 'priya',
      to: 'rahul',
      amount: 120000,
      currency: 'INR',
      reviewed: true,
      proof: [
        { ref: 'w1', app: 'whatsapp' },
        { ref: 's1', app: 'screenshot' },
      ],
    };
    const before = await req('');
    for (const patch of [
      { currency: 'USD' },
      { reviewed: false },
      { amount: -10 },
      { proof: [input.proof[0], input.proof[0]] },
      { proof: [{ ref: 'x', parent: 'x', app: 'paste' }] },
      { proof: [{ ref: 'x', app: 'paste', text: 'private' }] },
    ]) {
      expect((await req('/import-payment', { ...input, ...patch })).status).toBeGreaterThanOrEqual(400);
      expect(await req('')).toEqual(before);
    }
    expect((await req('/import-payment', input)).status).toBe(200);
    const saved = await req('');
    const changed = {
      ...input,
      id: 'new',
      revision: 2,
      distinct: true,
      proof: [{ ref: 'w2', app: 'whatsapp' }, input.proof[1]],
    };
    expect((await req('/import-payment', changed)).status).toBe(409);
    expect(await req('')).toEqual(saved);
    expect((await req('/import-payment', { ...changed, proof: [{ ref: 'w1', app: 'paste' }] })).status).toBe(
      409,
    );
    expect(await req('')).toEqual(saved);
  } finally {
    await db.close();
  }
}, 30000);

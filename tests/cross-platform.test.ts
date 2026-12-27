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

test('a single self-reply is discarded, then the verified booking rule independently proposes one change',async()=>{
  const plan=goa('trip');
  const original=structuredClone(plan);
  const fixture=offline();
  // Reproduces the observed local model error. Even a conflicting
  // confirmation or an extra guest in that answer must have no effect.
  const known='m001';
  let anchor=known;
  const model:Provider={...fixture,async complete(req){
    const answer=await fixture.complete(req);
    if(req.history.length)answer.text=JSON.stringify({
      activities:[{id:anchor,label:'Friday'}],
      updates:[{id:known,activityId:anchor,status:'confirmed',guests:3}],
    });
    return answer;
  }};
  const input={revision:1,reviewed:true,people:{P1:'aman'},chat:{messages:[{id:known,author:'P1',text:'Friday nahi, Saturday hi aaunga'}]}};
  const out=await analyze(plan,input,model);
  expect(out.rejectedSelfReply).toBe(true);
  expect(out.roster.activities).toEqual([]);
  expect(out.changes).toEqual([{kind:'attendance',activity:'fri',person:'aman',after:'cancelled'}]);
  expect(out.preview?.items[1]?.item.required.slice().sort()).toEqual(['neha','priya','rahul']);
  expect(out.trace.spans.some(s=>s.checks?.rejected_self_reply===1)).toBe(true);
  expect(out.trace.spans.filter(s=>s.op==='gen_ai.chat')).toHaveLength(2);
  for(const body of [{...input,people:{}},{...input,chat:{messages:[{id:known,author:'P1',text:'If it works I can come'}]}}]){
    const unknown=await analyze(plan,body,model);
    expect(unknown.review).toContain(known);
    expect(unknown.changes).toEqual([]);
    expect(unknown.roster.activities).toEqual([]);
  }
  anchor='unseen';
  await expect(analyze(plan,input,model)).rejects.toThrow('analysis_failed_retry');
  expect(plan).toEqual(original);
});
test('standalone changes stop on a calendar conflict, invalid date or unconfirmed reschedule',()=>{
  const plan=goa('trip');
  const check=()=>changeOfStay(plan,{messages:[{id:'m1',author:'P1',text:'Friday nahi, Saturday hi aaunga'}]},{P1:'aman'});
  for(const date of ['2027-01-16','2027-02-31']){
    plan.activities.fri!.date=date;
    expect(check()).toMatchObject({review:['m1'],changes:[]});
  }
  plan.activities.fri!.date='2027-01-15';
  plan.activities.sat!.attendance.aman!.reconfirm=true;
  expect(check()).toMatchObject({review:['m1'],changes:[]});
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
    // "I paid Rahul ₹500 and Priya ₹300" is one message about two payments.
    const say = async (id: string, expense: string, to: string, amount: number, from = 'neha') => {
      const { revision } = ((await req('')).data as { plan: { revision: number } }).plan;
      const { status, data } = await req('/import-payment', {
        ...input, revision, id, expense, from, to, amount, proof: [{ ref: 'w9', app: 'whatsapp' }],
      });
      return status === 200 ? 'saved' : (data as { error: string }).error;
    };
    expect(await say('n1', 'room', 'rahul', 50000)).toBe('saved');
    expect(await say('n2', 'taxi', 'priya', 30000)).toBe('saved');
    expect(await say('n3', 'taxi', 'priya', 10000)).toBe('duplicate_payment');
    expect(await say('n4', 'taxi', 'priya', 10000, 'aman')).toBe('duplicate_payment');
    const { plan } = (await req('')).data as { plan: { paymentSources: object } };
    expect(plan.paymentSources).toMatchObject({ n2: ['w9'] });
  } finally {
    await db.close();
  }
}, 30000);

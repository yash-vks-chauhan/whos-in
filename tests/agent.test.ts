import { readFileSync } from 'node:fs';
import * as Sentry from '@sentry/node';
import { expect, test } from 'vitest';
import { execute } from '../src/agent.js';
import { chatSchema } from '../src/chat.js';
import type { Provider } from '../src/contracts.js';
import type { Proposal } from '../src/interpret.js';
import { checkTrace } from '../src/score.js';

function example(name: string) {
  return chatSchema.parse(JSON.parse(readFileSync(new URL('../examples/' + name + '.json', import.meta.url), 'utf8')));
}

const activities = [{ id: 'q1', label: 'Cab' }, { id: 'q2', label: 'Dinner' }];
function update(id: string, activityId: string, status: 'confirmed' | 'cancelled' = 'confirmed', guests = 0) {
  return { id, activityId, status, guests };
}

function scripted(final: Proposal | string, toolName = 'retrieve_evidence') {
  const envelopes: unknown[] = [];
  const outputs: string[] = [];
  const provider: Provider = {
    name: 'ollama',
    model: 'fixture',
    async complete({ history }) {
      const model = this.model;
      if (!history.length) {
        Sentry.getClient()!.on('beforeEnvelope', envelope => envelopes.push(envelope));
        return {
          model, text: '', usage: { input: 10, output: 5 },
          calls: [{ id: 'lookup', name: toolName, args: {} }],
        };
      }
      outputs.push(...history[0]!.outputs);
      return {
        model, calls: [], usage: { input: 60, output: 30 },
        text: typeof final === 'string' ? final : JSON.stringify(final),
      };
    },
  };
  return { provider, envelopes, outputs };
}

test('empty output on linked reservations triggers a bounded second read with a distinct audit span', async () => {
  const chat = chatSchema.parse({ messages:[
    {id:'q',author:'A',text:'Who needs a sleeping bag for the trip?'},
    {id:'r',author:'B',text:'Me',replyTo:'q'},
    {id:'s',author:'B',text:'I found my own, release mine please',replyTo:'q'},
  ]});
  const model = scripted({ activities:[], updates:[] });
  const complete = model.provider.complete.bind(model.provider);
  model.provider.complete = async request => {
    const reply = await complete(request);
    if (model.outputs.length !== 2) return reply;
    return { ...reply, text:JSON.stringify({activities:[{id:'q',label:'Camping gear'}],
      updates:[update('r','q'),update('s','q','cancelled')]}) };
  };
  const result = await execute(chat,model.provider);
  expect(result.roster.activities).toMatchObject([{count:0,people:[{status:'cancelled'}]}]);
  expect(model.outputs).toHaveLength(2);
  expect(checkTrace(result.trace,result.usage)).toBe(true);
  expect(result.trace.spans[0]?.checks?.audits).toBe(1);
});

test('an omitted reservation cannot silently resolve or fabricate a decision after the last read', async () => {
  const model = scripted({activities:[],updates:[]});
  const result = await execute({messages:[
    {id:'q',author:'A',text:'Who wants to reserve a bicycle?'},
    {id:'r',author:'B',text:'Count me in',replyTo:'q'},
  ]},model.provider);
  expect(model.outputs).toHaveLength(2);
  expect(result.roster.activities).toEqual([]);
  expect(result.roster.questions).toHaveLength(1);
  expect(checkTrace(result.trace,result.usage)).toBe(true);
});

test('quiet questions and unrelated replies do not prompt a reservation audit', async () => {
  const model = scripted({activities:[],updates:[]});
  const result = await execute({messages:[
    {id:'q',author:'A',text:'Who has the notes from last class?'},
    {id:'r',author:'B',text:'Me',replyTo:'q'},
  ]},model.provider);
  expect(model.outputs).toHaveLength(1);
  expect(result.roster.questions).toEqual([]);
});

test.each([
  ['original', 'q1', 'q2', 'Neha', 'Aman'],
  ['swapped', 'q2', 'q1', 'Aman', 'Neha'],
] as const)('%s keeps the right names on each activity even when both totals are one',
  async (file, first, second, cab, dinner) => {
    const model = scripted({ activities, updates: [update('r1', first), update('r2', second)] });
    const { roster, trace, usage } = await execute(example(file), model.provider);

    expect(model.outputs).toHaveLength(1);
    expect(JSON.parse(model.outputs[0]!)).toMatchObject([
      { id: 'q1' }, { id: 'q2' }, { id: 'r1', replyTo: { id: first } }, { id: 'r2', replyTo: { id: second } },
    ]);
    expect(model.outputs[0]).not.toMatch(/Aman|Neha|Priya|Rahul/);
    expect(roster.activities).toMatchObject([
      { id: 'q1', count: 1, people: [{ name: cab, status: 'confirmed' }] },
      { id: 'q2', count: 1, people: [{ name: dinner, status: 'confirmed' }] },
    ]);
    expect(roster.questions).toEqual([]);
    expect(usage).toMatchObject({ input: 70, output: 35 });
    expect(trace).toMatchObject({ mode: 'local', flushed: true });
    expect(checkTrace(trace, usage)).toBe(true);
    expect(checkTrace(trace, { ...usage, input: usage.input + 1 })).toBe(false);
    const missingTool = trace.spans.map(s => s.name === 'execute_tool detect_conflicts'
      ? { ...s, name: 'execute_tool retrieve_evidence' } : s);
    expect(checkTrace({ ...trace, spans: missingTool }, usage)).toBe(false);
    expect(trace.spans.filter(s => s.op === 'gen_ai.chat')).toHaveLength(2);
    expect(trace.spans.filter(s => s.op === 'gen_ai.execute_tool').map(s => s.name)).toEqual([
      'execute_tool resolve_identity', 'execute_tool retrieve_evidence', 'execute_tool detect_conflicts',
    ]);
    const wire = JSON.stringify(model.envelopes);
    expect(wire).toContain(trace.traceId);
    expect(wire).not.toMatch(/Aman|Neha|Priya|Rahul|Who needs a cab|joining dinner/);
  });

test.each([
  ['missing', 'missing_link'],
  ['swapped', 'conflicting_link'],
  ['orphan', 'missing_parent'],
] as const)('rejects confident guesses when the evidence is %s', async (file, reason) => {
  const chat = example(file === 'orphan' ? 'original' : file);
  if (file === 'orphan') {
    for (const m of chat.messages) if (m.replyTo) m.replyTo = 'omitted';
  }
  const model = scripted({ activities, updates: [update('r1', 'q1'), update('r2', 'q2')] });
  const { roster } = await execute(chat, model.provider);
  expect(roster.activities.map(a => a.count)).toEqual([0, 0]);
  expect(roster.questions).toMatchObject([{ messageId: 'r1', reason }, { messageId: 'r2', reason }]);
});

test('orders a cancellation and unnamed guest by source chronology, preserving their evidence', async () => {
  const model = scripted({ activities, updates: [
    update('r4', 'q2', 'confirmed', 1), update('r3', 'q1', 'cancelled'),
    update('r2', 'q2'), update('r1', 'q1'),
  ] });
  const { roster } = await execute(example('goa'), model.provider);
  expect(roster.activities).toMatchObject([
    { count: 0, people: [{ name: 'Aman', status: 'cancelled', evidence: ['q1', 'r1', 'r3'] }] },
    { count: 2, people: [{ name: 'Neha', guests: 1, evidence: ['q2', 'r2', 'r4'] }] },
  ]);
  expect(roster.questions).toMatchObject([{ messageId: 'r4', reason: 'guest_name' }]);
});

test('Sentry explains why an unreferenced dining introduction and a signup became one event', async () => {
  const chat = chatSchema.parse({ messages: [
    { id:'intro', author:'Organizer', text:'The restaurant has space.' },
    { id:'signup', author:'Organizer', text:'Who wants to join for lunch?' },
    { id:'answer', author:'Rider', text:'Please count me in', replyTo:'signup' },
  ] });
  const model = scripted({
    activities: [{id:'intro',label:'Restaurant'},{id:'signup',label:'Lunch'}],
    updates: [update('answer','signup')],
  });
  const { roster, proposal, trace } = await execute(chat, model.provider);
  expect(proposal.activities).toHaveLength(2);
  expect(roster.activities).toMatchObject([{id:'signup',count:1}]);
  expect(trace.spans.find(s=>s.name==='execute_tool detect_conflicts')?.checks?.venue_introductions).toBe(1);
  expect(JSON.stringify(trace)).not.toMatch(/restaurant|count me in/iu);
});

test('Sentry counts a list held for attribution even if the model silently dropped it', async () => {
  const chat = chatSchema.parse({ messages: [
    { id:'ride', author:'Host', text:'Who wants a bicycle?' },
    { id:'copy', author:'Guest', text:'Guest list\n1) Alpha\n2) Bravo\n3) Charlie', replyTo:'ride' },
  ] });
  const model = scripted({ activities: [{ id:'ride', label:'Cycle' }], updates:[] });
  const { roster, trace } = await execute(chat, model.provider);
  expect(roster.questions).toMatchObject([{ messageId:'copy', reason:'unclear' }]);
  expect(trace.spans.find(s=>s.name==='execute_tool detect_conflicts')?.checks).toMatchObject({
    shared_list_updates:0, shared_list_reviews:1, paired_changes:0, restored_withdrawals:0,
  });
  expect(JSON.stringify(trace)).not.toMatch(/Alpha|Bravo|Charlie|Guest list/u);
});

test('poll and guest counters explain a corrected count without exporting private text', async () => {
  const chat = chatSchema.parse({ messages: [
    { id: 'q', author: 'Owner', text: 'Who is joining the walk?' },
    { id: 'r', author: 'Guest', text: 'In' },
    { id: 'p', author: 'Organizer', text: 'POLL:\nSensitive_topic\nOPTION: Secret_choice (6 votes)' },
  ] });
  const model = scripted({
    activities: [{ id: 'q', label: 'Walk' }],
    updates: [update('r', 'q', 'confirmed', 1), update('p', 'q', 'confirmed', 0)],
  });
  const { roster, trace, usage } = await execute(chat, model.provider);
  expect(checkTrace(trace, usage)).toBe(true);
  expect(roster.activities[0]?.count).toBe(1);
  expect(trace.spans.find(s => s.name === 'execute_tool detect_conflicts')?.checks).toMatchObject({
    aggregate_polls: 1, poll_updates_rejected: 1, model_guests: 1, roster_guests: 0, confirmed: 1,
  });
  expect(JSON.stringify(model.envelopes)).not.toMatch(/Sensitive_topic|Secret_choice|Organizer|joining the walk/);
});

test('rejects unknown tool names before sharing any evidence', async () => {
  const model = scripted('unused', 'unexpected_private_tool');
  await expect(execute(example('original'), model.provider)).rejects.toThrow(/required evidence lookup/);
  expect(model.outputs).toEqual([]);
  expect(JSON.stringify(model.envelopes)).not.toContain('unexpected_private_tool');
});

test.each(['private_canary', '{"activities":[],"updates":"private_canary"}'])(
  'rejects malformed and schema-invalid model outputs without exposing their contents', async output => {
    const model = scripted(output);
    await expect(execute(example('original'), model.provider)).rejects.toThrow(/^Model returned an invalid attendance report\.$/);
    expect(JSON.stringify(model.envelopes)).not.toContain('private_canary');
  });

test('a repaired answer is what a saved history gets', async () => {
  const model = scripted({
    activities: [{ id: 'q', label: 'Match' }, { id: 'q', label: 'Match' }],
    updates: [update('q', 'q'), update('r', 'q'), update('r', 'q'), update('s', 'q'), update('s', 'q', 'cancelled')],
  });
  const result = await execute({ messages: [
    { id: 'q', author: 'A', text: 'I am going to the match on Sunday, who else is coming?' },
    { id: 'r', author: 'B', text: 'Me', replyTo: 'q' },
    { id: 's', author: 'C', text: 'Let me see', replyTo: 'q' },
  ] }, model.provider);
  expect(result.roster.activities).toMatchObject([{ count: 2, people: [{ name: 'A' }, { name: 'B' }] }]);
  expect(result.roster.questions).toMatchObject([{ messageId: 's', reason: 'unclear' }]);
  expect(result.proposal).toEqual({
    activities: [{ id: 'q', label: 'Match' }],
    updates: [update('r', 'q'), { ...update('s', 'q'), status: 'unclear' }],
  });
  expect(checkTrace(result.trace, result.usage)).toBe(true);
});

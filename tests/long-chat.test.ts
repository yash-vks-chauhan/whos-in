import * as Sentry from '@sentry/node';
import { expect, test } from 'vitest';
import { execute } from '../src/agent.js';
import { chatSchema, type Message } from '../src/chat.js';
import { OutputLimit, type Provider } from '../src/contracts.js';
import type { Proposal } from '../src/interpret.js';
import { parseProposal } from '../src/long-chat.js';
import { LocalModelLimit } from '../src/providers.js';
import { checkTrace } from '../src/score.js';

const marker = 'PRIVATE_CHAT_CANARY';
const model = 'fixture';
const clipped = { input: 91, output: 78, cached: 11 };
const activities = [{ id: 'q', label: 'Lunch' }];
const signup = { id: 'yes', activityId: 'q', status: 'confirmed', guests: 1 } as const;
const withdrawal = { ...signup, id: 'no', status: 'cancelled', guests: 0 } as const;

function conversation(length: number) {
  const messages: Message[] = Array.from({ length }, (_, i) => ({ id: 'm' + i, author: 'Host', text: marker }));
  messages[0] = { id: 'q', author: 'Host', text: 'Who wants lunch?' };
  messages[1] = { id: 'yes', author: 'Lee', text: 'Me and a guest', replyTo: 'q' };
  messages[length - 1] = { id: 'no', author: 'Lee', text: 'Please cancel both our places', replyTo: 'q' };
  return chatSchema.parse({ messages });
}

type Row = [string, string, string | null, string];
type Part = { before: Row[]; target: Row[]; after: Row[] };
function mock(extract: (part: Part) => Proposal | Promise<Proposal>) {
  const envelopes: unknown[] = [];
  const provider: Provider = {
    model, name: 'anthropic',
    async complete({ history }) {
      if (!history.length) {
        Sentry.getClient()!.on('beforeEnvelope', envelope => envelopes.push(envelope));
        return { model, usage: { input: 5, output: 2 }, text: '',
          calls: [{ id: 'lookup', name: 'retrieve_evidence', args: {} }] };
      }
      const result = await extract(JSON.parse(history[0]!.outputs[0]!));
      return { model, usage: { input: 10, output: 4 }, text: JSON.stringify(result), calls: [] };
    },
  };
  return { provider, wire: () => JSON.stringify(envelopes) };
}

test('out-of-order batches own adjacent rows once, preserving distant quotes and source order', async () => {
  const chat = conversation(211);
  chat.messages[104] = { id: 'a', author: 'Kay', text: 'Reserve one', replyTo: 'q' };
  chat.messages[105] = { id: 'b', author: 'Jo', text: 'Same', replyTo: 'a' };
  const updates = [signup, ...['a', 'b'].map(id => ({ ...signup, id, guests: 0 })), withdrawal];
  let release!: () => void;
  const laterStarted = new Promise<void>(resolve => { release = resolve; });
  const done: number[] = [];
  const { provider } = mock(async ({ before, target, after }) => {
    if (!before.length) await laterStarted;
    else {
      release();
      expect(before[0]?.[0]).toBe('q');
      expect(target.at(-1)?.[2]).toBe('q');
      expect(target[0]?.slice(0,3)).toEqual(['b', 'P4', 'a']);
    }
    expect([...before, ...target, ...after].map(row => row[0])).toEqual(chat.messages.map(m => m.id));
    done.push(before.length);
    return { activities, updates }; // Both batches also echo rows they do not own.
  });
  const result = await execute(chat, provider);
  expect(done).toEqual([105, 0]);
  expect(result.proposal).toEqual({ activities, updates });
  expect(result.roster.activities[0]).toMatchObject({ count: 2, people: [
    { name: 'Lee', status: 'cancelled', guests: 0, evidence: ['q', 'yes', 'no'] },
    { name: 'Kay' }, { name: 'Jo' },
  ] });
  expect(result.roster.questions).toEqual([]);
  expect(result.trace.spans[0]?.checks).toMatchObject({ batches: 2, splits: 0, out_of_range: 5 });
  expect(checkTrace(result.trace, result.usage)).toBe(true);
});

test('rejects fabricated evidence instead of discarding it as context', async () => {
  const { provider } = mock(() => ({ activities, updates: [{ ...signup, id: 'invented' }] }));
  await expect(execute(conversation(81), provider)).rejects.toThrow('Unknown evidence');
});

test('a clipped batch recovers in two parts and includes paid tokens on the failed span', async () => {
  const { provider, wire } = mock(({ before, after }) => {
    if (!before.length && !after.length) throw new OutputLimit(model, clipped);
    return before.length ? { activities: [], updates: [withdrawal] } : { activities, updates: [signup] };
  });
  const { roster, trace, usage } = await execute(conversation(81), provider);
  expect(roster.activities[0]).toMatchObject({ count: 0, people: [{ evidence: ['q','yes','no'] }] });
  expect(usage).toEqual({ input: 116, output: 88, cached: 11 });
  expect(trace.spans[0]?.checks).toMatchObject({ batches: 2, splits: 1 });
  const chats = trace.spans.filter(s => s.op === 'gen_ai.chat');
  expect(chats.slice(1).map(s => [s.checks?.offset, s.checks?.batch_size])).toEqual([[0,81], [0,40], [40,41]]);
  expect(chats[1]).toMatchObject({ status: 'error', usage: clipped, checks: { stop_reason: 'max_tokens' } });
  expect(wire()).toContain('"plan.stop_reason":{"value":"max_tokens"');
  expect(wire()).not.toContain(marker);
  expect(checkTrace(trace, usage)).toBe(true);
  expect(checkTrace(trace, { ...usage, output: usage.output - clipped.output })).toBe(false);
  expect(checkTrace({ ...trace, spans: trace.spans.filter(s => s !== chats[1]) }, usage)).toBe(false);
});

test('exhausting the split budget discards a successful sibling and never runs the roster tool', async () => {
  const sizes: number[] = [];
  const { provider, wire } = mock(({ target }) => {
    sizes.push(target.length);
    if (target.length === 40) return { activities, updates: [signup] };
    throw new OutputLimit(model, clipped);
  });
  await expect(execute(conversation(81), provider)).rejects.toBeInstanceOf(OutputLimit);
  expect(sizes).toEqual([81, 40, 41, 20]);
  expect(wire()).toContain('max_tokens');
  expect(wire()).not.toContain('detect_conflicts');
  expect(wire()).not.toContain(marker);
});

test('the limit of the local model splits a batch in the same way and stops after the same calls', async () => {
  const sizes: number[] = [];
  const run = (most: number, kind: 'generation' | 'context' = 'generation') => {
    sizes.length = 0;
    const { provider } = mock(({ before, target }) => {
      sizes.push(target.length);
      if (target.length > most) throw new LocalModelLimit(kind, model, clipped);
      return before.length ? { activities: [], updates: [withdrawal] } : { activities, updates: [signup] };
    });
    return execute(conversation(81), { ...provider, name: 'ollama' });
  };
  const { roster, trace, usage } = await run(50);
  expect(sizes).toEqual([81, 40, 41]);
  expect(roster.activities[0]).toMatchObject({ count: 0, people: [{ evidence: ['q','yes','no'] }] });
  expect(usage).toEqual({ input: 116, output: 88, cached: 11 });
  expect(checkTrace(trace, usage)).toBe(true);
  await expect(run(10)).rejects.toThrow('The local model reached its output limit.');
  expect(sizes).toEqual([81, 40, 20]);
  // Smaller batches still carry the whole chat, so they cannot help here.
  await expect(run(50, 'context')).rejects.toThrow('This chat is too long for the local model.');
  expect(sizes).toEqual([81]);
});

test.each([
  ['a code block with a language', '```json\n', '\n```'],
  ['a plain code block', '```\n', '\n```\n'],
  ['a capital language name and spaces', '  ``` JSON\n', '\n  ```  '],
  ['single code marks', '`', '`'],
])('accepts the report in %s without another model call', async (_, open, close) => {
  for (const length of [3, 81]) {
    let calls = 0;
    const { provider } = mock(() => ({ activities, updates: [signup, withdrawal] }));
    const wrapped: Provider = { ...provider, async complete(req) {
      calls++;
      const reply = await provider.complete(req);
      return req.history.length ? { ...reply, text: open + reply.text + close } : reply;
    } };
    const { proposal } = await execute(conversation(length), wrapped);
    expect(proposal).toEqual({ activities, updates: [signup, withdrawal] });
    expect(calls).toBe(2);
  }
});

test.each(['```json\n{"activities":[]}\n```', '```json\n```', 'Nobody is coming.', '```\n{"activities":[],"updates":[]'])(
  'code marks do not turn an unusable answer into a report: %s', text => {
    const reply = { model, usage: clipped, calls: [], text };
    expect(() => parseProposal(reply)).toThrow('Model returned an invalid attendance report.');
  });

// A plausible JSON response can leave out every reply to an invitation.
test.each([false,true])('a silent burst omission triggers one reread, persistent=%s', async persistent => {
  const chat = conversation(81);
  chat.messages[80] = {id:'last',author:'Host',text:'Menu coming tomorrow.'};
  const answers = Array.from({length:6}, (_,i)=>{
    const id='r'+i;
    chat.messages[i+1] = {id,author:'Guest'+i,text:'Lunch for me'};
    return {...signup,id,guests:0};
  });
  let calls = 0;
  const {provider} = mock(() => {
    calls++;
    return {activities,updates:calls === 1 || persistent ? [] : answers};
  });
  const r = await execute(chat,provider);
  expect(r.roster.activities[0]?.count).toBe(persistent ? 0 : 6);
  expect(r.roster.questions.map(q=>q.messageId+' '+q.question)).toEqual(
    persistent ? answers.map((a,i)=>a.id+' Guest'+i+', are you joining Lunch?') : []);
  expect(r.trace.spans[0]?.checks).toMatchObject({batches:1,rechecks:1,passed_over:persistent ? 6 : 0});
  expect(r.trace.spans.filter(s=>s.checks?.recheck===1)).toHaveLength(1);
  expect(checkTrace(r.trace,r.usage)).toBe(true);
  expect(calls).toBe(2);
});

test.each([81,120,180])('questions before the first sign-up do not stop a chat of %i messages', async length => {
  const chat = conversation(length);
  const asked = ['What time?','Is there parking?','Any veg options?','How much per head?','Is lunch on Friday?'];
  asked.forEach((text,i)=>{ chat.messages[i+1] = {id:'ask'+i,author:'Guest'+i,text,replyTo:'q'}; });
  chat.messages[7] = {id:'lunch',author:'Guest3',text:'Lunch works, thanks'};
  const answers = [0,1,2].map(i=>{
    chat.messages[i+9] = {id:'r'+i,author:'Guest'+i,text:'Count me in',replyTo:'q'};
    return {...signup,id:'r'+i,guests:0};
  });
  // A later remark is no longer part of the skipped replies.
  chat.messages[60] = {id:'late',author:'Guest5',text:'Lunch was great last week'};
  const {provider} = mock(()=>({activities,updates:answers}));
  const {roster,trace,usage} = await execute(chat,provider);
  expect(roster.activities[0]).toMatchObject({count:3,people:[{name:'Guest0'},{name:'Guest1'},{name:'Guest2'}]});
  // One question per person, about a statement if there is one, and none for a person who answered.
  expect(roster.questions.map(q=>q.messageId+' '+q.question)).toEqual(
    ['ask4 Guest4, are you joining Lunch?','lunch Guest3, are you joining Lunch?']);
  expect(checkTrace(trace,usage)).toBe(true);
});

test('skipped sign-ups before and after the only answer are all asked about', async () => {
  const chat = conversation(120);
  const rows:[string,string][] = [
    ['Guest1','Lunch for me'], ['Guest2','Lunch, yes please'], ['Host','Lunch starts at one'],
    ['Guest3','Count me in please'], ['Guest4','Lunch for two'], ['Guest5','I would love lunch'],
    ['Guest6','Lunch for me too'], ['Guest7','Is lunch at one?'], ['Guest8','Lunch works'],
  ];
  rows.forEach(([author,text],i)=>{ chat.messages[i+1] = {id:'r'+(i+1),author,text}; });
  const {provider} = mock(()=>({activities,updates:[{...signup,id:'r7',guests:0}]}));
  const {roster} = await execute(chat,provider);
  expect(roster.activities[0]).toMatchObject({count:1,people:[{name:'Guest6'}]});
  expect(roster.questions.map(q=>q.messageId)).toEqual(['r1','r2','r4','r5','r6','r9']);
});

test('sign-ups skipped on both sides of a batch border are asked about', async () => {
  const chat = conversation(211);
  chat.messages[101] = {id:'b',author:'Host',text:'Who wants breakfast?'};
  for (let i=0; i<6; i++) chat.messages[102+i] = {id:'r'+i,author:'Guest'+i,text:'Breakfast for me'};
  const {provider} = mock(()=>({activities:[{id:'b',label:'Breakfast'}],updates:[]}));
  const {roster,trace} = await execute(chat,provider);
  expect(trace.spans[0]?.checks).toMatchObject({batches:2,rechecks:0});
  expect(roster.questions.map(q=>q.messageId)).toEqual(['r0','r1','r2','r3','r4','r5']);
});

test('a long run of skipped sign-ups is never lost, and an answer found by the last check needs no question', async () => {
  const chat = conversation(120);
  chat.messages[0] = {id:'q',author:'Host',text:'Who wants breakfast on Sunday?'};
  const guests = Array.from({length:29}, (_,i)=>{
    const id = 'r'+i;
    chat.messages[1+i+Math.floor(i/3)*2] = {id,author:'Guest'+i,text:i ? 'Breakfast for me' : 'Count me in for breakfast'};
    return id;
  });
  chat.messages[119] = {id:'late',author:'Guest40',text:'That breakfast place was nice'};
  const {provider} = mock(part=>'targets' in part ?
    {activities:[],updates:[{...signup,id:'r0',guests:0}]} : {activities,updates:[]});
  const {roster,trace,usage} = await execute(chat,provider);
  expect(roster.activities[0]).toMatchObject({count:1,people:[{name:'Guest0'}]});
  expect(roster.questions.map(q=>q.messageId)).toEqual(guests.slice(1));
  expect(trace.spans[0]?.checks).toMatchObject({rechecks:1,audits:1,recovered:1,passed_over:28});
  expect(checkTrace(trace,usage)).toBe(true);
});

test('a focused check recovers a missing self-quoted commitment, ignoring a polite follow-up', async () => {
  const chat=conversation(81);
  chat.messages[1]!.text='I might join lunch';
  chat.messages[70]={id:'change',author:'Lee',replyTo:'yes',text:"I can definitely come for lunch."};
  chat.messages[80]={id:'end',author:'Lee',replyTo:'yes',text:'Sorry for all the changes.'};
  const {provider,wire}=mock(part=>{
    if ('targets' in part) {
      expect(part.targets).toEqual(['change']);
      return {activities:[],updates:[{...signup,id:'change',guests:0},{...withdrawal,id:'end'}]};
    }
    return {activities,updates:[{...signup,status:'tentative',guests:0}]};
  });
  const {trace,usage,roster}=await execute(chat,provider);
  expect(roster.activities[0]).toMatchObject({count:1,people:[{evidence:['q','yes','change']}]});
  expect(trace.spans[0]?.checks).toMatchObject({audits:1,audit_sources:1,recovered:1});
  expect(checkTrace(trace,usage)).toBe(true);
  expect(wire()).not.toContain('definitely come');
});

test('an unsupported cancellation on a second invitation gets an independent check', async () => {
  const chat=conversation(81);
  chat.messages[2]={id:'r',author:'Host',text:'Who needs a ride?'};
  chat.messages[3]={id:'seat',author:'Lee',text:'I need a seat',replyTo:'r'};
  chat.messages[80]={id:'last',author:'Lee',text:'Ride arranged. I can help at lunch.'};
  const lunch={...signup,id:'last',guests:0};
  const {provider}=mock(part=>{
    if ('targets' in part) {
      expect(part.targets).toEqual(['last']);
      return {activities:[],updates:[lunch]};
    }
    return {activities:[...activities,{id:'r',label:'Ride'}],updates:[
      signup,{...signup,activityId:'r',id:'seat',guests:0},
      {...withdrawal,activityId:'r',id:'last'},lunch,
    ]};
  });
  const {roster}=await execute(chat,provider);
  // Nobody took Lee's guest back, so lunch keeps both seats.
  expect(roster.activities.map(a=>a.count)).toEqual([2,1]);
  expect(roster.activities[1]?.people[0]?.evidence).toEqual(['r','seat']);
});

test('a focused reread dropping one side of a verified day change leaves numeric evidence, never the chat', async () => {
  const chat = conversation(81);
  chat.messages[0] = { id:'q', author:'Host', text:'Who wants a dorm bed on Monday?' };
  chat.messages[1] = { id:'r', author:'Host', text:'And who wants one on Tuesday?' };
  chat.messages[2] = { id:'yes', author:'Lee', text:'Reserve mine', replyTo:'q' };
  chat.messages[80] = { id:'no', author:'Lee', text:'Transfer my bed from Monday to Tuesday.' };
  const arriving = { ...signup, id:'no', activityId:'r', guests:0 };
  const { provider, wire } = mock(part => {
    if ('targets' in part) {
      expect(part.targets).toEqual(['no']);
      return { activities:[], updates:[arriving] };
    }
    return {
      activities:[{id:'q', label:'First night'}, {id:'r', label:'Second night'}],
      updates:[{...signup, guests:0}, withdrawal, arriving],
    };
  });
  const { roster, proposal, trace, usage } = await execute(chat, provider);
  expect(proposal.updates.filter(u => u.id === 'no')).toEqual([arriving]);
  expect(roster.activities.map(a => a.count)).toEqual([0,1]);
  expect(roster.questions).toEqual([]);
  expect(checkTrace(trace,usage)).toBe(true);
  expect(trace.spans[0]?.checks).toMatchObject({ audits:1, audit_reductions:1 });
  expect(trace.spans.find(s=>s.name==='execute_tool detect_conflicts')?.checks)
    .toMatchObject({ paired_changes:1, restored_withdrawals:1 });
  expect(wire()).not.toMatch(/PRIVATE_CHAT_CANARY|dorm bed|Transfer my|First night|Second night/u);
});

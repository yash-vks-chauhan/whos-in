import { expect, test } from 'vitest';
import { chatSchema, resolveIdentity, type Message } from '../src/chat.js';
import type { Proposal } from '../src/interpret.js';
import { detectConflicts } from '../src/roster.js';

const invites = [
  { id: 'a', author: 'Host', text: 'Who wants to join on Thursday?' },
  { id: 'b', author: 'Host', text: 'Who wants to join on Friday?' },
];
const message = (id: string, author: string, text: string, replyTo?: string) =>
  ({ id, author, text, replyTo });
const row = (id: string, activityId: string | null, status: Proposal['updates'][number]['status'] = 'confirmed', guests = 0) =>
  ({ id, activityId, status, guests });

function venuePair(info:string, options:{
  call?: string; host?:string; boundary?:boolean; linked?:boolean; claim?:boolean; separate?:boolean
}={}) {
  const messages = [
    message('info','Juno',info),
    ...(options.separate ? [message('break','Mia','Photo saved')] : []),
    message('ask',options.host ?? 'Juno',options.call ?? 'Who wants to join the club dinner?'),
    message('yes','Tia','One for me','ask'),
    ...(options.linked ? [message('link','Zen','Is it upstairs?','info')] : []),
    ...(options.claim ? [message('reserve','Sky','Save my spot')] : []),
  ];
  const chat=chatSchema.parse({messages});
  return detectConflicts(chat, resolveIdentity(chat), {
    activities:[{id:'ask',label:'Invitation'},{id:'info',label:'Venue'}],
    updates:[row('yes','ask'),...(options.claim?[row('reserve','info')]:[])],
  },options.boundary ? new Set(['ask']) : undefined);
}

test.each([
  'The noodle place in town has space after we get back. You can come even if you skip the lake.',
  'The restaurant has room for us.',
  'Our café can fit us all.',
])('join a venue introduction to the next explicit meal invitation (%s)', info=>{
  const result=venuePair(info);
  expect(result.activities).toMatchObject([{id:'ask',count:1,people:[{evidence:['ask','yes']}]}]);
  expect(result.questions).toEqual([]);
});

const available='The restaurant has space.';
test.each([
  ['an independent request','The restaurant has space. Reply here for a table.',{}],
  ['a question','The restaurant has space. Coming?',{}],
  ['a different time','The restaurant has space on Sunday.',{}],
  ['another meal','The restaurant has space for brunch.',{}],
  ['a first stop','The restaurant has space for our first stop.',{}],
  ['a separate dinner',available,{call:'Separately, who wants tickets for dinner?'}],
  ['an alternative venue',available,{call:'Who wants to have dinner elsewhere?'}],
  ['a second meal',available,{call:'Anyone for another dinner?'}],
  ['an alternative choice',available,{call:'Anyone up for dinner at the hotel instead?'}],
  ['a simultaneous option',available,{call:'Also, who is going for the club dinner?'}],
  ['another topic','The skating place has space.',{}],
  ['an unrelated invitation',available,{call:'Who wants to ride the bus?'}],
  ['no clear signup',available,{call:'Dinner is served.'}],
  ['a different speaker',available,{host:'Kim'}],
  ['a gap',available,{boundary:true}],
  ['an interruption',available,{separate:true}],
  ['a direct reply to the introduction',available,{linked:true}],
  ['a proposal using the first source',available,{claim:true}],
] as const)('retain both offers with %s',(_,info,options)=>{
  const result=venuePair(info,options);
  expect(result.activities.map(a=>a.id).sort()).toEqual(['ask','info']);
});
function resolve(messages: Message[], updates: Proposal['updates']) {
  const chat = chatSchema.parse({ messages: [...invites, ...messages] });
  return detectConflicts(chat, resolveIdentity(chat), {
    activities: invites.map(m => ({ id: m.id, label: m.text })), updates,
  });
}

test('a day change uses the same source for both actions, regardless of proposal order', () => {
  const result = resolve([
    message('1', 'Ori', 'I am joining Thursday with a friend', 'a'),
    message('2', 'Ori', 'Drop Thursday for both of us. Book me alone for Friday.'),
  ], [row('2','b'), row('2','a','cancelled'), row('1','a','confirmed',1)]);
  expect(result.activities).toMatchObject([
    {count:0,people:[{status:'cancelled', guests:0, evidence:['a','1','2']}]},
    {count:1,people:[{status:'confirmed', evidence:['b','2']}]},
  ]);
  expect(result.questions).toEqual([]);
});

test('two different answers from the same source to one invitation become a question', () => {
  const r = resolve([message('1','Tao','Joining Thursday'), message('2','Ben','Joining Friday')],
    [row('1','a'), row('1','a','cancelled'), row('2','b')]);
  expect(r.activities.map(a=>a.count)).toEqual([0,1]);
  expect(r.questions).toMatchObject([{messageId:'1',activityId:'a',reason:'unclear'}]);
});

test('nested replies can anchor to an accepted RSVP without inheriting its party size', () => {
  const r = resolve([
    message('1','Jin','I will come with two friends','a'),
    message('2','Inez','Me too','1'), message('3','Ben','Me too!','2'),
    message('4','Maya','Me','b'),
  ], [row('1','a','confirmed',2),row('2',null,'unclear'),row('3','2'), row('4',null,'unclear')]);
  expect(r.activities.map(a=>a.count)).toEqual([5,1]);
  expect(r.questions).toMatchObject([{reason:'guest_name',messageId:'1'}]);
  expect(r.activities[0]?.people.map(p=>p.guests)).toEqual([2,0,0]);
});

test('a nested reply cannot jump to a different activity, even with a confident model', () => {
  const r = resolve([message('1','Ron','Me','b'), message('2','Ben','Me too','1')],
    [row('1','b'),row('2','a')]);
  expect(r.activities.map(a=>a.count)).toEqual([0,1]);
  expect(r.questions).toMatchObject([{messageId:'2',reason:'conflicting_link'}]);
});

test('a reply to a two-day switch needs clarification', () => {
  const r = resolve([message('1','Raj','Drop Thursday, add Friday'), message('2','May','Me too','1')],
    [row('1','a','cancelled'),row('1','b'),row('2',null,'unclear')]);
  expect(r.activities.map(a=>a.count)).toEqual([0,1]);
  expect(r.questions).toMatchObject([{messageId:'2',reason:'unclear'}]);
});

test('a nested me too cannot assume that a withdrawal means attendance', () => {
  const r = resolve([message('1','Ron','I cannot join','b'), message('2','Ben','Me too','1')],
    [row('1','b','cancelled'),row('2','b')]);
  expect(r.activities.map(a=>a.count)).toEqual([0,0]);
  expect(r.questions).toMatchObject([{messageId:'2',reason:'unclear'}]);
});

test('the context of a side conversation beats a short yes or thumbs-up', () => {
  const messages = [
    message('1','Francis','Can I park by the exit?','a'), message('2','Jay','Yes','1'),
    message('3','Francis','👍','2'), message('4','Jay','Can I help arrange chairs?','b'),
  ];
  // Also when the model itself is unsure.
  for (const updates of [[], [row('2',null,'unclear')]]) {
    const r = resolve(messages, updates);
    expect(r.activities.map(a=>a.count)).toEqual([0,0]);
    expect(r.questions).toEqual([]);
  }
});

test('unlinked acknowledgements to side questions can be omitted without losing sign-ups', () => {
  const result = resolve([
    message('1','Kell','Can someone send the timetable?'), message('2','Mo','sure'),
    message('3','Lee','Does the lift work'), message('4','Ray','yes'),
    message('5','Kal','Can I get a photo?'), message('6','Pia','👍'),
    message('7','Nic','Do we have tables?'), message('8','Ash','Count me in'),
    message('9','Lee','Anything else?'), message('10','Bo','Yes','a'),
    message('11','Kay','Can you resend?'), message('12','Lou','yes'),
  ],[row('10','a'),row('12',null,'unclear')]);
  expect(result.activities.map(a=>a.count)).toEqual([1,0]);
  expect(result.questions.map(q=>[q.messageId,q.reason])).toEqual([['8','missing_link'],['12','missing_link']]);
});

test('an old hedge is not allowed to overwrite an explicit correction', () => {
  const r=resolve([
    message('1','Ola','Maybe was yesterday. I am definitely in.','a'),
    message('2','Mo','Not sure how to say this but I have to cancel.','a'),
  ],[row('1','a'),row('2','a','cancelled')]);
  expect(r.activities[0]).toMatchObject({count:1,people:[{status:'confirmed'},{status:'cancelled'}]});
});

test.each([
  ['Who cannot attend?', 'Me', 'cancelled', 0],
  ['Use +1 for just yourself.', '+1', 'confirmed', 1],
  ['Who cannot attend?', 'Me', 'unclear', 0],
  ['Who can come?', 'Me?', 'unclear', 0],
  ['Who can come?', 'Maybe one guest. I am coming for sure.', 'confirmed', 1],
  ['Who can come?', 'Maybe later. Count me out.', 'cancelled', 0],
] as const)('respects the meaning of the poll %s with answer %s (%s)', (text, answer, status, count) => {
  const chat=chatSchema.parse({messages:[{id:'q',author:'Host',text},message('r','Kim',answer,'q')]});
  const result=detectConflicts(chat,resolveIdentity(chat),{
    activities:[{id:'q',label:'Rehearsal'}], updates:[row('r','q',status)],
  });
  expect(result.activities[0]?.count).toBe(count);
  if (status === 'unclear') expect(result.questions).toHaveLength(1);
  else expect(result.activities[0]?.people[0]?.status).toBe(status);
});

test('a change in one party size cannot cancel an unrelated booking', () => {
  const result=resolve([
    message('1','Tina','Me plus my sister','a'),message('2','Tina','I will come alone for Friday','b'),
  ],[row('1','a','confirmed',1),row('2','a','cancelled'),row('2','b')]);
  expect(result.activities.map(a=>a.count)).toEqual([2,1]);
  expect(result.questions).toContainEqual(expect.objectContaining({reason:'conflicting_link'}));
});

test('a quoted two-day correction must explicitly identify the second day', () => {
  const result=resolve([message('1','Elli','Cancel Thursday and put me on Friday instead','a')],
    [row('1','a','cancelled'),row('1','b')]);
  expect(result.activities.map(a=>a.count)).toEqual([0,1]);
  expect(result.questions).toHaveLength(0);
});

test('a conversation with no current invitation needs no attendance follow-up', () => {
  const chat=chatSchema.parse({messages:[message('x','Mo','Sound working?'),message('y','Vic','Yes'), ...invites]});
  const result=detectConflicts(chat,resolveIdentity(chat),{
    activities:invites.map(m=>({id:m.id,label:m.text})),updates:[],
  });
  expect(result.questions).toEqual([]);
});

test.each([true,false])('a party withdrawal releases all seats, even when the model omits it (%s)', omitted => {
  const result=resolve([
    message('1','Robin','Two of us','a'),message('2','Robin','We are both out for the workshop.','1'),
  ],[row('1','a','confirmed',1),...omitted ? [] : [row('2','a','confirmed',1)]]);
  expect(result.activities[0]).toMatchObject({count:0,people:[{status:'cancelled',guests:0,evidence:['a','1','2']}]});
  expect(result.questions).toEqual([]);
});

test.each(['We are out of snacks.', 'If it rains we are both out.', 'She said “we are both out.”'])(
  'does not use an unrelated, quoted or conditional withdrawal as proof — %s', text => {
    const result=resolve([message('1','Kay','Me plus one','a'),message('2','Kay',text,'1')],[row('1','a','confirmed',1)]);
    expect(result.activities[0]?.count).toBe(2);
  });

test('an explicit signup for a missed invitation surfaces for review', () => {
  const chat=chatSchema.parse({messages:[invites[0],message('r','Ari','Count me in','a')]});
  const result=detectConflicts(chat,resolveIdentity(chat),{activities:[],updates:[]});
  expect(result.questions).toMatchObject([{messageId:'r',reason:'unclear'}]);
});

test('a repeated mention of an unchanged booking preserves that booking’s own evidence', () => {
  const result=resolve([
    message('1','Jay','Me','a'),message('2','Jay','Me','b'),
    message('3','Jay','Cancel Thursday, Friday is still on','a'),
  ],[row('1','a'),row('2','b'),row('3','a','cancelled'),row('3','b')]);
  expect(result.activities[1]?.people[0]?.evidence).toEqual(['b','2']);
});

test('switching after a separate cancellation ignores an echoed withdrawal without losing its source',()=>{
  const result = resolve([
    message('1','Kay','Count me in','a'),message('2','Kay','Cancel my place','a'),
    message('3','Kay','Put me on the later one instead','b'),
  ],[row('1','a'),row('2','a','cancelled'),row('3','a','cancelled'),row('3','b')]);
  expect(result.questions).toHaveLength(0);
  expect(result.activities[0]?.people[0]?.evidence).toEqual(['a','1','2']);
  expect(result.activities.map(a=>a.count)).toEqual([0,1]);
});

test.each([
  ['Reserve two seats for me and my flatmate',2,2],
  ['Four places, including myself',4,4],
  ['Two additional seats for me and my family',2,3],
  ['Three seats for others, I will come too',3,4],
] as const)('distinguishes inclusive totals from extras for %s',(body, guests, total)=>{
  const r=resolve([message('1','Flo',body,'a')],[row('1','a','confirmed',guests)]);
  expect(r.activities[0]?.count).toBe(total);
});

test.each([
  ['Yep same time, just got the mail', 'cancelled', '2'],
  ['Thanks for asking about it.', 'cancelled', '2'],
  ['Yes, I found out this morning.', 'cancelled', '2'],
  ['Sorry, I am still out.', 'cancelled', '4'],
  ['Yep, please cancel my seat.', 'cancelled', '4'],
  ['Yes, I can join after all!', 'confirmed', '4'],
] as const)('a reply to a withdrawal after a side question cites the actual decision (%s)', (text,status,source)=>{
  const result = resolve([
    message('1','Teri','Book my seat','a'),
    message('2','Teri','I have to cancel my shift','1'),
    message('3','Oli','Is that because of the exam?'),
    message('4','Teri',text,'2'),
  ], [row('1','a'),row('2','a','cancelled'),row('4','a',status)]);
  const history = result.activities[0]!.people[0]!;
  expect(history.status).toBe(status);
  expect(history.evidence).toEqual(source === '2' ? ['a','1','2'] : ['a','1','2','4']);
  expect(result.questions).toEqual([]);
});

test('a quote of an older withdrawal cannot conceal a new decision after rejoining',()=>{
  const result=resolve([
    message('1','Eli','Take me off the list','a'),
    message('2','Eli','Actually I can make it','a'),
    message('3','Eli','Sorry, the conflict is back.','1'),
  ],[row('1','a','cancelled'),row('2','a'),row('3','a','cancelled')]);
  expect(result.activities[0]!.people[0]).toMatchObject({status:'cancelled',evidence:['a','1','2','3']});
});

test('a sign-off after a withdrawal preserves the decisive source, an actual revision replaces it',()=>{
  const messages=[message('1','Ari','Keep my spot','a'), message('2','Ari','Please remove me','a')];
  const updates=[row('1','a'), row('2','a','cancelled')];
  const run=(text:string,status:'confirmed'|'cancelled')=>resolve(
    [...messages,message('3','Ari',text)], [...updates,row('3','a',status)]
  ).activities[0]?.people[0];
  expect(run("I'll catch the next one",'cancelled')?.evidence).toEqual(['a','1','2']);
  expect(run("Sorry, actually I can join!",'confirmed')).toMatchObject({status:'confirmed',evidence:['a','1','2','3']});
});

test.each([
  ['confirmed', 'See you there!'], ['cancelled', 'Maybe next time.'], ['cancelled', 'Thanks anyway'],
] as const)('a %s decision survives a closing message (%s) mistaken for an unclear update', (status, text) => {
  const first = message('1','Kim',status === 'confirmed' ? 'I will be there' : 'I cannot make it','a');
  const result = resolve([first, message('2','Kim',text)], [row('1','a',status), row('2',null,'unclear')]);
  expect(result.activities[0]?.people[0]).toMatchObject({status,evidence:['a','1']});
  expect(result.questions).toEqual([]);
});

test.each(['See you there if the train runs', 'Maybe next time, or Friday?', 'I need to check again'])(
  'a caveat or second decision is not suppressed as a sign-off (%s)', text => {
    const result = resolve([message('1','Kim','I am out','a'), message('2','Kim',text)],
      [row('1','a','cancelled'),row('2',null,'unclear')]);
    expect(result.questions).toMatchObject([{messageId:'2', reason:'unclear'}]);
  });

test.each(['Confirmed\n• Ren\n• Neo\n• Sam', 'Participants\n[name]\n[name]\n[name]\n[name]', '1) Jo\n2) Vic\n3) Hu'])(
  'an overlooked shared roster near an invitation still needs attribution (%s)', text => {
    const result = resolve([message('1','Ari',text)], []);
    expect(result.questions).toMatchObject([{messageId:'1', reason:'unclear'}]);
    expect(result.activities.every(a => a.count === 0)).toBe(true);
  });

test('a shopping list or a stale roster cannot create a new review in an unrelated conversation', () => {
  const result = resolve([message('1','Kim','Shopping\n1. Apples\n2. Oranges\n3. Nuts'),
    ...Array.from({length:6},(_,i)=>message('s'+i,'Kim','Thanks')),
    message('2','Kim','Team\n1. Ann\n2. Anne\n3. Annie')], []);
  expect(result.questions).toEqual([]);
});

test.each(['Final list of cyclists', 'Volunteer list', 'List of runners', 'Guest list', 'Waitlist'])(
  'a group list headed "%s" needs attribution even when the model supplied no update', header => {
    const text = header + '\n1) Pat\n2) Uma\n3) Leo';
    const result = resolve([message('copy','Ari',text,'a')], []);
    expect(result.questions).toMatchObject([{messageId:'copy',reason:'unclear'}]);
    expect(result.activities.every(a=>a.count===0)).toBe(true);
  },
);

test.each(['Final list of supplies','Shopping list','Equipment list for cyclists','Schedule for volunteers'])(
  'a logistics reply headed "%s" cannot create a personal signup question', header => {
    const result = resolve([message('copy','Ari',header + '\n1) Gloves\n2) Helmets\n3) Socks','a')], []);
    expect(result.questions).toEqual([]);
    expect(result.activities.every(a=>a.count===0)).toBe(true);
  },
);

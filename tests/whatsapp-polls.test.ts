import { expect, test } from 'vitest';
import { chatSchema, resolveIdentity, type Message } from '../src/chat.js';
import { prepare, parseSource, preview } from '../src/client/imports/index.js';
import { detectConflicts } from '../src/roster.js';
import type { Proposal } from '../src/interpret.js';
import { isExportedPoll } from '../src/whatsapp.js';

const invite = { id: 'a', author: 'Host', text: 'Saturday cycling at 6?' };
const poll = {
  id: 'b',
  author: 'Sam',
  text: 'POLL:\nSunday cycling\nOPTION: Going (3 votes)\nOPTION: Maybe (1 vote)',
};
const response = (id: string, text: string, replyTo?: string): Message => ({
  id,
  author: 'Alex',
  text,
  replyTo,
});
const booking = (id: string, activityId: string, guests = 0) => ({
  id,
  activityId,
  status: 'confirmed' as const,
  guests,
});
function run(messages: Message[], ids: string[], updates: Proposal['updates']) {
  const chat = chatSchema.parse({ messages });
  return detectConflicts(chat, resolveIdentity(chat), {
    activities: ids.map((id) => ({ id, label: 'Ride ' + id })),
    updates,
  });
}

test('a poll has no evidence of who voted including the organizer', () => {
  const result = run([invite, poll], ['a', 'b'], [booking('b', 'a', 3), booking('b', 'b', 1)]);
  expect(result.activities.map((a) => a.people)).toEqual([[], []]);
  expect(result.questions).toMatchObject([{ messageId: 'b', reason: 'missing_link' }]);
  expect(result.questions[0]?.question).toContain('poll totals');
});

test('a vote summary cannot convert its author into an attendee even when the poll is missing as an activity', () => {
  const result = run([invite, poll], ['a'], [booking('b', 'a', 3)]);
  expect(result.activities[0]?.count).toBe(0);
  expect(result.questions.map((q) => q.messageId)).toEqual(['b']);
  expect(run([poll], [], []).questions).toEqual([]);
});

test('an anonymous poll breaks ambiguous links without changing earlier responses', () => {
  const result = run(
    [invite, response('r', 'In!'), poll, { id: 's', author: 'Max', text: 'in' }, response('t', 'Out')],
    ['a'],
    [booking('r', 'a', 1), booking('s', 'a', 1), { ...booking('t', 'a'), status: 'cancelled' }],
  );
  expect(result.activities[0]).toMatchObject({ count: 1, people: [{ guests: 0, evidence: ['a', 'r'] }] });
  expect(result.questions.map((q) => [q.messageId, q.reason])).toEqual([
    ['s', 'missing_link'],
    ['t', 'missing_link'],
  ]);
});

test('explicit signups after an exported poll and a linked opt-in remain valid', () => {
  const result = run(
    [
      poll,
      response('r', 'Count me in for Sunday cycling +1'),
      { id: 's', author: 'Max', text: 'In', replyTo: 'b' },
    ],
    ['b'],
    [booking('r', 'b', 1), booking('s', 'b', 1)],
  );
  expect(result.activities[0]?.count).toBe(3);
  expect(result.questions.map((q) => q.reason)).toEqual(['missing_link', 'guest_name']);
});

test('an unlinked conversational acknowledgement to a poll cannot be promoted to attendance', () => {
  const result = run([poll, { id: 'r', author: 'Sam', text: 'Yes, thanks!' }], ['b'], [booking('r', 'b')]);
  expect(result.activities[0]?.people).toEqual([]);
  expect(result.questions.map((q) => q.messageId)).toEqual(['b', 'r']);
});

test('explicit guest rules and previously declared parties survive a short RSVP', () => {
  const pairs = run(
    [{ ...invite, text: 'Each signup is for two people' }, response('r', 'In')],
    ['a'],
    [booking('r', 'a', 1)],
  );
  expect(pairs.activities[0]?.count).toBe(2);
  const repeat = run(
    [invite, response('r', 'Me +1'), response('s', 'In')],
    ['a'],
    [booking('r', 'a', 1), booking('s', 'a', 1)],
  );
  expect(repeat.activities[0]?.count).toBe(2);
});

test('only WhatsApp poll structure triggers the vote warning, never a normal discussion', () => {
  expect(isExportedPoll('Poll: meet in the park?')).toBe(false);
  expect(isExportedPoll('OPTION: Yes (2 votes)')).toBe(false);
  expect(isExportedPoll(poll.text.replaceAll('\n', '\r\n'))).toBe(true);
  const d = prepare([parseSource('25/12/26, 8:17\u202fpm - Sam: ' + poll.text)]);
  expect(d.sources[0]?.warnings).toContain('aggregate-poll-no-voters');
  expect(d.messages).toHaveLength(1);
  expect(d.messages[0]?.text).toBe(poll.text);
});

test.each(['Maybe', 'Possibly', 'Shayad', 'Not sure yet'])(
  'a standalone unthreaded hedge stays tentative when the model confirms %s',
  (text) => {
    const result = run([invite, response('r', text)], ['a'], [booking('r', 'a')]);
    expect(result.activities[0]).toMatchObject({ count: 0, people: [{ status: 'tentative' }] });
  },
);

test.each(['In', 'Yes', 'Sure', 'Main bhi', 'Haan', '👍'])(
  'a short answer to a solo invitation does not create additional guests (%s)',
  (text) => {
    const result = run(
      [{ ...invite, text: 'Join the ride with us?' }, response('r', text)],
      ['a'],
      [booking('r', 'a', 1)],
    );
    expect(result.activities[0]?.count).toBe(1);
    expect(result.questions).toEqual([]);
  },
);

test('a side request is not evidence for accepting an unrelated ride', () => {
  const reply = response('r', 'Sure');
  const start = [invite, { id: 'info', author: 'Kai', text: 'Please send directions' }];
  const unresolved = run([...start, reply], ['a'], [booking('r', 'a')]);
  expect(unresolved.activities[0]?.count).toBe(0);
  expect(unresolved.questions[0]?.reason).toBe('missing_link');
  expect(run([...start, { ...reply, replyTo: 'a' }], ['a'], [booking('r', 'a')]).activities[0]?.count).toBe(
    1,
  );
});

test('distant unlinked RSVPs require topic evidence while linked and named responses still work', () => {
  const earlier = [
    invite,
    ...Array.from({ length: 81 }, (_, i) => ({ id: 's' + i, author: 'Sam', text: 'Chatting' })),
  ];
  const weak = run([...earlier, response('r', 'I can come')], ['a'], [booking('r', 'a', 1)]);
  expect(weak.activities[0]?.count).toBe(0);
  expect(weak.questions[0]?.reason).toBe('missing_link');
  const named = run([...earlier, response('r', 'I will join cycling')], ['a'], [booking('r', 'a')]);
  expect(named.activities[0]?.count).toBe(1);
  const direct = run([...earlier, response('r', 'In', 'a')], ['a'], [booking('r', 'a')]);
  expect(direct.activities[0]?.count).toBe(1);
});

test.each([
  '9-9.15: Meet at gate\n09:15-10.00: Check-in\n10.00-11:20: Warmup',
  '9.30-10.00: Check in',
  '12/10/26- Meet downtown\n13/10/26- Train to village',
  '1.10.26, First round\n2.10.26, Second round\nSee you there',
])('a schedule stays with its speaker and the next response stays separate (%#)', (lines) => {
  const source = parseSource('25/12/26, 9:30 am - Alex: Plan\n' + lines + '\n25/12/26, 9:31 am - Sam: Great');
  expect(source.records).toHaveLength(2);
  expect(source.records[0]).toMatchObject({ author: 'Alex', text: 'Plan\n' + lines });
  expect(source.records[1]).toMatchObject({ author: 'Sam', text: 'Great' });
});

test.each([
  '12/10/26- Kai: private\n13/10/26- Sam: private',
  '12/10/26, 10:15 - Sam: private\n12/10/26, 10:16 - Kai: private',
  '12/10/26, 25:61 - Sam: private',
  '9.30-10.00: Kai: private\n10.00-11.00: Sam: private',
])('a line of another sender cannot be joined into the preceding body (%#)', (line) => {
  const more = '\n14/10/26, 9:00 am - Kai: Hi\n14/10/26, 9:01 am - Sam: Hi';
  const draft = prepare([parseSource('12/10/26, 9:00 am - Rae: Plan\n' + line + more)]);
  expect(draft.messages[0]?.text).toBe('Plan');
  expect(preview(draft, { rows: ['r1'] }).chat?.messages[0]?.text).toBe('Plan');
});

test('an unthreaded acknowledgement by the host is not a new seat', () => {
  const reply = { ...response('r', 'Yes'), author: invite.author };
  const checked = run([invite, reply], ['a'], [booking('r', 'a')]);
  expect(checked.activities[0]?.count).toBe(0);
  expect(checked.questions[0]?.reason).toBe('missing_link');
  expect(
    run([invite, { ...reply, text: "I'm in for cycling too" }], ['a'], [booking('r', 'a')]).activities[0]
      ?.count,
  ).toBe(1);
});
test.each(['What time tomorrow?', 'Kitne baje?', 'Where are we meeting?', '7 pm?', 'Aaj kya time'])(
  'a logistics question cannot confirm a seat (%s)',
  (text) => {
    const checked = run([invite, response('r', text)], ['a'], [booking('r', 'a')]);
    expect(checked.activities[0]?.count).toBe(0);
    expect(checked.questions[0]?.reason).toBe('missing_link');
  },
);
test.each(["Where do we meet? I'm in", 'Can you book a spot for me?', 'What time? Count me in'])(
  'preserve a real signup beside a question (%s)',
  (text) => {
    expect(run([invite, response('r', text)], ['a'], [booking('r', 'a')]).activities[0]?.count).toBe(1);
  },
);
test('an old yes needs a link and cannot overwrite an existing tentative decision', () => {
  const answer = response('r', 'Yes');
  const before = [
    invite,
    response('t', 'Maybe'),
    ...Array.from({ length: 3 }, (_, i) => ({ id: 'm' + i, author: 'Sam', text: 'Chatter' })),
  ];
  const changes = [{ ...booking('t', 'a'), status: 'tentative' as const }, booking('r', 'a')];
  const result = run([...before, answer], ['a'], changes);
  expect(result.activities[0]?.people[0]?.status).toBe('tentative');
  expect(result.questions[0]?.reason).toBe('missing_link');
  expect(run([...before, { ...answer, replyTo: 'a' }], ['a'], changes).activities[0]?.count).toBe(1);
});

test('a missing game question and a burst of answers cannot disappear with an empty extraction', () => {
  const game = { ...invite, text: 'Volleyball tonight?' };
  const people = [response('x', 'In'), { id: 'y', author: 'Pat', text: 'Out' }];
  const unresolved = run([game, ...people], [], []);
  expect(unresolved.activities).toEqual([]);
  expect(unresolved.questions.map((q) => q.messageId)).toEqual(['x', 'y']);
  const older = run(
    [{ id: 'earlier', author: 'Sam', text: 'Breakfast?' }, game, ...people],
    ['earlier'],
    [booking('x', 'earlier')],
  );
  expect(older.activities[0]?.count).toBe(0);
  expect(older.questions.map((q) => q.reason)).toEqual(['missing_link', 'missing_link']);
});
test('the unlinked burst check ignores social chatter, one speaker repeating and anonymous polls', () => {
  const replies = [response('x', 'In'), response('y', 'Out')];
  expect(run([{ ...invite, text: 'Volleyball tonight?' }, ...replies], [], []).questions).toEqual([]);
  const different = [replies[0]!, { ...replies[1]!, author: 'Kai' }];
  expect(run([{ ...invite, text: 'Does this look ok?' }, ...different], [], []).questions).toEqual([]);
  expect(run([poll, ...different], [], []).questions).toEqual([]);
});
test('a clear invitation and a single unlinked opt-in go to review when both were omitted', () => {
  const result = run([{ ...invite, text: 'Who is coming tonight?' }, response('x', 'Me')], [], []);
  expect(result.questions).toMatchObject([{ messageId: 'x', reason: 'missing_link' }]);
});

test.each(['[name]', '[link] [number]', '[redacted]...'])(
  'a masked-only reply is not an attendance claim (%s)',
  (text) => {
    const result = run([invite, response('r', text)], ['a'], [booking('r', 'a')]);
    expect(result.activities[0]?.count).toBe(0);
    expect(result.questions[0]?.reason).toBe('unclear');
  },
);

test('a time in an invitation cannot justify silently adding another attendee', () => {
  const result = run([invite, response('r', 'I can play later tonight')], ['a'], [booking('r', 'a', 1)]);
  expect(result.activities[0]?.count).toBe(0);
  expect(result.questions[0]?.reason).toBe('unclear');
});

test.each(['1', '[name] 2', '3!'])('an unlinked numeric answer must not silently add guests (%s)', (text) => {
  const result = run([invite, response('r', text)], ['a'], [booking('r', 'a', 1)]);
  expect(result.activities[0]?.count).toBe(0);
  expect(result.questions[0]?.reason).toBe('unclear');
});

test.each([
  'Players\n1. X\n2. Y\n3. Z',
  'Sign-ups\n[name]\n[contact]\n[name]\n[handle]',
  'Round 1\n• Pat\n• Kai\n• Alex',
])('a pasted list cannot create guest seats or replace an earlier RSVP (%#)', (text) => {
  const result = run(
    [invite, response('first', 'In'), response('r', text)],
    ['a'],
    [booking('first', 'a'), booking('r', 'a', 14)],
  );
  expect(result.activities[0]?.count).toBe(1);
  expect(result.activities[0]?.people[0]?.evidence).toEqual(['a', 'first']);
  expect(result.questions).toMatchObject([{ messageId: 'r', reason: 'unclear' }]);
});
test('capacity in an invitation does not assign the remaining seats to the next sender', () => {
  const result = run(
    [{ ...invite, text: 'Two places left. Who is joining?' }, response('r', 'I am coming later')],
    ['a'],
    [booking('r', 'a', 2)],
  );
  expect(result.activities[0]?.count).toBe(0);
  expect(result.questions[0]?.reason).toBe('unclear');
});
test('a repeated multiline signup announcement is not a personal booking', () => {
  const forwarded = ['A', 'B', 'C'].map((author) => ({
    id: 'r' + author,
    author,
    text: 'Sign up below\nRegistration is open',
  }));
  const result = run(
    [invite, ...forwarded],
    ['a'],
    forwarded.map((m) => booking(m.id, 'a')),
  );
  expect(result.activities[0]?.count).toBe(0);
  expect(result.questions).toHaveLength(3);
});

test('a reply before its alleged invitation is unresolved and gets no seat', () => {
  const result = run([response('r', 'I can make it'), invite], ['a'], [booking('r', 'a')]);
  expect(result.activities[0]?.count).toBe(0);
  expect(result.questions[0]?.reason).toBe('invalid_reference');
});

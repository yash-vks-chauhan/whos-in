import { expect, test } from 'vitest';
import { chatSchema, resolveIdentity, type Message } from '../src/chat.js';
import { detectConflicts } from '../src/roster.js';
import type { Proposal } from '../src/interpret.js';

type Update = Proposal['updates'][number];
const booking: Update = { id: 'first', activityId: 'a', status: 'confirmed', guests: 0 };
const destination: Update = { ...booking, id: 'move', activityId: 'b' };
const withdrawal: Update = { ...booking, id: 'move', status: 'cancelled' };
const move = 'Please move my reservation from Friday to Saturday. I need only the Saturday bed.';

function run(
  options: {
    first?: string;
    second?: string;
    host?: string;
    text?: string;
    old?: Update[];
    actions?: Update[];
    before?: Message[];
    after?: Message[];
    boundary?: string;
    gap?: number;
  } = {},
) {
  const invites = [
    { id: 'a', author: 'Host', text: options.first ?? 'Who needs a dorm bed on Friday?' },
    ...(options.before ?? []),
    { id: 'b', author: options.host ?? 'Host', text: options.second ?? 'And who needs one on Saturday?' },
    ...(options.after ?? []),
  ];
  const chat = chatSchema.parse({
    messages: [
      ...invites,
      { id: 'first', author: 'Ada', text: 'Booking mine', replyTo: 'a' },
      { id: 'other', author: 'Uma', text: 'Me', replyTo: 'a' },
      ...Array.from({ length: options.gap ?? 60 }, (_, i) => ({
        id: 'n' + i,
        author: 'Sam',
        text: 'The file finished uploading.',
      })),
      { id: 'move', author: 'Ada', text: options.text ?? move },
    ],
  });
  const updates = [
    ...(options.old ?? [booking]),
    { ...booking, id: 'other' },
    ...(options.actions ?? [destination]),
  ];
  return detectConflicts(
    chat,
    resolveIdentity(chat),
    {
      activities: invites.map(({ id }) => ({ id, label: 'Model label must not be used' })),
      updates,
    },
    options.boundary ? new Set([options.boundary]) : undefined,
  );
}

test.each(
  [[destination], [destination, withdrawal], [withdrawal, destination]].map((actions) => ({ actions })),
)(
  'an explicit distant move must update both linked dates and preserve the other attendee ($actions)',
  ({ actions }) => {
    const result = run({ actions, gap: 640 });
    expect(result.questions).toEqual([]);
    expect(result.activities).toMatchObject([
      {
        count: 1,
        people: [
          { name: 'Ada', status: 'cancelled', evidence: ['a', 'first', 'move'] },
          { name: 'Uma', status: 'confirmed', evidence: ['a', 'other'] },
        ],
      },
      { count: 1, people: [{ name: 'Ada', status: 'confirmed', evidence: ['b', 'move'] }] },
    ]);
  },
);

test('the same person can transfer a named seat between two equivalent date offers', () => {
  const result = run({
    first: 'Anyone need a shuttle seat on Wednesday?',
    second: 'Anyone need a shuttle seat on Monday?',
    text: 'Switch my seat from Wednesday to Monday!',
  });
  expect(result.questions).toEqual([]);
  expect(result.activities.map((a) => a.count)).toEqual([1, 1]);
});

const unsafe: Array<[string, Parameters<typeof run>[0]]> = [
  ['unrelated offers', { second: 'Who needs a train ticket on Saturday?' }],
  ['different host', { host: 'Other host' }],
  ['a second matching invitation', { after: [{ id: 'c', author: 'Host', text: 'Another Saturday bed?' }] }],
  ['an interrupted reference', { before: [{ id: 'd', author: 'Host', text: 'Bus seats on Tuesday?' }] }],
  ['a day mentioned without a resource', { text: 'Move my booking from Friday to Saturday.' }],
  ['separate week', { second: 'And who needs one next Saturday?' }],
  ['a new conversation', { boundary: 'n20' }],
  ['unconfirmed origin', { old: [] }],
  ['group booking', { old: [{ ...booking, guests: 1 }] }],
  ['an existing cancellation', { old: [{ ...booking, status: 'cancelled' }] }],
  ['a tentative booking', { old: [{ ...booking, status: 'tentative' }] }],
  ['unresolved direction', { actions: [{ ...destination, status: 'unclear' }] }],
  ['missing model evidence', { actions: [] }],
  ['guest on new booking', { actions: [{ ...destination, guests: 1 }] }],
  ['withdrawal only', { actions: [withdrawal] }],
  ['opposite instruction', { actions: [{ ...withdrawal, status: 'confirmed' }] }],
  ['conditional transfer', { text: 'Move my bed from Friday to Saturday if Sam comes.' }],
  ['a quote', { text: 'Sam said “Move my bed from Friday to Saturday.”' }],
  ['a question', { text: 'Move my bed from Friday to Saturday?' }],
  ['contradiction', { text: 'Move my bed from Friday to Saturday. I want only the Friday bed.' }],
  ['nearby ambiguous request', { gap: 0, host: 'Other host' }],
];

test.each(unsafe)('review a transfer with %s without applying either half', (_, options) => {
  const result = run(options);
  expect(result.activities.every((a) => a.people.every((p) => !p.evidence.includes('move')))).toBe(true);
  expect(result.questions.some((q) => q.messageId === 'move')).toBe(true);
});

// Ordinary wording, a few messages after the two offers. The model returned
// both halves, so the request needs no further question.
const near = (text: string, actions: Update[], extra: Parameters<typeof run>[0] = {}) =>
  run({
    first: 'Dinner on Friday, who is in?',
    second: 'Dinner on Saturday, who is in?',
    gap: 2,
    text,
    actions,
    ...extra,
  });
const both = [withdrawal, destination];

test.each([
  'Please move my booking from Friday to Saturday',
  'Hey can you move my booking from Friday to Saturday?',
  'Move my dinner from Friday to Saturday please',
  'Hi, shift my seat from Friday to Saturday 🙏',
  'Please move my reservation from Friday to Saturday. I need only the Saturday dinner.',
  'Move my dinner seat from Friday to Saturday',
  'Please move me from Friday to Saturday',
  'Move my booking from Fri to Sat',
  'Friday se Saturday kar do mera booking',
])('a complete move applies both halves: %s', (text) => {
  const result = near(text, both);
  expect(result.questions).toEqual([]);
  expect(result.activities.map((a) => a.count)).toEqual([1, 1]);
  expect(result.activities[0]!.people.find((p) => p.name === 'Ada')?.status).toBe('cancelled');
  expect(result.activities[1]!.people.find((p) => p.name === 'Ada')?.status).toBe('confirmed');
});

const doubtful: Array<[string, string, Parameters<typeof run>[0]?]> = [
  ['a condition', 'Move my booking from Friday to Saturday if Sam comes'],
  ['a quote', 'Sam said “Move my booking from Friday to Saturday”'],
  ['a question about the past', 'Did you move my booking from Friday to Saturday?'],
  ['a refusal', 'Please don’t move my booking from Friday to Saturday'],
  ['a second thought', 'Move my booking from Friday to Saturday. Actually keep Friday'],
  ['another day on the invitation', 'Move my booking from Friday to Saturday', { second: 'Dinner on Sunday?' }],
  ['a booking for two', 'Move my booking from Friday to Saturday', { old: [{ ...booking, guests: 1 }] }],
  [
    'an earlier cancellation',
    'Move my booking from Friday to Saturday',
    { old: [{ ...booking, status: 'cancelled' }] },
  ],
];
test.each(doubtful)('review a complete move with %s', (_, text, options) => {
  const result = near(text, both, options);
  expect(result.activities.every((a) => a.people.every((p) => !p.evidence.includes('move')))).toBe(true);
  expect(result.questions.map((q) => [q.messageId, q.reason])).toContainEqual(['move', 'missing_link']);
});

const swaps = [
  'Move my dinner seat from Friday to Saturday',
  'Move my booking from Fri to Sat',
  'Move my booking to Saturday',
  'Please shift me to Saturday instead of Friday',
  'Saturday instead of Friday please',
  'Can I do Saturday instead?',
  'Friday nahi, Saturday aaunga',
  'Put me down for Saturday, not Friday',
];
test.each(swaps.flatMap((text) => [false, true].map((linked) => ({ text, linked }))))(
  'never count one person on both days: $text (reply link: $linked)',
  ({ text, linked }) => {
    const chat = chatSchema.parse({
      messages: [
        { id: 'a', author: 'Host', text: 'Who needs a seat for the Friday show?' },
        { id: 'b', author: 'Host', text: 'Who needs a seat for the Saturday show?' },
        { id: 'first', author: 'Ada', text: 'Me', replyTo: 'a' },
        { id: 'move', author: 'Ada', text, ...(linked ? { replyTo: 'b' } : {}) },
      ],
    });
    const result = detectConflicts(chat, resolveIdentity(chat), {
      activities: ['a', 'b'].map((id) => ({ id, label: id })),
      updates: [booking, destination],
    });
    expect(result.activities.map((a) => a.count)).toEqual([1, 0]);
    expect(result.questions).toMatchObject([{ messageId: 'move', reason: 'missing_link' }]);
  },
);

const moves = [
  ...swaps,
  'I can’t do Friday, put me down for Saturday',
  'Take me off Friday, I will come Saturday',
  'Drop me from Friday and add me to Saturday',
  'I’d rather come on Saturday',
  'Friday is not possible, Saturday is fine',
  'Make it Saturday for me',
  'Swap Friday for Saturday',
  'Fri nahi, Sat pakka',
];
test.each(moves)('no reading of a move ends on the wrong day or on none: %s', (text) => {
  const row = (activityId: string, status: Update['status']): Update => ({ id: 'move', activityId, status, guests: 0 });
  const wrong = [[], [row('b', 'confirmed')], [row('a', 'cancelled')], [row('a', 'confirmed'), row('b', 'cancelled')], [row('b', 'unclear')]];
  for (const replyTo of [undefined, 'a', 'b', 'first']) {
    const chat = chatSchema.parse({
      messages: [
        { id: 'a', author: 'Host', text: 'Who is coming to dinner on Friday?' },
        { id: 'b', author: 'Host', text: 'Who is coming to dinner on Saturday?' },
        { id: 'first', author: 'Ada', text: 'Me', replyTo: 'a' },
        { id: 'move', author: 'Ada', text, ...(replyTo ? { replyTo } : {}) },
      ],
    });
    const read = (rows: Update[]) =>
      detectConflicts(chat, resolveIdentity(chat), {
        activities: ['a', 'b'].map((id) => ({ id, label: id })),
        updates: [booking, ...rows],
      });
    for (const rows of wrong) {
      const result = read(rows);
      expect(result.activities.map((a) => a.count)).toEqual([1, 0]);
      expect(result.questions).toMatchObject([{ messageId: 'move' }]);
    }
    const right = read([row('a', 'cancelled'), row('b', 'confirmed')]);
    expect(right.activities.map((a) => a.count)).toEqual([0, 1]);
    expect(right.questions).toEqual([]);
  }
});

test('a move after a pause is still checked against the earlier booking', () => {
  const chat = chatSchema.parse({
    messages: [
      { id: 'a', author: 'Host', text: 'Who is coming to dinner on Friday?' },
      { id: 'b', author: 'Host', text: 'Who is coming to dinner on Saturday?' },
      { id: 'first', author: 'Ada', text: 'Me', replyTo: 'a' },
      { id: 'move', author: 'Ada', text: 'Can’t do Friday, put me down for Saturday dinner' },
    ],
  });
  const result = detectConflicts(
    chat,
    resolveIdentity(chat),
    { activities: ['a', 'b'].map((id) => ({ id, label: id })), updates: [booking, destination] },
    new Set(['move']),
  );
  expect(result.activities.map((a) => a.count)).toEqual([1, 0]);
  expect(result.questions).toMatchObject([{ messageId: 'move', reason: 'missing_link' }]);
});

test('a move that only lost its new day does not drop the person', () => {
  const result = near('Can’t do Friday, moving to Saturday', [withdrawal]);
  expect(result.activities.map((a) => a.count)).toEqual([2, 0]);
  expect(result.questions).toMatchObject([{ messageId: 'move', reason: 'missing_link' }]);
});

test.each(['Saturday also please', 'I am in for both, Friday and Saturday', 'Count me in for Saturday dinner'])(
  'a second booking stays a second booking: %s',
  (text) => {
    const result = near(text, [destination]);
    expect(result.questions).toEqual([]);
    expect(result.activities.map((a) => a.count)).toEqual([2, 1]);
  },
);

test.each([
  'Had to move my flight from Friday to Saturday, ugh',
  'My boss made me change my shift from Friday to Saturday',
  'Should I move my flight from Friday to Saturday?',
  'Did they change my delivery from Friday to Saturday for you too?',
  'My flight moved from Friday to Saturday',
  'My boss changed my shift to Saturday',
  'Friday was fun, Saturday will be better',
  'Office party on Saturday, not Friday',
  'Can’t wait for Friday!',
  'Out of milk, will get some on Saturday',
])('leave other people’s calendars out of the plan: %s', (text) => {
  const result = near(text, []);
  expect(result.questions).toEqual([]);
  expect(result.activities.map((a) => a.count)).toEqual([2, 0]);
});

test('editing a booking is not a swap with another activity', () => {
  const chat = chatSchema.parse({
    messages: [
      { id: 'bus', author: 'Host', text: 'Bus to the race is open for booking. Who needs a seat?' },
      { id: 'meal', author: 'Host', text: 'Club breakfast at the mill after the race. Who is eating?' },
      { id: 'r1', author: 'Ada', text: 'Me for the bus' },
      { id: 'r2', author: 'Ada', text: 'Breakfast at the mill, me plus 2' },
      { id: 'r3', author: 'Ada', text: 'My guests are out. Change my breakfast booking to just myself please.' },
    ],
  });
  const row = (id: string, activityId: string, guests = 0): Update => ({ id, activityId, status: 'confirmed', guests });
  const result = detectConflicts(chat, resolveIdentity(chat), {
    activities: ['bus', 'meal'].map((id) => ({ id, label: id })),
    updates: [row('r1', 'bus'), row('r2', 'meal', 2), row('r3', 'meal')],
  });
  expect(result.questions).toEqual([]);
  expect(result.activities.map((a) => a.count)).toEqual([1, 1]);
});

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

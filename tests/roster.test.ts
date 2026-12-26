import { expect, test } from 'vitest';
import { chatSchema, resolveIdentity, retrieveEvidence } from '../src/chat.js';
import type { Proposal } from '../src/interpret.js';
import { detectConflicts } from '../src/roster.js';
import { loadChat } from '../src/runtime.js';
import { score } from '../src/score.js';

const invite = { id: 'a', author: 'Host', text: 'Bowling?' };
const me = { id: 'r', author: 'Kai', text: 'Me', replyTo: 'a' };
const activities = [{ id: 'a', label: 'Bowling' }];

test('checks message IDs and ordering without inventing missing parent links', () => {
  expect(() => chatSchema.parse({ messages: [invite, invite] })).toThrow();
  expect(() => chatSchema.parse({ messages: [me, invite] })).toThrow();
  expect(() => chatSchema.parse({ messages: [{ ...me, replyTo: 'r' }] })).toThrow();
  const chat = chatSchema.parse({ messages: [me] });
  expect(retrieveEvidence(chat, resolveIdentity(chat))[0]).toMatchObject({ missingParent: true });
});

test('a name shared by two participants is insufficient evidence to merge their replies', () => {
  const chat = chatSchema.parse({ messages: [
    invite, { ...me, participantId: 'a1' }, { ...me, id: 's', participantId: 'a2' },
    { ...me, id: 't' },
  ] });
  const updates = ['r','s','t'].map(id => ({ id, activityId: 'a', status: 'confirmed' as const, guests: 0 }));
  const roster = detectConflicts(chat, resolveIdentity(chat), { activities, updates });
  expect(roster.activities[0]?.count).toBe(2);
  expect(roster.activities[0]?.people.map(p => p.participant)).toEqual(['P2', 'P3']);
  expect(roster.questions).toMatchObject([{ messageId: 't', reason: 'identity' }]);
});

test.each(['unclear','confirmed'] as const)('a directly linked maybe is tentative when the model says %s', status => {
  const chat = chatSchema.parse({ messages: [invite, { ...me, text: 'Maybe, need to check' }] });
  const roster = detectConflicts(chat, resolveIdentity(chat), {
    activities, updates: [{ id: 'r', activityId: 'a', status, guests: 0 }],
  });
  expect(roster.activities[0]).toMatchObject({ count: 0, people: [{ status: 'tentative' }] });
  expect(roster.questions).toEqual([]);
});

test('a withdrawal closes the earlier guest question and preserves both source IDs', () => {
  const chat = chatSchema.parse({ messages: [
    invite, { ...me, text: 'Me +1' }, { ...me, id: 's', text: 'Neither of us can come' },
  ] });
  const proposal: Proposal = { activities, updates: [
    { id: 'r', activityId: 'a', status: 'confirmed', guests: 1 },
    { id: 's', activityId: 'a', status: 'cancelled', guests: 0 },
  ] };
  const roster = detectConflicts(chat, resolveIdentity(chat), proposal);
  expect(roster.questions).toEqual([]);
  expect(roster.activities[0]).toMatchObject({ count: 0, people: [{ guests: 0, evidence: ['a','r','s'] }] });
});

test('fails closed on unknown evidence', () => {
  const chat = chatSchema.parse({ messages: [invite, me] });
  expect(() => detectConflicts(chat, resolveIdentity(chat), {
    activities, updates: [{ id: 'invented', activityId: 'a', status: 'confirmed', guests: 0 }],
  })).toThrow('unknown evidence');
});

test('the evaluator distinguishes two answers with identical headcounts', () => {
  const chat = loadChat('original');
  const roster = detectConflicts(chat, resolveIdentity(chat), {
    activities: [{ id: 'q1', label: 'Cab' }, { id: 'q2', label: 'Dinner' }],
    updates: [
      { id: 'r1', activityId: 'q1', status: 'confirmed', guests: 0 },
      { id: 'r2', activityId: 'q2', status: 'confirmed', guests: 0 },
    ],
  });
  expect(score('original', roster).correct).toBe(true);
  expect(score('swapped', roster).correct).toBe(false);
});

test('custom input requires explicit permission before a remote model can see it', () => {
  expect(() => loadChat('examples/goa.json', true)).toThrow('--allow-cloud');
  expect(loadChat('examples/goa.json', true, true)).toEqual(loadChat('goa'));
});

test.each(['missing', 'original'])('an omitted invitation cannot turn a reply into a false confirmation in %s', example => {
  const chat = loadChat(example);
  const roster = detectConflicts(chat, resolveIdentity(chat), {
    activities: [{ id: 'q1', label: 'Cab' }],
    updates: ['r1', 'r2'].map(id => ({ id, activityId: 'q1', status: 'confirmed', guests: 0 })),
  });
  expect(roster.activities[0]?.count).toBe(example === 'missing' ? 0 : 1);
  expect(roster.questions.at(-1)).toMatchObject({
    messageId: 'r2', reason: example === 'missing' ? 'missing_link' : 'conflicting_link',
    question: 'Aman, which activity did you mean?',
  });
});

test('a later invitation does not invalidate an earlier reply to the only open question', () => {
  const chat = chatSchema.parse({ messages: [
    invite, { id: 'r', author: 'Kai', text: 'Me' }, { ...invite, id: 'b', text: 'Dinner?' },
  ] });
  const roster = detectConflicts(chat, resolveIdentity(chat), {
    activities: [...activities, {id: 'b', label: 'Dinner'}],
    updates: [{ id: 'r', activityId: 'a', status: 'confirmed', guests: 0 }],
  });
  expect(roster.activities.map(a => a.count)).toEqual([1, 0]);
  expect(roster.questions).toEqual([]);
});

test.each([
  ['Who wants to join the airport cab?', 'Count me in for the airport cab!', 0],
  ['Who is joining for bowling?', "I'm in for bowling.", 0],
  ['Who is joining for bowling?', 'Count me in for bowling +1', 1],
  ['Who is joining for bowling?', 'Count me in with my sister', 1],
  ['Who is joining for couples bowling?', 'Count me in for couples bowling', 1],
] as const)('distinguishes a solo RSVP from a party for %s / %s', (invitation, text, expectedGuests) => {
  const chat = chatSchema.parse({ messages: [{ ...invite, text: invitation }, { id: 'r', author: 'Kai', text }] });
  const result = detectConflicts(chat, resolveIdentity(chat), {
    activities, updates: [{ id: 'r', activityId: 'a', status: 'confirmed', guests: 1 }],
  });
  expect(result.activities[0]?.count).toBe(1 + expectedGuests);
  expect(result.questions).toHaveLength(expectedGuests);
});

test('a repeated opt-in can retain previously declared guests', () => {
  const chat = chatSchema.parse({ messages: [
    invite, { ...me, text: 'Count me in +1' }, { ...me, id:'s', text: 'Count me in for bowling!' },
  ] });
  const result = detectConflicts(chat, resolveIdentity(chat), {
    activities, updates: ['r','s'].map(id => ({ id, activityId:'a',status:'confirmed' as const,guests:1 })),
  });
  expect(result.activities[0]?.count).toBe(2);
});
